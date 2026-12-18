import type OpenAI from 'openai'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import {
  clearPatientSetupConversation,
  buildPatientScenarioPrompt,
  deletePatientSetupConversation,
  generatePatientScenario,
  hasCompletePatientContext,
  isPatientScenarioSchemaVersionCompatible,
  matchesSexualAbuseHistoryScenarioMix,
  scenarioIncludesSexualAbuseHistory,
  patientScenarioOutputSchema,
  patientScenarioUsesPreEncounterProvenance,
  patientScenarioUsesStructuredPatientContext,
  PatientScenarioProfileSchema,
  CurrentPatientScenarioProfileSchema,
  PreviousCurrentPatientScenarioProfileSchema,
  PreviousStructuredPatientScenarioProfileSchema,
  PatientScenarioValidationError,
  PatientScenarioProviderError,
  PATIENT_PROFILE_FIELDS,
  PATIENT_HISTORY_FIELDS,
  PATIENT_CONTEXT_FIELDS,
  PATIENT_DISCLOSURE_CONTEXT_FIELDS,
  OBSTETRIC_COUNT_FIELDS,
  CompletePatientScenarioProfileSchema,
  PATIENT_SCENARIO_PROMPT_VERSION
} from '../../services/api/src/patient-profile.ts'
import { createMockResponsesStream } from './helpers/openai-response-stream.ts'
import { ProviderTokenBudgetExceeded } from '../../services/api/src/provider-token-reservations.ts'
import { TEST_PATIENT_PHYSICAL_EXAM_FINDINGS, TEST_PATIENT_VITAL_SIGNS } from '../fixtures/patient-vital-signs.ts'
import { TEST_PATIENT_CONTEXT } from '../fixtures/patient-context.ts'

function sexualAbuseHistoryForSeed(seed: string) {
  return scenarioIncludesSexualAbuseHistory(seed)
    ? { field: 'sexualAbuseHistory', status: 'known', value: 'A patient-reported prior history; current effects are not assumed.' }
    : { field: 'sexualAbuseHistory', status: 'negative', value: 'No history of sexual abuse.' }
}

function completeScenarioProfileForSeed(seed: string) {
  const countFields = new Set<string>(OBSTETRIC_COUNT_FIELDS)
  const history = PATIENT_HISTORY_FIELDS.map((field) => {
    if (field === 'sexualAbuseHistory') return sexualAbuseHistoryForSeed(seed)
    if (countFields.has(field)) return { field, status: 'negative', value: 0 }
    return { field, status: 'known', value: `Individually authored test detail for ${field}.` }
  })
  const contextRecord = (field: string) => ({
    state: 'known',
    detail: `Individually authored test context for ${field}.`,
    basis: 'established_scenario_fact',
    interviewRelevance: `This test context describes ${field} without demographic inference.`
  })
  const patientContext = {
    ...Object.fromEntries(PATIENT_CONTEXT_FIELDS
      .filter((field) => field !== 'disclosureContext')
      .map((field) => [field, contextRecord(field)])),
    disclosureContext: Object.fromEntries(
      PATIENT_DISCLOSURE_CONTEXT_FIELDS.map((field) => [field, contextRecord(`disclosureContext.${field}`)])
    )
  }
  return {
    fullName: 'Ari Nguyen', dateOfBirth: '1990-01-01', bodyType: 'average',
    reasonForVisit: 'Pelvic pain', diagnosis: 'Endometriosis', painHistoryStatus: 'absent', painEpisodes: [],
    history, vitalSigns: TEST_PATIENT_VITAL_SIGNS,
    physicalExamFindings: TEST_PATIENT_PHYSICAL_EXAM_FINDINGS,
    currentPregnancyStatus: 'not_pregnant', currentMenopausalStatus: 'not_menopausal',
    patientBeliefs: [], supportedExamFindings: [], supportedTestResults: [], patientContext
  }
}

describe('patient setup Conversation isolation', () => {
  it('pins a demographic-independent one-in-four history assignment to the scenario seed', () => {
    const seeds = Array.from({ length: 256 }, (_, index) => Buffer.alloc(32, index).toString('base64url'))
    const selected = seeds.filter(scenarioIncludesSexualAbuseHistory)
    expect(selected.length).toBeGreaterThan(40)
    expect(selected.length).toBeLessThan(88)
    expect(seeds.filter(scenarioIncludesSexualAbuseHistory)).toEqual(selected)

    const selectedSeed = selected[0]!
    const selectedPrompt = buildPatientScenarioPrompt(PATIENT_SCENARIO_PROMPT_VERSION, selectedSeed)
    const unselectedSeed = seeds.find((seed) => !scenarioIncludesSexualAbuseHistory(seed))!
    const unselectedPrompt = buildPatientScenarioPrompt(PATIENT_SCENARIO_PROMPT_VERSION, unselectedSeed)
    expect(selectedPrompt.instructions).toContain('sexualAbuseHistory is assigned present')
    expect(unselectedPrompt.instructions).toContain('sexualAbuseHistory is assigned absent')
    expect(selectedPrompt.instructions).toContain('Apply universal awareness of the possibility of trauma in every scenario')
    expect(selectedPrompt.instructions).toContain('effects vary by individual and may be absent')
    expect(selectedPrompt.instructions).toContain('Do not infer maturity, life experience, education, IQ, common sense, health literacy')
    expect(selectedPrompt.instructions).toContain('Education history is not a proxy for IQ, common sense, or health literacy')
    expect(selectedPrompt.instructions).toContain('codependency is a pathological psychosocial pattern, not a demographic or diagnostic label')
    expect(selectedPrompt.instructions).toContain('establishes both a focus on others’ needs or behaviors and resulting suffering or functional dysfunction')
    expect(selectedPrompt.instructions).toContain('record the concrete impact in psychosocialPatterns and its interview relevance')
    expect(selectedPrompt.instructions).toContain('populate every patientContext field')
    expect(selectedPrompt.instructions).toContain('Use patientContext.currentHealth for current health and case-established functional effects')
    expect(selectedPrompt.instructions).toContain('Use patientContext.traumaAfterEffects to record individually authored present or absent after-effects')
    expect(selectedPrompt.instructions).toContain('Unknown is forbidden throughout the internal profile')
    expect(selectedPrompt.instructions).toContain('Use patientContext.identityAndSelfDescription for the patient\'s own identity terms')
    expect(selectedPrompt.instructions).toContain('Use patientContext.demeanor for the patient\'s baseline outward manner')
    expect(selectedPrompt.instructions).toContain('Use patientContext.functionalImpact for individually established effects')
    expect(selectedPrompt.instructions).toContain('Use observed only for behavior directly witnessed')
    expect(selectedPrompt.instructions).toContain('No behavior in the current encounter can yet use basis observed')
    expect(selectedPrompt.instructions).toContain('do not make it patient_reported merely by phrasing authored canon as "the patient says."')
    expect(selectedPrompt.instructions).toContain('Use patientContext.communicationStyle to describe any scenario-supported response tendencies')
    expect(selectedPrompt.instructions).toContain('typical answer length or elaboration (verbosity), directness/candor')
    expect(selectedPrompt.instructions).toContain('These are descriptive tendencies, not fixed openness or willingness scores')
    expect(selectedPrompt.instructions).toContain('established_scenario_fact for authored canon and anticipated response patterns')
    expect(selectedPrompt.instructions).toContain('Model privacy, fear, trust, stigma, power dynamics, relationship context, perceived safety')
    expect(selectedPrompt.instructions).toContain('Cultural details must be specific to this scenario')
    expect(selectedPrompt.instructions).toContain('Use patientContext.socialInteraction as a separate scenario-supported preference for social engagement')
    expect(selectedPrompt.instructions).toContain('Do not assign an introvert/extrovert label or infer social preference from verbosity')
    expect(selectedPrompt.instructions).toContain('must never be used as a shortcut for beliefs or interview behavior')
    expect(selectedPrompt.instructions).toContain('they may shape how a clinician can elicit the same relevant history')
    expect(selectedPrompt.instructions).toContain('Omit the legacy persona object entirely')
    expect(matchesSexualAbuseHistoryScenarioMix({ history: [sexualAbuseHistoryForSeed(selectedSeed)] } as never, selectedSeed)).toBe(true)
    expect(matchesSexualAbuseHistoryScenarioMix({
      history: [sexualAbuseHistoryForSeed(unselectedSeed)]
    } as never, selectedSeed)).toBe(false)
    expect(matchesSexualAbuseHistoryScenarioMix({
      history: [sexualAbuseHistoryForSeed(selectedSeed)]
    } as never, unselectedSeed)).toBe(false)
    const previousStructuredPrompt = buildPatientScenarioPrompt('patient-scenario-prompt-v17', selectedSeed)
    expect(previousStructuredPrompt.instructions).toContain('populate every patientContext field')
    expect(previousStructuredPrompt.instructions).not.toContain('Use observed only for behavior directly witnessed')
    const previousProvenancePrompt = buildPatientScenarioPrompt('patient-scenario-prompt-v19', selectedSeed)
    expect(previousProvenancePrompt.instructions).toContain('Use observed only for behavior directly witnessed')
    expect(previousProvenancePrompt.instructions).toContain('No behavior in the current encounter can yet use basis observed')
    expect(previousProvenancePrompt.instructions).not.toContain('Use patientContext.communicationStyle to describe any scenario-supported response tendencies')
    const previousV18Prompt = buildPatientScenarioPrompt('patient-scenario-prompt-v18', selectedSeed)
    expect(previousV18Prompt.instructions).toContain('Use observed only for behavior directly witnessed')
    expect(previousV18Prompt.instructions).not.toContain('No behavior in the current encounter can yet use basis observed')
    const previousV20Prompt = buildPatientScenarioPrompt('patient-scenario-prompt-v20', selectedSeed)
    expect(previousV20Prompt.instructions).toContain('Use patientContext.communicationStyle to describe any scenario-supported response tendencies')
    expect(previousV20Prompt.instructions).not.toContain('Use patientContext.currentHealth')
    expect(previousV20Prompt.instructions).toContain('Codependency may be assigned only when this scenario supports suffering or dysfunction')
    expect(previousV20Prompt.instructions).not.toContain('codependency is a pathological psychosocial pattern')
    const previousV21Prompt = buildPatientScenarioPrompt('patient-scenario-prompt-v21', selectedSeed)
    expect(previousV21Prompt.instructions).toContain('Use patientContext.currentHealth')
    expect(previousV21Prompt.instructions).toContain('Use patientContext.communicationStyle')
    expect(previousV21Prompt.instructions).toContain('Codependency may be assigned only when this scenario supports suffering or dysfunction')
    expect(previousV21Prompt.instructions).not.toContain('codependency is a pathological psychosocial pattern')
    const previousV22Prompt = buildPatientScenarioPrompt('patient-scenario-prompt-v22', selectedSeed)
    expect(previousV22Prompt.instructions).toContain('Use patientContext.communicationStyle')
    expect(previousV22Prompt.instructions).not.toContain('Use patientContext.socialInteraction')
    expect(previousV22Prompt.instructions).not.toContain('codependency is a pathological psychosocial pattern')
    expect(selectedPrompt.instructions).toContain('codependency is a pathological psychosocial pattern')
    expect(selectedPrompt.instructions).not.toContain('Codependency may be assigned only when this scenario supports suffering or dysfunction')
    expect(patientScenarioUsesStructuredPatientContext(PATIENT_SCENARIO_PROMPT_VERSION)).toBe(true)
    expect(patientScenarioUsesStructuredPatientContext('patient-scenario-prompt-v21')).toBe(true)
    expect(patientScenarioUsesStructuredPatientContext('patient-scenario-prompt-v20')).toBe(true)
    expect(patientScenarioUsesStructuredPatientContext('patient-scenario-prompt-v19')).toBe(true)
    expect(patientScenarioUsesStructuredPatientContext('patient-scenario-prompt-v18')).toBe(true)
    expect(patientScenarioUsesStructuredPatientContext('patient-scenario-prompt-v17')).toBe(true)
    expect(patientScenarioUsesStructuredPatientContext('patient-scenario-prompt-v16')).toBe(false)
    expect(patientScenarioOutputSchema(PATIENT_SCENARIO_PROMPT_VERSION))
      .toBe(CompletePatientScenarioProfileSchema)
    expect(patientScenarioOutputSchema('patient-scenario-prompt-v21'))
      .toBe(PreviousCurrentPatientScenarioProfileSchema)
    expect(patientScenarioOutputSchema('patient-scenario-prompt-v22'))
      .toBe(PreviousCurrentPatientScenarioProfileSchema)
    expect(patientScenarioOutputSchema('patient-scenario-prompt-v20'))
      .toBe(PreviousStructuredPatientScenarioProfileSchema)
    expect(patientScenarioOutputSchema('patient-scenario-prompt-v20'))
      .toBe(patientScenarioOutputSchema('patient-scenario-prompt-v19'))
    expect(patientScenarioOutputSchema('patient-scenario-prompt-v19'))
      .toBe(patientScenarioOutputSchema('patient-scenario-prompt-v18'))
    expect(patientScenarioOutputSchema('patient-scenario-prompt-v18'))
      .toBe(patientScenarioOutputSchema('patient-scenario-prompt-v17'))
    expect(patientScenarioOutputSchema('patient-scenario-prompt-v17'))
      .not.toBe(patientScenarioOutputSchema('patient-scenario-prompt-v16'))
    expect(buildPatientScenarioPrompt('patient-scenario-prompt-v16', selectedSeed).instructions)
      .not.toContain('sexualAbuseHistory is assigned present')
    expect(patientScenarioUsesPreEncounterProvenance(PATIENT_SCENARIO_PROMPT_VERSION)).toBe(true)
    expect(patientScenarioUsesPreEncounterProvenance('patient-scenario-prompt-v21')).toBe(true)
    expect(patientScenarioUsesPreEncounterProvenance('patient-scenario-prompt-v20')).toBe(true)
    expect(patientScenarioUsesPreEncounterProvenance('patient-scenario-prompt-v19')).toBe(true)
    expect(patientScenarioUsesPreEncounterProvenance('patient-scenario-prompt-v18')).toBe(false)
    expect(isPatientScenarioSchemaVersionCompatible(PATIENT_SCENARIO_PROMPT_VERSION, 11)).toBe(true)
    expect(isPatientScenarioSchemaVersionCompatible('patient-scenario-prompt-v23', 10)).toBe(true)
    expect(isPatientScenarioSchemaVersionCompatible('patient-scenario-prompt-v22', 9)).toBe(true)
    expect(isPatientScenarioSchemaVersionCompatible('patient-scenario-prompt-v21', 9)).toBe(true)
    expect(isPatientScenarioSchemaVersionCompatible(PATIENT_SCENARIO_PROMPT_VERSION, 10)).toBe(false)
    expect(isPatientScenarioSchemaVersionCompatible(PATIENT_SCENARIO_PROMPT_VERSION, 9)).toBe(false)
    expect(isPatientScenarioSchemaVersionCompatible(PATIENT_SCENARIO_PROMPT_VERSION, 8)).toBe(false)
    expect(isPatientScenarioSchemaVersionCompatible('patient-scenario-prompt-v21', 8)).toBe(false)
    expect(isPatientScenarioSchemaVersionCompatible('patient-scenario-prompt-v20', 8)).toBe(true)
    expect(isPatientScenarioSchemaVersionCompatible('patient-scenario-prompt-v20', 9)).toBe(false)
  })

  it('requires a fully authored, no-unknown canon for the current scenario version', () => {
    const completeRecord = (detail: string) => ({
      state: 'known', detail, basis: 'established_scenario_fact', interviewRelevance: 'Keep as stable patient-specific canon.'
    })
    const completeContextRecord = (record: unknown, key: string): unknown => {
      if (Array.isArray(record)) return record.map((item, index) => completeContextRecord(item, `${key}.${index}`))
      if (record && typeof record === 'object') {
        const value = record as Record<string, unknown>
        if ('state' in value) return completeRecord(`${key}: an individually authored ordinary preference or circumstance.`)
        return Object.fromEntries(Object.entries(value).map(([childKey, child]) => [childKey, completeContextRecord(child, `${key}.${childKey}`)]))
      }
      return record
    }
    const base = {
      fullName: 'Ari Nguyen', dateOfBirth: '1990-01-01', bodyType: 'average' as const,
      reasonForVisit: 'Pelvic pain', diagnosis: null, painHistoryStatus: 'absent' as const, painEpisodes: [],
      history: PATIENT_HISTORY_FIELDS.map((field) => ({
        field, status: 'known' as const, value: `Individually authored canon for ${field}.`
      })),
      vitalSigns: TEST_PATIENT_VITAL_SIGNS,
      physicalExamFindings: TEST_PATIENT_PHYSICAL_EXAM_FINDINGS,
      currentPregnancyStatus: 'not_pregnant' as const, currentMenopausalStatus: 'not_menopausal' as const,
      patientBeliefs: [], supportedExamFindings: [], supportedTestResults: [],
      patientContext: completeContextRecord({
        ...TEST_PATIENT_CONTEXT,
        identityAndSelfDescription: { state: 'unknown', detail: null, basis: null, interviewRelevance: null },
        demeanor: { state: 'unknown', detail: null, basis: null, interviewRelevance: null },
        functionalImpact: { state: 'unknown', detail: null, basis: null, interviewRelevance: null }
      }, 'patientContext')
    }
    expect(CompletePatientScenarioProfileSchema.safeParse(base).success).toBe(true)
    expect(CompletePatientScenarioProfileSchema.safeParse({
      ...base, history: base.history.slice(1)
    }).success).toBe(false)
    expect(CompletePatientScenarioProfileSchema.safeParse({
      ...base, history: base.history.map((entry) => entry.field === PATIENT_HISTORY_FIELDS[0]
        ? { ...entry, status: 'unknown', value: null }
        : entry)
    }).success).toBe(false)
    expect(CompletePatientScenarioProfileSchema.safeParse({
      ...base, patientContext: TEST_PATIENT_CONTEXT
    }).success).toBe(false)
    expect(CompletePatientScenarioProfileSchema.safeParse({
      ...base,
      patientContext: {
        ...(base.patientContext as Record<string, unknown>),
        demeanor: { state: 'unknown', detail: null, basis: null, interviewRelevance: null }
      }
    }).success).toBe(false)
  })

  it('requires explicit patient-context provenance and keeps unknowns free of inferred details', () => {
    const profile = {
      fullName: 'Ari Nguyen', dateOfBirth: '1990-01-01', bodyType: 'average',
      reasonForVisit: 'Pelvic pain', diagnosis: null, painHistoryStatus: 'absent', painEpisodes: [], history: [],
      vitalSigns: TEST_PATIENT_VITAL_SIGNS,
      physicalExamFindings: TEST_PATIENT_PHYSICAL_EXAM_FINDINGS,
      currentPregnancyStatus: 'unknown', currentMenopausalStatus: 'unknown',
      patientBeliefs: [], supportedExamFindings: [], supportedTestResults: [],
      patientContext: TEST_PATIENT_CONTEXT
    }
    const parsed = PatientScenarioProfileSchema.parse(profile)
    expect(hasCompletePatientContext(parsed)).toBe(true)
    expect(parsed.patientContext).toHaveProperty('currentHealth')
    const {
      currentHealth: _currentHealth,
      traumaAfterEffects: _traumaAfterEffects,
      socialInteraction: _socialInteraction,
      ...previousContext
    } = TEST_PATIENT_CONTEXT
    const previousProfile = PatientScenarioProfileSchema.parse({
      ...profile,
      patientContext: previousContext
    })
    expect(hasCompletePatientContext(previousProfile)).toBe(true)
    expect(previousProfile.patientContext).not.toHaveProperty('currentHealth')
    const { socialInteraction: _withoutSocialInteraction, ...schema9Context } = TEST_PATIENT_CONTEXT
    const schema9Profile = PatientScenarioProfileSchema.parse({ ...profile, patientContext: schema9Context })
    expect(schema9Profile.patientContext).not.toHaveProperty('socialInteraction')
    expect(() => CurrentPatientScenarioProfileSchema.parse({ ...profile, patientContext: schema9Context })).toThrow()
    expect(() => patientScenarioOutputSchema('patient-scenario-prompt-v21').parse({
      ...profile,
      patientContext: previousContext
    })).toThrow()
    const { traumaAfterEffects: _missingTraumaAfterEffects, ...contextWithoutTraumaEffects } = TEST_PATIENT_CONTEXT
    expect(() => patientScenarioOutputSchema('patient-scenario-prompt-v21').parse({
      ...profile,
      patientContext: contextWithoutTraumaEffects
    })).toThrow()
    expect(() => PatientScenarioProfileSchema.parse({
      ...profile,
      patientContext: {
        ...TEST_PATIENT_CONTEXT,
        moodAffect: {
          state: 'known', detail: null, basis: null, interviewRelevance: null
        }
      }
    })).toThrow()
    expect(() => PatientScenarioProfileSchema.parse({
      ...profile,
      patientContext: {
        ...TEST_PATIENT_CONTEXT,
        disclosureContext: {
          ...TEST_PATIENT_CONTEXT.disclosureContext,
          fear: { state: 'unknown', detail: 'Assumed because the patient is young', basis: null, interviewRelevance: null }
        }
      }
    })).toThrow()
    const legacyProfile = { ...profile, patientContext: undefined }
    delete (legacyProfile as Record<string, unknown>).patientContext
    expect(hasCompletePatientContext(PatientScenarioProfileSchema.parse({
      ...legacyProfile,
      persona: {
        mood: 'not established', maturity: 'not established', verbosity: 'not established',
        educationLevel: 'not established', willingnessToDisclose: 'not established'
      }
    }))).toBe(false)
  })

  it('rejects duplicate history fields that could contradict the seed-pinned scenario assignment', () => {
    const scenarioSeed = 's'.repeat(43)
    const assignedHistory = sexualAbuseHistoryForSeed(scenarioSeed)
    const conflictingHistory = assignedHistory.status === 'known'
      ? { field: 'sexualAbuseHistory', status: 'negative', value: 'No history of sexual abuse.' }
      : { field: 'sexualAbuseHistory', status: 'known', value: 'A patient-reported prior history.' }
    expect(matchesSexualAbuseHistoryScenarioMix({
      history: [assignedHistory, conflictingHistory]
    } as never, scenarioSeed)).toBe(false)
    const result = CurrentPatientScenarioProfileSchema.safeParse({
      fullName: 'Ari Nguyen', dateOfBirth: '1990-01-01', bodyType: 'average',
      reasonForVisit: 'Pelvic pain', diagnosis: null, painHistoryStatus: 'absent', painEpisodes: [],
      history: [assignedHistory, conflictingHistory],
      vitalSigns: TEST_PATIENT_VITAL_SIGNS,
      physicalExamFindings: TEST_PATIENT_PHYSICAL_EXAM_FINDINGS,
      currentPregnancyStatus: 'unknown', currentMenopausalStatus: 'unknown',
      patientBeliefs: [], supportedExamFindings: [], supportedTestResults: [],
      patientContext: TEST_PATIENT_CONTEXT
    })

    expect(result.success).toBe(false)
    if (result.success) throw new Error('Duplicate scenario history fields were accepted')
    expect(result.error.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ message: 'History fields must be unique' })
    ]))
  })

  it('rejects and cleans up a generated profile that contradicts the seed-pinned history assignment', async () => {
    const scenarioSeed = Array.from({ length: 256 }, (_, index) => Buffer.alloc(32, index).toString('base64url'))
      .find(scenarioIncludesSexualAbuseHistory)!
    const incorrectProfile = {
      fullName: 'Ari Nguyen', dateOfBirth: '1990-01-01', bodyType: 'average',
      reasonForVisit: 'Pelvic pain', diagnosis: 'Endometriosis', painHistoryStatus: 'absent', painEpisodes: [],
      history: [{ field: 'sexualAbuseHistory', status: 'negative', value: 'No history of sexual abuse.' }],
      vitalSigns: TEST_PATIENT_VITAL_SIGNS,
      physicalExamFindings: TEST_PATIENT_PHYSICAL_EXAM_FINDINGS,
      currentPregnancyStatus: 'unknown', currentMenopausalStatus: 'unknown',
      patientBeliefs: [], supportedExamFindings: [], supportedTestResults: [],
      patientContext: TEST_PATIENT_CONTEXT,
    }
    const { streamFactory, inputTokenCount } = createMockResponsesStream({
      id: 'resp-wrong-history-assignment', status: 'completed', output_text: JSON.stringify(incorrectProfile)
    })
    const deleteConversation = vi.fn(async (id: string) => ({ id, deleted: true, object: 'conversation.deleted' }))
    const client = {
      conversations: {
        create: vi.fn().mockResolvedValue({ id: 'conv-wrong-history-assignment' }),
        delete: deleteConversation,
        items: { list: vi.fn(async function* () {}), delete: vi.fn() }
      },
      responses: { inputTokens: { count: inputTokenCount }, stream: streamFactory }
    } as unknown as OpenAI

    await expect(generatePatientScenario(client, 'gpt-6-luna', {
      scenarioSeed, maxAttempts: 1
    })).rejects.toBeInstanceOf(PatientScenarioValidationError)
    expect(deleteConversation).toHaveBeenCalledWith('conv-wrong-history-assignment')
  })

  it('rejects a legacy persona-only output for the current structured-context prompt', async () => {
    const scenarioSeed = 'c'.repeat(43)
    const { patientContext: _unusedContext, ...legacyProfileBase } = {
      fullName: 'Ari Nguyen', dateOfBirth: '1990-01-01', bodyType: 'average',
      reasonForVisit: 'Pelvic pain', diagnosis: null, painHistoryStatus: 'absent', painEpisodes: [],
      history: [sexualAbuseHistoryForSeed(scenarioSeed)],
      vitalSigns: TEST_PATIENT_VITAL_SIGNS,
      physicalExamFindings: TEST_PATIENT_PHYSICAL_EXAM_FINDINGS,
      currentPregnancyStatus: 'unknown', currentMenopausalStatus: 'unknown',
      patientBeliefs: [], supportedExamFindings: [], supportedTestResults: [],
      patientContext: TEST_PATIENT_CONTEXT
    }
    const legacyProfile = {
      ...legacyProfileBase,
      persona: {
        mood: 'concerned', maturity: 'adult', verbosity: 'moderate',
        educationLevel: 'college', willingnessToDisclose: 'gradual'
      }
    }
    const { streamFactory, inputTokenCount } = createMockResponsesStream({
      id: 'resp-missing-context', status: 'completed', output_text: JSON.stringify(legacyProfile)
    })
    const deleteConversation = vi.fn(async (id: string) => ({ id, deleted: true, object: 'conversation.deleted' }))
    const client = {
      conversations: {
        create: vi.fn().mockResolvedValue({ id: 'conv-missing-context' }),
        delete: deleteConversation,
        items: { list: vi.fn(async function* () {}), delete: vi.fn() }
      },
      responses: { inputTokens: { count: inputTokenCount }, stream: streamFactory }
    } as unknown as OpenAI

    await expect(generatePatientScenario(client, 'gpt-6-luna', {
      scenarioSeed, maxAttempts: 1
    })).rejects.toBeInstanceOf(PatientScenarioValidationError)
    expect(deleteConversation).toHaveBeenCalledWith('conv-missing-context')
  })

  it('retries an older incomplete profile instead of accepting it for the v24 prompt', async () => {
    const scenarioSeed = 'w'.repeat(43)
    const completeProfile = completeScenarioProfileForSeed(scenarioSeed)
    const {
      identityAndSelfDescription: _identity,
      demeanor: _demeanor,
      functionalImpact: _functionalImpact,
      ...previousPatientContext
    } = completeProfile.patientContext as Record<string, unknown>
    const unresolvedField = PATIENT_HISTORY_FIELDS.find((field) => field !== 'sexualAbuseHistory')!
    const previousProfile = {
      ...completeProfile,
      patientContext: previousPatientContext,
      history: completeProfile.history.map((entry) => entry.field === unresolvedField
        ? { field: entry.field, status: 'unknown', value: null }
        : entry)
    }
    expect(CurrentPatientScenarioProfileSchema.safeParse(previousProfile).success).toBe(true)

    let responseNumber = 0
    let conversationNumber = 0
    const { streamFactory, inputTokenCount } = createMockResponsesStream(() => {
      responseNumber += 1
      return {
        id: `resp-prompt-version-${responseNumber}`, status: 'completed',
        output_text: JSON.stringify(responseNumber === 1 ? previousProfile : completeProfile)
      }
    })
    const deleteConversation = vi.fn(async (id: string) => ({ id, deleted: true, object: 'conversation.deleted' }))
    const client = {
      conversations: {
        create: vi.fn(async () => ({ id: `conv-prompt-version-${++conversationNumber}` })),
        delete: deleteConversation,
        items: { list: vi.fn(async function* () {}), delete: vi.fn() }
      },
      responses: { inputTokens: { count: inputTokenCount }, stream: streamFactory }
    } as unknown as OpenAI

    const generated = await generatePatientScenario(client, 'gpt-6-luna', {
      scenarioSeed, maxAttempts: 2
    })

    expect(generated.conversationId).toBe('conv-prompt-version-2')
    expect(generated.profile.patientContext).toHaveProperty('identityAndSelfDescription')
    expect(generated.profile.patientContext).toHaveProperty('demeanor')
    expect(generated.profile.patientContext).toHaveProperty('functionalImpact')
    expect(deleteConversation).toHaveBeenCalledWith('conv-prompt-version-1')
    expect(responseNumber).toBe(2)
  })

  it('continues to validate and generate already-pinned v17 structured-context sessions', async () => {
    const scenarioSeed = 'v'.repeat(43)
    const legacyPatientContext = Object.fromEntries(
      Object.entries(TEST_PATIENT_CONTEXT).filter(([field]) =>
        !['currentHealth', 'traumaAfterEffects', 'socialInteraction'].includes(field)
      )
    )
    const profile = {
      fullName: 'Ari Nguyen', dateOfBirth: '1990-01-01', bodyType: 'average',
      reasonForVisit: 'Contraception counseling', diagnosis: null,
      painHistoryStatus: 'absent', painEpisodes: [],
      history: [sexualAbuseHistoryForSeed(scenarioSeed)],
      vitalSigns: TEST_PATIENT_VITAL_SIGNS,
      physicalExamFindings: TEST_PATIENT_PHYSICAL_EXAM_FINDINGS,
      currentPregnancyStatus: 'unknown', currentMenopausalStatus: 'unknown',
      patientBeliefs: [], supportedExamFindings: [], supportedTestResults: [],
      patientContext: legacyPatientContext
    }
    const { streamFactory, inputTokenCount } = createMockResponsesStream({
      id: 'resp-pinned-v17', status: 'completed', output_text: JSON.stringify(profile)
    })
    const client = {
      conversations: {
        create: vi.fn().mockResolvedValue({ id: 'conv-pinned-v17' }),
        delete: vi.fn(async (id: string) => ({ id, deleted: true, object: 'conversation.deleted' })),
        items: { list: vi.fn(async function* () {}), delete: vi.fn() }
      },
      responses: { inputTokens: { count: inputTokenCount }, stream: streamFactory }
    } as unknown as OpenAI

    const generated = await generatePatientScenario(client, 'gpt-6-luna', {
      promptVersion: 'patient-scenario-prompt-v17', scenarioSeed, maxAttempts: 1
    })
    const request = streamFactory.mock.calls[0]?.[0] as { input: Array<{ role: string; content: unknown }> }

    expect(generated.profile).toMatchObject({ patientContext: legacyPatientContext })
    expect(JSON.stringify(request.input[0]?.content)).toContain('Approved OBGYN educator-input reference')
    expect(JSON.stringify(request.input[0]?.content)).toContain('Apply universal awareness of the possibility of trauma')
    expect(JSON.stringify(request.input[0]?.content)).not.toContain('Use observed only for behavior directly witnessed')
  })

  it('classifies OpenAI Conversation availability failures for setup fallback without misclassifying auth errors', async () => {
    const unavailable = Object.assign(new Error('connection failed'), { name: 'APIConnectionError' })
    const unavailableClient = {
      conversations: { create: vi.fn().mockRejectedValue(unavailable) }
    } as unknown as OpenAI
    await expect(generatePatientScenario(unavailableClient, 'gpt-6-luna', {
      scenarioSeed: 'u'.repeat(43)
    })).rejects.toMatchObject({
      name: PatientScenarioProviderError.name,
      availabilityFailure: true,
      conversationIds: []
    })

    const unauthorized = Object.assign(new Error('private upstream message'), {
      status: 401,
      code: 'invalid_api_key',
      type: 'authentication_error'
    })
    const unauthorizedClient = {
      conversations: { create: vi.fn().mockRejectedValue(unauthorized) }
    } as unknown as OpenAI
    await expect(generatePatientScenario(unauthorizedClient, 'gpt-6-luna', {
      scenarioSeed: 'a'.repeat(43)
    })).rejects.toMatchObject({
      availabilityFailure: false,
      providerFailure: {
        name: 'Error',
        status: 401,
        code: 'invalid_api_key',
        type: 'authentication_error',
        stage: 'conversation_create'
      }
    })
  })

  it('keeps token-budget exhaustion distinct from provider availability and removes the unused Conversation', async () => {
    const deleteConversation = vi.fn()
    const client = {
      conversations: {
        create: vi.fn().mockResolvedValue({ id: 'conv-budget-denied' }),
        delete: deleteConversation,
        items: { list: vi.fn(async function* () {}), delete: vi.fn() }
      },
      responses: { inputTokens: { count: vi.fn().mockResolvedValue({ input_tokens: 12 }) } }
    } as unknown as OpenAI

    await expect(generatePatientScenario(client, 'gpt-6-luna', {
      scenarioSeed: 'b'.repeat(43),
      reserveProviderTokens: vi.fn().mockRejectedValue(new ProviderTokenBudgetExceeded())
    })).rejects.toBeInstanceOf(ProviderTokenBudgetExceeded)
    expect(deleteConversation).toHaveBeenCalledWith('conv-budget-denied')
  })

  it('deletes every setup item and verifies that hidden setup context is gone', async () => {
    const remaining = [{ id: 'setup-input' }, { id: 'setup-answer-key' }]
    const deleted: string[] = []
    const list = vi.fn(async function* (_conversationId: string, query: { limit: number }) {
      for (const item of remaining.slice(0, query.limit)) yield item
    })
    const deleteItem = vi.fn(async (itemId: string) => {
      deleted.push(itemId)
      const index = remaining.findIndex((item) => item.id === itemId)
      if (index >= 0) remaining.splice(index, 1)
      return { id: 'conv-1', object: 'conversation' }
    })
    const client = { conversations: { items: { list, delete: deleteItem } } } as unknown as OpenAI

    await clearPatientSetupConversation(client, 'conv-1')

    expect(deleted).toEqual(['setup-answer-key', 'setup-input'])
    expect(list).toHaveBeenCalledTimes(2)
    expect(remaining).toEqual([])
  })

  it('fails closed when setup items remain in the Conversation', async () => {
    const list = vi.fn(async function* () { yield { id: 'answer-key' } })
    const deleteItem = vi.fn(async () => ({ id: 'conv-1', object: 'conversation' }))
    const client = { conversations: { items: { list, delete: deleteItem } } } as unknown as OpenAI

    await expect(clearPatientSetupConversation(client, 'conv-1'))
      .rejects.toThrow('remains in the patient turn context')
    expect(deleteItem).toHaveBeenCalledWith('answer-key', { conversation_id: 'conv-1' })
  })

  it('deletes all Conversation items before deleting an abandoned Conversation', async () => {
    const remaining = [{ id: 'setup-input' }, { id: 'setup-answer-key' }]
    const order: string[] = []
    const client = {
      conversations: {
        items: {
          list: vi.fn(async function* (_conversationId: string, query: { limit: number }) {
            order.push('list')
            for (const item of remaining.slice(0, query.limit)) yield item
          }),
          delete: vi.fn(async (itemId: string) => {
            order.push(`item:${itemId}`)
            const index = remaining.findIndex((item) => item.id === itemId)
            if (index >= 0) remaining.splice(index, 1)
            return { id: 'conv-1', object: 'conversation' }
          })
        },
        delete: vi.fn(async () => {
          order.push('conversation')
          return { id: 'conv-1', deleted: true, object: 'conversation.deleted' }
        })
      }
    } as unknown as OpenAI

    await deletePatientSetupConversation(client, 'conv-1')

    expect(order).toEqual(['list', 'item:setup-answer-key', 'item:setup-input', 'list', 'conversation'])
    expect(remaining).toEqual([])
  })

  it('purges provider-failed setup context and durably queues IDs when purge fails', async () => {
    const stream = {
      on: vi.fn().mockReturnThis(),
      finalResponse: vi.fn().mockRejectedValue(new Error('provider stream failed'))
    }
    const recordAbandonedConversationIds = vi.fn(async () => undefined)
    const reservation = { settle: vi.fn().mockResolvedValue(undefined), hold: vi.fn().mockResolvedValue(undefined) }
    const reserveProviderTokens = vi.fn().mockResolvedValue(reservation)
    const client = {
      conversations: {
        create: vi.fn().mockResolvedValue({ id: 'conv-provider-failure' }),
        delete: vi.fn(),
        items: {
          list: vi.fn(async function* () { yield { id: 'setup-answer-key' } }),
          delete: vi.fn().mockRejectedValue(new Error('item delete failed'))
        }
      },
      responses: { inputTokens: { count: vi.fn().mockResolvedValue({ input_tokens: 100 }) }, stream: vi.fn(() => stream) }
    } as unknown as OpenAI

    await expect(generatePatientScenario(client, 'gpt-6-luna', {
      scenarioSeed: 'p'.repeat(43), maxAttempts: 1, recordAbandonedConversationIds,
      reserveProviderTokens
    })).rejects.toMatchObject({
      name: PatientScenarioProviderError.name,
      conversationIds: ['conv-provider-failure']
    })

    expect(client.conversations.delete).not.toHaveBeenCalled()
    expect(recordAbandonedConversationIds).toHaveBeenCalledWith(['conv-provider-failure'])
    expect(reserveProviderTokens).toHaveBeenCalledWith(100, 8_192)
    expect(reservation.hold).toHaveBeenCalledOnce()
    expect(reservation.settle).not.toHaveBeenCalled()
  })

  it('clears setup input and answer-key output before returning the validated scenario', async () => {
    const history = [{ id: 'setup-input' }, { id: 'setup-answer-key' }]
    const deleted: string[] = []
    let conversationListCalls = 0
    const profile = completeScenarioProfileForSeed('s'.repeat(43))
    const { streamFactory, inputTokenCount } = createMockResponsesStream({
      id: 'resp-1', status: 'completed', output_text: JSON.stringify(profile),
      usage: { input_tokens: 20, output_tokens: 30, total_tokens: 50 }
    })
    const client = {
      conversations: {
        create: vi.fn().mockResolvedValue({ id: 'conv-1' }),
        items: {
          list: vi.fn(async function* (_conversationId: string, query: { limit: number }) {
            conversationListCalls += 1
            const items = conversationListCalls === 1 ? [] : history
            for (const item of items.slice(0, query.limit)) yield item
          }),
          delete: vi.fn(async (itemId: string) => {
            deleted.push(itemId)
            const index = history.findIndex((item) => item.id === itemId)
            if (index >= 0) history.splice(index, 1)
            return { id: 'conv-1', object: 'conversation' }
          })
        }
      },
      responses: { inputTokens: { count: inputTokenCount }, stream: streamFactory }
    } as unknown as OpenAI

    const timings: string[] = []
    const scenario = await generatePatientScenario(client, 'gpt-6-luna', {
      asOf: new Date('2026-10-01T00:00:00.000Z'), maxAttempts: 1,
      scenarioSeed: 's'.repeat(43),
      recordTiming: (stage) => timings.push(stage)
    })

    expect(scenario.profile.diagnosis).toBe('Endometriosis')
    expect(scenario.conversationId).toBe('conv-1')
    const request = streamFactory.mock.calls[0]?.[0] as {
      instructions?: string
      prompt_cache_options?: { mode: string; ttl: string }
      max_output_tokens?: number
      input?: Array<
        | {
            role: 'developer'
            content: Array<{ type: string; text: string; prompt_cache_breakpoint?: { mode: string } }>
          }
        | { role: 'user'; content: string }
      >
      text?: { format?: unknown }
    }
    expect(inputTokenCount).toHaveBeenCalledWith({
      model: 'gpt-6-luna', input: request.input, text: request.text
    }, { maxRetries: 0 })
    expect(inputTokenCount.mock.calls[0]?.[0]).not.toHaveProperty('conversation')
    expect(request.max_output_tokens).toBe(8_192)
    expect(streamFactory.mock.calls[0]?.[1]).toEqual({ maxRetries: 0 })
    const canonicalCatalog = readFileSync(
      new URL('../../services/api/catalog/patient-profile.json', import.meta.url), 'utf8'
    )
    const parsedCatalog = JSON.parse(canonicalCatalog) as {
      patientProfileFields: string[]
      wholePersonContext: { fields: string[]; disclosureContextFields: string[]; currentCanonRule: string }
    }
    const setupInput = request.input?.[0]
    const scenarioInput = request.input?.[1]
    const catalogBlock = setupInput?.role === 'developer' ? setupInput.content[1] : undefined
    const educatorBlock = setupInput?.role === 'developer' ? setupInput.content[2] : undefined
    const selectedFocusBlock = setupInput?.role === 'developer' ? setupInput.content[3] : undefined
    expect(request.instructions).toBeUndefined()
    expect(request.prompt_cache_options).toEqual({ mode: 'explicit', ttl: '30m' })
    expect(setupInput?.role).toBe('developer')
    expect(setupInput?.role === 'developer' ? setupInput.content[0]?.text : '')
      .toContain('complete canonical patient-profile parameter catalog')
    expect(setupInput?.role === 'developer' ? setupInput.content[0]?.text : '')
      .toContain('Choose each displayed vital in the context of this patient’s age, pregnancy status, current presentation, relevant history, acuity, and established diagnosis')
    expect(setupInput?.role === 'developer' ? setupInput.content[0]?.text : '')
      .toContain('nulligravida is 0, primigravida is 1, and multigravida is 2 or more')
    expect(setupInput?.role === 'developer' ? setupInput.content[0]?.text : '')
      .toContain('if a fourth pregnancy is current, G4P2')
    expect(setupInput?.role === 'developer' ? setupInput.content[0]?.text : '')
      .toContain('Do not infer parity from live births, stillbirths, gravidity, or living-child counts')
    expect(setupInput?.role === 'developer' ? setupInput.content[0]?.text : '')
      .toContain('For numeric obstetric counts, negative means a value of 0; use known for a positive count')
    expect(catalogBlock?.text).toBe(`Complete canonical patient-profile parameter catalog (intact JSON):\n${canonicalCatalog}`)
    expect(parsedCatalog.patientProfileFields).toEqual(PATIENT_PROFILE_FIELDS)
    expect(parsedCatalog.wholePersonContext.fields).toEqual(PATIENT_CONTEXT_FIELDS)
    expect(parsedCatalog.wholePersonContext.disclosureContextFields).toEqual(PATIENT_DISCLOSURE_CONTEXT_FIELDS)
    expect(parsedCatalog.wholePersonContext.currentCanonRule).toContain('Unknown is invalid')
    expect(catalogBlock?.prompt_cache_breakpoint).toEqual({ mode: 'explicit' })
    expect(educatorBlock?.text).toContain('Approved OBGYN educator-input reference')
    expect(educatorBlock?.text).toContain('Endometriosis')
    expect(educatorBlock?.text).toContain('Mayo Clinic')
    expect(educatorBlock?.prompt_cache_breakpoint).toEqual({ mode: 'explicit' })
    expect(selectedFocusBlock?.text).toContain('Seed-selected primary case focus')
    expect(selectedFocusBlock?.text).toContain('diagnostics')
    expect(selectedFocusBlock?.text).toContain('modeled encounter relevance, not population incidence')
    expect((setupInput?.role === 'developer' ? setupInput.content[0]?.text.length ?? 0 : 0) +
      (catalogBlock?.text.length ?? 0) + (educatorBlock?.text.length ?? 0)).toBeGreaterThan(4096)
    expect(scenarioInput?.role).toBe('user')
    expect(scenarioInput?.role === 'user' ? scenarioInput.content : '')
      .toContain(`Stable scenario variation seed: ${'s'.repeat(43)}`)
    expect(request.text?.format).toEqual(expect.any(Object))
    expect(scenario.usage).toEqual({
      provider: 'openai', responseId: 'resp-1', model: 'gpt-6-luna', serviceTier: 'default',
      inputTokens: 20, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 30,
      totalTokens: 50, durationMs: expect.any(Number),
      pricingVersion: 'openai-api-pricing-2026-10-06', estimatedCostUsd: '0.000017000000'
    })
    expect(scenario.sourceContext).toEqual(expect.objectContaining({
      catalogId: 'obgyn-disorders',
      mode: 'primary_condition_reference_and_simulation_augmentation',
      approvalStatus: 'approved_for_gptmd_educator_input',
      sourceRevision: '2026-10-16',
      conditionCount: 138,
      routineCareRecordCount: 8,
      probabilityModelReviewedOn: '2026-10-15',
      selectedPrimaryCaseFocus: expect.any(String),
      estimateType: 'modeled encounter relevance, not population incidence',
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/)
    }))
    expect(timings).toEqual(['first_token', 'completed'])
    expect(deleted).toEqual(['setup-answer-key', 'setup-input'])
    expect(history).toEqual([])
  })

  it('reuses the same persisted variation seed when validation retries in a fresh Conversation', async () => {
    const seed = 'r'.repeat(43)
    let responseNumber = 0
    let conversationNumber = 0
    const recordProviderUsage = vi.fn(async () => undefined)
    const reservations = Array.from({ length: 2 }, () => ({
      settle: vi.fn().mockResolvedValue(undefined), hold: vi.fn().mockResolvedValue(undefined)
    }))
    let reservationIndex = 0
    const reserveProviderTokens = vi.fn(async () => reservations[reservationIndex++]!)
    const profile = completeScenarioProfileForSeed(seed)
    const { streamFactory, inputTokenCount } = createMockResponsesStream(() => {
      responseNumber += 1
      return {
        id: `response-${responseNumber}`, status: 'completed',
        output_text: responseNumber === 1 ? '{"invalid":true}' : JSON.stringify(profile),
        usage: {
          input_tokens: responseNumber === 1 ? 310 : 420,
          input_tokens_details: { cached_tokens: responseNumber === 1 ? 30 : 40 },
          output_tokens: responseNumber === 1 ? 12 : 24,
          total_tokens: responseNumber === 1 ? 322 : 444
        }
      }
    })
    const client = {
      conversations: {
        create: vi.fn(async () => ({ id: `conv-${++conversationNumber}` })),
        delete: vi.fn(async (id: string) => ({ id, deleted: true, object: 'conversation.deleted' })),
        items: {
          list: vi.fn(async function* () {}),
          delete: vi.fn(async () => ({ id: 'conv' }))
        }
      },
      responses: { inputTokens: { count: inputTokenCount }, stream: streamFactory }
    } as unknown as OpenAI

    const scenario = await generatePatientScenario(client, 'gpt-6-luna', {
      asOf: new Date('2026-10-01T00:00:00.000Z'), maxAttempts: 2, scenarioSeed: seed,
      recordProviderUsage,
      reserveProviderTokens
    })

    const responseInputs = streamFactory.mock.calls.map(([rawRequest]) => {
      const request = rawRequest as { input: unknown }
      return JSON.stringify(request.input)
    })
    expect(scenario.conversationId).toBe('conv-2')
    expect(client.conversations.delete).toHaveBeenCalledWith('conv-1')
    expect(recordProviderUsage).toHaveBeenCalledTimes(2)
    expect(reserveProviderTokens).toHaveBeenCalledTimes(2)
    expect(reserveProviderTokens).toHaveBeenNthCalledWith(1, 100, 8_192)
    expect(reserveProviderTokens).toHaveBeenNthCalledWith(2, 100, 8_192)
    expect(reservations[0]?.settle).toHaveBeenCalledWith('response-1', 322)
    expect(reservations[1]?.settle).toHaveBeenCalledWith('response-2', 444)
    expect(recordProviderUsage.mock.calls.map(([usage]) => usage)).toEqual([
      expect.objectContaining({
        responseId: 'response-1', inputTokens: 310, cachedInputTokens: 30,
        outputTokens: 12, totalTokens: 322, durationMs: expect.any(Number)
      }),
      expect.objectContaining({
        responseId: 'response-2', inputTokens: 420, cachedInputTokens: 40,
        outputTokens: 24, totalTokens: 444, durationMs: expect.any(Number)
      })
    ])
    expect(responseInputs).toHaveLength(2)
    expect(responseInputs[0]).not.toBe(responseInputs[1])
    expect(responseInputs[0]).toContain(`Stable scenario variation seed: ${seed}`)
    expect(responseInputs[1]).toContain('Correction for this retry: include the complete patientContext object')
    expect(responseInputs[1]).toContain('include every canonical history field exactly once and use no unknown status anywhere')
    expect(responseInputs[0]).toContain('no more than two distinct pain episodes across all causes')
    expect(responseInputs[0]).toContain('Keep each episode’s location, onset, quality, severity, pattern, duration, and provoking/relieving factors independent')
    expect(responseInputs[0]).toContain('fully author miscellaneousDetailsNos with the patient-specific associated symptoms')
    expect(responseInputs[0]).toContain('numberPregnanciesWithLiveBirth counts pregnancies resulting in one or more live-born infants')
    expect(responseInputs[0]).toContain('a multiple pregnancy counts once in the former and once per live-born infant in the latter')
    expect(responseInputs[0]).toContain('In this PP, parity (P) is the patient-reported number of completed prior pregnancies reaching 20 weeks or later')
    expect(responseInputs[0]).toContain('numberChildren is the current living-child count and must not be inferred from births')
  })

  it('keeps initializing sessions on the prior prompt version free of the newer educator catalog context', async () => {
    const profile = {
      fullName: 'Ari Nguyen', dateOfBirth: '1990-01-01', bodyType: 'average',
      reasonForVisit: 'Pelvic pain', diagnosis: 'Endometriosis', painHistoryStatus: 'absent', painEpisodes: [], history: [],
      vitalSigns: TEST_PATIENT_VITAL_SIGNS,
      physicalExamFindings: TEST_PATIENT_PHYSICAL_EXAM_FINDINGS,
      currentPregnancyStatus: 'unknown', currentMenopausalStatus: 'unknown',
      patientBeliefs: [], supportedExamFindings: [], supportedTestResults: [],
      persona: {
        mood: 'concerned', maturity: 'adult', verbosity: 'moderate',
        educationLevel: 'college', willingnessToDisclose: 'gradual'
      }
    }
    const { streamFactory, inputTokenCount } = createMockResponsesStream({
      id: 'resp-old-prompt', status: 'completed', output_text: JSON.stringify(profile)
    })
    const client = {
      conversations: {
        create: vi.fn().mockResolvedValue({ id: 'conv-old-prompt' }),
        items: { list: vi.fn(async function* () {}), delete: vi.fn() }
      },
      responses: { inputTokens: { count: inputTokenCount }, stream: streamFactory }
    } as unknown as OpenAI

    const scenario = await generatePatientScenario(client, 'gpt-6-luna', {
      promptVersion: 'patient-scenario-prompt-v14',
      scenarioSeed: 'o'.repeat(43), maxAttempts: 1
    })

    const request = streamFactory.mock.calls[0]?.[0] as { input: Array<{ role: string; content: unknown }> }
    expect(JSON.stringify(request.input[0]?.content)).not.toContain('Approved OBGYN educator-input reference')
    expect(scenario.sourceContext).toBeUndefined()
  })
})
