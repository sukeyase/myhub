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
    <slot v-else-if="state === 'empty' || !hasReadyContent" name="empty">
      <AppStateBlock state="empty" :title="emptyTitle" :description="emptyDescription" />
    </slot>

    <div
      v-else
      class="resource-collection__items"
      :class="itemsClasses"
      :style="itemsStyle"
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
      <slot name="supplemental" />
    </div>
  </section>
</template>

<script setup lang="ts" generic="T">
import { computed } from 'vue'
import AppStateBlock from '../common/AppStateBlock.vue'

type CollectionState = 'ready' | 'loading' | 'empty' | 'error'
type ViewMode = 'grid' | 'list'
type MaybeNumber = number | string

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
  gridTemplateColumns?: string
  gap?: MaybeNumber
  padding?: MaybeNumber
  customStyle?: Record<string, string>
  singleColumnOnMobile?: boolean
  hasSupplementalContent?: boolean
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
  gridTemplateColumns: undefined,
  gap: undefined,
  padding: undefined,
  customStyle: undefined,
  singleColumnOnMobile: false,
  hasSupplementalContent: false,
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

/** 唯一 ready-content 判定：资源项或 supplemental 有其一即视为有可见内容。 */
const hasReadyContent = computed(() => props.items.length > 0 || props.hasSupplementalContent)

const itemsClasses = computed(() => {
  const classes: string[] = [`resource-collection__items--${props.viewMode}`]
  if (props.singleColumnOnMobile) classes.push('resource-collection__items--responsive')
  return classes
})

const itemsStyle = computed<Record<string, string>>(() => {
  const styles: Record<string, string> = {}
  if (props.gridTemplateColumns) styles.gridTemplateColumns = props.gridTemplateColumns
  if (props.gap !== undefined) styles.gap = typeof props.gap === 'number' ? `${props.gap}px` : props.gap
  if (props.padding !== undefined) styles.padding = typeof props.padding === 'number' ? `${props.padding}px` : props.padding
  if (props.customStyle) Object.assign(styles, props.customStyle)
  return styles
})
</script>

<style src="../../styles/components/library-shell.scss" lang="scss"></style>
