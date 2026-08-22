<template>
  <section class="resource-collection" :aria-label="ariaLabel || undefined">
    <slot name="toolbar" :view-mode="viewMode" />

    <slot v-if="state === 'loading'" name="loading">
      <AppStateBlock state="loading" :title="loadingTitle" :description="loadingDescription" />
    </slot>
    <slot v-else-if="state === 'error'" name="error" :retry="retry">
      <AppStateBlock
        state="error"
        :title="errorTitle"
        :description="errorDescription"
        :action-label="retryLabel"
        @action="retry"
      />
    </slot>
    <slot v-else-if="state === 'empty' || items.length === 0" name="empty">
      <AppStateBlock state="empty" :title="emptyTitle" :description="emptyDescription" />
    </slot>

    <div
      v-else
      class="resource-collection__items"
      :class="`resource-collection__items--${viewMode}`"
      role="list"
      :data-view-mode="viewMode"
    >
      <div
        v-for="(item, index) in items"
        :key="resolveKey(item, index)"
        class="resource-collection__item"
        role="listitem"
      >
        <slot name="item" :item="item" :index="index" :view-mode="viewMode" />
      </div>
    </div>
  </section>
</template>

<script setup lang="ts" generic="T extends Record<string, unknown>">
import AppStateBlock from '../common/AppStateBlock.vue'

type CollectionState = 'ready' | 'loading' | 'empty' | 'error'
type ViewMode = 'grid' | 'list'

const props = withDefaults(defineProps<{
  items?: T[]
  viewMode?: ViewMode
  state?: CollectionState
  itemKey?: keyof T | ((item: T, index: number) => string | number)
  ariaLabel?: string
  loadingTitle?: string
  loadingDescription?: string
  emptyTitle?: string
  emptyDescription?: string
  errorTitle?: string
  errorDescription?: string
  retryLabel?: string
}>(), {
  items: () => [],
  viewMode: 'grid',
  state: 'ready',
  ariaLabel: '',
  loadingTitle: 'Loading resources',
  loadingDescription: '',
  emptyTitle: 'No resources yet',
  emptyDescription: '',
  errorTitle: 'Unable to load resources',
  errorDescription: '',
  retryLabel: 'Retry',
})

const emit = defineEmits<{ retry: [] }>()

function retry() {
  emit('retry')
}

function resolveKey(item: T, index: number): string | number {
  if (typeof props.itemKey === 'function') return props.itemKey(item, index)
  if (props.itemKey) {
    const value = item[props.itemKey]
    if (typeof value === 'string' || typeof value === 'number') return value
  }
  return index
}
</script>

<style src="../../styles/components/library-shell.scss" lang="scss"></style>
