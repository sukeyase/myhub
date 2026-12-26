// @vitest-environment node
import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const windows = process.platform === 'win32' && process.arch === 'x64'
const Plain = windows ? require('better-sqlite3/win32-x64') : undefined
const { MIGRATIONS } = require('../../electron/database/migrations/index')
const { ensureLibraryPolicySchema, setSourceRule } = require('../../electron/database/library-policy-repository')
const { createPrivateStore } = require('../../electron/private/library-store')
const { createLibraryTransfer } = require('../../electron/private/library-transfer')
const marker = 'PRIVATE_CANARY_7429'

class Contents extends EventEmitter {
  mainFrame = { url: '' }
  setWindowOpenHandler = vi.fn()
}

const channel = 'private-transfer:request'
let handlers: Map<string, Function>
let powerMonitor: EventEmitter
let window: InstanceType<typeof BrowserWindow>
let partition: string
class BrowserWindow extends EventEmitter {
  webContents = new Contents()
  destroyed = false
  setMenu = vi.fn()
  setContentProtection = vi.fn()
  show = vi.fn()
  hide = vi.fn()
  constructor(public options: any) {
    super()
    window = this
  }
  async loadURL(url: string) { this.webContents.mainFrame.url = url }
  isDestroyed() { return this.destroyed }
  destroy() { this.destroyed = true; this.emit('closed') }
}

function electronFixture() {
  handlers = new Map()
  powerMonitor = new EventEmitter()
  return {
    BrowserWindow, powerMonitor,
    ipcMain: {
      handle: (name: string, handler: Function) => handlers.set(name, handler),
      removeHandler: (name: string) => handlers.delete(name)
    },
    session: {
      fromPartition(name: string) {
        partition = name
        return Object.assign(new EventEmitter(), {
          webRequest: { onBeforeRequest: vi.fn() },
          setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn(),
          setDevicePermissionHandler: vi.fn(), setDisplayMediaRequestHandler: vi.fn(),
          clearStorageData: vi.fn(), clearCache: vi.fn()
        })
      }
    }
  }
}

let controller: any
let root: string
let ordinary: any
let store: any
let lease: any
let active: boolean
let provider: () => unknown
let electron: ReturnType<typeof electronFixture>

function request(action: string, payload = {}, frame = window.webContents.mainFrame) {
  return handlers.get(channel)!({ sender: window.webContents, senderFrame: frame }, action, payload)
}

const selection = { direction: 'to-private', classification: 'general', target: 'private', visibility: 'private' }
const confirm = (ticket: string, settings = selection) => ({
  ticket, ...settings, historicalBackupsAcknowledged: true, originalFileAcknowledged: true, confirmed: true
})
const record = () => ordinary.prepare('SELECT * FROM video WHERE id=?').get(lease.sources['to-private'].id)

beforeEach(async () => {
  electron = electronFixture()
  provider = () => lease
  if (!windows) return
  active = true
  root = mkdtempSync(join(tmpdir(), marker + '-wizard-'))
  const source = join(root, marker + '.mp4')
  writeFileSync(source, marker)
  ordinary = new Plain(join(root, 'ordinary.db'))
  ordinary.pragma('journal_mode = WAL')
  ordinary.pragma('foreign_keys = ON')
  for (const migration of MIGRATIONS) {
    ordinary.transaction(() => {
      migration.up(ordinary)
      migration.validate?.(ordinary)
      ordinary.pragma('user_version = ' + migration.version)
    }).immediate()
  }
  const ordinaryLibraryId = ensureLibraryPolicySchema(ordinary).libraryId
  setSourceRule(ordinary, root, 'general')
  const id = randomUUID()
  ordinary.prepare('INSERT INTO video VALUES (?, ?, ?, ?)').run(id,
    JSON.stringify({ id, resourceType: 'movie', filePath: source, name: marker }), '2026-12-25', '1')
  store = createPrivateStore({ root: join(root, 'private'), safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString()
  } })
  await store.enable({ adultConfirmed: true, password: marker })
  const { libraryId: privateLibraryId } = await store.unlock({ password: marker })
  lease = {
    ordinary, store,
    context: {
      maintenance: 'exclusive-offline', ordinaryReadersPaused: true, ordinaryIndexesPaused: true,
      ordinaryBackupsPaused: true, privateReadersPaused: true, ordinaryArtifactsAccountedFor: true,
      ordinaryLibraryId, privateLibraryId, generation: 1,
      assertCurrent() { if (!active) throw new Error(marker) }
    },
    sources: {
      'to-private': { id, type: 'video' },
      'to-ordinary': { id, type: 'video', targetPath: source }
    },
    revoke: vi.fn(() => { active = false })
  }
})

afterEach(() => {
  controller?.dispose()
  controller = undefined
  store?.close()
  if (ordinary?.open) ordinary.close()
  if (root) rmSync(root, { recursive: true, force: true })
})

function create() {
  const { createTransferWizard } = require('../../electron/private/transfer-wizard')
  controller = createTransferWizard({ electron, authorizedMaintenance: () => provider() })
  return controller
}

async function open() {
  expect(create().open()).toBe(true)
  await Promise.resolve()
}

it('does not create a window or IPC endpoint without a trusted owner', () => {
  provider = () => null
  expect(create().open()).toBe(false)
  expect(handlers.size).toBe(0)
})

it.skipIf(!windows)('requires a main-frame preflight, consumes its ticket and migrates in both directions', async () => {
  await open()
  expect(partition).not.toMatch(/^persist:/)
  expect(window.options.webPreferences).toMatchObject({ sandbox: true, nodeIntegration: false, contextIsolation: true })
  expect(request('preview', selection, { ...window.webContents.mainFrame })).toMatchObject({ ok: false })
  expect(request('preview', { ...selection, targetPath: lease.sources['to-ordinary'].targetPath })).toMatchObject({ ok: false })
  const first = request('preview', selection)
  expect(first).toMatchObject({ ok: true, supported: true, affected: { progress: 0, cover: 0 } })
  expect(JSON.stringify(first)).not.toContain(marker)
  expect(JSON.stringify(first)).not.toContain(lease.sources['to-private'].id)
  expect(request('commit', { ...confirm(first.ticket), historicalBackupsAcknowledged: false })).toMatchObject({ ok: false })
  expect(request('commit', confirm(first.ticket))).toMatchObject({ ok: false })
  expect(record()).toBeTruthy()
  const second = request('preview', selection)
  expect(request('commit', confirm(second.ticket))).toEqual({ ok: true, completed: true })
  expect(request('commit', confirm(second.ticket))).toMatchObject({ ok: false })
  expect(record()).toBeUndefined()

  const ordinarySelection = { direction: 'to-ordinary', classification: 'general', target: 'ordinary', visibility: 'ordinary' }
  const reverting = request('preview', ordinarySelection)
  expect(request('commit', confirm(reverting.ticket, ordinarySelection))).toEqual({ ok: true, completed: true })
  expect(record()).toBeTruthy()
})

it.skipIf(!windows)('blocks unsupported relations and synchronously revokes on screen lock', async () => {
  const json = JSON.parse(record().jsonData)
  ordinary.prepare('UPDATE video SET jsonData=?').run(JSON.stringify({ ...json, coverPath: marker }))
  await open()
  const result = request('preview', selection)
  expect(result).toMatchObject({ ok: true, supported: false, affected: { cover: 1, embeddedDependencies: 1 } })
  expect(result.ticket).toBeUndefined()
  expect(request('commit', confirm('invented'))).toMatchObject({ ok: false })
  powerMonitor.emit('lock-screen')
  expect(window.destroyed).toBe(true)
  expect(lease.revoke).toHaveBeenCalledTimes(1)
  expect(handlers.size).toBe(0)
  expect(controller.open()).toBe(false)
  expect(record()).toBeTruthy()
})

it.skipIf(!windows)('recovers a durable interrupted operation and delegates repeat recovery to the service', async () => {
  const transfer = createLibraryTransfer({ ordinary, store, afterStep(step: string) {
    if (step === 'prepared') throw new Error(marker)
  } })
  const preview = transfer.preview(lease.context, {
    direction: 'to-private', classification: 'general', targetLibraryId: lease.context.privateLibraryId,
    source: { ...lease.sources['to-private'], libraryId: lease.context.ordinaryLibraryId, generation: 1 }
  })
  expect(() => transfer.start(lease.context, preview.operation, {
    historicalBackupsAcknowledged: true, classification: 'general', targetLibraryId: lease.context.privateLibraryId
  })).toThrow(marker)
  await open()
  expect(request('status')).toMatchObject({ ok: true, recoveryAvailable: true })
  expect(request('recover', { confirmed: true, operation: preview.operation })).toMatchObject({ ok: false })
  expect(request('recover', { confirmed: true })).toEqual({ ok: true, completed: true })
  expect(request('recover', { confirmed: true })).toEqual({ ok: true, completed: true })
  expect(record()).toBeUndefined()
})

it.skipIf(!windows)('rejects unaccounted artifacts before registration', () => {
  lease.context.ordinaryArtifactsAccountedFor = false
  expect(create().open()).toBe(false)
  expect(handlers.size).toBe(0)
  expect(lease.revoke).toHaveBeenCalledTimes(1)
  expect(record()).toBeTruthy()
})

it.skipIf(!windows)('invalidates cancelled previews and closes immediately when authority is revoked', async () => {
  await open()
  const { ticket } = request('preview', selection)
  expect(request('cancel')).toEqual({ ok: true })
  expect(request('commit', confirm(ticket))).toMatchObject({ ok: false })
  const next = request('preview', selection)
  active = false
  expect(request('commit', confirm(next.ticket))).toMatchObject({ ok: false, code: 'TRANSFER_MAINTENANCE_REQUIRED' })
  expect(window.destroyed).toBe(true)
  expect(() => store.withDatabase(() => {})).toThrow()
  expect(record()).toBeTruthy()
})

it.skipIf(!windows).each(['suspend', 'close', 'expired'])('destroys the window, registration and ticket on %s', async reason => {
  await open()
  const { ticket } = request('preview', selection)
  const handle = handlers.get(channel)!
  const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame }
  if (reason === 'expired') {
    const now = performance.now()
    const clock = vi.spyOn(performance, 'now').mockReturnValue(now + 300_001)
    try {
      expect(handle(event, 'commit', confirm(ticket))).toMatchObject({ ok: false })
    } finally {
      clock.mockRestore()
    }
  } else if (reason === 'close') {
    window.emit('close', { preventDefault: vi.fn() })
  } else {
    powerMonitor.emit(reason)
  }
  expect(window.destroyed).toBe(true)
  expect(handlers.size).toBe(0)
  expect(lease.revoke).toHaveBeenCalledTimes(1)
  expect(handle(event, 'commit', confirm(ticket))).toMatchObject({ ok: false })
  expect(controller.open()).toBe(false)
  expect(record()).toBeTruthy()
})

it.each(['commit', 'cancel'])('resets the actual renderer confirmation form on %s', async action => {
  const { Window } = await import('happy-dom')
  const { readFileSync } = await import('node:fs')
  const { runInNewContext } = await import('node:vm')
  const browser = new Window()
  const { document } = browser
  const readAsset = (name: string) => readFileSync(new URL('../../public/html/' + name, import.meta.url), 'utf8')
  const api = {
    status: vi.fn(async () => ({ ok: true, directions: ['to-private'], theme: 'a' })),
    cancel: vi.fn(async () => ({ ok: true })),
    preview: vi.fn(async () => ({ ok: true, supported: true, affected: {}, ticket: 'synthetic' })),
    commit: vi.fn(async () => ({ ok: true, completed: true }))
  }
  const turn = () => new Promise<void>(resolve => setImmediate(resolve))
  try {
    document.write(readAsset('private-transfer.html'))
    runInNewContext(readAsset('private-transfer.js'), {
      window: { privateTransfer: api }, document, FormData: browser.FormData
    })
    await turn()
    const form = document.querySelector('#selection')
    const confirmation = document.querySelector('#confirmation')
    if (!(form instanceof browser.HTMLFormElement) || !(confirmation instanceof browser.HTMLFormElement)) {
      throw new Error('Expected transfer forms')
    }
    const field = (name: string) => {
      const control = form.elements.namedItem(name)
      if (!(control instanceof browser.HTMLSelectElement)) throw new Error('Expected select ' + name)
      return control
    }
    field('direction').value = 'to-private'
    field('direction').dispatchEvent(new browser.Event('change', { bubbles: true }))
    await turn()
    for (const [name, value] of Object.entries(selection)) field(name).value = value
    form.dispatchEvent(new browser.Event('submit', { cancelable: true }))
    await turn()
    expect(confirmation.hidden).toBe(false)
    const checks = Array.from(confirmation.querySelectorAll('input'))
    checks.forEach(check => { check.checked = true })
    if (action === 'commit') confirmation.dispatchEvent(new browser.Event('submit', { cancelable: true }))
    else {
      const cancel = document.querySelector('#cancel')
      if (!(cancel instanceof browser.HTMLButtonElement)) throw new Error('Expected cancel button')
      cancel.click()
    }
    await turn()
    expect(confirmation.hidden).toBe(true)
    expect(checks.every(check => !check.checked)).toBe(true)
    expect(document.querySelector('#summary')!.textContent).toBe('')
    if (action === 'commit') expect(api.commit).toHaveBeenCalledWith(confirm('synthetic'))
    else expect(api.cancel).toHaveBeenCalledTimes(2)
  } finally {
    await browser.happyDOM.close()
  }
})
