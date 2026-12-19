import { readFile, readdir } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

const diagramsDirectory = new URL('../../docs/diagrams/', import.meta.url)
const checklistUrl = new URL('../../docs/plangpt-modernization-checklist.md', import.meta.url)
const educatorIndexUrl = new URL('../../docs/educator-decision-pack-index.md', import.meta.url)
const educatorGuideUrl = new URL('../../docs/RUBRIC-TREATMWNT GUIDE.MD', import.meta.url)
const legacyDisorderListUrl = new URL('../../docs/obgyn disirders.md', import.meta.url)
const educatorCatalogUrl = new URL('../../educator-input/obgyn-disorders.reference.diagnostics-tests-cleaned.json', import.meta.url)

describe('modernization checklist inventory', () => {
  it('maps every actionable D2 node to exactly one well-formed checklist item', async () => {
    const diagramFiles = (await readdir(diagramsDirectory))
      .filter((file) => file.startsWith('plangpt-modernization-') && file.endsWith('.d2'))
    const diagramNodeIds: string[] = []

    for (const file of diagramFiles) {
      const source = await readFile(new URL(file, diagramsDirectory), 'utf8')
      for (const line of source.split('\n')) {
        const match = /^\s*([a-z]\d{2}):/.exec(line)
        if (match?.[1]) diagramNodeIds.push(match[1])
      }
    }

    const checklist = await readFile(checklistUrl, 'utf8')
    const checklistNodes = new Map<string, number[]>()
    let checkedNodeCount = 0
    let openNodeCount = 0
    let insideTaskInventory = false
    for (const [index, line] of checklist.split('\n').entries()) {
      if (line === '## 1. Identity and session bootstrap') insideTaskInventory = true
      if (!insideTaskInventory) continue
      if (!/\b[a-z]\d{2}\b/.test(line) || !line.includes('- [')) continue
      const match = /^\s*-\s*\[([ xX])\]\s+`([a-z]\d{2})`/.exec(line)
      expect(match, `Malformed or unchecked task markup on checklist line ${index + 1}`).not.toBeNull()
      const status = match?.[1]
      const id = match?.[2]
      if (status?.toLowerCase() === 'x') checkedNodeCount += 1
      else if (status === ' ') openNodeCount += 1
      if (!id) continue
      checklistNodes.set(id, [...(checklistNodes.get(id) ?? []), index + 1])
    }

    expect(diagramFiles.filter((file) => file !== 'plangpt-modernization-flow.d2')).toHaveLength(7)
    expect(diagramNodeIds).toHaveLength(286)
    const progress = checklist.match(/^\*\*Progress snapshot \([^)]+\):\*\* (\d+) of (\d+) detailed nodes are checked \(([\d.]+)%\); (\d+) remain open or deferred\.$/m)
    const inventory = checklist.match(/^\*\*Checklist inventory:\*\* (\d+) of (\d+) detailed nodes represented;/m)
    expect(progress, 'Progress snapshot must report checked, total, percent, and remaining counts').not.toBeNull()
    expect(inventory, 'Checklist inventory must report represented nodes').not.toBeNull()
    const [, checkedText = '', progressTotalText = '', percentText = '', remainingText = ''] = progress ?? []
    const [, inventoryCountText = '', inventoryTotalText = ''] = inventory ?? []
    const checked = Number(checkedText)
    const progressTotal = Number(progressTotalText)
    const remaining = Number(remainingText)
    const inventoryCount = Number(inventoryCountText)
    const inventoryTotal = Number(inventoryTotalText)
    expect(progressTotal).toBe(286)
    expect(inventoryCount).toBe(progressTotal)
    expect(inventoryTotal).toBe(progressTotal)
    expect(checked + remaining).toBe(progressTotal)
    expect(checkedNodeCount).toBe(checked)
    expect(openNodeCount).toBe(remaining)
    expect(Number(percentText)).toBe(Math.round((checked / progressTotal) * 1000) / 10)
    expect([...checklistNodes.keys()].sort()).toEqual([...diagramNodeIds].sort())
    expect([...checklistNodes.entries()].filter(([, lines]) => lines.length !== 1)).toEqual([])
  })

  it('maps every educator-input record to exactly one decision-pack family', async () => {
    const catalog = JSON.parse(await readFile(educatorCatalogUrl, 'utf8')) as {
      disorders: Array<{ disorder: string }>
    }
    const index = await readFile(educatorIndexUrl, 'utf8')
    const guide = await readFile(educatorGuideUrl, 'utf8')
    const disorderList = (await readFile(legacyDisorderListUrl, 'utf8')).trim().split('\n')
    const indexRows = index.split('\n')
      .filter((line) => /^\| P?\d{2} \|/.test(line))
      .map((line) => line.split('|').map((cell) => cell.trim()))
    const disorderFamilies = [...guide.matchAll(/^\d+\. \*\*(.+?) \((\d+)\):\*\* (.+?) Pack emphasis:/gm)]
    const guideFamilyCounts = disorderFamilies.map(([, , count, records]) => ({
      stated: Number(count),
      assigned: records!.split(';').map((name) => name.trim().replace(/\.$/, '')).length
    }))
    const guideDisorderAssignments = disorderFamilies.flatMap(([, , , records]) =>
      records!.split(';').map((name) => name.trim().replace(/\.$/, '')))
    const serviceLabels = indexRows
      .filter((cells) => Number(cells[1]?.replace(/^P/, '')) >= 13)
      .map((cells) => cells[2])
    const serviceSection = guide.split('### Routine-care service families')[1]?.split('### Required contents of every family pack')[0] ?? ''
    const guideServiceLabels = [...serviceSection.matchAll(/^\d+\. \*\*(.+?):\*\*/gm)]
      .map(([, name]) => name!.trim())
    const canonicalDisorders = catalog.disorders.map(({ disorder }) => disorder)
      .filter((name) => !serviceLabels.includes(name))
    const indexDisorderCount = indexRows.slice(0, 12).reduce((sum, cells) => sum + Number(cells[3]), 0)
    const indexServiceCount = indexRows.slice(12).reduce((sum, cells) => sum + Number(cells[3]), 0)

    expect(catalog.disorders).toHaveLength(138)
    expect(disorderList).toHaveLength(130)
    expect(new Set(disorderList).size).toBe(130)
    expect([...disorderList].sort()).toEqual([...canonicalDisorders].sort())
    expect(disorderFamilies).toHaveLength(12)
    expect(guideFamilyCounts.every(({ stated, assigned }) => stated === assigned)).toBe(true)
    expect([...guideDisorderAssignments].sort()).toEqual([...disorderList].sort())
    expect(new Set(guideDisorderAssignments).size).toBe(130)
    expect(indexRows).toHaveLength(20)
    expect(new Set(indexRows.map((cells) => cells[1])).size).toBe(20)
    expect(serviceLabels).toHaveLength(8)
    expect(new Set(serviceLabels).size).toBe(8)
    expect([...guideServiceLabels].sort()).toEqual([...serviceLabels].sort())
    expect(indexDisorderCount).toBe(130)
    expect(indexServiceCount).toBe(8)
    expect(indexRows.every((cells) => cells[5] === 'Draft / unapproved')).toBe(true)
  })
})
