const { getTabManager } = require('../window/tab-manager')
const { secureHandle } = require('../utils/ipc-gate')

/**
 * 标签页 IPC 通道的未授权响应：沿用原 { success:false, error } 信封，
 * 不泄露路径 / 堆栈 / 数据库信息。
 */
function denyTab() {
  return { success: false, error: '未授权的调用来源' }
}

function hasExactFields(value, fields) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return false
  const keys = Object.keys(value)
  return keys.length === fields.length && keys.every(key => fields.includes(key))
}

/**
 * 注册标签页相关的 IPC 处理器（Round 5B-Fix 3：全部接入统一 IPC 授权入口）
 * @param {IpcMain} ipcMain - Electron IPC 主进程对象
 * @param {BrowserWindow} mainWindow - 主窗口实例
 * @param {boolean} isDev - 是否为开发环境
 */
function registerTabHandlers(ipcMain, mainWindow, isDev) {
  // 创建新标签页
  secureHandle(ipcMain, 'tab-create', async (event, { url, title } = {}) => {
    try {
      const tabManager = getTabManager(mainWindow, isDev)
      const result = await tabManager.createTab(url, title)
      return result.success ? { success: true, tabId: result.tabId } : { success: false, error: result.error }
    } catch (error) {
      console.error('创建标签页失败:', error)
      return { success: false, error: error.message }
    }
  }, { deny: denyTab })

  // 关闭标签页
  secureHandle(ipcMain, 'tab-close', async (event, { tabId }) => {
    try {
      const tabManager = getTabManager(mainWindow, isDev)
      const result = await tabManager.closeTab(tabId)
      return result.success ? { success: true } : { success: false, error: result.error }
    } catch (error) {
      console.error('关闭标签页失败:', error)
      return { success: false, error: error.message }
    }
  }, { deny: denyTab })

  // 切换活动标签页
  secureHandle(ipcMain, 'tab-activate', async (event, { tabId }) => {
    try {
      const tabManager = getTabManager(mainWindow, isDev)
      const result = await tabManager.setActiveTab(tabId)
      return result.success ? { success: true } : { success: false, error: result.error }
    } catch (error) {
      console.error('切换标签页失败:', error)
      return { success: false, error: error.message }
    }
  }, { deny: denyTab })

  // 获取所有标签页
  secureHandle(ipcMain, 'tab-get-all', async (event) => {
    try {
      const tabManager = getTabManager(mainWindow, isDev)
      const state = tabManager.getTabSnapshot()
      return { success: true, ...state }
    } catch (error) {
      console.error('获取标签页列表失败:', error)
      return { success: false, error: error.message }
    }
  }, { deny: denyTab, allowedRoles: ['main'] })

  // 导航标签页
  secureHandle(ipcMain, 'tab-navigate', async (event, { tabId, url }) => {
    try {
      const tabManager = getTabManager(mainWindow, isDev)
      const result = tabManager.navigateTab(tabId, url)
      return result.success ? { success: true } : { success: false, error: result.error }
    } catch (error) {
      console.error('导航标签页失败:', error)
      return { success: false, error: error.message }
    }
  }, { deny: denyTab })

  // Folder-route capabilities are only available to the registered main window's top frame.
  secureHandle(ipcMain, 'tab-open-folder', async (_event, input) => {
    if (!hasExactFields(input, ['folderId', 'pageId', 'mode']) || input.mode !== 'explicit-new-tab') return { success: false, error: 'INVALID_FOLDER_TAB_INPUT' }
    try { return await getTabManager(mainWindow, isDev).openFolderInTab(input) } catch (error) {
      console.error('打开文件夹标签失败:', error)
      return { success: false, error: 'FOLDER_TAB_OPEN_FAILED' }
    }
  }, { deny: denyTab, allowedRoles: ['main'] })

  secureHandle(ipcMain, 'tab-folder-capture', (_event, input) => {
    if (!hasExactFields(input, ['tabId', 'state'])) return { success: false, error: 'INVALID_FOLDER_TAB_STATE_INPUT' }
    return getTabManager(mainWindow, isDev).captureFolderTabState(input)
  }, { deny: denyTab, allowedRoles: ['main'] })

  secureHandle(ipcMain, 'tab-folder-navigate', async (_event, input) => {
    if (!hasExactFields(input, ['tabId', 'folderId', 'pageId'])) return { success: false, error: 'INVALID_FOLDER_NAVIGATION_INPUT' }
    try { return await getTabManager(mainWindow, isDev).navigateFolder(input) } catch (error) {
      console.error('文件夹标签导航失败:', error)
      return { success: false, error: 'FOLDER_NAVIGATION_FAILED' }
    }
  }, { deny: denyTab, allowedRoles: ['main'] })

  secureHandle(ipcMain, 'tab-folder-route-ready', (_event, input) => {
    if (!hasExactFields(input, ['tabId', 'opId', 'phase', 'routeKey']) || !Number.isInteger(input.opId) || typeof input.routeKey !== 'string') return { success: false, error: 'INVALID_FOLDER_ROUTE_READY_INPUT' }
    return getTabManager(mainWindow, isDev).completeFolderRoute(input)
  }, { deny: denyTab, allowedRoles: ['main'] })

  secureHandle(ipcMain, 'tab-folder-route-failed', async (_event, input) => {
    if (!hasExactFields(input, ['tabId', 'opId', 'phase', 'code']) || !Number.isInteger(input.opId)) return { success: false, error: 'INVALID_FOLDER_ROUTE_FAILURE_INPUT' }
    try { return await getTabManager(mainWindow, isDev).failFolderRoute(input) } catch (error) {
      console.error('文件夹标签恢复失败:', error)
      return { success: false, error: 'FOLDER_ROUTE_ROLLBACK_FAILED' }
    }
  }, { deny: denyTab, allowedRoles: ['main'] })
}

module.exports = {
  registerTabHandlers
}
