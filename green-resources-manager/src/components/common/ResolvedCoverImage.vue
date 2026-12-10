<template>
  <img
    v-if="imageUrl"
    :key="imageKey"
    :style="{ objectPosition: position }"
    :src="imageUrl"
    :alt="alt"
    :class="imageClass"
    :data-cover-revision="imageKey"
    @error="markBroken"
  />
  <slot v-else name="fallback" />
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useResolvedCoverSource } from '../../composables/useResolvedCoverSource'

import { coverObjectPosition, useCoverOverride, type CoverTarget } from '../../composables/useCoverOverride'

const props = withDefaults(defineProps<{
  source: string
  overrideTarget?: CoverTarget | null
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
const coverOverride = useCoverOverride(() => props.overrideTarget)
const brokenOverride = ref('')
const override = computed(() => coverOverride.value?.coverUrl === brokenOverride.value ? null : coverOverride.value)
const position = computed(() => coverObjectPosition(override.value))
const imageKey = computed(() => override.value?.coverUrl || String(resolved.revision.value))
const broken = ref(false)
const imageUrl = computed(() => override.value?.coverUrl || (broken.value ? '' : resolved.url.value))

watch(
  () => [props.source, props.ownerKey],
  () => { broken.value = false },
  { flush: 'sync' },
)

function markBroken(event: Event): void {
  const image = event.currentTarget
  if (!(image instanceof HTMLImageElement)) return
  if (image.getAttribute('data-cover-revision') !== imageKey.value) return
  if (override.value) brokenOverride.value = override.value.coverUrl
  else broken.value = true
}
</script>
