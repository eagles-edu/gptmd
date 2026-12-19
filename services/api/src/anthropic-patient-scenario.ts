import { z } from 'zod'
import { educatorCatalogScenarioSource } from './educator-input-catalog.ts'
import type { ProviderTokenReservation } from './provider-token-reservations.ts'
import { ANTHROPIC_HAIKU_FAILOVER_MODEL, type AnthropicMessagesClient } from './anthropic-messages.ts'
import {
  buildPatientScenarioPrompt,
  hasCompletePatientContext,
  isPatientScenarioConsistent,
  matchesSexualAbuseHistoryScenarioMix,
  patientScenarioUsesCompleteCanon,
  patientScenarioPromptUsesEducatorCatalog,
  patientScenarioUsesPreEncounterProvenance,
  patientScenarioUsesStructuredPatientContext,
  patientScenarioOutputSchema,
  parsePatientScenarioProfileForPrompt,
  PATIENT_SCENARIO_PROMPT_VERSION,
  PatientScenarioValidationError,
  PATIENT_SCENARIO_MAX_OUTPUT_TOKENS,
  type GeneratedPatientScenario,
  type PatientScenarioVersionPins
} from './patient-profile.ts'
import { estimateAnthropicHaiku55Cost } from './provider-cost.ts'
import type { ProviderUsageSample } from './session-contracts.ts'

export async function generateAnthropicPatientScenario(
  client: AnthropicMessagesClient,
  versions: PatientScenarioVersionPins,
  asOf: Date,
  scenarioSeed: string,
  recordProviderUsage?: (usage: ProviderUsageSample) => Promise<void>,
  reserveProviderTokens?: (inputTokens: number, outputTokenCap: number) => Promise<ProviderTokenReservation>
): Promise<GeneratedPatientScenario> {
  const prompt = buildPatientScenarioPrompt(versions.promptVersion, scenarioSeed)
  const request = {
    model: ANTHROPIC_HAIKU_FAILOVER_MODEL,
    system: prompt.instructions,
    messages: [{
      role: 'user' as const,
      content: `${prompt.references.join('\n\n')}\n\n${prompt.userMessage}`
    }],
    outputConfig: {
      format: {
        type: 'json_schema' as const,
        schema: z.toJSONSchema(patientScenarioOutputSchema(versions.promptVersion))
      }
    }
  }
  let addonTokensUsed = false

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const attemptRequest = attempt === 0 || !patientScenarioUsesStructuredPatientContext(versions.promptVersion)
      ? request
      : {
          ...request,
          messages: request.messages.map((message) => ({
            ...message,
          content: `${message.content}\n\nCorrection for this retry: include the complete patientContext object with every required field and a valid ${patientScenarioUsesCompleteCanon(versions.promptVersion) ? 'known or not_applicable state; include every canonical history field exactly once and use no unknown status anywhere in the profile' : 'known, unknown, or not_applicable state'}; omit the legacy persona object. Follow the server-selected sexualAbuseHistory assignment exactly. Keep after-effects patient-specific and do not infer symptoms or impairment.${patientScenarioUsesPreEncounterProvenance(versions.promptVersion)
            ? ' The profile is generated before the learner encounter: no current-encounter behavior can be observed yet. Use observed only when an explicitly described prior encounter directly witnessed the behavior. Do not use patient_reported for authored canon by phrasing it as "the patient says"; use established_scenario_fact for preferences and response patterns not elicited in an actual patient statement or documented history.'
            : ''}${versions.promptVersion === PATIENT_SCENARIO_PROMPT_VERSION
            ? ' Describe scenario-supported verbosity, directness/candor, personal elaboration, and characteristic wording within communicationStyle when established; keep it descriptive and separate from situational disclosure.'
            : ''}`
          }))
        }
    const inputTokens = await client.countInputTokens(attemptRequest)
    const reservation = await reserveProviderTokens?.(inputTokens, PATIENT_SCENARIO_MAX_OUTPUT_TOKENS)
    const startedAt = performance.now()
    let response
    try {
      response = await client.createMessage({ ...attemptRequest, maxTokens: PATIENT_SCENARIO_MAX_OUTPUT_TOKENS })
    } catch (error) {
      await reservation?.hold().catch(() => undefined)
      throw error
    }

    const inputCount = response.usage.input_tokens
    const outputCount = response.usage.output_tokens
    const totalTokens = inputCount + outputCount
    const cost = estimateAnthropicHaiku55Cost({
      model: response.model,
      inputTokens: inputCount,
      outputTokens: outputCount
    })
    const usage: ProviderUsageSample = {
      provider: 'anthropic',
      responseId: response.id,
      model: response.model,
      serviceTier: null,
      inputTokens: inputCount,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: outputCount,
      totalTokens,
      durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
      pricingVersion: cost?.pricingVersion ?? null,
      estimatedCostUsd: cost?.estimatedCostUsd ?? null
    }
    addonTokensUsed ||= await reservation?.settle(response.id, totalTokens) ?? false
    await recordProviderUsage?.(usage)

    if (response.stop_reason !== 'end_turn') continue
    const text = response.content.filter((part) => part.type === 'text')
      .map((part) => part.text ?? '').join('')
    try {
      const profile = parsePatientScenarioProfileForPrompt(versions.promptVersion, JSON.parse(text))
      if (
        !isPatientScenarioConsistent(profile, asOf) ||
        (patientScenarioUsesStructuredPatientContext(versions.promptVersion) &&
          (!hasCompletePatientContext(profile) || !matchesSexualAbuseHistoryScenarioMix(profile, scenarioSeed)))
      ) continue
      return {
        conversationId: null,
        provider: 'anthropic',
        responseId: response.id,
        profile,
        usage,
        addonTokensUsed,
        abandonedConversationIds: [],
        ...(patientScenarioPromptUsesEducatorCatalog(versions.promptVersion)
          ? { sourceContext: educatorCatalogScenarioSource(scenarioSeed) }
          : {})
      }
    } catch {
      continue
    }
  }

  throw new PatientScenarioValidationError([])
}
