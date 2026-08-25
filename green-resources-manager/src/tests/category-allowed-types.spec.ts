/**
 * Phase 14 — T-R4: allowedResourceTypes 服务端硬约束（v3 §3.5，fail-closed）
 *
 * - [] = 不限；非空 = 仅允许规范身份（addMembers 与 applyMembers 双入口）
 * - parseAllowedResourceTypesStrict：损坏/非数组/非法元素/未知身份/超限 →
 *   DATABASE_ERROR、零写入、日志脱敏（禁止复用 rowToRecord 显示层容错）
 * - categoryUpdate 收窄冲突 → CATEGORY_MEMBERS_TYPE_CONFLICT（同事务、零删除）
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

let tmp: TempDir
let dbPath: string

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

/** 直接向库写入（可能损坏的）allowedResourceTypes 原始文本 */
function setRawAllowedTypes(categoryId: string, raw: string) {
  const db = openDb()
  try {
    db.prepare('UPDATE categories SET allowedResourceTypes = ? WHERE id = ?').run(raw, categoryId)
  } finally {
    db.close()
  }
}

function memberCount(categoryId: string): number {
  const db = openDb()
  try {
    return (db.prepare('SELECT COUNT(*) AS c FROM category_members WHERE categoryId = ?').get(categoryId) as any).c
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
  vi.restoreAllMocks()
})

describe('允许集硬约束：写入路径 (T-R4)', () => {
  it('合法 [] = 不限：任意白名单身份均可加入', () => {
    insertResource('games', 'g-1', 'game')
    insertResource('audio', 'af-1', 'audioFolder')
    const cat = repo.createCategory({ displayName: '不限' }).data.category
    expect(cat.allowedResourceTypes).toEqual([])
    const r = repo.addMembers({ categoryId: cat.id, members: [
      { resourceType: 'game', resourceId: 'g-1' },
      { resourceType: 'audioFolder', resourceId: 'af-1' },
    ] })
    expect(r.ok).toBe(true)
    expect(r.data.addedCount).toBe(2)
  })

  it('非空允许集：命中身份加入成功；不允许 → RESOURCE_TYPE_NOT_ALLOWED（addMembers 与 applyMembers 双入口）', () => {
    insertResource('games', 'g-1', 'game')
    insertResource('audio', 'a-1', 'audio')
    const cat = repo.createCategory({ displayName: '仅游戏', allowedResourceTypes: ['game'] }).data.category
    expect(cat.allowedResourceTypes).toEqual(['games'])

    expect(repo.addMembers({ categoryId: cat.id, members: [{ resourceType: 'games', resourceId: 'g-1' }] }).ok).toBe(true)

    const denied = repo.addMembers({ categoryId: cat.id, members: [{ resourceType: 'audio', resourceId: 'a-1' }] })
    expect(denied.ok).toBe(false)
    expect(denied.code).toBe('RESOURCE_TYPE_NOT_ALLOWED')
    expect(denied.message).toBe('该分类不允许此资源类型')

    const deniedApply = repo.applyMembers({
      members: [{ resourceType: 'audio', resourceId: 'a-1' }],
      addCategoryIds: [cat.id], removeCategoryIds: [],
    })
    expect(deniedApply.ok).toBe(false)
    expect(deniedApply.code).toBe('RESOURCE_TYPE_NOT_ALLOWED')
    expect(memberCount(cat.id)).toBe(1) // 只有 g-1
  })

  it('别名归一：allowed 含 videoFolder、成员传 animation → 成功；allowed 仅 audio、成员 audioFolder → 拒绝（共表不共身份）', () => {
    insertResource('videoFolder', 'vf-1', 'animation')
    insertResource('audio', 'af-1', 'audioFolder')
    const vfCat = repo.createCategory({ displayName: '番剧集', allowedResourceTypes: ['videoFolder'] }).data.category
    expect(repo.addMembers({ categoryId: vfCat.id, members: [{ resourceType: 'animation', resourceId: 'vf-1' }] }).ok).toBe(true)

    const audioOnly = repo.createCategory({ displayName: '仅声音', allowedResourceTypes: ['audio'] }).data.category
    const denied = repo.addMembers({ categoryId: audioOnly.id, members: [{ resourceType: 'audioFolder', resourceId: 'af-1' }] })
    expect(denied.ok).toBe(false)
    expect(denied.code).toBe('RESOURCE_TYPE_NOT_ALLOWED')
  })
})

describe('fail-closed：存储损坏一律 DATABASE_ERROR 且零写入 (T-R4)', () => {
  const CORRUPT_VALUES: Array<[string, string]> = [
    ['损坏 JSON', '{bad json !!'],
    ['字符串而非数组', '"games"'],
    ['对象而非数组', '{"games": true}'],
    ['null', 'null'],
    ['数组含未知身份', '["games","bogus-type"]'],
    ['数组含非字符串元素', '["games", 42]'],
    ['数组超过 11 项', JSON.stringify(Array.from({ length: 12 }, () => 'games'))],
  ]

  for (const [label, raw] of CORRUPT_VALUES) {
    it(`${label} → addMembers 返回 DATABASE_ERROR、零写入`, () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      insertResource('games', 'g-1', 'game')
      const cat = repo.createCategory({ displayName: `损坏-${label}` }).data.category
      setRawAllowedTypes(cat.id, raw)
      const r = repo.addMembers({ categoryId: cat.id, members: [{ resourceType: 'game', resourceId: 'g-1' }] })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('DATABASE_ERROR')
      expect(r.message).toBe('分类操作失败，请稍后重试')
      expect(memberCount(cat.id)).toBe(0)
    })
  }

  it('applyMembers：多目标分类中任一限制字段损坏 → 所有分类全部回滚', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    insertResource('games', 'g-1', 'game')
    const ok1 = repo.createCategory({ displayName: '完好甲' }).data.category
    const bad = repo.createCategory({ displayName: '损坏乙' }).data.category
    setRawAllowedTypes(bad.id, '{corrupt')
    const r = repo.applyMembers({
      members: [{ resourceType: 'game', resourceId: 'g-1' }],
      addCategoryIds: [ok1.id, bad.id],
      removeCategoryIds: [],
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('DATABASE_ERROR')
    expect(memberCount(ok1.id)).toBe(0)
    expect(memberCount(bad.id)).toBe(0)
  })

  it('console.error spy：日志只含固定标签与 DATABASE_ERROR，不泄露原始损坏 JSON / SQL / 路径 / 驱动消息', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    insertResource('games', 'g-1', 'game')
    const cat = repo.createCategory({ displayName: '日志脱敏' }).data.category
    const corruptPayload = '{corrupt /secret/path.db INSERT INTO games SQLITE_CANTOPEN'
    setRawAllowedTypes(cat.id, corruptPayload)
    const r = repo.addMembers({ categoryId: cat.id, members: [{ resourceType: 'game', resourceId: 'g-1' }] })
    expect(r.code).toBe('DATABASE_ERROR')
    expect(errSpy).toHaveBeenCalled()
    const logged = errSpy.mock.calls.map((c) => c.join(' ')).join('\n')
    expect(logged).toContain('addMembers 失败: DATABASE_ERROR')
    expect(logged).not.toContain('corrupt')
    expect(logged).not.toContain('secret')
    expect(logged).not.toContain('INSERT')
    expect(logged).not.toContain('SQLITE_CANTOPEN')
  })

  it('rowToRecord 显示层容错保持不变：损坏值在 listCategories 中降级为空数组（仅展示），安全路径仍拒绝', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    insertResource('games', 'g-1', 'game')
    const cat = repo.createCategory({ displayName: '展示与安全分离' }).data.category
    setRawAllowedTypes(cat.id, '{corrupt')
    // 展示：容错为空数组（既有行为，不变）
    const listed = repo.listCategories().data.categories.find((c: any) => c.id === cat.id)
    expect(listed.allowedResourceTypes).toEqual([])
    // 安全：同一损坏值在成员写入路径 fail-closed（绝不解释为"不限"放行）
    const r = repo.addMembers({ categoryId: cat.id, members: [{ resourceType: 'game', resourceId: 'g-1' }] })
    expect(r.code).toBe('DATABASE_ERROR')
    expect(memberCount(cat.id)).toBe(0)
  })
})

describe('categoryUpdate 收窄冲突 (T-R4)', () => {
  it('收窄且存在冲突成员 → CATEGORY_MEMBERS_TYPE_CONFLICT，整体回滚、成员关系零删除', () => {
    insertResource('games', 'g-1', 'game')
    insertResource('audio', 'a-1', 'audio')
    const cat = repo.createCategory({ displayName: '收窄甲' }).data.category
    repo.addMembers({ categoryId: cat.id, members: [
      { resourceType: 'game', resourceId: 'g-1' },
      { resourceType: 'audio', resourceId: 'a-1' },
    ] })
    const r = repo.updateCategory({
      categoryId: cat.id, expectedVersion: cat.version,
      updates: { allowedResourceTypes: ['game'] },
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('CATEGORY_MEMBERS_TYPE_CONFLICT')
    expect(r.message).toBe('分类中存在与新类型限制冲突的成员，请先移出后再修改')
    expect(memberCount(cat.id)).toBe(2) // 禁止静默删除
    const after = repo.getCategory(cat.id).data.category
    expect(after.allowedResourceTypes).toEqual([]) // 未被修改
    expect(after.version).toBe(cat.version) // 事务回滚，version 未推进
  })

  it('收窄至恰好覆盖现有成员 → 成功；放宽 / 改回空数组 → 成功', () => {
    insertResource('games', 'g-1', 'game')
    insertResource('audio', 'a-1', 'audio')
    const cat = repo.createCategory({ displayName: '收窄乙' }).data.category
    repo.addMembers({ categoryId: cat.id, members: [
      { resourceType: 'game', resourceId: 'g-1' },
      { resourceType: 'audio', resourceId: 'a-1' },
    ] })
    const exact = repo.updateCategory({
      categoryId: cat.id, expectedVersion: 1,
      updates: { allowedResourceTypes: ['game', 'audio'] },
    })
    expect(exact.ok).toBe(true)
    expect(exact.data.category.allowedResourceTypes).toEqual(['games', 'audio'])

    const widen = repo.updateCategory({
      categoryId: cat.id, expectedVersion: 2,
      updates: { allowedResourceTypes: ['game', 'audio', 'novel'] },
    })
    expect(widen.ok).toBe(true)

    const unlimited = repo.updateCategory({
      categoryId: cat.id, expectedVersion: 3,
      updates: { allowedResourceTypes: [] },
    })
    expect(unlimited.ok).toBe(true)
    expect(unlimited.data.category.allowedResourceTypes).toEqual([])
  })

  it('旧存储损坏不影响收窄检查（比对基准 = 已校验的新输入，禁止解释为不限）', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    insertResource('games', 'g-1', 'game')
    const cat = repo.createCategory({ displayName: '收窄丙' }).data.category
    repo.addMembers({ categoryId: cat.id, members: [{ resourceType: 'game', resourceId: 'g-1' }] })
    setRawAllowedTypes(cat.id, '{corrupt-old-value')
    // 收窄到与现有成员兼容的集合 → 成功（旧值损坏无关）
    const r = repo.updateCategory({
      categoryId: cat.id, expectedVersion: 1,
      updates: { allowedResourceTypes: ['game'] },
    })
    expect(r.ok).toBe(true)
    expect(r.data.category.allowedResourceTypes).toEqual(['games'])
    // 收窄到不兼容集合 → 仍然冲突（成员检查基于新输入，不因旧值损坏而放行）
    const conflict = repo.updateCategory({
      categoryId: cat.id, expectedVersion: 2,
      updates: { allowedResourceTypes: ['novel'] },
    })
    expect(conflict.ok).toBe(false)
    expect(conflict.code).toBe('CATEGORY_MEMBERS_TYPE_CONFLICT')
  })

  it('系统分类 allowedResourceTypes 更新仍为 CUSTOM_ONLY_OPERATION（13 阶段行为不变）', () => {
    const r = repo.updateCategory({
      categoryId: 'games', expectedVersion: 1,
      updates: { allowedResourceTypes: ['game'] },
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('CUSTOM_ONLY_OPERATION')
  })

  it('既有新错误码进入 PUBLIC_ERROR_CODES（Round 23C 批 1 起合计 18 个），文案固定', () => {
    expect(repo.PUBLIC_ERROR_CODES.size).toBe(18)
    expect(repo.PUBLIC_ERROR_CODES.has('RESOURCE_TYPE_NOT_ALLOWED')).toBe(true)
    expect(repo.PUBLIC_ERROR_CODES.has('CATEGORY_MEMBERS_TYPE_CONFLICT')).toBe(true)
    expect(repo.PUBLIC_MESSAGES.RESOURCE_TYPE_NOT_ALLOWED).toBe('该分类不允许此资源类型')
    expect(repo.PUBLIC_MESSAGES.CATEGORY_MEMBERS_TYPE_CONFLICT).toBe('分类中存在与新类型限制冲突的成员，请先移出后再修改')
  })
})
