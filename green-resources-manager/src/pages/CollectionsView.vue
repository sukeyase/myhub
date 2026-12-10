<template>
  <section class="grm-desktop-collections" :aria-label="$t('views.collections.name')">
    <div class="grm-desktop-collections__toolbar">
      <button
        type="button"
        class="grm-desktop-collections__primary-action"
        @click="openSmartPackageImport"
      >
        <AppIcon name="folder" decorative size="18" />
        <span>{{ $t('collections.importPackages') }}</span>
      </button>
      <button
        ref="addCollectionButton"
        type="button"
        class="grm-desktop-collections__secondary-action"
        :disabled="isSavingCollection || legacyCollectionsLoadState !== 'ready'"
        @click="showAddCollectionDialog($event)"
      >
        <AppIcon name="plus" decorative size="18" />
        <span>{{ $t('collections.addVideoCollection') }}</span>
      </button>
    </div>

    <section class="grm-desktop-collections__media-groups" :aria-label="$t('collections.mediaGroups')">
      <header class="grm-desktop-collections__section-header">
        <h2>{{ $t('collections.mediaGroups') }}</h2>
        <span>{{ galleryGroups.length }} / {{ galleryTotal }}</span>
      </header>
      <div class="grm-desktop-collections__search-row">
        <label class="grm-desktop-collections__search-label" for="media-group-search">{{ $t('collections.searchPlaceholder') }}</label>
        <input id="media-group-search" v-model="mediaGroupSearch" type="search" :placeholder="$t('collections.searchPlaceholder')" />
      </div>
      <div class="grm-desktop-collections__creator-chips" role="group" :aria-label="$t('collections.creatorFilter')">
        <button type="button" :aria-pressed="selectedCreator === ''" @click="selectedCreator = ''">{{ $t('collections.allCreators') }}</button>
        <button
          v-for="creator in visibleCreators"
          :key="creator"
          type="button"
          :aria-pressed="selectedCreator === creator"
          @click="selectedCreator = selectedCreator === creator ? '' : creator"
        >{{ creator }}</button>
      </div>
      <p v-if="galleryLoading && galleryGroups.length === 0" class="grm-desktop-collections__gallery-state" role="status">{{ $t('collections.galleryLoading') }}</p>
      <p v-else-if="galleryLoadFailed && galleryGroups.length === 0" class="grm-desktop-collections__gallery-state" role="alert">{{ $t('collections.galleryLoadFailed') }}</p>
      <p v-else-if="filteredMediaGroups.length === 0 && !galleryLoading" class="grm-desktop-collections__gallery-state">
        {{ galleryGroups.length === 0 ? $t('collections.noMediaGroups') : $t('collections.noSearchMatches') }}
      </p>
      <div v-if="filteredMediaGroups.length > 0" class="grm-desktop-collections__grid grm-desktop-collections__grid--media-groups">
        <article v-for="group in filteredMediaGroups" :key="group.id" class="grm-desktop-collections__group-tile">
        <button
          type="button"
          class="grm-desktop-collections__card grm-desktop-collections__media-group-card"
          :aria-label="$t('collections.openGroupDetail', { name: group.displayName || group.cover?.name || $t('collections.unavailable') })"
          @click="openMediaGroup(group)"
        >
          <MediaCardCover
            :default-cover="!groupCoverSources[group.id] && !groupPreviewPath(group)"
            :cover-key="group.id"
            :override-target="{ targetKind: 'media_group', targetType: '', targetId: group.id }"
            :source="groupCoverSources[group.id] || ''"
            :alt="group.displayName || group.cover?.name || $t('collections.unavailable')"
            :resource-path="groupPreviewPath(group)"
            :resource-type="group.cover?.resourceType || ''"
            :storage-binding="group.cover?.storageBinding || null"
            :manual-cover="Boolean(groupManualCoverPath(group))"
            :auto-preview-enabled="!disguiseMode && Boolean(groupPreviewPath(group))"
            :fallback-enabled="false"
            :cover-icon="group.cover?.resourceType === 'video' ? 'video' : group.cover?.resourceType === 'manga' ? 'manga' : 'single-image'"
          >
            <template #default="{ coverKey, coverImageAttributes, handleCoverLoad, handleCoverError }">
              <img :key="coverKey" v-bind="coverImageAttributes" @load="event => handleCoverLoad(event, coverKey)" @error="event => handleCoverError(event, coverKey)" />
            </template>
          </MediaCardCover>
          <div class="grm-desktop-collections__meta">
            <h3 class="grm-desktop-collections__title">{{ group.displayName || group.cover?.name || $t('collections.unavailable') }}</h3>
            <p v-if="group.creators?.length" class="grm-desktop-collections__creators">{{ group.creators.join(' · ') }}</p>
            <div class="grm-desktop-collections__counts" :aria-label="$t('collections.mediaCounts')">
              <span>{{ $t('collections.stillCount', { count: group.counts.image }) }}</span>
              <span>{{ $t('collections.gifCount', { count: group.counts.gif }) }}</span>
              <span>{{ $t('collections.videoCount', { count: group.counts.video }) }}</span>
            </div>
            <span class="grm-desktop-collections__member-total">{{ $t('collections.memberTotal', { count: group.memberCount }) }}</span>
          </div>
        </button>
        <button v-if="!disguiseMode && canChangeGroupCover()" type="button" class="grm-desktop-collections__cover-action" @click="changeGroupCover(group)">
          <AppIcon name="manga" decorative size="14" /> 更换封面
        </button>
        </article>
      </div>
      <p v-if="galleryLoading && galleryGroups.length > 0" class="grm-desktop-collections__gallery-state" role="status">{{ $t('collections.galleryLoading') }}</p>
      <p v-if="galleryLoadFailed && galleryGroups.length > 0" class="grm-desktop-collections__gallery-state" role="alert">{{ $t('collections.galleryLoadFailed') }}</p>
    </section>

    <div class="grm-desktop-collections__content">
      <p v-if="legacyCollectionsLoadState === 'loading'" class="grm-desktop-collections__gallery-state grm-desktop-collections__legacy-loading" role="status">
        {{ $t('collections.legacyCollectionsLoading') }}
      </p>
      <p v-else-if="legacyCollectionsLoadState === 'failed'" class="grm-desktop-collections__gallery-state grm-desktop-collections__legacy-load-error" role="alert">
        {{ $t('collections.legacyCollectionsLoadFailed') }}
      </p>
      <header v-else-if="showLegacySection" class="grm-desktop-collections__section-header grm-desktop-collections__legacy-header">
        <h2>{{ $t('collections.legacyVideoCollections') }}</h2>
        <span>{{ collections.length }}</span>
      </header>
      <section v-if="showLegacyEmptyState" class="grm-desktop-collections__empty-state">
        <div class="grm-desktop-collections__empty-mark" aria-hidden="true">
          <AppIcon name="folder" decorative size="30" />
        </div>
        <h3>{{ $t('collections.noCollections') }}</h3>
        <p>{{ $t('collections.createFirst') }}</p>
        <button
          type="button"
          class="grm-desktop-collections__secondary-action grm-desktop-collections__empty-action"
          :disabled="isSavingCollection || legacyCollectionsLoadState !== 'ready'"
          @click="showAddCollectionDialog($event)"
        >
          <AppIcon name="plus" decorative size="18" />
          <span>{{ $t('collections.addVideoCollection') }}</span>
        </button>
      </section>

      <div v-else-if="legacyCollectionsLoadState === 'ready' && collections.length > 0" class="grm-desktop-collections__grid grm-desktop-collections__grid--legacy">
        <article
          v-for="c in collections"
          :key="c.id"
          class="grm-desktop-collections__card"
        >
          <div v-if="c.thumbnail" class="grm-desktop-collections__thumbnail">
            <img :src="resolveThumbnail(c.thumbnail)" :alt="c.name" loading="lazy" />
          </div>
          <div
            v-else
            class="grm-desktop-collections__thumbnail grm-desktop-collections__thumbnail-placeholder"
            role="img"
            :aria-label="$t('collections.noThumbnail')"
          >
            <AppIcon name="video" decorative size="26" />
            <span>{{ $t('collections.noThumbnail') }}</span>
          </div>
          <div class="grm-desktop-collections__meta">
            <h3 class="grm-desktop-collections__title">{{ c.name }}</h3>
            <p class="grm-desktop-collections__video-count">
              <AppIcon name="video" decorative size="16" />
              <span>{{ $t('collections.containsVideos', { count: c.videoIds?.length ?? 0 }) }}</span>
            </p>
          </div>
        </article>
      </div>
    </div>

    <MediaGroupDetailPanel
      :visible="Boolean(selectedMediaGroup)"
      :group="selectedMediaGroup"
      :editable="false"
      @close="closeMediaGroup"
    />

    <Teleport to="body">
      <div
        v-if="showAddDialog"
        class="grm-desktop-collections__overlay"
        @click.self="closeAddCollectionDialog"
      >
        <section
          ref="dialogPanel"
          class="grm-desktop-collections__dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="collections-dialog-title"
          :aria-busy="isSavingCollection ? 'true' : 'false'"
          tabindex="-1"
          @keydown.capture="handleDialogKeydown"
        >
          <header class="grm-desktop-collections__dialog-header">
            <div class="grm-desktop-collections__dialog-heading">
              <p class="grm-desktop-collections__dialog-context">{{ $t('views.collections.name') }}</p>
              <h3 id="collections-dialog-title">{{ $t('collections.addCollection') }}</h3>
            </div>
            <button
              type="button"
              class="grm-desktop-collections__icon-action"
              :aria-label="$t('common.close')"
              :disabled="isSavingCollection"
              @click="closeAddCollectionDialog"
            >
              <AppIcon name="close" decorative size="18" />
            </button>
          </header>

          <div class="grm-desktop-collections__dialog-body">
            <form
              class="grm-desktop-collections__form"
              :aria-busy="isSavingCollection ? 'true' : 'false'"
              @submit.prevent="addCollection"
              @click.capture="preventNestedActionSubmit"
            >
              <fieldset
                class="grm-desktop-collections__fields-grid"
                :disabled="isSavingCollection"
              >
                <FormField
                  class="grm-desktop-collections__field grm-desktop-collections__field--name"
                  :label="$t('collections.collectionName')"
                  type="text"
                  :modelValue="newCollection.name"
                  @update:modelValue="updateDraftField('name', $event)"
                  :placeholder="$t('collections.collectionNamePlaceholder')"
                />

                <FormField
                  class="grm-desktop-collections__field grm-desktop-collections__field--series"
                  :label="$t('collections.seriesName')"
                  type="text"
                  :modelValue="newCollection.series"
                  @update:modelValue="updateDraftField('series', $event)"
                  :placeholder="$t('collections.seriesNamePlaceholder')"
                />

                <FormField
                  class="grm-desktop-collections__field grm-desktop-collections__field--actors"
                  :label="$t('collections.actors')"
                  type="text"
                  :modelValue="actorsInput"
                  @update:modelValue="updateDraftField('actorsInput', $event)"
                  :placeholder="$t('collections.actorsPlaceholder')"
                  @blur="parseActors"
                />

                <FormField
                  class="grm-desktop-collections__field grm-desktop-collections__field--tags"
                  :label="$t('collections.tags')"
                  type="tags"
                  :modelValue="newCollection.tags"
                  @update:modelValue="updateDraftField('tags', $event)"
                  :tagInput="tagsInput"
                  @update:tagInput="updateTagsInput"
                  @add-tag="addTag"
                  @remove-tag="removeTag"
                />

                <FormField
                  class="grm-desktop-collections__field grm-desktop-collections__field--full grm-desktop-collections__field--description"
                  :label="$t('collections.description')"
                  type="textarea"
                  :modelValue="newCollection.description"
                  @update:modelValue="updateDraftField('description', $event)"
                  :placeholder="$t('collections.descriptionPlaceholder')"
                  :rows="3"
                />

                <div
                  class="grm-desktop-collections__field grm-desktop-collections__field--full grm-desktop-collections__video-field"
                  :inert="isSavingCollection"
                  :aria-disabled="isSavingCollection ? 'true' : 'false'"
                >
                  <label class="grm-desktop-collections__field-label">{{ $t('collections.selectVideos') }}</label>
                  <VideoSelector
                    :videos="videos"
                    :selectedVideos="newCollection.videoIds"
                    :title="$t('collections.selectVideosTitle')"
                    @update:selectedVideos="handleVideoSelection"
                  />
                </div>

                <FormField
                  class="grm-desktop-collections__field grm-desktop-collections__field--full grm-desktop-collections__field--thumbnail"
                  :label="$t('collections.thumbnail')"
                  type="file"
                  :modelValue="newCollection.thumbnail"
                  @update:modelValue="updateDraftField('thumbnail', $event)"
                  :placeholder="$t('collections.thumbnailPlaceholder')"
                  @browse="selectThumbnailFile"
                />
              </fieldset>
            </form>
            <p
              v-if="isSavingCollection"
              class="grm-desktop-collections__save-feedback grm-desktop-collections__save-status"
              role="status"
              aria-live="polite"
            >{{ $t('collections.saving') }}</p>
            <p
              v-else-if="saveFailed"
              class="grm-desktop-collections__save-feedback grm-desktop-collections__save-error"
              role="alert"
            >{{ $t('collections.saveFailed') }}</p>
          </div>

          <footer class="grm-desktop-collections__dialog-footer">
            <button
              type="button"
              class="grm-desktop-collections__secondary-action"
              :disabled="isSavingCollection"
              @click="closeAddCollectionDialog"
            >{{ $t('common.cancel') }}</button>
            <button
              type="button"
              class="grm-desktop-collections__primary-action"
              :disabled="isSavingCollection"
              @click="addCollection"
            >{{ $t('collections.createCollection') }}</button>
          </footer>
        </section>
      </div>
    </Teleport>
  </section>
</template>

<script>
import VideoManager from '../utils/VideoManager.ts'
import saveManager from '../utils/SaveManager.ts'
import FormField from '../components/FormField.vue'
import VideoSelector from './video/VideoSelector.vue'
import AppIcon from '../components/common/AppIcon.vue'
import { canOpenCoverStudio } from '../composables/useCoverOverride'
import { openUnifiedCoverStudio } from '../composables/useUnifiedCoverStudio'
import MediaCardCover from '../components/media-card/MediaCardCover.vue'
import MediaGroupDetailPanel from '../components/MediaGroupDetailPanel.vue'
import coverManager from '../utils/CoverManager.ts'
import { isDisguiseModeEnabled } from '../utils/disguiseMode'
import { emitRendererEvent } from '../services/rendererEventBus'

export default {
  name: 'CollectionsView',
  components: { FormField, VideoSelector, AppIcon, MediaCardCover, MediaGroupDetailPanel },
  computed: {
    visibleCreators() {
      const query = this.mediaGroupSearch.trim().toLocaleLowerCase()
      const creators = [...new Set(this.galleryGroups.flatMap(group => [
        ...(Array.isArray(group.creators) ? group.creators : []),
        ...(typeof group.creatorName === 'string' ? [group.creatorName] : []),
      ]))]
      return creators
        .filter(name => name.trim().length > 0 && (!query || name.toLocaleLowerCase().includes(query)))
        .sort((a, b) => a.localeCompare(b))
    },
    filteredMediaGroups() {
      const query = this.mediaGroupSearch.trim().toLocaleLowerCase()
      return this.galleryGroups.filter(group => {
        const creators = [
          ...(Array.isArray(group.creators) ? group.creators : []),
          ...(typeof group.creatorName === 'string' ? [group.creatorName] : []),
        ]
        if (this.selectedCreator && !creators.includes(this.selectedCreator)) return false
        if (!query) return true
        const haystack = [group.displayName, group.cover?.name, ...creators].filter(Boolean).join(' ').toLocaleLowerCase()
        return haystack.includes(query)
      })
    },
    showLegacyEmptyState() {
      return this.legacyCollectionsLoadState === 'ready' && this.collections.length === 0 &&
        this.galleryGroups.length === 0 && !this.galleryLoading && !this.galleryLoadFailed
    },
    showLegacySection() {
      return this.legacyCollectionsLoadState === 'ready' && (this.collections.length > 0 || this.showLegacyEmptyState)
    },
  },
  watch: {
    '$route.query.groupId'() { this.syncRouteGroup() },
  },
  data() {
    return {
      videoManager: null,
      videos: [],
      collections: [],
      galleryGroups: [],
      galleryTotal: 0,
      galleryLoading: false,
      galleryLoadFailed: false,
      mediaGroupSearch: '',
      selectedCreator: '',
      selectedMediaGroup: null,
      groupCoverSources: {},
      groupCoverPending: {},
      disguiseMode: isDisguiseModeEnabled(),
      galleryGeneration: 0,
      mediaGroupDetailGeneration: 0,
      mediaGroupEventUnsubscribe: null,
      mediaGroupRefreshTimer: null,
      showAddDialog: false,
      legacyCollectionsLoadState: 'loading',
      isSavingCollection: false,
      saveFailed: false,
      isViewActive: true,
      dialogFocusToken: 0,
      newCollection: {
        name: '',
        description: '',
        tags: [],
        actors: [],
        series: '',
        videoIds: [],
        thumbnail: ''
      },
      actorsInput: '',
      tagsInput: '',
      dialogReturnFocus: null
    }
  },
  async mounted() {
    this.disguiseMode = isDisguiseModeEnabled()
    window.addEventListener('disguise-mode-changed', this.syncDisguiseMode)
    const bridge = window.electronAPI
    if (typeof bridge?.onMediaGroupsChanged === 'function') {
      this.mediaGroupEventUnsubscribe = bridge.onMediaGroupsChanged(() => {
        if (!this.isViewActive || this.mediaGroupRefreshTimer !== null) return
        this.mediaGroupRefreshTimer = window.setTimeout(() => {
          this.mediaGroupRefreshTimer = null
          if (this.isViewActive) void this.loadMediaGroups()
        }, 40)
      })
    }
    void this.loadMediaGroups()
    void this.loadLegacyCollections()
    void this.loadVideos()
  },
  beforeUnmount() {
    this.isViewActive = false
    this.dialogFocusToken += 1
    this.galleryGeneration += 1
    this.mediaGroupDetailGeneration += 1
    if (this.mediaGroupRefreshTimer !== null) window.clearTimeout(this.mediaGroupRefreshTimer)
    this.mediaGroupRefreshTimer = null
    if (typeof this.mediaGroupEventUnsubscribe === 'function') this.mediaGroupEventUnsubscribe()
    this.mediaGroupEventUnsubscribe = null
    window.removeEventListener('disguise-mode-changed', this.syncDisguiseMode)
  },
  methods: {
    async loadLegacyCollections() {
      try {
        const collections = await saveManager.loadCollections()
        if (!this.isViewActive) return
        this.collections = collections
        this.legacyCollectionsLoadState = 'ready'
      } catch {
        if (!this.isViewActive) return
        this.legacyCollectionsLoadState = 'failed'
      }
    },
    async loadVideos() {
      try {
        this.videoManager = new VideoManager()
        await this.videoManager.loadVideos()
        if (!this.isViewActive) return
        this.videos = this.videoManager.getVideos()
      } catch (e) {
        if (!this.isViewActive) return
        console.warn('加载视频列表失败（合集页可先不依赖）:', e)
        this.videos = []
      }
    },
    openSmartPackageImport() {
      emitRendererEvent('collections-open-smart-package-import', undefined)
    },
    async loadMediaGroups() {
      const bridge = window.electronAPI
      const generation = ++this.galleryGeneration
      this.galleryLoading = true
      this.galleryLoadFailed = false
      this.galleryGroups = []
      this.galleryTotal = 0
      this.groupCoverSources = {}
      this.groupCoverPending = {}
      if (!bridge || typeof bridge.mediaGroupListGallery !== 'function') {
        this.galleryLoading = false
        return
      }
      let offset = 0
      let total = 0
      const limit = 100
      try {
        do {
          const result = await bridge.mediaGroupListGallery({ limit, offset })
          if (!this.isViewActive || generation !== this.galleryGeneration) return
          if (!result || result.ok !== true || !Array.isArray(result.data?.groups)) {
            this.galleryLoadFailed = true
            return
          }
          total = result.data.total
          if (!Number.isSafeInteger(total) || total < 0) {
            this.galleryLoadFailed = true
            return
          }
          this.galleryTotal = total
          const current = new Set(this.galleryGroups.map(group => group.id))
          const appended = result.data.groups.filter(group => !current.has(group.id))
          this.galleryGroups = [...this.galleryGroups, ...appended]
          if (appended.length > 0) void this.resolveGroupCoverSources(generation, appended)
          const received = result.data.groups.length
          if (received === 0) {
            if (offset < total) this.galleryLoadFailed = true
            break
          }
          offset += received
        } while (offset < total)
        if (!this.isViewActive || generation !== this.galleryGeneration) return
        this.galleryLoading = false
        await this.syncRouteGroup()
      } catch {
        if (this.isViewActive && generation === this.galleryGeneration) this.galleryLoadFailed = true
      } finally {
        if (this.isViewActive && generation === this.galleryGeneration) this.galleryLoading = false
      }
    },
    groupPreviewPath(group) {
      return !this.disguiseMode && typeof group?.cover?.resourcePath === 'string' ? group.cover.resourcePath : ''
    },
    groupManualCoverPath(group) {
      if (this.disguiseMode || !group?.cover) return ''
      const cover = group.cover
      const candidate = typeof cover.coverPath === 'string' ? cover.coverPath : ''
      const source = typeof cover.sourcePath === 'string' ? cover.sourcePath : ''
      const resourcePath = typeof cover.resourcePath === 'string' ? cover.resourcePath : ''
      const manual = (candidate && candidate !== resourcePath ? candidate : '')
        || (source && source !== resourcePath ? source : '')
      return manual && /\.(?:jpe?g|png|webp|avif|bmp)(?:$|[?#])/i.test(manual) ? manual : ''
    },
    async resolveGroupCoverSources(generation, groups = this.galleryGroups) {
      if (this.disguiseMode) return
      const candidates = groups
        .map(group => ({ id: group.id, path: this.groupManualCoverPath(group) }))
        .filter(item => item.path && !this.groupCoverSources[item.id] && !this.groupCoverPending[item.id])
      let cursor = 0
      const workers = Array.from({ length: Math.min(6, candidates.length) }, async () => {
        while (cursor < candidates.length) {
          const candidate = candidates[cursor++]
          this.groupCoverPending = { ...this.groupCoverPending, [candidate.id]: true }
          try {
            const url = await coverManager.getCoverUrl(candidate.path)
            if (!this.isViewActive || generation !== this.galleryGeneration || this.disguiseMode) continue
            if (url) this.groupCoverSources = { ...this.groupCoverSources, [candidate.id]: url }
          } catch {
            // A missing optional manual cover leaves the trusted resource preview in place.
          } finally {
            const pending = { ...this.groupCoverPending }
            delete pending[candidate.id]
            this.groupCoverPending = pending
          }
        }
      })
      await Promise.all(workers)
    },
    syncDisguiseMode() {
      this.disguiseMode = isDisguiseModeEnabled()
      if (this.disguiseMode) this.groupCoverSources = {}
      else void this.resolveGroupCoverSources(this.galleryGeneration)
    },
    canChangeGroupCover: canOpenCoverStudio,
    changeGroupCover(group) {
      openUnifiedCoverStudio({ targetKind: 'media_group', targetType: '', targetId: group.id }, {
        defaultSrc: this.groupCoverSources[group.id] || '', label: group.displayName,
      })
    },
    async openMediaGroup(summary) {
      const api = window.electronAPI
      if (!this.isViewActive || !api?.mediaGroupGet) return
      const generation = ++this.mediaGroupDetailGeneration
      try {
        const result = await api.mediaGroupGet({ groupId: summary.id })
        if (!this.isViewActive || generation !== this.mediaGroupDetailGeneration) return
        if (result?.ok && result.data?.id === summary.id) this.selectedMediaGroup = result.data
      } catch {
        // The detail panel stays closed if the authoritative group read fails.
      }
    },
    closeMediaGroup() {
      this.mediaGroupDetailGeneration += 1
      this.selectedMediaGroup = null
    },
    async syncRouteGroup() {
      const groupId = this.$route?.query?.groupId
      if (typeof groupId !== 'string' || !groupId || !this.isViewActive || this.galleryLoading) return
      if (this.selectedMediaGroup?.id === groupId) return
      const group = this.galleryGroups.find(item => item.id === groupId)
      if (group) await this.openMediaGroup(group)
    },
    showAddCollectionDialog(event) {
      if (this.isSavingCollection || !this.isViewActive || this.legacyCollectionsLoadState !== 'ready') return
      this.dialogFocusToken += 1
      const focusToken = this.dialogFocusToken
      const trigger = event && event.currentTarget
      this.dialogReturnFocus = trigger && typeof trigger.focus === 'function'
        ? trigger
        : this.$refs.addCollectionButton
      this.resetNewCollection()
      this.showAddDialog = true
      this.$nextTick(() => {
        if (!this.isViewActive || !this.showAddDialog || this.dialogFocusToken !== focusToken) return
        const dialog = this.$refs.dialogPanel
        const firstField = dialog && dialog.querySelector('input:not(:disabled), textarea:not(:disabled), select:not(:disabled)')
        if (firstField) firstField.focus()
        else if (dialog) dialog.focus()
      })
    },
    closeAddCollectionDialog() {
      if (this.isSavingCollection || !this.isViewActive) return
      this.dialogFocusToken += 1
      const focusToken = this.dialogFocusToken
      this.showAddDialog = false
      this.resetNewCollection()
      const trigger = this.dialogReturnFocus
      this.dialogReturnFocus = null
      this.$nextTick(() => {
        if (!this.isViewActive || this.showAddDialog || this.dialogFocusToken !== focusToken) return
        const target = trigger && trigger.isConnected ? trigger : this.$refs.addCollectionButton
        if (target && typeof target.focus === 'function') target.focus()
      })
    },
    handleDialogKeydown(event) {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        this.closeAddCollectionDialog()
        return
      }
      if (event.key !== 'Tab') return

      const dialog = this.$refs.dialogPanel
      if (!dialog) return
      const focusable = Array.from(dialog.querySelectorAll(
        'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])'
      )).filter(element => !element.hasAttribute('hidden') && element.getAttribute('aria-hidden') !== 'true')
      if (focusable.length === 0) {
        event.preventDefault()
        dialog.focus()
        return
      }

      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const active = document.activeElement
      if (active === dialog) {
        event.preventDefault()
        const target = event.shiftKey ? last : first
        target.focus()
      } else if (event.shiftKey && (active === first || !dialog.contains(active))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
        event.preventDefault()
        first.focus()
      }
    },
    preventNestedActionSubmit(event) {
      const target = event.target
      if (target && typeof target.closest === 'function' && target.closest('.btn-browse, .btn-clear')) {
        event.preventDefault()
      }
    },
    resetNewCollection() {
      this.newCollection = {
        name: '',
        description: '',
        tags: [],
        actors: [],
        series: '',
        videoIds: [],
        thumbnail: ''
      }
      this.actorsInput = ''
      this.tagsInput = ''
      this.saveFailed = false
    },
    parseActors() {
      if (this.isSavingCollection || !this.isViewActive) return
      if (this.actorsInput.trim()) {
        this.newCollection.actors = this.actorsInput.split(',').map(s => s.trim()).filter(Boolean)
      }
    },
    addTag() {
      if (this.isSavingCollection || !this.isViewActive) return
      const tag = this.tagsInput.trim()
      if (tag && !this.newCollection.tags.includes(tag)) {
        this.newCollection.tags.push(tag)
        this.tagsInput = ''
      }
    },
    removeTag(index) {
      if (this.isSavingCollection || !this.isViewActive) return
      this.newCollection.tags.splice(index, 1)
    },
    updateDraftField(field, value) {
      if (this.isSavingCollection || !this.isViewActive) return
      if (field === 'actorsInput') {
        this.actorsInput = value
        return
      }
      if (field === 'tags') {
        this.newCollection.tags = Array.isArray(value) ? [...value] : []
        return
      }
      if (field === 'name' || field === 'series' || field === 'description' || field === 'thumbnail') {
        this.newCollection[field] = value
      }
    },
    updateTagsInput(value) {
      if (this.isSavingCollection || !this.isViewActive) return
      this.tagsInput = value
    },
    handleVideoSelection(selectedVideoIds) {
      if (this.isSavingCollection || !this.isViewActive) return
      this.newCollection.videoIds = Array.isArray(selectedVideoIds) ? [...selectedVideoIds] : []
    },
    async selectThumbnailFile() {
      if (this.isSavingCollection || !this.isViewActive) return
      try {
        if (window.electronAPI && window.electronAPI.selectImageFile) {
          const filePath = await window.electronAPI.selectImageFile()
          if (this.isSavingCollection || !this.isViewActive) return
          if (filePath) this.newCollection.thumbnail = filePath
        }
      } catch (e) {
        console.warn('选择缩略图失败:', e)
      }
    },
    async addCollection() {
      if (this.isSavingCollection || !this.isViewActive || this.legacyCollectionsLoadState !== 'ready') return
      if (!this.newCollection.name || !this.newCollection.name.trim()) {
        alert('请填写合集名称')
        return
      }
      const payload = {
        ...this.newCollection,
        tags: [...this.newCollection.tags],
        actors: [...this.newCollection.actors],
        videoIds: [...this.newCollection.videoIds],
        id: Date.now().toString() + Math.random().toString(36).slice(2, 8)
      }
      const candidateCollections = [payload, ...this.collections]
      this.saveFailed = false
      this.isSavingCollection = true
      const pendingFocusToken = this.dialogFocusToken
      this.$nextTick(() => {
        if (!this.isViewActive || !this.isSavingCollection || this.dialogFocusToken !== pendingFocusToken) return
        const dialog = this.$refs.dialogPanel
        if (dialog) dialog.focus()
      })
      let saved = false
      try {
        saved = (await saveManager.saveCollections(candidateCollections)) === true
      } catch (e) {
        console.warn('保存合集失败:', e)
      } finally {
        if (this.isViewActive) this.isSavingCollection = false
      }

      if (!this.isViewActive) return
      if (!saved) {
        this.saveFailed = true
        return
      }

      this.collections = candidateCollections
      this.closeAddCollectionDialog()
    },
    resolveThumbnail(thumbnail) {
      return thumbnail || '/icon.svg'
    }
  }
}
</script>

<style scoped>
.grm-desktop-collections {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  color: var(--text-primary);
}

.grm-desktop-collections__toolbar {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 10px;
  padding: 16px clamp(16px, 2.2vw, 28px);
  border-bottom: 1px solid var(--border-color);
  background: color-mix(in srgb, var(--bg-card) 72%, transparent);
}

.grm-desktop-collections__content {
  flex: 0 0 auto;
  min-width: 0;
  min-height: auto;
  overflow: visible;
  padding: clamp(16px, 2.2vw, 28px);
}

.grm-desktop-collections__media-groups { padding: clamp(16px, 2.2vw, 28px); border-bottom: 1px solid var(--border-color); }
.grm-desktop-collections__section-header { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; width: min(100%, 1440px); margin: 0 auto 14px; }
.grm-desktop-collections__section-header h2 { margin: 0; color: var(--text-primary); font-size: var(--font-size-lg); font-weight: var(--font-weight-semibold); }
.grm-desktop-collections__section-header > span { color: var(--text-secondary); font-size: var(--font-size-sm); }
.grm-desktop-collections__legacy-header { margin-bottom: 18px; }
.grm-desktop-collections__search-row { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px 12px; width: min(100%, 1440px); margin: 0 auto 12px; }
.grm-desktop-collections__search-row input { box-sizing: border-box; width: 100%; min-height: 38px; padding-block: 6px; padding-inline: 12px; border: 1px solid var(--border-color); border-radius: 9px; background: var(--bg-card); color: var(--text-primary); font: inherit; }
.grm-desktop-collections__search-label,.grm-desktop-collections__creator-search-label { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.grm-desktop-collections__creator-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; width: min(100%, 1440px); margin: 0 auto 16px; }
.grm-desktop-collections__creator-chips button { min-height: 30px; padding: 0 12px; border: 1px solid transparent; border-radius: 999px; background: color-mix(in srgb, var(--text-primary) 5%, transparent); color: var(--text-secondary); font-size: var(--font-size-sm); font-weight: var(--font-weight-regular); cursor: pointer; }
.grm-desktop-collections__creator-chips button[aria-pressed="true"] { border-color: var(--color-primary); background: color-mix(in srgb, var(--color-primary) 12%, var(--bg-card)); color: var(--text-primary); font-weight: var(--font-weight-semibold); }
.grm-desktop-collections__gallery-state { width: min(100%, 1440px); margin: 18px auto 0; color: var(--text-secondary); text-align: center; }
.grm-desktop-collections__grid--media-groups { grid-template-columns: repeat(auto-fill, minmax(min(100%, 17rem), 1fr)); }
.grm-desktop-collections__media-group-card { display: flex; flex-direction: column; width: 100%; padding: 0; color: var(--text-primary); text-align: start; font: inherit; cursor: pointer; transition: border-color 160ms ease, transform 160ms ease; }
.grm-desktop-collections__media-group-card:hover { border-color: var(--color-primary); transform: translateY(-2px); }
.grm-desktop-collections__media-group-card:focus-visible { outline: 3px solid color-mix(in srgb, var(--color-primary) 44%, transparent); outline-offset: 2px; }
.grm-desktop-collections__media-group-card :deep(.media-image) { width: 100%; aspect-ratio: 16 / 9; overflow: hidden; background: var(--bg-popover); }
.grm-desktop-collections__media-group-card :deep(.media-image img) { display: block; width: 100%; height: 100%; object-fit: cover; object-position: center 18%; }
.grm-desktop-collections__media-group-card .grm-desktop-collections__meta { width: 100%; box-sizing: border-box; }
.grm-desktop-collections__creators { margin: -4px 0 10px; color: var(--text-secondary); font-size: var(--font-size-sm); line-height: var(--line-height-base); overflow-wrap: anywhere; }
.grm-desktop-collections__counts { display: flex; flex-wrap: wrap; gap: 5px; }
.grm-desktop-collections__counts span,.grm-desktop-collections__member-total { display: inline-flex; min-height: 28px; align-items: center; padding: 3px 8px; border: 1px solid var(--border-color); border-radius: 999px; color: var(--text-secondary); font-size: var(--font-size-xs); line-height: 1.2; }
.grm-desktop-collections__member-total { margin-top: 8px; }

.grm-desktop-collections__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 18rem), 1fr));
  gap: 20px;
  width: min(100%, 1440px);
  margin: 0 auto;
}

.grm-desktop-collections__card {
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: 14px;
  background: var(--bg-card);
  box-shadow: var(--shadow-xs, 0 1px 3px rgba(15, 23, 42, 0.08));
}

.grm-desktop-collections__thumbnail {
  position: relative;
  display: grid;
  place-items: center;
  width: 100%;
  min-height: 140px;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  background: var(--bg-popover);
}

.grm-desktop-collections__thumbnail img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.grm-desktop-collections__thumbnail-placeholder {
  gap: 9px;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}

.grm-desktop-collections__meta {
  min-width: 0;
  padding: 16px;
}

.grm-desktop-collections__title {
  margin: 0 0 12px;
  color: var(--text-primary);
  font-size: var(--font-size-card-title);
  font-weight: 600;
  line-height: 1.38;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.grm-desktop-collections__video-count {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
  min-height: 32px;
  margin: 0;
  padding: 4px 10px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-primary) 11%, var(--bg-card));
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}

.grm-desktop-collections__video-count span {
  min-width: 0;
  overflow-wrap: anywhere;
}

.grm-desktop-collections__empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: min(100%, 680px);
  min-height: min(100%, 520px);
  margin: 0 auto;
  padding: 48px 24px;
  text-align: center;
}

.grm-desktop-collections__empty-mark {
  display: grid;
  place-items: center;
  width: 88px;
  height: 88px;
  margin-bottom: 24px;
  border: 1px solid var(--border-color);
  border-radius: 50%;
  background: var(--bg-card);
  color: var(--color-primary);
}

.grm-desktop-collections__empty-state h3 {
  margin: 0 0 10px;
  color: var(--text-primary);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.grm-desktop-collections__empty-state p {
  max-width: 38rem;
  margin: 0 0 24px;
  color: var(--text-secondary);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.grm-desktop-collections__primary-action,
.grm-desktop-collections__secondary-action,
.grm-desktop-collections__icon-action {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  gap: 9px;
  min-height: 38px;
  border: 1px solid transparent;
  border-radius: 11px;
  font: inherit;
  cursor: pointer;
  transition: background-color 160ms ease, border-color 160ms ease, color 160ms ease;
}

.grm-desktop-collections__primary-action,
.grm-desktop-collections__secondary-action {
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-base);
}

.grm-desktop-collections__icon-action {
  font-size: 14px;
  font-weight: 600;
  line-height: 1.3;
}

.grm-desktop-collections__primary-action {
  min-height: 38px;
  padding: 0 18px;
  background: var(--color-primary-hover);
  color: var(--action-primary-fg);
}

.grm-desktop-collections__primary-action:hover {
  background: var(--color-primary-active);
}

.grm-desktop-collections__secondary-action,
.grm-desktop-collections__icon-action {
  border-color: var(--border-color);
  background: var(--bg-card);
  color: var(--text-primary);
}

.grm-desktop-collections__secondary-action {
  padding: 0 18px;
}

.grm-desktop-collections__icon-action {
  width: 44px;
  min-width: 44px;
  padding: 0;
}

.grm-desktop-collections__secondary-action:hover,
.grm-desktop-collections__icon-action:hover {
  border-color: var(--color-primary);
  background: var(--bg-popover);
}

.grm-desktop-collections__primary-action:focus-visible,
.grm-desktop-collections__secondary-action:focus-visible,
.grm-desktop-collections__icon-action:focus-visible {
  outline: 3px solid color-mix(in srgb, var(--color-primary) 44%, transparent);
  outline-offset: 2px;
}

.grm-desktop-collections__overlay {
  position: fixed;
  z-index: 1600;
  inset: 0;
  display: grid;
  place-items: center;
  overflow: auto;
  padding: 16px;
  background: color-mix(in srgb, var(--text-primary) 48%, transparent);
  backdrop-filter: blur(4px);
}

.grm-desktop-collections__dialog {
  display: flex;
  flex-direction: column;
  width: min(100%, 660px);
  max-height: calc(100dvh - 32px);
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: 18px;
  background: var(--bg-card);
  color: var(--text-primary);
  box-shadow: 0 12px 32px color-mix(in srgb, var(--text-primary) 18%, transparent);
}

.grm-desktop-collections__dialog:focus {
  outline: none;
}

.grm-desktop-collections__dialog-header {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 78px;
  padding: 14px 20px;
  border-bottom: 1px solid var(--border-color);
}

.grm-desktop-collections__dialog-heading {
  min-width: 0;
}

.grm-desktop-collections__dialog-context {
  margin: 0 0 3px;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}

.grm-desktop-collections__dialog-header h3 {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-xl);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-tight);
  overflow-wrap: anywhere;
}

.grm-desktop-collections__dialog-body {
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 18px 20px 22px;
}

.grm-desktop-collections__form {
  min-width: 0;
}

.grm-desktop-collections__fields-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
  gap: 16px;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.grm-desktop-collections__save-feedback {
  margin: 16px 0 0;
  padding: 11px 14px;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  color: var(--text-primary);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.grm-desktop-collections__save-status {
  border-color: color-mix(in srgb, var(--color-primary) 36%, var(--border-color));
  background: color-mix(in srgb, var(--color-primary) 9%, var(--bg-card));
}

.grm-desktop-collections__save-error {
  border-color: color-mix(in srgb, #b42318 40%, var(--border-color));
  background: color-mix(in srgb, #b42318 9%, var(--bg-card));
}

.grm-desktop-collections__field {
  min-width: 0;
  margin: 0;
}

.grm-desktop-collections__field--full {
  grid-column: 1 / -1;
}

.grm-desktop-collections__fields-grid :deep(.form-group) {
  min-width: 0;
  margin: 0;
}

.grm-desktop-collections__fields-grid :deep(.form-group > label),
.grm-desktop-collections__field-label {
  display: block;
  margin: 0 0 7px;
  color: var(--text-primary);
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.grm-desktop-collections__fields-grid :deep(.form-input),
.grm-desktop-collections__fields-grid :deep(.tag-input),
.grm-desktop-collections__fields-grid :deep(textarea) {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  min-height: 44px;
  padding: 10px 12px;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-page) 72%, var(--bg-card));
  color: var(--text-primary);
  font: inherit;
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
}

.grm-desktop-collections__fields-grid :deep(textarea.form-input) {
  min-height: 96px;
  resize: vertical;
}

.grm-desktop-collections__fields-grid :deep(.form-input::placeholder),
.grm-desktop-collections__fields-grid :deep(.tag-input::placeholder),
.grm-desktop-collections__fields-grid :deep(textarea::placeholder) {
  color: var(--text-secondary);
  opacity: 0.82;
}

.grm-desktop-collections__fields-grid :deep(.form-input:focus-visible),
.grm-desktop-collections__fields-grid :deep(.tag-input:focus-visible),
.grm-desktop-collections__fields-grid :deep(textarea:focus-visible) {
  outline: 3px solid color-mix(in srgb, var(--color-primary) 38%, transparent);
  outline-offset: 1px;
  border-color: var(--color-primary);
}

.grm-desktop-collections__fields-grid :deep(.file-input-group) {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
}

.grm-desktop-collections__fields-grid :deep(.file-input-group .form-input) {
  flex: 1 1 auto;
}

.grm-desktop-collections__fields-grid :deep(.btn-browse) {
  flex: 0 0 auto;
  min-width: 72px;
  min-height: 44px;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  background: var(--bg-card);
  color: var(--text-primary);
  font: inherit;
  cursor: pointer;
}

.grm-desktop-collections__video-field {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.grm-desktop-collections__video-field :deep(.video-selector) {
  min-width: 0;
  overflow: hidden;
  border-color: var(--border-color);
  border-radius: 12px;
  background: var(--bg-page);
}

.grm-desktop-collections__video-field :deep(.video-selector-header) {
  align-items: center;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border-color);
}

.grm-desktop-collections__video-field :deep(.video-grid) {
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 9rem), 1fr));
  gap: 12px;
  max-height: 220px;
  overflow: auto;
  padding: 12px;
}

.grm-desktop-collections__video-field :deep(.video-item) {
  min-width: 0;
  overflow: hidden;
  border-radius: 10px;
}

.grm-desktop-collections__video-field :deep(.video-item:hover) {
  transform: none;
}

.grm-desktop-collections__video-field :deep(.video-thumbnail) {
  height: auto;
  aspect-ratio: 16 / 9;
}

.grm-desktop-collections__video-field :deep(.btn-clear) {
  min-height: 44px;
}

.grm-desktop-collections__dialog-footer {
  display: flex;
  flex: 0 0 auto;
  justify-content: flex-end;
  gap: 10px;
  padding: 14px 20px;
  border-top: 1px solid var(--border-color);
  background: var(--bg-card);
}

:global([data-theme="a"] .grm-desktop-collections__card) {
  border-radius: 12px;
  background: color-mix(in srgb, var(--bg-card) 86%, transparent);
  box-shadow: none;
  backdrop-filter: blur(12px);
}

:global([data-theme="a"] .grm-desktop-collections__empty-mark) {
  background: color-mix(in srgb, var(--bg-card) 76%, transparent);
}

:global([data-theme="b"] .grm-desktop-collections__card) {
  border-radius: 18px 18px 14px 14px;
  border-color: color-mix(in srgb, var(--border-color) 72%, var(--color-accent));
  background: color-mix(in srgb, var(--bg-card) 95%, var(--color-accent));
  box-shadow: var(--shadow-xs, 0 1px 3px rgba(15, 23, 42, 0.08));
}

:global([data-theme="b"] .grm-desktop-collections__empty-mark) {
  border-radius: 28px 28px 23px 28px;
  box-shadow: inset 0 0 0 7px color-mix(in srgb, var(--color-accent) 10%, var(--bg-card));
}

:global([data-theme="d"] .grm-desktop-collections__card) {
  border-top: 2px solid color-mix(in srgb, var(--color-accent) 50%, var(--border-color));
  border-radius: 14px 14px 22px 14px;
  box-shadow: 0 3px 14px color-mix(in srgb, var(--color-primary) 10%, transparent);
}

:global([data-theme="d"] .grm-desktop-collections__thumbnail-placeholder::after) {
  position: absolute;
  top: 18px;
  right: 20px;
  width: 13px;
  height: 21px;
  border-radius: 100% 0 100% 0;
  background: color-mix(in srgb, var(--color-accent) 60%, transparent);
  content: '';
  pointer-events: none;
  transform: rotate(36deg);
}

:global([data-theme="d"] .grm-desktop-collections__empty-mark) {
  border-radius: 23px 23px 31px 23px;
  border-color: color-mix(in srgb, var(--color-accent) 54%, var(--border-color));
  background: color-mix(in srgb, var(--bg-card) 83%, var(--color-accent));
}

@media (max-width: 620px) {
  .grm-desktop-collections__grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }

  .grm-desktop-collections__fields-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .grm-desktop-collections__field--full {
    grid-column: auto;
  }

  .grm-desktop-collections__dialog-header,
  .grm-desktop-collections__dialog-body,
  .grm-desktop-collections__dialog-footer {
    padding-right: 16px;
    padding-left: 16px;
  }
}

@media (pointer: coarse) {
  .grm-desktop-collections__search-row input,
  .grm-desktop-collections__creator-chips button,
  .grm-desktop-collections__primary-action,
  .grm-desktop-collections__secondary-action {
    min-height: 44px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .grm-desktop-collections__primary-action,
  .grm-desktop-collections__secondary-action,
  .grm-desktop-collections__icon-action {
    transition: none;
  }
}

.grm-desktop-collections__group-tile { position: relative; min-width: 0; }
.grm-desktop-collections__group-tile > .grm-desktop-collections__media-group-card { width: 100%; height: 100%; }
.grm-desktop-collections__cover-action {
  position: absolute; inset-inline-end: 8px; inset-block-start: 8px; z-index: 1;
  display: inline-flex; align-items: center; gap: 5px; padding: 5px 8px;
  border: 1px solid var(--border-color); border-radius: var(--radius-sm, 6px);
  background: var(--color-surface, var(--bg-primary)); color: var(--text-primary);
  font: inherit; font-size: 0.75rem; cursor: pointer;
}
</style>
