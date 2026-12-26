'use strict'

const { randomUUID } = require('node:crypto')
const { fileURLToPath, pathToFileURL } = require('node:url')
const { extname, dirname, join } = require('node:path')
const { createPrivateSession, clearPrivateSession } = require('./private-session')

const CHANNEL = 'private-library:request'
const TITLE = '资源管理器'
const { DEFAULT_MINUTES, validMinutes, readIdleMinutes, saveIdleMinutes } = require('./idle-preferences')
const DEFAULT_IDLE_TIMEOUT = DEFAULT_MINUTES * 60_000
const LOCKED = Object.freeze({ ok: false, code: 'PRIVATE_LOCKED' })
const BUSY = Object.freeze({ ok: false, code: 'PRIVATE_BUSY' })
const ERRORS = new Set([
  'PRIVATE_UNAVAILABLE',
  'PRIVATE_NOT_CONFIGURED',
  'PRIVATE_ALREADY_CONFIGURED',
  'PRIVATE_CONFIRMATION_REQUIRED',
  'PRIVATE_INVALID_INPUT',
  'PRIVATE_INVALID_CREDENTIALS',
  'PRIVATE_RETRY_LATER',
  'PRIVATE_BUSY',
  'PRIVATE_LOCKED',
  'PRIVATE_STORE_DAMAGED',
  'PRIVATE_STORAGE_ERROR',
  'PRIVATE_IMPORT_CANCELLED',
  'PRIVATE_BACKUP_CANCELLED',
  'PRIVATE_BACKUP_DAMAGED',
  'PRIVATE_BACKUP_LOW_SPACE',
  'PRIVATE_BACKUP_UNSUPPORTED',
  'PRIVATE_BACKUP_CONFLICT',
  'PRIVATE_RESTORE_CONFLICT',
  'PRIVATE_RESTORE_INTERRUPTED'
])
const LOCKED_OPERATIONS = new Set(['enable', 'unlock', 'recover'])
const UNLOCKED_OPERATIONS = new Set(['changePassword', 'verifyRecovery'])
const IMPORT_OPERATIONS = new Map([
  ['importPreview', 'preview'], ['importCommit', 'commit'], ['importCancel', 'cancel'],
  ['importList', 'list'], ['importReview', 'review']
])

const BACKUP_OPERATIONS = new Map([
  ['backupCreate', 'create'], ['backupPreview', 'preview'], ['backupRestore', 'restore'],
  ['backupRollback', 'rollback']
])

function safely(call) {
  try {
    call()
  } catch {
    // Continue the remaining teardown steps if Electron is already closing.
  }
}

function inputText(value) {
  return typeof value === 'string' && value.length <= 1024 ? value : ''
}

function createPrivateWindowController({ electron, store, htmlPath, preloadPath, canOpen, getTheme, onLocked, importService, maintenance, createCatalog }) {
  const entryURL = pathToFileURL(htmlPath).href
  const entryPath = fileURLToPath(entryURL)
  const assetBase = entryPath.slice(0, -extname(entryPath).length)
  const assets = new Map([
    [pathToFileURL(`${assetBase}.css`).href, 'stylesheet'],
    [pathToFileURL(`${assetBase}.js`).href, 'script'],
    [pathToFileURL(join(dirname(entryPath), 'private-catalog.css')).href, 'stylesheet'],
    [pathToFileURL(join(dirname(entryPath), 'private-catalog.js')).href, 'script']
  ])
  let current = null
  let generation = 0
  let pending = false
  let disposed = false

  function lock(reason = 'manual', replaceWindow = false) {
    const context = current
    if (!context) return
    safely(() => context.window.hide())
    current = null
    generation += 1
    context.phase = 'revoked'
    context.idleMinutes = DEFAULT_MINUTES
    safely(() => context.backupAbort?.abort())
    safely(() => context.catalog?.dispose())
    revokeImport(context)
    clearTimeout(context.timer)
    safely(() => {
      if (!context.window.isDestroyed()) context.window.destroy()
    })
    clearPrivateSession(context.session)
    safely(() => store.close())
    if (!replaceWindow) safely(() => onLocked?.(reason))
  }

  function revokeImport(context) {
    if (!context.importContext) return
    safely(() => context.abort.abort())
    safely(() => importService.revoke(context.importContext))
    context.importContext = undefined
  }

  function canEnter() {
    try {
      return canOpen() === true
    } catch {
      return false
    }
  }

  // Queued IPC may run before an overdue timer after the main thread was busy.
  function expired(context, now = performance.now()) {
    if (context !== current) return true
    if (context.deadline === undefined || now < context.deadline) return false
    lock('idle')
    return true
  }

  function isAuthorized(event, context) {
    if (disposed || !context || context !== current || context.generation !== generation) return false
    try {
      const frame = event.senderFrame
      return event.sender === context.contents && frame === context.contents.mainFrame && frame.url === entryURL && !expired(context)
    } catch {
      return false
    }
  }

  function renewIdle(context) {
    const now = performance.now()
    if (expired(context, now)) return false
    const timeoutMs = context.idleMinutes * 60_000
    context.deadline = now + timeoutMs
    clearTimeout(context.timer)
    context.timer = setTimeout(() => {
      if (context === current) lock('idle')
    }, timeoutMs)
    return true
  }

  function configureWindow(context) {
    const { window, contents } = context
    const deny = event => event.preventDefault()
    const lockCurrent = reason => {
      if (context === current) lock(reason)
    }
    window.setMenu(null)
    window.setContentProtection(true)
    window.on('page-title-updated', deny)
    window.on('close', event => {
      deny(event)
      lockCurrent('close')
    })
    window.on('closed', () => lockCurrent('destroy'))
    contents.on('destroyed', () => lockCurrent('destroy'))
    contents.on('render-process-gone', () => lockCurrent('renderer-gone'))
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', deny)
    contents.on('will-frame-navigate', deny)
    contents.on('will-redirect', deny)
    contents.on('will-attach-webview', deny)
    contents.on('did-navigate-in-page', () => lockCurrent('navigation'))
    contents.on('did-start-navigation', details => {
      if (context.ready && details.isMainFrame) lockCurrent('navigation')
    })
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || (!input.control && !input.meta)) return
      const key = input.key.toLowerCase()
      if (['c', 'v', 'x', 'insert'].includes(key)) deny(event)
      if (!['+', '=', '-', '0'].includes(key)) return
      deny(event)
      const next = key === '0' ? 0 : contents.getZoomLevel() + (key === '-' ? -1 : 1)
      contents.setZoomLevel(Math.max(-2, Math.min(4, next)))
    })
    contents.on('context-menu', deny)
  }

  function open(maintenanceNotice) {
    if (disposed || pending || !canEnter()) return false
    if (current && !expired(current)) {
      if (current.ready) current.window.focus()
      return true
    }

    let session
    try {
      session = createPrivateSession(electron, assets, entryURL)
      const window = new electron.BrowserWindow({
        title: TITLE,
        width: 620,
        height: 700,
        minWidth: 350,
        minHeight: 430,
        show: false,
        autoHideMenuBar: true,
        webPreferences: {
          preload: preloadPath,
          session,
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          nodeIntegrationInSubFrames: false,
          webSecurity: true,
          allowRunningInsecureContent: false,
          plugins: false,
          spellcheck: false,
          enableWebSQL: false,
          webviewTag: false,
          devTools: false,
          navigateOnDragDrop: false
        }
      })
      const context = { window, contents: window.webContents, session, generation: ++generation, phase: 'locked', idleMinutes: DEFAULT_MINUTES, maintenanceNotice }
      current = context
      configureWindow(context)
      Promise.resolve(window.loadURL(entryURL)).then(() => {
        if (expired(context)) return
        if (!canEnter()) {
          lock('unavailable')
          return
        }
        context.ready = true
        if (renewIdle(context)) window.show()
      }).catch(() => {
        if (context === current) lock('load-failed')
      })
      return true
    } catch {
      if (current) lock('load-failed')
      else if (session) clearPrivateSession(session)
      return false
    }
  }

  function status(context) {
    const state = store.status()
    const backup = maintenance ? store.backup.status() : undefined
    const palette = getTheme?.()
    const maintenanceNotice = context.maintenanceNotice
    context.maintenanceNotice = undefined
    return {
      ok: true,
      ...(importService ? { importAvailable: true } : {}),
      ...(createCatalog && context.phase === 'unlocked' && context.libraryId ? { catalogAvailable: true } : {}),
      ...(backup ? { backup: {
        available: backup.available === true,
        conflict: backup.conflict === true,
        rollbackAvailable: backup.rollbackAvailable === true,
        interrupted: backup.interrupted === true
      } } : {}),
      configured: state.configured === true,
      available: state.available === true,
      retryAfterMs: Number.isFinite(state.retryAfterMs) ? Math.max(0, state.retryAfterMs) : 0,
      unlocked: context.phase === 'unlocked',
      ...(maintenanceNotice ? { maintenanceNotice } : {}),
      theme: ['a', 'b', 'd'].includes(palette?.theme) ? palette.theme : 'a',
      dark: palette?.dark === true
    }
  }

  function applyStoreOperation(operation, payload) {
    switch (operation) {
      case 'enable':
        return store.enable({ adultConfirmed: payload.adultConfirmed === true, password: inputText(payload.password) })
      case 'unlock':
        return store.unlock({ password: inputText(payload.password) })
      case 'recover':
        return store.recover({ recoveryCode: inputText(payload.recoveryCode), newPassword: inputText(payload.newPassword) })
      case 'changePassword':
        return store.changePassword({ password: inputText(payload.password), newPassword: inputText(payload.newPassword) })
      case 'verifyRecovery':
        return store.verifyRecovery({ recoveryCode: inputText(payload.recoveryCode) })
    }
  }

  function rejected(error) {
    return { ok: false, code: ERRORS.has(error?.code) ? error.code : 'PRIVATE_STORAGE_ERROR' }
  }

  async function requestBackup(context, method, payload, state) {
    if (!state?.available) return { ok: false, code: 'PRIVATE_UNAVAILABLE' }
    if (state.interrupted && method !== 'rollback') return { ok: false, code: 'PRIVATE_RESTORE_INTERRUPTED' }
    if (method === 'create' && context.phase !== 'unlocked') return LOCKED
    if (method === 'rollback' && !state.rollbackAvailable) return { ok: false, code: 'PRIVATE_RESTORE_CONFLICT' }

    const name = inputText(payload?.name)
    const recoveryCode = inputText(payload?.recoveryCode)
    const password = inputText(payload?.password)
    const priorPreview = context.backupPreview
    context.backupPreview = undefined
    const input = {
      authorized: payload?.confirmed === true,
      ...(method !== 'rollback' ? { name } : {}),
      ...(recoveryCode && method !== 'create' ? { recoveryCode } : { password })
    }
    if (!input.authorized) return { ok: false, code: 'PRIVATE_CONFIRMATION_REQUIRED' }
    if (!input.password && !input.recoveryCode) return { ok: false, code: 'PRIVATE_INVALID_CREDENTIALS' }
    if (method === 'create') input.scope = inputText(payload?.scope)
    if (method === 'restore') {
      if (!priorPreview || payload.token !== priorPreview.token || name !== priorPreview.name || Boolean(recoveryCode) !== priorPreview.recovery
          || performance.now() >= priorPreview.expires || state.conflict !== priorPreview.conflict
          || state.rollbackAvailable !== priorPreview.rollbackAvailable || !priorPreview.sufficient) {
        return { ok: false, code: 'PRIVATE_CONFIRMATION_REQUIRED' }
      }
      if (priorPreview.rollbackAvailable) return { ok: false, code: 'PRIVATE_RESTORE_CONFLICT' }
      if ((priorPreview.conflict && (payload.replace !== true || !inputText(payload.currentPassword)))
          || (priorPreview.omitted && payload.acceptOmissions !== true)) {
        return { ok: false, code: 'PRIVATE_CONFIRMATION_REQUIRED' }
      }
      if (recoveryCode) input.newPassword = inputText(payload.newPassword)
      input.replace = payload.replace === true
      input.expectedArchiveIdentity = priorPreview.archiveIdentity
    }
    if (method !== 'preview') input.acceptOmissions = payload.acceptOmissions === true
    if (method === 'restore' || method === 'rollback') {
      const currentPassword = inputText(payload.currentPassword)
      if (currentPassword) input.currentPassword = currentPassword
    }

    const abort = new AbortController()
    context.backupAbort = abort
    input.signal = abort.signal
    let disarm
    const mutating = method !== 'preview'
    try {
      if (mutating) {
        context.phase = 'maintenance'
        context.replaceAfterMaintenance = true
        disarm = maintenance.arm(abort.signal, () => revokeImport(context), () => {
          if (expired(context) || !canEnter()) {
            if (context === current) lock('unavailable')
            throw Object.assign(new Error('PRIVATE_LOCKED'), { code: 'PRIVATE_LOCKED' })
          }
        })
      }
      payload = undefined
      const result = await store.backup[method](input)
      if (method === 'preview') {
        const { archiveIdentity } = result
        if (typeof archiveIdentity !== 'string' || !/^[0-9a-f]{64}$/.test(archiveIdentity)) {
          return { ok: false, code: 'PRIVATE_BACKUP_DAMAGED' }
        }
        const token = randomUUID()
        context.backupPreview = {
          token,
          archiveIdentity,
          name,
          recovery: Boolean(recoveryCode),
          conflict: result.conflict,
          rollbackAvailable: result.rollbackAvailable,
          sufficient: result.space?.sufficient === true,
          omitted: Boolean(result.omitted.attachments || result.omitted.media),
          expires: performance.now() + DEFAULT_IDLE_TIMEOUT
        }
        return { ok: true, token, name, version: result.version, scope: result.scope,
          included: result.included, omitted: result.omitted, bytes: result.bytes,
          conflict: result.conflict, rollbackAvailable: result.rollbackAvailable, space: result.space }
      }
      return { ok: true, ...(method === 'create'
        ? { name, scope: result.scope, omitted: result.omitted }
        : { rollbackAvailable: result.rollbackAvailable }) }
    } catch (error) {
      return rejected(error)
    } finally {
      disarm?.()
      context.backupAbort = undefined
      if (mutating) {
        revokeImport(context)
        store.close()
      }
    }
  }

  async function request(event, operation, payload, ...extra) {
    const context = current
    if (!isAuthorized(event, context)) return LOCKED
    if (!canEnter()) {
      lock('unavailable')
      return LOCKED
    }
    if (expired(context)) return LOCKED
    if (operation === 'lock') {
      lock('manual')
      return LOCKED
    }
    if (operation === 'activity') {
      return renewIdle(context) ? { ok: true } : LOCKED
    }
    if (operation === 'importCancel' && context.phase === 'unlocked' && context.importContext) {
      try {
        return { ok: true, ...importService.cancel(context.importContext) }
      } catch (error) {
        return rejected(error)
      }
    }
    if (pending) return BUSY
    if (operation === 'setIdleMinutes') {
      if (context.phase !== 'unlocked') return LOCKED
      if (extra.length || !validMinutes(payload)) return { ok: false, code: 'PRIVATE_INVALID_INPUT' }
      try {
        saveIdleMinutes(store, payload)
      } catch (error) {
        return expired(context) ? LOCKED : rejected(error)
      }
      if (!isAuthorized(event, context)) return LOCKED
      context.idleMinutes = payload
      return renewIdle(context) ? { ok: true } : LOCKED
    }
    if (operation === 'catalogTools') {
      if (extra.length || context.phase !== 'unlocked' || !createCatalog || !context.libraryId) return LOCKED
      if (!context.catalog && payload?.action !== 'session') return LOCKED
      const frame = event.senderFrame
      context.catalog ??= createCatalog({
        window: context.window,
        libraryId: context.libraryId,
        assertCurrent() {
          if (expired(context) || context.generation !== generation || context.phase !== 'unlocked' ||
              context.window.isDestroyed() || context.contents.mainFrame !== frame) {
            throw Object.assign(new Error(LOCKED.code), { code: LOCKED.code })
          }
        },
      })
      const result = await context.catalog.request(frame, payload)
      if (!isAuthorized(event, context)) return LOCKED
      if (!canEnter()) {
        lock('unavailable')
        return LOCKED
      }
      return result
    }
    if (operation === 'status') {
      try {
        return status(context)
      } catch (error) {
        return rejected(error)
      }
    }

    const backupMethod = BACKUP_OPERATIONS.get(operation)
    if (backupMethod || (maintenance && LOCKED_OPERATIONS.has(operation))) {
      pending = true
      try {
        const state = maintenance ? store.backup.status() : undefined
        if (backupMethod) {
          context.catalog?.dispose()
          const result = await requestBackup(context, backupMethod, payload, state)
          if (!isAuthorized(event, context) || !canEnter()) {
            if (context === current) lock('unavailable')
            return LOCKED
          }
          if (context.replaceAfterMaintenance) {
            const notice = result.ok ? backupMethod : result.code
            lock('backup-maintenance', true)
            pending = false
            if (!open(notice)) safely(() => onLocked?.('backup-maintenance'))
            return LOCKED
          }
          return { ...result, unlocked: context.phase === 'unlocked' }
        }
        if (state?.interrupted) return { ok: false, code: 'PRIVATE_RESTORE_INTERRUPTED' }
      } catch (error) {
        if (context.replaceAfterMaintenance && context === current) lock('storage-error')
        return rejected(error)
      } finally {
        pending = false
      }
    }

    const importMethod = context.importContext && IMPORT_OPERATIONS.get(operation)
    const authorizedOperation = context.phase === 'unlocked'
      ? Boolean(importMethod) || UNLOCKED_OPERATIONS.has(operation)
      : LOCKED_OPERATIONS.has(operation)
    if (!authorizedOperation) return LOCKED

    pending = true
    try {
      const work = importMethod
        ? importService[importMethod](context.importContext, payload)
        : applyStoreOperation(operation, payload ?? {})
      payload = undefined
      const result = await work
      if (!isAuthorized(event, context) || !canEnter()) {
        if (context === current) lock('unavailable')
        return LOCKED
      }
      if (operation === 'unlock') {
        context.phase = 'preparing'
        if (importService && typeof result.libraryId === 'string' && result.libraryId) {
          context.abort = new AbortController()
          context.importContext = {
            libraryId: result.libraryId,
            generation: context.generation,
            window: context.window,
            signal: context.abort.signal,
            assertCurrent() {
              if (expired(context) || context.generation !== generation || context.abort.signal.aborted
                || !['unlocked', 'preparing'].includes(context.phase) || context.window.isDestroyed()) {
                throw Object.assign(new Error('PRIVATE_LOCKED'), { code: 'PRIVATE_LOCKED' })
              }
            },
            assertWritable() {
              this.assertCurrent()
              if (!canEnter()) {
                lock('unavailable')
                throw Object.assign(new Error('PRIVATE_LOCKED'), { code: 'PRIVATE_LOCKED' })
              }
            }
          }
          await importService.prepare?.(context.importContext)
          if (!isAuthorized(event, context) || !canEnter()) {
            if (context === current) lock('unavailable')
            return LOCKED
          }
        }
        context.libraryId = result.libraryId
        context.phase = 'unlocked'
        let idleReadFailed = false
        if (store.withDatabase) {
          try {
            context.idleMinutes = readIdleMinutes(store)
          } catch {
            context.idleMinutes = 1
            idleReadFailed = true
          }
        }
        if (!isAuthorized(event, context)) return LOCKED
        if (!renewIdle(context)) return LOCKED
        if (store.withDatabase) {
          return { ok: true, idleMinutes: context.idleMinutes, ...(idleReadFailed ? { idleReadFailed } : {}) }
        }
      }
      if (operation === 'changePassword') {
        lock('password-changed')
        return LOCKED
      }
      if (operation === 'enable') return { ok: true, recoveryCode: result.recoveryCode }
      if (importMethod) return { ok: true, ...result }
      return { ok: true }
    } catch (error) {
      if (!isAuthorized(event, context)) return LOCKED
      if (!canEnter()) {
        lock('unavailable')
        return LOCKED
      }
      const result = rejected(error)
      if (context.phase === 'preparing' || (operation === 'changePassword' && result.code === 'PRIVATE_STORAGE_ERROR')) {
        lock('storage-error')
        return LOCKED
      }
      return result
    } finally {
      if (context !== current) safely(() => store.close())
      pending = false
    }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    lock('dispose')
    electron.ipcMain.removeHandler(CHANNEL)
  }

  electron.ipcMain.handle(CHANNEL, request)
  return {
    open,
    lock,
    dispose,
    isOpen: () => current !== null,
    isUnlocked: () => current?.phase === 'unlocked' && !expired(current)
  }
}

module.exports = { createPrivateWindowController }
