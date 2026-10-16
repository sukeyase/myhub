<template>
  <Teleport to="body">
  <div v-if="visible" class="modal-overlay" @mousedown="handleOverlayMouseDown">
    <div class="modal-wrapper">
      <div class="modal-content" @mousedown.stop>
        <div class="modal-header">
          <h3>{{ isEditMode ? '编辑文件夹' : '添加文件夹' }}</h3>
          <button class="btn-close" :disabled="busy" @click="handleClose" :aria-label="$t('common.close')"><AppIcon name="close" decorative size="14" /></button>
        </div>
        <div v-if="parentFolderName" class="parent-context">
          创建位置：{{ parentFolderName }}
        </div>
        <div v-else-if="!isEditMode" class="parent-context root-context">
          创建位置：页面根
        </div>
        <div class="modal-body">
          <!-- Shared metadata form (folder mode: excludes coverPath/thumbnail/resourcePath) -->
          <ResourceMetadataForm
            v-if="resourceClass"
            :resource-class="resourceClass"
            v-model:formData="folderFormData"
            :is-edit-mode="isEditMode"
            :folder-mode="true"
            :is-electron-environment="isElectronEnvironment"
            :available-tags="availableTags"
            :available-tags-by-field="availableTagsByField"
          />

          <!-- Folder-specific fields -->
          <!-- Cover setup section (edit mode only) -->
          <div v-if="isEditMode" class="form-field-wrapper">
            <label class="form-label">封面设置</label>
            <div class="cover-section-preview">
              <img v-if="coverPreviewUrl" :src="coverPreviewUrl" alt="封面预览" class="cover-preview-img" />
              <span v-else class="cover-preview-placeholder"><AppIcon name="manga" decorative size="32" /></span>
            </div>
            <div class="cover-section-actions">
              <button type="button" class="btn-cover-select" @click="showCoverPicker = !showCoverPicker">
                {{ showCoverPicker ? '收起' : '选择封面' }}
              </button>
              <button
                v-if="folderData && (folderData.coverMode || folderData.cachedCoverPath)"
                type="button"
                class="btn-cover-clear"
                @click="handleClearCover"
              >
                清除封面
              </button>
            </div>
            <!-- Embedded FolderCoverPicker toggle -->
            <FolderCoverPicker
              v-if="showCoverPicker"
              :folder-id="folderData ? folderData.id : ''"
              :current-cover-mode="folderData ? (folderData.coverMode || '') : ''"
              :current-cover-resource-id="folderData ? (folderData.coverResourceId || '') : ''"
              :visible="showCoverPicker"
              :is-electron-environment="isElectronEnvironment"
              @select="handleCoverSelect"
              @cancel="showCoverPicker = false"
            />
          </div>

          <!-- Sync tags toggle (add mode only) -->
          <div v-if="!isEditMode" class="form-field-wrapper">
            <label class="form-label-checkbox">
              <input type="checkbox" v-model="syncTagsToNewImports" />
              <span>将文件夹标签同步到本次新导入的资源</span>
            </label>
          </div>

          <!-- Sync tags button (edit mode only) -->
          <div v-if="isEditMode && folderData" class="form-field-wrapper">
            <button type="button" class="btn-sync-tags" @click="showSyncTagsDialog = true">
              同步标签到子资源
            </button>
          </div>

          <div class="form-field-wrapper">
            <label class="form-label">物理文件夹路径</label>
            <div class="file-input-group">
              <input
                type="text"
                class="form-input-readonly"
                :value="physicalFolderPath"
                readonly
                placeholder="选择文件夹路径（可选）"
              />
              <button
                type="button"
                class="btn-browse"
                @click="handleBrowsePhysicalFolder"
                :disabled="!isElectronEnvironment"
              >
                浏览
              </button>
            </div>
          </div>

          <div class="form-field-wrapper">
            <label class="form-label">默认打开方式</label>
            <select
              v-model="defaultOpenMode"
              class="form-select"
            >
              <option value="expand">在当前页展开</option>
              <option value="window">在新窗口打开</option>
            </select>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn-cancel" :disabled="busy" @click="handleClose">{{ $t('common.cancel') }}</button>
          <button class="btn-confirm" :disabled="busy || !canConfirm" @click="handleConfirm">
            {{ $t(isEditMode ? 'common.save' : 'common.confirm') }}
          </button>
        </div>
      </div>
      <!-- Tag selection panel -->
      <TagSelectionPanel
        v-if="tagFieldsForPanel.length > 0"
        :visible="visible"
        :tag-fields="tagFieldsForPanel"
        :available-tags="availableTags"
        @select-tag="handleSelectTag"
      />
    </div>

    <!-- Sync Tags Dialog (edit mode) -->
    <SyncTagsDialog
      :visible="showSyncTagsDialog"
      :folder-id="folderData ? folderData.id : ''"
      :folder-tags="folderData ? (folderData.tags || []) : []"
      :folder-page-id="folderData ? folderData.pageId || '' : ''"
      :track-pending-op="trackPendingOp"
      :clear-pending-op="clearPendingOp"
      @close="showSyncTagsDialog = false"
      @synced="handleSyncTagsDone"
    />
  </div>
  </Teleport>
</template>

<script lang="ts">
import { nextTick } from 'vue'
import AppIcon from './common/AppIcon.vue'
import ResourceMetadataForm from './ResourceMetadataForm.vue'
import TagSelectionPanel from './TagSelectionPanel.vue'
import FolderCoverPicker from './FolderCoverPicker.vue'
import SyncTagsDialog from './SyncTagsDialog.vue'
import alertService from '../utils/AlertService.ts'
import notify from '../utils/NotificationService.ts'
import coverManager from '../utils/CoverManager.ts'
import {
  FOLDER_METADATA_WHITELIST,
  sanitizeDefaultOpenMode,
} from '../types/ResourceFolder'
import { folderFormToMetadata, folderDataToFormData } from '../utils/folderMetadataForm'
import {
  FormField,
  FormField_Tags,
} from '@resources/base/FormField.ts'
import { ResourceField } from '@resources/base/ResourceField.ts'

export default {
  name: 'ResourceFolderEditDialog',
  components: {
    AppIcon,
    ResourceMetadataForm,
    TagSelectionPanel,
    FolderCoverPicker,
    SyncTagsDialog,
  },
  props: {
    visible: { type: Boolean, default: false },
    busy: { type: Boolean, default: false },
    mode: {
      type: String as () => 'add' | 'edit',
      default: 'add',
      validator: (v: string) => ['add', 'edit'].includes(v),
    },
    resourceClass: { type: Function, required: true } as any,
    folderData: { type: Object, default: null },
    isElectronEnvironment: { type: Boolean, default: false },
    availableTags: { type: Array as () => (string | { name: string; count?: number })[], default: () => [] },
    availableTagsByField: {
      type: Object as () => Record<string, (string | { name: string; count?: number })[]>,
      default: () => ({}),
    },
    parentFolderId: { type: String as () => string | null, default: null },
    parentFolderName: { type: String, default: '' },
    trackPendingOp: { type: Function as () => ((id: string) => void) | undefined, default: undefined },
    clearPendingOp: { type: Function as () => ((id: string) => void) | undefined, default: undefined },
  },
  emits: ['close', 'confirm', 'syncTags'],
  data() {
    return {
      folderFormData: {} as Record<string, any>,
      physicalFolderPath: '',
      defaultOpenMode: 'expand' as 'expand' | 'window',
      tagInputRefs: {} as Record<string, any>,
      // Cover management
      showCoverPicker: false,
      coverMode: '' as string,
      coverResourceId: '' as string,
      coverStagingToken: '' as string,
      coverPreviewUrl: null as string | null,
      // Sync tags
      syncTagsToNewImports: true,
      showSyncTagsDialog: false,
    }
  },
  computed: {
    isEditMode(): boolean {
      return this.mode === 'edit'
    },
    canConfirm(): boolean {
      return !!(this.folderFormData.name && String(this.folderFormData.name).trim() !== '')
    },
    tagFieldsForPanel(): any[] {
      const resourceInstance = this.createResourceInstance()
      if (!resourceInstance) return []
      const fields: any[] = []
      for (const key in resourceInstance) {
        const value = (resourceInstance as any)[key]
        let field: FormField | null = null
        if (value instanceof ResourceField) field = value.editType
        else if (value instanceof FormField) field = value
        if (field && field instanceof FormField_Tags) {
          fields.push({
            key,
            label: field.fieldName,
            currentTags: Array.isArray(this.folderFormData[key])
              ? this.folderFormData[key] : [],
            availableTags: this.availableTagsByField?.[key]
              || this.availableTags || [],
          })
        }
      }
      return fields
    },
  },
  watch: {
    visible(newVal: boolean) {
      if (newVal) {
        nextTick(() => {
          if (this.isEditMode && this.folderData) {
            this.loadFolderData()
          } else {
            this.resetForm()
          }
        })
      }
    },
    folderData: {
      handler(newVal: any) {
        if (newVal && this.visible && this.isEditMode) {
          this.loadFolderData()
        }
      },
      immediate: true,
    },
    resourceClass() {
      if (this.resourceClass && typeof this.resourceClass === 'function') {
        this.initFolderFormData()
      }
    },
  },
  methods: {
    createResourceInstance(): any {
      if (!this.resourceClass || typeof this.resourceClass !== 'function') return null
      try { return new this.resourceClass() } catch { return null }
    },
    initFolderFormData(): Record<string, any> {
      const resourceInstance = this.createResourceInstance()
      if (!resourceInstance) return {}
      const data: Record<string, any> = {}
      for (const key in resourceInstance) {
        const value = (resourceInstance as any)[key]
        let field: FormField | null = null
        if (value instanceof ResourceField) field = value.editType
        else if (value instanceof FormField) field = value
        if (!field) continue
        if (key === 'coverPath' || key === 'thumbnail' || key === 'resourcePath') continue
        if (value instanceof ResourceField && value.defaultValue !== undefined) {
          data[key] = value.defaultValue
        } else if (field instanceof FormField_Tags) {
          data[key] = []
        } else {
          data[key] = ''
        }
      }
      return data
    },
    resetForm() {
      this.folderFormData = this.initFolderFormData()
      this.physicalFolderPath = ''
      this.defaultOpenMode = 'expand'
    },
    loadFolderData() {
      if (!this.folderData) return
      // Round 4：folderToFormData 走共享工具（safePick，getter 调用 0 次，顶层字段不被 metadata 覆盖）
      const initData = this.initFolderFormData()
      this.folderFormData = folderDataToFormData(this.folderData, initData, FOLDER_METADATA_WHITELIST)
      this.physicalFolderPath = this.folderData.physicalFolderPath || ''
      this.defaultOpenMode = sanitizeDefaultOpenMode(this.folderData.defaultOpenMode)
      // Restore cover state
      this.coverMode = this.folderData.coverMode || ''
      this.coverResourceId = this.folderData.coverResourceId || ''
      this.coverStagingToken = ''
      this.showCoverPicker = false
      this.loadCoverPreview()
    },
    async loadCoverPreview() {
      this.coverPreviewUrl = null
      if (!this.folderData) return
      try {
        const url = await coverManager.getFolderCoverUrl(this.folderData)
        if (url) {
          this.coverPreviewUrl = url
        }
      } catch {
        this.coverPreviewUrl = null
      }
    },
    // Convert flat formData → folder metadata（Round 4：走共享工具 safePick/fail-closed）
    formDataToMetadata(): Record<string, unknown> {
      return folderFormToMetadata(this.folderFormData, FOLDER_METADATA_WHITELIST)
    },
    handleClose() {
      if (this.busy) return
      // Phase 9: always invalidate and discard staging on close
      if (this.folderData?.id) {
        if (this.coverStagingToken) {
          coverManager.discardStaging(this.folderData.id).catch(() => {})
        }
        coverManager.invalidateCoverOperations(this.folderData.id)
      }
      this.coverStagingToken = ''
      this.showCoverPicker = false
      this.showSyncTagsDialog = false
      this.$emit('close')
    },
    handleCoverSelect(payload: { coverMode: string; coverResourceId?: string }) {
      this.coverMode = payload.coverMode
      this.coverResourceId = payload.coverResourceId || ''
      this.coverStagingToken = 'staged'
      // The staging token is managed internally by FolderCoverPicker → CoverManager
      // We will call finalize on save
    },
    async handleClearCover() {
      if (!this.folderData?.id) return
      try {
        const result = await coverManager.clearFolderCover(this.folderData.id)
        if (result.ok) {
          this.coverMode = ''
          this.coverResourceId = ''
          this.coverStagingToken = ''
          this.coverPreviewUrl = null
          notify.toast('success', '封面', '封面已清除')
        } else {
          notify.toast('error', '操作失败', result.message || '清除封面失败')
        }
      } catch (err: any) {
        console.error('[ResourceFolderEditDialog] clearCover error:', err)
        notify.toast('error', '操作失败', err?.message || '清除封面失败')
      }
    },
    handleSyncTagsDone(payload: { updatedCount: number }) {
      this.$emit('syncTags', payload)
    },
    handleOverlayMouseDown(event: MouseEvent) {
      if (event.target === event.currentTarget) {
        this.handleClose()
      }
    },
    async handleBrowsePhysicalFolder() {
      try {
        if (!this.isElectronEnvironment || !(window as any).electronAPI) {
          await alertService.warning('当前环境不支持文件夹选择功能，请在 Electron 环境中使用')
          return
        }
        const electronAPI = (window as any).electronAPI
        if (!electronAPI.selectFolder) {
          await alertService.error('当前环境不支持文件夹选择功能')
          return
        }
        const result = await electronAPI.selectFolder()
        if (result && result.success && result.path) {
          this.physicalFolderPath = result.path
        } else if (result && !result.success) {
          await alertService.warning(result.error || '未选择文件夹')
        }
      } catch (error: any) {
        console.error('选择文件夹失败:', error)
        await alertService.error('选择文件夹失败，请稍后重试')
      }
    },
    handleSelectTag(payload: string | { fieldKey: string; tag: string }) {
      const fieldKey = typeof payload === 'object' ? payload?.fieldKey : undefined
      const tag = typeof payload === 'object' ? payload?.tag : payload
      if (!tag) return
      const tagsKey = fieldKey
      if (!tagsKey || !Array.isArray(this.folderFormData[tagsKey])) return
      const idx = this.folderFormData[tagsKey].indexOf(tag)
      if (idx > -1) {
        this.folderFormData[tagsKey].splice(idx, 1)
      } else {
        this.folderFormData[tagsKey].push(tag)
      }
    },
    handleConfirm() {
      if (!this.visible || this.busy) return
      if (!this.canConfirm) return
      // 编辑模式保留已有 storageBinding；新建或路径变更时可通过后续阶段 API 更新
      const existingBinding = this.isEditMode && this.folderData?.storageBinding
        ? this.folderData.storageBinding
        : null
      // Build folder data WITHOUT cover fields (they go through CoverManager.finalizeFolderCover)
      const folderData: Record<string, any> = {
        name: this.folderFormData.name || '',
        description: this.folderFormData.description || '',
        tags: Array.isArray(this.folderFormData.tags) ? [...this.folderFormData.tags] : [],
        metadata: this.formDataToMetadata(),
        physicalFolderPath: this.physicalFolderPath || undefined,
        storageBinding: existingBinding,
        defaultOpenMode: this.defaultOpenMode,
      }
      // In add mode only: include parentFolderId (edits must NOT change parentFolderId)
      if (!this.isEditMode) {
        folderData.parentFolderId = (this as any).parentFolderId ?? null
        folderData.syncTagsToNewImports = this.syncTagsToNewImports
      }
      // In edit mode, include cover info for finalization (handled by parent)
      if (this.isEditMode) {
        folderData.coverMode = this.coverMode || undefined
        folderData.coverResourceId = this.coverResourceId || undefined
        folderData.hasStagingCover = !!this.coverStagingToken
      }
      this.$emit('confirm', folderData)
    },
  },
}
</script>

<style scoped>
.modal-overlay {
  position: fixed;
  top: 0; left: 0; right: 0; bottom: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}
.modal-wrapper {
  display: flex;
  align-items: flex-start;
  gap: 20px;
  position: relative;
}
.modal-content {
  background: var(--bg-secondary);
  border-radius: 12px;
  width: 500px;
  max-width: 90vw;
  max-height: 90vh;
  overflow-y: auto;
  box-shadow: 0 20px 40px var(--shadow-medium);
  flex-shrink: 0;
}
.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 20px;
  border-bottom: 1px solid var(--border-color);
}
.modal-header h3 {
  color: var(--text-primary);
  margin: 0;
}
.modal-body {
  padding: 20px;
}
.modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 20px;
  border-top: 1px solid var(--border-color);
}
.btn-cancel {
  background: var(--bg-tertiary);
  color: var(--text-primary);
  border: 1px solid var(--border-color);
  padding: 10px 20px;
  border-radius: 6px;
  cursor: pointer;
}
.btn-close {
  background: none; border: none;
  color: var(--text-primary);
  font-size: 24px; cursor: pointer;
  padding: 0; width: 30px; height: 30px;
  display: flex; align-items: center; justify-content: center;
  border-radius: 4px;
}
.btn-confirm {
  background: var(--accent-color);
  color: var(--action-accent-fg);
  border: none;
  padding: 10px 20px;
  border-radius: 6px;
  cursor: pointer;
  font-weight: 600;
}
.btn-confirm:disabled {
  opacity: 0.5; cursor: not-allowed;
}
.form-field-wrapper {
  margin-bottom: 20px;
}
.form-label {
  display: block;
  color: var(--text-primary);
  font-weight: 600;
  margin-bottom: 8px;
}
.file-input-group {
  display: flex;
  gap: 12px;
  align-items: flex-start;
}
.form-input-readonly {
  flex: 1;
  padding: 10px 12px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-tertiary);
  color: var(--text-primary);
  font-size: 0.95rem;
}
.form-select {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-secondary);
  color: var(--text-primary);
  font-size: 0.95rem;
}
.btn-browse {
  padding: 10px 16px;
  background: var(--accent-color);
  color: var(--action-accent-fg);
  border: none;
  border-radius: 6px;
  cursor: pointer;
  white-space: nowrap;
}
.btn-browse:disabled {
  opacity: 0.5; cursor: not-allowed;
}
.cover-section-preview {
  width: 100%;
  height: 100px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  margin-bottom: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  background: var(--bg-tertiary);
}
.cover-preview-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.cover-preview-placeholder {
  font-size: 2rem;
  opacity: 0.4;
}
.cover-section-actions {
  display: flex;
  gap: 8px;
}
.btn-cover-select {
  padding: 6px 14px;
  background: var(--accent-color);
  color: var(--action-accent-fg);
  border: none;
  border-radius: 4px;
  cursor: pointer;
  font-size: 0.85rem;
}
.btn-cover-clear {
  padding: 6px 14px;
  background: var(--bg-tertiary);
  color: var(--text-primary);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  cursor: pointer;
  font-size: 0.85rem;
}
.form-label-checkbox {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  color: var(--text-primary);
  font-size: 0.9rem;
}
.form-label-checkbox input {
  cursor: pointer;
}
.btn-sync-tags {
  padding: 8px 16px;
  background: var(--accent-color);
  color: var(--action-accent-fg);
  border: none;
  border-radius: 6px;
  cursor: pointer;
  font-size: 0.9rem;
}
@media (max-width: 768px) {
  .modal-wrapper { flex-direction: column; width: 95vw; }
  .modal-content { width: 100%; margin: 20px; }
}
</style>
