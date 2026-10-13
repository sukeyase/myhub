/**
 * 资源路由引用工具
 *
 * 负责 route query 解析、验证和清理。
 * GenericResourceView 和测试共同使用此模块。
 */

import type { RouteLocationNormalized } from 'vue-router'
import { normalizeResourceType, createResourceReference } from './resourceReference'
import type { ResourceReference } from '../types/resourceReference'

export interface ReferenceQueryInspection {
  /** 是否有任何一个定位参数出现（不管值是否为空） */
  hasAny: boolean
  /** 是否所有三个定位参数都存在且有效 */
  isValid: boolean
  /** 解析出的 ResourceReference（仅当 isValid 时非 null） */
  reference: ResourceReference | null
  /** 失败原因码（用于 i18n 选择） */
  code: string
  /** 原始 resourceId（从 query 提取） */
  rawResourceId: unknown
  /** 原始 resourceType */
  rawResourceType: unknown
  /** 原始 pageId */
  rawPageId: unknown
}

/**
 * 检查 route query 中的资源定位参数。
 * 不在组件内重复编写判断逻辑。
 */
export function inspectResourceReferenceQuery(
  query: Record<string, unknown>,
  currentPageId: string,
): ReferenceQueryInspection {
  const rawResourceId = query.resourceId
  const rawResourceType = query.resourceType
  const rawPageId = query.pageId

  const hasResourceId = Object.prototype.hasOwnProperty.call(query, 'resourceId')
  const hasResourceType = Object.prototype.hasOwnProperty.call(query, 'resourceType')
  const hasPageId = Object.prototype.hasOwnProperty.call(query, 'pageId')
  const hasAny = hasResourceId || hasResourceType || hasPageId

  if (!hasAny) {
    return { hasAny: false, isValid: false, reference: null, code: 'none', rawResourceId, rawResourceType, rawPageId }
  }

  // 只出现部分参数
  if (!hasResourceId || !hasResourceType || !hasPageId) {
    return { hasAny: true, isValid: false, reference: null, code: 'partial', rawResourceId, rawResourceType, rawPageId }
  }

  // 参数类型检查
  if (
    (rawResourceId !== undefined && typeof rawResourceId !== 'string') ||
    (rawResourceType !== undefined && typeof rawResourceType !== 'string') ||
    (rawPageId !== undefined && typeof rawPageId !== 'string') ||
    Array.isArray(rawResourceId) || Array.isArray(rawResourceType) || Array.isArray(rawPageId)
  ) {
    return { hasAny: true, isValid: false, reference: null, code: 'invalid_type', rawResourceId, rawResourceType, rawPageId }
  }

  // 空字符串检查
  if (
    (typeof rawResourceId === 'string' && rawResourceId.trim().length === 0) ||
    (typeof rawResourceType === 'string' && rawResourceType.trim().length === 0) ||
    (typeof rawPageId === 'string' && rawPageId.trim().length === 0)
  ) {
    return { hasAny: true, isValid: false, reference: null, code: 'empty', rawResourceId, rawResourceType, rawPageId }
  }

  // resourceType 规范化
  const normalizedType = normalizeResourceType(rawResourceType as string)
  if (!normalizedType) {
    return { hasAny: true, isValid: false, reference: null, code: 'invalid_type', rawResourceId, rawResourceType, rawPageId }
  }

  // pageId 验证
  if (rawPageId !== currentPageId) {
    return { hasAny: true, isValid: false, reference: null, code: 'page_mismatch', rawResourceId, rawResourceType, rawPageId }
  }

  // 构造引用
  const ref = createResourceReference(rawResourceId, normalizedType, rawPageId as string)
  if (!ref) {
    return { hasAny: true, isValid: false, reference: null, code: 'invalid_ref', rawResourceId, rawResourceType, rawPageId }
  }

  return { hasAny: true, isValid: true, reference: ref, code: 'ok', rawResourceId, rawResourceType, rawPageId }
}

/**
 * 从 query 对象中移除三个资源定位字段，保留其他参数。
 * 返回新对象（不修改原对象）。
 */
export function removeReferenceFields(query: Record<string, unknown>): Record<string, unknown> {
  const result = { ...query }
  delete result.resourceId
  delete result.resourceType
  delete result.pageId
  return result
}
