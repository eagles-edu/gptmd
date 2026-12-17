import { createError, getQuery, getRequestURL, sendRedirect, setCookie } from 'h3'
import { serverSupabaseClient } from '#supabase/server'

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig(event)
  if (!config.public.serverOwnedAuth || !config.public.supabase.url || !config.public.supabase.key) {
    throw createError({ statusCode: 404, statusMessage: 'Server-owned sign-in is not enabled' })
  }

  const query = getQuery(event)
  const requestedPath = typeof query.redirect === 'string' && query.redirect.startsWith('/') && !query.redirect.startsWith('//')
    ? query.redirect
    : '/'
  const requestUrl = getRequestURL(event, { xForwardedProto: true })
  const secure = requestUrl.protocol === 'https:'
  setCookie(event, 'gptmd_login_redirect', requestedPath, {
    path: '/',
    httpOnly: true,
    secure,
    sameSite: 'lax',
    maxAge: 600
  })

  const supabase = await serverSupabaseClient(event)
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: new URL('/confirm', requestUrl.origin).toString() }
  })
  if (error || !data.url) {
    throw createError({ statusCode: 503, statusMessage: 'Google sign-in could not be started' })
  }
  return sendRedirect(event, data.url, 302)
})
