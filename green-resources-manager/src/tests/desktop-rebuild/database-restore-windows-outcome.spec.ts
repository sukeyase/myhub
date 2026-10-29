// @vitest-environment node
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const childProcess = require('node:child_process') as any
const { createDatabaseRestoreOutcomeService, registerDatabaseRestoreOutcomeHandlers } = require('../../../electron/services/database-restore-outcome')
const { createDatabaseRestoreWindowsFiles } = require('../../../electron/services/database-restore-windows-files')
const { registerTrustedWebContents, clearTrustedWebContents } = require('../../../electron/utils/trusted-webcontents')
const { configureSenderValidation } = require('../../../electron/utils/validate-sender-frame')
const roots: Array<{ root: string; marker: string; markerValue: string }> = []
const fixturePrefix = 'grm-database-restore-windows-outcome-20261026-'
const WINDOWS_ACK_KIND = 'grm-windows-restore-result-notified'
const LINUX_ACK_KIND = 'grm-owned-restore-result-notified'

function samePath(left: string, right: string): boolean {
  return path.win32.normalize(left).toLowerCase() === path.win32.normalize(right).toLowerCase()
}

function mockAttributeRows(input: string): string {
  const paths = JSON.parse(input) as string[]
  const items = paths.map(filePath => {
    try {
      const stat = fs.lstatSync(filePath, { bigint: true })
      return { state: 1, attributes: stat.isDirectory() ? 0x10 : 0x20 }
    } catch (error: any) {
      if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return { state: 0, attributes: null }
      return { state: 2, attributes: null }
    }
  })
  return JSON.stringify({ version: 1, items })
}

function installMockAttributeBridge(): void {
  vi.spyOn(childProcess, 'spawnSync').mockImplementation((_command: string, _args: string[], options: any) => ({
    pid: 1234,
    output: [],
    stdout: mockAttributeRows(String(options?.input ?? '[]')),
    stderr: '',
    status: 0,
    signal: null,
    error: undefined,
  }))
}

function assertOwnedRoot(item: { root: string; marker: string; markerValue: string }): void {
  const absolute = path.resolve(item.root)
  if (!path.basename(absolute).startsWith(fixturePrefix) || !samePath(path.dirname(absolute), path.resolve(os.tmpdir()))) {
    throw new Error('Refusing cleanup outside the owned Windows outcome fixture root.')
  }
  const rootStat = fs.lstatSync(absolute)
  const markerStat = fs.lstatSync(item.marker)
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || !samePath(fs.realpathSync.native(absolute), absolute) ||
    !markerStat.isFile() || markerStat.isSymbolicLink() || fs.readFileSync(item.marker, 'utf8') !== item.markerValue) {
    throw new Error('The owned Windows outcome fixture identity changed.')
  }
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), fixturePrefix))
  const marker = path.join(root, '.grm-owned-fixture')
  const markerValue = String(randomUUID())
  fs.writeFileSync(marker, markerValue, { flag: 'wx' })
  roots.push({ root, marker, markerValue })
  const stage = path.join(root, 'session')
  fs.mkdirSync(stage)
  fs.writeFileSync(path.join(stage, 'result.json'), JSON.stringify({ kind: 'synthetic-windows-main-ready-result' }), { flag: 'wx' })

  const a1Owner = createDatabaseRestoreWindowsFiles({ rootDirectory: root })
  const owner = { ...a1Owner }
  const onAcknowledged = vi.fn((): any => ({ ok: true }))
  const current = {
    platform: 'win32',
    verification: 'windows-main-ready',
    context: { stage, owner },
    initiatingRequestId: String(randomUUID()),
    requestId: String(randomUUID()),
    outcome: 'restored',
    onAcknowledged,
  }
  const getOutcome = vi.fn(() => current as any)
  const service = createDatabaseRestoreOutcomeService({ getOutcome })
  const sender = {}
  const identity = { initiatingRequestId: current.initiatingRequestId, requestId: current.requestId }
  const ackPath = path.join(stage, 'result-notified.json')
  return { root, stage, owner, current, getOutcome, onAcknowledged, service, sender, identity, ackPath }
}

function seedAcknowledgment(f: ReturnType<typeof fixture>, kind = WINDOWS_ACK_KIND): string {
  const record = { version: 1, kind, initiatingRequestId: f.current.initiatingRequestId, requestId: f.current.requestId, outcome: f.current.outcome }
  const bytes = Buffer.from(JSON.stringify(record))
  const written = f.owner.writeExclusiveFlushed(f.ackPath, bytes)
  expect(written).toMatchObject({ ok: true, fileFlushed: true })
  expect(f.owner.readSmallFile(written.identity)).toMatchObject({ ok: true, bytes })
  return bytes.toString('utf8')
}

describe.runIf(process.platform === 'win32')('Windows restore outcome acknowledgment', () => {
  beforeEach(() => installMockAttributeBridge())

  afterEach(() => {
    vi.restoreAllMocks()
    clearTrustedWebContents()
    for (const item of roots.splice(0)) {
      assertOwnedRoot(item)
      fs.rmSync(item.root, { recursive: true, force: false })
    }
  })

  it.each(['restored', 'rolled-back'])('flushes and reads back the closed Windows %s ACK before retiring the active session', outcome => {
    const f = fixture()
    f.current.outcome = outcome
    expect(f.service.get(f.sender)).toEqual({
      ok: true,
      result: { ...f.identity, outcome, scope: 'database-only' },
    })
    expect(fs.existsSync(f.ackPath)).toBe(false)
    expect(f.onAcknowledged).not.toHaveBeenCalled()

    expect(f.service.acknowledge(f.sender, f.identity)).toEqual({ ok: true })
    const record = JSON.parse(fs.readFileSync(f.ackPath, 'utf8'))
    expect(record).toEqual({
      version: 1,
      kind: WINDOWS_ACK_KIND,
      initiatingRequestId: f.identity.initiatingRequestId,
      requestId: f.identity.requestId,
      outcome,
    })
    expect(f.onAcknowledged).toHaveBeenCalledTimes(1)

    expect(f.service.acknowledge(f.sender, f.identity)).toEqual({ ok: true })
    expect(f.service.get(f.sender)).toEqual({ ok: true, result: null })
    expect(f.onAcknowledged).toHaveBeenCalledTimes(3)
  })

  it('uses a previously flushed ACK to finish retirement after a restart', () => {
    const f = fixture()
    const before = seedAcknowledgment(f)
    const nextBoot = createDatabaseRestoreOutcomeService({ getOutcome: f.getOutcome })

    expect(nextBoot.get({})).toEqual({ ok: true, result: null })
    expect(f.onAcknowledged).toHaveBeenCalledTimes(1)
    expect(fs.readFileSync(f.ackPath, 'utf8')).toBe(before)
  })

  it('keeps ACK delivery bound to the issued sender and rejects the Linux record kind', () => {
    const f = fixture()
    expect(f.service.acknowledge(f.sender, f.identity)).toEqual({ ok: false, code: 'RESTORE_OUTCOME_NOT_DELIVERED' })
    expect(f.service.get(f.sender).result).not.toBeNull()
    expect(f.service.acknowledge({}, f.identity)).toEqual({ ok: false, code: 'RESTORE_OUTCOME_NOT_DELIVERED' })
    expect(f.service.acknowledge(f.sender, { ...f.identity, initiatingRequestId: String(randomUUID()) })).toEqual({ ok: false, code: 'RESTORE_OUTCOME_NOT_DELIVERED' })
    expect(f.service.acknowledge(f.sender, { ...f.identity, requestId: String(randomUUID()) })).toEqual({ ok: false, code: 'RESTORE_OUTCOME_NOT_DELIVERED' })
    expect(fs.existsSync(f.ackPath)).toBe(false)
    expect(f.onAcknowledged).not.toHaveBeenCalled()

    const g = fixture()
    const linuxRecord = seedAcknowledgment(g, LINUX_ACK_KIND)
    expect(g.service.get(g.sender)).toEqual({ ok: false, code: 'RESTORE_OUTCOME_UNAVAILABLE' })
    expect(g.onAcknowledged).not.toHaveBeenCalled()
    expect(fs.readFileSync(g.ackPath, 'utf8')).toBe(linuxRecord)
  })

  it('requires the exact Windows Main-ready projection before exposing an outcome', () => {
    const f = fixture()
    f.getOutcome.mockReturnValue({ ...f.current, platform: 'linux' })
    expect(f.service.get(f.sender)).toEqual({ ok: false, code: 'RESTORE_OUTCOME_UNAVAILABLE' })
    f.getOutcome.mockReturnValue({ ...f.current, verification: 'windows-process-started' })
    expect(f.service.get(f.sender)).toEqual({ ok: false, code: 'RESTORE_OUTCOME_UNAVAILABLE' })
    f.getOutcome.mockReturnValue({ ...f.current, onAcknowledged: undefined })
    expect(f.service.get(f.sender)).toEqual({ ok: false, code: 'RESTORE_OUTCOME_UNAVAILABLE' })
    expect(fs.existsSync(f.ackPath)).toBe(false)
  })

  it('fails closed on Windows IO and retirement errors, then retries retirement without rewriting the ACK', () => {
    const f = fixture()
    const originalWrite = f.owner.writeExclusiveFlushed
    let writeCalls = 0
    vi.spyOn(f.owner, 'writeExclusiveFlushed').mockImplementation((...args: any[]) => {
      writeCalls += 1
      if (writeCalls === 1) return { ok: false, code: 'FLUSH_FAILED' }
      if (writeCalls === 2) return { ok: true, identity: {} }
      return originalWrite(...args)
    })
    expect(f.service.get(f.sender).result).not.toBeNull()
    expect(f.service.acknowledge(f.sender, f.identity)).toEqual({ ok: false, code: 'RESTORE_OUTCOME_ACK_FAILED' })
    expect(f.onAcknowledged).not.toHaveBeenCalled()
    expect(fs.existsSync(f.ackPath)).toBe(false)

    expect(f.service.acknowledge(f.sender, f.identity)).toEqual({ ok: false, code: 'RESTORE_OUTCOME_ACK_FAILED' })
    expect(fs.existsSync(f.ackPath)).toBe(false)
    expect(f.onAcknowledged).not.toHaveBeenCalled()

    vi.spyOn(f.owner, 'readSmallFile').mockReturnValueOnce({ ok: false, code: 'READ_FAILED' })
    expect(f.service.acknowledge(f.sender, f.identity)).toEqual({ ok: false, code: 'RESTORE_OUTCOME_ACK_FAILED' })
    expect(fs.existsSync(f.ackPath)).toBe(true)
    expect(f.onAcknowledged).not.toHaveBeenCalled()

    f.onAcknowledged.mockReturnValueOnce({ ok: false, code: 'RETIRE_FAILED' }).mockReturnValue({ ok: true })
    expect(f.service.acknowledge(f.sender, f.identity)).toEqual({ ok: false, code: 'RESTORE_OUTCOME_ACK_FAILED' })
    const persisted = fs.readFileSync(f.ackPath, 'utf8')
    expect(JSON.parse(persisted).kind).toBe(WINDOWS_ACK_KIND)
    expect(f.service.acknowledge(f.sender, f.identity)).toEqual({ ok: true })
    expect(fs.readFileSync(f.ackPath, 'utf8')).toBe(persisted)
    expect(writeCalls).toBe(3)
    expect(f.onAcknowledged).toHaveBeenCalledTimes(2)
  })

  it('keeps the existing main-window and main-role authorization at the IPC boundary', async () => {
    const f = fixture()
    configureSenderValidation({ isDev: true, indexPath: null })
    const main = { id: 501, isDestroyed: () => false }
    const otherMain = { id: 502, isDestroyed: () => false }
    const settings = { id: 503, isDestroyed: () => false }
    registerTrustedWebContents(main, 'main')
    registerTrustedWebContents(otherMain, 'main')
    registerTrustedWebContents(settings, 'settings')
    let currentWindow = { isDestroyed: () => false, webContents: main }
    const handlers = new Map<string, (...args: any[]) => any>()
    registerDatabaseRestoreOutcomeHandlers(
      { handle: (name: string, handler: (...args: any[]) => any) => handlers.set(name, handler) },
      { getMainWindow: () => currentWindow, getOutcome: f.getOutcome },
    )
    const event = (sender: object) => ({ sender, senderFrame: { parent: null, url: 'http://localhost:5173/' } })
    const get = handlers.get('database-restore-get-outcome')!
    const ack = handlers.get('database-restore-acknowledge-outcome')!

    expect(await get(event(otherMain))).toEqual({ ok: false, code: 'UNAUTHORIZED' })
    expect(await get(event(settings))).toEqual({ ok: false, code: 'UNAUTHORIZED' })
    expect((await get(event(main))).result).not.toBeNull()
    expect(await ack(event(otherMain), f.identity)).toEqual({ ok: false, code: 'UNAUTHORIZED' })
    expect(await ack(event(settings), f.identity)).toEqual({ ok: false, code: 'UNAUTHORIZED' })
    currentWindow = { isDestroyed: () => false, webContents: otherMain }
    expect(await ack(event(main), f.identity)).toEqual({ ok: false, code: 'UNAUTHORIZED' })
    expect(await ack(event(otherMain), f.identity)).toEqual({ ok: false, code: 'RESTORE_OUTCOME_NOT_DELIVERED' })
    expect(fs.existsSync(f.ackPath)).toBe(false)
  })
})
