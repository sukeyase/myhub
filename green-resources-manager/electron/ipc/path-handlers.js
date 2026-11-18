const { access, constants } = require('node:fs/promises')
const { secureHandle } = require('../utils/ipc-gate')
const { resolveAppDataPath } = require('../utils/data-root')

function registerIpcHandlers(ipcMain, pathUtils) {
  secureHandle(ipcMain, 'get-file-url', async (_event, filePath) => {
    if (typeof filePath !== 'string' || !filePath.trim()) {
      return { success: false, error: '文件路径为空' }
    }

    try {
      const resolvedPath = resolveAppDataPath(filePath)
      await access(resolvedPath, constants.R_OK)
      const url = pathUtils.getFileUrl(resolvedPath)
      if (typeof url !== 'string' || !url) return { success: false, error: '无法生成文件 URL' }
      return { success: true, url }
    } catch (error) {
      switch (error?.code) {
        case 'ENOENT':
        case 'ENOTDIR':
          return { success: false, error: '文件不存在' }
        case 'EACCES':
        case 'EPERM':
          return { success: false, error: '无权读取文件' }
        default:
          return { success: false, error: '无法访问文件' }
      }
    }
  })

  secureHandle(ipcMain, 'read-file-as-data-url', async (_event, filePath) => {
    if (typeof filePath !== 'string' || !filePath.trim()) return null

    try {
      const dataUrl = await pathUtils.readFileAsDataUrl(resolveAppDataPath(filePath))
      return typeof dataUrl === 'string' && dataUrl ? dataUrl : null
    } catch {
      return null
    }
  })

  secureHandle(ipcMain, 'get-app-root-path', () => {
    try {
      return { success: true, path: pathUtils.getAppRootPath() }
    } catch {
      return { success: false, error: '无法获取应用根目录' }
    }
  })
}

module.exports = { registerIpcHandlers }
