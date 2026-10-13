// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const guard = require('../../electron/utils/destructive-path-guard')
const files = require('../../electron/utils/file-utils')
const roots = require('../../electron/utils/data-root')
let base: string
let data: string
let config: any
let environment: Record<string, string | undefined>
const keys = ['GRM_SMOKE_TEST', 'GRM_TEMP_DATA_ROOT']

// Intentionally /tmp, irrespective of a harness TMPDIR outside system trees.
// All real IO stays under the per-test synthetic directory.
describe.skipIf(process.platform !== 'linux')('Linux narrowly owned cleanup', () => {
  beforeEach(() => {
    environment = Object.fromEntries(keys.map(key => [key, process.env[key]]))
    keys.forEach(key => { delete process.env[key] })
    base = fs.mkdtempSync('/tmp/grm-owned-cleanup-')
    data = path.join(base, 'profile', 'SaveData')
    for (const name of ['covers', 'thumbnails', 'CustomPages', 'Backups', 'Settings']) {
      fs.mkdirSync(path.join(data, name), { recursive: true })
    }
    fs.mkdirSync(path.join(base, 'app'))
    fs.mkdirSync(path.join(base, 'GreenResourcesManager'))
    config = guard.buildGuardConfig({ dataDirectory: data, appRoot: path.join(base, 'app'), tempDir: path.join(base, 'GreenResourcesManager') })
    roots.configureDataRoot({ platform: 'linux', isPackaged: true, userData: path.dirname(data) })
    files.setDeleteGuardConfig(config)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    roots.configureDataRoot(null)
    files.setDeleteGuardConfig(null)
    for (const key of keys) {
      if (environment[key] === undefined) delete process.env[key]
      else process.env[key] = environment[key]
    }
    fs.rmSync(base, { recursive: true, force: true })
  })
  const denied = (target: string) => expect(guard.assertSafeDeletePath(target, config)).toMatchObject({ ok: false, code: 'PATH_FORBIDDEN' })

  it('deletes thumbnail/backup files and a CustomPages descendant via real file utilities', async () => {
    for (const name of ['thumbnails/obsolete.png', 'Backups/old.json']) {
      fs.writeFileSync(path.join(data, name), 'synthetic')
      expect(await files.deleteFile('SaveData/' + name)).toEqual({ success: true })
      expect(fs.existsSync(path.join(data, name))).toBe(false)
    }
    fs.mkdirSync(path.join(data, 'CustomPages/page/nested'), { recursive: true })
    fs.writeFileSync(path.join(data, 'CustomPages/page/nested/data.json'), '{}')
    expect(await files.deleteDirectory('SaveData/CustomPages/page')).toEqual({ success: true })
    expect(fs.existsSync(path.join(data, 'CustomPages/page'))).toBe(false)
    expect(fs.existsSync(path.join(data, 'CustomPages'))).toBe(true)
    expect(await files.deleteFile('SaveData/covers/already-missing.png')).toEqual({ success: true })
  })

  it('cleans exact production cover file destinations without allowing resource directories', async () => {
    for (const type of ['Video', 'AnimeSeries', 'Image', 'Audio', 'Game']) {
      const coverRoot = path.join(data, type, 'Covers')
      fs.mkdirSync(coverRoot, { recursive: true })
      fs.writeFileSync(path.join(coverRoot, 'old.png'), 'synthetic')
      expect(await files.deleteFile(`SaveData/${type}/Covers/old.png`)).toEqual({ success: true })
      expect((await files.deleteDirectory(coverRoot)).code).toBe('PATH_FORBIDDEN')
      fs.mkdirSync(path.join(coverRoot, 'nested'))
      expect((await files.deleteDirectory(path.join(coverRoot, 'nested'))).code).toBe('PATH_FORBIDDEN')
      denied(path.join(data, type))
      denied(path.join(data, type, 'resources.json'))
    }
  })

  it('permits an existing dedicated temp descendant only, not extra trusted roots or broad temp roots', () => {
    expect(guard.assertSafeDeletePath(path.join(base, 'GreenResourcesManager/cache.bin'), config).ok).toBe(true)
    config = guard.buildGuardConfig({ dataDirectory: data, extraTrustedRoots: [base] })
    denied(path.join(base, 'foreign/file'))
    config = guard.buildGuardConfig({ tempDir: '/var' })
    denied('/var/unrelated/file')
    config = guard.buildGuardConfig({ dataDirectory: '/etc/app-data' })
    denied('/etc/app-data/covers/file')
  })

  it('keeps roots, parents, protected files, unlisted data and external resources forbidden', async () => {
    for (const name of ['database.db', 'database.db-wal', 'database.db-shm', 'database.db-journal', 'settings.json', 'user.json', 'game.json', 'Settings/settings.json']) {
      fs.writeFileSync(path.join(data, name), '{}')
      expect((await files.deleteFile(path.join(data, name))).code).toBe('PATH_FORBIDDEN')
      expect(fs.readFileSync(path.join(data, name), 'utf8')).toBe('{}')
    }
    for (const target of ['/', '/home', '/tmp', '/var', base, path.dirname(data), data, path.join(base, 'app'), path.join(base, 'GreenResourcesManager'), path.join(data, 'covers'), path.join(data, 'CustomPages'), path.join(data, 'unlisted/file'), path.join(base, 'other-user/video.mp4'), path.join(data, 'covers/../../outside')]) denied(target)
  })

  it('rejects symlink roots, parent aliases, dangling links and links into another trusted root', async () => {
    const outside = path.join(base, 'external')
    fs.mkdirSync(outside)
    fs.writeFileSync(path.join(outside, 'keep'), 'sentinel')
    fs.symlinkSync(outside, path.join(data, 'covers/escape'), 'dir')
    fs.symlinkSync(path.join(data, 'thumbnails'), path.join(data, 'covers/other-owned'), 'dir')
    fs.symlinkSync(path.join(outside, 'missing'), path.join(data, 'covers/dangling'), 'dir')
    for (const name of ['escape', 'escape/keep', 'escape/missing', 'dangling', 'dangling/child', 'other-owned', 'other-owned/missing']) denied(path.join(data, 'covers', name))
    fs.symlinkSync(outside, path.join(data, 'Screenshots'), 'dir')
    denied(path.join(data, 'Screenshots/keep'))
    fs.symlinkSync(path.dirname(data), path.join(base, 'profile-alias'), 'dir')
    const alias = path.join(base, 'profile-alias/SaveData')
    config = guard.buildGuardConfig({ dataDirectory: alias })
    denied(path.join(alias, 'covers/missing'))
    expect(fs.readFileSync(path.join(outside, 'keep'), 'utf8')).toBe('sentinel')
  })

  it('rechecks ownership and root replacement rather than trusting startup configuration', () => {
    const original = fs.lstatSync.bind(fs)
    vi.spyOn(fs, 'lstatSync').mockImplementation(((target: any, ...args: any[]) => {
      const result = original(target, ...args)
      if (String(target) === path.join(data, 'covers')) return Object.assign(result, { uid: process.getuid!() + 1 })
      return result
    }) as any)
    denied(path.join(data, 'covers/cache.png'))
    vi.restoreAllMocks()
    fs.rmdirSync(path.join(data, 'covers'))
    fs.symlinkSync(path.join(data, 'thumbnails'), path.join(data, 'covers'), 'dir')
    denied(path.join(data, 'covers/cache.png'))
  })

  it('denies recursive deletion containing a foreign-owned child or nested external link', async () => {
    const page = path.join(data, 'CustomPages/page')
    fs.mkdirSync(page)
    const child = path.join(page, 'data.json')
    fs.writeFileSync(child, 'sentinel')
    const original = fs.lstatSync.bind(fs)
    vi.spyOn(fs, 'lstatSync').mockImplementation(((target: any, ...args: any[]) => {
      const result = original(target, ...args)
      if (String(target) === child) return Object.assign(result, { uid: process.getuid!() + 1 })
      return result
    }) as any)
    expect((await files.deleteDirectory(page)).code).toBe('PATH_FORBIDDEN')
    vi.restoreAllMocks()
    fs.symlinkSync(path.join(base, 'external-missing'), path.join(page, 'external'))
    expect((await files.deleteDirectory(page)).code).toBe('PATH_FORBIDDEN')
    expect(fs.readFileSync(child, 'utf8')).toBe('sentinel')
  })

  it('uses the selected custom or isolated data root, never the previous profile', async () => {
    const previous = path.join(data, 'covers/keep.png')
    fs.writeFileSync(previous, 'sentinel')
    const custom = path.join(base, 'custom')
    const selected = path.join(custom, 'SaveData')
    fs.mkdirSync(path.join(selected, 'covers'), { recursive: true })
    fs.writeFileSync(path.join(data, 'Settings/settings.json'), JSON.stringify({ settings: { saveDataLocation: 'custom', saveDataPath: custom } }))
    const sqliteSelected = require('../../electron/database/sqlite').getSaveDataDirectory()
    expect(sqliteSelected).toBe(selected)
    files.setDeleteGuardConfig(guard.buildGuardConfig({ dataDirectory: sqliteSelected }))
    fs.writeFileSync(path.join(selected, 'covers/old.png'), 'synthetic')
    expect(await files.deleteFile('SaveData/covers/old.png')).toEqual({ success: true })
    expect((await files.deleteFile(previous)).code).toBe('PATH_FORBIDDEN')
    process.env.GRM_TEMP_DATA_ROOT = path.join(base, 'isolated')
    process.env.GRM_SMOKE_TEST = '1'
    const isolated = roots.getSelectedSaveDataDir()
    fs.mkdirSync(path.join(isolated, 'covers'), { recursive: true })
    const sharedTemp = path.join(base, 'GreenResourcesManager')
    const sharedSentinel = path.join(sharedTemp, 'keep.bin')
    fs.writeFileSync(sharedSentinel, 'shared temp sentinel')
    files.setDeleteGuardConfig(guard.buildGuardConfig({ dataDirectory: isolated, tempDir: sharedTemp }))
    fs.writeFileSync(path.join(isolated, 'covers/old.png'), 'synthetic')
    expect(await files.deleteFile('SaveData/covers/old.png')).toEqual({ success: true })
    expect((await files.deleteFile(previous)).code).toBe('PATH_FORBIDDEN')
    expect(fs.readFileSync(previous, 'utf8')).toBe('sentinel')
    expect((await files.deleteFile(sharedSentinel)).code).toBe('PATH_FORBIDDEN')
    expect(fs.readFileSync(sharedSentinel, 'utf8')).toBe('shared temp sentinel')
  })

  it('fails closed for absolute cached paths when smoke isolation or selected storage changes', async () => {
    const target = path.join(data, 'covers/keep.png')
    fs.writeFileSync(target, 'sentinel')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    process.env.GRM_SMOKE_TEST = '1'
    expect((await files.deleteFile(target)).success).toBe(false)
    process.env.GRM_TEMP_DATA_ROOT = path.join(base, 'isolated')
    expect((await files.deleteFile(target)).success).toBe(false)
    keys.forEach(key => { delete process.env[key] })
    fs.writeFileSync(path.join(data, 'Settings/settings.json'), '{invalid')
    expect((await files.deleteFile(target)).success).toBe(false)
    expect(fs.readFileSync(target, 'utf8')).toBe('sentinel')
  })
})
