<template>
  <section
    class="home-category-entries"
    :aria-label="$t('home.categoryEntries')"
    data-testid="home-category-entries"
  >
    <h2 class="home-category-entries__title">{{ $t('home.categoryEntries') }}</h2>

    <!-- 第23阶段 23A-09：加载态 -->
    <AppStateBlock
      v-if="loading"
      state="loading"
      :title="$t('home.categoryEntriesLoading')"
    />

    <!-- 第23阶段 23A-09：错误态（区域级 + 真实重试） -->
    <AppStateBlock
      v-else-if="status === 'error'"
      state="error"
      :title="$t('home.categoryEntriesLoadFailed')"
      :action-label="$t('home.retry')"
      @action="emitRetry"
    />

    <!-- 第23阶段 23A-09：空态（0 个可见分类） -->
    <AppStateBlock
      v-else-if="status === 'empty'"
      state="empty"
      :title="$t('home.noCategoryEntries')"
      illustration-semantic="folder"
    />

    <template v-else>
      <!-- 第23阶段 23A-09：计数接口失败/无效 → 非阻断提示 + 可重试（不显示虚假 0） -->
      <div v-if="countsUnknown" class="home-category-entries__counts-notice" role="status">
        <span class="home-category-entries__counts-notice-text">{{ $t('home.categoryCountsFailed') }}</span>
        <button
          type="button"
          class="home-category-entries__counts-retry"
          @click="emitRetry"
        >{{ $t('home.retry') }}</button>
      </div>

      <!-- 第23阶段 23A-09：紧凑分类入口（个人收藏馆；非 KPI 卡/非等尺寸大卡墙） -->
      <nav class="home-category-entries__list" :aria-label="$t('home.categoryEntries')">
        <button
          v-for="entry in entries"
          :key="entry.id"
          type="button"
          class="home-category-entry"
          :data-category-id="entry.id"
          :data-kind="entry.kind"
          :aria-label="entry.name"
          @click="emitSelect(entry)"
        >
          <AppIcon :name="entry.iconKey" decorative size="18" class="home-category-entry__icon" />
          <span class="home-category-entry__name" :title="entry.name">{{ entry.name }}</span>
          <span class="home-category-entry__count" :data-count-unknown="entry.count === null ? 'true' : 'false'">
            {{ entry.count === null ? $t('home.categoryCountUnknown') : entry.count }}
          </span>
        </button>
      </nav>
    </template>
  </section>
</template>

<script setup lang="ts">
import AppIcon from '../common/AppIcon.vue'
import AppStateBlock from '../common/AppStateBlock.vue'
import type { HomeCategoryEntry, HomeCategoryStatus } from '../../composables/useHomeCategoryEntries'

defineProps<{
  entries: readonly HomeCategoryEntry[]
  status: HomeCategoryStatus
  loading: boolean
  errorCode: string
  countsUnknown: boolean
}>()

const emit = defineEmits<{
  select: [entry: HomeCategoryEntry]
  retry: []
}>()

function emitSelect(entry: HomeCategoryEntry): void {
  emit('select', entry)
}

function emitRetry(): void {
  emit('retry')
}
</script>

<style scoped>
/* 第23阶段 23A-09：首页“主要分类入口”（紧凑分类入口，非 KPI/仪表盘/大卡墙）。
   复用既有设计令牌；保持首页内容轴与玻璃层级（内容面板档）。 */
.home-category-entries {
  margin-bottom: var(--spacing-3xl);
  border: 1px solid var(--workspace-glass-border, var(--border-color));
  padding: var(--spacing-xl);
  border-radius: var(--radius-lg);
  background: var(--workspace-glass-soft, var(--bg-card));
  box-shadow: var(--shadow-sm);
  min-width: 0;
}

.home-category-entries__title {
  margin: 0 0 var(--spacing-lg) 0;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
  line-height: 1.35;
  color: var(--text-primary);
}

/* 计数接口失败的非阻断提示条：保留分类可进入，数量不伪造 0；role="status" */
.home-category-entries__counts-notice {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  margin-bottom: var(--spacing-md);
  padding: var(--spacing-sm) var(--spacing-md);
  border-radius: var(--radius-md);
  background: var(--status-warning-soft);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}

.home-category-entries__counts-notice-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

.home-category-entries__counts-retry {
  flex: 0 0 auto;
  min-height: 44px;
  font-size: var(--font-size-compact);
  line-height: var(--line-height-base);
  padding: 2px var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.home-category-entries__counts-retry:hover {
  color: var(--color-primary);
  border-color: var(--color-primary);
}

.home-category-entries__counts-retry:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

/* 紧凑分类入口列表：wrap 布局的小芯片，不是大卡墙 */
.home-category-entries__list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-sm);
  min-width: 0;
}

.home-category-entry {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-sm);
  max-width: 100%;
  min-height: 44px;
  padding: var(--spacing-xs) var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-pill);
  background: var(--bg-card);
  color: var(--text-secondary);
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-base);
  cursor: pointer;
  transition:
    border-color var(--duration-fast) var(--ease-out),
    background-color var(--duration-fast) var(--ease-out),
    color var(--duration-fast) var(--ease-out);
}

.home-category-entry:hover:not(:disabled) {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.home-category-entry:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.home-category-entry__icon {
  flex-shrink: 0;
}

.home-category-entry__name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.home-category-entry__count {
  flex: 0 0 auto;
  padding: 0 var(--spacing-xs);
  border-radius: var(--radius-sm);
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-base);
  font-variant-numeric: tabular-nums;
}

/* 窄窗口：紧凑入口更小内距（保留四档响应式关系） */
@media (max-width: 800px) {
  .home-category-entries {
    padding: var(--spacing-lg);
  }
  .home-category-entry {
    padding: var(--spacing-xs) var(--spacing-sm);
  }
}
</style>
