// @vitest-environment node
/**
 * Round 5B-Fix 7 — 桌宠资源计数（getPetResourceCounts）真实 SQLite 集成测试。
 *
 * 使用真实 better-sqlite3 + :memory: 数据库，创建资源表（与 sqlite.js 相同的
 * id+jsonData 结构），真实插入多类资源后验证计数（不只 mock 返回值）：
 *   games → games；novels → novel；videos → video + videoFolder；
 *   images → manga + singleImage；audios → audio。
 *
 * 覆盖：
 *  - 各计数桶与 total 正确；
 *  - 页面别名不得成为表名（movie/animation/single-image 等在映射中归一，不直接查表）；
 *  - 数据库连接 finally close；
 *  - 测试环境缺工厂 → fail-closed（不打开真实 SaveData）；
 *  - 错误信息脱敏。
 * 全部使用 :memory: / 临时目录，不访问真实 SaveData / database.db。
 */
import { describe, it, expect, afterEach } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')
const { getPetResourceCounts, COUNT_BUCKET_TABLES } = require('../../electron/database/pet-resource-counts')

const RESOURCE_TABLES = ['games', 'manga', 'audio', 'novel', 'video', 'software', 'website', 'singleImage', 'other', 'videoFolder']

function makeMemoryDb() {
  const db = new Database(':memory:')
  for (const t of RESOURCE_TABLES) {
    db.exec(`CREATE TABLE IF NOT EXISTS "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  }
  function add(table: string, id: string) {
    db.prepare(`INSERT INTO "${table}" (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)`)
      .run(id, JSON.stringify({ id, resourceType: table, name: id }), new Date().toISOString(), '1')
  }
  return { db, add }
}

afterEach(() => { /* 内存库由 GC 回收 */ })

describe('Round 5B-Fix 7 — getPetResourceCounts 真实计数', () => {
  it('各计数桶与 total 正确（games/novels/videos/images/audios）', () => {
    const { db, add } = makeMemoryDb()
    // games: 3
    add('games', 'g1'); add('games', 'g2'); add('games', 'g3')
    // novels: 2
    add('novel', 'n1'); add('novel', 'n2')
    // videos: 2 video + 1 videoFolder（animation/番剧）→ 3
    add('video', 'v1'); add('video', 'v2'); add('videoFolder', 'vf1')
    // images: 2 manga + 1 singleImage → 3
    add('manga', 'm1'); add('manga', 'm2'); add('singleImage', 'si1')
    // audios: 2（audio + audioFolder 共表）
    add('audio', 'a1'); add('audio', 'a2')
    // software/website/other 不计入
    add('software', 'sw1'); add('website', 'w1'); add('other', 'o1')

    const r = getPetResourceCounts(() => db)
    expect(r.ok).toBe(true)
    expect(r.data).toEqual({ games: 3, novels: 2, videos: 3, images: 3, audios: 2, total: 13 })
  })

  it('页面别名不直接成为表名（movie/animation/single-image 归一映射）', () => {
    // COUNT_BUCKET_TABLES 只含白名单表名
    const bucketTables: string[][] = Object.values(COUNT_BUCKET_TABLES)
    for (const tables of bucketTables) {
      for (const t of tables) expect(RESOURCE_TABLES).toContain(t)
    }
    // movie（video 别名）→ video 表；animation（videoFolder 别名）→ videoFolder 表
    const { db, add } = makeMemoryDb()
    add('video', 'mv1') // movie 资源实际存 video 表
    add('videoFolder', 'an1') // animation 资源实际存 videoFolder 表
    const r = getPetResourceCounts(() => db)
    expect(r.ok).toBe(true)
    expect(r.data.videos).toBe(2)
  })

  it('数据库连接 finally close（close 后再次查询正常；无泄漏句柄断言 close 被调用）', () => {
    const { db, add } = makeMemoryDb()
    add('games', 'g1')
    let closed = false
    const wrapper = {
      prepare: (s: string) => db.prepare(s),
      close: () => { closed = true; db.close() },
    }
    const r = getPetResourceCounts(() => wrapper as never)
    expect(r.ok).toBe(true)
    expect(r.data.games).toBe(1)
    expect(closed).toBe(true)
  })

  it('表不存在（未初始化）→ 对应计数为 0', () => {
    const db = new Database(':memory:') // 无任何资源表
    const r = getPetResourceCounts(() => db)
    expect(r.ok).toBe(true)
    expect(r.data).toEqual({ games: 0, novels: 0, videos: 0, images: 0, audios: 0, total: 0 })
  })
})

describe('Round 5B-Fix 7 — 计数 fail-closed / 错误脱敏', () => {
  it('测试环境未注入工厂 → fail-closed（不打开真实 SaveData）', () => {
    const prevVitest = process.env.VITEST
    process.env.VITEST = 'true'
    try {
      const r = getPetResourceCounts(undefined as never)
      expect(r.ok).toBe(false)
      expect(r.code).toBe('PET_COUNT_DB_NOT_CONFIGURED')
      expect(JSON.stringify(r)).not.toMatch(/[A-Za-z]:[\\/]/)
    } finally {
      if (prevVitest === undefined) delete process.env.VITEST
      else process.env.VITEST = prevVitest
    }
  })

  it('工厂抛错（非 busy）→ 稳定脱敏错误（PET_COUNT_DATABASE_ERROR，不泄露内部异常）', () => {
    const r = getPetResourceCounts(() => { throw new Error('C:\\secret\\db.sqlite boom') })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('PET_COUNT_DATABASE_ERROR')
    expect(JSON.stringify(r)).not.toMatch(/[A-Za-z]:[\\/]/)
    expect(JSON.stringify(r)).not.toContain('secret')
    expect(JSON.stringify(r)).not.toContain('db.sqlite')
  })
})
