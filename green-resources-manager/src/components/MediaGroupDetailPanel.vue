<template>
  <div v-if="visible" class="mgdp-overlay" @mousedown="close"><div class="mgdp-content" @mousedown.stop>
    <div class="mgdp-header">
      <h2>{{ group?.displayName || group?.canonicalGroupKey || '' }}</h2>
      <button class="mgdp-close" @click="close" :aria-label="$t('common.close')"><AppIcon name="close" decorative size="16" /></button>
    </div>
    <div v-if="group" class="mgdp-body">
      <div v-if="!group.hasMain" class="mgdp-warning">{{ t('mediaGroups.mainMissingHint') }}</div>
      <div v-for="roleGroup in roleGroups" :key="roleGroup.key" class="mgdp-role-section">
        <h4 class="mgdp-role-title">{{ t('mediaGroups.' + roleGroup.label) }} ({{ roleGroup.members.length }})</h4>
        <div v-for="m in roleGroup.members" :key="m.id" class="mgdp-member">
          <span class="mgdp-member-type">{{ m.resourceType }}</span>
          <span class="mgdp-member-id">{{ m.resourceId }}</span>
          <span v-if="roleGroup.key !== 'main'" class="mgdp-member-actions">
            <button v-if="roleGroup.key !== 'main'" class="mgdp-btn-sm" @click="$emit('remove-member', m.id)">{{ t('mediaGroups.removeMember') }}</button>
          </span>
        </div>
      </div>
    </div>
    <div class="mgdp-footer">
      <button class="mgdp-btn" @click="$emit('change-main')" :disabled="!group?.hasMain">{{ t('mediaGroups.changeMain') }}</button>
      <button class="mgdp-btn" @click="$emit('add-member')">{{ t('mediaGroups.addMember') }}</button>
      <button class="mgdp-btn mgdp-btn-danger" @click="$emit('dissolve')">{{ t('mediaGroups.dissolve') }}</button>
    </div>
  </div></div>
</template>

<script lang="ts">
import { defineComponent, computed, type PropType } from 'vue'
import AppIcon from './common/AppIcon.vue'
import i18n from '../locales'
import type { MediaGroupData, MediaGroupMemberData } from '../types/MediaGroup'

const ROLE_ORDER = ['main','cover','alternateVideo','gallery','subtitle','audioTrack','attachment']
const ROLE_LABELS: Record<string, string> = {
  main: 'mainResource', cover: 'cover', alternateVideo: 'alternateVideo',
  gallery: 'gallery', subtitle: 'subtitle', audioTrack: 'audioTrack', attachment: 'attachment',
}

export default defineComponent({
  name: 'MediaGroupDetailPanel',
  components: { AppIcon },
  props: { visible: { type: Boolean, default: false }, group: { type: Object as PropType<MediaGroupData | null>, default: null } },
  emits: ['close', 'change-main', 'add-member', 'remove-member', 'dissolve'],
  setup(props, { emit }) {
    const t = i18n.global.t as (key: string) => string
    const roleGroups = computed(() => {
      if (!props.group) return []
      const map = new Map<string, MediaGroupMemberData[]>()
      for (const m of props.group.members) { if (!map.has(m.role)) map.set(m.role, []); map.get(m.role)!.push(m) }
      return ROLE_ORDER.filter(r => map.has(r)).map(r => ({ key: r, label: ROLE_LABELS[r] || r, members: map.get(r)! }))
    })
    function close() { emit('close') }
    return { t, roleGroups, close }
  },
})
</script>

<style scoped>
.mgdp-overlay { position: fixed; inset: 0; z-index: 3000; display: flex; align-items: stretch; justify-content: flex-end; background: rgba(0,0,0,.35); }
.mgdp-content { width: min(460px, 92vw); max-height: 100vh; overflow-y: auto; display: flex; flex-direction: column; background: var(--card-bg, #fff); color: var(--text-color, #1f2937); box-shadow: -4px 0 24px rgba(0,0,0,.15); }
.mgdp-header { display: flex; align-items: center; justify-content: space-between; padding: 16px 20px; border-bottom: 1px solid rgba(128,128,128,.2); position: sticky; top: 0; background: inherit; z-index: 1; }
.mgdp-header h2 { margin: 0; font-size: 18px; font-weight: 700; }
.mgdp-close { border: none; background: transparent; cursor: pointer; font-size: 18px; padding: 4px 8px; }
.mgdp-body { padding: 16px 20px; display: flex; flex-direction: column; gap: 16px; flex: 1; }
.mgdp-warning { padding: 10px 14px; border-radius: 8px; background: rgba(239,68,68,.1); color: #b91c1c; font-size: 13px; }
.mgdp-role-section { display: flex; flex-direction: column; gap: 6px; }
.mgdp-role-title { margin: 0; font-size: 13px; font-weight: 600; opacity: .75; text-transform: capitalize; }
.mgdp-member { display: flex; align-items: center; gap: 10px; padding: 6px 10px; border-radius: 6px; background: rgba(128,128,128,.05); font-size: 12px; }
.mgdp-member-type { opacity: .55; min-width: 60px; }
.mgdp-member-id { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mgdp-member-actions { display: flex; gap: 4px; }
.mgdp-btn-sm { padding: 2px 8px; font-size: 11px; border: 1px solid rgba(128,128,128,.3); border-radius: 4px; background: transparent; cursor: pointer; }
.mgdp-footer { display: flex; gap: 10px; padding: 14px 20px; border-top: 1px solid rgba(128,128,128,.2); position: sticky; bottom: 0; background: inherit; }
.mgdp-btn { padding: 6px 16px; border: 1px solid rgba(128,128,128,.35); border-radius: 6px; background: transparent; cursor: pointer; font-size: 12px; }
.mgdp-btn-danger { border-color: rgba(239,68,68,.5); color: #b91c1c; }
.mgdp-btn:disabled { opacity: .5; cursor: not-allowed; }
</style>
