<template>
  <div class="dialog-overlay" v-if="visible" @click.self="$emit('cancel')">
    <div class="dialog-card">
      <h3 class="dialog-title">{{ isLeaf ? t('common.folders.tree.deleteFolderTitle') : t('common.folders.tree.deleteMethodTitle') }}</h3>

      <!-- Loading preview -->
      <div v-if="loadingPreview" class="dialog-loading">{{ t('common.folders.tree.analyzingFolder') }}</div>

      <!-- Preview loaded -->
      <template v-else-if="preview">
        <p class="dialog-info">
          {{ t('common.folders.tree.newFolder') }} <strong>{{ preview.folderName }}</strong>
          <template v-if="!isLeaf">
            <br/>{{ t('common.folders.tree.directChildren', { folders: preview.counts.directChildFolders, resources: preview.counts.directResources }) }}
            <br/>{{ t('common.folders.tree.descendantStats', { folders: preview.counts.descendantFolders, resources: preview.counts.descendantResources }) }}
          </template>
        </p>

        <!-- Leaf: simple confirm -->
        <div v-if="isLeaf" class="dialog-actions">
          <button class="btn btn-outline" @click="$emit('cancel')">{{ t('cancel') }}</button>
          <button class="btn btn-danger" @click="confirmPromote" :disabled="confirming">{{ t('delete') }}</button>
        </div>

        <!-- Non-leaf: two strategies -->
        <template v-else>
          <div class="strategy-option">
            <label>
              <input type="radio" v-model="strategy" value="promote" :disabled="confirming" />
              <strong>{{ t('common.folders.tree.deleteShellOnly') }}</strong>
              <span class="strategy-desc">{{ t('common.folders.tree.deletePromote') }}</span>
            </label>
          </div>
          <div class="strategy-option">
            <label>
              <input type="radio" v-model="strategy" value="purge-records" :disabled="confirming" />
              <strong>{{ t('common.folders.tree.deletePurge') }}</strong>
              <span class="strategy-desc">
                {{ t('common.folders.tree.deleteEntireSubtree', { folders: preview.counts.descendantFolders, resources: preview.counts.descendantResources }) }}
              </span>
            </label>
          </div>

          <!-- Purge extra confirmation -->
          <div v-if="strategy === 'purge-records'" class="purge-warning">
            <label class="purge-check">
              <input type="checkbox" v-model="purgeConfirmed" :disabled="confirming" />
              {{ t('common.folders.tree.deletePurgeConfirm') }}
            </label>
          </div>

          <div class="dialog-actions">
            <button class="btn btn-outline" @click="$emit('cancel')" :disabled="confirming">{{ t('cancel') }}</button>
            <button class="btn"
              :class="strategy === 'purge-records' ? 'btn-danger' : 'btn-primary'"
              @click="confirmDelete"
              :disabled="confirming || (strategy === 'purge-records' && !purgeConfirmed)">
              {{ strategy === 'purge-records'
                ? t('common.folders.tree.deleteEntireSubtree', { folders: preview.counts.descendantFolders, resources: preview.counts.descendantResources })
                : t('common.folders.tree.deleteShellOnly') }}
            </button>
          </div>
        </template>

        <p class="disk-note"><AppIcon name="warning" decorative size="14" /> {{ t('common.folders.tree.deleteDiskNote') }}</p>
      </template>

      <!-- Error state -->
      <div v-if="errorMsg" class="dialog-error">{{ errorMsg }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from './common/AppIcon.vue'

const { t } = useI18n()

const props = defineProps<{
  visible: boolean
  folderId: string
  isLeaf: boolean
  preview: any | null
  loadingPreview: boolean
  errorMsg: string | null
  confirming: boolean
}>()

const emit = defineEmits<{
  cancel: []
  confirm: [payload: { strategy: string; previewToken: string }]
}>()

const strategy = ref<'promote' | 'purge-records'>('promote')
const purgeConfirmed = ref(false)

watch(() => props.visible, (v) => {
  if (v) {
    strategy.value = 'promote'
    purgeConfirmed.value = false
  }
})

function confirmPromote() {
  if (!props.preview) return
  emit('confirm', { strategy: 'promote', previewToken: props.preview.previewToken })
}

function confirmDelete() {
  if (!props.preview) return
  emit('confirm', { strategy: strategy.value, previewToken: props.preview.previewToken })
}
</script>

<style scoped>
.dialog-overlay {
  position: fixed; inset: 0; z-index: 2000;
  display: flex; align-items: center; justify-content: center;
  background: rgba(0,0,0,0.4);
}
.dialog-card {
  background: #FFF; border-radius: 12px; padding: 24px;
  max-width: 480px; width: 90%; box-shadow: 0 8px 32px rgba(0,0,0,0.12);
}
.dialog-title { font-size: 18px; font-weight: 600; margin: 0 0 12px; }
.dialog-info { font-size: 14px; color: #475569; margin: 0 0 16px; }
.dialog-loading { text-align: center; padding: 24px; color: #94A3B8; }
.dialog-error { color: #DC2626; font-size: 13px; margin-top: 8px; }
.strategy-option { margin-bottom: 12px; }
.strategy-option label { display: flex; flex-direction: column; gap: 4px; cursor: pointer; }
.strategy-desc { font-size: 12px; color: #94A3B8; margin-left: 24px; }
.purge-warning { background: #FEF3C7; padding: 12px; border-radius: 8px; margin: 12px 0; }
.purge-check { font-size: 13px; display: flex; align-items: center; gap: 8px; cursor: pointer; }
.disk-note { font-size: 12px; color: #94A3B8; margin: 12px 0 0; }
.dialog-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 16px; }
.btn { padding: 8px 16px; border-radius: 6px; border: 1px solid #E2E8F0; cursor: pointer; font-size: 14px; }
.btn:disabled { opacity: 0.5; cursor: default; }
.btn-outline { background: #FFF; }
.btn-primary { background: #2563EB; color: #FFF; border-color: #2563EB; }
.btn-danger { background: #DC2626; color: #FFF; border-color: #DC2626; }
</style>
