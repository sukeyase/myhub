import type { Router } from 'vue-router'
import type { FacetMaskedResourceItem, FacetResourceItem } from '../types/facets'
import type { ResourceSearchHit } from '../types/search'
import { executeGuardedResourceAction } from '../services/executeGuardedResourceAction'
import { isDisguiseModeEnabled } from './disguiseMode'
import { isSystemCategoryId } from './categoryRoute'
import { buildResourceDeepLink, buildResourceLaunchLink, locateFolderHit, openFolderHit } from './searchResultActions'
import type { NotifyLike } from './searchResultActions'

export type FacetGalleryItem = FacetResourceItem | FacetMaskedResourceItem

export function facetResourceReference(item: FacetResourceItem) {
  if (item.entityKind !== 'resource' || !item.resourceId.trim() || !item.pageId || !isSystemCategoryId(item.pageId)) return null
  return { resourceId: item.resourceId, resourceType: item.resourceType, pageId: item.pageId }
}

export async function openFacetResource(router: Router, item: FacetGalleryItem, action: 'detail' | 'open' | 'system' = 'detail', notify?: NotifyLike) {
  if (item.masked === true || isDisguiseModeEnabled() || !item.resourceId.trim()) return false
  if (item.entityKind === 'group') {
    await router.push({ name: 'collections', query: { groupId: item.resourceId } })
    return
  }
  if (item.entityKind === 'folder') {
    locateFolderHit({
      kind: 'folder', id: item.resourceId, folderId: item.resourceId, pageId: item.pageId ?? '',
      resourceType: item.resourceType, name: item.name, tags: [], availability: 'unknown',
    })
    return
  }
  const reference = facetResourceReference(item)
  if (!reference) return
  if (action === 'detail') {
    await router.push(buildResourceDeepLink(reference))
    return
  }
  const hit: ResourceSearchHit = {
    kind: 'resource', ...reference, id: reference.resourceId, name: item.name, tags: [],
    reference, availability: 'unknown',
    resourcePayload: { resourcePath: item.resourcePath, storageBinding: item.storageBinding },
  }
  if (item.resourceType === 'audioFolder' || (action === 'system' && item.resourceType === 'videoFolder')) {
    await openFolderHit(hit, notify ?? { toast: () => {} })
    return
  }
  if (action === 'system') {
    const api = window.electronAPI
    if (!api?.openExternal) return false
    try {
      await executeGuardedResourceAction({ ...hit.resourcePayload, id: item.resourceId }, item.resourceType, async path => {
        if (!(await api.openExternal(path))?.success) throw new Error('SYSTEM_OPEN_FAILED')
      })
    } catch {
      notify?.toast('error', '', 'SYSTEM_OPEN_FAILED')
      return false
    }
    return
  }
  await router.push(buildResourceLaunchLink(hit))
}
