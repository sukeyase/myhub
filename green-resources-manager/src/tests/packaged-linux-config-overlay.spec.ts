// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const require = createRequire(import.meta.url)
const roots = require('../../electron/utils/data-root')
const overlay = require('../../electron/utils/linux-config-overlay')
const paths = require('../../electron/utils/path-resolution')
const files = require('../../electron/utils/file-utils')
let base: string
let source: string
let userData: string
let original: Record<string, string | undefined>
beforeEach(() => {
  original = { GRM_TEMP_DATA_ROOT: process.env.GRM_TEMP_DATA_ROOT, GRM_SMOKE_TEST: process.env.GRM_SMOKE_TEST }
  delete process.env.GRM_TEMP_DATA_ROOT
  delete process.env.GRM_SMOKE_TEST
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-linux-config-'))
  source = path.join(base, 'installation/configs')
  userData = path.join(base, 'profile')
  fs.mkdirSync(path.join(source, 'pages'), { recursive: true })
  fs.writeFileSync(path.join(source, 'pages/order.json'), '["original"]')
  roots.configureDataRoot({ platform: 'linux', isPackaged: true, userData })
})
afterEach(() => {
  roots.configureDataRoot(null)
  paths.clearPathEnv()
  vi.restoreAllMocks()
  for (const [key, value] of Object.entries(original)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  fs.rmSync(base, { recursive: true, force: true })
})

describe('packaged Linux missing-only config overlay', () => {
  it('seeds defaults, shares reads/writes and never overwrites edits across restarts', async () => {
    overlay.initializeConfigOverlay(source)
    const expected = path.join(userData, 'configs/pages/order.json')
    expect(paths.resolveJsonFilePath('configs/pages/order.json').path).toBe(expected)
    expect((await files.readJsonFile('configs/pages/order.json')).data).toEqual(['original'])
    expect((await files.writeJsonFile('configs/pages/order.json', ['edited'])).success).toBe(true)
    fs.writeFileSync(path.join(source, 'pages/new.json'), '{"new":true}')
    overlay.initializeConfigOverlay(source)
    expect((await files.readJsonFile('configs/pages/order.json')).data).toEqual(['edited'])
    expect((await files.readJsonFile('configs/pages/new.json')).data).toEqual({ new: true })
    expect(fs.readFileSync(path.join(source, 'pages/order.json'), 'utf8')).toBe('["original"]')
  })

  it('uses override configs without touching userData and skips backup seed artifacts', () => {
    process.env.GRM_TEMP_DATA_ROOT = path.join(base, 'isolated')
    fs.writeFileSync(path.join(source, 'pages/order.json.backup.123'), 'old private config')
    overlay.initializeConfigOverlay(source)
    expect(paths.resolveJsonFilePath('configs/pages/order.json').path).toBe(path.join(base, 'isolated/configs/pages/order.json'))
    expect(fs.existsSync(userData)).toBe(false)
    expect(fs.existsSync(path.join(base, 'isolated/configs/pages/order.json.backup.123'))).toBe(false)
  })

  it.each([{ platform: 'win32', isPackaged: true }, { platform: 'linux', isPackaged: false }])('does not seed or change legacy config roots for $platform packaged=$isPackaged', context => {
    roots.configureDataRoot({ ...context, userData })
    paths.setPathEnv({ appRoot: path.dirname(source), resourcesPath: null, isPackaged: context.isPackaged })
    overlay.initializeConfigOverlay('/nonexistent-seed-is-not-read')
    expect(paths.resolveJsonFilePath('configs/pages/order.json').path).toBe(path.join(source, 'pages/order.json'))
    expect(fs.existsSync(userData)).toBe(false)
  })

  it('preserves traversal denials and refuses overlay symlink escapes', async () => {
    overlay.initializeConfigOverlay(source)
    for (const input of ['configs/../SaveData/no.json', 'configs/pages/../../outside.json', 'configs\\..\\outside.json']) {
      expect(paths.resolveJsonFilePath(input).path).toBe(null)
      expect((await files.writeJsonFile(input, {})).success).toBe(false)
    }
    const outside = path.join(base, 'outside')
    fs.mkdirSync(outside)
    fs.symlinkSync(outside, path.join(userData, 'configs/linked'), 'dir')
    expect(paths.resolveJsonFilePath('configs/linked/no.json').path).toBe(null)
    expect(fs.readdirSync(outside)).toEqual([])
  })

  it('rejects linked seed files and linked existing overlay files rather than following them', () => {
    const outside = path.join(base, 'outside.json')
    fs.writeFileSync(outside, 'unchanged')
    fs.symlinkSync(outside, path.join(source, 'pages/link.json'))
    expect(() => overlay.initializeConfigOverlay(source)).toThrow(/links/)
    fs.unlinkSync(path.join(source, 'pages/link.json'))
    const target = path.join(userData, 'configs/pages/order.json')
    fs.rmSync(target, { force: true })
    fs.symlinkSync(outside, target)
    expect(() => overlay.initializeConfigOverlay(source)).toThrow()
    expect(fs.readFileSync(outside, 'utf8')).toBe('unchanged')
  })

  it('rejects missing seeds, non-directory roots and smoke without override', () => {
    expect(() => overlay.initializeConfigOverlay(path.join(base, 'missing'))).toThrow()
    expect(fs.existsSync(userData)).toBe(false)
    fs.writeFileSync(userData, 'not-directory')
    expect(() => overlay.initializeConfigOverlay(source)).toThrow()
    process.env.GRM_SMOKE_TEST = '1'
    expect(() => overlay.initializeConfigOverlay(source)).toThrow(/GRM_TEMP_DATA_ROOT/)
    expect(paths.resolveJsonFilePath('configs/pages/order.json').path).toBe(null)
  })

  it('startup initializes the overlay before database migration and uses selected configs for legacy import', () => {
    const main = fs.readFileSync(new URL('../../electron/main.js', import.meta.url), 'utf8')
    expect(main.indexOf('initializeConfigOverlay(')).toBeLessThan(main.indexOf('await sqlite.initializeDatabase()'))
    const legacy = fs.readFileSync(new URL('../../electron/database/category-legacy-import.js', import.meta.url), 'utf8')
    expect(legacy).toContain("require('../utils/linux-config-overlay').getConfigOverlayRoot()")
  })
})
