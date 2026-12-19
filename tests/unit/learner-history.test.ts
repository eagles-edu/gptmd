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

  it('projects only known seed values whose matching field and seed ID were disclosed', () => {
    const scenarioId = 'scenario-1'
    const turn = {
      turnId: 'turn-seed',
      sequence: 3,
      phase: 'history',
      disclosedHistoryFields: ['patientConcern', 'allergies'],
      disclosedFactIds: [`seed:${scenarioId}:patientConcern`, 'seed:wrong:allergies'],
      patientReportedFacts: [],
      patientReportedPainFacts: [],
      painDisclosures: []
    } as SessionTurn
    const profile = {
      history: [
        { field: 'patientConcern', status: 'known', value: 'Worried about the pain.' },
        { field: 'allergies', status: 'known', value: 'No known allergies.' }
      ]
    } as never

    expect(projectLearnerHistoryFacts([turn], profile, scenarioId)).toEqual([{
      factId: `seed:${scenarioId}:patientConcern`,
      turnId: 'turn-seed',
      turnSequence: 3,
      field: 'patientConcern',
      section: 'Symptoms and menstrual history',
      value: 'Worried about the pain.',
      painEpisodeId: null
    }])
  })

  it('projects a seeded pain detail only when its episode-scoped seed ID was disclosed', () => {
    const scenarioId = 'scenario-pain'
    const factId = `seed:${scenarioId}:pain-1:painQuality`
    const turn = {
      turnId: 'turn-pain-seed',
      sequence: 4,
      phase: 'history',
      disclosedHistoryFields: [],
      disclosedFactIds: [],
      patientReportedFacts: [],
      patientReportedPainFacts: [],
      painDisclosures: [{ painEpisodeId: 'pain-1', field: 'painQuality', factId }]
    } as SessionTurn
    const profile = {
      history: [],
      painEpisodes: [{
        episodeId: 'pain-1', patientDescription: 'Pelvic pain', currentStatus: 'current',
        details: [{ field: 'painQuality', status: 'known', value: 'Aching.' }]
      }]
    } as never

    expect(projectLearnerHistoryFacts([turn], profile, scenarioId)).toEqual([{
      factId,
      turnId: 'turn-pain-seed',
      turnSequence: 4,
      field: 'painQuality',
      section: 'Symptoms and menstrual history',
      value: 'Aching.',
      painEpisodeId: 'pain-1'
    }])
  })
})
