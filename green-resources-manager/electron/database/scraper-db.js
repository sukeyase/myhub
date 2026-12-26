const fs = require('node:fs')
const path = require('node:path')
const sqlite = require('./sqlite')
const { RESOURCE_TABLES } = require('./resource-table-map')
const {
  canonicalResourceIdentity,
  identityToTableName,
  TABLE_LEGACY_DEFAULT_TYPE,
} = require('./resource-identity')
const { syncEntityTagsTx } = require('./tag-index-repository')

const SCRAPER_FILENAME = 'scraper-library.db'
const RESOURCE_PATH_KEYS = ['resourcePath', 'executablePath', 'filePath', 'folderPath']
const MATCH_FIELDS = new Set(['resourceFileName', 'resourceFolderName'])
const IDENTITY_FIELDS = new Set(['id', 'resourceType', 'resource_type'])
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function parseRecord(text) {
  try {
    const value = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

function parseIncomingRecord(value) {
  if (typeof value === 'string') return parseRecord(value)
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null
}

function withDatabase(file, options, use) {
  const Database = require('better-sqlite3')
  const db = new Database(file, options)
  try {
    return use(db)
  } finally {
    db.close()
  }
}

function withLibrary(use) {
  const file = path.join(path.dirname(sqlite.getDatabasePath()), SCRAPER_FILENAME)
  return withDatabase(file, {}, db => {
    db.transaction(() => {
      for (const table of RESOURCE_TABLES) {
        db.exec('CREATE TABLE IF NOT EXISTS "' + table + '" (' +
          '_id INTEGER PRIMARY KEY AUTOINCREMENT, jsonData TEXT NOT NULL, updateTime TEXT NOT NULL, author TEXT)')
      }
    }).immediate()
    return use(db)
  })
}

function attempt(operation, use) {
  try {
    return use()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[ScraperDB] ' + operation + '失败:', message)
    return { ok: false, message }
  }
}

function hasTable(db, table) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table))
}

function withTableRows(db, table, order = '') {
  return db.prepare('SELECT _id, jsonData, updateTime, author FROM "' + table + '"' + order)
}

function libraryRecords(db, external = false) {
  const rows = []
  for (const sourceTable of RESOURCE_TABLES) {
    if (external && !hasTable(db, sourceTable)) continue
    try {
      const records = withTableRows(db, sourceTable, ' ORDER BY _id DESC').iterate()
      for (const record of records) rows.push({ ...record, sourceTable })
    } catch (error) {
      if (!external) throw error
      // External libraries may have only some of the resource tables.
    }
  }
  return rows.sort((first, second) => String(second.updateTime || '').localeCompare(String(first.updateTime || '')))
}

function archiveAuthor(db) {
  if (!hasTable(db, 'user')) return null
  // The archive format originally stored user_data; newer saves use jsonData.
  try {
    const row = db.prepare('SELECT * FROM user WHERE id = ?').get('main')
    const author = (parseRecord(row?.jsonData) ?? parseRecord(row?.user_data))?.name
    return author ? String(author).trim() || null : null
  } catch {
    return null
  }
}

function textKey(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function firstPath(resource) {
  return RESOURCE_PATH_KEYS.map(key => resource[key]).find(value => typeof value === 'string' && value.trim()) || ''
}

function localPathParts(value) {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw) return { name: '', parent: '', folder: '' }
  // Archives can move between hosts. Select the syntax from the stored path.
  const syntax = /^[a-z]:/i.test(raw) || raw.includes('\\') ? path.win32 : path.posix
  const normalized = syntax.normalize(raw)
  const directory = syntax.dirname(normalized)
  return {
    name: syntax.basename(normalized),
    parent: directory === '.' ? '' : directory.replace(/\\/g, '/').toLowerCase(),
    folder: directory === '.' ? '' : syntax.basename(directory),
  }
}

function websiteParent(value) {
  try {
    const url = new URL(value)
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      return (url.origin + path.posix.dirname(url.pathname)).toLowerCase()
    }
  } catch {
    // Legacy website rows may also contain local shortcuts.
  }
  return localPathParts(value).parent
}

function portableRecord(table, row, allowedFields) {
  let data = { ...parseRecord(row.jsonData), id: row.id }
  if (Array.isArray(allowedFields) && allowedFields.length > 0) {
    data = Object.fromEntries(allowedFields
      .filter(key => typeof key === 'string' && Object.hasOwn(data, key))
      .map(key => [key, data[key]]))
  }
  if (table === 'website') return data

  const source = firstPath(data)
  if (!source && !RESOURCE_PATH_KEYS.some(key => Object.hasOwn(data, key))) return data
  const { name, folder } = localPathParts(source)
  for (const key of RESOURCE_PATH_KEYS) delete data[key]
  return { ...data, resourceFileName: name, resourceFolderName: folder }
}

async function scraperDbImportFromArchive(scrapableFieldsByTable, sourceDbPath) {
  return attempt('导入', () => {
    if (sourceDbPath != null && sourceDbPath !== '' &&
        (typeof sourceDbPath !== 'string' || !fs.existsSync(sourceDbPath))) {
      return { ok: false, message: '找不到指定的存档数据库' }
    }
    const archivePath = sourceDbPath || sqlite.getDatabasePath()
    return withDatabase(archivePath, { readonly: true, fileMustExist: true }, archive => {
      return archive.transaction(() => {
        const author = archiveAuthor(archive)
        const timestamp = new Date().toISOString()
        return withLibrary(library => library.transaction(() => {
          let count = 0
          for (const table of RESOURCE_TABLES) {
            library.prepare('DELETE FROM "' + table + '"').run()
            if (!hasTable(archive, table)) continue
            const insert = library.prepare('INSERT INTO "' + table + '" (jsonData, updateTime, author) VALUES (?, ?, ?)')
            const records = archive.prepare('SELECT id, jsonData FROM "' + table + '"').iterate()
            for (const record of records) {
              const payload = portableRecord(table, record, scrapableFieldsByTable?.[table])
              insert.run(JSON.stringify(payload), timestamp, author)
              count++
            }
          }
          return { ok: true, count }
        }).immediate())
      })()
    })
  })
}

async function scraperDbGetAll() {
  return attempt('读取', () => withLibrary(db => db.transaction(() => ({ ok: true, data: libraryRecords(db) }))()))
}

async function scraperDbSearch(sourceTable, name, resourcePath) {
  if (!RESOURCE_TABLES.has(sourceTable)) return { ok: false, message: '无效的资源表: ' + sourceTable }
  return attempt('搜索', () => withLibrary(db => {
    const isWebsite = sourceTable === 'website'
    const queryName = textKey(name)
    const query = localPathParts(resourcePath)
    const queryParent = isWebsite ? websiteParent(resourcePath) : query.parent
    const matches = []
    for (const row of withTableRows(db, sourceTable).iterate()) {
      const data = parseRecord(row.jsonData)
      if (!data) continue
      const nameMatches = Boolean(queryName && queryName === textKey(data.name))
      const sourcePath = firstPath(data)
      const sourceParent = isWebsite ? websiteParent(sourcePath) : localPathParts(sourcePath).parent
      const folderMatches = sourceParent
        ? Boolean(queryParent && queryParent === sourceParent)
        : Boolean(!isWebsite && query.folder && textKey(query.folder) === textKey(data.resourceFolderName))
      if (nameMatches || folderMatches) {
        const matchType = nameMatches && folderMatches ? 'name+folder' : nameMatches ? 'name' : 'folder'
        matches.push({ ...row, sourceTable, matchType })
      }
    }
    return { ok: true, matches }
  }))
}

function isEmpty(value) {
  return value === null || value === undefined || value === ''
}

async function scraperDbApplyToResource(sourceTable, mainResourceId, jsonData) {
  if (!RESOURCE_TABLES.has(sourceTable)) return { ok: false, message: '无效的资源表: ' + sourceTable }
  const incoming = parseIncomingRecord(jsonData)
  if (!incoming) return { ok: false, message: '解析刮削数据失败' }

  return attempt('应用', () => withDatabase(sqlite.getDatabasePath(), { fileMustExist: true }, db => {
    return db.transaction(() => {
      const row = db.prepare('SELECT id, jsonData FROM "' + sourceTable + '" WHERE id = ?').get(mainResourceId)
      if (!row) return { ok: false, message: '未找到主存档资源' }
      const current = parseRecord(row.jsonData)
      if (!current) return { ok: false, message: '主存档资源数据已损坏' }

      const identity = canonicalResourceIdentity(current.resourceType ?? TABLE_LEGACY_DEFAULT_TYPE[sourceTable])
      if (identityToTableName(identity) !== sourceTable) return { ok: false, message: '主存档资源类型与目标表不符' }
      const additions = Object.fromEntries(Object.entries(incoming).filter(([key, value]) =>
        !IDENTITY_FIELDS.has(key) && !MATCH_FIELDS.has(key) && !RESERVED_KEYS.has(key) &&
        isEmpty(current[key]) && !isEmpty(value)
      ))
      if (Object.keys(additions).length === 0) {
        return { ok: true, message: '无需更新（主存档已有完整数据）', committedData: current, filledFields: [] }
      }

      const norm = sqlite.normalizeResourcePayloadForSave(db, sourceTable, {
        id: row.id,
        jsonData: JSON.stringify({ ...current, ...additions }),
      }, identity)
      if (!norm.ok) return { ok: false, message: '主存档资源数据无法安全更新' }
      const committedData = parseRecord(norm.jsonToStore)
      if (!committedData) return { ok: false, message: '主存档资源数据无法安全更新' }
      const filledFields = Object.keys(additions).filter(key => !isEmpty(committedData[key]))
      if (filledFields.length === 0) {
        return { ok: true, message: '无需更新（可补全字段已锁定）', committedData: current, filledFields }
      }
      db.prepare('UPDATE "' + sourceTable + '" SET jsonData = ? WHERE id = ?').run(norm.jsonToStore, row.id)
      if (filledFields.includes('tags') && hasTable(db, 'resource_tags')) {
        syncEntityTagsTx(db, { entityKind: 'resource', resourceType: identity, resourceId: String(row.id), tags: committedData.tags })
      }
      return { ok: true, committedData, filledFields }
    }).immediate()
  }))
}

async function scraperDbClear() {
  return attempt('清空', () => withLibrary(db => db.transaction(() => {
    for (const table of RESOURCE_TABLES) db.prepare('DELETE FROM "' + table + '"').run()
    return { ok: true }
  }).immediate()))
}

async function scraperDbReadExternal(dbPath) {
  if (typeof dbPath !== 'string' || !dbPath) return { ok: false, message: '未指定数据库路径' }
  if (!fs.existsSync(dbPath)) return { ok: false, message: '文件不存在' }
  return attempt('读取外部库', () => withDatabase(dbPath, { readonly: true, fileMustExist: true },
    db => db.transaction(() => ({ ok: true, data: libraryRecords(db, true) }))()))
}

async function scraperDbMerge(overwrites, adds) {
  return attempt('合并', () => withLibrary(db => db.transaction(() => {
    let overwritten = 0
    let added = 0
    for (const row of overwrites || []) {
      if (!RESOURCE_TABLES.has(row.sourceTable)) continue
      overwritten += db.prepare(
        'UPDATE "' + row.sourceTable + '" SET jsonData = ?, updateTime = ?, author = ? WHERE _id = ?'
      ).run(row.jsonData || '', row.updateTime || '', row.author ?? null, row.localId).changes
    }
    for (const row of adds || []) {
      if (!RESOURCE_TABLES.has(row.sourceTable)) continue
      added += db.prepare('INSERT INTO "' + row.sourceTable + '" (jsonData, updateTime, author) VALUES (?, ?, ?)')
        .run(row.jsonData || '', row.updateTime || '', row.author ?? null).changes
    }
    return { ok: true, overwritten, added }
  }).immediate()))
}

module.exports = {
  scraperDbImportFromArchive,
  scraperDbGetAll,
  scraperDbClear,
  scraperDbSearch,
  scraperDbApplyToResource,
  scraperDbReadExternal,
  scraperDbMerge,
}
