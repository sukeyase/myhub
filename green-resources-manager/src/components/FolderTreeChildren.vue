<template>
  <div
    class="folder-tree-children"
    :class="{ 'folder-tree-children--resource-library': resourceLibraryPresentation }"
    :data-quicklook-folder-scope="parentFolderId || ''"
    :data-quicklook-visible-count="visibleResources.length"
  >
    <!-- Sub-folder cards -->
    <div v-if="childFolders.length > 0" class="sub-folders-section">
      <div v-for="folder in childFolders" :key="folder.id"
        :data-folder-id="folder.id"
        class="folder-tree-node">
        <ExpandableResourceFolderCard
          :folder="folder"
          :page-id="pageId"
          :is-expanded="isExpanded(folder.id)"
          :resource-library-presentation="resourceLibraryPresentation"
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
          :resource-library-presentation="resourceLibraryPresentation"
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
          @click="!resourceLibraryPresentation && $emit('resource-click', res)">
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

const props = withDefaults(defineProps<{
  pageId: string
  parentFolderId: string | null
  expandedIds: Set<string>
  nodeStates: Record<string, { loading: boolean; error: string | null; warning: string | null }>
  childrenCache: Map<string, { folders: any[]; resources: any[]; loadedAt: number }>
  resourceLibraryPresentation?: boolean
}>(), {
  resourceLibraryPresentation: false,
})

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

/* Resource-library branch: keep the recursive data/event contract, but present
 * child folders as a bounded shelf and child resources as the same card rail. */
.folder-tree-children--resource-library {
  min-width: 0;
  padding: var(--spacing-sm, 0.5rem) 0 0 var(--spacing-lg, 1rem);
  border-inline-start: 1px solid var(--resource-library-glass-border, var(--border-color));
}

.folder-tree-children--resource-library .sub-folders-section {
  gap: var(--spacing-sm, 0.5rem);
}

.folder-tree-children--resource-library .child-resources-section {
  min-width: 0;
  margin-top: var(--spacing-md, 0.75rem);
}

.folder-tree-children--resource-library .resources-grid {
  grid-template-columns: repeat(auto-fill, minmax(min(100%, var(--resource-library-track-width, 300px)), min(100%, var(--resource-library-track-width, 300px))));
  justify-content: start;
  gap: var(--spacing-md, 0.75rem);
  min-width: 0;
}

.folder-tree-children--resource-library .resource-card-wrapper {
  min-width: 0;
  max-width: 300px;
}

.folder-tree-children--resource-library .load-more-btn {
  min-width: 2.75rem;
  min-height: 2.75rem;
  margin-top: var(--spacing-md, 0.75rem);
  padding: var(--spacing-sm, 0.5rem) var(--spacing-md, 0.75rem);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md, 0.5rem);
  background: var(--bg-card);
  color: var(--text-primary);
  font: inherit;
  cursor: pointer;
}

.folder-tree-children--resource-library .load-more-btn:hover {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.folder-tree-children--resource-library .load-more-btn:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.folder-tree-children--resource-library .empty-children,
.folder-tree-children--resource-library .loading-spinner,
.folder-tree-children--resource-library .error-banner {
  padding: var(--spacing-md, 0.75rem);
  border-radius: var(--radius-md, 0.5rem);
  font-size: var(--font-size-sm, 0.8125rem);
}

.folder-tree-children--resource-library .empty-children,
.folder-tree-children--resource-library .loading-spinner {
  color: var(--text-tertiary);
}

.folder-tree-children--resource-library .error-banner {
  border: 1px solid color-mix(in srgb, var(--danger-color) 36%, transparent);
  background: color-mix(in srgb, var(--danger-color) 10%, var(--bg-card));
  color: var(--danger-color);
}

@media (max-width: 50rem) {
  .folder-tree-children--resource-library {
    padding-inline-start: var(--spacing-md, 0.75rem);
  }

  .folder-tree-children--resource-library .resources-grid {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, var(--resource-library-track-width, 300px)), min(100%, var(--resource-library-track-width, 300px))));
  }
}

@media (prefers-reduced-motion: reduce) {
  .folder-tree-children--resource-library .load-more-btn {
    transition: none;
  }
}
</style>
