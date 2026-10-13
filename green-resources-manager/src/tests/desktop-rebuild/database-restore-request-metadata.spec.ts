// @vitest-environment node
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

type MetadataValidationResult =
  | {
      ok: true
      requestId: string
      verification: 'database-only-request-metadata'
      restoreReady: false
    }
  | {
      ok: false
      code:
        | 'INVALID_RESTORE_REQUEST_METADATA'
        | 'RESTORE_REQUEST_MISMATCH'
        | 'RESTORE_REQUEST_NOT_YET_VALID'
        | 'RESTORE_REQUEST_EXPIRED'
    }

const require = createRequire(import.meta.url)
const { validateDatabaseRestoreRequestMetadata } = require(
  '../../../electron/services/database-restore-request-metadata',
) as {
  validateDatabaseRestoreRequestMetadata: (
    record: unknown,
    expected: unknown,
  ) => MetadataValidationResult
}

const validRequestId = '123e4567-e89b-42d3-a456-426614174000'
const secondValidRequestId = 'fedcba98-7654-4321-b987-6543210bcdde'
const targetPath = 'C:\\restore-fixture\\target\\database.sqlite'
const stagingPath = 'D:\\restore-fixture\\staging'
const createdAtMs = 1_000_000
const expiresAtMs = 1_300_000
const nowMs = 1_100_000

const invalidResult = {
  ok: false,
  code: 'INVALID_RESTORE_REQUEST_METADATA',
} as const
const mismatchResult = {
  ok: false,
  code: 'RESTORE_REQUEST_MISMATCH',
} as const
const notYetValidResult = {
  ok: false,
  code: 'RESTORE_REQUEST_NOT_YET_VALID',
} as const
const expiredResult = {
  ok: false,
  code: 'RESTORE_REQUEST_EXPIRED',
} as const

function successResult(requestId: string) {
  return {
    ok: true,
    requestId,
    verification: 'database-only-request-metadata',
    restoreReady: false,
  } as const
}

function makeRecord(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    formatVersion: 1,
    scope: 'database-only-restore-request',
    requestId: validRequestId,
    targetDatabasePath: targetPath,
    stagingDirectoryPath: stagingPath,
    schemaVersion: 7,
    createdAtMs,
    expiresAtMs,
    ...overrides,
  }
}

function makeExpected(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    requestId: validRequestId,
    targetDatabasePath: targetPath,
    stagingDirectoryPath: stagingPath,
    schemaVersion: 7,
    nowMs,
    ...overrides,
  }
}

function expectInvalid(record: unknown, expected: unknown): void {
  expect(validateDatabaseRestoreRequestMetadata(record, expected)).toEqual(
    invalidResult,
  )
}

function expectMismatch(record: unknown, expected: unknown): void {
  expect(validateDatabaseRestoreRequestMetadata(record, expected)).toEqual(
    mismatchResult,
  )
}

function expectSuccess(
  record: unknown,
  expected: unknown,
  requestId: string,
): MetadataValidationResult {
  const result = validateDatabaseRestoreRequestMetadata(record, expected)
  expect(result).toEqual(successResult(requestId))
  return result
}

function descriptorSnapshot(value: object) {
  return Reflect.ownKeys(value).map((key) => ({
    key,
    descriptor: Reflect.getOwnPropertyDescriptor(value, key),
  }))
}

describe('validateDatabaseRestoreRequestMetadata', () => {
  it('returns only the four public fields for a fixed bound request and stays not ready', () => {
    const result = validateDatabaseRestoreRequestMetadata(
      makeRecord(),
      makeExpected(),
    )

    expect(result).toEqual(successResult(validRequestId))
    expect(Object.keys(result).sort()).toEqual([
      'ok',
      'requestId',
      'restoreReady',
      'verification',
    ])
    expect(Reflect.ownKeys(result)).toHaveLength(4)
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype)
  })

  it('accepts each canonical UUIDv4 RFC variant through the real parser', () => {
    const requestIds = [
      '00000000-0000-4000-8000-000000000008',
      '00000000-0000-4000-9000-000000000009',
      '00000000-0000-4000-a000-00000000000a',
      '00000000-0000-4000-b000-00000000000b',
    ]

    for (const requestId of requestIds) {
      expectSuccess(
        makeRecord({ requestId }),
        makeExpected({ requestId }),
        requestId,
      )
    }
  })

  it('accepts frozen and null-prototype data objects without changing descriptors', () => {
    const record = Object.freeze(makeRecord())
    const expected = Object.freeze(
      Object.assign(Object.create(null), makeExpected()),
    )
    const recordBefore = descriptorSnapshot(record)
    const expectedBefore = descriptorSnapshot(expected)

    expectSuccess(record, expected, validRequestId)
    expect(descriptorSnapshot(record)).toEqual(recordBefore)
    expect(descriptorSnapshot(expected)).toEqual(expectedBefore)
    expect(Object.getPrototypeOf(record)).toBe(Object.prototype)
    expect(Object.getPrototypeOf(expected)).toBeNull()
  })

  it('rejects missing and extra own fields on either input', () => {
    const missingRecord = makeRecord()
    delete missingRecord.expiresAtMs
    const extraRecord = { ...makeRecord(), note: 'unexpected' }
    const missingExpected = makeExpected()
    delete missingExpected.nowMs
    const extraExpected = { ...makeExpected(), note: 'unexpected' }

    expectInvalid(missingRecord, makeExpected())
    expectInvalid(extraRecord, makeExpected())
    expectInvalid(makeRecord(), missingExpected)
    expectInvalid(makeRecord(), extraExpected)
  })

  it('rejects null, primitives, arrays, class instances, and inherited objects on either input', () => {
    class RecordLike {
      constructor() {
        Object.assign(this, makeRecord())
      }
    }
    class ExpectedLike {
      constructor() {
        Object.assign(this, makeExpected())
      }
    }

    const inheritedRecord = Object.assign(
      Object.create({ inherited: true }),
      makeRecord(),
    )
    const inheritedExpected = Object.assign(
      Object.create({ inherited: true }),
      makeExpected(),
    )
    const invalidRecords: unknown[] = [
      null,
      undefined,
      7,
      'record',
      true,
      [],
      new RecordLike(),
      inheritedRecord,
    ]
    const invalidExpecteds: unknown[] = [
      null,
      undefined,
      7,
      'expected',
      true,
      [],
      new ExpectedLike(),
      inheritedExpected,
    ]

    for (const record of invalidRecords) {
      expectInvalid(record, makeExpected())
    }
    for (const expected of invalidExpecteds) {
      expectInvalid(makeRecord(), expected)
    }
  })

  it('rejects symbol and non-enumerable own fields on both inputs', () => {
    const symbolRecord = makeRecord()
    Object.defineProperty(symbolRecord, Symbol('extra'), {
      value: 'unexpected',
      enumerable: false,
    })
    const hiddenRecord = makeRecord()
    Object.defineProperty(hiddenRecord, 'requestId', {
      value: validRequestId,
      enumerable: false,
      configurable: true,
      writable: true,
    })
    const symbolExpected = makeExpected()
    Object.defineProperty(symbolExpected, Symbol('extra'), {
      value: 'unexpected',
      enumerable: false,
    })
    const hiddenExpected = makeExpected()
    Object.defineProperty(hiddenExpected, 'targetDatabasePath', {
      value: targetPath,
      enumerable: false,
      configurable: true,
      writable: true,
    })

    expectInvalid(symbolRecord, makeExpected())
    expectInvalid(hiddenRecord, makeExpected())
    expectInvalid(makeRecord(), symbolExpected)
    expectInvalid(makeRecord(), hiddenExpected)
  })

  it('rejects accessors without invoking getters or coercion and iterator hooks', () => {
    let getterCalls = 0
    let coercionCalls = 0
    let iteratorCalls = 0
    const recordWithGetter = makeRecord()
    Object.defineProperty(recordWithGetter, 'requestId', {
      configurable: true,
      enumerable: true,
      get() {
        getterCalls += 1
        throw new Error('private record getter detail')
      },
    })
    const expectedWithGetter = makeExpected()
    Object.defineProperty(expectedWithGetter, 'targetDatabasePath', {
      configurable: true,
      enumerable: true,
      get() {
        getterCalls += 1
        throw new Error('private expected getter detail')
      },
    })
    const coercionAndIteratorBomb = {
      valueOf() {
        coercionCalls += 1
        return targetPath
      },
      toString() {
        coercionCalls += 1
        return targetPath
      },
      [Symbol.toPrimitive]() {
        coercionCalls += 1
        return targetPath
      },
      [Symbol.iterator]() {
        iteratorCalls += 1
        throw new Error('private iterator detail')
      },
    }

    expectInvalid(recordWithGetter, makeExpected())
    expectInvalid(makeRecord(), expectedWithGetter)
    expectInvalid(
      makeRecord({ targetDatabasePath: coercionAndIteratorBomb }),
      makeExpected(),
    )
    expectInvalid(
      makeRecord(),
      makeExpected({ stagingDirectoryPath: coercionAndIteratorBomb }),
    )
    expect(getterCalls).toBe(0)
    expect(coercionCalls).toBe(0)
    expect(iteratorCalls).toBe(0)
  })

  it('returns fixed invalid results for revoked and throwing proxies without details', () => {
    const recordFields = [
      'formatVersion',
      'scope',
      'requestId',
      'targetDatabasePath',
      'stagingDirectoryPath',
      'schemaVersion',
      'createdAtMs',
      'expiresAtMs',
    ] as const
    const expectedFields = [
      'requestId',
      'targetDatabasePath',
      'stagingDirectoryPath',
      'schemaVersion',
      'nowMs',
    ] as const
    const recordFieldSet = new Set<string>(recordFields)
    const expectedFieldSet = new Set<string>(expectedFields)
    const recordDescriptorReads = new Map<string, number>(
      recordFields.map((field) => [field, 0]),
    )
    const expectedDescriptorReads = new Map<string, number>(
      expectedFields.map((field) => [field, 0]),
    )
    let ordinaryFieldReads = 0
    const transparentRecord = new Proxy(makeRecord(), {
      get(target, property, receiver) {
        if (typeof property === 'string' && recordFieldSet.has(property)) {
          ordinaryFieldReads += 1
          return 'changed-after-descriptor-read'
        }
        return Reflect.get(target, property, receiver)
      },
      getOwnPropertyDescriptor(target, property) {
        if (typeof property === 'string' && recordFieldSet.has(property)) {
          recordDescriptorReads.set(
            property,
            (recordDescriptorReads.get(property) ?? 0) + 1,
          )
        }
        return Reflect.getOwnPropertyDescriptor(target, property)
      },
    })
    const transparentExpected = new Proxy(makeExpected(), {
      get(target, property, receiver) {
        if (typeof property === 'string' && expectedFieldSet.has(property)) {
          ordinaryFieldReads += 1
          return 'changed-after-descriptor-read'
        }
        return Reflect.get(target, property, receiver)
      },
      getOwnPropertyDescriptor(target, property) {
        if (typeof property === 'string' && expectedFieldSet.has(property)) {
          expectedDescriptorReads.set(
            property,
            (expectedDescriptorReads.get(property) ?? 0) + 1,
          )
        }
        return Reflect.getOwnPropertyDescriptor(target, property)
      },
    })
    const transparentResult = validateDatabaseRestoreRequestMetadata(
      transparentRecord,
      transparentExpected,
    )
    const revoked = Proxy.revocable(makeRecord(), {})
    revoked.revoke()
    const throwingSecret = 'private reflection trap detail'
    const throwingPrototype = new Proxy(makeRecord(), {
      getPrototypeOf() {
        throw new Error(throwingSecret)
      },
    })
    const throwingKeys = new Proxy(makeExpected(), {
      ownKeys() {
        throw new Error(throwingSecret)
      },
    })
    const invalidResults = [
      validateDatabaseRestoreRequestMetadata(revoked.proxy, makeExpected()),
      validateDatabaseRestoreRequestMetadata(
        throwingPrototype,
        makeExpected(),
      ),
      validateDatabaseRestoreRequestMetadata(makeRecord(), throwingKeys),
    ]

    expect(transparentResult).toEqual(successResult(validRequestId))
    expect(ordinaryFieldReads).toBe(0)
    for (const field of recordFields) {
      expect(recordDescriptorReads.get(field)).toBe(1)
    }
    for (const field of expectedFields) {
      expect(expectedDescriptorReads.get(field)).toBe(1)
    }
    for (const result of invalidResults) {
      expect(result).toEqual(invalidResult)
      expect(JSON.stringify(result)).not.toContain(throwingSecret)
    }
  })

  it('rejects incorrect format, scope, and field types', () => {
    const malformedCases: Array<[unknown, unknown]> = [
      [makeRecord({ formatVersion: 2 }), makeExpected()],
      [makeRecord({ formatVersion: '1' }), makeExpected()],
      [makeRecord({ scope: 'restore-anything' }), makeExpected()],
      [makeRecord(), makeExpected({ requestId: 42 })],
      [makeRecord(), makeExpected({ targetDatabasePath: 42 })],
    ]

    for (const [record, expected] of malformedCases) {
      expectInvalid(record, expected)
    }
  })

  it('rejects noncanonical and hostile request identifiers without leaking input', () => {
    const invalidIds = [
      '123E4567-E89B-42D3-A456-426614174000',
      '123e4567-e89b-12d3-a456-426614174000',
      '123e4567-e89b-42d3-c456-426614174000',
      '123e4567-e89b-42d3-a456-42661417400g',
      '../../etc/passwd',
      "' OR 1=1--",
      '<img src=x onerror=alert(1)>',
      'left\u200B right',
      'left\u202Eright',
      'x'.repeat(10 * 1024 * 1024),
    ]

    for (const requestId of invalidIds) {
      expectInvalid(makeRecord({ requestId }), makeExpected())
      expectInvalid(makeRecord(), makeExpected({ requestId }))
      const result = validateDatabaseRestoreRequestMetadata(
        makeRecord({ requestId }),
        makeExpected({ requestId }),
      )
      expect(result).toEqual(invalidResult)
      expect(JSON.stringify(result)).not.toContain(requestId)
    }
  })

  it('accepts schema endpoints and rejects values outside integer bounds without coercion', () => {
    for (const schemaVersion of [0, 2_147_483_647]) {
      expectSuccess(
        makeRecord({ schemaVersion }),
        makeExpected({ schemaVersion }),
        validRequestId,
      )
    }

    const invalidSchemaVersions: unknown[] = [
      -1,
      0.5,
      '7',
      NaN,
      Infinity,
      2_147_483_648,
    ]
    for (const schemaVersion of invalidSchemaVersions) {
      expectInvalid(
        makeRecord({ schemaVersion }),
        makeExpected({ schemaVersion: 7 }),
      )
      expectInvalid(
        makeRecord({ schemaVersion: 7 }),
        makeExpected({ schemaVersion }),
      )
    }
  })

  it('requires numeric safe time fields and accepts epoch zero', () => {
    const invalidTimes: unknown[] = [
      null,
      '0',
      -1,
      0.5,
      NaN,
      Infinity,
      -Infinity,
      Number.MAX_SAFE_INTEGER + 1,
    ]

    for (const value of invalidTimes) {
      expectInvalid(makeRecord({ createdAtMs: value }), makeExpected())
      expectInvalid(makeRecord({ expiresAtMs: value }), makeExpected())
      expectInvalid(makeRecord(), makeExpected({ nowMs: value }))
    }

    expectSuccess(
      makeRecord({ createdAtMs: 0, expiresAtMs: 300_000 }),
      makeExpected({ nowMs: 0 }),
      validRequestId,
    )
  })

  it('requires an exact five-minute TTL and rejects expiry or creation overflow', () => {
    for (const ttl of [299_999, 300_001, 0, -1]) {
      expectInvalid(
        makeRecord({ expiresAtMs: createdAtMs + ttl }),
        makeExpected(),
      )
    }

    const maximumValidCreation = Number.MAX_SAFE_INTEGER - 300_000
    const maximumValidExpiry = Number.MAX_SAFE_INTEGER
    expectSuccess(
      makeRecord({
        createdAtMs: maximumValidCreation,
        expiresAtMs: maximumValidExpiry,
      }),
      makeExpected({ nowMs: maximumValidExpiry - 1 }),
      validRequestId,
    )

    const overflowingCreation = Number.MAX_SAFE_INTEGER - 299_999
    expectInvalid(
      makeRecord({
        createdAtMs: overflowingCreation,
        expiresAtMs: overflowingCreation + 300_000,
      }),
      makeExpected({ nowMs: overflowingCreation }),
    )
  })

  it('accepts expiry minus one and reports expired at and after expiry', () => {
    expectSuccess(
      makeRecord(),
      makeExpected({ nowMs: expiresAtMs - 1 }),
      validRequestId,
    )
    expect(
      validateDatabaseRestoreRequestMetadata(
        makeRecord(),
        makeExpected({ nowMs: expiresAtMs }),
      ),
    ).toEqual(expiredResult)
    expect(
      validateDatabaseRestoreRequestMetadata(
        makeRecord(),
        makeExpected({ nowMs: expiresAtMs + 1 }),
      ),
    ).toEqual(expiredResult)
  })

  it('rejects before creation and accepts the exact creation boundary', () => {
    expect(
      validateDatabaseRestoreRequestMetadata(
        makeRecord(),
        makeExpected({ nowMs: createdAtMs - 1 }),
      ),
    ).toEqual(notYetValidResult)
    expectSuccess(
      makeRecord(),
      makeExpected({ nowMs: createdAtMs }),
      validRequestId,
    )
  })

  it('reports a mismatch for a different but valid request identifier', () => {
    expectMismatch(
      makeRecord({ requestId: validRequestId }),
      makeExpected({ requestId: secondValidRequestId }),
    )
  })

  it('binds target paths by exact original string including letter case', () => {
    expectMismatch(
      makeRecord({
        targetDatabasePath: 'c:\\restore-fixture\\target\\database.sqlite',
      }),
      makeExpected(),
    )
  })

  it('reports a mismatch for a different valid staging directory', () => {
    expectMismatch(
      makeRecord({
        stagingDirectoryPath: 'D:\\restore-fixture\\other-staging',
      }),
      makeExpected(),
    )
  })

  it('reports a mismatch for a different valid schema version', () => {
    expectMismatch(
      makeRecord({ schemaVersion: 8 }),
      makeExpected({ schemaVersion: 7 }),
    )
  })

  it('rejects Windows lexical path forms on both inputs', () => {
    const invalidPaths = [
      '',
      'relative\\database.sqlite',
      '\\\\server\\share\\database.sqlite',
      '\\\\?\\C:\\restore\\database.sqlite',
      '\\\\.\\C:\\restore\\database.sqlite',
      'C:\\restore\\database.sqlite:stream',
      'C:/restore/database.sqlite',
      'C:\\\\restore\\database.sqlite',
      'C:\\restore\\.\\database.sqlite',
      'C:\\restore\\..\\database.sqlite',
      'C:\\',
      'C:\\restore\\database.sqlite.',
      'C:\\restore\\database.sqlite ',
      'C:\\restore\\CON',
      'C:\\restore\\NUL.txt',
      'C:\\restore\\COM1.db',
      'D:\\restore\\LPT9.txt',
      'C:\\restore\\bad\u0001name.sqlite',
      'C:\\restore\\bad<name.sqlite',
      'C:\\restore\\bad|name.sqlite',
      'C:\\restore\\bad?name.sqlite',
      'C:\\restore\\bad*name.sqlite',
    ]

    for (const path of invalidPaths) {
      expectInvalid(makeRecord({ targetDatabasePath: path }), makeExpected())
      expectInvalid(makeRecord({ stagingDirectoryPath: path }), makeExpected())
      expectInvalid(makeRecord(), makeExpected({ targetDatabasePath: path }))
      expectInvalid(makeRecord(), makeExpected({ stagingDirectoryPath: path }))
    }
  })

  it('accepts bounded Unicode and spaced paths but rejects overlength and target overlap', () => {
    const unicodeTarget = 'c:\\收藏 空间\\数据库.sqlite'
    const unicodeStaging = 'D:\\恢复 staging\\临时'
    expectSuccess(
      makeRecord({
        targetDatabasePath: unicodeTarget,
        stagingDirectoryPath: unicodeStaging,
      }),
      makeExpected({
        targetDatabasePath: unicodeTarget,
        stagingDirectoryPath: unicodeStaging,
      }),
      validRequestId,
    )

    const maxLengthTarget = 'C:\\' + 'a'.repeat(4_093)
    expect(maxLengthTarget.length).toBe(4_096)
    expectSuccess(
      makeRecord({ targetDatabasePath: maxLengthTarget }),
      makeExpected({ targetDatabasePath: maxLengthTarget }),
      validRequestId,
    )
    const overlengthTarget = 'C:\\' + 'a'.repeat(4_094)
    expectInvalid(
      makeRecord({ targetDatabasePath: overlengthTarget }),
      makeExpected({ targetDatabasePath: overlengthTarget }),
    )

    const samePath = 'C:\\restore-fixture\\staging'
    expectInvalid(
      makeRecord({
        targetDatabasePath: samePath,
        stagingDirectoryPath: samePath,
      }),
      makeExpected({
        targetDatabasePath: samePath,
        stagingDirectoryPath: samePath,
      }),
    )
    const stagingRoot = 'D:\\restore-fixture\\staging'
    const targetChild = 'd:\\restore-fixture\\STAGING\\child.sqlite'
    expectInvalid(
      makeRecord({
        targetDatabasePath: targetChild,
        stagingDirectoryPath: stagingRoot,
      }),
      makeExpected({
        targetDatabasePath: targetChild,
        stagingDirectoryPath: stagingRoot,
      }),
    )
  })

  it('applies malformed, mismatch, and temporal decisions in the specified order', () => {
    expectInvalid(
      makeRecord({
        scope: 'wrong-scope',
        targetDatabasePath: 'C:\\restore-fixture\\other\\database.sqlite',
      }),
      makeExpected({ nowMs: expiresAtMs }),
    )
    expectMismatch(
      makeRecord(),
      makeExpected({
        targetDatabasePath: 'C:\\restore-fixture\\other\\database.sqlite',
        nowMs: createdAtMs - 1,
      }),
    )
    expectMismatch(
      makeRecord(),
      makeExpected({
        targetDatabasePath: 'C:\\restore-fixture\\other\\database.sqlite',
        nowMs: expiresAtMs,
      }),
    )
  })

  it('returns independent results across repeated calls and external result mutation', () => {
    const record = makeRecord()
    const expected = makeExpected()
    const recordBefore = descriptorSnapshot(record)
    const expectedBefore = descriptorSnapshot(expected)
    const firstSuccess = validateDatabaseRestoreRequestMetadata(
      record,
      expected,
    )
    Reflect.set(firstSuccess, 'requestId', 'fedcba98-7654-4321-b987-6543210bcdde')
    const secondSuccess = validateDatabaseRestoreRequestMetadata(
      record,
      expected,
    )

    expect(secondSuccess).toEqual(successResult(validRequestId))
    expect(secondSuccess).not.toBe(firstSuccess)
    expect(descriptorSnapshot(record)).toEqual(recordBefore)
    expect(descriptorSnapshot(expected)).toEqual(expectedBefore)

    const invalidRecord = makeRecord({ scope: 'wrong-scope' })
    const firstFailure = validateDatabaseRestoreRequestMetadata(
      invalidRecord,
      makeExpected(),
    )
    Reflect.set(firstFailure, 'code', 'PRIVATE_CHANGED_CODE')
    const secondFailure = validateDatabaseRestoreRequestMetadata(
      invalidRecord,
      makeExpected(),
    )
    expect(secondFailure).toEqual(invalidResult)
    expect(secondFailure).not.toBe(firstFailure)
  })

  it('rejects a deterministic seeded corpus of 64 one-fault hostile objects', () => {
    const seed = 0x5eedcafe

    for (let index = 0; index < 64; index += 1) {
      const word = (seed + Math.imul(index + 1, 0x9e3779b1)) >>> 0
      const hexWord = word.toString(16).padStart(8, '0')
      const malformedId =
        'g' + hexWord.slice(1) + '-0000-4000-8000-000000000000'
      const selector = word % 3
      const record = makeRecord()

      if (selector === 0) {
        record.requestId = malformedId
      } else if (selector === 1) {
        record.expiresAtMs = (record.expiresAtMs as number) + 1
      } else {
        record['unexpected-' + hexWord] = 'extra field'
      }

      const result = validateDatabaseRestoreRequestMetadata(
        record,
        makeExpected(),
      )
      expect(result).toEqual(invalidResult)
      if (selector === 0) {
        expect(JSON.stringify(result)).not.toContain(malformedId)
      }
    }
  })
})

