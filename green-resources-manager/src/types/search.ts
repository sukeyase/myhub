/**
 * 全局搜索共享类型 — Phase 17 Round 3（IPC/preload/UI 契约）
 *
 * 字段与主进程 electron/services/global-search-service.js 的公开返回
 * 逐字段一致（stripInternal 后）。禁止凭空设计服务不存在的字段。
 */
import type { ResourceReference } from './resourceReference'

/** 排序枚举（服务 ALLOWED_SORTS） */
export type SearchSort = 'relevance' | 'recentlyAdded' | 'updatedAt' | 'name' | 'favorite'

/** 可用性状态（服务/availability-resolver 四态） */
export type AvailStatus = 'available' | 'missing' | 'drive-offline' | 'unknown'

/** 可用性筛选（服务 ALLOWED_AVAIL；'any' 为默认不筛选） */
export type SearchAvailability = 'any' | AvailStatus

/** URL 契约中的 Tag 组合模式：all=AND（includeTags），any=OR（anyTags） */
export type TagMode = 'all' | 'any'

/** 全局搜索查询（服务 GlobalSearchQuery 镜像） */
export interface SearchQuery {
  /** AND 标签（默认模式） */
  includeTags?: string[]
  /** OR 标签 */
  anyTags?: string[]
  /** 排除标签 */
  excludeTags?: string[]
  /** 关键词（1-128 字符） */
  keyword?: string
  /** 分类 ID 多选（OR）：系统 pageId 或 custom-* 自定义分类 */
  categoryIds?: string[]
  /** 资源类型（规范身份）多选 */
  resourceTypes?: string[]
  /** 仅收藏 */
  favorite?: boolean
  /** 可用性筛选 */
  availability?: SearchAvailability
  createdAtFrom?: string
  createdAtTo?: string
  updatedAtFrom?: string
  updatedAtTo?: string
  sort?: SearchSort
  /** 1-100，默认 50 */
  pageSize?: number
  /** 上一页 nextCursor（keyset 分页） */
  cursor?: string
}

/** 文件夹祖先链节点（服务 buildAncestors 输出） */
export interface BreadcrumbNode {
  folderId: string
  name: string
}

/** Facet 条目（服务 computeFacets 输出） */
export interface SearchFacet {
  tagCanonical: string
  tagDisplay: string
  includeCount: number
  excludeCount: number
  anyCount: number
}

/** 普通资源命中（10 张资源表叶子/容器行） */
export interface ResourceSearchHit {
  kind: 'resource'
  id: string
  name: string
  description?: string
  tags: string[]
  isFavorite?: boolean
  createdAt?: string | null
  updatedAt?: string | null
  /** 真实规范身份（canonicalResourceIdentity(jsonData.resourceType)） */
  resourceType: string
  resourceId: string
  pageId: string
  /** 公开统一引用（供 executeGuardedResourceAction / 深链） */
  reference: ResourceReference
  /** 资源原始 jsonData（不写回数据库） */
  resourcePayload: Record<string, unknown>
  parentFolderId?: string | null
  ancestors?: BreadcrumbNode[] | null
  /** 仅自定义分类 ID（custom-*） */
  customCategoryIds?: string[]
  availability: AvailStatus
}

/** 资源文件夹命中（resource_folders 行） */
export interface FolderSearchHit {
  kind: 'folder'
  id: string
  folderId: string
  pageId: string
  resourceType: string
  name: string
  description?: string
  tags: string[]
  cover?: string
  parentFolderId?: string | null
  ancestors?: BreadcrumbNode[] | null
  createdAt?: string | null
  updatedAt?: string | null
  availability: AvailStatus
}

/** 媒体组命中（media_groups 行，组成员折叠为单条） */
export interface MediaGroupSearchHit {
  kind: 'mediaGroup'
  id: string
  groupId: string
  pageId: string
  displayName: string
  memberCount: number
  matchedMemberCount: number
  matchedMembers?: Array<{
    resourceType: string
    resourceId: string
    name: string
    role: string
  }>
  tags: string[]
  createdAt?: string | null
  updatedAt?: string | null
  availability: AvailStatus
}

export type UnifiedSearchHit = ResourceSearchHit | FolderSearchHit | MediaGroupSearchHit

/** 搜索成功数据 */
export interface SearchData {
  hits: UnifiedSearchHit[]
  total: number
  nextCursor: string | null
  facets: SearchFacet[]
  warnings: string[]
}

export type SearchResult =
  | { ok: true; data: SearchData }
  | { ok: false; code: string; message: string }

/**
 * search-tag-reconcile 输入（sourceOpId 必须为 UUID v4）。
 * revision 一律由主进程生成——renderer 不允许指定持久化 revision。
 */
export interface SearchTagReconcileInput {
  sourceOpId: string
}

export interface SearchTagReconcileData {
  indexedRows: number
  skippedInvalidTags: number
  skippedInvalidEntities: number
  revision: string
}

export type SearchTagReconcileResult =
  | { ok: true; data: SearchTagReconcileData }
  | { ok: false; code: string; message: string }

/** 前端搜索条件（URL 契约与 useGlobalSearch 共用） */
export interface SearchConditions {
  tags: string[]
  tagMode: TagMode
  excludeTags: string[]
  keyword: string
  categoryIds: string[]
  resourceTypes: string[]
  favorite: boolean
  availability: SearchAvailability
  sort: SearchSort
  createdAtFrom: string
  createdAtTo: string
  updatedAtFrom: string
  updatedAtTo: string
}
