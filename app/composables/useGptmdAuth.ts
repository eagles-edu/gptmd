export type TenantRole = 'learner' | 'instructor' | 'customer_admin'
export interface TenantMembership {
  tenantId: string
  role: TenantRole
  sessionsEnabled: boolean
  responsesEnabled: boolean
  audioTranscriptionAvailable: boolean
  branding?: { displayName: string; logoPath: string }
}
type TenantMembershipResponse = { memberships: TenantMembership[] }

function parseTenantMemberships(value: unknown): TenantMembership[] {
  if (!value || typeof value !== 'object' || !Array.isArray((value as TenantMembershipResponse).memberships)
    || !(value as TenantMembershipResponse).memberships.every((membership) =>
      membership && typeof membership === 'object' &&
      typeof membership.tenantId === 'string' && membership.tenantId.length > 0 &&
      ['learner', 'instructor', 'customer_admin'].includes(membership.role) &&
      typeof membership.sessionsEnabled === 'boolean' &&
      typeof membership.responsesEnabled === 'boolean' &&
      typeof membership.audioTranscriptionAvailable === 'boolean' &&
      (membership.branding === undefined || (membership.branding &&
        typeof membership.branding.displayName === 'string' && membership.branding.displayName.length > 0 &&
        typeof membership.branding.logoPath === 'string' && /^\/assets\/images\/[a-z0-9-]+\.svg$/i.test(membership.branding.logoPath))))) {
    throw new Error('The account service returned an invalid workspace membership list.')
  }
  return (value as TenantMembershipResponse).memberships
}

export function useGptmdAuth() {
  const config = useRuntimeConfig()
  const supabaseUser = useSupabaseUser()
  const session = useSupabaseSession()
  const appSessionExpiresAt = useState<number>('gptmd-app-session-expires-at', () => 0)
  const serverUser = useState<{ id: string; email: string | null } | null>('gptmd-auth-user', () => null)
  const selectedTenantId = useState<string | null>('gptmd-selected-tenant', () => null)
  const memberships = useState<TenantMembership[]>('gptmd-tenant-memberships', () => [])
  const membershipLookupStatus = useState<'idle' | 'loading' | 'ready' | 'error'>(
    'gptmd-tenant-membership-status', () => 'idle'
  )
  const isConfigured = computed(() => Boolean(config.public.supabaseUrl && config.public.supabaseKey))
  const user = computed(() => config.public.serverOwnedAuth ? serverUser.value : supabaseUser.value)

  function apiBase(): string {
    return String(config.public.apiBase).replace(/\/$/, '')
  }

  function usesSameOriginApi(): boolean {
    if (typeof window === 'undefined') return false
    try {
      return new URL(apiBase() || '/', window.location.origin).origin === window.location.origin
    } catch {
      return false
    }
  }

  function readCsrfCookie(): string | null {
    if (typeof document === 'undefined') return null
    const cookieName = window.location.protocol === 'https:' ? '__Host-gptmd_csrf' : 'gptmd_csrf'
    const cookie = document.cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${cookieName}=`))
    const value = cookie?.slice(cookieName.length + 1) ?? ''
    return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null
  }

  async function ensureAppSession(accessToken: string): Promise<string> {
    const csrfToken = readCsrfCookie()
    const supabaseExpiry = Number(session.value?.expires_at ?? 0) * 1_000
    if (csrfToken && appSessionExpiresAt.value > Date.now() + 30_000 &&
        (!supabaseExpiry || appSessionExpiresAt.value >= supabaseExpiry - 5_000)) {
      return csrfToken
    }

    const result = await $fetch<unknown>(`${apiBase()}/api/auth/session`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      credentials: 'include'
    })
    if (!result || typeof result !== 'object' || typeof (result as { expiresAt?: unknown }).expiresAt !== 'string') {
      throw new Error('The authentication service returned an invalid application session.')
    }
    const expiresAt = Date.parse((result as { expiresAt: string }).expiresAt)
    const nextCsrfToken = readCsrfCookie()
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now() || !nextCsrfToken) {
      throw new Error('The authentication service did not establish a valid application session.')
    }
    appSessionExpiresAt.value = expiresAt
    return nextCsrfToken
  }

  async function ensureServerOwnedAppSession(): Promise<string> {
    const csrfToken = readCsrfCookie()
    if (!csrfToken) throw new Error('A server-owned GPTpatient session is required.')
    if (appSessionExpiresAt.value > Date.now() + 30_000) return csrfToken

    const result = await $fetch<unknown>('/auth/session', {
      method: 'POST',
      headers: { 'X-GPTMD-CSRF': csrfToken },
      credentials: 'include'
    })
    if (!result || typeof result !== 'object' ||
        !('user' in result) || !result.user || typeof result.user !== 'object' ||
        !('id' in result.user) || typeof result.user.id !== 'string' ||
        !('expiresAt' in result) || typeof result.expiresAt !== 'string') {
      throw new Error('The authentication service returned an invalid application session.')
    }
    const expiresAt = Date.parse(result.expiresAt)
    const nextCsrfToken = readCsrfCookie()
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now() || !nextCsrfToken) {
      throw new Error('The authentication service did not renew the application session.')
    }
    serverUser.value = {
      id: result.user.id,
      email: 'email' in result.user && typeof result.user.email === 'string' ? result.user.email : null
    }
    appSessionExpiresAt.value = expiresAt
    return nextCsrfToken
  }

  async function loadTenantMemberships(): Promise<TenantMembership[]> {
    membershipLookupStatus.value = 'loading'
    try {
      const result = await $fetch<unknown>(`${apiBase()}/api/account/tenants`, {
        headers: await accessHeaders(false)
      })
      memberships.value = parseTenantMemberships(result)
      membershipLookupStatus.value = 'ready'
      return memberships.value
    } catch (error) {
      membershipLookupStatus.value = 'error'
      throw error
    }
  }

  async function accessHeaders(requireTenant = true): Promise<Record<string, string>> {
    if (config.public.serverOwnedAuth) {
      if (!usesSameOriginApi()) {
        throw new Error('Server-owned GPTpatient authentication requires a same-origin API.')
      }
      const headers: Record<string, string> = { 'X-GPTMD-CSRF': await ensureServerOwnedAppSession() }
      if (!requireTenant) return headers
      if (!selectedTenantId.value) {
        const tenantIds = (await loadTenantMemberships()).map((membership) => membership.tenantId)
        if (tenantIds.length === 1) selectedTenantId.value = tenantIds[0] ?? null
        else if (tenantIds.length === 0) throw new Error('This Google account does not have an active GPTpatient workspace yet.')
        else throw new Error('Choose a GPTpatient workspace from your account page before continuing.')
      }
      if (!selectedTenantId.value) throw new Error('Choose an active GPTpatient workspace before continuing.')
      headers['X-GPTMD-Tenant-ID'] = selectedTenantId.value
      return headers
    }

    const accessToken = session.value?.access_token
    if (!accessToken) {
      if (!isConfigured.value) return {}
      throw new Error('Sign in to use your GPTpatient account.')
    }

    const headers: Record<string, string> = usesSameOriginApi()
      ? { 'X-GPTMD-CSRF': await ensureAppSession(accessToken) }
      : { Authorization: `Bearer ${accessToken}` }
    if (!requireTenant) return headers

    if (!selectedTenantId.value) {
      const tenantIds = (await loadTenantMemberships()).map((membership) => membership.tenantId)
      if (tenantIds.length === 1) selectedTenantId.value = tenantIds[0] ?? null
      else if (tenantIds.length === 0) throw new Error('This Google account does not have an active GPTpatient workspace yet.')
      else throw new Error('Choose a GPTpatient workspace from your account page before continuing.')
    }

    if (!selectedTenantId.value) throw new Error('Choose an active GPTpatient workspace before continuing.')
    headers['X-GPTMD-Tenant-ID'] = selectedTenantId.value
    return headers
  }

  async function signInWithGoogle(): Promise<void> {
    if (!isConfigured.value) throw new Error('Self-hosted Supabase is not configured.')
    if (config.public.serverOwnedAuth) {
      const route = useRoute()
      const requestedPath = route.query.redirect
      const redirect = typeof requestedPath === 'string' && requestedPath.startsWith('/') && !requestedPath.startsWith('//')
        ? requestedPath
        : '/'
      await navigateTo(`/auth/login?redirect=${encodeURIComponent(redirect)}`, { external: true })
      return
    }
    const supabase = useSupabaseClient()
    const redirectInfo = useSupabaseCookieRedirect()
    const route = useRoute()
    const requestedPath = route.query.redirect
    redirectInfo.path.value = typeof requestedPath === 'string' && requestedPath.startsWith('/') && !requestedPath.startsWith('//')
      ? requestedPath
      : '/'
    const redirectTo = new URL('/confirm', window.location.origin).toString()
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo }
    })
    if (error) throw error
  }

  async function signOut(): Promise<void> {
    if (config.public.serverOwnedAuth) {
      const csrfToken = readCsrfCookie()
      if (csrfToken) {
        await $fetch('/auth/logout', {
          method: 'POST',
          headers: { 'X-GPTMD-CSRF': csrfToken },
          credentials: 'include'
        })
      }
      appSessionExpiresAt.value = 0
      serverUser.value = null
      selectedTenantId.value = null
      memberships.value = []
      membershipLookupStatus.value = 'idle'
      await navigateTo('/login')
      return
    }

    const supabase = useSupabaseClient()
    if (usesSameOriginApi() && session.value?.access_token) {
      const headers = await accessHeaders(false)
      await $fetch(`${apiBase()}/api/auth/session`, {
        method: 'DELETE',
        headers,
        credentials: 'include'
      })
    }
    await supabase.auth.signOut()
    appSessionExpiresAt.value = 0
    selectedTenantId.value = null
    memberships.value = []
    membershipLookupStatus.value = 'idle'
    await navigateTo('/login')
  }

  return {
    user,
    memberships,
    membershipLookupStatus,
    selectedTenantId,
    isConfigured,
    accessHeaders,
    loadTenantMemberships,
    signInWithGoogle,
    signOut
  }
}
