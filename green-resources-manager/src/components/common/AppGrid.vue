<template>
  <div class="fun-grid" :class="layoutClasses" :style="layoutStyle">
    <slot />
  </div>
</template>

<script setup lang="ts">
import { computed, type CSSProperties } from 'vue'

type Length = number | string
type Alignment = 'start' | 'end' | 'center' | 'stretch'

const props = withDefaults(defineProps<{
  mode?: 'auto-fill' | 'auto-fit' | 'fixed'
  columns?: number
  minWidth?: Length
  maxWidth?: string
  scale?: number
  baseWidth?: number
  minScaledWidth?: number
  maxScaledWidth?: number
  singleColumnOnMobile?: boolean
  gap?: Length
  rowGap?: Length
  columnGap?: Length
  padding?: Length
  justifyItems?: Alignment
  alignItems?: Alignment
  customStyle?: Record<string, string>
}>(), {
  mode: 'auto-fill',
  minWidth: 200,
  maxWidth: '1fr',
  minScaledWidth: 100,
  singleColumnOnMobile: true,
  gap: 'var(--spacing-md, 16px)',
  justifyItems: 'stretch',
  alignItems: 'stretch'
})

function cssLength(value: Length) {
  return typeof value === 'number' ? `${value}px` : value
}

const tracks = computed(() => {
  const { mode, columns, minWidth, maxWidth, scale, baseWidth, minScaledWidth, maxScaledWidth } = props
  if (mode === 'fixed') {
    return columns === undefined ? undefined : `repeat(${columns}, 1fr)`
  }

  const minimum = scale !== undefined && baseWidth !== undefined
    ? Math.min(maxScaledWidth ?? Infinity, Math.max(minScaledWidth, Math.round(baseWidth * (scale / 100))))
    : minWidth

  return `repeat(${mode}, minmax(${cssLength(minimum)}, ${maxWidth}))`
})

const layoutClasses = computed(() => {
  const { mode, columns, singleColumnOnMobile } = props
  return [
    mode !== 'fixed' && `fun-grid--${mode}`,
    mode === 'fixed' && columns && ['fun-grid--fixed', `fun-grid--columns-${columns}`],
    singleColumnOnMobile && 'fun-grid--responsive'
  ]
})

const layoutStyle = computed<CSSProperties>(() => {
  const { gap, rowGap, columnGap, padding, justifyItems, alignItems, customStyle } = props
  const style: CSSProperties = { gridTemplateColumns: tracks.value }

  // Omit absent longhands so applying them cannot clear a side of the gap shorthand.
  if (rowGap === undefined) style.gap = cssLength(gap)
  else style.rowGap = cssLength(rowGap)
  if (columnGap !== undefined) style.columnGap = cssLength(columnGap)
  if (padding !== undefined) style.padding = cssLength(padding)
  if (justifyItems !== 'stretch') style.justifyItems = justifyItems
  if (alignItems !== 'stretch') style.alignItems = alignItems

  return Object.assign(style, customStyle)
})
</script>

<style scoped>
.fun-grid {
  display: grid;
  width: 100%;
}

@media (max-width: 767px) {
  .fun-grid.fun-grid--responsive {
    grid-template-columns: 1fr !important;
  }
}
</style>
