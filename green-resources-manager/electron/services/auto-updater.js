const { secureHandle } = require('../utils/ipc-gate')

const UPDATE_UNAVAILABLE_MESSAGE = '请使用 myhub 的本地安装包更新应用'

function initAutoUpdater(autoUpdater, ..._unusedArgs) {
  if (!autoUpdater || (typeof autoUpdater !== 'object' && typeof autoUpdater !== 'function')) return

  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
}

function registerIpcHandlers(ipcMain, ..._unusedArgs) {
  if (!ipcMain || typeof ipcMain.handle !== 'function') return

  const unavailable = async () => ({
    success: false,
    error: UPDATE_UNAVAILABLE_MESSAGE,
  })

  secureHandle(ipcMain, 'check-for-updates', unavailable)
  secureHandle(ipcMain, 'quit-and-install', unavailable)
}

module.exports = {
  initAutoUpdater,
  registerIpcHandlers,
}
