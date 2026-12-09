<template>
  <div
    class="grm-desktop-toolbar"
    role="toolbar"
    :aria-label="pageType ? `${pageType} toolbar` : 'Resource toolbar'"
  >
    <div class="grm-desktop-toolbar__grid">
      <div class="grm-desktop-toolbar__group grm-desktop-toolbar__group--primary">
        <template v-for="item in leftItems" :key="getItemKey(item)">
          <fun-button
            v-if="item.type === 'button'"
            class="grm-desktop-toolbar__action"
            :class="`grm-desktop-toolbar__action--${item.buttonType || 'primary'}`"
            :type="item.buttonType || 'primary'"
            @click="handleButtonClick(item)"
          >
            <AppIcon v-if="item.icon" :name="resolveIconKey(item.icon)" decorative size="16" />
            {{ item.label }}
          </fun-button>
        </template>
      </div>

      <div class="grm-desktop-toolbar__group grm-desktop-toolbar__group--search">
        <template v-for="item in leftItems" :key="getItemKey(item)">
          <AppSearchField
            v-if="item.type === 'search'"
            class="grm-desktop-toolbar__search"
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
          <fun-button
            v-if="item.type === 'multi-select'"
            class="grm-desktop-toolbar__action grm-desktop-toolbar__action--multi-select"
            :class="{ 'grm-desktop-toolbar__action--active': isMultiSelectMode }"
            type="secondary"
            :aria-pressed="isMultiSelectMode ? 'true' : 'false'"
            @click="handleToggleMultiSelect"
          >
            {{ isMultiSelectMode ? '退出多选' : '多选模式' }}
          </fun-button>

          <LayoutControl
            v-else-if="item.type === 'layout'"
            class="grm-desktop-toolbar__layout"
            :scale="scale"
            @update:scale="handleScaleUpdate"
            @scale-changed="handleScaleChanged"
          />

          <select v-else-if="item.type === 'sort'" :value="sortBy" @change="handleSortChange" class="grm-desktop-toolbar__sort" aria-label="Sort resources">
            <option
              v-for="option in sortOptions"
              :key="option.id"
              :value="option.id"
            >
              {{ option.label }}
            </option>
          </select>
        </template>
        <slot name="secondary" />
      </div>
    </div>
  </div>
</template>

<script>
import LayoutControl from './LayoutControl.vue'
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

export default {
  name: 'Toolbar',
  components: {
    LayoutControl,
    AppIcon,
    AppSearchField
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
    clearSearchLabel() {
      return i18n.global.t('search.clearSearch')
    },
    toolbarProjection() {
      return projectToolbarItems(this)
    },
    leftItems() {
      return this.toolbarProjection.left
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
    handleSortChange(event) {
      const newSortBy = event.target.value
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
      this.isInitializing = false
      this.$emit('update:scale', normalizeLayoutScale(newScale))
    },
    handleScaleChanged(newScale) {
      const pageType = this.pageType
      const scale = normalizeLayoutScale(newScale)
      const ownerGeneration = this.layoutOwnerGeneration
      this.layoutReadGeneration += 1
      this.isInitializing = false
      if (!pageType) return

      let save
      try {
        save = saveManager.saveLayoutSetting(pageType, scale)
      } catch (error) {
        console.warn('保存布局缩放失败:', error)
        return
      }

      void Promise.resolve(save).then(saved => {
        if (saved !== true) {
          console.warn('保存布局缩放失败:', pageType)
          return
        }
        if (!this.isCurrentLayoutOwner(ownerGeneration, pageType)) return
        console.log(`已保存${pageType}页面布局缩放:`, scale)
        this.$emit('layout-changed', { pageType, scale })
      }).catch(error => {
        console.warn('保存布局缩放失败:', error)
      })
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
  padding: var(--spacing-xs) var(--workspace-gutter, 1.25rem) var(--spacing-sm);
  border-block-end: 0;
  background: transparent;
  color: var(--text-primary);
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-regular);
}

.grm-desktop-toolbar__grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(12rem, 22rem) minmax(0, 1fr);
  grid-template-areas: 'primary search secondary';
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
}

.grm-desktop-toolbar__group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  min-width: 0;
  gap: var(--spacing-xs);
}

.grm-desktop-toolbar__group--primary {
  grid-area: primary;
  justify-content: flex-start;
}

.grm-desktop-toolbar__group--search {
  grid-area: search;
  justify-content: center;
}

.grm-desktop-toolbar__group--secondary {
  grid-area: secondary;
  justify-content: flex-end;
}

.grm-desktop-toolbar__search {
  width: 100%;
  max-width: 22rem;
  min-width: 0;
}

.grm-desktop-toolbar__sort {
  min-width: 8rem;
  min-height: 2.25rem;
  padding: 0 var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  background: var(--bg-card);
  color: var(--text-primary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-compact);
}

.grm-desktop-toolbar__sort:hover {
  border-color: var(--border-color-strong, var(--color-primary));
  background: var(--bg-input-hover);
}

.grm-desktop-toolbar__sort:focus-visible,
.grm-desktop-toolbar :deep(button:where(:not(.app-search-field__clear))):focus-visible {
  outline: 0.125rem solid var(--color-primary);
  outline-offset: 0.125rem;
}

.grm-desktop-toolbar__action {
  min-width: 2.25rem;
  min-height: 2.25rem;
}

.grm-desktop-toolbar__action--secondary,
.grm-desktop-toolbar__action--multi-select {
  color: var(--text-secondary);
}

.grm-desktop-toolbar__action--active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.grm-desktop-toolbar__group--primary:empty,
.grm-desktop-toolbar__group--search:empty,
.grm-desktop-toolbar__group--secondary:empty {
  display: none;
}

.grm-desktop-toolbar__layout {
  display: inline-flex;
  align-items: center;
  min-height: 2.25rem;
}

.grm-desktop-toolbar :deep(button),
.grm-desktop-toolbar :deep(select) {
  font: inherit;
}

.grm-desktop-toolbar :deep(button) {
  min-height: 2.25rem;
  padding-block: var(--spacing-xs);
  line-height: var(--control-line-height);
}

.grm-desktop-toolbar :deep(button.btn-sm) {
  min-width: 1.875rem;
  min-height: 1.875rem;
  font-size: var(--font-size-sm);
}

.grm-desktop-toolbar :deep(button),
.grm-desktop-toolbar :deep(select) {
  font-size: var(--font-size-base);
}

.grm-desktop-toolbar__group--secondary :deep(button),
.grm-desktop-toolbar__group--secondary :deep(select),
.grm-desktop-toolbar :deep(.grm-desktop-toolbar__action--secondary) {
  font-size: var(--font-size-compact);
}

@container (max-width: 50rem) {
  .grm-desktop-toolbar__grid {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas:
      'primary'
      'search'
      'secondary';
    align-items: stretch;
  }

  .grm-desktop-toolbar__group--primary,
  .grm-desktop-toolbar__group--secondary {
    justify-content: flex-start;
  }

  .grm-desktop-toolbar__group--search {
    justify-content: center;
  }

  .grm-desktop-toolbar__group--secondary :deep(button),
  .grm-desktop-toolbar__group--secondary :deep(select),
  .grm-desktop-toolbar__layout {
    min-height: 2.25rem;
  }
}

@media (max-width: 50rem) {
  .grm-desktop-toolbar {
    padding-inline: var(--spacing-sm);
  }
}

@media (pointer: coarse) {
  .grm-desktop-toolbar__sort,
  .grm-desktop-toolbar__action,
  .grm-desktop-toolbar__layout,
  .grm-desktop-toolbar :deep(button),
  .grm-desktop-toolbar :deep(select) {
    min-height: 2.75rem;
  }

  .grm-desktop-toolbar__action {
    min-width: 2.75rem;
  }

  .grm-desktop-toolbar :deep(button.btn-sm) {
    min-width: 2.75rem;
    min-height: 2.75rem;
  }
}

</style>
