'use strict'

/**
 * Read-only provider for a future session-backed LAN collections adapter.
 * References in these internal DTOs contain database identity and private row
 * IDs; the HTTP adapter must replace every reference with a session handle
 * before serializing a response.
 */

const fs = require('node:fs')
const path = require('node:path')
const { RESOURCE_TABLES } = require('../database/resource-table-map')
const {
  IDENTITY_ALIAS_MAP,
  LEAF_IDENTITIES,
  canonicalResourceIdentity,
  identityToTableName,
} = require('../database/resource-identity')
const { SYSTEM_CATEGORY_SEED } = require('../database/category-ids')
const { PAGE_COMPATIBLE_RESOURCE_TYPES } = require('../database/resource-folder-repository')
const {
  galleryMediaKind, galleryMediaCount, collectGalleryCreatorNames, MEDIA_GROUP_GALLERY_PAGE_IDENTITIES,
} = require('../database/media-group-repository')
const { readLanGroupMembersTx, MAX_LAN_GROUP_MEMBERS } = require('../database/media-group-member-reader')
const { readCoverOverride } = require('../database/cover-override-repository')
const { readLanCategory } = require('./lan-categories')
const { visibleCatalogFrom, projectCatalogItem } = require('./lan-catalog')
const {
  hasSavedCoverHint,
  hasOriginalImageHint,
  hasLocalPreviewHint,
  hasExplicitCoverValue,
  readDisguiseMode,
} = require('./lan-cover')
const {
  ALLOWED_EXTENSIONS,
  COVER_FIELDS,
  MAX_COVER_FILE_SIZE,
  MAX_COVER_DIMENSION,
  detectImageFormat,
  isPathWithin,
  validateImageFileLayer1,
  validateImageLayer2,
  verifyDirectoryNotLinked,
} = require('../utils/folder-cover-cache')

const PAGE_SIZE = 24
const MAX_THUMBNAIL_EDGE = 320
const MAX_THUMBNAIL_BYTES = 512 * 1024
const FOLDER_ID_RE = /^[a-z0-9]{1,128}$/
const CATEGORY_BY_ID = new Map(SYSTEM_CATEGORY_SEED.map(category => [category.id, category]))
const PERSISTED_ROLES = Object.freeze([
  'main', 'cover', 'alternateVideo', 'gallery', 'subtitle', 'audioTrack', 'attachment',
])
const PERSISTED_ROLE_SET = new Set(PERSISTED_ROLES)
const COVER_HINT_FIELDS = [...COVER_FIELDS, 'favicon', 'resourcePath', 'storageBinding']

function hasTable(database, name) {
  return !!database.prepare(
    "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?",
  ).get(name)
}

function hasColumns(database, table, columns) {
  if (!hasTable(database, table)) return false
  try {
    const names = new Set(database.prepare('PRAGMA table_info("' + table + '")').all().map(row => row.name))
    return columns.every(column => names.has(column))
  } catch {
    return false
  }
}

function parseObject(value) {
  if (typeof value !== 'string') return null
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function safeText(value, maxLength = 180) {
  if (typeof value !== 'string') return ''
  return value.trim().slice(0, maxLength)
}

function pageNumber(value) {
  if (!Number.isSafeInteger(value) || value < 1 ||
      (value - 1) * PAGE_SIZE > Number.MAX_SAFE_INTEGER) {
    throw new Error('INVALID_PAGE')
  }
  return value
}

function visibleCategory(database, categoryId) {
  if (!hasColumns(database, 'categories', ['id', 'displayName', 'kind', 'isHidden'])) return null
  try {
    return readLanCategory(database, categoryId)
  } catch {
    return null
  }
}

function visibleCategoryIds(database) {
  if (!hasColumns(database, 'categories', ['id', 'displayName', 'kind', 'isHidden'])) return []
  const rows = database.prepare('SELECT id FROM categories WHERE isHidden = 0').all()
  return rows.map(row => visibleCategory(database, row.id)?.id).filter(Boolean)
}

function sqlValues(values) {
  return values.map(value => "'" + String(value).replace(/'/g, "''") + "'").join(', ')
}

function categoryPlaceholders(values) {
  return values.map(() => '?').join(', ')
}

function allowedCanonicalTypes(pageId) {
  const compatible = PAGE_COMPATIBLE_RESOURCE_TYPES[pageId]
  if (!compatible) return new Set()
  return new Set([...compatible].map(value => canonicalResourceIdentity(value) || value))
}

function allowedSqlTypes(pageIds) {
  const types = new Set()
  for (const pageId of pageIds) {
    for (const type of allowedCanonicalTypes(pageId)) types.add(type)
  }
  return [...new Set(Object.entries(IDENTITY_ALIAS_MAP)
    .filter(([, canonical]) => types.has(canonical))
    .map(([alias]) => alias))]
}

function allowedTableNames(pageId, database) {
  const tables = new Set()
  for (const type of allowedCanonicalTypes(pageId)) {
    const table = identityToTableName(type)
    if (table && RESOURCE_TABLES.has(table) && hasColumns(database, table, ['id', 'jsonData'])) {
      tables.add(table)
    }
  }
  return [...tables]
}

function canonicalFolderType(pageId, rawType) {
  const identity = canonicalResourceIdentity(rawType) || rawType
  return allowedCanonicalTypes(pageId).has(identity) ? identity : null
}

function folderPageFilter(pageIds, alias = 'f') {
  const pages = pageIds.filter(pageId => CATEGORY_BY_ID.has(pageId))
  if (pages.length === 0) return { sql: '0', params: [] }
  const clauses = []
  for (const pageId of pages) {
    const aliases = [...new Set(Object.entries(IDENTITY_ALIAS_MAP)
      .filter(([, canonical]) => allowedCanonicalTypes(pageId).has(canonical))
      .map(([name]) => name))]
    if (aliases.length === 0) continue
    clauses.push('(' + alias + '.pageId = ' + sqlValues([pageId]) +
      ' AND ' + alias + '.resourceType IN (' + sqlValues(aliases) + '))')
  }
  return { sql: clauses.length ? clauses.join(' OR ') : '0', params: [] }
}

function collectionReference(kind, id, pageId, databasePath) {
  if ((kind !== 'folder' && kind !== 'group') ||
      typeof id !== 'string' || !id ||
      typeof pageId !== 'string' || !pageId ||
      typeof databasePath !== 'string' || !databasePath) return null
  return { kind, id, pageId, databasePath }
}

function validReference(reference, kind, databasePath) {
  if (!reference || typeof reference !== 'object' || Array.isArray(reference)) return false
  const prototype = Object.getPrototypeOf(reference)
  const keys = Reflect.ownKeys(reference)
  const expectedKeys = ['kind', 'id', 'pageId', 'databasePath']
  return (prototype === Object.prototype || prototype === null) &&
    keys.length === expectedKeys.length &&
    keys.every(key => typeof key === 'string' && expectedKeys.includes(key)) &&
    reference.kind === kind &&
    typeof reference.id === 'string' && reference.id.length > 0 &&
    typeof reference.pageId === 'string' && reference.pageId.length > 0 &&
    reference.databasePath === databasePath
}

function resourceReference(id, type, databasePath) {
  const identity = canonicalResourceIdentity(type)
  if (!identity || !LEAF_IDENTITIES.has(identity) || typeof id !== 'string' || !id) return null
  return { kind: 'resource', id, type: identity, databasePath }
}

function fieldValue(value) {
  return value && typeof value === 'object' && Object.hasOwn(value, 'value') ? value.value : value
}

function hasResourceCover(resource, type, root, automaticCoversAllowed = false) {
  if (!resource || typeof resource !== 'object') return false
  const fields = type === 'website' ? [...COVER_FIELDS, 'favicon'] : COVER_FIELDS
  if (fields.some(field => hasSavedCoverHint(fieldValue(resource[field]), root))) return true
  const resourcePath = fieldValue(resource.resourcePath)
  return automaticCoversAllowed && !hasExplicitCoverValue(resource, type) &&
    ((type === 'singleImage' && hasOriginalImageHint(resourcePath)) ||
      hasLocalPreviewHint(resourcePath, fieldValue(resource.storageBinding)))
}

function selectedChildCoverReference(database, folder, databasePath, automaticCoversAllowed) {
  const selectedId = folder?.coverResourceId
  if (folder?.coverMode !== 'child-resource' || typeof selectedId !== 'string' || !selectedId) return null
  const tables = allowedTableNames(folder.pageId, database)
  let match = null
  for (const table of tables) {
    const row = database.prepare('SELECT id, jsonData FROM "' + table + '" WHERE id = ?').get(selectedId)
    if (!row) continue
    if (match) return null
    const data = parseObject(row.jsonData)
    const identity = canonicalResourceIdentity(data?.resourceType)
    if (!data || !identity || identityToTableName(identity) !== table ||
        !allowedCanonicalTypes(folder.pageId).has(identity) ||
        data.id !== selectedId || data.parentFolderId !== folder.id ||
        !hasResourceCover(data, identity, path.dirname(databasePath), automaticCoversAllowed)) return null
    match = resourceReference(selectedId, identity, databasePath)
  }
  return match
}

function safeCachedFolderCoverPath(value, folderId) {
  if (!FOLDER_ID_RE.test(String(folderId || '')) || typeof value !== 'string' ||
      value.length === 0 || value.length > 512 || value.includes('..') || value.includes('\\')) return null
  const prefix = 'cover/folders/' + folderId + '/'
  if (!value.startsWith(prefix)) return null
  const remainder = value.slice(prefix.length)
  if (!remainder || remainder.length > 255 || !/^[a-zA-Z0-9_.-]+$/.test(remainder) ||
      remainder === '.' || remainder === '..') return null
  const extension = path.extname(remainder).toLowerCase()
  if (!ALLOWED_EXTENSIONS.has(extension)) return null
  return value
}

function folderCoverReference(database, folderRow, folder, databasePath, automaticCoversAllowed) {
  if (!folderRow || !folder || typeof folderRow.id !== 'string') return null
  if (folder.coverMode === 'custom' &&
      safeCachedFolderCoverPath(folder.cachedCoverPath, folderRow.id)) {
    return {
      kind: 'folder-cover',
      id: folderRow.id,
      pageId: folderRow.pageId,
      databasePath,
    }
  }
  return selectedChildCoverReference(
    database, { ...folder, id: folderRow.id, pageId: folderRow.pageId }, databasePath, automaticCoversAllowed,
  )
}

function folderChildCounts(database, pageId, folderIds) {
  const counts = new Map(folderIds.map(id => [id, { folders: 0, resources: 0 }]))
  if (!folderIds.length) return counts

  if (hasColumns(database, 'resource_folders', ['id', 'pageId', 'resourceType', 'jsonData'])) {
    const aliases = [...new Set(Object.entries(IDENTITY_ALIAS_MAP)
      .filter(([, canonical]) => allowedCanonicalTypes(pageId).has(canonical))
      .map(([alias]) => alias))]
    if (aliases.length) {
      const rows = database.prepare(
        "SELECT CASE WHEN json_valid(jsonData) THEN json_extract(jsonData, '$.parentFolderId') END AS parentId, " +
        'COUNT(*) AS count FROM resource_folders WHERE pageId = ? AND resourceType IN (' +
        sqlValues(aliases) + ') AND json_valid(jsonData) = 1 AND ' +
        "CASE WHEN json_valid(jsonData) THEN json_extract(jsonData, '$.parentFolderId') END IN (" +
        categoryPlaceholders(folderIds) + ') GROUP BY parentId',
      ).all(pageId, ...folderIds)
      for (const row of rows) {
        const current = counts.get(row.parentId)
        if (current) current.folders = row.count
      }
    }
  }

  const tables = allowedTableNames(pageId, database)
  const types = [...allowedCanonicalTypes(pageId)].filter(type =>
    identityToTableName(type) && tables.includes(identityToTableName(type)),
  )
  if (tables.length && types.length) {
    const from = visibleCatalogFrom(tables)
    const rows = database.prepare(
      "SELECT CASE WHEN json_valid(catalog.jsonData) THEN json_extract(catalog.jsonData, '$.parentFolderId') END AS parentId, " +
      'COUNT(*) AS count' + from +
      ' AND catalog.type IN (' + sqlValues(types) + ')' +
      " AND CASE WHEN json_valid(catalog.jsonData) THEN json_extract(catalog.jsonData, '$.parentFolderId') END IN (" +
      categoryPlaceholders(folderIds) + ') GROUP BY parentId',
    ).all(...folderIds)
    for (const row of rows) {
      const current = counts.get(row.parentId)
      if (current) current.resources = row.count
    }
  }
  return counts
}

function resourceNameJoins(database, memberAlias, identities = LEAF_IDENTITIES) {
  const joins = []
  const names = []
  for (const identity of identities) {
    const table = identityToTableName(identity)
    if (!table || !RESOURCE_TABLES.has(table) ||
        !hasColumns(database, table, ['id', 'jsonData'])) continue
    const aliases = Object.entries(IDENTITY_ALIAS_MAP)
      .filter(([, canonical]) => canonical === identity).map(([alias]) => alias)
    if (!aliases.length) continue
    const resourceAlias = 'main_resource_' + joins.length
    const json = resourceAlias + '.jsonData'
    joins.push(' LEFT JOIN "' + table + '" AS ' + resourceAlias +
      ' ON ' + resourceAlias + '.id = ' + memberAlias + '.resourceId' +
      ' AND ' + memberAlias + '.resourceType IN (' + sqlValues(aliases) + ')' +
      ' AND CASE WHEN json_valid(' + json + ") THEN json_type(" + json + ", '$.id') = 'text'" +
      " AND json_extract(" + json + ", '$.id') = " + memberAlias + '.resourceId' +
      " AND json_extract(" + json + ", '$.resourceType') IN (" + sqlValues(aliases) + ') END')
    names.push("CASE WHEN typeof(json_extract(" + json + ", '$.name')) = 'text' THEN json_extract(" +
      json + ", '$.name') END")
  }
  return {
    joins: joins.join(''),
    name: names.length > 1 ? 'COALESCE(' + names.join(', ') + ')' : names[0] ?? 'NULL',
  }
}

function collectionUnion(database, visibleIds, folderScope = visibleIds, crossCategory, crossIdentities) {
  const parts = []
  const systemIds = folderScope.filter(id => CATEGORY_BY_ID.has(id))
  const folderShape = ['id', 'pageId', 'resourceType', 'jsonData']
  if (systemIds.length && hasColumns(database, 'resource_folders', folderShape)) {
    const pageFilter = folderPageFilter(systemIds, 'f')
    parts.push(
      "SELECT 'folder' AS kind, f.id AS id, f.pageId AS pageId, " +
      "CASE WHEN typeof(json_extract(f.jsonData, '$.name')) = 'text' " +
      "THEN substr(trim(json_extract(f.jsonData, '$.name')), 1, 180) ELSE '' END AS title, " +
      'f.resourceType AS collectionType, f.jsonData AS collectionJson, ' +
      'NULL AS version, NULL AS creatorName ' +
      'FROM resource_folders AS f WHERE (' + pageFilter.sql + ')' +
      ' AND json_valid(f.jsonData) = 1 AND ' +
      "CASE WHEN json_valid(f.jsonData) THEN json_extract(f.jsonData, '$.parentFolderId') END IS NULL",
    )
  }

  const groupShape = ['id', 'pageId', 'displayName', 'version']
  if (visibleIds.length && hasColumns(database, 'media_groups', groupShape) &&
      hasColumns(database, 'media_group_members', ['id', 'groupId', 'resourceType', 'resourceId', 'role', 'sortOrder'])) {
    const main = resourceNameJoins(database, 'main_member')
    const creatorColumn = hasColumns(database, 'media_groups', ['creatorName']) ? 'g.creatorName' : 'NULL'
    const crossMember = crossIdentities && resourceNameJoins(database, 'candidate', crossIdentities)
    parts.push(
      "SELECT 'group' AS kind, g.id AS id, g.pageId AS pageId, " +
      "CASE WHEN typeof(g.displayName) = 'text' AND length(trim(g.displayName)) > 0 " +
      'THEN substr(trim(g.displayName), 1, 180) ' +
      'WHEN typeof(' + main.name + ") = 'text' AND length(trim(" + main.name + ')) > 0 ' +
      'THEN substr(trim(' + main.name + "), 1, 180) ELSE '' END AS title, " +
      'NULL AS collectionType, NULL AS collectionJson, ' +
      'g.version, ' + creatorColumn + ' AS creatorName ' +
      'FROM media_groups AS g ' +
      'LEFT JOIN media_group_members AS main_member ON main_member.id = (' +
      "SELECT m.id FROM media_group_members AS m WHERE m.groupId = g.id AND m.role = 'main' " +
      'ORDER BY m.sortOrder, m.id LIMIT 1) ' + main.joins +
      ' WHERE g.pageId IN (' + categoryPlaceholders(visibleIds) + ')' +
      " AND typeof(g.version) = 'integer' AND g.version BETWEEN 0 AND " + Number.MAX_SAFE_INTEGER +
      ' AND NOT EXISTS (SELECT 1 FROM media_group_members AS overflow_member' +
      ' WHERE overflow_member.groupId = g.id LIMIT 1 OFFSET ' + MAX_LAN_GROUP_MEMBERS + ')' +
      (crossMember
        ? ' AND (g.pageId = ' + sqlValues([crossCategory]) +
          ' OR EXISTS (SELECT 1 FROM media_group_members AS candidate' + crossMember.joins +
          ' WHERE candidate.groupId = g.id AND candidate.role IN (' + sqlValues(PERSISTED_ROLES) + ')' +
          " AND typeof(candidate.sortOrder) = 'integer'" +
          ' AND candidate.sortOrder BETWEEN -9007199254740991 AND 9007199254740991' +
          ' AND lan_visible_member_name(' + crossMember.name + ') = 1))'
        : ''),
    )
  }
  return parts
}

function readRootCollections(database, databasePath, visibleIds, page, creator, media, category) {
  const automaticCoversAllowed = readDisguiseMode(database) === false
  if (!visibleIds.length) return { items: [], total: 0, page, pageSize: PAGE_SIZE }
  const crossIdentities = Object.hasOwn(MEDIA_GROUP_GALLERY_PAGE_IDENTITIES, category)
    ? MEDIA_GROUP_GALLERY_PAGE_IDENTITIES[category] : null
  if (crossIdentities) {
    database.function('lan_visible_member_name', { deterministic: true }, name => Number(Boolean(safeText(name))))
  }
  const parts = collectionUnion(database, visibleIds, category ? [category] : visibleIds, category, crossIdentities)
  if (!parts.length) return { items: [], total: 0, page, pageSize: PAGE_SIZE }
  const unionSql = '(' + parts.join(' UNION ALL ') + ')'
  const bind = parts.some(part => part.includes('FROM media_groups AS g')) ? [...visibleIds] : []
  const order = ' ORDER BY title COLLATE NOCASE, title, kind, id'
  const lowerCreator = creator?.toLocaleLowerCase()
  const creators = new Map()
  function rememberCreator(value) {
    const name = collectGalleryCreatorNames(null, value)[0]
    if (name && creators.size < 256 && !creators.has(name.toLocaleLowerCase())) {
      creators.set(name.toLocaleLowerCase(), name)
    }
  }
  for (const { creatorName } of database.prepare(
    "SELECT DISTINCT creatorName FROM " + unionSql + " WHERE kind = 'group' ORDER BY creatorName",
  ).iterate(...bind)) {
    rememberCreator(creatorName)
    if (creators.size >= 256) break
  }
  const predicates = []
  const filters = [...bind]
  if (lowerCreator || media) predicates.push("kind = 'group'")
  if (lowerCreator) {
    database.function('lan_creator_key', { deterministic: true }, value =>
      collectGalleryCreatorNames(null, value)[0]?.toLocaleLowerCase() ?? '')
    predicates.push('lan_creator_key(creatorName) = ?')
    filters.push(lowerCreator)
  }
  const source = ' FROM ' + unionSql + (predicates.length ? ' WHERE ' + predicates.join(' AND ') : '')
  const offset = (page - 1) * PAGE_SIZE
  let total
  let rows
  if (media) {
    total = 0
    rows = []
    for (const row of database.prepare('SELECT *' + source + order).iterate(...filters)) {
      const projection = groupProjection(database, databasePath, row, automaticCoversAllowed)
      if (!projection?.items.some(item => matchesMedia(item, media))) continue
      if (total >= offset && rows.length < PAGE_SIZE) rows.push({ ...row, projection })
      total++
    }
  } else {
    total = database.prepare('SELECT COUNT(*) AS total' + source).get(...filters).total
    rows = database.prepare('SELECT *' + source + order + ' LIMIT ? OFFSET ?')
      .all(...filters, PAGE_SIZE, offset)
  }
  const folders = rows.filter(row => row.kind === 'folder')
  const countsByFolder = new Map()
  for (const pageId of new Set(folders.map(row => row.pageId))) {
    const pageFolders = folders.filter(row => row.pageId === pageId)
    const counts = folderChildCounts(database, pageId, pageFolders.map(row => row.id))
    for (const [id, value] of counts) countsByFolder.set(id, value)
  }

  const items = rows.map(row => {
    if (row.kind === 'folder') {
      const folder = parseObject(row.collectionJson)
      const type = canonicalFolderType(row.pageId, row.collectionType)
      if (!folder || !type || !FOLDER_ID_RE.test(String(row.id))) return null
      const folderRow = { id: row.id, pageId: row.pageId }
      const coverReference = folderCoverReference(database, folderRow, folder, databasePath, automaticCoversAllowed)
      return {
        kind: 'folder',
        title: safeText(row.title),
        pageId: row.pageId,
        type,
        counts: countsByFolder.get(row.id) || { folders: 0, resources: 0 },
        collectionReference: collectionReference('folder', row.id, row.pageId, databasePath),
        ...(coverReference ? { coverReference } : {}),
      }
    }
    if (row.kind !== 'group' || !row.id) return null
    const group = row.projection ?? groupProjection(database, databasePath, row, automaticCoversAllowed)
    if (!group) return null
    const { counts, mediaCounts, creatorName, coverReference, fallbackCoverReferences } = group
    return {
      kind: 'group',
      title: safeText(row.title),
      pageId: row.pageId,
      counts, mediaCounts, creatorName,
      collectionReference: collectionReference('group', row.id, row.pageId, databasePath),
      ...(coverReference ? { coverReference, fallbackCoverReferences } : {}),
    }
  }).filter(Boolean)

  return { items, total, page, pageSize: PAGE_SIZE, creators: [...creators.values()].sort((left, right) => left.localeCompare(right)) }
}

function resourceCoverHintSql() {
  return COVER_HINT_FIELDS.map(field => {
    if (field === 'storageBinding') {
      return "substr(CASE WHEN json_valid(catalog.jsonData) AND json_type(catalog.jsonData, '$.storageBinding') = 'object' " +
        "THEN json_extract(catalog.jsonData, '$.storageBinding') END, 1, 8193) AS cover_storageBinding"
    }
    const key = '$.' + field
    const escaped = key.replace(/'/g, "''")
    return 'substr(CASE WHEN json_valid(catalog.jsonData) THEN ' +
      "CASE json_type(catalog.jsonData, '" + escaped + "') WHEN 'object' THEN json_extract(catalog.jsonData, '" +
      escaped + ".value') ELSE json_extract(catalog.jsonData, '" + escaped +
      "') END END, 1, 4097) AS cover_" + field
  }).join(', ')
}

function durationSql() {
  return "CASE WHEN catalog.type IN ('audio', 'video') THEN CASE " +
    "WHEN json_type(catalog.jsonData, '$.duration') IN ('integer', 'real') " +
    "THEN json_extract(catalog.jsonData, '$.duration') " +
    "WHEN json_type(catalog.jsonData, '$.duration.value') IN ('integer', 'real') " +
    "THEN json_extract(catalog.jsonData, '$.duration.value') END END"
}

function projectResourceItem(row, databasePath, automaticCoversAllowed) {
  const type = canonicalResourceIdentity(row.type)
  const id = typeof row.id === 'string' ? row.id : ''
  if (!type || !id) return null
  const projected = projectCatalogItem({
    name: safeText(row.name),
    type,
    tags: row.tags,
  })
  const duration = Math.floor(row.duration)
  if (Number.isSafeInteger(duration) && duration > 0 && duration <= 2147483647) {
    projected.durationSeconds = duration
  }
  const resourceRef = resourceReference(id, type, databasePath)
  if (!resourceRef) return null
  const root = path.dirname(databasePath)
  const coverFields = type === 'website' ? [...COVER_FIELDS, 'favicon'] : COVER_FIELDS
  const manualFields = Object.fromEntries(coverFields.map(field => [field, row['cover_' + field]]))
  const hinted = coverFields.some(field => hasSavedCoverHint(row['cover_' + field], root)) ||
    (automaticCoversAllowed && !hasExplicitCoverValue(manualFields, type) &&
      ((type === 'singleImage' && hasOriginalImageHint(row.cover_resourcePath)) ||
        hasLocalPreviewHint(row.cover_resourcePath, row.cover_storageBinding)))
  const coverRef = hinted ? resourceRef : null
  return {
    kind: 'resource',
    status: 'ready',
    resource: projected,
    resourceReference: resourceRef,
    ...(coverRef ? { coverReference: coverRef } : {}),
  }
}

function projectFolderChild(database, row, databasePath, pageId, counts, automaticCoversAllowed) {
  const type = canonicalFolderType(pageId, row.type)
  if (!type || typeof row.id !== 'string' || !FOLDER_ID_RE.test(row.id)) return null
  const title = safeText(row.name)
  const projected = projectCatalogItem({ name: title, type, tags: row.tags })
  const parsed = parseObject(row.folderJson)
  const folderRow = { id: row.id, pageId }
  const coverReference = parsed
    ? folderCoverReference(database, folderRow, parsed, databasePath, automaticCoversAllowed)
    : null
  return {
    kind: 'folder',
    title,
    type,
    pageId,
    counts: counts || { folders: 0, resources: 0 },
    resource: projected,
    collectionReference: collectionReference('folder', row.id, pageId, databasePath),
    ...(coverReference ? { coverReference } : {}),
  }
}

function folderChildPage(database, folder, databasePath, page, automaticCoversAllowed) {
  const pageId = folder.pageId
  const types = [...allowedCanonicalTypes(pageId)]
  const tables = allowedTableNames(pageId, database)
  const offset = (page - 1) * PAGE_SIZE
  const aliases = [...new Set(Object.entries(IDENTITY_ALIAS_MAP)
    .filter(([, canonical]) => allowedCanonicalTypes(pageId).has(canonical))
    .map(([alias]) => alias))]
  const folderAvailable = aliases.length > 0 &&
    hasColumns(database, 'resource_folders', ['id', 'pageId', 'resourceType', 'jsonData'])
  const resourceAvailable = tables.length > 0

  let folderTotal = 0
  if (folderAvailable) {
    folderTotal = database.prepare(
      "SELECT COUNT(*) AS total FROM resource_folders WHERE pageId = ? AND resourceType IN (" +
      sqlValues(aliases) + ') AND json_valid(jsonData) = 1 AND ' +
      "CASE WHEN json_valid(jsonData) THEN json_extract(jsonData, '$.parentFolderId') END = ?",
    ).get(pageId, folder.id).total
  }

  const catalogFrom = resourceAvailable ? visibleCatalogFrom(tables) : ''
  const typeClause = types.length ? 'catalog.type IN (' + sqlValues(types) + ')' : '0'
  let resourceTotal = 0
  if (resourceAvailable) {
    resourceTotal = database.prepare(
      'SELECT COUNT(*) AS total' + catalogFrom +
      ' AND ' + typeClause +
      " AND CASE WHEN json_valid(catalog.jsonData) THEN json_extract(catalog.jsonData, '$.parentFolderId') END = ?",
    ).get(folder.id).total
  }
  const total = folderTotal + resourceTotal
  if (!total) return { items: [], counts: { folders: 0, resources: 0 }, total: 0, page, pageSize: PAGE_SIZE }

  const unions = []
  if (folderAvailable) {
    unions.push(
      "SELECT 'folder' AS kind, id, resourceType AS type, " +
      "CASE WHEN typeof(json_extract(jsonData, '$.name')) = 'text' THEN json_extract(jsonData, '$.name') ELSE '' END AS name, " +
      "CASE WHEN json_type(jsonData, '$.tags') = 'array' THEN json_extract(jsonData, '$.tags') END AS tags, " +
      'NULL AS duration, jsonData AS folderJson, ' +
      COVER_HINT_FIELDS.map(field => 'NULL AS cover_' + field).join(', ') +
      ' FROM resource_folders WHERE pageId = ' + sqlValues([pageId]) +
      ' AND resourceType IN (' + sqlValues(aliases) + ') AND json_valid(jsonData) = 1 AND ' +
      "CASE WHEN json_valid(jsonData) THEN json_extract(jsonData, '$.parentFolderId') END = " + sqlValues([folder.id]),
    )
  }
  if (resourceAvailable) {
    unions.push(
      "SELECT 'resource' AS kind, catalog.id, catalog.type, catalog.name, catalog.tags, " +
      durationSql() + ' AS duration, NULL AS folderJson, ' + resourceCoverHintSql() +
      catalogFrom + ' AND ' + typeClause +
      " AND CASE WHEN json_valid(catalog.jsonData) THEN json_extract(catalog.jsonData, '$.parentFolderId') END = " +
      sqlValues([folder.id]),
    )
  }
  const unionSql = '(' + unions.join(' UNION ALL ') + ')'
  const rows = database.prepare(
    'SELECT * FROM ' + unionSql +
    ' ORDER BY name COLLATE NOCASE, name, kind, type, id LIMIT ? OFFSET ?',
  ).all(PAGE_SIZE, offset)
  const childFolders = rows.filter(row => row.kind === 'folder')
  const childCounts = folderChildCounts(
    database,
    pageId,
    childFolders.map(row => row.id),
  )
  const items = rows.map(row => row.kind === 'folder'
    ? projectFolderChild(database, row, databasePath, pageId, childCounts.get(row.id), automaticCoversAllowed)
    : projectResourceItem(row, databasePath, automaticCoversAllowed)).filter(Boolean)
  return {
    items,
    counts: { folders: folderTotal, resources: resourceTotal },
    total,
    page,
    pageSize: PAGE_SIZE,
  }
}

function folderParentReference(database, folder, databasePath) {
  if (typeof folder.parentFolderId !== 'string' || !folder.parentFolderId ||
      !hasColumns(database, 'resource_folders', ['id', 'pageId', 'resourceType', 'jsonData'])) return null
  const row = database.prepare(
    'SELECT id, pageId, resourceType, jsonData FROM resource_folders WHERE id = ? AND pageId = ?',
  ).get(folder.parentFolderId, folder.pageId)
  const parent = parseObject(row?.jsonData)
  if (!row || !parent || !canonicalFolderType(row.pageId, row.resourceType)) return null
  return collectionReference('folder', row.id, row.pageId, databasePath)
}

function groupTitle(group, members) {
  const explicit = safeText(group.displayName)
  if (explicit) return explicit
  const main = members.find(member => member.role === 'main' && member.status === 'ready')
  return safeText(main?.resource?.name)
}

function projectGroupMember(member, databasePath, automaticCoversAllowed) {
  if (!PERSISTED_ROLE_SET.has(member.role) || !Number.isSafeInteger(member.sortOrder)) return null
  if (member.status !== 'ready') {
    return {
      kind: 'resource',
      role: member.role,
      sortOrder: member.sortOrder,
      status: member.status === 'missing' ? 'missing' : 'invalid',
    }
  }
  const identity = canonicalResourceIdentity(member.resourceType)
  if (!identity || !LEAF_IDENTITIES.has(identity)) {
    return { kind: 'resource', role: member.role, sortOrder: member.sortOrder, status: 'invalid' }
  }
  const record = member.resource
  const name = safeText(record?.name)
  if (!name) return { kind: 'resource', role: member.role, sortOrder: member.sortOrder, status: 'invalid' }
  const resource = projectCatalogItem({
    name,
    type: identity,
    tags: JSON.stringify(Array.isArray(record?.tags) ? record.tags : []),
  })
  const mediaKind = galleryMediaKind(identity, record)
  if (mediaKind) resource.mediaKind = mediaKind
  const durationValue = fieldValue(record?.duration)
  const duration = identity === 'audio' || identity === 'video'
    ? Math.floor(durationValue)
    : NaN
  if (Number.isSafeInteger(duration) && duration > 0 && duration <= 2147483647) {
    resource.durationSeconds = duration
  }
  const reference = resourceReference(member.resourceId, identity, databasePath)
  if (!reference) return { kind: 'resource', role: member.role, sortOrder: member.sortOrder, status: 'invalid' }
  const coverReference = hasResourceCover(
    record, identity, path.dirname(databasePath), automaticCoversAllowed,
  ) ? reference : null
  return {
    kind: 'resource',
    role: member.role,
    sortOrder: member.sortOrder,
    status: 'ready',
    resource,
    resourceReference: reference,
    ...(coverReference ? { coverReference } : {}),
  }
}

function matchesMedia(item, media) {
  const kind = item.resource?.mediaKind
  return media === 'images' ? kind === 'image' || kind === 'album' : kind === media
}

function groupProjection(database, databasePath, group, automaticCoversAllowed) {
  const snapshot = readLanGroupMembersTx(database, { groupId: group.id, expectedVersion: group.version })
  if (!snapshot?.ok) return null
  const roleCounts = {}
  const mediaCounts = { still: 0, gif: 0, video: 0 }
  const candidates = []
  const items = []
  const seen = new Set()
  for (const member of snapshot.data.members) {
    const item = projectGroupMember(member, databasePath, automaticCoversAllowed)
    if (!item) continue
    const reference = item.resourceReference
    const key = reference && JSON.stringify([reference.type, reference.id])
    roleCounts[item.role] = (roleCounts[item.role] ?? 0) + 1
    const kind = item.resource?.mediaKind
    if (item.coverReference && (kind || item.role === 'cover')) candidates.push(item)
    if (key && seen.has(key)) continue
    if (key) seen.add(key)
    items.push(item)
    if (kind) {
      const countKey = kind === 'album' || kind === 'image' ? 'still' : kind
      mediaCounts[countKey] = Math.min(Number.MAX_SAFE_INTEGER,
        mediaCounts[countKey] + galleryMediaCount(kind, member.resource))
    }
  }
  const coverReferences = []
  const seenCover = new Set()
  const prioritized = [
    ...candidates.filter(item => item.role === 'cover'),
    ...candidates.filter(item => item.role === 'main'),
    ...candidates,
  ]
  for (const { coverReference } of prioritized) {
    const key = JSON.stringify([coverReference.type, coverReference.id])
    if (seenCover.has(key)) continue
    seenCover.add(key)
    coverReferences.push(coverReference)
    if (coverReferences.length >= 12) break
  }
  const override = automaticCoversAllowed
    ? readCoverOverride(database, { targetKind: 'media_group', targetType: '', targetId: group.id })
    : null
  const [memberCover, ...fallbackCoverReferences] = coverReferences
  const coverReference = override?.coverFileName && Number.isSafeInteger(override.updatedAtMs)
    ? {
        ...collectionReference('group', group.id, group.pageId, databasePath),
        kind: 'group-cover-override',
        groupVersion: group.version,
        coverVersion: override.updatedAtMs,
        coverFileName: override.coverFileName,
        candidates: coverReferences,
      }
    : memberCover
  return {
    items, mediaCounts, coverReference, fallbackCoverReferences,
    creatorName: collectGalleryCreatorNames(null, group.creatorName)[0] ?? '',
    counts: { members: Object.values(roleCounts).reduce((sum, count) => sum + count, 0), roles: roleCounts },
    title: groupTitle(group, snapshot.data.members),
  }
}

function readGroupCollection(database, databasePath, reference, page, media) {
  if (!hasColumns(database, 'media_groups', ['id', 'pageId', 'displayName', 'version']) ||
      !hasColumns(database, 'media_group_members', ['id', 'groupId', 'resourceType', 'resourceId', 'role', 'sortOrder'])) return null
  if (!visibleCategory(database, reference.pageId)) return null
  const creatorColumn = hasColumns(database, 'media_groups', ['creatorName']) ? 'creatorName' : 'NULL AS creatorName'
  const group = database.prepare(
    'SELECT id, pageId, displayName, version, ' + creatorColumn + ' FROM media_groups WHERE id = ? AND pageId = ?',
  ).get(reference.id, reference.pageId)
  if (!group || !Number.isSafeInteger(group.version) || group.version < 0) return null
  const projection = groupProjection(database, databasePath, group, readDisguiseMode(database) === false)
  if (!projection) return null
  const items = media ? projection.items.filter(item => matchesMedia(item, media)) : projection.items
  const offset = (page - 1) * PAGE_SIZE
  return {
    kind: 'group',
    ...projection,
    pageId: group.pageId,
    items: items.slice(offset, offset + PAGE_SIZE),
    total: items.length,
    page,
    pageSize: PAGE_SIZE,
  }
}

function readFolderCollection(database, databasePath, reference, page) {
  if (!hasColumns(database, 'resource_folders', ['id', 'pageId', 'resourceType', 'jsonData'])) return null
  if (!CATEGORY_BY_ID.has(reference.pageId) || !visibleCategory(database, reference.pageId)) return null
  const row = database.prepare(
    'SELECT id, pageId, resourceType, jsonData FROM resource_folders WHERE id = ? AND pageId = ?',
  ).get(reference.id, reference.pageId)
  const folder = parseObject(row?.jsonData)
  if (!row || !folder || !canonicalFolderType(row.pageId, row.resourceType) ||
      !FOLDER_ID_RE.test(String(row.id))) return null
  const automaticCoversAllowed = readDisguiseMode(database) === false
  const childPage = folderChildPage(
    database, { ...folder, id: row.id, pageId: row.pageId }, databasePath, page, automaticCoversAllowed,
  )
  const parentReference = folderParentReference(
    database,
    { ...folder, id: row.id, pageId: row.pageId },
    databasePath,
  )
  const coverReference = folderCoverReference(database, row, folder, databasePath, automaticCoversAllowed)
  return {
    kind: 'folder',
    title: safeText(folder.name),
    pageId: row.pageId,
    type: canonicalFolderType(row.pageId, row.resourceType),
    counts: childPage.counts,
    items: childPage.items,
    total: childPage.total,
    page: childPage.page,
    pageSize: childPage.pageSize,
    parentReference,
    ...(coverReference ? { coverReference } : {}),
  }
}

function readCustomFolderCover(database, databasePath, reference, decode) {
  if (!validReference(reference, 'folder-cover', databasePath) ||
      !FOLDER_ID_RE.test(reference.id) || !CATEGORY_BY_ID.has(reference.pageId) ||
      !visibleCategory(database, reference.pageId) ||
      !hasColumns(database, 'resource_folders', ['id', 'pageId', 'resourceType', 'jsonData'])) return null
  const row = database.prepare(
    'SELECT id, pageId, resourceType, jsonData FROM resource_folders WHERE id = ? AND pageId = ?',
  ).get(reference.id, reference.pageId)
  const folder = parseObject(row?.jsonData)
  if (!row || !folder || folder.coverMode !== 'custom' ||
      !canonicalFolderType(row.pageId, row.resourceType)) return null
  const relative = safeCachedFolderCoverPath(folder.cachedCoverPath, row.id)
  if (!relative) return null

  const saveDataRoot = path.resolve(path.dirname(databasePath))
  const expectedFolder = path.resolve(saveDataRoot, 'cover', 'folders', row.id)
  const filePath = path.resolve(saveDataRoot, ...relative.split('/'))
  if (!isPathWithin(expectedFolder, saveDataRoot) || !isPathWithin(filePath, expectedFolder)) return null
  for (const directory of [
    path.join(saveDataRoot, 'cover'),
    path.join(saveDataRoot, 'cover', 'folders'),
    expectedFolder,
  ]) {
    const checked = verifyDirectoryNotLinked(directory, saveDataRoot)
    if (!checked.ok || !checked.realPath) return null
  }
  try {
    const rootReal = fs.realpathSync(saveDataRoot)
    const folderReal = fs.realpathSync(expectedFolder)
    const fileLink = fs.lstatSync(filePath)
    if (!fileLink.isFile() || fileLink.isSymbolicLink()) return null
    const fileReal = fs.realpathSync(filePath)
    if (!isPathWithin(folderReal, rootReal) || !isPathWithin(fileReal, folderReal)) return null
  } catch {
    return null
  }

  const layer1 = validateImageFileLayer1(filePath)
  if (!layer1.ok || layer1.buffer.length > MAX_COVER_FILE_SIZE) return null
  const detected = detectImageFormat(layer1.buffer)
  if (!detected || !ALLOWED_EXTENSIONS.has(detected.ext)) return null
  const decoded = decode(layer1.buffer, detected.ext)
  if (!decoded?.ok || !decoded.image || !decoded.size ||
      decoded.size.width <= 0 || decoded.size.height <= 0 ||
      decoded.size.width > MAX_COVER_DIMENSION || decoded.size.height > MAX_COVER_DIMENSION) return null
  try {
    const edge = Math.max(decoded.size.width, decoded.size.height)
    const image = edge > MAX_THUMBNAIL_EDGE
      ? decoded.image.resize(decoded.size.width >= decoded.size.height
        ? { width: MAX_THUMBNAIL_EDGE }
        : { height: MAX_THUMBNAIL_EDGE })
      : decoded.image
    const thumbnail = image.toPNG()
    return Buffer.isBuffer(thumbnail) && thumbnail.length > 0 && thumbnail.length <= MAX_THUMBNAIL_BYTES
      ? thumbnail
      : null
  } catch {
    return null
  }
}

function createLanCollectionsReader({ Database, resolveDatabasePath, decode = validateImageLayer2 }) {
  function withDatabase(callback) {
    const databasePath = resolveDatabasePath()
    if (typeof databasePath !== 'string' || !databasePath) return null
    const database = new Database(databasePath, {
      readonly: true,
      fileMustExist: true,
      timeout: 200,
    })
    try {
      return database.transaction(() => callback(database, databasePath))()
    } finally {
      database.close()
    }
  }

  function readCollections({ category, page, creator, media }) {
    const currentPage = pageNumber(page)
    return withDatabase((database, databasePath) => {
      if (category !== undefined && category !== null && !visibleCategory(database, category)) return null
      const visibleIds = !category || Object.hasOwn(MEDIA_GROUP_GALLERY_PAGE_IDENTITIES, category)
        ? visibleCategoryIds(database)
        : [category]
      return readRootCollections(database, databasePath, visibleIds, currentPage, creator, media, category)
    })
  }

  function readCollection({ collectionReference: reference, page, media }) {
    const currentPage = pageNumber(page)
    return withDatabase((database, databasePath) => {
      if (!reference || (reference.kind !== 'folder' && reference.kind !== 'group') ||
          !validReference(reference, reference.kind, databasePath)) return null
      return reference.kind === 'folder'
        ? readFolderCollection(database, databasePath, reference, currentPage)
        : readGroupCollection(database, databasePath, reference, currentPage, media)
    })
  }

  async function readFolderCover(reference) {
    const currentPath = resolveDatabasePath()
    if (typeof currentPath !== 'string' || !currentPath ||
        !validReference(reference, 'folder-cover', currentPath)) return null
    const database = new Database(currentPath, { readonly: true, fileMustExist: true, timeout: 200 })
    try {
      return database.transaction(() =>
        readCustomFolderCover(database, currentPath, reference, decode),
      )()
    } finally {
      database.close()
    }
  }

  return { readCollections, readCollection, readFolderCover }
}

module.exports = {
  createLanCollectionsReader,
  PAGE_SIZE,
  MAX_THUMBNAIL_EDGE,
  MAX_THUMBNAIL_BYTES,
}
