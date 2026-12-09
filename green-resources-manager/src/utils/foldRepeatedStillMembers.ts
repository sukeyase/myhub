/** Keep the first visible still from each group while preserving every nonstill item and source order. */
export function foldRepeatedStillMembers<T>(
  items: readonly T[],
  isStill: (item: T) => boolean,
  groupIdFor: (item: T) => string | null,
): T[] {
  const seenGroups = new Set<string>()
  return items.filter(item => {
    if (!isStill(item)) return true
    const groupId = groupIdFor(item)
    if (!groupId) return true
    if (seenGroups.has(groupId)) return false
    seenGroups.add(groupId)
    return true
  })
}
