// @vitest-environment node
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
const require = createRequire(import.meta.url)
const inspection = require('../../../electron/services/database-snapshot-inspection')
const roots: string[] = []
let simulatedDirectorySyncs = 0

// Linux executes the real module and directory fsync. On other hosts, run the
// same service source with an explicit Linux platform and an owned-root-only
// filesystem boundary; the synthetic directory fsync is not OS durability proof.
function loadRestoreRequestService() {
  const specifier = '../../../electron/services/database-restore-ui-request'
  if (process.platform === 'linux') return require(specifier)
  const filename = require.resolve(specifier)
  const nativeRequire = createRequire(filename)
  const fixtureFd = -18951
  const directoryFlags = { O_RDONLY: 0, O_DIRECTORY: 0o200000, O_NOFOLLOW: 0o400000 }
  const owned = (input: string): string => {
    const absolute = path.resolve(input)
    const isOwned = roots.some(root => {
      const relative = path.relative(root, absolute)
      return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))
    })
    if (!isOwned) throw new Error('request fixture rejected non-owned path')
    return absolute
  }
  const fixtureFs = {
    constants: { ...fs.constants, ...directoryFlags },
    lstatSync: (file: string) => fs.lstatSync(owned(file)),
    renameSync: (from: string, to: string) => fs.renameSync(owned(from), owned(to)),
    openSync: (directory: string, flags: number) => {
      if (flags !== (directoryFlags.O_RDONLY | directoryFlags.O_DIRECTORY | directoryFlags.O_NOFOLLOW)) {
        throw new Error('request fixture rejected unsafe directory flags')
      }
      const absolute = owned(directory)
      if (!roots.some(root => path.resolve(root) === absolute) || !fs.lstatSync(absolute).isDirectory()) {
        throw new Error('request fixture rejected directory sync')
      }
      return fixtureFd
    },
    fsyncSync: (fd: number) => {
      if (fd !== fixtureFd) throw new Error('unexpected fixture fd')
      simulatedDirectorySyncs += 1
    },
    closeSync: (fd: number) => { if (fd !== fixtureFd) throw new Error('unexpected fixture fd') },
  }
  const loaded = { exports: {} }
  runInNewContext(fs.readFileSync(filename, 'utf8'), {
    module: loaded, exports: loaded.exports,
    require: (name: string) => name === 'node:fs' ? fixtureFs : nativeRequire(name),
    process: { platform: 'linux', argv: process.argv }, Buffer,
  })
  return loaded.exports as ReturnType<typeof require>
}
const { createSyntheticRestoreRequests, readPendingSyntheticRestore } = loadRestoreRequestService()
const manifest = { format: 'grm-database-snapshot', formatVersion: 1, scope: 'database-only', schemaVersion: 1, databaseFile: 'database.db', createdAt: '2026-10-16T06:00:00.000Z' }
function fixture() {
  const root = path.join(os.tmpdir(), 'grm-owned-app-restore-profiles', 'request-test-' + crypto.randomUUID())
  roots.push(root)
  const snapshotDirectory = path.join(root, 'snapshot')
  fs.mkdirSync(snapshotDirectory, { recursive: true })
  fs.writeFileSync(path.join(root, 'synthetic-profile.json'), JSON.stringify({ version: 1, kind: 'grm-owned-app-restore-fixture' }))
  fs.writeFileSync(path.join(snapshotDirectory, 'manifest.json'), JSON.stringify(manifest))
  fs.writeFileSync(path.join(snapshotDirectory, 'database.db'), 'synthetic database')
  const owner = {
    captureRegularFile: (file: string) => ({ ok: true, identity: file }),
    readSmallFile: (file: string) => ({ ok: true, bytes: fs.readFileSync(file) }),
    digest: (file: string) => ({ ok: true, sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') }),
    writeExclusiveDurable: (file: string, bytes: Buffer) => { fs.writeFileSync(file, bytes, { flag: 'wx' }); return { ok: true } },
  }
  const c = { root, stage: path.join(root, '.restore'), owner }
  vi.spyOn(inspection, 'inspectDatabaseSnapshotBackup').mockReturnValue({ ok: true, manifest })
  const getContext = vi.fn(() => c as typeof c | null)
  const requestExit = vi.fn((_intent: any) => ({ ok: true }))
  const relaunch = vi.fn()
  const service = createSyntheticRestoreRequests({ getContext, requestExit, relaunch, argv: ['/electron', '/app', '--safe'] })
  const sender = {}
  const offer = () => service.offer(sender, snapshotDirectory, manifest)
  const pending = path.join(root, '.restore-request.json')
  return { root, c, owner, snapshotDirectory, getContext, requestExit, relaunch, service, sender, offer, pending }
}
afterEach(() => { vi.restoreAllMocks(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }) })
describe('synthetic restore request bridge', () => {
  it('requires actual ready context, marked profile and no previous session', () => {
    const f = fixture()
    f.getContext.mockReturnValue(null)
    expect(f.offer().state).toBe('unavailable')
    f.getContext.mockReturnValue(f.c)
    fs.mkdirSync(f.c.stage)
    expect(f.offer().state).toBe('unavailable')
    fs.rmdirSync(f.c.stage)
    fs.writeFileSync(path.join(f.root, 'synthetic-profile.json'), '{}')
    expect(f.offer().state).toBe('unavailable')
  })
  it('binds opaque tokens to the sender and rejects raw paths and changed selection', () => {
    const f = fixture()
    const offer = f.offer()
    expect(offer).toMatchObject({ state: 'ready', displayName: 'snapshot' })
    expect(f.service.request({}, offer.candidateId).ok).toBe(false)
    expect(f.service.request(f.sender, f.snapshotDirectory).ok).toBe(false)
    fs.writeFileSync(path.join(f.snapshotDirectory, 'database.db'), 'changed')
    expect(f.service.request(f.sender, offer.candidateId)).toEqual({ ok: false, code: 'SNAPSHOT_CHANGED' })
    expect(f.requestExit).not.toHaveBeenCalled()
  })
  it('rejects selections outside the synthetic profile or in its live database area', () => {
    const f = fixture()
    expect(f.service.offer(f.sender, '/tmp/other-snapshot', manifest).state).toBe('unavailable')
    expect(f.service.offer(f.sender, path.join(f.root, 'SaveData'), manifest).state).toBe('unavailable')
  })
  it('keeps submission in memory until the exit owner commits; token is single use', () => {
    const f = fixture()
    const offer = f.offer()
    expect(f.service.request(f.sender, offer.candidateId)).toEqual({ ok: true, status: 'exit-pending' })
    expect(fs.existsSync(f.pending)).toBe(false)
    expect(f.relaunch).not.toHaveBeenCalled()
    expect(f.service.request(f.sender, offer.candidateId).ok).toBe(false)
    const intent = f.requestExit.mock.calls[0][0] as any
    intent.commit()
    expect(readPendingSyntheticRestore(f.c)).toEqual({ requestId: intent.requestId, snapshotDirectory: f.snapshotDirectory })
    expect(f.relaunch).toHaveBeenCalledWith({ args: ['/app', '--safe', `--grm-restore-request=${intent.requestId}`] })
  })
  it('rechecks candidate after flush and never arms a changed snapshot', () => {
    const f = fixture()
    f.service.request(f.sender, f.offer().candidateId)
    fs.writeFileSync(path.join(f.snapshotDirectory, 'database.db'), 'changed during flush')
    expect(() => (f.requestExit.mock.calls[0][0] as any).commit()).toThrow('SNAPSHOT_CHANGED')
    expect(fs.existsSync(f.pending)).toBe(false)
    expect(f.relaunch).not.toHaveBeenCalled()
  })
  it('disarms on relaunch failure and even a write failure after publication', () => {
    const syncsBefore = simulatedDirectorySyncs
    const f = fixture()
    f.service.request(f.sender, f.offer().candidateId)
    const intent = f.requestExit.mock.calls[0][0] as any
    f.relaunch.mockImplementation(() => { throw new Error('relaunch failed') })
    expect(() => intent.commit()).toThrow('relaunch failed')
    if (process.platform !== 'linux') expect(simulatedDirectorySyncs).toBe(syncsBefore + 1)
    expect(fs.existsSync(f.pending)).toBe(false)
    expect(fs.readdirSync(f.root).some(name => name.startsWith('.restore-request-canceled-'))).toBe(true)
    f.relaunch.mockReset()
    vi.spyOn(f.owner, 'writeExclusiveDurable').mockImplementation((file, bytes) => { fs.writeFileSync(file, bytes, { flag: 'wx' }); throw new Error('sync failed') })
    expect(() => intent.commit()).toThrow('sync failed')
    if (process.platform !== 'linux') expect(simulatedDirectorySyncs).toBe(syncsBefore + 2)
    expect(fs.existsSync(f.pending)).toBe(false)
    expect(f.relaunch).not.toHaveBeenCalled()
  })
  it('validates pending envelope and source before first execution but not during recovery', () => {
    const f = fixture()
    f.service.request(f.sender, f.offer().candidateId)
    ;(f.requestExit.mock.calls[0][0] as any).commit()
    fs.rmSync(f.snapshotDirectory, { recursive: true })
    expect(() => readPendingSyntheticRestore(f.c)).toThrow()
    expect(readPendingSyntheticRestore(f.c, { revalidateSnapshot: false })).toHaveProperty('requestId')
    const record = JSON.parse(fs.readFileSync(f.pending, 'utf8'))
    record.profile = '/tmp/other-profile'
    fs.writeFileSync(f.pending, JSON.stringify(record))
    expect(() => readPendingSyntheticRestore(f.c, { revalidateSnapshot: false })).toThrow('RESTORE_REQUEST_INVALID')
  })
})
