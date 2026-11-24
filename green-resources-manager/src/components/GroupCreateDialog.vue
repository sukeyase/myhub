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
      <template v-if="availableAdditionalMembers.length">
        <label class="grm-label">{{ t('common.mediaGroups.additionalMembers') }}</label>
        <div class="grm-additional-list">
          <label v-for="r in availableAdditionalMembers" :key="r.key" class="grm-additional-option">
            <span class="grm-checkbox">
              <input type="checkbox" :value="r.key" v-model="additionalRefs">
              <span>{{ resourceLabel(r) }}</span>
            </span>
            <select
              v-if="additionalRefs.includes(r.key)"
              class="grm-select grm-role-select"
              :value="selectedAdditionalRole(r)"
              :aria-label="t('common.mediaGroups.memberRole') + ': ' + resourceLabel(r)"
              @change="setAdditionalRole(r.key, eventValue($event))"
            >
              <option v-for="role in additionalRoles(r)" :key="role" :value="role">{{ t('common.mediaGroups.' + role) }}</option>
            </select>
          </label>
        </div>
      </template>
      <div v-if="hasMore" class="grm-pagination"><button class="grm-btn" :disabled="loading" @click="loadMore">{{ t('common.mediaGroups.loadMore') }}</button></div>
      <p
        v-if="selectedMemberCount < 2"
        class="grm-hint grm-member-requirement"
        role="status"
        aria-live="polite"
        data-testid="media-group-minimum-members-hint"
      >{{ additionalOptionsAvailable ? t('common.mediaGroups.minimumMembersHint') : hasMore ? t('common.mediaGroups.minimumMembersLoadMoreHint') : t('common.mediaGroups.minimumMembersAddResourceHint') }}</p>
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
import { getCompatibleRolesForAddMember, normalizeMediaResourceIdentity } from '../utils/mediaResourceIdentity'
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
    const mainRef = ref(''); const coverRef = ref(''); const galleryRefs = ref<string[]>([]); const additionalRefs = ref<string[]>([]); const additionalRoleByKey = ref<Record<string, string>>({}); const submitting = ref(false); const error = ref('')
    type Candidate = { resourceType: string; resourceId: string; identity: string; key: string }
    const candidates = computed<Candidate[]>(() => {
      const unique = new Map<string, Candidate>()
      for (const source of props.ungrouped || []) {
        const identity = normalizeMediaResourceIdentity(source.resourceType)
        const resourceId = typeof source.resourceId === 'string' ? source.resourceId.trim() : ''
        if (!identity || !resourceId) continue
        const key = identity + '::' + resourceId
        if (!unique.has(key)) unique.set(key, { resourceType: identity, resourceId, identity, key })
      }
      return [...unique.values()]
    })
    const mainResourceIdentity = computed(() => {
      if (props.pageId === 'games') return 'games'
      if (props.pageId === 'novels') return 'novel'
      return 'video'
    })
    const availableMainResources = computed(() => candidates.value.filter(u => u.identity === mainResourceIdentity.value))
    const availableCovers = computed(() => candidates.value.filter(u => getCompatibleRolesForAddMember(u.identity).includes('cover')))
    /** Gallery options exclude the currently selected cover to prevent accidental duplicate role. */
    const availableGallery = computed(() => {
      const coverKey = coverRef.value
      return candidates.value.filter(u => getCompatibleRolesForAddMember(u.identity).includes('gallery') && u.key !== coverKey)
    })
    const availableAdditionalMembers = computed(() => candidates.value.filter(u => {
      return getCompatibleRolesForAddMember(u.identity).some(role => role !== 'cover' && role !== 'gallery')
        && u.key !== mainRef.value
    }))
    function additionalRoles(candidate: Candidate): string[] {
      return getCompatibleRolesForAddMember(candidate.identity).filter(role => role !== 'cover' && role !== 'gallery')
    }
    function defaultAdditionalRole(candidate: Candidate): string {
      const roles = additionalRoles(candidate)
      return roles.includes('attachment') ? 'attachment' : (roles[0] || '')
    }
    function selectedAdditionalRole(candidate: Candidate): string {
      const roles = additionalRoles(candidate)
      const selected = additionalRoleByKey.value[candidate.key]
      return selected && roles.includes(selected) ? selected : defaultAdditionalRole(candidate)
    }
    function eventValue(event: Event): string {
      return (event.target as HTMLSelectElement | null)?.value || ''
    }
    function setAdditionalRole(key: string, role: string) {
      const candidate = availableAdditionalMembers.value.find(item => item.key === key)
      if (!candidate || !additionalRoles(candidate).includes(role)) return
      additionalRoleByKey.value = { ...additionalRoleByKey.value, [key]: role }
    }
    const currentValidMembers = computed(() => {
      const candidateByKey = new Map(candidates.value.map(candidate => [candidate.key, candidate]))
      const seen = new Set<string>()
      const result: Array<{ resourceType: string; resourceId: string; role: string }> = []
      const add = (key: string, role: string, allowed: (candidate: Candidate) => boolean) => {
        const candidate = candidateByKey.get(key)
        if (!candidate || seen.has(candidate.key) || !allowed(candidate)) return
        seen.add(candidate.key)
        result.push({ resourceType: candidate.identity, resourceId: candidate.resourceId, role })
      }
      add(mainRef.value, 'main', candidate => candidate.identity === mainResourceIdentity.value)
      add(coverRef.value, 'cover', candidate => availableCovers.value.some(item => item.key === candidate.key))
      for (const key of galleryRefs.value) {
        add(key, 'gallery', candidate => availableGallery.value.some(item => item.key === candidate.key))
      }
      for (const key of additionalRefs.value) {
        const candidate = candidateByKey.get(key)
        if (!candidate || !availableAdditionalMembers.value.some(item => item.key === key)) continue
        const role = selectedAdditionalRole(candidate)
        if (!role || !additionalRoles(candidate).includes(role)) continue
        add(key, role, item => additionalRoles(item).includes(role))
      }
      return result
    })
    const selectedMemberCount = computed(() => currentValidMembers.value.length)
    const additionalOptionsAvailable = computed(() => availableCovers.value.length > 0 || availableGallery.value.length > 0 || availableAdditionalMembers.value.length > 0)
    const canCreate = computed(() => currentValidMembers.value.some(member => member.role === 'main') && selectedMemberCount.value >= 2 && !submitting.value && !props.loading)
    watch(() => props.visible, (v) => { if (v) { mainRef.value = ''; coverRef.value = ''; galleryRefs.value = []; additionalRefs.value = []; additionalRoleByKey.value = {}; error.value = '' } })
    // When cover changes, deselect the same image from gallery if already checked
    watch(coverRef, (newCover) => {
      if (newCover && galleryRefs.value.includes(newCover)) {
        galleryRefs.value = galleryRefs.value.filter(g => g !== newCover)
      }
    })
    async function doCreate() {
      if (!canCreate.value) return; submitting.value = true; error.value = ''
      // Use the same current-candidate projection as the availability and button guard.
      const members = currentValidMembers.value
      if (members.length < 2) { error.value = t('common.mediaGroups.minimumMembersHint'); submitting.value = false; return }
      try {
        const r = await props.createGroup(props.pageId, members)
        if (r && r.ok) { emit('created', r.data); emit('close') }
        else { error.value = (r && r.message) || r?.code || t('common.mediaGroups.genericError') }
      } catch (_) { error.value = t('common.mediaGroups.genericError') }
      finally { submitting.value = false }
    }
    function loadMore() { emit('load-more') }
    function close() { emit('close') }
    return { t, resourceLabel, mainRef, coverRef, galleryRefs, additionalRefs, submitting, error, availableMainResources, availableCovers, availableGallery, availableAdditionalMembers, additionalRoles, selectedAdditionalRole, setAdditionalRole, eventValue, selectedMemberCount, additionalOptionsAvailable, canCreate, doCreate, loadMore, close }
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
.grm-member-requirement { margin: 0; font-size: 12px; line-height: 1.5; }
.grm-gallery-list, .grm-additional-list { display: flex; flex-direction: column; gap: 6px; max-height: 160px; overflow-y: auto; }
.grm-additional-option { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 12px; }
.grm-role-select { max-width: 150px; padding: 4px 8px; }
.grm-checkbox { display: flex; align-items: center; gap: 6px; font-size: 12px; cursor: pointer; }
.grm-select:focus-visible, .grm-btn:focus-visible, .grm-dialog-close:focus-visible, .grm-checkbox input:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.grm-checkbox input { accent-color: var(--color-primary); }
</style>
