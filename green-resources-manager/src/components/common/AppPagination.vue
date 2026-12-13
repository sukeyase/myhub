<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'

const props = withDefaults(defineProps<{
  currentPage: number
  totalPages: number
  pageSize: number
  totalItems: number
  itemType?: string
}>(), { itemType: '项目' })

const emit = defineEmits<{ 'page-change': [page: number] }>()

const pageDraft = ref<number | string>(props.currentPage)
const range = computed(() => {
  const offset = (props.currentPage - 1) * props.pageSize
  return {
    first: offset + 1,
    last: Math.min(offset + props.pageSize, props.totalItems),
  }
})

watch(() => props.currentPage, page => {
  pageDraft.value = page
})

function requestPage(page: number) {
  if (Number.isInteger(page) && page >= 1 && page <= props.totalPages) {
    emit('page-change', page)
  }
}

function jumpToPage() {
  if (typeof pageDraft.value === 'number') requestPage(pageDraft.value)
}
</script>

<template>
  <p v-if="totalPages === 1 && totalItems > 0" class="fun-pagination fun-pagination--summary">
    共 {{ totalItems }} 个{{ itemType }}
  </p>
  <nav v-else-if="totalPages > 1 && totalItems > 0" class="fun-pagination" aria-label="分页">
    <div class="fun-pagination__info">
      <span class="fun-pagination__info-text" aria-current="page">第 {{ currentPage }} 页，共 {{ totalPages }} 页</span>
      <span class="fun-pagination__info-range">
        显示第 {{ range.first }} - {{ range.last }} 个，共 {{ totalItems }} 个{{ itemType }}
      </span>
    </div>

    <div class="fun-pagination__controls">
      <button
        type="button"
        class="app-pagination-control fun-pagination__button fun-pagination__button--prev"
        :disabled="currentPage <= 1"
        @click="requestPage(currentPage - 1)"
      >
        <AppIcon name="chevron-left" decorative size="14" />
        上一页
      </button>

      <div class="fun-pagination__jump">
        <input
          v-model.number="pageDraft"
          type="number"
          min="1"
          :max="totalPages"
          step="1"
          aria-label="页码"
          placeholder="页码"
          class="app-pagination-control fun-pagination__jump-input"
          @keydown.enter.prevent
          @keyup.enter.prevent="jumpToPage"
        >
        <button type="button" class="app-pagination-control fun-pagination__jump-button" @click="jumpToPage">跳转</button>
      </div>

      <button
        type="button"
        class="app-pagination-control fun-pagination__button fun-pagination__button--next"
        :disabled="currentPage >= totalPages"
        @click="requestPage(currentPage + 1)"
      >
        下一页
        <AppIcon name="chevron-right" decorative size="14" />
      </button>
    </div>
  </nav>
</template>

<style scoped lang="scss">
.fun-pagination {
  min-width: 0;
  margin-block-end: var(--spacing-lg);
  padding: var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-tertiary);
}

.fun-pagination.fun-pagination--summary {
  margin-block-start: 0;
  padding-block: var(--spacing-xs, 4px);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.fun-pagination__info {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: baseline;
  gap: var(--spacing-2xs, 2px) var(--spacing-md);
  margin-block-end: var(--spacing-md);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.fun-pagination__info-range {
  color: var(--text-tertiary);
  font-size: var(--font-size-xs);
}

.fun-pagination__controls,
.fun-pagination__jump {
  display: flex;
  align-items: center;
  justify-content: center;
}

.fun-pagination__controls {
  flex-wrap: wrap;
  gap: var(--spacing-md);
}

.fun-pagination__jump {
  gap: var(--spacing-sm);
}

.app-pagination-control {
  box-sizing: border-box;
  min-height: var(--control-min-block-size, 2.75rem);
  padding: var(--control-padding-block) var(--control-padding-inline);
  border-radius: var(--radius-md);
  font-family: inherit;
  font-size: var(--control-font-size);
  line-height: var(--control-line-height);

  &:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
}

button.app-pagination-control {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-xs);
  cursor: pointer;
  white-space: nowrap;
  font-weight: var(--control-action-font-weight);
  transition: background-color var(--transition-base), color var(--transition-base), border-color var(--transition-base);
}

.fun-pagination__button {
  border: 1px solid transparent;
  background: var(--color-primary);
  color: var(--action-primary-fg);

  &:hover:not(:disabled) {
    background: var(--color-primary-hover);
  }

  &:disabled {
    background: var(--bg-secondary);
    color: var(--text-secondary);
    cursor: not-allowed;
  }
}

.fun-pagination__jump-input {
  width: 5rem;
  min-width: 0;
  padding-inline: var(--spacing-sm);
  border: 1px solid var(--border-color-input);
  background: var(--bg-input);
  color: var(--text-primary);
  text-align: center;

  &:focus {
    border-color: var(--color-primary);
  }
}

.fun-pagination__jump-button {
  border: 1px solid var(--border-color);
  background: var(--bg-secondary);
  color: var(--text-primary);

  &:hover {
    background: var(--color-primary);
    border-color: var(--color-primary);
    color: var(--action-primary-fg);
  }
}

@media (max-width: 768px) {
  .fun-pagination__info {
    justify-content: center;
    text-align: center;
  }

  .fun-pagination__controls {
    gap: var(--spacing-sm);
  }
}

@media (prefers-reduced-motion: reduce) {
  button.app-pagination-control {
    transition: none;
  }
}
</style>
