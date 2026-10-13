/**
 * Phase 16 Round C: Media group search aggregation.
 *
 * Batches group lookups via mediaGroupList (not per-result IPC) to avoid N+1.
 * Used by SearchView and tested directly.
 */

export interface GroupSearchEntry {
  id: string
  name: string
  type: 'group' | 'resource'
  groupId?: string
  matchedMembers?: any[]
  resourceType?: string
  resourceId?: string
  [key: string]: any
}

export interface GroupIndex {
  /** `{resourceType}::{resourceId}` → { groupId, displayName, memberRole } */
  [key: string]: { groupId: string; displayName: string; memberRole: string }
}

/**
 * Build an in-memory index from mediaGroupList results.
 * Call once with limit=200 to batch-load all groups for relevant pageIds.
 */
export function buildGroupIndex(groupListResult: any[]): GroupIndex {
  const index: GroupIndex = {}
  if (!Array.isArray(groupListResult)) return index
  for (const g of groupListResult) {
    if (!g || !g.id || !Array.isArray(g.members)) continue
    for (const m of g.members) {
      const key = `${m.resourceType}::${m.resourceId}`
      index[key] = { groupId: g.id, displayName: g.displayName || g.id, memberRole: m.role }
    }
  }
  return index
}

/**
 * Fold search results: grouped members become a single group entry.
 * Ungrouped results pass through as type='resource'.
 */
export function foldSearchResults(
  rawResults: any[],
  groupIndex: GroupIndex,
): GroupSearchEntry[] {
  const groupMap = new Map<string, { groupId: string; groupName: string; members: any[] }>()
  const ungrouped: GroupSearchEntry[] = []
  const seen = new Set<string>()

  for (const r of rawResults) {
    const rt = r.resourceType || r.type || 'unknown'
    const rid = r.id || ''
    const key = `${rt}::${rid}`
    if (seen.has(key)) continue
    seen.add(key)

    const gi = groupIndex[key]
    if (gi) {
      if (!groupMap.has(gi.groupId)) {
        groupMap.set(gi.groupId, { groupId: gi.groupId, groupName: gi.displayName, members: [] })
      }
      groupMap.get(gi.groupId)!.members.push(r)
    } else {
      ungrouped.push({ ...r, type: 'resource' })
    }
  }

  const groupEntries: GroupSearchEntry[] = []
  for (const [, g] of groupMap) {
    groupEntries.push({
      id: g.groupId,
      name: g.groupName,
      type: 'group',
      groupId: g.groupId,
      matchedMembers: g.members,
    })
  }
  return [...groupEntries, ...ungrouped]
}
