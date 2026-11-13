<script setup lang="ts">
import { computed } from 'vue'
import type { ChangelogEntry } from '../data/changelog'

const props = defineProps<{ entry: ChangelogEntry; highlightAsLatest?: boolean }>()
const groups = [
  { key: 'refactor', title: '重构' },
  { key: 'features', title: '新功能' },
  { key: 'experience', title: '体验优化' },
  { key: 'bugfixes', title: '问题修复' },
] as const

const visibleGroups = computed(() => groups.flatMap(group => {
  const items = props.entry[group.key]
  return items?.length ? [{ ...group, items }] : []
}))
</script>

<template>
  <article class="changelog-entry" :class="{ 'changelog-entry--latest': highlightAsLatest }">
    <header class="changelog-entry-header">
      <strong class="changelog-version">{{ entry.version }}</strong>
      <time v-if="entry.date" class="changelog-date">{{ entry.date }}</time>
    </header>

    <section v-if="entry.notice" class="changelog-notice-block">
      <h4 class="changelog-block-title notice">注意事项</h4>
      <p class="changelog-notice-text">{{ entry.notice }}</p>
    </section>

    <section v-for="group in visibleGroups" :key="group.key" class="changelog-block">
      <h4 :class="['changelog-block-title', group.key]">{{ group.title }}</h4>
      <ul class="changelog-items">
        <li v-for="(item, index) in group.items" :key="index">{{ item }}</li>
      </ul>
    </section>
  </article>
</template>

<style scoped>
.changelog-entry {
  display: grid;
  gap: var(--spacing-md);
  padding: var(--spacing-md);
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-md);
  background: var(--surface-section-background, var(--bg-card));
  color: var(--text-primary);
}

.changelog-entry--latest {
  border-color: var(--color-primary);
}

.changelog-entry-header {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--spacing-sm);
  padding-block-end: var(--spacing-sm);
  border-block-end: 1px solid var(--border-color);
}

.changelog-version {
  font-size: var(--font-size-lg);
}

.changelog-date,
.changelog-block-title {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.changelog-block-title {
  margin: 0 0 var(--spacing-xs);
}

.changelog-items {
  display: grid;
  gap: var(--spacing-xs);
  margin: 0;
  padding-inline-start: 1.25rem;
  overflow-wrap: anywhere;
}

.changelog-notice-text {
  margin: 0;
  color: var(--text-primary);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
