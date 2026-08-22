/**
 * 资源活动服务（渲染进程）
 *
 * 职责：
 * - 封装 IPC 调用
 * - 前端幂等保护（辅助数据库层去重）
 * - 构造 ResourceReference 和活动记录
 *
 * 数据库层去重是最终防线，本服务的前端缓存是额外保护。
 */

import type { ResourceActivityAction, ResourceActivity } from '../types/resourceActivity'
import type { ResourceReference } from '../types/resourceReference'
import { normalizeResourceType, createResourceReference, makeReferenceKey } from '../utils/resourceReference'

interface ActivityApiResult {
  ok: boolean
  data?: { id?: string; skipped?: boolean }
  code?: string
  message?: string
}

interface ElectronAPI {
  activityAdd?: (input: { resourceId: string; resourceType: string; pageId: string; action: ResourceActivityAction }) => Promise<ActivityApiResult>
  activityQuery?: (filter: Record<string, unknown>) => Promise<{ ok: boolean; data?: ResourceActivity[]; message?: string }>
  activityDelete?: (id: string) => Promise<ActivityApiResult>
  activityClear?: () => Promise<ActivityApiResult>
  activityCleanup?: () => Promise<ActivityApiResult>
}

/** 前端去重跟踪（辅助保护，数据库层是最终防线） */
const recentActivityCache = new Map<string, number>()

/** 前端去重窗口（毫秒），应小于或等于数据库层 DEDUP_WINDOW_MS */
const CLIENT_DEDUP_MS = 1500

function getApi(): ElectronAPI | null {
  return typeof window !== 'undefined' ? (window as unknown as { electronAPI?: ElectronAPI }).electronAPI ?? null : null
}

function pruneCache(): void {
  const now = Date.now()
  for (const [key, timestamp] of recentActivityCache) {
    if (now - timestamp > CLIENT_DEDUP_MS) {
      recentActivityCache.delete(key)
    }
  }
}

export async function recordActivity(
  ref: ResourceReference,
  action: ResourceActivityAction,
): Promise<boolean> {
  const api = getApi()
  if (!api?.activityAdd) {
    return false
  }

  const resourceType = normalizeResourceType(ref.resourceType)
  if (!resourceType) {
    return false
  }

  pruneCache()
  const dedupKey = `${makeReferenceKey(ref)}::${action}`
  const lastTime = recentActivityCache.get(dedupKey)
  const now = Date.now()
  if (lastTime !== undefined && (now - lastTime) <= CLIENT_DEDUP_MS) {
    return true
  }
  recentActivityCache.set(dedupKey, now)

  try {
    const result = await api.activityAdd({
      resourceId: ref.resourceId,
      resourceType,
      pageId: ref.pageId,
      action,
    })
    return result?.ok === true
  } catch {
    return false
  }
}

export async function queryActivities(filter?: {
  limit?: number
  resourceId?: string
  resourceType?: string
  pageId?: string
}): Promise<ResourceActivity[]> {
  const api = getApi()
  if (!api?.activityQuery) return []
  try {
    const queryFilter: Record<string, unknown> = {}
    if (filter?.limit !== undefined) queryFilter.limit = filter.limit
    if (filter?.resourceId) queryFilter.resourceId = filter.resourceId
    if (filter?.resourceType) queryFilter.resourceType = normalizeResourceType(filter.resourceType)
    if (filter?.pageId) queryFilter.pageId = filter.pageId
    const result = await api.activityQuery(queryFilter)
    return result?.ok ? (result.data ?? []) : []
  } catch {
    return []
  }
}

export async function deleteActivity(id: string): Promise<boolean> {
  const api = getApi()
  if (!api?.activityDelete) return false
  try {
    const result = await api.activityDelete(id)
    return result?.ok === true
  } catch {
    return false
  }
}

export async function clearActivities(): Promise<boolean> {
  const api = getApi()
  if (!api?.activityClear) return false
  try {
    const result = await api.activityClear()
    recentActivityCache.clear()
    return result?.ok === true
  } catch {
    return false
  }
}

export async function recordActivityFromParts(
  resourceId: unknown,
  resourceType: unknown,
  pageId: unknown,
  action: ResourceActivityAction,
): Promise<boolean> {
  const ref = createResourceReference(resourceId, resourceType, pageId)
  if (!ref) {
    return false
  }
  return recordActivity(ref, action)
}

export { createResourceReference, normalizeResourceType, makeReferenceKey }
