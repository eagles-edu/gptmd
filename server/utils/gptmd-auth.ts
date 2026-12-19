import { timingSafeEqual } from 'node:crypto'
import {
  appendResponseHeader,
  createError,
  getCookie,
  getHeader,
  getRequestURL,
  setHeader,
  type H3Event
} from 'h3'
import type { SupabaseClient } from '@supabase/supabase-js'

export interface GptmdAuthUser {
  id: string
  email: string | null
}

export interface GptmdServerSession {
  user: GptmdAuthUser
  accessToken: string
}

export function safeInternalRedirect(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2_048 ||
      !value.startsWith('/') || value.includes('\\') ||
      [...value].some((character) => {
        const code = character.charCodeAt(0)
        return code < 0x20 || code === 0x7f
      })) {
    return fallback
  }
  try {
    const destination = new URL(value, 'https://gptmd.invalid')
    if (destination.origin !== 'https://gptmd.invalid') return fallback
    return `${destination.pathname}${destination.search}${destination.hash}`
  } catch {
    return fallback
  }
}

export async function getGptmdServerSession(supabase: SupabaseClient): Promise<GptmdServerSession | null> {
  const { data: userData, error: userError } = await supabase.auth.getUser()
  if (userError || !userData.user?.id) return null

  const { data: sessionData, error: sessionError } = await supabase.auth.getSession()
  const accessToken = sessionData.session?.access_token
  if (sessionError || !accessToken) return null

  return {
    user: { id: userData.user.id, email: userData.user.email ?? null },
    accessToken
  }
}

export async function syncGptmdApiSession(event: H3Event, accessToken: string): Promise<string> {
  const config = useRuntimeConfig(event)
  const apiBase = String(config.apiInternalBase).replace(/\/$/, '')
  let response: Response
  try {
    response = await fetch(`${apiBase}/api/auth/session`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Cookie: getHeader(event, 'cookie') ?? ''
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(5_000)
    })
  } catch {
    throw createError({ statusCode: 503, statusMessage: 'GPTpatient authentication service is unavailable' })
  }
  if (!response.ok) {
    throw createError({ statusCode: 503, statusMessage: 'GPTpatient application session could not be renewed' })
  }

  const body: unknown = await response.json().catch(() => null)
  const expiresAt = body && typeof body === 'object' && 'expiresAt' in body
    ? (body as { expiresAt?: unknown }).expiresAt
    : null
  if (typeof expiresAt !== 'string' || !Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now()) {
    throw createError({ statusCode: 503, statusMessage: 'GPTpatient authentication service returned an invalid session' })
  }

  const cookies = response.headers.getSetCookie()
  if (!cookies.some((cookie) => /(?:^|;\s*)HttpOnly(?:;|$)/i.test(cookie)) ||
      !cookies.some((cookie) => /(?:^|;\s*)(?:__Host-gptmd_csrf|gptmd_csrf)=/.test(cookie))) {
    throw createError({ statusCode: 503, statusMessage: 'GPTpatient authentication service omitted required session cookies' })
  }
  for (const cookie of cookies) appendResponseHeader(event, 'set-cookie', cookie)
  setHeader(event, 'Cache-Control', 'no-store')
  return expiresAt
}

export function requireGptmdCsrf(event: H3Event, allowInitialSession = false): void {
  const requestUrl = getRequestURL(event, { xForwardedProto: true })
  const origin = getHeader(event, 'origin')
  const csrfCookieName = requestUrl.protocol === 'https:' ? '__Host-gptmd_csrf' : 'gptmd_csrf'
  const csrfCookie = getCookie(event, csrfCookieName) ?? ''
  const csrfHeader = getHeader(event, 'x-gptmd-csrf') ?? ''
  const sameOrigin = (() => {
    try {
      return Boolean(origin && new URL(origin).origin === requestUrl.origin)
    } catch {
      return false
    }
  })()
  if (!sameOrigin ||
      !/^[A-Za-z0-9_-]{43}$/.test(csrfCookie) || !/^[A-Za-z0-9_-]{43}$/.test(csrfHeader)) {
    if (sameOrigin && allowInitialSession && !csrfCookie && !csrfHeader) return
    throw createError({ statusCode: 403, statusMessage: 'A valid same-origin CSRF token is required' })
  }
  const cookieBytes = Buffer.from(csrfCookie, 'base64url')
  const headerBytes = Buffer.from(csrfHeader, 'base64url')
  if (cookieBytes.length !== 32 || headerBytes.length !== 32 || !timingSafeEqual(cookieBytes, headerBytes)) {
    throw createError({ statusCode: 403, statusMessage: 'A valid same-origin CSRF token is required' })
  }
}

export function clearGptmdApiCookies(event: H3Event): void {
  const secure = getRequestURL(event, { xForwardedProto: true }).protocol === 'https:'
  const sessionName = secure ? '__Host-gptmd_session' : 'gptmd_session'
  const csrfName = secure ? '__Host-gptmd_csrf' : 'gptmd_csrf'
  const expired = 'Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT'
  appendResponseHeader(event, 'set-cookie', `${sessionName}=; ${expired}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`)
  appendResponseHeader(event, 'set-cookie', `${csrfName}=; ${expired}; SameSite=Strict${secure ? '; Secure' : ''}`)
}
