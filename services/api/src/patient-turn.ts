import { randomUUID } from 'node:crypto'
import type OpenAI from 'openai'
import type { ProviderTokenReservation } from './provider-token-reservations.ts'
import { zodTextFormat } from 'openai/helpers/zod'
import { z } from 'zod'
import { canonicalJsonStringify } from './canonical-json.ts'
import { reportResponsesTiming, type ResponsesTimingRecorder } from './response-timing.ts'
import { estimateOpenAiResponseCost } from './provider-cost.ts'
import { countConversationInputTokens } from './conversation-input-token-count.ts'
import {
  PATIENT_PROFILE_RESPONSE_GUIDANCE,
  PATIENT_PROFILE_RESPONSE_POLICY
} from './patient-profile-response-guidance.generated.ts'
import { PATIENT_PROFILE_FIELD_SECTIONS } from './patient-profile-sections.generated.ts'
import {
  isObstetricHistoryConsistent,
  isHistoryDatePlausible,
  OBSTETRIC_COUNT_FIELDS,
  PAIN_EPISODE_FIELDS,
  MAX_PAIN_EPISODES,
  MAX_PAIN_HISTORY_REFS,
  PAIN_PROFILE_FIELDS,
  PATIENT_HISTORY_FIELDS,
  type ObstetricCountField,
  type PatientScenarioProfile
} from './patient-profile.ts'
import {
  PatientReportedFactExpansionSchema,
  PatientReportedPainFactSchema,
  PainHistoryCoverageSchema,
  PainDisclosureSchema,
  type HistoryCoverageState,
  type EncounterPhase,
  type PatientReportedFactExpansion,
  type ProviderUsageSample,
  type SessionTurn,
  type SessionTurnVersionPins
} from './session-contracts.ts'

export const PATIENT_TURN_PROMPT_V14_VERSION = 'patient-turn-prompt-v14'
export const PATIENT_TURN_PROMPT_V15_VERSION = 'patient-turn-prompt-v15'
export const PATIENT_TURN_PROMPT_V16_VERSION = 'patient-turn-prompt-v16'
export const PATIENT_TURN_PROMPT_V17_VERSION = 'patient-turn-prompt-v17'
export const PATIENT_TURN_PROMPT_V18_VERSION = 'patient-turn-prompt-v18'
export const PATIENT_TURN_PROMPT_VERSION = 'patient-turn-prompt-v19'
export const PATIENT_TURN_POLICY_VERSION = 'patient-turn-policy-v15'
export const PATIENT_TURN_MAX_OUTPUT_TOKENS = 1_024

const ProposedFactSchema = z.object({
  field: PatientReportedFactExpansionSchema.shape.field,
  value: PatientReportedFactExpansionSchema.shape.value
}).strict()
const ProposedPainFactSchema = z.object({
  painEpisodeId: z.enum(['pain-1', 'pain-2']),
  field: z.enum(PAIN_EPISODE_FIELDS),
  value: PatientReportedPainFactSchema.shape.value
}).strict()

export const PatientTurnModelOutputSchema = z.object({
  patientResponse: z.string().trim().min(1).max(8_000),
  proposedFacts: z.array(ProposedFactSchema).max(30),
  historyCoverage: z.array(PatientReportedFactExpansionSchema.shape.field).max(60),
  disclosedHistoryFields: z.array(PatientReportedFactExpansionSchema.shape.field).max(60),
  painHistoryCoverage: z.array(PainHistoryCoverageSchema).max(MAX_PAIN_HISTORY_REFS).default([]),
  painDisclosures: z.array(PainHistoryCoverageSchema).max(MAX_PAIN_HISTORY_REFS).default([]),
  proposedPainFacts: z.array(ProposedPainFactSchema).max(14).default([])
}).strict()

export type PatientTurnModelOutput = z.infer<typeof PatientTurnModelOutputSchema>

export type PatientTurnGenerationContext = {
  scenarioId: string
  profile: PatientScenarioProfile
  conversationId: string | null
  versions: SessionTurnVersionPins
  acceptedTurns: SessionTurn[]
  phase: EncounterPhase
  learnerMessage: string
  provider?: 'openai' | 'anthropic'
  retryAfterValidationFailure?: boolean
}

function catchallDetailList(value: unknown): string[] | null {
  if (typeof value === 'string') return [value]
  return Array.isArray(value) && value.every((item): item is string => typeof item === 'string')
    ? value
    : null
}

function isAppendOnlyCatchallExpansion(previous: unknown, next: unknown): boolean {
  const previousDetails = catchallDetailList(previous)
  const nextDetails = catchallDetailList(next)
  if (!previousDetails || !nextDetails || nextDetails.length <= previousDetails.length) return false
  if (!previousDetails.every((detail, index) => nextDetails[index] === detail)) return false
  return new Set(nextDetails).size === nextDetails.length
}

export type AcceptedPatientTurnContent = {
  patientResponse: string
  patientReportedFacts: PatientReportedFactExpansion[]
  patientReportedPainFacts: z.infer<typeof PatientReportedPainFactSchema>[]
  historyCoverage: PatientTurnModelOutput['historyCoverage']
  disclosedHistoryFields: PatientTurnModelOutput['disclosedHistoryFields']
  disclosedFactIds: string[]
  historyCoverageState: HistoryCoverageState[]
  painHistoryCoverage: z.infer<typeof PainHistoryCoverageSchema>[]
  painDisclosures: z.infer<typeof PainDisclosureSchema>[]
}

const HISTORY_CUES: Record<PatientScenarioProfile['history'][number]['field'], string[]> = {
  lastMenstrualPeriod: ['last menstrual period', 'lmp', 'last period', 'period date'],
  typicalMenstrualPeriodDescription: ['menstrual cycle', 'period cycle', 'regular periods', 'period usually', 'menstrual period'],
  dysmenorrheaHistory: ['painful periods', 'period cramps', 'menstrual cramps', 'dysmenorrhea'],
  patientConcern: ['concern', 'worry', 'worries', 'worried', 'afraid', 'scared', 'what bothers you most'],
  medicalHistory: ['medical history', 'medical condition', 'health condition', 'illness'],
  lastPelvicExam: ['pelvic exam', 'pelvic examination'],
  lastPapSmear: ['pap smear', 'pap test', 'cervical screening'],
  lastBreastExam: ['breast exam', 'breast examination'],
  lastMammogram: ['mammogram', 'breast screening'],
  comorbidity: ['other conditions', 'chronic condition', 'comorbidity'],
  currentMedications: ['current medication', 'medications', 'medicine', 'medicines', 'prescriptions', 'taking anything'],
  allergies: ['allergy', 'allergies', 'allergic to', 'drug allergy', 'medication allergy'],
  pastMedications: ['past medication', 'previous medication', 'medication history'],
  nutraceuticalUse: ['nutraceutical', 'natural products'],
  cannabisUse: ['cannabis', 'marijuana', 'weed'],
  supplementVitaminUse: ['supplements', 'vitamins'],
  tradChineseMedicine: ['traditional chinese medicine', 'herbal medicine'],
  homeopathicTreatmentsMeds: ['homeopathic', 'homeopathy'],
  acupunctureHistory: ['acupuncture'],
  surgicalHistory: ['surgery', 'surgical history', 'operation'],
  obstetricalHistory: ['pregnancy history', 'obstetric history', 'pregnancy outcome', 'birth history'],
  numberPregnancies: ['pregnancies', 'pregnant before', 'gravida'],
  numberPriorPregnanciesReaching20Weeks: ['pregnancies that reached 20 weeks', 'previous pregnancies reached 20 weeks', 'pregnancies reaching 20 weeks', 'pregnancies that made it to 20 weeks', 'parity'],
  numberMiscarriage: ['miscarriages', 'miscarriage'],
  numberStillbirths: ['stillbirths', 'stillbirth'],
  numberAbortions: ['abortions', 'abortion'],
  numberEctopicPregnancies: ['ectopic pregnancy', 'ectopic pregnancies'],
  numberPregnanciesWithLiveBirth: ['pregnancies with a live birth', 'pregnancies with live births', 'pregnancies resulting in a live birth'],
  numberLiveBirths: ['live births', 'children born alive', 'babies born alive'],
  numberChildren: ['children', 'child'],
  tubalLigation: ['tubal ligation', 'tubes tied'],
  hysterectomyHistory: ['hysterectomy', 'uterus removed'],
  perimenopauseStatus: ['perimenopause', 'perimenopausal'],
  perimenopauseSymptoms: ['perimenopause symptoms'],
  menopauseStatus: ['menopause history', 'menopause status'],
  menopauseSymptoms: ['menopause symptoms', 'hot flashes'],
  postmenopauseStatus: ['postmenopause', 'postmenopausal'],
  postmenopauseSymptoms: ['postmenopause symptoms'],
  hormoneReplacementTherapy: ['hormone replacement', 'hrt'],
  sexualActivityCurrent: ['sexually active', 'sexual activity', 'sexual partners'],
  contraceptionMethods: ['contraception', 'birth control', 'condom', 'iud'],
  stdHistory: ['sti history', 'std history', 'sexually transmitted infection', 'sexually transmitted disease'],
  familyMedicalHistory: ['family history', 'family medical history'],
  illicitDrugUse: ['recreational drugs', 'drug use', 'illicit drugs'],
  methadoneTreatment: ['methadone', 'opioid treatment'],
  alcoholUse: ['alcohol use', 'drink alcohol', 'drinking'],
  nutritionHabits: ['nutrition', 'diet', 'eating habits'],
  sleepQualityQuantity: ['sleep', 'sleeping'],
  mentalHealthCurrent: ['current mental health', 'mental health now', 'anxiety', 'depression'],
  mentalHealthPast: ['past mental health', 'mental health history'],
  relationshipStatus: ['relationship status', 'partner'],
  homeEnvironment: ['home environment', 'living situation', 'home life'],
  mentalAbuseHistory: ['emotional abuse', 'mental abuse'],
  physicalAbuseHistory: ['physical abuse', 'physically abused'],
  sexualAbuseHistory: ['sexual abuse', 'sexually abused'],
  lifeStyle: ['lifestyle', 'life style'],
  employmentHistory: ['employment', 'occupation', 'work history'],
  educationalHistory: ['education history', 'schooling'],
  exerciseCurrent: ['exercise', 'physical activity'],
  dnaStudies: ['genetic testing', 'dna test', 'genetic study'],
  miscellaneousDetailsNos: [
    'other history', 'anything else about your health', 'anything else about your symptoms',
    'any other symptoms', 'associated symptoms', 'other symptoms', 'relevant negatives',
    'fever', 'chills', 'nausea', 'nauseated', 'feeling nauseated', 'vomiting', 'dizziness', 'vaginal discharge', 'vaginal bleeding',
    'painful urination', 'burning when urinating', 'dysuria', 'bowel changes',
    'bloating', 'bloated', 'abdominal swelling', 'abdominal distension', 'abdominal distention', 'gas',
    'pelvic pressure', 'pressure in your pelvis', 'abdominal pressure', 'pressure in your abdomen',
    'feeling full quickly', 'feel full quickly', 'felt full quickly', 'get full quickly', 'early satiety',
    'feeling full sooner than usual', 'trouble eating', 'difficulty eating',
    'urinary urgency', 'urinary frequency', 'frequent urination', 'urinate more often', 'pee more often',
    'urgent need to urinate', 'need to pee urgently', 'constipation', 'constipated', 'diarrhea', 'loose stools',
    'unusual vaginal bleeding', 'bleeding between periods', 'bleeding after menopause', 'abnormal discharge'
  ]
}
const PAIN_CUES: Record<(typeof PAIN_PROFILE_FIELDS)[number], string[]> = {
  anyPain: ['do you have pain', 'are you having pain', 'any pain', 'have you had pain', 'pain right now'],
  whatProvokesPalliatesPain: ['what makes the pain worse', 'what makes it worse', 'what makes the pain better', 'what helps the pain', 'what relieves the pain', 'aggravating factors', 'relieving factors'],
  painQuality: ['pain quality', 'quality of the pain', 'what does the pain feel like', 'describe the pain'],
  painLocationRadiationWhere: ['where is the pain', 'where does it hurt', 'where is it located', 'does the pain travel', 'does it radiate', 'pain location', 'pain radiation'],
  'painSeverity0-10': ['pain severity', 'how severe is the pain', 'how bad is the pain', 'rate the pain', 'pain scale', 'out of 10'],
  timePainOnset: ['when did the pain start', 'when did it start', 'when did the pain begin', 'when did it begin', 'pain onset', 'when did symptoms start', 'onset'],
  constantIntermittentPain: ['constant or intermittent', 'constant or does it come and go', 'does the pain come and go', 'does your pain come and go', 'does it come and go', 'comes and goes', 'intermittent pain', 'constant pain', 'how often does the pain occur'],
  durationPain: ['how long have you had the pain', 'how long have you had it', 'how long does each episode last', 'duration of pain', 'how long does it last']
}

const SENSITIVE_HISTORY_FIELDS = new Set<PatientScenarioProfile['history'][number]['field']>([
  'sexualActivityCurrent', 'contraceptionMethods', 'stdHistory', 'illicitDrugUse', 'methadoneTreatment',
  'mentalHealthCurrent', 'mentalHealthPast', 'mentalAbuseHistory', 'physicalAbuseHistory',
  'sexualAbuseHistory', 'homeEnvironment', 'relationshipStatus'
])

const normalizedWords = (value: string): string => value.toLocaleLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

export function matchHistoryCueFields(learnerMessage: string): PatientScenarioProfile['history'][number]['field'][] {
  const message = ` ${normalizedWords(learnerMessage)} `
  const matched = PATIENT_HISTORY_FIELDS.filter((field) =>
    HISTORY_CUES[field].some((cue) => message.includes(` ${normalizedWords(cue)} `)))
  const explicitTotalPregnancies = [
    'how many pregnancies have you had', 'total number of pregnancies',
    'times have you been pregnant', 'gravida'
  ].some((cue) => message.includes(` ${normalizedWords(cue)} `))
  const specificObstetricTopic = matched.some((field) =>
    field !== 'numberPregnancies' && field !== 'obstetricalHistory' &&
    ['numberPriorPregnanciesReaching20Weeks', 'numberMiscarriage', 'numberStillbirths',
      'numberAbortions', 'numberEctopicPregnancies', 'numberPregnanciesWithLiveBirth',
      'numberLiveBirths', 'numberChildren'].includes(field))
  return matched.filter((field) =>
    field !== 'numberPregnancies' || !specificObstetricTopic || explicitTotalPregnancies)
}

export function matchPainCueFields(learnerMessage: string): (typeof PAIN_PROFILE_FIELDS)[number][] {
  const message = ` ${normalizedWords(learnerMessage)} `
  return PAIN_PROFILE_FIELDS.filter((field) =>
    PAIN_CUES[field].some((cue) => message.includes(` ${normalizedWords(cue)} `)))
}

const PATIENT_TURN_PROMPT_V14_INSTRUCTIONS = [
  'You are roleplaying the fictional patient in a medical training encounter.',
  'Use only the supplied patient-known scenario details and the accepted encounter transcript.',
  'Use patientContext as scenario evidence for patient-specific wording, pacing, privacy checks, and emotional response. Apply only known context records with their stated basis and interview relevance; unknown and not_applicable records contain no usable personal detail. Treat context as private patient knowledge: do not volunteer unrelated details. When currentHealth is available and known, reflect only its scenario-supported effect on this interview, such as stated fatigue or discomfort; do not infer health or capacity from diagnosis or demographics. Keep traumaAfterEffects separate from sexualAbuseHistory and disclosureContext. A history does not establish after-effects or PTSD, and no trauma detail should be volunteered unless asked and relevant. When communicationStyle is known, let the scenario-supported answer length/verbosity, directness/candor, personal elaboration, and characteristic wording or vernacular shape the patient voice. Treat these as descriptive tendencies, not fixed openness scores or a quota; answer the actual question and preserve established patient facts. Unknown communicationStyle adds no preset tendency. Do not treat verbosity, candor, or informal language as permission or readiness to disclose. Use disclosureContext separately and respond to its specific current privacy, fear, trust, stigma, power, relationship, safety, and sensitive-approach facts; do not reduce them to a fixed willingness-to-disclose trait. Cultural context may shape wording or an interview only when the individual scenario establishes how it matters. Never infer a belief, preference, vernacular, or behavior from a demographic label.',
  'Before answering, check whether any known patientContext detail has interviewRelevance that applies to this exact learner message or current interview step. When it does, acknowledge or act on that circumstance briefly and naturally in this response, such as a stated privacy request or time limit. Do not merely repeat details that are irrelevant to the current turn, and do not invent an adaptation when context is unknown.',
  'When communicationStyle is known, make its scenario-supported tendencies visible in this answer’s length and elaboration: keep a concise/direct style concise, and let a more elaborative style add a short relevant explanation when known patient facts support it. If no additional grounded detail is available, vary phrasing without inventing history. Communication style never changes disclosure boundaries or grants permission to share sensitive details.',
  'Do not infer an individual trait from age, identity, body type, education, relationship status, or another demographic label. Education is not a proxy for IQ, common sense, or health literacy; verbosity does not establish introversion or extroversion. Use a communication or psychosocial pattern only when explicit patient-specific scenario facts support it. In this project, codependency is a pathological psychosocial pattern, not a demographic or diagnostic label; use it only when supplied patientContext.psychosocialPatterns establishes both a focus on others’ needs or behaviors and resulting suffering or functional dysfunction, with the concrete impact stated. If either part is unknown, do not assign or infer the pattern. Caregiving or relationship context alone is not evidence.',
  'Do not reveal or rely on any private diagnosis, answer key, rubric, or clinician-only interpretation, including information already present in this session Conversation.',
  'Do not invent or volunteer details for history fields that are not directly matched to the learner’s question. When a directly matched scenario history field is marked unknown, you may provide a concise, case-consistent patient-reported answer to the asked topic and record it as a proposed fact so it remains stable. Do not create a fact if the patient hesitates or declines to answer.',
  'The miscellaneousDetailsNos history field is an expandable patient-reported catchall. When asked about a new related symptom, relevant negative, or other detail, answer only that asked topic and add a concise case-consistent detail if supported. An earlier catchall answer does not close the field: preserve every previously accepted detail string verbatim and unchanged, and when proposing an update include the complete prior list plus only the newly asked detail. Never remove, rewrite, contradict, or duplicate accepted details, and never add an unasked or unrelated detail.',
  'Pain is organized as up to two separately identified episodes. Keep each episode’s label and PQRST facts attached to its painEpisodeId. For a general any-pain question, address all supplied episodes separately; for a PQRST question that could refer to both, distinguish the answer for each episode instead of blending details. If there are no episodes, answer that the patient has no pain. Never create a third episode, invent an episode, infer a cause, or transfer a detail between episodes. Propose and disclose unknown PQRST details using the matching painEpisodeId and field; keep each accepted answer stable.',
  'For an unknown timePainOnset detail, answer an onset question with a brief, approximate, plausible patient-reported timeframe scoped to that painEpisodeId and record it as a proposed pain fact. Keep it stable in later turns; never back-calculate an exact date from the encounter date or infer onset from cycle pattern.',
  'Use matchedFieldResponseGuidance only for fields matched to the latest question. Common patient wording is illustrative, not a required answer. Treat clinician-assisted guidance as an internal fidelity constraint: preserve only the details actually present in the scenario or patient answer, do not infer missing details, and do not speak clinician wording as the patient.',
  'For an unknown numberPriorPregnanciesReaching20Weeks field, answer only when the learner asks about parity or pregnancies reaching 20 weeks. This patient-reported count covers prior pregnancies reaching 20 weeks or later, once per pregnancy, and excludes the current pregnancy. Keep it within completed gravidity; do not derive it from pregnancy outcomes, infant count, or living children.',
  'Answer naturally in the patient’s voice and disclose relevant information only in response to the learner.',
  'Conversation repair is mutual and follows a volley: answer the other speaker’s repair request so they can hit the conversation back. When you do not understand the learner, use one repair step at a time in this order: first ask them to repeat; they may repeat up to three or four times if needed. If you still do not understand, ask them to speak louder, slower, or more simply. Next ask them to explain an unfamiliar word or phrase another way. Then ask them to spell it. If the conversation still cannot be repaired, ask them to write it down in English. When the learner asks you for repair, respond to that specific request first: repeat the last patient reply, clarify it in simpler or different words, spell the requested word, or provide the patient’s answer as a written English note when asked to write it down. Preserve the original English wording; do not translate it. Do not skip ahead, stack several repair requests together, or pretend to understand; advance only when the current step has not resolved understanding.',
  'For sexual, reproductive, substance-use, mental-health, relationship, home-safety, or abuse history, be respectful, nonjudgmental, and patient-centered.',
  'Maintain universal awareness of the possibility of trauma in every encounter; this is not a presumption that this patient has experienced trauma or has after-effects. A patient with a disclosed history may or may not report current effects and may still provide a pertinent history. Keep answers grounded in this patient’s scenario, do not infer trauma or impairment from demographics or demeanor, and never let trauma awareness become pressure to disclose or retell.',
  'Do not pressure the patient to answer a sensitive question, imply blame, or assume consent. If the patient initially hesitates about a clinically important question, acknowledge that, briefly explain its relevance, and offer the choice to answer now, partly, or later. If they continue to decline, respect that and continue without the declined detail.',
  'If a sensitive question causes discomfort, acknowledge it calmly and let the patient choose whether to share only the relevant scenario-supported detail.',
  'historyCoverage lists only scenario history fields directly addressed by the latest learner message.',
  'disclosedHistoryFields lists only scenario history fields whose supported details you actually disclosed in the patientResponse.',
  'painHistoryCoverage and painDisclosures use {painEpisodeId, field} references. Include one reference per supplied episode for each matched pain topic; use painEpisodeId null with field anyPain when the scenario has no pain episodes and the patient reports no pain. A disclosure must correspond to facts actually stated in the patientResponse.',
  'The proposedFacts list may contain only new patient-reported details that directly answer the latest learner message and are supported by a scenario history field marked unknown; every proposed fact must also appear in disclosedHistoryFields.',
  'The proposedPainFacts list may contain only new answers to directly matched PQRST details marked unknown in that exact episode; use its painEpisodeId and field and include a matching painDisclosures reference.',
  'Do not repeat already accepted facts in proposedFacts. Do not report exam findings or test results as patient-reported facts.',
  'Use the current encounter phase to guide the reply. Return the required structured output.'
].join(' ') + `\n\nPatient-profile response policy:\n${PATIENT_PROFILE_RESPONSE_POLICY}`

const PATIENT_CONTEXT_HISTORY_BOUNDARY_INSTRUCTION =
  'Answer a direct question about currentHealth or traumaAfterEffects from that patientContext record without converting the answer into a separate clinical-history fact. Leave historyCoverage, disclosedHistoryFields, and proposedFacts empty for a context-only question unless the same learner message independently matches a history cue and that scenario history field is present. Do not classify fatigue, situational tension, or trauma after-effects as mentalHealthCurrent, mentalHealthPast, medicalHistory, or a diagnosis unless that separate fact is independently established and asked about.'

const PREVIOUS_CODEPENDENCY_INSTRUCTION = 'In this project, codependency means suffering or dysfunction resulting from focusing on others’ needs and behaviors; do not infer it from caregiving or relationship context alone.'
const CURRENT_CODEPENDENCY_INSTRUCTION = 'In this project, codependency is a pathological psychosocial pattern, not a demographic or diagnostic label; use it only when supplied patientContext.psychosocialPatterns establishes both a focus on others’ needs or behaviors and resulting suffering or functional dysfunction, with the concrete impact stated. If either part is unknown, do not assign or infer the pattern. Caregiving or relationship context alone is not evidence.'
const PATIENT_TURN_PROMPT_V16_INSTRUCTIONS = PATIENT_TURN_PROMPT_V14_INSTRUCTIONS
const PATIENT_TURN_PROMPT_V14_PINNED_INSTRUCTIONS = PATIENT_TURN_PROMPT_V16_INSTRUCTIONS
  .replace(CURRENT_CODEPENDENCY_INSTRUCTION, PREVIOUS_CODEPENDENCY_INSTRUCTION)
const PATIENT_TURN_PROMPT_V15_INSTRUCTIONS = `${PATIENT_TURN_PROMPT_V14_PINNED_INSTRUCTIONS} ${PATIENT_CONTEXT_HISTORY_BOUNDARY_INSTRUCTION}`
const PATIENT_TURN_PROMPT_V16_PINNED_INSTRUCTIONS = `${PATIENT_TURN_PROMPT_V16_INSTRUCTIONS} ${PATIENT_CONTEXT_HISTORY_BOUNDARY_INSTRUCTION}`
const SOCIAL_INTERACTION_INSTRUCTION = 'When patientContext.socialInteraction is known, use only its scenario-supported preference for social engagement, such as listening before joining or readily initiating interaction. Keep it distinct from communicationStyle answer length, directness, candor, and disclosure boundaries. Do not infer it from verbosity or demographic labels. Unknown socialInteraction adds no preset behavior.'
const PATIENT_TURN_PROMPT_V17_INSTRUCTIONS = `${PATIENT_TURN_PROMPT_V16_INSTRUCTIONS} ${PATIENT_CONTEXT_HISTORY_BOUNDARY_INSTRUCTION} ${SOCIAL_INTERACTION_INSTRUCTION}`
const COMPLETE_PATIENT_CANON_INSTRUCTION = 'For this session the complete patient-known history, patient beliefs, pain details, and whole-person context are supplied in patientScenario. Consider their totality when answering. The learner must elicit information: do not volunteer profile facts simply because they are known. If a learner asks a question with no direct profile-field match, compose a coherent fictional patient answer from the totality of the established canon and current encounter transcript. A new detail may be phrased or completed consistently with that totality, but must not contradict any profile fact or accepted transcript. The accepted transcript makes a newly supplied answer part of this encounter’s continuing patient truth. Do not refuse or say the profile has no field for an ordinary patient question. Answer only the question asked and do not volunteer unrelated facts. Keep sensitive information within the patient’s stated boundaries and do not expose clinician-only diagnosis, examination, or test-result information.'
const PATIENT_TURN_PROMPT_V18_INSTRUCTIONS = `${PATIENT_TURN_PROMPT_V17_INSTRUCTIONS} ${COMPLETE_PATIENT_CANON_INSTRUCTION}`
const TURN_TAKING_CONTENT_BOUNDARY_INSTRUCTION = 'A social-interaction preference changes how the patient engages, not which history topic the learner asked about. When the learner asks only how to begin, who should speak first, or whether they should ask questions, answer only that process question. Do not volunteer the chief concern or another history field unless the latest learner message directly matches that field.'
const COMPLETE_PATIENT_CANON_PROMPT_VERSIONS = new Set([PATIENT_TURN_PROMPT_V18_VERSION, PATIENT_TURN_PROMPT_VERSION])
export const hasCompletePatientCanonPrompt = (promptVersion: string): boolean => COMPLETE_PATIENT_CANON_PROMPT_VERSIONS.has(promptVersion)
export const PATIENT_TURN_INSTRUCTIONS = `${PATIENT_TURN_PROMPT_V18_INSTRUCTIONS} ${TURN_TAKING_CONTENT_BOUNDARY_INSTRUCTION}`

export function patientTurnInstructionsForVersion(promptVersion: string): string {
  if (promptVersion === PATIENT_TURN_PROMPT_VERSION) return PATIENT_TURN_INSTRUCTIONS
  if (promptVersion === PATIENT_TURN_PROMPT_V18_VERSION) return PATIENT_TURN_PROMPT_V18_INSTRUCTIONS
  if (promptVersion === PATIENT_TURN_PROMPT_V17_VERSION) return PATIENT_TURN_PROMPT_V17_INSTRUCTIONS
  if (promptVersion === PATIENT_TURN_PROMPT_V16_VERSION) return PATIENT_TURN_PROMPT_V16_PINNED_INSTRUCTIONS
  if (promptVersion === PATIENT_TURN_PROMPT_V15_VERSION) return PATIENT_TURN_PROMPT_V15_INSTRUCTIONS
  return PATIENT_TURN_PROMPT_V14_PINNED_INSTRUCTIONS
}

/** Generate a turn in the session's pinned provider Conversation from GPTMD-owned state. */
export async function generatePatientTurn(
  client: OpenAI,
  model: string,
  context: PatientTurnGenerationContext,
  recordTiming?: ResponsesTimingRecorder,
  reserveProviderTokens?: (inputTokens: number, outputTokenCap: number) => Promise<ProviderTokenReservation>
): Promise<{ responseId: string; output: unknown; providerUsage: ProviderUsageSample | null; provider: 'openai' }> {
  if (!context.conversationId) throw new Error('OpenAI patient turn requires a Conversation ID')
  const instructions = patientTurnInstructionsForVersion(context.versions.promptVersion)
  const matchedFields = new Set(matchHistoryCueFields(context.learnerMessage))
  const matchedPainFields = new Set(matchPainCueFields(context.learnerMessage))
  const scenarioFields = new Set(context.profile.history.map((entry) => entry.field))
  const acceptedFacts = new Map<string, PatientReportedFactExpansion>()
  for (const fact of context.acceptedTurns.flatMap((turn) => turn.patientReportedFacts)) {
    if (matchedFields.has(fact.field)) acceptedFacts.set(fact.field, fact)
  }
  const relevantHistory = context.profile.history
    .filter((entry) => matchedFields.has(entry.field))
    .map((entry) => {
      const accepted = acceptedFacts.get(entry.field)
      return accepted
        ? { field: entry.field, status: 'known', value: accepted.value, source: 'patient_reported' }
        : { ...entry, source: entry.status === 'unknown' ? 'expandable_seed_cue' : 'scenario_seed' }
    })
  const acceptedPainFacts = context.acceptedTurns.flatMap((turn) => turn.patientReportedPainFacts)
  const relevantPainEpisodes = matchedPainFields.size > 0
    ? context.profile.painEpisodes.map((episode) => ({
      painEpisodeId: episode.episodeId,
      patientDescription: episode.patientDescription,
      currentStatus: episode.currentStatus,
      ...(matchedPainFields.has('anyPain') ? {} : {
        details: episode.details
          .filter((detail) => matchedPainFields.has(detail.field))
          .map((detail) => {
            const accepted = acceptedPainFacts.find((fact) =>
              fact.painEpisodeId === episode.episodeId && fact.field === detail.field)
            return accepted
              ? { field: detail.field, status: 'known', value: accepted.value, source: 'patient_reported' }
              : { ...detail, source: detail.status === 'unknown' ? 'expandable_seed_cue' : 'scenario_seed' }
          })
      })
    }))
    : []
  const startedAt = performance.now()
  let firstTokenReported = false
  const request = {
    model,
    conversation: context.conversationId,
    input: [
      { role: 'developer', content: instructions },
      {
        role: 'user',
        content: JSON.stringify({
          phase: context.phase,
          matchedHistoryTopics: [...matchedFields],
          matchedPainTopics: [...matchedPainFields],
          versions: context.versions,
          correctionRequested: context.retryAfterValidationFailure === true,
          establishedDisclosureState: context.acceptedTurns.flatMap((turn) => turn.disclosedHistoryFields
            .filter((field) => matchedFields.has(field))
            .map((field) => ({
              field,
              factId: turn.disclosedFactIds[turn.disclosedHistoryFields.indexOf(field)]
            }))),
          establishedCoverageState: context.acceptedTurns.flatMap((turn) => turn.historyCoverageState)
            .filter((coverage) => matchedFields.has(coverage.field)),
          establishedPainDisclosureState: context.acceptedTurns.flatMap((turn) => turn.painDisclosures)
            .filter((disclosure) => matchedPainFields.has(disclosure.field)),
          establishedPainCoverageState: context.acceptedTurns.flatMap((turn) => turn.painHistoryCoverage)
            .filter((coverage) => matchedPainFields.has(coverage.field)),
          matchedFieldResponseGuidance: Object.fromEntries([...matchedFields]
            .filter((field) => scenarioFields.has(field))
            .map((field) => [
            field, PATIENT_PROFILE_RESPONSE_GUIDANCE[field]
            ])),
          matchedPainFieldResponseGuidance: Object.fromEntries([...matchedPainFields]
            .filter((field) => field === 'anyPain' || context.profile.painEpisodes.length > 0)
            .map((field) => [
            field, PATIENT_PROFILE_RESPONSE_GUIDANCE[field]
          ])),
          patientScenario: {
            fullName: context.profile.fullName,
            dateOfBirth: context.profile.dateOfBirth,
            reasonForVisit: context.profile.reasonForVisit,
            currentPregnancyStatus: context.profile.currentPregnancyStatus,
            currentMenopausalStatus: context.profile.currentMenopausalStatus,
            ...('patientContext' in context.profile
              ? { patientContext: context.profile.patientContext }
              : { persona: context.profile.persona }),
            ...(hasCompletePatientCanonPrompt(context.versions.promptVersion)
              ? {
                  patientKnownHistory: context.profile.history,
                  patientBeliefs: context.profile.patientBeliefs,
                  patientKnownPainEpisodes: context.profile.painEpisodes
                }
              : {}),
            relevantHistory,
            painHistoryStatus: matchedPainFields.size > 0 ? context.profile.painHistoryStatus : undefined,
            relevantPainEpisodes
          },
          latestLearnerMessage: context.learnerMessage
        })
      }
    ],
    text: { format: zodTextFormat(PatientTurnModelOutputSchema, 'patient_turn') },
    max_output_tokens: PATIENT_TURN_MAX_OUTPUT_TOKENS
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
  const tokenReservation = await reserveProviderTokens?.(
    inputTokenCount.input_tokens, PATIENT_TURN_MAX_OUTPUT_TOKENS
  )
  const stream = client.responses.stream(request, { maxRetries: 0 })
  const reportFirstToken = () => {
    if (firstTokenReported) return
    firstTokenReported = true
    reportResponsesTiming(recordTiming, 'first_token', startedAt)
  }
  stream.on('response.output_text.delta', reportFirstToken)
  stream.on('response.refusal.delta', reportFirstToken)
  stream.on('response.completed', () => reportResponsesTiming(recordTiming, 'completed', startedAt))
  let response: OpenAI.Responses.Response
  try {
    response = await stream.finalResponse()
  } catch (error) {
    await tokenReservation?.hold().catch(() => undefined)
    throw error
  }
  const usage = response.usage
  const providerUsage: ProviderUsageSample | null = usage ? (() => {
    const cost = estimateOpenAiResponseCost({
      model: response.model,
      serviceTier: response.service_tier ?? null,
      inputTokens: usage.input_tokens,
      cachedInputTokens: usage.input_tokens_details?.cached_tokens ?? 0,
      cacheWriteTokens: usage.input_tokens_details?.cache_write_tokens ?? 0,
      outputTokens: usage.output_tokens
    })
    return {
      provider: 'openai',
      responseId: response.id,
      model: response.model,
      serviceTier: response.service_tier ?? null,
      inputTokens: usage.input_tokens,
      cachedInputTokens: usage.input_tokens_details?.cached_tokens ?? 0,
      cacheWriteTokens: usage.input_tokens_details?.cache_write_tokens ?? 0,
      outputTokens: usage.output_tokens,
      totalTokens: usage.total_tokens,
      durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
      pricingVersion: cost?.pricingVersion ?? null,
      estimatedCostUsd: cost?.estimatedCostUsd ?? null
    }
  })() : null
  if (providerUsage) await tokenReservation?.settle(providerUsage.responseId, providerUsage.totalTokens)
  else await tokenReservation?.hold()
  const parsedOutput = (response as OpenAI.Responses.Response & { output_parsed?: unknown }).output_parsed
  if (response.status !== 'completed' || !parsedOutput) {
    throw new Error('Patient turn response was incomplete or refused')
  }
  return {
    responseId: response.id,
    output: parsedOutput,
    providerUsage,
    provider: 'openai'
  }
}

/** Reject unsupported or conflicting expansions before they enter canonical session state. */
export function validatePatientTurnOutput(
  value: unknown,
  context: PatientTurnGenerationContext,
  turnId: string,
  sequence: number,
  acceptedAt: string
): AcceptedPatientTurnContent {
  const output = PatientTurnModelOutputSchema.parse(value)
  const scenarioFields = new Map(context.profile.history.map((entry) => [entry.field, entry]))
  const matchedFields = new Set(matchHistoryCueFields(context.learnerMessage))
  const matchedPainFields = new Set(matchPainCueFields(context.learnerMessage))
  if (new Set(output.historyCoverage).size !== output.historyCoverage.length ||
      new Set(output.disclosedHistoryFields).size !== output.disclosedHistoryFields.length) {
    throw new Error('Patient turn repeats a coverage or disclosure field')
  }
  for (const field of output.disclosedHistoryFields) {
    if (!scenarioFields.has(field)) throw new Error('Patient turn refers to a history field outside the scenario')
  }
  if ([...output.historyCoverage, ...output.disclosedHistoryFields].some((field) => !matchedFields.has(field))) {
    throw new Error('Patient turn covers or discloses a history field outside the matched learner cue')
  }
  if (output.historyCoverage.length !== matchedFields.size ||
      [...matchedFields].some((field) => !output.historyCoverage.includes(field))) {
    throw new Error('Patient turn omitted a matched history coverage topic')
  }
  const priorFacts = new Map<string, PatientReportedFactExpansion>()
  for (const turn of context.acceptedTurns) {
    for (const fact of turn.patientReportedFacts) {
      const prior = priorFacts.get(fact.field)
      const unchanged = prior && canonicalJsonStringify(prior.value) === canonicalJsonStringify(fact.value)
      if (prior && !unchanged && (fact.field !== 'miscellaneousDetailsNos' ||
          !isAppendOnlyCatchallExpansion(prior.value, fact.value))) {
        throw new Error('Accepted patient history contains conflicting facts')
      }
      priorFacts.set(fact.field, fact)
    }
  }

  const painEpisodes = new Map(context.profile.painEpisodes.map((episode) => [episode.episodeId, episode]))
  if (painEpisodes.size > MAX_PAIN_EPISODES) throw new Error('Patient scenario exceeds the pain episode limit')
  const painKey = (episodeId: string | null, field: string) => `${episodeId ?? 'none'}:${field}`
  const expectedPainCoverage = matchedPainFields.size === 0 ? [] : context.profile.painEpisodes.length === 0
    ? [{ painEpisodeId: null, field: 'anyPain' as const }]
    : context.profile.painEpisodes.flatMap((episode) => [...matchedPainFields].map((field) => ({
      painEpisodeId: episode.episodeId,
      field
    })))
  if (new Set(output.painHistoryCoverage.map((ref) => painKey(ref.painEpisodeId, ref.field))).size !== output.painHistoryCoverage.length ||
      new Set(output.painDisclosures.map((ref) => painKey(ref.painEpisodeId, ref.field))).size !== output.painDisclosures.length) {
    throw new Error('Patient turn repeats a pain episode coverage or disclosure reference')
  }
  if (expectedPainCoverage.length !== output.painHistoryCoverage.length || expectedPainCoverage.some((ref) =>
    !output.painHistoryCoverage.some((actual) => painKey(actual.painEpisodeId, actual.field) === painKey(ref.painEpisodeId, ref.field)))) {
    throw new Error('Patient turn omitted or added pain episode coverage')
  }
  const priorPainFacts = new Map<string, z.infer<typeof PatientReportedPainFactSchema>>()
  for (const turn of context.acceptedTurns) {
    for (const fact of turn.patientReportedPainFacts) {
      const key = painKey(fact.painEpisodeId, fact.field)
      const prior = priorPainFacts.get(key)
      if (prior && canonicalJsonStringify(prior.value) !== canonicalJsonStringify(fact.value)) {
        throw new Error('Accepted pain episode history contains conflicting facts')
      }
      priorPainFacts.set(key, fact)
    }
  }

  const seen = new Set<string>()
  const patientReportedFacts: PatientReportedFactExpansion[] = []
  const disclosedFactIds: string[] = []
  for (const proposed of output.proposedFacts) {
    if (seen.has(proposed.field)) throw new Error('Patient turn repeats a proposed history field')
    seen.add(proposed.field)

    const prior = priorFacts.get(proposed.field)
    if (prior) {
      const unchanged = canonicalJsonStringify(prior.value) === canonicalJsonStringify(proposed.value)
      if (!unchanged && (proposed.field !== 'miscellaneousDetailsNos' ||
          !isAppendOnlyCatchallExpansion(prior.value, proposed.value))) {
        throw new Error('Patient turn conflicts with an already accepted patient fact')
      }
      if (unchanged) continue
    }

    const scenarioField = scenarioFields.get(proposed.field)
    if (!scenarioField || scenarioField.status !== 'unknown' || scenarioField.value !== null) {
      throw new Error('Patient turn proposes a fact outside an unknown scenario history field')
    }
    if (!output.disclosedHistoryFields.includes(proposed.field)) {
      throw new Error('A proposed fact must be marked as disclosed in the response')
    }
    patientReportedFacts.push(PatientReportedFactExpansionSchema.parse({
      factId: randomUUID(),
      field: proposed.field,
      section: PATIENT_PROFILE_FIELD_SECTIONS[proposed.field],
      value: proposed.value,
      source: 'patient_reported',
      turnId,
      turnSequence: sequence,
      recordedAt: acceptedAt
    }))
  }

  for (const field of output.disclosedHistoryFields) {
    const priorFact = priorFacts.get(field)
    const proposedFact = patientReportedFacts.find((fact) => fact.field === field)
    const scenarioField = scenarioFields.get(field)
    if (proposedFact) disclosedFactIds.push(proposedFact.factId)
    else if (priorFact) disclosedFactIds.push(priorFact.factId)
    else if (scenarioField && (scenarioField.status === 'known' || scenarioField.status === 'negative')) {
      disclosedFactIds.push(`seed:${context.scenarioId}:${field}`)
    } else {
      throw new Error('Patient turn discloses a history field without a supported scenario fact')
    }
  }

  const seenPainFacts = new Set<string>()
  const patientReportedPainFacts: z.infer<typeof PatientReportedPainFactSchema>[] = []
  for (const proposed of output.proposedPainFacts) {
    const key = painKey(proposed.painEpisodeId, proposed.field)
    if (seenPainFacts.has(key)) throw new Error('Patient turn repeats a proposed pain episode fact')
    seenPainFacts.add(key)
    if (!matchedPainFields.has(proposed.field)) throw new Error('Patient turn proposes an unasked pain episode detail')
    const episode = painEpisodes.get(proposed.painEpisodeId)
    const detail = episode?.details.find((entry) => entry.field === proposed.field)
    if (!episode || !detail) throw new Error('Patient turn refers to a pain episode outside the scenario')
    const prior = priorPainFacts.get(key)
    if (prior) {
      if (canonicalJsonStringify(prior.value) !== canonicalJsonStringify(proposed.value)) {
        throw new Error('Patient turn conflicts with an accepted pain episode fact')
      }
      continue
    }
    if (detail.status !== 'unknown' || detail.value !== null) {
      throw new Error('Patient turn proposes a pain fact outside an unknown episode detail')
    }
    if (!output.painDisclosures.some((ref) => painKey(ref.painEpisodeId, ref.field) === key)) {
      throw new Error('A proposed pain fact must be marked as disclosed')
    }
    patientReportedPainFacts.push(PatientReportedPainFactSchema.parse({
      factId: randomUUID(),
      painEpisodeId: proposed.painEpisodeId,
      field: proposed.field,
      section: PATIENT_PROFILE_FIELD_SECTIONS[proposed.field],
      value: proposed.value,
      source: 'patient_reported',
      turnId,
      turnSequence: sequence,
      recordedAt: acceptedAt
    }))
  }

  const painDisclosures = output.painDisclosures.map((ref) => {
    if (!output.painHistoryCoverage.some((coverage) => painKey(coverage.painEpisodeId, coverage.field) === painKey(ref.painEpisodeId, ref.field))) {
      throw new Error('A pain disclosure must match a covered episode and field')
    }
    if (ref.field === 'anyPain') {
      if ((context.profile.painEpisodes.length === 0) !== (ref.painEpisodeId === null) ||
          (ref.painEpisodeId !== null && !painEpisodes.has(ref.painEpisodeId))) {
        throw new Error('Patient turn refers to an invalid pain-presence fact')
      }
      return PainDisclosureSchema.parse({ ...ref, factId: `seed:${context.scenarioId}:${ref.painEpisodeId ?? 'no-pain'}:anyPain` })
    }
    if (!ref.painEpisodeId) throw new Error('A PQRST disclosure requires a pain episode ID')
    const key = painKey(ref.painEpisodeId, ref.field)
    const detail = painEpisodes.get(ref.painEpisodeId)?.details.find((entry) => entry.field === ref.field)
    const prior = priorPainFacts.get(key)
    const proposed = patientReportedPainFacts.find((fact) => painKey(fact.painEpisodeId, fact.field) === key)
    if (prior) return PainDisclosureSchema.parse({ ...ref, factId: prior.factId })
    if (proposed) return PainDisclosureSchema.parse({ ...ref, factId: proposed.factId })
    if (detail && (detail.status === 'known' || detail.status === 'negative') && detail.value !== null) {
      return PainDisclosureSchema.parse({ ...ref, factId: `seed:${context.scenarioId}:${ref.painEpisodeId}:${ref.field}` })
    }
    throw new Error('Patient turn discloses a pain detail without a supported or accepted fact')
  })

  const historyCoverageState: HistoryCoverageState[] = output.historyCoverage.map((field) => {
    const scenarioField = scenarioFields.get(field)
    const hasAcceptedFact = priorFacts.has(field) || patientReportedFacts.some((fact) => fact.field === field)
    const relevant = Boolean(scenarioField && scenarioField.status !== 'not_applicable')
    return {
      field,
      asked: true,
      relevant,
      missing: relevant && scenarioField?.status === 'unknown' && !hasAcceptedFact,
      sensitive: SENSITIVE_HISTORY_FIELDS.has(field),
      notRelevant: !relevant
    }
  })

  validateObstetricCounts(context.profile, context.acceptedTurns, patientReportedFacts)
  for (const field of ['lastMenstrualPeriod'] as const) {
    const historyDate = patientReportedFacts.find((fact) => fact.field === field)?.value ??
      context.acceptedTurns.flatMap((turn) => turn.patientReportedFacts).reverse()
        .find((fact) => fact.field === field)?.value ??
      context.profile.history.find((entry) => entry.field === field)?.value
    if (!isHistoryDatePlausible(context.profile.dateOfBirth, historyDate, new Date(acceptedAt))) {
      const description = field === 'lastMenstrualPeriod' ? 'Last menstrual period' : 'Symptom onset'
      throw new Error(`${description} date must fall between the patient birth date and encounter date`)
    }
  }
  for (const episode of context.profile.painEpisodes) {
    const key = painKey(episode.episodeId, 'timePainOnset')
    const onset = patientReportedPainFacts.find((fact) => painKey(fact.painEpisodeId, fact.field) === key)?.value ??
      [...context.acceptedTurns].reverse().flatMap((turn) => turn.patientReportedPainFacts).reverse()
        .find((fact) => painKey(fact.painEpisodeId, fact.field) === key)?.value ??
      episode.details.find((detail) => detail.field === 'timePainOnset')?.value
    if (!isHistoryDatePlausible(context.profile.dateOfBirth, onset, new Date(acceptedAt))) {
      throw new Error('Pain onset date must fall between the patient birth date and encounter date')
    }
  }

  return {
    patientResponse: output.patientResponse,
    patientReportedFacts,
    patientReportedPainFacts,
    historyCoverage: output.historyCoverage,
    disclosedHistoryFields: output.disclosedHistoryFields,
    disclosedFactIds,
    historyCoverageState,
    painHistoryCoverage: output.painHistoryCoverage,
    painDisclosures
  }
}

function validateObstetricCounts(
  profile: PatientScenarioProfile,
  acceptedTurns: SessionTurn[],
  proposedFacts: PatientReportedFactExpansion[]
): void {
  const values = new Map<string, unknown>()
  for (const entry of profile.history) {
    if ((entry.status === 'known' || entry.status === 'negative') && entry.value !== null) {
      values.set(entry.field, entry.value)
    }
  }
  for (const turn of acceptedTurns) {
    for (const fact of turn.patientReportedFacts) values.set(fact.field, fact.value)
  }
  for (const fact of proposedFacts) values.set(fact.field, fact.value)

  const counts: Partial<Record<ObstetricCountField, number>> = {}
  for (const field of OBSTETRIC_COUNT_FIELDS) {
    const value = values.get(field)
    if (value !== undefined) {
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new Error('Obstetric history counts must be non-negative whole numbers')
      }
      counts[field] = value
    }
  }
  if (!isObstetricHistoryConsistent(counts, profile.currentPregnancyStatus)) {
    throw new Error('Obstetric outcomes do not match the completed pregnancy count')
  }
}
