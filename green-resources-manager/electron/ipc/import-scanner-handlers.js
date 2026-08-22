/**
 * 导入扫描器 IPC 处理器
 *
 * 注册 scan-import-candidates IPC handler。
 * 参数校验、错误脱敏在此层完成。
 */

const importScanner = require('../services/import-scanner')
const { secureHandle } = require('../utils/ipc-gate')

/**
 * 注册 IPC 处理器。
 * @param {import('electron').IpcMain} ipcMain
 */
function registerIpcHandlers(ipcMain) {
  // =========================================================================
  // 新 API：scan-import-candidates
  // =========================================================================
  secureHandle(ipcMain, 'scan-import-candidates', async (_event, options) => {
    try {
      return await importScanner.scanImportCandidates(options)
    } catch (err) {
      // 意外错误脱敏处理
      return {
        success: false,
        code: 'IPC_ERROR',
        message: '扫描处理失败',
      }
    }
  })
}

module.exports = {
  registerIpcHandlers,
}
