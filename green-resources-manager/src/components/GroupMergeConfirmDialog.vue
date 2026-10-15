<template>
  <div v-if="visible" class="grm-dialog-overlay" @mousedown="close"><div class="grm-dialog" @mousedown.stop role="dialog" aria-modal="true">
    <div class="grm-dialog-header"><h3>{{ t('common.mediaGroups.merge') }}</h3><button class="grm-dialog-close" @click="close" :aria-label="$t('common.close')"><AppIcon name="close" decorative size="14" /></button></div>
    <div class="grm-dialog-body">
      <div v-if="error" class="grm-error">{{ error }}</div>
      <p class="grm-hint">{{ t('common.mediaGroups.confirmMerge') }}</p>
      <p class="grm-target-label"><AppIcon name="chevron-right" decorative size="14" /> {{ targetGroup?.displayName || targetGroup?.id }}</p>
      <div v-if="!sourceGroups.length" class="grm-empty">{{ t('common.mediaGroups.noCandidates') }}</div>
      <div v-else class="grm-source-list">
        <label v-for="sg in sourceGroups" :key="sg.id" class="grm-source-item" :class="{ selected: selectedIds.has(sg.id) }">
          <input type="checkbox" :value="sg.id" :checked="selectedIds.has(sg.id)" @change="toggleSelect(sg.id)">
          <span class="grm-source-name">{{ sg.displayName || sg.id }}</span>
          <span class="grm-source-count">{{ t('common.mediaGroups.memberCount', { count: sg.members?.length ?? 0 }) }}</span>
        </label>
      </div>
      <div v-if="sourceGroups.length > 0 && hasMore" class="grm-pagination">
        <button class="grm-btn" @click="$emit('load-more')">{{ t('common.mediaGroups.loadMore') }}</button>
      </div>
    </div>
    <div class="grm-dialog-footer">
      <button class="grm-btn" @click="close" :disabled="submitting">{{ t('common.cancel') }}</button>
      <button class="grm-btn grm-btn-primary" :disabled="selectedIds.size === 0 || submitting" @click="doMerge">{{ t('common.confirm') }}</button>
    </div>
  </div></div>
</template>

<script lang="ts">
import { defineComponent, ref, watch, type PropType } from 'vue'
import AppIcon from './common/AppIcon.vue'
import i18n from '../locales'
import type { MediaGroupData } from '../types/MediaGroup'
export default defineComponent({
  name: 'GroupMergeConfirmDialog',
  components: { AppIcon },
  props: {
    visible: { type: Boolean, default: false },
    sourceGroups: { type: Array as PropType<MediaGroupData[]>, default: () => [] },
    targetGroup: { type: Object as PropType<MediaGroupData | null>, default: null },
    submitting: { type: Boolean, default: false },
    hasMore: { type: Boolean, default: false },
  },
  emits: ['close', 'merge', 'load-more'],
  setup(props, { emit }) {
    const t = i18n.global.t as (key: string) => string
    const selectedIds = ref<Set<string>>(new Set())
    const error = ref('')
    watch(() => props.visible, (v) => { if (v) { selectedIds.value = new Set(); error.value = '' } })
    function toggleSelect(id: string) {
      const next = new Set(selectedIds.value)
      if (next.has(id)) next.delete(id); else next.add(id)
      selectedIds.value = next
    }
    function doMerge() {
      if (selectedIds.value.size === 0) return
      const expectedVersions: Record<string, number> = {}
      for (const sg of props.sourceGroups) {
        if (selectedIds.value.has(sg.id)) expectedVersions[sg.id] = sg.version
      }
      if (props.targetGroup) expectedVersions[props.targetGroup.id] = props.targetGroup.version
      emit('merge', { sourceGroupIds: [...selectedIds.value], expectedVersions })
    }
    function close() { emit('close') }
    return { t, selectedIds, error, toggleSelect, doMerge, close }
  },
})
</script>

<style scoped>
.grm-dialog-overlay { position: fixed; inset: 0; z-index: 3100; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,.45); }
.grm-dialog { width: min(480px, 92vw); max-height: 80vh; display: flex; flex-direction: column; border-radius: 10px; background: var(--card-bg, #fff); color: var(--text-color); box-shadow: 0 8px 32px rgba(0,0,0,.3); }
.grm-dialog-header { display: flex; align-items: center; justify-content: space-between; padding: 14px 18px; border-bottom: 1px solid rgba(128,128,128,.25); }
.grm-dialog-header h3 { margin: 0; font-size: 16px; }
.grm-dialog-close { border: none; background: transparent; cursor: pointer; font-size: 16px; }
.grm-dialog-body { padding: 14px 18px; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; }
.grm-dialog-footer { display: flex; justify-content: flex-end; gap: 10px; padding: 12px 18px; border-top: 1px solid rgba(128,128,128,.25); }
.grm-btn { padding: 6px 16px; border: 1px solid rgba(128,128,128,.35); border-radius: 6px; background: transparent; cursor: pointer; }
.grm-btn-primary { background: var(--primary-color, #3b82f6); border-color: var(--primary-color, #3b82f6); color: var(--action-primary-fg); }
.grm-btn:disabled { opacity: .5; cursor: not-allowed; }
.grm-error { padding: 8px 12px; border-radius: 6px; background: rgba(239,68,68,.12); color: #b91c1c; font-size: 12px; }
.grm-hint { font-size: 12px; opacity: .75; margin: 0; }
.grm-source-list { display: flex; flex-direction: column; gap: 4px; max-height: 300px; overflow-y: auto; }
.grm-source-item { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-radius: 6px; cursor: pointer; font-size: 12px; }
.grm-source-item:hover,.grm-source-item.selected { background: rgba(59,130,246,.08); }
.grm-source-item.disabled { opacity: .5; cursor: not-allowed; }
.grm-source-name { flex: 1; }
.grm-source-count { opacity: .55; }
.grm-target-label { font-weight: 600; font-size: 14px; margin: 0; }
.grm-pagination { display: flex; justify-content: center; padding-top: 8px; }
.grm-empty { padding: 12px 0; text-align: center; opacity: .6; font-size: 13px; }
</style>
