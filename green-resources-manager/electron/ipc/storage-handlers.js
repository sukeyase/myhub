/**
 * ============================================================================
 * 存储卷 IPC 处理器 (Storage Handlers)
 * ============================================================================
 *
 * 注册 list-storage-volumes 和 get-storage-info-for-path 两个 IPC handler。
 * 支持依赖注入，便于自动测试。
 *
 * handler 在调用 injected resolver 之前必须校验参数。
 * 路径校验函数 validateStoragePathInput 与 storage-resolver 共用同一个生产实现。
 * ============================================================================
 */

const {
  listStorageVolumes: defaultListVolumes,
  getStorageInfoForPath: defaultGetPathInfo,
  validateStoragePathInput,
} = require('../services/storage-resolver')
const { secureHandle } = require('../utils/ipc-gate')

/**
 * 包装 resolver 调用：意外异常 → 安全错误。
 * 不暴露 error.message、error.stack、PowerShell 命令、stderr、GUID、序列号。
 *
 * @param {Function} operation
 * @returns {Function} 异步包装函数
 */
function safeCall(operation) {
  return async function (...args) {
    try {
      return await operation(...args)
    } catch {
      return {
        success: false,
        error: {
          code: 'STORAGE_ENUMERATION_FAILED',
          message: '存储卷操作失败',
        }
      }
    }
  }
}

/**
 * 注册存储卷相关 IPC handler。
 *
 * @param {object} ipcMain - Electron ipcMain
 * @param {object} [deps] - 可注入依赖
 * @param {Function} [deps.listVolumes=defaultListVolumes]
 * @param {Function} [deps.getPathInfo=defaultGetPathInfo]
 * @param {Function} [deps.validatePath=validateStoragePathInput]
 * @param {Function} [deps.isWin=() => process.platform === 'win32']
 */
function registerIpcHandlers(ipcMain, deps = {}) {
  const listVolumes = deps.listVolumes || defaultListVolumes
  const getPathInfo = deps.getPathInfo || defaultGetPathInfo
  const validatePath = deps.validatePath || validateStoragePathInput
  const isWin = deps.isWin || (() => process.platform === 'win32')

  secureHandle(ipcMain, 'list-storage-volumes', safeCall(async () => {
    if (!isWin()) {
      return { success: false, error: { code: 'UNSUPPORTED', message: '卷枚举仅支持 Windows' } }
    }
    return listVolumes()
  }))

  secureHandle(ipcMain, 'get-storage-info-for-path', safeCall(async (_event, filePath) => {
    // platform 检查在第一行，优先于参数校验
    if (!isWin()) {
      return { success: false, error: { code: 'UNSUPPORTED', message: '卷解析仅支持 Windows' } }
    }
    // 参数校验
    const validation = validatePath(filePath)
    if (!validation.valid) {
      return { success: false, error: validation.error }
    }
    return getPathInfo(filePath)
  }))
}

module.exports = { registerIpcHandlers }
