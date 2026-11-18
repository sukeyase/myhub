'use strict'

const fs = require('node:fs')
const Module = require('node:module')
const os = require('node:os')
const path = require('node:path')

const CURRENT_CANONICAL_PATH = path.resolve(__dirname, '../../../scripts/round23-resource-accept.cjs')
const VISUAL_CONTRACT_PATH = path.resolve(__dirname, '../../../../deepseek-tasks/results/23-visual-runtime-evidence.cjs')

const RECORDER_OPTIONS_SEAM = 'const recorder = createRecorder(outputDir, { runId })'
const FORMAL_FAILURE_SEAM = [
  '    for (const phaseName of EXPECTED_PHASES.slice(1, -1)) {',
  '      if (!recorder.results.phases.some(item => item.name === phaseName)) recordBlockedChecks(recorder, phaseName, `execution stopped before ${phaseName}`)',
  '    }',
  "    recordMissingChecksForExecutedPhases(recorder, 'execution stopped before this required check')",
].join('\n')
const SAFETY_PATH_SEAM = 'const rootDbPath = resolveSafetyBaselineDatabasePath()'

const REQUIRED_FUNCTION_INJECTIONS = Object.freeze([
  'resolveSafetyBaselineDatabasePath',
  'readBaselineSafety',
  'resolveElectronExecutable',
  'probeElectronAbi',
  'freePort',
  'isPortOpen',
  'spawnOwned',
  'terminateOwnedProcess',
  'waitForCondition',
  'httpGetText',
  'connectMainTarget',
  'probeStartupRootFailClosed',
  'seedIsolatedFixture',
  'buildFixtureDefinition',
  'readProjectSecurityEvidence',
  'runResourceLibraryAcceptance',
  'onFormalFailure',
])

function isPlainRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function requirePlainRecord(value, label) {
  if (!isPlainRecord(value)) throw new TypeError(`${label} must be a plain object`)
  return value
}

function requireOnlyKeys(value, allowed, label) {
  const allowedSet = new Set(allowed)
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !allowedSet.has(key)) throw new TypeError(`${label} has an unsupported own property`)
  }
}

function ownDataValue(value, key, label) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
    throw new TypeError(`${label}.${key} must be an own data property`)
  }
  return descriptor.value
}

function countOccurrences(source, needle) {
  let count = 0
  let cursor = 0
  while (true) {
    const index = source.indexOf(needle, cursor)
    if (index < 0) return count
    count += 1
    cursor = index + needle.length
  }
}

function assertUniqueCanonicalSeams(source) {
  if (typeof source !== 'string') throw new TypeError('canonical source must be a string')
  const normalized = source.replace(/\r\n/g, '\n')
  const seams = [
    ['recorder-options', RECORDER_OPTIONS_SEAM],
    ['failure-finalize', FORMAL_FAILURE_SEAM],
    ['safety-baseline-path', SAFETY_PATH_SEAM],
  ]
  for (const [name, seam] of seams) {
    const count = countOccurrences(normalized, seam)
    if (count !== 1) throw new Error(`current canonical requires one ${name} seam; found ${count}`)
  }
  return true
}

function assertCurrentCanonicalIdentity(candidatePath) {
  if (arguments.length !== 1 || typeof candidatePath !== 'string' || !path.isAbsolute(candidatePath)) {
    throw new TypeError('current canonical identity requires its fixed absolute module path')
  }
  const requestedPath = path.resolve(candidatePath)
  if (requestedPath !== CURRENT_CANONICAL_PATH) throw new Error('current canonical identity mismatch')
  const stat = fs.lstatSync(CURRENT_CANONICAL_PATH)
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('current canonical must be the fixed regular file')
  if (fs.realpathSync(CURRENT_CANONICAL_PATH) !== CURRENT_CANONICAL_PATH) {
    throw new Error('current canonical resolved outside its fixed module identity')
  }
  return CURRENT_CANONICAL_PATH
}

function transformCurrentCanonical(source) {
  assertUniqueCanonicalSeams(source)
  let transformed = source.replace(/\r\n/g, '\n')
  transformed = transformed.replace(
    RECORDER_OPTIONS_SEAM,
    'const recorder = createRecorder(outputDir, { runId, ...injected.recorderOptions })',
  )
  transformed = transformed.replace(
    FORMAL_FAILURE_SEAM,
    '    injected.onFormalFailure(recorder, error)',
  )
  transformed = transformed.replace(
    SAFETY_PATH_SEAM,
    'const rootDbPath = injected.resolveSafetyBaselineDatabasePath()',
  )
  return `${transformed}\nmodule.exports.__round23CurrentControlledRunFormal = runFormal\n`
}

function requireCurrentCanonicalBindings(canonicalExports) {
  const required = [
    '__round23CurrentControlledRunFormal',
    'createRecorder',
    'buildFixtureDefinition',
    'buildFormalElectronLaunchContract',
    'runResourceLibraryAcceptance',
    'resourceLibraryEntryExpression',
  ]
  const bindings = Object.create(null)
  for (const name of required) {
    const descriptor = Object.getOwnPropertyDescriptor(canonicalExports, name)
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value') || typeof descriptor.value !== 'function') {
      throw new Error(`current canonical binding is unavailable: ${name}`)
    }
    bindings[name] = descriptor.value
  }
  return {
    runFormal: bindings.__round23CurrentControlledRunFormal,
    resourceLibraryEntryExpression: bindings.resourceLibraryEntryExpression,
  }
}

function loadCurrentCanonicalModule() {
  const canonicalPath = assertCurrentCanonicalIdentity(CURRENT_CANONICAL_PATH)
  const source = fs.readFileSync(canonicalPath, 'utf8')
  const transformed = transformCurrentCanonical(source)
  const ownedModule = new Module(canonicalPath, module)
  ownedModule.filename = canonicalPath
  ownedModule.paths = Module._nodeModulePaths(path.dirname(canonicalPath))
  ownedModule._compile(transformed, canonicalPath)
  return requireCurrentCanonicalBindings(ownedModule.exports)
}

function resolveOwnedBase(args) {
  requirePlainRecord(args, 'args')
  requireOnlyKeys(args, ['acceptBase', 'keep'], 'args')
  const acceptBase = ownDataValue(args, 'acceptBase', 'args')
  const keep = ownDataValue(args, 'keep', 'args')
  if (keep !== false) throw new Error('controlled runFormal requires keep:false')
  if (typeof acceptBase !== 'string' || !path.isAbsolute(acceptBase)) {
    throw new Error('controlled runFormal requires an absolute owned acceptBase')
  }

  const tempRoot = fs.realpathSync(os.tmpdir())
  const requestedBase = path.resolve(acceptBase)
  const stat = fs.lstatSync(requestedBase)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('acceptBase must be an existing non-link directory')
  const base = fs.realpathSync(requestedBase)
  const relative = path.relative(tempRoot, base)
  const name = path.basename(base)
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('acceptBase must be a direct child of os.tmpdir()')
  }
  if (path.dirname(base) !== tempRoot || relative !== name) {
    throw new Error('acceptBase must be an independent os.tmpdir() child')
  }
  if (!/^round23-visual-(?:r5|current)-[A-Za-z0-9][A-Za-z0-9._-]*$/i.test(name)) {
    throw new Error('acceptBase name must use round23-visual-r5-* or round23-visual-current-*')
  }
  return base
}

function assertOwnedChildPath(candidate, acceptBase, label) {
  if (typeof candidate !== 'string' || !path.isAbsolute(candidate)) {
    throw new Error(`${label} must be an absolute path inside acceptBase`)
  }
  const resolved = path.resolve(candidate)
  const relative = path.relative(acceptBase, resolved)
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`${label} must be a strict child of acceptBase`)
  }

  const parts = relative.split(path.sep)
  let cursor = acceptBase
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]
    if (!part || part === '.' || part === '..') throw new Error(`${label} contains an invalid path segment`)
    cursor = path.join(cursor, part)
    let stat
    try { stat = fs.lstatSync(cursor) }
    catch (error) {
      if (error && error.code === 'ENOENT') break
      throw error
    }
    if (stat.isSymbolicLink()) throw new Error(`${label} cannot pass through a link or junction`)
    if (index < parts.length - 1 && !stat.isDirectory()) throw new Error(`${label} parent must be an owned directory`)
    if (index === parts.length - 1 && !stat.isFile()) throw new Error(`${label} target must be a regular file when it exists`)
  }
  return resolved
}

function normalizeRecorderOptions(value) {
  requirePlainRecord(value, 'injected.recorderOptions')
  requireOnlyKeys(value, ['expectedPhases', 'requiredChecksByPhase', 'requiredArtifacts'], 'injected.recorderOptions')
  const expectedPhases = ownDataValue(value, 'expectedPhases', 'injected.recorderOptions')
  const requiredChecksByPhase = ownDataValue(value, 'requiredChecksByPhase', 'injected.recorderOptions')
  const requiredArtifacts = ownDataValue(value, 'requiredArtifacts', 'injected.recorderOptions')
  if (!Array.isArray(expectedPhases) || expectedPhases.length === 0 || !Array.from(expectedPhases).every(item => typeof item === 'string')) {
    throw new Error('injected.recorderOptions.expectedPhases must be a non-empty string array')
  }
  if (!Array.isArray(requiredArtifacts) || !Array.from(requiredArtifacts).every(item => typeof item === 'string')) {
    throw new Error('injected.recorderOptions.requiredArtifacts must be a string array')
  }
  requirePlainRecord(requiredChecksByPhase, 'injected.recorderOptions.requiredChecksByPhase')
  const checks = Object.create(null)
  for (const key of Reflect.ownKeys(requiredChecksByPhase)) {
    if (typeof key !== 'string') throw new Error('requiredChecksByPhase keys must be strings')
    const phaseChecks = ownDataValue(requiredChecksByPhase, key, 'injected.recorderOptions.requiredChecksByPhase')
    if (!Array.isArray(phaseChecks) || !Array.from(phaseChecks).every(item => typeof item === 'string')) {
      throw new Error(`requiredChecksByPhase.${key} must be a string array`)
    }
    checks[key] = Array.from(phaseChecks)
  }
  if (Object.keys(checks).length === 0) throw new Error('requiredChecksByPhase must not be empty')
  return {
    expectedPhases: Array.from(expectedPhases),
    requiredChecksByPhase: checks,
    requiredArtifacts: Array.from(requiredArtifacts),
  }
}

function normalizeManifestIo(value) {
  requirePlainRecord(value, 'injected.manifestIo')
  requireOnlyKeys(value, ['writeFile', 'rename'], 'injected.manifestIo')
  const writeFile = ownDataValue(value, 'writeFile', 'injected.manifestIo')
  const rename = ownDataValue(value, 'rename', 'injected.manifestIo')
  if (typeof writeFile !== 'function' || typeof rename !== 'function') {
    throw new Error('injected.manifestIo requires own writeFile and rename mocks')
  }
  return { writeFile, rename }
}

function readRequiredInjections(value) {
  requirePlainRecord(value, 'injected')
  requireOnlyKeys(value, [...REQUIRED_FUNCTION_INJECTIONS, 'recorderOptions', 'manifestIo', 'onTempRoot'], 'injected')
  const functions = Object.create(null)
  for (const name of REQUIRED_FUNCTION_INJECTIONS) {
    const candidate = ownDataValue(value, name, 'injected')
    if (typeof candidate !== 'function') throw new Error(`injected.${name} must be an own callable mock`)
    functions[name] = candidate
  }
  const recorderOptions = normalizeRecorderOptions(ownDataValue(value, 'recorderOptions', 'injected'))
  const manifestIo = normalizeManifestIo(ownDataValue(value, 'manifestIo', 'injected'))
  let onTempRoot
  const optionalObserver = Object.getOwnPropertyDescriptor(value, 'onTempRoot')
  if (optionalObserver) {
    if (!Object.prototype.hasOwnProperty.call(optionalObserver, 'value') || typeof optionalObserver.value !== 'function') {
      throw new Error('injected.onTempRoot must be an own callable observer')
    }
    onTempRoot = optionalObserver.value
  }
  return { functions, recorderOptions, manifestIo, onTempRoot }
}

function assertSyntheticSafetySummary(value) {
  requirePlainRecord(value, 'synthetic safety summary')
  const database = ownDataValue(value, 'database', 'synthetic safety summary')
  const backup = ownDataValue(value, 'backup', 'synthetic safety summary')
  const petExists = ownDataValue(value, 'petExists', 'synthetic safety summary')
  requirePlainRecord(database, 'synthetic safety summary.database')
  requirePlainRecord(backup, 'synthetic safety summary.backup')
  const databaseSha = ownDataValue(database, 'sha256', 'synthetic safety summary.database')
  const databaseSize = ownDataValue(database, 'size', 'synthetic safety summary.database')
  const databaseMtime = ownDataValue(database, 'mtimeUtc', 'synthetic safety summary.database')
  const backupSha = ownDataValue(backup, 'sha256', 'synthetic safety summary.backup')
  const backupSize = ownDataValue(backup, 'size', 'synthetic safety summary.backup')
  const backupMtime = ownDataValue(backup, 'mtimeUtc', 'synthetic safety summary.backup')
  if (databaseSha !== 'A'.repeat(64) || databaseSize !== 1 || databaseMtime !== 'synthetic') {
    throw new Error('readBaselineSafety must return the existing synthetic database summary')
  }
  if (backupSha !== 'B'.repeat(64) || backupSize !== 1 || backupMtime !== 'synthetic' || petExists !== false) {
    throw new Error('readBaselineSafety must return the existing synthetic backup and pet summary')
  }
  return value
}

async function runFormalControlled(args, injected) {
  const acceptBase = resolveOwnedBase(args)
  const required = readRequiredInjections(injected)
  const resolverResult = required.functions.resolveSafetyBaselineDatabasePath()
  const safetyPath = assertOwnedChildPath(resolverResult, acceptBase, 'safety baseline path')
  const canonical = loadCurrentCanonicalModule()
  const normalized = Object.create(null)
  for (const name of REQUIRED_FUNCTION_INJECTIONS) normalized[name] = required.functions[name]
  normalized.resolveSafetyBaselineDatabasePath = () => safetyPath
  normalized.readBaselineSafety = rootDbPath => {
    const resolved = assertOwnedChildPath(rootDbPath, acceptBase, 'readBaselineSafety path')
    if (resolved !== safetyPath) throw new Error('readBaselineSafety path differs from the validated owned path')
    return assertSyntheticSafetySummary(required.functions.readBaselineSafety(resolved))
  }
  normalized.recorderOptions = required.recorderOptions
  normalized.manifestIo = required.manifestIo
  if (required.onTempRoot) normalized.onTempRoot = required.onTempRoot
  return canonical.runFormal({ acceptBase, keep: false }, normalized)
}

function loadCurrentCanonicalRunner() {
  if (arguments.length !== 0) throw new TypeError('current canonical loader accepts no source or path override')
  const canonical = loadCurrentCanonicalModule()
  return Object.freeze({
    runFormal: runFormalControlled,
    resourceLibraryEntryExpression: canonical.resourceLibraryEntryExpression,
  })
}

function runCompileOnly() {
  // This historical contract remains a hard prerequisite only for its own lane.
  const visualContracts = require(VISUAL_CONTRACT_PATH)
  const canonical = loadCurrentCanonicalModule()
  const specs = visualContracts.PAGE_SPECS
  const viewportWidths = visualContracts.VIEWPORTS
  if (!Array.isArray(specs) || !Array.isArray(viewportWidths) || !visualContracts.RESOURCE_GAMES_SPEC) {
    throw new Error('current visual contract bindings are unavailable')
  }
  if (typeof visualContracts.pageVisualExpression !== 'function' || typeof visualContracts.CONTROL_STATE_EXPRESSION !== 'string') {
    throw new Error('current visual expression bindings are unavailable')
  }
  for (const spec of specs) new Function('return ' + visualContracts.pageVisualExpression(spec))
  new Function('return ' + visualContracts.pageVisualExpression(visualContracts.RESOURCE_GAMES_SPEC))
  new Function('return ' + visualContracts.CONTROL_STATE_EXPRESSION)
  const visualCheckIds = specs.length * viewportWidths.length + 3
  if (visualCheckIds !== 15 || typeof canonical.runFormal !== 'function') {
    throw new Error('current visual compile contract bindings are incomplete')
  }
  return { compile: 'PASS', visualCheckIds }
}

module.exports = {
  assertCurrentCanonicalIdentity,
  assertUniqueCanonicalSeams,
  loadCurrentCanonicalRunner,
  runCompileOnly,
  runFormal: runFormalControlled,
}
