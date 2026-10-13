/**
 * @module AutoUpdater
 * @description 管理应用程序的自动更新功能，包括更新检查、更新通知和更新安装。
 *
 * 主要功能:
 * 1. 初始化自动更新服务，配置更新服务器（GitHub）。
 * 2. 应用启动时检查更新（启动后5秒检查一次）。
 * 3. 监听更新事件（检查中、有新版本、无新版本、错误）并通知渲染进程。
 * 4. 显示更新通知（通过系统托盘显示）。
 * 5. 提供手动检查更新和安装更新的功能。
 * 6. 注册与自动更新相关的 IPC 处理器。
 *
 * 导出的函数:
 * - `initAutoUpdater(autoUpdater, getMainWindow, displayBalloon, dialog, isDev)`: 初始化自动更新服务。
 * - `registerIpcHandlers(ipcMain, autoUpdater, isDev)`: 注册 IPC 处理器。
 *
 * 内部函数:
 * - `showUpdateNotification(info, displayBalloon)`: 显示更新通知。
 * - `showUpdateReadyDialog(info, getMainWindow, dialog, autoUpdater)`: 显示更新就绪对话框。
 *
 * IPC 处理器:
 * - `check-for-updates`: 手动触发更新检查。
 * - `quit-and-install`: 立即重启并安装更新。
 *
 * 更新配置:
 * - 更新服务器：GitHub (klsdf/GreenResourcesManager)
 * - 自动下载：禁用（用户需手动下载）
 * - 自动安装：禁用（用户需手动安装）
 * - 检查时机：仅应用启动后5秒检查一次（不进行定时检查，用户可手动检查）
 */

// Round 21A：secureHandle 必须位于模块顶层作用域；此前误放在 initAutoUpdater 函数内，
// 导致 registerIpcHandlers 调用 secureHandle 时 ReferenceError，应用启动即崩溃。
const { secureHandle } = require('../utils/ipc-gate')

/**
 * 显示更新通知。
 * @param {Object} info - 更新信息对象。
 * @param {Function} displayBalloon - 显示系统托盘通知的函数。
 */
function showUpdateNotification(info, displayBalloon) {
  displayBalloon({
    title: '发现新版本',
    content: `版本 ${info.version} 已发布，点击查看详情`
  })
}

/**
 * 显示更新就绪对话框。
 * @param {Object} info - 更新信息对象。
 * @param {Function} getMainWindow - 获取主窗口的函数。
 * @param {Object} dialog - Electron dialog 对象。
 * @param {Object} autoUpdater - electron-updater 的 autoUpdater 对象。
 */
function showUpdateReadyDialog(info, getMainWindow, dialog, autoUpdater) {
  const options = {
    type: 'info',
    title: '更新就绪',
    message: `新版本 ${info.version} 已下载完成`,
    detail: '应用将在重启后更新到最新版本。是否现在重启？',
    buttons: ['现在重启', '稍后重启'],
    defaultId: 0,
    cancelId: 1
  }

  const mainWindow = getMainWindow()
  dialog.showMessageBox(mainWindow, options).then((result) => {
    if (result.response === 0) {
      // 用户选择现在重启
      autoUpdater.quitAndInstall()
    }
  })
}

/**
 * 初始化自动更新服务。
 * @param {Object} autoUpdater - electron-updater 的 autoUpdater 对象。
 * @param {Function} getMainWindow - 获取主窗口的函数。
 * @param {Function} displayBalloon - 显示系统托盘通知的函数。
 * @param {Object} dialog - Electron dialog 对象。
 * @param {boolean} isDev - 是否为开发环境。
 */
function initAutoUpdater(autoUpdater, getMainWindow, displayBalloon, dialog, isDev) {
  // 开发环境下给出提示
  if (isDev) {
    console.warn('[AutoUpdater] 开发环境：自动更新功能不适用')
  }

  // 配置自动更新选项 - 只检查更新，不自动下载
  autoUpdater.autoDownload = false // 禁用自动下载
  autoUpdater.autoInstallOnAppQuit = false // 禁用自动安装

  // ============================================================
  // 私人构建：不连接公开 GitHub release，防止上游覆盖本地修改
  // ============================================================
  const appVersion = require('../../package.json').version
  console.log('[AutoUpdater] 私人构建：跳过公开 GitHub 更新服务器配置')
  console.log('[AutoUpdater] 私人构建：启动时不自动检查更新')
  console.log(`[AutoUpdater] 版本: ${appVersion}-private — 更新功能已禁用，请手动管理版本`)

  // 注意：私人构建不设置 GitHub feed URL，不自动检查更新
  // 如需恢复上游更新，请参阅 PRIVATE_ROADMAP.md

  // 监听更新检查事件
  autoUpdater.on('checking-for-update', () => {
    console.log('[AutoUpdater] 事件: checking-for-update')
    const mainWindow = getMainWindow()
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update-checking')
    }
  })

  // 跟踪是否已经检测到可用更新
  let hasUpdateAvailable = false
  let availableUpdateVersion = null

  // 监听发现新版本事件
  autoUpdater.on('update-available', (info) => {
    console.log('[AutoUpdater] 事件: update-available, 版本:', info.version)
    hasUpdateAvailable = true
    availableUpdateVersion = info.version
    const mainWindow = getMainWindow()
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update-available', info)
    }

    // 显示更新通知
    showUpdateNotification(info, displayBalloon)
  })

  // 监听没有新版本事件
  autoUpdater.on('update-not-available', (info) => {
    console.log('[AutoUpdater] 事件: update-not-available, 版本:', info.version)
    hasUpdateAvailable = false
    availableUpdateVersion = null
    const mainWindow = getMainWindow()
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update-not-available', info)
    }
  })

  // 监听更新错误事件
  autoUpdater.on('error', (err) => {
    console.error('[AutoUpdater] 事件: error, 错误信息:', err.message, '错误代码:', err.code)
    const mainWindow = getMainWindow()
    if (mainWindow && !mainWindow.isDestroyed()) {
      const errorMessage = err.message || ''
      const is404Error = errorMessage.includes('404') || errorMessage.includes('Cannot download')
      
      // 如果是 404 错误且之前已经检测到可用更新，则将其标记为需要手动下载
      // 而不是显示为错误（因为我们已经知道有新版本了）
      if (is404Error && hasUpdateAvailable && availableUpdateVersion) {
        console.log(`[AutoUpdater] 检测到新版本 ${availableUpdateVersion}，但更新文件不存在（404），需要手动下载`)
        // 发送特殊的错误信息，标记为需要手动下载
        const errorInfo = {
          message: `新版本 ${availableUpdateVersion} 已发布，但自动更新文件不可用。请前往 GitHub 手动下载。`,
          code: 'MANUAL_DOWNLOAD_REQUIRED',
          version: availableUpdateVersion,
          is404Error: true,
          originalError: err.message
        }
        mainWindow.webContents.send('update-error', errorInfo)
      } else {
        // 其他错误正常处理
        const errorInfo = {
          message: err.message,
          code: err.code || 'UNKNOWN',
          stack: err.stack
        }
        mainWindow.webContents.send('update-error', errorInfo)
      }
    }
  })
}

/**
 * 注册与自动更新相关的 IPC 处理器。
 * @param {Object} ipcMain - Electron 的 ipcMain 对象。
 * @param {Object} autoUpdater - electron-updater 的 autoUpdater 对象。
 * @param {boolean} isDev - 是否为开发环境。
 * @param {Function} getMainWindow - 获取主窗口的函数。
 */
function registerIpcHandlers(ipcMain, autoUpdater, isDev, getMainWindow) {
  // 手动检查更新（私人构建已禁用）
  secureHandle(ipcMain, 'check-for-updates', async () => {
    console.log('[AutoUpdater] 收到手动检查更新请求 — 私人构建已禁用自动更新')
    return { success: false, error: '私人构建不支持自动更新。请手动管理版本。' }
  })

  // 立即重启并安装更新（私人构建已禁用）
  secureHandle(ipcMain, 'quit-and-install', async () => {
    console.log('[AutoUpdater] 收到安装更新请求 — 私人构建已禁用自动更新')
    return { success: false, error: '私人构建不支持自动更新。' }
  })
}

module.exports = {
  initAutoUpdater,
  registerIpcHandlers
}

