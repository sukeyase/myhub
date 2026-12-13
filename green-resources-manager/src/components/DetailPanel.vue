<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue'
import { canOpenDossierStudio, dossierEntity, openDossierEntity, studioText } from './dossier/dossierStudio'
import AppIcon from './common/AppIcon.vue'
import AppButton from './common/AppButton.vue'
import AppIconButton from './common/AppIconButton.vue'
import HomeAvailabilityBadge from './home/HomeAvailabilityBadge.vue'
import i18n from '../locales'
import { isFavoritableResourceType, isResourceFavorited } from '../utils/favoriteStatus'
import { resolveCover } from '../utils/themeRuntime'
import { normalizeMediaResourceIdentity } from '../utils/mediaResourceIdentity'
import { isDisguiseModeEnabled } from '../utils/disguiseMode'
import { applyCoverFallback } from '../utils/coverFallback'
import { resolveDisplayTexts } from '../utils/mediaCardPresentation'
import { canOpenCoverStudio, coverObjectPosition, resourceCoverTarget, useCoverOverride } from '../composables/useCoverOverride'
import { openUnifiedCoverStudio } from '../composables/useUnifiedCoverStudio'
import { useResolvedCoverSource } from '../composables/useResolvedCoverSource'
import { acquireThemeAssets, getThemePack } from '../composables/themeAssets/useThemeAssets'
import type { DetailPanelType } from '../types/detailPanel'

type Formatter = string | ((value: any, item?: any) => unknown)
interface FieldConfig {
  field: string
  label?: string
  formatter?: Formatter
  fallbackFields?: string[]
  arrayJoin?: string
  defaultValue?: unknown
}
interface DetailAction {
  key: string
  label: string
  icon?: string
  class?: string
  title?: string
  disabled?: boolean
  showCondition?: { notArchive?: boolean; runningAlternative?: DetailAction }
}
interface DetailStat { label: string; value: unknown; class?: string }
interface PanelConfig {
  title?: FieldConfig
  objectiveInfo?: FieldConfig[]
  dataRecords?: FieldConfig[]
  actions?: DetailAction[]
  checkFileExists?: boolean
  showRunningStatus?: boolean
  descriptionTitle?: string
  tagsTitle?: string
}
const props = withDefaults(defineProps<{
  visible?: boolean
  embedded?: boolean
  item?: any
  type: DetailPanelType
  isRunning?: boolean
  canTerminate?: boolean
  mediaBookmarksEnabled?: boolean
  stats?: DetailStat[]
  actions?: DetailAction[]
  onUpdateResource?: (id: any, patch: Record<string, unknown>) => unknown | Promise<unknown>
  onToggleFavorite?: (item: any) => unknown | Promise<unknown>
  groupData?: any
  groupMemberRole?: string
}>(), {
  visible: false,
  embedded: false,
  item: null,
  isRunning: false,
  canTerminate: true,
  mediaBookmarksEnabled: true,
  stats: () => [],
  actions: () => [],
  groupData: null,
  groupMemberRole: '',
})
const emit = defineEmits<{
  close: []
  action: [key: string, item: any, opener?: HTMLElement]
  'update-rating': [value: number, item: any]
  'update-comment': [value: string, item: any]
  'toggle-favorite': [item: any]
  'tag-click': [tag: string]
  'open-group': [id: any]
}>()
const t = i18n.global.t
const modalElement = ref<HTMLElement | null>(null)
const closeButton = ref<InstanceType<typeof AppIconButton> | null>(null)
let modalOpener: HTMLElement | null = null

function restoreModalFocus(): void {
  if (modalOpener?.isConnected && (document.activeElement === document.body
    || modalElement.value?.contains(document.activeElement))) {
    modalOpener.focus()
  }
  modalOpener = null
}

watch(() => props.visible && !props.embedded, (open, _, onCleanup) => {
  if (!open) return
  modalOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  onCleanup(restoreModalFocus)
}, { flush: 'sync', immediate: true })
watch(closeButton, button => button?.focus(), { flush: 'post' })

function handleModalKeydown(event: KeyboardEvent): void {
  if (props.embedded || event.defaultPrevented) return
  if (event.key === 'Escape') {
    event.stopPropagation()
    emit('close')
    return
  }
  if (event.key !== 'Tab') return
  const focusable = Array.from(modalElement.value?.querySelectorAll<HTMLElement>(
    'button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]',
  ) ?? []).filter(element => element.tabIndex >= 0 && element.getClientRects().length > 0)
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last?.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first?.focus()
  }
}
const releaseThemeAssets = acquireThemeAssets()
const themePack = computed(() => getThemePack())
const config = computed<PanelConfig>(() => props.item?.constructor?.detailPanelConfig ?? {})

// ResourceField instances and plain records share the same rendering boundary.
function getFieldValue(field: unknown): any {
  return field !== null && typeof field === 'object' && 'value' in field
    ? (field as { value: unknown }).value
    : field
}
function fieldValue(key: string, item = props.item): any { return getFieldValue(item?.[key]) }
function text(value: unknown, separator = '、'): string {
  if (value == null) return ''
  if (Array.isArray(value)) return value.map(value => text(getFieldValue(value), separator)).filter(Boolean).join(separator)
  return String(value)
}
function formatPlayTime(value: unknown): string {
  const minutes = Math.max(0, Math.floor((Number(value) || 0) / 60))
  const hours = Math.floor(minutes / 60)
  return hours ? `${hours} 小时 ${minutes % 60} 分钟` : `${minutes} 分钟`
}
function formatDate(value: unknown): string {
  if (!value) return '未知'
  const date = new Date(value as string | number)
  return Number.isNaN(date.getTime()) ? '未知' : date.toLocaleString('zh-CN')
}
function format(value: any, descriptor: FieldConfig): string {
  const formatter = descriptor.formatter
  if (typeof formatter === 'function') return text(formatter(value, props.item), descriptor.arrayJoin)
  if (formatter === 'formatPlayTime') return formatPlayTime(value)
  if (formatter === 'formatDate') return formatDate(value)
  if (formatter === 'formatLastPlayed' || formatter === 'formatFirstPlayed') {
    return value ? formatDate(value) : resolveDisplayTexts(props.item).neverAccessed
  }
  return text(value, descriptor.arrayJoin)
}
function configuredValue(descriptor: FieldConfig): any {
  const first = fieldValue(descriptor.field)
  if (first || first === 0) return first
  for (const fallback of descriptor.fallbackFields ?? []) {
    const candidate = fieldValue(fallback)
    if (candidate || candidate === 0) return candidate
  }
  return first
}
const title = computed(() => {
  const descriptor = config.value.title
  const value = descriptor ? configuredValue(descriptor) : fieldValue('name')
  return (descriptor ? format(value, descriptor) : text(value)) || text(fieldValue('name'))
})
const rawType = computed(() => text(fieldValue('resourceType')) || props.type)
const typeLabel = computed(() => {
  const aliases: Record<string, string> = {
    game: 'games', image: 'singleImage', 'single-image': 'singleImage',
    animation: 'videoFolder', album: 'audioFolder', file: 'other',
  }
  const key = `categories.types.${aliases[rawType.value] ?? rawType.value}`
  return i18n.global.te(key) ? t(key) : rawType.value
})
const availabilityWarning = computed(() => {
  const status = fieldValue('availability')
  return status === 'missing' || status === 'drive-offline' || status === 'binding-required' ? status : null
})
const missingFile = computed(() => fieldValue('availability') !== 'available'
  && config.value.checkFileExists !== false && fieldValue('fileExists') === false)
const favoriteVisible = computed(() => isFavoritableResourceType(rawType.value))
const favorited = computed(() => isResourceFavorited(props.item))
const favoriteLabel = computed(() => t(favorited.value ? 'home.favoriteToggleOn' : 'home.favoriteToggleOff'))
const description = computed(() => text(fieldValue('description')).trim())
const tags = computed<string[]>(() => {
  const value = fieldValue('tags')
  return Array.isArray(value) ? value.map(tag => text(getFieldValue(tag))).filter(Boolean) : []
})
const rating = computed(() => Number(fieldValue('rating')) || 0)
const comment = computed(() => text(fieldValue('comment') || fieldValue('notes')))
const objectiveInfo = computed(() => (config.value.objectiveInfo ?? []).flatMap(descriptor => {
  const raw = configuredValue(descriptor)
  if (!raw && raw !== 0) return []
  const value = format(raw, descriptor)
  return value.trim() ? [{ ...descriptor, value }] : []
}))
const metadataId = useId()
const metadataElement = ref<HTMLElement | null>(null)
const overflowingFields = ref(new Set<string>())
const expandedFields = ref(new Set<string>())
const copyStatus = ref('')
let copyRequest = 0

function isPathField(field: string): boolean {
  return /(?:path|url)$/i.test(field)
}

function canExpandField(field: string): boolean {
  return props.embedded && isPathField(field)
}
function measureMetadata(element: HTMLElement): void {
  const next = new Set<string>()
  for (const value of element.querySelectorAll<HTMLElement>('[data-detail-field]')) {
    const lineHeight = Number.parseFloat(getComputedStyle(value).lineHeight)
    if (value.dataset.detailField && value.scrollHeight > lineHeight * 2 + 1) {
      next.add(value.dataset.detailField)
    }
  }
  const previous = overflowingFields.value
  if (previous.size !== next.size || [...next].some(field => !previous.has(field))) {
    overflowingFields.value = next
  }
}

watch([metadataElement, objectiveInfo], ([element], _, onCleanup) => {
  if (!props.embedded || !element) return
  measureMetadata(element)
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(() => measureMetadata(element))
    observer.observe(element)
    onCleanup(() => observer.disconnect())
  }
}, { flush: 'post' })

function toggleMetadataField(field: string): void {
  if (expandedFields.value.has(field)) expandedFields.value.delete(field)
  else expandedFields.value.add(field)
}

function objectiveClass(field: string): string {
  if (field === 'author' || field === 'authors') return 'detail-author'
  if (field === 'developer' || field === 'developers') return 'detail-developer'
  if (field === 'publisher') return 'detail-publisher'
  if (field === 'engine') return 'detail-engine'
  if (/path$/i.test(field)) return 'detail-folder'
  return 'detail-fact'
}
const displayStats = computed<DetailStat[]>(() => {
  const records: DetailStat[] = props.stats.length ? [...props.stats] : (config.value.dataRecords ?? []).map(descriptor => {
    const raw = configuredValue(descriptor)
    const isAccessTime = descriptor.formatter === 'formatLastPlayed' || descriptor.formatter === 'formatFirstPlayed'
    const value = raw === undefined || raw === null || raw === ''
      ? isAccessTime ? format(raw, descriptor) : descriptor.defaultValue ?? format(raw, descriptor)
      : format(raw, descriptor)
    return {
      label: descriptor.label ?? descriptor.field,
      value,
      class: isAccessTime || descriptor.formatter === 'formatDate' ? 'stat-item--wide' : undefined,
    }
  })
  if (props.isRunning && config.value.showRunningStatus !== false) {
    records.unshift({ label: '运行状态', value: '正在运行', class: 'stat-running' })
  }
  return records
})
const archive = computed(() => Boolean(fieldValue('isArchive')) || /\.(?:zip|rar|7z|tar|gz|bz2|xz)$/i.test(text(fieldValue('resourcePath') || fieldValue('executablePath'))))
const displayActions = computed(() => (props.actions.length ? props.actions : config.value.actions ?? []).flatMap(action => {
  if (action.showCondition?.notArchive && archive.value) return []
  const active = props.isRunning && action.showCondition?.runningAlternative ? action.showCondition.runningAlternative : action
  if (active.key === 'terminate' && !props.canTerminate) return []
  return [{ ...active, label: isRemoval(active) ? t('common.resourceTrash.removeRecord') : active.label }]
}))
function isRemoval(action: DetailAction): boolean { return action.key === 'remove' || action.key === 'delete' }
function actionPresentation(action: DetailAction) {
  if (action.key === 'terminate' || /^btn-stop(?:-|$)/.test(action.class ?? '')) return 'stop'
  if (/^btn-(?:play|open|visit)$/.test(action.class ?? '')
    || ['launch', 'play', 'open', 'visit', 'read'].includes(action.key)) return 'primary'
  return 'secondary'
}
const presentedActions = computed(() => {
  const actions = displayActions.value.filter(action => !isRemoval(action)).map(action => ({
    ...action,
    presentation: actionPresentation(action),
  }))
  const primaryIndex = actions.findIndex(action => action.presentation !== 'secondary')
  if (primaryIndex > 0) actions.unshift(...actions.splice(primaryIndex, 1))
  return actions
})
const removalActions = computed(() => displayActions.value.filter(isRemoval))
const groupId = computed(() => getFieldValue(props.groupData?.id))
const groupName = computed(() => text(getFieldValue(props.groupData?.displayName)) || text(groupId.value))

interface VideoBookmark {
  id: string
  label?: string | null
  note?: string | null
  positionMs?: number | null
}
const videoBookmarks = ref<VideoBookmark[]>([])
const bookmarkStatus = ref('')
const bookmarkOpening = ref(false)
const disguised = ref(isDisguiseModeEnabled())
const bookmarkResourceId = computed(() => {
  const id = fieldValue('id')
  return props.mediaBookmarksEnabled && !disguised.value && (props.visible || props.embedded) && normalizeMediaResourceIdentity(rawType.value) === 'video' &&
    typeof id === 'string' && id.trim() ? id : null
})
let bookmarkGeneration = 0
function syncDisguise(): void { disguised.value = isDisguiseModeEnabled() }
function refreshFocusedBookmarks(): void {
  syncDisguise()
  if (!bookmarkOpening.value) void refreshVideoBookmarks()
}
window.addEventListener('disguise-mode-changed', syncDisguise)
window.addEventListener('storage', syncDisguise)
window.addEventListener('focus', refreshFocusedBookmarks)
onBeforeUnmount(() => {
  bookmarkGeneration++
  window.removeEventListener('disguise-mode-changed', syncDisguise)
  window.removeEventListener('storage', syncDisguise)
  window.removeEventListener('focus', refreshFocusedBookmarks)
})
watch([bookmarkResourceId, () => props.item], () => {
  videoBookmarks.value = []
  bookmarkStatus.value = ''
  bookmarkOpening.value = false
  void refreshVideoBookmarks()
}, { immediate: true, flush: 'sync' })
async function refreshVideoBookmarks(): Promise<void> {
  const id = bookmarkResourceId.value
  const generation = ++bookmarkGeneration
  if (!id || !window.electronAPI?.listMediaBookmarks) return
  try {
    const result = await window.electronAPI.listMediaBookmarks({ resourceType: 'video', resourceId: id })
    if (generation !== bookmarkGeneration) return
    if (!result.ok) throw new Error()
    bookmarkStatus.value = ''
    videoBookmarks.value = (result.bookmarks || []).filter(bookmark =>
      typeof bookmark.positionMs === 'number' && Number.isFinite(bookmark.positionMs) && bookmark.positionMs >= 0)
  } catch {
    if (generation === bookmarkGeneration) bookmarkStatus.value = '无法读取视频书签'
  }
}
async function openBookmark(id: string): Promise<void> {
  const resourceId = bookmarkResourceId.value
  if (!resourceId || bookmarkOpening.value || !videoBookmarks.value.some(mark => mark.id === id)) return
  const generation = bookmarkGeneration
  bookmarkOpening.value = true
  bookmarkStatus.value = ''
  try {
    const { themePack, colorScheme } = document.documentElement.dataset
    const result = await window.electronAPI?.openVideoBookmark?.({
      resourceId, id,
      ...(themePack === 'a' || themePack === 'b' || themePack === 'd' ? { themePack } : {}),
      ...(colorScheme === 'light' || colorScheme === 'dark' ? { colorScheme } : {}),
    })
    if (!result?.ok && generation === bookmarkGeneration) bookmarkStatus.value = '无法从此书签播放'
  } catch {
    if (generation === bookmarkGeneration) bookmarkStatus.value = '无法从此书签播放'
  } finally {
    if (generation === bookmarkGeneration) bookmarkOpening.value = false
  }
}
function bookmarkTimestamp(positionMs: number): string {
  const seconds = Math.floor(positionMs / 1000)
  const minutes = Math.floor(seconds / 60)
  return [Math.floor(minutes / 60), minutes % 60, seconds % 60]
    .map((part, index) => index ? String(part).padStart(2, '0') : String(part)).join(':')
}

const detailCoverPath = computed(() => {
  for (const key of ['coverPath', 'image', 'cover', 'thumbnail', 'favicon']) {
    const candidate = fieldValue(key)
    if (typeof candidate !== 'string' || !candidate.trim()) continue
    return candidate
  }
  if (props.type === 'image' || ['image', 'single-image', 'singleImage'].includes(rawType.value)) {
    const original = fieldValue('resourcePath')
    if (typeof original === 'string') return original
  }
  return ''
})
const resolvedDetailCover = useResolvedCoverSource(
  () => detailCoverPath.value,
  { ownerKey: () => JSON.stringify([fieldValue('id'), rawType.value, props.type]) },
)
const detailCoverSource = computed(() => resolvedDetailCover.url.value)
function getThemeCoverPath(): string { return resolveCover(rawType.value, { themeId: themePack.value }) }
const overrideTarget = computed(() => !disguised.value && (props.visible || props.embedded)
  ? resourceCoverTarget(rawType.value, fieldValue('id'))
  : null)
const coverOverride = useCoverOverride(overrideTarget)
const imageSource = computed(() => coverOverride.value?.coverUrl || detailCoverSource.value || getThemeCoverPath())
const showCoverAction = computed(() => Boolean(overrideTarget.value) && canOpenCoverStudio())
function changeCover(): void {
  if (overrideTarget.value) openUnifiedCoverStudio(overrideTarget.value, { defaultSrc: detailCoverSource.value })
}
const imageKey = computed(() => JSON.stringify([fieldValue('id'), rawType.value, props.type, resolvedDetailCover.revision.value, imageSource.value, themePack.value]))
function coverError(event: Event): void {
  const image = event.target as HTMLImageElement
  applyCoverFallback(image, { themeCoverPath: getThemeCoverPath() })
  image.style.objectPosition = 'center'
}
function actionClick(action: DetailAction, event?: MouseEvent): void {
  if (action.disabled || (action.key === 'terminate' && !props.canTerminate)) return
  const opener = event?.currentTarget
  if ((action.key === 'read' || action.key === 'read-v2') && opener instanceof HTMLElement) {
    emit('action', action.key, props.item, opener)
  } else {
    emit('action', action.key, props.item)
  }
}
async function toggleFavorite(): Promise<void> {
  if (!favoriteVisible.value) return
  const owner = props.item
  if (!props.onToggleFavorite) { emit('toggle-favorite', owner); return }
  try { await props.onToggleFavorite(owner) } catch { /* The update owner retains the saved favorite state. */ }
}
function tagKeydown(event: KeyboardEvent, tag: string): void {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  emit('tag-click', tag)
}

// Each field has an independent acknowledgement lane. Replacing or hiding the
// selected resource revokes every outstanding projection, even for the same id.
let mounted = true
let ownerEpoch = 0
const revisions = { rating: 0, comment: 0 }
watch(() => [props.item, props.visible, fieldValue('id')], () => {
  ownerEpoch += 1
  expandedFields.value.clear()
  copyStatus.value = ''
}, { flush: 'sync' })
async function copyMetadataValue(field: string, value: string): Promise<void> {
  if (!props.visible || isDisguiseModeEnabled() || !isPathField(field)
    || !objectiveInfo.value.some(info => info.field === field && info.value === value)) return
  const epoch = ownerEpoch
  const request = ++copyRequest
  copyStatus.value = ''
  let message = 'messages.copySuccess'
  try {
    await navigator.clipboard.writeText(value)
  } catch {
    message = 'messages.copyFailed'
  }
  if (mounted && ownerEpoch === epoch && copyRequest === request && !isDisguiseModeEnabled()) {
    copyStatus.value = t(message)
  }
}
async function updateField(field: 'rating' | 'comment', value: number | string): Promise<void> {
  const owner = props.item
  if (!mounted || !props.visible || !owner) return
  const updater = props.onUpdateResource
  if (!updater) {
    if (field === 'rating') emit('update-rating', value as number, owner)
    else emit('update-comment', value as string, owner)
    return
  }
  const id = fieldValue('id', owner)
  const previous = fieldValue(field, owner)
  const epoch = ownerEpoch
  const revision = ++revisions[field]
  try {
    const result = await updater(id, { [field]: value })
    if (result === false || !mounted || !props.visible || props.item !== owner
      || ownerEpoch !== epoch || fieldValue('id', owner) !== id
      || revisions[field] !== revision || !Object.is(fieldValue(field, owner), previous)) return
    const target = owner[field]
    if (target !== null && typeof target === 'object' && 'value' in target) target.value = value
    else owner[field] = value
  } catch { /* Rejected persistence never changes the resource displayed here. */ }
}
function handleRatingChange(value: number): Promise<void> { return updateField('rating', value) }
function handleCommentChange(value: string): Promise<void> { return updateField('comment', value) }
onBeforeUnmount(() => {
  mounted = false
  ownerEpoch += 1
  releaseThemeAssets()
})
</script>

<template>
  <div
    v-if="visible"
    class="detail-overlay"
    :class="{ 'detail-overlay--embedded': embedded }"
    @mousedown.self="!embedded && emit('close')"
  >
    <section
      ref="modalElement"
      class="detail-content"
      :class="{ 'detail-content--embedded': embedded }"
      :role="embedded ? undefined : 'dialog'"
      :aria-modal="embedded ? undefined : true"
      :aria-label="title || typeLabel"
      @mousedown.stop
      @keydown="handleModalKeydown"
    >
      <header v-if="!embedded" class="detail-header">
        <AppIconButton ref="closeButton" icon="close" class="detail-close" :label="t('common.close')" @click="emit('close')" />
      </header>
      <div class="detail-body">
        <div class="detail-identity">
          <div class="detail-hero">
            <div class="detail-image" :class="{ 'detail-image--placeholder': !detailCoverSource && !coverOverride?.coverUrl, 'detail-image--custom': coverOverride?.coverUrl }">
              <img :key="imageKey" :src="imageSource" :alt="title" :style="{ objectPosition: !detailCoverSource && !coverOverride?.coverUrl ? 'center' : coverObjectPosition(coverOverride) }" @error="coverError" />
              <AppIconButton
                v-if="showCoverAction"
                icon="camera"
                size="sm"
                variant="glass"
                class="detail-cover-edit"
                :label="t('recent.changeCover')"
                @click="changeCover"
              />
            </div>
            <div class="detail-heading">
              <div class="detail-heading-text">
                <h2 class="detail-title" :title="title">{{ title }}</h2>
                <div class="detail-type">
                  <span class="resource-type-badge">{{ typeLabel }}</span>
                  <slot name="availability">
                    <HomeAvailabilityBadge v-if="availabilityWarning" compact :status="availabilityWarning" class="detail-availability-warning" />
                    <span v-else-if="missingFile" class="file-error-icon" :title="t('common.detail.localFileMissing')" :aria-label="t('common.detail.localFileMissing')" role="img">
                      <AppIcon name="warning" decorative size="12" />
                      {{ t('common.detail.localFileMissing') }}
                    </span>
                  </slot>
                </div>
              </div>
              <AppIconButton
                v-if="favoriteVisible"
                class="detail-favorite"
                :class="{ 'detail-favorite--active': favorited }"
                :icon="favorited ? 'star-filled' : 'star-outline'"
                :label="favoriteLabel"
                :active="favorited"
                size="sm"
                @click="toggleFavorite"
              />
            </div>
          </div>
          <div v-if="presentedActions.length || (canOpenDossierStudio() && dossierEntity(fieldValue('resourceType') ?? type, fieldValue('id')))" class="detail-actions">
            <AppButton
              v-for="action in presentedActions"
              :key="action.key"
              :class="[action.class, {
                'detail-action--primary': action.presentation === 'primary' || action.presentation === 'stop',
              }]"
              :type="action.presentation === 'primary' ? 'primary' : action.presentation === 'stop' ? 'danger' : 'default'"
              :variant="action.presentation === 'primary' ? 'solid' : 'soft'"
              :size="action.presentation === 'primary' || action.presentation === 'stop' ? 'md' : 'sm'"
              :block="action.presentation === 'primary' || action.presentation === 'stop'"
              :icon="action.icon"
              :title="action.title || action.label"
              :disabled="action.disabled"
              @click="actionClick(action, $event)"
            >
              <span class="detail-action-label">{{ action.label }}</span>
            </AppButton>
            <AppButton
              v-if="canOpenDossierStudio() && dossierEntity(fieldValue('resourceType') ?? type, fieldValue('id'))"
              class="detail-action--dossier"
              size="sm"
              variant="soft"
              :title="studioText('entry')"
              :aria-label="studioText('entry')"
              @click="openDossierEntity(fieldValue('resourceType') ?? type, fieldValue('id'))"
            ><span class="detail-action-label">{{ studioText('entryCompact') }}</span></AppButton>
          </div>
        </div>
        <div class="detail-info">
          <dl v-if="objectiveInfo.length" ref="metadataElement" class="detail-metadata">
            <div v-for="(info, index) in objectiveInfo" :key="info.field" class="detail-metadata-row" :class="objectiveClass(info.field)">
              <dt :id="isPathField(info.field) ? `${metadataId}-label-${index}` : undefined" class="info-label">{{ info.label || info.field }}</dt>
              <dd class="info-body">
                <span
                  :id="canExpandField(info.field) ? `${metadataId}-${index}` : undefined"
                  class="info-value"
                  :class="{ 'info-value--clamped': canExpandField(info.field) && !expandedFields.has(info.field) }"
                  :data-detail-field="canExpandField(info.field) ? info.field : undefined"
                >{{ info.value }}</span>
                <div v-if="isPathField(info.field) && (overflowingFields.has(info.field) || !disguised)" class="info-controls">
                  <button
                    v-if="overflowingFields.has(info.field)"
                    type="button"
                    class="info-disclosure"
                    :aria-controls="`${metadataId}-${index}`"
                    :aria-describedby="`${metadataId}-label-${index}`"
                    :aria-expanded="expandedFields.has(info.field)"
                    @click="toggleMetadataField(info.field)"
                  >{{ t(expandedFields.has(info.field) ? 'common.detail.collapseValue' : 'common.detail.expandValue') }}</button>
                  <AppIconButton
                    v-if="!disguised"
                    class="info-copy"
                    icon="clipboard"
                    size="sm"
                    :label="t('common.copy')"
                    :aria-describedby="`${metadataId}-label-${index}`"
                    @click="copyMetadataValue(info.field, info.value)"
                  />
                </div>
              </dd>
            </div>
          </dl>
          <span class="detail-copy-status" role="status">{{ disguised ? '' : copyStatus }}</span>
          <div v-if="displayStats.length" class="detail-stats">
            <div v-for="(stat, index) in displayStats" :key="index" class="stat-item" :class="stat.class">
              <span class="stat-label">{{ stat.label }}</span>
              <span class="stat-value">{{ stat.value }}</span>
            </div>
          </div>
          <section v-if="bookmarkResourceId && (videoBookmarks.length || bookmarkStatus)" class="detail-video-bookmarks">
            <h3 class="description-title">视频书签</h3>
            <ul v-if="videoBookmarks.length">
              <li v-for="mark in videoBookmarks" :key="mark.id">
                <AppButton variant="soft" size="sm" :title="mark.label || undefined" :disabled="bookmarkOpening" @click="openBookmark(mark.id)">
                  <span class="detail-action-label">
                  {{ bookmarkTimestamp(mark.positionMs ?? 0) }}<template v-if="mark.label"> · {{ mark.label }}</template>
                  </span>
                </AppButton>
                <span v-if="mark.note" class="detail-video-bookmark-note">{{ mark.note }}</span>
              </li>
            </ul>
            <p v-if="bookmarkStatus" role="status">{{ bookmarkStatus }}</p>
          </section>
          <section v-if="description" class="detail-description">
            <h3 class="description-title">{{ config.descriptionTitle || '简介' }}</h3>
            <p class="description-content">{{ description }}</p>
          </section>
          <section v-if="tags.length" class="detail-tags">
            <h3 class="tags-title">{{ config.tagsTitle || '标签' }}</h3>
            <div class="tags-container">
              <fun-tag
                v-for="(tag, index) in tags"
                :key="`${index}:${tag}`"
                :text="tag"
                class="detail-tag-clickable"
                role="button"
                tabindex="0"
                :aria-label="t('categories.tag.searchAria', { tag })"
                @click="emit('tag-click', tag)"
                @keydown="tagKeydown($event, tag)"
              >{{ tag }}</fun-tag>
            </div>
          </section>
          <button v-if="groupData" type="button" class="group-info" @click="emit('open-group', groupId)">
            <AppIcon name="link" decorative size="18" />
            <span class="group-label">所属媒体组</span>
            <span class="group-name">{{ groupName }}</span>
            <span v-if="groupMemberRole" class="group-role">{{ groupMemberRole }}</span>
            <AppIcon name="chevron-right" decorative size="16" />
          </button>
          <slot name="related" />
          <section class="detail-rating">
            <h3 class="rating-title">{{ t('common.detail.myReview') }}</h3>
            <fun-rate
              :model-value="rating"
              :comment="comment"
              :show-comment="true"
              :comment-rows="embedded ? 3 : 4"
              @update:model-value="handleRatingChange"
              @update:comment="handleCommentChange"
            />
          </section>
        </div>
      </div>
      <div v-if="$slots.extra" class="extra-section"><slot name="extra" /></div>
      <div v-if="removalActions.length" class="detail-actions detail-actions--removal">
        <AppButton
          v-for="action in removalActions"
          :key="action.key"
          type="danger"
          variant="ghost"
          size="sm"
          class="btn-remove"
          :icon="action.icon || 'trash'"
          :title="action.title || action.label"
          :disabled="action.disabled"
          @click="actionClick(action)"
        >
          <span class="detail-action-label">{{ action.label }}</span>
        </AppButton>
      </div>
    </section>
  </div>
  <template v-else-if="embedded">
    <slot name="availability" />
    <slot name="related" />
  </template>
</template>

<style scoped lang="scss">
.detail-video-bookmarks ul { display: flex; flex-wrap: wrap; gap: 6px; padding: 0; list-style: none; }
.detail-video-bookmark-note { display: block; white-space: pre-wrap; overflow-wrap: anywhere; }
.detail-video-bookmarks li { min-width: 0; max-width: 100%; }
.detail-video-bookmarks .fun-button { max-width: 100%; }
.detail-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal, 1000);
  display: grid;
  place-items: center;
  padding: clamp(12px, 3vw, 40px);
  background: var(--bg-overlay, color-mix(in srgb, var(--text-primary) 35%, transparent));
}
.detail-content {
  position: relative;
  width: min(100%, 920px);
  max-height: calc(100dvh - 64px);
  min-width: 0;
  overflow: auto;
  overscroll-behavior: contain;
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-xl, 20px);
  background: var(--surface-popover-background, var(--bg-card));
  box-shadow: var(--shadow-xl, var(--shadow-lg));
  color: var(--text-primary);
  scrollbar-gutter: stable;
}
.detail-header {
  position: absolute;
  inset: 14px 14px auto auto;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 6px;
}
.detail-favorite--active { --icon-button-fg: var(--status-warning, var(--color-primary)); }
.detail-body {
  display: grid;
  grid-template-columns: minmax(0, 31%) minmax(0, 1fr);
  align-items: start;
  gap: 22px clamp(22px, 4vw, 40px);
  padding: 64px 32px 32px;
  min-width: 0;
}
.detail-identity,
.detail-hero { display: contents; }
.detail-body > .detail-info,
.detail-identity > .detail-actions,
.detail-heading { grid-column: 2; min-width: 0; }
.detail-image {
  position: relative;
  grid-column: 1;
  grid-row: 1 / span 3;
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  place-items: center;
  width: 100%;
  aspect-ratio: 16 / 10;
  max-height: 190px;
  overflow: hidden;
  border-radius: 12px;
  background: color-mix(in srgb, var(--color-primary) 5%, var(--bg-page));
}
.detail-image img { display: block; width: 100%; height: 100%; min-height: 0; object-fit: cover; }
.detail-image--placeholder img,
.detail-image img[data-cover-fallback-step] { object-fit: contain; }
.detail-cover-edit {
  position: absolute;
  inset-inline-end: 8px;
  inset-block-end: 8px;
}
.detail-cover-edit:focus-visible { outline-color: var(--icon-button-fg, white); }
.detail-info { display: flex; flex-direction: column; gap: 18px; min-width: 0; }
.detail-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
.detail-heading-text { display: grid; gap: 6px; min-width: 0; flex: 1; }
.detail-title {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  overflow: hidden;
  margin: 0;
  font-size: var(--font-size-lg, 18px);
  line-height: 1.3;
  font-weight: var(--font-weight-semibold, 600);
  overflow-wrap: anywhere;
}
.detail-type { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
.resource-type-badge { display: inline-flex; align-items: center; max-width: 100%; padding: 3px 8px; border-radius: var(--radius-sm, 6px); background: var(--color-primary-soft); color: var(--text-secondary); font-size: var(--font-size-sm, 12px); line-height: 1.4; font-weight: var(--font-weight-medium, 500); overflow-wrap: anywhere; }
.detail-availability-warning,
.file-error-icon {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 3px 7px;
  border-radius: var(--radius-sm, 6px);
  background: color-mix(in srgb, currentColor 10%, transparent);
  font-size: var(--font-size-sm, 12px);
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.file-error-icon { color: var(--status-error); }
.detail-availability-warning :deep(.home-availability-badge__label) { min-width: 0; flex-shrink: 1; }
.detail-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; min-width: 0; }
.detail-actions .detail-action--primary { grid-column: 1 / -1; }
// Resource action classes also style legacy buttons. Keep shared control sizing and depth here.
.detail-actions > .fun-button { min-block-size: var(--button-height); }
.detail-actions > :is(.fun-button--soft, .fun-button--ghost) { box-shadow: none; }
@media (pointer: coarse) {
  .detail-actions > .fun-button { min-block-size: 44px; }
}
.detail-actions :deep(.fun-button__content),
.detail-video-bookmarks :deep(.fun-button__content) { min-width: 0; }
.detail-action-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.detail-metadata { display: grid; gap: 10px; margin: 0; min-width: 0; padding-block: 16px; border-block: 1px solid var(--surface-border-color, var(--border-color)); }
.detail-metadata-row { display: grid; grid-template-columns: 5.2em minmax(0, 1fr); align-items: start; gap: 10px; font-size: var(--font-size-sm, 12px); line-height: 1.55; overflow-wrap: anywhere; }
.info-label { color: var(--text-tertiary); font-size: var(--font-size-sm, 12px); }
.info-body { min-width: 0; margin: 0; font-size: var(--font-size-compact, 13px); }
.info-value { display: block; color: var(--text-primary); }
.info-value--clamped { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.info-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.detail-copy-status { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.info-disclosure {
  display: block;
  min-height: 2rem;
  max-width: 100%;
  margin-block-start: 2px;
  padding: 2px 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-link, var(--color-primary));
  font: inherit;
  font-weight: var(--font-weight-medium, 500);
  text-align: start;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
  overflow-wrap: anywhere;
}
.info-disclosure:hover { color: var(--text-primary); }
.detail-stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; min-width: 0; }
.stat-item { display: flex; flex-direction: column; gap: 3px; min-width: 0; padding: 8px 10px; border-radius: var(--radius-sm, 6px); background: color-mix(in srgb, var(--text-primary) 4%, transparent); }
.stat-item--wide { grid-column: 1 / -1; }
.stat-label { color: var(--text-tertiary); font-size: var(--font-size-sm, 12px); line-height: 1.5; }
.stat-value { color: var(--text-primary); font-size: var(--font-size-base, 14px); font-weight: var(--font-weight-semibold, 600); line-height: 1.5; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.stat-running .stat-value { color: var(--status-success, var(--color-primary)); }
.detail-description,
.detail-tags,
.detail-rating { min-width: 0; margin: 0; }
.description-title,
.tags-title,
.rating-title { margin: 0 0 10px; color: var(--text-tertiary); font-size: var(--font-size-sm, 12px); font-weight: var(--font-weight-semibold, 600); line-height: 1.5; }
.description-content { margin: 0; color: var(--text-primary); font-size: var(--font-size-base, 14px); line-height: 1.8; white-space: pre-wrap; overflow-wrap: anywhere; }
.tags-container { display: flex; flex-wrap: wrap; gap: 7px; min-width: 0; }
.detail-tag-clickable { display: inline-flex; align-items: center; min-height: 30px; max-width: 100%; border: 1px solid var(--border-color); cursor: pointer; }
.detail-tag-clickable:hover { color: var(--color-primary); border-color: var(--color-primary); }
.group-info { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; width: 100%; padding: 12px; border: 1px solid var(--border-color); border-radius: var(--radius-md, 10px); background: transparent; color: var(--text-primary); font: inherit; font-size: var(--font-size-sm, 13px); text-align: left; cursor: pointer; }
.group-label,
.group-role { color: var(--text-secondary); font-size: var(--font-size-xs, 12px); }
.group-name { flex: 1 1 0; min-width: 0; overflow-wrap: anywhere; }
.group-info:hover { border-color: var(--color-primary); }
.detail-rating { padding-top: 20px; border-top: 1px solid var(--border-color); }
.detail-rating :deep(.fun-rate__stars) { flex-wrap: wrap; }
.detail-rating :deep(.fun-rate__star) { flex: 0 0 auto; }
.detail-rating :deep(.fun-rate__text) { flex: 0 0 auto; white-space: nowrap; margin-left: 0; }
.detail-actions--removal { display: flex; flex-wrap: wrap; margin-inline: 32px; padding: 8px 0 32px; border-top: 1px solid var(--border-color); }
.detail-actions--removal .btn-remove { max-width: 100%; }
.extra-section { min-width: 0; padding: 0 32px 32px; }
.info-disclosure:focus-visible,
.detail-tag-clickable:focus-visible,
.group-info:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 3px; }
.detail-overlay--embedded { position: static; display: block; width: 100%; min-width: 0; padding: 0; background: transparent; z-index: auto; }
.detail-content--embedded { width: 100%; max-height: none; overflow: visible; border: 0; border-radius: 0; background: transparent; box-shadow: none; scrollbar-gutter: auto; }
.detail-content--embedded .detail-body { display: flex; flex-direction: column; align-items: stretch; gap: 16px; padding: 0; }
.detail-content--embedded .detail-identity,
.detail-content--embedded .detail-hero { display: grid; gap: 10px; min-width: 0; }
.detail-content--embedded .detail-image { grid-column: auto; grid-row: auto; }
.detail-content--embedded .detail-heading,
.detail-content--embedded .detail-identity > .detail-actions { grid-column: auto; }
.detail-content--embedded .detail-info { gap: 14px; }
.detail-content--embedded .detail-metadata { padding: 0 0 12px; border-block-start: 0; }
.detail-content--embedded .detail-rating { padding-top: 12px; }
.detail-content--embedded .detail-actions--removal { margin: 14px 0 0; padding-bottom: 0; }
.detail-content--embedded .extra-section { display: grid; gap: 14px; padding: 14px 0 0; }
@media (max-width: 620px) {
  .detail-content:not(.detail-content--embedded) { max-height: calc(100dvh - 24px); }
  .detail-body { grid-template-columns: minmax(0, 1fr); gap: 18px; padding: 64px 20px 24px; }
  .detail-body > .detail-info,
  .detail-identity > .detail-actions,
  .detail-heading { grid-column: 1; }
  .detail-image { grid-row: auto; }
  .extra-section { padding: 0 20px 24px; }
  .detail-actions--removal { margin-inline: 20px; padding-bottom: 24px; }
}
</style>

<style lang="scss">
:root[data-surface-material="frosted"] .detail-content:not(.detail-content--embedded) {
  background: var(--surface-popover-background);
  border-color: var(--surface-border-color);
  backdrop-filter: var(--surface-sheet-filter);
  -webkit-backdrop-filter: var(--surface-sheet-filter);
  box-shadow: var(--surface-sheet-shadow);
}
:root[data-surface-material="frosted"] .detail-content--embedded {
  background: transparent;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  box-shadow: none;
}
</style>
