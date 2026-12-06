<template>
  <div class="batch-import-grouping">
    <!-- 识别并分组开关 -->
    <label class="batch-import__group-label batch-import-grouping__toggle">
      <input type="checkbox" :checked="enabled" @change="onToggle()" :disabled="disabled || !groupingAvailable" :aria-busy="groupingScanPending" />
      <span>{{ t('common.mediaGroups.recognizeAndGroup') }}</span>
    </label>

    <!-- 分组扫描错误（真实，来自协调器 groupDraft 扫描；含容量满提示，不冒充空态/不支持/扫描失败） -->
    <div v-if="enabled && groupingError" class="batch-import-grouping__error" role="alert">
      <span class="batch-import-grouping__error-text">{{ groupingError }}</span>
    </div>

    <template v-else-if="enabled">
      <div v-if="groupingScanPending" class="batch-import-grouping__pending" role="status" aria-live="polite">
        {{ t('common.mediaGroups.scanning') }}
      </div>

      <!-- 真实空态：无候选媒体组 -->
      <div v-else-if="groups.length === 0" class="batch-import-grouping__empty">
        {{ t('common.mediaGroups.noCandidates') }}
      </div>

      <!-- 候选组（来自 coordinator.groupDraft.groups） -->
      <div v-else class="batch-import-grouping__panel">
        <CandidateGroupPanel
          :groups="groups"
          :selected-map="selectedMap"
          :overridden-roles="overriddenRoles"
          @toggle-member="onToggleMember"
          @change-role="onChangeRole"
        />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import CandidateGroupPanel from '../CandidateGroupPanel.vue'
import { useBatchImportCoordinator } from '../../composables/useBatchImportCoordinator'
import type { GroupCandidateData, CandidateMemberData } from '../../types/MediaGroup'
import type { ConfirmDraftGroup, ConfirmDraftRole } from '../../types/batch-import'

const props = defineProps<{
  disabled?: boolean
}>()

const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const coordinator = useBatchImportCoordinator()

const groups = computed<GroupCandidateData[]>(() => coordinator.state.groupDraft?.groups || [])
const enabled = computed<boolean>(() => coordinator.state.groupingEnabled)
const groupingAvailable = computed<boolean>(() => coordinator.state.groupingAvailable)
const groupingScanPending = computed<boolean>(() => coordinator.state.groupingScanPending)
const groupingError = computed<string>(() => coordinator.state.groupingError || '')

// 用户选择 / 角色覆盖（仅用于渲染；确认结果即时回传 coordinator）
const selectedMap = ref<Record<string, boolean>>({})
const overriddenRoles = ref<Record<string, string>>({})

const DRAFT_ROLES: readonly ConfirmDraftRole[] = ['main', 'cover', 'alternateVideo', 'gallery', 'subtitle', 'audioTrack', 'attachment']
const DRAFT_ROLE_SET = new Set<string>(DRAFT_ROLES)
function toRole(raw: string | undefined): ConfirmDraftRole | undefined {
  if (!raw || !DRAFT_ROLE_SET.has(raw)) return undefined
  return DRAFT_ROLES.find((r) => r === raw)
}

function mgKey(gid: string, cid: string) { return `${gid}::${cid}` }

function initSelection() {
  const sel: Record<string, boolean> = {}
  for (const g of groups.value) {
    for (const m of g.members) {
      sel[mgKey(g.groupCandidateId, m.candidateId)] = !m.alreadyGrouped && !m.ambiguous && m.roleConfidence >= 0.5
    }
  }
  selectedMap.value = sel
}

function buildConfirm(): ConfirmDraftGroup[] {
  const out: ConfirmDraftGroup[] = []
  for (const g of groups.value) {
    const members = g.members
      .filter((m) => selectedMap.value[mgKey(g.groupCandidateId, m.candidateId)])
      .map((m) => ({ candidateId: m.candidateId, role: toRole(overriddenRoles.value[mgKey(g.groupCandidateId, m.candidateId)] || m.suggestedRole) }))
      .filter((m): m is { candidateId: string; role: ConfirmDraftRole } => !!m.role)
    if (members.length >= 2) {
      out.push({ groupCandidateId: g.groupCandidateId, displayName: g.displayName, members })
    }
  }
  return out
}

function syncConfirm() { coordinator.setDraftConfirm(enabled.value ? buildConfirm() : []) }

function onToggle() {
  const next = !enabled.value
  coordinator.setGroupingEnabled(next)
  if (next) initSelection()
  syncConfirm()
}

function onToggleMember(gid: string, cid: string, checked: boolean) {
  selectedMap.value = { ...selectedMap.value, [mgKey(gid, cid)]: checked }
  syncConfirm()
}

function onChangeRole(gid: string, cid: string, role: string) {
  overriddenRoles.value = { ...overriddenRoles.value, [mgKey(gid, cid)]: role }
  syncConfirm()
}

// groups 变化或启用时重置选择
watch(
  () => groups.value,
  () => { if (enabled.value) initSelection(); syncConfirm() },
)
watch(() => enabled.value, (v) => { if (v) initSelection(); if (!v) coordinator.setDraftConfirm([]); syncConfirm() })
</script>

<style scoped lang="scss">
.batch-import-grouping {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md, 12px);
}

.batch-import-grouping__toggle {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
}

.batch-import-grouping__error {
  display: flex;
  align-items: center;
  gap: var(--spacing-md, 12px);
  padding: var(--spacing-sm, 8px) var(--spacing-md, 12px);
  border: 1px solid rgba(239, 68, 68, 0.3);
  border-radius: var(--radius-md, 8px);
  background: rgba(239, 68, 68, 0.06);
}

.batch-import-grouping__error-text {
  flex: 1;
  color: var(--text-primary);
  font-size: var(--font-size-sm);
}

.batch-import-grouping__pending {
  padding: var(--spacing-sm, 8px) var(--spacing-md, 12px);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.batch-import-grouping__empty {
  padding: var(--spacing-md, 12px);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  border: 1px dashed var(--border-color);
  border-radius: var(--radius-md, 8px);
  text-align: center;
}

.batch-import-grouping__panel {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md, 12px);
}
</style>
