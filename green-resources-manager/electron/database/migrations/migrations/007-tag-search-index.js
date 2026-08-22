/**
 * Migration 007: tag search index (resource_tags + search_index_state)
 *
 * 创建全局 Tag 渐进搜索的索引基座（Phase 17，v4 设计 §7.2）：
 *
 *  - resource_tags(entityKind, resourceType, resourceId, tagDisplay, tagCanonical)
 *      · entityKind ∈ ('resource','folder') —— CHECK 数据库级白名单
 *      · PRIMARY KEY 含 tagCanonical —— 同规范 Tag 主键去重，保留首个 tagDisplay
 *      · idx_resource_tags_canonical —— 按规范值精确匹配/渐进搜索
 *      · idx_resource_tags_entity —— 按实体清删/重建
 *  - search_index_state(key, value) —— 保存 tag_index_revision 权威版本
 *
 * up() 创建表与索引后调用 tag-index-repository 的共享 rebuildAllTx(db, '1')，
 * 由该函数自行扫描十张资源表 + resource_folders、跨表身份校验（identityToTableName）、
 * tag 规范化与去重写入。迁移与 Repository 不维护两套扫描逻辑。
 *
 * PRAGMA user_version 由 migration-runner 在事务成功提交后设置。本迁移不得直接设置。
 */

const { rebuildAllTx } = require('../../tag-index-repository')

const RESOURCE_TABLES = [
  'games', 'manga', 'audio', 'novel', 'video',
  'software', 'website', 'singleImage', 'other', 'videoFolder',
]

const RESOURCE_TAGS_COLUMNS = ['entityKind', 'resourceType', 'resourceId', 'tagDisplay', 'tagCanonical']
const SEARCH_INDEX_STATE_COLUMNS = ['key', 'value']
const REVISION_KEY = 'tag_index_revision'
const REVISION_VALUE = '1'

function tableExists(db, name) {
  return !!db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
  ).get(name)
}

function columnsOf(db, tableName) {
  return db.prepare(`PRAGMA table_info('${tableName}')`).all().map((c) => c.name)
}

function indexExists(db, name) {
  return !!db.prepare(
    "SELECT name FROM sqlite_master WHERE type='index' AND name=?"
  ).get(name)
}

module.exports = {
  version: 7,
  name: 'tag-search-index',

  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS resource_tags (
        entityKind   TEXT NOT NULL CHECK (entityKind IN ('resource','folder')),
        resourceType TEXT NOT NULL,
        resourceId   TEXT NOT NULL,
        tagDisplay   TEXT NOT NULL,
        tagCanonical TEXT NOT NULL,
        PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical)
      );

      CREATE INDEX IF NOT EXISTS idx_resource_tags_canonical
        ON resource_tags(tagCanonical);

      CREATE INDEX IF NOT EXISTS idx_resource_tags_entity
        ON resource_tags(entityKind, resourceType, resourceId);

      CREATE TABLE IF NOT EXISTS search_index_state (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `)

    // 幂等：rebuildAllTx 内部先 DELETE 再扫描重建 + 写入 revision
    const stats = rebuildAllTx(db, REVISION_VALUE)

    console.log(
      `[Migration 007] 回填 ${stats.indexedRows} 条 tag 索引行, ` +
      `跳过非法 tag ${stats.skippedInvalidTags} 项, ` +
      `跳过非法实体 ${stats.skippedInvalidEntities} 个`
    )
  },

  validate(db) {
    // 1. 新表存在
    for (const t of ['resource_tags', 'search_index_state']) {
      if (!tableExists(db, t)) throw new Error(`${t} table missing after migration`)
    }

    // 2. resource_tags 列完整
    const rtCols = columnsOf(db, 'resource_tags')
    for (const col of RESOURCE_TAGS_COLUMNS) {
      if (!rtCols.includes(col)) throw new Error(`resource_tags missing column: ${col}`)
    }

    // 3. search_index_state 列完整
    const ssCols = columnsOf(db, 'search_index_state')
    for (const col of SEARCH_INDEX_STATE_COLUMNS) {
      if (!ssCols.includes(col)) throw new Error(`search_index_state missing column: ${col}`)
    }

    // 4. 索引存在
    for (const idx of ['idx_resource_tags_canonical', 'idx_resource_tags_entity']) {
      if (!indexExists(db, idx)) throw new Error(`${idx} missing after migration`)
    }

    // 5. CHECK(entityKind IN ('resource','folder')) 存在（去除全部空白后比对）
    const rtSql = db.prepare(
      "SELECT sql FROM sqlite_master WHERE type='table' AND name='resource_tags'"
    ).get()
    const normSql = (rtSql.sql || '').replace(/\s+/g, '').toLowerCase()
    if (!normSql.includes("check(entitykindin('resource','folder'))")) {
      throw new Error('resource_tags missing CHECK(entityKind IN (...)) constraint')
    }

    // 6. DB 级强制：非法 entityKind 被拒绝
    let rejected = false
    try {
      db.prepare(
        `INSERT INTO resource_tags (entityKind, resourceType, resourceId, tagDisplay, tagCanonical)
         VALUES (?, ?, ?, ?, ?)`
      ).run('bogus', 'video', 'v_x', 'x', 'x')
    } catch (_) { rejected = true }
    if (!rejected) {
      try {
        db.prepare(
          `DELETE FROM resource_tags WHERE entityKind = 'bogus' AND resourceId = 'v_x'`
        ).run()
      } catch (_) {}
      throw new Error('CHECK(entityKind) constraint did not reject illegal entityKind')
    }

    // 7. revision 已写入
    const rev = db.prepare(
      `SELECT value FROM search_index_state WHERE key = ?`
    ).get(REVISION_KEY)
    if (!rev) throw new Error(`search_index_state missing ${REVISION_KEY}`)
    if (rev.value !== REVISION_VALUE) {
      throw new Error(`${REVISION_KEY} value mismatch: expected ${REVISION_VALUE}, got ${rev.value}`)
    }

    // 8. 既有 10 张资源表完好
    for (const t of RESOURCE_TABLES) {
      if (!tableExists(db, t)) throw new Error(`Resource table ${t} is missing after migration`)
    }
  },
}
