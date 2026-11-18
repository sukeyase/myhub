'use strict'

const { secureHandle } = require('../utils/ipc-gate')
const { getTrustedEntry, getTrustedRole, VALID_ROLES } = require('../utils/trusted-webcontents')

const CHANNEL = 'round23-native-window-witness'
const SMOKE_TEST_ENV = 'GRM_SMOKE_TEST'
const WITNESS_ENV = 'GRM_ROUND23_NATIVE_WINDOW_WITNESS'
const ALLOWED_SENDER_ROLES = Object.freeze(['main', 'folder'])

const windowInstanceTokens = new WeakMap()
let nextWindowInstanceToken = 0

function isEnabled(env = process.env) {
  return !!env && env[SMOKE_TEST_ENV] === '1' && env[WITNESS_ENV] === '1'
}

function isPositiveSafeInteger(value) {
  return Number.isSafeInteger(value) && value > 0
}

function hasExactChallenge(input) {
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return false
    const prototype = Object.getPrototypeOf(input)
    if (prototype !== Object.prototype && prototype !== null) return false
    const keys = Object.keys(input)
    return keys.length === 1 && keys[0] === 'challenge' && typeof input.challenge === 'string' &&
      input.challenge.length >= 1 && input.challenge.length <= 128 && input.challenge.trim() === input.challenge
  } catch (_) {
    return false
  }
}

function unavailable() {
  return { ok: false, code: 'NATIVE_WINDOW_WITNESS_UNAVAILABLE' }
}

function getWindowInstanceToken(window) {
  let token = windowInstanceTokens.get(window)
  if (!token) {
    token = `round23-native-window-${++nextWindowInstanceToken}`
    windowInstanceTokens.set(window, token)
  }
  return token
}

function readNativeWindowWitness(event, input, BrowserWindow) {
  if (!hasExactChallenge(input)) return { ok: false, code: 'INVALID_CHALLENGE' }

  try {
    const sender = event?.sender
    if (!sender || typeof sender.isDestroyed !== 'function' || sender.isDestroyed() !== false || !isPositiveSafeInteger(sender.id)) return unavailable()

    const role = getTrustedRole(sender)
    if (!ALLOWED_SENDER_ROLES.includes(role)) return unavailable()

    const owner = BrowserWindow.fromWebContents(sender)
    if (!owner || typeof owner.isDestroyed !== 'function' || owner.isDestroyed() !== false || owner.webContents !== sender || !isPositiveSafeInteger(owner.id)) return unavailable()

    const allWindows = BrowserWindow.getAllWindows()
    if (!Array.isArray(allWindows) || allWindows.length === 0) return unavailable()
    const seenWindowIds = new Set()
    const seenWebContentsIds = new Set()
    const seenWindows = new Set()
    const windows = []
    let ownerMatches = 0

    for (const window of allWindows) {
      if (!window || typeof window !== 'object' || seenWindows.has(window) || typeof window.isDestroyed !== 'function' || window.isDestroyed() !== false) return unavailable()
      if (!isPositiveSafeInteger(window.id) || seenWindowIds.has(window.id)) return unavailable()
      const webContents = window.webContents
      if (!webContents || typeof webContents !== 'object' || typeof webContents.isDestroyed !== 'function' || webContents.isDestroyed() !== false || !isPositiveSafeInteger(webContents.id) || seenWebContentsIds.has(webContents.id)) return unavailable()
      const entry = getTrustedEntry(webContents)
      if (!entry || entry.wc !== webContents || !VALID_ROLES.has(entry.role)) return unavailable()

      seenWindows.add(window)
      seenWindowIds.add(window.id)
      seenWebContentsIds.add(webContents.id)
      windows.push({ windowId: window.id, instanceToken: getWindowInstanceToken(window) })
      if (window === owner) ownerMatches += 1
    }

    if (ownerMatches !== 1 || !seenWindowIds.has(owner.id)) return unavailable()
    windows.sort((left, right) => left.windowId - right.windowId)

    return {
      ok: true,
      challenge: input.challenge,
      webContentsId: sender.id,
      role,
      windowId: owner.id,
      instanceToken: getWindowInstanceToken(owner),
      windows,
    }
  } catch (_) {
    return unavailable()
  }
}

function registerRound23NativeWindowWitnessWhenEnabled(ipcMain, BrowserWindow, env = process.env) {
  if (!isEnabled(env)) return false
  if (!ipcMain || typeof ipcMain.handle !== 'function' || !BrowserWindow || typeof BrowserWindow.fromWebContents !== 'function' || typeof BrowserWindow.getAllWindows !== 'function') return false

  secureHandle(ipcMain, CHANNEL, (event, input) => readNativeWindowWitness(event, input, BrowserWindow), {
    allowedRoles: ALLOWED_SENDER_ROLES,
  })
  return true
}

module.exports = {
  CHANNEL,
  isEnabled,
  registerRound23NativeWindowWitnessWhenEnabled,
}
