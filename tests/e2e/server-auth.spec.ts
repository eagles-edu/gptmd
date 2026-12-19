import { Buffer } from 'node:buffer'
import { expect, test } from '@playwright/test'

const appOrigin = `https://localhost:${process.env.GPTMD_E2E_HTTPS_PORT ?? '3001'}`

function encode(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

function makeExpiredSessionCookie(): string {
  const now = Math.floor(Date.now() / 1_000)
  const accessToken = [
    encode({ alg: 'HS256', typ: 'JWT' }),
    encode({
      sub: 'server-refresh-subject', aud: 'authenticated', role: 'authenticated',
      email: 'server-refresh@example.test', iat: now - 3_600, exp: now - 60
    }),
    'test-signature'
  ].join('.')
  return `base64-${encode({
    access_token: accessToken,
    refresh_token: 'server-refresh-expired-token',
    token_type: 'bearer',
    expires_in: 3_600,
    expires_at: now - 60
  })}`
}

test('refreshes Supabase sessions on the server and keeps tokens out of browser-visible state', async ({ page }) => {
  await page.request.post(`${appOrigin}/__test/auth-refresh-count`)
  const tenantRequestPromise = page.waitForRequest('**/api/account/tenants')
  await page.route('**/api/account/tenants', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ memberships: [] })
    })
  })
  await page.context().addCookies([{
    name: 'sb-localhost-auth-token',
    value: makeExpiredSessionCookie(),
    url: appOrigin,
    httpOnly: true,
    secure: true,
    sameSite: 'Lax'
  }])

  await page.goto('/account')
  await expect(page.getByText('Signed in as server-refresh@example.test')).toBeVisible()
  const tenantRequestHeaders = (await tenantRequestPromise).headers()
  expect(tenantRequestHeaders.authorization).toBeUndefined()
  expect(tenantRequestHeaders['x-gptmd-csrf']).toMatch(/^[A-Za-z0-9_-]{43}$/)

  const refreshStatus = await page.request.get(`${appOrigin}/__test/auth-refresh-count`)
  expect(await refreshStatus.json()).toEqual({ refreshCount: 1 })
  expect(await page.evaluate(() => document.cookie)).not.toContain('sb-localhost-auth-token')
  const cookies = await page.context().cookies(appOrigin)
  const refreshedSupabaseCookie = cookies.find((cookie) => cookie.name === 'sb-localhost-auth-token')
  expect(refreshedSupabaseCookie?.httpOnly).toBe(true)
  expect(refreshedSupabaseCookie?.secure).toBe(true)
  if (!refreshedSupabaseCookie) throw new Error('The refreshed Supabase session cookie was not returned')
  const refreshedSupabaseSession = JSON.parse(
    Buffer.from(refreshedSupabaseCookie.value.replace(/^base64-/, ''), 'base64url').toString('utf8')
  ) as { refresh_token?: unknown; expires_at?: unknown }
  expect(refreshedSupabaseSession.refresh_token).toBe('server-refresh-rotated-token')
  expect(refreshedSupabaseSession.expires_at).toEqual(expect.any(Number))
  expect(refreshedSupabaseSession.expires_at).toBeGreaterThan(Math.floor(Date.now() / 1_000))
  expect(cookies.find((cookie) => cookie.name === '__Host-gptmd_session')?.httpOnly).toBe(true)
  const renderedHtml = await page.content()
  expect(renderedHtml).not.toContain('server-refresh-expired-token')
  expect(renderedHtml).not.toContain('server-refresh-rotated-token')
})

test('rejects cross-origin session bootstrap before creating an app session', async ({ request }) => {
  const response = await request.post(`${appOrigin}/auth/session`, {
    headers: { origin: 'https://attacker.example' }
  })
  expect(response.status()).toBe(403)
})
