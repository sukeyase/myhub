<template>
  <div class="batch-import-confirm">
    <div class="batch-import__step-context">
      <span class="batch-import__step-context-label">{{ t('common.batchImport.stepConfirm') }}</span>
    </div>

    <p class="batch-import-confirm__intro" role="note">
      {{ t('common.batchImport.confirmIntro', { count: selectedCount }) }}
    </p>

    <dl class="batch-import-confirm__grid">
      <div class="batch-import-confirm__row">
        <dt class="batch-import-confirm__label">{{ t('common.batchImport.targetCategory') }}</dt>
        <dd class="batch-import-confirm__value">{{ targetName || '—' }}</dd>
      </div>
      <div class="batch-import-confirm__row">
        <dt class="batch-import-confirm__label">{{ t('common.batchImport.sourceType') }}</dt>
        <dd class="batch-import-confirm__value">{{ sourceType || '—' }}</dd>
      </div>
      <div class="batch-import-confirm__row">
        <dt class="batch-import-confirm__label">{{ t('common.batchImport.metadataName') }}</dt>
        <dd class="batch-import-confirm__value">{{ t('common.batchImport.selectedCount', { count: selectedCount }) }}</dd>
      </div>
      <div class="batch-import-confirm__row" v-if="rootPath">
        <dt class="batch-import-confirm__label">{{ t('common.batchImport.metadataPath') }}</dt>
        <dd class="batch-import-confirm__value batch-import-confirm__value--path" :title="rootPath">{{ rootPath }}</dd>
      </div>
    </dl>

    <div class="batch-import-confirm__counts">
      <div class="batch-import-confirm__count batch-import-confirm__count--ok">
        <span class="batch-import-confirm__count-num">{{ importable }}</span>
        <span class="batch-import-confirm__count-label">{{ t('common.batchImport.labelImportable') }}</span>
      </div>
      <div class="batch-import-confirm__count batch-import-confirm__count--dup">
        <span class="batch-import-confirm__count-num">{{ duplicate }}</span>
        <span class="batch-import-confirm__count-label">{{ t('common.batchImport.labelDuplicate') }}</span>
      </div>
      <div class="batch-import-confirm__count batch-import-confirm__count--skip">
        <span class="batch-import-confirm__count-num">{{ skipped }}</span>
        <span class="batch-import-confirm__count-label">{{ t('common.batchImport.labelSkipped') }}</span>
      </div>
      <div class="batch-import-confirm__count batch-import-confirm__count--warn">
        <span class="batch-import-confirm__count-num">{{ conflict }}</span>
        <span class="batch-import-confirm__count-label">{{ t('common.batchImport.labelConflict') }}</span>
      </div>
    </div>

    <div v-if="packagePreview.length" class="batch-import-confirm__section batch-import-confirm__packages">
      <p class="batch-import-confirm__section-title">{{ t('common.batchImport.smartPackages') }}</p>
      <p class="batch-import-confirm__value batch-import-confirm__package-summary">{{ packagePreviewSummary }}</p>
      <ul class="batch-import-confirm__package-list">
        <li v-for="pkg in packagePreview" :key="pkg.packageId">
          <strong>{{ pkg.displayName === undefined
            ? pkg.title
            : pkg.displayName.trim() || t('common.batchImport.smartPackagesDisplayNameRequired') }}</strong>
          <small class="batch-import-confirm__package-metadata">
            {{ t('common.batchImport.smartPackagesResourceMetadata', { title: pkg.title, creator: pkg.creatorName || '—' }) }}
          </small>
          <small>
            {{ t('common.batchImport.smartPackagesStill', { count: pkg.still }) }} ·
            {{ t('common.batchImport.smartPackagesGif', { count: pkg.gif }) }} ·
            {{ t('common.batchImport.smartPackagesVideo', { count: pkg.video }) }}
            <template v-if="pkg.staticPlan"> · {{ t(`common.batchImport.smartPackages${pkg.staticPlan === 'album' ? 'Album' : 'Singles'}`) }}</template>
          </small>
          <small v-if="pkg.createOrLinkCategory">{{ t('common.batchImport.smartPackagesCreatorCategory') }}</small>
        </li>
      </ul>
    </div>

    <div class="batch-import-confirm__section">
      <p class="batch-import-confirm__section-title">{{ t('common.batchImport.finalPublicTags') }}</p>
      <div v-if="finalTags.length" class="batch-import-confirm__tags">
        <span v-for="tag in finalTags" :key="tag" class="batch-import-confirm__tag">{{ tag }}</span>
      </div>
      <span v-else class="batch-import-confirm__none">{{ t('common.batchImport.noTags') }}</span>
    </div>

    <div class="batch-import-confirm__section">
      <p class="batch-import-confirm__section-title">{{ t('common.mediaGroups.recognizeAndGroup') }}</p>
      <p class="batch-import-confirm__value">
        {{ t('common.batchImport.groupConfirmSummary', { groups: groupCount, members: memberCount }) }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

withDefaults(defineProps<{
  targetName: string
  sourceType: string
  selectedCount: number
  importable: number
  duplicate: number
  skipped: number
  conflict: number
  finalTags: string[]
  groupCount: number
  memberCount: number
  packagePreview?: Array<{
    packageId: string
    displayName?: string
    title: string
    creatorName: string
    still: number
    gif: number
    video: number
    memberCount: number
    resourceCount: number
    staticPlan: 'album' | 'singles' | null
    createOrLinkCategory: boolean
  }>
  packagePreviewSummary?: string
  rootPath: string
}>(), {
  packagePreview: () => [],
  packagePreviewSummary: '',
})

const { t } = useI18n()
</script>

<style scoped lang="scss">
.batch-import-confirm {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-lg, 16px);
}

.batch-import-confirm__intro {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: 1.5;
}

.batch-import-confirm__grid {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm, 8px);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  padding: var(--spacing-md, 12px);
}

.batch-import-confirm__row {
  display: flex;
  align-items: baseline;
  gap: var(--spacing-md, 12px);
  min-width: 0;
}

.batch-import-confirm__label {
  flex: 0 0 auto;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  min-width: 88px;
}

.batch-import-confirm__value {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-base);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.batch-import-confirm__value--path {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.batch-import-confirm__counts {
  display: flex;
  gap: var(--spacing-sm, 8px);
  flex-wrap: wrap;
}

.batch-import-confirm__count {
  flex: 1 1 90px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-xs, 4px);
  padding: var(--spacing-sm, 8px);
  border-radius: var(--radius-md);
  background: var(--bg-tertiary);
  border: 1px solid var(--border-color);
}

.batch-import-confirm__count-num {
  font-size: var(--font-size-xl);
  font-weight: 700;
  color: var(--text-primary);
}

.batch-import-confirm__count-label {
  font-size: var(--font-size-xs);
  color: var(--text-secondary);
}

.batch-import-confirm__count--ok .batch-import-confirm__count-num { color: var(--status-success, #22c55e); }
.batch-import-confirm__count--dup .batch-import-confirm__count-num { color: var(--status-warning, #b45309); }
.batch-import-confirm__count--skip .batch-import-confirm__count-num { color: var(--text-secondary); }
.batch-import-confirm__count--warn .batch-import-confirm__count-num { color: var(--status-danger, #b91c1c); }

.batch-import-confirm__section {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm, 8px);
}

.batch-import-confirm__section-title {
  margin: 0;
  font-weight: 600;
  color: var(--text-primary);
  font-size: var(--font-size-base);
}

.batch-import-confirm__package-summary {
  white-space: normal;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.batch-import-confirm__package-list {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm, 8px);
  margin: 0;
  padding: 0;
  list-style: none;
}

.batch-import-confirm__package-list li {
  display: flex;
  flex-wrap: wrap;
  gap: 2px var(--spacing-xs, 4px);
  align-items: baseline;
  color: var(--text-primary);
  font-size: var(--font-size-sm);
}

.batch-import-confirm__package-list small {
  flex-basis: 100%;
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
}

.batch-import-confirm__tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-xs, 4px);
}

.batch-import-confirm__tag {
  padding: 2px 8px;
  background: var(--accent-color);
  color: var(--action-accent-fg);
  border-radius: var(--radius-sm);
  font-size: var(--font-size-xs);
}

.batch-import-confirm__none {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}
</style>
