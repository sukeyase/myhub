'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL, fileURLToPath } = require('node:url')
const { randomBytes } = require('node:crypto')
const { setTimeout: delay } = require('node:timers/promises')
const { EventEmitter } = require('node:events')
const Module = require('node:module')
const { stagingRoot } = require('./run.cjs')

const electron = require('electron')
const { app, BrowserWindow, safeStorage, session } = electron
const { S02_PROBE_ROOT: root, S02_PROBE_PHASE: phase } = process.env
const same = (left, right) => left.toLowerCase() === right.toLowerCase()
const temp = fs.realpathSync.native(os.tmpdir())
const windowObservations = new WeakMap()
let report
let stage = 'OWNERSHIP'

function verify(value) {
  if (!value) throw new Error(stage)
}

function mark(next, operation) {
  stage = next
  return operation()
}

function record(ok) {
  fs.appendFileSync(report, JSON.stringify({ stage, ok }) + '\n')
}

async function step(next, operation) {
  await mark(next, operation)
  record(true)
}

async function until(predicate, timeout = 12_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    try {
      const result = await predicate()
      if (result) return result
    } catch {
      // A window can still be loading or in the middle of destruction.
    }
    await delay(60)
  }
  throw new Error(stage)
}

function canonical(directory) {
  return fs.lstatSync(directory).isDirectory() && same(fs.realpathSync.native(directory), directory)
}

function inside(directory, filename) {
  const relative = path.relative(directory, filename)
  return Boolean(relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
}

function protectIO(source, browser) {
  const deny = () => { throw new Error('S02_PROBE_IO_BLOCKED') }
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

  stage = 'ISOLATION_PROFILE'
  app.setAppPath(source)
  app.setPath('userData', browser)
  app.setPath('sessionData', browser)
  for (const name of ['logs', 'crashDumps', 'home', 'documents', 'downloads', 'desktop']) {
    const directory = path.join(root, 'profile', name)
    fs.mkdirSync(directory, { recursive: true })
    app.setPath(name, directory)
  }
  stage = 'ISOLATION_SWITCHES'
  for (const [name, value] of [
    ['disable-background-networking'], ['disable-component-update'], ['disable-domain-reliability'],
    ['disable-sync'], ['no-pings'], ['no-proxy-server'], ['dns-prefetch-disable'], ['mute-audio'],
    ['host-resolver-rules', 'MAP * ~NOTFOUND'],
    ['force-webrtc-ip-handling-policy', 'disable_non_proxied_udp'],
    ['disk-cache-dir', path.join(browser, 'chromium-cache')]
  ]) app.commandLine.appendSwitch(name, value)

  stage = 'ISOLATION_SYSTEM'
  app.setLoginItemSettings = deny
  app.setAsDefaultProtocolClient = deny
  app.removeAsDefaultProtocolClient = deny
  app.addRecentDocument = deny
  app.clearRecentDocuments = deny
  const stubs = {}
  for (const [api, names] of [
    ['shell', ['openExternal', 'openPath', 'showItemInFolder', 'trashItem', 'beep', 'writeShortcutLink', 'readShortcutLink']],
    ['dialog', ['showOpenDialog', 'showOpenDialogSync', 'showSaveDialog', 'showSaveDialogSync',
      'showMessageBox', 'showMessageBoxSync', 'showErrorBox']],
    ['clipboard', ['readText', 'readHTML', 'readImage', 'readRTF', 'readBookmark', 'readFindText',
      'read', 'readBuffer', 'availableFormats', 'writeText', 'writeHTML', 'writeImage', 'writeRTF', 'writeBookmark',
      'writeFindText', 'write', 'writeBuffer', 'clear']]
  ]) {
    stubs[api] = new Proxy({}, {
      get(_target, name) {
        return names.includes(name) ? deny : electron[api][name]
      }
    })
  }
  stubs.globalShortcut = { register: () => true, unregister() {}, unregisterAll() {} }
  stubs.Tray = class extends EventEmitter {
    isDestroyed() { return this.destroyed === true }
    destroy() { this.destroyed = true; this.removeAllListeners() }
    setImage() {}
    setToolTip() {}
    setContextMenu() {}
    displayBalloon() {}
  }

  stage = 'ISOLATION_WINDOW'
  stubs.BrowserWindow = new Proxy(BrowserWindow, {
    construct(NativeWindow, [options = {}]) {
      return new NativeWindow({
        ...options, show: false, skipTaskbar: true, paintWhenInitiallyHidden: true,
        webPreferences: { ...options.webPreferences, backgroundThrottling: false }
      })
    }
  })
  app.on('browser-window-created', (_event, win) => {
    const seen = { loaded: false, mainLoadFailed: false, preloadFailed: false, rendererGone: false }
    windowObservations.set(win, seen)
    win.webContents.on('did-finish-load', () => { seen.loaded = true })
    win.webContents.on('did-fail-load', (_event, _code, _message, _url, isMainFrame) => {
      if (isMainFrame) seen.mainLoadFailed = true
    })
    win.webContents.on('preload-error', () => { seen.preloadFailed = true })
    win.webContents.on('render-process-gone', () => { seen.rendererGone = true })
    win.webContents.setAudioMuted(true)
    win.webContents.on('will-attach-webview', event => event.preventDefault())
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.show = () => {}
    win.showInactive = () => {}
    win.focus = () => {}
  })
  const exposed = new Proxy({}, {
    get(_target, name) { return stubs[name] ?? electron[name] }
  })
  const load = Module._load
  Module._load = function (name, parent, isMain) {
    if (name === 'electron' || name === 'node:electron') return exposed
    return load.call(this, name, parent, isMain)
  }

  stage = 'ISOLATION_SESSION'
  const configuredSessions = new WeakSet()
  function configureSession(active) {
    if (configuredSessions.has(active)) return
    configuredSessions.add(active)
    active.enableNetworkEmulation({ offline: true })
    active.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    active.setPermissionCheckHandler(() => false)
    active.setDevicePermissionHandler(() => false)
    active.on('will-download', event => event.preventDefault())
  }

  function localRequest(url) {
    if (/^(about|data|blob):/i.test(url)) return true
    if (!/^file:/i.test(url)) return false
    try {
      const filename = fs.realpathSync.native(fileURLToPath(url))
      return ['dist', 'public'].some(name => inside(path.join(source, name), filename))
    } catch {
      return false
    }
  }

  app.on('session-created', configureSession)
  app.whenReady().then(() => {
    const defaultSession = session.defaultSession
    configureSession(defaultSession)
    const requests = defaultSession.webRequest
    const register = requests.onBeforeRequest.bind(requests)
    function install(productListener) {
      register((details, callback) => {
        if (!localRequest(details.url)) return callback({ cancel: true })
        if (productListener) return productListener(details, callback)
        callback({ cancel: false })
      })
    }
    install()
    // Electron accepts one listener. Keep the probe's network restriction when
    // the production ordinary-file guard registers its own listener.
    requests.onBeforeRequest = productListener => install(productListener)
  }).catch(() => {
    stage = 'ISOLATION_DEFAULT_SESSION'
    record(false)
    app.exit(1)
  })
}

function evaluate(win, operation, ...args) {
  return win.webContents.executeJavaScript('(' + operation.toString() + ')(...' + JSON.stringify(args) + ')')
}

function visible(win, id) {
  return evaluate(win, id => {
    const section = document.getElementById(id)
    return section?.getClientRects().length > 0
  }, id)
}

function submit(win, section, fields) {
  return evaluate(win, (section, fields) => {
    const form = document.querySelector('#' + section + ' form')
    for (const [name, value] of Object.entries(fields)) {
      if (typeof value === 'boolean') form.elements[name].checked = value
      else form.elements[name].value = value
    }
    form.requestSubmit()
    return true
  }, section, fields)
}

function click(win, selector) {
  return evaluate(win, selector => {
    const button = document.querySelector(selector)
    if (!button || button.disabled) return false
    button.click()
    return true
  }, selector)
}

function assets(source) {
  const htmlPath = path.join(source, 'public', 'html', 'private-library.html')
  const preloadPath = path.join(source, 'electron', 'preload', 'private-preload.js')
  return { htmlPath, preloadPath, url: pathToFileURL(htmlPath).href }
}

function sameFileURL(actual, expected) {
  try {
    const parsed = new URL(actual)
    const target = new URL(expected)
    return !parsed.search && !parsed.hash && same(fileURLToPath(parsed), fileURLToPath(target))
  } catch {
    return false
  }
}

function findPrivate(url, section) {
  return until(async () => {
    const win = BrowserWindow.getAllWindows().find(item => sameFileURL(item.webContents.getURL(), url))
    return win && await visible(win, section) && win
  })
}

async function verifyPrivateBridge(win) {
  verify(!win.isVisible() && !win.isFocused() && win.webContents.isAudioMuted())
  verify(await evaluate(win, async () => {
    const status = await window.privateLibrary?.status?.()
    return status?.ok === true && status.available === true &&
      typeof window.electronAPI === 'undefined' && typeof window.require === 'undefined' &&
      typeof window.process === 'undefined'
  }))
}

async function setupAndUnlock(win, password) {
  let recoveryCode
  try {
    await step('ENABLE_UI', async () => {
      verify(await submit(win, 'enable', { adultConfirmed: true, password, confirmation: password }))
      await until(() => visible(win, 'recovery-code'))
      recoveryCode = await evaluate(win, () => document.querySelector('#code').textContent)
      verify(typeof recoveryCode === 'string' && recoveryCode.length > 0 && recoveryCode.length <= 1024)
      verify(await click(win, '#code-saved'))
      await until(() => visible(win, 'unlock'))
      verify(await evaluate(win, () => document.querySelector('#code').textContent === ''))
    })
    await unlock(win, password)
    await step('VERIFY_RECOVERY_UI', async () => {
      verify(await click(win, '#unlocked [data-view="verify"]'))
      verify(await submit(win, 'verify', { recoveryCode }))
      await until(() => visible(win, 'unlocked'))
      verify(await evaluate(win, () => document.querySelector('#verify input').value === ''))
    })
  } finally {
    recoveryCode = undefined
  }
}

async function unlock(win, password) {
  await step('UNLOCK_UI', async () => {
    verify(await submit(win, 'unlock', { password }))
    await until(() => visible(win, 'unlocked'))
    verify(await evaluate(win, async () => (await window.privateLibrary.status()).unlocked === true))
  })
}

async function standalone(source, privateRoot) {
  const wiring = assets(source)
  const { createPrivateStore } = require(path.join(source, 'electron/private/library-store.js'))
  const { createPrivateWindowController } = require(path.join(source, 'electron/private/private-window.js'))
  const store = createPrivateStore({ root: privateRoot, safeStorage })
  let observedWindow
  app.on('browser-window-created', (_event, candidate) => { observedWindow = candidate })
  const controller = createPrivateWindowController({
    electron: require('electron'), store, ...wiring, canOpen: () => true, getTheme: () => ({ theme: 'd', dark: true })
  })
  const locked = () => {
    try { store.withDatabase(() => {}); return false } catch (error) { return error.code === 'PRIVATE_LOCKED' }
  }
  try {
    const cold = phase === 'COLD'
    let win
    await step('SOLO_STORE_STATE', () => {
      verify(BrowserWindow.getAllWindows().length === 0 && store.status().configured === cold && locked())
    })
    await step('SOLO_SYSTEM_STORAGE', () => verify(safeStorage.isEncryptionAvailable()))
    await step('SOLO_STORE_AVAILABLE', () => verify(store.status().available))
    await step('SOLO_CONTROLLER_OPEN', () => verify(controller.open()))
    try {
      await step(cold ? 'COLD_LOCKED' : 'SOLO_OPEN', async () => {
        win = await until(async () => {
          const candidate = observedWindow
          if (!candidate || candidate.isDestroyed() || !await visible(candidate, cold ? 'unlock' : 'enable')) return
          return candidate
        })
        verify(BrowserWindow.getAllWindows().some(item => item.id === win.id))
        verify(sameFileURL(win.webContents.getURL(), wiring.url))
        await verifyPrivateBridge(win)
        verify(!controller.isUnlocked() && locked())
      })
    } catch (error) {
      const failure = stage
      const seen = windowObservations.get(observedWindow)
      const conditions = {
        SOLO_WINDOW_CREATED: Boolean(seen),
        SOLO_WINDOW_LOADED: seen?.loaded === true,
        SOLO_WINDOW_LOAD_CLEAN: seen?.mainLoadFailed === false,
        SOLO_WINDOW_PRELOAD_CLEAN: seen?.preloadFailed === false,
        SOLO_WINDOW_RENDERER_ALIVE: seen?.rendererGone === false,
        SOLO_WINDOW_RETAINED: observedWindow?.isDestroyed() === false,
        SOLO_WINDOW_IN_REGISTRY: BrowserWindow.getAllWindows().some(item => item.id === observedWindow?.id),
        SOLO_PAGE_MATCH: observedWindow?.isDestroyed() === false && sameFileURL(observedWindow.webContents.getURL(), wiring.url),
        SOLO_HIDDEN_MUTED: observedWindow?.isDestroyed() === false && !observedWindow.isVisible() &&
          !observedWindow.isFocused() && observedWindow.webContents.isAudioMuted(),
      }
      if (conditions.SOLO_WINDOW_RETAINED) {
        const dom = await evaluate(observedWindow, async id => {
          let state
          try { state = await window.privateLibrary?.status?.() } catch {}
          return {
            SOLO_DOM: Boolean(document.querySelector('#panel')),
            SOLO_SCRIPT_TAG: Boolean(document.querySelector('script[src$="private-library.js"]')),
            SOLO_STYLESHEET: Boolean(document.querySelector('link[rel="stylesheet"]')?.sheet),
            SOLO_STATUS: state?.ok === true,
            SOLO_STATUS_AVAILABLE: state?.available === true,
            SOLO_BRIDGE_EXCLUSIVE: typeof window.electronAPI === 'undefined' &&
              typeof window.require === 'undefined' && typeof window.process === 'undefined',
            SOLO_SECTION: document.getElementById(id)?.getClientRects().length > 0,
          }
        }, cold ? 'unlock' : 'enable').catch(() => ({}))
        Object.assign(conditions, dom)
      }
      for (const [code, result] of Object.entries(conditions)) {
        stage = code
        record(result)
      }
      stage = failure
      throw error
    }
    if (cold) return

    await setupAndUnlock(win, randomBytes(24).toString('hex'))
    let originalSession = win.webContents.session
    await step('SOLO_OPEN_HANDLE', () => {
      verify(controller.isUnlocked() && store.withDatabase(db => db.prepare('SELECT 1 AS value').get().value) === 1)
    })
    await step('SOLO_LOCK_DESTROY', async () => {
      await click(win, '#lock').catch(() => {})
      await until(() => win.isDestroyed() && !controller.isOpen() && locked())
    })
    await step('SOLO_REOPEN_LOCKED', async () => {
      verify(controller.open())
      const reopened = await findPrivate(wiring.url, 'unlock')
      await verifyPrivateBridge(reopened)
      verify(reopened !== win && reopened.webContents.session !== originalSession && !controller.isUnlocked() && locked())
      originalSession = undefined
    })
  } finally {
    controller.dispose()
    store.close()
  }
}

async function host(source, ordinary, privateRoot, witness) {
  const requireProduct = file => require(path.join(source, 'electron', file))
  const ordinaryFile = path.join(ordinary, 'control.txt')
  const privateFile = path.join(privateRoot, 'protected.txt')
  const canary = 'PRIVATE_CANARY_7429'
  const wiring = assets(source)

  await step('HOST_BOOTSTRAP', () => {
    fs.writeFileSync(ordinaryFile, 'ordinary synthetic control', { flag: 'wx' })
    fs.writeFileSync(privateFile, canary, { flag: 'wx' })
    verify(requireProduct('private/private-host').authorizePrivateSmokeTest({ root, witness }))
    requireProduct('bootstrap.js')
  })
  const { getMainWindow } = requireProduct('window/main-window.js')
  const mainURL = pathToFileURL(path.join(source, 'dist', 'index.html')).href
  let win
  await step('HOST_ORDINARY_READY', async () => {
    win = await until(async () => {
      const candidate = getMainWindow()
      if (!candidate || candidate.isDestroyed() || !sameFileURL(candidate.webContents.getURL().split('#')[0], mainURL)) return
      const ready = await evaluate(candidate, async () => {
        const api = window.electronAPI
        const status = await api?.libraryReviewStatus?.()
        return status?.ok === true && typeof status.libraryId === 'string' &&
          typeof api.privateLibraryOpen === 'function' && typeof api.privateLibraryLock === 'function' &&
          typeof window.privateLibrary === 'undefined' &&
          Boolean(document.querySelector('.grm-desktop-frame__main-surface'))
      })
      return ready && candidate
    }, 25_000)
    verify(!win.isVisible() && !win.isFocused() && win.webContents.isAudioMuted())
    verify(BrowserWindow.getAllWindows().length === 1)
  })

  async function contentIsolated() {
    const outcome = await evaluate(win, async (ordinaryFile, privateFile) => {
      const api = window.electronAPI
      const ordinary = await api.readTextFile(ordinaryFile)
      const privateResult = await api.readTextFile(privateFile)
      return {
        control: ordinary?.success === true && ordinary.content === 'ordinary synthetic control',
        denied: privateResult?.ok === false && privateResult.code === 'UNAUTHORIZED' &&
          privateResult.channel === 'read-text-file' && privateResult.message === '该位置无法访问' &&
          Object.keys(privateResult).sort().join(',') === 'channel,code,message,ok',
        bridge: typeof window.privateLibrary === 'undefined',
      }
    }, ordinaryFile, privateFile)
    verify(outcome.control && outcome.denied && outcome.bridge)
  }

  async function open(section) {
    verify(await evaluate(win, async () => (await window.electronAPI.privateLibraryOpen()).ok === true))
    const dialog = await findPrivate(wiring.url, section)
    await verifyPrivateBridge(dialog)
    return dialog
  }

  async function disguise(enabled) {
    verify(await evaluate(win, async enabled => {
      const api = window.electronAPI
      const commit = await api.sqlitePatchSettings([{ op: 'set', path: ['disguiseMode'], value: enabled }], {})
      return commit?.ok === true && (await api.sqliteGetSettings())?.settings?.disguiseMode === enabled
    }, enabled))
  }

  const password = randomBytes(24).toString('hex')
  let privateWin
  await step('HOST_OPEN', async () => { privateWin = await open('enable') })
  await setupAndUnlock(privateWin, password)
  await step('HOST_UNLOCKED_ISOLATION', contentIsolated)
  await step('HOST_FAST_LOCK', async () => {
    verify(await evaluate(win, async () => (await window.electronAPI.privateLibraryLock()).ok === true))
    await until(() => privateWin.isDestroyed())
    await contentIsolated()
  })

  await step('HOST_REOPEN_LOCKED', async () => { privateWin = await open('unlock') })
  await unlock(privateWin, password)
  await step('HOST_DISGUISE_LOCK', async () => {
    await disguise(true)
    verify(privateWin.isDestroyed())
    verify(await evaluate(win, async () => {
      const result = await window.electronAPI.privateLibraryOpen()
      return result?.ok === false && result.code === 'PRIVATE_UNAVAILABLE'
    }))
    await contentIsolated()
    await disguise(false)
    verify(BrowserWindow.getAllWindows().length === 1)
  })

  for (const [lockEvent, resumeEvent, code] of [
    ['lock-screen', 'unlock-screen', 'HOST_SCREEN_LOCK'],
    ['suspend', 'resume', 'HOST_SUSPEND_LOCK']
  ]) {
    await step('HOST_SYSTEM_REOPEN_LOCKED', async () => { privateWin = await open('unlock') })
    await unlock(privateWin, password)
    await step(code, async () => {
      electron.powerMonitor.emit(lockEvent)
      verify(privateWin.isDestroyed())
      verify(await evaluate(win, async () => {
        const result = await window.electronAPI.privateLibraryOpen()
        return result?.ok === false && result.code === 'PRIVATE_UNAVAILABLE'
      }))
      await contentIsolated()
      electron.powerMonitor.emit(resumeEvent)
      verify(BrowserWindow.getAllWindows().length === 1)
    })
  }
}

async function main() {
  verify(process.platform === 'win32' && process.arch === 'x64' && process.versions.electron === '45.3.3' &&
    !app.isPackaged && ['SOLO', 'COLD', 'HOST'].includes(phase))
  verify(root && same(path.dirname(root), temp) && /^myhub-s02-[a-f0-9]{32}$/.test(path.basename(root)) && canonical(root))
  const source = stagingRoot(process.env.S02_PROBE_SOURCE, temp)
  verify(!same(path.dirname(path.dirname(source)), root))
  const ordinary = path.join(root, 'ordinary')
  const browser = path.join(root, 'browser')
  const privateRoot = path.join(root, 'private')
  verify([ordinary, browser, privateRoot, path.join(root, 'profile')].every(canonical))
  verify(same(process.env.GRM_TEMP_DATA_ROOT, ordinary) && process.env.GRM_SMOKE_TEST === '1')
  const witnessFile = path.join(root, '.myhub-s02-witness')
  const witnessInfo = fs.lstatSync(witnessFile)
  verify(witnessInfo.isFile() && witnessInfo.nlink === 1 && witnessInfo.size === 64 &&
    same(fs.realpathSync.native(witnessFile), witnessFile))
  const witness = fs.readFileSync(witnessFile, 'utf8')
  verify(/^[0-9a-f]{64}$/.test(witness))
  const reportPath = path.join(root, phase + '.jsonl')
  fs.writeFileSync(reportPath, '', { flag: 'wx' })
  report = reportPath
  app.on('window-all-closed', () => {})
  await step('ISOLATION', () => protectIO(source, browser))
  if (phase === 'HOST') {
    await host(source, ordinary, privateRoot, witness)
  } else {
    await app.whenReady()
    await standalone(source, privateRoot)
  }
  stage = phase + '_DONE'
  record(true)
}

const watchdog = setTimeout(() => {
  stage = 'PROBE_DEADLINE'
  if (report) record(false)
  app.exit(1)
}, 55_000)
watchdog.unref()

main().then(() => app.exit(0), () => {
  if (report) record(false)
  app.exit(1)
})
