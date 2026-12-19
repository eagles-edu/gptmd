import {
  CompletePatientScenarioProfileSchema,
  PATIENT_CONTEXT_FIELDS,
  PATIENT_DISCLOSURE_CONTEXT_FIELDS,
  PATIENT_SCENARIO_SCHEMA_VERSION
} from './patient-profile.ts'

/** Validate a current live setup without retaining its private patient profile. */
export function summarizeCurrentPatientScenario(profileValue: unknown, schemaVersion: number): Record<string, unknown> {
  if (schemaVersion !== PATIENT_SCENARIO_SCHEMA_VERSION) {
    throw new Error(`Current patient-scenario verification requires schema ${PATIENT_SCENARIO_SCHEMA_VERSION}.`)
  }
  const profile = CompletePatientScenarioProfileSchema.parse(profileValue)
  const provenance: Record<string, { state: string; basis: string | null }> = {}
  for (const dimension of PATIENT_CONTEXT_FIELDS) {
    const record = profile.patientContext[dimension]
    provenance[dimension] = { state: record.state, basis: record.basis }
  }
  for (const dimension of PATIENT_DISCLOSURE_CONTEXT_FIELDS) {
    const record = profile.patientContext.disclosureContext[dimension]
    provenance[`disclosureContext.${dimension}`] = { state: record.state, basis: record.basis }
  }
  return {
    completePatientCanonValidated: true,
    patientScenarioSchemaVersion: schemaVersion,
    individualityContextStates: {
      currentHealth: profile.patientContext.currentHealth.state,
      traumaAfterEffects: profile.patientContext.traumaAfterEffects.state
    },
    patientContextProvenance: provenance
  }
}
