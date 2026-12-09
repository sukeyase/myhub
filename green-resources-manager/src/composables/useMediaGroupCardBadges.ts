import { computed, getCurrentScope, onScopeDispose, ref, watch, type Ref } from 'vue'
import { normalizeMediaResourceIdentity, resolveMediaPageId } from '../utils/mediaResourceIdentity'

interface MediaGroupGalleryApi {
  mediaGroupListGallery?: (input: { limit: number; offset: number; memberPageId: string }) => Promise<unknown>
}

interface MediaGroupBadgeEntry {
  readonly id: string
  readonly displayName: string
  readonly resourceType: string
  readonly resourceId: string
}

interface MediaGroupCardBadgeOptions {
  readonly pageId: Readonly<Ref<string>>
  readonly resourceType: Readonly<Ref<string>>
}

interface BadgeGroupMemberRef {
  readonly resourceType: string
  readonly resourceId: string
}

interface BadgeGroupSummary {
  readonly id: string
  readonly displayName: string
  readonly memberRefs: unknown[]
}

interface BadgeGroupListSnapshot {
  readonly groups: readonly BadgeGroupSummary[]
  readonly total: number
}

const BADGE_PAGE_LIMIT = 200
const BADGE_GALLERY_PAGES = new Set(['videos', 'images', 'single-image'])

function supportsBadgeGalleryPage(pageId: string, rawType: string): boolean {
  const identity = normalizeMediaResourceIdentity(rawType)
  return BADGE_GALLERY_PAGES.has(pageId) && identity !== null && resolveMediaPageId(identity) === pageId
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asListResult(value: unknown): BadgeGroupListSnapshot | null {
  if (!isRecord(value) || value.ok !== true || !isRecord(value.data) ||
      !Array.isArray(value.data.groups) || !Number.isSafeInteger(value.data.total) ||
      (value.data.total as number) < 0) return null
  const groups: BadgeGroupSummary[] = []
  for (const group of value.data.groups) {
    if (!isRecord(group) || typeof group.id !== 'string' || typeof group.displayName !== 'string' || !Array.isArray(group.memberRefs)) continue
    groups.push({ id: group.id, displayName: group.displayName, memberRefs: group.memberRefs })
  }
  return { groups, total: value.data.total as number }
}

function readMemberRefs(value: unknown): BadgeGroupMemberRef[] {
  if (!Array.isArray(value)) return []
  const refs: BadgeGroupMemberRef[] = []
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.resourceType !== 'string' || typeof entry.resourceId !== 'string') continue
    const resourceType = normalizeMediaResourceIdentity(entry.resourceType)
    if (!resourceType || !entry.resourceId.trim()) continue
    refs.push({ resourceType, resourceId: entry.resourceId })
  }
  return refs
}

/** One bounded member-page snapshot supplies every card badge; card rendering never queries IPC. */
export function useMediaGroupCardBadges(options: MediaGroupCardBadgeOptions) {
  const groups = ref<readonly MediaGroupBadgeEntry[]>([])
  const loading = ref(false)
  const api = (): MediaGroupGalleryApi | undefined => {
    if (typeof window === 'undefined' || !window.electronAPI) return undefined
    return window.electronAPI as unknown as MediaGroupGalleryApi
  }

  let generation = 0
  let disposed = false
  const scopeOwned = Boolean(getCurrentScope())

  async function refresh(): Promise<void> {
    const currentGeneration = ++generation
    const pageId = options.pageId.value.trim()
    const resourceType = options.resourceType.value
    groups.value = []
    if (disposed || !pageId || !supportsBadgeGalleryPage(pageId, resourceType)) {
      loading.value = false
      return
    }
    const bridge = api()
    if (!bridge || typeof bridge.mediaGroupListGallery !== 'function') {
      loading.value = false
      return
    }
    loading.value = true
    try {
      const summaries: BadgeGroupSummary[] = []
      let offset = 0
      let total = 0
      do {
        const reply = await bridge.mediaGroupListGallery({ limit: BADGE_PAGE_LIMIT, offset, memberPageId: pageId })
        if (disposed || currentGeneration !== generation || options.pageId.value !== pageId) return
        const result = asListResult(reply)
        if (!result) return
        total = result.total
        summaries.push(...result.groups)
        if (result.groups.length === 0) break
        offset += result.groups.length
      } while (offset < total)
      const next: MediaGroupBadgeEntry[] = []
      const seen = new Set<string>()
      for (const group of summaries) {
        const id = group.id
        const displayName = typeof group.displayName === 'string' ? group.displayName.trim() : ''
        for (const member of readMemberRefs(group.memberRefs)) {
          const key = member.resourceType + ':' + member.resourceId
          if (seen.has(key)) continue
          seen.add(key)
          next.push({ id, displayName, resourceType: member.resourceType, resourceId: member.resourceId })
        }
      }
      groups.value = next
    } catch {
      if (disposed || currentGeneration !== generation) return
      groups.value = []
    } finally {
      if (!disposed && currentGeneration === generation) loading.value = false
    }
  }

  const byResourceKey = computed(() => {
    const result = new Map<string, MediaGroupBadgeEntry>()
    for (const group of groups.value) result.set(group.resourceType + ':' + group.resourceId, group)
    return result
  })

  function find(resourceType: unknown, resourceId: unknown): MediaGroupBadgeEntry | null {
    const type = normalizeMediaResourceIdentity(typeof resourceType === 'string' ? resourceType : '')
    const id = typeof resourceId === 'string' ? resourceId.trim() : ''
    if (!type || !id) return null
    return byResourceKey.value.get(type + ':' + id) ?? null
  }

  watch([options.pageId, options.resourceType], () => {
    void refresh()
  }, { immediate: true })

  if (scopeOwned) {
    onScopeDispose(() => {
      disposed = true
      generation += 1
      groups.value = []
    })
  }

  return { groups, loading, refresh, find }
}
