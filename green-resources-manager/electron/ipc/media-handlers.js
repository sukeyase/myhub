/**
 * @module MediaHandlers
 * @description 管理应用程序的媒体文件相关特殊操作的 IPC 处理器。
 *
 * 主要功能:
 * 1. 打开文件夹（使用系统文件管理器）。
 * 2. 读取伪装图片和文本。
 * 3. 注册与媒体相关的 IPC 处理器。
 *
 * 导出的函数:
 * - `registerIpcHandlers(ipcMain, shell, pathUtils)`: 注册 IPC 处理器。
 *
 * IPC 处理器:
 * - `open-folder`: 打开文件夹。
 * - `read-disguise-images`: 读取伪装图片和文本。
 */

const fs = require('fs')
const { secureHandle } = require('../utils/ipc-gate')
const path = require('path')
const { spawn } = require('child_process')
const { shell } = require('electron')

/**
 * 注册与媒体相关的 IPC 处理器。
 * @param {Object} ipcMain - Electron 的 ipcMain 对象。
 * @param {Object} shell - Electron 的 shell 对象（可选，如果未提供则使用 require）。
 * @param {Object} pathUtils - path-utils 模块（可选）。
 */
function registerIpcHandlers(ipcMain, shell, pathUtils) {
  // 打开文件夹
  secureHandle(ipcMain, 'open-folder', async (event, folderPath) => {
    try {
      folderPath = require('../utils/data-root').resolveAppDataPath(folderPath)
      // 处理空路径或无效路径
      if (!folderPath || folderPath.trim() === '' || folderPath === '.') {
        return { success: false, error: '无效的文件夹路径' }
      }

      // 规范化路径
      let normalizedPath = folderPath.replace(/\\/g, '/')

      // 判断是否为绝对路径
      const isAbsolute = /^[A-Za-z]:/.test(normalizedPath) || path.isAbsolute(normalizedPath)

      // 转换为绝对路径并规范化
      let absolutePath
      if (!isAbsolute) {
        absolutePath = path.resolve(process.cwd(), normalizedPath)
      } else {
        absolutePath = path.normalize(normalizedPath)
      }

      // 在 Windows 上，确保路径格式正确
      if (process.platform === 'win32') {
        absolutePath = absolutePath.replace(/\//g, '\\')
      }


      // 确保文件夹存在
      if (!fs.existsSync(absolutePath)) {
        console.error('文件夹不存在:', absolutePath)
        return { success: false, error: `文件夹不存在: ${absolutePath}` }
      }

      // 检查是否为文件夹
      const stats = fs.statSync(absolutePath)
      if (!stats.isDirectory()) {
        return { success: false, error: '指定路径不是文件夹' }
      }


      // 在 Windows 上，使用 explorer 命令确保正确定位文件夹
      if (process.platform === 'win32') {
        spawn('explorer', [absolutePath], { detached: true, stdio: 'ignore' })
        console.log('使用 explorer 打开文件夹:', absolutePath)
      } else {
        // 在其他平台上使用 shell.openPath
        await shell.openPath(absolutePath)
      }

      return { success: true }
    } catch (error) {
      console.error('打开文件夹失败:', error)
      return { success: false, error: error.message }
    }
  })

  // 重命名文件夹
  secureHandle(ipcMain, 'rename-folder', async (event, oldPath, newPath) => {
    try {
      if (!oldPath || !newPath || oldPath.trim() === '' || newPath.trim() === '') {
        return { success: false, error: '无效的文件夹路径' }
      }

      // 规范化路径
      const normalizedOldPath = path.normalize(oldPath)
      const normalizedNewPath = path.normalize(newPath)

      // 检查旧文件夹是否存在
      if (!fs.existsSync(normalizedOldPath)) {
        return { success: false, error: `源文件夹不存在: ${normalizedOldPath}` }
      }

      // 检查是否为文件夹
      const stats = fs.statSync(normalizedOldPath)
      if (!stats.isDirectory()) {
        return { success: false, error: '源路径不是文件夹' }
      }

      // 检查新路径是否已存在
      if (fs.existsSync(normalizedNewPath)) {
        return { success: false, error: `目标文件夹已存在: ${normalizedNewPath}` }
      }

      // 确保目标目录的父目录存在
      const parentDir = path.dirname(normalizedNewPath)
      if (!fs.existsSync(parentDir)) {
        fs.mkdirSync(parentDir, { recursive: true })
      }

      // 重命名文件夹
      fs.renameSync(normalizedOldPath, normalizedNewPath)
      console.log(`✅ 文件夹重命名成功: "${normalizedOldPath}" -> "${normalizedNewPath}"`)

      return { success: true }
    } catch (error) {
      console.error('重命名文件夹失败:', error)
      return { success: false, error: error.message }
    }
  })

  // 专门用于读取伪装图片的 API
  secureHandle(ipcMain, 'read-disguise-images', async () => {
    try {
      return require('../utils/disguise-files').readDisguiseFiles()
    } catch (error) {
      console.error('❌ 读取伪装图片失败:', error)
      return { success: false, error: error.message, images: [], texts: [] }
    }
  })
}

module.exports = {
  registerIpcHandlers
}

