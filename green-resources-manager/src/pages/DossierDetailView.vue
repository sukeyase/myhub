<template>
  <main class="dossier-detail">
    <DossierRouteLink class="dossier-detail__back" :to="{ name: 'dossiers' }">
      <AppIcon name="chevron-left" size="16" decorative /> {{ t('common.dossiers.title') }}
    </DossierRouteLink>
    <AppStateBlock v-if="disguised" state="empty" :title="t('common.dossiers.empty')" />
    <AppStateBlock v-else-if="loading" state="loading" />
    <AppStateBlock v-else-if="!dossier" state="error" :title="t('common.dossiers.loadError')"
      :action-label="t('categories.discovery.retry')" @action="reload++" />
    <template v-else>
      <DossierHero :key="dossier.id" :dossier="dossier">
        <template #actions>
          <AppButton v-if="coverStudioAvailable" variant="soft" :disabled="busy || showPicker || confirmDelete" @click="changeArtwork('dossier_avatar')">{{ studioText('changeAvatar') }}</AppButton>
          <AppButton v-if="coverStudioAvailable" variant="soft" :disabled="busy || showPicker || confirmDelete" @click="changeArtwork('dossier_banner')">{{ studioText('changeBanner') }}</AppButton>
          <AppButton type="primary" variant="solid" :disabled="busy || showPicker || confirmDelete" @click="edit">{{ t('common.dossiers.edit') }}</AppButton>
          <AppButton variant="soft" :disabled="busy || confirmDelete" :aria-expanded="showPicker" @click="showPicker = !showPicker">
            {{ t('common.dossiers.addResources') }}
          </AppButton>
          <AppIconButton :icon="dossier.pinned ? 'star-filled' : 'star-outline'" variant="soft"
            :label="t(dossier.pinned ? 'common.dossiers.unpin' : 'common.dossiers.pin')"
            :active="Boolean(dossier.pinned)" :disabled="busy || confirmDelete" @click="togglePin" />
          <AppIconButton icon="trash" danger :label="t('common.delete')" :disabled="busy || showPicker" @click="confirmDelete = true" />
        </template>
      </DossierHero>
      <DossierResourcePicker v-if="showPicker" :busy="busy" @close="showPicker = false" @attach="attach" />
      <section v-if="confirmDelete" class="delete-panel" :aria-label="t('common.delete')">
        <p>{{ t('common.dossiers.deletePrompt', { name: dossier.title }) }}</p>
        <AppButton variant="soft" :disabled="busy" @click="confirmDelete = false">{{ t('common.cancel') }}</AppButton>
        <AppButton type="danger" variant="solid" :disabled="busy" @click="remove">{{ t('common.delete') }}</AppButton>
      </section>
      <p v-if="mutationFailed" role="alert">{{ t('common.dossiers.saveError') }}</p>
      <section class="dossier-detail__gallery" :aria-label="t('common.dossiers.resources')">
        <h2>{{ t('common.dossiers.resources') }}</h2>
        <AppSegmentedControl v-model="mediaType" class="dossier-detail__filters" :options="mediaOptions" pressed
          :aria-label="t('common.filter')" />
        <AppStateBlock v-if="galleryLoading" state="loading" />
        <AppStateBlock v-else-if="galleryError" state="error" :title="t('common.dossiers.loadError')"
          :action-label="t('categories.discovery.retry')" @action="galleryReload++" />
        <AppStateBlock v-else-if="!items.length" state="empty" :title="t('search.noResults')" />
        <ResourceMasonryFeed v-else :items="items" :item-key="itemKey" :label="t('common.dossiers.resources')">
          <template #item="{ item }">
            <MediaCard :item="item" :type="mediaCardTypeForResource(item.resourceType)"
              :aggregate-type-label="item.entityKind === 'group' ? t('search.kinds.mediaGroup') : t('categories.types.' + item.resourceType)"
              :cover-identity="itemKey(item)" aggregate-read-only masonry is-electron-environment
              tabindex="0" role="group" :aria-label="item.name"
              @click="openItem(item)" @keydown.capture="handleKey($event, item)"
              @creator-click="navigateToEditorialFacet(baseRouter, $event, navigation)" />
          </template>
        </ResourceMasonryFeed>
        <nav v-if="!galleryError && (page > 0 || total > pageSize)" class="dossier-detail__pager" :aria-label="t('common.dossiers.resources')">
          <button type="button" class="btn" :disabled="page === 0 || galleryLoading" @click="page--">{{ t('categories.discovery.previous') }}</button>
          <span>{{ page + 1 }}</span>
          <button type="button" class="btn" :disabled="(page + 1) * pageSize >= total || galleryLoading" @click="page++">{{ t('categories.discovery.next') }}</button>
        </nav>
      </section>
      <DossierImageSequence v-if="selectedImage" :entries="items" :selected-id="selectedImage"
        :scope-key="imageScope" @close="selectedImage = null" />
      <MediaGroupDetailPanel v-if="group" :group="group" visible :editable="false" @close="group = null" />
    </template>
  </main>
</template>

<script setup lang="ts">
import AppButton from '../components/common/AppButton.vue'
import AppIconButton from '../components/common/AppIconButton.vue'
import AppSegmentedControl from '../components/common/AppSegmentedControl.vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter, type Router } from 'vue-router'
import { useWorkspaceStartRouteNavigation } from '../composables/useWorkspaceStartNavigation'
import type { MediaGroupData } from '../types/MediaGroup'
import MediaGroupDetailPanel from '../components/MediaGroupDetailPanel.vue'
import DossierRouteLink from '../components/dossier/DossierRouteLink.vue'
import AppIcon from '../components/common/AppIcon.vue'
import AppStateBlock from '../components/common/AppStateBlock.vue'
import MediaCard from '../components/MediaCard.vue'
import ResourceMasonryFeed from '../components/library-shell/ResourceMasonryFeed.vue'
import DossierImageSequence from '../components/dossier/DossierImageSequence.vue'
import DossierHero from '../components/dossier/DossierHero.vue'
import DossierResourcePicker from '../components/dossier/DossierResourcePicker.vue'
import { useDossierDisguise } from '../components/dossier/useDossierDisguise'
import { openDossierStudio, studioText } from '../components/dossier/dossierStudio'
import { dossierCoverTarget, type DossierCoverKind } from '../components/dossier/useDossierArtwork'
import { canOpenCoverStudio } from '../composables/useCoverOverride'
import { useResolvedCoverSource } from '../composables/useResolvedCoverSource'
import { openUnifiedCoverStudio, unifiedCoverStudioRequest } from '../composables/useUnifiedCoverStudio'
import { navigateToEditorialFacet } from '../utils/facetRoute'
import { openFacetResource } from '../utils/facetResourceActions'
import { mediaCardTypeForResource } from '../utils/resourceTypeRegistry'
import { isNestedQuickLookInteractiveTarget } from '../utils/quickLookShortcutGuards'
import notify from '../utils/NotificationService'
import type { Dossier, DossierEntity, DossierMediaType, DossierResourceItem } from '../types/dossiers'

const props = defineProps<{ dossierId: string }>()
const { t } = useI18n()
const baseRouter = useRouter()
const navigation = useWorkspaceStartRouteNavigation(baseRouter)
const router: Router = {
  ...baseRouter,
  push: async location => { await navigation.push(location) },
}
const disguised = useDossierDisguise()
const dossier = ref<Dossier | null>(null)
const coverStudioAvailable = computed(() => !disguised.value && canOpenCoverStudio())
const { url: defaultPortrait } = useResolvedCoverSource(() => dossier.value?.avatarResource?.coverPath)
const { url: defaultBanner } = useResolvedCoverSource(() => dossier.value?.bannerResource?.coverPath)
let ownedCoverRequest: typeof unifiedCoverStudioRequest.value = null
function closeArtwork() {
  if (ownedCoverRequest && unifiedCoverStudioRequest.value === ownedCoverRequest) unifiedCoverStudioRequest.value = null
  ownedCoverRequest = null
}
function changeArtwork(kind: DossierCoverKind) {
  const item = dossier.value
  if (!coverStudioAvailable.value || !canOpenCoverStudio() || !item || item.id !== props.dossierId) return
  const portrait = kind === 'dossier_avatar'
  openUnifiedCoverStudio(dossierCoverTarget(kind, item.id), {
    label: studioText(portrait ? 'changeAvatar' : 'changeBanner'),
    defaultSrc: (portrait ? defaultPortrait.value : defaultBanner.value) ?? undefined,
  })
  ownedCoverRequest = unifiedCoverStudioRequest.value
}
onBeforeUnmount(closeArtwork)
const loading = ref(false)
const group = ref<MediaGroupData | null>(null)
let groupRequest = 0
const reload = ref(0)
const galleryReload = ref(0)
const busy = ref(false)
const showPicker = ref(false)
const confirmDelete = ref(false)
const mutationFailed = ref(false)

const mediaTabs: DossierMediaType[] = ['all', 'manga', 'singleImage', 'video', 'games', 'readingAudio', 'mediaGroup', 'attachments']
const mediaOptions = computed(() => mediaTabs.map(value => ({
  value,
  label: t('common.dossiers.' + value),
  count: value === 'all' ? allCount.value : undefined,
  testId: 'dossier-media-' + value,
})))
const mediaType = ref<DossierMediaType>('all')
const items = ref<DossierResourceItem[]>([])
const galleryLoading = ref(false)
const galleryError = ref(false)
const page = ref(0)
const total = ref(0)
const pageSize = 48
const selectedImage = ref<string | null>(null)
const imageScope = computed(() => JSON.stringify([props.dossierId, mediaType.value, page.value]))
watch([imageScope, disguised, galleryReload], () => { selectedImage.value = null }, { flush: 'sync' })
const allCount = computed(() => Object.values(dossier.value?.counts ?? {}).reduce((sum, count) => sum + (count ?? 0), 0))
const itemKey = (item: DossierResourceItem) => JSON.stringify([item.entityKind, item.resourceType, item.resourceId])

watch([() => props.dossierId, disguised], () => {
  closeArtwork()
  groupRequest++
  group.value = null
  mediaType.value = 'all'
  page.value = 0
  showPicker.value = false
  confirmDelete.value = false
  mutationFailed.value = false
}, { flush: 'sync' })
watch(mediaType, () => { page.value = 0; groupRequest++ }, { flush: 'sync' })

watch([() => props.dossierId, disguised, reload], async ([id, hidden], _, cleanup) => {
  let current = true
  cleanup(() => { current = false })
  loading.value = !hidden
  dossier.value = null
  if (hidden) return
  try {
    const result = await window.electronAPI?.dossiers?.get(id)
    if (current && result?.success) dossier.value = result.item
  } catch {
    // A missing dossier and an unreadable dossier use the retry state.
  } finally {
    if (current) loading.value = false
  }
}, { immediate: true })

watch([() => props.dossierId, disguised, mediaType, page, galleryReload], async ([id, hidden, type, pageIndex], _, cleanup) => {
  let current = true
  cleanup(() => { current = false })
  items.value = []
  galleryLoading.value = !hidden
  galleryError.value = false
  if (hidden) return
  try {
    const result = await window.electronAPI?.dossiers?.resources(id, { mediaType: type, offset: pageIndex * pageSize, limit: pageSize })
    if (!current) return
    if (!result?.success) {
      galleryError.value = true
      return
    }
    items.value = result.items
    total.value = result.total
  } catch {
    if (current) galleryError.value = true
  } finally {
    if (current) galleryLoading.value = false
  }
}, { immediate: true })

async function openItem(item: DossierResourceItem) {
  if (disguised.value || !items.value.includes(item)) return
  if (item.entityKind === 'group') {
    const request = ++groupRequest
    const capture = navigation.capture()
    try {
      const result = await window.electronAPI?.mediaGroupGet?.({ groupId: item.resourceId })
      if (request !== groupRequest || disguised.value || !navigation.isCurrent(capture) || !items.value.includes(item)) return
      if (result?.ok && result.data) {
        group.value = result.data
        return
      }
    } catch {
      if (request !== groupRequest || disguised.value || !navigation.isCurrent(capture) || !items.value.includes(item)) return
    }
    notify.toast('error', '', t('common.dossiers.loadError'))
    return
  }
  groupRequest++
  if (item.entityKind === 'resource' && (item.resourceType === 'manga' || item.resourceType === 'singleImage')) {
    selectedImage.value = itemKey(item)
    return
  }
  const direct = ['video', 'novel', 'audio', 'audioFolder'].includes(item.resourceType)
  void openFacetResource(router, item, direct ? 'open' : 'detail', notify).catch(() => {
    notify.toast('error', '', t('common.dossiers.loadError'))
  })
}

function handleKey(event: KeyboardEvent, item: DossierResourceItem) {
  if (!['Enter', ' '].includes(event.key) || isNestedQuickLookInteractiveTarget(event.target, event.currentTarget)) return
  event.preventDefault()
  event.stopPropagation()
  openItem(item)
}

function refresh() {
  reload.value++
  galleryReload.value++
}

function edit() {
  const item = dossier.value
  if (!item || disguised.value) return
  openDossierStudio({ dossier: item, onSaved: id => { if (props.dossierId === id) refresh() } })
}

async function mutate(action: (id: string) => Promise<{ success: boolean }> | undefined, after: () => void | Promise<void>) {
  if (busy.value || disguised.value || !dossier.value) return
  const id = dossier.value.id
  busy.value = true
  mutationFailed.value = false
  const isCurrent = () => props.dossierId === id && !disguised.value
  try {
    const result = await action(id)
    if (!isCurrent()) return
    if (result?.success) await after()
    else mutationFailed.value = true
  } catch {
    if (isCurrent()) mutationFailed.value = true
  } finally {
    busy.value = false
  }
}

function togglePin() {
  const pinned = !dossier.value?.pinned
  return mutate(id => window.electronAPI?.dossiers?.update(id, { pinned }), refresh)
}

function attach(entities: DossierEntity[]) {
  return mutate(id => window.electronAPI?.dossiers?.attach(id, entities), () => {
    showPicker.value = false
    refresh()
  })
}

function remove() {
  return mutate(id => window.electronAPI?.dossiers?.remove(id), async () => {
    await router.push({ name: 'dossiers' })
  })
}
</script>

<style scoped>
.dossier-detail { container: dossier-detail / inline-size; min-width: 0; padding: var(--spacing-lg); max-width: 96rem; margin-inline: auto; display: grid; gap: var(--spacing-lg); }
.dossier-detail__back { display: inline-flex; align-items: center; gap: var(--spacing-xs); color: var(--text-primary); justify-self: start; }
.dossier-detail__gallery { min-width: 0; }
.dossier-detail__gallery h2 { font-size: var(--font-size-lg); margin: 0 0 var(--spacing-sm); }
.dossier-detail__filters { margin-bottom: var(--spacing-md); }
.dossier-detail__pager, .delete-panel { display: flex; flex-wrap: wrap; gap: var(--spacing-sm); align-items: center; margin-bottom: var(--spacing-md); }
.dossier-detail__pager { justify-content: center; margin-top: var(--spacing-md); }
.delete-panel { padding: var(--spacing-md); background: var(--bg-card); border: 1px solid var(--border-color); border-radius: var(--radius-md); }
.delete-panel p { flex: 1 1 15rem; margin: 0; }
</style>
