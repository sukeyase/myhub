'use strict'

const { randomUUID } = require('node:crypto')
const { ordinaryLibraryIdentityAllowed } = require('./library-policy-repository')
const { canonicalResourceIdentity } = require('./resource-identity')
const { RESOURCE_TABLES } = require('./resource-table-map')
const { canonicalizeTag } = require('../utils/tag-normalization')
const { ensureFacetSchema, facetsCte, attachSources, registerSearchFold, searchKey } = require('./facet-index-repository')

const kindByDimension = { character: 'character', creator: 'creator', series: 'work' }
const kinds = new Set(Object.values(kindByDimension))
const dimensions = new Set([...Object.keys(kindByDimension), 'tag'])
const roles = new Set(['featured', 'member', 'attachment'])
const text = (value, limit) => typeof value === 'string' && value.length <= limit && !value.includes('\0')
const nonempty = (value, limit) => text(value, limit) && value.trim().length > 0
const record = value => value && typeof value === 'object' && !Array.isArray(value)
const only = (value, keys) => record(value) && Object.keys(value).every(key => keys.includes(key))
const json = JSON.stringify
const parse = JSON.parse
const good = fields => ({ success: true, ...fields })
const fail = error => ({ success: false, error })
const invalid = fail('INVALID_INPUT')
const policyDenied = fail('LIBRARY_POLICY_DENIED')
const missing = fail('NOT_FOUND')
const canonical = value => canonicalizeTag(value)?.tagCanonical
const resourceType = value => value === 'mediaGroup' ? value : canonicalResourceIdentity(value)

function ensureDossierSchema(db) {
  if (db.pragma('user_version', { simple: true }) !== 8) return false
  db.exec(`
    CREATE TABLE IF NOT EXISTS resource_dossiers (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('character','creator','work')),
      title TEXT NOT NULL, subtitle TEXT NOT NULL, aliasesJson TEXT NOT NULL,
      avatarSourceJson TEXT, bannerSourceJson TEXT, attributesJson TEXT NOT NULL,
      bioText TEXT NOT NULL, tagsJson TEXT NOT NULL, relatedDossierIdsJson TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK(rating BETWEEN 0 AND 5), pinned INTEGER NOT NULL CHECK(pinned IN (0,1)),
      createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS resource_dossier_links (
      dossierId TEXT NOT NULL REFERENCES resource_dossiers(id) ON DELETE CASCADE,
      entityKind TEXT NOT NULL CHECK(entityKind IN ('resource','media_group')),
      resourceType TEXT NOT NULL DEFAULT '', resourceId TEXT NOT NULL DEFAULT '', groupId TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL CHECK(role IN ('featured','member','attachment')), sortOrder INTEGER NOT NULL,
      CHECK((entityKind='resource' AND resourceType<>'' AND resourceId<>'' AND groupId='') OR
        (entityKind='media_group' AND groupId<>'' AND resourceType='' AND resourceId='')),
      PRIMARY KEY(dossierId, entityKind, resourceType, resourceId, groupId)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS resource_dossier_rules (
      dossierId TEXT NOT NULL REFERENCES resource_dossiers(id) ON DELETE CASCADE,
      ruleKind TEXT NOT NULL CHECK(ruleKind IN ('facet','keyword')),
      dimension TEXT NOT NULL DEFAULT '', canonical TEXT NOT NULL DEFAULT '', keyword TEXT NOT NULL DEFAULT '',
      PRIMARY KEY(dossierId, ruleKind, dimension, canonical, keyword)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS dossier_facet_rules ON resource_dossier_rules(dimension,canonical,dossierId);
  `)
  return true
}

function ready(db) {
  if (!ensureDossierSchema(db) || !ensureFacetSchema(db).ok) throw new Error('Unsupported dossier schema')
  registerSearchFold(db)
  db.exec("CREATE INDEX IF NOT EXISTS dossier_resource_identity ON resource_facets(id,json_extract(details,'$.resourceType'),source) WHERE kind=''")
}

function normalizeList(value, limit, item) {
  if (!Array.isArray(value) || value.length > limit) throw new TypeError('Invalid list')
  return value.map(item)
}

function normalizedText(value, limit, required = false) {
  if (!(required ? nonempty(value, limit) : text(value, limit))) throw new TypeError('Invalid text')
  return value.trim()
}

function artwork(value) {
  if (value === null) return null
  const type = resourceType(value?.resourceType)
  if (!only(value, ['resourceType', 'resourceId', 'cropPosition']) || !type || !nonempty(value.resourceId, 256)) throw new TypeError('Invalid artwork identity')
  const result = { resourceType: type, resourceId: value.resourceId }
  if (value.cropPosition !== undefined) {
    const match = typeof value.cropPosition === 'string' &&
      /^(\d{1,3}(?:\.\d{1,2})?)% (\d{1,3}(?:\.\d{1,2})?)%$/.exec(value.cropPosition)
    if (!match || Number(match[1]) > 100 || Number(match[2]) > 100) throw new TypeError('Invalid crop position')
    result.cropPosition = value.cropPosition
  }
  return result
}

function entity(value) {
  const role = value?.role ?? 'member'
  const sortOrder = value?.sortOrder
  if (!roles.has(role) || (sortOrder !== undefined && (!Number.isSafeInteger(sortOrder) || sortOrder < 0))) {
    throw new TypeError('Invalid link order or role')
  }
  if (value?.entityKind === 'media_group' && nonempty(value.groupId, 256)) {
    return { entityKind: 'media_group', resourceType: '', resourceId: '', groupId: value.groupId, role, sortOrder, replaceRole: value.role !== undefined }
  }
  const type = canonicalResourceIdentity(value?.resourceType)
  if (value?.entityKind === 'resource' && type && nonempty(value.resourceId, 256)) {
    return { entityKind: 'resource', resourceType: type, resourceId: value.resourceId, groupId: '', role, sortOrder, replaceRole: value.role !== undefined }
  }
  throw new TypeError('Invalid link identity')
}

function rule(value) {
  if (value?.ruleKind === 'facet' && dimensions.has(value.dimension) && canonical(value.canonical)) {
    return { ruleKind: 'facet', dimension: value.dimension, canonical: canonical(value.canonical) }
  }
  if (value?.ruleKind === 'keyword' && nonempty(value.keyword, 256)) {
    return { ruleKind: 'keyword', keyword: searchKey(value.keyword) }
  }
  throw new TypeError('Invalid rule')
}

function normalizeInput(input) {
  if (!record(input)) throw new TypeError('Invalid dossier')
  const validators = {
    kind: value => { if (!kinds.has(value)) throw new TypeError('Invalid dossier kind'); return value },
    title: value => normalizedText(value, 256, true),
    subtitle: value => normalizedText(value, 512),
    bioText: value => normalizedText(value, 40000),
    aliases: value => [...new Set(normalizeList(value, 64, item => normalizedText(item, 256, true)))],
    tags: value => [...new Set(normalizeList(value, 64, item => normalizedText(item, 256, true)))],
    relatedDossierIds: value => [...new Set(normalizeList(value, 100, item => normalizedText(item, 256, true)))],
    avatarSource: artwork,
    bannerSource: artwork,
    attributes: value => normalizeList(value, 100, item => ({
      label: normalizedText(item?.label, 256), value: normalizedText(item?.value, 2000),
    })),
    rating: value => {
      if (!Number.isInteger(value) || value < 0 || value > 5) throw new TypeError('Invalid rating')
      return value
    },
    pinned: value => { if (typeof value !== 'boolean') throw new TypeError('Invalid pin'); return value },
    rules: value => normalizeList(value, 64, rule),
    entities: value => normalizeList(value, 200, entity),
  }
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined).map(([key, value]) => {
    if (!Object.hasOwn(validators, key)) throw new TypeError('Unknown dossier field')
    return [key, validators[key](value)]
  }))
}

function selectedDescriptors(db, identities) {
  return db.prepare(`
    WITH wanted AS (
      SELECT CAST(key AS INTEGER) AS position, json_extract(value,'$.resourceType') AS resourceType,
        json_extract(value,'$.resourceId') AS id FROM json_each(?)
    ), hits AS (
      SELECT r.source,r.id,r.details,w.position, ROW_NUMBER() OVER (
        PARTITION BY w.position ORDER BY r.source
      ) AS rank
      FROM wanted w JOIN resource_facets r ON r.id=w.id AND r.kind='' AND r.source<>'resource_folders'
      AND json_extract(r.details,'$.resourceType')=w.resourceType
    )
    SELECT source,id,details,position FROM hits WHERE rank=1 ORDER BY position
  `).all(json(identities))
}

const linkIdentity = link => link.entityKind === 'media_group'
  ? { resourceType: 'mediaGroup', resourceId: link.groupId }
  : { resourceType: link.resourceType, resourceId: link.resourceId }
const identityKey = item => json([item.resourceType, item.resourceId])

function storeLinks(db, id, links) {
  let order = db.prepare('SELECT COALESCE(MAX(sortOrder),-1)+1 FROM resource_dossier_links WHERE dossierId=?').pluck().get(id)
  const insert = db.prepare(`
    INSERT INTO resource_dossier_links VALUES (@dossierId,@entityKind,@resourceType,@resourceId,@groupId,@role,@sortOrder)
    ON CONFLICT(dossierId,entityKind,resourceType,resourceId,groupId) DO UPDATE SET
      role=CASE WHEN @replaceRole THEN excluded.role ELSE role END,
      sortOrder=CASE WHEN @replaceOrder THEN excluded.sortOrder ELSE sortOrder END
  `)
  for (const link of links) {
    insert.run({ ...link, dossierId: id, sortOrder: link.sortOrder ?? order++,
      replaceRole: Number(link.replaceRole), replaceOrder: Number(link.sortOrder !== undefined) })
  }
}

function readRules(db, ids) {
  const found = new Map()
  const rows = db.prepare(`
    SELECT dossierId,ruleKind,dimension,canonical,keyword FROM resource_dossier_rules
    WHERE dossierId IN (SELECT value FROM json_each(?)) ORDER BY ruleKind,dimension,canonical,keyword
  `).all(json(ids))
  for (const { dossierId, ...item } of rows) {
    if (!found.has(dossierId)) found.set(dossierId, [])
    found.get(dossierId).push(rule(item))
  }
  return found
}

function dossierRow(row, rules = []) {
  return {
    id: row.id, kind: row.kind, title: row.title, subtitle: row.subtitle,
    aliases: parse(row.aliasesJson), avatarSource: parse(row.avatarSourceJson), bannerSource: parse(row.bannerSourceJson),
    attributes: parse(row.attributesJson), bioText: row.bioText, tags: parse(row.tagsJson),
    relatedDossierIds: parse(row.relatedDossierIdsJson), rating: row.rating, pinned: Boolean(row.pinned),
    createdAt: row.createdAt, updatedAt: row.updatedAt, rules,
  }
}

const typeOf = alias => "json_extract(" + alias + ".details,'$.resourceType')"

// Namespaced tags share facet kinds with structured credits, so read the authored tags directly.
const authoredTags = `CASE r.source ${[...RESOURCE_TABLES].map(source => `
  WHEN '${source}' THEN (
    SELECT CASE WHEN json_valid(jsonData) THEN
      CASE WHEN json_type(jsonData,'$.tags')='array' THEN json_extract(jsonData,'$.tags') END
    END FROM "${source}" WHERE id=r.id
  )`).join('')} END`

function matchingSql() {
  return `WITH selected AS (
      SELECT value AS id FROM json_each(@ids)
    ), applicable_rules AS (
      SELECT a.* FROM selected s JOIN resource_dossier_rules a ON a.dossierId=s.id
    ), matches AS (
      SELECT l.dossierId,r.source,r.id,r.details,l.role,l.sortOrder,0 AS automatic
      FROM selected s JOIN resource_dossier_links l ON l.dossierId=s.id
      JOIN resource_facets r ON r.kind='' AND r.id=CASE l.entityKind WHEN 'media_group' THEN l.groupId ELSE l.resourceId END
      AND ${typeOf('r')}=CASE l.entityKind WHEN 'media_group' THEN 'mediaGroup' ELSE l.resourceType END
      AND r.source<>'resource_folders'
      UNION ALL
      SELECT a.dossierId,r.source,r.id,r.details,'member',0,1 FROM applicable_rules a
      LEFT JOIN resource_facet_meta p ON p.scope='promotion' AND p.kind='tag' AND p.value=a.canonical
      JOIN resource_facets t ON t.value=a.canonical AND t.kind IN (a.dimension,'tag',CASE WHEN a.dimension='tag' THEN p.data END)
      JOIN resource_facets r ON r.source=t.source AND r.id=t.id AND r.kind=''
      WHERE a.ruleKind='facet' AND r.source NOT IN ('media_groups','resource_folders')
        AND (CASE WHEN t.kind='tag' THEN COALESCE(p.data,'tag') ELSE t.kind END
          =CASE WHEN a.dimension='tag' THEN COALESCE(p.data,'tag') ELSE a.dimension END)
      UNION ALL
      SELECT a.dossierId,r.source,r.id,r.details,'member',0,1 FROM applicable_rules a
      CROSS JOIN resource_facets r
      WHERE a.ruleKind='keyword' AND r.kind='' AND r.source NOT IN ('media_groups','resource_folders')
        AND (instr(facet_search_key(json_extract(r.details,'$.name')),a.keyword)>0 OR EXISTS (
          SELECT 1 FROM resource_facets t WHERE t.source=r.source AND t.id=r.id AND t.kind='tag'
          AND (instr(facet_search_key(t.value),a.keyword)>0 OR instr(facet_search_key(t.label),a.keyword)>0)
        ) OR (NOT EXISTS (
          SELECT 1 FROM resource_facet_meta origin
          WHERE origin.scope='tag-origin' AND origin.kind=r.source AND origin.value=r.id AND origin.data='json'
        ) AND EXISTS (
          SELECT 1 FROM resource_tags t WHERE t.entityKind='resource' AND t.resourceId=r.id
          AND t.resourceType=json_extract(r.details,'$.resourceType') AND instr(facet_search_key(t.tagCanonical),a.keyword)>0
        )) OR EXISTS (
          SELECT 1 FROM json_each(${authoredTags}) tag
          WHERE tag.type='text' AND instr(facet_search_key(tag.value),a.keyword)>0
        ))
    ), ranked AS (
      SELECT m.*, ROW_NUMBER() OVER (
        PARTITION BY dossierId,${typeOf('m')},id ORDER BY automatic,source
      ) AS rank FROM matches m
    ), combined AS (SELECT * FROM ranked WHERE rank=1) `
}

function hydrateDossiers(db, rows) {
  if (!rows.length) return []
  const ids = rows.map(row => row.id)
  const rules = readRules(db, ids)
  const items = rows.map(row => ({ ...dossierRow(row, rules.get(row.id)), counts: {} }))
  const byId = new Map(items.map(item => [item.id, item]))
  const references = items.flatMap(item => [item.avatarSource, item.bannerSource].filter(Boolean))
  const resolved = new Map(attachSources(db, selectedDescriptors(db, references)).map(item => [identityKey(item), item]))
  const counts = db.prepare(matchingSql() + `
    SELECT dossierId,${typeOf('combined')} AS type,COUNT(*) AS count FROM combined GROUP BY dossierId,type
  `).all({ ids: json(ids) })
  for (const { dossierId, type, count } of counts) byId.get(dossierId).counts[type] = count
  for (const item of items) {
    if (item.avatarSource) item.avatarResource = resolved.get(identityKey(item.avatarSource))
    if (item.bannerSource) item.bannerResource = resolved.get(identityKey(item.bannerSource))
  }
  return items
}

function byId(db, id) {
  return db.prepare('SELECT * FROM resource_dossiers WHERE id=?').get(id)
}

function write(db, id, input, creating) {
  let change
  try { change = normalizeInput(input) } catch { return invalid }
  if (!creating && !nonempty(id, 256)) return invalid
  if (creating && (!change.kind || !change.title)) return invalid
  return db.transaction(() => {
    if (!ordinaryLibraryIdentityAllowed(db, ...(input.entities || []), input.avatarSource, input.bannerSource)) {
      return policyDenied
    }
    ready(db)
    const old = creating ? null : byId(db, id)
    if (!creating && !old) return missing
    const entities = change.entities ?? []
    const identities = entities.map(linkIdentity)
    if (selectedDescriptors(db, identities).length !== identities.length) return missing
    const now = new Date().toISOString()
    const item = {
      subtitle: '', aliases: [], avatarSource: null, bannerSource: null, attributes: [],
      bioText: '', tags: [], relatedDossierIds: [], rating: 0, pinned: false, createdAt: now,
      ...(old ? dossierRow(old) : {}),
      ...change, id: creating ? randomUUID() : id, updatedAt: now,
    }
    item.relatedDossierIds = item.relatedDossierIds.filter(related => related !== item.id)
    db.prepare(`
      INSERT INTO resource_dossiers VALUES (@id,@kind,@title,@subtitle,@aliasesJson,@avatarSourceJson,
        @bannerSourceJson,@attributesJson,@bioText,@tagsJson,@relatedDossierIdsJson,@rating,@pinned,@createdAt,@updatedAt)
      ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,title=excluded.title,subtitle=excluded.subtitle,
        aliasesJson=excluded.aliasesJson,avatarSourceJson=excluded.avatarSourceJson,bannerSourceJson=excluded.bannerSourceJson,
        attributesJson=excluded.attributesJson,bioText=excluded.bioText,tagsJson=excluded.tagsJson,
        relatedDossierIdsJson=excluded.relatedDossierIdsJson,rating=excluded.rating,pinned=excluded.pinned,
        updatedAt=excluded.updatedAt
    `).run({ ...item, aliasesJson: json(item.aliases), avatarSourceJson: json(item.avatarSource),
      bannerSourceJson: json(item.bannerSource), attributesJson: json(item.attributes), tagsJson: json(item.tags),
      relatedDossierIdsJson: json(item.relatedDossierIds), pinned: Number(item.pinned) })
    if (change.rules !== undefined) {
      db.prepare('DELETE FROM resource_dossier_rules WHERE dossierId=?').run(item.id)
      const insert = db.prepare('INSERT OR IGNORE INTO resource_dossier_rules VALUES (?,?,?,?,?)')
      for (const entry of change.rules) insert.run(item.id, entry.ruleKind, entry.dimension ?? '', entry.canonical ?? '', entry.keyword ?? '')
    }
    storeLinks(db, item.id, entities)
    return good({ item: hydrateDossiers(db, [byId(db, item.id)])[0] })
  }).immediate()
}

function create(db, input) { return write(db, null, input, true) }
function update(db, id, input) { return write(db, id, input, false) }

function remove(db, id) {
  if (!nonempty(id, 256)) return invalid
  return db.transaction(() => {
    if (!ensureDossierSchema(db)) throw new Error('Unsupported dossier schema')
    if (!byId(db, id)) return missing
    db.prepare('DELETE FROM resource_dossier_links WHERE dossierId=?').run(id)
    db.prepare('DELETE FROM resource_dossier_rules WHERE dossierId=?').run(id)
    db.prepare(`
      UPDATE resource_dossiers SET relatedDossierIdsJson=(
        SELECT json_group_array(value) FROM json_each(relatedDossierIdsJson) WHERE value<>@id
      ) WHERE EXISTS(SELECT 1 FROM json_each(relatedDossierIdsJson) WHERE value=@id)
    `).run({ id })
    require('./cover-override-repository').deleteDossierCovers(db, id)
    db.prepare('DELETE FROM resource_dossiers WHERE id=?').run(id)
    return good()
  }).immediate()
}

function attach(db, id, input) {
  let links
  try { links = normalizeList(input, 200, entity) } catch { return invalid }
  if (!nonempty(id, 256) || !links.length) return invalid
  return db.transaction(() => {
    if (!ordinaryLibraryIdentityAllowed(db, ...input)) return policyDenied
    ready(db)
    if (!byId(db, id) || selectedDescriptors(db, links.map(linkIdentity)).length !== links.length) return missing
    storeLinks(db, id, links)
    db.prepare('UPDATE resource_dossiers SET updatedAt=? WHERE id=?').run(new Date().toISOString(), id)
    return good()
  }).immediate()
}

function get(db, id) {
  if (!nonempty(id, 256)) return invalid
  return db.transaction(() => {
    ready(db)
    const row = byId(db, id)
    if (!row) return missing
    const related = db.prepare(`
      SELECT d.* FROM resource_dossiers d WHERE d.id<>@id AND (
        d.id IN (SELECT value FROM json_each(@outgoing)) OR EXISTS(
          SELECT 1 FROM json_each(d.relatedDossierIdsJson) WHERE value=@id
        )
      ) ORDER BY d.pinned DESC,d.title COLLATE NOCASE,d.id
    `).all({ id, outgoing: row.relatedDossierIdsJson })
    const [item, ...relatedDossiers] = hydrateDossiers(db, [row, ...related])
    return good({ item: { ...item, relatedDossiers } })
  }).immediate()
}

function page(input, defaultLimit) {
  const { offset = 0, limit = defaultLimit } = input
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) return null
  return { offset, limit }
}

const sortOrders = {
  name: 'title COLLATE NOCASE',
  recent: 'updatedAt DESC',
  rating: 'rating DESC,updatedAt DESC',
}

function list(db, input = {}) {
  if (!only(input, ['query', 'kind', 'pinned', 'sort', 'offset', 'limit'])) return invalid
  const pagination = page(input, 40)
  const { query = '', kind, pinned, sort = 'recent' } = input
  if (!pagination || !text(query, 256) || (kind !== undefined && !kinds.has(kind)) ||
      (pinned !== undefined && typeof pinned !== 'boolean') || !Object.hasOwn(sortOrders, sort)) return invalid
  return db.transaction(() => {
    ready(db)
    const args = { ...pagination, query: searchKey(query), kind: kind ?? '', pinned: Number(pinned === true) }
    const condition = `FROM resource_dossiers WHERE (@kind='' OR kind=@kind) AND (@pinned=0 OR pinned=1)
      AND (@query='' OR instr(facet_search_key(title),@query)>0 OR EXISTS(
        SELECT 1 FROM json_each(aliasesJson) WHERE instr(facet_search_key(value),@query)>0
      ))`
    const rows = db.prepare('SELECT * ' + condition + ' ORDER BY pinned DESC,' + sortOrders[sort] +
      ',id LIMIT @limit OFFSET @offset').all(args)
    return good({ items: hydrateDossiers(db, rows), total: db.prepare('SELECT COUNT(*) ' + condition).pluck().get(args) })
  }).immediate()
}

const mediaTypes = {
  manga: ['manga'], singleImage: ['singleImage'], video: ['video','videoFolder'], games: ['games'],
  readingAudio: ['novel','audio','audioFolder'], mediaGroup: ['mediaGroup'],
}

const resourceOrder = ` ORDER BY CASE role WHEN 'featured' THEN 0 WHEN 'attachment' THEN 2 ELSE 1 END,
  automatic,sortOrder,json_extract(details,'$.updatedAt') DESC,source,id`

// Cover Studio opens an existing read-only library and must not initialize its index.
function readCoverSourceReferences(db, id) {
  if (!nonempty(id, 256) || db.pragma('user_version', { simple: true }) !== 8) return []
  const hasTable = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?")
  if (!hasTable.get('resource_dossier_links')) return []
  if (!['resource_facets', 'resource_facet_meta', 'resource_dossier_rules', 'resource_tags'].every(table => hasTable.get(table))) {
    return db.prepare(`
      SELECT entityKind,resourceType,resourceId,groupId FROM resource_dossier_links
      WHERE dossierId=? ORDER BY CASE role WHEN 'featured' THEN 0 ELSE 1 END,sortOrder,resourceId,groupId
    `).all(id)
  }
  registerSearchFold(db)
  return db.prepare(matchingSql() + `
    SELECT source,id,${typeOf('combined')} AS resourceType FROM combined` + resourceOrder).all({ ids: json([id]) })
    .map(row => row.source === 'media_groups'
      ? { entityKind: 'media_group', groupId: row.id }
      : { entityKind: 'resource', resourceType: row.resourceType, resourceId: row.id })
}

function resources(db, id, input = {}) {
  if (!only(input, ['mediaType', 'role', 'offset', 'limit']) || !nonempty(id, 256)) return invalid
  const pagination = page(input, 30)
  const { mediaType = 'all', role = '' } = input
  if (!pagination || (role !== '' && !roles.has(role)) ||
    (mediaType !== 'all' && mediaType !== 'attachments' && !Object.hasOwn(mediaTypes, mediaType))) return invalid
  return db.transaction(() => {
    ready(db)
    if (!byId(db, id)) return missing
    const args = { ...pagination, ids: json([id]), role, mediaType, types: json(mediaTypes[mediaType] ?? []) }
    const condition = `FROM combined WHERE (@role='' OR role=@role) AND (
      @mediaType='all' OR (@mediaType='attachments' AND role='attachment') OR
      ${typeOf('combined')} IN (SELECT value FROM json_each(@types))
    )`
    const cte = matchingSql()
    const rows = db.prepare(cte + 'SELECT * ' + condition + resourceOrder + ' LIMIT @limit OFFSET @offset').all(args)
    const items = attachSources(db, rows).map((item, index) => ({
      ...item, role: rows[index].role, automatic: Boolean(rows[index].automatic), sortOrder: rows[index].sortOrder,
    }))
    return good({ items, total: db.prepare(cte + 'SELECT COUNT(*) ' + condition).pluck().get(args) })
  }).immediate()
}

function findByFacet(db, dimension, label) {
  const value = canonical(label)
  if (!dimensions.has(dimension) || !value) return invalid
  const kind = kindByDimension[dimension]
  if (!kind) return good({ item: null })
  return db.transaction(() => {
    ready(db)
    const row = db.prepare(`
      WITH candidates AS (
        SELECT d.*, EXISTS(SELECT 1 FROM resource_dossier_rules a WHERE a.dossierId=d.id
          AND a.ruleKind='facet' AND a.dimension=@dimension AND a.canonical=@value) AS ruleHit
        FROM resource_dossiers d WHERE d.kind=@kind
      )
      SELECT * FROM candidates WHERE ruleHit OR facet_search_key(title)=@folded OR EXISTS(
        SELECT 1 FROM json_each(aliasesJson) WHERE facet_search_key(value)=@folded
      ) ORDER BY ruleHit DESC,pinned DESC,updatedAt DESC,id LIMIT 1
    `).get({ dimension, kind, value, folded: searchKey(value) })
    return good({ item: row ? hydrateDossiers(db, [row])[0] : null })
  }).immediate()
}

function suggestFromLibrary(db) {
  return db.transaction(() => {
    ready(db)
    const cte = `WITH ${facetsCte(db)}, suggestions AS (
      SELECT t.kind AS dimension,t.value AS canonical,MIN(t.label) AS label,COUNT(*) AS count,
        CASE t.kind WHEN 'series' THEN 'work' ELSE t.kind END AS kind
      FROM terms t WHERE t.kind IN ('character','creator','series') AND t.source NOT IN ('media_groups','resource_folders')
      GROUP BY t.kind,t.value HAVING COUNT(*)>=2
    ), unmatched AS (
      SELECT s.* FROM suggestions s WHERE NOT EXISTS(
        SELECT 1 FROM resource_dossiers d WHERE d.kind=s.kind AND (
          facet_search_key(d.title)=facet_search_key(s.canonical) OR EXISTS(
            SELECT 1 FROM json_each(d.aliasesJson) a WHERE facet_search_key(a.value)=facet_search_key(s.canonical)
          ) OR EXISTS(
            SELECT 1 FROM resource_dossier_rules a WHERE a.dossierId=d.id AND a.ruleKind='facet'
            AND a.dimension=s.dimension AND a.canonical=s.canonical
          )
        )
      )
    ) `
    return good({
      items: db.prepare(cte + 'SELECT * FROM unmatched ORDER BY count DESC,dimension,canonical LIMIT 30').all(),
      total: db.prepare(cte + 'SELECT COUNT(*) FROM unmatched').pluck().get(),
    })
  }).immediate()
}

function commonTitle(titles) {
  const tokenize = title => title.trim().split(/[\s\-_:：–—]+/u)
  const [first, ...others] = titles.map(tokenize)
  const mismatch = first.findIndex((word, index) =>
    others.some(words => searchKey(words[index] ?? '') !== searchKey(word)))
  const prefix = first.slice(0, mismatch === -1 ? first.length : mismatch).join(' ').trim()
  if (prefix.length > 1 || !others.length) return prefix || titles[0]

  const characters = Array.from(titles[0])
  const othersByCharacter = titles.slice(1).map(title => Array.from(title))
  const boundary = characters.findIndex((character, index) =>
    othersByCharacter.some(parts => searchKey(parts[index] ?? '') !== searchKey(character)))
  const root = characters.slice(0, boundary === -1 ? characters.length : boundary).join('').trim()
  return root.length > 1 ? root : titles[0]
}

function draftCandidates(db, selected) {
  const group = selected[0]?.entityKind === 'group' ? selected[0] : null
  const members = group ? db.prepare(`
    SELECT resourceType,resourceId FROM media_group_members WHERE groupId=?
    ORDER BY CASE role WHEN 'cover' THEN 0 WHEN 'main' THEN 1 ELSE 2 END,sortOrder,id LIMIT 40
  `).all(group.resourceId).map(item => ({ ...item, resourceType: canonicalResourceIdentity(item.resourceType) })) : []
  const candidates = [...selected, ...attachSources(db, selectedDescriptors(db, members))]
  return candidates.sort((a, b) => Number(Boolean(b.coverPath)) - Number(Boolean(a.coverPath))).slice(0, 40)
}

function draftFromResources(db, input) {
  let links
  try { links = normalizeList(input, 200, entity) } catch { return invalid }
  if (!links.length || (links.some(link => link.entityKind === 'media_group') && links.length !== 1)) return invalid
  return db.transaction(() => {
    ready(db)
    const identities = [...new Map(links.map(link => [identityKey(linkIdentity(link)), linkIdentity(link)])).values()]
    const rows = selectedDescriptors(db, identities)
    if (rows.length !== identities.length) return missing
    const selected = attachSources(db, rows)
    const terms = db.prepare(`
      WITH ${facetsCte(db)}, selected AS (
        SELECT DISTINCT json_extract(value,'$.source') AS source,json_extract(value,'$.id') AS id FROM json_each(?)
      ) SELECT t.kind AS dimension,t.value AS canonical,MIN(t.label) AS label,COUNT(*) AS count
        FROM selected s JOIN terms t ON t.source=s.source AND t.id=s.id
        GROUP BY t.kind,t.value ORDER BY count DESC,
          CASE t.kind WHEN 'character' THEN 0 WHEN 'creator' THEN 1 WHEN 'series' THEN 2 ELSE 3 END,t.value
    `).all(json(rows))
    const featured = terms.find(entry => Object.hasOwn(kindByDimension, entry.dimension))
    const subtitleTerm = terms.find(entry => entry.dimension === 'series' && entry !== featured) ??
      terms.find(entry => entry.dimension === 'creator' && entry !== featured)
    const title = (featured?.label || commonTitle(selected.map(item => item.name))).slice(0, 256)
    const candidates = draftCandidates(db, selected)
    const first = candidates[0]
    const cover = first ? { resourceType: first.resourceType, resourceId: first.resourceId } : null
    const rules = featured
      ? [{ ruleKind: 'facet', dimension: featured.dimension, canonical: featured.canonical }]
      : selected.length > 1 && title.length > 1 ? [{ ruleKind: 'keyword', keyword: title }] : []
    const attributes = ['series','creator','character'].flatMap(dimension => {
      const values = terms.filter(entry => entry.dimension === dimension && entry !== featured).slice(0, 4)
      return values.length ? [{ label: dimension, value: values.map(entry => entry.label).join(' / ') }] : []
    })
    return good({ draft: { candidates, input: {
      kind: featured ? kindByDimension[featured.dimension] : 'work', title, subtitle: subtitleTerm?.label ?? '',
      avatarSource: cover, bannerSource: cover, rules, attributes,
      tags: terms.filter(entry => entry.dimension === 'tag').slice(0, 12).map(entry => entry.label),
    } } })
  }).immediate()
}

module.exports = { ensureDossierSchema, create, update, remove, attach, get, list, resources, readCoverSourceReferences, findByFacet, suggestFromLibrary, draftFromResources }
