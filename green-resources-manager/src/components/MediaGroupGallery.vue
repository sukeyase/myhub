<template>
  <section class="mg-gallery" :aria-label="t('collections.detailGallery')">
    <header v-if="!hideHeaderTitle" class="mg-gallery__header">
      <h3>{{ t('collections.detailGallery') }}</h3>
      <span>{{ t('collections.galleryMemberCount', { count: total }) }}</span>
    </header>
    <div class="mg-gallery__toolbar">
      <div class="mg-gallery__filters" role="group" :aria-label="t('collections.galleryFilters')">
        <button
          v-for="filter in filters"
          :key="filter.id"
          type="button"
          :aria-pressed="activeFilter === filter.id"
          @click="activeFilter = filter.id"
        >{{ t(filter.label) }}</button>
      </div>
      <div class="mg-gallery__filters mg-gallery__fit" role="group" :aria-label="t('collections.galleryFit')">
        <button type="button" :aria-pressed="!contain" @click="contain = false">{{ t('collections.galleryFill') }}</button>
        <button type="button" :aria-pressed="contain" @click="contain = true">{{ t('collections.galleryContain') }}</button>
      </div>
    </div>
    <div class="mg-gallery__grid" :class="{ 'mg-gallery__grid--contain': contain }">
      <article v-for="member in visibleMembers" :key="member.memberId" class="mg-gallery__tile">
        <button
          type="button"
          class="mg-gallery__open"
          :disabled="!canOpenMember(member)"
          :aria-label="`${memberName(member) || t('collections.unavailable')} · ${getResourceTypeLabel(resourceType(member))}`"
          @click="openMember(member)"
        >
          <span class="mg-gallery__thumbnail">
            <MediaCardCover
              :default-cover="!coverSources[member.memberId] && !previewPath(member)"
              :cover-key="member.memberId"
              :source="coverSources[member.memberId] || ''"
              :alt="memberName(member)"
              :resource-path="previewPath(member)"
              :resource-type="resourceType(member)"
              :resource-id="member.resource?.id"
              :storage-binding="storageBinding(member)"
              :manual-cover="Boolean(coverCandidate(member))"
              :auto-preview-enabled="!disguiseMode && Boolean(previewPath(member))"
              :fallback-enabled="false"
              :cover-icon="member.kind === 'video' ? 'video' : member.kind === 'album' ? 'manga' : 'single-image'"
            >
              <template #default="{ coverKey, coverImageAttributes, handleCoverLoad, handleCoverError }">
                <img
                  :key="coverKey"
                  v-bind="coverImageAttributes"
                  @load="event => handleCoverLoad(event, coverKey)"
                  @error="event => handleCoverError(event, coverKey)"
                />
              </template>
            </MediaCardCover>
            <img
              v-if="member.kind === 'gif' && !disguiseMode && activeGifMemberId === member.memberId && activeGifSource"
              class="mg-gallery__inline-gif"
              :src="activeGifSource"
              alt=""
            />
          </span>
          <span class="mg-gallery__caption">
            <span class="mg-gallery__name">{{ memberName(member) || t('collections.unavailable') }}</span>
            <span class="mg-gallery__metadata">
              <span class="mg-gallery__type">
                {{ getResourceTypeLabel(resourceType(member)) }}
                <template v-if="member.kind === 'album' && albumPages[member.memberId]?.length">
                  · {{ t('collections.albumCompactPageCount', { count: albumPages[member.memberId].length }) }}
                </template>
                <template v-else-if="member.format"> · {{ member.format }}</template>
              </span>
              <span v-if="availabilityLabel(member)" class="mg-gallery__availability">{{ availabilityLabel(member) }}</span>
            </span>
          </span>
        </button>
        <div class="mg-gallery__overlays">
          <button
            v-if="groupId && !disguiseMode && canOpenCoverStudio() && isCoverMember(member)"
            type="button" class="mg-gallery__cover-action" title="设为本包封面"
            aria-label="设为本包封面" :disabled="settingGroupCover" @click="setGroupCover(member)"
          ><AppIcon name="manga" decorative size="14" /></button>
          <span v-if="coverFeedback?.memberId === member.memberId" class="mg-gallery__cover-feedback" role="status">{{ coverFeedback.text }}</span>
          <template v-if="member.kind === 'gif' && !disguiseMode">
            <span class="mg-gallery__gif-badge" aria-hidden="true">GIF</span>
            <button
              type="button"
              class="mg-gallery__gif-toggle"
              :disabled="gifBusy || !canOpenMember(member)"
              :aria-label="activeGifMemberId === member.memberId ? t('collections.pauseInline') : t('collections.playInline')"
              @click="emit('toggle-gif', member)"
            >
              <span aria-hidden="true" :class="activeGifMemberId === member.memberId ? 'mg-gallery__pause-icon' : 'mg-gallery__play-icon'" />
            </button>
          </template>
          <button
            v-if="member.kind === 'album' && !disguiseMode"
            type="button"
            class="mg-gallery__album-toggle"
            :disabled="!canOpenMember(member)"
            :aria-expanded="expandedAlbumMemberId === member.memberId"
            :aria-label="expandedAlbumMemberId === member.memberId ? t('collections.hideAlbumPages') : t('collections.showAlbumPages')"
            @click="toggleAlbum(member, $event)"
          >
            <span class="mg-gallery__album-label">
              <template v-if="albumPages[member.memberId]?.length">{{ t('collections.albumCompactPageCount', { count: albumPages[member.memberId].length }) }} · </template>{{ t(expandedAlbumMemberId === member.memberId ? 'collections.albumCollapse' : 'collections.albumExpand') }}
            </span>
          </button>
        </div>
      </article>
    </div>
    <section v-if="expandedAlbum" class="mg-gallery__album-tray" :aria-label="memberName(expandedAlbum)">
      <header class="mg-gallery__album-header">
        <h4>{{ memberName(expandedAlbum) }}</h4>
        <button ref="albumCloseButton" type="button" class="mg-gallery__album-close" @click="closeAlbum">{{ t('common.close') }}</button>
      </header>
      <p v-if="!expandedPages" class="mg-gallery__state" role="status">{{ t('collections.galleryLoading') }}</p>
      <p v-else-if="!expandedPages.length" class="mg-gallery__state">{{ t('collections.unavailable') }}</p>
      <div v-else class="mg-gallery__album-pages">
        <button v-for="(path, index) in expandedPages" :key="index" type="button" :aria-label="t('collections.memberPageCount', { current: index + 1, total: expandedPages.length })" @click="emit('open-album-page', { member: expandedAlbum, index })">
          <img :src="albumPageUrl(path)" alt="" loading="lazy" />
        </button>
      </div>
    </section>
    <button v-if="hasMore" type="button" class="mg-gallery__load-more" :disabled="loadingMore" @click="emit('load-more')">
      {{ loadingMore ? t('collections.galleryLoading') : t('collections.loadMore') }}
    </button>
    <p v-if="error" class="mg-gallery__error" role="alert">{{ error }}</p>
    <p v-else-if="loading && members.length === 0" class="mg-gallery__state" role="status">{{ t('collections.galleryLoading') }}</p>
    <p v-else-if="members.length === 0" class="mg-gallery__state">{{ t('collections.unavailable') }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from './common/AppIcon.vue'
import type { CoverStudioAPI } from '../types/coverStudio'
import i18n from '../locales'
import MediaCardCover from './media-card/MediaCardCover.vue'
import { localCoverUrl } from '../utils/localCoverUrl'
import { canOpenCoverStudio } from '../composables/useCoverOverride'
import { isDisguiseModeEnabled } from '../utils/disguiseMode'
import coverManager from '../utils/CoverManager.ts'
import type { MediaGroupGalleryReadMember } from '../types/MediaGroup'

const props = defineProps<{
  groupId?: string
  members: MediaGroupGalleryReadMember[]
  total: number
  loading: boolean
  loadingMore: boolean
  hasMore: boolean
  error: string
  activeGifMemberId: string | null
  activeGifSource: string
  gifBusy: boolean
  albumPages: Record<string, string[]>
  expandedAlbumMemberId?: string | null
  hideHeaderTitle?: boolean
}>()
const emit = defineEmits<{
  'load-more': []
  'open-image': [member: MediaGroupGalleryReadMember]
  'play-video': [member: MediaGroupGalleryReadMember]
  'toggle-gif': [member: MediaGroupGalleryReadMember]
  'toggle-album': [member: MediaGroupGalleryReadMember]
  'open-album-page': [input: { member: MediaGroupGalleryReadMember; index: number }]
  'stop-gif': []
}>()
const t = i18n.global.t as (key: string, params?: Record<string, unknown>) => string
const activeFilter = ref<'all' | 'image' | 'gif' | 'video'>('all')
const contain = ref(false)
const albumCloseButton = ref<HTMLButtonElement | null>(null)
let albumTrigger: HTMLButtonElement | null = null
const disguiseMode = ref(isDisguiseModeEnabled())
const settingGroupCover = ref(false)
const coverFeedback = ref<{ memberId: string; text: string } | null>(null)
function isCoverMember(member: MediaGroupGalleryReadMember): boolean {
  return Boolean(member.resource?.id && canOpenMember(member) && (member.kind === 'still' || member.kind === 'album'))
}
async function setGroupCover(member: MediaGroupGalleryReadMember): Promise<void> {
  const groupId = props.groupId
  const resource = member.resource
  if (!groupId || !resource || !isCoverMember(member) || isDisguiseModeEnabled() || settingGroupCover.value) return
  settingGroupCover.value = true
  coverFeedback.value = null
  let ok = false
  try {
    const api = window.electronAPI as Partial<CoverStudioAPI> | undefined
    const result = await api?.coverStudioSaveFromMember?.(
      { targetKind: 'media_group', targetType: '', targetId: groupId },
      { resourceType: resource.resourceType, resourceId: resource.id },
      { focalX: 50, focalY: 18 },
    )
    ok = result?.ok === true
  } catch {
    ok = false
  } finally {
    settingGroupCover.value = false
    if (props.groupId === groupId && !isDisguiseModeEnabled()) {
      coverFeedback.value = { memberId: member.memberId, text: ok ? '已设为本包封面' : '无法设置封面' }
    }
  }
}
const coverSources = ref<Record<string, string>>({})
let coverGeneration = 0
const filters = [
  { id: 'all', label: 'collections.allMedia' },
  { id: 'image', label: 'collections.images' },
  { id: 'gif', label: 'collections.gifs' },
  { id: 'video', label: 'collections.videos' },
] as const

const visibleMembers = computed(() => props.members.filter(member => {
  if (activeFilter.value === 'all') return true
  if (activeFilter.value === 'image') return member.kind === 'still' || member.kind === 'album'
  return member.kind === activeFilter.value
}))
watch(() => props.members[0]?.memberId, () => { activeFilter.value = 'all' })

const expandedAlbum = computed(() => disguiseMode.value ? undefined : visibleMembers.value.find(member => member.memberId === props.expandedAlbumMemberId))
const expandedPages = computed(() => expandedAlbum.value ? props.albumPages[expandedAlbum.value.memberId] : undefined)

async function toggleAlbum(member: MediaGroupGalleryReadMember, event: MouseEvent): Promise<void> {
  albumTrigger = event.currentTarget as HTMLButtonElement
  emit('toggle-album', member)
  await nextTick()
  if (expandedAlbum.value?.memberId === member.memberId) albumCloseButton.value?.focus()
}
function closeAlbum(): void {
  if (!expandedAlbum.value) return
  emit('toggle-album', expandedAlbum.value)
}
watch(expandedAlbum, (album, previous) => {
  if (!album && previous && albumTrigger?.isConnected && albumCloseButton.value === document.activeElement) albumTrigger.focus()
}, { flush: 'pre' })

function resource(member: MediaGroupGalleryReadMember): Record<string, unknown> {
  return member.resource ?? {}
}
function resourceType(member: MediaGroupGalleryReadMember): string {
  return typeof resource(member).resourceType === 'string' ? String(resource(member).resourceType) : ''
}
function memberName(member: MediaGroupGalleryReadMember): string {
  return typeof resource(member).name === 'string' ? String(resource(member).name) : ''
}
function albumPageUrl(path: string): string {
  return path.startsWith('archive://') ? path : localCoverUrl(path)
}
function storageBinding(member: MediaGroupGalleryReadMember): Record<string, unknown> | null {
  const value = resource(member).storageBinding
  return value && typeof value === 'object' ? value as Record<string, unknown> : null
}
function previewPath(member: MediaGroupGalleryReadMember): string {
  const value = resource(member).resourcePath
  return typeof value === 'string' ? value : ''
}
function canOpenMember(member: MediaGroupGalleryReadMember): boolean {
  return Boolean(previewPath(member)) && ['still', 'gif', 'album', 'video'].includes(member.kind)
}
function openMember(member: MediaGroupGalleryReadMember): void {
  if (!canOpenMember(member)) return
  if (member.kind === 'video') emit('play-video', member)
  else emit('open-image', member)
}
function coverCandidate(member: MediaGroupGalleryReadMember): string {
  if (disguiseMode.value) return ''
  const row = resource(member)
  const candidate = typeof row.coverPath === 'string' ? row.coverPath.trim() : ''
  const resourcePath = typeof row.resourcePath === 'string' ? row.resourcePath.trim() : ''
  // Nonmanual stills resolve from resourcePath + storageBinding in the
  // viewport-gated MediaCardCover preview channel. Never use the raw path.
  // Original GIF/video files also never become thumbnail <img> sources.
  if (!candidate || candidate === resourcePath || /\.(?:gif|mp4|mkv|mov|avi|webm|wmv)(?:$|[?#])/i.test(candidate)) return ''
  return candidate
}
async function resolveCoverSources(): Promise<void> {
  const generation = ++coverGeneration
  coverSources.value = {}
  if (disguiseMode.value) return
  const candidates = props.members.map(member => ({ id: member.memberId, source: coverCandidate(member) }))
    .filter((item): item is { id: string; source: string } => Boolean(item.source))
  let cursor = 0
  const workers = Array.from({ length: Math.min(6, candidates.length) }, async () => {
    while (cursor < candidates.length) {
      const item = candidates[cursor++]
      if (!item) continue
      let resolved = ''
      try { resolved = await coverManager.getCoverUrl(item.source) } catch { resolved = '' }
      if (generation !== coverGeneration || disguiseMode.value) return
      if (resolved) coverSources.value = { ...coverSources.value, [item.id]: resolved }
    }
  })
  await Promise.all(workers)
}
function getResourceTypeLabel(type: string): string {
  if (!type) return t('collections.unavailable')
  const normalized = type.toLowerCase()
  const key = normalized === 'manga' || normalized === 'image' ? 'images' : normalized === 'singleimage' || normalized === 'single-image' ? 'singleImage' : normalized
  return t(`collections.resourceType.${key}`)
}
function availabilityLabel(member: MediaGroupGalleryReadMember): string {
  if (member.availability === 'missing') return t('collections.availabilityMissing')
  if (member.availability === 'drive-offline') return t('collections.availabilityDriveOffline')
  return ''
}
function syncDisguiseMode(): void {
  disguiseMode.value = isDisguiseModeEnabled()
  if (disguiseMode.value) emit('stop-gif')
  void resolveCoverSources()
}
watch(() => props.members.map(member => `${member.memberId}:${coverCandidate(member)}`).join('\u0000'), () => void resolveCoverSources(), { immediate: true })
onMounted(() => {
  if (typeof window.addEventListener === 'function') window.addEventListener('disguise-mode-changed', syncDisguiseMode)
})
onBeforeUnmount(() => {
  coverGeneration += 1
  if (typeof window.removeEventListener === 'function') window.removeEventListener('disguise-mode-changed', syncDisguiseMode)
})
</script>

<style scoped>
.mg-gallery { display: flex; flex-direction: column; gap: var(--spacing-sm, .5rem); min-width: 0; }
.mg-gallery__header, .mg-gallery__toolbar, .mg-gallery__album-header { display: flex; align-items: center; justify-content: space-between; gap: .75rem; }
.mg-gallery__header h3, .mg-gallery__album-header h4 { margin: 0; font-size: var(--font-size-card-title, 15px); font-weight: 600; }
.mg-gallery__header > span, .mg-gallery__state { color: var(--text-tertiary); font-size: var(--font-size-sm, 12px); }
.mg-gallery__toolbar { flex-wrap: wrap; }
.mg-gallery__filters { display: flex; flex-wrap: wrap; gap: .4rem; }
.mg-gallery__fit { margin-inline-start: auto; }
.mg-gallery__filters button, .mg-gallery__album-close {
  box-sizing: border-box;
  min-height: 30px;
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: color-mix(in srgb, var(--text-primary) 5%, transparent);
  color: var(--text-secondary);
  font-size: var(--font-size-sm, 12px);
  font-weight: 400;
  white-space: nowrap;
  cursor: pointer;
}
.mg-gallery__filters button[aria-pressed="true"] {
  border-color: var(--color-primary, var(--accent-color, #6e9ef8));
  background: color-mix(in srgb, var(--color-primary, #6e9ef8) 12%, var(--bg-card));
  color: var(--text-primary);
  font-weight: 600;
}
.mg-gallery__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); gap: var(--spacing-sm, .5rem); min-width: 0; }
.mg-gallery__tile { position: relative; min-width: 0; padding: 0; overflow: hidden; border-radius: 12px; background: var(--bg-card); box-shadow: 0 2px 8px rgb(0 0 0 / .08); }
.mg-gallery__open { position: relative; display: flex; width: 100%; min-width: 0; flex-direction: column; align-items: stretch; padding: 0; border: 0; background: transparent; color: var(--text-primary); text-align: start; cursor: pointer; }
.mg-gallery__thumbnail, .mg-gallery__overlays { display: block; position: relative; width: 100%; aspect-ratio: 3 / 4; }
.mg-gallery__thumbnail { isolation: isolate; overflow: hidden; background: color-mix(in srgb, var(--text-primary) 4.5%, var(--bg-card)); }
.mg-gallery__thumbnail :deep(.media-image) { width: 100%; height: 100%; border-radius: 0; background: transparent; }
.mg-gallery__thumbnail :deep(.media-image > img), .mg-gallery__inline-gif {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 18%;
}
.mg-gallery__grid--contain :deep(.media-image > img), .mg-gallery__grid--contain .mg-gallery__inline-gif { object-fit: contain; object-position: center; }
.mg-gallery__inline-gif { position: absolute; inset: 0; z-index: 1; pointer-events: none; }
.mg-gallery__open:disabled { cursor: default; opacity: .65; }
.mg-gallery__caption { display: grid; gap: 4px; min-width: 0; padding: 10px 12px 12px; }
.mg-gallery__name {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
  min-height: calc(1.38em * 2);
  color: var(--text-primary);
  font-size: var(--font-size-card-title, 15px);
  font-weight: 600;
  line-height: 1.38;
}
.mg-gallery__metadata { display: flex; align-items: center; gap: 4px; min-width: 0; color: var(--text-tertiary); font-size: var(--font-size-sm, 12px); font-weight: 400; }
.mg-gallery__type { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mg-gallery__availability { flex: none; border-radius: 999px; padding-inline: 5px; font-size: 11px; color: color-mix(in srgb, var(--status-error, #b91c1c) 70%, var(--text-primary)); background: color-mix(in srgb, var(--status-error, #b91c1c) 12%, var(--bg-card)); }
.mg-gallery__overlays { position: absolute; inset: 0 0 auto; z-index: 2; pointer-events: none; }
.mg-gallery__gif-badge, :is(.mg-gallery__gif-toggle, .mg-gallery__album-toggle, .mg-gallery__cover-action) { position: absolute; display: inline-flex; align-items: center; justify-content: center; background: rgba(20, 20, 22, .62); color: white; }
.mg-gallery__gif-badge, .mg-gallery__gif-toggle { backdrop-filter: blur(6px); }
.mg-gallery__gif-badge { inset: 8px auto auto 8px; height: 20px; padding: 0 6px; border-radius: 6px; font-size: 11px; font-weight: 700; }
:is(.mg-gallery__gif-toggle, .mg-gallery__album-toggle, .mg-gallery__cover-action) { pointer-events: auto; border: 0; cursor: pointer; }
.mg-gallery__gif-toggle { inset: 8px 8px auto auto; width: 26px; height: 26px; padding: 0; border-radius: 50%; }
.mg-gallery__play-icon { width: 0; height: 0; border-block: 5px solid transparent; border-inline-start: 8px solid currentColor; }
.mg-gallery__pause-icon { width: 8px; height: 10px; border-inline: 2px solid currentColor; }
.mg-gallery__album-toggle { inset: auto 8px 8px auto; max-inline-size: calc(100% - 16px); height: 22px; padding-inline: 8px; border-radius: 999px; font-size: 11px; }
.mg-gallery__album-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mg-gallery__album-tray { display: grid; gap: 12px; min-width: 0; padding: 12px; border-radius: 12px; background: color-mix(in srgb, var(--text-primary) 4.5%, var(--bg-card)); }
.mg-gallery__album-header h4 { overflow-wrap: anywhere; }
.mg-gallery__album-pages { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 8px; }
.mg-gallery__album-pages button { min-width: 0; aspect-ratio: 3 / 4; padding: 0; overflow: hidden; border: 0; border-radius: 8px; background: var(--bg-card); cursor: pointer; }
.mg-gallery__album-pages img { width: 100%; height: 100%; object-fit: cover; object-position: center 18%; }
.mg-gallery__load-more { align-self: center; min-height: 42px; padding: .45rem 1rem; border: 1px solid var(--border-color); border-radius: var(--radius-md, .5rem); background: var(--bg-card); color: var(--text-secondary); font-size: var(--font-size-sm, 12px); cursor: pointer; }
.mg-gallery button:focus-visible { outline: 2px solid var(--color-primary, var(--accent-color, #6e9ef8)); outline-offset: 2px; }
.mg-gallery .mg-gallery__open:focus-visible { outline-color: transparent; }
.mg-gallery .mg-gallery__open:focus-visible::after {
  position: absolute;
  inset: 0;
  z-index: 3;
  border: 2px solid var(--color-primary, var(--accent-color, #6e9ef8));
  border-radius: 12px;
  pointer-events: none;
  content: "";
}
@media (forced-colors: active) {
  .mg-gallery .mg-gallery__open:focus-visible::after { border-color: Highlight; }
}
.mg-gallery button:disabled { cursor: not-allowed; }
.mg-gallery__error { margin: 0; color: var(--status-error, #b91c1c); }
@media (pointer: coarse) {
  .mg-gallery__filters button, .mg-gallery__album-close { min-height: 44px; }
  :is(.mg-gallery__gif-toggle, .mg-gallery__album-toggle, .mg-gallery__cover-action)::after { position: absolute; inset: 50% 0 auto; min-width: 44px; height: 44px; translate: 0 -50%; inset-inline-start: auto; content: ""; }
}
@media (max-width: 560px) { .mg-gallery__grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }

.mg-gallery__cover-action { inset: 8px 8px auto auto; width: 26px; height: 26px; padding: 0; border-radius: 50%; }
.mg-gallery__cover-feedback { position: absolute; inset: 36px 8px auto auto; padding: 4px 6px; border-radius: 4px; color: white; background: rgb(0 0 0 / 75%); font-size: 0.72rem; }
</style>
