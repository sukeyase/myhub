'use strict'

const { randomUUID } = require('node:crypto')
const { resolve } = require('node:path')
const { pathToFileURL } = require('node:url')
const { createLibraryTransfer } = require('./library-transfer')
const { createPrivateSession, clearPrivateSession } = require('./private-session')

const CHANNEL = 'private-transfer:request'
const TIMEOUT = 5 * 60 * 1000
const TITLE = '离线迁移维护'
const LOCKED = Object.freeze({ ok: false, code: 'TRANSFER_MAINTENANCE_REQUIRED' })
const usedLeases = new WeakSet()
const activeHosts = new WeakSet()
const fields = ['direction', 'classification', 'target', 'visibility']
const counts = ['facets', 'groups', 'dossiers', 'progress', 'activity', 'bookmarks', 'cover', 'favorites',
  'tags', 'pages', 'categories', 'folders', 'other']
const publicErrors = new Set([
  'TRANSFER_PAUSED', 'TRANSFER_UNSUPPORTED_SOURCE', 'TRANSFER_DESTINATION_DENIED',
  'TRANSFER_INVALID_REQUEST', 'TRANSFER_LIBRARY_MISMATCH', 'TRANSFER_NOT_FOUND',
  'TRANSFER_CONFLICT', 'TRANSFER_STALE', 'TRANSFER_CONFIRMATION_REQUIRED',
  'TRANSFER_UNSUPPORTED_RELATION', 'TRANSFER_CHANGED', 'TRANSFER_RECOVERY_REQUIRED'
])

function exactKeys(payload, keys) {
  return payload && typeof payload === 'object' && !Array.isArray(payload) &&
    Object.keys(payload).length === keys.length && keys.every(key => Object.hasOwn(payload, key))
}

function isSelection(payload) {
  if (payload.direction === 'to-private') {
    return ['general', 'adult', 'unknown'].includes(payload.classification) &&
      payload.target === 'private' && payload.visibility === 'private'
  }
  return payload.direction === 'to-ordinary' && payload.classification === 'general' &&
    payload.target === 'ordinary' && payload.visibility === 'ordinary'
}

function safely(work) {
  try { work() } catch {
    // Finish revocation even if Electron is already closing the window.
  }
}

function createTransferWizard({ electron, authorizedMaintenance, getTheme }) {
  const base = resolve(__dirname, '../../public/html/private-transfer')
  const entryURL = pathToFileURL(base + '.html').href
  const assets = new Map([
    [pathToFileURL(base + '.css').href, 'stylesheet'],
    [pathToFileURL(base + '.js').href, 'script']
  ])
  let current
  let disposed = false
  let opening = false

  function lock(owner = current) {
    if (!owner || owner !== current) return
    current = undefined
    owner.ticket = undefined
    owner.lastRecovered = undefined
    clearTimeout(owner.timer)
    if (owner.registered) safely(() => electron.ipcMain.removeHandler(CHANNEL))
    for (const event of ['lock-screen', 'suspend']) {
      safely(() => electron.powerMonitor.removeListener(event, owner.onLock))
    }
    safely(() => owner.window?.hide())
    safely(() => owner.lease.store.close())
    safely(() => owner.lease.revoke())
    safely(() => owner.window?.destroy())
    if (owner.session) clearPrivateSession(owner.session)
    activeHosts.delete(electron.ipcMain)
  }

  function assertLive(owner) {
    if (current !== owner || performance.now() >= owner.expires || owner.window?.isDestroyed()) throw LOCKED
  }

  function assertCurrent(owner) {
    assertLive(owner)
    try {
      owner.lease.context.assertCurrent()
    } catch {
      throw LOCKED
    }
    assertLive(owner)
  }

  function preview(owner, payload) {
    owner.ticket = undefined
    if (!exactKeys(payload, fields) || !isSelection(payload)) return { ok: false, code: 'TRANSFER_INVALID_REQUEST' }
    const source = owner.lease.sources?.[payload.direction]
    const { ordinaryLibraryId, privateLibraryId, generation } = owner.context
    const forward = payload.direction === 'to-private'
    if (!source) return { ok: false, code: 'TRANSFER_NOT_FOUND' }
    const targetLibraryId = forward ? privateLibraryId : ordinaryLibraryId
    const destination = forward ? {} : { targetPath: source.targetPath, visibility: 'ordinary' }
    const result = owner.transfer.preview(owner.context, {
      direction: payload.direction,
      classification: payload.classification,
      targetLibraryId,
      source: { libraryId: forward ? ordinaryLibraryId : privateLibraryId, type: source.type, id: source.id, generation },
      ...destination
    })
    const affected = Object.fromEntries(counts.map(key => [key, result.affected[key]]))
    affected.embeddedDependencies = result.affected.embeddedDependencies.length
    if (result.supported !== true) return { ok: true, supported: false, affected }
    const token = randomUUID()
    owner.ticket = {
      token, operation: result.operation,
      selection: Object.fromEntries(fields.map(key => [key, payload[key]])),
      confirmation: { classification: payload.classification, targetLibraryId, historicalBackupsAcknowledged: true, ...destination }
    }
    return { ok: true, supported: true, affected, ticket: token }
  }

  function commit(owner, payload) {
    const ticket = owner.ticket
    owner.ticket = undefined
    if (!ticket || !exactKeys(payload, [...fields, 'ticket', 'confirmed', 'historicalBackupsAcknowledged', 'originalFileAcknowledged']) ||
        ticket.token !== payload.ticket || !fields.every(key => ticket.selection[key] === payload[key]) ||
        payload.confirmed !== true || payload.historicalBackupsAcknowledged !== true || payload.originalFileAcknowledged !== true) {
      return { ok: false, code: 'TRANSFER_CONFIRMATION_REQUIRED' }
    }
    owner.lastRecovered = undefined
    const result = owner.transfer.start(owner.context, ticket.operation, ticket.confirmation)
    return { ok: true, completed: result.phase === 'done' }
  }

  function recover(owner, payload) {
    owner.ticket = undefined
    if (!exactKeys(payload, ['confirmed']) || payload.confirmed !== true) {
      return { ok: false, code: 'TRANSFER_CONFIRMATION_REQUIRED' }
    }
    const operation = owner.transfer.pending(owner.context) ?? owner.lastRecovered
    if (!operation) return { ok: false, code: 'TRANSFER_NOT_FOUND' }
    const result = owner.transfer.recover(owner.context, operation)
    if (result.phase === 'done') owner.lastRecovered = operation
    return { ok: true, completed: result.phase === 'done' }
  }

  function request(owner, event, action, payload) {
    if (current !== owner || event.sender !== owner.contents) return LOCKED
    try {
      const frame = event.senderFrame
      if (!frame || frame !== owner.contents.mainFrame || frame.url !== entryURL) return LOCKED
    } catch {
      return LOCKED
    }
    try {
      assertCurrent(owner)
      switch (action) {
        case 'status':
          if (!exactKeys(payload, [])) break
          return {
            ok: true,
            recoveryAvailable: Boolean(owner.transfer.pending(owner.context)),
            repeatAvailable: Boolean(owner.lastRecovered),
            directions: ['to-private', 'to-ordinary'].filter(direction => Boolean(owner.lease.sources?.[direction])),
            ...owner.palette
          }
        case 'preview': return preview(owner, payload)
        case 'commit': return commit(owner, payload)
        case 'recover': return recover(owner, payload)
        case 'cancel':
          if (!exactKeys(payload, [])) break
          owner.ticket = undefined
          return { ok: true }
        case 'close':
          if (!exactKeys(payload, [])) break
          lock(owner)
          return LOCKED
      }
      return { ok: false, code: 'TRANSFER_INVALID_REQUEST' }
    } catch (error) {
      if (error === LOCKED || error?.code === 'PRIVATE_LOCKED' || error?.code === 'TRANSFER_MAINTENANCE_REQUIRED') {
        lock(owner)
        return LOCKED
      }
      return { ok: false, code: publicErrors.has(error?.code) ? error.code : 'TRANSFER_STORAGE_ERROR' }
    }
  }

  function configureWindow(owner) {
    const { window, contents } = owner
    const deny = event => event.preventDefault()
    window.setMenu(null)
    window.setContentProtection(true)
    window.on('page-title-updated', deny)
    window.on('close', event => { deny(event); lock(owner) })
    window.on('closed', owner.onLock)
    for (const event of ['destroyed', 'render-process-gone', 'did-navigate-in-page']) contents.on(event, owner.onLock)
    for (const event of ['will-navigate', 'will-frame-navigate', 'will-redirect', 'will-attach-webview', 'context-menu']) {
      contents.on(event, deny)
    }
    contents.on('did-start-navigation', (event, legacyURL, _inPlace, legacyMainFrame) => {
      const navigation = typeof event.url === 'string' ? event : { url: legacyURL, isMainFrame: legacyMainFrame }
      if (navigation.isMainFrame && (owner.ready || navigation.url !== entryURL)) lock(owner)
    })
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  }

  function open() {
    if (disposed || current || opening || activeHosts.has(electron.ipcMain) || typeof authorizedMaintenance !== 'function') return false
    opening = true
    activeHosts.add(electron.ipcMain)
    try {
      const lease = authorizedMaintenance()
      if (!lease || typeof lease.revoke !== 'function' || typeof lease.store?.withDatabase !== 'function' ||
          typeof lease.store.close !== 'function' || typeof lease.context?.assertCurrent !== 'function' ||
          !lease.ordinary || usedLeases.has(lease)) return false
      usedLeases.add(lease)
      const owner = { lease, expires: performance.now() + TIMEOUT }
      current = owner
      owner.context = { ...lease.context, assertCurrent: () => assertCurrent(owner) }
      owner.onLock = () => lock(owner)
      owner.transfer = createLibraryTransfer({ ordinary: lease.ordinary, store: lease.store })
      owner.transfer.pending(owner.context)
      const privateIdentity = lease.store.withDatabase(db => db.prepare(
        'SELECT library_id FROM private_library WHERE singleton=1'
      ).get()?.library_id)
      if (privateIdentity !== owner.context.privateLibraryId) throw LOCKED
      const theme = getTheme?.()
      owner.palette = { theme: ['a', 'b', 'd'].includes(theme?.theme) ? theme.theme : 'a', dark: theme?.dark === true }
      for (const event of ['lock-screen', 'suspend']) electron.powerMonitor.on(event, owner.onLock)
      owner.timer = setTimeout(owner.onLock, Math.max(0, owner.expires - performance.now()))
      owner.session = createPrivateSession(electron, assets, entryURL)
      owner.window = new electron.BrowserWindow({
        title: TITLE, width: 700, height: 760, minWidth: 380, minHeight: 460, show: false,
        webPreferences: {
          preload: resolve(__dirname, '../preload/transfer-preload.js'), session: owner.session,
          contextIsolation: true, sandbox: true, nodeIntegration: false, nodeIntegrationInSubFrames: false,
          webSecurity: true, webviewTag: false, plugins: false, devTools: false, spellcheck: false,
          navigateOnDragDrop: false
        }
      })
      owner.contents = owner.window.webContents
      configureWindow(owner)
      electron.ipcMain.handle(CHANNEL, (event, action, payload) => request(owner, event, action, payload))
      owner.registered = true
      Promise.resolve(owner.window.loadURL(entryURL)).then(() => {
        assertCurrent(owner)
        owner.ready = true
        owner.window.show()
      }).catch(owner.onLock)
      return true
    } catch {
      lock()
      return false
    } finally {
      opening = false
      if (!current) activeHosts.delete(electron.ipcMain)
    }
  }

  return {
    open,
    lock: () => lock(),
    dispose() {
      disposed = true
      lock()
    }
  }
}

module.exports = { createTransferWizard }
