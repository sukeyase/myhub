<template>
  <div class="filter-container">
    <AppSegmentedControl
      :model-value="activeTab"
      :options="options"
      size="sm"
      pressed
      :aria-label="i18n.global.t('messages.center.filter')"
      @update:model-value="emit('update:activeTab', $event)"
    />

    <AppSearchField
      v-model="searchModel"
      class="search-container"
      input-class="search-input"
      leading-icon-class="search-icon"
      placeholder="搜索消息内容..."
      ariaLabel="搜索消息内容"
      clear-label="清空搜索内容"
      :show-clear="false"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import AppSegmentedControl from '../common/AppSegmentedControl.vue'
import i18n from '../../locales'
import AppSearchField from '../common/AppSearchField.vue'
import { resolveIconKey } from '../../utils/iconRegistry'

type MessageFilterTab = {
  type: string
  label: string
  icon: string
  count?: number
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

const options = computed(() => props.tabs.map(tab => ({
  value: tab.type,
  label: tab.label,
  icon: resolveIconKey(tab.icon),
  count: tab.count === undefined ? undefined : '(' + tab.count + ')',
  ariaLabel: tab.count === undefined ? tab.label : i18n.global.t('messages.center.filterOption', {
    label: tab.label,
    count: tab.count,
  }),
})))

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
