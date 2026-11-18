// @vitest-environment node
import Database from 'better-sqlite3'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTempDir, type TempDir } from '../helpers/temp-dir'

const require = createRequire(import.meta.url)
const { registerDatabaseSnapshotHandlers } = require(
  '../../../electron/ipc/database-snapshot-handlers',
) as {
  registerDatabaseSnapshotHandlers: (ipcMain: unknown, deps: Record<string, unknown>) => void
}
const { registerTrustedWebContents, clearTrustedWebContents } = require(
  '../../../electron/utils/trusted-webcontents',
) as {
  registerTrustedWebContents: (webContents: object, role: string, pageSpec?: { path?: string }) => boolean
  clearTrustedWebContents: () => void
}
const { configureSenderValidation } = require(
  '../../../electron/utils/validate-sender-frame',
) as {
  configureSenderValidation: (options: { isDev: boolean; indexPath: string | null }) => void
}
const backupService = require('../../../electron/services/database-snapshot-backup') as {
  createDatabaseSnapshotBackup: (input: {
    database: Database.Database
    targetDirectory: string
    nowFn: () => string
  }) => Promise<{ ok: true; backupDirectory: string; manifest: SnapshotManifest } | { ok: false; code: string }>
}
const inspectionService = require('../../../electron/services/database-snapshot-inspection') as {
  inspectDatabaseSnapshotBackup: (input: { backupDirectory: string }) =>
    | { ok: true; manifest: SnapshotManifest; verification: 'database-only'; restoreReady: false }
    | { ok: false; code: string }
}
const { getLatestVersion } = require('../../../electron/database/migrations') as {
  getLatestVersion: () => number
}
const { runMigrations } = require(
  '../../../electron/database/migrations/migration-runner',
) as {
  runMigrations: (database: Database.Database, options: { backupDir: string }) =>
    Promise<{ ok: boolean; code?: string }>
}

const CHANNEL_CREATE = 'database-snapshot-create'
const CHANNEL_INSPECT = 'database-snapshot-inspect'
const CHANNEL_OPEN_LAST = 'database-snapshot-open-last'
const MAIN_URL = 'http://localhost:5173/'
const SNAPSHOT_TIME = new Date('2026-10-09T10:20:30.000Z')
const SNAPSHOT_ID = 'fixed-id'

type SnapshotManifest = {
  format: 'grm-database-snapshot'
  formatVersion: 1
  scope: 'database-only'
  schemaVersion: number
  databaseFile: 'database.db'
  createdAt: string
}

type FakeWindow = {
  webContents: { id: number; isDestroyed: () => boolean }
  isDestroyed: () => boolean
  destroy: () => void
}

type IpcEvent = {
  sender: FakeWindow['webContents']
  senderFrame: { parent: object | null; url: string }
}

type Handler = (event: IpcEvent, ...args: unknown[]) => Promise<Record<string, unknown>>

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

async function waitForSignal<T>(promise: Promise<T>, failureMessage: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(failureMessage)), 10000)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

let tmp: TempDir
let databases: Database.Database[]
let currentWindow: FakeWindow
let handlers: Map<string, Handler>
let dependencies: {
  getMainWindow: ReturnType<typeof vi.fn>
  dialog: { showOpenDialog: ReturnType<typeof vi.fn> }
  shell: { openPath: ReturnType<typeof vi.fn> }
  dbFactory: ReturnType<typeof vi.fn>
  nowFn: () => Date
  idFn: () => string
}
let nextWebContentsId: number
let migrationFixtureId: number

function createWindow(role: 'main' | 'folder' | 'video' | 'pet' = 'main', id?: number): FakeWindow {
  let destroyed = false
  const webContents = {
    id: id ?? nextWebContentsId++,
    isDestroyed: () => destroyed,
  }
  const window: FakeWindow = {
    webContents,
    isDestroyed: () => destroyed,
    destroy: () => { destroyed = true },
  }
  const pageSpec = role === 'video' ? { path: 'C:\\app\\video-player.html' } : undefined
  if (!registerTrustedWebContents(webContents, role, pageSpec)) {
    throw new Error('Owned trusted-window fixture could not be registered')
  }
  return window
}

function eventFor(
  window: FakeWindow,
  options: { url?: string; parent?: object | null } = {},
): IpcEvent {
  return {
    sender: window.webContents,
    senderFrame: {
      parent: options.parent ?? null,
      url: options.url ?? MAIN_URL,
    },
  }
}

async function createMigratedSourceDatabase(): Promise<Database.Database> {
  const database = new Database(':memory:')
  databases.push(database)
  const backupDir = tmp.mkdir('migration-backups-' + migrationFixtureId++)
  const result = await runMigrations(database, { backupDir })
  if (!result.ok) throw new Error('Owned current-schema migration fixture failed: ' + String(result.code))
  return database
}

function registerHandlers(): void {
  handlers = new Map()
  const ipcMain = {
    handle(channel: string, handler: Handler) {
      handlers.set(channel, handler)
    },
  }

  dependencies = {
    getMainWindow: vi.fn(() => currentWindow),
    dialog: {
      showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] as string[] })),
    },
    shell: { openPath: vi.fn(async () => '') },
    dbFactory: vi.fn(async () => createMigratedSourceDatabase()),
    nowFn: () => SNAPSHOT_TIME,
    idFn: () => SNAPSHOT_ID,
  }

  registerDatabaseSnapshotHandlers(
    ipcMain,
    dependencies as unknown as Record<string, unknown>,
  )
}

function invoke(channel: string, event = eventFor(currentWindow), ...args: unknown[]) {
  const handler = handlers.get(channel)
  if (!handler) throw new Error('Snapshot IPC handler was not registered: ' + channel)
  return handler(event, ...args)
}

beforeEach(() => {
  clearTrustedWebContents()
  configureSenderValidation({ isDev: true, indexPath: null })
  tmp = createTempDir()
  databases = []
  migrationFixtureId = 0
  nextWebContentsId = 12000
  currentWindow = createWindow('main')
  registerHandlers()
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const database of databases) {
    if (database.open) database.close()
  }
  tmp.cleanup()
  clearTrustedWebContents()
})

describe('database snapshot IPC handlers', () => {
  it('invalidates an older restore candidate before a canceled or failed selection', async () => {
    const invalidate = vi.fn()
    const offer = vi.fn()
    ;(dependencies as unknown as Record<string, unknown>).restoreRequests = { invalidate, offer }
    expect(await invoke(CHANNEL_INSPECT)).toEqual({ ok: false, code: 'CANCELED' })
    expect(invalidate).toHaveBeenCalledWith(currentWindow.webContents)
    dependencies.dialog.showOpenDialog.mockRejectedValueOnce(new Error('dialog failed'))
    expect(await invoke(CHANNEL_INSPECT)).toEqual({ ok: false, code: 'INSPECTION_FAILED' })
    expect(invalidate).toHaveBeenCalledTimes(2)
    expect(offer).not.toHaveBeenCalled()
  })

  it('routes only main-bound candidate IDs through the restore command', async () => {
    const request = vi.fn(() => ({ ok: true, status: 'exit-pending' }))
    ;(dependencies as unknown as Record<string, unknown>).restoreRequests = { request }
    expect(await invoke('database-snapshot-restore', eventFor(currentWindow), 'candidate-id')).toEqual({ ok: true, status: 'exit-pending' })
    expect(request).toHaveBeenCalledWith(currentWindow.webContents, 'candidate-id')
    expect(await invoke('database-snapshot-restore', eventFor(currentWindow), { path: '/tmp/raw' })).toEqual({ ok: false, code: 'INVALID_ARGUMENT' })
    expect(await invoke('database-snapshot-restore', eventFor(createWindow('pet')), 'candidate-id')).toEqual({ ok: false, code: 'UNAUTHORIZED' })
    expect(request).toHaveBeenCalledOnce()
  })

  it('creates a real snapshot, inspects it through the read-only service, and opens it only for its sender', async () => {
    const parentDirectory = tmp.mkdir('selected-backup-parent')
    const snapshotDirectory = path.join(parentDirectory, 'snapshot-20261009T102030000Z-fixed-id')
    dependencies.dialog.showOpenDialog
      .mockResolvedValueOnce({ canceled: false, filePaths: [parentDirectory] })
      .mockResolvedValueOnce({ canceled: false, filePaths: [snapshotDirectory] })

    const createResult = await invoke(CHANNEL_CREATE)
    const manifest: SnapshotManifest = {
      format: 'grm-database-snapshot',
      formatVersion: 1,
      scope: 'database-only',
      schemaVersion: getLatestVersion(),
      databaseFile: 'database.db',
      createdAt: '2026-10-09T10:20:30.000Z',
    }
    expect(createResult).toEqual({ ok: true, manifest })
    expect(createResult).not.toHaveProperty('backupDirectory')
    expect(JSON.stringify(createResult)).not.toContain(parentDirectory)
    expect(fs.readdirSync(snapshotDirectory).sort()).toEqual(['database.db', 'manifest.json'])
    expect(databases).toHaveLength(1)
    expect(databases[0].open).toBe(false)

    const inspectResult = await invoke(CHANNEL_INSPECT)
    expect(inspectResult).toEqual({
      ok: true,
      manifest,
      verification: 'database-only',
      restoreReady: false,
    })
    expect(inspectResult).not.toHaveProperty('backupDirectory')

    expect(await invoke(CHANNEL_OPEN_LAST)).toEqual({ ok: true })
    expect(dependencies.shell.openPath).toHaveBeenCalledTimes(1)
    expect(dependencies.shell.openPath).toHaveBeenCalledWith(fs.realpathSync.native(snapshotDirectory))
  })

  it('rejects untrusted identities, non-main roles, subframes, and unbound URLs before dependencies run', async () => {
    const forgedSameId = {
      sender: { id: currentWindow.webContents.id, isDestroyed: () => false },
      senderFrame: { parent: null, url: MAIN_URL },
    }
    const folderWindow = createWindow('folder')
    const videoWindow = createWindow('video')
    const petWindow = createWindow('pet')
    const deniedEvents: IpcEvent[] = [
      forgedSameId as IpcEvent,
      eventFor(folderWindow, { url: 'http://localhost:5173/#/folder/library' }),
      eventFor(videoWindow, { url: pathToFileURL('C:\\app\\video-player.html').href }),
      eventFor(petWindow, { url: 'http://localhost:5173/pet.html' }),
      eventFor(currentWindow, { parent: { url: 'http://localhost:5173/frame' } }),
      eventFor(currentWindow, { url: 'https://example.invalid/' }),
    ]

    for (const event of deniedEvents) {
      for (const channel of [CHANNEL_CREATE, CHANNEL_INSPECT, CHANNEL_OPEN_LAST]) {
        expect(await invoke(channel, event)).toEqual({ ok: false, code: 'UNAUTHORIZED' })
      }
    }

    expect(dependencies.getMainWindow).not.toHaveBeenCalled()
    expect(dependencies.dialog.showOpenDialog).not.toHaveBeenCalled()
    expect(dependencies.dbFactory).not.toHaveBeenCalled()
    expect(dependencies.shell.openPath).not.toHaveBeenCalled()
  })

  it('rejects a destroyed or replaced main window and rechecks authorization after the native dialog', async () => {
    currentWindow.destroy()
    expect(await invoke(CHANNEL_CREATE)).toEqual({ ok: false, code: 'UNAUTHORIZED' })
    expect(dependencies.dialog.showOpenDialog).not.toHaveBeenCalled()

    currentWindow = createWindow('main')
    const oldWindow = currentWindow
    const heldDialog = deferred<{ canceled: boolean; filePaths: string[] }>()
    dependencies.dialog.showOpenDialog.mockReturnValueOnce(heldDialog.promise)
    const createPromise = invoke(CHANNEL_CREATE, eventFor(oldWindow))

    currentWindow = createWindow('main')
    heldDialog.resolve({ canceled: false, filePaths: [tmp.path] })
    expect(await createPromise).toEqual({ ok: false, code: 'UNAUTHORIZED' })
    expect(dependencies.dbFactory).not.toHaveBeenCalled()
  })

  it('rejects arguments on all three no-argument channels without invoking dependencies', async () => {
    for (const channel of [CHANNEL_CREATE, CHANNEL_INSPECT, CHANNEL_OPEN_LAST]) {
      expect(await invoke(channel, eventFor(currentWindow), 'C:\\private\\SaveData')).toEqual({
        ok: false,
        code: 'INVALID_ARGUMENT',
      })
    }
    expect(dependencies.getMainWindow).not.toHaveBeenCalled()
    expect(dependencies.dialog.showOpenDialog).not.toHaveBeenCalled()
    expect(dependencies.dbFactory).not.toHaveBeenCalled()
    expect(dependencies.shell.openPath).not.toHaveBeenCalled()
  })

  it('returns CANCELED without opening a source connection or calling either snapshot service', async () => {
    const parentDirectory = tmp.mkdir('cancelled-create-parent')
    const backupSpy = vi.spyOn(backupService, 'createDatabaseSnapshotBackup')
    const inspectionSpy = vi.spyOn(inspectionService, 'inspectDatabaseSnapshotBackup')
    dependencies.dialog.showOpenDialog
      .mockResolvedValueOnce({ canceled: true, filePaths: [] })
      .mockResolvedValueOnce({ canceled: true, filePaths: [] })

    expect(await invoke(CHANNEL_CREATE)).toEqual({ ok: false, code: 'CANCELED' })
    expect(await invoke(CHANNEL_INSPECT)).toEqual({ ok: false, code: 'CANCELED' })
    expect(fs.readdirSync(parentDirectory)).toEqual([])
    expect(dependencies.dbFactory).not.toHaveBeenCalled()
    expect(backupSpy).not.toHaveBeenCalled()
    expect(inspectionSpy).not.toHaveBeenCalled()
  })

  it('maps native dialog failures to fixed codes and hides their paths', async () => {
    const privatePath = 'C:\\private\\SaveData\\database.db: private dialog detail'
    dependencies.dialog.showOpenDialog.mockRejectedValueOnce(new Error(privatePath))
    dependencies.dialog.showOpenDialog.mockRejectedValueOnce(new Error(privatePath))

    const createResult = await invoke(CHANNEL_CREATE)
    const inspectResult = await invoke(CHANNEL_INSPECT)
    expect(createResult).toEqual({ ok: false, code: 'BACKUP_FAILED' })
    expect(inspectResult).toEqual({ ok: false, code: 'INSPECTION_FAILED' })
    expect(JSON.stringify([createResult, inspectResult])).not.toContain('SaveData')
    expect(dependencies.dbFactory).not.toHaveBeenCalled()
  })

  it('reports unavailable injected APIs and a missing source factory without falling back to Electron or a default database', async () => {
    dependencies.dialog.showOpenDialog = undefined as never
    expect(await invoke(CHANNEL_CREATE)).toEqual({ ok: false, code: 'API_UNAVAILABLE' })
    expect(await invoke(CHANNEL_INSPECT)).toEqual({ ok: false, code: 'API_UNAVAILABLE' })
    expect(dependencies.dbFactory).not.toHaveBeenCalled()

    dependencies.dialog.showOpenDialog = vi.fn(async () => ({
      canceled: false,
      filePaths: [tmp.path],
    }))
    dependencies.dbFactory = undefined as never
    expect(await invoke(CHANNEL_CREATE)).toEqual({ ok: false, code: 'SOURCE_UNAVAILABLE' })
  })

  it('requires exactly one existing ordinary parent directory before opening the source database', async () => {
    const selectedFile = tmp.writeFile('not-a-directory.txt', 'owned fixture')
    dependencies.dialog.showOpenDialog
      .mockResolvedValueOnce({ canceled: false, filePaths: [selectedFile] })
      .mockResolvedValueOnce({ canceled: false, filePaths: [tmp.path, selectedFile] })

    expect(await invoke(CHANNEL_CREATE)).toEqual({ ok: false, code: 'TARGET_INVALID' })
    expect(await invoke(CHANNEL_CREATE)).toEqual({ ok: false, code: 'INVALID_ARGUMENT' })
    expect(dependencies.dbFactory).not.toHaveBeenCalled()
  })

  it('maps a rejected source factory to SOURCE_UNAVAILABLE without exposing the connection error', async () => {
    dependencies.dbFactory = vi.fn(async () => {
      throw new Error('C:\\private\\SaveData\\database.db open failure')
    })
    dependencies.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [tmp.path],
    })

    const result = await invoke(CHANNEL_CREATE)
    expect(result).toEqual({ ok: false, code: 'SOURCE_UNAVAILABLE' })
    expect(JSON.stringify(result)).not.toContain('SaveData')
  })

  it('preserves a real inspection-service error without consulting the main database', async () => {
    const incompleteSnapshot = tmp.mkdir('incomplete-snapshot')
    dependencies.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [incompleteSnapshot],
    })

    expect(await invoke(CHANNEL_INSPECT)).toEqual({ ok: false, code: 'MANIFEST_MISSING' })
    expect(dependencies.dbFactory).not.toHaveBeenCalled()
  })

  it('closes the exclusive source after a real backup-service rejection and does not publish open-last state', async () => {
    const parentDirectory = tmp.mkdir('unsupported-schema-parent')
    const source = new Database(':memory:')
    databases.push(source)
    source.pragma('user_version = 0')
    const closeSpy = vi.spyOn(source, 'close')
    dependencies.dbFactory = vi.fn(async () => source)
    dependencies.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [parentDirectory],
    })

    expect(await invoke(CHANNEL_CREATE)).toEqual({ ok: false, code: 'SCHEMA_VERSION_UNSUPPORTED' })
    expect(closeSpy).toHaveBeenCalledTimes(1)
    expect(source.open).toBe(false)
    expect(fs.readdirSync(parentDirectory)).toEqual([])
    expect(await invoke(CHANNEL_OPEN_LAST)).toEqual({ ok: false, code: 'NOT_AVAILABLE' })
    expect(dependencies.shell.openPath).not.toHaveBeenCalled()
  })

  it('closes the source in finally and turns a close exception into SOURCE_CLOSE_FAILED', async () => {
    const parentDirectory = tmp.mkdir('close-failure-parent')
    let closeSpy: any = null
    dependencies.dbFactory = vi.fn(async () => {
      const database = await createMigratedSourceDatabase()
      closeSpy = vi.spyOn(database, 'close').mockImplementation(() => {
        throw new Error('C:\\private\\database.db close failure')
      })
      return database
    })
    dependencies.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [parentDirectory],
    })

    const result = await invoke(CHANNEL_CREATE)
    expect(result).toEqual({ ok: false, code: 'SOURCE_CLOSE_FAILED' })
    expect(JSON.stringify(result)).not.toContain('private')
    expect(closeSpy).toHaveBeenCalledTimes(1)
    expect(fs.readdirSync(parentDirectory)).toEqual(['snapshot-20261009T102030000Z-fixed-id'])
    expect(await invoke(CHANNEL_OPEN_LAST)).toEqual({ ok: false, code: 'NOT_AVAILABLE' })
    expect(dependencies.shell.openPath).not.toHaveBeenCalled()
  })

  it('does not overwrite or retry when the generated snapshot directory already exists', async () => {
    const parentDirectory = tmp.mkdir('collision-parent')
    const existingDirectory = path.join(parentDirectory, 'snapshot-20261009T102030000Z-fixed-id')
    fs.mkdirSync(existingDirectory)
    fs.writeFileSync(path.join(existingDirectory, 'user-marker.txt'), 'keep')
    const source = await createMigratedSourceDatabase()
    const closeSpy = vi.spyOn(source, 'close')
    dependencies.dbFactory = vi.fn(async () => source)
    dependencies.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [parentDirectory],
    })

    expect(await invoke(CHANNEL_CREATE)).toEqual({ ok: false, code: 'TARGET_EXISTS' })
    expect(closeSpy).toHaveBeenCalledTimes(1)
    expect(fs.readdirSync(existingDirectory)).toEqual(['user-marker.txt'])
    expect(await invoke(CHANNEL_OPEN_LAST)).toEqual({ ok: false, code: 'NOT_AVAILABLE' })
  })

  it('uses one shared pending guard across channels while a native dialog is held, then releases it', async () => {
    const heldDialog = deferred<{ canceled: boolean; filePaths: string[] }>()
    dependencies.dialog.showOpenDialog.mockReturnValueOnce(heldDialog.promise)
    const firstRequest = invoke(CHANNEL_CREATE)

    let firstResult: Record<string, unknown>
    try {
      expect(await invoke(CHANNEL_INSPECT)).toEqual({ ok: false, code: 'SNAPSHOT_BUSY' })
      expect(await invoke(CHANNEL_OPEN_LAST)).toEqual({ ok: false, code: 'SNAPSHOT_BUSY' })
      expect(dependencies.dialog.showOpenDialog).toHaveBeenCalledTimes(1)
      expect(dependencies.dbFactory).not.toHaveBeenCalled()
      expect(dependencies.shell.openPath).not.toHaveBeenCalled()
    } finally {
      heldDialog.resolve({ canceled: true, filePaths: [] })
      firstResult = await firstRequest
    }

    expect(firstResult).toEqual({ ok: false, code: 'CANCELED' })
    expect(await invoke(CHANNEL_INSPECT)).toEqual({ ok: false, code: 'CANCELED' })
    expect(dependencies.dialog.showOpenDialog).toHaveBeenCalledTimes(2)
  })

  it('keeps the shared pending guard through the real backup call and does not assign late success to a new window', async () => {
    const parentDirectory = tmp.mkdir('held-backup-parent')
    const backupEntered = deferred<void>()
    const releaseBackup = deferred<void>()
    let source: Database.Database | null = null
    let originalBackup: Database.Database['backup'] | null = null

    dependencies.dbFactory = vi.fn(async () => {
      const database = await createMigratedSourceDatabase()
      source = database
      originalBackup = database.backup.bind(database)
      vi.spyOn(database, 'backup').mockImplementation((...args) => {
        backupEntered.resolve()
        return releaseBackup.promise.then(() => originalBackup!(...args))
      })
      return database
    })
    dependencies.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [parentDirectory],
    })

    const oldWindow = currentWindow
    const createPromise = invoke(CHANNEL_CREATE, eventFor(oldWindow))
    let createResult: Record<string, unknown>
    try {
      await waitForSignal(
        backupEntered.promise,
        'Real backup service did not reach its source backup seam',
      )
      expect(await invoke(CHANNEL_INSPECT)).toEqual({ ok: false, code: 'SNAPSHOT_BUSY' })
      expect(dependencies.dialog.showOpenDialog).toHaveBeenCalledTimes(1)
      currentWindow = createWindow('main')
    } finally {
      releaseBackup.resolve()
      createResult = await createPromise
    }

    expect(createResult.ok).toBe(true)
    expect(source?.open).toBe(false)
    expect(await invoke(CHANNEL_OPEN_LAST)).toEqual({ ok: false, code: 'NOT_AVAILABLE' })
    expect(dependencies.shell.openPath).not.toHaveBeenCalled()
  })

  it('opens only the original sender’s still-owned directory and scrubs shell failures', async () => {
    const parentDirectory = tmp.mkdir('open-last-parent')
    dependencies.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [parentDirectory],
    })
    expect((await invoke(CHANNEL_CREATE)).ok).toBe(true)

    const newWindowWithSameId = createWindow('main', currentWindow.webContents.id)
    currentWindow = newWindowWithSameId
    expect(await invoke(CHANNEL_OPEN_LAST)).toEqual({ ok: false, code: 'NOT_AVAILABLE' })
    expect(dependencies.shell.openPath).not.toHaveBeenCalled()

    currentWindow = createWindow('main')
    dependencies.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [parentDirectory],
    })
    dependencies.idFn = () => 'second-id'
    const secondSnapshotDirectory = path.join(
      parentDirectory,
      'snapshot-20261009T102030000Z-second-id',
    )
    expect((await invoke(CHANNEL_CREATE)).ok).toBe(true)
    dependencies.shell.openPath = undefined as never
    expect(await invoke(CHANNEL_OPEN_LAST)).toEqual({ ok: false, code: 'API_UNAVAILABLE' })
    dependencies.shell.openPath = vi.fn(async () => '')
    dependencies.shell.openPath.mockResolvedValueOnce('C:\\private\\open-error')
    const failure = await invoke(CHANNEL_OPEN_LAST)
    expect(failure).toEqual({ ok: false, code: 'OPEN_FAILED' })
    expect(JSON.stringify(failure)).not.toContain('private')
    expect(dependencies.shell.openPath).toHaveBeenLastCalledWith(
      fs.realpathSync.native(secondSnapshotDirectory),
    )
    dependencies.shell.openPath.mockResolvedValueOnce('')
    expect(await invoke(CHANNEL_OPEN_LAST)).toEqual({ ok: true })
  })

  it('refuses a replaced directory instead of opening a path that no longer belongs to the saved success', async () => {
    const parentDirectory = tmp.mkdir('replaced-directory-parent')
    const snapshotDirectory = path.join(parentDirectory, 'snapshot-20261009T102030000Z-fixed-id')
    dependencies.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [parentDirectory],
    })
    expect((await invoke(CHANNEL_CREATE)).ok).toBe(true)

    fs.renameSync(snapshotDirectory, path.join(parentDirectory, 'moved-snapshot'))
    fs.mkdirSync(snapshotDirectory)
    expect(await invoke(CHANNEL_OPEN_LAST)).toEqual({ ok: false, code: 'NOT_AVAILABLE' })
    expect(dependencies.shell.openPath).not.toHaveBeenCalled()
  })

  it('refuses a junction substituted for the last successful ordinary directory', async () => {
    const parentDirectory = tmp.mkdir('junction-parent')
    const snapshotDirectory = path.join(parentDirectory, 'snapshot-20261009T102030000Z-fixed-id')
    const dialogSideDirectory = tmp.mkdir('junction-target')
    dependencies.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [parentDirectory],
    })
    expect((await invoke(CHANNEL_CREATE)).ok).toBe(true)

    fs.renameSync(snapshotDirectory, path.join(parentDirectory, 'moved-snapshot'))
    fs.symlinkSync(dialogSideDirectory, snapshotDirectory, 'junction')
    expect(await invoke(CHANNEL_OPEN_LAST)).toEqual({ ok: false, code: 'NOT_AVAILABLE' })
    expect(dependencies.shell.openPath).not.toHaveBeenCalled()
  })

  it('passes the real service cleanup failure through public create after preserving unknown output', async () => {
    const parentDirectory = tmp.mkdir('unknown-backup-output-parent')
    const expectedSnapshotDirectory = path.join(
      parentDirectory,
      'snapshot-20261009T102030000Z-fixed-id',
    )
    const source = await createMigratedSourceDatabase()
    const closeSpy = vi.spyOn(source, 'close')
    const sentinelContents = 'owned unknown output must remain untouched'
    let sentinelPath: string | null = null

    dependencies.dbFactory = vi.fn(async () => source)
    dependencies.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [parentDirectory],
    })

    const serviceSpy = vi.spyOn(backupService, 'createDatabaseSnapshotBackup')
    const sourceBackupSpy = vi.spyOn(source, 'backup').mockImplementation(async (destination) => {
      sentinelPath = path.join(path.dirname(destination), 'unknown-output-sentinel.bin')
      fs.writeFileSync(sentinelPath, sentinelContents, 'utf8')
      throw new Error('controlled source backup rejection')
    })

    const result = await invoke(CHANNEL_CREATE)

    expect(serviceSpy).toHaveBeenCalledWith({
      database: source,
      targetDirectory: expectedSnapshotDirectory,
      nowFn: expect.any(Function),
    })
    expect(sourceBackupSpy).toHaveBeenCalledTimes(1)
    expect(closeSpy).toHaveBeenCalledTimes(1)
    expect(source.open).toBe(false)
    expect(sentinelPath).toBe(path.join(expectedSnapshotDirectory, 'unknown-output-sentinel.bin'))
    expect(fs.readFileSync(sentinelPath as string, 'utf8')).toBe(sentinelContents)
    expect(fs.readdirSync(expectedSnapshotDirectory)).toEqual(['unknown-output-sentinel.bin'])
    expect(fs.existsSync(path.join(expectedSnapshotDirectory, 'manifest.json'))).toBe(false)
    expect(await invoke(CHANNEL_OPEN_LAST)).toEqual({ ok: false, code: 'NOT_AVAILABLE' })
    expect(dependencies.shell.openPath).not.toHaveBeenCalled()

    expect(result).toEqual({ ok: false, code: 'CLEANUP_FAILED' })
    expect(JSON.stringify(result)).not.toContain(parentDirectory)
  })
})
