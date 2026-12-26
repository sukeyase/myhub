'use strict'

const { canonicalizeTag } = require('../utils/tag-normalization')
const { plainText } = require('./catalog-filters')

const MAX_TAG_BITS = 31
const MAX_ROW_TAGS = 32
const MAX_MEMO_ENTRIES = 4096
const MAX_MEMO_UNITS = 128_000
const MAX_MEMO_LABEL = 80
const INDETERMINATE = 1 << MAX_TAG_BITS
const STABLE_TAG = /^[A-Za-z0-9_\u4e00-\u9fff-]+(?: [A-Za-z0-9_\u4e00-\u9fff-]+)*(?![\s\S])/u
// Within these alphabets, unified ideographs are unchanged and NFKC
// only folds fullwidth ASCII and spaces. Credentials are still excluded.
const WIDTH_TAG = /^[A-Za-z0-9_\u4e00-\u9fffＡ-Ｚａ-ｚ０-９＿－-]+(?:[ 　][A-Za-z0-9_\u4e00-\u9fffＡ-Ｚａ-ｚ０-９＿－-]+)*(?![\s\S])/u

function overflowBit(canonical) {
  let hash = 2166136261
  for (let offset = 0; offset < canonical.length; offset++) {
    hash = Math.imul(hash ^ canonical.charCodeAt(offset), 16777619)
  }
  return 1 << ((hash ^ (hash >>> 16)) & 31)
}

function createTagIndex() {
  const tags = new Map()
  const indeterminate = { bit: INDETERMINATE, count: 0 }
  const overflowCounts = new Uint32Array(32)
  // Only used while building the index. Unknown or invalid raw strings
  // never become permanent entries.
  let memo = new Map()
  let memoUnits = 0

  function remember(raw, value) {
    if (raw.length <= MAX_MEMO_LABEL && memo.size < MAX_MEMO_ENTRIES && memoUnits + raw.length <= MAX_MEMO_UNITS) {
      memo.set(raw, value)
      memoUnits += raw.length
    }
    return value
  }

  function field(raw) {
    if (typeof raw !== 'string') return undefined
    const cached = memo.get(raw)
    if (cached) return cached
    // Once full, recognize inexpensive equivalent forms and avoid
    // normalizing every uncommon string in the full scan.
    if (tags.size === MAX_TAG_BITS) {
      if (raw.length > 100) return indeterminate
      const canonical = STABLE_TAG.test(raw) ? raw.toLowerCase()
        : WIDTH_TAG.test(raw) ? raw.normalize('NFKC').toLowerCase() : undefined
      if (canonical === undefined) return indeterminate
      if (/(?:^| )bearer /u.test(canonical)) return undefined
      return remember(raw, tags.get(canonical) ?? overflowBit(canonical))
    }
    const tag = canonicalizeTag(raw)
    if (!tag || !plainText(tag.tagDisplay)) return undefined
    let value = tags.get(tag.tagCanonical)
    if (!value) {
      value = { bit: 1 << tags.size, count: 0 }
      tags.set(tag.tagCanonical, value)
    }
    return remember(raw, value)
  }

  function add(entry, rawTags) {
    let mask = 0
    let overflow = 0
    const length = Array.isArray(rawTags) ? rawTags.length : 0
    const count = Math.min(length, MAX_ROW_TAGS)
    for (let offset = 0; offset < count; offset++) {
      const tag = field(rawTags[offset])
      if (typeof tag === 'number') {
        if (!(overflow & tag)) overflowCounts[Math.clz32(tag)]++
        overflow |= tag
      } else if (tag && !(mask & tag.bit)) {
        mask |= tag.bit
        tag.count++
      }
    }
    if (length > count && !(mask & INDETERMINATE)) {
      mask |= INDETERMINATE
      indeterminate.count++
    }
    entry.tagMask = mask
    entry.tagOverflow = overflow
  }

  function select(filters, size, grouped = false) {
    const { includeTags, excludeTags } = filters
    let required = 0
    let requiredOverflow = 0
    let forbidden = 0
    let bound = size
    for (const input of includeTags ?? []) {
      const canonical = canonicalizeTag(input).tagCanonical
      const tag = tags.get(canonical)
      if (tag) {
        required |= tag.bit
        bound = Math.min(bound, tag.count + indeterminate.count)
      } else {
        const bit = overflowBit(canonical)
        requiredOverflow |= bit
        bound = Math.min(bound, overflowCounts[Math.clz32(bit)] + indeterminate.count)
      }
    }
    for (const input of excludeTags ?? []) {
      const tag = tags.get(canonicalizeTag(input).tagCanonical)
      if (!tag) continue
      forbidden |= tag.bit
      bound = Math.min(bound, size - tag.count)
    }
    // A broad predicate is faster with the normal sequential scan.
    if (!(required || requiredOverflow || forbidden) || (!grouped && bound >= size * 0.75)) return undefined
    return ({ tagMask, tagOverflow }) => !(tagMask & forbidden) &&
      ((tagMask & INDETERMINATE) || ((tagMask & required) === required &&
        (tagOverflow & requiredOverflow) === requiredOverflow))
  }

  return { add, select, seal() { memo = undefined } }
}

module.exports = { createTagIndex }
