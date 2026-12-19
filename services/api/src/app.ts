import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import express, { type ErrorRequestHandler, type Express } from 'express'
import { rateLimit } from 'express-rate-limit'
import {
  DEFAULT_REQUEST_RATE_LIMITS,
  ExpressRedisRateLimitStore,
  hashRateLimitKey,
  type RequestRateLimitLimits,
  type RequestRateLimitStore
} from './request-rate-limit.ts'
import { isJwtConfigurationReady, verifyAccessToken, type JwtConfiguration } from './auth.ts'
import { hashAuthSessionSecret, type AuthSessionStore } from './auth-sessions.ts'
import {
  BoundedSetupQueue,
  DEFAULT_SETUP_QUEUE_LIMITS,
  SetupQueueFullError,
  SetupQueueTimeoutError,
  type SetupQueueLimits
} from './bounded-setup-queue.ts'
import {
  BoundedProviderCapacity,
  DEFAULT_PROVIDER_CAPACITY_LIMITS,
  ProviderCapacityFullError,
  ProviderCapacityTimeoutError,
  ProviderCapacityUnavailableError,
  type ProviderCapacityLimits
} from './provider-capacity.ts'
import type { ProviderCapacityAdmissionStore } from './provider-capacity-store.ts'
import {
  PATIENT_SCENARIO_POLICY_VERSION,
  PATIENT_SCENARIO_PROMPT_VERSION,
  PATIENT_SCENARIO_SCHEMA_VERSION,
  type GeneratedPatientScenario,
  type PatientScenarioVersionPins
} from './patient-profile.ts'
import {
  AssessmentDraftFieldsSchema,
  AssessmentDraftResponseSchema,
  AssessmentFieldsSchema,
  CurrentEncounterResponseSchema,
  LearnerInputModalitySchema,
  LocalTranscriptUtteranceSchema,
  LocalUtteranceRequestSchema,
  PatientScenarioSetupResponseSchema,
  SessionCreatedResponseSchema,
  type ProviderUsageSample
} from './session-contracts.ts'
import type { PatientTurnGenerationContext } from './patient-turn.ts'
import type { ResponsesTimingRecorder } from './response-timing.ts'
import type { SessionCommitTimingRecorder } from './patient-state-store.ts'
import type { PatientTurnResult, ScenarioSetupResult, SessionStore, StoreResult } from './session-store.ts'
import type { SessionArchiveStore } from './session-archives.ts'
import type { TokenEntitlementStore } from './token-entitlements.ts'
import {
  parseConsumerTokenCatalog,
  projectConsumerStoreCatalog,
  type ConsumerTokenCatalogStore
} from './consumer-token-catalog.ts'
import type { TenantEntitlementAdminStore, TenantEntitlementPolicy } from './tenant-entitlements.ts'
import {
  OPENAI_SPEECH_VOICES,
  applyApprovedPatientVariantSettings,
  PatientVariantSettingsSchema,
  type PatientVariantSettings,
  type PatientVariantSettingsStore
} from './patient-variant-settings.ts'
import {
  getOrganizationAiTimePeriodBounds,
  OrganizationAiMemberAssignmentInputSchema,
  OrganizationAiMemberAssignmentImportSchema,
  OrganizationAiMemberRosterInvitationImportSchema,
  OrganizationAiTimeBudgetSettingsSchema,
  getProratedMonthlyDepartmentTokens,
  type OrganizationAiTimeBudgetSettings,
  type OrganizationAiTimeBudgetStore
} from './organization-ai-time-budget.ts'
import {
  ProviderTokenBudgetExceeded,
  type ProviderTokenOperation,
  type ProviderTokenReservation
} from './provider-token-reservations.ts'
import {
  SYSTEM_SERVICES,
  type SystemOperationsClient,
  type SystemService
} from './system-operations.ts'
import type { SystemSpeechStore } from './system-speech.ts'

const MAX_PATIENT_RECORDING_BYTES = 5 * 1024 * 1024
const AUTH_SESSION_COOKIE_NAME = 'gptmd_session'
const AUTH_CSRF_COOKIE_NAME = 'gptmd_csrf'

function requestCookie(header: string | undefined, name: string): { present: boolean; value: string | null } {
  const matches = (header ?? '').split(';').map((part) => part.trim()).filter((part) => part.startsWith(`${name}=`))
  if (matches.length === 0) return { present: false, value: null }
  if (matches.length !== 1) return { present: true, value: null }
  const value = matches[0]?.slice(name.length + 1) ?? ''
  return { present: true, value: /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null }
}

function sameSecret(left: string, rightHash: string): boolean {
  if (!/^[0-9a-f]{64}$/.test(rightHash)) return false
  const leftHash = Buffer.from(hashAuthSessionSecret(left), 'hex')
  const expectedHash = Buffer.from(rightHash, 'hex')
  return timingSafeEqual(leftHash, expectedHash)
}

function isUnsafeMethod(method: string): boolean {
  return !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())
}

function serializeCookie(
  name: string,
  value: string,
  options: { maxAge: number; secure: boolean; httpOnly: boolean; sameSite: 'Lax' | 'Strict' }
): string {
  return [
    `${name}=${value}`,
    'Path=/',
    `Max-Age=${options.maxAge}`,
    `Expires=${new Date(Date.now() + options.maxAge * 1_000).toUTCString()}`,
    `SameSite=${options.sameSite}`,
    ...(options.secure ? ['Secure'] : []),
    ...(options.httpOnly ? ['HttpOnly'] : [])
  ].join('; ')
}

function clearAuthCookies(secure: boolean): string[] {
  const sessionName = secure ? '__Host-gptmd_session' : AUTH_SESSION_COOKIE_NAME
  const csrfName = secure ? '__Host-gptmd_csrf' : AUTH_CSRF_COOKIE_NAME
  return [sessionName, csrfName].map((name) =>
    `${name}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Strict${secure ? '; Secure' : ''}`
  )
}

export interface RedisProbe {
  readonly isOpen: boolean
  connect(): Promise<unknown>
  ping(): Promise<string>
}

export interface PostgresProbe {
  query(): Promise<unknown>
}

export interface ApiDependencies {
  redis: RedisProbe | null
  postgres: PostgresProbe | null
  openaiConfigured: boolean
  generatePatientScenario: ((
    versions: PatientScenarioVersionPins,
    asOf: Date,
    scenarioSeed: string,
    recordTiming?: ResponsesTimingRecorder,
    recordProviderUsage?: (usage: ProviderUsageSample) => Promise<void>,
    reserveProviderTokens?: (inputTokens: number, outputTokenCap: number) => Promise<ProviderTokenReservation>
  ) => Promise<GeneratedPatientScenario>) | null
  generatePatientTurn: ((
    context: PatientTurnGenerationContext,
    recordTiming?: ResponsesTimingRecorder,
    reserveProviderTokens?: (inputTokens: number, outputTokenCap: number) => Promise<ProviderTokenReservation>
  ) => Promise<{
    responseId: string
    output: unknown
    providerUsage: ProviderUsageSample | null
    provider?: 'openai' | 'anthropic'
  }>) | null
  reserveProviderTokens: ((input: {
    tenantId: string
    subjectId: string
    sessionId: string
    operation: ProviderTokenOperation
    inputTokens: number
    outputTokenCap: number
  }) => Promise<ProviderTokenReservation>) | null
  createTranscriptionCall: ((sdpOffer: string) => Promise<{
    answerSdp: string
    providerCallId: string
    providerSessionId: string
  }>) | null
  observeTranscriptionUsage: ((
    providerCallId: string,
    onUsage: (usage: { eventId: string; seconds: number }) => Promise<void>,
    onDisconnect: () => Promise<void>
  ) => Promise<() => Promise<void>>) | null
  hangupTranscriptionCall: ((providerCallId: string) => Promise<void>) | null
  model: string
  jwt: JwtConfiguration
  sessionStore: SessionStore | null
  authSessionStore?: AuthSessionStore | null
  authSessionCookieSecure?: boolean
  tenantEntitlementAdminStore?: TenantEntitlementAdminStore | null
  patientVariantSettingsStore?: PatientVariantSettingsStore | null
  organizationAiTimeBudgetStore?: OrganizationAiTimeBudgetStore | null
  sessionArchiveStore?: SessionArchiveStore | null
  consumerTokenCatalogStore?: ConsumerTokenCatalogStore | null
  tokenEntitlementStore?: TokenEntitlementStore | null
  systemAdminSubjectIds?: ReadonlySet<string>
  systemOperations?: SystemOperationsClient | null
  systemSpeechStore?: SystemSpeechStore | null
  synthesizePatientSpeech?: ((input: { text: string; voice: typeof OPENAI_SPEECH_VOICES[number] }) => Promise<AsyncIterable<Uint8Array>>) | null
  sampleSystemResources?: () => unknown
  setupQueueLimits?: SetupQueueLimits
  providerCapacityLimits?: ProviderCapacityLimits
  providerCapacityStore?: ProviderCapacityAdmissionStore | null
  recordSessionCommitTiming?: SessionCommitTimingRecorder
  allowedOrigins?: string[]
  trustedProxyAddresses?: string[]
  requestRateLimitStore: RequestRateLimitStore | null
  requestRateLimitLimits?: RequestRateLimitLimits
}

const validInput = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= 12_000

const entitlementLimitKeys = [
  'monthlySessionQuota', 'monthlySessionQuotaPerUser', 'monthlyResponseQuota',
  'monthlyResponseQuotaPerUser', 'responseQuotaPerSession', 'maxActiveSessions',
  'monthlyAudioTranscriptionSessionQuota'
] as const

function parseTenantEntitlementPolicy(value: unknown): TenantEntitlementPolicy | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const booleanKeys = [
    'sessionsEnabled', 'responsesEnabled', 'audioTranscriptionEnabled',
    'audioTranscriptionPrivacyApproved'
  ] as const
  if (booleanKeys.some((key) => typeof record[key] !== 'boolean')) return null
  if (entitlementLimitKeys.some((key) => record[key] !== null &&
    (!Number.isInteger(record[key]) || (record[key] as number) < 0 || (record[key] as number) > 2_147_483_647))) return null
  const allowedKeys = new Set<string>([...booleanKeys, ...entitlementLimitKeys])
  if (Object.keys(record).some((key) => !allowedKeys.has(key)) || Object.keys(record).length !== allowedKeys.size) return null
  return Object.fromEntries([...booleanKeys, ...entitlementLimitKeys].map((key) => [key, record[key]])) as unknown as TenantEntitlementPolicy
}

export function createApiApp(dependencies: ApiDependencies): Express {
  const app = express()
  const setupQueue = new BoundedSetupQueue(dependencies.setupQueueLimits ?? DEFAULT_SETUP_QUEUE_LIMITS)
  const providerCapacity = new BoundedProviderCapacity(
    dependencies.providerCapacityLimits ?? DEFAULT_PROVIDER_CAPACITY_LIMITS,
    undefined,
    dependencies.providerCapacityStore ?? null
  )
  const requestRateLimits = dependencies.requestRateLimitLimits ?? DEFAULT_REQUEST_RATE_LIMITS
  const apiRequestRateLimiter = rateLimit({
    ...(dependencies.requestRateLimitStore
      ? { store: new ExpressRedisRateLimitStore(dependencies.requestRateLimitStore) }
      : {}),
    windowMs: requestRateLimits.windowSeconds * 1_000,
    limit: requestRateLimits.perIp,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_request, response) => {
      response.status(429).json({ error: 'Too many requests; retry later' })
    }
  })
  const rateLimitStoreErrorHandler: ErrorRequestHandler = (error, _request, response, next) => {
    if (error) {
      response.status(503).json({ error: 'Request rate limiting is unavailable' })
      return
    }
    next()
  }
  const authSessionCookieSecure = dependencies.authSessionCookieSecure ?? false
  const authSessionCookieName = authSessionCookieSecure ? '__Host-gptmd_session' : AUTH_SESSION_COOKIE_NAME
  const authCsrfCookieName = authSessionCookieSecure ? '__Host-gptmd_csrf' : AUTH_CSRF_COOKIE_NAME
  app.disable('x-powered-by')
  app.set('trust proxy', dependencies.trustedProxyAddresses ?? [])
  app.use((_request, response, next) => {
    response.setHeader('X-Request-ID', randomUUID())
    next()
  })
  app.use((request, response, next) => {
    const origin = request.header('origin')
    const allowed = origin && dependencies.allowedOrigins?.includes(origin)
    if (origin && !allowed) {
      if (request.method === 'OPTIONS') response.sendStatus(403)
      else response.status(403).json({ error: 'Origin is not allowed' })
      return
    }
    if (allowed && origin) {
      response.setHeader('Access-Control-Allow-Origin', origin)
      response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
      response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key, X-GPTMD-CSRF, X-GPTMD-Tenant-ID')
      response.setHeader('Access-Control-Expose-Headers', 'Server-Timing, X-Request-ID, X-GPTMD-Turn-ID, Content-Disposition')
      response.setHeader('Vary', 'Origin')
    }
    next()
  })
  app.use('/api', apiRequestRateLimiter)
  app.use('/api', rateLimitStoreErrorHandler)
  app.use('/api', (_request, response, next) => {
    if (!dependencies.requestRateLimitStore) {
      response.status(503).json({ error: 'Request rate limiting is unavailable' })
      return
    }
    next()
  })
  app.use((request, response, next) => {
    if (request.method === 'OPTIONS') response.sendStatus(204)
    else next()
  })
  app.use(express.json({ limit: '1mb' }))

  app.post('/api/auth/session', async (request, response) => {
    const store = dependencies.authSessionStore
    if (!store || !isJwtConfigurationReady(dependencies.jwt)) {
      response.status(503).json({ error: 'Server-owned authentication sessions are not configured' })
      return
    }
    const match = request.header('authorization')?.match(/^Bearer ([A-Za-z0-9_.-]+)$/)
    const identity = match ? await verifyAccessToken(match[1] ?? '', dependencies.jwt) : null
    const expiresAt = identity?.expiresAt ? new Date(identity.expiresAt * 1_000) : null
    if (!identity || !expiresAt || expiresAt.getTime() <= Date.now()) {
      response.status(401).json({ error: 'A valid, unexpired bearer session is required to create an application session' })
      return
    }
    const rateLimitStore = dependencies.requestRateLimitStore
    if (!rateLimitStore) {
      response.status(503).json({ error: 'Request rate limiting is unavailable' })
      return
    }
    try {
      const allowed = await applyRequestRateLimit(
        rateLimitStore,
        hashRateLimitKey('identity', `auth-session\u0000${identity.subjectId}`),
        requestRateLimits.perIdentity,
        requestRateLimits,
        response
      )
      if (!allowed) return

      const maxAge = Math.floor((expiresAt.getTime() - Date.now()) / 1_000)
      if (maxAge < 1) {
        response.status(401).json({ error: 'The bearer session expired before an application session could be created' })
        return
      }
      const sessionToken = randomBytes(32).toString('base64url')
      const csrfToken = randomBytes(32).toString('base64url')
      const previousSession = requestCookie(request.header('cookie'), authSessionCookieName)
      await store.create({
        sessionToken,
        csrfToken,
        identity,
        expiresAt,
        ...(previousSession.value ? { previousSessionToken: previousSession.value } : {})
      })
      response.setHeader('Cache-Control', 'no-store')
      response.append('Set-Cookie', serializeCookie(authSessionCookieName, sessionToken, {
        maxAge,
        secure: authSessionCookieSecure,
        httpOnly: true,
        sameSite: 'Lax'
      }))
      response.append('Set-Cookie', serializeCookie(authCsrfCookieName, csrfToken, {
        maxAge,
        secure: authSessionCookieSecure,
        httpOnly: false,
        sameSite: 'Strict'
      }))
      response.status(201).json({ expiresAt: expiresAt.toISOString() })
    } catch {
      response.status(503).json({ error: 'Server-owned authentication session could not be created' })
    }
  })

  app.use('/api', async (request, response, next) => {
    if (!dependencies.sessionStore || !isJwtConfigurationReady(dependencies.jwt)) {
      response.status(503).json({ error: 'Authentication and session storage are not configured' })
      return
    }
    const sessionCookie = requestCookie(request.header('cookie'), authSessionCookieName)
    let identity: Awaited<ReturnType<typeof verifyAccessToken>>
    if (sessionCookie.present) {
      if (!sessionCookie.value || !dependencies.authSessionStore) {
        response.status(401).json({ error: 'Valid application session authentication is required' })
        return
      }
      try {
        const storedSession = await dependencies.authSessionStore.get(sessionCookie.value)
        if (!storedSession) {
          response.status(401).json({ error: 'Application session has expired or been revoked' })
          return
        }
        if (isUnsafeMethod(request.method)) {
          const csrfCookie = requestCookie(request.header('cookie'), authCsrfCookieName)
          const csrfHeader = request.header('x-gptmd-csrf')
          if (!csrfCookie.value || !csrfHeader ||
              !sameSecret(csrfCookie.value, storedSession.csrfTokenHash) ||
              !sameSecret(csrfHeader, storedSession.csrfTokenHash)) {
            response.status(403).json({ error: 'A valid CSRF token is required for this request' })
            return
          }
        }
        identity = {
          subjectId: storedSession.subjectId,
          ...(storedSession.tenantId ? { tenantId: storedSession.tenantId } : {}),
          ...(storedSession.email ? { email: storedSession.email } : {}),
          expiresAt: Math.floor(storedSession.expiresAt.getTime() / 1_000)
        }
        request.authSession = { token: sessionCookie.value, session: storedSession }
      } catch {
        response.status(503).json({ error: 'Authentication service is unavailable' })
        return
      }
    } else {
      const authorization = request.header('authorization')
      const match = authorization?.match(/^Bearer ([A-Za-z0-9_.-]+)$/)
      identity = match ? await verifyAccessToken(match[1] ?? '', dependencies.jwt) : null
    }
    if (!identity) {
      response.status(401).json({ error: 'Valid application session or bearer authentication is required' })
      return
    }
    try {
      const rateLimitStore = dependencies.requestRateLimitStore
      if (!rateLimitStore) {
        response.status(503).json({ error: 'Request rate limiting is unavailable' })
        return
      }
      const allowed = await applyRequestRateLimit(
        rateLimitStore,
        hashRateLimitKey('identity', request.path.startsWith('/system-admin')
          ? `system-admin\u0000${identity.subjectId}`
          : `${request.header('x-gptmd-tenant-id') ?? identity.tenantId ?? ''}\u0000${identity.subjectId}`),
        requestRateLimits.perIdentity,
        requestRateLimits,
        response
      )
      if (!allowed) return
      if (request.path.startsWith('/system-admin')) {
        if (!dependencies.systemAdminSubjectIds?.has(identity.subjectId)) {
          response.status(403).json({ error: 'GPTMD system administrator access is required' })
          return
        }
        request.identity = identity
        next()
        return
      }
      if (request.method === 'GET' && request.path === '/account/tenants') {
        request.identity = identity
        next()
        return
      }
      if (request.method === 'GET' && request.path === '/store/consumer-tokens') {
        request.identity = identity
        next()
        return
      }
      if (request.method === 'DELETE' && request.path === '/auth/session') {
        request.identity = identity
        next()
        return
      }
      const memberships = await dependencies.sessionStore.getActiveMemberships(identity.subjectId)
      const requestedTenant = request.header('x-gptmd-tenant-id') ?? identity.tenantId
      const selectedMembership = requestedTenant
        ? memberships.find((membership) => membership.tenantId === requestedTenant)
        : memberships.length === 1 ? memberships[0] : undefined
      if (memberships.length === 0) {
        response.status(403).json({ error: 'Active tenant membership is required' })
        return
      }
      if (!selectedMembership && memberships.length > 1 && !requestedTenant) {
        response.status(409).json({ error: 'Choose an active GPTMD tenant before continuing' })
        return
      }
      if (!selectedMembership) {
        response.status(403).json({ error: 'Active tenant membership is required' })
        return
      }
      const principal = {
        subjectId: identity.subjectId,
        tenantId: selectedMembership.tenantId,
        role: selectedMembership.role
      }
      if (request.path.startsWith('/admin/')) {
        if (principal.role !== 'customer_admin') {
          response.status(403).json({ error: 'Customer administrator role is required' })
          return
        }
      } else if (request.path.startsWith('/instructor/')) {
        if (principal.role !== 'instructor') {
          response.status(403).json({ error: 'Instructor role is required' })
          return
        }
      } else if (principal.role !== 'learner') {
        response.status(403).json({ error: 'Learner role is required for encounter API routes' })
        return
      }
      request.principal = principal
      next()
    } catch {
      response.status(503).json({ error: 'Authentication service is unavailable' })
    }
  })

  app.get('/healthz', (_request, response) => {
    response.json({ status: 'ok', service: 'gptmd-api' })
  })

  app.delete('/api/auth/session', async (request, response) => {
    try {
      if (request.authSession) await dependencies.authSessionStore?.revoke(request.authSession.token)
      for (const cookie of clearAuthCookies(authSessionCookieSecure)) response.append('Set-Cookie', cookie)
      response.sendStatus(204)
    } catch {
      response.status(503).json({ error: 'Application session could not be revoked' })
    }
  })

  app.get('/api/account/tenants', async (request, response) => {
    const identity = request.identity
    if (!identity || !dependencies.sessionStore) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    try {
      if (identity.email) {
        await dependencies.organizationAiTimeBudgetStore?.claimPendingMemberRosterInvitations?.(
          identity.subjectId, identity.email
        )
      }
      response.json({ memberships: await dependencies.sessionStore.getActiveMemberships(identity.subjectId) })
    } catch {
      response.status(503).json({ error: 'Account service is unavailable' })
    }
  })

  app.get('/api/system-admin/overview', async (request, response) => {
    const identity = request.identity
    if (!identity) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    const [redisResult, postgresResult] = await Promise.allSettled([
      dependencies.redis ? (async () => {
        if (!dependencies.redis?.isOpen) await dependencies.redis?.connect()
        await dependencies.redis?.ping()
      })() : Promise.reject(new Error('Redis is not configured')),
      dependencies.postgres?.query() ?? Promise.reject(new Error('PostgreSQL is not configured'))
    ])
    const operations = dependencies.systemOperations
      ? await dependencies.systemOperations.execute({
        action: 'overview', actor: identity.subjectId, requestId: randomUUID()
      })
      : { ok: false as const, error: 'unavailable' as const }
    const systemdUnits = operations.ok ? operations.units : []
    response.setHeader('Cache-Control', 'no-store, private')
    response.json({
      observedAt: new Date().toISOString(),
      operatorAvailable: operations.ok,
      systemdUnits,
      apiProcess: dependencies.sampleSystemResources?.() ?? null,
      dependencies: {
        postgres: postgresResult.status === 'fulfilled' ? 'ready' : 'unavailable',
        redis: redisResult.status === 'fulfilled' ? 'ready' : 'unavailable',
        openai: dependencies.openaiConfigured ? 'configured' : 'missing',
        authentication: isJwtConfigurationReady(dependencies.jwt) ? 'configured' : 'missing'
      }
    })
  })

  app.get('/api/system-admin/logs', async (request, response) => {
    const identity = request.identity
    const service = request.query.service
    const limit = Number(request.query.limit ?? 100)
    if (!identity) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    if (!SYSTEM_SERVICES.includes(service as SystemService) || !Number.isInteger(limit) || limit < 1 || limit > 200) {
      response.status(400).json({ error: 'A supported service and bounded log limit are required' })
      return
    }
    const result = await dependencies.systemOperations?.execute({
      action: 'logs', actor: identity.subjectId, requestId: randomUUID(),
      service: service as SystemService, limit
    })
    if (!result?.ok) {
      response.status(503).json({ error: 'System logs are unavailable' })
      return
    }
    response.setHeader('Cache-Control', 'no-store, private')
    response.json({ service, logs: result.logs ?? [] })
  })

  app.post('/api/system-admin/restart', async (request, response) => {
    const identity = request.identity
    const service = request.body?.service
    if (!identity) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    if (!SYSTEM_SERVICES.includes(service as SystemService) || request.body?.confirmation !== service) {
      response.status(400).json({ error: 'Select a supported GPTMD service and confirm its name' })
      return
    }
    const result = await dependencies.systemOperations?.execute({
      action: 'restart', actor: identity.subjectId, requestId: randomUUID(), service: service as SystemService
    })
    if (!result?.ok) {
      response.status(result?.error === 'rate_limited' ? 429 : 503)
        .json({ error: 'The GPTMD service could not be restarted', code: result?.error ?? 'unavailable' })
      return
    }
    response.setHeader('Cache-Control', 'no-store, private')
    response.json({ status: 'restarted', service, units: result.units })
  })

  app.post('/api/system-admin/rotate-logs', async (request, response) => {
    const identity = request.identity
    if (!identity) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    if (request.body?.confirmation !== 'ROTATE GPTMD LOGS') {
      response.status(400).json({ error: 'Explicit log rotation confirmation is required' })
      return
    }
    const result = await dependencies.systemOperations?.execute({
      action: 'rotate-logs', actor: identity.subjectId, requestId: randomUUID()
    })
    if (!result?.ok) {
      response.status(result?.error === 'rate_limited' ? 429 : 503)
        .json({ error: 'GPTMD log rotation is unavailable', code: result?.error ?? 'unavailable' })
      return
    }
    response.setHeader('Cache-Control', 'no-store, private')
    response.json({ status: 'rotated', completedAt: result.completedAt })
  })

  app.get('/api/system-admin/consumer-catalog', async (request, response) => {
    const identity = request.identity
    const store = dependencies.consumerTokenCatalogStore
    if (!identity) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'Consumer catalog administration is unavailable' })
      return
    }
    try {
      const catalog = await store.get()
      response.setHeader('Cache-Control', 'no-store, private')
      response.json({ catalog, storefront: projectConsumerStoreCatalog(catalog) })
    } catch {
      response.status(503).json({ error: 'Consumer catalog could not be loaded' })
    }
  })

  app.get('/api/store/consumer-tokens', async (request, response) => {
    const identity = request.identity
    const store = dependencies.consumerTokenCatalogStore
    if (!identity) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'Token plans are unavailable' })
      return
    }
    try {
      const storefront = projectConsumerStoreCatalog(await store.get())
      response.setHeader('Cache-Control', 'no-store, private')
      response.json({ storefront })
    } catch {
      response.status(503).json({ error: 'Token plans could not be loaded' })
    }
  })

  app.put('/api/system-admin/consumer-catalog', async (request, response) => {
    const identity = request.identity
    const store = dependencies.consumerTokenCatalogStore
    if (!identity) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'Consumer catalog administration is unavailable' })
      return
    }
    const catalog = parseConsumerTokenCatalog(request.body)
    if (!catalog) {
      response.status(400).json({ error: 'Provide a base token amount, currency, fixed monthly tiers, and valid unique add-on products' })
      return
    }
    try {
      const saved = await store.save(identity.subjectId, catalog)
      if (saved === 'conflict') {
        response.status(409).json({ error: 'The consumer catalog changed in another session. Reload before saving.' })
        return
      }
      response.setHeader('Cache-Control', 'no-store, private')
      response.json({ catalog: saved, storefront: projectConsumerStoreCatalog(saved) })
    } catch {
      response.status(503).json({ error: 'Consumer catalog could not be saved' })
    }
  })

  app.get('/api/account/archives', async (request, response) => {
    const principal = request.principal
    const store = dependencies.sessionArchiveStore
    if (!principal || principal.role !== 'learner') {
      response.status(403).json({ error: 'Learner role is required for encounter archives' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'Transcript archives are unavailable' })
      return
    }
    try {
      response.setHeader('Cache-Control', 'no-store, private')
      response.json({ archives: await store.listOwnedArchives(principal) })
    } catch {
      response.status(503).json({ error: 'Transcript archives could not be loaded' })
    }
  })

  app.get('/api/account/practice-metrics', async (request, response) => {
    const principal = request.principal
    const store = dependencies.sessionStore
    if (!principal || principal.role !== 'learner') {
      response.status(403).json({ error: 'Learner role is required for personal practice activity' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'Practice activity reporting is unavailable' })
      return
    }
    try {
      const activity = await store.getPracticeActivitySummary(principal)
      response.setHeader('Cache-Control', 'no-store, private')
      response.json({ activity })
    } catch {
      response.status(503).json({ error: 'Practice activity could not be loaded' })
    }
  })

  app.get('/api/account/usage', async (request, response) => {
    const principal = request.principal
    const store = dependencies.organizationAiTimeBudgetStore
    if (!principal || principal.role !== 'learner') {
      response.status(403).json({ error: 'Learner role is required for personal usage' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'Personal usage reporting is unavailable' })
      return
    }
    try {
      const now = new Date()
      const startAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
      const endAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
      const usage = await store.getSubjectUsageSummary(principal.tenantId, principal.subjectId, startAt, endAt)
      response.setHeader('Cache-Control', 'no-store, private')
      response.json({ periodStart: startAt.toISOString(), periodEnd: endAt.toISOString(), usage })
    } catch {
      response.status(503).json({ error: 'Personal usage could not be loaded' })
    }
  })

  app.get('/api/account/usage-ledger', async (request, response) => {
    const principal = request.principal
    const store = dependencies.organizationAiTimeBudgetStore
    if (!principal || principal.role !== 'learner') {
      response.status(403).json({ error: 'Learner role is required for personal usage history' })
      return
    }
    if (!store?.getSubjectUsageLedger) {
      response.status(503).json({ error: 'Personal usage history is unavailable' })
      return
    }
    try {
      const entries = await store.getSubjectUsageLedger(principal.tenantId, principal.subjectId, 100)
      response.setHeader('Cache-Control', 'no-store, private')
      response.json({ entries })
    } catch {
      response.status(503).json({ error: 'Personal usage history could not be loaded' })
    }
  })

  app.get('/api/account/token-buckets', async (request, response) => {
    const principal = request.principal
    const store = dependencies.tokenEntitlementStore
    if (!principal || principal.role !== 'learner') {
      response.status(403).json({ error: 'Learner role is required for token balance details' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'Token balance reporting is unavailable' })
      return
    }
    try {
      const buckets = await store.getSubjectBuckets(principal.tenantId, principal.subjectId)
      response.setHeader('Cache-Control', 'no-store, private')
      response.json({ buckets })
    } catch {
      response.status(503).json({ error: 'Token balances could not be loaded' })
    }
  })

  app.get('/api/admin/entitlements', async (request, response) => {
    const principal = request.principal
    const store = dependencies.tenantEntitlementAdminStore
    if (!principal || principal.role !== 'customer_admin') {
      response.status(403).json({ error: 'Customer administrator role is required' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'Entitlement administration is unavailable' })
      return
    }
    try {
      const policy = await store.getPolicy(principal.tenantId)
      if (!policy) response.status(404).json({ error: 'Workspace not found' })
      else response.json({ policy })
    } catch {
      response.status(503).json({ error: 'Entitlement policy could not be loaded' })
    }
  })

  app.put('/api/admin/entitlements', async (request, response) => {
    const principal = request.principal
    const store = dependencies.tenantEntitlementAdminStore
    if (!principal || principal.role !== 'customer_admin') {
      response.status(403).json({ error: 'Customer administrator role is required' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'Entitlement administration is unavailable' })
      return
    }
    const policy = parseTenantEntitlementPolicy(request.body)
    if (!policy) {
      response.status(400).json({ error: 'Provide all entitlement flags and non-negative integer limits; use null for unlimited limits' })
      return
    }
    try {
      const updated = await store.updatePolicy(principal.tenantId, principal.subjectId, policy)
      if (!updated) response.status(404).json({ error: 'Workspace not found' })
      else response.json({ policy: updated })
    } catch {
      response.status(503).json({ error: 'Entitlement policy could not be saved' })
    }
  })

  app.get('/api/admin/ai-time-budget', async (request, response) => {
    const principal = request.principal
    const store = dependencies.organizationAiTimeBudgetStore
    if (!principal || principal.role !== 'customer_admin') {
      response.status(403).json({ error: 'Customer administrator role is required' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'AI-time budget controls are unavailable' })
      return
    }
    try {
      const settings = await store.getSettings(principal.tenantId)
      let usage = null
      let reservationSummary = null
      if (settings) {
        const period = getOrganizationAiTimePeriodBounds(
          settings.organizationPeriod.anchorDate,
          settings.organizationPeriod.months
        )
        ;[usage, reservationSummary] = await Promise.all([
          store.getUsageSummary(principal.tenantId, period.startAt, period.endAt),
          store.getReservationSummary(principal.tenantId, period.startAt, period.endAt)
        ])
      }
      response.json({ settings, usage, reservationSummary })
    } catch {
      response.status(503).json({ error: 'AI-time budget settings could not be loaded' })
    }
  })

  app.put('/api/admin/ai-time-budget', async (request, response) => {
    const principal = request.principal
    const store = dependencies.organizationAiTimeBudgetStore
    if (!principal || principal.role !== 'customer_admin') {
      response.status(403).json({ error: 'Customer administrator role is required' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'AI-time budget controls are unavailable' })
      return
    }
    const parsed = OrganizationAiTimeBudgetSettingsSchema.safeParse(request.body)
    if (!parsed.success) {
      response.status(400).json({ error: 'Provide bounded pool and group budgets, a period, and unique group and department codes' })
      return
    }
    try {
      const settings = await store.saveSettings(principal.tenantId, principal.subjectId, parsed.data)
      if (settings === 'conflict') response.status(409).json({ error: 'AI-time budget settings changed; reload before saving' })
      else if (settings === 'assignments_exist') {
        response.status(409).json({ error: 'Move member assignments before deleting an assigned group or department' })
      }
      else if (settings === 'allocation_below_usage') {
        response.status(409).json({ error: 'A group allocation cannot be reduced below settled and reserved tokens in this period' })
      }
      else if (settings === 'period_locked') {
        response.status(409).json({ error: 'The organization renewal period cannot change while included tokens remain valid' })
      }
      else if (!settings) response.status(404).json({ error: 'Workspace not found' })
      else {
        const period = getOrganizationAiTimePeriodBounds(
          settings.organizationPeriod.anchorDate,
          settings.organizationPeriod.months
        )
        const [usage, reservationSummary] = await Promise.all([
          store.getUsageSummary(principal.tenantId, period.startAt, period.endAt),
          store.getReservationSummary(principal.tenantId, period.startAt, period.endAt)
        ])
        response.json({ settings, usage, reservationSummary })
      }
    } catch {
      response.status(503).json({ error: 'AI-time budget settings could not be saved' })
    }
  })

  app.get('/api/admin/ai-time-budget/assignments', async (request, response) => {
    const principal = request.principal
    const store = dependencies.organizationAiTimeBudgetStore
    if (!principal || principal.role !== 'customer_admin') {
      response.status(403).json({ error: 'Customer administrator role is required' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'AI-time assignment controls are unavailable' })
      return
    }
    try {
      const settings = await store.getSettings(principal.tenantId)
      const members = await store.listMemberAssignments(principal.tenantId)
      response.json({
        members,
        groups: settings?.groups.map(({ code, name }) => ({ code, name })) ?? [],
        departments: settings?.departments ?? []
      })
    } catch {
      response.status(503).json({ error: 'AI-time member assignments could not be loaded' })
    }
  })

  app.get('/api/admin/ai-time-budget/member-usage', async (request, response) => {
    const principal = request.principal
    const store = dependencies.organizationAiTimeBudgetStore
    if (!principal || principal.role !== 'customer_admin') {
      response.status(403).json({ error: 'Customer administrator role is required' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'Member usage reporting is unavailable' })
      return
    }
    const now = new Date()
    let settings: OrganizationAiTimeBudgetSettings | null
    try {
      settings = await store.getSettings(principal.tenantId)
    } catch {
      response.status(503).json({ error: 'Member usage reporting is unavailable' })
      return
    }
    const period = settings
      ? getOrganizationAiTimePeriodBounds(settings.organizationPeriod.anchorDate, settings.organizationPeriod.months, now)
      : {
          startAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
          endAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
        }
    try {
      const members = await store.getMemberUsageSummary(principal.tenantId, period.startAt, period.endAt)
      response.setHeader('Cache-Control', 'no-store, private')
      response.json({ periodStart: period.startAt.toISOString(), periodEnd: period.endAt.toISOString(), members })
    } catch {
      response.status(503).json({ error: 'Member usage report could not be loaded' })
    }
  })

  app.get('/api/admin/ai-time-budget/completed-sessions', async (request, response) => {
    const principal = request.principal
    const store = dependencies.organizationAiTimeBudgetStore
    if (!principal || principal.role !== 'customer_admin') {
      response.status(403).json({ error: 'Customer administrator role is required' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'Completion records are unavailable' })
      return
    }
    const now = new Date()
    let settings: OrganizationAiTimeBudgetSettings | null
    try {
      settings = await store.getSettings(principal.tenantId)
    } catch {
      response.status(503).json({ error: 'Completion records are unavailable' })
      return
    }
    const period = settings
      ? getOrganizationAiTimePeriodBounds(settings.organizationPeriod.anchorDate, settings.organizationPeriod.months, now)
      : {
          startAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
          endAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
        }
    try {
      const result = await store.getCompletedSessionRecords(principal.tenantId, period.startAt, period.endAt)
      response.setHeader('Cache-Control', 'no-store, private')
      response.json({
        periodStart: period.startAt.toISOString(),
        periodEnd: period.endAt.toISOString(),
        records: result.records,
        hasMore: result.hasMore,
        certificateBasis: 'completed_simulation_no_ceu_credit'
      })
    } catch {
      response.status(503).json({ error: 'Completion records could not be loaded' })
    }
  })

  app.put('/api/admin/ai-time-budget/assignments', async (request, response) => {
    const principal = request.principal
    const store = dependencies.organizationAiTimeBudgetStore
    if (!principal || principal.role !== 'customer_admin') {
      response.status(403).json({ error: 'Customer administrator role is required' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'AI-time assignment controls are unavailable' })
      return
    }
    const parsed = OrganizationAiMemberAssignmentInputSchema.safeParse(request.body)
    if (!parsed.success) {
      response.status(400).json({ error: 'Provide one active member, unique group codes, and a department code or null' })
      return
    }
    try {
      const assignment = await store.saveMemberAssignment(
        principal.tenantId, principal.subjectId, parsed.data
      )
      if (assignment === 'conflict') {
        response.status(409).json({ error: 'Save organization groups and departments before assigning members' })
      } else if (assignment === 'invalid') {
        response.status(400).json({ error: 'Assignments must reference groups and departments in this workspace' })
      } else if (!assignment) {
        response.status(404).json({ error: 'Active workspace member not found' })
      } else {
        const settings = await store.getSettings(principal.tenantId)
        const department = settings?.departments.find((item) => item.code === assignment.departmentCode)
        const departmentAllocation = department
          ? getProratedMonthlyDepartmentTokens(
            department.monthlyTokensPerUser,
            assignment.departmentAssignedAt ? new Date(assignment.departmentAssignedAt) : new Date()
          )
          : null
        response.json({ assignment, departmentAllocation })
      }
    } catch {
      response.status(503).json({ error: 'AI-time member assignment could not be saved' })
    }
  })

  app.post('/api/admin/ai-time-budget/assignments/import', async (request, response) => {
    const principal = request.principal
    const store = dependencies.organizationAiTimeBudgetStore
    if (!principal || principal.role !== 'customer_admin') {
      response.status(403).json({ error: 'Customer administrator role is required' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'AI-time assignment controls are unavailable' })
      return
    }
    const parsed = OrganizationAiMemberAssignmentImportSchema.safeParse(request.body?.assignments)
    if (!parsed.success) {
      response.status(400).json({ error: 'Provide 1 to 500 valid spreadsheet rows' })
      return
    }
    if (new Set(parsed.data.map(({ subjectId }) => subjectId)).size !== parsed.data.length) {
      response.status(400).json({ error: 'Spreadsheet rows must not repeat a member' })
      return
    }
    try {
      const saved = []
      const failures: Array<{ subjectId: string; error: string }> = []
      for (const assignment of parsed.data) {
        const result = await store.saveMemberAssignment(principal.tenantId, principal.subjectId, assignment)
        if (result === 'invalid') failures.push({ subjectId: assignment.subjectId, error: 'Unknown group or department' })
        else if (result === 'conflict') failures.push({ subjectId: assignment.subjectId, error: 'Save department and group catalogs first' })
        else if (!result) failures.push({ subjectId: assignment.subjectId, error: 'Active workspace member not found' })
        else saved.push(result)
      }
      response.json({ imported: saved.length, failures })
    } catch {
      response.status(503).json({ error: 'Spreadsheet assignments could not be imported' })
    }
  })

  app.post('/api/admin/member-roster/invitations/import', async (request, response) => {
    const principal = request.principal
    const store = dependencies.organizationAiTimeBudgetStore
    if (!principal || principal.role !== 'customer_admin') {
      response.status(403).json({ error: 'Customer administrator role is required' })
      return
    }
    if (!store?.importMemberRosterInvitations) {
      response.status(503).json({ error: 'Member roster invitations are unavailable' })
      return
    }
    const parsed = OrganizationAiMemberRosterInvitationImportSchema.safeParse(request.body?.invitations)
    if (!parsed.success) {
      response.status(400).json({ error: 'Provide 1 to 500 valid email roster rows' })
      return
    }
    if (new Set(parsed.data.map(({ email }) => email)).size !== parsed.data.length) {
      response.status(400).json({ error: 'Email roster rows must not repeat an address' })
      return
    }
    try {
      const result = await store.importMemberRosterInvitations(
        principal.tenantId, principal.subjectId, parsed.data
      )
      if (result === 'conflict') {
        response.status(409).json({ error: 'Save organization groups and departments before importing learner invitations' })
      } else if (result === 'invalid') {
        response.status(400).json({ error: 'Invitation assignments must reference groups and departments in this workspace' })
      } else if (result === 'role_conflict') {
        response.status(409).json({ error: 'A customer-admin invitation cannot be changed through the learner roster import' })
      } else {
        response.json(result)
      }
    } catch {
      response.status(503).json({ error: 'Email roster could not be imported' })
    }
  })

  app.get('/api/system-admin/patient-variant-settings/tenants', async (request, response) => {
    const identity = request.identity
    const store = dependencies.patientVariantSettingsStore
    if (!identity) {
      response.status(403).json({ error: 'GPTMD system administrator access is required' })
      return
    }
    if (!store?.listTenants) {
      response.status(503).json({ error: 'Patient variant settings are unavailable' })
      return
    }
    try {
      response.setHeader('Cache-Control', 'no-store, private')
      response.json({ tenants: await store.listTenants() })
    } catch {
      response.status(503).json({ error: 'Workspace list could not be loaded' })
    }
  })

  app.get('/api/system-admin/tenants/:tenantId/patient-variant-settings', async (request, response) => {
    const identity = request.identity
    const store = dependencies.patientVariantSettingsStore
    const tenantId = request.params.tenantId ?? ''
    if (!identity) {
      response.status(403).json({ error: 'GPTMD system administrator access is required' })
      return
    }
    if (!tenantId.trim() || tenantId.length > 200) {
      response.status(400).json({ error: 'A valid workspace ID is required' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'Patient variant settings are unavailable' })
      return
    }
    try {
      const settings = await store.getSettings(tenantId)
      response.setHeader('Cache-Control', 'no-store, private')
      response.json({ settings })
    } catch {
      response.status(503).json({ error: 'Patient variant settings could not be loaded' })
    }
  })

  app.put('/api/system-admin/tenants/:tenantId/patient-variant-settings', async (request, response) => {
    const identity = request.identity
    const store = dependencies.patientVariantSettingsStore
    const tenantId = request.params.tenantId ?? ''
    if (!identity) {
      response.status(403).json({ error: 'GPTMD system administrator access is required' })
      return
    }
    if (!tenantId.trim() || tenantId.length > 200) {
      response.status(400).json({ error: 'A valid workspace ID is required' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'Patient variant settings are unavailable' })
      return
    }
    const parsed = PatientVariantSettingsSchema.safeParse(request.body)
    if (!parsed.success) {
      response.status(400).json({ error: 'Provide settings for all ten variants; approved settings must be complete and bounded' })
      return
    }
    try {
      const settings = await store.saveSettings(tenantId, identity.subjectId, parsed.data)
      if (settings === 'conflict') response.status(409).json({ error: 'Patient variant settings changed; reload before saving' })
      else if (!settings) response.status(404).json({ error: 'Workspace not found' })
      else {
        response.setHeader('Cache-Control', 'no-store, private')
        response.json({ settings })
      }
    } catch {
      response.status(503).json({ error: 'Patient variant settings could not be saved' })
    }
  })

  app.get('/api/system-admin/speech-policy', async (request, response) => {
    const identity = request.identity
    const store = dependencies.systemSpeechStore
    if (!identity) {
      response.status(403).json({ error: 'GPTMD system administrator access is required' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'System speech controls are unavailable' })
      return
    }
    try {
      const now = new Date()
      const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
      const [policy, usage] = await Promise.all([store.getPolicy(), store.getUsageSummary(monthStart)])
      response.setHeader('Cache-Control', 'no-store, private')
      response.json({ policy, usage })
    } catch {
      response.status(503).json({ error: 'System speech policy could not be loaded' })
    }
  })

  app.put('/api/system-admin/speech-policy', async (request, response) => {
    const identity = request.identity
    const store = dependencies.systemSpeechStore
    if (!identity) {
      response.status(403).json({ error: 'GPTMD system administrator access is required' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'System speech controls are unavailable' })
      return
    }
    const body = request.body as Record<string, unknown> | null
    if (!body || Object.keys(body).length !== 3 ||
      typeof body.enabled !== 'boolean' || !Number.isInteger(body.monthlyCharactersPerLearner) ||
      (body.monthlyCharactersPerLearner as number) < 0 || (body.monthlyCharactersPerLearner as number) > 2_147_483_647 ||
      !Number.isInteger(body.expectedRevision) || (body.expectedRevision as number) < 0) {
      response.status(400).json({ error: 'Provide the speech enabled flag, monthly per-learner character quota, and expected revision' })
      return
    }
    try {
      const policy = await store.savePolicy(identity.subjectId, {
        enabled: body.enabled,
        monthlyCharactersPerLearner: body.monthlyCharactersPerLearner as number,
        expectedRevision: body.expectedRevision as number
      })
      if (policy === 'conflict') {
        response.status(409).json({ error: 'Speech policy changed in another session; reload before saving' })
        return
      }
      const now = new Date()
      const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
      response.setHeader('Cache-Control', 'no-store, private')
      response.json({ policy, usage: await store.getUsageSummary(monthStart) })
    } catch {
      response.status(503).json({ error: 'System speech policy could not be saved' })
    }
  })

  app.get('/api/instructor/patient-variant-settings', (_request, response) => {
    response.status(403).json({ error: 'Patient voice and variability settings are managed by GPTMD system administrators' })
  })

  app.put('/api/instructor/patient-variant-settings', (_request, response) => {
    response.status(403).json({ error: 'Patient voice and variability settings are managed by GPTMD system administrators' })
  })

  app.post('/api/sessions/:sessionId/patient-speech', async (request, response) => {
    const principal = request.principal
    const sessionStore = dependencies.sessionStore
    const speechStore = dependencies.systemSpeechStore
    const archiveStore = dependencies.sessionArchiveStore
    const synthesize = dependencies.synthesizePatientSpeech
    const sessionId = request.params.sessionId ?? ''
    const turnId = request.body?.turnId
    if (!principal || principal.role !== 'learner') {
      response.status(403).json({ error: 'Learner role is required for patient speech' })
      return
    }
    if (!sessionStore || !speechStore || !synthesize) {
      response.status(503).json({ error: 'Server-generated patient speech is unavailable' })
      return
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(sessionId) || typeof turnId !== 'string' ||
      !/^[\x21-\x7e]{8,200}$/.test(turnId)) {
      response.status(400).json({ error: 'A valid session and accepted turn are required' })
      return
    }
    try {
      const encounter = await sessionStore.getCurrentOwnedEncounter(principal)
      if (!encounter || encounter.sessionId !== sessionId) {
        response.status(404).json({ error: 'Session not found' })
        return
      }
      const turn = encounter.transcript.find((entry) => entry.turnId === turnId)
      if (!turn || !encounter.patient?.presentationSettings ||
        encounter.patient.presentationSettings.provider !== 'openai-audio-speech') {
        response.status(409).json({ error: 'No approved server-speech voice is configured for this patient turn' })
        return
      }
      const characterCount = Array.from(turn.patientResponse).length
      if (characterCount > 4096) {
        response.status(413).json({ error: 'Patient reply exceeds the supported speech length' })
        return
      }
      const voice = encounter.patient.presentationSettings.voiceId
      if (!OPENAI_SPEECH_VOICES.includes(voice as typeof OPENAI_SPEECH_VOICES[number])) {
        response.status(503).json({ error: 'The approved patient-speech voice is unavailable' })
        return
      }
      await providerCapacity.run('interactive', async () => {
        const charge = await speechStore.chargeCharacters({
          tenantId: principal.tenantId,
          subjectId: principal.subjectId,
          sessionIdHash: createHash('sha256').update(sessionId).digest('hex'),
          turnIdHash: createHash('sha256').update(turnId).digest('hex'),
          characters: characterCount
        })
        if (charge === 'disabled') {
          response.status(503).json({ error: 'Server-generated speech is disabled by system policy' })
          return
        }
        if (charge === 'quota_exceeded') {
          response.status(429).json({ error: 'Monthly patient-speech character quota is exhausted' })
          return
        }
        const audio = await synthesize({ text: turn.patientResponse, voice: voice as typeof OPENAI_SPEECH_VOICES[number] })
        const recordAudio = await archiveStore?.hasAudioConsent(principal, sessionId) ?? false
        const capturedChunks: Buffer[] = []
        let capturedBytes = 0
        response.setHeader('Cache-Control', 'no-store, private')
        response.setHeader('Content-Type', 'audio/mpeg')
        response.setHeader('X-Content-Type-Options', 'nosniff')
        for await (const chunk of audio) {
          if (response.destroyed) return
          const buffer = Buffer.from(chunk)
          if (recordAudio) {
            capturedBytes += buffer.byteLength
            if (capturedBytes > MAX_PATIENT_RECORDING_BYTES) throw new Error('recording_patient_audio_size_limit')
            capturedChunks.push(buffer)
          }
          if (!response.write(buffer)) {
            await new Promise<void>((resolve, reject) => {
              response.once('drain', resolve)
              response.once('close', resolve)
              response.once('error', reject)
            })
          }
        }
        if (recordAudio) {
          const result = await archiveStore?.saveAudioSegment(principal, {
            sessionId, speaker: 'patient', recordingPart: 0, sequence: turn.sequence,
            turnId, contentType: 'audio/mpeg', content: Buffer.concat(capturedChunks)
          })
          if (result !== 'saved' && result !== 'duplicate') throw new Error('recording_patient_audio_persist_failed')
        }
        if (!response.destroyed) response.end()
      }, (waitMs) => appendServerTiming(response, 'patient_speech_capacity_wait', waitMs))
    } catch (error) {
      if (isProviderCapacityError(error)) {
        providerCapacityResponse(response, 'Patient speech capacity is unavailable; retry with the same turnId.')
        return
      }
      if (!response.headersSent) response.status(503).json({ error: 'Patient speech could not be generated' })
      else response.destroy()
    }
  })

  app.post('/api/sessions/:sessionId/audio-recording/consent', async (request, response) => {
    const principal = request.principal
    const sessionStore = dependencies.sessionStore
    const archiveStore = dependencies.sessionArchiveStore
    const sessionId = request.params.sessionId ?? ''
    if (!principal || principal.role !== 'learner') {
      response.status(403).json({ error: 'Learner role is required for audio recording' })
      return
    }
    if (!sessionStore || !archiveStore) {
      response.status(503).json({ error: 'Session audio recording is unavailable' })
      return
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(sessionId) ||
      request.body?.consentVersion !== 'gptmd-two-sided-audio-v1') {
      response.status(400).json({ error: 'Current explicit two-sided audio-recording consent is required' })
      return
    }
    try {
      const owned = await sessionStore.getOwnedSession(principal, sessionId)
      if (!owned) {
        response.status(404).json({ error: 'Session not found' })
        return
      }
      if (owned.status !== 'ready' && owned.status !== 'active') {
        response.status(409).json({ error: 'Recording consent must be recorded before the visit ends' })
        return
      }
      const saved = await archiveStore.recordAudioConsent(principal, sessionId, 'gptmd-two-sided-audio-v1')
      if (!saved) {
        response.status(404).json({ error: 'Session not found' })
        return
      }
      response.setHeader('Cache-Control', 'no-store, private')
      response.status(201).json({ sessionId, consented: true })
    } catch {
      response.status(503).json({ error: 'Audio-recording consent could not be saved' })
    }
  })

  app.get('/api/sessions/:sessionId/audio-recording/consent', async (request, response) => {
    const principal = request.principal
    const sessionStore = dependencies.sessionStore
    const archiveStore = dependencies.sessionArchiveStore
    const sessionId = request.params.sessionId ?? ''
    if (!principal || principal.role !== 'learner') {
      response.status(403).json({ error: 'Learner role is required for audio recording' })
      return
    }
    if (!sessionStore || !archiveStore) {
      response.status(503).json({ error: 'Session audio recording is unavailable' })
      return
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(sessionId)) {
      response.status(404).json({ error: 'Session not found' })
      return
    }
    try {
      const owned = await sessionStore.getOwnedSession(principal, sessionId)
      if (!owned) {
        response.status(404).json({ error: 'Session not found' })
        return
      }
      response.setHeader('Cache-Control', 'no-store, private')
      response.json({ consented: await archiveStore.hasAudioConsent(principal, sessionId) })
    } catch {
      response.status(503).json({ error: 'Audio-recording consent could not be loaded' })
    }
  })

  app.put('/api/sessions/:sessionId/audio-recording/:part/:sequence', express.raw({
    type: ['audio/webm', 'audio/mp4'], limit: '5mb'
  }), async (request, response) => {
    const principal = request.principal
    const sessionStore = dependencies.sessionStore
    const archiveStore = dependencies.sessionArchiveStore
    const sessionId = request.params.sessionId ?? ''
    const recordingPart = Number(request.params.part)
    const sequence = Number(request.params.sequence)
    if (!principal || principal.role !== 'learner') {
      response.status(403).json({ error: 'Learner role is required for audio recording' })
      return
    }
    if (!sessionStore || !archiveStore) {
      response.status(503).json({ error: 'Session audio recording is unavailable' })
      return
    }
    const contentType = request.header('content-type')?.split(';', 1)[0]
    if (!/^[A-Za-z0-9_-]{43}$/.test(sessionId) || !Number.isSafeInteger(recordingPart) || recordingPart < 0 ||
      !Number.isSafeInteger(sequence) || sequence < 0 || !Buffer.isBuffer(request.body) ||
      !['audio/webm', 'audio/mp4'].includes(contentType ?? '')) {
      response.status(400).json({ error: 'A bounded learner audio segment is required' })
      return
    }
    try {
      const owned = await sessionStore.getOwnedSession(principal, sessionId)
      if (!owned || (owned.status !== 'ready' && owned.status !== 'active')) {
        response.status(404).json({ error: 'Session not found' })
        return
      }
      const result = await archiveStore.saveAudioSegment(principal, {
        sessionId, speaker: 'learner', recordingPart, sequence, turnId: null,
        contentType: contentType as 'audio/webm' | 'audio/mp4', content: request.body
      })
      if (result === 'consent_required') {
        response.status(403).json({ error: 'Two-sided audio-recording consent is required' })
      } else if (result === 'conflict') {
        response.status(409).json({ error: 'This audio segment sequence already contains different data' })
      } else {
        response.setHeader('Cache-Control', 'no-store, private')
        response.status(result === 'saved' ? 201 : 200).json({ saved: true, duplicate: result === 'duplicate' })
      }
    } catch {
      response.status(503).json({ error: 'Audio segment could not be stored' })
    }
  })

  app.post('/api/sessions/:sessionId/audio-transcription', async (request, response) => {
    const principal = request.principal
    const store = dependencies.sessionStore
    const sessionId = request.params.sessionId ?? ''
    if (!principal || !store) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(sessionId)) {
      response.status(404).json({ error: 'Session not found' })
      return
    }
    if (request.body?.consentVersion !== 'gptmd-audio-transcription-v1') {
      response.status(400).json({ error: 'Current explicit audio-transcription consent is required' })
      return
    }
    const sdpOffer = request.body?.sdp
    if (typeof sdpOffer !== 'string' || !sdpOffer.trim() || sdpOffer.length > 128_000) {
      response.status(400).json({ error: 'A valid secure audio connection offer is required' })
      return
    }
    if (!dependencies.createTranscriptionCall || !dependencies.observeTranscriptionUsage || !dependencies.hangupTranscriptionCall) {
      response.status(503).json({ error: 'Cross-browser speech transcription is not configured' })
      return
    }
    try {
      const preparedCall = await providerCapacity.run('interactive', async () => {
        const grant = await store.createAudioTranscriptionGrant(
          principal, sessionId, 'gptmd-audio-transcription-v1'
        )
        if (typeof grant === 'string') return { kind: 'denied' as const, result: grant }
        const call = await dependencies.createTranscriptionCall!(sdpOffer)
        return { kind: 'created' as const, grant, call }
      }, (waitMs) => appendServerTiming(response, 'transcription_provider_capacity_wait', waitMs))
      if (preparedCall.kind === 'denied') {
        if (preparedCall.result === 'membership_missing') response.status(403).json({ error: 'Active tenant membership is required' })
        else if (preparedCall.result === 'entitlement_denied') response.status(403).json({ error: 'Tenant plan or audio privacy approval does not allow voice transcription' })
        else response.status(429).json({ error: 'Monthly voice transcription allowance is exhausted' })
        return
      }
      const { grant, call } = preparedCall
      let closeUsageObserver: (() => Promise<void>) | null = null
      try {
        await store.recordAudioProviderSession(
          grant.grantId, call.providerSessionId, call.providerCallId
        )
        closeUsageObserver = await dependencies.observeTranscriptionUsage(
          call.providerCallId,
          (usage) => store.recordAudioTranscriptionUsage(call.providerCallId, usage.eventId, usage.seconds),
          async () => {
            await store.setAudioUsageObserverStatus(call.providerCallId, 'interrupted').catch(() => undefined)
            await dependencies.hangupTranscriptionCall?.(call.providerCallId).catch(() => undefined)
          }
        )
        await store.setAudioUsageObserverStatus(call.providerCallId, 'connected')
      } catch (error) {
        await closeUsageObserver?.()
        await store.setAudioUsageObserverStatus(call.providerCallId, 'interrupted').catch(() => undefined)
        await dependencies.hangupTranscriptionCall(call.providerCallId).catch(() => undefined)
        throw error
      }
      response.json({
        answerSdp: call.answerSdp,
        maxDurationSeconds: 900
      })
    } catch (error) {
      if (isProviderCapacityError(error)) {
        providerCapacityResponse(response, 'Voice transcription capacity is unavailable; retry the consented connection.')
        return
      }
      response.status(503).json({ error: 'Voice transcription could not be authorized or initialized' })
    }
  })

  app.get('/readyz', async (_request, response) => {
    const checks = await Promise.allSettled([
      dependencies.redis
        ? (async () => {
            if (!dependencies.redis?.isOpen) await dependencies.redis?.connect()
            await dependencies.redis?.ping()
          })()
        : Promise.reject(new Error('not configured')),
      dependencies.postgres
        ? dependencies.postgres.query()
        : Promise.reject(new Error('not configured')),
      dependencies.authSessionStore
        ? dependencies.authSessionStore.check()
        : Promise.reject(new Error('not configured'))
    ])

    const redis = checks[0]?.status === 'fulfilled'
      ? 'ready'
      : dependencies.redis ? 'unavailable' : 'missing'
    const postgres = checks[1]?.status === 'fulfilled'
      ? 'ready'
      : dependencies.postgres ? 'unavailable' : 'missing'
    const authSessions = checks[2]?.status === 'fulfilled'
      ? 'ready'
      : dependencies.authSessionStore ? 'unavailable' : 'missing'
    const openai = dependencies.openaiConfigured ? 'configured' : 'missing'
    const auth = isJwtConfigurationReady(dependencies.jwt) && authSessions === 'ready' ? 'configured' : 'missing'
    const ready = redis === 'ready' && postgres === 'ready' && openai === 'configured' && auth === 'configured'

    response.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'not_ready',
      service: 'gptmd-api',
      dependencies: { redis, postgres, openai, auth, authSessions }
    })
  })

  app.post('/api/openai/responses', async (request, response) => {
    response.status(410).json({
      error: 'Generic Responses are retired; use a session-scoped setup or patient-turn endpoint'
    })
  })

  app.post('/api/sessions', async (request, response) => {
    const principal = request.principal
    const store = dependencies.sessionStore
    if (!principal || !store) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    try {
      const idempotencyKey = request.header('idempotency-key')
      if (!idempotencyKey || !/^[\x21-\x7e]{8,200}$/.test(idempotencyKey)) {
        response.status(400).json({ error: 'A printable Idempotency-Key of 8 to 200 characters is required' })
        return
      }
      const requestedGroupCode = request.body?.groupCode
      if (requestedGroupCode !== undefined &&
          (typeof requestedGroupCode !== 'string' || !/^[a-z][a-z0-9_-]{1,39}$/.test(requestedGroupCode))) {
        response.status(400).json({ error: 'groupCode must name an assigned budget group' })
        return
      }
      const versions: PatientScenarioVersionPins = {
        promptVersion: PATIENT_SCENARIO_PROMPT_VERSION,
        modelVersion: dependencies.model,
        schemaVersion: PATIENT_SCENARIO_SCHEMA_VERSION,
        policyVersion: PATIENT_SCENARIO_POLICY_VERSION
      }
      const result = await store.createSession(principal, versions, idempotencyKey, requestedGroupCode)
      if (typeof result === 'object' && result.status === 'group_selection_required') {
        response.status(409).json({
          error: 'Choose one assigned budget group for this session',
          availableGroups: result.availableGroups
        })
        return
      }
      if (typeof result === 'string') {
        if (result === 'idempotency_conflict') {
          response.status(409).json({ error: 'Session creation key was already used with a different request' })
          return
        }
        if (result === 'group_assignment_missing') {
          response.status(403).json({ error: 'A budget group must be assigned before starting a session' })
          return
        }
        if (result === 'group_assignment_denied') {
          response.status(403).json({ error: 'The selected budget group is not assigned to this member' })
          return
        }
        quotaResponse(result, response)
        return
      }
      response.status(201).json(SessionCreatedResponseSchema.parse(result))
    } catch {
      response.status(503).json({ error: 'Session service is unavailable' })
    }
  })

  app.get('/api/encounters/current', async (request, response) => {
    const principal = request.principal
    const store = dependencies.sessionStore
    if (!principal || !store) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    try {
      const encounter = await store.getCurrentOwnedEncounter(principal)
      response.json(CurrentEncounterResponseSchema.parse({ encounter }))
    } catch {
      response.status(503).json({ error: 'Current encounter could not be restored' })
    }
  })

  app.post('/api/sessions/:sessionId/addon-spend-notice/acknowledge', async (request, response) => {
    const principal = request.principal
    const store = dependencies.sessionStore
    const sessionId = request.params.sessionId ?? ''
    if (!principal || !store) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    if (principal.role !== 'learner') {
      response.status(403).json({ error: 'Only the session learner can acknowledge this notice' })
      return
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(sessionId)) {
      response.status(404).json({ error: 'Session not found' })
      return
    }
    try {
      if (!await store.acknowledgeAddonSpendNotice(principal, sessionId)) {
        response.status(404).json({ error: 'Session not found' })
        return
      }
      response.status(204).end()
    } catch {
      response.status(503).json({ error: 'Add-on notice could not be acknowledged' })
    }
  })

  app.post('/api/sessions/:sessionId/setup', async (request, response) => {
    const principal = request.principal
    const store = dependencies.sessionStore
    const sessionId = request.params.sessionId
    const idempotencyKey = request.header('idempotency-key')
    if (!principal || !store) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(sessionId ?? '')) {
      response.status(404).json({ error: 'Session not found' })
      return
    }
    if (!idempotencyKey || !/^[\x21-\x7e]{8,200}$/.test(idempotencyKey)) {
      response.status(400).json({ error: 'A printable Idempotency-Key of 8 to 200 characters is required' })
      return
    }
    if (!dependencies.generatePatientScenario || !dependencies.reserveProviderTokens) {
      response.status(503).json({ error: 'Patient scenario generation or token reservation is not configured' })
      return
    }

    try {
      const result: ScenarioSetupResult = await setupQueue.run(() => store.setupScenario(
        principal,
        sessionId,
        idempotencyKey,
        async (versions, asOf, scenarioSeed, recordProviderUsage) => {
          const settings: PatientVariantSettings | null | undefined =
            await dependencies.patientVariantSettingsStore?.getSettings(principal.tenantId)
          return providerCapacity.run('setup', async () => {
            const generated = await dependencies.generatePatientScenario!(
              versions,
              asOf,
              scenarioSeed,
              (stage, elapsedMs) => appendResponseTiming(response, stage, elapsedMs),
              recordProviderUsage,
              dependencies.reserveProviderTokens
                ? (inputTokens, outputTokenCap) => dependencies.reserveProviderTokens!({
                    tenantId: principal.tenantId,
                    subjectId: principal.subjectId,
                    sessionId,
                    operation: 'scenario_setup',
                    inputTokens,
                    outputTokenCap
                  })
                : undefined
            )
            if (settings?.status !== 'approved') return generated
            return {
              ...generated,
              ...applyApprovedPatientVariantSettings(generated.profile, asOf, scenarioSeed, settings)
            }
          }, (waitMs) => appendServerTiming(response, 'setup_provider_capacity_wait', waitMs))
        }
      ), (waitMs) => appendServerTiming(response, 'setup_queue_wait', waitMs))
      if (typeof result === 'string') {
        if (result === 'not_found') response.status(404).json({ error: 'Session not found' })
        else if (result === 'idempotency_conflict') {
          response.status(409).json({ error: 'Session setup was already started with another Idempotency-Key' })
        } else if (result === 'version_unavailable') {
          response.status(503).json({ error: 'Pinned patient scenario versions are unavailable' })
        } else if (result === 'state_unavailable') {
          response.status(503).json({ error: 'Patient state storage is unavailable' })
        } else if (result === 'entitlement_denied') {
          response.status(403).json({ error: 'Tenant plan does not include this capability' })
        } else response.status(409).json({ error: 'Session is not available for setup' })
        return
      }
      response.json(PatientScenarioSetupResponseSchema.parse(result))
    } catch (error) {
      if (error instanceof ProviderTokenBudgetExceeded) {
        response.status(429).json({ error: 'Selected AI token allowance is exhausted' })
        return
      }
      if (isProviderCapacityError(error)) {
        providerCapacityResponse(response, 'Patient setup provider capacity is unavailable; retry with the same Idempotency-Key.')
        return
      }
      if (error instanceof SetupQueueFullError || error instanceof SetupQueueTimeoutError) {
        response.setHeader('Retry-After', '1')
        response.status(503).json({
          error: 'Patient setup capacity is unavailable; retry with the same Idempotency-Key.'
        })
        return
      }
      response.status(503).json({ error: 'Patient scenario setup could not be completed' })
    }
  })

  app.post('/api/sessions/:sessionId/turns', async (request, response) => {
    const principal = request.principal
    const store = dependencies.sessionStore
    const sessionId = request.params.sessionId ?? ''
    const turnId = request.body?.turnId
    const learnerMessage = request.body?.text
    const rawModality = request.body?.modality
    if (!principal || !store) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    const allowedTurnFields = new Set(['turnId', 'text', 'modality'])
    if (!request.body || typeof request.body !== 'object' || Array.isArray(request.body) ||
        Object.keys(request.body).some((field) => !allowedTurnFields.has(field))) {
      response.status(400).json({ error: 'Only turnId, text, and modality are supported for patient turns' })
      return
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(sessionId)) {
      response.status(404).json({ error: 'Session not found' })
      return
    }
    if (typeof turnId !== 'string' || !/^[\x21-\x7e]{8,200}$/.test(turnId)) {
      response.status(400).json({ error: 'A printable turnId of 8 to 200 characters is required' })
      return
    }
    if (!validInput(learnerMessage) || learnerMessage.length > 8_000) {
      response.status(400).json({ error: 'text must be a non-empty string of at most 8000 characters' })
      return
    }
    const requestId = response.getHeader('X-Request-ID')
    const turnIdHash = createHash('sha256').update(turnId).digest('hex')
    response.setHeader('X-GPTMD-Turn-ID', turnId)
    console.info(JSON.stringify({ event: 'patient_turn_request', requestId, turnIdHash }))
    const parsedModality = rawModality === undefined
      ? { success: true as const, data: 'typed' as const }
      : LearnerInputModalitySchema.safeParse(rawModality)
    if (!parsedModality.success) {
      response.status(400).json({ error: 'modality must be typed or realtime_transcription' })
      return
    }
    if (!dependencies.generatePatientTurn || !dependencies.reserveProviderTokens) {
      response.status(503).json({ error: 'Patient turn generation or token reservation is not configured' })
      return
    }

    try {
      const result = await providerCapacity.run('interactive',
        () => store.submitPatientTurn(
          principal,
          sessionId,
          turnId,
          learnerMessage.trim(),
          (context) => dependencies.generatePatientTurn!(
            context,
            (stage, elapsedMs) => appendResponseTiming(response, stage, elapsedMs),
            dependencies.reserveProviderTokens
              ? (inputTokens, outputTokenCap) => dependencies.reserveProviderTokens!({
                  tenantId: principal.tenantId,
                  subjectId: principal.subjectId,
                  sessionId,
                  operation: 'patient_turn',
                  inputTokens,
                  outputTokenCap
                })
              : undefined
          ),
          parsedModality.data,
          (waitMs) => appendServerTiming(response, 'session_lock_attempt', waitMs),
          (operation, elapsedMs) => reportSessionCommitTiming(response, dependencies, operation, elapsedMs)
        ),
        (waitMs) => appendServerTiming(response, 'interactive_capacity_wait', waitMs))
      if (typeof result === 'object') {
        response.json({
          turnId: result.turnId,
          text: result.patientResponse,
          historyFacts: result.historyFacts ?? [],
          addonSpendNotice: result.addonSpendNotice
        })
        return
      }
      turnResultResponse(result, response)
    } catch (error) {
      if (error instanceof ProviderTokenBudgetExceeded) {
        response.status(429).json({ error: 'Selected AI token allowance is exhausted' })
        return
      }
      if (isProviderCapacityError(error)) {
        providerCapacityResponse(response, 'Interactive response capacity is unavailable; retry with the same turnId.')
        return
      }
      response.status(503).json({ error: 'Patient turn could not be completed' })
    }
  })

  app.post('/api/sessions/:sessionId/assessment-phase', async (request, response) => {
    const principal = request.principal
    const store = dependencies.sessionStore
    const sessionId = request.params.sessionId ?? ''
    if (!principal || !store) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(sessionId)) {
      response.status(404).json({ error: 'Session not found' })
      return
    }
    try {
      const result = await store.beginAssessment(
        principal,
        sessionId,
        (operation, elapsedMs) => reportSessionCommitTiming(response, dependencies, operation, elapsedMs)
      )
      if (result === 'assessment') {
        response.json({ sessionId, phase: 'assessment' })
      } else if (result === 'not_found') {
        response.status(404).json({ error: 'Session not found' })
      } else if (result === 'not_ready') {
        response.status(409).json({ error: 'Complete at least one history turn before beginning assessment' })
      } else if (result === 'turn_in_progress') {
        response.status(409).json({ error: 'Another action is being processed for this session' })
      } else if (result === 'phase_conflict') {
        response.status(409).json({ error: 'The encounter phase could not be changed' })
      } else {
        response.status(503).json({ error: 'Encounter state is unavailable' })
      }
    } catch {
      response.status(503).json({ error: 'Encounter phase could not be saved' })
    }
  })

  app.post('/api/sessions/:sessionId/local-utterances', async (request, response) => {
    const principal = request.principal
    const store = dependencies.sessionStore
    const sessionId = request.params.sessionId ?? ''
    if (!principal || !store) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(sessionId)) {
      response.status(404).json({ error: 'Session not found' })
      return
    }
    const utterance = LocalUtteranceRequestSchema.safeParse(request.body)
    if (!utterance.success) {
      response.status(400).json({ error: 'A valid local transcript utterance is required' })
      return
    }
    try {
      const result = await store.recordLocalUtterance(principal, sessionId, utterance.data)
      if (typeof result === 'object') {
        response.json(LocalTranscriptUtteranceSchema.parse(result))
      } else if (result === 'not_found') {
        response.status(404).json({ error: 'Session not found' })
      } else if (result === 'not_ready') {
        response.status(409).json({ error: 'The encounter is not ready to save a local transcript utterance' })
      } else if (result === 'turn_in_progress') {
        response.status(409).json({ error: 'Another action is being processed for this session' })
      } else if (result === 'phase_conflict') {
        response.status(409).json({ error: 'Local voice repair is only available during history taking' })
      } else {
        response.status(503).json({ error: 'Transcript storage is unavailable' })
      }
    } catch {
      response.status(503).json({ error: 'Local transcript utterance could not be saved' })
    }
  })

  app.post('/api/sessions/:sessionId/engagement-pulses', async (request, response) => {
    const principal = request.principal
    const store = dependencies.sessionStore
    const sessionId = request.params.sessionId ?? ''
    const pulseId = request.body?.pulseId
    if (!principal || !store) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(sessionId)) {
      response.status(404).json({ error: 'Session not found' })
      return
    }
    if (typeof pulseId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(pulseId)) {
      response.status(400).json({ error: 'A valid pulse ID is required' })
      return
    }
    try {
      const result = await store.recordEngagementPulse(principal, sessionId, pulseId)
      if (result === 'not_found') {
        response.status(404).json({ error: 'Active session not found' })
        return
      }
      response.status(204).end()
    } catch {
      response.status(503).json({ error: 'Session engagement could not be recorded' })
    }
  })

  app.put('/api/sessions/:sessionId/assessment-draft', async (request, response) => {
    const principal = request.principal
    const store = dependencies.sessionStore
    const sessionId = request.params.sessionId ?? ''
    if (!principal || !store) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(sessionId)) {
      response.status(404).json({ error: 'Session not found' })
      return
    }
    const revision = request.body?.revision
    if (!Number.isSafeInteger(revision) || revision < 1) {
      response.status(400).json({ error: 'A positive draft revision is required' })
      return
    }
    const fields = AssessmentDraftFieldsSchema.safeParse({
      summary: request.body?.summary,
      differential: request.body?.differential,
      rationale: request.body?.rationale,
      plan: request.body?.plan
    })
    if (!fields.success) {
      response.status(400).json({ error: 'Assessment draft fields exceed their allowed lengths' })
      return
    }
    try {
      const result = await store.saveAssessmentDraft(principal, sessionId, revision, fields.data)
      if (typeof result === 'object') {
        response.json(AssessmentDraftResponseSchema.parse(result))
      } else if (result === 'not_found') {
        response.status(404).json({ error: 'Session not found' })
      } else if (result === 'not_ready') {
        response.status(409).json({ error: 'Begin the assessment phase before saving a draft' })
      } else if (result === 'turn_in_progress') {
        response.status(409).json({ error: 'Another action is being processed for this session' })
      } else if (result === 'phase_conflict') {
        response.status(409).json({ error: 'The assessment is already submitted or this session is no longer editable' })
      } else {
        response.status(503).json({ error: 'Assessment draft storage is unavailable' })
      }
    } catch {
      response.status(503).json({ error: 'Assessment draft could not be saved' })
    }
  })

  app.post('/api/sessions/:sessionId/assessment', async (request, response) => {
    const principal = request.principal
    const store = dependencies.sessionStore
    const sessionId = request.params.sessionId ?? ''
    if (!principal || !store) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(sessionId)) {
      response.status(404).json({ error: 'Session not found' })
      return
    }
    const assessmentId = request.body?.assessmentId
    if (typeof assessmentId !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(assessmentId)) {
      response.status(400).json({ error: 'A valid assessmentId is required' })
      return
    }
    const fields = AssessmentFieldsSchema.safeParse({
      summary: request.body?.summary,
      differential: request.body?.differential,
      rationale: request.body?.rationale,
      plan: request.body?.plan
    })
    if (!fields.success) {
      const fieldErrors: Record<string, string> = {}
      for (const issue of fields.error.issues) {
        const field = issue.path[0]
        if (typeof field === 'string' && !fieldErrors[field]) {
          fieldErrors[field] = issue.code === 'too_small'
            ? 'This field is required.'
            : `Use no more than ${issue.code === 'too_big' ? issue.maximum : 'the allowed'} characters.`
        }
      }
      response.status(422).json({ error: 'Complete each assessment field before submitting.', fieldErrors })
      return
    }
    try {
      const result = await store.submitAssessment(
        principal,
        sessionId,
        assessmentId,
        fields.data,
        (operation, elapsedMs) => reportSessionCommitTiming(response, dependencies, operation, elapsedMs)
      )
      if (typeof result === 'object') {
        response.json(result)
      } else if (result === 'not_found') {
        response.status(404).json({ error: 'Session not found' })
      } else if (result === 'not_ready') {
        response.status(409).json({ error: 'Begin the assessment phase before submitting' })
      } else if (result === 'turn_in_progress') {
        response.status(409).json({ error: 'Another action is being processed for this session' })
      } else if (result === 'phase_conflict') {
        response.status(409).json({ error: 'An assessment has already been submitted for this encounter' })
      } else {
        response.status(503).json({ error: 'Assessment could not be saved' })
      }
    } catch {
      response.status(503).json({ error: 'Assessment could not be saved' })
    }
  })

  app.post('/api/sessions/:sessionId/cancel', async (request, response) => {
    const principal = request.principal
    const store = dependencies.sessionStore
    const sessionId = request.params.sessionId ?? ''
    if (!principal || !store) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(sessionId)) {
      response.status(404).json({ error: 'Session not found' })
      return
    }
    try {
      const result = await store.cancelSession(
        principal,
        sessionId,
        (operation, elapsedMs) => reportSessionCommitTiming(response, dependencies, operation, elapsedMs)
      )
      if (typeof result === 'object') {
        response.json(result)
      } else if (result === 'not_found') {
        response.status(404).json({ error: 'Session not found' })
      } else if (result === 'not_ready') {
        response.status(409).json({ error: 'Only a ready or active visit can be cancelled' })
      } else if (result === 'turn_in_progress') {
        response.status(409).json({ error: 'Another action is being processed for this session' })
      } else if (result === 'phase_conflict') {
        response.status(409).json({ error: 'A completed visit cannot be cancelled' })
      } else {
        response.status(503).json({ error: 'Visit cancellation could not be saved' })
      }
    } catch {
      response.status(503).json({ error: 'Visit cancellation could not be saved' })
    }
  })

  app.get('/api/sessions/:sessionId', async (request, response) => {
    const principal = request.principal
    const store = dependencies.sessionStore
    const sessionId = request.params.sessionId
    if (!principal || !store) {
      response.status(401).json({ error: 'Valid bearer authentication is required' })
      return
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(sessionId ?? '')) {
      response.status(404).json({ error: 'Session not found' })
      return
    }
    try {
      const session = await store.getOwnedSession(principal, sessionId ?? '')
      if (!session) {
        response.status(404).json({ error: 'Session not found' })
        return
      }
      await store.ensureLiveState?.(principal, sessionId ?? '')
      response.json(session)
    } catch {
      response.status(503).json({ error: 'Session service is unavailable' })
    }
  })

  app.get('/api/sessions/:sessionId/archive/download', async (request, response) => {
    const principal = request.principal
    const store = dependencies.sessionArchiveStore
    const sessionId = request.params.sessionId ?? ''
    if (!principal || principal.role !== 'learner') {
      response.status(403).json({ error: 'Learner role is required for encounter archives' })
      return
    }
    if (!store) {
      response.status(503).json({ error: 'Transcript archives are unavailable' })
      return
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(sessionId)) {
      response.status(404).json({ error: 'Session not found' })
      return
    }

    const downloadId = randomUUID()
    try {
      const archive = await store.resolveDownload(principal, sessionId, downloadId, new Date())
      if (archive.status === 'not_found') {
        response.status(404).json({ error: 'Session not found' })
        return
      }
      if (archive.status === 'pending') {
        response.status(409).json({ error: 'Transcript archive is not ready' })
        return
      }
      if (archive.status === 'expired') {
        response.status(410).json({ error: 'Transcript archive has expired' })
        return
      }
      if (archive.status === 'failed') {
        response.status(503).json({ error: 'Transcript archive could not be created' })
        return
      }

      response.setHeader('Cache-Control', 'no-store, private')
      response.setHeader('X-Content-Type-Options', 'nosniff')
      response.setHeader('Content-Type', archive.contentType)
      response.setHeader('Content-Disposition', `attachment; filename="${archive.filename}"`)
      const delivery = await new Promise<'completed' | 'failed'>((resolve) => {
        let settled = false
        const finish = (result: 'completed' | 'failed') => {
          if (settled) return
          settled = true
          resolve(result)
        }
        response.once('finish', () => finish('completed'))
        response.once('close', () => finish(response.writableFinished ? 'completed' : 'failed'))
        response.once('error', () => finish('failed'))
        response.status(200).send(archive.content)
      })
      try {
        await store.recordDownloadOutcome({
          sessionId,
          tenantId: principal.tenantId,
          subjectId: principal.subjectId,
          artifactId: archive.artifactId,
          downloadId: archive.downloadId,
          result: delivery,
          occurredAt: new Date(),
          bytesDownloaded: delivery === 'completed' ? archive.content.byteLength : null
        })
      } catch {
        process.stderr.write('Transcript download outcome could not be recorded.\n')
      }
    } catch {
      if (!response.headersSent) response.status(503).json({ error: 'Transcript archive could not be downloaded' })
    }
  })

  const requestErrorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
    const type = typeof error === 'object' && error !== null && 'type' in error
      ? error.type
      : undefined
    if (type === 'entity.too.large') {
      response.status(413).json({ error: 'Request body exceeds the 1 MB limit' })
      return
    }
    if (type === 'entity.parse.failed') {
      response.status(400).json({ error: 'Request body must contain valid JSON' })
      return
    }
    response.status(500).json({ error: 'Internal server error' })
  }
  app.use(requestErrorHandler)

  return app
}

function quotaResponse(result: StoreResult, response: import('express').Response): boolean {
  if (result === 'allowed') return false
  if (result === 'membership_missing') {
    response.status(403).json({ error: 'Active tenant membership is required' })
  } else if (result === 'entitlement_denied') {
    response.status(403).json({ error: 'Tenant plan does not include this capability' })
  } else {
    response.status(429).json({ error: 'Tenant usage quota exceeded' })
  }
  return true
}

async function applyRequestRateLimit(
  store: RequestRateLimitStore,
  key: string,
  maximum: number,
  limits: RequestRateLimitLimits,
  response: import('express').Response
): Promise<boolean> {
  const counter = await store.increment(key, limits.windowSeconds)
  if (!Number.isSafeInteger(counter.count) || counter.count < 1 ||
      !Number.isSafeInteger(counter.ttlSeconds) || counter.ttlSeconds < 0) {
    throw new Error('Request rate limiter returned an invalid counter')
  }
  if (counter.count <= maximum) return true
  const retryAfterSeconds = Math.max(1, counter.ttlSeconds)
  response.setHeader('Retry-After', String(retryAfterSeconds))
  response.status(429).json({ error: 'Too many requests; retry later' })
  return false
}

function appendServerTiming(response: import('express').Response, name: string, durationMs: number): void {
  const current = response.getHeader('Server-Timing')
  const entry = `${name};dur=${Math.max(0, durationMs).toFixed(3)}`
  response.setHeader('Server-Timing', current ? `${current}, ${entry}` : entry)
}

function reportSessionCommitTiming(
  response: import('express').Response,
  dependencies: ApiDependencies,
  operation: Parameters<SessionCommitTimingRecorder>[0],
  elapsedMs: number
): void {
  appendServerTiming(response, `redis_${operation}_state_event_commit`, elapsedMs)
  try {
    dependencies.recordSessionCommitTiming?.(operation, elapsedMs)
  } catch {
    // Operational metrics must not change the payload-critical Redis commit.
  }
}

function appendResponseTiming(
  response: import('express').Response,
  stage: 'first_token' | 'completed',
  elapsedMs: number
): void {
  const metric = stage === 'first_token' ? 'responses_first_token' : 'responses_completion'
  appendServerTiming(response, metric, elapsedMs)
}

function isProviderCapacityError(error: unknown): error is
ProviderCapacityFullError | ProviderCapacityTimeoutError | ProviderCapacityUnavailableError {
  return error instanceof ProviderCapacityFullError || error instanceof ProviderCapacityTimeoutError ||
    error instanceof ProviderCapacityUnavailableError
}

function providerCapacityResponse(
  response: import('express').Response,
  message: string
): void {
  response.setHeader('Retry-After', '1')
  response.status(503).json({ error: message })
}

function turnResultResponse(result: PatientTurnResult, response: import('express').Response): void {
  if (result === 'not_found') response.status(404).json({ error: 'Session not found' })
  else if (result === 'not_ready') response.status(409).json({ error: 'Session is not ready for another turn' })
  else if (result === 'turn_in_progress') response.status(409).json({ error: 'Another turn is being processed for this session' })
  else if (result === 'conflict') response.status(409).json({ error: 'Turn conflicts with the accepted session history' })
  else if (result === 'membership_missing' || result === 'entitlement_denied') {
    response.status(403).json({ error: 'Tenant membership or response entitlement is unavailable' })
  } else if (result === 'quota_exceeded') response.status(429).json({ error: 'Tenant usage quota exceeded' })
  else if (result === 'provider_error') response.status(502).json({ error: 'Patient turn generation failed' })
  else if (result === 'validation_error') response.status(502).json({ error: 'Patient turn did not pass scenario validation' })
  else response.status(503).json({ error: 'Patient session state is unavailable' })
}
