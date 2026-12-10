<template>
  <div class="search-resource-cover" :class="`search-resource-cover--${layout}`" :data-cover-layout="layout">
    <MediaCardCover
      :default-cover="defaultCover"
      :cover-key="coverKey"
      :source="coverSource"
      :alt="name"
      :resource-path="resourcePath"
      :resource-type="resourceType"
      :resource-id="disguiseMode ? '' : hit.resourceId"
      :storage-binding="storageBinding"
      :preview-revision="previewRevision"
      :manual-cover="manualCover"
      :auto-preview-enabled="!disguiseMode"
      :cover-icon="coverIcon"
    >
      <template #default="{ coverKey: renderKey, coverImageAttributes, handleCoverLoad, handleCoverError }">
        <img
          :key="renderKey"
          v-bind="coverImageAttributes"
          @load="event => handleCoverLoad(event, renderKey)"
          @error="event => handleCoverError(event, renderKey)"
        >
      </template>
    </MediaCardCover>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import MediaCardCover from '../media-card/MediaCardCover.vue'
import type { ResourceSearchHit } from '../../types/search'
import { normalizeResourceType } from '../../utils/resourceReference'
import { resolveCover, themeAssetToUrl } from '../../utils/themeRuntime'
import { resolveIconKey } from '../../utils/iconRegistry'
import { getThemePack } from '../../composables/themeAssets/useThemeAssets'
import { useResolvedCoverSource } from '../../composables/useResolvedCoverSource'

const props = withDefaults(defineProps<{
  hit: ResourceSearchHit
  disguiseMode?: boolean
  layout?: 'list' | 'gallery'
}>(), {
  layout: 'list',
})

function unwrapField(value: unknown): unknown {
  const seen = new Set<object>()
  let current = value
  while (current && typeof current === 'object' && !Array.isArray(current) && 'value' in current) {
    if (seen.has(current)) return undefined
    seen.add(current)
    current = (current as { value?: unknown }).value
  }
  return current
}

function stringField(key: string): string {
  const value = unwrapField(props.hit.resourcePayload?.[key])
  return typeof value === 'string' ? value.trim() : ''
}

const resourceType = computed(() => normalizeResourceType(props.hit.resourceType) || props.hit.resourceType)
const name = computed(() => props.hit.name || '')
const resourcePath = computed(() => stringField('resourcePath'))
const storageBinding = computed(() => {
  const value = unwrapField(props.hit.resourcePayload?.storageBinding)
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
})
const manualCoverPath = computed(() => {
  for (const key of ['coverPath', 'image', 'cover', 'thumbnail', 'favicon']) {
    const value = stringField(key)
    if (value) return value
  }
  return ''
})
const themeCoverSource = computed(() => {
  const path = resolveCover(resourceType.value, { themeId: getThemePack() })
  return themeAssetToUrl(path) || ''
})
const resolvedManualCover = useResolvedCoverSource(
  () => props.disguiseMode ? '' : manualCoverPath.value,
  { ownerKey: () => `${props.hit.resourceType}::${props.hit.resourceId}::${props.disguiseMode ? 'disguised' : 'normal'}` },
)
const defaultCover = computed(() => !manualCoverPath.value)
const manualCover = computed(() => Boolean(manualCoverPath.value))
const previewRevision = computed(() => {
  const revision = stringField('updatedAt') || stringField('addedDate')
  return revision
})
const coverSource = computed(() => {
  if (props.disguiseMode || !manualCoverPath.value) return themeCoverSource.value
  return resolvedManualCover.url.value || themeCoverSource.value
})
const coverKey = computed(() => `${props.hit.resourceType}::${props.hit.resourceId}`)
const coverIcon = computed(() => resolveIconKey(resourceType.value))
</script>

<style scoped>
.search-resource-cover {
  position: relative;
  display: block;
  box-sizing: border-box;
  overflow: hidden;
  border-radius: var(--radius-md, 8px);
  background: var(--media-card-cover-surface, var(--bg-tertiary));
}

.search-resource-cover--list {
  flex: 0 0 64px;
  width: 64px;
  height: 48px;
}

.search-resource-cover--gallery {
  flex: 0 0 auto;
  align-self: stretch;
  width: 100%;
  height: auto;
  aspect-ratio: 16 / 9;
  border-radius: 0;
}

.search-resource-cover :deep(.media-image) {
  position: relative;
  display: block;
  flex: 0 0 auto;
  width: 64px;
  height: 48px;
  min-height: 48px;
  overflow: hidden;
  isolation: isolate;
  border-radius: inherit;
  background: var(--media-card-cover-surface, var(--bg-tertiary));
}

.search-resource-cover--gallery :deep(.media-image) {
  width: 100%;
  height: 100%;
  min-height: 0;
  aspect-ratio: 16 / 9;
}

.search-resource-cover :deep(.media-image > img),
.search-resource-cover :deep(.media-auto-preview-image) {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  object-position: center;
  background: var(--media-card-cover-surface, var(--bg-tertiary));
}

.search-resource-cover :deep(.media-format-plate) {
  position: absolute;
  inset: 0;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  gap: 4px;
  overflow: hidden;
  border-radius: inherit;
  color: var(--text-primary);
  background:
    radial-gradient(circle at 50% 38%, color-mix(in srgb, var(--media-format-color) 13%, transparent), transparent 58%),
    color-mix(in srgb, var(--bg-tertiary) 74%, var(--bg-card) 26%);
  pointer-events: none;
}

.search-resource-cover :deep(.media-format-plate--text) {
  display: grid;
  place-items: center;
  gap: 0;
  padding: 4px;
  background: transparent;
}

.search-resource-cover :deep(.media-format-plate__page) {
  position: relative;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  padding: 5px;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--media-format-color) 18%, var(--border-color));
  border-radius: 4px;
  background: color-mix(in srgb, var(--bg-tertiary) 92%, var(--bg-card) 8%);
}

.search-resource-cover :deep(.media-format-plate__excerpt) {
  display: -webkit-box;
  flex: 0 1 auto;
  max-height: 5.2em;
  min-height: 0;
  margin: 0;
  padding-inline-start: 5px;
  overflow: hidden;
  border-inline-start: 1px solid color-mix(in srgb, var(--text-tertiary) 28%, transparent);
  color: var(--text-secondary);
  font-family: var(--font-family-reading, Georgia, "Times New Roman", serif);
  font-size: clamp(0.5625rem, 0.72vw, 0.75rem);
  line-height: 1.3;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
}

.search-resource-cover--list :deep(.media-format-plate__excerpt) { -webkit-line-clamp: 1; }

.search-resource-cover :deep(.media-format-plate__icon) {
  display: grid;
  place-items: center;
  width: clamp(22px, 18%, 48px);
  height: clamp(22px, 42%, 64px);
  color: var(--text-secondary);
  line-height: 0;
}

.search-resource-cover :deep(.media-format-plate__icon > img),
.search-resource-cover :deep(.media-format-plate__icon > svg) {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.search-resource-cover :deep(.media-format-plate__badge) {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 16px;
  max-width: calc(100% - 8px);
  box-sizing: border-box;
  padding: 2px 6px;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--media-format-color) 34%, var(--border-color));
  border-radius: 999px;
  color: var(--text-primary);
  background: color-mix(in srgb, var(--media-format-color) 13%, transparent);
  font-family: var(--font-family-mono, Consolas, monospace);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  font-weight: 650;
  line-height: 1.2;
  text-overflow: ellipsis;
  text-transform: uppercase;
  white-space: nowrap;
}

.search-resource-cover :deep(.media-format-plate__file) {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  min-width: 0;
  gap: 2px;
}

.search-resource-cover :deep(.media-format-plate--archive) { --media-format-color: var(--warning-color, #a66b18); }
.search-resource-cover :deep(.media-format-plate--executable) { --media-format-color: var(--danger-color, #b42318); }
.search-resource-cover :deep(.media-format-plate--document) { --media-format-color: var(--color-primary, #3976cf); }
.search-resource-cover :deep(.media-format-plate--media) { --media-format-color: var(--success-color, #2f855a); }
.search-resource-cover :deep(.media-format-plate--code) { --media-format-color: var(--accent-color, var(--color-accent, #3976cf)); }
.search-resource-cover :deep(.media-format-plate--data) { --media-format-color: var(--text-secondary); }

.search-resource-cover :deep(.media-format-plate__file--folded) {
  position: relative;
  width: min(100% - 8px, 56px);
  height: min(100% - 6px, 68px);
  box-sizing: border-box;
  border: 1px solid color-mix(in srgb, var(--media-format-color) 22%, var(--border-color));
  border-radius: 4px 8px 4px 4px;
  background: color-mix(in srgb, var(--media-format-color) 10%, var(--bg-card));
}
</style>
