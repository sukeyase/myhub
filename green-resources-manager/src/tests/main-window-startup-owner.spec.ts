// @vitest-environment node
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const fs = require('node:fs') as typeof import('node:fs')
const trusted = require('../../electron/utils/trusted-webcontents')
const validation = require('../../electron/utils/validate-sender-frame')

function installMainWindow(appPath: string) {
  const app = Object.assign(new EventEmitter(), { getAppPath: () => appPath, quit: vi.fn() })
  const windows: any[] = []
  const controls = {
    url: (_window: any) => Promise.resolve() as Promise<unknown>,
    file: (_window: any) => Promise.resolve() as Promise<unknown>,
  }
  class Window extends EventEmitter {
    destroyed = false
    minimized = false
    webContents: any
    loadURL = vi.fn(() => controls.url(this))
    loadFile = vi.fn(() => controls.file(this))
    show = vi.fn()
    focus = vi.fn()
    restore = vi.fn(() => { this.minimized = false })
    setAlwaysOnTop = vi.fn()
    constructor(public options: any) {
      super()
      this.webContents = Object.assign(new EventEmitter(), {
        id: 88100 + windows.length,
        isDestroyed: () => this.destroyed,
        openDevTools: vi.fn(), setWindowOpenHandler: vi.fn(),
        executeJavaScript: vi.fn().mockResolvedValue({ hasElectronAPI: true, keys: ['fixture'] }),
        getURL: () => 'http://localhost:5173/',
      })
      windows.push(this)
    }
    isDestroyed() { return this.destroyed }
    isMinimized() { return this.minimized }
    close() { this.destroyed = true; this.emit('closed') }
  }
  const moduleApi = require('node:module') as { _load: Function }
  const originalLoad = moduleApi._load
  const modulePath = require.resolve('../../electron/window/main-window')
  const prior = require.cache[modulePath]
  const restore = () => {
    moduleApi._load = originalLoad
    if (prior) require.cache[modulePath] = prior
    else delete require.cache[modulePath]
  }
  try {
    moduleApi._load = function (request: string, parent: unknown, isMain: boolean) {
      if (request === 'electron') return { app, BrowserWindow: Window }
      return originalLoad.call(this, request, parent, isMain)
    }
    delete require.cache[modulePath]
    const api = require('../../electron/window/main-window')
    return { api, controls, windows, restore }
  } catch (error) {
    restore()
    throw error
  }
}

const flush = async () => { await Promise.resolve(); await Promise.resolve() }

describe('main window startup belongs to its creating window', () => {
  let fixture: string
  let installed: ReturnType<typeof installMainWindow>
  let smoke: string | undefined
  const create = (dev = true) => installed.api.createMainWindow(dev, () => false, () => null, vi.fn())

  beforeEach(() => {
    vi.useFakeTimers()
    smoke = process.env.GRM_SMOKE_TEST
    delete process.env.GRM_SMOKE_TEST
    fixture = fs.mkdtempSync(path.join(tmpdir(), 'myhub-main-startup-'))
    installed = installMainWindow(fixture)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    for (const window of installed.windows) if (!window.destroyed) window.close()
    installed.restore()
    trusted.clearTrustedWebContents()
    if (smoke === undefined) delete process.env.GRM_SMOKE_TEST
    else process.env.GRM_SMOKE_TEST = smoke
    vi.restoreAllMocks()
    vi.useRealTimers()
    fs.rmSync(fixture, { recursive: true, force: true })
  })

  it('registers ready, smoke and navigation listeners before normal dev navigation', () => {
    installed.controls.url = window => {
      expect(window.webContents.listenerCount('did-finish-load')).toBe(1)
      expect(window.webContents.listenerCount('will-navigate')).toBe(1)
      window.emit('ready-to-show')
      return Promise.resolve()
    }
    const window = create()
    expect(window.loadURL).toHaveBeenCalledWith('http://localhost:5173')
    expect(window.show).toHaveBeenCalledOnce()
    expect(window.webContents.openDevTools).toHaveBeenCalledOnce()
    window.emit('ready-to-show')
    expect(window.show).toHaveBeenCalledOnce()
    expect(create()).toBe(window)
    expect(installed.windows).toHaveLength(1)
    expect(trusted.getTrustedEntry(window.webContents)).toMatchObject({ role: 'main', page: { type: 'main' } })
    expect(window.options.webPreferences).toMatchObject({ nodeIntegration: false, contextIsolation: true, webSecurity: true })
  })

  it('performs exactly one dev retry after two seconds and contains both failures', async () => {
    installed.controls.url = () => Promise.reject(new Error('fixture server unavailable'))
    const window = create()
    await flush()
    await vi.advanceTimersByTimeAsync(1999)
    expect(window.loadURL).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1)
    expect(window.loadURL).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(window.loadURL).toHaveBeenCalledTimes(2)
    expect(console.error).toHaveBeenCalledTimes(2)
  })

  it('cancels a queued retry and ignores old readiness after a replacement window opens', async () => {
    installed.controls.url = () => Promise.reject(new Error('first failed'))
    const first = create()
    await flush()
    expect(vi.getTimerCount()).toBe(1)
    first.close()
    expect(vi.getTimerCount()).toBe(0)
    installed.controls.url = () => Promise.resolve()
    const second = create()
    first.emit('ready-to-show')
    expect(second.show).not.toHaveBeenCalled()
    expect(first.show).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(3000)
    expect(second.loadURL).toHaveBeenCalledOnce()
    expect(first.loadURL).toHaveBeenCalledOnce()
    second.emit('ready-to-show')
    expect(second.show).toHaveBeenCalledOnce()
  })

  it('does not schedule a retry when an old pending load fails after close', async () => {
    let reject!: (reason: Error) => void
    installed.controls.url = () => new Promise((_resolve, fail) => { reject = fail })
    const first = create()
    first.close()
    installed.controls.url = () => Promise.resolve()
    const second = create()
    reject(new Error('late old failure'))
    await flush()
    expect(vi.getTimerCount()).toBe(0)
    expect(second.loadURL).toHaveBeenCalledOnce()
  })

  it('contains synchronous load errors using the same bounded retry', async () => {
    installed.controls.url = () => { throw new Error('synchronous fixture failure') }
    const window = create()
    await vi.advanceTimersByTimeAsync(2000)
    expect(window.loadURL).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('loads an existing production file, waits for ready and preserves normal focus restoration', async () => {
    fs.mkdirSync(path.join(fixture, 'dist'))
    const index = path.join(fixture, 'dist', 'index.html')
    fs.writeFileSync(index, '<!doctype html><title>owned startup fixture</title>')
    validation.configureSenderValidation({ isDev: false, indexPath: index })
    const window = create(false)
    await flush()
    expect(window.loadFile).toHaveBeenCalledWith(index)
    expect(window.loadURL).not.toHaveBeenCalled()
    expect(window.show).not.toHaveBeenCalled()
    window.emit('ready-to-show')
    expect(window.show).toHaveBeenCalledOnce()
    expect(window.webContents.openDevTools).not.toHaveBeenCalled()
    const allowed = { preventDefault: vi.fn() }
    const denied = { preventDefault: vi.fn() }
    window.webContents.emit('will-navigate', allowed, pathToFileURL(index).href)
    window.webContents.emit('will-navigate', denied, pathToFileURL(path.join(fixture, 'elsewhere', 'index.html')).href)
    expect(allowed.preventDefault).not.toHaveBeenCalled()
    expect(denied.preventDefault).toHaveBeenCalledOnce()
    expect(window.webContents.setWindowOpenHandler.mock.calls[0][0]()).toEqual({ action: 'deny' })
    window.minimized = true
    installed.api.showAndFocusMainWindow()
    expect(window.restore).toHaveBeenCalledOnce()
    expect(window.focus).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(100)
  })

  it.each(['missing', 'directory', 'denied', 'load-rejected'])(
    'contains production %s and never navigates to an unrelated module-relative fallback', async mode => {
      const index = path.join(fixture, 'dist', 'index.html')
      fs.mkdirSync(path.dirname(index))
      if (mode === 'directory') fs.mkdirSync(index)
      else if (mode !== 'missing') fs.writeFileSync(index, '<!doctype html>')
      if (mode === 'denied') {
        const stat = fs.statSync
        vi.spyOn(fs, 'statSync').mockImplementation(((candidate: string, ...args: any[]) => {
          if (candidate === index) throw Object.assign(new Error('fixture denied'), { code: 'EACCES' })
          return (stat as Function)(candidate, ...args)
        }) as any)
      }
      if (mode === 'load-rejected') installed.controls.file = () => Promise.reject(new Error('fixture failed to load'))
      const window = create(false)
      await flush()
      if (mode === 'load-rejected') expect(window.loadFile).toHaveBeenCalledExactlyOnceWith(index)
      else expect(window.loadFile).not.toHaveBeenCalled()
      expect(window.loadURL).not.toHaveBeenCalled()
      expect(console.error).toHaveBeenCalled()
    })
})
