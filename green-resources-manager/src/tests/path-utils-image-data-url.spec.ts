// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { readFileAsDataUrl } = require('../../electron/utils/path-utils.js')
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('local SVG cover data URLs', () => {
  it.each(['svg', 'SVG'])('preserves SVG bytes with an image MIME type for .%s', (extension) => {
    const root = mkdtempSync(join(tmpdir(), 'grm-svg-cover-'))
    roots.push(root)
    const file = join(root, `原创 几何 #100%.${extension}`)
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><title>原创几何</title><rect width="640" height="400" fill="#6d5bd0"/></svg>'
    writeFileSync(file, svg)

    const result = readFileAsDataUrl(file)

    expect(result).toBe(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`)
    expect(Buffer.from(result.split(',')[1], 'base64').toString('utf8')).toBe(svg)
  })

  it('retains the null fallback for a missing SVG file', () => {
    const root = mkdtempSync(join(tmpdir(), 'grm-svg-cover-'))
    roots.push(root)
    expect(readFileAsDataUrl(join(root, 'missing.svg'))).toBeNull()
  })
})
