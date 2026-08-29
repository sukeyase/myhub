<template>
  <ResourceCollectionGrid
    v-if="viewMode === 'grid'"
    :items="items"
    :item-key="itemKey"
    state="ready"
    view-mode="grid"
    :grid-template-columns="gridTemplateColumns"
    :gap="GAP"
    :padding="PADDING"
    :custom-style="customLayoutStyle"
    :single-column-on-mobile="singleColumnOnMobile"
    :has-supplemental-content="hasVisibleFolders"
  >
    <template #item="{ item, index }">
      <slot name="item" :item="item" :index="index" :view-mode="'grid'" />
    </template>
    <template #supplemental>
      <slot name="supplemental" />
    </template>
  </ResourceCollectionGrid>

  <ResourceListView
    v-else
    :items="items"
    :item-key="itemKey"
    :gap="GAP"
    :padding="PADDING"
  >
    <template #item="{ item, index }">
      <slot name="item" :item="item" :index="index" :view-mode="'list'" />
    </template>
    <template #supplemental>
      <slot name="supplemental" />
    </template>
  </ResourceListView>
</template>

<script setup lang="ts" generic="T">
import { computed } from 'vue'
import ResourceCollectionGrid from '../library-shell/ResourceCollectionGrid.vue'
import ResourceListView from './ResourceListView.vue'

const GAP = '20px'
const PADDING = '10px 20px'

const props = withDefaults(defineProps<{
  items?: T[]
  itemKey?: keyof T | ((item: T, index: number) => string | number)
  viewMode?: 'grid' | 'list'
  hasVisibleFolders?: boolean
  scale?: number
  baseWidth?: number
  minScaledWidth?: number
  maxScaledWidth?: number
  customLayoutStyle?: Record<string, string>
  singleColumnOnMobile?: boolean
}>(), {
  items: () => [],
  viewMode: 'grid',
  hasVisibleFolders: false,
  scale: 100,
  baseWidth: 400,
  minScaledWidth: 100,
  maxScaledWidth: undefined,
  customLayoutStyle: undefined,
  singleColumnOnMobile: true,
})

/** 与 FunGrid 等价的缩放列宽计算。 */
const scaledWidth = computed(() => {
  let width = Math.round(props.baseWidth * (props.scale / 100))
  width = Math.max(width, props.minScaledWidth)
  if (props.maxScaledWidth !== undefined) width = Math.min(width, props.maxScaledWidth)
  return width
})

const gridTemplateColumns = computed(() => `repeat(auto-fill, minmax(${scaledWidth.value}px, 1fr))`)
</script>
