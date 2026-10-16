<template>
  <section class="resource-library-folder-tree grm-desktop-resource-tree" :aria-label="ariaLabel">
    <!-- 树搜索 -->
    <div class="resource-library-folder-tree__search">
      <label class="resource-library-folder-tree__search-label" for="folder-tree-search-input" aria-hidden="true">
        <AppIcon name="search" decorative size="14" />
      </label>
      <input
        id="folder-tree-search-input"
        v-model="query"
        class="resource-library-folder-tree__search-input"
        type="search"
        :placeholder="t('common.search')"
        :aria-label="t('common.search')"
        @input="onSearchInput"
      />
      <button
        v-if="query.length > 0"
        class="resource-library-folder-tree__search-clear"
        type="button"
        :aria-label="t('common.clear')"
        @click="onClearSearch"
      >
        <AppIcon name="close" decorative size="12" />
      </button>
    </div>
    <p
      v-if="searchActive"
      class="resource-library-folder-tree__search-status"
      aria-live="polite"
    >{{ searchStatusText }}</p>

    <!-- 面包屑（根 -> 当前文件夹） -->
    <nav class="resource-library-folder-tree__breadcrumb" :aria-label="t('common.folders.tree.breadcrumbRoot')">
      <!-- 页面根为当前段时保持非交互（span + aria-current，非 button、不可 navigate）；
           页面根为祖先段时才作为可导航按钮（navigate(null)）。 -->
      <span
        v-if="breadcrumb.length === 0"
        class="resource-library-folder-tree__crumb resource-library-folder-tree__crumb--root resource-library-folder-tree__crumb--current"
        :aria-current="'true'"
      >
        <AppIcon name="folder-open" decorative size="13" /> {{ pageLabel }}
      </span>
      <button
        v-else
        class="resource-library-folder-tree__crumb resource-library-folder-tree__crumb--root"
        type="button"
        @click="$emit('navigate', null)"
      >
        <AppIcon name="folder-open" decorative size="13" /> {{ pageLabel }}
      </button>
      <template v-for="(seg, idx) in breadcrumb" :key="seg.id">
        <span class="resource-library-folder-tree__crumb-sep">/</span>
        <button
          v-if="idx < breadcrumb.length - 1"
          class="resource-library-folder-tree__crumb"
          type="button"
          @click="$emit('navigate', seg.id)"
        >{{ seg.name }}</button>
        <span
          v-else
          class="resource-library-folder-tree__crumb resource-library-folder-tree__crumb--current"
          :aria-current="'true'"
        >{{ seg.name }}</span>
      </template>
    </nav>

    <!-- 树 / 搜索结果 -->
    <div
      ref="treeRootRef"
      class="resource-library-folder-tree__body"
      role="tree"
      :aria-label="treeLabel"
      @keydown="onKeydown"
    >
      <!-- 搜索命中列表 -->
      <template v-if="searchActive">
        <div
          v-if="searchLoading"
          class="resource-library-folder-tree__state"
        >{{ t('common.folders.tree.loading') }}</div>
        <div
          v-else-if="searchRows.length === 0"
          class="resource-library-folder-tree__state"
        >{{ t('common.folders.tree.empty') }}</div>
        <div
          v-else
          v-for="(row, idx) in searchRows"
          :key="'hit-' + row.kind + '-' + row.id"
          class="resource-library-folder-tree__row resource-library-folder-tree__row--search"
          role="treeitem"
          :aria-level="1"
          :data-row-index="idx"
          :tabindex="idx === focusedIndex ? 0 : -1"
          :title="row.name"
          @click="onSearchHitClick(row)"
        >
          <span class="resource-library-folder-tree__row-icon" aria-hidden="true">
            <AppIcon :name="row.kind === 'folder' ? 'folder-open' : 'file'" decorative size="14" />
          </span>
          <span class="resource-library-folder-tree__row-text">
            <span class="resource-library-folder-tree__row-name">{{ row.name }}</span>
            <span v-if="row.path.length > 0" class="resource-library-folder-tree__row-path">{{ row.path.join(' / ') }}</span>
          </span>
        </div>
      </template>

      <!-- 文件夹树行 -->
      <template v-else>
        <div
          v-if="rows.length === 0"
          class="resource-library-folder-tree__state"
        >{{ t('common.folders.tree.noFolders') }}</div>
        <div
          v-for="(row, idx) in rows"
          :key="row.kind + '-' + row.id"
          class="resource-library-folder-tree__row"
          :class="{
            'resource-library-folder-tree__row--folder': row.kind === 'folder',
            'resource-library-folder-tree__row--resource': row.kind === 'resource',
            'resource-library-folder-tree__row--focused': idx === focusedIndex,
            'resource-library-folder-tree__row--current': row.kind === 'folder' && row.isCurrent,
            'resource-library-folder-tree__row--nested': row.depth > 0,
            'resource-library-folder-tree__row--loading': row.loading,
            'resource-library-folder-tree__row--error': Boolean(row.error),
          }"
          role="treeitem"
          :aria-level="row.depth + 1"
          :aria-expanded="row.kind === 'folder' ? (row.expanded ? 'true' : 'false') : undefined"
          :aria-current="row.kind === 'folder' && row.isCurrent ? 'true' : undefined"
          :data-row-index="idx"
          :tabindex="idx === focusedIndex ? 0 : -1"
          :style="{ '--tree-depth': row.depth, '--tree-visual-depth': Math.min(row.depth, 3) }"
          :title="row.name"
          @click="onRowActivate(row)"
          @contextmenu.prevent="onRowContextMenu($event, row)"
        >
          <button
            v-if="row.kind === 'folder'"
            class="resource-library-folder-tree__chevron"
            type="button"
            :aria-label="row.expanded ? t('common.folders.tree.expanded') : t('common.folders.tree.clickToExpand')"
            @click.stop="onToggle(row)"
          >
            <AppIcon name="chevron-right" decorative size="12" />
          </button>
          <span v-else class="resource-library-folder-tree__chevron resource-library-folder-tree__chevron--leaf" aria-hidden="true" />
          <span class="resource-library-folder-tree__row-icon" aria-hidden="true">
            <AppIcon :name="rowIcon(row)" decorative size="14" />
          </span>
          <span class="resource-library-folder-tree__row-text">
            <span class="resource-library-folder-tree__row-name">{{ row.name }}</span>
            <span v-if="row.loading" class="resource-library-folder-tree__row-meta">{{ t('common.folders.tree.loading') }}</span>
            <span v-else-if="row.error" class="resource-library-folder-tree__row-meta resource-library-folder-tree__row-meta--error">{{ row.error }}</span>
          </span>
          <button
            v-if="row.kind === 'folder'"
            class="resource-library-folder-tree__window-btn"
            type="button"
            :aria-label="t('common.folders.tree.openInNewWindow')"
            @click.stop="onOpenWindow(row)"
          >
            <AppIcon name="window" decorative size="12" />
          </button>
        </div>
      </template>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import i18n from '../../locales'
import AppIcon from '../common/AppIcon.vue'
import type { ResourceFolderData } from '../../types/ResourceFolder'
import type { FolderBreadcrumbSegment, FolderTreeSearchRow, ResourceFolderTreeRow } from '../../composables/useResourceLibraryFolderTree'

// 与 GenericResourceView 一致：使用全局 i18n 单例（不依赖调用方安装 i18n 插件），
// 保证既有未安装 i18n 插件的测试/宿主也能安全挂载本组件。
const t = (key: string): string => i18n.global.t(key) as string

interface FolderMenuItem {
  key: string
  icon: string
  label: string
}

interface FolderContextMenuPayload {
  event: MouseEvent
  folder: ResourceFolderData
  menuItems: FolderMenuItem[]
}

const props = defineProps<{
  rows: ResourceFolderTreeRow[]
  breadcrumb: FolderBreadcrumbSegment[]
  searchActive: boolean
  searchRows: FolderTreeSearchRow[]
  searchLoading: boolean
  searchTruncated: boolean
  searchSkippedInvalid: number
  pageLabel: string
  ariaLabel: string
  treeLabel: string
}>()

const emit = defineEmits<{
  toggle: [folderId: string]
  navigate: [folderId: string | null]
  search: [query: string]
  'open-window': [folderId: string]
  'open-tab': [folderId: string]
  contextmenu: [payload: FolderContextMenuPayload]
  'search-hit-click': [row: FolderTreeSearchRow]
}>()

// 局部搜索输入框（仅表现状态；权威搜索状态由所有者经 folderTree 持有）。
const query = ref('')
const focusedIndex = ref(0)

watch(
  () => props.searchActive,
  (active) => {
    if (!active) query.value = ''
    focusedIndex.value = 0
  },
  { immediate: true },
)

const searchStatusText = computed<string>(() => {
  if (props.searchLoading) return t('common.folders.tree.loading')
  const count = props.searchRows.length
  let text = String(count)
  if (props.searchTruncated) text += '+' + t('common.folders.tree.searchHitTruncated')
  return text
})

function rowIcon(row: ResourceFolderTreeRow): string {
  return row.kind === 'folder' ? 'folder-open' : 'file'
}

function onSearchInput(): void {
  emit('search', query.value)
}

function onClearSearch(): void {
  query.value = ''
  emit('search', '')
}

function onToggle(row: ResourceFolderTreeRow): void {
  if (row.kind !== 'folder') return
  emit('toggle', row.id)
}

function onRowActivate(row: ResourceFolderTreeRow): void {
  if (row.kind === 'folder') {
    emit('navigate', row.id)
  }
}

function onOpenWindow(row: ResourceFolderTreeRow): void {
  if (row.kind !== 'folder' || !row.folder) return
  emit('open-window', row.folder.id)
}

function onRowContextMenu(event: MouseEvent, row: ResourceFolderTreeRow): void {
  if (row.kind !== 'folder' || !row.folder) return
  emit('contextmenu', { event, folder: row.folder, menuItems: buildFolderMenuItems() })
}

function buildFolderMenuItems(): FolderMenuItem[] {
  return [
    { key: 'openFolderInTab', icon: 'folder-open', label: t('common.folders.tree.openInNewTab') },
    { key: 'openFolderInWindow', icon: 'window', label: t('common.folders.tree.openInNewWindow') },
    { key: 'expandFolderInline', icon: 'folder-open', label: t('common.folders.tree.expandInline') },
    { key: 'createSubfolder', icon: 'folder', label: t('common.folders.tree.createSubfolder') },
    { key: 'moveFolderAction', icon: 'folder-open', label: t('common.folders.tree.moveTo') },
    { key: 'editFolderAction', icon: 'edit', label: t('common.folders.tree.editFolder') },
    { key: 'edit-cover', icon: 'manga', label: t('common.folders.tree.setCover') },
    { key: 'deleteFolderAction', icon: 'trash', label: t('common.folders.tree.deleteFolder') },
  ]
}

function onSearchHitClick(row: FolderTreeSearchRow): void {
  emit('search-hit-click', row)
}

// ---------------------------------------------------------------------------
// 键盘导航（上下左右 / Enter / Space / Home / End）与局部焦点所有权
// ---------------------------------------------------------------------------
// 组件树根 template ref：requestFocus 只在本组件树内查询，禁止 document.querySelector，
// 保证多个 ResourceLibraryFolderTree 实例同时挂载时焦点完全隔离。
const treeRootRef = ref<HTMLElement | null>(null)
let focusedInstanceDisposed = false

onBeforeUnmount(() => {
  focusedInstanceDisposed = true
})

function rowCount(): number {
  return props.searchActive ? props.searchRows.length : props.rows.length
}

function moveFocus(next: number): void {
  const count = rowCount()
  if (count === 0) return
  focusedIndex.value = Math.max(0, Math.min(count - 1, next))
  requestFocus()
}

function requestFocus(): void {
  if (focusedInstanceDisposed) return
  const root = treeRootRef.value
  if (!root) return
  const el = root.querySelector<HTMLElement>(
    '[data-row-index="' + focusedIndex.value + '"]',
  )
  if (el) el.focus()
}

function rowForOpenTabShortcut(target: EventTarget | null): ResourceFolderTreeRow | undefined {
  const root = treeRootRef.value
  if (!root || !(target instanceof Element)) return

  const interactiveTarget = target.closest(
    'button, input, textarea, select, a[href], [role="button"], [role="link"], [contenteditable]:not([contenteditable="false"])',
  )
  if (interactiveTarget && root.contains(interactiveTarget)) return

  const renderedRow = target.closest<HTMLElement>('[role="treeitem"][data-row-index]')
  if (renderedRow && root.contains(renderedRow)) {
    const index = Number(renderedRow.dataset.rowIndex)
    if (!Number.isInteger(index) || index < 0 || index >= props.rows.length) return
    return props.rows[index]
  }

  if (target === root) return props.rows[focusedIndex.value]
  return
}

// 判断行 b 是否为行 a 的直接子节点（深度 +1 且 parentFolderId 指向 a.id）。
function isDirectChildOf(child: ResourceFolderTreeRow, parent: ResourceFolderTreeRow): boolean {
  return child.depth === parent.depth + 1 && child.parentFolderId === parent.id
}

// 查找当前行（index）的父行：向前找深度 = 当前深度 - 1 的最近行。
function findParentIndex(index: number): number {
  const row = props.rows[index]
  if (!row) return -1
  const targetDepth = row.depth - 1
  if (targetDepth < 0) return -1
  for (let i = index - 1; i >= 0; i--) {
    if (props.rows[i].depth === targetDepth) return i
  }
  return -1
}

function onKeydown(event: KeyboardEvent): void {
  const count = rowCount()
  if (count === 0) return
  const key = event.key
  if (key === 'ArrowDown') { event.preventDefault(); moveFocus(focusedIndex.value + 1); return }
  if (key === 'ArrowUp') { event.preventDefault(); moveFocus(focusedIndex.value - 1); return }
  if (key === 'Home') { event.preventDefault(); moveFocus(0); return }
  if (key === 'End') { event.preventDefault(); moveFocus(count - 1); return }
  if (key === 'ArrowRight') { handleArrowRight(event); return }
  if (key === 'ArrowLeft') { handleArrowLeft(event); return }
  if (key === 'Enter' && event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
    if (!props.searchActive) {
      const row = rowForOpenTabShortcut(event.target)
      if (!row || row.kind !== 'folder' || !row.folder) return
      const folderId = row.folder.id
      if (typeof folderId !== 'string' || folderId.length === 0 || folderId !== row.id) return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) emit('open-tab', folderId)
      return
    }
  }
  if (key === 'Enter' || key === ' ') {
    event.preventDefault()
    if (props.searchActive) {
      const row = props.searchRows[focusedIndex.value]
      if (row) onSearchHitClick(row)
    } else {
      const row = props.rows[focusedIndex.value]
      if (row) onRowActivate(row)
    }
    return
  }
}

// 右方向键（普通树模式）：折叠且可展开 → 展开；已展开且有可见直接子节点 → 移动到首个直接子节点；
// 已展开但无可见子节点 → 保持当前焦点；资源叶子不做任何动作。
function handleArrowRight(event: KeyboardEvent): void {
  if (props.searchActive) return
  const row = props.rows[focusedIndex.value]
  if (!row) return
  if (row.kind === 'resource') return // 资源叶子不触发 toggle / 移动
  if (!row.expanded) {
    event.preventDefault()
    onToggle(row) // 折叠且可展开：只 toggle 一次
    return
  }
  const next = props.rows[focusedIndex.value + 1]
  if (next && isDirectChildOf(next, row)) {
    event.preventDefault()
    moveFocus(focusedIndex.value + 1) // 展开且有直接子项：移动到首个直接子节点
  }
  // 已展开但无可视直接子节点：保持当前焦点，零错误
}

// 左方向键（普通树模式）：已展开 → 收起；已折叠或有父节点（含资源叶子）→ 移动到父节点；顶层 → 保持。
function handleArrowLeft(event: KeyboardEvent): void {
  if (props.searchActive) return
  const row = props.rows[focusedIndex.value]
  if (!row) return
  if (row.kind === 'folder' && row.expanded) {
    event.preventDefault()
    onToggle(row) // 已展开：收起
    return
  }
  const parentIndex = findParentIndex(focusedIndex.value)
  if (parentIndex >= 0) {
    event.preventDefault()
    moveFocus(parentIndex) // 折叠文件夹 / 资源叶子：移动到父节点
  }
  // 顶层节点：安全保持，零动作
}
</script>

<style scoped lang="scss">
.resource-library-folder-tree {
  container-type: inline-size;
  container-name: resource-folder-tree;
  --tree-row-height: 2.75rem;
  --tree-control-size: 2.75rem;
  --tree-indent: 1rem;
  --tree-name-min-width: 3.5rem;
  --tree-fixed-width: calc((var(--tree-control-size) * 2) + 1.25rem + (var(--spacing-xs) * 3) + var(--tree-name-min-width));
  --tree-rail: color-mix(in srgb, var(--color-primary) 38%, var(--border-color));

  display: flex;
  flex-direction: column;
  min-height: 0;
  width: 100%;
  overflow: hidden;
  padding: var(--spacing-sm);
  gap: var(--spacing-sm);
  scrollbar-gutter: stable;
  color: var(--text-primary);
}

.resource-library-folder-tree__search {
  display: flex;
  align-items: center;
  min-width: 0;
  min-height: var(--tree-row-height);
  gap: var(--spacing-xs);
  padding: 0 var(--spacing-xs);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--bg-input) 82%, var(--bg-card));
}

.resource-library-folder-tree__search-label {
  display: inline-grid;
  place-items: center;
  flex: 0 0 1.25rem;
  color: var(--text-tertiary);
}

.resource-library-folder-tree__search-input {
  flex: 1 1 auto;
  min-width: 0;
  height: calc(var(--tree-row-height) - 2px);
  padding: 0 var(--spacing-xs);
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  font-size: var(--font-size-sm);
}

.resource-library-folder-tree__search:focus-within {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 0.1875rem var(--color-primary-soft);
}

.resource-library-folder-tree__search-clear,
.resource-library-folder-tree__window-btn,
.resource-library-folder-tree__chevron {
  display: inline-grid;
  place-items: center;
  flex: 0 0 var(--tree-control-size);
  width: var(--tree-control-size);
  height: var(--tree-control-size);
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-tertiary);
}

.resource-library-folder-tree__search-clear,
.resource-library-folder-tree__window-btn,
.resource-library-folder-tree__chevron:not(.resource-library-folder-tree__chevron--leaf) {
  cursor: pointer;
}

.resource-library-folder-tree__search-clear:hover,
.resource-library-folder-tree__window-btn:hover,
.resource-library-folder-tree__chevron:not(.resource-library-folder-tree__chevron--leaf):hover {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.resource-library-folder-tree__search-clear:focus-visible,
.resource-library-folder-tree__window-btn:focus-visible,
.resource-library-folder-tree__chevron:focus-visible {
  outline: 0.125rem solid var(--color-primary);
  outline-offset: 0.125rem;
}

.resource-library-folder-tree__search-status {
  min-height: 1rem;
  margin: calc(var(--spacing-xs) * -1) var(--spacing-xs) 0;
  color: var(--text-tertiary);
  font-size: var(--font-size-xs);
  line-height: 1.3;
}

.resource-library-folder-tree__breadcrumb {
  display: flex;
  align-items: center;
  min-width: 0;
  min-height: var(--tree-control-size);
  gap: 0.125rem;
  padding: 0 var(--spacing-xs);
  overflow-x: auto;
  scrollbar-width: thin;
  white-space: nowrap;
  color: var(--text-tertiary);
  font-size: var(--font-size-xs);
}

.resource-library-folder-tree__crumb {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  max-width: 10rem;
  min-height: 1.75rem;
  gap: 0.25rem;
  padding: 0 var(--spacing-xs);
  overflow: hidden;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-primary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.resource-library-folder-tree__crumb:hover:not(.resource-library-folder-tree__crumb--current) {
  background: var(--color-primary-soft);
  text-decoration: underline;
}

.resource-library-folder-tree__crumb:focus-visible {
  outline: 0.125rem solid var(--color-primary);
  outline-offset: 0.125rem;
}

.resource-library-folder-tree__crumb--current {
  color: var(--text-primary);
  cursor: default;
  font-weight: var(--font-weight-semibold);
}

.resource-library-folder-tree__crumb--current:hover {
  background: transparent;
  text-decoration: none;
}

.resource-library-folder-tree__crumb--root {
  font-weight: var(--font-weight-medium);
}

.resource-library-folder-tree__crumb-sep {
  flex: 0 0 auto;
  color: var(--text-tertiary);
  user-select: none;
}

.resource-library-folder-tree__body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  overflow-x: hidden;
  overflow-y: auto;
  outline: none;
  scrollbar-width: thin;
}

.resource-library-folder-tree__row {
  position: relative;
  display: grid;
  align-items: center;
  grid-template-columns: var(--tree-control-size) 1.25rem minmax(0, 1fr) var(--tree-control-size);
  min-width: 0;
  min-height: var(--tree-row-height);
  gap: var(--spacing-xs);
  padding-block: 0;
  padding-inline-start: min(
    calc(var(--spacing-xs) + (var(--tree-visual-depth, 0) * var(--tree-indent))),
    max(var(--spacing-xs), calc(100% - var(--tree-fixed-width)))
  );
  padding-inline-end: var(--spacing-xs);
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  color: var(--text-primary);
  cursor: pointer;
  isolation: isolate;
  transition: background-color var(--duration-fast) var(--ease-out), box-shadow var(--duration-fast) var(--ease-out);
}

.resource-library-folder-tree__row--nested::before {
  position: absolute;
  z-index: -1;
  top: 0.125rem;
  bottom: 0.125rem;
  left: calc(var(--spacing-xs) + (var(--tree-visual-depth, 0) * var(--tree-indent)) + 0.9375rem);
  width: 1px;
  background: var(--tree-rail);
  content: '';
  pointer-events: none;
}

.resource-library-folder-tree__row--search {
  grid-template-columns: var(--tree-control-size) minmax(0, 1fr);
  padding-inline-start: var(--spacing-xs);
}

.resource-library-folder-tree__row:hover {
  background: color-mix(in srgb, var(--color-primary-soft) 78%, var(--bg-card));
}

.resource-library-folder-tree__row--focused,
.resource-library-folder-tree__row:focus-visible {
  outline: 0.125rem solid var(--color-primary);
  outline-offset: -0.1875rem;
  box-shadow: inset 0 0 0 0.125rem var(--color-primary);
}

.resource-library-folder-tree__row--current,
.resource-library-folder-tree__row[aria-current='true'] {
  border-inline-start: 0;
  background: color-mix(in srgb, var(--color-primary-soft) 88%, var(--bg-card));
  box-shadow: inset 0.1875rem 0 0 var(--color-primary);
  color: var(--text-primary);
}

.resource-library-folder-tree__row--current:hover,
.resource-library-folder-tree__row[aria-current='true']:hover {
  background: color-mix(in srgb, var(--color-primary-soft) 88%, var(--bg-card));
}

.resource-library-folder-tree__row--current.resource-library-folder-tree__row--focused,
.resource-library-folder-tree__row--current:focus-visible {
  box-shadow: inset 0.1875rem 0 0 var(--color-primary), inset 0 0 0 0.125rem var(--color-primary);
}

.resource-library-folder-tree__row--error {
  color: var(--text-primary);
}

.resource-library-folder-tree__row--error .resource-library-folder-tree__row-icon,
.resource-library-folder-tree__row-meta--error {
  color: var(--color-danger, var(--danger-color));
}

.resource-library-folder-tree__row--resource .resource-library-folder-tree__row-icon {
  color: var(--text-secondary);
}

.resource-library-folder-tree__chevron--leaf {
  cursor: default;
  visibility: hidden;
}

.resource-library-folder-tree__row[aria-expanded='true'] .resource-library-folder-tree__chevron :deep(svg) {
  transform: rotate(90deg);
}

.resource-library-folder-tree__chevron :deep(svg) {
  transition: transform var(--duration-fast, 120ms) var(--ease-out, ease-out);
}

.resource-library-folder-tree__row-icon {
  display: inline-grid;
  place-items: center;
  width: 1.25rem;
  height: 1.25rem;
  min-width: 0;
  color: var(--color-primary);
}

.resource-library-folder-tree__row-text {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  gap: 0.125rem;
}

.resource-library-folder-tree__row-name,
.resource-library-folder-tree__row-path,
.resource-library-folder-tree__row-meta {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.resource-library-folder-tree__row-name {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  line-height: 1.3;
}

.resource-library-folder-tree__row-path,
.resource-library-folder-tree__row-meta {
  color: var(--text-tertiary);
  font-size: var(--font-size-xs);
  line-height: 1.2;
}

.resource-library-folder-tree__window-btn {
  opacity: 0;
  transition: opacity var(--duration-fast, 120ms) var(--ease-out, ease-out), background-color var(--duration-fast, 120ms) var(--ease-out, ease-out);
}

.resource-library-folder-tree__row:hover .resource-library-folder-tree__window-btn,
.resource-library-folder-tree__row:focus-within .resource-library-folder-tree__window-btn,
.resource-library-folder-tree__window-btn:focus-visible {
  opacity: 1;
}

.resource-library-folder-tree__state {
  display: grid;
  min-height: 7rem;
  place-items: center;
  padding: var(--spacing-lg) var(--spacing-sm);
  overflow-wrap: anywhere;
  color: var(--text-tertiary);
  font-size: var(--font-size-sm);
  text-align: center;
}

/* In a narrow filter pane, side-by-side 44px controls otherwise consume
   the entire label width. Keep both targets in a vertical rail, not smaller. */
@container resource-folder-tree (max-width: 13rem) {
  .resource-library-folder-tree__row:not(.resource-library-folder-tree__row--search) {
    grid-template-columns: var(--tree-control-size) minmax(0, 1fr);
    grid-template-rows: auto auto;
    padding-inline-start: calc(var(--spacing-xs) + var(--tree-visual-depth, 0) * 0.25rem);
    column-gap: var(--spacing-xs);
    row-gap: 0;
  }

  .resource-library-folder-tree__row:not(.resource-library-folder-tree__row--search) > .resource-library-folder-tree__row-icon {
    display: none;
  }

  .resource-library-folder-tree__row:not(.resource-library-folder-tree__row--search) > .resource-library-folder-tree__chevron {
    grid-column: 1;
    grid-row: 1;
  }

  .resource-library-folder-tree__row:not(.resource-library-folder-tree__row--search) > .resource-library-folder-tree__window-btn {
    grid-column: 1;
    grid-row: 2;
    opacity: 1;
  }

  .resource-library-folder-tree__row:not(.resource-library-folder-tree__row--search) > .resource-library-folder-tree__row-text {
    grid-column: 2;
    grid-row: 1 / span 2;
  }

  .resource-library-folder-tree__row-name {
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .resource-library-folder-tree__row--nested::before {
    left: calc(var(--spacing-xs) + var(--tree-visual-depth, 0) * 0.25rem);
  }
}

@media (max-width: 50rem) {
  .resource-library-folder-tree {
    padding: var(--spacing-sm);
  }

  .resource-library-folder-tree__search-input {
    height: calc(var(--tree-row-height) - 2px);
  }

  .resource-library-folder-tree__window-btn {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .resource-library-folder-tree__window-btn,
  .resource-library-folder-tree__chevron :deep(svg) {
    transition: none;
  }
}
</style>
