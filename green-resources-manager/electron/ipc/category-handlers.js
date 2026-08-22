/**
 * Phase 13: 统一分类注册表 IPC handlers
 *
 * 通道（Phase 14 后共 14 个，全部先 sender 主帧校验，携带 categoryId 的再过
 * validateCategoryId；加 preload 侧 onCategoriesChanged 订阅共 15 个 preload API）：
 * - category-list / category-get / category-create / category-update
 * - category-reorder / category-reset-system / category-delete
 * - category-members-add / category-members-remove / category-members-list
 * - category-categories-for-resource
 * - Phase 14: category-resource-counts（读） / category-members-hydrate（读）
 *   / category-members-apply（写，跨分类原子；成功恰好广播一次 categories-changed）
 *
 * 'test-game'、'games_page'、含引号/超长等任何非白名单 categoryId：
 * 直接返回 INVALID_INPUT（不触库，不是 CATEGORY_NOT_FOUND）。
 *
 * 封套统一 { ok, code?, message?, data? }；写操作成功后向所有存活窗口广播
 * 'categories-changed'（payload { changeType, categoryId? }）。
 * 未知异常一律脱敏（repository 层已折叠为 DATABASE_ERROR）。
 */

'use strict'

const repo = require('../database/category-repository')
const { validateCategoryId } = require('../database/category-ids')
const { validateSenderFrame } = require('../utils/validate-sender-frame')
const { secureHandle } = require('../utils/ipc-gate')

/** 广播事件名（渲染进程经 preload onCategoriesChanged 订阅） */
const CATEGORIES_CHANGED_CHANNEL = 'categories-changed'

const UNAUTHORIZED = Object.freeze({ ok: false, code: 'UNAUTHORIZED', message: '未授权的调用来源' })
const INVALID = Object.freeze({ ok: false, code: 'INVALID_INPUT', message: '缺少必填参数或参数不合法' })

/**
 * 注册分类相关 IPC
 * @param {Electron.IpcMain} ipcMain
 * @param {object} [deps] 测试注入：{ getAllWindows?: () => BrowserWindow[], validateSender?: (event) => boolean }
 */
function registerCategoryIpcHandlers(ipcMain, deps = {}) {
  const validate = deps.validateSender || validateSenderFrame
  const getAllWindows = deps.getAllWindows || (() => {
    try {
      const { BrowserWindow } = require('electron')
      return BrowserWindow.getAllWindows()
    } catch (_) {
      return []
    }
  })

  /** 写成功后广播（跳过已销毁窗口；广播失败不影响主结果） */
  function broadcast(changeType, categoryId) {
    const payload = categoryId ? { changeType, categoryId } : { changeType }
    try {
      for (const w of getAllWindows()) {
        try {
          if (!w.isDestroyed()) {
            w.webContents.send(CATEGORIES_CHANGED_CHANNEL, payload)
          }
        } catch (_) { /* 单窗口投递失败不影响其余窗口 */ }
      }
    } catch (_) { /* ignore */ }
  }

  /** 输入必须是普通对象 */
  function isPlainObject(input) {
    return input !== null && typeof input === 'object' && !Array.isArray(input)
  }

  secureHandle(ipcMain, 'category-list', (event) => {
    if (!validate(event)) return UNAUTHORIZED
    return repo.listCategories()
  })

  secureHandle(ipcMain, 'category-get', (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    if (!isPlainObject(input) || !validateCategoryId(input.categoryId)) return INVALID
    return repo.getCategory(input.categoryId)
  })

  secureHandle(ipcMain, 'category-create', (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    if (!isPlainObject(input)) return INVALID
    const result = repo.createCategory(input)
    if (result.ok) broadcast('create', result.data.category.id)
    return result
  })

  secureHandle(ipcMain, 'category-update', (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    if (!isPlainObject(input) || !validateCategoryId(input.categoryId)) return INVALID
    const result = repo.updateCategory(input)
    if (result.ok) broadcast('update', input.categoryId)
    return result
  })

  secureHandle(ipcMain, 'category-reorder', (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    if (!isPlainObject(input) || !Array.isArray(input.orderedIds)) return INVALID
    for (const id of input.orderedIds) {
      if (!validateCategoryId(id)) return INVALID
    }
    const result = repo.reorderCategories(input)
    if (result.ok) broadcast('reorder')
    return result
  })

  secureHandle(ipcMain, 'category-reset-system', (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    if (!isPlainObject(input) || !validateCategoryId(input.categoryId)) return INVALID
    const result = repo.resetSystemCategory(input)
    if (result.ok) broadcast('reset', input.categoryId)
    return result
  })

  secureHandle(ipcMain, 'category-delete', (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    if (!isPlainObject(input) || !validateCategoryId(input.categoryId)) return INVALID
    const result = repo.deleteCategory(input)
    if (result.ok) broadcast('delete', input.categoryId)
    return result
  })

  secureHandle(ipcMain, 'category-members-add', (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    if (!isPlainObject(input) || !validateCategoryId(input.categoryId)) return INVALID
    const result = repo.addMembers(input)
    if (result.ok) broadcast('members', input.categoryId)
    return result
  })

  secureHandle(ipcMain, 'category-members-remove', (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    if (!isPlainObject(input) || !validateCategoryId(input.categoryId)) return INVALID
    const result = repo.removeMembers(input)
    if (result.ok) broadcast('members', input.categoryId)
    return result
  })

  secureHandle(ipcMain, 'category-members-list', (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    if (!isPlainObject(input) || !validateCategoryId(input.categoryId)) return INVALID
    return repo.listMembers(input)
  })

  secureHandle(ipcMain, 'category-categories-for-resource', (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    if (!isPlainObject(input)) return INVALID
    return repo.listCategoriesForResource(input)
  })

  // ---- Phase 14 ----

  // 全部分类计数（只读，不广播）
  secureHandle(ipcMain, 'category-resource-counts', (event) => {
    if (!validate(event)) return UNAUTHORIZED
    return repo.getResourceCounts()
  })

  // 成员列表水合版（只读，不广播；与 category-members-list 同分页契约）
  secureHandle(ipcMain, 'category-members-hydrate', (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    if (!isPlainObject(input) || !validateCategoryId(input.categoryId)) return INVALID
    return repo.listMembersHydrated(input)
  })

  // 跨分类原子成员操作（写；成功后恰好广播一次，payload 无 categoryId）
  secureHandle(ipcMain, 'category-members-apply', (event, input) => {
    if (!validate(event)) return UNAUTHORIZED
    if (!isPlainObject(input)) return INVALID
    if (!Array.isArray(input.addCategoryIds) || !Array.isArray(input.removeCategoryIds)) return INVALID
    for (const id of input.addCategoryIds) {
      if (!validateCategoryId(id)) return INVALID
    }
    for (const id of input.removeCategoryIds) {
      if (!validateCategoryId(id)) return INVALID
    }
    const result = repo.applyMembers(input)
    if (result.ok) broadcast('members')
    return result
  })
}

module.exports = { registerCategoryIpcHandlers, CATEGORIES_CHANGED_CHANNEL }
