import { createError, setHeader } from 'h3'
import { serverSupabaseClient } from '#supabase/server'
import { getGptmdServerSession, requireGptmdCsrf, syncGptmdApiSession } from '../../utils/gptmd-auth.ts'

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig(event)
  if (!config.public.serverOwnedAuth) {
    throw createError({ statusCode: 404, statusMessage: 'Server-owned authentication is not enabled' })
  }
  requireGptmdCsrf(event, true)
  const session = await getGptmdServerSession(await serverSupabaseClient(event))
  if (!session) {
    setHeader(event, 'Cache-Control', 'no-store')
    return { user: null, expiresAt: null }
  }
  const expiresAt = await syncGptmdApiSession(event, session.accessToken)
  setHeader(event, 'Cache-Control', 'no-store')
  return { user: session.user, expiresAt }
})
