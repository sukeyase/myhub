/** Owns one native quit attempt. Renderer persistence must settle before services stop. */
function createApplicationExitCoordinator({ getWindow, stopServices, quit, notifyFailure, timeoutMs = 120000 }) {
  let sequence = 0
  let pending = null
  let permitted = false
  let permittedWindow = null
  let retryKind = 'quit'

  function send(attempt, phase, code) {
    if (!attempt.contents || attempt.contents.isDestroyed()) return false
    attempt.contents.send('app-exit-request', { attemptId: attempt.id, phase, ...(code ? { code } : {}) })
    return true
  }

  function release(attempt) {
    clearTimeout(attempt.timer)
    if (attempt.contents) {
      attempt.contents.removeListener('destroyed', attempt.onGone)
      attempt.contents.removeListener('render-process-gone', attempt.onGone)
    }
    if (pending === attempt) pending = null
  }

  function fail(attempt, code) {
    if (pending !== attempt) return
    release(attempt)
    try { send(attempt, 'abort', code) } catch (_) {}
    if (code !== 'EXIT_CANCELLED') notifyFailure(code)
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
      try { attempt.window.close() } catch (_) {
        try { send(attempt, 'abort', 'EXIT_CLOSE_FAILED') } catch (_) {}
        notifyFailure('EXIT_CLOSE_FAILED')
      } finally { permittedWindow = null }
      return
    }
    attempt.phase = 'services'
    armTimeout(attempt)
    try {
      const result = await stopServices()
      if (pending !== attempt) return
      if (!result || result.ok !== true) return fail(attempt, 'EXIT_SERVICE_FAILED')
      // Keep permission through every reentrant before-quit/close event of this exit.
      permitted = true
      release(attempt)
      try { quit() } catch (_) {
        permitted = false
        try { send(attempt, 'abort', 'EXIT_RESUME_FAILED') } catch (_) {}
        notifyFailure('EXIT_RESUME_FAILED')
      }
    } catch (_) {
      fail(attempt, 'EXIT_SERVICE_FAILED')
    }
  }

  function request(kind) {
    if (pending) return
    retryKind = kind
    const window = getWindow()
    const contents = window && !window.isDestroyed() ? window.webContents : null
    const attempt = { id: `exit-${++sequence}`, kind, window, contents, phase: 'prepare', timer: null, onGone: null }
    pending = attempt
    if (!contents) {
      if (kind === 'window') { release(attempt); return }
      // No live main window means there is no renderer state left to prepare.
      void finish(attempt)
      return
    }
    attempt.onGone = () => fail(attempt, 'EXIT_RENDERER_UNAVAILABLE')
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
    if (retryKind === 'window') request('window')
    else quit()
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

  return { beforeQuit, beforeWindowClose, isWindowClosePermitted, retry, respond }
}

module.exports = { createApplicationExitCoordinator }
