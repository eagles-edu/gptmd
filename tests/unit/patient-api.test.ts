import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePatientApi } from '../../app/composables/usePatientApi'
import { LocalTranscriptUtteranceSchema } from '../../app/schemas/patient-api'
import { TEST_LEARNER_CHART_VITAL_SIGNS } from '../fixtures/patient-vital-signs.ts'

const fetchMock = vi.fn()
const sessionStorageValues = new Map<string, string>()
const apiAuthHeaders = {
  Authorization: 'Bearer supabase-test-access-token',
  'X-GPTMD-Tenant-ID': 'tenant-test'
}

describe('patient API response contracts', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    sessionStorageValues.clear()
    vi.stubGlobal('useRuntimeConfig', () => ({ public: { apiBase: 'https://api.example.test/' } }))
    vi.stubGlobal('$fetch', fetchMock)
    vi.stubGlobal('useGptmdAuth', () => ({ accessHeaders: vi.fn().mockResolvedValue(apiAuthHeaders) }))
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => sessionStorageValues.get(key) ?? null,
      setItem: (key: string, value: string) => sessionStorageValues.set(key, value),
      removeItem: (key: string) => sessionStorageValues.delete(key)
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('accepts local voice transcript rows before the first accepted patient turn', () => {
    expect(LocalTranscriptUtteranceSchema.safeParse({
      utteranceId: 'repair-before-first-turn', ordinal: 1, sequence: 0, kind: 'repair', speaker: 'learner',
      phase: 'history', modality: 'realtime_transcription', content: 'Could you repeat that?',
      occurredAt: '2026-10-01T00:00:00.000Z'
    }).success).toBe(true)
  })

  it('creates a session and normalizes the configured API base', async () => {
    const session = {
      sessionId: 's'.repeat(43),
      status: 'initializing',
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z',
      versions: {
        promptVersion: 'patient-scenario-prompt-v24',
        modelVersion: 'gpt-6-luna',
        schemaVersion: 11,
        policyVersion: 'patient-scenario-policy-v3'
      }
    }
    fetchMock.mockResolvedValue(session)

    await expect(usePatientApi().createSession()).resolves.toEqual(session)
    expect(sessionStorageValues.size).toBe(0)
    expect(fetchMock).toHaveBeenCalledWith('https://api.example.test/api/sessions', {
      method: 'POST',
      headers: expect.objectContaining({
        ...apiAuthHeaders,
        'Idempotency-Key': expect.stringMatching(/^[A-Za-z0-9_-]{20,}$/)
      })
    })
  })

  it('reuses one session-creation idempotency key when retrying after a lost response', async () => {
    const session = {
      sessionId: 's'.repeat(43),
      status: 'initializing',
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z',
      versions: {
        promptVersion: 'patient-scenario-prompt-v13',
        modelVersion: 'gpt-6-luna',
        schemaVersion: 8,
        policyVersion: 'patient-scenario-policy-v3'
      }
    }
    fetchMock.mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce(session)
    await expect(usePatientApi().createSession()).rejects.toThrow('response lost')
    const storedKey = sessionStorageValues.get('gptmd:pending-session-creation-idempotency-key')
    expect(storedKey).toMatch(/^[A-Za-z0-9_-]{20,}$/)

    await expect(usePatientApi().createSession()).resolves.toEqual(session)

    const firstHeaders = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>
    const secondHeaders = fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>
    expect(firstHeaders['Idempotency-Key']).toMatch(/^[A-Za-z0-9_-]{20,}$/)
    expect(secondHeaders['Idempotency-Key']).toBe(firstHeaders['Idempotency-Key'])
    expect(sessionStorageValues.size).toBe(0)
  })

  it('keeps same-page session retries idempotent when browser storage is blocked', async () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => { throw new DOMException('Storage is blocked', 'SecurityError') },
      setItem: () => { throw new DOMException('Storage is blocked', 'SecurityError') },
      removeItem: () => { throw new DOMException('Storage is blocked', 'SecurityError') }
    })
    const session = {
      sessionId: 's'.repeat(43),
      status: 'initializing',
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z',
      versions: {
        promptVersion: 'patient-scenario-prompt-v13',
        modelVersion: 'gpt-6-luna',
        schemaVersion: 8,
        policyVersion: 'patient-scenario-policy-v3'
      }
    }
    fetchMock.mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce(session)
    const api = usePatientApi()

    await expect(api.createSession()).rejects.toThrow('response lost')
    await expect(api.createSession()).resolves.toEqual(session)

    const firstHeaders = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>
    const secondHeaders = fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>
    expect(secondHeaders['Idempotency-Key']).toBe(firstHeaders['Idempotency-Key'])
  })

  it.each([undefined, '', 42, null, 'session-123'])('rejects an invalid session response: %s', async (sessionId) => {
    fetchMock.mockResolvedValue({ sessionId })

    await expect(usePatientApi().createSession()).rejects.toThrow(
      'The session service returned an invalid session response.'
    )
  })

  it.each([1, 2, 3, 4, 5])('rejects session responses pinned to unsupported scenario schema version %s', async (schemaVersion) => {
    fetchMock.mockResolvedValue({
      sessionId: 's'.repeat(43),
      status: 'initializing',
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z',
      versions: {
        promptVersion: 'patient-scenario-prompt-v13',
        modelVersion: 'gpt-6-luna',
        schemaVersion,
        policyVersion: 'patient-scenario-policy-v3'
      }
    })

    await expect(usePatientApi().createSession()).rejects.toThrow(
      'The session service returned an invalid session response.'
    )
  })

  it('reads the authenticated session status used to decide whether setup can be retried', async () => {
    const session = {
      sessionId: 's'.repeat(43),
      status: 'initializing',
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z',
      versions: {
        promptVersion: 'patient-scenario-prompt-v13',
        modelVersion: 'gpt-6-luna',
        schemaVersion: 8,
        policyVersion: 'patient-scenario-policy-v3'
      }
    }
    fetchMock.mockResolvedValue(session)

    await expect(usePatientApi().getSession(session.sessionId)).resolves.toEqual(session)
    expect(fetchMock).toHaveBeenCalledWith(`https://api.example.test/api/sessions/${session.sessionId}`, {
      headers: apiAuthHeaders
    })
  })

  it('rejects a session lookup for a different session identifier', async () => {
    fetchMock.mockResolvedValue({
      sessionId: 'x'.repeat(43),
      status: 'initializing',
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z',
      versions: {
        promptVersion: 'patient-scenario-prompt-v13',
        modelVersion: 'gpt-6-luna',
        schemaVersion: 8,
        policyVersion: 'patient-scenario-policy-v3'
      }
    })

    await expect(usePatientApi().getSession('s'.repeat(43))).rejects.toThrow(
      'The session service returned an invalid session response.'
    )
  })

  it.each([
    { fullName: 4, dateOfBirth: '1990-01-01', bodyType: 'average', reasonForVisit: 'Pain' },
    { fullName: 'Ari', dateOfBirth: '1990-01-01', bodyType: 'slim', reasonForVisit: 'Pain' },
    { fullName: 'Ari', dateOfBirth: null, bodyType: 'heavy', reasonForVisit: 'Pain' },
    null
  ])('rejects a malformed patient profile', async (profile) => {
    fetchMock.mockResolvedValue({ profile })

    await expect(usePatientApi().setupSession('session / one')).rejects.toThrow(
      'The setup service returned an invalid patient profile.'
    )
  })

  it('accepts a valid profile and encodes the session identifier', async () => {
    const setup = {
      sessionId: 's'.repeat(43),
      status: 'ready',
      createdAt: '2026-10-01T00:01:00.000Z',
      patient: {
        fullName: 'Ari Nguyen',
        dateOfBirth: '1990-01-01',
        bodyType: 'average',
        reasonForVisit: 'Pelvic pain',
        vitalSigns: TEST_LEARNER_CHART_VITAL_SIGNS
      },
      versions: {
        promptVersion: 'patient-scenario-prompt-v13',
        modelVersion: 'gpt-6-luna',
        schemaVersion: 8,
        policyVersion: 'patient-scenario-policy-v3'
      },
      readiness: { profile: true, redis: true, conversation: true }
    }
    fetchMock.mockResolvedValue(setup)

    await expect(usePatientApi().setupSession('session / one')).resolves.toEqual({
      ...setup,
      addonSpendNotice: false
    })
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.example.test/api/sessions/session%20%2F%20one/setup',
      {
        method: 'POST',
        headers: { ...apiAuthHeaders, 'Idempotency-Key': 'scenario-setup-session / one' }
      }
    )
  })

  it('rejects a response for the wrong turn and preserves the submitted turn id', async () => {
    fetchMock.mockResolvedValue({ turnId: 'another-turn', text: 'Response' })

    await expect(usePatientApi().sendTurn('session-1', 'turn-1', 'Question')).rejects.toThrow(
      'The conversation service returned an invalid turn response.'
    )
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.example.test/api/sessions/session-1/turns',
      {
        method: 'POST',
        headers: apiAuthHeaders,
        body: { turnId: 'turn-1', text: 'Question', modality: 'typed' }
      }
    )
  })
})
