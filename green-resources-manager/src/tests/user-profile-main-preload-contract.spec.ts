import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as fs from 'node:fs'
import path from 'node:path'
import { createContext, runInNewContext, Script } from 'node:vm'
import ts from 'typescript'

const ROOT = path.resolve(process.cwd())
const PRELOAD_PATH = path.join(ROOT, 'electron', 'preload.js')
const MAIN_PATH = path.join(ROOT, 'electron', 'main.js')
const MAIN_RENDERER_URL = 'http://localhost:5173/'
const PET_RENDERER_URL = 'http://localhost:5173/pet.html'
const POLICY_SENTINEL_INDEX_PATH = 'C:\\grm-main-preload-stage-a\\dist\\index.html'
const POLICY_SENTINEL_PAGES_ROOT = 'C:\\grm-main-preload-stage-a\\dist'
const POLICY_SENTINEL_FILE_URL = 'file:///C:/grm-main-preload-stage-a/dist/index.html'
const GUARD_MODULE_PATHS = {
  trusted: path.join(ROOT, 'electron', 'utils', 'trusted-webcontents.js'),
  validation: path.join(ROOT, 'electron', 'utils', 'validate-sender-frame.js'),
  gate: path.join(ROOT, 'electron', 'utils', 'ipc-gate.js'),
  observer: path.join(ROOT, 'electron', 'utils', 'round23-ipc-denial-observer.js'),
} as const

type UserProfile = {
  name: string
  joinDate: string
  loginHistory: string[]
  checkInDays: string[]
  totalUsageTime: number
  avatarDataUrl: string
}

type UserReadFailureCode = 'USER_NOT_FOUND' | 'USER_DATA_INVALID' | 'DATABASE_ERROR'

type UserReadSuccess = {
  ok: true
  user: UserProfile
  timestamp: string
  version: string
}

type UserReadFailure = {
  ok: false
  code: UserReadFailureCode
  message: string
}

type UserReadResult = UserReadSuccess | UserReadFailure

type FailureCase = {
  label: string
  makeResult: () => UserReadFailure
  makeExpected: () => UserReadFailure
}

const FAILURE_CASES: readonly FailureCase[] = [
  {
    label: 'explicit first-use USER_NOT_FOUND',
    makeResult: () => ({ ok: false, code: 'USER_NOT_FOUND', message: 'SQLite 中未找到用户数据' }),
    makeExpected: () => ({ ok: false, code: 'USER_NOT_FOUND', message: 'SQLite 中未找到用户数据' }),
  },
  {
    label: 'USER_DATA_INVALID',
    makeResult: () => ({ ok: false, code: 'USER_DATA_INVALID', message: '用户数据格式无效' }),
    makeExpected: () => ({ ok: false, code: 'USER_DATA_INVALID', message: '用户数据格式无效' }),
  },
  {
    label: 'DATABASE_ERROR',
    makeResult: () => ({ ok: false, code: 'DATABASE_ERROR', message: '读取用户资料失败' }),
    makeExpected: () => ({ ok: false, code: 'DATABASE_ERROR', message: '读取用户资料失败' }),
  },
]

function makeSuccessResult(): UserReadSuccess {
  return {
    ok: true,
    user: {
      name: '示例用户',
      joinDate: '2026-10-01T00:00:00.000Z',
      loginHistory: ['2026-10-05T09:00:00.000Z'],
      checkInDays: ['2026-10-05'],
      totalUsageTime: 73,
      avatarDataUrl: 'data:image/png;base64,AA==',
    },
    timestamp: '2026-10-05T12:00:00.000Z',
    version: 'fixture-1',
  }
}

function makeExpectedSuccess(): UserReadSuccess {
  return {
    ok: true,
    user: {
      name: '示例用户',
      joinDate: '2026-10-01T00:00:00.000Z',
      loginHistory: ['2026-10-05T09:00:00.000Z'],
      checkInDays: ['2026-10-05'],
      totalUsageTime: 73,
      avatarDataUrl: 'data:image/png;base64,AA==',
    },
    timestamp: '2026-10-05T12:00:00.000Z',
    version: 'fixture-1',
  }
}

type InvokeCall = unknown[]
type PreloadInvoke = (...args: unknown[]) => Promise<unknown>

type CapturedExposure = {
  name: string
  value: unknown
}

type PreloadHarness = {
  exposures: CapturedExposure[]
  invokeCalls: InvokeCall[]
}

type UserReadBridge = {
  sqliteGetUser: () => Promise<unknown>
}

function evaluateActualPreload(invoke: PreloadInvoke): PreloadHarness {
  const exposures: CapturedExposure[] = []
  const invokeCalls: InvokeCall[] = []
  const registeredIpcListeners: Array<{ channel: string; listener: (...args: unknown[]) => void }> = []
  const registeredWindowListeners: Array<{ event: string; listener: () => void }> = []

  const ipcRenderer = {
    invoke(...args: unknown[]): Promise<unknown> {
      invokeCalls.push(args)
      return invoke(...args)
    },
    on(channel: string, listener: (...args: unknown[]) => void): void {
      registeredIpcListeners.push({ channel, listener })
    },
    removeListener(): void {},
    removeAllListeners(): void {},
  }

  const fakeElectron = {
    contextBridge: {
      exposeInMainWorld(name: string, value: unknown): void {
        exposures.push({ name, value })
      },
    },
    ipcRenderer,
  }

  const fixedRequire = (request: string): unknown => {
    if (request !== 'electron') throw new Error(`Unexpected preload require: ${request}`)
    return fakeElectron
  }

  const source = fs.readFileSync(PRELOAD_PATH, 'utf8')
  runInNewContext(source, {
    require: fixedRequire,
    process: {
      env: {
        GRM_SMOKE_TEST: '0',
        GRM_ROUND23_NATIVE_WINDOW_WITNESS: '0',
      },
    },
    window: {
      addEventListener(event: string, listener: () => void): void {
        registeredWindowListeners.push({ event, listener })
      },
    },
  })

  if (exposures.length !== 1 || exposures[0]?.name !== 'electronAPI') {
    throw new Error('The production preload did not expose exactly one electronAPI object')
  }
  if (registeredIpcListeners.some(({ channel }) => channel === 'app-ready') === false) {
    throw new Error('The production preload did not register its app-ready listener')
  }
  if (registeredWindowListeners.some(({ event }) => event === 'DOMContentLoaded') === false) {
    throw new Error('The production preload did not register its DOMContentLoaded listener')
  }

  return { exposures, invokeCalls }
}

function readUserBridge(harness: PreloadHarness): UserReadBridge {
  const exposed = harness.exposures[0]?.value
  if (typeof exposed !== 'object' || exposed === null) {
    throw new Error('The production preload exposed a non-object electronAPI value')
  }
  const electronApi = exposed as Record<string, unknown>
  if (typeof electronApi.sqliteGetUser !== 'function') {
    throw new Error('The production electronAPI does not expose sqliteGetUser')
  }
  return { sqliteGetUser: electronApi.sqliteGetUser as () => Promise<unknown> }
}

type FakeWebContents = {
  id: number
  isDestroyed: () => boolean
}

type InvokeEvent = {
  sender: FakeWebContents
  senderFrame: {
    parent: object | null
    url: string
  }
}

type RegisteredHandler = (event: InvokeEvent, ...args: unknown[]) => unknown

type IpcMainStub = {
  handle: (channel: string, listener: RegisteredHandler) => void
}

type TrustedWebContentsApi = {
  registerTrustedWebContents: (contents: FakeWebContents, role: string) => boolean
  unregisterTrustedWebContents: (contents: FakeWebContents) => boolean
  isTrustedSenderObject: (contents: FakeWebContents) => boolean
}

type SenderValidationApi = {
  configureSenderValidation: (config: {
    isDev?: boolean
    indexPath?: string | null
    pagesRoot?: string | null
  }) => void
  isPageAllowedForRole: (url: string, role: string) => boolean
}

type IpcGateApi = {
  secureHandle: (
    ipcMain: IpcMainStub,
    channel: string,
    handler: (event: InvokeEvent, ...args: unknown[]) => unknown,
  ) => void
}

type OwnedGuardFixture = {
  trusted: TrustedWebContentsApi
  senderValidation: SenderValidationApi
  gate: IpcGateApi
  register: (role: 'main' | 'pet') => FakeWebContents
  unregister: (contents: FakeWebContents) => void
  cleanup: () => void
}

type GateHarness = OwnedGuardFixture & {
  handlers: Map<string, RegisteredHandler>
  readArguments: InvokeCall[]
}

type GuardModuleId = 'trusted' | 'validation' | 'gate' | 'observer'
type CommonJsModule = { exports: Record<string, unknown> }
type CommonJsWrapper = (
  exports: Record<string, unknown>,
  require: (request: string) => unknown,
  module: CommonJsModule,
  filename: string,
  dirname: string,
) => void

const activeCleanups: Array<() => void> = []
let nextWebContentsId = 900000

class CleanupFailureBundle extends Error {
  constructor(readonly errors: readonly unknown[]) {
    super(`Test cleanup had ${errors.length} failure(s)`)
    this.name = 'CleanupFailureBundle'
  }
}

function throwCleanupFailures(errors: readonly unknown[]): void {
  if (errors.length === 1) throw errors[0]
  if (errors.length > 1) throw new CleanupFailureBundle(errors)
}

function removeTrackedCleanup(cleanup: () => void): void {
  const index = activeCleanups.lastIndexOf(cleanup)
  if (index >= 0) activeCleanups.splice(index, 1)
}

function invokeTrackedCleanup(cleanup: () => void): void {
  const index = activeCleanups.lastIndexOf(cleanup)
  if (index < 0) throw new Error('Expected the test-owned cleanup to be registered')
  cleanup()
  activeCleanups.splice(index, 1)
}

function createPrivateGuardGraph(): {
  trusted: TrustedWebContentsApi
  senderValidation: SenderValidationApi
  gate: IpcGateApi
} {
  const context = createContext({
    process: Object.freeze({
      // This isolated graph's production policy sentinel is a Windows drive path.
      platform: 'win32',
      env: Object.freeze({
        GRM_SMOKE_TEST: '0',
        GRM_ROUND23_IPC_DENIAL_DIAGNOSTIC: '0',
      }),
    }),
    URL,
  })
  const cache = new Map<GuardModuleId, CommonJsModule>()
  const readOnlyFsBoundary = Object.freeze({
    existsSync() { throw new Error('The denial observer must not access fs in this harness') },
    readFileSync() { throw new Error('The denial observer must not access fs in this harness') },
    writeFileSync() { throw new Error('The denial observer must not access fs in this harness') },
  })
  const externalAdapterBoundary = Object.freeze({
    ADAPTER_ENV: 'GRM_ROUND23_EXTERNAL_IO',
    resolveRound23SmokeExternalState() {
      throw new Error('The external smoke adapter must not execute in this harness')
    },
  })

  const load = (id: GuardModuleId): Record<string, unknown> => {
    const cached = cache.get(id)
    if (cached) return cached.exports

    const filename = GUARD_MODULE_PATHS[id]
    const module: CommonJsModule = { exports: {} }
    cache.set(id, module)
    const source = fs.readFileSync(filename, 'utf8')
    const wrapperSource = `(function (exports, require, module, __filename, __dirname) {\n${source}\n})`
    const wrapper = new Script(wrapperSource, { filename }).runInContext(context) as CommonJsWrapper
    const localRequire = (request: string): unknown => {
      if (id === 'validation') {
        if (request === 'path') return path
        if (request === './trusted-webcontents') return load('trusted')
      } else if (id === 'gate') {
        if (request === './trusted-webcontents') return load('trusted')
        if (request === './validate-sender-frame') return load('validation')
        if (request === './round23-ipc-denial-observer') return load('observer')
        // This harness starts without a registered private-library root.
        if (request === '../private/ordinary-boundary') return Object.freeze({ ordinaryIpcPathCheck: () => null })
      } else if (id === 'observer') {
        if (request === 'fs') return readOnlyFsBoundary
        if (request === 'path') return path
        if (request === './round23-smoke-external-adapter') return externalAdapterBoundary
      }
      throw new Error(`Unexpected require from ${id}: ${request}`)
    }

    wrapper(module.exports, localRequire, module, filename, path.dirname(filename))
    return module.exports
  }

  return {
    trusted: load('trusted') as TrustedWebContentsApi,
    senderValidation: load('validation') as SenderValidationApi,
    gate: load('gate') as IpcGateApi,
  }
}

function createOwnedGuardFixture(): OwnedGuardFixture {
  const graph = createPrivateGuardGraph()
  const ownedSenders = new Set<FakeWebContents>()
  const cleanup = () => {
    const errors: unknown[] = []
    for (const sender of [...ownedSenders]) {
      try {
        if (!graph.trusted.unregisterTrustedWebContents(sender)) {
          throw new Error(`Could not unregister test-owned webContents ${sender.id}`)
        }
        ownedSenders.delete(sender)
      } catch (error) {
        errors.push(error)
      }
    }
    throwCleanupFailures(errors)
  }

  activeCleanups.push(cleanup)
  return {
    trusted: graph.trusted,
    senderValidation: graph.senderValidation,
    gate: graph.gate,
    cleanup,
    register(role) {
      const contents: FakeWebContents = {
        id: nextWebContentsId++,
        isDestroyed: () => false,
      }
      if (!graph.trusted.registerTrustedWebContents(contents, role)) {
        throw new Error(`Could not register test-owned ${role} webContents ${contents.id}`)
      }
      ownedSenders.add(contents)
      return contents
    },
    unregister(contents) {
      if (!ownedSenders.has(contents) || !graph.trusted.unregisterTrustedWebContents(contents)) {
        throw new Error(`Could not unregister test-owned webContents ${contents.id}`)
      }
      ownedSenders.delete(contents)
    },
  }
}

function getActualUserRegistrationStatement(mainSource: string): string {
  const sourceFile = ts.createSourceFile(
    MAIN_PATH,
    mainSource,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  )
  type SourceFileWithDiagnostics = ts.SourceFile & {
    readonly parseDiagnostics?: readonly ts.Diagnostic[]
  }
  const parseDiagnostics = (sourceFile as SourceFileWithDiagnostics).parseDiagnostics
  if (!Array.isArray(parseDiagnostics) || parseDiagnostics.length > 0) {
    throw new Error('main.js could not be parsed as JavaScript for the user handler seam')
  }

  const channelCalls: ts.CallExpression[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.arguments.some(argument =>
      ts.isStringLiteral(argument) && argument.text === 'sqlite-get-user'
    )) {
      channelCalls.push(node)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)

  const registration = channelCalls[0]
  if (channelCalls.length !== 1 || !registration) {
    throw new Error(`Expected one sqlite-get-user call in main.js; found ${channelCalls.length}`)
  }
  if (!ts.isIdentifier(registration.expression) || registration.expression.text !== 'secureHandle') {
    throw new Error('The actual sqlite-get-user call is no longer a secureHandle expression')
  }
  if (registration.arguments.length !== 3 ||
      !ts.isIdentifier(registration.arguments[0]) || registration.arguments[0].text !== 'ipcMain' ||
      !ts.isStringLiteral(registration.arguments[1]) || registration.arguments[1].text !== 'sqlite-get-user') {
    throw new Error('The actual sqlite-get-user secureHandle arguments changed')
  }

  const callback = registration.arguments[2]
  if (!ts.isArrowFunction(callback) || callback.parameters.length !== 0 || !ts.isCallExpression(callback.body)) {
    throw new Error('The sqlite-get-user handler must remain a zero-argument SQLite read callback')
  }
  const readCall = callback.body
  if (!ts.isPropertyAccessExpression(readCall.expression) ||
      !ts.isIdentifier(readCall.expression.expression) || readCall.expression.expression.text !== 'sqlite' ||
      readCall.expression.name.text !== 'getUserFromSqlite' || readCall.arguments.length !== 0) {
    throw new Error('The sqlite-get-user callback no longer calls sqlite.getUserFromSqlite() directly')
  }

  if (!ts.isExpressionStatement(registration.parent)) {
    throw new Error('The actual sqlite-get-user secureHandle expression has no standalone statement')
  }
  return registration.parent.getText(sourceFile)
}

function eventFor(
  sender: FakeWebContents,
  url: string,
  parent: object | null = null,
): InvokeEvent {
  return { sender, senderFrame: { parent, url } }
}

function createGateHarness(result: UserReadResult): GateHarness {
  const fixture = createOwnedGuardFixture()
  fixture.senderValidation.configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })

  const handlers = new Map<string, RegisteredHandler>()
  const ipcMain: IpcMainStub = {
    handle(channel, listener) {
      if (handlers.has(channel)) throw new Error(`Duplicate test handler registration: ${channel}`)
      handlers.set(channel, listener)
    },
  }
  const readArguments: InvokeCall[] = []
  const sqlite = {
    getUserFromSqlite(...args: unknown[]): Promise<UserReadResult> {
      readArguments.push(args)
      return Promise.resolve(result)
    },
  }
  const registrationStatement = getActualUserRegistrationStatement(fs.readFileSync(MAIN_PATH, 'utf8'))
  runInNewContext(registrationStatement, {
    secureHandle: fixture.gate.secureHandle,
    ipcMain,
    sqlite,
  })
  if (handlers.size !== 1 || !handlers.has('sqlite-get-user')) {
    throw new Error('Executing the actual main.js statement did not register sqlite-get-user once')
  }

  return {
    ...fixture,
    handlers,
    readArguments,
  }
}

function callThroughActualHandler(
  harness: GateHarness,
  event: InvokeEvent,
): PreloadHarness {
  return evaluateActualPreload((...args: unknown[]) => {
    const channel = args[0]
    const handler = typeof channel === 'string' ? harness.handlers.get(channel) : undefined
    if (!handler) return Promise.resolve({ ok: false, code: 'NO_TEST_HANDLER' })
    return Promise.resolve(handler(event, ...args.slice(1)))
  })
}

function expectOnlyUserRead(calls: readonly InvokeCall[]): void {
  expect(calls).toEqual([['sqlite-get-user']])
}

function expectUnauthorized(result: unknown): void {
  expect(result).toEqual({
    ok: false,
    code: 'UNAUTHORIZED',
    message: '未授权的调用来源',
    channel: 'sqlite-get-user',
  })
}

describe('user profile main/preload contract', () => {
  beforeEach(() => {
    vi.stubEnv('GRM_SMOKE_TEST', '0')
    vi.stubEnv('GRM_ROUND23_IPC_DENIAL_DIAGNOSTIC', '0')
  })

  afterEach(() => {
    const errors: unknown[] = []
    try {
      for (const cleanup of [...activeCleanups]) {
        try {
          cleanup()
          removeTrackedCleanup(cleanup)
        } catch (error) {
          errors.push(error)
        }
      }
    } finally {
      try {
        vi.unstubAllEnvs()
      } catch (error) {
        errors.push(error)
      }
    }
    throwCleanupFailures(errors)
  })

  describe('the actual electron/preload.js bridge', () => {
    it('exposes sqliteGetUser and returns the full user envelope without an eager IPC call', async () => {
      const result = makeSuccessResult()
      const fixtureBeforeRead = JSON.stringify(result)
      const preload = evaluateActualPreload(() => Promise.resolve(result))
      const api = readUserBridge(preload)

      expect(preload.exposures).toHaveLength(1)
      expect(preload.exposures[0]?.name).toBe('electronAPI')
      expect(api.sqliteGetUser).toBeTypeOf('function')
      expect(preload.invokeCalls).toEqual([])
      await expect(api.sqliteGetUser()).resolves.toEqual(makeExpectedSuccess())
      expectOnlyUserRead(preload.invokeCalls)
      expect(result).toEqual(makeExpectedSuccess())
      expect(JSON.stringify(result)).toBe(fixtureBeforeRead)
    })

    it.each(FAILURE_CASES)(
      'passes the $label failure envelope through without another channel or payload',
      async ({ makeResult, makeExpected }) => {
        const result = makeResult()
        const fixtureBeforeRead = JSON.stringify(result)
        const preload = evaluateActualPreload(() => Promise.resolve(result))
        const api = readUserBridge(preload)

        await expect(api.sqliteGetUser()).resolves.toEqual(makeExpected())
        expectOnlyUserRead(preload.invokeCalls)
        expect(result).toEqual(makeExpected())
        expect(JSON.stringify(result)).toBe(fixtureBeforeRead)
      },
    )

    it('preserves the exact transport rejection from ipcRenderer.invoke', async () => {
      const transportError = new Error('controlled preload transport rejection')
      const preload = evaluateActualPreload(() => Promise.reject(transportError))
      const api = readUserBridge(preload)

      await expect(api.sqliteGetUser()).rejects.toBe(transportError)
      expectOnlyUserRead(preload.invokeCalls)
    })
  })

  describe('the actual main.js registration and secure IPC wrapper', () => {
    const roundTripCases: ReadonlyArray<{
      label: string
      makeResult: () => UserReadResult
      makeExpected: () => UserReadResult
    }> = [
      { label: 'a valid profile', makeResult: makeSuccessResult, makeExpected: makeExpectedSuccess },
      ...FAILURE_CASES.map(testCase => ({
        label: testCase.label,
        makeResult: testCase.makeResult,
        makeExpected: testCase.makeExpected,
      })),
    ]

    it.each(roundTripCases)(
      'returns $label through the captured preload bridge and registered wrapper',
      async ({ makeResult, makeExpected }) => {
        const harness = createGateHarness(makeResult())
        const sender = harness.register('main')
        const preload = callThroughActualHandler(harness, eventFor(sender, MAIN_RENDERER_URL))
        const api = readUserBridge(preload)

        await expect(api.sqliteGetUser()).resolves.toEqual(makeExpected())
        expectOnlyUserRead(preload.invokeCalls)
        expect(harness.readArguments).toEqual([[]])
      },
    )

    it('preserves a caller-owned non-default production sender policy after cleanup', () => {
      const caller = createOwnedGuardFixture()
      caller.senderValidation.configureSenderValidation({
        isDev: false,
        indexPath: POLICY_SENTINEL_INDEX_PATH,
        pagesRoot: POLICY_SENTINEL_PAGES_ROOT,
      })
      expect(caller.senderValidation.isPageAllowedForRole(POLICY_SENTINEL_FILE_URL, 'main')).toBe(true)
      expect(caller.senderValidation.isPageAllowedForRole(MAIN_RENDERER_URL, 'main')).toBe(false)
      const callerSender = caller.register('main')
      expect(caller.trusted.isTrustedSenderObject(callerSender)).toBe(true)

      const harness = createGateHarness(makeSuccessResult())
      const helperSender = harness.register('main')
      expect(harness.trusted.isTrustedSenderObject(helperSender)).toBe(true)

      invokeTrackedCleanup(harness.cleanup)

      expect(harness.trusted.isTrustedSenderObject(helperSender)).toBe(false)
      expect(caller.senderValidation.isPageAllowedForRole(POLICY_SENTINEL_FILE_URL, 'main')).toBe(true)
      expect(caller.senderValidation.isPageAllowedForRole(MAIN_RENDERER_URL, 'main')).toBe(false)
      expect(caller.trusted.isTrustedSenderObject(callerSender)).toBe(true)
    })

    it('rejects an unregistered sender before the SQLite read boundary', async () => {
      const harness = createGateHarness(makeSuccessResult())
      const unregistered = { id: nextWebContentsId++, isDestroyed: () => false }
      const preload = callThroughActualHandler(harness, eventFor(unregistered, MAIN_RENDERER_URL))
      const api = readUserBridge(preload)

      expectUnauthorized(await api.sqliteGetUser())
      expectOnlyUserRead(preload.invokeCalls)
      expect(harness.readArguments).toEqual([])
    })

    it('rejects a same-id forged sender before the SQLite read boundary', async () => {
      const harness = createGateHarness(makeSuccessResult())
      const registered = harness.register('main')
      const forged = { id: registered.id, isDestroyed: () => false }
      const preload = callThroughActualHandler(harness, eventFor(forged, MAIN_RENDERER_URL))
      const api = readUserBridge(preload)

      expectUnauthorized(await api.sqliteGetUser())
      expectOnlyUserRead(preload.invokeCalls)
      expect(harness.readArguments).toEqual([])
    })

    it('rejects a child frame before the SQLite read boundary', async () => {
      const harness = createGateHarness(makeSuccessResult())
      const sender = harness.register('main')
      const preload = callThroughActualHandler(
        harness,
        eventFor(sender, MAIN_RENDERER_URL, { id: 'synthetic-child-frame' }),
      )
      const api = readUserBridge(preload)

      expectUnauthorized(await api.sqliteGetUser())
      expectOnlyUserRead(preload.invokeCalls)
      expect(harness.readArguments).toEqual([])
    })

    it('rejects a main sender at a non-shell development URL before the SQLite read', async () => {
      const harness = createGateHarness(makeSuccessResult())
      const sender = harness.register('main')
      const preload = callThroughActualHandler(harness, eventFor(sender, PET_RENDERER_URL))
      const api = readUserBridge(preload)

      expectUnauthorized(await api.sqliteGetUser())
      expectOnlyUserRead(preload.invokeCalls)
      expect(harness.readArguments).toEqual([])
    })

    it('rejects a sender immediately after its real trust registration is removed', async () => {
      const harness = createGateHarness(makeSuccessResult())
      const sender = harness.register('main')
      harness.unregister(sender)
      const preload = callThroughActualHandler(harness, eventFor(sender, MAIN_RENDERER_URL))
      const api = readUserBridge(preload)

      expectUnauthorized(await api.sqliteGetUser())
      expectOnlyUserRead(preload.invokeCalls)
      expect(harness.readArguments).toEqual([])
    })

    it('rejects a correctly bound pet page because this channel defaults to main/folder roles', async () => {
      const harness = createGateHarness(makeSuccessResult())
      const petSender = harness.register('pet')
      const preload = callThroughActualHandler(harness, eventFor(petSender, PET_RENDERER_URL))
      const api = readUserBridge(preload)

      expectUnauthorized(await api.sqliteGetUser())
      expectOnlyUserRead(preload.invokeCalls)
      expect(harness.readArguments).toEqual([])
    })
  })
})
