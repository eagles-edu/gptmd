import { createError, deleteCookie, getCookie, getQuery, getRequestURL, sendRedirect } from 'h3'
import { serverSupabaseClient } from '#supabase/server'
import { getGptmdServerSession, syncGptmdApiSession } from '../utils/gptmd-auth.ts'

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig(event)
  if (!config.public.serverOwnedAuth) {
    throw createError({ statusCode: 404, statusMessage: 'Server-owned sign-in is not enabled' })
  }

  const query = getQuery(event)
  if (typeof query.code !== 'string' || query.code.length < 1 || query.code.length > 4096) {
    return sendRedirect(event, '/login?error=callback', 303)
  }

  const supabase = await serverSupabaseClient(event)
  const { error } = await supabase.auth.exchangeCodeForSession(query.code)
  if (error) return sendRedirect(event, '/login?error=callback', 303)

  const session = await getGptmdServerSession(await serverSupabaseClient(event))
  if (!session) return sendRedirect(event, '/login?error=callback', 303)
  await syncGptmdApiSession(event, session.accessToken)

  const requestUrl = getRequestURL(event, { xForwardedProto: true })
  const secure = requestUrl.protocol === 'https:'
  const requestedPath = getCookie(event, 'gptmd_login_redirect')
  const destination = requestedPath?.startsWith('/') && !requestedPath.startsWith('//') ? requestedPath : '/account'
  deleteCookie(event, 'gptmd_login_redirect', { path: '/', secure, httpOnly: true, sameSite: 'lax' })
  return sendRedirect(event, destination, 303)
})
