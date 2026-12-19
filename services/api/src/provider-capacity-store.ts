import { randomUUID } from 'node:crypto'
import type { ProviderCapacityLimits, ProviderWorkLane } from './provider-capacity.ts'

export interface ProviderCapacityAdmissionStore {
  tryAcquire(
    lane: ProviderWorkLane,
    limits: ProviderCapacityLimits,
    leaseDurationMs: number
  ): Promise<string | null>
  release(leaseId: string): Promise<void>
}

const providerCapacityKeys = [
  'gptmd:api:provider-capacity:v1:{global}:all',
  'gptmd:api:provider-capacity:v1:{global}:setup',
  'gptmd:api:provider-capacity:v1:{global}:config'
] as const

const acquireProviderCapacityScript = `
local time = redis.call('TIME')
local now_ms = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now_ms)
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', now_ms)
local lane = ARGV[2]
local max_concurrent = tonumber(ARGV[3])
local max_setup = tonumber(ARGV[4])
local lease_duration = tonumber(ARGV[5])
local requested_config = tostring(max_concurrent) .. ':' .. tostring(max_setup) .. ':' .. tostring(lease_duration)
local current_config = redis.call('GET', KEYS[3])
if current_config and current_config ~= requested_config then
  if redis.call('ZCARD', KEYS[1]) > 0 then return 'config_mismatch' end
  redis.call('DEL', KEYS[3])
  current_config = false
end
if redis.call('ZCARD', KEYS[1]) >= max_concurrent then
  return false
end
if lane == 'setup' and redis.call('ZCARD', KEYS[2]) >= max_setup then
  return false
end
local lease_id = ARGV[1]
local expires_at = now_ms + lease_duration
redis.call('ZADD', KEYS[1], expires_at, lease_id)
if lane == 'setup' then
  redis.call('ZADD', KEYS[2], expires_at, lease_id)
end
local key_ttl = lease_duration + 1000
redis.call('SET', KEYS[3], requested_config, 'PX', key_ttl)
redis.call('PEXPIRE', KEYS[1], key_ttl)
redis.call('PEXPIRE', KEYS[2], key_ttl)
return lease_id
`

const releaseProviderCapacityScript = `
redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('ZREM', KEYS[2], ARGV[1])
if redis.call('ZCARD', KEYS[1]) == 0 then
  redis.call('DEL', KEYS[1], KEYS[2], KEYS[3])
end
return 1
`

function validateCapacityInput(
  limits: ProviderCapacityLimits,
  leaseDurationMs: number
): void {
  if (!Number.isSafeInteger(limits.maxConcurrent) || limits.maxConcurrent < 1 ||
      !Number.isSafeInteger(limits.reservedInteractive) || limits.reservedInteractive < 0 ||
      limits.reservedInteractive >= limits.maxConcurrent ||
      !Number.isSafeInteger(leaseDurationMs) || leaseDurationMs < 1_000) {
    throw new Error('Provider capacity admission configuration is invalid')
  }
}

export function createRedisProviderCapacityAdmissionStore(redisClient: {
  sendCommand(command: string[]): Promise<unknown>
}): ProviderCapacityAdmissionStore {
  return {
    async tryAcquire(lane, limits, leaseDurationMs) {
      validateCapacityInput(limits, leaseDurationMs)
      const leaseId = randomUUID()
      const result = await redisClient.sendCommand([
        'EVAL', acquireProviderCapacityScript, '3',
        ...providerCapacityKeys,
        leaseId,
        lane,
        String(limits.maxConcurrent),
        String(limits.maxConcurrent - limits.reservedInteractive),
        String(leaseDurationMs)
      ])
      if (result === null || result === false) return null
      if (result === 'config_mismatch') {
        throw new Error('Provider capacity settings differ across API replicas')
      }
      if (result !== leaseId) {
        throw new Error('Redis returned an invalid provider capacity lease')
      }
      return leaseId
    },
    async release(leaseId) {
      if (!/^[0-9a-f-]{36}$/i.test(leaseId)) {
        throw new Error('Provider capacity lease identifier is invalid')
      }
      const result = await redisClient.sendCommand([
        'EVAL', releaseProviderCapacityScript, '3',
        ...providerCapacityKeys,
        leaseId
      ])
      if (Number(result) !== 1) {
        throw new Error('Redis did not release the provider capacity lease')
      }
    }
  }
}
