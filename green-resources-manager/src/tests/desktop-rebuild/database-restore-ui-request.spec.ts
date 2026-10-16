// @vitest-environment node
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
const require = createRequire(import.meta.url)
const inspection = require('../../../electron/services/database-snapshot-inspection')
const { createSyntheticRestoreRequests, readPendingSyntheticRestore } = require('../../../electron/services/database-restore-ui-request')
const roots: string[] = []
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
    const f = fixture()
    f.service.request(f.sender, f.offer().candidateId)
    const intent = f.requestExit.mock.calls[0][0] as any
    f.relaunch.mockImplementation(() => { throw new Error('relaunch failed') })
    expect(() => intent.commit()).toThrow('relaunch failed')
    expect(fs.existsSync(f.pending)).toBe(false)
    expect(fs.readdirSync(f.root).some(name => name.startsWith('.restore-request-canceled-'))).toBe(true)
    f.relaunch.mockReset()
    vi.spyOn(f.owner, 'writeExclusiveDurable').mockImplementation((file, bytes) => { fs.writeFileSync(file, bytes, { flag: 'wx' }); throw new Error('sync failed') })
    expect(() => intent.commit()).toThrow('sync failed')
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
