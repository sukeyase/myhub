'use strict'

const { canonicalResourceIdentity, identityToTableName, TABLE_LEGACY_DEFAULT_TYPE } = require('./resource-identity')
const { RESOURCE_TABLES } = require('./resource-table-map')
const { assertOrdinaryLibraryWrite } = require('./library-policy-repository')
const { deleteFieldLocks } = require('./field-locks')

const KINDS = new Set(['work', 'episode', 'version', 'soundtrack', 'game', 'dlc', 'guide', 'screenshot'])
const POLICY_FIELDS = [
  'private', 'isPrivate', 'visibility', 'scope', 'libraryScope', 'libraryKind', 'libraryType', 'library',
  'contentRating', 'classification', 'adult', 'isAdult', 'rating', 'mode'
]
const RELATION_SCHEMA = `
  CREATE TABLE IF NOT EXISTS catalog_relations (
    libraryId TEXT NOT NULL,
    sourceType TEXT NOT NULL,
    sourceId TEXT NOT NULL,
    targetType TEXT NOT NULL,
    targetId TEXT NOT NULL,
    kind TEXT NOT NULL,
    PRIMARY KEY (libraryId, sourceType, sourceId, targetType, targetId, kind)
  );
  CREATE INDEX IF NOT EXISTS catalog_relations_target ON catalog_relations (libraryId, targetType, targetId);
`

const fault = code => Object.assign(new Error(code), { code })
const tableExists = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name))
const valueOf = value => value && typeof value === 'object' && Object.hasOwn(value, 'value') ? value.value : value
const TRANSFER_PAUSED = Object.freeze({ ok: false, code: 'TRANSFER_PAUSED' })

function privateTransferPending(db) {
  return tableExists(db, 'private_transfer_journal') &&
    Boolean(db.prepare("SELECT 1 FROM main.private_transfer_journal WHERE phase IS NOT 'done' LIMIT 1").get())
}

function validateRef(ref, libraryId) {
  if (!ref || ref.libraryId !== libraryId) throw fault('CATALOG_LIBRARY_MISMATCH')
  const resourceType = canonicalResourceIdentity(ref.resourceType)
  if (!resourceType || typeof ref.resourceId !== 'string' || !ref.resourceId.trim() ||
      ref.resourceId.length > 256 || ref.resourceId.includes('\0')) throw fault('CATALOG_INVALID_INPUT')
  return { libraryId, resourceType, resourceId: ref.resourceId }
}

function assertLibrary(db, scope, libraryId) {
  const table = scope === 'private' ? 'private_library' : 'media_playback_library'
  const id = scope === 'private' ? 'library_id' : 'libraryId'
  if (!tableExists(db, table) || db.prepare(`SELECT ${id} FROM ${table} WHERE singleton=1`).pluck().get() !== libraryId) {
    throw fault('CATALOG_LIBRARY_MISMATCH')
  }
  if (scope === 'public' && (!tableExists(db, 'library_policy') || !['completed', 'skipped'].includes(
    db.prepare('SELECT reviewState FROM library_policy WHERE singleton=1').pluck().get()
  ))) throw fault('CATALOG_UNAVAILABLE')
}

function objectFromJson(value) {
  try {
    const data = JSON.parse(value)
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch {}
  return null
}

function visibleName(value) {
  const name = valueOf(value)
  // The name can be a filename, but it must not render an absolute path or URL.
  if (typeof name !== 'string' || /^(?:[a-z][a-z\d+.-]*:|[\\/])/i.test(name.trim())) return ''
  return name
}

function privateResource(row, libraryId) {
  const type = canonicalResourceIdentity(row.resource_type)
  if (!type) return null
  const metadata = objectFromJson(row.metadata_json) ?? {}
  const original = objectFromJson(metadata.projection?.[identityToTableName(type)]?.rows?.[0]?.jsonData) ?? {}
  return {
    ref: { libraryId, resourceType: type, resourceId: row.id },
    name: visibleName(row.display_name),
    tags: valueOf(metadata.tags ?? original.tags),
    isFavorite: valueOf(metadata.isFavorite ?? original.isFavorite) === true,
    createdAt: valueOf(original.createdAt ?? metadata.createdAt)
  }
}

function ordinaryResource(db, table, row, libraryId) {
  const data = objectFromJson(row.jsonData)
  if (!data) return null
  const type = canonicalResourceIdentity(valueOf(data.resourceType) ?? TABLE_LEGACY_DEFAULT_TYPE[table])
  if (identityToTableName(type) !== table) return null
  const normalize = declaration => {
    if (!declaration || typeof declaration !== 'object' || Array.isArray(declaration)) return undefined
    const declaredId = valueOf(declaration.libraryId)
    if (declaredId !== undefined && declaredId !== libraryId) throw fault('CATALOG_LIBRARY_MISMATCH')
    // assertLibrary has checked the DB identity once for this transaction.
    return Object.fromEntries(POLICY_FIELDS.filter(key => Object.hasOwn(declaration, key))
      .map(key => [key, valueOf(declaration[key])]))
  }
  try {
    const declaration = normalize(data)
    declaration.policy = normalize(valueOf(data.policy))
    declaration.libraryPolicy = normalize(valueOf(data.libraryPolicy))
    assertOrdinaryLibraryWrite(db, declaration)
  } catch (error) {
    if (error.bizCode !== 'LIBRARY_POLICY_DENIED' && error.code !== 'CATALOG_LIBRARY_MISMATCH') throw error
    return null
  }
  return {
    ref: { libraryId, resourceType: type, resourceId: row.id },
    name: visibleName(data.name), tags: valueOf(data.tags),
    isFavorite: valueOf(data.isFavorite) === true, createdAt: valueOf(data.createdAt)
  }
}

const PRIVATE_VISIBLE = "SELECT id, resource_type, display_name, metadata_json FROM private_resources WHERE library_id=? AND classification IN ('general','adult')"

function lookup(db, scope, ref, tables) {
  const { resourceId, resourceType, libraryId } = ref
  if (scope === 'private') {
    if (!tables.has('private_resources')) return null
    const row = db.prepare(PRIVATE_VISIBLE + ' AND id=?').get(libraryId, resourceId)
    const item = row && privateResource(row, libraryId)
    return item?.ref.resourceType === resourceType ? item : null
  }
  const table = identityToTableName(resourceType)
  if (!tables.has(table)) return null
  const row = db.prepare(`SELECT id, jsonData FROM "${table}" WHERE id=?`).get(resourceId)
  const item = row && ordinaryResource(db, table, row, libraryId)
  return item?.ref.resourceType === resourceType ? item : null
}

function listVisible(db, scope, libraryId, tables) {
  if (scope === 'private') {
    if (!tables.has('private_resources')) return []
    return db.prepare(PRIVATE_VISIBLE).all(libraryId).map(row => privateResource(row, libraryId)).filter(Boolean)
  }
  const items = []
  for (const table of RESOURCE_TABLES) {
    if (!tables.has(table)) continue
    for (const row of db.prepare(`SELECT id, jsonData FROM "${table}"`).iterate()) {
      const item = ordinaryResource(db, table, row, libraryId)
      if (item) items.push(item)
    }
  }
  return items
}

function requireResource(db, scope, ref, tables) {
  const item = lookup(db, scope, ref, tables)
  if (!item) throw fault('CATALOG_RESOURCE_UNAVAILABLE')
  return item
}

function changeRelation(db, scope, input, ref, tables) {
  const target = validateRef(input.target, ref.libraryId)
  if (!KINDS.has(input.kind) || (target.resourceType === ref.resourceType && target.resourceId === ref.resourceId)) {
    throw fault('CATALOG_INVALID_INPUT')
  }
  if (input.action === 'link') requireResource(db, scope, target, tables)
  if (input.action === 'unlink' && !tables.has('catalog_relations')) return { changed: false }
  if (input.action === 'link') db.exec(RELATION_SCHEMA)
  const args = [ref.libraryId, ref.resourceType, ref.resourceId, target.resourceType, target.resourceId, input.kind]
  const statement = input.action === 'link'
    ? 'INSERT INTO catalog_relations VALUES (?,?,?,?,?,?) ON CONFLICT DO NOTHING'
    : 'DELETE FROM catalog_relations WHERE libraryId=? AND sourceType=? AND sourceId=? AND targetType=? AND targetId=? AND kind=?'
  return { changed: db.prepare(statement).run(...args).changes > 0 }
}

function listRelations(db, scope, ref, tables) {
  const items = []
  if (!tables.has('catalog_relations')) return { items }
  const rows = db.prepare(`
    SELECT kind, 'outgoing' AS direction, targetType AS resourceType, targetId AS resourceId
    FROM catalog_relations WHERE libraryId=? AND sourceType=? AND sourceId=?
    UNION ALL
    SELECT kind, 'incoming' AS direction, sourceType AS resourceType, sourceId AS resourceId
    FROM catalog_relations WHERE libraryId=? AND targetType=? AND targetId=?
    ORDER BY kind, direction, resourceType, resourceId
  `).iterate(ref.libraryId, ref.resourceType, ref.resourceId, ref.libraryId, ref.resourceType, ref.resourceId)
  for (const row of rows) {
    const item = lookup(db, scope, { ...row, libraryId: ref.libraryId }, tables)
    if (item && KINDS.has(row.kind)) items.push({ kind: row.kind, direction: row.direction, ref: item.ref, name: item.name })
  }
  return { items }
}

function deleteOrdinaryCatalogRows(db, resourceType, resourceId) {
  deleteFieldLocks(db, resourceType, resourceId)
  if (!tableExists(db, 'media_playback_library')) return
  const libraryId = db.prepare('SELECT libraryId FROM media_playback_library WHERE singleton=1').pluck().get()
  if (!libraryId) return
  const args = [libraryId, resourceType, resourceId]
  if (tableExists(db, 'catalog_interest')) {
    db.prepare('DELETE FROM catalog_interest WHERE libraryId=? AND resourceType=? AND resourceId=?').run(...args)
  }
  if (tableExists(db, 'catalog_resource_health')) {
    db.prepare('DELETE FROM catalog_resource_health WHERE library_id=? AND resource_type=? AND resource_id=?').run(...args)
  }
  if (tableExists(db, 'catalog_relations')) {
    db.prepare(`
      DELETE FROM catalog_relations WHERE libraryId=?
        AND ((sourceType=? AND sourceId=?) OR (targetType=? AND targetId=?))
    `).run(...args, resourceType, resourceId)
  }
}

module.exports = {
  assertLibrary, changeRelation, deleteOrdinaryCatalogRows, fault, listRelations, listVisible, lookup, privateTransferPending,
  requireResource, tableExists, TRANSFER_PAUSED, validateRef
}
