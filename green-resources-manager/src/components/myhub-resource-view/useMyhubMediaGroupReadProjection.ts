import type { ResourceViewMode } from '../../composables/useResourceViewPreference'
import { computed, onBeforeUnmount, shallowRef, watch, type ComputedRef, type Ref } from 'vue'
import { readMediaResourceRows, hydrateMediaResource, mediaResourceKey, type HydratedMemberResource } from '../../utils/mediaResourceHydration'
import { useMediaGroups } from '../../composables/useMediaGroups'
import type { MediaGroupData } from '../../types/MediaGroup'

type GroupResourceReference = { resourceType: string; resourceId: string }
type HydratedGroupResource = { resource: HydratedMemberResource; pageId: string }

export interface MyhubMediaGroupReadProjectionOptions<TItem> {
  currentPageId: ComputedRef<string>
  viewMode: Ref<ResourceViewMode | 'groups'>
  items: Ref<TItem[]>
  mg: ReturnType<typeof useMediaGroups>
  showGroupCreateDialog: Ref<boolean>
}

/** Keeps cross-page group rows and create-dialog candidates as a read-only projection. */
export function useMyhubMediaGroupReadProjection<TItem>(options: MyhubMediaGroupReadProjectionOptions<TItem>) {
  const { currentPageId, viewMode, items, mg, showGroupCreateDialog } = options
  const groupReferencedResources = shallowRef<readonly HydratedGroupResource[]>([])
  const groupDialogCandidateResources = shallowRef<readonly HydratedGroupResource[]>([])
  const groupSectionResources = computed(() => [
    ...items.value,
    ...groupReferencedResources.value.map(entry => entry.resource),
    ...(showGroupCreateDialog.value && viewMode.value === 'groups'
      ? groupDialogCandidateResources.value.map(entry => entry.resource)
      : []),
  ])

  let groupReadGeneration = 0
  let groupReadDisposed = false
  watch([currentPageId, viewMode, items, mg.groups, mg.pageUngrouped], async () => {
    const generation = ++groupReadGeneration
    groupReferencedResources.value = []
    if (groupReadDisposed || viewMode.value !== 'groups') return
    const current = () => !groupReadDisposed && generation === groupReadGeneration
    const localKeys = new Set(items.value.map(item => {
      const resource = item as { resourceType: unknown; id: unknown }
      return mediaResourceKey(resource.resourceType, resource.id)
    }))
    const refs: GroupResourceReference[] = [...mg.pageUngrouped.value, ...mg.groups.value.flatMap((group: MediaGroupData) => group.members)]
      .filter(reference => !localKeys.has(mediaResourceKey(reference.resourceType, reference.resourceId)))
    const api = window.electronAPI
    const rows = await readMediaResourceRows(
      refs,
      api?.sqliteGetPageData ? pageId => api.sqliteGetPageData(pageId) : undefined,
      current,
      currentPageId.value,
      api?.categoriesForResource ? reference => api.categoriesForResource(reference) : undefined,
    )
    if (!current()) return
    const resources: HydratedGroupResource[] = []
    const seen = new Set<string>()
    for (const reference of refs) {
      const key = mediaResourceKey(reference.resourceType, reference.resourceId)
      if (seen.has(key)) continue
      seen.add(key)
      const resolved = rows.get(key)
      if (!resolved) continue
      const resource = hydrateMediaResource(resolved.row, reference)
      if (resource) resources.push({ resource, pageId: resolved.pageId })
    }
    if (current()) groupReferencedResources.value = resources
  }, { flush: 'sync' })

  // Cross-type candidates are attachment options, not group-page rows. Cache each
  // hydrated reference only while the current page and candidate list remain valid.
  let groupCandidateContext = ''
  let groupCandidateContextGeneration = 0
  let groupCandidateListGeneration = 0
  let groupCandidateRequestGeneration = 0
  let groupCandidateDialogWasVisible = false
  let groupCandidateDisposed = false
  const groupCandidateCache = new Map<string, HydratedGroupResource>()
  const groupCandidateAttempted = new Set<string>()
  const groupCandidateInFlight = new Set<string>()

  const clearGroupCandidateCache = () => {
    groupCandidateCache.clear()
    groupCandidateAttempted.clear()
    groupCandidateInFlight.clear()
    groupDialogCandidateResources.value = []
  }

  const publishGroupDialogCandidateResources = () => {
    if (!showGroupCreateDialog.value || viewMode.value !== 'groups') {
      groupDialogCandidateResources.value = []
      return
    }
    const localKeys = new Set(items.value.map(item => {
      const resource = item as { resourceType: unknown; id: unknown }
      return mediaResourceKey(resource.resourceType, resource.id)
    }))
    const seen = new Set<string>()
    const entries: HydratedGroupResource[] = []
    for (const reference of mg.ungrouped.value) {
      const key = mediaResourceKey(reference.resourceType, reference.resourceId)
      if (!key || localKeys.has(key) || seen.has(key)) continue
      seen.add(key)
      const cached = groupCandidateCache.get(key)
      if (cached) entries.push(cached)
    }
    groupDialogCandidateResources.value = entries
  }

  watch([currentPageId, viewMode, showGroupCreateDialog, mg.ungrouped, mg.activeUngroupedPageId], async () => {
    const pageId = currentPageId.value
    const view = viewMode.value
    const context = pageId + '\u0000' + view
    if (context !== groupCandidateContext) {
      groupCandidateContext = context
      groupCandidateContextGeneration += 1
      groupCandidateListGeneration += 1
      clearGroupCandidateCache()
    }
    const candidates = mg.activeUngroupedPageId.value === pageId ? mg.ungrouped.value : []
    if (candidates.length === 0) {
      groupCandidateListGeneration += 1
      clearGroupCandidateCache()
    }
    if (!showGroupCreateDialog.value) {
      if (groupCandidateDialogWasVisible) {
        groupCandidateRequestGeneration += 1
        groupCandidateInFlight.clear()
      }
      groupCandidateDialogWasVisible = false
      groupDialogCandidateResources.value = []
      return
    }
    groupCandidateDialogWasVisible = true
    if (groupCandidateDisposed || view !== 'groups') {
      groupDialogCandidateResources.value = []
      return
    }
    if (candidates.length === 0) return
    publishGroupDialogCandidateResources()
    const localKeys = new Set(items.value.map(item => {
      const resource = item as { resourceType: unknown; id: unknown }
      return mediaResourceKey(resource.resourceType, resource.id)
    }))
    const refs: GroupResourceReference[] = []
    const seen = new Set<string>()
    for (const reference of candidates) {
      const key = mediaResourceKey(reference.resourceType, reference.resourceId)
      if (!key || localKeys.has(key) || seen.has(key) || groupCandidateAttempted.has(key) || groupCandidateInFlight.has(key)) continue
      seen.add(key)
      refs.push(reference)
    }
    if (!refs.length) return
    const contextGeneration = groupCandidateContextGeneration
    const listGeneration = groupCandidateListGeneration
    const requestGeneration = groupCandidateRequestGeneration
    const current = () => !groupCandidateDisposed
      && contextGeneration === groupCandidateContextGeneration
      && listGeneration === groupCandidateListGeneration
      && requestGeneration === groupCandidateRequestGeneration
      && currentPageId.value === pageId
      && viewMode.value === 'groups'
      && showGroupCreateDialog.value
    for (const reference of refs) groupCandidateInFlight.add(mediaResourceKey(reference.resourceType, reference.resourceId))
    const api = window.electronAPI
    try {
      const rows = await readMediaResourceRows(
        refs,
        api?.sqliteGetPageData ? targetPageId => api.sqliteGetPageData(targetPageId) : undefined,
        current,
        pageId,
        api?.categoriesForResource ? reference => api.categoriesForResource(reference) : undefined,
      )
      if (!current()) return
      for (const reference of refs) {
        const key = mediaResourceKey(reference.resourceType, reference.resourceId)
        groupCandidateAttempted.add(key)
        const resolved = rows.get(key)
        if (!resolved) continue
        const resource = hydrateMediaResource(resolved.row, reference)
        if (resource) groupCandidateCache.set(key, { resource, pageId: resolved.pageId })
      }
      publishGroupDialogCandidateResources()
    } finally {
      if (listGeneration === groupCandidateListGeneration
        && requestGeneration === groupCandidateRequestGeneration) {
        for (const reference of refs) groupCandidateInFlight.delete(mediaResourceKey(reference.resourceType, reference.resourceId))
      }
    }
  }, { flush: 'sync' })

  onBeforeUnmount(() => {
    groupReadDisposed = true
    groupReadGeneration += 1
    groupReferencedResources.value = []
    groupCandidateDisposed = true
    groupCandidateContextGeneration += 1
    groupCandidateListGeneration += 1
    clearGroupCandidateCache()
  })

  return { groupReferencedResources, groupDialogCandidateResources, groupSectionResources }
}
