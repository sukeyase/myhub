<script lang="ts">
import { defineComponent, nextTick, onBeforeUnmount, shallowRef, toRaw, type PropType } from 'vue'
import GameToolbar from './Toolbar.vue'
import AppIcon from './common/AppIcon.vue'
import type { ContextMenuItem } from './common/AppContextMenu.vue'
import { acquireThemeAssets, getThemePack } from '../composables/themeAssets/useThemeAssets'
import { resolveIconKey } from '../utils/iconRegistry'
import { resolveThemeEmptyState } from '../utils/themeRuntime'

interface EmptyStateConfig {
  emptyIcon?: string
  emptyTitle?: string
  emptyDescription?: string
  emptyButtonText?: string
  emptyButtonAction?: string | null
  noResultsIcon?: string
  noResultsTitle?: string
  noResultsDescription?: string
}

interface ToolbarConfig {
  items?: unknown[]
  addButtonText?: string
  addFolderButtonText?: string
  importBookmarkButtonText?: string
  searchPlaceholder?: string
  sortOptions?: unknown[]
  pageType?: string
}

interface PaginationConfig {
  currentPage: number
  totalPages: number
  pageSize: number
  totalItems: number
  itemType: string
}

type EmptyKind = 'library' | 'folder' | 'search' | 'filter'

function findMenuLeaf(items: ContextMenuItem[], candidate: ContextMenuItem): ContextMenuItem | undefined {
  for (const item of items) {
    if (item.children?.length) {
      const descendant = findMenuLeaf(item.children, candidate)
      if (descendant) return descendant
    } else if (toRaw(item) === candidate) {
      return item
    }
  }
}

export default defineComponent({
  name: 'BaseView',
  components: { GameToolbar, AppIcon },
  props: {
    items: { type: Array as PropType<unknown[]>, default: () => [] },
    filteredItems: { type: Array as PropType<unknown[]>, default: () => [] },
    folders: { type: Array as PropType<unknown[]>, default: () => [] },
    contextMenuItems: { type: Array as PropType<ContextMenuItem[]>, default: () => [] },
    emptyStateKind: { type: String, default: '' },
    emptyStateConfig: { type: Object as PropType<EmptyStateConfig>, default: () => ({}) },
    toolbarConfig: { type: Object as PropType<ToolbarConfig>, default: () => ({}) },
    paginationConfig: { type: Object as PropType<Partial<PaginationConfig>>, default: () => ({}) },
    searchQuery: { type: String, default: '' },
    sortBy: { type: String, default: 'name' },
    scale: { type: Number, default: 100 },
    hasVisibleContent: { type: Boolean, default: false },
    showLayoutControl: { type: Boolean, default: false },
    isMultiSelectMode: { type: Boolean, default: false },
  },
  emits: [
    'add-item',
    'add-folder',
    'import-bookmark',
    'button-click',
    'search',
    'sort-changed',
    'search-query-changed',
    'sort-by-changed',
    'update:scale',
    'toggle-multi-select',
    'empty-state-action',
    'page-change',
    'context-menu-click',
  ],
  setup() {
    const releaseTheme = acquireThemeAssets()
    onBeforeUnmount(releaseTheme)
  },
  data() {
    return {
      showContextMenu: false,
      menuAnchor: { x: 0, y: 0 },
      menuTrigger: null as HTMLButtonElement | null,
      // Actions edit the same reactive resource used by the cards and detail view.
      selectedItem: null as unknown,
      activeContextMenuItems: shallowRef<ContextMenuItem[]>([]),
    }
  },
  computed: {
    toolbar() {
      const config = this.toolbarConfig
      return {
        items: config.items ?? [],
        addButtonText: config.addButtonText ?? '添加',
        addFolderButtonText: config.addFolderButtonText ?? '',
        importBookmarkButtonText: config.importBookmarkButtonText ?? '',
        searchPlaceholder: config.searchPlaceholder ?? '搜索...',
        sortOptions: config.sortOptions ?? [],
        pageType: config.pageType ?? '',
      }
    },
    pagination(): PaginationConfig {
      return {
        currentPage: 1,
        totalPages: 0,
        pageSize: 20,
        totalItems: 0,
        itemType: '项目',
        ...this.paginationConfig,
      }
    },
    visibleEmptyKind(): EmptyKind | null {
      if (this.hasVisibleContent || this.folders.length > 0) return null
      const kind = this.emptyStateKind
      if (kind === 'library' || kind === 'folder' || kind === 'search' || kind === 'filter') {
        return kind
      }
      if (this.items.length === 0) return 'library'
      return this.filteredItems.length === 0 ? 'search' : null
    },
    emptyCopy() {
      const config = this.emptyStateConfig
      if (this.visibleEmptyKind === 'search' || this.visibleEmptyKind === 'filter') {
        return {
          icon: config.noResultsIcon ?? 'search',
          title: config.noResultsTitle ?? '没有找到匹配的内容',
          description: config.noResultsDescription ?? '尝试使用不同的搜索词',
          buttonText: '',
          action: null,
        }
      }
      return {
        icon: config.emptyIcon ?? 'file',
        title: config.emptyTitle ?? '暂无项目',
        description: config.emptyDescription ?? '',
        buttonText: config.emptyButtonText ?? '',
        action: config.emptyButtonAction ?? null,
      }
    },
    emptyStateIllustration(): string | null {
      const kind = this.visibleEmptyKind
      return kind ? resolveThemeEmptyState(getThemePack(), kind) : null
    },
  },
  mounted() {
    document.addEventListener('click', this.closeContextMenu)
  },
  beforeUnmount() {
    document.removeEventListener('click', this.closeContextMenu)
    this.closeContextMenu()
  },
  methods: {
    resolveIconKey,
    handleAddFolder() {
      this.$emit('add-folder')
    },
    async relaySearchQuery(query: string) {
      await nextTick()
      this.$emit('search-query-changed', query)
    },
    async relaySortBy(sort: string) {
      await nextTick()
      this.$emit('sort-by-changed', sort)
    },
    activateEmptyState() {
      if (this.emptyCopy.action) this.$emit('empty-state-action', this.emptyCopy.action)
    },
    showContextMenuHandler(event: MouseEvent, target: unknown, items = this.contextMenuItems) {
      if (items.length === 0) {
        this.closeContextMenu()
        return
      }
      event.preventDefault()
      // The resource card relays the original native click through its existing context-menu path.
      const source = event.currentTarget
      const trigger = event.type === 'click' && source instanceof HTMLButtonElement &&
        source.getAttribute('aria-haspopup') === 'menu' ? source : null
      if (trigger && this.menuTrigger === trigger) {
        this.dismissAnchoredContextMenu(true)
        return
      }
      this.menuTrigger?.setAttribute('aria-expanded', 'false')
      this.menuTrigger = trigger
      trigger?.setAttribute('aria-expanded', 'true')
      const bounds = trigger?.getBoundingClientRect()
      this.menuAnchor = bounds
        ? { x: bounds.left, y: bounds.bottom }
        : { x: event.clientX, y: event.clientY }
      this.selectedItem = target
      this.activeContextMenuItems = items.slice()
      this.showContextMenu = true
    },
    handleContextMenuClick(candidate: ContextMenuItem) {
      if (!this.showContextMenu) return
      const item = findMenuLeaf(this.activeContextMenuItems, toRaw(candidate))
      if (!item) return

      const selectedItem = this.selectedItem
      this.dismissAnchoredContextMenu(true)
      this.$emit('context-menu-click', { item, selectedItem })
    },
    dismissAnchoredContextMenu(restoreFocus: boolean) {
      const trigger = this.menuTrigger
      this.closeContextMenu()
      if (restoreFocus && trigger?.isConnected) trigger.focus({ preventScroll: true })
    },
    closeContextMenu() {
      if (!this.showContextMenu) return
      this.showContextMenu = false
      this.menuTrigger?.setAttribute('aria-expanded', 'false')
      this.menuTrigger = null
      this.selectedItem = null
      this.activeContextMenuItems = []
    },
  },
})
</script>

<template>
  <div class="base-view">
    <div class="base-view-content">
      <GameToolbar
        v-bind="toolbar"
        :search-query="searchQuery"
        :sort-by="sortBy"
        :scale="scale"
        :show-layout-control="showLayoutControl"
        :is-multi-select-mode="isMultiSelectMode"
        @add-item="$emit('add-item')"
        @add-folder="handleAddFolder"
        @import-bookmark="$emit('import-bookmark')"
        @button-click="$emit('button-click', $event)"
        @search="$emit('search', $event)"
        @sort-changed="$emit('sort-changed', $event)"
        @update:search-query="relaySearchQuery"
        @update:sort-by="relaySortBy"
        @update:scale="$emit('update:scale', $event)"
        @toggle-multi-select="$emit('toggle-multi-select')"
      >
        <template v-if="$slots['toolbar-secondary']" #secondary>
          <slot name="toolbar-secondary" />
        </template>
      </GameToolbar>

      <div class="content-wrapper">
        <slot />
        <fun-empty-state
          v-if="visibleEmptyKind"
          :icon="emptyCopy.icon"
          :title="emptyCopy.title"
          :description="emptyCopy.description"
          :show-button="Boolean(emptyCopy.buttonText)"
          :button-text="emptyCopy.buttonText"
          @action="activateEmptyState"
        >
          <template #icon>
            <img
              v-if="emptyStateIllustration"
              class="base-view-empty-state-illustration"
              :src="emptyStateIllustration"
              alt=""
              aria-hidden="true"
            />
            <AppIcon v-else :name="resolveIconKey(emptyCopy.icon)" decorative size="40" />
          </template>
        </fun-empty-state>
      </div>

      <fun-pagination
        v-if="pagination.totalPages > 0 && pagination.totalItems > 0"
        v-bind="pagination"
        @page-change="$emit('page-change', $event)"
      />
    </div>

    <fun-context-menu
      v-if="showContextMenu"
      :visible="showContextMenu"
      :position="menuAnchor"
      :menu-items="activeContextMenuItems"
      :focus-trigger="menuTrigger"
      @item-click="handleContextMenuClick"
      @dismiss="dismissAnchoredContextMenu"
    />
  </div>
</template>

<style scoped>
.base-view,
.base-view-content {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-inline-size: 0;
  min-block-size: 0;
}

.base-view-content > :first-child,
.base-view-content > .fun-pagination {
  flex: 0 0 auto;
}

.content-wrapper {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-inline-size: 0;
  min-block-size: 0;
  overflow: auto;
}

.content-wrapper > :slotted(:first-child) {
  flex: 1 1 auto;
  min-inline-size: 0;
  min-block-size: 0;
}

.content-wrapper > .fun-empty-state {
  position: absolute;
  inset: 0;
  padding-block: var(--spacing-md);
  pointer-events: none;
}

.content-wrapper > .fun-empty-state :deep(.fun-empty-state__button) {
  pointer-events: auto;
}

.base-view-empty-state-illustration {
  display: block;
  inline-size: clamp(4.5rem, 18vh, 9rem);
  max-inline-size: 100%;
  block-size: auto;
  margin-inline: auto;
}
</style>
