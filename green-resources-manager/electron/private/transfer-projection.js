'use strict'

const { isDeepStrictEqual } = require('node:util')
const { RESOURCE_TABLES } = require('../database/resource-table-map')
const { canonicalResourceIdentity } = require('../database/resource-identity')
const { getRevisionTx, setRevisionTx } = require('../database/tag-index-repository')

const quote = name => '"' + name.replaceAll('"', '""') + '"'
const exists = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name))
const tables = db => db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").pluck().all()
const fields = db => db.prepare('SELECT name FROM pragma_table_info(?) ORDER BY cid')
const valueOf = value => value && typeof value === 'object' && Object.hasOwn(value, 'value') ? value.value : value
const fault = code => Object.assign(new Error(code), { code })

function classifyTable(name, columns, type, id) {
  if (name === type) return { where: 'id=?', args: [id], kind: 'resource' }
  if (name === 'resource_tags') return { where: "entityKind='resource' AND resourceId=?", args: [id], kind: 'tags' }
  if (name === 'resource_facets') return { where: 'source=? AND id=?', args: [type, id], kind: 'facets' }
  if (name === 'resource_facet_meta') return {
    where: "scope IN ('dirty','tag-origin') AND kind=? AND value=?", args: [type, id], kind: 'facetQueue'
  }
  if (name === 'media_playback_state') return { where: 'resourceId=?', args: [id], kind: 'progress' }
  if (name === 'media_bookmarks') return { where: 'resourceId=?', args: [id], kind: 'bookmarks' }
  if (name === 'resource_activity') return { where: 'resourceId=?', args: [id], kind: 'activity' }
  if (/^[a-zA-Z0-9_]+_page$/.test(name) && columns.length === 3 && columns[0] === 'id' && columns[1] === 'resourceType' && columns[2] === 'resourceId') {
    return { where: 'resourceId=?', args: [id], kind: 'pages' }
  }
  return undefined
}

function snapshot(db, type, id) {
  const byTable = {}
  for (const name of tables(db)) {
    const columns = fields(db).pluck().all(name)
    const descriptor = classifyTable(name, columns, type, id)
    if (!descriptor) continue
    const rows = db.prepare('SELECT * FROM ' + quote(name) + ' WHERE ' + descriptor.where).all(...descriptor.args)
    if (rows.some(row => Object.hasOwn(row, 'resourceType') && canonicalResourceIdentity(row.resourceType) !== type)) {
      throw fault('TRANSFER_CONFLICT')
    }
    if (rows.some(row => Object.values(row).some(value => value !== null && !['string', 'number'].includes(typeof value)))) {
      throw fault('TRANSFER_UNSUPPORTED_RELATION')
    }
    if (rows.length) Object.defineProperty(byTable, name, { value: { kind: descriptor.kind, rows }, enumerable: true })
  }
  return byTable
}

function assertNoIdCollision(db, type, id, allowSource) {
  for (const table of RESOURCE_TABLES) {
    if (table === type && allowSource) continue
    if (db.prepare('SELECT 1 FROM ' + quote(table) + ' WHERE id=?').get(id)) throw fault('TRANSFER_CONFLICT')
  }
}

const REFERENCE_FIELDS = new Set([
  'id', 'resourceId', 'sourceResourceId', 'targetId', 'sourceId', 'filePath', 'resourcePath',
  'folderPath', 'path', 'cover', 'coverPath', 'thumbnail', 'jsonData', 'artworkJson',
  'data', 'value', 'details', 'detail', 'ruleJson', 'aliasesJson', 'displayName', 'canonicalGroupKey',
  'avatarSourceJson', 'bannerSourceJson', 'attributesJson', 'customCoverPath', 'sourcePath', 'resolvedPath'
])
const SAFE_NON_REFERENCE_TABLES = new Set([
  'media_playback_library', 'library_policy', 'search_index_state', 'ordinary_transfer_lock'
])
const GROUPS = new Set(['media_groups', 'media_group_members'])
const DOSSIERS = new Set(['resource_dossiers', 'resource_dossier_links', 'resource_dossier_rules'])
const COVERS = new Set(['resource_cover_overrides', 'resource_creator_cover_overrides'])

const CATALOG_DEPENDENCIES = {
  catalog_relations: '(sourceType=? AND sourceId=?) OR (targetType=? AND targetId=?)',
  catalog_interest: 'resourceType=? AND resourceId=?',
  catalog_field_locks: 'resource_type=? AND resource_id=?',
  catalog_resource_health: '(resource_type=? AND resource_id=?) OR source_path=?',
  private_attachments: 'resource_id=?'
}

function countCatalogDependencies(db, type, id, sourcePath) {
  const args = {
    catalog_relations: [type, id, type, id],
    catalog_interest: [type, id],
    catalog_field_locks: [type, id],
    catalog_resource_health: [type, id, sourcePath],
    private_attachments: [id]
  }
  let total = 0
  for (const [table, predicate] of Object.entries(CATALOG_DEPENDENCIES)) {
    if (exists(db, table)) {
      total += db.prepare('SELECT count(*) FROM ' + table + ' WHERE ' + predicate).pluck().get(...args[table])
    }
  }
  return total
}

function findUnsupportedRelations(db, type, id, sourcePath) {
  const counts = { cover: 0, dossiers: 0, groups: 0, categories: 0, folders: 0, other: countCatalogDependencies(db, type, id, sourcePath) }
  for (const name of tables(db)) {
    if (SAFE_NON_REFERENCE_TABLES.has(name) || Object.hasOwn(CATALOG_DEPENDENCIES, name)) continue
    const columns = fields(db).pluck().all(name)
    const projection = classifyTable(name, columns, type, id)
    const selected = columns.filter(column => REFERENCE_FIELDS.has(column) || column.endsWith('Json'))
    if (!selected.length) continue
    const hasRef = selected.map(column => {
      const value = 'CAST(' + quote(column) + ' AS TEXT)'
      return '(' + value + '=? OR instr(lower(' + value + '),lower(?))>0 OR instr(' + value + ',json_quote(?))>0 OR instr(lower(' + value + '),lower(json_quote(?)))>0)'
    }).join(' OR ')
    const args = selected.flatMap(() => [id, sourcePath, id, sourcePath])
    const where = projection ? '(' + projection.where + ') IS NOT TRUE AND (' + hasRef + ')' : hasRef
    const count = db.prepare('SELECT count(*) AS total FROM ' + quote(name) + ' WHERE ' + where)
      .get(...(projection?.args ?? []), ...args).total
    if (!count) continue
    const kind = GROUPS.has(name) ? 'groups'
      : DOSSIERS.has(name) ? 'dossiers'
        : COVERS.has(name) ? 'cover'
          : name.startsWith('category') ? 'categories'
            : name === 'resource_folders' ? 'folders' : 'other'
    counts[kind] += count
  }
  return counts
}

const COVER_FIELDS = ['cover', 'coverPath', 'coverUrl', 'customCoverPath', 'thumbnail', 'thumbnailPath']
const DEPENDENT_FIELDS = [
  'storageBinding', 'parentFolderId', 'folderId', 'groupId', 'mediaGroupId', 'dossierId',
  ...COVER_FIELDS,
  'folderPath', 'episodeRoot', 'episodeScope', 'folderVideos', 'openWith', 'policy', 'libraryPolicy', 'libraryId'
]
const hasValue = value => value !== undefined && value !== null && value !== '' && value !== false
const countRows = (entries, kind) => entries.reduce((sum, entry) => sum + (entry.kind === kind ? entry.rows.length : 0), 0)

function describeProjection(snapshot, data, unsupported) {
  const entries = Object.values(snapshot)
  return {
    ...unsupported,
    cover: unsupported.cover + Number(COVER_FIELDS.some(field => hasValue(valueOf(data[field])))),
    embeddedDependencies: DEPENDENT_FIELDS.filter(field => hasValue(valueOf(data[field]))),
    favorites: Number(valueOf(data.isFavorite) === true),
    progress: countRows(entries, 'progress'),
    bookmarks: countRows(entries, 'bookmarks'),
    activity: countRows(entries, 'activity'),
    tags: Math.max(Array.isArray(valueOf(data.tags)) ? valueOf(data.tags).length : 0, countRows(entries, 'tags')),
    facets: countRows(entries, 'facets'),
    pages: countRows(entries, 'pages')
  }
}

function validateStoredProjection(db, type, id, expected) {
  if (!expected || typeof expected !== 'object' || Array.isArray(expected) ||
      expected[type]?.rows?.length !== 1) throw fault('TRANSFER_CHANGED')
  for (const [name, entry] of Object.entries(expected)) {
    const columns = fields(db).pluck().all(name)
    const descriptor = classifyTable(name, columns, type, id)
    if (!columns.length || !descriptor || descriptor.kind !== entry.kind || !Array.isArray(entry.rows) || !entry.rows.length) {
      throw fault('TRANSFER_CHANGED')
    }
    const matches = db.prepare('SELECT 1 FROM (SELECT ' + columns.map(column => '? AS ' + quote(column)).join(',') +
      ') WHERE ' + descriptor.where)
    for (const row of entry.rows) {
      if (!row || !isDeepStrictEqual(Object.keys(row), columns) ||
          Object.values(row).some(value => value !== null && !['string', 'number'].includes(typeof value)) ||
          !matches.get(...Object.values(row), ...descriptor.args) ||
          (Object.hasOwn(row, 'resourceType') && canonicalResourceIdentity(row.resourceType) !== type)) {
        throw fault('TRANSFER_CHANGED')
      }
    }
  }
}

function assertMatchingSnapshot(db, type, id, expected) {
  if (!isDeepStrictEqual(snapshot(db, type, id), expected)) throw fault('TRANSFER_CHANGED')
}

function bumpTags(db) {
  const next = BigInt(getRevisionTx(db) ?? '0') + 1n
  setRevisionTx(db, next.toString())
}

function removeProjection(db, type, id, expected) {
  assertMatchingSnapshot(db, type, id, expected)
  const deleteEntry = name => {
    const descriptor = classifyTable(name, fields(db).pluck().all(name), type, id)
    db.prepare('DELETE FROM ' + quote(name) + ' WHERE ' + descriptor.where).run(...descriptor.args)
  }
  deleteEntry(type)
  for (const [name, entry] of Object.entries(expected)) {
    if (name !== type && entry.kind !== 'facetQueue') deleteEntry(name)
  }
  if (exists(db, 'resource_facet_meta')) {
    db.prepare("DELETE FROM resource_facet_meta WHERE scope IN ('dirty','tag-origin') AND kind=? AND value=?").run(type, id)
  }
  bumpTags(db)
  assertMatchingSnapshot(db, type, id, {})
}

function restoreProjection(db, type, id, expected) {
  assertMatchingSnapshot(db, type, id, {})
  validateStoredProjection(db, type, id, expected)
  const addRows = (name, { rows }) => {
    const columns = fields(db).pluck().all(name)
    const sql = 'INSERT INTO ' + quote(name) + ' (' + columns.map(quote).join(',') + ') VALUES (' +
      columns.map(() => '?').join(',') + ')'
    const insert = db.prepare(sql)
    for (const row of rows) insert.run(...columns.map(column => row[column]))
  }
  addRows(type, expected[type])
  for (const [name, entry] of Object.entries(expected)) {
    if (name !== type && entry.kind !== 'facetQueue') addRows(name, entry)
  }
  if (exists(db, 'resource_facet_meta')) {
    db.prepare("DELETE FROM resource_facet_meta WHERE scope IN ('dirty','tag-origin') AND kind=? AND value=?").run(type, id)
    if (expected.resource_facet_meta) addRows('resource_facet_meta', expected.resource_facet_meta)
  }
  bumpTags(db)
  assertMatchingSnapshot(db, type, id, expected)
}

module.exports = {
  fault, exists, valueOf, snapshot, assertNoIdCollision, findUnsupportedRelations, describeProjection, countCatalogDependencies,
  assertMatchingSnapshot, validateStoredProjection, removeProjection, restoreProjection
}
