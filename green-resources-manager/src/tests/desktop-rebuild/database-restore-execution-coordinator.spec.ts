// @vitest-environment node
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, writeFileSync, renameSync, copyFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
const require = createRequire(import.meta.url)
const { createDatabaseRestoreExecutionCoordinator } = require('../../../electron/services/database-restore-execution-coordinator')
const Database = require('better-sqlite3')
const requestId = '123e4567-e89b-42d3-a456-426614174000'
const directories: string[] = []
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }) })

function fixture() {
  let target = 'original-verified'
  const trace: string[] = []
  const checkpoints: any[] = []
  const lease = Object.freeze({ synthetic: true })
  const facts = { rollback: 'verified', offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched' }
  const owners = {
    acquireOffline: vi.fn(async () => { trace.push('close'); return { ok: true, lease } }),
    prepare: vi.fn(async () => { trace.push('prepare'); return { ok: true, schemaVersion: 1, verification: 'database-only-preparation', restoreReady: false } }),
    observe: vi.fn(async () => ({ target, ...facts })),
    moveOriginal: vi.fn(async () => { trace.push('move'); target = 'absent' }),
    installCandidate: vi.fn(async () => { trace.push('install'); target = 'candidate-verified' }),
    verifyInstalled: vi.fn(async () => { trace.push('verify'); return { ok: true } }),
    restoreOriginal: vi.fn(async () => { trace.push('rollback'); target = 'rollback-verified' }),
    writeCheckpoint: vi.fn(async ({ journal }: any) => {
      trace.push(journal.phase); checkpoints.push({ ...journal })
      return { ok: true, journal: { ...journal }, verification: 'database-only-journal-checkpoint-written', restoreReady: false }
    }),
    restartAndVerify: vi.fn(async () => { trace.push('restart'); return { ok: true, requestId, phase: 'committed' } }),
  }
  return { owners, trace, facts, checkpoints, setTarget: (value: string) => { target = value }, execute: () => createDatabaseRestoreExecutionCoordinator(owners).execute(requestId) }
}

describe('internal database restore execution coordinator', () => {
  it('closes and prepares before replacement, journals each phase and verifies before restart', async () => {
    const f = fixture()
    expect(await f.execute()).toEqual({ ok: true, phase: 'committed', revision: 3, restartVerified: true })
    expect(f.trace).toEqual(['close', 'prepare', 'prepared', 'move', 'original-moved', 'install', 'verify', 'candidate-installed', 'committed', 'restart'])
    expect(f.checkpoints.map(value => value.revision)).toEqual([0, 1, 2, 3])
    expect(f.owners.restoreOriginal).not.toHaveBeenCalled()
  })
  it('rejects malformed request identifiers before calling any owner', async () => {
    const f = fixture()
    expect(await createDatabaseRestoreExecutionCoordinator(f.owners).execute('../database.db')).toEqual({ ok: false, code: 'INVALID_RESTORE_REQUEST' })
    expect(f.trace).toEqual([])
  })
  it('rejects missing owners and accessor dependency injection without invoking getters', () => {
    expect(() => createDatabaseRestoreExecutionCoordinator({})).toThrow('RESTORE_EXECUTION_OWNERS_REQUIRED')
    const f = fixture()
    const getter = vi.fn()
    Object.defineProperty(f.owners, 'prepare', { enumerable: true, get: getter })
    expect(() => createDatabaseRestoreExecutionCoordinator(f.owners)).toThrow()
    expect(getter).not.toHaveBeenCalled()
  })
  it('rejects concurrent and repeated execution with the same bound owners', async () => {
    const f = fixture()
    const coordinator = createDatabaseRestoreExecutionCoordinator(f.owners)
    const first = coordinator.execute(requestId)
    expect(await coordinator.execute(requestId)).toMatchObject({ code: 'RESTORE_EXECUTION_ALREADY_USED' })
    expect(await first).toMatchObject({ ok: true })
    expect(await coordinator.execute(requestId)).toMatchObject({ code: 'RESTORE_EXECUTION_ALREADY_USED' })
    expect(f.owners.moveOriginal).toHaveBeenCalledTimes(1)
  })
  it.each(['acquireOffline', 'prepare'] as const)('stops on %s failure without mutation', async method => {
    const f = fixture()
    f.owners[method].mockRejectedValueOnce(new Error('injected'))
    expect(await f.execute()).toMatchObject({ ok: false, recoveryRequired: false, restartAttempted: false })
    expect(f.owners.moveOriginal).not.toHaveBeenCalled()
    expect(f.owners.restartAndVerify).not.toHaveBeenCalled()
  })
  it.each(['offline', 'connections', 'sidecars', 'schema', 'rollback'] as const)('requires observed %s gate', async gate => {
    const f = fixture()
    f.facts[gate] = 'unknown'
    expect(await f.execute()).toMatchObject({ code: 'RESTORE_PRECONDITIONS_FAILED' })
    expect(f.owners.writeCheckpoint).not.toHaveBeenCalled()
    expect(f.owners.moveOriginal).not.toHaveBeenCalled()
  })
  it('rechecks facts after the prepared journal write', async () => {
    const f = fixture()
    const write = f.owners.writeCheckpoint.getMockImplementation()!
    f.owners.writeCheckpoint.mockImplementation(async context => { const result = await write(context); f.facts.connections = 'blocked'; return result })
    expect(await f.execute()).toMatchObject({ code: 'RESTORE_PRECONDITIONS_FAILED' })
    expect(f.owners.moveOriginal).not.toHaveBeenCalled()
  })
  it('does not invoke accessor observations or use guessed truthy facts', async () => {
    const f = fixture()
    const getter = vi.fn(() => 'original-verified')
    f.owners.observe.mockResolvedValueOnce(Object.defineProperty({ ...f.facts }, 'target', { get: getter, enumerable: true }) as any)
    expect(await f.execute()).toMatchObject({ code: 'RESTORE_PRECONDITIONS_FAILED' })
    expect(getter).not.toHaveBeenCalled()
    expect(f.owners.moveOriginal).not.toHaveBeenCalled()
  })
  it.each(['prepared', 'original-moved', 'candidate-installed', 'committed'])('stops without guessing after an uncertain %s checkpoint', async phase => {
    const f = fixture()
    const write = f.owners.writeCheckpoint.getMockImplementation()!
    f.owners.writeCheckpoint.mockImplementation(async context => {
      const receipt = await write(context)
      if (context.journal.phase === phase) throw new Error('write may have persisted')
      return receipt
    })
    expect(await f.execute()).toMatchObject({ code: 'RESTORE_CHECKPOINT_UNCERTAIN', recoveryRequired: true, restartAttempted: false })
    expect(f.owners.restoreOriginal).not.toHaveBeenCalled()
    expect(f.owners.restartAndVerify).not.toHaveBeenCalled()
  })
  it('rejects a checkpoint acknowledgement for a different request', async () => {
    const f = fixture()
    const write = f.owners.writeCheckpoint.getMockImplementation()!
    f.owners.writeCheckpoint.mockImplementation(async context => { const receipt = await write(context); receipt.journal.requestId = 'fedcba98-7654-4321-b987-6543210bcdde'; return receipt })
    expect(await f.execute()).toMatchObject({ code: 'RESTORE_CHECKPOINT_UNCERTAIN', recoveryRequired: true })
    expect(f.owners.moveOriginal).not.toHaveBeenCalled()
  })
  it('rolls back a move that succeeded before its operation threw', async () => {
    const f = fixture()
    f.owners.moveOriginal.mockImplementationOnce(async () => { f.setTarget('absent'); throw new Error('after rename') })
    expect(await f.execute()).toMatchObject({ ok: false, code: 'ORIGINAL_MOVE_FAILED', rolledBack: true, phase: 'rolled-back', revision: 1 })
    expect(f.owners.restartAndVerify).not.toHaveBeenCalled()
  })
  it('keeps the original when move failed without changing it', async () => {
    const f = fixture()
    f.owners.moveOriginal.mockRejectedValueOnce(new Error('before rename'))
    expect(await f.execute()).toMatchObject({ code: 'ORIGINAL_MOVE_FAILED', recoveryRequired: false })
    expect(f.owners.restoreOriginal).not.toHaveBeenCalled()
  })
  it.each([false, true])('rolls back an installation failure (candidate installed = %s)', async installed => {
    const f = fixture()
    f.owners.installCandidate.mockImplementationOnce(async () => { if (installed) f.setTarget('candidate-verified'); throw new Error('injected') })
    expect(await f.execute()).toMatchObject({ code: 'CANDIDATE_INSTALL_FAILED', rolledBack: true, phase: 'rolled-back', revision: 2 })
  })
  it('rolls back a failed reopen verification with a verified candidate and rollback', async () => {
    const f = fixture()
    f.owners.verifyInstalled.mockRejectedValueOnce(new Error('reopen failed'))
    expect(await f.execute()).toMatchObject({ code: 'CANDIDATE_VERIFICATION_FAILED', rolledBack: true })
    expect(f.owners.restartAndVerify).not.toHaveBeenCalled()
  })
  it('preserves files and requires recovery for ambiguous target identity', async () => {
    const f = fixture()
    f.owners.installCandidate.mockImplementationOnce(async () => { f.setTarget('unverified'); throw new Error('partial candidate') })
    expect(await f.execute()).toMatchObject({ recoveryRequired: true })
    expect(f.owners.restoreOriginal).not.toHaveBeenCalled()
  })
  it('never rolls back with live connections after a failed operation', async () => {
    const f = fixture()
    f.owners.installCandidate.mockImplementationOnce(async () => { f.facts.connections = 'blocked'; throw new Error('another writer') })
    expect(await f.execute()).toMatchObject({ recoveryRequired: true })
    expect(f.owners.restoreOriginal).not.toHaveBeenCalled()
  })
  it('reports rollback failure without restarting', async () => {
    const f = fixture()
    f.owners.installCandidate.mockRejectedValueOnce(new Error('install'))
    f.owners.restoreOriginal.mockRejectedValueOnce(new Error('rollback'))
    expect(await f.execute()).toMatchObject({ code: 'RESTORE_ROLLBACK_FAILED', recoveryRequired: true })
    expect(f.owners.restartAndVerify).not.toHaveBeenCalled()
  })
  it('leaves rollback journal uncertainty for recovery without restarting', async () => {
    const f = fixture()
    f.owners.installCandidate.mockRejectedValueOnce(new Error('install'))
    const write = f.owners.writeCheckpoint.getMockImplementation()!
    f.owners.writeCheckpoint.mockImplementation(async context => {
      const receipt = await write(context)
      if (context.journal.phase === 'rolled-back') throw new Error('persisted then failed')
      return receipt
    })
    expect(await f.execute()).toMatchObject({ code: 'RESTORE_CHECKPOINT_UNCERTAIN', recoveryRequired: true })
    expect(f.owners.restoreOriginal).toHaveBeenCalledTimes(1)
    expect(f.owners.restartAndVerify).not.toHaveBeenCalled()
  })
  it('requires actual rollback observation before recording it', async () => {
    const f = fixture()
    f.owners.installCandidate.mockRejectedValueOnce(new Error('install'))
    f.owners.restoreOriginal.mockImplementationOnce(async () => {})
    expect(await f.execute()).toMatchObject({ code: 'RESTORE_ROLLBACK_FAILED', recoveryRequired: true })
    expect(f.checkpoints.map(value => value.phase)).toEqual(['prepared', 'original-moved'])
  })
  it('does not advance from a nominal install to commit without verified observations', async () => {
    const f = fixture()
    f.owners.installCandidate.mockImplementationOnce(async () => { f.setTarget('unverified') })
    expect(await f.execute()).toMatchObject({ ok: false, recoveryRequired: true })
    expect(f.checkpoints.map(value => value.phase)).toEqual(['prepared', 'original-moved'])
    expect(f.owners.restartAndVerify).not.toHaveBeenCalled()
  })
  it('rejects verification accessors without executing them', async () => {
    const f = fixture()
    const getter = vi.fn(() => true)
    f.owners.verifyInstalled.mockResolvedValueOnce(Object.defineProperty({}, 'ok', { enumerable: true, get: getter }) as any)
    expect(await f.execute()).toMatchObject({ ok: false, rolledBack: true })
    expect(getter).not.toHaveBeenCalled()
  })
  it.each(['throw', 'wrong-request', 'unconfirmed'])('retains committed data after restart %s', async kind => {
    const f = fixture()
    f.owners.restartAndVerify.mockImplementationOnce(async () => {
      if (kind === 'throw') throw new Error('restart')
      return { ok: kind !== 'unconfirmed', requestId: kind === 'wrong-request' ? 'other' : requestId, phase: 'committed' }
    })
    expect(await f.execute()).toMatchObject({ code: 'RESTORE_RESTART_UNVERIFIED', phase: 'committed', committed: true, restartAttempted: true })
    expect(f.owners.restoreOriginal).not.toHaveBeenCalled()
  })
})

// Real SQLite and temporary files validate the orchestration contract. These test
// owners deliberately do not impersonate production Windows filesystem guards.
function diskFixture(failInstall = false) {
  const f = fixture()
  const directory = mkdtempSync(join(tmpdir(), 'grm-restore-coordinator-'))
  directories.push(directory)
  const target = join(directory, 'target.db')
  const original = join(directory, 'original-retained.db')
  const candidate = join(directory, 'candidate.db')
  const rejected = join(directory, 'candidate-retained.db')
  const create = (path: string, value: string) => { const db = new Database(path); db.exec('CREATE TABLE synthetic (value TEXT)'); db.prepare('INSERT INTO synthetic VALUES (?)').run(value); db.close() }
  const read = (path: string) => { const db = new Database(path, { readonly: true, fileMustExist: true }); try { expect(db.pragma('integrity_check', { simple: true })).toBe('ok'); return db.prepare('SELECT value FROM synthetic').get().value } finally { db.close() } }
  create(target, 'original'); create(candidate, 'snapshot')
  const originalBytes = readFileSync(target)
  const candidateBytes = readFileSync(candidate)
  f.owners.moveOriginal.mockImplementation(async () => { renameSync(target, original) })
  f.owners.installCandidate.mockImplementation(async () => { copyFileSync(candidate, target); if (failInstall) throw new Error('post-copy failure') })
  f.owners.verifyInstalled.mockImplementation(async () => ({ ok: read(target) === 'snapshot' }))
  f.owners.observe.mockImplementation(async () => ({ ...f.facts, target: !existsSync(target) ? 'absent' : read(target) === 'snapshot' ? 'candidate-verified' : existsSync(original) ? 'rollback-verified' : 'original-verified' }))
  f.owners.restoreOriginal.mockImplementation(async () => { if (existsSync(target)) renameSync(target, rejected); copyFileSync(original, target) })
  const write = f.owners.writeCheckpoint.getMockImplementation()!
  f.owners.writeCheckpoint.mockImplementation(async context => { writeFileSync(join(directory, `journal-${context.journal.revision}.json`), JSON.stringify(context.journal), { flag: 'wx' }); return write(context) })
  f.owners.restartAndVerify.mockImplementation(async () => ({ ok: read(target) === 'snapshot', requestId, phase: 'committed' }))
  return { f, target, original, candidate, rejected, originalBytes, candidateBytes, read, directory }
}

it('runs the coordinator against synthetic SQLite files and independently reopens restored data', async () => {
  const d = diskFixture()
  expect(await d.f.execute()).toMatchObject({ ok: true, restartVerified: true })
  expect(d.read(d.target)).toBe('snapshot')
  expect(readFileSync(d.original)).toEqual(d.originalBytes)
  expect(readFileSync(d.candidate)).toEqual(d.candidateBytes)
  expect(JSON.parse(readFileSync(join(d.directory, 'journal-3.json'), 'utf8')).phase).toBe('committed')
})
it('recovers original SQLite data after post-copy failure and retains both databases', async () => {
  const d = diskFixture(true)
  expect(await d.f.execute()).toMatchObject({ ok: false, rolledBack: true, phase: 'rolled-back' })
  expect(d.read(d.target)).toBe('original')
  expect(readFileSync(d.original)).toEqual(d.originalBytes)
  expect(readFileSync(d.rejected)).toEqual(d.candidateBytes)
  expect(readFileSync(d.candidate)).toEqual(d.candidateBytes)
  expect(d.f.owners.restartAndVerify).not.toHaveBeenCalled()
})
