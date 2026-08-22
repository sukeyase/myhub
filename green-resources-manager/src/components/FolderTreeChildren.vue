<template>
  <div class="folder-tree-children">
    <!-- Sub-folder cards -->
    <div v-if="childFolders.length > 0" class="sub-folders-section">
      <div v-for="folder in childFolders" :key="folder.id"
        :data-folder-id="folder.id"
        class="folder-tree-node">
        <ExpandableResourceFolderCard
          :folder="folder"
          :page-id="pageId"
          @click="handleFolderClick(folder)"
          @contextmenu="(payload: any) => $emit('folder-contextmenu', payload)"
        />
        <!-- Recursive child rendering if expanded -->
        <FolderTreeChildren
          v-if="isExpanded(folder.id)"
          :page-id="pageId"
          :parent-folder-id="folder.id"
          :expanded-ids="expandedIds"
          :node-states="nodeStates"
          :children-cache="childrenCache"
          @toggle="(fid: string) => $emit('toggle', fid)"
          @resource-click="(r: any) => $emit('resource-click', r)"
          @folder-contextmenu="(payload: any) => $emit('folder-contextmenu', payload)"
        >
          <template #resource-card="slotProps">
            <slot name="resource-card" v-bind="slotProps" />
          </template>
          <template #recommendation="recProps">
            <slot name="recommendation" v-bind="recProps" />
          </template>
        </FolderTreeChildren>
        <!-- Phase 19 Round 2 v3: 嵌套文件夹推荐扩展点 -->
        <slot name="recommendation" :folder-id="folder.id" />
      </div>
    </div>

    <!-- Child resources grid (delegated to existing component pattern) -->
    <div v-if="childResources.length > 0" class="child-resources-section">
      <div class="resources-grid">
        <div v-for="res in visibleResources" :key="res.id"
          :data-resource-id="res.id"
          class="resource-card-wrapper"
          @click="$emit('resource-click', res)">
          <slot name="resource-card" :resource="res" />
        </div>
      </div>
      <button v-if="childResources.length > visibleResources.length"
        class="load-more-btn" @click="showMore">
        {{ t('common.folders.tree.loadMore', { count: childResources.length - visibleResources.length }) }}
      </button>
    </div>

    <!-- Empty state -->
    <div v-if="childFolders.length === 0 && childResources.length === 0 && !loading"
      class="empty-children">
      {{ t('common.folders.tree.empty') }}
    </div>

    <!-- Loading -->
    <div v-if="loading" class="loading-spinner">{{ t('common.folders.tree.loading') }}</div>

    <!-- Error -->
    <div v-if="error" class="error-banner">{{ error }}</div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import ExpandableResourceFolderCard from './ExpandableResourceFolderCard.vue'

const { t } = useI18n()

const BATCH_SIZE = 24

const props = defineProps<{
  pageId: string
  parentFolderId: string | null
  expandedIds: Set<string>
  nodeStates: Record<string, { loading: boolean; error: string | null; warning: string | null }>
  childrenCache: Map<string, { folders: any[]; resources: any[]; loadedAt: number }>
}>()

const emit = defineEmits<{
  toggle: [folderId: string]
  'folder-contextmenu': [payload: any]
  'resource-click': [resource: any]
}>()

const visibleCount = ref(BATCH_SIZE)

const cached = computed(() => {
  const key = props.parentFolderId || '__root__'
  return props.childrenCache.get(key) || null
})

const childFolders = computed(() => cached.value?.folders || [])
const childResources = computed(() => cached.value?.resources || [])
const visibleResources = computed(() => childResources.value.slice(0, visibleCount.value))
const loading = computed(() => {
  const key = props.parentFolderId || '__root__'
  return props.nodeStates[key]?.loading || false
})
const error = computed(() => {
  const key = props.parentFolderId || '__root__'
  return props.nodeStates[key]?.error || null
})

function isExpanded(folderId: string): boolean {
  return props.expandedIds.has(folderId)
}

function handleFolderClick(folder: any) {
  // Single action: parent toggles expand/collapse
  emit('toggle', folder.id)
}

function showMore() {
  visibleCount.value = Math.min(visibleCount.value + BATCH_SIZE, childResources.value.length)
}

// Reset pagination when data changes
watch(() => cached.value?.loadedAt, () => {
  visibleCount.value = BATCH_SIZE
})
</script>

<style scoped>
.folder-tree-children { padding-left: 20px; }
.sub-folders-section { display: flex; flex-direction: column; gap: 8px; }
.child-resources-section { margin-top: 12px; }
.resources-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 12px; }
.load-more-btn { margin-top: 12px; padding: 6px 16px; border: 1px solid #E2E8F0; border-radius: 6px; background: #FFF; cursor: pointer; font-size: 13px; }
.empty-children { padding: 20px; text-align: center; color: #94A3B8; font-size: 14px; }
.loading-spinner { padding: 20px; text-align: center; color: #94A3B8; }
.error-banner { padding: 8px; background: #FEE2E2; color: #DC2626; border-radius: 6px; font-size: 13px; }
</style>
