/**
 * Tag 批量解析器（Phase 18 Round 1 §10）
 *
 * 一次 SQL 全量加载 resource_tags，按 '<entityKind>::<resourceType>::<resourceId>'
 * 分组，供全局搜索与推荐引擎共用（零 N+1）。
 *
 * 语义与逐条 resolveTagEntries 完全一致：
 *  - resource_tags 表存在 → 表为权威来源；表存在但实体 0 行 → 空数组（不回退 jsonData.tags）
 *  - resource_tags 表不存在 → canonicalizeTag 兼容回退（非字符串/控制字符/超长跳过，
 *    NFC、全角→半角、ASCII 小写；同 canonical 去重保留首个原始串作为 tagDisplay）
 *  - 只返回请求实体的 Tag；resource_tags 中的孤儿行（无对应请求实体）一律丢弃
 *  - resource 与 folder 身份严格分开（entityKind 参与 key）
 *  - 返回条目按 tagCanonical 确定性排序，不依赖数据库未声明的行顺序
 */

const { canonicalizeTag } = require('./tag-normalization')

/**
 * @param {import('better-sqlite3').Database} db
 * @param {Array<{entityKind: string, resourceType: string, resourceId: string, rawTags?: unknown[]}>} entities
 * @returns {Map<string, Array<{tagCanonical: string, tagDisplay: string}>>}
 *          键 = '<entityKind>::<resourceType>::<resourceId>'
 */
function resolveTagEntriesBatch(db, entities) {
  const requested = []
  const requestedKeys = new Set()
  if (Array.isArray(entities)) {
    for (const e of entities) {
      if (!e || typeof e.entityKind !== 'string' || typeof e.resourceType !== 'string' || typeof e.resourceId !== 'string') continue
      const key = entityKeyOf(e.entityKind, e.resourceType, e.resourceId)
      if (requestedKeys.has(key)) continue
      requestedKeys.add(key)
      requested.push(e)
    }
  }

  const result = new Map()

  // 无请求实体：不触碰 resource_tags（零 SQL）
  if (requested.length === 0) return result

  if (tableExists(db, 'resource_tags')) {
    // 一次全量 SELECT（权威路径）
    const rows = db.prepare(
      'SELECT entityKind, resourceType, resourceId, tagCanonical, tagDisplay FROM resource_tags'
    ).all()

    const byKey = new Map()
    for (const row of rows) {
      const key = entityKeyOf(row.entityKind, row.resourceType, row.resourceId)
      // 只保留请求实体的行；孤儿索引行丢弃
      if (!requestedKeys.has(key)) continue
      if (!byKey.has(key)) byKey.set(key, [])
      byKey.get(key).push({ tagCanonical: row.tagCanonical, tagDisplay: row.tagDisplay })
    }

    for (const e of requested) {
      const key = entityKeyOf(e.entityKind, e.resourceType, e.resourceId)
      // 表存在但实体 0 行 → 空数组（权威语义，不回退 rawTags）
      const entries = sortByCanonical(byKey.get(key) || [])
      result.set(key, entries)
    }
    return result
  }

  // 表不存在 → 兼容回退（与既有逐条规则一致）
  for (const e of requested) {
    const key = entityKeyOf(e.entityKind, e.resourceType, e.resourceId)
    const entries = []
    const seen = new Set()
    if (Array.isArray(e.rawTags)) {
      for (const t of e.rawTags) {
        if (typeof t !== 'string') continue
        const c = canonicalizeTag(t)
        if (!c || seen.has(c.tagCanonical)) continue
        seen.add(c.tagCanonical)
        entries.push({ tagCanonical: c.tagCanonical, tagDisplay: t })
      }
    }
    result.set(key, sortByCanonical(entries))
  }
  return result
}

/** '<entityKind>::<resourceType>::<resourceId>' */
function entityKeyOf(entityKind, resourceType, resourceId) {
  return `${entityKind}::${resourceType}::${resourceId}`
}

function tableExists(db, name) {
  return !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name)
}

/** 确定性排序：按 tagCanonical 升序（同 canonical 重复行保留首个出现） */
function sortByCanonical(entries) {
  const out = []
  const seen = new Set()
  for (const e of entries) {
    if (seen.has(e.tagCanonical)) continue
    seen.add(e.tagCanonical)
    out.push(e)
  }
  out.sort((a, b) => (a.tagCanonical < b.tagCanonical ? -1 : a.tagCanonical > b.tagCanonical ? 1 : 0))
  return out
}

module.exports = { resolveTagEntriesBatch, entityKeyOf }
