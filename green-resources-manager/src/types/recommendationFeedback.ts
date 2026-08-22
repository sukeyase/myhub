/**
 * 推荐本地反馈数据模型（Phase 19 Round 3，设计报告 v11 §14）
 */
export interface RecommendationFeedbackStore {
  version: 1
  /** 最大 200，FIFO，使用完整 engine entityKey */
  dismissedEntityKeys: string[]
  /** tag canonical → penalty [0, 0.99]，最大 50 键 */
  reducedTags: Record<string, number>
  updatedAt: string
}

export type FeedbackLoadResult =
  | { ok: true; store: RecommendationFeedbackStore }
  | { ok: false; code: 'STORAGE_ERROR' }

export type FeedbackMutationResult =
  | { ok: true }
  | { ok: false; code: 'STORAGE_ERROR' | 'INVALID_INPUT' }
