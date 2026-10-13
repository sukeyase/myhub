/**
 * Phase 14: 分类路由工具（前端 ID 形状镜像 + 路由构造）
 *
 * 镜像常量与 electron/database/category-ids.js 保持一致（SYSTEM_CATEGORY_IDS /
 * CUSTOM_CATEGORY_ID_RE / ID_MAX_LEN）。仅用于路由分流与显示分区，
 * **不做安全依据**——安全闸永远在主进程 validateCategoryId。
 * 一致性由 category-route-utils.spec.ts 用同一组夹具字符串同时喂前后端校验器锁定。
 */

import type { RouteLocationRaw } from 'vue-router'

/** 10 个系统分类稳定 ID（= pageId，与主进程 SYSTEM_CATEGORY_IDS 逐字一致） */
export const SYSTEM_CATEGORY_IDS_FE: readonly string[] = Object.freeze([
  'games', 'software', 'images', 'single-image', 'videos',
  'anime-series', 'novels', 'websites', 'audio', 'other',
])

const SYSTEM_CATEGORY_ID_SET = new Set(SYSTEM_CATEGORY_IDS_FE)

/** 合法自定义分类 ID 形状（与主进程 CUSTOM_CATEGORY_ID_RE 逐字一致） */
export const CUSTOM_CATEGORY_ID_SHAPE_RE = /^custom-[0-9]{10,16}-[0-9a-f]{8}$/

/** 与主进程 ID_MAX_LEN 一致 */
const CATEGORY_ID_MAX_LEN = 64

/** 是否为系统分类稳定 ID */
export function isSystemCategoryId(id: unknown): boolean {
  return typeof id === 'string' && SYSTEM_CATEGORY_ID_SET.has(id)
}

/** 是否为合法 custom-* 形状（长度 ≤64） */
export function isCustomCategoryIdShape(id: unknown): boolean {
  if (typeof id !== 'string') return false
  if (id.length === 0 || id.length > CATEGORY_ID_MAX_LEN) return false
  return CUSTOM_CATEGORY_ID_SHAPE_RE.test(id)
}

/** 系统 ID 或合法 custom-* 形状（= 主进程 validateCategoryId 的接受集合镜像） */
export function isKnownCategoryIdShape(id: unknown): boolean {
  return isSystemCategoryId(id) || isCustomCategoryIdShape(id)
}

/**
 * 分类点击的路由目标：
 * - 系统分类 → 既有页面路由（name = pageId，稳定 ID，重命名不影响）
 * - 合法 custom-* → category-detail
 * - 其他 → 分类中心（防御回退）
 */
export function buildCategoryLocation(categoryId: string): RouteLocationRaw {
  if (isSystemCategoryId(categoryId)) {
    return { name: categoryId }
  }
  if (isCustomCategoryIdShape(categoryId)) {
    return { name: 'category-detail', params: { categoryId } }
  }
  return { name: 'category-center' }
}
