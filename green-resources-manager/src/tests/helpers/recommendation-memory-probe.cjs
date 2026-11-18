/**
 * 推荐引擎内存探针（Phase 18 Round 3 验收修复）
 *
 * 独立 Node 子进程（--expose-gc 启动）：
 *   1. 构造真实 10 万资源 + 50 万 Tag 行（:memory:，真实 recommendation-service）
 *   2. 构造完成 → global.gc() → 记录基线 heapUsed
 *   3. 真实推荐查询；在 availability 阶段（快照 + tagMap + 候选全驻留的峰值时刻）
 *      → global.gc() → 记录峰值 heapUsed
 *   4. 输出机器可解析 JSON：
 *      { ok, resourceCount, tagRowCount, baseHeapMB, peakHeapMB, diffMB }
 *
 * 用法：node --expose-gc src/tests/helpers/recommendation-memory-probe.cjs
 * 异常（无法 GC / 查询失败 / 构造失败）→ 输出 { ok: false, error } 并退出码 1。
 * 所有临时资源（:memory: 连接）在退出前关闭。
 */

'use strict'

const path = require('node:path')

const Database = require('better-sqlite3')
const { createRecommendationService } = require('../../../electron/services/recommendation-service')

const RT = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']
const NOW = Date.parse('2026-08-01T00:00:00Z')
const NOW_ISO = new Date(NOW).toISOString()
const RESOURCE_COUNT = 100000
const TAGS_PER_RESOURCE = 5

function build(db) {
  for (const t of RT) db.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE resource_folders (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE media_groups (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL, displayName TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT NOT NULL REFERENCES media_groups(id) ON DELETE CASCADE, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'gallery', sortOrder INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE resource_tags (entityKind TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, tagDisplay TEXT NOT NULL, tagCanonical TEXT NOT NULL, PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical))`)
  db.exec(`CREATE TABLE resource_activity (id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL, pageId TEXT NOT NULL, action TEXT NOT NULL, occurredAt TEXT NOT NULL)`)
  const insertRes = db.prepare(`INSERT INTO games (id,jsonData,timestamp,version) VALUES (?,?,?,?)`)
  const insertTag = db.prepare(`INSERT INTO resource_tags (entityKind,resourceType,resourceId,tagDisplay,tagCanonical) VALUES ('resource','games',?,?,?)`)
  let tagRows = 0
  db.transaction(() => {
    for (let i = 0; i < RESOURCE_COUNT; i++) {
      const id = `g${i}`
      const tags = Array.from({ length: TAGS_PER_RESOURCE }, (_, j) => `tag${i % 50}-${j}`)
      insertRes.run(id, JSON.stringify({
        resourceType: 'game', name: `游戏${i}`, tags,
        isFavorite: i % 10 === 0, addedDate: '2026-01-01',
        resourcePath: `D:\\games\\${id}.exe`,
        storageBinding: { version: 1, stableId: `guid-${i % 200}`, identitySource: 'volume-guid', identityReliable: true, relativePath: `games\\${id}.exe` },
      }), NOW_ISO, 1)
      for (let j = 0; j < TAGS_PER_RESOURCE; j++) {
        insertTag.run(id, `Tag${i % 50}-${j}`, `tag${i % 50}-${j}`)
        tagRows++
      }
    }
  })()
  return tagRows
}

function main() {
  let db = null
  try {
    if (typeof global.gc !== 'function') {
      console.log(JSON.stringify({ ok: false, error: 'global.gc unavailable (must run with --expose-gc)' }))
      process.exit(1)
    }
    db = new Database(':memory:')
    const tagRows = build(db)
    global.gc()
    const base = process.memoryUsage().heapUsed

    // 真实推荐查询；availability 阶段（快照+tagMap+候选全驻留）采样峰值
    let peak = 0
    const svc = createRecommendationService({
      acquireDb: () => db,
      availabilityResolver: {
        resolveAvailabilityBatchAsync: async (entities) => {
          global.gc()
          peak = process.memoryUsage().heapUsed
          const m = new Map()
          entities.forEach((_, i) => m.set(i, 'available'))
          return m
        },
      },
      nowFn: () => NOW,
    })
    return svc.query({ context: { kind: 'home' }, limit: 50 }).then((r) => {
      if (!r.ok) throw new Error(`query failed: ${r.code}`)
      const diff = peak - base
      const out = {
        ok: true,
        resourceCount: RESOURCE_COUNT,
        tagRowCount: tagRows,
        hits: r.data.hits.length,
        baseHeapMB: Number((base / 1048576).toFixed(1)),
        peakHeapMB: Number((peak / 1048576).toFixed(1)),
        diffMB: Number((diff / 1048576).toFixed(1)),
      }
      console.log(JSON.stringify(out))
      return out
    }).catch((err) => {
      console.log(JSON.stringify({ ok: false, error: String(err && err.message || err) }))
      process.exit(1)
    })
  } catch (err) {
    console.log(JSON.stringify({ ok: false, error: String(err && err.message || err) }))
    process.exit(1)
  } finally {
    if (db && db.open) { try { db.close() } catch (_) {} }
  }
}

main()
