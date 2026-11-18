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
  background: var(--bg-secondary);
  border-radius: 12px;
  width: 300px;
  max-width: 90vw;
  max-height: 90vh;
  overflow-y: auto;
  box-shadow: 0 20px 40px var(--shadow-medium);
  transition: all 0.3s ease;
  flex-shrink: 0;
  animation: slideInRight 0.3s ease;
}

@keyframes slideInRight {
  from {
    opacity: 0;
    transform: translateX(20px);
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
}

.tag-panel-header {
  padding: 20px;
  border-bottom: 1px solid var(--border-color);
  position: sticky;
  top: 0;
  background: var(--bg-secondary);
  z-index: 1;
}

.tag-panel-header h4 {
  color: var(--text-primary);
  margin: 0;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-base);
  transition: color 0.3s ease;
}

.tag-panel-body {
  padding: 20px;
}

.tag-search {
  margin-bottom: 16px;
}

.tag-list-section {
  margin-bottom: 16px;
}

.tag-list-title {
  font-size: var(--font-size-base);
  color: var(--text-secondary);
  margin-bottom: 12px;
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-base);
}

.tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.tag-list-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

.tag-count-badge {
  background: var(--bg-tertiary);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  padding: 2px 8px;
  border-radius: 12px;
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
}

.tag-item-btn {
  min-height: 44px;
  max-width: 100%;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-tertiary);
  color: var(--text-primary);
  font-family: inherit;
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
  cursor: pointer;
  transition: all 0.2s ease;
}

.tag-name {
  flex: 1;
  min-width: 0;
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.tag-item-btn:hover {
  background: var(--bg-secondary);
  border-color: var(--color-primary);
}

.tag-item-selected {
  background: var(--color-primary-soft);
  color: var(--text-primary);
  border-color: var(--color-primary);
}

.tag-item-selected:hover {
  background: var(--color-primary-soft);
}

.tag-count {
  background: rgba(0, 0, 0, 0.1);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  padding: 2px 6px;
  border-radius: 10px;
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
}

.tag-item-selected .tag-count {
  background: var(--bg-card);
  color: var(--text-primary);
}

.tag-check {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
  margin-left: 4px;
}

.tag-empty-state {
  text-align: center;
  padding: 40px 20px;
  color: var(--text-secondary);
}

.tag-empty-state p {
  margin: 0;
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
}

.tag-empty-inline {
  padding: 12px 0;
}
.tag-empty-inline p {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
  color: var(--text-secondary);
}

/* 响应式设计 */
@media (max-width: 768px) {
  .tag-selection-panel {
    width: 100%;
    max-width: 100%;
    margin: 0;
  }
}
.tag-item-btn:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) {
  .tag-selection-panel, .tag-item-btn, .tag-panel-header h4 { animation: none; transition: none; }
}
</style>

