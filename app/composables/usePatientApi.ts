import {
  AssessmentDraftResponseSchema,
  CreateSessionResponseSchema,
  CurrentEncounterResponseSchema,
  OwnedSessionResponseSchema,
  LocalTranscriptUtteranceSchema,
  AudioTranscriptionCallSchema,
  AssessmentSubmittedResponseSchema,
  BeginAssessmentResponseSchema,
  CancelSessionResponseSchema,
  SetupResponseSchema,
  TurnResponseSchema,
  type CreateSessionResult,
  type CurrentEncounterResult,
  type OwnedSessionResult,
  type PatientSetupResult,
  type TurnResult
} from '../schemas/patient-api'

export type {
  CreateSessionResult,
  CurrentEncounterResult,
  OwnedSessionResult,
  PatientProfile,
  PatientSetupResult,
  TurnResult
} from '../schemas/patient-api'

function getApiBase(): string {
  const config = useRuntimeConfig()
  return String(config.public.apiBase).replace(/\/$/, '')
}

const pendingSessionCreationStorageKey = 'gptmd:pending-session-creation-idempotency-key'

function readPendingSessionCreationIdempotencyKey(): string | null {
  try {
    return globalThis.sessionStorage?.getItem(pendingSessionCreationStorageKey) ?? null
  } catch {
    return null
  }
}

function savePendingSessionCreationIdempotencyKey(key: string): void {
  try {
    globalThis.sessionStorage?.setItem(pendingSessionCreationStorageKey, key)
  } catch {
    // The in-memory key still protects retries for this page when storage is unavailable.
  }
}

function clearPendingSessionCreationIdempotencyKey(key: string): void {
  try {
    if (globalThis.sessionStorage?.getItem(pendingSessionCreationStorageKey) === key) {
      globalThis.sessionStorage.removeItem(pendingSessionCreationStorageKey)
    }
  } catch {
    // Storage is optional; successful session creation must not depend on clearing it.
  }
}

export class BudgetGroupSelectionRequiredError extends Error {
  constructor(readonly groups: Array<{ code: string; name: string }>) {
    super('Choose one budget group for this session.')
  }
}

export function usePatientApi() {
  const auth = useGptmdAuth()
  let pendingSessionCreationIdempotencyKey: string | null = null

  async function createSession(groupCode?: string): Promise<CreateSessionResult> {
    const idempotencyKey = pendingSessionCreationIdempotencyKey ??=
      readPendingSessionCreationIdempotencyKey() ?? crypto.randomUUID()
    savePendingSessionCreationIdempotencyKey(idempotencyKey)
    let result: unknown
    try {
      result = await $fetch<unknown>(`${getApiBase()}/api/sessions`, {
        method: 'POST',
        headers: {
          ...await auth.accessHeaders(),
          'Idempotency-Key': idempotencyKey
        },
        ...(groupCode ? { body: { groupCode } } : {})
      })
    } catch (error) {
      const data = (error as { data?: { availableGroups?: unknown } }).data
      if (Array.isArray(data?.availableGroups) && data.availableGroups.every((group) =>
        group && typeof group === 'object' &&
        typeof (group as { code?: unknown }).code === 'string' &&
        typeof (group as { name?: unknown }).name === 'string'
      )) {
        throw new BudgetGroupSelectionRequiredError(data.availableGroups as Array<{ code: string; name: string }>)
      }
      throw error
    }
    const parsed = CreateSessionResponseSchema.safeParse(result)

    if (!parsed.success) {
      throw new Error('The session service returned an invalid session response.')
    }

    pendingSessionCreationIdempotencyKey = null
    clearPendingSessionCreationIdempotencyKey(idempotencyKey)
    return parsed.data
  }

  async function getSession(sessionId: string): Promise<OwnedSessionResult> {
    const result = await $fetch<unknown>(`${getApiBase()}/api/sessions/${encodeURIComponent(sessionId)}`, {
      headers: await auth.accessHeaders()
    })
    const parsed = OwnedSessionResponseSchema.safeParse(result)

    if (!parsed.success || parsed.data.sessionId !== sessionId) {
      throw new Error('The session service returned an invalid session response.')
    }

    return parsed.data
  }

  async function getCurrentEncounter(): Promise<CurrentEncounterResult> {
    const result = await $fetch<unknown>(`${getApiBase()}/api/encounters/current`, {
      headers: await auth.accessHeaders()
    })
    const parsed = CurrentEncounterResponseSchema.safeParse(result)
    if (!parsed.success) throw new Error('The encounter service returned an invalid recovery snapshot.')
    return parsed.data
  }

  async function setupSession(sessionId: string): Promise<PatientSetupResult> {
    const result = await $fetch<unknown>(
      `${getApiBase()}/api/sessions/${encodeURIComponent(sessionId)}/setup`,
      {
        method: 'POST',
        headers: {
          ...await auth.accessHeaders(),
          'Idempotency-Key': `scenario-setup-${sessionId}`
        }
      }
    )
    const parsed = SetupResponseSchema.safeParse(result)

    if (!parsed.success) {
      throw new Error('The setup service returned an invalid patient profile.')
    }

    return parsed.data
  }

  async function sendTurn(
    sessionId: string,
    turnId: string,
    text: string,
    modality: 'typed' | 'realtime_transcription' = 'typed'
  ): Promise<TurnResult> {
    const result = await $fetch<unknown>(
      `${getApiBase()}/api/sessions/${encodeURIComponent(sessionId)}/turns`,
      {
        method: 'POST',
        headers: await auth.accessHeaders(),
        body: { turnId, text, modality }
      }
    )
    const parsed = TurnResponseSchema.safeParse(result)

    if (!parsed.success || parsed.data.turnId !== turnId) {
      throw new Error('The conversation service returned an invalid turn response.')
    }

    return parsed.data
  }

  async function getPatientSpeech(sessionId: string, turnId: string): Promise<{
    body: ReadableStream<Uint8Array>
    contentType: string
  }> {
    const response = await fetch(
      `${getApiBase()}/api/sessions/${encodeURIComponent(sessionId)}/patient-speech`,
      {
        method: 'POST',
        headers: { ...await auth.accessHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ turnId })
      }
    )
    if (!response.ok) {
      const error = new Error('Server-generated patient speech is unavailable.') as Error & { status?: number }
      error.status = response.status
      throw error
    }
    const contentType = response.headers.get('Content-Type')?.split(';', 1)[0]?.trim() ?? ''
    if (contentType !== 'audio/mpeg' || !response.body) {
      throw new Error('The speech service returned an invalid audio response.')
    }
    return { body: response.body, contentType }
  }

  async function recordAudioConsent(sessionId: string): Promise<void> {
    await $fetch<unknown>(
      `${getApiBase()}/api/sessions/${encodeURIComponent(sessionId)}/audio-recording/consent`,
      {
        method: 'POST', headers: await auth.accessHeaders(),
        body: { consentVersion: 'gptmd-two-sided-audio-v1' }
      }
    )
  }

  async function getAudioRecordingConsent(sessionId: string): Promise<boolean> {
    const result = await $fetch<unknown>(
      `${getApiBase()}/api/sessions/${encodeURIComponent(sessionId)}/audio-recording/consent`,
      { headers: await auth.accessHeaders() }
    )
    if (!result || typeof result !== 'object' || !('consented' in result) || typeof result.consented !== 'boolean') {
      throw new Error('The recording-consent service returned an invalid response.')
    }
    return result.consented
  }

  async function uploadLearnerAudioSegment(
    sessionId: string,
    recordingPart: number,
    sequence: number,
    blob: Blob
  ): Promise<void> {
    const contentType = blob.type.split(';', 1)[0]
    if (contentType !== 'audio/webm' && contentType !== 'audio/mp4') {
      throw new Error('This browser recording format is not supported.')
    }
    const response = await fetch(
      `${getApiBase()}/api/sessions/${encodeURIComponent(sessionId)}/audio-recording/${recordingPart}/${sequence}`,
      {
        method: 'PUT',
        headers: { ...await auth.accessHeaders(), 'Content-Type': contentType },
        body: blob
      }
    )
    if (!response.ok) throw new Error('The microphone recording segment could not be stored.')
  }

  async function acknowledgeAddonSpendNotice(sessionId: string): Promise<void> {
    await $fetch<unknown>(
      `${getApiBase()}/api/sessions/${encodeURIComponent(sessionId)}/addon-spend-notice/acknowledge`,
      { method: 'POST', headers: await auth.accessHeaders() }
    )
  }

  async function recordLocalUtterance(
    sessionId: string,
    utterance: {
      utteranceId: string
      kind: 'repair' | 'stop' | 'phase_transition' | 'patient_repeat'
      speaker: 'learner' | 'patient'
      content: string
    }
  ): Promise<import('../schemas/patient-api').LocalTranscriptUtterance> {
    const result = await $fetch<unknown>(
      `${getApiBase()}/api/sessions/${encodeURIComponent(sessionId)}/local-utterances`,
      {
        method: 'POST',
        headers: await auth.accessHeaders(),
        body: utterance
      }
    )
    const parsed = LocalTranscriptUtteranceSchema.safeParse(result)
    if (!parsed.success || parsed.data.utteranceId !== utterance.utteranceId) {
      throw new Error('The transcript service returned an invalid local utterance.')
    }
    return parsed.data
  }

  async function recordEngagementPulse(sessionId: string, pulseId: string): Promise<void> {
    await $fetch<unknown>(
      `${getApiBase()}/api/sessions/${encodeURIComponent(sessionId)}/engagement-pulses`,
      { method: 'POST', headers: await auth.accessHeaders(), body: { pulseId } }
    )
  }

  async function createAudioTranscriptionCall(sessionId: string, sdp: string): Promise<import('../schemas/patient-api').AudioTranscriptionCall> {
    const result = await $fetch<unknown>(
      `${getApiBase()}/api/sessions/${encodeURIComponent(sessionId)}/audio-transcription`,
      {
        method: 'POST',
        headers: await auth.accessHeaders(),
        body: { consentVersion: 'gptmd-audio-transcription-v1', sdp }
      }
    )
    const parsed = AudioTranscriptionCallSchema.safeParse(result)
    if (!parsed.success) throw new Error('The speech service returned an invalid transcription connection.')
    return parsed.data
  }

  async function beginAssessment(sessionId: string): Promise<void> {
    const result = await $fetch<unknown>(
      `${getApiBase()}/api/sessions/${encodeURIComponent(sessionId)}/assessment-phase`,
      { method: 'POST', headers: await auth.accessHeaders() }
    )
    if (!BeginAssessmentResponseSchema.safeParse(result).success) {
      throw new Error('The encounter service returned an invalid phase response.')
    }
  }

  async function submitAssessment(
    sessionId: string,
    assessmentId: string,
    fields: import('../schemas/patient-api').AssessmentFields
  ): Promise<import('../schemas/patient-api').AssessmentSubmittedResult> {
    const result = await $fetch<unknown>(
      `${getApiBase()}/api/sessions/${encodeURIComponent(sessionId)}/assessment`,
      {
        method: 'POST',
        headers: await auth.accessHeaders(),
        body: { assessmentId, ...fields }
      }
    )
    const parsed = AssessmentSubmittedResponseSchema.safeParse(result)
    if (!parsed.success || parsed.data.assessmentId !== assessmentId) {
      throw new Error('The encounter service returned an invalid assessment response.')
    }
    return parsed.data
  }

  async function cancelSession(sessionId: string): Promise<void> {
    const result = await $fetch<unknown>(
      `${getApiBase()}/api/sessions/${encodeURIComponent(sessionId)}/cancel`,
      { method: 'POST', headers: await auth.accessHeaders() }
    )
    const parsed = CancelSessionResponseSchema.safeParse(result)
    if (!parsed.success || parsed.data.sessionId !== sessionId) {
      throw new Error('The encounter service returned an invalid cancellation response.')
    }
  }

  async function saveAssessmentDraft(
    sessionId: string,
    revision: number,
    fields: import('../schemas/patient-api').AssessmentFields
  ): Promise<import('../schemas/patient-api').AssessmentDraft> {
    const result = await $fetch<unknown>(
      `${getApiBase()}/api/sessions/${encodeURIComponent(sessionId)}/assessment-draft`,
      {
        method: 'PUT',
        headers: await auth.accessHeaders(),
        body: { revision, ...fields }
      }
    )
    const parsed = AssessmentDraftResponseSchema.safeParse(result)
    if (!parsed.success) throw new Error('The encounter service returned an invalid assessment draft.')
    return parsed.data
  }

  return {
    createSession,
    getSession,
    getCurrentEncounter,
    setupSession,
    sendTurn,
    getPatientSpeech,
    recordAudioConsent,
    getAudioRecordingConsent,
    uploadLearnerAudioSegment,
    acknowledgeAddonSpendNotice,
    recordLocalUtterance,
    recordEngagementPulse,
    createAudioTranscriptionCall,
    beginAssessment,
    saveAssessmentDraft,
    submitAssessment,
    cancelSession
  }
}
