<template>
  <div
    class="folder-card"
    @contextmenu.prevent="handleContextMenu"
    @click="$emit('click', folder)"
  >
    <div class="folder-card-icon">
      <img v-if="folderCoverOverride?.coverUrl || coverUrl" :src="folderCoverOverride?.coverUrl || coverUrl" :style="{ objectPosition: coverObjectPosition(folderCoverOverride) }" alt="folder cover" class="folder-card-cover" @error="coverUrl = null" />
      <span v-else class="folder-card-default-icon" v-html="defaultIconSvg"></span>
    </div>
    <div class="folder-card-name">{{ folder.name }}</div>
    <div class="folder-card-desc" v-if="folder.description">{{ folder.description }}</div>
    <div class="folder-card-meta" v-if="folder.metadata && Object.keys(folder.metadata).length">
      <span v-for="(val, k) in folder.metadata" :key="k" class="folder-meta-tag">{{ val }}</span>
    </div>
    <div class="folder-card-tags" v-if="folder.tags && folder.tags.length">
      <span v-for="tag in folder.tags.slice(0, 5)" :key="tag" class="folder-tag">{{ tag }}</span>
    </div>
    <div class="folder-card-count">{{ childCount }} 个子资源</div>
  </div>
</template>

<script lang="ts">
import { coverObjectPosition, useCoverOverride } from '../composables/useCoverOverride'
import { getFolderCoverUrl } from '../utils/CoverManager.ts'

const TYPE_ICON_MAP: Record<string, string> = {
  game: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="11" x2="10" y2="11"/><line x1="8" y1="9" x2="8" y2="13"/><line x1="15" y1="12" x2="15.01" y2="12"/><line x1="18" y1="10" x2="18.01" y2="10"/><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M12 12h.01"/></svg>',
  software: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>',
  image: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>',
  manga: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>',
  video: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="2"/><path d="M10 8l6 4-6 4V8z"/></svg>',
  audio: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
  novel: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
  website: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
  other: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>',
  default: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>',
}

export default {
  name: 'ResourceFolderCard',
  setup(props) {
    const folderCoverOverride = useCoverOverride(() => props.folder?.id
      ? { targetKind: 'folder', targetType: '', targetId: String(props.folder.id) }
      : null)
    return { folderCoverOverride, coverObjectPosition }
  },
  props: {
    folder: { type: Object, required: true },
    childCount: { type: Number, default: 0 },
    scale: { type: Number, default: 100 },
  },
  emits: ['click', 'edit', 'delete', 'contextmenu'],
  data() {
    return {
      coverUrl: null as string | null,
    }
  },
  computed: {
    defaultIconSvg(): string {
      const rt = this.folder.resourceType || ''
      const normalized = rt.toLowerCase()
      if (normalized === 'game') return TYPE_ICON_MAP.game
      if (normalized === 'software') return TYPE_ICON_MAP.software
      if (normalized === 'image' || normalized === 'manga' || normalized === 'singleimage') return TYPE_ICON_MAP.image
      if (normalized === 'video' || normalized === 'anime' || normalized === 'videofolder') return TYPE_ICON_MAP.video
      if (normalized === 'audio' || normalized === 'audiofolder') return TYPE_ICON_MAP.audio
      if (normalized === 'novel') return TYPE_ICON_MAP.novel
      if (normalized === 'website') return TYPE_ICON_MAP.website
      if (normalized === 'other') return TYPE_ICON_MAP.other
      return TYPE_ICON_MAP.default
    },
  },
  watch: {
    folder: {
      immediate: true,
      handler() {
        this.loadCover()
      },
    },
  },
  methods: {
    async loadCover() {
      this.coverUrl = null
      try {
        const url = await getFolderCoverUrl(this.folder)
        if (url) {
          this.coverUrl = url
        }
      } catch {
        this.coverUrl = null
      }
    },
    handleContextMenu(event: MouseEvent): void {
      this.$emit('contextmenu', {
        event,
        folder: this.folder,
        menuItems: [
          { key: 'openFolderInWindow', icon: 'window', label: '在新窗口打开' },
          { key: 'expandFolderInline', icon: 'folder-open', label: '在当前页展开' },
          { key: 'editFolderAction', icon: 'edit', label: '编辑文件夹' },
          { key: 'edit-cover', icon: 'manga', label: '设置封面' },
          { key: 'deleteFolderAction', icon: 'trash', label: '删除文件夹' },
        ],
      })
    },
  },
}
</script>

<style scoped>
.folder-card {
  border: 2px dashed var(--border-color);
  border-radius: 12px;
  padding: 16px;
  background: var(--bg-secondary);
  cursor: pointer;
  transition: all 0.2s;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 120px;
}
.folder-card:hover {
  border-color: var(--accent-color);
  box-shadow: 0 4px 12px var(--shadow-medium);
}
.folder-card-icon { font-size: 2rem; text-align: center; display: flex; align-items: center; justify-content: center; height: 64px; }
.folder-card-cover { width: 100%; height: 64px; object-fit: cover; border-radius: 6px; }
.folder-card-default-icon { display: flex; align-items: center; justify-content: center; color: var(--text-secondary); opacity: 0.6; }
.folder-card-default-icon :deep(svg) { width: 32px; height: 32px; }
.folder-card-name { font-weight: 600; color: var(--text-primary); font-size: 0.95rem; text-align: center; }
.folder-card-desc { color: var(--text-secondary); font-size: 0.8rem; text-align: center; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.folder-card-meta { display: flex; flex-wrap: wrap; gap: 4px; justify-content: center; }
.folder-meta-tag { background: var(--bg-tertiary); color: var(--text-secondary); font-size: 0.7rem; padding: 1px 6px; border-radius: 4px; }
.folder-card-tags { display: flex; flex-wrap: wrap; gap: 4px; justify-content: center; }
.folder-tag { background: var(--accent-color); color: var(--action-accent-fg); font-size: 0.7rem; padding: 1px 6px; border-radius: 4px; }
.folder-card-count { text-align: center; color: var(--text-secondary); font-size: 0.75rem; margin-top: 4px; }
</style>
