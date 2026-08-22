/**
 * Phase 14 — T-R2: listMembersHydrated（category-members-hydrate 的 Repository 层）
 *
 * - 分页/游标/total 语义与 listMembers 逐字一致（共享 keyset 扫描）
 * - 每页按白名单表分组、每表恰一次参数化 IN 批查（零 N+1，prepare spy 锁死）
 * - 孤儿（资源缺失 / JSON 损坏 / 身份不符——audio/audioFolder 共表边界）跳过且游标推进
 * 全部使用临时文件数据库 + __setDbFactory 注入。禁止访问真实 SaveData。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import * as path from 'node:path'
import Database from 'better-sqlite3'
import { createTempDir, type TempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const { runMigrations } = require('../../electron/database/migrations/migration-runner')
const repo = require('../../electron/database/category-repository')

const v1 = require('../../electron/database/migrations/migrations/001-initial-baseline')
const v2 = require('../../electron/database/migrations/migrations/002-resource-activity')
const v3 = require('../../electron/database/migrations/migrations/003-resource-folders')
const v4 = require('../../electron/database/migrations/migrations/004-category-registry')

let tmp: TempDir
let dbPath: string
let sqlLog: string[]

function openDb() {
  return new Database(dbPath)
}

function insertResource(table: string, id: string, innerType: string, extra: Record<string, unknown> = {}) {
  const db = openDb()
  try {
    db.prepare(`INSERT OR REPLACE INTO "${table}" (id, jsonData, timestamp, version) VALUES (?, ?, NULL, NULL)`)
      .run(id, JSON.stringify({ id, resourceType: innerType, name: `res-${id}`, ...extra }))
  } finally {
    db.close()
  }
}

beforeEach(async () => {
  tmp = createTempDir()
  dbPath = path.join(tmp.path, 'test.db')
  const db = new Database(dbPath)
  const result = await runMigrations(db, { migrations: [v1, v2, v3, v4], backupDir: tmp.mkdir('backups') })
  expect(result.ok).toBe(true)
  db.close()
  sqlLog = []
  repo.__setDbFactory(() => {
    const conn: any = new Database(dbPath)
    const orig = conn.prepare.bind(conn)
    conn.prepare = (sql: string) => {
      sqlLog.push(sql)
      return orig(sql)
    }
    return conn
  })
})

afterEach(() => {
  repo.__resetDbFactory()
  tmp.cleanup()
})

function seedCategoryWithMembers(name: string, members: Array<{ resourceType: string; resourceId: string }>) {
  const cat = repo.createCategory({ displayName: name }).data.category
  if (members.length > 0) {
    const r = repo.addMembers({ categoryId: cat.id, members })
    expect(r.ok).toBe(true)
  }
  return cat
}

describe('listMembersHydrated (T-R2)', () => {
  it('水合行携带已解析 jsonData；total 与 listMembers 一致；游标可互换续页', () => {
    insertResource('games', 'g-1', 'game')
    insertResource('games', 'g-2', 'game')
    insertResource('novel', 'n-1', 'novel')
    const cat = seedCategoryWithMembers('水合甲', [
      { resourceType: 'game', resourceId: 'g-1' },
      { resourceType: 'game', resourceId: 'g-2' },
      { resourceType: 'novel', resourceId: 'n-1' },
    ])

    const hydrated = repo.listMembersHydrated({ categoryId: cat.id })
    expect(hydrated.ok).toBe(true)
    expect(hydrated.data.items.length).toBe(3)
    for (const item of hydrated.data.items) {
      expect(item.jsonData).toBeTypeOf('object')
      expect(item.jsonData.id).toBe(item.resourceId)
      expect(typeof item.addedAt).toBe('string')
    }
    const plain = repo.listMembers({ categoryId: cat.id })
    expect(hydrated.data.total).toBe(plain.data.total)
    expect(hydrated.data.nextCursor).toBe(plain.data.nextCursor)

    // 游标互换：hydrate 第一页的 nextCursor 喂给 listMembers 可继续
    const h1 = repo.listMembersHydrated({ categoryId: cat.id, limit: 1 })
    expect(h1.data.nextCursor).not.toBeNull()
    const l2 = repo.listMembers({ categoryId: cat.id, limit: 1, cursor: h1.data.nextCursor })
    expect(l2.ok).toBe(true)
    expect(l2.data.items.length).toBe(1)
  })

  it('孤儿三态（资源缺失 / JSON 损坏 / 身份不符）跳过且计入 skippedOrphans，游标仍推进', () => {
    insertResource('games', 'g-ok', 'game')
    insertResource('games', 'g-del', 'game')
    insertResource('games', 'g-bad', 'game')
    const cat = seedCategoryWithMembers('水合乙', [
      { resourceType: 'game', resourceId: 'g-bad' },
      { resourceType: 'game', resourceId: 'g-del' },
      { resourceType: 'game', resourceId: 'g-ok' },
    ])
    const db = openDb()
    try {
      db.prepare("DELETE FROM games WHERE id = 'g-del'").run()
      db.prepare("UPDATE games SET jsonData = '{corrupt' WHERE id = 'g-bad'").run()
    } finally {
      db.close()
    }

    const result = repo.listMembersHydrated({ categoryId: cat.id })
    expect(result.ok).toBe(true)
    expect(result.data.items.map((i: any) => i.resourceId)).toEqual(['g-ok'])
    expect(result.data.skippedOrphans).toBe(2)
    expect(result.data.total).toBe(3) // 原始行数

    // 整页孤儿：limit=2 恰好覆盖 g-bad/g-del（主键序 resourceId ASC）→ items 空但 nextCursor 前进
    const page1 = repo.listMembersHydrated({ categoryId: cat.id, limit: 2 })
    expect(page1.data.items.length).toBe(0)
    expect(page1.data.skippedOrphans).toBe(2)
    expect(page1.data.nextCursor).not.toBeNull()
    const page2 = repo.listMembersHydrated({ categoryId: cat.id, limit: 2, cursor: page1.data.nextCursor })
    expect(page2.data.items.map((i: any) => i.resourceId)).toEqual(['g-ok'])
    expect(page2.data.nextCursor).toBeNull()
  })

  it('audio 表 audioFolder 行按 audio 过滤不出现；反向同理（身份终验）', () => {
    insertResource('audio', 'a-1', 'audio')
    insertResource('audio', 'af-1', 'audioFolder')
    const cat = seedCategoryWithMembers('水合丙', [
      { resourceType: 'audio', resourceId: 'a-1' },
      { resourceType: 'audioFolder', resourceId: 'af-1' },
    ])
    // 库内伪造：把 af-1 的真实身份改为 audioFolder 后成员身份 audio 的行必须被跳过
    const db = openDb()
    try {
      // 直接向 category_members 注入身份不符的行（绕过 addMembers 校验，模拟历史/异常数据）
      db.prepare('INSERT INTO category_members (categoryId, resourceType, resourceId, addedAt) VALUES (?, ?, ?, ?)')
        .run(cat.id, 'audio', 'af-1', '2026-01-01T00:00:00.000Z')
    } finally {
      db.close()
    }
    const result = repo.listMembersHydrated({ categoryId: cat.id })
    expect(result.ok).toBe(true)
    const keys = result.data.items.map((i: any) => `${i.resourceType}::${i.resourceId}`)
    expect(keys).toContain('audio::a-1')
    expect(keys).toContain('audioFolder::af-1')
    expect(keys).not.toContain('audio::af-1') // 身份不符 → 孤儿
    expect(result.data.skippedOrphans).toBe(1)
  })

  it('videoFolder 经 animation 别名加入的行正确水合', () => {
    insertResource('videoFolder', 'vf-1', 'animation')
    const cat = seedCategoryWithMembers('水合丁', [
      { resourceType: 'animation', resourceId: 'vf-1' },
    ])
    const result = repo.listMembersHydrated({ categoryId: cat.id })
    expect(result.data.items.length).toBe(1)
    expect(result.data.items[0].resourceType).toBe('videoFolder')
    expect(result.data.items[0].jsonData.resourceType).toBe('animation')
  })

  it('601 行 × limit=200 逐页遍历：无丢失、无重复；单页对 games 表恰一次 IN 查询（零 N+1）', () => {
    const members: Array<{ resourceType: string; resourceId: string }> = []
    const db = openDb()
    try {
      const insert = db.prepare('INSERT OR REPLACE INTO games (id, jsonData, timestamp, version) VALUES (?, ?, NULL, NULL)')
      const tx = db.transaction(() => {
        for (let i = 0; i < 601; i++) {
          const id = `bulk-${String(i).padStart(4, '0')}`
          insert.run(id, JSON.stringify({ id, resourceType: 'game', name: id }))
          members.push({ resourceType: 'game', resourceId: id })
        }
      })
      tx()
    } finally {
      db.close()
    }
    const cat = repo.createCategory({ displayName: '水合大批' }).data.category
    // 分两批加入（批量上限 500）
    expect(repo.addMembers({ categoryId: cat.id, members: members.slice(0, 500) }).ok).toBe(true)
    expect(repo.addMembers({ categoryId: cat.id, members: members.slice(500) }).ok).toBe(true)

    sqlLog = []
    const seen: string[] = []
    let cursor: string | null = null
    let pages = 0
    for (let guard = 0; guard < 10; guard++) {
      const page = repo.listMembersHydrated({ categoryId: cat.id, limit: 200, cursor: cursor || undefined })
      expect(page.ok).toBe(true)
      seen.push(...page.data.items.map((i: any) => i.resourceId))
      pages++
      cursor = page.data.nextCursor
      if (!cursor) break
    }
    expect(pages).toBe(4) // 200+200+200+1
    expect(seen.length).toBe(601)
    expect(new Set(seen).size).toBe(601)

    // 零 N+1：每次调用对 games 表恰一次 IN 批查 → 4 页共 4 次
    const gamesInQueries = sqlLog.filter((q) => q.includes('FROM "games"') && q.includes('IN ('))
    expect(gamesInQueries.length).toBe(4)
    // 且不存在逐行 SELECT 1 探测
    const probeQueries = sqlLog.filter((q) => q.includes('SELECT 1 AS x FROM "games"'))
    expect(probeQueries.length).toBe(0)
  })

  it('入参校验与 listMembers 同口径：非法 limit/cursor/遗留 id → INVALID_INPUT 不触库', () => {
    sqlLog = []
    expect(repo.listMembersHydrated({ categoryId: 'test-game' }).code).toBe('INVALID_INPUT')
    expect(repo.listMembersHydrated({ categoryId: 'games_page' }).code).toBe('INVALID_INPUT')
    expect(repo.listMembersHydrated({ categoryId: 'games', limit: 0 }).code).toBe('INVALID_INPUT')
    expect(repo.listMembersHydrated({ categoryId: 'games', limit: 501 }).code).toBe('INVALID_INPUT')
    expect(repo.listMembersHydrated({ categoryId: 'games', cursor: '@@not-base64@@' }).code).toBe('INVALID_INPUT')
    expect(repo.listMembersHydrated({ categoryId: 'games', types: ['bogus'] }).code).toBe('INVALID_RESOURCE_TYPE')
    expect(sqlLog.length).toBe(0) // 全部在触库前拒绝
    expect(repo.listMembersHydrated({ categoryId: 'custom-1234567890-deadbeef' }).code).toBe('CATEGORY_NOT_FOUND')
  })
})
