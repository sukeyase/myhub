// @vitest-environment node
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
const require = createRequire(import.meta.url)
const { createDatabaseRestorePosixFiles } = require('../../../electron/services/database-restore-posix-files')
const { registerTrustedWebContents, clearTrustedWebContents } = require('../../../electron/utils/trusted-webcontents')
const { configureSenderValidation } = require('../../../electron/utils/validate-sender-frame')
const roots: string[] = []
const ownedPath = (input: string): string => {
  const absolute = path.resolve(input)
  const isOwned = roots.some(root => {
    const relative = path.relative(root, absolute)
    return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))
  })
  if (!isOwned) throw new Error('outcome fixture rejected non-owned path')
  return absolute
}

// Linux retains its real POSIX owner. Other hosts test the same Linux service
// branch with an explicit platform and a narrow owned-file fixture; they do not
// demonstrate POSIX filesystem identity or directory-fsync guarantees.
function loadOutcomeService() {
  const specifier = '../../../electron/services/database-restore-outcome'
  if (process.platform === 'linux') return require(specifier)
  const filename = require.resolve(specifier)
  const nativeRequire = createRequire(filename)
  const loaded = { exports: {} }
  runInNewContext(fs.readFileSync(filename, 'utf8'), {
    module: loaded, exports: loaded.exports,
    require: (name: string) => name === 'node:fs'
      ? { lstatSync: (file: string) => fs.lstatSync(ownedPath(file)) }
      : nativeRequire(name),
    process: { platform: 'linux' }, Buffer,
  })
  return loaded.exports as ReturnType<typeof require>
}
const { createDatabaseRestoreOutcomeService, registerDatabaseRestoreOutcomeHandlers } = loadOutcomeService()

function createFixtureOwner(root: string) {
  if (process.platform === 'linux') {
    return { ...createDatabaseRestorePosixFiles({ rootDirectory: root, Database: function () { throw new Error('No database open needed for notification acknowledgment') } }) }
  }
  return {
    captureRegularFile(file: string) {
      const absolute = ownedPath(file)
      const stat = fs.lstatSync(absolute)
      if (!stat.isFile() || stat.isSymbolicLink()) return { ok: false }
      return { ok: true, identity: absolute }
    },
    readSmallFile(identity: string) { return { ok: true, bytes: fs.readFileSync(ownedPath(identity)) } },
    writeExclusiveDurable(file: string, bytes: Buffer) {
      const fd = fs.openSync(ownedPath(file), 'wx')
      try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
      return { ok: true }
    },
  }
}
function fixture(outcome = 'restored') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-outcome-'))
  roots.push(root)
  const stage = path.join(root, '.restore')
  fs.mkdirSync(stage)
  for (const file of ['session.json', 'startup-admitted.json', 'started-fixture.json', 'original-retained.db']) fs.writeFileSync(path.join(stage, file), `retained ${file}`)
  const owner = createFixtureOwner(root)
  const current = { context: { stage, owner }, initiatingRequestId: String(randomUUID()), requestId: String(randomUUID()), outcome }
  const getOutcome = vi.fn(() => current as typeof current | null)
  const service = createDatabaseRestoreOutcomeService({ getOutcome })
  const sender = {}
  const identity = { initiatingRequestId: current.initiatingRequestId, requestId: current.requestId }
  const ackPath = path.join(stage, 'result-notified.json')
  return { root, stage, owner, current, getOutcome, service, sender, identity, ackPath }
}
afterEach(() => { vi.restoreAllMocks(); roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true })); clearTrustedWebContents() })
describe('durable restore outcome acknowledgment', () => {
  it.each(['restored', 'rolled-back'])('returns the verified %s outcome without consuming it', outcome => {
    const f = fixture(outcome)
    expect(f.service.get(f.sender)).toEqual({ ok: true, result: { ...f.identity, outcome, scope: 'database-only' } })
    expect(f.service.get(f.sender).result).not.toBeNull()
    expect(fs.existsSync(f.ackPath)).toBe(false)
  })
  it('returns no result until the trusted startup owner is ready and rejects malformed outcomes', () => {
    const f = fixture()
    f.getOutcome.mockReturnValue(null)
    expect(f.service.get(f.sender)).toEqual({ ok: true, result: null })
    f.getOutcome.mockReturnValue({ ...f.current, outcome: 'prepared' })
    expect(f.service.get(f.sender).ok).toBe(false)
    f.getOutcome.mockReturnValue({ ...f.current, initiatingRequestId: 'forged' })
    expect(f.service.get(f.sender).ok).toBe(false)
    expect(fs.existsSync(f.ackPath)).toBe(false)
  })
  it('binds acknowledgments to issued sender and both request identities', () => {
    const f = fixture()
    expect(f.service.acknowledge(f.sender, f.identity).ok).toBe(false)
    f.service.get(f.sender)
    expect(f.service.acknowledge({}, f.identity).ok).toBe(false)
    expect(f.service.acknowledge(f.sender, { ...f.identity, initiatingRequestId: randomUUID() }).ok).toBe(false)
    expect(f.service.acknowledge(f.sender, { ...f.identity, requestId: randomUUID() }).ok).toBe(false)
    expect(f.service.acknowledge(f.sender, { ...f.identity, path: f.ackPath }).ok).toBe(false)
    expect(fs.existsSync(f.ackPath)).toBe(false)
  })
  it('durably suppresses subsequent ordinary boots and preserves all restore evidence', () => {
    const f = fixture()
    const before = fs.readdirSync(f.stage).map(file => [file, fs.readFileSync(path.join(f.stage, file), 'utf8')])
    f.service.get(f.sender)
    expect(f.service.acknowledge(f.sender, f.identity)).toEqual({ ok: true })
    expect(f.service.acknowledge(f.sender, f.identity)).toEqual({ ok: true })
    const nextBoot = createDatabaseRestoreOutcomeService({ getOutcome: f.getOutcome })
    expect(nextBoot.get({})).toEqual({ ok: true, result: null })
    for (const [file, bytes] of before) expect(fs.readFileSync(path.join(f.stage, file), 'utf8')).toBe(bytes)
  })
  it('retries after crash before acknowledgment and a failed acknowledgment write', () => {
    const f = fixture()
    f.service.get(f.sender)
    expect(createDatabaseRestoreOutcomeService({ getOutcome: f.getOutcome }).get({}).result).not.toBeNull()
    const original = f.owner.writeExclusiveDurable.bind(f.owner)
    const spy = vi.spyOn(f.owner, 'writeExclusiveDurable').mockReturnValueOnce({ ok: false, code: 'SYNC_FAILED' })
    expect(f.service.acknowledge(f.sender, f.identity)).toEqual({ ok: false, code: 'RESTORE_OUTCOME_ACK_FAILED' })
    expect(f.service.get(f.sender).result).not.toBeNull()
    spy.mockImplementation(original)
    expect(f.service.acknowledge(f.sender, f.identity)).toEqual({ ok: true })
  })
  it('handles an uncertain successful write idempotently and never overwrites a foreign acknowledgment', () => {
    const f = fixture()
    f.service.get(f.sender)
    const original = f.owner.writeExclusiveDurable.bind(f.owner)
    vi.spyOn(f.owner, 'writeExclusiveDurable').mockImplementationOnce((...args: any[]) => { original(...args); return { ok: false, code: 'UNCERTAIN' } })
    expect(f.service.acknowledge(f.sender, f.identity).ok).toBe(false)
    expect(f.service.acknowledge(f.sender, f.identity)).toEqual({ ok: true })
    const foreign = JSON.stringify({ ...JSON.parse(fs.readFileSync(f.ackPath, 'utf8')), requestId: randomUUID() })
    fs.writeFileSync(f.ackPath, foreign)
    expect(f.service.get(f.sender).ok).toBe(false)
    expect(f.service.acknowledge(f.sender, f.identity).ok).toBe(false)
    expect(fs.readFileSync(f.ackPath, 'utf8')).toBe(foreign)
  })
  it('rejects forged, secondary and replaced main senders at the IPC boundary', async () => {
    const f = fixture()
    configureSenderValidation({ isDev: true, indexPath: null })
    const main = { id: 301, isDestroyed: () => false }
    const other = { id: 302, isDestroyed: () => false }
    registerTrustedWebContents(main, 'main')
    registerTrustedWebContents(other, 'main')
    let currentWindow = { isDestroyed: () => false, webContents: main }
    const handlers = new Map<string, (...args: any[]) => any>()
    registerDatabaseRestoreOutcomeHandlers({ handle: (name: string, handler: (...args: any[]) => any) => handlers.set(name, handler) }, { getMainWindow: () => currentWindow, getOutcome: f.getOutcome })
    const event = (sender: object) => ({ sender, senderFrame: { parent: null, url: 'http://localhost:5173/' } })
    const get = handlers.get('database-restore-get-outcome')!
    const ack = handlers.get('database-restore-acknowledge-outcome')!
    expect(await get(event({ ...main }))).toEqual({ ok: false, code: 'UNAUTHORIZED' })
    expect(await get(event(other))).toEqual({ ok: false, code: 'UNAUTHORIZED' })
    expect((await get(event(main))).result).not.toBeNull()
    expect(await ack(event(other), f.identity)).toEqual({ ok: false, code: 'UNAUTHORIZED' })
    currentWindow = { isDestroyed: () => false, webContents: other }
    expect(await ack(event(main), f.identity)).toEqual({ ok: false, code: 'UNAUTHORIZED' })
    expect(await ack(event(other), f.identity)).toEqual({ ok: false, code: 'RESTORE_OUTCOME_NOT_DELIVERED' })
    expect(fs.existsSync(f.ackPath)).toBe(false)
  })
})
