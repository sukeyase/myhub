'use strict'
// Development-only cold-start vertical slice. No default/user profile admission.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const crypto = require('node:crypto')
const { spawnSync } = require('node:child_process')
const profiles = path.join(os.tmpdir(), 'grm-owned-app-restore-profiles')
let startup = null
let singleInstanceLock = false
let focusPending = false
let rendererReady = false

function isOwnedProfileSelected(env = process.env) {
  if (env.GRM_OWNED_RESTORE_STARTUP === '1' || env.GRM_OWNED_RESTORE_ACTION) return true
  const root = env.GRM_TEMP_DATA_ROOT
  if (typeof root !== 'string' || !root.trim()) return false
  const normalized = path.resolve(root.trim())
  if (path.dirname(normalized) === profiles) return true
  // Alias paths must never let normal startup bypass ownership/admission.
  try { return path.dirname(fs.realpathSync(normalized)) === profiles } catch (_) { return false }
}
function validateOwnedRoot(root) {
  if (process.platform !== 'linux' || typeof root !== 'string' || path.dirname(root) !== profiles ||
      !/^[a-z0-9-]+$/.test(path.basename(root)) || process.env.GRM_TEMP_DATA_ROOT !== root || fs.realpathSync(root) !== root) {
    throw new Error('EXPLICIT_SYNTHETIC_APP_PROFILE_REQUIRED')
  }
  const fd = fs.openSync(path.join(root, 'synthetic-profile.json'), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  try {
    const stat = fs.fstatSync(fd)
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid() || stat.size > 4096) throw new Error('SYNTHETIC_APP_MARKER_REQUIRED')
    const marker = JSON.parse(fs.readFileSync(fd, 'utf8'))
    if (!marker || Object.keys(marker).length !== 2 || marker.kind !== 'grm-owned-app-restore-fixture' || marker.version !== 1) throw new Error('SYNTHETIC_APP_MARKER_REQUIRED')
  } finally { fs.closeSync(fd) }
  return root
}
function openOwnedContext(root = process.env.GRM_TEMP_DATA_ROOT) {
  validateOwnedRoot(root)
  const { createDatabaseRestorePosixFiles } = require('./database-restore-posix-files')
  const engine = require('./database-restore-session')
  const owner = createDatabaseRestorePosixFiles({ Database: require('better-sqlite3'), rootDirectory: root })
  const c = { root, owner, target: path.join(root, 'SaveData', 'database.db'), snapshot: path.join(root, 'snapshot'), stage: path.join(root, '.restore') }
  Object.assign(c, { candidate: path.join(c.stage, 'candidate.db'), rollback: path.join(c.stage, 'rollback.db'), original: path.join(c.stage, 'original-retained.db') })
  const marker = engine.readJson(c, path.join(root, 'synthetic-profile.json'))
  if (Object.keys(marker).length !== 2 || marker.kind !== 'grm-owned-app-restore-fixture' || marker.version !== 1) throw new Error('SYNTHETIC_APP_MARKER_REQUIRED')
  c.verifyRestart = (session, hash) => {
    const child = spawnSync(process.execPath, [path.join(__dirname, 'database-restore-startup-probe.js'), root, hash, session.requestId], {
      encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '', GRM_RESTORE_FAULT: '' }, timeout: 30000, maxBuffer: 1024 * 1024,
    })
    if (child.error || child.status !== 0) throw new Error('FRESH_PROCESS_VERIFICATION_FAILED')
    const result = JSON.parse(child.stdout.trim())
    if (result.ok !== true || result.requestId !== session.requestId || result.sha256 !== hash || result.schemaVersion !== session.schemaVersion) throw new Error('FRESH_PROCESS_VERIFICATION_FAILED')
    return result
  }
  return c
}
function checkAdmission(c, session, journal, value) {
  const fields = ['version', 'kind', 'requestId', 'profile', 'phase', 'schemaVersion', 'bootId']
  if (!value || Object.keys(value).length !== fields.length || fields.some(key => !Object.hasOwn(value, key)) ||
      value.version !== 1 || value.kind !== 'grm-owned-app-startup-admitted' || value.requestId !== session.requestId ||
      value.profile !== c.root || value.schemaVersion !== session.schemaVersion || value.phase !== journal?.phase ||
      !['committed', 'rolled-back'].includes(value.phase) || !/^[a-f0-9-]{36}$/.test(value.bootId)) throw new Error('STARTUP_ADMISSION_INVALID')
  return value
}
async function admitOwnedProfile(c, action) {
  const engine = require('./database-restore-session')
  if (action !== undefined && action !== '' && action !== 'restore') throw new Error('OWNED_STARTUP_ACTION_INVALID')
  const admissionPath = path.join(c.stage, 'startup-admitted.json')
  const existed = engine.present(c.stage)
  let result
  if (existed) {
    const session = engine.loadSession(c)
    const journal = engine.journals(c, session)
    if (engine.present(admissionPath)) {
      const admission = checkAdmission(c, session, journal, engine.readJson(c, admissionPath))
      // Writable app state can legitimately differ from both retained hashes.
      // NEVER invoke rollback recovery once admission was durably granted.
      engine.capture(c, c.target)
      return { context: c, admission, resumed: true, bootId: crypto.randomUUID() }
    }
    result = engine.recover(c)
  } else if (action === 'restore') {
    result = await engine.restore(c)
  } else {
    engine.capture(c, c.target)
    return { context: c, admission: null, bootId: crypto.randomUUID() }
  }
  if (!result || result.ok !== true) throw new Error(result?.code || 'STARTUP_RECOVERY_FAILED')
  const session = engine.loadSession(c)
  const journal = engine.journals(c, session)
  // Incomplete preparation remains visibly blocked; it is not write admission.
  if (!journal || !['committed', 'rolled-back'].includes(journal.phase)) throw new Error('STARTUP_RECOVERY_INCOMPLETE')
  const admission = { version: 1, kind: 'grm-owned-app-startup-admitted', requestId: session.requestId, profile: c.root,
    phase: journal.phase, schemaVersion: session.schemaVersion, bootId: crypto.randomUUID() }
  checkAdmission(c, session, journal, admission)
  engine.writeJson(c, admissionPath, admission)
  // writeExclusiveDurable syncs the file and parent directory before returning.
  return { context: c, admission, resumed: false, bootId: admission.bootId }
}
async function startOwnedProfile(app, launchRequest) {
  const root = validateOwnedRoot(process.env.GRM_TEMP_DATA_ROOT)
  singleInstanceLock = app.requestSingleInstanceLock()
  if (!singleInstanceLock) { app.exit(0); return false }
  app.on('second-instance', () => { focusPending = true })
  require('./profile-process-ownership').acquireProfileProcessOwnership(root)
  const c = openOwnedContext(root)
  require('../utils/data-root').configureDataRoot({ platform: process.platform, isPackaged: app.isPackaged, userData: null })
  const engine = require('./database-restore-session')
  const pending = require('./database-restore-ui-request').readPendingSyntheticRestore(c, { revalidateSnapshot: !engine.present(c.stage) })
  if (launchRequest.mode === 'restore-request' && (!pending || pending.requestId !== launchRequest.requestId)) throw new Error('RESTORE_REQUEST_MISMATCH')
  if (pending) c.snapshot = pending.snapshotDirectory
  startup = await admitOwnedProfile(c, pending ? 'restore' : process.env.GRM_OWNED_RESTORE_ACTION)
  startup.initiatingRequestId = pending?.requestId || null
  console.log('[GRM-OWNED-STARTUP]' + JSON.stringify({ event: 'admitted', initiatingRequestId: startup.initiatingRequestId, requestId: startup.admission?.requestId || null, bootId: startup.bootId, resumed: startup.resumed === true }))
  return true
}
function waitForRendererReady(webContents, timeoutMs = 16000) {
  return new Promise((resolve, reject) => {
    let finished = false
    const finish = (error, value) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      webContents.removeListener('destroyed', gone)
      webContents.removeListener('render-process-gone', gone)
      if (error) reject(error)
      else resolve(value)
    }
    const gone = () => finish(new Error('MAIN_RENDERER_UNAVAILABLE'))
    const timer = setTimeout(() => finish(new Error('MAIN_RENDERER_TIMEOUT')), timeoutMs)
    webContents.once('destroyed', gone)
    webContents.once('render-process-gone', gone)
    if (webContents.isDestroyed()) { gone(); return }
    try {
      Promise.resolve(webContents.executeJavaScript(`new Promise(resolve => {
        let attempts = 0
        const check = () => {
          const state = { bridge: typeof window.electronAPI?.respondAppExit === 'function', mounted: !!document.querySelector('#app')?.__vue_app__ }
          if ((state.bridge && state.mounted) || ++attempts >= 150) resolve(state)
          else setTimeout(check, 100)
        }
        check()
      })`)).then(value => {
        if (webContents.isDestroyed()) gone()
        else finish(null, value)
      }, error => finish(error))
    } catch (error) { finish(error) }
  })
}
function getOwnedRestoreOutcome() {
  if (!rendererReady || !startup?.admission || !startup.initiatingRequestId) return null
  const phase = startup.admission.phase
  if (phase !== 'committed' && phase !== 'rolled-back') return null
  return { context: startup.context, initiatingRequestId: startup.initiatingRequestId,
    requestId: startup.admission.requestId, outcome: phase === 'committed' ? 'restored' : 'rolled-back' }
}
function observeMainWindow(window) {
  if (!startup) return
  if (focusPending) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); focusPending = false }
  const current = startup
  rendererReady = false
  let navigationRevision = 0
  // Reload/navigation revokes the one-boot capability. A fresh application
  // restart is required; do not reuse an acknowledgment from an earlier page.
  window.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) { navigationRevision++; rendererReady = false }
  })
  window.webContents.once('destroyed', () => { rendererReady = false })
  window.webContents.once('render-process-gone', () => { rendererReady = false })
  window.webContents.once('did-finish-load', async () => {
    const observedNavigation = navigationRevision
    try {
      const ready = await waitForRendererReady(window.webContents)
      if (observedNavigation !== navigationRevision) throw new Error('MAIN_RENDERER_NAVIGATED')
      if (!ready || ready.bridge !== true || ready.mounted !== true) throw new Error('MAIN_RENDERER_NOT_READY')
      if (current.admission) {
        const receipt = { version: 1, kind: 'grm-owned-app-started', requestId: current.admission.requestId, initiatingRequestId: current.initiatingRequestId, bootId: current.bootId, pid: process.pid }
        require('./database-restore-session').writeJson(current.context, path.join(current.context.stage, `started-${current.bootId}.json`), receipt)
      }
      rendererReady = true
      // Notification is advisory. A delivery failure cannot revoke durable
      // admission/readiness or alter the restored database.
      if (getOwnedRestoreOutcome()) {
        try { window.webContents.send('database-restore-outcome-ready') } catch (_) {}
      }
      console.log('[GRM-OWNED-STARTUP]' + JSON.stringify({ event: 'main-renderer-ready', initiatingRequestId: current.initiatingRequestId, requestId: current.admission?.requestId || null, bootId: current.bootId, pid: process.pid }))
    } catch (error) {
      // Admission already allows writes. Failure here can NEVER authorize rollback.
      console.error('[GRM-OWNED-STARTUP]' + JSON.stringify({ event: 'startup-incomplete', code: error.message }))
    }
  })
}
module.exports = { getOwnedRestoreOutcome, waitForRendererReady, profiles, isOwnedProfileSelected, openOwnedContext, admitOwnedProfile, startOwnedProfile, observeMainWindow, hasSingleInstanceLock: () => singleInstanceLock, getOwnedStartupContext: () => rendererReady ? startup?.context || null : null }
