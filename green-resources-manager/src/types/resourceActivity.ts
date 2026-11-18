/**
 * 统一资源活动类型
 *
 * 记录用户查看和实际使用资源的活动，为后续推荐功能提供数据基础。
 * 活动记录只保存定位和推荐计算需要的最小信息。
 */

/** 活动类型 */
export type ResourceActivityAction = 'view' | 'open' | 'play' | 'read'

/** 所有合法 action 值 */
export const RESOURCE_ACTIVITY_ACTIONS: readonly ResourceActivityAction[] = [
  'view', 'open', 'play', 'read',
] as const

/** 资源活动记录 */
export interface ResourceActivity {
  /** 活动记录的唯一标识（由主进程生成） */
  id: string
  /** 资源 ID */
  resourceId: string
  /** 规范化的资源类型 */
  resourceType: string
  /** 资源所在页面 ID */
  pageId: string
  /** 活动类型 */
  action: ResourceActivityAction
  /** 活动发生时间（ISO 8601，由主进程生成） */
  occurredAt: string
}

/** 添加活动的输入（id 和 occurredAt 由主进程生成） */
export interface ActivityAddInput {
  resourceId: string
  resourceType: string
  pageId: string
  action: ResourceActivityAction
}

/** 活动查询筛选 */
export interface ActivityQueryFilter {
  limit?: number
  resourceId?: string
  resourceType?: string
  pageId?: string
}

/** 活动查询结果 */
export interface ActivityQueryResult {
  ok: boolean
  data?: ResourceActivity[]
  message?: string
}

/** 通用 IPC 返回 */
export interface ActivityIpcResult {
  ok: boolean
  data?: unknown
  code?: string
  message?: string
}
