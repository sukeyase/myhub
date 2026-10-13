// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import path from 'node:path'
import vm from 'node:vm'

const {
  registerTrustedWebContents,
  clearTrustedWebContents,
} = require('../../electron/utils/trusted-webcontents')
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
const {
  secureHandle,
  setRound23IpcDenialObserver,
} = require('../../electron/utils/ipc-gate')
const {
  DIAGNOSTIC_ENV,
  OBSERVATION_NAME,
  TARGET_CHANNEL,
  RUN_ID_ENV,
  createRound23IpcDenialObserver,
} = require('../../electron/utils/round23-ipc-denial-observer')
const {
  ROOT_MARKER_NAME,
  ROOT_MARKER_OWNER,
  ROOT_MARKER_VERSION,
  ROOT_TOKEN_ENV,
} = require('../../electron/utils/round23-smoke-external-adapter')

const roots: string[] = []

function makeObserver() {
  const root = mkdtempSync(join(tmpdir(), 'grm-round23-ipc-observer-'))
  roots.push(root)
  const token = 'round23-ipc-test-token'
  writeFileSync(join(root, ROOT_MARKER_NAME), JSON.stringify({
    version: ROOT_MARKER_VERSION,
    owner: ROOT_MARKER_OWNER,
    root,
    token,
  }), 'utf8')
  const observer = createRound23IpcDenialObserver({
    env: {
      GRM_SMOKE_TEST: '1',
      [DIAGNOSTIC_ENV]: '1',
      GRM_TEMP_DATA_ROOT: root,
      [ROOT_TOKEN_ENV]: token,
      [RUN_ID_ENV]: 'ipc-observation-test-run',
    },
  })
  return { root, observer }
}

function capture(handler: (...args: any[]) => any, observer: any, channel = TARGET_CHANNEL, allowedRoles?: string[]) {
  setRound23IpcDenialObserver(observer)
  const handlers = new Map<string, (...args: any[]) => any>()
  secureHandle({ handle: (name: string, fn: (...args: any[]) => any) => handlers.set(name, fn) }, channel, handler, allowedRoles ? { allowedRoles } : {})
  return handlers.get(channel)!
}

async function runRunnerDiagnostic(mode: 'denied' | 'missing' | 'success' | 'malformed' | 'rejection' | 'legacy-ready' | 'raw-denial' | 'readiness-frame-read' | 'readiness-runtime-evaluate' | 'readiness-early-request' | 'initial-empty-success' | 'initial-empty-timeout' | 'unknown-failure', observationOverride: { runId?: string; rejection?: string; checks?: Record<string, string>; pageEvidence?: unknown } = {}) {
  const source = readFileSync(join(process.cwd(), 'scripts/round23-resource-accept.cjs'), 'utf8')
  const classificationStart = source.indexOf('const ROUND23_STARTUP_STAGES =')
  const classificationEnd = source.indexOf('\nfunction nowIso', classificationStart)
  const connectStart = source.indexOf('async function connectMainTarget')
  const helperStart = source.indexOf('async function waitForMainDocumentReady', connectStart)
  const readinessEnd = source.indexOf('\nasync function resolvePhysicalTarget', helperStart)
  const start = source.indexOf('async function runIpcDenialDiagnostic(args)')
  const end = source.indexOf('\nasync function main(', start)
  if (classificationStart < 0 || classificationEnd < 0 || connectStart < 0 || helperStart < 0 || readinessEnd < 0 || start < 0 || end < 0) throw new Error('runner diagnostic function not found')
  const writes = new Map<string, string>()
  let diagnosticTempRoot = ''
  let diagnosticRootCaptured = false
  let rootRemoved = false
  let requestCalls = 0
  let pageReadBeforeRequest = false
  let readinessAttempt = 0
  const owner = {
    registerFile() {},
    registerDirectory() {},
    registerProcess() {},
    stopProcesses: async () => ({ allExited: true }),
    cleanup: async () => ({ deleted: true }),
  }
  const diagnosticPage = {
    type: 'page',
    url: 'http://localhost:5173/',
    webSocketDebuggerUrl: 'ws://controlled/main',
  }
  const diagnosticCdp = {
    async send(method: string) {
      if (method === 'Page.getFrameTree') {
        if (mode === 'readiness-frame-read' || mode === 'readiness-early-request') throw new Error('C:\\private\\secret\\token=secret frame read failure')
        if (mode === 'initial-empty-success' || mode === 'initial-empty-timeout') {
          const url = mode === 'initial-empty-success' && readinessAttempt > 0 ? 'http://localhost:5173/' : ':'
          return { frameTree: { frame: { id: 'controlled-main', url } } }
        }
        return { frameTree: { frame: { id: 'controlled-main', url: 'http://localhost:5173/' } } }
      }
      return {}
    },
    async evaluate(expression: string) {
      if (expression.includes('window.electronAPI.getSaveDataDirectory()')) {
        requestCalls += 1
        const pageRead = expression.indexOf('document.documentURI')
        const requestCall = expression.indexOf('window.electronAPI.getSaveDataDirectory()')
        pageReadBeforeRequest = pageRead >= 0 && requestCall >= 0 && pageRead < requestCall
        const response = responseFor()
        return observationOverride.pageEvidence === undefined
          ? response
          : { ...response, pageEvidence: observationOverride.pageEvidence }
      }
      if (mode === 'readiness-runtime-evaluate' && expression.includes('topFrame')) throw new Error('C:\\private\\secret\\token=secret runtime eval failure')
      if (expression.includes('topFrame')) {
        const initialEmpty = (mode === 'initial-empty-success' || mode === 'initial-empty-timeout') && (mode === 'initial-empty-timeout' || readinessAttempt === 0)
        const locationHref = initialEmpty ? 'about:blank' : 'http://localhost:5173/'
        const windowObject: Record<string, unknown> = {
          location: { href: locationHref },
          electronAPI: { getSaveDataDirectory: () => null },
        }
        windowObject.top = windowObject
        windowObject.parent = windowObject
        const result = vm.runInNewContext(expression, {
          URL,
          window: windowObject,
          document: { documentURI: locationHref, readyState: 'complete' },
        }) as unknown
        readinessAttempt += 1
        return result
      }
      if (expression.includes('typeof api.getSaveDataDirectory')) return { outcome: 'ready' }
      return null
    },
    async close() {},
  }
  const responseFor = () => {
    if (mode === 'success') return { outcome: 'string', value: join(diagnosticTempRoot, 'SaveData') }
    if (mode === 'malformed') return { outcome: 'malformed-response' }
    if (mode === 'rejection') return { outcome: 'public-rejection' }
    if (mode === 'raw-denial') return { ok: false, code: 'UNAUTHORIZED' }
    return { outcome: 'public-denial', code: 'UNAUTHORIZED' }
  }
  const context = vm.createContext({
    crypto: { randomUUID: () => 'controlled-run-id' },
    path,
    os: { tmpdir: () => 'C:\\controlled-temp' },
    URL,
    fs: {
      mkdirSync() {},
      mkdtempSync: (prefix: string) => { const value = `${prefix}fixture`; if (!diagnosticRootCaptured && prefix.includes('grm-round23-ipc')) { diagnosticTempRoot = value; diagnosticRootCaptured = true }; return value },
      realpathSync: (value: string) => value,
      writeFileSync: (file: string, value: string) => writes.set(file, value),
      existsSync: () => !rootRemoved,
      rmSync: () => { rootRemoved = true },
    },
    process: { env: {}, execPath: 'node-not-executed' },
    ROOT: 'C:\\controlled-app',
    ROOT_TOKEN_ENV: 'TOKEN',
    ROOT_MARKER_NAME: 'marker',
    ROOT_MARKER_VERSION: 1,
    ROOT_MARKER_OWNER: 'owner',
    ROUND23_EXTERNAL_IO_ENV: 'IO',
    ROUND23_IPC_DIAGNOSTIC_ENV: 'DIAG',
    ROUND23_IPC_TARGET_CHANNEL: TARGET_CHANNEL,
    DEFAULT_VITE_PORT: 5173,
    createConnectionOwner: () => ({ adopt() {}, close: async () => {}, closeAll: async () => {} }),
    createResourceOwner: () => owner,
    freePort: async () => 1234,
    resolveElectronExecutable: () => ({ path: 'not-executed' }),
    probeElectronAbi: () => true,
    probeStartupRootFailClosed: async () => ({ failClosed: true }),
    isPortOpen: async () => false,
    spawnOwned: () => ({ state: { exited: false } }),
    httpGetText: async () => ({ status: 200 }),
    waitForCondition: async (_label: string, predicate: () => unknown) => {
      if ((mode === 'initial-empty-success' || mode === 'initial-empty-timeout') && _label === 'Electron main application document') {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const value = await predicate()
          if (value) return value
        }
        throw new Error('controlled timeout')
      }
      return predicate()
    },
    diagnosticPage,
    diagnosticCdp,
    diagnosticMode: mode,
    legacyConnectMainTarget: async () => ({ cdp: { evaluate: async (expression: string) => {
      if (expression.includes('typeof api.getSaveDataDirectory')) {
        if (mode === 'missing') return { outcome: 'preload-missing' }
        if (mode === 'legacy-ready') return { ok: false, code: 'UNAUTHORIZED' }
        return { outcome: 'ready' }
      }
      if (expression.includes('window.electronAPI.getSaveDataDirectory()')) {
        requestCalls += 1
        const pageRead = expression.indexOf('document.documentURI')
        const requestCall = expression.indexOf('window.electronAPI.getSaveDataDirectory()')
        pageReadBeforeRequest = pageRead >= 0 && requestCall >= 0 && pageRead < requestCall
        const response = responseFor()
        return observationOverride.pageEvidence === undefined
          ? response
          : { ...response, pageEvidence: observationOverride.pageEvidence }
      }
      return null
    } } }),
    readRound23IpcDenialObservation: () => ({ exists: true, value: {
      version: 1,
      diagnostic: 'round23-ipc-denial-v1',
      runId: observationOverride.runId || 'controlled-run-id',
      requestId: 'test-request-1',
      channel: TARGET_CHANNEL,
      outcome: 'denied',
      handlerInvoked: false,
      checks: observationOverride.checks || { senderObject: 'pass', topLevelFrame: 'pass', boundPage: 'pass', channelRole: 'fail' },
      rejection: observationOverride.rejection || 'channel-role',
    } }),
    console: { log() {} },
  })
  const classificationSource = source.slice(classificationStart, classificationEnd)
  const readinessSource = source.slice(connectStart, readinessEnd).replace('async function connectMainTarget', 'async function connectMainTargetImpl')
  const connectWrapper = `
async function connectMainTarget(port, electronEntry, connectionOwner) {
  if (diagnosticMode === 'readiness-frame-read' || diagnosticMode === 'readiness-runtime-evaluate' || diagnosticMode === 'readiness-early-request' || diagnosticMode === 'initial-empty-success' || diagnosticMode === 'initial-empty-timeout') {
    if (diagnosticMode === 'readiness-early-request') await diagnosticCdp.evaluate('window.electronAPI.getSaveDataDirectory()')
    return connectMainTargetImpl(port, electronEntry, connectionOwner, {
      listTargets: async () => [diagnosticPage],
      connect: async () => diagnosticCdp,
      waitForCondition,
    })
  }
  if (diagnosticMode === 'unknown-failure') {
    const error = new Error('C:\\\\private\\\\secret\\\\token=secret code=evil')
    error.code = 'PRIVATE_CODE'
    throw error
  }
  return legacyConnectMainTarget(port, electronEntry, connectionOwner)
}
`
  const code = `${classificationSource}\n${readinessSource}\n${connectWrapper}\n${source.slice(start, end)}`
  const exitCode = await vm.runInContext(`${code}\nrunIpcDenialDiagnostic({acceptBase:'C:\\\\controlled-results',keep:false})`, context)
  const raw = [...writes].find(([name]) => name.endsWith('ipc-denial-diagnostic.json'))?.[1]
  return { exitCode, requestCalls, pageReadBeforeRequest, result: raw ? JSON.parse(raw) : null }
}

describe('Round 23 opt-in IPC denial observation', () => {
  beforeEach(() => {
    clearTrustedWebContents()
    configureSenderValidation({ isDev: true, indexPath: null })
    setRound23IpcDenialObserver(null)
  })

  afterEach(() => {
    setRound23IpcDenialObserver(null)
    clearTrustedWebContents()
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  })

  it('is default-off and does not create an observation file', () => {
    const root = mkdtempSync(join(tmpdir(), 'grm-round23-ipc-default-off-'))
    roots.push(root)
    const observer: any = createRound23IpcDenialObserver({ env: { GRM_SMOKE_TEST: '1', GRM_TEMP_DATA_ROOT: root, [ROOT_TOKEN_ENV]: 'token' } })
    let observeCalls = 0
    const originalObserve = observer.observe.bind(observer)
    observer.observe = (...args: any[]) => { observeCalls += 1; return originalObserve(...args) }
    const h = capture(() => ({ ok: true }), observer)
    const result = h({ sender: { id: 1 }, senderFrame: { parent: null, url: 'https://not-app.invalid/' } })
    expect(result.code).toBe('UNAUTHORIZED')
    expect(observer.enabled).toBe(false)
    expect(observeCalls).toBe(0)
    expect(observer.result()).toBeNull()
    expect(() => readFileSync(join(root, OBSERVATION_NAME), 'utf8')).toThrow()
  })

  it('uses the real secureHandle denial path, records only the target channel once, and never invokes the handler', () => {
    const { root, observer } = makeObserver()
    const sender = { id: 23001, isDestroyed: () => false }
    registerTrustedWebContents(sender, 'main')
    const h = capture(() => ({ ok: true }), observer)

    const nonTarget = observer.observe('other-channel', { sender, senderFrame: { parent: {}, url: 'https://evil.invalid/' } })
    expect(nonTarget).toBeNull()
    const result = h({ sender, senderFrame: { parent: {}, url: 'https://evil.invalid/' } })
    expect(result).toEqual({ ok: false, code: 'UNAUTHORIZED', channel: TARGET_CHANNEL, message: '未授权的调用来源' })

    const observation = JSON.parse(readFileSync(join(root, OBSERVATION_NAME), 'utf8'))
    expect(observation).toEqual({
      version: 1,
      diagnostic: 'round23-ipc-denial-v1',
      runId: 'ipc-observation-test-run',
      requestId: expect.stringMatching(/^round23-request-\d+$/),
      channel: TARGET_CHANNEL,
      outcome: 'denied',
      handlerInvoked: false,
      checks: { senderObject: 'pass', topLevelFrame: 'fail', boundPage: 'not-evaluated', channelRole: 'not-evaluated' },
      rejection: 'top-level-frame',
    })
    expect(JSON.stringify(observation)).not.toMatch(/[A-Za-z]:[\\/]|token|evil\.invalid|stack/i)
    expect(observer.observe(TARGET_CHANNEL, { sender, senderFrame: { parent: null, url: 'https://evil.invalid/' } })).toBeNull()
  })

  it('reports existing sender/page/role predicate categories without changing denial behavior', () => {
    const unregistered = makeObserver()
    const unregisteredHandler = capture(() => ({ ok: true }), unregistered.observer)
    unregisteredHandler({ sender: { id: 1 }, senderFrame: { parent: null, url: 'http://localhost:5173/' } })
    expect(JSON.parse(readFileSync(join(unregistered.root, OBSERVATION_NAME), 'utf8')).rejection).toBe('sender-object')

    const page = makeObserver()
    const main = { id: 23002, isDestroyed: () => false }
    registerTrustedWebContents(main, 'main')
    const pageHandler = capture(() => ({ ok: true }), page.observer)
    pageHandler({ sender: main, senderFrame: { parent: null, url: 'http://localhost:5173/pet.html' } })
    expect(JSON.parse(readFileSync(join(page.root, OBSERVATION_NAME), 'utf8')).rejection).toBe('bound-page')

    const role = makeObserver()
    const video = { id: 23003, isDestroyed: () => false }
    // Authorization accepts Windows-local file URLs; this fixture does not open a file.
    const videoPath = 'C:\\grm-fixture\\video-player.html'
    registerTrustedWebContents(video, 'video', { path: videoPath })
    const roleHandler = capture(() => ({ ok: true }), role.observer)
    const roleResult = roleHandler({ sender: video, senderFrame: { parent: null, url: 'file:///C:/grm-fixture/video-player.html' } })
    expect(roleResult.code).toBe('UNAUTHORIZED')
    expect(JSON.parse(readFileSync(join(role.root, OBSERVATION_NAME), 'utf8'))).toMatchObject({
      rejection: 'channel-role',
      checks: { senderObject: 'pass', topLevelFrame: 'pass', boundPage: 'pass', channelRole: 'fail' },
    })
  })

  it('records the first real short-circuit result without reading a changing frame again', () => {
    const { root, observer } = makeObserver()
    const sender = { id: 23004, isDestroyed: () => false }
    registerTrustedWebContents(sender, 'main')
    const h = capture(() => ({ ok: true }), observer)
    let frameReads = 0
    const event = {
      sender,
      get senderFrame() {
        frameReads += 1
        return frameReads === 1
          ? { parent: {}, url: 'https://evil.invalid/' }
          : { parent: null, url: 'http://localhost:5173/' }
      },
    }

    expect(h(event)).toEqual({ ok: false, code: 'UNAUTHORIZED', channel: TARGET_CHANNEL, message: '未授权的调用来源' })
    expect(frameReads).toBe(1)
    expect(JSON.parse(readFileSync(join(root, OBSERVATION_NAME), 'utf8'))).toMatchObject({
      rejection: 'top-level-frame',
      checks: { senderObject: 'pass', topLevelFrame: 'fail', boundPage: 'not-evaluated', channelRole: 'not-evaluated' },
    })
  })

  it('does not write an observation for not-observed or contradictory short-circuit decisions', () => {
    const invalidDecisions = [
      { checks: { senderObject: 'not-evaluated', topLevelFrame: 'not-evaluated', boundPage: 'not-evaluated', channelRole: 'not-evaluated' }, rejection: 'not-observed' },
      { checks: { senderObject: 'pass', topLevelFrame: 'pass', boundPage: 'pass', channelRole: 'pass' }, rejection: 'channel-role' },
      { checks: { senderObject: 'pass', topLevelFrame: 'fail', boundPage: 'pass', channelRole: 'not-evaluated' }, rejection: 'top-level-frame' },
      { checks: { senderObject: 'pass', topLevelFrame: 'fail', boundPage: 'not-evaluated', channelRole: 'not-evaluated' }, rejection: 'channel-role' },
    ]
    for (const decision of invalidDecisions) {
      const { root, observer } = makeObserver()
      expect(observer.observe(TARGET_CHANNEL, {}, undefined, { ...decision, requestId: 'invalid-decision', handlerInvoked: false })).toBeNull()
      expect(() => readFileSync(join(root, OBSERVATION_NAME), 'utf8')).toThrow()
    }
  })

  it('runs the actual diagnostic runner once and distinguishes denied, success, malformed, rejection, and missing-preload outcomes', async () => {
    const denied = await runRunnerDiagnostic('denied')
    expect(denied.requestCalls).toBe(1)
    expect(denied.exitCode).toBe(0)
    expect(denied.result).toMatchObject({ status: 'PASS', request: { outcome: 'public-denial', code: 'UNAUTHORIZED' }, failureStage: null, failureReason: null })

    const success = await runRunnerDiagnostic('success')
    expect(success.requestCalls).toBe(1)
    expect(success.result).toMatchObject({ status: 'NOT VERIFIED', request: { outcome: 'valid-success', rootOwned: true }, reason: 'request-valid-success' })

    const malformed = await runRunnerDiagnostic('malformed')
    expect(malformed.requestCalls).toBe(1)
    expect(malformed.result).toMatchObject({ status: 'NOT VERIFIED', request: { outcome: 'malformed-response' }, reason: 'request-malformed-response' })

    const rejection = await runRunnerDiagnostic('rejection')
    expect(rejection.requestCalls).toBe(1)
    expect(rejection.result).toMatchObject({ status: 'PASS', request: { outcome: 'public-rejection' } })

    const missing = await runRunnerDiagnostic('missing')
    expect(missing.requestCalls).toBe(0)
    expect(missing.result).toMatchObject({ status: 'NOT VERIFIED', request: { outcome: 'preload-missing' }, failureStage: 'preload-root-request', failureReason: 'preload-interface-missing', reason: 'request-preload-missing' })
  })

  it('uses the real diagnostic readiness consumer to classify distinct CDP failures without a request or raw error leakage', async () => {
    const frameRead = await runRunnerDiagnostic('readiness-frame-read')
    const runtimeEvaluate = await runRunnerDiagnostic('readiness-runtime-evaluate')
    const earlyRequest = await runRunnerDiagnostic('readiness-early-request')

    for (const result of [frameRead, runtimeEvaluate]) {
      expect(result.requestCalls).toBe(0)
      expect(result.exitCode).toBe(1)
      expect(result.result).toMatchObject({
        status: 'NOT VERIFIED',
        request: { outcome: 'not-started', code: null, rootOwned: false, pageEvidence: null },
        cleanup: { ok: true, ownProcessesExited: true, debugPortClosed: true, tempRootRemoved: true },
        failureStage: 'main-document-readiness',
      })
      expect(JSON.stringify(result.result)).not.toMatch(/private|secret|token|stack|path|frame read failure|runtime eval failure/i)
    }
    expect(frameRead.result.failureReason).toBe('cdp-frame-read-failed')
    expect(runtimeEvaluate.result.failureReason).toBe('cdp-runtime-evaluate-failed')
    expect(frameRead.result.failureReason).not.toBe(runtimeEvaluate.result.failureReason)
    expect(earlyRequest.requestCalls).toBe(1)
    expect(earlyRequest.pageReadBeforeRequest).toBe(false)
    expect(earlyRequest.result).toMatchObject({
      status: 'NOT VERIFIED',
      request: { outcome: 'not-started' },
      cleanup: { ok: true, ownProcessesExited: true, debugPortClosed: true, tempRootRemoved: true },
      failureStage: 'main-document-readiness',
      failureReason: 'cdp-frame-read-failed',
    })
  })

  it('uses the actual diagnostic consumer to wait through one exact initial placeholder before its single denied request', async () => {
    const initial = await runRunnerDiagnostic('initial-empty-success')

    expect(initial.requestCalls).toBe(1)
    expect(initial.pageReadBeforeRequest).toBe(true)
    expect(initial.exitCode).toBe(0)
    expect(initial.result).toMatchObject({
      status: 'PASS',
      request: { outcome: 'public-denial', code: 'UNAUTHORIZED' },
      failureStage: null,
      failureReason: null,
      cleanup: { ok: true, ownProcessesExited: true, debugPortClosed: true, tempRootRemoved: true },
    })
  })

  it('keeps a persistent exact initial placeholder bounded in the actual diagnostic consumer', async () => {
    const timeout = await runRunnerDiagnostic('initial-empty-timeout')

    expect(timeout.requestCalls).toBe(0)
    expect(timeout.exitCode).toBe(1)
    expect(timeout.result).toMatchObject({
      status: 'NOT VERIFIED',
      request: { outcome: 'not-started', code: null, rootOwned: false, pageEvidence: null },
      cleanup: { ok: true, ownProcessesExited: true, debugPortClosed: true, tempRootRemoved: true },
      failureStage: 'main-document-readiness',
      failureReason: 'readiness-timeout',
      reason: 'diagnostic-failed',
    })
    expect(JSON.stringify(timeout.result)).not.toMatch(/about:blank|path|token|stack/i)
  })

  it('falls back to an enum-only unknown failure when a consumer throws an untrusted error', async () => {
    const unknown = await runRunnerDiagnostic('unknown-failure')

    expect(unknown.requestCalls).toBe(0)
    expect(unknown.exitCode).toBe(1)
    expect(unknown.result).toMatchObject({
      status: 'NOT VERIFIED',
      request: { outcome: 'not-started', code: null, rootOwned: false, pageEvidence: null },
      cleanup: { ok: true, ownProcessesExited: true, debugPortClosed: true, tempRootRemoved: true },
      failureStage: 'target-discovery-connection',
      failureReason: 'unknown-failure',
      reason: 'diagnostic-failed',
    })
    expect(JSON.stringify(unknown.result)).not.toMatch(/private|secret|token|evil|private_code|stack|path/i)
  })

  it('captures bounded renderer page evidence before the single request and drops malformed evidence', async () => {
    const pageEvidence = {
      provenance: 'renderer-before-request',
      locationScheme: 'http',
      documentScheme: 'http',
      locationDevOriginAllowed: true,
      locationAppShellPath: true,
      documentDevOriginAllowed: true,
      documentAppShellPath: true,
      readyState: 'complete',
    }
    const denied = await runRunnerDiagnostic('denied', { pageEvidence })
    expect(denied.requestCalls).toBe(1)
    expect(denied.pageReadBeforeRequest).toBe(true)
    expect(denied.result).toMatchObject({ status: 'PASS', request: { outcome: 'public-denial', pageEvidence } })
    expect(JSON.stringify(denied.result)).not.toMatch(/https?:|file:|pathname|query|title|stack/i)

    const malformedEvidence = await runRunnerDiagnostic('denied', { pageEvidence: { locationHref: 'http://localhost:5173/private?token=secret', title: 'sensitive' } })
    expect(malformedEvidence.requestCalls).toBe(1)
    expect(malformedEvidence.result).toMatchObject({ status: 'PASS', request: { outcome: 'public-denial', pageEvidence: null } })
    expect(JSON.stringify(malformedEvidence.result)).not.toMatch(/localhost|token|secret|sensitive/i)
  })

  it('rejects a raw legacy UNAUTHORIZED object while retaining the stable denial envelope', async () => {
    const rawDenial = await runRunnerDiagnostic('raw-denial')
    expect(rawDenial.requestCalls).toBe(1)
    expect(rawDenial.exitCode).toBe(1)
    expect(rawDenial.result).toMatchObject({
      status: 'NOT VERIFIED',
      request: { outcome: 'malformed-response', code: null, rootOwned: false },
      reason: 'request-malformed-response',
    })
  })

  it('rejects unlocated, contradictory, and non-short-circuit observations in the actual diagnostic runner', async () => {
    const notObserved = await runRunnerDiagnostic('denied', { rejection: 'not-observed' })
    expect(notObserved.requestCalls).toBe(1)
    expect(notObserved.result).toMatchObject({ status: 'NOT VERIFIED', reason: 'observation-contract-not-verified' })

    const allPass = await runRunnerDiagnostic('denied', { checks: { senderObject: 'pass', topLevelFrame: 'pass', boundPage: 'pass', channelRole: 'pass' }, rejection: 'channel-role' })
    expect(allPass.requestCalls).toBe(1)
    expect(allPass.result).toMatchObject({ status: 'NOT VERIFIED', reason: 'observation-contract-not-verified' })

    const nonShortCircuit = await runRunnerDiagnostic('denied', { checks: { senderObject: 'pass', topLevelFrame: 'fail', boundPage: 'pass', channelRole: 'not-evaluated' }, rejection: 'top-level-frame' })
    expect(nonShortCircuit.requestCalls).toBe(1)
    expect(nonShortCircuit.result).toMatchObject({ status: 'NOT VERIFIED', reason: 'observation-contract-not-verified' })

    const legacyReady = await runRunnerDiagnostic('legacy-ready')
    expect(legacyReady.requestCalls).toBe(0)
    expect(legacyReady.result).toMatchObject({ status: 'NOT VERIFIED', request: { outcome: 'preload-malformed-response' }, reason: 'request-preload-malformed-response' })

    const foreign = await runRunnerDiagnostic('denied', { runId: 'foreign-run-id' })
    expect(foreign.requestCalls).toBe(1)
    expect(foreign.result).toMatchObject({ status: 'NOT VERIFIED', reason: 'observation-contract-not-verified' })
  })
})

// Explicit Windows runtime for these existing drive-letter IPC page fixtures.
// Native Linux allow/deny behavior is covered in linux-local-pages.spec.ts.
const pagePlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!
beforeEach(() => Object.defineProperty(process, 'platform', { ...pagePlatformDescriptor, value: 'win32' }))
afterEach(() => Object.defineProperty(process, 'platform', pagePlatformDescriptor))
