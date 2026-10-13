/**
 * Tag 索引数据仓库（Phase 17 基础层，v4 设计 §7.3）
 *
 * resource_tags / search_index_state 的维护层：
 *
 *   - syncEntityTagsTx / deleteEntityTagsTx / rebuildAllTx / getRevisionTx / setRevisionTx
 *     事务 helper：只使用调用方提供的 db，不自行打开或关闭数据库。
 *   - createTagIndexRepository({ acquireDb }) 公开方法：自行 acquire + 事务 + close。
 *   - rebuildAllTx(db, newRevision) 自行扫描十张资源表 + resource_folders，
 *     不接收外部 entities 数组。跨表身份校验（identityToTableName === actualTable）。
 *   - replaceAllFromEntitiesTx(db, entities) 是测试 helper，不得作为 reconcile 生产入口。
 *
 * 安全约束：
 *   - 表名全部来自常量白名单（RESOURCE_TAGS_TABLE / SEARCH_INDEX_STATE_TABLE）
 *   - entityKind 必须 ∈ ENTITY_KIND_WHITELIST（'resource' | 'folder'）
 *   - resourceType 必须是已经确认的规范身份（canonicalResourceIdentity 自映射校验），
 *     禁止页面别名（images/videos/anime-series/…）或任意 SQL 标识符
 *   - 每项 tag 先过 canonicalizeTag（含 typeof !== 'string' 类型拒绝），非法项跳过
 */

const { canonicalResourceIdentity, identityToTableName } = require('./resource-identity')
const { processTagsList } = require('../utils/tag-normalization')

// ============================================================================
// 常量白名单
// ============================================================================

const RESOURCE_TAGS_TABLE = 'resource_tags'
const SEARCH_INDEX_STATE_TABLE = 'search_index_state'
const REVISION_KEY = 'tag_index_revision'

/** 十张受信任资源表名（冻结） */
const RESOURCE_TABLES = Object.freeze([
  'games', 'manga', 'audio', 'novel', 'video',
  'software', 'website', 'singleImage', 'other', 'videoFolder',
])

/** entityKind 白名单（冻结） */
const ENTITY_KIND_WHITELIST = Object.freeze(['resource', 'folder'])
const ENTITY_KIND_SET = new Set(ENTITY_KIND_WHITELIST)

// ============================================================================
// 内部 helper
// ============================================================================

function tableExists(db, name) {
  return !!db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
  ).get(name)
}

function safeParse(jsonText) {
  let parsed
  try {
    parsed = JSON.parse(jsonText)
  } catch (_) {
    return null
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null
  }
  return parsed
}

// ============================================================================
// 输入校验
// ============================================================================

function validateEntity({ entityKind, resourceType, resourceId }) {
  if (!ENTITY_KIND_SET.has(entityKind)) {
    throw new Error(`非法 entityKind: ${entityKind}（必须是 ${ENTITY_KIND_WHITELIST.join('/')}）`)
  }
  if (typeof resourceType !== 'string' || resourceType.length === 0) {
    throw new Error('resourceType 必须是非空字符串')
  }
  if (canonicalResourceIdentity(resourceType) !== resourceType) {
    throw new Error(`resourceType 不是规范身份: ${resourceType}`)
  }
  if (typeof resourceId !== 'string' || resourceId.length === 0) {
    throw new Error('resourceId 必须是非空字符串')
  }
}

function validateEntities(entities) {
  if (!Array.isArray(entities)) {
    throw new Error('entities 必须是数组')
  }
  for (const e of entities) {
    if (!e || typeof e !== 'object') throw new Error('entities 元素必须是对象')
    validateEntity({ entityKind: e.entityKind, resourceType: e.resourceType, resourceId: e.resourceId })
  }
}

// ============================================================================
// 共享扫描 helper（迁移 007 与 rebuildAllTx 共用，杜绝两套扫描逻辑）
// ============================================================================

/**
 * 扫描十张受信任资源表 + resource_folders，将合法 tag 写入 resource_tags。
 * 不做 DELETE、不做 revision 管理。调用方负责确保表存在并自行管理 revision。
 *
 * 跨表身份校验：
 *   identity = canonicalResourceIdentity(jsonData.resourceType)
 *   identityToTableName(identity) !== actualTable → 跳过并计 skippedInvalidEntities
 *
 * @param {import('better-sqlite3').Database} db
 * @returns {{ indexedRows: number, skippedInvalidTags: number, skippedInvalidEntities: number }}
 */
function _rebuildFromTablesTx(db) {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO ${RESOURCE_TAGS_TABLE}
       (entityKind, resourceType, resourceId, tagDisplay, tagCanonical)
     VALUES (?, ?, ?, ?, ?)`
  )

  let indexedRows = 0
  let skippedInvalidTags = 0
  let skippedInvalidEntities = 0

  // 1) 扫描十张资源表
  for (const table of RESOURCE_TABLES) {
    const rows = db.prepare(
      `SELECT id, jsonData FROM "${table}" WHERE json_valid(jsonData) = 1`
    ).all()
    for (const row of rows) {
      const parsed = safeParse(row.jsonData)
      if (!parsed) continue

      const rawType = typeof parsed.resourceType === 'string' ? parsed.resourceType : null
      const identity = canonicalResourceIdentity(rawType)
      if (!identity) { skippedInvalidEntities++; continue }

      // 跨表身份校验：身份对应的表名必须与当前实际表名一致
      const expectedTable = identityToTableName(identity)
      if (expectedTable !== table) { skippedInvalidEntities++; continue }

      const { entries, skipped } = processTagsList(parsed.tags)
      skippedInvalidTags += skipped
      for (const e of entries) {
        indexedRows += insert.run('resource', identity, row.id, e.tagDisplay, e.tagCanonical).changes
      }
    }
  }

  // 2) 扫描 resource_folders
  if (tableExists(db, 'resource_folders')) {
    const rows = db.prepare(
      `SELECT id, resourceType, jsonData FROM resource_folders WHERE json_valid(jsonData) = 1`
    ).all()
    for (const row of rows) {
      const parsed = safeParse(row.jsonData)
      if (!parsed) continue

      const colType = typeof row.resourceType === 'string' ? row.resourceType : null
      const identity = canonicalResourceIdentity(colType)
      if (!identity) { skippedInvalidEntities++; continue }

      const { entries, skipped } = processTagsList(parsed.tags)
      skippedInvalidTags += skipped
      for (const e of entries) {
        indexedRows += insert.run('folder', identity, row.id, e.tagDisplay, e.tagCanonical).changes
      }
    }
  }

  return { indexedRows, skippedInvalidTags, skippedInvalidEntities }
}

// ============================================================================
// 事务 helper（接收调用方 db，不自行打开/关闭）
// ============================================================================

/**
 * 同步实体的全部 tag：删除旧索引后重新插入合法项。
 * @returns {{ inserted: number, skipped: number }}
 */
function syncEntityTagsTx(db, entity) {
  validateEntity(entity)
  const { entityKind, resourceType, resourceId, tags } = entity

  db.prepare(
    `DELETE FROM ${RESOURCE_TAGS_TABLE}
     WHERE entityKind = ? AND resourceType = ? AND resourceId = ?`
  ).run(entityKind, resourceType, resourceId)

  const { entries, skipped } = processTagsList(tags)
  const insert = db.prepare(
    `INSERT OR IGNORE INTO ${RESOURCE_TAGS_TABLE}
       (entityKind, resourceType, resourceId, tagDisplay, tagCanonical)
     VALUES (?, ?, ?, ?, ?)`
  )
  let inserted = 0
  for (const e of entries) {
    inserted += insert.run(entityKind, resourceType, resourceId, e.tagDisplay, e.tagCanonical).changes
  }

  return { inserted, skipped }
}

/**
 * 删除实体的全部 tag 索引。
 * @returns {{ deleted: number }}
 */
function deleteEntityTagsTx(db, entity) {
  validateEntity(entity)
  const { entityKind, resourceType, resourceId } = entity

  const res = db.prepare(
    `DELETE FROM ${RESOURCE_TAGS_TABLE}
     WHERE entityKind = ? AND resourceType = ? AND resourceId = ?`
  ).run(entityKind, resourceType, resourceId)

  return { deleted: res.changes }
}

/**
 * 全量重建索引：自行扫描十张资源表 + resource_folders，在同一事务内
 * 完成 DELETE → 扫描 → INSERT → setRevision。
 *
 * 不接受外部 entities 数组。跨表身份校验内置。
 *
 * @param {import('better-sqlite3').Database} db
 * @param {string} newRevision
 * @returns {{ indexedRows: number, skippedInvalidTags: number, skippedInvalidEntities: number, revision: string }}
 */
function rebuildAllTx(db, newRevision) {
  if (typeof newRevision !== 'string' || newRevision.length === 0) {
    throw new Error('revision 必须是非空字符串')
  }

  db.prepare(`DELETE FROM ${RESOURCE_TAGS_TABLE}`).run()

  const stats = _rebuildFromTablesTx(db)

  setRevisionTx(db, newRevision)

  return {
    indexedRows: stats.indexedRows,
    skippedInvalidTags: stats.skippedInvalidTags,
    skippedInvalidEntities: stats.skippedInvalidEntities,
    revision: newRevision,
  }
}

/**
 * 测试 helper：从预构造 entities 数组替换全部索引。
 * 不做 revision 管理。禁止作为 reconcile 生产入口。
 *
 * @param {import('better-sqlite3').Database} db
 * @param {Array<{ entityKind: string, resourceType: string, resourceId: string, tags: unknown[] }>} entities
 * @returns {{ indexedRows: number, skippedInvalidTags: number }}
 */
function replaceAllFromEntitiesTx(db, entities) {
  validateEntities(entities)

  db.prepare(`DELETE FROM ${RESOURCE_TAGS_TABLE}`).run()

  const insert = db.prepare(
    `INSERT OR IGNORE INTO ${RESOURCE_TAGS_TABLE}
       (entityKind, resourceType, resourceId, tagDisplay, tagCanonical)
     VALUES (?, ?, ?, ?, ?)`
  )

  let indexedRows = 0
  let skippedInvalidTags = 0
  for (const e of entities) {
    const { entries, skipped } = processTagsList(e.tags)
    skippedInvalidTags += skipped
    for (const tag of entries) {
      indexedRows += insert.run(e.entityKind, e.resourceType, e.resourceId, tag.tagDisplay, tag.tagCanonical).changes
    }
  }

  return { indexedRows, skippedInvalidTags }
}

/**
 * 读取当前索引 revision。
 * @returns {string | null}
 */
function getRevisionTx(db) {
  const row = db.prepare(
    `SELECT value FROM ${SEARCH_INDEX_STATE_TABLE} WHERE key = ?`
  ).get(REVISION_KEY)
  return row ? row.value : null
}

/**
 * 写入索引 revision。
 */
function setRevisionTx(db, revision) {
  if (typeof revision !== 'string' || revision.length === 0) {
    throw new Error('revision 必须是非空字符串')
  }
  db.prepare(
    `INSERT OR REPLACE INTO ${SEARCH_INDEX_STATE_TABLE} (key, value) VALUES (?, ?)`
  ).run(REVISION_KEY, revision)
}

// ============================================================================
// 连接工厂（测试注入 seam，v4 设计 §9.1 fail-closed）
// ============================================================================

let __testDbFactory = null

function __setDbFactory(factory) { __testDbFactory = factory }
function __resetDbFactory() { __testDbFactory = null }

function acquireDb() {
  if (__testDbFactory) return __testDbFactory()
  if (process.env.VITEST === 'true' || process.env.NODE_ENV === 'test') {
    throw new Error('TEST_DB_NOT_CONFIGURED')
  }
  const Database = require('better-sqlite3')
  const { getDatabasePath } = require('./sqlite')
  return new Database(getDatabasePath())
}

// ============================================================================
// 公开方法（acquire → 事务 → finally close）
// ============================================================================

function createTagIndexRepository(options = {}) {
  const open = (typeof options.acquireDb === 'function') ? options.acquireDb : acquireDb

  function withDb(fn) {
    const db = open()
    try {
      return fn(db)
    } finally {
      try { db.close() } catch (_) { /* ignore */ }
    }
  }

  return {
    syncEntityTags(entity) {
      return withDb((db) => db.transaction(() => syncEntityTagsTx(db, entity)).immediate())
    },
    deleteEntityTags(entity) {
      return withDb((db) => db.transaction(() => deleteEntityTagsTx(db, entity)).immediate())
    },
    /** 全量重建索引（公开入口：自行扫描数据库，不接受外部 entities）。 */
    rebuildAll(newRevision) {
      return withDb((db) => db.transaction(() => rebuildAllTx(db, newRevision)).immediate())
    },
    getRevision() {
      return withDb((db) => getRevisionTx(db))
    },
    setRevision(revision) {
      return withDb((db) => db.transaction(() => setRevisionTx(db, revision)).immediate())
    },
  }
}

module.exports = {
  RESOURCE_TAGS_TABLE,
  SEARCH_INDEX_STATE_TABLE,
  REVISION_KEY,
  ENTITY_KIND_WHITELIST,
  _rebuildFromTablesTx,
  syncEntityTagsTx,
  deleteEntityTagsTx,
  rebuildAllTx,
  replaceAllFromEntitiesTx,
  getRevisionTx,
  setRevisionTx,
  createTagIndexRepository,
  __setDbFactory,
  __resetDbFactory,
}
