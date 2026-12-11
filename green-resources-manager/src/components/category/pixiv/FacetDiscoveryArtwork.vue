<script setup lang="ts">
import { ref, watch } from 'vue'
import MediaCardCover from '../../media-card/MediaCardCover.vue'
import { useCreatorAppearance } from '../../../composables/useCreatorAppearance'
import coverManager from '../../../utils/CoverManager'
import type { FacetResourceItem } from '../../../types/facets'

const props = defineProps<{ sample?: FacetResourceItem; customCoverPath?: string; initial?: string; creatorCanonical?: string }>()
const creator = useCreatorAppearance(() => props.creatorCanonical)
const { url: creatorUrl, position: creatorPosition } = creator
const source = ref('')
const resolving = ref(false)
watch([() => props.customCoverPath, () => props.sample?.coverPath, () => props.sample?.id], async ([custom, cover], _old, cleanup) => {
  let current = true
  cleanup(() => { current = false })
  source.value = ''
  resolving.value = Boolean(custom || cover)
  for (const path of [custom, cover]) {
    if (!path || /^(?:https?:|\/\/)/i.test(path) || !/\.(?:jpe?g|png|webp|avif|bmp)$/i.test(path)) continue
    try {
      const url = await coverManager.getCoverUrl(path)
      if (!current) return
      if (!url || /^(?:https?:|\/\/)/i.test(url)) continue
      source.value = url
      break
    } catch {
      // Try the representative resource cover when the custom file is unavailable.
    }
  }
  if (current) resolving.value = false
}, { immediate: true })
</script>

<template>
  <span class="facet-artwork" aria-hidden="true" data-testid="facet-artwork">
    <img v-if="creatorUrl" :key="creatorUrl" :src="creatorUrl" :style="{ objectPosition: creatorPosition }"
      alt="" loading="lazy" decoding="async" draggable="false" @error="creator.markFailed" />
    <MediaCardCover
      v-else-if="!resolving && (source || sample?.resourcePath)"
      tag="span"
      :source="source"
      :resource-path="sample?.resourcePath"
      :resource-type="sample?.resourceType"
      :storage-binding="sample?.storageBinding"
      :cover-key="sample ? sample.entityKind + ':' + sample.resourceType + ':' + sample.id : source"
      :manual-cover="Boolean(source)"
      :default-cover="true"
      :auto-preview-enabled="Boolean(sample?.resourcePath)"
      thumbnail-only
    >
      <template #default="{ coverKey, coverImageAttributes, handleCoverLoad, handleCoverError }">
        <img
          v-if="source"
          :key="coverKey"
          v-bind="coverImageAttributes"
          draggable="false"
          @load="event => handleCoverLoad(event, coverKey)"
          @error="event => { handleCoverError(event, coverKey); source = '' }"
        />
      </template>
    </MediaCardCover>
    <span v-else-if="initial" class="facet-artwork__initial">{{ initial }}</span>
  </span>
</template>

<style scoped>
.facet-artwork {
  display: block;
  overflow: hidden;
  background:
    radial-gradient(circle at 78% 20%, color-mix(in srgb, var(--color-primary) 36%, transparent) 0 16%, transparent 17%),
    linear-gradient(135deg, transparent 35%, color-mix(in srgb, var(--color-primary) 20%, transparent) 36% 61%, transparent 62%),
    var(--bg-card);
}
.facet-artwork__initial {
  display: grid;
  block-size: 100%;
  place-items: center;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
  color: var(--text-primary);
}
.facet-artwork:has(.facet-artwork__initial) {
  background: color-mix(in srgb, var(--color-primary) 12%, var(--bg-card));
}
.facet-artwork :deep(.media-image) { display: block; position: relative; height: 100%; width: 100%; background: transparent; border-radius: 0; }
.facet-artwork :deep(img) { display: block; height: 100%; width: 100%; object-fit: cover; }
</style>
