<template>
  <section class="grm-desktop-collections" :aria-label="$t('views.collections.name')">
    <div class="grm-desktop-collections__toolbar">
      <button
        ref="addCollectionButton"
        type="button"
        class="grm-desktop-collections__primary-action"
        :disabled="isSavingCollection"
        @click="showAddCollectionDialog($event)"
      >
        <AppIcon name="plus" decorative size="18" />
        <span>{{ $t('collections.addCollection') }}</span>
      </button>
    </div>

    <div class="grm-desktop-collections__content">
      <section v-if="collections.length === 0" class="grm-desktop-collections__empty-state">
        <div class="grm-desktop-collections__empty-mark" aria-hidden="true">
          <AppIcon name="folder" decorative size="30" />
        </div>
        <h3>{{ $t('collections.noCollections') }}</h3>
        <p>{{ $t('collections.createFirst') }}</p>
        <button
          type="button"
          class="grm-desktop-collections__primary-action grm-desktop-collections__empty-action"
          :disabled="isSavingCollection"
          @click="showAddCollectionDialog($event)"
        >
          <AppIcon name="plus" decorative size="18" />
          <span>{{ $t('collections.addCollection') }}</span>
        </button>
      </section>

      <div v-else class="grm-desktop-collections__grid">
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
              <span>{{ $t('collections.containsVideos', { count: c.videoIds.length }) }}</span>
            </p>
          </div>
        </article>
      </div>
    </div>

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

export default {
  name: 'CollectionsView',
  components: { FormField, VideoSelector, AppIcon },
  data() {
    return {
      videoManager: null,
      videos: [],
      collections: [],
      showAddDialog: false,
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
    try {
      this.videoManager = new VideoManager()
      await this.videoManager.loadVideos()
      this.videos = this.videoManager.getVideos()
      // 加载持久化的合集
      this.collections = await saveManager.loadCollections()
    } catch (e) {
      console.warn('加载视频列表失败（合集页可先不依赖）:', e)
      this.videos = []
    }
  },
  beforeUnmount() {
    this.isViewActive = false
    this.dialogFocusToken += 1
  },
  methods: {
    showAddCollectionDialog(event) {
      if (this.isSavingCollection || !this.isViewActive) return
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
      if (this.isSavingCollection || !this.isViewActive) return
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
  overflow: hidden;
  color: var(--text-primary);
}

.grm-desktop-collections__toolbar {
  display: flex;
  flex: 0 0 auto;
  justify-content: flex-end;
  padding: 16px clamp(16px, 2.2vw, 28px);
  border-bottom: 1px solid var(--border-color);
  background: color-mix(in srgb, var(--bg-card) 72%, transparent);
}

.grm-desktop-collections__content {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: clamp(16px, 2.2vw, 28px);
}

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
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-base);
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
  min-height: 44px;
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
  min-height: 48px;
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

@media (prefers-reduced-motion: reduce) {
  .grm-desktop-collections__primary-action,
  .grm-desktop-collections__secondary-action,
  .grm-desktop-collections__icon-action {
    transition: none;
  }
}
</style>

