// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const directory = fileURLToPath(new URL('../../configs/pages/', import.meta.url))
const pageOrder = JSON.parse(readFileSync(join(directory, 'pageOrder.json'), 'utf8')) as Array<{ fileName: string }>
const names = readdirSync(directory)

describe('shipped page configuration portability', () => {
  it('uses exact on-disk filename casing on every platform', () => {
    expect(pageOrder.length).toBeGreaterThan(0)
    for (const page of pageOrder) expect(names, page.fileName).toContain(page.fileName)
  })
  it('loads distinct resource pages from the shipped manifest', () => {
    const pages = pageOrder.map(page => JSON.parse(readFileSync(join(directory, page.fileName), 'utf8')))
    expect(new Set(pages.map(page => page.id)).size).toBe(pageOrder.length)
    expect(pages.map(page => page.id)).toEqual(expect.arrayContaining(['games', 'images', 'single-image']))
    for (const page of pages) expect(page.resourceTypes.length).toBeGreaterThan(0)
  })
})
