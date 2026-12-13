const ERR_ABORTED = -3

function installRendererRecovery({ window, dialog, label, load, onDiscard, onUnavailable, onLoadFailure, retryStartup = false, requireHandshake = false }) {
  const contents = window.webContents
  let state = 'loading'
  let hasDocument = false
  let subscribed = false
  let hung = false
  let retryTimer = null
  let generation = 0
  let prompt = null
  let disposed = false

  function dismiss() {
    const current = prompt
    prompt = null
    current?.abort.abort()
  }

  function ask(kind) {
    if (disposed || window.isDestroyed() || contents.isDestroyed?.() || prompt?.kind === kind) return
    dismiss()
    const canReload = !hung && (state === 'crashed' || state === 'failed' || contents.isCrashed?.())
    const waiting = hung ? '等待响应' : '保持打开'
    const discard = kind === 'quit' ? '退出应用' : '关闭窗口'
    const buttons = canReload ? ['重新加载', waiting, discard] : [waiting, discard]
    const abort = new AbortController()
    const current = { kind, abort }
    prompt = current
    const options = {
      type: 'warning',
      title: `${label}无法继续运行`,
      message: hung ? `${label}没有响应` : canReload ? `${label}已中断` : `${label}正在加载`,
      detail: '尚未确认写入的数据可能丢失。',
      buttons,
      defaultId: buttons.indexOf(waiting),
      cancelId: buttons.indexOf(waiting),
      signal: abort.signal,
    }
    try {
      const result = window.isVisible?.()
        ? dialog.showMessageBox(window, options)
        : dialog.showMessageBox(options)
      Promise.resolve(result).then(({ response }) => {
        if (prompt !== current || disposed) return
        prompt = null
        if (buttons[response] === discard) onDiscard(kind)
        else if (canReload && !hung && buttons[response] === '重新加载') reopen()
      }).catch(() => {
        if (prompt === current) prompt = null
      })
    } catch (_) {
      if (prompt === current) prompt = null
    }
  }

  function change(next) {
    const previousKind = prompt?.kind
    state = next
    dismiss()
    offerRecovery(previousKind)
  }

  function offerRecovery(previousKind) {
    const interruptedIntent = onUnavailable?.()
    if (interruptedIntent !== 'restore') ask(previousKind ?? interruptedIntent ?? (onUnavailable ? 'quit' : 'window'))
  }

  function failed() {
    if (state === 'crashed' || state === 'failed' || disposed) return
    if (retryStartup && !hasDocument && !hung && state === 'loading') {
      retryStartup = false
      retryTimer = setTimeout(() => {
        retryTimer = null
        if (!disposed && state === 'loading' && !hung && !prompt) reopen()
        else if (!disposed && state === 'loading') change('failed')
      }, 2000)
      return
    }
    if (onLoadFailure) onLoadFailure()
    else change('failed')
  }

  function reopen() {
    try { void open() } catch (_) { failed() }
  }

  function open() {
    if (disposed || window.isDestroyed()) return
    const loading = ++generation
    state = 'loading'
    subscribed = false
    return Promise.resolve(load()).catch(error => {
      if (disposed || loading !== generation || error?.code === 'ERR_ABORTED' || error?.errno === ERR_ABORTED) return
      console.error('[renderer-recovery] Application page load failed')
      if (retryTimer === null) failed()
    })
  }

  function loadFailed(_event, code, _description, _url, isMainFrame) {
    if (isMainFrame && code !== ERR_ABORTED && retryTimer === null) failed()
  }

  function gone() {
    if (disposed || state === 'crashed') return
    generation++
    hung = false
    if (retryTimer !== null) clearTimeout(retryTimer)
    retryTimer = null
    change('crashed')
  }

  function processGone(_event, details) {
    // A clean renderer shutdown can be part of the native window teardown.
    if (details?.reason === 'clean-exit') queueMicrotask(gone)
    else gone()
  }

  function documentReady() {
    hasDocument = true
  }

  function loaded() {
    if (disposed || state === 'crashed' || contents.isCrashed?.()) return
    documentReady()
    if (retryTimer !== null) clearTimeout(retryTimer)
    retryTimer = null
    state = 'ready'
    if (!isUnavailable()) dismiss()
  }

  function isUnavailable() {
    return state !== 'ready' || hung || (requireHandshake && !subscribed)
  }

  function navigationStarted(details, _url, isInPlace, isMainFrame) {
    if (!(details?.isMainFrame ?? isMainFrame) || (details?.isSameDocument ?? isInPlace)) return
    if (state !== 'loading') {
      subscribed = false
      state = 'loading'
    }
  }

  function markSubscribed() {
    if (disposed || state === 'crashed' || state === 'failed' || contents.isCrashed?.()) return
    subscribed = true
    if (!isUnavailable()) dismiss()
  }

  function unresponsive() {
    if (disposed || hung || state === 'crashed') return
    hung = true
    dismiss()
    offerRecovery()
  }

  function responsive() {
    if (!hung) return
    hung = false
    dismiss()
    if (state === 'failed' || state === 'crashed') ask(onUnavailable ? 'quit' : 'window')
  }

  const listeners = [
    [contents, 'did-start-navigation', navigationStarted],
    [contents, 'did-fail-load', loadFailed],
    [contents, 'dom-ready', documentReady],
    [contents, 'did-finish-load', loaded],
    [contents, 'render-process-gone', processGone],
    [window, 'unresponsive', unresponsive],
    [window, 'responsive', responsive],
  ]
  for (const [emitter, event, listener] of listeners) emitter.on(event, listener)

  window.once('closed', () => {
    disposed = true
    if (retryTimer !== null) clearTimeout(retryTimer)
    dismiss()
    for (const [emitter, event, listener] of listeners) emitter.removeListener(event, listener)
  })

  return {
    open,
    ask,
    isUnavailable,
    markSubscribed,
    isInterrupted: () => state === 'crashed' || state === 'failed',
  }
}

module.exports = { installRendererRecovery }
