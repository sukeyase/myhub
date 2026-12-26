'use strict'

const MAX_INDEX_ROWS = 250_000
const MAX_ID_UNITS = 16_000_000
const CANDIDATE_WINDOW = 512
const { createTagIndex } = require('./catalog-tag-index')

function lowerBound(entries, ordinal) {
  let from = 0
  let to = entries.length
  while (from < to) {
    const mid = Math.floor((from + to) / 2)
    if (entries[mid].ordinal < ordinal) from = mid + 1
    else to = mid
  }
  return from
}

function firstBucket(buckets, positions) {
  let first = -1
  let ordinal = Infinity
  for (let index = 0; index < buckets.length; index++) {
    const entry = buckets[index].entries[positions[index]]
    if (entry && entry.ordinal < ordinal) {
      ordinal = entry.ordinal
      first = index
    }
  }
  return first
}

function createQueryIndex(indexTags = false) {
  let entries = 0
  let idUnits = 0
  let buckets = new Map()
  let ordered = indexTags ? [] : undefined
  let tags = indexTags ? createTagIndex() : undefined
  let previousBucket

  function add(type, availability, favorite, id, storedKey, table, rawTags) {
    if (!buckets) return
    idUnits += id.length + (storedKey?.length ?? 0)
    if (++entries > MAX_INDEX_ROWS || idUnits > MAX_ID_UNITS) {
      buckets = undefined
      ordered = undefined
      tags = undefined
      previousBucket = undefined
      return
    }

    let bucket = previousBucket
    if (bucket?.summary.ref.resourceType !== type || bucket.summary.availability !== availability ||
        bucket.summary.favorite !== favorite) {
      const key = type + ':' + availability + ':' + favorite
      bucket = buckets.get(key)
      if (!bucket) {
        bucket = { summary: { ref: { resourceType: type }, availability, favorite }, entries: [] }
        buckets.set(key, bucket)
      }
      previousBucket = bucket
    }
    const ordinal = entries - 1
    if (ordered) {
      const entry = { id, ordinal, storedKey, table, tagMask: 0, tagOverflow: 0 }
      tags.add(entry, rawTags)
      ordered.push(entry)
      bucket.entries.push(entry)
    } else {
      bucket.entries.push({ id, ordinal, storedKey })
    }
  }

  function candidates(filters) {
    if (!ordered) return undefined
    const { resourceTypes, availability, favorite } = filters
    const selected = [...buckets.values()].filter(({ summary }) =>
      (!resourceTypes?.length || resourceTypes.includes(summary.ref.resourceType)) &&
      (!availability?.length || availability.includes(summary.availability)) &&
      (favorite === undefined || favorite === summary.favorite))
    const count = selected.reduce((total, bucket) => total + bucket.entries.length, 0)
    const grouped = count < entries * 0.75
    const match = tags.select(filters, entries, grouped)
    if (!grouped && !match) return undefined
    return function* windows() {
      const positions = grouped ? selected.map(() => 0) : undefined
      const total = grouped ? count : entries
      let offset = 0
      while (offset < total) {
        const end = Math.min(offset + CANDIDATE_WINDOW, total)
        const keys = []
        while (offset < end && keys.length < 64) {
          let entry
          if (grouped) {
            const first = firstBucket(selected, positions)
            entry = selected[first].entries[positions[first]++]
          } else {
            entry = ordered[offset]
          }
          offset++
          if (!match || match(entry)) keys.push(entry)
        }
        yield { keys, more: offset < total }
      }
    }()
  }

  function select(match, statistical, start, limit) {
    if (!buckets) return null
    const selected = [...buckets.values()].filter(bucket => !match || match(bucket.summary))
    let total = 0
    let favorites = 0
    const byType = {}
    const byAvailability = {}
    for (const { entries: rows, summary } of selected) {
      const { ref, favorite, availability } = summary
      const type = ref.resourceType
      total += rows.length
      if (favorite) favorites += rows.length
      byType[type] = (byType[type] || 0) + rows.length
      byAvailability[availability] = (byAvailability[availability] || 0) + rows.length
    }
    if (statistical) return { total, favorites, byType, byAvailability }
    if (start >= total) return { total, refs: [] }

    // Rank within the selected buckets is monotone in scan order. Find the
    // starting ordinal without visiting earlier pages, then merge the page.
    let low = 0
    let high = entries
    while (low < high) {
      const mid = Math.floor((low + high) / 2)
      const before = selected.reduce((count, bucket) => count + lowerBound(bucket.entries, mid), 0)
      if (before <= start) low = mid + 1
      else high = mid
    }
    const positions = selected.map(bucket => lowerBound(bucket.entries, low - 1))
    const refs = []
    for (let offset = start; offset < total && refs.length < limit; offset += 1) {
      const first = firstBucket(selected, positions)
      const bucket = selected[first]
      const { id, storedKey } = bucket.entries[positions[first]++]
      refs.push({ resourceId: id, storedKey, resourceType: bucket.summary.ref.resourceType })
    }
    return { total, refs }
  }

  return { add, select, candidates, seal() { tags?.seal() }, usable: () => Boolean(buckets) }
}

module.exports = { createQueryIndex }
