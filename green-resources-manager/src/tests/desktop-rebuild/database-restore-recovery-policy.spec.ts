// @vitest-environment node
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

type Phase = 'prepared' | 'original-moved' | 'candidate-installed' | 'committed' | 'rolled-back'
type Target = 'original-verified' | 'candidate-verified' | 'rollback-verified' | 'absent' | 'unverified'
type Rollback = 'verified' | 'absent' | 'unverified'
type Action = 'KEEP_ORIGINAL' | 'ROLLBACK' | 'KEEP_RESTORED'
type RejectCode =
  | 'INVALID_INPUT'
  | 'OFFLINE_NOT_CONFIRMED'
  | 'CONNECTIONS_NOT_CLEAR'
  | 'SIDECARS_NOT_CLEAR'
  | 'SCHEMA_NOT_MATCHED'
  | 'RECOVERY_AMBIGUOUS'

type RecoveryInput = {
  phase: Phase
  target: Target
  rollback: Rollback
  offline: 'confirmed' | 'not-confirmed'
  connections: 'clear' | 'blocked' | 'unknown'
  sidecars: 'clear' | 'blocked' | 'unknown'
  schema: 'matched' | 'mismatch' | 'unknown'
}

type Decision =
  | { ok: true; action: Action }
  | { ok: false; code: RejectCode }

const require = createRequire(import.meta.url)
const { decideDatabaseRestoreRecovery } = require(
  '../../../electron/services/database-restore-recovery-policy',
) as {
  decideDatabaseRestoreRecovery: (input: unknown) => Decision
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
const connectionStates: readonly RecoveryInput['connections'][] = ['clear', 'blocked', 'unknown']
const sidecarStates: readonly RecoveryInput['sidecars'][] = ['clear', 'blocked', 'unknown']
const schemaStates: readonly RecoveryInput['schema'][] = ['matched', 'mismatch', 'unknown']

const successfulRows: readonly {
  phase: Phase
  target: Target
  rollback: Rollback | 'any'
  action: Action
}[] = [
  { phase: 'prepared', target: 'original-verified', rollback: 'any', action: 'KEEP_ORIGINAL' },
  { phase: 'prepared', target: 'absent', rollback: 'verified', action: 'ROLLBACK' },
  { phase: 'original-moved', target: 'absent', rollback: 'verified', action: 'ROLLBACK' },
  { phase: 'original-moved', target: 'candidate-verified', rollback: 'verified', action: 'ROLLBACK' },
  { phase: 'original-moved', target: 'rollback-verified', rollback: 'verified', action: 'KEEP_ORIGINAL' },
  { phase: 'candidate-installed', target: 'candidate-verified', rollback: 'verified', action: 'KEEP_RESTORED' },
  { phase: 'candidate-installed', target: 'absent', rollback: 'verified', action: 'ROLLBACK' },
  { phase: 'candidate-installed', target: 'unverified', rollback: 'verified', action: 'ROLLBACK' },
  { phase: 'candidate-installed', target: 'rollback-verified', rollback: 'verified', action: 'KEEP_ORIGINAL' },
  { phase: 'committed', target: 'candidate-verified', rollback: 'any', action: 'KEEP_RESTORED' },
  { phase: 'rolled-back', target: 'rollback-verified', rollback: 'any', action: 'KEEP_ORIGINAL' },
]

describe('decideDatabaseRestoreRecovery', () => {
  it('keeps a verified original in prepared phase even without a rollback copy', () => {
    expect(decideDatabaseRestoreRecovery({
      phase: 'prepared', target: 'original-verified', rollback: 'absent',
      offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched',
    })).toEqual({ ok: true, action: 'KEEP_ORIGINAL' })
  })

  it('rolls back a prepared transaction after the target moved away', () => {
    expect(decideDatabaseRestoreRecovery({
      phase: 'prepared', target: 'absent', rollback: 'verified',
      offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched',
    })).toEqual({ ok: true, action: 'ROLLBACK' })
  })

  it('rejects a candidate found in the target during prepared phase', () => {
    expect(decideDatabaseRestoreRecovery({
      phase: 'prepared', target: 'candidate-verified', rollback: 'verified',
      offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched',
    })).toEqual({ ok: false, code: 'RECOVERY_AMBIGUOUS' })
  })

  it('rolls back original-moved when the target is absent and rollback is verified', () => {
    expect(decideDatabaseRestoreRecovery({
      phase: 'original-moved', target: 'absent', rollback: 'verified',
      offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched',
    })).toEqual({ ok: true, action: 'ROLLBACK' })
  })

  it('prefers rollback over an uncommitted candidate in original-moved phase', () => {
    expect(decideDatabaseRestoreRecovery({
      phase: 'original-moved', target: 'candidate-verified', rollback: 'verified',
      offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched',
    })).toEqual({ ok: true, action: 'ROLLBACK' })
  })

  it('keeps the verified rollback already at target after original-moved', () => {
    expect(decideDatabaseRestoreRecovery({
      phase: 'original-moved', target: 'rollback-verified', rollback: 'verified',
      offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched',
    })).toEqual({ ok: true, action: 'KEEP_ORIGINAL' })
  })

  it('keeps a verified candidate installed with a verified rollback copy', () => {
    expect(decideDatabaseRestoreRecovery({
      phase: 'candidate-installed', target: 'candidate-verified', rollback: 'verified',
      offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched',
    })).toEqual({ ok: true, action: 'KEEP_RESTORED' })
  })

  it('rolls back an unverified candidate target when rollback is verified', () => {
    expect(decideDatabaseRestoreRecovery({
      phase: 'candidate-installed', target: 'unverified', rollback: 'verified',
      offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched',
    })).toEqual({ ok: true, action: 'ROLLBACK' })
  })

  it('rolls back an absent candidate target when rollback is verified', () => {
    expect(decideDatabaseRestoreRecovery({
      phase: 'candidate-installed', target: 'absent', rollback: 'verified',
      offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched',
    })).toEqual({ ok: true, action: 'ROLLBACK' })
  })

  it('keeps the verified rollback already at target after candidate-installed', () => {
    expect(decideDatabaseRestoreRecovery({
      phase: 'candidate-installed', target: 'rollback-verified', rollback: 'verified',
      offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched',
    })).toEqual({ ok: true, action: 'KEEP_ORIGINAL' })
  })

  it('keeps a committed candidate even when no rollback copy remains', () => {
    expect(decideDatabaseRestoreRecovery({
      phase: 'committed', target: 'candidate-verified', rollback: 'absent',
      offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched',
    })).toEqual({ ok: true, action: 'KEEP_RESTORED' })
  })

  it('rejects abnormal committed targets without overwriting post-commit data', () => {
    const abnormalTargets: readonly Target[] = ['absent', 'unverified', 'original-verified']
    const rollbackOptions: readonly Rollback[] = ['verified', 'absent']
    for (const target of abnormalTargets) {
      for (const rollback of rollbackOptions) {
        expect(decideDatabaseRestoreRecovery({
          phase: 'committed', target, rollback,
          offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched',
        })).toEqual({ ok: false, code: 'RECOVERY_AMBIGUOUS' })
      }
    }
  })

  it('keeps a verified rolled-back target even after its rollback copy is gone', () => {
    expect(decideDatabaseRestoreRecovery({
      phase: 'rolled-back', target: 'rollback-verified', rollback: 'absent',
      offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched',
    })).toEqual({ ok: true, action: 'KEEP_ORIGINAL' })
  })

  it('rejects unverified rollback outcomes and phases without a verified rollback', () => {
    const ambiguousInputs: readonly RecoveryInput[] = [
      { phase: 'rolled-back', target: 'original-verified', rollback: 'absent', offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched' },
      { phase: 'rolled-back', target: 'absent', rollback: 'verified', offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched' },
      { phase: 'rolled-back', target: 'unverified', rollback: 'verified', offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched' },
      { phase: 'original-moved', target: 'absent', rollback: 'absent', offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched' },
      { phase: 'original-moved', target: 'candidate-verified', rollback: 'unverified', offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched' },
      { phase: 'candidate-installed', target: 'candidate-verified', rollback: 'absent', offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched' },
      { phase: 'candidate-installed', target: 'absent', rollback: 'unverified', offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched' },
      { phase: 'prepared', target: 'unverified', rollback: 'verified', offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched' },
    ]
    for (const input of ambiguousInputs) {
      expect(decideDatabaseRestoreRecovery(input)).toEqual({
        ok: false,
        code: 'RECOVERY_AMBIGUOUS',
      })
    }
  })

  it('rejects malformed descriptors and collapses reflection failures without running getters', () => {
    const valid = {
      phase: 'prepared', target: 'original-verified', rollback: 'verified',
      offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'matched',
    }
    let getterCalls = 0
    const accessor = { ...valid }
    Object.defineProperty(accessor, 'phase', {
      enumerable: true,
      configurable: true,
      get() {
        getterCalls += 1
        return 'prepared'
      },
    })
    const symbolField = { ...valid, [Symbol('extra')]: true }
    const extraField = { ...valid, extra: true }
    const missingField = { phase: 'prepared' }
    const hiddenField = { ...valid }
    Object.defineProperty(hiddenField, 'schema', { value: 'matched', enumerable: false })
    const invalidVocabulary = { ...valid, phase: 'preparing' }
    class RecoveryRecord {
      phase = 'prepared'
      target = 'original-verified'
      rollback = 'verified'
      offline = 'confirmed'
      connections = 'clear'
      sidecars = 'clear'
      schema = 'matched'
    }
    const reflectionFailure = new Proxy({ ...valid }, {
      ownKeys() {
        throw new Error('private reflection detail')
      },
    })

    expect(decideDatabaseRestoreRecovery(null)).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(decideDatabaseRestoreRecovery([])).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(decideDatabaseRestoreRecovery(new RecoveryRecord())).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(decideDatabaseRestoreRecovery(missingField)).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(decideDatabaseRestoreRecovery(extraField)).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(decideDatabaseRestoreRecovery(symbolField)).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(decideDatabaseRestoreRecovery(accessor)).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(decideDatabaseRestoreRecovery(hiddenField)).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(decideDatabaseRestoreRecovery(invalidVocabulary)).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(decideDatabaseRestoreRecovery(reflectionFailure)).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(getterCalls).toBe(0)
  })

  it('returns ordered fixed precondition codes and rejects unknown observations', () => {
    const invalidPreconditions: readonly { input: RecoveryInput; code: RejectCode }[] = [
      {
        input: { phase: 'prepared', target: 'original-verified', rollback: 'verified', offline: 'not-confirmed', connections: 'blocked', sidecars: 'blocked', schema: 'mismatch' },
        code: 'OFFLINE_NOT_CONFIRMED',
      },
      {
        input: { phase: 'prepared', target: 'original-verified', rollback: 'verified', offline: 'confirmed', connections: 'unknown', sidecars: 'blocked', schema: 'mismatch' },
        code: 'CONNECTIONS_NOT_CLEAR',
      },
      {
        input: { phase: 'prepared', target: 'original-verified', rollback: 'verified', offline: 'confirmed', connections: 'clear', sidecars: 'unknown', schema: 'mismatch' },
        code: 'SIDECARS_NOT_CLEAR',
      },
      {
        input: { phase: 'prepared', target: 'original-verified', rollback: 'verified', offline: 'confirmed', connections: 'clear', sidecars: 'clear', schema: 'unknown' },
        code: 'SCHEMA_NOT_MATCHED',
      },
    ]

    for (const entry of invalidPreconditions) {
      expect(decideDatabaseRestoreRecovery(entry.input)).toEqual({
        ok: false,
        code: entry.code,
      })
    }
  })

  it('matches the hand-written decision table across all 4050 closed combinations', () => {
    for (const phase of phases) {
      for (const target of targets) {
        for (const rollback of rollbackStates) {
          for (const offline of ['confirmed', 'not-confirmed'] as const) {
            for (const connections of connectionStates) {
              for (const sidecars of sidecarStates) {
                for (const schema of schemaStates) {
                  const input: RecoveryInput = {
                    phase,
                    target,
                    rollback,
                    offline,
                    connections,
                    sidecars,
                    schema,
                  }
                  const actual = decideDatabaseRestoreRecovery(input)
                  const firstFailedPrecondition = [
                    { actual: input.offline, expected: 'confirmed', code: 'OFFLINE_NOT_CONFIRMED' as const },
                    { actual: input.connections, expected: 'clear', code: 'CONNECTIONS_NOT_CLEAR' as const },
                    { actual: input.sidecars, expected: 'clear', code: 'SIDECARS_NOT_CLEAR' as const },
                    { actual: input.schema, expected: 'matched', code: 'SCHEMA_NOT_MATCHED' as const },
                  ].find((entry) => entry.actual !== entry.expected)

                  if (firstFailedPrecondition) {
                    expect(actual).toEqual({ ok: false, code: firstFailedPrecondition.code })
                    continue
                  }

                  const successfulRow = successfulRows.find((row) =>
                    row.phase === phase &&
                    row.target === target &&
                    (row.rollback === 'any' || row.rollback === rollback),
                  )
                  const expected: Decision = successfulRow
                    ? { ok: true, action: successfulRow.action }
                    : { ok: false, code: 'RECOVERY_AMBIGUOUS' }
                  expect(actual).toEqual(expected)
                }
              }
            }
          }
        }
      }
    }
  })

  it('is deterministic and keeps frozen or null-prototype inputs and returned objects independent', () => {
    const frozenInput = Object.freeze({
      phase: 'prepared' as const,
      target: 'original-verified' as const,
      rollback: 'absent' as const,
      offline: 'confirmed' as const,
      connections: 'clear' as const,
      sidecars: 'clear' as const,
      schema: 'matched' as const,
    })
    const nullPrototypeInput = Object.create(null) as RecoveryInput
    Object.assign(nullPrototypeInput, {
      phase: 'prepared',
      target: 'original-verified',
      rollback: 'absent',
      offline: 'confirmed',
      connections: 'clear',
      sidecars: 'clear',
      schema: 'matched',
    })
    const first = decideDatabaseRestoreRecovery(frozenInput)
    const repeated = decideDatabaseRestoreRecovery(frozenInput)
    const nullPrototypeResult = decideDatabaseRestoreRecovery(nullPrototypeInput)

    expect(first).toEqual({ ok: true, action: 'KEEP_ORIGINAL' })
    expect(repeated).toEqual(first)
    expect(repeated).not.toBe(first)
    expect(nullPrototypeResult).toEqual({ ok: true, action: 'KEEP_ORIGINAL' })
    expect(Object.getPrototypeOf(nullPrototypeInput)).toBeNull()

    if (!first.ok || !repeated.ok) throw new Error('Expected a successful pure decision')
    first.action = 'ROLLBACK'
    expect(repeated).toEqual({ ok: true, action: 'KEEP_ORIGINAL' })
    expect(decideDatabaseRestoreRecovery(frozenInput)).toEqual({ ok: true, action: 'KEEP_ORIGINAL' })
    expect(decideDatabaseRestoreRecovery(nullPrototypeInput)).toEqual(nullPrototypeResult)
    expect(frozenInput.phase).toBe('prepared')
    expect(nullPrototypeInput.phase).toBe('prepared')
  })
})
