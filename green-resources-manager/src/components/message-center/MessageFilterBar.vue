<template>
  <div class="filter-container">
    <div class="filter-tabs" role="group" aria-label="按消息类型筛选">
      <button
        v-for="tab in tabs"
        :key="tab.type"
        :class="['tab-btn', { active: activeTab === tab.type }]"
        type="button"
        :aria-pressed="activeTab === tab.type"
        :aria-label="`${tab.label}（${tab.count}）`"
        @click="emit('update:activeTab', tab.type)"
      >
        <span class="tab-icon">
          <AppIcon :name="resolveIconKey(tab.icon)" decorative size="16" />
        </span>
        <span class="tab-label-count">
          <span class="tab-label">{{ tab.label }}</span>
          <span class="tab-count">({{ tab.count }})</span>
        </span>
      </button>
    </div>

    <AppSearchField
      v-model="searchModel"
      class="search-container"
      input-class="search-input"
      leading-icon-class="search-icon"
      placeholder="搜索消息内容..."
      aria-label="搜索消息内容"
      clear-label="清空搜索内容"
      :show-clear="false"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from '../common/AppIcon.vue'
import AppSearchField from '../common/AppSearchField.vue'
import { resolveIconKey } from '../../utils/iconRegistry'

type MessageFilterTab = {
  type: string
  label: string
  icon: string
  count: number
}

const props = defineProps<{
  tabs: MessageFilterTab[]
  activeTab: string
  searchQuery: string
}>()

const emit = defineEmits<{
  (event: 'update:activeTab', value: string): void
  (event: 'update:searchQuery', value: string): void
}>()

const searchModel = computed({
  get: () => props.searchQuery,
  set: (value: string) => emit('update:searchQuery', value),
})
</script>

<style scoped>
.filter-container {
  box-sizing: border-box;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
  padding: var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-xl);
  background: var(--bg-secondary);
  color: var(--text-primary);
  font-family: var(--font-family-base);
}

.filter-tabs {
  box-sizing: border-box;
  display: flex;
  flex: 0 1 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
  max-width: 100%;
}

.tab-btn {
  box-sizing: border-box;
  display: inline-flex;
  flex-grow: 0;
  flex-shrink: 0;
  flex-basis: auto;
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
  max-width: 100%;
  min-height: 2.75rem;
  padding: var(--spacing-sm) var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  background: var(--bg-primary);
  color: var(--text-secondary);
  cursor: pointer;
  font-family: inherit;
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
  white-space: nowrap;
}

.tab-btn:hover:not(.active) {
  background: var(--bg-tertiary);
  color: var(--text-primary);
}

.tab-btn.active {
  border-color: var(--accent-color);
  background: var(--accent-color);
  color: var(--action-accent-fg);
}

.tab-btn:focus-visible {
  outline: 2px solid var(--accent-color);
  outline-offset: 2px;
}

.tab-icon {
  display: inline-flex;
  flex: 0 0 auto;
}

.tab-label-count {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-xs);
  min-width: 0;
  max-width: 100%;
  white-space: nowrap;
}

.tab-label {
  display: inline-block;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tab-count {
  flex: 0 0 auto;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.tab-btn.active .tab-count {
  color: inherit;
  opacity: 0.85;
}

.filter-container > .search-container {
  flex-grow: 1;
  flex-shrink: 1;
  flex-basis: 18rem;
  min-width: min(100%, 18rem);
}

:global([data-theme="b"][data-color-scheme="light"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .filter-container),
:global([data-theme="b"][data-color-scheme="dark"] .message-center-view > .message-reading-surface[data-reading-surface="module"] .filter-container) {
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
}
</style>
