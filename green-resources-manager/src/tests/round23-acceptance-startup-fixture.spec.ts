// @vitest-environment node

import { afterEach, describe, expect, it, vi } from 'vitest'
import * as nodeFs from 'node:fs'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import saveManager from '../utils/SaveManager'
import { useNavigation } from '../composables/useNavigation'

const require = createRequire(import.meta.url)
const APP_ROOT = process.cwd()
const EXPECTED_STARTUP_SETTINGS = Object.freeze({
  lastView: 'home',
  hasShowUpdateDialog: true,
})

type FixtureDefinition = {
  startupSettings?: Record<string, unknown>
  byPage: Record<string, unknown[]>
  folders: unknown[]
  group: { members: unknown[] }
  resourceCount: number
  gameCount: number
  expected: Record<string, unknown>
  databasePath: string
}

type ResourceOwner = {
  registerDirectory: (label: string, value: string) => void
  registerFile: (label: string, value: string) => void
  registerProcess: (label: string, value: unknown) => void
}

type FixtureApi = {
  buildFixtureDefinition: (tempRoot: string, resourceOwner: ResourceOwner) => FixtureDefinition
  seedIsolatedFixture: (
    electronPath: string,
    tempRoot: string,
    userDataRoot: string,
    runId: string,
    fixture: FixtureDefinition,
    resourceOwner: ResourceOwner,
    io: Record<string, unknown>,
  ) => Promise<{ fixturePath: string; seedPath: string; exitCode: number; output: string }>
}

type SeedMode =
  | 'success'
  | 'initialize-false'
  | 'initialize-throw'
  | 'save-false'
  | 'save-throw'
  | 'read-false'
  | 'read-throw'
  | 'read-mismatch-home'
  | 'read-mismatch-dialog'

type SeedResult = {
  fixture: FixtureDefinition
  seed: { fixturePath: string; seedPath: string; exitCode: number; output: string }
  savedSettings: Record<string, unknown>[]
  readSettings: Record<string, unknown>[]
  resourceSaveCount: number
  folderCreateCount: number
  realSeedWrites: number
}

type OwnedRoot = { root: string; parent: string }
type CleanupRm = (target: string, options: { recursive: true; force: true }) => void

const ownedRoots: OwnedRoot[] = []
let windowStateInstalled = false
let installedWindowDescriptor: PropertyDescriptor | undefined

function registerOwnedRoot(root: string) {
  const absoluteRoot = path.resolve(root)
  const expectedParent = path.resolve(tmpdir())
  if (absoluteRoot === expectedParent || path.dirname(absoluteRoot) !== expectedParent || !absoluteRoot.startsWith(`${expectedParent}${path.sep}`)) {
    throw new Error(`refusing to register test root outside the expected temp parent: ${root}`)
  }
  if (ownedRoots.some(item => item.root === absoluteRoot)) throw new Error(`duplicate owned test root: ${absoluteRoot}`)
  ownedRoots.push({ root: absoluteRoot, parent: expectedParent })
  return absoluteRoot
}

function removeOwnedRoot(owned: OwnedRoot, remove: CleanupRm) {
  const absoluteRoot = path.resolve(owned.root)
  const expectedParent = path.resolve(tmpdir())
  if (
    absoluteRoot !== owned.root
    || owned.parent !== expectedParent
    || path.dirname(absoluteRoot) !== owned.parent
    || absoluteRoot === expectedParent
    || !absoluteRoot.startsWith(`${expectedParent}${path.sep}`)
  ) {
    throw new Error(`refusing to recursively remove an unowned test root: ${owned.root}`)
  }
  remove(absoluteRoot, { recursive: true, force: true })
}

function restoreInstalledWindow() {
  if (!windowStateInstalled) return
  try {
    if (installedWindowDescriptor) Object.defineProperty(globalThis, 'window', installedWindowDescriptor)
    else delete (globalThis as { window?: unknown }).window
  } finally {
    windowStateInstalled = false
    installedWindowDescriptor = undefined
  }
}

function cleanupOwnedState(remove: CleanupRm = (target, options) => rmSync(target, options)) {
  let firstError: unknown = null
  for (const owned of ownedRoots) {
    try {
      removeOwnedRoot(owned, remove)
    } catch (error) {
      if (firstError === null) firstError = error
    }
  }
  try {
    restoreInstalledWindow()
  } catch (error) {
    if (firstError === null) firstError = error
  }
  try {
    saveManager.__resetSettingsSaveStateForTest()
  } catch (error) {
    if (firstError === null) firstError = error
  }
  ownedRoots.length = 0
  return firstError
}

function extractFunction(source: string, declaration: string, nextDeclaration: string) {
  const start = source.indexOf(declaration)
  const end = source.indexOf(`\n${nextDeclaration}`, start)
  if (start < 0 || end < 0) throw new Error(`runner declaration not found: ${declaration}`)
  return source.slice(start, end)
}

function loadFixtureApi(): FixtureApi {
  const source = readFileSync(path.join(APP_ROOT, 'scripts/round23-resource-accept.cjs'), 'utf8')
  const buildSource = extractFunction(source, 'function buildFixtureDefinition(', 'async function probeStartupRootFailClosed(')
  const seedSource = extractFunction(source, 'async function seedIsolatedFixture(', 'async function runFormal(')
  const context = vm.createContext({
    fs: nodeFs,
    path,
    ROOT: APP_ROOT,
    ACCEPTANCE_HOLD_OPEN_ENV: 'GRM_ROUND23_ACCEPTANCE_HOLD_OPEN',
    spawnOwned: () => { throw new Error('seed spawn must be injected by the test') },
    waitForExit: async () => { throw new Error('seed wait must be injected by the test') },
    terminateOwnedProcess: async () => ({ terminated: false }),
    process: { env: {}, execPath: process.execPath },
    console: { log() {}, error() {} },
  })
  return vm.runInContext(`${buildSource}\n${seedSource}\n({ buildFixtureDefinition, seedIsolatedFixture })`, context) as FixtureApi
}

function makeOwner(): ResourceOwner {
  return {
    registerDirectory() {},
    registerFile() {},
    registerProcess() {},
  }
}

function makeDatabaseMock() {
  return class FakeDatabase {
    open = true
    prepare() {
      return { run() {} }
    }
    close() {
      this.open = false
    }
  }
}

async function runSeedScenario(api: FixtureApi, mode: SeedMode): Promise<SeedResult> {
  const tempRoot = registerOwnedRoot(mkdtempSync(path.join(tmpdir(), 'grm-round23-startup-fixture-')))
  const owner = makeOwner()
  const fixture = api.buildFixtureDefinition(tempRoot, owner)
  const writes = new Map<string, string>()
  const savedSettings: Record<string, unknown>[] = []
  const readSettings: Record<string, unknown>[] = []
  let resourceSaveCount = 0
  let folderCreateCount = 0
  let realSeedWrites = 0
  let spawned: { state: { exitCode: number; output: string } } | null = null
  let resolveExit: (() => void) | null = null
  const exitPromise = new Promise<void>(resolve => { resolveExit = resolve })

  const sqlite = {
    initializeDatabase: async () => {
      if (mode === 'initialize-throw') throw new Error('controlled initialize failure')
      return { ok: mode !== 'initialize-false' }
    },
    savePageResources: async () => {
      resourceSaveCount += 1
      return { ok: true }
    },
    saveSettingsToSqlite: async (settings: Record<string, unknown>) => {
      if (mode === 'save-throw') throw new Error('controlled settings save failure')
      savedSettings.push(JSON.parse(JSON.stringify(settings)) as Record<string, unknown>)
      return { ok: mode !== 'save-false' }
    },
    getSettingsFromSqlite: async () => {
      if (mode === 'read-throw') throw new Error('controlled settings read failure')
      if (mode === 'read-false') return { ok: false, message: 'controlled settings read rejection' }
      if (mode === 'read-mismatch-home') return { ok: true, settings: { lastView: 'games', hasShowUpdateDialog: true } }
      if (mode === 'read-mismatch-dialog') return { ok: true, settings: { lastView: 'home', hasShowUpdateDialog: 'true' } }
      const settings = savedSettings[savedSettings.length - 1] || {}
      readSettings.push(JSON.parse(JSON.stringify(settings)) as Record<string, unknown>)
      return { ok: true, settings }
    },
  }
  const repository = {
    createFolder: async () => {
      folderCreateCount += 1
      return { ok: true }
    },
  }
  const app = {
    whenReady: () => Promise.resolve(),
    exit: (code: number) => {
      if (spawned) spawned.state.exitCode = code
      resolveExit?.()
    },
  }
  const fakeRequire = (request: string) => {
    if (request === 'fs') return { readFileSync: (filePath: string) => writes.get(filePath) || (() => { throw new Error(`missing controlled fixture file: ${filePath}`) })() }
    if (request === 'path') return path
    if (request === 'electron') return { app }
    if (request.endsWith(path.join('electron', 'database', 'sqlite'))) return sqlite
    if (request.endsWith(path.join('electron', 'database', 'resource-folder-repository'))) return repository
    if (request === 'better-sqlite3') return makeDatabaseMock()
    throw new Error(`unexpected seed require: ${request}`)
  }
  const seedProcess = {
    cwd: () => APP_ROOT,
    execPath: process.execPath,
    env: {},
    stderr: { write: (value: string) => { if (spawned) spawned.state.output += value } },
  }
  const context = vm.createContext({ require: fakeRequire, process: seedProcess, console: { log() {}, error() {} } })
  const executeSeed = async (source: string) => {
    try {
      vm.runInContext(source, context)
      await exitPromise
    } catch (error) {
      if (spawned) {
        spawned.state.exitCode = 1
        spawned.state.output += String(error && (error as Error).stack || error)
      }
      resolveExit?.()
    }
  }
  const spawnOwned = (_electronPath: string, args: string[]) => {
    spawned = { state: { exitCode: 0, output: '' } }
    const seedSource = writes.get(args[0])
    if (!seedSource) throw new Error('controlled seed source was not generated')
    void executeSeed(seedSource)
    return { child: {}, state: spawned.state }
  }
  const seed = await api.seedIsolatedFixture(
    'controlled-electron',
    tempRoot,
    path.join(tempRoot, 'chromium-profile'),
    'startup-fixture-test-run',
    fixture,
    owner,
    {
      writeFile: (filePath: string, data: string) => { writes.set(filePath, data); realSeedWrites += 1 },
      spawnOwned,
      waitForExit: async () => { await exitPromise; return true },
      terminateOwnedProcess: async () => ({ terminated: true }),
      syntheticIo: true,
    },
  )
  return { fixture, seed, savedSettings, readSettings, resourceSaveCount, folderCreateCount, realSeedWrites }
}

function installElectronSettings(settingsResult: { ok: boolean; settings?: Record<string, unknown> }) {
  if (!windowStateInstalled) {
    installedWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
    windowStateInstalled = true
  }
  const electronApi = {
    sqliteGetSettings: async () => settingsResult,
    sqliteSaveSettings: async () => ({ ok: true }),
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { electronAPI: electronApi } })
}

function readVersionConsumerSource() {
  const source = readFileSync(path.join(APP_ROOT, 'src', 'App.vue'), 'utf8')
  const start = source.indexOf('    // 根据存档 hasShowUpdateDialog 决定是否显示版本更新弹窗')
  const end = source.indexOf('    // this.showVersionModal = true', start)
  if (start < 0 || end < 0) throw new Error('App version consumer boundaries not found')
  return source.slice(start, end)
}

async function runActualVersionConsumer() {
  const host = {
    showVersionModal: false,
    rendererMounted: true,
    $nextTick: (callback: () => void) => callback(),
  }
  const context = vm.createContext({ host, saveManager })
  return await vm.runInContext(`(async function () { ${readVersionConsumerSource()} return this.showVersionModal }).call(host)`, context) as boolean
}

afterEach(() => {
  const cleanupError = cleanupOwnedState()
  vi.restoreAllMocks()
  if (cleanupError) throw cleanupError
})

describe('Round 23 acceptance startup fixture', () => {
  it('builds the 42-resource fixture with a supported two-video group and only the two explicit startup settings', () => {
    const api = loadFixtureApi()
    const tempRoot = registerOwnedRoot(mkdtempSync(path.join(tmpdir(), 'grm-round23-startup-fixture-build-')))
    const fixture = api.buildFixtureDefinition(tempRoot, makeOwner())

    expect(fixture.resourceCount).toBe(42)
    expect(fixture.gameCount).toBe(32)
    expect(fixture.folders).toHaveLength(3)
    expect(fixture.group.members).toHaveLength(2)
    expect(fixture.startupSettings).toEqual(EXPECTED_STARTUP_SETTINGS)
    expect(Object.keys(fixture.startupSettings || {}).sort()).toEqual(['hasShowUpdateDialog', 'lastView'])
  })

  it('runs the generated seed script and persists then reads back the exact startup settings', async () => {
    const result = await runSeedScenario(loadFixtureApi(), 'success')

    expect(result.seed.exitCode).toBe(0)
    expect(result.savedSettings).toEqual([EXPECTED_STARTUP_SETTINGS])
    expect(result.readSettings).toEqual([EXPECTED_STARTUP_SETTINGS])
    expect(result.resourceSaveCount).toBe(Object.keys(result.fixture.byPage).length)
    expect(result.folderCreateCount).toBe(3)
    expect(result.realSeedWrites).toBe(2)
  })

  it.each([
    ['initialize-false', 'isolated database initialization failed'],
    ['initialize-throw', 'controlled initialize failure'],
    ['save-false', 'settings save failed'],
    ['save-throw', 'controlled settings save failure'],
    ['read-false', 'settings read failed'],
    ['read-throw', 'controlled settings read failure'],
    ['read-mismatch-home', 'startup settings read-back mismatch'],
    ['read-mismatch-dialog', 'startup settings read-back mismatch'],
  ] as const)('fails the generated seed and preserves the first setup error for %s', async (mode, expected) => {
    await expect(runSeedScenario(loadFixtureApi(), mode)).rejects.toThrow(expected)
  })

  it.each([
    ['none', { ok: false }, 'games', true],
    ['home-only', { ok: true, settings: { lastView: 'home' } }, 'home', true],
    ['read-only', { ok: true, settings: { hasShowUpdateDialog: true } }, 'games', false],
    ['both', { ok: true, settings: EXPECTED_STARTUP_SETTINGS }, 'home', false],
  ] as const)('keeps the actual startup consumers aligned for %s settings', async (_label, settingsResult, expectedView, expectedVersionModal) => {
    installElectronSettings(settingsResult)
    const pushed: string[] = []
    const navigation = useNavigation({
      router: { push: async (to) => { pushed.push(String((to as { name?: unknown }).name)); return undefined } },
      getRoute: () => ({ name: 'home', meta: {} } as never),
      saveManager,
      getHiddenViewIds: () => [],
      getValidViewIds: () => ['home', 'games', 'search', 'resource-library'],
    })

    await expect(navigation.restoreLastView()).resolves.toBe(expectedView)
    await expect(runActualVersionConsumer()).resolves.toBe(expectedVersionModal)
    expect(pushed).toEqual([expectedView])
  })

  it('restores the exact pre-existing window descriptor and object identity after installation', () => {
    const actualDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
    const sentinelWindow = { marker: 'pre-existing-window' }
    const sentinelDescriptor = { configurable: true, enumerable: false, writable: true, value: sentinelWindow }
    try {
      Object.defineProperty(globalThis, 'window', sentinelDescriptor)
      installElectronSettings({ ok: true, settings: EXPECTED_STARTUP_SETTINGS })
      expect((globalThis as { window?: unknown }).window).not.toBe(sentinelWindow)

      expect(cleanupOwnedState()).toBeNull()
      expect(Object.getOwnPropertyDescriptor(globalThis, 'window')).toEqual(sentinelDescriptor)
      expect((globalThis as { window?: unknown }).window).toBe(sentinelWindow)
    } finally {
      if (actualDescriptor) Object.defineProperty(globalThis, 'window', actualDescriptor)
      else delete (globalThis as { window?: unknown }).window
    }
  })

  it('does not touch an uninstalled window state during cleanup', () => {
    const actualDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
    const sentinelWindow = { marker: 'untouched-window' }
    const sentinelDescriptor = { configurable: true, enumerable: false, writable: true, value: sentinelWindow }
    try {
      Object.defineProperty(globalThis, 'window', sentinelDescriptor)
      expect(cleanupOwnedState()).toBeNull()
      expect(Object.getOwnPropertyDescriptor(globalThis, 'window')).toEqual(sentinelDescriptor)
      expect((globalThis as { window?: unknown }).window).toBe(sentinelWindow)
    } finally {
      if (actualDescriptor) Object.defineProperty(globalThis, 'window', actualDescriptor)
      else delete (globalThis as { window?: unknown }).window
    }
  })

  it('attempts every owned root and restores settings/window when the first removal fails', () => {
    const firstRoot = registerOwnedRoot(mkdtempSync(path.join(tmpdir(), 'grm-round23-startup-cleanup-first-')))
    const secondRoot = registerOwnedRoot(mkdtempSync(path.join(tmpdir(), 'grm-round23-startup-cleanup-second-')))
    const actualDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
    const resetSpy = vi.spyOn(saveManager, '__resetSettingsSaveStateForTest')
    const attempted: string[] = []
    const controlledRemove: CleanupRm = (target, options) => {
      attempted.push(target)
      if (attempted.length === 1) {
        rmSync(target, options)
        throw new Error('controlled cleanup failure')
      }
      rmSync(target, options)
    }
    try {
      installElectronSettings({ ok: true, settings: EXPECTED_STARTUP_SETTINGS })
      const cleanupError = cleanupOwnedState(controlledRemove)

      expect(cleanupError).toBeInstanceOf(Error)
      expect((cleanupError as Error).message).toBe('controlled cleanup failure')
      expect(attempted).toEqual([firstRoot, secondRoot])
      expect(nodeFs.existsSync(firstRoot)).toBe(false)
      expect(nodeFs.existsSync(secondRoot)).toBe(false)
      expect(Object.getOwnPropertyDescriptor(globalThis, 'window')).toEqual(actualDescriptor)
      expect(resetSpy).toHaveBeenCalledTimes(1)
    } finally {
      if (nodeFs.existsSync(firstRoot)) rmSync(firstRoot, { recursive: true, force: true })
      if (nodeFs.existsSync(secondRoot)) rmSync(secondRoot, { recursive: true, force: true })
      restoreInstalledWindow()
    }
  })

  it('refuses an unowned root before invoking recursive removal', () => {
    const unownedRoot = path.resolve(tmpdir())
    ownedRoots.push({ root: unownedRoot, parent: unownedRoot })
    const attempted: string[] = []

    const cleanupError = cleanupOwnedState((target) => { attempted.push(target) })

    expect(cleanupError).toBeInstanceOf(Error)
    expect((cleanupError as Error).message).toContain('unowned test root')
    expect(attempted).toEqual([])
  })
})
