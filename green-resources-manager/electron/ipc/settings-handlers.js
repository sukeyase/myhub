/**
 * @module SettingsHandlers
 * @description 管理应用程序的设置相关的 IPC 处理器。
 *
 * 主要功能:
 * 1. 获取和设置存档目录路径。
 * 2. 拒绝不安全的运行时存档目录迁移。
 * 3. 设置和获取开机自启状态。
 * 4. 注册与设置相关的 IPC 处理器。
 *
 * 导出的函数:
 * - `registerIpcHandlers(ipcMain, app, dialog, getMainWindow)`: 注册 IPC 处理器。
 *
 * IPC 处理器:
 * - `get-save-data-directory`: 获取存档目录路径。
 * - `set-save-data-directory`: 拒绝存档目录迁移，保留现有调用接口。
 * - `set-auto-start`: 设置开机自启。
 * - `get-auto-start`: 获取开机自启状态。
 */

const { secureHandle } = require('../utils/ipc-gate')

/**
 * 注册与设置相关的 IPC 处理器。
 * @param {Object} ipcMain - Electron 的 ipcMain 对象。
 * @param {Object} app - Electron 的 app 对象。
 * @param {Object} dialog - Electron 的 dialog 对象。
 * @param {Function} getMainWindow - 获取主窗口的函数。
 */
function registerIpcHandlers(ipcMain, app, dialog, getMainWindow) {
  // 获取存档目录路径（Round 21A：临时数据根覆盖时返回隔离目录）
  secureHandle(ipcMain, 'get-save-data-directory', (event, mode) => {
    const dataRoot = require('../utils/data-root')
    // Existing no-argument caller still means reset-to-default. Initialization
    // needs the selected directory only when storage is redirected.
    if (mode === 'initialization') {
      return dataRoot.usesRedirectedStorage() ? require('../database/sqlite').getSaveDataDirectory() : null
    }
    return dataRoot.getSaveDataDir()
  })

  // Keep the IPC contract, but never byte-copy live SQLite databases or switch
  // storage roots in a running application. This applies on every platform.
  // Existing configured custom libraries are still loaded by the storage resolver.
  // Refuse before a dialog, filesystem access, or settings/bootstrap mutation.
  secureHandle(ipcMain, 'set-save-data-directory', async () => ({
    success: false,
    code: 'STORAGE_RELOCATION_UNSUPPORTED',
    error: '为保护数据库和附件，暂不支持更改存档目录。已配置的自定义存档目录仍可正常使用。',
  }))

  // 设置开机自启
  secureHandle(ipcMain, 'set-auto-start', async (event, enabled) => {
    try {
      console.log('设置开机自启:', enabled)

      if (enabled) {
        // 启用开机自启
        app.setLoginItemSettings({
          openAtLogin: true,
          openAsHidden: false
        })
        console.log('✅ 开机自启已启用')
      } else {
        // 禁用开机自启
        app.setLoginItemSettings({
          openAtLogin: false
        })
        console.log('✅ 开机自启已禁用')
      }

      return { success: true }
    } catch (error) {
      console.error('设置开机自启失败:', error)
      return { success: false, error: error.message }
    }
  })

  // 获取开机自启状态
  secureHandle(ipcMain, 'get-auto-start', async () => {
    try {
      const loginItemSettings = app.getLoginItemSettings()
      const enabled = loginItemSettings.openAtLogin
      console.log('当前开机自启状态:', enabled)
      return { success: true, enabled: enabled }
    } catch (error) {
      console.error('获取开机自启状态失败:', error)
      return { success: false, error: error.message }
    }
  })
}

module.exports = {
  registerIpcHandlers
}

