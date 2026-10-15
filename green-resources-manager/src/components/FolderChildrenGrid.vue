<template>
  <div class="folder-children-grid">
    <!-- Search bar -->
    <div class="children-search-bar">
      <input
        v-model="inputQuery"
        type="text"
        class="children-search-input"
        :placeholder="searchPlaceholder"
        @input="onSearchInput"
      />
      <button
        v-if="inputQuery"
        class="children-search-clear"
        @click="clearSearch"
        title="清除搜索"
      ><AppIcon name="close" decorative size="12" /></button>
    </div>

    <!-- Loading state -->
    <div v-if="loading" class="children-loading">
      <div class="skeleton-card" v-for="n in 4" :key="'skel-' + n">
        <div class="skeleton-thumb"></div>
        <div class="skeleton-name"></div>
      </div>
    </div>

    <!-- Error state -->
    <div v-else-if="error" class="children-error">
      <p class="children-error-message">{{ error }}</p>
      <button class="btn-retry" @click="$emit('retry', folderId)">重试</button>
    </div>

    <!-- All unsupported -->
    <div v-else-if="children.length === 0 && warning && !hasMatchingResults" class="children-empty">
      <p class="children-warning">{{ warning }}</p>
    </div>

    <!-- True empty folder -->
    <div v-else-if="children.length === 0 && !warning" class="children-empty">
      <p>此文件夹为空</p>
      <button class="btn-import" @click="$emit('import-resources', folderId)">导入资源</button>
    </div>

    <!-- Search no results -->
    <div v-else-if="hasSearchNoResults" class="children-empty">
      <p>未找到匹配资源</p>
    </div>

    <!-- Children grid with partial unsupported warning -->
    <div v-else class="children-grid-content">
      <div v-if="warning" class="children-warning-banner">{{ warning }}</div>

      <FunGrid
        mode="auto-fill"
        :scale="scale"
        :baseWidth="280"
        :minScaledWidth="100"
        gap="16px"
        padding="8px 0"
        :singleColumnOnMobile="true"
        :class="{}"
      >
        <MediaCard
          v-for="child in visibleFilteredChildren"
          :key="child.id?.value || child.id"
          :item="child"
          :type="childMediaCardType(child)"
          :is-electron-environment="isElectronEnvironment"
          :file-exists="fileExists(child)"
          :scale="scale"
          :is-running="isRunning(child)"
          :is-multi-select-mode="isMultiSelectMode"
          :is-selected="isSelected(child)"
          @click="$emit('show-detail', child)"
          @contextmenu.prevent="$emit('context-menu', $event, child)"
          @action="$emit('resource-action', child)"
          @toggle-select="$emit('toggle-select', child)"
        />
      </FunGrid>

      <div v-if="hasMore" class="children-load-more">
        <button class="btn-load-more" @click="loadMore">
          加载更多 ({{ visibleCount }} / {{ filteredChildren.length }})
        </button>
      </div>
    </div>
  </div>
</template>

<script>
import FunGrid from '../fun-ui/layout/Grid/FunGrid.vue'
import MediaCard from './MediaCard.vue'
import AppIcon from './common/AppIcon.vue'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import { mediaCardTypeForResource } from '../utils/resourceTypeRegistry'

const CHILDREN_BATCH_SIZE = 24

export default {
  name: 'FolderChildrenGrid',
  components: { FunGrid, MediaCard, AppIcon },
  props: {
    children: { type: Array, required: true },
    loading: { type: Boolean, default: false },
    error: { type: String, default: null },
    warning: { type: String, default: null },
    folderId: { type: String, required: true },
    scale: { type: Number, default: 100 },
    isElectronEnvironment: { type: Boolean, default: false },
    isMultiSelectMode: { type: Boolean, default: false },
    fileExists: { type: Function, default: () => true },
    isRunning: { type: Function, default: () => false },
    isSelected: { type: Function, default: () => false },
    searchPlaceholder: { type: String, default: '搜索子资源...' },
  },
  emits: [
    'show-detail',
    'resource-action',
    'context-menu',
    'toggle-select',
    'import-resources',
    'retry',
  ],
  data() {
    return {
      inputQuery: '',
      appliedQuery: '',
      debounceTimer: null,
      visibleCount: CHILDREN_BATCH_SIZE,
    }
  },
  computed: {
    filteredChildren() {
      const q = this.appliedQuery.trim()
      if (!q) return this.children
      const nq = q.normalize('NFC').toLocaleLowerCase()
      return this.children.filter((child) => {
        const name = String(
          BaseResources.extractPrimitiveValue(child.name?.value ?? child.name) ?? ''
        ).normalize('NFC').toLocaleLowerCase()
        const desc = String(
          BaseResources.extractPrimitiveValue(child.description?.value ?? child.description) ?? ''
        ).normalize('NFC').toLocaleLowerCase()
        const tags = BaseResources.extractPrimitiveValue(child.tags?.value ?? child.tags) ?? []
        return (
          name.includes(nq) ||
          desc.includes(nq) ||
          (Array.isArray(tags) && tags.some((t) => String(t).normalize('NFC').toLocaleLowerCase().includes(nq)))
        )
      })
    },
    visibleFilteredChildren() {
      return this.filteredChildren.slice(0, this.visibleCount)
    },
    hasMore() {
      return this.visibleCount < this.filteredChildren.length
    },
    hasMatchingResults() {
      return this.filteredChildren.length > 0
    },
    hasSearchNoResults() {
      return (
        !this.loading &&
        !this.error &&
        this.children.length > 0 &&
        this.appliedQuery.trim() !== '' &&
        this.filteredChildren.length === 0
      )
    },
  },
  watch: {
    folderId() {
      this.clearSearch()
    },
  },
  methods: {
    childMediaCardType(child) {
      const rt = String(
        BaseResources.extractPrimitiveValue(child.resourceType?.value ?? child.resourceType) ?? ''
      )
      return mediaCardTypeForResource(rt)
    },
    onSearchInput() {
      if (this.debounceTimer) clearTimeout(this.debounceTimer)
      this.debounceTimer = setTimeout(() => {
        this.appliedQuery = this.inputQuery
        this.visibleCount = CHILDREN_BATCH_SIZE
      }, 200)
    },
    clearSearch() {
      this.inputQuery = ''
      this.appliedQuery = ''
      this.visibleCount = CHILDREN_BATCH_SIZE
      if (this.debounceTimer) {
        clearTimeout(this.debounceTimer)
        this.debounceTimer = null
      }
    },
    loadMore() {
      this.visibleCount = Math.min(this.visibleCount + CHILDREN_BATCH_SIZE, this.filteredChildren.length)
    },
  },
  beforeUnmount() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
  },
}
</script>

<style scoped>
.folder-children-grid {
  padding: 12px 16px 16px;
  background: var(--bg-tertiary);
  border-radius: 8px;
  border: 1px solid var(--border-color);
}
.children-search-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  position: relative;
}
.children-search-input {
  flex: 1;
  padding: 6px 12px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  font-size: 0.85rem;
  background: var(--bg-primary);
  color: var(--text-primary);
  outline: none;
}
.children-search-input:focus {
  border-color: var(--accent-color);
}
.children-search-clear {
  position: absolute;
  right: 8px;
  background: none;
  border: none;
  cursor: pointer;
  color: var(--text-secondary);
  font-size: 0.85rem;
  padding: 2px 6px;
  border-radius: 50%;
}
.children-search-clear:hover {
  background: var(--bg-secondary);
  color: var(--text-primary);
}
.children-loading {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 12px;
}
.skeleton-card {
  border-radius: 8px;
  overflow: hidden;
  background: var(--bg-primary);
  border: 1px solid var(--border-color);
}
.skeleton-thumb {
  height: 120px;
  background: linear-gradient(90deg, var(--bg-tertiary) 25%, var(--bg-secondary) 50%, var(--bg-tertiary) 75%);
  animation: skeleton-pulse 1.5s infinite;
}
.skeleton-name {
  height: 20px;
  margin: 10px;
  background: linear-gradient(90deg, var(--bg-tertiary) 25%, var(--bg-secondary) 50%, var(--bg-tertiary) 75%);
  animation: skeleton-pulse 1.5s infinite;
  border-radius: 4px;
}
@keyframes skeleton-pulse {
  0% { opacity: 0.6; }
  50% { opacity: 1; }
  100% { opacity: 0.6; }
}
.children-error,
.children-empty {
  text-align: center;
  padding: 24px 16px;
  color: var(--text-secondary);
}
.children-error-message {
  margin-bottom: 12px;
  color: var(--text-primary);
}
.children-warning {
  color: var(--text-secondary);
  font-size: 0.9rem;
}
.children-warning-banner {
  padding: 6px 12px;
  margin-bottom: 10px;
  background: rgba(251, 191, 36, 0.1);
  border: 1px solid rgba(251, 191, 36, 0.3);
  border-radius: 6px;
  color: var(--text-secondary);
  font-size: 0.8rem;
}
.btn-retry,
.btn-import {
  display: inline-block;
  margin-top: 8px;
  padding: 6px 16px;
  border: 1px solid var(--accent-color);
  border-radius: 6px;
  background: transparent;
  color: var(--accent-color);
  cursor: pointer;
  font-size: 0.85rem;
  transition: all 0.2s;
}
.btn-retry:hover,
.btn-import:hover {
  background: var(--accent-color);
  color: var(--action-accent-fg);
}
.children-load-more {
  text-align: center;
  padding: 12px 0 4px;
}
.btn-load-more {
  padding: 6px 20px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-primary);
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 0.8rem;
  transition: all 0.2s;
}
.btn-load-more:hover {
  border-color: var(--accent-color);
  color: var(--accent-color);
}
</style>
