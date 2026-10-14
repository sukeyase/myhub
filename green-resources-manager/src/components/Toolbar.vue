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
          <div v-if="item.type === 'search'" class="grm-desktop-toolbar__search">
            <span class="grm-desktop-toolbar__search-icon"><AppIcon name="search" decorative size="16" /></span>
            <input
              type="text"
              :value="searchQuery"
              @input="handleSearchInput($event, item)"
              @keydown.esc="handleSearchEscape($event, item)"
              @keyup.esc="clearSearchEscapeInputs.delete($event.currentTarget)"
              @blur="clearSearchEscapeInputs.delete($event.currentTarget)"
              @compositionstart="handleSearchCompositionStart"
              @compositionend="handleSearchCompositionEnd"
              :placeholder="item.placeholder"
              :aria-label="item.placeholder || searchPlaceholder || 'Search'"
              class="grm-desktop-toolbar__search-input"
            >
            <button
              v-if="searchQuery"
              type="button"
              class="grm-desktop-toolbar__search-clear"
              :aria-label="clearSearchLabel"
              :title="clearSearchLabel"
              @click="handleClearSearch($event, item)"
            >
              <AppIcon name="close" decorative size="16" />
            </button>
          </div>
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
      </div>
    </div>
  </div>
</template>

<script>
import LayoutControl from './LayoutControl.vue'
import AppIcon from './common/AppIcon.vue'
import { resolveIconKey } from '../utils/iconRegistry'
import saveManager from '../utils/SaveManager.ts'
import i18n from '../locales'

export default {
  name: 'Toolbar',
  components: {
    LayoutControl,
    AppIcon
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
    leftItems() {
      if (this.items && this.items.length > 0) {
        return this.items.filter(item => {
          return item.type === 'button' || item.type === 'search'
        })
      }
      
      const result = []
      if (this.addButtonText) {
        result.push({
          type: 'button',
          label: this.addButtonText,
          action: 'add-item',
          icon: 'plus',
          buttonType: 'primary'
        })
      }
      if (this.addFolderButtonText) {
        result.push({
          type: 'button',
          label: this.addFolderButtonText,
          action: 'add-folder',
          icon: 'folder',
          buttonType: 'secondary'
        })
      }
      if (this.importBookmarkButtonText) {
        result.push({
          type: 'button',
          label: this.importBookmarkButtonText,
          action: 'import-bookmark',
          icon: 'bookmark',
          buttonType: 'secondary'
        })
      }
      if (this.searchPlaceholder) {
        result.push({
          type: 'search',
          placeholder: this.searchPlaceholder,
          action: 'search'
        })
      }
      return result
    },
    rightItems() {
      if (this.items && this.items.length > 0) {
        return this.items.filter(item => {
          return item.type === 'multi-select' || item.type === 'layout' || item.type === 'sort'
        })
      }
      
      const result = []
      result.push({ type: 'multi-select' })
      if (this.showLayoutControl) {
        result.push({ type: 'layout' })
      }
      if (this.sortOptions && this.sortOptions.length > 0) {
        result.push({ type: 'sort' })
      }
      return result
    }
  },
  data() {
    return {
      isInitializing: true,
      composingSearchInputs: new WeakSet(),
      clearSearchEscapeInputs: new WeakSet()
    }
  },
  watch: {
    sortBy(newValue, oldValue) {
      console.log('🔍 Toolbar sortBy 变化:', oldValue, '→', newValue)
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
      console.log(`🔘 Toolbar 按钮被点击: ${item.label}, action: ${item.action}`)
      this.$emit('button-click', item)
      
      if (item.action === 'add-item') {
        this.$emit('add-item')
      } else if (item.action === 'add-folder') {
        this.$emit('add-folder')
      } else if (item.action === 'import-bookmark') {
        this.$emit('import-bookmark')
      }
    },
    handleToggleMultiSelect() {
      this.$emit('toggle-multi-select')
    },
    handleSearchInput(event, item) {
      this.$emit('update:searchQuery', event.target.value)
      this.$emit('search', { value: event.target.value, item })
    },
    handleSearchCompositionStart(event) {
      this.composingSearchInputs.add(event.currentTarget)
    },
    handleSearchCompositionEnd(event) {
      this.composingSearchInputs.delete(event.currentTarget)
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
      console.log('🔍 Toolbar 用户选择排序:', newSortBy)
      this.$emit('update:sortBy', newSortBy)
      this.$emit('sort-changed', { pageType: this.pageType, sortBy: newSortBy })
    },
    handleScaleUpdate(newScale) {
      this.$emit('update:scale', newScale)
    },
    async handleScaleChanged(newScale) {
      if (!this.isInitializing && this.pageType) {
        try {
          const saved = await saveManager.saveLayoutSetting(this.pageType, newScale)
          if (!saved) {
            console.warn('保存布局缩放失败:', this.pageType)
            return
          }
          console.log(`✅ 已保存${this.pageType}页面布局缩放:`, newScale)
          this.$emit('layout-changed', { pageType: this.pageType, scale: newScale })
        } catch (error) {
          console.warn('保存布局缩放失败:', error)
        }
      }
    },
    async loadLayoutSetting() {
      if (!this.pageType) {
        this.isInitializing = false
        return
      }
      
      try {
        this.isInitializing = true
        const savedScale = await saveManager.getLayoutSetting(this.pageType)
        if (savedScale !== undefined && savedScale !== null && savedScale !== this.scale) {
          console.log(`✅ 已加载${this.pageType}页面布局缩放:`, savedScale)
          this.$emit('update:scale', savedScale)
        }
      } catch (error) {
        console.warn('加载布局缩放失败:', error)
      } finally {
        await this.$nextTick()
        this.isInitializing = false
      }
    }
  },
  async mounted() {
    console.log('🔍 Toolbar mounted, 初始 sortBy:', this.sortBy)
    if (this.showLayoutControl && this.pageType) {
      await this.loadLayoutSetting()
    } else {
      this.isInitializing = false
    }
  }
}
</script>

<style scoped>
.grm-desktop-toolbar {
  min-width: 0;
  container-type: inline-size;
  margin-block-end: var(--spacing-sm);
  padding: var(--spacing-xs) var(--spacing-md);
  border-block-end: 1px solid var(--border-color);
  color: var(--text-primary);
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
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
  max-width: 22rem;
  min-width: 0;
  min-height: 2.75rem;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-input);
  transition: border-color var(--duration-fast, 120ms) var(--ease-out, ease-out), box-shadow var(--duration-fast, 120ms) var(--ease-out, ease-out);
}

.grm-desktop-toolbar__search:focus-within {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 0.1875rem var(--color-primary-soft);
}

.grm-desktop-toolbar__search-input {
  width: 100%;
  min-width: 0;
  height: 2.75rem;
  padding-inline: 2.5rem;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  text-align: center;
}

.grm-desktop-toolbar__search-input::placeholder {
  color: var(--text-tertiary);
}

.grm-desktop-toolbar__search-icon {
  position: absolute;
  left: var(--spacing-sm);
  display: inline-grid;
  place-items: center;
  color: var(--text-tertiary);
  pointer-events: none;
}

.grm-desktop-toolbar__search-clear {
  position: absolute;
  inset-inline-end: 0;
  display: inline-grid;
  place-items: center;
  width: 2.75rem;
  min-height: 2.75rem;
  padding: 0;
  border: 0;
  border-radius: var(--radius-md);
  color: var(--text-secondary);
  background: transparent;
  cursor: pointer;
}

.grm-desktop-toolbar__search-clear:hover {
  color: var(--text-primary);
  background: var(--bg-input-hover);
}

.grm-desktop-toolbar__sort {
  min-width: 8rem;
  min-height: 2.75rem;
  padding: 0 var(--spacing-md);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
  color: var(--text-primary);
  cursor: pointer;
  font: inherit;
}

.grm-desktop-toolbar__sort:hover {
  border-color: var(--border-color-strong, var(--color-primary));
  background: var(--bg-input-hover);
}

.grm-desktop-toolbar__sort:focus-visible,
.grm-desktop-toolbar :deep(button):focus-visible,
.grm-desktop-toolbar :deep(input):focus-visible {
  outline: 0.125rem solid var(--color-primary);
  outline-offset: 0.125rem;
}

.grm-desktop-toolbar__action {
  min-width: 2.75rem;
  min-height: 2.75rem;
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
  min-height: 2.75rem;
}

.grm-desktop-toolbar :deep(button),
.grm-desktop-toolbar :deep(select) {
  font: inherit;
}

.grm-desktop-toolbar :deep(button) {
  min-height: 2.75rem;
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

  .grm-desktop-toolbar__search {
    max-width: 22rem;
  }

  .grm-desktop-toolbar__group--secondary :deep(button),
  .grm-desktop-toolbar__group--secondary :deep(select),
  .grm-desktop-toolbar__layout {
    min-height: 2.75rem;
  }
}

@media (max-width: 50rem) {
  .grm-desktop-toolbar {
    padding-inline: var(--spacing-sm);
  }
}

@media (prefers-reduced-motion: reduce) {
  .grm-desktop-toolbar__search {
    transition: none;
  }
}
</style>
