<template>
  <div class="child-cover-grid">
    <!-- Loading state -->
    <div v-if="loading" class="cover-grid-loading">
      <div class="cover-grid-skeleton" v-for="n in 4" :key="'skel-' + n">
        <div class="skeleton-thumb"></div>
        <div class="skeleton-name"></div>
      </div>
    </div>

    <!-- Error state -->
    <div v-else-if="loadError" class="cover-grid-error">
      <p>{{ $t('folderCover.loadChildrenFailed') }}</p>
      <button class="btn-retry" @click="loadChildren">{{ $t('refresh') }}</button>
    </div>

    <!-- Empty state -->
    <div v-else-if="children.length === 0" class="cover-grid-empty">
      <p>{{ $t('folderCover.noChildren') }}</p>
    </div>

    <!-- No children with covers -->
    <div v-else-if="childrenWithCovers.length === 0" class="cover-grid-empty">
      <p>{{ $t('folderCover.noCoverChildren') }}</p>
    </div>

    <!-- Grid -->
    <div v-else class="cover-grid">
      <div
        v-for="child in childrenWithCovers"
        :key="child.id"
        class="cover-grid-cell"
        :class="{ 'cover-grid-cell--selected': selectedResourceId === child.id }"
        @click="$emit('select', child.id)"
      >
        <img
          v-if="getCoverUrlForChild(child.id)"
          :src="getCoverUrlForChild(child.id)!"
          :alt="child.name"
          class="cover-grid-thumb"
          @error="handleImageError(child)"
        />
        <div v-else class="cover-grid-placeholder">
          <span class="placeholder-icon"><AppIcon name="manga" decorative size="24" /></span>
        </div>
        <div class="cover-grid-name">{{ child.name }}</div>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { useResourceFolders } from '../composables/useResourceFolders'
import { getCoverUrl } from '../utils/CoverManager.ts'
import AppIcon from './common/AppIcon.vue'

interface ChildWithCover {
  id: string
  name: string
  coverPath: string
}

export default {
  name: 'ChildResourceCoverGrid',
  components: { AppIcon },
  props: {
    folderId: { type: String, required: true },
    selectedResourceId: { type: String, default: '' },
  },
  emits: ['select'],
  data() {
    return {
      children: [] as any[],
      loading: false,
      loadError: false,
      coverUrls: {} as Record<string, string | null>,
    }
  },
  computed: {
    childrenWithCovers(): ChildWithCover[] {
      const result: ChildWithCover[] = []
      for (const child of this.children) {
        const coverPath = this.extractCoverPath(child)
        if (!coverPath) continue
        result.push({
          id: child.id?.value ?? child.id,
          name: child.name?.value ?? child.name ?? '未命名',
          coverPath,
        })
      }
      return result
    },
  },
  watch: {
    folderId: {
      immediate: true,
      handler(newVal: string) {
        if (newVal) {
          this.loadChildren()
        }
      },
    },
  },
  methods: {
    extractCoverPath(item: any): string | null {
      const coverFields = ['coverPath', 'cover', 'thumbnail', 'thumbnailPath']
      for (const field of coverFields) {
        const val = item[field]
        const raw = val?.value ?? val
        if (typeof raw === 'string' && raw.trim() !== '') {
          return raw
        }
      }
      return null
    },
    async loadChildren() {
      if (!this.folderId) return
      this.loading = true
      this.loadError = false
      this.children = []
      this.coverUrls = {}
      try {
        const folderComposable = useResourceFolders()
        const result = await folderComposable.getChildResources(this.folderId)
        this.children = Array.isArray(result) ? result : []
        // Load cover URLs asynchronously into reactive map
        for (const child of this.childrenWithCovers) {
          const childId = child.id
          try {
            const url = await getCoverUrl(child.coverPath)
            this.coverUrls = { ...this.coverUrls, [childId]: url || null }
          } catch {
            this.coverUrls = { ...this.coverUrls, [childId]: null }
          }
        }
      } catch (err: any) {
        console.error('[ChildResourceCoverGrid] loadChildren error:', err)
        this.loadError = true
      } finally {
        this.loading = false
      }
    },
    getCoverUrlForChild(childId: string): string | null {
      return this.coverUrls[childId] ?? null
    },
    handleImageError(child: ChildWithCover) {
      this.coverUrls = { ...this.coverUrls, [child.id]: null }
    },
  },
}
</script>

<style scoped>
.child-cover-grid {
  width: 100%;
}

.cover-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(100px, 1fr));
  gap: 10px;
}

.cover-grid-cell {
  border: 2px solid var(--border-color);
  border-radius: 8px;
  padding: 6px;
  cursor: pointer;
  transition: all var(--transition-fast);
  text-align: center;
  background: var(--bg-primary);
}

.cover-grid-cell:hover {
  border-color: var(--accent-color);
}

.cover-grid-cell--selected {
  border-color: var(--accent-color);
  background: rgba(37, 99, 235, 0.06);
}

.cover-grid-thumb {
  width: 100%;
  height: 80px;
  object-fit: cover;
  border-radius: 4px;
  display: block;
}

.cover-grid-placeholder {
  width: 100%;
  height: 80px;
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

.cover-grid-name {
  font-size: 0.75rem;
  color: var(--text-secondary);
  margin-top: 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cover-grid-loading {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(100px, 1fr));
  gap: 10px;
}

.cover-grid-skeleton {
  text-align: center;
}

.skeleton-thumb {
  width: 100%;
  height: 80px;
  background: var(--bg-tertiary);
  border-radius: 4px;
  animation: skeleton-pulse 1.5s ease-in-out infinite;
}

.skeleton-name {
  height: 14px;
  width: 70%;
  margin: 6px auto 0;
  background: var(--bg-tertiary);
  border-radius: 4px;
  animation: skeleton-pulse 1.5s ease-in-out infinite;
}

@keyframes skeleton-pulse {
  0%, 100% { opacity: 0.5; }
  50% { opacity: 1; }
}

.cover-grid-error,
.cover-grid-empty {
  text-align: center;
  padding: 24px;
  color: var(--text-secondary);
  font-size: 0.9rem;
}

.btn-retry {
  margin-top: 8px;
  padding: 6px 16px;
  background: var(--accent-color);
  color: var(--action-accent-fg);
  border: none;
  border-radius: 6px;
  cursor: pointer;
  font-size: 0.85rem;
}
</style>
