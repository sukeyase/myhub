/**
 * Phase 13 — category-repository 测试（T2 系统约束 / T3 自定义 CRUD / T4 恶意输入 / T7 错误脱敏）
 *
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
const { CUSTOM_CATEGORY_ID_RE, SYSTEM_CATEGORY_IDS, validateCategoryId } = require('../../electron/database/category-ids')

const v1 = require('../../electron/database/migrations/migrations/001-initial-baseline')
const v2 = require('../../electron/database/migrations/migrations/002-resource-activity')
const v3 = require('../../electron/database/migrations/migrations/003-resource-folders')
const v4 = require('../../electron/database/migrations/migrations/004-category-registry')

let tmp: TempDir
let dbPath: string

function openDb() {
  return new Database(dbPath)
}

function tableSet(): string[] {
  const db = openDb()
  try {
    return (db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    ).all() as Array<{ name: string }>).map((r) => r.name)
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
// T2: 系统分类约束
// ---------------------------------------------------------------------------

describe('系统分类约束 (T2)', () => {
  it('10 个系统种子存在且字段正确', () => {
    const result = repo.listCategories()
    expect(result.ok).toBe(true)
    const systems = result.data.categories.filter((c: any) => c.kind === 'system')
    expect(systems.length).toBe(10)
    expect(systems.map((c: any) => c.id)).toEqual([...SYSTEM_CATEGORY_IDS])
    const games = systems.find((c: any) => c.id === 'games')
    expect(games.displayName).toBe('游戏')
    expect(games.allowedResourceTypes).toEqual(['games'])
    expect(games.version).toBe(1)
    const audio = systems.find((c: any) => c.id === 'audio')
    expect(audio.allowedResourceTypes).toEqual(['audio', 'audioFolder'])
  })

  it('重命名系统分类：id/kind/sortOrder 不变，version+1', () => {
    const before = repo.getCategory('games').data.category
    const result = repo.updateCategory({
      categoryId: 'games', expectedVersion: 1, updates: { displayName: '我的游戏库' },
    })
    expect(result.ok).toBe(true)
    const after = result.data.category
    expect(after.id).toBe('games')
    expect(after.kind).toBe('system')
    expect(after.sortOrder).toBe(before.sortOrder)
    expect(after.displayName).toBe('我的游戏库')
    expect(after.version).toBe(2)
  })

  it('恢复默认：displayName/icon/description 回种子值，保留 isHidden', () => {
    repo.updateCategory({
      categoryId: 'videos', expectedVersion: 1,
      updates: { displayName: '影视仓库', icon: '🎞️', isHidden: true },
    })
    const reset = repo.resetSystemCategory({ categoryId: 'videos', expectedVersion: 2 })
    expect(reset.ok).toBe(true)
    expect(reset.data.category.displayName).toBe('电影')
    expect(reset.data.category.icon).toBe('icon:video') // Round 2C：种子图标规范化为规范键
    expect(reset.data.category.isHidden).toBe(true) // 保留
    expect(reset.data.category.version).toBe(3)
  })

  it('恢复默认作用于自定义分类 → SYSTEM_ONLY_OPERATION', () => {
    const created = repo.createCategory({ displayName: '合集A' })
    const result = repo.resetSystemCategory({ categoryId: created.data.category.id, expectedVersion: 1 })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('SYSTEM_ONLY_OPERATION')
  })

  it('删除系统分类 → SYSTEM_CATEGORY_UNDELETABLE', () => {
    const result = repo.deleteCategory({ categoryId: 'games', expectedVersion: 1 })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('SYSTEM_CATEGORY_UNDELETABLE')
    expect(repo.getCategory('games').ok).toBe(true)
  })

  it('update 携带受保护字段（id/kind/sortOrder）→ INVALID_INPUT', () => {
    for (const updates of [{ id: 'hack' }, { kind: 'custom' }, { sortOrder: 99 }]) {
      const result = repo.updateCategory({ categoryId: 'games', expectedVersion: 1, updates })
      expect(result.ok).toBe(false)
      expect(result.code).toBe('INVALID_INPUT')
    }
  })

  it('系统分类改 allowedResourceTypes → CUSTOM_ONLY_OPERATION', () => {
    const result = repo.updateCategory({
      categoryId: 'games', expectedVersion: 1, updates: { allowedResourceTypes: ['games', 'software'] },
    })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('CUSTOM_ONLY_OPERATION')
  })
})

// ---------------------------------------------------------------------------
// T3: 自定义分类 CRUD
// ---------------------------------------------------------------------------

describe('自定义分类 CRUD (T3)', () => {
  it('创建返回合法 custom-* id，通过 validateCategoryId', () => {
    const result = repo.createCategory({
      displayName: '我的收藏 A', icon: '⭐', color: '#A1B2C3',
      description: '描述', allowedResourceTypes: ['game', 'animation'],
    })
    expect(result.ok).toBe(true)
    const c = result.data.category
    expect(CUSTOM_CATEGORY_ID_RE.test(c.id)).toBe(true)
    expect(validateCategoryId(c.id)).toBe(true)
    expect(c.kind).toBe('custom')
    // 别名归一为规范身份
    expect(c.allowedResourceTypes).toEqual(['games', 'videoFolder'])
    expect(c.sortOrder).toBeGreaterThan(0)
  })

  it('nameKey 冲突：大小写变体与 NFC 组合字均 → CATEGORY_NAME_TAKEN', () => {
    expect(repo.createCategory({ displayName: 'Abc收藏' }).ok).toBe(true)
    const r1 = repo.createCategory({ displayName: 'abc收藏' })
    expect(r1.ok).toBe(false)
    expect(r1.code).toBe('CATEGORY_NAME_TAKEN')
    // NFC: 'é' 预组字 vs 'é' 组合字
    expect(repo.createCategory({ displayName: 'café' }).ok).toBe(true)
    const r2 = repo.createCategory({ displayName: 'café' })
    expect(r2.ok).toBe(false)
    expect(r2.code).toBe('CATEGORY_NAME_TAKEN')
    // 与系统分类同名同样冲突
    const r3 = repo.createCategory({ displayName: '游戏' })
    expect(r3.ok).toBe(false)
    expect(r3.code).toBe('CATEGORY_NAME_TAKEN')
  })

  it('错误 expectedVersion → VERSION_CONFLICT 且未写库', () => {
    const created = repo.createCategory({ displayName: '版本测试' }).data.category
    const bad = repo.updateCategory({
      categoryId: created.id, expectedVersion: 99, updates: { displayName: '不应生效' },
    })
    expect(bad.ok).toBe(false)
    expect(bad.code).toBe('VERSION_CONFLICT')
    expect(repo.getCategory(created.id).data.category.displayName).toBe('版本测试')

    const badDelete = repo.deleteCategory({ categoryId: created.id, expectedVersion: 99 })
    expect(badDelete.ok).toBe(false)
    expect(badDelete.code).toBe('VERSION_CONFLICT')
    expect(repo.getCategory(created.id).ok).toBe(true)
  })

  it('删除级联清成员+pending、资源行仍在、逻辑单元转 tombstone', () => {
    const created = repo.createCategory({ displayName: '删除级联' }).data.category
    const db = openDb()
    db.prepare('INSERT INTO games (id, jsonData, timestamp, version) VALUES (?, ?, NULL, NULL)')
      .run('g-del', JSON.stringify({ id: 'g-del', resourceType: 'game' }))
    db.prepare('INSERT INTO category_members (categoryId, resourceType, resourceId, addedAt) VALUES (?, ?, ?, ?)')
      .run(created.id, 'games', 'g-del', '2026-01-01T00:00:00.000Z')
    db.prepare(`INSERT INTO category_pending_members
      (categoryId, resourceType, resourceId, reason, legacyPageKey, firstSeenAt, lastTriedAt)
      VALUES (?, 'games', 'g-miss', 'RESOURCE_NOT_FOUND', 'custom-1700000000000-aaaaaaaa', ?, ?)`)
      .run(created.id, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
    db.prepare(`INSERT INTO category_legacy_units
      (legacyPageKey, unitKind, categoryId, status, detail, createdAt, updatedAt)
      VALUES ('custom-1700000000000-aaaaaaaa', 'custom', ?, 'imported', '{}', ?, ?)`)
      .run(created.id, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
    db.close()

    const result = repo.deleteCategory({ categoryId: created.id, expectedVersion: 1 })
    expect(result.ok).toBe(true)
    expect(result.data.removedMembers).toBe(1)
    expect(result.data.removedPending).toBe(1)

    const check = openDb()
    try {
      expect((check.prepare('SELECT COUNT(*) AS c FROM category_members WHERE categoryId=?').get(created.id) as any).c).toBe(0)
      expect((check.prepare('SELECT COUNT(*) AS c FROM category_pending_members WHERE categoryId=?').get(created.id) as any).c).toBe(0)
      // 资源行不受影响
      expect(check.prepare('SELECT id FROM games WHERE id=?').get('g-del')).toBeTruthy()
      // 单元 tombstone
      const unit = check.prepare("SELECT status FROM category_legacy_units WHERE legacyPageKey=?").get('custom-1700000000000-aaaaaaaa') as any
      expect(unit.status).toBe('tombstone')
      expect(check.prepare('SELECT id FROM categories WHERE id=?').get(created.id)).toBeUndefined()
    } finally {
      check.close()
    }
  })
})

// ---------------------------------------------------------------------------
// T4: Unicode 与恶意输入
// ---------------------------------------------------------------------------

describe('Unicode 与恶意输入 (T4)', () => {
  it('中文/emoji/50 code point 边界通过；51 拒绝', () => {
    expect(repo.createCategory({ displayName: '我的📚合集' }).ok).toBe(true)
    const name50 = '汉'.repeat(50)
    expect(repo.createCategory({ displayName: name50 }).ok).toBe(true)
    const name51 = '字'.repeat(51)
    const tooLong = repo.createCategory({ displayName: name51 })
    expect(tooLong.ok).toBe(false)
    expect(tooLong.code).toBe('INVALID_INPUT')
  })

  it('控制字符/换行/空串拒绝', () => {
    for (const bad of ['a\u0000b', 'x\ny', 'tab\tname', '', '   ']) {
      const result = repo.createCategory({ displayName: bad })
      expect(result.ok).toBe(false)
      expect(result.code).toBe('INVALID_INPUT')
    }
  })

  it('恶意 categoryId 一律 INVALID_INPUT 且表集合不变（无表被建/删）', () => {
    const before = tableSet()
    const evil = ['x"; DROP TABLE games;--', '../../evil', 'test-game', 'games_page', 'a'.repeat(65), 'custom-abc-zzzz']
    for (const id of evil) {
      expect(repo.getCategory(id).code).toBe('INVALID_INPUT')
      expect(repo.updateCategory({ categoryId: id, expectedVersion: 1, updates: { displayName: 'x' } }).code).toBe('INVALID_INPUT')
      expect(repo.deleteCategory({ categoryId: id, expectedVersion: 1 }).code).toBe('INVALID_INPUT')
      expect(repo.listMembers({ categoryId: id }).code).toBe('INVALID_INPUT')
    }
    expect(tableSet()).toEqual(before)
    // games 表未被 DROP
    expect(tableSet()).toContain('games')
  })

  it('color 非法值拒绝，合法值通过', () => {
    expect(repo.createCategory({ displayName: '颜色1', color: '#12ab3F' }).ok).toBe(true)
    for (const bad of ['red', '#12345', '#GGGGGG', 'javascript:alert(1)']) {
      const result = repo.createCategory({ displayName: `颜色bad${bad}`, color: bad })
      expect(result.ok).toBe(false)
      expect(result.code).toBe('INVALID_INPUT')
    }
  })

  it('allowedResourceTypes 未知类型 → INVALID_RESOURCE_TYPE', () => {
    const result = repo.createCategory({ displayName: '类型校验', allowedResourceTypes: ['bogus'] })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('INVALID_RESOURCE_TYPE')
  })

  it('(修复轮) allowedResourceTypes 原始数组长度 >11 → INVALID_INPUT，即使 12 个全是可归一化的合法重复类型', () => {
    // 12 个重复合法类型：按修复要求必须直接 INVALID_INPUT，不做"先去重再判长"
    const twelveDuplicates = Array(12).fill('game')
    const rejected = repo.createCategory({ displayName: '超限类型数组', allowedResourceTypes: twelveDuplicates })
    expect(rejected.ok).toBe(false)
    expect(rejected.code).toBe('INVALID_INPUT')

    // updateCategory 同一入口同一规则
    const created = repo.createCategory({ displayName: '待更新类型' })
    expect(created.ok).toBe(true)
    const updRejected = repo.updateCategory({
      categoryId: created.data.category.id,
      expectedVersion: created.data.category.version,
      updates: { allowedResourceTypes: Array(12).fill('novel') },
    })
    expect(updRejected.ok).toBe(false)
    expect(updRejected.code).toBe('INVALID_INPUT')

    // 归一化/去重语义保留：恰 11 个原始元素（含别名与重复）仍通过并去重
    const elevenRaw = ['game', 'games', 'soft', 'software', 'manga', 'image', 'movie', 'video', 'novel', 'audio', 'other']
    const ok = repo.createCategory({ displayName: '类型上限恰好', allowedResourceTypes: elevenRaw })
    expect(ok.ok).toBe(true)
    expect(ok.data.category.allowedResourceTypes).toEqual(['games', 'software', 'manga', 'video', 'novel', 'audio', 'other'])

    // 未知类型拒绝语义保留
    const unknown = repo.createCategory({ displayName: '未知类型仍拒', allowedResourceTypes: ['game', 'bogus'] })
    expect(unknown.ok).toBe(false)
    expect(unknown.code).toBe('INVALID_RESOURCE_TYPE')
  })
})

// ---------------------------------------------------------------------------
// T7: 错误脱敏
// ---------------------------------------------------------------------------

describe('错误脱敏 (T7)', () => {
  it('底层异常折叠为 DATABASE_ERROR，message 为固定文案', () => {
    repo.__setDbFactory(() => { throw new Error('SQLITE_CANTOPEN: unable to open database file /secret/path.db') })
    const result = repo.listCategories()
    expect(result.ok).toBe(false)
    expect(result.code).toBe('DATABASE_ERROR')
    expect(result.message).not.toContain('secret')
    expect(result.message).not.toContain('SQLITE')
    expect(result.message).toBe('分类操作失败，请稍后重试')
  })

  it('SQLITE_BUSY → DATABASE_BUSY', () => {
    repo.__setDbFactory(() => {
      const err: any = new Error('database is locked')
      err.code = 'SQLITE_BUSY'
      throw err
    })
    const result = repo.getCategory('games')
    expect(result.ok).toBe(false)
    expect(result.code).toBe('DATABASE_BUSY')
    expect(result.message).toBe('数据库忙，请稍后重试')
  })

  it('(修复轮) 日志脱敏：异常含驱动码/敏感路径/SQL 文本/用户输入 → console.error 全部参数只含固定标签与受控错误码', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    // DATABASE_ERROR 路径：注入含 SQLITE_CANTOPEN + /secret/path.db + SQL 文本的异常
    repo.__setDbFactory(() => {
      throw new Error(
        "SQLITE_CANTOPEN: unable to open database file /secret/path.db while running INSERT INTO categories (id) VALUES ('x')"
      )
    })
    const r1 = repo.createCategory({ displayName: '日志脱敏探针' })
    expect(r1.ok).toBe(false)
    expect(r1.code).toBe('DATABASE_ERROR')
    expect(r1.message).toBe('分类操作失败，请稍后重试')

    // DATABASE_BUSY 路径：注入含敏感路径的 SQLITE_BUSY 异常
    repo.__setDbFactory(() => {
      const err: any = new Error('database is locked: /secret/path.db (SELECT * FROM categories)')
      err.code = 'SQLITE_BUSY'
      throw err
    })
    const r2 = repo.getCategory('games')
    expect(r2.ok).toBe(false)
    expect(r2.code).toBe('DATABASE_BUSY')

    // 全部日志参数脱敏：只含固定模块标签、操作标签与受控错误码
    expect(errSpy).toHaveBeenCalledTimes(2)
    const allText = errSpy.mock.calls.flat().map(String).join(' | ')
    expect(allText).toContain('[CategoryRepo]')
    expect(allText).toContain('createCategory 失败: DATABASE_ERROR')
    expect(allText).toContain('getCategory 失败: DATABASE_BUSY')
    for (const forbidden of ['SQLITE_CANTOPEN', 'SQLITE_BUSY', 'secret', 'path.db', 'INSERT', 'SELECT', 'locked', '日志脱敏探针']) {
      expect(allText).not.toContain(forbidden)
    }
    errSpy.mockRestore()
  })

  it('全部失败结果的 code 均在 PUBLIC_ERROR_CODES 内', () => {
    const samples = [
      repo.getCategory('test-game'),
      repo.deleteCategory({ categoryId: 'games', expectedVersion: 1 }),
      repo.createCategory({ displayName: '' }),
    ]
    for (const r of samples) {
      expect(r.ok).toBe(false)
      expect(repo.PUBLIC_ERROR_CODES.has(r.code)).toBe(true)
    }
  })
})

// ---------------------------------------------------------------------------
// Phase 14 扩展：错误码全集与新 API 导出面（详细行为见
// category-allowed-types.spec.ts / category-members-apply.spec.ts /
// category-members-hydrate.spec.ts / category-counts.spec.ts）
// ---------------------------------------------------------------------------

describe('Phase 14 导出面与错误码全集', () => {
  it('PUBLIC_ERROR_CODES 恰为 15 个（含 RESOURCE_TYPE_NOT_ALLOWED / CATEGORY_MEMBERS_TYPE_CONFLICT）', () => {
    expect([...repo.PUBLIC_ERROR_CODES].sort()).toEqual([
      'CATEGORY_MEMBERS_TYPE_CONFLICT',
      'CATEGORY_NAME_TAKEN',
      'CATEGORY_NOT_FOUND',
      'CUSTOM_ONLY_OPERATION',
      'DATABASE_BUSY',
      'DATABASE_ERROR',
      'INVALID_INPUT',
      'INVALID_RESOURCE_TYPE',
      'RESOURCE_NOT_FOUND',
      'RESOURCE_TYPE_MISMATCH',
      'RESOURCE_TYPE_NOT_ALLOWED',
      'SYSTEM_CATEGORY_UNDELETABLE',
      'SYSTEM_ONLY_OPERATION',
      'UNAUTHORIZED',
      'VERSION_CONFLICT',
    ])
    for (const code of repo.PUBLIC_ERROR_CODES) {
      expect(repo.PUBLIC_MESSAGES[code], `缺少固定文案: ${code}`).toBeTypeOf('string')
    }
  })

  it('新公开 API 导出：applyMembers / listMembersHydrated / getResourceCounts / APPLY_CATEGORY_IDS_MAX', () => {
    expect(typeof repo.applyMembers).toBe('function')
    expect(typeof repo.listMembersHydrated).toBe('function')
    expect(typeof repo.getResourceCounts).toBe('function')
    expect(repo.APPLY_CATEGORY_IDS_MAX).toBe(32)
    expect(repo.MEMBERS_BATCH_MAX).toBe(500)
  })
})
