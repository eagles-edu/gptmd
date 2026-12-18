import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('Curator V2 persistence target configuration', () => {
  it('exposes all four canonical GPTMD knowledge files to SDE review routing', () => {
    const config = readFileSync(resolve(process.cwd(), '.curatormd-v2.toml'), 'utf8')
    const section = config.split(/^\[persistence\]\s*$/m)[1]?.split(/^\[/m)[0]
    const targetLine = section?.match(/targets\s*=\s*\[([\s\S]*?)\]/)?.[1]
    const targets = [...(targetLine ?? '').matchAll(/"([^"]+)"/g)].map(([, target]) => target)

    expect(targets).toEqual([
      'persistence/AGENTS.md',
      'persistence/SOP.md',
      'persistence/HISTORY.md',
      'persistence/LESSONS-LEARNED.md',
    ])
  })
})
