import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { expect, test, vi } from 'vitest'

const require = createRequire(import.meta.url)
const main = () => readFileSync('electron/main.js', 'utf8')

test('the ordinary main process owns two parameterless requests and the trusted host', () => {
  const source = main()
  expect(source).toMatch(/createPrivateHost\(/)
  for (const channel of ['private-library:open', 'private-library:lock']) {
    expect(source).toMatch(new RegExp("secureHandle\\(ipcMain, '" + channel + "'"))
  }
  expect(source).not.toMatch(/secureHandle\(ipcMain, 'private-library:request'/)
})

test('full and patch commits revoke before ordinary settings are read or written', async () => {
  const { createAppearanceSettingsCommitHandler, createAppearanceSettingsPatchCommitHandler } =
    require('../../electron/ipc/appearance-commit-events')
  const steps: string[] = []
  const lock = vi.fn(() => steps.push('lock'))
  const sqlite = {
    getSettingsFromSqlite: async () => { steps.push('read'); return { ok: false } },
    saveSettingsToSqlite: async () => { steps.push('save'); return { ok: false } },
    patchSettingsToSqlite: async () => { steps.push('patch'); return { ok: false } },
  }
  await createAppearanceSettingsCommitHandler(sqlite, () => [], lock)({}, { disguiseMode: true })
  await createAppearanceSettingsPatchCommitHandler(sqlite, () => [], lock)({}, [
    { op: 'set', path: ['disguiseMode'], value: true },
  ])
  expect(steps).toEqual(['lock', 'read', 'lock', 'save', 'lock', 'patch'])
})

test('disguise in General Settings requests lock before its first side effect', () => {
  const source = readFileSync('src/components/settings/GeneralSettings.vue', 'utf8')
  expect(source).toMatch(/privateLibraryLock\?\.\(\)[\s\S]{0,520}this\.updateSetting\('disguiseMode', requestedValue\)/)
})

test.skipIf(process.platform !== 'win32')('only a matched trusted witness opens the isolated host and power events revoke it', async () => {
  const { randomBytes } = await import('node:crypto')
  const { EventEmitter } = await import('node:events')
  const fs = await import('node:fs')
  const path = await import('node:path')
  const os = await import('node:os')
  const root = path.join(fs.realpathSync.native(os.tmpdir()), 'myhub-s02-' + randomBytes(16).toString('hex'))
  const witness = randomBytes(32).toString('hex')
  const ordinary = path.join(root, 'ordinary')
  const browser = path.join(root, 'browser')
  const database = path.join(ordinary, 'SaveData', 'database.db')
  const hostPath = require.resolve('../../electron/private/private-host')
  const store = require('../../electron/private/library-store')
  const controller = require('../../electron/private/private-window')
  const boundary = require('../../electron/private/ordinary-boundary')
  const powerMonitor = new EventEmitter()
  const opened = vi.fn(() => true)
  const locked = vi.fn()
  const disposed = vi.fn()
  const install = vi.spyOn(boundary, 'installPrivateBoundary').mockImplementation(() => {})
  vi.spyOn(store, 'createPrivateStore').mockReturnValue({ backup: { status: () => ({ available: true }) } })
  const createWindow = vi.spyOn(controller, 'createPrivateWindowController').mockReturnValue({
    open: opened, lock: locked, dispose: disposed,
  })
  const app = { isPackaged: false, getPath: () => browser, getAppPath: () => process.cwd(), exit: vi.fn() }
  const electron = { app, powerMonitor, nativeTheme: { shouldUseDarkColors: true } }
  let state = { library: 'ordinary:1', disguise: false, theme: 'd' }
  const readOrdinaryState = vi.fn(() => state)
  const options = { electron, getOrdinaryDataRoot: () => ordinary, readOrdinaryState }
  const createModule = () => {
    delete require.cache[hostPath]
    return require(hostPath)
  }
  fs.mkdirSync(root)
  try {
    fs.mkdirSync(path.dirname(database), { recursive: true })
    fs.mkdirSync(browser)
    fs.writeFileSync(database, '')
    fs.writeFileSync(path.join(root, '.myhub-s02-witness'), witness)
    vi.stubEnv('GRM_SMOKE_TEST', '1')
    vi.stubEnv('GRM_S02_PRIVATE_HOLD_OPEN', '1')
    const unavailable = { ok: false, code: 'PRIVATE_UNAVAILABLE' }
    const noInjection = createModule().createPrivateHost(options)
    noInjection.initialize()
    expect(noInjection.open()).toEqual(unavailable)
    expect(noInjection.shouldHoldSmokeWindow()).toBe(false)

    const rejected = createModule()
    expect(rejected.authorizePrivateSmokeTest({ root, witness: randomBytes(32).toString('hex') })).toBe(true)
    const wrongWitness = rejected.createPrivateHost(options)
    wrongWitness.initialize()
    expect(wrongWitness.open()).toEqual(unavailable)
    expect(wrongWitness.shouldHoldSmokeWindow()).toBe(false)
    expect(install).not.toHaveBeenCalled()

    vi.stubEnv('GRM_S02_PRIVATE_HOLD_OPEN', '0')
    const valid = createModule()
    expect(valid.authorizePrivateSmokeTest({ root, witness })).toBe(true)
    const host = valid.createPrivateHost(options)
    host.initialize()
    expect(valid.authorizePrivateSmokeTest({ root, witness })).toBe(false)
    expect(install).toHaveBeenCalledWith({ root: path.join(root, 'private'), ordinaryRoots: [ordinary, browser] })
    expect(fs.existsSync(path.join(root, 'private'))).toBe(false)
    expect(host.open()).toEqual({ ok: true })
    expect(host.shouldHoldSmokeWindow()).toBe(false)
    expect(readOrdinaryState).toHaveBeenLastCalledWith(database)
    const { canOpen, getTheme } = createWindow.mock.calls[0][0] as {
      canOpen: () => boolean
      getTheme: () => { theme: string, dark: boolean }
    }
    expect(canOpen()).toBe(true)
    expect(getTheme()).toEqual({ theme: 'd', dark: true })

    powerMonitor.emit('lock-screen')
    expect(locked).toHaveBeenLastCalledWith('lock-screen')
    expect(host.open()).toEqual(unavailable)
    expect(canOpen()).toBe(false)
    powerMonitor.emit('unlock-screen')
    expect(host.open()).toEqual({ ok: true })
    powerMonitor.emit('suspend')
    expect(locked).toHaveBeenLastCalledWith('suspend')
    expect(host.open()).toEqual(unavailable)
    powerMonitor.emit('resume')
    state = { ...state, disguise: true }
    expect(host.open()).toEqual(unavailable)
    expect(canOpen()).toBe(false)
    state = { ...state, disguise: false }
    expect(host.open()).toEqual({ ok: true })
    state = { ...state, library: 'ordinary:2' }
    expect(canOpen()).toBe(false)
    vi.useFakeTimers()
    vi.stubEnv('GRM_S02_PRIVATE_HOLD_OPEN', '1')
    expect(host.shouldHoldSmokeWindow()).toBe(true)
    fs.writeFileSync(path.join(root, '.myhub-s02-witness'), randomBytes(32).toString('hex'))
    expect(host.shouldHoldSmokeWindow()).toBe(false)
    fs.writeFileSync(path.join(root, '.myhub-s02-witness'), witness)
    vi.advanceTimersByTime(119_999)
    expect(host.shouldHoldSmokeWindow()).toBe(true)
    expect(app.exit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(app.exit).toHaveBeenCalledExactlyOnceWith(1)
    expect(host.shouldHoldSmokeWindow()).toBe(false)
    expect(disposed).toHaveBeenCalledOnce()
    expect(powerMonitor.listenerCount('lock-screen')).toBe(0)
  } finally {
    delete require.cache[hostPath]
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
