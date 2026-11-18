// @vitest-environment node
import Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type MigrationResult = { ok: boolean; code?: string }
type SnapshotResult = { ok: boolean; code?: string }
type MutationMode =
  | 'none'
  | 'replace-target-after-prepare'
  | 'replace-candidate-after-prepare'
  | 'replace-target-after-copy'
  | 'corrupt-candidate-after-move'
  | 'fail-observe-after-installed-candidate'
  | 'fail-observe-after-candidate-installed-checkpoint'
  | 'inject-unknown-target-after-move'
  | 'precreate-journal-after-prepare'
  | 'lease-denied'
  | 'restart-unconfirmed'

type ReadCounts = {
  targetFsOpens: number
  targetDatabaseOpens: number
  candidateFsOpens: number
  candidateDatabaseOpens: number
}

type FileReadCounts = {
  fsOpens: number
  databaseOpens: number
}

type CandidateInstalledCheckpoint = {
  phase: string
  revision: number
}

type CandidateInstalledRevalidationCounts = {
  target: FileReadCounts
  candidate: FileReadCounts
  rollback: FileReadCounts
  targetSidecarProbes: number
}

type ReadTracker = {
  Database: any
  count: (targetPath: string, candidatePath: string) => ReadCounts
  countPath: (filePath: string) => FileReadCounts
  sidecarProbeCount: (filePath: string) => number
}

type FixtureCallbacks = {
  acquireOffline: any
  verifyOfflineLease: any
  restartAndVerify: any
  lease: object
  triggered: () => boolean
  readCountsAtMutation: () => ReadCounts | null
  candidateInstalledFailureCheckpoint: () => CandidateInstalledCheckpoint | null
  candidateInstalledFailureCount: () => number
  confirmedLeaseChecksAfterCandidateInstalledFailure: () => number
  readCountsAtCandidateInstalledFailure: () => CandidateInstalledRevalidationCounts | null
}

type Fixture = {
  currentSeed: string
  selectedSeed: string
  backupDirectory: string
}

const requireFromTest = createRequire(import.meta.url)
const fs = requireFromTest('node:fs') as typeof import('node:fs')
const { runMigrations } = requireFromTest('../../../electron/database/migrations/migration-runner') as {
  runMigrations: (database: Database.Database, options: { backupDir: string }) => Promise<MigrationResult>
}
const { createDatabaseSnapshotBackup } = requireFromTest('../../../electron/services/database-snapshot-backup') as {
  createDatabaseSnapshotBackup: (input: {
    database: Database.Database
    targetDirectory: string
    nowFn: () => Date
  }) => Promise<SnapshotResult>
}
const { readDatabaseRestoreJournalCheckpoint } = requireFromTest(
  '../../../electron/services/database-restore-journal-store',
) as { readDatabaseRestoreJournalCheckpoint: (input: unknown) => any }
const { createDatabaseRestoreWindowsOwners } = requireFromTest(
  '../../../electron/services/database-restore-windows-owners',
) as { createDatabaseRestoreWindowsOwners: (dependencies: unknown) => any }

const fixturePrefix = 'grm-database-restore-windows-owners-20261024-'
const markerName = '.grm-owned-fixture'
const snapshotTime = new Date('2026-10-24T00:00:00.000Z')

let root = ''
let marker = ''
let markerValue = ''

function pathKey(value: string): string {
  return path.win32.normalize(value).toLowerCase()
}

function samePath(left: string, right: string): boolean {
  return pathKey(left) === pathKey(right)
}

function createOwnedRoot(): string {
  const created = fs.mkdtempSync(path.join(tmpdir(), fixturePrefix))
  const absolute = path.resolve(created)
  if (!path.basename(absolute).startsWith(fixturePrefix) ||
      !samePath(path.dirname(absolute), path.resolve(tmpdir()))) {
    throw new Error('Unexpected owned fixture path.')
  }
  root = absolute
  marker = path.join(absolute, markerName)
  markerValue = randomUUID()
  fs.writeFileSync(marker, markerValue, { flag: 'wx' })
  return absolute
}

function assertOwnedRoot(directory: string): void {
  const absolute = path.resolve(directory)
  if (!path.basename(absolute).startsWith(fixturePrefix) ||
      !samePath(path.dirname(absolute), path.resolve(tmpdir()))) {
    throw new Error('Refusing cleanup outside the owned Windows fixture root.')
  }
  const rootStat = fs.lstatSync(absolute)
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || !samePath(fs.realpathSync.native(absolute), absolute)) {
    throw new Error('Owned fixture root is no longer an ordinary directory.')
  }
  const markerStat = fs.lstatSync(marker)
  if (!markerStat.isFile() || markerStat.isSymbolicLink() || fs.readFileSync(marker, 'utf8') !== markerValue) {
    throw new Error('Owned fixture marker does not match.')
  }
}

function expectNodeAbi137(): void {
  expect(process.versions.modules).toBe('137')
}

async function createMigratedDatabase(relativePath: string, label: string): Promise<string> {
  const databasePath = path.join(root, relativePath)
  fs.mkdirSync(path.dirname(databasePath), { recursive: true })
  const backupDir = path.join(root, 'migration-backups', label)
  fs.mkdirSync(backupDir, { recursive: true })
  const database = new Database(databasePath)
  try {
    const migrated = await runMigrations(database, { backupDir })
    if (!migrated.ok) throw new Error('Owned synthetic current-schema migration fixture failed.')
    database.prepare('INSERT INTO settings (id, jsonData) VALUES (?, ?)').run(
      'main', JSON.stringify({ sentinel: label }),
    )
  } finally {
    if (database.open) database.close()
  }
  return databasePath
}

async function createSnapshot(sourcePath: string, backupDirectory: string): Promise<void> {
  const database = new Database(sourcePath, { readonly: true, fileMustExist: true })
  try {
    const result = await createDatabaseSnapshotBackup({
      database,
      targetDirectory: backupDirectory,
      nowFn: () => snapshotTime,
    })
    if (!result.ok) throw new Error('Owned synthetic snapshot fixture failed.')
  } finally {
    if (database.open) database.close()
  }
}

async function createFixture(): Promise<Fixture> {
  expectNodeAbi137()
  const currentSeed = await createMigratedDatabase('seeds/current.db', 'current-baseline')
  const selectedSeed = await createMigratedDatabase('seeds/selected.db', 'selected-candidate')
  const backupDirectory = path.join(root, 'selected-snapshot')
  await createSnapshot(selectedSeed, backupDirectory)
  return { currentSeed, selectedSeed, backupDirectory }
}

function copyDatabase(source: string, target: string): void {
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.copyFileSync(source, target)
}

function readSentinel(databasePath: string): string {
  const database = new Database(databasePath, { readonly: true, fileMustExist: true })
  try {
    const row = database.prepare('SELECT jsonData FROM settings WHERE id = ?').get('main') as { jsonData: string }
    return JSON.parse(row.jsonData).sentinel
  } finally {
    if (database.open) database.close()
  }
}

function createReadTracker(): ReadTracker {
  const fsOpenCounts = new Map<string, number>()
  const databaseOpenPaths: string[] = []
  const sidecarProbeCounts = new Map<string, number>()
  const nativeOpenSync = fs.openSync.bind(fs)
  const nativeLstatSync = fs.lstatSync.bind(fs)
  vi.spyOn(fs, 'openSync').mockImplementation(((filePath: unknown, ...args: unknown[]) => {
    if (typeof filePath === 'string') {
      const key = pathKey(filePath)
      fsOpenCounts.set(key, (fsOpenCounts.get(key) || 0) + 1)
    }
    return nativeOpenSync(filePath as any, ...args as any[])
  }) as any)
  vi.spyOn(fs, 'lstatSync').mockImplementation(((filePath: unknown, ...args: unknown[]) => {
    if (typeof filePath === 'string' && /-(?:wal|shm|journal)$/.test(filePath)) {
      const key = pathKey(filePath)
      sidecarProbeCounts.set(key, (sidecarProbeCounts.get(key) || 0) + 1)
    }
    return nativeLstatSync(filePath as any, ...args as any[])
  }) as any)
  const TrackedDatabase = function (databasePath: string, options?: unknown) {
    databaseOpenPaths.push(pathKey(databasePath))
    return new Database(databasePath, options as any)
  } as any
  return {
    Database: TrackedDatabase,
    count(targetPath: string, candidatePath: string) {
      const targetKey = pathKey(targetPath)
      const candidateKey = pathKey(candidatePath)
      return {
        targetFsOpens: fsOpenCounts.get(targetKey) || 0,
        targetDatabaseOpens: databaseOpenPaths.filter(value => value === targetKey).length,
        candidateFsOpens: fsOpenCounts.get(candidateKey) || 0,
        candidateDatabaseOpens: databaseOpenPaths.filter(value => value === candidateKey).length,
      }
    },
    countPath(filePath: string) {
      const key = pathKey(filePath)
      return {
        fsOpens: fsOpenCounts.get(key) || 0,
        databaseOpens: databaseOpenPaths.filter(value => value === key).length,
      }
    },
    sidecarProbeCount(filePath: string) {
      return ['-wal', '-shm', '-journal'].reduce(
        (total, suffix) => total + (sidecarProbeCounts.get(pathKey(filePath + suffix)) || 0),
        0,
      )
    },
  }
}

function createCallbacks(
  mode: MutationMode,
  stagingDirectory: string,
  targetPath: string,
  replacementDatabase: string,
  readTracker?: ReadTracker,
): FixtureCallbacks {
  const lease = Object.freeze({ id: randomUUID() })
  let changed = false
  let mutationReadCounts: ReadCounts | null = null
  const candidatePath = path.join(stagingDirectory, 'candidate', 'database.db')
  const originalRetainedPath = path.join(stagingDirectory, 'original-retained.db')
  const journalDirectory = path.join(stagingDirectory, 'journal')
  const rollbackPath = path.join(stagingDirectory, 'rollback', 'database.db')
  let candidateTargetObserved = false
  let requestId: string | null = null
  let candidateInstalledFailureCheckpoint: CandidateInstalledCheckpoint | null = null
  let candidateInstalledFailureCount = 0
  let confirmedLeaseChecksAfterCandidateInstalledFailure = 0
  let readCountsAtCandidateInstalledFailure: CandidateInstalledRevalidationCounts | null = null

  function recordReadCounts(): void {
    mutationReadCounts = readTracker ? readTracker.count(targetPath, candidatePath) : null
  }

  const acquireOffline = vi.fn(async (request: { requestId: string }) => {
    requestId = request.requestId
    return { ok: true, lease }
  })
  const verifyOfflineLease = vi.fn(async (receivedLease: object) => {
    if (receivedLease !== lease) return { ok: false, offline: 'not-confirmed', connections: 'unknown' }
    if (!changed && mode === 'fail-observe-after-candidate-installed-checkpoint' &&
        requestId && fs.existsSync(journalDirectory)) {
      // Read the owned record pair; the phase is established from disk rather than
      // inferred from how many times this injected lease callback has run.
      const checkpoint = readDatabaseRestoreJournalCheckpoint({
        journalDirectory,
        expected: { requestId, phase: 'candidate-installed', revision: 2 },
      })
      if (checkpoint && checkpoint.ok === true &&
          checkpoint.verification === 'database-only-journal-checkpoint-read' &&
          checkpoint.restoreReady === false && checkpoint.journal.phase === 'candidate-installed' &&
          checkpoint.journal.revision === 2) {
        changed = true
        candidateInstalledFailureCount += 1
        candidateInstalledFailureCheckpoint = {
          phase: checkpoint.journal.phase,
          revision: checkpoint.journal.revision,
        }
        if (readTracker) {
          readCountsAtCandidateInstalledFailure = {
            target: readTracker.countPath(targetPath),
            candidate: readTracker.countPath(candidatePath),
            rollback: readTracker.countPath(rollbackPath),
            targetSidecarProbes: readTracker.sidecarProbeCount(targetPath),
          }
        }
        return { ok: true, offline: 'not-confirmed', connections: 'blocked' }
      }
    }
    if (mode === 'fail-observe-after-candidate-installed-checkpoint' && changed) {
      confirmedLeaseChecksAfterCandidateInstalledFailure += 1
    }
    if (!changed && mode === 'replace-target-after-prepare' &&
        fs.existsSync(candidatePath) && !fs.existsSync(originalRetainedPath)) {
      fs.writeFileSync(targetPath, fs.readFileSync(replacementDatabase))
      changed = true
      recordReadCounts()
    } else if (!changed && mode === 'replace-candidate-after-prepare' &&
        fs.existsSync(candidatePath) && !fs.existsSync(originalRetainedPath)) {
      fs.writeFileSync(candidatePath, fs.readFileSync(replacementDatabase))
      changed = true
      recordReadCounts()
    } else if (!changed && mode === 'precreate-journal-after-prepare' &&
        fs.existsSync(candidatePath) && !fs.existsSync(originalRetainedPath)) {
      fs.mkdirSync(journalDirectory)
      changed = true
    } else if (!changed && mode === 'corrupt-candidate-after-move' &&
        fs.existsSync(candidatePath) && fs.existsSync(originalRetainedPath)) {
      fs.writeFileSync(candidatePath, fs.readFileSync(replacementDatabase))
      changed = true
    } else if (mode === 'fail-observe-after-installed-candidate' &&
        fs.existsSync(originalRetainedPath) && fs.existsSync(targetPath)) {
      if (!candidateTargetObserved) {
        candidateTargetObserved = true
      } else if (!changed) {
        changed = true
        return { ok: true, offline: 'not-confirmed', connections: 'blocked' }
      }
    } else if (!changed && mode === 'replace-target-after-copy' &&
        fs.existsSync(originalRetainedPath) && fs.existsSync(targetPath)) {
      fs.writeFileSync(targetPath, fs.readFileSync(replacementDatabase))
      changed = true
      recordReadCounts()
    } else if (!changed && mode === 'inject-unknown-target-after-move' &&
        fs.existsSync(originalRetainedPath) && !fs.existsSync(targetPath)) {
      fs.copyFileSync(replacementDatabase, targetPath)
      changed = true
      recordReadCounts()
    }
    if (mode === 'lease-denied') return { ok: true, offline: 'not-confirmed', connections: 'blocked' }
    return { ok: true, offline: 'confirmed', connections: 'clear' }
  })
  const restartAndVerify = vi.fn(async (input: { requestId: string; phase: string }) => {
    if (mode === 'restart-unconfirmed') {
      return { ok: false, requestId: input.requestId, phase: input.phase }
    }
    return { ok: true, requestId: input.requestId, phase: input.phase }
  })
  return {
    acquireOffline,
    verifyOfflineLease,
    restartAndVerify,
    lease,
    triggered: () => changed,
    readCountsAtMutation: () => mutationReadCounts,
    candidateInstalledFailureCheckpoint: () => candidateInstalledFailureCheckpoint,
    candidateInstalledFailureCount: () => candidateInstalledFailureCount,
    confirmedLeaseChecksAfterCandidateInstalledFailure: () => confirmedLeaseChecksAfterCandidateInstalledFailure,
    readCountsAtCandidateInstalledFailure: () => readCountsAtCandidateInstalledFailure,
  }
}

function createOwner(
  targetDatabasePath: string,
  backupDirectory: string,
  stagingDirectory: string,
  callbacks: FixtureCallbacks,
  readTracker?: ReadTracker,
): any {
  return createDatabaseRestoreWindowsOwners({
    Database: readTracker ? readTracker.Database : Database,
    bindings: {
      rootDirectory: root,
      targetDatabasePath,
      backupDirectory,
      stagingDirectory,
    },
    acquireOffline: callbacks.acquireOffline,
    verifyOfflineLease: callbacks.verifyOfflineLease,
    restartAndVerify: callbacks.restartAndVerify,
  })
}

function createScenario(
  name: string,
  fixture: Fixture,
  mode: MutationMode = 'none',
  replacementDatabase = fixture.currentSeed,
  readTracker?: ReadTracker,
) {
  const targetPath = path.join(root, name, 'current.db')
  const stagingDirectory = path.join(root, name, 'staging')
  copyDatabase(fixture.currentSeed, targetPath)
  const callbacks = createCallbacks(mode, stagingDirectory, targetPath, replacementDatabase, readTracker)
  const owner = createOwner(targetPath, fixture.backupDirectory, stagingDirectory, callbacks, readTracker)
  return { targetPath, stagingDirectory, callbacks, owner }
}

function createMarkerTarget(name: string): { targetPath: string; bytes: Buffer } {
  const targetPath = path.join(root, name, 'current.db')
  const bytes = Buffer.from('owned synthetic marker database bytes\n')
  fs.mkdirSync(path.dirname(targetPath), { recursive: true })
  fs.writeFileSync(targetPath, bytes, { flag: 'wx' })
  return { targetPath, bytes }
}

function createMarkerOwner(name: string, mode: MutationMode) {
  const { targetPath, bytes } = createMarkerTarget(name)
  const stagingDirectory = path.join(root, name, 'staging')
  const callbacks = createCallbacks(mode, stagingDirectory, targetPath, targetPath)
  const owner = createOwner(targetPath, path.join(root, 'missing-snapshot'), stagingDirectory, callbacks)
  return { targetPath, bytes, stagingDirectory, callbacks, owner }
}

describe.runIf(process.platform === 'win32')('Windows restore owners internal integration (unwired)', () => {
  beforeEach(() => {
    root = createOwnedRoot()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (root) {
      assertOwnedRoot(root)
      fs.rmSync(root, { recursive: true, force: false })
    }
  })

  it('runs the normal coordinator chain and rejects invalid or repeated requests', async () => {
    const fixture = await createFixture()
    const tracker = createReadTracker()
    const normal = createScenario('normal', fixture, 'none', fixture.currentSeed, tracker)
    expect(() => createDatabaseRestoreWindowsOwners({
      Database: tracker.Database,
      bindings: {
        rootDirectory: root,
        targetDatabasePath: normal.targetPath,
        backupDirectory: fixture.backupDirectory,
        stagingDirectory: normal.stagingDirectory,
      },
      acquireOffline: normal.callbacks.acquireOffline,
      verifyOfflineLease: normal.callbacks.verifyOfflineLease,
    })).toThrow('RESTORE_WINDOWS_CALLBACKS_REQUIRED')

    expect(await normal.owner.execute('../invalid-request')).toMatchObject({
      ok: false, code: 'INVALID_RESTORE_REQUEST', restoreReady: false,
    })
    expect(normal.callbacks.acquireOffline).not.toHaveBeenCalled()

    const requestId = randomUUID()
    expect(await normal.owner.execute(requestId)).toMatchObject({
      ok: true,
      phase: 'committed',
      restartVerified: true,
      integrationScope: 'internal-windows-database-restore-owners',
      restoreReady: false,
    })
    expect(readSentinel(normal.targetPath)).toBe('selected-candidate')
    expect(readSentinel(path.join(normal.stagingDirectory, 'original-retained.db'))).toBe('current-baseline')
    expect(fs.readdirSync(path.join(normal.stagingDirectory, 'journal'))).toHaveLength(4)
    for (const call of normal.callbacks.verifyOfflineLease.mock.calls) expect(call[0]).toBe(normal.callbacks.lease)
    expect(normal.callbacks.restartAndVerify).toHaveBeenCalledWith(expect.objectContaining({
      requestId,
      phase: 'committed',
      lease: normal.callbacks.lease,
    }))
    expect(await normal.owner.execute(randomUUID())).toMatchObject({
      ok: false, code: 'RESTORE_EXECUTION_ALREADY_USED', restoreReady: false,
    })
  }, 30_000)

  it('does not prepare or change the target when the offline lease is denied', async () => {
    const scenario = createMarkerOwner('lease-denied', 'lease-denied')
    const before = fs.readFileSync(scenario.targetPath)
    expect(await scenario.owner.execute(randomUUID())).toMatchObject({
      ok: false, code: 'OFFLINE_ACQUIRE_FAILED', restoreReady: false,
    })
    expect(fs.readFileSync(scenario.targetPath)).toEqual(before)
    expect(fs.existsSync(scenario.stagingDirectory)).toBe(false)
  }, 30_000)

  it('does not replace the target when preparation cannot validate its bound snapshot', async () => {
    const scenario = createMarkerOwner('prepare-failure', 'none')
    const before = fs.readFileSync(scenario.targetPath)
    expect(await scenario.owner.execute(randomUUID())).toMatchObject({
      ok: false, code: 'RESTORE_PREPARATION_FAILED', restoreReady: false,
    })
    expect(fs.readFileSync(scenario.targetPath)).toEqual(before)
    expect(fs.existsSync(scenario.stagingDirectory)).toBe(false)
  }, 30_000)

  it('stops after a captured target receipt is replaced during preparation', async () => {
    const fixture = await createFixture()
    const tracker = createReadTracker()
    const scenario = createScenario(
      'target-replaced-during-prepare', fixture, 'replace-target-after-prepare', fixture.selectedSeed, tracker,
    )
    expect(await scenario.owner.execute(randomUUID())).toMatchObject({
      ok: false, code: 'RESTORE_PREPARATION_FAILED', restoreReady: false,
    })
    expect(scenario.callbacks.triggered()).toBe(true)
    expect(scenario.callbacks.readCountsAtMutation()).not.toBeNull()
    expect(tracker.count(
      scenario.targetPath,
      path.join(scenario.stagingDirectory, 'candidate', 'database.db'),
    )).toEqual(scenario.callbacks.readCountsAtMutation())
    expect(readSentinel(scenario.targetPath)).toBe('selected-candidate')
    expect(fs.existsSync(path.join(scenario.stagingDirectory, 'original-retained.db'))).toBe(false)
  }, 30_000)

  it('does not inspect a candidate snapshot after its captured receipt is replaced', async () => {
    const fixture = await createFixture()
    const tracker = createReadTracker()
    const scenario = createScenario(
      'candidate-receipt-replaced', fixture, 'replace-candidate-after-prepare', fixture.currentSeed, tracker,
    )
    expect(await scenario.owner.execute(randomUUID())).toMatchObject({
      ok: false, code: 'RESTORE_PRECONDITIONS_FAILED', restoreReady: false,
    })
    expect(scenario.callbacks.triggered()).toBe(true)
    const readsAtMutation = scenario.callbacks.readCountsAtMutation()
    expect(readsAtMutation).not.toBeNull()
    const candidatePath = path.join(scenario.stagingDirectory, 'candidate', 'database.db')
    const currentCounts = tracker.count(
      scenario.targetPath,
      path.join(scenario.stagingDirectory, 'candidate', 'database.db'),
    )
    expect(currentCounts.candidateFsOpens).toBe(readsAtMutation?.candidateFsOpens)
    expect(currentCounts.candidateDatabaseOpens).toBe(readsAtMutation?.candidateDatabaseOpens)
    expect(fs.existsSync(path.join(scenario.stagingDirectory, 'original-retained.db'))).toBe(false)
  }, 30_000)

  it('does not reopen a target whose installed candidate receipt was replaced', async () => {
    const fixture = await createFixture()
    const tracker = createReadTracker()
    const scenario = createScenario(
      'installed-target-replaced', fixture, 'replace-target-after-copy', fixture.currentSeed, tracker,
    )
    expect(await scenario.owner.execute(randomUUID())).toMatchObject({
      ok: false, recoveryRequired: true, restoreReady: false,
    })
    expect(scenario.callbacks.triggered()).toBe(true)
    const readsAtMutation = scenario.callbacks.readCountsAtMutation()
    expect(readsAtMutation).not.toBeNull()
    const currentCounts = tracker.count(
      scenario.targetPath,
      path.join(scenario.stagingDirectory, 'candidate', 'database.db'),
    )
    expect(currentCounts.targetFsOpens).toBe(readsAtMutation?.targetFsOpens)
    expect(currentCounts.targetDatabaseOpens).toBe(readsAtMutation?.targetDatabaseOpens)
    expect(readSentinel(scenario.targetPath)).toBe('current-baseline')
    expect(fs.existsSync(path.join(scenario.stagingDirectory, 'original-retained.db'))).toBe(true)
  }, 30_000)

  it('rolls back a failure before candidate installation while preserving the retained original', async () => {
    const fixture = await createFixture()
    const scenario = createScenario(
      'candidate-source-replaced', fixture, 'corrupt-candidate-after-move', fixture.currentSeed,
    )
    expect(await scenario.owner.execute(randomUUID())).toMatchObject({
      ok: false, code: 'CANDIDATE_INSTALL_FAILED', rolledBack: true, restoreReady: false,
    })
    expect(readSentinel(scenario.targetPath)).toBe('current-baseline')
    expect(readSentinel(path.join(scenario.stagingDirectory, 'original-retained.db'))).toBe('current-baseline')
    expect(scenario.callbacks.triggered()).toBe(true)
  }, 30_000)

  it('retains a verified installed candidate before policy-authorized rollback', async () => {
    const fixture = await createFixture()
    const scenario = createScenario(
      'verified-candidate-rollback', fixture, 'fail-observe-after-installed-candidate', fixture.currentSeed,
    )
    expect(await scenario.owner.execute(randomUUID())).toMatchObject({
      ok: false, rolledBack: true, restoreReady: false,
    })
    expect(readSentinel(scenario.targetPath)).toBe('current-baseline')
    expect(readSentinel(path.join(scenario.stagingDirectory, 'failed-candidate.db'))).toBe('selected-candidate')
    expect(readSentinel(path.join(scenario.stagingDirectory, 'original-retained.db'))).toBe('current-baseline')
  }, 30_000)

  it('revalidates and rolls back after one lease failure at the persisted candidate-installed checkpoint', async () => {
    const fixture = await createFixture()
    const tracker = createReadTracker()
    const scenario = createScenario(
      'candidate-installed-lease-blip', fixture,
      'fail-observe-after-candidate-installed-checkpoint', fixture.currentSeed, tracker,
    )
    const result = await scenario.owner.execute(randomUUID())

    expect(scenario.callbacks.candidateInstalledFailureCheckpoint()).toEqual({
      phase: 'candidate-installed', revision: 2,
    })
    expect(scenario.callbacks.candidateInstalledFailureCount()).toBe(1)
    expect(scenario.callbacks.confirmedLeaseChecksAfterCandidateInstalledFailure()).toBeGreaterThan(0)

    expect(result).toMatchObject({
      ok: false,
      rolledBack: true,
      phase: 'rolled-back',
      restartAttempted: false,
      restoreReady: false,
    })
    expect(result.code).not.toBe('RESTORE_ROLLBACK_FAILED')
    expect(scenario.callbacks.restartAndVerify).not.toHaveBeenCalled()

    const readsAtFailure = scenario.callbacks.readCountsAtCandidateInstalledFailure()
    expect(readsAtFailure).not.toBeNull()
    if (!readsAtFailure) throw new Error('Candidate-installed recovery read baseline was not captured.')
    const countsAfterRecovery = {
      target: tracker.countPath(scenario.targetPath),
      candidate: tracker.countPath(path.join(scenario.stagingDirectory, 'candidate', 'database.db')),
      rollback: tracker.countPath(path.join(scenario.stagingDirectory, 'rollback', 'database.db')),
      targetSidecarProbes: tracker.sidecarProbeCount(scenario.targetPath),
    }
    expect(countsAfterRecovery.target.databaseOpens).toBeGreaterThan(readsAtFailure.target.databaseOpens)
    expect(countsAfterRecovery.candidate.fsOpens).toBeGreaterThan(readsAtFailure.candidate.fsOpens)
    expect(countsAfterRecovery.rollback.fsOpens).toBeGreaterThan(readsAtFailure.rollback.fsOpens)
    expect(countsAfterRecovery.targetSidecarProbes).toBeGreaterThan(readsAtFailure.targetSidecarProbes)

    expect(readSentinel(scenario.targetPath)).toBe('current-baseline')
    expect(readSentinel(path.join(scenario.stagingDirectory, 'failed-candidate.db'))).toBe('selected-candidate')
    expect(readSentinel(path.join(scenario.stagingDirectory, 'candidate', 'database.db'))).toBe('selected-candidate')
    expect(readSentinel(path.join(scenario.stagingDirectory, 'original-retained.db'))).toBe('current-baseline')
    expect(readSentinel(path.join(fixture.backupDirectory, 'database.db'))).toBe('selected-candidate')
  }, 30_000)

  it('keeps checkpoint-conflict evidence without moving the target', async () => {
    const fixture = await createFixture()
    const scenario = createScenario(
      'checkpoint-conflict', fixture, 'precreate-journal-after-prepare', fixture.currentSeed,
    )
    expect(await scenario.owner.execute(randomUUID())).toMatchObject({
      ok: false, code: 'RESTORE_CHECKPOINT_UNCERTAIN', recoveryRequired: true, restoreReady: false,
    })
    expect(scenario.callbacks.triggered()).toBe(true)
    expect(readSentinel(scenario.targetPath)).toBe('current-baseline')
    expect(fs.existsSync(path.join(scenario.stagingDirectory, 'journal'))).toBe(true)
    expect(fs.existsSync(path.join(scenario.stagingDirectory, 'original-retained.db'))).toBe(false)
  }, 30_000)

  it('does not open an unknown target after original move and preserves all evidence', async () => {
    const fixture = await createFixture()
    const tracker = createReadTracker()
    const scenario = createScenario(
      'unknown-target', fixture, 'inject-unknown-target-after-move', fixture.selectedSeed, tracker,
    )
    expect(await scenario.owner.execute(randomUUID())).toMatchObject({
      ok: false, recoveryRequired: true, restoreReady: false,
    })
    expect(scenario.callbacks.triggered()).toBe(true)
    const readsAtMutation = scenario.callbacks.readCountsAtMutation()
    expect(readsAtMutation).not.toBeNull()
    const currentCounts = tracker.count(
      scenario.targetPath,
      path.join(scenario.stagingDirectory, 'candidate', 'database.db'),
    )
    expect(currentCounts.targetFsOpens).toBe(readsAtMutation?.targetFsOpens)
    expect(currentCounts.targetDatabaseOpens).toBe(readsAtMutation?.targetDatabaseOpens)
    expect(readSentinel(scenario.targetPath)).toBe('selected-candidate')
    expect(fs.existsSync(path.join(scenario.stagingDirectory, 'original-retained.db'))).toBe(true)
  }, 30_000)

  it('does not roll back after restart confirmation is missing', async () => {
    const fixture = await createFixture()
    const scenario = createScenario('restart-unconfirmed', fixture, 'restart-unconfirmed')
    expect(await scenario.owner.execute(randomUUID())).toMatchObject({
      ok: false,
      code: 'RESTORE_RESTART_UNVERIFIED',
      committed: true,
      restartAttempted: true,
      restoreReady: false,
    })
    expect(readSentinel(scenario.targetPath)).toBe('selected-candidate')
    expect(readSentinel(path.join(scenario.stagingDirectory, 'original-retained.db'))).toBe('current-baseline')
  }, 30_000)
})
