<template>
  <div
    ref="feed"
    class="resource-masonry-feed"
    :class="{ 'resource-masonry-feed--positioned': layout }"
    :style="feedStyle"
    role="list"
    :aria-label="label"
    data-view-mode="masonry"
  >
    <div
      v-for="(item, index) in items"
      :key="resolveKey(item, index)"
      class="resource-masonry-feed__item"
      :style="layout?.positions[index]"
      role="listitem"
    >
      <slot name="item" :item="item" :index="index" />
    </div>
  </div>
</template>

<script setup lang="ts" generic="T">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'

const COLUMN_GAP = 14
const ROW_GAP = 16
const TARGET_WIDTH = 220
const DEFAULT_MAX_COLUMNS = 6
const DEFAULT_MAX_FEED_WIDTH = DEFAULT_MAX_COLUMNS * 236 + (DEFAULT_MAX_COLUMNS - 1) * COLUMN_GAP

const props = withDefaults(defineProps<{
  items?: readonly T[]
  itemKey?: keyof T | ((item: T, index: number) => string | number)
  scale?: number
  label?: string
}>(), {
  items: () => [],
  scale: 100,
})

const feed = ref<HTMLElement | null>(null)
const availableWidth = ref(0)
const layout = shallowRef<{
  height: number
  positions: { insetInlineStart: string, top: string }[]
} | null>(null)

function resolveKey(item: T, index: number): string | number {
  if (typeof props.itemKey === 'function') return props.itemKey(item, index)
  const value = props.itemKey !== undefined ? item[props.itemKey] : undefined
  return typeof value === 'string' || typeof value === 'number' ? value : index
}

const tracks = computed(() => {
  const width = availableWidth.value
  if (width <= 340) return { count: 1, width }

  const scale = Number.isFinite(props.scale) && props.scale > 0 ? props.scale / 100 : 1
  const preferred = Math.round((width + COLUMN_GAP) / (TARGET_WIDTH * scale + COLUMN_GAP))
  const minimum = width >= 1200 && scale <= 1 ? 5 : width >= 860 && scale <= 1 ? 3 : 2
  const maximum = width < 680 ? 2 : width < 860 ? 3 : width < 1200 ? 4 : props.scale === 100 ? DEFAULT_MAX_COLUMNS : Infinity
  const count = Math.min(maximum, Math.max(minimum, preferred))
  return { count, width: (width - (count - 1) * COLUMN_GAP) / count }
})

const feedStyle = computed(() => ({
  '--masonry-columns': tracks.value.count,
  '--masonry-column-width': availableWidth.value ? `${tracks.value.width}px` : '100%',
  maxInlineSize: props.scale === 100 ? `${DEFAULT_MAX_FEED_WIDTH}px` : undefined,
  height: layout.value ? `${layout.value.height}px` : undefined,
}))

let observer: ResizeObserver | undefined
let resizeFrame: number | undefined
let pendingWidth: number | undefined
let pendingItemResize = false
const observedItems = new Set<Element>()

function measure() {
  if (!feed.value || !availableWidth.value) return

  const { count, width } = tracks.value
  const bottoms = Array<number>(count).fill(0)
  const positions = Array.from(feed.value.children, element => {
    // Taking the first minimum preserves source order for equal vertical positions.
    const top = Math.min(...bottoms)
    const column = bottoms.indexOf(top)
    bottoms[column] = top + element.getBoundingClientRect().height + ROW_GAP
    return {
      insetInlineStart: `${column * (width + COLUMN_GAP)}px`,
      top: `${top}px`,
    }
  })

  const height = Math.max(0, Math.max(...bottoms) - ROW_GAP)
  const previous = layout.value
  if (previous?.height === height && previous.positions.length === positions.length
    && positions.every((position, index) =>
      position.insetInlineStart === previous.positions[index].insetInlineStart
      && position.top === previous.positions[index].top)) return

  layout.value = { height, positions }
}

function syncItems() {
  if (!feed.value) return
  const current = new Set(Array.from(feed.value.children))
  for (const element of observedItems) {
    if (current.has(element)) continue
    observer?.unobserve(element)
    observedItems.delete(element)
  }
  for (const element of current) {
    if (observedItems.has(element)) continue
    observer?.observe(element)
    observedItems.add(element)
  }
  measure()
}

onMounted(() => {
  const element = feed.value
  if (!element || typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(entries => {
    const containerEntry = entries.find(entry => entry.target === element)
    if (containerEntry) pendingWidth = containerEntry.contentRect.width
    pendingItemResize ||= entries.some(entry => observedItems.has(entry.target))
    if (resizeFrame !== undefined) return
    if (!pendingItemResize && (pendingWidth ?? availableWidth.value) === availableWidth.value) return

    // The feed observes its own box. Apply layout changes outside observer delivery.
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = undefined
      const width = pendingWidth
      const itemResized = pendingItemResize
      pendingWidth = undefined
      pendingItemResize = false
      if (width !== undefined && width !== availableWidth.value) {
        availableWidth.value = width
        if (!width) layout.value = null
      } else if (itemResized) {
        measure()
      }
    })
  })
  observer.observe(element)
  syncItems()
  availableWidth.value = element.clientWidth
})

watch(tracks, () => {
  if (observer) measure()
}, { flush: 'post' })
watch(() => props.items.map(resolveKey), () => {
  if (observer) syncItems()
}, { flush: 'post' })
onBeforeUnmount(() => {
  observer?.disconnect()
  if (resizeFrame !== undefined) cancelAnimationFrame(resizeFrame)
  observedItems.clear()
})
</script>

<style scoped>
.resource-masonry-feed {
  position: relative;
  display: grid;
  grid-template-columns: repeat(var(--masonry-columns), minmax(0, 1fr));
  align-items: start;
  gap: 16px 14px;
  min-width: 0;
  inline-size: 100%;
  margin-inline: auto;
}

.resource-masonry-feed__item {
  min-width: 0;
  display: flow-root;
}

.resource-masonry-feed--positioned > .resource-masonry-feed__item {
  position: absolute;
  width: var(--masonry-column-width);
}

.resource-masonry-feed__item:focus-within,
.resource-masonry-feed__item:hover {
  z-index: 1;
}
</style>
