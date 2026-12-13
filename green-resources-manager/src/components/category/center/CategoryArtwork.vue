<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useThemePack } from '../../../composables/themeAssets/useThemeAssets'
import { resolveCategoryCardArtwork } from '../../../utils/categoryCardArtwork'
import CategoryGlyph from './CategoryGlyph.vue'
const props = defineProps<{ type: string; icon: string; fallbackSize?: number }>()
const theme = useThemePack()
const source = computed(() => resolveCategoryCardArtwork(props.type, theme.value, { matchedOnly: true, icon: props.icon }))
const image = ref<HTMLImageElement | null>(null)
const failed = ref(false)
watch(source, () => { failed.value = false }, { flush: 'sync' })
function onError(event: Event) {
  if (event.currentTarget === image.value) failed.value = true
}
</script>
<template>
  <img v-if="source && !failed" :key="source" ref="image" class="category-artwork" :src="source" alt="" aria-hidden="true"
    loading="lazy" decoding="async" draggable="false" @error="onError" />
  <CategoryGlyph v-else :name="icon" :size="fallbackSize ?? 28" decorative />
</template>
<style scoped>
.category-artwork { display: block; width: 100%; height: 100%; object-fit: contain; pointer-events: none; }
</style>
