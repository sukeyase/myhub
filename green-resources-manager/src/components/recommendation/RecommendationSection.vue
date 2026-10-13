<template>
  <!-- 关闭语义：完全隐藏（v-if="!disabled"），不显示关闭占位（设计报告 §5） -->
  <section v-if="!disabled" class="recommendation-section" :data-layout="layout">
    <div class="rec-header">
      <h2 class="rec-title">{{ $t('recommendation.generalRecommendation') }}</h2>
      <div class="rec-header-actions">
        <button v-if="feedbackEnabled" type="button" class="rec-clear" @click="showClearConfirm = true">
          {{ $t('recommendation.clearFeedback') }}
        </button>
        <div v-if="showClearConfirm" class="rec-confirm-overlay" @click.self="showClearConfirm = false">
          <div class="rec-confirm-box">
            <p>{{ $t('recommendation.clearFeedbackConfirm') }}</p>
            <div class="rec-confirm-actions">
              <button type="button" class="rec-confirm-cancel" @click="showClearConfirm = false">{{ $t('common.cancel') }}</button>
              <button type="button" class="rec-confirm-ok" @click="showClearConfirm = false; $emit('clearFeedback')">{{ $t('common.confirm') }}</button>
            </div>
          </div>
        </div>
        <button type="button" class="rec-refresh" @click="$emit('refresh')">
          {{ $t('recommendation.refresh') }}
        </button>
      </div>
    </div>

    <!-- loading（首次请求未返回）：limit 个 skeleton 占位 -->
    <div v-if="loading && hits.length === 0" class="rec-grid" data-test="recommendation-loading">
      <div v-for="i in skeletonCount" :key="`skeleton-${i}`" class="rec-skeleton"></div>
    </div>

    <!-- error：脱敏文案 + retry 按钮（error 已是四语言脱敏文案） -->
    <div v-else-if="errorCode" class="rec-state" data-test="recommendation-error">
      <p class="rec-state-text">{{ error }}</p>
      <button type="button" class="rec-retry" @click="$emit('refresh')">
        {{ $t('recommendation.refresh') }}
      </button>
    </div>

    <!-- empty -->
    <div v-else-if="hits.length === 0" class="rec-state" data-test="recommendation-empty">
      <p class="rec-state-text">{{ $t('recommendation.empty') }}</p>
    </div>

    <!-- 命中列表 -->
    <div v-else class="rec-grid">
      <RecommendationCard
        v-for="hit in hits"
        :key="hit.entityKey"
        :hit="hit"
        :layout="layout"
        :feedback-enabled="feedbackEnabled"
        @select="$emit('select', $event)"
        @dismiss="$emit('dismiss', $event)"
        @reduce-tag="$emit('reduceTag', $event)"
      />
    </div>
  </section>
</template>

<script lang="ts">
import type { RecommendationErrorCode, RecommendationHit } from '../../types/recommendation'
import RecommendationCard from './RecommendationCard.vue'

type RecommendationLayout = 'gallery' | 'context'

export default {
  name: 'RecommendationSection',
  components: { RecommendationCard },
  props: {
    /** 可选纯呈现布局；既有调用默认保持 gallery。 */
    layout: {
      type: String as () => RecommendationLayout,
      default: 'gallery',
    },
    hits: {
      type: Array as () => RecommendationHit[],
      default: () => [],
    },
    loading: {
      type: Boolean,
      default: false,
    },
    /** true = 区域完全隐藏 */
    disabled: {
      type: Boolean,
      default: false,
    },
    /** 四语言脱敏错误文案（errorCode 非空时显示 + retry） */
    error: {
      type: String,
      default: null,
    },
    errorCode: {
      type: String as () => RecommendationErrorCode | null,
      default: null,
    },
    /** loading skeleton 数量（查询 limit） */
    limit: {
      type: Number,
      default: 10,
    },
    /** Round 1 恒为 false（反馈按钮 Round 3 接入） */
    feedbackEnabled: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['refresh', 'select', 'dismiss', 'reduceTag', 'clearFeedback'],
  data() {
    return { showClearConfirm: false }
  },
  computed: {
    skeletonCount(): number {
      return Math.min(Math.max(this.limit, 1), 50)
    },
  },
}
</script>

<style scoped>
.recommendation-section {
  margin-bottom: 3rem;
  background: white;
  border-radius: 8px;
  padding: 1.5rem;
  box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
}

.rec-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 1.5rem;
}

.rec-title {
  font-size: var(--font-size-md);
  font-weight: 600;
  line-height: 1.35;
  margin: 0;
  color: #333;
}

.rec-header-actions { display: flex; align-items: center; gap: 8px; }
.rec-clear {
  background: #fff; color: #94a3b8; border: 1px solid #e2e8f0;
  padding: 0.4rem 0.8rem; border-radius: 6px; font-size: var(--font-size-base); line-height: var(--line-height-base); cursor: pointer;
}
.rec-clear:hover { color: #ef4444; border-color: #ef4444; }
.rec-refresh {
  background: #2563eb;
  color: white;
  border: none;
  padding: 0.5rem 1rem;
  border-radius: 6px;
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  cursor: pointer;
  transition: background 0.2s;
}

.rec-refresh:hover {
  background: #1d4ed8;
}

.rec-grid {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 1rem;
}

.rec-skeleton {
  aspect-ratio: 4 / 5;
  border-radius: 10px;
  background: linear-gradient(100deg, #f1f5f9 40%, #e2e8f0 50%, #f1f5f9 60%);
  background-size: 200% 100%;
  animation: rec-shimmer 1.2s ease-in-out infinite;
}

@keyframes rec-shimmer {
  from { background-position: 200% 0; }
  to { background-position: -200% 0; }
}

.rec-state {
  text-align: center;
  padding: 2.5rem 1rem;
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  color: #94a3b8;
}

.rec-state-text {
  margin: 0 0 0.75rem;
}

.rec-retry {
  background: #fff;
  color: #2563eb;
  border: 1px solid #2563eb;
  padding: 0.4rem 1rem;
  border-radius: 6px;
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  cursor: pointer;
}

.rec-retry:hover {
  background: rgba(37, 99, 235, 0.06);
}

.rec-confirm-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.3); display: flex; align-items: center; justify-content: center; z-index: 1000; }
.rec-confirm-box { background: #fff; border-radius: 10px; padding: 24px; max-width: 360px; box-shadow: 0 4px 24px rgba(0,0,0,0.15); }
.rec-confirm-box p { margin: 0 0 16px; font-size: var(--font-size-base); line-height: var(--line-height-base); color: #0f172a; }
.rec-confirm-actions { display: flex; gap: 8px; justify-content: flex-end; }
.rec-confirm-actions button { font-size: var(--font-size-base); line-height: var(--line-height-base); }
.rec-confirm-cancel { background: #f1f5f9; border: 1px solid #e2e8f0; color: #475569; padding: 6px 16px; border-radius: 6px; cursor: pointer; }
.rec-confirm-ok { background: #ef4444; border: none; color: #fff; padding: 6px 16px; border-radius: 6px; cursor: pointer; }

@media (max-width: 1200px) {
  .rec-grid {
    grid-template-columns: repeat(3, 1fr);
  }
}

@media (max-width: 768px) {
  .rec-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}

/* The narrow context rail keeps the same frozen typography roles as the gallery. */
.recommendation-section[data-layout='context'] {
  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  margin: 0;
  padding: var(--spacing-sm) 0 0;
  border: 0;
  border-top: 1px solid var(--border-color);
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

.recommendation-section[data-layout='context'] .rec-header {
  min-width: 0;
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-start;
  gap: var(--spacing-xs);
  margin-bottom: var(--spacing-sm);
}

.recommendation-section[data-layout='context'] .rec-title {
  width: 100%;
  min-width: 0;
  color: var(--text-primary);
  font-size: var(--font-size-md);
  line-height: 1.35;
  overflow-wrap: anywhere;
  text-align: start;
}

.recommendation-section[data-layout='context'] .rec-header-actions {
  display: flex;
  width: 100%;
  min-width: 0;
  flex-wrap: wrap;
  justify-content: flex-start;
  gap: var(--spacing-xs);
}

.recommendation-section[data-layout='context'] .rec-header-actions > button,
.recommendation-section[data-layout='context'] .rec-retry {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  min-height: 2rem;
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  color: var(--text-secondary);
  font: inherit;
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  text-align: center;
  white-space: normal;
  overflow-wrap: anywhere;
}

.recommendation-section[data-layout='context'] .rec-header-actions > .rec-clear,
.recommendation-section[data-layout='context'] .rec-retry {
  background: var(--bg-card);
}

.recommendation-section[data-layout='context'] .rec-header-actions > .rec-refresh {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--text-primary);
}

.recommendation-section[data-layout='context'] .rec-header-actions > button:hover,
.recommendation-section[data-layout='context'] .rec-retry:hover {
  border-color: var(--color-primary);
  background: var(--bg-page);
  color: var(--text-primary);
}

.recommendation-section[data-layout='context'] .rec-grid {
  grid-template-columns: minmax(0, 1fr);
  gap: var(--spacing-sm);
  width: 100%;
  min-width: 0;
}

.recommendation-section[data-layout='context'] .rec-skeleton {
  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  aspect-ratio: 16 / 9;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: linear-gradient(100deg, var(--bg-page) 40%, var(--bg-card) 50%, var(--bg-page) 60%);
}

.recommendation-section[data-layout='context'] .rec-state {
  min-width: 0;
  padding: var(--spacing-xs) 0;
  color: var(--text-secondary);
  text-align: start;
  overflow-wrap: anywhere;
}

.recommendation-section[data-layout='context'] .rec-state-text {
  overflow-wrap: anywhere;
}

.recommendation-section[data-layout='context'] .rec-confirm-actions {
  flex-wrap: wrap;
}

.recommendation-section[data-layout='context'] .rec-confirm-actions button {
  min-width: 0;
  min-height: 2rem;
  padding: var(--spacing-xs) var(--spacing-sm);
  border-radius: var(--radius-md);
  font: inherit;
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  white-space: normal;
  overflow-wrap: anywhere;
}

.recommendation-section[data-layout='context'] button:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
</style>
