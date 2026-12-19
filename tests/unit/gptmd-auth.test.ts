import { describe, expect, it } from 'vitest'
import { safeInternalRedirect } from '../../server/utils/gptmd-auth'

describe('safe internal OAuth redirects', () => {
  it('preserves valid in-app paths, query strings, and fragments', () => {
    expect(safeInternalRedirect('/account?tab=usage#recent', '/')).toBe('/account?tab=usage#recent')
  })

  it.each([
    ['protocol-relative URL', '//evil.example/path'],
    ['backslash authority', `/${String.fromCharCode(92)}evil.example/path`],
    ['absolute URL', 'https://evil.example/path'],
    ['control character', '/account\nLocation: https://evil.example'],
    ['oversized path', `/${'a'.repeat(2_048)}`]
  ])('uses the fallback for a %s', (_description, value) => {
    expect(safeInternalRedirect(value, '/account')).toBe('/account')
  })
})
