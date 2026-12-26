'use strict'

const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const { EventEmitter } = require('node:events')
const { fileURLToPath, pathToFileURL } = require('node:url')
const { performance } = require('node:perf_hooks')
const { setTimeout: delay } = require('node:timers/promises')

const tables = ['games', 'novel', 'video', 'singleImage']
const canary = ['PRIVATE', 'CANARY', '7429'].join('_')
const root = process.env.MYHUB_STARTUP_ROOT
const slot = process.env.MYHUB_STARTUP_SLOT
const size = Number(process.env.MYHUB_STARTUP_SIZE)
const seedMode = process.env.MYHUB_STARTUP_MODE === 'seed'
const data = process.env.GRM_TEMP_DATA_ROOT
const target = path.join(data || '.', 'SaveData', 'database.db')
const witness = { ok: false, stage: 'OWNERSHIP', size, electron: process.versions.electron }

function check(condition, stage) {
  if (!condition) {
    witness.stage = stage
    throw new Error(stage)
  }
}

function same(a, b) {
  return a.toLowerCase() === b.toLowerCase()
}

function physical(directory) {
  const stat = fs.lstatSync(directory)
  return stat.isDirectory() && !stat.isSymbolicLink() && same(fs.realpathSync(directory), directory)
}

function checkOwned() {
  check(process.platform === 'win32' && process.versions.electron === '45.3.3' &&
    [120, 10_000, 100_000].includes(size), 'ENGINE_OR_SCALE')
  check(root && slot && data && /^myhub-s00-startup-[a-f0-9]{32}$/.test(path.basename(root)) &&
    same(path.dirname(__dirname), root) && path.basename(__dirname) === 'application' &&
    same(path.dirname(slot), root) && new RegExp('^' + size + '-(seed|[0-9]{2})$').test(path.basename(slot)) &&
    same(data, path.join(root, 'data-' + size)) && [root, slot, __dirname, data].every(physical), 'OWNERSHIP')
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'))
  check(manifest.probe === 's00-electron-startup' && manifest.smoke === (size === 120), 'OWNERSHIP')
}

function save() {
  fs.writeFileSync(path.join(slot, 'witness.json'), JSON.stringify(witness) + '\n')
}

// Product stdout and stderr go to the null sink in the runner.
function denyHostIo() {
  const deny = () => { throw new Error('EXTERNAL_IO_BLOCKED') }
  const net = require('node:net')
  net.Socket.prototype.connect = deny
  net.Server.prototype.listen = deny
  require('node:dgram').createSocket = deny
  const dns = require('node:dns')
  for (const api of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype]) {
    for (const name of Object.getOwnPropertyNames(api)) {
      if (/^(lookup|resolve|reverse)/.test(name) && typeof api[name] === 'function') api[name] = deny
    }
  }
  const children = require('node:child_process')
  for (const action of ['exec', 'execSync', 'execFile', 'execFileSync', 'spawn', 'spawnSync', 'fork']) {
    children[action] = deny
  }
  Module.syncBuiltinESMExports()
  globalThis.fetch = async () => deny()
}

async function seed() {
  witness.stage = 'SEED_DATABASE'
  fs.mkdirSync(path.dirname(target))
  const sqlite = require('./electron/database/sqlite.js')
  const Database = require('better-sqlite3')
  const facets = require('./electron/database/facet-index-repository.js')
  sqlite.__setTestDbPath(target)
  try {
    const initialized = await sqlite.initializeDatabase({ backupDir: path.join(data, 'migration-backups') })
    check(initialized.ok, 'SEED_MIGRATION_FAILED')
    const db = new Database(target, { fileMustExist: true })
    try {
      const insert = tables.map(table => db.prepare('INSERT INTO "' + table + '" (id,jsonData,timestamp) VALUES (?,?,?)'))
      const date = '2026-01-01T00:00:00.000Z'
      db.transaction(() => {
        for (let index = 0; index < size; index++) {
          const table = index % tables.length
          const id = 's00-' + String(index).padStart(6, '0')
          insert[table].run(id, JSON.stringify({
            id, name: 'Synthetic item ' + id, description: canary,
            resourceType: tables[table], addedDate: date, tags: ['s00-startup'],
          }), date)
        }
      })()
      for (const table of tables) {
        const count = db.prepare('SELECT count(*) AS count FROM "' + table + '"').get().count
        check(count === size / tables.length, 'SEED_COUNT_MISMATCH')
      }
      const indexed = facets.ensure(db)
      check(indexed.ok && indexed.refreshed === size, 'SEED_INDEX_FAILED')
      witness.sqliteVersion = db.prepare('SELECT sqlite_version() AS version').get().version
    } finally {
      db.close()
    }
  } finally {
    sqlite.__resetTestDbPath()
  }
  witness.ok = true
  witness.stage = 'SEEDED'
}

function outside(url) {
  if (/^(data|blob|about):/i.test(url)) return false
  if (!/^file:/i.test(url)) return true
  try {
    const targetFile = fileURLToPath(url)
    return ![path.join(__dirname, 'dist'), path.join(__dirname, 'public')].some(directory => {
      const relative = path.relative(directory, targetFile)
      return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
    })
  } catch {
    return true
  }
}

function configureElectron(electron) {
  const { app, session, shell, dialog, BrowserWindow } = electron
  witness.stage = 'SET_APP_PATH'
  app.setAppPath(__dirname)
  for (const name of ['userData', 'sessionData', 'logs', 'crashDumps', 'home', 'documents', 'downloads', 'desktop']) {
    witness.stage = 'SET_PROFILE_' + name.toUpperCase()
    const directory = path.join(slot, 'profile', name)
    fs.mkdirSync(directory, { recursive: true })
    app.setPath(name, directory)
  }

  // Background Chromium requests have no hostname resolution, and each app
  // session denies network URLs before request dispatch.
  witness.stage = 'CHROMIUM_SWITCHES'
  for (const [name, value] of [
    ['disable-background-networking'], ['disable-component-update'], ['disable-domain-reliability'],
    ['disable-sync'], ['no-pings'], ['no-proxy-server'], ['dns-prefetch-disable'],
    ['host-resolver-rules', 'MAP * ~NOTFOUND'],
    ['force-webrtc-ip-handling-policy', 'disable_non_proxied_udp'],
    ['disk-cache-dir', path.join(slot, 'profile', 'chromium-cache')],
  ]) app.commandLine.appendSwitch(name, value)

  witness.stage = 'SYSTEM_INTEGRATION_GUARDS'
  app.setLoginItemSettings = () => { throw new Error('SYSTEM_MODIFICATION_BLOCKED') }
  const tray = class ProbeTray extends EventEmitter {
    isDestroyed() { return this.destroyed === true }
    destroy() { this.destroyed = true; this.removeAllListeners() }
    setToolTip() {}
    setContextMenu() {}
    displayBalloon() {}
  }
  const shortcuts = { register: () => true, unregister() {}, unregisterAll() {} }

  witness.stage = 'SESSION_GUARDS'
  const observed = new WeakSet()
  const observedIo = { blockedRequests: 0, blockedFileRequests: 0, localLoadErrors: 0, preloadErrors: 0, rendererErrors: 0, moduleLoadErrors: 0, disconnectedErrors: 0 }
  witness.observedIo = observedIo
  const configureSession = active => {
    if (observed.has(active)) return
    observed.add(active)
    active.enableNetworkEmulation({ offline: true })
    active.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    active.setPermissionCheckHandler(() => false)
    active.webRequest.onBeforeRequest((details, callback) => {
      const cancel = outside(details.url)
      if (cancel) {
        observedIo.blockedRequests++
        if (details.url.startsWith('file:')) observedIo.blockedFileRequests++
      }
      callback({ cancel })
    })
    active.on('will-download', event => event.preventDefault())
  }
  app.on('session-created', configureSession)
  app.whenReady().then(() => configureSession(session.defaultSession))
  app.on('web-contents-created', (_event, contents) => {
    configureSession(contents.session)
    contents.on('preload-error', () => { observedIo.preloadErrors++ })
    contents.on('did-fail-load', (_event, _code, _description, url) => {
      if (typeof url === 'string' && url.startsWith('file:')) observedIo.localLoadErrors++
    })
    contents.on('console-message', (_event, details, legacyMessage) => {
      const message = details?.message ?? legacyMessage ?? ''
      if (details?.level === 'error' || details === 3) observedIo.rendererErrors++
      if (/module script|dynamically imported module/i.test(message)) observedIo.moduleLoadErrors++
      if (/ERR_INTERNET_DISCONNECTED/i.test(message)) observedIo.disconnectedErrors++
    })
    contents.on('will-navigate', (event, url) => {
      if (outside(url)) event.preventDefault()
    })
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  })

  witness.stage = 'DIALOG_AND_SHELL_GUARDS'
  function blockedDialog() {
    witness.stage = 'UNEXPECTED_DIALOG'
    throw new Error(witness.stage)
  }
  for (const name of ['showErrorBox', 'showMessageBox', 'showMessageBoxSync', 'showOpenDialog',
    'showOpenDialogSync', 'showSaveDialog', 'showSaveDialogSync']) dialog[name] = blockedDialog
  shell.openExternal = async () => { throw new Error('EXTERNAL_IO_BLOCKED') }
  shell.openPath = async () => 'EXTERNAL_IO_BLOCKED'
  shell.showItemInFolder = () => {}
  shell.trashItem = async () => { throw new Error('EXTERNAL_IO_BLOCKED') }

  witness.stage = 'OFFSCREEN_WINDOW_GUARD'
  const showRequested = new WeakSet()
  class ProbeWindow extends BrowserWindow {
    constructor(options = {}) {
      super({
        ...options,
        show: false,
        skipTaskbar: true,
        paintWhenInitiallyHidden: true,
        webPreferences: {
          ...options.webPreferences, offscreen: true, backgroundThrottling: false,
        },
      })
    }

    show() {
      showRequested.add(this)
    }

    showInactive() {
      showRequested.add(this)
    }

    focus() {}
  }
  // Electron's built-in export is read-only on some releases. Intercept its
  // load inside this process without editing production modules on disk.
  const exposed = new Proxy({}, {
    get(_target, name) {
      if (name === 'BrowserWindow') return ProbeWindow
      if (name === 'Tray') return tray
      if (name === 'globalShortcut') return shortcuts
      return electron[name]
    },
  })
  const load = Module._load
  Module._load = function (name, parent, isMain) {
    if (name === 'electron' || name === 'node:electron') return exposed
    return load.call(this, name, parent, isMain)
  }
  return { showRequested, blockedRequests: () => observedIo.blockedRequests }
}

function renderedPixels(image) {
  if (image.isEmpty()) return false
  const pixels = image.toBitmap()
  let samples = 0
  const colors = new Set()
  for (let index = 0; index + 3 < pixels.length; index += 257 * 4) {
    if (!pixels[index + 3]) continue
    samples++
    colors.add(pixels.readUInt32LE(index))
    if (samples > 100 && colors.size >= 12) return true
  }
  return false
}

async function waitUntil(read, timeout, code) {
  const deadline = performance.now() + timeout
  do {
    const value = await withinDeadline(Promise.resolve().then(read), 8_000, code)
    if (value) return value
    await delay(20)
  } while (performance.now() < deadline)
  check(false, code)
}

async function withinDeadline(action, timeout, code) {
  let timer
  try {
    return await Promise.race([action, new Promise((_, reject) => {
      timer = setTimeout(() => {
        witness.stage = code
        reject(new Error(code))
      }, timeout)
    })])
  } finally {
    clearTimeout(timer)
  }
}

async function launch() {
  const stat = fs.lstatSync(target)
  check(stat.isFile() && stat.nlink === 1 && same(fs.realpathSync(target), target), 'FIXTURE_DATABASE_REQUIRED')
  const electron = require('electron')
  const { app, BrowserWindow } = electron
  const guard = configureElectron(electron)

  witness.pid = process.pid
  const owned = new Set([process.pid])
  function updateProcesses() {
    for (const item of app.getAppMetrics()) owned.add(item.pid)
    witness.processes = [...owned]
  }
  app.on('will-quit', () => {
    witness.willQuit = true
    updateProcesses()
    save()
  })
  app.on('quit', (_event, code) => {
    witness.quitCode = code
    save()
  })

  witness.stage = 'BOOTSTRAP'
  require('./electron/bootstrap.js')
  const { getMainWindow } = require('./electron/window/main-window.js')
  const waitForFrame = 35_000
  const watchdog = setTimeout(() => {
    witness.ok = false
    witness.stage = 'CHILD_WATCHDOG'
    save()
    app.quit()
  }, 125_000)
  watchdog.unref()
  let win
  try {
    witness.stage = 'WAIT_FOR_FIRST_SCREEN'
    win = await waitUntil(() => {
      const current = getMainWindow()
      return current && !current.isDestroyed() && guard.showRequested.has(current) && current
    }, waitForFrame, 'MAIN_WINDOW_TIMEOUT')
    win.once('closed', () => { witness.closed = true; save() })
    const contents = win.webContents
    check(!win.isVisible() && BrowserWindow.getAllWindows().every(window => !window.isVisible()), 'NATIVE_WINDOW_VISIBLE')
    const expected = pathToFileURL(path.join(__dirname, 'dist', 'index.html')).href
    check(contents.getURL().split('#')[0] === expected, 'WRONG_RENDERER_ENTRY')
    await waitUntil(async () => {
      const state = await contents.executeJavaScript(`(() => ({
        complete: document.readyState === 'complete',
        shell: Boolean(document.querySelector('.grm-desktop-frame__main-surface')?.getClientRects().length),
        home: Boolean(document.querySelector('[data-testid=home-search-type-surface]')?.getClientRects().length),
        workspaceStart: Boolean(document.querySelector('.workspace-start-page__search')?.getClientRects().length),
        content: Boolean([...document.querySelectorAll('.grm-desktop-frame__main-surface .grm-desktop-frame__page-content h1, .grm-desktop-frame__main-surface .grm-desktop-frame__page-content h2, .grm-desktop-frame__main-surface .grm-desktop-frame__page-content button, .grm-desktop-frame__main-surface .grm-desktop-frame__page-content input')].some(element => element.getClientRects().length && getComputedStyle(element).visibility === 'visible')),
        contentContainer: Boolean(document.querySelector('.grm-desktop-frame__page-content')),
        homeRoute: ["", "#", "#/"].includes(location.hash),
        api: typeof window.electronAPI?.facetsQueryResources === 'function',
        mount: Boolean(document.getElementById('app')?.childElementCount)
      }))()`)
      witness.renderer = state
      return state.shell && (state.home || state.workspaceStart || state.content) && state.api
    }, waitForFrame, 'SHELL_NOT_RENDERED')
    await waitUntil(async () => renderedPixels(await contents.capturePage(undefined, { stayHidden: true })),
      waitForFrame, 'OFFSCREEN_FRAME_MISSING')
    const frameUnixMs = performance.timeOrigin + performance.now()

    witness.stage = 'VERIFY_DATABASE'
    const { getDatabasePath } = require('./electron/database/sqlite.js')
    check(same(getDatabasePath(), target), 'WRONG_DATABASE_LOCATION')
    const result = await withinDeadline(contents.executeJavaScript(`(async () => {
      const report = await window.electronAPI.facetsQueryResources({ limit: 24 })
      return {
        ok: report.success === true,
        total: report.total,
        rows: report.items?.length,
        guarded: report.items?.every(item => /^s00-\\d{6}$/.test(item.resourceId) &&
          item.description === ['PRIVATE', 'CANARY', '7429'].join('_'))
      }
    })()`), 15_000, 'RENDERER_DATABASE_TIMEOUT')
    check(result.ok && result.total === size && result.rows === 24 && result.guarded, 'RENDERER_DATABASE_MISMATCH')
    witness.total = result.total
    witness.readyUnixMs = performance.timeOrigin + performance.now()
    witness.frameUnixMs = frameUnixMs
    const { rss, heapUsed } = process.memoryUsage()
    const metrics = app.getAppMetrics()
    const sumWorkingSets = processes => processes.reduce((sum, item) => sum + item.memory.workingSetSize * 1024, 0)
    witness.memory = {
      mainRssBytes: rss,
      mainHeapUsedBytes: heapUsed,
      electronWorkingSetBytes: sumWorkingSets(metrics),
      rendererWorkingSetBytes: sumWorkingSets(metrics.filter(item => item.pid === contents.getOSProcessId())),
    }
    witness.blockedRequests = guard.blockedRequests()
    updateProcesses()
    witness.ok = true
    witness.stage = 'SAMPLED'
  } finally {
    clearTimeout(watchdog)
    save()
    app.quit()
  }
}

async function main() {
  checkOwned()
  denyHostIo()
  try {
    if (seedMode) {
      check(process.env.ELECTRON_RUN_AS_NODE === '1', 'SEED_MODE_MISMATCH')
      await seed()
      save()
    } else {
      check(!process.env.ELECTRON_RUN_AS_NODE, 'LAUNCH_MODE_MISMATCH')
      await launch()
    }
  } catch (error) {
    witness.ok = false
    const recognized = new Set(['EEXIST', 'ENOENT', 'EPERM', 'EACCES', 'EINVAL', 'MODULE_NOT_FOUND', 'ERR_INVALID_ARG_TYPE'])
    witness.errorCode = recognized.has(error?.code) ? error.code :
      error instanceof TypeError ? 'TYPE_ERROR' : error instanceof RangeError ? 'RANGE_ERROR' : 'PROBE_ERROR'
    save()
    process.exitCode = 1
    if (!seedMode) require('electron').app.quit()
  }
}

main().catch(() => { process.exitCode = 1 })
