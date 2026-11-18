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

/**
 * 注册收藏相关 IPC
 * @param {Electron.IpcMain} ipcMain
 * @param {object} [deps] 测试注入：{ getAllWindows?: () => BrowserWindow[], validateSender?: (event) => boolean }
 */
function registerFavoritesIpcHandlers(ipcMain, deps = {}) {
  const validate = deps.validateSender || validateSenderFrame
  const getAllWindows = deps.getAllWindows || (() => {
    try {
      const { BrowserWindow } = require('electron')
      return BrowserWindow.getAllWindows()
    } catch (_) {
      return []
    }
  })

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
      // 广播完整身份（库内真实规范身份 + id + 新状态）；跳过已销毁窗口
      const payload = {
        resourceType: result.data.resourceType,
        resourceId: result.data.resourceId,
        isFavorite: result.data.isFavorite,
      }
      try {
        for (const w of getAllWindows()) {
          try {
            if (!w.isDestroyed()) {
              w.webContents.send(FAVORITE_CHANGED_CHANNEL, payload)
            }
          } catch (_) { /* 单窗口投递失败不影响其余窗口与主结果 */ }
        }
      } catch (_) { /* 广播失败不影响写入结果 */ }
    }
    return result
  })
}

module.exports = { registerFavoritesIpcHandlers, FAVORITE_CHANGED_CHANNEL }
