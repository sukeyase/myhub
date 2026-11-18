import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import * as path from 'node:path'

const requireFromApp = createRequire(path.resolve('package.json'))
const witness = requireFromApp('./electron/ipc/round23-native-window-witness.js') as {
  CHANNEL: string
  registerRound23NativeWindowWitnessWhenEnabled: (ipcMain: unknown, browserWindow: unknown, env?: Record<string, string>) => boolean
}
const trusted = requireFromApp('./electron/utils/trusted-webcontents.js') as {
  registerTrustedWebContents: (webContents: object, role: string, page?: object) => boolean
  unregisterTrustedWebContents: (webContents: object) => boolean
  clearTrustedWebContents: () => void
}
const validation = requireFromApp('./electron/utils/validate-sender-frame.js') as {
  configureSenderValidation: (config: { isDev: boolean }) => void
}
const runner = requireFromApp('./scripts/round23-resource-accept.cjs') as {
  createRecorder: (outputDir: string) => any
  evaluateRound23NativeWindowWitnessCheckStatus: (witnesses: unknown[]) => 'FAIL' | 'NOT VERIFIED' | null
  evaluateRound23NativeWindowWitness: (response: unknown, challenge: string, role: string) => { pass: boolean; reasons: string[]; identity: any }
  readRound23NativeWindowWitness: (cdp: any, target: any, role: string, options: any) => Promise<any>
  evaluateRound23NativeWindowSequence: (evidence: any) => { pass: boolean; reasons: string[] }
  round23FolderTabRouteIdentity: (route: string) => unknown
  buildFormalElectronLaunchContract: (parentEnv: Record<string, string>, input: { tempRoot: string; rootOwnershipToken: string; runId: string }) => { electronEnv: Record<string, string> }
}

const ENABLED_FLAGS = { GRM_SMOKE_TEST: '1', GRM_ROUND23_NATIVE_WINDOW_WITNESS: '1' }
const MAIN_URL = 'http://localhost:5173/'
const FOLDER_URL = 'http://localhost:5173/#/folder/r23root?pageId=games'

function fakeWebContents(id: number) {
  let destroyed = false
  return {
    id,
    isDestroyed: () => destroyed,
    setDestroyed(value: boolean) { destroyed = value },
  }
}

function fakeWindow(id: number, webContentsId: number) {
  let destroyed = false
  const webContents = fakeWebContents(webContentsId)
  return {
    id,
    webContents,
    isDestroyed: () => destroyed,
    setDestroyed(value: boolean) { destroyed = value },
  }
}

function createHarness(env: Record<string, string> = ENABLED_FLAGS) {
  const handlers = new Map<string, (event: unknown, input: unknown) => unknown>()
  const ownerByContents = new Map<object, any>()
  let windows: any[] = []
  const browserWindow = {
    fromWebContents: vi.fn((contents: object) => ownerByContents.get(contents) || null),
    getAllWindows: vi.fn(() => windows),
  }
  const ipcMain = {
    handle: vi.fn((channel: string, handler: (event: unknown, input: unknown) => unknown) => handlers.set(channel, handler)),
  }
  const registered = witness.registerRound23NativeWindowWitnessWhenEnabled(ipcMain, browserWindow, env)
  return {
    handlers,
    browserWindow,
    ipcMain,
    registered,
    setWindows(next: any[]) { windows = next },
    attachWindow(window: any) { ownerByContents.set(window.webContents, window) },
    async invoke(sender: any, input: unknown, url = MAIN_URL, parent: unknown = null) {
      const handler = handlers.get(witness.CHANNEL)
      if (!handler) throw new Error('native-window witness handler was not registered')
      return await handler({ sender, senderFrame: { parent, url } }, input)
    },
  }
}

function trust(window: any, role: 'main' | 'folder' | 'video' = 'main') {
  const page = role === 'video' ? { type: 'video', path: 'C:\\round23\\video-player.html' } : undefined
  expect(trusted.registerTrustedWebContents(window.webContents, role, page)).toBe(true)
}

function validResponse(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    challenge: 'round23-challenge-1',
    webContentsId: 101,
    role: 'main',
    windowId: '10',
    instanceToken: 'native-window-1',
    windows: [{ windowId: '10', instanceToken: 'native-window-1' }],
    ...overrides,
  }
}

afterEach(() => {
  trusted.clearTrustedWebContents()
})

describe('default-closed trusted IPC witness', () => {
  it('registers no handler unless both exact smoke flags are enabled', () => {
    const disabledEnvironments = [
      {},
      { GRM_SMOKE_TEST: '1' },
      { GRM_ROUND23_NATIVE_WINDOW_WITNESS: '1' },
      { GRM_SMOKE_TEST: 'true', GRM_ROUND23_NATIVE_WINDOW_WITNESS: '1' },
      { GRM_SMOKE_TEST: '1', GRM_ROUND23_NATIVE_WINDOW_WITNESS: 'true' },
    ]
    for (const env of disabledEnvironments) {
      const harness = createHarness(env)
      expect(harness.registered).toBe(false)
      expect(harness.handlers.size).toBe(0)
      expect(harness.ipcMain.handle).not.toHaveBeenCalled()
    }
    const enabled = createHarness(ENABLED_FLAGS)
    expect(enabled.registered).toBe(true)
    expect([...enabled.handlers.keys()]).toEqual([witness.CHANNEL])
    expect(enabled.ipcMain.handle).toHaveBeenCalledTimes(1)
  })

  it('wires the exact gated registration helper from the application main process', () => {
    const mainSource = fs.readFileSync(path.resolve('electron/main.js'), 'utf8')
    expect(mainSource).toContain("require('./ipc/round23-native-window-witness')")
    expect(mainSource).toContain('round23NativeWindowWitnessHandlers.registerRound23NativeWindowWitnessWhenEnabled(ipcMain, BrowserWindow, process.env)')
  })

  it('returns only a challenge echo and identities for the actual registered main sender', async () => {
    validation.configureSenderValidation({ isDev: true })
    const main = fakeWindow(10, 101)
    trust(main)
    const harness = createHarness()
    harness.attachWindow(main)
    harness.setWindows([main])

    const response = await harness.invoke(main.webContents, { challenge: 'challenge-main' }) as any
    expect(response).toMatchObject({
      ok: true,
      challenge: 'challenge-main',
      webContentsId: 101,
      role: 'main',
      windowId: 10,
      windows: [{ windowId: 10 }],
    })
    expect(typeof response.instanceToken).toBe('string')
    expect(typeof response.windows[0].instanceToken).toBe('string')
    expect(Object.keys(response).sort()).toEqual(['challenge', 'instanceToken', 'ok', 'role', 'webContentsId', 'windowId', 'windows'].sort())
    expect(harness.browserWindow.fromWebContents).toHaveBeenCalledWith(main.webContents)
  })

  it('allows a registered folder sender only from its own top-level folder route', async () => {
    validation.configureSenderValidation({ isDev: true })
    const main = fakeWindow(10, 101)
    const folder = fakeWindow(11, 102)
    trust(main)
    trust(folder, 'folder')
    const harness = createHarness()
    harness.attachWindow(main)
    harness.attachWindow(folder)
    harness.setWindows([main, folder])

    const response = await harness.invoke(folder.webContents, { challenge: 'challenge-folder' }, FOLDER_URL) as any
    expect(response).toMatchObject({ ok: true, challenge: 'challenge-folder', webContentsId: 102, role: 'folder', windowId: 11 })
    expect(response.windows.map((item: any) => item.windowId)).toEqual([10, 11])
  })

  it('rejects a same-id different sender object through secureHandle', async () => {
    validation.configureSenderValidation({ isDev: true })
    const main = fakeWindow(10, 101)
    trust(main)
    const harness = createHarness()
    harness.attachWindow(main)
    harness.setWindows([main])

    const response = await harness.invoke({ ...main.webContents, isDestroyed: () => false }, { challenge: 'challenge-spoof' }) as any
    expect(response).toMatchObject({ ok: false, code: 'UNAUTHORIZED' })
    expect(harness.browserWindow.fromWebContents).not.toHaveBeenCalled()
  })

  it('rejects child frames and pages outside the registered application page', async () => {
    validation.configureSenderValidation({ isDev: true })
    const main = fakeWindow(10, 101)
    trust(main)
    const harness = createHarness()
    harness.attachWindow(main)
    harness.setWindows([main])

    const childFrame = await harness.invoke(main.webContents, { challenge: 'challenge-frame' }, MAIN_URL, {}) as any
    const badPage = await harness.invoke(main.webContents, { challenge: 'challenge-page' }, 'http://example.invalid/') as any
    expect(childFrame).toMatchObject({ ok: false, code: 'UNAUTHORIZED' })
    expect(badPage).toMatchObject({ ok: false, code: 'UNAUTHORIZED' })
    expect(harness.browserWindow.fromWebContents).not.toHaveBeenCalled()
  })

  it('rejects a trusted but disallowed video role', async () => {
    validation.configureSenderValidation({ isDev: true })
    const video = fakeWindow(12, 112)
    trust(video, 'video')
    const harness = createHarness()
    harness.attachWindow(video)
    harness.setWindows([video])

    const response = await harness.invoke(video.webContents, { challenge: 'challenge-role' }, 'file:///C:/round23/video-player.html') as any
    expect(response).toMatchObject({ ok: false, code: 'UNAUTHORIZED' })
    expect(harness.browserWindow.fromWebContents).not.toHaveBeenCalled()
  })

  it('fails closed for invalid challenge shape and a destroyed sender or owner', async () => {
    validation.configureSenderValidation({ isDev: true })
    const main = fakeWindow(10, 101)
    trust(main)
    const harness = createHarness()
    harness.attachWindow(main)
    harness.setWindows([main])

    expect(await harness.invoke(main.webContents, { challenge: '' })).toMatchObject({ ok: false, code: 'INVALID_CHALLENGE' })
    main.webContents.setDestroyed(true)
    expect(await harness.invoke(main.webContents, { challenge: 'challenge-dead-sender' })).toMatchObject({ ok: false, code: 'NATIVE_WINDOW_WITNESS_UNAVAILABLE' })
    main.webContents.setDestroyed(false)
    main.setDestroyed(true)
    expect(await harness.invoke(main.webContents, { challenge: 'challenge-dead-owner' })).toMatchObject({ ok: false, code: 'NATIVE_WINDOW_WITNESS_UNAVAILABLE' })
  })

  it('fails closed when owner mapping, full membership, or any window member is invalid', async () => {
    validation.configureSenderValidation({ isDev: true })
    const main = fakeWindow(10, 101)
    trust(main)
    const harness = createHarness()
    harness.attachWindow(main)
    harness.setWindows([])
    expect(await harness.invoke(main.webContents, { challenge: 'challenge-missing-owner' })).toMatchObject({ ok: false, code: 'NATIVE_WINDOW_WITNESS_UNAVAILABLE' })

    const other = fakeWindow(11, 102)
    harness.attachWindow(other)
    harness.setWindows([main, other])
    expect(await harness.invoke(main.webContents, { challenge: 'challenge-unknown-window' })).toMatchObject({ ok: false, code: 'NATIVE_WINDOW_WITNESS_UNAVAILABLE' })

    trust(other, 'folder')
    other.setDestroyed(true)
    expect(await harness.invoke(main.webContents, { challenge: 'challenge-destroyed-window' })).toMatchObject({ ok: false, code: 'NATIVE_WINDOW_WITNESS_UNAVAILABLE' })

    other.setDestroyed(false)
    other.id = undefined as any
    expect(await harness.invoke(main.webContents, { challenge: 'challenge-missing-window-id' })).toMatchObject({ ok: false, code: 'NATIVE_WINDOW_WITNESS_UNAVAILABLE' })
  })

  it('fails closed for a mismatched fromWebContents owner or duplicate native IDs', async () => {
    validation.configureSenderValidation({ isDev: true })
    const main = fakeWindow(10, 101)
    const other = fakeWindow(11, 102)
    trust(main)
    trust(other, 'folder')
    const harness = createHarness()
    harness.attachWindow(main)
    harness.attachWindow(other)
    harness.setWindows([main, other])
    harness.browserWindow.fromWebContents.mockReturnValue(other)
    expect(await harness.invoke(main.webContents, { challenge: 'challenge-wrong-owner' })).toMatchObject({ ok: false, code: 'NATIVE_WINDOW_WITNESS_UNAVAILABLE' })

    harness.browserWindow.fromWebContents.mockReturnValue(main)
    const duplicate = fakeWindow(10, 103)
    trust(duplicate, 'folder')
    harness.attachWindow(duplicate)
    harness.setWindows([main, duplicate])
    expect(await harness.invoke(main.webContents, { challenge: 'challenge-duplicate-id' })).toMatchObject({ ok: false, code: 'NATIVE_WINDOW_WITNESS_UNAVAILABLE' })
  })

  it('records complete window sets and gives a closed/reopened object a fresh instance token', async () => {
    validation.configureSenderValidation({ isDev: true })
    const main = fakeWindow(10, 101)
    trust(main)
    const harness = createHarness()
    harness.attachWindow(main)
    harness.setWindows([main])
    const before = await harness.invoke(main.webContents, { challenge: 'challenge-before' }) as any

    const firstFolder = fakeWindow(11, 102)
    trust(firstFolder, 'folder')
    harness.attachWindow(firstFolder)
    harness.setWindows([main, firstFolder])
    const opened = await harness.invoke(firstFolder.webContents, { challenge: 'challenge-open' }, FOLDER_URL) as any
    harness.setWindows([main])
    const afterClose = await harness.invoke(main.webContents, { challenge: 'challenge-close' }) as any
    trusted.unregisterTrustedWebContents(firstFolder.webContents)

    const reopenedFolder = fakeWindow(11, 103)
    trust(reopenedFolder, 'folder')
    harness.attachWindow(reopenedFolder)
    harness.setWindows([main, reopenedFolder])
    const reopened = await harness.invoke(reopenedFolder.webContents, { challenge: 'challenge-reopen' }, FOLDER_URL) as any

    expect(before.windows.map((item: any) => item.windowId)).toEqual([10])
    expect(opened.windows.map((item: any) => item.windowId)).toEqual([10, 11])
    expect(afterClose.windows.map((item: any) => item.windowId)).toEqual([10])
    expect(reopened.windows.map((item: any) => item.windowId)).toEqual([10, 11])
    expect(afterClose.windows[0].instanceToken).toBe(before.windows[0].instanceToken)
    expect(reopened.instanceToken).not.toBe(opened.instanceToken)
    expect(reopened.webContentsId).not.toBe(opened.webContentsId)
  })
})

describe('runner target-owned witness contract', () => {
  it('records received challenge, role, and window-set contradictions as FAIL in both real check families', async () => {
    const target = { id: 'r2-target', type: 'page', url: FOLDER_URL, webSocketDebuggerUrl: 'ws://target/r2' }
    const scenarios = [
      { challenge: 'r2-challenge', response: validResponse({ challenge: 'wrong-challenge' }), checks: ['folder-default-tab-lifecycle', 'folder-default-tab-no-browserwindow'] },
      { challenge: 'r2-challenge', response: validResponse({ role: 'folder' }), checks: ['folder-default-tab-lifecycle', 'folder-default-tab-no-browserwindow'] },
      { challenge: 'r2-challenge', response: validResponse({ windows: [{ windowId: '11', instanceToken: 'not-the-owner' }] }), checks: ['folder-explicit-window-route-content', 'folder-explicit-window-independent-close', 'folder-explicit-window-reopen'] },
    ]
    const recordedStatuses: string[] = []
    for (const scenario of scenarios) {
      const witness = await runner.readRound23NativeWindowWitness({ evaluate: vi.fn().mockResolvedValue(scenario.response) }, target, 'main', {
        challenge: scenario.challenge,
        listCdpTargets: vi.fn().mockResolvedValue([target]),
      })
      expect(witness.complete).toBe(false)
      expect(witness.responseObserved).toBe(true)
      const evidenceStatus = runner.evaluateRound23NativeWindowWitnessCheckStatus([witness])
      expect(evidenceStatus).toBe('FAIL')
      for (const checkId of scenario.checks) {
        const recorder = runner.createRecorder('round23-r2-controlled-reproduction')
        const phase = recorder.phase('folder-window-and-inline')
        phase.check(checkId, 'controlled native-window witness classification reproduction', false, evidenceStatus ? { status: evidenceStatus } : {})
        recordedStatuses.push(recorder.results.phases[0].checks[0].status)
      }
    }
    expect(recordedStatuses).toEqual(Array(scenarios.reduce((total, item) => total + item.checks.length, 0)).fill('FAIL'))
  })

  it('keeps missing API and transport results NOT VERIFIED, while valid witnesses with failed lifecycle evidence remain FAIL', async () => {
    const target = { id: 'r2-target', type: 'page', url: FOLDER_URL, webSocketDebuggerUrl: 'ws://target/r2' }
    const witness = await runner.readRound23NativeWindowWitness({ evaluate: vi.fn().mockResolvedValue(null) }, target, 'main', {
      challenge: 'r2-challenge',
      listCdpTargets: vi.fn().mockResolvedValue([target]),
    })
    expect(witness.complete).toBe(false)
    expect(witness.responseObserved).toBe(false)
    const evidenceStatus = runner.evaluateRound23NativeWindowWitnessCheckStatus([witness])
    expect(evidenceStatus).toBe('NOT VERIFIED')
    const recorder = runner.createRecorder('round23-r2-missing-api-reproduction')
    const phase = recorder.phase('folder-window-and-inline')
    phase.check('folder-default-tab-lifecycle', 'missing witness API remains unavailable', false, evidenceStatus ? { status: evidenceStatus } : {})
    expect(recorder.results.phases[0].checks[0].status).toBe('NOT VERIFIED')

    const transportFailure = await runner.readRound23NativeWindowWitness({ evaluate: vi.fn().mockRejectedValue(new Error('controlled transport failure')) }, target, 'main', {
      challenge: 'r2-challenge',
      listCdpTargets: vi.fn().mockResolvedValue([target]),
    })
    expect(transportFailure.responseObserved).toBe(false)
    expect(runner.evaluateRound23NativeWindowWitnessCheckStatus([transportFailure])).toBe('NOT VERIFIED')

    const completeWitness = await runner.readRound23NativeWindowWitness({ evaluate: vi.fn().mockResolvedValue(validResponse({ challenge: 'r2-challenge' })) }, target, 'main', {
      challenge: 'r2-challenge',
      listCdpTargets: vi.fn().mockResolvedValue([target]),
    })
    expect(completeWitness.complete).toBe(true)
    const completeFolderWitness = await runner.readRound23NativeWindowWitness({ evaluate: vi.fn().mockResolvedValue(validResponse({
      challenge: 'r2-folder-challenge', role: 'folder', webContentsId: 102, windowId: '11', instanceToken: 'folder-1',
      windows: [{ windowId: '10', instanceToken: 'native-window-1' }, { windowId: '11', instanceToken: 'folder-1' }],
    })) }, target, 'folder', {
      challenge: 'r2-folder-challenge',
      listCdpTargets: vi.fn().mockResolvedValue([target]),
    })
    expect(completeFolderWitness.complete).toBe(true)
    const completeWitnessStatus = runner.evaluateRound23NativeWindowWitnessCheckStatus([completeWitness, completeFolderWitness])
    expect(completeWitnessStatus).toBeNull()
    const sequence = {
      main: { windowId: '10', instanceToken: 'native-window-1', webContentsId: 101, role: 'main', targetId: 'main-target' },
      before: [{ windowId: '10', instanceToken: 'native-window-1' }],
      open: { owner: { windowId: '11', instanceToken: 'folder-1', webContentsId: 102, role: 'folder' }, windows: [{ windowId: '10', instanceToken: 'native-window-1' }, { windowId: '11', instanceToken: 'folder-1' }], targetId: 'folder-target-1', witnessValid: false },
      close: [{ windowId: '10', instanceToken: 'native-window-1' }],
      reopen: { owner: { windowId: '11', instanceToken: 'folder-2', webContentsId: 103, role: 'folder' }, windows: [{ windowId: '10', instanceToken: 'native-window-1' }, { windowId: '11', instanceToken: 'folder-2' }], targetId: 'folder-target-2', witnessValid: true },
    }
    const lifecycle = runner.evaluateRound23NativeWindowSequence(sequence)
    expect(lifecycle.pass).toBe(false)
    const lifecycleRecorder = runner.createRecorder('round23-r2-complete-witness-lifecycle-failure')
    const lifecyclePhase = lifecycleRecorder.phase('folder-window-and-inline')
    lifecyclePhase.check('folder-explicit-window-reopen', 'complete witnesses do not mask a failed identity sequence', lifecycle.pass, completeWitnessStatus ? { status: completeWitnessStatus } : { sequence })
    expect(lifecycleRecorder.results.phases[0].checks[0].status).toBe('FAIL')
  })

  it('rejects missing, mismatched, stale, duplicate, or malformed window identity data', () => {
    expect(runner.evaluateRound23NativeWindowWitness(validResponse(), 'round23-challenge-1', 'main').pass).toBe(true)
    expect(runner.evaluateRound23NativeWindowWitness(validResponse(), 'other-challenge', 'main').pass).toBe(false)
    expect(runner.evaluateRound23NativeWindowWitness(validResponse({ role: 'folder' }), 'round23-challenge-1', 'main').pass).toBe(false)
    expect(runner.evaluateRound23NativeWindowWitness(validResponse({ windows: [{ windowId: '10', instanceToken: 'a' }, { windowId: '10', instanceToken: 'b' }] }), 'round23-challenge-1', 'main').pass).toBe(false)
    expect(runner.evaluateRound23NativeWindowWitness(validResponse({ windows: [{ windowId: '10', instanceToken: 'other' }] }), 'round23-challenge-1', 'main').pass).toBe(false)
    expect(runner.evaluateRound23NativeWindowWitness({ ok: false, code: 'UNAUTHORIZED' }, 'round23-challenge-1', 'main').pass).toBe(false)
  })

  it('fails closed if the selected target is replaced while its own challenge is pending', async () => {
    const target = { id: 'folder-target-1', type: 'page', url: FOLDER_URL, webSocketDebuggerUrl: 'ws://target/first' }
    const replacement = { ...target, webSocketDebuggerUrl: 'ws://target/replaced' }
    const cdp = { evaluate: vi.fn().mockResolvedValue(validResponse({ challenge: 'target-challenge' })), send: vi.fn() }
    const listCdpTargets = vi.fn().mockResolvedValueOnce([target]).mockResolvedValueOnce([replacement])

    const result = await runner.readRound23NativeWindowWitness(cdp, target, 'folder', {
      challenge: 'target-challenge',
      debugPort: 9222,
      listCdpTargets,
    })
    expect(result.complete).toBe(false)
    expect(runner.evaluateRound23NativeWindowWitnessCheckStatus([result])).toBe('NOT VERIFIED')
    expect(result.reasons).toContain('target-changed-during-witness')
    expect(cdp.evaluate).toHaveBeenCalledTimes(1)
    expect(cdp.send).not.toHaveBeenCalled()
    expect(cdp.evaluate.mock.calls[0][0]).toContain('round23NativeWindowWitness')
    expect(cdp.evaluate.mock.calls[0][0]).not.toContain('Browser.getWindowForTarget')
  })

  it('accepts only the selected target evaluation response and its exact challenge echo', async () => {
    const target = { id: 'folder-target-1', type: 'page', url: FOLDER_URL, webSocketDebuggerUrl: 'ws://target/current' }
    const response = validResponse({ challenge: 'direct-target-challenge', role: 'folder', webContentsId: 102, windowId: '11', instanceToken: 'folder-1', windows: [{ windowId: '10', instanceToken: 'main-1' }, { windowId: '11', instanceToken: 'folder-1' }] })
    const cdp = { evaluate: vi.fn().mockResolvedValue(response), send: vi.fn() }
    const listCdpTargets = vi.fn().mockResolvedValue([target])

    const result = await runner.readRound23NativeWindowWitness(cdp, target, 'folder', {
      challenge: 'direct-target-challenge',
      debugPort: 9222,
      listCdpTargets,
    })
    expect(result.complete).toBe(true)
    expect(result.targetId).toBe(target.id)
    expect(result.targetEvaluationCount).toBe(1)
    expect(result.challenge).toBe('direct-target-challenge')
    expect(cdp.evaluate).toHaveBeenCalledTimes(1)
    expect(cdp.send).not.toHaveBeenCalled()
  })

  it('requires the exact main/folder identity sequence and rejects duplicate route operation IDs', () => {
    const main = { windowId: '10', instanceToken: 'main-1', webContentsId: 101, role: 'main', targetId: 'main-target' }
    const firstFolder = { windowId: '11', instanceToken: 'folder-1', webContentsId: 102, role: 'folder' }
    const reopenedFolder = { windowId: '11', instanceToken: 'folder-2', webContentsId: 103, role: 'folder' }
    const evidence = {
      main,
      before: [{ windowId: main.windowId, instanceToken: main.instanceToken }],
      open: { owner: firstFolder, windows: [{ windowId: main.windowId, instanceToken: main.instanceToken }, { windowId: firstFolder.windowId, instanceToken: firstFolder.instanceToken }], targetId: 'target-folder-1', witnessValid: true },
      close: [{ windowId: main.windowId, instanceToken: main.instanceToken }],
      reopen: { owner: reopenedFolder, windows: [{ windowId: main.windowId, instanceToken: main.instanceToken }, { windowId: reopenedFolder.windowId, instanceToken: reopenedFolder.instanceToken }], targetId: 'target-folder-2', witnessValid: true },
    }
    expect(runner.evaluateRound23NativeWindowSequence(evidence).pass).toBe(true)
    expect(runner.evaluateRound23NativeWindowSequence({ ...evidence, reopen: { ...evidence.reopen, owner: firstFolder } }).pass).toBe(false)
    expect(runner.round23FolderTabRouteIdentity('#/tab/folder/r23root?pageId=games&pageId=games&tabId=folder-tab-1&opId=1&phase=activation')).toBeNull()
    expect(runner.round23FolderTabRouteIdentity('#/tab/folder/r23root?pageId=games&tabId=folder-tab-1&opId=1&opId=2&phase=activation')).toBeNull()
  })

  it('forces the formal Electron child to opt into exactly the smoke-only witness profile', () => {
    const launch = runner.buildFormalElectronLaunchContract({ GRM_ROUND23_NATIVE_WINDOW_WITNESS: '0', GRM_SMOKE_TEST: '0' }, {
      tempRoot: 'C:\\temp\\round23-owned',
      rootOwnershipToken: 'root-token',
      runId: 'run-1',
    })
    expect(launch.electronEnv.GRM_SMOKE_TEST).toBe('1')
    expect(launch.electronEnv.GRM_ROUND23_NATIVE_WINDOW_WITNESS).toBe('1')
  })
})
