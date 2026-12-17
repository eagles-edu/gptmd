import { describe, expect, it } from 'vitest'
import type { SessionTurn } from '../../services/api/src/session-contracts'
import { projectLearnerHistoryFacts } from '../../services/api/src/learner-history'

describe('projectLearnerHistoryFacts', () => {
  it('returns only history-phase facts explicitly disclosed to the learner', () => {
    const turnId = 'turn-1'
    const turn = {
      turnId,
      sequence: 1,
      phase: 'history',
      disclosedFactIds: ['fact-shared', 'pain-shared'],
      painDisclosures: [{ field: 'painQuality', painEpisodeId: 'pain-1', factId: 'pain-shared' }],
      patientReportedFacts: [
        {
          factId: 'fact-shared', field: 'medicalHistory', section: 'Medical history', value: 'Asthma',
          source: 'patient_reported', turnId, turnSequence: 1, recordedAt: '2026-12-14T00:00:00.000Z'
        },
        {
          factId: 'fact-private', field: 'allergies', section: 'Medical history', value: 'Penicillin',
          source: 'patient_reported', turnId, turnSequence: 1, recordedAt: '2026-12-14T00:00:00.000Z'
        }
      ],
      patientReportedPainFacts: [
        {
          factId: 'pain-shared', field: 'painQuality', painEpisodeId: 'pain-1', section: 'Symptoms', value: 'Cramping',
          source: 'patient_reported', turnId, turnSequence: 1, recordedAt: '2026-12-14T00:00:00.000Z'
        },
        {
          factId: 'pain-private', field: 'painSeverity0-10', painEpisodeId: 'pain-1', section: 'Symptoms', value: 8,
          source: 'patient_reported', turnId, turnSequence: 1, recordedAt: '2026-12-14T00:00:00.000Z'
        }
      ]
    } as SessionTurn

    const result = projectLearnerHistoryFacts([turn])

    expect(result).toEqual([
      {
        factId: 'fact-shared', turnId, turnSequence: 1, field: 'medicalHistory',
        section: 'Medical history', value: 'Asthma', painEpisodeId: null
      },
      {
        factId: 'pain-shared', turnId, turnSequence: 1, field: 'painQuality',
        section: 'Symptoms', value: 'Cramping', painEpisodeId: 'pain-1'
      }
    ])
  })

  it('does not include facts from assessment turns', () => {
    const turn = {
      turnId: 'assessment-turn',
      sequence: 2,
      phase: 'assessment',
      disclosedFactIds: ['fact-id'],
      painDisclosures: [],
      patientReportedFacts: [{
        factId: 'fact-id', field: 'medicalHistory', section: 'Medical history', value: 'Asthma',
        source: 'patient_reported', turnId: 'assessment-turn', turnSequence: 2,
        recordedAt: '2026-12-14T00:00:00.000Z'
      }],
      patientReportedPainFacts: []
    } as SessionTurn

    expect(projectLearnerHistoryFacts([turn])).toEqual([])
  })
})
