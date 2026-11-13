<script setup lang="ts">
import { computed } from 'vue'
import AppGrid from '../../components/common/AppGrid.vue'
import AppPagination from '../../components/common/AppPagination.vue'

const props = defineProps<{
  pages: string[]
  currentPage: number
  pageSize: number
  totalPages: number
  resolveImage: (path: string) => string
  handleImageError: (event: Event) => void
}>()

const emit = defineEmits<{
  'page-click': [index: number]
  'page-change': [page: number]
}>()

const start = computed(() => (props.currentPage - 1) * props.pageSize)
const visiblePages = computed(() => props.pages.slice(start.value, start.value + props.pageSize))
</script>

<template>
  <section v-if="pages.length" class="pages-section" aria-label="页面缩略图">
    <AppPagination
      v-if="totalPages > 1"
      :current-page="currentPage"
      :total-pages="totalPages"
      :page-size="pageSize"
      :total-items="pages.length"
      item-type="张"
      @page-change="emit('page-change', $event)"
    />
    <AppGrid :min-width="150" padding="16px 0">
      <button
        v-for="(page, index) in visiblePages"
        :key="start + index"
        type="button"
        class="page-item"
        :aria-label="'打开第 ' + (start + index + 1) + ' 页'"
        @click="emit('page-click', index)"
      >
        <img
          :src="resolveImage(page)"
          alt=""
          loading="lazy"
          class="preview-thumbnail"
          @error="handleImageError"
        />
        <span class="page-index" aria-hidden="true">{{ start + index + 1 }}</span>
      </button>
    </AppGrid>
  </section>
</template>

<style scoped>
.pages-section {
  margin-block-start: var(--spacing-lg);
}

.page-item {
  position: relative;
  box-sizing: border-box;
  display: block;
  min-width: 0;
  aspect-ratio: 2 / 3;
  overflow: hidden;
  padding: 0;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
  cursor: pointer;
}

.page-item:hover {
  border-color: var(--color-primary);
}

.page-item:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.preview-thumbnail {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.page-index {
  position: absolute;
  inset: auto var(--spacing-sm) var(--spacing-sm) auto;
  padding: var(--spacing-2xs, 2px) var(--spacing-sm);
  border-radius: var(--radius-pill);
  background: var(--bg-popover);
  color: var(--text-primary);
  font-size: var(--font-size-sm);
  font-variant-numeric: tabular-nums;
}
</style>
