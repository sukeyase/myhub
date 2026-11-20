/**
 * Phase 12: 收藏 IPC handlers
 *
 * 通道：
 * - favorites-list-resources: 跨表收藏查询（只读）
 * - favorite-set:             修改既有资源 isFavorite 的唯一权威入口（写）
 *
 * 封套统一 { ok, code?, message?, data? }；错误码见 favorites-repository。
 * 两通道均做 sender 主帧校验；favorite-set 成功后向所有存活窗口广播
 * 'resource-favorite-changed'（payload 携带库内真实规范身份 + resourceId + isFavorite）。
 */

const repo = require('../database/favorites-repository')
const { validateSenderFrame } = require('../utils/validate-sender-frame')
const { secureHandle } = require('../utils/ipc-gate')

/** 广播事件名（渲染进程经 preload onResourceFavoriteChanged 订阅） */
const FAVORITE_CHANGED_CHANNEL = 'resource-favorite-changed'

function getFavoriteWindows() {
  try {
    const { BrowserWindow } = require('electron')
    return BrowserWindow.getAllWindows()
  } catch (_) {
    return []
  }
}

function broadcastFavoriteChanged(payload, getAllWindows = getFavoriteWindows) {
  try {
    for (const window of getAllWindows()) {
      try {
        if (!window.isDestroyed()) {
          window.webContents.send(FAVORITE_CHANGED_CHANNEL, payload)
        }
      } catch (_) { /* Continue notifying the remaining windows. */ }
    }
  } catch (_) { /* A committed favorite remains successful. */ }
}

/**
 * 注册收藏相关 IPC
 * @param {Electron.IpcMain} ipcMain
 * @param {object} [deps] 测试注入：{ getAllWindows?: () => BrowserWindow[], validateSender?: (event) => boolean }
 */
function registerFavoritesIpcHandlers(ipcMain, deps = {}) {
  const validate = deps.validateSender || validateSenderFrame

  secureHandle(ipcMain, 'favorites-list-resources', (event, input) => {
    if (!validate(event)) {
      return { ok: false, code: 'UNAUTHORIZED', message: '未授权的调用来源' }
    }
    // input 允许省略 types；pageIds 必填 —— 具体校验在 repository 内集中完成
    return repo.listFavorites(input)
  })

  secureHandle(ipcMain, 'favorite-set', (event, input) => {
    if (!validate(event)) {
      return { ok: false, code: 'UNAUTHORIZED', message: '未授权的调用来源' }
    }
    const result = repo.setFavorite(input)
    if (result && result.ok && result.data) {
      broadcastFavoriteChanged(result.data, deps.getAllWindows)
    }
    return result
  })
}

module.exports = { registerFavoritesIpcHandlers, broadcastFavoriteChanged, FAVORITE_CHANGED_CHANNEL }
