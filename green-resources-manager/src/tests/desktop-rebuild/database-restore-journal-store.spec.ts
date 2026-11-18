// @vitest-environment node
import { createRequire } from 'node:module'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ChildProcess } from 'node:child_process'
import type { PathLike } from 'node:fs'

type Phase = 'prepared' | 'original-moved' | 'candidate-installed' | 'committed' | 'rolled-back'
type JournalRecord = {
  formatVersion: 1
  scope: 'database-only-restore-journal'
  requestId: string
  phase: Phase
  revision: number
}
type ExpectedRecord = Pick<JournalRecord, 'requestId' | 'phase' | 'revision'>
type RecordDecision =
  | {
      ok: true
      journal: JournalRecord
      verification: 'database-only-journal-record-pair'
      restoreReady: false
    }
  | { ok: false; code: string }
type EncodeDecision =
  | {
      ok: true
      text: string
      verification: 'database-only-journal-record-encoded'
      restoreReady: false
    }
  | { ok: false; code: string }
type DecodeDecision =
  | {
      ok: true
      journal: JournalRecord
      verification: 'database-only-journal-record-decoded'
      restoreReady: false
    }
  | { ok: false; code: string }
type StoreDecision =
  | {
      ok: true
      journal: JournalRecord
      verification:
        | 'database-only-journal-checkpoint-written'
        | 'database-only-journal-checkpoint-read'
      restoreReady: false
    }
  | { ok: false; code: string }

const require = createRequire(import.meta.url)
const fs = require('node:fs') as typeof import('node:fs')
const os = require('node:os') as typeof import('node:os')
const path = require('node:path') as typeof import('node:path')
const { spawn } = require('node:child_process') as typeof import('node:child_process')
const {
  writeDatabaseRestoreJournalCheckpoint,
  readDatabaseRestoreJournalCheckpoint,
} = require('../../../electron/services/database-restore-journal-store') as {
  writeDatabaseRestoreJournalCheckpoint: (input: unknown) => StoreDecision
  readDatabaseRestoreJournalCheckpoint: (input: unknown) => StoreDecision
}
const { validateDatabaseRestoreJournalRecordPair } = require(
  '../../../electron/services/database-restore-journal-record',
) as {
  validateDatabaseRestoreJournalRecordPair: (input: unknown) => RecordDecision
}
const {
  encodeDatabaseRestoreJournalRecord,
  decodeDatabaseRestoreJournalRecord,
} = require('../../../electron/services/database-restore-journal-codec') as {
  encodeDatabaseRestoreJournalRecord: (journal: unknown, expected: unknown) => EncodeDecision
  decodeDatabaseRestoreJournalRecord: (text: unknown, expected: unknown) => DecodeDecision
}

const TASK_ID = '01a121e4-4111-7411-9ac8-9fe708dcd471'
const FIXTURE_PREFIX = 'restore-journal-store-20261010-' + TASK_ID + '-'
const FIXTURE_PARENT = path.resolve(os.tmpdir())

const ID_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ID_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const ID_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const ID_D = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const ID_E = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const ID_F = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
const CANONICAL_A =
  '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}'
const CANONICAL_ORIGINAL_MOVED =
  '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"original-moved","revision":1}'
const CANONICAL_B =
  '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","phase":"prepared","revision":0}'
const JOURNAL_A: JournalRecord = {
  formatVersion: 1,
  scope: 'database-only-restore-journal',
  requestId: ID_A,
  phase: 'prepared',
  revision: 0,
}
const EXPECTED_A: ExpectedRecord = { requestId: ID_A, phase: 'prepared', revision: 0 }

const originalOpenSync = fs.openSync
const originalCloseSync = fs.closeSync
const originalWriteSync = fs.writeSync
const originalReadSync = fs.readSync
const originalFsyncSync = fs.fsyncSync
let fixtureRoot = ''
let ownedFds = new Map<number, string>()
let fixtureOpenCalls: string[] = []
let ownedChildren: ChildProcess[] = []

describe('database restore journal checkpoint public store', () => {
  beforeEach(() => {
    fs.openSync = originalOpenSync
    fs.closeSync = originalCloseSync
    fs.writeSync = originalWriteSync
    fs.readSync = originalReadSync
    fs.fsyncSync = originalFsyncSync

    fixtureRoot = path.resolve(fs.mkdtempSync(path.join(FIXTURE_PARENT, FIXTURE_PREFIX)))
    const ownershipText = JSON.stringify({ taskId: TASK_ID, fixtureRoot })
    fs.writeFileSync(path.join(fixtureRoot, 'ownership.json'), ownershipText, { flag: 'wx' })
    fs.mkdirSync(path.join(fixtureRoot, 'checkpoints'))
    ownedFds = new Map<number, string>()
    fixtureOpenCalls = []
    ownedChildren = []

    fs.openSync = ((
      file: PathLike,
      flags: string | number,
      mode?: number | string | null,
    ): number => {
      const fd =
        mode === undefined
          ? originalOpenSync(file, flags)
          : originalOpenSync(file, flags, mode)
      if (typeof file === 'string') {
        const absolute = path.resolve(file)
        if (absolute === fixtureRoot || absolute.startsWith(fixtureRoot + path.sep)) {
          ownedFds.set(fd, absolute)
          fixtureOpenCalls.push(absolute)
        }
      }
      return fd
    }) as typeof fs.openSync
    fs.closeSync = ((fd: number): void => {
      if (!ownedFds.has(fd)) {
        originalCloseSync(fd)
        return
      }
      try {
        originalCloseSync(fd)
      } finally {
        ownedFds.delete(fd)
      }
    }) as typeof fs.closeSync
  })

  afterEach(async () => {
    const childrenToStop = ownedChildren.filter(
      (child) => child.exitCode === null && child.signalCode === null,
    )
    for (const child of childrenToStop) child.kill('SIGKILL')
    await Promise.all(
      childrenToStop.map(
        (child) =>
          new Promise<void>((resolve) => {
            if (child.exitCode !== null || child.signalCode !== null) {
              resolve()
              return
            }
            child.once('exit', () => resolve())
          }),
      ),
    )

    fs.openSync = originalOpenSync
    fs.closeSync = originalCloseSync
    fs.writeSync = originalWriteSync
    fs.readSync = originalReadSync
    fs.fsyncSync = originalFsyncSync

    const leakedFds = [...ownedFds.keys()]
    for (const fd of leakedFds) {
      try {
        originalCloseSync(fd)
      } catch {
        // The test still records the descriptor as leaked below.
      } finally {
        ownedFds.delete(fd)
      }
    }

    if (fixtureRoot !== '') {
      const absoluteFixture = path.resolve(fixtureRoot)
      expect(path.dirname(absoluteFixture)).toBe(path.resolve(FIXTURE_PARENT))
      expect(path.basename(absoluteFixture).startsWith(FIXTURE_PREFIX)).toBe(true)
      expect(fs.readFileSync(path.join(absoluteFixture, 'ownership.json'), 'utf8')).toBe(
        JSON.stringify({ taskId: TASK_ID, fixtureRoot: absoluteFixture }),
      )
      fs.rmSync(absoluteFixture, { recursive: true })
      fixtureRoot = ''
    }

    expect(leakedFds).toEqual([])
  })

  it('uses the real record and codec with the public store for an independent false-ready round trip', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const slot = path.join(root, ID_A + '.r0.json')
    expect(validateDatabaseRestoreJournalRecordPair({
      journal: JOURNAL_A,
      expected: EXPECTED_A,
    })).toEqual({
      ok: true,
      journal: JOURNAL_A,
      verification: 'database-only-journal-record-pair',
      restoreReady: false,
    })
    expect(encodeDatabaseRestoreJournalRecord(JOURNAL_A, EXPECTED_A)).toEqual({
      ok: true,
      text: CANONICAL_A,
      verification: 'database-only-journal-record-encoded',
      restoreReady: false,
    })
    expect(decodeDatabaseRestoreJournalRecord(CANONICAL_A, EXPECTED_A)).toEqual({
      ok: true,
      journal: JOURNAL_A,
      verification: 'database-only-journal-record-decoded',
      restoreReady: false,
    })
    const write = writeDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      journal: JOURNAL_A,
      expected: EXPECTED_A,
    })
    expect(write).toEqual({
      ok: true,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'prepared',
        revision: 0,
      },
      verification: 'database-only-journal-checkpoint-written',
      restoreReady: false,
    })
    expect(fs.readFileSync(slot, 'utf8')).toBe(CANONICAL_A)
    expect(write.ok && write.journal).not.toBe(JOURNAL_A)

    const read = readDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      expected: EXPECTED_A,
    })
    expect(read).toEqual({
      ok: true,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'prepared',
        revision: 0,
      },
      verification: 'database-only-journal-checkpoint-read',
      restoreReady: false,
    })
    expect(read.ok && read.journal).not.toBe(write.ok && write.journal)
  })

  it('round-trips each of the seven hand-written legal phase and revision states', () => {
    const rows: ReadonlyArray<{ journal: JournalRecord; expected: ExpectedRecord; text: string }> = [
      {
        journal: { formatVersion: 1, scope: 'database-only-restore-journal', requestId: ID_A, phase: 'prepared', revision: 0 },
        expected: { requestId: ID_A, phase: 'prepared', revision: 0 },
        text: CANONICAL_A,
      },
      {
        journal: { formatVersion: 1, scope: 'database-only-restore-journal', requestId: ID_A, phase: 'original-moved', revision: 1 },
        expected: { requestId: ID_A, phase: 'original-moved', revision: 1 },
        text: '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"original-moved","revision":1}',
      },
      {
        journal: { formatVersion: 1, scope: 'database-only-restore-journal', requestId: ID_A, phase: 'candidate-installed', revision: 2 },
        expected: { requestId: ID_A, phase: 'candidate-installed', revision: 2 },
        text: '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"candidate-installed","revision":2}',
      },
      {
        journal: { formatVersion: 1, scope: 'database-only-restore-journal', requestId: ID_A, phase: 'committed', revision: 3 },
        expected: { requestId: ID_A, phase: 'committed', revision: 3 },
        text: '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"committed","revision":3}',
      },
      {
        journal: { formatVersion: 1, scope: 'database-only-restore-journal', requestId: ID_A, phase: 'rolled-back', revision: 1 },
        expected: { requestId: ID_A, phase: 'rolled-back', revision: 1 },
        text: '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"rolled-back","revision":1}',
      },
      {
        journal: { formatVersion: 1, scope: 'database-only-restore-journal', requestId: ID_A, phase: 'rolled-back', revision: 2 },
        expected: { requestId: ID_A, phase: 'rolled-back', revision: 2 },
        text: '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"rolled-back","revision":2}',
      },
      {
        journal: { formatVersion: 1, scope: 'database-only-restore-journal', requestId: ID_A, phase: 'rolled-back', revision: 3 },
        expected: { requestId: ID_A, phase: 'rolled-back', revision: 3 },
        text: '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"rolled-back","revision":3}',
      },
    ]

    for (const [index, row] of rows.entries()) {
      const root = path.join(fixtureRoot, 'state-' + index)
      fs.mkdirSync(root)
      const write = writeDatabaseRestoreJournalCheckpoint({
        journalDirectory: root,
        journal: row.journal,
        expected: row.expected,
      })
      expect(write).toEqual({
        ok: true,
        journal: row.journal,
        verification: 'database-only-journal-checkpoint-written',
        restoreReady: false,
      })
      const slot = path.join(root, ID_A + '.r' + row.expected.revision + '.json')
      expect(fs.readFileSync(slot, 'utf8')).toBe(row.text)
      expect(
        readDatabaseRestoreJournalCheckpoint({ journalDirectory: root, expected: row.expected }),
      ).toEqual({
        ok: true,
        journal: row.journal,
        verification: 'database-only-journal-checkpoint-read',
        restoreReady: false,
      })
    }
  })

  it('keeps revisions in separate exclusive slots and leaves every older byte unchanged', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const rows: ReadonlyArray<{ journal: JournalRecord; expected: ExpectedRecord; text: string }> = [
      {
        journal: { formatVersion: 1, scope: 'database-only-restore-journal', requestId: ID_A, phase: 'prepared', revision: 0 },
        expected: { requestId: ID_A, phase: 'prepared', revision: 0 },
        text: CANONICAL_A,
      },
      {
        journal: { formatVersion: 1, scope: 'database-only-restore-journal', requestId: ID_A, phase: 'original-moved', revision: 1 },
        expected: { requestId: ID_A, phase: 'original-moved', revision: 1 },
        text: '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"original-moved","revision":1}',
      },
      {
        journal: { formatVersion: 1, scope: 'database-only-restore-journal', requestId: ID_A, phase: 'candidate-installed', revision: 2 },
        expected: { requestId: ID_A, phase: 'candidate-installed', revision: 2 },
        text: '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"candidate-installed","revision":2}',
      },
      {
        journal: { formatVersion: 1, scope: 'database-only-restore-journal', requestId: ID_A, phase: 'committed', revision: 3 },
        expected: { requestId: ID_A, phase: 'committed', revision: 3 },
        text: '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"committed","revision":3}',
      },
    ]
    const snapshots: Buffer[] = []

    for (const row of rows) {
      const result = writeDatabaseRestoreJournalCheckpoint({
        journalDirectory: root,
        journal: row.journal,
        expected: row.expected,
      })
      expect(result).toEqual({
        ok: true,
        journal: row.journal,
        verification: 'database-only-journal-checkpoint-written',
        restoreReady: false,
      })
      const slot = path.join(root, ID_A + '.r' + row.expected.revision + '.json')
      const bytes = fs.readFileSync(slot)
      expect(bytes.toString('utf8')).toBe(row.text)
      snapshots.push(Buffer.from(bytes))
    }

    expect(writeDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'rolled-back',
        revision: 1,
      },
      expected: { requestId: ID_A, phase: 'rolled-back', revision: 1 },
    })).toEqual({ ok: false, code: 'RESTORE_JOURNAL_CHECKPOINT_ALREADY_EXISTS' })
    expect(fs.readFileSync(path.join(root, ID_A + '.r1.json'))).toEqual(snapshots[1])
    expect(readDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      expected: { requestId: ID_A, phase: 'rolled-back', revision: 1 },
    })).toEqual({ ok: false, code: 'RESTORE_JOURNAL_MISMATCH' })

    for (const [index, row] of rows.entries()) {
      const slot = path.join(root, ID_A + '.r' + row.expected.revision + '.json')
      expect(fs.readFileSync(slot)).toEqual(snapshots[index])
      expect(
        readDatabaseRestoreJournalCheckpoint({ journalDirectory: root, expected: row.expected }),
      ).toEqual({
        ok: true,
        journal: row.journal,
        verification: 'database-only-journal-checkpoint-read',
        restoreReady: false,
      })
    }
    const firstRead = readDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      expected: rows[0].expected,
    })
    const secondRead = readDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      expected: rows[0].expected,
    })
    expect(firstRead.ok).toBe(true)
    expect(secondRead.ok).toBe(true)
    if (firstRead.ok && secondRead.ok) {
      expect(firstRead.journal).not.toBe(secondRead.journal)
    }
  })

  it('derives independent slots for two request IDs in the same ordinary directory', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const journalA = JOURNAL_A
    const expectedA = EXPECTED_A
    const journalB: JournalRecord = {
      formatVersion: 1,
      scope: 'database-only-restore-journal',
      requestId: ID_B,
      phase: 'prepared',
      revision: 0,
    }
    const expectedB: ExpectedRecord = { requestId: ID_B, phase: 'prepared', revision: 0 }
    expect(writeDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      journal: journalA,
      expected: expectedA,
    })).toEqual({
      ok: true,
      journal: journalA,
      verification: 'database-only-journal-checkpoint-written',
      restoreReady: false,
    })
    expect(writeDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      journal: journalB,
      expected: expectedB,
    })).toEqual({
      ok: true,
      journal: journalB,
      verification: 'database-only-journal-checkpoint-written',
      restoreReady: false,
    })

    const slotA = path.join(root, ID_A + '.r0.json')
    const slotB = path.join(root, ID_B + '.r0.json')
    expect(fs.readFileSync(slotA, 'utf8')).toBe(CANONICAL_A)
    expect(fs.readFileSync(slotB, 'utf8')).toBe(
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","phase":"prepared","revision":0}',
    )
    expect(readDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      expected: expectedA,
    })).toEqual({
      ok: true,
      journal: journalA,
      verification: 'database-only-journal-checkpoint-read',
      restoreReady: false,
    })
    expect(readDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      expected: expectedB,
    })).toEqual({
      ok: true,
      journal: journalB,
      verification: 'database-only-journal-checkpoint-read',
      restoreReady: false,
    })
  })

  it('refuses every existing slot shape without modifying or replacing it', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const first = writeDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      journal: JOURNAL_A,
      expected: EXPECTED_A,
    })
    expect(first.ok).toBe(true)
    const firstSlot = path.join(root, ID_A + '.r0.json')
    const firstBytes = fs.readFileSync(firstSlot)
    expect(writeDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      journal: JOURNAL_A,
      expected: EXPECTED_A,
    })).toEqual({ ok: false, code: 'RESTORE_JOURNAL_CHECKPOINT_ALREADY_EXISTS' })
    expect(fs.readFileSync(firstSlot)).toEqual(firstBytes)

    const rows: ReadonlyArray<{ id: string; bytes: Buffer; directory: boolean }> = [
      { id: ID_B, bytes: Buffer.alloc(0), directory: false },
      { id: ID_C, bytes: Buffer.from('partial'), directory: false },
      { id: ID_D, bytes: Buffer.from('{"unknown":true}'), directory: false },
      { id: ID_E, bytes: Buffer.alloc(0), directory: true },
    ]
    for (const row of rows) {
      const slot = path.join(root, row.id + '.r0.json')
      if (row.directory) fs.mkdirSync(slot)
      else fs.writeFileSync(slot, row.bytes, { flag: 'wx' })
      const journal: JournalRecord = {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: row.id,
        phase: 'prepared',
        revision: 0,
      }
      const expected: ExpectedRecord = { requestId: row.id, phase: 'prepared', revision: 0 }
      expect(writeDatabaseRestoreJournalCheckpoint({
        journalDirectory: root,
        journal,
        expected,
      })).toEqual({ ok: false, code: 'RESTORE_JOURNAL_CHECKPOINT_ALREADY_EXISTS' })
      if (row.directory) expect(fs.lstatSync(slot).isDirectory()).toBe(true)
      else expect(fs.readFileSync(slot)).toEqual(row.bytes)
    }
  })

  it('rejects malformed outer arguments without invoking getters or opening a slot', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    let getterCalls = 0
    const accessor = Object.defineProperties(
      {},
      {
        journalDirectory: { enumerable: true, get: () => { getterCalls += 1; return root } },
        journal: { enumerable: true, value: JOURNAL_A },
        expected: { enumerable: true, value: EXPECTED_A },
      },
    )
    const symbolExtra = { journalDirectory: root, journal: JOURNAL_A, expected: EXPECTED_A }
    Object.defineProperty(symbolExtra, Symbol('extra'), { enumerable: true, value: true })
    const nonenumerable = { journal: JOURNAL_A, expected: EXPECTED_A }
    Object.defineProperty(nonenumerable, 'journalDirectory', { enumerable: false, value: root })
    class ClassInput {
      journalDirectory = root
      journal = JOURNAL_A
      expected = EXPECTED_A
    }
    const extra = { journalDirectory: root, journal: JOURNAL_A, expected: EXPECTED_A, extra: true }
    const missing = { journalDirectory: root, expected: EXPECTED_A }
    const reflectionThrow = new Proxy(
      {},
      {
        ownKeys: () => { throw new Error('owned reflection trap') },
      },
    )
    const inputs: unknown[] = [
      accessor,
      symbolExtra,
      nonenumerable,
      new ClassInput(),
      extra,
      missing,
      reflectionThrow,
      null,
      [],
      new String(root),
    ]
    for (const input of inputs) {
      expect(writeDatabaseRestoreJournalCheckpoint(input)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_CHECKPOINT_ARGUMENT',
      })
    }
    const readAccessor = Object.defineProperties(
      {},
      {
        journalDirectory: { enumerable: true, get: () => { getterCalls += 1; return root } },
        expected: { enumerable: true, value: EXPECTED_A },
      },
    )
    const readSymbolExtra = { journalDirectory: root, expected: EXPECTED_A }
    Object.defineProperty(readSymbolExtra, Symbol('extra'), { enumerable: true, value: true })
    const readNonenumerable = { expected: EXPECTED_A }
    Object.defineProperty(readNonenumerable, 'journalDirectory', { enumerable: false, value: root })
    class ReadClassInput {
      journalDirectory = root
      expected = EXPECTED_A
    }
    const readExtra = { journalDirectory: root, expected: EXPECTED_A, extra: true }
    const readMissing = { journalDirectory: root }
    const readReflectionThrow = new Proxy(
      {},
      {
        ownKeys: () => { throw new Error('owned read reflection trap') },
      },
    )
    const readInputs: unknown[] = [
      readAccessor,
      readSymbolExtra,
      readNonenumerable,
      new ReadClassInput(),
      readExtra,
      readMissing,
      readReflectionThrow,
      null,
      [],
      new String(root),
    ]
    for (const input of readInputs) {
      expect(readDatabaseRestoreJournalCheckpoint(input)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_CHECKPOINT_ARGUMENT',
      })
    }
    expect(getterCalls).toBe(0)

    let coercionCalls = 0
    const coercionProbe = {
      toString: () => { coercionCalls += 1; return root },
      valueOf: () => { coercionCalls += 1; return root },
    }
    expect(writeDatabaseRestoreJournalCheckpoint({
      journalDirectory: coercionProbe,
      journal: JOURNAL_A,
      expected: EXPECTED_A,
    })).toEqual({ ok: false, code: 'INVALID_RESTORE_JOURNAL_CHECKPOINT_ARGUMENT' })
    expect(readDatabaseRestoreJournalCheckpoint({
      journalDirectory: coercionProbe,
      expected: EXPECTED_A,
    })).toEqual({ ok: false, code: 'INVALID_RESTORE_JOURNAL_CHECKPOINT_ARGUMENT' })
    expect(coercionCalls).toBe(0)
    expect(fixtureOpenCalls).toEqual([])
    expect(fs.readdirSync(root)).toEqual([])
  })

  it('validates record pairs before writing and never derives expected identity from a slot name', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const invalidInputs: ReadonlyArray<{ journal: unknown; expected: unknown; code: string }> = [
      {
        journal: { formatVersion: 1, scope: 'database-only-restore-journal', requestId: 'bad', phase: 'prepared', revision: 0 },
        expected: EXPECTED_A,
        code: 'INVALID_RESTORE_JOURNAL_RECORD',
      },
      {
        journal: { formatVersion: 1, scope: 'database-only-restore-journal', requestId: ID_A, phase: 'future-phase', revision: 0 },
        expected: EXPECTED_A,
        code: 'INVALID_RESTORE_JOURNAL_RECORD',
      },
      {
        journal: { formatVersion: 1, scope: 'database-only-restore-journal', requestId: ID_A, phase: 'prepared', revision: 1 },
        expected: { requestId: ID_A, phase: 'prepared', revision: 1 },
        code: 'INVALID_RESTORE_JOURNAL_RECORD',
      },
      {
        journal: JOURNAL_A,
        expected: { requestId: ID_A, phase: 'future-phase', revision: 0 },
        code: 'INVALID_RESTORE_JOURNAL_RECORD',
      },
      {
        journal: JOURNAL_A,
        expected: { requestId: 'bad', phase: 'prepared', revision: 0 },
        code: 'INVALID_RESTORE_JOURNAL_RECORD',
      },
      {
        journal: JOURNAL_A,
        expected: { requestId: ID_B, phase: 'prepared', revision: 0 },
        code: 'RESTORE_JOURNAL_MISMATCH',
      },
      {
        journal: JOURNAL_A,
        expected: { requestId: ID_A, phase: 'candidate-installed', revision: 2 },
        code: 'RESTORE_JOURNAL_MISMATCH',
      },
    ]
    for (const row of invalidInputs) {
      expect(writeDatabaseRestoreJournalCheckpoint({
        journalDirectory: root,
        journal: row.journal,
        expected: row.expected,
      })).toEqual({ ok: false, code: row.code })
      expect(fs.readdirSync(root)).toEqual([])
    }

    const otherIdText =
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","phase":"prepared","revision":0}'
    const expectedPath = path.join(root, ID_A + '.r0.json')
    fs.writeFileSync(expectedPath, otherIdText, { flag: 'wx' })
    expect(readDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      expected: EXPECTED_A,
    })).toEqual({ ok: false, code: 'RESTORE_JOURNAL_MISMATCH' })

    const otherPhasePath = path.join(root, ID_A + '.r1.json')
    fs.writeFileSync(
      otherPhasePath,
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"original-moved","revision":1}',
      { flag: 'wx' },
    )
    expect(readDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      expected: { requestId: ID_A, phase: 'rolled-back', revision: 1 },
    })).toEqual({ ok: false, code: 'RESTORE_JOURNAL_MISMATCH' })
  })

  it('rejects invalid or absent roots and never creates a fallback directory', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const missingRoot = path.join(fixtureRoot, 'never-created')
    const ordinaryFile = path.join(fixtureRoot, 'not-a-directory')
    fs.writeFileSync(ordinaryFile, 'preserve')
    const invalidRoots = [
      'relative-root',
      root.replace(/\\/g, '/'),
      root + ':stream',
      '\\\\server\\share\\restore',
      '\\\\.\\C:\\restore',
      '\\\\?\\C:\\restore',
    ]
    for (const journalDirectory of invalidRoots) {
      expect(readDatabaseRestoreJournalCheckpoint({
        journalDirectory,
        expected: EXPECTED_A,
      })).toEqual({ ok: false, code: 'RESTORE_JOURNAL_DIRECTORY_INVALID' })
    }
    expect(readDatabaseRestoreJournalCheckpoint({
      journalDirectory: missingRoot,
      expected: EXPECTED_A,
    })).toEqual({ ok: false, code: 'RESTORE_JOURNAL_DIRECTORY_INVALID' })
    expect(fs.existsSync(missingRoot)).toBe(false)
    expect(readDatabaseRestoreJournalCheckpoint({
      journalDirectory: ordinaryFile,
      expected: EXPECTED_A,
    })).toEqual({ ok: false, code: 'RESTORE_JOURNAL_DIRECTORY_INVALID' })
    expect(fs.readFileSync(ordinaryFile, 'utf8')).toBe('preserve')
  })

  it('rejects directory slots and real multi-link files as invalid without symlink fixtures', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const directorySlot = path.join(root, ID_A + '.r0.json')
    fs.mkdirSync(directorySlot)
    expect(readDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      expected: EXPECTED_A,
    })).toEqual({ ok: false, code: 'RESTORE_JOURNAL_FILE_INVALID' })

    const hardlinkRoot = path.join(fixtureRoot, 'hardlink-root')
    fs.mkdirSync(hardlinkRoot)
    const source = path.join(hardlinkRoot, 'source.json')
    const hardlink = path.join(hardlinkRoot, ID_B + '.r0.json')
    fs.writeFileSync(source, CANONICAL_A, { flag: 'wx' })
    fs.linkSync(source, hardlink)
    expect(fs.lstatSync(hardlink).nlink).toBe(2)
    expect(readDatabaseRestoreJournalCheckpoint({
      journalDirectory: hardlinkRoot,
      expected: { requestId: ID_B, phase: 'prepared', revision: 0 },
    })).toEqual({ ok: false, code: 'RESTORE_JOURNAL_FILE_INVALID' })
  })

  it('enforces the 1-to-8192-byte file bound independently from the 2048-character codec bound', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const empty = path.join(root, ID_A + '.r0.json')
    const oversized = path.join(root, ID_B + '.r0.json')
    const codecOversized = path.join(root, ID_C + '.r0.json')
    fs.writeFileSync(empty, Buffer.alloc(0), { flag: 'wx' })
    fs.writeFileSync(oversized, Buffer.alloc(8193, 0x20), { flag: 'wx' })
    fs.writeFileSync(codecOversized, Buffer.alloc(8192, 0x20), { flag: 'wx' })
    expect(readDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      expected: EXPECTED_A,
    })).toEqual({ ok: false, code: 'RESTORE_JOURNAL_FILE_INVALID' })
    expect(readDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      expected: { requestId: ID_B, phase: 'prepared', revision: 0 },
    })).toEqual({ ok: false, code: 'RESTORE_JOURNAL_FILE_INVALID' })
    expect(readDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      expected: { requestId: ID_C, phase: 'prepared', revision: 0 },
    })).toEqual({ ok: false, code: 'INVALID_RESTORE_JOURNAL_JSON' })
    expect(fs.statSync(oversized).size).toBe(8193)
    expect(fs.statSync(codecOversized).size).toBe(8192)
  })

  it('decodes reordered escaped JSON at exactly 2048 characters and preserves the source file', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const slot = path.join(root, ID_A + '.r0.json')
    const reordered =
      ' \r\n{"revision":0,"phase":"pre\\u0070ared","requestId":"\\u0061aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","scope":"database-only-restore-journal","formatVersion":1}\t '
    const exactLimit = reordered + ' '.repeat(2048 - reordered.length)
    expect(exactLimit.length).toBe(2048)
    fs.writeFileSync(slot, exactLimit, { encoding: 'utf8', flag: 'wx' })
    const before = fs.readFileSync(slot)
    const result = readDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      expected: EXPECTED_A,
    })
    expect(result).toEqual({
      ok: true,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'prepared',
        revision: 0,
      },
      verification: 'database-only-journal-checkpoint-read',
      restoreReady: false,
    })
    expect(fs.readFileSync(slot)).toEqual(before)
  })

  it('preserves a real UTF-8 BOM for the codec and rejects malformed UTF-8 bytes', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const bomSlot = path.join(root, ID_A + '.r0.json')
    const invalidSlot = path.join(root, ID_B + '.r0.json')
    fs.writeFileSync(
      bomSlot,
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(CANONICAL_A, 'utf8')]),
      { flag: 'wx' },
    )
    fs.writeFileSync(invalidSlot, Buffer.from([0xc3, 0x28]), { flag: 'wx' })
    expect(readDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      expected: EXPECTED_A,
    })).toEqual({ ok: false, code: 'INVALID_RESTORE_JOURNAL_JSON' })
    expect(readDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      expected: { requestId: ID_B, phase: 'prepared', revision: 0 },
    })).toEqual({ ok: false, code: 'INVALID_RESTORE_JOURNAL_ENCODING' })
    expect(fs.readFileSync(bomSlot).subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]))
  })

  it('keeps malformed JSON, duplicate keys, unknown tokens, and invalid records closed', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const invalidTexts = [
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0,"requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","request\\u0049d":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0,"extra":1}',
      CANONICAL_A + ' false',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"candidate-installed","revision":0}',
      '{"__proto__":{"polluted":true},"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}',
    ]
    for (const [index, text] of invalidTexts.entries()) {
      const id = [ID_A, ID_B, ID_C, ID_D, ID_E, ID_F][index]
      fs.writeFileSync(path.join(root, id + '.r0.json'), text, { encoding: 'utf8', flag: 'wx' })
      const expected: ExpectedRecord = { requestId: id, phase: 'prepared', revision: 0 }
      const result = readDatabaseRestoreJournalCheckpoint({ journalDirectory: root, expected })
      expect(result).toEqual({
        ok: false,
        code: index === 4 ? 'INVALID_RESTORE_JOURNAL_RECORD' : 'INVALID_RESTORE_JOURNAL_JSON',
      })
      expect(Object.prototype.hasOwnProperty.call({}, 'polluted')).toBe(false)
      expect(Object.keys(result)).toEqual(['ok', 'code'])
    }
  })

  it('completes real short writes by delegating each bounded write to the target descriptor', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const slot = path.join(root, ID_A + '.r0.json')
    let targetCalls = 0
    const baseWrite = fs.writeSync
    fs.writeSync = ((fd: number, buffer: Uint8Array, offset: number, length: number, position?: number | null): number => {
      if (ownedFds.get(fd) === slot) {
        targetCalls += 1
        return originalWriteSync(fd, buffer, offset, Math.min(length, 3), position)
      }
      return baseWrite(fd, buffer, offset, length, position)
    }) as typeof fs.writeSync
    let result: StoreDecision
    try {
      result = writeDatabaseRestoreJournalCheckpoint({
        journalDirectory: root,
        journal: JOURNAL_A,
        expected: EXPECTED_A,
      })
    } finally {
      fs.writeSync = baseWrite
    }
    expect(result!).toEqual({
      ok: true,
      journal: JOURNAL_A,
      verification: 'database-only-journal-checkpoint-written',
      restoreReady: false,
    })
    expect(targetCalls).toBeGreaterThan(1)
    expect(fs.readFileSync(slot, 'utf8')).toBe(CANONICAL_A)
    expect(ownedFds.size).toBe(0)
  })

  it('rejects zero, negative, fractional, and over-remaining write counts without rearming slots', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const rows: ReadonlyArray<{ id: string; returned: 'zero' | 'negative' | 'fractional' | 'over' }> = [
      { id: ID_A, returned: 'zero' },
      { id: ID_B, returned: 'negative' },
      { id: ID_C, returned: 'fractional' },
      { id: ID_D, returned: 'over' },
    ]
    for (const row of rows) {
      const slot = path.join(root, row.id + '.r0.json')
      let targetCalls = 0
      const baseWrite = fs.writeSync
      fs.writeSync = ((fd: number, buffer: Uint8Array, offset: number, length: number, position?: number | null): number => {
        if (ownedFds.get(fd) === slot) {
          targetCalls += 1
          if (row.returned === 'zero') return 0
          if (row.returned === 'negative') return -1
          if (row.returned === 'fractional') return 0.5
          return length + 1
        }
        return baseWrite(fd, buffer, offset, length, position)
      }) as typeof fs.writeSync
      let result: StoreDecision
      try {
        const journal: JournalRecord = {
          formatVersion: 1,
          scope: 'database-only-restore-journal',
          requestId: row.id,
          phase: 'prepared',
          revision: 0,
        }
        const expected: ExpectedRecord = { requestId: row.id, phase: 'prepared', revision: 0 }
        result = writeDatabaseRestoreJournalCheckpoint({ journalDirectory: root, journal, expected })
      } finally {
        fs.writeSync = baseWrite
      }
      expect(result!).toEqual({ ok: false, code: 'RESTORE_JOURNAL_FILE_WRITE_FAILED' })
      expect(targetCalls).toBe(1)
      expect(fs.readFileSync(slot)).toEqual(Buffer.alloc(0))
      const journal: JournalRecord = {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: row.id,
        phase: 'prepared',
        revision: 0,
      }
      const expected: ExpectedRecord = { requestId: row.id, phase: 'prepared', revision: 0 }
      expect(writeDatabaseRestoreJournalCheckpoint({ journalDirectory: root, journal, expected })).toEqual({
        ok: false,
        code: 'RESTORE_JOURNAL_CHECKPOINT_ALREADY_EXISTS',
      })
    }
  })

  it('retains partial bytes after a real write followed by an observed write exception', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const oldSlot = path.join(root, ID_A + '.r0.json')
    expect(writeDatabaseRestoreJournalCheckpoint({
      journalDirectory: root,
      journal: JOURNAL_A,
      expected: EXPECTED_A,
    }).ok).toBe(true)
    const oldBytes = fs.readFileSync(oldSlot)
    const nextSlot = path.join(root, ID_A + '.r1.json')
    let targetCalls = 0
    const baseWrite = fs.writeSync
    fs.writeSync = ((fd: number, buffer: Uint8Array, offset: number, length: number, position?: number | null): number => {
      if (ownedFds.get(fd) === nextSlot) {
        targetCalls += 1
        if (targetCalls > 1) throw new Error('owned second write failure')
        return originalWriteSync(fd, buffer, offset, Math.min(length, 4), position)
      }
      return baseWrite(fd, buffer, offset, length, position)
    }) as typeof fs.writeSync
    let result: StoreDecision
    try {
      result = writeDatabaseRestoreJournalCheckpoint({
        journalDirectory: root,
        journal: {
          formatVersion: 1,
          scope: 'database-only-restore-journal',
          requestId: ID_A,
          phase: 'original-moved',
          revision: 1,
        },
        expected: { requestId: ID_A, phase: 'original-moved', revision: 1 },
      })
    } finally {
      fs.writeSync = baseWrite
    }
    expect(result!).toEqual({ ok: false, code: 'RESTORE_JOURNAL_FILE_WRITE_FAILED' })
    expect(targetCalls).toBe(2)
    expect(fs.readFileSync(nextSlot)).toEqual(Buffer.from(CANONICAL_ORIGINAL_MOVED).subarray(0, 4))
    expect(fs.readFileSync(oldSlot)).toEqual(oldBytes)
    expect(ownedFds.size).toBe(0)
  })

  it('reports flush failure after writing bytes and still closes the owned descriptor', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const slot = path.join(root, ID_A + '.r0.json')
    const baseFsync = fs.fsyncSync
    let targetCalls = 0
    fs.fsyncSync = ((fd: number): void => {
      if (ownedFds.get(fd) === slot) {
        targetCalls += 1
        throw new Error('owned fsync failure')
      }
      baseFsync(fd)
    }) as typeof fs.fsyncSync
    let result: StoreDecision
    try {
      result = writeDatabaseRestoreJournalCheckpoint({
        journalDirectory: root,
        journal: JOURNAL_A,
        expected: EXPECTED_A,
      })
    } finally {
      fs.fsyncSync = baseFsync
    }
    expect(result!).toEqual({ ok: false, code: 'RESTORE_JOURNAL_FILE_FLUSH_FAILED' })
    expect(targetCalls).toBe(1)
    expect(fs.readFileSync(slot, 'utf8')).toBe(CANONICAL_A)
    expect(ownedFds.size).toBe(0)
  })

  it('reports close failures after real close for both write and read while preserving files', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const writeSlot = path.join(root, ID_A + '.r0.json')
    const baseClose = fs.closeSync
    let targetCloseCalls = 0
    let closedWriteFd: number | undefined
    fs.closeSync = ((fd: number): void => {
      const targetPath = ownedFds.get(fd)
      baseClose(fd)
      if (targetPath === writeSlot) {
        targetCloseCalls += 1
        closedWriteFd = fd
        throw new Error('owned write close observation')
      }
    }) as typeof fs.closeSync
    let writeResult: StoreDecision
    try {
      writeResult = writeDatabaseRestoreJournalCheckpoint({
        journalDirectory: root,
        journal: JOURNAL_A,
        expected: EXPECTED_A,
      })
    } finally {
      fs.closeSync = baseClose
    }
    expect(writeResult!).toEqual({ ok: false, code: 'RESTORE_JOURNAL_FILE_CLOSE_FAILED' })
    expect(targetCloseCalls).toBe(1)
    expect(closedWriteFd).toBeDefined()
    expect(() => fs.fstatSync(closedWriteFd!)).toThrow()
    expect(fs.readFileSync(writeSlot, 'utf8')).toBe(CANONICAL_A)
    expect(ownedFds.size).toBe(0)

    const readSlot = path.join(root, ID_B + '.r0.json')
    const textB = CANONICAL_B
    fs.writeFileSync(readSlot, textB, { flag: 'wx' })
    const readExpected: ExpectedRecord = { requestId: ID_B, phase: 'prepared', revision: 0 }
    const readBaseClose = fs.closeSync
    let readCloseCalls = 0
    let closedReadFd: number | undefined
    fs.closeSync = ((fd: number): void => {
      const targetPath = ownedFds.get(fd)
      readBaseClose(fd)
      if (targetPath === readSlot) {
        readCloseCalls += 1
        closedReadFd = fd
        throw new Error('owned read close observation')
      }
    }) as typeof fs.closeSync
    let readResult: StoreDecision
    try {
      readResult = readDatabaseRestoreJournalCheckpoint({
        journalDirectory: root,
        expected: readExpected,
      })
    } finally {
      fs.closeSync = readBaseClose
    }
    expect(readResult!).toEqual({ ok: false, code: 'RESTORE_JOURNAL_FILE_CLOSE_FAILED' })
    expect(readCloseCalls).toBe(1)
    expect(closedReadFd).toBeDefined()
    expect(() => fs.fstatSync(closedReadFd!)).toThrow()
    expect(fs.readFileSync(readSlot, 'utf8')).toBe(textB)
    expect(ownedFds.size).toBe(0)
  })

  it('completes real short reads including the EOF probe and closes every descriptor', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const slot = path.join(root, ID_A + '.r0.json')
    fs.writeFileSync(slot, CANONICAL_A, { encoding: 'utf8', flag: 'wx' })
    const before = fs.readFileSync(slot)
    const baseRead = fs.readSync
    let targetCalls = 0
    let eofProbe = false
    fs.readSync = ((fd: number, buffer: Uint8Array, offset: number, length: number, position?: number | null): number => {
      if (ownedFds.get(fd) === slot) {
        targetCalls += 1
        const count = originalReadSync(fd, buffer, offset, Math.min(length, 3), position)
        if (count === 0) eofProbe = true
        return count
      }
      return baseRead(fd, buffer, offset, length, position)
    }) as typeof fs.readSync
    let result: StoreDecision
    try {
      result = readDatabaseRestoreJournalCheckpoint({
        journalDirectory: root,
        expected: EXPECTED_A,
      })
    } finally {
      fs.readSync = baseRead
    }
    expect(result).toEqual({
      ok: true,
      journal: JOURNAL_A,
      verification: 'database-only-journal-checkpoint-read',
      restoreReady: false,
    })
    expect(targetCalls).toBeGreaterThan(1)
    expect(eofProbe).toBe(true)
    expect(fs.readFileSync(slot)).toEqual(before)
    expect(ownedFds.size).toBe(0)
  })

  it('distinguishes pre-EOF zero progress from impossible read counts and closes each descriptor', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const rows: ReadonlyArray<{ id: string; returned: 'zero' | 'negative' | 'fractional' | 'over' }> = [
      { id: ID_A, returned: 'zero' },
      { id: ID_B, returned: 'negative' },
      { id: ID_C, returned: 'fractional' },
      { id: ID_D, returned: 'over' },
    ]
    for (const row of rows) {
      const slot = path.join(root, row.id + '.r0.json')
      const text =
        '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"' +
        row.id +
        '","phase":"prepared","revision":0}'
      fs.writeFileSync(slot, text, { encoding: 'utf8', flag: 'wx' })
      const baseRead = fs.readSync
      let targetCalls = 0
      fs.readSync = ((fd: number, buffer: Uint8Array, offset: number, length: number, position?: number | null): number => {
        if (ownedFds.get(fd) === slot) {
          targetCalls += 1
          if (row.returned === 'zero') return 0
          if (row.returned === 'negative') return -1
          if (row.returned === 'fractional') return 0.5
          return length + 1
        }
        return baseRead(fd, buffer, offset, length, position)
      }) as typeof fs.readSync
      let result: StoreDecision
      try {
        result = readDatabaseRestoreJournalCheckpoint({
          journalDirectory: root,
          expected: { requestId: row.id, phase: 'prepared', revision: 0 },
        })
      } finally {
        fs.readSync = baseRead
      }
      expect(result).toEqual({
        ok: false,
        code: row.returned === 'zero' ? 'RESTORE_JOURNAL_FILE_CHANGED' : 'RESTORE_JOURNAL_FILE_READ_FAILED',
      })
      expect(targetCalls).toBe(1)
      expect(ownedFds.size).toBe(0)
    }
  })

  it('detects actual target growth and truncation during an open read', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const rows: ReadonlyArray<{ id: string; mutation: 'grow' | 'truncate' }> = [
      { id: ID_A, mutation: 'grow' },
      { id: ID_B, mutation: 'truncate' },
    ]
    for (const row of rows) {
      const slot = path.join(root, row.id + '.r0.json')
      const text =
        '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"' +
        row.id +
        '","phase":"prepared","revision":0}'
      fs.writeFileSync(slot, text, { encoding: 'utf8', flag: 'wx' })
      const baseRead = fs.readSync
      let mutated = false
      fs.readSync = ((fd: number, buffer: Uint8Array, offset: number, length: number, position?: number | null): number => {
        if (ownedFds.get(fd) === slot && !mutated) {
          mutated = true
          const count = originalReadSync(fd, buffer, offset, Math.min(length, 1), position)
          if (row.mutation === 'grow') fs.appendFileSync(slot, Buffer.from(' '))
          else fs.truncateSync(slot, Math.max(1, text.length - 1))
          return count
        }
        return baseRead(fd, buffer, offset, length, position)
      }) as typeof fs.readSync
      let result: StoreDecision
      try {
        result = readDatabaseRestoreJournalCheckpoint({
          journalDirectory: root,
          expected: { requestId: row.id, phase: 'prepared', revision: 0 },
        })
      } finally {
        fs.readSync = baseRead
      }
      expect(result).toEqual({ ok: false, code: 'RESTORE_JOURNAL_FILE_CHANGED' })
      expect(mutated).toBe(true)
      expect(ownedFds.size).toBe(0)
      if (row.mutation === 'grow') expect(fs.statSync(slot).size).toBe(text.length + 1)
      else expect(fs.statSync(slot).size).toBe(text.length - 1)
    }
  })

  it('detects same-size replacement after open even when the replacement bytes remain valid JSON', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const slot = path.join(root, ID_A + '.r0.json')
    const oldPath = path.join(root, 'renamed-old.json')
    fs.writeFileSync(slot, CANONICAL_A, { encoding: 'utf8', flag: 'wx' })
    const baseRead = fs.readSync
    let replaced = false
    let oldFdIdentity: { dev: bigint; ino: bigint; size: bigint; mtimeMs: number } | undefined
    fs.readSync = ((fd: number, buffer: Uint8Array, offset: number, length: number, position?: number | null): number => {
      if (ownedFds.get(fd) === slot && !replaced) {
        replaced = true
        const oldStat = fs.fstatSync(fd, { bigint: true })
        oldFdIdentity = {
          dev: oldStat.dev,
          ino: oldStat.ino,
          size: oldStat.size,
          mtimeMs: oldStat.mtime.getTime(),
        }
        fs.renameSync(slot, oldPath)
        const replacement = Buffer.from(CANONICAL_B, 'utf8')
        fs.writeFileSync(slot, replacement, { flag: 'wx' })
        fs.utimesSync(slot, oldStat.atime, oldStat.mtime)
      }
      return baseRead(fd, buffer, offset, length, position)
    }) as typeof fs.readSync
    let result: StoreDecision
    try {
      result = readDatabaseRestoreJournalCheckpoint({
        journalDirectory: root,
        expected: EXPECTED_A,
      })
    } finally {
      fs.readSync = baseRead
    }
    const replacementStat = fs.statSync(slot, { bigint: true })
    expect(result).toEqual({ ok: false, code: 'RESTORE_JOURNAL_FILE_CHANGED' })
    expect(replaced).toBe(true)
    expect(fs.readFileSync(oldPath, 'utf8')).toBe(CANONICAL_A)
    expect(fs.readFileSync(slot, 'utf8')).toBe(CANONICAL_B)
    expect(replacementStat.size).toBe(BigInt(CANONICAL_A.length))
    expect(replacementStat.mtime.getTime()).toBe(oldFdIdentity!.mtimeMs)
    expect(
      replacementStat.dev !== oldFdIdentity!.dev || replacementStat.ino !== oldFdIdentity!.ino,
    ).toBe(true)
    expect(ownedFds.size).toBe(0)
  })

  it.runIf(process.platform === 'win32')('keeps a journal intact when Windows refuses to rename its open directory', () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const moved = path.join(fixtureRoot, 'locked-root-moved')
    const slot = path.join(root, ID_A + '.r0.json')
    fs.writeFileSync(slot, CANONICAL_A, 'utf8')
    const baseRead = fs.readSync
    let attempted = false
    let deniedCode: string | undefined
    fs.readSync = ((fd: number, buffer: Uint8Array, offset: number, length: number, position?: number | null) => {
      if (!attempted && ownedFds.get(fd) === slot) {
        attempted = true
        try {
          fs.renameSync(root, moved)
        } catch (error) {
          deniedCode = (error as NodeJS.ErrnoException).code
          throw error
        }
      }
      return baseRead(fd, buffer, offset, length, position)
    }) as typeof fs.readSync
    let result: StoreDecision
    try {
      result = readDatabaseRestoreJournalCheckpoint({ journalDirectory: root, expected: EXPECTED_A })
    } finally {
      fs.readSync = baseRead
    }
    expect(attempted).toBe(true)
    expect(deniedCode).toBe('EPERM')
    expect(result).toEqual({ ok: false, code: 'RESTORE_JOURNAL_FILE_READ_FAILED' })
    expect(fs.existsSync(moved)).toBe(false)
    expect(fs.readFileSync(slot, 'utf8')).toBe(CANONICAL_A)
  })

  it.skipIf(process.platform === 'win32')('detects a POSIX directory rename and replacement while its files are open', () => {
    const readRoot = path.join(fixtureRoot, 'read-root')
    const readMoved = path.join(fixtureRoot, 'read-root-moved')
    const writeRoot = path.join(fixtureRoot, 'write-root')
    const writeMoved = path.join(fixtureRoot, 'write-root-moved')
    fs.mkdirSync(readRoot)
    fs.mkdirSync(writeRoot)
    const readSlot = path.join(readRoot, ID_A + '.r0.json')
    const writeSlot = path.join(writeRoot, ID_B + '.r0.json')
    const textA = CANONICAL_A
    fs.writeFileSync(readSlot, textA, { encoding: 'utf8', flag: 'wx' })

    type DirectoryIdentity = { dev: bigint; ino: bigint }
    type DirectorySwapEvidence = {
      attemptStarted: boolean
      renameAttempted: boolean
      renameCompleted: boolean
      mkdirAttempted: boolean
      mkdirCompleted: boolean
      failureStep: 'original-identity' | 'rename' | 'mkdir' | 'post-swap-identity' | null
      errorCode: string | null
      originalIdentity: DirectoryIdentity | null
      movedIdentity: DirectoryIdentity | null
      replacementIdentity: DirectoryIdentity | null
      originalIsOrdinaryDirectory: boolean
      movedIsOrdinaryDirectory: boolean
      replacementIsOrdinaryDirectory: boolean
    }
    const safeFsErrorCode = (error: unknown): string | null => {
      if (typeof error !== 'object' || error === null || !('code' in error)) return null
      const code = error.code
      return typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code)
        ? code
        : null
    }

    const baseRead = fs.readSync
    let readRootChanged = false
    const readEvidence: DirectorySwapEvidence = {
      attemptStarted: false,
      renameAttempted: false,
      renameCompleted: false,
      mkdirAttempted: false,
      mkdirCompleted: false,
      failureStep: null,
      errorCode: null,
      originalIdentity: null,
      movedIdentity: null,
      replacementIdentity: null,
      originalIsOrdinaryDirectory: false,
      movedIsOrdinaryDirectory: false,
      replacementIsOrdinaryDirectory: false,
    }
    fs.readSync = ((fd: number, buffer: Uint8Array, offset: number, length: number, position?: number | null): number => {
      if (ownedFds.get(fd) === readSlot && !readRootChanged) {
        readEvidence.attemptStarted = true
        readEvidence.failureStep = 'original-identity'
        try {
          const originalStat = fs.lstatSync(readRoot, { bigint: true })
          readEvidence.originalIdentity = { dev: originalStat.dev, ino: originalStat.ino }
          readEvidence.originalIsOrdinaryDirectory =
            originalStat.isDirectory() && !originalStat.isSymbolicLink()
          readEvidence.failureStep = 'rename'
          readEvidence.renameAttempted = true
          fs.renameSync(readRoot, readMoved)
          readEvidence.renameCompleted = true
          readEvidence.failureStep = 'mkdir'
          readEvidence.mkdirAttempted = true
          fs.mkdirSync(readRoot)
          readEvidence.mkdirCompleted = true
          readEvidence.failureStep = 'post-swap-identity'
          const movedStat = fs.lstatSync(readMoved, { bigint: true })
          const replacementStat = fs.lstatSync(readRoot, { bigint: true })
          readEvidence.movedIdentity = { dev: movedStat.dev, ino: movedStat.ino }
          readEvidence.replacementIdentity = {
            dev: replacementStat.dev,
            ino: replacementStat.ino,
          }
          readEvidence.movedIsOrdinaryDirectory =
            movedStat.isDirectory() && !movedStat.isSymbolicLink()
          readEvidence.replacementIsOrdinaryDirectory =
            replacementStat.isDirectory() && !replacementStat.isSymbolicLink()
          readEvidence.failureStep = null
          readRootChanged = true
        } catch (error: unknown) {
          readEvidence.errorCode = safeFsErrorCode(error)
          throw error
        }
      }
      return baseRead(fd, buffer, offset, length, position)
    }) as typeof fs.readSync
    let readResult: StoreDecision
    try {
      readResult = readDatabaseRestoreJournalCheckpoint({
        journalDirectory: readRoot,
        expected: EXPECTED_A,
      })
    } finally {
      fs.readSync = baseRead
    }
    const readEvidenceDiagnostic = JSON.stringify(
      {
        readEvidence,
        readRootChanged,
        readResult: {
          ok: readResult.ok,
          code: readResult.ok === false ? readResult.code : null,
        },
      },
      (_key, value) => (typeof value === 'bigint' ? value.toString() : value),
    )
    expect(
      readEvidence,
      `readEvidence diagnostic: ${readEvidenceDiagnostic}`,
    ).toMatchObject({
      attemptStarted: true,
      renameAttempted: true,
      renameCompleted: true,
      mkdirAttempted: true,
      mkdirCompleted: true,
      failureStep: null,
      errorCode: null,
      originalIsOrdinaryDirectory: true,
      movedIsOrdinaryDirectory: true,
      replacementIsOrdinaryDirectory: true,
    })
    expect(readEvidence.movedIdentity).toEqual(readEvidence.originalIdentity)
    expect(readEvidence.replacementIdentity).not.toEqual(readEvidence.originalIdentity)
    expect(readRootChanged).toBe(true)
    expect(readResult).toEqual({ ok: false, code: 'RESTORE_JOURNAL_DIRECTORY_CHANGED' })
    expect(fs.readFileSync(path.join(readMoved, ID_A + '.r0.json'), 'utf8')).toBe(textA)
    expect(fs.lstatSync(readRoot).isDirectory()).toBe(true)

    const writeJournal: JournalRecord = {
      formatVersion: 1,
      scope: 'database-only-restore-journal',
      requestId: ID_B,
      phase: 'prepared',
      revision: 0,
    }
    const writeExpected: ExpectedRecord = { requestId: ID_B, phase: 'prepared', revision: 0 }
    const baseWrite = fs.writeSync
    let writeRootChanged = false
    const writeEvidence: DirectorySwapEvidence = {
      attemptStarted: false,
      renameAttempted: false,
      renameCompleted: false,
      mkdirAttempted: false,
      mkdirCompleted: false,
      failureStep: null,
      errorCode: null,
      originalIdentity: null,
      movedIdentity: null,
      replacementIdentity: null,
      originalIsOrdinaryDirectory: false,
      movedIsOrdinaryDirectory: false,
      replacementIsOrdinaryDirectory: false,
    }
    fs.writeSync = ((fd: number, buffer: Uint8Array, offset: number, length: number, position?: number | null): number => {
      if (ownedFds.get(fd) === writeSlot && !writeRootChanged) {
        writeEvidence.attemptStarted = true
        writeEvidence.failureStep = 'original-identity'
        try {
          const originalStat = fs.lstatSync(writeRoot, { bigint: true })
          writeEvidence.originalIdentity = { dev: originalStat.dev, ino: originalStat.ino }
          writeEvidence.originalIsOrdinaryDirectory =
            originalStat.isDirectory() && !originalStat.isSymbolicLink()
          writeEvidence.failureStep = 'rename'
          writeEvidence.renameAttempted = true
          fs.renameSync(writeRoot, writeMoved)
          writeEvidence.renameCompleted = true
          writeEvidence.failureStep = 'mkdir'
          writeEvidence.mkdirAttempted = true
          fs.mkdirSync(writeRoot)
          writeEvidence.mkdirCompleted = true
          writeEvidence.failureStep = 'post-swap-identity'
          const movedStat = fs.lstatSync(writeMoved, { bigint: true })
          const replacementStat = fs.lstatSync(writeRoot, { bigint: true })
          writeEvidence.movedIdentity = { dev: movedStat.dev, ino: movedStat.ino }
          writeEvidence.replacementIdentity = {
            dev: replacementStat.dev,
            ino: replacementStat.ino,
          }
          writeEvidence.movedIsOrdinaryDirectory =
            movedStat.isDirectory() && !movedStat.isSymbolicLink()
          writeEvidence.replacementIsOrdinaryDirectory =
            replacementStat.isDirectory() && !replacementStat.isSymbolicLink()
          writeEvidence.failureStep = null
          writeRootChanged = true
        } catch (error: unknown) {
          writeEvidence.errorCode = safeFsErrorCode(error)
          throw error
        }
      }
      return baseWrite(fd, buffer, offset, length, position)
    }) as typeof fs.writeSync
    let writeResult: StoreDecision
    try {
      writeResult = writeDatabaseRestoreJournalCheckpoint({
        journalDirectory: writeRoot,
        journal: writeJournal,
        expected: writeExpected,
      })
    } finally {
      fs.writeSync = baseWrite
    }
    expect(writeEvidence).toMatchObject({
      attemptStarted: true,
      renameAttempted: true,
      renameCompleted: true,
      mkdirAttempted: true,
      mkdirCompleted: true,
      failureStep: null,
      errorCode: null,
      originalIsOrdinaryDirectory: true,
      movedIsOrdinaryDirectory: true,
      replacementIsOrdinaryDirectory: true,
    })
    expect(writeEvidence.movedIdentity).toEqual(writeEvidence.originalIdentity)
    expect(writeEvidence.replacementIdentity).not.toEqual(writeEvidence.originalIdentity)
    expect(writeRootChanged).toBe(true)
    expect(writeResult!).toEqual({ ok: false, code: 'RESTORE_JOURNAL_DIRECTORY_CHANGED' })
    expect(fs.existsSync(path.join(writeMoved, ID_B + '.r0.json'))).toBe(true)
    expect(fs.lstatSync(writeRoot).isDirectory()).toBe(true)
    expect(ownedFds.size).toBe(0)
  })

  it('races two real Node processes on one prepared slot behind a ready/go barrier', async () => {
    const root = path.join(fixtureRoot, 'checkpoints')
    const storePath = require.resolve('../../../electron/services/database-restore-journal-store')
    const childScript = [
      "const store = require(process.argv[2])",
      'const root = process.argv[1]',
      "const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'",
      "const journal = { formatVersion: 1, scope: 'database-only-restore-journal', requestId: id, phase: 'prepared', revision: 0 }",
      "const expected = { requestId: id, phase: 'prepared', revision: 0 }",
      "process.stdout.write('ready\\n')",
      "let command = ''",
      "process.stdin.setEncoding('utf8')",
      "process.stdin.on('data', (chunk) => {",
      "  command += chunk",
      "  if (!command.includes('\\n')) return",
      "  const result = store.writeDatabaseRestoreJournalCheckpoint({ journalDirectory: root, journal, expected })",
      "  const exitCode = result.ok === true || result.code === 'RESTORE_JOURNAL_CHECKPOINT_ALREADY_EXISTS' ? 0 : 2",
      "  process.stdout.write(JSON.stringify(result) + '\\n', () => { process.stdin.destroy(); process.exitCode = exitCode })",
      '})',
    ].join('\n')
    const outputByChild = new Map<ChildProcess, string>()
    ownedChildren = [
      spawn(process.execPath, ['-e', childScript, root, storePath], { stdio: ['pipe', 'pipe', 'pipe'] }),
      spawn(process.execPath, ['-e', childScript, root, storePath], { stdio: ['pipe', 'pipe', 'pipe'] }),
    ]
    for (const child of ownedChildren) {
      if (child.stdout === null) throw new Error('child stdout was not piped')
      outputByChild.set(child, '')
      child.stdout.on('data', (chunk: Buffer) => {
        outputByChild.set(child, (outputByChild.get(child) || '') + chunk.toString('utf8'))
      })
    }

    let deadlineHandle: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<never>((_resolve, reject) => {
      deadlineHandle = setTimeout(() => reject(new Error('owned child barrier timed out')), 4000)
    })
    try {
      const readyPromises = ownedChildren.map(
        (child) =>
          new Promise<void>((resolve, reject) => {
            if (child.stdout === null) {
              reject(new Error('child stdout was not piped'))
              return
            }
            const onData = (): void => {
              if ((outputByChild.get(child) || '').includes('ready\n')) {
                child.stdout?.off('data', onData)
                resolve()
              }
            }
            child.stdout.on('data', onData)
            child.once('error', reject)
            onData()
          }),
      )
      await Promise.race([Promise.all(readyPromises), deadline])
      for (const child of ownedChildren) {
        if (child.stdin === null) throw new Error('child stdin was not piped')
        child.stdin.end('go\n')
      }

      const exitPromises = ownedChildren.map(
        (child) =>
          new Promise<number | null>((resolve, reject) => {
            if (child.exitCode !== null) {
              resolve(child.exitCode)
              return
            }
            child.once('error', reject)
            child.once('exit', (code) => resolve(code))
          }),
      )
      const exitCodes = await Promise.race([Promise.all(exitPromises), deadline])
      expect(exitCodes).toEqual([0, 0])
      const results = ownedChildren.map((child) => {
        const resultLine = (outputByChild.get(child) || '')
          .split('\n')
          .find((line) => line.startsWith('{"ok":'))
        expect(resultLine).toBeDefined()
        return JSON.parse(resultLine as string) as StoreDecision
      })
      expect(results.filter((result) => result.ok === true)).toHaveLength(1)
      expect(results.filter(
        (result) =>
          result.ok === false && result.code === 'RESTORE_JOURNAL_CHECKPOINT_ALREADY_EXISTS',
      )).toHaveLength(1)
      expect(results).toContainEqual({
        ok: true,
        journal: {
          formatVersion: 1,
          scope: 'database-only-restore-journal',
          requestId: ID_A,
          phase: 'prepared',
          revision: 0,
        },
        verification: 'database-only-journal-checkpoint-written',
        restoreReady: false,
      })
      expect(fs.readFileSync(path.join(root, ID_A + '.r0.json'), 'utf8')).toBe(CANONICAL_A)
      expect(readDatabaseRestoreJournalCheckpoint({
        journalDirectory: root,
        expected: EXPECTED_A,
      })).toEqual({
        ok: true,
        journal: JOURNAL_A,
        verification: 'database-only-journal-checkpoint-read',
        restoreReady: false,
      })
    } finally {
      if (deadlineHandle !== undefined) clearTimeout(deadlineHandle)
      for (const child of ownedChildren) {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      }
      await Promise.all(
        ownedChildren.map(
          (child) =>
            new Promise<void>((resolve) => {
              if (child.exitCode !== null || child.signalCode !== null) {
                resolve()
                return
              }
              child.once('exit', () => resolve())
            }),
        ),
      )
    }
  })
})

