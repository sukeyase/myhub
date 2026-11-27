<template>
  <div v-if="visible" class="modal-overlay" @mousedown="handleOverlayMouseDown">
    <div class="modal-content" @mousedown.stop>
      <div class="modal-header">
        <h3>{{ $t('folderCover.syncTagsTitle') }}</h3>
        <button class="btn-close" @click="$emit('close')" :aria-label="$t('common.close')"><AppIcon name="close" decorative size="14" /></button>
      </div>

      <div class="modal-body">
        <!-- Loading -->
        <div v-if="loading" class="sync-tags-loading">
          <div class="spinner"></div>
          <p>{{ $t('batchImport.importing') }}</p>
        </div>

        <!-- Folder tags display -->
        <div class="sync-tags-folder-tags">
          <label class="sync-tags-label">{{ $t('batchImport.commonTags') }}</label>
          <div class="sync-tags-chips">
            <span v-for="tag in folderTags" :key="tag" class="sync-tags-chip">{{ tag }}</span>
            <span v-if="!folderTags || folderTags.length === 0" class="sync-tags-empty">-</span>
          </div>
        </div>

        <!-- Select all -->
        <div class="sync-tags-select-all-row">
          <label class="sync-tags-select-all">
            <input
              type="checkbox"
              :checked="isAllSelected"
              :indeterminate="isIndeterminate"
              @change="toggleSelectAll"
            />
            <span>{{ $t('selectAll') }}</span>
          </label>
          <span v-if="isIndeterminate" class="sync-tags-partial">({{ selectedCount }}/{{ children.length }})</span>
        </div>

        <!-- Child resources list -->
        <div class="sync-tags-child-list">
          <div v-if="children.length === 0 && !loading" class="sync-tags-empty-list">
            {{ $t('folderCover.noChildren') }}
          </div>
          <label
            v-for="child in children"
            :key="child.id"
            class="sync-tags-child-item"
          >
            <input
              type="checkbox"
              :checked="selectedIds.has(child.id)"
              @change="toggleChild(child.id)"
            />
            <span class="sync-tags-child-name">{{ child.name || child.id }}</span>
            <span class="sync-tags-child-tags" v-if="child.tags && child.tags.length">
              {{ child.tags.join(', ') }}
            </span>
          </label>
        </div>

        <!-- Hint -->
        <p class="sync-tags-hint">{{ $t('folderCover.syncTagsHint') }}</p>
      </div>

      <div class="modal-footer">
        <button class="btn-cancel" @click="$emit('close')">{{ $t('cancel') }}</button>
        <button
          class="btn-confirm"
          :disabled="selectedCount === 0 || syncing"
          @click="handleSync"
        >
          {{ syncing ? $t('batchImport.importing') : $t('folderCover.syncTagsConfirm') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent, type PropType } from 'vue'
import { useResourceFolders } from '../composables/useResourceFolders'
import notify from '../utils/NotificationService.ts'
import AppIcon from './common/AppIcon.vue'

type SyncTagsDialogState = {
  children: Array<{ id: string; name: string; tags: string[] }>
  selectedIds: Set<string>
  loading: boolean
  syncing: boolean
}

export default defineComponent({
  name: 'SyncTagsDialog',
  components: { AppIcon },
  props: {
    visible: { type: Boolean, default: false },
    folderId: { type: String, required: true },
    folderTags: { type: Array as PropType<string[]>, default: () => [] },
    folderPageId: { type: String, default: '' },
    trackPendingOp: { type: Function as PropType<(id: string) => void>, default: undefined },
    clearPendingOp: { type: Function as PropType<(id: string) => void>, default: undefined },
  },
  emits: ['close', 'synced'],
  data(): SyncTagsDialogState {
    return {
      children: [] as Array<{ id: string; name: string; tags: string[] }>,
      selectedIds: new Set<string>(),
      loading: false,
      syncing: false,
    }
  },
  computed: {
    isAllSelected(): boolean {
      return this.children.length > 0 && this.selectedIds.size === this.children.length
    },
    isIndeterminate(): boolean {
      return this.selectedIds.size > 0 && this.selectedIds.size < this.children.length
    },
    selectedCount(): number {
      return this.selectedIds.size
    },
  },
  watch: {
    visible(newVal: boolean) {
      if (newVal) {
        this.loadChildResources()
      } else {
        this.selectedIds = new Set<string>()
        this.children = []
      }
    },
  },
  methods: {
    async loadChildResources() {
      if (!this.folderId) return
      this.loading = true
      try {
        const folderComposable = useResourceFolders()
        const raw = await folderComposable.getChildResources(this.folderId)
        const list: Array<{ id: string; name: string; tags: string[] }> = []
        for (const child of raw) {
          const id = child.id?.value ?? child.id
          const name = child.name?.value ?? child.name ?? id
          const tags = child.tags?.value ?? child.tags ?? []
          list.push({
            id: String(id),
            name: String(name),
            tags: Array.isArray(tags) ? tags.map((t: any) => String(t)) : [],
          })
        }
        this.children = list
        // Default: select all
        this.selectedIds = new Set(list.map(c => c.id))
      } catch (err: any) {
        console.error('[SyncTagsDialog] loadChildResources error:', err)
        notify.toast('error', this.$t('folderCover.loadChildrenFailed'), err?.message || '')
      } finally {
        this.loading = false
      }
    },
    toggleChild(id: string) {
      if (this.selectedIds.has(id)) {
        this.selectedIds.delete(id)
      } else {
        this.selectedIds.add(id)
      }
      this.selectedIds = new Set<string>(this.selectedIds)
    },
    toggleSelectAll() {
      if (this.isAllSelected) {
        this.selectedIds = new Set<string>()
      } else {
        this.selectedIds = new Set(this.children.map(c => c.id))
      }
    },
    async handleSync() {
      if (this.selectedCount === 0) return
      this.syncing = true
      const sourceOpId = crypto.randomUUID()
      const track = this.trackPendingOp
      const clear = this.clearPendingOp
      if (typeof track === 'function') track(sourceOpId)
      try {
        const folderComposable = useResourceFolders()
        const selectedIds: Set<string> = this.selectedIds
        const targetIds = Array.from(selectedIds)
        const result = await folderComposable.syncTagsToChildren(this.folderId, targetIds, sourceOpId)
        if (result.ok) {
          notify.toast(
            'success',
            this.$t('folderCover.syncTagsTitle'),
            this.$t('folderCover.syncTagsSuccess', { count: result.updatedCount ?? targetIds.length })
          )
          this.$emit('synced', { updatedCount: result.updatedCount ?? targetIds.length })
          this.$emit('close')
        } else {
          notify.toast('error', this.$t('folderCover.syncTagsFailed'), result.message || '')
        }
      } catch (err: any) {
        console.error('[SyncTagsDialog] handleSync error:', err)
        notify.toast('error', this.$t('folderCover.syncTagsFailed'), err?.message || '')
      } finally {
        if (typeof clear === 'function') clear(sourceOpId)
        this.syncing = false
      }
    },
    handleOverlayMouseDown(event: MouseEvent) {
      if (event.target === event.currentTarget) {
        this.$emit('close')
      }
    },
  },
})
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
.modal-content {
  background: var(--bg-secondary);
  border-radius: 12px;
  width: 520px;
  max-width: 90vw;
  max-height: 90vh;
  overflow-y: auto;
  box-shadow: 0 20px 40px var(--shadow-medium);
}
.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 20px;
  border-bottom: 1px solid var(--border-color);
}
.modal-header h3 { margin: 0; color: var(--text-primary); }
.btn-close {
  background: none; border: none;
  color: var(--text-primary);
  font-size: 24px; cursor: pointer;
  padding: 0; width: 30px; height: 30px;
  display: flex; align-items: center; justify-content: center;
  border-radius: 4px;
}
.modal-body { padding: 20px; }
.modal-footer {
  display: flex; justify-content: flex-end; gap: 10px;
  padding: 20px; border-top: 1px solid var(--border-color);
}
.btn-cancel {
  background: var(--bg-tertiary); color: var(--text-primary);
  border: 1px solid var(--border-color);
  padding: 10px 20px; border-radius: 6px; cursor: pointer;
}
.btn-confirm {
  background: var(--accent-color); color: var(--action-accent-fg); border: none;
  padding: 10px 20px; border-radius: 6px; cursor: pointer; font-weight: 600;
}
.btn-confirm:disabled { opacity: 0.5; cursor: not-allowed; }
.sync-tags-loading {
  display: flex; flex-direction: column; align-items: center;
  padding: 24px; gap: 12px; color: var(--text-secondary);
}
.spinner {
  width: 24px; height: 24px;
  border: 3px solid var(--border-color);
  border-top-color: var(--accent-color);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }
.sync-tags-folder-tags { margin-bottom: 16px; }
.sync-tags-label { display: block; font-weight: 600; color: var(--text-primary); margin-bottom: 6px; }
.sync-tags-chips { display: flex; flex-wrap: wrap; gap: 4px; }
.sync-tags-chip {
  background: var(--accent-color); color: var(--action-accent-fg);
  font-size: 0.75rem; padding: 2px 8px; border-radius: 4px;
}
.sync-tags-empty { color: var(--text-secondary); font-size: 0.85rem; }
.sync-tags-select-all-row {
  display: flex; align-items: center; gap: 8px; margin-bottom: 8px;
}
.sync-tags-select-all {
  display: flex; align-items: center; gap: 8px; cursor: pointer;
  font-weight: 500; color: var(--text-primary);
}
.sync-tags-partial { font-size: 0.8rem; color: var(--text-secondary); }
.sync-tags-child-list {
  max-height: 300px; overflow-y: auto; border: 1px solid var(--border-color);
  border-radius: 6px; padding: 4px;
}
.sync-tags-child-item {
  display: flex; align-items: center; gap: 8px; padding: 8px 12px;
  border-radius: 4px; cursor: pointer;
  transition: background var(--transition-fast);
}
.sync-tags-child-item:hover { background: var(--bg-tertiary); }
.sync-tags-child-name { flex: 1; color: var(--text-primary); font-size: 0.9rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sync-tags-child-tags { color: var(--text-secondary); font-size: 0.75rem; max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sync-tags-empty-list { text-align: center; padding: 24px; color: var(--text-secondary); }
.sync-tags-hint { margin-top: 12px; font-size: 0.8rem; color: var(--text-secondary); }

@media (max-width: 768px) {
  .modal-content { width: 95vw; margin: 20px; }
}
</style>
