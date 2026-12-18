function readCsrfCookie(): string | null {
  const cookieName = window.location.protocol === 'https:' ? '__Host-gptmd_csrf' : 'gptmd_csrf'
  const cookie = document.cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${cookieName}=`))
  const value = cookie?.slice(cookieName.length + 1) ?? ''
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null
}

export default defineNuxtPlugin(async () => {
  const config = useRuntimeConfig()
  if (!config.public.serverOwnedAuth || !config.public.supabase.url || !config.public.supabase.key) return

  const csrfToken = readCsrfCookie()
  try {
    const result = await $fetch<{ user: { id: string; email: string | null } | null; expiresAt: string | null }>('/auth/session', {
      method: 'POST',
      headers: csrfToken ? { 'X-GPTMD-CSRF': csrfToken } : {},
      credentials: 'include'
    })
    if (!result.user || typeof result.user.id !== 'string' || typeof result.expiresAt !== 'string') return
    useState<{ id: string; email: string | null } | null>('gptmd-auth-user', () => null).value = result.user
    useState<number>('gptmd-app-session-expires-at', () => 0).value = Date.parse(result.expiresAt)
  } catch {
    // Authentication state remains unavailable until a valid server session can be restored.
  }
})
