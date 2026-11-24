<template>
  <img
    v-if="imageUrl"
    :key="resolved.revision.value"
    :src="imageUrl"
    :alt="alt"
    :class="imageClass"
    :data-cover-revision="resolved.revision.value"
    @error="markBroken"
  />
  <slot v-else name="fallback" />
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useResolvedCoverSource } from '../../composables/useResolvedCoverSource'

const props = withDefaults(defineProps<{
  source: string
  ownerKey: unknown
  alt?: string
  imageClass?: string
}>(), {
  alt: '',
  imageClass: '',
})

const resolved = useResolvedCoverSource(
  () => props.source,
  { ownerKey: () => props.ownerKey },
)
const broken = ref(false)
const imageUrl = computed(() => broken.value ? '' : resolved.url.value)

watch(
  () => [props.source, props.ownerKey],
  () => { broken.value = false },
  { flush: 'sync' },
)

function markBroken(event: Event): void {
  const image = event.currentTarget
  if (!(image instanceof HTMLImageElement)) return
  if (image.getAttribute('data-cover-revision') !== String(resolved.revision.value)) return
  broken.value = true
}
</script>
