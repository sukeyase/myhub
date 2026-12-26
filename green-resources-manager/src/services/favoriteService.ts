/**
 * Phase 12: 统一收藏切换入口（全应用唯一实现）
 *
 * - 失败一律 reject（携带 code），绝不返回 { ok:false }
 * - commit-after-success：仅在 IPC 确认后写共享实例 isFavorite
 * - per-resource desired-state 串行队列：
 *   · 首击基于权威已提交状态取反
 *   · pending 期间后续点击基于队列 desiredState 继续翻转
 *   · 同资源按目标状态顺序串行执行；前序失败不阻断后继
 *   · 终态（DB 与 UI）= 最后一次点击意图（末次操作成功时）
 * - DATABASE_BUSY 等失败：reject、UI 不提前改变、toast 提示；
 *   本次失败不阻止队列中后续用户意图继续执行
 */

import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import notify from '../utils/NotificationService.ts'
import i18n from '../locales'
import { isFavoritableResourceType, canonicalTypeOf } from '../utils/favoriteStatus'
import { captureLibrarySession, librarySessionKey } from './librarySession'

export interface FavoriteChangedPayload {
  resourceType: string
  resourceId: string
  isFavorite: boolean
}

export interface FavoriteToggleOutcome {
  isFavorite: boolean
}

interface QueueEntry {
  /** 队列中最新的目标状态（后续点击在此基础上继续翻转） */
  desired: boolean
  /** 串行链（前驱 settle 后继续，失败不阻断） */
  chain: Promise<unknown>
  /** 未完成操作计数（归零后删除 entry，下次首击回权威状态） */
  pendingOps: number
}

const queues = new Map<string, QueueEntry>()

function extractId(resource: any): string {
  const raw = BaseResources.extractPrimitiveValue(resource?.id?.value ?? resource?.id)
  return raw ? String(raw) : ''
}

function extractRawType(resource: any): string {
  const raw = BaseResources.extractPrimitiveValue(
    resource?.resourceType?.value ?? resource?.resourceType
  )
  return typeof raw === 'string' ? raw : ''
}

/** 严格读取当前已提交收藏状态（true/1 → true） */
function committedFavorite(resource: any): boolean {
  const field = resource?.isFavorite
  const v = field !== null && typeof field === 'object' && 'value' in field ? field.value : field
  return v === true || v === 1
}

/** commit-after-success：把服务端确认值写回共享实例 */
function commitFavorite(resource: any, value: boolean): void {
  const field = resource?.isFavorite
  if (field !== null && typeof field === 'object' && 'value' in field) {
    field.value = value
  } else if (resource) {
    resource.isFavorite = value
  }
}

function rejectionError(code: string): Error & { code: string } {
  const err = new Error(code) as Error & { code: string }
  err.code = code
  return err
}

function toastFailure(code: string): void {
  try {
    const t = i18n.global.t as (key: string) => string
    const message =
      code === 'DATABASE_BUSY'
        ? t('common.favorites.errorBusy')
        : t('common.favorites.errorToggleFailed')
    notify.toast('error', t('common.favorites.toggleFailedTitle'), message)
  } catch (_) {
    /* toast 失败不影响主流程 */
  }
}

/**
 * 切换收藏状态（唯一入口）。
 * 失败 reject（err.code 为公开错误码）；成功 resolve 本次操作的目标状态。
 */
export function toggleFavorite(resource: any): Promise<FavoriteToggleOutcome> {
  const resourceId = extractId(resource)
  const rawType = extractRawType(resource)

  if (!resourceId || !rawType) {
    return Promise.reject(rejectionError('INVALID_RESOURCE'))
  }
  // 不支持收藏的身份在本地拒绝：不发 IPC
  if (!isFavoritableResourceType(rawType)) {
    return Promise.reject(rejectionError('UNSUPPORTED_RESOURCE_TYPE'))
  }

  const key = JSON.stringify([librarySessionKey(), canonicalTypeOf(resource), resourceId])
  const currentLibrary = captureLibrarySession()

  let entry = queues.get(key)
  if (!entry) {
    entry = { desired: committedFavorite(resource), chain: Promise.resolve(), pendingOps: 0 }
    queues.set(key, entry)
  }
  // 首击基于权威已提交状态取反；pending 期间基于队列 desiredState 继续翻转
  entry.desired = !entry.desired
  const target = entry.desired
  entry.pendingOps++

  const op = entry.chain
    .catch(() => { /* 前序失败不阻断后继 */ })
    .then(async () => {
      if (!currentLibrary()) throw rejectionError('LIBRARY_SESSION_EXPIRED')
      const api = (window as any).electronAPI
      if (!api || typeof api.favoriteSet !== 'function') {
        throw rejectionError('API_NOT_AVAILABLE')
      }
      const result = await api.favoriteSet({
        resourceType: rawType,
        resourceId,
        isFavorite: target,
      })
      if (!currentLibrary()) throw rejectionError('LIBRARY_SESSION_EXPIRED')
      if (!result || result.ok !== true) {
        throw rejectionError((result && result.code) || 'DATABASE_ERROR')
      }
      // 数据库成功后才提交 UI 状态
      commitFavorite(resource, target)
      return { isFavorite: target }
    })

  entry.chain = op
  const finalize = () => {
    const e = queues.get(key)
    if (e) {
      e.pendingOps--
      if (e.pendingOps <= 0) queues.delete(key)
    }
  }

  return op.then(
    (outcome) => {
      finalize()
      return outcome as FavoriteToggleOutcome
    },
    (err) => {
      finalize()
      if (currentLibrary()) toastFailure(err && err.code ? err.code : 'DATABASE_ERROR')
      throw err
    }
  )
}

/**
 * 订阅跨窗口收藏变更广播；返回 disposer。
 * 环境不支持时返回 no-op disposer。
 */
export function onFavoriteChanged(
  callback: (payload: FavoriteChangedPayload) => void
): () => void {
  const api = (window as any).electronAPI
  if (!api || typeof api.onResourceFavoriteChanged !== 'function') {
    return () => { /* no-op */ }
  }
  const dispose = api.onResourceFavoriteChanged((payload: FavoriteChangedPayload) => {
    if (!payload || typeof payload.resourceId !== 'string' || typeof payload.resourceType !== 'string') {
      return
    }
    callback(payload)
  })
  return typeof dispose === 'function' ? dispose : () => { /* no-op */ }
}

/** 仅供测试：清空内部队列状态 */
export function __resetFavoriteQueues(): void {
  queues.clear()
}
