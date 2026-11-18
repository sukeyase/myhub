'use strict'

// Round 23 R15: default-off, dedicated driver for the isolated R8 batch-import flow.
// The imported R8 runner remains the sole owner of source contracts, roots, launch arguments,
// selectors, viewport, ordered steps, sequence semantics and registered-child handles.

const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { createRequire } = require('node:module')

const PROJECT_ROOT = path.resolve(__dirname, '..')
const SESSION_WORKSPACE_ROOT = path.resolve(PROJECT_ROOT, '..', '.grm-workspaces')
const RUNNER_PATH = path.join(__dirname, 'round23-electron-accept.cjs')
const PRELOAD_PATH = path.join(__dirname, 'round23-batch-import-dialog-fixture-preload.cjs')
const FOCUSED_SPEC_PATH = path.join(PROJECT_ROOT, 'src', 'tests', 'round23-batch-import-cdp-runtime-driver.spec.ts')
const requireFromRunner = createRequire(RUNNER_PATH)
const R8 = requireFromRunner(RUNNER_PATH)
const R8_PRELOAD = requireFromRunner(PRELOAD_PATH)

const RUNTIME_FLAG = '--run-r8-cdp-import'
const SESSION_ROOT_FLAG = '--session-root'
const COMPILE_ONLY_FLAG = '--compile-only'
const LAUNCHER_OUTPUT_TAIL_MAX_BYTES = 8192
const CREDENTIAL_ENV_NAME_PATTERN = /pass(?:word|wd)?|token|secret|api[_-]?key|access[_-]?key|private[_-]?key|auth|cookie|credential|bearer/i
const SESSION_MARKER = '.grm-batch-import-cdp-r15-session.json'
const EVIDENCE_FILE = 'execution-evidence.json'
const CLEANUP_EVIDENCE_FILE = 'cleanup-evidence.json'
const FAILURE_SCREENSHOT_FILE = 'failure.png'
const VITE_PORT = 5173
const CDP_PORT = 49266
const DEV_ORIGIN = 'http://localhost:5173'
const LOOPBACK_CDP_HOSTS = Object.freeze(['localhost', '127.0.0.1', '::1'])
const FORBIDDEN_ENVIRONMENT = Object.freeze([
  'NODE_OPTIONS', 'GRM_DEV_SERVER_BIN', 'GRM_ELECTRON_BIN',
  'ELECTRON_RUN_AS_NODE', 'ELECTRON_DISABLE_GPU', 'GRM_SMOKE_TEST',
])

const PRIVATE_SOURCE_CONTENTS = new WeakMap()

const FIXTURE_FILES = Object.freeze([
  Object.freeze({ name: 'r8-novel-a.txt', content: 'Round 23 R8 isolated novel fixture A.\n' }),
  Object.freeze({ name: 'r8-novel-b.txt', content: 'Round 23 R8 isolated novel fixture B.\n' }),
  Object.freeze({ name: 'r8-novel-c.txt', content: 'Round 23 R8 isolated novel fixture C.\n' }),
])

function isWindows(platform = process.platform) { return platform === 'win32' }

function normalizePathForCompare(value, platform = process.platform) {
  const resolved = path.resolve(value).replace(/[\\/]+/g, path.sep)
  return isWindows(platform) ? resolved.toLowerCase() : resolved
}

function isStrictlyWithin(parentPath, candidatePath, platform = process.platform) {
  const relative = path.relative(path.resolve(parentPath), path.resolve(candidatePath))
  const normalized = isWindows(platform) ? relative.toLowerCase() : relative
  return normalized !== '' && normalized !== '..' && !normalized.startsWith('..' + path.sep) && !path.isAbsolute(relative)
}

function samePath(left, right, platform = process.platform) {
  return normalizePathForCompare(left, platform) === normalizePathForCompare(right, platform)
}

function isReparsePoint(stat) {
  if (!stat) return false
  if (typeof stat.isSymbolicLink === 'function' && stat.isSymbolicLink()) return true
  const attributes = stat.attributes
  if (typeof attributes === 'number' && (attributes & 0x400) !== 0) return true
  return Array.isArray(attributes) && attributes.some((attribute) => String(attribute).toLowerCase() === 'reparsepoint')
}

function sha256(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex').toUpperCase() }

function getRunnerApi(api = R8) {
  const required = [
    'verifyBatchImportR8Anchors', 'createBatchImportR8Roots', 'verifyBatchImportR8Roots',
    'buildBatchImportR8LaunchContract', 'selectUniqueBatchImportR8PageTarget',
    'buildBatchImportR8SelectorProbe', 'assertBatchImportR8Facts',
    'assertBatchImportR8SelectorState', 'assertBatchImportR8UniqueEntry',
    'assertBatchImportR8TargetOption', 'setAndReadBatchImportR8Viewport',
    'runBatchImportR8Sequence', 'registerBatchImportR8OwnedChild',
    'cleanupBatchImportR8OwnedChild',
  ]
  for (const key of required) if (typeof api[key] !== 'function') throw new Error('R8 runner export is missing: ' + key)
  if (!Array.isArray(api.BATCH_IMPORT_R8_SOURCE_CONTRACTS) || api.BATCH_IMPORT_R8_SOURCE_CONTRACTS.length !== 5) {
    throw new Error('R8 runner source contract list is incomplete')
  }
  if (!api.BATCH_IMPORT_R8_CONTROL_CONTRACT || !Array.isArray(api.BATCH_IMPORT_R8_CONTROL_CONTRACT.orderedSteps)) {
    throw new Error('R8 runner control contract is missing')
  }
  const steps = api.BATCH_IMPORT_R8_CONTROL_CONTRACT.orderedSteps
  if (steps.filter((step) => step === 'final-confirmation').length !== 1 || steps[steps.length - 2] !== 'final-confirmation') {
    throw new Error('R8 runner control contract final-confirmation position is not accepted')
  }
  return api
}

function sourceRealpath(fsImpl, filePath) {
  const realpath = fsImpl.realpathSync && fsImpl.realpathSync.native
    ? fsImpl.realpathSync.native
    : fsImpl.realpathSync
  if (typeof realpath !== 'function') throw new Error('R15 source filesystem must provide realpathSync')
  return path.resolve(realpath(filePath))
}

function assertRegularSourceFile(filePath, expectedRoot, fsImpl = fs, platform = process.platform) {
  const absolutePath = path.resolve(filePath)
  const rootPath = path.resolve(expectedRoot)
  if (!isStrictlyWithin(rootPath, absolutePath, platform)) throw new Error('R15 source path escaped the fixed project root')
  const stat = fsImpl.lstatSync(absolutePath)
  if (isReparsePoint(stat) || !stat.isFile()) throw new Error('R15 source anchor is not a regular file: ' + path.basename(absolutePath))
  const realPath = sourceRealpath(fsImpl, absolutePath)
  if (!samePath(realPath, absolutePath, platform) || !isStrictlyWithin(rootPath, realPath, platform)) {
    throw new Error('R15 source anchor realpath escaped the project: ' + path.basename(absolutePath))
  }
  return absolutePath
}

function validateRelativeSourcePath(relativePath) {
  if (typeof relativePath !== 'string' || !relativePath || path.isAbsolute(relativePath) ||
      relativePath.split(/[\\/]/).some((part) => !part || part === '.' || part === '..')) {
    throw new Error('R15 source path is not a fixed relative file: ' + String(relativePath))
  }
  return relativePath
}

function collectOrdinarySourcePaths(runnerApi, runnerEvidence) {
  const uiFiles = runnerApi.BATCH_IMPORT_R8_UI_SOURCE_FILES
  const coordinatorFile = runnerApi.BATCH_IMPORT_R8_COORDINATOR_SOURCE_FILE
  const entryFiles = runnerApi.BATCH_IMPORT_R8_ENTRY_SOURCE_FILES
  const contracts = runnerApi.BATCH_IMPORT_R8_SOURCE_CONTRACTS
  if (!Array.isArray(uiFiles) || typeof coordinatorFile !== 'string' || !Array.isArray(entryFiles) ||
      !Array.isArray(contracts) || contracts.length !== 5 || contracts.some((contract) => !contract || typeof contract.file !== 'string') ||
      !runnerEvidence || typeof runnerEvidence.file !== 'string') {
    throw new Error('R15 current R8 source identity API is incomplete')
  }
  const paths = [runnerEvidence.file, ...contracts.map((contract) => contract.file), ...uiFiles, coordinatorFile, ...entryFiles]
  paths.forEach(validateRelativeSourcePath)
  if (new Set(paths).size !== paths.length) throw new Error('R15 current R8 source identity list contains duplicates')
  return Object.freeze(paths.slice())
}

function readOrdinarySourceContents(rootPath, relativePath, fsImpl, platform) {
  validateRelativeSourcePath(relativePath)
  const filePath = path.resolve(rootPath, relativePath)
  assertRegularSourceFile(filePath, rootPath, fsImpl, platform)
  return String(fsImpl.readFileSync(filePath, 'utf8'))
}

function captureOrdinarySourceContents(rootPath, relativePaths, fsImpl, platform) {
  return Object.freeze(relativePaths.map((file) => Object.freeze({
    file,
    content: readOrdinarySourceContents(rootPath, file, fsImpl, platform),
  })))
}

function sameOrdinarySourceContents(left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

function verifySourceSnapshot(options = {}) {
  const fsImpl = options.fsImpl || fs
  const runnerApi = getRunnerApi(options.runnerApi || R8)
  const platform = options.platform || process.platform
  const projectRoot = path.resolve(options.projectRoot || PROJECT_ROOT)
  const runnerPath = path.resolve(projectRoot, 'scripts', 'round23-electron-accept.cjs')
  const focusedSpecPath = path.resolve(projectRoot, 'src', 'tests', 'round23-batch-import-cdp-runtime-driver.spec.ts')
  if (!samePath(projectRoot, PROJECT_ROOT, platform)) throw new Error('R15 project root is not the fixed project root')
  const rootReal = sourceRealpath(fsImpl, projectRoot)
  if (!samePath(rootReal, projectRoot, platform)) throw new Error('R15 project root re-resolved')
  assertRegularSourceFile(focusedSpecPath, rootReal, fsImpl, platform)

  const runnerRelative = path.relative(rootReal, runnerPath).replace(/\\/g, '/')
  const ordinarySourcePaths = collectOrdinarySourcePaths(runnerApi, { file: runnerRelative }).slice()
  const focusedSpecRelative = path.relative(rootReal, focusedSpecPath).replace(/\\/g, '/')
  validateRelativeSourcePath(focusedSpecRelative)
  if (ordinarySourcePaths.includes(focusedSpecRelative)) {
    throw new Error('R15 focused spec duplicates a current R8 source identity')
  }
  ordinarySourcePaths.push(focusedSpecRelative)
  const sourceContentsBefore = captureOrdinarySourceContents(rootReal, ordinarySourcePaths, fsImpl, platform)
  const helper = runnerApi.verifyBatchImportR8Anchors({ root: rootReal, runnerPath, fsImpl })
  if (!helper || !helper.sourceEvidence || !helper.runner || helper.runner.file !== runnerRelative) {
    throw new Error('R15 current R8 source evidence is incomplete')
  }
  const sourceContentsAfter = captureOrdinarySourceContents(rootReal, ordinarySourcePaths, fsImpl, platform)
  if (!sameOrdinarySourceContents(sourceContentsBefore, sourceContentsAfter)) {
    throw new Error('R15 ordinary source changed during qualification')
  }

  const contract = runnerApi.BATCH_IMPORT_R8_CONTROL_CONTRACT
  const snapshot = Object.freeze({
    sourceEvidence: helper.sourceEvidence,
    runnerEvidence: helper.runner,
    contractId: contract.id,
    contractVersion: contract.version,
    orderedSteps: Object.freeze(contract.orderedSteps.slice()),
  })
  PRIVATE_SOURCE_CONTENTS.set(snapshot, sourceContentsAfter)
  return snapshot
}

function assertSameSourceSnapshot(expected, actual) {
  if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error('R15 source changed before launcher spawn')
  const expectedContents = expected && typeof expected === 'object' ? PRIVATE_SOURCE_CONTENTS.get(expected) : undefined
  const actualContents = actual && typeof actual === 'object' ? PRIVATE_SOURCE_CONTENTS.get(actual) : undefined
  if ((expectedContents || actualContents) && (!expectedContents || !actualContents ||
      !sameOrdinarySourceContents(expectedContents, actualContents))) {
    throw new Error('R15 ordinary source content changed before launcher spawn')
  }
}

function projectSourceEvidence(sourceSnapshot) {
  if (!sourceSnapshot || typeof sourceSnapshot !== 'object') return null
  const projected = {}
  if (sourceSnapshot.sourceEvidence !== undefined) {
    const record = (value, name) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('R15 current source evidence shape is incomplete: ' + name)
      }
      return value
    }
    const string = (value, name) => {
      if (typeof value !== 'string') throw new Error('R15 current source evidence shape is incomplete: ' + name)
      return value
    }
    const integer = (value, name) => {
      if (!Number.isSafeInteger(value)) throw new Error('R15 current source evidence shape is incomplete: ' + name)
      return value
    }
    const boolean = (value, name) => {
      if (typeof value !== 'boolean') throw new Error('R15 current source evidence shape is incomplete: ' + name)
      return value
    }
    const evidence = record(sourceSnapshot.sourceEvidence, 'root')
    if (evidence.contract !== 'round23-batch-import-source-qualification' || evidence.version !== 2) {
      throw new Error('R15 current source evidence contract is not recognized')
    }
    const sourceContracts = evidence.protectedSourceContracts
    const expectedSourceContracts = R8.BATCH_IMPORT_R8_SOURCE_CONTRACTS
    if (!Array.isArray(sourceContracts) || sourceContracts.length !== 5 || !Array.isArray(expectedSourceContracts) ||
        expectedSourceContracts.length !== 5) {
      throw new Error('R15 current source evidence contracts are incomplete')
    }
    const projectedSourceContracts = sourceContracts.map((contract, index) => {
      const item = record(contract, 'protectedSourceContracts[' + index + ']')
      const expected = expectedSourceContracts[index]
      if (!expected || string(item.file, 'protectedSourceContracts[' + index + '].file') !== expected.file ||
          string(item.contractId, 'protectedSourceContracts[' + index + '].contractId') !== expected.contractId ||
          integer(item.version, 'protectedSourceContracts[' + index + '].version') !== expected.version ||
          !Array.isArray(item.checks) || JSON.stringify(item.checks) !== JSON.stringify(expected.checks)) {
        throw new Error('R15 current source evidence contract is not recognized: ' + index)
      }
      item.checks.forEach((check, checkIndex) => string(check, 'protectedSourceContracts[' + index + '].checks[' + checkIndex + ']'))
      return {
        file: expected.file,
        contractId: expected.contractId,
        version: expected.version,
        checks: expected.checks.slice(),
      }
    })
    if (JSON.stringify(sourceContracts.map((contract) => contract.file)) !==
        JSON.stringify(expectedSourceContracts.map((contract) => contract.file))) {
      throw new Error('R15 current source evidence contract order is not recognized')
    }
    const navigation = record(evidence.navigation, 'navigation')
    if (!Array.isArray(navigation.branches) || navigation.branches.length !== 2) {
      throw new Error('R15 current source evidence navigation branches are incomplete')
    }
    const sidebar = record(evidence.sidebar, 'sidebar')
    const app = record(evidence.app, 'app')
    const providerBindings = record(app.providerBindings, 'app.providerBindings')
    const host = record(evidence.host, 'host')
    const coordinator = record(evidence.coordinator, 'coordinator')
    const publicAliases = record(coordinator.publicAliases, 'coordinator.publicAliases')
    const entry = record(evidence.entry, 'entry')
    const html = record(entry.html, 'entry.html')
    const main = record(entry.main, 'entry.main')
    const vite = record(entry.vite, 'entry.vite')
    const inputs = record(vite.inputs, 'entry.vite.inputs')
    const server = record(vite.server, 'entry.vite.server')
    const profile = vite.profile
    const cacheDirExpression = vite.cacheDirExpression
    const serverPort = integer(server.port, 'entry.vite.server.port')
    const serverHost = string(server.host, 'entry.vite.server.host')
    const serverStrictPort = boolean(server.strictPort, 'entry.vite.server.strictPort')
    const serverOpen = boolean(server.open, 'entry.vite.server.open')
    const approvedProfile = profile === 'product' || profile === 'owned'
    const expectedCacheDirExpression = profile === 'product' ? null : "resolve(__dirname, '../vite-cache')"
    const expectedHost = profile === 'product' ? '0.0.0.0' : '127.0.0.1'
    const expectedStrictPort = profile === 'owned'
    if (!approvedProfile || cacheDirExpression !== expectedCacheDirExpression || serverPort !== 5173 ||
        serverHost !== expectedHost || serverStrictPort !== expectedStrictPort || serverOpen !== false) {
      throw new Error('R15 current source evidence Vite profile is not recognized')
    }
    projected.sourceEvidence = {
      contract: evidence.contract,
      version: evidence.version,
      protectedSourceContracts: projectedSourceContracts,
      navigation: {
        file: string(navigation.file, 'navigation.file'),
        selector: string(navigation.selector, 'navigation.selector'),
        sourceCandidateSites: integer(navigation.sourceCandidateSites, 'navigation.sourceCandidateSites'),
        branches: navigation.branches.map((branch, index) => {
          const item = record(branch, 'navigation.branches[' + index + ']')
          return {
            name: string(item.name, 'navigation.branches[' + index + '].name'),
            line: integer(item.line, 'navigation.branches[' + index + '].line'),
            event: string(item.event, 'navigation.branches[' + index + '].event'),
          }
        }),
        guardedGlobalProjection: boolean(navigation.guardedGlobalProjection, 'navigation.guardedGlobalProjection'),
      },
      sidebar: {
        file: string(sidebar.file, 'sidebar.file'),
        child: string(sidebar.child, 'sidebar.child'),
        event: string(sidebar.event, 'sidebar.event'),
      },
      app: {
        file: string(app.file, 'app.file'),
        sidebarEvent: string(app.sidebarEvent, 'app.sidebarEvent'),
        hostRef: string(app.hostRef, 'app.hostRef'),
        hostCount: integer(app.hostCount, 'app.hostCount'),
        providerBindings: {
          pages: string(providerBindings.pages, 'app.providerBindings.pages'),
          registryCategories: string(providerBindings.registryCategories, 'app.providerBindings.registryCategories'),
          navigateTo: string(providerBindings.navigateTo, 'app.providerBindings.navigateTo'),
        },
        workspaceStartSharesHost: boolean(app.workspaceStartSharesHost, 'app.workspaceStartSharesHost'),
        appCoordinatorUsesSharedComposable: boolean(app.appCoordinatorUsesSharedComposable, 'app.appCoordinatorUsesSharedComposable'),
      },
      host: {
        file: string(host.file, 'host.file'),
        componentCount: integer(host.componentCount, 'host.componentCount'),
        coordinatorCalls: integer(host.coordinatorCalls, 'host.coordinatorCalls'),
        exposedMethod: string(host.exposedMethod, 'host.exposedMethod'),
        globalOpen: string(host.globalOpen, 'host.globalOpen'),
        targetSelection: string(host.targetSelection, 'host.targetSelection'),
        sharedConfirm: string(host.sharedConfirm, 'host.sharedConfirm'),
        nameProjection: string(host.nameProjection, 'host.nameProjection'),
        focusRefHandoff: string(host.focusRefHandoff, 'host.focusRefHandoff'),
      },
      coordinator: {
        file: string(coordinator.file, 'coordinator.file'),
        provider: string(coordinator.provider, 'coordinator.provider'),
        publicAliases: {
          openForResourcePage: string(publicAliases.openForResourcePage, 'coordinator.publicAliases.openForResourcePage'),
          openFromGlobal: string(publicAliases.openFromGlobal, 'coordinator.publicAliases.openFromGlobal'),
          onTargetPageSelected: string(publicAliases.onTargetPageSelected, 'coordinator.publicAliases.onTargetPageSelected'),
          confirm: string(publicAliases.confirm, 'coordinator.publicAliases.confirm'),
        },
        confirmExecution: string(coordinator.confirmExecution, 'coordinator.confirmExecution'),
        confirmCleanup: string(coordinator.confirmCleanup, 'coordinator.confirmCleanup'),
      },
      entry: {
        html: {
          file: string(html.file, 'entry.html.file'),
          mount: string(html.mount, 'entry.html.mount'),
          module: string(html.module, 'entry.html.module'),
          executableScriptCount: integer(html.executableScriptCount, 'entry.html.executableScriptCount'),
        },
        main: {
          file: string(main.file, 'entry.main.file'),
          flow: string(main.flow, 'entry.main.flow'),
          initCallCount: integer(main.initCallCount, 'entry.main.initCallCount'),
        },
        vite: {
          file: string(vite.file, 'entry.vite.file'),
          vuePlugin: string(vite.vuePlugin, 'entry.vite.vuePlugin'),
          profile,
          base: string(vite.base, 'entry.vite.base'),
          publicDir: string(vite.publicDir, 'entry.vite.publicDir'),
          inputs: {
            main: string(inputs.main, 'entry.vite.inputs.main'),
            pet: string(inputs.pet, 'entry.vite.inputs.pet'),
            videoPlayer: string(inputs.videoPlayer, 'entry.vite.inputs.videoPlayer'),
          },
          cacheDirExpression,
          server: {
            port: serverPort,
            host: serverHost,
            strictPort: serverStrictPort,
            open: serverOpen,
          },
        },
      },
    }
  }
  if (sourceSnapshot.runnerEvidence && typeof sourceSnapshot.runnerEvidence === 'object') {
    const runner = sourceSnapshot.runnerEvidence
    projected.runnerEvidence = {
      file: runner.file,
      contractVersion: runner.contractVersion,
      markers: Array.isArray(runner.markers) ? runner.markers.slice() : [],
    }
  }
  if (typeof sourceSnapshot.contractId === 'string') projected.contractId = sourceSnapshot.contractId
  if (Number.isSafeInteger(sourceSnapshot.contractVersion)) projected.contractVersion = sourceSnapshot.contractVersion
  if (Array.isArray(sourceSnapshot.orderedSteps)) projected.orderedSteps = sourceSnapshot.orderedSteps.slice()
  return Object.keys(projected).length ? Object.freeze(projected) : null
}

function assertCleanEnvironment(env) {
  if (!env || typeof env !== 'object') throw new Error('R15 child environment must be an object')
  const values = new Map(Object.keys(env).map((key) => [key.toUpperCase(), env[key]]))
  for (const name of FORBIDDEN_ENVIRONMENT) {
    const value = values.get(name)
    if (value !== undefined && String(value).trim() !== '') throw new Error('R15 refuses non-empty ambient ' + name)
  }
  if (String(values.get('GRM_FORCE_PRODUCTION') || '').trim() === '1') {
    throw new Error('R15 refuses ambient GRM_FORCE_PRODUCTION=1 because the launcher must load current Vite source')
  }
  return true
}

function assertNoReparsePoints(absolutePath, fsImpl = fs, platform = process.platform) {
  const resolved = path.resolve(absolutePath)
  const parsedRoot = path.parse(resolved).root
  let current = parsedRoot
  const segments = resolved.slice(parsedRoot.length).split(path.sep).filter(Boolean)
  const visited = [current]
  for (const segment of segments) {
    current = path.join(current, segment)
    visited.push(current)
  }
  for (const item of visited) {
    let stat
    try { stat = fsImpl.lstatSync(item) }
    catch (error) {
      if (error && error.code === 'ENOENT') continue
      throw error
    }
    if (isReparsePoint(stat)) throw new Error('R18 refuses a reparse/symlink path component: ' + item)
  }
  return resolved
}

function resolveSessionWorkspaceRoot(projectRoot, options = {}, platform = process.platform) {
  const expectedRoot = samePath(projectRoot, PROJECT_ROOT, platform)
    ? SESSION_WORKSPACE_ROOT
    : path.resolve(projectRoot, '..', '.grm-workspaces')
  if (options.sessionWorkspaceRoot === undefined) return expectedRoot
  const injectedRoot = options.sessionWorkspaceRoot
  if (typeof injectedRoot !== 'string' || !injectedRoot.trim() || !path.isAbsolute(injectedRoot) || path.normalize(injectedRoot) !== injectedRoot) {
    throw new Error('R18 injected session workspace must be an explicit normalized absolute path')
  }
  if (!samePath(path.resolve(injectedRoot), expectedRoot, platform)) {
    throw new Error('R18 session workspace override must match the app root repository .grm-workspaces sibling')
  }
  return expectedRoot
}

function isValidSessionRootName(value) {
  const match = /^batch-import-cdp-runtime-r([1-9]\d*)-(\d{4})(\d{2})(\d{2})$/.exec(value)
  if (!match || match[0] !== value) return false
  const year = Number(match[2])
  const month = Number(match[3])
  const day = Number(match[4])
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return false
  const date = new Date(0)
  date.setUTCHours(0, 0, 0, 0)
  date.setUTCFullYear(year, month - 1, day)
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function validateFreshSessionRoot(inputPath, options = {}) {
  const fsImpl = options.fsImpl || fs
  const platform = options.platform || process.platform
  if (typeof inputPath !== 'string' || !inputPath.trim() || !path.isAbsolute(inputPath)) {
    throw new Error('R18 session/evidence root must be an explicit absolute path')
  }
  if (path.normalize(inputPath) !== inputPath) throw new Error('R18 session/evidence path contains a re-resolution segment')
  const projectRoot = path.resolve(options.projectRoot || PROJECT_ROOT)
  const rootReal = fsImpl.realpathSync(projectRoot)
  if (!samePath(rootReal, projectRoot, platform)) throw new Error('R18 app/source root re-resolved')
  const sessionWorkspaceRoot = resolveSessionWorkspaceRoot(rootReal, options, platform)
  const sessionRoot = path.resolve(inputPath)
  if (!samePath(path.dirname(sessionRoot), sessionWorkspaceRoot, platform)) {
    throw new Error('R18 session/evidence root must be a direct child of the repository .grm-workspaces workspace')
  }
  if (!isValidSessionRootName(path.basename(sessionRoot))) {
    throw new Error('R18 session root name must match batch-import-cdp-runtime-r<positive-integer>-<valid-YYYYMMDD>')
  }

  assertNoReparsePoints(sessionWorkspaceRoot, fsImpl, platform)
  let workspaceStat
  try { workspaceStat = fsImpl.lstatSync(sessionWorkspaceRoot) }
  catch (error) {
    if (error && error.code === 'ENOENT') throw new Error('R18 repository .grm-workspaces workspace must already exist')
    throw error
  }
  if (isReparsePoint(workspaceStat) || !workspaceStat.isDirectory()) {
    throw new Error('R18 repository .grm-workspaces workspace must be a real directory')
  }
  const workspaceReal = fsImpl.realpathSync(sessionWorkspaceRoot)
  if (!samePath(workspaceReal, sessionWorkspaceRoot, platform)) {
    throw new Error('R18 repository .grm-workspaces workspace realpath changed')
  }

  const parentPath = path.dirname(sessionRoot)
  const parentStat = fsImpl.lstatSync(parentPath)
  if (isReparsePoint(parentStat) || !parentStat.isDirectory()) throw new Error('R18 session/evidence parent must be a real directory')
  const parentReal = fsImpl.realpathSync(parentPath)
  if (!samePath(parentReal, parentPath, platform) || !samePath(parentReal, workspaceReal, platform)) {
    throw new Error('R18 session/evidence parent realpath is outside the approved workspace')
  }
  assertNoReparsePoints(sessionRoot, fsImpl, platform)
  try {
    fsImpl.lstatSync(sessionRoot)
    throw new Error('R18 session/evidence root already exists')
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error
  }
  return Object.freeze({ projectRoot: rootReal, sessionWorkspaceRoot: workspaceReal, sessionRoot, parentReal, platform })
}

function directoryIdentity(directory, fsImpl = fs, platform = process.platform) {
  const stat = fsImpl.lstatSync(directory)
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('R15 owned directory is not a real directory: ' + path.basename(directory))
  const realPath = fsImpl.realpathSync(directory)
  if (!samePath(realPath, directory, platform)) throw new Error('R15 owned directory realpath changed: ' + path.basename(directory))
  return Object.freeze({ path: realPath, dev: String(stat.dev), ino: String(stat.ino) })
}

function createSessionEvidenceRoot(validated, options = {}) {
  const fsImpl = options.fsImpl || fs
  const platform = validated.platform || process.platform
  const sessionRoot = validated.sessionRoot
  validateFreshSessionRoot(sessionRoot, {
    projectRoot: validated.projectRoot, sessionWorkspaceRoot: validated.sessionWorkspaceRoot, fsImpl, platform,
  })
  fsImpl.mkdirSync(sessionRoot, { recursive: false })
  const identity = directoryIdentity(sessionRoot, fsImpl, platform)
  const runId = crypto.randomUUID()
  const markerValue = JSON.stringify({ scope: 'green-resources-manager/round23/batch-import-cdp-r15', version: 1, runId, sessionRoot })
  const markerPath = path.join(sessionRoot, SESSION_MARKER)
  fsImpl.writeFileSync(markerPath, markerValue, { flag: 'wx' })
  return Object.freeze({ ...validated, identity, markerPath, markerValue, runId })
}

function verifySessionEvidenceRoot(session, fsImpl = fs) {
  if (!session) throw new Error('R15 session/evidence root is not owned')
  const actual = directoryIdentity(session.sessionRoot, fsImpl, session.platform)
  if (actual.path !== session.identity.path || actual.dev !== session.identity.dev || actual.ino !== session.identity.ino) {
    throw new Error('R15 session/evidence directory identity changed')
  }
  const markerStat = fsImpl.lstatSync(session.markerPath)
  if (markerStat.isSymbolicLink() || !markerStat.isFile() || fsImpl.readFileSync(session.markerPath, 'utf8') !== session.markerValue) {
    throw new Error('R15 session/evidence marker identity changed')
  }
  return true
}

function writeSessionFile(session, fileName, data, options = {}) {
  const fsImpl = options.fsImpl || fs
  verifySessionEvidenceRoot(session, fsImpl)
  if (path.basename(fileName) !== fileName || fileName === SESSION_MARKER) throw new Error('R15 evidence filename is not approved')
  const target = path.join(session.sessionRoot, fileName)
  fsImpl.writeFileSync(target, data, { flag: 'wx' })
  const stat = fsImpl.lstatSync(target)
  if (stat.isSymbolicLink() || !stat.isFile() || !samePath(fsImpl.realpathSync(target), target, session.platform)) {
    throw new Error('R15 evidence output is not a regular file')
  }
  return target
}

function writeSessionJson(session, fileName, value, options = {}) {
  return writeSessionFile(session, fileName, Buffer.from(JSON.stringify(value, null, 2) + '\n', 'utf8'), options)
}

function captureRootIdentity(roots, runnerApi = R8, fsImpl = fs, platform = process.platform) {
  runnerApi.verifyBatchImportR8Roots(roots, fsImpl)
  const rootNames = ['tempRoot', 'acceptDir', 'dataRoot', 'profileRoot', 'fixtureDir']
  const directories = Object.fromEntries(rootNames.map((name) => [name, directoryIdentity(roots[name], fsImpl, platform)]))
  const markerPath = path.join(roots.tempRoot, runnerApi.BATCH_IMPORT_R8_OWNER_MARKER)
  const markerStat = fsImpl.lstatSync(markerPath)
  if (markerStat.isSymbolicLink() || !markerStat.isFile()) throw new Error('R15 runner ownership marker is not a regular file')
  const markerValue = fsImpl.readFileSync(markerPath, 'utf8')
  if (markerValue !== roots.ownerMarkerValue) throw new Error('R15 runner ownership marker changed')
  return Object.freeze({ directories: Object.freeze(directories), markerPath, markerValue, runId: roots.runId })
}

function verifyRootIdentity(roots, identity, runnerApi = R8, fsImpl = fs, platform = process.platform) {
  const current = captureRootIdentity(roots, runnerApi, fsImpl, platform)
  if (JSON.stringify(current) !== JSON.stringify(identity)) throw new Error('R15 owned temp root identity changed')
  return true
}

function proveFixtureFiles(roots, options = {}) {
  const fsImpl = options.fsImpl || fs
  const runnerApi = getRunnerApi(options.runnerApi || R8)
  const platform = options.platform || process.platform
  runnerApi.verifyBatchImportR8Roots(roots, fsImpl)
  const fixtureDir = roots.fixtureDir
  const dirStat = fsImpl.lstatSync(fixtureDir)
  const fixtureReal = fsImpl.realpathSync(fixtureDir)
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory() || !samePath(fixtureReal, fixtureDir, platform) ||
      !isStrictlyWithin(roots.dataRoot, fixtureReal, platform)) throw new Error('R15 fixture directory escaped its owned data root')
  if (fsImpl.readdirSync(fixtureDir).length !== 0) throw new Error('R15 fixture directory must be empty before creation')

  const created = []
  for (const item of FIXTURE_FILES) {
    const filePath = path.join(fixtureDir, item.name)
    const content = Buffer.from(item.content, 'utf8')
    if (path.extname(filePath).toLowerCase() !== '.txt' || content.length > 96) throw new Error('R15 fixture definition is not a short TXT file')
    fsImpl.writeFileSync(filePath, content, { flag: 'wx' })
    const stat = fsImpl.lstatSync(filePath)
    const real = fsImpl.realpathSync(filePath)
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size !== content.length || (stat.nlink !== undefined && stat.nlink !== 1) ||
        !samePath(real, filePath, platform) || !isStrictlyWithin(fixtureReal, real, platform)) {
      throw new Error('R15 TXT fixture failed regular-file/realpath containment proof: ' + item.name)
    }
    const actual = fsImpl.readFileSync(filePath)
    if (sha256(actual) !== sha256(content)) throw new Error('R15 TXT fixture content changed during creation: ' + item.name)
    created.push(Object.freeze({ name: item.name, path: real, size: stat.size, sha256: sha256(actual), dev: String(stat.dev), ino: String(stat.ino) }))
  }
  if (JSON.stringify(fsImpl.readdirSync(fixtureDir).slice().sort()) !== JSON.stringify(FIXTURE_FILES.map((file) => file.name).slice().sort())) {
    throw new Error('R15 fixture directory contains an unexpected entry')
  }
  return Object.freeze(created)
}

function verifyFixtureFiles(roots, manifest, options = {}) {
  const fsImpl = options.fsImpl || fs
  const platform = options.platform || process.platform
  const actualNames = fsImpl.readdirSync(roots.fixtureDir).slice().sort()
  const expectedNames = manifest.map((file) => file.name).slice().sort()
  if (JSON.stringify(actualNames) !== JSON.stringify(expectedNames)) throw new Error('R15 fixture directory contents changed')
  for (const file of manifest) {
    const stat = fsImpl.lstatSync(file.path)
    const real = fsImpl.realpathSync(file.path)
    if (stat.isSymbolicLink() || !stat.isFile() || !samePath(real, file.path, platform) || !isStrictlyWithin(roots.fixtureDir, real, platform) ||
        String(stat.dev) !== file.dev || String(stat.ino) !== file.ino || stat.size !== file.size || sha256(fsImpl.readFileSync(file.path)) !== file.sha256) {
      throw new Error('R15 fixture identity/content changed: ' + file.name)
    }
  }
  return true
}

function verifyFixtureDirectoryForCleanup(roots, manifest, options = {}) {
  if (Array.isArray(manifest)) return verifyFixtureFiles(roots, manifest, options)
  const fsImpl = options.fsImpl || fs
  const platform = options.platform || process.platform
  const actualNames = fsImpl.readdirSync(roots.fixtureDir).slice().sort()
  const allowed = new Map(FIXTURE_FILES.map((file) => [file.name, Buffer.from(file.content, 'utf8')]))
  if (actualNames.some((name) => !allowed.has(name))) throw new Error('R15 partial fixture directory contains an unexpected entry')
  const partialManifest = actualNames.map((name) => {
    const filePath = path.join(roots.fixtureDir, name)
    const stat = fsImpl.lstatSync(filePath)
    const real = fsImpl.realpathSync(filePath)
    const actual = fsImpl.readFileSync(filePath)
    const expected = allowed.get(name)
    if (stat.isSymbolicLink() || !stat.isFile() || (stat.nlink !== undefined && stat.nlink !== 1) ||
        !samePath(real, filePath, platform) || !isStrictlyWithin(roots.fixtureDir, real, platform) ||
        stat.size !== expected.length || sha256(actual) !== sha256(expected)) {
      throw new Error('R15 partial fixture is not an unchanged owned TXT file: ' + name)
    }
    return { name, path: real, size: stat.size, sha256: sha256(expected), dev: String(stat.dev), ino: String(stat.ino) }
  })
  return verifyFixtureFiles(roots, partialManifest, { fsImpl, platform })
}

function createNodeRequireOption(preloadPath) {
  if (typeof preloadPath !== 'string' || !path.isAbsolute(preloadPath) ||
      preloadPath.includes('\0') || preloadPath.includes('"') || /[\r\n]/.test(preloadPath)) {
    throw new Error('R23 preload target must be an absolute path without NODE_OPTIONS delimiters')
  }
  const normalizedPath = preloadPath.replace(/\\/g, '/')
  const optionValue = /\s/.test(normalizedPath) ? '"' + normalizedPath + '"' : normalizedPath
  return '--require=' + optionValue
}

function normalizeApprovedPreloadNodeOptions(contract) {
  const approvedPreload = R8.BATCH_IMPORT_R8_PRELOAD
  if (typeof approvedPreload !== 'string' || !path.isAbsolute(approvedPreload) ||
      approvedPreload !== PRELOAD_PATH || !contract || contract.preloadPath !== approvedPreload) {
    throw new Error('R15 launch helper source/preload target changed')
  }
  const env = contract.env || {}
  const legacyApprovedPreload = '--require "' + approvedPreload.replace(/"/g, '\\"') + '"'
  if (typeof env.NODE_OPTIONS !== 'string' || env.NODE_OPTIONS !== legacyApprovedPreload) {
    throw new Error('R15 launch contract NODE_OPTIONS contains extra or missing hooks')
  }
  return {
    ...contract,
    env: { ...env, NODE_OPTIONS: createNodeRequireOption(approvedPreload) },
  }
}

function validateLaunchContract(contract, roots, options = {}) {
  const platform = options.platform || process.platform
  const projectRoot = path.resolve(options.projectRoot || PROJECT_ROOT)
  if (!contract || contract.mode !== 'contract-only-no-runtime' || contract.runtimeStarted !== false || contract.gpuMode !== 'normal' || contract.smoke !== false) {
    throw new Error('R15 R8 launch helper did not return the approved inert normal-GPU contract')
  }
  if (!samePath(contract.launcherPath, process.execPath, platform)) throw new Error('R15 launcher is not the current Node executable')
  const expectedArgs = [
    path.join(projectRoot, 'scripts', 'electron-dev.cjs'), '--dev', '--temp-data', roots.dataRoot,
    '--port', String(VITE_PORT), '--', '--user-data-dir=' + roots.profileRoot,
    '--remote-debugging-port=' + String(CDP_PORT),
  ]
  if (contract.launcherArgs.length !== expectedArgs.length || contract.launcherArgs.some((arg, index) => {
    return index === 0 || index === 3 ? !samePath(arg, expectedArgs[index], platform) : arg !== expectedArgs[index]
  })) throw new Error('R15 launcher arguments do not exactly match the existing R8 launch helper')
  if (contract.expectedAppUrl !== DEV_ORIGIN || contract.preloadPath !== R8.BATCH_IMPORT_R8_PRELOAD ||
      contract.preloadPath !== PRELOAD_PATH) {
    throw new Error('R15 launch helper source/preload target changed')
  }
  const env = contract.env || {}
  if (env.GRM_TEMP_DATA_ROOT !== roots.dataRoot || env.GRM_SMOKE_TEST !== '0' || env.GRM_BATCH_IMPORT_GPU_MODE !== 'normal' ||
      env[R8.BATCH_IMPORT_R8_FLAG_ENV] !== '1' || env[R8.BATCH_IMPORT_R8_FIXTURE_ENV] !== roots.fixtureDir ||
      env.ELECTRON_RUN_AS_NODE !== undefined || env.ELECTRON_DISABLE_GPU !== undefined ||
      env.GRM_DEV_SERVER_BIN !== undefined || env.GRM_ELECTRON_BIN !== undefined) {
    throw new Error('R15 launch helper environment does not match the exact approved R8 settings')
  }
  const onlyApprovedPreload = createNodeRequireOption(R8.BATCH_IMPORT_R8_PRELOAD)
  if (typeof env.NODE_OPTIONS !== 'string' || env.NODE_OPTIONS !== onlyApprovedPreload) {
    throw new Error('R15 launch contract NODE_OPTIONS contains extra or missing hooks')
  }
  if (contract.launcherArgs.includes('--prod') || contract.launcherArgs.includes('--smoke') || contract.launcherArgs.some((arg) => /disable-gpu/i.test(arg))) {
    throw new Error('R15 refuses production, smoke or software-GPU launch substitution')
  }
  return true
}

function property(value, names, fallback) {
  for (const name of names) if (Object.prototype.hasOwnProperty.call(value || {}, name)) return value[name]
  return fallback
}

function normalizeProcessRecord(item) {
  return {
    pid: Number(property(item, ['pid', 'ProcessId', 'processId'], NaN)),
    parentPid: Number(property(item, ['parentPid', 'ParentProcessId', 'parentProcessId'], NaN)),
    creationDate: String(property(item, ['creationDate', 'CreationDate'], '')),
    executablePath: String(property(item, ['executablePath', 'ExecutablePath'], '')),
    commandLine: String(property(item, ['commandLine', 'CommandLine'], '')),
    name: String(property(item, ['name', 'Name'], '')),
  }
}

function normalizeListenerRecord(item) {
  return {
    port: Number(property(item, ['port', 'LocalPort', 'localPort'], NaN)),
    pid: Number(property(item, ['pid', 'OwningProcess', 'owningProcess'], NaN)),
    address: String(property(item, ['address', 'LocalAddress', 'localAddress'], '')),
  }
}

function normalizedCommandLine(value) { return String(value || '').replace(/[\\/]+/g, '/').toLowerCase() }

function commandHasPath(commandLine, expectedPath) {
  return normalizedCommandLine(commandLine).includes(normalizedCommandLine(expectedPath))
}

function commandHasExactPathArgument(commandLine, expectedPath) {
  const command = normalizedCommandLine(commandLine)
  const expected = normalizedCommandLine(expectedPath)
  let offset = 0
  while (offset < command.length) {
    const index = command.indexOf(expected, offset)
    if (index < 0) return false
    const end = index + expected.length
    const startsArgument = index === 0 || /[\s"']/.test(command[index - 1])
    const endsArgument = end === command.length || /[\s"']/.test(command[end])
    if (startsArgument && endsArgument) return true
    offset = index + 1
  }
  return false
}

function readCommandSwitchValue(commandLine, name) {
  const escapedName = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp("(?:^|\\s)" + escapedName + "(?:=\\s*|\\s+)(?:\"([^\"]*)\"|'([^']*)'|([^\\s]+))(?=\\s|$)", 'i')
  const match = String(commandLine || '').match(pattern)
  if (!match) return null
  if (match[1] !== undefined) return match[1]
  if (match[2] !== undefined) return match[2]
  return match[3]
}

function commandHasSwitchToken(commandLine, name) {
  const escapedName = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp('(?:^|\\s)' + escapedName + '(?=$|[=\\s])', 'i').test(String(commandLine || ''))
}

function commandHasSwitch(commandLine, name, value) {
  const actual = readCommandSwitchValue(commandLine, name)
  return actual !== null && normalizedCommandLine(actual) === normalizedCommandLine(value)
}

function parseCreationTime(value) {
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : NaN
}

function hasRelevantCommandLine(processRecord, projectRoot) {
  const line = normalizedCommandLine(processRecord.commandLine)
  const root = normalizedCommandLine(projectRoot)
  const inProject = line.includes(root)
  return (inProject && (line.includes('electron-dev.cjs') || line.includes('node_modules/vite/bin/vite.js') || line.includes('node_modules/electron/dist/electron.exe'))) ||
    (line.includes('--remote-debugging-port=49266') && inProject)
}

function assertNoExistingR8Runtime(snapshot, projectRoot, options = {}) {
  if (!snapshot || !Array.isArray(snapshot.processes) || !Array.isArray(snapshot.listeners)) throw new Error('R15 preflight process/listener snapshot is invalid')
  const processes = snapshot.processes.map(normalizeProcessRecord)
  const listeners = snapshot.listeners.map(normalizeListenerRecord)
  const busy = listeners.filter((listener) => listener.port === VITE_PORT || listener.port === CDP_PORT)
  if (busy.length) throw new Error('R15 refuses an already occupied Vite/CDP port')
  const relevant = processes.filter((processRecord) => hasRelevantCommandLine(processRecord, projectRoot))
  if (relevant.length) throw new Error('R15 refuses a pre-existing related launcher/Vite/Electron process')
  if (options.platform && options.platform !== 'win32') throw new Error('R15 process ownership adapter is Windows-only')
  return true
}

function collectDescendants(processes, rootPid) {
  const byParent = new Map()
  for (const item of processes) {
    const list = byParent.get(item.parentPid) || []
    list.push(item)
    byParent.set(item.parentPid, list)
  }
  const result = []
  const seen = new Set([rootPid])
  const queue = [rootPid]
  while (queue.length) {
    const parent = queue.shift()
    for (const child of byParent.get(parent) || []) {
      if (seen.has(child.pid)) throw new Error('R15 process tree contains a cycle or duplicate PID')
      seen.add(child.pid)
      result.push(child)
      queue.push(child.pid)
    }
  }
  return result
}

function sameProcessIdentity(actual, expected, platform = process.platform) {
  return actual && expected && actual.pid === expected.pid && actual.parentPid === expected.parentPid &&
    actual.creationDate === expected.creationDate && samePath(actual.executablePath, expected.executablePath, platform) &&
    sha256(Buffer.from(actual.commandLine, 'utf8')) === expected.commandLineSha256
}

function summarizeProcess(item) {
  return Object.freeze({
    pid: item.pid,
    parentPid: item.parentPid,
    creationDate: item.creationDate,
    executablePath: item.executablePath,
    commandLineSha256: sha256(Buffer.from(item.commandLine, 'utf8')),
  })
}

function readChromiumProcessType(commandLine) {
  if (!commandHasSwitchToken(commandLine, '--type')) return null
  const value = readCommandSwitchValue(commandLine, '--type')
  if (value === null || !String(value).trim()) return 'unspecified'
  const normalized = String(value).trim().toLowerCase()
  const knownTypes = ['renderer', 'gpu-process', 'utility', 'browser', 'zygote', 'crashpad-handler', 'ppapi', 'broker', 'extension', 'service']
  return knownTypes.includes(normalized) ? normalized : 'other'
}

function safeExecutableBasename(item) {
  const basename = path.win32.basename(String(item.executablePath || item.name || ''))
  return /^[a-z0-9._-]{1,64}$/i.test(basename) ? basename.toLowerCase() : 'other'
}

function versionSatisfiesDeclaredRange(version, range) {
  const actual = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version || ''))
  const declared = /^([~^]?)(\d+)\.(\d+)\.(\d+)$/.exec(String(range || ''))
  if (!actual || !declared) return false
  const actualParts = actual.slice(1).map(Number)
  const declaredParts = declared.slice(2).map(Number)
  if (!declared[1]) return actualParts.every((part, index) => part === declaredParts[index])
  const [major, minor, patch] = declaredParts
  const [actualMajor, actualMinor, actualPatch] = actualParts
  if (declared[1] === '~' || (declared[1] === '^' && major === 0 && minor > 0)) {
    return actualMajor === major && actualMinor === minor && actualPatch >= patch
  }
  if (declared[1] === '^' && major === 0 && minor === 0) {
    return actualMajor === 0 && actualMinor === 0 && actualPatch === patch
  }
  return actualMajor === major &&
    (actualMinor > minor || (actualMinor === minor && actualPatch >= patch))
}

function resolveInstalledViteHelper(projectRoot, viteScript, options = {}) {
  const platform = options.platform || process.platform
  const arch = options.arch || process.arch
  const fsImpl = options.fsImpl || fs
  if (platform !== 'win32' || arch !== 'x64') return null

  try {
    const resolvedProjectRoot = path.resolve(projectRoot)
    const nodeModulesRoot = path.join(resolvedProjectRoot, 'node_modules')
    const viteRoot = path.join(nodeModulesRoot, 'vite')
    const vitePackagePath = path.join(viteRoot, 'package.json')
    const viteBinPath = path.join(viteRoot, 'bin', 'vite.js')
    const esbuildRoot = path.join(nodeModulesRoot, 'esbuild')
    const esbuildPackagePath = path.join(esbuildRoot, 'package.json')
    const helperPackageRoot = path.join(nodeModulesRoot, '@esbuild', 'win32-x64')
    const helperPackagePath = path.join(helperPackageRoot, 'package.json')
    const helperExecutablePath = path.join(helperPackageRoot, 'esbuild.exe')
    const realpathSync = fsImpl.realpathSync
    const realpath = (target) => realpathSync.native ? realpathSync.native(target) : realpathSync(target)
    const exactRealpath = (target) => samePath(realpath(target), target, platform)
    const regularFile = (target) => {
      const stat = fsImpl.lstatSync(target)
      return stat.isFile() && !isReparsePoint(stat)
    }

    if (![nodeModulesRoot, viteRoot, esbuildRoot, helperPackageRoot].every(exactRealpath)) return null
    if (!exactRealpath(viteBinPath) || !samePath(realpath(viteBinPath), viteScript, platform)) return null
    if (![vitePackagePath, esbuildPackagePath, helperPackagePath, helperExecutablePath].every(regularFile)) return null
    if (!isStrictlyWithin(nodeModulesRoot, helperExecutablePath, platform)) return null

    const vitePackage = JSON.parse(fsImpl.readFileSync(vitePackagePath, 'utf8'))
    const esbuildPackage = JSON.parse(fsImpl.readFileSync(esbuildPackagePath, 'utf8'))
    const helperPackage = JSON.parse(fsImpl.readFileSync(helperPackagePath, 'utf8'))
    const viteEsbuildRange = vitePackage.dependencies && vitePackage.dependencies.esbuild
    const esbuildNativeRange = esbuildPackage.optionalDependencies && esbuildPackage.optionalDependencies[helperPackage.name]
    if (vitePackage.name !== 'vite' || esbuildPackage.name !== 'esbuild' || helperPackage.name !== '@esbuild/win32-x64' ||
        !versionSatisfiesDeclaredRange(esbuildPackage.version, viteEsbuildRange) ||
        !versionSatisfiesDeclaredRange(helperPackage.version, esbuildNativeRange) ||
        helperPackage.version !== esbuildPackage.version) return null

    const helperExecutable = realpath(helperExecutablePath)
    if (!samePath(helperExecutable, helperExecutablePath, platform)) return null
    return Object.freeze({ packageName: helperPackage.name, version: helperPackage.version, executablePath: helperExecutable })
  } catch (_) {
    return null
  }
}

function commandRemainderAfterExecutable(commandLine, executablePath) {
  const command = normalizedCommandLine(commandLine).trim()
  const executable = normalizedCommandLine(executablePath)
  const quotedExecutable = '"' + executable + '"'
  if (command.startsWith(quotedExecutable)) return command.slice(quotedExecutable.length).trim()
  if (command.startsWith(executable) && (command.length === executable.length || /\s/.test(command[executable.length]))) {
    return command.slice(executable.length).trim()
  }
  return null
}

function commandMatchesInstalledEsbuildService(commandLine, helper) {
  if (!helper || !helper.executablePath || !helper.version) return false
  const remainder = commandRemainderAfterExecutable(commandLine, helper.executablePath)
  return remainder === ('--service=' + String(helper.version).toLowerCase() + ' --ping')
}

function classifyElectronCandidate(item, launcher, expected, platform) {
  const chromiumType = readChromiumProcessType(item.commandLine)
  const executablePathMatchesExpected = samePath(item.executablePath, expected.electronExecutable, platform)
  const directParentMatchesLauncher = item.parentPid === launcher.pid
  const projectRootCommandMatches = commandHasExactPathArgument(item.commandLine, expected.projectRoot)
  const approvedProfileRootMatches = commandHasSwitch(item.commandLine, '--user-data-dir', expected.roots.profileRoot)
  const remoteDebuggingPortMatches = commandHasSwitch(item.commandLine, '--remote-debugging-port', CDP_PORT)
  const createdAt = parseCreationTime(item.creationDate)
  const creationTimeValid = Number.isFinite(createdAt) && createdAt >= expected.startedAt - 3000 && createdAt <= expected.startedAt + 30000

  let classificationReason = 'strict-main-candidate'
  if (chromiumType !== null) classificationReason = 'chromium-child-process'
  else if (!executablePathMatchesExpected) classificationReason = 'wrong-executable-path'
  else if (!directParentMatchesLauncher) classificationReason = 'wrong-parent'
  else if (!projectRootCommandMatches) classificationReason = 'wrong-project-root'
  else if (!approvedProfileRootMatches) classificationReason = 'wrong-user-data-root'
  else if (!remoteDebuggingPortMatches) classificationReason = 'missing-remote-debugging-port'
  else if (!creationTimeValid) classificationReason = 'invalid-creation-window'

  const strictMain = classificationReason === 'strict-main-candidate'
  const mainLike = chromiumType === null && remoteDebuggingPortMatches
  return {
    item,
    strictMain,
    mainLike,
    diagnostic: Object.freeze({
      pid: Number.isSafeInteger(item.pid) && item.pid > 0 ? item.pid : null,
      parentPid: Number.isSafeInteger(item.parentPid) && item.parentPid > 0 ? item.parentPid : null,
      executableBasename: safeExecutableBasename(item),
      executablePathMatchesExpected,
      directParentMatchesLauncher,
      projectRootCommandMatches,
      approvedProfileRootMatches,
      chromiumType,
      switches: Object.freeze({ remoteDebuggingPort49266: remoteDebuggingPortMatches, approvedUserDataRoot: approvedProfileRootMatches }),
      creationTimeValid,
      classificationReason,
    }),
  }
}

function isWithinRuntimeCreationWindow(item, expected) {
  const createdAt = parseCreationTime(item.creationDate)
  return Number.isFinite(createdAt) && createdAt >= expected.startedAt - 3000 && createdAt <= expected.startedAt + 30000
}

function isProvenViteProcess(item, launcher, expected, platform) {
  return !!item && Number.isSafeInteger(item.pid) && item.pid > 0 && item.parentPid === launcher.pid &&
    samePath(item.executablePath, expected.nodeExecutable, platform) &&
    commandHasExactPathArgument(item.commandLine, expected.viteScript) &&
    isWithinRuntimeCreationWindow(item, expected)
}

function processHasAncestorPid(item, ancestorPid, processesByPid) {
  let parentPid = item.parentPid
  const seen = new Set([item.pid])
  while (Number.isSafeInteger(parentPid) && parentPid > 0 && !seen.has(parentPid)) {
    if (parentPid === ancestorPid) return true
    seen.add(parentPid)
    const parent = processesByPid.get(parentPid)
    if (!parent) return false
    parentPid = parent.parentPid
  }
  return false
}

function classifyOwnedProcessTree(descendants, launcher, vite, viteIdentityProven, expected, electronClassifications, viteHelper, platform) {
  const processesByPid = new Map([[launcher.pid, launcher], ...descendants.map((item) => [item.pid, item])])
  const electronByPid = new Map(electronClassifications.map((candidate) => [candidate.item.pid, candidate]))
  return descendants.map((item) => {
    const electron = electronByPid.get(item.pid) || null
    const chromiumType = electron ? electron.diagnostic.chromiumType : null
    const exactNodeExecutablePathMatch = samePath(item.executablePath, expected.nodeExecutable, platform)
    const exactElectronExecutablePathMatch = samePath(item.executablePath, expected.electronExecutable, platform)
    const exactInstalledViteHelperPathMatch = !!viteHelper && samePath(item.executablePath, viteHelper.executablePath, platform)
    const viteScriptArgument = exactNodeExecutablePathMatch && commandHasExactPathArgument(item.commandLine, expected.viteScript)
    const parentChainIncludesVite = !!vite && viteIdentityProven && item.pid !== vite.pid &&
      processHasAncestorPid(item, vite.pid, processesByPid)
    const creationTimeValid = isWithinRuntimeCreationWindow(item, expected)
    const esbuildServiceVersionMatches = !!viteHelper && commandHasSwitch(item.commandLine, '--service', viteHelper.version)
    const esbuildPingSwitch = commandHasSwitchToken(item.commandLine, '--ping')
    const esbuildCommandSignatureMatches = exactInstalledViteHelperPathMatch &&
      commandMatchesInstalledEsbuildService(item.commandLine, viteHelper)
    const directParentIsVite = !!vite && item.parentPid === vite.pid

    let classification = 'rejected-unexpected'
    let classificationReason = 'unexpected-executable'
    if (viteScriptArgument) {
      classification = 'node-vite'
      classificationReason = viteIdentityProven ? 'unique-vite-child-of-launcher' : 'vite-identity-not-proven'
    } else if (electron && electron.strictMain) {
      classification = 'electron-main'
      classificationReason = 'strict-main-candidate'
    } else if (electron && electron.diagnostic.chromiumType !== null && exactElectronExecutablePathMatch) {
      classification = 'electron-chromium-child'
      classificationReason = 'chromium-child-process'
    } else if (exactInstalledViteHelperPathMatch && !viteIdentityProven) {
      classificationReason = 'vite-identity-not-proven'
    } else if (exactInstalledViteHelperPathMatch && !parentChainIncludesVite) {
      classificationReason = 'helper-parent-chain-does-not-reach-vite'
    } else if (exactInstalledViteHelperPathMatch && !creationTimeValid) {
      classificationReason = 'helper-creation-window-invalid'
    } else if (exactInstalledViteHelperPathMatch && !esbuildCommandSignatureMatches) {
      classificationReason = 'helper-command-signature-invalid'
    } else if (exactInstalledViteHelperPathMatch && parentChainIncludesVite && creationTimeValid && esbuildCommandSignatureMatches) {
      classification = 'approved-vite-helper'
      classificationReason = 'installed-esbuild-service-child-of-vite'
    }

    const diagnostic = {
        pid: Number.isSafeInteger(item.pid) && item.pid > 0 ? item.pid : null,
        parentPid: Number.isSafeInteger(item.parentPid) && item.parentPid > 0 ? item.parentPid : null,
        executableBasename: safeExecutableBasename(item),
        classification,
        classificationReason,
        exactNodeExecutablePathMatch,
        exactElectronExecutablePathMatch,
        exactInstalledViteHelperPathMatch,
        directParentMatchesLauncher: item.parentPid === launcher.pid,
        directParentIsVite,
        parentChainIncludesVite,
        creationTimeValid,
        chromiumType,
        commandLineSha256: sha256(Buffer.from(item.commandLine, 'utf8')),
        commandFeatures: Object.freeze({
          viteScriptArgument,
          electronProjectRootArgument: commandHasExactPathArgument(item.commandLine, expected.projectRoot),
          remoteDebuggingPort49266: commandHasSwitch(item.commandLine, '--remote-debugging-port', CDP_PORT),
          approvedUserDataRoot: commandHasSwitch(item.commandLine, '--user-data-dir', expected.roots.profileRoot),
          esbuildServiceVersionMatches,
          esbuildPingSwitch,
          esbuildCommandSignatureMatches,
        }),
      }
    if (classification === 'node-vite') diagnostic.viteIdentityProven = viteIdentityProven
    return {
      item,
      classification,
      diagnostic: Object.freeze(diagnostic),
    }
  })
}

function createOwnedProcessTreeDiagnostics(classifications, options = {}) {
  const maxRecordedCandidates = 8
  const priority = new Map([
    ['node-vite', 0], ['electron-main', 1], ['electron-chromium-child', 2],
    ['approved-vite-helper', 3], ['rejected-unexpected', 4],
  ])
  const sorted = classifications.slice().sort((left, right) => {
    const leftPriority = priority.has(left.classification) ? priority.get(left.classification) : 5
    const rightPriority = priority.has(right.classification) ? priority.get(right.classification) : 5
    if (leftPriority !== rightPriority) return leftPriority - rightPriority
    const leftPid = Number.isSafeInteger(left.item.pid) ? left.item.pid : Number.MAX_SAFE_INTEGER
    const rightPid = Number.isSafeInteger(right.item.pid) ? right.item.pid : Number.MAX_SAFE_INTEGER
    return leftPid - rightPid
  })
  const recorded = []
  const included = new Set()
  const focus = options.focusPid === undefined ? null : classifications.find((candidate) => candidate.item.pid === options.focusPid)
  if (focus) {
    recorded.push(focus.diagnostic)
    included.add(focus.item.pid)
  }
  for (const candidate of sorted) {
    if (recorded.length >= maxRecordedCandidates) break
    if (included.has(candidate.item.pid)) continue
    recorded.push(candidate.diagnostic)
    included.add(candidate.item.pid)
  }
  const count = (classification) => classifications.filter((candidate) => candidate.classification === classification).length
  return Object.freeze({
    schema: 'r29-owned-process-tree-v1',
    candidateCount: classifications.length,
    recordedCandidateCount: recorded.length,
    omittedCandidateCount: Math.max(0, classifications.length - recorded.length),
    nodeViteCandidateCount: count('node-vite'),
    electronMainCandidateCount: count('electron-main'),
    electronChromiumChildCount: count('electron-chromium-child'),
    approvedViteHelperCount: count('approved-vite-helper'),
    unexpectedCandidateCount: count('rejected-unexpected'),
    candidates: Object.freeze(recorded),
    failureReason: null,
    failureCandidateKind: null,
    failureCandidateCount: null,
  })
}

function createProcessClassifierDiagnostics(classifications, counts) {
  const maxRecordedCandidates = 8
  const candidates = classifications.slice().sort((left, right) => {
    const leftPid = Number.isSafeInteger(left.item.pid) ? left.item.pid : Number.MAX_SAFE_INTEGER
    const rightPid = Number.isSafeInteger(right.item.pid) ? right.item.pid : Number.MAX_SAFE_INTEGER
    return leftPid - rightPid
  })
  const recorded = candidates.slice(0, maxRecordedCandidates).map((candidate) => candidate.diagnostic)
  return Object.freeze({
    schema: 'r27-process-classifier-v1',
    viteCandidateCount: counts.vite,
    electronCandidateCount: classifications.length,
    strictMainCandidateCount: classifications.filter((candidate) => candidate.strictMain).length,
    invalidMainIdentityCandidateCount: classifications.filter((candidate) => candidate.mainLike && !candidate.strictMain).length,
    recordedCandidateCount: recorded.length,
    omittedCandidateCount: Math.max(0, candidates.length - recorded.length),
    candidates: Object.freeze(recorded),
    failureReason: null,
    failureCandidateKind: null,
    failureCandidateCount: null,
  })
}

function throwProcessClassifierFailure(message, diagnostics, failureReason, candidateKind, candidateCount) {
  const error = new Error(message)
  error.processClassifierDiagnostics = Object.freeze({
    ...diagnostics,
    failureReason,
    failureCandidateKind: candidateKind,
    failureCandidateCount: candidateCount,
    ...(diagnostics.ownedProcessTreeDiagnostics ? {
      ownedProcessTreeDiagnostics: Object.freeze({
        ...diagnostics.ownedProcessTreeDiagnostics,
        failureReason,
        failureCandidateKind: candidateKind,
        failureCandidateCount: candidateCount,
      }),
    } : {}),
  })
  throw error
}

function inspectOwnedRuntimeSnapshot(snapshot, expected, options = {}) {
  const platform = options.platform || process.platform
  if (!snapshot || !Array.isArray(snapshot.processes) || !Array.isArray(snapshot.listeners)) throw new Error('R15 runtime process/listener snapshot is invalid')
  const processes = snapshot.processes.map(normalizeProcessRecord)
  const listeners = snapshot.listeners.map(normalizeListenerRecord)
  const pidCounts = new Map()
  for (const item of processes) pidCounts.set(item.pid, (pidCounts.get(item.pid) || 0) + 1)
  if (Array.from(pidCounts.values()).some((count) => count !== 1)) throw new Error('R15 process snapshot contains duplicate PIDs')

  const launcher = processes.find((item) => item.pid === expected.launcherPid)
  if (!launcher) return { ready: false, reason: 'launcher process is not visible yet' }
  if (!Number.isSafeInteger(launcher.pid) || launcher.pid <= 0 || !Number.isSafeInteger(launcher.parentPid) || !launcher.creationDate || !launcher.executablePath || !launcher.commandLine) {
    throw new Error('R15 launcher process identity is incomplete')
  }
  const created = parseCreationTime(launcher.creationDate)
  if (!Number.isFinite(created) || created < expected.startedAt - 3000 || created > expected.startedAt + 30000) {
    throw new Error('R15 launcher CreationDate is outside the registered spawn window')
  }
  if (!samePath(launcher.executablePath, expected.nodeExecutable, platform) || launcher.parentPid !== expected.parentPid ||
      !commandHasPath(launcher.commandLine, expected.launcherScript) ||
      !commandHasPath(launcher.commandLine, expected.roots.dataRoot) ||
      !commandHasSwitch(launcher.commandLine, '--port', VITE_PORT) ||
      !commandHasSwitch(launcher.commandLine, '--user-data-dir', expected.roots.profileRoot) ||
      !commandHasSwitch(launcher.commandLine, '--remote-debugging-port', CDP_PORT) ||
      /--prod|--smoke|--disable-gpu/i.test(launcher.commandLine)) {
    throw new Error('R15 launcher executable/path/command-line identity mismatch')
  }

  const descendants = collectDescendants(processes, launcher.pid)
  const electronExecutable = expected.electronExecutable
  const viteCandidates = descendants.filter((item) => samePath(item.executablePath, expected.nodeExecutable, platform) && commandHasPath(item.commandLine, expected.viteScript))
  const electronLikeCandidates = descendants.filter((item) => safeExecutableBasename(item) === 'electron.exe' || samePath(item.executablePath, electronExecutable, platform))
  const electronClassifications = electronLikeCandidates.map((item) => classifyElectronCandidate(item, launcher, expected, platform))
  const mainElectronCandidates = electronClassifications.filter((candidate) => candidate.strictMain).map((candidate) => candidate.item)
  const invalidMainCandidates = electronClassifications.filter((candidate) => candidate.mainLike && !candidate.strictMain)
  const vite = viteCandidates.length === 1 ? viteCandidates[0] : null
  const viteIdentityProven = isProvenViteProcess(vite, launcher, expected, platform)
  const hasExpectedViteHelper = Object.prototype.hasOwnProperty.call(expected, 'viteHelper')
  const viteHelper = hasExpectedViteHelper
    ? expected.viteHelper
    : resolveInstalledViteHelper(expected.projectRoot, expected.viteScript, { platform })
  const ownedProcessTreeClassifications = classifyOwnedProcessTree(
    descendants, launcher, vite, viteIdentityProven, expected, electronClassifications, viteHelper, platform,
  )
  const ownedProcessTreeDiagnostics = createOwnedProcessTreeDiagnostics(ownedProcessTreeClassifications)
  const classifierDiagnostics = Object.freeze({
    ...createProcessClassifierDiagnostics(electronClassifications, { vite: viteCandidates.length }),
    ownedProcessTreeDiagnostics,
  })

  try {
    if (viteCandidates.length > 1) {
      throwProcessClassifierFailure('R15 owned tree contains duplicate Vite process candidates (Vite candidate count=' + viteCandidates.length + ')',
        classifierDiagnostics, 'duplicate-vite-candidates', 'vite', viteCandidates.length)
    }
    if (mainElectronCandidates.length > 1) {
      throwProcessClassifierFailure('R15 owned tree contains duplicate Electron main processes (strict main candidate count=' + mainElectronCandidates.length + ')',
        classifierDiagnostics, 'duplicate-strict-main-candidates', 'strict-main', mainElectronCandidates.length)
    }
    if (invalidMainCandidates.length > 0) {
      throwProcessClassifierFailure('R15 owned Electron main identity failed strict checks (strict main candidate count=' + mainElectronCandidates.length +
        '; invalid main-like candidate count=' + invalidMainCandidates.length + ')',
      classifierDiagnostics, 'invalid-main-identity-candidates', 'invalid-main-like', invalidMainCandidates.length)
    }

    if (viteCandidates.length !== 1 || mainElectronCandidates.length !== 1) {
      const occupied = listeners.filter((item) => item.port === VITE_PORT || item.port === CDP_PORT)
      for (const listener of occupied) {
        const owner = descendants.find((item) => item.pid === listener.pid)
        if (!owner && listener.pid !== launcher.pid) {
          throwProcessClassifierFailure('R15 target port is owned by a process outside the registered launcher tree',
            classifierDiagnostics, 'external-target-port-owner', 'target-port-owner', 1)
        }
        if (listener.port === VITE_PORT && !viteCandidates.some((item) => item.pid === listener.pid)) {
          throwProcessClassifierFailure('R15 Vite port owner is not the owned Vite candidate',
            classifierDiagnostics, 'unmatched-vite-port-owner', 'vite-listener', 1)
        }
        if (listener.port === CDP_PORT && !mainElectronCandidates.some((item) => item.pid === listener.pid)) {
          throwProcessClassifierFailure('R15 CDP port owner is not the strict Electron main candidate',
            classifierDiagnostics, 'unmatched-cdp-port-owner', 'cdp-listener', 1)
        }
      }
      return { ready: false, reason: 'owned Vite/Electron child processes are not ready yet', processClassifierDiagnostics: classifierDiagnostics }
    }

    const vite = viteCandidates[0]
    const electron = mainElectronCandidates[0]
    if (!viteIdentityProven) {
      throwProcessClassifierFailure('R15 owned Vite process identity failed strict checks',
        classifierDiagnostics, 'invalid-vite-identity', 'vite', 1)
    }
    const unexpectedCandidates = ownedProcessTreeClassifications.filter((candidate) => candidate.classification === 'rejected-unexpected')
    if (unexpectedCandidates.length > 0) {
      const focusedTreeDiagnostics = createOwnedProcessTreeDiagnostics(ownedProcessTreeClassifications, {
        focusPid: unexpectedCandidates[0].item.pid,
      })
      throwProcessClassifierFailure('R15 launcher tree contains an unexpected executable',
        Object.freeze({ ...classifierDiagnostics, ownedProcessTreeDiagnostics: focusedTreeDiagnostics }),
        'unexpected-process-candidates', 'owned-process-tree', unexpectedCandidates.length)
    }
    for (const item of [launcher, ...descendants]) {
      const createdAt = parseCreationTime(item.creationDate)
      if (!Number.isSafeInteger(item.pid) || item.pid <= 0 || !item.creationDate || !Number.isFinite(createdAt) ||
          createdAt < expected.startedAt - 3000 || createdAt > expected.startedAt + 30000 || !item.executablePath || !item.commandLine) {
        throw new Error('R15 process PID/CreationDate/path/command-line identity is incomplete or outside the spawn window')
      }
    }
    if (!commandHasPath(vite.commandLine, expected.viteScript) || !commandHasExactPathArgument(electron.commandLine, expected.projectRoot) ||
        !commandHasSwitch(electron.commandLine, '--user-data-dir', expected.roots.profileRoot) ||
        !commandHasSwitch(electron.commandLine, '--remote-debugging-port', CDP_PORT)) {
      throw new Error('R15 Vite/Electron source/profile command-line identity mismatch')
    }

    const viteListeners = listeners.filter((item) => item.port === VITE_PORT)
    const cdpListeners = listeners.filter((item) => item.port === CDP_PORT)
    if (viteListeners.length > 1 || cdpListeners.length > 1) throw new Error('R15 target port has multiple listeners')
    for (const listener of viteListeners.concat(cdpListeners)) {
      if (!descendants.some((item) => item.pid === listener.pid)) throw new Error('R15 target port listener is outside the registered launcher tree')
    }
    if (viteListeners.length !== 1 || cdpListeners.length !== 1) return { ready: false, reason: 'owned listeners are not ready yet', processClassifierDiagnostics: classifierDiagnostics }
    if (viteListeners[0].pid !== vite.pid || cdpListeners[0].pid !== electron.pid) throw new Error('R15 Vite/CDP listener PID does not match the proved owner')
    const viteAddress = viteListeners[0].address.toLowerCase()
    const cdpAddress = cdpListeners[0].address.toLowerCase()
    if (!['0.0.0.0', '::', '127.0.0.1', '::1', 'localhost'].includes(viteAddress) || !LOOPBACK_CDP_HOSTS.includes(cdpAddress)) {
      throw new Error('R15 listener is not bound to an approved address')
    }

    const identities = [launcher, ...descendants].map(summarizeProcess)
    return {
      ready: true,
      launcher: summarizeProcess(launcher),
      vite: summarizeProcess(vite),
      electron: summarizeProcess(electron),
      descendants: Object.freeze(identities.slice(1)),
      listeners: Object.freeze([Object.freeze({ ...viteListeners[0] }), Object.freeze({ ...cdpListeners[0] })]),
      privateIdentities: Object.freeze([launcher, ...descendants].map((item) => Object.freeze({
        pid: item.pid, parentPid: item.parentPid, creationDate: item.creationDate,
        executablePath: item.executablePath, commandLineSha256: sha256(Buffer.from(item.commandLine, 'utf8')),
      }))),
      processClassifierDiagnostics: classifierDiagnostics,
    }
  } catch (error) {
    if (!error.processClassifierDiagnostics) {
      const message = String(error && error.message || '')
      const failureReason = /creationdate/i.test(message) ? 'invalid-creation-time' : 'runtime-process-proof-rejected'
      error.processClassifierDiagnostics = Object.freeze({
        ...classifierDiagnostics,
        failureReason,
        failureCandidateKind: 'owned-process-tree',
        failureCandidateCount: ownedProcessTreeDiagnostics.candidateCount,
        ownedProcessTreeDiagnostics: Object.freeze({
          ...ownedProcessTreeDiagnostics,
          failureReason,
          failureCandidateKind: 'owned-process-tree',
          failureCandidateCount: ownedProcessTreeDiagnostics.candidateCount,
        }),
      })
    }
    throw error
  }
}

function assertRecordedProcessesStable(snapshot, proof, options = {}) {
  const platform = options.platform || process.platform
  const processes = (snapshot && Array.isArray(snapshot.processes) ? snapshot.processes : []).map(normalizeProcessRecord)
  for (const expected of proof.privateIdentities) {
    const current = processes.find((item) => item.pid === expected.pid)
    if (!current) continue
    if (current.parentPid !== expected.parentPid || current.creationDate !== expected.creationDate ||
        !samePath(current.executablePath, expected.executablePath, platform) ||
        sha256(Buffer.from(current.commandLine, 'utf8')) !== expected.commandLineSha256) {
      throw new Error('R15 registered process PID/CreationDate/path/command-line drift detected: ' + expected.pid)
    }
  }
  return true
}

function verifyAllRecordedProcessesExited(snapshot, proof) {
  const processes = (snapshot && Array.isArray(snapshot.processes) ? snapshot.processes : []).map(normalizeProcessRecord)
  for (const expected of proof.privateIdentities) {
    const current = processes.find((item) => item.pid === expected.pid && item.creationDate === expected.creationDate)
    if (current) throw new Error('R15 registered process is still running after cleanup: ' + expected.pid)
  }
  return true
}

function assertTargetPortsReleased(snapshot) {
  const listeners = (snapshot && Array.isArray(snapshot.listeners) ? snapshot.listeners : []).map(normalizeListenerRecord)
  if (listeners.some((item) => item.port === VITE_PORT || item.port === CDP_PORT)) throw new Error('R15 Vite/CDP listener remains after cleanup')
  return true
}

function probePortFree(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      server.close((error) => error ? reject(error) : resolve(true))
    })
  })
}

function readPowerShellSnapshot(execFileSyncImpl) {
  const script = "$ErrorActionPreference='Stop'; $processes = Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ pid=[int]$_.ProcessId; parentPid=[int]$_.ParentProcessId; creationDate=$_.CreationDate.ToUniversalTime().ToString('o'); executablePath=[string]$_.ExecutablePath; commandLine=[string]$_.CommandLine; name=[string]$_.Name } }; $listeners = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | ForEach-Object { [pscustomobject]@{ port=[int]$_.LocalPort; pid=[int]$_.OwningProcess; address=[string]$_.LocalAddress } }; [pscustomobject]@{ processes=@($processes); listeners=@($listeners) } | ConvertTo-Json -Depth 5 -Compress"
  const output = execFileSyncImpl('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', timeout: 10000, maxBuffer: 8 * 1024 * 1024, windowsHide: true,
  })
  const parsed = JSON.parse(String(output).trim())
  return { processes: Array.isArray(parsed.processes) ? parsed.processes : parsed.processes ? [parsed.processes] : [], listeners: Array.isArray(parsed.listeners) ? parsed.listeners : parsed.listeners ? [parsed.listeners] : [] }
}

function requestJson(url, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const request = http.get(url, { timeout: timeoutMs }, (response) => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => { body += chunk })
      response.on('end', () => {
        if (response.statusCode !== 200) return reject(new Error('R15 CDP target endpoint returned HTTP ' + response.statusCode))
        try { resolve(JSON.parse(body)) } catch (_) { reject(new Error('R15 CDP target endpoint returned invalid JSON')) }
      })
    })
    request.once('timeout', () => request.destroy(new Error('R15 CDP target endpoint timed out')))
    request.once('error', reject)
  })
}

function connectWebSocketCdp(wsModule, websocketUrl, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    let parsed
    try { parsed = new URL(websocketUrl) } catch (_) { return reject(new Error('R15 CDP websocket URL is invalid')) }
    if ((parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') || !LOOPBACK_CDP_HOSTS.includes(parsed.hostname.toLowerCase()) ||
        parsed.port !== String(CDP_PORT) || parsed.username || parsed.password || !/^\/devtools\/page\/[A-Za-z0-9_-]+$/.test(parsed.pathname)) {
      return reject(new Error('R15 refuses a non-owned CDP websocket target'))
    }
    const WebSocket = wsModule && (wsModule.WebSocket || wsModule)
    if (typeof WebSocket !== 'function') return reject(new Error('R15 existing ws dependency is unavailable'))
    const socket = new WebSocket(websocketUrl, { perMessageDeflate: false, handshakeTimeout: timeoutMs, maxPayload: 8 * 1024 * 1024 })
    let nextId = 0
    const pending = new Map()
    let settled = false
    const timer = setTimeout(() => {
      if (!settled) { settled = true; try { socket.terminate() } catch (_) {}; reject(new Error('R15 CDP websocket connection timed out')) }
    }, timeoutMs)
    socket.once('open', () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      const cdp = {
        send(method, params = {}) {
          if (socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('R15 CDP websocket is not open'))
          const id = ++nextId
          return new Promise((sendResolve, sendReject) => {
            const commandTimer = setTimeout(() => {
              const waiter = pending.get(id)
              if (!waiter) return
              pending.delete(id)
              waiter.reject(new Error('R15 CDP command timed out: ' + method))
            }, timeoutMs)
            pending.set(id, { resolve: sendResolve, reject: sendReject, timer: commandTimer })
            try { socket.send(JSON.stringify({ id, method, params })) }
            catch (error) { clearTimeout(commandTimer); pending.delete(id); sendReject(error) }
          })
        },
        async evaluate(expression) {
          const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })
          if (result && result.exceptionDetails) throw new Error('R15 CDP evaluation failed: ' + String(result.exceptionDetails.text || 'exception'))
          return result && result.result ? result.result.value : undefined
        },
        captureScreenshot() { return this.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }) },
        close() { try { socket.close() } catch (_) {} },
      }
      resolve(cdp)
    })
    socket.on('message', (data) => {
      let message
      try { message = JSON.parse(String(data)) } catch (_) { return }
      if (!message || !Number.isInteger(message.id)) return
      const waiter = pending.get(message.id)
      if (!waiter) return
      pending.delete(message.id)
      clearTimeout(waiter.timer)
      if (message.error) waiter.reject(new Error('R15 CDP command failed: ' + String(message.error.message || message.error.code || 'unknown error')))
      else waiter.resolve(message.result || {})
    })
    socket.on('error', (error) => {
      if (!settled) { settled = true; clearTimeout(timer); reject(error) }
      for (const waiter of pending.values()) { clearTimeout(waiter.timer); waiter.reject(error) }
      pending.clear()
    })
    socket.on('close', () => {
      const error = new Error('R15 CDP websocket closed')
      for (const waiter of pending.values()) { clearTimeout(waiter.timer); waiter.reject(error) }
      pending.clear()
    })
  })
}

function createDefaultDependencies() {
  return {
    fs,
    spawn(...args) { return require('node:child_process').spawn(...args) },
    execFileSync(...args) { return require('node:child_process').execFileSync(...args) },
    snapshotProcesses() { return readPowerShellSnapshot(this.execFileSync.bind(this)) },
    portFree: probePortFree,
    wait(ms) { return new Promise((resolve) => setTimeout(resolve, ms)) },
    now() { return Date.now() },
    async getCdpTargets(port) { return requestJson('http://127.0.0.1:' + String(port) + '/json/list') },
    connectCdp(url) { return connectWebSocketCdp(requireFromRunner('ws'), url) },
  }
}

async function assertPreSpawnIdle(dependencies, projectRoot, options = {}) {
  const snapshot = await dependencies.snapshotProcesses()
  assertNoExistingR8Runtime(snapshot, projectRoot, { platform: options.platform || process.platform })
  await dependencies.portFree(VITE_PORT)
  await dependencies.portFree(CDP_PORT)
  return snapshot
}

async function waitForOwnedRuntime(dependencies, expected, options = {}) {
  const attempts = options.attempts || 120
  let lastReason = 'owned launcher has not reported a runtime snapshot'
  for (let index = 0; index < attempts; index += 1) {
    if (options.child && (options.child.exitCode !== null || options.child.signalCode !== null)) {
      throw new Error('R15 launcher exited before its Vite/Electron runtime was proved')
    }
    const snapshot = await dependencies.snapshotProcesses()
    const analysis = inspectOwnedRuntimeSnapshot(snapshot, expected, { platform: options.platform || process.platform })
    if (analysis.ready) return { snapshot, proof: analysis }
    lastReason = analysis.reason || lastReason
    await dependencies.wait(250)
  }
  throw new Error('R15 owned Vite/Electron listeners did not become ready: ' + lastReason)
}

function buildDomFactsExpression(contract, fixtureDir, fixtureManifest) {
  const config = JSON.stringify({
    selectors: contract.selectors,
    fixtureDir,
    fixtureNames: fixtureManifest.map((file) => file.name),
  })
  return '/*R8_DRIVER_DOM_FACTS*/(() => { const c=' + config + '; const q=(s,r=document)=>Array.from(r.querySelectorAll(s)); const norm=(v)=>String(v||"").replace(/\\s+/g," ").trim(); const rect=(el)=>{const r=el.getBoundingClientRect(); const st=getComputedStyle(el); return {visible:r.width>0&&r.height>0&&st.display!=="none"&&st.visibility!=="hidden",disabled:("disabled" in el&&!!el.disabled)||el.getAttribute("aria-disabled")==="true"};}; const badge=q(c.selectors.stepBadge); const rows=q(c.selectors.candidate); const checks=q(c.selectors.candidateCheckbox); const target=q(c.selectors.targetOption); const metadata=q(".batch-import-metadata__list > .batch-import-metadata__item"); const summary=q(c.selectors.resultSummary); const primary=q(c.selectors.confirmButton); const root=q(".batch-import__root-path"); const count=(s)=>{const a=q(s); return a.length===1 ? norm(a[0].textContent) : null;}; return {pageUrl:location.href, appRoot:!!document.querySelector("#app"), targetDialogCount:q(c.selectors.targetDialog).length, targetNames:target.map((e)=>norm(e.innerText||e.textContent)), badgeCount:badge.length, badge:badge.length===1?norm(badge[0].textContent):null, scanProgressCount:q(".batch-import-scan__progress").length, scanErrorCount:q(".batch-import-scan__error").length, rootPath:root.length===1?(root[0].getAttribute("title")||norm(root[0].textContent)):null, candidateCount:rows.length, candidateNames:rows.map((e)=>{const n=e.querySelector(".batch-import__filename");return n?norm(n.textContent):null;}), checkboxCount:checks.length, selectedCandidateCount:checks.filter((e)=>e.checked).length, metadataCount:metadata.length, metadataNames:metadata.map((e)=>{const n=e.querySelector(".batch-import-metadata__name");return n?norm(n.textContent):null;}), metadataTarget:q(".batch-import-metadata__target").map((e)=>norm(e.textContent)), metadataTagInputCount:q("input.batch-import__tag-input").length, metadataTagInputValue:q("input.batch-import__tag-input").length===1?q("input.batch-import__tag-input")[0].value:null, metadataTagChipCount:q(".batch-import__tag-chip").length, confirmPanelCount:q(c.selectors.confirmPanel).length, confirmCounts:{importable:count(".batch-import-confirm__count--ok .batch-import-confirm__count-num"),duplicate:count(".batch-import-confirm__count--dup .batch-import-confirm__count-num"),skipped:count(".batch-import-confirm__count--skip .batch-import-confirm__count-num"),conflict:count(".batch-import-confirm__count--warn .batch-import-confirm__count-num")}, primaryCount:primary.length, primaryState:primary.length===1?rect(primary[0]):null, summaryCount:summary.length, summaryCounts:{succeeded:count(".batch-import-result__item.ok .batch-import-result__count"),duplicate:count(".batch-import-result__item.duplicate .batch-import-result__count"),skipped:count(".batch-import-result__item.skipped .batch-import-result__count"),failed:count(".batch-import-result__item.failed .batch-import-result__count")}, fixtureNames:c.fixtureNames, expectedFixtureDir:c.fixtureDir}; })()'
}

function makeActionExpression(action, contract, exactText) {
  const selectors = contract.selectors
  if (action === 'global-import-entry') {
    return '/*R8_DRIVER_ACTION:global-import-entry*/(() => { const b=Array.from(document.querySelectorAll(' + JSON.stringify(contract.entry.selector) + ')); if(b.length!==1) throw new Error("R8 global import entry is not unique"); const x=b[0]; if(String(x.tagName||"").toUpperCase()!=="BUTTON"||x.getAttribute("data-nav-action")!=="batch-import") throw new Error("R8 global import entry has the wrong action element"); const r=x.getBoundingClientRect(); if(r.width<=0||r.height<=0||r.right<=0||r.bottom<=0||r.left>=window.innerWidth||r.top>=window.innerHeight) throw new Error("R8 global import entry is outside the viewport"); for(let n=x;n;n=n.parentElement){ const s=getComputedStyle(n); const a=n.getBoundingClientRect(); const opacity=Number.parseFloat(s.opacity); if(n.hidden||n.getAttribute("aria-hidden")==="true"||n.getAttribute("aria-disabled")==="true"||("disabled" in n&&!!n.disabled)||a.width<=0||a.height<=0||s.display==="none"||s.visibility==="hidden"||s.visibility==="collapse"||(Number.isFinite(opacity)&&opacity<=0)) throw new Error("R8 global import entry is not visible and enabled"); } if(x.disabled||x.getAttribute("aria-disabled")==="true") throw new Error("R8 global import entry is not visible and enabled"); x.click(); return true; })()'
  }
  if (action === 'target-category') {
    const text = JSON.stringify(exactText)
    return '/*R8_DRIVER_ACTION:target-category*/(() => { const o=Array.from(document.querySelectorAll(' + JSON.stringify(selectors.targetOption) + ')).filter((x)=>String(x.innerText||x.textContent||"").replace(/\\s+/g," ").trim()===' + text + '); if(o.length!==1) throw new Error("R8 target category is not unique"); const r=o[0].getBoundingClientRect(); const s=getComputedStyle(o[0]); if(r.width<=0||r.height<=0||s.display==="none"||s.visibility==="hidden"||o[0].disabled||o[0].getAttribute("aria-disabled")==="true") throw new Error("R8 target category is not visible and enabled"); o[0].click(); return true; })()'
  }
  if (['candidate-next', 'metadata-next', 'final-confirm'].includes(action)) {
    return '/*R8_DRIVER_ACTION:' + action + '*/(() => { const b=Array.from(document.querySelectorAll(' + JSON.stringify(selectors.confirmButton) + ')); if(b.length!==1) throw new Error("R8 primary action is not unique"); const r=b[0].getBoundingClientRect(); const s=getComputedStyle(b[0]); if(r.width<=0||r.height<=0||s.display==="none"||s.visibility==="hidden"||b[0].disabled||b[0].getAttribute("aria-disabled")==="true") throw new Error("R8 primary action is not visible and enabled"); b[0].click(); return true; })()'
  }
  throw new Error('R15 DOM action is not approved: ' + action)
}

function createBrowserDomAdapter(options = {}) {
  const runnerApi = getRunnerApi(options.runnerApi || R8)
  const contract = runnerApi.BATCH_IMPORT_R8_CONTROL_CONTRACT
  const cdp = options.cdp
  const fixtureDir = options.fixtureDir
  const fixtureManifest = options.fixtureManifest
  const wait = options.wait || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  const expectedNames = fixtureManifest.map((file) => file.name).slice().sort()
  if (!cdp || typeof cdp.evaluate !== 'function' || typeof cdp.send !== 'function') throw new Error('R15 browser DOM adapter requires the owned CDP session')

  async function readFacts() { return cdp.evaluate(buildDomFactsExpression(contract, fixtureDir, fixtureManifest)) }
  async function click(action, exactText) {
    const result = await cdp.evaluate(makeActionExpression(action, contract, exactText))
    if (result !== true) throw new Error('R15 DOM action did not return true: ' + action)
    return result
  }
  async function waitFor(predicate, reason, attempts = 120) {
    for (let index = 0; index < attempts; index += 1) {
      const facts = await readFacts()
      if (predicate(facts)) return facts
      await wait(250)
    }
    throw new Error('R15 DOM state did not become ready: ' + reason)
  }
  async function assertRootAndNames(facts, stage) {
    if (!facts || !samePath(facts.rootPath || '', fixtureDir, options.platform || process.platform)) {
      throw new Error('R15 ' + stage + ' did not show the one-shot owned fixture directory')
    }
    if (JSON.stringify((facts.candidateNames || []).slice().sort()) !== JSON.stringify(expectedNames)) {
      throw new Error('R15 ' + stage + ' candidate names do not match the three owned TXT files')
    }
  }

  return Object.freeze({
    async assertCurrentPage(target, getTargets) {
      const targets = await getTargets(CDP_PORT)
      const current = runnerApi.selectUniqueBatchImportR8PageTarget(targets, DEV_ORIGIN)
      if (current.id !== target.id || current.webSocketDebuggerUrl !== target.webSocketDebuggerUrl || current.url !== target.url) {
        throw new Error('R15 unique current CDP page identity changed')
      }
      const facts = await readFacts()
      if (!facts || facts.pageUrl !== DEV_ORIGIN + '/' || facts.appRoot !== true) throw new Error('R15 CDP page is not the exact current-source app root')
      return { id: current.id, url: current.url }
    },
    assertImportEntry() { return runnerApi.assertBatchImportR8UniqueEntry(cdp) },
    clickImportEntry() { return click('global-import-entry') },
    async assertTargetDialog() {
      return waitFor((facts) => facts && facts.targetDialogCount === 1, 'unique target dialog')
    },
    async assertNovelTarget() {
      await runnerApi.assertBatchImportR8SelectorState(cdp, contract.selectors.targetDialog, { count: 1, visible: true })
      return runnerApi.assertBatchImportR8TargetOption(cdp, '小说')
    },
    clickNovelTarget() { return click('target-category', '小说') },
    async assertScanStarted() {
      return waitFor((facts) => facts && (facts.badge === '2' || facts.badge === '3') && facts.scanErrorCount === 0, 'folder source scan state')
    },
    async awaitExpectedScan() {
      const facts = await waitFor((value) => value && value.badge === '3' && value.scanErrorCount === 0 && value.candidateCount === FIXTURE_FILES.length,
        'three candidates from the one-shot native folder chooser')
      await assertRootAndNames(facts, 'scan result')
      return {
        rootPath: facts.rootPath,
        candidateNames: facts.candidateNames,
        selected: facts.selectedCandidateCount,
        nativeOpenDirectory: {
          title: R8_PRELOAD.DIALOG_TITLE,
          properties: ['openDirectory'],
          acceptedOwnedFixturePath: fixtureDir,
          oneShotPreload: true,
          secondAttemptPolicy: 'deny',
        },
      }
    },
    async assertAllCandidatesSelected() {
      const facts = await readFacts()
      await runnerApi.assertBatchImportR8SelectorState(cdp, contract.selectors.candidateCheckbox, {
        count: FIXTURE_FILES.length, minSelectedCandidates: FIXTURE_FILES.length, stepNumber: '3',
      })
      await assertRootAndNames(facts, 'candidate page')
      if (facts.selectedCandidateCount !== FIXTURE_FILES.length) throw new Error('R15 all three candidates must remain selected')
      return { count: facts.candidateCount, selected: facts.selectedCandidateCount, names: facts.candidateNames }
    },
    clickCandidatesNext() { return click('candidate-next') },
    async assertMetadata() {
      const facts = await readFacts()
      await runnerApi.assertBatchImportR8SelectorState(cdp, contract.selectors.stepBadge, { count: 1, exactText: '4', stepNumber: '4' })
      if (facts.metadataCount !== FIXTURE_FILES.length || JSON.stringify((facts.metadataNames || []).slice().sort()) !== JSON.stringify(expectedNames) ||
          JSON.stringify((facts.metadataTarget || []).map((value) => String(value).trim())) !== JSON.stringify(['小说']) ||
          facts.metadataTagInputCount !== 1 || facts.metadataTagInputValue !== '' || facts.metadataTagChipCount !== 0) {
        throw new Error('R15 metadata page does not match the three selected novels and untouched common tags')
      }
      return { count: facts.metadataCount, names: facts.metadataNames, commonTags: [] }
    },
    clickMetadataNext() { return click('metadata-next') },
    async assertConfirmation() {
      const facts = await readFacts()
      await runnerApi.assertBatchImportR8SelectorState(cdp, contract.selectors.stepBadge, { count: 1, exactText: '5', stepNumber: '5' })
      if (facts.confirmPanelCount !== 1 || JSON.stringify(facts.confirmCounts) !== JSON.stringify({ importable: '3', duplicate: '0', skipped: '0', conflict: '0' })) {
        throw new Error('R15 confirmation preflight counts are not exactly 3/0/0/0')
      }
      if (facts.primaryCount !== 1 || !facts.primaryState || facts.primaryState.visible !== true || facts.primaryState.disabled === true) {
        throw new Error('R15 final confirmation button is not unique, visible and enabled')
      }
      return { selected: 3, importable: 3, duplicate: 0, skipped: 0, conflict: 0 }
    },
    clickFinalConfirmation() { return click('final-confirm') },
    async assertSummary() {
      const facts = await waitFor((value) => value && value.summaryCount === 1, 'import result summary')
      const expected = { succeeded: '3', duplicate: '0', skipped: '0', failed: '0' }
      if (JSON.stringify(facts.summaryCounts) !== JSON.stringify(expected)) throw new Error('R15 import result is not exactly 3/0/0/0')
      return { succeeded: 3, duplicate: 0, skipped: 0, failed: 0 }
    },
    readFacts,
  })
}

function createBatchImportR8Steps(options = {}) {
  const runnerApi = getRunnerApi(options.runnerApi || R8)
  const dom = options.dom
  const target = options.target
  const getTargets = options.getTargets
  const state = options.state || {}
  const verifyFixtureIntegrity = typeof options.verifyFixtureIntegrity === 'function' ? options.verifyFixtureIntegrity : async () => true
  if (!dom || !target || typeof getTargets !== 'function') throw new Error('R15 ordered sequence requires the owned page adapters')
  const handlers = {
    'unique-page-target': {
      check: async () => { state.page = await dom.assertCurrentPage(target, getTargets); return true },
      action: async () => true,
    },
    'fixed-viewport': {
      check: async () => true,
      action: async () => { state.viewport = await runnerApi.setAndReadBatchImportR8Viewport(options.cdp); return true },
    },
    'global-import-entry': {
      check: async () => { await dom.assertImportEntry(); return true },
      action: async () => dom.clickImportEntry(),
    },
    'target-category': {
      check: async () => { await dom.assertTargetDialog(); await dom.assertNovelTarget(); return true },
      action: async () => dom.clickNovelTarget(),
    },
    'scan-state': {
      check: async () => { state.scanStarted = await dom.assertScanStarted(); return true },
      action: async () => { state.scan = await dom.awaitExpectedScan(); return true },
    },
    'candidate-state': {
      check: async () => { state.candidates = await dom.assertAllCandidatesSelected(); return true },
      action: async () => dom.clickCandidatesNext(),
    },
    'metadata-state': {
      check: async () => { state.metadata = await dom.assertMetadata(); return true },
      action: async () => dom.clickMetadataNext(),
    },
    'confirm-state': {
      check: async () => { state.confirmation = await dom.assertConfirmation(); return true },
      action: async () => true,
    },
    'final-confirmation': {
      finalConfirmation: true,
      check: async () => {
        if (state.finalConfirmationAttempts !== 0) throw new Error('R15 final confirmation retry is forbidden')
        await verifyFixtureIntegrity()
        await dom.assertConfirmation()
        return true
      },
      action: async () => {
        if (state.finalConfirmationAttempts !== 0) throw new Error('R15 final confirmation retry is forbidden')
        state.finalConfirmationAttempts = 1
        await dom.clickFinalConfirmation()
        return true
      },
    },
    'summary-state': {
      check: async () => { state.summary = await dom.assertSummary(); return true },
      action: async () => true,
    },
  }
  return runnerApi.BATCH_IMPORT_R8_CONTROL_CONTRACT.orderedSteps.map((id) => {
    const handler = handlers[id]
    if (!handler) throw new Error('R15 has no adapter for required R8 step: ' + id)
    return Object.freeze({ id, check: handler.check, action: handler.action, finalConfirmation: handler.finalConfirmation === true })
  })
}

function replaceDiagnosticLiteral(text, value, replacement, caseInsensitive = false) {
  if (!value) return text
  const source = caseInsensitive ? text.toLowerCase() : text
  const needle = caseInsensitive ? value.toLowerCase() : value
  let cursor = 0
  let index = source.indexOf(needle, cursor)
  if (index < 0) return text
  let result = ''
  while (index >= 0) {
    result += text.slice(cursor, index) + replacement
    cursor = index + value.length
    index = source.indexOf(needle, cursor)
  }
  return result + text.slice(cursor)
}

function redactLauncherOutput(text, redactions, clippedPrefix = false) {
  const entries = redactions || []
  const redacted = entries.reduce((value, item) => {
    return replaceDiagnosticLiteral(value, item.value, item.label, item.caseInsensitive)
  }, String(text || ''))
  if (!clippedPrefix || !redacted) return redacted

  let leadingMatch = null
  for (const item of entries) {
    const maximumLength = Math.min(redacted.length, item.value.length - 1)
    for (let length = maximumLength; length >= 5; length -= 1) {
      const actual = redacted.slice(0, length)
      const expected = item.value.slice(item.value.length - length)
      const matches = item.caseInsensitive
        ? actual.toLowerCase() === expected.toLowerCase()
        : actual === expected
      if (matches) {
        if (!leadingMatch || length > leadingMatch.length) leadingMatch = { length, label: item.label }
        break
      }
    }
  }
  if (!leadingMatch) return redacted
  const matchedPrefix = redacted.slice(0, leadingMatch.length)
  const marker = Buffer.byteLength(leadingMatch.label, 'utf8') <= Buffer.byteLength(matchedPrefix, 'utf8')
    ? leadingMatch.label
    : '*'
  return marker + redacted.slice(leadingMatch.length)
}

function keepUtf8TailWithinByteLimit(text, maxBytes) {
  const encoded = Buffer.from(String(text || ''), 'utf8')
  if (encoded.length <= maxBytes) return { text: String(text || ''), truncated: false }
  let start = encoded.length - maxBytes
  while (start < encoded.length && (encoded[start] & 0xC0) === 0x80) start += 1
  return { text: encoded.subarray(start).toString('utf8'), truncated: true }
}

function buildLauncherOutputRedactions(state) {
  const redactions = []
  const seen = new Set()
  function addRoot(value, label) {
    if (typeof value !== 'string' || !value) return
    const isLocalAbsolute = path.isAbsolute(value)
    const isWindowsAbsolute = path.win32.isAbsolute(value)
    if (!isLocalAbsolute && !isWindowsAbsolute) return
    const normalized = isLocalAbsolute ? path.resolve(value) : path.win32.normalize(value)
    const variants = new Set([normalized, normalized.replace(/\\/g, '/'), normalized.replace(/\//g, '\\')])
    for (const variant of variants) {
      const key = 'path:' + variant.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      redactions.push({ value: variant, label, caseInsensitive: true })
    }
  }

  addRoot(state.session && state.session.sessionRoot, '[SESSION_ROOT]')
  const roots = state.roots || {}
  addRoot(roots.tempRoot, '[TEMP_ROOT]')
  addRoot(roots.dataRoot, '[DATA_ROOT]')
  addRoot(roots.profileRoot, '[PROFILE_ROOT]')
  addRoot(roots.fixtureDir, '[FIXTURE_ROOT]')
  addRoot(roots.acceptDir, '[ACCEPT_ROOT]')

  for (const [name, rawValue] of Object.entries(state.launchEnvironment || {})) {
    if (!CREDENTIAL_ENV_NAME_PATTERN.test(name) || rawValue === undefined || rawValue === null) continue
    const value = String(rawValue)
    if (!value) continue
    const key = 'secret:' + value
    if (seen.has(key)) continue
    seen.add(key)
    redactions.push({ value, label: '[REDACTED_ENV]', caseInsensitive: false })
  }
  return redactions.sort((left, right) => right.value.length - left.value.length)
}

function createBoundedOutputCapture(stream, maxBytes = LAUNCHER_OUTPUT_TAIL_MAX_BYTES) {
  const ring = Buffer.alloc(maxBytes)
  const available = !!stream && typeof stream.on === 'function'
  let nextIndex = 0
  let retainedBytes = 0
  let bytesRead = 0
  let truncated = false
  let readError = false

  function onData(chunk) {
    let bytes
    try { bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk) }
    catch (_) { readError = true; return }
    if (bytes.length === 0) return
    const previousBytesRead = bytesRead
    bytesRead = Math.min(Number.MAX_SAFE_INTEGER, bytesRead + bytes.length)
    if (bytes.length >= maxBytes) {
      ring.set(bytes.subarray(bytes.length - maxBytes), 0)
      nextIndex = 0
      retainedBytes = maxBytes
      if (previousBytesRead + bytes.length > maxBytes) truncated = true
      return
    }
    if (retainedBytes + bytes.length > maxBytes) truncated = true
    const firstLength = Math.min(bytes.length, maxBytes - nextIndex)
    ring.set(bytes.subarray(0, firstLength), nextIndex)
    if (firstLength < bytes.length) ring.set(bytes.subarray(firstLength), 0)
    nextIndex = (nextIndex + bytes.length) % maxBytes
    retainedBytes = Math.min(maxBytes, retainedBytes + bytes.length)
  }
  function onError() { readError = true }

  if (available) {
    stream.on('data', onData)
    stream.on('error', onError)
  }

  return {
    snapshot(redactions) {
      let bytes
      if (retainedBytes < maxBytes) bytes = Buffer.from(ring.subarray(0, retainedBytes))
      else if (nextIndex === 0) bytes = Buffer.from(ring)
      else bytes = Buffer.concat([ring.subarray(nextIndex), ring.subarray(0, nextIndex)])
      const decoded = redactLauncherOutput(bytes.toString('utf8'), redactions, truncated)
      const bounded = keepUtf8TailWithinByteLimit(decoded, maxBytes)
      return {
        available,
        tail: bounded.text,
        bytesRead,
        truncated: truncated || bounded.truncated,
        readError,
      }
    },
    dispose() {
      if (available && typeof stream.removeListener === 'function') {
        stream.removeListener('data', onData)
        stream.removeListener('error', onError)
      }
      ring.fill(0)
    },
  }
}

function createLauncherOutputCapture(child) {
  const stdout = createBoundedOutputCapture(child && child.stdout)
  const stderr = createBoundedOutputCapture(child && child.stderr)
  let exitObserved = false
  let observedExitCode = null
  let observedSignal = null
  const onExit = (code, signal) => {
    exitObserved = true
    observedExitCode = code === undefined ? null : code
    observedSignal = signal === undefined ? null : signal
  }
  if (child && typeof child.once === 'function') child.once('exit', onExit)

  return {
    exitStatus() {
      const exitCode = exitObserved
        ? observedExitCode
        : child && child.exitCode !== undefined ? child.exitCode : null
      const signal = exitObserved
        ? observedSignal
        : child && child.signalCode !== undefined ? child.signalCode : null
      return {
        exited: exitObserved || exitCode !== null && exitCode !== undefined || signal !== null && signal !== undefined,
        exitCode: exitCode === undefined ? null : exitCode,
        signal: signal === undefined ? null : signal,
      }
    },
    snapshot(redactions) {
      const exit = this.exitStatus()
      return {
        exitCode: exit.exitCode,
        signal: exit.signal,
        maxTailBytes: LAUNCHER_OUTPUT_TAIL_MAX_BYTES,
        stdout: stdout.snapshot(redactions),
        stderr: stderr.snapshot(redactions),
      }
    },
    dispose() {
      stdout.dispose()
      stderr.dispose()
      if (child && typeof child.removeListener === 'function') child.removeListener('exit', onExit)
    },
  }
}

function disposeLauncherOutputCapture(state) {
  const capture = state.launcherOutputCapture
  if (!capture || !state.cleanup || state.cleanup.processesGone !== true || state.cleanup.portsReleased !== true) return false
  capture.dispose()
  state.launcherOutputCapture = null
  state.launchEnvironment = null
  return true
}

function sanitizeError(error) { return String(error && error.message || error || 'unknown error').slice(0, 1200) }

function makeEvidenceBase(options) {
  const evidence = {
    task: 'batch-import-cdp-runtime-driver-r15',
    generatedAt: new Date().toISOString(),
    status: options.status,
    runtime: 'NOT VERIFIED BY THIS SOURCE-GATE TASK',
    sourceSnapshot: projectSourceEvidence(options.sourceSnapshot),
    fixtureFiles: options.fixtureManifest || [],
    roots: options.roots ? { tempRoot: options.roots.tempRoot, dataRoot: options.roots.dataRoot, profileRoot: options.roots.profileRoot, fixtureDir: options.roots.fixtureDir } : null,
    processProof: options.processProof ? { launcher: options.processProof.launcher, vite: options.processProof.vite, electron: options.processProof.electron, listeners: options.processProof.listeners } : null,
    uiFacts: options.uiState || null,
  }
  if (options.launcherExitDiagnostics) evidence.launcherExitDiagnostics = options.launcherExitDiagnostics
  if (options.processClassifierDiagnostics) evidence.processClassifierDiagnostics = options.processClassifierDiagnostics
  return evidence
}

function createFailureScreenshotWriter(state, dependencies, session) {
  return async function captureFailureScreenshot() {
    if (state.screenshotAttempts >= 1) throw new Error('R15 failure screenshot retry is forbidden')
    state.screenshotAttempts += 1
    if (!state.cdp || typeof state.cdp.captureScreenshot !== 'function') throw new Error('R15 failure screenshot adapter is unavailable')
    const response = await state.cdp.captureScreenshot()
    if (!response || typeof response.data !== 'string') throw new Error('R15 CDP screenshot response has no PNG data')
    const png = Buffer.from(response.data, 'base64')
    if (png.length < 8 || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('R15 failure screenshot is not a PNG')
    const screenshotPath = writeSessionFile(session, FAILURE_SCREENSHOT_FILE, png, { fsImpl: dependencies.fs })
    return { ok: true, file: path.basename(screenshotPath), size: png.length, sha256: sha256(png) }
  }
}

function serializePrivateProcessProof(proof) {
  return proof ? {
    launcher: proof.launcher,
    vite: proof.vite,
    electron: proof.electron,
    descendants: proof.descendants,
    listeners: proof.listeners,
  } : null
}

async function waitForChildExit(child, dependencies, timeoutMs = 15000) {
  if (!child || child.exitCode !== null && child.exitCode !== undefined || child.signalCode !== null && child.signalCode !== undefined) return true
  return new Promise((resolve, reject) => {
    let done = false
    const timer = setTimeout(() => finish(new Error('R15 registered launcher did not exit before cleanup deadline')), timeoutMs)
    function finish(error) {
      if (done) return
      done = true
      clearTimeout(timer)
      child.removeListener('exit', onExit)
      child.removeListener('error', onError)
      if (error) reject(error)
      else resolve(true)
    }
    function onExit() { finish() }
    function onError(error) { finish(error) }
    child.once('exit', onExit)
    child.once('error', onError)
    if (child.exitCode !== null && child.exitCode !== undefined || child.signalCode !== null && child.signalCode !== undefined) finish()
  })
}

function ensureChildSpawned(child, dependencies, timeoutMs = 5000) {
  if (!child || typeof child.on !== 'function' || typeof child.once !== 'function') return Promise.reject(new Error('R15 spawn adapter did not return a ChildProcess'))
  if (Number.isSafeInteger(child.pid) && child.pid > 0) return Promise.resolve(child)
  return new Promise((resolve, reject) => {
    let done = false
    const timer = setTimeout(() => finish(new Error('R15 registered launcher did not emit spawn')), timeoutMs)
    function finish(error) {
      if (done) return
      done = true
      clearTimeout(timer)
      child.removeListener('spawn', onSpawn)
      child.removeListener('error', onError)
      if (error) reject(error)
      else resolve(child)
    }
    function onSpawn() { if (Number.isSafeInteger(child.pid) && child.pid > 0) finish(); else finish(new Error('R15 spawned child has no exact PID')) }
    function onError(error) { finish(error) }
    child.once('spawn', onSpawn)
    child.once('error', onError)
  })
}

function validateCdpTarget(target, platform = process.platform) {
  const selected = R8.selectUniqueBatchImportR8PageTarget([target], DEV_ORIGIN)
  let ws
  try { ws = new URL(selected.webSocketDebuggerUrl) } catch (_) { throw new Error('R15 selected page websocket URL is invalid') }
  if (!LOOPBACK_CDP_HOSTS.includes(ws.hostname.toLowerCase()) || ws.port !== String(CDP_PORT) || ws.username || ws.password ||
      !/^\/devtools\/page\/[A-Za-z0-9_-]+$/.test(ws.pathname)) throw new Error('R15 selected CDP target is not local to the owned Electron listener')
  const page = new URL(selected.url)
  if (page.href !== DEV_ORIGIN + '/' || page.origin !== DEV_ORIGIN) throw new Error('R15 selected page URL is not the exact source application root')
  return selected
}

async function waitForCdpPage(dependencies, proof, options = {}) {
  for (let attempt = 0; attempt < (options.attempts || 120); attempt += 1) {
    const snapshot = await dependencies.snapshotProcesses()
    assertRecordedProcessesStable(snapshot, proof, { platform: options.platform || process.platform })
    const analysis = inspectOwnedRuntimeSnapshot(snapshot, options.expectedRuntime, { platform: options.platform || process.platform })
    if (!analysis.ready || JSON.stringify(analysis.privateIdentities) !== JSON.stringify(proof.privateIdentities)) {
      throw new Error('R15 process/listener ownership changed while waiting for the CDP page')
    }
    let targets
    try { targets = await dependencies.getCdpTargets(CDP_PORT) }
    catch (error) {
      if (attempt + 1 >= (options.attempts || 120)) throw error
      await dependencies.wait(250)
      continue
    }
    try {
      const selected = R8.selectUniqueBatchImportR8PageTarget(targets, DEV_ORIGIN)
      return validateCdpTarget(selected, options.platform || process.platform)
    } catch (error) {
      if (/exactly one matching CDP page target; found=0/.test(sanitizeError(error))) {
        await dependencies.wait(250)
        continue
      }
      throw error
    }
  }
  throw new Error('R15 unique current-source CDP page did not become available')
}

async function cleanupOwnedRuntime(state, options = {}) {
  const dependencies = options.dependencies
  const runnerApi = getRunnerApi(options.runnerApi || R8)
  const fsImpl = dependencies.fs
  const result = { cdpClosed: false, launcherStopRequested: false, launcherExited: false, processesGone: false, portsReleased: false, rootsRemoved: false, errors: [] }
  try {
    if (state.cdp && typeof state.cdp.close === 'function') { state.cdp.close(); result.cdpClosed = true }
  } catch (error) { result.errors.push('cdp-close: ' + sanitizeError(error)) }

  let snapshotBeforeStop = null
  if (state.childHandle && state.child && state.processProof) {
    try {
      snapshotBeforeStop = await dependencies.snapshotProcesses()
      assertRecordedProcessesStable(snapshotBeforeStop, state.processProof, { platform: state.platform })
      runnerApi.cleanupBatchImportR8OwnedChild(state.childHandle, dependencies.terminateTree)
      result.launcherStopRequested = true
      await waitForChildExit(state.child, dependencies, options.exitTimeoutMs || 15000)
      result.launcherExited = true
    } catch (error) { result.errors.push('launcher-stop: ' + sanitizeError(error)) }
  } else if (state.childHandle && state.child) {
    try {
      // The launcher is registered even when a child identity proof fails. The helper is
      // invoked only if its PID and process snapshot still agree with the ChildProcess.
      const snapshot = await dependencies.snapshotProcesses()
      const launcher = snapshot.processes.map(normalizeProcessRecord).find((item) => item.pid === state.child.pid)
      if (launcher && state.registeredLauncherIdentity && !sameProcessIdentity(launcher, state.registeredLauncherIdentity, state.platform)) {
        throw new Error('registered launcher identity drifted; refusing process termination')
      }
      runnerApi.cleanupBatchImportR8OwnedChild(state.childHandle, dependencies.terminateTree)
      result.launcherStopRequested = true
      await waitForChildExit(state.child, dependencies, options.exitTimeoutMs || 15000)
      result.launcherExited = true
    } catch (error) { result.errors.push('launcher-stop: ' + sanitizeError(error)) }
  }

  let finalSnapshot = null
  try {
    finalSnapshot = await dependencies.snapshotProcesses()
    if (state.processProof) verifyAllRecordedProcessesExited(finalSnapshot, state.processProof)
    const childPidPresent = state.child && finalSnapshot.processes.map(normalizeProcessRecord).some((item) => item.pid === state.child.pid)
    if (childPidPresent) throw new Error('registered launcher PID remains after stop')
    result.processesGone = true
    assertTargetPortsReleased(finalSnapshot)
    result.portsReleased = true
  } catch (error) { result.errors.push('process-or-port-verification: ' + sanitizeError(error)) }

  if (state.roots && result.processesGone && result.portsReleased) {
    try {
      verifyRootIdentity(state.roots, state.rootIdentity, runnerApi, fsImpl, state.platform)
      verifyFixtureDirectoryForCleanup(state.roots, state.fixtureManifest, { fsImpl, platform: state.platform })
      result.rootsRemoved = state.roots.cleanup() === true
      if (!result.rootsRemoved) throw new Error('runner-owned roots were already cleaned or cleanup returned false')
    } catch (error) { result.errors.push('owned-root-cleanup: ' + sanitizeError(error)) }
  } else if (state.roots) {
    result.errors.push('owned-root-cleanup: preserved because process/port ownership could not be verified')
  }

  if (state.session) {
    try {
      const record = {
        task: 'batch-import-cdp-runtime-driver-r15',
        status: result.errors.length ? 'CLEANUP_INCOMPLETE' : 'CLEANUP_VERIFIED',
        generatedAt: new Date().toISOString(),
        cleanup: result,
        sourceSnapshot: projectSourceEvidence(state.sourceSnapshot),
        processProof: serializePrivateProcessProof(state.processProof),
        processClassifierDiagnostics: state.processClassifierDiagnostics || null,
        primaryFailure: state.primaryFailure || null,
      }
      writeSessionJson(state.session, CLEANUP_EVIDENCE_FILE, record, { fsImpl })
    } catch (error) { result.errors.push('cleanup-evidence: ' + sanitizeError(error)) }
  }
  state.cleanup = result
  if (result.errors.length) throw new Error(result.errors.join('; '))
  return result
}

async function runImportSequence(state, options = {}) {
  const runnerApi = getRunnerApi(options.runnerApi || R8)
  const dom = createBrowserDomAdapter({
    runnerApi, cdp: state.cdp, fixtureDir: state.roots.fixtureDir, fixtureManifest: state.fixtureManifest,
    wait: options.dependencies.wait.bind(options.dependencies), platform: state.platform,
  })
  const steps = createBatchImportR8Steps({ runnerApi, dom, target: state.target, getTargets: options.dependencies.getCdpTargets.bind(options.dependencies),
    cdp: state.cdp, state: state.uiState,
    verifyFixtureIntegrity: () => {
      verifyRootIdentity(state.roots, state.rootIdentity, runnerApi, options.dependencies.fs, state.platform)
      return verifyFixtureFiles(state.roots, state.fixtureManifest, { fsImpl: options.dependencies.fs, platform: state.platform })
    } })
  const captureFailureScreenshot = createFailureScreenshotWriter(state, options.dependencies, state.session)
  return runnerApi.runBatchImportR8Sequence({
    steps,
    captureFailureScreenshot,
    writeEvidence: async (outcome) => {
      const record = makeEvidenceBase({
        status: outcome.failure ? 'FAILED' : 'SEQUENCE_COMPLETED',
        sourceSnapshot: state.sourceSnapshot,
        fixtureManifest: state.fixtureManifest.map((file) => ({ name: file.name, size: file.size, sha256: file.sha256 })),
        roots: state.roots,
        processProof: state.processProof,
        processClassifierDiagnostics: state.processClassifierDiagnostics,
        uiState: { ...state.uiState, sequenceOutcome: outcome },
      })
      record.cleanupPending = true
      record.screenshotAttempts = state.screenshotAttempts
      writeSessionJson(state.session, EVIDENCE_FILE, record, { fsImpl: options.dependencies.fs })
    },
    cleanupOwnedProcesses: async () => cleanupOwnedRuntime(state, options),
  })
}

async function handlePreSequenceFailure(state, error, options = {}) {
  const dependencies = options.dependencies
  const runnerApi = getRunnerApi(options.runnerApi || R8)
  state.primaryFailure = sanitizeError(error)
  if (error && error.processClassifierDiagnostics) state.processClassifierDiagnostics = error.processClassifierDiagnostics
  if (!state.processProof && state.launcherOutputCapture && state.launcherOutputCapture.exitStatus().exited) {
    state.launcherExitDiagnostics = state.launcherOutputCapture.snapshot(buildLauncherOutputRedactions(state))
  }
  let screenshot = null
  if (state.session && state.cdp && state.screenshotAttempts < 1) {
    try { screenshot = await createFailureScreenshotWriter(state, dependencies, state.session)() }
    catch (captureError) { state.screenshotError = sanitizeError(captureError) }
  }
  if (state.session) {
    try {
      writeSessionJson(state.session, EVIDENCE_FILE, makeEvidenceBase({
        status: 'FAILED_BEFORE_SEQUENCE', sourceSnapshot: state.sourceSnapshot,
        fixtureManifest: (state.fixtureManifest || []).map((file) => ({ name: file.name, size: file.size, sha256: file.sha256 })),
        roots: state.roots, processProof: state.processProof, uiState: state.uiState || null,
        launcherExitDiagnostics: state.launcherExitDiagnostics,
        processClassifierDiagnostics: state.processClassifierDiagnostics,
      }), { fsImpl: dependencies.fs })
    } catch (evidenceError) { state.evidenceError = sanitizeError(evidenceError) }
  }
  let cleanupError = null
  try { await cleanupOwnedRuntime(state, options) }
  catch (cleanupFailure) { cleanupError = sanitizeError(cleanupFailure) }
  return {
    ok: false,
    failure: state.primaryFailure,
    screenshot,
    screenshotError: state.screenshotError || null,
    evidenceError: state.evidenceError || null,
    launcherExitDiagnostics: state.launcherExitDiagnostics || null,
    processClassifierDiagnostics: state.processClassifierDiagnostics || null,
    cleanupError,
    cleanup: state.cleanup || null,
    runnerApiLoaded: !!runnerApi,
  }
}

async function runRuntimeRequest(parsed, options = {}) {
  const dependencies = { ...createDefaultDependencies(), ...(options.dependencies || {}) }
  const runnerApi = getRunnerApi(options.runnerApi || R8)
  const projectRoot = path.resolve(options.projectRoot || PROJECT_ROOT)
  const platform = options.platform || process.platform
  const env = options.env || process.env
  const state = { platform, session: null, roots: null, rootIdentity: null, fixtureManifest: null, sourceSnapshot: null,
    child: null, childHandle: null, registeredLauncherIdentity: null, processProof: null, cdp: null, target: null,
    launcherOutputCapture: null, launcherExitDiagnostics: null, launchEnvironment: null,
    processClassifierDiagnostics: null, screenshotAttempts: 0, uiState: { finalConfirmationAttempts: 0 }, primaryFailure: null }

  try {
    assertCleanEnvironment(env)
    const validatedSession = validateFreshSessionRoot(parsed.sessionRoot, {
      projectRoot, sessionWorkspaceRoot: parsed.sessionWorkspaceRoot || options.sessionWorkspaceRoot,
      fsImpl: dependencies.fs, platform,
    })
    state.sourceSnapshot = (options.verifySourceSnapshot || verifySourceSnapshot)({ projectRoot, fsImpl: dependencies.fs, runnerApi, platform })
    await assertPreSpawnIdle(dependencies, projectRoot, { platform })

    state.session = createSessionEvidenceRoot(validatedSession, { fsImpl: dependencies.fs })
    state.roots = runnerApi.createBatchImportR8Roots()
    state.rootIdentity = captureRootIdentity(state.roots, runnerApi, dependencies.fs, platform)
    state.fixtureManifest = proveFixtureFiles(state.roots, { fsImpl: dependencies.fs, runnerApi, platform })
    const rawContract = runnerApi.buildBatchImportR8LaunchContract(state.roots, { port: CDP_PORT, env: { ...env } })
    const contract = normalizeApprovedPreloadNodeOptions(rawContract)
    validateLaunchContract(contract, state.roots, { projectRoot, platform })
    state.launchEnvironment = contract.env
    verifySessionEvidenceRoot(state.session, dependencies.fs)
    verifyRootIdentity(state.roots, state.rootIdentity, runnerApi, dependencies.fs, platform)
    verifyFixtureFiles(state.roots, state.fixtureManifest, { fsImpl: dependencies.fs, platform })
    assertSameSourceSnapshot(state.sourceSnapshot, (options.verifySourceSnapshot || verifySourceSnapshot)({ projectRoot, fsImpl: dependencies.fs, runnerApi, platform }))
    assertCleanEnvironment(env)

    const finalPreSpawn = await assertPreSpawnIdle(dependencies, projectRoot, { platform })
    state.launchStartedAt = dependencies.now()
    state.child = dependencies.spawn(contract.launcherPath, contract.launcherArgs, {
      cwd: projectRoot, env: { ...contract.env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    })
    state.launcherOutputCapture = createLauncherOutputCapture(state.child)
    await ensureChildSpawned(state.child, dependencies)
    state.childHandle = runnerApi.registerBatchImportR8OwnedChild(state.child)
    const initialProcess = (await dependencies.snapshotProcesses()).processes.map(normalizeProcessRecord).find((item) => item.pid === state.child.pid)
    if (initialProcess) state.registeredLauncherIdentity = Object.freeze({
      pid: initialProcess.pid, parentPid: initialProcess.parentPid, creationDate: initialProcess.creationDate,
      executablePath: initialProcess.executablePath, commandLineSha256: sha256(Buffer.from(initialProcess.commandLine, 'utf8')),
    })
    const electronPath = path.join(projectRoot, 'node_modules', 'electron', 'dist', 'electron.exe')
    const expected = {
      launcherPid: state.child.pid,
      parentPid: process.pid,
      startedAt: state.launchStartedAt,
      nodeExecutable: process.execPath,
      launcherScript: contract.launcherArgs[0],
      viteScript: path.join(projectRoot, 'node_modules', 'vite', 'bin', 'vite.js'),
      viteHelper: resolveInstalledViteHelper(
        projectRoot,
        path.join(projectRoot, 'node_modules', 'vite', 'bin', 'vite.js'),
        { fsImpl: dependencies.fs, platform },
      ),
      electronExecutable: electronPath,
      projectRoot,
      roots: contract.roots,
    }
    const owned = await waitForOwnedRuntime(dependencies, expected, { child: state.child, platform })
    state.processProof = owned.proof
    state.processClassifierDiagnostics = owned.proof.processClassifierDiagnostics || null
    // Re-read the listeners and process tree immediately before opening the CDP endpoint.
    const beforeCdp = await dependencies.snapshotProcesses()
    const currentProof = inspectOwnedRuntimeSnapshot(beforeCdp, expected, { platform })
    state.processClassifierDiagnostics = currentProof.processClassifierDiagnostics || state.processClassifierDiagnostics
    if (!currentProof.ready || JSON.stringify(currentProof.privateIdentities) !== JSON.stringify(state.processProof.privateIdentities)) {
      const error = new Error('R15 launcher/Vite/Electron PID or CreationDate changed before CDP connection')
      error.processClassifierDiagnostics = Object.freeze({
        ...(currentProof.processClassifierDiagnostics || state.processClassifierDiagnostics || {}),
        failureReason: 'process-identity-changed-before-cdp',
        failureCandidateKind: 'process-identity',
        failureCandidateCount: currentProof.privateIdentities ? currentProof.privateIdentities.length : 0,
      })
      throw error
    }
    const page = await waitForCdpPage(dependencies, state.processProof, { platform, expectedRuntime: expected })
    state.target = page
    state.cdp = await dependencies.connectCdp(page.webSocketDebuggerUrl)
    await state.cdp.send('Runtime.enable')
    await state.cdp.send('Page.enable')

    const sequence = await runImportSequence(state, { dependencies, runnerApi })
    state.sequence = sequence
    const result = {
      ok: sequence.ok === true,
      sequence,
      sessionRoot: state.session.sessionRoot,
      screenshotAttempts: state.screenshotAttempts,
      cleanup: state.cleanup || null,
      runtime: 'attempted only when explicitly invoked; not run by R15 source-gate task',
      preSpawnListenerSnapshotEmpty: finalPreSpawn.listeners.filter((item) => [VITE_PORT, CDP_PORT].includes(Number(property(item, ['port', 'LocalPort', 'localPort'], NaN)))).length === 0,
    }
    disposeLauncherOutputCapture(state)
    return result
  } catch (error) {
    try {
      return await handlePreSequenceFailure(state, error, { dependencies, runnerApi })
    } finally {
      disposeLauncherOutputCapture(state)
    }
  }
}

function parseCliArgs(argv, options = {}) {
  if (!Array.isArray(argv) || argv.some((value) => typeof value !== 'string')) throw new Error('R15 CLI arguments must be strings')
  if (argv.length === 0) return Object.freeze({ mode: 'disabled' })
  if (argv.length === 1 && argv[0] === COMPILE_ONLY_FLAG) return Object.freeze({ mode: 'compile-only' })
  if (argv.length !== 3 || argv[0] !== RUNTIME_FLAG || argv[1] !== SESSION_ROOT_FLAG ||
      !argv[2] || argv[2].startsWith('--') || !path.isAbsolute(argv[2])) {
    throw new Error('R15 runtime requires exactly ' + RUNTIME_FLAG + ' ' + SESSION_ROOT_FLAG + ' <new-session-workspace-root>')
  }
  const validated = validateFreshSessionRoot(argv[2], {
    projectRoot: options.projectRoot || PROJECT_ROOT,
    sessionWorkspaceRoot: options.sessionWorkspaceRoot,
    fsImpl: options.fsImpl || options.dependencies && options.dependencies.fs || fs,
    platform: options.platform || process.platform,
  })
  return Object.freeze({
    mode: 'runtime', projectRoot: validated.projectRoot,
    sessionWorkspaceRoot: validated.sessionWorkspaceRoot, sessionRoot: validated.sessionRoot,
  })
}

async function runCli(argv, options = {}) {
  const parsed = parseCliArgs(argv, options)
  if (parsed.mode === 'disabled') return { ok: true, mode: 'disabled', spawned: false }
  if (parsed.mode === 'compile-only') {
    const snapshot = (options.verifySourceSnapshot || verifySourceSnapshot)({
      projectRoot: options.projectRoot || PROJECT_ROOT, fsImpl: options.fsImpl || fs, runnerApi: options.runnerApi || R8,
      platform: options.platform || process.platform,
    })
    return { ok: true, mode: 'compile-only', spawned: false, sourceSnapshot: projectSourceEvidence(snapshot) }
  }
  return runRuntimeRequest(parsed, options)
}

if (require.main === module) {
  runCli(process.argv.slice(2)).then((result) => {
    if (result && result.ok === false) {
      console.error('[r15-batch-import-cdp] FAILED', JSON.stringify({ failure: result.failure || result.sequence && result.sequence.failure || null, cleanupError: result.cleanupError || result.sequence && result.sequence.cleanupError || null }))
      process.exitCode = 1
    } else if (result.mode === 'disabled') {
      console.log('[r15-batch-import-cdp] disabled; no runtime started')
    } else if (result.mode === 'compile-only') {
      console.log('[r15-batch-import-cdp] compile-only source contracts accepted; no runtime started')
    } else {
      console.log('[r15-batch-import-cdp] completed', JSON.stringify({ ok: result.ok, sessionRoot: result.sessionRoot || null, screenshotAttempts: result.screenshotAttempts || 0 }))
    }
  }).catch((error) => {
    console.error('[r15-batch-import-cdp] REFUSED', sanitizeError(error))
    process.exitCode = 1
  })
}

module.exports = {
  CDP_PORT,
  COMPILE_ONLY_FLAG,
  FAILURE_SCREENSHOT_FILE,
  FIXTURE_FILES,
  RUNTIME_FLAG,
  SESSION_ROOT_FLAG,
  SESSION_WORKSPACE_ROOT,
  VITE_PORT,
  assertCleanEnvironment,
  assertNoExistingR8Runtime,
  assertRecordedProcessesStable,
  assertTargetPortsReleased,
  buildDomFactsExpression,
  captureRootIdentity,
  cleanupOwnedRuntime,
  collectDescendants,
  createBatchImportR8Steps,
  createBrowserDomAdapter,
  createNodeRequireOption,
  createDefaultDependencies,
  createSessionEvidenceRoot,
  inspectOwnedRuntimeSnapshot,
  makeActionExpression,
  normalizeApprovedPreloadNodeOptions,
  parseCliArgs,
  proveFixtureFiles,
  runCli,
  runImportSequence,
  runRuntimeRequest,
  samePath,
  validateCdpTarget,
  validateFreshSessionRoot,
  validateLaunchContract,
  verifyAllRecordedProcessesExited,
  verifyFixtureDirectoryForCleanup,
  verifyFixtureFiles,
  verifyRootIdentity,
  verifySameSourceSnapshot: assertSameSourceSnapshot,
  verifySessionEvidenceRoot,
  verifySourceSnapshot,
  writeSessionFile,
  writeSessionJson,
}
