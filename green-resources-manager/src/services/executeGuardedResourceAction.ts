/**
 * executeGuardedResourceAction — 统一资源守卫入口
 *
 * 所有本地资源打开/播放/阅读/浏览动作必须在执行前经过此入口。
 * Website 资源路径（http/https）跳过守卫。
 *
 * 错误码约定：
 * - RESOLVE_FAILED：底层 resolve 返回 success=false
 * - RESOURCE_NOT_FOUND：路径解析后资源不存在
 * - CANCELLED：用户在对话框中取消
 * - BUSY：Coordinator 被其他资源占用
 * - ACTION_FAILED：retry/rebind 内 action 执行失败
 * - NO_BINDING：无可用的 StorageBinding
 * - 其他非 AVAILABLE 状态原样抛出
 */
import { resolveResourceAvailability } from './ResourceAvailabilityService'
import { getInsertDriveDialogCoordinator } from './InsertDriveDialogCoordinator'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import type { StorageBinding, ResolveResult, ResolveFailure, ResolveSuccess } from '../types/storageBinding'

function generateId(): string {
  return `grd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

function isWebsiteResource(resource: any, resourceType: string): boolean {
  if (resourceType !== 'website') return false
  const url = BaseResources.extractPrimitiveValue(resource.resourcePath?.value || resource.resourcePath)
  if (!url || typeof url !== 'string' || url.trim() === '') return false
  const trimmed = url.trim()
  if (/^[a-zA-Z]:[/\\]/.test(trimmed)) return false
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) return false
  try { const p = new URL(trimmed); return p.protocol === 'http:' || p.protocol === 'https:' } catch { return false }
}

function getResourceKey(resource: any): string {
  const id = BaseResources.extractPrimitiveValue(resource.id?.value ?? resource.id) ?? 'unknown'
  const type = BaseResources.extractPrimitiveValue(resource.resourceType?.value ?? resource.resourceType) ?? 'unknown'
  return `${type}:${id}`
}

export interface GuardOptions {
  allowDialog?: boolean
  signal?: AbortSignal
}

export type ResourceAction = (resolvedPath: string) => Promise<void>

/**
 * 构建标准化的守卫错误。
 * 错误消息对用户友好，不暴露内部路径或原始错误。
 */
class GuardError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'GuardError'
    this.code = code
  }
}

function isResolveSuccessStatus(status: string): status is 'AVAILABLE' {
  return status === 'AVAILABLE'
}

/** Narrow ResolveResult to ResolveFailure */
function isResolveFailure(r: ResolveResult): r is ResolveFailure {
  return r.success === false
}

/** Narrow ResolveResult to ResolveSuccess (has resolvedPath) */
function isResolveSuccess(r: ResolveResult): r is ResolveSuccess {
  return r.success === true && r.status === 'AVAILABLE'
}

export async function executeGuardedResourceAction(
  resource: any,
  resourceType: string,
  executeWithResolvedPath: ResourceAction,
  options?: GuardOptions
): Promise<void> {
  const allowDialog = options?.allowDialog !== false
  const signal = options?.signal
  const checkActive = () => {
    if (signal?.aborted) throw new GuardError('CANCELLED', '操作已取消')
  }
  checkActive()

  // Website 资源跳过守卫
  if (isWebsiteResource(resource, resourceType)) {
    const url = BaseResources.extractPrimitiveValue(resource.resourcePath?.value || resource.resourcePath)
    await executeWithResolvedPath(url)
    return
  }

  const binding: StorageBinding | null =
    BaseResources.extractPrimitiveValue(resource.storageBinding?.value ?? resource.storageBinding) ?? null

  const originalPath: string | undefined =
    BaseResources.extractPrimitiveValue(resource.resourcePath?.value || resource.resourcePath) || undefined

  const resolution = binding
    ? await resolveResourceAvailability(binding, originalPath, false, true)
    : await resolveResourceAvailability(binding, originalPath, false)

  checkActive()

  // resolve 失败
  if (isResolveFailure(resolution)) {
    const code = resolution.error.code || 'RESOLVE_FAILED'
    throw new GuardError(code, resolution.error.message || '资源路径解析失败')
  }

  // 路径可用
  if (isResolveSuccess(resolution)) {
    await executeWithResolvedPath(resolution.resolvedPath)
    return
  }

  // RESOURCE_NOT_FOUND：资源路径不存在
  if (resolution.status === 'RESOURCE_NOT_FOUND') {
    throw new GuardError('RESOURCE_NOT_FOUND', '资源文件未找到')
  }

  // 不允许对话框时直接抛错
  if (!allowDialog) {
    throw new GuardError(resolution.status, `资源不可用: ${resolution.status}`)
  }

  // 需要用户交互的状态：DRIVE_NOT_CONNECTED / BINDING_UNRELIABLE
  if (resolution.status === 'DRIVE_NOT_CONNECTED' || resolution.status === 'BINDING_UNRELIABLE') {
    const currentBinding = resolution.binding || binding
    if (!currentBinding) {
      throw new GuardError('NO_BINDING', '无可用的存储绑定')
    }

    const coordinator = getInsertDriveDialogCoordinator()
    const opId = generateId()
    const resourceKey = getResourceKey(resource)

    const reqResult = coordinator.requestDialog(opId, resourceKey, currentBinding,
      async (bindingOverride?: StorageBinding) => {
        checkActive()
        const b = bindingOverride || currentBinding
        const res = b
          ? await resolveResourceAvailability(b, originalPath, false, true)
          : await resolveResourceAvailability(b, originalPath, false)
        checkActive()
        if (isResolveFailure(res)) {
          throw new GuardError(res.error.code || 'RESOLVE_FAILED', res.error.message || '解析失败')
        }
        if (res.status !== 'AVAILABLE') {
          throw new GuardError(res.status, `资源不可用: ${res.status}`)
        }
        await executeWithResolvedPath(res.resolvedPath)
      })

    let dismissDialog: (() => void) | undefined
    const cancelOwnedDialog = () => {
      coordinator.cancel(opId)
      dismissDialog?.()
    }
    if (reqResult.disposition === 'NEW') {
      signal?.addEventListener('abort', cancelOwnedDialog, { once: true })
    }

    let result
    try {
      // 只在 NEW 时显示对话框
      if (reqResult.disposition === 'NEW') {
        const { getInsertDriveDialog } = await import('./dialogRegistry')
        checkActive()
        const dialog = getInsertDriveDialog()
        if (!dialog) {
          coordinator.cancel(opId)
          throw new GuardError('DIALOG_UNAVAILABLE', '对话框不可用')
        }
        const resourceName = BaseResources.extractPrimitiveValue(resource.name?.value || resource.name) || ''
        const rid = BaseResources.extractPrimitiveValue(resource.id?.value || resource.id) || ''
        const rtype = BaseResources.extractPrimitiveValue(resource.resourceType?.value || resource.resourceType) || resourceType
        const ek = currentBinding?.entryKind || 'file'
        dismissDialog = () => dialog.dismissOperation?.(opId)
        dialog.show({
          operationId: opId,
          resourceName,
          binding: currentBinding,
          resourceId: rid,
          resourceType: rtype,
          entryKind: ek,
        })
      }
      result = await reqResult.promise
      checkActive()
    } finally {
      signal?.removeEventListener('abort', cancelOwnedDialog)
    }

    if (result.status === 'RETRY_OK' || result.status === 'REBIND_OK') {
      return
    }

    // 映射 Coordinator 结果到错误
    if (result.status === 'CANCELLED') {
      throw new GuardError('CANCELLED', '用户取消了操作')
    }
    if (result.status === 'BUSY') {
      throw new GuardError('BUSY', '另一个资源操作正在进行中')
    }
    if (result.status === 'ACTION_FAILED') {
      throw new GuardError('ACTION_FAILED', '操作执行失败')
    }

    throw new GuardError('CANCELLED', '操作未完成')
  }

  // 所有其他未处理状态
  throw new GuardError(resolution.status, `资源不可用: ${resolution.status}`)
}
