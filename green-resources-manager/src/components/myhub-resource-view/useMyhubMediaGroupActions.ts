import { computed, type ComputedRef, type Ref } from 'vue'
import notify from '../../utils/NotificationService'
import { getCompatibleRolesForAddMember, normalizeMediaResourceIdentity } from '../../utils/mediaResourceIdentity'
import type { MediaGroupData } from '../../types/MediaGroup'
import { useMediaGroups } from '../../composables/useMediaGroups'
import { errorMessageOrFallback } from './errorMessage'

type MediaGroupMember = MediaGroupData['members'][number]

type MediaGroupActionDependencies = {
  mg: ReturnType<typeof useMediaGroups>
  currentPageId: ComputedRef<string>
  selectedGroup: Ref<MediaGroupData | null>
  groupMutating: Ref<boolean>
  changeMainSelected: Ref<string>
  addMemberSelected: Ref<string>
  addMemberRole: Ref<string>
  addMemberCanConfirm: ComputedRef<boolean>
  showGroupChangeMainPicker: Ref<boolean>
  showGroupAddMemberPicker: Ref<boolean>
  showGroupMergeDialog: Ref<boolean>
  showGroupSplitDialog: Ref<boolean>
  showGroupDetailPanel: Ref<boolean>
  mergeSourceGroups: Ref<MediaGroupData[]>
  mergeOffset: Ref<number>
  mergeHasMore: Ref<boolean>
  mergeLoading: Ref<boolean>
  t: (key: string) => string
}

const MERGE_LIMIT = 200

export function useMyhubMediaGroupActions(deps: MediaGroupActionDependencies) {
  const {
    mg, currentPageId, selectedGroup, groupMutating, changeMainSelected,
    addMemberSelected, addMemberRole, addMemberCanConfirm,
    showGroupChangeMainPicker, showGroupAddMemberPicker, showGroupMergeDialog,
    showGroupSplitDialog, showGroupDetailPanel, mergeSourceGroups, mergeOffset,
    mergeHasMore, mergeLoading, t,
  } = deps

  const changeMainCandidates = computed(() => {
    const group = selectedGroup.value
    if (!group) return [] as MediaGroupMember[]
    const candidateResourceType = group.pageId === 'games'
      ? 'games'
      : group.pageId === 'novels' ? 'novel' : 'video'
    return group.members.filter(member =>
      member.resourceType === candidateResourceType && member.role !== 'main',
    )
  })

  const changeMainCanConfirm = computed(() => {
    if (!selectedGroup.value || !changeMainSelected.value || groupMutating.value) return false
    return changeMainCandidates.value.some(member => member.id === changeMainSelected.value)
  })

  async function handleGroupChangeMain() {
    if (!selectedGroup.value || groupMutating.value) return
    if (changeMainCandidates.value.length === 0) {
      notify.toast('warning', '', t('common.mediaGroups.noAlternateMainResource'))
      return
    }
    changeMainSelected.value = ''
    showGroupChangeMainPicker.value = true
  }

  async function handleGroupChangeMainConfirm() {
    if (!selectedGroup.value || !changeMainCanConfirm.value) return
    groupMutating.value = true
    try {
      const result = await mg.changeMain(selectedGroup.value.id, changeMainSelected.value, selectedGroup.value.version)
      if (!result.ok) {
        if (result.code === 'VERSION_CONFLICT') notify.toast('warning', '', t('common.mediaGroups.versionConflict'))
        else notify.toast('error', '', result.message || t('common.mediaGroups.genericError'))
        return
      }
      showGroupChangeMainPicker.value = false
      const group = await mg.fetchGroup(selectedGroup.value.id)
      if (group) selectedGroup.value = group
      mg.fetchGroups(currentPageId.value)
    } finally {
      groupMutating.value = false
    }
  }

  async function handleGroupAddMember() {
    if (!selectedGroup.value || groupMutating.value) return
    showGroupAddMemberPicker.value = true
    addMemberSelected.value = ''
    addMemberRole.value = 'cover'
    mg.refreshUngrouped(currentPageId.value)
  }

  async function handleGroupAddMemberConfirm() {
    if (!addMemberCanConfirm.value || !selectedGroup.value || !addMemberSelected.value || groupMutating.value) return
    const [resourceType, resourceId] = addMemberSelected.value.split('::')
    if (!resourceType || !resourceId) return
    const identity = normalizeMediaResourceIdentity(resourceType)
    if (!identity) return
    const roles = getCompatibleRolesForAddMember(identity)
    if (roles.length === 0 || !roles.includes(addMemberRole.value)) return

    groupMutating.value = true
    try {
      const result = await mg.addMember(
        selectedGroup.value.id,
        resourceType,
        resourceId,
        addMemberRole.value,
        selectedGroup.value.version,
      )
      if (!result.ok) {
        if (result.code === 'VERSION_CONFLICT') notify.toast('warning', '', t('common.mediaGroups.versionConflict'))
        else if (result.code === 'RESOURCE_ALREADY_GROUPED') notify.toast('warning', '', t('common.mediaGroups.alreadyGrouped'))
        else notify.toast('error', '', result.message || t('common.mediaGroups.genericError'))
        return
      }
      showGroupAddMemberPicker.value = false
      const group = await mg.fetchGroup(selectedGroup.value.id)
      if (group) selectedGroup.value = group
      mg.fetchGroups(currentPageId.value)
      mg.fetchUngrouped(currentPageId.value)
    } finally {
      groupMutating.value = false
    }
  }

  async function handleGroupRemoveMember(memberId: string) {
    if (!selectedGroup.value || groupMutating.value) return
    groupMutating.value = true
    try {
      const result = await mg.removeMember(selectedGroup.value.id, memberId, selectedGroup.value.version)
      if (!result.ok) {
        if (result.code === 'VERSION_CONFLICT') notify.toast('warning', '', t('common.mediaGroups.versionConflict'))
        else if (result.code === 'MAIN_CANNOT_BE_REMOVED') notify.toast('warning', '', t('common.mediaGroups.mainCannotBeRemoved'))
        else notify.toast('error', '', result.message || t('common.mediaGroups.genericError'))
        return
      }
      const group = await mg.fetchGroup(selectedGroup.value.id)
      if (group) selectedGroup.value = group
      mg.fetchGroups(currentPageId.value)
      mg.fetchUngrouped(currentPageId.value)
    } finally {
      groupMutating.value = false
    }
  }

  async function handleGroupMerge() {
    if (!selectedGroup.value || groupMutating.value) return
    mergeOffset.value = 0
    mergeSourceGroups.value = []
    showGroupMergeDialog.value = true
    await loadMergeCandidates()
  }

  async function loadMergeCandidates() {
    if (!selectedGroup.value || mergeLoading.value) return
    mergeLoading.value = true
    try {
      const api = (window as any).electronAPI
      if (!api) return
      const result = await api.mediaGroupList({
        pageId: selectedGroup.value.pageId,
        limit: MERGE_LIMIT,
        offset: mergeOffset.value,
      })
      if (result?.ok && Array.isArray(result.data)) {
        const existing = new Set(mergeSourceGroups.value.map(group => group.id))
        const newItems = result.data.filter((group: MediaGroupData) =>
          group.id !== selectedGroup.value!.id && !existing.has(group.id),
        ) as MediaGroupData[]
        mergeSourceGroups.value = [...mergeSourceGroups.value, ...newItems]
        mergeHasMore.value = result.data.length >= MERGE_LIMIT
        mergeOffset.value += result.data.length
      }
    } catch (_) {
      // The dialog remains open so the user can retry or cancel.
    } finally {
      mergeLoading.value = false
    }
  }

  function handleMergeLoadMore() { void loadMergeCandidates() }

  function roleKey(role: string): string {
    const keys: Record<string, string> = {
      main: 'mainResource', cover: 'cover', alternateVideo: 'alternateVideo', gallery: 'gallery',
      subtitle: 'subtitle', audioTrack: 'audioTrack', attachment: 'attachment',
    }
    return keys[role] || role
  }

  async function handleGroupMergeConfirm(payload: { sourceGroupIds: string[]; expectedVersions: Record<string, number> }) {
    if (!selectedGroup.value || groupMutating.value ||
        !payload || !Array.isArray(payload.sourceGroupIds) || payload.sourceGroupIds.length === 0) return
    groupMutating.value = true
    try {
      const result = await mg.mergeGroups(payload.sourceGroupIds, selectedGroup.value.id, payload.expectedVersions)
      if (!result.ok) {
        if (result.code === 'VERSION_CONFLICT') {
          notify.toast('warning', '', t('common.mediaGroups.versionConflict'))
          return
        }
        notify.toast('error', '', result.message || t('common.mediaGroups.genericError'))
        return
      }
      showGroupMergeDialog.value = false
      mergeSourceGroups.value = []
      const group = await mg.fetchGroup(selectedGroup.value.id)
      if (group) selectedGroup.value = group
      mg.fetchGroups(currentPageId.value)
      mg.fetchUngrouped(currentPageId.value)
    } catch (error: unknown) {
      notify.toast('error', '', errorMessageOrFallback(error, t('common.mediaGroups.genericError')))
    } finally {
      groupMutating.value = false
    }
  }

  async function handleGroupSplit() {
    if (!selectedGroup.value || groupMutating.value) return
    if (selectedGroup.value.members.length <= 1) {
      notify.toast('warning', '', t('common.mediaGroups.cannotSplitSingle'))
      return
    }
    showGroupSplitDialog.value = true
  }

  async function handleGroupSplitConfirm(payload: {
    memberIds: string[]
    newMainMemberId: string
    originalReplacementMainMemberId?: string
    expectedVersion: number
  }) {
    if (!selectedGroup.value || groupMutating.value) return
    groupMutating.value = true
    try {
      const result = await mg.splitGroup(
        selectedGroup.value.id,
        payload.memberIds,
        payload.newMainMemberId,
        payload.expectedVersion,
        payload.originalReplacementMainMemberId,
      )
      if (!result.ok) {
        if (result.code === 'VERSION_CONFLICT') notify.toast('warning', '', t('common.mediaGroups.versionConflict'))
        else notify.toast('error', '', result.message || t('common.mediaGroups.genericError'))
        return
      }
      showGroupSplitDialog.value = false
      const group = await mg.fetchGroup(selectedGroup.value.id)
      if (group) selectedGroup.value = group
      mg.fetchGroups(currentPageId.value)
      mg.fetchUngrouped(currentPageId.value)
    } finally {
      groupMutating.value = false
    }
  }

  async function handleGroupDissolve() {
    const group = selectedGroup.value
    if (!group || groupMutating.value) return
    const groupId = group.id
    const expectedVersion = group.version
    const pageId = currentPageId.value
    if (!confirm(t('common.mediaGroups.confirmDissolve'))) return

    groupMutating.value = true
    try {
      const result = await mg.dissolveGroup(groupId, expectedVersion)
      if (!result.ok) {
        if (result.code === 'VERSION_CONFLICT') notify.toast('warning', '', t('common.mediaGroups.versionConflict'))
        else notify.toast('error', '', result.message || t('common.mediaGroups.genericError'))
        return
      }
      if (currentPageId.value === pageId) {
        if (selectedGroup.value?.id === groupId && selectedGroup.value?.version === expectedVersion) {
          showGroupDetailPanel.value = false
          selectedGroup.value = null
        }
        mg.fetchGroups(pageId)
        mg.refreshUngrouped(pageId)
        mg.refreshPageUngrouped(pageId)
      }
    } finally {
      groupMutating.value = false
    }
  }

  function handleGroupCreated() {
    mg.fetchGroups(currentPageId.value)
    mg.refreshUngrouped(currentPageId.value)
    mg.refreshPageUngrouped(currentPageId.value)
  }

  return {
    changeMainCandidates,
    changeMainCanConfirm,
    handleGroupChangeMain,
    handleGroupChangeMainConfirm,
    handleGroupAddMember,
    handleGroupAddMemberConfirm,
    handleGroupRemoveMember,
    handleGroupMerge,
    loadMergeCandidates,
    handleMergeLoadMore,
    roleKey,
    handleGroupMergeConfirm,
    handleGroupSplit,
    handleGroupSplitConfirm,
    handleGroupDissolve,
    handleGroupCreated,
  }
}
