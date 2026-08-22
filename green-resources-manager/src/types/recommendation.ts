/**
 * 推荐引擎公开类型（Phase 18 Round 2，设计报告 v6 §2.2 / §15）
 *
 * 说明：
 * - 复用 search 模块的 AvailStatus / BreadcrumbNode 与 resourceReference 的 ResourceReference。
 * - resourcePayload 保留持久化的 canonical resourcePath / storageBinding；
 *   类型层面不出现 resolvedPath 或任何内部辅助字段（_availRp/_availBinding/_tagEntries 等）。
 * - 错误码为六种公开码的联合类型；RECOMMENDATIONS_DISABLED 不是错误（ok:true + disabled:true）。
 */

import type { AvailStatus, BreadcrumbNode } from './search'
import type { ResourceReference } from './resourceReference'

/** 推荐实体种类 */
export type RecommendationKind = 'resource' | 'folder' | 'mediaGroup'

/** 推荐原因代码 */
export type RecommendationReasonCode =
  | 'tag-overlap' | 'favorite' | 'recent-activity'
  | 'recently-added' | 'folder-collapse' | 'group-members'

export interface RecommendationReason {
  code: RecommendationReasonCode
  detail: string
  matchedTagCanonicals?: string[]
}

export interface RecommendationHit {
  kind: RecommendationKind
  entityKey: string
  pageId: string
  name: string
  tags: string[]
  /** 0..1 */
  score: number
  reasons: RecommendationReason[]
  availability: AvailStatus
  // 身份字段（kind === 'resource' 时必填）
  resourceType?: string
  resourceId?: string
  reference?: ResourceReference
  /** 保留持久化 canonical resourcePath/storageBinding；绝不包含 resolvedPath 或内部辅助字段 */
  resourcePayload?: Record<string, unknown>
  // 身份字段（kind === 'folder' 时必填）
  folderId?: string
  // 身份字段（kind === 'mediaGroup' 时必填）
  groupId?: string
  // 命中摘要（组/折叠文件夹有值）
  matchedMembers?: Array<{ resourceType: string; resourceId: string; name: string; role: string }>
  matchedTagCanonicals?: string[]
  matchedMemberSummary?: string
  parentFolderId?: string | null
  ancestors?: BreadcrumbNode[]
}

export type RecommendationContext =
  | { kind: 'resource'; resourceType: string; resourceId: string; pageId: string }
  | { kind: 'folder'; folderId: string; pageId: string }
  | { kind: 'mediaGroup'; groupId: string; pageId: string }
  | { kind: 'home' }

export interface RecommendationWeights {
  /** [0, 1] */
  tag?: number
  /** [0, 1] */
  favorite?: number
  /** [0, 1] */
  activity?: number
  /** [0, 1] */
  freshness?: number
}

export interface RecommendationQueryInput {
  context: RecommendationContext
  /** 1–50，默认 10 */
  limit?: number
  /** ≤10 */
  includeTags?: string[]
  /** ≤10 */
  anyTags?: string[]
  /** ≤10 */
  excludeTags?: string[]
  weights?: RecommendationWeights
  /** Round 3: 排除的 entityKey 列表（最大 200，可选） */
  excludeEntityKeys?: string[]
  /** Round 3: tag canonical → penalty [0, 0.99]，最大 50 键（可选） */
  tagPenalties?: Record<string, number>
}

export interface RecommendationData {
  hits: RecommendationHit[]
  total: number
  /** true = 开关关闭（RECOMMENDATIONS_DISABLED），hits 恒为空 */
  disabled: boolean
  warnings: string[]
}

/** 公开错误码（设计报告 §15） */
export type RecommendationErrorCode =
  | 'INVALID_INPUT'
  | 'UNAUTHORIZED'
  | 'CONTEXT_NOT_FOUND'
  | 'CONTEXT_TYPE_MISMATCH'
  | 'DATABASE_BUSY'
  | 'DATABASE_ERROR'

export type RecommendationResult =
  | { ok: true; data: RecommendationData }
  | { ok: false; code: RecommendationErrorCode; message: string }
