import { describe, expect, it, vi } from 'vitest'
import nuxtConfig from '../../nuxt.config'

const vuetifyConfig = nuxtConfig.vuetify === false ? undefined : nuxtConfig.vuetify
const supabaseConfig = nuxtConfig.supabase === false ? undefined : nuxtConfig.supabase

describe('Nuxt diagnostic prevention config', () => {
  it('disables the Nuxt DevTools Vite plugin that emits ignored-hook warnings', () => {
    const devtoolsEnabled = typeof nuxtConfig.devtools === 'object'
      ? nuxtConfig.devtools.enabled
      : nuxtConfig.devtools
    expect(devtoolsEnabled).toBe(false)
  })

  it('disables noisy Rolldown timing labels while retaining build warning checks', () => {
    expect(nuxtConfig.vite?.build?.rolldownOptions?.checks).toEqual({
      pluginTimings: false
    })
  })

  it('keeps OXC console and debugger removal in Rolldown minification options', () => {
    const output = nuxtConfig.vite?.build?.rolldownOptions?.output
    const outputOptions = Array.isArray(output) ? output[0] : output

    expect(outputOptions?.minify).toMatchObject({
      compress: { dropConsole: true, dropDebugger: true }
    })
  })

  it('omits unused Vuetify utility and color styles', () => {
    expect(vuetifyConfig?.moduleOptions?.styles).toEqual({
      utilities: false,
      colors: false
    })
  })

  it('keeps Vuetify client hints in a cookie separate from the app theme preference', () => {
    expect(
      vuetifyConfig?.moduleOptions?.ssrClientHints?.prefersColorSchemeOptions?.cookie?.name
    )
      .toBe('gptmd-vuetify-theme')
  })

  it('keeps the local browser Supabase flow for development and leaves public routes accessible', () => {
    expect(nuxtConfig.supabase).toMatchObject({ redirect: false, useSsrCookies: true })
    expect(supabaseConfig?.cookieOptions).toMatchObject({ httpOnly: false })
    expect(nuxtConfig.routeRules?.['/account']).toBeUndefined()
  })

  it('uses server-owned HttpOnly Supabase cookies in production without requiring NODE_ENV in .env', async () => {
    const previousNodeEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    vi.resetModules()

    try {
      const { default: productionConfig } = await import('../../nuxt.config')
      const productionSupabaseConfig = productionConfig.supabase === false ? undefined : productionConfig.supabase
      expect(productionSupabaseConfig).toMatchObject({
        useSsrCookies: false,
        cookieOptions: { secure: true, httpOnly: true }
      })
      expect(productionConfig).toMatchObject({
        runtimeConfig: { public: { serverOwnedAuth: true } }
      })
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV
      else process.env.NODE_ENV = previousNodeEnv
      vi.resetModules()
    }
  })

  it('resolves Supabase cookie imports through the browser-compatible ESM package', () => {
    expect(nuxtConfig.vite?.resolve?.alias).toContainEqual({
      find: /^cookie$/,
      replacement: 'cookie-es'
    })
  })
})
