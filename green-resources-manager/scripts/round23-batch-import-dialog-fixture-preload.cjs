'use strict'

const fs = require('fs')
const Module = require('module')
const os = require('os')
const path = require('path')

const FLAG_ENV = 'GRM_BATCH_IMPORT_CDP_HARNESS_R8'
const FIXTURE_ENV = 'GRM_BATCH_IMPORT_FIXTURE_DIR'
const OWNER_MARKER = '.grm-batch-import-cdp-r8-owner.json'
const OWNER_SCOPE = 'green-resources-manager/round23/batch-import-cdp-r8'
const DIALOG_TITLE = '选择导入文件夹'
const lifecycleState = {
  status: process.type === 'browser' && process.env[FLAG_ENV] === '1' ? 'waiting' : 'disabled',
  processType: process.type || '',
  installationPoint: '',
  mode: '',
  configured: false,
  reason: '',
  installationError: '',
}

function realpath(fsImpl, inputPath) {
  const fn = fsImpl.realpathSync && fsImpl.realpathSync.native
    ? fsImpl.realpathSync.native
    : fsImpl.realpathSync
  if (typeof fn !== 'function') throw new Error('realpath is unavailable')
  return path.resolve(fn(inputPath))
}

function isStrictlyWithin(parentPath, childPath) {
  const relative = path.relative(path.resolve(parentPath), path.resolve(childPath))
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
}

function samePath(left, right) {
  const a = path.resolve(left)
  const b = path.resolve(right)
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

function denied(reason) {
  return { mode: 'deny', reason }
}

function resolveFixtureDirectory(options = {}) {
  const processType = options.processType
  const env = options.env || {}
  if (processType !== 'browser' || env[FLAG_ENV] !== '1') return { mode: 'disabled' }

  const fsImpl = options.fsImpl || fs
  const tempDirectory = options.tempDirectory || os.tmpdir()
  try {
    const tempDataRoot = env.GRM_TEMP_DATA_ROOT
    const fixtureInput = env[FIXTURE_ENV]
    if (typeof tempDataRoot !== 'string' || !path.isAbsolute(tempDataRoot)) return denied('GRM_TEMP_DATA_ROOT must be absolute')
    if (typeof fixtureInput !== 'string' || !path.isAbsolute(fixtureInput)) return denied('R8 fixture directory must be absolute')

    const tempRootInput = path.resolve(tempDataRoot)
    const tempRootStat = fsImpl.lstatSync(tempRootInput)
    if (tempRootStat.isSymbolicLink() || !tempRootStat.isDirectory()) return denied('approved data root is not a real directory')
    const tempRootReal = realpath(fsImpl, tempRootInput)
    const tempDirectoryReal = realpath(fsImpl, tempDirectory)
    if (!isStrictlyWithin(tempDirectoryReal, tempRootReal)) return denied('approved data root is outside the OS temp directory')

    const markerPath = path.join(tempRootReal, OWNER_MARKER)
    const markerStat = fsImpl.lstatSync(markerPath)
    if (markerStat.isSymbolicLink() || !markerStat.isFile() || markerStat.size > 4096) return denied('R8 ownership marker is not a bounded regular file')
    const marker = JSON.parse(fsImpl.readFileSync(markerPath, 'utf8'))
    if (marker.scope !== OWNER_SCOPE || marker.version !== 1 || typeof marker.runId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(marker.runId) ||
        typeof marker.tempRoot !== 'string' || !path.isAbsolute(marker.tempRoot) ||
        typeof marker.dataRoot !== 'string' || !path.isAbsolute(marker.dataRoot) ||
        typeof marker.fixtureDir !== 'string' || !path.isAbsolute(marker.fixtureDir)) {
      return denied('R8 ownership marker identity is invalid')
    }

    const ownerRootInput = path.resolve(marker.tempRoot)
    const ownerRootStat = fsImpl.lstatSync(ownerRootInput)
    if (ownerRootStat.isSymbolicLink() || !ownerRootStat.isDirectory()) return denied('R8 owner root is not a real directory')
    const ownerRootReal = realpath(fsImpl, ownerRootInput)
    if (!isStrictlyWithin(tempDirectoryReal, ownerRootReal) || !samePath(path.join(ownerRootReal, 'data'), tempRootReal) ||
        !samePath(marker.dataRoot, tempRootReal)) return denied('R8 owner root does not approve this data root')

    const fixtureReal = realpath(fsImpl, path.resolve(fixtureInput))
    const approvedFixtureReal = realpath(fsImpl, marker.fixtureDir)
    if (!isStrictlyWithin(tempRootReal, fixtureReal)) return denied('R8 fixture realpath escaped the approved data root')
    if (!samePath(fixtureReal, approvedFixtureReal)) return denied('R8 fixture does not match the owned fixture directory')
    if (!fsImpl.statSync(tempRootReal).isDirectory() || !fsImpl.statSync(fixtureReal).isDirectory()) {
      return denied('R8 data root and fixture must both be directories')
    }
    return { mode: 'ready', fixturePath: fixtureReal, tempRoot: tempRootReal, runId: marker.runId }
  } catch (error) {
    return denied('R8 path approval failed: ' + String(error && error.message || error))
  }
}

function isExactFolderDialogRequest(args) {
  if (!Array.isArray(args) || args.length !== 2) return false
  const windowRef = args[0]
  const options = args[1]
  if (!windowRef || typeof windowRef !== 'object' || !options || typeof options !== 'object' || Array.isArray(options)) return false
  const optionKeys = Reflect.ownKeys(options)
  if (Object.getPrototypeOf(options) !== Object.prototype || optionKeys.length !== 2 ||
      !optionKeys.includes('title') || !optionKeys.includes('properties')) return false
  const titleDescriptor = Object.getOwnPropertyDescriptor(options, 'title')
  const propertiesDescriptor = Object.getOwnPropertyDescriptor(options, 'properties')
  if (!titleDescriptor || !Object.prototype.hasOwnProperty.call(titleDescriptor, 'value') ||
      !propertiesDescriptor || !Object.prototype.hasOwnProperty.call(propertiesDescriptor, 'value')) return false
  const properties = propertiesDescriptor.value
  if (titleDescriptor.value !== DIALOG_TITLE || !Array.isArray(properties) || properties.length !== 1 ||
      Object.getPrototypeOf(properties) !== Array.prototype || Reflect.ownKeys(properties).length !== 2 ||
      !Reflect.ownKeys(properties).includes('0') || !Reflect.ownKeys(properties).includes('length')) return false
  const directoryMode = Object.getOwnPropertyDescriptor(properties, '0')
  if (!directoryMode || !Object.prototype.hasOwnProperty.call(directoryMode, 'value') || directoryMode.value !== 'openDirectory') return false
  return true
}

function installDialogFixtureHarness(options = {}) {
  const dialog = options.dialog
  const activation = resolveFixtureDirectory(options)
  if (activation.mode === 'disabled') return { active: false, configured: false, mode: 'disabled', getAttemptCount: () => 0 }
  if (!dialog || typeof dialog.showOpenDialog !== 'function') throw new Error('R8 fail-closed dialog hook could not be installed')

  let attempted = false
  let attemptCount = 0
  const wrapped = async function (...args) {
    attemptCount += 1
    if (attempted) throw new Error('R8 dialog denied: one-shot request already consumed')
    attempted = true
    if (activation.mode !== 'ready') throw new Error('R8 dialog denied: ' + activation.reason)
    if (!isExactFolderDialogRequest(args)) throw new Error('R8 dialog denied: request did not exactly match the owned folder chooser')
    return { canceled: false, filePaths: [activation.fixturePath] }
  }

  try {
    dialog.showOpenDialog = wrapped
    if (dialog.showOpenDialog !== wrapped) throw new Error('dialog method is not writable')
  } catch (error) {
    throw new Error('R8 fail-closed dialog hook could not replace showOpenDialog: ' + String(error && error.message || error))
  }
  return {
    active: true,
    configured: activation.mode === 'ready',
    mode: activation.mode,
    reason: activation.reason || '',
    fixturePath: activation.fixturePath || '',
    getAttemptCount: () => attemptCount,
  }
}

function installDialogHookAtElectronLoad() {
  const moduleLoader = Module
  const originalLoad = moduleLoader._load
  if (typeof originalLoad !== 'function') {
    lifecycleState.status = 'failed'
    lifecycleState.installationError = 'Node module loader is unavailable'
    throw new Error('R8 fail-closed dialog hook could not observe Electron startup: Node module loader is unavailable')
  }

  const observedLoad = function (request, parent, isMain) {
    const loaded = originalLoad.apply(this, arguments)
    if (request !== 'electron' || lifecycleState.status !== 'waiting') return loaded

    const dialog = loaded && typeof loaded === 'object' ? loaded.dialog : null
    if (!dialog || typeof dialog.showOpenDialog !== 'function') return loaded

    try {
      const result = installDialogFixtureHarness({ processType: process.type, env: process.env, dialog })
      if (!result.active) throw new Error('R8 dialog hook remained inactive after the exact enabled flag was observed')
      lifecycleState.status = 'installed'
      lifecycleState.installationPoint = 'electron-module-load'
      lifecycleState.mode = result.mode
      lifecycleState.configured = result.configured
      lifecycleState.reason = result.reason || ''
    } catch (error) {
      lifecycleState.status = 'failed'
      lifecycleState.installationError = String(error && error.message || error)
      if (moduleLoader._load === observedLoad) moduleLoader._load = originalLoad
      const failure = new Error('R8 fail-closed dialog hook could not be installed after Electron became available: ' + lifecycleState.installationError)
      console.error('[R8 fail-closed dialog hook]', failure.message)
      throw failure
    }

    if (moduleLoader._load === observedLoad) moduleLoader._load = originalLoad
    return loaded
  }

  try {
    moduleLoader._load = observedLoad
    if (moduleLoader._load !== observedLoad) throw new Error('Node module loader hook is not writable')
  } catch (error) {
    lifecycleState.status = 'failed'
    lifecycleState.installationError = String(error && error.message || error)
    if (moduleLoader._load === observedLoad) moduleLoader._load = originalLoad
    throw new Error('R8 fail-closed dialog hook could not observe Electron startup: ' + lifecycleState.installationError)
  }
}

function getLifecycleState() {
  return Object.freeze({ ...lifecycleState })
}

// NODE_OPTIONS preloads run before Electron publishes its main-process builtins.
// Observe only future Electron module loads, install before returning the first usable
// dialog API to application code, then restore the original loader immediately.
if (process.type === 'browser' && process.env[FLAG_ENV] === '1') installDialogHookAtElectronLoad()

module.exports = {
  FLAG_ENV,
  FIXTURE_ENV,
  OWNER_MARKER,
  OWNER_SCOPE,
  DIALOG_TITLE,
  resolveFixtureDirectory,
  isExactFolderDialogRequest,
  installDialogFixtureHarness,
  getLifecycleState,
}
