/**
 * Phase 14 旧契约兼容层 — 委托 searchQueryRoute（Phase 17 Round 3 唯一事实来源）。
 *
 * 旧契约：{ name: 'search', query: { tags: string | string[], tagMode?: 'all' | 'any' } }
 * 解析/构建规则全部在 searchQueryRoute.ts 单点维护，本文件仅做签名适配，不维护第二套规则。
 */

import type { RouteLocationRaw } from 'vue-router'
import { buildSearchLocation, parseSearchQuery, sanitizeTag, TAG_MAX_CODE_POINTS, TAGS_MAX_COUNT } from './searchQueryRoute'

export { TAG_MAX_CODE_POINTS, TAGS_MAX_COUNT, sanitizeTag }

/**
 * 构造 Tag 查询路由目标（= buildSearchLocation({ tags, tagMode: 'all' })）。
 * 清洗（NFC/trim/去空/去控制字符/去重/上限 10）后为空 → 返回不带 query 的搜索页。
 */
export function buildTagSearchLocation(tags: string[]): RouteLocationRaw {
  return buildSearchLocation({ tags, tagMode: 'all' })
}

export interface ParsedTagQuery {
  tags: string[]
  /** 原始 query 存在 tags 键但清洗后无有效项，或含非法元素 */
  invalid: boolean
}

/**
 * 解析 route.query 中的 tags 参数（委托 parseSearchQuery）。永不抛错。
 * 接受 string 与 (string | null)[]（vue-router 重复参数天然成数组）。
 */
export function parseTagQuery(query: Record<string, unknown>): ParsedTagQuery {
  const parsed = parseSearchQuery(query)
  const hasTagsKey = query !== null && typeof query === 'object' && 'tags' in query
  const invalid = parsed.invalidKeys.includes('tags') || (hasTagsKey && parsed.conditions.tags.length === 0)
  return { tags: parsed.conditions.tags, invalid }
}

/** 从 query 对象移除 tag 契约字段（保留其他参数；返回新对象） */
export function removeTagQueryFields(query: Record<string, unknown>): Record<string, unknown> {
  const result = { ...query }
  delete result.tags
  delete result.tagMode
  return result
}
