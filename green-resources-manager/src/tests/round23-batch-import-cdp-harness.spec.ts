import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'

const require = createRequire(import.meta.url)

interface OwnedRoots {
  tempRoot: string
  acceptDir: string
  dataRoot: string
  profileRoot: string
  fixtureDir: string
  runId: string
  ownerMarkerValue: string
  cleanup: () => boolean
}

interface DialogAdapter {
  showOpenDialog: (...args: unknown[]) => Promise<unknown>
  showSaveDialog: (...args: unknown[]) => Promise<unknown>
}

interface PreloadApi {
  FLAG_ENV: string
  FIXTURE_ENV: string
  resolveFixtureDirectory: (options: { processType: string; env: Record<string, string | undefined>; fsImpl?: unknown; tempDirectory?: string }) => { mode: string; fixturePath?: string; reason?: string }
  installDialogFixtureHarness: (options: { processType: string; env: Record<string, string | undefined>; dialog: DialogAdapter; fsImpl?: unknown; tempDirectory?: string }) => { active: boolean; configured: boolean; mode: string; getAttemptCount: () => number }
}

interface SequenceStep {
  id: string
  check: () => boolean | { ok: boolean }
  action: () => unknown
  finalConfirmation?: boolean
}

interface SourceEvidence {
  contract: string
  version: number
  protectedSourceContracts: Array<{ file: string; contractId: string; version: number; checks: readonly string[] }>
  navigation: { file: string; selector: string; sourceCandidateSites: number; branches: Array<{ name: string; line: number; event: string }>; guardedGlobalProjection: boolean }
  sidebar: { file: string; child: string; event: string }
  app: { file: string; sidebarEvent: string; hostRef: string; hostCount: number; providerBindings: Record<string, string>; workspaceStartSharesHost: boolean; appCoordinatorUsesSharedComposable: boolean }
  host: { file: string; componentCount: number; coordinatorCalls: number; exposedMethod: string; globalOpen: string; targetSelection: string; sharedConfirm: string; nameProjection: string; focusRefHandoff: string }
  coordinator: { file: string; provider: string; publicAliases: Record<string, string>; confirmExecution: string; confirmCleanup: string }
  entry: {
    html: { file: string; mount: string; module: string; executableScriptCount: number }
    main: { file: string; flow: string; initCallCount: number }
    vite: { file: string; vuePlugin: string; profile: 'product' | 'owned'; cacheDirExpression: string | null; base: string; publicDir: string; inputs: Record<string, string>; server: Record<string, unknown> }
  }
}

interface RunnerApi {
  BATCH_IMPORT_R8_FLAG_ENV: string
  BATCH_IMPORT_R8_FIXTURE_ENV: string
  BATCH_IMPORT_R8_PRELOAD: string
  BATCH_IMPORT_R8_SOURCE_CONTRACTS: ReadonlyArray<{ file: string; contractId: string; version: number; checks: readonly string[] }>
  BATCH_IMPORT_R8_UI_SOURCE_FILES: ReadonlyArray<string>
  BATCH_IMPORT_R8_COORDINATOR_SOURCE_FILE: string
  BATCH_IMPORT_R8_ENTRY_SOURCE_FILES: ReadonlyArray<string>
  BATCH_IMPORT_R8_CONTROL_CONTRACT: {
    id: string
    entry: { selector: string; exactCandidateCount: number; exactVisibleEnabledCount: number; sourceBranches: string[] }
    selectors: Record<string, string>
    states: Record<string, string>
    orderedSteps: string[]
    finalConfirmationLimit: number
  }
  BATCH_IMPORT_R8_VIEWPORT: { width: number; height: number; deviceScaleFactor: number; mobile: boolean }
  createBatchImportR8Roots: (tempParent?: string) => OwnedRoots
  verifyBatchImportR8Anchors: (options?: { fsImpl?: unknown; root?: string; runnerPath?: string; coordinatorSourceFile?: string; entrySourceFiles?: string[]; runnerMarkers?: string[]; sourceAnchors?: unknown; sourceContracts?: unknown; sourceContractFiles?: unknown; protectedSourceContracts?: unknown; appAnchorProfiles?: unknown; uiSourceFiles?: unknown; sourceEvidence?: unknown }) => {
    sourceEvidence: SourceEvidence
    runner: { file: string; contractVersion: number; markers: string[] }
  }
  buildBatchImportR8LaunchContract: (roots: OwnedRoots, options: { port: number; env?: Record<string, string | undefined> }) => {
    launcherPath: string
    launcherArgs: string[]
    env: Record<string, string | undefined>
    roots: Record<string, string>
    expectedAppUrl: string
    gpuMode: string
    smoke: boolean
    viewport: { width: number; height: number; deviceScaleFactor: number; mobile: boolean }
    mode: string
    runtimeStarted: boolean
    sourceEvidence: SourceEvidence
    runnerEvidence: { file: string; contractVersion: number; markers: string[] }
  }
  selectUniqueBatchImportR8PageTarget: (targets: unknown[], expectedAppUrl: string) => { id: string; type: string; url: string; webSocketDebuggerUrl: string }
  buildBatchImportR8SelectorProbe: (selector: string) => string
  assertBatchImportR8SelectorState: (cdp: { evaluate: (expression: string) => Promise<unknown> }, selector: string, expected?: Record<string, unknown>) => Promise<unknown>
  assertBatchImportR8UniqueEntry: (cdp: { evaluate: (expression: string) => Promise<unknown> }) => Promise<unknown>
  assertBatchImportR8TargetOption: (cdp: { evaluate: (expression: string) => Promise<unknown> }, exactText: string) => Promise<unknown>
  setAndReadBatchImportR8Viewport: (cdp: { send: (method: string, params: unknown) => Promise<unknown>; evaluate: (expression: string) => Promise<unknown> }) => Promise<{ width: number; height: number; deviceScaleFactor: number }>
  runBatchImportR8Sequence: (options: {
    steps: SequenceStep[]
    captureFailureScreenshot: () => unknown
    writeEvidence: (record: Record<string, unknown>) => unknown
    cleanupOwnedProcesses: () => unknown
  }) => Promise<{ ok: boolean; failure: string | null; finalConfirmationCount: number; screenshotAttemptCount: number; evidenceWrittenBeforeCleanup: boolean; cleanupCompleted: boolean; screenshotResult?: unknown }>
  registerBatchImportR8OwnedChild: (child: { pid: number; exitCode: number | null; signalCode: string | null; killed?: boolean }) => { pid: number }
  cleanupBatchImportR8OwnedChild: (handle: { pid: number }, terminateTree?: (pid: number) => void) => { pid: number; terminationRequested: boolean; alreadyHandled?: boolean; alreadyExited?: boolean }
}

const runner = require('../../scripts/round23-electron-accept.cjs') as RunnerApi
const preload = require('../../scripts/round23-batch-import-dialog-fixture-preload.cjs') as PreloadApi
const rootsToClean: OwnedRoots[] = []
const tempPathsToClean: string[] = []

interface VirtualSourceFixtureOptions {
  sourceTexts?: Record<string, string>
  protectedSourceTexts?: Record<string, string>
  runnerText?: string
  missingFiles?: string[]
  reparseFiles?: string[]
  redirects?: Record<string, string>
}

function makeVirtualSourceFixture(options: VirtualSourceFixtureOptions = {}) {
  const root = resolve(tmpdir(), 'grm-batch-import-r8-virtual-source-root')
  const runnerPath = resolve(root, 'scripts/round23-electron-accept.cjs')
  const appPath = resolve(root, 'src/App.vue')
  const files = new Map<string, Buffer | string>()
  const directories = new Set<string>()
  const reads: string[] = []
  const key = (value: string) => {
    const absolute = resolve(value)
    return process.platform === 'win32' ? absolute.toLowerCase() : absolute
  }
  const addDirectoryChain = (directory: string) => {
    let current = resolve(directory)
    while (current !== resolve(tmpdir()) && current !== resolve(root)) {
      directories.add(key(current))
      const parent = resolve(current, '..')
      if (parent === current) break
      current = parent
    }
    directories.add(key(root))
  }
  const relativeFiles = [
    ...runner.BATCH_IMPORT_R8_SOURCE_CONTRACTS.map(({ file }) => file),
    ...runner.BATCH_IMPORT_R8_UI_SOURCE_FILES,
    runner.BATCH_IMPORT_R8_COORDINATOR_SOURCE_FILE,
    ...runner.BATCH_IMPORT_R8_ENTRY_SOURCE_FILES,
  ]
  for (const relative of relativeFiles) {
    const sourcePath = resolve(process.cwd(), relative)
    const injected = options.sourceTexts && options.sourceTexts[relative]
    const protectedInjected = options.protectedSourceTexts && options.protectedSourceTexts[relative]
    files.set(key(resolve(root, relative)), injected !== undefined ? injected : protectedInjected !== undefined ? protectedInjected : fs.readFileSync(sourcePath))
    addDirectoryChain(resolve(root, relative, '..'))
  }
  files.set(key(runnerPath), options.runnerText === undefined ? fs.readFileSync(resolve(process.cwd(), 'scripts/round23-electron-accept.cjs'), 'utf8') : options.runnerText)
  addDirectoryChain(resolve(runnerPath, '..'))
  directories.add(key(root))

  const missing = new Set((options.missingFiles || []).map((relative) => key(resolve(root, relative))))
  const reparses = new Set((options.reparseFiles || []).map((relative) => key(resolve(root, relative))))
  const redirectTargets = new Map(Object.entries(options.redirects || {}).map(([relative, target]) => [key(resolve(root, relative)), resolve(target)]))
  const failMissing = (filePath: string) => {
    const error = new Error('controlled virtual source is absent: ' + filePath) as Error & { code?: string }
    error.code = 'ENOENT'
    return error
  }
  const fsImpl = {
    lstatSync(filePath: fs.PathOrFileDescriptor) {
      const requested = key(String(filePath))
      if (missing.has(requested) || (!files.has(requested) && !directories.has(requested))) throw failMissing(String(filePath))
      const symbolicLink = reparses.has(requested)
      return {
        isFile: () => files.has(requested),
        isDirectory: () => directories.has(requested),
        isSymbolicLink: () => symbolicLink,
        attributes: symbolicLink ? 0x400 : 0,
      }
    },
    realpathSync(filePath: fs.PathOrFileDescriptor) {
      const requested = key(String(filePath))
      if (redirectTargets.has(requested)) return redirectTargets.get(requested) as string
      if (!files.has(requested) && !directories.has(requested)) throw failMissing(String(filePath))
      return resolve(String(filePath))
    },
    readFileSync(filePath: fs.PathOrFileDescriptor, encoding?: BufferEncoding) {
      const requestedPath = resolve(String(filePath))
      reads.push(requestedPath)
      const requested = key(requestedPath)
      if (missing.has(requested)) throw failMissing(requestedPath)
      const contents = files.get(requested)
      if (contents === undefined) throw failMissing(requestedPath)
      return encoding ? Buffer.isBuffer(contents) ? contents.toString(encoding) : contents : Buffer.isBuffer(contents) ? contents : Buffer.from(contents)
    },
  }
  Object.defineProperty(fsImpl.realpathSync, 'native', { value: fsImpl.realpathSync })
  return { root, runnerPath, appPath, fsImpl, reads }
}

function normalizeSourceLineEndings(source: string): string {
  return source.replace(/\r\n?/g, '\n')
}

function restoreSourceLineEndings(source: string, original: string): string {
  return original.includes('\r\n') ? source.replace(/\n/g, '\r\n') : source
}

function appendHarmlessSourceComment(source: string): string {
  const normalized = normalizeSourceLineEndings(source)
  const separator = normalized.endsWith('\n') ? '' : '\n'
  return restoreSourceLineEndings(normalized + separator + '// harmless source-contract comment\n', source)
}

function replaceSourceExactlyOnce(source: string, search: string, replacement: string): string {
  const normalizedSource = normalizeSourceLineEndings(source)
  const normalizedSearch = normalizeSourceLineEndings(search)
  const normalizedReplacement = normalizeSourceLineEndings(replacement)
  const firstIndex = normalizedSource.indexOf(normalizedSearch)
  if (firstIndex < 0 || normalizedSource.indexOf(normalizedSearch, firstIndex + normalizedSearch.length) >= 0) {
    throw new Error('controlled source mutation target must occur exactly once')
  }
  const changed = normalizedSource.slice(0, firstIndex) + normalizedReplacement + normalizedSource.slice(firstIndex + normalizedSearch.length)
  return restoreSourceLineEndings(changed, source)
}

function makeApprovedViteConfig(profile: 'product' | 'owned'): string {
  const owned = profile === 'owned'
  const host = owned ? '127.0.0.1' : '0.0.0.0'
  const strictPort = owned ? 'true' : 'false'
  return [
    "import { defineConfig } from 'vite'",
    "import vue from '@vitejs/plugin-vue'",
    "import { resolve } from 'path'",
    '',
    'export default defineConfig({',
    ...(owned ? ["  cacheDir: resolve(__dirname, '../vite-cache'),"] : []),
    '  plugins: [vue()],',
    "  base: './',",
    '  build: {',
    '    rollupOptions: {',
    '      input: {',
    "        main: resolve(__dirname, 'index.html'),",
    "        pet: resolve(__dirname, 'pet.html'),",
    "        'video-player': resolve(__dirname, 'public/html/video-player.html'),",
    '      },',
    '    },',
    '  },',
    "  publicDir: 'public',",
    '  server: {',
    '    port: 5173,',
    `    host: '${host}',`,
    `    strictPort: ${strictPort},`,
    '    open: false,',
    '  },',
    '})',
    '',
  ].join('\n')
}

const approvedProductViteConfig = makeApprovedViteConfig('product')
const approvedOwnedViteConfig = makeApprovedViteConfig('owned')
const expectedViteProfileError = 'R8 Vite config must preserve Vue, asset paths, renderer/pet/video inputs, and server settings'

function replaceSourceFirst(source: string, search: string, replacement: string): string {
  const normalizedSource = normalizeSourceLineEndings(source)
  const normalizedSearch = normalizeSourceLineEndings(search)
  const normalizedReplacement = normalizeSourceLineEndings(replacement)
  const firstIndex = normalizedSource.indexOf(normalizedSearch)
  if (firstIndex < 0) throw new Error('controlled source mutation target was not found')
  const changed = normalizedSource.slice(0, firstIndex) + normalizedReplacement + normalizedSource.slice(firstIndex + normalizedSearch.length)
  return restoreSourceLineEndings(changed, source)
}

function replaceSourceExactlyOnceInBranch(source: string, startMarker: string, endMarker: string, search: string, replacement: string): string {
  const normalizedSource = normalizeSourceLineEndings(source)
  const normalizedStart = normalizeSourceLineEndings(startMarker)
  const normalizedEnd = normalizeSourceLineEndings(endMarker)
  const start = normalizedSource.indexOf(normalizedStart)
  if (start < 0 || normalizedSource.indexOf(normalizedStart, start + normalizedStart.length) >= 0) {
    throw new Error('controlled source branch must occur exactly once')
  }
  const end = normalizedSource.indexOf(normalizedEnd, start + normalizedStart.length)
  if (end < 0) throw new Error('controlled source branch terminator was not found')
  const branch = normalizedSource.slice(start, end)
  const changedBranch = replaceSourceExactlyOnce(branch, search, replacement)
  const changedSource = normalizedSource.slice(0, start) + normalizeSourceLineEndings(changedBranch) + normalizedSource.slice(end)
  if (changedSource === normalizedSource) throw new Error('controlled source branch mutation did not change source')
  return restoreSourceLineEndings(changedSource, source)
}

function expectSourceContractRejection(
  sourceTexts: Record<string, string>,
  expectedMessage: string,
  baselineSourceTexts: Record<string, string> = {},
): void {
  for (const [relativePath, mutatedText] of Object.entries(sourceTexts)) {
    const baselineText = baselineSourceTexts[relativePath] ?? fs.readFileSync(resolve(process.cwd(), relativePath), 'utf8')
    expect(mutatedText, 'controlled source mutation must change ' + relativePath).not.toBe(baselineText)
  }
  const fixture = makeVirtualSourceFixture({ sourceTexts })
  expect(() => runner.verifyBatchImportR8Anchors({ fsImpl: fixture.fsImpl, root: fixture.root, runnerPath: fixture.runnerPath }))
    .toThrow(expectedMessage)
}

function makeRoots(): OwnedRoots {
  const roots = runner.createBatchImportR8Roots()
  rootsToClean.push(roots)
  return roots
}

function makeEnv(roots: OwnedRoots, overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    GRM_TEMP_DATA_ROOT: roots.dataRoot,
    [preload.FLAG_ENV]: '1',
    [preload.FIXTURE_ENV]: roots.fixtureDir,
    ...overrides,
  }
}

function makeDialog() {
  const nativeOpen = vi.fn(async () => ({ canceled: true, filePaths: [] }))
  const nativeSave = vi.fn(async () => ({ canceled: true, filePath: undefined }))
  const dialog: DialogAdapter = { showOpenDialog: nativeOpen, showSaveDialog: nativeSave }
  return { dialog, nativeOpen, nativeSave }
}

function exactDialogArgs() {
  return [{ id: 'owned-main-window' }, { title: '选择导入文件夹', properties: ['openDirectory'] }] as const
}

function makeSequenceSteps(overrides: Record<string, Partial<SequenceStep>> = {}): SequenceStep[] {
  return runner.BATCH_IMPORT_R8_CONTROL_CONTRACT.orderedSteps.map((id) => ({
    check: () => true,
    action: () => true,
    finalConfirmation: id === 'final-confirmation',
    ...overrides[id],
    id,
  }))
}

afterEach(() => {
  for (const roots of rootsToClean.splice(0).reverse()) {
    if (fs.existsSync(roots.tempRoot)) roots.cleanup()
  }
  for (const directory of tempPathsToClean.splice(0).reverse()) {
    if (fs.existsSync(directory)) fs.rmSync(directory, { recursive: true, force: false })
  }
  vi.restoreAllMocks()
})

describe('R8 native folder-dialog fixture seam', () => {
  it('leaves ordinary and non-browser runs completely untouched when the exact flag is absent', async () => {
    const roots = makeRoots()
    const { dialog, nativeOpen } = makeDialog()
    const original = dialog.showOpenDialog
    const inactive = preload.installDialogFixtureHarness({
      processType: 'browser',
      env: makeEnv(roots, { [preload.FLAG_ENV]: undefined }),
      dialog,
    })

    expect(inactive).toMatchObject({ active: false, configured: false, mode: 'disabled' })
    expect(dialog.showOpenDialog).toBe(original)
    await dialog.showOpenDialog(...exactDialogArgs())
    expect(nativeOpen).toHaveBeenCalledTimes(1)

    const browserFlagInNode = preload.installDialogFixtureHarness({
      processType: 'node',
      env: makeEnv(roots),
      dialog,
    })
    expect(browserFlagInNode.active).toBe(false)
    expect(dialog.showOpenDialog).toBe(original)
  })

  it('returns only the owned fixture for one exact browser-process request and leaves other dialog methods alone', async () => {
    const roots = makeRoots()
    const { dialog, nativeOpen, nativeSave } = makeDialog()
    const originalSave = dialog.showSaveDialog
    const installed = preload.installDialogFixtureHarness({ processType: 'browser', env: makeEnv(roots), dialog })

    expect(installed).toMatchObject({ active: true, configured: true, mode: 'ready' })
    expect(dialog.showSaveDialog).toBe(originalSave)
    expect(await dialog.showSaveDialog()).toEqual({ canceled: true, filePath: undefined })
    const result = await dialog.showOpenDialog(...exactDialogArgs())
    expect(result).toEqual({ canceled: false, filePaths: [resolve(roots.fixtureDir)] })
    expect(installed.getAttemptCount()).toBe(1)
    expect(nativeOpen).not.toHaveBeenCalled()
    expect(nativeSave).toHaveBeenCalledTimes(1)
    await expect(dialog.showOpenDialog(...exactDialogArgs())).rejects.toThrow('one-shot')
    expect(installed.getAttemptCount()).toBe(2)
    expect(nativeOpen).not.toHaveBeenCalled()
  })

  it('poisons the one-shot gate on every mismatched open request without reaching the native dialog', async () => {
    const roots = makeRoots()
    const calls: Array<{ name: string; args: unknown[] }> = [
      { name: 'no arguments', args: [] },
      { name: 'options-only overload', args: [{ title: '选择导入文件夹', properties: ['openDirectory'] }] },
      { name: 'wrong title', args: [{ id: 'window' }, { title: '选择文件夹', properties: ['openDirectory'] }] },
      { name: 'openFile', args: [{ id: 'window' }, { title: '选择导入文件夹', properties: ['openFile'] }] },
      { name: 'extra property mode', args: [{ id: 'window' }, { title: '选择导入文件夹', properties: ['openDirectory', 'openFile'] }] },
      { name: 'extra option', args: [{ id: 'window' }, { title: '选择导入文件夹', properties: ['openDirectory'], defaultPath: roots.fixtureDir }] },
      { name: 'extra call argument', args: [{ id: 'window' }, { title: '选择导入文件夹', properties: ['openDirectory'] }, 'extra'] },
      { name: 'wrong window receiver', args: ['not-a-window', { title: '选择导入文件夹', properties: ['openDirectory'] }] },
    ]

    for (const testCase of calls) {
      const { dialog, nativeOpen } = makeDialog()
      const installed = preload.installDialogFixtureHarness({ processType: 'browser', env: makeEnv(roots), dialog })
      await expect(dialog.showOpenDialog(...testCase.args)).rejects.toThrow('R8 dialog denied')
      await expect(dialog.showOpenDialog(...exactDialogArgs())).rejects.toThrow('one-shot')
      expect(installed.getAttemptCount(), testCase.name).toBe(2)
      expect(nativeOpen, testCase.name).not.toHaveBeenCalled()
    }
  })

  it('fails closed for missing, relative, unmarked, absent, or out-of-root fixture paths', async () => {
    const roots = makeRoots()
    const outside = fs.mkdtempSync(join(tmpdir(), 'grm-r8-outside-'))
    tempPathsToClean.push(outside)
    const unmarkedFixture = join(roots.dataRoot, 'fixtures', 'unmarked-source')
    fs.mkdirSync(unmarkedFixture)
    const cases: Array<{ name: string; env: Record<string, string | undefined> }> = [
      { name: 'missing data root', env: makeEnv(roots, { GRM_TEMP_DATA_ROOT: undefined }) },
      { name: 'relative data root', env: makeEnv(roots, { GRM_TEMP_DATA_ROOT: 'relative-data-root' }) },
      { name: 'relative fixture', env: makeEnv(roots, { [preload.FIXTURE_ENV]: 'relative-fixture' }) },
      { name: 'fixture outside root', env: makeEnv(roots, { [preload.FIXTURE_ENV]: outside }) },
      { name: 'unmarked fixture inside root', env: makeEnv(roots, { [preload.FIXTURE_ENV]: unmarkedFixture }) },
      { name: 'fixture equals data root', env: makeEnv(roots, { [preload.FIXTURE_ENV]: roots.dataRoot }) },
      { name: 'fixture does not exist', env: makeEnv(roots, { [preload.FIXTURE_ENV]: join(roots.dataRoot, 'absent-fixture') }) },
    ]

    for (const testCase of cases) {
      const { dialog, nativeOpen } = makeDialog()
      const installed = preload.installDialogFixtureHarness({ processType: 'browser', env: testCase.env, dialog })
      expect(installed).toMatchObject({ active: true, configured: false, mode: 'deny' })
      await expect(dialog.showOpenDialog(...exactDialogArgs())).rejects.toThrow('R8 dialog denied')
      expect(nativeOpen, testCase.name).not.toHaveBeenCalled()
    }
  })

  it('rejects a realpath-reported junction/symlink escape instead of trusting the lexical fixture path', () => {
    const roots = makeRoots()
    const outside = fs.mkdtempSync(join(tmpdir(), 'grm-r8-reparse-target-'))
    tempPathsToClean.push(outside)
    const alias = join(roots.dataRoot, 'fixtures', 'redirected-source')
    const realpathOverride: { (input: string): string; native?: (input: string) => string } = (input) => {
      if (resolve(input) === resolve(alias)) return fs.realpathSync(outside)
      return fs.realpathSync.native(input)
    }
    realpathOverride.native = realpathOverride
    const fsImpl = {
      realpathSync: realpathOverride,
      lstatSync: fs.lstatSync.bind(fs),
      statSync: fs.statSync.bind(fs),
      readFileSync: fs.readFileSync.bind(fs),
    }
    const result = preload.resolveFixtureDirectory({
      processType: 'browser',
      env: makeEnv(roots, { [preload.FIXTURE_ENV]: alias }),
      fsImpl,
    })

    expect(result.mode).toBe('deny')
    expect(result.reason).toContain('realpath escaped')
  })
})

describe('R8 runner control contract', () => {
  it('qualifies product/owned Vite and fixed source contracts while preserving complete entry evidence', () => {
    const verification = runner.verifyBatchImportR8Anchors()
    const evidence = verification.sourceEvidence
    expect(runner.BATCH_IMPORT_R8_SOURCE_CONTRACTS.map(({ file }) => file)).toEqual([
      'electron/ipc/dialog-handlers.js',
      'src/components/BatchImportDialog.vue',
      'scripts/electron-dev.cjs',
      'scripts/round23-batch-import-dialog-fixture-preload.cjs',
      'src/tests/helpers/round23-batch-import-preload-lifecycle.cjs',
    ])
    expect(runner.BATCH_IMPORT_R8_COORDINATOR_SOURCE_FILE).toBe('src/composables/useBatchImportCoordinator.ts')
    expect(runner.BATCH_IMPORT_R8_ENTRY_SOURCE_FILES).toEqual(['index.html', 'src/main.ts', 'vite.config.js'])
    expect(evidence.contract).toBe('round23-batch-import-source-qualification')
    expect(evidence.version).toBe(2)
    expect(evidence.protectedSourceContracts).toEqual(runner.BATCH_IMPORT_R8_SOURCE_CONTRACTS)
    expect(runner.BATCH_IMPORT_R8_UI_SOURCE_FILES).toEqual([
      'src/App.vue',
      'src/components/app-shell/AppNavMenu.vue',
      'src/components/app-shell/AppSidebar.vue',
      'src/components/app-shell/GlobalBatchImportHost.vue',
    ])
    expect(evidence.navigation).toMatchObject({
      selector: 'button[data-nav-action="batch-import"]',
      sourceCandidateSites: 2,
      branches: [{ name: 'collapsed', event: 'batch-import' }, { name: 'expanded', event: 'batch-import' }],
      guardedGlobalProjection: true,
    })
    expect(evidence.sidebar).toMatchObject({ child: 'AppNavMenu', event: 'batch-import' })
    expect(evidence.app).toMatchObject({
      sidebarEvent: 'AppSidebar.batch-import -> openSidebarBatchImport',
      hostRef: 'globalBatchImportHost',
      hostCount: 1,
      providerBindings: { pages: 'pages', registryCategories: 'registryCategories', navigateTo: 'navigateToBatchImportTarget' },
      workspaceStartSharesHost: true,
    })
    expect(evidence.host).toMatchObject({
      componentCount: 1,
      coordinatorCalls: 1,
      exposedMethod: 'openBatchImport',
      globalOpen: 'coordinator.openFromGlobal(buildBatchImportTargetPages())',
      targetSelection: 'coordinator.onTargetPageSelected',
      sharedConfirm: 'coordinator.confirm',
      nameProjection: 'decorateResourcePages(props.pages, props.registryCategories) -> currentPageName -> resourcePages.value',
      focusRefHandoff: 'single Host watcher refs -> nextTick epoch/operation guard -> connected active modal setup',
    })
    expect(evidence.coordinator).toMatchObject({
      provider: 'export useBatchImportCoordinator -> singleton=create() -> return singleton',
      publicAliases: { openForResourcePage: 'openForRP', openFromGlobal: 'openFromG', onTargetPageSelected: 'onTPS', confirm: 'confirm' },
      confirmExecution: 'executeBatchImport(req, bd(ctx), ctx.saveData)',
      confirmCleanup: 'current operation finally -> op.cleanupOnce.run()',
    })
    const expectedProductViteEvidence = {
      file: 'vite.config.js',
      vuePlugin: '@vitejs/plugin-vue',
      profile: 'product',
      cacheDirExpression: null,
      base: './',
      publicDir: 'public',
      inputs: { main: 'index.html', pet: 'pet.html', videoPlayer: 'public/html/video-player.html' },
      server: { port: 5173, host: '0.0.0.0', strictPort: false, open: false },
    }
    const expectedOwnedViteEvidence = {
      file: 'vite.config.js',
      vuePlugin: '@vitejs/plugin-vue',
      profile: 'owned',
      cacheDirExpression: "resolve(__dirname, '../vite-cache')",
      base: './',
      publicDir: 'public',
      inputs: { main: 'index.html', pet: 'pet.html', videoPlayer: 'public/html/video-player.html' },
      server: { port: 5173, host: '127.0.0.1', strictPort: true, open: false },
    }
    expect([expectedProductViteEvidence, expectedOwnedViteEvidence]).toContainEqual(evidence.entry.vite)
    expect(evidence.entry).toEqual({
      html: { file: 'index.html', mount: 'div#app', module: '/src/main.ts', executableScriptCount: 1 },
      main: {
        file: 'src/main.ts',
        flow: 'initApp -> await createAppRouter -> createApp(App) -> app.use(router) -> await router.isReady -> app.mount(#app)',
        initCallCount: 1,
      },
      vite: evidence.entry.vite.profile === 'product' ? expectedProductViteEvidence : expectedOwnedViteEvidence,
    })
    expect(verification.runner.markers.length).toBeGreaterThanOrEqual(9)
    expect(verification).not.toHaveProperty('sources')
    expect(evidence.app).not.toHaveProperty('sha256')
    expect(evidence.app).not.toHaveProperty('matchedProfile')
    expect(JSON.stringify(evidence.protectedSourceContracts)).not.toContain('sha256')

    for (const sourceContract of runner.BATCH_IMPORT_R8_SOURCE_CONTRACTS) {
      const original = fs.readFileSync(resolve(process.cwd(), sourceContract.file), 'utf8')
      const harmless = sourceContract.file.endsWith('.vue')
        ? replaceSourceExactlyOnce(original, '</script>', '// harmless source-contract comment\n</script>')
        : appendHarmlessSourceComment(original)
      const harmlessFixture = makeVirtualSourceFixture({ protectedSourceTexts: { [sourceContract.file]: harmless } })
      const harmlessVerification = runner.verifyBatchImportR8Anchors({ fsImpl: harmlessFixture.fsImpl, root: harmlessFixture.root, runnerPath: harmlessFixture.runnerPath })
      expect(harmlessVerification.sourceEvidence.protectedSourceContracts).toEqual(evidence.protectedSourceContracts)
      expect(harmlessFixture.reads).toContain(resolve(harmlessFixture.root, sourceContract.file))
      expect(harmlessFixture.reads).not.toContain(resolve(process.cwd(), sourceContract.file))
    }

    const reviewedBatchDialog = fs.readFileSync(resolve(process.cwd(), 'src/components/BatchImportDialog.vue'), 'utf8')
    const localizedTitle = replaceSourceExactlyOnce(
      reviewedBatchDialog,
      "{{ t('common.batchImport.title') }}",
      "{{ t('nav.batchImport') }}",
    )
    const iconRefresh = replaceSourceExactlyOnce(
      localizedTitle,
      'class="batch-import__close-btn" icon="close"',
      'class="batch-import__close-btn" icon="multiply"',
    )
    const presentationFixture = makeVirtualSourceFixture({ protectedSourceTexts: { 'src/components/BatchImportDialog.vue': iconRefresh } })
    expect(() => runner.verifyBatchImportR8Anchors({
      fsImpl: presentationFixture.fsImpl, root: presentationFixture.root, runnerPath: presentationFixture.runnerPath,
    })).not.toThrow()

    const ownedLifecycleFile = runner.BATCH_IMPORT_R8_SOURCE_CONTRACTS[4].file
    const missingContractSource = makeVirtualSourceFixture({ missingFiles: [ownedLifecycleFile] })
    expect(() => runner.verifyBatchImportR8Anchors({
      fsImpl: missingContractSource.fsImpl, root: missingContractSource.root, runnerPath: missingContractSource.runnerPath,
    })).toThrow('R8 source file is missing: ' + ownedLifecycleFile)
    const reparseContractSource = makeVirtualSourceFixture({ reparseFiles: [ownedLifecycleFile] })
    expect(() => runner.verifyBatchImportR8Anchors({
      fsImpl: reparseContractSource.fsImpl, root: reparseContractSource.root, runnerPath: reparseContractSource.runnerPath,
    })).toThrow('R8 source path contains a symlink/reparse point: ' + ownedLifecycleFile)
    const redirectedContractSource = makeVirtualSourceFixture({
      redirects: { [ownedLifecycleFile]: resolve(tmpdir(), 'grm-r8-source-contract-outside.cjs') },
    })
    expect(() => runner.verifyBatchImportR8Anchors({
      fsImpl: redirectedContractSource.fsImpl, root: redirectedContractSource.root, runnerPath: redirectedContractSource.runnerPath,
    })).toThrow('R8 source realpath escaped or redirected: ' + ownedLifecycleFile)

    const semanticGuardMutations: Array<{ file: string; source: string; expected: string }> = [
      {
        file: 'electron/ipc/dialog-handlers.js',
        source: replaceSourceExactlyOnce(
          fs.readFileSync(resolve(process.cwd(), 'electron/ipc/dialog-handlers.js'), 'utf8'),
          "dialog.showOpenDialog(mainWindow, { title: '选择导入文件夹', properties: ['openDirectory'] })",
          "dialog.showOpenDialog(mainWindow, { title: '选择导入文件夹', properties: ['openFile'] })",
        ),
        expected: 'R8 source contract failed: main-import-source-selection-token-lifecycle',
      },
      {
        file: 'electron/ipc/dialog-handlers.js',
        source: (() => {
          let source = fs.readFileSync(resolve(process.cwd(), 'electron/ipc/dialog-handlers.js'), 'utf8')
          source = replaceSourceFirst(
            source,
            'const pol = resolvePageImportPolicy(input.pageId, input.pageResourceType)',
            'let pol',
          )
          source = replaceSourceFirst(source, 'if (!pol.ok) return importSourceFail(pol.code, pol.message)', 'void 0')
          return replaceSourceExactlyOnce(
            source,
            "const result = await dialog.showOpenDialog(mainWindow, { title: '选择导入文件夹', properties: ['openDirectory'] })",
            "const result = await dialog.showOpenDialog(mainWindow, { title: '选择导入文件夹', properties: ['openDirectory'] }); pol = resolvePageImportPolicy(input.pageId, input.pageResourceType); if (!pol.ok) return importSourceFail(pol.code, pol.message)",
          )
        })(),
        expected: 'R8 source contract failed: main-import-source-selection-token-lifecycle',
      },
      {
        file: 'scripts/round23-batch-import-dialog-fixture-preload.cjs',
        source: replaceSourceExactlyOnce(
          fs.readFileSync(resolve(process.cwd(), 'scripts/round23-batch-import-dialog-fixture-preload.cjs'), 'utf8'),
          'attempted = true',
          'attempted = false',
        ),
        expected: 'R8 source contract failed: r8-fixture-preload-default-off-owned-dialog',
      },
      {
        file: 'electron/ipc/dialog-handlers.js',
        source: replaceSourceFirst(
          fs.readFileSync(resolve(process.cwd(), 'electron/ipc/dialog-handlers.js'), 'utf8'),
          '!isPlainObjectImport(input)',
          'isPlainObjectImport(input)',
        ),
        expected: 'R8 source contract failed: main-import-source-selection-token-lifecycle',
      },
      {
        file: 'electron/ipc/dialog-handlers.js',
        source: replaceSourceFirst(
          fs.readFileSync(resolve(process.cwd(), 'electron/ipc/dialog-handlers.js'), 'utf8'),
          '!input.pageId',
          'input.pageId',
        ),
        expected: 'R8 source contract failed: main-import-source-selection-token-lifecycle',
      },
      {
        file: 'electron/ipc/dialog-handlers.js',
        source: replaceSourceFirst(
          fs.readFileSync(resolve(process.cwd(), 'electron/ipc/dialog-handlers.js'), 'utf8'),
          'result.canceled || !result.filePaths.length',
          'result.canceled && !result.filePaths.length',
        ),
        expected: 'R8 source contract failed: main-import-source-selection-token-lifecycle',
      },
      {
        file: 'electron/ipc/dialog-handlers.js',
        source: replaceSourceExactlyOnce(
          fs.readFileSync(resolve(process.cwd(), 'electron/ipc/dialog-handlers.js'), 'utf8'),
          "if (!stat.isFile()) return importSourceFail('NOT_A_FILE'",
          "if (stat.isFile()) return importSourceFail('NOT_A_FILE'",
        ),
        expected: 'R8 source contract failed: main-import-source-selection-token-lifecycle',
      },
      {
        file: 'electron/ipc/dialog-handlers.js',
        source: replaceSourceExactlyOnce(
          fs.readFileSync(resolve(process.cwd(), 'electron/ipc/dialog-handlers.js'), 'utf8'),
          '!st.ok || st.source.webContentsId !== senderId',
          'st.ok || st.source.webContentsId !== senderId',
        ),
        expected: 'R8 source contract failed: main-import-source-selection-token-lifecycle',
      },
      {
        file: 'electron/ipc/dialog-handlers.js',
        source: replaceSourceExactlyOnce(
          fs.readFileSync(resolve(process.cwd(), 'electron/ipc/dialog-handlers.js'), 'utf8'),
          "e !== '<folder>'",
          "e === '<folder>'",
        ),
        expected: 'R8 source contract failed: main-import-source-selection-token-lifecycle',
      },
      {
        file: 'src/components/BatchImportDialog.vue',
        source: replaceSourceExactlyOnce(
          fs.readFileSync(resolve(process.cwd(), 'src/components/BatchImportDialog.vue'), 'utf8'),
          "if (localStep.value !== 'confirm' && !(props.streamlined && showCandidatesView.value)) return",
          "if (localStep.value !== 'metadata' && !(props.streamlined && showCandidatesView.value)) return",
        ),
        expected: 'R8 source contract failed: batch-import-dialog-confirm-cancel-state',
      },
      {
        file: 'src/components/BatchImportDialog.vue',
        source: replaceSourceExactlyOnce(
          fs.readFileSync(resolve(process.cwd(), 'src/components/BatchImportDialog.vue'), 'utf8'),
          'if (selected.length === 0) return',
          'if (selected.length !== 0) return',
        ),
        expected: 'R8 source contract failed: batch-import-dialog-confirm-cancel-state',
      },
      {
        file: 'scripts/electron-dev.cjs',
        source: replaceSourceExactlyOnce(
          fs.readFileSync(resolve(process.cwd(), 'scripts/electron-dev.cjs'), 'utf8'),
          'delete env.ELECTRON_RUN_AS_NODE',
          'void env.ELECTRON_RUN_AS_NODE',
        ),
        expected: 'R8 source contract failed: electron-dev-isolated-launcher',
      },
      {
        file: 'scripts/electron-dev.cjs',
        source: replaceSourceExactlyOnce(
          fs.readFileSync(resolve(process.cwd(), 'scripts/electron-dev.cjs'), 'utf8'),
          'if (args.isolateMisuse) {',
          'if (false) {',
        ),
        expected: 'R8 source contract failed: electron-dev-isolated-launcher',
      },
      {
        file: 'scripts/round23-batch-import-dialog-fixture-preload.cjs',
        source: replaceSourceExactlyOnce(
          fs.readFileSync(resolve(process.cwd(), 'scripts/round23-batch-import-dialog-fixture-preload.cjs'), 'utf8'),
          "processType !== 'browser' || env[FLAG_ENV] !== '1'",
          "processType !== 'browser' && env[FLAG_ENV] !== '1'",
        ),
        expected: 'R8 source contract failed: r8-fixture-preload-default-off-owned-dialog',
      },
      {
        file: 'src/tests/helpers/round23-batch-import-preload-lifecycle.cjs',
        source: replaceSourceExactlyOnce(
          fs.readFileSync(resolve(process.cwd(), 'src/tests/helpers/round23-batch-import-preload-lifecycle.cjs'), 'utf8'),
          "key === 'NODE_OPTIONS'",
          "key === 'NODE_OPTIONS_DISABLED'",
        ),
        expected: 'R8 source contract failed: r15-preload-lifecycle-owned-child',
      },
      {
        file: 'scripts/round23-batch-import-dialog-fixture-preload.cjs',
        source: replaceSourceExactlyOnce(
          fs.readFileSync(resolve(process.cwd(), 'scripts/round23-batch-import-dialog-fixture-preload.cjs'), 'utf8'),
          'if (!isExactFolderDialogRequest(args))',
          'if (isExactFolderDialogRequest(args))',
        ),
        expected: 'R8 source contract failed: r8-fixture-preload-default-off-owned-dialog',
      },
      {
        file: 'scripts/round23-batch-import-dialog-fixture-preload.cjs',
        source: replaceSourceExactlyOnce(
          fs.readFileSync(resolve(process.cwd(), 'scripts/round23-batch-import-dialog-fixture-preload.cjs'), 'utf8'),
          'properties.length !== 1',
          'properties.length !== 2',
        ),
        expected: 'R8 source contract failed: r8-fixture-preload-default-off-owned-dialog',
      },
      {
        file: 'scripts/round23-batch-import-dialog-fixture-preload.cjs',
        source: replaceSourceExactlyOnce(
          fs.readFileSync(resolve(process.cwd(), 'scripts/round23-batch-import-dialog-fixture-preload.cjs'), 'utf8'),
          "throw new Error('R8 fail-closed dialog hook could not observe Electron startup: Node module loader is unavailable')",
          'void 0',
        ),
        expected: 'R8 source contract failed: r8-fixture-preload-default-off-owned-dialog',
      },
      {
        file: 'scripts/round23-batch-import-dialog-fixture-preload.cjs',
        source: replaceSourceExactlyOnce(
          fs.readFileSync(resolve(process.cwd(), 'scripts/round23-batch-import-dialog-fixture-preload.cjs'), 'utf8'),
          'throw failure',
          'void failure',
        ),
        expected: 'R8 source contract failed: r8-fixture-preload-default-off-owned-dialog',
      },
      {
        file: 'scripts/round23-batch-import-dialog-fixture-preload.cjs',
        source: replaceSourceFirst(
          fs.readFileSync(resolve(process.cwd(), 'scripts/round23-batch-import-dialog-fixture-preload.cjs'), 'utf8'),
          'if (moduleLoader._load === observedLoad) moduleLoader._load = originalLoad',
          'if (moduleLoader._load === observedLoad) void originalLoad',
        ),
        expected: 'R8 source contract failed: r8-fixture-preload-default-off-owned-dialog',
      },
    ]
    for (const mutation of semanticGuardMutations) {
      const fixture = makeVirtualSourceFixture({ protectedSourceTexts: { [mutation.file]: mutation.source } })
      expect(() => runner.verifyBatchImportR8Anchors({ fsImpl: fixture.fsImpl, root: fixture.root, runnerPath: fixture.runnerPath }))
        .toThrow(mutation.expected)
    }

    const fixturePreloadPath = 'scripts/round23-batch-import-dialog-fixture-preload.cjs'
    const fixturePreload = fs.readFileSync(resolve(process.cwd(), fixturePreloadPath), 'utf8')
    const changedErrorWording = replaceSourceExactlyOnce(
      replaceSourceExactlyOnce(
        fixturePreload,
        'R8 dialog denied: one-shot request already consumed',
        'R8 dialog denied: single-use request already consumed',
      ),
      'R8 dialog denied: request did not exactly match the owned folder chooser',
      'R8 dialog denied: folder chooser request rejected',
    ).replace(/R8 fail-closed/g, 'R8 fixture hook')
    const wordingOnlyFixture = makeVirtualSourceFixture({ protectedSourceTexts: { [fixturePreloadPath]: changedErrorWording } })
    expect(() => runner.verifyBatchImportR8Anchors({
      fsImpl: wordingOnlyFixture.fsImpl, root: wordingOnlyFixture.root, runnerPath: wordingOnlyFixture.runnerPath,
    })).not.toThrow()

    // The current target-policy preflight remains a semantic input, not a presentation pin.
    const reviewedDialog = fs.readFileSync(resolve(process.cwd(), 'src/components/BatchImportDialog.vue'), 'utf8')
    const revertedPolicyDialog = replaceSourceExactlyOnce(reviewedDialog, '  const desc = targetDescriptor.value', '  const desc = undefined')
    const policyDrift = makeVirtualSourceFixture({ protectedSourceTexts: { 'src/components/BatchImportDialog.vue': revertedPolicyDialog } })
    expect(() => runner.verifyBatchImportR8Anchors({ fsImpl: policyDrift.fsImpl, root: policyDrift.root, runnerPath: policyDrift.runnerPath }))
      .toThrow('R8 source contract failed: batch-import-dialog-confirm-cancel-state')

    const markerless = makeVirtualSourceFixture({ runnerText: 'function verifyBatchImportR8Anchors(\n' })
    expect(() => runner.verifyBatchImportR8Anchors({ fsImpl: markerless.fsImpl, root: markerless.root, runnerPath: markerless.runnerPath }))
      .toThrow('runner anchor must occur exactly once')

    const html = fs.readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')
    const iconChangedHtml = replaceSourceExactlyOnce(
      html,
      '<link rel="icon" type="image/x-icon" href="./app-icon.ico" />',
      '<link rel="icon" type="image/png" href="./another-icon.png" />',
    )
    const harmlessHtmlChange = replaceSourceExactlyOnce(
      iconChangedHtml,
      '<title>myhub（我的仓库）</title>',
      '<title>myhub（我的仓库） Local</title>',
    )
    const htmlFixture = makeVirtualSourceFixture({ sourceTexts: { 'index.html': harmlessHtmlChange } })
    expect(() => runner.verifyBatchImportR8Anchors({ fsImpl: htmlFixture.fsImpl, root: htmlFixture.root, runnerPath: htmlFixture.runnerPath })).not.toThrow()

    const productFixture = makeVirtualSourceFixture({ sourceTexts: { 'vite.config.js': approvedProductViteConfig } })
    const productVerification = runner.verifyBatchImportR8Anchors({
      fsImpl: productFixture.fsImpl,
      root: productFixture.root,
      runnerPath: productFixture.runnerPath,
    })
    expect(productVerification.sourceEvidence.entry.vite).toEqual(expectedProductViteEvidence)
    expect(productFixture.reads).toContain(resolve(productFixture.root, 'vite.config.js'))
    expect(productFixture.reads).not.toContain(resolve(process.cwd(), 'vite.config.js'))

    const ownedFixture = makeVirtualSourceFixture({ sourceTexts: { 'vite.config.js': approvedOwnedViteConfig } })
    const ownedVerification = runner.verifyBatchImportR8Anchors({
      fsImpl: ownedFixture.fsImpl,
      root: ownedFixture.root,
      runnerPath: ownedFixture.runnerPath,
    })
    expect(ownedVerification.sourceEvidence.entry.vite).toEqual(expectedOwnedViteEvidence)
    expect(ownedFixture.reads).toContain(resolve(ownedFixture.root, 'vite.config.js'))
    expect(ownedFixture.reads).not.toContain(resolve(process.cwd(), 'vite.config.js'))
  })

  it('proves the semantic App/Nav/Sidebar/Host contract from virtual files without reading real UI files', () => {
    const fixture = makeVirtualSourceFixture()
    const verification = runner.verifyBatchImportR8Anchors({ fsImpl: fixture.fsImpl, root: fixture.root, runnerPath: fixture.runnerPath })
    expect(verification.sourceEvidence.contract).toBe('round23-batch-import-source-qualification')
    expect(verification.sourceEvidence.version).toBe(2)
    expect(verification.sourceEvidence.protectedSourceContracts).toHaveLength(5)
    expect(verification.sourceEvidence.navigation.branches.map(({ name }) => name)).toEqual(['collapsed', 'expanded'])
    expect(verification.sourceEvidence.coordinator.provider).toContain('useBatchImportCoordinator')
    expect(fixture.reads).toContain(fixture.appPath)
    expect(fixture.reads).not.toContain(resolve(process.cwd(), 'src/App.vue'))
    expect(fixture.reads).toContain(resolve(fixture.root, runner.BATCH_IMPORT_R8_COORDINATOR_SOURCE_FILE))
    expect(fixture.reads).not.toContain(resolve(process.cwd(), runner.BATCH_IMPORT_R8_COORDINATOR_SOURCE_FILE))
    for (const entrySource of runner.BATCH_IMPORT_R8_ENTRY_SOURCE_FILES) {
      expect(fixture.reads).toContain(resolve(fixture.root, entrySource))
      expect(fixture.reads).not.toContain(resolve(process.cwd(), entrySource))
    }
    expect(verification.sourceEvidence.navigation).not.toHaveProperty('sha256')
    expect(verification.sourceEvidence.host).not.toHaveProperty('matchedProfile')
    expect(verification.sourceEvidence.entry).not.toHaveProperty('sha256')
  })

  it('retains current Host name projection and mounted-ref focus handoff', () => {
    const hostPath = 'src/components/app-shell/GlobalBatchImportHost.vue'
    const host = fs.readFileSync(resolve(process.cwd(), hostPath), 'utf8')
    const harmlessHost = replaceSourceExactlyOnce(
      host,
      'const currentName = currentPageName(page.id)',
      'const currentName = currentPageName(page.id)\n    // D display copy can evolve without changing page ownership',
    )
    expect(harmlessHost).not.toBe(host)
    const harmlessFixture = makeVirtualSourceFixture({ sourceTexts: { [hostPath]: harmlessHost } })
    const harmlessEvidence = runner.verifyBatchImportR8Anchors({
      fsImpl: harmlessFixture.fsImpl, root: harmlessFixture.root, runnerPath: harmlessFixture.runnerPath,
    }).sourceEvidence
    expect(harmlessEvidence.host).toMatchObject({
      nameProjection: 'decorateResourcePages(props.pages, props.registryCategories) -> currentPageName -> resourcePages.value',
      focusRefHandoff: 'single Host watcher refs -> nextTick epoch/operation guard -> connected active modal setup',
    })

    let renamedBuilderHost = host
    renamedBuilderHost = replaceSourceExactlyOnce(
      renamedBuilderHost,
      '.filter((p) => configById.has(p.id))',
      '.filter((visiblePage) => configById.has(visiblePage.id))',
    )
    renamedBuilderHost = replaceSourceExactlyOnce(renamedBuilderHost, '.map((p) => {', '.map((resourcePage) => {')
    renamedBuilderHost = replaceSourceExactlyOnce(
      renamedBuilderHost,
      'const pc = configById.get(p.id)',
      'const pageConfig = configById.get(resourcePage.id)',
    )
    renamedBuilderHost = replaceSourceExactlyOnce(renamedBuilderHost, 'id: pc!.id', 'id: pageConfig!.id')
    renamedBuilderHost = replaceSourceExactlyOnce(renamedBuilderHost, 'name: p.name', 'name: resourcePage.name')
    renamedBuilderHost = replaceSourceExactlyOnce(renamedBuilderHost, 'icon: p.icon', 'icon: resourcePage.icon')
    renamedBuilderHost = replaceSourceExactlyOnce(renamedBuilderHost, 'resourceTypes: [pc!.type]', 'resourceTypes: [pageConfig!.type]')
    const renamedBuilderFixture = makeVirtualSourceFixture({ protectedSourceTexts: { [hostPath]: renamedBuilderHost } })
    expect(() => runner.verifyBatchImportR8Anchors({
      fsImpl: renamedBuilderFixture.fsImpl, root: renamedBuilderFixture.root, runnerPath: renamedBuilderFixture.runnerPath,
    })).not.toThrow()

    const misboundNameHost = replaceSourceExactlyOnce(host, 'name: p.name', 'name: pc!.name')
    const misboundNameFixture = makeVirtualSourceFixture({ protectedSourceTexts: { [hostPath]: misboundNameHost } })
    expect(() => runner.verifyBatchImportR8Anchors({
      fsImpl: misboundNameFixture.fsImpl, root: misboundNameFixture.root, runnerPath: misboundNameFixture.runnerPath,
    })).toThrow('R8 GlobalBatchImportHost must own one shared coordinator and expose the real import flow')

    const misboundIconHost = replaceSourceExactlyOnce(host, 'icon: p.icon', 'icon: pc!.icon')
    const misboundIconFixture = makeVirtualSourceFixture({ protectedSourceTexts: { [hostPath]: misboundIconHost } })
    expect(() => runner.verifyBatchImportR8Anchors({
      fsImpl: misboundIconFixture.fsImpl, root: misboundIconFixture.root, runnerPath: misboundIconFixture.runnerPath,
    })).toThrow('R8 GlobalBatchImportHost must own one shared coordinator and expose the real import flow')

    const misboundTypeHost = replaceSourceExactlyOnce(host, 'resourceTypes: [pc!.type]', 'resourceTypes: [p.type]')
    const misboundTypeFixture = makeVirtualSourceFixture({ protectedSourceTexts: { [hostPath]: misboundTypeHost } })
    expect(() => runner.verifyBatchImportR8Anchors({
      fsImpl: misboundTypeFixture.fsImpl, root: misboundTypeFixture.root, runnerPath: misboundTypeFixture.runnerPath,
    })).toThrow('R8 GlobalBatchImportHost must own one shared coordinator and expose the real import flow')

    const reversedCallOrderHost = replaceSourceExactlyOnce(
      replaceSourceExactlyOnce(
        host,
        'const modal = getCurrentBatchImportModal()',
        'const modal = setupBatchImportModal(modal)',
      ),
      'batchImportModalCleanup.value = setupBatchImportModal(modal)',
      'batchImportModalCleanup.value = getCurrentBatchImportModal()',
    )
    const reversedCallOrderFixture = makeVirtualSourceFixture({ protectedSourceTexts: { [hostPath]: reversedCallOrderHost } })
    expect(() => runner.verifyBatchImportR8Anchors({
      fsImpl: reversedCallOrderFixture.fsImpl, root: reversedCallOrderFixture.root, runnerPath: reversedCallOrderFixture.runnerPath,
    })).toThrow('R8 GlobalBatchImportHost must own one shared coordinator and expose the real import flow')

    const brokenProjection = replaceSourceExactlyOnce(host, 'return resourcePages.value', 'return props.pages')
    expectSourceContractRejection(
      { [hostPath]: brokenProjection },
      'R8 GlobalBatchImportHost must own one shared coordinator and expose the real import flow',
      { [hostPath]: host },
    )
    const brokenRefHandoff = replaceSourceExactlyOnce(
      host,
      'sharedBatchImportDialog.value?.dialogContainer ?? null,\n  ] as const,',
      'null,\n  ] as const,',
    )
    expectSourceContractRejection(
      { [hostPath]: brokenRefHandoff },
      'R8 GlobalBatchImportHost must own one shared coordinator and expose the real import flow',
      { [hostPath]: host },
    )
    const brokenOperationGuard = replaceSourceExactlyOnce(host, 'current.operationId !== operationId', 'current.operationId === operationId')
    expectSourceContractRejection(
      { [hostPath]: brokenOperationGuard },
      'R8 GlobalBatchImportHost must own one shared coordinator and expose the real import flow',
      { [hostPath]: host },
    )
    const brokenFocusOwner = replaceSourceExactlyOnce(
      host,
      'const teardownTrap = activateFocusTrap({ container: el, initialFocus: el })',
      'const teardownTrap = () => {}',
    )
    expectSourceContractRejection(
      { [hostPath]: brokenFocusOwner },
      'R8 GlobalBatchImportHost must own one shared coordinator and expose the real import flow',
      { [hostPath]: host },
    )
  })

  it('R3 rejects broken HTML, Vue bootstrap, and Vite renderer entries with source-specific causes', () => {
    const htmlPath = 'index.html'
    const mainPath = 'src/main.ts'
    const vitePath = 'vite.config.js'
    const html = fs.readFileSync(resolve(process.cwd(), htmlPath), 'utf8')
    const main = fs.readFileSync(resolve(process.cwd(), mainPath), 'utf8')
    const variants: Array<{
      sourceTexts: Record<string, string>
      expected: string
      baselineSourceTexts?: Record<string, string>
    }> = [
      {
        sourceTexts: { [htmlPath]: replaceSourceExactlyOnce(html, '<script type="module" src="/src/main.ts"></script>', '<script type="module" src="/src/main.ts"></script>\n    <script src="/extra.js"></script>') },
        expected: 'R8 index entry must include one body #app mount and one executable /src/main.ts module',
      },
      {
        sourceTexts: { [htmlPath]: replaceSourceExactlyOnce(html, 'id="app"', 'id="other"') },
        expected: 'R8 index entry must include one body #app mount and one executable /src/main.ts module',
      },
      {
        sourceTexts: { [mainPath]: main.includes("from './router'")
          ? replaceSourceExactlyOnce(main, "from './router'", "from './other-router'")
          : replaceSourceExactlyOnce(main, "import('./router')", "import('./other-router')") },
        expected: 'R8 main entry imports must bind Vue createApp, App, and createAppRouter',
      },
      {
        sourceTexts: { [mainPath]: replaceSourceExactlyOnce(main, 'await createAppRouter()', 'createAppRouter()') },
        expected: 'R8 main entry must await router readiness before mounting the imported App',
      },
      {
        sourceTexts: { [mainPath]: replaceSourceExactlyOnce(main, 'await router.isReady()', 'router.isReady()') },
        expected: 'R8 main entry must await router readiness before mounting the imported App',
      },
      {
        sourceTexts: { [mainPath]: replaceSourceExactlyOnce(main, "\ninitApp()", '\nvoid initApp') },
        expected: 'R8 main entry must expose one invoked async initApp path',
      },
      {
        sourceTexts: { [vitePath]: replaceSourceExactlyOnce(approvedProductViteConfig, "main: resolve(__dirname, 'index.html')", "main: resolve(__dirname, 'other.html')") },
        baselineSourceTexts: { [vitePath]: approvedProductViteConfig },
        expected: expectedViteProfileError,
      },
      {
        sourceTexts: { [vitePath]: replaceSourceExactlyOnce(approvedProductViteConfig, 'strictPort: false', 'strictPort: true') },
        baselineSourceTexts: { [vitePath]: approvedProductViteConfig },
        expected: expectedViteProfileError,
      },
      {
        sourceTexts: { [vitePath]: replaceSourceExactlyOnce(approvedOwnedViteConfig, "main: resolve(__dirname, 'index.html')", "main: resolve(__dirname, 'other.html')") },
        baselineSourceTexts: { [vitePath]: approvedOwnedViteConfig },
        expected: expectedViteProfileError,
      },
      {
        sourceTexts: { [vitePath]: replaceSourceExactlyOnce(approvedOwnedViteConfig, 'strictPort: true', 'strictPort: false') },
        baselineSourceTexts: { [vitePath]: approvedOwnedViteConfig },
        expected: expectedViteProfileError,
      },
      {
        sourceTexts: { [vitePath]: replaceSourceExactlyOnce(approvedOwnedViteConfig, "cacheDir: resolve(__dirname, '../vite-cache')", "cacheDir: resolve(__dirname, '../../outside-vite-cache')") },
        baselineSourceTexts: { [vitePath]: approvedOwnedViteConfig },
        expected: expectedViteProfileError,
      },
    ]
    for (const variant of variants) expectSourceContractRejection(variant.sourceTexts, variant.expected, variant.baselineSourceTexts)
  })

  it('qualifies the current shared coordinator provider, public aliases, execution, and cleanup baseline', () => {
    const fixture = makeVirtualSourceFixture()
    const verification = runner.verifyBatchImportR8Anchors({ fsImpl: fixture.fsImpl, root: fixture.root, runnerPath: fixture.runnerPath })

    expect(verification.sourceEvidence.coordinator).toEqual({
      file: 'src/composables/useBatchImportCoordinator.ts',
      provider: 'export useBatchImportCoordinator -> singleton=create() -> return singleton',
      publicAliases: { openForResourcePage: 'openForRP', openFromGlobal: 'openFromG', onTargetPageSelected: 'onTPS', confirm: 'confirm' },
      confirmExecution: 'executeBatchImport(req, bd(ctx), ctx.saveData)',
      confirmCleanup: 'current operation finally -> op.cleanupOnce.run()',
    })
  })

  it('rejects broken coordinator ownership, aliases, execution, and operation cleanup with their exact causes', () => {
    const coordinatorPath = runner.BATCH_IMPORT_R8_COORDINATOR_SOURCE_FILE
    const source = fs.readFileSync(resolve(process.cwd(), coordinatorPath), 'utf8')
    const mutations = [
      {
        search: 'if (!singleton) singleton = create()',
        replacement: 'if (!singleton) singleton = Object.create(null)',
        expected: 'R8 coordinator must expose one exported create-backed singleton provider',
      },
      {
        search: 'openFromGlobal: openFromG',
        replacement: 'openFromGlobal: openForRP',
        expected: 'R8 coordinator public API aliases are not wired to the real methods',
      },
      {
        search: 'await executeBatchImport(req, bd(ctx), ctx.saveData)',
        replacement: 'await executeBatchImport(req, bd(ctx), ctx.onImported)',
        expected: 'R8 coordinator confirm must execute the real BatchImport service with its current save callback',
      },
      {
        search: 'result = await executeBatchImport(req, bd(ctx), ctx.saveData)',
        replacement: 'const executeBatchImport = async () => null\n        result = await executeBatchImport(req, bd(ctx), ctx.saveData)',
        expected: 'R8 coordinator confirm must execute the real BatchImport service with its current save callback',
      },
      {
        search: "const showSummary = () => {\n        state.summary = result;",
        replacement: "const showSummary = () => {\n        state.summary = null;",
        expected: 'R8 coordinator confirm must execute the real BatchImport service with its current save callback',
      },
      {
        search: 'op.cleanupOnce.run() // 成功/失败/onImported 异常均在此 cleanup 恰一次',
        replacement: 'void op // cleanup omitted',
        expected: 'R8 coordinator confirm must clean its current operation in the execution finally block',
      },
    ]
    for (const mutation of mutations) {
      const mutated = replaceSourceExactlyOnce(source, mutation.search, mutation.replacement)
      expectSourceContractRejection({ [coordinatorPath]: mutated }, mutation.expected)
    }
  })

  it('R3 rejects a dead executeBatchImport hidden in a false confirm branch', () => {
    const coordinatorPath = runner.BATCH_IMPORT_R8_COORDINATOR_SOURCE_FILE
    const source = fs.readFileSync(resolve(process.cwd(), coordinatorPath), 'utf8')
    const unreachableExecution = replaceSourceExactlyOnce(
      source,
      'await executeBatchImport(req, bd(ctx), ctx.saveData)',
      'await (false ? executeBatchImport(req, bd(ctx), ctx.saveData) : Promise.resolve(null))',
    )
    expectSourceContractRejection(
      { [coordinatorPath]: unreachableExecution },
      'R8 coordinator confirm must execute the real BatchImport service with its current save callback',
    )
  })

  it('R4 rejects dead or unused coordinator execution and cleanup calls', () => {
    const coordinatorPath = runner.BATCH_IMPORT_R8_COORDINATOR_SOURCE_FILE
    const source = fs.readFileSync(resolve(process.cwd(), coordinatorPath), 'utf8')
    const mutations = [
      {
        search: 'result = await executeBatchImport(req, bd(ctx), ctx.saveData)',
        replacement: 'if (false) result = await executeBatchImport(req, bd(ctx), ctx.saveData)',
        expected: 'R8 coordinator confirm must execute the real BatchImport service with its current save callback',
      },
      {
        search: 'result = await executeBatchImport(req, bd(ctx), ctx.saveData)',
        replacement: 'function unusedExecuteBatchImport() { return executeBatchImport(req, bd(ctx), ctx.saveData) }\n      result = await Promise.resolve(null)',
        expected: 'R8 coordinator confirm must execute the real BatchImport service with its current save callback',
      },
      {
        search: 'op.cleanupOnce.run() // 成功/失败/onImported 异常均在此 cleanup 恰一次',
        replacement: 'if (false) { op.cleanupOnce.run() } // 成功/失败/onImported 异常均在此 cleanup 恰一次',
        expected: 'R8 coordinator confirm must clean its current operation in the execution finally block',
      },
      {
        search: 'op.cleanupOnce.run() // 成功/失败/onImported 异常均在此 cleanup 恰一次',
        replacement: 'function unusedCleanup() { op.cleanupOnce.run() } // 成功/失败/onImported 异常均在此 cleanup 恰一次',
        expected: 'R8 coordinator confirm must clean its current operation in the execution finally block',
      },
    ]
    for (const mutation of mutations) {
      const mutated = replaceSourceExactlyOnce(source, mutation.search, mutation.replacement)
      expectSourceContractRejection({ [coordinatorPath]: mutated }, mutation.expected)
    }
  })

  it('accepts unrelated navigation wording and CSS changes while preserving the source contract', () => {
    const navPath = 'src/components/app-shell/AppNavMenu.vue'
    const current = fs.readFileSync(resolve(process.cwd(), navPath), 'utf8')
    const wordingChanged = current.replace('aria-label="全局导航"', 'aria-label="主菜单"')
    expect(wordingChanged).not.toBe(current)
    const close = wordingChanged.lastIndexOf('</style>')
    expect(close).toBeGreaterThan(0)
    const styleChanged = wordingChanged.slice(0, close) + '\n.r8-unrelated-contract-style { opacity: 1; }\n' + wordingChanged.slice(close)
    const fixture = makeVirtualSourceFixture({ sourceTexts: { [navPath]: styleChanged } })
    expect(() => runner.verifyBatchImportR8Anchors({ fsImpl: fixture.fsImpl, root: fixture.root, runnerPath: fixture.runnerPath })).not.toThrow()
  })

  it('fails closed for missing, malformed, reparse-redirected, or out-of-root fixed sources', () => {
    const missing = makeVirtualSourceFixture({ missingFiles: ['src/App.vue'] })
    expect(() => runner.verifyBatchImportR8Anchors({ fsImpl: missing.fsImpl, root: missing.root, runnerPath: missing.runnerPath }))
      .toThrow('R8 source file is missing: src/App.vue')

    const malformed = makeVirtualSourceFixture({ sourceTexts: { 'src/components/app-shell/AppSidebar.vue': '<' } })
    expect(() => runner.verifyBatchImportR8Anchors({ fsImpl: malformed.fsImpl, root: malformed.root, runnerPath: malformed.runnerPath }))
      .toThrow('R8 Vue SFC parse failed: src/components/app-shell/AppSidebar.vue')

    const reparse = makeVirtualSourceFixture({ reparseFiles: ['src/App.vue'] })
    expect(() => runner.verifyBatchImportR8Anchors({ fsImpl: reparse.fsImpl, root: reparse.root, runnerPath: reparse.runnerPath }))
      .toThrow('R8 source path contains a symlink/reparse point: src/App.vue')

    const escaped = makeVirtualSourceFixture({ redirects: { 'src/App.vue': resolve(tmpdir(), 'grm-r8-outside-App.vue') } })
    expect(() => runner.verifyBatchImportR8Anchors({ fsImpl: escaped.fsImpl, root: escaped.root, runnerPath: escaped.runnerPath }))
      .toThrow('R8 source realpath escaped or redirected: src/App.vue')

    for (const entrySource of runner.BATCH_IMPORT_R8_ENTRY_SOURCE_FILES) {
      const missingEntry = makeVirtualSourceFixture({ missingFiles: [entrySource] })
      expect(() => runner.verifyBatchImportR8Anchors({ fsImpl: missingEntry.fsImpl, root: missingEntry.root, runnerPath: missingEntry.runnerPath }))
        .toThrow('R8 source file is missing: ' + entrySource)

      const reparseEntry = makeVirtualSourceFixture({ reparseFiles: [entrySource] })
      expect(() => runner.verifyBatchImportR8Anchors({ fsImpl: reparseEntry.fsImpl, root: reparseEntry.root, runnerPath: reparseEntry.runnerPath }))
        .toThrow('R8 source path contains a symlink/reparse point: ' + entrySource)

      const escapedEntry = makeVirtualSourceFixture({ redirects: { [entrySource]: resolve(tmpdir(), 'grm-r8-outside-' + entrySource.replace(/[\\/]/g, '-')) } })
      expect(() => runner.verifyBatchImportR8Anchors({ fsImpl: escapedEntry.fsImpl, root: escapedEntry.root, runnerPath: escapedEntry.runnerPath }))
        .toThrow('R8 source realpath escaped or redirected: ' + entrySource)
    }

    const malformedHtml = makeVirtualSourceFixture({ sourceTexts: {
      'index.html': '<html><body><div id="app"></div><script type="module" src="/src/main.ts"></script><span>{{</span></body></html>',
    } })
    expect(() => runner.verifyBatchImportR8Anchors({ fsImpl: malformedHtml.fsImpl, root: malformedHtml.root, runnerPath: malformedHtml.runnerPath }))
      .toThrow('R8 HTML source parse failed: index.html')

    const malformedMain = makeVirtualSourceFixture({ sourceTexts: { 'src/main.ts': 'const = ;' } })
    expect(() => runner.verifyBatchImportR8Anchors({ fsImpl: malformedMain.fsImpl, root: malformedMain.root, runnerPath: malformedMain.runnerPath }))
      .toThrow('R8 TypeScript source parse failed: src/main.ts')
    const malformedVite = makeVirtualSourceFixture({ sourceTexts: { 'vite.config.js': 'const = ;' } })
    expect(() => runner.verifyBatchImportR8Anchors({ fsImpl: malformedVite.fsImpl, root: malformedVite.root, runnerPath: malformedVite.runnerPath }))
      .toThrow('R8 JavaScript source parse failed: vite.config.js')

    const coordinatorPath = runner.BATCH_IMPORT_R8_COORDINATOR_SOURCE_FILE
    const missingCoordinator = makeVirtualSourceFixture({ missingFiles: [coordinatorPath] })
    expect(() => runner.verifyBatchImportR8Anchors({ fsImpl: missingCoordinator.fsImpl, root: missingCoordinator.root, runnerPath: missingCoordinator.runnerPath }))
      .toThrow('R8 source file is missing: src/composables/useBatchImportCoordinator.ts')

    const malformedCoordinator = makeVirtualSourceFixture({ sourceTexts: { [coordinatorPath]: 'const = ;' } })
    expect(() => runner.verifyBatchImportR8Anchors({ fsImpl: malformedCoordinator.fsImpl, root: malformedCoordinator.root, runnerPath: malformedCoordinator.runnerPath }))
      .toThrow('R8 TypeScript source parse failed: src/composables/useBatchImportCoordinator.ts')

    const reparseCoordinator = makeVirtualSourceFixture({ reparseFiles: [coordinatorPath] })
    expect(() => runner.verifyBatchImportR8Anchors({ fsImpl: reparseCoordinator.fsImpl, root: reparseCoordinator.root, runnerPath: reparseCoordinator.runnerPath }))
      .toThrow('R8 source path contains a symlink/reparse point: src/composables/useBatchImportCoordinator.ts')

    const escapedCoordinator = makeVirtualSourceFixture({ redirects: { [coordinatorPath]: resolve(tmpdir(), 'grm-r8-outside-coordinator.ts') } })
    expect(() => runner.verifyBatchImportR8Anchors({ fsImpl: escapedCoordinator.fsImpl, root: escapedCoordinator.root, runnerPath: escapedCoordinator.runnerPath }))
      .toThrow('R8 source realpath escaped or redirected: src/composables/useBatchImportCoordinator.ts')
  })

  it('rejects disconnected entry events, wrong refs/providers, duplicate Hosts, and dead correct calls', () => {
    const navPath = 'src/components/app-shell/AppNavMenu.vue'
    const appPath = 'src/App.vue'
    const nav = fs.readFileSync(resolve(process.cwd(), navPath), 'utf8')
    const app = fs.readFileSync(resolve(process.cwd(), appPath), 'utf8')
    const hostTag = app.match(/<GlobalBatchImportHost[\s\S]*?\/>/)?.[0]
    expect(hostTag).toBeTruthy()
    const variants = [
      {
        sourceTexts: { [navPath]: replaceSourceFirst(nav, '@click="$emit(\'batch-import\')"', '@click="$emit(\'navigate\')"') },
        expected: 'R8 Nav collapsed entry is not an enabled real batch-import event button',
      },
      {
        sourceTexts: { [navPath]: replaceSourceExactlyOnce(nav, '<template v-if="!homeMenuExpanded">', '<template v-if="homeMenuExpanded">') },
        expected: 'R8 Nav collapsed and expanded entries must be distinct mutually exclusive branches',
      },
      {
        sourceTexts: { [navPath]: replaceSourceFirst(nav, '</template>', '<button type="button" data-nav-action="batch-import" @click="$emit(\'batch-import\')">fake</button>\n</template>') },
        expected: 'R8 Nav must declare two branch entries and one guarded global projection site',
      },
      {
        sourceTexts: { [navPath]: replaceSourceExactlyOnceInBranch(
          nav,
          '<template v-if="!homeMenuExpanded">',
          '</template>',
          'type="button"\n              class="grm-desktop-navigation__rail-item"',
          'type="button" disabled\n              class="grm-desktop-navigation__rail-item"',
        ) },
        expected: 'R8 Nav collapsed entry is not an enabled real batch-import event button',
      },
      {
        sourceTexts: { [appPath]: replaceSourceExactlyOnce(app, '@batch-import="openSidebarBatchImport"', '@batch-import="navigateTo"') },
        expected: 'R8 AppSidebar event is disconnected from openSidebarBatchImport',
      },
      {
        sourceTexts: { [appPath]: replaceSourceExactlyOnce(app, 'ref="globalBatchImportHost"', 'ref="otherHost"') },
        expected: 'R8 App must import, register, and mount one AppSidebar and one GlobalBatchImportHost',
      },
      {
        sourceTexts: { [appPath]: replaceSourceExactlyOnce(app, hostTag as string, (hostTag as string).replace(':pages="pages"', ':pages="[]"')) },
        expected: 'R8 App GlobalBatchImportHost provider binding is incorrect: pages',
      },
      {
        sourceTexts: { [appPath]: replaceSourceExactlyOnce(app, hostTag as string, (hostTag as string) + '\n' + (hostTag as string)) },
        expected: 'R8 App must import, register, and mount one AppSidebar and one GlobalBatchImportHost',
      },
      {
        sourceTexts: { [appPath]: replaceSourceExactlyOnce(app, hostTag as string, (hostTag as string) + '<div ref="globalBatchImportHost"></div>') },
        expected: 'R8 App must import, register, and mount one AppSidebar and one GlobalBatchImportHost',
      },
      {
        sourceTexts: { [appPath]: replaceSourceExactlyOnce(
          app,
          'openSidebarBatchImport() {\n      this.teardownNavigationOverlayFocus()\n      this.globalBatchImportHostRef()?.openBatchImport()',
          'openSidebarBatchImport() {\n      this.teardownNavigationOverlayFocus()\n      if (false) this.globalBatchImportHostRef()?.openBatchImport()',
        ) },
        expected: 'R8 App event/ref/provider path must reach the shared Host; workspace-start must reuse that Host',
      },
    ]
    for (const variant of variants) expectSourceContractRejection(variant.sourceTexts, variant.expected)
  })

  it('rejects an unguarded global duplicate action and a duplicated Host coordinator', () => {
    const navPath = 'src/components/app-shell/AppNavMenu.vue'
    const hostPath = 'src/components/app-shell/GlobalBatchImportHost.vue'
    const nav = fs.readFileSync(resolve(process.cwd(), navPath), 'utf8')
    const host = fs.readFileSync(resolve(process.cwd(), hostPath), 'utf8')
    const unguardedNav = replaceSourceExactlyOnce(nav, "group.key === 'resources' && item.action === 'batch-import'", "group.key === 'resources' && item.action !== 'batch-import'")
    const duplicatedCoordinator = replaceSourceExactlyOnce(host, 'const coordinator = useBatchImportCoordinator()', 'const coordinator = useBatchImportCoordinator()\nconst secondCoordinator = useBatchImportCoordinator()')
    expectSourceContractRejection({ [navPath]: unguardedNav }, 'R8 Nav global projection must keep the resources batch-import item hidden from duplicate-entry rendering')
    expectSourceContractRejection({ [hostPath]: duplicatedCoordinator }, 'R8 GlobalBatchImportHost must own one shared coordinator and expose the real import flow')
  })

  it('rejects caller-supplied anchor manifests on verification and launch-contract paths', () => {
    expect(() => runner.verifyBatchImportR8Anchors({ sourceAnchors: [] })).toThrow('source contract overrides are not permitted')
    expect(() => runner.verifyBatchImportR8Anchors({ sourceContracts: [] })).toThrow('source contract overrides are not permitted')
    expect(() => runner.verifyBatchImportR8Anchors({ sourceContractFiles: [] })).toThrow('source contract overrides are not permitted')
    expect(() => runner.verifyBatchImportR8Anchors({ protectedSourceContracts: [] })).toThrow('source contract overrides are not permitted')
    expect(() => runner.verifyBatchImportR8Anchors({ appAnchorProfiles: [] })).toThrow('source contract overrides are not permitted')
    expect(() => runner.verifyBatchImportR8Anchors({ uiSourceFiles: [] })).toThrow('source contract overrides are not permitted')
    expect(() => runner.verifyBatchImportR8Anchors({ sourceEvidence: {} })).toThrow('source contract overrides are not permitted')
    expect(() => runner.verifyBatchImportR8Anchors({ coordinatorSourceFile: 'src/other-coordinator.ts' }))
      .toThrow('source contract overrides are not permitted')
    expect(() => runner.verifyBatchImportR8Anchors({ entrySourceFiles: [] }))
      .toThrow('source contract overrides are not permitted')

    const roots = makeRoots()
    expect(() => runner.buildBatchImportR8LaunchContract(roots, {
      port: 49266,
      runnerMarkers: [],
    } as any)).toThrow('source overrides are not permitted')
    expect(() => runner.buildBatchImportR8LaunchContract(roots, {
      port: 49266,
      anchorOptions: { sourceAnchors: [] },
    } as any)).toThrow('source overrides are not permitted')
    expect(() => runner.buildBatchImportR8LaunchContract(roots, {
      port: 49266,
      sourceContracts: [],
    } as any)).toThrow('source overrides are not permitted')
    expect(() => runner.buildBatchImportR8LaunchContract(roots, {
      port: 49266,
      sourceContractFiles: [],
    } as any)).toThrow('source overrides are not permitted')
    expect(() => runner.buildBatchImportR8LaunchContract(roots, {
      port: 49266,
      protectedSourceContracts: [],
    } as any)).toThrow('source overrides are not permitted')
    expect(() => runner.buildBatchImportR8LaunchContract(roots, {
      port: 49266,
      coordinatorSourceFile: 'src/other-coordinator.ts',
    } as any)).toThrow('source overrides are not permitted')
    expect(() => runner.buildBatchImportR8LaunchContract(roots, {
      port: 49266,
      entrySourceFiles: [],
    } as any)).toThrow('source overrides are not permitted')
  })

  it('removes its unique owned root after post-mkdtemp setup failure and preserves the first error', () => {
    const ownedTempParent = fs.mkdtempSync(join(tmpdir(), 'grm-batch-import-cdp-r9-failure-parent-'))
    tempPathsToClean.push(ownedTempParent)
    const mutableFs = require('fs') as any
    const realMkdtempSync = mutableFs.mkdtempSync.bind(mutableFs)
    const realMkdirSync = mutableFs.mkdirSync.bind(mutableFs)
    const setupError = new Error('R9 controlled post-mkdtemp setup failure')
    let createdRoot: string | null = null

    const mkdtempSpy = vi.spyOn(mutableFs, 'mkdtempSync').mockImplementation((prefix: string, ...args: any[]) => {
      const result = realMkdtempSync(prefix, ...args)
      createdRoot = result
      return result
    })
    const mkdirSpy = vi.spyOn(mutableFs, 'mkdirSync').mockImplementation((directory: string, ...args: any[]) => {
      if (createdRoot && resolve(directory) === join(resolve(createdRoot), 'accept')) throw setupError
      return realMkdirSync(directory, ...args)
    })

    let observedError: unknown
    try {
      runner.createBatchImportR8Roots(ownedTempParent)
    } catch (error) {
      observedError = error
    } finally {
      mkdtempSpy.mockRestore()
      mkdirSpy.mockRestore()
    }

    expect(observedError).toBe(setupError)
    expect(createdRoot).not.toBeNull()
    expect(fs.existsSync(createdRoot as string)).toBe(false)
  })

  it('retains marker-verified cleanup for a successfully created owned root', () => {
    const ownedTempParent = fs.mkdtempSync(join(tmpdir(), 'grm-batch-import-cdp-r9-success-parent-'))
    tempPathsToClean.push(ownedTempParent)
    const roots = runner.createBatchImportR8Roots(ownedTempParent)

    expect(roots.cleanup()).toBe(true)
    expect(fs.existsSync(roots.tempRoot)).toBe(false)
    expect(roots.cleanup()).toBe(false)
  })

  it('creates fresh distinct roots and constructs explicit normal-GPU, non-smoke isolated launch arguments', () => {
    const roots = makeRoots()
    const contract = runner.buildBatchImportR8LaunchContract(roots, {
      port: 49266,
      env: {
        ELECTRON_RUN_AS_NODE: '1',
        electron_disable_gpu: '1',
        GRM_SMOKE_TEST: '1',
        NODE_OPTIONS: '--trace-warnings',
      },
    })

    expect(new Set([roots.acceptDir, roots.dataRoot, roots.profileRoot]).size).toBe(3)
    expect([roots.tempRoot, roots.acceptDir, roots.dataRoot, roots.profileRoot, roots.fixtureDir].every((item) => fs.statSync(item).isDirectory())).toBe(true)
    expect(contract.mode).toBe('contract-only-no-runtime')
    expect(contract.runtimeStarted).toBe(false)
    expect(contract.gpuMode).toBe('normal')
    expect(contract.smoke).toBe(false)
    expect(contract.launcherArgs).toContain('--dev')
    expect(contract.launcherArgs).not.toContain('--prod')
    expect(contract.launcherArgs).toContain('--temp-data')
    expect(contract.launcherArgs).toContain(roots.dataRoot)
    expect(contract.launcherArgs).toContain('--port')
    expect(contract.launcherArgs).toContain('5173')
    expect(contract.launcherArgs).toContain('--user-data-dir=' + roots.profileRoot)
    expect(contract.launcherArgs).toContain('--remote-debugging-port=49266')
    expect(contract.launcherArgs.some((arg) => /--smoke|--disable-gpu/.test(arg))).toBe(false)
    expect(contract.env.GRM_TEMP_DATA_ROOT).toBe(roots.dataRoot)
    expect(contract.env.GRM_SMOKE_TEST).toBe('0')
    expect(contract.env.GRM_BATCH_IMPORT_GPU_MODE).toBe('normal')
    expect(contract.env[runner.BATCH_IMPORT_R8_FLAG_ENV]).toBe('1')
    expect(contract.env[runner.BATCH_IMPORT_R8_FIXTURE_ENV]).toBe(roots.fixtureDir)
    expect(contract.env.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(contract.env.ELECTRON_DISABLE_GPU).toBeUndefined()
    expect(contract.env.electron_disable_gpu).toBeUndefined()
    expect(contract.env.NODE_OPTIONS).toContain('--trace-warnings')
    expect(contract.env.NODE_OPTIONS).toContain('--require "' + runner.BATCH_IMPORT_R8_PRELOAD + '"')
    expect(contract.viewport).toEqual({ width: 1100, height: 900, deviceScaleFactor: 1, mobile: false })
    expect(contract.expectedAppUrl).toBe('http://localhost:5173')
    expect(contract.expectedAppUrl).not.toContain('dist')
    expect(contract.sourceEvidence.navigation.selector).toBe('button[data-nav-action="batch-import"]')
    expect(contract.sourceEvidence.protectedSourceContracts).toHaveLength(5)
    expect(contract.sourceEvidence.protectedSourceContracts).toEqual(runner.BATCH_IMPORT_R8_SOURCE_CONTRACTS)
    expect(contract.sourceEvidence.app.hostCount).toBe(1)
    expect(contract.runnerEvidence).not.toHaveProperty('baselinePreimageSha256')
  })

  it('requires one exact Vite loopback CDP page and rejects file, dist, wrong-origin, wrong-port, absent, or duplicate targets', () => {
    const appUrl = 'http://localhost:5173'
    const page = {
      id: 'app-page-1',
      type: 'page',
      url: appUrl + '#/home',
      webSocketDebuggerUrl: 'ws://127.0.0.1:49266/devtools/page/app-page-1',
    }
    expect(runner.selectUniqueBatchImportR8PageTarget([page], appUrl)).toBe(page)
    const pathRoute = { ...page, id: 'app-page-path-route', url: appUrl + '/settings' }
    expect(runner.selectUniqueBatchImportR8PageTarget([pathRoute], appUrl)).toBe(pathRoute)
    expect(() => runner.selectUniqueBatchImportR8PageTarget([], appUrl)).toThrow('found=0')
    expect(() => runner.selectUniqueBatchImportR8PageTarget([page, { ...page, id: 'app-page-2', url: appUrl + '/settings' }], appUrl)).toThrow('found=2')

    const rejectedUrls = [
      pathToFileURL(join(process.cwd(), 'dist', 'index.html')).href,
      'http://localhost:5173/dist/index.html',
      'http://127.0.0.1:5173/#/home',
      'http://localhost:5174/#/home',
      'http://example.invalid:5173/#/home',
    ]
    for (const url of rejectedUrls) {
      expect(() => runner.selectUniqueBatchImportR8PageTarget([{ ...page, url }], appUrl), url).toThrow('found=0')
    }
    expect(() => runner.selectUniqueBatchImportR8PageTarget([page], pathToFileURL(join(process.cwd(), 'dist', 'index.html')).href))
      .toThrow('exact Vite dev loopback origin')
  })

  it('probes one visible enabled selector and enforces the import-step/selection state predicates', async () => {
    const queries: string[] = []
    const button = {
      innerText: '导入选中的 1 个资源',
      textContent: '导入选中的 1 个资源',
      disabled: false,
      getAttribute: () => null,
      getBoundingClientRect: () => ({ width: 48, height: 24 }),
      matches: () => false,
    }
    const document = {
      querySelectorAll(selector: string) {
        queries.push(selector)
        if (selector === '.batch-import__button--confirm') return [button]
        if (selector === runner.BATCH_IMPORT_R8_CONTROL_CONTRACT.selectors.stepBadge) return [{ textContent: '5' }]
        if (selector.includes(':checked')) return [{}]
        if (selector === runner.BATCH_IMPORT_R8_CONTROL_CONTRACT.selectors.confirmPanel) return [{}]
        return []
      },
    }
    const cdp = {
      evaluate: async (expression: string) => runInNewContext(expression, {
        document,
        getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
      }),
    }
    const facts = await runner.assertBatchImportR8SelectorState(cdp, '.batch-import__button--confirm', {
      visible: true,
      enabled: true,
      stepNumber: 5,
      minSelectedCandidates: 1,
      confirmPanelCount: 1,
    }) as { count: number; elements: Array<{ text: string }> }

    expect(facts.count).toBe(1)
    expect(facts.elements[0].text).toBe('导入选中的 1 个资源')
    expect(queries).toContain('.batch-import__button--confirm')
    expect(queries).toContain('.batch-import__file-list .batch-import__file-item input[type="checkbox"]:checked')
    expect(() => runner.buildBatchImportR8SelectorProbe('')).toThrow('bounded non-empty')

    const visibleElement = {
      tagName: 'BUTTON',
      nodeType: 1,
      hidden: false,
      innerText: '游戏',
      textContent: '游戏',
      disabled: false,
      parentElement: null,
      getAttribute: (name: string) => name === 'data-nav-action' ? 'batch-import' : null,
      getBoundingClientRect: () => ({ width: 48, height: 24, left: 0, top: 0, right: 48, bottom: 24 }),
    }
    const targetDocument = {
      querySelectorAll(selector: string) {
        if (selector === runner.BATCH_IMPORT_R8_CONTROL_CONTRACT.entry.selector) return [visibleElement]
        if (selector === runner.BATCH_IMPORT_R8_CONTROL_CONTRACT.selectors.targetOption) return [visibleElement]
        return []
      },
    }
    const targetCdp = {
      evaluate: async (expression: string) => runInNewContext(expression, {
        document: targetDocument,
        window: { innerWidth: 1100, innerHeight: 900 },
        getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
      }),
    }
    expect(await runner.assertBatchImportR8UniqueEntry(targetCdp)).toMatchObject({ count: 1, elements: [{ tagName: 'BUTTON', action: 'batch-import', visible: true, disabled: false }] })
    expect(runner.BATCH_IMPORT_R8_CONTROL_CONTRACT.entry.selector).toBe('button[data-nav-action="batch-import"]')
    expect(await runner.assertBatchImportR8TargetOption(targetCdp, ' 游戏 ')).toMatchObject({ count: 1 })
    await expect(runner.assertBatchImportR8TargetOption(targetCdp, '')).rejects.toThrow('explicit and non-empty')
    const duplicateTargetCdp = {
      evaluate: async (expression: string) => runInNewContext(expression, {
        document: { querySelectorAll: (selector: string) => selector === runner.BATCH_IMPORT_R8_CONTROL_CONTRACT.entry.selector ? [visibleElement, visibleElement] : [visibleElement, visibleElement] },
        window: { innerWidth: 1100, innerHeight: 900 },
        getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
      }),
    }
    await expect(runner.assertBatchImportR8TargetOption(duplicateTargetCdp, '游戏')).rejects.toThrow('count mismatch')
    const duplicateEntryCdp = {
      evaluate: async (expression: string) => runInNewContext(expression, {
        document: { querySelectorAll: () => [visibleElement, visibleElement] },
        window: { innerWidth: 1100, innerHeight: 900 },
        getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
      }),
    }
    await expect(runner.assertBatchImportR8UniqueEntry(duplicateEntryCdp)).rejects.toThrow('count mismatch')

    const entryCdpFor = (elements: unknown[]) => ({
      evaluate: async (expression: string) => runInNewContext(expression, {
        document: { querySelectorAll: () => elements },
        window: { innerWidth: 1100, innerHeight: 900 },
        getComputedStyle: (element: { hidden?: boolean }) => ({ display: element.hidden ? 'none' : 'block', visibility: 'visible', opacity: '1' }),
      }),
    })
    const hiddenElement = { ...visibleElement, hidden: true, getBoundingClientRect: () => ({ width: 0, height: 0, left: 0, top: 0, right: 0, bottom: 0 }) }
    const disabledElement = { ...visibleElement, disabled: true }
    const fakeNonButton = { ...visibleElement, tagName: 'DIV' }
    await expect(runner.assertBatchImportR8UniqueEntry(entryCdpFor([]))).rejects.toThrow('count mismatch')
    await expect(runner.assertBatchImportR8UniqueEntry(entryCdpFor([hiddenElement]))).rejects.toThrow('not uniquely visible')
    await expect(runner.assertBatchImportR8UniqueEntry(entryCdpFor([disabledElement]))).rejects.toThrow('not uniquely enabled')
    await expect(runner.assertBatchImportR8UniqueEntry(entryCdpFor([fakeNonButton]))).rejects.toThrow('current batch-import action button')
    await expect(runner.assertBatchImportR8UniqueEntry({
      evaluate: async () => ({ count: 1, elements: [{ tagName: 'BUTTON', action: 'batch-import', visible: true }] }),
    })).rejects.toThrow('not uniquely enabled')

    const duplicateCdp = { evaluate: async () => ({ count: 2, elements: [{ visible: true, disabled: false }, { visible: true, disabled: false }] }) }
    await expect(runner.assertBatchImportR8SelectorState(duplicateCdp, '.batch-import__button--confirm', { visible: true })).rejects.toThrow('count mismatch')
  })

  it('sets the fixed viewport and rejects a mismatched readback before any following action', async () => {
    const sent: Array<{ method: string; params: unknown }> = []
    const goodCdp = {
      send: async (method: string, params: unknown) => { sent.push({ method, params }); return {} },
      evaluate: async () => ({ width: 1100, height: 900, deviceScaleFactor: 1 }),
    }
    expect(await runner.setAndReadBatchImportR8Viewport(goodCdp)).toEqual({ width: 1100, height: 900, deviceScaleFactor: 1 })
    expect(sent).toEqual([{ method: 'Emulation.setDeviceMetricsOverride', params: { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false } }])
    const badCdp = { ...goodCdp, evaluate: async () => ({ width: 800, height: 900, deviceScaleFactor: 1 }) }
    await expect(runner.setAndReadBatchImportR8Viewport(badCdp)).rejects.toThrow('readback mismatch')
  })

  it('stops at the first failed predicate, attempts one screenshot, writes evidence, then cleans up', async () => {
    const events: string[] = []
    const laterAction = vi.fn(() => { events.push('later-action') })
    const steps = makeSequenceSteps({
      'unique-page-target': {
        check: () => { events.push('check-first'); return { ok: false } },
        action: () => { events.push('first-action') },
      },
      'fixed-viewport': { action: laterAction },
    })
    const result = await runner.runBatchImportR8Sequence({
      steps,
      captureFailureScreenshot: () => { events.push('screenshot'); throw new Error('controlled screenshot failure') },
      writeEvidence: (record) => { events.push('evidence'); expect(record.cleanupPending).toBe(true) },
      cleanupOwnedProcesses: () => { events.push('cleanup') },
    })

    expect(result.ok).toBe(false)
    expect(result.failure).toContain('predicate failed')
    expect(result.finalConfirmationCount).toBe(0)
    expect(result.screenshotAttemptCount).toBe(1)
    expect(result.screenshotResult).toMatchObject({ ok: false, error: 'controlled screenshot failure' })
    expect(result.evidenceWrittenBeforeCleanup).toBe(true)
    expect(result.cleanupCompleted).toBe(true)
    expect(laterAction).not.toHaveBeenCalled()
    expect(events).toEqual(['check-first', 'screenshot', 'evidence', 'cleanup'])
  })

  it('allows one final confirmation only and records successful evidence before cleanup', async () => {
    const events: string[] = []
    const result = await runner.runBatchImportR8Sequence({
      steps: makeSequenceSteps({
        'final-confirmation': { check: () => ({ ok: true }), action: () => { events.push('one-confirm'); return { ok: true } } },
        'summary-state': { check: () => { events.push('summary-check'); return true }, action: () => events.push('summary-action') },
      }),
      captureFailureScreenshot: () => { events.push('screenshot'); return { ok: true } },
      writeEvidence: () => { events.push('evidence') },
      cleanupOwnedProcesses: () => { events.push('cleanup') },
    })
    expect(result).toMatchObject({ ok: true, failure: null, finalConfirmationCount: 1, screenshotAttemptCount: 0, evidenceWrittenBeforeCleanup: true, cleanupCompleted: true })
    expect(events).toEqual(['one-confirm', 'summary-check', 'summary-action', 'evidence', 'cleanup'])

    const doubleConfirmAction = vi.fn(() => true)
    const doubleConfirmCheck = vi.fn(() => true)
    const duplicateScreenshot = vi.fn(async () => ({ ok: true }))
    const duplicate = await runner.runBatchImportR8Sequence({
      steps: makeSequenceSteps({
        'summary-state': { check: doubleConfirmCheck, action: doubleConfirmAction, finalConfirmation: true },
      }),
      captureFailureScreenshot: duplicateScreenshot,
      writeEvidence: vi.fn(),
      cleanupOwnedProcesses: vi.fn(),
    })
    expect(duplicate.failure).toContain('one final confirmation')
    expect(duplicate.finalConfirmationCount).toBe(0)
    expect(duplicate.screenshotAttemptCount).toBe(1)
    expect(duplicateScreenshot).toHaveBeenCalledTimes(1)
    expect(doubleConfirmCheck).not.toHaveBeenCalled()
    expect(doubleConfirmAction).not.toHaveBeenCalled()

    const incompleteAction = vi.fn(() => true)
    const incomplete = await runner.runBatchImportR8Sequence({
      steps: makeSequenceSteps().slice(1).map((step) => ({ ...step, action: incompleteAction })),
      captureFailureScreenshot: vi.fn(async () => ({ ok: true })),
      writeEvidence: vi.fn(),
      cleanupOwnedProcesses: vi.fn(),
    })
    expect(incomplete.failure).toContain('ordered control contract')
    expect(incompleteAction).not.toHaveBeenCalled()
  })

  it('terminates only a registered owned PID, once; a forged handle is rejected', () => {
    const child = { pid: 43127, exitCode: null, signalCode: null, killed: false }
    const owned = runner.registerBatchImportR8OwnedChild(child)
    const killedPids: number[] = []
    expect(runner.cleanupBatchImportR8OwnedChild(owned, (pid) => killedPids.push(pid))).toMatchObject({ pid: 43127, terminationRequested: true })
    expect(runner.cleanupBatchImportR8OwnedChild(owned, (pid) => killedPids.push(pid))).toMatchObject({ pid: 43127, terminationRequested: false, alreadyHandled: true })
    expect(killedPids).toEqual([43127])
    expect(() => runner.cleanupBatchImportR8OwnedChild({ pid: 43127 }, (pid) => killedPids.push(pid))).toThrow('unowned')
    expect(killedPids).toEqual([43127])

    const alreadyExited = runner.registerBatchImportR8OwnedChild({ pid: 43128, exitCode: 0, signalCode: null })
    expect(runner.cleanupBatchImportR8OwnedChild(alreadyExited, (pid) => killedPids.push(pid))).toMatchObject({ alreadyExited: true, terminationRequested: false })
    const signalSentButStillRunning = runner.registerBatchImportR8OwnedChild({ pid: 43129, exitCode: null, signalCode: null, killed: true })
    expect(runner.cleanupBatchImportR8OwnedChild(signalSentButStillRunning, (pid) => killedPids.push(pid))).toMatchObject({ pid: 43129, terminationRequested: true })
    expect(killedPids).toEqual([43127, 43129])
  })
})
