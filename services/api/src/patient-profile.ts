import OpenAI from 'openai'
import { createHash } from 'node:crypto'
import { ProviderTokenBudgetExceeded, type ProviderTokenReservation } from './provider-token-reservations.ts'
import { readFileSync } from 'node:fs'
import { zodTextFormat } from 'openai/helpers/zod'
import { z } from 'zod'
import { reportResponsesTiming, type ResponsesTimingRecorder } from './response-timing.ts'
import { estimateOpenAiResponseCost } from './provider-cost.ts'
import { isOpenAiAvailabilityError } from './provider-availability.ts'
import { countConversationInputTokens } from './conversation-input-token-count.ts'
import type { ProviderUsageSample } from './session-contracts.ts'
import type { PatientVariantPresentationSettings } from './patient-variant-settings.ts'
import {
  EDUCATOR_CATALOG_PROMPT_JSON,
  educatorCatalogScenarioSource,
  educatorScenarioRecordPromptJson
} from './educator-input-catalog.ts'

export const PAIN_EPISODE_FIELDS = [
  'whatProvokesPalliatesPain',
  'painQuality',
  'painLocationRadiationWhere',
  'painSeverity0-10',
  'timePainOnset',
  'constantIntermittentPain',
  'durationPain'
] as const
export type PainEpisodeField = typeof PAIN_EPISODE_FIELDS[number]
export const PAIN_PROFILE_FIELDS = ['anyPain', ...PAIN_EPISODE_FIELDS] as const
export const MAX_PAIN_EPISODES = 2 as const
export const MAX_PAIN_HISTORY_REFS = MAX_PAIN_EPISODES * PAIN_PROFILE_FIELDS.length

export const PATIENT_CONTEXT_FIELDS = [
  'developmentalLifeExperience',
  'educationHistory',
  'healthLiteracy',
  'culturalReligiousLanguage',
  'relationalFamily',
  'socialResources',
  'priorCare',
  'currentHealth',
  'traumaAfterEffects',
  'moodAffect',
  'communicationStyle',
  'socialInteraction',
  'psychosocialPatterns',
  'identityAndSelfDescription',
  'demeanor',
  'functionalImpact'
] as const
export const PATIENT_DISCLOSURE_CONTEXT_FIELDS = [
  'privacy',
  'fear',
  'trust',
  'stigma',
  'powerDynamics',
  'relationshipContext',
  'perceivedSafety',
  'responseToSensitiveApproach'
] as const

// Keep this field catalog aligned with the canonical catalog in ../catalog/patient-profile.json.
// `reasonForVisit` is represented as a required profile property; the remaining
// history fields are selected per case in `history`; pain details are episode-scoped.
export const PATIENT_HISTORY_FIELDS = [
  'lastMenstrualPeriod',
  'typicalMenstrualPeriodDescription',
  'dysmenorrheaHistory',
  'patientConcern',
  'medicalHistory',
  'lastPelvicExam',
  'lastPapSmear',
  'lastBreastExam',
  'lastMammogram',
  'comorbidity',
  'currentMedications',
  'allergies',
  'pastMedications',
  'nutraceuticalUse',
  'cannabisUse',
  'supplementVitaminUse',
  'tradChineseMedicine',
  'homeopathicTreatmentsMeds',
  'acupunctureHistory',
  'surgicalHistory',
  'obstetricalHistory',
  'numberPregnancies',
  'numberPriorPregnanciesReaching20Weeks',
  'numberMiscarriage',
  'numberStillbirths',
  'numberAbortions',
  'numberEctopicPregnancies',
  'numberPregnanciesWithLiveBirth',
  'numberLiveBirths',
  'numberChildren',
  'tubalLigation',
  'hysterectomyHistory',
  'perimenopauseStatus',
  'perimenopauseSymptoms',
  'menopauseStatus',
  'menopauseSymptoms',
  'postmenopauseStatus',
  'postmenopauseSymptoms',
  'hormoneReplacementTherapy',
  'sexualActivityCurrent',
  'contraceptionMethods',
  'stdHistory',
  'familyMedicalHistory',
  'illicitDrugUse',
  'methadoneTreatment',
  'alcoholUse',
  'nutritionHabits',
  'sleepQualityQuantity',
  'mentalHealthCurrent',
  'mentalHealthPast',
  'relationshipStatus',
  'homeEnvironment',
  'mentalAbuseHistory',
  'physicalAbuseHistory',
  'sexualAbuseHistory',
  'lifeStyle',
  'employmentHistory',
  'educationalHistory',
  'exerciseCurrent',
  'dnaStudies',
  'miscellaneousDetailsNos'
] as const
export const PATIENT_PROFILE_FIELDS = [
  'reasonForVisit',
  'lastMenstrualPeriod',
  'typicalMenstrualPeriodDescription',
  'dysmenorrheaHistory',
  ...PAIN_PROFILE_FIELDS,
  'patientConcern',
  'medicalHistory',
  'lastPelvicExam',
  'lastPapSmear',
  'lastBreastExam',
  'lastMammogram',
  'comorbidity',
  'currentMedications',
  'allergies',
  'pastMedications',
  'nutraceuticalUse',
  'cannabisUse',
  'supplementVitaminUse',
  'tradChineseMedicine',
  'homeopathicTreatmentsMeds',
  'acupunctureHistory',
  'surgicalHistory',
  'obstetricalHistory',
  'numberPregnancies',
  'numberPriorPregnanciesReaching20Weeks',
  'numberMiscarriage',
  'numberStillbirths',
  'numberAbortions',
  'numberEctopicPregnancies',
  'numberPregnanciesWithLiveBirth',
  'numberLiveBirths',
  'numberChildren',
  'tubalLigation',
  'hysterectomyHistory',
  'perimenopauseStatus',
  'perimenopauseSymptoms',
  'menopauseStatus',
  'menopauseSymptoms',
  'postmenopauseStatus',
  'postmenopauseSymptoms',
  'hormoneReplacementTherapy',
  'sexualActivityCurrent',
  'contraceptionMethods',
  'stdHistory',
  'familyMedicalHistory',
  'illicitDrugUse',
  'methadoneTreatment',
  'alcoholUse',
  'nutritionHabits',
  'sleepQualityQuantity',
  'mentalHealthCurrent',
  'mentalHealthPast',
  'relationshipStatus',
  'homeEnvironment',
  'mentalAbuseHistory',
  'physicalAbuseHistory',
  'sexualAbuseHistory',
  'lifeStyle',
  'employmentHistory',
  'educationalHistory',
  'exerciseCurrent',
  'dnaStudies',
  'miscellaneousDetailsNos'
] as const

export const PATIENT_CHART_FIELDS = [
  'currentPulse',
  'bpSitting',
  'respiratoryRate',
  'axillaryTemp',
  'oralTemp',
  'analTemp',
  'dermalTemp',
  'auralTemp'
] as const

export const PATIENT_PHYSICAL_EXAM_FINDING_FIELDS = [
  'lungAuscultation',
  'skinLipsSclera',
  'skinBlanche'
] as const

const BloodPressureReadingSchema = z.object({
  systolic: z.number().int().min(1).max(300),
  diastolic: z.number().int().min(1).max(200)
}).strict().refine((reading) => reading.systolic > reading.diastolic)

const LungAuscultationSchema = z.object({
  breathSounds: z.array(z.enum(['normal', 'wheeze', 'fine_rales', 'coarse_rales', 'rhonchi'])).min(1).max(5),
  ralesDistribution: z.enum(['basilar', 'diffuse']).nullable(),
  rhonchiSeverity: z.enum(['none', 'mild', 'moderate', 'marked', 'critical']),
  effectOfCoughing: z.enum(['clears', 'partially_clears', 'unchanged', 'worsens', 'not_assessed']),
  accessoryMuscleUse: z.boolean(),
  postureTolerance: z.enum(['tolerates_supine', 'prefers_upright', 'unable_to_tolerate_supine', 'not_assessed'])
}).strict().superRefine((findings, context) => {
  const hasNormal = findings.breathSounds.includes('normal')
  const hasAbnormal = findings.breathSounds.some((sound) => sound !== 'normal')
  if (hasNormal && hasAbnormal) {
    context.addIssue({ code: 'custom', message: 'Normal breath sounds cannot be combined with abnormal sounds.' })
  }
  if (findings.breathSounds.some((sound) => sound === 'fine_rales' || sound === 'coarse_rales') !== (findings.ralesDistribution !== null)) {
    context.addIssue({ code: 'custom', message: 'Rales distribution is required only when rales are present.' })
  }
  if (findings.breathSounds.includes('rhonchi') !== (findings.rhonchiSeverity !== 'none')) {
    context.addIssue({ code: 'custom', message: 'Rhonchi severity must match whether rhonchi are present.' })
  }
  if (!findings.breathSounds.includes('rhonchi') && findings.effectOfCoughing !== 'not_assessed') {
    context.addIssue({ code: 'custom', message: 'The effect of coughing is only recorded when rhonchi are present.' })
  }
})

const TemperatureReadingSchema = z.number().finite().min(25).max(45).nullable()

export const PatientVitalSignsBaseSchema = z.object({
  currentPulse: z.number().int().min(0).max(300),
  pulseIrregular: z.boolean(),
  pulseQuality: z.enum(['normal', 'thready', 'pounding', 'weak', 'absent_radial', 'absent_carotid', 'absent_radial_and_carotid']),
  bpSitting: BloodPressureReadingSchema,
  bpOrthostaticSupine: BloodPressureReadingSchema.nullable(),
  respiratoryRate: z.number().int().min(1).max(100),
  axillaryTemp: TemperatureReadingSchema,
  oralTemp: TemperatureReadingSchema,
  analTemp: TemperatureReadingSchema,
  dermalTemp: TemperatureReadingSchema,
  auralTemp: TemperatureReadingSchema
}).strict()

export const PatientVitalSignsSchema = z.union([
  PatientVitalSignsBaseSchema.extend({
    currentPulse: z.literal(0),
    pulseQuality: z.literal('absent_radial_and_carotid')
  }),
  PatientVitalSignsBaseSchema.extend({
    currentPulse: z.number().int().min(1).max(300),
    pulseQuality: z.enum(['normal', 'thready', 'pounding', 'weak', 'absent_radial', 'absent_carotid'])
  })
])
export type PatientVitalSigns = z.infer<typeof PatientVitalSignsSchema>

export const PatientPhysicalExamFindingsSchema = z.object({
  lungAuscultation: LungAuscultationSchema,
  skinLipsSclera: z.object({
    skin: z.enum(['normal', 'pale', 'cyanotic', 'pink', 'red', 'yellow']),
    lips: z.enum(['normal', 'pale', 'cyanotic', 'pink', 'red']),
    sclera: z.enum(['normal', 'white', 'red', 'yellow'])
  }).strict(),
  skinBlanche: z.number().finite().min(0).max(3)
}).strict()
export type PatientPhysicalExamFindings = z.infer<typeof PatientPhysicalExamFindingsSchema>

export const OBSTETRIC_COUNT_FIELDS = [
  'numberPregnancies', 'numberPriorPregnanciesReaching20Weeks', 'numberMiscarriage', 'numberStillbirths', 'numberAbortions',
  'numberEctopicPregnancies', 'numberPregnanciesWithLiveBirth', 'numberLiveBirths', 'numberChildren'
] as const
export type ObstetricCountField = typeof OBSTETRIC_COUNT_FIELDS[number]

const COMPLETED_PREGNANCY_OUTCOME_FIELDS = [
  'numberMiscarriage', 'numberStillbirths', 'numberAbortions',
  'numberEctopicPregnancies', 'numberPregnanciesWithLiveBirth'
] as const satisfies readonly ObstetricCountField[]

const HistoryValueSchema = z.union([
  z.string().trim().min(1).max(4_000),
  z.number().finite(),
  z.array(z.string().trim().min(1).max(500)).max(50)
]).nullable()

const ProfileHistoryEntrySchema = z.object({
  field: z.enum(PATIENT_HISTORY_FIELDS),
  status: z.enum(['known', 'negative', 'unknown', 'not_applicable']),
  value: HistoryValueSchema
}).strict()

const PainEpisodeDetailSchema = z.object({
  field: z.enum(PAIN_EPISODE_FIELDS),
  status: z.enum(['known', 'negative', 'unknown', 'not_applicable']),
  value: HistoryValueSchema
}).strict()
const PainEpisodeSchema = z.object({
  episodeId: z.enum(['pain-1', 'pain-2']),
  patientDescription: z.string().trim().min(1).max(120),
  currentStatus: z.enum(['current', 'intermittent', 'past']),
  details: z.array(PainEpisodeDetailSchema).length(PAIN_EPISODE_FIELDS.length)
}).strict().superRefine((episode, context) => {
  const fields = episode.details.map((detail) => detail.field)
  if (new Set(fields).size !== PAIN_EPISODE_FIELDS.length ||
      PAIN_EPISODE_FIELDS.some((field) => !fields.includes(field))) {
    context.addIssue({ code: 'custom', message: 'Each pain episode must have exactly one status entry for every PQRST field' })
  }
  for (const detail of episode.details) {
    if ((detail.status === 'unknown' || detail.status === 'not_applicable') && detail.value !== null) {
      context.addIssue({ code: 'custom', message: `Unknown or not-applicable ${detail.field} must have a null value` })
    }
    if ((detail.status === 'known' || detail.status === 'negative') && detail.value === null) {
      context.addIssue({ code: 'custom', message: `Known or negative ${detail.field} must have a value` })
    }
  }
})

const PatientContextRecordSchema = z.object({
  state: z.enum(['known', 'unknown', 'not_applicable']),
  detail: z.string().trim().min(1).max(1_000).nullable(),
  basis: z.enum(['patient_reported', 'observed', 'established_scenario_fact']).nullable(),
  interviewRelevance: z.string().trim().min(1).max(1_000).nullable()
}).strict().superRefine((record, context) => {
  if (record.state === 'known') {
    if (record.detail === null || record.basis === null || record.interviewRelevance === null) {
      context.addIssue({ code: 'custom', message: 'Known patient context requires a detail, basis, and interview relevance' })
    }
  } else if (record.detail !== null || record.basis !== null || record.interviewRelevance !== null) {
    context.addIssue({ code: 'custom', message: 'Unknown or not-applicable patient context must not contain inferred details' })
  }
})

const PatientContextCoreSchema = z.object({
  developmentalLifeExperience: PatientContextRecordSchema,
  educationHistory: PatientContextRecordSchema,
  healthLiteracy: PatientContextRecordSchema,
  culturalReligiousLanguage: PatientContextRecordSchema,
  relationalFamily: PatientContextRecordSchema,
  socialResources: PatientContextRecordSchema,
  priorCare: PatientContextRecordSchema,
  moodAffect: PatientContextRecordSchema,
  communicationStyle: PatientContextRecordSchema,
  psychosocialPatterns: PatientContextRecordSchema,
  disclosureContext: z.object({
    privacy: PatientContextRecordSchema,
    fear: PatientContextRecordSchema,
    trust: PatientContextRecordSchema,
    stigma: PatientContextRecordSchema,
    powerDynamics: PatientContextRecordSchema,
    relationshipContext: PatientContextRecordSchema,
    perceivedSafety: PatientContextRecordSchema,
    responseToSensitiveApproach: PatientContextRecordSchema
  }).strict()
}).strict()
const PatientContextSchemaV9 = PatientContextCoreSchema.extend({
  currentHealth: PatientContextRecordSchema,
  traumaAfterEffects: PatientContextRecordSchema
}).strict()
const PatientContextSchema = PatientContextSchemaV9.extend({
  socialInteraction: PatientContextRecordSchema
}).strict()
export type NonNullablePatientContext = z.infer<typeof PatientContextSchema>

const CompletePatientContextRecordSchema = z.object({
  state: z.enum(['known', 'not_applicable']),
  detail: z.string().trim().min(1).max(1_000).nullable(),
  basis: z.enum(['patient_reported', 'observed', 'established_scenario_fact']).nullable(),
  interviewRelevance: z.string().trim().min(1).max(1_000).nullable()
}).strict().superRefine((record, context) => {
  if (record.state === 'known') {
    if (record.detail === null || record.basis === null || record.interviewRelevance === null) {
      context.addIssue({ code: 'custom', message: 'Known patient context requires a detail, basis, and interview relevance' })
    }
  } else if (record.detail !== null || record.basis !== null || record.interviewRelevance !== null) {
    context.addIssue({ code: 'custom', message: 'Not-applicable patient context must not contain details' })
  }
})
const CompletePatientContextSchema = z.object({
  developmentalLifeExperience: CompletePatientContextRecordSchema,
  educationHistory: CompletePatientContextRecordSchema,
  healthLiteracy: CompletePatientContextRecordSchema,
  culturalReligiousLanguage: CompletePatientContextRecordSchema,
  relationalFamily: CompletePatientContextRecordSchema,
  socialResources: CompletePatientContextRecordSchema,
  priorCare: CompletePatientContextRecordSchema,
  currentHealth: CompletePatientContextRecordSchema,
  traumaAfterEffects: CompletePatientContextRecordSchema,
  moodAffect: CompletePatientContextRecordSchema,
  communicationStyle: CompletePatientContextRecordSchema,
  socialInteraction: CompletePatientContextRecordSchema,
  psychosocialPatterns: CompletePatientContextRecordSchema,
  identityAndSelfDescription: CompletePatientContextRecordSchema,
  demeanor: CompletePatientContextRecordSchema,
  functionalImpact: CompletePatientContextRecordSchema,
  disclosureContext: z.object({
    privacy: CompletePatientContextRecordSchema,
    fear: CompletePatientContextRecordSchema,
    trust: CompletePatientContextRecordSchema,
    stigma: CompletePatientContextRecordSchema,
    powerDynamics: CompletePatientContextRecordSchema,
    relationshipContext: CompletePatientContextRecordSchema,
    perceivedSafety: CompletePatientContextRecordSchema,
    responseToSensitiveApproach: CompletePatientContextRecordSchema
  }).strict()
}).strict()

const PatientScenarioProfileCoreSchema = z.object({
  fullName: z.string().trim().min(1).max(120),
  dateOfBirth: z.iso.date(),
  bodyType: z.enum(['average', 'heavy']),
  reasonForVisit: z.string().trim().min(1).max(1_000),
  diagnosis: z.string().trim().min(1).max(1_000).nullable(),
  painHistoryStatus: z.enum(['present', 'absent']),
  painEpisodes: z.array(PainEpisodeSchema).max(MAX_PAIN_EPISODES),
  history: z.array(ProfileHistoryEntrySchema).max(PATIENT_HISTORY_FIELDS.length),
  vitalSigns: PatientVitalSignsSchema,
  physicalExamFindings: PatientPhysicalExamFindingsSchema,
  currentPregnancyStatus: z.enum(['pregnant', 'not_pregnant', 'unknown']),
  currentMenopausalStatus: z.enum(['menopausal', 'not_menopausal', 'unknown']),
  patientBeliefs: z.array(z.string().trim().min(1).max(1_000)).max(30),
  supportedExamFindings: z.array(z.string().trim().min(1).max(1_000)).max(30),
  supportedTestResults: z.array(z.object({
    testName: z.string().trim().min(1).max(200),
    result: z.string().trim().min(1).max(1_000)
  }).strict()).max(30),
}).strict()

const LegacyPatientPersonaSchema = z.object({
    mood: z.string().trim().min(1).max(80),
    maturity: z.string().trim().min(1).max(80),
    verbosity: z.string().trim().min(1).max(80),
    educationLevel: z.string().trim().min(1).max(120),
    willingnessToDisclose: z.string().trim().min(1).max(120)
}).strict()

function refinePatientScenarioProfile(
  profile: z.infer<typeof PatientScenarioProfileCoreSchema>,
  context: z.RefinementCtx
): void {
  const historyFields = profile.history.map((entry) => entry.field)
  if (new Set(historyFields).size !== historyFields.length) {
    context.addIssue({ code: 'custom', path: ['history'], message: 'History fields must be unique' })
  }
  const episodeIds = profile.painEpisodes.map((episode) => episode.episodeId)
  if (new Set(episodeIds).size !== episodeIds.length) {
    context.addIssue({ code: 'custom', message: 'Pain episode IDs must be unique' })
  }
  if ((profile.painHistoryStatus === 'present') !== (profile.painEpisodes.length > 0)) {
    context.addIssue({ code: 'custom', message: 'Pain history status must match whether pain episodes are present' })
  }
}

export const LegacyPatientScenarioProfileSchema = PatientScenarioProfileCoreSchema
  .extend({ persona: LegacyPatientPersonaSchema })
  .strict()
  .superRefine(refinePatientScenarioProfile)

export const CurrentPatientScenarioProfileSchema = PatientScenarioProfileCoreSchema
  .extend({ patientContext: PatientContextSchema })
  .strict()
  .superRefine(refinePatientScenarioProfile)

function refineCompletePatientScenarioProfile(
  profile: z.infer<typeof PatientScenarioProfileCoreSchema> & { patientContext: z.infer<typeof CompletePatientContextSchema> },
  context: z.RefinementCtx
): void {
  refinePatientScenarioProfile(profile, context)
  const fields = profile.history.map((entry) => entry.field)
  for (const field of PATIENT_HISTORY_FIELDS) {
    if (!fields.includes(field)) {
      context.addIssue({ code: 'custom', path: ['history'], message: `Complete patient canon is missing history field ${field}` })
    }
  }
  for (const [index, entry] of profile.history.entries()) {
    if (entry.status === 'unknown') {
      context.addIssue({ code: 'custom', path: ['history', index, 'status'], message: 'Complete patient canon cannot contain unknown history' })
    }
    if ((entry.status === 'known' || entry.status === 'negative') && entry.value === null) {
      context.addIssue({ code: 'custom', path: ['history', index, 'value'], message: 'Known or negative history must have an explicit value' })
    }
    if (entry.status === 'not_applicable' && entry.value !== null) {
      context.addIssue({ code: 'custom', path: ['history', index, 'value'], message: 'Not-applicable history must have a null value' })
    }
  }
  for (const [episodeIndex, episode] of profile.painEpisodes.entries()) {
    for (const [detailIndex, detail] of episode.details.entries()) {
      if (detail.status === 'unknown') {
        context.addIssue({
          code: 'custom', path: ['painEpisodes', episodeIndex, 'details', detailIndex, 'status'],
          message: 'Complete patient canon cannot contain unknown pain details'
        })
      }
    }
  }
}

export const CompletePatientScenarioProfileSchema = PatientScenarioProfileCoreSchema
  .extend({
    currentPregnancyStatus: z.enum(['pregnant', 'not_pregnant']),
    currentMenopausalStatus: z.enum(['menopausal', 'not_menopausal']),
    patientContext: CompletePatientContextSchema
  })
  .strict()
  .superRefine(refineCompletePatientScenarioProfile)

export const PreviousCurrentPatientScenarioProfileSchema = PatientScenarioProfileCoreSchema
  .extend({ patientContext: PatientContextSchemaV9 })
  .strict()
  .superRefine(refinePatientScenarioProfile)

export const PreviousStructuredPatientScenarioProfileSchema = PatientScenarioProfileCoreSchema
  .extend({ patientContext: PatientContextCoreSchema })
  .strict()
  .superRefine(refinePatientScenarioProfile)

export const PatientScenarioProfileSchema = z.union([
  CompletePatientScenarioProfileSchema,
  CurrentPatientScenarioProfileSchema,
  PreviousCurrentPatientScenarioProfileSchema,
  PreviousStructuredPatientScenarioProfileSchema,
  LegacyPatientScenarioProfileSchema
])

export type PatientScenarioProfile = z.infer<typeof PatientScenarioProfileSchema>
export type CurrentPatientScenarioProfile = z.infer<typeof CurrentPatientScenarioProfileSchema>
export type StructuredPatientScenarioProfile =
  | z.infer<typeof CompletePatientScenarioProfileSchema>
  | CurrentPatientScenarioProfile
  | z.infer<typeof PreviousCurrentPatientScenarioProfileSchema>
  | z.infer<typeof PreviousStructuredPatientScenarioProfileSchema>

export function hasCompletePatientContext(profile: PatientScenarioProfile): profile is StructuredPatientScenarioProfile {
  return 'patientContext' in profile
}

export function patientScenarioUsesStructuredPatientContext(promptVersion: string): boolean {
  return promptVersion === PATIENT_SCENARIO_PROMPT_VERSION ||
    promptVersion === PREVIOUS_PATIENT_SCENARIO_PROMPT_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V22_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V21_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V20_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V19_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V18_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V17_VERSION
}

export function patientScenarioUsesCompleteCanon(promptVersion: string): boolean {
  return promptVersion === PATIENT_SCENARIO_PROMPT_VERSION
}

export function patientScenarioUsesPreEncounterProvenance(promptVersion: string): boolean {
  return promptVersion === PATIENT_SCENARIO_PROMPT_VERSION ||
    promptVersion === PREVIOUS_PATIENT_SCENARIO_PROMPT_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V22_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V21_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V20_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V19_VERSION
}

export function patientScenarioOutputSchema(promptVersion: string) {
  if (promptVersion === PATIENT_SCENARIO_PROMPT_VERSION) {
    return CompletePatientScenarioProfileSchema
  }
  if (promptVersion === PATIENT_CONTEXT_PROMPT_V23_VERSION) {
    return CurrentPatientScenarioProfileSchema
  }
  if (promptVersion === PATIENT_CONTEXT_PROMPT_V22_VERSION || promptVersion === PATIENT_CONTEXT_PROMPT_V21_VERSION) {
    return PreviousCurrentPatientScenarioProfileSchema
  }
  if (patientScenarioUsesStructuredPatientContext(promptVersion)) return PreviousStructuredPatientScenarioProfileSchema
  return LegacyPatientScenarioProfileSchema
}

export function parsePatientScenarioProfileForPrompt(promptVersion: string, value: unknown): PatientScenarioProfile {
  return patientScenarioOutputSchema(promptVersion).parse(value) as PatientScenarioProfile
}

const patientProfileCatalogJson = readFileSync(
  new URL('../catalog/patient-profile.json', import.meta.url),
  'utf8'
)

// Bump the prompt or policy version when their corresponding behavior changes.
const PATIENT_CONTEXT_PROMPT_V17_VERSION = 'patient-scenario-prompt-v17'
const PATIENT_CONTEXT_PROMPT_V18_VERSION = 'patient-scenario-prompt-v18'
const PATIENT_CONTEXT_PROMPT_V19_VERSION = 'patient-scenario-prompt-v19'
const PATIENT_CONTEXT_PROMPT_V20_VERSION = 'patient-scenario-prompt-v20'
const PATIENT_CONTEXT_PROMPT_V21_VERSION = 'patient-scenario-prompt-v21'
const PATIENT_CONTEXT_PROMPT_V22_VERSION = 'patient-scenario-prompt-v22'
const PATIENT_CONTEXT_PROMPT_V23_VERSION = 'patient-scenario-prompt-v23'
export const PATIENT_SCENARIO_PROMPT_VERSION = 'patient-scenario-prompt-v24'
export const PREVIOUS_PATIENT_SCENARIO_PROMPT_VERSION = PATIENT_CONTEXT_PROMPT_V23_VERSION
export const SUPPORTED_PATIENT_SCENARIO_PROMPT_VERSIONS = [
  PATIENT_SCENARIO_PROMPT_VERSION,
  PREVIOUS_PATIENT_SCENARIO_PROMPT_VERSION,
  PATIENT_CONTEXT_PROMPT_V22_VERSION,
  PATIENT_CONTEXT_PROMPT_V21_VERSION,
  PATIENT_CONTEXT_PROMPT_V20_VERSION,
  PATIENT_CONTEXT_PROMPT_V19_VERSION,
  PATIENT_CONTEXT_PROMPT_V18_VERSION,
  PATIENT_CONTEXT_PROMPT_V17_VERSION,
  'patient-scenario-prompt-v16',
  'patient-scenario-prompt-v15',
  'patient-scenario-prompt-v14',
  'patient-scenario-prompt-v13'
] as const
export const PATIENT_SCENARIO_MAX_OUTPUT_TOKENS = 8_192
export const PATIENT_SCENARIO_POLICY_VERSION = 'patient-scenario-policy-v3'
export const OLDEST_PATIENT_SCENARIO_SCHEMA_VERSION = 8 as const
export const OLDER_PATIENT_SCENARIO_SCHEMA_VERSION = 9 as const
export const PREVIOUS_PATIENT_SCENARIO_SCHEMA_VERSION = 10 as const
export const PATIENT_SCENARIO_SCHEMA_VERSION = 11 as const
export const PatientScenarioSchemaVersionSchema = z.union([
  z.literal(OLDEST_PATIENT_SCENARIO_SCHEMA_VERSION),
  z.literal(OLDER_PATIENT_SCENARIO_SCHEMA_VERSION),
  z.literal(PREVIOUS_PATIENT_SCENARIO_SCHEMA_VERSION),
  z.literal(PATIENT_SCENARIO_SCHEMA_VERSION)
])
export type PatientScenarioSchemaVersion = z.infer<typeof PatientScenarioSchemaVersionSchema>

export function isSupportedPatientScenarioSchemaVersion(version: number): version is PatientScenarioSchemaVersion {
  return version === OLDEST_PATIENT_SCENARIO_SCHEMA_VERSION ||
    version === OLDER_PATIENT_SCENARIO_SCHEMA_VERSION ||
    version === PREVIOUS_PATIENT_SCENARIO_SCHEMA_VERSION ||
    version === PATIENT_SCENARIO_SCHEMA_VERSION
}

export function patientScenarioProfileSchemaForVersion(schemaVersion: PatientScenarioSchemaVersion) {
  if (schemaVersion === PATIENT_SCENARIO_SCHEMA_VERSION) return CompletePatientScenarioProfileSchema
  if (schemaVersion === PREVIOUS_PATIENT_SCENARIO_SCHEMA_VERSION) return CurrentPatientScenarioProfileSchema
  if (schemaVersion === OLDER_PATIENT_SCENARIO_SCHEMA_VERSION) return PreviousCurrentPatientScenarioProfileSchema
  return z.union([PreviousStructuredPatientScenarioProfileSchema, LegacyPatientScenarioProfileSchema])
}

export function isPatientScenarioSchemaVersionCompatible(promptVersion: string, schemaVersion: number): boolean {
  if (promptVersion === PATIENT_SCENARIO_PROMPT_VERSION) return schemaVersion === PATIENT_SCENARIO_SCHEMA_VERSION
  if (promptVersion === PATIENT_CONTEXT_PROMPT_V23_VERSION) return schemaVersion === PREVIOUS_PATIENT_SCENARIO_SCHEMA_VERSION
  if (promptVersion === PATIENT_CONTEXT_PROMPT_V22_VERSION || promptVersion === PATIENT_CONTEXT_PROMPT_V21_VERSION) {
    return schemaVersion === OLDER_PATIENT_SCENARIO_SCHEMA_VERSION
  }
  return schemaVersion === OLDEST_PATIENT_SCENARIO_SCHEMA_VERSION
}

export function patientScenarioPromptUsesEducatorCatalog(promptVersion: string): boolean {
  return promptVersion === PATIENT_SCENARIO_PROMPT_VERSION ||
    promptVersion === PREVIOUS_PATIENT_SCENARIO_PROMPT_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V22_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V21_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V20_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V19_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V18_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V17_VERSION ||
    promptVersion === 'patient-scenario-prompt-v16' ||
    promptVersion === 'patient-scenario-prompt-v15'
}

/** Stable, domain-separated 1-in-4 scenario mix; it never depends on patient demographics. */
export function scenarioIncludesSexualAbuseHistory(scenarioSeed: string): boolean {
  if (!/^[A-Za-z0-9_-]{43}$/.test(scenarioSeed)) {
    throw new Error('A valid persisted scenario variation seed is required.')
  }
  const bucket = createHash('sha256')
    .update(`gptmd:scenario-mix:sexual-abuse-history:v1:${scenarioSeed}`)
    .digest()[0]!
  return bucket % 4 === 0
}

export function matchesSexualAbuseHistoryScenarioMix(
  profile: PatientScenarioProfile,
  scenarioSeed: string
): boolean {
  const assigned = scenarioIncludesSexualAbuseHistory(scenarioSeed)
  const historyEntries = profile.history.filter((entry) => entry.field === 'sexualAbuseHistory')
  if (historyEntries.length !== 1) return false
  const history = historyEntries[0]
  return assigned
    ? history?.status === 'known' && typeof history.value === 'string' && history.value.trim().length > 0
    : history?.status === 'negative' && typeof history.value === 'string' && history.value.trim().length > 0
}

export interface PatientScenarioVersionPins {
  promptVersion: string
  modelVersion: string
  schemaVersion: PatientScenarioSchemaVersion
  policyVersion: string
}

const setupInstructions = [
  'Create one fictional OB-GYN training patient as a complete private scenario profile.',
  'Use the supplied structured schema and the complete canonical patient-profile parameter catalog in the developer context. Treat the catalog as the authoritative inventory of PP fields and setup parameters. Include only history fields relevant to this case; do not fill every available field.',
  'For each included history entry, use known for a patient-reported or established detail, negative for an explicit negative, unknown when relevant but not known, and not_applicable only when the field does not apply. Unknown and not_applicable values must be null. For numeric obstetric counts, negative means a value of 0; use known for a positive count. Do not turn missing information into a negative.',
  'Represent pain only with painHistoryStatus and painEpisodes, never as flat history entries. Include no more than two distinct pain episodes across all causes. Give each a stable ID (pain-1 or pain-2), a short patient-voice description, current/intermittent/past status, and exactly one known/negative/unknown/not_applicable entry for each PQRST field. Keep each episode’s location, onset, quality, severity, pattern, duration, and provoking/relieving factors independent. Do not merge episodes or infer their cause. painHistoryStatus is present exactly when one or two episodes are supplied; otherwise it is absent.',
  'When case-relevant associated symptoms or negatives are not already represented by a dedicated field, include miscellaneousDetailsNos as unknown so the patient can answer on demand across separate questions. The first catchall answer does not close the field; preserve accepted detail strings and permit later asked details to be appended. Do not seed blanket negatives or expose these details in reasonForVisit.',
  'Use currentMenopausalStatus for the scenario’s present-state truth. Keep the separate menopauseStatus history entry for the applicable patient-reported/history detail; do not use it as a substitute for currentMenopausalStatus.',
  'Make the current reason, history, diagnosis if any, patient beliefs, examination findings, and test results internally consistent. Invent no unsupported test result.',
  'For obstetric counts, gravidity (G) is the total confirmed pregnancy count, including a current pregnancy: nulligravida is 0, primigravida is 1, and multigravida is 2 or more, regardless of outcome. In this PP, parity (P) is the patient-reported number of completed prior pregnancies reaching 20 weeks or later, regardless of outcome or fetal count; count a multiple pregnancy once and exclude a current pregnancy. Do not infer parity from live births, stillbirths, gravidity, or living-child counts. For example, if exactly two of three pregnancies reached 20 weeks, G3P2; if a fourth pregnancy is current, G4P2. numberPregnanciesWithLiveBirth counts pregnancies resulting in one or more live-born infants, while numberLiveBirths counts the infants; a multiple pregnancy counts once in the former and once per live-born infant in the latter. numberChildren is the current living-child count and must not be inferred from births. Include obstetricalHistory complications only when supported by the scenario and patient report.',
  'Populate vitalSigns with internally consistent fictional chart findings: pulse, blood pressure, respiratory rate, and each temperature site measured in this case. Choose each displayed vital in the context of this patient’s age, pregnancy status, current presentation, relevant history, acuity, and established diagnosis when one exists. Make the pulse, blood pressure, respiratory rate, temperature, and physicalExamFindings coherent with one another and the overall clinical picture. A chronic or non-acute condition does not by itself require abnormal vitals; use findings appropriate to the case severity, and give any significant abnormality or apparent contradiction a clear scenario-based reason. Do not force abnormalities to signal the diagnosis or use one generic set for every case. Set currentPulse to 0 only when pulseQuality is absent_radial_and_carotid; use a positive measured rate otherwise. Leave unmeasured temperature sites null; never derive one site from another. Use bpOrthostaticSupine only when a supine measurement is part of the scenario. Populate physicalExamFindings separately: lung auscultation (normal or abnormal sounds; basilar or diffuse rales; rhonchi severity and cough response; accessory muscle use; posture tolerance), separate skin/lips/sclera color observations, and skinBlanche capillary refill time in seconds from 0 to 3 (lower is faster/better, higher is slower/worse). Keep exam findings out of learner setup; they require a completed patient-exam workflow.',
  'Include a concise, patient-voiced primary concern as the patientConcern history field when one is relevant to the case. Keep it distinct from the clinician-only diagnosis and disclose it only when asked about worries or concerns.',
  'Use dateOfBirth in YYYY-MM-DD format. A 16-year-old must not have currentMenopausalStatus menopausal. A 75-year-old must not currently be pregnant; a coherent history of past pregnancies is allowed.',
  'Keep diagnosis private in this profile. The later learner-facing profile is a separate projection.',
  'Keep patient-specific communication and psychosocial context stable for the session; never assign those patterns from demographic labels.',
  'Use the supplied scenario variation seed to make consistent choices among compatible scenario details. This seed is a stable variation hint, not a guarantee of identical generated text.'
].join(' ')

export type PatientScenarioPrompt = {
  instructions: string
  references: string[]
  userMessage: string
}

export function buildPatientScenarioPrompt(promptVersion: string, scenarioSeed: string): PatientScenarioPrompt {
  const usesEducatorCatalog = patientScenarioPromptUsesEducatorCatalog(promptVersion)
  const usesStructuredPatientContext = patientScenarioUsesStructuredPatientContext(promptVersion)
  const usesCompleteCanon = patientScenarioUsesCompleteCanon(promptVersion)
  const includesSexualAbuseHistory = usesStructuredPatientContext &&
    scenarioIncludesSexualAbuseHistory(scenarioSeed)
  const codependencyScenarioInstruction = promptVersion === PATIENT_SCENARIO_PROMPT_VERSION
    ? 'In this project, codependency is a pathological psychosocial pattern, not a demographic or diagnostic label. Use it only when the scenario establishes both a focus on others’ needs or behaviors and resulting suffering or functional dysfunction; record the concrete impact in psychosocialPatterns and its interview relevance. If this pattern is absent or does not apply, record that explicitly; never leave the complete profile unknown. A relationship or caregiving role alone is not evidence.'
    : 'Codependency may be assigned only when this scenario supports suffering or dysfunction resulting from focusing on others’ needs and behaviors; do not infer it from relationships or caregiving.'
  const completeCanonSetupInstructions = usesCompleteCanon
    ? setupInstructions
      .replace('Include only history fields relevant to this case; do not fill every available field.', 'Include every field in the canonical patient-profile catalog exactly once, whether it is pertinent to this visit or not.')
      .replace('unknown when relevant but not known', 'not_applicable only when the dimension truly does not apply; do not use unknown')
      .replace('known/negative/unknown/not_applicable entry for each PQRST field', 'known/negative/not_applicable entry for each PQRST field; do not use unknown')
      .replace('include miscellaneousDetailsNos as unknown so the patient can answer on demand across separate questions.', 'fully author miscellaneousDetailsNos with the patient-specific associated symptoms and explicit negatives needed for answers across separate questions; do not leave it unknown.')
    : setupInstructions
  const versionedSetupInstructions = usesCompleteCanon
    ? `${completeCanonSetupInstructions} Every history field and every patientContext record must be fully authored. Unknown is forbidden throughout the internal profile; use an explicit positive, explicit negative, or true not_applicable value. Include individualized accounts of self-described identity, baseline demeanor, functional impact, social and relational context, development and life experience, culture/language, education and health literacy, mood/affect, communication, social engagement, current health, trauma effects, psychosocial patterns, and situational disclosure. Keep identity and culture distinct, demeanor distinct from emotional affect, and functional effects distinct from diagnosis. Do not infer from demographic labels; create individualized fictional facts directly. Keep all facts stable for the session. The learner-facing response remains a separate elicitation-based projection.`
    : completeCanonSetupInstructions
  const instructions = usesEducatorCatalog
    ? `${versionedSetupInstructions} Use the approved OBGYN educator-input reference as the primary factual reference for catalog-covered conditions and as augmentation for the complete fictional simulation. A server-selected primary case focus is included with modeled overall encounter-relevance values; use that focus for this scenario. The weights are normalized only to select one simulation focus and are not population incidence, prevalence, individual risk, or diagnostic certainty. Create an original patient with a newly varied history, identity, presentation, and persona on every session; do not copy catalog prose or treat a condition entry as a patient template. For routine-care service focuses, generate a coherent preventive, screening, contraception, preconception, prenatal, or postpartum visit rather than inventing a disease diagnosis. Use source-supported facts for symptoms, causes, diagnostic approach, and treatment context. Diagnostic examples are illustrative educational mock-report language, not order recommendations, universal thresholds, or patient-specific advice. Include supported test results only when internally consistent; do not invent unsupported results. The catalog is educator input, not a clinical guideline or answer key.`
    : versionedSetupInstructions
  const scenarioMixInstructions = promptVersion === PATIENT_SCENARIO_PROMPT_VERSION ||
    promptVersion === PREVIOUS_PATIENT_SCENARIO_PROMPT_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V22_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V21_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V20_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V19_VERSION ||
    promptVersion === PATIENT_CONTEXT_PROMPT_V18_VERSION
    ? ` Model the patient as a whole person in this specific situation and populate every patientContext field. Use known only when a patient-specific fact authored in this scenario supports the detail; record its basis as patient_reported, observed, or established_scenario_fact and state why it matters to interviewing. Use patient_reported for facts attributed to the patient's own stated or documented history. Use observed only for behavior directly witnessed in a specific prior or current encounter; never label a predicted or hypothetical response as observed. Use established_scenario_fact for authored canon and anticipated response patterns that have not yet been elicited. ${usesCompleteCanon ? 'Fully author every context dimension; unknown is forbidden. Use known with individualized detail, basis, and relevance, or use not_applicable only when the dimension truly does not apply.' : 'Use unknown when relevant context is not established; use not_applicable only when the dimension does not apply.'} ${usesCompleteCanon ? 'Not-applicable entries have null detail, basis, and interviewRelevance.' : 'Unknown and not_applicable entries have null detail, basis, and interviewRelevance.'} Do not convert missing information into a trait.

Develop self-described identity, baseline demeanor, functional impact, developmental/life experience, education history, health literacy, cultural/religious/language context, relationships/family, social resources, prior care, mood/affect, communication style, social-interaction preference, and psychosocial patterns independently. Demeanor describes the individual's usual outward manner; mood/affect describes their emotional state. Functional impact describes supported effects on daily activities and is not itself a diagnosis. Do not infer maturity, life experience, education, IQ, common sense, health literacy, family structure, sexual history, culture, vernacular, mood, demeanor, introversion/extroversion, openness, candor, or disclosure style from age, identity, body type, or another demographic label. Education history is not a proxy for IQ, common sense, or health literacy. Omit the legacy persona object entirely; represent patient-specific context only in patientContext. ${codependencyScenarioInstruction}

Model privacy, fear, trust, stigma, power dynamics, relationship context, perceived safety, and response to a sensitive approach separately in patientContext.disclosureContext. Each known detail must be specific to this patient and situation; do not create a single fixed willingness-to-disclose trait. Cultural details must be specific to this scenario. A patient’s culture, identity, age, body, family structure, or vernacular must never be used as a shortcut for beliefs or interview behavior. Consider these details when supported because they may shape how a clinician can elicit the same relevant history; keep the patient’s actual facts and disclosure boundaries stable.

Apply this server-selected, seed-pinned scenario mix exactly: sexualAbuseHistory is ${includesSexualAbuseHistory ? 'assigned present' : 'assigned absent'}. Include the sexualAbuseHistory history field as known with a concise patient-reported history when assigned present; otherwise set it to an explicit negative. This is a fictional scenario mix, not an individual risk inference or a population-prevalence claim, and the assignment must not depend on age, identity, culture, or other demographics. For assigned-present scenarios, author whether any current or past after-effects are ${usesCompleteCanon ? 'present or absent' : 'present, absent, or unknown'}; effects vary by individual and may be absent. Do not impose PTSD, impairment, fear of gynecologic care, or difficulty providing pertinent history. Record only case-relevant, patient-specific effects and keep disclosure consent-aware and limited to the asked topic. Apply universal awareness of the possibility of trauma in every scenario, including assigned-absent scenarios; do not presume any patient has a trauma history or sequelae.${patientScenarioUsesPreEncounterProvenance(promptVersion)
    ? `

This profile is generated before the learner's encounter begins. No behavior in the current encounter can yet use basis observed. Use observed only if the scenario explicitly describes behavior directly witnessed in a specific prior encounter; identify that prior encounter in the detail. Do not invent an observation or use observed for an anticipated response. For a communication preference, demeanor, or response pattern authored for future turns, use established_scenario_fact unless the scenario specifically records an actual prior patient statement or document; do not make it patient_reported merely by phrasing authored canon as "the patient says."`
    : ''}${promptVersion === PATIENT_SCENARIO_PROMPT_VERSION || promptVersion === PATIENT_CONTEXT_PROMPT_V23_VERSION || promptVersion === PATIENT_CONTEXT_PROMPT_V22_VERSION || promptVersion === PATIENT_CONTEXT_PROMPT_V21_VERSION
      ? `\n\nUse patientContext.currentHealth for current health and case-established functional effects that may matter to this interview, separately from mood/affect and the clinical history. In the complete canon, explicitly describe this patient's current health and any functional effects, including ordinary/no-impact states; do not infer health, energy, attention, or interview capacity from age, identity, or diagnosis alone.\n\nUse patientContext.traumaAfterEffects to record individually authored present or absent after-effects, separately from the seed-assigned sexualAbuseHistory and disclosureContext. A known sexual-abuse history does not establish after-effects, PTSD, impairment, fear, or difficulty giving pertinent history. Do not infer after-effects from demographics or ask the patient to retell trauma details.`
    : ''}${promptVersion === PATIENT_SCENARIO_PROMPT_VERSION || promptVersion === PATIENT_CONTEXT_PROMPT_V23_VERSION || promptVersion === PATIENT_CONTEXT_PROMPT_V22_VERSION || promptVersion === PATIENT_CONTEXT_PROMPT_V21_VERSION || promptVersion === PATIENT_CONTEXT_PROMPT_V20_VERSION
      ? `\n\nUse patientContext.communicationStyle to describe any scenario-supported response tendencies that make this individual distinct: typical answer length or elaboration (verbosity), directness/candor, how readily they add personally meaningful context, and characteristic wording or vernacular when established. These are descriptive tendencies, not fixed openness or willingness scores. Keep actual disclosure behavior responsive to the separate situational facts for privacy, fear, trust, stigma, power, relationship, and perceived safety. Do not use culture, age, identity, education, diagnosis, or demeanor alone to assign a communication tendency. ${usesCompleteCanon ? 'Fully author this record; do not use unknown.' : 'Use unknown when the scenario does not establish one.'}`
    : ''}${promptVersion === PATIENT_SCENARIO_PROMPT_VERSION || promptVersion === PATIENT_CONTEXT_PROMPT_V23_VERSION
      ? `\n\nUse patientContext.socialInteraction as a separate scenario-supported preference for social engagement, such as tending to listen before joining a conversation or readily initiating and sustaining social interaction. Do not assign an introvert/extrovert label or infer social preference from verbosity, directness, candor, or disclosure. ${usesCompleteCanon ? 'Author an individualized preference even when it is ordinary or has little interview impact; use established_scenario_fact unless a real prior patient statement or document is described.' : 'Base a known record on explicit patient-specific scenario facts and state its interview relevance; otherwise leave it unknown.'} Do not infer it from age, identity, culture, education, diagnosis, or demeanor.`
      : ''}${usesCompleteCanon
      ? `\n\nUse patientContext.identityAndSelfDescription for the patient's own identity terms, name/pronoun preferences, and self-description when established; explicitly describe the patient's ordinary self-description when there is no distinct identity-related circumstance to disclose. Never infer these facts from name, age, appearance, anatomy, partner, or cultural group. Keep this separate from culturalReligiousLanguage and sexualActivityCurrent. Use patientContext.demeanor for the patient's baseline outward manner, separately from moodAffect and from behavior not yet observed; use established_scenario_fact for authored future-session manner unless a specific prior observation is described. Use patientContext.functionalImpact for individually established effects or explicit absence of impairment in daily functioning; keep it separate from currentHealth, moodAffect, diagnosis, and psychosocialPatterns. Do not infer impairment from a diagnosis, identity, age, or role.`
      : ''}`
    : promptVersion === PATIENT_CONTEXT_PROMPT_V17_VERSION
      ? ` Model the patient as a whole person in this specific situation and populate every patientContext field. Use known only when a patient-specific fact authored in this scenario supports the detail; record its basis as patient_reported, observed, or established_scenario_fact and state why it matters to interviewing. Use unknown when relevant context is not established; use not_applicable only when the dimension does not apply. Unknown and not_applicable entries have null detail, basis, and interviewRelevance. Do not convert missing information into a trait.

Develop developmental/life experience, education history, health literacy, cultural/religious/language context, relationships/family, social resources, prior care, mood/affect, communication style, and psychosocial patterns independently. Do not infer maturity, life experience, education, IQ, common sense, health literacy, family structure, sexual history, culture, vernacular, mood, introversion/extroversion, openness, candor, or disclosure style from age, identity, body type, or another demographic label. Education history is not a proxy for IQ, common sense, or health literacy. Omit the legacy persona object entirely; represent patient-specific context only in patientContext. ${codependencyScenarioInstruction}

Model privacy, fear, trust, stigma, power dynamics, relationship context, perceived safety, and response to a sensitive approach separately in patientContext.disclosureContext. Each known detail must be specific to this patient and situation; do not create a single fixed willingness-to-disclose trait. Cultural details must be specific to this scenario. A patient’s culture, identity, age, body, family structure, or vernacular must never be used as a shortcut for beliefs or interview behavior. Consider these details when supported because they may shape how a clinician can elicit the same relevant history; keep the patient’s actual facts and disclosure boundaries stable.

Apply this server-selected, seed-pinned scenario mix exactly: sexualAbuseHistory is ${includesSexualAbuseHistory ? 'assigned present' : 'assigned absent'}. Include the sexualAbuseHistory history field as known with a concise patient-reported history when assigned present; otherwise set it to an explicit negative. This is a fictional scenario mix, not an individual risk inference or a population-prevalence claim, and the assignment must not depend on age, identity, culture, or other demographics. For assigned-present scenarios, author whether any current or past after-effects are present, absent, or unknown; effects vary by individual and may be absent. Do not impose PTSD, impairment, fear of gynecologic care, or difficulty providing pertinent history. Record only case-relevant, patient-specific effects and keep disclosure consent-aware and limited to the asked topic. Apply universal awareness of the possibility of trauma in every scenario, including assigned-absent scenarios; do not presume any patient has a trauma history or sequelae.`
    : ''
  const versionedInstructions = `${instructions}${scenarioMixInstructions}`
  const references = [
    `Complete canonical patient-profile parameter catalog (intact JSON):\n${patientProfileCatalogJson}`,
    ...(usesEducatorCatalog ? [
      `Approved OBGYN educator-input reference (compact source-attributed JSON):\n${EDUCATOR_CATALOG_PROMPT_JSON}`,
      `Seed-selected primary case focus and its diagnostic reference (JSON):\n${educatorScenarioRecordPromptJson(scenarioSeed)}`
    ] : [])
  ]
  return {
    instructions: versionedInstructions,
    references,
    userMessage: `Generate one coherent fictional patient scenario profile for an OB-GYN history-taking simulation. Stable scenario variation seed: ${scenarioSeed}`
  }
}

export interface GeneratedPatientScenario {
  conversationId: string | null
  provider: 'openai' | 'anthropic'
  responseId: string
  profile: PatientScenarioProfile
  presentationSettings?: PatientVariantPresentationSettings
  usage: ProviderUsageSample | null
  addonTokensUsed?: boolean
  abandonedConversationIds: string[]
  sourceContext?: ReturnType<typeof educatorCatalogScenarioSource>
}

export class PatientScenarioValidationError extends Error {
  readonly conversationIds: string[]
  readonly attemptCount: number

  constructor(conversationIds: string[], attemptCount = 2) {
    super('The generated patient scenario did not pass validation.')
    this.name = 'PatientScenarioValidationError'
    this.conversationIds = conversationIds
    this.attemptCount = attemptCount
  }
}

export class PatientScenarioProviderError extends Error {
  readonly conversationIds: string[]
  readonly attemptCount: number
  readonly availabilityFailure: boolean
  readonly providerFailure: {
    name: string
    status: number | null
    code: string | null
    type: string | null
    stage: 'conversation_create' | 'input_token_count' | 'token_reservation' | 'response_stream'
  } | null

  constructor(
    conversationIds: string[],
    availabilityFailure = false,
    providerError?: unknown,
    providerStage: 'conversation_create' | 'input_token_count' | 'token_reservation' | 'response_stream' = 'conversation_create',
    attemptCount = 1
  ) {
    super('The patient scenario could not be generated by the provider.')
    this.name = 'PatientScenarioProviderError'
    this.conversationIds = conversationIds
    this.attemptCount = attemptCount
    this.availabilityFailure = availabilityFailure
    const record = providerError && typeof providerError === 'object' ? providerError : null
    const safeIdentifier = (value: unknown): string | null =>
      typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value) ? value : null
    this.providerFailure = record
      ? {
          name: safeIdentifier('name' in record ? record.name : null) ?? 'OtherError',
          status: 'status' in record && Number.isInteger(record.status) &&
            Number(record.status) >= 100 && Number(record.status) <= 599
            ? Number(record.status)
            : null,
          code: safeIdentifier('code' in record ? record.code : null),
          type: safeIdentifier('type' in record ? record.type : null),
          stage: providerStage
        }
      : null
  }
}

/** Remove setup items, including the hidden answer key, before this Conversation enters the turn lane. */
export async function clearPatientSetupConversation(client: OpenAI, conversationId: string): Promise<void> {
  const itemIds: string[] = []
  for await (const item of client.conversations.items.list(conversationId, { limit: 100, order: 'asc' })) {
    if (!item.id) throw new Error('Conversation setup item has no deletable ID')
    itemIds.push(item.id)
  }
  for (const itemId of itemIds.reverse()) {
    await client.conversations.items.delete(itemId, { conversation_id: conversationId })
  }

  for await (const remaining of client.conversations.items.list(conversationId, { limit: 1, order: 'asc' })) {
    throw new Error(`Conversation setup item ${remaining.id ?? 'with no ID'} remains in the patient turn context`)
  }
}

/** Remove setup content and then delete a Conversation that will not be used by a session. */
export async function deletePatientSetupConversation(client: OpenAI, conversationId: string): Promise<void> {
  await clearPatientSetupConversation(client, conversationId)
  let result: Awaited<ReturnType<typeof client.conversations.delete>>
  try {
    result = await client.conversations.delete(conversationId)
  } catch (error) {
    if (error instanceof OpenAI.APIError && error.status === 404) return
    throw error
  }
  if (!result.deleted) throw new Error('Abandoned patient setup Conversation was not deleted')
}

function ageOnDate(dateOfBirth: string, asOf: Date): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirth)
  if (!match) return null

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const dob = new Date(Date.UTC(year, month - 1, day))
  if (
    dob.getUTCFullYear() !== year ||
    dob.getUTCMonth() !== month - 1 ||
    dob.getUTCDate() !== day
  ) return null

  let age = asOf.getUTCFullYear() - year
  const birthdayHasPassed =
    asOf.getUTCMonth() + 1 > month ||
    (asOf.getUTCMonth() + 1 === month && asOf.getUTCDate() >= day)
  if (!birthdayHasPassed) age -= 1
  return age
}

const MONTH_NUMBERS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
  dec: 12, december: 12
}

/** Return a validated ISO date, null for an invalid recognized date, or undefined for unsupported prose. */
function parseHistoryCalendarDate(value: string): string | null | undefined {
  let year: number
  let month: number
  let day: number
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parts = value.split('-').map(Number)
    year = parts[0]!
    month = parts[1]!
    day = parts[2]!
  } else {
    const monthFirst = value.match(/^([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i)
    const dayFirst = value.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+),?\s+(\d{4})$/i)
    const match = monthFirst ?? dayFirst
    if (!match) return undefined
    const monthName = (monthFirst ? match[1] : match[2])!.toLowerCase()
    const monthValue = MONTH_NUMBERS[monthName]
    if (monthValue === undefined) return undefined
    month = monthValue
    day = Number(monthFirst ? match[2] : match[1])
    year = Number(match[3])
  }

  const date = new Date(Date.UTC(year, month - 1, day))
  if (
    !Number.isFinite(date.getTime()) || date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day
  ) return null
  return date.toISOString().slice(0, 10)
}

/** Parse a yearless calendar date as its most recent occurrence at or before the encounter date. */
function parseYearlessHistoryDate(value: string, asOf: Date): string | null | undefined {
  const lastMonthDay = value.match(/^(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+of\s+last\s+month$/i)
  if (lastMonthDay) {
    const monthIndex = asOf.getUTCFullYear() * 12 + asOf.getUTCMonth() - 1
    const year = Math.floor(monthIndex / 12)
    const month = ((monthIndex % 12) + 12) % 12 + 1
    const day = Number(lastMonthDay[1])
    const parsed = new Date(Date.UTC(year, month - 1, day))
    if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
      return null
    }
    return parsed.toISOString().slice(0, 10)
  }

  const monthFirst = value.match(/^([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?$/i)
  const dayFirst = value.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)$/i)
  const match = monthFirst ?? dayFirst
  if (!match) return undefined

  const monthName = (monthFirst ? match[1] : match[2])!.toLowerCase()
  const month = MONTH_NUMBERS[monthName]
  const day = Number(monthFirst ? match[2] : match[1])
  if (month === undefined) return undefined

  const asOfDate = asOf.toISOString().slice(0, 10)
  for (let year = asOf.getUTCFullYear(); year >= asOf.getUTCFullYear() - 400; year -= 1) {
    const parsed = new Date(Date.UTC(year, month - 1, day))
    if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
      continue
    }
    const normalizedDate = parsed.toISOString().slice(0, 10)
    if (normalizedDate <= asOfDate) return normalizedDate
  }
  return null
}

const RELATIVE_DATE_NUMBERS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12
}

const RELATIVE_DAY_OFFSETS: Record<string, number> = {
  'the day before yesterday': -2,
  yesterday: -1,
  today: 0,
  tomorrow: 1,
  'the day after tomorrow': 2
}

/** Parse counted relative dates, including approximate qualifiers; leave vague narrative prose uninterpreted. */
function parseRelativeHistoryDate(value: string, asOf: Date): string | null | undefined {
  const dayOffset = RELATIVE_DAY_OFFSETS[value.toLowerCase()]
  if (dayOffset !== undefined) {
    return new Date(Date.UTC(
      asOf.getUTCFullYear(), asOf.getUTCMonth(), asOf.getUTCDate() + dayOffset
    )).toISOString().slice(0, 10)
  }

  const match = value.match(/^(?:about|around|approximately)?\s*(?:(?<agoCount>\d{1,5}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?<agoUnit>day|week|month|year)s?\s+ago|in\s+(?<futureCount>\d{1,5}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?<futureUnit>day|week|month|year)s?|(?<fromNowCount>\d{1,5}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?<fromNowUnit>day|week|month|year)s?\s+from\s+now)$/i)
  if (!match?.groups) return undefined

  const countToken = (match.groups.agoCount ?? match.groups.futureCount ?? match.groups.fromNowCount)?.toLowerCase()
  const unit = (match.groups.agoUnit ?? match.groups.futureUnit ?? match.groups.fromNowUnit)?.toLowerCase()
  if (!countToken || !unit) return null
  const count = /^\d+$/.test(countToken) ? Number(countToken) : RELATIVE_DATE_NUMBERS[countToken]
  if (!count || !Number.isSafeInteger(count)) return null

  const limit = unit === 'day' ? 43_830
    : unit === 'week' ? 6_261
      : unit === 'month' ? 1_440 : 120
  if (count > limit) return null

  const direction = match.groups.agoCount ? -1 : 1
  const year = asOf.getUTCFullYear()
  const month = asOf.getUTCMonth()
  const day = asOf.getUTCDate()
  let relativeDate: Date
  if (unit === 'day' || unit === 'week') {
    const dayOffset = count * (unit === 'week' ? 7 : 1) * direction
    relativeDate = new Date(Date.UTC(year, month, day + dayOffset))
  } else {
    const monthOffset = count * (unit === 'year' ? 12 : 1) * direction
    const monthIndex = year * 12 + month + monthOffset
    const targetYear = Math.floor(monthIndex / 12)
    const targetMonth = ((monthIndex % 12) + 12) % 12
    const finalDayOfMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate()
    relativeDate = new Date(Date.UTC(targetYear, targetMonth, Math.min(day, finalDayOfMonth)))
  }

  if (!Number.isFinite(relativeDate.getTime())) return null
  return relativeDate.toISOString().slice(0, 10)
}

/** Validate chronology for exact ISO, unambiguous English month-name, and explicit relative dates. */
export function isHistoryDatePlausible(dateOfBirth: string, value: unknown, asOf: Date): boolean {
  if (typeof value !== 'string') return true
  if (!Number.isFinite(asOf.getTime())) return false
  const text = value.trim()
  const calendarDate = parseHistoryCalendarDate(text)
  const yearlessDate = calendarDate === undefined ? parseYearlessHistoryDate(text, asOf) : undefined
  const normalizedDate = calendarDate !== undefined
    ? calendarDate
    : yearlessDate !== undefined
      ? yearlessDate
      : parseRelativeHistoryDate(text, asOf)
  if (normalizedDate === undefined) return true
  if (normalizedDate === null) return false
  const asOfDate = asOf.toISOString().slice(0, 10)
  return normalizedDate >= dateOfBirth && normalizedDate <= asOfDate
}

function hasValidHistory(profile: PatientScenarioProfile): boolean {
  const seen = new Set<string>()
  const countFields = new Set<string>(OBSTETRIC_COUNT_FIELDS)
  for (const entry of profile.history) {
    if (seen.has(entry.field)) return false
    seen.add(entry.field)

    const hasValue = entry.value !== null && entry.value !== ''
    if ((entry.status === 'known' || entry.status === 'negative') !== hasValue) {
      return false
    }
    if (countFields.has(entry.field)) {
      if (entry.value !== null && (
        (entry.status !== 'known' && entry.status !== 'negative') ||
        typeof entry.value !== 'number' ||
        !Number.isSafeInteger(entry.value) ||
        entry.value < 0 ||
        entry.value > 99
      )) return false
      if (entry.status === 'negative' && entry.value !== null && entry.value !== 0) return false
    } else if (
      entry.value !== null &&
      typeof entry.value !== 'string' &&
      !Array.isArray(entry.value)
    ) {
      return false
    }
    if (Array.isArray(entry.value) && entry.value.length === 0) return false
  }
  return true
}

/** Check reported pregnancy outcomes against gravida, accounting for an active pregnancy. */
export function isObstetricHistoryConsistent(
  counts: Partial<Record<ObstetricCountField, number>>,
  currentPregnancyStatus: PatientScenarioProfile['currentPregnancyStatus']
): boolean {
  if (Object.values(counts).some((value) => !Number.isSafeInteger(value) || value < 0)) return false

  const liveBirthPregnancies = counts.numberPregnanciesWithLiveBirth
  const liveBornInfants = counts.numberLiveBirths
  if (liveBirthPregnancies !== undefined && liveBornInfants !== undefined &&
      liveBornInfants < liveBirthPregnancies) return false

  const pregnancies = counts.numberPregnancies
  if (pregnancies === undefined) return true
  if (currentPregnancyStatus === 'pregnant' && pregnancies < 1) return false
  const completedPregnancies = currentPregnancyStatus === 'pregnant' ? pregnancies - 1 : pregnancies
  if (counts.numberPriorPregnanciesReaching20Weeks !== undefined &&
      counts.numberPriorPregnanciesReaching20Weeks > completedPregnancies) return false

  const knownOutcomes = COMPLETED_PREGNANCY_OUTCOME_FIELDS
    .map((field) => counts[field])
    .filter((value): value is number => value !== undefined)
  const outcomeTotal = knownOutcomes.reduce((total, value) => total + value, 0)
  const expectedOutcomes = completedPregnancies
  if (outcomeTotal > expectedOutcomes) return false

  const everyOutcomeKnown = COMPLETED_PREGNANCY_OUTCOME_FIELDS.every((field) => counts[field] !== undefined)
  if (everyOutcomeKnown && currentPregnancyStatus !== 'unknown') {
    return outcomeTotal === expectedOutcomes
  }
  return true
}

export function isPatientScenarioConsistent(profile: PatientScenarioProfile, asOf: Date): boolean {
  if (!Number.isFinite(asOf.getTime())) return false
  const age = ageOnDate(profile.dateOfBirth, asOf)
  if (age === null || age < 0 || age > 120 || !hasValidHistory(profile)) return false
  for (const field of ['lastMenstrualPeriod'] as const) {
    const datedHistory = profile.history.find((entry) => entry.field === field)
    if (datedHistory && !isHistoryDatePlausible(profile.dateOfBirth, datedHistory.value, asOf)) return false
  }
  for (const episode of profile.painEpisodes) {
    const onset = episode.details.find((detail) => detail.field === 'timePainOnset')
    if (onset && !isHistoryDatePlausible(profile.dateOfBirth, onset.value, asOf)) return false
  }
  if (age === 16 && profile.currentMenopausalStatus === 'menopausal') return false
  if (age === 75 && profile.currentPregnancyStatus === 'pregnant') return false
  if (
    profile.currentPregnancyStatus === 'pregnant' &&
    profile.currentMenopausalStatus === 'menopausal'
  ) return false
  const counts: Partial<Record<ObstetricCountField, number>> = {}
  for (const entry of profile.history) {
    if (OBSTETRIC_COUNT_FIELDS.includes(entry.field as ObstetricCountField) && typeof entry.value === 'number') {
      counts[entry.field as ObstetricCountField] = entry.value
    }
  }
  return isObstetricHistoryConsistent(counts, profile.currentPregnancyStatus)
}

function validationFailure(response: OpenAI.Responses.Response): boolean {
  return response.status !== 'completed' || response.output_text.trim().length === 0
}

export async function generatePatientScenario(
  client: OpenAI,
  model: string,
  options: {
    asOf?: Date
    maxAttempts?: number
    promptVersion?: string
    policyVersion?: string
    scenarioSeed: string
    recordTiming?: ResponsesTimingRecorder
    recordProviderUsage?: (usage: ProviderUsageSample) => Promise<void>
    reserveProviderTokens?: (inputTokens: number, outputTokenCap: number) => Promise<ProviderTokenReservation>
    recordAbandonedConversationIds?: (conversationIds: string[]) => Promise<void>
  }
): Promise<GeneratedPatientScenario> {
  const promptVersion = options.promptVersion ?? PATIENT_SCENARIO_PROMPT_VERSION
  const policyVersion = options.policyVersion ?? PATIENT_SCENARIO_POLICY_VERSION
  if (
    !SUPPORTED_PATIENT_SCENARIO_PROMPT_VERSIONS.includes(promptVersion as typeof SUPPORTED_PATIENT_SCENARIO_PROMPT_VERSIONS[number]) ||
    policyVersion !== PATIENT_SCENARIO_POLICY_VERSION
  ) throw new Error('The pinned patient scenario prompt or policy version is unavailable.')
  const usesEducatorCatalog = patientScenarioPromptUsesEducatorCatalog(promptVersion)
  const prompt = buildPatientScenarioPrompt(promptVersion, options.scenarioSeed)

  const asOf = options.asOf ?? new Date()
  if (!/^[A-Za-z0-9_-]{43}$/.test(options.scenarioSeed)) {
    throw new Error('A valid persisted scenario variation seed is required.')
  }
  const requestedAttempts = options.maxAttempts ?? 2
  const maxAttempts = Number.isFinite(requestedAttempts)
    ? Math.min(Math.max(Math.trunc(requestedAttempts), 1), 2)
    : 2
  const abandonedConversationIds: string[] = []
  let addonTokensUsed = false
  const rememberAbandonedConversation = async (conversationId: string): Promise<void> => {
    if (abandonedConversationIds.includes(conversationId)) return
    abandonedConversationIds.push(conversationId)
    await options.recordAbandonedConversationIds?.([conversationId])
  }
  const discardConversation = async (conversationId: string): Promise<boolean> => {
    try {
      await deletePatientSetupConversation(client, conversationId)
      return true
    } catch {
      await rememberAbandonedConversation(conversationId)
      return false
    }
  }

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let conversation: Awaited<ReturnType<typeof client.conversations.create>>
    try {
      conversation = await client.conversations.create({}, { maxRetries: 0 })
    } catch (error) {
      throw new PatientScenarioProviderError(
        [...abandonedConversationIds], isOpenAiAvailabilityError(error), error,
        'conversation_create', attempt + 1
      )
    }
    let response: OpenAI.Responses.Response
    let durationMs: number
    let tokenReservation: ProviderTokenReservation | undefined
    let providerStage: 'input_token_count' | 'token_reservation' | 'response_stream' = 'input_token_count'
    try {
      const startedAt = performance.now()
      let firstTokenReported = false
      const request = {
        model,
        conversation: conversation.id,
        prompt_cache_options: { mode: 'explicit', ttl: '30m' },
        input: [
          {
            role: 'developer',
            content: [
              { type: 'input_text', text: prompt.instructions },
              {
                type: 'input_text',
                text: prompt.references[0]!,
                prompt_cache_breakpoint: { mode: 'explicit' }
              },
              ...(usesEducatorCatalog ? [{
                type: 'input_text' as const,
                text: prompt.references[1]!,
                prompt_cache_breakpoint: { mode: 'explicit' as const }
              }, {
                type: 'input_text' as const,
                text: prompt.references[2]!
              }] : [])
            ]
          },
          {
            role: 'user',
      content: attempt === 0 || !patientScenarioUsesStructuredPatientContext(promptVersion)
        ? prompt.userMessage
        : `${prompt.userMessage}\n\nCorrection for this retry: include the complete patientContext object with every required field and a valid ${patientScenarioUsesCompleteCanon(promptVersion) ? 'known or not_applicable state; include every canonical history field exactly once and use no unknown status anywhere in the profile' : 'known, unknown, or not_applicable state'}; omit the legacy persona object. Follow the server-selected sexualAbuseHistory assignment exactly. Keep after-effects patient-specific and do not infer symptoms or impairment.${patientScenarioUsesPreEncounterProvenance(promptVersion)
          ? ' The profile is generated before the learner encounter: no current-encounter behavior can be observed yet. Use observed only when an explicitly described prior encounter directly witnessed the behavior. Do not use patient_reported for authored canon by phrasing it as "the patient says"; use established_scenario_fact for preferences and response patterns not elicited in an actual patient statement or documented history.'
          : ''}${promptVersion === PATIENT_SCENARIO_PROMPT_VERSION
          ? ' Include the separate socialInteraction record; author this individual’s social-engagement preference, including ordinary preferences, without inferring it from verbosity, candor, demographics, or disclosure behavior. Do not use unknown.'
          : ''}${promptVersion === PATIENT_SCENARIO_PROMPT_VERSION || promptVersion === PATIENT_CONTEXT_PROMPT_V22_VERSION || promptVersion === PATIENT_CONTEXT_PROMPT_V21_VERSION
          ? ' Describe scenario-supported verbosity, directness/candor, personal elaboration, and characteristic wording within communicationStyle when established; keep it descriptive and separate from situational disclosure.'
          : ''}`
          }
        ],
        text: {
          format: zodTextFormat(patientScenarioOutputSchema(promptVersion), 'patient_scenario_profile')
        },
        max_output_tokens: PATIENT_SCENARIO_MAX_OUTPUT_TOKENS
      } satisfies Parameters<typeof client.responses.stream>[0]
      const inputTokenCount = await countConversationInputTokens(client, {
        model: request.model,
        conversationId: request.conversation,
        input: request.input,
        text: request.text
      })
      if (!Number.isSafeInteger(inputTokenCount.input_tokens) || inputTokenCount.input_tokens < 0) {
        throw new Error('Provider input token count is invalid')
      }
      providerStage = 'token_reservation'
      tokenReservation = await options.reserveProviderTokens?.(
        inputTokenCount.input_tokens, PATIENT_SCENARIO_MAX_OUTPUT_TOKENS
      )
      providerStage = 'response_stream'
      const stream = client.responses.stream(request, { maxRetries: 0 })
      const reportFirstToken = () => {
        if (firstTokenReported) return
        firstTokenReported = true
        reportResponsesTiming(options.recordTiming, 'first_token', startedAt)
      }
      stream.on('response.output_text.delta', reportFirstToken)
      stream.on('response.refusal.delta', reportFirstToken)
      stream.on('response.completed', () => reportResponsesTiming(options.recordTiming, 'completed', startedAt))
      response = await stream.finalResponse()
      durationMs = Math.max(0, Math.round(performance.now() - startedAt))
    } catch (error) {
      if (error instanceof ProviderTokenBudgetExceeded) {
        await discardConversation(conversation.id)
        throw error
      }
      await tokenReservation?.hold().catch(() => undefined)
      await discardConversation(conversation.id)
      throw new PatientScenarioProviderError(
        [...abandonedConversationIds], isOpenAiAvailabilityError(error), error,
        providerStage, attempt + 1
      )
    }

    const usage: ProviderUsageSample | null = response.usage ? (() => {
      const cost = estimateOpenAiResponseCost({
        model: response.model,
        serviceTier: response.service_tier ?? null,
        inputTokens: response.usage.input_tokens,
        cachedInputTokens: response.usage.input_tokens_details?.cached_tokens ?? 0,
        cacheWriteTokens: response.usage.input_tokens_details?.cache_write_tokens ?? 0,
        outputTokens: response.usage.output_tokens
      })
      return {
        provider: 'openai',
        responseId: response.id,
        model: response.model,
        serviceTier: response.service_tier ?? null,
        inputTokens: response.usage.input_tokens,
        cachedInputTokens: response.usage.input_tokens_details?.cached_tokens ?? 0,
        cacheWriteTokens: response.usage.input_tokens_details?.cache_write_tokens ?? 0,
        outputTokens: response.usage.output_tokens,
        totalTokens: response.usage.total_tokens,
        durationMs,
        pricingVersion: cost?.pricingVersion ?? null,
        estimatedCostUsd: cost?.estimatedCostUsd ?? null
      }
    })() : null
    if (usage) addonTokensUsed ||= await tokenReservation?.settle(usage.responseId, usage.totalTokens) ?? false
    else await tokenReservation?.hold()
    if (usage) await options.recordProviderUsage?.(usage)

    let profile: PatientScenarioProfile | null = null
    if (!validationFailure(response)) {
      try {
        const parsed: unknown = JSON.parse(response.output_text)
        const candidate = parsePatientScenarioProfileForPrompt(promptVersion, parsed)
        if (
          isPatientScenarioConsistent(candidate, asOf) &&
          (!patientScenarioUsesStructuredPatientContext(promptVersion) ||
            (hasCompletePatientContext(candidate) &&
              matchesSexualAbuseHistoryScenarioMix(candidate, options.scenarioSeed)))
        ) profile = candidate
      } catch {
        profile = null
      }
    }

    if (profile) {
      try {
        await clearPatientSetupConversation(client, conversation.id)
      } catch {
        await discardConversation(conversation.id)
        continue
      }
      return {
        conversationId: conversation.id,
        provider: 'openai',
        responseId: response.id,
        profile,
        usage,
        addonTokensUsed,
        abandonedConversationIds,
        ...(usesEducatorCatalog ? { sourceContext: educatorCatalogScenarioSource(options.scenarioSeed) } : {})
      }
    }

    await discardConversation(conversation.id)
  }

  throw new PatientScenarioValidationError(abandonedConversationIds, maxAttempts)
}
