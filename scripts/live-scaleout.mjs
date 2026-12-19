export const API_REPLICA_UNIT = 'gptmd-live-api-replica.service'

export function liveDeploymentUnits(replicaInstalled) {
  return [
    'gptmd-live-web.service',
    'gptmd-live-api.service',
    ...(replicaInstalled ? [API_REPLICA_UNIT] : []),
    'gptmd-live-worker.service'
  ]
}

export async function restartLiveServices({ runCommand, waitFor, replicaInstalled }) {
  if (!replicaInstalled) {
    await runCommand(['gptmd-live-web.service', 'gptmd-live-api.service', 'gptmd-live-worker.service'])
    await waitFor('http://127.0.0.1:3100/', 'GPTMD web service')
    await waitFor('http://127.0.0.1:4100/readyz', 'GPTMD API')
    return
  }

  const steps = [
    { units: ['gptmd-live-api.service'], url: 'http://127.0.0.1:4100/readyz', label: 'GPTMD API' },
    { units: [API_REPLICA_UNIT], url: 'http://127.0.0.1:4101/readyz', label: 'GPTMD API replica' },
    { units: ['gptmd-live-web.service', 'gptmd-live-worker.service'], url: 'http://127.0.0.1:3100/', label: 'GPTMD web service' }
  ]
  for (const step of steps) {
    await runCommand(step.units)
    await waitFor(step.url, step.label)
  }
}

export function parseUpstreamPort(headers) {
  const match = String(headers).match(/^X-GPTMD-API-Upstream:\s*127\.0\.0\.1:(4100|4101)\s*$/im)
  return match ? Number(match[1]) : null
}

export async function waitForReady(url, {
  fetchImpl = fetch,
  sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  timeoutMs = 30_000,
  intervalMs = 1_000
} = {}) {
  const deadline = Date.now() + timeoutMs
  let lastStatus = 'unreachable'
  while (Date.now() < deadline) {
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(2_000) })
      lastStatus = String(response.status)
      if (response.ok) return response
    } catch (error) {
      lastStatus = error instanceof Error ? error.message : 'request failed'
    }
    await sleep(intervalMs)
  }
  throw new Error(`API readiness failed for ${url} (${lastStatus}).`)
}
