<template>
  <Teleport to="body">
  <div v-if="visible" class="modal-overlay" @mousedown="handleOverlayMouseDown">
    <div class="modal-content" @mousedown.stop>
      <div class="modal-header">
        <h3>{{ title || $t('common.folders.tree.selectFolder') }}</h3>
        <button class="btn-close" :disabled="busy" @click="handleClose" :aria-label="$t('common.close')"><AppIcon name="close" decorative size="14" /></button>
      </div>
      <div class="modal-body">
        <div class="tree-root">
          <!-- Root option (move to page root / unassign) -->
          <div v-if="showRootOption" class="folder-item root-item"
            :class="{ selected: selectedFolderId === null }"
            @click="selectedFolderId = null">
            <span class="folder-icon"><AppIcon name="file" decorative size="16" /></span>
            <div class="folder-info"><span class="folder-name">{{ $t('common.folders.tree.pageRoot') }}</span></div>
          </div>

          <!-- Loading -->
          <div v-if="loading" class="loading-hint">{{ $t('common.folders.tree.loading') }}</div>

          <!-- Tree nodes -->
          <template v-for="node in treeNodes" :key="node.id">
            <div class="folder-item"
              :class="{
                selected: selectedFolderId === node.id,
                disabled: isDisabled(node.id),
              }"
              :style="{ paddingLeft: (node.depth * 20 + 14) + 'px' }"
              @click="selectNode(node)">
              <span class="expand-toggle" v-if="node.hasChildren !== false" @click.stop="toggleExpand(node)">
                <AppIcon :name="expandedIds.has(node.id) ? 'chevron-down' : 'chevron-right'" decorative size="12" />
              </span>
              <span class="expand-toggle" v-else style="visibility:hidden"><AppIcon name="chevron-right" decorative size="12" /></span>
              <span class="folder-icon"><AppIcon name="folder" decorative size="16" /></span>
              <div class="folder-info">
                <span class="folder-name">{{ node.name }}</span>
                <span class="folder-desc" v-if="node.description">{{ node.description }}</span>
              </div>
            </div>
            <!-- Recursive children rendered inline by flat list with depth -->
          </template>

          <div v-if="treeNodes.length === 0 && !loading" class="empty-hint">
            <p>{{ $t('common.folders.tree.noFolders') }}</p>
            <button class="btn-create-new" :disabled="busy" @click="handleCreateNew">{{ $t('common.folders.tree.createNewFolder') }}</button>
          </div>
        </div>
        <div v-if="treeNodes.length > 0" class="new-folder-row">
          <button class="btn-create-new" :disabled="busy" @click="handleCreateNew">{{ $t('common.folders.tree.createNewFolder') }}</button>
        </div>
      </div>
      <div class="modal-footer">
        <div v-if="descendantScanning" class="scanning-hint">{{ $t('common.folders.tree.scanningDescendants') }}</div>
        <div v-if="descendantError" class="scanning-error">{{ descendantError }}</div>
        <button class="btn-cancel" :disabled="busy" @click="handleClose">{{ $t('common.cancel') }}</button>
        <button class="btn-confirm"
          :disabled="busy || selectedFolderId === undefined || descendantScanning || !!descendantError"
          @click="handleConfirm">{{ $t('common.confirm') }}</button>
      </div>
    </div>
  </div>
  </Teleport>
</template>

<script lang="ts">
import AppIcon from './common/AppIcon.vue'

let pickerOpIdCounter = 0

export default {
  name: 'FolderPickerDialog',
  components: { AppIcon },
  props: {
    visible: { type: Boolean, default: false },
    busy: { type: Boolean, default: false },
    pageId: { type: String, default: '' },
    title: { type: String, default: '' },
    /** Array of folder IDs that should be disabled (self + descendants) */
    disabledFolderIds: { type: Array as () => string[], default: () => [] },
    /** Whether to show the root/null option */
    showRootOption: { type: Boolean, default: false },
    /** Whether descendant scan is in progress (disables confirm) */
    descendantScanning: { type: Boolean, default: false },
    /** Error message from descendant scan (disables confirm when non-null) */
    descendantError: { type: String as () => string | null, default: null },
  },
  emits: ['close', 'select', 'create-new'],
  data() {
    return {
      selectedFolderId: undefined as string | null | undefined,
      treeNodes: [] as Array<{ id: string; name: string; description?: string; depth: number; hasChildren?: boolean }>,
      expandedIds: new Set<string>(),
      loading: false,
      childrenByParent: new Map<string, any[]>(),
      _opId: 0,
      _disposed: false,
    }
  },
  watch: {
    visible(newVal: boolean) {
      if (newVal) {
        this._opId = ++pickerOpIdCounter
        this._disposed = false
        this.selectedFolderId = undefined
        this.treeNodes = []
        this.expandedIds = new Set()
        this.childrenByParent = new Map()
        this.loadRoot(this._opId)
      } else {
        // Invalidate current operation so late results are discarded
        this._opId = ++pickerOpIdCounter
      }
    },
  },
  beforeUnmount() {
    this._disposed = true
    this._opId = ++pickerOpIdCounter
  },
  methods: {
    _alive(opId: number): boolean {
      return !this._disposed && this.visible && this._opId === opId
    },
    getApi() {
      const api = (window as any).electronAPI
      if (!api) throw new Error('API unavailable')
      return api
    },
    async loadRoot(opId: number) {
      this.loading = true
      try {
        const api = this.getApi()
        if (!api.folderTreeChildren) {
          const result = await api.folderList({ pageId: this.pageId, resourceType: [] })
          if (!this._alive(opId)) return
          if (result.ok) {
            this.treeNodes = (result.data || []).map((f: any) => ({ ...f, depth: 0 }))
          }
          return
        }
        const result = await api.folderTreeChildren({ pageId: this.pageId, parentFolderId: null })
        if (!this._alive(opId)) return
        if (result.ok) {
          this.treeNodes = (result.data || []).map((f: any) => ({ ...f, depth: 0 }))
        }
      } catch { /* ignore */ }
      finally {
        if (this._alive(opId)) this.loading = false
      }
    },
    async toggleExpand(node: any) {
      if (!this._alive(this._opId)) return
      if (this.expandedIds.has(node.id)) {
        this.expandedIds.delete(node.id)
        this.rebuildTree()
        return
      }
      this.expandedIds.add(node.id)
      const expandOpId = this._opId
      try {
        const api = this.getApi()
        if (api.folderTreeChildren) {
          const result = await api.folderTreeChildren({ pageId: this.pageId, parentFolderId: node.id })
          if (!this._alive(expandOpId)) return
          if (result.ok) {
            this.childrenByParent.set(node.id, result.data || [])
          }
        }
      } catch { /* ignore */ }
      if (this._alive(expandOpId)) this.rebuildTree()
    },
    rebuildTree() {
      const result: any[] = []
      const visit = (parentId: string | null, depth: number) => {
        const children = parentId === null
          ? this.treeNodes.filter(n => !n.depth || n.depth === 0)
          : (this.childrenByParent.get(parentId) || []).map((c: any) => ({ ...c, depth }))
        // If parentId is null, use root nodes from initial load
        if (parentId === null) {
          for (const n of this.treeNodes.filter(n => n.depth === 0 || n.parentFolderId == null)) {
            n.depth = depth
            result.push(n)
            if (this.expandedIds.has(n.id)) {
              visit(n.id, depth + 1)
            }
          }
        } else {
          for (const c of children) {
            c.depth = depth
            result.push(c)
            if (this.expandedIds.has(c.id)) {
              visit(c.id, depth + 1)
            }
          }
        }
      }
      visit(null, 0)
      this.treeNodes = result
    },
    selectNode(node: any) {
      if (this.isDisabled(node.id)) return
      this.selectedFolderId = node.id
    },
    isDisabled(folderId: string): boolean {
      return this.disabledFolderIds.includes(folderId)
    },
    handleClose() { if (!this.busy) this.$emit('close') },
    handleOverlayMouseDown(event: MouseEvent) {
      if (event.target === event.currentTarget) this.handleClose()
    },
    handleConfirm() {
      if (this.busy) return
      if (!this._alive(this._opId)) return
      if ((this as any).descendantScanning) return
      if ((this as any).descendantError) return
      if (this.selectedFolderId === undefined) return
      this.$emit('select', this.selectedFolderId ?? null)
    },
    handleCreateNew() {
      if (this.busy) return
      if (!this._alive(this._opId)) return
      this.$emit('create-new')
    },
  },
}
</script>

<style scoped>
.modal-overlay { position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.5); display: flex; align-items: center; justify-content: center; z-index: 1000; }
.modal-content { background: var(--bg-secondary); border-radius: 12px; width: 480px; max-width: 90vw; max-height: 80vh; display: flex; flex-direction: column; box-shadow: 0 20px 40px var(--shadow-medium); }
.modal-header { display: flex; justify-content: space-between; align-items: center; padding: 16px 20px; border-bottom: 1px solid var(--border-color); }
.modal-header h3 { margin: 0; color: var(--text-primary); }
.btn-close { background: none; border: none; color: var(--text-primary); font-size: 20px; cursor: pointer; }
.modal-body { padding: 16px 20px; overflow-y: auto; flex: 1; }
.modal-footer { display: flex; justify-content: flex-end; gap: 10px; padding: 16px 20px; border-top: 1px solid var(--border-color); }
.btn-cancel { background: var(--bg-tertiary); color: var(--text-primary); border: 1px solid var(--border-color); padding: 8px 20px; border-radius: 6px; cursor: pointer; }
.btn-confirm { background: var(--accent-color); color: var(--action-accent-fg); border: none; padding: 8px 20px; border-radius: 6px; cursor: pointer; font-weight: 600; }
.btn-confirm:disabled { opacity: 0.5; cursor: not-allowed; }
.empty-hint { text-align: center; padding: 30px 0; color: var(--text-secondary); }
.loading-hint { text-align: center; padding: 12px 0; color: var(--text-secondary); }
.btn-create-new { background: none; border: 1px dashed var(--border-color); color: var(--accent-color); padding: 8px 16px; border-radius: 6px; cursor: pointer; font-size: 0.9rem; width: 100%; }
.btn-create-new:hover { background: var(--bg-tertiary); }
.folder-item { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border: 1px solid transparent; border-radius: 6px; cursor: pointer; transition: all 0.15s; }
.folder-item:hover { border-color: var(--accent-color); }
.folder-item.selected { border-color: var(--accent-color); background: rgba(37, 99, 235, 0.06); }
.folder-item.disabled { opacity: 0.4; cursor: not-allowed; }
.folder-item.root-item { border-bottom: 1px solid var(--border-color); margin-bottom: 4px; }
.expand-toggle { width: 14px; font-size: 10px; color: var(--text-secondary); cursor: pointer; flex-shrink: 0; }
.folder-icon { font-size: 1.2rem; flex-shrink: 0; }
.folder-info { display: flex; flex-direction: column; gap: 1px; overflow: hidden; }
.folder-name { color: var(--text-primary); font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.folder-desc { color: var(--text-secondary); font-size: 0.75rem; }
.tree-root { display: flex; flex-direction: column; gap: 2px; }
.new-folder-row { margin-top: 12px; }
</style>
