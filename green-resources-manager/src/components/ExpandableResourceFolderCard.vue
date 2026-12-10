<template>
  <div
    class="folder-card"
    :class="{
      'folder-card--expanded': isExpanded,
      'folder-card--resource-library': resourceLibraryPresentation,
    }"
    :role="resourceLibraryPresentation ? 'button' : undefined"
    :tabindex="resourceLibraryPresentation ? 0 : undefined"
    :aria-expanded="resourceLibraryPresentation ? String(isExpanded) : undefined"
    :aria-label="resourceLibraryPresentation ? folder.name : undefined"
    @contextmenu.prevent="handleContextMenu"
    @click="handlePrimaryClick"
    @keydown.enter="handleKeyboardActivation"
    @keydown.space="handleKeyboardActivation"
  >
    <div class="folder-card-icon">
      <img
        v-if="folderCoverOverride?.coverUrl || coverUrl"
        :src="folderCoverOverride?.coverUrl || coverUrl" :style="{ objectPosition: coverObjectPosition(folderCoverOverride) }"
        :alt="resourceLibraryPresentation ? folder.name : 'folder cover'"
        class="folder-card-cover"
        :data-cover-key="folderCoverWatchKey"
        @error="handleCoverError"
      />
      <span
        v-else
        class="folder-card-default-icon"
        :data-folder-glyph="resourceLibraryPresentation ? 'true' : undefined"
        v-html="resourceLibraryPresentation ? folderIconSvg : defaultIconSvg"
      ></span>
    </div>
    <div class="folder-card-name" :title="resourceLibraryPresentation ? folder.name : undefined">{{ folder.name }}</div>
    <div class="folder-card-desc" v-if="folder.description">{{ folder.description }}</div>
    <div class="folder-card-meta" v-if="folder.metadata && Object.keys(folder.metadata).length">
      <span v-for="(val, k) in folder.metadata" :key="k" class="folder-meta-tag">{{ val }}</span>
    </div>
    <div class="folder-card-tags" v-if="folder.tags && folder.tags.length">
      <span v-for="tag in folder.tags.slice(0, 5)" :key="tag" class="folder-tag">{{ tag }}</span>
    </div>
    <div class="folder-card-count">{{ $t('common.folders.tree.childCount', { count: childCount }) }}</div>
    <div v-if="isExpanded" class="folder-card-expand-indicator" :title="$t('common.folders.tree.expanded')">
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
    </div>
    <div v-else class="folder-card-collapse-indicator" :title="$t('common.folders.tree.clickToExpand')">
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
    </div>
  </div>
</template>

<script>
import { coverObjectPosition, useCoverOverride } from '../composables/useCoverOverride'
import { getFolderCoverUrl } from '../utils/CoverManager.ts'

const TYPE_ICON_MAP = {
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

const folderObjectIds = new WeakMap()
let nextFolderObjectId = 0

function getFolderObjectId(folder) {
  if (!folder || typeof folder !== 'object') return 'none'
  let objectId = folderObjectIds.get(folder)
  if (!objectId) {
    nextFolderObjectId += 1
    objectId = String(nextFolderObjectId)
    folderObjectIds.set(folder, objectId)
  }
  return objectId
}

function readReactiveValue(value) {
  if (value && typeof value === 'object' && 'value' in value) return value.value
  return value
}

function stringifyCoverPart(value) {
  const primitive = readReactiveValue(value)
  if (primitive === null || primitive === undefined) return ''
  return typeof primitive === 'string' ? primitive : String(primitive)
}

export default {
  name: 'ExpandableResourceFolderCard',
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
    isExpanded: { type: Boolean, default: false },
    resourceLibraryPresentation: { type: Boolean, default: false },
  },
  emits: ['click', 'edit', 'delete', 'contextmenu'],
  data() {
    return {
      coverUrl: null,
      coverRequestId: 0,
      isDisposed: false,
    }
  },
  computed: {
    folderIconSvg() {
      return TYPE_ICON_MAP.default
    },
    defaultIconSvg() {
      const rt = (this.folder.resourceType || '').toLowerCase()
      if (rt === 'game') return TYPE_ICON_MAP.game
      if (rt === 'software') return TYPE_ICON_MAP.software
      if (rt === 'image' || rt === 'manga' || rt === 'singleimage' || rt === 'single-image') return TYPE_ICON_MAP.image
      if (rt === 'video' || rt === 'movie' || rt === 'videofolder' || rt === 'animation') return TYPE_ICON_MAP.video
      if (rt === 'audio' || rt === 'audiofolder') return TYPE_ICON_MAP.audio
      if (rt === 'novel') return TYPE_ICON_MAP.novel
      if (rt === 'website') return TYPE_ICON_MAP.website
      if (rt === 'other') return TYPE_ICON_MAP.other
      return TYPE_ICON_MAP.default
    },
    folderCoverWatchKey() {
      const folder = this.folder || {}
      return [
        getFolderObjectId(folder),
        stringifyCoverPart(folder.id),
        stringifyCoverPart(folder.cachedCoverPath),
      ].join('\u001f')
    },
  },
  watch: {
    // 旧消费者继续沿用原来的 folder 对象 watch：只在对象初次挂载/替换时读取封面，
    // 不把 D 表现分支的细粒度来源 watch 泄漏到旧生命周期。
    folder: {
      immediate: true,
      handler() {
        if (!this.resourceLibraryPresentation) this.loadCover()
      },
    },
    folderCoverWatchKey: {
      immediate: true,
      handler() {
        if (this.resourceLibraryPresentation) this.loadCover()
      },
    },
    resourceLibraryPresentation(enabled) {
      if (enabled) {
        this.loadCover()
        return
      }
      this.coverRequestId += 1
      // 关闭 D 表现时保留旧消费者已经显示的封面；若 D 请求尚未产出，
      // 用旧分支生命周期补一次读取，但不能先清空当前 DOM。
      if (!this.coverUrl) this.loadCover({ preserveCurrent: true })
    },
  },
  beforeUnmount() {
    this.isDisposed = true
    this.coverRequestId += 1
  },
  methods: {
    handlePrimaryClick() {
      this.$emit('click', this.folder)
    },
    handleKeyboardActivation(event) {
      if (!this.resourceLibraryPresentation) return
      event.preventDefault()
      this.handlePrimaryClick()
    },
    async loadCover(options = {}) {
      const requestId = ++this.coverRequestId
      const capturedFolder = this.folder
      const capturedKey = this.folderCoverWatchKey
      if (!options.preserveCurrent) this.coverUrl = null
      if (!capturedFolder) return
      try {
        const url = await getFolderCoverUrl(capturedFolder)
        if (this.isDisposed || requestId !== this.coverRequestId || capturedFolder !== this.folder || capturedKey !== this.folderCoverWatchKey) return
        this.coverUrl = url || null
      } catch {
        if (this.isDisposed || requestId !== this.coverRequestId || capturedFolder !== this.folder || capturedKey !== this.folderCoverWatchKey) return
        this.coverUrl = null
      }
    },
    handleCoverError(event) {
      const target = event && event.currentTarget
      const currentImage = this.$el && this.$el.querySelector('.folder-card-cover')
      if (!target || target !== currentImage) return
      if (target.getAttribute('data-cover-key') !== this.folderCoverWatchKey) return
      if (target.getAttribute('src') !== this.coverUrl) return
      this.coverRequestId += 1
      this.coverUrl = null
    },
    handleContextMenu(event) {
      this.$emit('contextmenu', {
        event,
        folder: this.folder,
        menuItems: [
          { key: 'openFolderInWindow', icon: 'window', label: this.$t('common.folders.tree.openInNewWindow') },
          { key: 'expandFolderInline', icon: 'folder-open', label: this.$t('common.folders.tree.expandInline') },
          { key: 'createSubfolder', icon: 'folder', label: this.$t('common.folders.tree.createSubfolder') },
          { key: 'moveFolderAction', icon: 'folder-open', label: this.$t('common.folders.tree.moveTo') },
          { key: 'editFolderAction', icon: 'edit', label: this.$t('common.folders.tree.editFolder') },
          { key: 'edit-cover', icon: 'manga', label: this.$t('common.folders.tree.setCover') },
          { key: 'deleteFolderAction', icon: 'trash', label: this.$t('common.folders.tree.deleteFolder') },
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
  position: relative;
}
.folder-card:hover {
  border-color: var(--accent-color);
  box-shadow: 0 4px 12px var(--shadow-medium);
}
.folder-card--expanded {
  border-color: var(--accent-color);
  border-style: solid;
  background: var(--bg-primary);
  box-shadow: 0 2px 8px var(--shadow-medium);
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
.folder-card-expand-indicator,
.folder-card-collapse-indicator {
  position: absolute;
  top: 8px;
  right: 8px;
  width: 20px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
  opacity: 0.5;
}
.folder-card--expanded .folder-card-expand-indicator {
  opacity: 1;
  color: var(--accent-color);
}

/* Round 23D：文件夹只在资源库主集合显式开启 D 表现时使用这组局部样式。
 * 旧消费者继续保留上面的虚线卡片和资源类型图标。 */
.folder-card--resource-library {
  min-width: 0;
  min-height: 5.5rem;
  overflow: hidden;
  display: grid;
  grid-template-columns: 4rem minmax(0, 1fr);
  grid-template-rows: auto auto auto auto minmax(0, auto);
  align-items: center;
  gap: var(--spacing-xs) var(--spacing-md);
  padding: var(--spacing-sm) var(--spacing-md);
  border: 1px solid var(--resource-library-glass-border, var(--border-color));
  border-style: solid;
  border-radius: var(--radius-lg, 0.75rem);
  background: var(--bg-card, var(--bg-secondary));
  box-shadow: var(--shadow-xs);
  text-align: start;
  transition: transform var(--duration-fast, 120ms) var(--ease-out, ease-out), box-shadow var(--duration-fast, 120ms) var(--ease-out, ease-out), border-color var(--duration-fast, 120ms) var(--ease-out, ease-out);
}

.folder-card--resource-library:hover {
  border-color: var(--color-primary, var(--accent-color));
  box-shadow: var(--shadow-sm);
  transform: translateY(-2px);
}

.folder-card--resource-library:focus-visible {
  outline: 2px solid var(--color-primary, var(--accent-color));
  outline-offset: 3px;
}

.folder-card--resource-library.folder-card--expanded {
  border-color: var(--color-primary, var(--accent-color));
  background: color-mix(in srgb, var(--resource-library-glass-card, var(--bg-card)) 92%, var(--color-primary, var(--accent-color)));
  box-shadow: var(--shadow-sm);
}

.folder-card--resource-library .folder-card-icon {
  grid-column: 1;
  grid-row: 1 / -1;
  width: 4rem;
  height: 4rem;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--resource-library-glass-border, var(--border-color));
  border-radius: var(--radius-md, 0.5rem);
  background: color-mix(in srgb, var(--color-primary, var(--accent-color)) 10%, transparent);
}

.folder-card--resource-library .folder-card-cover {
  width: 100%;
  height: 4rem;
  object-fit: cover;
  border-radius: inherit;
}

.folder-card--resource-library .folder-card-default-icon {
  width: 100%;
  height: 100%;
  color: var(--color-primary, var(--accent-color));
  opacity: 0.9;
}

.folder-card--resource-library .folder-card-default-icon :deep(svg) {
  width: 3rem;
  height: 3rem;
}

.folder-card--resource-library .folder-card-name,
.folder-card--resource-library .folder-card-desc,
.folder-card--resource-library .folder-card-meta,
.folder-card--resource-library .folder-card-tags,
.folder-card--resource-library .folder-card-count {
  grid-column: 2;
  min-width: 0;
  max-width: 100%;
  text-align: start;
}

.folder-card--resource-library .folder-card-name {
  grid-row: 1;
  padding-inline-end: var(--spacing-lg);
  overflow: hidden;
  color: var(--text-primary);
  font-size: var(--font-size-md, 0.95rem);
  line-height: var(--line-height-tight, 1.25);
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
}

.folder-card--resource-library .folder-card-desc {
  grid-row: 2;
  line-height: var(--line-height-normal, 1.5);
}

.folder-card--resource-library .folder-card-meta,
.folder-card--resource-library .folder-card-tags {
  flex-wrap: nowrap;
  justify-content: flex-start;
  overflow: hidden;
  white-space: nowrap;
}

.folder-card--resource-library .folder-card-meta {
  grid-row: 3;
}

.folder-card--resource-library .folder-card-tags {
  grid-row: 4;
}

.folder-card--resource-library .folder-meta-tag,
.folder-card--resource-library .folder-tag {
  min-width: 0;
  max-width: 8rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.folder-card--resource-library .folder-tag {
  color: var(--text-on-accent, white);
  background: color-mix(in srgb, var(--color-primary, var(--accent-color)) 78%, transparent);
}

.folder-card--resource-library .folder-card-count {
  grid-row: 5;
  margin-top: 0;
  color: var(--color-primary, var(--accent-color));
  font-size: var(--font-size-sm, 0.75rem);
  font-weight: var(--font-weight-semibold, 600);
}

.folder-card--resource-library .folder-card-expand-indicator,
.folder-card--resource-library .folder-card-collapse-indicator {
  top: var(--spacing-sm);
  right: var(--spacing-sm);
  color: var(--color-primary, var(--accent-color));
  opacity: 0.9;
}

@media (max-width: 24rem) {
  .folder-card--resource-library {
    grid-template-columns: 3rem minmax(0, 1fr);
    padding: var(--spacing-sm);
  }

  .folder-card--resource-library .folder-card-icon,
  .folder-card--resource-library .folder-card-cover {
    width: 3rem;
    height: 3rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  .folder-card--resource-library {
    transition: none;
  }
}
</style>
