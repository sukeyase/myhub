<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { classifyImportCandidate, type ResourceClassDescriptor } from '../../services/BatchImportService'
import type { ImportCandidate } from '../../types/batch-import'

const props = defineProps<{ candidate: ImportCandidate; descriptor?: ResourceClassDescriptor }>()

const { t } = useI18n()

type ConflictStatus = 'importable' | 'unsupported' | 'warning'

const status = computed<ConflictStatus>(() => {
  if (props.candidate.warning) return 'warning'
  // The scanner cannot uniquely classify shared formats such as PDF; the selected page can.
  if (props.descriptor && classifyImportCandidate(props.candidate, props.descriptor).code === 'type_mismatch') return 'unsupported'
  return 'importable'
})

const statusLabel = computed<string>(() => {
  if (status.value === 'warning') {
    // 使用真实脱敏 warning message；空则回退到通用警告语义
    return props.candidate.warning?.message || t('common.warning')
  }
  if (status.value === 'unsupported') {
    // 仅目标页确实不接受该扩展名时提示不匹配
    return t('common.batchImport.typeMismatch')
  }
  return ''
})
</script>

<template>
  <span
    v-if="status !== 'importable'"
    class="batch-import__conflict-badge"
    :class="{
      'batch-import__conflict-badge--warning': status === 'warning',
      'batch-import__conflict-badge--unsupported': status === 'unsupported',
    }"
    role="status"
    :aria-label="statusLabel"
  >
    <span class="batch-import__conflict-badge-dot" aria-hidden="true"></span>
    <span class="batch-import__conflict-badge-text">{{ statusLabel }}</span>
  </span>
</template>

<style scoped lang="scss">
.batch-import__conflict-badge {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-xs, 4px);
  flex-shrink: 0;
  padding: 1px var(--spacing-sm, 8px);
  border-radius: var(--radius-sm, 4px);
  font-size: var(--font-size-xs, 12px);
  line-height: 1.4;
  border: 1px solid transparent;
  white-space: nowrap;
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;

  &--warning {
    color: var(--status-warning, #b45309);
    background: rgba(245, 158, 11, 0.12);
    border-color: rgba(245, 158, 11, 0.35);
  }

  &--unsupported {
    color: var(--status-danger, #b91c1c);
    background: rgba(239, 68, 68, 0.1);
    border-color: rgba(239, 68, 68, 0.3);
  }
}

.batch-import__conflict-badge-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  flex-shrink: 0;
}

.batch-import__conflict-badge-text {
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
