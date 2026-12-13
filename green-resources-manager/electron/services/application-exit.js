/** Owns one native quit attempt. Renderer persistence must settle before services stop. */
function createApplicationExitCoordinator({ getWindow, stopServices, quit, notifyFailure, promptUnavailable, isRendererUnavailable = () => false, onExitAborted = () => undefined, timeoutMs = 120000 }) {
  let sequence = 0
  let pending = null
  let permitted = false
  let permittedWindow = null
  let retryKind = 'quit'
  let restoreIntent = null
  let restoreRecoveryBlocked = false

  function send(attempt, phase, code) {
    if (!attempt.contents || attempt.contents.isDestroyed() || attempt.contents.isCrashed?.()) return false
    attempt.contents.send('app-exit-request', { attemptId: attempt.id, phase, ...(code ? { code } : {}), ...(attempt.kind === 'restore' ? { purpose: 'restore' } : {}) })
    return true
  }

  function release(attempt) {
    clearTimeout(attempt.timer)
    if (attempt.contents && attempt.onGone) {
      attempt.contents.removeListener('destroyed', attempt.onGone)
      attempt.contents.removeListener('render-process-gone', attempt.onGone)
    }
    if (pending === attempt) pending = null
  }

  function fail(attempt, code, notify = true) {
    if (pending !== attempt) return
    release(attempt)
    if (code === 'EXIT_CANCELLED' || code === 'EXIT_RENDERER_UNAVAILABLE') restoreIntent = null
    try { onExitAborted(attempt.id, code, attempt.kind) } catch (_) {}
    try { send(attempt, 'abort', code) } catch (_) {}
    if (notify && code !== 'EXIT_CANCELLED') notifyFailure(code, ...(attempt.discard ? [{ discardedRenderer: true }] : []))
  }

  function armTimeout(attempt) {
    clearTimeout(attempt.timer)
    attempt.timer = setTimeout(() => fail(attempt, attempt.phase === 'services' ? 'EXIT_SERVICE_TIMEOUT' : 'EXIT_TIMEOUT'), timeoutMs)
  }

  async function finish(attempt) {
    if (attempt.kind === 'window') {
      // Closing the main window must not close unrelated folder windows or stop services.
      attempt.phase = 'closing'
      release(attempt)
      permittedWindow = attempt.window
      try {
        if (attempt.discard) attempt.window.destroy()
        else attempt.window.close()
      } catch (_) {
        try { send(attempt, 'abort', 'EXIT_CLOSE_FAILED') } catch (_) {}
        notifyFailure('EXIT_CLOSE_FAILED')
      } finally { permittedWindow = null }
      return
    }
    attempt.phase = 'services'
    armTimeout(attempt)
    try {
      const result = await stopServices(Object.freeze({ attemptId: attempt.id, kind: attempt.kind }))
      if (pending !== attempt) return
      if (!result || result.ok !== true) {
        return fail(attempt, result?.code === 'EXIT_GAME_SESSION_BUSY' ? 'EXIT_GAME_SESSION_BUSY' : 'EXIT_SERVICE_FAILED')
      }
      let disarm = null
      if (attempt.kind === 'restore') {
        try {
          if (!restoreIntent || restoreIntent !== attempt.restoreIntent) return fail(attempt, 'EXIT_RESTORE_EXPIRED')
          disarm = restoreIntent.commit()
        } catch (error) {
          restoreRecoveryBlocked = error?.message === 'RESTORE_DISARM_FAILED'
          return fail(attempt, restoreRecoveryBlocked ? 'EXIT_RESTORE_RECOVERY_REQUIRED' : 'EXIT_RESTORE_FAILED')
        }
      }
      // Keep permission through every reentrant before-quit/close event of this exit.
      permitted = true
      release(attempt)
      try {
        if ((attempt.discard || attempt.contents?.isCrashed?.()) && !attempt.window.isDestroyed()) {
          attempt.window.destroy()
        }
        quit()
      } catch (_) {
        permitted = false
        if (disarm) {
          // Electron cannot unschedule app.relaunch(); retry could queue a second launch.
          restoreRecoveryBlocked = true
          try { disarm() } catch (_) { restoreIntent = null }
        }
        const code = restoreRecoveryBlocked ? 'EXIT_RESTORE_RECOVERY_REQUIRED' : 'EXIT_RESUME_FAILED'
        try { onExitAborted(attempt.id, code, attempt.kind) } catch (_) {}
        try { send(attempt, 'abort', code) } catch (_) {}
        notifyFailure(code, ...(attempt.discard ? [{ discardedRenderer: true }] : []))
      }
    } catch (_) {
      fail(attempt, 'EXIT_SERVICE_FAILED')
    }
  }

  function unavailable(window, contents) {
    return contents.isDestroyed() || contents.isCrashed?.() || isRendererUnavailable(window)
  }

  function rendererUnavailable(window) {
    const attempt = pending
    if (!attempt || attempt.window !== window || attempt.discard) return
    if (attempt.phase !== 'prepare' && attempt.kind !== 'restore') return
    fail(attempt, 'EXIT_RENDERER_UNAVAILABLE', attempt.kind === 'restore' || !promptUnavailable)
    return attempt.kind
  }

  function discardUnavailable(window, kind) {
    if (permitted || pending || restoreRecoveryBlocked || window !== getWindow() ||
        window.isDestroyed() || !unavailable(window, window.webContents) ||
        !['window', 'quit'].includes(kind)) return
    request(kind, true)
  }

  function request(kind, discard = false) {
    if (permitted || pending || restoreRecoveryBlocked) return false
    retryKind = kind
    const window = getWindow()
    const contents = window && !window.isDestroyed() ? window.webContents : null
    const attempt = { id: `exit-${++sequence}`, kind, window, contents, restoreIntent: kind === 'restore' ? restoreIntent : null, phase: 'prepare', timer: null, onGone: null, discard }
    if (!discard && contents && unavailable(window, contents) && kind !== 'restore' && promptUnavailable) {
      promptUnavailable(window, kind)
      return
    }
    pending = attempt
    if (discard) {
      restoreIntent = null
      attempt.contents = null
      void finish(attempt)
      return
    }
    if (contents && unavailable(window, contents)) {
      fail(attempt, 'EXIT_RENDERER_UNAVAILABLE')
      return
    }
    if (!contents) {
      if (kind === 'window') { release(attempt); return }
      if (kind === 'restore') { fail(attempt, 'EXIT_RENDERER_UNAVAILABLE'); return }
      // No live main window means there is no renderer state left to prepare.
      void finish(attempt)
      return
    }
    attempt.onGone = () => {
      if (pending !== attempt) return
      if (promptUnavailable) rendererUnavailable(window)
      else fail(attempt, 'EXIT_RENDERER_UNAVAILABLE')
    }
    contents.once('destroyed', attempt.onGone)
    contents.once('render-process-gone', attempt.onGone)
    armTimeout(attempt)
    try {
      if (!send(attempt, 'prepare')) fail(attempt, 'EXIT_RENDERER_UNAVAILABLE')
    } catch (_) {
      fail(attempt, 'EXIT_RENDERER_UNAVAILABLE')
    }
  }

  function beforeQuit(event) {
    if (permitted) return
    event.preventDefault()
    request('quit')
  }

  function isWindowClosePermitted(window) {
    return permitted || permittedWindow === window
  }

  function beforeWindowClose(event) {
    if (isWindowClosePermitted(getWindow())) return
    event.preventDefault()
    request('window')
  }

  function retry() {
    if (permitted) return { ok: false, code: 'EXIT_FINISHING' }
    if (restoreRecoveryBlocked) return { ok: false, code: 'EXIT_RESTORE_RECOVERY_REQUIRED' }
    if (retryKind === 'restore' && restoreIntent) request('restore')
    else if (retryKind === 'window') request('window')
    else quit()
  }

  function requestRestore(intent) {
    if (pending || permitted || restoreIntent || restoreRecoveryBlocked) return { ok: false, code: 'EXIT_ATTEMPT_BUSY' }
    if (!intent || typeof intent.commit !== 'function') return { ok: false, code: 'INVALID_ARGUMENT' }
    restoreIntent = intent
    request('restore')
    return pending ? { ok: true } : { ok: false, code: 'EXIT_RENDERER_UNAVAILABLE' }
  }

  function cancel() {
    if (permitted) return { ok: false, code: 'EXIT_FINISHING' }
    if (restoreRecoveryBlocked) return { ok: false, code: 'EXIT_RESTORE_RECOVERY_REQUIRED' }
    if (pending && pending.phase !== 'prepare') return { ok: false, code: 'EXIT_FINISHING' }
    if (pending) fail(pending, 'EXIT_CANCELLED')
    restoreIntent = null
    retryKind = 'quit'
    return { ok: true }
  }

  function respond(event, response) {
    const attempt = pending
    if (!attempt || attempt.phase !== 'prepare' || !response ||
        event.sender !== attempt.contents || response.attemptId !== attempt.id ||
        response.phase !== 'prepare' || typeof response.ok !== 'boolean') {
      return { ok: false, code: 'EXIT_STALE_RESPONSE' }
    }
    if (response.ok) void finish(attempt)
    else fail(attempt, response.code === 'EXIT_CANCELLED' ? 'EXIT_CANCELLED' : 'EXIT_PREPARE_FAILED')
    return { ok: true }
  }

  return { beforeQuit, beforeWindowClose, isWindowClosePermitted, retry, respond, requestRestore, cancel, rendererUnavailable, discardUnavailable, isQuitting: () => permitted }
}

module.exports = { createApplicationExitCoordinator }
