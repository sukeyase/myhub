/** Read-only media references. Never merges global candidates into a page's editable collection. */
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import { normalizeResourceType } from './resourceReference'
import { resolveMediaPageId } from './mediaResourceIdentity'
import { isKnownCategoryIdShape } from './categoryRoute'
import { createResourceClassByTypeMap } from './resourceTypeRegistry'

export interface MediaResourceRef { readonly resourceType: string; readonly resourceId: string }
export interface MediaResourceRow { readonly row: Record<string, unknown>; readonly pageId: string }
export interface HydratedMemberResource {
  readonly id?: unknown
  readonly resourceType?: unknown
  readonly name?: unknown
  readonly resourcePath?: unknown
  readonly coverPath?: unknown
  readonly cover?: unknown
  readonly thumbnail?: unknown
  readonly coverImage?: unknown
  readonly image?: unknown
  readonly favicon?: unknown
  readonly icon?: unknown
  readonly isFavorite?: unknown
  readonly rating?: unknown
  readonly tags?: unknown
  readonly parentFolderId?: unknown
}


export function mediaResourceString(value: unknown): string {
  const raw = BaseResources.extractPrimitiveValue(value)
  return typeof raw === 'string' ? raw : ''
}
export function mediaResourceKey(resourceType: unknown, resourceId: unknown): string {
  const type = normalizeResourceType(mediaResourceString(resourceType))
  const id = mediaResourceString(resourceId)
  return type && id ? type + ':' + id : ''
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Ambiguous duplicate identities fail closed, even when their names agree. */
export function indexMediaResourceRows(value: unknown): Map<string, Record<string, unknown>> {
  const index = new Map<string, Record<string, unknown>>()
  if (!isRecord(value) || value.ok !== true || !Array.isArray(value.data)) return index
  const ambiguous = new Set<string>()
  for (const row of value.data) {
    if (!isRecord(row)) continue
    const key = mediaResourceKey(row.resourceType, row.id)
    if (!key || ambiguous.has(key)) continue
    if (index.has(key)) { index.delete(key); ambiguous.add(key) }
    else index.set(key, row)
  }
  return index
}

/** At most one read per distinct canonical page; optional owner page preserves custom-category membership.
 * Only requested identities leave this helper. A failed page cannot poison other resource types.
 * isCurrent prevents further reads/hydration after page changes or disposal.
 */
export async function readMediaResourceRows(
  refs: readonly MediaResourceRef[],
  readPage: ((pageId: string) => Promise<unknown>) | undefined,
  isCurrent: () => boolean,
  ownerPageId?: string,
  categoriesForResource?: (ref: MediaResourceRef) => Promise<unknown>,
): Promise<Map<string, MediaResourceRow>> {
  const found = new Map<string, MediaResourceRow>()
  if (!readPage || !isCurrent()) return found
  const requested = new Map<string, string>()
  const references = new Map<string, MediaResourceRef>()
  for (const ref of refs) {
    const type = normalizeResourceType(ref.resourceType)
    const key = mediaResourceKey(type, ref.resourceId)
    const pageId = resolveMediaPageId(type)
    if (key && pageId) { requested.set(key, pageId); references.set(key, { resourceType: type, resourceId: ref.resourceId }) }
  }
  if (!requested.size) return found
  const pages = new Set<string>(ownerPageId ? [ownerPageId] : [])
  for (const pageId of requested.values()) pages.add(pageId)
  const pageCache = new Map<string, Map<string, Record<string, unknown>>>()
  async function readIndex(pageId: string): Promise<Map<string, Record<string, unknown>>> {
    const cached = pageCache.get(pageId)
    if (cached) return cached
    if (!readPage || !isCurrent() || !isKnownCategoryIdShape(pageId)) return new Map()
    try {
      const result = await readPage(pageId)
      if (!isCurrent()) return new Map()
      const index = indexMediaResourceRows(result)
      pageCache.set(pageId, index)
      return index
    } catch {
      const empty = new Map<string, Record<string, unknown>>()
      pageCache.set(pageId, empty)
      return empty
    }
  }
  for (const pageId of pages) {
    if (!isCurrent()) return new Map()
    const wanted = [...requested].filter(([key, target]) => !found.has(key) && (pageId === ownerPageId || target === pageId))
    if (!wanted.length) continue
    try {
      const index = await readIndex(pageId)
      if (!isCurrent()) return new Map()
      for (const [key] of wanted) {
        const row = index.get(key)
        if (row) found.set(key, { row, pageId })
      }
    } catch {
      if (!isCurrent()) return new Map()
    }
  }
  // Global candidates can live only in custom categories. Resolve memberships only for misses,
  // then verify the real row in that category before assigning a navigable page identity.
  if (categoriesForResource) {
    for (const [key, reference] of references) {
      if (!isCurrent()) return new Map()
      if (found.has(key)) continue
      try {
        const result = await categoriesForResource(reference)
        if (!isCurrent()) return new Map()
        if (!isRecord(result) || result.ok !== true || !isRecord(result.data) || !Array.isArray(result.data.categoryIds)) continue
        const categoryIds = result.data.categoryIds.filter((id): id is string => typeof id === 'string' && isKnownCategoryIdShape(id))
        for (const pageId of [...new Set(categoryIds)].sort()) {
          if (!isCurrent()) return new Map()
          const index = await readIndex(pageId)
          if (!isCurrent()) return new Map()
          const row = index.get(key)
          if (row) { found.set(key, { row, pageId }); break }
        }
      } catch { if (!isCurrent()) return new Map() }
    }
  }
  return found
}

const classMap: Record<string, { resourceClass: { fromJSON: (raw: Record<string, unknown>) => HydratedMemberResource } }> = createResourceClassByTypeMap()
export function hydrateMediaResource(row: Record<string, unknown>, ref: MediaResourceRef): HydratedMemberResource | null {
  const expected = mediaResourceKey(ref.resourceType, ref.resourceId)
  if (!expected || mediaResourceKey(row.resourceType, row.id) !== expected) return null
  const rawType = mediaResourceString(row.resourceType)
  const descriptor = classMap[rawType] ?? Object.entries(classMap)
    .find(([type]) => normalizeResourceType(type) === normalizeResourceType(rawType))?.[1]
  if (!descriptor || typeof descriptor.resourceClass?.fromJSON !== 'function') return null
  try {
    const resource = descriptor.resourceClass.fromJSON(row)
    return resource && mediaResourceKey(resource.resourceType, resource.id) === expected ? resource : null
  } catch { return null }
}
