import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { afterEach, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const { DatabaseSync } = require('node:sqlite')
const { createPrivateWindowController } = require('../../electron/private/private-window.js')
const htmlPath = resolve('public/html/private-library.html')
const canary = 'PRIVATE_CANARY_7429'
const cleanup: (() => void)[] = []

afterEach(() => {
  while (cleanup.length) cleanup.pop()!()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function fixture(canOpen = () => true) {
  vi.useFakeTimers()
  const dbs = [new DatabaseSync(':memory:'), new DatabaseSync(':memory:')]
  let index = 0
  let handler!: Function
  let sender!: WindowStub['webContents']
  class WindowStub extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), {
      mainFrame: { url: pathToFileURL(htmlPath).href }, setWindowOpenHandler: vi.fn()
    })
    constructor() { super(); sender = this.webContents }
    setMenu = vi.fn()
    setContentProtection = vi.fn()
    isDestroyed = () => false
    loadURL = async () => {}
    show = vi.fn()
    hide = vi.fn()
    destroy = vi.fn()
  }
  const electron = {
    BrowserWindow: WindowStub,
    ipcMain: { handle: (_: string, fn: Function) => { handler = fn }, removeHandler: vi.fn() },
    session: { fromPartition: () => Object.assign(new EventEmitter(), {
      webRequest: { onBeforeRequest: vi.fn() }, setPermissionCheckHandler: vi.fn(),
      setPermissionRequestHandler: vi.fn(), setDevicePermissionHandler: vi.fn(),
      setDisplayMediaRequestHandler: vi.fn(), clearCache: vi.fn(), clearStorageData: vi.fn()
    }) }
  }
  const backup = { status: () => ({ available: true }), create: vi.fn(), preview: vi.fn(), rollback: vi.fn() }
  const maintenance = { arm: vi.fn() }
  const store = {
    backup,
    status: () => ({ configured: true, available: true }),
    unlock: async () => ({ libraryId: canary + index }),
    withDatabase: vi.fn((fn: Function) => fn(dbs[index])), close: vi.fn()
  }
  const onLocked = vi.fn()
  const importService = { preview: vi.fn(), revoke: vi.fn() }
  const controller = createPrivateWindowController({
    electron, store, maintenance, htmlPath, canOpen, onLocked, importService
  })
  cleanup.push(() => { controller.dispose(); dbs.forEach(db => db.close()) })
  function open(i = 0) {
    index = i
    expect(controller.open()).toBe(true)
    const event = { sender, senderFrame: sender.mainFrame }
    return (operation: string, ...args: unknown[]) => handler(event, operation, ...args)
  }
  return { open, store, controller, importService, onLocked, dbs,
    wrongFrame: () => handler({ sender, senderFrame: { ...sender.mainFrame } }, 'setIdleMinutes', 15) }
}

it('scopes the setting to an unlocked main frame and its database', async () => {
  const { open, store, controller, wrongFrame, dbs } = fixture()
  const call = open()
  expect(await call('status')).not.toHaveProperty('idleMinutes')
  expect(await call('setIdleMinutes', 1)).toMatchObject({ code: 'PRIVATE_LOCKED' })
  expect(store.withDatabase).not.toHaveBeenCalled()
  expect(await call('unlock')).toEqual({ ok: true, idleMinutes: 5 })
  expect(dbs[0].prepare('SELECT name FROM sqlite_master').all()).toEqual([])
  expect(await wrongFrame()).toMatchObject({ code: 'PRIVATE_LOCKED' })
  for (const invalid of [0, 2, 16, 1.5, Infinity, '1', null, { minutes: 3 }]) {
    expect(await call('setIdleMinutes', invalid)).toMatchObject({ code: 'PRIVATE_INVALID_INPUT' })
  }
  expect(await call('setIdleMinutes', 1, canary)).toMatchObject({ code: 'PRIVATE_INVALID_INPUT' })
  for (const value of [1, 3, 5, 10, 15]) {
    expect(await call('setIdleMinutes', value)).toEqual({ ok: true })
  }
  await call('lock')
  const other = open(1)
  expect(await call('setIdleMinutes', 1)).toMatchObject({ code: 'PRIVATE_LOCKED' })
  expect(await other('unlock')).toEqual({ ok: true, idleMinutes: 5 })
  vi.advanceTimersByTime(300000)
  expect(controller.isOpen()).toBe(false)
  expect(await open()('unlock')).toEqual({ ok: true, idleMinutes: 15 })
  vi.advanceTimersByTime(899999)
  expect(controller.isUnlocked()).toBe(true)
  vi.advanceTimersByTime(1)
  expect(controller.isOpen()).toBe(false)
})

it('reschedules immediately and preserves the running deadline on storage failure', async () => {
  const { open, store, onLocked } = fixture()
  const call = open()
  await call('unlock')
  vi.advanceTimersByTime(120000)
  await call('setIdleMinutes', 1)
  vi.advanceTimersByTime(59000)
  store.withDatabase.mockImplementationOnce(() => { throw Error(canary) })
  expect(await call('setIdleMinutes', 15)).toEqual({ ok: false, code: 'PRIVATE_STORAGE_ERROR' })
  expect(onLocked).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1000)
  expect(onLocked).toHaveBeenCalledWith('idle')
})

it.each(['activity', 'setIdleMinutes', 'status'])('rejects overdue %s before delayed timers run', async operation => {
  const { open, onLocked } = fixture()
  const call = open()
  await call('unlock')
  vi.spyOn(performance, 'now').mockReturnValue(300000)
  expect(await call(operation, 15)).toMatchObject({ code: 'PRIVATE_LOCKED' })
  expect(onLocked).toHaveBeenCalledWith('idle')
})

it('blocks updates during import and keeps quick lock available', async () => {
  const { open, importService, store } = fixture()
  const call = open()
  await call('unlock')
  let done!: Function
  importService.preview.mockReturnValue(new Promise(resolve => { done = resolve }))
  const pending = call('importPreview')
  expect(await call('setIdleMinutes', 3)).toMatchObject({ code: 'PRIVATE_BUSY' })
  await call('lock')
  expect(store.close).toHaveBeenCalled()
  done({})
  expect(await pending).toMatchObject({ code: 'PRIVATE_LOCKED' })
})

it('rolls back table creation if the first write fails', async () => {
  const { open, dbs } = fixture()
  const call = open()
  await call('unlock')
  const prepare = dbs[0].prepare.bind(dbs[0])
  vi.spyOn(dbs[0], 'prepare').mockImplementation((sql: unknown) => {
    if (String(sql).includes('INSERT INTO private_idle')) throw Error(canary)
    return prepare(sql)
  })
  expect(await call('setIdleMinutes', 1)).toEqual({ ok: false, code: 'PRIVATE_STORAGE_ERROR' })
  expect(prepare('SELECT name FROM sqlite_master').all()).toEqual([])
})

it('defaults safely for malformed data without exposing database errors', async () => {
  const { open, dbs, onLocked } = fixture()
  dbs[0].exec('CREATE TABLE private_idle(singleton, minutes); INSERT INTO private_idle VALUES (1, 999)')
  const call = open()
  expect(await call('unlock')).toEqual({ ok: true, idleMinutes: 1, idleReadFailed: true })
  vi.advanceTimersByTime(60000)
  expect(onLocked).toHaveBeenCalledWith('idle')
})

it('rechecks the deadline when the entry check itself stalls', async () => {
  const canOpen = vi.fn(() => true)
  const { open, onLocked } = fixture(canOpen)
  const call = open()
  await call('unlock')
  canOpen.mockImplementationOnce(() => {
    vi.spyOn(performance, 'now').mockReturnValue(300000)
    return true
  })
  expect(await call('activity')).toMatchObject({ code: 'PRIVATE_LOCKED' })
  expect(onLocked).toHaveBeenCalledWith('idle')
})

it('does not renew when synchronous database work crosses the deadline', async () => {
  const { open, store, dbs, onLocked } = fixture()
  const call = open()
  await call('unlock')
  store.withDatabase.mockImplementationOnce(fn => {
    const result = fn(dbs[0])
    vi.spyOn(performance, 'now').mockReturnValue(300001)
    return result
  })
  expect(await call('setIdleMinutes', 15)).toMatchObject({ code: 'PRIVATE_LOCKED' })
  expect(onLocked).toHaveBeenCalledWith('idle')
})

it.each(['create', 'preview'] as const)('rejects writes during backup %s and permits emergency lock', async method => {
  const { open, store } = fixture()
  const call = open()
  await call('unlock')
  let done!: Function
  store.backup[method].mockReturnValue(new Promise(resolve => { done = resolve }))
  const work = call(method === 'create' ? 'backupCreate' : 'backupPreview', {
    confirmed: true, name: canary, password: canary, scope: 'index'
  })
  expect(store.backup[method]).toHaveBeenCalledOnce()
  expect(await call('setIdleMinutes', 10)).toMatchObject({ code: 'PRIVATE_BUSY' })
  expect(store.withDatabase).toHaveBeenCalledOnce()
  await call('lock')
  done({})
  expect(await work).toMatchObject({ code: 'PRIVATE_LOCKED' })
})

it('shows only bounded choices after unlock, rolls back failed edits and clears on lock', async () => {
  const page = readFileSync(htmlPath, 'utf8')
  const doc = document
  const original = doc.body.innerHTML
  const root = doc.documentElement
  const theme = root.getAttribute('data-theme')
  const scheme = root.getAttribute('data-color-scheme')
  cleanup.push(() => {
    doc.body.innerHTML = original
    if (theme === null) root.removeAttribute('data-theme')
    else root.setAttribute('data-theme', theme)
    if (scheme === null) root.removeAttribute('data-color-scheme')
    else root.setAttribute('data-color-scheme', scheme)
  })
  doc.body.innerHTML = page.slice(page.indexOf('<body>') + 6, page.indexOf('</body>'))
  const bridge = {
    status: async () => ({ ok: true, available: true, configured: true }),
    unlock: async () => ({ ok: true, idleMinutes: 3 }),
    setIdleMinutes: vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: true }),
    lock: vi.fn(async () => ({}))
  }
  runInNewContext(readFileSync(htmlPath.replace('.html', '.js'), 'utf8'), {
    window: { privateLibrary: bridge }, document: doc, performance
  })
  const select = doc.querySelector<HTMLSelectElement>('#private-idle')!
  const button = doc.getElementById('private-idle-save')!
  expect(select.closest('section')!.hidden).toBe(true)
  expect(Array.from(select.options, opt => opt.value)).toEqual(['1', '3', '5', '10', '15'])
  expect(select.labels?.length).toBe(1)
  await vi.waitFor(() => expect(doc.getElementById('unlock')!.hidden).toBe(false))
  doc.querySelector('#unlock form')!.dispatchEvent(new Event('submit', { cancelable: true }))
  await vi.waitFor(() => expect(select.closest('section')!.hidden).toBe(false))
  expect(select.value).toBe('3')
  select.value = '10'
  button.click()
  await vi.waitFor(() => expect(select.value).toBe('3'))
  expect(doc.getElementById('error')!.textContent).toContain('3 分钟')
  select.value = '1'
  button.click()
  await vi.waitFor(() => expect(doc.getElementById('status')!.textContent).toContain('已保存'))
  expect(bridge.setIdleMinutes).toHaveBeenLastCalledWith(1)
  doc.getElementById('lock')!.click()
  expect(bridge.lock).toHaveBeenCalledOnce()
  expect(select.value).toBe('5')
})
