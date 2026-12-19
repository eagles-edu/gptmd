import { LearnerHistoryFactSchema, type LearnerHistoryFact, type SessionTurn } from './session-contracts.ts'
import type { PatientScenarioProfile } from './patient-profile.ts'
import { PATIENT_PROFILE_FIELD_SECTIONS } from './patient-profile-sections.generated.ts'

/** Return only accepted scenario or patient-reported values explicitly disclosed to the learner. */
export function projectLearnerHistoryFacts(
  turns: SessionTurn[],
  profile?: PatientScenarioProfile,
  scenarioId?: string
): LearnerHistoryFact[] {
  const projected: LearnerHistoryFact[] = []

  for (const turn of turns) {
    if (turn.phase !== 'history') continue
    const disclosedIds = new Set(turn.disclosedFactIds ?? [])
    const disclosedPainIds = new Set((turn.painDisclosures ?? []).map((disclosure) => disclosure.factId))

    for (const fact of turn.patientReportedFacts ?? []) {
      if (!disclosedIds.has(fact.factId)) continue
      projected.push(LearnerHistoryFactSchema.parse({
        factId: fact.factId,
        turnId: turn.turnId,
        turnSequence: turn.sequence,
        field: fact.field,
        section: fact.section,
        value: fact.value,
        painEpisodeId: null
      }))
    }

    if (profile && scenarioId) {
      for (const [index, field] of (turn.disclosedHistoryFields ?? []).entries()) {
        const factId = turn.disclosedFactIds?.[index]
        if (factId !== `seed:${scenarioId}:${field}`) continue
        const entry = profile.history.find((candidate) => candidate.field === field)
        if (!entry || (entry.status !== 'known' && entry.status !== 'negative') || entry.value === null) continue
        projected.push(LearnerHistoryFactSchema.parse({
          factId,
          turnId: turn.turnId,
          turnSequence: turn.sequence,
          field,
          section: PATIENT_PROFILE_FIELD_SECTIONS[field],
          value: entry.value,
          painEpisodeId: null
        }))
      }
    }

    for (const fact of turn.patientReportedPainFacts ?? []) {
      if (!disclosedPainIds.has(fact.factId)) continue
      projected.push(LearnerHistoryFactSchema.parse({
        factId: fact.factId,
        turnId: turn.turnId,
        turnSequence: turn.sequence,
        field: fact.field,
        section: fact.section,
        value: fact.value,
        painEpisodeId: fact.painEpisodeId
      }))
    }

    if (profile && scenarioId) {
      for (const disclosure of turn.painDisclosures ?? []) {
        const episode = disclosure.painEpisodeId === null
          ? null
          : profile.painEpisodes.find((candidate) => candidate.episodeId === disclosure.painEpisodeId)
        const detail = episode?.details.find((candidate) => candidate.field === disclosure.field)
        const expectedFactId = disclosure.field === 'anyPain'
          ? `seed:${scenarioId}:${disclosure.painEpisodeId ?? 'no-pain'}:anyPain`
          : disclosure.painEpisodeId === null
            ? null
            : `seed:${scenarioId}:${disclosure.painEpisodeId}:${disclosure.field}`
        if (disclosure.factId !== expectedFactId) continue

        const value = disclosure.field === 'anyPain'
          ? episode?.patientDescription ?? (profile.painEpisodes.length === 0 ? 'No pain episodes reported.' : null)
          : detail && (detail.status === 'known' || detail.status === 'negative')
            ? detail.value
            : null
        if (value === null) continue
        projected.push(LearnerHistoryFactSchema.parse({
          factId: disclosure.factId,
          turnId: turn.turnId,
          turnSequence: turn.sequence,
          field: disclosure.field,
          section: PATIENT_PROFILE_FIELD_SECTIONS[disclosure.field],
          value,
          painEpisodeId: disclosure.painEpisodeId
        }))
      }
    }
  }

  return projected.sort((left, right) => left.turnSequence - right.turnSequence || left.field.localeCompare(right.field))
}
