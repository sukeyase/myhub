// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'

const require = createRequire(import.meta.url)
const roots = require('../../electron/utils/data-root')
const paths = require('../../electron/utils/path-resolution')
const files = require('../../electron/utils/file-utils')
const sqlite = require('../../electron/database/sqlite')
const activity = require('../../electron/database/resource-activity')
const guard = require('../../electron/utils/destructive-path-guard')
let base: string
let userData: string
let cwd: string
const keys = ['GRM_TEMP_DATA_ROOT', 'GRM_SMOKE_TEST', 'GRM_ACTIVITY_TEST_DB_PATH', 'VITEST', 'NODE_ENV']
let original: Record<string, string | undefined>

beforeEach(() => {
  original = Object.fromEntries(keys.map(key => [key, process.env[key]]))
  for (const key of keys.slice(0, 3)) delete process.env[key]
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-linux-storage-'))
  userData = path.join(base, 'profile')
  cwd = path.join(base, 'unrelated')
  fs.mkdirSync(cwd)
  vi.spyOn(process, 'cwd').mockReturnValue(cwd)
  roots.configureDataRoot({ platform: 'linux', isPackaged: true, userData })
})
afterEach(() => {
  roots.configureDataRoot(null)
  paths.clearPathEnv()
  files.setDeleteGuardConfig(null)
  sqlite.__resetTestDbPath()
  vi.restoreAllMocks()
  for (const key of keys) {
    if (original[key] === undefined) delete process.env[key]
    else process.env[key] = original[key]
  }
  fs.rmSync(base, { recursive: true, force: true })
})

function productionPaths() {
  delete process.env.VITEST
  delete process.env.NODE_ENV
}

// Test Linux path-denial semantics on a non-Linux host without probing /home.
// Native Linux continues to use the actual guard and filesystem owner checks.
function createSimulatedLinuxGuard() {
  const filename = require.resolve('../../electron/utils/destructive-path-guard')
  const loaded = { exports: {} }
  const absent = () => {
    const error = new Error('synthetic path does not exist') as NodeJS.ErrnoException
    error.code = 'ENOENT'
    throw error
  }
  const syntheticFs = { lstatSync: absent, realpathSync: Object.assign(absent, { native: absent }) }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    module: loaded, exports: loaded.exports,
    require: (name: string) => {
      if (name === 'path') return path.posix
      if (name === 'fs') return syntheticFs
      if (name === 'os') return { tmpdir: () => '/tmp', homedir: () => '/home/fixture' }
      throw new Error('unexpected Linux guard fixture dependency: ' + name)
    },
    process: { platform: 'linux', cwd: () => '/opt/synthetic-app', getuid: () => 1000 },
  })
  return loaded.exports as typeof guard
}

describe('packaged Linux writable storage', () => {
  it('selects stable userData independent of cwd and never reads legacy cwd settings', () => {
    const legacy = path.join(cwd, 'SaveData', 'Settings')
    fs.mkdirSync(legacy, { recursive: true })
    const legacySettings = JSON.stringify({ settings: { saveDataLocation: 'custom', saveDataPath: cwd } })
    fs.writeFileSync(path.join(legacy, 'settings.json'), legacySettings)
    productionPaths()
    expect(roots.getSaveDataDir()).toBe(path.join(userData, 'SaveData'))
    expect(sqlite.getDatabasePath()).toBe(path.join(userData, 'SaveData', 'database.db'))
    expect(activity.getDatabasePath()).toBe(path.join(userData, 'SaveData', 'database.db'))
    expect(fs.readFileSync(path.join(legacy, 'settings.json'), 'utf8')).toBe(legacySettings)
    expect(fs.existsSync(path.join(cwd, 'SaveData', 'database.db'))).toBe(false)
    roots.configureDataRoot({ platform: 'linux', isPackaged: true, userData })
    expect(sqlite.getSaveDataDirectory()).toBe(path.join(userData, 'SaveData'))
  })

  it.each([
    { platform: 'win32', isPackaged: true },
    { platform: 'linux', isPackaged: false },
    { platform: 'darwin', isPackaged: true },
  ])('preserves cwd behavior for $platform packaged=$isPackaged', context => {
    roots.configureDataRoot({ ...context, userData })
    expect(roots.getSaveDataDir()).toBe(path.join(cwd, 'SaveData'))
    expect(roots.resolveAppDataPath('SaveData/image.png')).toBe('SaveData/image.png')
    expect(paths.resolveJsonFilePath('SaveData/settings.json').path).toBe(path.join(cwd, 'SaveData/settings.json'))
  })

  it('keeps temp override above userData and ignores custom settings within override', () => {
    const override = path.join(base, 'override')
    process.env.GRM_TEMP_DATA_ROOT = override
    fs.mkdirSync(path.join(override, 'SaveData', 'Settings'), { recursive: true })
    fs.writeFileSync(path.join(override, 'SaveData', 'Settings', 'settings.json'), JSON.stringify({ settings: { saveDataLocation: 'custom', saveDataPath: cwd } }))
    expect(sqlite.getSaveDataDirectory()).toBe(path.join(override, 'SaveData'))
    expect(activity.getDatabasePath()).toBe(path.join(override, 'SaveData', 'database.db'))
    expect(paths.resolveJsonFilePath('SaveData/settings.json').path).toBe(path.join(override, 'SaveData/settings.json'))
    expect(fs.existsSync(userData)).toBe(false)
  })

  it('smoke without override fails closed through root, database and file operations', async () => {
    process.env.GRM_SMOKE_TEST = '1'
    expect(() => roots.getSaveDataDir()).toThrow(/GRM_TEMP_DATA_ROOT/)
    expect(() => sqlite.getSaveDataDirectory()).toThrow(/GRM_TEMP_DATA_ROOT/)
    expect(() => activity.getDatabasePath()).toThrow(/GRM_TEMP_DATA_ROOT/)
    expect((await files.writeFile('SaveData/no.bin', Buffer.from('no'))).success).toBe(false)
    expect((await files.ensureDirectory('SaveData/no')).success).toBe(false)
    expect(paths.resolveJsonFilePath('SaveData/no.json').path).toBe(null)
    expect(fs.existsSync(path.join(cwd, 'SaveData'))).toBe(false)
    expect(fs.existsSync(userData)).toBe(false)
  })

  it('JSON, binary, thumbnails, directories, listing, stats, text and covers agree', async () => {
    expect((await files.ensureDirectory('SaveData/covers')).success).toBe(true)
    expect((await files.writeJsonFile('SaveData/settings.json', { value: 1 })).success).toBe(true)
    expect((await files.readJsonFile('SaveData/settings.json')).data).toEqual({ value: 1 })
    expect((await files.writeFile('SaveData/covers/text.txt', Buffer.from('hello'))).success).toBe(true)
    expect((await files.readTextFile('SaveData/covers/text.txt')).content).toBe('hello')
    expect((await files.getFileStats('SaveData/covers/text.txt')).size).toBe(5)
    expect((await files.listFiles('SaveData/covers')).files).toContain('text.txt')
    expect((await files.saveThumbnail('SaveData/covers/image.png', 'data:image/png;base64,YQ==')).success).toBe(true)
    const source = path.join(base, 'source.png')
    fs.writeFileSync(source, 'image')
    const cover = await files.saveCoverToFolder(source, 'SaveData', 'games', 'game1')
    expect(cover.success).toBe(true)
    expect(fs.readFileSync(path.join(userData, 'SaveData', cover.coverPath), 'utf8')).toBe('image')
    const inline = await files.saveCoverFromDataUrl('data:image/png;base64,YQ==', 'SaveData', 'games', 'game2')
    expect(inline.success).toBe(true)
    expect(fs.existsSync(path.join(userData, 'SaveData', inline.coverPath))).toBe(true)
    expect(fs.existsSync(path.join(cwd, 'SaveData'))).toBe(false)
  })

  it('does not redirect absolute resources/custom paths or ordinary relative paths', async () => {
    for (const input of [path.join(base, 'external.png'), 'D:\\media\\cover.png', '\\\\server\\share\\file', 'media/cover.png']) {
      expect(roots.resolveAppDataPath(input)).toBe(input)
    }
    const custom = path.join(base, 'custom')
    fs.mkdirSync(custom)
    await files.writeJsonFile('SaveData/Settings/settings.json', { settings: { saveDataLocation: 'custom', saveDataPath: custom } })
    expect(sqlite.getSaveDataDirectory()).toBe(path.join(custom, 'SaveData'))
    expect(activity.getDatabasePath()).toBe(path.join(custom, 'SaveData', 'database.db'))
    expect(paths.resolveJsonFilePath('SaveData/pages/p.json').path).toBe(path.join(custom, 'SaveData/pages/p.json'))
    expect((await files.writeFile('SaveData/covers/custom.bin', Buffer.from('selected'))).success).toBe(true)
    expect(fs.existsSync(path.join(userData, 'SaveData/covers/custom.bin'))).toBe(false)
    expect(fs.existsSync(path.join(custom, 'SaveData/covers/custom.bin'))).toBe(true)
  })

  it.each(['missing', 'relative', 'malformed'])('fails closed for %s custom storage instead of opening another library', async kind => {
    const settings = path.join(userData, 'SaveData/Settings')
    fs.mkdirSync(settings, { recursive: true })
    fs.writeFileSync(path.join(settings, 'settings.json'), kind === 'malformed' ? '{bad' : JSON.stringify({ settings: {
      saveDataLocation: 'custom', saveDataPath: kind === 'relative' ? 'relative' : path.join(base, 'missing'),
    } }))
    productionPaths()
    expect(() => sqlite.getDatabasePath()).toThrow()
    expect(() => activity.getDatabasePath()).toThrow()
    expect((await files.writeFile('SaveData/no.bin', Buffer.from('no'))).success).toBe(false)
    expect(fs.existsSync(path.join(userData, 'SaveData/database.db'))).toBe(false)
    expect(fs.existsSync(path.join(cwd, 'SaveData'))).toBe(false)
  })

  it('rejects relative SaveData traversal without changing external path semantics', async () => {
    for (const input of ['SaveData/../outside', 'SaveData\\..\\outside']) {
      expect(() => roots.resolveAppDataPath(input)).toThrow(/traversal/)
      expect((await files.writeFile(input, Buffer.from('no'))).success).toBe(false)
    }
    expect(fs.existsSync(path.join(base, 'outside'))).toBe(false)
  })

  it('does not fall back to cwd when userData is invalid or cannot be created', () => {
    productionPaths()
    roots.configureDataRoot({ platform: 'linux', isPackaged: true, userData: null })
    expect(() => sqlite.getDatabasePath()).toThrow(/userData/)
    roots.configureDataRoot({ platform: 'linux', isPackaged: true, userData })
    fs.writeFileSync(userData, 'not a directory')
    expect(() => sqlite.getDatabasePath()).toThrow()
    expect(fs.existsSync(path.join(cwd, 'SaveData'))).toBe(false)
  })

  it('snapshot test path keeps priority over smoke and unavailable runtime root', () => {
    const injected = path.join(base, 'injected.db')
    fs.writeFileSync(injected, 'synthetic')
    sqlite.__setTestDbPath(injected)
    process.env.GRM_SMOKE_TEST = '1'
    roots.configureDataRoot({ platform: 'linux', isPackaged: true, userData: null })
    expect(sqlite.getExistingDatabasePathForSnapshot()).toBe(injected)
    sqlite.__resetTestDbPath()
    expect(() => sqlite.getExistingDatabasePathForSnapshot()).toThrow(/DATABASE_SNAPSHOT_SOURCE_UNAVAILABLE/)
  })

  it('snapshot lookup reads selected root and retains strict no-create/malformed-settings denials', () => {
    productionPaths()
    const selected = path.join(userData, 'SaveData')
    fs.mkdirSync(path.join(selected, 'Settings'), { recursive: true })
    fs.writeFileSync(path.join(selected, 'database.db'), 'synthetic snapshot source')
    expect(sqlite.getExistingDatabasePathForSnapshot()).toBe(path.join(selected, 'database.db'))
    fs.writeFileSync(path.join(selected, 'Settings/settings.json'), '{bad')
    expect(() => sqlite.getExistingDatabasePathForSnapshot()).toThrow(/DATABASE_SNAPSHOT_SOURCE_UNAVAILABLE/)
    expect(fs.existsSync(path.join(cwd, 'SaveData'))).toBe(false)
  })

  it('delete resolution allows owned Linux cache children and preserves protected paths', async () => {
    const selected = roots.getSaveDataDir()
    fs.mkdirSync(path.join(selected, 'covers'), { recursive: true })
    fs.mkdirSync(path.join(selected, 'Settings'))
    fs.writeFileSync(path.join(selected, 'database.db'), 'protected')
    fs.writeFileSync(path.join(selected, 'Settings/settings.json'), '{}')
    fs.writeFileSync(path.join(selected, 'covers/obsolete.png'), 'safe')
    files.setDeleteGuardConfig(guard.buildGuardConfig({ dataDirectory: selected, appRoot: cwd, tempDir: path.join(base, 'tmp') }))
    expect((await files.deleteDirectory('SaveData')).code).toBe('PATH_FORBIDDEN')
    expect((await files.deleteFile('SaveData/database.db')).code).toBe('PATH_FORBIDDEN')
    expect((await files.deleteFile('SaveData/Settings/settings.json')).code).toBe('PATH_FORBIDDEN')
    expect((await files.deleteFile('SaveData/covers/obsolete.png')).success).toBe(true)
    expect(fs.existsSync(path.join(selected, 'covers/obsolete.png'))).toBe(false)
    const homeLibrary = '/home/synthetic-user/profile/SaveData'
    const homeGuardApi = process.platform === 'linux' ? guard : createSimulatedLinuxGuard()
    const homeGuard = homeGuardApi.buildGuardConfig({ dataDirectory: homeLibrary, appRoot: process.platform === 'linux' ? cwd : '/opt/synthetic-app' })
    expect(homeGuardApi.assertSafeDeletePath(homeLibrary + '/covers/obsolete.png', homeGuard, { kind: 'file' }).code).toBe('PATH_FORBIDDEN')
    expect(fs.existsSync(path.join(selected, 'database.db'))).toBe(true)
  })
})


// Execute actual handler bodies with only transport/external dependencies stubbed.
function loadHandlers(name: string, extra: Record<string, any> = {}) {
  const filename = new URL(`../../electron/ipc/${name}.js`, import.meta.url)
  const localRequire = createRequire(filename)
  const callbacks: Record<string, (...args: any[]) => any> = {}
  const module = { exports: {} as any }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    module, console, process,
    require: (id: string) => {
      if (id === '../utils/ipc-gate') return { secureHandle: (_ipc: any, channel: string, handler: any) => { callbacks[channel] = handler } }
      if (id in extra) return extra[id]
      return localRequire(id)
    },
  })
  return { handlers: module.exports, callbacks }
}

describe('selected storage IPC boundaries', () => {
  it('preserves default-directory IPC meaning while initialization returns selected storage or null', async () => {
    const custom = path.join(base, 'custom')
    fs.mkdirSync(custom)
    await files.writeJsonFile('SaveData/Settings/settings.json', { settings: { saveDataLocation: 'custom', saveDataPath: custom } })
    const { handlers, callbacks } = loadHandlers('settings-handlers')
    handlers.registerIpcHandlers({}, {}, {}, () => null)
    expect(callbacks['get-save-data-directory']({})).toBe(path.join(userData, 'SaveData'))
    expect(callbacks['get-save-data-directory']({}, 'initialization')).toBe(path.join(custom, 'SaveData'))
    roots.configureDataRoot({ platform: 'win32', isPackaged: true, userData })
    expect(callbacks['get-save-data-directory']({}, 'initialization')).toBe(null)
    expect(callbacks['get-save-data-directory']({})).toBe(path.join(cwd, 'SaveData'))
  })

  it('rejects packaged Linux relocation before dialog, copy or bootstrap changes', async () => {
    const current = path.join(base, 'current')
    const target = path.join(base, 'target')
    fs.mkdirSync(path.join(current, 'SaveData'), { recursive: true })
    fs.writeFileSync(path.join(current, 'SaveData/database.db'), 'synthetic live database')
    await files.writeJsonFile('SaveData/Settings/settings.json', { settings: { saveDataLocation: 'custom', saveDataPath: current } })
    const bootstrap = path.join(userData, 'SaveData/Settings/settings.json')
    const originalBytes = fs.readFileSync(bootstrap)
    const dialog = { showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: [target] })) }
    const { handlers, callbacks } = loadHandlers('settings-handlers')
    handlers.registerIpcHandlers({}, {}, dialog, () => null)
    expect(await callbacks['set-save-data-directory']({})).toMatchObject({ success: false, code: 'STORAGE_RELOCATION_UNSUPPORTED' })
    expect(dialog.showOpenDialog).not.toHaveBeenCalled()
    expect(fs.existsSync(target)).toBe(false)
    expect(fs.readFileSync(bootstrap)).toEqual(originalBytes)
    expect(fs.readFileSync(path.join(current, 'SaveData/database.db'), 'utf8')).toBe('synthetic live database')
    expect(roots.getSelectedSaveDataDir()).toBe(path.join(current, 'SaveData'))
    roots.configureDataRoot({ platform: 'win32', isPackaged: true, userData })
    dialog.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] })
    expect(await callbacks['set-save-data-directory']({})).toMatchObject({ success: false, code: 'STORAGE_RELOCATION_UNSUPPORTED' })
    expect(dialog.showOpenDialog).not.toHaveBeenCalled()
  })

  it('cover URL, existence, size, image list and backup boundary share selected custom root', async () => {
    const custom = path.join(base, 'custom')
    fs.mkdirSync(custom)
    await files.writeJsonFile('SaveData/Settings/settings.json', { settings: { saveDataLocation: 'custom', saveDataPath: custom } })
    await files.writeFile('SaveData/covers/image.png', Buffer.from('image'))
    const snapshot = vi.fn(async () => ({ success: true }))
    const pathUtils = { normalizePath: (value: string) => path.normalize(value) }
    const { handlers, callbacks } = loadHandlers('file-handlers', {
      electron: { shell: {} }, 'adm-zip': class {}, '../utils/path-utils': pathUtils,
      '../services/save-data-backup': { backupSaveDataDirectory: snapshot },
    })
    handlers.registerIpcHandlers({}, files, pathUtils)
    const selected = path.join(custom, 'SaveData')
    expect((await callbacks['get-cover-full-path']({}, 'covers/image.png', 'SaveData')).fullPath).toBe(path.join(selected, 'covers/image.png'))
    expect((await callbacks['check-file-exists']({}, 'SaveData/covers/image.png')).exists).toBe(true)
    expect(await callbacks['check-files-exist']({}, ['SaveData/covers/image.png', 'SaveData/covers/missing.png', 'SaveData/../outside', null])).toEqual({ success: true, results: [true, false, null, null] })
    expect(await callbacks['check-files-exist']({}, Array(129).fill('SaveData/covers/image.png'))).toEqual({ success: false })
    expect((await callbacks['get-folder-size']({}, 'SaveData/covers')).size).toBe(5)
    expect((await callbacks['list-image-files']({}, 'SaveData/covers')).files).toEqual([path.join(selected, 'covers/image.png')])
    await callbacks['backup-save-data-directory']({}, 'SaveData', 3)
    expect(snapshot).toHaveBeenCalledWith(selected, 3)
    expect(fs.existsSync(path.join(cwd, 'SaveData'))).toBe(false)
  })

  it('resolves copied and legacy SaveData-prefixed cover paths through the actual default and selected profiles', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/qZ8AAAAASUVORK5CYII=',
      'base64',
    )
    const pathUtils = { normalizePath: (value: string) => path.normalize(value) }
    const { handlers, callbacks } = loadHandlers('file-handlers', {
      electron: { shell: {} }, 'adm-zip': class {}, '../utils/path-utils': pathUtils,
      '../services/save-data-backup': { backupSaveDataDirectory: vi.fn(async () => ({ success: true })) },
    })
    handlers.registerIpcHandlers({}, files, pathUtils)

    async function expectResolvedCover(root: string, source: string) {
      const target = path.join(root, source.replace(/^SaveData[\\/]/i, '').replace(/\//g, path.sep))
      expect(fs.existsSync(target)).toBe(true)
      expect(fs.readFileSync(target).subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      const result = await callbacks['get-cover-full-path']({}, source, 'SaveData')
      expect(result).toEqual({ success: true, fullPath: target })
      expect(fs.existsSync(result.fullPath)).toBe(true)
    }

    const defaultRoot = path.join(userData, 'SaveData')
    await files.writeFile('SaveData/games/covers/default-cover.png', png)
    await files.writeFile('SaveData/covers/generated-video/default-thumbnail.png', png)
    await expectResolvedCover(defaultRoot, 'games/covers/default-cover.png')
    await expectResolvedCover(defaultRoot, 'SaveData/covers/generated-video/default-thumbnail.png')

    const custom = path.join(base, 'selected-profile')
    fs.mkdirSync(custom)
    await files.writeJsonFile('SaveData/Settings/settings.json', {
      settings: { saveDataLocation: 'custom', saveDataPath: custom },
    })
    const selectedRoot = path.join(custom, 'SaveData')
    await files.writeFile('SaveData/games/covers/selected-cover.png', png)
    await files.writeFile('SaveData/covers/generated-video/selected-thumbnail.png', png)
    await expectResolvedCover(selectedRoot, 'games/covers/selected-cover.png')
    await expectResolvedCover(selectedRoot, 'SaveData/covers/generated-video/selected-thumbnail.png')

    const remote = 'https://example.test/cover.png?q=1#preview'
    expect(await callbacks['get-cover-full-path']({}, remote, 'SaveData'))
      .toEqual({ success: true, fullPath: remote })
    const absolute = path.join(selectedRoot, 'games', 'covers', 'selected-cover.png')
    expect(await callbacks['get-cover-full-path']({}, absolute, 'SaveData'))
      .toEqual({ success: true, fullPath: absolute })
    expect(await callbacks['get-cover-full-path']({}, '../outside.png', 'SaveData'))
      .toMatchObject({ success: false })
    expect(fs.existsSync(path.join(base, 'outside.png'))).toBe(false)
  })
})


describe('storage preload semantic contract', () => {
  it('keeps a single fixed direct invoke and forwards optional initialization mode without eager IPC', async () => {
    const source = fs.readFileSync(new URL('../../electron/preload.js', import.meta.url), 'utf8')
    const manifest = JSON.parse(fs.readFileSync(new URL('../../scripts/preload-semantic-contract.json', import.meta.url), 'utf8'))
    const semantic = require('../../scripts/preload-semantic-contract.cjs')
    expect(manifest.defaultApis.invokes.find((row: any[]) => row[0] === 'getSaveDataDirectory')).toEqual(['getSaveDataDirectory', 'get-save-data-directory', 1])
    const analysis = semantic.analyzePreloadSemantics(source, manifest)
    expect(analysis.ok, analysis.errors.join('\n')).toBe(true)
    let api: any
    const invoke = vi.fn(async (...args: unknown[]) => args)
    vm.runInNewContext(source, {
      require: (id: string) => {
        if (id !== 'electron') throw new Error('Unexpected preload dependency')
        return {
          contextBridge: { exposeInMainWorld: (_name: string, value: any) => { api = value } },
          ipcRenderer: { invoke, on: vi.fn(), removeListener: vi.fn(), removeAllListeners: vi.fn() },
        }
      },
      window: { addEventListener: vi.fn() }, console: { log: vi.fn() },
    })
    expect(invoke).not.toHaveBeenCalled()
    await api.getSaveDataDirectory()
    await api.getSaveDataDirectory('initialization')
    const operations = [{ op: 'set', path: ['customAppTitle'], value: 'Synthetic' }]
    const initialSettings = { theme: 'auto' }
    const achievementUpdates = { synthetic: true }
    await api.sqlitePatchSettings(operations, initialSettings)
    await api.achievementUpdateStates(achievementUpdates)
    await api.achievementEnsureInitialized()
    expect(invoke.mock.calls).toEqual([
      ['get-save-data-directory', undefined], ['get-save-data-directory', 'initialization'],
      ['sqlite-patch-settings', operations, initialSettings],
      ['achievement-update-states', achievementUpdates],
      ['achievement-ensure-initialized'],
    ])
    const original = "getSaveDataDirectory: (mode) => ipcRenderer.invoke('get-save-data-directory', mode)"
    for (const replacement of [
      "getSaveDataDirectory: (mode) => ipcRenderer.invoke('other-directory', mode)",
      "getSaveDataDirectory: (mode) => ipcRenderer.invoke('get-save-data-directory', 'initialization')",
      "getSaveDataDirectory: (mode) => mode ? ipcRenderer.invoke('get-save-data-directory', mode) : ipcRenderer.invoke('get-save-data-directory')",
    ]) {
      expect(semantic.analyzePreloadSemantics(source.replace(original, replacement), manifest).ok).toBe(false)
    }
  })
})
