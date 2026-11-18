<template>
  <section class="grm-changelog-view" aria-live="polite">
    <div v-if="changelogEntries.length > 0" class="grm-changelog-view__list">
      <ChangelogEntryCard
        v-for="(entry, index) in changelogEntries"
        :key="entry.version || index"
        :entry="entry"
      />
    </div>
    <p v-else class="grm-changelog-view__empty">暂无已发布的更新记录</p>
  </section>
</template>

<script setup lang="ts">
import ChangelogEntryCard from '../components/ChangelogEntryCard.vue'
import { changelogEntries } from '../data/changelog'
</script>

<style scoped>
.grm-changelog-view {
  width: 100%;
  height: 100%;
  min-height: 0;
  box-sizing: border-box;
  overflow-y: auto;
  padding: var(--spacing-lg, 24px);
  background: var(--bg-primary, #f7f9fc);
}

.grm-changelog-view__list {
  display: flex;
  max-width: 720px;
  margin: 0 auto;
  flex-direction: column;
  gap: var(--spacing-lg, 24px);
}

.grm-changelog-view__list :deep(.changelog-entry) {
  margin-bottom: 0;
}

.grm-changelog-view__empty {
  max-width: 720px;
  margin: 0 auto;
  padding: clamp(48px, 10vw, 96px) 24px;
  color: var(--text-secondary, #667085);
  text-align: center;
}
</style>
