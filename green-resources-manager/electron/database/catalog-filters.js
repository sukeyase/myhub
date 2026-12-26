'use strict'

const { canonicalizeTag } = require('../utils/tag-normalization')
const { canonicalResourceIdentity } = require('./resource-identity')

const AVAILABILITY = new Set(['available', 'missing', 'offline', 'unavailable', 'unchecked'])
const ARRAY_FILTERS = ['includeTags', 'excludeTags', 'authors', 'series', 'formats', 'sources', 'availability', 'resourceTypes']
const FILTER_KEYS = new Set(['keyword', ...ARRAY_FILTERS, 'dateFrom', 'dateTo', 'progressMin', 'progressMax', 'favorite'])

function record(value) {
  return value !== null && typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
}

function fail(code = 'INVALID_INPUT') {
  throw Object.assign(new Error(code), { code })
}

function plainText(value, max = 160) {
  if (typeof value !== 'string') return null
  const string = value.trim()
  if (!string || string.length > max || /[\x00-\x1f\x7f-\x9f]/u.test(string)) return null
  // Catalog labels are display text. Filesystem paths and source URLs stay on the database side.
  const folded = string.normalize('NFKC')
  if (/(?:[a-z]:[\\/]|[a-z][a-z0-9+.-]*:\/\/|(?:^|[\s"'(=:])[/\\]|\\\\)/iu.test(folded) ||
      /(?:^|[\s?&;])(?:password|passwd|token|api[_-]?key|authorization|secret)=/iu.test(folded) ||
      /(?:^|\s)bearer\s+\S+/iu.test(folded)) return null
  return string
}

function fold(string) {
  return string.normalize('NFKC').toLowerCase()
}

function values(value) {
  return [...new Set((Array.isArray(value) ? value : [value]).map(item => plainText(item)).filter(Boolean))]
}

function tagValues(value) {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > 100) fail()
  return [...new Map(value.map(tag => {
    const safe = plainText(tag)
    const entry = safe && canonicalizeTag(safe)
    if (!entry) fail()
    return [entry.tagCanonical, entry.tagDisplay]
  })).values()]
}

function dateOnly(value) {
  if (typeof value !== 'string') return null
  const date = /^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value) ? value.slice(0, 10) : null
  const timestamp = date && Date.parse(date)
  return date && Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date ? date : null
}

function progressValue(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
}

function validateFilters(input = {}) {
  if (!record(input) || Object.keys(input).some(key => !FILTER_KEYS.has(key))) fail()
  const output = {}
  if (input.keyword !== undefined && input.keyword !== '') {
    output.keyword = plainText(input.keyword)
    if (!output.keyword) fail()
  }
  for (const key of ARRAY_FILTERS) {
    if (input[key] === undefined) continue
    if (key === 'includeTags' || key === 'excludeTags') {
      output[key] = tagValues(input[key])
      continue
    }
    if (!Array.isArray(input[key]) || input[key].length > 100) fail()
    output[key] = [...new Set(input[key].map(value => {
      const text = plainText(value)
      if (!text || (key === 'availability' && !AVAILABILITY.has(text)) ||
          (key === 'resourceTypes' && canonicalResourceIdentity(text) !== text)) fail()
      return text
    }))]
  }
  for (const key of ['dateFrom', 'dateTo']) {
    if (input[key] === undefined || input[key] === '') continue
    if (dateOnly(input[key]) !== input[key]) fail()
    output[key] = input[key]
  }
  for (const key of ['progressMin', 'progressMax']) {
    if (input[key] === undefined) continue
    if (!progressValue(input[key])) fail()
    output[key] = input[key]
  }
  if ((output.dateFrom && output.dateTo && output.dateFrom > output.dateTo) ||
      output.progressMin > output.progressMax) fail()
  if (input.favorite !== undefined) {
    if (typeof input.favorite !== 'boolean') fail()
    output.favorite = input.favorite
  }
  return output
}

// Memoize only short strings and keep the dictionary scoped to one request.
function memoizeTagField(project) {
  const entries = new Map()
  return raw => {
    if (typeof raw !== 'string' || raw.length > 200) return project(raw)
    if (entries.has(raw)) return entries.get(raw)
    const result = project(raw)
    if (result != null && entries.size < 512) entries.set(raw, result)
    return result
  }
}

function itemField(key, item) {
  return item[key]
}

function compileFilters(filters, memoizeTags = false) {
  const includedTags = (filters.includeTags || []).map(tag => canonicalizeTag(tag).tagCanonical)
  const excludedTags = new Set((filters.excludeTags || []).map(tag => canonicalizeTag(tag).tagCanonical))
  const exact = [['authors', 'authors'], ['series', 'series'], ['formats', 'format'], ['sources', 'source']]
    .flatMap(([filterKey, itemKey]) => filters[filterKey]?.length
      ? [[itemKey, new Set(filters[filterKey].map(fold))]] : [])
  const words = filters.keyword ? fold(filters.keyword).split(/\s+/u) : []
  const canonical = tag => canonicalizeTag(tag).tagCanonical
  const tagCanonical = memoizeTags ? memoizeTagField(canonical) : canonical
  return (item, read = itemField, resource = item, lookup) => {
    if (filters.resourceTypes?.length && !filters.resourceTypes.includes(item.ref.resourceType)) return false
    if (filters.availability?.length && !filters.availability.includes(item.availability)) return false
    if (filters.favorite !== undefined && filters.favorite !== item.favorite) return false
    if (filters.dateFrom || filters.dateTo) {
      const date = read('date', resource, lookup)
      if (!date || (filters.dateFrom && date < filters.dateFrom) || (filters.dateTo && date > filters.dateTo)) return false
    }
    if (filters.progressMin !== undefined || filters.progressMax !== undefined) {
      const progress = read('progress', resource, lookup)
      if (progress === null || progress < filters.progressMin || progress > filters.progressMax) return false
    }
    for (const [key, candidates] of exact) {
      const value = read(key, resource, lookup)
      if (Array.isArray(value) ? !value.some(entry => entry && candidates.has(fold(entry)))
        : !value || !candidates.has(fold(value))) return false
    }
    let tags
    if (includedTags.length || excludedTags.size) {
      tags = read('tags', resource, lookup)
      if (excludedTags.size && tags.some(tag => excludedTags.has(tagCanonical(tag)))) return false
      if (includedTags.length === 1 && !tags.some(tag => tagCanonical(tag) === includedTags[0])) return false
      if (includedTags.length > 1) {
        const canonicalTags = new Set(tags.map(tagCanonical))
        if (includedTags.some(tag => !canonicalTags.has(tag))) return false
      }
    }
    if (words.length) {
      const name = read('name', resource, lookup)
      // Inputs become whitespace-delimited words and fields are joined with
      // an ASCII space, so a word matched by the name needs no other field.
      if (memoizeTags) {
        const normalizedName = fold(name)
        if (words.every(word => normalizedName.includes(word))) return true
      }
      tags ??= read('tags', resource, lookup)
      const text = fold([
        name, ...tags, ...read('authors', resource, lookup),
        read('series', resource, lookup), read('format', resource, lookup), read('source', resource, lookup),
      ].join(' '))
      if (words.some(word => !text.includes(word))) return false
    }
    return true
  }
}

module.exports = { AVAILABILITY, record, fail, plainText, values, tagValues, dateOnly, progressValue, validateFilters, compileFilters, memoizeTagField }
