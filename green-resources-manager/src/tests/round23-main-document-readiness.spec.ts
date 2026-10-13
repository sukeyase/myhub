// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'

type RuntimeResult = {
  scheme: string
  devOriginAllowed: boolean
  appShellPath: boolean
  locationExactAboutBlank: boolean
  documentExactAboutBlank: boolean
}

type Snapshot = {
  frameUrl: string
  locationHref: string
  documentUri: string
  readyState: string
  preloadReady: boolean
  topFrame: boolean
}

type RunnerTarget = {
  type: string
  url: string
  webSocketDebuggerUrl: string
}

type CdpClient = {
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>
  evaluate: (expression: string) => Promise<unknown>
  close: () => Promise<void>
}

type ElectronEntry = {
  state: {
    exited: boolean
    exitCode: number | null
    signal: string | null
  }
}

type ConnectionOwner = {
  adopt: (name: string, cdp: CdpClient) => void
  close: (name: string) => Promise<void>
}

type WaitForCondition = (label: string, predicate: () => Promise<unknown>, timeoutMs?: number, intervalMs?: number) => Promise<unknown>

type ReadinessIo = {
  listTargets?: (port: number) => Promise<RunnerTarget[]>
  connect?: (name: string, webSocketUrl: string) => Promise<CdpClient>
  waitForCondition?: WaitForCondition
  documentReadyTimeoutMs?: number
  documentReadyIntervalMs?: number
}

type RunnerApi = {
  connectMainTarget: (port: number, electronEntry: ElectronEntry, connectionOwner: ConnectionOwner, io?: ReadinessIo) => Promise<{ cdp: CdpClient; page: RunnerTarget }>
  waitForMainDocumentReady: (cdp: CdpClient, page: RunnerTarget, electronEntry: ElectronEntry, io?: ReadinessIo) => Promise<unknown>
}

type Fixture = {
  cdp: CdpClient
  expressions: string[]
  requestCalls: () => number
}

const runnerSource = readFileSync(join(process.cwd(), 'scripts/round23-resource-accept.cjs'), 'utf8')

function loadRunnerApi(): RunnerApi {
  const classificationStart = runnerSource.indexOf('const ROUND23_STARTUP_STAGES =')
  const classificationEnd = runnerSource.indexOf('\nfunction nowIso', classificationStart)
  const connectStart = runnerSource.indexOf('async function connectMainTarget')
  const helperStart = runnerSource.indexOf('async function waitForMainDocumentReady')
  const end = runnerSource.indexOf('\nasync function resolvePhysicalTarget', helperStart)
  if (classificationStart < 0 || classificationEnd < 0 || connectStart < 0 || helperStart < 0 || end < 0) throw new Error('main document readiness functions not found')
  const code = `${runnerSource.slice(classificationStart, classificationEnd)}${runnerSource.slice(connectStart, helperStart)}${runnerSource.slice(helperStart, end)}\n({ connectMainTarget, waitForMainDocumentReady })`
  return vm.runInNewContext(code, { Date, Error, Number, URL, setTimeout }) as RunnerApi
}

function snapshot(frameUrl: string, locationHref: string, documentUri: string, readyState = 'complete', preloadReady = true, topFrame = true): Snapshot {
  return { frameUrl, locationHref, documentUri, readyState, preloadReady, topFrame }
}

function applicationSnapshot(readyState = 'complete'): Snapshot {
  return snapshot('http://localhost:5173/', 'http://localhost:5173/', 'http://localhost:5173/', readyState)
}

function makeFixture(sequence: Snapshot[], options: { frameTreeReadFails?: boolean; frameParentId?: string | null; frameUnreachableUrl?: string } = {}): Fixture {
  let index = 0
  let requestCount = 0
  const expressions: string[] = []
  const current = () => sequence[Math.min(index, sequence.length - 1)]
  const cdp: CdpClient = {
    async send(method) {
      if (method === 'Page.getFrameTree') {
        if (options.frameTreeReadFails) throw new Error('controlled CDP frame-tree read failure')
        const snapshot = current()
        const frame: Record<string, unknown> = { id: 'controlled-main-frame', url: snapshot.frameUrl }
        if (options.frameParentId !== undefined) frame.parentId = options.frameParentId
        if (options.frameUnreachableUrl !== undefined) frame.unreachableUrl = options.frameUnreachableUrl
        return { frameTree: { frame } }
      }
      return {}
    },
    async evaluate(expression) {
      expressions.push(expression)
      if (expression.includes('window.electronAPI.getSaveDataDirectory()')) requestCount += 1
      const currentSnapshot = current()
      index += 1
      const windowObject: Record<string, unknown> = {
        location: { href: currentSnapshot.locationHref },
        electronAPI: currentSnapshot.preloadReady ? { getSaveDataDirectory: () => null } : undefined,
      }
      windowObject.top = currentSnapshot.topFrame ? windowObject : {}
      windowObject.parent = currentSnapshot.topFrame ? windowObject : {}
      return vm.runInNewContext(expression, {
        URL,
        window: windowObject,
        document: { documentURI: currentSnapshot.documentUri, readyState: currentSnapshot.readyState },
      }) as { topFrame: boolean; location: RuntimeResult; document: RuntimeResult; readyState: string; preloadReady: boolean }
    },
    async close() {},
  }
  return { cdp, expressions, requestCalls: () => requestCount }
}

function controlledWait(maxAttempts: number): { wait: WaitForCondition; attempts: () => number } {
  let count = 0
  const wait: WaitForCondition = async (_label, predicate) => {
    if (_label === 'Electron CDP main page target') return predicate()
    while (count < maxAttempts) {
      count += 1
      const value = await predicate()
      if (value) return value
    }
    throw new Error('controlled timeout')
  }
  return { wait, attempts: () => count }
}

function makeOwner(): { owner: ConnectionOwner; closed: () => number } {
  let closeCount = 0
  const owner: ConnectionOwner = {
    adopt() {},
    async close() { closeCount += 1 },
  }
  return { owner, closed: () => closeCount }
}

function makeElectron(): ElectronEntry {
  return { state: { exited: false, exitCode: null, signal: null } }
}

const page: RunnerTarget = {
  type: 'page',
  url: 'http://localhost:5173/',
  webSocketDebuggerUrl: 'ws://controlled/main',
}

const terminalCases: Array<[string, Snapshot, string]> = [
  ['terminal chrome-error document', snapshot('chrome-error://chromewebdata/', 'chrome-error://chromewebdata/', 'chrome-error://chromewebdata/'), 'terminal chrome-error'],
  ['unexpected non-application document', snapshot('file:///unexpected.html', 'file:///unexpected.html', 'file:///unexpected.html'), 'unexpected non-application'],
  ['unexpected non-application loading document', snapshot('https://external.invalid/', 'https://external.invalid/', 'https://external.invalid/', 'loading'), 'unexpected non-application'],
  ['unexpected frame with transitional runtime document', snapshot('https://external.invalid/', 'about:blank', 'about:blank'), 'unexpected non-application main-frame'],
  ['unexpected non-main frame', snapshot('about:blank', 'about:blank', 'about:blank', 'complete', true, false), 'unexpected non-main-frame'],
]

describe('Round 23 main document readiness boundary', () => {
  it('does not accept about:blank complete with preload as the application document', async () => {
    const api = loadRunnerApi()
    const fixture = makeFixture([snapshot('about:blank', 'about:blank', 'about:blank')])
    const ownerState = makeOwner()
    const waiter = controlledWait(2)

    await expect(api.connectMainTarget(5173, makeElectron(), ownerState.owner, {
      listTargets: async () => [page],
      connect: async () => fixture.cdp,
      waitForCondition: waiter.wait,
    })).rejects.toThrow('controlled timeout')
    expect(fixture.expressions.length).toBe(2)
    expect(fixture.expressions.every(expression => !expression.includes('getSaveDataDirectory()'))).toBe(true)
    expect(ownerState.closed()).toBe(1)
  })

  it('waits through the exact initial colon placeholder and then accepts the committed application document', async () => {
    const api = loadRunnerApi()
    const fixture = makeFixture([
      snapshot(':', 'about:blank', 'about:blank'),
      applicationSnapshot(),
    ])
    const ownerState = makeOwner()
    const waiter = controlledWait(2)
    const connected = await api.connectMainTarget(5173, makeElectron(), ownerState.owner, {
      listTargets: async () => [page],
      connect: async () => fixture.cdp,
      waitForCondition: waiter.wait,
    })

    expect(connected.page).toEqual(page)
    expect(fixture.expressions.length).toBe(2)
    expect(fixture.expressions.every(expression => !expression.includes('getSaveDataDirectory()'))).toBe(true)
    expect(fixture.requestCalls()).toBe(0)
    expect(ownerState.closed()).toBe(0)
  })

  it('keeps the exact initial colon placeholder bounded and fails closed without a root request', async () => {
    const api = loadRunnerApi()
    const fixture = makeFixture([snapshot(':', 'about:blank', 'about:blank')])
    const ownerState = makeOwner()
    const waiter = controlledWait(2)

    await expect(api.connectMainTarget(5173, makeElectron(), ownerState.owner, {
      listTargets: async () => [page],
      connect: async () => fixture.cdp,
      waitForCondition: waiter.wait,
    })).rejects.toThrow('controlled timeout')
    expect(waiter.attempts()).toBe(2)
    expect(fixture.expressions.length).toBe(2)
    expect(fixture.expressions.every(expression => !expression.includes('getSaveDataDirectory()'))).toBe(true)
    expect(fixture.requestCalls()).toBe(0)
    expect(ownerState.closed()).toBe(1)
  })

  it.each([
    ['non-exact location', snapshot(':', 'about:blank?not-empty', 'about:blank'), {}, 'unexpected non-application main-frame'],
    ['non-exact document', snapshot(':', 'about:blank', 'about:blank?not-empty'), {}, 'unexpected non-application main-frame'],
    ['parent frame', snapshot(':', 'about:blank', 'about:blank'), { frameParentId: 'controlled-parent' }, 'unexpected non-application main-frame'],
    ['unreachable URL', snapshot(':', 'about:blank', 'about:blank'), { frameUnreachableUrl: 'about:blank' }, 'unexpected non-application main-frame'],
    ['non-main frame', snapshot(':', 'about:blank', 'about:blank', 'complete', true, false), {}, 'unexpected non-main-frame'],
  ] as Array<[string, Snapshot, { frameParentId?: string; frameUnreachableUrl?: string }, string]>)('%s does not enter the initial placeholder wait when its evidence is not exact', async (_label, state, options, expectedMessage) => {
    const api = loadRunnerApi()
    const fixture = makeFixture([state], options)
    const ownerState = makeOwner()
    const waiter = controlledWait(2)

    await expect(api.connectMainTarget(5173, makeElectron(), ownerState.owner, {
      listTargets: async () => [page],
      connect: async () => fixture.cdp,
      waitForCondition: waiter.wait,
    })).rejects.toThrow(expectedMessage)
    expect(waiter.attempts()).toBe(1)
    expect(fixture.requestCalls()).toBe(0)
    expect(ownerState.closed()).toBe(1)
  })

  it('does not enter the initial placeholder wait when the selected page target is not the application shell', async () => {
    const api = loadRunnerApi()
    const fixture = makeFixture([snapshot(':', 'about:blank', 'about:blank')])
    const ownerState = makeOwner()
    const waiter = controlledWait(2)
    const invalidShellTarget = { ...page, url: 'http://localhost:5173/private' }

    await expect(api.connectMainTarget(5173, makeElectron(), ownerState.owner, {
      listTargets: async () => [invalidShellTarget],
      connect: async () => fixture.cdp,
      waitForCondition: waiter.wait,
    })).rejects.toThrow('unexpected non-application main-frame')
    expect(waiter.attempts()).toBe(1)
    expect(fixture.requestCalls()).toBe(0)
    expect(ownerState.closed()).toBe(1)
  })

  it('waits for the first committed application document and then returns the main connection', async () => {
    const api = loadRunnerApi()
    const fixture = makeFixture([
      snapshot('about:blank', 'about:blank', 'about:blank'),
      applicationSnapshot('loading'),
      applicationSnapshot(),
    ])
    const ownerState = makeOwner()
    const waiter = controlledWait(3)
    const connected = await api.connectMainTarget(5173, makeElectron(), ownerState.owner, {
      listTargets: async () => [page],
      connect: async () => fixture.cdp,
      waitForCondition: waiter.wait,
    })

    expect(connected.page).toEqual(page)
    expect(fixture.expressions.length).toBe(3)
    expect(ownerState.closed()).toBe(0)
  })

  it.each(terminalCases)('%s fails immediately and closes the owned connection', async (_label, state, expectedMessage) => {
    const api = loadRunnerApi()
    const fixture = makeFixture([state])
    const ownerState = makeOwner()
    const waiter = controlledWait(4)

    await expect(api.connectMainTarget(5173, makeElectron(), ownerState.owner, {
      listTargets: async () => [page],
      connect: async () => fixture.cdp,
      waitForCondition: waiter.wait,
    })).rejects.toThrow(expectedMessage)
    expect(waiter.attempts()).toBe(1)
    expect(ownerState.closed()).toBe(1)
  })

  it('fails closed on timeout, Electron exit, and an unrecoverable CDP read', async () => {
    const api = loadRunnerApi()
    const aboutFixture = makeFixture([snapshot('about:blank', 'about:blank', 'about:blank')])
    const timeoutOwner = makeOwner()
    const timeoutWaiter = controlledWait(1)
    await expect(api.connectMainTarget(5173, makeElectron(), timeoutOwner.owner, {
      listTargets: async () => [page],
      connect: async () => aboutFixture.cdp,
      waitForCondition: timeoutWaiter.wait,
    })).rejects.toThrow('controlled timeout')
    expect(timeoutOwner.closed()).toBe(1)

    const exited = makeElectron()
    const exitFixture = makeFixture([snapshot('about:blank', 'about:blank', 'about:blank')])
    const exitOwner = makeOwner()
    const exitWaiter = controlledWait(2)
    await expect(api.connectMainTarget(5173, exited, exitOwner.owner, {
      listTargets: async () => {
        exited.state.exited = true
        return [page]
      },
      connect: async () => exitFixture.cdp,
      waitForCondition: exitWaiter.wait,
    })).rejects.toThrow('Electron exited before main document ready')
    expect(exitFixture.expressions.length).toBe(0)
    expect(exitOwner.closed()).toBe(1)

    const readFixture = makeFixture([applicationSnapshot()], { frameTreeReadFails: true })
    const readOwner = makeOwner()
    const readWaiter = controlledWait(2)
    await expect(api.connectMainTarget(5173, makeElectron(), readOwner.owner, {
      listTargets: async () => [page],
      connect: async () => readFixture.cdp,
      waitForCondition: readWaiter.wait,
    })).rejects.toThrow('controlled CDP frame-tree read failure')
    expect(readWaiter.attempts()).toBe(1)
    expect(readOwner.closed()).toBe(1)
  })

  it('proves the shared readiness seam adds no probe calls and permits one post-readiness request per controlled caller', async () => {
    const api = loadRunnerApi()
    const requests: number[] = []
    for (const consumer of ['caller-a', 'caller-b']) {
      const fixture = makeFixture([applicationSnapshot()])
      const ownerState = makeOwner()
      const waiter = controlledWait(1)
      const connected = await api.connectMainTarget(5173, makeElectron(), ownerState.owner, {
        listTargets: async () => [page],
        connect: async () => fixture.cdp,
        waitForCondition: waiter.wait,
      })
      await connected.cdp.evaluate(`window.electronAPI.getSaveDataDirectory() /* ${consumer} */`)
      requests.push(fixture.requestCalls())
      await ownerState.owner.close('main')
      expect(ownerState.closed()).toBe(1)
      expect(fixture.expressions.filter(expression => expression.includes('getSaveDataDirectory()')).length).toBe(1)
    }
    expect(requests).toEqual([1, 1])
  })
})
