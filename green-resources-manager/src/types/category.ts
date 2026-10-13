/**
 * Phase 13/14: 统一分类注册表共享类型（渲染进程侧）
 *
 * 与主进程 electron/database/category-repository.js 的返回结构一一对应。
 * 禁止在组件中重复声明近似接口。
 * Phase 14 追加：counts / hydrate / apply 三通道类型与 2 个新错误码（合计 15 个）。
 * Round 23C 批 1：父子层级数据契约——CategoryRecord.parentId、CreateInput/UpdateInput
 * 可选 parentId、categoryGet 返回 ancestors、categoryDelete 返回 promotedChildren，
 * 以及 3 个层级错误码（合计 18 个）。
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
  | 'CATEGORY_INVALID_PARENT'
  | 'CATEGORY_PARENT_CYCLE'
  | 'CATEGORY_PARENT_DEPTH_EXCEEDED'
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
  /**
   * 父分类 id；null = 根分类（仅 custom 分类可拥有父级，system 恒为 null）。
   * 迁移 008 之后主进程 rowToRecord 恒输出本字段，类型必填（ACCEPT-108 P1-1）。
   */
  parentId: string | null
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
  /**
   * 可选父分类 id。省略或 null = 创建为根；
   * 必须指向已存在的 custom 分类（system 或不存在 → CATEGORY_INVALID_PARENT），
   * 且不得使任何节点超过最大层级 3（根=第 1 层）。
   */
  parentId?: string | null
}

/** category-get 输出：ancestors 按「根 → 直接父」排列，根分类为空数组 */
export interface CategoryGetResult {
  category: CategoryRecord
  ancestors: CategoryRecord[]
}

/** category-delete 输出（v4 §7-C 子分类提升策略） */
export interface CategoryDeleteResult {
  removedMembers: number
  removedPending: number
  /** 被提升的直接子分类数量（每个恰递增一次 version，孙级及更深后代不递增） */
  promotedChildren: number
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
    /**
     * 可选父分类 id（移动父级唯一通道）。字段省略 = 不改变现有 parentId；
     * 显式 null = 移动到根。目标必须为存在的 custom 分类；移动门禁校验整棵子树：
     * newParentDepth + subtreeHeight ≤ 3，违反 → CATEGORY_PARENT_DEPTH_EXCEEDED。
     */
    parentId?: string | null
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
  /** tags 表示全局资源 Tag 变化；该载荷不得包含 categoryId。 */
  changeType: 'create' | 'update' | 'reorder' | 'reset' | 'delete' | 'members' | 'tags'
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

/** category-tag-facets 输出：规范 Tag 按唯一索引实体计数。 */
export interface CategoryTagFacet {
  tagCanonical: string
  tagDisplay: string
  count: number
}

export interface CategoryTagFacetsResult {
  categoryId: string
  facets: CategoryTagFacet[]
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
