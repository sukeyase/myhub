// @vitest-environment node
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
const require = createRequire(import.meta.url)
const fs = require('node:fs')
const Database = require('better-sqlite3')
const { runMigrations } = require('../../../electron/database/migrations/migration-runner')
const { getLatestVersion } = require('../../../electron/database/migrations')
const { inspectOpenDatabase } = require('../../../electron/services/database-restore-semantic-inspection')
const { createDatabaseRestorePosixFiles } = require('../../../electron/services/database-restore-posix-files')

// Never spoof platform to test Linux filesystem semantics on another host.
describe.runIf(process.platform === 'linux')('POSIX restore retained-file owner (unwired)', () => {
  let template: string
  let bytes: Buffer
  let root: string
  let source: string
  let target: string
  let owner: any
  beforeAll(async () => {
    template = fs.mkdtempSync(join(tmpdir(), 'grm-posix-template-'))
    const file = join(template, 'migrated.db')
    const db = new Database(file)
    try {
      const result = await runMigrations(db, { backupDir: template })
      expect(result.ok).toBe(true)
      db.prepare('INSERT INTO games (id, jsonData) VALUES (?, ?)').run('fixture', JSON.stringify({ id: 'fixture', title: 'retained original' }))
      db.prepare('INSERT INTO settings (id, jsonData) VALUES (?, ?)').run('fixture', JSON.stringify({ fixture: true }))
    } finally { db.close() }
    const read = new Database(file, { readonly: true, fileMustExist: true })
    try { expect(inspectOpenDatabase(read)).toMatchObject({ ok: true, schemaVersion: getLatestVersion() }) }
    finally { read.close() }
    bytes = fs.readFileSync(file)
  })
  afterAll(() => { if (template) fs.rmSync(template, { recursive: true, force: true }) })
  beforeEach(() => {
    root = fs.mkdtempSync(join(tmpdir(), 'grm-posix-owner-'))
    source = join(root, 'original.db'); target = join(root, 'candidate.db')
    fs.writeFileSync(source, bytes)
    owner = createDatabaseRestorePosixFiles({ Database, rootDirectory: root })
  })
  afterEach(() => { vi.restoreAllMocks(); if (root) fs.rmSync(root, { recursive: true, force: true }) })
  function token(file = source) { const result = owner.captureRegularFile(file); expect(result.ok).toBe(true); return result.identity }
  function semantic(file: string) {
    const db = new Database(file, { readonly: true, fileMustExist: true })
    try { return inspectOpenDatabase(db) } finally { db.close() }
  }
  function injected(message = 'injected'): any { return Object.assign(new Error(message), { code: 'EIO' }) }

  it('captures a current schema migrated SQLite file and invokes real semantic inspection', () => {
    const receipt = token()
    expect(owner.inspectDatabase(receipt)).toMatchObject({ ok: true, inspection: { ok: true, schemaVersion: getLatestVersion(), restoreReady: false } })
    expect(Object.isFrozen(receipt)).toBe(true)
    expect(fs.readFileSync(source).equals(bytes)).toBe(true)
  })
  it('keeps case-distinct POSIX filenames distinct', () => {
    const upper = join(root, 'Original.db')
    fs.writeFileSync(upper, bytes)
    const a = token(); const b = token(upper)
    expect(a.path).not.toBe(b.path); expect(a.ino).not.toBe(b.ino)
    expect(owner.assertRegularFile(a).ok).toBe(true)
    expect(owner.assertRegularFile(b).ok).toBe(true)
  })
  it.each(['relative.db', '/', '/tmp/../tmp/file', '/tmp//file', 'C:\\file.db', '/tmp/file\0'])('rejects noncanonical/out-of-root input %s', file => {
    expect(owner.captureRegularFile(file).ok).toBe(false)
  })
  it('does not accept forged or foreign-instance receipts', () => {
    const receipt = token()
    expect(owner.assertRegularFile({ ...receipt })).toMatchObject({ code: 'IDENTITY_INVALID' })
    const other = createDatabaseRestorePosixFiles({ Database, rootDirectory: root })
    expect(other.assertRegularFile(receipt)).toMatchObject({ code: 'IDENTITY_INVALID' })
  })
  it('detects replacement with a same-sized different inode', () => {
    const receipt = token()
    fs.renameSync(source, join(root, 'retained.db')); fs.writeFileSync(source, bytes)
    expect(owner.assertRegularFile(receipt)).toMatchObject({ code: 'FILE_CHANGED' })
  })
  it('detects in-place source modification', () => {
    const receipt = token()
    const db = new Database(source)
    try { db.prepare('UPDATE games SET jsonData = ? WHERE id = ?').run('{"changed":true}', 'fixture') } finally { db.close() }
    expect(owner.assertRegularFile(receipt)).toMatchObject({ code: 'FILE_CHANGED' })
  })
  it('rejects symlink files and symlink ancestors', () => {
    fs.symlinkSync(source, target)
    expect(owner.captureRegularFile(target).ok).toBe(false)
    fs.mkdirSync(join(root, 'real')); fs.writeFileSync(join(root, 'real', 'db'), bytes)
    fs.symlinkSync(join(root, 'real'), join(root, 'alias'))
    expect(owner.captureRegularFile(join(root, 'alias', 'db')).ok).toBe(false)
  })
  it('rejects preexisting external hardlinks', () => {
    fs.linkSync(source, target)
    expect(owner.captureRegularFile(source)).toMatchObject({ code: 'FILE_INVALID' })
  })
  it('detects a changed captured directory while retaining the old tree', () => {
    const directory = join(root, 'stage'); fs.mkdirSync(directory)
    const receipt = owner.captureDirectoryChain(directory).identity
    fs.renameSync(directory, join(root, 'retained-stage')); fs.mkdirSync(directory)
    expect(owner.assertDirectoryChain(receipt)).toMatchObject({ code: 'DIRECTORY_CHANGED' })
  })
  it('rejects forged directory receipts', () => {
    expect(owner.assertDirectoryChain({ path: root })).toMatchObject({ code: 'IDENTITY_INVALID' })
  })
  it.each(['-wal', '-shm', '-journal'])('blocks %s sidecars without opening SQLite', suffix => {
    const receipt = token()
    fs.writeFileSync(source + suffix, 'retained')
    expect(owner.inspectSidecars(receipt)).toMatchObject({ code: 'SIDECARS_PRESENT' })
    expect(owner.copyExclusiveDurable(receipt, target)).toMatchObject({ code: 'SIDECARS_PRESENT', recoveryRequired: false })
    expect(fs.existsSync(target)).toBe(false)
  })
  it('treats inaccessible sidecar lookup as blocking rather than absent', () => {
    const receipt = token(); const original = fs.lstatSync
    vi.spyOn(fs, 'lstatSync').mockImplementation((file: any, ...args: any[]) => {
      if (file === source + '-wal') throw Object.assign(new Error('denied'), { code: 'EACCES' })
      return original(file, ...args)
    })
    expect(owner.inspectSidecars(receipt)).toMatchObject({ ok: false })
  })
  it('rejects wrong-schema database through the real inspector', () => {
    const db = new Database(source)
    try { db.pragma('user_version = 0') } finally { db.close() }
    expect(owner.inspectDatabase(token())).toMatchObject({ code: 'DATABASE_INVALID' })
    expect(fs.existsSync(target)).toBe(false)
  })
  it('rejects a missing required identity table through the real inspector', () => {
    const db = new Database(source)
    try { db.exec('DROP TABLE resource_tags') } finally { db.close() }
    expect(owner.inspectDatabase(token())).toMatchObject({ code: 'DATABASE_INVALID' })
  })
  it.each(['inspect', 'copy', 'move'])('rejects a sidecar-free WAL database before native open during %s', operation => {
    const db = new Database(source)
    try { db.pragma('journal_mode = WAL'); db.prepare('UPDATE games SET jsonData = ? WHERE id = ?').run('{"walFixture":true}', 'fixture') }
    finally { db.close() }
    expect(fs.readdirSync(root)).toEqual(['original.db'])
    const before = fs.readFileSync(source)
    expect(before[18]).toBe(2); expect(before[19]).toBe(2)
    const Native = vi.fn(function (file: string, options: any) { return new Database(file, options) })
    const guarded = createDatabaseRestorePosixFiles({ Database: Native, rootDirectory: root })
    const receipt = guarded.captureRegularFile(source).identity
    const result = operation === 'inspect' ? guarded.inspectDatabase(receipt) : operation === 'copy' ? guarded.copyExclusiveDurable(receipt, target) : guarded.movePreservingNoReplace(receipt, target)
    expect(result).toMatchObject({ code: 'DATABASE_JOURNAL_MODE_UNSAFE', recoveryRequired: false })
    expect(Native).not.toHaveBeenCalled()
    expect(fs.readdirSync(root)).toEqual(['original.db'])
    expect(fs.readFileSync(source).equals(before)).toBe(true)
  })
  it.each([18, 19])('rejects unknown SQLite header format byte %s without native open', index => {
    const changed = Buffer.from(bytes); changed[index] = 3; fs.writeFileSync(source, changed)
    const Native = vi.fn()
    const guarded = createDatabaseRestorePosixFiles({ Database: Native, rootDirectory: root })
    expect(guarded.inspectDatabase(guarded.captureRegularFile(source).identity)).toMatchObject({ code: 'DATABASE_JOURNAL_MODE_UNSAFE' })
    expect(Native).not.toHaveBeenCalled(); expect(fs.readdirSync(root)).toEqual(['original.db'])
  })
  it('rejects corrupt SQLite without changing its bytes', () => {
    fs.writeFileSync(source, Buffer.from('not a sqlite database'))
    const before = fs.readFileSync(source)
    expect(owner.inspectDatabase(token()).ok).toBe(false)
    expect(fs.readFileSync(source).equals(before)).toBe(true)
  })
  it('writes bounded metadata exclusively and fsyncs file then directory', () => {
    const calls: string[] = []; const original = fs.fsyncSync
    vi.spyOn(fs, 'fsyncSync').mockImplementation((fd: number) => { calls.push(fs.fstatSync(fd).isDirectory() ? 'directory' : 'file'); return original(fd) })
    const result = owner.writeExclusiveDurable(join(root, 'request.json'), Buffer.from('{"fixture":true}'))
    expect(result.ok).toBe(true); expect(calls).toEqual(['file', 'directory'])
    expect(owner.assertRegularFile(result.identity).ok).toBe(true)
  })
  it.each([Buffer.alloc(0), Buffer.alloc(65537), 'not bytes'])('rejects invalid metadata without creating a file', value => {
    expect(owner.writeExclusiveDurable(target, value)).toMatchObject({ code: 'METADATA_INVALID', recoveryRequired: false })
    expect(fs.existsSync(target)).toBe(false)
  })
  it('handles positive short writes without truncating metadata', () => {
    const original = fs.writeSync
    vi.spyOn(fs, 'writeSync').mockImplementation((fd: number, buffer: Buffer, offset: number, length: number) => original(fd, buffer, offset, Math.min(3, length)))
    const result = owner.writeExclusiveDurable(target, Buffer.from('123456789'))
    expect(result.ok).toBe(true); expect(fs.readFileSync(target, 'utf8')).toBe('123456789')
  })
  it('retains incomplete metadata on a zero write', () => {
    vi.spyOn(fs, 'writeSync').mockReturnValue(0)
    expect(owner.writeExclusiveDurable(target, Buffer.from('123'))).toMatchObject({ code: 'WRITE_FAILED', destinationCreated: true, recoveryRequired: true })
    expect(fs.existsSync(target)).toBe(true)
  })
  it('copies a real migrated database, preserving original bytes and semantic integrity', () => {
    const receipt = token(); const result = owner.copyExclusiveDurable(receipt, target)
    expect(result.ok).toBe(true); expect(result.sha256).toMatch(/^[a-f0-9]{64}$/)
    expect(fs.readFileSync(source).equals(bytes)).toBe(true); expect(fs.readFileSync(target).equals(bytes)).toBe(true)
    expect(semantic(target)).toMatchObject({ ok: true, schemaVersion: getLatestVersion() })
    expect(result.identity.ino).not.toBe(receipt.ino)
    expect(owner.assertRegularFile(receipt).ok).toBe(true)
  })
  it.each(['copy', 'move', 'write'])('never overwrites an existing %s destination', operation => {
    fs.writeFileSync(target, 'keep this file')
    const result = operation === 'copy' ? owner.copyExclusiveDurable(token(), target) : operation === 'move' ? owner.movePreservingNoReplace(token(), target) : owner.writeExclusiveDurable(target, Buffer.from('new'))
    expect(result).toMatchObject({ code: 'DESTINATION_EXISTS', recoveryRequired: false })
    expect(fs.readFileSync(target, 'utf8')).toBe('keep this file'); expect(fs.readFileSync(source).equals(bytes)).toBe(true)
  })
  it('refuses a destination created after its initial absence check', () => {
    const receipt = token(); const original = fs.openSync
    vi.spyOn(fs, 'openSync').mockImplementation((file: any, flags: number, ...args: any[]) => {
      if (file === target && (flags & fs.constants.O_CREAT)) fs.writeFileSync(target, 'racing file', { flag: 'wx' })
      return original(file, flags, ...args)
    })
    expect(owner.copyExclusiveDurable(receipt, target)).toMatchObject({ ok: false, recoveryRequired: true })
    expect(fs.readFileSync(target, 'utf8')).toBe('racing file'); expect(fs.readFileSync(source).equals(bytes)).toBe(true)
  })
  it('retains a partially copied candidate after disk-full failure', () => {
    const receipt = token(); const original = fs.writeSync; let calls = 0
    vi.spyOn(fs, 'writeSync').mockImplementation((...args: any[]) => { if (++calls === 2) throw Object.assign(new Error('full'), { code: 'ENOSPC' }); return original(...args) })
    expect(owner.copyExclusiveDurable(receipt, target)).toMatchObject({ ok: false, destinationCreated: true, recoveryRequired: true })
    expect(fs.readFileSync(source).equals(bytes)).toBe(true); expect(fs.existsSync(target)).toBe(true)
  })
  it.each(['file', 'directory'])('retains the copied database after %s fsync failure', kind => {
    const receipt = token(); const original = fs.fsyncSync
    vi.spyOn(fs, 'fsyncSync').mockImplementation((fd: number) => { if (fs.fstatSync(fd).isDirectory() === (kind === 'directory')) throw injected(); return original(fd) })
    expect(owner.copyExclusiveDurable(receipt, target)).toMatchObject({ ok: false, destinationCreated: true, recoveryRequired: true })
    expect(fs.readFileSync(source).equals(bytes)).toBe(true); expect(fs.readFileSync(target).equals(bytes)).toBe(true)
  })
  it('attempts both copy descriptor closes when output close reports a failure', () => {
    const receipt = token(); const originalOpen = fs.openSync; const originalClose = fs.closeSync
    let output: number | undefined; const closed: number[] = []
    vi.spyOn(fs, 'openSync').mockImplementation((file: any, flags: number, ...args: any[]) => { const fd = originalOpen(file, flags, ...args); if (file === target && flags & fs.constants.O_CREAT) output = fd; return fd })
    vi.spyOn(fs, 'closeSync').mockImplementation((fd: number) => { closed.push(fd); originalClose(fd); if (fd === output) { output = undefined; throw injected() } })
    expect(owner.copyExclusiveDurable(receipt, target)).toMatchObject({ ok: false, recoveryRequired: true })
    expect(closed.slice(-2)).toHaveLength(2); expect(new Set(closed.slice(-2)).size).toBe(2); expect(fs.readFileSync(source).equals(bytes)).toBe(true)
  })
  it('moves without replacing and retains the same original inode and bytes', () => {
    const receipt = token(); const result = owner.movePreservingNoReplace(receipt, target)
    expect(result).toMatchObject({ ok: true, sourceRemoved: true })
    expect(fs.existsSync(source)).toBe(false); expect(fs.readFileSync(target).equals(bytes)).toBe(true)
    expect(result.identity.ino).toBe(receipt.ino); expect(result.identity.nlink).toBe(1n)
    expect(semantic(target).ok).toBe(true)
  })
  it('retains both hardlinked names when directory fsync fails before source removal', () => {
    const receipt = token(); vi.spyOn(fs, 'fsyncSync').mockImplementation(() => { throw injected() })
    expect(owner.movePreservingNoReplace(receipt, target)).toMatchObject({ ok: false, destinationCreated: true, sourceRemovalAttempted: false, recoveryRequired: true })
    expect(fs.readFileSync(source).equals(bytes)).toBe(true); expect(fs.readFileSync(target).equals(bytes)).toBe(true)
    expect(fs.statSync(source).ino).toBe(fs.statSync(target).ino)
    expect(owner.captureRegularFile(source)).toMatchObject({ code: 'FILE_INVALID' })
  })
  it('retains both names when source unlink fails', () => {
    const receipt = token(); vi.spyOn(fs, 'unlinkSync').mockImplementation(() => { throw injected() })
    expect(owner.movePreservingNoReplace(receipt, target)).toMatchObject({ ok: false, sourceRemovalAttempted: true, sourceRemoved: false, recoveryRequired: true })
    expect(fs.readFileSync(source).equals(bytes)).toBe(true); expect(fs.readFileSync(target).equals(bytes)).toBe(true)
  })
  it('reports an unlink that completed then threw as uncertain and retains destination', () => {
    const receipt = token(); const original = fs.unlinkSync
    vi.spyOn(fs, 'unlinkSync').mockImplementation((file: string) => { original(file); throw injected() })
    expect(owner.movePreservingNoReplace(receipt, target)).toMatchObject({ ok: false, sourceRemovalAttempted: true, recoveryRequired: true })
    expect(fs.existsSync(source)).toBe(false); expect(fs.readFileSync(target).equals(bytes)).toBe(true)
  })
  it('refuses a third hardlink created during the move and never unlinks source', () => {
    const receipt = token(); const original = fs.linkSync
    vi.spyOn(fs, 'linkSync').mockImplementation((from: string, to: string) => { original(from, to); original(from, join(root, 'unexpected-link')) })
    expect(owner.movePreservingNoReplace(receipt, target)).toMatchObject({ ok: false, sourceRemovalAttempted: false, recoveryRequired: true })
    expect(fs.readFileSync(source).equals(bytes)).toBe(true); expect(fs.readFileSync(target).equals(bytes)).toBe(true)
  })
  it('rejects an existing directory as a file', () => {
    fs.mkdirSync(target)
    expect(owner.captureRegularFile(target)).toMatchObject({ code: 'FILE_INVALID' })
  })
  it('detects a symlink replacing the source after its receipt was captured', () => {
    const receipt = token()
    fs.renameSync(source, join(root, 'retained.db')); fs.symlinkSync(join(root, 'retained.db'), source)
    expect(owner.copyExclusiveDurable(receipt, target)).toMatchObject({ ok: false, recoveryRequired: false })
    expect(fs.existsSync(target)).toBe(false)
  })
  it('refuses sidecars appearing during copy and retains both database files', () => {
    const receipt = token(); const original = fs.writeSync; let once = true
    vi.spyOn(fs, 'writeSync').mockImplementation((...args: any[]) => {
      const result = original(...args)
      if (once) { once = false; fs.writeFileSync(source + '-wal', 'injected sidecar') }
      return result
    })
    expect(owner.copyExclusiveDurable(receipt, target)).toMatchObject({ code: 'SIDECARS_PRESENT', destinationCreated: true, recoveryRequired: true })
    expect(fs.existsSync(source)).toBe(true); expect(fs.existsSync(target)).toBe(true)
  })
  it('detects target path substitution after creating the output descriptor', () => {
    const receipt = token(); const original = fs.fsyncSync; let once = true
    vi.spyOn(fs, 'fsyncSync').mockImplementation((fd: number) => {
      original(fd)
      if (once && !fs.fstatSync(fd).isDirectory()) {
        once = false; fs.renameSync(target, join(root, 'retained-output.db')); fs.writeFileSync(target, 'unexpected target')
      }
    })
    expect(owner.copyExclusiveDurable(receipt, target)).toMatchObject({ code: 'FILE_CHANGED', recoveryRequired: true })
    expect(fs.readFileSync(target, 'utf8')).toBe('unexpected target')
    expect(fs.existsSync(join(root, 'retained-output.db'))).toBe(true)
  })
  it('records file and directory fsync before source unlink', () => {
    const receipt = token(); const sync = fs.fsyncSync; const unlink = fs.unlinkSync; const calls: string[] = []
    vi.spyOn(fs, 'fsyncSync').mockImplementation((fd: number) => { calls.push(fs.fstatSync(fd).isDirectory() ? 'directory' : 'file'); sync(fd) })
    vi.spyOn(fs, 'unlinkSync').mockImplementation((file: string) => { calls.push('unlink'); unlink(file) })
    expect(owner.movePreservingNoReplace(receipt, target).ok).toBe(true)
    expect(calls.slice(0, 3)).toEqual(['file', 'directory', 'unlink'])
  })
  it('retains the destination when directory fsync fails after source unlink', () => {
    const receipt = token(); const original = fs.fsyncSync; let directories = 0
    vi.spyOn(fs, 'fsyncSync').mockImplementation((fd: number) => {
      if (fs.fstatSync(fd).isDirectory() && ++directories === 2) throw injected()
      original(fd)
    })
    expect(owner.movePreservingNoReplace(receipt, target)).toMatchObject({ ok: false, sourceRemoved: true, recoveryRequired: true })
    expect(fs.existsSync(source)).toBe(false); expect(semantic(target).ok).toBe(true)
  })
  it('rejects source content changes after the hardlink without removing either name', () => {
    const receipt = token(); const original = fs.linkSync
    vi.spyOn(fs, 'linkSync').mockImplementation((from: string, to: string) => {
      original(from, to)
      const db = new Database(from)
      try { db.prepare('UPDATE games SET jsonData = ? WHERE id = ?').run('{"changed":true}', 'fixture') } finally { db.close() }
    })
    expect(owner.movePreservingNoReplace(receipt, target)).toMatchObject({ ok: false, sourceRemovalAttempted: false, recoveryRequired: true })
    expect(fs.existsSync(source)).toBe(true); expect(fs.existsSync(target)).toBe(true)
  })
  it('never returns an inspection success when the native read-only close fails', () => {
    const real = Database
    function CloseFailure(file: string, options: any) {
      const db = new real(file, options); const close = db.close.bind(db)
      db.close = () => { close(); throw injected() }
      return db
    }
    const failing = createDatabaseRestorePosixFiles({ Database: CloseFailure, rootDirectory: root })
    const receipt = failing.captureRegularFile(source).identity
    expect(failing.copyExclusiveDurable(receipt, target)).toMatchObject({ ok: false, recoveryRequired: false })
    expect(fs.existsSync(target)).toBe(false)
  })
  it('rejects cross-device file identity without copying', () => {
    const original = fs.lstatSync
    vi.spyOn(fs, 'lstatSync').mockImplementation((file: any, ...args: any[]) => { const stat = original(file, ...args); if (file === source) stat.dev += 1n; return stat })
    expect(owner.captureRegularFile(source)).toMatchObject({ code: 'CROSS_DEVICE' })
    expect(fs.existsSync(target)).toBe(false)
  })
})
