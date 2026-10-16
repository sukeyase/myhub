/**
 * 搜索结果动作 — Phase 17 Round 3 最终整改
 *
 * 方案：搜索结果「打开」动作不在此处直接调用 executeActionHandler（此前用空上下文，
 * 导致 manga/novel/audio 等阅读器依赖缺失、game 统计副作用 no-op）。
 * 改为「权威引用 + 一次性 action 标记」深链到目标资源页：
 *
 *   SearchView.launchResource(hit)
 *     → router.push({ name: hit.pageId,
 *         query: { resourceId: hit.resourceId, resourceType: hit.resourceType,
 *                  pageId: hit.pageId, action: 'open' } })
 *     → GenericResourceView.consumeResourceReference 水合真实资源后
 *       调用其完整生产上下文 handleResourceAction(target)
 *       → executeActionHandler(resource, 完整 ActionHandlerContext)
 *       → executeGuardedResourceAction（含 InsertDriveDialogCoordinator）
 *       → 类型专属 handler（launchExecutable/openAlbum/openImage/playVideo/
 *          openFolder/openNovelReader/openWebsite/playAudio/launchDefault）
 *       → 阅读器/播放器/外部打开真实启动 + visitedSessions/playCount 等副作用
 *         由 GenericResourceView 的真实 updateResource/saveData 持久化
 *
 * 优点（最小、安全）：
 *   - 完整复用生产动作上下文，零重复实现，不复制第二套阅读器 UI
 *   - 动作只执行一次（consumeResourceReference 一次性消费 + deepLinkBusy 防重入），无双重守卫
 *   - 成功语义/失败不更新统计/活动记录与普通卡片点击完全一致（handler 内既有逻辑）
 *   - resolvedPath 仅用于本次动作，不写回模型/数据库/搜索结果
 *
 * 权威身份：
 *   - resourceId 一律使用服务端验证后的 hit.resourceId（不信任 payload 内缺失或不一致的 id）
 *   - resourceType 一律使用服务端验证后的 hit.resourceType / reference（不信任 payload 别名）
 *   - StorageBinding 重绑定（守卫内 InsertDriveDialogCoordinator 路径）携带的
 *     resourceId/resourceType 来自水合后的真实资源实例，与数据库一致
 */
import type { RouteLocationRaw } from 'vue-router'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import { executeResourceFolderAction } from './genericResourceFolderAction'
import { executeActionHandler } from './ResourceActionHandlers'
import { createResourceClassByTypeMap } from './resourceTypeRegistry'
import type { ResourceSearchHit, FolderSearchHit, MediaGroupSearchHit } from '../types/search'

const resourceClassByType = createResourceClassByTypeMap()

/** 深链路由目标：{ name: pageId, query: { resourceId, resourceType, pageId } }（权威身份） */
export function buildResourceDeepLink(hit: Pick<ResourceSearchHit, 'resourceId' | 'resourceType' | 'pageId'>): RouteLocationRaw {
  return {
    name: hit.pageId,
    query: {
      resourceId: hit.resourceId,
      resourceType: hit.resourceType,
      pageId: hit.pageId,
    },
  }
}

/**
 * 「打开/播放/阅读」动作深链：权威引用 + 一次性 action=open 标记。
 * 目标 GenericResourceView 水合真实资源后用完整生产上下文执行动作。
 */
export function buildResourceLaunchLink(hit: ResourceSearchHit): RouteLocationRaw {
  return {
    name: hit.pageId,
    query: {
      resourceId: hit.resourceId,
      resourceType: hit.resourceType,
      pageId: hit.pageId,
      action: 'open',
    },
  }
}

export interface NotifyLike {
  toast: (type: 'error' | 'success' | 'warning' | 'info', title: string, message: string) => void
}

/**
 * audioFolder 等文件夹型资源「打开文件夹」动作。
 *
 * 为什么不经深链：audio 页由页面主类 Audio 转换全部行，audioFolder 行会被误转成
 * Audio 实例（生产局限），深链 action=open 会错误触发 playAudio 而非打开文件夹。
 * 因此这里直接构造 AudioFolder 实例 + openFolderHandler 所需的完整生产上下文
 * （isElectronEnvironment + electronAPI.openFolder + 守卫 resolvedPath —— 与
 * GenericResourceView 对 openFolderHandler 提供的上下文逐字段一致），
 * 经 executeActionHandler → executeGuardedResourceAction 守卫链执行。
 * 成功后与普通分类页一致记录 activityAdd（action=open）。
 */
export async function openFolderHit(hit: ResourceSearchHit, notify: NotifyLike): Promise<void> {
  const payload: any = hit.resourcePayload || {}
  const descriptor = resourceClassByType[hit.resourceType] || resourceClassByType['audioFolder']
  if (!descriptor || typeof descriptor.resourceClass?.fromJSON !== 'function') {
    if (notify) notify.toast('error', '', 'ACTION_FAILED')
    return
  }
  // 权威动作 payload：业务字段（resourcePath/storageBinding 等）复制，
  // id/resourceType 一律覆盖为服务端搜索命中的权威值；禁止修改原始 hit.resourcePayload。
  const actionPayload = { ...payload, id: hit.resourceId, resourceType: hit.resourceType }
  let instance: any
  try {
    instance = descriptor.resourceClass.fromJSON(actionPayload)
  } catch (_) {
    if (notify) notify.toast('error', '', 'ACTION_FAILED')
    return
  }
  // 确认最终实例身份与权威命中一致（payload 缺失/伪造 id 时 BaseResources 不会生成随机 ID 顶替）
  const instId = BaseResources.extractPrimitiveValue(instance.id?.value ?? instance.id)
  const instType = BaseResources.extractPrimitiveValue(instance.resourceType?.value ?? instance.resourceType)
  if (String(instId) !== hit.resourceId || String(instType) !== hit.resourceType) {
    if (notify) notify.toast('error', '', 'ACTION_FAILED')
    return
  }
  const result = await executeActionHandler(instance, {
    isElectronEnvironment: true,
    updateResource: async () => { /* openFolder 无统计副作用 */ },
  })
  if (result.ok && result.action) {
    const api: any = (window as any).electronAPI
    if (api?.activityAdd) {
      api.activityAdd({ resourceId: hit.resourceId, resourceType: hit.resourceType, pageId: hit.pageId, action: result.action }).catch(() => { /* 忽略 */ })
    }
  } else if (notify) {
    notify.toast('error', '', result.code || 'ACTION_FAILED')
  }
}

/**
 * showInFolder（经 executeResourceFolderAction → executeGuardedResourceAction 守卫）。
 * 构造不修改原对象的权威动作对象：id/resourceType 覆盖为服务端命中值，
 * resourcePath/storageBinding 等业务字段保留——确保移动硬盘离线时
 * InsertDriveDialogCoordinator 收到正确的 resourceId/resourceType。
 * resolvedPath 仅用于本次 shell 调用，不写回该对象或搜索结果。
 */
export async function showInFolderForHit(
  hit: ResourceSearchHit,
  notify: NotifyLike,
  electronAPI: any,
): Promise<void> {
  const payload: any = hit.resourcePayload || {}
  const actionItem = { ...payload, id: hit.resourceId, resourceType: hit.resourceType }
  const getResourceFilePath = (item: any): string | null => {
    const p = BaseResources.extractPrimitiveValue(item.resourcePath?.value ?? item.resourcePath)
    return typeof p === 'string' && p.trim() !== '' ? p : null
  }
  await executeResourceFolderAction(actionItem, notify, true, electronAPI, getResourceFilePath)
}

/** 文件夹命中：进入既有文件夹窗口（openFolderWindow 主进程守卫入口） */
export function locateFolderHit(hit: FolderSearchHit): void {
  const api: any = (window as any).electronAPI
  if (api?.openFolderWindow) {
    api.openFolderWindow({ folderId: hit.folderId }).catch(() => { /* 忽略 */ })
  }
}

/** 媒体组命中：读取既有媒体组详情（供 MediaGroupDetailPanel 展示） */
export async function fetchGroupDetail(hit: MediaGroupSearchHit): Promise<any> {
  const api: any = (window as any).electronAPI
  if (!api?.mediaGroupGet) return null
  try {
    const r = await api.mediaGroupGet({ groupId: hit.groupId })
    return r && r.ok ? r.data : null
  } catch (_) {
    return null
  }
}
