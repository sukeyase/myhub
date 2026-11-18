'use strict'

/** 分类与 Tag 变更广播使用的唯一 IPC 通道。 */
const CATEGORIES_CHANGED_CHANNEL = 'categories-changed'

/**
 * 创建广播函数。默认窗口枚举延迟到实际广播时再访问 Electron。
 * @param {() => Electron.BrowserWindow[]} [getAllWindows]
 */
function createCategoriesChangedBroadcaster(getAllWindows) {
  const enumerateWindows = getAllWindows || (() => {
    try {
      const { BrowserWindow } = require('electron')
      return BrowserWindow.getAllWindows()
    } catch (_) {
      return []
    }
  })

  return function broadcast(changeType, categoryId) {
    const payload = categoryId ? { changeType, categoryId } : { changeType }
    try {
      for (const window of enumerateWindows()) {
        try {
          if (!window.isDestroyed()) {
            window.webContents.send(CATEGORIES_CHANGED_CHANNEL, payload)
          }
        } catch (_) { /* 单窗口投递失败不影响其余窗口 */ }
      }
    } catch (_) { /* 窗口枚举失败不影响主结果 */ }
  }
}

module.exports = { CATEGORIES_CHANGED_CHANNEL, createCategoriesChangedBroadcaster }
