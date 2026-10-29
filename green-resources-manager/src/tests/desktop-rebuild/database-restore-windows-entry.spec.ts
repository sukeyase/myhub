// @vitest-environment node
import { createRequire } from 'node:module'
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTempDir, type TempDir } from '../helpers/temp-dir'

type ResolveContext = {
  testDatabasePath: string | null
  testMode: boolean
  tempDataRoot: string | null
  smokeMode: boolean
  cwd: string
}

type SnapshotManifest = {
  format: 'grm-database-snapshot'
  formatVersion: 1
  scope: 'database-only'
  schemaVersion: number
  databaseFile: 'database.db'
  createdAt: string
}

type OwnedFixtureFileIdentity = {
  path: string
  signature: string
}

type ExitRestoreIntent = {
  requestId: string
  commit: () => () => void
}

const require = createRequire(import.meta.url)
const fs = require('node:fs') as typeof import('node:fs')
const path = require('node:path') as typeof import('node:path')
const crypto = require('node:crypto') as typeof import('node:crypto')
const { resolveDatabaseBootLocation, resolveDatabaseRestoreTargetPath } = require(
  '../../../electron/services/database-snapshot-source',
) as {
  resolveDatabaseBootLocation: (context: ResolveContext) => {
    selectionKind: 'default' | 'custom' | 'temporary' | 'explicit-test'
    targetDatabasePath: string
    saveDataDirectory: string
    selectedParentDirectory: string
    saveDataState: 'present' | 'absent'
    databaseState: 'present' | 'absent'
  }
  resolveDatabaseRestoreTargetPath: (context: ResolveContext) => string
}
const { createWindowsRestoreEntry } = require(
  '../../../electron/services/database-restore-windows-entry',
) as {
  createWindowsRestoreEntry: (dependencies: Record<string, unknown>) => {
    startWindowsProfile: (
      app: EventEmitter & { requestSingleInstanceLock: () => boolean; hasSingleInstanceLock: () => boolean },
      launchRequest: Record<string, unknown>,
      options: { loadMain: () => void },
    ) => Promise<void>
    hasSingleInstanceLock: () => boolean
    createWindowsRestoreRequests: (options: {
      getMainWindow: () => EventEmitter & { webContents: EventEmitter & { isDestroyed: () => boolean } }
      requestExit: (intent: { requestId: string; commit: () => () => void }) => { ok: boolean; code?: string }
      relaunch: (options: { args: string[] }) => void
      argv: string[]
    }) => {
      offer: (sender: object, snapshotDirectory: string, manifest: SnapshotManifest) => { state: string; candidateId?: string; code?: string }
      request: (sender: object, candidateId: string) => Promise<{ ok: boolean; status?: string; code?: string }>
      invalidate: (sender: object) => void
      cancelPending: (sender: object) => { ok: boolean; code?: string }
    }
    getMainDatabaseFactory: () => (() => FakeDatabase) | null
    observeMainWindow: (window: EventEmitter & { webContents: EventEmitter & { isDestroyed: () => boolean; send: ReturnType<typeof vi.fn> }; isDestroyed: () => boolean }) => boolean
    markDatabaseInitialized: (input: { migrationResult: { ok: boolean; toVersion: number } }) => boolean
    failMainStartup: (code: string) => boolean
    markMainHandlersReady: () => boolean
    getWindowsRestoreOutcome: () => {
      platform: string
      verification: string
      initiatingRequestId: string
      requestId: string
      outcome: 'restored' | 'rolled-back'
      context: { stage: string; owner: FakeWindowsFiles }
      onAcknowledged: () => { ok: boolean; alreadyRetired?: boolean }
    } | null
  }
}
type WindowsRestoreEntry = ReturnType<typeof createWindowsRestoreEntry>

type FakeWindowsFiles = {
  captureRegularFile: (filePath: string) => { ok: boolean; identity?: object; code?: string }
  verifyCapturedFile: (identity: object) => { ok: boolean; code?: string }
  readSmallFile: (identity: object) => { ok: boolean; bytes?: Buffer; code?: string }
  digestCapturedFile: (identity: object) => { ok: boolean; sha256?: string; code?: string }
  writeExclusiveFlushed: (filePath: string, bytes: Buffer) => { ok: boolean; fileFlushed?: boolean; identity?: object; code?: string }
  movePreservingNoReplace: (identity: object, destination: string) => { ok: boolean; identity?: object; code?: string }
}

class FakeDatabase {
  readonly name: string
  open = true

  constructor(databasePath: string) {
    this.name = databasePath
  }

  close(): void {
    this.open = false
  }
}

const REQUEST_ID = '00000000-0000-4000-8000-000000000001'
const BOOT_ID = '00000000-0000-4000-8000-000000000002'
const LATEST_SCHEMA = 17

let tmp: TempDir

function makeProfile(relativeRoot: string, databaseContents: string | null): {
  root: string
  saveDataDirectory: string
  databasePath: string
  context: ResolveContext
} {
  const root = tmp.mkdir(relativeRoot)
  const saveDataDirectory = tmp.mkdir(path.join(relativeRoot, 'SaveData'))
  const databasePath = path.join(saveDataDirectory, 'database.db')
  if (databaseContents !== null) fs.writeFileSync(databasePath, databaseContents, 'utf8')
  return {
    root,
    saveDataDirectory,
    databasePath,
    context: { testDatabasePath: null, testMode: false, tempDataRoot: null, smokeMode: false, cwd: root },
  }
}

function manifest(createdAt = '2026-10-26T01:02:03.000Z'): SnapshotManifest {
  return {
    format: 'grm-database-snapshot',
    formatVersion: 1,
    scope: 'database-only',
    schemaVersion: LATEST_SCHEMA,
    databaseFile: 'database.db',
    createdAt,
  }
}

function makeSnapshot(relativePath: string, databaseContents: string, snapshotManifest = manifest()): string {
  const directory = tmp.mkdir(relativePath)
  fs.writeFileSync(path.join(directory, 'database.db'), databaseContents, 'utf8')
  fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify(snapshotManifest), 'utf8')
  return directory
}

function statSignature(filePath: string): string {
  const stat = fs.lstatSync(filePath, { bigint: true })
  return [String(stat.dev), String(stat.ino), String(stat.size), String(stat.mtimeNs), String(stat.ctimeNs)].join(':')
}

function createFakeWindowsFiles(rootDirectory: string, events: string[] = []): FakeWindowsFiles {
  const identities = new WeakMap<object, OwnedFixtureFileIdentity>()
  const insideRoot = (filePath: string): boolean => {
    const absolute = path.resolve(filePath)
    const relative = path.relative(rootDirectory, absolute)
    return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
  }
  const captureRegularFile = (filePath: string) => {
    if (!insideRoot(filePath)) return { ok: false, code: 'PATH_OUTSIDE_ROOT' }
    try {
      const stat = fs.lstatSync(filePath)
      if (!stat.isFile() || stat.isSymbolicLink()) return { ok: false, code: 'FILE_INVALID' }
      const identity = Object.freeze(Object.create(null)) as object
      identities.set(identity, { path: path.resolve(filePath), signature: statSignature(filePath) })
      return { ok: true, identity }
    } catch (_) {
      return { ok: false, code: 'FILE_MISSING' }
    }
  }
  const verifyCapturedFile = (identity: object) => {
    const record = identities.get(identity)
    if (!record) return { ok: false, code: 'IDENTITY_INVALID' }
    try {
      if (statSignature(record.path) !== record.signature) return { ok: false, code: 'FILE_CHANGED' }
      return { ok: true }
    } catch (_) {
      return { ok: false, code: 'FILE_MISSING' }
    }
  }
  const readSmallFile = (identity: object) => {
    const record = identities.get(identity)
    if (!record || verifyCapturedFile(identity).ok !== true) return { ok: false, code: 'FILE_CHANGED' }
    try { return { ok: true, bytes: fs.readFileSync(record.path) } } catch (_) {
      return { ok: false, code: 'FILE_READ_FAILED' }
    }
  }
  const digestCapturedFile = (identity: object) => {
    const read = readSmallFile(identity)
    if (!read.ok || !read.bytes) return { ok: false, code: read.code || 'FILE_READ_FAILED' }
    return { ok: true, sha256: crypto.createHash('sha256').update(read.bytes).digest('hex') }
  }
  const writeExclusiveFlushed = (filePath: string, bytes: Buffer) => {
    if (!insideRoot(filePath)) return { ok: false, code: 'PATH_OUTSIDE_ROOT' }
    let descriptor: number | undefined
    try {
      descriptor = fs.openSync(filePath, 'wx', 0o600)
      fs.writeFileSync(descriptor, bytes)
      fs.fsyncSync(descriptor)
      fs.closeSync(descriptor)
      descriptor = undefined
      const captured = captureRegularFile(filePath)
      if (!captured.ok || !captured.identity) return { ok: false, code: captured.code || 'FILE_INVALID' }
      if (path.basename(filePath) === 'active.json') events.push('active')
      if (path.basename(filePath) === 'result.json') events.push('result')
      if (path.basename(filePath) === 'result-notified.json') events.push('ack')
      return { ok: true, fileFlushed: true, identity: captured.identity }
    } catch (error) {
      return { ok: false, code: (error as NodeJS.ErrnoException).code || 'WRITE_FAILED' }
    } finally {
      if (descriptor !== undefined) {
        try { fs.closeSync(descriptor) } catch (_) {}
      }
    }
  }
  const movePreservingNoReplace = (identity: object, destination: string) => {
    const record = identities.get(identity)
    if (!record || verifyCapturedFile(identity).ok !== true || !insideRoot(destination)) {
      return { ok: false, code: 'IDENTITY_INVALID' }
    }
    try {
      fs.linkSync(record.path, destination)
      fs.unlinkSync(record.path)
      const captured = captureRegularFile(destination)
      if (!captured.ok || !captured.identity) return { ok: false, code: captured.code || 'MOVE_FAILED' }
      if (path.basename(destination).startsWith('active-retired-')) events.push('retired')
      return { ok: true, identity: captured.identity }
    } catch (error) {
      return { ok: false, code: (error as NodeJS.ErrnoException).code || 'MOVE_FAILED' }
    }
  }
  return { captureRegularFile, verifyCapturedFile, readSmallFile, digestCapturedFile, writeExclusiveFlushed, movePreservingNoReplace }
}

function createWindow(): EventEmitter & {
  webContents: EventEmitter & { isDestroyed: () => boolean; send: ReturnType<typeof vi.fn> }
  isDestroyed: () => boolean
} {
  const window = new EventEmitter() as EventEmitter & {
    webContents: EventEmitter & { isDestroyed: () => boolean; send: ReturnType<typeof vi.fn> }
    isDestroyed: () => boolean
  }
  const webContents = new EventEmitter() as EventEmitter & { isDestroyed: () => boolean; send: ReturnType<typeof vi.fn> }
  webContents.isDestroyed = () => false
  webContents.send = vi.fn()
  window.webContents = webContents
  window.isDestroyed = () => false
  return window
}

function createApp(): EventEmitter & { requestSingleInstanceLock: () => boolean; hasSingleInstanceLock: () => boolean } {
  const app = new EventEmitter() as EventEmitter & { requestSingleInstanceLock: () => boolean; hasSingleInstanceLock: () => boolean }
  app.requestSingleInstanceLock = vi.fn(() => true)
  app.hasSingleInstanceLock = vi.fn(() => true)
  return app
}

function createDependencies(
  context: ResolveContext,
  options: {
    events?: string[]
    nowMs?: () => number
    createSnapshotBackup?: (input: { database: { open: boolean; close: () => void }; targetDirectory: string }) => Promise<{ ok: boolean; backupDirectory?: string; manifest?: SnapshotManifest; code?: string }>
    publishRequest?: (input: { requestDirectory: string; record: Record<string, unknown>; expected: Record<string, unknown> }) => { ok: boolean; requestId?: string; receipt?: object; fileFlushed?: boolean; code?: string }
    createWindowsOwners?: (dependencies: Record<string, unknown>) => { execute: (requestId: string) => Promise<Record<string, unknown>> }
  } = {},
): Record<string, unknown> {
  const events = options.events || []
  return {
    platform: () => 'win32',
    getContext: () => context,
    resolveDatabaseBootLocation,
    resolveDatabaseRestoreTargetPath,
    Database: FakeDatabase,
    createDatabaseRestoreWindowsFiles: ({ rootDirectory }: { rootDirectory: string }) => createFakeWindowsFiles(rootDirectory, events),
    inspectDatabaseSnapshotBackup: ({ backupDirectory }: { backupDirectory: string }) => {
      try {
        const snapshotManifest = JSON.parse(fs.readFileSync(path.join(backupDirectory, 'manifest.json'), 'utf8')) as SnapshotManifest
        return { ok: true, manifest: snapshotManifest, verification: 'database-only', restoreReady: false }
      } catch (_) {
        return { ok: false, code: 'SNAPSHOT_UNAVAILABLE' }
      }
    },
    createDatabaseSnapshotSourceFactory: ({ resolveDatabasePath }: { resolveDatabasePath: () => string }) => () => {
      const databasePath = resolveDatabasePath()
      if (!fs.existsSync(databasePath)) throw new Error('SNAPSHOT_SOURCE_UNAVAILABLE')
      return { open: true, close: vi.fn(function (this: { open: boolean }) { this.open = false }) }
    },
    createDatabaseSnapshotBackup: options.createSnapshotBackup || (async ({ database, targetDirectory }) => {
      if (!database.open) return { ok: false, code: 'SOURCE_UNAVAILABLE' }
      fs.mkdirSync(targetDirectory)
      const backupManifest = manifest('2026-10-26T02:03:04.000Z')
      fs.writeFileSync(path.join(targetDirectory, 'database.db'), 'staged database bytes', 'utf8')
      fs.writeFileSync(path.join(targetDirectory, 'manifest.json'), JSON.stringify(backupManifest), 'utf8')
      return { ok: true, backupDirectory: targetDirectory, manifest: backupManifest }
    }),
    publishDatabaseRestoreRequestFile: options.publishRequest || ((input: { record: Record<string, unknown> }) => {
      events.push('request')
      return { ok: true, requestId: input.record.requestId as string, receipt: {}, fileFlushed: true }
    }),
    disarmDatabaseRestoreRequestFile: () => ({ ok: true }),
    claimDatabaseRestoreRequestFile: ({ requestId }: { requestId: string }) => ({
      ok: true, requestId, verification: 'database-only-request-file-claimed', restoreReady: false,
    }),
    decodeDatabaseRestoreRequestMetadata: (_text: string, expected: { requestId: string }) => ({
      ok: true, requestId: expected.requestId, verification: 'database-only-request-metadata', restoreReady: false,
    }),
    createDatabaseRestoreWindowsOwners: options.createWindowsOwners || (() => ({
      execute: async () => ({ ok: false, code: 'NOT_USED', recoveryRequired: true }),
    })),
    waitForRendererReady: async () => ({ bridge: true, mounted: true }),
    nowMs: options.nowMs || (() => 1000),
    randomUUID: (() => {
      let index = 10
      return () => `00000000-0000-4000-8000-${String(index++).padStart(12, '0')}`
    })(),
    pid: () => 445,
    showFailureNotice: vi.fn(),
  }
}

function makeRestoreFixture(relativeRoot: string, withAdmission: boolean, withClaim = false): {
  profile: ReturnType<typeof makeProfile>
  requestId: string
  paths: {
    restoreRoot: string
    requestsDirectory: string
    activePath: string
    sessionDirectory: string
    snapshotDirectory: string
    stagingDirectory: string
    sealPath: string
    admissionPath: string
    resultPath: string
    acknowledgmentPath: string
    requestPath: string
    claimPath: string
  }
  snapshotManifest: SnapshotManifest
} {
  const profile = makeProfile(relativeRoot, 'original database bytes')
  const requestId = REQUEST_ID
  const restoreRoot = path.join(profile.saveDataDirectory, '.database-restores')
  const requestsDirectory = path.join(restoreRoot, 'requests')
  const sessionDirectory = path.join(restoreRoot, requestId)
  const snapshotDirectory = path.join(sessionDirectory, 'snapshot')
  const stagingDirectory = path.join(sessionDirectory, 'work')
  fs.mkdirSync(restoreRoot)
  fs.mkdirSync(requestsDirectory)
  fs.mkdirSync(sessionDirectory)
  fs.mkdirSync(snapshotDirectory)
  const snapshotManifest = manifest('2026-10-26T02:03:04.000Z')
  fs.writeFileSync(path.join(snapshotDirectory, 'database.db'), 'restored database bytes', 'utf8')
  fs.writeFileSync(path.join(snapshotDirectory, 'manifest.json'), JSON.stringify(snapshotManifest), 'utf8')
  const paths = {
    restoreRoot,
    requestsDirectory,
    activePath: path.join(restoreRoot, 'active.json'),
    sessionDirectory,
    snapshotDirectory,
    stagingDirectory,
    sealPath: path.join(sessionDirectory, 'snapshot-seal.json'),
    admissionPath: path.join(sessionDirectory, 'main-write-admission.json'),
    resultPath: path.join(sessionDirectory, 'result.json'),
    acknowledgmentPath: path.join(sessionDirectory, 'result-notified.json'),
    requestPath: path.join(requestsDirectory, requestId + '.request.json'),
    claimPath: path.join(requestsDirectory, requestId + '.claimed'),
  }
  const digest = (filePath: string) => crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex') as string
  const seal = {
    version: 1,
    kind: 'grm-windows-database-restore-snapshot-seal',
    requestId,
    targetDatabasePath: profile.databasePath,
    stagingDirectoryPath: stagingDirectory,
    schemaVersion: snapshotManifest.schemaVersion,
    sourceManifest: snapshotManifest,
    sourceManifestSha256: 'a'.repeat(64),
    sourceDatabaseSha256: 'b'.repeat(64),
    snapshotManifest,
    snapshotManifestSha256: digest(path.join(snapshotDirectory, 'manifest.json')),
    snapshotDatabaseSha256: digest(path.join(snapshotDirectory, 'database.db')),
  }
  fs.writeFileSync(paths.sealPath, JSON.stringify(seal), 'utf8')
  fs.writeFileSync(paths.activePath, JSON.stringify({
    formatVersion: 1,
    kind: 'grm-windows-database-restore-active',
    requestId,
  }), 'utf8')
  if (withClaim) fs.writeFileSync(paths.claimPath, 'claimed owned fixture', 'utf8')
  if (withAdmission) {
    fs.writeFileSync(paths.admissionPath, JSON.stringify({
      version: 1,
      kind: 'grm-windows-main-write-admission',
      requestId,
      targetDatabasePath: profile.databasePath,
      stagingDirectoryPath: stagingDirectory,
      schemaVersion: snapshotManifest.schemaVersion,
      phase: 'committed',
      outcome: 'restored',
      bootId: BOOT_ID,
      pid: 444,
      verification: 'windows-main-write-admission',
    }), 'utf8')
  }
  return { profile, requestId, paths, snapshotManifest }
}

function writeAdmissionFixture(
  fixture: ReturnType<typeof makeRestoreFixture>,
  phase: 'committed' | 'rolled-back' | 'original-preserved',
  outcome: 'restored' | 'rolled-back' | null,
): void {
  fs.writeFileSync(fixture.paths.admissionPath, JSON.stringify({
    version: 1,
    kind: 'grm-windows-main-write-admission',
    requestId: fixture.requestId,
    targetDatabasePath: fixture.profile.databasePath,
    stagingDirectoryPath: fixture.paths.stagingDirectory,
    schemaVersion: fixture.snapshotManifest.schemaVersion,
    phase,
    outcome,
    bootId: BOOT_ID,
    pid: 444,
    verification: 'windows-main-write-admission',
  }), 'utf8')
}

function writeResultFixture(
  fixture: ReturnType<typeof makeRestoreFixture>,
  phase: 'committed' | 'rolled-back' | 'original-preserved',
  outcome: 'restored' | 'rolled-back' | null,
): void {
  fs.writeFileSync(fixture.paths.resultPath, JSON.stringify({
    version: 1,
    kind: 'grm-windows-database-restore-result',
    requestId: fixture.requestId,
    phase,
    outcome,
    schemaVersion: fixture.snapshotManifest.schemaVersion,
    bootId: '00000000-0000-4000-8000-000000000003',
    pid: 445,
    verification: 'windows-main-ready',
  }), 'utf8')
}

function writeAcknowledgmentFixture(
  fixture: ReturnType<typeof makeRestoreFixture>,
  phase: 'committed' | 'rolled-back' | 'original-preserved',
  outcome: 'restored' | 'rolled-back' | null,
  overrides: Record<string, unknown> = {},
): void {
  const record = {
    version: 1,
    kind: phase === 'original-preserved'
      ? 'grm-windows-restore-failure-notified'
      : 'grm-windows-restore-result-notified',
    initiatingRequestId: fixture.requestId,
    requestId: fixture.requestId,
    outcome,
    ...overrides,
  }
  fs.writeFileSync(fixture.paths.acknowledgmentPath, JSON.stringify(record), 'utf8')
}

function markRestoreMainReady(
  entry: WindowsRestoreEntry,
  fixture: ReturnType<typeof makeRestoreFixture>,
  window: ReturnType<typeof createWindow>,
): void {
  const factory = entry.getMainDatabaseFactory()
  if (!factory) throw new Error('Expected a restore-bound database factory')
  const database = factory()
  if (database.name !== fixture.profile.databasePath) throw new Error('Main database binding did not match T')
  database.close()
  entry.markDatabaseInitialized({
    migrationResult: { ok: true, toVersion: fixture.snapshotManifest.schemaVersion },
  })
  entry.markMainHandlersReady()
  entry.observeMainWindow(window)
  window.webContents.emit('did-finish-load')
}

function originalPreservedExecution(code = 'RESTORE_NOT_COMPLETED'): Record<string, unknown> {
  return {
    ok: false,
    code,
    recoveryRequired: false,
    rolledBack: false,
    restoreReady: false,
    integrationScope: 'internal-windows-database-restore-owners',
  }
}

beforeEach(() => {
  tmp = createTempDir()
})

afterEach(() => {
  tmp.cleanup()
  vi.restoreAllMocks()
})

describe('Windows restore entry', () => {
  it('lets a clean default first boot create only the selected SaveData database through its bound factory', async () => {
    const root = tmp.mkdir('normal-first-boot')
    const context: ResolveContext = { testDatabasePath: null, testMode: false, tempDataRoot: null, smokeMode: false, cwd: root }
    const entry = createWindowsRestoreEntry(createDependencies(context))
    const app = createApp()
    const loadMain = vi.fn()

    await entry.startWindowsProfile(app, { ok: true, mode: 'normal' }, { loadMain })

    expect(app.requestSingleInstanceLock).toHaveBeenCalledTimes(1)
    expect(entry.hasSingleInstanceLock()).toBe(true)
    expect(loadMain).toHaveBeenCalledTimes(1)
    expect(fs.existsSync(path.join(root, 'SaveData'))).toBe(false)

    const factory = entry.getMainDatabaseFactory()
    expect(factory).toBeTypeOf('function')
    const database = factory!()
    expect(database.name).toBe(path.join(root, 'SaveData', 'database.db'))
    expect(database.open).toBe(true)
    expect(fs.statSync(path.join(root, 'SaveData')).isDirectory()).toBe(true)
    expect(fs.statSync(database.name).isFile()).toBe(true)
    expect(resolveDatabaseBootLocation(context)).toMatchObject({
      selectionKind: 'default',
      saveDataState: 'present',
      databaseState: 'present',
    })
  })

  it('rejects a restore launch when the selected SaveData directory is absent without creating it or loading Main', async () => {
    const root = tmp.mkdir('restore-first-boot-rejected')
    const context: ResolveContext = { testDatabasePath: null, testMode: false, tempDataRoot: null, smokeMode: false, cwd: root }
    const entry = createWindowsRestoreEntry(createDependencies(context))
    const app = createApp()
    const loadMain = vi.fn()

    await expect(entry.startWindowsProfile(app, {
      ok: true,
      mode: 'restore-request',
      requestId: REQUEST_ID,
    }, { loadMain })).rejects.toThrow('RESTORE_REQUEST_MISMATCH')

    expect(loadMain).not.toHaveBeenCalled()
    expect(fs.existsSync(path.join(root, 'SaveData'))).toBe(false)
  })

  it('stages asynchronously, then commits request before active and relaunches once with one request argument', async () => {
    const profile = makeProfile('request-stage', 'current database bytes')
    const candidateManifest = manifest('2026-10-25T01:02:03.000Z')
    const candidate = makeSnapshot('request-candidate', 'candidate database bytes', candidateManifest)
    const events: string[] = []
    let nowMs = 2000
    const records: Array<Record<string, unknown>> = []
    const publishRequest = vi.fn((input: { record: Record<string, unknown> }) => {
      events.push('request')
      records.push(input.record)
      return { ok: true, requestId: input.record.requestId as string, receipt: {}, fileFlushed: true }
    })
    const dependencies = createDependencies(profile.context, { events, nowMs: () => nowMs, publishRequest })
    const entry = createWindowsRestoreEntry(dependencies)
    const app = createApp()
    const window = createWindow()
    const loadMain = vi.fn()
    const requestExit = vi.fn((_intent: ExitRestoreIntent) => ({ ok: true }))
    const relaunch = vi.fn(() => { events.push('relaunch') })
    await entry.startWindowsProfile(app, { ok: true, mode: 'normal' }, { loadMain })
    const requests = entry.createWindowsRestoreRequests({
      getMainWindow: () => window,
      requestExit,
      relaunch,
      argv: ['GreenResourcesManager.exe', '--keep', '--grm-restore-request=old-id'],
    })
    const offered = requests.offer(window.webContents, candidate, candidateManifest)
    expect(offered.state).toBe('ready')
    const staged = await requests.request(window.webContents, offered.candidateId!)
    expect(staged).toEqual({ ok: true, status: 'exit-pending' })
    expect(requestExit).toHaveBeenCalledTimes(1)
    expect(relaunch).not.toHaveBeenCalled()

    nowMs = 9000
    const intent = requestExit.mock.calls[0]?.[0] as { commit: () => () => void; requestId: string }
    expect(intent.commit).toBeTypeOf('function')
    intent.commit()

    expect(events.indexOf('request')).toBeGreaterThanOrEqual(0)
    expect(events.indexOf('active')).toBeGreaterThan(events.indexOf('request'))
    expect(events.indexOf('relaunch')).toBeGreaterThan(events.indexOf('active'))
    expect(relaunch).toHaveBeenCalledTimes(1)
    expect(relaunch).toHaveBeenCalledWith({ args: ['--keep', `--grm-restore-request=${intent.requestId}`] })
    expect(publishRequest).toHaveBeenCalledTimes(1)
    expect(records[0]).toMatchObject({ createdAtMs: 9000, expiresAtMs: 309000 })
    expect(fs.existsSync(path.join(profile.saveDataDirectory, '.database-restores', 'active.json'))).toBe(true)
  })

  it('rejects a selected snapshot whose contents change after offer and before staging', async () => {
    const profile = makeProfile('request-source-change', 'current database bytes')
    const candidateManifest = manifest('2026-10-25T01:02:03.000Z')
    const candidate = makeSnapshot('changed-candidate', 'candidate database bytes', candidateManifest)
    const publishRequest = vi.fn(() => ({ ok: true, requestId: REQUEST_ID, receipt: {}, fileFlushed: true }))
    const dependencies = createDependencies(profile.context, { publishRequest })
    const entry = createWindowsRestoreEntry(dependencies)
    const app = createApp()
    const window = createWindow()
    const requestExit = vi.fn(() => ({ ok: true }))
    await entry.startWindowsProfile(app, { ok: true, mode: 'normal' }, { loadMain: vi.fn() })
    const requests = entry.createWindowsRestoreRequests({
      getMainWindow: () => window,
      requestExit,
      relaunch: vi.fn(),
      argv: ['app.exe'],
    })
    const offered = requests.offer(window.webContents, candidate, candidateManifest)
    expect(offered.state).toBe('ready')
    fs.writeFileSync(path.join(candidate, 'database.db'), 'replacement candidate bytes', 'utf8')

    const result = await requests.request(window.webContents, offered.candidateId!)
    expect(result).toMatchObject({ ok: false, code: 'SNAPSHOT_CHANGED' })
    expect(publishRequest).not.toHaveBeenCalled()
    expect(requestExit).not.toHaveBeenCalled()
    expect(fs.existsSync(path.join(profile.saveDataDirectory, '.database-restores', 'active.json'))).toBe(false)
  })

  it('cancels late staging after sender authorization is revoked and publishes no request or active', async () => {
    const profile = makeProfile('request-cancel', 'current database bytes')
    const candidateManifest = manifest('2026-10-25T01:02:03.000Z')
    const candidate = makeSnapshot('cancel-candidate', 'candidate database bytes', candidateManifest)
    const events: string[] = []
    let releaseBackup!: (value: { ok: boolean; backupDirectory: string; manifest: SnapshotManifest }) => void
    let markBackupStarted!: () => void
    const backupStarted = new Promise<void>(resolve => { markBackupStarted = resolve })
    let targetDirectory = ''
    const dependencies = createDependencies(profile.context, {
      events,
      createSnapshotBackup: async ({ targetDirectory: stagedDirectory }) => {
        targetDirectory = stagedDirectory
        fs.mkdirSync(stagedDirectory)
        const stagedManifest = manifest('2026-10-26T02:03:04.000Z')
        fs.writeFileSync(path.join(stagedDirectory, 'database.db'), 'staged database bytes', 'utf8')
        fs.writeFileSync(path.join(stagedDirectory, 'manifest.json'), JSON.stringify(stagedManifest), 'utf8')
        const waiting = new Promise<{ ok: boolean; backupDirectory: string; manifest: SnapshotManifest }>(resolve => {
          releaseBackup = resolve
        })
        markBackupStarted()
        return await waiting
      },
    })
    const publishRequest = vi.fn((input: { record: Record<string, unknown> }) => ({
      ok: true,
      requestId: input.record.requestId as string,
      receipt: {},
      fileFlushed: true,
    }))
    Object.assign(dependencies, { publishDatabaseRestoreRequestFile: publishRequest })
    const entry = createWindowsRestoreEntry(dependencies)
    const app = createApp()
    const window = createWindow()
    const requestExit = vi.fn(() => ({ ok: true }))
    const relaunch = vi.fn()
    await entry.startWindowsProfile(app, { ok: true, mode: 'normal' }, { loadMain: vi.fn() })
    const requests = entry.createWindowsRestoreRequests({ getMainWindow: () => window, requestExit, relaunch, argv: ['app.exe'] })
    const offered = requests.offer(window.webContents, candidate, candidateManifest)
    const pending = requests.request(window.webContents, offered.candidateId!)
    await backupStarted
    await expect(requests.request(window.webContents, offered.candidateId!)).resolves.toMatchObject({ ok: false, code: 'RESTORE_REQUEST_BUSY' })
    expect(requests.cancelPending(window.webContents)).toEqual({ ok: true })
    releaseBackup({ ok: true, backupDirectory: targetDirectory, manifest: manifest('2026-10-26T02:03:04.000Z') })

    const result = await pending
    expect(result.ok).toBe(false)
    expect(publishRequest).not.toHaveBeenCalled()
    expect(requestExit).not.toHaveBeenCalled()
    expect(relaunch).not.toHaveBeenCalled()
    expect(fs.existsSync(path.join(profile.saveDataDirectory, '.database-restores', 'active.json'))).toBe(false)
  })

  it('does not replay an interrupted claimed session without a durable Main admission', async () => {
    const fixture = makeRestoreFixture('claimed-interrupted', false, true)
    const ownersFactory = vi.fn()
    const entry = createWindowsRestoreEntry({
      ...createDependencies(fixture.profile.context),
      createDatabaseRestoreWindowsOwners: ownersFactory,
    })
    const loadMain = vi.fn()

    await expect(entry.startWindowsProfile(createApp(), { ok: true, mode: 'normal' }, { loadMain }))
      .rejects.toThrow('RESTORE_RECOVERY_REQUIRED')

    expect(loadMain).not.toHaveBeenCalled()
    expect(ownersFactory).not.toHaveBeenCalled()
    expect(fs.existsSync(fixture.paths.claimPath)).toBe(true)
  })

  it('supplies the exact lease-evidence contract consumed by Windows owners before and after Main handoff', async () => {
    const fixture = makeRestoreFixture('lease-callback-contract', false)
    fs.writeFileSync(fixture.paths.requestPath, 'owned request metadata fixture', 'utf8')
    let ownerDependencies: Record<string, unknown> | null = null
    let acquired: Record<string, unknown> | null = null
    let evidenceBeforeHandoff: Record<string, unknown> | null = null
    let evidenceAfterHandoff: Record<string, unknown> | null = null
    let restartResult: Record<string, unknown> | null = null
    const ownerFactory = vi.fn((dependencies: Record<string, unknown>) => {
      ownerDependencies = dependencies
      return {
        // This owned callback fixture drives the real E-supplied callbacks; it does not claim
        // to prove Windows shutdown, the actual owners, or a native Electron restart.
        execute: async (requestId: string) => {
          const acquireOffline = dependencies.acquireOffline as
            (input: { requestId: string }) => Promise<Record<string, unknown>>
          const verifyOfflineLease = dependencies.verifyOfflineLease as
            (lease: object) => Promise<Record<string, unknown>>
          const restartAndVerify = dependencies.restartAndVerify as
            (context: { requestId: string; phase: string; journal: { phase: string } }) =>
              Promise<Record<string, unknown>>
          acquired = await acquireOffline({ requestId })
          const lease = acquired.lease as object
          evidenceBeforeHandoff = await verifyOfflineLease(lease)
          restartResult = await restartAndVerify({
            requestId,
            phase: 'committed',
            journal: { phase: 'committed' },
          })
          evidenceAfterHandoff = await verifyOfflineLease(lease)
          return {
            ok: true,
            phase: 'committed',
            restartVerified: true,
            restoreReady: false,
            integrationScope: 'internal-windows-database-restore-owners',
          }
        },
      }
    })
    const dependencies = {
      ...createDependencies(fixture.profile.context),
      createDatabaseRestoreWindowsOwners: ownerFactory,
    }
    const entry = createWindowsRestoreEntry(dependencies)
    const window = createWindow()
    let openedPath: string | null = null
    const loadMain = () => {
      const factory = entry.getMainDatabaseFactory()
      if (!factory) throw new Error('Expected a restore-bound database factory')
      const database = factory()
      openedPath = database.name
      database.close()
      entry.markDatabaseInitialized({
        migrationResult: { ok: true, toVersion: fixture.snapshotManifest.schemaVersion },
      })
      entry.markMainHandlersReady()
      entry.observeMainWindow(window)
      window.webContents.emit('did-finish-load')
    }

    await entry.startWindowsProfile(createApp(), { ok: true, mode: 'normal' }, { loadMain })

    expect(ownerFactory).toHaveBeenCalledTimes(1)
    expect(Object.keys(ownerDependencies || {}).sort()).toEqual([
      'Database', 'acquireOffline', 'bindings', 'restartAndVerify', 'verifyOfflineLease',
    ])
    expect(acquired && Object.keys(acquired).sort()).toEqual(['lease', 'ok'])
    expect(acquired?.ok).toBe(true)
    expect(acquired?.lease).toBeTypeOf('object')
    expect(evidenceBeforeHandoff).toEqual({ ok: true, offline: 'confirmed', connections: 'clear' })
    expect(evidenceBeforeHandoff && Object.keys(evidenceBeforeHandoff).sort()).toEqual([
      'connections', 'offline', 'ok',
    ])
    expect(restartResult).toEqual({ ok: true, requestId: fixture.requestId, phase: 'committed' })
    expect(evidenceAfterHandoff).toEqual({ ok: false, offline: 'unknown', connections: 'unknown' })
    expect(evidenceAfterHandoff && Object.keys(evidenceAfterHandoff).sort()).toEqual([
      'connections', 'offline', 'ok',
    ])
    expect(openedPath).toBe(fixture.profile.databasePath)
  })

  it('requires a restore target to remain present and bound before Main opens it', async () => {
    const fixture = makeRestoreFixture('admitted-missing-db', true)
    const dependencies = createDependencies(fixture.profile.context)
    const showFailureNotice = dependencies.showFailureNotice as ReturnType<typeof vi.fn>
    const entry = createWindowsRestoreEntry(dependencies)
    let factoryError: unknown
    const loadMain = () => {
      const factory = entry.getMainDatabaseFactory()
      expect(factory).toBeTypeOf('function')
      fs.unlinkSync(fixture.profile.databasePath)
      try { factory!() } catch (error) { factoryError = error }
      entry.failMainStartup('TEST_BOOT_STOPPED')
    }

    await entry.startWindowsProfile(createApp(), { ok: true, mode: 'normal' }, { loadMain })

    expect(factoryError).toBeInstanceOf(Error)
    expect((factoryError as Error).message).toBe('RESTORE_TARGET_MISSING')
    expect(fs.existsSync(fixture.profile.databasePath)).toBe(false)
    expect(showFailureNotice).toHaveBeenCalledWith('TEST_BOOT_STOPPED')
    expect(fs.existsSync(fixture.paths.resultPath)).toBe(false)
    expect(entry.getWindowsRestoreOutcome()).toBeNull()
  })

  it('writes a result only after real entry callbacks agree, and keeps the trusted outcome available after ACK retirement', async () => {
    const fixture = makeRestoreFixture('result-ready', true)
    const owners: FakeWindowsFiles[] = []
    const dependencies = {
      ...createDependencies(fixture.profile.context),
      createDatabaseRestoreWindowsFiles: ({ rootDirectory }: { rootDirectory: string }) => {
        const owner = createFakeWindowsFiles(rootDirectory)
        owners.push(owner)
        return owner
      },
    }
    const entry = createWindowsRestoreEntry(dependencies)
    const window = createWindow()
    const loadMain = () => {
      const factory = entry.getMainDatabaseFactory()
      expect(factory).toBeTypeOf('function')
      const database = factory!()
      expect(database.name).toBe(fixture.profile.databasePath)
      database.close()
      expect(entry.markDatabaseInitialized({
        migrationResult: { ok: true, toVersion: fixture.snapshotManifest.schemaVersion },
      })).toBe(true)
      expect(entry.markMainHandlersReady()).toBe(true)
      expect(entry.observeMainWindow(window)).toBe(true)
      window.webContents.emit('did-finish-load')
    }

    await entry.startWindowsProfile(createApp(), { ok: true, mode: 'normal' }, { loadMain })

    const outcome = entry.getWindowsRestoreOutcome()
    expect(outcome).toMatchObject({
      platform: 'win32',
      verification: 'windows-main-ready',
      initiatingRequestId: fixture.requestId,
      requestId: fixture.requestId,
      outcome: 'restored',
      context: { stage: fixture.paths.sessionDirectory },
    })
    expect(window.webContents.send).toHaveBeenCalledWith('database-restore-outcome-ready')
    expect(fs.existsSync(fixture.paths.resultPath)).toBe(true)

    const owner = owners[0]
    if (!owner) throw new Error('Expected the entry to keep its owned files fixture')
    const acknowledgment = Buffer.from(JSON.stringify({
      version: 1,
      kind: 'grm-windows-restore-result-notified',
      initiatingRequestId: fixture.requestId,
      requestId: fixture.requestId,
      outcome: 'restored',
    }))
    expect(owner.writeExclusiveFlushed(fixture.paths.acknowledgmentPath, acknowledgment).ok).toBe(true)
    expect(outcome!.onAcknowledged()).toEqual({ ok: true })
    expect(fs.existsSync(fixture.paths.activePath)).toBe(false)
    expect(entry.getWindowsRestoreOutcome()).toBe(outcome)
    expect(outcome!.onAcknowledged()).toEqual({ ok: true, alreadyRetired: true })

    window.webContents.emit('did-start-navigation', {}, 'app://reload', false, true)
    expect(entry.getWindowsRestoreOutcome()).toBeNull()
  })

  it('gates original-preserved on bound Main readiness, then confirms, retires, and accepts a new request', async () => {
    const fixture = makeRestoreFixture('original-preserved-complete', false)
    fs.writeFileSync(fixture.paths.requestPath, 'owned request metadata fixture', 'utf8')
    const events: string[] = []
    const published: Array<Record<string, unknown>> = []
    const publishRequest = vi.fn(({ record }: { record: Record<string, unknown> }) => {
      events.push('request')
      published.push(record)
      return { ok: true, requestId: record.requestId as string, receipt: {}, fileFlushed: true }
    })
    const showFailureNotice = vi.fn((code: string) => {
      events.push('notice')
      expect(code).toBe('RESTORE_NOT_COMPLETED')
      expect(fs.existsSync(fixture.paths.resultPath)).toBe(true)
      return true
    })
    const ownersFactory = vi.fn(() => ({ execute: vi.fn(async () => originalPreservedExecution()) }))
    const dependencies = {
      ...createDependencies(fixture.profile.context, { events, publishRequest, createWindowsOwners: ownersFactory }),
      showFailureNotice,
    }
    const entry = createWindowsRestoreEntry(dependencies)
    const window = createWindow()
    const loadMain = vi.fn(() => {
      const factory = entry.getMainDatabaseFactory()
      expect(factory).toBeTypeOf('function')
      const database = factory!()
      expect(database.name).toBe(fixture.profile.databasePath)
      database.close()
      expect(entry.markDatabaseInitialized({
        migrationResult: { ok: true, toVersion: fixture.snapshotManifest.schemaVersion },
      })).toBe(true)
      expect(entry.markMainHandlersReady()).toBe(true)
      expect(entry.observeMainWindow(window)).toBe(true)
      expect(fs.existsSync(fixture.paths.resultPath)).toBe(false)
      expect(showFailureNotice).not.toHaveBeenCalled()
      expect(fs.existsSync(fixture.paths.activePath)).toBe(true)
      expect(entry.getWindowsRestoreOutcome()).toBeNull()
      window.webContents.emit('did-finish-load')
    })

    await entry.startWindowsProfile(createApp(), { ok: true, mode: 'normal' }, { loadMain })

    const result = JSON.parse(fs.readFileSync(fixture.paths.resultPath, 'utf8')) as Record<string, unknown>
    const acknowledgment = JSON.parse(fs.readFileSync(fixture.paths.acknowledgmentPath, 'utf8')) as Record<string, unknown>
    expect(result).toMatchObject({
      kind: 'grm-windows-database-restore-result',
      requestId: fixture.requestId,
      phase: 'original-preserved',
      outcome: null,
      verification: 'windows-main-ready',
    })
    expect(acknowledgment).toEqual({
      version: 1,
      kind: 'grm-windows-restore-failure-notified',
      initiatingRequestId: fixture.requestId,
      requestId: fixture.requestId,
      outcome: null,
    })
    expect(events.indexOf('result')).toBeLessThan(events.indexOf('notice'))
    expect(events.indexOf('notice')).toBeLessThan(events.indexOf('ack'))
    expect(events.indexOf('ack')).toBeLessThan(events.indexOf('retired'))
    expect(fs.existsSync(fixture.paths.activePath)).toBe(false)
    expect(fs.existsSync(path.join(fixture.paths.restoreRoot, `active-retired-${fixture.requestId}.json`))).toBe(true)
    expect(fs.readFileSync(fixture.profile.databasePath, 'utf8')).toBe('original database bytes')
    expect(entry.getWindowsRestoreOutcome()).toBeNull()
    expect(window.webContents.send).not.toHaveBeenCalledWith('database-restore-outcome-ready')
    expect(ownersFactory).toHaveBeenCalledTimes(1)

    const oldResultBytes = fs.readFileSync(fixture.paths.resultPath)
    const oldAckBytes = fs.readFileSync(fixture.paths.acknowledgmentPath)
    const nextManifest = manifest('2026-10-26T03:04:05.000Z')
    const candidate = makeSnapshot('original-preserved-retry-candidate', 'next database bytes', nextManifest)
    const requestExit = vi.fn((_intent: ExitRestoreIntent) => ({ ok: true }))
    const requests = entry.createWindowsRestoreRequests({
      getMainWindow: () => window,
      requestExit,
      relaunch: vi.fn(),
      argv: ['app.exe'],
    })
    const offered = requests.offer(window.webContents, candidate, nextManifest)
    expect(offered.state).toBe('ready')
    const staged = await requests.request(window.webContents, offered.candidateId!)
    expect(staged).toEqual({ ok: true, status: 'exit-pending' })
    const intent = requestExit.mock.calls[0]?.[0]
    expect(intent).toBeDefined()
    expect(intent!.requestId).not.toBe(fixture.requestId)
    intent!.commit()
    expect(published).toHaveLength(1)
    expect(published[0]?.requestId).toBe(intent!.requestId)
    expect(JSON.parse(fs.readFileSync(fixture.paths.activePath, 'utf8'))).toMatchObject({ requestId: intent!.requestId })
    expect(fs.readFileSync(fixture.paths.resultPath).equals(oldResultBytes)).toBe(true)
    expect(fs.readFileSync(fixture.paths.acknowledgmentPath).equals(oldAckBytes)).toBe(true)
  })

  it.each([
    { label: 'true', response: true, accepted: true },
    { label: 'false', response: false, accepted: false },
    { label: 'undefined', response: undefined, accepted: false },
    { label: 'truthy object', response: { shown: true }, accepted: false },
    { label: 'promise', response: Promise.resolve(true), accepted: false },
    { label: 'throw', response: 'throw', accepted: false },
  ])('treats only strict synchronous true as failure notice confirmation ($label)', async ({ label, response, accepted }) => {
    const fixture = makeRestoreFixture(`notice-confirmation-${label}`, false)
    fs.writeFileSync(fixture.paths.requestPath, 'owned request metadata fixture', 'utf8')
    const showFailureNotice = vi.fn(() => {
      if (response === 'throw') throw new Error('native dialog unavailable')
      return response
    })
    const ownersFactory = vi.fn(() => ({ execute: vi.fn(async () => originalPreservedExecution()) }))
    const dependencies = {
      ...createDependencies(fixture.profile.context, { createWindowsOwners: ownersFactory }),
      showFailureNotice,
    }
    const entry = createWindowsRestoreEntry(dependencies)
    const window = createWindow()
    const loadMain = () => markRestoreMainReady(entry, fixture, window)

    await entry.startWindowsProfile(createApp(), { ok: true, mode: 'normal' }, { loadMain })

    expect(showFailureNotice).toHaveBeenCalledTimes(1)
    expect(entry.getWindowsRestoreOutcome()).toBeNull()
    if (accepted) {
      expect(fs.existsSync(fixture.paths.acknowledgmentPath)).toBe(true)
      expect(fs.existsSync(fixture.paths.activePath)).toBe(false)
    } else {
      expect(fs.existsSync(fixture.paths.resultPath)).toBe(true)
      expect(fs.existsSync(fixture.paths.acknowledgmentPath)).toBe(false)
      expect(fs.existsSync(fixture.paths.activePath)).toBe(true)
    }
  })

  it.each([
    {
      label: 'original target changes during execution',
      code: 'RESTORE_ORIGINAL_NOT_VERIFIED',
      execute: (fixture: ReturnType<typeof makeRestoreFixture>) => {
        fs.writeFileSync(fixture.profile.databasePath, 'changed before admission', 'utf8')
        return originalPreservedExecution()
      },
    },
    {
      label: 'committed result is not restart-verified',
      code: 'RESTORE_RECOVERY_REQUIRED',
      execute: (_fixture: ReturnType<typeof makeRestoreFixture>) => ({
        ok: true,
        phase: 'committed',
        restartVerified: false,
        restoreReady: false,
        integrationScope: 'internal-windows-database-restore-owners',
      }),
    },
  ])('does not admit a failure terminal when $label', async ({ label, code, execute }) => {
    const fixture = makeRestoreFixture(`original-preserved-not-admitted-${label}`, false)
    fs.writeFileSync(fixture.paths.requestPath, 'owned request metadata fixture', 'utf8')
    const ownersFactory = vi.fn(() => ({ execute: vi.fn(async () => execute(fixture)) }))
    const entry = createWindowsRestoreEntry(createDependencies(fixture.profile.context, {
      createWindowsOwners: ownersFactory,
    }))
    const loadMain = vi.fn()

    await expect(entry.startWindowsProfile(createApp(), { ok: true, mode: 'normal' }, { loadMain }))
      .rejects.toThrow(code)

    expect(ownersFactory).toHaveBeenCalledTimes(1)
    expect(loadMain).not.toHaveBeenCalled()
    expect(fs.existsSync(fixture.paths.admissionPath)).toBe(false)
    expect(fs.existsSync(fixture.paths.resultPath)).toBe(false)
    expect(fs.existsSync(fixture.paths.acknowledgmentPath)).toBe(false)
    expect(fs.existsSync(fixture.paths.activePath)).toBe(true)
  })

  it('keeps original-preserved unacknowledged when the bound Main database gate fails', async () => {
    const fixture = makeRestoreFixture('original-preserved-main-gate-failure', false)
    fs.writeFileSync(fixture.paths.requestPath, 'owned request metadata fixture', 'utf8')
    const showFailureNotice = vi.fn()
    const ownersFactory = vi.fn(() => ({ execute: vi.fn(async () => originalPreservedExecution()) }))
    const entry = createWindowsRestoreEntry({
      ...createDependencies(fixture.profile.context, { createWindowsOwners: ownersFactory }),
      showFailureNotice,
    })
    const window = createWindow()
    const loadMain = () => {
      const factory = entry.getMainDatabaseFactory()
      expect(factory).toBeTypeOf('function')
      const database = factory!()
      expect(database.name).toBe(fixture.profile.databasePath)
      database.close()
      expect(entry.markDatabaseInitialized({
        migrationResult: { ok: false, toVersion: fixture.snapshotManifest.schemaVersion },
      })).toBe(false)
      expect(entry.markMainHandlersReady()).toBe(false)
      entry.observeMainWindow(window)
      window.webContents.emit('did-finish-load')
    }

    await entry.startWindowsProfile(createApp(), { ok: true, mode: 'normal' }, { loadMain })

    expect(showFailureNotice).toHaveBeenCalledWith('MAIN_DATABASE_INITIALIZATION_FAILED')
    expect(ownersFactory).toHaveBeenCalledTimes(1)
    expect(fs.existsSync(fixture.paths.admissionPath)).toBe(true)
    expect(fs.existsSync(fixture.paths.resultPath)).toBe(false)
    expect(fs.existsSync(fixture.paths.acknowledgmentPath)).toBe(false)
    expect(fs.existsSync(fixture.paths.activePath)).toBe(true)
    expect(entry.getWindowsRestoreOutcome()).toBeNull()
  })

  it('does not persist a failure ACK when the native notice revokes the ready boot before returning true', async () => {
    const fixture = makeRestoreFixture('original-preserved-notice-revokes', false)
    fs.writeFileSync(fixture.paths.requestPath, 'owned request metadata fixture', 'utf8')
    let entry: WindowsRestoreEntry
    const showFailureNotice = vi.fn(() => {
      entry.failMainStartup('NOTICE_REVOKED_BOOT')
      return true
    })
    const ownersFactory = vi.fn(() => ({ execute: vi.fn(async () => originalPreservedExecution()) }))
    entry = createWindowsRestoreEntry({
      ...createDependencies(fixture.profile.context, { createWindowsOwners: ownersFactory }),
      showFailureNotice,
    })
    const window = createWindow()
    const loadMain = () => markRestoreMainReady(entry, fixture, window)

    await entry.startWindowsProfile(createApp(), { ok: true, mode: 'normal' }, { loadMain })

    expect(fs.existsSync(fixture.paths.resultPath)).toBe(true)
    expect(fs.existsSync(fixture.paths.acknowledgmentPath)).toBe(false)
    expect(fs.existsSync(fixture.paths.activePath)).toBe(true)
    expect(entry.getWindowsRestoreOutcome()).toBeNull()
  })

  it.each(['result', 'active'] as const)(
    'does not ACK or retire when the %s record changes while the failure notice is open', async changedRecord => {
      const fixture = makeRestoreFixture(`original-preserved-notice-${changedRecord}-changed`, false)
      fs.writeFileSync(fixture.paths.requestPath, 'owned request metadata fixture', 'utf8')
      const showFailureNotice = vi.fn(() => {
        const filePath = changedRecord === 'result' ? fixture.paths.resultPath : fixture.paths.activePath
        const record = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>
        if (changedRecord === 'result') record.pid = 446
        else record.requestId = '00000000-0000-4000-8000-000000000099'
        fs.writeFileSync(filePath, JSON.stringify(record), 'utf8')
        return true
      })
      const ownersFactory = vi.fn(() => ({ execute: vi.fn(async () => originalPreservedExecution()) }))
      const entry = createWindowsRestoreEntry({
        ...createDependencies(fixture.profile.context, { createWindowsOwners: ownersFactory }),
        showFailureNotice,
      })
      const window = createWindow()

      await entry.startWindowsProfile(createApp(), { ok: true, mode: 'normal' }, {
        loadMain: () => markRestoreMainReady(entry, fixture, window),
      })

      expect(showFailureNotice).toHaveBeenCalledTimes(1)
      expect(fs.existsSync(fixture.paths.acknowledgmentPath)).toBe(false)
      expect(fs.existsSync(fixture.paths.activePath)).toBe(true)
      expect(fs.existsSync(path.join(fixture.paths.restoreRoot, `active-retired-${fixture.requestId}.json`))).toBe(false)
      expect(entry.getWindowsRestoreOutcome()).toBeNull()
    },
  )

  it('finishes an admitted failure on the current target without rereading the old snapshot seal or reexecuting owners', async () => {
    const fixture = makeRestoreFixture('original-preserved-admission-retry', false)
    writeAdmissionFixture(fixture, 'original-preserved', null)
    fs.writeFileSync(fixture.paths.sealPath, 'stale snapshot seal from the prior boot', 'utf8')
    fs.writeFileSync(fixture.profile.databasePath, 'legal Main data written after admission', 'utf8')
    const sealBytes = fs.readFileSync(fixture.paths.sealPath)
    const ownersFactory = vi.fn(() => ({ execute: vi.fn(async () => originalPreservedExecution()) }))
    const claimRequest = vi.fn(() => ({ ok: false, code: 'SHOULD_NOT_CLAIM' }))
    const showFailureNotice = vi.fn(() => true)
    const dependencies = {
      ...createDependencies(fixture.profile.context, { createWindowsOwners: ownersFactory }),
      claimDatabaseRestoreRequestFile: claimRequest,
      showFailureNotice,
    }
    const entry = createWindowsRestoreEntry(dependencies)
    const window = createWindow()
    const loadMain = () => markRestoreMainReady(entry, fixture, window)

    await entry.startWindowsProfile(createApp(), { ok: true, mode: 'normal' }, { loadMain })

    expect(fs.readFileSync(fixture.profile.databasePath, 'utf8')).toBe('legal Main data written after admission')
    expect(fs.readFileSync(fixture.paths.sealPath).equals(sealBytes)).toBe(true)
    expect(ownersFactory).not.toHaveBeenCalled()
    expect(claimRequest).not.toHaveBeenCalled()
    expect(fs.existsSync(fixture.paths.resultPath)).toBe(true)
    expect(fs.existsSync(fixture.paths.acknowledgmentPath)).toBe(true)
    expect(fs.existsSync(fixture.paths.activePath)).toBe(false)
  })

  it('preserves an existing legal failure result when its notice is not confirmed', async () => {
    const fixture = makeRestoreFixture('original-preserved-result-retry', false)
    writeAdmissionFixture(fixture, 'original-preserved', null)
    writeResultFixture(fixture, 'original-preserved', null)
    const resultBytes = fs.readFileSync(fixture.paths.resultPath)
    const writes: string[] = []
    const ownersFactory = vi.fn(() => ({ execute: vi.fn(async () => originalPreservedExecution()) }))
    const showFailureNotice = vi.fn(() => false)
    const dependencies = {
      ...createDependencies(fixture.profile.context, { createWindowsOwners: ownersFactory }),
      createDatabaseRestoreWindowsFiles: ({ rootDirectory }: { rootDirectory: string }) => {
        const owner = createFakeWindowsFiles(rootDirectory)
        const write = owner.writeExclusiveFlushed
        owner.writeExclusiveFlushed = (filePath, bytes) => {
          writes.push(path.basename(filePath))
          return write(filePath, bytes)
        }
        return owner
      },
      showFailureNotice,
    }
    const entry = createWindowsRestoreEntry(dependencies)
    const window = createWindow()

    await entry.startWindowsProfile(createApp(), { ok: true, mode: 'normal' }, {
      loadMain: () => markRestoreMainReady(entry, fixture, window),
    })

    expect(fs.readFileSync(fixture.paths.resultPath).equals(resultBytes)).toBe(true)
    expect(writes).not.toContain('result.json')
    expect(writes).not.toContain('result-notified.json')
    expect(fs.existsSync(fixture.paths.acknowledgmentPath)).toBe(false)
    expect(fs.existsSync(fixture.paths.activePath)).toBe(true)
    expect(ownersFactory).not.toHaveBeenCalled()
  })

  it('does not retry a preexisting failure ACK retirement in the same boot, then retires it on the next boot', async () => {
    const fixture = makeRestoreFixture('original-preserved-ack-restart', false)
    writeAdmissionFixture(fixture, 'original-preserved', null)
    writeResultFixture(fixture, 'original-preserved', null)
    writeAcknowledgmentFixture(fixture, 'original-preserved', null)
    fs.writeFileSync(fixture.paths.sealPath, 'snapshot is no longer needed after admission', 'utf8')
    const resultBytes = fs.readFileSync(fixture.paths.resultPath)
    const ackBytes = fs.readFileSync(fixture.paths.acknowledgmentPath)
    const ownersFactory = vi.fn(() => ({ execute: vi.fn(async () => originalPreservedExecution()) }))
    const claimRequest = vi.fn(() => ({ ok: false, code: 'SHOULD_NOT_CLAIM' }))
    const showFailureNotice = vi.fn(() => true)
    const retirementAttempts: string[] = []
    const createFiles = ({ rootDirectory }: { rootDirectory: string }): FakeWindowsFiles => {
      const owner = createFakeWindowsFiles(rootDirectory)
      const move = owner.movePreservingNoReplace
      owner.movePreservingNoReplace = (identity, destination) => {
        retirementAttempts.push('attempt')
        if (retirementAttempts.length === 1) return { ok: false, code: 'RETIREMENT_BLOCKED' }
        return move(identity, destination)
      }
      return owner
    }
    const entry = createWindowsRestoreEntry({
      ...createDependencies(fixture.profile.context, { createWindowsOwners: ownersFactory }),
      createDatabaseRestoreWindowsFiles: createFiles,
      claimDatabaseRestoreRequestFile: claimRequest,
      showFailureNotice,
    })
    const firstWindow = createWindow()
    const firstLoadMain = vi.fn(() => markRestoreMainReady(entry, fixture, firstWindow))

    await entry.startWindowsProfile(createApp(), { ok: true, mode: 'normal' }, { loadMain: firstLoadMain })

    expect(firstLoadMain).toHaveBeenCalledTimes(1)
    expect(retirementAttempts).toHaveLength(1)
    expect(ownersFactory).not.toHaveBeenCalled()
    expect(claimRequest).not.toHaveBeenCalled()
    expect(showFailureNotice).not.toHaveBeenCalled()
    expect(fs.existsSync(fixture.paths.activePath)).toBe(true)
    expect(fs.existsSync(path.join(fixture.paths.restoreRoot, `active-retired-${fixture.requestId}.json`))).toBe(false)
    expect(fs.readFileSync(fixture.paths.resultPath).equals(resultBytes)).toBe(true)
    expect(fs.readFileSync(fixture.paths.acknowledgmentPath).equals(ackBytes)).toBe(true)

    fs.writeFileSync(fixture.profile.databasePath, 'legal Main data after admission', 'utf8')
    fs.writeFileSync(fixture.paths.sealPath, 'stale snapshot seal after admission', 'utf8')
    const nextEntry = createWindowsRestoreEntry({
      ...createDependencies(fixture.profile.context, { createWindowsOwners: ownersFactory }),
      createDatabaseRestoreWindowsFiles: createFiles,
      claimDatabaseRestoreRequestFile: claimRequest,
      showFailureNotice,
    })
    const nextWindow = createWindow()
    const nextLoadMain = vi.fn(() => markRestoreMainReady(nextEntry, fixture, nextWindow))

    await nextEntry.startWindowsProfile(createApp(), { ok: true, mode: 'normal' }, { loadMain: nextLoadMain })

    expect(nextLoadMain).toHaveBeenCalledTimes(1)
    expect(retirementAttempts).toHaveLength(2)
    expect(ownersFactory).not.toHaveBeenCalled()
    expect(claimRequest).not.toHaveBeenCalled()
    expect(showFailureNotice).not.toHaveBeenCalled()
    expect(fs.existsSync(fixture.paths.activePath)).toBe(false)
    expect(fs.existsSync(path.join(fixture.paths.restoreRoot, `active-retired-${fixture.requestId}.json`))).toBe(true)
    expect(fs.readFileSync(fixture.paths.resultPath).equals(resultBytes)).toBe(true)
    expect(fs.readFileSync(fixture.paths.acknowledgmentPath).equals(ackBytes)).toBe(true)
    expect(fs.readFileSync(fixture.profile.databasePath, 'utf8')).toBe('legal Main data after admission')

    const nextManifest = manifest('2026-10-26T04:05:06.000Z')
    const candidate = makeSnapshot('original-preserved-ack-reoffer', 'next database bytes', nextManifest)
    const requests = nextEntry.createWindowsRestoreRequests({
      getMainWindow: () => nextWindow,
      requestExit: vi.fn(() => ({ ok: true })),
      relaunch: vi.fn(),
      argv: ['app.exe'],
    })
    expect(requests.offer(nextWindow.webContents, candidate, nextManifest).state).toBe('ready')
  })

  it.each([
    { label: 'exclusive ACK write fails before creating a file', fault: 'write' as const, durableAck: false },
    { label: 'flush acknowledgement fails after a valid file was created', fault: 'flush' as const, durableAck: true },
    { label: 'ACK readback fails after a valid file was created', fault: 'readback' as const, durableAck: true },
  ])('resumes failure ACK handling from durable records after $label', async ({ fault, durableAck }) => {
    const fixture = makeRestoreFixture(`original-preserved-ack-${fault}-retry`, false)
    fs.writeFileSync(fixture.paths.requestPath, 'owned request metadata fixture', 'utf8')
    const showFailureNotice = vi.fn(() => true)
    const ownersFactory = vi.fn(() => ({ execute: vi.fn(async () => originalPreservedExecution()) }))
    let ackIdentity: object | null = null
    let ackWriteAttempts = 0
    const createFaultingFiles = ({ rootDirectory }: { rootDirectory: string }): FakeWindowsFiles => {
      const owner = createFakeWindowsFiles(rootDirectory)
      const write = owner.writeExclusiveFlushed
      const read = owner.readSmallFile
      owner.writeExclusiveFlushed = (filePath, bytes) => {
        if (path.basename(filePath) !== 'result-notified.json') return write(filePath, bytes)
        ackWriteAttempts += 1
        if (fault === 'write') return { ok: false, code: 'ACK_WRITE_FAILED' }
        const written = write(filePath, bytes)
        if (!written.ok || !written.identity) return written
        if (fault === 'flush') return { ...written, fileFlushed: false }
        ackIdentity = written.identity
        return written
      }
      if (fault === 'readback') {
        owner.readSmallFile = identity => identity === ackIdentity
          ? { ok: false, code: 'ACK_READBACK_FAILED' }
          : read(identity)
      }
      return owner
    }
    const entry = createWindowsRestoreEntry({
      ...createDependencies(fixture.profile.context, { createWindowsOwners: ownersFactory }),
      createDatabaseRestoreWindowsFiles: createFaultingFiles,
      showFailureNotice,
    })
    const window = createWindow()

    await entry.startWindowsProfile(createApp(), { ok: true, mode: 'normal' }, {
      loadMain: () => markRestoreMainReady(entry, fixture, window),
    })

    expect(ackWriteAttempts).toBe(1)
    expect(showFailureNotice).toHaveBeenCalledTimes(1)
    expect(fs.existsSync(fixture.paths.activePath)).toBe(true)
    expect(fs.existsSync(fixture.paths.acknowledgmentPath)).toBe(durableAck)
    const resultBytes = fs.readFileSync(fixture.paths.resultPath)
    const firstAckBytes = durableAck ? fs.readFileSync(fixture.paths.acknowledgmentPath) : null

    const nextEntry = createWindowsRestoreEntry({
      ...createDependencies(fixture.profile.context, { createWindowsOwners: ownersFactory }),
      showFailureNotice,
    })
    const nextWindow = createWindow()
    await nextEntry.startWindowsProfile(createApp(), { ok: true, mode: 'normal' }, {
      loadMain: () => markRestoreMainReady(nextEntry, fixture, nextWindow),
    })

    expect(showFailureNotice).toHaveBeenCalledTimes(durableAck ? 1 : 2)
    expect(ownersFactory).toHaveBeenCalledTimes(1)
    expect(fs.existsSync(fixture.paths.activePath)).toBe(false)
    expect(fs.existsSync(path.join(fixture.paths.restoreRoot, `active-retired-${fixture.requestId}.json`))).toBe(true)
    expect(fs.readFileSync(fixture.paths.resultPath).equals(resultBytes)).toBe(true)
    expect(fs.existsSync(fixture.paths.acknowledgmentPath)).toBe(true)
    if (firstAckBytes) expect(fs.readFileSync(fixture.paths.acknowledgmentPath).equals(firstAckBytes)).toBe(true)
  })

  it.each(['navigation', 'destroyed', 'render-process-gone'] as const)(
    'invalidates a pending retry request after normal-profile %s', async lifecycleEvent => {
      const fixture = makeRestoreFixture(`original-preserved-request-${lifecycleEvent}`, false)
      fs.writeFileSync(fixture.paths.requestPath, 'owned request metadata fixture', 'utf8')
      const nextManifest = manifest('2026-10-26T05:06:07.000Z')
      const candidate = makeSnapshot(`original-preserved-request-source-${lifecycleEvent}`, 'next database bytes', nextManifest)
      let releaseBackup!: () => void
      let signalBackupStarted!: () => void
      const backupGate = new Promise<void>(resolve => { releaseBackup = resolve })
      const backupStarted = new Promise<void>(resolve => { signalBackupStarted = resolve })
      const requestExit = vi.fn(() => ({ ok: true }))
      const publishRequest = vi.fn(({ record }: { record: Record<string, unknown> }) => ({
        ok: true,
        requestId: record.requestId as string,
        receipt: {},
        fileFlushed: true,
      }))
      const ownersFactory = vi.fn(() => ({ execute: vi.fn(async () => originalPreservedExecution()) }))
      const dependencies = createDependencies(fixture.profile.context, {
        createWindowsOwners: ownersFactory,
        publishRequest,
        createSnapshotBackup: async ({ database, targetDirectory }) => {
          signalBackupStarted()
          await backupGate
          if (!database.open) return { ok: false, code: 'SOURCE_UNAVAILABLE' }
          fs.mkdirSync(targetDirectory)
          fs.writeFileSync(path.join(targetDirectory, 'database.db'), 'staged database bytes', 'utf8')
          fs.writeFileSync(path.join(targetDirectory, 'manifest.json'), JSON.stringify(nextManifest), 'utf8')
          return { ok: true, backupDirectory: targetDirectory, manifest: nextManifest }
        },
      })
      const entry = createWindowsRestoreEntry({ ...dependencies, showFailureNotice: vi.fn(() => true) })
      const window = createWindow()
      await entry.startWindowsProfile(createApp(), { ok: true, mode: 'normal' }, {
        loadMain: () => markRestoreMainReady(entry, fixture, window),
      })
      const resultBytes = fs.readFileSync(fixture.paths.resultPath)
      const ackBytes = fs.readFileSync(fixture.paths.acknowledgmentPath)
      const requests = entry.createWindowsRestoreRequests({
        getMainWindow: () => window,
        requestExit,
        relaunch: vi.fn(),
        argv: ['app.exe'],
      })
      const offered = requests.offer(window.webContents, candidate, nextManifest)
      expect(offered.state).toBe('ready')

      const pendingRequest = requests.request(window.webContents, offered.candidateId!)
      await backupStarted
      if (lifecycleEvent === 'navigation') {
        window.webContents.emit('did-start-navigation', {}, 'app://retry', false, true)
      } else {
        window.webContents.isDestroyed = () => true
        window.webContents.emit(lifecycleEvent)
      }
      releaseBackup()

      await expect(pendingRequest).resolves.toEqual({ ok: false, code: 'RESTORE_SELECTION_EXPIRED' })
      expect(publishRequest).not.toHaveBeenCalled()
      expect(requestExit).not.toHaveBeenCalled()
      expect(fs.existsSync(fixture.paths.activePath)).toBe(false)
      expect(fs.readFileSync(fixture.paths.resultPath).equals(resultBytes)).toBe(true)
      expect(fs.readFileSync(fixture.paths.acknowledgmentPath).equals(ackBytes)).toBe(true)
    },
  )

  it.each([
    {
      label: 'positive ACK kind with null outcome',
      phase: 'original-preserved' as const,
      outcome: null,
      overrides: { kind: 'grm-windows-restore-result-notified' },
    },
    {
      label: 'failure ACK kind with a positive result',
      phase: 'committed' as const,
      outcome: 'restored' as const,
      overrides: { kind: 'grm-windows-restore-failure-notified' },
    },
    {
      label: 'wrong initiating request id',
      phase: 'original-preserved' as const,
      outcome: null,
      overrides: { initiatingRequestId: '00000000-0000-4000-8000-000000000099' },
    },
    {
      label: 'legacy Linux ACK kind',
      phase: 'original-preserved' as const,
      outcome: null,
      overrides: { kind: 'grm-linux-restore-result-notified' },
    },
    {
      label: 'unknown ACK field',
      phase: 'original-preserved' as const,
      outcome: null,
      overrides: { extra: true },
    },
  ])('rejects a mismatched or unknown ACK without changing the records ($label)', async ({ phase, outcome, overrides }) => {
    const fixture = makeRestoreFixture(`failure-ack-isolation-${phase}-${String(outcome)}-${Object.keys(overrides)[0]}`, false)
    writeAdmissionFixture(fixture, phase, outcome)
    writeResultFixture(fixture, phase, outcome)
    writeAcknowledgmentFixture(fixture, phase, outcome, overrides)
    const resultBytes = fs.readFileSync(fixture.paths.resultPath)
    const ackBytes = fs.readFileSync(fixture.paths.acknowledgmentPath)
    const showFailureNotice = vi.fn(() => true)
    const entry = createWindowsRestoreEntry({
      ...createDependencies(fixture.profile.context),
      showFailureNotice,
    })
    const window = createWindow()

    await entry.startWindowsProfile(createApp(), { ok: true, mode: 'normal' }, {
      loadMain: () => markRestoreMainReady(entry, fixture, window),
    })

    expect(entry.getWindowsRestoreOutcome()).toBeNull()
    expect(window.webContents.send).not.toHaveBeenCalledWith('database-restore-outcome-ready')
    expect(showFailureNotice).toHaveBeenCalledWith('RESTORE_OUTCOME_UNAVAILABLE')
    expect(fs.existsSync(fixture.paths.activePath)).toBe(true)
    expect(fs.readFileSync(fixture.paths.resultPath).equals(resultBytes)).toBe(true)
    expect(fs.readFileSync(fixture.paths.acknowledgmentPath).equals(ackBytes)).toBe(true)
  })
})
