'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { installPrivateBoundary, isPrivatePathAsync } = require('./ordinary-boundary')
const { createPrivateStore } = require('./library-store')
const { createManagedMedia } = require('./managed-media')
const { createPrivateImportService } = require('./private-import')
const { createPrivateMaintenance } = require('./private-maintenance')
const { createPrivateWindowController } = require('./private-window')

const { createCatalogSessionController, createCatalogDialogs } = require('../services/catalog-session')
const { contains } = require('../services/catalog-health')

const unavailable = Object.freeze({ ok: false, code: 'PRIVATE_UNAVAILABLE' })
const success = Object.freeze({ ok: true })
let authorization
let hostCreated = false
const MAX_SMOKE_HOLD_MS = 120_000

// Only the trusted test bootstrap may supply a witness before main starts.
function authorizePrivateSmokeTest({ root, witness } = {}) {
  if (hostCreated || authorization || typeof root !== 'string' || !path.isAbsolute(root) ||
      typeof witness !== 'string' || !/^[a-f0-9]{64}$/.test(witness)) return false
  authorization = { root, witness }
  return true
}

function ownedPath(filename, type, optional = false) {
  let stat
  try {
    stat = fs.lstatSync(filename)
  } catch (error) {
    if (optional && error.code === 'ENOENT') return
    throw error
  }
  if (stat.isSymbolicLink() || path.relative(filename, fs.realpathSync.native(filename)) ||
      (type === 'directory' ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)) {
    throw new Error('INVALID_PRIVATE_TEST_PATH')
  }
  return stat
}

function validateIsolation(app, permit, ordinaryDataRoot) {
  if (!permit || app.isPackaged !== false || process.platform !== 'win32' ||
      process.env.GRM_SMOKE_TEST !== '1') return null

  const temp = fs.realpathSync.native(os.tmpdir())
  const root = path.resolve(permit.root)
  if (path.relative(permit.root, root) || path.relative(temp, path.dirname(root)) ||
      !/^myhub-s02-[a-f0-9]{32}$/.test(path.basename(root))) return null
  ownedPath(root, 'directory')
  const witnessFile = path.join(root, '.myhub-s02-witness')
  if (ownedPath(witnessFile, 'file').size !== permit.witness.length ||
      fs.readFileSync(witnessFile, 'utf8') !== permit.witness) return null

  const ordinary = path.join(root, 'ordinary')
  const browser = path.join(root, 'browser')
  const privateRoot = path.join(root, 'private')
  if (!path.isAbsolute(ordinaryDataRoot || '') || path.relative(ordinary, ordinaryDataRoot) ||
      ['userData', 'sessionData'].some(name => path.relative(browser, app.getPath(name)))) return null
  ownedPath(ordinary, 'directory')
  ownedPath(browser, 'directory')
  ownedPath(privateRoot, 'directory', true)
  const saveData = path.join(ordinary, 'SaveData')
  ownedPath(saveData, 'directory', true)
  const database = path.join(saveData, 'database.db')
  for (const suffix of ['', '-wal', '-shm', '-journal']) ownedPath(database + suffix, 'file', true)
  return { privateRoot, ordinary, browser, database }
}

function createPrivateHost({ electron, getOrdinaryDataRoot, readOrdinaryState }) {
  const permit = authorization
  authorization = undefined
  hostCreated = true
  const { app, dialog, nativeTheme, powerMonitor, safeStorage } = electron
  let isolation
  let controller
  let activeLibrary
  let screenLocked = false
  let suspended = false
  let quitting = false
  let smokeDeadline
  let smokeTimer
  let theme

  function lock(reason) {
    activeLibrary = undefined
    controller?.lock(reason)
  }

  function admission() {
    if (!isolation || screenLocked || suspended || quitting ||
        (smokeDeadline !== undefined && performance.now() >= smokeDeadline)) return null
    try {
      if (!validateIsolation(app, permit, getOrdinaryDataRoot())) return null
      if (!ownedPath(isolation.database, 'file', true)) return null
      const state = readOrdinaryState(isolation.database)
      if (!state?.library || state.disguise !== false) return null
      return state
    } catch {
      return null
    }
  }

  const handleScreenLock = () => { screenLocked = true; lock('lock-screen') }
  const handleScreenUnlock = () => { screenLocked = false }
  const handleSuspend = () => { suspended = true; lock('suspend') }
  const handleResume = () => { suspended = false }

  function initialize() {
    if (controller || !permit) return
    try {
      isolation = validateIsolation(app, permit, getOrdinaryDataRoot())
      if (!isolation) return
      installPrivateBoundary({ root: isolation.privateRoot, ordinaryRoots: [isolation.ordinary, isolation.browser] })
      const root = isolation.privateRoot
      let maintenance
      const store = createPrivateStore({ root, safeStorage, beginBackupMaintenance: () => maintenance.begin() })
      if (!store.backup.status().available) return
      const managed = createManagedMedia({ root, store })
      maintenance = createPrivateMaintenance(managed)
      const importService = createPrivateImportService({ root, store, managed, dialog })
      controller = createPrivateWindowController({
        electron,
        store,
        importService,
        maintenance,
        htmlPath: path.join(app.getAppPath(), 'public', 'html', 'private-library.html'),
        preloadPath: path.join(__dirname, '..', 'preload', 'private-preload.js'),
        canOpen: () => {
          const state = admission()
          if (!state || state.library !== activeLibrary) return false
          theme = state.theme
          return true
        },
        createCatalog: ({ window, libraryId, assertCurrent }) => createCatalogSessionController({
          resolve: () => ({
            libraryId,
            scope: 'private',
            withDatabase: store.withDatabase,
            assertCurrent,
            monitor: {
              ...createCatalogDialogs(dialog, window),
              async evaluateSource(source) {
                // Only a native dialog selection or an already-confirmed row reaches this callback.
                if (/^[\\/]{2}/.test(source) || contains(isolation.browser, source)) return false
                const blocked = await isPrivatePathAsync(source, { includeAncestors: true })
                assertCurrent()
                return !blocked
              },
              async checkManagedSource(input, checkpoint) {
                try {
                  const handle = managed.issueHandle({ ...input, assertCurrent: checkpoint })
                  const object = managed.openHandle(handle)
                  const firstBlock = await object.readBlock(0)
                  firstBlock.fill(0)
                } catch {
                  checkpoint()
                  return 'unavailable'
                }
                return 'available'
              },
            },
            async readCover(ref, assertCurrent) {
              const { readPrivateCatalogCover } = require('./catalog-cover')
              return readPrivateCatalogCover({ ref, libraryId, store, root, managed, assertCurrent })
            },
          }),
        }),
        getTheme: () => ({
          theme,
          dark: theme === 'dark' || (theme !== 'light' && nativeTheme.shouldUseDarkColors),
        }),
        onLocked: () => { activeLibrary = undefined },
      })
      powerMonitor.on('lock-screen', handleScreenLock)
      powerMonitor.on('unlock-screen', handleScreenUnlock)
      powerMonitor.on('suspend', handleSuspend)
      powerMonitor.on('resume', handleResume)
    } catch {
      shutdown()
    }
  }

  function open() {
    if (!controller) return unavailable
    const state = admission()
    if (!state || (activeLibrary && activeLibrary !== state.library)) lock('library-unavailable')
    if (!state) return unavailable
    activeLibrary = state.library
    return controller.open() ? success : unavailable
  }

  function shouldHoldSmokeWindow() {
    if (!controller || quitting || process.env.GRM_S02_PRIVATE_HOLD_OPEN !== '1') return false
    try {
      if (!validateIsolation(app, permit, getOrdinaryDataRoot())) return false
    } catch {
      return false
    }
    if (smokeDeadline !== undefined) return performance.now() < smokeDeadline
    smokeDeadline = performance.now() + MAX_SMOKE_HOLD_MS
    smokeTimer = setTimeout(() => {
      try {
        shutdown()
      } finally {
        app.exit(1)
      }
    }, MAX_SMOKE_HOLD_MS)
    smokeTimer.unref()
    return true
  }

  function shutdown() {
    quitting = true
    clearTimeout(smokeTimer)
    lock('quit')
    controller?.dispose()
    controller = undefined
    powerMonitor?.removeListener('lock-screen', handleScreenLock)
    powerMonitor?.removeListener('unlock-screen', handleScreenUnlock)
    powerMonitor?.removeListener('suspend', handleSuspend)
    powerMonitor?.removeListener('resume', handleResume)
  }

  return { initialize, open, lock, shutdown, shouldHoldSmokeWindow }
}

module.exports = { authorizePrivateSmokeTest, createPrivateHost }
