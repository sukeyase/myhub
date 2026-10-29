// @vitest-environment node
import { Buffer } from 'node:buffer'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

type CodecFailure = {
  ok: false
  code:
    | 'INVALID_RESTORE_REQUEST_JSON'
    | 'INVALID_RESTORE_REQUEST_METADATA'
    | 'RESTORE_REQUEST_MISMATCH'
    | 'RESTORE_REQUEST_NOT_YET_VALID'
    | 'RESTORE_REQUEST_EXPIRED'
}

type CodecResult =
  | {
      ok: true
      requestId: string
      verification: 'database-only-request-metadata'
      restoreReady: false
    }
  | CodecFailure

type EncodeResult =
  | {
      ok: true
      text: string
      requestId: string
      verification: 'database-only-request-metadata'
      restoreReady: false
    }
  | CodecFailure

const require = createRequire(import.meta.url)
const {
  decodeDatabaseRestoreRequestMetadata,
  encodeDatabaseRestoreRequestMetadata,
} = require('../../../electron/services/database-restore-request-codec') as {
  decodeDatabaseRestoreRequestMetadata: (
    text: unknown,
    expected: unknown,
  ) => CodecResult
  encodeDatabaseRestoreRequestMetadata: (
    record: unknown,
    expected: unknown,
  ) => EncodeResult
}

const validRequestId = '123e4567-e89b-42d3-a456-426614174000'
const secondValidRequestId = 'fedcba98-7654-4321-b987-6543210bcdde'
const targetPath = 'C:\\restore-fixture\\target\\database.sqlite'
const stagingPath = 'D:\\restore-fixture\\staging'
const createdAtMs = 1_000_000
const expiresAtMs = 1_300_000
const nowMs = 1_100_000

const canonicalText = String.raw`{"formatVersion":1,"scope":"database-only-restore-request","requestId":"123e4567-e89b-42d3-a456-426614174000","targetDatabasePath":"C:\\restore-fixture\\target\\database.sqlite","stagingDirectoryPath":"D:\\restore-fixture\\staging","schemaVersion":7,"createdAtMs":1000000,"expiresAtMs":1300000}`

const successResult = {
  ok: true,
  requestId: validRequestId,
  verification: 'database-only-request-metadata',
  restoreReady: false,
} as const
const invalidJsonResult = {
  ok: false,
  code: 'INVALID_RESTORE_REQUEST_JSON',
} as const
const invalidMetadataResult = {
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

function jsonText(value: unknown): string {
  const serialized = JSON.stringify(value)
  if (typeof serialized !== 'string') {
    throw new Error('A fixed in-memory fixture must serialize to JSON.')
  }
  return serialized
}

function encodeRecord(overrides: Record<string, unknown> = {}): string {
  return jsonText({ ...makeRecord(), ...overrides })
}

function duplicateRequestIdText(first: string, second: string): string {
  const originalMember = '"requestId":' + jsonText(validRequestId)
  const duplicateMembers =
    '"requestId":' +
    jsonText(first) +
    ',"requestId":' +
    jsonText(second)
  return canonicalText.replace(originalMember, duplicateMembers)
}

function duplicateRequestIdKeys(
  firstKeyToken: string,
  secondKeyToken: string,
): string {
  const originalMember = '"requestId":' + jsonText(validRequestId)
  const duplicateMembers =
    firstKeyToken +
    ':' +
    jsonText(validRequestId) +
    ',' +
    secondKeyToken +
    ':' +
    jsonText(secondValidRequestId)
  return canonicalText.replace(originalMember, duplicateMembers)
}

function expectJsonRejected(text: unknown, expected: unknown = makeExpected()): void {
  expect(decodeDatabaseRestoreRequestMetadata(text, expected)).toEqual(
    invalidJsonResult,
  )
}

describe('encodeDatabaseRestoreRequestMetadata', () => {
  it('encodes the fixed V1 field order and round-trips through the current decoder', () => {
    const record = makeRecord()
    const before = descriptorSnapshot(record)
    const result = encodeDatabaseRestoreRequestMetadata(record, makeExpected())

    expect(result).toEqual({
      ok: true,
      text: canonicalText,
      requestId: validRequestId,
      verification: 'database-only-request-metadata',
      restoreReady: false,
    })
    expect(Reflect.ownKeys(result).sort()).toEqual([
      'ok',
      'requestId',
      'restoreReady',
      'text',
      'verification',
    ])
    if (result.ok) {
      expect(decodeDatabaseRestoreRequestMetadata(result.text, makeExpected())).toEqual(
        successResult,
      )
    }
    expect(descriptorSnapshot(record)).toEqual(before)
  })

  it('rejects non-closed record shapes without invoking accessors or toJSON', () => {
    let getterCalls = 0
    let toJSONCalls = 0
    let expectedGetterCalls = 0

    const accessorRecord = makeRecord()
    Object.defineProperty(accessorRecord, 'requestId', {
      configurable: true,
      enumerable: true,
      get() {
        getterCalls += 1
        return validRequestId
      },
    })

    const extraKeyRecord = {
      ...makeRecord(),
      toJSON() {
        toJSONCalls += 1
        return canonicalText
      },
    }

    const customPrototypeRecord = Object.assign(
      Object.create({
        toJSON() {
          toJSONCalls += 1
          return canonicalText
        },
      }) as Record<string, unknown>,
      makeRecord(),
    )

    const symbolKeyRecord = makeRecord()
    Object.defineProperty(symbolKeyRecord, Symbol('extra'), {
      configurable: true,
      enumerable: true,
      value: true,
    })

    const missingFieldRecord = makeRecord()
    delete missingFieldRecord.expiresAtMs

    const hiddenFieldRecord = makeRecord()
    Object.defineProperty(hiddenFieldRecord, 'schemaVersion', {
      configurable: true,
      enumerable: false,
      value: 7,
    })

    const expectedWithGetter = makeExpected()
    Object.defineProperty(expectedWithGetter, 'nowMs', {
      configurable: true,
      enumerable: true,
      get() {
        expectedGetterCalls += 1
        return nowMs
      },
    })

    for (const record of [
      accessorRecord,
      extraKeyRecord,
      customPrototypeRecord,
      symbolKeyRecord,
      missingFieldRecord,
      hiddenFieldRecord,
    ]) {
      expect(
        encodeDatabaseRestoreRequestMetadata(record, expectedWithGetter),
      ).toEqual(invalidJsonResult)
    }

    expect(getterCalls).toBe(0)
    expect(toJSONCalls).toBe(0)
    expect(expectedGetterCalls).toBe(0)
  })

  it('rejects nested non-primitive field values without invoking their toJSON', () => {
    let nestedToJSONCalls = 0
    const nestedValue = {
      toJSON() {
        nestedToJSONCalls += 1
        return targetPath
      },
    }

    expect(
      encodeDatabaseRestoreRequestMetadata(
        makeRecord({ targetDatabasePath: nestedValue }),
        makeExpected(),
      ),
    ).toEqual(invalidMetadataResult)
    expect(nestedToJSONCalls).toBe(0)
  })

  it('preserves metadata rejection codes for TTL errors, expiry, and expected-field mismatches', () => {
    expect(
      encodeDatabaseRestoreRequestMetadata(
        makeRecord({ expiresAtMs: expiresAtMs + 1 }),
        makeExpected(),
      ),
    ).toEqual(invalidMetadataResult)
    expect(
      encodeDatabaseRestoreRequestMetadata(
        makeRecord(),
        makeExpected({ nowMs: createdAtMs - 1 }),
      ),
    ).toEqual(notYetValidResult)
    expect(
      encodeDatabaseRestoreRequestMetadata(
        makeRecord(),
        makeExpected({ nowMs: expiresAtMs }),
      ),
    ).toEqual(expiredResult)
    expect(
      encodeDatabaseRestoreRequestMetadata(
        makeRecord(),
        makeExpected({ requestId: secondValidRequestId }),
      ),
    ).toEqual(mismatchResult)
    expect(
      encodeDatabaseRestoreRequestMetadata(
        makeRecord(),
        makeExpected({ targetDatabasePath: 'C:\\restore-fixture\\other\\database.sqlite' }),
      ),
    ).toEqual(mismatchResult)
  })
})

function descriptorSnapshot(value: object) {
  return Reflect.ownKeys(value).map((key) => ({
    key,
    descriptor: Reflect.getOwnPropertyDescriptor(value, key),
  }))
}

describe('decodeDatabaseRestoreRequestMetadata', () => {
  it('decodes the fixed closed request and returns only the four public not-ready fields', () => {
    const result = decodeDatabaseRestoreRequestMetadata(
      canonicalText,
      makeExpected(),
    )

    expect(result).toEqual(successResult)
    expect(Reflect.ownKeys(result).sort()).toEqual([
      'ok',
      'requestId',
      'restoreReady',
      'verification',
    ])
    expect(JSON.stringify(result)).not.toContain(canonicalText)
    expect(JSON.stringify(result)).not.toContain(targetPath)
    expect(JSON.stringify(result)).not.toContain(stagingPath)
  })

  it('accepts reordered fields and only the four standard JSON whitespace characters', () => {
    const members = Object.entries(makeRecord())
      .reverse()
      .map(([key, value]) => jsonText(key) + ' \t: ' + jsonText(value))
    const reorderedText =
      ' \t\r\n{\r\n\t' + members.join(', \r\n\t') + '\r\n}\n'

    expect(
      decodeDatabaseRestoreRequestMetadata(reorderedText, makeExpected()),
    ).toEqual(successResult)
  })

  it('decodes unique escaped keys, escaped backslashes, and Unicode escapes without normalizing paths', () => {
    const unicodeTargetPath =
      'C:\\restore-fixture\\target-é\\database.sqlite'
    const escapedText = encodeRecord({
      targetDatabasePath: unicodeTargetPath,
    })
      .replace('"requestId":', String.raw`"\u0072equestId":`)
      .replace('é', String.raw`\u00e9`)

    expect(
      decodeDatabaseRestoreRequestMetadata(
        escapedText,
        makeExpected({ targetDatabasePath: unicodeTargetPath }),
      ),
    ).toEqual(successResult)
  })

  it('rejects literal duplicate keys even when the last-value JSON.parse result is otherwise valid', () => {
    const duplicateSame = duplicateRequestIdText(
      validRequestId,
      validRequestId,
    )
    const duplicateDifferent = duplicateRequestIdText(
      validRequestId,
      secondValidRequestId,
    )
    const duplicateReverse = duplicateRequestIdText(
      secondValidRequestId,
      validRequestId,
    )
    const folded = JSON.parse(duplicateDifferent) as Record<string, unknown>

    expect(folded.requestId).toBe(secondValidRequestId)
    expect(
      Object.keys(folded).filter((key) => key === 'requestId'),
    ).toHaveLength(1)
    expectJsonRejected(duplicateSame)
    expectJsonRejected(duplicateDifferent)
    expectJsonRejected(duplicateReverse)
  })

  it('rejects literal and escaped spellings of the same decoded key while accepting a unique escaped key', () => {
    const literalKey = '"requestId"'
    const escapedLowerR = String.raw`"\u0072equestId"`
    const escapedUpperI = String.raw`"request\u0049d"`
    const escapedLowerD = String.raw`"requestI\u0064"`
    const duplicates = [
      duplicateRequestIdKeys(literalKey, escapedLowerR),
      duplicateRequestIdKeys(escapedLowerR, literalKey),
      duplicateRequestIdKeys(escapedLowerR, escapedUpperI),
      duplicateRequestIdKeys(escapedUpperI, escapedLowerD),
    ]
    const uniqueEscaped = canonicalText.replace(
      '"requestId":',
      escapedLowerR + ':',
    )

    for (const duplicate of duplicates) expectJsonRejected(duplicate)
    expect(
      decodeDatabaseRestoreRequestMetadata(uniqueEscaped, makeExpected()),
    ).toEqual(successResult)
  })

  it('rejects missing, extra, case-changed, look-alike, and prototype-sensitive keys', () => {
    const missingField = canonicalText.replace(',"expiresAtMs":1300000', '')
    const extraField = canonicalText.replace('"scope":', '"unexpected":')
    const caseChanged = canonicalText.replace('"scope":', '"Scope":')
    const unicodeLookAlike = canonicalText.replace(
      '"scope":',
      jsonText('sc\u043Epe') + ':',
    )
    const prototypeSensitive = ['__proto__', 'constructor', 'prototype'].map(
      (key) => canonicalText.replace('"scope":', jsonText(key) + ':'),
    )

    for (const invalidText of [
      missingField,
      extraField,
      caseChanged,
      unicodeLookAlike,
      ...prototypeSensitive,
      '{}',
    ]) {
      expectJsonRejected(invalidText)
    }
  })

  it('rejects non-object roots and nested, array, boolean, and null values', () => {
    const invalidTexts = [
      'null',
      '[]',
      '1',
      '"request"',
      'true',
      encodeRecord({ scope: { nested: true } }),
      encodeRecord({ scope: ['nested'] }),
      encodeRecord({ scope: true }),
      encodeRecord({ scope: null }),
    ]

    for (const invalidText of invalidTexts) expectJsonRejected(invalidText)
  })

  it('rejects malformed string tokens without leaking input and sends valid escapes to metadata validation', () => {
    const scopeMember = '"scope":"database-only-restore-request"'
    const malformedStrings = [
      '{"expiresAtMs":"unterminated}',
      '{"requestId":"trailing' + String.fromCharCode(92),
      canonicalText.replace(scopeMember, '"scope":"bad\\q"'),
      canonicalText.replace(scopeMember, '"scope":"bad\\u12"'),
      canonicalText.replace(scopeMember, '"scope":"bad\\u12G4"'),
      canonicalText.replace(
        scopeMember,
        '"scope":"raw' + String.fromCharCode(1) + 'control"',
      ),
    ]

    for (const malformed of malformedStrings) expectJsonRejected(malformed)

    const privateSentinel = 'PRIVATE_PATH_SENTINEL_7841'
    const leakProbe = canonicalText.replace(
      scopeMember,
      '"scope":"' + privateSentinel + '\\q"',
    )
    const leakResult = decodeDatabaseRestoreRequestMetadata(
      leakProbe,
      makeExpected(),
    )
    expect(leakResult).toEqual(invalidJsonResult)
    expect(JSON.stringify(leakResult)).not.toContain(privateSentinel)

    expect(
      decodeDatabaseRestoreRequestMetadata(
        encodeRecord({ scope: 'line\nbreak' }),
        makeExpected(),
      ),
    ).toEqual(invalidMetadataResult)
  })

  it('rejects incomplete grammar, comments, multiple documents, and trailing garbage', () => {
    const invalidTexts = [
      canonicalText.replace('"scope":', '"scope" '),
      canonicalText.replace(',"requestId":', '"requestId":'),
      canonicalText.replace(',"requestId":', ',,"requestId":'),
      canonicalText.slice(0, -1) + ',}',
      '/* comment */' + canonicalText,
      canonicalText.replace('"scope":', "'scope':"),
      canonicalText + '\n' + canonicalText,
      canonicalText + ' trailing-sentinel',
    ]

    for (const invalidText of invalidTexts) expectJsonRejected(invalidText)

    expect(
      decodeDatabaseRestoreRequestMetadata(
        encodeRecord({ scope: '; {not a comment}, still text' }),
        makeExpected(),
      ),
    ).toEqual(invalidMetadataResult)
  })

  it('accepts standard decimal and exponent numbers and rejects non-JSON number tokens', () => {
    const withFormatVersion = (token: string) =>
      canonicalText.replace('"formatVersion":1', '"formatVersion":' + token)

    expect(
      decodeDatabaseRestoreRequestMetadata(
        withFormatVersion('1.0'),
        makeExpected(),
      ),
    ).toEqual(successResult)
    expect(
      decodeDatabaseRestoreRequestMetadata(
        withFormatVersion('1e0'),
        makeExpected(),
      ),
    ).toEqual(successResult)

    for (const token of [
      '+1',
      '01',
      '0x1',
      'NaN',
      'Infinity',
      '-Infinity',
      '1.',
      '1e',
    ]) {
      expectJsonRejected(withFormatVersion(token))
    }

    expect(
      decodeDatabaseRestoreRequestMetadata(
        canonicalText.replace('"schemaVersion":7', '"schemaVersion":7.5'),
        makeExpected(),
      ),
    ).toEqual(invalidMetadataResult)
    expect(
      decodeDatabaseRestoreRequestMetadata(
        canonicalText.replace('"schemaVersion":7', '"schemaVersion":1e309'),
        makeExpected(),
      ),
    ).toEqual(invalidMetadataResult)
  })

  it('rejects non-primitive text without coercion and before reading expected fields', () => {
    let coercionCount = 0
    let proxyPropertyReads = 0
    let expectedGetterCalls = 0

    const bufferLike = {
      length: canonicalText.length,
      type: 'Buffer',
      data: [],
      toString() {
        coercionCount += 1
        return canonicalText
      },
      valueOf() {
        coercionCount += 1
        return canonicalText
      },
      [Symbol.toPrimitive]() {
        coercionCount += 1
        return canonicalText
      },
    }
    const coercionProxy = new Proxy(
      {},
      {
        get(_target, property) {
          proxyPropertyReads += 1
          if (
            property === Symbol.toPrimitive ||
            property === 'toString' ||
            property === 'valueOf'
          ) {
            coercionCount += 1
            return () => canonicalText
          }
          return undefined
        },
      },
    )
    const expectedWithGetter = makeExpected()
    Object.defineProperty(expectedWithGetter, 'requestId', {
      configurable: true,
      enumerable: true,
      get() {
        expectedGetterCalls += 1
        return validRequestId
      },
    })
    const invalidInputs: unknown[] = [
      '',
      null,
      undefined,
      true,
      1,
      Symbol('text'),
      new String(canonicalText),
      Buffer.from(canonicalText, 'utf8'),
      bufferLike,
      coercionProxy,
      canonicalText + ' '.repeat(65_537 - canonicalText.length),
    ]

    for (const invalidInput of invalidInputs) {
      expectJsonRejected(invalidInput, expectedWithGetter)
    }

    expect(coercionCount).toBe(0)
    expect(proxyPropertyReads).toBe(0)
    expect(expectedGetterCalls).toBe(0)
  })

  it('accepts exactly 65536 UTF-16 code units and rejects overflow and non-JSON outer whitespace', () => {
    const maxLengthText =
      canonicalText + ' '.repeat(65_536 - canonicalText.length)
    const overflowText =
      canonicalText + ' '.repeat(65_537 - canonicalText.length)

    expect(maxLengthText.length).toBe(65_536)
    expect(
      decodeDatabaseRestoreRequestMetadata(maxLengthText, makeExpected()),
    ).toEqual(successResult)
    expectJsonRejected(overflowText)

    for (const text of [
      '\uFEFF' + canonicalText,
      '\u00A0' + canonicalText,
      canonicalText + '\u2003',
    ]) {
      expectJsonRejected(text)
    }
  })

  it('preserves real metadata error codes and gives invalid JSON precedence over invalid expected data', () => {
    expect(
      decodeDatabaseRestoreRequestMetadata(
        canonicalText,
        makeExpected({ nowMs: expiresAtMs }),
      ),
    ).toEqual(expiredResult)
    expect(
      decodeDatabaseRestoreRequestMetadata(
        canonicalText,
        makeExpected({ nowMs: createdAtMs - 1 }),
      ),
    ).toEqual(notYetValidResult)
    expect(
      decodeDatabaseRestoreRequestMetadata(
        canonicalText,
        makeExpected({ requestId: secondValidRequestId }),
      ),
    ).toEqual(mismatchResult)
    expect(
      decodeDatabaseRestoreRequestMetadata(
        canonicalText,
        makeExpected({
          targetDatabasePath: 'C:\\restore-fixture\\other\\database.sqlite',
        }),
      ),
    ).toEqual(mismatchResult)
    expect(
      decodeDatabaseRestoreRequestMetadata(
        canonicalText,
        makeExpected({ schemaVersion: 8 }),
      ),
    ).toEqual(mismatchResult)
    expect(
      decodeDatabaseRestoreRequestMetadata(
        encodeRecord({ scope: 'wrong-scope' }),
        makeExpected(),
      ),
    ).toEqual(invalidMetadataResult)

    let getterCalls = 0
    const invalidExpected = makeExpected()
    Object.defineProperty(invalidExpected, 'nowMs', {
      configurable: true,
      enumerable: true,
      get() {
        getterCalls += 1
        return nowMs
      },
    })
    expect(
      decodeDatabaseRestoreRequestMetadata(canonicalText, invalidExpected),
    ).toEqual(invalidMetadataResult)
    expect(
      decodeDatabaseRestoreRequestMetadata('{"broken":}', invalidExpected),
    ).toEqual(invalidJsonResult)
    expect(getterCalls).toBe(0)
  })

  it('treats key-like text, escapes, commas, and braces inside strings as values', () => {
    const decoyText = encodeRecord({
      scope: 'inside "requestId":"decoy" and escaped quote: " then { },',
    })
    const scannerPath =
      'C:\\restore-fixture\\segment-{requestId},;target\\database.sqlite'
    const scannerPathText = encodeRecord({
      targetDatabasePath: scannerPath,
    })
    const badIdText = encodeRecord({
      requestId: 'not-a-uuid,"scope":"database-only-restore-request',
    })

    expect(
      decodeDatabaseRestoreRequestMetadata(decoyText, makeExpected()),
    ).toEqual(invalidMetadataResult)
    expect(
      decodeDatabaseRestoreRequestMetadata(
        scannerPathText,
        makeExpected({ targetDatabasePath: scannerPath }),
      ),
    ).toEqual(successResult)
    expect(
      decodeDatabaseRestoreRequestMetadata(badIdText, makeExpected()),
    ).toEqual(invalidMetadataResult)
  })

  it('keeps repeated calls and returned objects independent while preserving frozen inputs', () => {
    const expected = Object.freeze(makeExpected())
    const expectedBefore = descriptorSnapshot(expected)
    const textBefore = canonicalText
    const firstSuccess = decodeDatabaseRestoreRequestMetadata(
      canonicalText,
      expected,
    )

    expect(firstSuccess).toEqual(successResult)
    expect(Reflect.set(firstSuccess, 'requestId', secondValidRequestId)).toBe(
      true,
    )
    expect(firstSuccess).toMatchObject({ requestId: secondValidRequestId })

    const secondSuccess = decodeDatabaseRestoreRequestMetadata(
      canonicalText,
      expected,
    )
    expect(secondSuccess).toEqual(successResult)
    expect(descriptorSnapshot(expected)).toEqual(expectedBefore)
    expect(canonicalText).toBe(textBefore)

    const firstFailure = decodeDatabaseRestoreRequestMetadata(
      '{"broken":}',
      expected,
    )
    expect(Reflect.set(firstFailure, 'code', 'PRIVATE_CHANGED_CODE')).toBe(true)
    expect(
      decodeDatabaseRestoreRequestMetadata('{"broken":}', expected),
    ).toEqual(invalidJsonResult)
    expect(
      decodeDatabaseRestoreRequestMetadata(canonicalText, expected),
    ).toEqual(successResult)
  })

  it('rejects each of 64 fixed literal and escaped duplicate-key seeds independently', () => {
    const keySpellings = [
      '"requestId"',
      String.raw`"\u0072equestId"`,
      String.raw`"request\u0049d"`,
      String.raw`"requestI\u0064"`,
      String.raw`"\u0072equest\u0049d"`,
      String.raw`"reque\u0073tId"`,
      String.raw`"request\u0049\u0064"`,
      String.raw`"\u0072equestI\u0064"`,
    ]
    const corpus: string[] = []

    for (const firstKeyToken of keySpellings) {
      for (const secondKeyToken of keySpellings) {
        corpus.push(
          duplicateRequestIdKeys(firstKeyToken, secondKeyToken),
        )
      }
    }

    expect(corpus).toHaveLength(64)
    for (const hostileText of corpus) expectJsonRejected(hostileText)
    expect(
      decodeDatabaseRestoreRequestMetadata(canonicalText, makeExpected()),
    ).toEqual(successResult)
  })
})
