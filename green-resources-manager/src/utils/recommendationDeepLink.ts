/**
 * 推荐深链判别与验证（Phase 19 Round 2，设计报告 v11 §7）
 *
 * 规则：
 * - pageId 是共享字段，不参与种类判定；
 * - resource: 必须 resourceId + resourceType + pageId（action 可选，'open' 或缺失）；
 * - folder: 必须 folderId + pageId；
 * - mediaGroup: 必须 groupId + pageId + view==='groups'；
 * - 所有字段拒绝数组、空字符串、错误类型；
 * - pageId 必须等于当前页面；
 * - mixed（多类字段并存）/ partial（仅 pageId 但无种类判别器）→ invalid；
 * - invalid → 清理全部深链字段 + 不执行任何动作 + 不 toast 原始输入。
 */

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

function hasAnyOwn(obj: Record<string, unknown>, ...keys: string[]): boolean {
  return keys.some(k => hasOwn(obj, k))
}

const DEEP_LINK_FIELDS = ['resourceId', 'resourceType', 'action', 'folderId', 'groupId', 'view', 'pageId'] as const

export type DeepLinkTarget =
  | { kind: 'none' }
  | { kind: 'invalid'; code: string }
  | { kind: 'resource'; resourceId: string; resourceType: string; pageId: string; action?: 'open' }
  | { kind: 'folder'; folderId: string; pageId: string }
  | { kind: 'mediaGroup'; groupId: string; pageId: string }

/** 从 query 中逐一提取指定 key 的值（拒绝数组、null、空字符串） */
function singleString(query: Record<string, unknown>, key: string): string | null {
  if (!Object.prototype.hasOwnProperty.call(query, key)) return null
  const v = query[key]
  if (Array.isArray(v)) return null
  if (v === null || v === undefined) return null
  if (typeof v !== 'string') return null
  if (v.length === 0) return null
  return v
}

/**
 * 全面深链判别（设计报告 §7.1）
 *
 * `pageId` 是共享字段不参与种类判定。按三类判别器独立判断：
 * - hasResourceDiscriminator = resourceId || resourceType || action
 * - hasFolderDiscriminator  = folderId
 * - hasGroupDiscriminator   = groupId || view
 *
 * selectedKinds === 0 且 pageId 存在 → partial (invalid)
 * selectedKinds === 0 且 pageId 不存在 → none
 * selectedKinds > 1 → mixed (invalid)
 * 单一种类 → 校验必填字段完整性 + pageId 匹配
 */
export function inspectUnifiedDeepLink(
  query: Record<string, unknown>,
  currentPageId: string,
): DeepLinkTarget {
  const hasResourceDisc = hasAnyOwn(query, 'resourceId', 'resourceType', 'action')
  const hasFolderDisc = hasAnyOwn(query, 'folderId')
  const hasGroupDisc = hasAnyOwn(query, 'groupId', 'view')
  const selectedKinds = [hasResourceDisc, hasFolderDisc, hasGroupDisc].filter(Boolean).length

  // 零判别器
  if (selectedKinds === 0) {
    if (hasOwn(query, 'pageId')) return { kind: 'invalid', code: 'PARTIAL' }
    return { kind: 'none' }
  }

  // 混合判别器
  if (selectedKinds > 1) return { kind: 'invalid', code: 'MIXED' }

  // 单一种类验证
  if (hasResourceDisc) {
    const resourceId = singleString(query, 'resourceId')
    const resourceType = singleString(query, 'resourceType')
    const pageId = singleString(query, 'pageId')
    if (!resourceId || !resourceType || !pageId) return { kind: 'invalid', code: 'INCOMPLETE_RESOURCE' }
    if (pageId !== currentPageId) return { kind: 'invalid', code: 'PAGE_MISMATCH' }
    const action = singleString(query, 'action')
    if (action && action !== 'open') return { kind: 'invalid', code: 'INVALID_ACTION' }
    return { kind: 'resource', resourceId, resourceType, pageId, action: (action as 'open') || undefined }
  }

  if (hasFolderDisc) {
    const folderId = singleString(query, 'folderId')
    const pageId = singleString(query, 'pageId')
    if (!folderId || !pageId) return { kind: 'invalid', code: 'INCOMPLETE_FOLDER' }
    if (pageId !== currentPageId) return { kind: 'invalid', code: 'PAGE_MISMATCH' }
    return { kind: 'folder', folderId, pageId }
  }

  if (hasGroupDisc) {
    const groupId = singleString(query, 'groupId')
    const view = singleString(query, 'view')
    const pageId = singleString(query, 'pageId')
    if (!groupId || !pageId) return { kind: 'invalid', code: 'INCOMPLETE_GROUP' }
    if (pageId !== currentPageId) return { kind: 'invalid', code: 'PAGE_MISMATCH' }
    if (view !== 'groups') return { kind: 'invalid', code: 'VIEW_NOT_GROUPS' }
    return { kind: 'mediaGroup', groupId, pageId }
  }

  return { kind: 'none' }
}

/** 从 query 浅拷贝中移除全部深链字段 */
export function removeAllDeepLinkFields(query: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {}
  for (const key of Object.keys(query)) {
    if (!(DEEP_LINK_FIELDS as readonly string[]).includes(key)) {
      cleaned[key] = query[key]
    }
  }
  return cleaned
}

/** 正常目标 fingerprint（类型化 tuple + JSON.stringify，设计报告 §7.4） */
export function fingerprintOf(t: DeepLinkTarget): string | null {
  switch (t.kind) {
    case 'resource':
      return JSON.stringify(['resource', t.pageId, t.resourceType, t.resourceId, t.action || 'detail'])
    case 'folder':
      return JSON.stringify(['folder', t.pageId, t.folderId])
    case 'mediaGroup':
      return JSON.stringify(['mediaGroup', t.pageId, t.groupId, 'groups'])
    default:
      return null
  }
}

/** canonicalizeQueryValue：类型标记结构，用于 invalid fingerprint（设计报告 §7.5）
 *  所有 fingerprint 均为闭包内部值，永不写入日志/DOM/toast/公开错误 */
function canonicalizeQueryValue(v: unknown): unknown[] {
  if (v === undefined) return ['undefined']
  if (v === null) return ['null']
  if (typeof v === 'string') return ['string', v]
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return ['nan']
    if (v === Infinity) return ['infinity']
    if (v === -Infinity) return ['-infinity']
    return ['number', String(v)]
  }
  if (typeof v === 'boolean') return ['boolean', v]
  if (typeof v === 'bigint') return ['bigint', v.toString()]
  if (typeof v === 'symbol') return ['symbol']
  if (typeof v === 'function') return ['function']
  if (Array.isArray(v)) {
    return ['array', ...v.map(canonicalizeQueryValue)]
  }
  if (typeof v === 'object') {
    const keys = Object.keys(v).sort()
    return ['object', keys.map(k => [k, canonicalizeQueryValue((v as Record<string, unknown>)[k])])]
  }
  return ['unknown']
}

let __queryIdCounter = 0
const __queryIdMap = new WeakMap<object, number>()

function identityOf(query: object): number {
  let id = __queryIdMap.get(query)
  if (id === undefined) {
    id = ++__queryIdCounter
    __queryIdMap.set(query, id)
  }
  return id
}

const INVALID_FIELDS = ['resourceId', 'resourceType', 'action', 'folderId', 'groupId', 'view', 'pageId']

export function invalidFingerprintOf(query: Record<string, unknown>): string {
  try {
    const entries: Array<[string, unknown[]]> = []
    for (const k of INVALID_FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(query, k)) continue
      entries.push([k, canonicalizeQueryValue(query[k])])
    }
    return JSON.stringify(['invalid', entries])
  } catch {
    return JSON.stringify(['invalid', 'object-identity', identityOf(query)])
  }
}
