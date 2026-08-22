/**
 * Phase 13/14: 统一分类注册表共享类型（渲染进程侧）
 *
 * 与主进程 electron/database/category-repository.js 的返回结构一一对应。
 * 禁止在组件中重复声明近似接口。
 * Phase 14 追加：counts / hydrate / apply 三通道类型与 2 个新错误码（合计 15 个）。
 */

/** 分类种类：系统分类（10 个稳定 pageId）或自定义分类（custom-*） */
export type CategoryKind = 'system' | 'custom'

/** 分类相关公开错误码全集（与主进程 PUBLIC_ERROR_CODES 一致） */
export type CategoryErrorCode =
  | 'INVALID_INPUT'
  | 'UNAUTHORIZED'
  | 'CATEGORY_NOT_FOUND'
  | 'CATEGORY_NAME_TAKEN'
  | 'SYSTEM_CATEGORY_UNDELETABLE'
  | 'SYSTEM_ONLY_OPERATION'
  | 'CUSTOM_ONLY_OPERATION'
  | 'INVALID_RESOURCE_TYPE'
  | 'RESOURCE_NOT_FOUND'
  | 'RESOURCE_TYPE_MISMATCH'
  | 'VERSION_CONFLICT'
  | 'RESOURCE_TYPE_NOT_ALLOWED'
  | 'CATEGORY_MEMBERS_TYPE_CONFLICT'
  | 'DATABASE_BUSY'
  | 'DATABASE_ERROR'

/** 分类记录（categories 表行的公开投影） */
export interface CategoryRecord {
  /** 稳定不可变 ID（系统: pageId；自定义: custom-<epoch>-<hex8>） */
  id: string
  kind: CategoryKind
  displayName: string
  icon: string
  color: string
  description: string
  /** 允许的资源类型（规范身份；空数组 = 不限类型） */
  allowedResourceTypes: string[]
  sortOrder: number
  isHidden: boolean
  /** 乐观并发版本号（update/delete/reorder/reset 需回传 expectedVersion） */
  version: number
  createdAt: string
  updatedAt: string
}

/** 统一 IPC 封套 */
export interface CategoryEnvelope<T> {
  ok: boolean
  data?: T
  code?: CategoryErrorCode
  message?: string
}

export interface CategoryMemberRef {
  resourceType: string
  resourceId: string
}

export interface CategoryMemberItem extends CategoryMemberRef {
  addedAt: string
}

/** category-members-list 输入（稳定 keyset 分页） */
export interface CategoryMembersListInput {
  categoryId: string
  types?: string[]
  /** 1–500，默认 200 */
  limit?: number
  /** 上一页返回的 nextCursor（不透明字符串）；省略 = 从头开始 */
  cursor?: string
}

/**
 * category-members-list 输出。
 * - total：types 过滤后的原始成员行数（即时值，孤儿过滤前）。
 * - items：孤儿过滤后的行；一页 items 可能少于 limit 而仍有 nextCursor。
 * - nextCursor：null 表示遍历完成；跨请求长期有效；并发增删下永不产生重复。
 */
export interface CategoryMembersListResult {
  items: CategoryMemberItem[]
  total: number
  nextCursor: string | null
  skippedOrphans: number
  limit: number
}

export interface CategoryCreateInput {
  displayName: string
  icon?: string
  color?: string
  description?: string
  allowedResourceTypes?: string[]
}

export interface CategoryUpdateInput {
  categoryId: string
  expectedVersion: number
  updates: {
    displayName?: string
    icon?: string
    color?: string
    description?: string
    isHidden?: boolean
    /** 仅自定义分类可改（系统分类 → CUSTOM_ONLY_OPERATION） */
    allowedResourceTypes?: string[]
  }
}

export interface CategoryReorderInput {
  /** 必须是现有分类 id 的全集排列 */
  orderedIds: string[]
  /** 每个 id 的当前 version（任一不符 → VERSION_CONFLICT 整体回滚） */
  expectedVersions: Record<string, number>
}

/** categories-changed 广播载荷（apply 成功广播一次且不带 categoryId） */
export interface CategoriesChangedPayload {
  changeType: 'create' | 'update' | 'reorder' | 'reset' | 'delete' | 'members'
  categoryId?: string
}

// ---------------------------------------------------------------------------
// Phase 14
// ---------------------------------------------------------------------------

/** category-resource-counts 输出：键 = 全部 categories.id。
 *  系统分类 = <pageId>_page 索引原始行数（可能含失效索引）；
 *  自定义分类 = category_members 原始行数（孤儿过滤前，与 total 同语义）。 */
export interface CategoryCountsResult {
  counts: Record<string, number>
}

/** 水合成员行（category-members-hydrate）：jsonData 为主进程已解析对象 */
export interface CategoryHydratedMemberItem extends CategoryMemberItem {
  jsonData: Record<string, unknown>
}

/** category-members-hydrate 输出：分页/游标/total/skippedOrphans 语义与
 *  CategoryMembersListResult 逐字一致（共享同一 keyset 扫描）；
 *  孤儿额外包含 jsonData 损坏与真实身份不符（audio/audioFolder 共表边界）。 */
export interface CategoryMembersHydrateResult {
  items: CategoryHydratedMemberItem[]
  total: number
  nextCursor: string | null
  skippedOrphans: number
  limit: number
}

/** category-members-apply 输入（跨分类原子操作，v3 §6.2）
 *  - members：1–500
 *  - addCategoryIds/removeCategoryIds：各自不得含重复、二者不得重叠、合计 1–32
 *  - 纯 remove（addCategoryIds 为空）不要求底层资源存在（可清理孤儿残留关系） */
export interface CategoryMembersApplyInput {
  members: CategoryMemberRef[]
  addCategoryIds: string[]
  removeCategoryIds: string[]
}

/** apply 按分类分组结果 */
export interface CategoryApplyByCategoryStats {
  op: 'add' | 'remove'
  added?: number
  duplicates?: number
  removed?: number
  missing?: number
}

/** category-members-apply 输出：任一失败时整体回滚（无部分成功，此结构仅在 ok=true 时存在） */
export interface CategoryMembersApplyResult {
  addedCount: number
  duplicateCount: number
  removedCount: number
  missingCount: number
  byCategory: Record<string, CategoryApplyByCategoryStats>
}
