/**
 * Phase 14 — T-R3: applyMembers（category-members-apply 的 Repository 层，v3 §6.2）
 *
 * - 单连接单 IMMEDIATE 事务：任一分类/资源/允许集失败 → 所有分类全部增删回滚
 * - 纯 remove：不访问任何资源表、不要求资源存在、不解析 jsonData（清理孤儿残留）
 * - 含 add：每成员恰一次 assertMemberResolvable（不随分类数放大）
 * 全部使用临时文件数据库 + __setDbFactory 注入。禁止访问真实 SaveData。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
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

/** 10 个资源表名（纯 remove 零访问断言用） */
const RESOURCE_TABLE_NAMES = [
  'games', 'manga', 'audio', 'novel', 'video',
  'software', 'website', 'singleImage', 'other', 'videoFolder',
]

let tmp: TempDir
let dbPath: string
let sqlLog: string[]

function openDb() {
  return new Database(dbPath)
}

function insertResource(table: string, id: string, innerType: string) {
  const db = openDb()
  try {
    db.prepare(`INSERT OR REPLACE INTO "${table}" (id, jsonData, timestamp, version) VALUES (?, ?, NULL, NULL)`)
      .run(id, JSON.stringify({ id, resourceType: innerType, name: `res-${id}` }))
  } finally {
    db.close()
  }
}

function memberRows(categoryId: string): Array<{ resourceType: string; resourceId: string }> {
  const db = openDb()
  try {
    return db.prepare('SELECT resourceType, resourceId FROM category_members WHERE categoryId = ? ORDER BY resourceType, resourceId')
      .all(categoryId) as any
  } finally {
    db.close()
  }
}

function touchedResourceTables(log: string[]): string[] {
  return log.filter((q) => RESOURCE_TABLE_NAMES.some((t) => q.includes(`FROM "${t}"`) || q.includes(`INTO "${t}"`) || q.includes(`UPDATE "${t}"`)))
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
  vi.restoreAllMocks()
})

describe('applyMembers：跨分类原子成功路径 (T-R3)', () => {
  it('一次加入 3 个分类：总体计数与 byCategory 正确', () => {
    insertResource('games', 'g-1', 'game')
    const c1 = repo.createCategory({ displayName: '甲' }).data.category
    const c2 = repo.createCategory({ displayName: '乙' }).data.category
    const c3 = repo.createCategory({ displayName: '丙' }).data.category

    const r = repo.applyMembers({
      members: [{ resourceType: 'game', resourceId: 'g-1' }],
      addCategoryIds: [c1.id, c2.id, c3.id],
      removeCategoryIds: [],
    })
    expect(r.ok).toBe(true)
    expect(r.data.addedCount).toBe(3)
    expect(r.data.duplicateCount).toBe(0)
    expect(r.data.removedCount).toBe(0)
    expect(r.data.byCategory[c1.id]).toEqual({ op: 'add', added: 1, duplicates: 0 })
    expect(r.data.byCategory[c3.id]).toEqual({ op: 'add', added: 1, duplicates: 0 })
    expect(memberRows(c2.id).length).toBe(1)
  })

  it('同一事务同时 add + remove 原子生效；重复/缺失只计数不失败', () => {
    insertResource('games', 'g-1', 'game')
    const c1 = repo.createCategory({ displayName: '同刻甲' }).data.category
    const c2 = repo.createCategory({ displayName: '同刻乙' }).data.category
    repo.addMembers({ categoryId: c1.id, members: [{ resourceType: 'game', resourceId: 'g-1' }] })

    const r = repo.applyMembers({
      members: [{ resourceType: 'game', resourceId: 'g-1' }],
      addCategoryIds: [c2.id],
      removeCategoryIds: [c1.id],
    })
    expect(r.ok).toBe(true)
    expect(r.data.addedCount).toBe(1)
    expect(r.data.removedCount).toBe(1)
    expect(memberRows(c1.id).length).toBe(0)
    expect(memberRows(c2.id).length).toBe(1)

    // 重复 add + 缺失 remove：均计数、不报错
    const r2 = repo.applyMembers({
      members: [{ resourceType: 'game', resourceId: 'g-1' }],
      addCategoryIds: [c2.id],
      removeCategoryIds: [c1.id],
    })
    expect(r2.ok).toBe(true)
    expect(r2.data.duplicateCount).toBe(1)
    expect(r2.data.missingCount).toBe(1)
    expect(r2.data.byCategory[c2.id]).toEqual({ op: 'add', added: 0, duplicates: 1 })
    expect(r2.data.byCategory[c1.id]).toEqual({ op: 'remove', removed: 0, missing: 1 })
  })

  it('audio/audioFolder、videoFolder/animation 一致性沿用 assertMemberResolvable', () => {
    insertResource('audio', 'af-1', 'audioFolder')
    insertResource('videoFolder', 'vf-1', 'animation')
    const c1 = repo.createCategory({ displayName: '共表' }).data.category
    // 伪造身份：audio 表内 audioFolder 行按 audio 身份 → 拒绝且零写入
    const bad = repo.applyMembers({
      members: [{ resourceType: 'audio', resourceId: 'af-1' }],
      addCategoryIds: [c1.id],
      removeCategoryIds: [],
    })
    expect(bad.ok).toBe(false)
    expect(bad.code).toBe('RESOURCE_TYPE_MISMATCH')
    expect(memberRows(c1.id).length).toBe(0)
    // 正确身份 + 别名归一 → 成功
    const good = repo.applyMembers({
      members: [
        { resourceType: 'audioFolder', resourceId: 'af-1' },
        { resourceType: 'animation', resourceId: 'vf-1' },
      ],
      addCategoryIds: [c1.id],
      removeCategoryIds: [],
    })
    expect(good.ok).toBe(true)
    expect(memberRows(c1.id)).toEqual([
      { resourceType: 'audioFolder', resourceId: 'af-1' },
      { resourceType: 'videoFolder', resourceId: 'vf-1' },
    ])
  })

  it('含 add 时每成员恰一次资源查询（不随分类数放大）', () => {
    insertResource('games', 'g-1', 'game')
    insertResource('games', 'g-2', 'game')
    const cats = [1, 2, 3, 4].map((i) => repo.createCategory({ displayName: `放大${i}` }).data.category)
    sqlLog = []
    const r = repo.applyMembers({
      members: [
        { resourceType: 'game', resourceId: 'g-1' },
        { resourceType: 'game', resourceId: 'g-2' },
      ],
      addCategoryIds: cats.map((c: any) => c.id),
      removeCategoryIds: [],
    })
    expect(r.ok).toBe(true)
    // assertMemberResolvable 的 SELECT jsonData FROM "games" 语句 prepare 一次即可复用，
    // 实际执行次数不可经 prepare 计数直接观察 —— 以"prepare 的 games 查询语句数不随分类数放大"锁死
    const gamesSelects = sqlLog.filter((q) => q.includes('SELECT jsonData FROM "games"'))
    expect(gamesSelects.length).toBeLessThanOrEqual(2) // 每成员至多 1 次 prepare（2 成员），与 4 个分类无关
  })
})

describe('applyMembers：原子回滚 (T-R3)', () => {
  it('第 2 个分类不存在 → CATEGORY_NOT_FOUND，第 1 个分类零写入', () => {
    insertResource('games', 'g-1', 'game')
    const c1 = repo.createCategory({ displayName: '回滚甲' }).data.category
    const r = repo.applyMembers({
      members: [{ resourceType: 'game', resourceId: 'g-1' }],
      addCategoryIds: [c1.id, 'custom-1234567890-deadbeef'],
      removeCategoryIds: [],
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('CATEGORY_NOT_FOUND')
    expect(memberRows(c1.id).length).toBe(0)
  })

  it('第 2 个为系统分类 → CUSTOM_ONLY_OPERATION，全部回滚', () => {
    insertResource('games', 'g-1', 'game')
    const c1 = repo.createCategory({ displayName: '回滚乙' }).data.category
    const r = repo.applyMembers({
      members: [{ resourceType: 'game', resourceId: 'g-1' }],
      addCategoryIds: [c1.id, 'games'],
      removeCategoryIds: [],
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('CUSTOM_ONLY_OPERATION')
    expect(memberRows(c1.id).length).toBe(0)
  })

  it('第 2 个分类 allowedResourceTypes 不允许该资源 → RESOURCE_TYPE_NOT_ALLOWED，全部回滚', () => {
    insertResource('audio', 'a-1', 'audio')
    const c1 = repo.createCategory({ displayName: '回滚丙' }).data.category
    const c2 = repo.createCategory({ displayName: '仅游戏', allowedResourceTypes: ['game'] }).data.category
    const r = repo.applyMembers({
      members: [{ resourceType: 'audio', resourceId: 'a-1' }],
      addCategoryIds: [c1.id, c2.id],
      removeCategoryIds: [],
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('RESOURCE_TYPE_NOT_ALLOWED')
    expect(memberRows(c1.id).length).toBe(0) // c1 本可接受，但整体回滚
    expect(memberRows(c2.id).length).toBe(0)
  })

  it('批中最后一个资源不存在（含 add）→ 所有分类零写入', () => {
    insertResource('games', 'g-1', 'game')
    const c1 = repo.createCategory({ displayName: '回滚丁' }).data.category
    const c2 = repo.createCategory({ displayName: '回滚戊' }).data.category
    const r = repo.applyMembers({
      members: [
        { resourceType: 'game', resourceId: 'g-1' },
        { resourceType: 'game', resourceId: 'not-exist' },
      ],
      addCategoryIds: [c1.id, c2.id],
      removeCategoryIds: [],
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('RESOURCE_NOT_FOUND')
    expect(memberRows(c1.id).length).toBe(0)
    expect(memberRows(c2.id).length).toBe(0)
  })

  it('add+remove 混合且资源不存在 → 全部回滚，remove 目标关系原样保留', () => {
    insertResource('games', 'g-1', 'game')
    const c1 = repo.createCategory({ displayName: '混合甲' }).data.category
    const c2 = repo.createCategory({ displayName: '混合乙' }).data.category
    repo.addMembers({ categoryId: c2.id, members: [{ resourceType: 'game', resourceId: 'g-1' }] })
    const db = openDb()
    try { db.prepare("DELETE FROM games WHERE id = 'g-1'").run() } finally { db.close() }

    const r = repo.applyMembers({
      members: [{ resourceType: 'game', resourceId: 'g-1' }],
      addCategoryIds: [c1.id],
      removeCategoryIds: [c2.id],
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('RESOURCE_NOT_FOUND')
    expect(memberRows(c2.id).length).toBe(1) // remove 目标关系保留
    expect(memberRows(c1.id).length).toBe(0)
  })
})

describe('applyMembers：纯 remove 语义（v3 修订） (T-R3)', () => {
  it('资源已从资源表删除但关系仍在 → 纯 remove 成功清理', () => {
    insertResource('games', 'g-orphan', 'game')
    const c1 = repo.createCategory({ displayName: '孤儿甲' }).data.category
    repo.addMembers({ categoryId: c1.id, members: [{ resourceType: 'game', resourceId: 'g-orphan' }] })
    const db = openDb()
    try { db.prepare("DELETE FROM games WHERE id = 'g-orphan'").run() } finally { db.close() }

    const r = repo.applyMembers({
      members: [{ resourceType: 'game', resourceId: 'g-orphan' }],
      addCategoryIds: [],
      removeCategoryIds: [c1.id],
    })
    expect(r.ok).toBe(true)
    expect(r.data.removedCount).toBe(1)
    expect(memberRows(c1.id).length).toBe(0)
  })

  it('jsonData 损坏行 → 纯 remove 成功（不解析 jsonData）', () => {
    insertResource('games', 'g-bad', 'game')
    const c1 = repo.createCategory({ displayName: '孤儿乙' }).data.category
    repo.addMembers({ categoryId: c1.id, members: [{ resourceType: 'game', resourceId: 'g-bad' }] })
    const db = openDb()
    try { db.prepare("UPDATE games SET jsonData = '{corrupt!!' WHERE id = 'g-bad'").run() } finally { db.close() }

    const r = repo.applyMembers({
      members: [{ resourceType: 'games', resourceId: 'g-bad' }], // 别名归一后删除
      addCategoryIds: [],
      removeCategoryIds: [c1.id],
    })
    expect(r.ok).toBe(true)
    expect(r.data.removedCount).toBe(1)
  })

  it('同一孤儿成员用于 add → RESOURCE_NOT_FOUND 全回滚', () => {
    const c1 = repo.createCategory({ displayName: '孤儿丙' }).data.category
    const r = repo.applyMembers({
      members: [{ resourceType: 'game', resourceId: 'never-existed' }],
      addCategoryIds: [c1.id],
      removeCategoryIds: [],
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('RESOURCE_NOT_FOUND')
    expect(memberRows(c1.id).length).toBe(0)
  })

  it('prepare/query spy：纯 remove 对任何资源表零访问', () => {
    insertResource('games', 'g-1', 'game')
    const c1 = repo.createCategory({ displayName: '零访问' }).data.category
    repo.addMembers({ categoryId: c1.id, members: [{ resourceType: 'game', resourceId: 'g-1' }] })

    sqlLog = []
    const r = repo.applyMembers({
      members: [
        { resourceType: 'game', resourceId: 'g-1' },
        { resourceType: 'audioFolder', resourceId: 'whatever' },
      ],
      addCategoryIds: [],
      removeCategoryIds: [c1.id],
    })
    expect(r.ok).toBe(true)
    expect(touchedResourceTables(sqlLog)).toEqual([]) // 0 次资源表查询/成员
  })
})

describe('applyMembers：入参校验（不触库） (T-R3)', () => {
  it('重复 categoryId / add-remove 交集 / 空操作 / 超限 / 501 成员 / 非法身份 → INVALID_*', () => {
    const c1 = 'custom-1234567890-deadbeef'
    const member = { resourceType: 'game', resourceId: 'g-1' }
    sqlLog = []
    expect(repo.applyMembers({ members: [member], addCategoryIds: [c1, c1], removeCategoryIds: [] }).code).toBe('INVALID_INPUT')
    expect(repo.applyMembers({ members: [member], addCategoryIds: [c1], removeCategoryIds: [c1] }).code).toBe('INVALID_INPUT')
    expect(repo.applyMembers({ members: [member], addCategoryIds: [], removeCategoryIds: [] }).code).toBe('INVALID_INPUT')
    expect(repo.applyMembers({ members: [member], addCategoryIds: ['test-game'], removeCategoryIds: [] }).code).toBe('INVALID_INPUT')
    const manyCats = Array.from({ length: 33 }, (_, i) => `custom-123456789${i % 10}-${String(i).padStart(2, '0')}adbeef`)
    expect(repo.applyMembers({ members: [member], addCategoryIds: manyCats, removeCategoryIds: [] }).code).toBe('INVALID_INPUT')
    expect(repo.applyMembers({
      members: Array.from({ length: 501 }, (_, i) => ({ resourceType: 'game', resourceId: `m-${i}` })),
      addCategoryIds: [c1], removeCategoryIds: [],
    }).code).toBe('INVALID_INPUT')
    expect(repo.applyMembers({ members: [{ resourceType: 'bogus', resourceId: 'x' }], addCategoryIds: [c1], removeCategoryIds: [] }).code).toBe('INVALID_RESOURCE_TYPE')
    expect(repo.applyMembers({ members: [], addCategoryIds: [c1], removeCategoryIds: [] }).code).toBe('INVALID_INPUT')
    expect(repo.applyMembers(null).code).toBe('INVALID_INPUT')
    expect(sqlLog.length).toBe(0) // 全部在触库前拒绝
  })

  it('APPLY_CATEGORY_IDS_MAX 常量导出且为 32', () => {
    expect(repo.APPLY_CATEGORY_IDS_MAX).toBe(32)
  })

  it('SQLITE_BUSY / 注入异常 → 脱敏（DATABASE_BUSY / DATABASE_ERROR，固定文案）', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    repo.__setDbFactory(() => {
      const e: any = new Error('database is locked /secret/x.db')
      e.code = 'SQLITE_BUSY'
      throw e
    })
    const busy = repo.applyMembers({
      members: [{ resourceType: 'game', resourceId: 'g' }],
      addCategoryIds: ['custom-1234567890-deadbeef'], removeCategoryIds: [],
    })
    expect(busy.code).toBe('DATABASE_BUSY')
    expect(busy.message).toBe('数据库忙，请稍后重试')
    const logged = errSpy.mock.calls.map((c) => c.join(' ')).join('\n')
    expect(logged).not.toContain('secret')
  })
})
