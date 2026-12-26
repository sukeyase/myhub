/**
 * ResourceFolder Repository
 *
 * Independent CRUD + transaction layer for the resource_folders table.
 * Follows the same id + jsonData + timestamp + version pattern as regular
 * resource tables but is completely isolated — folders never mix with
 * regular resources in queries.
 *
 * Connection ownership:
 *  - Public methods acquire a connection, execute, and close in finally.
 *  - Transaction helpers (ending in Tx) receive db from the caller.
 *  - Tests inject a factory via __setDbFactory.
 */

const path = require('path')
const fs = require('fs')
const crypto = require('crypto')
const { resolveTableName } = require('./resource-table-map')
const {
  canonicalResourceIdentity,
  identityToTableName,
  TABLE_LEGACY_DEFAULT_TYPE,
} = require('./resource-identity')
const { legacyPageIdToPageTableName } = require('./category-ids')
const coverCache = require('../utils/folder-cover-cache')
const { syncEntityTagsTx, deleteEntityTagsTx } = require('./tag-index-repository')
const { deleteOrdinaryCatalogRows } = require('./catalog-relations')

function tagIndexTableExists(db) {
  return !!db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='resource_tags'"
  ).get()
}

// ============================================================================
// Constants
// ============================================================================

const FOLDER_ID_RE = /^[a-z0-9]{1,128}$/
const MAX_FOLDER_DEPTH = 64
const MAX_SUBTREE_NODES = 10000

const ALLOWED_PAGE_IDS = new Set([
  'games', 'software', 'images', 'single-image',
  'videos', 'anime-series', 'novels', 'websites',
  'audio', 'other',
])

/** Maps pageId → Set of canonical resource identities (also accepts historical aliases). */
const PAGE_COMPATIBLE_RESOURCE_TYPES = Object.freeze({
  'games':          new Set(['games', 'game']),
  'software':       new Set(['software']),
  'images':         new Set(['manga']),
  'single-image':   new Set(['singleImage', 'single-image']),
  'videos':         new Set(['video', 'movie']),
  'anime-series':   new Set(['videoFolder', 'animation']),
  'novels':         new Set(['novel']),
  'websites':       new Set(['website']),
  'audio':          new Set(['audio', 'audioFolder']),
  'other':          new Set(['other']),
})

const UPDATABLE_FIELDS = new Set([
  'name', 'description', 'tags', 'metadata',
  'physicalFolderPath', 'storageBinding', 'defaultOpenMode',
])

const VALID_OPEN_MODES = new Set(['expand', 'window'])
// Backend metadata whitelist (must match frontend ResourceFolder.ts)
// 第 20 阶段：+ translator/publishDate/isbn/language/volume（无 seriesInfo）
const FOLDER_METADATA_WHITELIST = new Set([
  'developers', 'publisher', 'engine', 'nickname',
  'nameZh', 'nameEn', 'nameJa',
  'developer',
  'author',
  'genre', 'publishYear',
  'translator', 'publishDate', 'isbn', 'language', 'volume',
  'series', 'actors', 'voiceActors', 'productionTeam',
  'artist',
  'category',
])

function filterMetadata(raw) {
  if (!raw || typeof raw !== 'object') return {}
  const result = {}
  for (const key of Object.keys(raw)) {
    if (FOLDER_METADATA_WHITELIST.has(key)) {
      const value = raw[key]
      if (value !== undefined && value !== null && value !== '') {
        result[key] = value
      }
    }
  }
  return result
}

// ============================================================================
// Error type
// ============================================================================

class RepositoryError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

// ============================================================================
// Test injection
// ============================================================================

let __testDbFactory = null
let __failIfNoFactory = false

function __setDbFactory(factory) {
  __testDbFactory = factory
}

function __resetDbFactory() {
  __testDbFactory = null
}

function __setFailIfNoFactory(v) {
  __failIfNoFactory = v
}

// Phase 9: Fault injection for stageFolderCover tests
let __stageHooks = null // { afterWrite?: () => void, afterRename?: () => void, onSetActiveStage?: () => void }

function __setStageHooks(hooks) {
  __stageHooks = hooks
}

function __resetStageHooks() {
  __stageHooks = null
}

// ============================================================================
// Connection management
// ============================================================================

function getDatabasePath() {
  try {
    const sqlite = require('./sqlite')
    return sqlite.getDatabasePath()
  } catch (error) {
    const dataRoot = require('../utils/data-root')
    if (dataRoot.usesRedirectedStorage()) throw error
    const saveDataDir = dataRoot.getSaveDataDir()
    if (!fs.existsSync(saveDataDir)) {
      fs.mkdirSync(saveDataDir, { recursive: true })
    }
    return path.join(saveDataDir, 'database.db')
  }
}

function acquireDb() {
  if (__testDbFactory) return __testDbFactory()
  if ((typeof process !== 'undefined' && (process.env.VITEST === 'true' || process.env.NODE_ENV === 'test')) || __failIfNoFactory) {
    throw new Error('TEST_DB_NOT_CONFIGURED: Public Repository method requires __setDbFactory injection. Do not open default SaveData in tests.')
  }
  const Database = require('better-sqlite3')
  return new Database(getDatabasePath())
}

// ============================================================================
// Table management
// ============================================================================

function ensureTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS resource_folders (
      id TEXT PRIMARY KEY,
      pageId TEXT NOT NULL,
      resourceType TEXT NOT NULL,
      jsonData TEXT NOT NULL,
      timestamp TEXT,
      version TEXT
    )
  `)
  const idx = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_resource_folders_page'"
  ).get()
  if (!idx) {
    db.exec(
      'CREATE INDEX idx_resource_folders_page ON resource_folders(pageId, resourceType)'
    )
  }
}

// ============================================================================
// Validation helpers
// ============================================================================

function validatePageId(pageId) {
  if (typeof pageId !== 'string' || pageId.length === 0) {
    throw new RepositoryError('INVALID_PAGE_ID', '页面标识无效')
  }
  if (!ALLOWED_PAGE_IDS.has(pageId)) {
    throw new RepositoryError('INVALID_PAGE_ID', '页面标识无效')
  }
}

function validateResourceType(resourceType) {
  if (typeof resourceType !== 'string' || resourceType.length === 0) {
    throw new RepositoryError('INVALID_RESOURCE_TYPE', '资源类型无效')
  }
  const tableName = resolveTableName(resourceType)
  if (!tableName) {
    throw new RepositoryError('INVALID_RESOURCE_TYPE', '资源类型无效')
  }
}

function validatePageResourceTypeCompatibility(pageId, resourceType) {
  validatePageId(pageId)
  validateResourceType(resourceType)
  const compatible = PAGE_COMPATIBLE_RESOURCE_TYPES[pageId]
  const canonical = canonicalResourceIdentity(resourceType) || resourceType
  if (!compatible || !compatible.has(canonical)) {
    throw new RepositoryError('RESOURCE_TYPE_MISMATCH', '该资源类型不能加入此文件夹')
  }
}

function validateResourceTypeArray(pageId, resourceTypes) {
  const arr = Array.isArray(resourceTypes) ? resourceTypes : [resourceTypes]
  if (arr.length === 0) {
    throw new RepositoryError('INVALID_INPUT', '缺少 resourceType')
  }
  for (const rt of arr) {
    validatePageResourceTypeCompatibility(pageId, rt)
  }
}

function sanitizeParentFolderId(value) {
  if (value === null || value === undefined) return null
  if (typeof value === 'string' && value.length > 0) return value
  return null
}

function getSaveDataDirectoryInternal() {
  const dbPath = getDatabasePath()
  return path.dirname(dbPath)
}

/**
 * Sanitize cachedCoverPath, verifying it is within the expected folder namespace.
 * Returns the path if valid, undefined otherwise.
 * @param {unknown} value
 * @param {string|undefined} folderId
 * @returns {string|undefined}
 */
function sanitizeCachedCoverPath(value, folderId) {
  if (!folderId || typeof folderId !== 'string' || folderId.trim().length === 0) {
    return undefined
  }
  if (typeof value !== 'string') return undefined
  if (value.trim().length === 0) return undefined
  if (value.includes('..')) return undefined
  if (value.includes('\\')) return undefined
  if (value.length > 512) return undefined

  const expectedPrefix = `cover/folders/${folderId}/`
  if (!value.startsWith(expectedPrefix)) return undefined
  const remainder = value.slice(expectedPrefix.length)
  if (!/^[a-zA-Z0-9_\-\.]+$/.test(remainder)) return undefined
  if (remainder.length === 0 || remainder.length > 255) return undefined

  return value
}

// ============================================================================
// Internal CRUD (receive db, do NOT manage connection)
// ============================================================================

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 11)
}

function insertFolderTx(db, folderData) {
  const now = new Date().toISOString()
  const id = folderData.id || generateId()

  const jsonData = {
    name: folderData.name || '',
    description: folderData.description || '',
    tags: Array.isArray(folderData.tags) ? [...folderData.tags] : [],
    metadata: filterMetadata(folderData.metadata),
    physicalFolderPath: folderData.physicalFolderPath || undefined,
    storageBinding: folderData.storageBinding ?? null,
    defaultOpenMode: VALID_OPEN_MODES.has(folderData.defaultOpenMode)
      ? folderData.defaultOpenMode : 'expand',
    parentFolderId: sanitizeParentFolderId(folderData.parentFolderId),
    coverMode: undefined,
    coverResourceId: undefined,
    cachedCoverPath: undefined,
    createdAt: folderData.createdAt || now,
    updatedAt: folderData.updatedAt || now,
  }

  db.prepare(`
    INSERT INTO resource_folders (id, pageId, resourceType, jsonData, timestamp, version)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, folderData.pageId, folderData.resourceType,
         JSON.stringify(jsonData), now, null)

  // Phase 17: Tag 索引同步
  if (tagIndexTableExists(db)) {
    const folderIdentity = canonicalResourceIdentity(folderData.resourceType)
    if (folderIdentity) {
      syncEntityTagsTx(db, {
        entityKind: 'folder',
        resourceType: folderIdentity,
        resourceId: id,
        tags: jsonData.tags,
      })
    }
  }

  return { id, pageId: folderData.pageId, resourceType: folderData.resourceType, ...jsonData }
}

function getFolderByIdTx(db, folderId) {
  const row = db.prepare(
    'SELECT id, pageId, resourceType, jsonData, timestamp, version FROM resource_folders WHERE id = ?'
  ).get(folderId)
  if (!row) return null
  const parsed = JSON.parse(row.jsonData)
  return {
    id: row.id,
    pageId: row.pageId,
    resourceType: row.resourceType,
    ...parsed,
    timestamp: row.timestamp ?? undefined,
    version: row.version ?? undefined,
  }
}

function getFoldersByPageTx(db, pageId, resourceTypes) {
  const arr = Array.isArray(resourceTypes) ? resourceTypes : [resourceTypes]
  if (arr.length === 0) return []

  const placeholders = arr.map(() => '?').join(', ')
  const rows = db.prepare(
    `SELECT id, pageId, resourceType, jsonData, timestamp, version
     FROM resource_folders
     WHERE pageId = ? AND resourceType IN (${placeholders})
     ORDER BY json_extract(jsonData, '$.createdAt') DESC`
  ).all(pageId, ...arr)

  return rows.map(row => {
    const parsed = JSON.parse(row.jsonData)
    return {
      id: row.id,
      pageId: row.pageId,
      resourceType: row.resourceType,
      ...parsed,
      timestamp: row.timestamp ?? undefined,
      version: row.version ?? undefined,
    }
  })
}

function updateFolderTx(db, folderId, updates) {
  const existing = getFolderByIdTx(db, folderId)
  if (!existing) {
    throw new RepositoryError('FOLDER_NOT_FOUND', '文件夹不存在')
  }

  // Whitelist allowed fields
  for (const key of Object.keys(updates)) {
    if (!UPDATABLE_FIELDS.has(key)) {
      throw new RepositoryError('INVALID_INPUT', `不允许修改字段: ${key}`)
    }
  }

  // Validate coverMode / coverResourceId constraints
  if ('coverMode' in updates && updates.coverMode !== undefined) {
    if (!['child-resource', 'custom'].includes(updates.coverMode)) {
      throw new RepositoryError('INVALID_INPUT', 'coverMode 无效')
    }
    if (updates.coverMode === 'child-resource') {
      if (typeof updates.coverResourceId !== 'string' || updates.coverResourceId.trim().length === 0) {
        throw new RepositoryError('INVALID_INPUT', 'child-resource 模式需要 coverResourceId')
      }
    } else {
      // custom mode: coverResourceId must be undefined
      if (updates.coverResourceId !== undefined) {
        throw new RepositoryError('INVALID_INPUT', 'custom 模式不需要 coverResourceId')
      }
    }
  }

  // Validate defaultOpenMode if provided
  if (updates.defaultOpenMode && !VALID_OPEN_MODES.has(updates.defaultOpenMode)) {
    throw new RepositoryError('INVALID_INPUT', 'defaultOpenMode 无效')
  }

  const now = new Date().toISOString()
  const merged = {
    ...existing,
    ...updates,
    updatedAt: now,
  }
  // Never let updates modify these
  merged.id = existing.id
  merged.pageId = existing.pageId
  merged.resourceType = existing.resourceType
  merged.parentFolderId = existing.parentFolderId ?? null
  merged.createdAt = existing.createdAt
  merged.isFolder = undefined

  // Build jsonData
  const jsonData = {
    name: merged.name || '',
    description: merged.description || '',
    tags: Array.isArray(merged.tags) ? [...merged.tags] : [],
    metadata: filterMetadata(merged.metadata),
    physicalFolderPath: merged.physicalFolderPath || undefined,
    storageBinding: merged.storageBinding ?? null,
    defaultOpenMode: VALID_OPEN_MODES.has(merged.defaultOpenMode)
      ? merged.defaultOpenMode : 'expand',
    parentFolderId: existing.parentFolderId ?? null,
    coverMode: merged.coverMode,
    coverResourceId: merged.coverResourceId,
    cachedCoverPath: merged.cachedCoverPath,
    coverResourceId: merged.coverResourceId,
    cachedCoverPath: merged.cachedCoverPath,
    createdAt: merged.createdAt,
    updatedAt: merged.updatedAt,
  }

  db.prepare(`
    UPDATE resource_folders
    SET jsonData = ?, timestamp = ?
    WHERE id = ?
  `).run(JSON.stringify(jsonData), now, folderId)

  // Phase 17: Tag 索引同步
  if (tagIndexTableExists(db)) {
    const folderIdentity = canonicalResourceIdentity(existing.resourceType)
    if (folderIdentity) {
      syncEntityTagsTx(db, {
        entityKind: 'folder',
        resourceType: folderIdentity,
        resourceId: folderId,
        tags: jsonData.tags,
      })
    }
  }

  return { id: folderId, pageId: existing.pageId, resourceType: existing.resourceType, ...jsonData }
}

// ============================================================================
// Transaction helpers (receive db from caller)
// ============================================================================

function assignResourceToFolderTx(db, resourceId, inputResourceType, folderId, affectedFolderIds) {
  // 1. Verify folder exists
  const folder = getFolderByIdTx(db, folderId)
  if (!folder) throw new RepositoryError('FOLDER_NOT_FOUND', '文件夹不存在')

  // 2. Verify compatibility via page-level resource type set
  const tableName = resolveTableName(inputResourceType)
  if (!tableName) throw new RepositoryError('INVALID_RESOURCE_TYPE', '资源类型无效')

  // 4. Read resource's actual jsonData.resourceType
  const row = db.prepare(
    `SELECT id, jsonData FROM "${tableName}" WHERE id = ?`
  ).get(resourceId)
  if (!row) throw new RepositoryError('RESOURCE_NOT_FOUND', '资源不存在')

  const resourceJson = JSON.parse(row.jsonData)
  // Never fall back to IPC input — jsonData.resourceType must be a valid string
const actualResourceType = (typeof resourceJson.resourceType === 'string' && resourceJson.resourceType.trim().length > 0)
  ? resourceJson.resourceType.trim()
  : null
if (!actualResourceType) throw new RepositoryError('INVALID_RESOURCE_TYPE', '资源数据中缺少有效的 resourceType')

  // 5. Verify category compatibility
  const compatibleTypes = PAGE_COMPATIBLE_RESOURCE_TYPES[folder.pageId]
  if (!compatibleTypes || !compatibleTypes.has(canonicalResourceIdentity(actualResourceType) || actualResourceType)) {
    throw new RepositoryError('RESOURCE_TYPE_MISMATCH', '该资源类型不能加入此文件夹')
  }

  // 6. Atomic update
  const runTransaction = db.transaction(() => {
    db.prepare(`
      UPDATE "${tableName}"
      SET jsonData = json_set(jsonData, '$.parentFolderId', ?)
      WHERE id = ?
    `).run(folderId, resourceId)
  })

  runTransaction()
  if (typeof resourceJson.parentFolderId === 'string' && resourceJson.parentFolderId) {
    affectedFolderIds?.add(resourceJson.parentFolderId)
  }
  return { ok: true }
}

function unassignResourceFromFolderTx(db, resourceId, inputResourceType, affectedFolderIds) {
  const tableName = resolveTableName(inputResourceType)
  if (!tableName) throw new RepositoryError('INVALID_RESOURCE_TYPE', '资源类型无效')

  const row = db.prepare(
    `SELECT id, jsonData FROM "${tableName}" WHERE id = ?`
  ).get(resourceId)
  if (!row) throw new RepositoryError('RESOURCE_NOT_FOUND', '资源不存在')

  db.prepare(`
    UPDATE "${tableName}"
    SET jsonData = json_set(jsonData, '$.parentFolderId', null)
    WHERE id = ?
  `).run(resourceId)

  if (affectedFolderIds) {
    const parentFolderId = JSON.parse(row.jsonData)?.parentFolderId
    if (typeof parentFolderId === 'string' && parentFolderId) affectedFolderIds.add(parentFolderId)
  }
  return { ok: true }
}

function deleteFolderTx(db, folderId) {
  const folder = getFolderByIdTx(db, folderId)
  if (!folder) throw new RepositoryError('FOLDER_NOT_FOUND', '文件夹不存在')

  const pageId = folder.pageId
  const compatibleTypes = PAGE_COMPATIBLE_RESOURCE_TYPES[pageId]
  if (!compatibleTypes) throw new RepositoryError('INVALID_PAGE_ID', '页面 ID 无效')

  // Map to table names, dedup via Set (audio/audioFolder both → audio)
  const tableNames = new Set()
  for (const typeStr of compatibleTypes) {
    const t = resolveTableName(typeStr)
    if (t) tableNames.add(t)
  }

  const runTransaction = db.transaction(() => {
    // Unassign all child resources
    for (const tableName of tableNames) {
      db.prepare(`
        UPDATE "${tableName}"
        SET jsonData = json_set(jsonData, '$.parentFolderId', null)
        WHERE json_extract(jsonData, '$.parentFolderId') = ?
      `).run(folderId)
    }

    // Phase 17: 清除文件夹 Tag 索引
    if (tagIndexTableExists(db)) {
      const folderIdentity = canonicalResourceIdentity(folder.resourceType)
      if (folderIdentity) {
        deleteEntityTagsTx(db, { entityKind: 'folder', resourceType: folderIdentity, resourceId: folderId })
      }
    }

    // Delete folder record
    db.prepare('DELETE FROM resource_folders WHERE id = ?').run(folderId)
  })

  runTransaction()
  return { ok: true }
}

function getChildResourcesTx(db, folderId) {
  const folder = getFolderByIdTx(db, folderId)
  if (!folder) throw new RepositoryError('FOLDER_NOT_FOUND', '文件夹不存在')

  const pageId = folder.pageId
  const compatibleTypes = PAGE_COMPATIBLE_RESOURCE_TYPES[pageId]
  if (!compatibleTypes) return []

  const tableNames = new Set()
  for (const typeStr of compatibleTypes) {
    const t = resolveTableName(typeStr)
    if (t) tableNames.add(t)
  }

  const results = []
  for (const tableName of tableNames) {
    const rows = db.prepare(`
      SELECT id, jsonData, timestamp, version
      FROM "${tableName}"
      WHERE json_extract(jsonData, '$.parentFolderId') = ?
    `).all(folderId)
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.jsonData)
        results.push({ id: row.id, ...parsed, timestamp: row.timestamp ?? undefined, version: row.version ?? undefined })
      } catch {
        results.push({ id: row.id, timestamp: row.timestamp ?? undefined, version: row.version ?? undefined })
      }
    }
  }
  return results
}

// ============================================================================
// TX Helpers: Phase 9 (receive db from caller)
// ============================================================================

/**
 * Merge two tag arrays preserving insertion order and deduplicating
 * case-sensitively via NFC normalization.
 * @param {string[]|undefined} existingTags
 * @param {string[]|undefined} folderTags
 * @returns {string[]}
 */
function mergeTagsPreserveOrder(existingTags, folderTags) {
  const result = []
  const seen = new Set()

  function appendTag(t) {
    if (typeof t !== 'string') return
    const trimmed = t.trim()
    if (trimmed.length === 0) return
    const key = trimmed.normalize('NFC')
    if (!seen.has(key)) {
      seen.add(key)
      result.push(trimmed)
    }
  }

  if (Array.isArray(existingTags)) {
    for (const t of existingTags) appendTag(t)
  }
  if (Array.isArray(folderTags)) {
    for (const t of folderTags) appendTag(t)
  }

  return result
}

/**
 * Write cover fields (coverMode, coverResourceId, cachedCoverPath) to folder jsonData.
 * Validates constraints and cachedCoverPath namespace.
 * @param {object} db
 * @param {string} folderId
 * @param {{ coverMode: string, coverResourceId?: string|null, cachedCoverPath: string }} fields
 */
function writeFolderCoverFieldsTx(db, folderId, fields) {
  const { coverMode, coverResourceId, cachedCoverPath } = fields

  // Validate coverMode
  if (!['child-resource', 'custom'].includes(coverMode)) {
    throw new RepositoryError('INVALID_INPUT', '无效的 coverMode')
  }

  // Validate constraints
  if (coverMode === 'child-resource') {
    if (!coverResourceId || typeof coverResourceId !== 'string' || coverResourceId.trim().length === 0) {
      throw new RepositoryError('INVALID_INPUT', 'child-resource 模式缺少 coverResourceId')
    }
    if (coverResourceId.length > 128 || /[<>"'\\;]/.test(coverResourceId)) {
      throw new RepositoryError('INVALID_INPUT', 'coverResourceId 包含无效字符')
    }
  } else {
    // custom mode: coverResourceId must be null/undefined
    if (coverResourceId != null) {
      throw new RepositoryError('INVALID_INPUT', 'custom 模式不需要 coverResourceId')
    }
  }

  // Validate cachedCoverPath namespace
  const sanitized = sanitizeCachedCoverPath(cachedCoverPath, folderId)
  if (!sanitized) {
    throw new RepositoryError('INVALID_INPUT', '缓存的封面路径无效')
  }

  const now = new Date().toISOString()
  db.prepare(`
    UPDATE resource_folders
    SET jsonData = json_set(
      json_set(
        json_set(jsonData, '$.coverMode', ?),
        '$.coverResourceId', ?
      ),
      '$.cachedCoverPath', ?
    ),
    timestamp = ?
    WHERE id = ?
  `).run(
    coverMode,
    coverResourceId ?? null,
    sanitized,
    now,
    folderId
  )
}

/**
 * Set parentFolderId on a resource's jsonData.
 * @param {object} db
 * @param {string} tableName
 * @param {string} resourceId
 * @param {string} folderId
 */
function setParentFolderIdTx(db, tableName, resourceId, folderId) {
  db.prepare(`
    UPDATE "${tableName}"
    SET jsonData = json_set(jsonData, '$.parentFolderId', ?)
    WHERE id = ?
  `).run(folderId, resourceId)
}

/**
 * Find a compatible resource by ID, searching only allowed tables.
 * Returns first match. Rejects if 0 matches or >1 matches.
 * @param {object} db
 * @param {string} resourceId
 * @param {Set<string>} allowedTables
 * @param {string|null} expectedFolderId
 * @param {string} pageId
 * @returns {{ ok: true, tableName: string, row: object }}
 *          | {{ ok: false, code: string, message: string }}
 */
function findCompatibleResourceByIdTx(db, resourceId, allowedTables, expectedFolderId, pageId) {
  let foundTableName = null
  let foundRow = null

  for (const tableName of allowedTables) {
    const row = db.prepare(
      `SELECT id, jsonData, timestamp, version FROM "${tableName}" WHERE id = ?`
    ).get(resourceId)
    if (row) {
      if (foundTableName) {
        return { ok: false, code: 'AMBIGUOUS_RESOURCE_ID', message: '资源 ID 在多个表中匹配' }
      }
      foundTableName = tableName
      foundRow = row
    }
  }

  if (!foundRow) {
    return { ok: false, code: 'RESOURCE_NOT_FOUND', message: '资源不存在' }
  }

  // Validate parentFolderId
  if (expectedFolderId !== null && expectedFolderId !== undefined) {
    let jsonData
    try {
      jsonData = JSON.parse(foundRow.jsonData)
    } catch {
      return { ok: false, code: 'INVALID_RESOURCE_DATA', message: '资源数据格式错误' }
    }
    const pfid = jsonData.parentFolderId
    if (pfid !== expectedFolderId) {
      return { ok: false, code: 'RESOURCE_NOT_IN_FOLDER', message: '资源不属于此文件夹' }
    }
  }

  // Validate actual resourceType from jsonData
  let parsed
  try {
    parsed = JSON.parse(foundRow.jsonData)
  } catch {
    return { ok: false, code: 'INVALID_RESOURCE_DATA', message: '资源数据格式错误' }
  }
  const actualResourceType = (typeof parsed.resourceType === 'string' && parsed.resourceType.trim().length > 0)
    ? parsed.resourceType.trim()
    : null
  if (!actualResourceType) {
    return { ok: false, code: 'INVALID_RESOURCE_TYPE', message: '资源缺少有效的 resourceType' }
  }

  // Validate page compatibility
  const compatibleTypes = PAGE_COMPATIBLE_RESOURCE_TYPES[pageId]
  if (!compatibleTypes || !compatibleTypes.has(canonicalResourceIdentity(actualResourceType) || actualResourceType)) {
    return { ok: false, code: 'RESOURCE_TYPE_MISMATCH', message: '资源类型与文件夹页面不兼容' }
  }

  // Validate table consistency — resolveTableName of actualResourceType must match foundTableName
  const resolvedActual = resolveTableName(actualResourceType)
  if (resolvedActual !== foundTableName) {
    return { ok: false, code: 'TABLE_MISMATCH', message: '资源表名不一致' }
  }

  return { ok: true, tableName: foundTableName, row: foundRow }
}

/**
 * Resolve a resource that is assignable (parentFolderId may be null or targetFolderId).
 * Rejects if already in a different folder.
 * @param {object} db
 * @param {string} resourceId
 * @param {Set<string>} allowedTables
 * @param {string} pageId
 * @param {string} targetFolderId
 * @returns {{ ok: true, tableName: string, row: object }}
 *          | {{ ok: false, code: string, message: string }}
 */
function resolveAssignableResourceTx(db, resourceId, allowedTables, pageId, targetFolderId) {
  let foundTableName = null
  let foundRow = null

  for (const tableName of allowedTables) {
    const row = db.prepare(
      `SELECT id, jsonData, timestamp, version FROM "${tableName}" WHERE id = ?`
    ).get(resourceId)
    if (row) {
      if (foundTableName) {
        return { ok: false, code: 'AMBIGUOUS_RESOURCE_ID', message: '资源 ID 在多个表中匹配' }
      }
      foundTableName = tableName
      foundRow = row
    }
  }

  if (!foundRow) {
    return { ok: false, code: 'RESOURCE_NOT_FOUND', message: '资源不存在' }
  }

  let parsed
  try {
    parsed = JSON.parse(foundRow.jsonData)
  } catch {
    return { ok: false, code: 'INVALID_RESOURCE_DATA', message: '资源数据格式错误' }
  }

  // Check parentFolderId — if non-null and not targetFolderId, reject
  const pfid = parsed.parentFolderId
  if (pfid != null && pfid !== targetFolderId) {
    return { ok: false, code: 'ALREADY_IN_FOLDER', message: '资源已归属其他文件夹' }
  }

  // Validate actual resourceType
  const actualResourceType = (typeof parsed.resourceType === 'string' && parsed.resourceType.trim().length > 0)
    ? parsed.resourceType.trim()
    : null
  if (!actualResourceType) {
    return { ok: false, code: 'INVALID_RESOURCE_TYPE', message: '资源缺少有效的 resourceType' }
  }

  // Page compatibility
  const compatibleTypes = PAGE_COMPATIBLE_RESOURCE_TYPES[pageId]
  if (!compatibleTypes || !compatibleTypes.has(canonicalResourceIdentity(actualResourceType) || actualResourceType)) {
    return { ok: false, code: 'RESOURCE_TYPE_MISMATCH', message: '资源类型与文件夹页面不兼容' }
  }

  // Table consistency
  const resolvedActual = resolveTableName(actualResourceType)
  if (resolvedActual !== foundTableName) {
    return { ok: false, code: 'TABLE_MISMATCH', message: '资源表名不一致' }
  }

  return { ok: true, tableName: foundTableName, row: foundRow }
}

/**
 * Sync folder tags into child resources — all within a single transaction.
 * Caller must wrap in db.transaction().
 * @param {object} db
 * @param {string} folderId
 * @param {string[]} targetResourceIds
 */
function syncFolderTagsTx(db, folderId, targetResourceIds) {
  // Validate folder exists
  const folder = getFolderByIdTx(db, folderId)
  if (!folder) {
    throw new RepositoryError('FOLDER_NOT_FOUND', '文件夹不存在')
  }

  const folderTags = Array.isArray(folder.tags) ? folder.tags : []
  const pageId = folder.pageId

  // Build allowed tables from page compatibility
  const compatibleTypes = PAGE_COMPATIBLE_RESOURCE_TYPES[pageId]
  if (!compatibleTypes) {
    throw new RepositoryError('INVALID_PAGE_ID', '页面 ID 无效')
  }
  const allowedTables = new Set()
  for (const typeStr of compatibleTypes) {
    const t = resolveTableName(typeStr)
    if (t) allowedTables.add(t)
  }

  for (const resourceId of targetResourceIds) {
    // Resolve resource
    const resolved = findCompatibleResourceByIdTx(db, resourceId, allowedTables, folderId, pageId)
    if (!resolved.ok) {
      throw new RepositoryError(resolved.code, resolved.message)
    }

    // Read existing tags from jsonData
    let existingTags = []
    try {
      const parsed = JSON.parse(resolved.row.jsonData)
      existingTags = Array.isArray(parsed.tags) ? parsed.tags : []
    } catch { /* ignore */ }

    // Merge tags
    const merged = mergeTagsPreserveOrder(existingTags, folderTags)

    // Write back only jsonData.tags
    const now = new Date().toISOString()
    db.prepare(`
      UPDATE "${resolved.tableName}"
      SET jsonData = json_set(jsonData, '$.tags', ?), timestamp = ?
      WHERE id = ?
    `).run(JSON.stringify(merged), now, resourceId)
  }
}

/**
 * Assign many resources to a folder — all within a single transaction.
 * Caller must wrap in db.transaction().
 * @param {object} db
 * @param {string[]} resourceIds
 * @param {string} folderId
 */
function assignManyResourcesTx(db, resourceIds, folderId) {
  const folder = getFolderByIdTx(db, folderId)
  if (!folder) {
    throw new RepositoryError('FOLDER_NOT_FOUND', '文件夹不存在')
  }

  const compatibleTypes = PAGE_COMPATIBLE_RESOURCE_TYPES[folder.pageId]
  if (!compatibleTypes) {
    throw new RepositoryError('INVALID_PAGE_ID', '页面 ID 无效')
  }

  const allowedTables = new Set()
  for (const typeStr of compatibleTypes) {
    const t = resolveTableName(typeStr)
    if (t) allowedTables.add(t)
  }

  for (const rid of resourceIds) {
    const resolved = resolveAssignableResourceTx(db, rid, allowedTables, folder.pageId, folderId)
    if (!resolved.ok) {
      throw new RepositoryError(resolved.code, resolved.message)
    }
    setParentFolderIdTx(db, resolved.tableName, rid, folderId)
  }
}

// ============================================================================
// Public API (manage connections)
// ============================================================================

async function createFolder(folderData) {
  // Validate
  if (!folderData || !folderData.name || String(folderData.name).trim() === '') {
    return { ok: false, code: 'INVALID_INPUT', message: '文件夹名称不能为空' }
  }
  try {
    validatePageResourceTypeCompatibility(folderData.pageId, folderData.resourceType)
  } catch (err) {
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    throw err
  }

  // Validate parentFolderId shape
  const rawParentId = folderData.parentFolderId
  let parentId = null
  if (rawParentId !== null && rawParentId !== undefined) {
    if (typeof rawParentId !== 'string' || rawParentId.length === 0 || !FOLDER_ID_RE.test(rawParentId)) {
      return { ok: false, code: 'INVALID_INPUT', message: 'parentFolderId 格式无效' }
    }
    parentId = rawParentId
  }

  // Reject invalid defaultOpenMode
  if (folderData.defaultOpenMode && !VALID_OPEN_MODES.has(folderData.defaultOpenMode)) {
    return { ok: false, code: 'INVALID_INPUT', message: 'defaultOpenMode 无效' }
  }

  const db = acquireDb()
  try {
    ensureTable(db)

    if (parentId !== null) {
      // Validate parent in same transaction
      const run = db.transaction(() => {
        const parent = getFolderByIdTx(db, parentId)
        if (!parent) throw new RepositoryError('TARGET_NOT_FOUND', '父文件夹不存在')
        if (parent.pageId !== folderData.pageId) throw new RepositoryError('PAGE_MISMATCH', '父文件夹不在同一页面')
        // Check depth
        const parentDepth = _depthTx(db, parentId)
        if (parentDepth + 1 > MAX_FOLDER_DEPTH) throw new RepositoryError('MAX_DEPTH_EXCEEDED', '创建后将超过最大嵌套深度')
        const result = insertFolderTx(db, { ...folderData, parentFolderId: parentId })
        return result
      })
      const result = run.immediate()
      return { ok: true, data: result }
    }

    const result = insertFolderTx(db, folderData)
    return { ok: true, data: result }
  } catch (err) {
    console.error('[resource-folder-repository] createFolder:', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '创建文件夹失败，请稍后重试' }
  } finally {
    db.close()
  }
}

async function getFolderById(folderId) {
  if (!folderId || typeof folderId !== 'string') {
    return { ok: false, code: 'INVALID_INPUT', message: 'folderId 无效' }
  }
  const db = acquireDb()
  try {
    ensureTable(db)
    const result = getFolderByIdTx(db, folderId)
    if (!result) {
      return { ok: false, code: 'FOLDER_NOT_FOUND', message: '文件夹不存在' }
    }
    return { ok: true, data: result }
  } catch (err) {
    console.error('[resource-folder-repository] getFolderById:', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '查询文件夹失败，请稍后重试' }
  } finally {
    db.close()
  }
}

async function getFoldersByPage(pageId, resourceTypes) {
  try {
    validatePageId(pageId)
    validateResourceTypeArray(pageId, resourceTypes)
  } catch (err) {
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    throw err
  }

  const arr = Array.isArray(resourceTypes) ? resourceTypes : [resourceTypes]
  const db = acquireDb()
  try {
    ensureTable(db)
    const data = getFoldersByPageTx(db, pageId, arr)
    return { ok: true, data }
  } catch (err) {
    console.error('[resource-folder-repository] getFoldersByPage:', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '查询文件夹列表失败，请稍后重试' }
  } finally {
    db.close()
  }
}

async function updateFolder(folderId, updates) {
  if (!folderId || typeof folderId !== 'string') {
    return { ok: false, code: 'INVALID_INPUT', message: 'folderId 无效' }
  }
  if (!updates || typeof updates !== 'object') {
    return { ok: false, code: 'INVALID_INPUT', message: 'updates 无效' }
  }

  const db = acquireDb()
  try {
    ensureTable(db)
    const result = updateFolderTx(db, folderId, updates)
    return { ok: true, data: result }
  } catch (err) {
    console.error('[resource-folder-repository] updateFolder:', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '更新文件夹失败，请稍后重试' }
  } finally {
    db.close()
  }
}

async function assignResourceToFolder(resourceId, inputResourceType, folderId, affectedFolderIds) {
  if (!resourceId || typeof resourceId !== 'string') {
    return { ok: false, code: 'INVALID_INPUT', message: 'resourceId 无效' }
  }
  if (!folderId || typeof folderId !== 'string') {
    return { ok: false, code: 'INVALID_INPUT', message: 'folderId 无效' }
  }
  try {
    validateResourceType(inputResourceType)
  } catch (err) {
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    throw err
  }

  const db = acquireDb()
  try {
    ensureTable(db)
    return db.transaction(() =>
      assignResourceToFolderTx(db, resourceId, inputResourceType, folderId, affectedFolderIds)
    ).immediate()
  } catch (err) {
    console.error('[resource-folder-repository] assignResourceToFolder:', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '加入文件夹失败，请稍后重试' }
  } finally {
    db.close()
  }
}

async function unassignResourceFromFolder(resourceId, inputResourceType, affectedFolderIds) {
  if (!resourceId || typeof resourceId !== 'string') {
    return { ok: false, code: 'INVALID_INPUT', message: 'resourceId 无效' }
  }
  try {
    validateResourceType(inputResourceType)
  } catch (err) {
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    throw err
  }

  const db = acquireDb()
  try {
    ensureTable(db)
    return db.transaction(() =>
      unassignResourceFromFolderTx(db, resourceId, inputResourceType, affectedFolderIds)
    ).immediate()
  } catch (err) {
    console.error('[resource-folder-repository] unassignResourceFromFolder:', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '解除归属失败，请稍后重试' }
  } finally {
    db.close()
  }
}

async function getChildResources(folderId) {
  if (!folderId || typeof folderId !== 'string') {
    return { ok: false, code: 'INVALID_INPUT', message: 'folderId 无效' }
  }

  const db = acquireDb()
  try {
    ensureTable(db)
    const data = getChildResourcesTx(db, folderId)
    return { ok: true, data }
  } catch (err) {
    console.error('[resource-folder-repository] getChildResources:', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '查询子资源失败，请稍后重试' }
  } finally {
    db.close()
  }
}

// ============================================================================
// Phase 9 Public Methods: Cover lifecycle + Tag sync + Bulk assign
// ============================================================================

/**
 * Stage a folder cover image for later finalization.
 * @param {{ folderId: string, coverMode: 'child-resource'|'custom',
 *           coverResourceId?: string, sourcePath?: string,
 *           operationId: string }} input
 * @returns {Promise<{ ok: boolean, stagingToken?: string, stagingExt?: string,
 *           stagingSize?: { width: number, height: number },
 *           code?: string, message?: string }>}
 */
async function stageFolderCover(input) {
  const { folderId, coverMode, coverResourceId, sourcePath, operationId } = input

  // ---- Input validation ----
  if (!folderId || typeof folderId !== 'string') {
    return { ok: false, code: 'INVALID_INPUT', message: 'folderId 无效' }
  }
  if (typeof operationId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(operationId)) {
    return { ok: false, code: 'INVALID_INPUT', message: 'operationId 无效' }
  }
  if (!['child-resource', 'custom'].includes(coverMode)) {
    return { ok: false, code: 'INVALID_INPUT', message: '无效的 coverMode' }
  }

  // ---- Acquire connection + validate folder ----
  const db = acquireDb()
  // ALL cleanup variables declared BEFORE outer try for catch/finally access
  let stagingPath = null
  let tempPath = null
  let newRecordInstalled = false
  let previousRecord = null
  let fd

  try {
    ensureTable(db)

    const folder = getFolderByIdTx(db, folderId)
    if (!folder) {
      return { ok: false, code: 'FOLDER_NOT_FOUND', message: '文件夹不存在' }
    }

    const saveDataDir = getSaveDataDirectoryInternal()
    let sourceBuffer, sourceExt, sourceSize

    // ---- child-resource mode: read from database ----
    if (coverMode === 'child-resource') {
      if (!coverResourceId || typeof coverResourceId !== 'string') {
        return { ok: false, code: 'INVALID_INPUT', message: '缺少 coverResourceId' }
      }

      // Verify coverResourceId belongs to folder
      const children = getChildResourcesTx(db, folderId)
      const child = children.find(c => c.id === coverResourceId)
      if (!child) {
        return { ok: false, code: 'RESOURCE_NOT_IN_FOLDER', message: '子资源不属于此文件夹' }
      }

      // Extract real cover path from jsonData
      const coverPath = coverCache.extractCoverFieldFromJsonData(child)
      if (!coverPath) {
        return { ok: false, code: 'NO_COVER', message: '子资源没有封面字段' }
      }

      // Protocol classification
      const protocol = coverCache.classifyCoverProtocol(coverPath)
      if (!['absolute', 'relative', 'dataurl'].includes(protocol)) {
        return { ok: false, code: 'UNSUPPORTED_COVER_PROTOCOL', message: '不支持的封面来源' }
      }

      // Safe read based on protocol
      if (protocol === 'dataurl') {
        const result = coverCache.decodeAndValidateDataUrl(coverPath)
        if (!result.ok) return result
        sourceBuffer = result.buffer
        sourceExt = result.ext
        sourceSize = result.size
      } else if (protocol === 'relative') {
        const fullPath = path.resolve(saveDataDir, coverPath)
        if (!coverCache.isPathWithin(fullPath, saveDataDir)) {
          return { ok: false, code: 'PATH_TRAVERSAL', message: '封面路径无效' }
        }
        let realPath
        try {
          realPath = fs.realpathSync(fullPath)
        } catch {
          return { ok: false, code: 'SOURCE_NOT_FOUND', message: '封面文件不可访问' }
        }
        if (!coverCache.isPathWithin(realPath, saveDataDir)) {
          return { ok: false, code: 'PATH_TRAVERSAL', message: '封面路径解析后逃逸' }
        }
        const result = coverCache.readAndValidateImageFile(realPath)
        if (!result.ok) return result
        sourceBuffer = result.buffer
        sourceExt = result.ext
        sourceSize = result.size
      } else {
        // absolute
        const result = coverCache.readAndValidateImageFile(coverPath)
        if (!result.ok) return result
        sourceBuffer = result.buffer
        sourceExt = result.ext
        sourceSize = result.size
      }
    }
    // ---- custom mode ----
    else {
      if (!sourcePath || typeof sourcePath !== 'string') {
        return { ok: false, code: 'INVALID_INPUT', message: '缺少 sourcePath' }
      }
      if (!path.isAbsolute(sourcePath)) {
        return { ok: false, code: 'INVALID_SOURCE_PATH', message: '源路径无效' }
      }
      // lstat: reject symlink, must be regular file
      let srcStat
      try {
        srcStat = fs.lstatSync(sourcePath)
      } catch {
        return { ok: false, code: 'SOURCE_NOT_FOUND', message: '源文件不存在' }
      }
      if (srcStat.isSymbolicLink()) {
        return { ok: false, code: 'SYMLINK_REJECTED', message: '不支持符号链接' }
      }
      if (!srcStat.isFile()) {
        return { ok: false, code: 'NOT_A_FILE', message: '路径不是文件' }
      }
      const result = coverCache.readAndValidateImageFile(sourcePath)
      if (!result.ok) return result
      sourceBuffer = result.buffer
      sourceExt = result.ext
      sourceSize = result.size
      // sourcePath is NOT persisted
    }

    // ---- Generate staging token + filename ----
    const stagingToken = coverCache.generateStagingToken()
    const stagingFileName = coverCache.generateStagingFileName(sourceExt)

    // ---- Ensure directory + junction verification ----
    let folderDir
    try {
      folderDir = coverCache.buildAndVerifyFolderCoverPaths(saveDataDir, folderId).folderDir
    } catch (err) {
      return { ok: false, code: err.code || 'PATH_ERROR', message: err.message || '目录创建失败' }
    }

    // ---- Write staging file (tmp + fsync + rename) ----
    stagingPath = path.join(folderDir, stagingFileName)
    if (!coverCache.isPathWithin(stagingPath, folderDir)) {
      return { ok: false, code: 'PATH_TRAVERSAL', message: '路径无效' }
    }

    tempPath = stagingPath + '.tmp'
    if (!coverCache.isPathWithin(tempPath, folderDir)) {
      return { ok: false, code: 'PATH_TRAVERSAL', message: '路径无效' }
    }

    fd = fs.openSync(tempPath, 'w')
    fs.writeSync(fd, sourceBuffer, 0, sourceBuffer.length)
    fs.fsyncSync(fd)
    fs.closeSync(fd)
    fd = undefined

    if (!fs.existsSync(tempPath) || fs.statSync(tempPath).size === 0) {
      try { fs.unlinkSync(tempPath) } catch { /* ignore */ }
      tempPath = null
      return { ok: false, code: 'WRITE_FAILED', message: '写入失败' }
    }

    // Fault injection: simulate error after write success, before rename
    if (__stageHooks?.afterWriteVerified) { __stageHooks.afterWriteVerified() }

    fs.renameSync(tempPath, stagingPath)
    tempPath = null // renamed successfully, temp no longer exists

    // Fault injection: simulate error after rename, before StageRecord install
    if (__stageHooks?.afterRename) { __stageHooks.afterRename() }

    // ---- Install StageRecord ----
    const record = {
      folderId,
      operationId,
      stagingToken,
      stagingFileName,
      absoluteStagingPath: stagingPath,
      coverMode,
      coverResourceId: coverResourceId ?? undefined,
      createdAt: Date.now(),
    }
    // Fault injection: simulate error during setActiveStage
    if (__stageHooks?.onSetActiveStage) { __stageHooks.onSetActiveStage(previousRecord, record) }
    previousRecord = coverCache.setActiveStage(folderId, record)
    newRecordInstalled = true

    // Clean previous staging file
    if (previousRecord) {
      try {
        const prevDirResult = coverCache.buildAndVerifyFolderCoverPaths(saveDataDir, folderId)
        const prevPath = path.join(prevDirResult.folderDir, previousRecord.stagingFileName)
        if (coverCache.isPathWithin(prevPath, prevDirResult.folderDir) && fs.existsSync(prevPath)) {
          const lc = coverCache.verifyFileNotLinked(prevPath)
          if (lc.ok) fs.unlinkSync(prevPath)
        }
      } catch { /* warn only, do not rollback */ }
    }

    return {
      ok: true,
      stagingToken,
      stagingExt: sourceExt,
      stagingSize: sourceSize ? { width: sourceSize.width, height: sourceSize.height } : undefined,
    }
  } catch (err) {
    // On failure: discard staging/temp files, keep previousRecord
    if (fd !== undefined) try { fs.closeSync(fd) } catch { /* ignore */ }
    if (tempPath) try { fs.unlinkSync(tempPath) } catch { /* ignore */ }
    if (stagingPath && !newRecordInstalled) try { fs.unlinkSync(stagingPath) } catch { /* ignore */ }
    // previousRecord is preserved (not cleaned)
    console.error('[stageFolderCover]', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '操作失败，请稍后重试' }
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd) } catch { /* ignore */ }
    db.close()
  }
}

/**
 * Finalize a staged folder cover: rename staging to final, write DB fields.
 * coverMode and coverResourceId are read from StageRecord -- renderer input is NOT trusted.
 * @param {{ folderId: string, stagingToken: string, expectedOperationId: string }} input
 * @returns {Promise<{ ok: boolean, cachedCoverPath?: string,
 *           code?: string, message?: string }>}
 */
async function finalizeFolderCover(input) {
  const { folderId, stagingToken, expectedOperationId } = input

  if (!folderId || typeof folderId !== 'string') {
    return { ok: false, code: 'INVALID_INPUT', message: 'folderId 无效' }
  }

  // ---- 1. Get StageRecord ----
  const record = coverCache.getActiveStage(folderId)
  if (!record) {
    return { ok: false, code: 'STAGING_NOT_FOUND', message: '没有暂存的封面' }
  }

  // ---- 2. Exact equality for stagingToken ----
  if (record.stagingToken !== stagingToken) {
    return { ok: false, code: 'INVALID_STAGING_TOKEN', message: 'staging token 无效' }
  }

  // ---- 3. Exact equality for expectedOperationId ----
  if (record.operationId !== expectedOperationId) {
    return { ok: false, code: 'OPERATION_ID_MISMATCH', message: '操作 ID 不匹配' }
  }

  // ---- 4. Re-verify directory + rebuild staging path ----
  const saveDataDir = getSaveDataDirectoryInternal()
  let folderDir
  try {
    const paths = coverCache.buildAndVerifyFolderCoverPaths(saveDataDir, folderId)
    folderDir = paths.folderDir
  } catch (err) {
    return { ok: false, code: err.code || 'PATH_TRAVERSAL', message: '目录验证失败' }
  }

  // Rebuild staging path from record.stagingFileName
  const stagingPath = path.join(folderDir, record.stagingFileName)
  if (!coverCache.isPathWithin(stagingPath, folderDir)) {
    return { ok: false, code: 'PATH_TRAVERSAL', message: 'staging 路径无效' }
  }

  // PATH_CHANGED check
  if (stagingPath !== record.absoluteStagingPath) {
    return { ok: false, code: 'PATH_CHANGED', message: '暂存目录已变更，请重新选择封面' }
  }

  // lstat: reject link
  const lc = coverCache.verifyFileNotLinked(stagingPath)
  if (!lc.ok) {
    coverCache.casDeleteActiveStage(folderId, record)
    return lc
  }

  if (!fs.existsSync(stagingPath)) {
    coverCache.casDeleteActiveStage(folderId, record)
    return { ok: false, code: 'STAGING_FILE_LOST', message: '暂存文件丢失，请重新选择封面' }
  }

  // ---- 5. Re-verify parent directory ----
  const parentRecheck = coverCache.verifyDirectoryNotLinked(folderDir,
    path.resolve(saveDataDir, 'cover', 'folders'))
  if (!parentRecheck.ok) {
    return { ok: false, code: parentRecheck.code, message: parentRecheck.message }
  }

  // ---- 6. Acquire DB + validate folder ----
  const db = acquireDb()
  try {
    ensureTable(db)

    const folder = getFolderByIdTx(db, folderId)
    if (!folder) {
      return { ok: false, code: 'FOLDER_NOT_FOUND', message: '文件夹不存在' }
    }

    // ---- 7. rename staging -> final ----
    const ts = coverCache.formatTimestamp()
    const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 8)
    const ext = path.extname(record.stagingFileName)
    const finalName = `${ts}_${rand}${ext}`
    const finalPath = path.join(folderDir, finalName)
    if (!coverCache.isPathWithin(finalPath, folderDir)) {
      return { ok: false, code: 'PATH_TRAVERSAL', message: '路径无效' }
    }

    try {
      fs.renameSync(stagingPath, finalPath)
    } catch {
      return { ok: false, code: 'RENAME_FAILED', message: '写入失败' }
    }

    if (!fs.existsSync(finalPath)) {
      return { ok: false, code: 'WRITE_FAILED', message: '写入失败' }
    }

    const cachedCoverPath = `cover/folders/${folderId}/${finalName}`

    // ---- 8. DB transaction: write cover fields ----
    const transaction = db.transaction(() => {
      writeFolderCoverFieldsTx(db, folderId, {
        coverMode: record.coverMode,
        coverResourceId: record.coverResourceId ?? null,
        cachedCoverPath,
      })
    })

    try {
      transaction()
    } catch (err) {
      // ---- DB failure: try to rename final back to staging ----
      let recoveryOk = false
      try {
        const recheckDir = coverCache.buildAndVerifyFolderCoverPaths(saveDataDir, folderId).folderDir
        const reFinalPath = path.join(recheckDir, finalName)
        const reStagingPath = path.join(recheckDir, record.stagingFileName)
        if (coverCache.isPathWithin(reFinalPath, recheckDir) &&
            coverCache.isPathWithin(reStagingPath, recheckDir) &&
            reFinalPath === finalPath && reStagingPath === stagingPath) {
          const rlc = coverCache.verifyFileNotLinked(reFinalPath)
          if (rlc.ok && fs.existsSync(reFinalPath)) {
            fs.renameSync(reFinalPath, reStagingPath)
            recoveryOk = true
          }
        }
      } catch {
        // recheck or rename failed
      }

      if (!recoveryOk) {
        // Recovery failed: try to delete orphan final
        try {
          const recheckDir = coverCache.buildAndVerifyFolderCoverPaths(saveDataDir, folderId).folderDir
          const reFinalPath = path.join(recheckDir, finalName)
          if (coverCache.isPathWithin(reFinalPath, recheckDir) && reFinalPath === finalPath) {
            const rlc = coverCache.verifyFileNotLinked(reFinalPath)
            if (rlc.ok && fs.existsSync(reFinalPath)) {
              fs.unlinkSync(reFinalPath)
            }
          }
        } catch { /* ignore */ }
        coverCache.casDeleteActiveStage(folderId, record)
        console.error('[finalizeFolderCover] DB failed + recovery failed')
        return { ok: false, code: 'STAGING_RECOVERY_FAILED', message: '保存失败，请重新选择封面' }
      }

      console.error('[finalizeFolderCover] DB transaction failed:', err)
      if (err instanceof RepositoryError) {
        return { ok: false, code: err.code, message: err.message }
      }
      return { ok: false, code: 'DATABASE_ERROR', message: '保存失败，请稍后重试' }
    }

    // ---- 9. CAS delete StageRecord ----
    coverCache.casDeleteActiveStage(folderId, record)

    // ---- 10. Clean old formal covers ----
    try {
      coverCache.cleanOldFolderCovers(saveDataDir, folderId, finalName)
    } catch { /* ignore */ }

    return { ok: true, cachedCoverPath }
  } catch (err) {
    console.error('[finalizeFolderCover]', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '操作失败，请稍后重试' }
  } finally {
    db.close()
  }
}

/**
 * Discard a staged folder cover (delete staging file and remove StageRecord).
 * Does NOT acquire a database connection.
 * @param {{ folderId: string, stagingToken: string, expectedOperationId: string }} input
 * @returns {Promise<{ ok: boolean, code?: string, message?: string }>}
 */
async function discardFolderCoverStage(input) {
  const { folderId, stagingToken, expectedOperationId } = input

  if (!folderId || typeof folderId !== 'string') {
    return { ok: false, code: 'INVALID_INPUT', message: 'folderId 无效' }
  }

  const record = coverCache.getActiveStage(folderId)
  if (!record) {
    return { ok: true } // Idempotent: no stage, nothing to do
  }

  // Exact equality checks
  if (record.stagingToken !== stagingToken) {
    return { ok: true } // Old discard does not affect new stage
  }
  if (record.operationId !== expectedOperationId) {
    return { ok: true } // Mismatched operation ID -> stale request
  }

  // ---- Re-verify directory + rebuild staging path ----
  const saveDataDir = getSaveDataDirectoryInternal()
  let folderDir
  try {
    folderDir = coverCache.buildAndVerifyFolderCoverPaths(saveDataDir, folderId).folderDir
  } catch {
    // Directory unavailable: clear StageRecord
    coverCache.casDeleteActiveStage(folderId, record)
    return { ok: true }
  }

  const stagingPath = path.join(folderDir, record.stagingFileName)
  if (!coverCache.isPathWithin(stagingPath, folderDir) ||
      stagingPath !== record.absoluteStagingPath) {
    // PATH_CHANGED: clear StageRecord
    coverCache.casDeleteActiveStage(folderId, record)
    return { ok: true }
  }

  // lstat: reject link
  const lc = coverCache.verifyFileNotLinked(stagingPath)
  if (!lc.ok) {
    coverCache.casDeleteActiveStage(folderId, record)
    return { ok: true }
  }

  // Precisely delete StageRecord.stagingFileName
  if (fs.existsSync(stagingPath)) {
    try { fs.unlinkSync(stagingPath) } catch { /* ignore */ }
  }

  // CAS delete Map entry
  coverCache.casDeleteActiveStage(folderId, record)

  return { ok: true }
}

/**
 * Clear folder cover: remove DB fields, destroy StageRecord, clean files.
 * @param {string} folderId
 * @returns {Promise<{ ok: boolean, code?: string, message?: string }>}
 */
async function clearFolderCover(folderId) {
  if (!folderId || typeof folderId !== 'string') {
    return { ok: false, code: 'INVALID_INPUT', message: 'folderId 无效' }
  }

  const db = acquireDb()
  try {
    ensureTable(db)

    const folder = getFolderByIdTx(db, folderId)
    if (!folder) {
      return { ok: false, code: 'FOLDER_NOT_FOUND', message: '文件夹不存在' }
    }

    // 1. Atomically clear three cover fields
    const transaction = db.transaction(() => {
      db.prepare(`
        UPDATE resource_folders
        SET jsonData = json_remove(
          json_remove(
            json_remove(jsonData, '$.coverMode'),
            '$.coverResourceId'
          ),
          '$.cachedCoverPath'
        ),
        timestamp = ?
        WHERE id = ?
      `).run(new Date().toISOString(), folderId)
    })

    transaction()

    // 2. Revoke StageRecord
    const record = coverCache.getActiveStage(folderId)
    if (record) {
      const saveDataDir = getSaveDataDirectoryInternal()
      try {
        const folderDirResult = coverCache.buildAndVerifyFolderCoverPaths(saveDataDir, folderId)
        const stagingPath = path.join(folderDirResult.folderDir, record.stagingFileName)
        if (coverCache.isPathWithin(stagingPath, folderDirResult.folderDir) &&
            stagingPath === record.absoluteStagingPath) {
          const lc = coverCache.verifyFileNotLinked(stagingPath)
          if (lc.ok && fs.existsSync(stagingPath)) {
            try { fs.unlinkSync(stagingPath) } catch { /* ignore */ }
          }
        }
      } catch { /* directory unavailable, skip file cleanup */ }
      coverCache.casDeleteActiveStage(folderId, record)
    }

    // 3. Best-effort clean formal cache
    try {
      coverCache.cleanFolderCoverDirectory(getSaveDataDirectoryInternal(), folderId, null)
    } catch { /* ignore */ }

    return { ok: true }
  } catch (err) {
    console.error('[clearFolderCover]', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '操作失败，请稍后重试' }
  } finally {
    db.close()
  }
}

/**
 * Sync folder tags to specified child resources.
 * @param {string} folderId
 * @param {string[]} targetResourceIds
 * @returns {Promise<{ ok: boolean, updatedCount?: number,
 *           code?: string, message?: string }>}
 */
async function syncFolderTags(folderId, targetResourceIds) {
  if (!folderId || typeof folderId !== 'string') {
    return { ok: false, code: 'INVALID_INPUT', message: 'folderId 无效' }
  }
  if (!Array.isArray(targetResourceIds) || targetResourceIds.length === 0) {
    return { ok: false, code: 'INVALID_INPUT', message: 'targetResourceIds 无效' }
  }
  // Dedup
  const uniqueIds = [...new Set(targetResourceIds)]
  for (const rid of uniqueIds) {
    if (typeof rid !== 'string' || rid.trim().length === 0 || rid.length > 128) {
      return { ok: false, code: 'INVALID_INPUT', message: 'targetResourceIds 包含无效 ID' }
    }
  }

  const db = acquireDb()
  try {
    ensureTable(db)

    const transaction = db.transaction(() => {
      syncFolderTagsTx(db, folderId, uniqueIds)
    })

    transaction()
    return { ok: true, updatedCount: uniqueIds.length }
  } catch (err) {
    console.error('[syncFolderTags]', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '标签同步失败，请稍后重试' }
  } finally {
    db.close()
  }
}

/**
 * Assign multiple resources to a folder in a single atomic transaction.
 * @param {string[]} resourceIds
 * @param {string} folderId
 * @returns {Promise<{ ok: boolean, assignedCount?: number,
 *           code?: string, message?: string }>}
 */
async function assignManyResources(resourceIds, folderId) {
  if (!folderId || typeof folderId !== 'string' || folderId.trim().length === 0) {
    return { ok: false, code: 'INVALID_INPUT', message: 'folderId 无效' }
  }
  if (!Array.isArray(resourceIds)) {
    return { ok: false, code: 'INVALID_INPUT', message: 'resourceIds 必须是数组' }
  }
  const uniqueIds = [...new Set(resourceIds)]
  if (uniqueIds.length === 0 || uniqueIds.length > 500) {
    return { ok: false, code: 'INVALID_INPUT', message: 'resourceIds 无效' }
  }
  for (const rid of uniqueIds) {
    if (typeof rid !== 'string' || rid.trim().length === 0 || rid.length > 128) {
      return { ok: false, code: 'INVALID_INPUT', message: 'resourceIds 包含无效 ID' }
    }
  }

  const db = acquireDb()
  try {
    ensureTable(db)

    const folder = getFolderByIdTx(db, folderId)
    if (!folder) {
      return { ok: false, code: 'FOLDER_NOT_FOUND', message: '文件夹不存在' }
    }

    const compatibleTypes = PAGE_COMPATIBLE_RESOURCE_TYPES[folder.pageId]
    if (!compatibleTypes) {
      return { ok: false, code: 'INVALID_PAGE_ID', message: '页面 ID 无效' }
    }

    const allowedTables = new Set()
    for (const typeStr of compatibleTypes) {
      const t = resolveTableName(typeStr)
      if (t) allowedTables.add(t)
    }

    const transaction = db.transaction(() => {
      for (const rid of uniqueIds) {
        const resolved = resolveAssignableResourceTx(db, rid, allowedTables, folder.pageId, folderId)
        if (!resolved.ok) {
          throw new RepositoryError(resolved.code, resolved.message)
        }
        setParentFolderIdTx(db, resolved.tableName, rid, folderId)
      }
    })
    transaction()

    return { ok: true, assignedCount: uniqueIds.length }
  } catch (err) {
    console.error('[assignManyResources]', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '归属失败，请稍后重试' }
  } finally {
    db.close()
  }
}

// ============================================================================
// Phase 9: Staging preview (read-only, returns data URL)
// ============================================================================

/**
 * Get a base64 data URL for a staged folder cover (preview before finalize).
 * @param {string} folderId
 * @param {string} stagingToken
 * @returns {Promise<{ ok: boolean, dataUrl?: string, code?: string, message?: string }>}
 */
async function getStagingPreviewDataUrl(folderId, stagingToken) {
  if (!folderId || typeof folderId !== 'string') {
    return { ok: false, code: 'INVALID_INPUT', message: 'folderId 无效' }
  }
  if (!stagingToken || typeof stagingToken !== 'string') {
    return { ok: false, code: 'INVALID_INPUT', message: 'stagingToken 无效' }
  }

  const record = coverCache.getActiveStage(folderId)
  if (!record) {
    return { ok: false, code: 'STAGING_NOT_FOUND', message: '没有暂存的封面' }
  }
  if (record.stagingToken !== stagingToken) {
    return { ok: false, code: 'INVALID_STAGING_TOKEN', message: 'staging token 无效' }
  }

  const saveDataDir = getSaveDataDirectoryInternal()
  let folderDir
  try {
    folderDir = coverCache.buildAndVerifyFolderCoverPaths(saveDataDir, folderId).folderDir
  } catch (err) {
    return { ok: false, code: err.code || 'PATH_ERROR', message: '目录验证失败' }
  }

  const stagingPath = path.join(folderDir, record.stagingFileName)
  if (!coverCache.isPathWithin(stagingPath, folderDir) ||
      stagingPath !== record.absoluteStagingPath) {
    return { ok: false, code: 'PATH_CHANGED', message: '暂存目录已变更' }
  }

  // lstat: reject symlink
  const lc = coverCache.verifyFileNotLinked(stagingPath)
  if (!lc.ok) {
    return { ok: false, code: lc.code, message: lc.message }
  }

  if (!fs.existsSync(stagingPath)) {
    return { ok: false, code: 'STAGING_FILE_LOST', message: '暂存文件丢失' }
  }

  let imageBuffer
  try {
    imageBuffer = fs.readFileSync(stagingPath)
  } catch {
    return { ok: false, code: 'READ_FAILED', message: '无法读取暂存文件' }
  }

  const ext = record.stagingFileName ? path.extname(record.stagingFileName).toLowerCase() : '.png'
  const mimeMap = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.bmp': 'image/bmp',
  }
  const mime = mimeMap[ext] || 'image/png'
  const dataUrl = `data:${mime};base64,${imageBuffer.toString('base64')}`

  return { ok: true, dataUrl }
}

// ============================================================================
// Phase 15: previewToken infrastructure
// ============================================================================

/** @type {Map<string, { folderId: string, pageId: string, snapshotFingerprint: string, expiresAt: number, used: boolean }>} */
const previewTokens = new Map()
const PREVIEW_TOKEN_TTL_MS = 120000 // 120 seconds
const PREVIEW_TOKEN_MAX_SIZE = 500

/** Test seam: injectable now function for TTL testing */
let __nowFn = null
function __setNowFn(fn) { __nowFn = fn }
function __resetNowFn() { __nowFn = null }
function _now() { return __nowFn ? __nowFn() : Date.now() }

/**
 * Opportunistic cleanup of expired preview tokens.
 */
function _cleanExpiredTokens() {
  const now = _now()
  for (const [token, record] of previewTokens) {
    if (now > record.expiresAt) {
      previewTokens.delete(token)
    }
  }
}

/**
 * Deterministic tuple comparison (code-point based, no locale dependency).
 * @param {Array} a
 * @param {Array} b
 * @returns {number}
 */
function compareTuple(a, b) {
  const len = Math.min(a.length, b.length)
  for (let i = 0; i < len; i++) {
    const sa = String(a[i])
    const sb = String(b[i])
    if (sa < sb) return -1
    if (sa > sb) return 1
  }
  return a.length - b.length
}

/**
 * Compute SHA-256 snapshot fingerprint from deterministic subtree state.
 * @param {string} folderId
 * @param {string} pageId
 * @param {Array<{id: string, parentFolderId: string|null}>} folders
 * @param {Array<{canonicalResourceType: string, resourceId: string, parentFolderId: string|null}>} resources
 * @returns {string} hex digest
 */
function computeSnapshotFingerprint(folderId, pageId, folders, resources) {
  const sortedFolderEdges = folders
    .map(f => [f.id, f.parentFolderId ?? null])
    .sort(compareTuple)

  const sortedResourceEdges = resources
    .map(r => [r.canonicalResourceType, r.resourceId, r.parentFolderId ?? null])
    .sort(compareTuple)

  const fingerprintInput = JSON.stringify([
    folderId,
    pageId,
    sortedFolderEdges,
    sortedResourceEdges
  ])

  return crypto.createHash('sha256').update(fingerprintInput, 'utf8').digest('hex')
}

// ============================================================================
// Phase 15: Tree iteration helpers (iterative, no recursion)
// ============================================================================

/**
 * Read the parentFolderId for a folder from its jsonData (within a transaction).
 * @param {object} db
 * @param {string} id
 * @returns {string|null}
 */
function _readParentFolderIdTx(db, id) {
  const row = db.prepare(
    'SELECT jsonData FROM resource_folders WHERE id = ?'
  ).get(id)
  if (!row) return null
  try {
    const obj = JSON.parse(row.jsonData)
    const pfid = obj.parentFolderId
    return (typeof pfid === 'string' && pfid.length > 0) ? pfid : null
  } catch { return null }
}

/**
 * Get ancestors for a folder (iterative upward walk).
 * @param {object} db
 * @param {string} folderId
 * @param {string} pageId
 * @returns {Array<{id: string, name: string, pageId: string, parentFolderId: string|null, recovered?: boolean}>}
 */
/**
 * Get ancestors of a folder (iterative upward walk).
 * Returns [root, ..., directParent] — does NOT include the current folder itself.
 * Starts from the folder's parentFolderId and walks upward.
 */
function _getAncestorsTx(db, folderId, pageId) {
  const ancestors = []
  const visited = new Set()
  // Start from the folder's parent, not the folder itself
  const folder = getFolderByIdTx(db, folderId)
  if (!folder) return ancestors
  let current = folder.parentFolderId ?? null
  let steps = 0
  while (current && steps <= MAX_FOLDER_DEPTH + 1) {
    if (visited.has(current)) {
      // Cycle detected — treat entire remaining chain as recovered root
      break
    }
    visited.add(current)
    const parent = getFolderByIdTx(db, current)
    if (!parent) {
      // Orphan — stop (caller can mark as recovered)
      break
    }
    if (parent.pageId !== pageId) {
      // Cross-page parent — treat as recovered
      break
    }
    ancestors.unshift({
      id: parent.id,
      name: parent.name || '',
      pageId: parent.pageId,
      parentFolderId: parent.parentFolderId ?? null,
    })
    current = parent.parentFolderId ?? null
    steps++
  }
  return ancestors
}

/**
 * Compute the maximum height of a subtree (distance from root of subtree to deepest leaf).
 * Uses BFS level-order traversal. A single folder (leaf) has height 1.
 * @param {object} db
 * @param {string} folderId
 * @param {string} pageId
 * @returns {number}
 */
function _subtreeHeightTx(db, folderId, pageId) {
  let height = 0
  let currentLevel = [folderId]
  const visited = new Set()
  while (currentLevel.length > 0 && height <= MAX_FOLDER_DEPTH + 1) {
    height++
    const nextLevel = []
    for (const fid of currentLevel) {
      if (visited.has(fid)) continue
      visited.add(fid)
      const rows = db.prepare(`
        SELECT id FROM resource_folders
        WHERE pageId = ?
          AND CASE WHEN json_valid(jsonData) = 1
              THEN json_extract(jsonData, '$.parentFolderId')
              ELSE NULL
            END = ?
      `).all(pageId, fid)
      for (const r of rows) {
        if (!visited.has(r.id)) nextLevel.push(r.id)
      }
    }
    currentLevel = nextLevel
  }
  return Math.min(height, MAX_FOLDER_DEPTH + 1)
}

/**
 * Compute depth of a folder (ancestor chain length + 1).
 * @param {object} db
 * @param {string} folderId
 * @returns {number}
 */
function _depthTx(db, folderId) {
  let depth = 0
  const visited = new Set()
  let current = folderId
  while (current && depth <= MAX_FOLDER_DEPTH + 1) {
    if (visited.has(current)) break
    visited.add(current)
    const pfid = _readParentFolderIdTx(db, current)
    current = pfid
    depth++
  }
  return Math.min(depth, MAX_FOLDER_DEPTH + 1)
}

/**
 * BFS collect all descendant folder IDs (iterative queue).
 * @param {object} db
 * @param {string} folderId
 * @param {string} pageId
 * @returns {{ folderIds: string[], folders: Array<{id: string, parentFolderId: string|null}>, ok: boolean, code?: string }}
 */
function _collectSubtreeTx(db, folderId, pageId) {
  const folderIds = [folderId]
  const folders = []
  const queue = [folderId]
  const parentMap = new Map() // childId → parentFolderId

  while (queue.length > 0) {
    if (folderIds.length > MAX_SUBTREE_NODES) {
      return { folderIds: [], folders: [], ok: false, code: 'SUBTREE_TOO_LARGE' }
    }
    const current = queue.shift()
    const rows = db.prepare(`
      SELECT id FROM resource_folders
      WHERE pageId = ?
        AND CASE WHEN json_valid(jsonData) = 1
            THEN json_extract(jsonData, '$.parentFolderId')
            ELSE NULL
          END = ?
    `).all(pageId, current)
    for (const r of rows) {
      if (!folderIds.includes(r.id)) {
        folderIds.push(r.id)
        queue.push(r.id)
        parentMap.set(r.id, current)
      }
    }
  }

  for (const fid of folderIds) {
    folders.push({ id: fid, parentFolderId: parentMap.get(fid) ?? null })
  }

  return { folderIds, folders, ok: true }
}

/**
 * Collect all resources in a subtree with canonical identity.
 * Shared between getFolderDeletePreview and deleteFolder for fingerprint consistency.
 * @param {object} db
 * @param {string[]} folderIds
 * @param {string} pageId
 * @returns {Array<{ canonicalResourceType: string, resourceId: string, parentFolderId: string|null }>}
 */
function _collectSubtreeResourcesTx(db, folderIds, pageId) {
  const resources = []
  const tableNames = _compatibleTableNames(pageId)
  const chunkSize = 400
  const idChunks = []
  for (let i = 0; i < folderIds.length; i += chunkSize) {
    idChunks.push(folderIds.slice(i, i + chunkSize))
  }
  for (const chunk of idChunks) {
    const placeholders = chunk.map(() => '?').join(',')
    for (const tn of tableNames) {
      const exists = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(tn)
      if (!exists) continue
      const rows = db.prepare(`
        SELECT id, jsonData FROM "${tn}"
        WHERE CASE WHEN json_valid(jsonData) = 1
            THEN json_extract(jsonData, '$.parentFolderId')
            ELSE NULL
          END IN (${placeholders})
      `).all(...chunk)
      for (const r of rows) {
        try {
          const obj = JSON.parse(r.jsonData)
          const identity = canonicalResourceIdentity(
            (typeof obj.resourceType === 'string' && obj.resourceType.trim().length > 0)
              ? obj.resourceType.trim()
              : TABLE_LEGACY_DEFAULT_TYPE[tn]
          )
          if (identity) {
            resources.push({
              canonicalResourceType: identity,
              resourceId: r.id,
              parentFolderId: obj.parentFolderId ?? null,
            })
          }
        } catch { /* skip malformed */ }
      }
    }
  }
  return resources
}

/**
 * Build the set of compatible table names for a pageId (dedup via Set).
 * @param {string} pageId
 * @returns {string[]}
 */
function _compatibleTableNames(pageId) {
  const compatibleTypes = PAGE_COMPATIBLE_RESOURCE_TYPES[pageId]
  if (!compatibleTypes) return []
  const tableNames = new Set()
  for (const typeStr of compatibleTypes) {
    const t = resolveTableName(typeStr)
    if (t) tableNames.add(t)
  }
  return [...tableNames]
}

// ============================================================================
// Phase 15: Move folder
// ============================================================================

/**
 * Move a folder to a new parent. All validation + CAS in a single IMMEDIATE transaction.
 * @param {{ folderId: string, targetParentFolderId: string|null, expectedOldParentFolderId: string|null }} input
 * @returns {Promise<{ ok: boolean, code?: string, message?: string }>}
 */
async function moveFolder(input) {
  const { folderId, targetParentFolderId, expectedOldParentFolderId } = input
  if (!folderId || typeof folderId !== 'string' || !FOLDER_ID_RE.test(folderId)) {
    return { ok: false, code: 'INVALID_INPUT', message: 'folderId 无效' }
  }
  if (targetParentFolderId !== null) {
    if (typeof targetParentFolderId !== 'string' || !FOLDER_ID_RE.test(targetParentFolderId)) {
      return { ok: false, code: 'INVALID_INPUT', message: 'targetParentFolderId 无效' }
    }
  }
  if (!('expectedOldParentFolderId' in input)) {
    return { ok: false, code: 'INVALID_INPUT', message: '缺少 expectedOldParentFolderId' }
  }
  if (expectedOldParentFolderId !== null && typeof expectedOldParentFolderId !== 'string') {
    return { ok: false, code: 'INVALID_INPUT', message: 'expectedOldParentFolderId 无效' }
  }

  const db = acquireDb()
  try {
    ensureTable(db)
    const run = db.transaction(() => {
      // 1. Verify folder exists
      const folder = getFolderByIdTx(db, folderId)
      if (!folder) throw new RepositoryError('FOLDER_NOT_FOUND', '文件夹不存在')

      // 2. CAS: check current parentFolderId
      const currentPfid = folder.parentFolderId ?? null
      const expected = expectedOldParentFolderId ?? null
      if (currentPfid !== expected) {
        throw new RepositoryError('CONCURRENT_MODIFICATION', '文件夹已被其他窗口移动')
      }

      // 3. Validate target if not null
      if (targetParentFolderId !== null) {
        const target = getFolderByIdTx(db, targetParentFolderId)
        if (!target) throw new RepositoryError('TARGET_NOT_FOUND', '目标文件夹不存在')
        if (target.pageId !== folder.pageId) throw new RepositoryError('PAGE_MISMATCH', '不能跨页面移动文件夹')
        if (targetParentFolderId === folderId) throw new RepositoryError('SELF_PARENT', '不能将文件夹移动到自己下面')

        // 4. Check for descendant target
        let current = target.parentFolderId ?? null
        const visited = new Set()
        let steps = 0
        while (current && steps <= MAX_FOLDER_DEPTH + 1) {
          if (visited.has(current)) break
          visited.add(current)
          if (current === folderId) throw new RepositoryError('DESCENDANT_TARGET', '目标文件夹是当前文件夹的后代')
          const pfid = _readParentFolderIdTx(db, current)
          current = pfid
          steps++
        }

        // 5. Depth check: depth(target) + height(moved subtree) <= MAX_FOLDER_DEPTH
        const targetDepth = _depthTx(db, targetParentFolderId)
        const subtreeHeight = _subtreeHeightTx(db, folderId, folder.pageId)
        if (targetDepth + subtreeHeight > MAX_FOLDER_DEPTH) {
          throw new RepositoryError('MAX_DEPTH_EXCEEDED', '移动后最深节点将超过最大嵌套深度')
        }
      }

      // 6. Write: json_set parentFolderId only
      const now = new Date().toISOString()
      db.prepare(`
        UPDATE resource_folders
        SET jsonData = json_set(jsonData, '$.parentFolderId', ?), timestamp = ?
        WHERE id = ?
      `).run(targetParentFolderId, now, folderId)

      return { ok: true }
    })
    return run.immediate()
  } catch (err) {
    console.error('[resource-folder-repository] moveFolder:', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '移动文件夹失败，请稍后重试' }
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

// ============================================================================
// Phase 15: Move resources with per-item CAS
// ============================================================================

/**
 * Move resources to a folder (or unassign if targetFolderId is null).
 * Each resource item carries its own expectedOldParentFolderId.
 * Single IMMEDIATE transaction — all-or-nothing.
 *
 * @param {import('./types').MoveResourcesInput} input
 * @returns {Promise<{ ok: boolean, movedCount?: number, failedResourceId?: string, code?: string, message?: string }>}
 */
async function moveResourcesToFolder(input, affectedFolderIds) {
  const { items, targetFolderId } = input
  if (!Array.isArray(items) || items.length === 0 || items.length > 500) {
    return { ok: false, code: 'INVALID_INPUT', message: 'items 无效' }
  }

  // Dedup and validate shape
  const seen = new Set()
  const deduped = []
  for (const item of items) {
    if (!item || typeof item !== 'object') {
      return { ok: false, code: 'INVALID_INPUT', message: 'items 包含无效条目' }
    }
    if (typeof item.resourceType !== 'string' || typeof item.resourceId !== 'string') {
      return { ok: false, code: 'INVALID_INPUT', message: 'items 缺少 resourceType 或 resourceId' }
    }
    if (!('expectedOldParentFolderId' in item)) {
      return { ok: false, code: 'INVALID_INPUT', message: '缺少 expectedOldParentFolderId' }
    }
    const key = `${item.resourceType}::${item.resourceId}`
    if (!seen.has(key)) { seen.add(key); deduped.push(item) }
  }

  const db = acquireDb()
  try {
    ensureTable(db)

    let targetPageId = null
    if (targetFolderId !== null) {
      const target = getFolderByIdTx(db, targetFolderId)
      if (!target) return { ok: false, code: 'FOLDER_NOT_FOUND', message: '目标文件夹不存在' }
      targetPageId = target.pageId
    }

    let firstError = null
    const run = db.transaction(() => {
      for (const item of deduped) {
        // a. requestedIdentity
        const requestedIdentity = canonicalResourceIdentity(item.resourceType)
        if (!requestedIdentity) {
          firstError = { code: 'INVALID_RESOURCE_TYPE', resourceId: item.resourceId }
          throw new RepositoryError('INVALID_RESOURCE_TYPE', '资源类型无效')
        }

        // b. table
        const table = identityToTableName(requestedIdentity)
        if (!table) {
          firstError = { code: 'INVALID_RESOURCE_TYPE', resourceId: item.resourceId }
          throw new RepositoryError('INVALID_RESOURCE_TYPE', '资源类型无效')
        }

        // c. Read real row
        const row = db.prepare(`SELECT id, jsonData FROM "${table}" WHERE id = ?`).get(item.resourceId)
        if (!row) {
          firstError = { code: 'RESOURCE_NOT_FOUND', resourceId: item.resourceId }
          throw new RepositoryError('RESOURCE_NOT_FOUND', '资源不存在')
        }

        // d. actualIdentity
        let obj
        try { obj = JSON.parse(row.jsonData) } catch {
          firstError = { code: 'RESOURCE_TYPE_MISMATCH', resourceId: item.resourceId }
          throw new RepositoryError('RESOURCE_TYPE_MISMATCH', '资源数据格式错误')
        }
        const actualIdentity = canonicalResourceIdentity(
          (typeof obj.resourceType === 'string' && obj.resourceType.trim().length > 0)
            ? obj.resourceType.trim()
            : TABLE_LEGACY_DEFAULT_TYPE[table]
        )

        // e. actualIdentity === requestedIdentity
        if (actualIdentity !== requestedIdentity) {
          firstError = { code: 'RESOURCE_TYPE_MISMATCH', resourceId: item.resourceId }
          throw new RepositoryError('RESOURCE_TYPE_MISMATCH', '资源类型身份与请求不符')
        }

        // f. Page compatibility (normalize to canonical identity)
        if (targetFolderId !== null && targetPageId) {
          const compatibleTypes = PAGE_COMPATIBLE_RESOURCE_TYPES[targetPageId]
          const rawType = (typeof obj.resourceType === 'string' && obj.resourceType.trim().length > 0)
            ? obj.resourceType.trim() : null
          const canonicalType = canonicalResourceIdentity(rawType) || rawType
          if (!compatibleTypes || !canonicalType || !compatibleTypes.has(canonicalType)) {
            firstError = { code: 'RESOURCE_TYPE_MISMATCH', resourceId: item.resourceId }
            throw new RepositoryError('RESOURCE_TYPE_MISMATCH', '资源类型与目标文件夹不兼容')
          }
        }

        // g. CAS: current parentFolderId vs expectedOldParentFolderId
        const currentPfid = obj.parentFolderId ?? null
        const expected = item.expectedOldParentFolderId ?? null
        if (currentPfid !== expected) {
          firstError = { code: 'CONCURRENT_MODIFICATION', resourceId: item.resourceId }
          throw new RepositoryError('CONCURRENT_MODIFICATION', '资源已被其他窗口移动')
        }

        // h. AMBIGUOUS check — already verified by single table read in step c;
        //    but we check across ALL compatible tables to catch the edge case
        if (targetFolderId !== null && targetPageId) {
          const tableNames = _compatibleTableNames(targetPageId)
          let hitCount = 0
          for (const tn of tableNames) {
            const r = db.prepare(`SELECT 1 AS x FROM "${tn}" WHERE id = ?`).get(item.resourceId)
            if (r) hitCount++
          }
          if (hitCount > 1) {
            firstError = { code: 'AMBIGUOUS_RESOURCE_ID', resourceId: item.resourceId }
            throw new RepositoryError('AMBIGUOUS_RESOURCE_ID', '资源 ID 在多个表中匹配')
          }
        }

        if (typeof currentPfid === 'string' && currentPfid) affectedFolderIds?.add(currentPfid)

        // i. Write: json_set parentFolderId only
        const now = new Date().toISOString()
        db.prepare(`
          UPDATE "${table}"
          SET jsonData = json_set(jsonData, '$.parentFolderId', ?), timestamp = ?
          WHERE id = ?
        `).run(targetFolderId, now, item.resourceId)
      }
    })
    try {
      run.immediate()
      return { ok: true, movedCount: deduped.length }
    } catch (txErr) {
      // Transaction failed — firstError was set before each RepositoryError throw
      if (txErr instanceof RepositoryError && firstError) {
        return { ok: false, code: firstError.code, failedResourceId: firstError.resourceId, message: txErr.message }
      }
      if (txErr instanceof RepositoryError) {
        return { ok: false, code: txErr.code, message: txErr.message }
      }
      throw txErr
    }
  } catch (err) {
    console.error('[resource-folder-repository] moveResourcesToFolder:', err)
    return { ok: false, code: 'DATABASE_ERROR', message: '移动资源失败，请稍后重试' }
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

// ============================================================================
// Phase 15: Tree query methods
// ============================================================================

/**
 * List direct child folders of a parent (null = root).
 * Orphans and cross-page parents appear as recovered root nodes.
 * @param {string} pageId
 * @param {string|null} parentFolderId
 * @returns {Promise<{ ok: boolean, data?: Array, code?: string, message?: string }>}
 */
async function listFolderChildren(pageId, parentFolderId) {
  if (!ALLOWED_PAGE_IDS.has(pageId)) {
    return { ok: false, code: 'INVALID_INPUT', message: 'pageId 无效' }
  }
  if (parentFolderId !== null && (typeof parentFolderId !== 'string' || !FOLDER_ID_RE.test(parentFolderId))) {
    return { ok: false, code: 'INVALID_INPUT', message: 'parentFolderId 无效' }
  }

  const db = acquireDb()
  try {
    ensureTable(db)

    // Query direct children using CASE expression (hits migration 005 index)
    const rows = db.prepare(`
      SELECT id, pageId, resourceType, jsonData, timestamp, version
      FROM resource_folders
      WHERE pageId = ?
        AND CASE WHEN json_valid(jsonData) = 1
            THEN json_extract(jsonData, '$.parentFolderId')
            ELSE NULL
          END IS ?
    `).all(pageId, parentFolderId)

    const result = rows.map(row => {
      let parsed
      try { parsed = JSON.parse(row.jsonData) } catch { parsed = {} }
      const folder = {
        id: row.id,
        pageId: row.pageId,
        resourceType: row.resourceType,
        ...parsed,
        timestamp: row.timestamp ?? undefined,
        version: row.version ?? undefined,
      }
      // Normalize parentFolderId and mark orphans
      const pfid = folder.parentFolderId
      if (pfid !== null && typeof pfid === 'string' && pfid.length > 0) {
        // Check if parent actually exists and is same page
        const parent = getFolderByIdTx(db, pfid)
        if (!parent || parent.pageId !== pageId) {
          folder.recovered = true
        }
      }
      return folder
    })

    return { ok: true, data: result }
  } catch (err) {
    console.error('[resource-folder-repository] listFolderChildren:', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '查询子文件夹失败，请稍后重试' }
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

/**
 * Get the ancestor chain for a folder (iterative upward walk).
 * @param {string} folderId
 * @returns {Promise<{ ok: boolean, data?: Array, code?: string, message?: string }>}
 */
async function getFolderAncestors(folderId) {
  if (!folderId || typeof folderId !== 'string' || !FOLDER_ID_RE.test(folderId)) {
    return { ok: false, code: 'INVALID_INPUT', message: 'folderId 无效' }
  }

  const db = acquireDb()
  try {
    ensureTable(db)
    const folder = getFolderByIdTx(db, folderId)
    if (!folder) return { ok: false, code: 'FOLDER_NOT_FOUND', message: '文件夹不存在' }

    const ancestors = _getAncestorsTx(db, folderId, folder.pageId)
    return { ok: true, data: ancestors }
  } catch (err) {
    console.error('[resource-folder-repository] getFolderAncestors:', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '查询祖先链失败，请稍后重试' }
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

/**
 * Batch child counts (direct folders + direct resources) for multiple folder IDs.
 * @param {string} pageId
 * @param {string[]} folderIds
 * @returns {Promise<{ ok: boolean, data?: Record<string, {folders: number, resources: number}>, code?: string, message?: string }>}
 */
async function getFolderChildCounts(pageId, folderIds) {
  if (!ALLOWED_PAGE_IDS.has(pageId)) {
    return { ok: false, code: 'INVALID_INPUT', message: 'pageId 无效' }
  }
  if (!Array.isArray(folderIds) || folderIds.length === 0 || folderIds.length > 500) {
    return { ok: false, code: 'INVALID_INPUT', message: 'folderIds 无效' }
  }

  const db = acquireDb()
  try {
    ensureTable(db)
    const result = {}

    const tableNames = _compatibleTableNames(pageId)

    for (const fid of folderIds) {
      // Direct child folder count
      const folderRow = db.prepare(`
        SELECT COUNT(*) AS c FROM resource_folders
        WHERE pageId = ?
          AND CASE WHEN json_valid(jsonData) = 1
              THEN json_extract(jsonData, '$.parentFolderId')
              ELSE NULL
            END = ?
      `).get(pageId, fid)
      const folders = folderRow ? folderRow.c : 0

      // Direct child resource count across compatible tables
      let resources = 0
      for (const tn of tableNames) {
        const exists = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(tn)
        if (!exists) continue
        const r = db.prepare(`
          SELECT COUNT(*) AS c FROM "${tn}"
          WHERE CASE WHEN json_valid(jsonData) = 1
              THEN json_extract(jsonData, '$.parentFolderId')
              ELSE NULL
            END = ?
        `).get(fid)
        resources += (r ? r.c : 0)
      }

      result[fid] = { folders, resources }
    }

    return { ok: true, data: result }
  } catch (err) {
    console.error('[resource-folder-repository] getFolderChildCounts:', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '查询子项计数失败，请稍后重试' }
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

// ============================================================================
// Phase 15: Delete preview (previewToken generation)
// ============================================================================

/**
 * Generate a delete preview with previewToken.
 * Collects authoritative subtree state and stores fingerprint in module-level Map.
 * @param {string} folderId
 * @returns {Promise<{ ok: boolean, data?: import('./types').DeletePreview, code?: string, message?: string }>}
 */
async function getFolderDeletePreview(folderId) {
  if (!folderId || typeof folderId !== 'string' || !FOLDER_ID_RE.test(folderId)) {
    return { ok: false, code: 'INVALID_INPUT', message: 'folderId 无效' }
  }

  const db = acquireDb()
  try {
    ensureTable(db)
    const folder = getFolderByIdTx(db, folderId)
    if (!folder) return { ok: false, code: 'FOLDER_NOT_FOUND', message: '文件夹不存在' }

    const pageId = folder.pageId
    const tableNames = _compatibleTableNames(pageId)

    // Collect subtree folders
    const { folderIds, folders, ok: subtreeOk, code: subtreeCode } = _collectSubtreeTx(db, folderId, pageId)
    if (!subtreeOk) {
      return { ok: false, code: subtreeCode, message: '子树过大' }
    }

    // Count direct children (folders whose direct parent is folderId)
    const directChildFolders = folderIds.filter(id => {
      const f = folders.find(x => x.id === id)
      return f && f.parentFolderId === folderId
    }).length

    // Collect subtree resources (shared helper for fingerprint consistency)
    const resources = _collectSubtreeResourcesTx(db, folderIds, pageId)

    const directResources = resources.filter(r => r.parentFolderId === folderId).length
    const descendantFolders = folderIds.length - 1 // exclude self
    const descendantResources = resources.length
    const isLeaf = directChildFolders === 0 && directResources === 0

    // Compute fingerprint
    const snapshotFingerprint = computeSnapshotFingerprint(folderId, pageId, folders, resources)

    // Opportunistic cleanup of expired tokens
    _cleanExpiredTokens()

    // Enforce max capacity
    if (previewTokens.size >= PREVIEW_TOKEN_MAX_SIZE) {
      let oldest = null
      for (const [t, rec] of previewTokens) {
        if (!oldest || rec.expiresAt < oldest[1].expiresAt) oldest = [t, rec]
      }
      if (oldest) previewTokens.delete(oldest[0])
    }

    // Generate and store token
    const previewToken = crypto.randomUUID()
    previewTokens.set(previewToken, {
      folderId,
      pageId,
      snapshotFingerprint,
      expiresAt: _now() + PREVIEW_TOKEN_TTL_MS,
      used: false,
    })

    return {
      ok: true,
      data: {
        folderId,
        folderName: folder.name || '',
        isLeaf,
        counts: {
          directChildFolders,
          directResources,
          descendantFolders,
          descendantResources,
        },
        previewToken,
        generatedAt: new Date().toISOString(),
      },
    }
  } catch (err) {
    console.error('[resource-folder-repository] getFolderDeletePreview:', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '生成删除预览失败，请稍后重试' }
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

// ============================================================================
// Phase 15: Modified delete folder with dual strategy
// ============================================================================

/**
 * Delete folder with promote strategy (shell removal, children promoted to parent).
 * @param {object} db
 * @param {string} folderId
 * @param {string} pageId
 * @returns {number} descendantResources
 */
function _deleteFolderPromoteTx(db, folderId, pageId) {
  const folder = getFolderByIdTx(db, folderId)
  if (!folder) throw new RepositoryError('FOLDER_NOT_FOUND', '文件夹不存在')

  const parentId = folder.parentFolderId ?? null
  const tableNames = _compatibleTableNames(pageId)

  // Promote direct child folders
  db.prepare(`
    UPDATE resource_folders
    SET jsonData = json_set(jsonData, '$.parentFolderId', ?)
    WHERE pageId = ?
      AND CASE WHEN json_valid(jsonData) = 1
          THEN json_extract(jsonData, '$.parentFolderId')
          ELSE NULL
        END = ?
  `).run(parentId, pageId, folderId)

  // Promote direct child resources
  for (const tn of tableNames) {
    const exists = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
    ).get(tn)
    if (!exists) continue
    db.prepare(`
      UPDATE "${tn}"
      SET jsonData = json_set(jsonData, '$.parentFolderId', ?)
      WHERE CASE WHEN json_valid(jsonData) = 1
          THEN json_extract(jsonData, '$.parentFolderId')
          ELSE NULL
        END = ?
    `).run(parentId, folderId)
  }

  // Phase 17: 清除被 promote 的文件夹 Tag 索引
  if (tagIndexTableExists(db)) {
    const ident = canonicalResourceIdentity(folder.resourceType)
    if (ident) deleteEntityTagsTx(db, { entityKind: 'folder', resourceType: ident, resourceId: folderId })
  }

  // Delete folder record
  db.prepare('DELETE FROM resource_folders WHERE id = ?').run(folderId)

  return 0 // promote does not count deleted resources
}

/**
 * Delete folder with purge-records strategy (recursive removal of manager records).
 * @param {object} db
 * @param {string} folderId
 * @param {string} pageId
 * @returns {number} deletedResources
 */
function _deleteFolderPurgeTx(db, folderId, pageId) {
  const { folderIds, folders, ok: subtreeOk, code: subtreeCode } = _collectSubtreeTx(db, folderId, pageId)
  if (!subtreeOk) throw new RepositoryError(subtreeCode, '子树过大')

  const tableNames = _compatibleTableNames(pageId)
  const subtreeSet = new Set(folderIds)

  // Collect subtree resources with canonical identity
  const chunkSize = 400
  const idChunks = []
  for (let i = 0; i < folderIds.length; i += chunkSize) {
    idChunks.push(folderIds.slice(i, i + chunkSize))
  }

  /** @type {Array<{ canonicalResourceType: string, resourceId: string, table: string }>} */
  const resourceItems = []
  for (const chunk of idChunks) {
    const placeholders = chunk.map(() => '?').join(',')
    for (const tn of tableNames) {
      const exists = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(tn)
      if (!exists) continue
      const rows = db.prepare(`
        SELECT id, jsonData FROM "${tn}"
        WHERE CASE WHEN json_valid(jsonData) = 1
            THEN json_extract(jsonData, '$.parentFolderId')
            ELSE NULL
          END IN (${placeholders})
      `).all(...chunk)
      for (const r of rows) {
        try {
          const obj = JSON.parse(r.jsonData)
          const identity = canonicalResourceIdentity(
            (typeof obj.resourceType === 'string' && obj.resourceType.trim().length > 0)
              ? obj.resourceType.trim()
              : TABLE_LEGACY_DEFAULT_TYPE[tn]
          )
          if (identity) {
            resourceItems.push({ canonicalResourceType: identity, resourceId: r.id, table: tn })
          }
        } catch { /* skip malformed */ }
      }
    }
  }

  let deletedResources = resourceItems.length

  // Phase 17: 清除子树资源 Tag 索引
  if (tagIndexTableExists(db)) {
    for (const ri of resourceItems) {
      deleteEntityTagsTx(db, { entityKind: 'resource', resourceType: ri.canonicalResourceType, resourceId: ri.resourceId })
    }
  }

  // a. Delete resource rows (grouped by table)
  const byTable = new Map()
  for (const ri of resourceItems) {
    if (!byTable.has(ri.table)) byTable.set(ri.table, new Map())
    byTable.get(ri.table).set(ri.resourceId, ri.canonicalResourceType)
  }
  for (const [tn, identities] of byTable) {
    const ids = [...identities.keys()]
    for (let i = 0; i < ids.length; i += chunkSize) {
      const chunk = ids.slice(i, i + chunkSize)
      const placeholders = chunk.map(() => '?').join(',')
      const deletedIds = db.prepare(`DELETE FROM "${tn}" WHERE id IN (${placeholders}) RETURNING id`).pluck().all(...chunk)
      for (const id of deletedIds) {
        const type = identities.get(id)
        if (identityToTableName(type) === tn) deleteOrdinaryCatalogRows(db, type, id)
      }
    }
  }

  // b. isFavorite auto-vanishes with resource rows — no separate DELETE needed

  // c. category_members — exact (resourceType, resourceId) using canonical identity
  const catDel = db.prepare('DELETE FROM category_members WHERE resourceType = ? AND resourceId = ?')
  for (const ri of resourceItems) {
    catDel.run(ri.canonicalResourceType, ri.resourceId)
  }

  // d. category_pending_members — candidate read + normalize + delete by full primary key
  const pendingSelect = db.prepare(
    'SELECT categoryId, resourceType, resourceId FROM category_pending_members WHERE resourceId = ?'
  )
  const pendingDel = db.prepare(
    'DELETE FROM category_pending_members WHERE categoryId = ? AND resourceType = ? AND resourceId = ?'
  )
  const seenPending = new Set()
  for (const ri of resourceItems) {
    const key = ri.resourceId
    if (seenPending.has(key)) continue
    seenPending.add(key)
    const candidates = pendingSelect.all(ri.resourceId)
    for (const c of candidates) {
      const candidateIdentity = canonicalResourceIdentity(c.resourceType)
      if (candidateIdentity === ri.canonicalResourceType) {
        pendingDel.run(c.categoryId, c.resourceType, c.resourceId)
      }
    }
  }

  // e. Page indexes — candidate read + normalize + delete by primary key id
  for (const pageIdKey of ALLOWED_PAGE_IDS) {
    const pageTable = legacyPageIdToPageTableName(pageIdKey)
    if (!pageTable) continue
    const tableExists = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
    ).get(pageTable)
    if (!tableExists) continue

    const indexSelect = db.prepare(`SELECT id, resourceType FROM "${pageTable}" WHERE resourceId = ?`)
    const indexDel = db.prepare(`DELETE FROM "${pageTable}" WHERE id = ?`)
    const seenIndex = new Set()
    for (const ri of resourceItems) {
      const key = `${pageTable}::${ri.resourceId}`
      if (seenIndex.has(key)) continue
      seenIndex.add(key)
      const candidates = indexSelect.all(ri.resourceId)
      for (const c of candidates) {
        const candidateIdentity = canonicalResourceIdentity(c.resourceType)
        if (candidateIdentity === ri.canonicalResourceType) {
          indexDel.run(c.id)
        }
      }
    }
  }

  // f. resource_activity — candidate read + normalize + delete by primary key id
  const activitySelect = db.prepare(
    'SELECT id, resourceType FROM resource_activity WHERE resourceId = ?'
  )
  const activityDel = db.prepare('DELETE FROM resource_activity WHERE id = ?')
  const seenActivity = new Set()
  for (const ri of resourceItems) {
    const key = ri.resourceId
    if (seenActivity.has(key)) continue
    seenActivity.add(key)
    const candidates = activitySelect.all(ri.resourceId)
    for (const c of candidates) {
      const candidateIdentity = canonicalResourceIdentity(c.resourceType)
      if (candidateIdentity === ri.canonicalResourceType) {
        activityDel.run(c.id)
      }
    }
  }

  // Phase 17: 清除子树文件夹 Tag 索引
  // _collectSubtreeTx 返回的 folders 只有 {id, parentFolderId}，不含 resourceType——
  // 必须从 resource_folders 行读取真实 resourceType，否则文件夹 Tag 永远不会被清理。
  if (tagIndexTableExists(db)) {
    for (const f of folders) {
      const fRow = db.prepare('SELECT resourceType FROM resource_folders WHERE id = ?').get(f.id)
      if (!fRow) continue
      const ident = canonicalResourceIdentity(fRow.resourceType)
      if (ident) deleteEntityTagsTx(db, { entityKind: 'folder', resourceType: ident, resourceId: f.id })
    }
  }

  // g. Folder rows
  for (let i = 0; i < folderIds.length; i += chunkSize) {
    const chunk = folderIds.slice(i, i + chunkSize)
    const placeholders = chunk.map(() => '?').join(',')
    db.prepare(`DELETE FROM resource_folders WHERE id IN (${placeholders})`).run(...chunk)
  }

  return deletedResources
}

/**
 * Delete a folder. Supports promote (default for leaves) and purge-records strategies.
 * Non-leaf folders must provide strategy + valid previewToken.
 *
 * @param {{ folderId: string, strategy?: 'promote'|'purge-records', previewToken?: string }} input
 * @returns {Promise<{ ok: boolean, deletedFolders?: number, deletedResources?: number, code?: string, message?: string }>}
 */
async function deleteFolder(input) {
  const { folderId, strategy, previewToken } = input

  if (!folderId || typeof folderId !== 'string' || !FOLDER_ID_RE.test(folderId)) {
    return { ok: false, code: 'INVALID_INPUT', message: 'folderId 无效' }
  }
  if (strategy !== undefined && !['promote', 'purge-records'].includes(strategy)) {
    return { ok: false, code: 'INVALID_INPUT', message: 'strategy 无效' }
  }

  // --- previewToken consumption (BEFORE transaction) ---
  let snapshotFingerprint = null
  if (previewToken !== undefined) {
    _cleanExpiredTokens()
    const record = previewTokens.get(previewToken)
    if (!record) {
      return { ok: false, code: 'CONCURRENT_MODIFICATION', message: '预览令牌无效或已过期，请重新预览' }
    }
    if (_now() > record.expiresAt) {
      previewTokens.delete(previewToken)
      return { ok: false, code: 'CONCURRENT_MODIFICATION', message: '预览令牌已过期，请重新预览' }
    }
    if (record.used) {
      return { ok: false, code: 'CONCURRENT_MODIFICATION', message: '预览令牌已使用，请重新预览' }
    }
    if (record.folderId !== folderId) {
      return { ok: false, code: 'CONCURRENT_MODIFICATION', message: '预览令牌与文件夹不匹配' }
    }
    // Consume immediately — mark used and delete from Map
    record.used = true
    snapshotFingerprint = record.snapshotFingerprint
    previewTokens.delete(previewToken)
  }

  const db = acquireDb()
  try {
    ensureTable(db)
    const folder = getFolderByIdTx(db, folderId)
    if (!folder) return { ok: false, code: 'FOLDER_NOT_FOUND', message: '文件夹不存在' }

    const pageId = folder.pageId

    // Check if folder has children (non-leaf detection)
    const tableNames = _compatibleTableNames(pageId)
    let directChildFolders = 0
    let directResources = 0

    const childFolderRow = db.prepare(`
      SELECT COUNT(*) AS c FROM resource_folders
      WHERE pageId = ?
        AND CASE WHEN json_valid(jsonData) = 1
            THEN json_extract(jsonData, '$.parentFolderId')
            ELSE NULL
          END = ?
    `).get(pageId, folderId)
    directChildFolders = childFolderRow ? childFolderRow.c : 0

    for (const tn of tableNames) {
      const exists = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
      ).get(tn)
      if (!exists) continue
      const r = db.prepare(`
        SELECT COUNT(*) AS c FROM "${tn}"
        WHERE CASE WHEN json_valid(jsonData) = 1
            THEN json_extract(jsonData, '$.parentFolderId')
            ELSE NULL
          END = ?
      `).get(folderId)
      directResources += (r ? r.c : 0)
    }

    const isLeaf = directChildFolders === 0 && directResources === 0

    // Strategy resolution
    let effectiveStrategy = strategy
    if (!effectiveStrategy) {
      if (isLeaf) {
        effectiveStrategy = 'promote'
      } else {
        return { ok: false, code: 'DELETE_STRATEGY_REQUIRED', message: '文件夹包含子项，请选择删除策略' }
      }
    }

    // Leaf folder with strategy='promote': enter transaction and re-confirm still leaf
    if (effectiveStrategy === 'promote' && isLeaf && !previewToken) {
      const run = db.transaction(() => {
        // Re-confirm still leaf inside transaction
        let reLeafFolders = 0, reLeafResources = 0
        const r1 = db.prepare(`
          SELECT COUNT(*) AS c FROM resource_folders
          WHERE pageId = ? AND CASE WHEN json_valid(jsonData)=1 THEN json_extract(jsonData,'$.parentFolderId') ELSE NULL END = ?
        `).get(pageId, folderId)
        reLeafFolders = r1 ? r1.c : 0
        for (const tn of tableNames) {
          const exists = db.prepare(
            "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
          ).get(tn)
          if (!exists) continue
          const r = db.prepare(`
            SELECT COUNT(*) AS c FROM "${tn}" WHERE CASE WHEN json_valid(jsonData)=1 THEN json_extract(jsonData,'$.parentFolderId') ELSE NULL END = ?
          `).get(folderId)
          reLeafResources += (r ? r.c : 0)
        }
        if (reLeafFolders > 0 || reLeafResources > 0) {
          throw new RepositoryError('DELETE_STRATEGY_REQUIRED', '文件夹在预览后出现了子项，请重新选择删除策略')
        }
        _deleteFolderPromoteTx(db, folderId, pageId)
      })
      run.immediate()
      return { ok: true, deletedFolders: 1, deletedResources: 0 }
    }

    // Non-leaf must have previewToken
    if (!isLeaf && !previewToken) {
      return { ok: false, code: 'DELETE_STRATEGY_REQUIRED', message: '非叶子文件夹删除需要先预览，请重新预览后再试' }
    }

    // Non-leaf promote/purge-records with previewToken
    const run = db.transaction(() => {
      // Re-compute fingerprint from current authoritative state
      if (snapshotFingerprint !== null) {
        const { folderIds, folders, ok: subtreeOk } = _collectSubtreeTx(db, folderId, pageId)
        if (!subtreeOk) throw new RepositoryError('SUBTREE_TOO_LARGE', '子树过大')

        const currentResources = _collectSubtreeResourcesTx(db, folderIds, pageId)

        const currentFingerprint = computeSnapshotFingerprint(folderId, pageId, folders, currentResources)
        if (currentFingerprint !== snapshotFingerprint) {
          throw new RepositoryError('CONCURRENT_MODIFICATION', '子树在预览后发生变化，请重新预览')
        }
      }

      // Re-confirm non-leaf has strategy
      if (effectiveStrategy !== 'promote' && effectiveStrategy !== 'purge-records') {
        throw new RepositoryError('DELETE_STRATEGY_REQUIRED', '请选择删除策略')
      }

      let deletedResources = 0
      if (effectiveStrategy === 'purge-records') {
        deletedResources = _deleteFolderPurgeTx(db, folderId, pageId)
      } else {
        // promote
        _deleteFolderPromoteTx(db, folderId, pageId)
      }

      return { ok: true, deletedFolders: 1, deletedResources }
    })
    return run.immediate()
  } catch (err) {
    console.error('[resource-folder-repository] deleteFolder:', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '删除文件夹失败，请稍后重试' }
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

// ============================================================================
// Phase 15: Unified resource-folder + resource search (JS-layer Unicode matching)
// ============================================================================

/**
 * Search folders and resources by name and tags.
 * Database does structural filtering; actual text matching in JS layer (NFC + localeLowerCase).
 * @param {{ pageId: string, query: string, limit?: number }} input
 * @returns {Promise<{ ok: boolean, data?: { matches: Array, truncated: boolean, skippedInvalidRows: number }, code?: string, message?: string }>}
 */
async function searchFolderTree(input) {
  const { pageId, query, limit = 100 } = input
  if (!ALLOWED_PAGE_IDS.has(pageId)) {
    return { ok: false, code: 'INVALID_INPUT', message: 'pageId 无效' }
  }
  if (typeof query !== 'string' || query.trim().length === 0 || query.trim().length > 128) {
    return { ok: false, code: 'INVALID_INPUT', message: 'query 无效' }
  }
  const effectiveLimit = Math.min(Math.max(1, limit), 200)

  const normalizedQuery = query.trim().normalize('NFC').toLocaleLowerCase()

  function matches(text) {
    return String(text).normalize('NFC').toLocaleLowerCase().includes(normalizedQuery)
  }

  const db = acquireDb()
  try {
    ensureTable(db)
    let skippedInvalidRows = 0

    // ---- 1. Folder candidates ----
    const folderRows = db.prepare(`
      SELECT id, pageId, resourceType, jsonData
      FROM resource_folders
      WHERE pageId = ? AND json_valid(jsonData) = 1
    `).all(pageId)

    const folderHits = []
    for (const row of folderRows) {
      let obj
      try { obj = JSON.parse(row.jsonData) } catch { skippedInvalidRows++; continue }
      const name = obj.name || ''
      const tags = Array.isArray(obj.tags) ? obj.tags : []
      if (matches(name) || tags.some(t => matches(t))) {
        const ancestors = _getAncestorsTx(db, row.id, pageId)
        folderHits.push({
          kind: 'folder',
          folder: {
            id: row.id,
            pageId: row.pageId,
            resourceType: row.resourceType,
            ...obj,
          },
          ancestors,
        })
      }
    }

    // ---- 2. Resource candidates ----
    const tableNames = _compatibleTableNames(pageId)
    const resourceHits = []
    for (const tn of tableNames) {
      const rows = db.prepare(`
        SELECT id, jsonData FROM "${tn}"
        WHERE json_valid(jsonData) = 1
      `).all()
      for (const row of rows) {
        let obj
        try { obj = JSON.parse(row.jsonData) } catch { skippedInvalidRows++; continue }
        const name = obj.name || ''
        const tags = Array.isArray(obj.tags) ? obj.tags : []
        if (matches(name) || tags.some(t => matches(t))) {
          const pfid = obj.parentFolderId ?? null
          let ancestors = []
          let recovered = false
          if (pfid !== null && typeof pfid === 'string' && pfid.length > 0) {
            const pf = getFolderByIdTx(db, pfid)
            if (pf && pf.pageId === pageId) {
              ancestors = _getAncestorsTx(db, pfid, pageId)
            } else {
              recovered = true
            }
          }
          const identity = canonicalResourceIdentity(
            (typeof obj.resourceType === 'string' && obj.resourceType.trim().length > 0)
              ? obj.resourceType.trim()
              : TABLE_LEGACY_DEFAULT_TYPE[tn]
          )
          resourceHits.push({
            kind: 'resource',
            resourceType: identity || 'unknown',
            resourceId: row.id,
            resource: obj,
            parentFolderId: pfid,
            ancestors,
            recovered: recovered || undefined,
          })
        }
      }
    }

    // ---- 3. Merge and sort by relevance ----
    const allHits = [...folderHits, ...resourceHits]

    // Relevance scoring: exact name match > prefix match > contains match > tag match
    function score(hit) {
      const name = hit.kind === 'folder'
        ? (hit.folder.name || '')
        : (hit.resource.name || '')
      if (name.normalize('NFC').toLocaleLowerCase() === normalizedQuery) return 0
      if (name.normalize('NFC').toLocaleLowerCase().startsWith(normalizedQuery)) return 1
      if (hit.kind === 'folder' && matches(name)) return 2
      if (hit.kind === 'resource' && matches(name)) return 2
      return 3 // tag match
    }
    allHits.sort((a, b) => score(a) - score(b))

    const truncated = allHits.length > effectiveLimit
    const resultMatches = allHits.slice(0, effectiveLimit)

    return { ok: true, data: { matches: resultMatches, truncated, skippedInvalidRows } }
  } catch (err) {
    console.error('[resource-folder-repository] searchFolderTree:', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '搜索失败，请稍后重试' }
  } finally {
    try { if (db && db.open) db.close() } catch (_) { /* ignore */ }
  }
}

// ============================================================================
// Exports
// ============================================================================

module.exports = {
  // Public API
  createFolder,
  getFolderById,
  getFoldersByPage,
  updateFolder,
  assignResourceToFolder,
  unassignResourceFromFolder,
  deleteFolder,
  getChildResources,

  // Phase 15: Nested tree
  moveFolder,
  moveResourcesToFolder,
  listFolderChildren,
  getFolderAncestors,
  getFolderChildCounts,
  getFolderDeletePreview,
  searchFolderTree,

  // Phase 9: Cover lifecycle
  stageFolderCover,
  finalizeFolderCover,
  discardFolderCoverStage,
  clearFolderCover,
  getStagingPreviewDataUrl,

  // Phase 9: Tag sync + Bulk assign
  syncFolderTags,
  assignManyResources,

  // Transaction helpers (for tests)
  insertFolderTx,
  getFolderByIdTx,
  getFoldersByPageTx,
  updateFolderTx,
  assignResourceToFolderTx,
  unassignResourceFromFolderTx,
  deleteFolderTx,
  getChildResourcesTx,

  // Phase 9: TX helpers (for test injection)
  syncFolderTagsTx,
  assignManyResourcesTx,
  writeFolderCoverFieldsTx,
  findCompatibleResourceByIdTx,
  resolveAssignableResourceTx,
  setParentFolderIdTx,
  mergeTagsPreserveOrder,

  // Phase 15: internal helpers (for test injection)
  computeSnapshotFingerprint,
  _collectSubtreeTx,
  _collectSubtreeResourcesTx,
  _getAncestorsTx,
  _depthTx,
  _subtreeHeightTx,
  _readParentFolderIdTx,
  _compatibleTableNames,
  compareTuple,
  __setNowFn,
  __resetNowFn,

  ensureTable,
  // Constants (for tests)
  ALLOWED_PAGE_IDS,
  PAGE_COMPATIBLE_RESOURCE_TYPES,
  UPDATABLE_FIELDS,
  FOLDER_METADATA_WHITELIST,
  MAX_FOLDER_DEPTH,
  FOLDER_ID_RE,
  PREVIEW_TOKEN_TTL_MS,
  PREVIEW_TOKEN_MAX_SIZE,
  filterMetadata,
  // Test injection
  __setDbFactory,
  __resetDbFactory,
  __setFailIfNoFactory,
  __setStageHooks,
  __resetStageHooks,
  // Error type
  RepositoryError,
}
