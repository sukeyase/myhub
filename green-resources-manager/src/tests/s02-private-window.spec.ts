import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const htmlPath = resolve('public/html/private-library.html')
const channel = 'private-library:request'

function fixture(importService?: {
  preview?: Function
  prepare?: Function
  revoke?: Function
  cancel?: Function
}, withMaintenance = false, createCatalog?: Function) {
  const callbacks: Record<string, Function> = {}
  const session = Object.assign(new EventEmitter(), {
    webRequest: {
      onBeforeRequest: vi.fn<(intercept: (details: { url: string, resourceType: string }, callback: Function) => void) => void>()
    },
    setPermissionCheckHandler: vi.fn(),
    setPermissionRequestHandler: vi.fn(),
    setDevicePermissionHandler: vi.fn(),
    setDisplayMediaRequestHandler: vi.fn(),
    clearStorageData: vi.fn(async () => {}),
    clearCache: vi.fn(async () => {})
  })
  const windows: Window[] = []
  class Window extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), {
      mainFrame: { url: pathToFileURL(htmlPath).href },
      setWindowOpenHandler: vi.fn()
    })
    constructor(public options: Record<string, unknown>) {
      super()
      windows.push(this)
    }
    isDestroyed = vi.fn(() => false)
    loadURL = vi.fn(async () => {})
    show = vi.fn()
    focus = vi.fn()
    hide = vi.fn()
    destroy = vi.fn(() => this.emit('closed'))
    setMenu = vi.fn()
    setContentProtection = vi.fn()
  }
  const electron = {
    BrowserWindow: Window,
    session: { fromPartition: vi.fn((_partition: string) => session) },
    ipcMain: {
      handle: (name: string, callback: Function) => { callbacks[name] = callback },
      removeHandler: vi.fn()
    }
  }
  const { createPrivateMaintenance } = require('../../electron/private/private-maintenance.js')
  const managed = { revokeAll: vi.fn(), drainImports: vi.fn(async () => {}) }
  const maintenance = createPrivateMaintenance(managed)
  const backupState = { available: true, conflict: true, rollbackAvailable: false, interrupted: false }
  const backup = {
    status: vi.fn(() => backupState),
    preview: vi.fn(async () => Object.defineProperty({
      archiveIdentity: 'a'.repeat(64), scope: 'index', version: 1, omitted: { media: 0, attachments: 0 },
      space: { sufficient: true }, path: 'PRIVATE_CANARY_7429', ...backupState
    }, 'archiveIdentity', { enumerable: false })),
    restore: vi.fn(async (_payload: object) => {
      await maintenance.begin()
      return { rollbackAvailable: true }
    }),
    rollback: vi.fn(async (_payload: object) => {
      await maintenance.begin()
      return { rollbackAvailable: false }
    }),
    create: vi.fn(async (_payload: object) => {
      await maintenance.begin()
      throw Object.assign(new Error('PRIVATE_CANARY_7429'), { code: 'PRIVATE_BACKUP_CONFLICT' })
    })
  }
  const store = {
    backup,
    status: vi.fn(() => ({ configured: true, available: true, retryAfterMs: 0 })),
    enable: vi.fn(async () => ({ recoveryCode: 'PRIVATE_CANARY_7429' })),
    changePassword: vi.fn(async () => ({ ok: true })),
    unlock: vi.fn(async () => ({ libraryId: 'PRIVATE_CANARY_7429' })),
    close: vi.fn()
  }
  const { createPrivateWindowController } = require('../../electron/private/private-window.js')
  const canOpen = vi.fn(() => true)
  const onLocked = vi.fn()
  const controller = createPrivateWindowController({
    electron, store, htmlPath, preloadPath: resolve('electron/preload/private-preload.js'),
    canOpen, onLocked, importService, createCatalog, maintenance: withMaintenance ? maintenance : undefined, getTheme: () => ({ theme: 'd', dark: true })
  })
  const call = (sender: Window['webContents'], op: string, payload?: object, senderFrame = sender.mainFrame) =>
    callbacks[channel]({ sender, senderFrame }, op, payload)
  return { controller, store, session, electron, windows, call, onLocked, canOpen, managed, backupState }
}

afterEach(() => vi.useRealTimers())

describe('private window boundary', () => {
  it('admits catalog only in the unlocked frame and locks while its asynchronous work is pending', async () => {
    let finish!: (output: object) => void
    const request = vi.fn(() => new Promise<object>(resolve => { finish = resolve }))
    const dispose = vi.fn()
    const createCatalog = vi.fn(() => ({ request, dispose }))
    const { controller, windows, call } = fixture(undefined, false, createCatalog)
    controller.open()
    const win = windows[0]
    const input = { action: 'session' }
    await expect(call(win.webContents, 'catalogTools', input)).resolves.toMatchObject({ code: 'PRIVATE_LOCKED' })
    await call(win.webContents, 'unlock')
    expect(createCatalog).not.toHaveBeenCalled()
    await expect(call(win.webContents, 'status')).resolves.toMatchObject({ catalogAvailable: true })
    await expect(call(win.webContents, 'catalogTools', input, { ...win.webContents.mainFrame }))
      .resolves.toMatchObject({ code: 'PRIVATE_LOCKED' })
    const work = call(win.webContents, 'catalogTools', input)
    expect(request).toHaveBeenCalledWith(win.webContents.mainFrame, input)
    await expect(call(win.webContents, 'lock')).resolves.toMatchObject({ code: 'PRIVATE_LOCKED' })
    expect(dispose).toHaveBeenCalledOnce()
    expect(win.destroy).toHaveBeenCalledOnce()
    finish({ ok: true, cover: 'PRIVATE_CANARY_7429' })
    await expect(work).resolves.toEqual({ ok: false, code: 'PRIVATE_LOCKED' })
    controller.dispose()
  })

  it('prepares the unlocked library, isolates import calls and revokes the active generation on close', async () => {
    type ImportContext = { libraryId: string; generation: number; signal: AbortSignal; assertCurrent: () => void }
    let finish!: (result: { ok: boolean }) => void
    const prepare = vi.fn((_context: ImportContext) => {})
    const preview = vi.fn((_context: ImportContext) => new Promise(resolve => { finish = resolve }))
    const revoke = vi.fn((_context: ImportContext) => {})
    const cancel = vi.fn((_context: ImportContext) => ({ canceled: true }))
    const { controller, windows, call, canOpen } = fixture({ prepare, preview, revoke, cancel })
    controller.open()
    const win = windows[0]
    await expect(call(win.webContents, 'importPreview')).resolves.toMatchObject({ code: 'PRIVATE_LOCKED' })
    await call(win.webContents, 'unlock')
    const context = prepare.mock.calls[0][0]
    expect(context).toMatchObject({ libraryId: 'PRIVATE_CANARY_7429', generation: expect.any(Number) })
    await expect(call(win.webContents, 'importPreview', {}, { ...win.webContents.mainFrame }))
      .resolves.toMatchObject({ code: 'PRIVATE_LOCKED' })
    const work = call(win.webContents, 'importPreview', { selection: 'files' })
    expect(preview).toHaveBeenCalledOnce()
    const entryChecks = canOpen.mock.calls.length
    context.assertCurrent()
    expect(canOpen).toHaveBeenCalledTimes(entryChecks)
    await expect(call(win.webContents, 'importCancel')).resolves.toEqual({ ok: true, canceled: true })
    expect(cancel).toHaveBeenCalledWith(context)
    controller.lock()
    expect(context.signal.aborted).toBe(true)
    expect(() => context.assertCurrent()).toThrow('PRIVATE_LOCKED')
    expect(revoke).toHaveBeenCalledWith(context)
    finish({ ok: true })
    await expect(work).resolves.toMatchObject({ code: 'PRIVATE_LOCKED' })
    controller.dispose()
  })

  it('requires an authorized preflight and destroys the old window after restoring', async () => {
    const revoke = vi.fn()
    const { controller, windows, store, call, managed } = fixture({ revoke }, true)
    controller.open()
    const win = windows[0]
    const payload = {
      name: 'test-index', password: 'PRIVATE_CANARY_7429', currentPassword: 'PRIVATE_CANARY_7429',
      confirmed: true, replace: true
    }
    await call(win.webContents, 'unlock')
    await expect(call(win.webContents, 'backupRestore', payload))
      .resolves.toMatchObject({ code: 'PRIVATE_CONFIRMATION_REQUIRED' })
    await expect(call({ ...win.webContents }, 'backupPreview', payload))
      .resolves.toMatchObject({ code: 'PRIVATE_LOCKED' })
    const preview = await call(win.webContents, 'backupPreview', payload)
    expect(preview).toMatchObject({ name: 'test-index', token: expect.any(String) })
    expect(preview).not.toHaveProperty('path')
    expect(preview).not.toHaveProperty('archiveIdentity')
    await expect(call(win.webContents, 'backupRestore', { ...payload, token: preview.token, expectedArchiveIdentity: 'b'.repeat(64) }))
      .resolves.toMatchObject({ code: 'PRIVATE_LOCKED' })
    expect(store.backup.restore).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      expectedArchiveIdentity: 'a'.repeat(64)
    }))
    expect(revoke).toHaveBeenCalledOnce()
    expect(managed.drainImports).toHaveBeenCalledOnce()
    expect(win.destroy).toHaveBeenCalledOnce()
    expect(windows).toHaveLength(2)
    await expect(call(windows[1].webContents, 'status'))
      .resolves.toMatchObject({ unlocked: false, maintenanceNotice: 'restore' })
    await expect(call(win.webContents, 'status')).resolves.toMatchObject({ code: 'PRIVATE_LOCKED' })
    controller.dispose()
  })

  it('refuses to issue a restore confirmation without a trusted archive identity', async () => {
    const { controller, windows, store, call } = fixture(undefined, true)
    store.backup.preview.mockResolvedValueOnce({ ...await store.backup.preview(), archiveIdentity: '' })
    controller.open()
    const sender = windows[0].webContents
    const payload = { name: 'test-index', password: 'PRIVATE_CANARY_7429', confirmed: true }
    const preview = await call(sender, 'backupPreview', payload)
    expect(preview).toMatchObject({ ok: false, code: 'PRIVATE_BACKUP_DAMAGED' })
    expect(preview).not.toHaveProperty('token')
    await expect(call(sender, 'backupRestore', { ...payload, expectedArchiveIdentity: 'b'.repeat(64) }))
      .resolves.toMatchObject({ code: 'PRIVATE_CONFIRMATION_REQUIRED' })
    expect(store.backup.restore).not.toHaveBeenCalled()
    controller.dispose()
  })

  it('allows only credentialed rollback in a restore gap and blocks late rollback after locking', async () => {
    const { controller, windows, store, call, managed, backupState } = fixture(undefined, true)
    Object.assign(backupState, { conflict: false, rollbackAvailable: true, interrupted: true })
    let drained!: () => void
    managed.drainImports.mockImplementation(() => new Promise(resolve => { drained = resolve }))
    controller.open()
    const win = windows[0]
    await expect(call(win.webContents, 'unlock')).resolves.toMatchObject({ code: 'PRIVATE_RESTORE_INTERRUPTED' })
    await expect(call(win.webContents, 'backupPreview')).resolves.toMatchObject({ code: 'PRIVATE_RESTORE_INTERRUPTED' })
    await expect(call(win.webContents, 'backupRollback')).resolves.toMatchObject({ code: 'PRIVATE_CONFIRMATION_REQUIRED' })
    const work = call(win.webContents, 'backupRollback', { confirmed: true, password: 'PRIVATE_CANARY_7429' })
    expect(managed.revokeAll).toHaveBeenCalledOnce()
    expect(store.backup.rollback).toHaveBeenCalledWith(expect.objectContaining({
      password: 'PRIVATE_CANARY_7429', signal: expect.any(AbortSignal)
    }))
    controller.lock('lock-screen')
    expect(win.destroy).toHaveBeenCalledOnce()
    drained()
    await expect(work).resolves.toMatchObject({ code: 'PRIVATE_LOCKED' })
    expect(windows).toHaveLength(1)
    controller.dispose()
  })

  it('closes a failed maintenance session and shows only its fixed error code in the new window', async () => {
    const { controller, windows, store, call } = fixture(undefined, true)
    controller.open()
    const win = windows[0]
    await call(win.webContents, 'unlock')
    await call(win.webContents, 'backupCreate', {
      name: 'test-index', password: 'PRIVATE_CANARY_7429', scope: 'index', confirmed: true
    })
    expect(store.close).toHaveBeenCalled()
    expect(win.destroy).toHaveBeenCalledOnce()
    const result = await call(windows[1].webContents, 'status')
    expect(result).toMatchObject({ unlocked: false, maintenanceNotice: 'PRIVATE_BACKUP_CONFLICT' })
    expect(JSON.stringify(result)).not.toContain('PRIVATE_CANARY_7429')
    controller.dispose()
  })

  it('closes the private store when import recovery cannot prepare the session', async () => {
    const prepare = vi.fn(() => { throw new Error('PRIVATE_CANARY_7429') })
    const revoke = vi.fn()
    const { controller, windows, call, store } = fixture({ prepare, revoke })
    controller.open()
    await expect(call(windows[0].webContents, 'unlock')).resolves.toMatchObject({ code: 'PRIVATE_LOCKED' })
    expect(controller.isOpen()).toBe(false)
    expect(store.close).toHaveBeenCalled()
    expect(revoke).toHaveBeenCalledOnce()
    controller.dispose()
  })


  it('uses an isolated window and rejects requests from a different frame or sender', async () => {
    const { controller, windows, electron, call, store, canOpen } = fixture()
    canOpen.mockReturnValueOnce(false)
    expect(controller.open()).toBe(false)
    expect(windows).toHaveLength(0)
    expect(controller.open()).toBe(true)
    const win = windows[0]
    expect(win.options.webPreferences).toMatchObject({
      contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, plugins: false
    })
    expect(electron.session.fromPartition.mock.calls[0][0]).not.toMatch(/^persist:/)
    await expect(call(win.webContents, 'status', undefined, { ...win.webContents.mainFrame }))
      .resolves.toEqual({ ok: false, code: 'PRIVATE_LOCKED' })
    await expect(call({ ...win.webContents }, 'status')).resolves.toEqual({ ok: false, code: 'PRIVATE_LOCKED' })
    win.webContents.mainFrame.url += '#foreign'
    await expect(call(win.webContents, 'status')).resolves.toEqual({ ok: false, code: 'PRIVATE_LOCKED' })
    expect(store.status).not.toHaveBeenCalled()
    controller.dispose()
  })

  it('synchronously hides and revokes before rejecting a delayed unlock', async () => {
    const { controller, windows, call, store, onLocked } = fixture()
    let finish!: (result: { libraryId: string }) => void
    store.unlock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    controller.open()
    const win = windows[0]
    const pending = call(win.webContents, 'unlock', { password: 'PRIVATE_CANARY_7429' })
    controller.lock('manual')
    expect(win.hide).toHaveBeenCalled()
    expect(win.destroy).toHaveBeenCalled()
    expect(store.close).toHaveBeenCalled()
    expect(controller.isUnlocked()).toBe(false)
    expect(onLocked).toHaveBeenCalledWith('manual')
    expect(controller.open()).toBe(false)
    finish({ libraryId: 'PRIVATE_CANARY_7429' })
    await expect(pending).resolves.toEqual({ ok: false, code: 'PRIVATE_LOCKED' })
    expect(controller.open()).toBe(true)
    await expect(call(win.webContents, 'status')).resolves.toEqual({ ok: false, code: 'PRIVATE_LOCKED' })
    controller.dispose()
  })

  it('defaults to a short unlocked idle session and resets on trusted interaction', async () => {
    vi.useFakeTimers()
    const { controller, windows, call, onLocked } = fixture()
    controller.open()
    const win = windows[0]
    await expect(call(win.webContents, 'unlock', { password: 'PRIVATE_CANARY_7429' })).resolves.toEqual({ ok: true })
    vi.advanceTimersByTime(299_000)
    await call(win.webContents, 'activity')
    vi.advanceTimersByTime(299_000)
    expect(controller.isUnlocked()).toBe(true)
    vi.advanceTimersByTime(1_000)
    expect(controller.isUnlocked()).toBe(false)
    expect(onLocked).toHaveBeenCalledWith('idle')
    controller.dispose()
  })

  it('permits only the fixed page, its stylesheet and its script in the private partition', () => {
    const { controller, session } = fixture()
    controller.open()
    const interceptor = session.webRequest.onBeforeRequest.mock.calls[0][0]
    const verify = (url: string, resourceType: string, cancel: boolean) => {
      const callback = vi.fn()
      interceptor({ url, resourceType }, callback)
      expect(callback).toHaveBeenCalledWith({ cancel })
    }
    verify(pathToFileURL(htmlPath).href, 'mainFrame', false)
    verify(pathToFileURL(htmlPath.replace(/\.html$/, '.css')).href, 'stylesheet', false)
    verify(pathToFileURL(htmlPath.replace(/\.html$/, '.js')).href, 'script', false)
    verify(pathToFileURL(resolve('public/html/private-catalog.js')).href, 'script', false)
    verify(pathToFileURL(resolve('public/html/private-catalog.css')).href, 'stylesheet', false)
    verify(pathToFileURL(resolve('public/html/private-catalog.js')).href, 'stylesheet', true)
    verify(pathToFileURL(htmlPath).href, 'subFrame', true)
    verify('https://example.invalid/', 'xhr', true)
    verify('file:///PRIVATE_CANARY_7429', 'script', true)
    verify(pathToFileURL(htmlPath.replace(/\.html$/, '.js')).href, 'mainFrame', true)
    controller.dispose()
    expect(session.clearStorageData).toHaveBeenCalled()
    expect(session.clearCache).toHaveBeenCalled()
  })

  it('times out while showing an enable receipt and never returns its recovery code through status', async () => {
    vi.useFakeTimers()
    const { controller, store, windows, call, onLocked } = fixture()
    store.status.mockReturnValueOnce({ configured: false, available: true, retryAfterMs: 0 })
    controller.open()
    const win = windows[0]
    await expect(call(win.webContents, 'status')).resolves.toMatchObject({ configured: false, unlocked: false })
    await expect(call(win.webContents, 'enable', { adultConfirmed: true, password: 'PRIVATE_CANARY_7429' }))
      .resolves.toEqual({ ok: true, recoveryCode: 'PRIVATE_CANARY_7429' })
    await expect(call(win.webContents, 'status')).resolves.toEqual({
      ok: true, configured: true, unlocked: false, available: true, retryAfterMs: 0, theme: 'd', dark: true
    })
    vi.advanceTimersByTime(300_000)
    expect(win.destroy).toHaveBeenCalled()
    expect(onLocked).toHaveBeenCalledWith('idle')
    controller.dispose()
  })

  it('destroys the old rendering context once a password change closes the database', async () => {
    const { controller, windows, store, call, onLocked } = fixture()
    controller.open()
    const win = windows[0]
    await expect(call(win.webContents, 'changePassword')).resolves.toEqual({ ok: false, code: 'PRIVATE_LOCKED' })
    expect(store.changePassword).not.toHaveBeenCalled()
    await call(win.webContents, 'unlock', { password: 'PRIVATE_CANARY_7429' })
    await call(win.webContents, 'changePassword', { password: 'PRIVATE_CANARY_7429', newPassword: 'PRIVATE_CANARY_7429' })
    expect(win.hide).toHaveBeenCalled()
    expect(win.destroy).toHaveBeenCalled()
    expect(onLocked).toHaveBeenCalledWith('password-changed')
    expect(controller.isUnlocked()).toBe(false)
    await expect(call(win.webContents, 'status')).resolves.toEqual({ ok: false, code: 'PRIVATE_LOCKED' })
    controller.dispose()
  })
})


it('clears the enable form before the bridge resolves and clears the recovery code after acknowledgment', async () => {
  const original = document.body.innerHTML
  const originalTheme = document.documentElement.getAttribute('data-theme')
  const originalScheme = document.documentElement.getAttribute('data-color-scheme')
  const html = readFileSync(htmlPath, 'utf8')
  document.body.innerHTML = html.slice(html.indexOf('<body>') + '<body>'.length, html.indexOf('</body>'))
  let resolveEnable!: (response: { ok: boolean, recoveryCode: string }) => void
  const bridge = {
    status: async () => ({ ok: true, available: true, configured: false, theme: 'b', dark: true }),
    activity: async () => ({ ok: true }),
    enable: vi.fn((_adultConfirmed: boolean, _password: string) =>
      new Promise(resolve => { resolveEnable = resolve }))
  }

  try {
    runInNewContext(readFileSync(htmlPath.replace(/\.html$/, '.js'), 'utf8'), {
      window: { privateLibrary: bridge }, privateCatalogView: { setUnlocked: vi.fn() }, document, performance
    })
    await vi.waitFor(() => expect(document.querySelector('#enable')?.hasAttribute('hidden')).toBe(false))
    const form = document.querySelector<HTMLFormElement>('#enable form')!
    const password = form.querySelector<HTMLInputElement>('[name=password]')!
    const confirmation = form.querySelector<HTMLInputElement>('[name=confirmation]')!
    const adultConfirmed = form.querySelector<HTMLInputElement>('[name=adultConfirmed]')!
    password.value = 'PRIVATE_CANARY_7429'
    confirmation.value = password.value
    adultConfirmed.checked = true
    form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
    expect(bridge.enable).toHaveBeenCalledWith(true, 'PRIVATE_CANARY_7429')
    expect(password.value).toBe('')
    expect(confirmation.value).toBe('')
    resolveEnable(Object.freeze({ ok: true, recoveryCode: 'PRIVATE_CANARY_7429' }))
    const code = document.getElementById('code')!
    await vi.waitFor(() => expect(code.textContent).toBe('PRIVATE_CANARY_7429'))
    expect(document.documentElement.dataset.theme).toBe('b')
    expect(document.documentElement.dataset.colorScheme).toBe('dark')
    document.getElementById('code-saved')!.click()
    expect(code.textContent).toBe('')
    expect(document.getElementById('recovery-code')?.hidden).toBe(true)
  } finally {
    document.body.innerHTML = original
    if (originalTheme === null) document.documentElement.removeAttribute('data-theme')
    else document.documentElement.setAttribute('data-theme', originalTheme)
    if (originalScheme === null) document.documentElement.removeAttribute('data-color-scheme')
    else document.documentElement.setAttribute('data-color-scheme', originalScheme)
  }
})
