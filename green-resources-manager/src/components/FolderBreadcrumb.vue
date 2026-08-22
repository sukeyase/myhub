<template>
  <nav class="folder-breadcrumb" :aria-label="t('common.folders.tree.breadcrumbRoot')">
    <button class="breadcrumb-item breadcrumb-root"
      @click="$emit('navigate', null)"
      :disabled="loading">
      <AppIcon name="folder-open" decorative size="14" /> {{ pageLabel }}
    </button>
    <template v-for="(node, idx) in ancestors" :key="node.id">
      <span class="breadcrumb-sep">/</span>
      <button class="breadcrumb-item"
        :class="{ 'breadcrumb-item--recovered': node.recovered }"
        @click="$emit('navigate', node.id)"
        :disabled="loading">
        {{ node.name || t('common.folders.tree.unnamed') }}
      </button>
    </template>
    <span class="breadcrumb-sep">/</span>
    <span class="breadcrumb-current">{{ currentName }}</span>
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
.folder-breadcrumb {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 8px 16px;
  font-size: 13px;
  color: var(--color-text-secondary, #475569);
  overflow-x: auto;
  white-space: nowrap;
  -webkit-overflow-scrolling: touch;
}
.breadcrumb-item {
  background: none;
  border: none;
  color: var(--color-primary, #2563EB);
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 13px;
}
.breadcrumb-item:hover:not(:disabled) {
  background: var(--color-bg-hover, #F1F5F9);
  text-decoration: underline;
}
.breadcrumb-item:disabled { opacity: 0.5; cursor: default; }
.breadcrumb-item--recovered { color: var(--color-warning, #D97706); font-style: italic; }
.breadcrumb-sep { color: var(--color-text-hint, #94A3B8); user-select: none; }
.breadcrumb-current { font-weight: 600; color: var(--color-text, #0F172A); }
.breadcrumb-root { font-weight: 500; }
</style>
