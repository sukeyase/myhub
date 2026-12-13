<template>
  <div
    class="grm-desktop-toolbar"
    role="toolbar"
    :aria-label="pageType ? `${pageType} toolbar` : 'Resource toolbar'"
  >
    <div class="grm-desktop-toolbar__grid">
      <div class="grm-desktop-toolbar__group grm-desktop-toolbar__group--primary">
        <template v-for="item in leftItems" :key="getItemKey(item)">
          <AppButton
            v-if="item.type === 'button'"
            class="grm-desktop-toolbar__action"
            :class="[
              `grm-desktop-toolbar__action--${item.buttonType || 'primary'}`,
              { 'grm-desktop-toolbar__action--batch': item.action === 'showBatchImportDialog' },
            ]"
            :type="item.buttonType || 'primary'"
            size="sm"
            :variant="item === primaryAction ? 'solid' : 'soft'"
            :disabled="item.disabled"
            @click="handleButtonClick(item)"
          >
            <AppIcon v-if="item.icon" :name="resolveIconKey(item.icon)" decorative size="14" />
            {{ item.label }}
          </AppButton>
        </template>
      </div>

      <div class="grm-desktop-toolbar__group grm-desktop-toolbar__group--search">
        <template v-for="item in leftItems" :key="getItemKey(item)">
          <AppSearchField
            v-if="item.type === 'search'"
            class="grm-desktop-toolbar__search"
            size="sm"
            :model-value="searchQuery"
            type="text"
            :placeholder="item.placeholder"
            :aria-label="item.placeholder || searchPlaceholder || 'Search'"
            :clear-label="clearSearchLabel"
            input-class="grm-desktop-toolbar__search-input"
            clear-button-class="grm-desktop-toolbar__search-clear"
            leading-icon-class="grm-desktop-toolbar__search-icon"
            @input="handleSearchInput($event, item)"
            @keydown.esc="handleSearchEscape($event, item)"
            @keyup.esc="clearSearchEscapeInputs.delete($event.currentTarget)"
            @blur="clearSearchEscapeInputs.delete($event.currentTarget)"
            @compositionstart="handleSearchCompositionStart"
            @compositionend="handleSearchCompositionEnd"
            @clear="handleClearSearch($event, item)"
          />
        </template>
      </div>

      <div class="grm-desktop-toolbar__group grm-desktop-toolbar__group--secondary">
        <template v-for="item in rightItems" :key="getItemKey(item)">
          <AppButton
            v-if="item.type === 'multi-select'"
            class="grm-desktop-toolbar__action grm-desktop-toolbar__action--multi-select"
            :class="{ 'grm-desktop-toolbar__action--active': isMultiSelectMode }"
            type="secondary"
            size="sm"
            variant="soft"
            :aria-label="isMultiSelectMode ? '退出多选' : '多选模式'"
            :title="isMultiSelectMode ? '退出多选' : '多选模式'"
            :aria-pressed="isMultiSelectMode ? 'true' : 'false'"
            @click="handleToggleMultiSelect"
          >
            多选
          </AppButton>

          <LayoutControl
            v-else-if="item.type === 'layout'"
            :scale="scale"
            @update:scale="handleScaleUpdate"
            @scale-changed="handleScaleChanged"
          />

          <AppSelect
            v-else-if="item.type === 'sort'"
            class="grm-desktop-toolbar__sort"
            :model-value="sortBy"
            :options="sortChoices"
            size="sm"
            :aria-label="sortAccessibleLabel"
            :title="selectedSort?.label"
            @update:model-value="handleSortChange"
          />
        </template>
        <slot name="secondary" />
      </div>
    </div>
    <div v-if="hasLayoutControl()" class="grm-desktop-toolbar__scale-feedback">
      <span role="status">{{ layoutSavePending ? '正在保存缩放…' : layoutFailedScale !== null ? '缩放未保存' : '' }}</span>
      <template v-if="layoutFailedScale !== null">
        <button type="button" aria-label="重试保存缩放" @click="retryScaleSave">重试</button>
        <button v-if="layoutConfirmedScale !== null" type="button" @click="restoreConfirmedScale">恢复已保存值</button>
      </template>
    </div>
  </div>
</template>

<script>
import LayoutControl from './LayoutControl.vue'
import AppButton from './common/AppButton.vue'
import AppSelect from './common/AppSelect.vue'
import AppIcon from './common/AppIcon.vue'
import AppSearchField from './common/AppSearchField.vue'
import { resolveIconKey } from '../utils/iconRegistry'
import saveManager from '../utils/SaveManager.ts'
import i18n from '../locales'

function normalizeLayoutScale(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 100
  return Math.min(150, Math.max(15, value))
}

// The legacy text props are adapters into the same item stream as configured controls.
const defaultButtonDefinitions = [
  { textProp: 'addButtonText', action: 'add-item', icon: 'plus', buttonType: 'primary' },
  { textProp: 'addFolderButtonText', action: 'add-folder', icon: 'folder', buttonType: 'secondary' },
  { textProp: 'importBookmarkButtonText', action: 'import-bookmark', icon: 'bookmark', buttonType: 'secondary' }
]
const dedicatedButtonEvents = new Set(defaultButtonDefinitions.map(({ action }) => action))
const itemRegions = new Map([
  ['button', 'left'],
  ['search', 'left'],
  ['multi-select', 'right'],
  ['layout', 'right'],
  ['sort', 'right']
])

function* defaultToolbarItems(toolbar) {
  for (const { textProp, ...button } of defaultButtonDefinitions) {
    const label = toolbar[textProp]
    if (label) yield { type: 'button', label, ...button }
  }
  if (toolbar.searchPlaceholder) {
    yield { type: 'search', placeholder: toolbar.searchPlaceholder, action: 'search' }
  }
  yield { type: 'multi-select' }
  if (toolbar.showLayoutControl) yield { type: 'layout' }
  if (toolbar.sortOptions?.length) yield { type: 'sort' }
}

function projectToolbarItems(toolbar) {
  const regions = { left: [], right: [] }
  const source = toolbar.items?.length ? toolbar.items : defaultToolbarItems(toolbar)
  for (const item of source) {
    const region = itemRegions.get(item.type)
    if (region) regions[region].push(item)
  }
  return regions
}

function compactSortLabel(id, label) {
  const field = /^按(.+?)(?:排序)?(?:（(?:升序|降序)）)?$/.exec(label)?.[1]
  const direction = /-(asc|desc)$/.exec(id)?.[1]
  if (!field || !direction) return label
  return `${field}${direction === 'asc' ? '升' : '降'}`
}

export default {
  name: 'Toolbar',
  components: {
    LayoutControl,
    AppIcon,
    AppSearchField,
    AppButton,
    AppSelect
  },
  props: {
    searchQuery: {
      type: String,
      default: ''
    },
    sortBy: {
      type: String,
      default: 'name-asc'
    },
    items: {
      type: Array,
      default: () => []
    },
    sortOptions: {
      type: Array,
      default: () => [
        { id: 'name-asc', label: '按名称排序（升序）' },
        { id: 'name-desc', label: '按名称排序（降序）' },
        { id: 'lastPlayed-asc', label: '按最后游玩时间（升序）' },
        { id: 'lastPlayed-desc', label: '按最后游玩时间（降序）' },
        { id: 'playTime-asc', label: '按游戏时长（升序）' },
        { id: 'playTime-desc', label: '按游戏时长（降序）' },
        { id: 'added-asc', label: '按添加时间（升序）' },
        { id: 'added-desc', label: '按添加时间（降序）' }
      ]
    },
    scale: {
      type: Number,
      default: 100
    },
    showLayoutControl: {
      type: Boolean,
      default: false
    },
    pageType: {
      type: String,
      default: ''
    },
    addButtonText: {
      type: String,
      default: ''
    },
    addFolderButtonText: {
      type: String,
      default: ''
    },
    importBookmarkButtonText: {
      type: String,
      default: ''
    },
    searchPlaceholder: {
      type: String,
      default: ''
    },
    isMultiSelectMode: {
      type: Boolean,
      default: false
    }
  },
  emits: [
    'add-item',
    'add-folder',
    'import-bookmark',
    'update:searchQuery',
    'update:sortBy',
    'sort-changed',
    'update:scale',
    'layout-changed',
    'button-click',
    'search',
    'toggle-multi-select'
  ],
  computed: {
    sortChoices() {
      return (this.sortOptions ?? []).map(({ id, label, disabled }) => ({
        value: id, label, disabled, triggerLabel: compactSortLabel(id, label)
      }))
    },
    selectedSort() {
      return this.sortChoices.find(option => option.value === this.sortBy)
    },
    sortAccessibleLabel() {
      const sortLabel = i18n.global.t('common.sort')
      return [sortLabel, this.selectedSort?.label].filter(Boolean).join(' · ')
    },
    clearSearchLabel() {
      return i18n.global.t('search.clearSearch')
    },
    toolbarProjection() {
      return projectToolbarItems(this)
    },
    leftItems() {
      return this.toolbarProjection.left
    },
    primaryAction() {
      const firstAction = this.leftItems.find(item => item.type === 'button')
      return firstAction?.action !== 'showBatchImportDialog' && firstAction?.buttonType !== 'secondary'
        ? firstAction : undefined
    },
    rightItems() {
      return this.toolbarProjection.right
    }
  },
  data() {
    return {
      isInitializing: true,
      layoutOwnerAlive: false,
      layoutOwnerGeneration: 0,
      layoutReadGeneration: 0,
      layoutSaveGeneration: 0,
      layoutConfirmedGeneration: 0,
      layoutConfirmedScale: null,
      layoutFailedScale: null,
      layoutSavePending: false,
      composingSearchInputs: new WeakSet(),
      clearSearchEscapeInputs: new WeakSet(),
      compositionSearchValues: new WeakMap()
    }
  },
  watch: {
    sortBy(newValue, oldValue) {
      console.log('Toolbar sortBy 变化:', oldValue, '->', newValue)
    },
    pageType(newPageType, oldPageType) {
      if (newPageType === oldPageType) return
      this.layoutOwnerGeneration += 1
      this.layoutConfirmedScale = null
      this.layoutFailedScale = null
      this.layoutSavePending = false
      void this.loadLayoutSetting(newPageType)
    }
  },
  methods: {
    resolveIconKey,
    getItemKey(item) {
      if (item.type === 'button') {
        return `button-${item.action}`
      }
      if (item.type === 'search') {
        return `search-${item.action}`
      }
      return item.type
    },
    handleButtonClick(item) {
      this.$emit('button-click', item)
      // Generic handlers run first; only the three public shortcut actions get a second event.
      if (dedicatedButtonEvents.has(item.action)) this.$emit(item.action)
    },
    handleToggleMultiSelect() {
      this.$emit('toggle-multi-select')
    },
    handleSearchInput(event, item) {
      const input = event.currentTarget
      const value = event.target.value
      if (this.composingSearchInputs.has(input)) {
        // Vue's native v-model compositionend runs before the forwarded compositionend handler.
        // Its synthetic input arrives while Toolbar still tracks composition, with input.composing already false.
        if (input.composing) {
          this.compositionSearchValues.set(input, value)
        } else {
          const lastCompositionValue = this.compositionSearchValues.get(input)
          this.compositionSearchValues.delete(input)
          if (lastCompositionValue === value) return
        }
      }
      this.$emit('update:searchQuery', value)
      this.$emit('search', { value, item })
    },
    handleSearchCompositionStart(event) {
      const input = event.currentTarget
      this.composingSearchInputs.add(input)
      this.compositionSearchValues.set(input, input.value)
    },
    handleSearchCompositionEnd(event) {
      const input = event.currentTarget
      this.composingSearchInputs.delete(input)
      this.compositionSearchValues.delete(input)
    },
    clearSearchInput(input, item) {
      // The input may already be empty while BaseView waits for nextTick to relay the prop.
      // Read the live draft so repeated clear actions do not emit duplicate resets.
      if (!input || !input.value) return false
      input.value = ''
      this.$emit('update:searchQuery', '')
      this.$emit('search', { value: '', item })
      input.focus()
      return true
    },
    handleSearchEscape(event, item) {
      const input = event.currentTarget
      // IME Escape belongs to composition; an empty search leaves Escape to its parent.
      if (event.isComposing || event.keyCode === 229 || this.composingSearchInputs.has(input)) return
      if (event.repeat && this.clearSearchEscapeInputs.has(input)) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (!input?.value) return
      event.preventDefault()
      event.stopPropagation()
      this.clearSearchEscapeInputs.add(input)
      this.clearSearchInput(input, item)
    },
    handleClearSearch(event, item) {
      const input = event.currentTarget.closest('.grm-desktop-toolbar__search')?.querySelector('input')
      if (this.composingSearchInputs.has(input)) return
      this.clearSearchInput(input, item)
    },
    handleSortChange(newSortBy) {
      console.log('Toolbar 用户选择排序:', newSortBy)
      this.$emit('update:sortBy', newSortBy)
      this.$emit('sort-changed', { pageType: this.pageType, sortBy: newSortBy })
    },
    hasLayoutControl() {
      return this.rightItems.some(item => item.type === 'layout')
    },
    isCurrentLayoutOwner(generation, pageType) {
      return this.layoutOwnerAlive
        && this.layoutOwnerGeneration === generation
        && this.pageType === pageType
    },
    isCurrentLayoutRead(request, ownerGeneration, pageType) {
      return this.layoutReadGeneration === request
        && this.isCurrentLayoutOwner(ownerGeneration, pageType)
    },
    handleScaleUpdate(newScale) {
      this.layoutReadGeneration += 1
      this.layoutSaveGeneration += 1
      this.layoutFailedScale = null
      this.layoutSavePending = false
      this.isInitializing = false
      this.$emit('update:scale', normalizeLayoutScale(newScale))
    },
    retryScaleSave() {
      if (this.layoutFailedScale === null) return
      this.$el.querySelector('.scale-slider')?.focus()
      void this.handleScaleChanged(this.layoutFailedScale)
    },
    restoreConfirmedScale() {
      if (this.layoutConfirmedScale === null) return
      this.$el.querySelector('.scale-slider')?.focus()
      this.handleScaleUpdate(this.layoutConfirmedScale)
    },
    async handleScaleChanged(newScale) {
      const pageType = this.pageType
      const scale = normalizeLayoutScale(newScale)
      const ownerGeneration = this.layoutOwnerGeneration
      const request = ++this.layoutSaveGeneration
      this.layoutReadGeneration += 1
      this.isInitializing = false
      if (!pageType) return

      this.layoutFailedScale = null
      this.layoutSavePending = true
      const ownsFeedback = () => this.isCurrentLayoutOwner(ownerGeneration, pageType)
        && this.layoutSaveGeneration === request

      try {
        const saved = await saveManager.saveLayoutSetting(pageType, scale)
        if (saved !== true) {
          if (ownsFeedback()) this.layoutFailedScale = scale
          console.warn('保存布局缩放失败:', pageType)
          return
        }
        if (!this.isCurrentLayoutOwner(ownerGeneration, pageType)) return
        if (request > this.layoutConfirmedGeneration) {
          this.layoutConfirmedGeneration = request
          this.layoutConfirmedScale = scale
        }
        if (!ownsFeedback()) return
        console.log(`已保存${pageType}页面布局缩放:`, scale)
        this.$emit('layout-changed', { pageType, scale })
      } catch (error) {
        if (ownsFeedback()) this.layoutFailedScale = scale
        console.warn('保存布局缩放失败:', error)
      } finally {
        if (ownsFeedback()) this.layoutSavePending = false
      }
    },
    async loadLayoutSetting(pageType = this.pageType) {
      const ownerGeneration = this.layoutOwnerGeneration
      const request = ++this.layoutReadGeneration
      if (!pageType || !this.hasLayoutControl() || !this.layoutOwnerAlive) {
        this.isInitializing = false
        return
      }

      this.isInitializing = true
      try {
        const savedScale = await saveManager.getLayoutSetting(pageType)
        if (!this.isCurrentLayoutRead(request, ownerGeneration, pageType)) return
        const scale = normalizeLayoutScale(savedScale)
        this.layoutConfirmedScale = scale
        if (scale !== this.scale) {
          console.log(`已加载${pageType}页面布局缩放:`, scale)
          this.$emit('update:scale', scale)
        }
      } catch (error) {
        if (this.isCurrentLayoutRead(request, ownerGeneration, pageType)) {
          console.warn('加载布局缩放失败:', error)
        }
      } finally {
        if (this.isCurrentLayoutRead(request, ownerGeneration, pageType)) {
          await this.$nextTick()
          if (this.isCurrentLayoutRead(request, ownerGeneration, pageType)) this.isInitializing = false
        }
      }
    }
  },
  async mounted() {
    console.log('Toolbar mounted, 初始 sortBy:', this.sortBy)
    this.layoutOwnerAlive = true
    if (this.hasLayoutControl() && this.pageType) {
      void this.loadLayoutSetting(this.pageType)
    } else {
      this.isInitializing = false
    }
  },
  beforeUnmount() {
    this.layoutOwnerAlive = false
    this.layoutOwnerGeneration += 1
    this.layoutReadGeneration += 1
  }
}
</script>

<style scoped>
.grm-desktop-toolbar {
  min-width: 0;
  container-type: inline-size;
  margin: 0;
  padding: 0 var(--page-gutter-x, 20px) var(--page-toolbar-gap, 8px);
  color: var(--text-primary);
}

.grm-desktop-toolbar__scale-feedback {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--spacing-xs, 4px);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.grm-desktop-toolbar__scale-feedback button {
  min-block-size: var(--control-min-block-size, 2.75rem);
  padding-inline: var(--spacing-sm, 8px);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  color: var(--text-primary);
  font: inherit;
  cursor: pointer;
}

.grm-desktop-toolbar__scale-feedback button:focus-visible {
  outline: 2px solid var(--color-primary);
}

.grm-desktop-toolbar__grid {
  display: flex;
  align-items: center;
  gap: var(--page-toolbar-gap, 8px);
  flex-wrap: nowrap;
  min-width: 0;
}

.grm-desktop-toolbar__group {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: var(--page-toolbar-gap, 8px);
}

.grm-desktop-toolbar__group--primary {
  flex: 0 0 auto;
}

.grm-desktop-toolbar__group--search {
  flex: 1 1 180px;
  max-width: 320px;
  min-width: 140px;
}

.grm-desktop-toolbar__group--secondary {
  margin-inline-start: auto;
  flex: 0 1 auto;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.grm-desktop-toolbar__group--secondary > :deep(*) {
  flex: 0 0 auto;
}

.grm-desktop-toolbar__action {
  white-space: nowrap;
}

.grm-desktop-toolbar__search {
  width: 100%;
  min-width: 0;
}

.grm-desktop-toolbar__group--secondary :deep(button.grm-desktop-toolbar__sort) {
  inline-size: max-content;
  min-inline-size: 68px;
  max-inline-size: 10rem;
  padding-inline: 6px;
  gap: 4px;
}

.grm-desktop-toolbar__action.grm-desktop-toolbar__action--active[aria-pressed="true"] {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--text-primary);
}

.grm-desktop-toolbar__action--active[aria-pressed="true"]:hover:not(:disabled) {
  background: color-mix(in srgb, var(--color-primary-soft), var(--text-primary) 5%);
}

.grm-desktop-toolbar__group--primary:empty,
.grm-desktop-toolbar__group--search:empty,
.grm-desktop-toolbar__group--secondary:empty {
  display: none;
}

@container (width < 960px) {
  /* Start at the search minimum so controls claim their full width first. */
  .grm-desktop-toolbar__group--search {
    flex-basis: 140px;
  }

  .grm-desktop-toolbar__action--batch :deep(svg) {
    display: none;
  }

  .grm-desktop-toolbar__group--secondary > :deep(.layout-control) {
    inline-size: 48px;
  }

  .grm-desktop-toolbar__group--secondary :deep(.scale-label) {
    display: none;
  }

  .grm-desktop-toolbar__group--secondary :deep(.app-segmented__option) {
    padding-inline: 5px;
  }
}

@media (pointer: coarse) {
  @container (width < 960px) {
    .grm-desktop-toolbar__group--primary :deep(.fun-button--solid svg) {
      display: none;
    }

    .grm-desktop-toolbar__group--secondary > :deep(.layout-control) {
      inline-size: 44px;
    }

  }
}

.grm-desktop-toolbar__group--secondary :deep(button:focus-visible),
.grm-desktop-toolbar__group--secondary :deep(input[type="range"]:focus-visible) {
  outline-offset: -2px;
}

@media (width < 960px) {
  @container (width < 800px) {
    .grm-desktop-toolbar__grid {
      flex-wrap: wrap;
    }

    .grm-desktop-toolbar__group--secondary {
      flex-basis: 100%;
      margin-inline-start: 0;
      flex-wrap: wrap;
    }
  }
}

@container (width < 480px) {
  .grm-desktop-toolbar__group--primary {
    flex-shrink: 1;
    min-width: 0;
    max-width: 60%;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .grm-desktop-toolbar__group--search {
    flex-basis: 37%;
    min-width: min(140px, 37%);
  }
}
</style>
