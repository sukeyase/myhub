const { globalShortcut, shell } = require('electron')
const { secureHandle } = require('../utils/ipc-gate')

const registrations = new Map()
const occupied = { success: false, error: '快捷键被占用' }

function replaceShortcut(role, value, run) {
  const shortcut = value ? value.split('+').map(part => part.trim()).join('+') : null
  const current = registrations.get(role)
  if (current && shortcut && shortcut.toLowerCase() === current.shortcut.toLowerCase()) {
    current.run = run
    return { success: true, key: shortcut }
  }

  const next = { shortcut, run }
  try {
    if (shortcut && !globalShortcut.register(shortcut, () => next.run())) return occupied
    if (current) globalShortcut.unregister(current.shortcut)
    if (shortcut) registrations.set(role, next)
    else registrations.delete(role)
    return { success: true, key: shortcut }
  } catch (error) {
    return { success: false, error: error.message }
  }
}

function windowEvent(getMainWindow, effect) {
  const window = getMainWindow()
  if (window && !window.isDestroyed()) effect(window)
}

function updateShowWindowShortcut(shortcut, getMainWindow, showAndFocusMainWindow) {
  return replaceShortcut('show', shortcut, () => {
    windowEvent(getMainWindow, () => showAndFocusMainWindow())
  })
}

async function triggerSafetyKey(getMainWindow, getGameProcess, url) {
  const window = getMainWindow()
  const gameProcess = getGameProcess()
  const gamesRunning = gameProcess.getGameProcessesCount() > 0
  const windowOpen = window && !window.isDestroyed()
  if (!gamesRunning && !(windowOpen && window.isFocused())) return

  if (windowOpen) window.minimize()
  if (gamesRunning) await gameProcess.minimizeAllGameWindows()
  if (url) await shell.openExternal(url)
  windowEvent(() => window, main => main.webContents.send('safety-key-triggered'))
}

function updateSafetyKey(enabled, url, shortcut, getMainWindow, getGameProcess, lockPrivateLibrary) {
  const key = enabled ? (shortcut?.trim() || 'Escape').replace(/(^|\+)\s*Esc\s*$/i, '$1Escape') : null
  const result = replaceShortcut('safety', key, () => {
    lockPrivateLibrary?.('safety-key')
    void triggerSafetyKey(getMainWindow, getGameProcess, url).catch(error => {
      console.error('执行安全键操作失败:', error)
    })
  })
  return result.success ? { success: true } : result
}

function checkShortcutAvailable(key) {
  try {
    if (!globalShortcut.register(key, () => {})) return { success: true, available: false }
    globalShortcut.unregister(key)
    return { success: true, available: true }
  } catch (error) {
    return { success: false, error: error.message }
  }
}

function unregisterAllShortcuts() {
  for (const role of registrations.keys()) replaceShortcut(role, null)
}

function registerIpcHandlers(ipcMain, getMainWindow, getGameProcess, showAndFocusMainWindow, lockPrivateLibrary) {
  secureHandle(ipcMain, 'update-global-shortcut', async (_event, shortcut) => {
    return replaceShortcut('screenshot', shortcut, () => {
      windowEvent(getMainWindow, window => window.webContents.send('global-screenshot-trigger'))
    })
  })
  secureHandle(ipcMain, 'check-global-shortcut-available', async (_event, key) => checkShortcutAvailable(key))
  secureHandle(ipcMain, 'set-safety-key', async (_event, enabled, url, shortcut) => {
    return updateSafetyKey(enabled, url, shortcut, getMainWindow, getGameProcess, lockPrivateLibrary)
  })
  secureHandle(ipcMain, 'update-show-window-shortcut', async (_event, shortcut) => {
    return updateShowWindowShortcut(shortcut, getMainWindow, showAndFocusMainWindow)
  })
}

module.exports = { registerIpcHandlers, unregisterAllShortcuts, updateShowWindowShortcut }
