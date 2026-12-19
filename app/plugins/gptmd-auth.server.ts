import { getHeader } from 'h3'
import { getGptmdServerSession, syncGptmdApiSession } from '../../server/utils/gptmd-auth.ts'

export default defineNuxtPlugin(async () => {
  const config = useRuntimeConfig()
  if (!config.public.serverOwnedAuth) return

  const event = useRequestEvent()
  if (!event) return
  const user = useState<{ id: string; email: string | null } | null>('gptmd-auth-user', () => null)
  const expiresAt = useState<number>('gptmd-app-session-expires-at', () => 0)
  const cookiePrefix = config.public.supabase.cookiePrefix
  if (!getHeader(event, 'cookie')?.split(';').some((part) => part.trim().startsWith(`${cookiePrefix}=`))) return

  try {
    const session = await getGptmdServerSession(useSupabaseClient())
    if (!session) return
    user.value = session.user
    expiresAt.value = Date.parse(await syncGptmdApiSession(event, session.accessToken))
  } catch {
    // Pages may render without the API during recovery; protected API requests fail closed.
  }
})
