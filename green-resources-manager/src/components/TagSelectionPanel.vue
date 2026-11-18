<template>
  <div v-if="visible" class="tag-selection-panel" @mousedown.stop>
    <div class="tag-panel-header">
      <h4>{{ panelTitle }}</h4>
    </div>
    <div class="tag-panel-body">
      <div v-if="showSearch" class="tag-search">
        <AppSearchField
          v-model="searchQuery"
          type="text"
          input-class="tag-search-input"
          :placeholder="searchPlaceholder || '搜索标签...'"
          :aria-label="searchPlaceholder || '搜索标签'"
          clear-label="清除搜索"
          :show-clear="false"
        />
      </div>

      <template v-for="section in sections" :key="section.fieldKey">
        <div v-if="section.fieldKey !== null || section.tags.length" class="tag-list-section">
          <div class="tag-list-title">
            <span>{{ section.label }}</span>
            <span class="tag-count-badge">{{ section.tags.length }}</span>
          </div>
          <div v-if="section.tags.length" class="tag-list">
            <button
              v-for="tag in section.tags"
              :key="tag.name"
              class="tag-item-btn"
              type="button"
              :class="{ 'tag-item-selected': tag.selected }"
              :aria-pressed="tag.selected"
              @click="selectTag(section.fieldKey, tag.name)"
            >
              <span class="tag-name">{{ tag.name }}</span>
              <span v-if="tag.count" class="tag-count">{{ tag.count }}</span>
              <span v-if="tag.selected" class="tag-check"><AppIcon name="check" decorative size="12" /></span>
            </button>
          </div>
          <div v-else class="tag-empty-state tag-empty-inline">
            <p>{{ emptyText }}</p>
          </div>
        </div>
        <div v-else class="tag-empty-state">
          <p>{{ emptyText }}</p>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import AppIcon from './common/AppIcon.vue'
import AppSearchField from './common/AppSearchField.vue'

defineOptions({ name: 'TagSelectionPanel' })

type AvailableTag = string | { name: string; count?: number }

interface TagField {
  key: string
  label: string
  currentTags: string[]
  availableTags?: AvailableTag[]
}

const props = withDefaults(defineProps<{
  visible?: boolean
  title?: string
  tagFields?: TagField[]
  currentTags?: string[]
  availableTags?: AvailableTag[]
  showSearch?: boolean
  searchPlaceholder?: string
  emptyMessage?: string
}>(), {
  visible: false,
  title: '标签选择',
  tagFields: () => [],
  currentTags: () => [],
  availableTags: () => [],
  showSearch: true,
  searchPlaceholder: '搜索标签...',
  emptyMessage: '暂无可用标签，可在表单中输入新标签',
})

const emit = defineEmits<{ 'select-tag': [selection: string | { fieldKey: string; tag: string }] }>()
const searchQuery = ref('')
const panelTitle = computed(() => props.title || '标签选择')
const query = computed(() => searchQuery.value.trim().toLowerCase())
const emptyText = computed(() => (
  query.value ? '没有匹配的标签' : props.emptyMessage || '暂无可用标签'
))

function readTags(values: AvailableTag[]) {
  return values.map(value => {
    const name = typeof value === 'string' ? value : value.name
    const count = typeof value === 'string' ? undefined : value.count
    return { name, count, searchName: name.toLowerCase() }
  })
}

const defaultTags = computed(() => readTags(props.availableTags))
const availableSections = computed(() => {
  if (!props.tagFields?.length) {
    return [{
      fieldKey: null,
      label: panelTitle.value,
      tags: defaultTags.value,
      currentTags: props.currentTags,
    }]
  }

  return props.tagFields.map(field => ({
    fieldKey: field.key,
    label: field.label,
    tags: Array.isArray(field.availableTags) ? readTags(field.availableTags) : defaultTags.value,
    currentTags: field.currentTags,
  }))
})

const sections = computed(() => {
  const text = query.value
  return availableSections.value.map(({ fieldKey, label, tags, currentTags }) => {
    const selected = new Set(currentTags)
    const visibleTags = []
    for (const tag of tags) {
      if (text && !tag.searchName.includes(text)) continue
      visibleTags.push({ name: tag.name, count: tag.count, selected: selected.has(tag.name) })
    }
    return { fieldKey, label, tags: visibleTags }
  })
})

function selectTag(fieldKey: string | null, tag: string) {
  emit('select-tag', fieldKey === null ? tag : { fieldKey, tag })
}
</script>

<style scoped>
.tag-selection-panel {
  flex: 0 1 20rem;
  box-sizing: border-box;
  inline-size: 20rem;
  min-inline-size: 0;
  max-inline-size: min(100%, calc(100vw - 2rem));
  max-block-size: min(38rem, calc(100dvh - 2rem));
  overflow: auto;
  overscroll-behavior: contain;
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-xl);
  background: var(--surface-popover-background, var(--bg-popover));
  color: var(--text-primary);
  box-shadow: var(--shadow-lg);
  font-family: var(--font-family-base);
}

.tag-panel-header {
  padding: var(--spacing-md) var(--spacing-lg);
  border-block-end: 1px solid var(--surface-border-color, var(--border-color));
}

.tag-panel-header h4 {
  margin: 0;
  color: inherit;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.tag-panel-body {
  display: grid;
  gap: var(--spacing-lg);
  min-inline-size: 0;
  padding: var(--spacing-lg);
}

.tag-list-section { display: grid; gap: var(--spacing-sm); min-inline-size: 0; }

.tag-list-title {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--spacing-sm);
  min-inline-size: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.tag-list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 7.5rem), 1fr));
  gap: var(--spacing-sm);
  min-inline-size: 0;
}

.tag-item-btn {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: var(--spacing-xs);
  box-sizing: border-box;
  min-inline-size: 0;
  min-block-size: var(--control-min-block-size);
  padding: var(--control-padding-block) var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--action-secondary-bg);
  color: var(--text-primary);
  font: inherit;
  font-family: inherit;
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
  text-align: start;
  cursor: pointer;
}

.tag-item-btn:hover { background: var(--action-secondary-hover); border-color: var(--color-primary); }
.tag-item-selected { border-color: var(--color-primary); background: var(--color-primary-soft); }
.tag-item-selected:hover { background: var(--action-secondary-hover); }
.tag-item-btn:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }

.tag-name {
  min-inline-size: 0;
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.tag-count-badge,
.tag-count {
  flex: none;
  padding: 0 var(--spacing-xs);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-regular);
  font-variant-numeric: tabular-nums;
  line-height: var(--line-height-base);
  white-space: nowrap;
}

.tag-check {
  display: inline-flex;
  color: var(--color-primary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
}
.tag-empty-state { padding-block: var(--spacing-xl); color: var(--text-secondary); text-align: center; }
.tag-empty-state p {
  margin: 0;
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}
.tag-empty-inline { padding-block: var(--spacing-sm); text-align: start; }
.tag-empty-inline p {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
}

@media (max-width: 48rem) {
  .tag-selection-panel { inline-size: 100%; max-inline-size: 100%; flex-basis: auto; }
}
</style>
