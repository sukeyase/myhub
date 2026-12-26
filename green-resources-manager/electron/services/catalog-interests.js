'use strict'

const {
  assertLibrary, changeRelation, fault, listRelations, listVisible, lookup, privateTransferPending, requireResource,
  tableExists, TRANSFER_PAUSED, validateRef
} = require('../database/catalog-relations')
const { assertOrdinaryTransferClear } = require('../private/library-transfer')
const { canonicalizeTag } = require('../utils/tag-normalization')
const {
  DEFAULT_WEIGHTS, TYPE_DIV_PENALTY_RATE, buildAtomReasons, clamp01,
  computeTagSimContext, computeTagSimHome, computeFresh, weightedScore
} = require('./recommendation-service')

const INTEREST_SCHEMA = `
  CREATE TABLE IF NOT EXISTS catalog_interest (
    libraryId TEXT NOT NULL,
    resourceType TEXT NOT NULL,
    resourceId TEXT NOT NULL,
    position REAL,
    duration REAL,
    occurredAt INTEGER,
    activityCount INTEGER NOT NULL DEFAULT 0,
    feedback INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (libraryId, resourceType, resourceId)
  );
  CREATE INDEX IF NOT EXISTS catalog_interest_recent ON catalog_interest (libraryId, occurredAt DESC);
`
const ACTIVITY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000
const ACTIONS = new Set(['link', 'unlink', 'relations', 'incognito', 'feedback', 'recordProgress', 'continue', 'suggestions'])
const FEEDBACK = new Map([['more', 1], ['less', -1], ['reset', 0]])
const identity = ref => JSON.stringify([ref.resourceType, ref.resourceId])

function readLimit(input) {
  const limit = input.limit ?? 10
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw fault('CATALOG_INVALID_INPUT')
  return limit
}

function validateProgress({ position, duration }) {
  if (!Number.isFinite(position) || position < 0 || position > Number.MAX_SAFE_INTEGER ||
      (duration !== undefined && (!Number.isFinite(duration) || duration <= 0 ||
        duration > Number.MAX_SAFE_INTEGER || position > duration))) throw fault('CATALOG_INVALID_INPUT')
}

function writeInterest(db, ref, input) {
  const key = [ref.libraryId, ref.resourceType, ref.resourceId]
  const feedback = FEEDBACK.get(input.value)
  if (input.action === 'feedback' && feedback === 0) {
    if (!tableExists(db, 'catalog_interest')) return
    db.prepare('DELETE FROM catalog_interest WHERE libraryId=? AND resourceType=? AND resourceId=? AND occurredAt IS NULL').run(...key)
    db.prepare('UPDATE catalog_interest SET feedback=0 WHERE libraryId=? AND resourceType=? AND resourceId=?').run(...key)
    return
  }
  db.exec(INTEREST_SCHEMA)
  if (input.action === 'recordProgress') {
    const now = Date.now()
    db.prepare(`
      INSERT INTO catalog_interest (libraryId, resourceType, resourceId, position, duration, occurredAt, activityCount)
      VALUES (?,?,?,?,?,?,1)
      ON CONFLICT (libraryId, resourceType, resourceId) DO UPDATE SET
        position=excluded.position, duration=excluded.duration, occurredAt=excluded.occurredAt,
        activityCount=CASE WHEN occurredAt>=? THEN min(3, activityCount+1) ELSE 1 END
    `).run(...key, input.position, input.duration ?? null, now, now - ACTIVITY_WINDOW_MS)
    return
  }
  db.prepare(`
    INSERT INTO catalog_interest (libraryId, resourceType, resourceId, feedback) VALUES (?,?,?,?)
    ON CONFLICT (libraryId, resourceType, resourceId) DO UPDATE SET feedback=excluded.feedback
  `).run(...key, feedback)
}

function continueBrowsing(db, scope, libraryId, limit, tables) {
  const items = []
  const ordinary = scope === 'public'
  if (!tables.has(ordinary ? 'media_playback_state' : 'catalog_interest')) return { items }
  const rows = ordinary ? db.prepare(`
    SELECT resourceType, resourceId, positionMs AS position, durationMs AS duration
    FROM media_playback_state
    WHERE resourceType IN ('audio', 'video') AND revision > 0 AND completed=0
    ORDER BY updatedAtMs DESC, revision DESC, resourceType, resourceId
  `).iterate() : db.prepare(`
    SELECT resourceType, resourceId, position, duration FROM catalog_interest
    WHERE libraryId=? AND occurredAt IS NOT NULL AND (duration IS NULL OR position<duration)
    ORDER BY occurredAt DESC, resourceType, resourceId
  `).iterate(libraryId)
  for (const row of rows) {
    let ref
    try {
      ref = validateRef({ libraryId, resourceType: row.resourceType, resourceId: row.resourceId }, libraryId)
    } catch {
      continue
    }
    const item = lookup(db, scope, ref, tables)
    if (item) items.push({ ref: item.ref, name: item.name, position: row.position, duration: row.duration })
    if (items.length === limit) break
  }
  return { items }
}

function tagsOf(raw) {
  return new Set((Array.isArray(raw) ? raw : [])
    .filter(tag => typeof tag === 'string')
    .map(tag => canonicalizeTag(tag)?.tagCanonical)
    .filter(Boolean))
}

function collectHomeWeights(items, recent, states) {
  const weights = new Map()
  const activity = recent.filter(item => states.get(identity(item.ref)).feedback !== -1).slice(0, 10)
  for (const [index, item] of activity.entries()) {
    const weight = Math.min(1, 0.9 ** index + (item.isFavorite ? 0.2 : 0))
    for (const tag of item.tags) weights.set(tag, (weights.get(tag) ?? 0) + weight)
  }
  for (const item of items) {
    if (states.get(identity(item.ref))?.feedback !== 1) continue
    for (const tag of item.tags) weights.set(tag, (weights.get(tag) ?? 0) + 1)
  }
  return weights
}

function suggestions(db, scope, libraryId, context, limit, tables) {
  const now = Date.now()
  const states = new Map()
  if (tables.has('catalog_interest')) {
    for (const row of db.prepare('SELECT * FROM catalog_interest WHERE libraryId=? ORDER BY occurredAt DESC, resourceType, resourceId')
      .iterate(libraryId)) states.set(identity(row), row)
  }
  const items = listVisible(db, scope, libraryId, tables).map(item => ({ ...item, tags: tagsOf(item.tags) }))
  const byIdentity = new Map(items.map(item => [identity(item.ref), item]))
  const recent = [...states.entries()]
    .filter(([key, state]) => byIdentity.has(key) && state.occurredAt >= now - ACTIVITY_WINDOW_MS)
    .map(([key]) => byIdentity.get(key))
  const weights = DEFAULT_WEIGHTS
  const contextKey = context && identity(context.ref)
  const contextTags = context && tagsOf(context.tags)
  const home = collectHomeWeights(items, recent, states)
  const total = [...home.values()].reduce((sum, weight) => sum + weight, 0)
  const candidates = []
  const typeCounts = new Map()
  for (const item of items) {
    const key = identity(item.ref)
    const state = states.get(key)
    if (key === contextKey || state?.feedback === -1) continue
    const tagSim = context ? computeTagSimContext(contextTags, item.tags) : computeTagSimHome(home, total, item.tags)
    const fav = Number(item.isFavorite)
    const active = (state?.occurredAt ?? 0) >= now - ACTIVITY_WINDOW_MS
    const act = active ? Math.min(3, state.activityCount) / 3 : 0
    const fresh = computeFresh(typeof item.createdAt === 'string' ? Date.parse(item.createdAt) : null, now)
    const feedback = state?.feedback === 1
    if (!(tagSim || fav || act || feedback)) continue
    const matchedTagCanonicals = [...item.tags].filter(tag => context ? contextTags.has(tag) : home.has(tag))
    const reasons = buildAtomReasons({ tagSim, fav, act, fresh, weights, matchedTagCanonicals })
      .map(({ code, detail }) => ({ code, detail }))
    if (feedback) reasons.push({ code: 'explicit-interest', detail: '已标记为感兴趣' })
    const score = weightedScore(tagSim, fav, act, fresh, weights)
    candidates.push({ ref: item.ref, name: item.name, score, reasons })
    const type = item.ref.resourceType
    typeCounts.set(type, (typeCounts.get(type) ?? 0) + 1)
  }
  for (const item of candidates) {
    item.score = clamp01(item.score - TYPE_DIV_PENALTY_RATE * typeCounts.get(item.ref.resourceType) / candidates.length)
  }
  candidates.sort((left, right) => right.score - left.score || identity(left.ref).localeCompare(identity(right.ref)))
  return { items: candidates.slice(0, limit) }
}

function createCatalogInterests({ withDatabase, libraryId, scope, assertCurrent }) {
  if (!['public', 'private'].includes(scope) || typeof libraryId !== 'string' || !libraryId.trim() ||
      typeof withDatabase !== 'function' || typeof assertCurrent !== 'function') throw fault('CATALOG_INVALID_INPUT')
  let incognito = false
  let disposed = false

  function guard() {
    if (disposed) throw fault('CATALOG_SESSION_ENDED')
    assertCurrent()
  }

  function execute(input) {
    guard()
    if (!input || !ACTIONS.has(input.action)) throw fault('CATALOG_INVALID_INPUT')
    const { action } = input
    if (action === 'incognito') {
      if (scope !== 'private' || (input.enabled !== undefined && typeof input.enabled !== 'boolean')) {
        throw fault('CATALOG_INVALID_INPUT')
      }
      if (input.enabled !== undefined) incognito = input.enabled
      return { enabled: incognito }
    }
    const writeInterestAction = action === 'feedback' || action === 'recordProgress'
    const write = action === 'link' || action === 'unlink' || (writeInterestAction && !incognito)
    const ref = (action === 'continue' || (action === 'suggestions' && input.ref === undefined))
      ? null : validateRef(input.ref, libraryId)
    return withDatabase(db => {
      const run = db.transaction(() => {
        guard()
        assertLibrary(db, scope, libraryId)
        if (scope === 'public') assertOrdinaryTransferClear(db)
        else if (privateTransferPending(db)) return TRANSFER_PAUSED
        const tables = new Set(db.prepare("SELECT name FROM main.sqlite_schema WHERE type='table'").pluck().all())
        const item = ref ? requireResource(db, scope, ref, tables) : null
        let result
        switch (action) {
          case 'link': case 'unlink': result = changeRelation(db, scope, input, ref, tables); break
          case 'relations': result = listRelations(db, scope, ref, tables); break
          case 'continue': result = continueBrowsing(db, scope, libraryId, readLimit(input), tables); break
          case 'suggestions': result = suggestions(db, scope, libraryId, item, readLimit(input), tables); break
          default:
            if (action === 'recordProgress') {
              if (scope !== 'private') throw fault('CATALOG_INVALID_INPUT')
              validateProgress(input)
            }
            else if (!FEEDBACK.has(input.value)) throw fault('CATALOG_INVALID_INPUT')
            if (!incognito) writeInterest(db, ref, input)
            result = { recorded: !incognito }
        }
        guard()
        return result
      })
      return write ? run.immediate() : run()
    })
  }

  function dispose() {
    incognito = false
    disposed = true
  }

  return { execute, dispose }
}

module.exports = { createCatalogInterests }
