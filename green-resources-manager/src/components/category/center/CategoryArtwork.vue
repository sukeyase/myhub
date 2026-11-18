<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useThemePack } from '../../../composables/themeAssets/useThemeAssets'
import { resolveCategoryCardArtwork } from '../../../utils/categoryCardArtwork'
import CategoryGlyph from './CategoryGlyph.vue'
const props = defineProps<{ type: string; icon: string; fallbackSize?: number }>()
const theme = useThemePack()
const source = computed(() => resolveCategoryCardArtwork(props.type, theme.value, { matchedOnly: true }))
const failed = ref(false)
watch(source, () => { failed.value = false })
</script>
<template>
  <img v-if="source && !failed" class="category-artwork" :src="source" alt="" aria-hidden="true"
    loading="lazy" decoding="async" draggable="false" @error="failed = true" />
  <CategoryGlyph v-else :name="icon" :size="fallbackSize ?? 28" decorative />
</template>
<style scoped>
.category-artwork { display: block; width: 100%; height: 100%; object-fit: contain; pointer-events: none; }
</style>
