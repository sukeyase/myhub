import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as crypto from 'node:crypto'

const require = createRequire(import.meta.url)
const runner = require('../../scripts/round23-brand-mark-visual.cjs') as any
const fsCommonJs = require('node:fs') as typeof fs
const ownedTempRoots: string[] = []

function makeTempRoot(): string {
  const root = fs.mkdtempSync(join(tmpdir(), 'grm-brand-r5-owned-'))
  ownedTempRoots.push(root)
  return root
}

function measurementFor(cell: any): Record<string, any> {
  const imagePath = cell.state === 'click-to-hide' ? '/app-icon.png'
    : (cell.state === 'request-failure-fallback' ? '/app-mark-generic.svg' : cell.expectedMarkPath)
  const srcAttribute = cell.state === 'click-to-hide' ? './app-icon.png'
    : (cell.state === 'request-failure-fallback' ? './app-mark-generic.svg' : cell.expectedMarkPath)
  const interaction: Record<string, any> = { verified: true }
  if (cell.state === 'focus-visible') Object.assign(interaction, { activeElementIsButton: true, focusVisible: true })
  if (cell.state === 'hover') Object.assign(interaction, { pointerHoveredButton: true, activeElementPreserved: true })
  if (cell.state === 'click-to-hide') Object.assign(interaction, { titlePreserved: true })
  if (cell.state === 'request-failure-fallback') Object.assign(interaction, { exactRequestFailed: true, requestUrl: runner.APP_ORIGIN + cell.expectedMarkPath })
  return {
    schemaVersion: 1,
    runner: runner.RUNNER_ID,
    cell: { id: cell.id, theme: cell.theme, viewport: cell.viewport, state: cell.state, expectedMarkPath: cell.expectedMarkPath },
    origin: runner.APP_ORIGIN,
    theme: { dataTheme: cell.theme, dataThemePack: cell.theme },
    image: {
      srcAttribute,
      currentSrc: runner.APP_ORIGIN + imagePath,
      complete: true,
      naturalWidth: 64,
      naturalHeight: 64,
      rect: { x: 18, y: 14, width: 64, height: 64 },
      style: { objectFit: 'contain', borderRadius: '0px', clipPath: 'none', mask: 'none', filter: 'none', boxShadow: 'none' },
    },
    button: {
      rect: { x: 14, y: 10, width: 72, height: 72 },
      ariaLabel: '藏经阁',
      style: { outlineStyle: 'none', outlineWidth: '0px', outlineOffset: '0px', transform: 'none', filter: 'none', boxShadow: 'none' },
    },
    host: { rect: { x: 0, y: 0, width: 100, height: 92 } },
    title: { text: '藏经阁' },
    viewport: { innerWidth: cell.viewport.width, innerHeight: cell.viewport.height, devicePixelRatio: 1 },
    nativeWindowBounds: { handle: 4096, processId: 100, x: 0, y: 0, width: 1120, height: 940, title: 'GreenResourcesManager' },
    osDisplayScale: 1,
    centers: { imageButtonDelta: { x: 0, y: 0 }, buttonHostDelta: { x: 0, y: 0 } },
    ancestorStyles: [{ overflowX: 'visible', overflowY: 'visible', clipPath: 'none', mask: 'none', filter: 'none', boxShadow: 'none' }],
    alpha: {
      width: 64,
      height: 64,
      bounds: { left: 4, top: 5, right: 59, bottom: 58, width: 56, height: 54 },
      transparentMargins: { left: 4, top: 5, right: 4, bottom: 5 },
      transparentPixels: 2000,
      nonTransparentPixels: 2096,
      transparentPixelRatio: 2000 / 4096,
      centroid: { x: 31.8, y: 32.2 },
      opticalCenterDelta: { x: -0.2, y: 0.2 },
    },
    interactions: { [cell.state]: interaction },
  }
}

function sequenceOps(options: { events?: string[]; failMeasurementAt?: number; pngExists?: () => boolean } = {}) {
  const events = options.events || []
  let viewport = runner.VIEWPORTS[0]
  let measurements = 0
  return {
    events,
    openSettingsThroughNavigation: async () => { events.push('settings-open') },
    selectThemeThroughSettings: async (theme: string) => { events.push('theme-select:' + theme) },
    verifyTheme: async (theme: string) => {
      events.push('theme-verify:' + theme)
      return { dataTheme: theme, dataThemePack: theme, selectedValue: theme }
    },
    setNativeViewport: async (target: any) => { viewport = target; events.push('viewport:' + target.width) },
    readViewport: async () => ({ innerWidth: viewport.width, innerHeight: viewport.height, devicePixelRatio: 1 }),
    reloadRenderer: async () => { events.push('reload') },
    reachBrandButtonByKeyboard: async () => { events.push('focus-keyboard') },
    hoverBrandButtonWithoutFocusChange: async () => { events.push('hover-pointer') },
    clickBrandButtonOnce: async () => { events.push('click-production-button') },
    failExactAppMarkRequest: async (cell: any) => { events.push('fetch-fail:' + cell.id) },
    measureCell: async (cell: any) => {
      events.push('measure:' + cell.id)
      measurements += 1
      if (options.failMeasurementAt === measurements) throw new Error('synthetic first mismatch')
      return measurementFor(cell)
    },
    writeCapture: async (cell: any) => {
      events.push('write:' + cell.id)
      return { id: cell.id, screenshot: cell.id + '.png', manifest: cell.id + '.json' }
    },
    restoreRenderer: async () => { events.push('restore-renderer') },
  }
}

afterEach(() => {
  for (const root of ownedTempRoots.splice(0).reverse()) {
    if (fs.existsSync(root)) fs.rmSync(root, { recursive: true, force: false })
  }
  vi.restoreAllMocks()
})

describe('Round 23 brand-mark visual harness plan and safety contract', () => {
  it('keeps ordinary and compile-only invocation inert', async () => {
    const run = vi.fn(async () => ({ status: 'should-not-run' }))
    const disabled = await runner.dispatchInvocation([], { run })
    const compile = await runner.dispatchInvocation(['--compile-only'], { run })
    expect(disabled).toMatchObject({ status: 'disabled', enabledByDefault: false, sideEffects: [] })
    expect(compile.status).toBe('compile-only')
    expect(compile.plan.matrix).toHaveLength(30)
    expect(run).not.toHaveBeenCalled()
  })

  it('accepts only project direct-child session names through the pure parser', () => {
    const sessionRoot = join(runner.WORKSPACES_ROOT, 'brand-mark-runtime-r10-20260921')
    const parsed = runner.parseInvocation([runner.RUN_FLAG, runner.SESSION_ROOT_FLAG, sessionRoot])
    expect(parsed).toMatchObject({ status: 'run', sessionRoot })
    const parseRoot = (root: string) => runner.parseInvocation([runner.RUN_FLAG, runner.SESSION_ROOT_FLAG, root])
    const invalidRoots = [
      runner.WORKSPACES_ROOT,
      join(runner.WORKSPACES_ROOT, 'nested', 'brand-mark-runtime-r10-20260921'),
      runner.WORKSPACES_ROOT + '\\..\\brand-mark-runtime-r10-20260921',
      resolve(runner.WORKSPACES_ROOT, '..', 'brand-mark-runtime-r10-20260921'),
      resolve(runner.PROJECT_ROOT, '..', 'brand-mark-runtime-r10-20260921'),
      join(runner.WORKSPACES_ROOT + '-backup', 'brand-mark-runtime-r10-20260921'),
      join(runner.WORKSPACES_ROOT, 'xbrand-mark-runtime-r10-20260921'),
      join(runner.WORKSPACES_ROOT, 'brand-mark-runtime-r10-20260921-suffix'),
      join(runner.WORKSPACES_ROOT, 'brand-mark-runtime-20260921'),
      join(runner.WORKSPACES_ROOT, 'brand-mark-runtime-r0-20260921'),
      join(runner.WORKSPACES_ROOT, 'brand-mark-runtime-r10-2026092'),
      join(runner.WORKSPACES_ROOT, 'brand-mark-runtime-r10-2026x921'),
      'relative-session',
    ]
    for (const invalidRoot of invalidRoots) expect(parseRoot(invalidRoot).status).toBe('refused')

    const outsideWorkspace = join(runner.PROJECT_ROOT, '..', 'outside-project', '.grm-workspaces')
    expect(() => runner.validateSessionRootRequest(
      join(outsideWorkspace, 'brand-mark-runtime-r10-20260921'),
      { projectRoot: runner.PROJECT_ROOT, workspaceRoot: outsideWorkspace },
    )).toThrow(/direct child/u)
  })

  it('pins the accepted R3 files and the owned Electron, launcher, and native runtime', () => {
    const plan = runner.createCompilePlan()
    expect(runner.validateCompilePlan(plan)).toBe(true)
    const alternateRoot = join(runner.WORKSPACES_ROOT, 'brand-mark-runtime-r11-20260922')
    const alternatePlan = {
      ...plan,
      activation: { ...plan.activation, sessionRoot: alternateRoot },
      sessionLayout: {
        root: alternateRoot,
        dataRoot: join(alternateRoot, 'data-root'),
        saveData: join(alternateRoot, 'data-root', 'SaveData'),
        profile: join(alternateRoot, 'profile'),
        evidence: join(alternateRoot, 'evidence'),
      },
    }
    expect(runner.validateCompilePlan(alternatePlan)).toBe(true)
    expect(plan.acceptedBrandSourceAndOwnedAnchors).toHaveLength(12)
    expect(plan.acceptedOwnedRuntimeAnchors.map((item: any) => item.file)).toEqual(expect.arrayContaining([
      'node_modules/electron/dist/electron.exe',
      'scripts/electron-dev.cjs',
      'node_modules/better-sqlite3/build/Release/better_sqlite3.node',
    ]))
    expect(plan.acceptedOwnedRuntimeAnchors).toContainEqual({
      file: 'scripts/round23-electron-accept.cjs',
      bytes: 91835,
      sha256: 'DA3E3F5EC4C319B65D1F67C75E9413EE14EA9350E6F473102EA490D6E9588C51',
    })
    expect(plan.sessionLayout.root).toBe(runner.SAMPLE_SESSION_ROOT)
  })

  it('verifies anchor hashes with an injected owned temporary source tree', () => {
    const root = makeTempRoot()
    const fixture = Buffer.from('owned anchor fixture', 'utf8')
    fs.writeFileSync(join(root, 'anchor.bin'), fixture, { flag: 'wx' })
    const anchor = { file: 'anchor.bin', sha256: crypto.createHash('sha256').update(fixture).digest('hex').toUpperCase(), bytes: fixture.length }
    expect(runner.verifyAnchorSet(root, [anchor])).toHaveLength(1)
    expect(() => runner.verifyAnchorSet(root, [{ ...anchor, sha256: '0'.repeat(64) }])).toThrow(/hash mismatch/u)
  })

  it('keeps lstat, reparse, and absent checks without creating a session', () => {
    const sessionRoot = runner.SAMPLE_SESSION_ROOT
    const legacyR8Root = join(runner.WORKSPACES_ROOT, 'brand-mark-runtime-r4-20260921')
    const sessionKey = runner.pathKey(sessionRoot)
    const directoryStat = () => ({ isDirectory: () => true, isSymbolicLink: () => false, attributes: 0 })
    const missingFinalFs = {
      lstatSync: (target: string) => {
        if (runner.pathKey(target) === sessionKey) {
          const error: any = new Error('synthetic missing final component')
          error.code = 'ENOENT'
          throw error
        }
        return directoryStat()
      },
    }
    expect(runner.assertFreshSessionLocation(sessionRoot, { fsApi: missingFinalFs })).toMatchObject({ exists: false, sessionRoot })

    const existingFs = { lstatSync: () => directoryStat() }
    expect(() => runner.assertFreshSessionLocation(legacyR8Root, { fsApi: existingFs })).toThrow(/already exists/u)

    const reparseFs = {
      lstatSync: (target: string) => runner.pathKey(target) === sessionKey
        ? { isDirectory: () => true, isSymbolicLink: () => true, attributes: 0x400 }
        : directoryStat(),
    }
    expect(() => runner.assertFreshSessionLocation(sessionRoot, { fsApi: reparseFs })).toThrow(/symbolic link or reparse point/u)
  })

  it('probes only the fixed task ports and refuses occupied or unowned listeners', async () => {
    const probes: number[] = []
    await expect(runner.assertPortsAvailable([5173, 49268], async (port: number) => { probes.push(port); return true })).resolves.toBe(true)
    expect(probes).toEqual([5173, 49268])
    await expect(runner.assertPortsAvailable([5173, 49268], async (port: number) => port !== 49268)).rejects.toThrow(/49268/u)
    expect(() => runner.assertNoUnexpectedListeners([{ LocalAddress: '127.0.0.1', OwningProcess: 812 }], [811])).toThrow(/not owned/u)
    expect(() => runner.assertNoUnexpectedListeners([{ LocalAddress: '0.0.0.0', OwningProcess: 811 }], [811])).toThrow(/loopback/u)
    expect(() => runner.assertPortsReleased({ 5173: [], 49268: [{ LocalAddress: '127.0.0.1', OwningProcess: 812 }] })).toThrow(/49268/u)
  })

  it('builds a current-source strict-loopback launch contract with normal GPU and no smoke overrides', () => {
    const layout = { dataRoot: join(runner.SAMPLE_SESSION_ROOT, 'data-root'), profile: join(runner.SAMPLE_SESSION_ROOT, 'profile') }
    const contract = runner.buildLaunchContract(layout, { env: { PATH: 'owned-test-path', GRM_SMOKE_TEST: '1', ELECTRON_DISABLE_GPU: '1', GRM_TEMP_DATA_ROOT: 'old' } })
    expect(contract.vite.args).toEqual(expect.arrayContaining(['--host', '127.0.0.1', '--port', '5173', '--strictPort']))
    expect(contract.vite.cwd).toBe(runner.SOURCE_ROOT)
    expect(contract.electron.args).toEqual(expect.arrayContaining(['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=49268']))
    expect(contract.electron.gpu).toBe('normal-default')
    expect(contract.electron.smoke).toBe(false)
    expect(contract.env.NODE_ENV).toBe('development')
    expect(contract.env.GRM_TEMP_DATA_ROOT).toBe(layout.dataRoot)
    expect(contract.env.GRM_SMOKE_TEST).toBeUndefined()
    expect(contract.env.ELECTRON_DISABLE_GPU).toBeUndefined()
    expect(() => runner.guardRuntimeFlags([], { GRM_DISABLE_GPU: '1' }, 'win32')).toThrow(/GPU/u)
  })

  it('requires one exact loopback current-source page and rejects file, dist, wrong-host, wrong-port, and duplicate pages', () => {
    const valid = { id: 'owned-app', type: 'page', url: runner.APP_URL, webSocketDebuggerUrl: 'ws://127.0.0.1:49268/devtools/page/owned-app' }
    expect(runner.selectUniquePageTarget([{ id: 'browser', type: 'browser' }, valid])).toMatchObject({ id: 'owned-app', loopbackWebSocketUrl: valid.webSocketDebuggerUrl })
    const cases = [
      { ...valid, url: 'file:///C:/app/dist/index.html' },
      { ...valid, url: 'http://localhost:5173/dist/index.html' },
      { ...valid, url: 'http://127.0.0.1:5173/' },
      { ...valid, url: 'http://localhost:5174/' },
      { ...valid, webSocketDebuggerUrl: 'ws://127.0.0.1:49269/devtools/page/owned-app' },
      { ...valid, webSocketDebuggerUrl: 'ws://outside.example:49268/devtools/page/owned-app' },
    ]
    for (const target of cases) expect(() => runner.selectUniquePageTarget([target])).toThrow()
    expect(() => runner.selectUniquePageTarget([valid, { ...valid, id: 'duplicate' }])).toThrow(/exactly one page/u)
    expect(() => runner.findPairedDevToolsTarget([valid, { id: 'other-window', type: 'page', url: 'http://localhost:5173/other' }], valid)).toThrow(/unrelated/u)
  })

  it('maps only the DevTools frontend paired to the exact owned page', () => {
    const app = { id: 'owned-app', type: 'page', url: runner.APP_URL }
    const paired = { id: 'devtools-app', type: 'other', url: 'devtools://devtools/bundled/inspector.html?ws=127.0.0.1%3A49268%2Fdevtools%2Fpage%2Fowned-app' }
    expect(runner.findPairedDevToolsTarget([app, paired], app)).toEqual(paired)
    expect(() => runner.findPairedDevToolsTarget([app, { ...paired, url: 'devtools://devtools/bundled/inspector.html?ws=127.0.0.1%3A49268%2Fdevtools%2Fpage%2Fsomeone-else' }], app)).toThrow(/not paired/u)
    expect(() => runner.findPairedDevToolsTarget([app, { id: 'unrelated', type: 'other', url: 'about:blank' }], app)).toThrow(/unrelated/u)
  })

  it('maps a visible native window only to the app page or its paired DevTools surface', () => {
    const app = { Handle: 100, ProcessId: 10, Visible: true, Dpi: 96, Left: 0, Top: 0, Width: 400, Height: 300 }
    const devtools = { Handle: 200, ProcessId: 10, Visible: true, Dpi: 96, Left: 400, Top: 0, Width: 300, Height: 300 }
    const appBounds = { left: 0, top: 0, width: 400, height: 300 }
    const devtoolsBounds = { left: 400, top: 0, width: 300, height: 300 }
    expect(runner.mapOwnedNativeWindows([app], appBounds)).toMatchObject({ appWindow: app, devToolsWindow: null })
    expect(runner.mapOwnedNativeWindows([app, devtools], appBounds, devtoolsBounds)).toMatchObject({ appWindow: app, devToolsWindow: devtools })
    expect(() => runner.mapOwnedNativeWindows([app, { ...devtools, Handle: 300, Left: 900 }], appBounds, devtoolsBounds)).toThrow(/unrelated visible/u)
    expect(() => runner.mapOwnedNativeWindows([app, devtools], appBounds)).toThrow(/unrelated visible/u)
  })

  it('contains every A/B/D by viewport and state exactly once in deterministic order', () => {
    const matrix = runner.buildVisualMatrix()
    expect(runner.validateVisualMatrix(matrix)).toBe(true)
    expect(matrix).toHaveLength(3 * 2 * 5)
    expect(new Set(matrix.map((cell: any) => cell.id)).size).toBe(30)
    for (const theme of ['a', 'b', 'd']) {
      for (const viewport of [{ width: 1100, height: 900 }, { width: 800, height: 900 }]) {
        const pair = matrix.filter((cell: any) => cell.theme === theme && cell.viewport.width === viewport.width)
        expect(pair.map((cell: any) => cell.state)).toEqual(runner.STATES)
      }
    }
    const duplicate = matrix.slice()
    duplicate[1] = duplicate[0]
    expect(() => runner.validateVisualMatrix(duplicate)).toThrow(/deterministic|duplicate/u)
  })

  it('selects themes through Settings before capturing each viewport state in production order', async () => {
    const ops = sequenceOps()
    const result = await runner.runVisualSequence(ops)
    expect(result).toMatchObject({ status: 'visual-evidence-captured', matrixCells: 30 })
    expect(new Set(result.captures).size).toBe(30)
    expect(result.captures).toEqual(runner.buildVisualMatrix().map((cell: any) => cell.id))
    for (const theme of runner.THEMES) {
      const select = ops.events.indexOf('theme-select:' + theme)
      const verify = ops.events.indexOf('theme-verify:' + theme)
      const firstCapture = ops.events.indexOf('write:' + theme + '-1100x900-baseline')
      expect(select).toBeGreaterThanOrEqual(0)
      expect(ops.events[select - 1]).toBe('settings-open')
      expect(verify).toBeGreaterThan(select)
      expect(firstCapture).toBeGreaterThan(verify)
    }
    expect(ops.events.filter((event: string) => event.startsWith('fetch-fail:'))).toHaveLength(6)
    expect(ops.events.filter((event: string) => event === 'click-production-button')).toHaveLength(6)
    expect(ops.events.filter((event: string) => event === 'focus-keyboard')).toHaveLength(6)
    expect(ops.events.filter((event: string) => event === 'hover-pointer')).toHaveLength(6)
  })

  it('validates loaded-asset geometry, alpha data, centering, and the 44px target', () => {
    const cell = runner.buildVisualMatrix().find((item: any) => item.state === 'baseline')
    const valid = measurementFor(cell)
    expect(runner.assertBrandMeasurement(valid, cell)).toBe(true)
    const undersized = JSON.parse(JSON.stringify(valid))
    undersized.button.rect.width = 43
    expect(() => runner.assertBrandMeasurement(undersized, cell)).toThrow(/44 CSS/u)
    const offCenter = JSON.parse(JSON.stringify(valid))
    offCenter.centers.buttonHostDelta.x = 1.1
    expect(() => runner.assertBrandMeasurement(offCenter, cell)).toThrow(/one CSS pixel/u)
    const missingAlpha = JSON.parse(JSON.stringify(valid))
    delete missingAlpha.alpha.centroid
    expect(() => runner.assertBrandMeasurement(missingAlpha, cell)).toThrow(/alpha/u)
  })

  it('validates keyboard, pointer, click, and exact-request fallback evidence separately', () => {
    const cells = runner.buildVisualMatrix()
    for (const state of ['focus-visible', 'hover', 'click-to-hide', 'request-failure-fallback']) {
      const cell = cells.find((item: any) => item.state === state)
      expect(runner.assertBrandMeasurement(measurementFor(cell), cell)).toBe(true)
    }
    const focusCell = cells.find((item: any) => item.state === 'focus-visible')
    const falseFocus = measurementFor(focusCell)
    falseFocus.interactions['focus-visible'].activeElementIsButton = false
    expect(() => runner.assertBrandMeasurement(falseFocus, focusCell)).toThrow(/keyboard/u)
    const fallbackCell = cells.find((item: any) => item.state === 'request-failure-fallback')
    const syntheticFallback = measurementFor(fallbackCell)
    syntheticFallback.interactions['request-failure-fallback'].exactRequestFailed = false
    expect(() => runner.assertBrandMeasurement(syntheticFallback, fallbackCell)).toThrow(/exact owned/u)
  })

  it('stops the matrix immediately at its first failed measurement', async () => {
    const ops = sequenceOps({ failMeasurementAt: 2 })
    await expect(runner.runVisualSequence(ops)).rejects.toThrow('synthetic first mismatch')
    expect(ops.events[ops.events.length - 1]).toBe('measure:a-1100x900-focus-visible')
    expect(ops.events).not.toContain('write:a-1100x900-focus-visible')
    expect(ops.events).not.toContain('hover-pointer')
  })

  it('attempts one failure screenshot, persists evidence before cleanup, and leaves its session intact', async () => {
    const root = makeTempRoot()
    const evidence = join(root, 'evidence')
    fs.mkdirSync(evidence)
    const events: string[] = []
    const error = await runner.runWithFailureBoundary({
      runActions: async () => { throw new Error('first visual mismatch') },
      canCaptureFailureScreenshot: true,
      stopTargetActions: async () => { events.push('stop') },
      captureFailureScreenshot: async () => { events.push('screenshot'); return { file: 'failure.png' } },
      persistFailure: async (_error: Error, proof: any) => {
        events.push('persist')
        fs.writeFileSync(join(evidence, 'failure.json'), JSON.stringify(proof), { flag: 'wx' })
      },
      cleanup: async () => {
        events.push('cleanup')
        expect(fs.existsSync(evidence)).toBe(true)
        expect(fs.existsSync(join(evidence, 'failure.json'))).toBe(true)
        return { status: 'fixture-only' }
      },
    }).then(() => null).catch((value: Error) => value)
    expect(error?.failureScreenshotAttempted).toBe(true)
    expect(events).toEqual(['stop', 'screenshot', 'persist', 'cleanup'])
    expect(fs.existsSync(evidence)).toBe(true)
  })

  it('durably flushes an atomic owner update without truncating its ordinary manifest', () => {
    const root = makeTempRoot()
    const ownerPath = join(root, 'run-owner.json')
    const runNonce = 'r9-durable-owner-fixture'
    const before = { runner: runner.RUNNER_ID, runNonce, sessionRoot: root, status: 'STARTING_SINGLE_RUN' }
    const after = { ...before, status: 'CLEANED' }
    fs.writeFileSync(ownerPath, JSON.stringify(before), { flag: 'wx' })

    const fsyncSpy = vi.spyOn(fsCommonJs, 'fsyncSync')
    runner.atomicUpdateOwner(ownerPath, after)

    expect(fsyncSpy).toHaveBeenCalledTimes(2)
    expect(JSON.parse(fs.readFileSync(ownerPath, 'utf8'))).toEqual(after)
    expect(fs.existsSync(ownerPath + '.' + runNonce + '.tmp')).toBe(false)
  })

  it('settles pre-start cleanup without children, validates ports, and never terminates a process', async () => {
    const root = makeTempRoot()
    const evidence = join(root, 'evidence')
    const ownerPath = join(evidence, 'run-owner.json')
    const owner = {
      runner: runner.RUNNER_ID,
      runNonce: 'r9-pre-start-cleanup-fixture',
      sessionRoot: root,
      status: 'STARTING_SINGLE_RUN',
      ownedProcesses: [],
    }
    fs.mkdirSync(evidence)
    fs.writeFileSync(ownerPath, JSON.stringify(owner), { flag: 'wx' })
    const processSnapshot = vi.fn(() => [{ ProcessId: 9001 }])
    const portProbes: number[] = []
    const waitForExit = vi.fn(async (predicate: () => boolean | Promise<boolean>) => predicate())
    const terminateRecordedProcess = vi.fn(async () => true)
    const state = { layout: { root, evidence, ownerManifest: ownerPath }, owner, children: {} }

    const result = await runner.cleanupOwnedRun(state, {
      queryProcessTable: processSnapshot,
      queryPortListeners: (port: number) => { portProbes.push(port); return [] },
      waitForExit,
      terminateRecordedProcess,
    })

    expect(waitForExit).not.toHaveBeenCalled()
    expect(terminateRecordedProcess).not.toHaveBeenCalled()
    expect(portProbes).toEqual(runner.TASK_PORTS)
    expect(result).toMatchObject({
      status: 'cleaned',
      portsReleased: runner.TASK_PORTS,
      sessionPreserved: true,
      evidencePreserved: true,
    })
    expect(owner.status).toBe('CLEANED')
    expect(JSON.parse(fs.readFileSync(ownerPath, 'utf8')).status).toBe('CLEANED')
    expect(fs.existsSync(ownerPath + '.' + owner.runNonce + '.tmp')).toBe(false)
    expect(fs.existsSync(evidence)).toBe(true)
  })

  it('refuses cleanup of an unrecorded or identity-changed PID', () => {
    const recorded = [{ pid: 41, parentPid: 2, executablePath: 'C:\\owned\\electron.exe', commandLine: 'electron --owned-profile', creationDate: '2026-09-21T01:00:00.000Z', owned: true }]
    const same = [{ ProcessId: 41, ParentProcessId: 2, ExecutablePath: 'c:\\owned\\electron.exe', CommandLine: 'electron --owned-profile', CreationDate: '2026-09-21T01:00:00.000Z' }]
    expect(runner.assertOwnedCleanupCandidates(recorded, same, [41])).toEqual([41])
    expect(() => runner.assertOwnedCleanupCandidates(recorded, same, [42])).toThrow(/not both recorded/u)
    expect(() => runner.assertOwnedCleanupCandidates(recorded, [{ ...same[0], CommandLine: 'different process' }], [41])).toThrow(/identity changed/u)
  })

  it('never removes the session or evidence directory', async () => {
    const root = makeTempRoot()
    const evidence = join(root, 'evidence')
    fs.mkdirSync(evidence)
    const source = fs.readFileSync(resolve(process.cwd(), 'scripts/round23-brand-mark-visual.cjs'), 'utf8')
    expect(source).not.toMatch(/(?:fs|fsApi)\.(?:rmSync|rmdirSync|unlinkSync)\s*\(/u)
    await runner.runWithFailureBoundary({
      runActions: async () => { throw new Error('preserve evidence fixture') },
      canCaptureFailureScreenshot: false,
      persistFailure: async () => { fs.writeFileSync(join(evidence, 'failure.json'), '{}', { flag: 'wx' }) },
      cleanup: async () => ({ status: 'left in place' }),
    }).catch(() => undefined)
    expect(fs.existsSync(root)).toBe(true)
    expect(fs.existsSync(evidence)).toBe(true)
    expect(fs.existsSync(join(evidence, 'failure.json'))).toBe(true)
  })
})
