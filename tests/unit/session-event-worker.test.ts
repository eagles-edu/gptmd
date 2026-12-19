import type { Pool, PoolClient } from 'pg'
import { describe, expect, it, vi } from 'vitest'
import { createSessionEventWorker, type SessionEventWorkerMetrics } from '../../services/api/src/session-event-worker.ts'
import type { ProviderUsageSample } from '../../services/api/src/session-contracts.ts'

const sessionId = 's'.repeat(43)
const turn = {
  turnId: 'turn-1', sessionId, provider: 'openai', sequence: 1,
  acceptedAt: '2026-10-01T00:01:00.000Z', phase: 'history', learnerMessage: 'What brings you in?',
  versions: {
    promptVersion: 'patient-turn-prompt-v10', modelVersion: 'gpt-6-luna',
    schemaVersion: 4, policyVersion: 'patient-turn-policy-v11', rubricVersion: null
  },
  learnerModality: 'typed', patientResponse: 'I have pelvic pain.', patientReportedFacts: [], historyCoverage: [],
  patientReportedPainFacts: [],
  painHistoryCoverage: [],
  painDisclosures: [],
  disclosedHistoryFields: [], disclosedFactIds: [], historyCoverageState: [], clinicalActions: []
}
const event = {
  eventId: turn.turnId, sessionId, sequence: turn.sequence, eventOrdinal: 0, eventType: 'accepted_turn',
  occurredAt: turn.acceptedAt, providerUsage: [], payload: turn
} as const
const terminalEvent = {
  eventId: 'terminal-1', sessionId, sequence: 1, eventOrdinal: 0, eventType: 'terminal',
  occurredAt: '2026-10-01T00:02:00.000Z',
  payload: {
    eventId: 'terminal-1', sessionId, outcome: 'cancelled',
    occurredAt: '2026-10-01T00:02:00.000Z', reason: 'Learner ended the visit', finalTurnSequence: 0
  }
} as const

function usageSample(
  responseId: string,
  inputTokens: number,
  cachedInputTokens: number,
  outputTokens: number,
  durationMs: number,
  provider: ProviderUsageSample['provider'] = 'openai'
): ProviderUsageSample {
  return {
    provider,
    responseId, model: provider === 'anthropic' ? 'claude-haiku-5-5' : 'gpt-6-luna', serviceTier: null,
    inputTokens, cachedInputTokens, cacheWriteTokens: 0,
    outputTokens, totalTokens: inputTokens + outputTokens, durationMs,
    pricingVersion: null, estimatedCostUsd: null
  }
}

function workerHarness(options: {
  existing?: boolean
  existingUsage?: Array<{
    provider: string
    provider_response_id: string
    model_id: string | null
    service_tier: string | null
    input_tokens: number
    cached_input_tokens: number
    cache_write_tokens: number
    output_tokens: number
    total_tokens: number
    estimated_cost_usd: string | null
    pricing_version: string | null
    duration_ms: number
  }>
  existingProviderUsage?: Array<{
    session_id: string
    operation: string
    model_id: string | null
    service_tier: string | null
    input_tokens: number
    cached_input_tokens: number
    cache_write_tokens: number
    output_tokens: number
    total_tokens: number
    estimated_cost_usd: string | null
    pricing_version: string | null
    duration_ms: number | null
    occurred_at: Date
  }>
  existingAudit?: { session_id: string; turn_id_hash: string; event_type: string; attempt_count: number; occurred_at: Date }
  existingScenarioAudit?: {
    session_id: string; generation_id_hash: string; response_id_hash: string | null;
    event_type: string; failure_stage: string | null; attempt_count: number; occurred_at: Date
  }
  existingArchiveJob?: { terminal_event_id: string }
  pendingExpiryOutbox?: boolean
  noStreamEvent?: boolean
  failExpiryApply?: boolean
  failInsert?: boolean
  failDraftDelete?: boolean
  failArchiveJob?: boolean
  failUsageInsert?: boolean
  streamEvent?: unknown
  prior?: { sequence: number; event_ordinal: number }
  workerOptions?: {
    metricsIntervalMs?: number
    onError?: (error: unknown) => void
    onMetrics?: (metrics: SessionEventWorkerMetrics) => void
  }
} = {}) {
  const order: string[] = []
  let terminalExpiryOutboxExists = Boolean(options.pendingExpiryOutbox || (options.existing &&
    (options.streamEvent as { eventType?: string } | undefined)?.eventType === 'terminal'))
  let terminalExpiryApplied = false
  const terminalExpiryAt = new Date(Date.parse(terminalEvent.payload.occurredAt) + 20 * 60 * 1000)
  const streamEventValue = options.streamEvent ?? event
  const streamEventRecord = streamEventValue as Record<string, unknown>
  const streamEvent = JSON.stringify(streamEventValue)
  const redis = {
    isOpen: true,
    connect: vi.fn(),
    sendCommand: vi.fn(async (command: string[]) => {
      if (command[0] === 'XGROUP') return 'OK'
      if (command[0] === 'XAUTOCLAIM') return ['0-0', [], []]
      if (command[0] === 'XREADGROUP') {
        if (options.noStreamEvent) return []
        return [['gptmd:session-events', [['1-0', ['event', streamEvent]]]]]
      }
      if (command[0] === 'EVAL') {
        if (command[1]?.includes('XACK')) {
          order.push('ack-delete')
          return [1, 1]
        }
        order.push('apply-expiry')
        if (options.failExpiryApply) throw new Error('Redis expiry unavailable')
        expect(command.slice(3, 6)).toEqual([
          `gptmd:session:${sessionId}`, 'gptmd:patient:patient-profile-1', `gptmd:retries:${sessionId}`
        ])
        expect(command[6]).toBe(String(terminalExpiryAt.getTime()))
        return 3
      }
      if (command[0] === 'XINFO' && command[1] === 'GROUPS') {
        return [[
          'name', 'gptmd-session-history', 'consumers', 1, 'pending', 2,
          'last-delivered-id', '1700000001000-0', 'entries-read', 2, 'lag', 3
        ]]
      }
      if (command[0] === 'XPENDING') return [2, '1700000000000-0', '1700000001000-0', []]
      throw new Error(`Unexpected Redis command: ${command[0]}`)
    })
  }
  const query = vi.fn(async (sql: string, values?: unknown[]) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      order.push(sql.toLowerCase())
      return { rows: [], rowCount: 0 }
    }
    if (sql.includes('SELECT status, tenant_id, subject_id FROM app_sessions')) {
      return { rows: [{ status: 'ready', tenant_id: 'tenant-a', subject_id: 'learner-a' }], rowCount: 1 }
    }
    if (sql.includes('SELECT tenant_id, subject_id FROM app_sessions')) {
      return { rows: [{ tenant_id: 'tenant-a', subject_id: 'learner-a' }], rowCount: 1 }
    }
    if (sql.includes('FROM session_turn_audits WHERE audit_id')) {
      return { rows: options.existingAudit ? [options.existingAudit] : [], rowCount: options.existingAudit ? 1 : 0 }
    }
    if (sql.includes('FROM session_scenario_generation_audits WHERE audit_id')) {
      return {
        rows: options.existingScenarioAudit ? [options.existingScenarioAudit] : [],
        rowCount: options.existingScenarioAudit ? 1 : 0
      }
    }
    if (sql.includes('SELECT sequence, event_ordinal, event_type, occurred_at')) {
      return options.existing
        ? { rows: [{
            sequence: Number(streamEventRecord.sequence ?? 1),
            event_ordinal: Number(streamEventRecord.eventOrdinal ?? 0),
            event_type: String(streamEventRecord.eventType ?? 'accepted_turn'),
            occurred_at: new Date(String(streamEventRecord.occurredAt ?? turn.acceptedAt)),
            payload_matches: true
          }], rowCount: 1 }
        : { rows: [], rowCount: 0 }
    }
    if (sql.includes('SELECT terminal_event_id FROM session_archive_jobs')) {
      return { rows: options.existingArchiveJob ? [options.existingArchiveJob] : [{ terminal_event_id: 'terminal-1' }], rowCount: 1 }
    }
    if (sql.includes('SELECT sequence, event_ordinal FROM session_events')) {
      return { rows: options.prior ? [options.prior] : [], rowCount: options.prior ? 1 : 0 }
    }
    if (sql.includes('FROM provider_usage WHERE session_id')) {
      return { rows: options.existingUsage ?? [], rowCount: options.existingUsage?.length ?? 0 }
    }
    if (sql.includes('FROM provider_usage WHERE provider = $1')) {
      return { rows: options.existingProviderUsage ?? [], rowCount: options.existingProviderUsage?.length ?? 0 }
    }
    if (sql.includes('INSERT INTO provider_usage')) {
      if (options.failUsageInsert) throw new Error('usage database unavailable')
      order.push('insert-usage')
      expect(values?.[1]).toBe(sessionId)
      return { rows: [], rowCount: 1 }
    }
    if (sql.includes('INSERT INTO session_events')) {
      if (options.failInsert) throw new Error('database unavailable')
      order.push('insert')
      expect(values?.[1]).toBe(sessionId)
      return { rows: [], rowCount: 1 }
    }
    if (sql.includes('INSERT INTO session_turn_audits')) {
      if (options.failInsert) throw new Error('database unavailable')
      order.push('insert-audit')
      expect(values?.[1]).toBe(sessionId)
      return { rows: [], rowCount: 1 }
    }
    if (sql.includes('INSERT INTO session_scenario_generation_audits')) {
      if (options.failInsert) throw new Error('database unavailable')
      order.push('insert-scenario-audit')
      expect(values?.[1]).toBe(sessionId)
      return { rows: [], rowCount: 1 }
    }
    if (sql.includes('INSERT INTO session_outcomes')) {
      order.push('insert-outcome')
      return { rows: [], rowCount: 1 }
    }
    if (sql.includes('INSERT INTO session_expiry_outbox')) {
      order.push('insert-expiry-outbox')
      expect(values).toEqual([sessionId, terminalEvent.eventId, terminalEvent.payload.occurredAt])
      terminalExpiryOutboxExists = true
      return { rows: [], rowCount: 1 }
    }
    if (sql.includes('SELECT expires_at FROM session_expiry_outbox')) {
      order.push('read-expiry-deadline')
      return { rows: [{ expires_at: terminalExpiryAt }], rowCount: 1 }
    }
    if (sql.includes('DELETE FROM app_assessment_drafts')) {
      if (options.failDraftDelete) throw new Error('assessment draft database unavailable')
      order.push('delete-draft')
      expect(values).toEqual([sessionId])
      return { rows: [], rowCount: 1 }
    }
    if (sql.includes('INSERT INTO session_archive_jobs')) {
      if (options.failArchiveJob) throw new Error('archive queue database unavailable')
      order.push('insert-archive-job')
      return { rows: [], rowCount: 1 }
    }
    if (sql.includes('UPDATE app_sessions')) return { rows: [], rowCount: 1 }
    throw new Error(`Unexpected PostgreSQL query: ${sql}`)
  })
  const client = { query, release: vi.fn() } as unknown as PoolClient
  const pool = {
    connect: vi.fn(async () => client),
    query: vi.fn(async (sql: string, values?: unknown[]) => {
      if (sql.includes('FROM session_expiry_outbox')) {
        if (!terminalExpiryOutboxExists || terminalExpiryApplied) return { rows: [], rowCount: 0 }
        order.push('read-expiry-outbox')
        return {
          rows: [{
            session_id: sessionId,
            terminal_event_id: terminalEvent.eventId,
            patient_profile_id: 'patient-profile-1',
            expires_at: terminalExpiryAt
          }], rowCount: 1
        }
      }
      if (sql.includes('UPDATE session_expiry_outbox')) {
        order.push('mark-expiry-applied')
        expect(values).toEqual([sessionId, terminalEvent.eventId])
        terminalExpiryApplied = true
        return { rows: [], rowCount: 1 }
      }
      throw new Error(`Unexpected PostgreSQL pool query: ${sql}`)
    })
  } as unknown as Pool
  const worker = createSessionEventWorker(redis, pool, {
    consumerName: 'test-worker', blockMs: 1, ...options.workerOptions
  })
  return { worker, order, redis, query, client }
}

describe('PostgreSQL session event worker', () => {
  it('reports stream backlog, oldest pending age, and persistence lag without event content', async () => {
    const onMetrics = vi.fn()
    const harness = workerHarness({ workerOptions: { metricsIntervalMs: 0, onMetrics } })

    await expect(harness.worker.processOnce()).resolves.toBe(1)

    expect(onMetrics).toHaveBeenCalledWith(expect.objectContaining({
      processedEvents: 1,
      pendingEvents: 2,
      undeliveredEvents: 3,
      backlogEvents: 5,
      oldestPendingAgeMs: expect.any(Number),
      maxPersistenceLagMs: expect.any(Number)
    }))
    const metrics = onMetrics.mock.calls[0]?.[0]
    expect(metrics?.oldestPendingAgeMs).toBeGreaterThan(0)
    expect(metrics).not.toHaveProperty('sessionId')
    expect(JSON.stringify(metrics)).not.toContain('Pelvic pain')
  })

  it('keeps persistence and acknowledgement successful when the metrics observer fails', async () => {
    const onError = vi.fn()
    const onMetrics = vi.fn(() => { throw new Error('metrics sink unavailable') })
    const harness = workerHarness({ workerOptions: { metricsIntervalMs: 0, onMetrics, onError } })

    await expect(harness.worker.processOnce()).resolves.toBe(1)

    expect(harness.order).toEqual(['begin', 'insert', 'commit', 'ack-delete'])
    const ackDeleteCall = harness.redis.sendCommand.mock.calls.find(([command]) => command[0] === 'EVAL')?.[0]
    expect(ackDeleteCall).toEqual([
      'EVAL', expect.stringContaining("redis.call('XACK'"), '1',
      'gptmd:session-events', 'gptmd-session-history', '1-0'
    ])
    const ackDeleteScript = ackDeleteCall?.[1] ?? ''
    expect(ackDeleteScript).toContain("redis.call('XDEL'")
    expect(ackDeleteScript.indexOf('XACK')).toBeLessThan(ackDeleteScript.indexOf('XDEL'))
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'metrics sink unavailable' }))
  })

  it('commits accepted history before atomically acknowledging and trimming its stream entry', async () => {
    const harness = workerHarness()

    await expect(harness.worker.processOnce()).resolves.toBe(1)

    expect(harness.order).toEqual(['begin', 'insert', 'commit', 'ack-delete'])
    expect(harness.client.release).toHaveBeenCalledOnce()
  })

  it('commits terminal state and one archive job before acknowledging the terminal event', async () => {
    const harness = workerHarness({ streamEvent: terminalEvent })

    await expect(harness.worker.processOnce()).resolves.toBe(1)

    expect(harness.order).toEqual([
      'begin', 'insert', 'insert-outcome', 'insert-expiry-outbox', 'read-expiry-deadline',
      'delete-draft', 'insert-archive-job', 'commit', 'read-expiry-outbox', 'apply-expiry',
      'mark-expiry-applied', 'ack-delete'
    ])
    expect(harness.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO session_archive_jobs'), [
      sessionId, terminalEvent.eventId
    ])
    expect(harness.client.release).toHaveBeenCalledOnce()
  })

  it('leaves terminal events pending when archive-job persistence fails', async () => {
    const harness = workerHarness({ streamEvent: terminalEvent, failArchiveJob: true })

    await expect(harness.worker.processOnce()).rejects.toThrow('archive queue database unavailable')

    expect(harness.order).toEqual([
      'begin', 'insert', 'insert-outcome', 'insert-expiry-outbox', 'read-expiry-deadline', 'delete-draft', 'rollback'
    ])
    expect(harness.redis.sendCommand.mock.calls.filter(([command]) => command[0] === 'EVAL')).toHaveLength(0)
  })

  it('repairs a missing archive job when a terminal event is redelivered', async () => {
    const harness = workerHarness({ streamEvent: terminalEvent, existing: true })

    await expect(harness.worker.processOnce()).resolves.toBe(1)

    expect(harness.order).toEqual([
      'begin', 'delete-draft', 'insert-archive-job', 'insert-expiry-outbox', 'read-expiry-deadline',
      'commit', 'read-expiry-outbox', 'apply-expiry', 'mark-expiry-applied', 'ack-delete'
    ])
    expect(harness.query).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO session_outcomes'), expect.anything())
  })

  it('keeps a terminal event pending until Redis expiry reconciliation succeeds', async () => {
    const options = {
      streamEvent: terminalEvent,
      existing: true,
      existingArchiveJob: { terminal_event_id: terminalEvent.eventId },
      failExpiryApply: true
    }
    const harness = workerHarness(options)

    await expect(harness.worker.processOnce()).rejects.toThrow('Redis expiry unavailable')
    expect(harness.order).toEqual([
      'begin', 'delete-draft', 'insert-archive-job', 'insert-expiry-outbox', 'read-expiry-deadline',
      'commit', 'read-expiry-outbox', 'apply-expiry'
    ])
    expect(harness.order).not.toContain('mark-expiry-applied')
    expect(harness.order).not.toContain('ack-delete')

    options.failExpiryApply = false
    await expect(harness.worker.processOnce()).resolves.toBe(1)
    expect(harness.order.slice(-4)).toEqual([
      'read-expiry-outbox', 'apply-expiry', 'mark-expiry-applied', 'ack-delete'
    ])
  })

  it('replays a pending PostgreSQL expiry outbox row when its stream event is absent', async () => {
    const harness = workerHarness({ pendingExpiryOutbox: true, noStreamEvent: true })

    await expect(harness.worker.processOnce()).resolves.toBe(0)

    expect(harness.order).toEqual(['read-expiry-outbox', 'apply-expiry', 'mark-expiry-applied'])
    expect(harness.redis.sendCommand.mock.calls.filter(([command]) => command[0] === 'EVAL')).toHaveLength(1)
  })

  it('removes an assessment draft when a cancellation event is redelivered', async () => {
    const harness = workerHarness({
      streamEvent: terminalEvent,
      existing: true,
      existingArchiveJob: { terminal_event_id: terminalEvent.eventId }
    })

    await expect(harness.worker.processOnce()).resolves.toBe(1)

    expect(harness.order).toEqual([
      'begin', 'delete-draft', 'insert-archive-job', 'insert-expiry-outbox', 'read-expiry-deadline',
      'commit', 'read-expiry-outbox', 'apply-expiry', 'mark-expiry-applied', 'ack-delete'
    ])
    expect(harness.query).toHaveBeenCalledWith(
      expect.stringMatching(/DELETE FROM app_assessment_drafts/),
      [sessionId]
    )
  })

  it('keeps a cancellation event pending when assessment draft cleanup fails', async () => {
    const harness = workerHarness({ streamEvent: terminalEvent, failDraftDelete: true })

    await expect(harness.worker.processOnce()).rejects.toThrow('assessment draft database unavailable')

    expect(harness.order).toEqual([
      'begin', 'insert', 'insert-outcome', 'insert-expiry-outbox', 'read-expiry-deadline', 'rollback'
    ])
    expect(harness.redis.sendCommand.mock.calls.filter(([command]) => command[0] === 'EVAL')).toHaveLength(0)
  })

  it('keeps a terminal retry pending if its archive job points to a different terminal event', async () => {
    const harness = workerHarness({
      streamEvent: terminalEvent,
      existing: true,
      existingArchiveJob: { terminal_event_id: 'different-terminal' }
    })

    await expect(harness.worker.processOnce()).rejects.toThrow('different terminal event')

    expect(harness.order).toEqual(['begin', 'delete-draft', 'insert-archive-job', 'rollback'])
    expect(harness.redis.sendCommand.mock.calls.filter(([command]) => command[0] === 'EVAL')).toHaveLength(0)
  })

  it('acknowledges a PostgreSQL duplicate after verifying its saved payload', async () => {
    const harness = workerHarness({ existing: true })

    await expect(harness.worker.processOnce()).resolves.toBe(1)

    expect(harness.order).toEqual(['begin', 'commit', 'ack-delete'])
    expect(harness.query).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO session_events'), expect.anything())
  })

  it('persists provider token usage atomically with accepted history before acknowledgement', async () => {
    const usage = usageSample('resp-private', 120, 20, 30, 842)
    const harness = workerHarness({ streamEvent: { ...event, providerUsage: [usage] } })

    await expect(harness.worker.processOnce()).resolves.toBe(1)

    expect(harness.order).toEqual(['begin', 'insert', 'insert-usage', 'commit', 'ack-delete'])
    expect(harness.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO provider_usage'), [
      expect.any(String), sessionId, 'tenant-a', 'learner-a', turn.turnId, 'openai', 'resp-private',
      'gpt-6-luna', null, 120, 20, 0, 30, 150, null, null, 842, turn.acceptedAt
    ])
    const persistedTurn = harness.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO session_events'))?.[1]?.[6]
    expect(JSON.parse(String(persistedTurn))).toEqual(turn)
    expect(String(persistedTurn)).not.toContain('resp-private')
  })

  it('persists Anthropic usage under its own provider identity', async () => {
    const usage = usageSample('msg-private', 120, 0, 30, 842, 'anthropic')
    const harness = workerHarness({ streamEvent: { ...event, providerUsage: [usage] } })

    await expect(harness.worker.processOnce()).resolves.toBe(1)

    expect(harness.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO provider_usage'), [
      expect.any(String), sessionId, 'tenant-a', 'learner-a', turn.turnId, 'anthropic', 'msg-private',
      'claude-haiku-5-5', null, 120, 0, 0, 30, 150, null, null, 842, turn.acceptedAt
    ])
  })

  it('accepts legacy usage events without a provider and attributes them to OpenAI', async () => {
    const { provider: _provider, ...legacyUsage } = usageSample('resp-legacy', 120, 20, 30, 842)
    const harness = workerHarness({ streamEvent: {
      ...event,
      providerUsage: [legacyUsage]
    } })

    await expect(harness.worker.processOnce()).resolves.toBe(1)

    expect(harness.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO provider_usage'), [
      expect.any(String), sessionId, 'tenant-a', 'learner-a', turn.turnId, 'openai', 'resp-legacy',
      'gpt-6-luna', null, 120, 20, 0, 30, 150, null, null, 842, turn.acceptedAt
    ])
  })

  it('verifies saved provider usage on duplicate delivery instead of counting it twice', async () => {
    const usage = usageSample('resp-private', 120, 20, 30, 842)
    const harness = workerHarness({
      existing: true,
      streamEvent: { ...event, providerUsage: [usage] },
      existingUsage: [{
        provider: 'openai',
        provider_response_id: usage.responseId, model_id: usage.model, service_tier: usage.serviceTier,
        input_tokens: usage.inputTokens, cached_input_tokens: usage.cachedInputTokens,
        cache_write_tokens: usage.cacheWriteTokens, output_tokens: usage.outputTokens,
        total_tokens: usage.totalTokens, estimated_cost_usd: usage.estimatedCostUsd,
        pricing_version: usage.pricingVersion, duration_ms: usage.durationMs
      }]
    })

    await expect(harness.worker.processOnce()).resolves.toBe(1)

    expect(harness.order).toEqual(['begin', 'commit', 'ack-delete'])
    expect(harness.query).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO provider_usage'), expect.anything())
  })

  it('keeps mismatched usage on a duplicate event pending for diagnosis', async () => {
    const harness = workerHarness({
      existing: true,
      streamEvent: { ...event, providerUsage: [usageSample('resp-private', 120, 20, 30, 842)] }
    })

    await expect(harness.worker.processOnce()).rejects.toThrow('different provider usage')

    expect(harness.order).toEqual(['begin', 'rollback'])
    expect(harness.redis.sendCommand.mock.calls.filter(([command]) => command[0] === 'EVAL')).toHaveLength(0)
  })

  it('persists setup-generation usage without adding it to clinical session history', async () => {
    const usage = usageSample('resp-setup', 900, 0, 300, 3420)
    const streamEvent = {
      eventId: 'usage_79f9b28a', sessionId, eventType: 'provider_usage',
      operation: 'scenario_generation', occurredAt: turn.acceptedAt, usage
    }
    const harness = workerHarness({ streamEvent })

    await expect(harness.worker.processOnce()).resolves.toBe(1)

    expect(harness.order).toEqual(['begin', 'insert-usage', 'commit', 'ack-delete'])
    expect(harness.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO provider_usage'), [
      expect.any(String), sessionId, 'tenant-a', 'learner-a', 'openai', 'scenario_generation',
      'resp-setup', 'gpt-6-luna', null, 900, 0, 0, 300, 1200, null, null, 3420, turn.acceptedAt
    ])
    expect(harness.query).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO session_events'), expect.anything())
  })

  it('acknowledges setup-usage retries only when the stored provider row matches', async () => {
    const usage = usageSample('resp-setup', 900, 0, 300, 3420)
    const streamEvent = {
      eventId: 'usage_79f9b28a', sessionId, eventType: 'provider_usage',
      operation: 'scenario_generation', occurredAt: turn.acceptedAt, usage
    }
    const harness = workerHarness({
      streamEvent,
      existingProviderUsage: [{
        session_id: sessionId, operation: 'scenario_generation', model_id: usage.model,
        service_tier: usage.serviceTier, input_tokens: 900, cached_input_tokens: 0,
        cache_write_tokens: 0, output_tokens: 300, total_tokens: 1200,
        estimated_cost_usd: null, pricing_version: null,
        duration_ms: 3420, occurred_at: new Date(turn.acceptedAt)
      }]
    })

    await expect(harness.worker.processOnce()).resolves.toBe(1)

    expect(harness.order).toEqual(['begin', 'commit', 'ack-delete'])
    expect(harness.query).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO provider_usage'), expect.anything())
  })

  it('rejects accepted-turn stream entries without first-generation fields and leaves them pending', async () => {
    const { learnerModality: _learnerModality, ...turnWithoutModality } = turn
    const eventWithoutOrdinal: Record<string, unknown> = { ...event }
    delete eventWithoutOrdinal.eventOrdinal
    const oldShapes = [
      { ...event, payload: turnWithoutModality },
      eventWithoutOrdinal
    ]

    for (const streamEvent of oldShapes) {
      const harness = workerHarness({ streamEvent })
      await expect(harness.worker.processOnce()).rejects.toThrow()
      expect(harness.order).toEqual([])
      expect(harness.redis.sendCommand.mock.calls.filter(([command]) => command[0] === 'EVAL')).toHaveLength(0)
    }
  })

  it('leaves a stream entry pending when the database commit path fails', async () => {
    const harness = workerHarness({ failInsert: true })

    await expect(harness.worker.processOnce()).rejects.toThrow('database unavailable')

    expect(harness.order).toEqual(['begin', 'rollback'])
    expect(harness.redis.sendCommand.mock.calls.filter(([command]) => command[0] === 'EVAL')).toHaveLength(0)
  })

  it('leaves the accepted event pending when usage persistence fails', async () => {
    const harness = workerHarness({
      failUsageInsert: true,
      streamEvent: { ...event, providerUsage: [usageSample('resp-private', 120, 20, 30, 842)] }
    })

    await expect(harness.worker.processOnce()).rejects.toThrow('usage database unavailable')

    expect(harness.order).toEqual(['begin', 'insert', 'rollback'])
    expect(harness.redis.sendCommand.mock.calls.filter(([command]) => command[0] === 'EVAL')).toHaveLength(0)
  })

  it('persists each disclosure after its accepted turn using a per-turn ordinal', async () => {
    const disclosure = {
      eventId: 'disclosure-1', sessionId, sequence: 1, eventOrdinal: 1,
      eventType: 'disclosure', occurredAt: turn.acceptedAt,
      payload: {
        turnId: turn.turnId, turnSequence: 1, field: 'painQuality', painEpisodeId: 'pain-1',
        factId: 'fact-1', source: 'patient_reported'
      }
    }
    const harness = workerHarness({ streamEvent: disclosure, prior: { sequence: 1, event_ordinal: 0 } })

    await expect(harness.worker.processOnce()).resolves.toBe(1)

    expect(harness.order).toEqual(['begin', 'insert', 'commit', 'ack-delete'])
    expect(harness.query).toHaveBeenCalledWith(
      expect.stringContaining('event_ordinal, event_type'),
      [disclosure.eventId, sessionId, disclosure.sequence, disclosure.eventOrdinal,
        disclosure.eventType, disclosure.occurredAt, JSON.stringify(disclosure.payload)]
    )
  })

  it('persists a confirmed assessment phase after the last disclosure ordinal', async () => {
    const phaseChange = {
      eventId: 'transition-1', sessionId, sequence: 1, eventOrdinal: 1,
      eventType: 'phase_changed', occurredAt: turn.acceptedAt,
      payload: {
        transitionId: 'transition-1', sessionId, turnSequence: 1,
        from: 'history', to: 'assessment', occurredAt: turn.acceptedAt
      }
    }
    const harness = workerHarness({ streamEvent: phaseChange, prior: { sequence: 1, event_ordinal: 0 } })

    await expect(harness.worker.processOnce()).resolves.toBe(1)
    expect(harness.order).toEqual(['begin', 'insert', 'commit', 'ack-delete'])
  })

  it('persists the unscored assessment after the phase event in the same turn sequence', async () => {
    const assessment = {
      assessmentId: 'assessment-1', sessionId, turnSequence: 1,
      submittedAt: turn.acceptedAt, summary: 'Pelvic pain since yesterday.',
      differential: 'Ovarian cyst.', rationale: 'Acute onset.', plan: 'Evaluate further.'
    }
    const submission = {
      eventId: assessment.assessmentId, sessionId, sequence: 1, eventOrdinal: 2,
      eventType: 'assessment_submitted', occurredAt: turn.acceptedAt, payload: assessment
    }
    const harness = workerHarness({ streamEvent: submission, prior: { sequence: 1, event_ordinal: 1 } })

    await expect(harness.worker.processOnce()).resolves.toBe(1)
    expect(harness.order).toEqual(['begin', 'insert', 'commit', 'ack-delete'])
    const insert = harness.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO session_events'))
    expect(insert?.[1]?.slice(0, 6)).toEqual([
      submission.eventId, sessionId, submission.sequence, submission.eventOrdinal,
      submission.eventType, submission.occurredAt
    ])
    expect(JSON.parse(String(insert?.[1]?.[6]))).toEqual(submission.payload)
  })

  it('persists a bounded turn-failure audit and acknowledges it only after commit', async () => {
    const audit = {
      eventId: '58fa91f0-77f4-4dc7-a055-7783f0270c00', sessionId,
      eventType: 'patient_turn_provider_usage_missing', occurredAt: turn.acceptedAt,
      payload: { turnIdHash: 'a'.repeat(64), attemptCount: 2 }
    } as const
    const harness = workerHarness({ streamEvent: audit })

    await expect(harness.worker.processOnce()).resolves.toBe(1)

    expect(harness.order).toEqual(['begin', 'insert-audit', 'commit', 'ack-delete'])
    expect(harness.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO session_turn_audits'), [
      audit.eventId, sessionId, audit.payload.turnIdHash, audit.eventType, audit.payload.attemptCount, audit.occurredAt
    ])
  })

  it('acks an identical audit retry without inserting it twice', async () => {
    const audit = {
      eventId: '66d4bbd2-7d02-43bf-a818-2207a1fc99ad', sessionId,
      eventType: 'patient_turn_model_failure', occurredAt: turn.acceptedAt,
      payload: { turnIdHash: 'b'.repeat(64), attemptCount: 1 }
    } as const
    const harness = workerHarness({
      streamEvent: audit,
      existingAudit: {
        session_id: sessionId, turn_id_hash: audit.payload.turnIdHash, event_type: audit.eventType,
        attempt_count: audit.payload.attemptCount, occurred_at: new Date(audit.occurredAt)
      }
    })

    await expect(harness.worker.processOnce()).resolves.toBe(1)

    expect(harness.order).toEqual(['begin', 'commit', 'ack-delete'])
    expect(harness.query).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO session_turn_audits'), expect.anything())
  })

  it('persists a scenario-generation missing-usage audit before acknowledging it', async () => {
    const audit = {
      eventId: '8e6e210c-57a8-4ccf-b23a-9e69a34dc7f1', sessionId,
      eventType: 'scenario_generation_provider_usage_missing', occurredAt: turn.acceptedAt,
      payload: {
        generationIdHash: 'd'.repeat(64), responseIdHash: 'e'.repeat(64), attemptCount: 1
      }
    } as const
    const harness = workerHarness({ streamEvent: audit })

    await expect(harness.worker.processOnce()).resolves.toBe(1)

    expect(harness.order).toEqual(['begin', 'insert-scenario-audit', 'commit', 'ack-delete'])
    expect(harness.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO session_scenario_generation_audits'),
      [audit.eventId, sessionId, audit.payload.generationIdHash, audit.payload.responseIdHash,
        audit.eventType, null, audit.payload.attemptCount, audit.occurredAt]
    )
  })

  it('leaves an audit stream entry pending when its database transaction fails', async () => {
    const audit = {
      eventId: '6f644d9f-f9ab-46af-8855-2d0b856235dd', sessionId,
      eventType: 'patient_turn_model_failure', occurredAt: turn.acceptedAt,
      payload: { turnIdHash: 'c'.repeat(64), attemptCount: 1 }
    } as const
    const harness = workerHarness({ streamEvent: audit, failInsert: true })

    await expect(harness.worker.processOnce()).rejects.toThrow('database unavailable')

    expect(harness.order).toEqual(['begin', 'rollback'])
    expect(harness.redis.sendCommand.mock.calls.filter(([command]) => command[0] === 'EVAL')).toHaveLength(0)
  })
})
