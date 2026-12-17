import { createServer as createHttpsServer } from 'node:https'
import { request as httpRequest } from 'node:http'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { getE2ECertificate } from './e2e-certificate.mjs'

const publicPort = Number(process.argv[2])
const upstreamPort = Number(process.argv[3])
const apiProxyTarget = process.env.GPTMD_E2E_API_PROXY_TARGET
let testAuthRefreshCount = 0
if (!Number.isInteger(publicPort) || !Number.isInteger(upstreamPort)) {
  throw new Error('Usage: node scripts/playwright-https-server.mjs <https-port> <upstream-port>')
}
let apiProxy
if (apiProxyTarget) {
  try {
    apiProxy = new URL(apiProxyTarget)
  } catch {
    throw new Error('GPTMD_E2E_API_PROXY_TARGET must be a loopback HTTP URL')
  }
  if (apiProxy.protocol !== 'http:' || apiProxy.hostname !== '127.0.0.1' ||
      !apiProxy.port || apiProxy.pathname !== '/' || apiProxy.search || apiProxy.hash || apiProxy.username || apiProxy.password) {
    throw new Error('GPTMD_E2E_API_PROXY_TARGET must be http://127.0.0.1:<port>')
  }
}

const { key, cert } = getE2ECertificate()
const upstream = spawn(process.execPath, ['.output/server/index.mjs'], {
  env: {
    ...process.env,
    PORT: String(upstreamPort),
    HOST: '127.0.0.1',
    NODE_EXTRA_CA_CERTS: cert
  },
  stdio: 'inherit'
})

function respondToTestAuth(request, response) {
  if (request.url?.split('?')[0] === '/__test/auth-refresh-count' && request.method === 'GET') {
    response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    response.end(JSON.stringify({ refreshCount: testAuthRefreshCount }))
    return true
  }
  if (request.url?.split('?')[0] === '/__test/auth-refresh-count' && request.method === 'POST') {
    testAuthRefreshCount = 0
    response.writeHead(204, { 'cache-control': 'no-store' })
    response.end()
    return true
  }
  if (request.url?.startsWith('/auth/v1/token?grant_type=refresh_token') && request.method === 'POST') {
    testAuthRefreshCount += 1
    request.resume()
    const now = Math.floor(Date.now() / 1_000)
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const accessToken = [
      encode({ alg: 'HS256', typ: 'JWT' }),
      encode({
        sub: 'server-refresh-subject', aud: 'authenticated', role: 'authenticated',
        email: 'server-refresh@example.test', iat: now, exp: now + 3_600
      }),
      'test-signature'
    ].join('.')
    response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    response.end(JSON.stringify({
      access_token: accessToken,
      refresh_token: 'server-refresh-rotated-token',
      token_type: 'bearer',
      expires_in: 3_600,
      expires_at: now + 3_600,
      user: {
        id: 'server-refresh-subject', aud: 'authenticated', role: 'authenticated',
        email: 'server-refresh@example.test',
        app_metadata: { provider: 'google', providers: ['google'] },
        user_metadata: { full_name: 'Server Refreshed User' },
        created_at: '2026-01-01T00:00:00.000Z'
      }
    }))
    return true
  }
  if (request.url?.startsWith('/auth/v1/authorize')) {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end('<title>Supabase OAuth endpoint reached</title>')
    return true
  }
  if (request.url?.split('?')[0] === '/auth/v1/logout' && request.method === 'POST') {
    response.writeHead(204)
    response.end()
    return true
  }
  if (request.url?.split('?')[0] !== '/auth/v1/user') return false

  const token = /^Bearer ([^.]+\.[^.]+\.[^.]+)$/.exec(request.headers.authorization ?? '')?.[1]
  let claims
  try {
    claims = token ? JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) : null
  } catch {
    claims = null
  }

  if (!claims || typeof claims.sub !== 'string' || typeof claims.email !== 'string') {
    response.writeHead(401, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ message: 'test session required', status: 401 }))
    return true
  }

  response.writeHead(200, { 'content-type': 'application/json' })
  response.end(JSON.stringify({
    id: claims.sub,
    aud: claims.aud ?? 'authenticated',
    role: claims.role ?? 'authenticated',
    email: claims.email,
    app_metadata: { provider: 'google', providers: ['google'] },
    user_metadata: { full_name: 'Test User' },
    created_at: '2026-01-01T00:00:00.000Z'
  }))
  return true
}

function respondToTestApiAuthSession(request, response) {
  if (request.url?.split('?')[0] !== '/api/auth/session') return false
  const secure = request.socket.encrypted === true
  const sessionName = secure ? '__Host-gptmd_session' : 'gptmd_session'
  const csrfName = secure ? '__Host-gptmd_csrf' : 'gptmd_csrf'
  const clearCookies = [
    `${sessionName}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`,
    `${csrfName}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Strict${secure ? '; Secure' : ''}`
  ]

  if (request.method === 'DELETE') {
    response.writeHead(204, { 'set-cookie': clearCookies, 'cache-control': 'no-store' })
    response.end()
    return true
  }
  if (request.method !== 'POST') return false

  const token = /^Bearer ([^.]+\.[^.]+\.[^.]+)$/.exec(request.headers.authorization ?? '')?.[1]
  let claims
  try {
    claims = token ? JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) : null
  } catch {
    claims = null
  }
  if (!claims || typeof claims.sub !== 'string' || !Number.isInteger(claims.exp) || claims.exp * 1_000 <= Date.now()) {
    response.writeHead(401, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ error: 'test session required' }))
    return true
  }

  const sessionToken = randomBytes(32).toString('base64url')
  const csrfToken = randomBytes(32).toString('base64url')
  const maxAge = Math.floor((claims.exp * 1_000 - Date.now()) / 1_000)
  const cookies = [
    `${sessionName}=${sessionToken}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`,
    `${csrfName}=${csrfToken}; Path=/; Max-Age=${maxAge}; SameSite=Strict${secure ? '; Secure' : ''}`
  ]
  response.writeHead(201, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    'set-cookie': cookies
  })
  response.end(JSON.stringify({ expiresAt: new Date(claims.exp * 1_000).toISOString() }))
  return true
}

function waitForUpstream() {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now()
    const probe = () => {
      const request = httpRequest({ host: '127.0.0.1', port: upstreamPort, path: '/', timeout: 1000 }, (response) => {
        response.resume()
        resolve()
      })
      request.on('error', () => {
        if (upstream.exitCode !== null) {
          reject(new Error(`Nuxt server exited with status ${upstream.exitCode}`))
        } else if (Date.now() - startedAt > 30_000) {
          reject(new Error('Nuxt server did not become ready within 30 seconds'))
        } else {
          setTimeout(probe, 250)
        }
      })
      request.on('timeout', () => request.destroy())
      request.end()
    }
    probe()
  })
}

await waitForUpstream()
const server = createHttpsServer({ key: readFileSync(key), cert: readFileSync(cert) }, (request, response) => {
  if (respondToTestAuth(request, response)) return
  if (respondToTestApiAuthSession(request, response)) return

  const isApiProxyRequest = apiProxy && request.url?.startsWith('/api/')
  const proxy = httpRequest({
    host: isApiProxyRequest ? apiProxy.hostname : '127.0.0.1',
    port: isApiProxyRequest ? Number(apiProxy.port) : upstreamPort,
    path: request.url,
    method: request.method,
    headers: {
      ...request.headers,
      host: isApiProxyRequest ? apiProxy.host : `localhost:${publicPort}`,
      'x-forwarded-proto': 'https'
    }
  }, (upstreamResponse) => {
    response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers)
    upstreamResponse.pipe(response)
  })
  proxy.on('error', () => {
    if (!response.headersSent) response.writeHead(502)
    response.end('E2E upstream unavailable')
  })
  request.pipe(proxy)
})

await new Promise((resolve, reject) => {
  server.once('error', reject)
  server.listen(publicPort, '0.0.0.0', resolve)
})

let stopping = false
async function stop() {
  if (stopping) return
  stopping = true
  await new Promise((resolve) => server.close(resolve))
  upstream.kill('SIGTERM')
  const timer = setTimeout(() => upstream.kill('SIGKILL'), 3000)
  upstream.once('exit', () => clearTimeout(timer))
}

process.once('SIGINT', () => { void stop().finally(() => process.exit(0)) })
process.once('SIGTERM', () => { void stop().finally(() => process.exit(0)) })
