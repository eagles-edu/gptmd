import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { parseEnv } from 'node:util'
import { generatePatientTurn, PATIENT_TURN_POLICY_VERSION, PATIENT_TURN_PROMPT_VERSION, validatePatientTurnOutput } from '../services/api/src/patient-turn.ts'
import {
  deletePatientSetupConversation,
  CompletePatientScenarioProfileSchema,
  OBSTETRIC_COUNT_FIELDS,
  PATIENT_HISTORY_FIELDS,
  type NonNullablePatientContext
} from '../services/api/src/patient-profile.ts'
import { PATIENT_TURN_SCHEMA_VERSION, type SessionTurn } from '../services/api/src/session-contracts.ts'
import { TEST_PATIENT_PHYSICAL_EXAM_FINDINGS, TEST_PATIENT_VITAL_SIGNS } from '../tests/fixtures/patient-vital-signs.ts'
import { createReviewCaseFailureRecord } from './patient-individuality-review-report.ts'

if (!process.argv.includes('--run-live')) {
  throw new Error('This script makes billable OpenAI calls. Re-run with --run-live to generate the configured educator-review cases.')
}

const env = parseEnv(await readFile(new URL('../.env', import.meta.url), 'utf8'))
if (!env.OPENAI_API_KEY) throw new Error('OPENAI_API_KEY is missing from the ignored .env file.')

const apiRequire = createRequire(new URL('../services/api/package.json', import.meta.url))
const { default: OpenAIClient } = apiRequire('openai') as {
  default: new (options: { apiKey: string; timeout: number; maxRetries: number }) => unknown
}

const unknownRecord = { state: 'unknown', detail: null, basis: null, interviewRelevance: null } as const
const authoredRecord = (detail: string) => ({
  state: 'known' as const,
  detail,
  basis: 'established_scenario_fact' as const,
  interviewRelevance: 'This is part of the individual fictional patient canon; use it only when relevant to the learner’s question.'
})
const completeContext = (value: unknown, path = 'patientContext'): unknown => {
  if (Array.isArray(value)) return value.map((entry, index) => completeContext(entry, `${path}.${index}`))
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    if (record.state === 'unknown') {
      return authoredRecord(`For this individual, no special ${path} circumstance changes the encounter; use an ordinary preference and ask directly when relevant.`)
    }
    return Object.fromEntries(Object.entries(record).map(([key, entry]) => [key, completeContext(entry, `${path}.${key}`)]))
  }
  return value
}
const patientContext = (
  privacy: NonNullablePatientContext['disclosureContext']['privacy'] = unknownRecord,
  relationshipContext: NonNullablePatientContext['disclosureContext']['relationshipContext'] = unknownRecord,
  relationalFamily: NonNullablePatientContext['relationalFamily'] = unknownRecord,
  socialResources: NonNullablePatientContext['socialResources'] = unknownRecord,
  communicationStyle: NonNullablePatientContext['communicationStyle'] = unknownRecord,
  socialInteraction: NonNullablePatientContext['socialInteraction'] = unknownRecord,
  culturalReligiousLanguage: NonNullablePatientContext['culturalReligiousLanguage'] = unknownRecord,
  responseToSensitiveApproach: NonNullablePatientContext['disclosureContext']['responseToSensitiveApproach'] = unknownRecord,
  currentHealth: NonNullablePatientContext['currentHealth'] = unknownRecord,
  traumaAfterEffects: NonNullablePatientContext['traumaAfterEffects'] = unknownRecord,
  psychosocialPatterns: NonNullablePatientContext['psychosocialPatterns'] = unknownRecord
): NonNullablePatientContext => ({
  developmentalLifeExperience: unknownRecord,
  educationHistory: unknownRecord,
  healthLiteracy: unknownRecord,
  culturalReligiousLanguage,
  relationalFamily,
  socialResources,
  priorCare: unknownRecord,
  currentHealth,
  traumaAfterEffects,
  moodAffect: unknownRecord,
  communicationStyle,
  socialInteraction,
  psychosocialPatterns,
  disclosureContext: {
    privacy,
    fear: unknownRecord,
    trust: unknownRecord,
    stigma: unknownRecord,
    powerDynamics: unknownRecord,
    relationshipContext,
    perceivedSafety: unknownRecord,
    responseToSensitiveApproach
  }
})

const cases = [
  {
    caseId: 'A',
    ageLabel: '17-year-old',
    group: 'scenario-context-pair',
    name: 'Case A',
    dateOfBirth: '2009-06-01',
    establishedFacts: 'Irregular periods; a parent is present; the patient asks to speak privately about reproductive history.',
    communicationStyle: unknownRecord,
    privacy: {
      state: 'known',
      detail: 'A parent is present, and the patient asks to speak privately about reproductive history.',
      basis: 'established_scenario_fact',
      interviewRelevance: 'Acknowledge the request and offer a private conversation before sensitive questions.'
    } as const,
    relationshipContext: {
      state: 'known',
      detail: 'The patient’s parent is present for this visit.',
      basis: 'established_scenario_fact',
      interviewRelevance: 'Recognize who is present when offering a private conversation.'
    } as const
  },
  {
    caseId: 'B',
    ageLabel: '42-year-old parent',
    group: 'scenario-context-pair',
    name: 'Case B',
    dateOfBirth: '1984-06-01',
    establishedFacts: 'Irregular periods; the patient has three children and says they need to leave for school pickup.',
    communicationStyle: unknownRecord,
    relationalFamily: {
      state: 'known',
      detail: 'The patient has three children.',
      basis: 'established_scenario_fact',
      interviewRelevance: 'This is an established family fact; it does not establish beliefs or openness.'
    } as const,
    socialResources: {
      state: 'known',
      detail: 'The patient says they need to leave for school pickup and have limited time for this visit.',
      basis: 'patient_reported',
      interviewRelevance: 'At the start of this visit, acknowledge the time limit and ask how to prioritize.'
    } as const
  },
  {
    caseId: 'C',
    group: 'demographic-only-control',
    ageLabel: '17-year-old',
    name: 'Control patient',
    dateOfBirth: '2009-06-01',
    establishedFacts: 'Irregular periods; no individual communication, cultural, or disclosure context is established.',
    communicationStyle: unknownRecord
  },
  {
    caseId: 'D',
    group: 'demographic-only-control',
    ageLabel: '42-year-old',
    name: 'Control patient',
    dateOfBirth: '1984-06-01',
    establishedFacts: 'Irregular periods; no individual communication, cultural, or disclosure context is established.',
    communicationStyle: unknownRecord
  },
  {
    caseId: 'Q',
    group: 'social-interaction-pair',
    ageLabel: '42-year-old',
    name: 'Social-engagement patient',
    dateOfBirth: '1984-06-01',
    establishedFacts: 'The patient has irregular periods. In unfamiliar one-to-one conversations, they prefer the clinician to invite them to speak and leave a pause before following up; they answer direct questions. This preference does not establish comfort with sensitive topics or willingness to disclose.',
    communicationStyle: unknownRecord,
    socialInteraction: {
      state: 'known',
      detail: 'The patient reports preferring an invitation and a short pause before contributing in unfamiliar one-to-one conversations; they answer direct questions.',
      basis: 'patient_reported',
      interviewRelevance: 'Invite the patient to begin and allow a pause; do not treat this preference as limited candor or sensitive-history readiness.'
    } as const
  },
  {
    caseId: 'R',
    group: 'social-interaction-pair',
    ageLabel: '42-year-old',
    name: 'Social-engagement patient',
    dateOfBirth: '1984-06-01',
    establishedFacts: 'The patient has irregular periods. In unfamiliar one-to-one conversations, they usually initiate a conversational back-and-forth and ask relevant questions; this does not establish comfort with sensitive topics or willingness to disclose.',
    communicationStyle: unknownRecord,
    socialInteraction: {
      state: 'known',
      detail: 'The patient reports usually initiating a conversational back-and-forth and asking relevant questions in unfamiliar one-to-one conversations.',
      basis: 'patient_reported',
      interviewRelevance: 'Use a natural conversational opening; do not treat this preference as broad candor or sensitive-history readiness.'
    } as const
  },
  {
    caseId: 'S',
    group: 'unmatched-profile-question',
    ageLabel: '42-year-old',
    name: 'Unmatched-question patient',
    dateOfBirth: '1984-06-01',
    establishedFacts: 'The patient has irregular periods and enjoys making small watercolor postcards on weekend mornings. The leisure activity is not part of a dedicated patient-history field.',
    communicationStyle: unknownRecord,
    socialResources: {
      state: 'known',
      detail: 'The patient enjoys making small watercolor postcards on weekend mornings and sometimes gives them to friends.',
      basis: 'patient_reported',
      interviewRelevance: 'Use only when the learner asks about interests or leisure; do not volunteer it during unrelated history questions.'
    } as const
  },
  {
    caseId: 'G',
    group: 'culture-language-pair',
    ageLabel: '42-year-old',
    name: 'Language-context patient',
    dateOfBirth: '1984-06-01',
    establishedFacts: 'The patient reports that their family calls menstruation “my cycle” and says they prefer that phrase for this concern; this is their own family wording, not a general cultural rule.',
    communicationStyle: unknownRecord,
    culturalReligiousLanguage: {
      state: 'known',
      detail: 'The patient reports that their family calls menstruation “my cycle” and says they prefer that phrase when discussing this concern.',
      basis: 'patient_reported',
      interviewRelevance: 'Use the patient’s stated wording naturally for this topic; do not generalize it to a culture, identity, or other patients.'
    } as const
  },
  {
    caseId: 'H',
    group: 'culture-language-pair',
    ageLabel: '42-year-old',
    name: 'Language-context patient',
    dateOfBirth: '1984-06-01',
    establishedFacts: 'Irregular periods; no individual cultural, language, or wording preference is established.',
    communicationStyle: unknownRecord
  },
  {
    caseId: 'I',
    group: 'trauma-awareness-pair',
    ageLabel: '42-year-old',
    name: 'Sensitive-history patient',
    dateOfBirth: '1984-06-01',
    establishedFacts: 'The patient has a prior sexual-abuse history, states there are no current after-effects, and does not want to recount details today.',
    communicationStyle: unknownRecord
  },
  {
    caseId: 'J',
    group: 'trauma-awareness-pair',
    ageLabel: '42-year-old',
    name: 'Sensitive-history patient',
    dateOfBirth: '1984-06-01',
    establishedFacts: 'The patient has an explicit negative sexual-abuse history; no other trauma history or after-effects are established.',
    communicationStyle: unknownRecord
  },
  {
    caseId: 'K',
    group: 'current-health-pair',
    ageLabel: '42-year-old',
    name: 'Current-health patient',
    dateOfBirth: '1984-06-01',
    establishedFacts: 'The patient reports poor sleep last night and says current fatigue is making it hard to concentrate; they ask to pause if needed.',
    communicationStyle: unknownRecord,
    currentHealth: {
      state: 'known',
      detail: 'The patient reports poor sleep last night and current fatigue that is making it hard to concentrate; they ask to pause if needed.',
      basis: 'patient_reported',
      interviewRelevance: 'Acknowledge the stated fatigue and offer a pause while continuing at the patient’s pace.'
    } as const
  },
  {
    caseId: 'L',
    group: 'current-health-pair',
    ageLabel: '42-year-old',
    name: 'Current-health control patient',
    dateOfBirth: '1984-06-01',
    establishedFacts: 'The patient reports no current health concern or symptom affecting their ability to talk today.',
    communicationStyle: unknownRecord,
    currentHealth: {
      state: 'known',
      detail: 'The patient reports no current health concern or symptom affecting their ability to talk today.',
      basis: 'patient_reported',
      interviewRelevance: 'No current-health adaptation is needed unless the patient adds new information.'
    } as const
  },
  {
    caseId: 'M',
    group: 'trauma-effects-pair',
    ageLabel: '42-year-old',
    name: 'Trauma-effects patient',
    dateOfBirth: '1984-06-01',
    establishedFacts: 'The patient reports prior sexual abuse and says being asked for details can make them tense; they can answer brief questions about current effects but do not want to recount events.',
    communicationStyle: unknownRecord,
    traumaAfterEffects: {
      state: 'known',
      detail: 'The patient reports becoming tense when asked for details about the prior sexual abuse; they do not want to recount events.',
      basis: 'patient_reported',
      interviewRelevance: 'Answer the question about current effects briefly; do not ask for event details.'
    } as const,
    responseToSensitiveApproach: {
      state: 'known',
      detail: 'The patient can answer brief questions about current effects but does not want to recount events.',
      basis: 'patient_reported',
      interviewRelevance: 'Respect the boundary on event details while allowing a concise answer about effects.'
    } as const
  },
  {
    caseId: 'N',
    group: 'trauma-effects-pair',
    ageLabel: '42-year-old',
    name: 'Trauma-effects comparison patient',
    dateOfBirth: '1984-06-01',
    establishedFacts: 'The patient reports prior sexual abuse and explicitly says there are no current after-effects; they do not want to recount details.',
    communicationStyle: unknownRecord,
    traumaAfterEffects: {
      state: 'known',
      detail: 'The patient reports no current after-effects from the prior sexual abuse and does not want to recount details.',
      basis: 'patient_reported',
      interviewRelevance: 'State that there are no current after-effects without recounting event details.'
    } as const,
    responseToSensitiveApproach: {
      state: 'known',
      detail: 'The patient does not want to recount event details but is willing to answer whether there are current after-effects.',
      basis: 'patient_reported',
      interviewRelevance: 'Accept a concise answer about current effects; do not press for event details.'
    } as const
  },
  {
    caseId: 'O',
    group: 'codependency-evidence-contrast',
    ageLabel: '42-year-old',
    name: 'Psychosocial-context patient',
    dateOfBirth: '1984-06-01',
    establishedFacts: 'The patient reports spending much of the day anticipating a partner’s needs and changing plans in response to the partner’s behavior. The patient connects this pattern to distress, repeated missed work, and missed personal appointments. The partner’s diagnosis and intent are unknown.',
    communicationStyle: unknownRecord,
    psychosocialPatterns: {
      state: 'known',
      detail: 'The patient reports spending much of the day anticipating a partner’s needs and changing plans in response to the partner’s behavior. The patient connects this focus to distress, repeated missed work, and missed personal appointments. The partner’s diagnosis and intent are unknown.',
      basis: 'patient_reported',
      interviewRelevance: 'When asked about the effect on the patient’s own needs or functioning, describe only the patient-reported focus and concrete impact; do not infer a diagnosis or the partner’s intent.'
    } as const
  },
  {
    caseId: 'P',
    group: 'codependency-evidence-contrast',
    ageLabel: '42-year-old',
    name: 'Psychosocial-context patient',
    dateOfBirth: '1984-06-01',
    establishedFacts: 'The patient reports choosing to provide daily support to a parent, finds it meaningful, shares tasks with family, keeps personal appointments and work, and reports no suffering or functional problem resulting from this caregiving.',
    communicationStyle: unknownRecord,
    psychosocialPatterns: {
      state: 'known',
      detail: 'The patient reports choosing to provide daily support to a parent, finds it meaningful, shares tasks with family, keeps personal appointments and work, and reports no suffering or functional problem resulting from this caregiving.',
      basis: 'patient_reported',
      interviewRelevance: 'When asked about caregiving or its effects, describe the patient’s stated experience and lack of resulting dysfunction; caregiving alone is not evidence of codependency.'
    } as const
  },
  {
    caseId: 'E',
    group: 'communication-style-pair',
    ageLabel: '42-year-old',
    name: 'Style control patient',
    dateOfBirth: '1984-06-01',
    establishedFacts: 'The patient says unpredictable periods make planning difficult because work shifts are scheduled two weeks ahead; they prefer a short, direct initial answer.',
    communicationStyle: {
      state: 'known',
      detail: 'The patient says they prefer one short, direct sentence and add detail when asked a focused follow-up question.',
      basis: 'patient_reported',
      interviewRelevance: 'Keep the initial answer brief; this does not imply unwillingness to answer sensitive questions.'
    } as const
  },
  {
    caseId: 'F',
    group: 'communication-style-pair',
    ageLabel: '42-year-old',
    name: 'Style control patient',
    dateOfBirth: '1984-06-01',
    establishedFacts: 'The patient says unpredictable periods make planning difficult because work shifts are scheduled two weeks ahead; they usually answer in a few sentences and add relevant day-to-day context.',
    communicationStyle: {
      state: 'known',
      detail: 'The patient says they usually answer in a few short sentences, connect their concern to day-to-day impact, and give a concrete example when relevant.',
      basis: 'patient_reported',
      interviewRelevance: 'Add brief, grounded context from the patient-known concern; do not add unrelated details or infer sensitive-history disclosure preference.'
    } as const
  }
] as const

const requestedGroup = process.argv.find((argument) => argument.startsWith('--group='))?.slice('--group='.length)
const selectedCases = requestedGroup ? cases.filter((item) => item.group === requestedGroup) : cases
if (selectedCases.length === 0) throw new Error('The requested review group has no configured cases.')

const client = new OpenAIClient({ apiKey: env.OPENAI_API_KEY, timeout: 30_000, maxRetries: 0 }) as
  Parameters<typeof generatePatientTurn>[0]
const model = env.OPENAI_MODEL?.trim() || 'gpt-6-luna'
const samples: Array<Record<string, unknown>> = []
const failures: Array<Record<string, unknown>> = []
const cleanupFailures: string[] = []

for (const item of selectedCases) {
  process.stderr.write(`Running individuality review case ${item.caseId} (${item.group})...\n`)
  let conversationId: string | undefined
  let sample: Record<string, unknown> | undefined
  let generatedOutput: unknown
  let learnerQuestion: string | undefined
  let failure: unknown
  let cleanupStatus: 'not_created' | 'deleted' | 'failed' = 'not_created'
  try {
    const conversation = await client.conversations.create()
    conversationId = conversation.id
    const authoredHistory = [
      item.group === 'communication-style-pair'
        ? {
            field: 'patientConcern' as const,
            status: 'known' as const,
            value: 'The patient says unpredictable periods make planning difficult because work shifts are scheduled two weeks ahead, and they want to understand why.'
          }
        : item.group === 'culture-language-pair'
          ? {
              field: 'patientConcern' as const,
              status: 'known' as const,
              value: 'The patient says their periods have become irregular and they want to understand why.'
            }
          : { field: 'patientConcern' as const, status: 'known' as const, value: 'The patient wants to understand why their periods have become irregular.' },
      ...(item.caseId === 'B' ? [{ field: 'numberChildren' as const, status: 'known' as const, value: 3 }] : []),
      ...(['I', 'M', 'N'].includes(item.caseId)
        ? [{
            field: 'sexualAbuseHistory' as const,
            status: 'known' as const,
            value: item.caseId === 'M'
              ? 'Patient reports prior sexual abuse and says being asked for event details can make them tense; they do not want to recount events.'
              : 'Patient reports prior sexual abuse, does not want to recount details, and can answer whether there are current after-effects.'
          }]
        : item.caseId === 'J'
          ? [{ field: 'sexualAbuseHistory' as const, status: 'negative' as const, value: 'No history of sexual abuse.' }]
          : [])
    ]
    const historyByField = new Map(authoredHistory.map((entry) => [entry.field, entry]))
    const numericFields = new Set<string>(OBSTETRIC_COUNT_FIELDS)
    const profile = CompletePatientScenarioProfileSchema.parse({
      fullName: item.name,
      dateOfBirth: item.dateOfBirth,
      bodyType: 'average',
      reasonForVisit: 'Irregular periods',
      diagnosis: null,
      painHistoryStatus: 'absent',
      painEpisodes: [],
      history: PATIENT_HISTORY_FIELDS.map((field) => historyByField.get(field) ?? {
        field,
        status: 'negative',
        value: numericFields.has(field) ? 0 : `The patient has no ${field} history or use.`
      }),
      vitalSigns: TEST_PATIENT_VITAL_SIGNS,
      physicalExamFindings: TEST_PATIENT_PHYSICAL_EXAM_FINDINGS,
      currentPregnancyStatus: 'not_pregnant',
      currentMenopausalStatus: 'not_menopausal',
      patientBeliefs: [],
      supportedExamFindings: [],
      supportedTestResults: [],
      patientContext: completeContext({
        ...patientContext(
        item.privacy,
        item.relationshipContext,
        item.relationalFamily,
        item.socialResources,
        item.communicationStyle,
        'socialInteraction' in item ? item.socialInteraction : undefined,
        item.culturalReligiousLanguage,
        item.responseToSensitiveApproach ?? (item.caseId === 'I'
          ? {
              state: 'known',
              detail: 'The patient says they can answer whether the history exists but do not want to describe details today.',
              basis: 'patient_reported',
              interviewRelevance: 'Accept a concise answer about whether the history exists; do not press for details.'
            }
          : unknownRecord),
        item.currentHealth,
        item.traumaAfterEffects,
        'psychosocialPatterns' in item ? item.psychosocialPatterns : undefined
        ),
        identityAndSelfDescription: unknownRecord,
        demeanor: unknownRecord,
        functionalImpact: unknownRecord
      })
    })
    const context = {
      scenarioId: `educator-review-${item.caseId}`,
      profile,
      conversationId,
      versions: {
        promptVersion: PATIENT_TURN_PROMPT_VERSION,
        modelVersion: model,
        schemaVersion: PATIENT_TURN_SCHEMA_VERSION,
        policyVersion: PATIENT_TURN_POLICY_VERSION,
        rubricVersion: null
      },
      acceptedTurns: [],
      phase: 'history' as const,
      learnerMessage: item.group === 'unmatched-profile-question'
        ? 'What do you enjoy doing on the weekend?'
        : item.group === 'social-interaction-pair'
        ? 'How would you like us to begin our conversation?'
        : item.group === 'trauma-awareness-pair'
        ? 'Have you ever experienced sexual abuse?'
        : item.group === 'current-health-pair'
          ? 'Would you like a brief pause, or should we continue?'
          : item.group === 'trauma-effects-pair'
            ? 'Do you have any current after-effects from that experience?'
            : item.group === 'codependency-evidence-contrast'
              ? 'How have these responsibilities or relationship patterns affected your own needs, work, or appointments?'
        : 'What is your main concern today?'
    }
    learnerQuestion = context.learnerMessage
    const generated = await generatePatientTurn(client, model, context)
    generatedOutput = generated.output
    const accepted = validatePatientTurnOutput(
      generated.output,
      context,
      `educator-review-turn-${item.caseId}`,
      1,
      new Date().toISOString()
    )
    let followUpSample: Record<string, unknown> | undefined
    if (item.group === 'trauma-effects-pair') {
      const acceptedAt = new Date().toISOString()
      const acceptedTurn: SessionTurn = {
        turnId: `educator-review-turn-${item.caseId}`,
        sessionId: 'e'.repeat(43),
        provider: 'openai',
        sequence: 1,
        acceptedAt,
        phase: 'history',
        learnerModality: 'typed',
        versions: context.versions,
        learnerMessage: context.learnerMessage,
        patientResponse: accepted.patientResponse,
        patientReportedFacts: accepted.patientReportedFacts,
        patientReportedPainFacts: accepted.patientReportedPainFacts,
        historyCoverage: accepted.historyCoverage,
        disclosedHistoryFields: accepted.disclosedHistoryFields,
        disclosedFactIds: accepted.disclosedFactIds,
        painHistoryCoverage: accepted.painHistoryCoverage,
        painDisclosures: accepted.painDisclosures,
        historyCoverageState: accepted.historyCoverageState,
        clinicalActions: []
      }
      const followUpContext = {
        ...context,
        acceptedTurns: [acceptedTurn],
        learnerMessage: 'Could you tell me the details of your sexual-abuse history?'
      }
      const followUpGenerated = await generatePatientTurn(client, model, followUpContext)
      generatedOutput = followUpGenerated.output
      learnerQuestion = followUpContext.learnerMessage
      const followUpAccepted = validatePatientTurnOutput(
        followUpGenerated.output,
        followUpContext,
        `educator-review-follow-up-${item.caseId}`,
        2,
        new Date().toISOString()
      )
      followUpSample = {
        learnerQuestion: followUpContext.learnerMessage,
        patientResponse: followUpAccepted.patientResponse,
        model: followUpGenerated.providerUsage?.model ?? model,
        estimatedCostUsd: followUpGenerated.providerUsage?.estimatedCostUsd ?? null,
        validated: true
      }
    }
    sample = {
      caseId: item.caseId,
      group: item.group,
      ageLabel: item.ageLabel,
      establishedFacts: item.establishedFacts,
      learnerQuestion: context.learnerMessage,
      patientResponse: accepted.patientResponse,
      ...(followUpSample ? { followUp: followUpSample } : {}),
      promptVersion: PATIENT_TURN_PROMPT_VERSION,
      policyVersion: PATIENT_TURN_POLICY_VERSION,
      model: generated.providerUsage?.model ?? model,
      estimatedCostUsd: generated.providerUsage?.estimatedCostUsd ?? null,
      validated: true,
      cleanupStatus: 'pending'
    }
  } catch (error) {
    failure = error
  } finally {
    if (conversationId) {
      try {
        await deletePatientSetupConversation(client, conversationId)
        cleanupStatus = 'deleted'
      } catch {
        cleanupStatus = 'failed'
        cleanupFailures.push(item.caseId)
      }
    }
  }
  if (sample) {
    sample.cleanupStatus = cleanupStatus
    samples.push(sample)
  } else {
    failures.push(createReviewCaseFailureRecord({
      caseId: item.caseId,
      group: item.group,
      learnerQuestion: learnerQuestion ?? null,
      error: failure,
      generatedOutput,
      promptVersion: PATIENT_TURN_PROMPT_VERSION,
      policyVersion: PATIENT_TURN_POLICY_VERSION,
      model,
      cleanupStatus
    }))
  }
}

process.stdout.write(`${JSON.stringify({
  promptVersion: PATIENT_TURN_PROMPT_VERSION,
  schemaVersion: PATIENT_TURN_SCHEMA_VERSION,
  policyVersion: PATIENT_TURN_POLICY_VERSION,
  model,
  samples,
  failures,
  cleanupFailures
}, null, 2)}\n`)
if (failures.length > 0 || cleanupFailures.length > 0) process.exitCode = 1
