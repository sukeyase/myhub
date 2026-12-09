<template>
  <section v-if="viewMode === 'masonry'" class="resource-collection resource-library-collection">
    <ResourceCollectionGrid
      v-if="hasVisibleFolders"
      state="ready"
      view-mode="grid"
      :grid-template-columns="gridTemplateColumns"
      :gap="GAP"
      :padding="PADDING"
      :custom-style="customLayoutStyle"
      :style="resourceLibraryGridStyle"
      :single-column-on-mobile="singleColumnOnMobile"
      has-supplemental-content
    >
      <template #supplemental>
        <slot name="supplemental" />
      </template>
    </ResourceCollectionGrid>

    <div v-if="items.length" class="resource-library-collection__feed">
      <ResourceMasonryFeed :items="items" :item-key="itemKey" :scale="scale">
        <template #item="{ item, index }">
          <slot name="item" :item="item" :index="index" :view-mode="'masonry'" />
        </template>
      </ResourceMasonryFeed>
    </div>
  </section>

  <ResourceCollectionGrid
    v-else-if="viewMode === 'grid'"
    class="resource-library-collection"
    :items="items"
    :item-key="itemKey"
    state="ready"
    view-mode="grid"
    :grid-template-columns="gridTemplateColumns"
    :gap="GAP"
    :padding="PADDING"
    :custom-style="customLayoutStyle"
    :style="resourceLibraryGridStyle"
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
    class="resource-library-collection"
    :items="items"
    :item-key="itemKey"
    :gap="GAP"
    :padding="PADDING"
    :style="resourceLibraryListStyle"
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
import ResourceMasonryFeed from '../library-shell/ResourceMasonryFeed.vue'
import ResourceListView from './ResourceListView.vue'

const GAP = '20px'
const PADDING = '10px 20px'

const props = withDefaults(defineProps<{
  items?: T[]
  itemKey?: keyof T | ((item: T, index: number) => string | number)
  viewMode?: 'masonry' | 'grid' | 'list'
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

/** 保留现有 scale/min/max 计算，并为资源库表现增加 bounded track 上限。 */
const scaledWidth = computed(() => {
  let width = Math.round(props.baseWidth * (props.scale / 100))
  width = Math.max(width, props.minScaledWidth)
  if (props.maxScaledWidth !== undefined) width = Math.min(width, props.maxScaledWidth)
  return width
})

/**
 * Keep the existing scale/min/max preference, capped at 300px for gallery density.
 * It is a preferred minimum, not a fixed card width: the available rail can fit
 * two readable 180px cards before falling back to one, and tracks fill the rail.
 */
const trackWidth = computed(() => Math.min(scaledWidth.value, 300))

const gridTemplateColumns = computed(() => (
  `repeat(auto-fill, minmax(min(100%, ${trackWidth.value}px, max(180px, calc((100% - var(--resource-library-grid-gap, 20px)) / 2))), 1fr))`
))

const resourceLibraryGridStyle = computed<Record<string, string>>(() => ({
  '--resource-library-grid-template-columns': gridTemplateColumns.value,
  '--resource-library-track-width': `${trackWidth.value}px`,
}))

const resourceLibraryListStyle = computed<Record<string, string>>(() => ({
  '--resource-library-grid-template-columns': 'minmax(0, 1fr)',
}))
</script>

<style scoped>
.resource-library-collection__feed {
  padding: 10px 20px;
}

@media (max-width: 800px) {
  .resource-library-collection__feed {
    padding: var(--spacing-md, 0.75rem) var(--spacing-lg, 1rem);
  }
}
</style>
