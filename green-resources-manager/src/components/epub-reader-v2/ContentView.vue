<script setup lang="ts">
interface Chapter {
  href: string
  label: string
}

defineProps<{
  ifShowContent?: boolean
  bookAvailable?: boolean
  navigation?: { toc?: Chapter[] } | null
}>()
const emit = defineEmits<{ jumpTo: [href: string] }>()
</script>

<template>
  <nav class="epub-chapters" aria-label="章节列表">
    <p v-if="!bookAvailable || !navigation?.toc" class="epub-chapters__status" role="status">加载中...</p>
    <p v-else-if="!navigation.toc.length" class="epub-chapters__status">没有可跳转的章节</p>
    <ul v-else class="epub-chapters__list">
      <li v-for="(chapter, index) in navigation.toc" :key="chapter.href + ':' + index">
        <button type="button" class="epub-chapters__entry" @click="emit('jumpTo', chapter.href)">
          {{ chapter.label }}
        </button>
      </li>
    </ul>
  </nav>
</template>

<style scoped>
.epub-chapters {
  min-width: 0;
  min-height: 0;
  flex: 1;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  color: var(--text-primary);
}

.epub-chapters__list {
  display: grid;
  gap: 4px;
  margin: 0;
  padding: 6px;
  list-style: none;
}

.epub-chapters__entry {
  display: block;
  width: 100%;
  min-height: var(--control-min-block-size);
  padding: var(--control-padding-block) var(--control-padding-inline);
  border: 1px solid var(--reader-line, var(--border-color));
  border-radius: var(--radius-sm);
  background: var(--reader-group, var(--bg-card));
  color: inherit;
  font: inherit;
  text-align: start;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.epub-chapters__entry:hover {
  border-color: var(--color-primary);
  background: var(--action-secondary-hover);
}

.epub-chapters__entry:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.epub-chapters__status {
  margin: 0;
  padding: var(--spacing-lg);
  color: var(--text-secondary);
  text-align: center;
}
</style>
