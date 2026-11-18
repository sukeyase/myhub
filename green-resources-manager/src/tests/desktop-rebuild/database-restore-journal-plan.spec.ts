// @vitest-environment node
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

type Phase = 'prepared' | 'original-moved' | 'candidate-installed' | 'committed' | 'rolled-back'
type Target = 'original-verified' | 'candidate-verified' | 'rollback-verified' | 'absent' | 'unverified'
type Rollback = 'verified' | 'absent' | 'unverified'
type Offline = 'confirmed' | 'not-confirmed'
type Connections = 'clear' | 'blocked' | 'unknown'
type Sidecars = 'clear' | 'blocked' | 'unknown'
type Schema = 'matched' | 'mismatch' | 'unknown'

type JournalRecord = {
  formatVersion: 1
  scope: 'database-only-restore-journal'
  requestId: string
  phase: Phase
  revision: number
}

type ExpectedRecord = Pick<JournalRecord, 'requestId' | 'phase' | 'revision'>

type TransitionFacts = {
  nextPhase: Phase
  target: Target
  rollback: Rollback
  offline: Offline
  connections: Connections
  sidecars: Sidecars
  schema: Schema
}

type PlanDecision =
  | {
      ok: true
      journal: JournalRecord
      verification: 'database-only-journal-update-plan'
      restoreReady: false
    }
  | { ok: false; code: string }

const require = createRequire(import.meta.url)
const { planDatabaseRestoreJournalUpdate } = require(
  '../../../electron/services/database-restore-journal-plan',
) as {
  planDatabaseRestoreJournalUpdate: (input: unknown) => PlanDecision
}

const REQUEST_ID = 'a1111111-1111-4111-8111-111111111111'
const OTHER_REQUEST_ID = '22222222-2222-4222-8222-222222222222'

const baseJournal: JournalRecord = {
  formatVersion: 1,
  scope: 'database-only-restore-journal',
  requestId: REQUEST_ID,
  phase: 'prepared',
  revision: 0,
}

const baseExpected: ExpectedRecord = {
  requestId: REQUEST_ID,
  phase: 'prepared',
  revision: 0,
}

const baseTransition: TransitionFacts = {
  nextPhase: 'original-moved',
  target: 'absent',
  rollback: 'verified',
  offline: 'confirmed',
  connections: 'clear',
  sidecars: 'clear',
  schema: 'matched',
}

const phaseValues: readonly Phase[] = [
  'prepared',
  'original-moved',
  'candidate-installed',
  'committed',
  'rolled-back',
]

const targetValues: readonly Target[] = [
  'original-verified',
  'candidate-verified',
  'rollback-verified',
  'absent',
  'unverified',
]

const rollbackValues: readonly Rollback[] = ['verified', 'absent', 'unverified']
const offlineValues: readonly Offline[] = ['confirmed', 'not-confirmed']
const connectionValues: readonly Connections[] = ['clear', 'blocked', 'unknown']
const sidecarValues: readonly Sidecars[] = ['clear', 'blocked', 'unknown']
const schemaValues: readonly Schema[] = ['matched', 'mismatch', 'unknown']

describe('planDatabaseRestoreJournalUpdate', () => {
  it('records prepared to original-moved as revision 1 with a false-ready plan', () => {
    expect(planDatabaseRestoreJournalUpdate({
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: REQUEST_ID,
        phase: 'prepared',
        revision: 0,
      },
      expected: { requestId: REQUEST_ID, phase: 'prepared', revision: 0 },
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
        requestId: REQUEST_ID,
        phase: 'original-moved',
        revision: 1,
      },
      verification: 'database-only-journal-update-plan',
      restoreReady: false,
    })
  })

  it('records original-moved to candidate-installed as revision 2', () => {
    expect(planDatabaseRestoreJournalUpdate({
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: REQUEST_ID,
        phase: 'original-moved',
        revision: 1,
      },
      expected: { requestId: REQUEST_ID, phase: 'original-moved', revision: 1 },
      transition: {
        nextPhase: 'candidate-installed',
        target: 'candidate-verified',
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
        requestId: REQUEST_ID,
        phase: 'candidate-installed',
        revision: 2,
      },
      verification: 'database-only-journal-update-plan',
      restoreReady: false,
    })
  })

  it('records candidate-installed to committed as revision 3', () => {
    expect(planDatabaseRestoreJournalUpdate({
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: REQUEST_ID,
        phase: 'candidate-installed',
        revision: 2,
      },
      expected: { requestId: REQUEST_ID, phase: 'candidate-installed', revision: 2 },
      transition: {
        nextPhase: 'committed',
        target: 'candidate-verified',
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
        requestId: REQUEST_ID,
        phase: 'committed',
        revision: 3,
      },
      verification: 'database-only-journal-update-plan',
      restoreReady: false,
    })
  })

  it('records rollback from prepared at revision 1', () => {
    expect(planDatabaseRestoreJournalUpdate({
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: REQUEST_ID,
        phase: 'prepared',
        revision: 0,
      },
      expected: { requestId: REQUEST_ID, phase: 'prepared', revision: 0 },
      transition: {
        nextPhase: 'rolled-back',
        target: 'rollback-verified',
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
        requestId: REQUEST_ID,
        phase: 'rolled-back',
        revision: 1,
      },
      verification: 'database-only-journal-update-plan',
      restoreReady: false,
    })
  })

  it('records rollback from original-moved at revision 2', () => {
    expect(planDatabaseRestoreJournalUpdate({
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: REQUEST_ID,
        phase: 'original-moved',
        revision: 1,
      },
      expected: { requestId: REQUEST_ID, phase: 'original-moved', revision: 1 },
      transition: {
        nextPhase: 'rolled-back',
        target: 'rollback-verified',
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
        requestId: REQUEST_ID,
        phase: 'rolled-back',
        revision: 2,
      },
      verification: 'database-only-journal-update-plan',
      restoreReady: false,
    })
  })

  it('records rollback from candidate-installed at revision 3', () => {
    expect(planDatabaseRestoreJournalUpdate({
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: REQUEST_ID,
        phase: 'candidate-installed',
        revision: 2,
      },
      expected: { requestId: REQUEST_ID, phase: 'candidate-installed', revision: 2 },
      transition: {
        nextPhase: 'rolled-back',
        target: 'rollback-verified',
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
        requestId: REQUEST_ID,
        phase: 'rolled-back',
        revision: 3,
      },
      verification: 'database-only-journal-update-plan',
      restoreReady: false,
    })
  })

  it('rejects every next phase from committed and rolled-back records', () => {
    const terminalRecords: readonly { phase: Phase; revision: number }[] = [
      { phase: 'committed', revision: 3 },
      { phase: 'rolled-back', revision: 1 },
      { phase: 'rolled-back', revision: 2 },
      { phase: 'rolled-back', revision: 3 },
    ]

    for (const record of terminalRecords) {
      for (const nextPhase of phaseValues) {
        expect(planDatabaseRestoreJournalUpdate({
          journal: {
            formatVersion: 1,
            scope: 'database-only-restore-journal',
            requestId: REQUEST_ID,
            phase: record.phase,
            revision: record.revision,
          },
          expected: {
            requestId: REQUEST_ID,
            phase: record.phase,
            revision: record.revision,
          },
          transition: {
            nextPhase,
            target: 'candidate-verified',
            rollback: 'verified',
            offline: 'confirmed',
            connections: 'clear',
            sidecars: 'clear',
            schema: 'matched',
          },
        })).toEqual({ ok: false, code: 'PHASE_TRANSITION_NOT_ALLOWED' })
      }
    }
  })

  it('rejects malformed journal version, scope, field sets, and phase', () => {
    const malformedJournals: readonly unknown[] = [
      { ...baseJournal, formatVersion: 2 },
      { ...baseJournal, scope: 'other-scope' },
      {
        scope: 'database-only-restore-journal',
        requestId: REQUEST_ID,
        phase: 'prepared',
        revision: 0,
      },
      { ...baseJournal, extra: true },
      { ...baseJournal, phase: 'unknown' },
    ]

    for (const journal of malformedJournals) {
      expect(planDatabaseRestoreJournalUpdate({
        journal,
        expected: baseExpected,
        transition: baseTransition,
      })).toEqual({ ok: false, code: 'INVALID_RESTORE_JOURNAL_PLAN' })
    }
  })

  it('rejects journal phase-revision pairs and non-safe primitive revisions', () => {
    const malformedJournals: readonly unknown[] = [
      { ...baseJournal, revision: 1 },
      { ...baseJournal, revision: -1 },
      { ...baseJournal, revision: 0.5 },
      { ...baseJournal, revision: Number.MAX_SAFE_INTEGER + 1 },
      { ...baseJournal, revision: Number.NaN },
      { ...baseJournal, revision: Number.POSITIVE_INFINITY },
      { ...baseJournal, revision: new Number(1) },
      { ...baseJournal, revision: -0 },
    ]

    for (const journal of malformedJournals) {
      expect(planDatabaseRestoreJournalUpdate({
        journal,
        expected: baseExpected,
        transition: baseTransition,
      })).toEqual({ ok: false, code: 'INVALID_RESTORE_JOURNAL_PLAN' })
    }
  })

  it('rejects malformed expected journal descriptors before comparing values', () => {
    const malformedExpected: readonly unknown[] = [
      { requestId: REQUEST_ID, phase: 'prepared' },
      { ...baseExpected, extra: true },
      { ...baseExpected, requestId: 'not-a-uuid' },
      { ...baseExpected, phase: 'unknown' },
      { ...baseExpected, phase: 'rolled-back', revision: 0 },
      { ...baseExpected, revision: Number.NaN },
    ]

    for (const expected of malformedExpected) {
      expect(planDatabaseRestoreJournalUpdate({
        journal: baseJournal,
        expected,
        transition: baseTransition,
      })).toEqual({ ok: false, code: 'INVALID_RESTORE_JOURNAL_PLAN' })
    }
  })

  it('rejects noncanonical and boxed IDs without coercion or iteration', () => {
    expect(REQUEST_ID.toUpperCase()).not.toBe(REQUEST_ID)
    let conversionCalls = 0
    const journalIdLure = {
      toString() {
        conversionCalls += 1
        return REQUEST_ID
      },
      valueOf() {
        conversionCalls += 1
        return REQUEST_ID
      },
      [Symbol.toPrimitive]() {
        conversionCalls += 1
        return REQUEST_ID
      },
      [Symbol.iterator]() {
        conversionCalls += 1
        return [][Symbol.iterator]()
      },
    }
    const expectedIdLure = {
      toString() {
        conversionCalls += 1
        return REQUEST_ID
      },
      [Symbol.iterator]() {
        conversionCalls += 1
        return [][Symbol.iterator]()
      },
    }
    const invalidIdInputs: readonly unknown[] = [
      {
        journal: { ...baseJournal, requestId: new String(REQUEST_ID) },
        expected: baseExpected,
        transition: baseTransition,
      },
      {
        journal: baseJournal,
        expected: { ...baseExpected, requestId: new String(REQUEST_ID) },
        transition: baseTransition,
      },
      {
        journal: { ...baseJournal, requestId: REQUEST_ID.toUpperCase() },
        expected: baseExpected,
        transition: baseTransition,
      },
      {
        journal: baseJournal,
        expected: { ...baseExpected, requestId: ' ' + REQUEST_ID },
        transition: baseTransition,
      },
      {
        journal: { ...baseJournal, requestId: journalIdLure },
        expected: baseExpected,
        transition: baseTransition,
      },
      {
        journal: baseJournal,
        expected: { ...baseExpected, requestId: expectedIdLure },
        transition: baseTransition,
      },
      {
        journal: { ...baseJournal, requestId: 'a'.repeat(4096) },
        expected: baseExpected,
        transition: baseTransition,
      },
    ]

    for (const input of invalidIdInputs) {
      expect(planDatabaseRestoreJournalUpdate(input)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_PLAN',
      })
    }
    expect(conversionCalls).toBe(0)
  })

  it('rejects two valid but different request IDs as a journal mismatch', () => {
    expect(planDatabaseRestoreJournalUpdate({
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: REQUEST_ID,
        phase: 'prepared',
        revision: 0,
      },
      expected: {
        requestId: OTHER_REQUEST_ID,
        phase: 'prepared',
        revision: 0,
      },
      transition: {
        nextPhase: 'original-moved',
        target: 'absent',
        rollback: 'verified',
        offline: 'confirmed',
        connections: 'clear',
        sidecars: 'clear',
        schema: 'matched',
      },
    })).toEqual({ ok: false, code: 'RESTORE_JOURNAL_MISMATCH' })
  })

  it('reports valid phase and revision mismatches before an unsatisfied planner gate', () => {
    const mismatchInputs: readonly unknown[] = [
      {
        journal: {
          formatVersion: 1,
          scope: 'database-only-restore-journal',
          requestId: REQUEST_ID,
          phase: 'prepared',
          revision: 0,
        },
        expected: {
          requestId: REQUEST_ID,
          phase: 'committed',
          revision: 3,
        },
        transition: { ...baseTransition, offline: 'not-confirmed' },
      },
      {
        journal: {
          formatVersion: 1,
          scope: 'database-only-restore-journal',
          requestId: REQUEST_ID,
          phase: 'rolled-back',
          revision: 1,
        },
        expected: {
          requestId: REQUEST_ID,
          phase: 'rolled-back',
          revision: 2,
        },
        transition: { ...baseTransition, offline: 'not-confirmed' },
      },
    ]

    for (const input of mismatchInputs) {
      expect(planDatabaseRestoreJournalUpdate(input)).toEqual({
        ok: false,
        code: 'RESTORE_JOURNAL_MISMATCH',
      })
    }
  })

  it('rejects structural traps and captures each descriptor once on valid proxies', () => {
    let getterCalls = 0
    const outerAccessor = Object.defineProperties({}, {
      journal: {
        enumerable: true,
        configurable: true,
        get() {
          getterCalls += 1
          return { ...baseJournal }
        },
      },
      expected: { enumerable: true, configurable: true, writable: true, value: { ...baseExpected } },
      transition: { enumerable: true, configurable: true, writable: true, value: { ...baseTransition } },
    })
    const outerSymbol = {
      journal: { ...baseJournal },
      expected: { ...baseExpected },
      transition: { ...baseTransition },
      [Symbol('extra')]: true,
    }
    const outerHidden = {
      journal: { ...baseJournal },
      expected: { ...baseExpected },
      transition: { ...baseTransition },
    }
    Object.defineProperty(outerHidden, 'transition', {
      configurable: true,
      enumerable: false,
      writable: true,
      value: { ...baseTransition },
    })
    const outerClass = Object.assign(new (class {})(), {
      journal: { ...baseJournal },
      expected: { ...baseExpected },
      transition: { ...baseTransition },
    })

    const journalAccessor = { ...baseJournal }
    Object.defineProperty(journalAccessor, 'requestId', {
      configurable: true,
      enumerable: true,
      get() {
        getterCalls += 1
        return REQUEST_ID
      },
    })
    const journalSymbol = { ...baseJournal, [Symbol('extra')]: true }
    const journalHidden = { ...baseJournal }
    Object.defineProperty(journalHidden, 'revision', {
      configurable: true,
      enumerable: false,
      writable: true,
      value: 0,
    })
    const journalClass = Object.assign(new (class {})(), { ...baseJournal })

    const expectedAccessor = { ...baseExpected }
    Object.defineProperty(expectedAccessor, 'requestId', {
      configurable: true,
      enumerable: true,
      get() {
        getterCalls += 1
        return REQUEST_ID
      },
    })
    const expectedSymbol = { ...baseExpected, [Symbol('extra')]: true }
    const expectedHidden = { ...baseExpected }
    Object.defineProperty(expectedHidden, 'revision', {
      configurable: true,
      enumerable: false,
      writable: true,
      value: 0,
    })
    const expectedClass = Object.assign(new (class {})(), { ...baseExpected })

    const transitionAccessor = { ...baseTransition }
    Object.defineProperty(transitionAccessor, 'nextPhase', {
      configurable: true,
      enumerable: true,
      get() {
        getterCalls += 1
        return 'original-moved'
      },
    })
    const transitionSymbol = { ...baseTransition, [Symbol('extra')]: true }
    const transitionHidden = { ...baseTransition }
    Object.defineProperty(transitionHidden, 'schema', {
      configurable: true,
      enumerable: false,
      writable: true,
      value: 'matched',
    })
    const transitionClass = Object.assign(new (class {})(), { ...baseTransition })

    const throwingOuter = new Proxy({
      journal: { ...baseJournal },
      expected: { ...baseExpected },
      transition: { ...baseTransition },
    }, {
      ownKeys() {
        throw new Error('controlled reflection failure')
      },
    })
    const throwingJournal = new Proxy({ ...baseJournal }, {
      getPrototypeOf() {
        throw new Error('controlled reflection failure')
      },
    })
    const throwingExpected = new Proxy({ ...baseExpected }, {
      getOwnPropertyDescriptor() {
        throw new Error('controlled reflection failure')
      },
    })
    const throwingTransition = new Proxy({ ...baseTransition }, {
      ownKeys() {
        throw new Error('controlled reflection failure')
      },
    })

    const invalidShapes: readonly unknown[] = [
      outerAccessor,
      outerSymbol,
      outerHidden,
      outerClass,
      { journal: journalAccessor, expected: baseExpected, transition: baseTransition },
      { journal: journalSymbol, expected: baseExpected, transition: baseTransition },
      { journal: journalHidden, expected: baseExpected, transition: baseTransition },
      { journal: journalClass, expected: baseExpected, transition: baseTransition },
      { journal: baseJournal, expected: expectedAccessor, transition: baseTransition },
      { journal: baseJournal, expected: expectedSymbol, transition: baseTransition },
      { journal: baseJournal, expected: expectedHidden, transition: baseTransition },
      { journal: baseJournal, expected: expectedClass, transition: baseTransition },
      { journal: baseJournal, expected: baseExpected, transition: transitionAccessor },
      { journal: baseJournal, expected: baseExpected, transition: transitionSymbol },
      { journal: baseJournal, expected: baseExpected, transition: transitionHidden },
      { journal: baseJournal, expected: baseExpected, transition: transitionClass },
      throwingOuter,
      { journal: throwingJournal, expected: baseExpected, transition: baseTransition },
      { journal: baseJournal, expected: throwingExpected, transition: baseTransition },
      { journal: baseJournal, expected: baseExpected, transition: throwingTransition },
    ]

    for (const input of invalidShapes) {
      expect(planDatabaseRestoreJournalUpdate(input)).toEqual({
        ok: false,
        code: 'INVALID_RESTORE_JOURNAL_PLAN',
      })
    }
    expect(getterCalls).toBe(0)

    const outerReads = { journal: 0, expected: 0, transition: 0 }
    const journalReads = { formatVersion: 0, scope: 0, requestId: 0, phase: 0, revision: 0 }
    const expectedReads = { requestId: 0, phase: 0, revision: 0 }
    const transitionReads = {
      nextPhase: 0,
      target: 0,
      rollback: 0,
      offline: 0,
      connections: 0,
      sidecars: 0,
      schema: 0,
    }
    const proxiedJournal = new Proxy({ ...baseJournal }, {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'formatVersion') journalReads.formatVersion += 1
        if (key === 'scope') journalReads.scope += 1
        if (key === 'requestId') journalReads.requestId += 1
        if (key === 'phase') journalReads.phase += 1
        if (key === 'revision') journalReads.revision += 1
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    })
    const proxiedExpected = new Proxy({ ...baseExpected }, {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'requestId') expectedReads.requestId += 1
        if (key === 'phase') expectedReads.phase += 1
        if (key === 'revision') expectedReads.revision += 1
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    })
    const proxiedTransition = new Proxy({ ...baseTransition }, {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'nextPhase') transitionReads.nextPhase += 1
        if (key === 'target') transitionReads.target += 1
        if (key === 'rollback') transitionReads.rollback += 1
        if (key === 'offline') transitionReads.offline += 1
        if (key === 'connections') transitionReads.connections += 1
        if (key === 'sidecars') transitionReads.sidecars += 1
        if (key === 'schema') transitionReads.schema += 1
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    })
    const proxiedInput = new Proxy({
      journal: proxiedJournal,
      expected: proxiedExpected,
      transition: proxiedTransition,
    }, {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'journal') outerReads.journal += 1
        if (key === 'expected') outerReads.expected += 1
        if (key === 'transition') outerReads.transition += 1
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    })

    expect(planDatabaseRestoreJournalUpdate(proxiedInput)).toEqual({
      ok: true,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: REQUEST_ID,
        phase: 'original-moved',
        revision: 1,
      },
      verification: 'database-only-journal-update-plan',
      restoreReady: false,
    })
    expect(outerReads).toEqual({ journal: 1, expected: 1, transition: 1 })
    expect(journalReads).toEqual({
      formatVersion: 1,
      scope: 1,
      requestId: 1,
      phase: 1,
      revision: 1,
    })
    expect(expectedReads).toEqual({ requestId: 1, phase: 1, revision: 1 })
    expect(transitionReads).toEqual({
      nextPhase: 1,
      target: 1,
      rollback: 1,
      offline: 1,
      connections: 1,
      sidecars: 1,
      schema: 1,
    })
  })

  it('preserves real planner gate order, edge rejection, facts rejection, and invalid vocabulary', () => {
    const plannerCases: readonly { input: unknown; expected: PlanDecision }[] = [
      {
        input: {
          journal: baseJournal,
          expected: baseExpected,
          transition: { ...baseTransition, offline: 'not-confirmed' },
        },
        expected: { ok: false, code: 'OFFLINE_NOT_CONFIRMED' },
      },
      {
        input: {
          journal: baseJournal,
          expected: baseExpected,
          transition: { ...baseTransition, connections: 'blocked' },
        },
        expected: { ok: false, code: 'CONNECTIONS_NOT_CLEAR' },
      },
      {
        input: {
          journal: baseJournal,
          expected: baseExpected,
          transition: { ...baseTransition, sidecars: 'unknown' },
        },
        expected: { ok: false, code: 'SIDECARS_NOT_CLEAR' },
      },
      {
        input: {
          journal: baseJournal,
          expected: baseExpected,
          transition: { ...baseTransition, schema: 'mismatch' },
        },
        expected: { ok: false, code: 'SCHEMA_NOT_MATCHED' },
      },
      {
        input: {
          journal: baseJournal,
          expected: baseExpected,
          transition: { ...baseTransition, nextPhase: 'candidate-installed', target: 'candidate-verified' },
        },
        expected: { ok: false, code: 'PHASE_TRANSITION_NOT_ALLOWED' },
      },
      {
        input: {
          journal: {
            formatVersion: 1,
            scope: 'database-only-restore-journal',
            requestId: REQUEST_ID,
            phase: 'original-moved',
            revision: 1,
          },
          expected: { requestId: REQUEST_ID, phase: 'original-moved', revision: 1 },
          transition: { ...baseTransition, nextPhase: 'prepared' },
        },
        expected: { ok: false, code: 'PHASE_TRANSITION_NOT_ALLOWED' },
      },
      {
        input: {
          journal: {
            formatVersion: 1,
            scope: 'database-only-restore-journal',
            requestId: REQUEST_ID,
            phase: 'candidate-installed',
            revision: 2,
          },
          expected: { requestId: REQUEST_ID, phase: 'candidate-installed', revision: 2 },
          transition: { ...baseTransition, nextPhase: 'candidate-installed', target: 'candidate-verified' },
        },
        expected: { ok: false, code: 'PHASE_TRANSITION_NOT_ALLOWED' },
      },
      {
        input: {
          journal: baseJournal,
          expected: baseExpected,
          transition: { ...baseTransition, target: 'original-verified' },
        },
        expected: { ok: false, code: 'PHASE_TRANSITION_FACTS_NOT_CONFIRMED' },
      },
      {
        input: {
          journal: baseJournal,
          expected: baseExpected,
          transition: { ...baseTransition, rollback: 'unverified' },
        },
        expected: { ok: false, code: 'PHASE_TRANSITION_FACTS_NOT_CONFIRMED' },
      },
      {
        input: {
          journal: baseJournal,
          expected: baseExpected,
          transition: { ...baseTransition, offline: 'unknown' },
        },
        expected: { ok: false, code: 'INVALID_INPUT' },
      },
    ]

    for (const row of plannerCases) {
      expect(planDatabaseRestoreJournalUpdate(row.input)).toEqual(row.expected)
    }
  })

  it('chains the three forward updates, rejects stale expected state, and allows repeated plans', () => {
    const first = planDatabaseRestoreJournalUpdate({
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: REQUEST_ID,
        phase: 'prepared',
        revision: 0,
      },
      expected: { requestId: REQUEST_ID, phase: 'prepared', revision: 0 },
      transition: {
        nextPhase: 'original-moved',
        target: 'absent',
        rollback: 'verified',
        offline: 'confirmed',
        connections: 'clear',
        sidecars: 'clear',
        schema: 'matched',
      },
    })
    expect(first).toEqual({
      ok: true,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: REQUEST_ID,
        phase: 'original-moved',
        revision: 1,
      },
      verification: 'database-only-journal-update-plan',
      restoreReady: false,
    })
    if (first.ok !== true) throw new Error('The first valid journal update was rejected')

    const second = planDatabaseRestoreJournalUpdate({
      journal: first.journal,
      expected: { requestId: REQUEST_ID, phase: 'original-moved', revision: 1 },
      transition: {
        nextPhase: 'candidate-installed',
        target: 'candidate-verified',
        rollback: 'verified',
        offline: 'confirmed',
        connections: 'clear',
        sidecars: 'clear',
        schema: 'matched',
      },
    })
    expect(second).toEqual({
      ok: true,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: REQUEST_ID,
        phase: 'candidate-installed',
        revision: 2,
      },
      verification: 'database-only-journal-update-plan',
      restoreReady: false,
    })
    if (second.ok !== true) throw new Error('The second valid journal update was rejected')

    const third = planDatabaseRestoreJournalUpdate({
      journal: second.journal,
      expected: { requestId: REQUEST_ID, phase: 'candidate-installed', revision: 2 },
      transition: {
        nextPhase: 'committed',
        target: 'candidate-verified',
        rollback: 'verified',
        offline: 'confirmed',
        connections: 'clear',
        sidecars: 'clear',
        schema: 'matched',
      },
    })
    expect(third).toEqual({
      ok: true,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: REQUEST_ID,
        phase: 'committed',
        revision: 3,
      },
      verification: 'database-only-journal-update-plan',
      restoreReady: false,
    })
    if (third.ok !== true) throw new Error('The third valid journal update was rejected')

    expect(planDatabaseRestoreJournalUpdate({
      journal: third.journal,
      expected: { requestId: REQUEST_ID, phase: 'candidate-installed', revision: 2 },
      transition: {
        nextPhase: 'committed',
        target: 'candidate-verified',
        rollback: 'verified',
        offline: 'confirmed',
        connections: 'clear',
        sidecars: 'clear',
        schema: 'matched',
      },
    })).toEqual({ ok: false, code: 'RESTORE_JOURNAL_MISMATCH' })

    const repeatableInput = {
      journal: { ...baseJournal },
      expected: { ...baseExpected },
      transition: { ...baseTransition },
    }
    expect(planDatabaseRestoreJournalUpdate(repeatableInput)).toEqual({
      ok: true,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: REQUEST_ID,
        phase: 'original-moved',
        revision: 1,
      },
      verification: 'database-only-journal-update-plan',
      restoreReady: false,
    })
    expect(planDatabaseRestoreJournalUpdate(repeatableInput)).toEqual({
      ok: true,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: REQUEST_ID,
        phase: 'original-moved',
        revision: 1,
      },
      verification: 'database-only-journal-update-plan',
      restoreReady: false,
    })
  })

  it('checks all 28350 journal and transition combinations against the six handwritten edges', () => {
    const recordStates: readonly { phase: Phase; revision: number }[] = [
      { phase: 'prepared', revision: 0 },
      { phase: 'original-moved', revision: 1 },
      { phase: 'candidate-installed', revision: 2 },
      { phase: 'committed', revision: 3 },
      { phase: 'rolled-back', revision: 1 },
      { phase: 'rolled-back', revision: 2 },
      { phase: 'rolled-back', revision: 3 },
    ]
    const expectedEdges: readonly { from: Phase; to: Phase; target: Target }[] = [
      { from: 'prepared', to: 'original-moved', target: 'absent' },
      { from: 'original-moved', to: 'candidate-installed', target: 'candidate-verified' },
      { from: 'candidate-installed', to: 'committed', target: 'candidate-verified' },
      { from: 'prepared', to: 'rolled-back', target: 'rollback-verified' },
      { from: 'original-moved', to: 'rolled-back', target: 'rollback-verified' },
      { from: 'candidate-installed', to: 'rolled-back', target: 'rollback-verified' },
    ]
    let combinationCount = 0

    for (const record of recordStates) {
      for (const nextPhase of phaseValues) {
        for (const target of targetValues) {
          for (const rollback of rollbackValues) {
            for (const offline of offlineValues) {
              for (const connections of connectionValues) {
                for (const sidecars of sidecarValues) {
                  for (const schema of schemaValues) {
                    let expected: PlanDecision
                    if (offline !== 'confirmed') {
                      expected = { ok: false, code: 'OFFLINE_NOT_CONFIRMED' }
                    } else if (connections !== 'clear') {
                      expected = { ok: false, code: 'CONNECTIONS_NOT_CLEAR' }
                    } else if (sidecars !== 'clear') {
                      expected = { ok: false, code: 'SIDECARS_NOT_CLEAR' }
                    } else if (schema !== 'matched') {
                      expected = { ok: false, code: 'SCHEMA_NOT_MATCHED' }
                    } else {
                      const edge = expectedEdges.find((candidate) =>
                        candidate.from === record.phase && candidate.to === nextPhase,
                      )
                      if (!edge) {
                        expected = { ok: false, code: 'PHASE_TRANSITION_NOT_ALLOWED' }
                      } else if (target !== edge.target || rollback !== 'verified') {
                        expected = { ok: false, code: 'PHASE_TRANSITION_FACTS_NOT_CONFIRMED' }
                      } else {
                        expected = {
                          ok: true,
                          journal: {
                            formatVersion: 1,
                            scope: 'database-only-restore-journal',
                            requestId: REQUEST_ID,
                            phase: edge.to,
                            revision: record.revision + 1,
                          },
                          verification: 'database-only-journal-update-plan',
                          restoreReady: false,
                        }
                      }
                    }

                    expect(planDatabaseRestoreJournalUpdate({
                      journal: {
                        formatVersion: 1,
                        scope: 'database-only-restore-journal',
                        requestId: REQUEST_ID,
                        phase: record.phase,
                        revision: record.revision,
                      },
                      expected: {
                        requestId: REQUEST_ID,
                        phase: record.phase,
                        revision: record.revision,
                      },
                      transition: {
                        nextPhase,
                        target,
                        rollback,
                        offline,
                        connections,
                        sidecars,
                        schema,
                      },
                    })).toEqual(expected)
                    combinationCount += 1
                  }
                }
              }
            }
          }
        }
      }
    }

    expect(combinationCount).toBe(28350)
  })

  it('accepts frozen and null-prototype inputs while keeping every result independent', () => {
    const frozenInput = Object.freeze({
      journal: Object.freeze({ ...baseJournal }),
      expected: Object.freeze({ ...baseExpected }),
      transition: Object.freeze({ ...baseTransition }),
    })
    expect(planDatabaseRestoreJournalUpdate(frozenInput)).toEqual({
      ok: true,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: REQUEST_ID,
        phase: 'original-moved',
        revision: 1,
      },
      verification: 'database-only-journal-update-plan',
      restoreReady: false,
    })

    const nullJournal = Object.assign(Object.create(null) as Record<string, unknown>, { ...baseJournal })
    const nullExpected = Object.assign(Object.create(null) as Record<string, unknown>, { ...baseExpected })
    const nullTransition = Object.assign(Object.create(null) as Record<string, unknown>, { ...baseTransition })
    const nullInput = Object.assign(Object.create(null) as Record<string, unknown>, {
      journal: nullJournal,
      expected: nullExpected,
      transition: nullTransition,
    })
    expect(planDatabaseRestoreJournalUpdate(nullInput)).toEqual({
      ok: true,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: REQUEST_ID,
        phase: 'original-moved',
        revision: 1,
      },
      verification: 'database-only-journal-update-plan',
      restoreReady: false,
    })

    const repeatedInput = {
      journal: { ...baseJournal },
      expected: { ...baseExpected },
      transition: { ...baseTransition },
    }
    const originalJournal = { ...repeatedInput.journal }
    const first = planDatabaseRestoreJournalUpdate(repeatedInput)
    const second = planDatabaseRestoreJournalUpdate(repeatedInput)
    expect(first).toEqual({
      ok: true,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: REQUEST_ID,
        phase: 'original-moved',
        revision: 1,
      },
      verification: 'database-only-journal-update-plan',
      restoreReady: false,
    })
    expect(second).toEqual({
      ok: true,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: REQUEST_ID,
        phase: 'original-moved',
        revision: 1,
      },
      verification: 'database-only-journal-update-plan',
      restoreReady: false,
    })
    if (first.ok !== true || second.ok !== true) {
      throw new Error('A repeated valid journal plan was rejected')
    }
    expect(first).not.toBe(second)
    expect(first.journal).not.toBe(second.journal)
    expect(first.journal).not.toBe(repeatedInput.journal)
    first.journal.phase = 'committed'
    first.journal.revision = 3
    expect(second.journal).toEqual({
      formatVersion: 1,
      scope: 'database-only-restore-journal',
      requestId: REQUEST_ID,
      phase: 'original-moved',
      revision: 1,
    })
    expect(repeatedInput.journal).toEqual(originalJournal)
    expect(planDatabaseRestoreJournalUpdate(repeatedInput)).toEqual({
      ok: true,
      journal: {
        formatVersion: 1,
        scope: 'database-only-restore-journal',
        requestId: REQUEST_ID,
        phase: 'original-moved',
        revision: 1,
      },
      verification: 'database-only-journal-update-plan',
      restoreReady: false,
    })
  })
})
