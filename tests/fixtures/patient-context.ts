import type { NonNullablePatientContext } from '../../services/api/src/patient-profile.ts'

const unknownContext = {
  state: 'unknown',
  detail: null,
  basis: null,
  interviewRelevance: null
} as const

export const TEST_PATIENT_CONTEXT = {
  developmentalLifeExperience: unknownContext,
  educationHistory: unknownContext,
  healthLiteracy: unknownContext,
  culturalReligiousLanguage: unknownContext,
  relationalFamily: unknownContext,
  socialResources: unknownContext,
  priorCare: unknownContext,
  currentHealth: unknownContext,
  traumaAfterEffects: unknownContext,
  moodAffect: unknownContext,
  communicationStyle: unknownContext,
  socialInteraction: unknownContext,
  psychosocialPatterns: unknownContext,
  disclosureContext: {
    privacy: unknownContext,
    fear: unknownContext,
    trust: unknownContext,
    stigma: unknownContext,
    powerDynamics: unknownContext,
    relationshipContext: unknownContext,
    perceivedSafety: unknownContext,
    responseToSensitiveApproach: unknownContext
  }
} satisfies NonNullablePatientContext
