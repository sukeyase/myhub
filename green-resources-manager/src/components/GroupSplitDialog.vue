<template>
  <div v-if="visible" class="grm-dialog-overlay" @mousedown="close"><div class="grm-dialog" @mousedown.stop role="dialog" aria-modal="true">
    <div class="grm-dialog-header"><h3>{{ t('common.mediaGroups.split') }}</h3><button class="grm-dialog-close" @click="close" :aria-label="$t('common.close')"><AppIcon name="close" decorative size="14" /></button></div>
    <div class="grm-dialog-body">
      <div v-if="error" class="grm-error">{{ error }}</div>
      <p class="grm-hint">{{ t('common.mediaGroups.memberCount', { count: group?.members?.length ?? 0 }) }}</p>
      <div class="grm-member-list">
        <label v-for="m in group?.members || []" :key="m.id" class="grm-checkbox">
          <input type="checkbox" :value="m.id" v-model="selectedMemberIds">
          <span>{{ m.role }} — {{ m.resourceId }}</span>
        </label>
      </div>
      <label class="grm-label">{{ t('common.mediaGroups.selectNewMain') }} <span class="grm-required">*</span></label>
      <select v-model="newMainMemberId" class="grm-select"><option value="">{{ '--' }}</option><option v-for="m in selectedMainMembers" :key="m.id" :value="m.id">{{ m.role }} — {{ m.resourceId }}</option></select>
    </div>
    <div class="grm-dialog-footer">
      <button class="grm-btn" @click="close" :disabled="submitting">{{ t('common.cancel') }}</button>
      <button class="grm-btn grm-btn-primary" :disabled="!canSplit || submitting" @click="doSplit">{{ t('common.confirm') }}</button>
    </div>
  </div></div>
</template>

<script lang="ts">
import { defineComponent, ref, computed, watch, type PropType } from 'vue'
import AppIcon from './common/AppIcon.vue'
import i18n from '../locales'
import type { MediaGroupData } from '../types/MediaGroup'
import { normalizeMediaResourceIdentity } from '../utils/mediaResourceIdentity'

export default defineComponent({
  name: 'GroupSplitDialog',
  components: { AppIcon },
  props: { visible: { type: Boolean, default: false }, group: { type: Object as PropType<MediaGroupData | null>, default: null }, submitting: { type: Boolean, default: false } },
  emits: ['close', 'split'],
  setup(props, { emit }) {
    const t = i18n.global.t as (key: string) => string
    const selectedMemberIds = ref<string[]>([]); const newMainMemberId = ref(''); const error = ref('')
    const selectedMembers = computed(() => (props.group?.members || []).filter(m => selectedMemberIds.value.includes(m.id)))
    const mainResourceIdentity = computed(() => {
      if (props.group?.pageId === 'games') return 'games'
      if (props.group?.pageId === 'novels') return 'novel'
      return 'video'
    })
    const selectedMainMembers = computed(() => selectedMembers.value.filter(m => normalizeMediaResourceIdentity(m.resourceType) === mainResourceIdentity.value))
    const canSplit = computed(() => selectedMemberIds.value.length >= 1 && selectedMainMembers.value.some(m => m.id === newMainMemberId.value) && !props.submitting)
    watch(() => props.visible, (v) => { if (v) { selectedMemberIds.value = []; newMainMemberId.value = ''; error.value = '' } })
    function doSplit() {
      if (!canSplit.value) return
      const currentMemberIds = new Set((props.group?.members || []).map(member => member.id))
      const memberIds = selectedMemberIds.value.filter(id => currentMemberIds.has(id))
      if (memberIds.length === 0 || !memberIds.includes(newMainMemberId.value)) return
      emit('split', { memberIds, newMainMemberId: newMainMemberId.value, expectedVersion: props.group?.version ?? 0 })
    }
    function close() { emit('close') }
    return { t, selectedMemberIds, newMainMemberId, error, selectedMembers, selectedMainMembers, canSplit, doSplit, close }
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
.grm-label { font-size: 13px; font-weight: 600; }
.grm-required { color: #ef4444; }
.grm-select { padding: 6px 10px; border-radius: 6px; border: 1px solid rgba(128,128,128,.3); font-size: 13px; }
.grm-btn { padding: 6px 16px; border: 1px solid rgba(128,128,128,.35); border-radius: 6px; background: transparent; cursor: pointer; }
.grm-btn-primary { background: var(--primary-color, #3b82f6); border-color: var(--primary-color, #3b82f6); color: var(--action-primary-fg); }
.grm-btn:disabled { opacity: .5; cursor: not-allowed; }
.grm-error { padding: 8px 12px; border-radius: 6px; background: rgba(239,68,68,.12); color: #b91c1c; font-size: 12px; }
.grm-hint { font-size: 12px; opacity: .65; margin: 0; }
.grm-member-list { display: flex; flex-direction: column; gap: 4px; max-height: 200px; overflow-y: auto; }
.grm-checkbox { display: flex; align-items: center; gap: 6px; font-size: 12px; cursor: pointer; padding: 4px 6px; border-radius: 4px; }
.grm-checkbox:hover { background: rgba(128,128,128,.08); }
.grm-checkbox.disabled { opacity: .5; cursor: not-allowed; }
</style>
