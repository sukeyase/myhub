'use strict'

const { randomUUID } = require('node:crypto')
const { RESOURCE_TABLES } = require('./resource-table-map')

const LIBRARY_ID_PATTERN = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const REVIEW_STATES = new Set(['pending', 'skipped', 'active', 'completed'])

function tableExists(db, name) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(name))
}

function hasLegacyResources(db) {
  return [...RESOURCE_TABLES].some(table =>
    tableExists(db, table) && db.prepare(`SELECT 1 FROM "${table}" LIMIT 1`).get())
}

function readLibraryId(db) {
  const row = db.prepare('SELECT libraryId FROM media_playback_library WHERE singleton = 1').get()
  if (row && !LIBRARY_ID_PATTERN.test(row.libraryId)) throw new Error('INVALID_LIBRARY_ID')
  return row?.libraryId
}

function readPolicy(db) {
  const row = db.prepare(`
    SELECT playback.libraryId, policy.reviewState
    FROM library_policy AS policy JOIN media_playback_library AS playback USING (singleton)
    WHERE policy.singleton = 1
  `).get()
  if (row && (!LIBRARY_ID_PATTERN.test(row.libraryId) || !REVIEW_STATES.has(row.reviewState))) {
    throw new Error('INVALID_LIBRARY_POLICY')
  }
  return row
}

function ensureLibraryPolicySchema(db) {
  const version = db.pragma('user_version', { simple: true })
  if (!Number.isSafeInteger(version) || version < 8) throw new Error('BASE_SCHEMA_UNAVAILABLE')
  const schema = db.prepare(`
    SELECT count(*) AS size FROM sqlite_schema WHERE type = 'table'
    AND name IN ('media_playback_library', 'library_policy', 'library_source_rules')
  `).get()
  const existing = schema.size === 3 && readPolicy(db)
  if (existing) return existing

  return db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS media_playback_library (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        libraryId TEXT NOT NULL UNIQUE CHECK (length(libraryId) = 36)
      );
      CREATE TABLE IF NOT EXISTS library_policy (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1)
          REFERENCES media_playback_library(singleton),
        reviewState TEXT NOT NULL CHECK (reviewState IN ('pending', 'skipped', 'active', 'completed'))
      );
      CREATE TABLE IF NOT EXISTS library_source_rules (
        path TEXT NOT NULL PRIMARY KEY,
        mode TEXT NOT NULL CHECK (mode IN ('protected', 'general'))
      );
    `)
    const existingPolicy = db.prepare('SELECT 1 FROM library_policy WHERE singleton = 1').get()
    if (!readLibraryId(db)) {
      if (existingPolicy) throw new Error('INVALID_LIBRARY_POLICY')
      db.prepare('INSERT INTO media_playback_library (singleton, libraryId) VALUES (1, ?)').run(randomUUID())
    }
    if (!existingPolicy) {
      db.prepare('INSERT INTO library_policy (singleton, reviewState) VALUES (1, ?)')
        .run(hasLegacyResources(db) ? 'pending' : 'completed')
    }
    return readPolicy(db)
  }).immediate()
}

function getLibraryPolicy(db) {
  return ensureLibraryPolicySchema(db)
}

function setReviewState(db, state) {
  if (!REVIEW_STATES.has(state)) throw new TypeError('INVALID_LIBRARY_REVIEW_STATE')
  return db.transaction(() => {
    const { libraryId } = ensureLibraryPolicySchema(db)
    db.prepare('UPDATE library_policy SET reviewState = ? WHERE singleton = 1').run(state)
    return { libraryId, reviewState: state }
  }).immediate()
}

function listSourceRules(db) {
  ensureLibraryPolicySchema(db)
  return db.prepare('SELECT path, mode FROM library_source_rules ORDER BY path').all()
}

function setSourceRule(db, path, mode) {
  if (typeof path !== 'string' || !path.trim() || path.includes('\0') ||
      !['protected', 'general', 'remove'].includes(mode)) throw new TypeError('INVALID_LIBRARY_SOURCE_RULE')
  db.transaction(() => {
    ensureLibraryPolicySchema(db)
    if (mode === 'remove') {
      db.prepare('DELETE FROM library_source_rules WHERE path = ?').run(path)
    } else {
      db.prepare(`
        INSERT INTO library_source_rules(path, mode) VALUES (?, ?)
        ON CONFLICT(path) DO UPDATE SET mode = excluded.mode
      `).run(path, mode)
    }
  }).immediate()
}

function denyWrite() {
  const error = new Error('LIBRARY_POLICY_DENIED')
  error.bizCode = 'LIBRARY_POLICY_DENIED'
  throw error
}

function ordinaryLibraryDeclarations(records) {
  return records.flatMap(record => [record, record?.policy, record?.libraryPolicy])
    .filter(record => record && typeof record === 'object')
}

function assertOrdinaryLibraryIdentity(db, ...records) {
  let libraryId
  for (const declaration of ordinaryLibraryDeclarations(records)) {
    if (declaration.private === true || declaration.isPrivate === true ||
        ['visibility', 'scope', 'libraryScope', 'libraryKind', 'libraryType', 'library']
          .some(key => declaration[key] === 'private')) denyWrite()
    if (declaration.libraryId === undefined) continue
    if (typeof declaration.libraryId !== 'string') denyWrite()
    if (!libraryId) {
      if (!tableExists(db, 'media_playback_library')) denyWrite()
      libraryId = readLibraryId(db)
    }
    if (declaration.libraryId !== libraryId) denyWrite()
  }
  return libraryId
}

function ordinaryLibraryIdentityAllowed(db, ...records) {
  try {
    assertOrdinaryLibraryIdentity(db, ...records)
    return true
  } catch (error) {
    if (error.bizCode === 'LIBRARY_POLICY_DENIED') return false
    throw error
  }
}

// Missing policy data retains legacy interoperability. An explicit classification
// is authoritative, including when two declarations disagree.
function assertOrdinaryLibraryWrite(db, ...records) {
  let contentRating
  const libraryId = assertOrdinaryLibraryIdentity(db, ...records)
  for (const record of records) {
    for (const declaration of [record, record?.policy, record?.libraryPolicy]) {
      if (!declaration || typeof declaration !== 'object') continue
      const ratings = [declaration.contentRating]
      if (typeof declaration.classification === 'string') ratings.push(declaration.classification)
      if (declaration.adult === true || declaration.isAdult === true) denyWrite()
      if (declaration.rating === 'adult' || declaration.rating === 'unknown') denyWrite()
      if (declaration !== record && typeof declaration.rating === 'string') ratings.push(declaration.rating)
      if (ratings.some(rating => rating !== undefined && rating !== 'general')) denyWrite()
      if (ratings.includes('general')) contentRating = 'general'
      if (declaration.mode === 'private') denyWrite()
    }
  }
  return { contentRating, libraryId }
}

module.exports = {
  ensureLibraryPolicySchema,
  getLibraryPolicy,
  setReviewState,
  listSourceRules,
  setSourceRule,
  assertOrdinaryLibraryWrite,
  assertOrdinaryLibraryIdentity,
  ordinaryLibraryIdentityAllowed,
}
