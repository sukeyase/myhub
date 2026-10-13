/**
 * 第 20 阶段 Round 3 — Novel 阅读字段消毒（safePick 协议 + 逐字段规则，v7 §九）
 *
 * safePick 规则（写死）：
 * - 使用 getOwnPropertyDescriptors + Reflect.ownKeys
 * - 只接受可枚举、自有 data property（accessor 拒绝且不调用 getter）
 * - 原型只允许 Object.prototype 或 null
 * - symbol 拒绝；`__proto__`/`prototype`/`constructor` 等危险键拒绝
 * - 嵌套递归执行同样规则
 * - 限制深度、键数、字符串长度和数组长度
 */

import type { TextEncoding, TextFileFingerprint, NovelReadingState } from '../types/textReading'

/** 受支持编码白名单（Round 1 + auto） */
export const SUPPORTED_READING_ENCODINGS: readonly string[] = [
  'utf-8',
  'utf-16le',
  'utf-16be',
  'gb18030',
  'big5',
  'shift_jis',
  'auto',
]

/** 危险键黑名单 */
const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

/** safePick 限制（写死） */
export const SAFEPICK_LIMITS = {
  maxDepth: 6,
  maxKeys: 64,
  maxStringLength: 10000,
  maxArrayLength: 500,
} as const

export interface SafePickOptions {
  maxDepth?: number
  maxKeys?: number
  maxStringLength?: number
  maxArrayLength?: number
}

/**
 * 安全克隆：只接受可枚举自有 data property，递归嵌套。
 * accessor / symbol / 危险键 / 非 Object.prototype 原型全部拒绝。
 * 遇到不安全项直接丢弃该键（不抛错），保证调用方拿到干净对象。
 */
export function safePick(value: unknown, options: SafePickOptions = {}, depth = 0): unknown {
  const maxDepth = options.maxDepth ?? SAFEPICK_LIMITS.maxDepth
  const maxKeys = options.maxKeys ?? SAFEPICK_LIMITS.maxKeys
  const maxStringLength = options.maxStringLength ?? SAFEPICK_LIMITS.maxStringLength
  const maxArrayLength = options.maxArrayLength ?? SAFEPICK_LIMITS.maxArrayLength

  if (value === null || value === undefined) return value
  if (depth > maxDepth) return undefined

  if (typeof value === 'string') {
    return value.length > maxStringLength ? value.slice(0, maxStringLength) : value
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value

  if (Array.isArray(value)) {
    const out: unknown[] = []
    for (let i = 0; i < Math.min(value.length, maxArrayLength); i++) {
      const picked = safePick(value[i], options, depth + 1)
      out.push(picked === undefined ? null : picked)
    }
    return out
  }

  if (typeof value === 'object') {
    // 原型检查：只允许 Object.prototype 或 null
    const proto = Object.getPrototypeOf(value)
    if (proto !== null && proto !== Object.prototype) return undefined

    const descriptors = Object.getOwnPropertyDescriptors(value)
    const out: Record<string, unknown> = {}
    let count = 0
    for (const key of Reflect.ownKeys(value)) {
      if (count >= maxKeys) break
      if (typeof key !== 'string') continue // symbol 拒绝
      if (DANGEROUS_KEYS.has(key)) continue
      const desc = descriptors[key]
      if (!desc) continue
      // 只接受可枚举自有 data property
      if (!desc.enumerable) continue
      if (!('value' in desc)) continue // accessor 拒绝（不调用 getter）
      const picked = safePick(desc.value, options, depth + 1)
      if (picked !== undefined) {
        out[key] = picked
        count += 1
      }
    }
    return out
  }

  return undefined
}

/** 数值字段上限（设计规定，写死） */
export const NUMERIC_FIELD_LIMITS: Record<string, number> = {
  readProgress: 100,
  currentPage: 100000000,
  currentChapter: 100000000,
  readTime: 1000000000,
  totalWords: 1000000000,
  totalChars: 1000000000,
}

/** 阅读状态 6 数值字段白名单 */
const NUMERIC_KEYS = new Set(Object.keys(NUMERIC_FIELD_LIMITS))

/** 编码白名单回退 auto */
export function sanitizeEncoding(value: unknown): string {
  if (typeof value === 'string' && SUPPORTED_READING_ENCODINGS.includes(value)) return value
  return 'auto'
}

/** 数值字段消毒：有限非负整数，超上限截断；非法回退 0 */
export function sanitizeNumericField(key: string, value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0
  const limit = NUMERIC_FIELD_LIMITS[key]
  if (limit !== undefined && value > limit) return limit
  return Math.floor(value)
}

/** fingerprint 消毒：严格 {size, mtimeMs} 或 null（精确值，不截断） */
export function sanitizeTextFileFingerprint(value: unknown): TextFileFingerprint | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'object' || Array.isArray(value)) return null
  const picked = safePick(value) as Record<string, unknown> | null
  if (!picked) return null
  const keys = Object.keys(picked)
  if (keys.length !== 2 || !('size' in picked) || !('mtimeMs' in picked)) return null
  const size = typeof picked.size === 'number' && Number.isFinite(picked.size) && picked.size >= 0 ? picked.size : 0
  const mtimeMs = typeof picked.mtimeMs === 'number' && Number.isFinite(picked.mtimeMs) && picked.mtimeMs >= 0 ? picked.mtimeMs : 0
  return { size, mtimeMs }
}

/**
 * 完整阅读状态消毒（恰好 8 键）。
 * 非法值安全回退：数值→0、encoding→'auto'、fingerprint→null。
 */
export function sanitizeNovelReadingState(value: unknown): NovelReadingState {
  const src = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const out: NovelReadingState = {
    readProgress: sanitizeNumericField('readProgress', src.readProgress),
    currentPage: sanitizeNumericField('currentPage', src.currentPage),
    currentChapter: sanitizeNumericField('currentChapter', src.currentChapter),
    readTime: sanitizeNumericField('readTime', src.readTime),
    totalWords: sanitizeNumericField('totalWords', src.totalWords),
    totalChars: sanitizeNumericField('totalChars', src.totalChars),
    encoding: sanitizeEncoding(src.encoding) as TextEncoding,
    textFileFingerprint: sanitizeTextFileFingerprint(src.textFileFingerprint),
  }
  return out
}

/** 从 novel 资源 jsonData 中提取完整阅读状态（缺失字段安全回退） */
export function extractReadingStateFromNovel(jsonData: unknown): NovelReadingState {
  return sanitizeNovelReadingState(jsonData)
}

/**
 * 阅读状态 patch 消毒：只接受 6 数值字段（客户端不得提交 encoding/fingerprint）。
 * 非数值字段 / 非法键直接忽略。
 */
export function sanitizeReadingPatch(patch: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) return out
  const picked = safePick(patch) as Record<string, unknown> | null
  if (!picked) return out
  for (const key of Object.keys(picked)) {
    if (NUMERIC_KEYS.has(key)) {
      out[key] = sanitizeNumericField(key, picked[key])
    }
  }
  return out
}
