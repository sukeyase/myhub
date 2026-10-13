// @vitest-environment node
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

type Phase = 'prepared' | 'original-moved' | 'candidate-installed' | 'committed' | 'rolled-back'
type JournalRecord = {
  formatVersion: 1
  scope: 'database-only-restore-journal'
  requestId: string
  phase: Phase
  revision: number
}
type ExpectedRecord = Pick<JournalRecord, 'requestId' | 'phase' | 'revision'>
type RecordErrorCode =
  | 'INVALID_RESTORE_JOURNAL_RECORD'
  | 'RESTORE_JOURNAL_MISMATCH'
  | 'RESTORE_JOURNAL_RECORD_UNAVAILABLE'
  | 'INVALID_RESTORE_JOURNAL_JSON'
type RecordDecision =
  | {
      ok: true
      journal: JournalRecord
      verification: 'database-only-journal-record-pair'
      restoreReady: false
    }
  | { ok: false; code: RecordErrorCode }
type EncodeDecision =
  | {
      ok: true
      text: string
      verification: 'database-only-journal-record-encoded'
      restoreReady: false
    }
  | { ok: false; code: RecordErrorCode }
type DecodeDecision =
  | {
      ok: true
      journal: JournalRecord
      verification: 'database-only-journal-record-decoded'
      restoreReady: false
    }
  | { ok: false; code: RecordErrorCode }
type PlanDecision =
  | {
      ok: true
      journal: JournalRecord
      verification: 'database-only-journal-update-plan'
      restoreReady: false
    }
  | { ok: false; code: string }

const require = createRequire(import.meta.url)
const { encodeDatabaseRestoreJournalRecord, decodeDatabaseRestoreJournalRecord } = require(
  '../../../electron/services/database-restore-journal-codec',
) as {
  encodeDatabaseRestoreJournalRecord: (
    journal: unknown,
    expected: unknown,
  ) => EncodeDecision
  decodeDatabaseRestoreJournalRecord: (
    text: unknown,
    expected: unknown,
  ) => DecodeDecision
}
const { validateDatabaseRestoreJournalRecordPair } = require(
  '../../../electron/services/database-restore-journal-record',
) as {
  validateDatabaseRestoreJournalRecordPair: (input: unknown) => RecordDecision
}
const { planDatabaseRestoreJournalUpdate } = require(
  '../../../electron/services/database-restore-journal-plan',
) as {
  planDatabaseRestoreJournalUpdate: (input: unknown) => PlanDecision
}

const ID_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ID_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

describe('database restore journal codec and record pair', () => {
  it('encodes a prepared record as the exact canonical false-ready text', () => {
    const journal: JournalRecord = {
      formatVersion: 1,
      scope: 'database-only-restore-journal',
      requestId: ID_A,
      phase: 'prepared',
      revision: 0,
    }
    const expected: ExpectedRecord = { requestId: ID_A, phase: 'prepared', revision: 0 }

    expect(encodeDatabaseRestoreJournalRecord(journal, expected)).toEqual({
      ok: true,
      text: '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}',
      verification: 'database-only-journal-record-encoded',
      restoreReady: false,
    })
  })

  it('decodes hand-written reordered JSON and returns a fresh false-ready record', () => {
    const text =
      ' { "revision" : 0, "phase" : "prepared", "requestId" : "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "scope" : "database-only-restore-journal", "formatVersion" : 1 } '
    const expected: ExpectedRecord = { requestId: ID_A, phase: 'prepared', revision: 0 }

    expect(decodeDatabaseRestoreJournalRecord(text, expected)).toEqual({
      ok: true,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'prepared',
        revision: 0,
      },
      verification: 'database-only-journal-record-decoded',
      restoreReady: false,
    })
  })

  it('round-trips all seven hand-written legal phase and revision states', () => {
    const scenarios: ReadonlyArray<{ phase: Phase; revision: number; text: string }> = [
      {
        phase: 'prepared',
        revision: 0,
        text: '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}',
      },
      {
        phase: 'original-moved',
        revision: 1,
        text: '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"original-moved","revision":1}',
      },
      {
        phase: 'candidate-installed',
        revision: 2,
        text: '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"candidate-installed","revision":2}',
      },
      {
        phase: 'committed',
        revision: 3,
        text: '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"committed","revision":3}',
      },
      {
        phase: 'rolled-back',
        revision: 1,
        text: '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"rolled-back","revision":1}',
      },
      {
        phase: 'rolled-back',
        revision: 2,
        text: '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"rolled-back","revision":2}',
      },
      {
        phase: 'rolled-back',
        revision: 3,
        text: '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"rolled-back","revision":3}',
      },
    ]

    for (const scenario of scenarios) {
      const journal: JournalRecord = {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: scenario.phase,
        revision: scenario.revision,
      }
      const expected: ExpectedRecord = {
        requestId: ID_A,
        phase: scenario.phase,
        revision: scenario.revision,
      }

      expect(encodeDatabaseRestoreJournalRecord(journal, expected)).toEqual({
        ok: true,
        text: scenario.text,
        verification: 'database-only-journal-record-encoded',
        restoreReady: false,
      })
      expect(decodeDatabaseRestoreJournalRecord(scenario.text, expected)).toEqual({
        ok: true,
        journal: {
          formatVersion: 1,
          scope: 'database-only-restore-journal',
          requestId: ID_A,
          phase: scenario.phase,
          revision: scenario.revision,
        },
        verification: 'database-only-journal-record-decoded',
        restoreReady: false,
      })
    }
  })

  it('keeps repeated results and frozen inputs independent', () => {
    const journal = Object.freeze({
      formatVersion: 1 as const,
      scope: 'database-only-restore-journal' as const,
      requestId: ID_A,
      phase: 'prepared' as const,
      revision: 0,
    })
    const expected = Object.freeze({ requestId: ID_A, phase: 'prepared' as const, revision: 0 })
    const firstEncoded = encodeDatabaseRestoreJournalRecord(journal, expected)
    const secondEncoded = encodeDatabaseRestoreJournalRecord(journal, expected)

    expect(firstEncoded).toEqual(secondEncoded)
    expect(firstEncoded).not.toBe(secondEncoded)
    if (firstEncoded.ok !== true) throw new Error('The first valid record was rejected')

    const firstDecoded = decodeDatabaseRestoreJournalRecord(firstEncoded.text, expected)
    const secondDecoded = decodeDatabaseRestoreJournalRecord(firstEncoded.text, expected)
    if (firstDecoded.ok !== true || secondDecoded.ok !== true) {
      throw new Error('The repeated valid text was rejected')
    }

    expect(firstDecoded).not.toBe(secondDecoded)
    expect(firstDecoded.journal).not.toBe(secondDecoded.journal)
    expect(firstDecoded.journal).not.toBe(journal)
    firstDecoded.journal.revision = 9
    expect(secondDecoded.journal).toEqual({
      formatVersion: 1,
      scope: 'database-only-restore-journal',
      requestId: ID_A,
      phase: 'prepared',
      revision: 0,
    })
    expect(journal.revision).toBe(0)
  })

  it('rejects a different valid request ID in both encoder and decoder', () => {
    const journal: JournalRecord = {
      formatVersion: 1,
      scope: 'database-only-restore-journal',
      requestId: ID_B,
      phase: 'prepared',
      revision: 0,
    }
    const expected: ExpectedRecord = { requestId: ID_A, phase: 'prepared', revision: 0 }
    const text =
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","phase":"prepared","revision":0}'

    expect(encodeDatabaseRestoreJournalRecord(journal, expected)).toEqual({
      ok: false,
      code: 'RESTORE_JOURNAL_MISMATCH',
    })
    expect(decodeDatabaseRestoreJournalRecord(text, expected)).toEqual({
      ok: false,
      code: 'RESTORE_JOURNAL_MISMATCH',
    })
  })

  it('rejects valid phase and revision pairs that do not match the expected old state', () => {
    const rolledBack: JournalRecord = {
      formatVersion: 1,
      scope: 'database-only-restore-journal',
      requestId: ID_A,
      phase: 'rolled-back',
      revision: 2,
    }
    const priorExpected: ExpectedRecord = {
      requestId: ID_A,
      phase: 'rolled-back',
      revision: 1,
    }
    const preparedText =
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}'
    const differentPhaseExpected: ExpectedRecord = {
      requestId: ID_A,
      phase: 'original-moved',
      revision: 1,
    }
    const prepared: JournalRecord = {
      formatVersion: 1,
      scope: 'database-only-restore-journal',
      requestId: ID_A,
      phase: 'prepared',
      revision: 0,
    }
    const rolledBackText =
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"rolled-back","revision":2}'

    expect(encodeDatabaseRestoreJournalRecord(rolledBack, priorExpected)).toEqual({
      ok: false,
      code: 'RESTORE_JOURNAL_MISMATCH',
    })
    expect(encodeDatabaseRestoreJournalRecord(prepared, differentPhaseExpected)).toEqual({
      ok: false,
      code: 'RESTORE_JOURNAL_MISMATCH',
    })
    expect(decodeDatabaseRestoreJournalRecord(preparedText, differentPhaseExpected)).toEqual({
      ok: false,
      code: 'RESTORE_JOURNAL_MISMATCH',
    })
    expect(decodeDatabaseRestoreJournalRecord(rolledBackText, priorExpected)).toEqual({
      ok: false,
      code: 'RESTORE_JOURNAL_MISMATCH',
    })
  })

  it('rejects wrong versions, scopes, missing fields, and extra record fields', () => {
    const expected: ExpectedRecord = { requestId: ID_A, phase: 'prepared', revision: 0 }
    const invalidJournals: ReadonlyArray<unknown> = [
      {
        formatVersion: 2,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'prepared',
        revision: 0,
      },
      {
        formatVersion: 1,
        scope: 'wrong-scope',
        requestId: ID_A,
        phase: 'prepared',
        revision: 0,
      },
      {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'prepared',
      },
      {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'prepared',
        revision: 0,
        extra: true,
      },
    ]

    for (const journal of invalidJournals) {
      expect(encodeDatabaseRestoreJournalRecord(journal, expected)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_RECORD',
      })
    }
    for (const text of [
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"future-phase","revision":0}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":-1}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0.5}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":9007199254740992}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":-0}',
    ]) {
      expect(decodeDatabaseRestoreJournalRecord(text, expected)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_RECORD',
      })
    }
  })

  it('rejects illegal phases and revisions including negative zero and boxed values', () => {
    const expected: ExpectedRecord = { requestId: ID_A, phase: 'prepared', revision: 0 }
    const invalidJournals: ReadonlyArray<unknown> = [
      {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'future-phase',
        revision: 0,
      },
      {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'prepared',
        revision: -1,
      },
      {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'prepared',
        revision: 0.5,
      },
      {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'prepared',
        revision: Number.MAX_SAFE_INTEGER + 1,
      },
      {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'prepared',
        revision: -0,
      },
      {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'prepared',
        revision: new Number(0),
      },
    ]

    for (const journal of invalidJournals) {
      expect(encodeDatabaseRestoreJournalRecord(journal, expected)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_RECORD',
      })
    }
  })

  it('rejects noncanonical, boxed, and coercion-trap expected IDs without coercing them', () => {
    expect(ID_A.toUpperCase()).not.toBe(ID_A)
    let coercionCalls = 0
    const coercionTrap = {
      [Symbol.toPrimitive]() {
        coercionCalls += 1
        return ID_A
      },
      toString() {
        coercionCalls += 1
        return ID_A
      },
    }
    const journal: JournalRecord = {
      formatVersion: 1,
      scope: 'database-only-restore-journal',
      requestId: ID_A,
      phase: 'prepared',
      revision: 0,
    }
    const invalidExpected: ReadonlyArray<unknown> = [
      { requestId: ID_A.toUpperCase(), phase: 'prepared', revision: 0 },
      { requestId: new String(ID_A), phase: 'prepared', revision: 0 },
      { requestId: coercionTrap, phase: 'prepared', revision: 0 },
    ]
    const validExpected: ExpectedRecord = {
      requestId: ID_A,
      phase: 'prepared',
      revision: 0,
    }
    const invalidJournals: ReadonlyArray<unknown> = [
      { ...journal, requestId: ID_A.toUpperCase() },
      { ...journal, requestId: new String(ID_A) },
      { ...journal, requestId: coercionTrap },
    ]
    const uppercaseJournalText =
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA","phase":"prepared","revision":0}'

    for (const expected of invalidExpected) {
      expect(encodeDatabaseRestoreJournalRecord(journal, expected)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_RECORD',
      })
    }
    for (const invalidJournal of invalidJournals) {
      expect(encodeDatabaseRestoreJournalRecord(invalidJournal, validExpected)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_RECORD',
      })
    }
    expect(decodeDatabaseRestoreJournalRecord(uppercaseJournalText, validExpected)).toEqual({
      ok: false,
      code: 'INVALID_RESTORE_JOURNAL_RECORD',
    })
    expect(coercionCalls).toBe(0)
  })

  it('rejects incomplete or illegal expected state instead of deriving it from the journal', () => {
    const journal: JournalRecord = {
      formatVersion: 1,
      scope: 'database-only-restore-journal',
      requestId: ID_A,
      phase: 'prepared',
      revision: 0,
    }
    const validText =
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}'
    const invalidExpected: ReadonlyArray<unknown> = [
      { requestId: ID_A, phase: 'prepared' },
      { requestId: ID_A, phase: 'future-phase', revision: 0 },
      { requestId: ID_A, phase: 'prepared', revision: -0 },
      { requestId: ID_A, phase: 'prepared', revision: new Number(0) },
      { requestId: ID_A, phase: 'prepared', revision: 0, scope: 'database-only-restore-journal' },
      undefined,
    ]

    for (const expected of invalidExpected) {
      expect(encodeDatabaseRestoreJournalRecord(journal, expected)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_RECORD',
      })
      expect(decodeDatabaseRestoreJournalRecord(validText, expected)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_RECORD',
      })
    }
  })

  it('rejects nonstring decoder inputs without reading coercion or iterator hooks', () => {
    let coercionCalls = 0
    let iteratorReads = 0
    const coercionTrap = {
      [Symbol.toPrimitive]() {
        coercionCalls += 1
        return '{"formatVersion":1}'
      },
      toString() {
        coercionCalls += 1
        return '{"formatVersion":1}'
      },
      get [Symbol.iterator]() {
        iteratorReads += 1
        return undefined
      },
    }
    const expected: ExpectedRecord = { requestId: ID_A, phase: 'prepared', revision: 0 }
    const nonstrings: ReadonlyArray<unknown> = [null, undefined, 5, new String('{}'), coercionTrap]

    for (const value of nonstrings) {
      expect(decodeDatabaseRestoreJournalRecord(value, expected)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_JSON',
      })
    }
    expect(coercionCalls).toBe(0)
    expect(iteratorReads).toBe(0)
  })

  it('accepts exactly 2048 UTF-16 units and rejects longer, BOM, NUL, and trailing text', () => {
    const canonicalText =
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}'
    const expected: ExpectedRecord = { requestId: ID_A, phase: 'prepared', revision: 0 }
    const exactText = ' '.repeat(2048 - canonicalText.length) + canonicalText
    const tooLongText = ' ' + exactText

    expect(exactText.length).toBe(2048)
    expect(decodeDatabaseRestoreJournalRecord(exactText, expected)).toEqual({
      ok: true,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'prepared',
        revision: 0,
      },
      verification: 'database-only-journal-record-decoded',
      restoreReady: false,
    })
    expect(decodeDatabaseRestoreJournalRecord(tooLongText, expected)).toEqual({
      ok: false,
      code: 'INVALID_RESTORE_JOURNAL_JSON',
    })
    expect(decodeDatabaseRestoreJournalRecord('', expected)).toEqual({
      ok: false,
      code: 'INVALID_RESTORE_JOURNAL_JSON',
    })
    for (const invalidText of [
      '\uFEFF' + canonicalText,
      canonicalText + '\u0000',
      canonicalText + ' trailing',
    ]) {
      expect(decodeDatabaseRestoreJournalRecord(invalidText, expected)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_JSON',
      })
    }
  })

  it('rejects same-value and different-value duplicate occurrences of every literal key', () => {
    const expected: ExpectedRecord = { requestId: ID_A, phase: 'prepared', revision: 0 }
    const duplicateTexts: ReadonlyArray<string> = [
      '{"formatVersion":1,"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}',
      '{"formatVersion":1,"formatVersion":2,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","scope":"other-scope","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","requestId":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","phase":"prepared","revision":0}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","phase":"prepared","revision":0}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","phase":"original-moved","revision":0}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0,"revision":0}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0,"revision":1}',
    ]

    for (const text of duplicateTexts) {
      expect(decodeDatabaseRestoreJournalRecord(text, expected)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_JSON',
      })
    }
  })

  it('rejects duplicate keys whose Unicode escape decodes to the same name', () => {
    const text =
      '{"format\\u0056ersion":1,"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}'
    const expected: ExpectedRecord = { requestId: ID_A, phase: 'prepared', revision: 0 }

    expect(decodeDatabaseRestoreJournalRecord(text, expected)).toEqual({
      ok: false,
      code: 'INVALID_RESTORE_JOURNAL_JSON',
    })
  })

  it('rejects missing, unknown, and prototype-pollution keys without changing prototypes', () => {
    const expected: ExpectedRecord = { requestId: ID_A, phase: 'prepared', revision: 0 }
    const invalidTexts: ReadonlyArray<string> = [
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared"}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0,"extra":1}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0,"__proto__":"polluted"}',
    ]

    for (const text of invalidTexts) {
      expect(decodeDatabaseRestoreJournalRecord(text, expected)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_JSON',
      })
    }
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')).toBe(false)
  })

  it('rejects malformed JSON tokens and nonflat JSON values as syntax failures', () => {
    const expected: ExpectedRecord = { requestId: ID_A, phase: 'prepared', revision: 0 }
    const invalidTexts: ReadonlyArray<string> = [
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0',
      '{"formatVersion":1,,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":{"id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"},"phase":"prepared","revision":0}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"],"phase":"prepared","revision":0}',
      '{"formatVersion":true,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}',
      '{"formatVersion":null,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}',
      '/*comment*/{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0,}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0} true',
    ]

    for (const text of invalidTexts) {
      expect(decodeDatabaseRestoreJournalRecord(text, expected)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_JSON',
      })
    }
  })

  it('classifies lexically valid but invalid record values separately from JSON syntax', () => {
    const expected: ExpectedRecord = { requestId: ID_A, phase: 'prepared', revision: 0 }
    const invalidRecordTexts: ReadonlyArray<string> = [
      '{"formatVersion":"1","scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}',
      '{"formatVersion":1,"scope":"wrong-scope","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":7,"phase":"prepared","revision":0}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"future-phase","revision":0}',
    ]

    for (const text of invalidRecordTexts) {
      expect(decodeDatabaseRestoreJournalRecord(text, expected)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_RECORD',
      })
    }
  })

  it('normalizes valid numeric spellings and rejects negative zero, overflow, and bad number tokens', () => {
    const expected: ExpectedRecord = { requestId: ID_A, phase: 'prepared', revision: 0 }
    const equivalentTexts: ReadonlyArray<string> = [
      '{"formatVersion":1.0,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0.0}',
      '{"formatVersion":1e0,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}',
    ]
    const normalizedText =
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}'

    for (const text of equivalentTexts) {
      const decoded = decodeDatabaseRestoreJournalRecord(text, expected)
      expect(decoded).toEqual({
        ok: true,
        journal: {
          formatVersion: 1,
          scope: 'database-only-restore-journal',
          requestId: ID_A,
          phase: 'prepared',
          revision: 0,
        },
        verification: 'database-only-journal-record-decoded',
        restoreReady: false,
      })
      if (decoded.ok) {
        expect(encodeDatabaseRestoreJournalRecord(decoded.journal, expected)).toEqual({
          ok: true,
          text: normalizedText,
          verification: 'database-only-journal-record-encoded',
          restoreReady: false,
        })
      }
    }

    for (const text of [
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":-0}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":-0e0}',
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":1e309}',
    ]) {
      expect(decodeDatabaseRestoreJournalRecord(text, expected)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_RECORD',
      })
    }
    for (const text of [
      '{"formatVersion":01,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}',
      '{"formatVersion":1e,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}',
    ]) {
      expect(decodeDatabaseRestoreJournalRecord(text, expected)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_JSON',
      })
    }
  })

  it('decodes Unicode-escaped keys and values before validating record semantics', () => {
    const validEscapedText =
      '{"format\\u0056ersion":1,"scope":"\\u0064atabase-only-restore-journal","requestId":"\\u0061aaaaaaa-\\u0061aaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"pre\\u0070ared","revision":0}'
    const invalidIdText =
      '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"\\u0041aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}'
    const invalidScopeText =
      '{"formatVersion":1,"scope":"database-only\\u0000-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}'
    const expected: ExpectedRecord = { requestId: ID_A, phase: 'prepared', revision: 0 }

    expect(decodeDatabaseRestoreJournalRecord(validEscapedText, expected)).toEqual({
      ok: true,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'prepared',
        revision: 0,
      },
      verification: 'database-only-journal-record-decoded',
      restoreReady: false,
    })
    expect(decodeDatabaseRestoreJournalRecord(invalidIdText, expected)).toEqual({
      ok: false,
      code: 'INVALID_RESTORE_JOURNAL_RECORD',
    })
    expect(decodeDatabaseRestoreJournalRecord(invalidScopeText, expected)).toEqual({
      ok: false,
      code: 'INVALID_RESTORE_JOURNAL_RECORD',
    })
  })

  it('returns exact two-field failures without echoing rejected input or exception details', () => {
    const expected: ExpectedRecord = { requestId: ID_A, phase: 'prepared', revision: 0 }
    const rejectedText = 'synthetic-untrusted-journal-marker-8721'
    const invalidJournal = {
      formatVersion: 1,
      scope: 'database-only-restore-journal',
      requestId: ID_A,
      phase: 'prepared',
      revision: 0,
      privateMarker: 'synthetic-private-path-marker',
    }

    expect(decodeDatabaseRestoreJournalRecord(rejectedText, expected)).toEqual({
      ok: false,
      code: 'INVALID_RESTORE_JOURNAL_JSON',
    })
    expect(encodeDatabaseRestoreJournalRecord(invalidJournal, expected)).toEqual({
      ok: false,
      code: 'INVALID_RESTORE_JOURNAL_RECORD',
    })
  })

  it('rejects encoder accessors, symbols, nonenumerable fields, class objects, and reflection failures', () => {
    let getterCalls = 0
    let expectedGetterCalls = 0
    const accessorJournal = {
      formatVersion: 1,
      scope: 'database-only-restore-journal',
      requestId: ID_A,
      get phase() {
        getterCalls += 1
        return 'prepared'
      },
      revision: 0,
    }
    const symbolJournal = {
      formatVersion: 1,
      scope: 'database-only-restore-journal',
      requestId: ID_A,
      phase: 'prepared',
      revision: 0,
    }
    Object.defineProperty(symbolJournal, Symbol('extra'), { value: true, enumerable: true })
    const nonenumerableJournal = {
      formatVersion: 1,
      scope: 'database-only-restore-journal',
      requestId: ID_A,
      phase: 'prepared',
      revision: 0,
    }
    Object.defineProperty(nonenumerableJournal, 'revision', { value: 0, enumerable: false })
    const accessorExpected = {
      requestId: ID_A,
      get phase() {
        expectedGetterCalls += 1
        return 'prepared'
      },
      revision: 0,
    }
    const symbolExpected = { requestId: ID_A, phase: 'prepared', revision: 0 }
    Object.defineProperty(symbolExpected, Symbol('extra'), { value: true, enumerable: true })
    const nonenumerableExpected = { requestId: ID_A, phase: 'prepared', revision: 0 }
    Object.defineProperty(nonenumerableExpected, 'revision', { value: 0, enumerable: false })
    class JournalRecordClass {
      formatVersion = 1
      scope = 'database-only-restore-journal'
      requestId = ID_A
      phase = 'prepared'
      revision = 0
    }
    class ExpectedRecordClass {
      requestId = ID_A
      phase = 'prepared'
      revision = 0
    }
    const throwingJournal = new Proxy(
      {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'prepared',
        revision: 0,
      },
      {
        ownKeys() {
          throw new Error('synthetic reflection marker')
        },
      },
    )
    const throwingExpected = new Proxy(
      { requestId: ID_A, phase: 'prepared', revision: 0 },
      {
        ownKeys() {
          throw new Error('synthetic expected reflection marker')
        },
      },
    )
    const expected: ExpectedRecord = { requestId: ID_A, phase: 'prepared', revision: 0 }

    for (const journal of [
      accessorJournal,
      symbolJournal,
      nonenumerableJournal,
      new JournalRecordClass(),
      throwingJournal,
    ]) {
      expect(encodeDatabaseRestoreJournalRecord(journal, expected)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_RECORD',
      })
    }
    expect(getterCalls).toBe(0)
    for (const invalidExpected of [
      accessorExpected,
      symbolExpected,
      nonenumerableExpected,
      new ExpectedRecordClass(),
      throwingExpected,
    ]) {
      expect(encodeDatabaseRestoreJournalRecord({
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'prepared',
        revision: 0,
      }, invalidExpected)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_RECORD',
      })
    }
    expect(expectedGetterCalls).toBe(0)
  })

  it('reads each controlled proxy field descriptor once without property or coercion access', () => {
    const descriptorReads = new Map<string, number>()
    let propertyReads = 0
    const target = {
      formatVersion: 1,
      scope: 'database-only-restore-journal',
      requestId: ID_A,
      phase: 'prepared',
      revision: 0,
    }
    const journal = new Proxy(target, {
      get(current, property) {
        propertyReads += 1
        return Reflect.get(current, property)
      },
      getOwnPropertyDescriptor(current, property) {
        if (typeof property === 'string') {
          descriptorReads.set(property, (descriptorReads.get(property) ?? 0) + 1)
        }
        return Reflect.getOwnPropertyDescriptor(current, property)
      },
    })
    const expectedDescriptorReads = new Map<string, number>()
    let expectedPropertyReads = 0
    const expectedTarget: ExpectedRecord = { requestId: ID_A, phase: 'prepared', revision: 0 }
    const expected = new Proxy(expectedTarget, {
      get(current, property) {
        expectedPropertyReads += 1
        return Reflect.get(current, property)
      },
      getOwnPropertyDescriptor(current, property) {
        if (typeof property === 'string') {
          expectedDescriptorReads.set(property, (expectedDescriptorReads.get(property) ?? 0) + 1)
        }
        return Reflect.getOwnPropertyDescriptor(current, property)
      },
    })

    expect(encodeDatabaseRestoreJournalRecord(journal, expected)).toEqual({
      ok: true,
      text: '{"formatVersion":1,"scope":"database-only-restore-journal","requestId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","phase":"prepared","revision":0}',
      verification: 'database-only-journal-record-encoded',
      restoreReady: false,
    })
    for (const key of ['formatVersion', 'scope', 'requestId', 'phase', 'revision']) {
      expect(descriptorReads.get(key)).toBe(1)
    }
    expect(propertyReads).toBe(0)
    for (const key of ['requestId', 'phase', 'revision']) {
      expect(expectedDescriptorReads.get(key)).toBe(1)
    }
    expect(expectedPropertyReads).toBe(0)
  })

  it('validates the public pair boundary and accepts frozen and null-prototype data records', () => {
    let getterCalls = 0
    const ordinaryJournal: JournalRecord = {
      formatVersion: 1,
      scope: 'database-only-restore-journal',
      requestId: ID_A,
      phase: 'prepared',
      revision: 0,
    }
    const ordinaryExpected: ExpectedRecord = { requestId: ID_A, phase: 'prepared', revision: 0 }
    const extraPair = { journal: ordinaryJournal, expected: ordinaryExpected, extra: true }
    const accessorPair = {
      get journal() {
        getterCalls += 1
        return ordinaryJournal
      },
      expected: ordinaryExpected,
    }
    const throwingPair = new Proxy(
      { journal: ordinaryJournal, expected: ordinaryExpected },
      {
        ownKeys() {
          throw new Error('synthetic pair reflection marker')
        },
      },
    )
    const frozenJournal = Object.freeze({ ...ordinaryJournal })
    const frozenExpected = Object.freeze({ ...ordinaryExpected })
    const frozenPair = Object.freeze({ journal: frozenJournal, expected: frozenExpected })
    const nullJournal = Object.create(null) as JournalRecord
    Object.defineProperties(nullJournal, {
      formatVersion: { value: 1, enumerable: true },
      scope: { value: 'database-only-restore-journal', enumerable: true },
      requestId: { value: ID_A, enumerable: true },
      phase: { value: 'prepared', enumerable: true },
      revision: { value: 0, enumerable: true },
    })
    const nullExpected = Object.create(null) as ExpectedRecord
    Object.defineProperties(nullExpected, {
      requestId: { value: ID_A, enumerable: true },
      phase: { value: 'prepared', enumerable: true },
      revision: { value: 0, enumerable: true },
    })
    const nullPair = Object.create(null) as {
      journal: JournalRecord
      expected: ExpectedRecord
    }
    Object.defineProperties(nullPair, {
      journal: { value: nullJournal, enumerable: true },
      expected: { value: nullExpected, enumerable: true },
    })

    expect(validateDatabaseRestoreJournalRecordPair(extraPair)).toEqual({
      ok: false,
      code: 'INVALID_RESTORE_JOURNAL_RECORD',
    })
    expect(validateDatabaseRestoreJournalRecordPair(accessorPair)).toEqual({
      ok: false,
      code: 'INVALID_RESTORE_JOURNAL_RECORD',
    })
    expect(validateDatabaseRestoreJournalRecordPair({ journal: ordinaryJournal })).toEqual({
      ok: false,
      code: 'INVALID_RESTORE_JOURNAL_RECORD',
    })
    expect(validateDatabaseRestoreJournalRecordPair(throwingPair)).toEqual({
      ok: false,
      code: 'INVALID_RESTORE_JOURNAL_RECORD',
    })
    expect(validateDatabaseRestoreJournalRecordPair(frozenPair)).toEqual({
      ok: true,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'prepared',
        revision: 0,
      },
      verification: 'database-only-journal-record-pair',
      restoreReady: false,
    })
    expect(validateDatabaseRestoreJournalRecordPair(nullPair)).toEqual({
      ok: true,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'prepared',
        revision: 0,
      },
      verification: 'database-only-journal-record-pair',
      restoreReady: false,
    })
    expect(getterCalls).toBe(0)
  })

  it('round-trips into the real plan seam and rejects the advanced record with the old expected state', () => {
    const originalJournal: JournalRecord = {
      formatVersion: 1,
      scope: 'database-only-restore-journal',
      requestId: ID_A,
      phase: 'prepared',
      revision: 0,
    }
    const oldExpected: ExpectedRecord = { requestId: ID_A, phase: 'prepared', revision: 0 }
    const encoded = encodeDatabaseRestoreJournalRecord(originalJournal, oldExpected)
    if (encoded.ok !== true) throw new Error('The hand-written prepared record was rejected')
    const decoded = decodeDatabaseRestoreJournalRecord(encoded.text, oldExpected)
    if (decoded.ok !== true) throw new Error('The hand-written journal text was rejected')

    expect(planDatabaseRestoreJournalUpdate({
      journal: decoded.journal,
      expected: { requestId: ID_A, phase: 'prepared', revision: 0 },
      transition: {
        nextPhase: 'original-moved',
        target: 'absent',
        rollback: 'verified',
        offline: 'confirmed',
        connections: 'clear',
        sidecars: 'clear',
        schema: 'matched',
      },
    })).toEqual({
      ok: true,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: ID_A,
        phase: 'original-moved',
        revision: 1,
      },
      verification: 'database-only-journal-update-plan',
      restoreReady: false,
    })
    const advancedJournal: JournalRecord = {
      formatVersion: 1,
      scope: 'database-only-restore-journal',
      requestId: ID_A,
      phase: 'original-moved',
      revision: 1,
    }
    expect(validateDatabaseRestoreJournalRecordPair({
      journal: advancedJournal,
      expected: oldExpected,
    })).toEqual({
      ok: false,
      code: 'RESTORE_JOURNAL_MISMATCH',
    })
  })
})
