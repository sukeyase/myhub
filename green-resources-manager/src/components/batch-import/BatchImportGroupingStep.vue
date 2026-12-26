<template>
  <div class="batch-import-grouping">
    <section v-if="mixedPackagingAvailable" class="batch-import-grouping__packages">
      <h4 class="batch-import-grouping__package-heading">{{ t('common.batchImport.smartPackages') }}</h4>
      <label class="batch-import__group-label batch-import-grouping__toggle">
        <input
          type="checkbox"
          :checked="mixedPackagingEnabled"
          :disabled="disabled"
          @change="onMixedPackagingToggle"
        />
        <span>{{ t('common.batchImport.smartPackagesAutomatic') }}</span>
      </label>
      <label v-if="mixedPackagingEnabled && hasSameKindPackages" class="batch-import__group-label batch-import-grouping__toggle">
        <input
          type="checkbox"
          :checked="forceSameKindPackaging"
          :disabled="disabled"
          @change="onForceSameKindToggle"
        />
        <span>{{ t('common.batchImport.smartPackagesForceSameKind') }}</span>
      </label>

      <div v-if="mixedPackagingEnabled" class="batch-import-grouping__package-list">
        <article v-for="pkg in mixedPackages" :key="pkg.packageId" class="batch-import-grouping__package-card">
          <div class="batch-import-grouping__package-card-header">
            <label class="batch-import__group-label">
              <input
                type="checkbox"
                :checked="planFor(pkg.packageId)?.enabled || false"
                :disabled="disabled || !packageAvailable(pkg)"
                @change="onPackageToggle(pkg.packageId)"
              />
              <span>{{ pkg.relativePath || pkg.suggestedTitle }}</span>
            </label>
            <span class="batch-import-grouping__package-counts">{{ packageCountLabel(pkg) }}</span>
          </div>
          <p v-if="!packageAvailable(pkg)" class="batch-import-grouping__package-note">
            {{ t('common.batchImport.smartPackagesSameKindHint') }}
          </p>
          <div v-if="planFor(pkg.packageId)?.enabled" class="batch-import-grouping__package-fields">
            <label :class="{ 'batch-import-grouping__display-name-field': streamlined }">
              <span>{{ t('common.batchImport.smartPackagesDisplayName') }}</span>
              <input
                class="batch-import-grouping__package-display-name"
                :value="planFor(pkg.packageId)?.displayName || ''"
                maxlength="480"
                :disabled="disabled"
                @input="updatePlan(pkg.packageId, 'displayName', $event)"
              />
              <small>{{ codePointLength(planFor(pkg.packageId)?.displayName || '') }}/240</small>
              <small v-if="!String(planFor(pkg.packageId)?.displayName || '').trim()" class="batch-import-grouping__package-error" role="alert">
                {{ t('common.batchImport.smartPackagesDisplayNameRequired') }}
              </small>
              <small v-else-if="codePointLength(planFor(pkg.packageId)?.displayName || '') > 240" class="batch-import-grouping__package-error" role="alert">
                {{ t('common.batchImport.smartPackagesDisplayNameTooLong') }}
              </small>
              <small>{{ t('common.batchImport.smartPackagesDisplayNameHint') }}</small>
            </label>
            <label>
              <span>{{ t('common.batchImport.smartPackagesTitle') }}</span>
              <input class="batch-import-grouping__package-title" :value="planFor(pkg.packageId)?.title" maxlength="480" :disabled="disabled" @input="updatePlan(pkg.packageId, 'title', $event)" />
              <small>{{ codePointLength(planFor(pkg.packageId)?.title || '') }}/240</small>
            </label>
            <label>
              <span>{{ t('common.batchImport.smartPackagesCreator') }}</span>
              <input :value="planFor(pkg.packageId)?.creatorName" maxlength="160" :disabled="disabled"
                :list="streamlined && creatorSuggestions?.length ? 'batch-import-creator-suggestions' : undefined"
                @input="updatePlan(pkg.packageId, 'creatorName', $event)" />
              <small>{{ codePointLength(planFor(pkg.packageId)?.creatorName || '') }}/80</small>
            </label>
            <div v-if="pkg.albumEligible" class="batch-import-grouping__package-inline">
              <label :for="staticModeId + '-' + pkg.packageId">{{ t('common.batchImport.smartPackagesStaticMode') }}</label>
              <AppSelect
                class="batch-import-grouping__static-select"
                :id="staticModeId + '-' + pkg.packageId"
                :model-value="planFor(pkg.packageId)?.staticMode ?? 'album'"
                :options="staticModeOptions"
                :disabled="disabled"
                size="sm"
                @update:model-value="updateStaticMode(pkg.packageId, $event)"
              />
            </div>
            <label v-if="!streamlined" class="batch-import__group-label">
              <input
                type="checkbox"
                :checked="planFor(pkg.packageId)?.createOrLinkCategory || false"
                :disabled="disabled || !planFor(pkg.packageId)?.creatorName.trim() || codePointLength(planFor(pkg.packageId)?.creatorName || '') > 50"
                @change="toggleCreatorCategory(pkg.packageId)"
              />
              <span>{{ t('common.batchImport.smartPackagesCreatorCategory') }}</span>
            </label>
            <small v-if="codePointLength(planFor(pkg.packageId)?.creatorName || '') > 50" class="batch-import-grouping__package-error">
              {{ t('common.batchImport.smartPackagesCategoryTooLong') }}
            </small>
          </div>
        </article>
      </div>
      <datalist v-if="streamlined && creatorSuggestions?.length" id="batch-import-creator-suggestions">
        <option v-for="name in creatorSuggestions" :key="name" :value="name" />
      </datalist>
    </section>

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
        <p v-if="groups.some(group => group.members.some(member => member.contentRating === 'unknown'))" role="status">
          {{ t('common.batchImport.pendingGroupSourceReview') }}
        </p>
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
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AppSelect from '../common/AppSelect.vue'
import CandidateGroupPanel from '../CandidateGroupPanel.vue'
import { useBatchImportCoordinator } from '../../composables/useBatchImportCoordinator'
import type { GroupCandidateData, CandidateMemberData } from '../../types/MediaGroup'
import type { ConfirmDraftGroup, ConfirmDraftRole } from '../../types/batch-import'

const props = defineProps<{
  disabled?: boolean
  streamlined?: boolean
  creatorSuggestions?: string[]
}>()

const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const coordinator = useBatchImportCoordinator()
const staticModeId = useId()
const staticModeOptions = computed(() => [
  { value: 'album', label: t('common.batchImport.smartPackagesAlbum') },
  { value: 'singles', label: t('common.batchImport.smartPackagesSingles') },
])

const groups = computed<GroupCandidateData[]>(() => coordinator.state.groupDraft?.groups || [])
const enabled = computed<boolean>(() => coordinator.state.groupingEnabled)
const groupingAvailable = computed<boolean>(() => coordinator.state.groupingAvailable)
const groupingScanPending = computed<boolean>(() => coordinator.state.groupingScanPending)
const groupingError = computed<string>(() => coordinator.state.groupingError || '')
const mixedPackagingAvailable = computed(() => coordinator.state.mixedPackagingAvailable)
const mixedPackagingEnabled = computed(() => coordinator.state.mixedPackagingEnabled)
const forceSameKindPackaging = computed(() => coordinator.state.forceSameKindPackaging)
const mixedPackages = computed(() => coordinator.state.mixedPackageManifest?.packages || [])
const hasSameKindPackages = computed(() => mixedPackages.value.some(pkg => pkg.sameKindEligible && !pkg.autoEligible))

function planFor(packageId: string) {
  return coordinator.state.mixedPackagePlans.find(plan => plan.packageId === packageId)
}

function packageAvailable(pkg: (typeof mixedPackages.value)[number]): boolean {
  return pkg.autoEligible || (forceSameKindPackaging.value && pkg.sameKindEligible)
}

function packageCountLabel(pkg: (typeof mixedPackages.value)[number]): string {
  return `${t('common.batchImport.smartPackagesStill', { count: pkg.counts.still })} · ${t('common.batchImport.smartPackagesGif', { count: pkg.counts.gif })} · ${t('common.batchImport.smartPackagesVideo', { count: pkg.counts.video })}`
}

function codePointLength(value: string): number { return Array.from(value).length }

function onMixedPackagingToggle(event: Event) {
  coordinator.setMixedPackagingEnabled((event.target as HTMLInputElement).checked)
}

function onForceSameKindToggle(event: Event) {
  coordinator.setForceSameKindPackaging((event.target as HTMLInputElement).checked)
}

function onPackageToggle(packageId: string) {
  coordinator.setMixedPackageSelection(packageId, !planFor(packageId)?.enabled)
}

function updatePlan(packageId: string, key: 'displayName' | 'title' | 'creatorName', event: Event) {
  coordinator.updateMixedPackagePlan(packageId, { [key]: (event.target as HTMLInputElement).value })
}

function updateStaticMode(packageId: string, staticMode: string) {
  if (staticMode === 'album' || staticMode === 'singles') {
    coordinator.updateMixedPackagePlan(packageId, { staticMode })
  }
}

function toggleCreatorCategory(packageId: string) {
  const plan = planFor(packageId)
  if (plan) coordinator.updateMixedPackagePlan(packageId, { createOrLinkCategory: !plan.createOrLinkCategory })
}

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
      sel[mgKey(g.groupCandidateId, m.candidateId)] = m.contentRating !== 'unknown' && !m.alreadyGrouped && !m.ambiguous && m.roleConfidence >= 0.5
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

.batch-import-grouping__packages {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm, 8px);
  padding-bottom: var(--spacing-md, 12px);
  border-bottom: 1px solid var(--border-color);
}

.batch-import-grouping__package-heading {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-sm);
}

.batch-import-grouping__package-list {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm, 8px);
  max-height: 340px;
  overflow-y: auto;
}

.batch-import-grouping__package-card {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm, 8px);
  padding: var(--spacing-sm, 8px);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md, 8px);
}

.batch-import-grouping__package-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-sm, 8px);
}

.batch-import-grouping__package-counts,
.batch-import-grouping__package-note {
  color: var(--text-secondary);
  font-size: var(--font-size-xs, 12px);
}

.batch-import-grouping__package-note { margin: 0; }

.batch-import-grouping__package-fields {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs, 4px);
}

.batch-import-grouping__package-fields > label:not(.batch-import__group-label):not(.batch-import-grouping__display-name-field),
.batch-import-grouping__package-inline {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm, 8px);
  color: var(--text-secondary);
  font-size: var(--font-size-xs, 12px);
}

.batch-import-grouping__package-inline :deep(.fun-select.batch-import-grouping__static-select) {
  flex: 1 1 0;
  width: auto;
  min-width: 0;
}

.batch-import-grouping__package-fields small {
  color: var(--text-secondary);
  font-size: var(--font-size-xs, 12px);
}

.batch-import-grouping__package-fields > .batch-import-grouping__display-name-field {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--spacing-xs, 4px) var(--spacing-sm, 8px);
  align-items: center;
  color: var(--text-secondary);
  font-size: var(--font-size-xs, 12px);
}

.batch-import-grouping__display-name-field > :first-child,
.batch-import-grouping__display-name-field > small:nth-child(n+4) {
  grid-column: 1 / -1;
  overflow-wrap: anywhere;
}

.batch-import-grouping__display-name-field > input {
  width: 100%;
  box-sizing: border-box;
}

.batch-import-grouping__package-error { color: var(--status-danger, #b91c1c) !important; }

.batch-import-grouping__package-fields input:not([type=checkbox]) {
  flex: 1;
  min-width: 0;
  padding: var(--spacing-xs, 4px) var(--spacing-sm, 8px);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm, 4px);
  color: var(--text-primary);
  background: var(--bg-secondary);
}
</style>
