const { secureHandle } = require('../utils/ipc-gate')
const dataRoot = require('../utils/data-root')

function registerIpcHandlers(ipcMain, app) {
  secureHandle(ipcMain, 'get-save-data-directory', (_event, mode) => {
    if (mode !== 'initialization') return dataRoot.getSaveDataDir()
    if (!dataRoot.usesRedirectedStorage()) return null

    const { getSaveDataDirectory } = require('../database/sqlite')
    return getSaveDataDirectory()
  })

  secureHandle(ipcMain, 'set-save-data-directory', () => ({
    success: false,
    code: 'STORAGE_RELOCATION_UNSUPPORTED',
    error: '当前版本不支持迁移存储目录',
  }))

  secureHandle(ipcMain, 'set-auto-start', (_event, enabled) => {
    try {
      const settings = enabled
        ? { openAtLogin: true, openAsHidden: false }
        : { openAtLogin: false }
      app.setLoginItemSettings(settings)
      return { success: true }
    } catch (error) {
      return { success: false, error: error.message }
    }
  })

  secureHandle(ipcMain, 'get-auto-start', () => {
    try {
      const { openAtLogin } = app.getLoginItemSettings()
      return { success: true, enabled: openAtLogin }
    } catch (error) {
      return { success: false, error: error.message }
    }
  })
}

module.exports = { registerIpcHandlers }
