'use strict'

const { RESOURCE_TABLES } = require('./resource-table-map')
const { ordinaryLibraryIdentityAllowed } = require('./library-policy-repository')
const { IDENTITY_ALIAS_MAP, LEAF_IDENTITIES, canonicalResourceIdentity, identityToTableName } = require('./resource-identity')
const { canonicalizeTag } = require('../utils/tag-normalization')

const SOURCES = [...RESOURCE_TABLES, 'resource_folders', 'media_groups']
const PAGE_BY_TYPE = {
  games: 'games', manga: 'images', singleImage: 'single-image', audio: 'audio', audioFolder: 'audio',
  video: 'videos', videoFolder: 'anime-series', novel: 'novels', software: 'software', website: 'websites', other: 'other',
}
const KINDS = new Set(['tag', 'character', 'creator', 'series'])
const FIELDS = {
  creator: ['author', 'authors', 'artist', 'artists', 'developer', 'developers', 'publisher',
    'creator', 'creators', 'creatorName', 'translator', 'director', 'productionTeam', 'studio'],
  character: ['character', 'characters', 'actors', 'voiceActors'],
  series: ['series', 'album', 'franchise'],
}
const NAMESPACES = new Map([
  ['creator', 'creator'], ['author', 'creator'], ['artist', 'creator'], ['developer', 'creator'],
  ['publisher', 'creator'], ['作者', 'creator'], ['创作者', 'creator'], ['創作者', 'creator'],
  ['coser', 'creator'], ['画师', 'creator'], ['畫師', 'creator'],
  ['character', 'character'], ['角色', 'character'], ['主角', 'character'],
  ['series', 'series'], ['系列', 'series'], ['作品系列', 'series'], ['原作', 'series'],
])
const BAD_INPUT = { ok: false, code: 'INVALID_INPUT' }
const UNSUPPORTED_SCHEMA = { ok: false, code: 'UNSUPPORTED_SCHEMA' }
const EMPTY = { ok: true, items: [], total: 0 }
const FOLD_REGISTERED = new WeakSet()

function objectJson(text) {
  try {
    const value = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  } catch (_) {
    return {}
  }
}

function plain(value, max = 4096) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function searchKey(value) {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()
}

function registerSearchFold(db) {
  if (FOLD_REGISTERED.has(db)) return
  db.function('facet_search_key', { deterministic: true }, value => searchKey(plain(value)))
  FOLD_REGISTERED.add(db)
}

function creditName(value, depth = 0) {
  if (typeof value === 'string') return plain(value, 512)
  if (!value || typeof value !== 'object' || Array.isArray(value) || depth >= 4) return ''
  for (const key of ['name', 'value']) {
    const field = Object.getOwnPropertyDescriptor(value, key)
    if (!field || !Object.hasOwn(field, 'value')) continue
    const name = creditName(field.value, depth + 1)
    if (name) return name
  }
  return ''
}

function extractTerms(data, importedTags) {
  const terms = new Map()
  function add(kind, raw) {
    const term = canonicalizeTag(raw)
    if (term) {
      const key = JSON.stringify([kind, term.tagCanonical])
      if (!terms.has(key)) terms.set(key, [kind, term.tagCanonical, term.tagDisplay])
    }
  }

  const tags = Array.isArray(data.tags) ? [...data.tags, ...importedTags] : importedTags
  for (const raw of tags) {
    const tag = canonicalizeTag(raw)
    if (!tag) continue
    const namespace = /^([^:：]+)[:：](.+)$/u.exec(tag.tagDisplay)
    const kind = namespace && NAMESPACES.get(searchKey(namespace[1]))
    if (kind && canonicalizeTag(namespace[2])) add(kind, namespace[2])
    else add('tag', raw)
  }

  for (const record of [data, data.metadata]) {
    if (!record || typeof record !== 'object') continue
    for (const [kind, fields] of Object.entries(FIELDS)) {
      for (const field of fields) {
        const value = record[field]
        const values = Array.isArray(value) ? value.slice(0, 100) : [value]
        for (const term of values) add(kind, creditName(term))
      }
    }
  }
  return [...terms.values()]
}

function sourceProjection(db, source) {
  if (source === 'media_groups') {
    const columns = db.pragma("table_info('media_groups')")
    const data = columns.some(column => column.name === 'creatorName')
      ? "json_object('creatorName',creatorName)" : "'{}'"
    return 'id, ' + data + " AS jsonData, updatedAt AS timestamp, pageId, 'mediaGroup' AS storedType, displayName, createdAt"
  }
  if (source === 'resource_folders') {
    return 'id, jsonData, timestamp, pageId, resourceType AS storedType, NULL AS displayName, NULL AS createdAt'
  }
  return 'id, jsonData, timestamp, NULL AS pageId, NULL AS storedType, NULL AS displayName, NULL AS createdAt'
}

// A parent UPSERT can override INSERT OR IGNORE inside a trigger.
function queueSql(source, id, condition = '1') {
  return "INSERT INTO resource_facet_meta (scope, kind, value, data) " +
    "SELECT 'dirty', " + source + ", " + id + ", '' WHERE " + id + ' IS NOT NULL AND ' + condition +
    ' ON CONFLICT(scope,kind,value) DO NOTHING;'
}

function setTagOriginSql(source, id, origin, condition = '1') {
  return "INSERT INTO resource_facet_meta (scope,kind,value,data) " +
    "SELECT 'tag-origin'," + source + "," + id + ",'" + origin + "' WHERE " + id +
    ' IS NOT NULL AND ' + condition + ' ON CONFLICT(scope,kind,value) DO UPDATE SET data=excluded.data;'
}

function existingSources(db) {
  const objects = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").pluck().all())
  return SOURCES.filter(source => objects.has(source))
}

function tagsExpression(row) {
  return "CASE WHEN json_valid(" + row + ".jsonData) THEN json_extract(" + row + ".jsonData,'$.tags') END"
}

function createSchema(db, sources) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS resource_facets (" +
    "  source TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL, " +
    "  label TEXT NOT NULL, details TEXT NOT NULL DEFAULT '{}', " +
    "  PRIMARY KEY (source, id, kind, value)" +
    ") WITHOUT ROWID;" +
    "CREATE INDEX IF NOT EXISTS resource_facets_term ON resource_facets(kind, value, source, id);" +
    "CREATE TABLE IF NOT EXISTS resource_facet_meta (" +
    "  scope TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL, data TEXT NOT NULL, " +
    "  dimension TEXT, facetCanonical TEXT, customCoverPath TEXT, parentCanonical TEXT, " +
    "  aliasesJson TEXT NOT NULL DEFAULT '[]', pinned INTEGER NOT NULL DEFAULT 0, updatedAt TEXT, dossierId TEXT, " +
    "  PRIMARY KEY (scope, kind, value)" +
    ") WITHOUT ROWID;"
  )

  for (const source of sources) {
    const fresh = db.prepare("INSERT OR IGNORE INTO resource_facet_meta (scope,kind,value,data) VALUES ('source',?,'','')").run(source)
    if (fresh.changes) {
      db.prepare('INSERT OR IGNORE INTO resource_facet_meta (scope,kind,value,data) ' +
        'SELECT ?,?,id,? FROM "' + source + '" WHERE id IS NOT NULL').run('dirty', source, '')
    }
    for (const [event, refs] of [['INSERT', ['NEW']], ['UPDATE', ['OLD', 'NEW']], ['DELETE', ['OLD']]]) {
      const sourceSql = "'" + source + "'"
      let body = refs.map(ref => queueSql(sourceSql, ref + '.id')).join('\n')
      if (source !== 'media_groups' && event === 'UPDATE') {
        body += setTagOriginSql(sourceSql, 'NEW.id', 'json', '(NEW.id IS NOT OLD.id OR (' +
          tagsExpression('NEW') + ') IS NOT (' + tagsExpression('OLD') + '))')
      }
      if (source !== 'media_groups' && event === 'INSERT') {
        const changed = 'NOT EXISTS (SELECT 1 FROM "' + source + '" previous WHERE previous.id=NEW.id AND (' +
          tagsExpression('previous') + ') IS (' + tagsExpression('NEW') + '))'
        db.exec('CREATE TRIGGER IF NOT EXISTS facet_tag_origin_' + source + ' BEFORE INSERT ON "' +
          source + '" BEGIN ' + setTagOriginSql(sourceSql, 'NEW.id', 'json', changed) + ' END;')
      }
      db.exec('CREATE TRIGGER IF NOT EXISTS facet_dirty_' + source + '_' + event +
        ' AFTER ' + event + ' ON "' + source + '" BEGIN ' + body + ' END;')
    }
  }

  // Sync calls on resource_tags can run independently of source JSON writes.
  const aliases = Object.entries(IDENTITY_ALIAS_MAP)
  const tagSource = ref => "CASE WHEN " + ref + ".entityKind = 'folder' THEN 'resource_folders' ELSE CASE " +
    ref + '.resourceType ' + aliases.map(([alias, type]) => "WHEN '" + alias + "' THEN '" +
      identityToTableName(type) + "'").join(' ') + ' END END'
  for (const [event, refs] of [['INSERT', ['NEW']], ['UPDATE', ['OLD', 'NEW']], ['DELETE', ['OLD']]]) {
    const body = refs.map(ref => {
      const source = tagSource(ref)
      const condition = '(' + source + ') IS NOT NULL'
      return queueSql(source, ref + '.resourceId', condition) +
        setTagOriginSql(source, ref + '.resourceId', 'index', condition)
    }).join('\n')
    db.exec('CREATE TRIGGER IF NOT EXISTS facet_dirty_tags_' + event +
      ' AFTER ' + event + ' ON resource_tags BEGIN ' + body + ' END;')
  }
}

function indexRows(db, sources, rebuildAll) {
  const insert = db.prepare('INSERT INTO resource_facets (source,id,kind,value,label,details) VALUES (?,?,?,?,?,?)')
  const remove = db.prepare('DELETE FROM resource_facets WHERE source=? AND id=?')
  const clearOrigin = db.prepare("DELETE FROM resource_facet_meta WHERE scope='tag-origin' AND kind=? AND value=?")
  let refreshed = 0
  if (rebuildAll) db.exec('DELETE FROM resource_facets')
  for (const source of sources) {
    const group = source === 'media_groups'
    const folder = source === 'resource_folders'
    const entityKind = group ? 'group' : folder ? 'folder' : 'resource'
    const entities = rebuildAll
      ? 'SELECT id FROM "' + source + '" WHERE id IS NOT NULL'
      : "SELECT value AS id FROM resource_facet_meta WHERE scope='dirty' AND kind=@source"
    // The joined tag projection is batched per source, including direct tag-index writers.
    const rows = db.prepare(
      'WITH selected AS (' + entities + '), stored AS (SELECT ' + sourceProjection(db, source) +
      ' FROM "' + source + '") SELECT s.*, selected.id AS selectedId, ' +
      "CASE WHEN origin.data='json' THEN '[]' ELSE COALESCE(t.tags,'[]') END AS indexedTags " +
      "FROM selected LEFT JOIN stored s ON s.id=selected.id LEFT JOIN resource_facet_meta origin " +
      "ON origin.scope='tag-origin' AND origin.kind=@source AND origin.value=selected.id " +
      'LEFT JOIN (SELECT rt.resourceId, json_group_array(rt.tagDisplay) AS tags FROM selected ' +
      'JOIN resource_tags rt ON rt.resourceId=selected.id AND rt.entityKind=@entityKind ' +
      'AND rt.resourceType IN (SELECT value FROM json_each(@resourceTypes)) GROUP BY rt.resourceId) t ' +
      'ON t.resourceId=selected.id'
    ).all({
      source,
      entityKind,
      resourceTypes: JSON.stringify(folder ? [...RESOURCE_TABLES, 'audioFolder'] : source === 'audio'
        ? ['audio', 'audioFolder'] : [source]),
    })
    for (const row of rows) {
      refreshed += 1
      if (!rebuildAll) remove.run(source, row.selectedId)
      if (row.id === null) {
        clearOrigin.run(source, row.selectedId)
        continue
      }
      const data = objectJson(row.jsonData)
      const type = group ? 'mediaGroup' : canonicalResourceIdentity(row.storedType || data.resourceType || source)
      if (!type || (!folder && !group && identityToTableName(type) !== source)) continue
      const name = plain(row.displayName || data.name || data.title, 512) || row.id
      const description = plain(data.description || data.summary)
      const details = {
        id: row.id,
        resourceId: row.id,
        resourceType: type,
        entityKind,
        pageId: plain(row.pageId || PAGE_BY_TYPE[type], 512),
        ...(group && plain(data.creatorName) ? { creatorName: plain(data.creatorName) } : {}),
        name,
        description,
        keyword: searchKey([name, description].join(' ')),
        hasCover: Boolean(plain(data.coverPath || data.cachedCoverPath || data.thumbnail)),
        addedAt: plain(row.createdAt || data.addedAt || data.addedDate || data.createdAt || row.timestamp, 80),
        updatedAt: plain(data.updatedAt || data.updatedDate || row.timestamp, 80),
      }
      insert.run(source, row.id, '', '', '', JSON.stringify(details))
      for (const [kind, value, label] of extractTerms(data, JSON.parse(row.indexedTags))) {
        insert.run(source, row.id, kind, value, label, '{}')
      }
    }
  }
  db.exec("DELETE FROM resource_facet_meta WHERE scope='dirty'")
  return refreshed
}

function updateIndex(db, force) {
  return db.transaction(() => {
    const version = db.pragma('user_version', { simple: true })
    if (!Number.isInteger(version) || version < 8) return UNSUPPORTED_SCHEMA
    const sources = existingSources(db)
    const ready = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='resource_facet_meta'").get()
    if (!ready) createSchema(db, sources)
    const revision = db.prepare("SELECT data FROM resource_facet_meta WHERE scope='system' AND kind='revision' AND value=''").get()
    const upgrading = revision?.data !== '4'
    if (upgrading && ready) {
      for (const source of [...sources, 'tags']) {
        for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
          db.exec('DROP TRIGGER IF EXISTS facet_dirty_' + source + '_' + event)
        }
      }
    }
    const rebuilding = force || (upgrading && revision?.data !== '3')
    if (upgrading || force) {
      createSchema(db, sources)
      db.exec("INSERT OR REPLACE INTO resource_facet_meta (scope,kind,value,data) VALUES ('system','revision','','4')")
    }
    if (rebuilding) return { ok: true, refreshed: indexRows(db, sources, true) }
    const registered = db.prepare("SELECT kind FROM resource_facet_meta WHERE scope='source'").pluck().all()
    const missing = registered.filter(source => !sources.includes(source))
    for (const source of missing) {
      db.prepare("DELETE FROM resource_facet_meta WHERE scope='source' AND kind=?").run(source)
      db.prepare('DELETE FROM resource_facets WHERE source=?').run(source)
    }
    const added = sources.filter(source => !registered.includes(source))
    if (added.length) createSchema(db, added)
    const pending = db.prepare("SELECT 1 FROM resource_facet_meta WHERE scope='dirty' LIMIT 1").get()
    return { ok: true, refreshed: pending ? indexRows(db, sources, false) : 0 }
  }).immediate()
}

const ensureFacetSchema = db => updateIndex(db, false)
function upgradeExistingFacetSchema(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='resource_facet_meta'").get()) return
  const revision = db.prepare("SELECT data FROM resource_facet_meta WHERE scope='system' AND kind='revision' AND value=''").get()
  if (revision?.data !== '4') ensureFacetSchema(db)
}

const ensure = ensureFacetSchema
const refresh = ensure
const rebuild = db => updateIndex(db, true)

const EFFECTIVE_KIND = "COALESCE(p.data, f.kind)"
const MEMBER_TABLE_CASE = 'CASE gm.resourceType ' + Object.entries(IDENTITY_ALIAS_MAP)
  .map(([alias, type]) => "WHEN '" + alias + "' THEN '" + identityToTableName(type) + "'").join(' ') + ' END'
function hasGroupMembers(db) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='media_group_members'").get()
}

function facetsCte(db) {
  const members = hasGroupMembers(db)
    ? " UNION ALL SELECT 'media_groups',gm.groupId,f.kind,f.value,f.label FROM media_group_members gm " +
      "JOIN resource_facets f ON f.source=(" + MEMBER_TABLE_CASE + ") AND f.id=gm.resourceId " +
      "JOIN resource_facets g ON g.source='media_groups' AND g.id=gm.groupId AND g.kind='' WHERE f.kind<>''"
    : ''
  return "raw_terms AS (SELECT source,id,kind,value,label FROM resource_facets WHERE kind<>''" + members + "), terms AS (" +
    "SELECT f.source,f.id," + EFFECTIVE_KIND + " AS kind,f.value,MIN(f.label) AS label " +
    "FROM raw_terms f LEFT JOIN resource_facet_meta p ON p.scope='promotion' " +
    "AND f.kind='tag' AND p.kind='tag' AND p.value=f.value " +
    "GROUP BY f.source,f.id," + EFFECTIVE_KIND + ",f.value)"
}

function readFacet(input) {
  const term = canonicalizeTag(input?.value ?? input?.canonical)
  const kind = input?.kind ?? input?.dimension
  return term && KINDS.has(kind) ? { kind, value: term.tagCanonical } : null
}

function scope(db, input, disguise) {
  const args = {
    keyword: disguise ? '' : searchKey(plain(input.keyword, 200)),
    limit: Number.isSafeInteger(input.limit) ? Math.max(1, Math.min(100, input.limit)) : 30,
    offset: Number.isSafeInteger(input.offset) ? Math.max(0, input.offset) : 0,
  }
  const conditions = ["r.kind=''"]
  if (disguise && plain(input.keyword)) conditions.push('0')
  if (args.keyword) {
    conditions.push("(instr(json_extract(r.details,'$.keyword'),@keyword)>0 OR EXISTS (" +
      "SELECT 1 FROM terms t WHERE t.source=r.source AND t.id=r.id AND " +
      "(instr(facet_search_key(t.value),@keyword)>0 OR instr(facet_search_key(t.label),@keyword)>0)))")
  }
  if (Array.isArray(input.resourceTypes) && input.resourceTypes.length) {
    args.types = JSON.stringify(input.resourceTypes.slice(0, 20).map(type =>
      canonicalResourceIdentity(type) || (type === 'mediaGroup' ? type : null)))
    conditions.push("json_extract(r.details,'$.resourceType') IN (SELECT value FROM json_each(@types))")
  }
  if (Array.isArray(input.categoryIds) && input.categoryIds.length) {
    args.categories = JSON.stringify(input.categoryIds.slice(0, 100))
    conditions.push("(EXISTS (SELECT 1 FROM category_members cm WHERE cm.resourceId=r.id " +
      "AND cm.resourceType=json_extract(r.details,'$.resourceType') " +
      "AND cm.categoryId IN (SELECT value FROM json_each(@categories))) " +
      "OR json_extract(r.details,'$.pageId') IN (SELECT value FROM json_each(@categories)))")
  }
  for (const operation of ['include', 'exclude']) {
    const requested = input[operation] ?? []
    if (!Array.isArray(requested) || requested.length > 50) return null
    const terms = requested.map(readFacet)
    if (terms.some(term => !term)) return null
    if (!terms.length) continue
    if (disguise) conditions.push('0')
    args[operation] = JSON.stringify(terms)
    const matching = 'SELECT 1 FROM terms t WHERE t.source=r.source AND t.id=r.id ' +
      "AND t.kind=COALESCE((SELECT p.data FROM resource_facet_meta p WHERE p.scope='promotion' " +
      "AND p.kind=json_extract(w.value,'$.kind') AND p.value=json_extract(w.value,'$.value')), " +
      "json_extract(w.value,'$.kind')) AND t.value=json_extract(w.value,'$.value')"
    const negation = operation === 'include' ? 'NOT ' : ''
    conditions.push('NOT EXISTS (SELECT 1 FROM json_each(@' + operation + ') w WHERE ' + negation +
      'EXISTS (' + matching + '))')
  }
  return {
    args,
    cte: 'WITH ' + facetsCte(db) + ', matching AS (SELECT r.* FROM resource_facets r WHERE ' +
      conditions.join(' AND ') + ') ',
  }
}

function bindings(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  if (value.value && typeof value.value === 'object' && !Array.isArray(value.value)) value = value.value
  const result = {}
  const fields = ['version', 'stableId', 'identitySource', 'identityReliable', 'relativePath', 'entryKind',
    'originalDriveLetter', 'volumeLabelHint', 'createdAt', 'updatedAt']
  for (const key of fields) {
    const entry = value[key]
    if (entry === null || ['string', 'number', 'boolean'].includes(typeof entry)) result[key] = entry
  }
  return Object.keys(result).length ? result : undefined
}

function attachSources(db, descriptors) {
  if (descriptors.length === 0) return []
  const requests = descriptors.map(({ source, id }) => ({ source, id }))
  const branches = existingSources(db).filter(source => source !== 'media_groups').map(source =>
    "SELECT '" + source + "' AS source, r.id, r.jsonData FROM identities s JOIN \"" + source +
    "\" r ON r.id=s.id WHERE s.source='" + source + "'")
  const groupCover = hasGroupMembers(db) ? (
    "SELECT gm.groupId,gm.resourceId AS id," + MEMBER_TABLE_CASE + " AS source, " +
    "ROW_NUMBER() OVER (PARTITION BY gm.groupId ORDER BY CASE gm.role WHEN 'cover' THEN 0 WHEN 'main' THEN 1 ELSE 2 END, gm.sortOrder, gm.id) AS rank " +
    "FROM selected s JOIN media_group_members gm ON s.source='media_groups' AND s.id=gm.groupId " +
    "JOIN resource_facets f ON f.source=(" + MEMBER_TABLE_CASE + ") AND f.id=gm.resourceId AND f.kind=''"
  ) : 'SELECT NULL AS groupId,NULL AS id,NULL AS source,NULL AS rank WHERE 0'
  const stored = branches.length ? db.prepare("WITH selected AS (SELECT DISTINCT json_extract(value,'$.source') AS source, " +
    "json_extract(value,'$.id') AS id FROM json_each(?)), group_cover AS (" + groupCover + "), " +
    "identities AS (SELECT source,id FROM selected UNION SELECT source,id FROM group_cover WHERE rank=1), " +
    "descriptors AS (" + branches.join(' UNION ALL ') + ") " +
    "SELECT * FROM descriptors UNION ALL SELECT 'media_groups',g.groupId,d.jsonData " +
    "FROM group_cover g JOIN descriptors d ON d.source=g.source AND d.id=g.id WHERE g.rank=1")
    .all(JSON.stringify(requests)) : []
  const records = new Map(stored.map(row => [JSON.stringify([row.source, row.id]), objectJson(row.jsonData)]))
  return descriptors.map(descriptor => {
    const item = objectJson(descriptor.details)
    delete item.keyword
    delete item.hasCover
    const data = records.get(JSON.stringify([descriptor.source, descriptor.id])) || {}
    const group = item.entityKind === 'group'
    const resourcePath = group ? '' : plain(data.resourcePath || data.physicalFolderPath, 32768)
    const coverPath = plain(data.coverPath || data.cachedCoverPath || data.thumbnail, 32768)
    const storageBinding = bindings(data.storageBinding)
    if (resourcePath) item.resourcePath = resourcePath
    if (coverPath) item.coverPath = coverPath
    if (storageBinding) item.storageBinding = storageBinding
    const favorite = data.isFavorite
    if (item.entityKind === 'resource' && LEAF_IDENTITIES.has(item.resourceType) &&
      (typeof favorite === 'boolean' || favorite === 0 || favorite === 1)) {
      item.isFavorite = favorite === true || favorite === 1
    }
    for (const field of ['actors', 'author', 'creator', 'creatorName', 'series', 'duration', 'pagesCount',
      'tags', 'developers', 'artist']) {
      if (field === 'creatorName' && group && item.creatorName) continue
      const value = data[field] ?? data.metadata?.[field]
      if (field !== 'tags' && field !== 'duration' && field !== 'pagesCount') {
        const names = Array.isArray(value) ? value.slice(0, 30).map(entry => creditName(entry)).filter(Boolean)
          : creditName(value)
        if (names.length) item[field] = names
        continue
      }
      if (typeof value === 'string') item[field] = plain(value)
      if (Number.isFinite(value)) item[field] = value
      if (Array.isArray(value)) item[field] = value.filter(entry => typeof entry === 'string')
        .slice(0, 30).map(entry => plain(entry))
    }
    return item
  })
}

function queryResourcesTx(db, input, options) {
  const disguise = options.disguise !== false
  const request = scope(db, input, disguise)
  if (!request) return BAD_INPUT
  const ensured = ensureFacetSchema(db)
  if (!ensured.ok) return ensured
  registerSearchFold(db)
  const { args, cte } = request
  const order = input.sortBy ?? input.sort
  const sort = order === 'name' || order === 'name-asc' ? "json_extract(details,'$.name') COLLATE NOCASE"
    : order === 'added' ? "json_extract(details,'$.addedAt') DESC" : "json_extract(details,'$.updatedAt') DESC"
  const total = db.prepare(cte + 'SELECT COUNT(*) AS count FROM matching').get(args).count
  const rows = db.prepare(cte + 'SELECT source,id,details FROM matching ORDER BY ' +
    sort + ', source, id LIMIT @limit OFFSET @offset').all(args)
  const items = disguise ? rows.map(() => ({ name: '••••', masked: true })) : attachSources(db, rows)
  return { ok: true, items, total }
}

function termsDto({ kind, value, label, count }) {
  return { dimension: kind, canonical: value, display: label, resourceCount: count }
}

function listSummaryTx(db, input) {
  const dimension = input.kind ?? input.dimension
  if (dimension && !KINDS.has(dimension)) return BAD_INPUT
  const request = scope(db, { ...input, keyword: '' }, false)
  if (!request) return BAD_INPUT
  const ensured = ensureFacetSchema(db)
  if (!ensured.ok) return ensured
  registerSearchFold(db)
  const { args, cte } = request
  args.termKeyword = searchKey(plain(input.query ?? input.keyword, 200))
  args.dimension = dimension || ''
  const sort = input.sortBy ?? input.sort
  const order = 'pinned DESC, ' + (sort === 'name' || sort === 'label' ? 'label COLLATE NOCASE'
    : sort === 'recent' ? 'recent DESC, count DESC' : 'count DESC') + ', kind, value'
  const hasActivity = sort === 'recent' && db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='resource_activity'"
  ).get()
  const updated = "NULLIF(json_extract(r.details,'$.updatedAt'),'')"
  const added = "NULLIF(json_extract(r.details,'$.addedAt'),'')"
  const active = hasActivity
    ? "COALESCE((SELECT MAX(a.occurredAt) FROM resource_activity a " +
      "WHERE json_extract(r.details,'$.entityKind')='resource' AND a.resourceId=r.id " +
      "AND a.resourceType=json_extract(r.details,'$.resourceType'))," + updated + ',' + added + ')'
    : 'COALESCE(' + updated + ',' + added + ')'
  const scoped = cte + ", scoped_terms AS (" +
    "SELECT t.*,r.details," + (sort === 'recent' ? active : "''") + " AS activeAt " +
    "FROM terms t JOIN matching r ON r.source=t.source AND r.id=t.id), " +
    "grouped AS (SELECT t.kind,t.value,MIN(t.label) AS label,COUNT(*) AS count, " +
    "MAX(t.activeAt) AS recent,COALESCE(MAX(p.pinned),0) AS pinned, " +
    "MAX(p.dossierId) AS dossierId,MAX(p.customCoverPath) AS customCoverPath, " +
    "MAX(p.parentCanonical) AS parentCanonical,MAX(p.aliasesJson) AS aliasesJson " +
    "FROM scoped_terms t LEFT JOIN resource_facet_meta p " +
    "ON p.scope='metadata' AND p.dimension=t.kind AND p.facetCanonical=t.value " +
    "WHERE (@dimension='' OR t.kind=@dimension) AND (@termKeyword='' OR instr(facet_search_key(t.value),@termKeyword)>0 " +
    "OR instr(facet_search_key(t.label),@termKeyword)>0 " +
    "OR EXISTS (SELECT 1 FROM json_each(p.aliasesJson) WHERE instr(facet_search_key(value),@termKeyword)>0)) " +
    "GROUP BY t.kind,t.value), page AS (SELECT * FROM grouped " +
    "ORDER BY " + order + " LIMIT @limit OFFSET @offset) "
  const total = db.prepare(scoped + 'SELECT COUNT(*) AS count FROM grouped').get(args).count
  const page = db.prepare(scoped + 'SELECT * FROM page ORDER BY ' + order).all(args)
  if (!page.length) return { ...EMPTY, total }
  const groups = new Map(page.map(term => {
    const sampleResources = []
    return [JSON.stringify([term.kind, term.value]), {
      ...termsDto(term), dossierId: term.dossierId,
      pinned: Boolean(term.pinned), countsByType: {}, sampleResources, related: [],
      ...(term.customCoverPath ? { customCoverPath: term.customCoverPath } : {}),
      ...(term.parentCanonical ? { parentCanonical: term.parentCanonical } : {}),
    }]
  }))
  const counts = db.prepare(scoped + "SELECT t.kind,t.value,json_extract(t.details,'$.resourceType') AS resourceType," +
    "COUNT(*) AS count FROM page p JOIN scoped_terms t ON t.kind=p.kind AND t.value=p.value " +
    "GROUP BY t.kind,t.value,resourceType").all(args)
  for (const term of counts) {
    groups.get(JSON.stringify([term.kind, term.value])).countsByType[term.resourceType] = term.count
  }
  const sampleRows = db.prepare(scoped + ', ranked AS (' +
    'SELECT p.kind,p.value,r.source,r.id,r.details,ROW_NUMBER() OVER (PARTITION BY p.kind,p.value ' +
    "ORDER BY json_extract(r.details,'$.hasCover') DESC,r.source,r.id) AS position " +
    'FROM page p JOIN scoped_terms t ON t.kind=p.kind AND t.value=p.value ' +
    'JOIN matching r ON r.source=t.source AND r.id=t.id) ' +
    'SELECT * FROM ranked WHERE position<=4 ORDER BY kind,value,position').all(args)
  attachSources(db, sampleRows).forEach((sample, index) => {
    const { kind, value } = sampleRows[index]
    groups.get(JSON.stringify([kind, value])).sampleResources.push(sample)
  })
  const related = db.prepare(scoped + ', cooccurrence AS (' +
    'SELECT p.kind AS originKind,p.value AS originValue,t.kind,t.value,MIN(t.label) AS label,COUNT(*) AS count ' +
    'FROM page p JOIN scoped_terms o ON o.kind=p.kind AND o.value=p.value ' +
    'JOIN scoped_terms t ON t.source=o.source AND t.id=o.id ' +
    "WHERE (t.kind<>p.kind OR t.value<>p.value) AND (p.kind<>'series' OR t.kind='character') " +
    'GROUP BY p.kind,p.value,t.kind,t.value), ranked AS (' +
    "SELECT *, ROW_NUMBER() OVER (PARTITION BY originKind,originValue ORDER BY " +
    "CASE WHEN originKind='character' AND kind IN ('series','tag') THEN 0 ELSE 1 END,count DESC,kind,value) AS position " +
    'FROM cooccurrence) SELECT * FROM ranked WHERE position<=5 ORDER BY originKind,originValue,position').all(args)
  for (const term of related) {
    groups.get(JSON.stringify([term.originKind, term.originValue])).related.push(termsDto(term))
  }
  return { ok: true, items: [...groups.values()], total }
}


function reclassify(db, input) {
  if (input?.targetDimension !== undefined && input.dimension !== 'tag') return BAD_INPUT
  const term = readFacet(input?.targetDimension === undefined ? input : {
    ...input, kind: input.targetDimension,
  })
  if (!term) return BAD_INPUT
  return db.transaction(() => {
    if (!ordinaryLibraryIdentityAllowed(db, { ...input, scope: undefined })) return { ok: false, code: 'LIBRARY_POLICY_DENIED' }
    const ensured = ensureFacetSchema(db)
    if (!ensured.ok) return ensured
    const tag = db.prepare("SELECT 1 FROM resource_facets WHERE kind='tag' AND value=? LIMIT 1").get(term.value)
    if (!tag) return { ok: false, code: 'NOT_FOUND' }
    if (term.kind === 'tag') {
      db.prepare("DELETE FROM resource_facet_meta WHERE scope='promotion' AND kind='tag' AND value=?").run(term.value)
    } else {
      db.prepare("INSERT OR REPLACE INTO resource_facet_meta (scope,kind,value,data) VALUES ('promotion','tag',?,?)").run(term.value, term.kind)
      db.prepare("INSERT OR IGNORE INTO resource_facet_meta " +
        "(scope,kind,value,data,dimension,facetCanonical,customCoverPath,parentCanonical,aliasesJson,pinned,updatedAt) " +
        "SELECT 'metadata',?,value,'',?,value,customCoverPath,parentCanonical,aliasesJson,pinned,? " +
        "FROM resource_facet_meta WHERE scope='metadata' AND kind='tag' AND value=?")
        .run(term.kind, term.kind, new Date().toISOString(), term.value)
    }
    return { ok: true }
  }).immediate()
}

function pin(db, input) {
  const term = readFacet(input)
  if (!term || typeof input.pinned !== 'boolean') return BAD_INPUT
  return db.transaction(() => {
    if (!ordinaryLibraryIdentityAllowed(db, { ...input, scope: undefined })) return { ok: false, code: 'LIBRARY_POLICY_DENIED' }
    const ensured = ensureFacetSchema(db)
    if (!ensured.ok) return ensured
    db.prepare("INSERT INTO resource_facet_meta (scope,kind,value,data,dimension,facetCanonical,pinned,updatedAt) " +
      "VALUES ('metadata',?,?,'',?,?,?,?) ON CONFLICT(scope,kind,value) DO UPDATE SET " +
      "pinned=excluded.pinned,updatedAt=excluded.updatedAt")
      .run(term.kind, term.value, term.kind, term.value, Number(input.pinned), new Date().toISOString())
    return { ok: true }
  }).immediate()
}

function queryResources(db, input = {}, options = {}) {
  return db.transaction(() => queryResourcesTx(db, input, options)).immediate()
}

function listSummary(db, input = {}, options = {}) {
  if (options.disguise !== false) return EMPTY
  return db.transaction(() => listSummaryTx(db, input)).immediate()
}

function creatorFacetMembers(db, canonical, candidate = null, limit = 96) {
  return db.prepare(`
    WITH matches AS (
      SELECT source,id FROM resource_facets WHERE kind='creator' AND value=@canonical
      UNION
      SELECT f.source,f.id FROM resource_facets f
        JOIN resource_facet_meta p ON p.scope='promotion' AND p.kind='tag' AND p.value=f.value
        WHERE f.kind='tag' AND p.data='creator' AND f.value=@canonical
    )
    SELECT m.source,m.id,json_extract(r.details,'$.resourceType') AS resourceType
    FROM matches m JOIN resource_facets r ON r.source=m.source AND r.id=m.id AND r.kind=''
    WHERE @id IS NULL OR (m.id=@id AND m.source=@source) OR m.source='media_groups'
    ORDER BY CASE WHEN @representative THEN
      CASE WHEN json_extract(r.details,'$.hasCover') THEN 0
           WHEN m.source IN ('singleImage','manga','media_groups') THEN 1 ELSE 2 END
      ELSE 0 END, m.source,m.id LIMIT @limit
  `).all({
    canonical, source: candidate?.source ?? null, id: candidate?.id ?? null, limit: candidate ? -1 : limit, representative: Number(limit < 96),
  })
}

module.exports = { creatorFacetMembers, ensureFacetSchema, upgradeExistingFacetSchema, ensure, refresh, rebuild, listSummary, queryResources, reclassify, pin, facetsCte, attachSources, registerSearchFold, searchKey }
