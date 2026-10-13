// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const smokeHooks = require('../../electron/smoke/smoke-hooks') as {
  shouldHoldOpenForAcceptance: (options?: { env?: NodeJS.ProcessEnv; fsApi?: Record<string, unknown> }) => boolean
  ACCEPTANCE_HOLD_OPEN_ENV: string
}

const envNames = [
  'GRM_SMOKE_TEST',
  'GRM_ROUND23_ACCEPTANCE_HOLD_OPEN',
  'GRM_TEMP_DATA_ROOT',
  'GRM_ROUND23_ROOT_TOKEN',
  'GRM_ROUND23_RUN_ID',
]

type OwnedRoot = { root: string; token: string; runId: string }

function removeOwnedRoot(root: string, ownedRoots: readonly string[]) {
  const absoluteRoot = resolve(root)
  const temporaryRoot = resolve(tmpdir())
  if (!isAbsolute(root) || absoluteRoot === temporaryRoot || !ownedRoots.includes(absoluteRoot)) {
    throw new Error(`refusing to recursively remove unowned lifecycle root: ${root}`)
  }
  rmSync(absoluteRoot, { recursive: true, force: true })
}

function createOwnedRoot(ownedRoots: string[], markerOverrides: Record<string, unknown> = {}): OwnedRoot {
  const root = mkdtempSync(join(tmpdir(), 'grm-round23-lifecycle-'))
  const absoluteRoot = resolve(root)
  ownedRoots.push(absoluteRoot)
  const token = 'owned-token-round23'
  const runId = 'lifecycle-test-run'
  try {
    writeFileSync(join(absoluteRoot, '.grm-round23-owned-root.json'), JSON.stringify({
      version: 1,
      owner: 'round23-electron-acceptance',
      root: absoluteRoot,
      token,
      ...markerOverrides,
    }), 'utf8')
    return { root: absoluteRoot, token, runId }
  } catch (error) {
    try { removeOwnedRoot(absoluteRoot, ownedRoots) } catch { /* preserve the first setup error */ }
    throw error
  }
}

function envFor(root: OwnedRoot, overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    GRM_SMOKE_TEST: '1',
    [smokeHooks.ACCEPTANCE_HOLD_OPEN_ENV]: '1',
    GRM_TEMP_DATA_ROOT: root.root,
    GRM_ROUND23_ROOT_TOKEN: root.token,
    GRM_ROUND23_RUN_ID: root.runId,
    ...overrides,
  }
}

function makeWindowClass(state: { app: { quit: ReturnType<typeof vi.fn>; getAppPath: () => string }; instances: any[] }) {
  return class MockBrowserWindow extends EventEmitter {
    webContents: any
    private destroyed = false

    constructor(public options: Record<string, unknown>) {
      super()
      this.webContents = new EventEmitter()
      this.webContents.id = 23001 + state.instances.length
      this.webContents.isDestroyed = () => this.destroyed
      this.webContents.executeJavaScript = vi.fn().mockResolvedValue({ hasElectronAPI: true, keys: ['getSaveDataDirectory'] })
      this.webContents.getURL = () => 'http://localhost:5173/'
      this.webContents.setWindowOpenHandler = vi.fn()
      this.webContents.openDevTools = vi.fn()
      this.loadURL = vi.fn().mockResolvedValue(undefined)
      this.loadFile = vi.fn().mockResolvedValue(undefined)
      this.show = vi.fn()
      state.instances.push(this)
    }

    isDestroyed() { return this.destroyed }
    show: any
    loadURL: any
    loadFile: any
  }
}

function installMainWindowModules(options: { failRequest?: (request: string) => Error | undefined } = {}) {
  const moduleApi = require('node:module') as { _load: Function }
  const originalLoad = moduleApi._load
  const state = { app: { quit: vi.fn(), getAppPath: () => process.cwd() }, instances: [] as any[] }
  const BrowserWindow = makeWindowClass(state)
  const modulePath = require.resolve('../../electron/window/main-window')
  const originalCacheEntry = require.cache[modulePath]
  let restored = false
  const restore = () => {
    if (restored) return
    moduleApi._load = originalLoad
    if (originalCacheEntry) require.cache[modulePath] = originalCacheEntry
    else delete require.cache[modulePath]
    restored = true
  }
  moduleApi._load = function (request: string, parent: unknown, isMain: boolean) {
    const forcedError = options.failRequest?.(request)
    if (forcedError) throw forcedError
    if (request === 'electron') return { BrowserWindow, app: state.app }
    if (request.endsWith('/resolve-preload-path') || request.endsWith('\\resolve-preload-path')) return { resolvePreloadPath: () => resolve(process.cwd(), 'electron', 'preload.js') }
    if (request.endsWith('/validate-sender-frame') || request.endsWith('\\validate-sender-frame')) return { isPageAllowedForRole: () => true }
    if (request.endsWith('/trusted-webcontents') || request.endsWith('\\trusted-webcontents')) return { registerTrustedWebContents: vi.fn(), unregisterTrustedWebContents: vi.fn() }
    return originalLoad.call(this, request, parent, isMain)
  }
  try {
    delete require.cache[modulePath]
    const mainWindow = require('../../electron/window/main-window') as { createMainWindow: Function }
    return {
      state,
      mainWindow,
      restore,
    }
  } catch (error) {
    restore()
    throw error
  }
}

async function finishPageLoad(window: any) {
  window.webContents.emit('did-finish-load')
  await Promise.resolve()
  await Promise.resolve()
  await vi.advanceTimersByTimeAsync(801)
  await Promise.resolve()
}

function closeWindow(window: any) {
  window.emit('closed')
}

describe('Round 23 smoke acceptance lifecycle', () => {
  const previousEnv: Partial<NodeJS.ProcessEnv> = {}
  let installed: ReturnType<typeof installMainWindowModules> | null = null
  let ownedRoots: string[] = []

  beforeEach(() => {
    vi.useFakeTimers()
    for (const name of envNames) previousEnv[name] = process.env[name]
    installed = installMainWindowModules()
  })

  afterEach(() => {
    if (installed) {
      for (const window of installed.state.instances) closeWindow(window)
      installed.restore()
      installed = null
    }
    for (const name of envNames) {
      if (previousEnv[name] === undefined) delete process.env[name]
      else process.env[name] = previousEnv[name]
    }
    while (ownedRoots.length) {
      const root = ownedRoots[ownedRoots.length - 1]
      removeOwnedRoot(root, ownedRoots)
      ownedRoots.pop()
    }
    vi.useRealTimers()
  })

  it('普通模式不安排自动退出', async () => {
    delete process.env.GRM_SMOKE_TEST
    delete process.env[smokeHooks.ACCEPTANCE_HOLD_OPEN_ENV]
    const window = installed!.mainWindow.createMainWindow(true, () => false, () => null, () => {})
    await finishPageLoad(window)
    expect(installed!.state.app.quit).not.toHaveBeenCalled()
  })

  it('普通 smoke 保持既有 page-loaded 后单次 800ms 退出契约', async () => {
    process.env.GRM_SMOKE_TEST = '1'
    delete process.env[smokeHooks.ACCEPTANCE_HOLD_OPEN_ENV]
    const window = installed!.mainWindow.createMainWindow(true, () => false, () => null, () => {})
    await finishPageLoad(window)
    expect(installed!.state.app.quit).toHaveBeenCalledTimes(1)
  })

  it('main-window require 失败时恢复原 loader 与原 cache，失败后下一次正常加载仍可用', () => {
    installed!.restore()
    installed = null
    const moduleApi = require('node:module') as { _load: Function }
    const modulePath = require.resolve('../../electron/window/main-window')
    const originalLoad = moduleApi._load
    const originalCacheEntry = require.cache[modulePath]
    const originalError = new Error('controlled main-window load failure')
    expect(() => installMainWindowModules({
      failRequest: request => request.includes('electron/window/main-window') || request.includes('electron\\window\\main-window') ? originalError : undefined,
    })).toThrowError(originalError)
    expect(moduleApi._load).toBe(originalLoad)
    expect(require.cache[modulePath]).toBe(originalCacheEntry)

    installed = installMainWindowModules()
    expect(installed.mainWindow.createMainWindow(true, () => false, () => null, () => {})).toBeDefined()
  })

  it('合法 owned 长验收条件通过时不安排自动退出', async () => {
    const owned = createOwnedRoot(ownedRoots)
    Object.assign(process.env, envFor(owned))
    const window = installed!.mainWindow.createMainWindow(true, () => false, () => null, () => {})
    await finishPageLoad(window)
    expect(installed!.state.app.quit).not.toHaveBeenCalled()
    expect(smokeHooks.shouldHoldOpenForAcceptance({ env: envFor(owned) })).toBe(true)
  })

  it.each([
    ['无 smoke', { GRM_SMOKE_TEST: undefined }],
    ['开关关闭', { GRM_ROUND23_ACCEPTANCE_HOLD_OPEN: undefined }],
    ['缺 root', { GRM_TEMP_DATA_ROOT: undefined }],
    ['缺 token', { GRM_ROUND23_ROOT_TOKEN: undefined }],
    ['缺 runId', { GRM_ROUND23_RUN_ID: undefined }],
  ])('%s 时不能启用 owned 保活', (_label, overrides) => {
    const owned = createOwnedRoot(ownedRoots)
    expect(smokeHooks.shouldHoldOpenForAcceptance({ env: envFor(owned, overrides) })).toBe(false)
  })

  it.each([
    ['marker root mismatch', { root: 'not-owned-root' }],
    ['marker owner mismatch', { owner: 'other-owner' }],
  ])('%s 时实际 did-finish-load consumer 仍安排退出', async (_label, markerOverrides) => {
    const owned = createOwnedRoot(ownedRoots, markerOverrides)
    Object.assign(process.env, envFor(owned))
    const window = installed!.mainWindow.createMainWindow(true, () => false, () => null, () => {})
    await finishPageLoad(window)
    expect(installed!.state.app.quit).toHaveBeenCalledTimes(1)
  })

  it('磁盘路径和 OS temp 根不能启用保活', () => {
    const root = createOwnedRoot(ownedRoots)
    expect(smokeHooks.shouldHoldOpenForAcceptance({ env: envFor(root, { GRM_TEMP_DATA_ROOT: 'C:\\' }) })).toBe(false)
    expect(smokeHooks.shouldHoldOpenForAcceptance({ env: envFor(root, { GRM_TEMP_DATA_ROOT: tmpdir() }) })).toBe(false)
  })

  it('reparse owned root 不能启用保活', () => {
    const owned = createOwnedRoot(ownedRoots)
    const markerPath = join(owned.root, '.grm-round23-owned-root.json')
    const fsApi = {
      lstatSync: (candidate: string) => candidate === owned.root
        ? { isDirectory: () => true, isSymbolicLink: () => true }
        : { isFile: () => true, isSymbolicLink: () => false },
      realpathSync: (candidate: string) => candidate,
      readFileSync: (candidate: string) => candidate === markerPath ? readFileSync(markerPath, 'utf8') : '',
      existsSync: () => false,
    }
    expect(smokeHooks.shouldHoldOpenForAcceptance({ env: envFor(owned), fsApi })).toBe(false)
  })
})
