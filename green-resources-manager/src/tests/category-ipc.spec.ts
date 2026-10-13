/**
 * Phase 13 — 分类 IPC handlers 契约测试（T8 sender 校验与广播 / T19 遗留 id 拒绝）
 *
 * 真实 registerCategoryIpcHandlers + 真实 validateSenderFrame（Electron 29 senderFrame 形状）
 * + 真实 repository + 临时库。禁止访问真实 SaveData。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createRequire } from 'node:module'
import * as path from 'node:path'
import Database from 'better-sqlite3'
import { createTempDir, type TempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const { runMigrations } = require('../../electron/database/migrations/migration-runner')
const repo = require('../../electron/database/category-repository')
const { registerCategoryIpcHandlers, CATEGORIES_CHANGED_CHANNEL } = require('../../electron/ipc/category-handlers')
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')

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

function createFakeIpcMain() {
  const handlers = new Map<string, (...args: any[]) => any>()
  return {
    handle: (channel: string, fn: (...args: any[]) => any) => handlers.set(channel, fn),
    invoke: (channel: string, event: any, ...args: any[]) => handlers.get(channel)!(event, ...args),
    handlers,
  }
}

import { trustedEvent } from './helpers/trusted-sender'

/** 授权事件：登记的可信 sender + 顶层帧（统一 IPC 门禁 Round 5B-Fix 3） */
const devFrame = () => trustedEvent({ url: 'http://localhost:5173/' })
const childFrame = () => trustedEvent({ parent: {}, url: 'http://localhost:5173/' })
const evilOriginFrame = () => trustedEvent({ url: 'https://evil.example.com/' })

let tmp: TempDir
let dbPath: string
let ipc: ReturnType<typeof createFakeIpcMain>
let windows: Array<{ isDestroyed: () => boolean; webContents: { send: ReturnType<typeof vi.fn> } }>

beforeEach(async () => {
  tmp = createTempDir()
  dbPath = path.join(tmp.path, 'test.db')
  const db = new Database(dbPath)
  const result = await runMigrations(db, { migrations: THROUGH_V8, backupDir: tmp.mkdir('backups') })
  expect(result.ok).toBe(true)
  db.close()
  repo.__setDbFactory(() => new Database(dbPath))
  configureSenderValidation({ isDev: true, indexPath: null })

  ipc = createFakeIpcMain()
  windows = [
    { isDestroyed: () => false, webContents: { send: vi.fn() } },
    { isDestroyed: () => true, webContents: { send: vi.fn() } },   // 已销毁：必须被跳过
  ]
  registerCategoryIpcHandlers(ipc as any, { getAllWindows: () => windows })
})

afterEach(() => {
  repo.__resetDbFactory()
  tmp.cleanup()
  vi.restoreAllMocks()
})

const ALL_CHANNELS = [
  'category-list', 'category-get', 'category-create', 'category-update',
  'category-reorder', 'category-reset-system', 'category-delete',
  'category-members-add', 'category-members-remove', 'category-members-list',
  'category-categories-for-resource',
  // Phase 14 / category Tag facets
  'category-resource-counts', 'category-members-hydrate', 'category-members-apply', 'category-tag-facets',
]

describe('sender 校验与通道注册 (T8)', () => {
  it('注册全部 15 个通道', () => {
    for (const ch of ALL_CHANNELS) {
      expect(ipc.handlers.has(ch)).toBe(true)
    }
    expect(ipc.handlers.size).toBe(ALL_CHANNELS.length)
  })

  it('非顶层帧 / 非白名单来源 → UNAUTHORIZED，且 repository 未被调用', () => {
    const spy = vi.spyOn(repo, 'listCategories')
    for (const frame of [childFrame(), evilOriginFrame(), {}]) {
      const r = ipc.invoke('category-list', frame)
      expect(r.ok).toBe(false)
      expect(r.code).toBe('UNAUTHORIZED')
    }
    expect(spy).not.toHaveBeenCalled()
  })

  it('合法帧全通道透传：list/get/create 正常返回', () => {
    const list = ipc.invoke('category-list', devFrame())
    expect(list.ok).toBe(true)
    expect(list.data.categories.length).toBe(10)

    const get = ipc.invoke('category-get', devFrame(), { categoryId: 'games' })
    expect(get.ok).toBe(true)
    expect(get.data.category.displayName).toBe('游戏')

    const create = ipc.invoke('category-create', devFrame(), { displayName: 'IPC 创建' })
    expect(create.ok).toBe(true)
    expect(create.data.category.kind).toBe('custom')
  })

  it('写成功广播 categories-changed；已销毁窗口被跳过；投递抛错不炸', () => {
    const create = ipc.invoke('category-create', devFrame(), { displayName: '广播测试' })
    expect(create.ok).toBe(true)
    const liveSend = windows[0].webContents.send
    expect(liveSend).toHaveBeenCalledWith(CATEGORIES_CHANGED_CHANNEL, {
      changeType: 'create', categoryId: create.data.category.id,
    })
    expect(windows[1].webContents.send).not.toHaveBeenCalled()

    // 投递抛错：不影响返回结果
    liveSend.mockImplementation(() => { throw new Error('send failed') })
    const second = ipc.invoke('category-create', devFrame(), { displayName: '广播测试2' })
    expect(second.ok).toBe(true)
  })

  it('失败的写操作不广播', () => {
    const liveSend = windows[0].webContents.send
    const bad = ipc.invoke('category-delete', devFrame(), { categoryId: 'games', expectedVersion: 1 })
    expect(bad.ok).toBe(false)
    expect(liveSend).not.toHaveBeenCalled()
  })

  it('members 操作成功广播 changeType=members', () => {
    const db = new Database(dbPath)
    db.prepare('INSERT INTO games (id, jsonData, timestamp, version) VALUES (?, ?, NULL, NULL)')
      .run('g-ipc', JSON.stringify({ id: 'g-ipc', resourceType: 'game' }))
    db.close()
    const c = ipc.invoke('category-create', devFrame(), { displayName: '成员广播' }).data.category
    windows[0].webContents.send.mockClear()
    const add = ipc.invoke('category-members-add', devFrame(), {
      categoryId: c.id, members: [{ resourceType: 'game', resourceId: 'g-ipc' }],
    })
    expect(add.ok).toBe(true)
    expect(windows[0].webContents.send).toHaveBeenCalledWith(CATEGORIES_CHANGED_CHANNEL, {
      changeType: 'members', categoryId: c.id,
    })
  })
})

describe('遗留/非法 categoryId 在 IPC 层直接拒绝 (T19)', () => {
  const evilIds = ['test-game', 'games_page', 'x"y', '../../etc', 'a'.repeat(65)]
  const channelsWithCategoryId: Array<[string, (id: string) => any[]]> = [
    ['category-get', (id) => [{ categoryId: id }]],
    ['category-update', (id) => [{ categoryId: id, expectedVersion: 1, updates: { displayName: 'x' } }]],
    ['category-reset-system', (id) => [{ categoryId: id, expectedVersion: 1 }]],
    ['category-delete', (id) => [{ categoryId: id, expectedVersion: 1 }]],
    ['category-members-add', (id) => [{ categoryId: id, members: [{ resourceType: 'game', resourceId: 'r1' }] }]],
    ['category-members-remove', (id) => [{ categoryId: id, members: [{ resourceType: 'game', resourceId: 'r1' }] }]],
    ['category-members-list', (id) => [{ categoryId: id }]],
    ['category-tag-facets', (id) => [{ categoryId: id }]],
  ]

  it("categoryId='test-game' 等遗留 id → INVALID_INPUT（不是 CATEGORY_NOT_FOUND），repository 未触库", () => {
    const spies = [
      vi.spyOn(repo, 'getCategory'),
      vi.spyOn(repo, 'updateCategory'),
      vi.spyOn(repo, 'resetSystemCategory'),
      vi.spyOn(repo, 'deleteCategory'),
      vi.spyOn(repo, 'addMembers'),
      vi.spyOn(repo, 'removeMembers'),
      vi.spyOn(repo, 'listMembers'),
      vi.spyOn(repo, 'categoryTagFacets'),
    ]
    for (const id of evilIds) {
      for (const [channel, makeArgs] of channelsWithCategoryId) {
        const r = ipc.invoke(channel, devFrame(), ...makeArgs(id))
        expect(r.ok).toBe(false)
        expect(r.code).toBe('INVALID_INPUT')
      }
    }
    for (const s of spies) expect(s).not.toHaveBeenCalled()
  })

  it('reorder 列表包含遗留 id → INVALID_INPUT', () => {
    const spy = vi.spyOn(repo, 'reorderCategories')
    const r = ipc.invoke('category-reorder', devFrame(), {
      orderedIds: ['games', 'test-game'], expectedVersions: { games: 1, 'test-game': 1 },
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
    expect(spy).not.toHaveBeenCalled()
  })

  it('合法 custom-* id 但不存在 → 才是 CATEGORY_NOT_FOUND（区分于 INVALID_INPUT）', () => {
    const r = ipc.invoke('category-get', devFrame(), { categoryId: 'custom-1700000000000-abcdef12' })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('CATEGORY_NOT_FOUND')
  })
})

// ---------------------------------------------------------------------------
// Phase 14 / category Tag facets — 新 4 个读写通道
// ---------------------------------------------------------------------------

describe('Phase 14 与 category Tag facets 新通道 (T-X1)', () => {
  function insertGame(id: string) {
    const db = new Database(dbPath)
    try {
      db.prepare('INSERT OR REPLACE INTO games (id, jsonData, timestamp, version) VALUES (?, ?, NULL, NULL)')
        .run(id, JSON.stringify({ id, resourceType: 'game', name: id }))
    } finally {
      db.close()
    }
  }

  it('伪造 sender → UNAUTHORIZED 且 repository 未被调用（3 通道）', () => {
    const spies = [
      vi.spyOn(repo, 'getResourceCounts'),
      vi.spyOn(repo, 'listMembersHydrated'),
      vi.spyOn(repo, 'applyMembers'),
      vi.spyOn(repo, 'categoryTagFacets'),
    ]
    for (const [channel, input] of [
      ['category-resource-counts', undefined],
      ['category-members-hydrate', { categoryId: 'games' }],
      ['category-members-apply', { members: [], addCategoryIds: [], removeCategoryIds: [] }],
      ['category-tag-facets', { categoryId: 'games' }],
    ] as Array<[string, any]>) {
      const r = ipc.invoke(channel, evilOriginFrame(), input)
      expect(r.ok).toBe(false)
      expect(r.code).toBe('UNAUTHORIZED')
    }
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
  })

  it('counts 正常透传；读通道不广播', () => {
    const r = ipc.invoke('category-resource-counts', devFrame())
    expect(r.ok).toBe(true)
    expect(Object.keys(r.data.counts).length).toBe(10)
    const h = ipc.invoke('category-members-hydrate', devFrame(), { categoryId: 'custom-1234567890-deadbeef' })
    expect(h.code).toBe('CATEGORY_NOT_FOUND')
    expect(windows[0].webContents.send).not.toHaveBeenCalled()
  })

  it('Tag facets 成功投影；合法但不存在的分类失败关闭且不广播', () => {
    const db = new Database(dbPath)
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS games_page (
        id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL
      )`)
      db.prepare('INSERT INTO games (id, jsonData, timestamp, version) VALUES (?, ?, NULL, NULL)')
        .run('g-tag-facet', JSON.stringify({ id: 'g-tag-facet', resourceType: 'game', name: 'Tag facet' }))
      db.prepare('INSERT INTO games_page (id, resourceType, resourceId) VALUES (?, ?, ?)')
        .run('page-g-tag-facet', 'game', 'g-tag-facet')
      db.prepare(`INSERT INTO resource_tags
        (entityKind, resourceType, resourceId, tagDisplay, tagCanonical)
        VALUES (?, ?, ?, ?, ?)`)
        .run('resource', 'games', 'g-tag-facet', 'Cozy', 'cozy')
    } finally {
      db.close()
    }

    const result = ipc.invoke('category-tag-facets', devFrame(), { categoryId: 'games' })
    expect(result).toEqual({
      ok: true,
      data: {
        categoryId: 'games',
        facets: [{ tagCanonical: 'cozy', tagDisplay: 'Cozy', count: 1 }],
      },
    })
    const missing = ipc.invoke('category-tag-facets', devFrame(), { categoryId: 'custom-1700000000000-abcdef12' })
    expect(missing.ok).toBe(false)
    expect(missing.code).toBe('CATEGORY_NOT_FOUND')

    const revisionDb = new Database(dbPath)
    try {
      revisionDb.prepare('DELETE FROM search_index_state WHERE key = ?').run('tag_index_revision')
    } finally {
      revisionDb.close()
    }
    const unavailable = ipc.invoke('category-tag-facets', devFrame(), { categoryId: 'games' })
    expect(unavailable.ok).toBe(false)
    expect(unavailable.code).toBe('DATABASE_ERROR')
    expect(windows[0].webContents.send).not.toHaveBeenCalled()
  })

  it("hydrate/apply 传遗留 id（'test-game'/'games_page'/含引号）→ INVALID_INPUT 不触库", () => {
    const hydrateSpy = vi.spyOn(repo, 'listMembersHydrated')
    const applySpy = vi.spyOn(repo, 'applyMembers')
    for (const bad of ['test-game', 'games_page', 'x"y']) {
      expect(ipc.invoke('category-members-hydrate', devFrame(), { categoryId: bad }).code).toBe('INVALID_INPUT')
      expect(ipc.invoke('category-members-apply', devFrame(), {
        members: [{ resourceType: 'game', resourceId: 'g' }],
        addCategoryIds: [bad], removeCategoryIds: [],
      }).code).toBe('INVALID_INPUT')
      expect(ipc.invoke('category-members-apply', devFrame(), {
        members: [{ resourceType: 'game', resourceId: 'g' }],
        addCategoryIds: [], removeCategoryIds: [bad],
      }).code).toBe('INVALID_INPUT')
    }
    expect(hydrateSpy).not.toHaveBeenCalled()
    expect(applySpy).not.toHaveBeenCalled()
  })

  it('apply：重复 id / add-remove 重叠 / 501 成员 / 双空数组（空操作）→ INVALID_INPUT，零广播', () => {
    const c = ipc.invoke('category-create', devFrame(), { displayName: 'apply 入参' }).data.category
    windows[0].webContents.send.mockClear()
    const member = { resourceType: 'game', resourceId: 'g-1' }
    const cases = [
      { members: [member], addCategoryIds: [c.id, c.id], removeCategoryIds: [] },
      { members: [member], addCategoryIds: [c.id], removeCategoryIds: [c.id] },
      { members: Array.from({ length: 501 }, (_, i) => ({ resourceType: 'game', resourceId: `m-${i}` })), addCategoryIds: [c.id], removeCategoryIds: [] },
      { members: [member], addCategoryIds: [], removeCategoryIds: [] },
      { members: [member] }, // 缺数组字段（handler 层拒绝）
    ]
    for (const input of cases) {
      const r = ipc.invoke('category-members-apply', devFrame(), input)
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    }
    expect(windows[0].webContents.send).not.toHaveBeenCalled()
  })

  it('apply 成功 → categories-changed 恰好一次，payload { changeType: members }（无 categoryId）；失败零广播', () => {
    insertGame('g-apply')
    const c1 = ipc.invoke('category-create', devFrame(), { displayName: 'apply 广播甲' }).data.category
    const c2 = ipc.invoke('category-create', devFrame(), { displayName: 'apply 广播乙' }).data.category
    const liveSend = windows[0].webContents.send
    liveSend.mockClear()

    const ok = ipc.invoke('category-members-apply', devFrame(), {
      members: [{ resourceType: 'game', resourceId: 'g-apply' }],
      addCategoryIds: [c1.id, c2.id],
      removeCategoryIds: [],
    })
    expect(ok.ok).toBe(true)
    expect(ok.data.addedCount).toBe(2)
    expect(liveSend).toHaveBeenCalledTimes(1) // 跨 2 个分类仍恰好一次
    expect(liveSend).toHaveBeenCalledWith(CATEGORIES_CHANGED_CHANNEL, { changeType: 'members' })

    liveSend.mockClear()
    const fail = ipc.invoke('category-members-apply', devFrame(), {
      members: [{ resourceType: 'game', resourceId: 'not-exist' }],
      addCategoryIds: [c1.id],
      removeCategoryIds: [],
    })
    expect(fail.ok).toBe(false)
    expect(liveSend).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// Round 23C 批 1：父子层级 IPC 契约（广播恰好一次 / promotedChildren / ancestors）
// ---------------------------------------------------------------------------

describe('Round 23C 批 1：层级 IPC 与广播一致性', () => {
  it('successfulMoveBumpsVersionAndBroadcastsOnce（移动成功 version+1 且恰广播一次 update）', () => {
    const parent = ipc.invoke('category-create', devFrame(), { displayName: 'IPC 层级父' }).data.category
    const child = ipc.invoke('category-create', devFrame(), { displayName: 'IPC 层级子' }).data.category
    windows[0].webContents.send.mockClear()
    const mv = ipc.invoke('category-update', devFrame(), {
      categoryId: child.id, expectedVersion: 1, updates: { parentId: parent.id },
    })
    expect(mv.ok).toBe(true)
    expect(mv.data.category.parentId).toBe(parent.id)
    expect(mv.data.category.version).toBe(2)
    expect(windows[0].webContents.send).toHaveBeenCalledTimes(1)
    expect(windows[0].webContents.send).toHaveBeenCalledWith(CATEGORIES_CHANGED_CHANNEL, {
      changeType: 'update', categoryId: child.id,
    })
  })

  it('failedMoveEmitsZeroBroadcast（缺失父级 CATEGORY_INVALID_PARENT 且零广播）', () => {
    const child = ipc.invoke('category-create', devFrame(), { displayName: 'IPC 零广播子' }).data.category
    windows[0].webContents.send.mockClear()
    const bad = ipc.invoke('category-update', devFrame(), {
      categoryId: child.id, expectedVersion: 1, updates: { parentId: 'custom-170000000000-deadbeef' },
    })
    expect(bad.ok).toBe(false)
    expect(bad.code).toBe('CATEGORY_INVALID_PARENT')
    expect(windows[0].webContents.send).not.toHaveBeenCalled()
  })

  it('failedValidationEmitsZeroBroadcast（形状非法 INVALID_INPUT 且零广播）', () => {
    windows[0].webContents.send.mockClear()
    for (const updates of [{ parentId: 123 }, { parentId: 'test-game' }, {}]) {
      const r = ipc.invoke('category-update', devFrame(), {
        categoryId: 'games', expectedVersion: 1, updates,
      })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    }
    expect(windows[0].webContents.send).not.toHaveBeenCalled()
  })

  it('systemSetParentViaIpcRejectedWithCustomOnlyOperation（零广播）', () => {
    windows[0].webContents.send.mockClear()
    const r = ipc.invoke('category-update', devFrame(), {
      categoryId: 'games', expectedVersion: 1, updates: { parentId: null },
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('CUSTOM_ONLY_OPERATION')
    expect(windows[0].webContents.send).not.toHaveBeenCalled()
  })

  it('getCategoryReturnsAncestorsOverIpc（ancestors 根到直接父，根为空数组）', () => {
    const parent = ipc.invoke('category-create', devFrame(), { displayName: 'IPC 祖先父' }).data.category
    const child = ipc.invoke('category-create', devFrame(), { displayName: 'IPC 祖先子', parentId: parent.id }).data.category
    const got = ipc.invoke('category-get', devFrame(), { categoryId: child.id })
    expect(got.ok).toBe(true)
    expect(got.data.ancestors.map((a: { id: string }) => a.id)).toEqual([parent.id])
    expect(got.data.ancestors[0].displayName).toBe('IPC 祖先父')
    expect(ipc.invoke('category-get', devFrame(), { categoryId: parent.id }).data.ancestors).toEqual([])
  })

  it('deleteWithChildrenReturnsPromotedChildrenAndBroadcastsExactlyOnce（提升回执 + 恰一次 delete 广播）', () => {
    const parent = ipc.invoke('category-create', devFrame(), { displayName: 'IPC 删除父' }).data.category
    ipc.invoke('category-create', devFrame(), { displayName: 'IPC 提升子甲', parentId: parent.id })
    ipc.invoke('category-create', devFrame(), { displayName: 'IPC 提升子乙', parentId: parent.id })
    windows[0].webContents.send.mockClear()
    const del = ipc.invoke('category-delete', devFrame(), { categoryId: parent.id, expectedVersion: 1 })
    expect(del.ok).toBe(true)
    expect(del.data.promotedChildren).toBe(2)
    expect(del.data.removedMembers).toBe(0)
    expect(del.data.removedPending).toBe(0)
    // 清空后仅剩删除这一次广播
    expect(windows[0].webContents.send).toHaveBeenCalledTimes(1)
    expect(windows[0].webContents.send).toHaveBeenCalledWith(CATEGORIES_CHANGED_CHANNEL, {
      changeType: 'delete', categoryId: parent.id,
    })
  })
})
