/**
 * 推荐本地反馈服务（Phase 19 Round 3，设计报告 v11 §14）
 *
 * 单一 TX 所有者：read-modify-write，写入成功才更新内存。
 * 失败语义：JSON 损坏回退空 store；STORAGE_ERROR 安全降级；
 * 写入失败不更新内存、不修改 hits、不刷新。
 */
import type { RecommendationFeedbackStore, FeedbackLoadResult, FeedbackMutationResult } from '../types/recommendationFeedback'
import { canonicalKey } from '../utils/tagCanonical'

const KEY = 'grm-recommendation-feedback'
const MAX_DISMISSED = 200
const MAX_REDUCED_TAGS = 50

function createEmptyFeedbackStore(): RecommendationFeedbackStore {
  return { version: 1, dismissedEntityKeys: [], reducedTags: {}, updatedAt: new Date().toISOString() }
}

function isValidStore(v: unknown): v is RecommendationFeedbackStore {
  if (!v || typeof v !== 'object') return false
  const s = v as Record<string, unknown>
  if (s.version !== 1) return false
  if (!Array.isArray(s.dismissedEntityKeys)) return false
  if (typeof s.reducedTags !== 'object' || s.reducedTags === null) return false
  return true
}

function readStore(): FeedbackLoadResult {
  let raw: string | null
  try { raw = window.localStorage.getItem(KEY) } catch { return { ok: false, code: 'STORAGE_ERROR' } }
  if (raw === null) return { ok: true, store: createEmptyFeedbackStore() }

  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch { return fallbackToEmptyStore() }
  if (!isValidStore(parsed)) return fallbackToEmptyStore()
  return { ok: true, store: parsed }
}

function fallbackToEmptyStore(): FeedbackLoadResult {
  const empty = createEmptyFeedbackStore()
  const w = writeStore(empty)
  if (!w.ok) return { ok: false, code: 'STORAGE_ERROR' }
  return { ok: true, store: empty }
}

function writeStore(store: RecommendationFeedbackStore): FeedbackMutationResult {
  try { window.localStorage.setItem(KEY, JSON.stringify(store)); return { ok: true } }
  catch { return { ok: false, code: 'STORAGE_ERROR' } }
}

function applyDismiss(store: RecommendationFeedbackStore, entityKey: string): RecommendationFeedbackStore {
  const next = { ...store, dismissedEntityKeys: [...store.dismissedEntityKeys] }
  // 去重 + FIFO 200
  const idx = next.dismissedEntityKeys.indexOf(entityKey)
  if (idx >= 0) next.dismissedEntityKeys.splice(idx, 1)
  next.dismissedEntityKeys.push(entityKey)
  while (next.dismissedEntityKeys.length > MAX_DISMISSED) next.dismissedEntityKeys.shift()
  next.updatedAt = new Date().toISOString()
  return next
}

function applyReduce(store: RecommendationFeedbackStore, tag: string, penalty: number): RecommendationFeedbackStore {
  const next = { ...store, reducedTags: { ...store.reducedTags } }
  next.reducedTags[tag] = penalty
  // 上限 50 键：保留最近修改的
  const entries = Object.entries(next.reducedTags)
  if (entries.length > MAX_REDUCED_TAGS) {
    const keep = entries.slice(entries.length - MAX_REDUCED_TAGS)
    next.reducedTags = Object.fromEntries(keep)
  }
  next.updatedAt = new Date().toISOString()
  return next
}

export const feedbackService = {
  /** 读取当前反馈 store（用于传入 excludeEntityKeys/tagPenalties） */
  loadStore(): FeedbackLoadResult {
    return readStore()
  },

  /** 不感兴趣：dismiss entityKey */
  dismissEntityKey(entityKey: string): FeedbackMutationResult {
    const load = readStore()
    if (!load.ok) return { ok: false, code: 'STORAGE_ERROR' }
    const next = applyDismiss(load.store, entityKey)
    const w = writeStore(next)
    if (!w.ok) return { ok: false, code: 'STORAGE_ERROR' }
    return { ok: true }
  },

  /** 减少 Tag：penalty 默认 0.5 */
  reduceTag(tag: string, penalty: number = 0.5): FeedbackMutationResult {
    if (penalty < 0 || penalty > 0.99) return { ok: false, code: 'INVALID_INPUT' }
    const ck = canonicalKey(tag)
    if (!ck) return { ok: false, code: 'INVALID_INPUT' }
    const load = readStore()
    if (!load.ok) return { ok: false, code: 'STORAGE_ERROR' }
    const next = applyReduce(load.store, ck, penalty)
    const w = writeStore(next)
    if (!w.ok) return { ok: false, code: 'STORAGE_ERROR' }
    return { ok: true }
  },

  /** 清除所有反馈 */
  clearFeedback(): FeedbackMutationResult {
    const empty = createEmptyFeedbackStore()
    const w = writeStore(empty)
    if (!w.ok) return { ok: false, code: 'STORAGE_ERROR' }
    return { ok: true }
  },
}
