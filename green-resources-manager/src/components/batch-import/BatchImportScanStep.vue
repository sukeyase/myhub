<template>
  <div class="batch-import-scan">
    <!-- 目标分类 + 扫描类型上下文 -->
    <div class="batch-import-scan__context">
      <span class="batch-import-scan__context-label">{{ targetName || scanFallback }}</span>
      <span v-if="rootPath" class="batch-import-scan__context-path" :title="rootPath">
        <span class="batch-import__path-icon" aria-hidden="true"></span>
        <span class="batch-import-scan__context-path-text">{{ rootPath }}</span>
      </span>
    </div>

    <!-- 扫描失败：可重试错误态 -->
    <div v-if="scanError" class="batch-import-scan__error" role="alert">
      <span class="batch-import-scan__error-icon" aria-hidden="true"></span>
      <p class="batch-import-scan__error-message">{{ scanError }}</p>
      <div class="batch-import-scan__error-actions">
        <AppButton class="batch-import-scan__retry-btn" variant="solid" type="primary" :disabled="retrying" @click="emit('retry')">
          {{ t('common.workspace.retry') }}
        </AppButton>
        <AppButton class="batch-import-scan__close-btn" variant="soft" :disabled="retrying" @click="emit('close')">
          {{ t('common.cancel') }}
        </AppButton>
      </div>
    </div>

    <!-- 扫描中：不确定进度，不伪造百分比 -->
    <div v-else class="batch-import-scan__progress" role="status" :aria-label="t('common.mediaGroups.scanning')">
      <div class="batch-import-scan__spinner" aria-hidden="true"></div>
      <p class="batch-import-scan__progress-text">{{ t('common.mediaGroups.scanning') }}</p>
      <p class="batch-import-scan__progress-count">
        {{ t('common.batchImport.foundCount', { count: foundCount }) }}
      </p>
      <ul v-if="countsByType && Object.keys(countsByType).length" class="batch-import-scan__type-counts">
        <li v-for="(count, type) in countsByType" :key="type">
          {{ batchImportResourceTypeLabel(type, t, t('common.batchImport.fileType')) }} {{ count }}
        </li>
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import AppButton from '../common/AppButton.vue'
import { batchImportResourceTypeLabel } from '../../utils/batchImportDisplay'

defineProps<{
  targetName: string
  rootPath: string
  foundCount: number
  scanError: string
  retrying: boolean
  countsByType?: Record<string, number>
}>()

const emit = defineEmits<{
  retry: []
  close: []
}>()

const { t } = useI18n()
const scanFallback = '' // 保留位：无目标名时由父级传入空串，不伪造名称
</script>

<style scoped lang="scss">
.batch-import-scan__type-counts {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--spacing-xs, 4px) var(--spacing-md, 12px);
  margin: 0;
  padding: 0;
  list-style: none;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.batch-import-scan {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-lg, 16px);
  padding: var(--spacing-lg, 16px) 0;
}

.batch-import-scan__context {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm, 8px);
}

.batch-import-scan__context-label {
  font-weight: 600;
  color: var(--text-primary);
  font-size: var(--font-size-base, 14px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.batch-import-scan__context-path {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-xs, 4px);
  color: var(--text-secondary);
  font-size: var(--font-size-sm, 13px);
  max-width: 100%;
  min-width: 0;
  overflow: hidden;
}

.batch-import-scan__context-path-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.batch-import-scan__error {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--spacing-md, 12px);
  padding: var(--spacing-lg, 16px);
  border: 1px solid rgba(239, 68, 68, 0.3);
  border-radius: var(--radius-md, 8px);
  background: rgba(239, 68, 68, 0.06);
}

.batch-import-scan__error-icon {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--status-danger, #ef4444);
  position: relative;
  flex-shrink: 0;
  &::after {
    content: '';
    position: absolute;
    top: 2px; left: 8px;
    width: 2px; height: 9px;
    background: #fff;
  }
  &::before {
    content: '';
    position: absolute;
    bottom: 2px; left: 8px;
    width: 2px; height: 2px;
    background: #fff;
  }
}

.batch-import-scan__error-message {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-sm, 13px);
}

.batch-import-scan__error-actions {
  display: flex;
  gap: var(--spacing-md, 12px);
}

.batch-import-scan__progress {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-md, 12px);
  padding: var(--spacing-2xl, 32px) 0;
  color: var(--text-secondary);
}

.batch-import-scan__spinner {
  width: 32px;
  height: 32px;
  border: 3px solid var(--border-color);
  border-top-color: var(--accent-color);
  border-radius: 50%;
  animation: batch-import-scan-spin 0.8s linear infinite;
}

@keyframes batch-import-scan-spin {
  to { transform: rotate(360deg); }
}

.batch-import-scan__progress-text {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-base, 14px);
}

.batch-import-scan__progress-count {
  margin: 0;
  font-size: var(--font-size-sm, 13px);
}
</style>
