/**
 * Phase 14: 侧边栏分类注册表 overlay（只读投影，v3 §1.2）
 *
 * - 系统分类：displayName/icon/isHidden/sortOrder 以注册表为准装饰 pageConfig 页面；
 *   路由跳转仍用稳定 pageId，pageConfig/动态路由完全不动
 * - isHidden 系统分类从子菜单过滤（路由仍注册，URL/深链仍可达）
 * - 自定义分类（Codex 裁决 D1）：可见项进入侧边栏，跳 category-detail
 * - categoryList 失败 → 回退 pageConfig 原样（decorate 原样返回、自定义项不渲染）
 *
 * 纯函数（decorateResourcePages / visibleCustomCategories）供 App.vue（Options API）
 * 与测试直接使用；不持有全局状态。
 */

import type { CategoriesChangedPayload, CategoryRecord } from '../types/category'

export interface SidebarPageLike {
  id: string
  name: string
  icon: string
  [key: string]: unknown
}

export interface CustomCategoryNavItem {
  categoryId: string
  name: string
  icon: string
  sortOrder: number
}

/**
 * 用注册表系统分类装饰 pageConfig 页面列表：
 * - 命中注册表（id 匹配系统分类）：displayName/icon 覆盖显示、isHidden=true 过滤、按 sortOrder 排序
 * - 未命中（自定义页/registry 缺行）：原样保留（排 registry 项之后，维持原相对顺序）
 * - categories 为 null/空（加载失败回退）：原样返回输入
 */
export function decorateResourcePages<T extends SidebarPageLike>(
  pages: T[],
  categories: CategoryRecord[] | null,
): T[] {
  if (!Array.isArray(pages)) return []
  if (!categories || categories.length === 0) return pages
  const systemById = new Map<string, CategoryRecord>()
  for (const c of categories) {
    if (c.kind === 'system') systemById.set(c.id, c)
  }
  if (systemById.size === 0) return pages

  const decorated: Array<{ page: T; sortOrder: number; fromRegistry: boolean; originalIndex: number }> = []
  pages.forEach((page, originalIndex) => {
    const record = systemById.get(page.id)
    if (!record) {
      decorated.push({ page, sortOrder: Number.MAX_SAFE_INTEGER, fromRegistry: false, originalIndex })
      return
    }
    if (record.isHidden) return // 从导航移除（路由不受影响）
    decorated.push({
      page: {
        ...page,
        name: record.displayName,
        icon: record.icon || page.icon,
      },
      sortOrder: record.sortOrder,
      fromRegistry: true,
      originalIndex,
    })
  })
  decorated.sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder
    return a.originalIndex - b.originalIndex
  })
  return decorated.map((d) => d.page)
}

/**
 * 可见自定义分类 → 侧边栏导航项（按 sortOrder）。
 *
 * Round 23C 批 6｜root-only 投影收紧（v4 §7 行 9 / §13）：
 * 仅显示 kind==='custom' 且 parentId===null 的合法可见根分类；
 * 子分类不再重复出现在侧栏（仍可经父级行、分类详情与深链到达）。
 * 隐藏语义不级联：isHidden 只作用于自身。system 分类投影行为不变
 * （decorateResourcePages 不受影响）。
 */
export function visibleCustomCategories(
  categories: CategoryRecord[] | null,
): CustomCategoryNavItem[] {
  if (!categories) return []
  // 根判定用 (parentId ?? null) === null：迁移后权威数据恒输出 parentId；
  // 缺失字段的旧夹具/兼容输入按根处理（undefined 不是合法子级指针，绝不静默消失）。
  return categories
    .filter((c) => c.kind === 'custom' && !c.isHidden && (c.parentId ?? null) === null)
    .sort((a, b) => (a.sortOrder !== b.sortOrder ? a.sortOrder - b.sortOrder : (a.id < b.id ? -1 : 1)))
    .map((c) => ({
      categoryId: c.id,
      name: c.displayName,
      icon: c.icon || 'folder',
      sortOrder: c.sortOrder,
    }))
}

/**
 * 加载注册表（供 App.vue 使用）：失败返回 null（调用方回退 pageConfig）。
 */
export async function loadRegistryCategories(): Promise<CategoryRecord[] | null> {
  try {
    const a = (window as any).electronAPI
    if (!a || typeof a.categoryList !== 'function') return null
    const result = await a.categoryList()
    if (!result || result.ok !== true || !result.data) return null
    return result.data.categories
  } catch (_) {
    return null
  }
}

/**
 * 订阅 categories-changed（供 App.vue 使用）；返回退订函数（不可用时为 no-op）。
 */
export function subscribeCategoriesChanged(handler: (payload: CategoriesChangedPayload) => void): () => void {
  try {
    const a = (window as any).electronAPI
    if (!a || typeof a.onCategoriesChanged !== 'function') return () => undefined
    return a.onCategoriesChanged(handler)
  } catch (_) {
    return () => undefined
  }
}
