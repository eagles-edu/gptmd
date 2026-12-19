import { describe, expect, it } from 'vitest'
import {
  OBSTETRIC_COUNT_FIELDS,
  PATIENT_CONTEXT_FIELDS,
  PATIENT_DISCLOSURE_CONTEXT_FIELDS,
  PATIENT_HISTORY_FIELDS
} from '../../services/api/src/patient-profile.ts'
import { summarizeCurrentPatientScenario } from '../../services/api/src/current-scenario-review.ts'
import { TEST_PATIENT_PHYSICAL_EXAM_FINDINGS, TEST_PATIENT_VITAL_SIGNS } from '../fixtures/patient-vital-signs.ts'

function completeProfile() {
  const numericFields = new Set<string>(OBSTETRIC_COUNT_FIELDS)
  const contextRecord = (name: string) => ({
    state: 'known',
    detail: `Individually authored synthetic detail for ${name}.`,
    basis: 'established_scenario_fact',
    interviewRelevance: `Use ${name} only when relevant to the learner's question.`
  })
  return {
    fullName: 'Synthetic Patient',
    dateOfBirth: '1984-06-01',
    bodyType: 'average',
    reasonForVisit: 'Irregular periods',
    diagnosis: null,
    painHistoryStatus: 'absent',
    painEpisodes: [],
    history: PATIENT_HISTORY_FIELDS.map((field) => ({
      field,
      status: 'negative',
      value: numericFields.has(field) ? 0 : `No ${field} history or use.`
    })),
    vitalSigns: TEST_PATIENT_VITAL_SIGNS,
    physicalExamFindings: TEST_PATIENT_PHYSICAL_EXAM_FINDINGS,
    currentPregnancyStatus: 'not_pregnant',
    currentMenopausalStatus: 'not_menopausal',
    patientBeliefs: [],
    supportedExamFindings: [],
    supportedTestResults: [],
    patientContext: {
      ...Object.fromEntries(PATIENT_CONTEXT_FIELDS
        .filter((field) => field !== 'disclosureContext')
        .map((field) => [field, contextRecord(field)])),
      disclosureContext: Object.fromEntries(
        PATIENT_DISCLOSURE_CONTEXT_FIELDS.map((field) => [field, contextRecord(`disclosureContext.${field}`)])
      )
    }
  }
}

describe('current live patient-scenario review', () => {
  it('accepts only the current schema and summarizes completeness without returning private profile data', () => {
    const summary = summarizeCurrentPatientScenario(completeProfile(), 11)

    expect(summary).toMatchObject({
      completePatientCanonValidated: true,
      patientScenarioSchemaVersion: 11,
      individualityContextStates: { currentHealth: 'known', traumaAfterEffects: 'known' }
    })
    expect(Object.keys(summary.patientContextProvenance as object)).toHaveLength(
      PATIENT_CONTEXT_FIELDS.length + PATIENT_DISCLOSURE_CONTEXT_FIELDS.length
    )
    expect(summary).not.toHaveProperty('fullName')
    expect(summary).not.toHaveProperty('history')
  })

  it('rejects the former schema-9 contract and profiles with unresolved whole-person fields', () => {
    expect(() => summarizeCurrentPatientScenario(completeProfile(), 9)).toThrow('requires schema 11')
    const incomplete = completeProfile()
    incomplete.patientContext.moodAffect = {
      state: 'unknown', detail: null, basis: null, interviewRelevance: null
    }
    expect(() => summarizeCurrentPatientScenario(incomplete, 11)).toThrow()
  })
})
