<template>
  <nav class="folder-breadcrumb grm-desktop-folder-breadcrumb" :aria-label="t('common.folders.tree.breadcrumbRoot')">
    <button class="breadcrumb-item breadcrumb-root grm-desktop-folder-breadcrumb__item"
      @click="$emit('navigate', null)"
      :disabled="loading">
      <AppIcon name="folder-open" decorative size="14" /> {{ pageLabel }}
    </button>
    <template v-for="(node, idx) in ancestors" :key="node.id">
      <span class="breadcrumb-sep">/</span>
      <button class="breadcrumb-item grm-desktop-folder-breadcrumb__item"
        :class="{ 'breadcrumb-item--recovered': node.recovered }"
        @click="$emit('navigate', node.id)"
        :disabled="loading">
        {{ node.name || t('common.folders.tree.unnamed') }}
      </button>
    </template>
    <span class="breadcrumb-sep">/</span>
    <span class="breadcrumb-current grm-desktop-folder-breadcrumb__current" aria-current="location">{{ currentName }}</span>
  </nav>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import AppIcon from './common/AppIcon.vue'

const { t } = useI18n()

defineProps<{
  ancestors: Array<{ id: string; name: string; pageId: string; parentFolderId: string | null; recovered?: boolean }>
  currentName: string
  pageLabel: string
  loading: boolean
}>()

defineEmits<{
  navigate: [folderId: string | null]
}>()
</script>

<style scoped>
.grm-desktop-folder-breadcrumb {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 0.25rem;
  min-height: 2.75rem;
  padding: var(--spacing-xs) var(--spacing-md);
  overflow-x: auto;
  scrollbar-width: thin;
  -webkit-overflow-scrolling: touch;
  color: var(--text-tertiary);
  font-size: var(--font-size-xs);
  white-space: nowrap;
}

.grm-desktop-folder-breadcrumb__item {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  min-height: 2rem;
  gap: 0.25rem;
  padding: 0 var(--spacing-xs);
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-primary);
  cursor: pointer;
  font: inherit;
}

.grm-desktop-folder-breadcrumb__item:hover:not(:disabled) {
  border-color: var(--border-color);
  background: var(--color-primary-soft);
  text-decoration: underline;
}

.grm-desktop-folder-breadcrumb__item:focus-visible {
  outline: 0.125rem solid var(--color-primary);
  outline-offset: 0.125rem;
}

.grm-desktop-folder-breadcrumb__item:disabled {
  cursor: default;
  opacity: 0.55;
}

.grm-desktop-folder-breadcrumb .breadcrumb-item--recovered {
  color: var(--color-warning, var(--warning-color));
  font-style: italic;
}

.grm-desktop-folder-breadcrumb .breadcrumb-sep {
  flex: 0 0 auto;
  color: var(--text-tertiary);
  user-select: none;
}

.grm-desktop-folder-breadcrumb__current {
  flex: 0 0 auto;
  max-width: 18rem;
  overflow: hidden;
  color: var(--text-primary);
  font-weight: var(--font-weight-semibold);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.grm-desktop-folder-breadcrumb .breadcrumb-root {
  font-weight: var(--font-weight-medium);
}

@media (max-width: 50rem) {
  .grm-desktop-folder-breadcrumb {
    min-height: 3rem;
    padding-inline: var(--spacing-sm);
  }

  .grm-desktop-folder-breadcrumb__item {
    min-height: 2.75rem;
  }
}
</style>
