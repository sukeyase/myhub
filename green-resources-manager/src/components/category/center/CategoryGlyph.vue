<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from '../../common/AppIcon.vue'
import { resolveIconSize } from '../../../utils/iconRegistry'
import { categoryGlyphKey, categoryGlyphPaths } from './categoryGlyphs'

defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<{
  name?: string | number
  size?: string | number
  label?: string
  decorative?: boolean
}>(), { name: '', size: 24, label: '', decorative: false })
const key = computed(() => categoryGlyphKey(props.name))
const paths = computed(() => categoryGlyphPaths(key.value))
const size = computed(() => resolveIconSize(props.size))
const hidden = computed(() => props.decorative || !props.label)
</script>

<template>
  <svg v-if="paths" class="category-glyph" :data-icon-key="key"
    viewBox="0 0 24 24" :width="size" :height="size"
    fill="none" stroke="currentColor" stroke-width="1.8"
    stroke-linecap="round" stroke-linejoin="round" focusable="false"
    :aria-hidden="hidden ? 'true' : undefined"
    :role="hidden ? undefined : 'img'" :aria-label="hidden ? undefined : label">
    <path v-for="(path, index) in paths" :key="index" :d="path" />
  </svg>
  <!-- Explicit custom non-category symbols keep their original semantics. -->
  <AppIcon v-else :name="key" :size="size" :label="label" :decorative="hidden" />
</template>

<style scoped>
.category-glyph { display: block; flex-shrink: 0; }
</style>
