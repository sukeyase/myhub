/**
 * Internal bounded selection for an already-scored candidate iterable.
 * limit has been validated by normalizeRecommendationInput (1..50).
 * Keep the worst retained entry at the root; ordinal preserves stable-sort
 * behavior even when distinct entity keys are localeCompare-equivalent.
 */
function selectTopRanked(candidates, limit, compare) {
  const heap = []
  const compareEntry = (a, b) => compare(a.value, b.value) || a.ordinal - b.ordinal
  let ordinal = 0
  for (const value of candidates) {
    const position = ordinal++
    if (heap.length < limit) {
      const entry = { value, ordinal: position }
      let index = heap.length
      heap.push(entry)
      while (index > 0) {
        const parent = (index - 1) >>> 1
        if (compareEntry(entry, heap[parent]) <= 0) break
        heap[index] = heap[parent]
        index = parent
      }
      heap[index] = entry
    } else if (compare(value, heap[0].value) < 0) {
      // An equal later entry cannot displace an earlier stable-sort winner.
      const entry = { value, ordinal: position }
      let index = 0
      while (index * 2 + 1 < heap.length) {
        let child = index * 2 + 1
        if (child + 1 < heap.length && compareEntry(heap[child + 1], heap[child]) > 0) child++
        if (compareEntry(heap[child], entry) <= 0) break
        heap[index] = heap[child]
        index = child
      }
      heap[index] = entry
    }
  }
  heap.sort(compareEntry)
  return heap.map(entry => entry.value)
}

module.exports = { selectTopRanked }
