// @vitest-environment node
import { Buffer } from 'node:buffer'
import { spawn, type ChildProcess } from 'node:child_process'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'

type FailureResult = {
  ok: false
  code: string
  recoveryRequired?: boolean
}

type ClaimResult =
  | {
      ok: true
      requestId: string
      verification: 'database-only-request-file-claimed'
      restoreReady: false
    }
  | FailureResult

type PublishResult =
  | {
      ok: true
      requestId: string
      receipt: object
      fileFlushed: true
      restoreReady: false
      verification: 'database-only-request-file-published'
    }
  | FailureResult

type DisarmResult =
  | {
      ok: true
      requestId: string
      canceledPath: string
    }
  | FailureResult

type ClaimInput = {
  requestDirectory: unknown
  requestId: unknown
  expected: unknown
}

type ChildOutcome = {
  code: number | null
  signal: string | null
  stdout: string
  stderr: string
  timedOut: boolean
  spawnError: string | null
}

const requireFromTest = createRequire(import.meta.url)
const fs = requireFromTest('node:fs') as any
const serviceModulePath = requireFromTest.resolve(
  '../../../electron/services/database-restore-request-file',
)
const {
  claimDatabaseRestoreRequestFile,
  publishDatabaseRestoreRequestFile,
  disarmDatabaseRestoreRequestFile,
} = requireFromTest(serviceModulePath) as {
  claimDatabaseRestoreRequestFile: (input: unknown) => ClaimResult
  publishDatabaseRestoreRequestFile: (input: unknown) => PublishResult
  disarmDatabaseRestoreRequestFile: (receipt: unknown) => DisarmResult
}

const fixturePrefix = 'grm-database-restore-request-file-claim-20261009-'
const fixtureRoots = new Set<string>()
const activeFsSpies = new Set<any>()
const activeChildren = new Set<ChildProcess>()
const childTimeoutMs = 15000
const validRequestId = '123e4567-e89b-42d3-a456-426614174000'
const secondRequestId = 'fedcba98-7654-4321-b987-6543210bcdde'
const requestVerification = 'database-only-request-file-claimed'
const publishVerification = 'database-only-request-file-published'
const targetDatabasePath = 'C:\\restore-fixture\\target\\database.sqlite'
const stagingDirectoryPath = 'D:\\restore-fixture\\staging'
const createdAtMs = 1000000
const expiresAtMs = 1300000
const nowMs = 1100000
const testFilePath = fileURLToPath(import.meta.url)

function failure(code: string, recoveryRequired?: boolean): FailureResult {
  const result: FailureResult = { ok: false, code }
  if (typeof recoveryRequired === 'boolean') {
    result.recoveryRequired = recoveryRequired
  }
  return result
}

function success(requestId: string): ClaimResult {
  return {
    ok: true,
    requestId,
    verification: requestVerification,
    restoreReady: false,
  }
}

function nextRequestId(index: number): string {
  return '123e4567-e89b-42d3-a456-' + index.toString(16).padStart(12, '0')
}

function makeExpected(
  requestId: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    requestId,
    targetDatabasePath,
    stagingDirectoryPath,
    schemaVersion: 7,
    nowMs,
    ...overrides,
  }
}

function makeRecord(
  requestId: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    formatVersion: 1,
    scope: 'database-only-restore-request',
    requestId,
    targetDatabasePath,
    stagingDirectoryPath,
    schemaVersion: 7,
    createdAtMs,
    expiresAtMs,
    ...overrides,
  }
}

function makePublishInput(
  requestDirectory: string,
  requestId: string,
  expected: unknown = makeExpected(requestId),
  record: Record<string, unknown> = makeRecord(requestId),
): Record<string, unknown> {
  return {
    requestDirectory,
    record,
    expected,
  }
}

function makeRequestText(
  requestId: string,
  overrides: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    formatVersion: 1,
    scope: 'database-only-restore-request',
    requestId,
    targetDatabasePath,
    stagingDirectoryPath,
    schemaVersion: 7,
    createdAtMs,
    expiresAtMs,
    ...overrides,
  })
}

function requestFile(directory: string, requestId: string): string {
  return path.join(directory, requestId + '.request.json')
}

function claimFile(directory: string, requestId: string): string {
  return path.join(directory, requestId + '.claimed')
}

function samePath(left: unknown, right: string): boolean {
  try {
    return path.resolve(String(left)).toLowerCase() === path.resolve(right).toLowerCase()
  } catch {
    return false
  }
}

function makeInput(
  requestDirectory: string,
  requestId: string,
  expected: unknown = makeExpected(requestId),
): ClaimInput {
  return { requestDirectory, requestId, expected }
}

function writeRequest(
  directory: string,
  requestId: string,
  contents: string | Buffer = makeRequestText(requestId),
): string {
  const target = requestFile(directory, requestId)
  fs.writeFileSync(
    target,
    typeof contents === 'string' ? Buffer.from(contents, 'utf8') : contents,
  )
  return target
}

function createOwnedDirectory(): string {
  const created = fs.mkdtempSync(path.join(tmpdir(), fixturePrefix))
  const absolute = path.resolve(created)
  fixtureRoots.add(absolute)
  assertOwnedDirectory(absolute)
  return absolute
}

function assertOwnedDirectory(directory: string): void {
  const absolute = path.resolve(directory)
  const expectedParent = path.resolve(tmpdir())
  if (
    !fixtureRoots.has(absolute) ||
    !path.basename(absolute).startsWith(fixturePrefix) ||
    !samePath(path.dirname(absolute), expectedParent)
  ) {
    throw new Error('Refusing cleanup outside this test-owned fixture root.')
  }

  const stats = fs.lstatSync(absolute)
  if (!stats.isDirectory() || stats.isSymbolicLink()) {
    throw new Error('The test-owned fixture root is not an ordinary directory.')
  }
  if (!samePath(fs.realpathSync(absolute), absolute)) {
    throw new Error('The test-owned fixture root no longer resolves to itself.')
  }
}

function installFsSpy(method: string): any {
  const spy = vi.spyOn(fs, method)
  activeFsSpies.add(spy)
  return spy
}

function restoreFsSpy(spy: any): void {
  if (!activeFsSpies.has(spy)) return
  spy.mockRestore()
  activeFsSpies.delete(spy)
}

function withFsSpies<T>(
  methods: readonly string[],
  action: (spies: Record<string, any>) => T,
): T {
  const spies: Record<string, any> = Object.create(null)
  try {
    for (const method of methods) spies[method] = installFsSpy(method)
    return action(spies)
  } finally {
    for (const method of [...methods].reverse()) restoreFsSpy(spies[method])
  }
}

type TrackedFdLifecycle = {
  sequence: number
  fd: number
  kind: 'request' | 'marker'
  path: string
  flags: unknown
  mode: unknown
  active: boolean
  closeAttempts: number
  closeCount: number
}

type FdTracker = {
  descriptors: TrackedFdLifecycle[]
  requestDescriptors: TrackedFdLifecycle[]
  markerDescriptors: TrackedFdLifecycle[]
  openSpy: any
  closeSpy: any
  actualOpen: (...args: any[]) => number
  actualClose: (fd: number) => void
  activeDescriptorFor: (fd: number) => TrackedFdLifecycle | undefined
  isActiveRequest: (fd: number) => boolean
  isActiveMarker: (fd: number) => boolean
  closeTracked: (fd: number) => void
  withFixtureIO: <T>(action: () => T) => T
  restore: () => void
}

function installFdTracker(requestPath: string, markerPath: string): FdTracker {
  const descriptors: TrackedFdLifecycle[] = []
  const requestDescriptors: TrackedFdLifecycle[] = []
  const markerDescriptors: TrackedFdLifecycle[] = []
  const activeByFd = new Map<number, TrackedFdLifecycle>()
  let trackingEnabled = true
  const actualOpen = fs.openSync.bind(fs)
  const actualClose = fs.closeSync.bind(fs)
  const openSpy = installFsSpy('openSync')
  const closeSpy = installFsSpy('closeSync')

  const activeDescriptorFor = (fd: number): TrackedFdLifecycle | undefined => {
    const descriptor = activeByFd.get(fd)
    return descriptor?.active ? descriptor : undefined
  }
  const isActiveRequest = (fd: number): boolean =>
    activeDescriptorFor(fd)?.kind === 'request'
  const isActiveMarker = (fd: number): boolean =>
    activeDescriptorFor(fd)?.kind === 'marker'
  const latestDescriptorForFd = (
    fd: number,
  ): TrackedFdLifecycle | undefined => {
    for (let index = descriptors.length - 1; index >= 0; index -= 1) {
      if (descriptors[index].fd === fd) return descriptors[index]
    }
    return undefined
  }
  const closeTracked = (fd: number): void => {
    const descriptor = activeDescriptorFor(fd)
    const closeOwner = descriptor ??
      (trackingEnabled ? latestDescriptorForFd(fd) : undefined)
    if (closeOwner) closeOwner.closeAttempts += 1
    actualClose(fd)
    if (!descriptor) return
    descriptor.closeCount += 1
    descriptor.active = false
    if (activeByFd.get(fd) === descriptor) activeByFd.delete(fd)
  }
  const withFixtureIO = <T>(action: () => T): T => {
    if ([...activeByFd.values()].some((descriptor) => descriptor.active)) {
      throw new Error('Fixture I/O started while a service descriptor was active.')
    }
    const wasTrackingEnabled = trackingEnabled
    trackingEnabled = false
    try {
      return action()
    } finally {
      trackingEnabled = wasTrackingEnabled
    }
  }

  openSpy.mockImplementation((...args: any[]) => {
    const fd = actualOpen(...args)
    if (!trackingEnabled) return fd
    const kind = samePath(args[0], requestPath)
      ? 'request'
      : samePath(args[0], markerPath)
        ? 'marker'
        : null
    if (kind) {
      const descriptor: TrackedFdLifecycle = {
        sequence: descriptors.length + 1,
        fd,
        kind,
        path: String(args[0]),
        flags: args[1],
        mode: args[2],
        active: true,
        closeAttempts: 0,
        closeCount: 0,
      }
      descriptors.push(descriptor)
      if (kind === 'request') requestDescriptors.push(descriptor)
      else markerDescriptors.push(descriptor)
      activeByFd.set(fd, descriptor)
    }
    return fd
  })
  closeSpy.mockImplementation((fd: number) => closeTracked(fd))

  return {
    descriptors,
    requestDescriptors,
    markerDescriptors,
    openSpy,
    closeSpy,
    actualOpen,
    actualClose,
    activeDescriptorFor,
    isActiveRequest,
    isActiveMarker,
    closeTracked,
    withFixtureIO,
    restore: () => {
      restoreFsSpy(closeSpy)
      restoreFsSpy(openSpy)
    },
  }
}

function changedStats(stats: any, field: string): any {
  const increment = (value: unknown): unknown =>
    typeof value === 'bigint' ? value + 1n : Number(value) + 1
  const property = field === 'mtime'
    ? (typeof stats.mtimeNs === 'bigint' ? 'mtimeNs' : 'mtimeMs')
    : field
  const replacement = increment(stats[property])
  return new Proxy(stats, {
    get(target, key, receiver) {
      if (key === property) return replacement
      return Reflect.get(target, key, receiver)
    },
  })
}

function assertOneClosePerTrackedDescriptor(tracker: {
  descriptors: TrackedFdLifecycle[]
}): void {
  expect(tracker.descriptors.length).toBeGreaterThan(0)
  for (const descriptor of tracker.descriptors) {
    expect(descriptor.closeAttempts).toBe(1)
    expect(descriptor.closeCount).toBe(1)
    expect(descriptor.active).toBe(false)
  }
}

function boundedText(current: string, chunk: unknown): string {
  if (current.length >= 8192) return current
  const text = Buffer.from(chunk as Uint8Array).toString('utf8')
  return current + text.slice(0, 8192 - current.length)
}

function runOwnedNodeCall(
  requestDirectory: string,
  requestId: string,
  expected: Record<string, unknown>,
): Promise<ChildOutcome> {
  const wrapper = [
    "const { createRequire } = require('node:module')",
    'const testRequire = createRequire(process.argv[1])',
    "const service = testRequire('../../../electron/services/database-restore-request-file')",
    'const result = service.claimDatabaseRestoreRequestFile({',
    '  requestDirectory: process.argv[2],',
    '  requestId: process.argv[3],',
    '  expected: JSON.parse(process.argv[4]),',
    '})',
    'process.stdout.write(JSON.stringify(result))',
  ].join('\n')
  const child = spawn(
    process.execPath,
    [
      '-e',
      wrapper,
      testFilePath,
      requestDirectory,
      requestId,
      JSON.stringify(expected),
    ],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], shell: false },
  )
  activeChildren.add(child)

  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let spawnError: string | null = null
    const timer = setTimeout(() => {
      timedOut = true
      if (child.exitCode === null && child.signalCode === null) child.kill()
    }, childTimeoutMs)

    child.stdout?.on('data', (chunk: unknown) => {
      stdout = boundedText(stdout, chunk)
    })
    child.stderr?.on('data', (chunk: unknown) => {
      stderr = boundedText(stderr, chunk)
    })
    child.once('error', (error: Error) => {
      spawnError = error.message
    })
    child.once('close', (code, signal) => {
      clearTimeout(timer)
      activeChildren.delete(child)
      resolve({
        code,
        signal,
        stdout,
        stderr,
        timedOut,
        spawnError,
      })
    })
  })
}

async function terminateOwnedChild(child: ChildProcess): Promise<void> {
  if (!activeChildren.has(child)) return

  let resolveClosed!: () => void
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve
  })
  child.once('close', resolveClosed)

  if (child.exitCode === null && child.signalCode === null) child.kill()
  const timer = setTimeout(() => child.kill(), childTimeoutMs)
  await closed
  clearTimeout(timer)
  activeChildren.delete(child)
}

afterEach(async () => {
  for (const child of [...activeChildren]) await terminateOwnedChild(child)
  for (const spy of [...activeFsSpies]) restoreFsSpy(spy)

  const roots = [...fixtureRoots]
  const cleanupErrors: string[] = []
  for (const root of roots) {
    try {
      assertOwnedDirectory(root)
      fs.rmSync(root, { recursive: true, force: false })
      fixtureRoots.delete(root)
    } catch (error) {
      cleanupErrors.push(error instanceof Error ? error.message : 'fixture cleanup failed')
    }
  }
  if (cleanupErrors.length > 0) {
    throw new Error(cleanupErrors.join('; '))
  }
})

describe('claimDatabaseRestoreRequestFile', () => {
  it('claims an ordinary UTF-8 request through the real public entry and returns only the fixed false-ready result', () => {
    const directory = createOwnedDirectory()
    const requestPath = writeRequest(directory, validRequestId)
    const originalBytes = fs.readFileSync(requestPath)
    const result = claimDatabaseRestoreRequestFile(
      makeInput(directory, validRequestId),
    )

    expect(result).toEqual(success(validRequestId))
    expect(Object.keys(result).sort()).toEqual([
      'ok',
      'requestId',
      'restoreReady',
      'verification',
    ])
    expect(fs.readFileSync(requestPath)).toEqual(originalBytes)
    expect(fs.readFileSync(claimFile(directory, validRequestId))).toEqual(
      Buffer.from('claimed\n', 'ascii'),
    )
  })

  it('keeps a disk claim across repeated calls and a freshly loaded module instance', () => {
    const directory = createOwnedDirectory()
    writeRequest(directory, validRequestId)
    const input = makeInput(directory, validRequestId)
    const originalModuleRecord = requireFromTest.cache[serviceModulePath]

    expect(claimDatabaseRestoreRequestFile(input)).toEqual(success(validRequestId))
    expect(claimDatabaseRestoreRequestFile(input)).toEqual(
      failure('RESTORE_REQUEST_ALREADY_CLAIMED'),
    )

    try {
      delete requireFromTest.cache[serviceModulePath]
      const reloaded = requireFromTest(serviceModulePath) as {
        claimDatabaseRestoreRequestFile: (candidate: unknown) => ClaimResult
      }
      expect(reloaded.claimDatabaseRestoreRequestFile(input)).toEqual(
        failure('RESTORE_REQUEST_ALREADY_CLAIMED'),
      )
    } finally {
      delete requireFromTest.cache[serviceModulePath]
      if (originalModuleRecord) {
        requireFromTest.cache[serviceModulePath] = originalModuleRecord
      }
    }

    expect(fs.readFileSync(claimFile(directory, validRequestId))).toEqual(
      Buffer.from('claimed\n', 'ascii'),
    )
  })

  it('allows exactly one winner from two independent Node processes racing on the same owned request', async () => {
    const directory = createOwnedDirectory()
    writeRequest(directory, validRequestId)
    const expected = makeExpected(validRequestId)
    const outcomes = await Promise.allSettled([
      runOwnedNodeCall(directory, validRequestId, expected),
      runOwnedNodeCall(directory, validRequestId, expected),
    ])

    const fulfilled = outcomes.filter(
      (outcome): outcome is PromiseFulfilledResult<ChildOutcome> =>
        outcome.status === 'fulfilled',
    )
    expect(fulfilled).toHaveLength(2)
    const results = fulfilled.map(({ value }) => {
      expect(value.timedOut).toBe(false)
      expect(value.spawnError).toBeNull()
      expect(value.code).toBe(0)
      const parsed = JSON.parse(value.stdout) as ClaimResult
      expect(JSON.stringify(parsed)).not.toContain(directory)
      return parsed
    })

    expect(results.filter((result) => result.ok)).toHaveLength(1)
    expect(
      results.filter(
        (result) =>
          result.ok === false &&
          result.code === 'RESTORE_REQUEST_ALREADY_CLAIMED',
      ),
    ).toHaveLength(1)
    expect(fs.readFileSync(claimFile(directory, validRequestId))).toEqual(
      Buffer.from('claimed\n', 'ascii'),
    )
    expect(activeChildren.size).toBe(0)
  })

  it('rejects malformed input shapes before any filesystem operation', () => {
    const directory = createOwnedDirectory()
    const valid = makeInput(directory, validRequestId)
    const withSymbol = { ...valid, [Symbol('unexpected')]: true }
    const nonEnumerable = { ...valid }
    Object.defineProperty(nonEnumerable, 'expected', {
      configurable: true,
      enumerable: false,
      value: valid.expected,
    })
    const wrongPrototype = Object.assign(Object.create({ inherited: true }), valid)
    class InputClass {
      requestDirectory = directory
      requestId = validRequestId
      expected = makeExpected(validRequestId)
    }
    const invalidInputs: unknown[] = [
      { requestDirectory: directory, requestId: validRequestId },
      { ...valid, extra: true },
      withSymbol,
      nonEnumerable,
      wrongPrototype,
      new InputClass(),
      [valid],
      null,
      undefined,
      false,
      1,
      'input',
    ]

    withFsSpies(
      [
        'lstatSync',
        'realpathSync',
        'openSync',
        'fstatSync',
        'readSync',
        'closeSync',
        'writeSync',
        'fsyncSync',
      ],
      (spies) => {
        for (const input of invalidInputs) {
          expect(claimDatabaseRestoreRequestFile(input)).toEqual(
            failure('INVALID_RESTORE_REQUEST_FILE_ARGUMENT'),
          )
        }
        for (const spy of Object.values(spies)) {
          expect(spy).not.toHaveBeenCalled()
        }
      },
    )
  })

  it('rejects accessors, coercion objects, iterators, throwing reflection, and revoked proxies without leaking details', () => {
    const directory = createOwnedDirectory()
    let getterCalls = 0
    let coercionCalls = 0
    let iteratorCalls = 0
    let reflectionCalls = 0
    const accessorInput: Record<string, unknown> = {
      requestDirectory: directory,
      requestId: validRequestId,
    }
    Object.defineProperty(accessorInput, 'expected', {
      configurable: true,
      enumerable: true,
      get() {
        getterCalls += 1
        throw new Error('PRIVATE_ACCESSOR_DETAIL')
      },
    })
    const coercionObject = {
      [Symbol.toPrimitive]() {
        coercionCalls += 1
        throw new Error('PRIVATE_COERCION_DETAIL')
      },
      toString() {
        coercionCalls += 1
        throw new Error('PRIVATE_COERCION_DETAIL')
      },
      valueOf() {
        coercionCalls += 1
        throw new Error('PRIVATE_COERCION_DETAIL')
      },
    }
    const iteratorObject = {
      [Symbol.iterator]() {
        iteratorCalls += 1
        throw new Error('PRIVATE_ITERATOR_DETAIL')
      },
    }
    const reflectedProxy = new Proxy(
      {},
      {
        getPrototypeOf() {
          reflectionCalls += 1
          throw new Error('PRIVATE_REFLECTION_DETAIL')
        },
        ownKeys() {
          reflectionCalls += 1
          throw new Error('PRIVATE_REFLECTION_DETAIL')
        },
        getOwnPropertyDescriptor() {
          reflectionCalls += 1
          throw new Error('PRIVATE_REFLECTION_DETAIL')
        },
      },
    )
    const revoked = Proxy.revocable({}, {})
    revoked.revoke()
    const invalidInputs: Array<{ input: unknown; expectedCode: string }> = [
      {
        input: accessorInput,
        expectedCode: 'INVALID_RESTORE_REQUEST_FILE_ARGUMENT',
      },
      {
        input: makeInput(coercionObject as unknown as string, validRequestId),
        expectedCode: 'RESTORE_REQUEST_DIRECTORY_INVALID',
      },
      {
        input: makeInput(directory, iteratorObject as unknown as string),
        expectedCode: 'INVALID_RESTORE_REQUEST_FILE_ARGUMENT',
      },
      {
        input: reflectedProxy,
        expectedCode: 'INVALID_RESTORE_REQUEST_FILE_ARGUMENT',
      },
      {
        input: revoked.proxy,
        expectedCode: 'INVALID_RESTORE_REQUEST_FILE_ARGUMENT',
      },
    ]

    withFsSpies(
      ['lstatSync', 'realpathSync', 'openSync', 'fstatSync', 'readSync'],
      (spies) => {
        const results = invalidInputs.map(({ input }) =>
          claimDatabaseRestoreRequestFile(input),
        )
        for (let index = 0; index < results.length; index += 1) {
          expect(results[index]).toEqual(
            failure(invalidInputs[index].expectedCode),
          )
        }
        expect(getterCalls).toBe(0)
        expect(coercionCalls).toBe(0)
        expect(iteratorCalls).toBe(0)
        expect(reflectionCalls).toBeGreaterThan(0)
        expect(JSON.stringify(results)).not.toContain('PRIVATE_')
        for (const spy of Object.values(spies)) {
          expect(spy).not.toHaveBeenCalled()
        }
      },
    )
  })

  it('uses the real launch parser for canonical UUIDv4 identifiers and rejects invalid identifiers before request-file lookup', () => {
    const directory = createOwnedDirectory()
    const secondCanonicalId = 'abcdef01-2345-4abc-8def-0123456789ab'
    writeRequest(directory, validRequestId)
    writeRequest(directory, secondCanonicalId)
    const observedFileLookups: string[] = []
    const originalLstat = fs.lstatSync.bind(fs)

    withFsSpies(['lstatSync'], (spies) => {
      spies.lstatSync.mockImplementation((file: unknown, ...args: unknown[]) => {
        const rendered = String(file)
        if (rendered.toLowerCase().endsWith('.request.json')) {
          observedFileLookups.push(rendered)
        }
        return originalLstat(file, ...args)
      })

      const firstLookupCount = observedFileLookups.length
      expect(
        claimDatabaseRestoreRequestFile(makeInput(directory, validRequestId)),
      ).toEqual(success(validRequestId))
      expect(observedFileLookups.length).toBeGreaterThan(firstLookupCount)
      const secondLookupCount = observedFileLookups.length
      expect(
        claimDatabaseRestoreRequestFile(makeInput(directory, secondCanonicalId)),
      ).toEqual(success(secondCanonicalId))
      expect(observedFileLookups.length).toBeGreaterThan(secondLookupCount)

      const invalidIds = [
        validRequestId.toUpperCase(),
        '123e4567-e89b-12d3-a456-426614174000',
        '123e4567-e89b-42d3-c456-426614174000',
        '../' + validRequestId,
        'folder/' + validRequestId,
        validRequestId + '.request.json',
      ]
      for (const invalidId of invalidIds) {
        const lookupCountBeforeInvalidId = observedFileLookups.length
        expect(claimDatabaseRestoreRequestFile(makeInput(directory, invalidId))).toEqual(
          failure('INVALID_RESTORE_REQUEST_FILE_ARGUMENT'),
        )
        expect(observedFileLookups.length).toBe(lookupCountBeforeInvalidId)
      }
    })
  })

  it('rejects relative, root, UNC, device, slash, dot-segment, trailing-separator, empty, long, and NUL request directories', () => {
    const invalidDirectories = [
      'relative\\restore',
      'C:\\',
      '\\\\server\\share\\restore',
      '\\\\?\\C:\\restore',
      'C:/restore',
      'C:\\restore\\..',
      'C:\\restore\\',
      '',
      'C:\\' + 'a'.repeat(4094),
      'C:\\restore\\bad\u0000name',
    ]

    for (const requestDirectory of invalidDirectories) {
      expect(
        claimDatabaseRestoreRequestFile(
          makeInput(requestDirectory, validRequestId),
        ),
      ).toEqual(failure('RESTORE_REQUEST_DIRECTORY_INVALID'))
    }
  })

  it('rejects missing and non-directory roots before observing expected metadata', () => {
    const directory = createOwnedDirectory()
    const fileRoot = path.join(directory, 'not-a-directory')
    fs.writeFileSync(fileRoot, 'owned fixture')
    let expectedReads = 0
    const expected = new Proxy(makeExpected(validRequestId), {
      get(target, property, receiver) {
        expectedReads += 1
        return Reflect.get(target, property, receiver)
      },
      ownKeys() {
        expectedReads += 1
        throw new Error('EXPECTED_MUST_NOT_BE_READ')
      },
      getOwnPropertyDescriptor(target, property) {
        expectedReads += 1
        return Reflect.getOwnPropertyDescriptor(target, property)
      },
    })

    expect(
      claimDatabaseRestoreRequestFile(
        makeInput(path.join(directory, 'missing-root'), validRequestId, expected),
      ),
    ).toEqual(failure('RESTORE_REQUEST_DIRECTORY_INVALID'))
    expect(
      claimDatabaseRestoreRequestFile(
        makeInput(fileRoot, validRequestId, expected),
      ),
    ).toEqual(failure('RESTORE_REQUEST_DIRECTORY_INVALID'))
    expect(expectedReads).toBe(0)
  })

  it('rejects a request-directory junction and a junction in its ancestor chain', () => {
    const directory = createOwnedDirectory()
    const rootTarget = path.join(directory, 'root-target')
    const linkedRoot = path.join(directory, 'root-junction')
    fs.mkdirSync(rootTarget)
    fs.symlinkSync(rootTarget, linkedRoot, 'junction')

    expect(
      claimDatabaseRestoreRequestFile(
        makeInput(linkedRoot, validRequestId),
      ),
    ).toEqual(failure('RESTORE_REQUEST_DIRECTORY_INVALID'))

    const ancestorTarget = path.join(directory, 'ancestor-target')
    const ancestorJunction = path.join(directory, 'ancestor-junction')
    const requestSubdirectory = path.join(ancestorTarget, 'nested')
    fs.mkdirSync(requestSubdirectory, { recursive: true })
    fs.symlinkSync(ancestorTarget, ancestorJunction, 'junction')
    const linkedAncestorRoot = path.join(ancestorJunction, 'nested')
    writeRequest(linkedAncestorRoot, secondRequestId)

    expect(
      claimDatabaseRestoreRequestFile(
        makeInput(linkedAncestorRoot, secondRequestId),
      ),
    ).toEqual(failure('RESTORE_REQUEST_DIRECTORY_INVALID'))
    expect(fs.existsSync(requestFile(linkedAncestorRoot, secondRequestId))).toBe(true)
    expect(fs.existsSync(claimFile(linkedAncestorRoot, secondRequestId))).toBe(false)
  })

  it('rejects missing, directory and hard-linked request files without changing their targets', () => {
    const directory = createOwnedDirectory()
    const missingId = validRequestId
    const directoryId = secondRequestId
    const hardlinkId = nextRequestId(2)
    const directoryRequestPath = requestFile(directory, directoryId)
    fs.mkdirSync(directoryRequestPath)

    const hardlinkSource = path.join(directory, 'hardlink-source.json')
    const hardlinkPath = requestFile(directory, hardlinkId)
    const hardlinkBytes = Buffer.from(makeRequestText(hardlinkId), 'utf8')
    fs.writeFileSync(hardlinkSource, hardlinkBytes)
    fs.linkSync(hardlinkSource, hardlinkPath)


    expect(
      claimDatabaseRestoreRequestFile(makeInput(directory, missingId)),
    ).toEqual(failure('RESTORE_REQUEST_FILE_UNAVAILABLE'))
    expect(
      claimDatabaseRestoreRequestFile(makeInput(directory, directoryId)),
    ).toEqual(failure('RESTORE_REQUEST_FILE_INVALID'))
    expect(
      claimDatabaseRestoreRequestFile(makeInput(directory, hardlinkId)),
    ).toEqual(failure('RESTORE_REQUEST_FILE_INVALID'))

    expect(fs.readFileSync(hardlinkSource)).toEqual(hardlinkBytes)
    expect(fs.existsSync(hardlinkPath)).toBe(true)
    for (const requestId of [missingId, directoryId, hardlinkId]) {
      expect(fs.existsSync(claimFile(directory, requestId))).toBe(false)
    }
  })

  it('rejects a file symlink without changing its target when the OS permits creating one', context => {
    const directory = createOwnedDirectory()
    const requestId = nextRequestId(3)
    const target = path.join(directory, 'symlink-target.json')
    const linked = requestFile(directory, requestId)
    const bytes = Buffer.from(makeRequestText(requestId), 'utf8')
    fs.writeFileSync(target, bytes)
    try {
      fs.symlinkSync(target, linked, 'file')
    } catch (error) {
      if (process.platform === 'win32' && (error as NodeJS.ErrnoException).code === 'EPERM') {
        context.skip()
        return
      }
      throw error
    }
    expect(claimDatabaseRestoreRequestFile(makeInput(directory, requestId))).toEqual(failure('RESTORE_REQUEST_FILE_INVALID'))
    expect(fs.readFileSync(target)).toEqual(bytes)
    expect(fs.lstatSync(linked).isSymbolicLink()).toBe(true)
    expect(fs.existsSync(claimFile(directory, requestId))).toBe(false)
  })

  it('rejects empty and oversized files but accepts exactly 65536 valid ASCII bytes', () => {
    const directory = createOwnedDirectory()
    const emptyId = validRequestId
    const oversizedId = secondRequestId
    const maximumId = nextRequestId(4)
    writeRequest(directory, emptyId, Buffer.alloc(0))
    writeRequest(directory, oversizedId, Buffer.alloc(65537, 0x20))

    const baseText = makeRequestText(maximumId)
    const maximumText = baseText + ' '.repeat(65536 - Buffer.byteLength(baseText, 'utf8'))
    expect(Buffer.byteLength(maximumText, 'utf8')).toBe(65536)
    writeRequest(directory, maximumId, maximumText)

    expect(
      claimDatabaseRestoreRequestFile(makeInput(directory, emptyId)),
    ).toEqual(failure('RESTORE_REQUEST_FILE_INVALID'))
    expect(
      claimDatabaseRestoreRequestFile(makeInput(directory, oversizedId)),
    ).toEqual(failure('RESTORE_REQUEST_FILE_INVALID'))
    expect(
      claimDatabaseRestoreRequestFile(makeInput(directory, maximumId)),
    ).toEqual(success(maximumId))
    expect(fs.readFileSync(claimFile(directory, maximumId))).toEqual(
      Buffer.from('claimed\n', 'ascii'),
    )
    expect(fs.existsSync(claimFile(directory, emptyId))).toBe(false)
    expect(fs.existsSync(claimFile(directory, oversizedId))).toBe(false)
  })

  it('rejects invalid, overlong, and truncated UTF-8 before touching expected metadata', () => {
    const directory = createOwnedDirectory()
    const malformedBytes = [
      Buffer.from([0xc0, 0xaf]),
      Buffer.from([0xed, 0xa0, 0x80]),
      Buffer.from([0xe2, 0x82]),
    ]
    let expectedTraps = 0

    malformedBytes.forEach((bytes, index) => {
      const requestId = nextRequestId(10 + index)
      writeRequest(directory, requestId, bytes)
      const expected = new Proxy(makeExpected(requestId), {
        get(target, property, receiver) {
          expectedTraps += 1
          return Reflect.get(target, property, receiver)
        },
        ownKeys() {
          expectedTraps += 1
          throw new Error('EXPECTED_ENCODING_TRAP')
        },
        getOwnPropertyDescriptor(target, property) {
          expectedTraps += 1
          return Reflect.getOwnPropertyDescriptor(target, property)
        },
      })

      expect(
        claimDatabaseRestoreRequestFile(
          makeInput(directory, requestId, expected),
        ),
      ).toEqual(failure('INVALID_RESTORE_REQUEST_ENCODING'))
      expect(fs.existsSync(claimFile(directory, requestId))).toBe(false)
    })
    expect(expectedTraps).toBe(0)
  })

  it('preserves BOM for the real codec and rejects malformed JSON and duplicate fields while accepting Unicode', () => {
    const directory = createOwnedDirectory()
    const bomId = validRequestId
    const unicodeId = secondRequestId
    const malformedId = nextRequestId(20)
    const duplicateId = nextRequestId(21)
    const bomText = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(makeRequestText(bomId), 'utf8'),
    ])
    const unicodeTarget = 'C:\\restore-fixture\\收藏\\target.sqlite'
    const unicodeStage = 'D:\\restore-fixture\\恢复 staging'
    const unicodeText = makeRequestText(unicodeId, {
      targetDatabasePath: unicodeTarget,
      stagingDirectoryPath: unicodeStage,
    })
    const malformedText = '{"formatVersion":1'
    const duplicateText = makeRequestText(duplicateId).replace(
      '"requestId":"' + duplicateId + '"',
      '"requestId":"' + duplicateId + '","requestId":"' + duplicateId + '"',
    )

    writeRequest(directory, bomId, bomText)
    writeRequest(directory, unicodeId, unicodeText)
    writeRequest(directory, malformedId, malformedText)
    writeRequest(directory, duplicateId, duplicateText)

    expect(
      claimDatabaseRestoreRequestFile(makeInput(directory, bomId)),
    ).toEqual(failure('INVALID_RESTORE_REQUEST_JSON'))
    expect(
      claimDatabaseRestoreRequestFile(
        makeInput(
          directory,
          unicodeId,
          makeExpected(unicodeId, {
            targetDatabasePath: unicodeTarget,
            stagingDirectoryPath: unicodeStage,
          }),
        ),
      ),
    ).toEqual(success(unicodeId))
    expect(
      claimDatabaseRestoreRequestFile(makeInput(directory, malformedId)),
    ).toEqual(failure('INVALID_RESTORE_REQUEST_JSON'))
    expect(
      claimDatabaseRestoreRequestFile(makeInput(directory, duplicateId)),
    ).toEqual(failure('INVALID_RESTORE_REQUEST_JSON'))

    expect(fs.existsSync(claimFile(directory, bomId))).toBe(false)
    expect(fs.existsSync(claimFile(directory, malformedId))).toBe(false)
    expect(fs.existsSync(claimFile(directory, duplicateId))).toBe(false)
  })

  it('loops over real short reads and closes the exact request descriptor', () => {
    const directory = createOwnedDirectory()
    const requestPath = writeRequest(directory, validRequestId)
    const markerPath = claimFile(directory, validRequestId)
    const tracker = installFdTracker(requestPath, markerPath)
    const actualRead = fs.readSync.bind(fs)
    const readSpy = installFsSpy('readSync')
    let shortReadCalls = 0

    readSpy.mockImplementation(
      (fd: number, buffer: any, offset: number, length: number, position: number | null) => {
        if (!tracker.isActiveRequest(fd)) {
          return actualRead(fd, buffer, offset, length, position)
        }
        const count = actualRead(
          fd,
          buffer,
          offset,
          Math.min(length, 7),
          position,
        )
        if (count > 0) shortReadCalls += 1
        return count
      },
    )

    try {
      expect(
        claimDatabaseRestoreRequestFile(makeInput(directory, validRequestId)),
      ).toEqual(success(validRequestId))
      expect(shortReadCalls).toBeGreaterThan(1)
      expect(tracker.requestDescriptors).toHaveLength(1)
      expect(tracker.markerDescriptors).toHaveLength(1)
      expect(tracker.requestDescriptors[0]!.fd).toBe(
        tracker.markerDescriptors[0]!.fd,
      )
      assertOneClosePerTrackedDescriptor(tracker)
    } finally {
      restoreFsSpy(readSpy)
      tracker.restore()
    }
  })

  it('fails closed on premature EOF and an unexpected extra byte with exact descriptor closure', () => {
    const runReadMutation = (mode: 'premature-eof' | 'extra-byte', requestId: string) => {
      const directory = createOwnedDirectory()
      const requestPath = writeRequest(directory, requestId)
      const markerPath = claimFile(directory, requestId)
      const fileLength = fs.statSync(requestPath).size
      const tracker = installFdTracker(requestPath, markerPath)
      const actualRead = fs.readSync.bind(fs)
      const readSpy = installFsSpy('readSync')
      let bytesRead = 0
      const halfway = Math.max(1, Math.ceil(fileLength / 2))

      readSpy.mockImplementation(
        (
          fd: number,
          buffer: any,
          offset: number,
          length: number,
          position: number | null,
        ) => {
          if (!tracker.isActiveRequest(fd)) {
            return actualRead(fd, buffer, offset, length, position)
          }
          if (mode === 'premature-eof' && bytesRead >= halfway) return 0
          if (
            mode === 'extra-byte' &&
            bytesRead >= fileLength &&
            length === 1
          ) {
            buffer[offset] = 0x58
            bytesRead += 1
            return 1
          }

          const maximum =
            mode === 'premature-eof'
              ? Math.max(0, halfway - bytesRead)
              : length
          if (maximum === 0) return 0
          const count = actualRead(
            fd,
            buffer,
            offset,
            Math.min(length, maximum),
            position,
          )
          if (count > 0) bytesRead += count
          return count
        },
      )

      try {
        expect(
          claimDatabaseRestoreRequestFile(makeInput(directory, requestId)),
        ).toEqual(failure('RESTORE_REQUEST_FILE_CHANGED'))
        expect(fs.existsSync(markerPath)).toBe(false)
        expect(tracker.requestDescriptors).toHaveLength(1)
        assertOneClosePerTrackedDescriptor(tracker)
      } finally {
        restoreFsSpy(readSpy)
        tracker.restore()
      }
    }

    runReadMutation('premature-eof', validRequestId)
    runReadMutation('extra-byte', secondRequestId)
  })

  it('returns fixed read and close failures, drains the exact request descriptor, and creates no marker', () => {
    const readDirectory = createOwnedDirectory()
    const readPath = writeRequest(readDirectory, validRequestId)
    const readMarker = claimFile(readDirectory, validRequestId)
    const readTracker = installFdTracker(readPath, readMarker)
    const readSpy = installFsSpy('readSync')
    readSpy.mockImplementation((fd: number) => {
      if (readTracker.isActiveRequest(fd)) {
        throw new Error('PRIVATE_READ_FAILURE_DETAIL')
      }
      throw new Error('Unexpected non-request read in the owned fixture.')
    })

    try {
      const result = claimDatabaseRestoreRequestFile(
        makeInput(readDirectory, validRequestId),
      )
      expect(result).toEqual(failure('RESTORE_REQUEST_FILE_READ_FAILED'))
      expect(JSON.stringify(result)).not.toContain('PRIVATE_READ_FAILURE_DETAIL')
      expect(fs.existsSync(readMarker)).toBe(false)
      expect(readTracker.requestDescriptors).toHaveLength(1)
      assertOneClosePerTrackedDescriptor(readTracker)
    } finally {
      restoreFsSpy(readSpy)
      readTracker.restore()
    }

    const closeDirectory = createOwnedDirectory()
    const closePath = writeRequest(closeDirectory, secondRequestId)
    const closeMarker = claimFile(closeDirectory, secondRequestId)
    const closeTracker = installFdTracker(closePath, closeMarker)
    closeTracker.closeSpy.mockImplementation((fd: number) => {
      if (closeTracker.isActiveRequest(fd)) {
        closeTracker.closeTracked(fd)
        throw new Error('PRIVATE_CLOSE_FAILURE_DETAIL')
      }
      closeTracker.closeTracked(fd)
    })

    try {
      const result = claimDatabaseRestoreRequestFile(
        makeInput(closeDirectory, secondRequestId),
      )
      expect(result).toEqual(failure('RESTORE_REQUEST_FILE_CLOSE_FAILED'))
      expect(JSON.stringify(result)).not.toContain('PRIVATE_CLOSE_FAILURE_DETAIL')
      expect(fs.existsSync(closeMarker)).toBe(false)
      expect(closeTracker.requestDescriptors).toHaveLength(1)
      assertOneClosePerTrackedDescriptor(closeTracker)
    } finally {
      closeTracker.restore()
    }
  })

  it('detects request growth, mtime change, and replacement without deleting the replacement', () => {
    const runStatMutation = (field: string, requestId: string) => {
      const directory = createOwnedDirectory()
      const requestPath = writeRequest(directory, requestId)
      const originalBytes = fs.readFileSync(requestPath)
      const originalLstat = fs.lstatSync.bind(fs)
      const lstatSpy = installFsSpy('lstatSync')
      let requestObservations = 0

      lstatSpy.mockImplementation((file: unknown, ...args: unknown[]) => {
        const stats = originalLstat(file, ...args)
        if (!samePath(file, requestPath)) return stats
        requestObservations += 1
        return requestObservations >= 2 ? changedStats(stats, field) : stats
      })

      try {
        expect(
          claimDatabaseRestoreRequestFile(makeInput(directory, requestId)),
        ).toEqual(failure('RESTORE_REQUEST_FILE_CHANGED'))
        expect(fs.readFileSync(requestPath)).toEqual(originalBytes)
        expect(fs.existsSync(claimFile(directory, requestId))).toBe(false)
      } finally {
        restoreFsSpy(lstatSpy)
      }
    }

    runStatMutation('size', validRequestId)
    runStatMutation('mtime', secondRequestId)

    const directory = createOwnedDirectory()
    const requestPath = writeRequest(directory, nextRequestId(30))
    const requestId = nextRequestId(30)
    const originalBytes = fs.readFileSync(requestPath)
    const replacementPath = path.join(directory, 'replacement-owned.json')
    const displacedPath = path.join(directory, 'displaced-original.json')
    const replacementBytes = Buffer.from(
      makeRequestText(requestId, { scope: 'replacement-owned-fixture' }),
      'utf8',
    )
    fs.writeFileSync(replacementPath, replacementBytes)

    const tracker = installFdTracker(
      requestPath,
      claimFile(directory, requestId),
    )
    const defaultOpen = tracker.openSpy.getMockImplementation()
    let replaced = false
    tracker.openSpy.mockImplementation((...args: any[]) => {
      const fd = defaultOpen(...args)
      if (!replaced && samePath(args[0], requestPath)) {
        fs.renameSync(requestPath, displacedPath)
        fs.renameSync(replacementPath, requestPath)
        replaced = true
      }
      return fd
    })

    try {
      expect(
        claimDatabaseRestoreRequestFile(makeInput(directory, requestId)),
      ).toEqual(failure('RESTORE_REQUEST_FILE_CHANGED'))
      expect(replaced).toBe(true)
      const replacementReads = tracker.withFixtureIO(() => ({
        current: fs.readFileSync(requestPath),
        displaced: fs.readFileSync(displacedPath),
      }))
      expect(replacementReads.current).toEqual(replacementBytes)
      expect(replacementReads.displaced).toEqual(originalBytes)
      expect(fs.existsSync(claimFile(directory, requestId))).toBe(false)
      assertOneClosePerTrackedDescriptor(tracker)
    } finally {
      tracker.restore()
    }
  })

  it('ignores adjacent-file directory mtime changes but rejects a changed directory identity', () => {
    const directory = createOwnedDirectory()
    const requestPath = writeRequest(directory, validRequestId)
    const markerPath = claimFile(directory, validRequestId)
    const tracker = installFdTracker(requestPath, markerPath)
    const defaultOpen = tracker.openSpy.getMockImplementation()
    let adjacentCreated = false
    tracker.openSpy.mockImplementation((...args: any[]) => {
      const fd = defaultOpen(...args)
      if (!adjacentCreated && samePath(args[0], requestPath)) {
        fs.writeFileSync(path.join(directory, 'adjacent-owned.txt'), 'owned')
        adjacentCreated = true
      }
      return fd
    })

    try {
      expect(
        claimDatabaseRestoreRequestFile(makeInput(directory, validRequestId)),
      ).toEqual(success(validRequestId))
      expect(adjacentCreated).toBe(true)
      assertOneClosePerTrackedDescriptor(tracker)
    } finally {
      tracker.restore()
    }

    const changedDirectory = createOwnedDirectory()
    const changedRequestPath = writeRequest(changedDirectory, secondRequestId)
    const originalLstat = fs.lstatSync.bind(fs)
    const lstatSpy = installFsSpy('lstatSync')
    let rootObservations = 0
    lstatSpy.mockImplementation((file: unknown, ...args: unknown[]) => {
      const stats = originalLstat(file, ...args)
      if (!samePath(file, changedDirectory)) return stats
      rootObservations += 1
      return rootObservations >= 2 ? changedStats(stats, 'ino') : stats
    })

    try {
      expect(
        claimDatabaseRestoreRequestFile(
          makeInput(changedDirectory, secondRequestId),
        ),
      ).toEqual(failure('RESTORE_REQUEST_DIRECTORY_CHANGED'))
      expect(fs.existsSync(changedRequestPath)).toBe(true)
      expect(fs.existsSync(claimFile(changedDirectory, secondRequestId))).toBe(false)
    } finally {
      restoreFsSpy(lstatSpy)
    }
  })

  it('preserves codec and metadata rejection codes and never claims invalid requests', () => {
    const directory = createOwnedDirectory()
    const cases: Array<{
      requestId: string
      text?: string
      expected?: Record<string, unknown>
      code: string
    }> = [
      {
        requestId: nextRequestId(40),
        expected: makeExpected(nextRequestId(40), { nowMs: expiresAtMs }),
        code: 'RESTORE_REQUEST_EXPIRED',
      },
      {
        requestId: nextRequestId(41),
        expected: makeExpected(nextRequestId(41), { nowMs: createdAtMs - 1 }),
        code: 'RESTORE_REQUEST_NOT_YET_VALID',
      },
      {
        requestId: nextRequestId(42),
        expected: makeExpected(nextRequestId(42), {
          targetDatabasePath: 'C:\\restore-fixture\\other\\database.sqlite',
        }),
        code: 'RESTORE_REQUEST_MISMATCH',
      },
      {
        requestId: nextRequestId(43),
        expected: makeExpected(nextRequestId(43), { schemaVersion: 8 }),
        code: 'RESTORE_REQUEST_MISMATCH',
      },
      {
        requestId: nextRequestId(47),
        expected: makeExpected(nextRequestId(47), {
          stagingDirectoryPath: 'D:\\restore-fixture\\other-stage',
        }),
        code: 'RESTORE_REQUEST_MISMATCH',
      },
      {
        requestId: nextRequestId(44),
        expected: makeExpected(nextRequestId(44), { nowMs: -1 }),
        code: 'INVALID_RESTORE_REQUEST_METADATA',
      },
      {
        requestId: nextRequestId(45),
        text: makeRequestText(nextRequestId(45), { scope: 'wrong-scope' }),
        code: 'INVALID_RESTORE_REQUEST_METADATA',
      },
      {
        requestId: nextRequestId(46),
        text: '{"formatVersion":',
        code: 'INVALID_RESTORE_REQUEST_JSON',
      },
    ]

    for (const testCase of cases) {
      writeRequest(
        directory,
        testCase.requestId,
        testCase.text ?? makeRequestText(testCase.requestId),
      )
      expect(
        claimDatabaseRestoreRequestFile(
          makeInput(
            directory,
            testCase.requestId,
            testCase.expected ?? makeExpected(testCase.requestId),
          ),
        ),
      ).toEqual(failure(testCase.code))
      expect(fs.existsSync(claimFile(directory, testCase.requestId))).toBe(false)
    }
  })

  it('rejects a valid body when its request identifier does not match the filename identifier', () => {
    const directory = createOwnedDirectory()
    const bodyId = secondRequestId
    writeRequest(directory, validRequestId, makeRequestText(bodyId))

    expect(
      claimDatabaseRestoreRequestFile(
        makeInput(directory, validRequestId, makeExpected(bodyId)),
      ),
    ).toEqual(failure('RESTORE_REQUEST_MISMATCH'))
    expect(fs.existsSync(claimFile(directory, validRequestId))).toBe(false)
    expect(fs.existsSync(claimFile(directory, bodyId))).toBe(false)
  })

  it('treats ordinary, directory and malformed markers as claimed and preserves them', () => {
    const directory = createOwnedDirectory()
    const ordinaryId = validRequestId
    const directoryId = secondRequestId
    const malformedId = nextRequestId(50)
    const ordinaryMarker = claimFile(directory, ordinaryId)
    const directoryMarker = claimFile(directory, directoryId)
    const malformedMarker = claimFile(directory, malformedId)

    for (const requestId of [ordinaryId, directoryId, malformedId]) {
      writeRequest(directory, requestId)
    }
    const ordinaryMarkerBytes = Buffer.from('claimed\n', 'ascii')
    fs.writeFileSync(ordinaryMarker, ordinaryMarkerBytes)
    fs.mkdirSync(directoryMarker)
    const malformedBytes = Buffer.from('partial-marker-owned', 'ascii')
    fs.writeFileSync(malformedMarker, malformedBytes)

    for (const requestId of [ordinaryId, directoryId, malformedId]) {
      expect(
        claimDatabaseRestoreRequestFile(makeInput(directory, requestId)),
      ).toEqual(failure('RESTORE_REQUEST_ALREADY_CLAIMED'))
    }

    expect(fs.readFileSync(ordinaryMarker)).toEqual(ordinaryMarkerBytes)
    expect(fs.statSync(directoryMarker).isDirectory()).toBe(true)
    expect(fs.readFileSync(malformedMarker)).toEqual(malformedBytes)
  })

  it('preserves an existing symlink marker when the OS permits creating one', context => {
    const directory = createOwnedDirectory()
    const requestId = nextRequestId(51)
    writeRequest(directory, requestId)
    const target = path.join(directory, 'marker-link-target')
    const linked = claimFile(directory, requestId)
    const bytes = Buffer.from('owned-marker-target', 'ascii')
    fs.writeFileSync(target, bytes)
    try {
      fs.symlinkSync(target, linked, 'file')
    } catch (error) {
      if (process.platform === 'win32' && (error as NodeJS.ErrnoException).code === 'EPERM') {
        context.skip()
        return
      }
      throw error
    }
    expect(claimDatabaseRestoreRequestFile(makeInput(directory, requestId))).toEqual(failure('RESTORE_REQUEST_ALREADY_CLAIMED'))
    expect(fs.readFileSync(target)).toEqual(bytes)
    expect(fs.lstatSync(linked).isSymbolicLink()).toBe(true)
  })

  it('loops over marker short writes and leaves zero, thrown, or fsync-failed claims terminal', () => {
    const shortDirectory = createOwnedDirectory()
    writeRequest(shortDirectory, validRequestId)
    const shortTracker = installFdTracker(
      requestFile(shortDirectory, validRequestId),
      claimFile(shortDirectory, validRequestId),
    )
    const actualWrite = fs.writeSync.bind(fs)
    const writeSpy = installFsSpy('writeSync')
    let shortWrites = 0

    writeSpy.mockImplementation((fd: number, ...args: any[]) => {
      if (!shortTracker.isActiveMarker(fd)) return actualWrite(fd, ...args)
      shortWrites += 1
      if (Buffer.isBuffer(args[0]) || ArrayBuffer.isView(args[0])) {
        const buffer = args[0]
        const offset = Number(args[1] || 0)
        const length = Number(args[2])
        const position = args[3] ?? null
        return actualWrite(fd, buffer, offset, Math.min(length, 2), position)
      }
      const text = String(args[0])
      const position = args[1] ?? null
      const encoding = args[2] ?? 'utf8'
      return actualWrite(
        fd,
        Buffer.from(text, encoding).subarray(0, 2),
        0,
        Math.min(2, Buffer.byteLength(text, encoding)),
        position,
      )
    })

    try {
      expect(
        claimDatabaseRestoreRequestFile(
          makeInput(shortDirectory, validRequestId),
        ),
      ).toEqual(success(validRequestId))
      expect(shortWrites).toBeGreaterThan(1)
      expect(
        shortTracker.withFixtureIO(() =>
          fs.readFileSync(claimFile(shortDirectory, validRequestId)),
        ),
      ).toEqual(Buffer.from('claimed\n', 'ascii'))
      assertOneClosePerTrackedDescriptor(shortTracker)
    } finally {
      restoreFsSpy(writeSpy)
      shortTracker.restore()
    }

    const runTerminalFailure = (
      mode: 'zero' | 'throw' | 'fsync',
      requestId: string,
    ) => {
      const directory = createOwnedDirectory()
      writeRequest(directory, requestId)
      const markerPath = claimFile(directory, requestId)
      const tracker = installFdTracker(requestFile(directory, requestId), markerPath)
      const actualWriteSync = fs.writeSync.bind(fs)
      const actualFsync = fs.fsyncSync.bind(fs)
      const injectedWrite = mode === 'zero' || mode === 'throw'
        ? installFsSpy('writeSync')
        : null
      const injectedFsync = mode === 'fsync'
        ? installFsSpy('fsyncSync')
        : null

      if (injectedWrite) {
        injectedWrite.mockImplementation((fd: number, ...args: any[]) => {
          if (!tracker.isActiveMarker(fd)) return actualWriteSync(fd, ...args)
          if (mode === 'zero') return 0
          throw new Error('PRIVATE_MARKER_WRITE_DETAIL')
        })
      }
      if (injectedFsync) {
        injectedFsync.mockImplementation((fd: number, ...args: any[]) => {
          if (!tracker.isActiveMarker(fd)) return actualFsync(fd, ...args)
          throw new Error('PRIVATE_MARKER_FSYNC_DETAIL')
        })
      }

      let result: ClaimResult
      try {
        result = claimDatabaseRestoreRequestFile(makeInput(directory, requestId))
        expect(result).toEqual(failure('RESTORE_REQUEST_CLAIM_FAILED'))
        expect(JSON.stringify(result)).not.toContain('PRIVATE_MARKER_')
        expect(fs.existsSync(markerPath)).toBe(true)
        expect(claimDatabaseRestoreRequestFile(makeInput(directory, requestId))).toEqual(
          failure('RESTORE_REQUEST_ALREADY_CLAIMED'),
        )
        expect(fs.existsSync(markerPath)).toBe(true)
        assertOneClosePerTrackedDescriptor(tracker)
      } finally {
        if (injectedFsync) restoreFsSpy(injectedFsync)
        if (injectedWrite) restoreFsSpy(injectedWrite)
        tracker.restore()
      }
    }

    runTerminalFailure('zero', secondRequestId)
    runTerminalFailure('throw', nextRequestId(60))
    runTerminalFailure('fsync', nextRequestId(61))
  })

  it('fails closed after marker close or post-claim identity changes and closes each owned descriptor once', () => {
    const closeDirectory = createOwnedDirectory()
    writeRequest(closeDirectory, validRequestId)
    const closeMarker = claimFile(closeDirectory, validRequestId)
    const closeTracker = installFdTracker(
      requestFile(closeDirectory, validRequestId),
      closeMarker,
    )
    closeTracker.closeSpy.mockImplementation((fd: number) => {
      if (closeTracker.isActiveMarker(fd)) {
        closeTracker.closeTracked(fd)
        throw new Error('PRIVATE_CLAIM_CLOSE_DETAIL')
      }
      closeTracker.closeTracked(fd)
    })

    try {
      const result = claimDatabaseRestoreRequestFile(
        makeInput(closeDirectory, validRequestId),
      )
      expect(result).toEqual(failure('RESTORE_REQUEST_CLAIM_CLOSE_FAILED'))
      expect(JSON.stringify(result)).not.toContain('PRIVATE_CLAIM_CLOSE_DETAIL')
      const markerDescriptor = closeTracker.markerDescriptors[0]!
      expect(markerDescriptor).toBeDefined()
      const closeCallsBeforeFixtureRead = closeTracker.closeSpy.mock.calls.length
      expect(
        closeTracker.withFixtureIO(() => fs.readFileSync(closeMarker)),
      ).toEqual(Buffer.from('claimed\n', 'ascii'))
      expect(
        closeTracker.closeSpy.mock.calls
          .slice(closeCallsBeforeFixtureRead)
          .some((call: any[]) => call[0] === markerDescriptor.fd),
      ).toBe(true)
      expect(closeTracker.descriptors).toHaveLength(2)
      expect(markerDescriptor.closeAttempts).toBe(1)
      expect(markerDescriptor.closeCount).toBe(1)
      assertOneClosePerTrackedDescriptor(closeTracker)
    } finally {
      closeTracker.restore()
    }

    const runPostClaimIdentityChange = (
      changedPathKind: 'directory' | 'request',
      requestId: string,
    ) => {
      const directory = createOwnedDirectory()
      const requestPath = writeRequest(directory, requestId)
      const markerPath = claimFile(directory, requestId)
      const tracker = installFdTracker(requestPath, markerPath)
      const actualFsync = fs.fsyncSync.bind(fs)
      const fsyncSpy = installFsSpy('fsyncSync')
      const actualLstat = fs.lstatSync.bind(fs)
      const lstatSpy = installFsSpy('lstatSync')
      let afterMarkerSync = false

      fsyncSpy.mockImplementation((fd: number, ...args: any[]) => {
        const result = actualFsync(fd, ...args)
        if (tracker.isActiveMarker(fd)) afterMarkerSync = true
        return result
      })
      lstatSpy.mockImplementation((file: unknown, ...args: unknown[]) => {
        const stats = actualLstat(file, ...args)
        if (!afterMarkerSync) return stats
        const watchedPath =
          changedPathKind === 'directory' ? directory : requestPath
        if (!samePath(file, watchedPath)) return stats
        return changedStats(stats, 'ino')
      })

      try {
        const result = claimDatabaseRestoreRequestFile(
          makeInput(directory, requestId),
        )
        expect(result.ok).toBe(false)
        expect(JSON.stringify(result)).not.toContain(directory)
        expect(
          tracker.withFixtureIO(() => fs.readFileSync(markerPath)),
        ).toEqual(Buffer.from('claimed\n', 'ascii'))
        expect(tracker.requestDescriptors).toHaveLength(1)
        expect(tracker.markerDescriptors).toHaveLength(1)
        assertOneClosePerTrackedDescriptor(tracker)
        if (changedPathKind === 'directory') {
          expect(result).toEqual(failure('RESTORE_REQUEST_DIRECTORY_CHANGED'))
        } else {
          expect(result).toEqual(failure('RESTORE_REQUEST_FILE_CHANGED'))
        }
      } finally {
        restoreFsSpy(lstatSpy)
        restoreFsSpy(fsyncSpy)
        tracker.restore()
      }
    }

    runPostClaimIdentityChange('directory', secondRequestId)
    runPostClaimIdentityChange('request', nextRequestId(70))
  })

  it('keeps frozen inputs and outputs independent and rejects a fixed 64-file malformed corpus before a legal control', () => {
    const frozenDirectory = createOwnedDirectory()
    const frozenText = makeRequestText(validRequestId)
    writeRequest(frozenDirectory, validRequestId, frozenText)
    const frozenExpected = Object.freeze(makeExpected(validRequestId))
    const frozenInput = Object.freeze({
      requestDirectory: frozenDirectory,
      requestId: validRequestId,
      expected: frozenExpected,
    })
    const inputDescriptors = Reflect.ownKeys(frozenInput).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(frozenInput, key),
    ])
    const expectedDescriptors = Reflect.ownKeys(frozenExpected).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(frozenExpected, key),
    ])
    const successfulResult = claimDatabaseRestoreRequestFile(frozenInput)

    expect(successfulResult).toEqual(success(validRequestId))
    expect(JSON.stringify(successfulResult)).not.toContain(frozenDirectory)
    expect(JSON.stringify(successfulResult)).not.toContain(frozenText)
    Reflect.set(successfulResult as object, 'requestId', 'externally-mutated')
    Reflect.set(successfulResult as object, 'privateDetail', 'must-not-persist')
    expect(Reflect.ownKeys(frozenInput).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(frozenInput, key),
    ])).toEqual(inputDescriptors)
    expect(Reflect.ownKeys(frozenExpected).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(frozenExpected, key),
    ])).toEqual(expectedDescriptors)

    const missingId = secondRequestId
    const missingInput = makeInput(frozenDirectory, missingId)
    const firstFailure = claimDatabaseRestoreRequestFile(missingInput)
    expect(firstFailure).toEqual(failure('RESTORE_REQUEST_FILE_UNAVAILABLE'))
    Reflect.set(firstFailure as object, 'code', 'EXTERNALLY_MUTATED')
    const secondFailure = claimDatabaseRestoreRequestFile(missingInput)
    expect(secondFailure).toEqual(failure('RESTORE_REQUEST_FILE_UNAVAILABLE'))
    expect(secondFailure).not.toBe(firstFailure)

    const corpusDirectory = createOwnedDirectory()
    for (let index = 0; index < 64; index += 1) {
      const requestId = nextRequestId(100 + index)
      const malformed = '{"fixedCorpusIndex":' + index.toString(10)
      writeRequest(corpusDirectory, requestId, malformed)
      expect(
        claimDatabaseRestoreRequestFile(
          makeInput(corpusDirectory, requestId),
        ),
      ).toEqual(failure('INVALID_RESTORE_REQUEST_JSON'))
      expect(fs.existsSync(claimFile(corpusDirectory, requestId))).toBe(false)
    }

    const controlDirectory = createOwnedDirectory()
    writeRequest(controlDirectory, nextRequestId(200))
    expect(
      claimDatabaseRestoreRequestFile(
        makeInput(controlDirectory, nextRequestId(200)),
      ),
    ).toEqual(success(nextRequestId(200)))
  })
})

describe('publishDatabaseRestoreRequestFile', () => {
  it('publishes V1 bytes through an exclusive file accepted by the existing claimant', () => {
    const directory = createOwnedDirectory()
    const expectedBytes = Buffer.from(makeRequestText(validRequestId), 'utf8')
    const published = publishDatabaseRestoreRequestFile(
      makePublishInput(directory, validRequestId),
    )

    expect(published).toMatchObject({
      ok: true,
      requestId: validRequestId,
      fileFlushed: true,
      restoreReady: false,
      verification: publishVerification,
    })
    if (published.ok !== true) throw new Error('Expected a published request.')
    expect(Reflect.ownKeys(published.receipt)).toEqual([])
    expect(fs.readFileSync(requestFile(directory, validRequestId))).toEqual(
      expectedBytes,
    )
    expect(
      claimDatabaseRestoreRequestFile(
        makeInput(directory, validRequestId),
      ),
    ).toEqual(success(validRequestId))
    expect(disarmDatabaseRestoreRequestFile(published.receipt)).toEqual(
      failure('RESTORE_REQUEST_ALREADY_CLAIMED'),
    )
  })

  it('does not replace an existing request file', () => {
    const directory = createOwnedDirectory()
    const originalBytes = Buffer.from('preserve existing request bytes\n')
    fs.writeFileSync(requestFile(directory, validRequestId), originalBytes, {
      flag: 'wx',
    })

    expect(
      publishDatabaseRestoreRequestFile(
        makePublishInput(directory, validRequestId),
      ),
    ).toEqual(failure('RESTORE_REQUEST_ALREADY_PUBLISHED', false))
    expect(fs.readFileSync(requestFile(directory, validRequestId))).toEqual(
      originalBytes,
    )
    expect(fs.existsSync(claimFile(directory, validRequestId))).toBe(false)
  })

  it('rejects any existing claim marker object before writing the request', () => {
    const directory = createOwnedDirectory()
    const markerPath = claimFile(directory, validRequestId)
    fs.mkdirSync(markerPath)

    expect(
      publishDatabaseRestoreRequestFile(
        makePublishInput(directory, validRequestId),
      ),
    ).toEqual(failure('RESTORE_REQUEST_ALREADY_CLAIMED'))
    expect(fs.lstatSync(markerPath).isDirectory()).toBe(true)
    expect(fs.existsSync(requestFile(directory, validRequestId))).toBe(false)
  })

  it('preserves the V1 encoder rejection codes and writes no invalid request', () => {
    const directory = createOwnedDirectory()
    const cases: Array<{
      requestId: string
      expected?: Record<string, unknown>
      record: Record<string, unknown>
      code: string
    }> = [
      {
        requestId: nextRequestId(230),
        record: makeRecord(nextRequestId(230), { scope: 'wrong-scope' }),
        code: 'INVALID_RESTORE_REQUEST_METADATA',
      },
      {
        requestId: nextRequestId(231),
        record: makeRecord(nextRequestId(231)),
        expected: makeExpected(nextRequestId(231), { nowMs: expiresAtMs }),
        code: 'RESTORE_REQUEST_EXPIRED',
      },
      {
        requestId: nextRequestId(232),
        record: makeRecord(nextRequestId(232)),
        expected: makeExpected(nextRequestId(233)),
        code: 'RESTORE_REQUEST_MISMATCH',
      },
      {
        requestId: nextRequestId(234),
        record: makeRecord(nextRequestId(234), { extra: 'not part of V1' }),
        code: 'INVALID_RESTORE_REQUEST_JSON',
      },
    ]

    for (const testCase of cases) {
      expect(
        publishDatabaseRestoreRequestFile(
          makePublishInput(
            directory,
            testCase.requestId,
            testCase.expected ?? makeExpected(testCase.requestId),
            testCase.record,
          ),
        ),
      ).toEqual(failure(testCase.code))
      expect(fs.existsSync(requestFile(directory, testCase.requestId))).toBe(false)
      expect(fs.existsSync(claimFile(directory, testCase.requestId))).toBe(false)
    }
  })

  it('does not declare success when flushing fails and preserves the file-owner recovery result', () => {
    const directory = createOwnedDirectory()
    const requestPath = requestFile(directory, validRequestId)
    const actualOpen = fs.openSync.bind(fs)
    const openSpy = installFsSpy('openSync')
    let requestDescriptor: number | null = null
    openSpy.mockImplementation((file: unknown, ...args: any[]) => {
      const descriptor = actualOpen(file, ...args)
      if (samePath(file, requestPath)) requestDescriptor = descriptor
      return descriptor
    })
    const actualFsync = fs.fsyncSync.bind(fs)
    const fsyncSpy = installFsSpy('fsyncSync')
    fsyncSpy.mockImplementation((descriptor: number, ...args: any[]) => {
      if (descriptor === requestDescriptor) {
        throw new Error('PRIVATE_PUBLISH_FLUSH_DETAIL')
      }
      return actualFsync(descriptor, ...args)
    })

    try {
      const result = publishDatabaseRestoreRequestFile(
        makePublishInput(directory, validRequestId),
      )
      expect(result).toEqual(failure('FLUSH_FAILED', true))
      expect(JSON.stringify(result)).not.toContain('PRIVATE_PUBLISH_FLUSH_DETAIL')
      expect(fs.readFileSync(requestPath)).toEqual(
        Buffer.from(makeRequestText(validRequestId), 'utf8'),
      )
      expect(fs.existsSync(claimFile(directory, validRequestId))).toBe(false)
    } finally {
      restoreFsSpy(fsyncSpy)
      restoreFsSpy(openSpy)
    }
  })
})

describe('disarmDatabaseRestoreRequestFile', () => {
  it('rejects a forged receipt and accepts only the receipt minted for its request', () => {
    const directory = createOwnedDirectory()
    const expectedBytes = Buffer.from(makeRequestText(validRequestId), 'utf8')
    const published = publishDatabaseRestoreRequestFile(
      makePublishInput(directory, validRequestId),
    )
    if (published.ok !== true) throw new Error('Expected a published request.')

    expect(disarmDatabaseRestoreRequestFile(Object.freeze({}))).toEqual(
      failure('INVALID_RESTORE_REQUEST_RECEIPT'),
    )
    expect(fs.readFileSync(requestFile(directory, validRequestId))).toEqual(
      expectedBytes,
    )
    const canceled = disarmDatabaseRestoreRequestFile(published.receipt)
    expect(canceled.ok).toBe(true)
    if (canceled.ok !== true) throw new Error('Expected a canceled request.')
    expect(canceled.requestId).toBe(validRequestId)
    expect(fs.existsSync(requestFile(directory, validRequestId))).toBe(false)
    expect(fs.readFileSync(canceled.canceledPath)).toEqual(expectedBytes)
  })

  it('preserves canceled bytes under a fresh name and rejects receipt replay', () => {
    const directory = createOwnedDirectory()
    const expectedBytes = Buffer.from(makeRequestText(validRequestId), 'utf8')
    const published = publishDatabaseRestoreRequestFile(
      makePublishInput(directory, validRequestId),
    )
    if (published.ok !== true) throw new Error('Expected a published request.')

    const canceled = disarmDatabaseRestoreRequestFile(published.receipt)
    if (canceled.ok !== true) throw new Error('Expected a canceled request.')
    expect(path.dirname(canceled.canceledPath)).toBe(directory)
    expect(path.basename(canceled.canceledPath)).toMatch(
      /^123e4567-e89b-42d3-a456-426614174000\.canceled-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.json$/i,
    )
    expect(fs.existsSync(requestFile(directory, validRequestId))).toBe(false)
    expect(fs.readFileSync(canceled.canceledPath)).toEqual(expectedBytes)
    expect(
      disarmDatabaseRestoreRequestFile(published.receipt),
    ).toEqual(failure('INVALID_RESTORE_REQUEST_RECEIPT'))
    expect(fs.readFileSync(canceled.canceledPath)).toEqual(expectedBytes)
  })

  it('refuses to move a request after any claim marker appears', () => {
    const directory = createOwnedDirectory()
    const expectedBytes = Buffer.from(makeRequestText(validRequestId), 'utf8')
    const published = publishDatabaseRestoreRequestFile(
      makePublishInput(directory, validRequestId),
    )
    if (published.ok !== true) throw new Error('Expected a published request.')
    const markerPath = claimFile(directory, validRequestId)
    fs.mkdirSync(markerPath)

    expect(disarmDatabaseRestoreRequestFile(published.receipt)).toEqual(
      failure('RESTORE_REQUEST_ALREADY_CLAIMED'),
    )
    expect(fs.readFileSync(requestFile(directory, validRequestId))).toEqual(
      expectedBytes,
    )
    expect(fs.lstatSync(markerPath).isDirectory()).toBe(true)
    expect(
      disarmDatabaseRestoreRequestFile(published.receipt),
    ).toEqual(failure('INVALID_RESTORE_REQUEST_RECEIPT'))
  })

  it('reports a partial no-replace move with the file-owner recovery flag and retains both names', () => {
    const directory = createOwnedDirectory()
    const requestPath = requestFile(directory, validRequestId)
    const expectedBytes = Buffer.from(makeRequestText(validRequestId), 'utf8')
    const published = publishDatabaseRestoreRequestFile(
      makePublishInput(directory, validRequestId),
    )
    if (published.ok !== true) throw new Error('Expected a published request.')
    const actualUnlink = fs.unlinkSync.bind(fs)
    const unlinkSpy = installFsSpy('unlinkSync')
    unlinkSpy.mockImplementation((file: unknown, ...args: any[]) => {
      if (samePath(file, requestPath)) {
        throw Object.assign(new Error('PRIVATE_PUBLISH_UNLINK_DETAIL'), {
          code: 'EIO',
        })
      }
      return actualUnlink(file, ...args)
    })

    let result: DisarmResult
    try {
      result = disarmDatabaseRestoreRequestFile(published.receipt)
    } finally {
      restoreFsSpy(unlinkSpy)
    }

    expect(result!).toEqual(failure('RESTORE_REQUEST_DISARM_FAILED', true))
    expect(JSON.stringify(result!)).not.toContain('PRIVATE_PUBLISH_UNLINK_DETAIL')
    expect(fs.readFileSync(requestPath)).toEqual(expectedBytes)
    const canceledNames = fs
      .readdirSync(directory)
      .filter((name: string) =>
        name.startsWith(validRequestId + '.canceled-'),
      )
    expect(canceledNames).toHaveLength(1)
    expect(
      fs.readFileSync(path.join(directory, canceledNames[0])),
    ).toEqual(expectedBytes)
  })
})

