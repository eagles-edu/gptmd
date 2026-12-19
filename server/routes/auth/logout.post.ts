import { createError, getHeader, getRequestURL, setCookie, setHeader } from 'h3'
import { serverSupabaseClient } from '#supabase/server'
import { clearGptmdApiCookies, requireGptmdCsrf } from '../../utils/gptmd-auth.ts'

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig(event)
  if (!config.public.serverOwnedAuth) {
    throw createError({ statusCode: 404, statusMessage: 'Server-owned authentication is not enabled' })
  }
  requireGptmdCsrf(event)

  const apiBase = String(config.apiInternalBase).replace(/\/$/, '')
  let apiFailure: boolean
  try {
    const response = await fetch(`${apiBase}/api/auth/session`, {
      method: 'DELETE',
      headers: {
        Cookie: getHeader(event, 'cookie') ?? '',
        'X-GPTMD-CSRF': getHeader(event, 'x-gptmd-csrf') ?? ''
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(5_000)
    })
    apiFailure = !response.ok && response.status !== 401
  } catch {
    apiFailure = true
  }

  const supabase = await serverSupabaseClient(event)
  const { error } = await supabase.auth.signOut()
  const secure = getRequestURL(event, { xForwardedProto: true }).protocol === 'https:'
  setCookie(event, 'gptmd_login_redirect', '', {
    path: '/', httpOnly: true, secure, sameSite: 'lax', maxAge: 0
  })
  clearGptmdApiCookies(event)
  setHeader(event, 'Cache-Control', 'no-store')
  if (apiFailure || error) {
    throw createError({ statusCode: 503, statusMessage: 'The server could not fully revoke the authentication session' })
  }
  return { signedOut: true }
})
