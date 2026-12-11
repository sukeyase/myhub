<template>
  <div class="candidate-group-panel">
    <div v-if="!groups.length" class="cgp-empty">{{ t('common.mediaGroups.noCandidates') }}</div>
    <div v-for="g in groups" :key="g.groupCandidateId" class="cgp-group">
      <div class="cgp-group-header">
        <span class="cgp-group-name">{{ g.displayName }}</span>
        <span class="cgp-confidence" :class="'cgp-conf-' + g.confidenceLevel">
          {{ t('common.mediaGroups.confidence.' + g.confidenceLevel) }}
        </span>
        <span class="cgp-count">{{ g.members.length }}</span>
      </div>
      <div class="cgp-members">
        <div
          v-for="m in g.members"
          :key="m.candidateId"
          class="cgp-member"
          :class="{
            'cgp-ambiguous': m.ambiguous,
            'cgp-already-grouped': m.alreadyGrouped,
            'cgp-imported': m.alreadyImported && !m.alreadyGrouped,
          }"
        >
          <label class="cgp-member-label" :class="{ disabled: m.alreadyGrouped }">
            <input
              type="checkbox"
              :checked="isSelected(g.groupCandidateId, m.candidateId)"
              :disabled="m.alreadyGrouped"
              @change="emitToggle(g.groupCandidateId, m.candidateId, ($event.target as HTMLInputElement).checked)"
            >
            <span class="cgp-member-path">{{ m.relativeDisplayPath }}</span>
            <span v-if="m.alreadyImported && !m.alreadyGrouped" class="cgp-tag cgp-imported-tag">{{ t('common.mediaGroups.alreadyImported') }}</span>
            <span v-if="m.alreadyGrouped" class="cgp-tag cgp-grouped-tag">{{ t('common.mediaGroups.alreadyGrouped') }}</span>
            <span v-if="m.ambiguous" class="cgp-tag cgp-ambiguous-tag">{{ t('common.mediaGroups.ambiguous') }}</span>
          </label>
          <AppSelect
            v-if="!m.alreadyGrouped && isSelected(g.groupCandidateId, m.candidateId)"
            class="cgp-role-select"
            :aria-label="t('common.mediaGroups.memberRole') + ': ' + m.relativeDisplayPath"
            :model-value="getRole(g.groupCandidateId, m.candidateId) || m.suggestedRole"
            :options="roleOptionsFor(m)"
            size="sm"
            @update:model-value="emitRoleChange(g.groupCandidateId, m, $event)"
          />
          <span v-else class="cgp-suggested-role">{{ t('common.mediaGroups.' + roleKey(m.suggestedRole)) }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent, type PropType } from 'vue'
import AppSelect from './common/AppSelect.vue'
import i18n from '../locales'
import type { GroupCandidateData, CandidateMemberData } from '../types/MediaGroup'

const ROLE_KEY_MAP: Record<string, string> = {
  main: 'mainResource', cover: 'cover', alternateVideo: 'alternateVideo',
  gallery: 'gallery', subtitle: 'subtitle', audioTrack: 'audioTrack', attachment: 'attachment',
}

// Role compatibility matrix matching backend constraints
function compatibleRoles(m: CandidateMemberData): string[] {
  const ext = (m.extension || '').toLowerCase()
  const role = m.suggestedRole
  // video extensions → main / alternateVideo
  if (['.mp4','.mkv','.avi','.mov','.wmv','.flv','.webm','.m4v','.ts','.rmvb','.mpg','.mpeg'].includes(ext)) {
    return ['main','alternateVideo']
  }
  // image extensions → cover / gallery
  if (['.jpg','.jpeg','.png','.gif','.webp','.bmp','.tiff','.tif'].includes(ext)) {
    return ['cover','gallery']
  }
  // subtitle → subtitle
  if (['.srt','.ass','.ssa','.sub','.vtt','.idx'].includes(ext)) {
    return ['subtitle']
  }
  // audio → audioTrack
  if (['.mp3','.aac','.flac','.wav','.ogg','.m4a','.wma','.opus','.ac3','.dts'].includes(ext)) {
    return ['audioTrack']
  }
  // document/other → attachment
  if (['.pdf','.txt','.nfo','.md'].includes(ext)) {
    return ['attachment']
  }
  // fallback based on suggestedRole
  if (role === 'main' || role === 'alternateVideo') return ['main','alternateVideo']
  if (role === 'cover' || role === 'gallery') return ['cover','gallery']
  if (role === 'subtitle') return ['subtitle']
  if (role === 'audioTrack') return ['audioTrack']
  if (role === 'attachment') return ['attachment']
  return ['gallery']
}

export default defineComponent({
  name: 'CandidateGroupPanel',
  components: { AppSelect },
  props: {
    groups: { type: Array as PropType<GroupCandidateData[]>, default: () => [] },
    selectedMap: { type: Object as PropType<Record<string, boolean>>, default: () => ({}) },
    overriddenRoles: { type: Object as PropType<Record<string, string>>, default: () => ({}) },
  },
  emits: ['toggle-member', 'change-role'],
  setup(props, { emit }) {
    const t = i18n.global.t as (key: string, values?: Record<string, unknown>) => string

    function isSelected(gid: string, cid: string): boolean {
      return !!(props.selectedMap || {})[`${gid}::${cid}`]
    }
    function getRole(gid: string, cid: string): string | null {
      return (props.overriddenRoles || {})[`${gid}::${cid}`] || null
    }
    function roleKey(r: string): string { return ROLE_KEY_MAP[r] || r }
    function roleOptionsFor(member: CandidateMemberData) {
      return compatibleRoles(member).map(role => ({ value: role, label: t('common.mediaGroups.' + roleKey(role)) }))
    }
    function emitToggle(gid: string, cid: string, checked: boolean) { emit('toggle-member', gid, cid, checked) }
    function emitRoleChange(groupId: string, member: CandidateMemberData, role: string) {
      if (compatibleRoles(member).includes(role)) emit('change-role', groupId, member.candidateId, role)
    }

    return { t, isSelected, getRole, roleKey, roleOptionsFor, emitToggle, emitRoleChange }
  },
})
</script>

<style scoped>
.candidate-group-panel { display: flex; flex-direction: column; gap: 14px; }
.cgp-empty { text-align: center; padding: 24px; opacity: .6; }
.cgp-group { border: 1px solid var(--border-color, #e2e8f0); border-radius: 8px; overflow: hidden; }
.cgp-group-header { display: flex; align-items: center; gap: 8px; padding: 8px 12px; background: var(--surface-alt, #f8fafc); font-weight: 600; font-size: 13px; }
.cgp-confidence { font-size: 11px; padding: 1px 8px; border-radius: 8px; font-weight: 500; }
.cgp-conf-high { background: rgba(34,197,94,.15); color: #15803d; }
.cgp-conf-medium { background: rgba(234,179,8,.15); color: #a16207; }
.cgp-conf-low { background: rgba(239,68,68,.12); color: #b91c1c; }
.cgp-count { margin-left: auto; font-size: 11px; opacity: .65; }
.cgp-members { display: flex; flex-direction: column; }
.cgp-member { display: flex; flex-wrap: wrap; align-items: center; padding: 6px 12px; border-top: 1px solid rgba(128,128,128,.1); gap: 8px; }
.cgp-member.cgp-ambiguous { background: rgba(234,179,8,.05); }
.cgp-member.cgp-already-grouped { opacity: .55; }
.cgp-member-label { display: flex; align-items: center; gap: 6px; flex: 1 1 7rem; min-width: 0; cursor: pointer; }
.cgp-member-label.disabled { cursor: not-allowed; }
.cgp-member-path { font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cgp-tag { font-size: 10px; padding: 1px 6px; border-radius: 6px; white-space: nowrap; }
.cgp-imported-tag { background: rgba(59,130,246,.12); color: #1d4ed8; }
.cgp-grouped-tag { background: rgba(128,128,128,.12); }
.cgp-ambiguous-tag { background: rgba(234,179,8,.15); color: #92400e; }
.cgp-member :deep(.fun-select.cgp-role-select) {
  flex: 0 1 auto;
  width: auto;
  max-width: min(100%, 10rem);
}
.cgp-suggested-role { font-size: 11px; opacity: .55; }
</style>
