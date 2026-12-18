import { describe, expect, it } from 'vitest'
import { createReviewCaseFailureRecord } from '../../scripts/patient-individuality-review-report.ts'

describe('patient individuality review failure reports', () => {
  it('retains the failing case, response, validation fields, and cleanup result without profile data', () => {
    const record = createReviewCaseFailureRecord({
      caseId: 'R',
      group: 'social-interaction-pair',
      learnerQuestion: 'How would you like us to begin our conversation?',
      error: new Error('Patient turn covers or discloses a history field outside the matched learner cue'),
      generatedOutput: {
        patientResponse: 'I can start with what brought me in.',
        historyCoverage: ['patientConcern'],
        disclosedHistoryFields: ['patientConcern'],
        proposedFacts: [],
        fullPatientProfile: { fullName: 'Synthetic patient profile that must not be retained' }
      },
      promptVersion: 'patient-turn-prompt-v18',
      policyVersion: 'patient-turn-policy-v15',
      model: 'gpt-6-luna',
      cleanupStatus: 'deleted'
    })

    expect(record).toMatchObject({
      caseId: 'R',
      learnerQuestion: 'How would you like us to begin our conversation?',
      error: 'Patient turn covers or discloses a history field outside the matched learner cue',
      patientResponse: 'I can start with what brought me in.',
      historyCoverage: ['patientConcern'],
      disclosedHistoryFields: ['patientConcern'],
      validated: false,
      cleanupStatus: 'deleted'
    })
    expect(record).not.toHaveProperty('proposedFacts')
    expect(record).not.toHaveProperty('fullPatientProfile')
  })
})
