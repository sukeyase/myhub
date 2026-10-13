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
type RejectCode =
  | 'INVALID_INPUT'
  | 'OFFLINE_NOT_CONFIRMED'
  | 'CONNECTIONS_NOT_CLEAR'
  | 'SIDECARS_NOT_CLEAR'
  | 'SCHEMA_NOT_MATCHED'
  | 'PHASE_TRANSITION_NOT_ALLOWED'
  | 'PHASE_TRANSITION_FACTS_NOT_CONFIRMED'

type TransitionInput = {
  fromPhase: Phase
  nextPhase: Phase
  target: Target
  rollback: Rollback
  offline: Offline
  connections: Connections
  sidecars: Sidecars
  schema: Schema
}

type TransitionDecision =
  | {
      ok: true
      phase: Phase
      verification: 'database-only-phase-transition-plan'
      restoreReady: false
    }
  | { ok: false; code: RejectCode }

type RecoveryRejectCode =
  | 'INVALID_INPUT'
  | 'OFFLINE_NOT_CONFIRMED'
  | 'CONNECTIONS_NOT_CLEAR'
  | 'SIDECARS_NOT_CLEAR'
  | 'SCHEMA_NOT_MATCHED'
  | 'RECOVERY_AMBIGUOUS'
type RecoveryDecision =
  | { ok: true; action: 'KEEP_ORIGINAL' | 'ROLLBACK' | 'KEEP_RESTORED' }
  | { ok: false; code: RecoveryRejectCode }

type TransitionRow = {
  fromPhase: Phase
  nextPhase: Phase
  target: Target
}

const require = createRequire(import.meta.url)
const { planDatabaseRestorePhaseTransition } = require(
  '../../../electron/services/database-restore-phase-transition',
) as {
  planDatabaseRestorePhaseTransition: (input: unknown) => TransitionDecision
}
const { decideDatabaseRestoreRecovery } = require(
  '../../../electron/services/database-restore-recovery-policy',
) as {
  decideDatabaseRestoreRecovery: (input: unknown) => RecoveryDecision
}

const phases: readonly Phase[] = [
  'prepared',
  'original-moved',
  'candidate-installed',
  'committed',
  'rolled-back',
]
const targets: readonly Target[] = [
  'original-verified',
  'candidate-verified',
  'rollback-verified',
  'absent',
  'unverified',
]
const rollbackStates: readonly Rollback[] = ['verified', 'absent', 'unverified']
const offlineStates: readonly Offline[] = ['confirmed', 'not-confirmed']
const connectionStates: readonly Connections[] = ['clear', 'blocked', 'unknown']
const sidecarStates: readonly Sidecars[] = ['clear', 'blocked', 'unknown']
const schemaStates: readonly Schema[] = ['matched', 'mismatch', 'unknown']
const transitionFieldNames = [
  'fromPhase',
  'nextPhase',
  'target',
  'rollback',
  'offline',
  'connections',
  'sidecars',
  'schema',
] as const
const transitionFieldSet = new Set<string>(transitionFieldNames)
const allowedTransitions: readonly TransitionRow[] = [
  { fromPhase: 'prepared', nextPhase: 'original-moved', target: 'absent' },
  { fromPhase: 'original-moved', nextPhase: 'candidate-installed', target: 'candidate-verified' },
  { fromPhase: 'candidate-installed', nextPhase: 'committed', target: 'candidate-verified' },
  { fromPhase: 'prepared', nextPhase: 'rolled-back', target: 'rollback-verified' },
  { fromPhase: 'original-moved', nextPhase: 'rolled-back', target: 'rollback-verified' },
  { fromPhase: 'candidate-installed', nextPhase: 'rolled-back', target: 'rollback-verified' },
]
const validTransitionInput: TransitionInput = Object.freeze({
  fromPhase: 'prepared',
  nextPhase: 'original-moved',
  target: 'absent',
  rollback: 'verified',
  offline: 'confirmed',
  connections: 'clear',
  sidecars: 'clear',
  schema: 'matched',
})

describe('planDatabaseRestorePhaseTransition', () => {
  it('records prepared to original-moved after the original target is absent', () => {
    expect(planDatabaseRestorePhaseTransition({
      fromPhase: 'prepared',
      nextPhase: 'original-moved',
      target: 'absent',
      rollback: 'verified',
      offline: 'confirmed',
      connections: 'clear',
      sidecars: 'clear',
      schema: 'matched',
    })).toEqual({
      ok: true,
      phase: 'original-moved',
      verification: 'database-only-phase-transition-plan',
      restoreReady: false,
    })
  })

  it('records original-moved to candidate-installed with the verified candidate target', () => {
    expect(planDatabaseRestorePhaseTransition({
      fromPhase: 'original-moved',
      nextPhase: 'candidate-installed',
      target: 'candidate-verified',
      rollback: 'verified',
      offline: 'confirmed',
      connections: 'clear',
      sidecars: 'clear',
      schema: 'matched',
    })).toEqual({
      ok: true,
      phase: 'candidate-installed',
      verification: 'database-only-phase-transition-plan',
      restoreReady: false,
    })
  })

  it('records candidate-installed to committed with the verified candidate target', () => {
    expect(planDatabaseRestorePhaseTransition({
      fromPhase: 'candidate-installed',
      nextPhase: 'committed',
      target: 'candidate-verified',
      rollback: 'verified',
      offline: 'confirmed',
      connections: 'clear',
      sidecars: 'clear',
      schema: 'matched',
    })).toEqual({
      ok: true,
      phase: 'committed',
      verification: 'database-only-phase-transition-plan',
      restoreReady: false,
    })
  })

  it('records prepared to rolled-back with the verified rollback target', () => {
    expect(planDatabaseRestorePhaseTransition({
      fromPhase: 'prepared',
      nextPhase: 'rolled-back',
      target: 'rollback-verified',
      rollback: 'verified',
      offline: 'confirmed',
      connections: 'clear',
      sidecars: 'clear',
      schema: 'matched',
    })).toEqual({
      ok: true,
      phase: 'rolled-back',
      verification: 'database-only-phase-transition-plan',
      restoreReady: false,
    })
  })

  it('records original-moved to rolled-back with the verified rollback target', () => {
    expect(planDatabaseRestorePhaseTransition({
      fromPhase: 'original-moved',
      nextPhase: 'rolled-back',
      target: 'rollback-verified',
      rollback: 'verified',
      offline: 'confirmed',
      connections: 'clear',
      sidecars: 'clear',
      schema: 'matched',
    })).toEqual({
      ok: true,
      phase: 'rolled-back',
      verification: 'database-only-phase-transition-plan',
      restoreReady: false,
    })
  })

  it('records candidate-installed to rolled-back with the verified rollback target', () => {
    expect(planDatabaseRestorePhaseTransition({
      fromPhase: 'candidate-installed',
      nextPhase: 'rolled-back',
      target: 'rollback-verified',
      rollback: 'verified',
      offline: 'confirmed',
      connections: 'clear',
      sidecars: 'clear',
      schema: 'matched',
    })).toEqual({
      ok: true,
      phase: 'rolled-back',
      verification: 'database-only-phase-transition-plan',
      restoreReady: false,
    })
  })

  it('rejects skipped phases even when the real recovery policy accepts the destination facts', () => {
    expect(decideDatabaseRestoreRecovery({
      phase: 'candidate-installed',
      target: 'candidate-verified',
      rollback: 'verified',
      offline: 'confirmed',
      connections: 'clear',
      sidecars: 'clear',
      schema: 'matched',
    })).toEqual({ ok: true, action: 'KEEP_RESTORED' })
    expect(planDatabaseRestorePhaseTransition({
      fromPhase: 'prepared',
      nextPhase: 'candidate-installed',
      target: 'candidate-verified',
      rollback: 'verified',
      offline: 'confirmed',
      connections: 'clear',
      sidecars: 'clear',
      schema: 'matched',
    })).toEqual({ ok: false, code: 'PHASE_TRANSITION_NOT_ALLOWED' })

    expect(decideDatabaseRestoreRecovery({
      phase: 'committed',
      target: 'candidate-verified',
      rollback: 'verified',
      offline: 'confirmed',
      connections: 'clear',
      sidecars: 'clear',
      schema: 'matched',
    })).toEqual({ ok: true, action: 'KEEP_RESTORED' })
    expect(planDatabaseRestorePhaseTransition({
      fromPhase: 'prepared',
      nextPhase: 'committed',
      target: 'candidate-verified',
      rollback: 'verified',
      offline: 'confirmed',
      connections: 'clear',
      sidecars: 'clear',
      schema: 'matched',
    })).toEqual({ ok: false, code: 'PHASE_TRANSITION_NOT_ALLOWED' })
  })

  it('rejects backward transitions even when the real recovery policy accepts each destination', () => {
    expect(decideDatabaseRestoreRecovery({
      phase: 'prepared',
      target: 'original-verified',
      rollback: 'verified',
      offline: 'confirmed',
      connections: 'clear',
      sidecars: 'clear',
      schema: 'matched',
    })).toEqual({ ok: true, action: 'KEEP_ORIGINAL' })
    expect(planDatabaseRestorePhaseTransition({
      fromPhase: 'original-moved',
      nextPhase: 'prepared',
      target: 'original-verified',
      rollback: 'verified',
      offline: 'confirmed',
      connections: 'clear',
      sidecars: 'clear',
      schema: 'matched',
    })).toEqual({ ok: false, code: 'PHASE_TRANSITION_NOT_ALLOWED' })

    expect(decideDatabaseRestoreRecovery({
      phase: 'original-moved',
      target: 'candidate-verified',
      rollback: 'verified',
      offline: 'confirmed',
      connections: 'clear',
      sidecars: 'clear',
      schema: 'matched',
    })).toEqual({ ok: true, action: 'ROLLBACK' })
    expect(planDatabaseRestorePhaseTransition({
      fromPhase: 'candidate-installed',
      nextPhase: 'original-moved',
      target: 'candidate-verified',
      rollback: 'verified',
      offline: 'confirmed',
      connections: 'clear',
      sidecars: 'clear',
      schema: 'matched',
    })).toEqual({ ok: false, code: 'PHASE_TRANSITION_NOT_ALLOWED' })
  })

  it('rejects all five same-phase requests rather than treating them as replay authorization', () => {
    const selfTransitions: readonly TransitionInput[] = [
      {
        fromPhase: 'prepared', nextPhase: 'prepared', target: 'original-verified',
        rollback: 'verified', offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched',
      },
      {
        fromPhase: 'original-moved', nextPhase: 'original-moved', target: 'rollback-verified',
        rollback: 'verified', offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched',
      },
      {
        fromPhase: 'candidate-installed', nextPhase: 'candidate-installed', target: 'candidate-verified',
        rollback: 'verified', offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched',
      },
      {
        fromPhase: 'committed', nextPhase: 'committed', target: 'candidate-verified',
        rollback: 'verified', offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched',
      },
      {
        fromPhase: 'rolled-back', nextPhase: 'rolled-back', target: 'rollback-verified',
        rollback: 'verified', offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched',
      },
    ]

    for (const input of selfTransitions) {
      expect(planDatabaseRestorePhaseTransition(input)).toEqual({
        ok: false,
        code: 'PHASE_TRANSITION_NOT_ALLOWED',
      })
    }
  })

  it('rejects every outgoing transition from committed and rolled-back terminal phases', () => {
    const terminalPhases: readonly Phase[] = ['committed', 'rolled-back']
    const destinationFacts: readonly { nextPhase: Phase; target: Target }[] = [
      { nextPhase: 'prepared', target: 'original-verified' },
      { nextPhase: 'original-moved', target: 'candidate-verified' },
      { nextPhase: 'candidate-installed', target: 'candidate-verified' },
      { nextPhase: 'committed', target: 'candidate-verified' },
      { nextPhase: 'rolled-back', target: 'rollback-verified' },
    ]

    for (const fromPhase of terminalPhases) {
      for (const destination of destinationFacts) {
        expect(planDatabaseRestorePhaseTransition({
          fromPhase,
          nextPhase: destination.nextPhase,
          target: destination.target,
          rollback: 'verified',
          offline: 'confirmed',
          connections: 'clear',
          sidecars: 'clear',
          schema: 'matched',
        })).toEqual({ ok: false, code: 'PHASE_TRANSITION_NOT_ALLOWED' })
      }
    }
  })

  it('rejects every nonmatching target or unverified rollback fact for a legal edge', () => {
    for (const transition of allowedTransitions) {
      for (const target of targets) {
        for (const rollback of rollbackStates) {
          if (target === transition.target && rollback === 'verified') continue
          expect(planDatabaseRestorePhaseTransition({
            fromPhase: transition.fromPhase,
            nextPhase: transition.nextPhase,
            target,
            rollback,
            offline: 'confirmed',
            connections: 'clear',
            sidecars: 'clear',
            schema: 'matched',
          })).toEqual({
            ok: false,
            code: 'PHASE_TRANSITION_FACTS_NOT_CONFIRMED',
          })
        }
      }
    }
  })

  it('reports offline failure before other missing facts and an invalid edge', () => {
    expect(planDatabaseRestorePhaseTransition({
      fromPhase: 'prepared',
      nextPhase: 'committed',
      target: 'candidate-verified',
      rollback: 'unverified',
      offline: 'not-confirmed',
      connections: 'blocked',
      sidecars: 'blocked',
      schema: 'mismatch',
    })).toEqual({ ok: false, code: 'OFFLINE_NOT_CONFIRMED' })
  })

  it('reports connection, sidecar, then schema failures in the fixed order', () => {
    const gateCases: readonly { input: TransitionInput; code: RejectCode }[] = [
      {
        input: { ...validTransitionInput, connections: 'blocked', sidecars: 'blocked', schema: 'mismatch' },
        code: 'CONNECTIONS_NOT_CLEAR',
      },
      {
        input: { ...validTransitionInput, connections: 'unknown', sidecars: 'unknown', schema: 'unknown' },
        code: 'CONNECTIONS_NOT_CLEAR',
      },
      {
        input: { ...validTransitionInput, sidecars: 'blocked', schema: 'mismatch' },
        code: 'SIDECARS_NOT_CLEAR',
      },
      {
        input: { ...validTransitionInput, sidecars: 'unknown', schema: 'unknown' },
        code: 'SIDECARS_NOT_CLEAR',
      },
      {
        input: { ...validTransitionInput, schema: 'mismatch' },
        code: 'SCHEMA_NOT_MATCHED',
      },
      {
        input: { ...validTransitionInput, schema: 'unknown' },
        code: 'SCHEMA_NOT_MATCHED',
      },
    ]

    for (const entry of gateCases) {
      expect(planDatabaseRestorePhaseTransition(entry.input)).toEqual({
        ok: false,
        code: entry.code,
      })
    }
  })

  it('rejects non-plain shapes, missing or extra keys, accessors, and hidden fields without running getters', () => {
    const getterFreeInput = { ...validTransitionInput }
    let getterCalls = 0
    const accessor = { ...validTransitionInput }
    Object.defineProperty(accessor, 'fromPhase', {
      enumerable: true,
      configurable: true,
      get() {
        getterCalls += 1
        return 'prepared'
      },
    })
    const symbolField = { ...validTransitionInput, [Symbol('extra')]: true }
    const extraField = { ...validTransitionInput, extra: true }
    const missingField = {
      nextPhase: 'original-moved',
      target: 'absent',
      rollback: 'verified',
      offline: 'confirmed',
      connections: 'clear',
      sidecars: 'clear',
      schema: 'matched',
    }
    const hiddenField = { ...validTransitionInput }
    Object.defineProperty(hiddenField, 'schema', { value: 'matched', enumerable: false })
    class TransitionRecord {
      fromPhase = 'prepared'
      nextPhase = 'original-moved'
      target = 'absent'
      rollback = 'verified'
      offline = 'confirmed'
      connections = 'clear'
      sidecars = 'clear'
      schema = 'matched'
    }

    expect(planDatabaseRestorePhaseTransition(null)).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(planDatabaseRestorePhaseTransition(undefined)).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(planDatabaseRestorePhaseTransition(17)).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(planDatabaseRestorePhaseTransition('prepared')).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(planDatabaseRestorePhaseTransition(true)).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(planDatabaseRestorePhaseTransition(Symbol('transition'))).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(planDatabaseRestorePhaseTransition([])).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(planDatabaseRestorePhaseTransition(new TransitionRecord())).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    })
    expect(planDatabaseRestorePhaseTransition(missingField)).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    })
    expect(planDatabaseRestorePhaseTransition(extraField)).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    })
    expect(planDatabaseRestorePhaseTransition(symbolField)).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    })
    expect(planDatabaseRestorePhaseTransition(accessor)).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    })
    expect(planDatabaseRestorePhaseTransition(hiddenField)).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    })
    expect(planDatabaseRestorePhaseTransition(getterFreeInput)).toEqual({
      ok: true,
      phase: 'original-moved',
      verification: 'database-only-phase-transition-plan',
      restoreReady: false,
    })
    expect(getterCalls).toBe(0)
  })

  it('rejects noncanonical and boxed vocabularies without coercion or iteration', () => {
    let coercionCalls = 0
    let iteratorCalls = 0
    const coercionAndIteratorBait = {
      [Symbol.toPrimitive]() {
        coercionCalls += 1
        return 'clear'
      },
      toString() {
        coercionCalls += 1
        return 'clear'
      },
      valueOf() {
        coercionCalls += 1
        return 'clear'
      },
      [Symbol.iterator]() {
        iteratorCalls += 1
        return ['clear'][Symbol.iterator]()
      },
    }
    const invalidInputs: readonly unknown[] = [
      { ...validTransitionInput, fromPhase: '' },
      { ...validTransitionInput, fromPhase: ' prepared' },
      { ...validTransitionInput, fromPhase: 'Prepared' },
      { ...validTransitionInput, nextPhase: 'Original-moved' },
      { ...validTransitionInput, nextPhase: new String('original-moved') },
      { ...validTransitionInput, target: new String('absent') },
      { ...validTransitionInput, rollback: new String('verified') },
      { ...validTransitionInput, offline: 'confirmed ' },
      { ...validTransitionInput, connections: 'CLEAR' },
      { ...validTransitionInput, sidecars: coercionAndIteratorBait },
      { ...validTransitionInput, schema: 'MATCHED' },
    ]

    for (const input of invalidInputs) {
      expect(planDatabaseRestorePhaseTransition(input)).toEqual({
        ok: false,
        code: 'INVALID_INPUT',
      })
    }
    expect(coercionCalls).toBe(0)
    expect(iteratorCalls).toBe(0)
  })

  it('collapses reflection traps and captures each valid proxy descriptor only once', () => {
    const prototypeFailure = new Proxy({ ...validTransitionInput }, {
      getPrototypeOf() {
        throw new Error('private prototype detail')
      },
    })
    const ownKeysFailure = new Proxy({ ...validTransitionInput }, {
      ownKeys() {
        throw new Error('private own-key detail')
      },
    })
    const descriptorFailure = new Proxy({ ...validTransitionInput }, {
      getOwnPropertyDescriptor() {
        throw new Error('private descriptor detail')
      },
    })

    expect(planDatabaseRestorePhaseTransition(prototypeFailure)).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    })
    expect(planDatabaseRestorePhaseTransition(ownKeysFailure)).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    })
    expect(planDatabaseRestorePhaseTransition(descriptorFailure)).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    })

    const descriptorReads: Record<string, number> = Object.create(null) as Record<string, number>
    let propertyReads = 0
    const changedOnRepeat = new Proxy({ ...validTransitionInput }, {
      get(target, property, receiver) {
        if (typeof property === 'string' && transitionFieldSet.has(property)) propertyReads += 1
        return Reflect.get(target, property, receiver)
      },
      getOwnPropertyDescriptor(target, property) {
        const descriptor = Reflect.getOwnPropertyDescriptor(target, property)
        if (typeof property !== 'string' || !transitionFieldSet.has(property)) return descriptor
        descriptorReads[property] = (descriptorReads[property] ?? 0) + 1
        if (descriptorReads[property] > 1 && descriptor) {
          return { ...descriptor, value: 'changed-after-first-capture' }
        }
        return descriptor
      },
    })

    expect(planDatabaseRestorePhaseTransition(changedOnRepeat)).toEqual({
      ok: true,
      phase: 'original-moved',
      verification: 'database-only-phase-transition-plan',
      restoreReady: false,
    })
    for (const fieldName of transitionFieldNames) {
      expect(descriptorReads[fieldName]).toBe(1)
    }
    expect(propertyReads).toBe(0)
  })

  it('matches the hand-written transition table and gate order across all 20250 valid combinations', () => {
    for (const fromPhase of phases) {
      for (const nextPhase of phases) {
        for (const target of targets) {
          for (const rollback of rollbackStates) {
            for (const offline of offlineStates) {
              for (const connections of connectionStates) {
                for (const sidecars of sidecarStates) {
                  for (const schema of schemaStates) {
                    const input: TransitionInput = {
                      fromPhase,
                      nextPhase,
                      target,
                      rollback,
                      offline,
                      connections,
                      sidecars,
                      schema,
                    }
                    let expected: TransitionDecision

                    if (offline !== 'confirmed') {
                      expected = { ok: false, code: 'OFFLINE_NOT_CONFIRMED' }
                    } else if (connections !== 'clear') {
                      expected = { ok: false, code: 'CONNECTIONS_NOT_CLEAR' }
                    } else if (sidecars !== 'clear') {
                      expected = { ok: false, code: 'SIDECARS_NOT_CLEAR' }
                    } else if (schema !== 'matched') {
                      expected = { ok: false, code: 'SCHEMA_NOT_MATCHED' }
                    } else {
                      const transition = allowedTransitions.find((row) =>
                        row.fromPhase === fromPhase && row.nextPhase === nextPhase,
                      )
                      if (!transition) {
                        expected = { ok: false, code: 'PHASE_TRANSITION_NOT_ALLOWED' }
                      } else if (target !== transition.target || rollback !== 'verified') {
                        expected = {
                          ok: false,
                          code: 'PHASE_TRANSITION_FACTS_NOT_CONFIRMED',
                        }
                      } else {
                        expected = {
                          ok: true,
                          phase: nextPhase,
                          verification: 'database-only-phase-transition-plan',
                          restoreReady: false,
                        }
                      }
                    }

                    expect(planDatabaseRestorePhaseTransition(input)).toEqual(expected)
                  }
                }
              }
            }
          }
        }
      }
    }
  })

  it('leaves frozen and null-prototype inputs unchanged and returns independent plain results', () => {
    const frozenInput = Object.freeze({
      fromPhase: 'prepared' as const,
      nextPhase: 'original-moved' as const,
      target: 'absent' as const,
      rollback: 'verified' as const,
      offline: 'confirmed' as const,
      connections: 'clear' as const,
      sidecars: 'clear' as const,
      schema: 'matched' as const,
    })
    const nullPrototypeInput = Object.create(null) as TransitionInput
    Object.assign(nullPrototypeInput, {
      fromPhase: 'prepared',
      nextPhase: 'original-moved',
      target: 'absent',
      rollback: 'verified',
      offline: 'confirmed',
      connections: 'clear',
      sidecars: 'clear',
      schema: 'matched',
    })
    const nullPrototypeBefore = { ...nullPrototypeInput }
    const first = planDatabaseRestorePhaseTransition(frozenInput)
    const repeated = planDatabaseRestorePhaseTransition(frozenInput)
    const nullPrototypeResult = planDatabaseRestorePhaseTransition(nullPrototypeInput)

    expect(first).toEqual({
      ok: true,
      phase: 'original-moved',
      verification: 'database-only-phase-transition-plan',
      restoreReady: false,
    })
    expect(repeated).toEqual(first)
    expect(repeated).not.toBe(first)
    expect(nullPrototypeResult).toEqual({
      ok: true,
      phase: 'original-moved',
      verification: 'database-only-phase-transition-plan',
      restoreReady: false,
    })
    expect(nullPrototypeResult).not.toBe(repeated)
    expect(Object.getPrototypeOf(nullPrototypeInput)).toBeNull()
    expect(Object.getPrototypeOf(first)).toBe(Object.prototype)

    if (!first.ok || !repeated.ok || !nullPrototypeResult.ok) {
      throw new Error('Expected an allowed transition result')
    }
    first.phase = 'rolled-back'
    expect(repeated).toEqual({
      ok: true,
      phase: 'original-moved',
      verification: 'database-only-phase-transition-plan',
      restoreReady: false,
    })
    expect(planDatabaseRestorePhaseTransition(frozenInput)).toEqual({
      ok: true,
      phase: 'original-moved',
      verification: 'database-only-phase-transition-plan',
      restoreReady: false,
    })
    expect(planDatabaseRestorePhaseTransition(nullPrototypeInput)).toEqual({
      ok: true,
      phase: 'original-moved',
      verification: 'database-only-phase-transition-plan',
      restoreReady: false,
    })
    expect({ ...nullPrototypeInput }).toEqual(nullPrototypeBefore)
    expect(frozenInput.fromPhase).toBe('prepared')
    expect(nullPrototypeInput.fromPhase).toBe('prepared')
  })
})
