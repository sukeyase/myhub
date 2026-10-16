<template>
  <Teleport to="body">
  <div v-if="visible" class="grm-dialog-overlay" @mousedown="close"><div class="grm-dialog" @mousedown.stop role="dialog" aria-modal="true">
    <div class="grm-dialog-header"><h3>{{ t('common.mediaGroups.create') }}</h3><button class="grm-dialog-close" @click="close" :aria-label="$t('common.close')"><AppIcon name="close" decorative size="14" /></button></div>
    <div class="grm-dialog-body">
      <div v-if="error" class="grm-error">{{ error }}</div>
      <div v-if="loadError" class="grm-error grm-load-error">{{ loadError }}</div>
      <label class="grm-label">{{ t('common.mediaGroups.mainResource') }} <span class="grm-required">*</span></label>
      <select v-model="mainRef" class="grm-select"><option value="">{{ '--' }}</option><option v-for="r in availableMainResources" :key="r.resourceType + '::' + r.resourceId" :value="r.resourceType + '::' + r.resourceId">{{ resourceLabel(r) }}</option></select>
      <label class="grm-label">{{ t('common.mediaGroups.cover') }}</label>
      <select v-model="coverRef" class="grm-select"><option value="">{{ '--' }}</option><option v-for="r in availableCovers" :key="r.resourceType + '::' + r.resourceId" :value="r.resourceType + '::' + r.resourceId">{{ resourceLabel(r) }}</option></select>
      <label class="grm-label">{{ t('common.mediaGroups.gallery') }}</label>
      <div class="grm-gallery-list"><label v-for="r in availableGallery" :key="r.resourceType + '::' + r.resourceId" class="grm-checkbox"><input type="checkbox" :value="r.resourceType + '::' + r.resourceId" v-model="galleryRefs"><span>{{ resourceLabel(r) }}</span></label></div>
      <div v-if="hasMore" class="grm-pagination"><button class="grm-btn" :disabled="loading" @click="loadMore">{{ t('common.mediaGroups.loadMore') }}</button></div>
    </div>
    <div class="grm-dialog-footer">
      <button class="grm-btn" @click="close">{{ t('common.cancel') }}</button>
      <button class="grm-btn grm-btn-primary" :disabled="!canCreate || submitting" @click="doCreate">{{ t('common.confirm') }}</button>
    </div>
  </div></div>
  </Teleport>
</template>

<script lang="ts">
import { defineComponent, ref, computed, watch, type PropType } from 'vue'
import AppIcon from './common/AppIcon.vue'
import i18n from '../locales'
import { normalizeMediaResourceIdentity } from '../utils/mediaResourceIdentity'
import type { useMediaGroups } from '../composables/useMediaGroups'
export default defineComponent({
  name: 'GroupCreateDialog',
  components: { AppIcon },
  props: {
    visible: { type: Boolean, default: false },
    ungrouped: { type: Array as PropType<Array<{ resourceType: string; resourceId: string }>>, default: () => [] },
    resources: { type: Array as PropType<readonly unknown[]>, default: () => [] },
    pageId: { type: String, default: '' },
    createGroup: { type: Function as PropType<ReturnType<typeof useMediaGroups>['createGroup']>, required: true },
    hasMore: { type: Boolean, default: false },
    loading: { type: Boolean, default: false },
    loadError: { type: String, default: '' },
  },
  emits: ['close', 'created', 'load-more'],
  setup(props, { emit }) {
    const t = i18n.global.t as (key: string) => string
    // Display metadata is never used as a write identity. Unwrap ResourceField values
    // defensively and match both canonical type and ID, including cross-type collisions.
    function rawString(value: unknown): string {
      const seen = new Set<object>()
      while (typeof value === 'object' && value !== null && 'value' in value) {
        if (seen.has(value)) return ''
        seen.add(value)
        value = (value as { value: unknown }).value
      }
      return typeof value === 'string' ? value : ''
    }
    const resourceLabels = computed(() => {
      const labels = new Map<string, string>()
      for (const resource of props.resources) {
        if (typeof resource !== 'object' || resource === null) continue
        const record = resource as Record<string, unknown>
        const identity = normalizeMediaResourceIdentity(rawString(record.resourceType))
        const id = rawString(record.id)
        const name = rawString(record.name).trim()
        if (identity && id && name && !labels.has(identity + '::' + id)) {
          labels.set(identity + '::' + id, name)
        }
      }
      return labels
    })
    function resourceLabel(resource: { resourceType: string; resourceId: string }): string {
      const identity = normalizeMediaResourceIdentity(resource.resourceType)
      return (identity && resourceLabels.value.get(identity + '::' + resource.resourceId))
        || t('home.contextGroupMemberUnavailable')
    }
    const mainRef = ref(''); const coverRef = ref(''); const galleryRefs = ref<string[]>([]); const submitting = ref(false); const error = ref('')
    const mainResourceIdentity = computed(() => {
      if (props.pageId === 'games') return 'games'
      if (props.pageId === 'novels') return 'novel'
      return 'video'
    })
    const availableMainResources = computed(() => (props.ungrouped || []).filter(u => u.resourceType === mainResourceIdentity.value))
    const availableCovers = computed(() => (props.ungrouped || []).filter(u => u.resourceType === 'singleImage'))
    /** Gallery options exclude the currently selected cover to prevent accidental duplicate role. */
    const availableGallery = computed(() => {
      const coverKey = coverRef.value
      return (props.ungrouped || []).filter(u => {
        if (u.resourceType !== 'singleImage') return false
        const key = u.resourceType + '::' + u.resourceId
        return key !== coverKey
      })
    })
    const canCreate = computed(() => availableMainResources.value.some(r => r.resourceType + '::' + r.resourceId === mainRef.value) && !submitting.value && !props.loading)
    watch(() => props.visible, (v) => { if (v) { mainRef.value = ''; coverRef.value = ''; galleryRefs.value = []; error.value = '' } })
    // When cover changes, deselect the same image from gallery if already checked
    watch(coverRef, (newCover) => {
      if (newCover && galleryRefs.value.includes(newCover)) {
        galleryRefs.value = galleryRefs.value.filter(g => g !== newCover)
      }
    })
    async function doCreate() {
      if (!canCreate.value) return; submitting.value = true; error.value = ''
      const members: Array<{ resourceType: string; resourceId: string; role: string }> = []
      const [rt, rid] = mainRef.value.split('::'); if (rt && rid) members.push({ resourceType: rt, resourceId: rid, role: 'main' })
      const [crt, crid] = coverRef.value.split('::'); if (crt && crid) members.push({ resourceType: crt, resourceId: crid, role: 'cover' })
      for (const gr of galleryRefs.value) { const [grt, grid] = gr.split('::'); if (grt && grid) members.push({ resourceType: grt, resourceId: grid, role: 'gallery' }) }
      // Fail-closed: reject duplicate (resourceType, resourceId) members
      const seen = new Set<string>()
      for (const m of members) {
        const k = m.resourceType + '::' + m.resourceId
        if (seen.has(k)) { error.value = t('common.mediaGroups.duplicate') || 'Duplicate member'; submitting.value = false; return }
        seen.add(k)
      }
      if (!members.length) { error.value = '请至少选择一个主资源'; submitting.value = false; return }
      try {
        const r = await props.createGroup(props.pageId, members)
        if (r && r.ok) { emit('created', r.data); emit('close') }
        else { error.value = (r && r.message) || r?.code || t('common.mediaGroups.genericError') }
      } catch (_) { error.value = t('common.mediaGroups.genericError') }
      finally { submitting.value = false }
    }
    function loadMore() { emit('load-more') }
    function close() { emit('close') }
    return { t, resourceLabel, mainRef, coverRef, galleryRefs, submitting, error, availableMainResources, availableCovers, availableGallery, canCreate, doCreate, loadMore, close }
  },
})
</script>

<style scoped>
.grm-dialog-overlay { position: fixed; inset: 0; z-index: 3100; display: flex; align-items: center; justify-content: center; background: var(--bg-overlay); }
.grm-dialog { width: min(480px, 92vw); max-height: 80vh; display: flex; flex-direction: column; border-radius: 10px; background: var(--surface-popover-background, var(--bg-popover)); color: var(--text-primary); border: 1px solid var(--surface-border-color, var(--border-color)); box-shadow: var(--surface-sheet-shadow, var(--shadow-lg)); backdrop-filter: var(--surface-sheet-filter, none); -webkit-backdrop-filter: var(--surface-sheet-filter, none); }
.grm-dialog-header { display: flex; align-items: center; justify-content: space-between; padding: 14px 18px; border-bottom: 1px solid var(--border-color); }
.grm-dialog-header h3 { margin: 0; font-size: 16px; }
.grm-dialog-close { color: var(--text-primary); border: none; background: transparent; cursor: pointer; font-size: 16px; }
.grm-dialog-body { padding: 14px 18px; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; }
.grm-dialog-footer { display: flex; justify-content: flex-end; gap: 10px; padding: 12px 18px; border-top: 1px solid var(--border-color); }
.grm-label { font-size: 13px; font-weight: 600; }
.grm-required { color: #ef4444; }
.grm-select { background: var(--bg-input); color: var(--text-primary); padding: 6px 10px; border-radius: 6px; border: 1px solid var(--border-color); font-size: 13px; }
.grm-btn { color: var(--text-primary); padding: 6px 16px; border: 1px solid var(--border-color); border-radius: 6px; background: transparent; cursor: pointer; }
.grm-btn-primary { background: var(--color-primary); border-color: var(--color-primary); color: var(--action-primary-fg); }
.grm-btn:disabled { opacity: .5; cursor: not-allowed; }
.grm-error { padding: 8px 12px; border-radius: 6px; background: rgba(239,68,68,.12); color: #b91c1c; font-size: 12px; }
.grm-gallery-list { display: flex; flex-direction: column; gap: 6px; max-height: 160px; overflow-y: auto; }
.grm-checkbox { display: flex; align-items: center; gap: 6px; font-size: 12px; cursor: pointer; }
.grm-select:focus-visible, .grm-btn:focus-visible, .grm-dialog-close:focus-visible, .grm-checkbox input:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.grm-checkbox input { accent-color: var(--color-primary); }
</style>
