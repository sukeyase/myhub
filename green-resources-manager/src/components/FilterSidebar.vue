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
            @click="clearFilter(tagFilter.key, $event)"
          >
            {{ translate('views.resourceLibraryAggregate.clearTags', '清除标签筛选') }}
          </button>
        </div>
        <div class="tag-scope-meta">
          <span>{{ scopeLabel }}</span>
          <span>{{ translate('search.facet.count', '{count} 个标签', { count: tagItems.length }) }}</span>
        </div>
        <AppSearchField
          v-model="tagQuery"
          class="tag-filter-search"
          type="search"
          autocomplete="off"
          :aria-label="translate('views.resourceLibraryAggregate.tagsTitle', '查找本类标签')"
          :placeholder="translate('search.conditionBar.tags', '查找标签') + '…'"
          :clear-label="translate('search.clearSearch', '清除标签查找')"
          clear-button-class="tag-filter-search__clear"
          @clear="tagQuery = ''"
        />

        <div class="filter-list tag-filter-list">
          <div
            v-for="(item, index) in visibleTagItems"
            :key="item.name"
            class="filter-item-row"
            :class="{ 'filter-item-row--active': isSelected(tagFilter, item.name), 'filter-item-row--excluded': isExcluded(tagFilter, item.name) }"
            :data-testid="'tag-filter-candidate-' + index"
            @contextmenu.prevent="excludeFilter(tagFilter?.key || 'tags', item.name)"
          >
            <div class="filter-item-info">
              <span class="filter-name">{{ getDisplayName(item.name) }}</span>
              <span class="filter-count">{{ item.count }}</span>
            </div>
            <div class="filter-item-actions">
              <button
                type="button"
                class="filter-item filter-item--include"
                :class="{ active: isSelected(tagFilter, item.name) }"
                :aria-pressed="isSelected(tagFilter, item.name)"
                :aria-label="itemActionLabel(tagFilter, item, 'include')"
                :title="itemActionLabel(tagFilter, item, 'include')"
                @click="selectFilter(tagFilter?.key || 'tags', item.name)"
              >
                <span class="include-indicator"><AppIcon :name="isSelected(tagFilter, item.name) ? 'check' : 'tag'" decorative :size="16" /></span>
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
                <AppIcon :name="isExcluded(tagFilter, item.name) ? 'check-circle' : 'x-circle'" decorative :size="16" />
                <span>{{ translate('search.facet.excludeLabel', '排除') }}</span>
              </button>
            </div>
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
              @click="clearFilter(filter.key, $event)"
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
              <div class="filter-item-info">
                <span class="filter-name">{{ getDisplayName(item.name) }}</span>
                <span class="filter-count">{{ item.count }}</span>
              </div>
              <div class="filter-item-actions">
                <button
                  type="button"
                  class="filter-item filter-item--include"
                  :class="{ active: isSelected(filter, item.name) }"
                  :aria-pressed="isSelected(filter, item.name)"
                  :aria-label="itemActionLabel(filter, item, 'include')"
                  :title="itemActionLabel(filter, item, 'include')"
                  @click="selectFilter(filter.key, item.name)"
                >
                  <span v-if="isSelected(filter, item.name)" class="include-indicator"><AppIcon name="check" decorative :size="14" /></span>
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
                  <AppIcon :name="isExcluded(filter, item.name) ? 'check-circle' : 'x-circle'" decorative :size="14" />
                  <span>{{ translate('search.facet.excludeLabel', '排除') }}</span>
                </button>
              </div>
            </div>
            <div v-if="filter.items.length === 0" class="no-filters">
              {{ translate('views.resourceLibraryAggregate.emptyFilterFacets', '暂无可用筛选项。') }}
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
import AppSearchField from './common/AppSearchField.vue'
import { onRendererEvent } from '../services/rendererEventBus'

export default {
  name: 'FilterSidebar',
  components: {
    FunLoading,
    AppIcon,
    AppSearchField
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
      _disguiseModeUnsubscribe: null,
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
    clearFilter(filterKey, event) {
      const trigger = event?.currentTarget
      const scopeKey = this.scopeKey
      const restoreFocus = trigger instanceof HTMLElement && document.activeElement === trigger
      const group = trigger?.closest('.filter-section')
      this.$emit('filter-clear', filterKey)
      if (!restoreFocus) return
      this.$nextTick(() => {
        if (!this.$el?.isConnected || this.scopeKey !== scopeKey || trigger.isConnected) return
        if (document.activeElement !== document.body && document.activeElement !== null) return
        const groupControl = group?.isConnected
          ? group.querySelector('.filter-item--include') || group.querySelector('.tag-filter-search input')
          : null
        const nextControl = groupControl || this.$el.querySelector('.more-filter-groups__summary, .tag-filter-search input')
        nextControl?.focus()
      })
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
    
    this._disguiseModeUnsubscribe = onRendererEvent('disguise-mode-changed', () => {
      this.updateDisguiseModeState()
    })
  },
  beforeUnmount() {
    // 清理事件监听器
    window.removeEventListener('storage', this.handleStorageChange)
    this._disguiseModeUnsubscribe?.()
    this._disguiseModeUnsubscribe = null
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
  scrollbar-color: color-mix(in srgb, var(--text-secondary) 45%, transparent) transparent;
  scrollbar-gutter: stable;
  overscroll-behavior: contain;
  background: transparent;
  border-block-start: 1px solid var(--border-color);
  color: var(--text-primary);
}

.grm-desktop-filter::-webkit-scrollbar {
  width: 0.5rem;
}

.grm-desktop-filter::-webkit-scrollbar-track {
  background: transparent;
}

.grm-desktop-filter::-webkit-scrollbar-thumb {
  border: 2px solid transparent;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--text-secondary) 45%, transparent);
  background-clip: padding-box;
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
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-start;
  min-width: 0;
  gap: var(--spacing-xs) var(--spacing-sm);
  padding: 0 var(--spacing-sm) var(--spacing-xs);
}

.grm-desktop-filter .filter-header h3 {
  flex: 1 1 6rem;
  min-width: min(100%, 6rem);
  margin: 0;
  color: var(--text-tertiary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-base);
  letter-spacing: 0.04em;
  overflow-wrap: anywhere;
  white-space: normal;
}

.grm-desktop-filter .btn-clear-filter {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  justify-content: center;
  max-width: 100%;
  box-sizing: border-box;
  min-height: 2rem;
  gap: 0.25rem;
  padding: 0 var(--spacing-xs);
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.grm-desktop-filter .btn-clear-filter > :first-child {
  flex: 0 0 auto;
}

.grm-desktop-filter .btn-clear-filter:hover {
  background: var(--color-primary-soft);
  border-color: var(--color-primary);
  color: var(--text-primary);
}

.grm-desktop-filter .btn-clear-filter:focus-visible,
.grm-desktop-filter .filter-item:focus-visible {
  outline: 0.125rem solid var(--color-primary);
  outline-offset: -0.125rem;
}

.grm-desktop-filter .filter-list {
  container-type: inline-size;
  container-name: filter-list;
  padding: 0 var(--spacing-sm) var(--spacing-xs);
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
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}

.grm-desktop-filter .tag-filter-search {
  width: auto;
  min-width: 0;
  margin: 0 var(--spacing-xs) var(--spacing-xs);
}

.grm-desktop-filter .filter-item-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: center;
  min-width: 0;
  gap: 0.375rem;
  padding-block: var(--spacing-xs);
}

.grm-desktop-filter .filter-item-info {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  min-width: 0;
  gap: var(--spacing-sm);
}

.grm-desktop-filter .filter-item-actions {
  display: flex;
  flex-wrap: wrap;
  min-width: 0;
  gap: var(--spacing-xs);
}

.grm-desktop-filter .filter-item.filter-item--include {
  flex: 1 1 6rem;
  width: auto;
  min-width: min(100%, max(4.5rem, 44px));
  max-width: 100%;
  justify-content: center;
  text-align: start;
  background: transparent;
  line-height: var(--line-height-base);
}

.grm-desktop-filter .filter-item {
  appearance: none;
  display: flex;
  align-items: center;
  min-width: 0;
  min-height: max(2.75rem, 44px);
  gap: var(--spacing-xs);
  margin: 0;
  padding: 0 var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-compact);
  line-height: var(--line-height-base);
  transition: background-color var(--duration-fast, 120ms) var(--ease-out, ease-out), border-color var(--duration-fast, 120ms) var(--ease-out, ease-out), color var(--duration-fast, 120ms) var(--ease-out, ease-out);
}

.grm-desktop-filter .filter-item-exclude {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 1 1 6rem;
  width: auto;
  min-width: min(100%, max(4.5rem, 44px));
  max-width: 100%;
  min-height: max(2.75rem, 44px);
  gap: var(--spacing-xs);
  padding: 0 var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-compact);
  line-height: var(--line-height-base);
  white-space: nowrap;
}

.grm-desktop-filter .filter-item-exclude:hover,
.grm-desktop-filter .filter-item-exclude--active {
  border-color: var(--danger-color);
  background: var(--status-error-soft, color-mix(in srgb, var(--danger-color) 10%, transparent));
}

.grm-desktop-filter .filter-item-exclude--active > :first-child {
  color: var(--danger-color);
}

.grm-desktop-filter .more-filter-groups {
  margin-block-start: 0;
  padding: var(--spacing-xs);
}

.grm-desktop-filter .more-filter-groups__summary {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  min-height: max(2.75rem, 44px);
  gap: var(--spacing-xs);
  padding: 0 var(--spacing-xs);
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  cursor: pointer;
  font-size: var(--font-size-compact);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-base);
  list-style: none;
}

.grm-desktop-filter .more-filter-groups__summary:hover {
  background: var(--color-primary-soft);
}

.grm-desktop-filter .more-filter-groups__summary::-webkit-details-marker {
  display: none;
}

.grm-desktop-filter .more-filter-groups__summary > span:first-child {
  min-width: 0;
  overflow-wrap: anywhere;
  white-space: normal;
}

.grm-desktop-filter .more-filter-groups__count {
  display: inline-grid;
  place-items: center;
  justify-self: end;
  min-width: 1.25rem;
  min-height: 1.25rem;
  padding-inline: 0.25rem;
  border-radius: var(--radius-pill);
  background: var(--color-primary-soft);
  color: var(--text-tertiary);
  font-size: var(--font-size-sm);
  font-variant-numeric: tabular-nums;
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
}

.grm-desktop-filter .more-filter-groups__summary > :last-child {
  justify-self: end;
  width: 1rem;
  height: 1rem;
}

.grm-desktop-filter .more-filter-groups:not([open]) > .more-filter-groups__summary > :last-child {
  rotate: -90deg;
}

.grm-desktop-filter .more-filter-groups__summary:focus-visible {
  outline: 0.125rem solid var(--color-primary);
  outline-offset: -0.125rem;
}

.grm-desktop-filter .filter-item:hover {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--text-primary);
}

.grm-desktop-filter .filter-item.active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--text-primary);
}

.grm-desktop-filter .filter-item.active .filter-action-text,
.grm-desktop-filter .filter-item-exclude--active {
  font-weight: var(--font-weight-semibold);
}

.grm-desktop-filter .include-indicator {
  display: inline-grid;
  place-items: center;
  flex: 0 0 1rem;
  width: 1rem;
  height: 1rem;
  margin: 0;
  color: var(--color-primary);
}

.grm-desktop-filter .filter-name {
  min-width: 0;
  font-size: var(--font-size-compact);
  font-weight: var(--font-weight-medium);
  overflow-wrap: anywhere;
  word-break: normal;
  white-space: normal;
}

.grm-desktop-filter .filter-action-text {
  flex: 0 0 auto;
  font-size: var(--font-size-compact);
  white-space: nowrap;
}

.grm-desktop-filter .filter-count {
  flex: 0 0 auto;
  color: var(--text-tertiary);
  font-size: var(--font-size-sm);
  font-variant-numeric: tabular-nums;
}

.grm-desktop-filter .filter-item-exclude:focus-visible {
  outline: 0.125rem solid var(--danger-color);
  outline-offset: -0.125rem;
}

.grm-desktop-filter .more-filter-groups > .filter-section {
  margin: 0;
  padding: var(--spacing-xs) 0;
  border: 0;
  border-block-start: 1px solid var(--border-color);
  border-radius: 0;
  background: transparent;
}

@container filter-list (min-width: 21rem) {
  .grm-desktop-filter .filter-item-row {
    grid-template-columns: minmax(0, 1fr) minmax(12.5rem, 1fr);
    column-gap: var(--spacing-sm);
  }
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
  .grm-desktop-filter .btn-clear-filter {
    min-width: max(2.75rem, 44px);
    min-height: max(2.75rem, 44px);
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
