<template>
  <div v-if="visible && presentation === 'standalone'" class="mgdp-overlay" @mousedown.self="close" @keydown.capture="handleOverlayKeydown">
    <div
      ref="standaloneDialog"
      class="mgdp-content"
      role="dialog"
      aria-modal="true"
      :aria-label="group?.displayName?.trim() || t('common.mediaGroups.openDetail')"
      tabindex="-1"
      @mousedown.stop
    >
      <div class="mgdp-header">
        <div class="mgdp-heading">
          <h2>{{ group?.displayName?.trim() || t('common.mediaGroups.openDetail') }}</h2>
          <span v-if="group" class="mgdp-count">{{ t('collections.galleryMemberCount', { count: galleryLoading ? group.members.length : galleryTotal }) }}</span>
        </div>
        <button v-if="group && canOpenCoverStudio()" type="button" class="mgdp-btn" @click="changeGroupCover">更换封面</button>
        <button v-if="group && canOpenDossierStudio()" type="button" class="mgdp-btn"
          @click="openDossierEntity('mediaGroup', group.id)">{{ studioText('group') }}</button>
        <button ref="standaloneCloseButton" type="button" class="mgdp-close" @click="close" :aria-label="$t('common.close')">
          <AppIcon name="close" decorative size="16" />
        </button>
      </div>
      <div v-if="group" class="mgdp-body">
        <div v-if="!group.hasMain" class="mgdp-warning">{{ t('common.mediaGroups.mainMissingHint') }}</div>
        <MediaGroupGallery
          :group-id="group.id" :members="galleryMembers" :total="galleryTotal" :loading="galleryLoading"
          :loading-more="galleryLoadingMore" :has-more="galleryHasMore" :error="galleryError"
          :active-gif-member-id="activeGifMemberId" :active-gif-source="activeGifSource" :gif-busy="gifActivationPending"
          :album-pages="expandedAlbumPages" :expanded-album-member-id="expandedAlbumMemberId" hide-header-title
          @load-more="loadMoreGalleryMembers" @open-image="openImageMember" @play-video="playVideoMember" @toggle-gif="toggleGif"
          @toggle-album="toggleAlbumExpansion" @open-album-page="openAlbumPage" @stop-gif="stopGif"
        />
        <div v-if="editable" v-for="roleGroup in roleGroups" :key="roleGroup.key" class="mgdp-role-section">
          <h4 class="mgdp-role-title">{{ t('common.mediaGroups.' + roleGroup.label) }} ({{ roleGroup.members.length }})</h4>
          <div v-for="m in roleGroup.members" :key="m.id" class="mgdp-member">
            <span class="mgdp-member-type">{{ getResourceTypeLabel(m.resourceType) }}</span>
            <span class="mgdp-member-id">{{ memberLabel(m) }}</span>
            <span v-if="roleGroup.key !== 'main'" class="mgdp-member-actions">
              <button class="mgdp-btn-sm" @click="$emit('remove-member', m.id)">{{ t('common.mediaGroups.removeMember') }}</button>
            </span>
          </div>
        </div>
      </div>
      <div v-if="editable" class="mgdp-footer">
        <button class="mgdp-btn" @click="$emit('change-main')" :disabled="!group?.hasMain">{{ t('common.mediaGroups.changeMain') }}</button>
        <button class="mgdp-btn" @click="$emit('add-member')">{{ t('common.mediaGroups.addMember') }}</button>
        <button class="mgdp-btn mgdp-btn-danger" @click="$emit('dissolve')">{{ t('common.mediaGroups.dissolve') }}</button>
      </div>
    </div>
  </div>

  <section
    v-else-if="visible && presentation === 'context' && group"
    class="mgdp-context"
    :aria-label="contextGroupName || t('home.contextGroup')"
  >
    <div class="mgdp-context__summary">
      <button v-if="canOpenDossierStudio()" type="button" class="mgdp-btn"
        @click="openDossierEntity('mediaGroup', group.id)">{{ studioText('group') }}</button>
      <h3 class="mgdp-context__section-title">{{ t('home.contextGroup') }}</h3>
      <p v-if="!group.hasMain" class="mgdp-context__warning">{{ t('common.mediaGroups.mainMissing') }}</p>
    </div>

    <div v-if="!disguised" class="mgdp-context__cover">
      <ResolvedCoverImage :source="contextCoverSource" :owner-key="group.id"
        :override-target="contextCoverTarget" image-class="mgdp-context__cover-image" />
      <button v-if="canOpenCoverStudio()" type="button" class="mgdp-btn" @click="changeGroupCover">更换封面</button>
    </div>

    <p v-if="contextStatus === 'loading'" class="mgdp-context__state" role="status">
      {{ t('home.contextGroupLoading') }}
    </p>
    <div v-else-if="contextStatus === 'error'" class="mgdp-context__error" role="alert">
      <span>{{ t('home.contextGroupLoadFailed') }}</span>
      <button type="button" class="mgdp-btn mgdp-context__retry" @click="retryContextGroup">
        {{ t('home.retry') }}
      </button>
    </div>

    <div v-else-if="contextStatus === 'ready'" class="mgdp-context__roles">
      <section v-for="roleGroup in contextRoleGroups" :key="roleGroup.key" class="mgdp-context__role-section">
        <h4 class="mgdp-context__role-title">
          {{ t('common.mediaGroups.' + roleGroup.label) }} ({{ roleGroup.members.length }})
        </h4>
        <div class="mgdp-context__member-list">
          <div v-for="member in roleGroup.members" :key="member.memberId" class="mgdp-context__member-row">
            <button
              type="button"
              class="mgdp-context__member"
              :disabled="!member.clickable || member.selection === null"
              :aria-label="contextMemberAriaLabel(member)"
              data-testid="mgdp-context-member"
              :data-member-id="member.memberId"
              @click="selectContextMember(member)"
            >
              <span class="mgdp-context__member-name">
                {{ member.name || t('home.contextGroupMemberUnavailable') }}
              </span>
              <span v-if="member.format" class="mgdp-context__member-format">{{ member.format }}</span>
              <span v-if="!member.clickable" class="mgdp-context__member-unavailable">
                {{ t('home.contextGroupMemberUnavailable') }}
              </span>
            </button>
            <button
              v-if="editable && roleGroup.key !== 'main'"
              type="button"
              class="mgdp-btn-sm mgdp-context__remove"
              @click="$emit('remove-member', member.memberId)"
            >{{ t('common.mediaGroups.removeMember') }}</button>
          </div>
        </div>
      </section>
    </div>

    <MediaGroupGallery
      v-if="visible"
      :group-id="!disguised ? group.id : undefined" :members="galleryMembers" :total="galleryTotal" :loading="galleryLoading"
      :loading-more="galleryLoadingMore" :has-more="galleryHasMore" :error="galleryError"
      :active-gif-member-id="activeGifMemberId" :active-gif-source="activeGifSource" :gif-busy="gifActivationPending"
      :album-pages="expandedAlbumPages" :expanded-album-member-id="expandedAlbumMemberId"
      @load-more="loadMoreGalleryMembers" @open-image="openImageMember" @play-video="playVideoMember" @toggle-gif="toggleGif"
      @toggle-album="toggleAlbumExpansion" @open-album-page="openAlbumPage" @stop-gif="stopGif"
    />

    <div class="mgdp-context__actions">
      <button v-if="editable" type="button" class="mgdp-btn mgdp-btn-primary" @click="$emit('add-member')">
        {{ t('common.mediaGroups.addMember') }}
      </button>
      <button v-if="editable" type="button" class="mgdp-btn" @click="$emit('change-main')" :disabled="!group.hasMain">
        {{ t('common.mediaGroups.changeMain') }}
      </button>
      <button v-if="editable" type="button" class="mgdp-btn mgdp-btn-danger" @click="$emit('dissolve')">
        {{ t('common.mediaGroups.dissolve') }}
      </button>
    </div>
  </section>
  <ComicViewer
    v-if="viewerVisible"
    :visible="true"
    :album="viewerAlbum"
    :pages="viewerPages"
    :initial-page-index="viewerInitialPage"
    @close="closeViewer"
  />
</template>

<script lang="ts">
import { canOpenDossierStudio, openDossierEntity, studioText } from './dossier/dossierStudio'
import { defineComponent, computed, ref, watch, onBeforeUnmount, nextTick, type PropType } from 'vue'
import AppIcon from './common/AppIcon.vue'
import ResolvedCoverImage from './common/ResolvedCoverImage.vue'
import { useDossierDisguise } from './dossier/useDossierDisguise'
import ComicViewer from './ComicViewer.vue'
import MediaGroupGallery from './MediaGroupGallery.vue'
import i18n from '../locales'
import { useHomeContextGroup } from '../composables/useHomeContextGroup'
import type { HomeGroupMemberEntry, HomeGroupMemberSelection } from '../composables/useHomeContextGroup'
import { executeGuardedResourceAction } from '../services/executeGuardedResourceAction'
import { readImageResourceEntries, resolveImageResourceEntry } from '../utils/imageResourceEntries'
import { canOpenCoverStudio, type CoverTarget } from '../composables/useCoverOverride'
import { openUnifiedCoverStudio } from '../composables/useUnifiedCoverStudio'
import { localCoverUrl } from '../utils/localCoverUrl'
import type { MediaGroupData, MediaGroupMemberData, MediaGroupGalleryReadMember } from '../types/MediaGroup'

type MediaGroupPresentation = 'standalone' | 'context'

const ROLE_ORDER = ['main', 'cover', 'alternateVideo', 'gallery', 'subtitle', 'audioTrack', 'attachment']
const ROLE_LABELS: Record<string, string> = {
  main: 'mainResource',
  cover: 'cover',
  alternateVideo: 'alternateVideo',
  gallery: 'gallery',
  subtitle: 'subtitle',
  audioTrack: 'audioTrack',
  attachment: 'attachment',
}

export default defineComponent({
  name: 'MediaGroupDetailPanel',
  components: { AppIcon, ComicViewer, MediaGroupGallery, ResolvedCoverImage },
  props: {
    visible: { type: Boolean, default: false },
    group: { type: Object as PropType<MediaGroupData | null>, default: null },
    presentation: { type: String as PropType<MediaGroupPresentation>, default: 'standalone' },
    editable: { type: Boolean, default: true },
  },
  emits: {
    close: null,
    'change-main': null,
    'add-member': null,
    'remove-member': (memberId: string) => typeof memberId === 'string',
    dissolve: null,
    'select-member': (selection: HomeGroupMemberSelection) => Boolean(selection),
  },
  setup(props, { emit }) {
    const t = i18n.global.t as (key: string, params?: Record<string, unknown>) => string
    const galleryMembers = ref<MediaGroupGalleryReadMember[]>([])
    const disguised = useDossierDisguise()
    const contextCoverTarget = computed<CoverTarget | null>(() => props.group && !disguised.value
      ? { targetKind: 'media_group', targetType: '', targetId: props.group.id }
      : null)
    const contextCoverSource = computed(() => {
      const members = galleryMembers.value
      return members.find(member => member.role === 'cover')?.resource?.coverPath
        || members.find(member => member.role === 'main')?.resource?.coverPath
        || ''
    })
    const galleryTotal = ref(0)
    const galleryLoading = ref(false)
    const galleryLoadingMore = ref(false)
    const galleryError = ref('')
    const galleryOffset = ref(0)
    const viewerVisible = ref(false)
    const viewerAlbum = ref<Record<string, unknown> | null>(null)
    const viewerPages = ref<string[]>([])
    const viewerInitialPage = ref(0)
    const activeGifMemberId = ref<string | null>(null)
    const activeGifSource = ref('')
    const gifActivationPending = ref(false)
    let albumExpansionEpoch = 0
    const expandedAlbumMemberId = ref<string | null>(null)
    const expandedAlbumPages = ref<Record<string, string[]>>({})
    const standaloneDialog = ref<HTMLElement | null>(null)
    const standaloneCloseButton = ref<HTMLButtonElement | null>(null)
    let standaloneOpener: HTMLElement | null = null
    let standaloneFocusGeneration = 0
    let galleryGeneration = 0
    let gifActivationEpoch = 0
    let disposed = false
    const galleryPageRequests = new Map<string, Promise<void>>()

    const galleryHasMore = computed(() => galleryOffset.value < galleryTotal.value)
    const labelByResourceKey = computed(() => {
      const labels = new Map<string, string>()
      for (const member of galleryMembers.value) {
        if (!member.resource) continue
        const key = `${member.resource.resourceType}:${member.resource.id}`
        if (member.resource.name.trim()) labels.set(key, member.resource.name.trim())
      }
      return labels
    })

    function memberLabel(member: MediaGroupMemberData): string {
      return labelByResourceKey.value.get(`${member.resourceType}:${member.resourceId}`) || t('collections.unavailable')
    }

    function getResourceTypeLabel(type: string): string {
      const normalized = type.toLowerCase()
      const key = normalized === 'manga' || normalized === 'image' ? 'images'
        : normalized === 'singleimage' || normalized === 'single-image' ? 'singleImage'
          : normalized === 'game' ? 'games' : normalized
      return ['images', 'singleImage', 'video', 'games', 'novel', 'audio', 'other'].includes(key)
        ? t(`collections.resourceType.${key}`)
        : t('collections.unavailable')
    }

    async function readGalleryPage(offset: number, generation: number): Promise<void> {
      const group = props.group
      const api = window.electronAPI
      if (!group || !api?.mediaGroupReadGallery) {
        if (generation === galleryGeneration) {
          galleryTotal.value = 0
          galleryMembers.value = []
        }
        return
      }
      const requestKey = `${generation}:${offset}`
      const pendingRequest = galleryPageRequests.get(requestKey)
      if (pendingRequest) {
        await pendingRequest
        return
      }
      const loading = offset === 0 ? galleryLoading : galleryLoadingMore
      loading.value = true
      const request = (async () => {
        try {
          const result = await api.mediaGroupReadGallery({
            groupId: group.id,
            expectedVersion: group.version,
            limit: 500,
            offset,
          })
          if (disposed || generation !== galleryGeneration || props.group?.id !== group.id || props.group?.version !== group.version) return
          if (result.ok && result.data.groupId === group.id && result.data.version === group.version) {
            galleryTotal.value = result.data.total
            galleryOffset.value = offset + result.data.members.length
            galleryMembers.value = offset === 0
              ? result.data.members
              : [...galleryMembers.value, ...result.data.members]
            galleryError.value = ''
          } else {
            galleryError.value = t('collections.galleryLoadFailed')
          }
        } catch {
          if (!disposed && generation === galleryGeneration) galleryError.value = t('collections.galleryLoadFailed')
        } finally {
          if (!disposed && generation === galleryGeneration) loading.value = false
        }
      })()
      galleryPageRequests.set(requestKey, request)
      try {
        await request
      } finally {
        if (galleryPageRequests.get(requestKey) === request) galleryPageRequests.delete(requestKey)
      }
    }

    function resetGallery(): void {
      galleryGeneration += 1
      galleryPageRequests.clear()
      galleryMembers.value = []
      galleryTotal.value = 0
      galleryOffset.value = 0
      galleryError.value = ''
      galleryLoading.value = false
      galleryLoadingMore.value = false
      clearGifPlayback()
      clearAlbumExpansion()
      closeViewer()
      if (props.visible && props.group) void readGalleryPage(0, galleryGeneration)
    }

    async function loadMoreGalleryMembers(): Promise<void> {
      if (galleryLoading.value || galleryLoadingMore.value || !galleryHasMore.value) return
      await readGalleryPage(galleryOffset.value, galleryGeneration)
    }

    async function loadAllGalleryMembers(generation: number): Promise<void> {
      let requestCount = 0
      while (!disposed && generation === galleryGeneration && galleryHasMore.value && requestCount < 1000) {
        const previousOffset = galleryOffset.value
        await readGalleryPage(previousOffset, generation)
        if (galleryOffset.value <= previousOffset) return
        requestCount += 1
      }
    }

    function openViewer(resource: Record<string, unknown>, paths: string[], index = 0, name = ''): void {
      viewerAlbum.value = {
        id: String(resource.id ?? ''),
        resourceType: paths.length === 1 && /\.gif(?:$|[?#])/i.test(String(resource.resourcePath ?? paths[0] ?? ''))
          ? 'singleImage'
          : 'manga',
        name: name || String(resource.name ?? props.group?.displayName ?? ''),
        resourcePath: String(resource.resourcePath ?? paths[0] ?? ''),
      }
      viewerPages.value = paths
      viewerInitialPage.value = Math.max(0, Math.min(paths.length - 1, index))
      viewerVisible.value = paths.length > 0
    }

    function closeViewer(): void {
      viewerVisible.value = false
      viewerAlbum.value = null
      viewerPages.value = []
      viewerInitialPage.value = 0
    }

    function memberResource(member: MediaGroupGalleryReadMember): Record<string, unknown> {
      const nested = member.resource
      if (!nested) return {}
      return {
        ...nested,
        id: nested.id,
        resourceType: nested.resourceType,
        name: nested.name,
        resourcePath: nested.resourcePath,
        storageBinding: nested.storageBinding,
      }
    }

    async function openImageMember(member: MediaGroupGalleryReadMember, albumPageIndex = 0, albumEpoch?: number): Promise<void> {
      const generation = galleryGeneration
      const isCurrent = () => !disposed && generation === galleryGeneration && props.visible
        && (albumEpoch === undefined || albumEpoch === albumExpansionEpoch)
      clearGifPlayback()
      try {
        await loadAllGalleryMembers(generation)
        if (!isCurrent()) return
        const ordered = [...galleryMembers.value]
          .filter(candidate => ['still', 'gif', 'album'].includes(candidate.kind))
          .sort((a, b) => a.sortOrder - b.sortOrder)
        const selectedIndex = ordered.findIndex(candidate => candidate.memberId === member.memberId)
        if (selectedIndex < 0) throw new Error('SELECTED_MEMBER_UNAVAILABLE')
        const pagesByMember: string[][] = ordered.map(() => [])

        const resolveCandidate = async (index: number, allowDialog: boolean): Promise<void> => {
          const candidate = ordered[index]
          if (!candidate) return
          const resource = memberResource(candidate)
          if (typeof resource.resourcePath !== 'string' || !resource.resourcePath) return
          try {
            await executeGuardedResourceAction(resource, String(resource.resourceType), async resolvedPath => {
              if (!isCurrent()) return
              if (candidate.kind === 'album') {
                const listing = await readImageResourceEntries(window.electronAPI, resolvedPath)
                if (listing) pagesByMember[index] = listing.entries.map(entry => resolveImageResourceEntry(resolvedPath, entry, listing.archive))
              } else {
                pagesByMember[index] = [resolvedPath]
              }
            }, { allowDialog })
          } catch (error) {
            if (allowDialog) throw error
            // An unavailable neighbor is skipped; the explicitly selected
            // item still opens its useful partial sequence.
          }
        }

        // Resolve the activated item first so it alone may request a remount.
        await resolveCandidate(selectedIndex, true)
        if (!isCurrent()) return
        const neighborIndices = ordered.map((_candidate, index) => index).filter(index => index !== selectedIndex)
        let cursor = 0
        const workers = Array.from({ length: Math.min(12, neighborIndices.length) }, async () => {
          while (cursor < neighborIndices.length && isCurrent()) {
            const index = neighborIndices[cursor++]
            if (index !== undefined) await resolveCandidate(index, false)
          }
        })
        await Promise.all(workers)
        if (!isCurrent()) return
        const paths: string[] = []
        let initialPage = -1
        for (let index = 0; index < ordered.length; index += 1) {
          const itemPaths = pagesByMember[index] ?? []
          if (index === selectedIndex && itemPaths.length > 0) {
            initialPage = paths.length + (member.kind === 'album'
              ? Math.max(0, Math.min(itemPaths.length - 1, albumPageIndex))
              : 0)
          }
          paths.push(...itemPaths)
        }
        if (initialPage >= 0 && paths.length > 0) {
          const onlyAnimatedSingle = paths.length === 1 && member.kind === 'gif'
          openViewer({ resourceType: onlyAnimatedSingle ? 'singleImage' : 'manga', resourcePath: paths[initialPage] }, paths, initialPage, props.group?.displayName || member.resource?.name || '')
        } else {
          galleryError.value = t('collections.memberOpenFailed')
        }
      } catch {
        if (isCurrent()) galleryError.value = t('collections.memberOpenFailed')
      }
    }

    async function toggleGif(member: MediaGroupGalleryReadMember): Promise<void> {
      if (gifActivationPending.value) return
      if (activeGifMemberId.value === member.memberId) {
        clearGifPlayback()
        return
      }
      const resource = memberResource(member)
      if (typeof resource.resourcePath !== 'string' || !resource.resourcePath) return
      const generation = galleryGeneration
      const groupId = props.group?.id
      const activationEpoch = ++gifActivationEpoch
      const ownsActivation = (): boolean => activationEpoch === gifActivationEpoch
        && !disposed
        && generation === galleryGeneration
        && props.visible
        && props.group?.id === groupId
      gifActivationPending.value = true
      activeGifMemberId.value = null
      activeGifSource.value = ''
      try {
        await executeGuardedResourceAction(resource, String(resource.resourceType), async resolvedPath => {
          if (!ownsActivation()) return
          activeGifMemberId.value = member.memberId
          activeGifSource.value = localCoverUrl(resolvedPath)
        })
      } catch {
        if (ownsActivation()) galleryError.value = t('collections.memberOpenFailed')
      } finally {
        if (ownsActivation()) gifActivationPending.value = false
      }
    }

    async function toggleAlbumExpansion(member: MediaGroupGalleryReadMember): Promise<void> {
      const epoch = ++albumExpansionEpoch
      if (expandedAlbumMemberId.value === member.memberId) {
        expandedAlbumMemberId.value = null
        return
      }
      const resource = memberResource(member)
      if (typeof resource.resourcePath !== 'string' || !resource.resourcePath) return
      expandedAlbumMemberId.value = member.memberId
      const generation = galleryGeneration
      const groupId = props.group?.id
      const isCurrent = () => !disposed && generation === galleryGeneration && epoch === albumExpansionEpoch
        && props.visible && props.group?.id === groupId
      if (galleryError.value === t('collections.memberOpenFailed')) galleryError.value = ''
      try {
        await executeGuardedResourceAction(resource, String(resource.resourceType), async resolvedPath => {
          if (!isCurrent()) return
          const listing = await readImageResourceEntries(window.electronAPI, resolvedPath)
          if (!isCurrent()) return
          expandedAlbumPages.value = {
            ...expandedAlbumPages.value,
            [member.memberId]: listing?.entries.map(entry => resolveImageResourceEntry(resolvedPath, entry, listing.archive)) ?? [],
          }
        })
      } catch {
        if (isCurrent()) galleryError.value = t('collections.memberOpenFailed')
      } finally {
        if (isCurrent() && !expandedAlbumPages.value[member.memberId]) expandedAlbumMemberId.value = null
      }
    }

    function openAlbumPage(input: { member: MediaGroupGalleryReadMember; index: number }): void {
      if (expandedAlbumMemberId.value !== input.member.memberId || !expandedAlbumPages.value[input.member.memberId]?.[input.index]) return
      void openImageMember(input.member, input.index, albumExpansionEpoch)
    }

    function clearAlbumExpansion(): void {
      albumExpansionEpoch += 1
      expandedAlbumMemberId.value = null
      expandedAlbumPages.value = {}
    }

    function stopGif(): void {
      clearGifPlayback()
      clearAlbumExpansion()
    }

    function clearGifPlayback(): void {
      gifActivationEpoch += 1
      activeGifMemberId.value = null
      activeGifSource.value = ''
      gifActivationPending.value = false
    }

    async function playVideoMember(member: MediaGroupGalleryReadMember): Promise<void> {
      clearGifPlayback()
      const resource = memberResource(member)
      if (typeof resource.resourcePath !== 'string' || !resource.resourcePath) return
      const groupId = props.group?.id
      const generation = galleryGeneration
      if (galleryError.value === t('collections.memberOpenFailed')) galleryError.value = ''
      const video = { id: String(resource.id), name: String(resource.name), filePath: String(resource.resourcePath), storageBinding: resource.storageBinding }
      try {
        await executeGuardedResourceAction({
          id: video.id,
          resourceType: 'video',
          resourcePath: video.filePath,
          storageBinding: video.storageBinding,
          name: video.name,
        }, 'video', async (resolvedPath) => {
          if (disposed || generation !== galleryGeneration || !props.visible || props.group?.id !== groupId) return
          const { themePack, colorScheme } = document.documentElement.dataset
          const result = await window.electronAPI?.openVideoWindow?.(resolvedPath, {
            title: video.name,
            resourceId: video.id,
            ...(groupId ? { episodeScope: { kind: 'group', id: groupId } } : {}),
            width: 1200,
            height: 800,
            resizable: true,
            minimizable: true,
            maximizable: true,
            themePack,
            colorScheme,
          })
          if (!result?.success) throw new Error(result?.error || 'OPEN_FAILED')
        })
      } catch {
        if (!disposed && generation === galleryGeneration) galleryError.value = t('collections.memberOpenFailed')
      }
    }

    watch(() => [props.visible, props.group?.id, props.group?.version] as const, resetGallery, { immediate: true })
    watch(() => props.visible && props.presentation === 'standalone', async (open, wasOpen) => {
      const focusGeneration = ++standaloneFocusGeneration
      if (open && !wasOpen) {
        standaloneOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null
        await nextTick()
        if (focusGeneration !== standaloneFocusGeneration || !props.visible || props.presentation !== 'standalone') return
        if (standaloneCloseButton.value) standaloneCloseButton.value.focus()
        else standaloneDialog.value?.focus()
        return
      }
      if (!open && wasOpen) {
        const opener = standaloneOpener
        standaloneOpener = null
        await nextTick()
        if (focusGeneration !== standaloneFocusGeneration || props.visible && props.presentation === 'standalone') return
        if (opener?.isConnected) opener.focus()
      }
    }, { flush: 'post', immediate: true })
    onBeforeUnmount(() => {
      disposed = true
      galleryGeneration += 1
      standaloneFocusGeneration += 1
      closeViewer()
    })

    const roleGroups = computed(() => {
      if (!props.group) return []
      const map = new Map<string, MediaGroupMemberData[]>()
      for (const member of props.group.members) {
        if (!map.has(member.role)) map.set(member.role, [])
        map.get(member.role)?.push(member)
      }
      return ROLE_ORDER.filter(role => map.has(role)).map(role => ({
        key: role,
        label: ROLE_LABELS[role] || role,
        members: map.get(role) ?? [],
      }))
    })
    const contextGroup = useHomeContextGroup({
      getSource: () => ({ reference: null }),
      getDirectGroup: () => props.visible && props.presentation === 'context' ? props.group : null,
    })
    const contextStatus = computed(() => contextGroup.status.value)
    const contextGroupName = computed(() => contextGroup.groupName.value)
    const contextRoleGroups = computed(() => {
      const map = new Map<string, HomeGroupMemberEntry[]>()
      for (const member of contextGroup.members.value) {
        if (!map.has(member.role)) map.set(member.role, [])
        map.get(member.role)?.push(member)
      }
      return ROLE_ORDER.filter(role => map.has(role)).map(role => ({
        key: role,
        label: ROLE_LABELS[role] || role,
        members: map.get(role) ?? [],
      }))
    })

    function close(): void {
      emit('close')
    }

    function handleOverlayKeydown(event: KeyboardEvent): void {
      if (props.presentation !== 'standalone') return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
        return
      }
      if (event.key !== 'Tab') return
      const dialog = standaloneDialog.value
      if (!dialog) return
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(
        'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      )).filter(element => !element.hasAttribute('hidden') && element.getAttribute('aria-hidden') !== 'true')
      if (focusable.length === 0) {
        event.preventDefault()
        dialog.focus()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const active = document.activeElement
      if (active === dialog || (!event.shiftKey && active === last)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      } else if (event.shiftKey && (active === first || !dialog.contains(active))) {
        event.preventDefault()
        last.focus()
      }
    }

    function retryContextGroup(): void {
      void contextGroup.retry()
    }

    function contextMemberAriaLabel(member: HomeGroupMemberEntry): string {
      const name = member.name || t('home.contextGroupMemberUnavailable')
      const state = member.clickable
        ? t('home.contextGroupMemberClick')
        : t('home.contextGroupMemberUnavailable')
      return member.format ? `${name} · ${member.format} · ${state}` : `${name} · ${state}`
    }

    function selectContextMember(member: HomeGroupMemberEntry): void {
      if (props.presentation !== 'context' || !props.visible || !member.clickable || member.selection === null) return
      emit('select-member', member.selection)
    }

    return {
      t,
      canOpenDossierStudio,
      openDossierEntity,
      studioText,
      galleryMembers,
      galleryTotal,
      galleryLoading,
      galleryLoadingMore,
      galleryError,
      galleryHasMore,
      memberLabel,
      getResourceTypeLabel,
      openImageMember,
      playVideoMember,
      toggleGif,
      toggleAlbumExpansion,
      openAlbumPage,
      stopGif,
      activeGifMemberId,
      activeGifSource,
      gifActivationPending,
      expandedAlbumPages,
      expandedAlbumMemberId,
      viewerVisible,
      viewerAlbum,
      viewerPages,
      viewerInitialPage,
      closeViewer,
      loadMoreGalleryMembers,
      roleGroups,
      canOpenCoverStudio,
      disguised,
      contextCoverTarget,
      contextCoverSource,
      changeGroupCover: () => {
        if (props.group?.id) openUnifiedCoverStudio(
          { targetKind: 'media_group', targetType: '', targetId: props.group.id },
          { label: props.group.displayName },
        )
      },
      contextStatus,
      contextGroupName,
      contextRoleGroups,
      close,
      standaloneDialog,
      standaloneCloseButton,
      handleOverlayKeydown,
      retryContextGroup,
      contextMemberAriaLabel,
      selectContextMember,
    }
  },
})
</script>

<style scoped>
.mgdp-overlay { position: fixed; inset: 0; z-index: 3000; display: flex; align-items: center; justify-content: center; padding: clamp(12px, 3vw, 32px); background: color-mix(in srgb, var(--overlay-color, #10131a) 48%, transparent); backdrop-filter: blur(8px) saturate(115%); }
.mgdp-content { box-sizing: border-box; width: min(920px, 92vw); max-width: 100%; max-height: min(92vh, calc(100dvh - 24px)); overflow-y: auto; display: flex; flex-direction: column; border: 1px solid color-mix(in srgb, var(--border-color, rgba(128,128,128,.35)) 78%, transparent); border-radius: var(--radius-xl, 20px); background: color-mix(in srgb, var(--bg-card, #fff) 91%, transparent); color: var(--text-primary); box-shadow: var(--shadow-xl, 0 24px 72px rgba(0,0,0,.32)); backdrop-filter: blur(24px) saturate(140%); }
.mgdp-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 20px; border-bottom: 1px solid color-mix(in srgb, var(--border-color) 45%, transparent); }
.mgdp-heading { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; min-width: 0; }
.mgdp-header h2 { margin: 0; color: var(--text-primary); font-size: var(--font-size-2xl, 24px); font-weight: 700; letter-spacing: -0.02em; overflow-wrap: anywhere; min-width: 0; }
.mgdp-count { color: var(--text-tertiary); font-size: var(--font-size-sm, 12px); white-space: nowrap; }
.mgdp-close { display: inline-flex; flex: 0 0 auto; align-items: center; justify-content: center; min-width: 44px; min-height: 44px; border: none; border-radius: var(--radius-sm, .375rem); background: transparent; color: inherit; cursor: pointer; font-size: var(--font-size-base, .875rem); padding: 4px 8px; }
.mgdp-body { padding: 16px 20px; display: flex; flex-direction: column; gap: 16px; flex: 1; }
.mgdp-warning { padding: 10px 14px; border-radius: 8px; background: var(--status-error-soft, rgba(239,68,68,.1)); color: color-mix(in srgb, var(--status-error, #b91c1c) 65%, var(--text-primary)); font-size: var(--font-size-compact, .8125rem); }
.mgdp-role-section { display: flex; flex-direction: column; gap: 6px; }
.mgdp-role-title { margin: 0; color: var(--text-secondary); font-size: var(--font-size-compact, .8125rem); font-weight: var(--font-weight-semibold, 600); text-transform: capitalize; }
.mgdp-member { display: flex; align-items: center; gap: 10px; padding: 6px 10px; border-radius: 6px; background: rgba(128,128,128,.05); color: var(--text-primary); font-size: var(--font-size-base, .875rem); }
.mgdp-member-type { min-width: 60px; color: var(--text-secondary); font-size: var(--font-size-sm, .75rem); }
.mgdp-member-id { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mgdp-member-actions { display: flex; gap: 4px; }
.mgdp-btn-sm { min-width: 32px; min-height: 32px; padding: 4px 8px; color: var(--text-primary); font-size: var(--font-size-compact, .8125rem); font-weight: var(--font-weight-medium, 500); border: 1px solid var(--border-color, rgba(128,128,128,.3)); border-radius: var(--radius-sm, .375rem); background: transparent; cursor: pointer; }
.mgdp-footer { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 14px 20px; border-top: 1px solid color-mix(in srgb, var(--border-color) 45%, transparent); }
@media (max-width: 600px) { .mgdp-content { width: 100%; max-height: calc(100dvh - 16px); border-radius: var(--radius-lg, 16px); } .mgdp-body { padding: 12px; } .mgdp-header,.mgdp-footer { padding-inline: 14px; } }
.mgdp-btn { min-height: 36px; padding: 6px 16px; border: 1px solid var(--border-color, rgba(128,128,128,.35)); border-radius: var(--radius-sm, .375rem); background: transparent; color: var(--text-primary); cursor: pointer; font-size: var(--font-size-base, .875rem); font-weight: var(--font-weight-medium, 500); }
.mgdp-btn-danger { border-color: color-mix(in srgb, var(--status-error, #b91c1c) 55%, transparent); color: color-mix(in srgb, var(--status-error, #b91c1c) 65%, var(--text-primary)); }
.mgdp-btn:disabled { opacity: .5; cursor: not-allowed; }
.mgdp-close:focus-visible,.mgdp-content :is(.mgdp-btn,.mgdp-btn-sm):focus-visible,.mgdp-context button:focus-visible { outline: 2px solid var(--color-primary, var(--accent-color, #6e9ef8)); outline-offset: 2px; }
@media (pointer: coarse) { .mgdp-close,.mgdp-btn,.mgdp-btn-sm { min-height: 44px; } .mgdp-close,.mgdp-btn-sm { min-width: 44px; } }

.mgdp-context {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md, 0.75rem);
  min-width: 0;
  overflow-wrap: anywhere;
}
.mgdp-context__cover { display: grid; gap: var(--spacing-xs); }
.mgdp-context__cover:empty { display: none; }
.mgdp-context__cover :deep(.mgdp-context__cover-image) {
  display: block;
  inline-size: 100%;
  max-block-size: 10rem;
  aspect-ratio: 16 / 9;
  object-fit: cover;
  border-radius: var(--radius-lg);
}
.mgdp-context__summary,
.mgdp-context__role-section {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm, 0.5rem);
  min-width: 0;
}
.mgdp-context__section-title,
.mgdp-context__role-title {
  margin: 0;
  color: var(--text-primary, var(--text-color, inherit));
  font-size: var(--font-size-md, 1rem);
  font-weight: 600;
}
.mgdp-context__role-title { font-size: var(--font-size-compact, 0.8125rem); }
.mgdp-context__warning,
.mgdp-context__state,
.mgdp-context__error {
  margin: 0;
  color: var(--text-secondary, var(--text-muted, inherit));
  font-size: var(--font-size-sm, 0.875rem);
}
.mgdp-context__warning {
  padding: var(--spacing-sm, 0.5rem) var(--spacing-md, 0.75rem);
  border: 1px solid color-mix(in srgb, var(--status-error, #b91c1c) 28%, transparent);
  border-radius: var(--radius-md, 0.5rem);
  background: color-mix(in srgb, var(--status-error, #b91c1c) 8%, var(--bg-card, white));
  color: color-mix(in srgb, var(--status-error, #b91c1c) 65%, var(--text-primary));
}
.mgdp-context__error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-sm, 0.5rem);
}
.mgdp-context__retry { min-height: 44px; }
.mgdp-context__roles,
.mgdp-context__member-list {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md, 0.75rem);
  min-width: 0;
}
.mgdp-context__member-list { gap: var(--spacing-xs, 0.25rem); }
.mgdp-context__member-row {
  display: flex;
  align-items: stretch;
  gap: var(--spacing-sm, 0.5rem);
  min-width: 0;
}
.mgdp-context__member {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: var(--spacing-sm, 0.5rem);
  min-width: 0;
  min-height: 44px;
  padding: var(--spacing-sm, 0.5rem) var(--spacing-md, 0.75rem);
  border: 1px solid var(--border-color, rgba(128, 128, 128, 0.3));
  border-radius: var(--radius-md, 0.5rem);
  background: color-mix(in srgb, var(--bg-page, white) 45%, var(--bg-card, white));
  color: var(--text-primary, var(--text-color, inherit));
  font-size: var(--font-size-base, 0.875rem);
  text-align: start;
  cursor: pointer;
}
.mgdp-context__member:hover:not(:disabled) {
  border-color: var(--color-primary, var(--accent-color, #6e9ef8));
  background: color-mix(in srgb, var(--color-primary-soft, #eaf1ff) 58%, var(--bg-card, white));
}
.mgdp-context__member:disabled {
  cursor: default;
  background: color-mix(in srgb, var(--bg-page, white) 68%, var(--bg-card, white));
  color: var(--text-secondary, var(--text-muted, inherit));
}
.mgdp-context__member-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow-wrap: anywhere;
}
.mgdp-context__member-format,
.mgdp-context__member-unavailable {
  flex: 0 0 auto;
  color: var(--text-secondary, var(--text-muted, inherit));
  font-size: var(--font-size-xs, 0.75rem);
  overflow-wrap: anywhere;
}
.mgdp-context__remove {
  flex: 0 0 auto;
  min-width: 44px;
  min-height: 44px;
  padding: var(--spacing-xs, 0.25rem) var(--spacing-sm, 0.5rem);
  border-color: color-mix(in srgb, var(--status-error, #b91c1c) 38%, transparent);
  color: color-mix(in srgb, var(--status-error, #b91c1c) 65%, var(--text-primary));
}
.mgdp-context__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-sm, 0.5rem);
  padding-block-start: var(--spacing-md, 0.75rem);
  border-block-start: 1px solid var(--border-color, rgba(128, 128, 128, 0.3));
}
.mgdp-context__actions .mgdp-btn {
  min-width: 44px;
  min-height: 44px;
  padding: var(--spacing-sm, 0.5rem) var(--spacing-md, 0.75rem);
  font-size: var(--font-size-base, 0.875rem);
}
.mgdp-context__actions .mgdp-btn-primary {
  border-color: var(--color-primary, var(--accent-color, #6e9ef8));
  background: var(--color-primary, var(--accent-color, #6e9ef8));
  color: var(--text-on-accent, var(--bg-card, white));
}
.mgdp-context__actions .mgdp-btn-danger {
  border-color: color-mix(in srgb, var(--status-error, #b91c1c) 55%, transparent);
  color: color-mix(in srgb, var(--status-error, #b91c1c) 65%, var(--text-primary));
}
@media (max-width: 560px) {
  .mgdp-overlay { justify-content: stretch; }
  .mgdp-content { width: 100%; max-height: 100dvh; }
  .mgdp-body { padding: .75rem; }
  .mgdp-context__member-row { flex-direction: column; }
}
</style>

<style>
/* Group details use the same sheet, without separate solid header/footer slabs. */
:root[data-surface-material="frosted"] .mgdp-content {
  background: var(--surface-popover-background);
  background-image: var(--surface-sheet-highlight);
  color: var(--text-primary);
  border-inline-start: 1px solid var(--surface-border-color);
  backdrop-filter: var(--surface-sheet-filter);
  -webkit-backdrop-filter: var(--surface-sheet-filter);
  box-shadow: var(--surface-sheet-shadow);
}
:root[data-surface-material="frosted"] :is(.mgdp-member, .mgdp-context__member) {
  background: transparent;
}
:root[data-surface-material="frosted"] .mgdp-context__member:hover:not(:disabled) {
  background: var(--surface-card-background);
}
</style>
