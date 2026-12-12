import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import appearanceManager from '../composables/useAppearance'
import { DEFAULT_APPEARANCE, normalizeAppearance } from '../models/appearance'
const { createAppearanceSettingsCommitHandler, createAppearanceSettingsPatchCommitHandler } = require('../../electron/ipc/appearance-commit-events')
const { registerTrustedWebContents, clearTrustedWebContents } = require('../../electron/utils/trusted-webcontents')

function settings(material: 'ordinary' | 'frosted') {
  return { appearance: normalizeAppearance({ themeId: 'd', surfaceMaterial: material, background: { source: 'theme', enabled: true, path: 'raster/widescreen-integrated-day-v3.png' } }) }
}
const originalApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
let rootAttributes: Array<[string, string]> = []
let storedTheme: string | null = null
let listeners = new Set<() => void>()
let read = vi.fn()
const unsubscribe = vi.fn()
beforeEach(() => {
  appearanceManager.__resetForTest()
  rootAttributes = [...document.documentElement.attributes].map(attr => [attr.name, attr.value])
  storedTheme = localStorage.getItem('butter-manager-theme')
  clearTrustedWebContents()
  listeners = new Set()
  read = vi.fn().mockResolvedValue({ ok: true, settings: settings('frosted') })
  unsubscribe.mockReset()
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: {
    sqliteGetSettings: read,
    onAppearanceCommitted: (cb: () => void) => { listeners.add(cb); return () => { unsubscribe(); listeners.delete(cb) } },
  } })
})
afterEach(() => {
  appearanceManager.__resetForTest()
  clearTrustedWebContents()
  for (const attr of [...document.documentElement.attributes]) document.documentElement.removeAttribute(attr.name)
  for (const [name, value] of rootAttributes) document.documentElement.setAttribute(name, value)
  if (storedTheme === null) localStorage.removeItem('butter-manager-theme')
  else localStorage.setItem('butter-manager-theme', storedTheme)
  if (originalApi) Object.defineProperty(window, 'electronAPI', originalApi)
  else delete (window as any).electronAPI
})
const emit = () => { for (const cb of listeners) cb() }
const init = () => appearanceManager.init({ loader: async () => settings('frosted'), saver: async () => true })

describe('committed appearance renderer invalidation', () => {
  it('fresh-reads ordinary and frosted changes, keeping one disposable listener', async () => {
    await init()
    await init()
    expect(listeners.size).toBe(1)
    const wallpaperUrl = new URL('themes/d/raster/widescreen-hd-light.webp', document.baseURI).href
    read.mockResolvedValue({ ok: true, settings: settings('ordinary') })
    emit(); await flushPromises()
    expect(document.documentElement.dataset.surfaceMaterial).toBe('ordinary')
    expect(document.documentElement.dataset.backgroundSource).toBe('theme')
    expect(document.documentElement.style.getPropertyValue('--theme-background-image')).toBe(`url("${wallpaperUrl}")`)
    read.mockResolvedValue({ ok: true, settings: settings('frosted') })
    emit(); await flushPromises()
    expect(document.documentElement.dataset.surfaceMaterial).toBe('frosted')
    expect(document.documentElement.style.getPropertyValue('--theme-background-image')).toBe(`url("${wallpaperUrl}")`)
    expect(read).toHaveBeenCalledTimes(2)
    appearanceManager.dispose()
    expect(listeners.size).toBe(0)
    await init()
    expect(listeners.size).toBe(1)
  })

  it('drops out-of-order responses and pending responses after local preview or disposal', async () => {
    await init()
    let finish!: (value: any) => void
    read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    emit()
    read.mockResolvedValue({ ok: true, settings: settings('frosted') })
    emit(); await flushPromises()
    finish({ ok: true, settings: settings('ordinary') }); await flushPromises()
    expect(document.documentElement.dataset.surfaceMaterial).toBe('frosted')
    read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    emit()
    appearanceManager.applyControlledSettings(settings('frosted'))
    finish({ ok: true, settings: settings('ordinary') }); await flushPromises()
    expect(document.documentElement.dataset.surfaceMaterial).toBe('frosted')
    read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    emit(); appearanceManager.dispose()
    finish({ ok: true, settings: settings('ordinary') }); await flushPromises()
    expect(document.documentElement.dataset.surfaceMaterial).toBe('frosted')
  })

  it('keeps a newer direct reset or background-only choice over an older pending read', async () => {
    await init()
    let finish!: (value: any) => void
    read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    emit()
    appearanceManager.applyAppearance(DEFAULT_APPEARANCE)
    appearanceManager.applyBackground('none', '')
    const resetTheme = document.documentElement.dataset.theme
    finish({ ok: true, settings: settings('frosted') }); await flushPromises()
    expect(document.documentElement.dataset.theme).toBe(resetTheme)
    expect(document.documentElement.dataset.backgroundSource).toBe('none')
    read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    emit()
    appearanceManager.applyBackground('user', '/local-picture.png')
    finish({ ok: true, settings: settings('frosted') }); await flushPromises()
    expect(document.documentElement.dataset.backgroundSource).toBe('user')
  })

  it('rechecks a commit received during initial loading after the startup snapshot applies', async () => {
    let finish!: (value: any) => void
    const initializing = appearanceManager.init({ loader: () => new Promise(resolve => { finish = resolve }), saver: async () => true })
    await flushPromises()
    read.mockResolvedValue({ ok: true, settings: settings('ordinary') })
    emit()
    expect(read).not.toHaveBeenCalled()
    finish(settings('frosted'))
    await initializing; await flushPromises()
    expect(read).toHaveBeenCalledOnce()
    expect(document.documentElement.dataset.surfaceMaterial).toBe('ordinary')
  })

  it('rejects failed reads and unverified themes without replacing the valid appearance', async () => {
    await init()
    read.mockResolvedValue({ ok: false }); emit(); await flushPromises()
    read.mockResolvedValue({ ok: true, settings: { appearance: { themeId: 'untrusted', surfaceMaterial: 'ordinary' } } })
    emit(); await flushPromises()
    expect(document.documentElement.dataset.theme).toBe('d')
    expect(document.documentElement.dataset.surfaceMaterial).toBe('frosted')
  })
})

describe('appearance-only committed notification', () => {
  function target(id: number, role?: string) {
    const wc = { id, isDestroyed: () => false, send: vi.fn() }
    if (role) registerTrustedWebContents(wc, role)
    return { isDestroyed: () => false, webContents: wc }
  }
  it('notifies only other trusted main/folder renderers after a changed successful commit', async () => {
    const writer = target(1, 'main'), folder = target(2, 'folder'), main = target(3, 'main')
    const video = target(4, 'video'), pet = target(5, 'pet'), stranger = target(6)
    const db = { getSettingsFromSqlite: vi.fn(async () => ({ ok: true, settings: settings('frosted') })), saveSettingsToSqlite: vi.fn(async () => ({ ok: true })) }
    const handler = createAppearanceSettingsCommitHandler(db, () => [writer, folder, main, video, pet, stranger])
    expect(await handler({ sender: writer.webContents }, settings('ordinary'))).toEqual({ ok: true })
    for (const recipient of [folder, main]) expect(recipient.webContents.send).toHaveBeenCalledExactlyOnceWith('appearance-committed')
    for (const other of [writer, video, pet, stranger]) expect(other.webContents.send).not.toHaveBeenCalled()
    folder.webContents.send.mockClear(); main.webContents.send.mockClear()
    await handler({ sender: writer.webContents }, { ...settings('frosted'), unrelated: true })
    db.saveSettingsToSqlite.mockResolvedValueOnce({ ok: false })
    await handler({ sender: writer.webContents }, settings('ordinary'))
    expect(folder.webContents.send).not.toHaveBeenCalled()
    expect(main.webContents.send).not.toHaveBeenCalled()
  })
  it('waits for the commit before notifying and skips destroyed or forged recipient identities', async () => {
    const folder = target(2, 'folder')
    const forged = target(2)
    const destroyed = target(3, 'folder')
    destroyed.isDestroyed = () => true
    let finish!: (value: any) => void
    const db = { getSettingsFromSqlite: async () => ({ ok: true, settings: settings('frosted') }), saveSettingsToSqlite: () => new Promise(resolve => { finish = resolve }) }
    const pending = createAppearanceSettingsCommitHandler(db, () => [folder, forged, destroyed])({ sender: {} }, settings('ordinary'))
    await flushPromises()
    expect(folder.webContents.send).not.toHaveBeenCalled()
    finish({ ok: true }); await pending
    expect(folder.webContents.send).toHaveBeenCalledOnce()
    expect(forged.webContents.send).not.toHaveBeenCalled()
    expect(destroyed.webContents.send).not.toHaveBeenCalled()
  })

  it('retains successful commit result if a notification fails', async () => {
    const folder = target(2, 'folder')
    folder.webContents.send.mockImplementation(() => { throw Error('closed') })
    const db = { getSettingsFromSqlite: async () => ({ ok: true, settings: settings('frosted') }), saveSettingsToSqlite: async () => ({ ok: true }) }
    expect(await createAppearanceSettingsCommitHandler(db, () => [folder])({ sender: {} }, settings('ordinary'))).toEqual({ ok: true })
  })
  it('notifies trusted sibling renderers after an atomic appearance patch commits', async () => {
    const writer = target(1, 'main'), folder = target(2, 'folder')
    const operations = [{ op: 'set', path: ['appearance', 'themeId'], value: 'a' }]
    const patchSettingsToSqlite = vi.fn(async () => ({ ok: true, appearanceChanged: true }))
    const handler = createAppearanceSettingsPatchCommitHandler({ patchSettingsToSqlite }, () => [writer, folder])
    expect(await handler({ sender: writer.webContents }, operations, { theme: 'auto' })).toEqual({ ok: true, appearanceChanged: true })
    expect(patchSettingsToSqlite).toHaveBeenCalledExactlyOnceWith(operations, { theme: 'auto' })
    expect(writer.webContents.send).not.toHaveBeenCalled()
    expect(folder.webContents.send).toHaveBeenCalledExactlyOnceWith('appearance-committed')
  })
  it('the Electron preload strips event objects and unsubscribes its own callback', () => {
    let api: any
    const on = vi.fn(), removeListener = vi.fn()
    runInNewContext(readFileSync('electron/preload.js', 'utf8'), {
      require: () => ({ contextBridge: { exposeInMainWorld: (_name: string, value: any) => { api = value } }, ipcRenderer: { on, removeListener } }),
      window: { addEventListener: vi.fn() }, console: { log: vi.fn() },
    })
    const callback = vi.fn()
    const stop = api.onAppearanceCommitted(callback)
    const handler = on.mock.calls.find(call => call[0] === 'appearance-committed')![1]
    handler({ secret: true }, { settings: true })
    expect(callback).toHaveBeenCalledExactlyOnceWith()
    stop()
    expect(removeListener).toHaveBeenCalledWith('appearance-committed', handler)
  })
  it('exposes only the settings patch and achievement update IPC arguments', async () => {
    let api: any
    const invoke = vi.fn(async (..._args: unknown[]) => ({ ok: true }))
    runInNewContext(readFileSync('electron/preload.js', 'utf8'), {
      require: () => ({ contextBridge: { exposeInMainWorld: (_name: string, value: any) => { api = value } }, ipcRenderer: { invoke, on: vi.fn(), removeListener: vi.fn() } }),
      window: { addEventListener: vi.fn() }, console: { log: vi.fn() },
    })
    const operations = [{ op: 'set', path: ['lastView'], value: 'favorites' }]
    const defaults = { theme: 'auto' }
    await api.sqlitePatchSettings(operations, defaults)
    await api.achievementUpdateStates({ first: true })
    expect(invoke.mock.calls).toEqual([
      ['sqlite-patch-settings', operations, defaults],
      ['achievement-update-states', { first: true }],
    ])
  })
})
