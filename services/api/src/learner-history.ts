import { LearnerHistoryFactSchema, type LearnerHistoryFact, type SessionTurn } from './session-contracts.ts'

/** Return only accepted patient-reported values whose fact IDs were disclosed to the learner. */
export function projectLearnerHistoryFacts(turns: SessionTurn[]): LearnerHistoryFact[] {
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
  }

  return projected.sort((left, right) => left.turnSequence - right.turnSequence || left.field.localeCompare(right.field))
}
