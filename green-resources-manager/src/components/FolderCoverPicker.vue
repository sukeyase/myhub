<template>
  <div v-if="visible" class="folder-cover-picker">
    <div class="cover-picker-tabs">
      <button
        class="cover-picker-tab"
        :class="{ 'cover-picker-tab--active': coverMode === 'child-resource' }"
        @click="switchMode('child-resource')"
      >
        {{ $t('folderCover.fromChildResource') }}
      </button>
      <button
        class="cover-picker-tab"
        :class="{ 'cover-picker-tab--active': coverMode === 'custom' }"
        @click="switchMode('custom')"
      >
        {{ $t('folderCover.customCover') }}
      </button>
    </div>

    <div class="cover-picker-body">
      <!-- Child resource mode -->
      <div v-if="coverMode === 'child-resource'" class="cover-picker-child-mode">
        <ChildResourceCoverGrid
          :folder-id="folderId"
          :selected-resource-id="selectedCoverResourceId"
          @select="handleChildResourceSelect"
        />
      </div>

      <!-- Custom mode -->
      <div v-else-if="coverMode === 'custom'" class="cover-picker-custom-mode">
        <button class="btn-choose-image" @click="selectImageFile" :disabled="!isElectronEnvironment">
          {{ $t('folderCover.chooseImage') }}
        </button>
        <p v-if="!isElectronEnvironment" class="hint-text">
          {{ $t('folderCover.pleaseAddChildrenFirst') }}
        </p>
      </div>

      <!-- Preview area -->
      <div v-if="stagingToken" class="cover-picker-preview">
        <div class="preview-label">{{ $t('folderCover.selectCover') }}</div>
        <img
          v-if="previewUrl"
          :src="previewUrl"
          alt="Cover Preview"
          class="preview-image"
        />
        <div v-else class="preview-placeholder">
          <span class="placeholder-icon"><AppIcon name="manga" decorative size="24" /></span>
        </div>
        <div v-if="stagingSize" class="preview-size">
          {{ stagingSize.width }} x {{ stagingSize.height }}
        </div>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import ChildResourceCoverGrid from './ChildResourceCoverGrid.vue'
import AppIcon from './common/AppIcon.vue'
import coverManager from '../utils/CoverManager.ts'
import notify from '../utils/NotificationService.ts'

export default {
  name: 'FolderCoverPicker',
  components: {
    ChildResourceCoverGrid,
    AppIcon,
  },
  props: {
    folderId: { type: String, required: true },
    currentCoverMode: { type: String, default: '' },
    currentCoverResourceId: { type: String, default: '' },
    visible: { type: Boolean, default: false },
    isElectronEnvironment: { type: Boolean, default: false },
  },
  // Phase 9: resourceType is removed — not part of the design contract
  emits: ['select', 'cancel'],
  data() {
    return {
      coverMode: 'child-resource' as 'child-resource' | 'custom',
      selectedCoverResourceId: '',
      stagingToken: '',
      stagingExt: '',
      stagingSize: null as { width: number; height: number } | null,
      previewUrl: null as string | null,
    }
  },
  watch: {
    visible(newVal: boolean) {
      if (newVal) {
        this.resetState()
      }
    },
    currentCoverMode: {
      immediate: true,
      handler(val: string) {
        if (val === 'child-resource' || val === 'custom') {
          this.coverMode = val
        }
      },
    },
    currentCoverResourceId: {
      immediate: true,
      handler(val: string) {
        if (val) {
          this.selectedCoverResourceId = val
        }
      },
    },
  },
  methods: {
    resetState() {
      this.coverMode = this.currentCoverMode === 'custom' ? 'custom' : 'child-resource'
      this.selectedCoverResourceId = this.currentCoverResourceId || ''
      // Keep staging state as-is to allow preview across re-renders
    },
    switchMode(mode: 'child-resource' | 'custom') {
      this.coverMode = mode
      this.selectedCoverResourceId = ''
    },
    async handleChildResourceSelect(resourceId: string) {
      this.selectedCoverResourceId = resourceId
      try {
        const result = await coverManager.cacheFolderCover({
          folderId: this.folderId,
          coverMode: 'child-resource',
          coverResourceId: resourceId,
        })
        if (result.ok) {
          this.stagingToken = result.stagingToken || ''
          this.stagingExt = result.stagingExt || ''
          this.stagingSize = result.stagingSize || null
          this.$emit('select', { coverMode: 'child-resource', coverResourceId: resourceId })
          this.loadPreviewFromStaging()
        } else {
          notify.toast('error', this.$t('folderCover.coverStageFailed'), result.message || '')
        }
      } catch (err: any) {
        console.error('[FolderCoverPicker] cacheFolderCover error:', err)
        notify.toast('error', this.$t('folderCover.coverStageFailed'), err?.message || '')
      }
    },
    async selectImageFile() {
      if (!this.isElectronEnvironment || !(window as any).electronAPI?.selectImageFile) {
        return
      }
      try {
        const result = await (window as any).electronAPI.selectImageFile()
        if (!result?.success || !result?.path) {
          return
        }
        const sourcePath = result.path
        const stageResult = await coverManager.cacheFolderCover({
          folderId: this.folderId,
          coverMode: 'custom',
          sourcePath,
        })
        if (stageResult.ok) {
          this.stagingToken = stageResult.stagingToken || ''
          this.stagingExt = stageResult.stagingExt || ''
          this.stagingSize = stageResult.stagingSize || null
          this.$emit('select', { coverMode: 'custom' })
          this.loadPreviewFromStaging()
        } else {
          notify.toast('error', this.$t('folderCover.coverStageFailed'), stageResult.message || '')
        }
      } catch (err: any) {
        console.error('[FolderCoverPicker] selectImageFile error:', err)
        notify.toast('error', this.$t('folderCover.coverStageFailed'), err?.message || '')
      }
    },
    async loadPreviewFromStaging() {
      this.previewUrl = null
      if (!this.stagingToken || !this.folderId) return
      try {
        const dataUrl = await coverManager.getStagingPreviewDataUrl(this.folderId, this.stagingToken)
        if (dataUrl) {
          this.previewUrl = dataUrl
        }
      } catch (err: any) {
        console.error('[FolderCoverPicker] loadPreviewFromStaging error:', err)
        this.previewUrl = null
      }
    },
  },
}
</script>

<style scoped>
.folder-cover-picker {
  border: 1px solid var(--border-color);
  border-radius: 8px;
  overflow: hidden;
  background: var(--bg-primary);
}

.cover-picker-tabs {
  display: flex;
  border-bottom: 1px solid var(--border-color);
}

.cover-picker-tab {
  flex: 1;
  padding: 8px 12px;
  background: var(--bg-tertiary);
  border: none;
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 0.85rem;
  font-weight: 500;
  transition: all var(--transition-fast);
}

.cover-picker-tab:hover {
  background: var(--bg-secondary);
  color: var(--text-primary);
}

.cover-picker-tab--active {
  background: var(--bg-primary);
  color: var(--accent-color);
  border-bottom: 2px solid var(--accent-color);
}

.cover-picker-body {
  padding: 12px;
}

.cover-picker-custom-mode {
  text-align: center;
  padding: 16px 0;
}

.btn-choose-image {
  padding: 10px 24px;
  background: var(--accent-color);
  color: var(--action-accent-fg);
  border: none;
  border-radius: 6px;
  cursor: pointer;
  font-size: 0.9rem;
  font-weight: 600;
}

.btn-choose-image:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.hint-text {
  margin-top: 8px;
  font-size: 0.8rem;
  color: var(--text-secondary);
}

.cover-picker-preview {
  margin-top: 16px;
  text-align: center;
  padding-top: 12px;
  border-top: 1px solid var(--border-color);
}

.preview-label {
  font-size: 0.8rem;
  color: var(--text-secondary);
  margin-bottom: 8px;
}

.preview-image {
  max-width: 100%;
  max-height: 160px;
  border-radius: 4px;
  object-fit: contain;
}

.preview-placeholder {
  width: 120px;
  height: 90px;
  margin: 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-tertiary);
  border-radius: 4px;
}

.placeholder-icon {
  font-size: 1.5rem;
  opacity: 0.5;
}

.preview-size {
  font-size: 0.75rem;
  color: var(--text-secondary);
  margin-top: 4px;
}
</style>
