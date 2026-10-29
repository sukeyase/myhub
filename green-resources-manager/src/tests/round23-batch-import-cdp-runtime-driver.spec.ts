import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { runInNewContext } from 'node:vm'
import { Window, type HTMLElement as HappyHTMLElement } from 'happy-dom'

const requireFromSpec = createRequire(import.meta.url)
const childProcess = requireFromSpec('node:child_process') as typeof import('node:child_process')
const runner = requireFromSpec('../../scripts/round23-electron-accept.cjs') as any
const fixturePreload = requireFromSpec('../../scripts/round23-batch-import-dialog-fixture-preload.cjs') as any
const FIXTURE_NAMES = ['r8-novel-a.txt', 'r8-novel-b.txt', 'r8-novel-c.txt']
const ESBUILD_HELPER_FIXTURE_VERSION = '0.21.5'
const temporaryParents: string[] = []
const ownedRunnerRoots: Array<{ tempRoot: string; cleanup: () => boolean }> = []
const ownedWindows: Window[] = []
let driver: any

// These retain the integrated-entry assertions; a synthetic classifier is not Windows runtime proof.
const itWindows = it.skipIf(process.platform !== 'win32')
if (process.platform !== 'win32') console.info('[R15 Windows entry] NOT RUN: 12 integrated-entry/child cases and 1 Windows path-policy case; see docs/harness-platform-boundaries.md')

// Load the canonical, unmodified implementation with a test-only export appendix.
// No production guard, entrypoint, dependency or process identity is rewritten.
function getPortableOutputHelpers() {
  const filename = requireFromSpec.resolve('../../scripts/round23-batch-import-cdp-runtime-driver.cjs')
  const canonical = path.join(sourceProjectRoot(), 'scripts', 'round23-batch-import-cdp-runtime-driver.cjs')
  if (filename !== canonical || fs.realpathSync(filename) !== canonical) throw new Error('Unexpected driver helper source identity')
  const source = fs.readFileSync(filename, 'utf8')
  if (Buffer.byteLength(source) > 256 * 1024) throw new Error('Unbounded driver helper source')
  for (const anchor of ['function createLauncherOutputCapture(child) {', 'function buildLauncherOutputRedactions(state) {',
    'function projectSourceEvidence(sourceSnapshot) {', 'function makeEvidenceBase(options) {', 'if (require.main === module) {', 'module.exports = {']) {
    if (source.split(anchor).length !== 2) throw new Error('Driver helper seam is absent or ambiguous: ' + anchor)
  }
  const module = { exports: {} as any }
  const expose = '\nmodule.exports = { createLauncherOutputCapture, buildLauncherOutputRedactions, projectSourceEvidence, makeEvidenceBase };'
  new Function('require', 'module', 'exports', '__filename', '__dirname', source + expose)(
    createRequire(filename), module, module.exports, filename, path.dirname(filename),
  )
  return module.exports
}

type R15UiState = {
  finalConfirmationAttempts: number
  candidates?: { count: number; selected: number; names: string[] }
  metadata?: { count: number; names: string[]; commonTags: string[] }
  confirmation?: { selected: number; importable: number; duplicate: number; skipped: number; conflict: number }
  summary?: { succeeded: number; duplicate: number; skipped: number; failed: number }
  [field: string]: unknown
}

type R15CleanupProof = { processesGone: boolean; portsReleased: boolean; rootsRemoved: boolean }

type R15DriverState = {
  uiState: R15UiState
  cleanup?: R15CleanupProof
  [field: string]: unknown
}

function getDriver() {
  if (!driver) driver = requireFromSpec('../../scripts/round23-batch-import-cdp-runtime-driver.cjs')
  return driver
}

function createOwnedWindow() {
  const page = new Window()
  ownedWindows.push(page)
  return page
}

function unregisterOwnedWindow(page: Window) {
  const index = ownedWindows.indexOf(page)
  if (index !== -1) ownedWindows.splice(index, 1)
}

function closeOwnedWindow(page: Window) {
  try { page.close() } catch { /* Preserve the primary assertion failure; each Window belongs to this spec. */ }
  finally { unregisterOwnedWindow(page) }
}

function makePlainNodeProbeEnv(nodeOptions: string) {
  return {
    NODE_OPTIONS: nodeOptions,
    PATH: process.env.PATH || '',
    SystemRoot: process.env.SystemRoot || process.env.WINDIR || '',
    WINDIR: process.env.WINDIR || process.env.SystemRoot || '',
    TEMP: process.env.TEMP || os.tmpdir(),
    TMP: process.env.TMP || os.tmpdir(),
  }
}

function makeProject(options: { createWorkspace?: boolean } = {}) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-r15-driver-spec-'))
  temporaryParents.push(parent)
  const projectRoot = path.join(parent, 'project')
  const resultParent = path.join(projectRoot, 'deepseek-tasks', 'results')
  const workspaceRoot = path.join(parent, '.grm-workspaces')
  fs.mkdirSync(resultParent, { recursive: true })
  if (options.createWorkspace !== false) fs.mkdirSync(workspaceRoot)
  return {
    parent, projectRoot, resultParent, workspaceRoot,
    sessionRoot: path.join(workspaceRoot, 'batch-import-cdp-runtime-r19-20260921'),
  }
}

function sessionPolicyOptions(project: ReturnType<typeof makeProject>) {
  return {
    projectRoot: project.projectRoot, sessionWorkspaceRoot: project.workspaceRoot,
    fsImpl: fs, platform: process.platform,
  }
}

function makePathLstatFs(targetPath: string, stat: Partial<fs.Stats>) {
  const fileSystem = Object.create(fs) as typeof fs
  Object.defineProperty(fileSystem, 'lstatSync', { configurable: true, value: ((filePath: fs.PathLike) => {
    if (getDriver().samePath(path.resolve(String(filePath)), targetPath)) return stat as fs.Stats
    return fs.lstatSync(filePath)
  }) as typeof fs.lstatSync })
  return fileSystem
}

function makePathRealpathFs(targetPath: string, realPath: string) {
  const fileSystem = Object.create(fs) as typeof fs
  fileSystem.realpathSync = ((filePath: fs.PathLike, options?: any) => {
    if (getDriver().samePath(path.resolve(String(filePath)), targetPath)) return realPath
    return fs.realpathSync(filePath as any, options)
  }) as typeof fs.realpathSync
  return fileSystem
}

function sourceProjectRoot() {
  return path.resolve(path.dirname(requireFromSpec.resolve('../../scripts/round23-electron-accept.cjs')), '..')
}

function appendSourceComment(source: string, comment: string): string {
  const normalized = source.replace(/\r\n?/g, '\n')
  const separator = normalized.endsWith('\n') ? '' : '\n'
  const changed = normalized + separator + '// ' + comment.replace(/^\/\//, '') + '\n'
  return source.includes('\r\n') ? changed.replace(/\n/g, '\r\n') : changed
}

function makeSourceOverlayFs(relativePath: string, transform: (source: string) => string) {
  const fileSystem = Object.create(fs) as typeof fs
  const targetPath = path.resolve(sourceProjectRoot(), relativePath)
  fileSystem.readFileSync = ((filePath: fs.PathOrFileDescriptor, options?: any) => {
    const value = fs.readFileSync(filePath as any, options)
    if (typeof filePath !== 'string' || !getDriver().samePath(path.resolve(filePath), targetPath)) return value
    const source = Buffer.isBuffer(value) ? value.toString('utf8') : String(value)
    const overlaid = transform(source)
    return Buffer.isBuffer(value) ? Buffer.from(overlaid) : overlaid
  }) as typeof fs.readFileSync
  return fileSystem
}

function makeSentinelSourceSnapshot(base: any = {}) {
  const expectedSourceEvidence = base.sourceEvidence
  if (!expectedSourceEvidence || !expectedSourceEvidence.navigation || !Array.isArray(expectedSourceEvidence.navigation.branches) ||
      !expectedSourceEvidence.app || !expectedSourceEvidence.app.providerBindings || !expectedSourceEvidence.entry ||
      !expectedSourceEvidence.entry.vite || !expectedSourceEvidence.entry.vite.server) {
    throw new Error('makeSentinelSourceSnapshot requires complete current R8 source evidence')
  }
  const nestedSourceSentinel = 'PRIVATE_NESTED_SOURCE_EVIDENCE_SENTINEL'
  return {
    ...base,
    sourceEvidence: {
      ...expectedSourceEvidence,
      __privateRootField: nestedSourceSentinel,
      protectedSourceContracts: expectedSourceEvidence.protectedSourceContracts.map((contract: any) => ({
        ...contract,
        __privateContractField: nestedSourceSentinel,
      })),
      navigation: {
        ...expectedSourceEvidence.navigation,
        branches: expectedSourceEvidence.navigation.branches.map((branch: any) => ({ ...branch, __privateBranchField: nestedSourceSentinel })),
      },
      app: {
        ...expectedSourceEvidence.app,
        providerBindings: { ...expectedSourceEvidence.app.providerBindings, __privateProviderField: nestedSourceSentinel },
      },
      entry: {
        ...expectedSourceEvidence.entry,
        vite: {
          ...expectedSourceEvidence.entry.vite,
          server: { ...expectedSourceEvidence.entry.vite.server, __privateServerField: nestedSourceSentinel },
        },
      },
    },
    expectedSourceEvidence,
    runnerEvidence: {
      ...(base.runnerEvidence || { file: 'scripts/round23-electron-accept.cjs', contractVersion: 1, markers: ['fixed-current-marker'] }),
      rawSource: 'PRIVATE_RUNNER_SOURCE_SENTINEL',
    },
    contractId: base.contractId || 'round23-batch-import-cdp-harness-r8',
    contractVersion: base.contractVersion ?? 1,
    orderedSteps: base.orderedSteps || ['unique-page-target', 'final-confirmation'],
    rawSource: 'PRIVATE_TOP_LEVEL_SOURCE_SENTINEL',
    privatePath: 'C:\\private\\source-sentinel.vue',
  }
}

function expectedSourceEvidenceProjection(snapshot: ReturnType<typeof makeSentinelSourceSnapshot>) {
  return {
    sourceEvidence: snapshot.expectedSourceEvidence,
    runnerEvidence: {
      file: snapshot.runnerEvidence.file,
      contractVersion: snapshot.runnerEvidence.contractVersion,
      markers: snapshot.runnerEvidence.markers,
    },
    contractId: snapshot.contractId,
    contractVersion: snapshot.contractVersion,
    orderedSteps: snapshot.orderedSteps,
  }
}

function makeOwnedRoots() {
  const roots = runner.createBatchImportR8Roots()
  ownedRunnerRoots.push(roots)
  return roots
}

function createControlledViteInstallation(projectRoot: string) {
  const nodeModulesRoot = path.join(projectRoot, 'node_modules')
  const viteRoot = path.join(nodeModulesRoot, 'vite')
  const viteBinRoot = path.join(viteRoot, 'bin')
  const esbuildRoot = path.join(nodeModulesRoot, 'esbuild')
  const esbuildPlatformRoot = path.join(nodeModulesRoot, '@esbuild', 'win32-x64')
  const viteScript = path.join(viteBinRoot, 'vite.js')
  const helperExecutable = path.join(esbuildPlatformRoot, 'esbuild.exe')
  fs.mkdirSync(viteBinRoot, { recursive: true })
  fs.mkdirSync(esbuildRoot, { recursive: true })
  fs.mkdirSync(esbuildPlatformRoot, { recursive: true })
  fs.writeFileSync(path.join(viteRoot, 'package.json'), JSON.stringify({
    name: 'vite', version: '5.4.21', dependencies: { esbuild: '^0.21.3' },
  }))
  fs.writeFileSync(viteScript, '// controlled Vite CLI fixture\n')
  fs.writeFileSync(path.join(esbuildRoot, 'package.json'), JSON.stringify({
    name: 'esbuild', version: ESBUILD_HELPER_FIXTURE_VERSION,
    optionalDependencies: { '@esbuild/win32-x64': ESBUILD_HELPER_FIXTURE_VERSION },
  }))
  fs.writeFileSync(path.join(esbuildPlatformRoot, 'package.json'), JSON.stringify({
    name: '@esbuild/win32-x64', version: ESBUILD_HELPER_FIXTURE_VERSION,
  }))
  fs.writeFileSync(helperExecutable, 'controlled synthetic helper marker')
  return { viteScript, helperExecutable, helperVersion: ESBUILD_HELPER_FIXTURE_VERSION }
}

function makeRuntimeFixture() {
  const project = makeProject()
  const runtimeRoot = project.projectRoot
  const nodeExecutable = process.execPath
  const electronExecutable = path.join(runtimeRoot, 'node_modules', 'electron', 'dist', 'electron.exe')
  const launcherScript = path.join(runtimeRoot, 'scripts', 'electron-dev.cjs')
  const toolchain = createControlledViteInstallation(runtimeRoot)
  const viteScript = toolchain.viteScript
  const roots = { dataRoot: path.join(runtimeRoot, 'r15-temp', 'data'), profileRoot: path.join(runtimeRoot, 'r15-temp', 'profile') }
  const startedAt = Date.now()
  const creationDate = new Date(startedAt + 500).toISOString()
  const launcherPid = 41801
  const vitePid = 41802
  const electronPid = 41803
  const rendererPid = 41804
  const launcherLine = '"' + nodeExecutable + '" "' + launcherScript + '" --dev --temp-data "' + roots.dataRoot + '" --port 5173 -- --user-data-dir="' + roots.profileRoot + '" --remote-debugging-port=49266'
  const viteLine = '"' + nodeExecutable + '" "' + viteScript + '" --host 0.0.0.0'
  const electronLine = '"' + electronExecutable + '" "' + runtimeRoot + '" --user-data-dir="' + roots.profileRoot + '" --remote-debugging-port=49266'
  const rendererLine = '"' + electronExecutable + '" --type=renderer --user-data-dir="' + roots.profileRoot + '"'
  const snapshot = {
    processes: [
      { pid: launcherPid, parentPid: process.pid, creationDate, executablePath: nodeExecutable, commandLine: launcherLine, name: 'node.exe' },
      { pid: vitePid, parentPid: launcherPid, creationDate, executablePath: nodeExecutable, commandLine: viteLine, name: 'node.exe' },
      { pid: electronPid, parentPid: launcherPid, creationDate, executablePath: electronExecutable, commandLine: electronLine, name: 'electron.exe' },
      { pid: rendererPid, parentPid: electronPid, creationDate, executablePath: electronExecutable, commandLine: rendererLine, name: 'electron.exe' },
    ],
    listeners: [
      { port: 5173, pid: vitePid, address: '0.0.0.0' },
      { port: 49266, pid: electronPid, address: '127.0.0.1' },
    ],
  }
  const expected = {
    launcherPid, parentPid: process.pid, startedAt, nodeExecutable, launcherScript, viteScript,
    electronExecutable, projectRoot: runtimeRoot, roots,
  }
  return { runtimeRoot, roots, expected, snapshot, toolchain, pids: { launcherPid, vitePid, electronPid, rendererPid } }
}

function makeEsbuildHelperCandidate(fixture: ReturnType<typeof makeRuntimeFixture>, overrides: Record<string, unknown> = {}) {
  return {
    pid: fixture.pids.rendererPid + 1,
    parentPid: fixture.pids.vitePid,
    creationDate: new Date(fixture.expected.startedAt + 600).toISOString(),
    executablePath: fixture.toolchain.helperExecutable,
    commandLine: '"' + fixture.toolchain.helperExecutable + '" --service=' + fixture.toolchain.helperVersion + ' --ping',
    name: 'esbuild.exe',
    ...overrides,
  }
}

function makeFakeChild(pid: number) {
  const child = new EventEmitter() as EventEmitter & { pid: number; exitCode: number | null; signalCode: string | null }
  child.pid = pid
  child.exitCode = null
  child.signalCode = null
  return child
}

type ControlledOutputContext = {
  sessionRoot: string
  dataRoot: string
  profileRoot: string
  secret?: string
}

type ControlledEarlyExitOptions = {
  exitCode?: number | null
  signalCode?: string | null
  stdout?: string | ((context: ControlledOutputContext) => string)
  stderr?: string | ((context: ControlledOutputContext) => string)
  env?: Record<string, string>
  withStreams?: boolean
  sourceSnapshot?: unknown
}

async function runControlledEarlyExit(options: ControlledEarlyExitOptions = {}) {
  const d = getDriver()
  const project = makeProject()
  let outputContext: ControlledOutputContext = { sessionRoot: project.sessionRoot, dataRoot: '', profileRoot: '' }
  const child = makeFakeChild(41811) as ReturnType<typeof makeFakeChild> & { stdout?: PassThrough | null; stderr?: PassThrough | null }
  const withStreams = options.withStreams !== false
  if (withStreams) {
    child.stdout = new PassThrough()
    child.stderr = new PassThrough()
  } else {
    child.stdout = null
    child.stderr = null
  }
  child.exitCode = options.exitCode === undefined ? 37 : options.exitCode
  child.signalCode = options.signalCode === undefined ? null : options.signalCode

  const createRoots = runner.createBatchImportR8Roots.bind(runner)
  vi.spyOn(runner, 'createBatchImportR8Roots').mockImplementation(() => {
    const roots = createRoots()
    ownedRunnerRoots.push(roots)
    return roots
  })
  const spawn = vi.fn((_executable: string, args: string[], spawnOptions: any) => {
    queueMicrotask(() => {
      const profileArgument = args.find((arg) => arg.startsWith('--user-data-dir=')) || ''
      const context: ControlledOutputContext = {
        sessionRoot: project.sessionRoot,
        dataRoot: args[args.indexOf('--temp-data') + 1] || '',
        profileRoot: profileArgument.slice('--user-data-dir='.length),
        secret: spawnOptions.env.GITHUB_TOKEN,
      }
      outputContext = context
      const stdout = typeof options.stdout === 'function'
        ? options.stdout(context)
        : options.stdout === undefined ? 'controlled launcher stdout\n' : options.stdout
      const stderr = typeof options.stderr === 'function'
        ? options.stderr(context)
        : options.stderr === undefined ? 'controlled launcher stderr\n' : options.stderr
      if (child.stdout) child.stdout.end(stdout)
      if (child.stderr) child.stderr.end(stderr)
    })
    return child
  })
  const runnerApi = {
    ...runner,
    buildBatchImportR8LaunchContract(roots: any, launchOptions: any) {
      const contract = runner.buildBatchImportR8LaunchContract(roots, launchOptions)
      return {
        ...contract,
        launcherArgs: [path.join(project.projectRoot, 'scripts', 'electron-dev.cjs'), ...contract.launcherArgs.slice(1)],
      }
    },
  }
  const result = await d.runCli([d.RUNTIME_FLAG, d.SESSION_ROOT_FLAG, project.sessionRoot], {
    projectRoot: project.projectRoot, sessionWorkspaceRoot: project.workspaceRoot,
    platform: process.platform, env: options.env || {}, runnerApi,
    verifySourceSnapshot: () => options.sourceSnapshot ?? ({ source: 'controlled-source' }),
    dependencies: {
      fs, spawn, portFree: async () => true,
      snapshotProcesses: async () => ({ processes: [], listeners: [] }),
    },
  })
  const evidence = JSON.parse(fs.readFileSync(path.join(project.sessionRoot, 'execution-evidence.json'), 'utf8'))
  return { project, child, spawn, result, evidence, outputContext }
}

function makeLaunchRuntimeSnapshot(projectRoot: string, contract: any, launcherPid: number, startedAt: number) {
  const nodeExecutable = process.execPath
  const electronExecutable = path.join(projectRoot, 'node_modules', 'electron', 'dist', 'electron.exe')
  const launcherScript = contract.launcherArgs[0]
  const toolchain = createControlledViteInstallation(projectRoot)
  const viteScript = toolchain.viteScript
  const roots = contract.roots
  const creationDate = new Date(startedAt + 500).toISOString()
  const vitePid = launcherPid + 1
  const electronPid = launcherPid + 2
  const rendererPid = launcherPid + 3
  const helperPid = launcherPid + 4
  const launcherLine = '"' + nodeExecutable + '" "' + launcherScript + '" --dev --temp-data "' + roots.dataRoot + '" --port 5173 -- --user-data-dir="' + roots.profileRoot + '" --remote-debugging-port=49266'
  const viteLine = '"' + nodeExecutable + '" "' + viteScript + '" --host 0.0.0.0'
  const electronLine = '"' + electronExecutable + '" "' + projectRoot + '" --user-data-dir="' + roots.profileRoot + '" --remote-debugging-port=49266'
  const rendererLine = '"' + electronExecutable + '" --type=renderer --user-data-dir="' + roots.profileRoot + '"'
  const helperLine = '"' + toolchain.helperExecutable + '" --service=' + toolchain.helperVersion + ' --ping'
  return {
    processes: [
      { pid: launcherPid, parentPid: process.pid, creationDate, executablePath: nodeExecutable, commandLine: launcherLine, name: 'node.exe' },
      { pid: vitePid, parentPid: launcherPid, creationDate, executablePath: nodeExecutable, commandLine: viteLine, name: 'node.exe' },
      { pid: electronPid, parentPid: launcherPid, creationDate, executablePath: electronExecutable, commandLine: electronLine, name: 'electron.exe' },
      { pid: rendererPid, parentPid: electronPid, creationDate, executablePath: electronExecutable, commandLine: rendererLine, name: 'electron.exe' },
      { pid: helperPid, parentPid: vitePid, creationDate: new Date(startedAt + 600).toISOString(), executablePath: toolchain.helperExecutable, commandLine: helperLine, name: 'esbuild.exe' },
    ],
    listeners: [
      { port: 5173, pid: vitePid, address: '0.0.0.0' },
      { port: 49266, pid: electronPid, address: '127.0.0.1' },
    ],
  }
}

function makeGlobalEntryDom(options: {
  candidateCount?: number
  tagName?: string
  selector?: string
  action?: string
  disabled?: boolean
  ariaDisabled?: boolean
  hidden?: boolean
  display?: string
  visibility?: string
  opacity?: string
  secondHidden?: boolean
  parent?: {
    tagName?: string; hidden?: boolean; ariaHidden?: boolean; ariaDisabled?: boolean; nativeDisabled?: boolean
    display?: string; visibility?: string; opacity?: string; rect?: { left: number; top: number; width: number; height: number }
  }
  rect?: { left: number; top: number; width: number; height: number }
} = {}) {
  const page = createOwnedWindow()
  Object.defineProperty(page, 'innerWidth', { configurable: true, value: 1100 })
  Object.defineProperty(page, 'innerHeight', { configurable: true, value: 900 })
  const document = page.document
  const container = document.createElement(options.parent?.tagName || 'div') as HappyHTMLElement
  document.body.append(container)
  const count = options.candidateCount === undefined ? 1 : options.candidateCount
  const buttons: HappyHTMLElement[] = []
  let clicks = 0
  for (let index = 0; index < count; index += 1) {
    const button = document.createElement(options.tagName || 'button') as HappyHTMLElement
    button.setAttribute('data-nav-action', options.action || 'batch-import')
    if (button instanceof page.HTMLButtonElement) button.type = 'button'
    if (options.disabled && button instanceof page.HTMLButtonElement) button.disabled = true
    if (options.ariaDisabled) button.setAttribute('aria-disabled', 'true')
    if (options.hidden) button.hidden = true
    if (options.secondHidden && index === 1) button.hidden = true
    button.addEventListener('click', () => { clicks += 1 })
    container.append(button)
    buttons.push(button)
  }
  for (const element of [document.documentElement, document.body, container, ...buttons]) {
    element.style.display = 'block'
    element.style.visibility = 'visible'
    element.style.opacity = '1'
  }
  if (buttons[0] instanceof page.HTMLButtonElement) buttons[0].style.display = 'inline-flex'
  if (buttons[0] && options.display) buttons[0].style.display = options.display
  if (buttons[0] && options.visibility) buttons[0].style.visibility = options.visibility
  if (buttons[0] && options.opacity) buttons[0].style.opacity = options.opacity
  const parentOptions = options.parent || {}
  if (parentOptions.hidden) container.hidden = true
  if (parentOptions.ariaHidden) container.setAttribute('aria-hidden', 'true')
  if (parentOptions.ariaDisabled) container.setAttribute('aria-disabled', 'true')
  if (parentOptions.nativeDisabled && container instanceof page.HTMLFieldSetElement) container.disabled = true
  if (parentOptions.display) container.style.display = parentOptions.display
  if (parentOptions.visibility) container.style.visibility = parentOptions.visibility
  if (parentOptions.opacity) container.style.opacity = parentOptions.opacity
  const rect = options.rect || { left: 8, top: 24, width: 80, height: 40 }
  const setRect = (element: HappyHTMLElement, left: number, top: number, width: number, height: number) => {
    Object.defineProperty(element, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({
        x: left, y: top, left, top, right: left + width, bottom: top + height,
        width, height,
      } as DOMRect),
    })
  }
  setRect(document.documentElement, 0, 0, 1100, 900)
  setRect(document.body, 0, 0, 1100, 900)
  const parentRect = parentOptions.rect || { left: 0, top: 0, width: 1100, height: 900 }
  setRect(container, parentRect.left, parentRect.top, parentRect.width, parentRect.height)
  for (const button of buttons) {
    setRect(button, rect.left, rect.top, rect.width, rect.height)
  }
  return {
    page,
    document,
    buttons,
    get clicks() { return clicks },
    selector: options.selector,
  }
}

function makeFakeCdp(options: { badMetadata?: boolean; events?: string[]; fixtureDir?: string } = {}) {
  const contract = runner.BATCH_IMPORT_R8_CONTROL_CONTRACT
  const events = options.events || []
  const fixtureDir = options.fixtureDir || path.join(path.parse(process.cwd()).root, 'R15-Owned-Project', 'fixture')
  const state = { targetDialog: false, badge: '1', scanReads: 0, summary: false, actions: [] as string[] }
  const entryDom = makeGlobalEntryDom()
  entryDom.buttons[0]?.addEventListener('click', () => { state.targetDialog = true })
  const target = {
    id: 'r15-page-1', type: 'page', url: 'http://localhost:5173/',
    webSocketDebuggerUrl: 'ws://127.0.0.1:49266/devtools/page/r15-page-1',
  }

  function facts() {
    if (state.badge === '2') {
      state.scanReads += 1
      if (state.scanReads >= 2) state.badge = '3'
    }
    const candidateView = state.badge === '3'
    const metadataView = state.badge === '4'
    const confirmView = state.badge === '5'
    return {
      pageUrl: 'http://localhost:5173/', appRoot: true,
      targetDialogCount: state.targetDialog ? 1 : 0,
      targetNames: state.targetDialog ? ['小说'] : [],
      badgeCount: 1, badge: state.badge,
      scanProgressCount: state.badge === '2' ? 1 : 0, scanErrorCount: 0,
      rootPath: candidateView ? fixtureDir : null,
      candidateCount: candidateView ? 3 : 0,
      candidateNames: candidateView ? FIXTURE_NAMES.slice() : [],
      checkboxCount: candidateView ? 3 : 0,
      selectedCandidateCount: candidateView ? 3 : 0,
      metadataCount: metadataView ? (options.badMetadata ? 2 : 3) : 0,
      metadataNames: metadataView ? (options.badMetadata ? FIXTURE_NAMES.slice(0, 2) : FIXTURE_NAMES.slice()) : [],
      metadataTarget: metadataView ? ['小说'] : [],
      metadataTagInputCount: metadataView ? 1 : 0,
      metadataTagInputValue: metadataView ? '' : null,
      metadataTagChipCount: 0,
      confirmPanelCount: confirmView ? 1 : 0,
      confirmCounts: confirmView ? { importable: '3', duplicate: '0', skipped: '0', conflict: '0' } : null,
      primaryCount: ['3', '4', '5'].includes(state.badge) ? 1 : 0,
      primaryState: ['3', '4', '5'].includes(state.badge) ? { visible: true, disabled: false } : null,
      summaryCount: state.summary ? 1 : 0,
      summaryCounts: state.summary ? { succeeded: '3', duplicate: '0', skipped: '0', failed: '0' } : null,
      fixtureNames: FIXTURE_NAMES.slice(), expectedFixtureDir: fixtureDir,
    }
  }

  function probe(selector: string) {
    const value = facts()
    if (selector === contract.selectors.candidateCheckbox) {
      return { count: value.checkboxCount, elements: FIXTURE_NAMES.map((name) => ({ visible: true, disabled: false, text: name, checked: true })), stepBadgeCount: 1, stepNumber: value.badge, selectedCandidateCount: value.selectedCandidateCount, confirmPanelCount: value.confirmPanelCount }
    }
    if (selector === contract.selectors.stepBadge) {
      return { count: 1, elements: [{ visible: true, disabled: false, text: value.badge, checked: null }], stepBadgeCount: 1, stepNumber: value.badge, selectedCandidateCount: value.selectedCandidateCount, confirmPanelCount: value.confirmPanelCount }
    }
    if (selector === contract.selectors.targetDialog) {
      return { count: value.targetDialogCount, elements: value.targetDialogCount ? [{ visible: true, disabled: false, text: '批量导入', checked: null }] : [], stepBadgeCount: 1, stepNumber: value.badge, selectedCandidateCount: value.selectedCandidateCount, confirmPanelCount: value.confirmPanelCount }
    }
    throw new Error('Unexpected fake selector probe: ' + selector)
  }

  const cdp = {
    async send(method: string, params?: unknown) {
      events.push('cdp-send:' + method)
      if (method !== 'Emulation.setDeviceMetricsOverride') throw new Error('Unexpected fake CDP method: ' + method)
      expect(params).toEqual({ width: 1100, height: 900, deviceScaleFactor: 1, mobile: false })
      return {}
    },
    async evaluate(expression: string) {
      if (expression.startsWith('/*R8_DRIVER_DOM_FACTS*/')) return facts()
      if (expression.trim() === '({ width: window.innerWidth, height: window.innerHeight, deviceScaleFactor: window.devicePixelRatio })') {
        return { width: 1100, height: 900, deviceScaleFactor: 1 }
      }
      if (expression.includes('/*R8_DRIVER_ACTION:global-import-entry*/')) {
        const result = runInNewContext(expression, {
          document: entryDom.document,
          window: entryDom.page,
          getComputedStyle: entryDom.page.getComputedStyle.bind(entryDom.page),
        })
        if (result !== true || entryDom.clicks !== 1) throw new Error('Global import action did not click the current real DOM button exactly once')
        state.actions.push('global-import-entry'); events.push('action:global-import-entry'); state.targetDialog = true; return result
      }
      if (expression.includes('/*R8_DRIVER_ACTION:target-category*/')) {
        state.actions.push('target-category'); events.push('action:target-category'); state.targetDialog = false; state.badge = '2'; return true
      }
      for (const action of ['candidate-next', 'metadata-next', 'final-confirm']) {
        if (expression.includes('/*R8_DRIVER_ACTION:' + action + '*/')) {
          state.actions.push(action); events.push('action:' + action)
          if (action === 'candidate-next') state.badge = '4'
          if (action === 'metadata-next') state.badge = '5'
          if (action === 'final-confirm') state.summary = true
          return true
        }
      }
      if (expression.includes(JSON.stringify(contract.entry.selector))) {
        return runInNewContext(expression, {
          document: entryDom.document,
          window: entryDom.page,
          getComputedStyle: entryDom.page.getComputedStyle.bind(entryDom.page),
        })
      }
      if (expression.includes(JSON.stringify(contract.selectors.targetOption))) return { count: state.targetDialog ? 1 : 0, elements: state.targetDialog ? [{ visible: true, disabled: false, text: '小说' }] : [] }
      for (const selector of [contract.selectors.candidateCheckbox, contract.selectors.stepBadge, contract.selectors.targetDialog]) {
        if (expression.includes(JSON.stringify(selector))) return probe(selector)
      }
      throw new Error('Unexpected fake CDP expression: ' + expression.slice(0, 120))
    },
    async captureScreenshot() {
      events.push('capture-screenshot')
      return { data: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]).toString('base64') }
    },
    close() {
      events.push('cdp-close')
      try { entryDom.page.close() }
      finally { unregisterOwnedWindow(entryDom.page) }
    },
  }
  return { cdp, target, state, events }
}

function makeSessionRoot(project: ReturnType<typeof makeProject>) {
  const validated = getDriver().validateFreshSessionRoot(project.sessionRoot, sessionPolicyOptions(project))
  return getDriver().createSessionEvidenceRoot(validated, { fsImpl: fs })
}

function makeEvidenceFs(events: string[]) {
  const fileSystem = Object.create(fs) as typeof fs
  fileSystem.writeFileSync = ((filePath: fs.PathOrFileDescriptor, data: any, options?: any) => {
    const result = fs.writeFileSync(filePath as any, data, options)
    if (typeof filePath === 'string') {
      const name = path.basename(filePath)
      if ([getDriver().FAILURE_SCREENSHOT_FILE, 'execution-evidence.json', 'cleanup-evidence.json'].includes(name)) events.push('write:' + name)
    }
    return result
  }) as typeof fs.writeFileSync
  return fileSystem
}

function makeSequenceState(options: { badMetadata?: boolean; cleanupThrows?: boolean; sourceSnapshot?: unknown } = {}) {
  const project = makeProject()
  const session = makeSessionRoot(project)
  const roots = makeOwnedRoots()
  const events: string[] = []
  const fileSystem = makeEvidenceFs(events)
  const fixtureManifest = getDriver().proveFixtureFiles(roots, { fsImpl: fileSystem, runnerApi: runner, platform: process.platform })
  const rootIdentity = getDriver().captureRootIdentity(roots, runner, fileSystem, process.platform)
  const fake = makeFakeCdp({ badMetadata: options.badMetadata, events, fixtureDir: roots.fixtureDir })
  const runtime = makeRuntimeFixture()
  const proof = getDriver().inspectOwnedRuntimeSnapshot(runtime.snapshot, runtime.expected, { platform: process.platform })
  expect(proof.ready).toBe(true)
  const child = makeFakeChild(runtime.pids.launcherPid)
  const childHandle = runner.registerBatchImportR8OwnedChild(child)
  const terminateTree = vi.fn((pid: number) => {
    events.push('terminate-tree:' + pid)
    child.exitCode = 0
    if (options.cleanupThrows) throw new Error('controlled cleanup failure')
  })
  const dependencies = {
    fs: fileSystem,
    wait: async () => undefined,
    snapshotProcesses: async () => ({ processes: [], listeners: [] }),
    getCdpTargets: async () => [fake.target],
    terminateTree,
  }
  const state: R15DriverState = {
    platform: process.platform, session, roots, rootIdentity, fixtureManifest,
    sourceSnapshot: options.sourceSnapshot ?? { id: 'controlled-source-snapshot' },
    processProof: proof, cdp: fake.cdp, target: fake.target, child, childHandle,
    uiState: { finalConfirmationAttempts: 0 }, screenshotAttempts: 0,
  }
  return {
    project, session, roots, rootIdentity, fixtureManifest, cdp: fake.cdp, target: fake.target, fakeState: fake.state,
    events, child, childHandle, terminateTree, dependencies,
    state,
  }
}

afterEach(() => {
  for (const page of ownedWindows.slice()) closeOwnedWindow(page)
  for (const roots of ownedRunnerRoots.splice(0)) {
    try { if (fs.existsSync(roots.tempRoot)) roots.cleanup() } catch { /* Preserve first assertion failure; each root was created by this spec. */ }
  }
  for (const parent of temporaryParents.splice(0)) {
    try { fs.rmSync(parent, { recursive: true, force: true }) } catch { /* Test-owned temporary directory only. */ }
  }
  vi.restoreAllMocks()
})

describe('R15 dedicated R8 batch-import runtime driver', () => {
  it('imports inertly and keeps no-argument and compile-only entry points spawn-free', async () => {
    const spawn = vi.spyOn(childProcess, 'spawn')
    const module = requireFromSpec('../../scripts/round23-batch-import-cdp-runtime-driver.cjs')
    driver = module

    await expect(module.runCli([])).resolves.toMatchObject({ ok: true, mode: 'disabled', spawned: false })
    await expect(module.runCli(['--compile-only'])).resolves.toMatchObject({ ok: true, mode: 'compile-only', spawned: false })
    expect(spawn).not.toHaveBeenCalled()
  })

  itWindows('projects source evidence for compile-only and pre-sequence failure records', async () => {
    const d = getDriver()
    const sourceSnapshot = makeSentinelSourceSnapshot(d.verifySourceSnapshot())
    const expectedProjection = expectedSourceEvidenceProjection(sourceSnapshot)
    const compileOnly = await d.runCli(['--compile-only'], { verifySourceSnapshot: () => sourceSnapshot })
    expect(compileOnly.sourceSnapshot).toEqual(expectedProjection)

    const earlyExit = await runControlledEarlyExit({ sourceSnapshot })
    const cleanupEvidence = JSON.parse(fs.readFileSync(path.join(earlyExit.project.sessionRoot, 'cleanup-evidence.json'), 'utf8'))
    expect(earlyExit.evidence.sourceSnapshot).toEqual(expectedProjection)
    expect(cleanupEvidence.sourceSnapshot).toEqual(expectedProjection)
    const persisted = JSON.stringify({ compileOnly, execution: earlyExit.evidence, cleanup: cleanupEvidence })
    expect(persisted).not.toContain('PRIVATE_RUNNER_SOURCE_SENTINEL')
    expect(persisted).not.toContain('PRIVATE_FILE_SOURCE_SENTINEL')
    expect(persisted).not.toContain('PRIVATE_TOP_LEVEL_SOURCE_SENTINEL')
    expect(persisted).not.toContain('PRIVATE_NESTED_SOURCE_EVIDENCE_SENTINEL')
    expect(persisted).not.toContain(JSON.stringify(sourceSnapshot.privatePath))
    expect(persisted).not.toContain('"privatePath"')
  })

  itWindows('records bounded launcher output and exit metadata when the child exits before runtime proof', async () => {
    const d = getDriver()
    const project = makeProject()
    const stdout = new PassThrough()
    const stderr = new PassThrough()
    const child = Object.assign(makeFakeChild(41801), { stdout, stderr })
    child.exitCode = 37
    child.signalCode = null
    const spawn = vi.fn((_executable: string, _args: string[], _spawnOptions: any) => {
      queueMicrotask(() => {
        stdout.end('controlled launcher stdout\n')
        stderr.end('controlled launcher stderr\n')
      })
      return child
    })
    const runnerApi = {
      ...runner,
      buildBatchImportR8LaunchContract(roots: any, options: any) {
        const contract = runner.buildBatchImportR8LaunchContract(roots, options)
        return {
          ...contract,
          launcherArgs: [path.join(project.projectRoot, 'scripts', 'electron-dev.cjs'), ...contract.launcherArgs.slice(1)],
        }
      },
    }
    const result = await d.runCli([d.RUNTIME_FLAG, d.SESSION_ROOT_FLAG, project.sessionRoot], {
      projectRoot: project.projectRoot, sessionWorkspaceRoot: project.workspaceRoot,
      platform: process.platform, env: {}, runnerApi,
      verifySourceSnapshot: () => ({ source: 'controlled-source' }),
      dependencies: {
        fs, spawn, portFree: async () => true,
        snapshotProcesses: async () => ({ processes: [], listeners: [] }),
      },
    })

    expect(spawn).toHaveBeenCalledTimes(1)
    expect(spawn.mock.calls[0][2]).toMatchObject({ stdio: ['ignore', 'pipe', 'pipe'] })
    expect(result).toMatchObject({
      ok: false,
      failure: 'R15 launcher exited before its Vite/Electron runtime was proved',
      launcherExitDiagnostics: {
        exitCode: 37,
        signal: null,
        maxTailBytes: 8192,
        stdout: { available: true, tail: 'controlled launcher stdout\n', truncated: false },
        stderr: { available: true, tail: 'controlled launcher stderr\n', truncated: false },
      },
      cleanup: { processesGone: true, portsReleased: true, rootsRemoved: true },
    })
    const evidence = JSON.parse(fs.readFileSync(path.join(project.sessionRoot, 'execution-evidence.json'), 'utf8'))
    expect(evidence.launcherExitDiagnostics).toEqual(result.launcherExitDiagnostics)
  })

  itWindows('records a terminating signal separately from a missing exit code', async () => {
    const scenario = await runControlledEarlyExit({
      exitCode: null, signalCode: 'SIGTERM', stdout: '', stderr: 'controlled signal exit\n',
    })

    expect(scenario.result).toMatchObject({
      ok: false,
      failure: 'R15 launcher exited before its Vite/Electron runtime was proved',
      launcherExitDiagnostics: {
        exitCode: null,
        signal: 'SIGTERM',
        stdout: { available: true, tail: '', truncated: false },
        stderr: { available: true, tail: 'controlled signal exit\n', truncated: false },
      },
    })
    expect(scenario.evidence.launcherExitDiagnostics).toEqual(scenario.result.launcherExitDiagnostics)
  })

  itWindows('keeps only the bounded stdout and stderr tails and reports truncation', async () => {
    const stdout = 'o'.repeat(8192 + 17)
    const stderr = 'e'.repeat(8192 + 29)
    const scenario = await runControlledEarlyExit({ stdout, stderr })
    const diagnostics = scenario.result.launcherExitDiagnostics

    expect(diagnostics.maxTailBytes).toBe(8192)
    expect(diagnostics.stdout).toMatchObject({
      available: true, tail: 'o'.repeat(8192), bytesRead: Buffer.byteLength(stdout), truncated: true,
    })
    expect(diagnostics.stderr).toMatchObject({
      available: true, tail: 'e'.repeat(8192), bytesRead: Buffer.byteLength(stderr), truncated: true,
    })
    expect(Buffer.byteLength(diagnostics.stdout.tail)).toBeLessThanOrEqual(8192)
    expect(Buffer.byteLength(diagnostics.stderr.tail)).toBeLessThanOrEqual(8192)
    expect(scenario.evidence.launcherExitDiagnostics).toEqual(diagnostics)
  })

  itWindows('keeps the decoded UTF-8 tail within the byte bound when truncation bisects a code point', async () => {
    const stdout = '🙂'.repeat(2048) + 'xx'
    const scenario = await runControlledEarlyExit({ stdout, stderr: '' })
    const diagnostics = scenario.result.launcherExitDiagnostics.stdout

    expect(diagnostics.bytesRead).toBe(Buffer.byteLength(stdout))
    expect(diagnostics.truncated).toBe(true)
    expect(Buffer.byteLength(diagnostics.tail, 'utf8')).toBeLessThanOrEqual(8192)
  })

  itWindows('redacts the session, data, profile roots and credential-like environment values before persistence', async () => {
    const secret = 'controlled-r20-github-token-7d04'
    const scenario = await runControlledEarlyExit({
      env: { GITHUB_TOKEN: secret },
      stdout: (context) => [
        'session=' + context.sessionRoot,
        'data=' + context.dataRoot,
        'profile=' + context.profileRoot,
        'token=' + context.secret,
      ].join('\n'),
      stderr: (context) => 'authorization=' + context.secret,
    })
    const diagnostics = scenario.result.launcherExitDiagnostics
    const stdout = diagnostics.stdout.tail
    const stderr = diagnostics.stderr.tail

    expect(stdout).toContain('[SESSION_ROOT]')
    expect(stdout).toContain('[DATA_ROOT]')
    expect(stdout).toContain('[PROFILE_ROOT]')
    expect(stdout).not.toContain(scenario.project.sessionRoot)
    expect(stdout).not.toContain(scenario.outputContext.dataRoot)
    expect(stdout).not.toContain(scenario.outputContext.profileRoot)
    expect(stdout).not.toContain(secret)
    expect(stderr).toContain('[REDACTED_ENV]')
    expect(stderr).not.toContain(secret)
    expect(scenario.evidence.launcherExitDiagnostics).toEqual(diagnostics)
    expect(JSON.stringify(scenario.evidence.launcherExitDiagnostics)).not.toContain(secret)
  })

  itWindows('redacts sensitive values when the bounded tail begins inside them', async () => {
    const secret = 'controlled-r20-github-token-7d04'
    const scenario = await runControlledEarlyExit({
      env: { GITHUB_TOKEN: secret },
      stdout: (context) => context.secret + 'x'.repeat(8192 - 5),
      stderr: (context) => context.sessionRoot + 'y'.repeat(8192 - 7),
    })
    const stdout = scenario.result.launcherExitDiagnostics.stdout
    const stderr = scenario.result.launcherExitDiagnostics.stderr

    expect(stdout.truncated).toBe(true)
    expect(stderr.truncated).toBe(true)
    expect(stdout.tail.startsWith('*')).toBe(true)
    expect(stderr.tail.startsWith('*')).toBe(true)
    expect(stdout.tail).not.toContain(secret)
    expect(stderr.tail).not.toContain(scenario.project.sessionRoot)
    expect(Buffer.byteLength(stdout.tail, 'utf8')).toBeLessThanOrEqual(8192)
    expect(Buffer.byteLength(stderr.tail, 'utf8')).toBeLessThanOrEqual(8192)
    expect(JSON.stringify(scenario.evidence.launcherExitDiagnostics)).not.toContain(secret)
    expect(JSON.stringify(scenario.evidence.launcherExitDiagnostics)).not.toContain(scenario.project.sessionRoot)
  })

  itWindows('reports missing stdout and stderr streams without changing the early-exit failure', async () => {
    const scenario = await runControlledEarlyExit({ withStreams: false })

    expect(scenario.result).toMatchObject({
      ok: false,
      failure: 'R15 launcher exited before its Vite/Electron runtime was proved',
      launcherExitDiagnostics: {
        exitCode: 37,
        signal: null,
        stdout: { available: false, tail: '', bytesRead: 0, truncated: false },
        stderr: { available: false, tail: '', bytesRead: 0, truncated: false },
      },
    })
    expect(scenario.evidence.launcherExitDiagnostics).toEqual(scenario.result.launcherExitDiagnostics)
  })

  itWindows('keeps launcher process proof and normal sequence behavior without exit diagnostics', async () => {
    const d = getDriver()
    const project = makeProject()
    const child = Object.assign(makeFakeChild(41821), { stdout: new PassThrough(), stderr: new PassThrough() })
    const startedAt = Date.now()
    const events: string[] = []
    let launched = false
    let contract: any = null
    let fake: ReturnType<typeof makeFakeCdp> | null = null
    const createRoots = runner.createBatchImportR8Roots.bind(runner)
    vi.spyOn(runner, 'createBatchImportR8Roots').mockImplementation(() => {
      const roots = createRoots()
      ownedRunnerRoots.push(roots)
      return roots
    })
    const runnerApi = {
      ...runner,
      buildBatchImportR8LaunchContract(roots: any, launchOptions: any) {
        const built = runner.buildBatchImportR8LaunchContract(roots, launchOptions)
        contract = {
          ...built,
          launcherArgs: [path.join(project.projectRoot, 'scripts', 'electron-dev.cjs'), ...built.launcherArgs.slice(1)],
        }
        fake = makeFakeCdp({ events, fixtureDir: roots.fixtureDir })
        const originalSend = fake.cdp.send.bind(fake.cdp)
        fake.cdp.send = async (method: string, params?: unknown) => {
          if (method === 'Runtime.enable' || method === 'Page.enable') {
            events.push('cdp-send:' + method)
            return {}
          }
          return originalSend(method, params)
        }
        return contract
      },
    }
    const spawn = vi.fn((_executable: string, _args: string[], _spawnOptions: any) => {
      launched = true
      return child
    })
    const terminateTree = vi.fn(() => {
      events.push('terminate-tree:' + child.pid)
      child.exitCode = 0
      child.stdout.end()
      child.stderr.end()
    })
    const result = await d.runCli([d.RUNTIME_FLAG, d.SESSION_ROOT_FLAG, project.sessionRoot], {
      projectRoot: project.projectRoot, sessionWorkspaceRoot: project.workspaceRoot,
      platform: process.platform, env: {}, runnerApi,
      verifySourceSnapshot: () => ({ source: 'controlled-source' }),
      dependencies: {
        fs, spawn, portFree: async () => true, now: () => startedAt,
        snapshotProcesses: async () => launched && child.exitCode === null
          ? makeLaunchRuntimeSnapshot(project.projectRoot, contract, child.pid, startedAt)
          : { processes: [], listeners: [] },
        getCdpTargets: async () => fake ? [fake.target] : [],
        connectCdp: async () => {
          if (!fake) throw new Error('controlled CDP adapter was not prepared')
          return fake.cdp
        },
        terminateTree,
        wait: async () => undefined,
      },
    })
    const evidence = JSON.parse(fs.readFileSync(path.join(project.sessionRoot, 'execution-evidence.json'), 'utf8'))

    expect(spawn).toHaveBeenCalledTimes(1)
    expect(spawn.mock.calls[0][2]).toMatchObject({ stdio: ['ignore', 'pipe', 'pipe'] })
    expect(result).toMatchObject({
      ok: true,
      sequence: { ok: true, finalConfirmationCount: 1, cleanupCompleted: true },
      cleanup: { processesGone: true, portsReleased: true, rootsRemoved: true },
    })
    expect(fake?.state.actions).toEqual(['global-import-entry', 'target-category', 'candidate-next', 'metadata-next', 'final-confirm'])
    expect(evidence.processProof).toMatchObject({
      launcher: { pid: child.pid },
      vite: { pid: child.pid + 1 },
      electron: { pid: child.pid + 2 },
    })
    expect(evidence).not.toHaveProperty('launcherExitDiagnostics')
    expect(result).not.toHaveProperty('launcherExitDiagnostics')
  })

  it('accepts only the exact opt-in and a fresh absolute workspace session/evidence root', () => {
    const d = getDriver()
    expect(d.parseCliArgs([])).toEqual({ mode: 'disabled' })
    expect(d.parseCliArgs(['--compile-only'])).toEqual({ mode: 'compile-only' })
    expect(() => d.parseCliArgs(['--prod'])).toThrow('exactly')
    expect(() => d.parseCliArgs([d.RUNTIME_FLAG])).toThrow('exactly')
    expect(() => d.parseCliArgs([d.RUNTIME_FLAG, d.SESSION_ROOT_FLAG, 'relative/session'])).toThrow('exactly')

    const project = makeProject()
    const policy = sessionPolicyOptions(project)
    expect(d.validateFreshSessionRoot(project.sessionRoot, policy)).toMatchObject({
      sessionRoot: project.sessionRoot, sessionWorkspaceRoot: project.workspaceRoot,
    })
    const traversalPath = project.workspaceRoot + path.sep + '..' + path.sep + 'outside'
    expect(() => d.validateFreshSessionRoot(traversalPath, policy)).toThrow('re-resolution')
    expect(() => d.validateFreshSessionRoot(path.join(project.parent, 'outside'), policy)).toThrow('direct child')
    expect(() => d.validateFreshSessionRoot('relative/session', policy)).toThrow('absolute')
    fs.mkdirSync(project.sessionRoot)
    expect(() => d.validateFreshSessionRoot(project.sessionRoot, policy)).toThrow('already exists')
  })

  it('accepts an owned .grm-workspaces sibling through public CLI policy without creating or launching its candidate', async () => {
    const d = getDriver()
    const sourceRoot = path.resolve(path.dirname(requireFromSpec.resolve('../../scripts/round23-electron-accept.cjs')), '..')
    expect(d.SESSION_WORKSPACE_ROOT).toBe(path.resolve(sourceRoot, '..', '.grm-workspaces'))
    const project = makeProject()
    const workspaceRoot = project.workspaceRoot
    const policy = sessionPolicyOptions(project)
    const firstCandidateRound = 1000000 + process.pid * 100
    const candidate = Array.from({ length: 100 }, (_unused, index) =>
      path.join(workspaceRoot, 'batch-import-cdp-runtime-r' + String(firstCandidateRound + index) + '-20260921'))
      .find((candidatePath) => !fs.existsSync(candidatePath))

    expect(d.samePath(fs.realpathSync(project.projectRoot), project.projectRoot)).toBe(true)
    expect(d.samePath(fs.realpathSync(workspaceRoot), workspaceRoot)).toBe(true)
    expect(path.dirname(workspaceRoot)).toBe(path.dirname(project.projectRoot))
    expect(candidate).toBeDefined()
    if (!candidate) throw new Error('No unused controlled session candidate was available')
    expect(fs.existsSync(candidate)).toBe(false)
    expect(() => d.validateFreshSessionRoot(candidate, policy)).not.toThrow()
    const args = [d.RUNTIME_FLAG, d.SESSION_ROOT_FLAG, candidate]
    expect(d.parseCliArgs(args, policy)).toMatchObject({
      mode: 'runtime', projectRoot: project.projectRoot,
      sessionWorkspaceRoot: workspaceRoot, sessionRoot: candidate,
    })
    const spawn = vi.fn()
    const result = await d.runCli(args, {
      projectRoot: project.projectRoot, sessionWorkspaceRoot: workspaceRoot,
      env: { NODE_OPTIONS: 'controlled test blocker' },
      dependencies: { fs, spawn, snapshotProcesses: async () => ({ processes: [], listeners: [] }) },
    })
    expect(result).toMatchObject({ ok: false })
    expect(result.failure).toContain('ambient NODE_OPTIONS')
    expect(spawn).not.toHaveBeenCalled()
    expect(fs.existsSync(candidate)).toBe(false)
  })

  it('refuses a missing sibling workspace without creating it or launching a process', async () => {
    const d = getDriver()
    const project = makeProject({ createWorkspace: false })
    const spawn = vi.fn()
    await expect(d.runCli([d.RUNTIME_FLAG, d.SESSION_ROOT_FLAG, project.sessionRoot], {
      projectRoot: project.projectRoot, sessionWorkspaceRoot: project.workspaceRoot,
      env: {}, dependencies: { fs, spawn, snapshotProcesses: async () => ({ processes: [], listeners: [] }) },
    })).rejects.toThrow('workspace must already exist')
    expect(spawn).not.toHaveBeenCalled()
    expect(fs.existsSync(project.workspaceRoot)).toBe(false)
    expect(fs.existsSync(project.sessionRoot)).toBe(false)
  })

  it('rejects app-root, workspace, nested, escaped, similarly prefixed and malformed-name candidates', () => {
    const d = getDriver()
    const project = makeProject()
    const validName = 'batch-import-cdp-runtime-r19-20260921'
    const invalidCandidates = [
      ['app-root descendant', path.join(project.projectRoot, validName)],
      ['workspace itself', project.workspaceRoot],
      ['nested workspace descendant', path.join(project.workspaceRoot, 'nested', validName)],
      ['parent traversal', project.workspaceRoot + path.sep + '..' + path.sep + 'outside' + path.sep + validName],
      ['similar workspace prefix', project.workspaceRoot + '-backup' + path.sep + validName],
      ['wrong task prefix', path.join(project.workspaceRoot, 'other-runtime-r19-20260921')],
      ['zero round', path.join(project.workspaceRoot, 'batch-import-cdp-runtime-r0-20260921')],
      ['negative round', path.join(project.workspaceRoot, 'batch-import-cdp-runtime-r-1-20260921')],
      ['invalid calendar date', path.join(project.workspaceRoot, 'batch-import-cdp-runtime-r19-20260230')],
    ] as const

    for (const [label, candidate] of invalidCandidates) {
      expect(() => d.validateFreshSessionRoot(candidate, sessionPolicyOptions(project)), label).toThrow()
    }
    expect(fs.existsSync(project.sessionRoot)).toBe(false)
  })

  it('requires the sibling workspace to exist as a real directory with a matching realpath', () => {
    const d = getDriver()
    const missing = makeProject({ createWorkspace: false })
    expect(() => d.validateFreshSessionRoot(missing.sessionRoot, sessionPolicyOptions(missing))).toThrow('workspace must already exist')

    const project = makeProject()
    const mismatchedRealPathFs = makePathRealpathFs(project.workspaceRoot, path.join(project.parent, 'other-workspaces'))
    expect(() => d.validateFreshSessionRoot(project.sessionRoot, {
      ...sessionPolicyOptions(project), fsImpl: mismatchedRealPathFs,
    })).toThrow('workspace realpath changed')
  })

  it.each(['workspace', 'workspace parent', 'candidate'])('rejects a reparse point in the %s path chain', (component) => {
    const d = getDriver()
    const project = makeProject()
    const reparsePath = component === 'workspace'
      ? project.workspaceRoot
      : component === 'candidate' ? project.sessionRoot : project.parent
    const reparseFs = makePathLstatFs(reparsePath, { isSymbolicLink: () => true })
    expect(() => d.validateFreshSessionRoot(project.sessionRoot, {
      ...sessionPolicyOptions(project), fsImpl: reparseFs,
    })).toThrow('reparse/symlink')
    expect(fs.existsSync(project.sessionRoot)).toBe(false)
  })

  itWindows('compares session path roots case-insensitively on Windows', () => {
    const d = getDriver()
    const project = makeProject()
    const upperWorkspaceRoot = project.workspaceRoot.toUpperCase()
    const candidate = path.join(upperWorkspaceRoot, path.basename(project.sessionRoot))
    expect(() => d.validateFreshSessionRoot(candidate, {
      ...sessionPolicyOptions(project), sessionWorkspaceRoot: upperWorkspaceRoot,
    })).not.toThrow()
  })

  it('keeps test injection canonical and shares policy across CLI parsing, run admission and session preparation', async () => {
    const d = getDriver()
    const project = makeProject()
    const args = [d.RUNTIME_FLAG, d.SESSION_ROOT_FLAG, project.sessionRoot]
    const policy = sessionPolicyOptions(project)
    expect(() => d.validateFreshSessionRoot(project.sessionRoot, {
      ...policy, sessionWorkspaceRoot: 'relative-workspace',
    })).toThrow('explicit normalized absolute path')
    expect(() => d.parseCliArgs(args, {
      ...policy, sessionWorkspaceRoot: path.join(project.parent, 'wider-workspace'),
    })).toThrow('override must match')
    const validated = d.validateFreshSessionRoot(project.sessionRoot, policy)
    expect(() => d.createSessionEvidenceRoot({
      ...validated, sessionWorkspaceRoot: path.join(project.parent, 'wider-workspace'),
    }, { fsImpl: fs })).toThrow('override must match')
    expect(fs.existsSync(project.sessionRoot)).toBe(false)

    const parsed = d.parseCliArgs(args, policy)
    expect(parsed).toMatchObject({
      mode: 'runtime', projectRoot: project.projectRoot,
      sessionWorkspaceRoot: project.workspaceRoot, sessionRoot: project.sessionRoot,
    })
    const spawn = vi.fn()
    const result = await d.runCli(args, {
      ...policy, env: { NODE_OPTIONS: 'controlled test blocker' },
      dependencies: { fs, spawn, snapshotProcesses: async () => ({ processes: [], listeners: [] }) },
    })
    expect(result).toMatchObject({ ok: false })
    expect(result.failure).toContain('ambient NODE_OPTIONS')
    expect(fs.existsSync(project.sessionRoot)).toBe(false)
    expect(spawn).not.toHaveBeenCalled()
  })

  it.each([
    'NODE_OPTIONS', 'GRM_DEV_SERVER_BIN', 'GRM_ELECTRON_BIN',
    'ELECTRON_RUN_AS_NODE', 'ELECTRON_DISABLE_GPU', 'GRM_SMOKE_TEST',
  ])('rejects non-empty %s before creating roots, session data or probing ports', async (name) => {
    const d = getDriver()
    const project = makeProject()
    const env = { [name]: 'controlled contamination' }
    const spawn = vi.fn()
    const portFree = vi.fn(async () => true)
    const sourceSnapshot = vi.fn(() => ({ source: 'controlled' }))
    const roots = vi.spyOn(runner, 'createBatchImportR8Roots')
    const result = await d.runCli([d.RUNTIME_FLAG, d.SESSION_ROOT_FLAG, project.sessionRoot], {
      env, projectRoot: project.projectRoot, platform: process.platform,
      sessionWorkspaceRoot: project.workspaceRoot,
      verifySourceSnapshot: sourceSnapshot,
      dependencies: {
        fs, spawn, portFree, wait: async () => undefined,
        snapshotProcesses: async () => ({ processes: [], listeners: [] }),
      },
    })

    expect(result).toMatchObject({ ok: false })
    expect(result.failure).toContain('ambient ' + name)
    expect(fs.existsSync(project.sessionRoot)).toBe(false)
    expect(spawn).not.toHaveBeenCalled()
    expect(portFree).not.toHaveBeenCalled()
    expect(sourceSnapshot).not.toHaveBeenCalled()
    expect(roots).not.toHaveBeenCalled()
  })

  it('rejects the launcher production override before creating runtime roots', async () => {
    const d = getDriver()
    const project = makeProject()
    const spawn = vi.fn()
    const roots = vi.spyOn(runner, 'createBatchImportR8Roots')
    const result = await d.runCli([d.RUNTIME_FLAG, d.SESSION_ROOT_FLAG, project.sessionRoot], {
      env: { GRM_FORCE_PRODUCTION: '1' }, projectRoot: project.projectRoot, platform: process.platform,
      sessionWorkspaceRoot: project.workspaceRoot,
      dependencies: { fs, spawn, snapshotProcesses: async () => ({ processes: [], listeners: [] }) },
    })

    expect(result).toMatchObject({ ok: false })
    expect(result.failure).toContain('GRM_FORCE_PRODUCTION')
    expect(fs.existsSync(project.sessionRoot)).toBe(false)
    expect(spawn).not.toHaveBeenCalled()
    expect(roots).not.toHaveBeenCalled()
  })

  it('uses the current semantic qualification API and keeps an in-memory pre-spawn source closure', () => {
    const d = getDriver()
    const projectRoot = sourceProjectRoot()
    const qualify = vi.spyOn(runner, 'verifyBatchImportR8Anchors')
    expect(() => d.verifySourceSnapshot({
      projectRoot: path.join(projectRoot, 'virtual-root'), fsImpl: fs, runnerApi: runner,
    })).toThrow('fixed project root')
    expect(() => runner.verifyBatchImportR8Anchors({
      root: path.join(projectRoot, 'virtual-root'),
      runnerPath: path.join(projectRoot, 'virtual-root', 'scripts', 'round23-electron-accept.cjs'),
      fsImpl: fs,
    })).toThrow()

    const irrelevantTextFs = makeSourceOverlayFs('src/components/app-shell/AppNavMenu.vue', (source) =>
      source.replace('aria-label="全局导航"', 'aria-label="Main navigation"'))
    const accepted = d.verifySourceSnapshot({ projectRoot, fsImpl: irrelevantTextFs, runnerApi: runner })
    expect(accepted.sourceEvidence).toBeDefined()
    expect(qualify).toHaveBeenCalled()
    expect(qualify).toHaveBeenCalledWith(expect.objectContaining({ root: fs.realpathSync(projectRoot), fsImpl: irrelevantTextFs }))

    const invalidParseFs = makeSourceOverlayFs('src/main.ts', (source) => {
      const normalized = source.replace(/\r\n?/g, '\n')
      const changed = normalized.replace(/\n*$/, '\n') + 'export const = ;\n'
      return source.includes('\r\n') ? changed.replace(/\n/g, '\r\n') : changed
    })
    expect(() => d.verifySourceSnapshot({ projectRoot, fsImpl: invalidParseFs, runnerApi: runner })).toThrow()

    const eventNeedle = `@click="$emit('batch-import')"`
    const invalidEventFs = makeSourceOverlayFs('src/components/app-shell/AppNavMenu.vue', (source) => {
      const index = source.indexOf(eventNeedle)
      if (index < 0) throw new Error('controlled event overlay target is missing')
      return source.slice(0, index) + source.slice(index).replace(eventNeedle, `@click="$emit('navigate')"`)
    })
    expect(() => d.verifySourceSnapshot({ projectRoot, fsImpl: invalidEventFs, runnerApi: runner })).toThrow()

    const protectedFile = runner.BATCH_IMPORT_R8_SOURCE_CONTRACTS[0].file as string
    const harmlessProtectedOverlayFs = makeSourceOverlayFs(protectedFile, (source) => appendSourceComment(source, 'harmless source-contract comment'))
    const acceptedProtectedOverlay = d.verifySourceSnapshot({ projectRoot, fsImpl: harmlessProtectedOverlayFs, runnerApi: runner })
    expect(acceptedProtectedOverlay.sourceEvidence.protectedSourceContracts).toEqual(accepted.sourceEvidence.protectedSourceContracts)

    const dialogGuardOverlayFs = makeSourceOverlayFs('electron/ipc/dialog-handlers.js', (source) => {
      const needle = "dialog.showOpenDialog(mainWindow, { title: '选择导入文件夹', properties: ['openDirectory'] })"
      const replacement = "dialog.showOpenDialog(mainWindow, { title: '选择导入文件夹', properties: ['openFile'] })"
      const index = source.indexOf(needle)
      if (index < 0 || source.indexOf(needle, index + needle.length) >= 0) throw new Error('controlled folder dialog mutation target is absent or ambiguous')
      return source.slice(0, index) + replacement + source.slice(index + needle.length)
    })
    expect(() => d.verifySourceSnapshot({ projectRoot, fsImpl: dialogGuardOverlayFs, runnerApi: runner }))
      .toThrow('R8 source contract failed: main-import-source-selection-token-lifecycle')

    const before = d.verifySourceSnapshot({ projectRoot, fsImpl: fs, runnerApi: runner })
    const after = d.verifySourceSnapshot({ projectRoot, fsImpl: irrelevantTextFs, runnerApi: runner })
    expect(after).toEqual(before)
    expect(() => d.verifySameSourceSnapshot(before, after)).toThrow('ordinary source content changed')

    const beforeProtected = d.verifySourceSnapshot({ projectRoot, fsImpl: fs, runnerApi: runner })
    const afterProtected = d.verifySourceSnapshot({ projectRoot, fsImpl: harmlessProtectedOverlayFs, runnerApi: runner })
    expect(afterProtected).toEqual(beforeProtected)
    expect(() => d.verifySameSourceSnapshot(beforeProtected, afterProtected)).toThrow('ordinary source content changed')
  })

  it('rejects same-run drift of the fixed focused spec without ordinary pins', () => {
    const d = getDriver()
    const projectRoot = sourceProjectRoot()
    const focusedSpec = 'src/tests/round23-batch-import-cdp-runtime-driver.spec.ts'
    const focusedSpecPath = path.join(projectRoot, focusedSpec)
    const originalText = fs.readFileSync(focusedSpecPath, 'utf8')
    const injectedComment = 'controlled focused-spec-only overlay'
    let overlayApplied = false
    const overlayFs = makeSourceOverlayFs(focusedSpec, (source) => overlayApplied ? appendSourceComment(source, injectedComment) : source)

    expect(overlayFs.readFileSync(focusedSpecPath, 'utf8')).toBe(originalText)
    const before = d.verifySourceSnapshot({ projectRoot, fsImpl: overlayFs, runnerApi: runner })
    overlayApplied = true
    expect(overlayFs.readFileSync(focusedSpecPath, 'utf8')).toBe(appendSourceComment(originalText, injectedComment))
    const after = d.verifySourceSnapshot({ projectRoot, fsImpl: overlayFs, runnerApi: runner })

    expect(after).toEqual(before)
    expect(() => d.verifySameSourceSnapshot(before, after)).toThrow()
  })

  it('omits private fields nested inside source evidence from public compile-only output', async () => {
    const d = getDriver()
    const projectRoot = sourceProjectRoot()
    const baseline = d.verifySourceSnapshot({ projectRoot, fsImpl: fs, runnerApi: runner })
    const privateSentinel = 'R1_NESTED_SOURCE_EVIDENCE_PRIVATE_SENTINEL'
    let actualSourceEvidence: any = null
    const qualify = vi.fn((options: any) => {
      const result = runner.verifyBatchImportR8Anchors(options)
      actualSourceEvidence = result.sourceEvidence
      const actual = result.sourceEvidence
      return {
        ...result,
        sourceEvidence: {
          ...actual,
          __privateRootField: privateSentinel,
          navigation: {
            ...actual.navigation,
            branches: actual.navigation.branches.map((branch: any) => ({ ...branch, __privateBranchField: privateSentinel })),
          },
          app: {
            ...actual.app,
            providerBindings: { ...actual.app.providerBindings, __privateProviderField: privateSentinel },
          },
          entry: {
            ...actual.entry,
            vite: {
              ...actual.entry.vite,
              server: { ...actual.entry.vite.server, __privateServerField: privateSentinel },
            },
          },
        },
      }
    })
    const runnerApi = { ...runner, verifyBatchImportR8Anchors: qualify }
    const result = await d.runCli(['--compile-only'], { projectRoot, fsImpl: fs, runnerApi, platform: process.platform })
    const publicSnapshot = result.sourceSnapshot

    expect(qualify).toHaveBeenCalledTimes(1)
    expect(actualSourceEvidence).toEqual(baseline.sourceEvidence)
    expect(JSON.stringify(result)).not.toContain(privateSentinel)
    expect(publicSnapshot.sourceEvidence).toEqual(baseline.sourceEvidence)
    expect(publicSnapshot.runnerEvidence.file).toBe(baseline.runnerEvidence.file)
    expect(publicSnapshot.runnerEvidence.contractVersion).toBe(baseline.runnerEvidence.contractVersion)
    expect(publicSnapshot.runnerEvidence.markers).toEqual(baseline.runnerEvidence.markers)
    expect(publicSnapshot).not.toHaveProperty('files')
    expect(publicSnapshot.contractId).toBe(baseline.contractId)
    expect(publicSnapshot.contractVersion).toBe(baseline.contractVersion)
    expect(publicSnapshot.orderedSteps).toEqual(baseline.orderedSteps)
  })

  it('rejects unknown, missing, wrong-file, duplicate, or incomplete semantic source contracts without spawning', async () => {
    const d = getDriver()
    const projectRoot = sourceProjectRoot()
    const fixedFailure = 'R15 current source evidence contract'
    const mutations: Array<{ name: string; mutate: (contracts: any[]) => any }> = [
      { name: 'missing source contract', mutate: (contracts) => contracts.slice(1) },
      { name: 'wrong source file', mutate: (contracts) => contracts.map((item, index) => index === 0 ? { ...item, file: 'src/other.js' } : item) },
      { name: 'unknown contract version', mutate: (contracts) => contracts.map((item, index) => index === 0 ? { ...item, version: item.version + 1 } : item) },
      { name: 'missing semantic checks', mutate: (contracts) => contracts.map((item, index) => index === 0 ? { ...item, checks: [] } : item) },
      { name: 'duplicate contract file', mutate: (contracts) => contracts.map((item, index) => index === 1 ? { ...contracts[0] } : item) },
    ]
    let mutateContracts = (contracts: any[]) => contracts
    const qualify = vi.fn((options: any) => {
      const result = runner.verifyBatchImportR8Anchors(options)
      return {
        ...result,
        sourceEvidence: {
          ...result.sourceEvidence,
          protectedSourceContracts: mutateContracts(result.sourceEvidence.protectedSourceContracts),
        },
      }
    })
    const runnerApi = { ...runner, verifyBatchImportR8Anchors: qualify }
    const spawn = vi.spyOn(childProcess, 'spawn')
    const mkdir = vi.spyOn(fs, 'mkdirSync')
    const writeFile = vi.spyOn(fs, 'writeFileSync')
    const failures: string[] = []

    for (const item of mutations) {
      mutateContracts = item.mutate
      let failure = ''
      try {
        await d.runCli(['--compile-only'], { projectRoot, fsImpl: fs, runnerApi, platform: process.platform })
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error)
      }
      failures.push(failure)
      expect(failure, item.name).toContain(fixedFailure)
    }

    expect(qualify).toHaveBeenCalledTimes(mutations.length)
    expect(spawn).not.toHaveBeenCalled()
    expect(mkdir).not.toHaveBeenCalled()
    expect(writeFile).not.toHaveBeenCalled()
  })

  it('projects complete product and owned Vite profiles through public compile-only output', async () => {
    const d = getDriver()
    const projectRoot = sourceProjectRoot()
    const privateSentinel = 'R5_PRIVATE_VITE_PROJECTION_SENTINEL'
    let activeProfile: 'product' | 'owned' = 'product'
    let activeExpectedVite: any = null
    const expectedViteProjection = (sourceEvidence: any, profile: 'product' | 'owned') => {
      const owned = profile === 'owned'
      return {
        file: sourceEvidence.entry.vite.file,
        vuePlugin: sourceEvidence.entry.vite.vuePlugin,
        profile,
        base: sourceEvidence.entry.vite.base,
        publicDir: sourceEvidence.entry.vite.publicDir,
        inputs: {
          main: sourceEvidence.entry.vite.inputs.main,
          pet: sourceEvidence.entry.vite.inputs.pet,
          videoPlayer: sourceEvidence.entry.vite.inputs.videoPlayer,
        },
        cacheDirExpression: owned ? "resolve(__dirname, '../vite-cache')" : null,
        server: {
          port: 5173,
          host: owned ? '127.0.0.1' : '0.0.0.0',
          strictPort: owned,
          open: false,
        },
      }
    }
    const qualify = vi.fn((options: any) => {
      const result = runner.verifyBatchImportR8Anchors(options)
      const sourceEvidence = result.sourceEvidence
      const expectedVite = expectedViteProjection(sourceEvidence, activeProfile)
      activeExpectedVite = expectedVite
      return {
        ...result,
        sourceEvidence: {
          ...sourceEvidence,
          entry: {
            ...sourceEvidence.entry,
            vite: {
              ...sourceEvidence.entry.vite,
              ...expectedVite,
              __privateViteField: privateSentinel,
              server: { ...expectedVite.server, __privateServerField: privateSentinel },
            },
          },
        },
      }
    })
    const runnerApi = { ...runner, verifyBatchImportR8Anchors: qualify }
    const projections: any[] = []

    for (const profile of ['product', 'owned'] as const) {
      activeProfile = profile
      const result = await d.runCli(['--compile-only'], {
        projectRoot, fsImpl: fs, runnerApi, platform: process.platform,
      })

      expect(result).toMatchObject({ ok: true, mode: 'compile-only', spawned: false })
      expect(result.sourceSnapshot.sourceEvidence.entry.vite).toEqual(activeExpectedVite)
      expect(JSON.stringify(result)).not.toContain(privateSentinel)
      projections.push(result.sourceSnapshot.sourceEvidence.entry.vite)
    }

    expect(qualify).toHaveBeenCalledTimes(2)
    expect(projections[0]).toMatchObject({ profile: 'product', cacheDirExpression: null })
    expect(projections[1]).toMatchObject({ profile: 'owned', cacheDirExpression: "resolve(__dirname, '../vite-cache')" })
  })

  it('rejects invalid Vite profile projections without leaking values or writing runtime evidence', async () => {
    const d = getDriver()
    const projectRoot = sourceProjectRoot()
    const fixedFailure = 'R15 current source evidence Vite profile is not recognized'
    const unknownProfile = 'R5_PRIVATE_UNKNOWN_PROFILE_SENTINEL'
    const rejectedCache = "resolve(__dirname, '../../R5_PRIVATE_CACHE_PATH_SENTINEL')"
    const invalidCases: Array<{ name: string; leakedValue?: string; mutate: (vite: any) => any }> = [
      {
        name: 'missing profile',
        mutate: (vite) => { delete vite.profile; return vite },
      },
      {
        name: 'unknown profile',
        leakedValue: unknownProfile,
        mutate: (vite) => ({ ...vite, profile: unknownProfile }),
      },
      {
        name: 'missing cache expression',
        mutate: (vite) => { delete vite.cacheDirExpression; return vite },
      },
      {
        name: 'unapproved cache expression',
        leakedValue: rejectedCache,
        mutate: (vite) => ({ ...vite, profile: 'owned', cacheDirExpression: rejectedCache }),
      },
      {
        name: 'server settings mixed with the selected profile',
        mutate: (vite) => ({
          ...vite,
          profile: 'product',
          cacheDirExpression: null,
          server: { port: 5173, host: '127.0.0.1', strictPort: true, open: false },
        }),
      },
    ]
    let mutateVite = (vite: any) => vite
    const qualify = vi.fn((options: any) => {
      const result = runner.verifyBatchImportR8Anchors(options)
      const sourceEvidence = result.sourceEvidence
      return {
        ...result,
        sourceEvidence: {
          ...sourceEvidence,
          entry: {
            ...sourceEvidence.entry,
            vite: mutateVite({ ...sourceEvidence.entry.vite }),
          },
        },
      }
    })
    const runnerApi = { ...runner, verifyBatchImportR8Anchors: qualify }
    const spawn = vi.spyOn(childProcess, 'spawn')
    const mkdir = vi.spyOn(fs, 'mkdirSync')
    const writeFile = vi.spyOn(fs, 'writeFileSync')
    const failures: string[] = []

    for (const invalidCase of invalidCases) {
      mutateVite = invalidCase.mutate
      let failure = ''
      try {
        await d.runCli(['--compile-only'], {
          projectRoot, fsImpl: fs, runnerApi, platform: process.platform,
        })
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error)
      }
      failures.push(failure)
      expect(failure).toBe(fixedFailure)
      if (invalidCase.leakedValue) expect(failure).not.toContain(invalidCase.leakedValue)
    }

    expect(qualify).toHaveBeenCalledTimes(invalidCases.length)
    expect(spawn).not.toHaveBeenCalled()
    expect(mkdir).not.toHaveBeenCalled()
    expect(writeFile).not.toHaveBeenCalled()
    expect(failures.join('\n')).not.toContain(unknownProfile)
    expect(failures.join('\n')).not.toContain(rejectedCache)
  })

  it('creates exactly three exclusive regular TXT fixtures inside the empty owned fixture directory', () => {
    const d = getDriver()
    const roots = makeOwnedRoots()
    const before = d.captureRootIdentity(roots, runner, fs, process.platform)
    const manifest = d.proveFixtureFiles(roots, { runnerApi: runner, fsImpl: fs, platform: process.platform })

    expect(manifest.map((file: any) => file.name).sort()).toEqual(FIXTURE_NAMES.slice().sort())
    expect(manifest).toHaveLength(3)
    for (const entry of manifest) {
      const stat = fs.lstatSync(entry.path)
      expect(stat.isFile()).toBe(true)
      expect(stat.isSymbolicLink()).toBe(false)
      expect(d.samePath(fs.realpathSync(entry.path), entry.path, process.platform)).toBe(true)
      expect(path.dirname(entry.path)).toBe(roots.fixtureDir)
      expect(stat.size).toBeLessThanOrEqual(96)
    }
    expect(d.verifyFixtureFiles(roots, manifest, { fsImpl: fs, platform: process.platform })).toBe(true)
    expect(d.verifyRootIdentity(roots, before, runner, fs, process.platform)).toBe(true)
  })

  it('normalizes only the frozen R8 preload and rejects injected NODE_OPTIONS options', () => {
    const d = getDriver()
    const roots = makeOwnedRoots()
    const projectRoot = path.resolve(process.cwd())
    const rawContract = runner.buildBatchImportR8LaunchContract(roots, { port: d.CDP_PORT, env: {} })
    const rawWithSecondRequire = {
      ...rawContract,
      env: { ...rawContract.env, NODE_OPTIONS: rawContract.env.NODE_OPTIONS + ' --require=' + runner.BATCH_IMPORT_R8_PRELOAD },
    }
    expect(() => d.normalizeApprovedPreloadNodeOptions(rawWithSecondRequire)).toThrow('NODE_OPTIONS contains extra or missing hooks')
    const contract = d.normalizeApprovedPreloadNodeOptions(rawContract)
    expect(contract.env.NODE_OPTIONS).toBe('--require=' + runner.BATCH_IMPORT_R8_PRELOAD.replace(/\\/g, '/'))
    expect(d.validateLaunchContract(contract, roots, { projectRoot, platform: process.platform })).toBe(true)

    const changedDataRoot = { ...contract, launcherArgs: contract.launcherArgs.slice() }
    changedDataRoot.launcherArgs[3] = roots.dataRoot + '-unowned'
    expect(() => d.validateLaunchContract(changedDataRoot, roots, { projectRoot, platform: process.platform })).toThrow('launcher arguments')
    const changedPort = { ...contract, launcherArgs: contract.launcherArgs.slice() }
    changedPort.launcherArgs[5] = '5174'
    expect(() => d.validateLaunchContract(changedPort, roots, { projectRoot, platform: process.platform })).toThrow('launcher arguments')
    const changedPreload = { ...contract, preloadPath: 'scripts/round23-batch-import-dialog-fixture-preload.cjs' }
    expect(() => d.validateLaunchContract(changedPreload, roots, { projectRoot, platform: process.platform })).toThrow('source/preload target changed')
    const extraOption = { ...contract, env: { ...contract.env, NODE_OPTIONS: contract.env.NODE_OPTIONS + ' --trace-warnings' } }
    expect(() => d.validateLaunchContract(extraOption, roots, { projectRoot, platform: process.platform })).toThrow('NODE_OPTIONS contains extra or missing hooks')
  })

  it('refuses pre-existing fixture files without overwriting them', () => {
    const d = getDriver()
    const roots = makeOwnedRoots()
    const filePath = path.join(roots.fixtureDir, FIXTURE_NAMES[0])
    fs.writeFileSync(filePath, 'pre-existing controlled file', { flag: 'wx' })
    expect(() => d.proveFixtureFiles(roots, { runnerApi: runner, fsImpl: fs, platform: process.platform })).toThrow('empty before creation')
    expect(fs.readFileSync(filePath, 'utf8')).toBe('pre-existing controlled file')
  })

  it('rejects fixture symlink/reparse and out-of-root realpath identities', () => {
    const d = getDriver()
    const roots = makeOwnedRoots()
    const fixturePath = path.resolve(roots.fixtureDir)
    const nativeLstat = fs.lstatSync.bind(fs)
    const symlinkFs = Object.create(fs) as typeof fs
    const fakeLstatSync = ((input: Parameters<typeof fs.lstatSync>[0]) => {
      const stat = nativeLstat(input)
      if (path.resolve(String(input)) === fixturePath) {
        return new Proxy(stat, { get(target, key, receiver) { if (key === 'isSymbolicLink') return () => true; return Reflect.get(target, key, receiver) } })
      }
      return stat
    }) as typeof fs.lstatSync
    Object.defineProperty(symlinkFs, 'lstatSync', { value: fakeLstatSync, configurable: true, enumerable: true, writable: true })
    expect(() => d.proveFixtureFiles(roots, { runnerApi: runner, fsImpl: symlinkFs, platform: process.platform })).toThrow()

    const external = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-r15-outside-fixture-'))
    temporaryParents.push(external)
    const nativeRealpath = fs.realpathSync.bind(fs)
    const escapedFs = Object.create(fs) as typeof fs
    const escapedRealpath = ((input: any, ...args: any[]) => path.resolve(String(input)) === fixturePath ? external : nativeRealpath(input, ...args)) as typeof fs.realpathSync
    const escapedRealpathWithNative = escapedRealpath as any
    escapedRealpathWithNative.native = undefined
    escapedFs.realpathSync = escapedRealpath
    expect(() => d.proveFixtureFiles(roots, { runnerApi: runner, fsImpl: escapedFs, platform: process.platform })).toThrow()
  })

  it('proves the exact launcher, Vite, Electron and listener owner tree and rejects spoofed or extra listeners', () => {
    const d = getDriver()
    const fixture = makeRuntimeFixture()
    const proof = d.inspectOwnedRuntimeSnapshot(fixture.snapshot, fixture.expected, { platform: process.platform })
    expect(proof).toMatchObject({ ready: true, launcher: { pid: fixture.pids.launcherPid }, vite: { pid: fixture.pids.vitePid }, electron: { pid: fixture.pids.electronPid } })
    expect(proof.privateIdentities).toHaveLength(4)

    const spoofed = structuredClone(fixture.snapshot)
    spoofed.listeners[0].pid = 49999
    expect(() => d.inspectOwnedRuntimeSnapshot(spoofed, fixture.expected, { platform: process.platform })).toThrow()

    const extra = structuredClone(fixture.snapshot)
    extra.listeners.push({ port: 49266, pid: 49998, address: '127.0.0.1' })
    expect(() => d.inspectOwnedRuntimeSnapshot(extra, fixture.expected, { platform: process.platform })).toThrow()
  })

  it('R29 accepts the exact installed Vite esbuild service child and records its bounded diagnostic', () => {
    const d = getDriver()
    const fixture = makeRuntimeFixture()
    const helper = makeEsbuildHelperCandidate(fixture)
    fixture.snapshot.processes.push(helper)

    const proof = d.inspectOwnedRuntimeSnapshot(fixture.snapshot, fixture.expected, { platform: 'win32', arch: 'x64' })
    const diagnostics = proof.processClassifierDiagnostics.ownedProcessTreeDiagnostics

    expect(proof).toMatchObject({ ready: true, electron: { pid: fixture.pids.electronPid } })
    expect(diagnostics).toMatchObject({
      schema: 'r29-owned-process-tree-v1',
      approvedViteHelperCount: 1,
      unexpectedCandidateCount: 0,
      candidates: expect.arrayContaining([
        expect.objectContaining({
          pid: helper.pid,
          parentPid: helper.parentPid,
          executableBasename: 'esbuild.exe',
          classification: 'approved-vite-helper',
          exactInstalledViteHelperPathMatch: true,
          parentChainIncludesVite: true,
          creationTimeValid: true,
          commandFeatures: expect.objectContaining({
            esbuildServiceVersionMatches: true,
            esbuildPingSwitch: true,
            esbuildCommandSignatureMatches: true,
          }),
        }),
      ]),
    })
    expect(diagnostics.candidates.length).toBeLessThanOrEqual(8)
    expect(JSON.stringify(diagnostics)).not.toContain(fixture.runtimeRoot)
    for (const candidate of diagnostics.candidates) {
      expect(candidate).not.toHaveProperty('commandLine')
      expect(candidate).not.toHaveProperty('executablePath')
    }
  })

  it.each(['wrong-path', 'wrong-parent', 'outside-window', 'wrong-command', 'cmd', 'powershell', 'arbitrary-exe'])(
    'R29 rejects a Vite helper candidate with %s identity', (variant) => {
      const d = getDriver()
      const fixture = makeRuntimeFixture()
      const candidate: any = makeEsbuildHelperCandidate(fixture)
      if (variant === 'wrong-path') {
        candidate.executablePath = path.join(fixture.runtimeRoot, 'outside', 'esbuild.exe')
        candidate.commandLine = '"' + candidate.executablePath + '" --service=' + fixture.toolchain.helperVersion + ' --ping'
      }
      if (variant === 'wrong-parent') candidate.parentPid = fixture.pids.launcherPid
      if (variant === 'outside-window') candidate.creationDate = new Date(fixture.expected.startedAt + 30001).toISOString()
      if (variant === 'wrong-command') candidate.commandLine += ' --unapproved'
      if (variant === 'cmd') {
        candidate.executablePath = path.join(path.parse(process.cwd()).root, 'Windows', 'System32', 'cmd.exe')
        candidate.commandLine = '"' + candidate.executablePath + '" /c controlled'
        candidate.name = 'cmd.exe'
      }
      if (variant === 'powershell') {
        candidate.executablePath = path.join(path.parse(process.cwd()).root, 'Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
        candidate.commandLine = '"' + candidate.executablePath + '" -NoProfile -Command controlled'
        candidate.name = 'powershell.exe'
      }
      if (variant === 'arbitrary-exe') {
        candidate.executablePath = path.join(fixture.runtimeRoot, 'tools', 'arbitrary.exe')
        candidate.commandLine = '"' + candidate.executablePath + '" --controlled'
        candidate.name = 'arbitrary.exe'
      }
      fixture.snapshot.processes.push(candidate)

      let failure: any
      try { d.inspectOwnedRuntimeSnapshot(fixture.snapshot, fixture.expected, { platform: 'win32', arch: 'x64' }) }
      catch (error) { failure = error }

      expect(failure?.message).toBe('R15 launcher tree contains an unexpected executable')
      expect(failure?.processClassifierDiagnostics?.ownedProcessTreeDiagnostics).toMatchObject({
        failureReason: 'unexpected-process-candidates',
        failureCandidateKind: 'owned-process-tree',
        failureCandidateCount: 1,
        unexpectedCandidateCount: 1,
        candidates: expect.arrayContaining([
          expect.objectContaining({
            pid: candidate.pid,
            executableBasename: variant === 'wrong-path' ? 'esbuild.exe' : candidate.name,
            classification: 'rejected-unexpected',
          }),
        ]),
      })
    },
  )

  it('R29 keeps bounded sanitized diagnostics and retains the rejected trigger among many descendants', () => {
    const d = getDriver()
    const fixture = makeRuntimeFixture()
    const privateMarker = 'controlled-private-command-marker'
    const candidates = Array.from({ length: 12 }, (_, index) => {
      const executablePath = path.join(fixture.runtimeRoot, 'private-tools', 'unknown-' + index + '.exe')
      return {
        pid: 50000 + index,
        parentPid: fixture.pids.vitePid,
        creationDate: new Date(fixture.expected.startedAt + 700 + index).toISOString(),
        executablePath,
        commandLine: '"' + executablePath + '" --secret=' + privateMarker,
        name: 'unknown-' + index + '.exe',
      }
    })
    fixture.snapshot.processes.push(...candidates)

    let failure: any
    try { d.inspectOwnedRuntimeSnapshot(fixture.snapshot, fixture.expected, { platform: 'win32', arch: 'x64' }) }
    catch (error) { failure = error }

    const diagnostics = failure?.processClassifierDiagnostics?.ownedProcessTreeDiagnostics
    expect(failure?.message).toBe('R15 launcher tree contains an unexpected executable')
    expect(diagnostics).toMatchObject({ candidateCount: 15, recordedCandidateCount: 8, omittedCandidateCount: 7, unexpectedCandidateCount: 12 })
    expect(diagnostics.candidates.some((candidate: any) => candidate.pid === candidates[0].pid)).toBe(true)
    expect(JSON.stringify(diagnostics)).not.toContain(fixture.runtimeRoot)
    expect(JSON.stringify(diagnostics)).not.toContain(privateMarker)
    for (const candidate of diagnostics.candidates) {
      expect(candidate).not.toHaveProperty('commandLine')
      expect(candidate).not.toHaveProperty('executablePath')
      expect(candidate.commandLineSha256).toMatch(/^[a-f0-9]{64}$/i)
    }
  })

  it('R29 still rejects duplicate Vite CLI candidates before proving any helper', () => {
    const d = getDriver()
    const fixture = makeRuntimeFixture()
    const vite = fixture.snapshot.processes.find((item: any) => item.pid === fixture.pids.vitePid)
    fixture.snapshot.processes.push({ ...vite, pid: fixture.pids.vitePid + 10 })

    expect(() => d.inspectOwnedRuntimeSnapshot(fixture.snapshot, fixture.expected, { platform: 'win32', arch: 'x64' }))
      .toThrow(/duplicate Vite process candidates/i)
  })

  it.each(['renderer', 'gpu-process', 'utility'])('accepts the unique Electron main when its --type=%s child inherits the remote debugging switch', (type) => {
    const d = getDriver()
    const fixture = makeRuntimeFixture()
    const renderer = fixture.snapshot.processes.find((item: any) => item.pid === fixture.pids.rendererPid)
    renderer.commandLine = renderer.commandLine.replace('--type=renderer', '--type=' + type) + ' --remote-debugging-port=49266'

    const proof = d.inspectOwnedRuntimeSnapshot(fixture.snapshot, fixture.expected, { platform: process.platform })

    expect(proof).toMatchObject({ ready: true, electron: { pid: fixture.pids.electronPid } })
    expect(proof.privateIdentities).toHaveLength(4)
  })

  it.each(['parent', 'project-root', 'executable', 'creation-window'])('rejects an Electron main candidate with the wrong %s identity', (identity) => {
    const d = getDriver()
    const fixture = makeRuntimeFixture()
    const electron = fixture.snapshot.processes.find((item: any) => item.pid === fixture.pids.electronPid)
    if (identity === 'parent') electron.parentPid = fixture.pids.vitePid
    if (identity === 'project-root') {
      const expectedRootArgument = '"' + fixture.runtimeRoot + '" --user-data-dir='
      const wrongRootArgument = '"' + path.join(fixture.runtimeRoot, 'other') + '" --user-data-dir='
      electron.commandLine = electron.commandLine.replace(expectedRootArgument, wrongRootArgument)
    }
    if (identity === 'executable') electron.executablePath = path.join(fixture.runtimeRoot, 'other', 'electron.exe')
    if (identity === 'creation-window') electron.creationDate = new Date(fixture.expected.startedAt + 30001).toISOString()

    expect(() => d.inspectOwnedRuntimeSnapshot(fixture.snapshot, fixture.expected, { platform: process.platform })).toThrow()
  })

  it('reports a strict main-candidate count of two for genuine duplicate Electron mains', () => {
    const d = getDriver()
    const fixture = makeRuntimeFixture()
    const electron = fixture.snapshot.processes.find((item: any) => item.pid === fixture.pids.electronPid)
    fixture.snapshot.processes.push({ ...electron, pid: fixture.pids.electronPid + 2 })

    expect(() => d.inspectOwnedRuntimeSnapshot(fixture.snapshot, fixture.expected, { platform: process.platform }))
      .toThrow(/strict main candidate count=2/i)
  })

  it('rejects an external CDP port owner even when the owned main candidate is valid', () => {
    const d = getDriver()
    const fixture = makeRuntimeFixture()
    fixture.snapshot.listeners.find((item: any) => item.port === d.CDP_PORT).pid = 49998

    expect(() => d.inspectOwnedRuntimeSnapshot(fixture.snapshot, fixture.expected, { platform: process.platform }))
      .toThrow('outside the registered launcher tree')
  })

  it('rejects an Electron process identity change through the pre-CDP stability check', () => {
    const d = getDriver()
    const fixture = makeRuntimeFixture()
    const proof = d.inspectOwnedRuntimeSnapshot(fixture.snapshot, fixture.expected, { platform: process.platform })
    const changed = structuredClone(fixture.snapshot)
    const electron = changed.processes.find((item: any) => item.pid === fixture.pids.electronPid)
    electron.commandLine += ' --controlled-identity-drift'

    expect(() => d.assertRecordedProcessesStable(changed, proof, { platform: process.platform }))
      .toThrow('R15 registered process PID/CreationDate/path/command-line drift detected')
  })

  itWindows('persists bounded sanitized process-classifier diagnostics when duplicate mains fail before process proof', async () => {
    const d = getDriver()
    const project = makeProject()
    const child = Object.assign(makeFakeChild(41831), { stdout: new PassThrough(), stderr: new PassThrough() })
    const startedAt = Date.now()
    let launched = false
    let contract: any = null
    const createRoots = runner.createBatchImportR8Roots.bind(runner)
    vi.spyOn(runner, 'createBatchImportR8Roots').mockImplementation(() => {
      const roots = createRoots()
      ownedRunnerRoots.push(roots)
      return roots
    })
    const runnerApi = {
      ...runner,
      buildBatchImportR8LaunchContract(roots: any, launchOptions: any) {
        const built = runner.buildBatchImportR8LaunchContract(roots, launchOptions)
        contract = {
          ...built,
          launcherArgs: [path.join(project.projectRoot, 'scripts', 'electron-dev.cjs'), ...built.launcherArgs.slice(1)],
        }
        return contract
      },
    }
    const spawn = vi.fn(() => {
      launched = true
      return child
    })
    const connectCdp = vi.fn(async () => { throw new Error('CDP must not be reached for duplicate main candidates') })
    const terminateTree = vi.fn(() => {
      child.exitCode = 0
      child.stdout.end()
      child.stderr.end()
    })

    const result = await d.runCli([d.RUNTIME_FLAG, d.SESSION_ROOT_FLAG, project.sessionRoot], {
      projectRoot: project.projectRoot, sessionWorkspaceRoot: project.workspaceRoot,
      platform: process.platform, env: {}, runnerApi,
      verifySourceSnapshot: () => ({ source: 'controlled-source' }),
      dependencies: {
        fs, spawn, portFree: async () => true, now: () => startedAt,
        snapshotProcesses: async () => {
          if (!launched || child.exitCode !== null) return { processes: [], listeners: [] }
          const snapshot = makeLaunchRuntimeSnapshot(project.projectRoot, contract, child.pid, startedAt)
          const electron = snapshot.processes.find((item: any) => item.pid === child.pid + 2)
          snapshot.processes.push({ ...electron, pid: child.pid + 5 })
          return snapshot
        },
        getCdpTargets: vi.fn(async () => []), connectCdp, terminateTree, wait: async () => undefined,
      },
    })
    const evidence = JSON.parse(fs.readFileSync(path.join(project.sessionRoot, 'execution-evidence.json'), 'utf8'))

    expect(result).toMatchObject({ ok: false, failure: expect.stringContaining('strict main candidate count=2') })
    expect(result.processClassifierDiagnostics).toMatchObject({
      schema: 'r27-process-classifier-v1',
      strictMainCandidateCount: 2,
      failureReason: 'duplicate-strict-main-candidates',
      failureCandidateKind: 'strict-main',
      failureCandidateCount: 2,
    })
    expect(result.processClassifierDiagnostics.candidates).toEqual(expect.arrayContaining([
      expect.objectContaining({ pid: child.pid + 2, parentPid: child.pid, executableBasename: 'electron.exe', executablePathMatchesExpected: true, projectRootCommandMatches: true, chromiumType: null, switches: { remoteDebuggingPort49266: true, approvedUserDataRoot: true }, creationTimeValid: true, classificationReason: 'strict-main-candidate' }),
      expect.objectContaining({ pid: child.pid + 5, parentPid: child.pid, executableBasename: 'electron.exe', executablePathMatchesExpected: true, projectRootCommandMatches: true, chromiumType: null, switches: { remoteDebuggingPort49266: true, approvedUserDataRoot: true }, creationTimeValid: true, classificationReason: 'strict-main-candidate' }),
    ]))
    expect(result.processClassifierDiagnostics.candidates.length).toBeLessThanOrEqual(8)
    expect(JSON.stringify(result.processClassifierDiagnostics)).not.toContain(project.projectRoot)
    expect(JSON.stringify(result.processClassifierDiagnostics)).not.toContain(evidence.roots.profileRoot)
    for (const candidate of result.processClassifierDiagnostics.candidates) {
      expect(candidate).not.toHaveProperty('commandLine')
      expect(candidate).not.toHaveProperty('executablePath')
    }
    expect(evidence.processProof).toBeNull()
    expect(evidence.processClassifierDiagnostics).toEqual(result.processClassifierDiagnostics)
    const cleanupEvidence = JSON.parse(fs.readFileSync(path.join(project.sessionRoot, 'cleanup-evidence.json'), 'utf8'))
    expect(cleanupEvidence.processClassifierDiagnostics).toEqual(result.processClassifierDiagnostics)
    expect(connectCdp).not.toHaveBeenCalled()
    expect(result.cleanup).toMatchObject({ processesGone: true, portsReleased: true, rootsRemoved: true })
  })

  itWindows('R29 persists sanitized unexpected-helper diagnostics in execution and cleanup evidence before CDP', async () => {
    const d = getDriver()
    const project = makeProject()
    const child = Object.assign(makeFakeChild(41841), { stdout: new PassThrough(), stderr: new PassThrough() })
    const startedAt = Date.now()
    let launched = false
    let contract: any = null
    const privateMarker = 'controlled-r29-private-command-marker'
    const createRoots = runner.createBatchImportR8Roots.bind(runner)
    vi.spyOn(runner, 'createBatchImportR8Roots').mockImplementation(() => {
      const roots = createRoots()
      ownedRunnerRoots.push(roots)
      return roots
    })
    const runnerApi = {
      ...runner,
      buildBatchImportR8LaunchContract(roots: any, launchOptions: any) {
        const built = runner.buildBatchImportR8LaunchContract(roots, launchOptions)
        contract = {
          ...built,
          launcherArgs: [path.join(project.projectRoot, 'scripts', 'electron-dev.cjs'), ...built.launcherArgs.slice(1)],
        }
        return contract
      },
    }
    const spawn = vi.fn(() => {
      launched = true
      return child
    })
    const getCdpTargets = vi.fn(async () => [])
    const connectCdp = vi.fn(async () => { throw new Error('CDP must not be reached for an unexpected owned descendant') })
    const terminateTree = vi.fn(() => {
      child.exitCode = 0
      child.stdout.end()
      child.stderr.end()
    })

    const result = await d.runCli([d.RUNTIME_FLAG, d.SESSION_ROOT_FLAG, project.sessionRoot], {
      projectRoot: project.projectRoot, sessionWorkspaceRoot: project.workspaceRoot,
      platform: process.platform, env: {}, runnerApi,
      verifySourceSnapshot: () => ({ source: 'controlled-source' }),
      dependencies: {
        fs, spawn, portFree: async () => true, now: () => startedAt,
        snapshotProcesses: async () => {
          if (!launched || child.exitCode !== null) return { processes: [], listeners: [] }
          const snapshot = makeLaunchRuntimeSnapshot(project.projectRoot, contract, child.pid, startedAt)
          const vite = snapshot.processes.find((item: any) => item.pid === child.pid + 1)
          const executablePath = path.join(project.projectRoot, 'private-tools', 'unknown-r29.exe')
          snapshot.processes.push({
            pid: child.pid + 5,
            parentPid: vite.pid,
            creationDate: new Date(startedAt + 800).toISOString(),
            executablePath,
            commandLine: '"' + executablePath + '" --secret=' + privateMarker,
            name: 'unknown-r29.exe',
          })
          return snapshot
        },
        getCdpTargets, connectCdp, terminateTree, wait: async () => undefined,
      },
    })
    const evidence = JSON.parse(fs.readFileSync(path.join(project.sessionRoot, 'execution-evidence.json'), 'utf8'))
    const cleanupEvidence = JSON.parse(fs.readFileSync(path.join(project.sessionRoot, 'cleanup-evidence.json'), 'utf8'))
    const diagnostics = result.processClassifierDiagnostics
    const treeDiagnostics = diagnostics.ownedProcessTreeDiagnostics

    expect(result).toMatchObject({ ok: false, failure: 'R15 launcher tree contains an unexpected executable' })
    expect(diagnostics).toMatchObject({
      schema: 'r27-process-classifier-v1',
      failureReason: 'unexpected-process-candidates',
      failureCandidateKind: 'owned-process-tree',
      failureCandidateCount: 1,
    })
    expect(treeDiagnostics).toMatchObject({
      schema: 'r29-owned-process-tree-v1',
      unexpectedCandidateCount: 1,
      failureReason: 'unexpected-process-candidates',
      failureCandidateKind: 'owned-process-tree',
      failureCandidateCount: 1,
      candidates: expect.arrayContaining([
        expect.objectContaining({
          pid: child.pid + 5,
          executableBasename: 'unknown-r29.exe',
          classification: 'rejected-unexpected',
          classificationReason: 'unexpected-executable',
        }),
      ]),
    })
    expect(JSON.stringify(diagnostics)).not.toContain(project.projectRoot)
    expect(JSON.stringify(diagnostics)).not.toContain(privateMarker)
    expect(evidence.processProof).toBeNull()
    expect(evidence.processClassifierDiagnostics).toEqual(diagnostics)
    expect(cleanupEvidence.processClassifierDiagnostics).toEqual(diagnostics)
    expect(getCdpTargets).not.toHaveBeenCalled()
    expect(connectCdp).not.toHaveBeenCalled()
    expect(result.cleanup).toMatchObject({ processesGone: true, portsReleased: true, rootsRemoved: true })
  })

  it.each(['creationDate', 'executablePath', 'commandLine'])('rejects launcher %s drift after ownership was frozen', (field) => {
    const d = getDriver()
    const fixture = makeRuntimeFixture()
    const proof = d.inspectOwnedRuntimeSnapshot(fixture.snapshot, fixture.expected, { platform: process.platform })
    const drifted = structuredClone(fixture.snapshot)
    const launcher = drifted.processes.find((item: any) => item.pid === fixture.pids.launcherPid)
    if (field === 'creationDate') launcher.creationDate = new Date(fixture.expected.startedAt + 900).toISOString()
    if (field === 'executablePath') launcher.executablePath = path.join(fixture.runtimeRoot, 'other-node.exe')
    if (field === 'commandLine') launcher.commandLine += ' --unexpected'
    expect(() => d.assertRecordedProcessesStable(drifted, proof, { platform: process.platform })).toThrow('drift')
  })

  it('executes the current collapsed and expanded global-import buttons through the public action expression exactly once', () => {
    const d = getDriver()
    const contract = runner.BATCH_IMPORT_R8_CONTROL_CONTRACT
    expect(contract.entry.selector).toBe('button[data-nav-action="batch-import"]')
    expect(contract.entry.sourceBranches).toEqual(['collapsed', 'expanded'])

    for (const branch of contract.entry.sourceBranches) {
      const page = createOwnedWindow()
      try {
        Object.defineProperty(page, 'innerWidth', { configurable: true, value: 1100 })
        Object.defineProperty(page, 'innerHeight', { configurable: true, value: 900 })
        const document = page.document
        const branchContainer = document.createElement('div')
        branchContainer.setAttribute('data-fixture-branch', branch)
        const button = document.createElement('button')
        button.type = 'button'
        button.setAttribute('data-nav-action', 'batch-import')
        button.setAttribute('aria-label', branch === 'collapsed' ? 'Open batch import' : 'Batch import')
        branchContainer.append(button)
        document.body.append(branchContainer)

        const setRect = (element: HappyHTMLElement, left: number, top: number, width: number, height: number) => {
          Object.defineProperty(element, 'getBoundingClientRect', {
            configurable: true,
            value: () => ({
              x: left, y: top, left, top, right: left + width, bottom: top + height, width, height,
            } as DOMRect),
          })
        }
        for (const element of [document.documentElement, document.body, branchContainer, button]) {
          element.style.display = 'block'
          element.style.visibility = 'visible'
          element.style.opacity = '1'
        }
        button.style.display = 'inline-flex'
        setRect(document.documentElement, 0, 0, 1100, 900)
        setRect(document.body, 0, 0, 1100, 900)
        setRect(branchContainer, 0, 0, 260, 740)
        setRect(button, 8, 24, branch === 'collapsed' ? 48 : 184, 40)

        let clicks = 0
        button.addEventListener('click', () => { clicks += 1 })
        const candidates = Array.from(document.querySelectorAll(contract.entry.selector))
        expect(candidates).toEqual([button])
        expect(button.className).toBe('')
        expect(button.children).toHaveLength(0)
        expect(button.textContent).toBe('')

        const result = runInNewContext(d.makeActionExpression('global-import-entry', contract), {
          document,
          window: page,
          getComputedStyle: page.getComputedStyle.bind(page),
        })
        expect(result).toBe(true)
        expect(clicks).toBe(1)
      } finally {
        closeOwnedWindow(page)
      }
    }
  })

  it('rejects unsafe global-import DOM candidates before any click', () => {
    const d = getDriver()
    const contract = runner.BATCH_IMPORT_R8_CONTROL_CONTRACT
    const invalidCases: Array<{ name: string; options: NonNullable<Parameters<typeof makeGlobalEntryDom>[0]> }> = [
      { name: 'zero candidates', options: { candidateCount: 0 } },
      { name: 'duplicate including a hidden candidate', options: { candidateCount: 2, secondHidden: true } },
      { name: 'non-button candidate', options: { tagName: 'div', selector: '[data-nav-action="batch-import"]' } },
      { name: 'wrong action value', options: { action: 'navigate', selector: 'button' } },
      { name: 'native disabled button', options: { disabled: true } },
      { name: 'aria-disabled button', options: { ariaDisabled: true } },
      { name: 'hidden button', options: { hidden: true } },
      { name: 'display none button', options: { display: 'none' } },
      { name: 'hidden visibility button', options: { visibility: 'hidden' } },
      { name: 'collapsed visibility button', options: { visibility: 'collapse' } },
      { name: 'transparent button', options: { opacity: '0' } },
      { name: 'hidden ancestor', options: { parent: { hidden: true } } },
      { name: 'aria-hidden ancestor', options: { parent: { ariaHidden: true } } },
      { name: 'aria-disabled ancestor', options: { parent: { ariaDisabled: true } } },
      { name: 'native disabled fieldset ancestor', options: { parent: { tagName: 'fieldset', nativeDisabled: true } } },
      { name: 'display none ancestor', options: { parent: { display: 'none' } } },
      { name: 'hidden visibility ancestor', options: { parent: { visibility: 'hidden' } } },
      { name: 'collapsed visibility ancestor', options: { parent: { visibility: 'collapse' } } },
      { name: 'transparent ancestor', options: { parent: { opacity: '0' } } },
      { name: 'zero geometry ancestor', options: { parent: { rect: { left: 0, top: 0, width: 0, height: 900 } } } },
      { name: 'button outside viewport', options: { rect: { left: 1101, top: 24, width: 80, height: 40 } } },
      { name: 'zero geometry', options: { rect: { left: 8, top: 24, width: 0, height: 40 } } },
    ]

    for (const testCase of invalidCases) {
      const fixture = makeGlobalEntryDom(testCase.options)
      try {
        const testContract = testCase.options.selector
          ? { ...contract, entry: { ...contract.entry, selector: testCase.options.selector } }
          : contract
        const selectorCandidates = Array.from(fixture.document.querySelectorAll(testContract.entry.selector))
        expect(selectorCandidates, testCase.name).toHaveLength(testCase.options.candidateCount ?? 1)
        expect(() => runInNewContext(d.makeActionExpression('global-import-entry', testContract), {
          document: fixture.document,
          window: fixture.page,
          getComputedStyle: fixture.page.getComputedStyle.bind(fixture.page),
        }), testCase.name).toThrow()
        expect(fixture.clicks, testCase.name).toBe(0)
      } finally {
        closeOwnedWindow(fixture.page)
      }
    }
  })

  it('refuses a CDP page unless the unique current-source page and local websocket remain the proved target', async () => {
    const d = getDriver()
    const fake = makeFakeCdp()
    const projectRoot = makeProject().projectRoot
    const fixtureRoots = makeOwnedRoots()
    const manifest = d.proveFixtureFiles(fixtureRoots, { runnerApi: runner, fsImpl: fs, platform: process.platform })
    const dom = d.createBrowserDomAdapter({ runnerApi: runner, cdp: fake.cdp, fixtureDir: fixtureRoots.fixtureDir, fixtureManifest: manifest, wait: async () => undefined })
    const secondPage = { ...fake.target, id: 'r15-page-2', webSocketDebuggerUrl: 'ws://127.0.0.1:49266/devtools/page/r15-page-2' }
    await expect(dom.assertCurrentPage(fake.target, async () => [fake.target, secondPage])).rejects.toThrow('exactly one matching')
    expect(() => d.validateCdpTarget({ ...fake.target, webSocketDebuggerUrl: 'ws://192.0.2.4:49266/devtools/page/r15-page-1' }, process.platform)).toThrow('not local')
    expect(projectRoot).toBeTruthy()
    fake.cdp.close()
  })

  it('reuses the exact R8 ordered sequence and proves three selected candidates, metadata, one final confirm and 3/0/0/0', async () => {
    const d = getDriver()
    const sourceSnapshot = makeSentinelSourceSnapshot(d.verifySourceSnapshot())
    const scenario = makeSequenceState({ sourceSnapshot })
    const dom = d.createBrowserDomAdapter({ runnerApi: runner, cdp: scenario.cdp, fixtureDir: scenario.roots.fixtureDir,
      fixtureManifest: scenario.fixtureManifest, wait: async () => undefined, platform: process.platform })
    const steps = d.createBatchImportR8Steps({ runnerApi: runner, dom, target: scenario.target,
      getTargets: async () => [scenario.target], cdp: scenario.cdp, state: scenario.state.uiState })
    expect(steps.map((step: any) => step.id)).toEqual(runner.BATCH_IMPORT_R8_CONTROL_CONTRACT.orderedSteps)
    expect(steps.filter((step: any) => step.finalConfirmation)).toHaveLength(1)

    const result = await d.runImportSequence(scenario.state, { dependencies: scenario.dependencies, runnerApi: runner })
    expect(result).toMatchObject({ ok: true, failure: null, finalConfirmationCount: 1, screenshotAttemptCount: 0, evidenceWrittenBeforeCleanup: true, cleanupCompleted: true })
    expect(scenario.state.uiState.candidates).toMatchObject({ count: 3, selected: 3 })
    expect(scenario.state.uiState.metadata).toMatchObject({ count: 3, commonTags: [] })
    expect(scenario.state.uiState.confirmation).toEqual({ selected: 3, importable: 3, duplicate: 0, skipped: 0, conflict: 0 })
    expect(scenario.state.uiState.summary).toEqual({ succeeded: 3, duplicate: 0, skipped: 0, failed: 0 })
    expect(scenario.state.uiState.finalConfirmationAttempts).toBe(1)
    expect(scenario.fakeState.actions).toEqual(['global-import-entry', 'target-category', 'candidate-next', 'metadata-next', 'final-confirm'])
    expect(fs.existsSync(path.join(scenario.session.sessionRoot, 'execution-evidence.json'))).toBe(true)
    expect(fs.existsSync(path.join(scenario.session.sessionRoot, 'cleanup-evidence.json'))).toBe(true)
    const executionEvidence = JSON.parse(fs.readFileSync(path.join(scenario.session.sessionRoot, 'execution-evidence.json'), 'utf8'))
    const cleanupEvidence = JSON.parse(fs.readFileSync(path.join(scenario.session.sessionRoot, 'cleanup-evidence.json'), 'utf8'))
    expect(executionEvidence.sourceSnapshot).toEqual(expectedSourceEvidenceProjection(sourceSnapshot))
    expect(cleanupEvidence.sourceSnapshot).toEqual(expectedSourceEvidenceProjection(sourceSnapshot))
    expect(JSON.stringify({ executionEvidence, cleanupEvidence })).not.toContain('PRIVATE_TOP_LEVEL_SOURCE_SENTINEL')
    expect(JSON.stringify({ executionEvidence, cleanupEvidence })).not.toContain('PRIVATE_NESTED_SOURCE_EVIDENCE_SENTINEL')
    expect(JSON.stringify({ executionEvidence, cleanupEvidence })).not.toContain('PRIVATE_RUNNER_SOURCE_SENTINEL')
    expect(fs.existsSync(scenario.roots.tempRoot)).toBe(false)
    expect(scenario.events.indexOf('write:execution-evidence.json')).toBeLessThan(scenario.events.indexOf('terminate-tree:' + scenario.child.pid))
    expect(scenario.state.cleanup).toMatchObject({ processesGone: true, portsReleased: true, rootsRemoved: true })
  })

  it('rechecks the owned TXT fixture identities immediately before the irreversible confirmation', async () => {
    const d = getDriver()
    const scenario = makeSequenceState()
    fs.writeFileSync(scenario.fixtureManifest[0].path, 'changed controlled fixture content\n')

    const result = await d.runImportSequence(scenario.state, { dependencies: scenario.dependencies, runnerApi: runner })
    expect(result.ok).toBe(false)
    expect(result.failure).toContain('fixture identity/content changed')
    expect(scenario.fakeState.actions).toEqual(['global-import-entry', 'target-category', 'candidate-next', 'metadata-next'])
    expect(scenario.state.uiState.finalConfirmationAttempts).toBe(0)
    expect(scenario.state.cleanup).toMatchObject({ processesGone: true, portsReleased: true, rootsRemoved: false })
    expect(fs.existsSync(path.join(scenario.session.sessionRoot, 'execution-evidence.json'))).toBe(true)
    expect(fs.existsSync(path.join(scenario.session.sessionRoot, 'cleanup-evidence.json'))).toBe(true)
  })

  it('stops after the first failed step, persists one screenshot and evidence before cleanup, and keeps the failure primary', async () => {
    const d = getDriver()
    const scenario = makeSequenceState({ badMetadata: true })
    const result = await d.runImportSequence(scenario.state, { dependencies: scenario.dependencies, runnerApi: runner })
    expect(result.ok).toBe(false)
    expect(result.failure).toContain('metadata page')
    expect(result.finalConfirmationCount).toBe(0)
    expect(result.screenshotAttemptCount).toBe(1)
    expect(result.evidenceWrittenBeforeCleanup).toBe(true)
    expect(result.cleanupCompleted).toBe(true)
    expect(scenario.fakeState.actions).toEqual(['global-import-entry', 'target-category', 'candidate-next'])
    expect(scenario.state.uiState.finalConfirmationAttempts).toBe(0)
    const screenshotIndex = scenario.events.indexOf('write:failure.png')
    const evidenceIndex = scenario.events.indexOf('write:execution-evidence.json')
    const cleanupIndex = scenario.events.indexOf('terminate-tree:' + scenario.child.pid)
    expect(screenshotIndex).toBeGreaterThan(-1)
    expect(evidenceIndex).toBeGreaterThan(screenshotIndex)
    expect(cleanupIndex).toBeGreaterThan(evidenceIndex)
    expect(fs.existsSync(path.join(scenario.session.sessionRoot, 'failure.png'))).toBe(true)
    expect(fs.existsSync(path.join(scenario.session.sessionRoot, 'execution-evidence.json'))).toBe(true)
    expect(fs.existsSync(path.join(scenario.session.sessionRoot, 'cleanup-evidence.json'))).toBe(true)
    expect(fs.existsSync(scenario.roots.tempRoot)).toBe(false)
    expect(scenario.state.cleanup).toMatchObject({ processesGone: true, portsReleased: true, rootsRemoved: true })
  })

  it('keeps the first workflow failure when cleanup also fails', async () => {
    const d = getDriver()
    const scenario = makeSequenceState({ badMetadata: true, cleanupThrows: true })
    const result = await d.runImportSequence(scenario.state, { dependencies: scenario.dependencies, runnerApi: runner })
    expect(result.ok).toBe(false)
    expect(result.failure).toContain('metadata page')
    expect(result.cleanupError).toContain('controlled cleanup failure')
    expect(result.failure).not.toContain('controlled cleanup failure')
    expect(result.evidenceWrittenBeforeCleanup).toBe(true)
    expect(fs.existsSync(path.join(scenario.session.sessionRoot, 'execution-evidence.json'))).toBe(true)
    const evidence = JSON.parse(fs.readFileSync(path.join(scenario.session.sessionRoot, 'execution-evidence.json'), 'utf8'))
    expect(evidence.runtime).toContain('NOT VERIFIED')
  })

  it('keeps the preload flag-off path inert and denies missing owned fixture directories', async () => {
    const roots = makeOwnedRoots()
    const originalShowOpenDialog = vi.fn(async () => ({ canceled: true, filePaths: [] }))
    const dialog: any = { showOpenDialog: originalShowOpenDialog }
    const disabled = fixturePreload.installDialogFixtureHarness({
      processType: 'browser',
      env: { GRM_BATCH_IMPORT_CDP_HARNESS_R8: '0' },
      dialog,
    })

    expect(disabled).toMatchObject({ active: false, configured: false, mode: 'disabled' })
    expect(dialog.showOpenDialog).toBe(originalShowOpenDialog)
    expect(fixturePreload.getLifecycleState()).toMatchObject({ status: 'disabled' })

    const invalidEnvironment = {
      GRM_BATCH_IMPORT_CDP_HARNESS_R8: '1',
      GRM_BATCH_IMPORT_FIXTURE_DIR: path.join(roots.dataRoot, 'missing-fixture'),
      GRM_TEMP_DATA_ROOT: roots.dataRoot,
    }
    const activation = fixturePreload.resolveFixtureDirectory({ processType: 'browser', env: invalidEnvironment })
    expect(activation.mode).toBe('deny')
    const active = fixturePreload.installDialogFixtureHarness({ processType: 'browser', env: invalidEnvironment, dialog })
    expect(active).toMatchObject({ active: true, configured: false, mode: 'deny' })
    await expect(dialog.showOpenDialog({}, { title: '选择导入文件夹', properties: ['openDirectory'] }))
      .rejects.toThrow('R8 dialog denied:')
    expect(originalShowOpenDialog).not.toHaveBeenCalled()
  })

  itWindows('loads the frozen Windows preload once in a real Node child using the driver launch environment', async () => {
    const d = getDriver()
    const project = makeProject()
    const expectedPreload = runner.BATCH_IMPORT_R8_PRELOAD
    let probe: ReturnType<typeof childProcess.spawnSync> | null = null
    let launchEnvironment: Record<string, string> | null = null
    const spawn = vi.fn((_executable: string, _args: string[], spawnOptions: any) => {
      launchEnvironment = spawnOptions.env
      const probeScript = [
        'const path = require("node:path")',
        'const expected = ' + JSON.stringify(expectedPreload),
        'const loadedCount = Object.keys(require.cache).filter((file) => path.resolve(file) === path.resolve(expected)).length',
        'process.stdout.write(JSON.stringify({ loadedCount }))',
      ].join('; ')
      const probeEnv = {
        ...spawnOptions.env,
        PATH: process.env.PATH || '',
        SystemRoot: process.env.SystemRoot || process.env.WINDIR || '',
        WINDIR: process.env.WINDIR || process.env.SystemRoot || '',
        TEMP: process.env.TEMP || os.tmpdir(),
        TMP: process.env.TMP || os.tmpdir(),
      }
      probe = childProcess.spawnSync(process.execPath, ['-e', probeScript], {
        cwd: project.projectRoot, env: probeEnv, encoding: 'utf8', timeout: 10000, windowsHide: true,
      })
      const child = Object.assign(makeFakeChild(41991), {
        exitCode: probe.status === null ? 1 : probe.status,
        signalCode: probe.signal,
        stdout: new PassThrough(),
        stderr: new PassThrough(),
      })
      queueMicrotask(() => {
        child.stdout.end(probe ? probe.stdout.toString() : '')
        child.stderr.end(probe ? probe.stderr.toString() : '')
      })
      return child
    })
    const createRoots = runner.createBatchImportR8Roots.bind(runner)
    vi.spyOn(runner, 'createBatchImportR8Roots').mockImplementation(() => {
      const roots = createRoots()
      ownedRunnerRoots.push(roots)
      return roots
    })
    const runnerApi = {
      ...runner,
      buildBatchImportR8LaunchContract(roots: any, options: any) {
        const contract = runner.buildBatchImportR8LaunchContract(roots, options)
        return {
          ...contract,
          launcherArgs: [path.join(project.projectRoot, 'scripts', 'electron-dev.cjs'), ...contract.launcherArgs.slice(1)],
        }
      },
    }
    const result = await d.runCli([d.RUNTIME_FLAG, d.SESSION_ROOT_FLAG, project.sessionRoot], {
      projectRoot: project.projectRoot, sessionWorkspaceRoot: project.workspaceRoot,
      platform: process.platform, env: {}, runnerApi,
      verifySourceSnapshot: () => ({ source: 'controlled-source' }),
      dependencies: {
        fs, spawn, portFree: async () => true,
        snapshotProcesses: async () => ({ processes: [], listeners: [] }),
        terminateTree: vi.fn(),
      },
    })

    expect(probe).not.toBeNull()
    expect({
      status: probe && probe.status,
      missingPreload: Boolean(probe && /MODULE_NOT_FOUND/.test(probe.stderr.toString())),
    }).toEqual({ status: 0, missingPreload: false })
    expect(JSON.parse(probe ? probe.stdout.toString() : '{}')).toEqual({ loadedCount: 1 })
    expect(launchEnvironment && launchEnvironment.NODE_OPTIONS).toBe('--require=' + expectedPreload.replace(/\\/g, '/'))
    expect(result).toMatchObject({
      ok: false,
      failure: 'R15 launcher exited before its Vite/Electron runtime was proved',
    })
  })

  it('encodes an absolute path containing spaces and executes its preload exactly once in Node', () => {
    const d = getDriver()
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-r23 preload-'))
    temporaryParents.push(parent)
    const preloadPath = path.join(parent, 'counter preload.cjs')
    fs.writeFileSync(preloadPath, 'globalThis.__grmR23PreloadRuns = (globalThis.__grmR23PreloadRuns || 0) + 1\n', { flag: 'wx' })
    const nodeOptions = d.createNodeRequireOption(preloadPath)
    const probe = childProcess.spawnSync(process.execPath, ['-e', 'process.stdout.write(String(globalThis.__grmR23PreloadRuns || 0))'], {
      cwd: parent, env: makePlainNodeProbeEnv(nodeOptions), encoding: 'utf8', timeout: 10000, windowsHide: true,
    })

    expect(nodeOptions).toBe('--require="' + preloadPath.replace(/\\/g, '/') + '"')
    expect(probe.status).toBe(0)
    expect(probe.error).toBeUndefined()
    expect(probe.stdout.toString()).toBe('1')
    expect(probe.stderr.toString()).toBe('')
  })

  it('fails closed in a real Node child when the absolute preload target does not exist', () => {
    const d = getDriver()
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-r23 missing-preload-'))
    temporaryParents.push(parent)
    const missingPreload = path.join(parent, 'missing preload.cjs')
    expect(fs.existsSync(missingPreload)).toBe(false)
    const nodeOptions = d.createNodeRequireOption(missingPreload)
    const probe = childProcess.spawnSync(process.execPath, ['-e', 'process.stdout.write("entered")'], {
      cwd: parent, env: makePlainNodeProbeEnv(nodeOptions), encoding: 'utf8', timeout: 10000, windowsHide: true,
    })

    expect(probe.status).not.toBe(0)
    expect(probe.stderr.toString()).toContain('MODULE_NOT_FOUND')
    expect(probe.stderr.toString()).toContain(path.basename(missingPreload))
    expect(probe.stdout.toString()).toBe('')
  })
})


describe('R15 portable actual output helpers (synthetic streams, no native process proof)', () => {
  it.each(['missing', 'ambiguous', 'oversized'])('refuses a %s helper seam before evaluating source', (variant) => {
    const filename = requireFromSpec.resolve('../../scripts/round23-batch-import-cdp-runtime-driver.cjs')
    const readFile = fs.readFileSync.bind(fs)
    const source = readFile(filename, 'utf8')
    const anchor = 'function createLauncherOutputCapture(child) {'
    const changed = variant === 'missing' ? source.replace(anchor, 'function unavailableCapture(child) {')
      : variant === 'ambiguous' ? appendSourceComment(source, anchor)
        : source + ' '.repeat(256 * 1024)
    vi.spyOn(fs, 'readFileSync').mockImplementation(((input: any, options: any) => input === filename
      ? 'throw new Error("must never evaluate rejected source");\n' + changed
      : readFile(input, options)) as any)
    expect(() => getPortableOutputHelpers()).toThrow(variant === 'oversized'
      ? 'Unbounded driver helper source' : 'Driver helper seam is absent or ambiguous')
  })

  it.each(['exit-code', 'signal', 'bounded-tails', 'utf8', 'redaction', 'clipped-redaction', 'missing-streams'])(
    'preserves %s diagnostics without invoking the Windows entrypoint', (variant) => {
      const helpers = getPortableOutputHelpers()
      const child = Object.assign(makeFakeChild(41811), {
        stdout: variant === 'missing-streams' ? null : new PassThrough(),
        stderr: variant === 'missing-streams' ? null : new PassThrough(),
      })
      const secret = 'controlled-r20-github-token-7d04'
      const state = {
        session: { sessionRoot: path.resolve(os.tmpdir(), 'controlled-session-root') },
        roots: { dataRoot: path.resolve(os.tmpdir(), 'controlled-data-root'), profileRoot: path.resolve(os.tmpdir(), 'controlled-profile-root') },
        launchEnvironment: { GITHUB_TOKEN: secret },
      }
      const capture = helpers.createLauncherOutputCapture(child)
      try {
        expect(capture.exitStatus()).toEqual({ exited: false, exitCode: null, signal: null })
        let stdout = 'controlled launcher stdout\n'
        let stderr = 'controlled launcher stderr\n'
        if (variant === 'signal') { stdout = ''; stderr = 'controlled signal exit\n' }
        if (variant === 'bounded-tails') { stdout = 'o'.repeat(8192 + 17); stderr = 'e'.repeat(8192 + 29) }
        if (variant === 'utf8') { stdout = '🙂'.repeat(2048) + 'xx'; stderr = '' }
        if (variant === 'redaction') {
          stdout = [state.session.sessionRoot, state.roots.dataRoot, state.roots.profileRoot, secret].join('\n')
          stderr = 'authorization=' + secret
        }
        if (variant === 'clipped-redaction') { stdout = secret + 'x'.repeat(8192 - 5); stderr = state.session.sessionRoot + 'y'.repeat(8192 - 7) }
        child.stdout?.write(stdout)
        child.stderr?.write(stderr)
        child.emit('exit', variant === 'signal' ? null : 37, variant === 'signal' ? 'SIGTERM' : null)
        const diagnostics = capture.snapshot(helpers.buildLauncherOutputRedactions(state))
        expect(capture.exitStatus().exited).toBe(true)
        expect(diagnostics).toMatchObject({ exitCode: variant === 'signal' ? null : 37, signal: variant === 'signal' ? 'SIGTERM' : null, maxTailBytes: 8192 })
        for (const stream of [diagnostics.stdout, diagnostics.stderr]) expect(Buffer.byteLength(stream.tail, 'utf8')).toBeLessThanOrEqual(8192)
        if (variant === 'exit-code' || variant === 'signal') {
          expect(diagnostics.stdout).toMatchObject({ available: true, tail: stdout, truncated: false })
          expect(diagnostics.stderr).toMatchObject({ available: true, tail: stderr, truncated: false })
        }
        if (variant === 'bounded-tails') {
          expect(diagnostics.stdout).toMatchObject({ available: true, tail: 'o'.repeat(8192), bytesRead: Buffer.byteLength(stdout), truncated: true })
          expect(diagnostics.stderr).toMatchObject({ available: true, tail: 'e'.repeat(8192), bytesRead: Buffer.byteLength(stderr), truncated: true })
        }
        if (variant === 'utf8') expect(diagnostics.stdout).toMatchObject({ bytesRead: Buffer.byteLength(stdout), truncated: true })
        if (variant === 'redaction') {
          for (const marker of ['[SESSION_ROOT]', '[DATA_ROOT]', '[PROFILE_ROOT]', '[REDACTED_ENV]']) expect(diagnostics.stdout.tail).toContain(marker)
          expect(diagnostics.stderr.tail).toContain('[REDACTED_ENV]')
          for (const value of [state.session.sessionRoot, state.roots.dataRoot, state.roots.profileRoot, secret]) expect(JSON.stringify(diagnostics)).not.toContain(value)
        }
        if (variant === 'clipped-redaction') {
          for (const stream of [diagnostics.stdout, diagnostics.stderr]) {
            expect(stream.truncated).toBe(true)
            expect(stream.tail.startsWith('*')).toBe(true)
          }
          expect(JSON.stringify(diagnostics)).not.toContain(secret)
          expect(JSON.stringify(diagnostics)).not.toContain(state.session.sessionRoot)
        }
        if (variant === 'missing-streams') {
          for (const stream of [diagnostics.stdout, diagnostics.stderr]) expect(stream).toMatchObject({ available: false, tail: '', bytesRead: 0, truncated: false })
        }
        // Test the actual evidence projection, without claiming an integrated write/spawn happened.
        const evidence = helpers.makeEvidenceBase({ status: 'SYNTHETIC_HELPER_ONLY', launcherExitDiagnostics: diagnostics })
        expect(JSON.parse(JSON.stringify(evidence)).launcherExitDiagnostics).toEqual(diagnostics)
      } finally {
        capture.dispose()
        expect(child.listenerCount('exit')).toBe(0)
        for (const stream of [child.stdout, child.stderr]) {
          if (stream) { expect(stream.listenerCount('data')).toBe(0); expect(stream.listenerCount('error')).toBe(0); stream.destroy() }
        }
      }
    },
  )

  it('projects private source fields out of actual evidence construction without native entry', async () => {
    const helpers = getPortableOutputHelpers()
    const snapshot = makeSentinelSourceSnapshot(getDriver().verifySourceSnapshot())
    const projection = expectedSourceEvidenceProjection(snapshot)
    const compileOnly = await getDriver().runCli(['--compile-only'], { verifySourceSnapshot: () => snapshot })
    expect(compileOnly.sourceSnapshot).toEqual(projection)
    expect(helpers.projectSourceEvidence(snapshot)).toEqual(projection)
    const evidence = helpers.makeEvidenceBase({ status: 'SYNTHETIC_HELPER_ONLY', sourceSnapshot: snapshot })
    expect(evidence.sourceSnapshot).toEqual(projection)
    const persisted = JSON.stringify({ compileOnly, evidence })
    for (const sentinel of ['PRIVATE_RUNNER_SOURCE_SENTINEL', 'PRIVATE_FILE_SOURCE_SENTINEL', 'PRIVATE_TOP_LEVEL_SOURCE_SENTINEL', 'PRIVATE_NESTED_SOURCE_EVIDENCE_SENTINEL', JSON.stringify(snapshot.privatePath), '"privatePath"']) expect(persisted).not.toContain(sentinel)
  })

  it.skipIf(process.platform === 'win32')('refuses native runtime entry before spawn or evidence mutation on non-Windows', async () => {
    const d = getDriver()
    const project = makeProject()
    const spawn = vi.fn()
    const createRoots = vi.spyOn(runner, 'createBatchImportR8Roots')
    const mkdir = vi.spyOn(fs, 'mkdirSync')
    const write = vi.spyOn(fs, 'writeFileSync')
    const result = await d.runCli([d.RUNTIME_FLAG, d.SESSION_ROOT_FLAG, project.sessionRoot], {
      projectRoot: project.projectRoot, sessionWorkspaceRoot: project.workspaceRoot,
      platform: process.platform, env: {}, verifySourceSnapshot: () => ({ source: 'controlled-source' }),
      dependencies: { fs, spawn, portFree: async () => true, snapshotProcesses: async () => ({ processes: [], listeners: [] }) },
    })
    expect(result).toMatchObject({ ok: false, failure: 'R15 process ownership adapter is Windows-only' })
    expect(spawn).not.toHaveBeenCalled()
    expect(createRoots).not.toHaveBeenCalled()
    expect(mkdir).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    expect(fs.existsSync(project.sessionRoot)).toBe(false)
    expect(fs.readdirSync(project.workspaceRoot)).toEqual([])
  })
})
