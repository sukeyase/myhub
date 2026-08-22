/**
 * Phase 13 — 成员关系与身份校验（T5）/ 排序并发（T6）/ keyset 分页（T11）
 *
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

function openDb() {
  return new Database(dbPath)
}

/** 向白名单资源表插入一行（jsonData 携带内层 resourceType 身份） */
function insertResource(table: string, id: string, innerType: string) {
  const db = openDb()
  try {
    db.prepare(`INSERT OR REPLACE INTO "${table}" (id, jsonData, timestamp, version) VALUES (?, ?, NULL, NULL)`)
      .run(id, JSON.stringify({ id, resourceType: innerType, name: `res-${id}` }))
  } finally {
    db.close()
  }
}

function memberCount(categoryId: string): number {
  const db = openDb()
  try {
    return (db.prepare('SELECT COUNT(*) AS c FROM category_members WHERE categoryId=?').get(categoryId) as any).c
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
  repo.__setDbFactory(() => new Database(dbPath))
})

afterEach(() => {
  repo.__resetDbFactory()
  tmp.cleanup()
})

// ---------------------------------------------------------------------------
// T5: 成员关系与身份校验
// ---------------------------------------------------------------------------

describe('成员关系与身份校验 (T5)', () => {
  it('同一资源可加入多个自定义分类；重复加入幂等', () => {
    insertResource('games', 'g-1', 'game')
    const c1 = repo.createCategory({ displayName: '多分类1' }).data.category
    const c2 = repo.createCategory({ displayName: '多分类2' }).data.category
    const c3 = repo.createCategory({ displayName: '多分类3' }).data.category
    for (const c of [c1, c2, c3]) {
      const r = repo.addMembers({ categoryId: c.id, members: [{ resourceType: 'game', resourceId: 'g-1' }] })
      expect(r.ok).toBe(true)
      expect(r.data.addedCount).toBe(1)
    }
    const again = repo.addMembers({ categoryId: c1.id, members: [{ resourceType: 'games', resourceId: 'g-1' }] })
    expect(again.ok).toBe(true)
    expect(again.data.addedCount).toBe(0)
    expect(again.data.duplicateCount).toBe(1)

    const rev = repo.listCategoriesForResource({ resourceType: 'game', resourceId: 'g-1' })
    expect(rev.ok).toBe(true)
    expect(rev.data.categoryIds.sort()).toEqual([c1.id, c2.id, c3.id].sort())
  })

  it('批量 500 上限；501 → INVALID_INPUT', () => {
    const c = repo.createCategory({ displayName: '批量上限' }).data.category
    const members = Array.from({ length: 501 }, (_, i) => ({ resourceType: 'game', resourceId: `id-${i}` }))
    const r = repo.addMembers({ categoryId: c.id, members })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
  })

  it('批中一条 RESOURCE_NOT_FOUND → 整批回滚零写入', () => {
    insertResource('games', 'g-ok', 'game')
    const c = repo.createCategory({ displayName: '整批回滚' }).data.category
    const r = repo.addMembers({
      categoryId: c.id,
      members: [
        { resourceType: 'game', resourceId: 'g-ok' },
        { resourceType: 'game', resourceId: 'g-missing' },
      ],
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('RESOURCE_NOT_FOUND')
    expect(memberCount(c.id)).toBe(0)
  })

  it('audio/audioFolder 共表身份校验：伪造身份 → RESOURCE_TYPE_MISMATCH', () => {
    insertResource('audio', 'a-leaf', 'audio')
    insertResource('audio', 'a-folder', 'audioFolder')
    const c = repo.createCategory({ displayName: '音频身份' }).data.category

    // audioFolder 行按 audio 身份加入 → 拒绝
    const r1 = repo.addMembers({ categoryId: c.id, members: [{ resourceType: 'audio', resourceId: 'a-folder' }] })
    expect(r1.ok).toBe(false)
    expect(r1.code).toBe('RESOURCE_TYPE_MISMATCH')
    // audio 行按 audioFolder 身份加入 → 拒绝
    const r2 = repo.addMembers({ categoryId: c.id, members: [{ resourceType: 'audioFolder', resourceId: 'a-leaf' }] })
    expect(r2.ok).toBe(false)
    expect(r2.code).toBe('RESOURCE_TYPE_MISMATCH')
    // 身份一致 → 通过，且存规范身份
    expect(repo.addMembers({ categoryId: c.id, members: [{ resourceType: 'audio', resourceId: 'a-leaf' }] }).ok).toBe(true)
    expect(repo.addMembers({ categoryId: c.id, members: [{ resourceType: 'audioFolder', resourceId: 'a-folder' }] }).ok).toBe(true)
    const list = repo.listMembers({ categoryId: c.id })
    expect(list.data.items.map((i: any) => i.resourceType).sort()).toEqual(['audio', 'audioFolder'])
  })

  it('videoFolder 身份：animation 别名归一通过；按 video 身份 → RESOURCE_NOT_FOUND', () => {
    insertResource('videoFolder', 'vf-1', 'animation')
    const c = repo.createCategory({ displayName: '番剧身份' }).data.category
    const ok = repo.addMembers({ categoryId: c.id, members: [{ resourceType: 'animation', resourceId: 'vf-1' }] })
    expect(ok.ok).toBe(true)
    const list = repo.listMembers({ categoryId: c.id })
    expect(list.data.items[0].resourceType).toBe('videoFolder')
    // 'video' 身份查 video 表 → 无此 id
    const wrong = repo.addMembers({ categoryId: c.id, members: [{ resourceType: 'video', resourceId: 'vf-1' }] })
    expect(wrong.ok).toBe(false)
    expect(wrong.code).toBe('RESOURCE_NOT_FOUND')
  })

  it('系统分类成员写入 → CUSTOM_ONLY_OPERATION；未知类型 → INVALID_RESOURCE_TYPE', () => {
    insertResource('games', 'g-sys', 'game')
    const r1 = repo.addMembers({ categoryId: 'games', members: [{ resourceType: 'game', resourceId: 'g-sys' }] })
    expect(r1.ok).toBe(false)
    expect(r1.code).toBe('CUSTOM_ONLY_OPERATION')

    const c = repo.createCategory({ displayName: '类型白名单' }).data.category
    const r2 = repo.addMembers({ categoryId: c.id, members: [{ resourceType: 'bogus_type', resourceId: 'x' }] })
    expect(r2.ok).toBe(false)
    expect(r2.code).toBe('INVALID_RESOURCE_TYPE')
  })

  it('移除成员：missingCount 不报错；removeCount 正确', () => {
    insertResource('games', 'g-rm', 'game')
    const c = repo.createCategory({ displayName: '移除成员' }).data.category
    repo.addMembers({ categoryId: c.id, members: [{ resourceType: 'game', resourceId: 'g-rm' }] })
    const r = repo.removeMembers({
      categoryId: c.id,
      members: [
        { resourceType: 'game', resourceId: 'g-rm' },
        { resourceType: 'game', resourceId: 'never-there' },
      ],
    })
    expect(r.ok).toBe(true)
    expect(r.data.removedCount).toBe(1)
    expect(r.data.missingCount).toBe(1)
    expect(memberCount(c.id)).toBe(0)
    // 移除不删资源
    const db = openDb()
    try {
      expect(db.prepare('SELECT id FROM games WHERE id=?').get('g-rm')).toBeTruthy()
    } finally {
      db.close()
    }
  })
})

// ---------------------------------------------------------------------------
// T6: 排序与乐观并发
// ---------------------------------------------------------------------------

describe('排序与乐观并发 (T6)', () => {
  function currentOrderAndVersions() {
    const list = repo.listCategories().data.categories
    const orderedIds = list.map((c: any) => c.id)
    const expectedVersions: Record<string, number> = {}
    for (const c of list) expectedVersions[c.id] = c.version
    return { list, orderedIds, expectedVersions }
  }

  it('reorder 全集校验：缺 id / 多 id / 未知 id 均拒绝', () => {
    const { orderedIds, expectedVersions } = currentOrderAndVersions()
    const missing = repo.reorderCategories({ orderedIds: orderedIds.slice(1), expectedVersions })
    expect(missing.code).toBe('INVALID_INPUT')
    const extra = repo.reorderCategories({
      orderedIds: [...orderedIds, 'custom-1700000000000-deadbeef'],
      expectedVersions: { ...expectedVersions, 'custom-1700000000000-deadbeef': 1 },
    })
    expect(extra.code).toBe('INVALID_INPUT')
    const evil = repo.reorderCategories({
      orderedIds: [...orderedIds.slice(0, -1), 'test-game'],
      expectedVersions: { ...expectedVersions, 'test-game': 1 },
    })
    expect(evil.code).toBe('INVALID_INPUT')
  })

  it('expectedVersions 任一不符 → VERSION_CONFLICT 整体回滚', () => {
    const { orderedIds, expectedVersions } = currentOrderAndVersions()
    const reversed = [...orderedIds].reverse()
    const badVersions = { ...expectedVersions, [orderedIds[0]]: 42 }
    const r = repo.reorderCategories({ orderedIds: reversed, expectedVersions: badVersions })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('VERSION_CONFLICT')
    // 顺序未变
    const after = currentOrderAndVersions()
    expect(after.orderedIds).toEqual(orderedIds)
  })

  it('成功 reorder：顺序持久、全部 version+1', () => {
    const { orderedIds, expectedVersions } = currentOrderAndVersions()
    const reversed = [...orderedIds].reverse()
    const r = repo.reorderCategories({ orderedIds: reversed, expectedVersions })
    expect(r.ok).toBe(true)
    const after = currentOrderAndVersions()
    expect(after.orderedIds).toEqual(reversed)
    for (const c of after.list) {
      expect(c.version).toBe(expectedVersions[c.id] + 1)
    }
  })
})

// ---------------------------------------------------------------------------
// T11: 稳定 keyset 分页
// ---------------------------------------------------------------------------

describe('稳定 keyset 分页 (T11)', () => {
  /** 直插大量成员（绕过逐条校验以加速；资源行真实存在） */
  function seedManyMembers(categoryId: string, count: number) {
    const db = openDb()
    try {
      const insertRes = db.prepare('INSERT INTO games (id, jsonData, timestamp, version) VALUES (?, ?, NULL, NULL)')
      const insertMem = db.prepare('INSERT INTO category_members (categoryId, resourceType, resourceId, addedAt) VALUES (?, ?, ?, ?)')
      const tx = db.transaction(() => {
        for (let i = 0; i < count; i++) {
          const id = `g-${String(i).padStart(6, '0')}`
          insertRes.run(id, JSON.stringify({ id, resourceType: 'game' }))
          insertMem.run(categoryId, 'games', id, '2026-01-01T00:00:00.000Z')
        }
      })
      tx()
    } finally {
      db.close()
    }
  }

  function collectAllPages(categoryId: string, limit: number) {
    const seen: string[] = []
    let cursor: string | undefined
    let guard = 0
    for (;;) {
      const r = repo.listMembers({ categoryId, limit, ...(cursor ? { cursor } : {}) })
      expect(r.ok).toBe(true)
      for (const item of r.data.items) seen.push(`${item.resourceType}::${item.resourceId}`)
      if (r.data.nextCursor === null) break
      cursor = r.data.nextCursor
      guard++
      expect(guard).toBeLessThan(100) // 防死循环护栏
    }
    return seen
  }

  it('2001+ 成员逐页遍历：无丢失、无重复、total 正确', () => {
    const c = repo.createCategory({ displayName: '大分页' }).data.category
    seedManyMembers(c.id, 2001)
    const first = repo.listMembers({ categoryId: c.id, limit: 500 })
    expect(first.ok).toBe(true)
    expect(first.data.total).toBe(2001)
    expect(first.data.items.length).toBe(500)
    expect(first.data.nextCursor).not.toBeNull()

    const all = collectAllPages(c.id, 500)
    expect(all.length).toBe(2001)
    expect(new Set(all).size).toBe(2001)
  })

  it('limit 边界：0/501/非整数拒绝；1 与省略（默认 200）可用', () => {
    const c = repo.createCategory({ displayName: '分页边界' }).data.category
    seedManyMembers(c.id, 3)
    for (const bad of [0, 501, -1, 1.5]) {
      expect(repo.listMembers({ categoryId: c.id, limit: bad }).code).toBe('INVALID_INPUT')
    }
    const one = repo.listMembers({ categoryId: c.id, limit: 1 })
    expect(one.ok).toBe(true)
    expect(one.data.items.length).toBe(1)
    expect(one.data.limit).toBe(1)
    const dft = repo.listMembers({ categoryId: c.id })
    expect(dft.ok).toBe(true)
    expect(dft.data.limit).toBe(200)
  })

  it('非法 cursor → INVALID_INPUT', () => {
    const c = repo.createCategory({ displayName: '坏游标' }).data.category
    for (const bad of ['%%%not-base64%%%', Buffer.from('"just-a-string"').toString('base64'), Buffer.from('{"t":1,"i":2}').toString('base64')]) {
      const r = repo.listMembers({ categoryId: c.id, cursor: bad })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    }
  })

  it('遍历中途删除成员：后续页无重复、无假条目', () => {
    const c = repo.createCategory({ displayName: '并发删除' }).data.category
    seedManyMembers(c.id, 30)
    const page1 = repo.listMembers({ categoryId: c.id, limit: 10 })
    expect(page1.ok).toBe(true)
    // 删除第二页将要出现的一部分成员
    const db = openDb()
    try {
      db.prepare("DELETE FROM category_members WHERE categoryId=? AND resourceId IN ('g-000012','g-000013')").run(c.id)
    } finally {
      db.close()
    }
    const seen = new Set(page1.data.items.map((i: any) => i.resourceId))
    let cursor = page1.data.nextCursor
    while (cursor) {
      const r = repo.listMembers({ categoryId: c.id, limit: 10, cursor })
      expect(r.ok).toBe(true)
      for (const item of r.data.items) {
        expect(seen.has(item.resourceId)).toBe(false)
        seen.add(item.resourceId)
      }
      cursor = r.data.nextCursor
    }
    expect(seen.size).toBe(28)
    expect(seen.has('g-000012')).toBe(false)
  })

  it('整页孤儿仍推进游标（skippedOrphans 计数，无死循环）', () => {
    const c = repo.createCategory({ displayName: '孤儿页' }).data.category
    // 前 5 条成员的资源被删（孤儿），后 3 条正常
    const db = openDb()
    try {
      const insertMem = db.prepare('INSERT INTO category_members (categoryId, resourceType, resourceId, addedAt) VALUES (?, ?, ?, ?)')
      for (let i = 0; i < 5; i++) insertMem.run(c.id, 'games', `orphan-${i}`, '2026-01-01T00:00:00.000Z')
      const insertRes = db.prepare('INSERT INTO games (id, jsonData, timestamp, version) VALUES (?, ?, NULL, NULL)')
      for (let i = 0; i < 3; i++) {
        const id = `real-${i}`
        insertRes.run(id, JSON.stringify({ id, resourceType: 'game' }))
        insertMem.run(c.id, 'games', id, '2026-01-01T00:00:00.000Z')
      }
    } finally {
      db.close()
    }
    // 排序键下 'orphan-*' 在 'real-*' 之前 → 第一页（limit 5）全是孤儿
    const page1 = repo.listMembers({ categoryId: c.id, limit: 5 })
    expect(page1.ok).toBe(true)
    expect(page1.data.items.length).toBe(0)
    expect(page1.data.skippedOrphans).toBe(5)
    expect(page1.data.nextCursor).not.toBeNull() // 游标仍推进
    const page2 = repo.listMembers({ categoryId: c.id, limit: 5, cursor: page1.data.nextCursor })
    expect(page2.ok).toBe(true)
    expect(page2.data.items.map((i: any) => i.resourceId)).toEqual(['real-0', 'real-1', 'real-2'])
    expect(page2.data.nextCursor).toBeNull()
    // total = 原始行数（孤儿过滤前）
    expect(page1.data.total).toBe(8)
  })

  it('types 过滤 + 未知类型 INVALID_RESOURCE_TYPE', () => {
    insertResource('games', 'g-t', 'game')
    insertResource('novel', 'n-t', 'novel')
    const c = repo.createCategory({ displayName: '类型过滤' }).data.category
    repo.addMembers({
      categoryId: c.id,
      members: [
        { resourceType: 'game', resourceId: 'g-t' },
        { resourceType: 'novel', resourceId: 'n-t' },
      ],
    })
    const onlyGames = repo.listMembers({ categoryId: c.id, types: ['game'] })
    expect(onlyGames.ok).toBe(true)
    expect(onlyGames.data.total).toBe(1)
    expect(onlyGames.data.items[0].resourceId).toBe('g-t')
    const bad = repo.listMembers({ categoryId: c.id, types: ['bogus'] })
    expect(bad.code).toBe('INVALID_RESOURCE_TYPE')
  })
})
