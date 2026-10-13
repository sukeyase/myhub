<template>
  <div
    v-if="context"
    class="grm-sidebar-category-tags"
    :data-theme="themeId"
    role="group"
    aria-label="本类标签"
  >
    <p class="grm-sidebar-category-tags__heading">本类标签</p>

    <p v-if="hasError" class="grm-sidebar-category-tags__state" role="alert">
      标签加载失败
    </p>
    <p v-else-if="isLoading" class="grm-sidebar-category-tags__state" role="status">
      正在加载标签…
    </p>
    <ul v-else-if="visibleFacets.length" class="grm-sidebar-category-tags__list">
      <li v-for="facet in visibleFacets" :key="facet.tagCanonical">
        <button
          type="button"
          class="grm-sidebar-category-tags__tag"
          :aria-label="facet.tagDisplay + '，' + facet.count + ' 个资源'"
          :title="facet.tagDisplay"
          @click="navigate(facet)"
        >
          <span class="grm-sidebar-category-tags__label">{{ facet.tagDisplay }}</span>
          <span class="grm-sidebar-category-tags__count" aria-hidden="true">
            {{ facet.count }}
          </span>
        </button>
      </li>
    </ul>
    <p v-else class="grm-sidebar-category-tags__state" role="status">
      本分类暂无标签
    </p>

    <button
      v-if="hasError"
      type="button"
      class="grm-sidebar-category-tags__retry"
      aria-label="重试加载本类标签"
      title="重试"
      :disabled="isLoading"
      @click="retry"
    >
      重试
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { sanitizeTag } from '../../utils/searchQueryRoute'
import type {
  SidebarCategoryTagAction,
  SidebarCategoryTagContext,
} from './types'

interface VisibleCategoryTagFacet {
  tagCanonical: string
  tagDisplay: string
  count: number
}

const props = defineProps<{
  context: SidebarCategoryTagContext | null
  themeId: string
}>()

const emit = defineEmits<{
  'category-tag-navigate': [action: SidebarCategoryTagAction]
  'retry-category-tags': [categoryId: string]
}>()

const hasError = computed(() => Boolean(props.context?.error.trim()))
const isLoading = computed(() => props.context?.loading === true)
const visibleFacets = computed<VisibleCategoryTagFacet[]>(() => {
  const visible: VisibleCategoryTagFacet[] = []
  for (const facet of props.context?.facets ?? []) {
    if (
      typeof facet.tagCanonical !== 'string' ||
      facet.tagCanonical.trim().length === 0 ||
      !Number.isSafeInteger(facet.count) ||
      facet.count <= 0
    ) {
      continue
    }

    const tagDisplay = sanitizeTag(facet.tagDisplay)
    if (tagDisplay === null || tagDisplay.length === 0) continue

    visible.push({
      tagCanonical: facet.tagCanonical,
      tagDisplay,
      count: facet.count,
    })
  }
  return visible
})

function navigate(facet: VisibleCategoryTagFacet): void {
  const context = props.context
  if (!context || hasError.value || isLoading.value) return
  emit('category-tag-navigate', {
    categoryId: context.categoryId,
    tagCanonical: facet.tagCanonical,
  })
}

function retry(): void {
  const categoryId = props.context?.categoryId
  if (hasError.value && categoryId && !isLoading.value) {
    emit('retry-category-tags', categoryId)
  }
}
</script>

<style scoped>
.grm-sidebar-category-tags {
  position: relative;
  min-width: 0;
  margin: 4px 0;
  margin-inline-start: 32px;
  padding-inline-start: 12px;
  color: var(--text-secondary, #64748b);
}

.grm-sidebar-category-tags::before {
  position: absolute;
  inset-block: 7px 8px;
  inset-inline-start: 2px;
  border-inline-start: 1px solid color-mix(in srgb, var(--border-color, #d7dee8) 84%, transparent);
  content: '';
  pointer-events: none;
}

.grm-sidebar-category-tags__heading,
.grm-sidebar-category-tags__state {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
  min-height: 30px;
  margin: 0;
  padding-block: 2px;
  font-size: 0.75rem;
  line-height: 1.4;
}

.grm-sidebar-category-tags__heading::before,
.grm-sidebar-category-tags__tag::before {
  display: block;
  width: 5px;
  height: 5px;
  flex: 0 0 5px;
  border-radius: 50%;
  background: var(--color-primary, #0ea5e9);
  content: '';
}

.grm-sidebar-category-tags__heading::before {
  position: absolute;
  inset-inline-start: -12px;
  width: 6px;
  height: 6px;
  flex-basis: 6px;
}

.grm-sidebar-category-tags__state {
  gap: 8px;
  overflow-wrap: anywhere;
}

.grm-sidebar-category-tags__state::before {
  position: absolute;
  inset-inline-start: -12px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--text-secondary, #64748b);
  content: '';
}

.grm-sidebar-category-tags__list {
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}

.grm-sidebar-category-tags__list > li {
  min-width: 0;
  margin: 4px 0;
  padding: 0;
  list-style: none;
}

.grm-sidebar-category-tags__tag,
.grm-sidebar-category-tags__retry {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  width: 100%;
  min-width: 0;
  min-height: 30px;
  gap: 8px;
  padding: 4px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-primary, #1f2937);
  font: inherit;
  font-size: 0.8125rem;
  line-height: 1.4;
  text-align: start;
  cursor: pointer;
}

.grm-sidebar-category-tags__tag:hover,
.grm-sidebar-category-tags__retry:hover {
  border-color: var(--border-color, #d7dee8);
  background: color-mix(in srgb, var(--bg-card, #ffffff) 88%, var(--color-primary, #0ea5e9));
}

.grm-sidebar-category-tags__tag:focus-visible,
.grm-sidebar-category-tags__retry:focus-visible {
  outline: 2px solid var(--color-primary, #0ea5e9);
  outline-offset: 1px;
}

.grm-sidebar-category-tags__tag::before {
  background: color-mix(in srgb, var(--color-primary, #0ea5e9) 48%, var(--text-secondary, #64748b));
}

.grm-sidebar-category-tags__label {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.grm-sidebar-category-tags__count {
  flex: 0 0 auto;
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--bg-card, #ffffff) 90%, var(--color-primary, #0ea5e9));
  color: var(--text-secondary, #64748b);
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
}

.grm-sidebar-category-tags__retry {
  width: auto;
  margin-inline-start: 0;
  padding-inline: 8px;
  color: var(--color-primary, #0ea5e9);
}
</style>
