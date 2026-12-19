import { defineConfig, devices } from '@playwright/test'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const httpsPort = process.env.GPTMD_PREFLIGHT_HTTPS_PORT ?? '3002'
const appPort = process.env.GPTMD_PREFLIGHT_APP_PORT ?? '3012'
const supabasePort = process.env.GPTMD_PREFLIGHT_SUPABASE_PORT ?? '3003'
const appOrigin = `https://localhost:${httpsPort}`
const operaExecutablePath = process.env.OPERA_EXECUTABLE_PATH
  ? resolve(process.env.OPERA_EXECUTABLE_PATH)
  : '/usr/bin/opera'

if (process.env.GPTMD_PLAYWRIGHT_OPERA === '1' && !existsSync(operaExecutablePath)) {
  throw new Error(
    `Opera was not found at ${operaExecutablePath}. Set OPERA_EXECUTABLE_PATH to the Opera executable before running this project.`
  )
}

export default defineConfig({
  globalSetup: './tests/e2e/preflight.global-setup.ts',
  testDir: './tests/e2e',
  testMatch: 'encounter-preflight.spec.ts',
  // Keep the multi-step mocked voice flows isolated within each browser project.
  fullyParallel: false,
  // The four browser projects contend in the WebKit voice and assessment flows
  // when run together; one worker keeps the full preflight gate deterministic.
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: appOrigin,
    ignoreHTTPSErrors: true,
    trace: 'on-first-retry'
  },
  projects: [
    {
      name: 'chromium-preflight',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
        }
      }
    },
    {
      name: 'firefox-preflight',
      use: {
        ...devices['Desktop Firefox'],
        launchOptions: {
          firefoxUserPrefs: {
            'media.navigator.streams.fake': true,
            'media.navigator.permission.disabled': true
          }
        }
      }
    },
    {
      name: 'webkit-preflight',
      use: { ...devices['Desktop Safari'] }
    },
    {
      // This runs Playwright WebKit with iPhone 13 viewport, touch, and UA
      // settings. It is mobile WebKit emulation, not an iOS device or Safari.
      name: 'webkit-iphone-emulation-preflight',
      use: { ...devices['iPhone 13'] }
    },
    ...(process.env.GPTMD_PLAYWRIGHT_OPERA === '1' ? [{
      name: 'opera-preflight',
      use: {
        browserName: 'chromium' as const,
        reducedMotion: 'reduce' as const,
        launchOptions: {
          executablePath: operaExecutablePath,
          args: ['--ignore-certificate-errors']
        }
      }
    }] : [])
  ],
  webServer: {
    command: `env -u NO_COLOR NUXT_PUBLIC_API_BASE='' NUXT_PUBLIC_SUPABASE_URL=https://localhost:${supabasePort} NUXT_PUBLIC_SUPABASE_KEY=preflight-test-anon-key NUXT_API_INTERNAL_BASE=${appOrigin} node scripts/playwright-https-server.mjs ${httpsPort} ${appPort}`,
    reuseExistingServer: false,
    ignoreHTTPSErrors: true,
    url: appOrigin
  }
})
