// @vitest-environment node
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

type LaunchRequestResult =
  | { ok: true; mode: 'normal' }
  | { ok: true; mode: 'restore-request'; requestId: string }
  | { ok: false; code: 'INVALID_RESTORE_ARGUMENTS' }

const require = createRequire(import.meta.url)
const { parseDatabaseRestoreLaunchRequest } = require(
  '../../../electron/services/database-restore-launch-request',
) as {
  parseDatabaseRestoreLaunchRequest: (argv: unknown) => LaunchRequestResult
}

const validRequestId = '123e4567-e89b-42d3-a456-426614174000'
const secondValidRequestId = 'fedcba98-7654-4321-b987-6543210bcdde'
const validRequestArgument = '--grm-restore-request=' + validRequestId
const invalidResult = { ok: false, code: 'INVALID_RESTORE_ARGUMENTS' } as const

describe('parseDatabaseRestoreLaunchRequest', () => {
  it('treats an empty argv as ordinary startup', () => {
    expect(parseDatabaseRestoreLaunchRequest([])).toEqual({
      ok: true,
      mode: 'normal',
    })
  })

  it('preserves ordinary Electron, GPU, business, and separator arguments', () => {
    const argv = [
      'C:\\Program Files\\GreenResourcesManager\\GreenResourcesManager.exe',
      '--disable-gpu',
      '--',
      '--open-resource',
      '资源目录',
    ]
    const original = [...argv]

    expect(parseDatabaseRestoreLaunchRequest(argv)).toEqual({
      ok: true,
      mode: 'normal',
    })
    expect(argv).toEqual(original)
  })

  it('accepts one fixed canonical lowercase UUIDv4 request identifier', () => {
    expect(parseDatabaseRestoreLaunchRequest([validRequestArgument])).toEqual({
      ok: true,
      mode: 'restore-request',
      requestId: '123e4567-e89b-42d3-a456-426614174000',
    })
  })

  it('accepts a second fixed UUIDv4 variant boundary amid ordinary arguments', () => {
    expect(
      parseDatabaseRestoreLaunchRequest([
        'ordinary-before',
        '--grm-restore-request=fedcba98-7654-4321-b987-6543210bcdde',
        'ordinary-after',
      ]),
    ).toEqual({
      ok: true,
      mode: 'restore-request',
      requestId: 'fedcba98-7654-4321-b987-6543210bcdde',
    })
  })

  it('recognizes the same request at each position, including either side of --', () => {
    const expected = {
      ok: true,
      mode: 'restore-request',
      requestId: '123e4567-e89b-42d3-a456-426614174000',
    } as const
    const argvCases: readonly (readonly string[])[] = [
      [validRequestArgument],
      ['ordinary-before', validRequestArgument],
      [validRequestArgument, 'ordinary-after'],
      ['ordinary-before', '--', validRequestArgument, 'ordinary-after'],
      [validRequestArgument, '--', 'ordinary-after'],
      ['--', validRequestArgument],
    ]

    for (const argv of argvCases) {
      expect(parseDatabaseRestoreLaunchRequest(argv)).toEqual(expected)
    }
  })

  it('rejects duplicate reserved requests with either the same or different identifiers', () => {
    const duplicateCases: readonly (readonly string[])[] = [
      [validRequestArgument, validRequestArgument],
      [
        'ordinary-before',
        validRequestArgument,
        '--grm-restore-request=' + secondValidRequestId,
      ],
    ]

    for (const argv of duplicateCases) {
      expect(parseDatabaseRestoreLaunchRequest(argv)).toEqual(invalidResult)
    }
  })

  it('rejects separated, missing, empty, quoted, whitespace-padded, and multi-equals values', () => {
    const malformedCases: readonly (readonly string[])[] = [
      ['--grm-restore-request', validRequestId],
      ['--grm-restore-request'],
      ['--grm-restore-request='],
      ['--grm-restore-request=' + validRequestId + '=extra'],
      ['--grm-restore-request="' + validRequestId + '"'],
      [' --grm-restore-request=' + validRequestId],
      ['--grm-restore-request=' + validRequestId + ' '],
      ['--grm-restore-request= ' + validRequestId],
    ]

    for (const argv of malformedCases) {
      expect(parseDatabaseRestoreLaunchRequest(argv)).toEqual(invalidResult)
    }
  })

  it('rejects case variants, reserved subcommands, abbreviations, and concatenated suffixes', () => {
    const malformedReservedArguments = [
      '--GRM-RESTORE-REQUEST=' + validRequestId,
      '--grm-restore=enabled',
      '--grm-restore-repair=enabled',
      '--grm-restore-req=' + validRequestId,
      '--grm-restore-request-extra=' + validRequestId,
      '--grm-restore-request=' + validRequestId + 'tail',
    ]

    for (const argument of malformedReservedArguments) {
      expect(parseDatabaseRestoreLaunchRequest([argument])).toEqual(invalidResult)
    }
  })

  it('rejects UUIDs with invalid version, variant, hyphens, length, case, or all-zero form', () => {
    const invalidIds = [
      '00000000-0000-0000-0000-000000000000',
      '123e4567-e89b-12d3-a456-426614174000',
      '123e4567-e89b-42d3-c456-426614174000',
      '123e4567e89b-42d3-a456-426614174000',
      '123e4567-e89b-42d3-a456-42661417400',
      '123E4567-E89B-42D3-A456-426614174000',
    ]

    for (const requestId of invalidIds) {
      expect(
        parseDatabaseRestoreLaunchRequest([
          '--grm-restore-request=' + requestId,
        ]),
      ).toEqual(invalidResult)
    }
  })

  it('rejects hostile path, URL, SQL, markup, control, zero-width, and RTL values without leaking them', () => {
    const hostileValues = [
      '../../etc/passwd',
      'https://example.invalid/restore?id=x',
      "' OR 1=1--",
      '<img src=x onerror=alert(1)>',
      '\u0001',
      'left\u200B right',
      'left\u202Eright',
    ]

    for (const hostileValue of hostileValues) {
      const result = parseDatabaseRestoreLaunchRequest([
        '--grm-restore-request=' + hostileValue,
      ])

      expect(result).toEqual(invalidResult)
      expect(JSON.stringify(result)).not.toContain(hostileValue)
    }
  })

  it('rejects non-arrays, subclasses, prototype spoofs, and non-string members without coercion', () => {
    let coercionCalls = 0
    const coercionBomb = {
      toString() {
        coercionCalls += 1
        return validRequestArgument
      },
      [Symbol.toPrimitive]() {
        coercionCalls += 1
        return validRequestArgument
      },
    }
    class DerivedArgv extends Array<string> {}
    const subclass = new DerivedArgv()
    subclass.push('ordinary')
    const fakeArray = Object.create(Array.prototype) as object
    const customPrototypeArray = ['ordinary']
    Object.setPrototypeOf(customPrototypeArray, Object.create(Array.prototype))
    const invalidInputs: readonly unknown[] = [
      null,
      {},
      fakeArray,
      subclass,
      customPrototypeArray,
      [coercionBomb],
      [42],
      [new String('ordinary')],
    ]

    for (const input of invalidInputs) {
      expect(parseDatabaseRestoreLaunchRequest(input)).toEqual(invalidResult)
    }
    expect(coercionCalls).toBe(0)
  })

  it('rejects holes, extra keys, symbols, accessors, and reflection traps without calling getters or iterators', () => {
    let indexGetterCalls = 0
    let iteratorGetterCalls = 0
    const hole = new Array<string>(1)
    const extraKey = ['ordinary']
    Object.defineProperty(extraKey, 'note', {
      value: 'extra',
      enumerable: false,
    })
    const symbolKey = ['ordinary']
    Object.defineProperty(symbolKey, Symbol('extra'), {
      value: 'extra',
      enumerable: false,
    })
    const indexGetter = ['ordinary']
    Object.defineProperty(indexGetter, '0', {
      configurable: true,
      enumerable: true,
      get() {
        indexGetterCalls += 1
        throw new Error('private index getter detail')
      },
    })
    const iteratorGetter = ['ordinary']
    Object.defineProperty(iteratorGetter, Symbol.iterator, {
      configurable: true,
      get() {
        iteratorGetterCalls += 1
        return Array.prototype[Symbol.iterator].bind(iteratorGetter)
      },
    })
    const ownKeysTrap = new Proxy(['ordinary'], {
      ownKeys() {
        throw new Error('private ownKeys detail')
      },
    })
    const lengthDescriptorTrap = new Proxy(['ordinary'], {
      getOwnPropertyDescriptor(target, propertyKey) {
        if (propertyKey === 'length') {
          throw new Error('private length detail')
        }
        return Reflect.getOwnPropertyDescriptor(target, propertyKey)
      },
    })
    const invalidInputs: readonly unknown[] = [
      hole,
      extraKey,
      symbolKey,
      indexGetter,
      iteratorGetter,
      ownKeysTrap,
      lengthDescriptorTrap,
    ]

    for (const input of invalidInputs) {
      expect(parseDatabaseRestoreLaunchRequest(input)).toEqual(invalidResult)
    }
    expect(indexGetterCalls).toBe(0)
    expect(iteratorGetterCalls).toBe(0)
  })

  it('accepts 256 arguments and rejects 257 arguments', () => {
    const atLimit = new Array<string>(256).fill('ordinary')
    const overLimit = new Array<string>(257).fill('ordinary')

    expect(parseDatabaseRestoreLaunchRequest(atLimit)).toEqual({
      ok: true,
      mode: 'normal',
    })
    expect(parseDatabaseRestoreLaunchRequest(overLimit)).toEqual(invalidResult)
  })

  it('enforces UTF-16 per-argument and aggregate bounds and rejects NUL at any position', () => {
    const maxArgument = 'a'.repeat(4096)
    const tooLongArgument = 'a'.repeat(4097)
    const maxAggregate = new Array<string>(8).fill(maxArgument)
    const overAggregate = [...maxAggregate, 'x']
    const maxUtf16EmojiArgument = '😀'.repeat(2048)
    const overUtf16EmojiArgument = '😀'.repeat(2049)

    expect(parseDatabaseRestoreLaunchRequest([maxArgument])).toEqual({
      ok: true,
      mode: 'normal',
    })
    expect(parseDatabaseRestoreLaunchRequest([tooLongArgument])).toEqual(invalidResult)
    expect(parseDatabaseRestoreLaunchRequest(maxAggregate)).toEqual({
      ok: true,
      mode: 'normal',
    })
    expect(parseDatabaseRestoreLaunchRequest(overAggregate)).toEqual(invalidResult)
    expect(parseDatabaseRestoreLaunchRequest([maxUtf16EmojiArgument])).toEqual({
      ok: true,
      mode: 'normal',
    })
    expect(parseDatabaseRestoreLaunchRequest([overUtf16EmojiArgument])).toEqual(
      invalidResult,
    )
    expect(
      parseDatabaseRestoreLaunchRequest(['ordinary', 'middle\u0000part']),
    ).toEqual(invalidResult)
  })

  it('validates the full argv before accepting an earlier valid request', () => {
    const validArgument = validRequestArgument
    let lateIndexGetterCalls = 0
    const lateIndexGetter = [validArgument, 'ordinary']
    Object.defineProperty(lateIndexGetter, '1', {
      configurable: true,
      enumerable: true,
      get() {
        lateIndexGetterCalls += 1
        throw new Error('private late getter detail')
      },
    })
    const overlongLaterArgument = [validArgument, 'x'.repeat(4097)]
    const nulLaterArgument = [validArgument, 'later\u0000argument']
    const invalidLaterReservedArgument = [
      validArgument,
      '--grm-restore-other=unexpected',
    ]

    expect(parseDatabaseRestoreLaunchRequest(lateIndexGetter)).toEqual(invalidResult)
    expect(parseDatabaseRestoreLaunchRequest(overlongLaterArgument)).toEqual(
      invalidResult,
    )
    expect(parseDatabaseRestoreLaunchRequest(nulLaterArgument)).toEqual(invalidResult)
    expect(
      parseDatabaseRestoreLaunchRequest(invalidLaterReservedArgument),
    ).toEqual(invalidResult)
    expect(lateIndexGetterCalls).toBe(0)
  })

  it('accepts frozen dense data arrays and keeps repeated calls independent after result mutation', () => {
    const frozenArgv = Object.freeze([validRequestArgument])
    const before = [...frozenArgv]
    const expected = {
      ok: true,
      mode: 'restore-request',
      requestId: '123e4567-e89b-42d3-a456-426614174000',
    } as const
    const first = parseDatabaseRestoreLaunchRequest(frozenArgv)
    const second = parseDatabaseRestoreLaunchRequest(frozenArgv)

    expect(first).toEqual(expected)
    expect(second).toEqual(expected)
    expect(second).not.toBe(first)
    Reflect.set(first, 'requestId', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
    expect(second).toEqual(expected)
    expect(parseDatabaseRestoreLaunchRequest(frozenArgv)).toEqual(expected)
    expect(frozenArgv).toEqual(before)
  })

  it('rejects a deterministic 128-case UUID corpus with one fixed non-hex error per value', () => {
    const seed = 0x5eedcafe

    for (let index = 0; index < 128; index += 1) {
      const word = (seed + Math.imul(index + 1, 0x9e3779b1)) >>> 0
      const hexWord = word.toString(16).padStart(8, '0')
      const malformedId =
        hexWord.slice(0, 1) +
        'g' +
        hexWord.slice(2) +
        '-0000-4000-8000-000000000000'
      const argument = '--grm-restore-request=' + malformedId
      const result = parseDatabaseRestoreLaunchRequest([argument])

      expect(result).toEqual(invalidResult)
      expect(JSON.stringify(result)).not.toContain(malformedId)
    }
  })

  it('leaves Unicode lookalikes ordinary and exposes only the approved result fields', () => {
    const unicodeLookalikes = [
      '--grm\u2010restore-request=' + validRequestId,
      '－－grm-restore-request=' + validRequestId,
      '--grm\u200B-restore-request=' + validRequestId,
      '--grm-rest\u043Ere-request=' + validRequestId,
    ]

    expect(
      parseDatabaseRestoreLaunchRequest([
        'ordinary',
        ...unicodeLookalikes,
        '--',
        '--disable-gpu',
      ]),
    ).toEqual({
      ok: true,
      mode: 'normal',
    })

    const result = parseDatabaseRestoreLaunchRequest([validRequestArgument])
    expect(result).toEqual({
      ok: true,
      mode: 'restore-request',
      requestId: '123e4567-e89b-42d3-a456-426614174000',
    })
    expect(Object.keys(result).sort()).toEqual(['mode', 'ok', 'requestId'])
    expect(Reflect.ownKeys(result)).toHaveLength(3)
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype)
  })
})

