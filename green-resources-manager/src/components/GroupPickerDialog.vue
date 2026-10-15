<template>
  <div v-if="visible" class="grm-dialog-overlay" @mousedown="close"><div class="grm-dialog" @mousedown.stop role="dialog" aria-modal="true">
    <div class="grm-dialog-header"><h3>{{ title }}</h3><button class="grm-dialog-close" @click="close" :aria-label="$t('common.close')"><AppIcon name="close" decorative size="14" /></button></div>
    <div class="grm-dialog-body">
      <input v-model="searchQuery" class="grm-search" :placeholder="t('search')" @input="onSearch">
      <div v-if="loading" class="grm-loading">{{ t('mediaGroups.scanning') }}</div>
      <div v-else-if="!filteredGroups.length" class="grm-empty">{{ t('mediaGroups.noCandidates') }}</div>
      <div v-else class="grm-picker-list">
        <label v-for="g in filteredGroups" :key="g.id" class="grm-picker-option" :class="{ selected: selectedGroupId === g.id, disabled: isIncompatible(g) }">
          <input type="radio" :value="g.id" v-model="selectedGroupId" :disabled="isIncompatible(g)">
          <span class="grm-picker-name">{{ g.displayName || g.id }}</span>
          <span class="grm-picker-meta">{{ t('mediaGroups.memberCount', { count: g.members?.length ?? 0 }) }}</span>
          <span v-if="!g.hasMain" class="grm-picker-warn"><AppIcon name="warning" decorative size="14" /></span>
        </label>
      </div>
      <div v-if="hasMore && !loading" class="grm-pagination"><button class="grm-btn" @click="loadMore">{{ t('mediaGroups.memberCount', { count: 0 }).replace('0 ', '') }}...</button></div>
    </div>
    <div class="grm-dialog-footer">
      <button class="grm-btn" @click="close">{{ t('cancel') }}</button>
      <button class="grm-btn grm-btn-primary" :disabled="!canConfirm" @click="confirm">{{ t('confirm') }}</button>
    </div>
  </div></div>
</template>

<script lang="ts">
import { defineComponent, ref, computed, watch, type PropType } from 'vue'
import AppIcon from './common/AppIcon.vue'
import i18n from '../locales'
import type { MediaGroupData } from '../types/MediaGroup'
export default defineComponent({
  name: 'GroupPickerDialog',
  components: { AppIcon },
  props: {
    visible: { type: Boolean, default: false },
    title: { type: String, default: '' },
    groups: { type: Array as PropType<MediaGroupData[]>, default: () => [] },
    loading: { type: Boolean, default: false },
    hasMore: { type: Boolean, default: false },
    pageId: { type: String, default: '' },
  },
  emits: ['close', 'confirm', 'load-more'],
  setup(props, { emit }) {
    const t = i18n.global.t as (key: string) => string
    const selectedGroupId = ref(''); const searchQuery = ref('')
    const filteredGroups = computed(() => {
      const q = searchQuery.value.trim().toLowerCase()
      if (!q) return props.groups
      return props.groups.filter(g => (g.displayName || g.id).toLowerCase().includes(q))
    })
    // Groups incompatible with the current pageId (not applicable for general picker)
    function isIncompatible(g: MediaGroupData): boolean {
      if (!props.pageId) return false
      return g.pageId !== props.pageId
    }
    const canConfirm = computed(() => {
      if (!selectedGroupId.value) return false
      const sel = props.groups.find(g => g.id === selectedGroupId.value)
      return sel ? !isIncompatible(sel) : false
    })
    function onSearch() {}
    function loadMore() { emit('load-more') }
    function confirm() {
      if (!canConfirm.value) return
      if (selectedGroupId.value) emit('confirm', selectedGroupId.value)
    }
    function close() { emit('close') }
    watch(() => props.visible, (v) => { if (v) { selectedGroupId.value = ''; searchQuery.value = '' } })
    return { t, selectedGroupId, searchQuery, filteredGroups, isIncompatible, canConfirm, onSearch, loadMore, confirm, close }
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
.grm-search { padding: 8px 12px; border-radius: 8px; border: 1px solid rgba(128,128,128,.3); font-size: 13px; }
.grm-loading,.grm-empty { padding: 18px 0; text-align: center; opacity: .65; font-size: 13px; }
.grm-picker-list { display: flex; flex-direction: column; gap: 2px; }
.grm-picker-option { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 6px; cursor: pointer; }
.grm-picker-option:hover,.grm-picker-option.selected { background: rgba(59,130,246,.08); }
.grm-picker-option.disabled { opacity: .5; cursor: not-allowed; }
.grm-picker-name { flex: 1; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.grm-picker-meta { font-size: 11px; opacity: .55; }
.grm-picker-warn { font-size: 14px; }
.grm-pagination { display: flex; justify-content: center; padding-top: 8px; }
</style>
