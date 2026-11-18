/**
 * Phase 13 — category-repository 测试（T2 系统约束 / T3 自定义 CRUD / T4 恶意输入 / T7 错误脱敏）
 *
 * 全部使用临时文件数据库 + __setDbFactory 注入。禁止访问真实 SaveData。
 */
import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll, vi } from 'vitest'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import * as os from 'node:os'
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
const v5 = require('../../electron/database/migrations/migrations/005-folder-parent-index')
const v6 = require('../../electron/database/migrations/migrations/006-media-groups')
const v7 = require('../../electron/database/migrations/migrations/007-tag-search-index')
const v8 = require('../../electron/database/migrations/migrations/008-category-parent-hierarchy')

// Round 23C 批 1：夹具升级到完整 001→008 迁移链（生产库恒为 v8+）
const THROUGH_V8 = [v1, v2, v3, v4, v5, v6, v7, v8]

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
  const result = await runMigrations(db, { migrations: THROUGH_V8, backupDir: tmp.mkdir('backups') })
  expect(result.ok).toBe(true)
  db.close()
  repo.__setDbFactory(() => new Database(dbPath))
})

afterEach(() => {
  repo.__resetDbFactory()
  const tmpPath = tmp.path
  tmp.cleanup()
  // ACCEPT-108 P1-2：本测试自身的临时目录必须删除成功。若任一连接未关闭，
  // Windows 会因句柄占用使 fs.rmSync 抛 EPERM，目录残留——此处从 console.warn
  // 升级为硬断言（deterministic、并行安全：只观察本测试拥有的目录）。
  expect(fs.existsSync(tmpPath), `测试临时目录泄漏：${tmpPath}`).toBe(false)
})

// ---------------------------------------------------------------------------
// ACCEPT-108 P1-2 补充：本 spec 单独运行时，运行前后系统 TEMP 的 grm-test-*
// 集合不得增长（可重复证明）。并行全量运行下其他 spec 会并发创建 grm-test-*，
// 因此该全局对比只在「进程参数包含本文件名」（= 单文件定向运行）时开启；
// 每测试的 existsSync 断言则始终生效。两者共同构成可重复的泄漏验证。
// ---------------------------------------------------------------------------

const GRM_TEST_PREFIX = 'grm-test-'

function listGrmTestDirs(): Set<string> {
  try {
    return new Set(fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith(GRM_TEST_PREFIX)))
  } catch {
    return new Set()
  }
}

/**
 * 是否确为「仅运行本文件」的定向执行。
 * 仅当进程 argv 恰好携带一个 .spec 目标且为本文件名时返回 true；
 * 并行/全量运行（argv 含多个 spec 或不含任何 spec 路径）一律返回 false，
 * 以免其它 worker 并发创建的 grm-test-* 被误判为本文件的泄漏。
 */
function isStandaloneRun(): boolean {
  const specArgs = process.argv.filter((arg) => /\.spec\.(ts|js|vue)$/i.test(arg))
  return specArgs.length === 1 && specArgs[0].includes('category-repository')
}

let grmTestDirsBeforeRun: Set<string>

beforeAll(() => {
  grmTestDirsBeforeRun = listGrmTestDirs()
})

afterAll(() => {
  if (!isStandaloneRun()) return
  const newlyCreated = [...listGrmTestDirs()].filter((name) => !grmTestDirsBeforeRun.has(name))
  expect(
    newlyCreated,
    `测试临时目录泄漏（grm-test-* 新增 ${newlyCreated.length} 个）：${newlyCreated.join(', ')}`,
  ).toEqual([])
})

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
  it('PUBLIC_ERROR_CODES 恰为 18 个（Round 23C 批 1 新增层级三码）', () => {
    expect([...repo.PUBLIC_ERROR_CODES].sort()).toEqual([
      'CATEGORY_INVALID_PARENT',
      'CATEGORY_MEMBERS_TYPE_CONFLICT',
      'CATEGORY_NAME_TAKEN',
      'CATEGORY_NOT_FOUND',
      'CATEGORY_PARENT_CYCLE',
      'CATEGORY_PARENT_DEPTH_EXCEEDED',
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
    expect(repo.CATEGORY_MAX_DEPTH).toBe(3)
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
// ---------------------------------------------------------------------------
// Round 23C 批 1：父子层级（v4 设计 §7-A/§7-B/§7-C；错误优先级唯一契约）
// ---------------------------------------------------------------------------

const FIXED_NOW = '2026-01-01T00:00:00.000Z'
let wideSeq = 0
function nextWideId(): string {
  wideSeq += 1
  return 'custom-170000000200-' + wideSeq.toString(16).padStart(8, '0')
}

function insertCustomRowWithParent(id: string, displayName: string, parentId: string | null): void {
  const db = openDb()
  try {
    db.prepare([
      'INSERT INTO categories',
      "(id, kind, displayName, nameKey, icon, color, description, allowedResourceTypes,",
      " sortOrder, isHidden, version, createdAt, updatedAt, parentId)",
      "VALUES (?, 'custom', ?, ?, '', '', '', '[]', ?, 0, 1, ?, ?, ?)"
    ].join(' ')).run(id, displayName, displayName.toLowerCase(), wideSeq + 100, FIXED_NOW, FIXED_NOW, parentId)
  } finally {
    db.close()
  }
}

interface CategorySnapshot { parentId: string | null; version: number; updatedAt: string; sortOrder: number }
function snapshotOf(id: string): CategorySnapshot {
  const c = repo.getCategory(id).data.category
  return { parentId: c.parentId, version: c.version, updatedAt: c.updatedAt, sortOrder: c.sortOrder }
}
function expectStructureFrozen(before: CategorySnapshot, after: CategorySnapshot): void {
  expect(after.parentId).toBe(before.parentId)
  expect(after.version).toBe(before.version)
  expect(after.updatedAt).toBe(before.updatedAt)
  expect(after.sortOrder).toBe(before.sortOrder)
}

/** 拦截 SELECT id FROM categories WHERE parentId = ? 的 .all() 调用计数（后代遍历审计）。
 *  显式委托包装（不用 Proxy）：仅拦截目标 SQL，其余方法原样转发到真实连接。 */
function makeChildScanCounter(): { factory: () => unknown; count: () => number } {
  let childScans = 0
  const factory = (): unknown => {
    const real = new Database(dbPath)
    const CHILD_SCAN_RE = /^SELECT id FROM categories WHERE parentId/i
    return {
      get open(): boolean {
        return real.open
      },
      close(): void {
        real.close()
      },
      prepare(sql: string) {
        const stmt = real.prepare(sql)
        if (!CHILD_SCAN_RE.test(sql)) return stmt
        const countedAll = stmt.all.bind(stmt)
        return {
          get: stmt.get.bind(stmt),
          run: stmt.run.bind(stmt),
          all(...args: Parameters<Database.Statement['all']>) {
            childScans++
            return countedAll(...args)
          },
          iterate: stmt.iterate.bind(stmt),
        }
      },
      transaction(fn: () => void) {
        return real.transaction(fn)
      },
    }
  }
  return { factory, count: () => childScans }
}

describe('Round 23C 批 1：父子层级基础契约', () => {
  it('合法 custom 父级创建/移动成功，ancestors 顺序固定为根到直接父', () => {
    const p = repo.createCategory({ displayName: '父分类甲' }).data.category
    expect(p.parentId).toBeNull()
    const c = repo.createCategory({ displayName: '子分类乙', parentId: p.id }).data.category
    expect(c.parentId).toBe(p.id)
    const m = repo.createCategory({ displayName: '中层丙', parentId: c.id }).data.category
    const gLeaf = repo.getCategory(m.id).data
    expect(gLeaf.ancestors.map((a: { id: string }) => a.id)).toEqual([p.id, c.id])
    expect(gLeaf.ancestors[0].displayName).toBe('父分类甲')
    // 根分类 ancestors 为空数组；system 分类同样为空数组
    expect(repo.getCategory(p.id).data.ancestors).toEqual([])
    expect(repo.getCategory('games').data.category.parentId).toBeNull()
    expect(repo.getCategory('games').data.ancestors).toEqual([])
  })

  it('合法 custom 父级下移动成功且 version+1、updatedAt 刷新', () => {
    const p = repo.createCategory({ displayName: '移动目标父' }).data.category
    const c = repo.createCategory({ displayName: '待移动子' }).data.category
    const before = snapshotOf(c.id)
    const r = repo.updateCategory({ categoryId: c.id, expectedVersion: before.version, updates: { parentId: p.id } })
    expect(r.ok).toBe(true)
    expect(r.data.category.parentId).toBe(p.id)
    expect(r.data.category.version).toBe(before.version + 1)
    expect(r.data.category.updatedAt >= before.updatedAt).toBe(true)
  })

  it('system 分类设置 parentId → CUSTOM_ONLY_OPERATION（含显式 null 移根）', () => {
    const r1 = repo.updateCategory({ categoryId: 'games', expectedVersion: 1, updates: { parentId: null } })
    expect(r1.code).toBe('CUSTOM_ONLY_OPERATION')
    const custom = repo.createCategory({ displayName: '挂载宿主' }).data.category
    const r2 = repo.updateCategory({ categoryId: 'games', expectedVersion: 1, updates: { parentId: custom.id } })
    expect(r2.code).toBe('CUSTOM_ONLY_OPERATION')
    // kind 门禁不波及普通字段更新
    const r3 = repo.updateCategory({ categoryId: 'games', expectedVersion: 1, updates: { displayName: '游戏' } })
    expect(r3.ok).toBe(true)
  })

  it('缺失父级与 system 父级 → CATEGORY_INVALID_PARENT（创建与移动同口径）', () => {
    const missingId = 'custom-170000000000-deadbeef'
    const c = repo.createCategory({ displayName: '待挂载分类' }).data.category
    expect(repo.updateCategory({ categoryId: c.id, expectedVersion: 1, updates: { parentId: missingId } }).code).toBe('CATEGORY_INVALID_PARENT')
    expect(repo.updateCategory({ categoryId: c.id, expectedVersion: 1, updates: { parentId: 'games' } }).code).toBe('CATEGORY_INVALID_PARENT')
    expect(repo.createCategory({ displayName: '创建缺父', parentId: missingId }).code).toBe('CATEGORY_INVALID_PARENT')
    expect(repo.createCategory({ displayName: '创建系统父', parentId: 'games' }).code).toBe('CATEGORY_INVALID_PARENT')
    // 形状非法 → INVALID_INPUT（事务外零触库）
    expect(repo.createCategory({ displayName: '形状坏父一', parentId: 123 }).code).toBe('INVALID_INPUT')
    expect(repo.updateCategory({ categoryId: c.id, expectedVersion: 1, updates: { parentId: 'test-game' } }).code).toBe('INVALID_INPUT')
  })

  it('自引用与后代环 → CATEGORY_PARENT_CYCLE', () => {
    const rootA = repo.createCategory({ displayName: '环根甲' }).data.category
    const midB = repo.createCategory({ displayName: '环中乙', parentId: rootA.id }).data.category
    const leafC = repo.createCategory({ displayName: '环叶丙', parentId: midB.id }).data.category
    // 自引用
    const selfRef = repo.updateCategory({ categoryId: midB.id, expectedVersion: 1, updates: { parentId: midB.id } })
    expect(selfRef.code).toBe('CATEGORY_PARENT_CYCLE')
    // 后代环：把根挂到自己的孙子下面（孙的祖先链含根自身）
    const desc = repo.updateCategory({ categoryId: rootA.id, expectedVersion: 1, updates: { parentId: leafC.id } })
    expect(desc.code).toBe('CATEGORY_PARENT_CYCLE')
  })

  it('nameKey 全局唯一保持——不同层级同名仍拒绝（不改成同级唯一）', () => {
    repo.createCategory({ displayName: '全局唯一名' })
    const otherParent = repo.createCategory({ displayName: '另一父级' }).data.category
    const dupChild = repo.createCategory({ displayName: '全局唯一名', parentId: otherParent.id })
    expect(dupChild.code).toBe('CATEGORY_NAME_TAKEN')
    const dupRename = repo.updateCategory({ categoryId: otherParent.id, expectedVersion: 1, updates: { displayName: '全局唯一名' } })
    expect(dupRename.code).toBe('CATEGORY_NAME_TAKEN')
  })

  it('reorder 载荷不变且永不修改 parentId', () => {
    const p = repo.createCategory({ displayName: '排序父' }).data.category
    const c = repo.createCategory({ displayName: '排序子', parentId: p.id }).data.category
    const list = repo.listCategories().data.categories as Array<{ id: string; parentId: string | null }>
    const orderedIds = list.map((x) => x.id).reverse()
    const expectedVersions: Record<string, number> = {}
    for (const x of list) expectedVersions[x.id] = repo.getCategory(x.id).data.category.version
    const r = repo.reorderCategories({ orderedIds, expectedVersions })
    expect(r.ok).toBe(true)
    for (const rec of r.data.categories as Array<{ id: string; parentId: string | null }>) {
      const beforeRow = list.find((x) => x.id === rec.id)
      expect(rec.parentId).toBe(beforeRow ? beforeRow.parentId : null)
    }
    expect(repo.getCategory(c.id).data.category.parentId).toBe(p.id)
  })
})

describe('Round 23C 批 1：整棵子树深度门禁', () => {
  function buildChain(names: string[]): Array<{ id: string }> {
    let parent: string | null = null
    const out: Array<{ id: string }> = []
    for (const name of names) {
      const row = parent === null
        ? repo.createCategory({ displayName: name }).data.category
        : repo.createCategory({ displayName: name, parentId: parent }).data.category
      out.push(row)
      parent = row.id
    }
    return out
  }

  it('moveLeafToSecondLevelSucceeds', () => {
    const targetRoot = repo.createCategory({ displayName: '深度门禁根X' }).data.category
    const leaf = repo.createCategory({ displayName: '游离叶L' }).data.category
    const mv = repo.updateCategory({ categoryId: leaf.id, expectedVersion: 1, updates: { parentId: targetRoot.id } })
    expect(mv.ok).toBe(true)
    expect(mv.data.category.parentId).toBe(targetRoot.id)
  })

  it('moveTwoLevelSubtreeKeepsMaxDepthThreeSucceeds', () => {
    const [rootA, midB, leafC] = buildChain(['链根甲', '链中乙', '链叶丙'])
    const targetRoot = repo.createCategory({ displayName: '两层目标根Y' }).data.category
    void rootA;
    // 子树 B→C 高度=2；挂到根 Y（深 1）下最深恰为第 3 层 → 合法
    const mv = repo.updateCategory({ categoryId: midB.id, expectedVersion: 1, updates: { parentId: targetRoot.id } })
    expect(mv.ok).toBe(true)
    expect(repo.getCategory(leafC.id).data.ancestors.map((a: { id: string }) => a.id)).toEqual([targetRoot.id, midB.id])
  })

  it('moveThreeLevelSubtreeToNonRootReturnsCategoryParentDepthExceeded', () => {
    const [rootA] = buildChain(['三层链根', '三层链中', '三层链叶'])
    const targetRoot = repo.createCategory({ displayName: '非根本体Z' }).data.category
    const before = snapshotOf(rootA.id)
    // 整棵子树高度=3；挂到非根（深 1）下最深变第 4 层 → 拒绝
    const mv = repo.updateCategory({ categoryId: rootA.id, expectedVersion: before.version, updates: { parentId: targetRoot.id } })
    expect(mv.ok).toBe(false)
    expect(mv.code).toBe('CATEGORY_PARENT_DEPTH_EXCEEDED')
  })

  it('moveToRootUsesNewParentDepthZero', () => {
    const [rootA] = buildChain(['移根本', '移根中', '移根叶'])
    // 显式 null = 移到根：newParentDepth=0，0+3=3 ≤ 3 → 合法（对比非根被拒）
    const mv = repo.updateCategory({ categoryId: rootA.id, expectedVersion: 1, updates: { parentId: null } })
    expect(mv.ok).toBe(true)
    expect(mv.data.category.parentId).toBeNull()
    const chain = repo.getCategory(mv.data.category.id).data
    expect(chain.ancestors).toEqual([])
  })

  it('moveRejectedLeavesParentIdVersionUpdatedAtSortOrderUnchanged', () => {
    const [rootA, midB] = buildChain(['冻结链根', '冻结链中'])
    const targetRoot = repo.createCategory({ displayName: '冻结目标根' }).data.category
    const grand = repo.createCategory({ displayName: '冻结孙', parentId: midB.id }).data.category
    const beforeMid = snapshotOf(midB.id)
    const beforeGrand = snapshotOf(grand.id)
    const beforeSelf = snapshotOf(rootA.id)
    // 三层整树（高度=3）挂到非根（深 1）→ 最深变第 4 层 → 整体拒绝
    const rejected = repo.updateCategory({ categoryId: rootA.id, expectedVersion: 1, updates: { parentId: targetRoot.id } })
    expect(rejected.ok).toBe(false)
    expect(rejected.code).toBe('CATEGORY_PARENT_DEPTH_EXCEEDED')
    expectStructureFrozen(beforeMid, snapshotOf(midB.id))
    expectStructureFrozen(beforeGrand, snapshotOf(grand.id))
    // 被拒节点自身四元组不变
    expectStructureFrozen(beforeSelf, snapshotOf(rootA.id))
  })

  it('创建于深度2父级下成功、深度3父级下拒绝（创建复用同一门禁）', () => {
    const chain = buildChain(['建链根', '建链中', '建链叶'])
    const okChild = repo.createCategory({ displayName: '二层新儿', parentId: chain[1].id })
    expect(okChild.ok).toBe(true)
    const deepChild = repo.createCategory({ displayName: '四层拒儿', parentId: chain[2].id })
    expect(deepChild.ok).toBe(false)
    expect(deepChild.code).toBe('CATEGORY_PARENT_DEPTH_EXCEEDED')
  })
})

/** 在 prepare 层注入确定性失败（用于事务回滚与零副作用断言）或记录全部 SQL。
 *  显式委托包装（不用 Proxy）：prepare 前先记录/注入，其余方法原样转发。 */
function makeInterceptingFactory(options: { failOn?: RegExp; record?: string[] }): () => unknown {
  return (): unknown => {
    const real = new Database(dbPath)
    return {
      get open(): boolean {
        return real.open
      },
      close(): void {
        real.close()
      },
      prepare(sql: string) {
        if (options.record) options.record.push(sql)
        if (options.failOn && options.failOn.test(sql)) {
          throw new Error('INJECTED_FAILURE')
        }
        return real.prepare(sql)
      },
      transaction(fn: () => void) {
        return real.transaction(fn)
      },
    }
  }
}
describe('Round 23C 批 1：遍历安全与宽树', () => {
  function leafSweep(parentId: string, count: number, label: string): string[] {
    const ids: string[] = []
    for (let i = 0; i < count; i++) {
      const id = nextWideId()
      insertCustomRowWithParent(id, label + i, parentId)
      ids.push(id)
    }
    return ids
  }

  it('parentWith33LeafChildrenComputesSubtreeHeightTwo（真实创建 33 个直接叶子行）', () => {
    const rootR = repo.createCategory({ displayName: '宽树宿主根' }).data.category
    const p = repo.createCategory({ displayName: '三十三叶父' }).data.category
    leafSweep(p.id, 33, '三十三叶')
    // 高度=2：挂到根下（newParentDepth=1）→ 1+2=3 合法；若高度被误算为 33+，此处即拒
    const mv = repo.updateCategory({ categoryId: p.id, expectedVersion: 1, updates: { parentId: rootR.id } })
    expect(mv.ok).toBe(true)
    // 高度恰为 2 的反证：挂到深度 2 节点下 → 2+2=4>3 必拒
    const depth2Host = repo.createCategory({ displayName: '二层宿主', parentId: rootR.id }).data.category
    const mv2 = repo.updateCategory({ categoryId: p.id, expectedVersion: 2, updates: { parentId: depth2Host.id } })
    expect(mv2.ok).toBe(false)
    expect(mv2.code).toBe('CATEGORY_PARENT_DEPTH_EXCEEDED')
  })

  it('parentWith100LeafChildrenComputesSubtreeHeightTwo（真实创建 100 个直接叶子行）', () => {
    const rootR = repo.createCategory({ displayName: '百叶宿主根' }).data.category
    const p = repo.createCategory({ displayName: '一百叶父' }).data.category
    leafSweep(p.id, 100, '一百叶')
    // ACCEPT-108 P1-2：连接生命周期显式化，禁止 openDb() 引用丢失依赖 GC
    const totalDb = openDb()
    let total = 0
    try {
      total = (totalDb.prepare('SELECT COUNT(*) AS c FROM categories').get() as { c: number }).c
    } finally {
      totalDb.close()
    }
    expect(total).toBeGreaterThanOrEqual(110)
    const mv = repo.updateCategory({ categoryId: p.id, expectedVersion: 1, updates: { parentId: rootR.id } })
    expect(mv.ok).toBe(true)
    const depth2Host = repo.createCategory({ displayName: '百叶二层宿主', parentId: rootR.id }).data.category
    const mv2 = repo.updateCategory({ categoryId: p.id, expectedVersion: 2, updates: { parentId: depth2Host.id } })
    expect(mv2.ok).toBe(false)
    expect(mv2.code).toBe('CATEGORY_PARENT_DEPTH_EXCEEDED')
  })

  it('wideTwoLevelSubtreeMovesWithoutDatabaseError（101 节点宽子树合法移动）', () => {
    const rootR = repo.createCategory({ displayName: '宽移根' }).data.category
    const p = repo.createCategory({ displayName: '宽移父' }).data.category
    leafSweep(p.id, 100, '宽移叶')
    const mv = repo.updateCategory({ categoryId: p.id, expectedVersion: 1, updates: { parentId: rootR.id } })
    expect(mv.ok).toBe(true)
    expect(repo.getCategory(p.id).ok).toBe(true)
  })

  it('wideSubtreeDepthFormulaUsesMaxPathNotNodeCount（等节点数对照对）', () => {
    const rootR = repo.createCategory({ displayName: '公式对照根' }).data.category
    const deepP = repo.createCategory({ displayName: '深径父' }).data.category
    leafSweep(deepP.id, 99, '深径叶')
    const chainChild = repo.createCategory({ displayName: '深径链儿', parentId: deepP.id }).data.category
    insertCustomRowWithParent(nextWideId(), '深径链孙', chainChild.id)
    const wideP = repo.createCategory({ displayName: '纯宽父' }).data.category
    leafSweep(wideP.id, 101, '纯宽叶')
    // 两棵子树节点数几乎相同（deepP=102、wideP=102），最大路径深不同（3 vs 2）
    const mvDeep = repo.updateCategory({ categoryId: deepP.id, expectedVersion: 1, updates: { parentId: rootR.id } })
    expect(mvDeep.ok).toBe(false)
    expect(mvDeep.code).toBe('CATEGORY_PARENT_DEPTH_EXCEEDED') // 最大路径深 3 → 拒
    const mvWide = repo.updateCategory({ categoryId: wideP.id, expectedVersion: 1, updates: { parentId: rootR.id } })
    expect(mvWide.ok).toBe(true) // 最大路径深 2，节点数更多仍放行 → 公式取最大路径而非节点数
  })

  it('corruptAncestorCycleFailsClosedWithoutHanging（既有他环 fail-closed DATABASE_ERROR）', () => {
    const cycA = repo.createCategory({ displayName: '损坏环甲' }).data.category
    const cycB = repo.createCategory({ displayName: '损坏环乙' }).data.category
    // 注入数据库既有损坏环：甲乙互为父子（绕过应用层直接写库，模拟存储损坏）
    const wdb = openDb()
    wdb.prepare('UPDATE categories SET parentId = ? WHERE id = ?').run(cycB.id, cycA.id)
    wdb.prepare('UPDATE categories SET parentId = ? WHERE id = ?').run(cycA.id, cycB.id)
    wdb.close()
    const leaf = repo.createCategory({ displayName: '环外游离叶' }).data.category
    const mv = repo.updateCategory({ categoryId: leaf.id, expectedVersion: 1, updates: { parentId: cycA.id } })
    expect(mv.ok).toBe(false)
    expect(mv.code).toBe('DATABASE_ERROR')
    // 叶子未被挂到环上（零写入）
    expect(repo.getCategory(leaf.id).data.category.parentId).toBeNull()
  })

  it('corruptDescendantCycleFailsClosedWithoutHanging（被移动节点的 parent 指入自身子树）', () => {
    const rootR = repo.createCategory({ displayName: '后环根' }).data.category
    const m = repo.createCategory({ displayName: '后环节点M' }).data.category
    const c = repo.createCategory({ displayName: '后环子C', parentId: m.id }).data.category
    // 损坏注入：M.parent = C（C 是 M 的后代）→ 后代遍历自 M 出发将二次到达 M
    const wdb = openDb()
    wdb.prepare('UPDATE categories SET parentId = ? WHERE id = ?').run(c.id, m.id)
    wdb.close()
    const mv = repo.updateCategory({ categoryId: m.id, expectedVersion: 1, updates: { parentId: rootR.id } })
    expect(mv.ok).toBe(false)
    expect(mv.code).toBe('DATABASE_ERROR')
    // 读路径对同一损坏同样 fail-closed（环不可产生有限祖先前缀）
    expect(repo.getCategory(m.id).ok).toBe(false)
    expect(repo.getCategory(m.id).code).toBe('DATABASE_ERROR')
  })

  it('duplicateDescendantVisitFailsClosed（自指节点二次访问即损坏）', () => {
    const x = repo.createCategory({ displayName: '自指节点X' }).data.category
    const wdb = openDb()
    wdb.prepare('UPDATE categories SET parentId = ? WHERE id = ?').run(x.id, x.id)
    wdb.close()
    const rootR = repo.createCategory({ displayName: '自指目标根' }).data.category
    const mv = repo.updateCategory({ categoryId: x.id, expectedVersion: 1, updates: { parentId: rootR.id } })
    expect(mv.ok).toBe(false)
    expect(mv.code).toBe('DATABASE_ERROR')
  })

  it('descendantTraversalVisitsEachUniqueCategoryOnce（每个唯一节点恰扫描一次）', () => {
    const rootR = repo.createCategory({ displayName: '计数根' }).data.category
    const m = repo.createCategory({ displayName: '计数控父' }).data.category
    const c1 = repo.createCategory({ displayName: '计数子一', parentId: m.id }).data.category
    const c2 = repo.createCategory({ displayName: '计数子二', parentId: m.id }).data.category
    const c3 = repo.createCategory({ displayName: '计数子三', parentId: m.id }).data.category
    const c4 = repo.createCategory({ displayName: '计数子四', parentId: m.id }).data.category
    void c1
    void c2
    void c3
    void c4
    const counter = makeChildScanCounter()
    repo.__setDbFactory(counter.factory)
    try {
      const mv = repo.updateCategory({ categoryId: m.id, expectedVersion: 1, updates: { parentId: rootR.id } })
      expect(mv.ok).toBe(true)
      // 子树共 5 个唯一节点（M 与四个直接子），每个唯一节点恰触发一次子代扫描
      expect(counter.count()).toBe(5)
    } finally {
      repo.__resetDbFactory()
    }
  })

  it('descendantTraversalNeverExceedsAuthoritativeCategoryCount（扫描数 ≤ 权威总数且不失控）', () => {
    const rootR = repo.createCategory({ displayName: '上界根' }).data.category
    const m = repo.createCategory({ displayName: '上界父' }).data.category
    for (let i = 0; i < 39; i++) {
      insertCustomRowWithParent(nextWideId(), '上界叶' + i, m.id)
    }
    // ACCEPT-108 P1-2：连接生命周期显式化，禁止 openDb() 引用丢失依赖 GC
    const totalBeforeDb = openDb()
    let totalBefore = 0
    try {
      totalBefore = (totalBeforeDb.prepare('SELECT COUNT(*) AS c FROM categories').get() as { c: number }).c
    } finally {
      totalBeforeDb.close()
    }
    const counter = makeChildScanCounter()
    repo.__setDbFactory(counter.factory)
    try {
      const mv = repo.updateCategory({ categoryId: m.id, expectedVersion: 1, updates: { parentId: rootR.id } })
      expect(mv.ok).toBe(true)
      expect(counter.count()).toBe(40) // M + 39 叶，每个唯一节点恰一次
      expect(counter.count()).toBeLessThanOrEqual(totalBefore)
    } finally {
      repo.__resetDbFactory()
    }
  })
})
describe('Round 23C 批 1：updateCategory 唯一错误优先级', () => {
  function buildPriorityFixture(): { root: { id: string }; mid: { id: string }; otherRoot: { id: string } } {
    const root = repo.createCategory({ displayName: '优先级根' }).data.category
    const mid = repo.createCategory({ displayName: '优先级中', parentId: root.id }).data.category
    repo.createCategory({ displayName: '优先级叶', parentId: mid.id })
    const otherRoot = repo.createCategory({ displayName: '优先级他根' }).data.category
    return { root, mid, otherRoot }
  }

  it('staleVersionAndInvalidParentReturnsVersionConflict（VERSION_CONFLICT 先于全部层级码）', () => {
    const { mid } = buildPriorityFixture()
    const r = repo.updateCategory({ categoryId: mid.id, expectedVersion: 999, updates: { parentId: 'custom-170000000000-deadbeef' } })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('VERSION_CONFLICT')
  })

  it('staleVersionAndCycleTargetReturnsVersionConflict', () => {
    const { mid } = buildPriorityFixture()
    const r = repo.updateCategory({ categoryId: mid.id, expectedVersion: 999, updates: { parentId: mid.id } })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('VERSION_CONFLICT')
  })

  it('staleVersionAndDepthExceededReturnsVersionConflict', () => {
    const { root, otherRoot } = buildPriorityFixture()
    // 整树高度=3，挂非根（深1）→ 深度违规；但 expectedVersion 过期 → 版本优先
    const r = repo.updateCategory({ categoryId: root.id, expectedVersion: 999, updates: { parentId: otherRoot.id } })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('VERSION_CONFLICT')
    // 同请求用当前版本 → 才得到 DEPTH_EXCEEDED
    const r2 = repo.updateCategory({ categoryId: root.id, expectedVersion: 1, updates: { parentId: otherRoot.id } })
    expect(r2.ok).toBe(false)
    expect(r2.code).toBe('CATEGORY_PARENT_DEPTH_EXCEEDED')
  })

  it('currentVersionAndMissingParentReturnsInvalidParent', () => {
    const { mid } = buildPriorityFixture()
    const r = repo.updateCategory({ categoryId: mid.id, expectedVersion: 1, updates: { parentId: 'custom-170000000000-deadbeef' } })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('CATEGORY_INVALID_PARENT')
  })

  it('currentVersionAndCycleReturnsParentCycle', () => {
    const { root, mid } = buildPriorityFixture()
    const selfCycle = repo.updateCategory({ categoryId: mid.id, expectedVersion: 1, updates: { parentId: mid.id } })
    expect(selfCycle.code).toBe('CATEGORY_PARENT_CYCLE')
    const descCycle = repo.updateCategory({ categoryId: root.id, expectedVersion: 1, updates: { parentId: mid.id } })
    expect(descCycle.code).toBe('CATEGORY_PARENT_CYCLE')
  })

  it('currentVersionAndDepthExceededReturnsDepthExceeded', () => {
    const { root, otherRoot } = buildPriorityFixture()
    // root 整树高度=3，挂非根（深1）→ 1+3=4>3
    const r = repo.updateCategory({ categoryId: root.id, expectedVersion: 1, updates: { parentId: otherRoot.id } })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('CATEGORY_PARENT_DEPTH_EXCEEDED')
  })

  it('missingCategoryReturnsNotFoundBeforeVersionCheck（合法形状不存在 id + 过期版本）', () => {
    const r = repo.updateCategory({ categoryId: 'custom-170000000000-deadbeef', expectedVersion: 999, updates: { displayName: 'x' } })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('CATEGORY_NOT_FOUND')
  })

  it('invalidInputTouchesDatabaseZeroTimes（事务外五步任一失败零触库）', () => {
    let opened = 0
    repo.__setDbFactory(() => { opened++; return new Database(dbPath) })
    try {
      const cases: Array<unknown> = [
        {},
        { notAnInput: true },
        { categoryId: 'test-game', expectedVersion: 1, updates: { displayName: 'x' } },
        { categoryId: 'games', expectedVersion: 0, updates: { displayName: 'x' } },
        { categoryId: 'games', expectedVersion: 1.5, updates: { displayName: 'x' } },
        { categoryId: 'games', expectedVersion: 1, updates: null },
        { categoryId: 'games', expectedVersion: 1, updates: { sortOrder: 9 } },
        { categoryId: 'games', expectedVersion: 1, updates: {} },
        { categoryId: 'games', expectedVersion: 1, updates: { parentId: 123 } },
        { categoryId: 'games', expectedVersion: 1, updates: { parentId: 'test-game' } },
      ]
      for (const input of cases) {
        const r = repo.updateCategory(input)
        expect(r.ok).toBe(false)
        expect(r.code).toBe('INVALID_INPUT')
      }
      expect(opened).toBe(0)
    } finally {
      repo.__resetDbFactory()
    }
  })

  it('每种失败断言 parentId/version/updatedAt/sortOrder 不变', () => {
    const { mid } = buildPriorityFixture()
    const before = snapshotOf(mid.id)
    const attempts: Array<{ categoryId: string; expectedVersion: number; updates: Record<string, unknown> ; code: string }> = [
      { categoryId: mid.id, expectedVersion: 1, updates: { parentId: 'custom-170000000000-deadbeef' }, code: 'CATEGORY_INVALID_PARENT' },
      { categoryId: mid.id, expectedVersion: 999, updates: { parentId: mid.id }, code: 'VERSION_CONFLICT' },
      { categoryId: mid.id, expectedVersion: 999, updates: { displayName: '改名尝试' }, code: 'VERSION_CONFLICT' },
      { categoryId: mid.id, expectedVersion: 1, updates: { parentId: mid.id }, code: 'CATEGORY_PARENT_CYCLE' },
    ]
    for (const attempt of attempts) {
      const r = repo.updateCategory(attempt)
      expect(r.ok).toBe(false)
      expect(r.code).toBe(attempt.code)
      expectStructureFrozen(before, snapshotOf(mid.id))
    }
  })
})

describe('Round 23C 批 1：删除父分类的直接子分类提升', () => {
  it('deleteWithoutChildrenReturnsPromotedZero', () => {
    const p = repo.createCategory({ displayName: '无子删除父' }).data.category
    const del = repo.deleteCategory({ categoryId: p.id, expectedVersion: 1 })
    expect(del.ok).toBe(true)
    expect(del.data.removedMembers).toBe(0)
    expect(del.data.removedPending).toBe(0)
    expect(del.data.promotedChildren).toBe(0)
  })

  it('deletePromotesSingleChildBumpsVersionOnceAndRefreshesUpdatedAt', () => {
    const p = repo.createCategory({ displayName: '单子提升父' }).data.category
    const c = repo.createCategory({ displayName: '单子提升子', parentId: p.id }).data.category
    // 把 updatedAt 固定为旧时间，证明删除后确被刷新
    const wdb0 = openDb()
    wdb0.prepare('UPDATE categories SET updatedAt = ? WHERE id = ?').run('2020-01-01T00:00:00.000Z', c.id)
    wdb0.close()
    const before = repo.getCategory(c.id).data.category
    expect(before.updatedAt).toBe('2020-01-01T00:00:00.000Z')
    const del = repo.deleteCategory({ categoryId: p.id, expectedVersion: 1 })
    expect(del.ok).toBe(true)
    expect(del.data.promotedChildren).toBe(1)
    const after = repo.getCategory(c.id).data.category
    expect(after.parentId).toBeNull() // 被删者为根 → 子提升为根
    expect(after.version).toBe(before.version + 1) // 恰好递增一次
    expect(after.updatedAt).not.toBe('2020-01-01T00:00:00.000Z')
    // 除三列外字段原样
    expect(after.displayName).toBe(before.displayName)
    expect(after.icon).toBe(before.icon)
    expect(after.color).toBe(before.color)
    expect(after.description).toBe(before.description)
    expect(after.allowedResourceTypes).toEqual(before.allowedResourceTypes)
    expect(after.sortOrder).toBe(before.sortOrder)
    expect(after.isHidden).toBe(before.isHidden)
    expect(after.createdAt).toBe(before.createdAt)
  })

  it('deletePromotesEachDirectChildExactlyOnce（多直接子各自恰递增一次）', () => {
    const p = repo.createCategory({ displayName: '多子提升父' }).data.category
    const kids: Array<{ id: string }> = []
    for (const name of ['多子甲', '多子乙', '多子丙']) {
      kids.push(repo.createCategory({ displayName: name, parentId: p.id }).data.category)
    }
    const beforeVersions = kids.map((k) => repo.getCategory(k.id).data.category.version)
    const del = repo.deleteCategory({ categoryId: p.id, expectedVersion: 1 })
    expect(del.ok).toBe(true)
    expect(del.data.promotedChildren).toBe(3)
    kids.forEach((k, i) => {
      const after = repo.getCategory(k.id).data.category
      expect(after.parentId).toBeNull()
      expect(after.version).toBe(beforeVersions[i] + 1)
    })
  })

  it('grandchildRowsNotIncremented（孙级及更深后代零递增、关系不变）', () => {
    const p = repo.createCategory({ displayName: '孙级父' }).data.category
    const k = repo.createCategory({ displayName: '孙级直接子', parentId: p.id }).data.category
    const g = repo.createCategory({ displayName: '孙级孙子', parentId: k.id }).data.category
    const gBefore = snapshotOf(g.id)
    const del = repo.deleteCategory({ categoryId: p.id, expectedVersion: 1 })
    expect(del.ok).toBe(true)
    expect(del.data.promotedChildren).toBe(1)
    // 孙级：version/updatedAt/parentId 全部不变（parentId 未被修改故不递增）
    const gAfter = snapshotOf(g.id)
    expect(gAfter.parentId).toBe(k.id)
    expect(gAfter.version).toBe(gBefore.version)
    expect(gAfter.updatedAt).toBe(gBefore.updatedAt)
  })

  it('staleExpectedVersionUpdateAfterPromotionGetsVersionConflict（提升后旧 expectedVersion 失效）', () => {
    const p = repo.createCategory({ displayName: '陈旧更新父' }).data.category
    const c = repo.createCategory({ displayName: '陈旧更新子', parentId: p.id }).data.category
    const staleVersion = repo.getCategory(c.id).data.category.version
    const del = repo.deleteCategory({ categoryId: p.id, expectedVersion: 1 })
    expect(del.ok).toBe(true)
    const upd = repo.updateCategory({ categoryId: c.id, expectedVersion: staleVersion, updates: { displayName: '不应生效' } })
    expect(upd.ok).toBe(false)
    expect(upd.code).toBe('VERSION_CONFLICT')
    expect(repo.getCategory(c.id).data.category.displayName).toBe('陈旧更新子')
  })

  it('staleExpectedVersionMoveAfterPromotionGetsVersionConflict（提升后旧期望移动被拒）', () => {
    const p = repo.createCategory({ displayName: '陈旧移动父' }).data.category
    const c = repo.createCategory({ displayName: '陈旧移动子', parentId: p.id }).data.category
    const otherRoot = repo.createCategory({ displayName: '陈旧移动他根' }).data.category
    const staleVersion = repo.getCategory(c.id).data.category.version
    const del = repo.deleteCategory({ categoryId: p.id, expectedVersion: 1 })
    expect(del.ok).toBe(true)
    const mv = repo.updateCategory({ categoryId: c.id, expectedVersion: staleVersion, updates: { parentId: otherRoot.id } })
    expect(mv.ok).toBe(false)
    expect(mv.code).toBe('VERSION_CONFLICT')
    // 用当前版本重试同一移动成功（首个携带当前版本者生效）
    const fresh = repo.getCategory(c.id).data.category
    const mv2 = repo.updateCategory({ categoryId: c.id, expectedVersion: fresh.version, updates: { parentId: otherRoot.id } })
    expect(mv2.ok).toBe(true)
  })

  it('promotionFailureRollsBackAllStructureVersionsAndRelations（最终删除失败整体回滚）', () => {
    const failingFactory = makeInterceptingFactory({ failOn: /^DELETE FROM categories WHERE id = \?$/ })
    const p = repo.createCategory({ displayName: '回滚提升父' }).data.category
    const k = repo.createCategory({ displayName: '回滚提升子', parentId: p.id }).data.category
    const wdb0 = openDb()
    wdb0.prepare('INSERT INTO games (id, jsonData, timestamp, version) VALUES (?, ?, NULL, NULL)')
      .run('g-rollback', JSON.stringify({ id: 'g-rollback', resourceType: 'game' }))
    wdb0.prepare('INSERT INTO category_members (categoryId, resourceType, resourceId, addedAt) VALUES (?, ?, ?, ?)')
      .run(p.id, 'games', 'g-rollback', '2026-01-01T00:00:00.000Z')
    wdb0.close()
    const kBefore = snapshotOf(k.id)
    const pBefore = snapshotOf(p.id)
    repo.__setDbFactory(failingFactory)
    let delCode = ''
    try {
      const del = repo.deleteCategory({ categoryId: p.id, expectedVersion: 1 })
      expect(del.ok).toBe(false)
      delCode = String(del.code)
    } finally {
      repo.__resetDbFactory()
    }
    expect(delCode).toBe('DATABASE_ERROR')
    // 结构、版本、关系全部还原（恢复常规临时工厂后再做权威读取）
    repo.__setDbFactory(() => new Database(dbPath))
    try {
      expectStructureFrozen(kBefore, snapshotOf(k.id))
      expectStructureFrozen(pBefore, snapshotOf(p.id))
      expect(snapshotOf(k.id).parentId).toBe(p.id)
      expect(repo.getCategory(p.id).ok).toBe(true)
      const check = openDb()
      try {
        expect((check.prepare('SELECT COUNT(*) AS c FROM category_members WHERE categoryId = ?').get(p.id) as { c: number }).c).toBe(1)
      } finally {
        check.close()
      }
    } finally {
      repo.__resetDbFactory()
    }
  })

  it('deletePathMakesZeroResourceOrFileDeleteCalls（SQL 审计：只触碰分类表族）', () => {
    const recorded: string[] = []
    repo.__setDbFactory(makeInterceptingFactory({ record: recorded }))
    try {
      const db0 = openDb()
      db0.prepare('INSERT INTO games (id, jsonData, timestamp, version) VALUES (?, ?, NULL, NULL)')
        .run('g-audit', JSON.stringify({ id: 'g-audit', resourceType: 'game' }))
      db0.close()

      const p = repo.createCategory({ displayName: '审计删除父' }).data.category
      const k = repo.createCategory({ displayName: '审计删除子', parentId: p.id }).data.category
      void k
      const memDb = openDb()
      memDb.prepare('INSERT INTO category_members (categoryId, resourceType, resourceId, addedAt) VALUES (?, ?, ?, ?)')
        .run(p.id, 'games', 'g-audit', '2026-01-01T00:00:00.000Z')
      memDb.close()

      recorded.length = 0 // 只审计删除路径本身
      const del = repo.deleteCategory({ categoryId: p.id, expectedVersion: 1 })
      expect(del.ok).toBe(true)
      expect(del.data.promotedChildren).toBe(1)

      // 删除路径执行过的全部 SQL：绝不含资源表/resource_folders 写操作
      const forbidden = /(INSERT|DELETE|UPDATE)\s+(games|manga|audio|novel|video|software|website|singleImage|other|videoFolder|resource_folders)\b/i
      for (const sql of recorded) {
        expect(forbidden.test(sql)).toBe(false)
      }
      // 分类表族清理语句确实存在（路径健全性）
      expect(recorded.some((sql) => /DELETE FROM categories/.test(sql))).toBe(true)
      expect(recorded.some((sql) => /DELETE FROM category_members/.test(sql))).toBe(true)
      // 资源行完好、提升发生
      const check = openDb()
      try {
        expect(check.prepare('SELECT id FROM games WHERE id = ?').get('g-audit')).toBeTruthy()
      } finally {
        check.close()
      }
      expect(repo.getCategory(p.id).ok).toBe(false)
    } finally {
      repo.__resetDbFactory()
    }
  })
})


describe('category icon validation regression', () => {
  it('allows editing seeded single-image without changing its stored icon ID', () => {
    const before = repo.getCategory('single-image').data.category
    expect(before.icon).toBe('icon:single-image')
    const result = repo.updateCategory({ categoryId: before.id, expectedVersion: before.version,
      updates: { displayName: '单图新名称', icon: before.icon } })
    expect(result.ok).toBe(true)
    expect(repo.getCategory(before.id).data.category.icon).toBe(before.icon)
  })

  it.each(['icon:single-image', 'icon:category-center', 'icon:shopping-cart', 'single-image', '自定义标签', '🎮'.repeat(16), ''])('round-trips accepted icon %s through create/update', (icon) => {
    const created = repo.createCategory({ displayName: '图标测试', icon })
    expect(created.ok).toBe(true)
    expect(repo.getCategory(created.data.category.id).data.category.icon).toBe(icon)
    const result = repo.updateCategory({ categoryId: created.data.category.id, expectedVersion: 1, updates: { icon } })
    expect(result.ok).toBe(true)
    expect(repo.getCategory(created.data.category.id).data.category.icon).toBe(icon)
  })

  it.each(['x'.repeat(17), '🎮'.repeat(17), 'icon:not-a-real-icon', 'icon:hasOwnProperty', 'icon:single-image-more', 'icon:single-image\u0007'])('rejects invalid icon %s on create/update without writes', (icon) => {
    const before = repo.getCategory('single-image').data.category
    const count = repo.listCategories().data.categories.length
    expect(repo.createCategory({ displayName: '非法图标', icon })).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
    expect(repo.listCategories().data.categories).toHaveLength(count)
    expect(repo.updateCategory({ categoryId: before.id, expectedVersion: before.version, updates: { icon } }))
      .toMatchObject({ ok: false, code: 'INVALID_INPUT' })
    expect(repo.getCategory(before.id).data.category).toEqual(before)
  })
})
