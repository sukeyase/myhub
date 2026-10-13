<!-- 页面左侧的筛选栏，支持任意数量的筛选器 -->
<template>
  <div class="filter-sidebar grm-desktop-filter">
    <!-- 加载状态 -->
    <FunLoading v-if="isLoading" text="正在加载筛选器..." />
    <template v-else>
      <section v-if="showTagFilter" class="filter-section tag-filter-section" aria-labelledby="filter-sidebar-tags-title">
        <div class="filter-header">
          <h3 id="filter-sidebar-tags-title">{{ translate('views.resourceLibraryAggregate.tagsTitle', '本类标签') }}</h3>
          <button
            v-if="tagFilter && hasActiveConditions(tagFilter)"
            type="button"
            class="btn-clear-filter"
            data-testid="filter-sidebar-clear-tags"
            @click="clearFilter(tagFilter.key)"
          >
            {{ translate('views.resourceLibraryAggregate.clearTags', '清除标签筛选') }}
          </button>
        </div>
        <div class="tag-scope-meta">
          <span>{{ scopeLabel }}</span>
          <span>{{ translate('search.facet.count', '{count} 个标签', { count: tagItems.length }) }}</span>
        </div>
        <label class="tag-filter-search">
          <AppIcon name="search" decorative :size="16" />
          <input
            v-model="tagQuery"
            type="search"
            autocomplete="off"
            :aria-label="translate('views.resourceLibraryAggregate.tagsTitle', '查找本类标签')"
            :placeholder="translate('search.conditionBar.tags', '查找标签') + '…'"
          />
          <button
            v-if="tagQuery"
            type="button"
            class="tag-filter-search__clear"
            :aria-label="translate('search.clearSearch', '清除标签查找')"
            :title="translate('search.clearSearch', '清除标签查找')"
            @click="tagQuery = ''"
          >
            <AppIcon name="close" decorative :size="14" />
          </button>
        </label>

        <div class="filter-list tag-filter-list">
          <div
            v-for="(item, index) in visibleTagItems"
            :key="item.name"
            class="filter-item-row"
            :class="{ 'filter-item-row--active': isSelected(tagFilter, item.name), 'filter-item-row--excluded': isExcluded(tagFilter, item.name) }"
            :data-testid="'tag-filter-candidate-' + index"
            @contextmenu.prevent="excludeFilter(tagFilter?.key || 'tags', item.name)"
          >
            <button
              type="button"
              class="filter-item filter-item--include"
              :class="{ active: isSelected(tagFilter, item.name), excluded: isExcluded(tagFilter, item.name) }"
              :aria-pressed="isSelected(tagFilter, item.name)"
              :aria-label="itemActionLabel(tagFilter, item, 'include')"
              :title="itemActionLabel(tagFilter, item, 'include')"
              @click="selectFilter(tagFilter?.key || 'tags', item.name)"
            >
              <span class="include-indicator"><AppIcon :name="isSelected(tagFilter, item.name) ? 'check' : 'tag'" decorative :size="16" /></span>
              <span class="filter-name">{{ getDisplayName(item.name) }}</span>
              <span class="filter-count">{{ item.count }}</span>
              <span class="filter-action-text">{{ translate('search.facet.includeLabel', '包含') }}</span>
            </button>
            <button
              type="button"
              class="filter-item-exclude"
              :class="{ 'filter-item-exclude--active': isExcluded(tagFilter, item.name) }"
              :aria-pressed="isExcluded(tagFilter, item.name)"
              :aria-label="itemActionLabel(tagFilter, item, 'exclude')"
              :title="itemActionLabel(tagFilter, item, 'exclude')"
              @click.stop="excludeFilter(tagFilter?.key || 'tags', item.name)"
            >
              <AppIcon name="x-circle" decorative :size="16" />
              <span>{{ translate('search.facet.excludeLabel', '排除') }}</span>
            </button>
          </div>
          <div v-if="tagItems.length === 0" class="no-filters" data-testid="tag-filter-empty">
            {{ translate('views.resourceLibraryAggregate.emptyTagFacets', '当前范围没有可筛选的标签') }}
          </div>
          <div v-else-if="visibleTagItems.length === 0" class="no-filters" data-testid="tag-filter-no-match">
            {{ translate('search.facet.noTags', '没有匹配的标签') }}
          </div>
        </div>
      </section>

      <details v-if="otherFilters.length > 0" class="more-filter-groups">
        <summary class="more-filter-groups__summary">
          <span>{{ translate('search.filters.more', '更多筛选') }}</span>
          <span v-if="activeMoreFilterCount > 0" class="more-filter-groups__count">{{ activeMoreFilterCount }}</span>
          <AppIcon name="chevron-down" decorative :size="16" />
        </summary>
        <section v-for="filter in otherFilters" :key="filter.key" class="filter-section">
          <div class="filter-header">
            <h3>{{ filter.title }}</h3>
            <button
              v-if="hasActiveConditions(filter)"
              type="button"
              class="btn-clear-filter"
              @click="clearFilter(filter.key)"
            >
              <AppIcon name="close" decorative :size="12" />
              {{ translate('views.resourceLibraryAggregate.clearFilters', '清除筛选') }}
            </button>
          </div>
          <div class="filter-list">
            <div
              v-for="item in filter.items"
              :key="item.name"
              class="filter-item-row"
              @contextmenu.prevent="excludeFilter(filter.key, item.name)"
            >
              <button
                type="button"
                class="filter-item filter-item--include"
                :class="{ active: isSelected(filter, item.name), excluded: isExcluded(filter, item.name) }"
                :aria-pressed="isSelected(filter, item.name)"
                :aria-label="itemActionLabel(filter, item, 'include')"
                :title="itemActionLabel(filter, item, 'include')"
                @click="selectFilter(filter.key, item.name)"
              >
                <span v-if="isSelected(filter, item.name)" class="include-indicator"><AppIcon name="check" decorative :size="14" /></span>
                <span v-else-if="isExcluded(filter, item.name)" class="exclude-indicator"><AppIcon name="x-circle" decorative :size="14" /></span>
                <span class="filter-name">{{ getDisplayName(item.name) }}</span>
                <span class="filter-count">{{ item.count }}</span>
                <span class="filter-action-text">{{ translate('search.facet.includeLabel', '包含') }}</span>
              </button>
              <button
                type="button"
                class="filter-item-exclude"
                :class="{ 'filter-item-exclude--active': isExcluded(filter, item.name) }"
                :aria-pressed="isExcluded(filter, item.name)"
                :aria-label="itemActionLabel(filter, item, 'exclude')"
                :title="itemActionLabel(filter, item, 'exclude')"
                @click.stop="excludeFilter(filter.key, item.name)"
              >
                <AppIcon name="x-circle" decorative :size="14" />
                <span>{{ translate('search.facet.excludeLabel', '排除') }}</span>
              </button>
            </div>
            <div v-if="filter.items.length === 0" class="no-filters">
              {{ translate('views.resourceLibraryAggregate.emptyTagFacets', '暂无筛选项') }}
            </div>
          </div>
        </section>
      </details>
    </template>
  </div>
</template>

<script>
import { isDisguiseModeEnabled } from '../utils/disguiseMode'
import i18n from '../locales'
import FunLoading from '../fun-ui/feedback/Loading/FunLoading.vue'
import AppIcon from './common/AppIcon.vue'

export default {
  name: 'FilterSidebar',
  components: {
    FunLoading,
    AppIcon
  },
  props: {
    filters: {
      type: Array,
      default: () => [],
      validator: (filters) => {
        // 验证筛选器数组的格式
        return filters.every(filter => 
          filter.key && 
          filter.title && 
          Array.isArray(filter.items) &&
          (Array.isArray(filter.selected) || filter.selected === null) &&
          (Array.isArray(filter.excluded) || filter.excluded === null)
        )
      }
    },
    isLoading: {
      type: Boolean,
      default: false
    },
    showTagFilter: {
      type: Boolean,
      default: true
    },
    scopeKey: {
      type: String,
      default: ''
    },
    scopeLabel: {
      type: String,
      default: ''
    },
    presentation: {
      type: Object,
      default: null
    }
  },
  emits: ['filter-select', 'filter-exclude', 'filter-clear'],
  data() {
    return {
      disguiseModeState: false, // 伪装模式状态
      tagQuery: ''
    }
  },
  computed: {
    tagFilter() {
      return this.filters.find(filter => filter.key === 'tags') || null
    },
    tagItems() {
      return Array.isArray(this.tagFilter?.items) ? this.tagFilter.items : []
    },
    visibleTagItems() {
      const query = this.tagQuery.trim().toLocaleLowerCase()
      if (!query) return this.tagItems
      return this.tagItems.filter(item => this.getDisplayName(item.name).toLocaleLowerCase().includes(query))
    },
    otherFilters() {
      return this.filters.filter(filter => filter.key !== 'tags')
    },
    activeMoreFilterCount() {
      return this.otherFilters.reduce((total, filter) => {
        const selectedCount = Array.isArray(filter.selected) ? filter.selected.length : 0
        const excludedCount = Array.isArray(filter.excluded) ? filter.excluded.length : 0
        return total + selectedCount + excludedCount
      }, 0)
    }
  },
  watch: {
    scopeKey() {
      this.tagQuery = ''
    }
  },
  methods: {
    selectFilter(filterKey, itemName) {
      this.$emit('filter-select', { filterKey, itemName })
    },
    excludeFilter(filterKey, itemName) {
      this.$emit('filter-exclude', { filterKey, itemName })
    },
    clearFilter(filterKey) {
      this.$emit('filter-clear', filterKey)
    },
    translate(key, fallback, values) {
      const translated = i18n.global.t(key, values || {})
      return translated === key ? fallback : String(translated)
    },
    hasActiveConditions(filter) {
      return (Array.isArray(filter.selected) && filter.selected.length > 0)
        || (Array.isArray(filter.excluded) && filter.excluded.length > 0)
    },
    isSelected(filter, itemName) {
      return Array.isArray(filter?.selected) && filter.selected.includes(itemName)
    },
    isExcluded(filter, itemName) {
      return Array.isArray(filter?.excluded) && filter.excluded.includes(itemName)
    },
    itemActionLabel(filter, item, action) {
      const name = this.getDisplayName(item.name)
      const actionText = action === 'include'
        ? this.translate('search.facet.includeLabel', '包含')
        : this.translate('search.facet.excludeLabel', '排除')
      return `${actionText} ${name}`
    },
    getDisplayName(originalName) {
      if (this.presentation && typeof this.presentation.displayName === 'function') {
        return this.presentation.displayName(originalName)
      }
      return this.disguiseModeState ? '•••' : String(originalName ?? '')
    },
    updateDisguiseModeState() {
      const newState = isDisguiseModeEnabled()
      if (this.disguiseModeState !== newState) {
        this.disguiseModeState = newState
        this.presentation?.setDisguiseMode?.(newState)
      }
    },
    handleStorageChange(event) {
      if (event.key === 'butter-manager-settings') {
        this.updateDisguiseModeState()
      }
    }
  },
  mounted() {
    this.disguiseModeState = isDisguiseModeEnabled()
    this.presentation?.setDisguiseMode?.(this.disguiseModeState)
    
    // 监听 storage 事件以响应设置变化
    window.addEventListener('storage', this.handleStorageChange)
    
    // 监听自定义事件
    window.addEventListener('disguise-mode-changed', this.updateDisguiseModeState)
  },
  beforeUnmount() {
    // 清理事件监听器
    window.removeEventListener('storage', this.handleStorageChange)
    window.removeEventListener('disguise-mode-changed', this.updateDisguiseModeState)
  }
}
</script>

<style scoped>
.grm-desktop-filter {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-width: thin;
  background: color-mix(in srgb, var(--bg-card) 88%, transparent);
  border-block-start: 1px solid var(--border-color);
  color: var(--text-primary);
}

.grm-desktop-filter .filter-section {
  margin: 0;
  padding: var(--spacing-md) 0 0;
  border-block-start: 1px solid var(--border-color);
}

.grm-desktop-filter .filter-section:first-child {
  padding-block-start: var(--spacing-sm);
  border-block-start: 0;
}

.grm-desktop-filter .filter-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-width: 0;
  gap: var(--spacing-sm);
  padding: 0 var(--spacing-sm) var(--spacing-xs);
}

.grm-desktop-filter .filter-header h3 {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.grm-desktop-filter .btn-clear-filter {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  min-height: 2rem;
  gap: 0.25rem;
  padding: 0 var(--spacing-xs);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-primary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-xs);
}

.grm-desktop-filter .btn-clear-filter:hover {
  background: var(--color-primary-soft);
  border-color: var(--color-primary);
}

.grm-desktop-filter .btn-clear-filter:focus-visible,
.grm-desktop-filter .filter-item:focus-visible {
  outline: 0.125rem solid var(--color-primary);
  outline-offset: -0.125rem;
}

.grm-desktop-filter .filter-list {
  padding: 0 var(--spacing-xs) var(--spacing-sm);
  overflow: visible;
}

.grm-desktop-filter .tag-filter-section {
  padding-block-start: var(--spacing-sm);
  border-block-start: 0;
}

.grm-desktop-filter .tag-scope-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--spacing-xs);
  padding: 0 var(--spacing-sm) var(--spacing-sm);
  color: var(--text-tertiary);
  font-size: var(--font-size-xs);
}

.grm-desktop-filter .tag-filter-search {
  display: flex;
  align-items: center;
  min-width: 0;
  min-height: 2.5rem;
  gap: var(--spacing-xs);
  margin: 0 var(--spacing-xs) var(--spacing-xs);
  padding-inline: var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--bg-card) 84%, transparent);
  color: var(--text-tertiary);
}

.grm-desktop-filter .tag-filter-search:focus-within {
  border-color: var(--color-primary);
  outline: 0.125rem solid var(--color-primary);
  outline-offset: 0.125rem;
}

.grm-desktop-filter .tag-filter-search input {
  flex: 1 1 auto;
  width: 0;
  min-width: 0;
  min-height: 2.25rem;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  font-size: var(--font-size-sm);
}

.grm-desktop-filter .tag-filter-search input::placeholder {
  color: var(--text-tertiary);
}

.grm-desktop-filter .tag-filter-search input:focus-visible {
  outline: 0;
}

.grm-desktop-filter .tag-filter-search__clear {
  display: inline-grid;
  place-items: center;
  flex: 0 0 2rem;
  width: 2rem;
  height: 2rem;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.grm-desktop-filter .tag-filter-search__clear:focus-visible {
  outline: 0.125rem solid var(--color-primary);
  outline-offset: 0.125rem;
}

.grm-desktop-filter .filter-item-row {
  display: flex;
  align-items: stretch;
  min-width: 0;
  gap: var(--spacing-xs);
  margin-block-end: 0.125rem;
  border-radius: var(--radius-sm);
}

.grm-desktop-filter .filter-item--include {
  flex: 1 1 auto;
  width: 100%;
  text-align: start;
  background: transparent;
  font: inherit;
  line-height: 1.35;
}

.grm-desktop-filter .filter-item {
  appearance: none;
  display: flex;
  align-items: center;
  min-width: 0;
  min-height: 2.25rem;
  gap: var(--spacing-xs);
  margin: 0;
  padding: 0 var(--spacing-sm);
  border-block: 0;
  border-inline-end: 0;
  border-inline-start: 0.1875rem solid transparent;
  border-radius: var(--radius-sm);
  color: var(--text-secondary);
  cursor: pointer;
  transition: background-color var(--duration-fast, 120ms) var(--ease-out, ease-out), border-color var(--duration-fast, 120ms) var(--ease-out, ease-out), color var(--duration-fast, 120ms) var(--ease-out, ease-out);
}

.grm-desktop-filter .filter-item-exclude {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  min-width: 4.25rem;
  min-height: 2.25rem;
  gap: 0.2rem;
  padding: 0 var(--spacing-xs);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-xs);
  white-space: nowrap;
}

.grm-desktop-filter .filter-item-exclude:hover,
.grm-desktop-filter .filter-item-exclude--active {
  border-color: var(--danger-color);
  background: var(--status-error-soft, color-mix(in srgb, var(--danger-color) 10%, transparent));
  color: var(--danger-color);
}

.grm-desktop-filter .more-filter-groups {
  border-block-start: 1px solid var(--border-color);
}

.grm-desktop-filter .more-filter-groups__summary {
  display: flex;
  align-items: center;
  min-height: 2.75rem;
  gap: var(--spacing-xs);
  padding: 0 var(--spacing-sm);
  color: var(--text-primary);
  cursor: pointer;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  list-style: none;
}

.grm-desktop-filter .more-filter-groups__summary::-webkit-details-marker {
  display: none;
}

.grm-desktop-filter .more-filter-groups__summary > span:first-child {
  flex: 1 1 auto;
}

.grm-desktop-filter .more-filter-groups__count {
  display: inline-grid;
  place-items: center;
  min-width: 1.25rem;
  min-height: 1.25rem;
  padding-inline: 0.25rem;
  border-radius: var(--radius-pill);
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-size: var(--font-size-xs);
}

.grm-desktop-filter .more-filter-groups__summary:focus-visible {
  outline: 0.125rem solid var(--color-primary);
  outline-offset: -0.125rem;
}

.grm-desktop-filter .filter-item:hover {
  background: var(--color-primary-soft);
  color: var(--text-primary);
}

.grm-desktop-filter .filter-item.active {
  border-inline-start-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--text-primary);
}

.grm-desktop-filter .filter-item.excluded {
  border-inline-start-color: var(--danger-color);
  background: var(--status-error-soft, color-mix(in srgb, var(--danger-color) 12%, transparent));
  color: var(--text-primary);
}

.grm-desktop-filter .include-indicator,
.grm-desktop-filter .exclude-indicator {
  display: inline-grid;
  place-items: center;
  flex: 0 0 1rem;
  width: 1rem;
  height: 1rem;
  margin: 0;
}

.grm-desktop-filter .include-indicator {
  color: var(--color-primary);
}

.grm-desktop-filter .exclude-indicator {
  color: var(--danger-color);
}

.grm-desktop-filter .filter-name {
  flex: 1 1 auto;
  min-width: 0;
  font-weight: var(--font-weight-medium);
  overflow-wrap: anywhere;
  white-space: normal;
}

.grm-desktop-filter .filter-action-text {
  flex: 0 0 auto;
  color: var(--text-tertiary);
  font-size: var(--font-size-xs);
}

.grm-desktop-filter .filter-count {
  flex: 0 0 auto;
  color: var(--text-tertiary);
  font-size: var(--font-size-xs);
}

.grm-desktop-filter .filter-item.active .filter-count,
.grm-desktop-filter .filter-item.excluded .filter-count {
  color: inherit;
}

.grm-desktop-filter .filter-item-exclude:focus-visible {
  outline: 0.125rem solid var(--danger-color);
  outline-offset: -0.125rem;
}

.grm-desktop-filter .no-filters,
.grm-desktop-filter .empty-state {
  padding: var(--spacing-lg) var(--spacing-md);
  color: var(--text-tertiary);
  text-align: center;
}

.grm-desktop-filter .no-filters {
  font-style: italic;
}

.grm-desktop-filter .empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

.grm-desktop-filter .empty-icon {
  display: inline-grid;
  place-items: center;
  margin-block-end: var(--spacing-sm);
  color: var(--text-tertiary);
}

.grm-desktop-filter .empty-text {
  margin: 0;
  color: var(--text-tertiary);
  font-size: var(--font-size-xs);
}

@media (max-width: 50rem) {
  .grm-desktop-filter .filter-item,
  .grm-desktop-filter .filter-item-exclude,
  .grm-desktop-filter .btn-clear-filter {
    min-height: 2.75rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  .grm-desktop-filter .filter-item,
  .grm-desktop-filter .filter-item-exclude,
  .grm-desktop-filter .btn-clear-filter {
    transition: none;
  }
}
</style>
