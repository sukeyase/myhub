<template>
  <div class="batch-import-result">
    <!-- T1 结果标题：全失败不显示“导入成功” -->
    <div class="batch-import-result__title" :class="{ 'batch-import-result__title--failed': allFailed, 'batch-import-result__title--partial': partial }">
      <span class="batch-import-result__title-icon" :class="allFailed ? 'is-failed' : 'is-ok'" aria-hidden="true"></span>
      <h4>{{ titleText }}</h4>
    </div>

    <!-- T1 计数 -->
    <div class="batch-import-result__grid">
      <div class="batch-import-result__item ok">
        <span class="batch-import-result__count">{{ summary.succeeded }}</span>
        <span class="batch-import-result__label">{{ t('common.batchImport.labelSucceeded') }}</span>
      </div>
      <div class="batch-import-result__item duplicate">
        <span class="batch-import-result__count">{{ summary.duplicate }}</span>
        <span class="batch-import-result__label">{{ t('common.batchImport.labelDuplicate') }}</span>
      </div>
      <div class="batch-import-result__item skipped">
        <span class="batch-import-result__count">{{ summary.skipped }}</span>
        <span class="batch-import-result__label">{{ t('common.batchImport.labelSkipped') }}</span>
      </div>
      <div class="batch-import-result__item failed">
        <span class="batch-import-result__count">{{ summary.failed }}</span>
        <span class="batch-import-result__label">{{ t('common.batchImport.labelFailed') }}</span>
      </div>
    </div>

    <p class="batch-import-result__summary-line">
      {{ t('common.batchImport.summaryOutcome', { succeeded: summary.succeeded, duplicate: summary.duplicate, skipped: summary.skipped, failed: summary.failed }) }}
    </p>

    <p
      v-if="summary.categoryLinkResult"
      class="batch-import-result__category-link"
      :class="{ 'is-failed': !summary.categoryLinkResult.ok }"
      role="status"
    >
      {{ summary.categoryLinkResult.ok
        ? t('common.batchImport.categoryLinkSucceeded', { count: summary.categoryLinkResult.addedCount })
        : t('common.batchImport.categoryLinkFailed') }}
    </p>

    <p v-if="streamlined && !groupCommit?.ok" class="batch-import-result__summary-line">
      {{ t('common.batchImport.t2GroupCreated', { count: summary.groupIds?.length ?? 0 }) }}
    </p>

    <!-- T2 分组结果 -->
    <div v-if="groupCommit" class="batch-import-result__group" role="region" :aria-label="t('common.batchImport.t2GroupCreated', { count: t2Groups })">
      <p class="batch-import-result__group-title">{{ t('common.mediaGroups.recognizeAndGroup') }}</p>
      <div v-if="groupCommit.ok" class="batch-import-result__group-counts">
        <div class="batch-import-result__group-item">
          <span class="batch-import-result__group-num">{{ t2Groups }}</span>
          <span class="batch-import-result__group-label">{{ t('common.batchImport.t2GroupCreated', { count: t2Groups }) }}</span>
        </div>
        <div class="batch-import-result__group-item">
          <span class="batch-import-result__group-num">{{ groupCommit.data.createdCompanionCount }}</span>
          <span class="batch-import-result__group-label">{{ t('common.batchImport.t2CompanionCreated', { count: groupCommit.data.createdCompanionCount }) }}</span>
        </div>
        <div class="batch-import-result__group-item">
          <span class="batch-import-result__group-num">{{ groupCommit.data.referencedExistingCount }}</span>
          <span class="batch-import-result__group-label">{{ t('common.batchImport.t2ReferencedExisting', { count: groupCommit.data.referencedExistingCount }) }}</span>
        </div>
        <div class="batch-import-result__group-item">
          <span class="batch-import-result__group-num">{{ groupCommit.data.skippedMembers.length }}</span>
          <span class="batch-import-result__group-label">{{ t('common.batchImport.t2GroupSkipped', { count: groupCommit.data.skippedMembers.length }) }}</span>
        </div>
        <div class="batch-import-result__group-item">
          <span class="batch-import-result__group-num">{{ groupCommit.data.failedMembers.length }}</span>
          <span class="batch-import-result__group-label">{{ t('common.batchImport.t2GroupFailed', { count: groupCommit.data.failedMembers.length }) }}</span>
        </div>
      </div>
      <div v-else class="batch-import-result__group-failed" role="alert">
        <p class="batch-import-result__group-failed-title">{{ t('common.batchImport.importedButGroupFailed') }}</p>
        <p class="batch-import-result__group-failed-msg">{{ t('common.batchImport.t2FailedTitle') }}：{{ groupMessage }}</p>
        <p v-if="groupFailures.length" class="batch-import-result__group-failed-detail">
          <span v-for="(f, i) in groupFailures" :key="'gf-' + i" class="batch-import-result__group-failed-item">{{ f.code }}</span>
        </p>
        <p class="batch-import-result__group-noretry">{{ t('common.batchImport.t2NoRetry') }}</p>
      </div>
    </div>

    <!-- 失败项 → 仅显示本地化原因，不泄露绝对路径/堆栈/SQL/token -->
    <div v-if="failedItems.length" class="batch-import-result__failed">
      <p class="batch-import-result__failed-title">{{ t('common.batchImport.failedDetails') }}</p>
      <ul>
        <li v-for="(item, idx) in failedItems" :key="'fail-' + idx">
          <span class="batch-import-result__failed-name">{{ safeItemName(item.absolutePath) }}</span>
          <span class="batch-import-result__failed-reason">{{ localizeReason(item.reason) }}</span>
        </li>
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { BatchImportSummary, GroupCommitResult } from '../../types/batch-import'

const props = defineProps<{
  summary: BatchImportSummary
  groupCommit: GroupCommitResult | null
  localizeReason: (reason: string) => string
  streamlined?: boolean
}>()

const { t } = useI18n()

const allFailed = computed(() => props.summary.succeeded === 0 && props.summary.failed > 0)
const partial = computed(() => props.summary.succeeded > 0 && props.summary.failed > 0)

const titleText = computed(() => {
  if (allFailed.value) return t('common.batchImport.importFailedTitle')
  if (partial.value) return t('common.batchImport.importIncompleteTitle')
  if (props.streamlined) return t('common.batchImport.importComplete')
  return t('common.batchImport.importIncompleteTitle')
})

const failedItems = computed(() => props.summary.items.filter((i) => i.status === 'failed'))

const t2Groups = computed(() => (props.groupCommit?.ok ? props.groupCommit.data.createdGroupIds.length : 0))

const groupMessage = computed(() => {
  if (!props.groupCommit) return ''
  return 'message' in props.groupCommit && props.groupCommit.message ? props.groupCommit.message : ''
})

const groupFailures = computed(() => {
  if (!props.groupCommit || props.groupCommit.ok === true) return []
  return props.groupCommit.failures || []
})

function safeItemName(p: string): string {
  if (!p) return ''
  const slash = p.lastIndexOf('/')
  const bs = p.lastIndexOf(String.fromCharCode(92))
  const last = Math.max(slash, bs)
  const name = last >= 0 ? p.slice(last + 1) : p
  return name.length > 60 ? name.slice(0, 57) + '...' : name
}
</script>

<style scoped lang="scss">
.batch-import-result {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-lg, 16px);
}

.batch-import-result__title {
  display: flex;
  align-items: center;
  gap: var(--spacing-md, 12px);
  h4 { margin: 0; font-size: var(--font-size-lg); font-weight: 600; color: var(--text-primary); }

  &--failed h4 { color: var(--status-danger, #b91c1c); }
  &--partial h4 { color: var(--status-warning, #b45309); }
}

.batch-import-result__title-icon {
  width: 28px; height: 28px; border-radius: 50%;
  flex-shrink: 0;
  &.is-ok {
    background: var(--status-success, #22c55e);
    position: relative;
    &::after { content: ''; position: absolute; top: 6px; left: 10px; width: 7px; height: 12px; border: solid #fff; border-width: 0 2px 2px 0; transform: rotate(45deg); }
  }
  &.is-failed {
    background: var(--status-danger, #ef4444);
    position: relative;
    &::after { content: ''; position: absolute; top: 5px; left: 12px; width: 3px; height: 11px; background: #fff; border-radius: 2px; }
    &::before { content: ''; position: absolute; bottom: 3px; left: 12px; width: 3px; height: 3px; background: #fff; border-radius: 50%; }
  }
}

.batch-import-result__grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: var(--spacing-sm, 8px);
}

.batch-import-result__item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-xs, 4px);
  padding: var(--spacing-sm, 8px);
  background: var(--bg-tertiary);
  border-radius: var(--radius-md);
  border: 1px solid var(--border-color);
  &.ok .batch-import-result__count { color: var(--status-success, #22c55e); }
  &.duplicate .batch-import-result__count { color: var(--status-warning, #b45309); }
  &.skipped .batch-import-result__count { color: var(--text-secondary); }
  &.failed .batch-import-result__count { color: var(--status-danger, #b91c1c); }
}

.batch-import-result__count { font-size: var(--font-size-xl); font-weight: 700; color: var(--text-primary); }
.batch-import-result__label { font-size: var(--font-size-xs); color: var(--text-secondary); }

.batch-import-result__summary-line {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.batch-import-result__category-link {
  margin: 0;
  padding: var(--spacing-sm, 8px) var(--spacing-md, 12px);
  color: var(--status-success, #15803d);
  background: color-mix(in srgb, var(--status-success, #22c55e) 8%, var(--bg-tertiary));
  border: 1px solid color-mix(in srgb, var(--status-success, #22c55e) 26%, var(--border-color));
  border-radius: var(--radius-md, 8px);
  font-size: var(--font-size-sm, 13px);
  &.is-failed {
    color: var(--status-warning, #b45309);
    background: color-mix(in srgb, var(--status-warning, #f59e0b) 8%, var(--bg-tertiary));
    border-color: color-mix(in srgb, var(--status-warning, #f59e0b) 28%, var(--border-color));
  }
}

.batch-import-result__group {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm, 8px);
  padding: var(--spacing-md, 12px);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
}

.batch-import-result__group-title {
  margin: 0;
  font-weight: 600;
  color: var(--text-primary);
  font-size: var(--font-size-base);
}

.batch-import-result__group-counts {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-sm, 8px);
}

.batch-import-result__group-item {
  flex: 1 1 120px;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs, 4px);
  padding: var(--spacing-sm, 8px);
  background: var(--bg-tertiary);
  border-radius: var(--radius-md);
}

.batch-import-result__group-num { font-size: var(--font-size-lg); font-weight: 700; color: var(--text-primary); }
.batch-import-result__group-label { font-size: var(--font-size-xs); color: var(--text-secondary); }

.batch-import-result__group-failed {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm, 8px);
  padding: var(--spacing-md, 12px);
  border: 1px solid rgba(239, 68, 68, 0.3);
  background: rgba(239, 68, 68, 0.06);
  border-radius: var(--radius-md);
}

.batch-import-result__group-failed-title { margin: 0; font-weight: 600; color: var(--status-danger, #b91c1c); }
.batch-import-result__group-failed-msg { margin: 0; color: var(--text-primary); font-size: var(--font-size-sm); }
.batch-import-result__group-failed-detail { margin: 0; display: flex; flex-wrap: wrap; gap: var(--spacing-xs, 4px); }
.batch-import-result__group-failed-item {
  font-size: var(--font-size-xs); color: var(--text-secondary);
  background: var(--bg-tertiary); padding: 1px 6px; border-radius: var(--radius-sm);
}
.batch-import-result__group-noretry { margin: 0; color: var(--text-secondary); font-size: var(--font-size-xs); }

.batch-import-result__failed {
  text-align: left;
  padding: var(--spacing-md, 12px);
  background: rgba(239, 68, 68, 0.08);
  border-radius: var(--radius-md);
  max-height: 150px;
  overflow-y: auto;
}

.batch-import-result__failed-title { margin: 0 0 var(--spacing-sm); font-weight: 600; color: var(--status-danger, #b91c1c); font-size: var(--font-size-sm); }
.batch-import-result__failed ul { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: var(--spacing-xs, 4px); }
.batch-import-result__failed li { display: flex; align-items: baseline; gap: var(--spacing-sm, 8px); font-size: var(--font-size-xs); color: var(--text-primary); }
.batch-import-result__failed-name { color: var(--text-secondary); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 45%; }
.batch-import-result__failed-reason { color: var(--text-primary); }
</style>
