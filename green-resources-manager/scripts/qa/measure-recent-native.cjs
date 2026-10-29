'use strict'

const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { fileURLToPath } = require('node:url')

const RUNNER = 'recent-native-measurement'
const PORT = 49269
const VIEWPORTS = [
  { name: 'wide', width: 1180, height: 760 },
  { name: 'medium', width: 957, height: 760 },
  { name: 'narrow', width: 800, height: 760 },
]
const APP_ROOT = path.resolve(__dirname, '../..')
const WORKTREE_ROOT = path.resolve(APP_ROOT, '..')
const PROFILE_ROOT = path.join(WORKTREE_ROOT, 'qa', 'windows-six-resources-20261017')
const TEMP_DATA_ROOT = path.join(PROFILE_ROOT, 'temp-data')
const USER_DATA_ROOT = path.join(PROFILE_ROOT, 'chromium')
const EVIDENCE_ROOT = path.join(PROFILE_ROOT, 'evidence')
const MANIFEST_PATH = path.join(PROFILE_ROOT, 'native-session.json')
const APP_PAGE_PATH = path.join(APP_ROOT, 'dist', 'index.html')
const MANIFEST_KEYS = ['appRoot', 'createdAt', 'pid', 'port', 'purpose', 'schemaVersion', 'tempDataRoot', 'userDataRoot']

function fail(code, details) {
  const error = new Error(code)
  error.code = code
  if (details !== undefined) error.details = details
  return error
}

function validateEvidenceSlug(value) {
  if (typeof value !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(value)) throw fail('INVALID_EVIDENCE_SLUG')
  return value
}

function parseInvocation(argv) {
  if (!Array.isArray(argv)) throw fail('INVALID_ARGUMENTS')
  if (!argv.includes('--run')) return { status: 'disabled' }
  if (argv.length !== 3 || argv[0] !== '--run' || argv[1] !== '--evidence') throw fail('INVALID_ARGUMENTS')
  return { status: 'run', evidenceSlug: validateEvidenceSlug(argv[2]) }
}

function normalizedPath(value) {
  if (typeof value !== 'string' || value.trim() !== value || !value) return null
  let result = path.resolve(value)
  if (result.startsWith('\\\\?\\')) result = result.slice(4)
  return result.replace(/[\\/]+$/u, '').toLowerCase()
}

function samePath(left, right) {
  const a = normalizedPath(left)
  const b = normalizedPath(right)
  return a !== null && b !== null && a === b
}

function validateManifest(value, now = Date.now()) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(MANIFEST_KEYS)) {
    throw fail('INVALID_MANIFEST')
  }
  if (
    value.schemaVersion !== 1 ||
    value.purpose !== RUNNER ||
    !Number.isSafeInteger(value.pid) ||
    value.pid <= 0 ||
    value.port !== PORT ||
    !samePath(value.appRoot, APP_ROOT) ||
    !samePath(value.tempDataRoot, TEMP_DATA_ROOT) ||
    !samePath(value.userDataRoot, USER_DATA_ROOT)
  ) throw fail('MANIFEST_SCOPE_MISMATCH')
  const createdAt = typeof value.createdAt === 'string' ? Date.parse(value.createdAt) : NaN
  const createdDate = new Date(createdAt)
  const today = new Date(now)
  if (
    !Number.isFinite(createdAt) ||
    createdDate.getFullYear() !== today.getFullYear() ||
    createdDate.getMonth() !== today.getMonth() ||
    createdDate.getDate() !== today.getDate() ||
    createdAt > now
  ) throw fail('MANIFEST_TIME_INVALID')
  return value
}

function checkPath(target, allowMissingLeaf = false) {
  const absolute = path.resolve(target)
  const parsed = path.parse(absolute)
  let current = parsed.root
  const parts = absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)
  for (let index = 0; index < parts.length; index += 1) {
    current = path.join(current, parts[index])
    let stat
    try { stat = fs.lstatSync(current) } catch (error) {
      if (error && error.code === 'ENOENT' && allowMissingLeaf && index === parts.length - 1) return
      throw fail('PATH_CHECK_FAILED')
    }
    if (stat.isSymbolicLink()) throw fail('REPARSE_PATH_REFUSED')
    if (process.platform === 'win32' && fs.realpathSync.native) {
      let realPath
      try { realPath = fs.realpathSync.native(current) } catch (_) { throw fail('PATH_CHECK_FAILED') }
      if (!samePath(realPath, current)) throw fail('REPARSE_PATH_REFUSED')
    }
    if (index < parts.length - 1 && !stat.isDirectory()) throw fail('UNSAFE_PATH')
  }
}

function requireDirectory(target) {
  checkPath(target)
  let stat
  try {
    stat = fs.lstatSync(target)
  } catch (_) { throw fail('FIXED_PROFILE_PATH_MISSING') }
  if (!stat.isDirectory()) throw fail('UNSAFE_PATH')
}

function createEvidenceDirectory(slug) {
  validateEvidenceSlug(slug)
  for (const directory of [PROFILE_ROOT, TEMP_DATA_ROOT, USER_DATA_ROOT, EVIDENCE_ROOT]) requireDirectory(directory)
  checkPath(MANIFEST_PATH, true)
  const target = path.resolve(EVIDENCE_ROOT, slug)
  if (path.dirname(target) !== path.resolve(EVIDENCE_ROOT)) throw fail('UNSAFE_EVIDENCE_PATH')
  checkPath(target, true)
  try { fs.mkdirSync(target) } catch (error) {
    throw fail(error && error.code === 'EEXIST' ? 'EVIDENCE_ALREADY_EXISTS' : 'EVIDENCE_CREATE_FAILED')
  }
  requireDirectory(target)
  return target
}

function readManifest() {
  let stat
  try { stat = fs.lstatSync(MANIFEST_PATH) } catch (_) { throw fail('MANIFEST_MISSING') }
  if (!stat.isFile() || stat.isSymbolicLink()) throw fail('MANIFEST_UNSAFE')
  try { return validateManifest(JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'))) } catch (error) {
    if (error && error.code) throw error
    throw fail('MANIFEST_INVALID')
  }
}

function isAppPageUrl(value) {
  let url
  try { url = new URL(value) } catch (_) { return false }
  if (url.protocol !== 'file:' || url.search) return false
  url.hash = ''
  try { return samePath(fileURLToPath(url), APP_PAGE_PATH) } catch (_) { return false }
}

function validateWebSocketUrl(value) {
  let url
  try { url = new URL(value) } catch (_) { throw fail('CDP_WEBSOCKET_URL_INVALID') }
  if (
    url.protocol !== 'ws:' ||
    url.hostname !== '127.0.0.1' ||
    url.port !== String(PORT) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/devtools\/(?:browser|page)\/[A-Za-z0-9_-]+$/u.test(url.pathname)
  ) throw fail('CDP_WEBSOCKET_URL_INVALID')
  return url.href
}

function selectUniquePageTarget(targets) {
  if (!Array.isArray(targets)) throw fail('CDP_TARGETS_INVALID')
  const matches = targets.filter((target) =>
    target && target.type === 'page' && typeof target.url === 'string' && isAppPageUrl(target.url))
  if (matches.length !== 1) throw fail('APP_PAGE_TARGET_NOT_UNIQUE')
  const target = matches[0]
  if (typeof target.id !== 'string' || !target.id) throw fail('CDP_TARGET_ID_INVALID')
  return {
    id: target.id,
    url: target.url,
    webSocketDebuggerUrl: validateWebSocketUrl(target.webSocketDebuggerUrl),
  }
}

function commandLineHasPath(commandLine, expected) {
  if (typeof commandLine !== 'string') return false
  const text = commandLine.replace(/[\\/]+/gu, '\\').toLowerCase()
  const pathText = path.resolve(expected).replace(/[\\/]+/gu, '\\').toLowerCase()
  let offset = text.indexOf(pathText)
  while (offset !== -1) {
    const before = offset ? text[offset - 1] : ''
    const after = text[offset + pathText.length] || ''
    if ((before === '' || /[\s"=]/u.test(before)) && (after === '' || /[\\/"\s]/u.test(after))) return true
    offset = text.indexOf(pathText, offset + 1)
  }
  return false
}

function verifyProcessIdentity(manifest, metadata) {
  const listeners = metadata && Array.isArray(metadata.listeners) ? metadata.listeners : []
  const listener = listeners[0]
  const process = metadata && metadata.process
  if (
    listeners.length !== 1 ||
    !listener ||
    listener.localAddress !== '127.0.0.1' ||
    Number(listener.processId) !== manifest.pid ||
    !process ||
    Number(process.processId) !== manifest.pid ||
    String(process.name).toLowerCase() !== 'electron.exe' ||
    !commandLineHasPath(process.commandLine, APP_ROOT) ||
    !commandLineHasPath(process.commandLine, USER_DATA_ROOT)
  ) throw fail('PROCESS_IDENTITY_MISMATCH')
  return true
}

function readProcessMetadata(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) throw fail('PROCESS_ID_INVALID')
  const { execFileSync } = require('node:child_process')
  const command = [
    "$ErrorActionPreference='Stop'",
    '$l=@(Get-NetTCPConnection -State Listen -LocalPort ' + PORT + ' | Select-Object LocalAddress,OwningProcess -Unique)',
    "$e=Get-CimInstance Win32_Process -Filter 'ProcessId = " + pid + "'",
    "if($null -eq $e){throw 'PROCESS_NOT_FOUND'}",
    '[pscustomobject]@{listeners=@($l|ForEach-Object{[pscustomobject]@{localAddress=[string]$_.LocalAddress;processId=[int]$_.OwningProcess}});process=[pscustomobject]@{processId=[int]$e.ProcessId;name=[string]$e.Name;commandLine=[string]$e.CommandLine}}|ConvertTo-Json -Compress -Depth 4',
  ].join(';')
  try {
    return JSON.parse(execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command], {
      encoding: 'utf8', windowsHide: true, timeout: 10000, maxBuffer: 65536,
    }).trim())
  } catch (_) { throw fail('PROCESS_METADATA_UNAVAILABLE') }
}

function requestJson(route) {
  if (!['/json', '/json/version'].includes(route)) return Promise.reject(fail('CDP_HTTP_URL_INVALID'))
  return new Promise((resolve, reject) => {
    let settled = false
    let bytes = 0
    let timer
    const finish = (error, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve(value)
    }
    const request = http.get('http://127.0.0.1:' + PORT + route, { headers: { Accept: 'application/json' } }, (response) => {
      const chunks = []
      response.setEncoding('utf8')
      response.on('data', (chunk) => {
        bytes += Buffer.byteLength(chunk)
        if (bytes > 1024 * 1024) {
          response.destroy()
          finish(fail('CDP_HTTP_RESPONSE_TOO_LARGE'))
        } else chunks.push(chunk)
      })
      response.on('end', () => {
        if (response.statusCode !== 200) return finish(fail('CDP_HTTP_STATUS_INVALID'))
        try { finish(null, JSON.parse(chunks.join(''))) } catch (_) { finish(fail('CDP_HTTP_JSON_INVALID')) }
      })
      response.on('error', () => finish(fail('CDP_HTTP_FAILED')))
    })
    timer = setTimeout(() => {
      request.destroy()
      finish(fail('CDP_HTTP_TIMEOUT'))
    }, 5000)
    request.on('error', () => finish(fail('CDP_HTTP_FAILED')))
  })
}

async function connectCdp(value) {
  const url = validateWebSocketUrl(value)
  const imported = require('ws')
  const WebSocket = imported.WebSocket || imported
  const socket = new WebSocket(url, { perMessageDeflate: false, handshakeTimeout: 5000 })
  await new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      socket.terminate()
      reject(fail('CDP_CONNECT_TIMEOUT'))
    }, 5500)
    socket.once('open', () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve()
    })
    socket.once('error', () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.terminate()
      reject(fail('CDP_CONNECT_FAILED'))
    })
  })

  const pending = new Map()
  let nextId = 1
  const rejectPending = () => {
    for (const [id, item] of pending) {
      clearTimeout(item.timer)
      item.reject(fail('CDP_CONNECTION_CLOSED'))
      pending.delete(id)
    }
  }
  socket.on('close', rejectPending)
  socket.on('error', rejectPending)
  socket.on('message', (raw) => {
    let message
    try { message = JSON.parse(raw.toString()) } catch (_) {
      rejectPending()
      socket.terminate()
      return
    }
    if (!message || !Number.isInteger(message.id)) return
    const item = pending.get(message.id)
    if (!item) return
    pending.delete(message.id)
    clearTimeout(item.timer)
    if (message.error) item.reject(fail('CDP_COMMAND_FAILED', { method: item.method }))
    else item.resolve(message.result || {})
  })
  return {
    send(method, params = {}) {
      if (socket.readyState !== 1) return Promise.reject(fail('CDP_CONNECTION_CLOSED'))
      const id = nextId++
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id)
          reject(fail('CDP_COMMAND_TIMEOUT', { method }))
        }, 5000)
        pending.set(id, { method, resolve, reject, timer })
        socket.send(JSON.stringify({ id, method, params }), (error) => {
          const item = pending.get(id)
          if (!error || !item) return
          pending.delete(id)
          clearTimeout(item.timer)
          item.reject(fail('CDP_SEND_FAILED', { method }))
        })
      })
    },
    close() {
      if (socket.readyState === 3) return Promise.resolve()
      return new Promise((resolve) => {
        let finished = false
        const finish = () => {
          if (finished) return
          finished = true
          clearTimeout(timer)
          socket.removeListener('close', finish)
          resolve()
        }
        const timer = setTimeout(() => {
          socket.terminate()
          finish()
        }, 750)
        socket.once('close', finish)
        if (socket.readyState === 1) {
          try { socket.close() } catch (_) {
            socket.terminate()
            finish()
          }
        }
      })
    },
  }
}

async function evaluate(client, expression) {
  const response = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (response.exceptionDetails || !response.result || !Object.prototype.hasOwnProperty.call(response.result, 'value')) {
    throw fail('PAGE_EVALUATION_FAILED')
  }
  return response.result.value
}

function inspectPage() {
  const round = (value) => Number.isFinite(value) ? Math.round(value * 10) / 10 : null
  const rect = (element) => {
    if (!element) return null
    const box = element.getBoundingClientRect()
    return { left: round(box.left), top: round(box.top), right: round(box.right), bottom: round(box.bottom), width: round(box.width), height: round(box.height) }
  }
  const scroll = (element) => element ? { scrollWidth: element.scrollWidth, clientWidth: element.clientWidth } : null
  const recent = document.querySelector('.recent-view')
  const content = recent && recent.querySelector('.recent-content')
  const grid = recent && recent.querySelector('.resources-grid')
  const cards = recent ? Array.from(recent.querySelectorAll('.resource-card')) : []
  const gridRect = rect(grid)
  const style = grid ? getComputedStyle(grid) : null
  const paddingLeft = style ? Number.parseFloat(style.paddingLeft) || 0 : 0
  const paddingRight = style ? Number.parseFloat(style.paddingRight) || 0 : 0
  const columns = []
  const items = cards.map((card) => {
    const cardRect = rect(card)
    if (cardRect && !columns.some((left) => Math.abs(left - cardRect.left) <= 1)) columns.push(cardRect.left)
    const image = card.querySelector('.resource-thumbnail img')
    const title = card.querySelector('.resource-title')
    return {
      rect: cardRect,
      image: image ? { complete: image.complete, naturalWidth: image.naturalWidth, rect: rect(image) } : { complete: false, naturalWidth: 0 },
      title: title ? { rect: rect(title), scrollWidth: title.scrollWidth, clientWidth: title.clientWidth } : null,
    }
  })
  const root = document.documentElement
  return {
    pageUrl: location.href,
    recentPresent: Boolean(recent),
    viewport: { width: innerWidth, height: innerHeight, devicePixelRatio },
    grid: grid ? {
      rect: gridRect,
      availableWidth: round(gridRect.width - paddingLeft - paddingRight),
      contentLeft: round(gridRect.left + paddingLeft),
      contentRight: round(gridRect.right - paddingRight),
      templateColumns: style.gridTemplateColumns,
      columnCount: columns.length,
      columnPositions: columns.sort((a, b) => a - b),
    } : null,
    cardCount: cards.length,
    cards: items,
    scroll: { document: scroll(root), body: scroll(document.body), recent: scroll(recent), content: scroll(content), grid: scroll(grid) },
  }
}

const INSPECT = '(' + inspectPage.toString() + ')()'
const READ_VIEWPORT = '({ width: innerWidth, height: innerHeight, devicePixelRatio })'

async function readSnapshot(client) {
  const value = await evaluate(client, INSPECT)
  if (!value || typeof value !== 'object') throw fail('PAGE_MEASUREMENT_INVALID')
  return value
}

async function readViewport(client) {
  const value = await evaluate(client, READ_VIEWPORT)
  if (!value || !Number.isFinite(value.width) || !Number.isFinite(value.height) || !Number.isFinite(value.devicePixelRatio)) {
    throw fail('VIEWPORT_MEASUREMENT_INVALID')
  }
  return value
}

function delay(ms) {
  let timer
  return new Promise((resolve) => { timer = setTimeout(resolve, ms) }).finally(() => clearTimeout(timer))
}

async function waitReady(client) {
  let last
  for (let i = 0; i < 12; i += 1) {
    last = await readSnapshot(client)
    if (isAppPageUrl(last.pageUrl) && last.recentPresent && last.cardCount === 6) return last
    if (i < 11) await delay(100)
  }
  throw fail('RECENT_PAGE_NOT_READY', { observation: last })
}

async function waitStable(client) {
  let before
  let last
  for (let i = 0; i < 12; i += 1) {
    last = await readSnapshot(client)
    if (
      Array.isArray(last.cards) &&
      last.cards.every((item) => item.image && item.image.complete === true) &&
      before &&
      JSON.stringify(before) === JSON.stringify(last)
    ) return last
    before = last
    if (i < 11) await delay(100)
  }
  throw fail('LAYOUT_NOT_STABLE', { observation: last })
}

function validRect(value) {
  return Boolean(value && ['left', 'right', 'top', 'bottom', 'width', 'height'].every((key) => Number.isFinite(value[key])) &&
    value.width > 0 && value.height > 0)
}

function geometryFailures(value, expected) {
  const failures = []
  if (!value || typeof value !== 'object') return ['PAGE_MEASUREMENT_INVALID']
  if (!isAppPageUrl(value.pageUrl)) failures.push('PAGE_URL_MISMATCH')
  if (value.recentPresent !== true) failures.push('RECENT_VIEW_MISSING')
  if (value.cardCount !== 6 || !Array.isArray(value.cards) || value.cards.length !== 6) failures.push('RECENT_CARD_COUNT_MISMATCH')
  if (
    !value.viewport ||
    !Number.isFinite(value.viewport.width) ||
    !Number.isFinite(value.viewport.height) ||
    Math.abs(value.viewport.width - expected.width) > 1 ||
    Math.abs(value.viewport.height - expected.height) > 1 ||
    !Number.isFinite(value.viewport.devicePixelRatio) ||
    value.viewport.devicePixelRatio <= 0
  ) failures.push('CSS_VIEWPORT_MISMATCH')
  const grid = value.grid
  if (!grid || !Number.isFinite(grid.availableWidth) || grid.availableWidth <= 0 || !Number.isInteger(grid.columnCount) || grid.columnCount < 1) {
    failures.push('GRID_MEASUREMENT_INVALID')
  } else if (grid.availableWidth >= 376 && grid.columnCount < 2) failures.push('WIDE_GRID_SINGLE_COLUMN')
  if (Array.isArray(value.cards)) value.cards.forEach((card, index) => {
    const suffix = String(index + 1)
    if (!card || !validRect(card.rect)) {
      failures.push('CARD_RECT_INVALID_' + suffix)
      return
    }
    if (grid && Number.isFinite(grid.contentLeft) && Number.isFinite(grid.contentRight) &&
        (card.rect.left < grid.contentLeft - 1 || card.rect.right > grid.contentRight + 1)) {
      failures.push('CARD_OUTSIDE_GRID_' + suffix)
    }
    if (!card.image || card.image.complete !== true || !Number.isFinite(card.image.naturalWidth) || card.image.naturalWidth <= 0) {
      failures.push('CARD_IMAGE_NOT_LOADED_' + suffix)
    }
    if (!card.title || !validRect(card.title.rect) ||
        !Number.isFinite(card.title.scrollWidth) || !Number.isFinite(card.title.clientWidth)) {
      failures.push('CARD_TITLE_MEASUREMENT_INVALID_' + suffix)
    }
  })
  const documents = value.scroll && [value.scroll.document, value.scroll.body]
  if (!documents || documents.some((doc) =>
    !doc || !Number.isFinite(doc.scrollWidth) || !Number.isFinite(doc.clientWidth) || doc.scrollWidth > doc.clientWidth + 1)) {
    failures.push('DOCUMENT_HORIZONTAL_OVERFLOW')
  }
  return failures
}

function assertGeometry(value, expected) {
  const failures = geometryFailures(value, expected)
  if (failures.length) throw fail('GEOMETRY_ASSERTION_FAILED', { failures, observation: value })
  return { status: 'pass', failures: [] }
}

function validBounds(bounds) {
  if (!bounds || !['left', 'top', 'width', 'height'].every((key) => Number.isFinite(bounds[key])) ||
      bounds.width <= 0 || bounds.height <= 0) throw fail('NATIVE_WINDOW_BOUNDS_INVALID')
  const result = { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height }
  if (typeof bounds.windowState === 'string') result.windowState = bounds.windowState
  return result
}

function adjustedBounds(bounds, current, target) {
  const old = validBounds(bounds)
  if (!current || !Number.isFinite(current.width) || !Number.isFinite(current.height) ||
      !target || !Number.isInteger(target.width) || !Number.isInteger(target.height)) {
    throw fail('VIEWPORT_ADJUSTMENT_INPUT_INVALID')
  }
  return {
    left: old.left,
    top: old.top,
    width: Math.max(1, Math.round(old.width + target.width - current.width)),
    height: Math.max(1, Math.round(old.height + target.height - current.height)),
    windowState: 'normal',
  }
}

function sameBounds(a, b) {
  const left = validBounds(a)
  const right = validBounds(b)
  return left.left === right.left && left.top === right.top && left.width === right.width &&
    left.height === right.height && (left.windowState || '') === (right.windowState || '')
}

async function windowInfo(browser, targetId, windowId) {
  const value = await browser.send('Browser.getWindowForTarget', { targetId })
  if (!value || !Number.isSafeInteger(value.windowId) || value.windowId < 0) throw fail('NATIVE_WINDOW_ID_INVALID')
  if (windowId !== undefined && value.windowId !== windowId) throw fail('NATIVE_WINDOW_ID_CHANGED')
  return { windowId: value.windowId, bounds: validBounds(value.bounds) }
}

async function resizeTo(browser, page, targetId, windowId, target) {
  const matches = (size) => Math.abs(size.width - target.width) <= 1 && Math.abs(size.height - target.height) <= 1
  let size = await readViewport(page)
  let count = 0
  while (!matches(size) && count < 3) {
    const current = await windowInfo(browser, targetId, windowId)
    await browser.send('Browser.setWindowBounds', {
      windowId,
      bounds: adjustedBounds(current.bounds, size, target),
    })
    count += 1
    for (let i = 0; i < 10; i += 1) {
      size = await readViewport(page)
      if (matches(size)) break
      if (i < 9) await delay(100)
    }
  }
  if (!matches(size)) throw fail('NATIVE_VIEWPORT_MISMATCH', { target, actual: size, adjustments: count })
  return count
}

function screenshotBuffer(value) {
  if (!value || typeof value.data !== 'string') throw fail('RENDERER_SCREENSHOT_INVALID')
  const image = Buffer.from(value.data, 'base64')
  if (!image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || image.length < 8) {
    throw fail('RENDERER_SCREENSHOT_INVALID')
  }
  return image
}

async function screenshot(client) {
  return screenshotBuffer(await client.send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: false,
  }))
}

function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' })
}

async function withBoundsRestored(original, work, restore, onError) {
  let value
  let primary
  let restoreFailure
  try { value = await work() } catch (error) {
    primary = error instanceof Error ? error : fail('RUNTIME_FAILED')
    if (onError) {
      try { await onError(primary) } catch (captureError) {
        primary.failureScreenshotError = captureError.code || 'FAILURE_SCREENSHOT_FAILED'
      }
    }
  }
  try { await restore(original) } catch (error) { restoreFailure = error instanceof Error ? error : fail('NATIVE_BOUNDS_RESTORE_FAILED') }
  if (primary) {
    if (restoreFailure) primary.restoreFailure = restoreFailure.code || 'NATIVE_BOUNDS_RESTORE_FAILED'
    throw primary
  }
  if (restoreFailure) {
    restoreFailure.restoreFailure = restoreFailure.code || 'NATIVE_BOUNDS_RESTORE_FAILED'
    throw restoreFailure
  }
  return value
}

async function executeRun(invocation) {
  const evidence = createEvidenceDirectory(invocation.evidenceSlug)
  const clients = []
  const state = {
    completed: [],
    observations: [],
    originalBounds: null,
    nativeBoundsRestored: false,
    failureScreenshotAttempted: false,
    failureScreenshot: null,
    failureScreenshotError: null,
  }
  let page
  let primary
  let result

  const captureFailure = async () => {
    if (!page || state.failureScreenshotAttempted) return
    state.failureScreenshotAttempted = true
    try {
      fs.writeFileSync(path.join(evidence, 'failure.png'), await screenshot(page), { flag: 'wx' })
      state.failureScreenshot = 'failure.png'
    } catch (error) { state.failureScreenshotError = error && error.code || 'FAILURE_SCREENSHOT_FAILED' }
  }

  try {
    checkPath(APP_PAGE_PATH)
    let pageStat
    try { pageStat = fs.lstatSync(APP_PAGE_PATH) } catch (_) { throw fail('APP_PAGE_FILE_MISSING') }
    if (!pageStat.isFile() || pageStat.isSymbolicLink()) throw fail('APP_PAGE_FILE_UNSAFE')
    const manifest = readManifest()
    verifyProcessIdentity(manifest, readProcessMetadata(manifest.pid))
    const [targets, version] = await Promise.all([requestJson('/json'), requestJson('/json/version')])
    const target = selectUniquePageTarget(targets)
    if (!version || typeof version.webSocketDebuggerUrl !== 'string') throw fail('CDP_BROWSER_TARGET_INVALID')
    const browser = await connectCdp(version.webSocketDebuggerUrl)
    clients.push(browser)
    page = await connectCdp(target.webSocketDebuggerUrl)
    clients.push(page)
    await page.send('Page.enable')
    await page.send('Runtime.enable')
    const original = await windowInfo(browser, target.id)
    state.originalBounds = original.bounds

    result = await withBoundsRestored(original.bounds, async () => {
      await waitReady(page)
      for (const targetViewport of VIEWPORTS) {
        const adjustments = await resizeTo(browser, page, target.id, original.windowId, targetViewport)
        const measured = await waitStable(page)
        const bounds = await windowInfo(browser, target.id, original.windowId)
        const failedAssertions = geometryFailures(measured, targetViewport)
        const base = targetViewport.name
        const record = {
          schemaVersion: 1,
          runner: RUNNER,
          status: failedAssertions.length ? 'failed' : 'pass',
          capturedAt: new Date().toISOString(),
          screenshot: base + '.png',
          screenshotKind: 'Electron renderer PNG; excludes the native title bar',
          requestedViewport: targetViewport,
          nativeWindow: { windowId: original.windowId, outerBounds: bounds.bounds },
          viewportAdjustments: adjustments,
          measurement: measured,
          failedAssertions,
        }
        fs.writeFileSync(path.join(evidence, base + '.png'), await screenshot(page), { flag: 'wx' })
        writeJson(path.join(evidence, base + '.json'), record)
        state.observations.push(record)
        if (failedAssertions.length) {
          const error = fail('GEOMETRY_ASSERTION_FAILED', { failures: failedAssertions, observation: measured })
          error.stage = base
          throw error
        }
        state.completed.push(base)
      }
      return { status: 'complete', completedViewports: state.completed.slice() }
    }, async (bounds) => {
      await browser.send('Browser.setWindowBounds', { windowId: original.windowId, bounds })
      let current
      for (let i = 0; i < 10; i += 1) {
        current = await windowInfo(browser, target.id, original.windowId)
        if (sameBounds(current.bounds, bounds)) {
          state.nativeBoundsRestored = true
          return
        }
        if (i < 9) await delay(100)
      }
      throw fail('NATIVE_BOUNDS_RESTORE_FAILED', { actual: current && current.bounds })
    }, captureFailure)
  } catch (error) { primary = error instanceof Error ? error : fail('RUNTIME_FAILED') }

  if (primary && !state.failureScreenshotAttempted) await captureFailure()
  const closeErrors = []
  for (const client of clients.reverse()) {
    try { await client.close() } catch (_) { closeErrors.push('CDP_CLOSE_FAILED') }
  }
  if (!primary && closeErrors.length) primary = fail('CDP_CLOSE_FAILED')
  if (!primary) {
    try {
      writeJson(path.join(evidence, 'run-summary.json'), {
        schemaVersion: 1,
        runner: RUNNER,
        status: 'complete',
        completedAt: new Date().toISOString(),
        screenshotKind: 'Electron renderer PNG; excludes the native title bar',
        completedViewports: state.completed,
        originalNativeBounds: state.originalBounds,
        nativeBoundsRestored: state.nativeBoundsRestored,
      })
    } catch (_) { primary = fail('EVIDENCE_WRITE_FAILED') }
  }
  if (primary) {
    const record = {
      schemaVersion: 1,
      runner: RUNNER,
      status: 'FAILED_FIRST_MISMATCH',
      failedAt: new Date().toISOString(),
      stage: primary.stage || 'preflight-or-runtime',
      code: primary.code || 'RUNTIME_FAILED',
      failedAssertions: primary.details && primary.details.failures || [],
      failureDetails: primary.details || null,
      completedViewports: state.completed,
      observations: state.observations,
      failureScreenshot: state.failureScreenshot,
      failureScreenshotAttempted: state.failureScreenshotAttempted,
      failureScreenshotError: state.failureScreenshotError || primary.failureScreenshotError || null,
      restoreFailure: primary.restoreFailure || null,
      originalNativeBounds: state.originalBounds,
      nativeBoundsRestored: state.nativeBoundsRestored,
      cleanupErrors: closeErrors,
    }
    try {
      writeJson(path.join(evidence, 'failure.json'), record)
      primary.failureRecordWritten = true
    } catch (_) { primary.failureRecordWritten = false }
    throw primary
  }
  return { status: 'complete', runner: RUNNER, evidenceSlug: invocation.evidenceSlug, completedViewports: state.completed }
}

async function main(argv = process.argv.slice(2), dependencies = {}) {
  const invocation = parseInvocation(argv)
  if (invocation.status === 'disabled') return { status: 'disabled', runner: RUNNER }
  return (dependencies.executeRun || executeRun)(invocation)
}

module.exports = {
  RUNNER, PORT, VIEWPORTS, APP_ROOT, WORKTREE_ROOT, PROFILE_ROOT, TEMP_DATA_ROOT, USER_DATA_ROOT,
  EVIDENCE_ROOT, MANIFEST_PATH, APP_PAGE_PATH, validateEvidenceSlug, parseInvocation, samePath,
  validateManifest, validateWebSocketUrl, isAppPageUrl, selectUniquePageTarget,
  commandLineHasPath, verifyProcessIdentity, adjustedBounds, geometryFailures, assertGeometry,
  withBoundsRestored, main,
}

if (require.main === module) {
  main().then((value) => process.stdout.write(JSON.stringify(value) + '\n')).catch((error) => {
    const output = {
      status: 'failed',
      runner: RUNNER,
      code: error && error.code || 'RUNTIME_FAILED',
    }
    if (error && typeof error.failureRecordWritten === 'boolean') {
      output.failureRecordWritten = error.failureRecordWritten
    }
    process.stderr.write(JSON.stringify(output) + '\n')
    process.exitCode = 1
  })
}
