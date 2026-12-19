export type ReviewCaseFailure = {
  caseId: string
  group: string
  learnerQuestion: string | null
  error: unknown
  generatedOutput: unknown
  promptVersion: string
  policyVersion: string
  model: string
  cleanupStatus: string
}

/** Keep a rejected synthetic turn reviewable without retaining its full profile or transcript. */
export function createReviewCaseFailureRecord(input: ReviewCaseFailure): Record<string, unknown> {
  const output = input.generatedOutput && typeof input.generatedOutput === 'object'
    ? input.generatedOutput as Record<string, unknown>
    : undefined
  return {
    caseId: input.caseId,
    group: input.group,
    learnerQuestion: input.learnerQuestion,
    error: input.error instanceof Error ? input.error.message : String(input.error),
    ...(typeof output?.patientResponse === 'string' ? { patientResponse: output.patientResponse } : {}),
    ...(Array.isArray(output?.historyCoverage) ? { historyCoverage: output.historyCoverage } : {}),
    ...(Array.isArray(output?.disclosedHistoryFields) ? { disclosedHistoryFields: output.disclosedHistoryFields } : {}),
    promptVersion: input.promptVersion,
    policyVersion: input.policyVersion,
    model: input.model,
    validated: false,
    cleanupStatus: input.cleanupStatus
  }
}
