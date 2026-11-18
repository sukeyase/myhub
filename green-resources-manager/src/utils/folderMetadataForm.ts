/**
 * 第 20 阶段 Round 4 — 书系文件夹 metadata 表单往返工具（safePick 协议）
 *
 * - folderDataToFormData：folderToFormData 方向（metadata → 扁平表单数据）
 * - folderFormToMetadata：formDataToMetadata 方向（扁平表单数据 → metadata 白名单）
 *
 * 全部输入经 safePick 处理（v7 §九）：
 * - accessor 拒绝且 getter 调用 0 次
 * - 危险键（__proto__/prototype/constructor）、symbol、非 Object.prototype 原型拒绝
 * - 文件夹顶层字段（name/description/tags）永不进入 metadata
 * - 空字符串 / null / undefined 不写入 metadata
 */
import { safePick } from './novelFieldSanitize'

/** 表单扁平数据中不属于 metadata 的顶层/管理字段（写死） */
const NON_METADATA_KEYS = new Set([
  'name', 'description', 'tags',
  'physicalFolderPath', 'defaultOpenMode',
  'id', 'resourceType', 'resourcePath',
  'coverPath', 'thumbnail',
  'coverMode', 'coverResourceId', 'cachedCoverPath',
])

function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null) return true
  if (typeof value === 'string' && value.trim() === '') return true
  if (Array.isArray(value) && value.length === 0) return true
  return false
}

/**
 * 扁平表单数据 → metadata（白名单过滤 + safePick fail-closed）。
 * formData 中 getter/危险键/symbol/原型污染 → safePick 剔除，绝不写入。
 */
export function folderFormToMetadata(
  formData: Record<string, unknown>,
  whitelist: ReadonlySet<string>
): Record<string, unknown> {
  const metadata: Record<string, unknown> = {}
  if (!formData || typeof formData !== 'object' || Array.isArray(formData)) return metadata
  const picked = safePick(formData) as Record<string, unknown> | null
  if (!picked || typeof picked !== 'object') return metadata
  for (const key of Object.keys(picked)) {
    if (NON_METADATA_KEYS.has(key)) continue
    if (!whitelist.has(key)) continue
    const value = picked[key]
    if (!isEmptyValue(value)) {
      metadata[key] = value
    }
  }
  return metadata
}

/**
 * 文件夹数据 → 扁平表单数据（folderToFormData 方向）。
 * metadata 展开后以顶层字段为准（顶层 name/description/tags 不被 metadata 覆盖）；
 * 非法 metadata 值经 safePick 剔除。
 */
export function folderDataToFormData(
  folderData: Record<string, unknown>,
  initData: Record<string, unknown>,
  whitelist: ReadonlySet<string>
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...initData }
  if (!folderData || typeof folderData !== 'object' || Array.isArray(folderData)) return result
  const picked = safePick(folderData) as Record<string, unknown> | null
  // 顶层字段（不得被 metadata 覆盖）
  if (picked && typeof picked === 'object') {
    if (typeof picked.name === 'string') result.name = picked.name
    if (typeof picked.description === 'string') result.description = picked.description
    if (Array.isArray(picked.tags)) result.tags = [...(picked.tags as unknown[])]
  }
  // metadata 展开
  const rawMeta = picked && typeof picked === 'object' ? picked.metadata : undefined
  if (rawMeta && typeof rawMeta === 'object' && !Array.isArray(rawMeta)) {
    const metaPicked = safePick(rawMeta) as Record<string, unknown> | null
    if (metaPicked && typeof metaPicked === 'object') {
      for (const key of Object.keys(metaPicked)) {
        if (NON_METADATA_KEYS.has(key)) continue
        if (!whitelist.has(key)) continue
        // 顶层字段优先，绝不被 metadata 覆盖
        if (key === 'name' || key === 'description' || key === 'tags') continue
        result[key] = metaPicked[key]
      }
    }
  }
  return result
}
