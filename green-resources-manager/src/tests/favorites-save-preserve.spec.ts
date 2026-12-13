/**
 * T9: isFavorite 单写入口 / IMMEDIATE 原子性 / 双契约载荷（Phase 12）
 *
 * 真实 sqlite.js（__setTestDbPath 注入临时文件库）+ 真实 favorites-repository。
 * Round 5B-Fix 8：禁止读取、stat、hash 或修改真实 SaveData（真实 database.db
 * 指纹在测试进程外由独立验收命令计算）。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import Database from 'better-sqlite3'
import * as fs from 'node:fs'
import { createSchemaDbFile, insertResourceRow, insertPageIndex, makeResourceJson, pageTableName } from './helpers/favorites-fixtures'

const require = createRequire(import.meta.url)
const sqlite = require('../../electron/database/sqlite')
const repo = require('../../electron/database/favorites-repository')

let fixture: ReturnType<typeof createSchemaDbFile>
let db: Database.Database

beforeEach(() => {
  fixture = createSchemaDbFile()
  sqlite.__setTestDbPath(fixture.dbPath)
  repo.__setDbFactory(() => new Database(fixture.dbPath))
  db = new Database(fixture.dbPath)
})

afterEach(() => {
  sqlite.__resetTestDbPath()
  repo.__resetDbFactory()
  try { db.close() } catch { /* ignore */ }
  fixture.cleanup()
})

function objOf(table: string, id: string): any {
  const r = db.prepare(`SELECT jsonData FROM "${table}" WHERE id = ?`).get(id) as any
  return r ? JSON.parse(r.jsonData) : null
}
function rawRow(table: string, id: string): any {
  return db.prepare(`SELECT id, jsonData, timestamp, version FROM "${table}" WHERE id = ?`).get(id)
}

describe('T9: 普通保存保留数据库权威 isFavorite', () => {
  it('A: favorite-set true 后，陈旧普通对象 payload(favorite=false, rating=5) 保存 → 终态 true & rating=5', async () => {
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1', { rating: 1, isFavorite: false }))
    const stale = makeResourceJson('game', 'g1', { rating: 5, isFavorite: false }) // 捕获旧 payload
    expect(repo.setFavorite({ resourceType: 'game', resourceId: 'g1', isFavorite: true }).ok).toBe(true)
    const r = await sqlite.saveResourceToTable('game', stale)
    expect(r.ok).toBe(true)
    const after = objOf('games', 'g1')
    expect(after.isFavorite).toBe(true)   // 收藏未被陈旧 payload 回退
    expect(after.rating).toBe(5)          // 其他字段正常保存
  })

  it('A-包装: 同场景 { id, jsonData: string } 陈旧包装 payload → 终态仍 true & rating=5（v4 失效场景）', async () => {
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1', { rating: 1, isFavorite: false }))
    const staleJson = JSON.stringify(makeResourceJson('game', 'g1', { rating: 5, isFavorite: false }))
    expect(repo.setFavorite({ resourceType: 'game', resourceId: 'g1', isFavorite: true }).ok).toBe(true)
    const r = await sqlite.saveResourceToTable('game', { id: 'g1', jsonData: staleJson })
    expect(r.ok).toBe(true)
    const after = objOf('games', 'g1')
    expect(after.isFavorite).toBe(true)
    expect(after.rating).toBe(5)
  })

  it('B: 普通保存 rating=5 先、favorite-set true 后 → true & rating=5', async () => {
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1', { rating: 1, isFavorite: false }))
    await sqlite.saveResourceToTable('game', makeResourceJson('game', 'g1', { rating: 5, isFavorite: false }))
    expect(repo.setFavorite({ resourceType: 'game', resourceId: 'g1', isFavorite: true }).ok).toBe(true)
    const after = objOf('games', 'g1')
    expect(after.isFavorite).toBe(true)
    expect(after.rating).toBe(5)
  })

  it('C: 取消收藏反向：favorite-set false 后，陈旧 payload(favorite=true) 保存 → 保持 false', async () => {
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1', { isFavorite: true }))
    const stale = makeResourceJson('game', 'g1', { isFavorite: true })
    expect(repo.setFavorite({ resourceType: 'game', resourceId: 'g1', isFavorite: false }).ok).toBe(true)
    await sqlite.saveResourceToTable('game', stale)
    expect(objOf('games', 'g1').isFavorite).toBe(false)
  })

  it('C-包装: 包装格式陈旧 true payload → 保持 false', async () => {
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1', { isFavorite: true }))
    const staleJson = JSON.stringify(makeResourceJson('game', 'g1', { isFavorite: true }))
    repo.setFavorite({ resourceType: 'game', resourceId: 'g1', isFavorite: false })
    await sqlite.saveResourceToTable('game', { id: 'g1', jsonData: staleJson })
    expect(objOf('games', 'g1').isFavorite).toBe(false)
  })

  it('D: savePageResources 陈旧 favorite payload vs 已先行 favorite-set → 不回退 + 页面索引完整重建', async () => {
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1', { isFavorite: false }))
    insertResourceRow(db, 'games', 'g2', makeResourceJson('game', 'g2', { isFavorite: false }))
    insertPageIndex(db, 'games', 'games', 'g1')
    insertPageIndex(db, 'games', 'games', 'g2')
    expect(repo.setFavorite({ resourceType: 'game', resourceId: 'g1', isFavorite: true }).ok).toBe(true)
    const stalePage = [
      makeResourceJson('game', 'g1', { isFavorite: false, rating: 9 }),
      makeResourceJson('game', 'g2', { isFavorite: false, rating: 8 }),
    ]
    const r = await sqlite.savePageResources('games', stalePage)
    expect(r.ok).toBe(true)
    expect(objOf('games', 'g1').isFavorite).toBe(true)  // 收藏不回退
    expect(objOf('games', 'g1').rating).toBe(9)
    expect(objOf('games', 'g2').isFavorite).toBe(false)
    const idx = db.prepare(`SELECT resourceId FROM "${pageTableName('games')}" ORDER BY resourceId`).all() as any[]
    expect(idx.map((x) => x.resourceId)).toEqual(['g1', 'g2']) // 索引完整重建
  })

  it('E: 新资源严格 boolean true → 保存 true', async () => {
    await sqlite.saveResourceToTable('game', makeResourceJson('game', 'new1', { isFavorite: true }))
    expect(objOf('games', 'new1').isFavorite).toBe(true)
  })

  it('E: 新资源缺失 / "true" / 1 → 一律 false', async () => {
    const noKey = makeResourceJson('game', 'n1')
    delete (noKey as any).isFavorite
    await sqlite.saveResourceToTable('game', noKey)
    expect(objOf('games', 'n1').isFavorite).toBe(false)
    await sqlite.saveResourceToTable('game', makeResourceJson('game', 'n2', { isFavorite: 'true' }))
    expect(objOf('games', 'n2').isFavorite).toBe(false)
    await sqlite.saveResourceToTable('game', makeResourceJson('game', 'n3', { isFavorite: 1 }))
    expect(objOf('games', 'n3').isFavorite).toBe(false)
  })

  it('E-容器: 新建 audioFolder / videoFolder 行传严格 true → 强制 false', async () => {
    await sqlite.saveResourceToTable('audioFolder', makeResourceJson('audioFolder', 'af1', { isFavorite: true }))
    expect(objOf('audio', 'af1').isFavorite).toBe(false)
    await sqlite.saveResourceToTable('animation', makeResourceJson('animation', 'vf1', { isFavorite: true }))
    expect(objOf('videoFolder', 'vf1').isFavorite).toBe(false)
  })

  it('F1: 既有行 JSON 损坏 → saveResourceToTable 结构化 EXISTING_ROW_CORRUPTED，不写入', async () => {
    insertResourceRow(db, 'games', 'gbad', '{bad')
    const r = await sqlite.saveResourceToTable('game', makeResourceJson('game', 'gbad', { rating: 5 }))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('EXISTING_ROW_CORRUPTED')
    expect(r.message).not.toMatch(/at |stack|C:\\/)
    expect((rawRow('games', 'gbad') as any).jsonData).toBe('{bad') // 未被覆盖
  })

  it('F2: savePageResources 含损坏既有行 → 整事务回滚（其他资源与页面索引不被部分修改）', async () => {
    insertResourceRow(db, 'games', 'gok', makeResourceJson('game', 'gok', { rating: 1 }))
    insertResourceRow(db, 'games', 'gbad', '{bad')
    insertPageIndex(db, 'games', 'games', 'gok')
    const idxBefore = db.prepare(`SELECT * FROM "${pageTableName('games')}"`).all()
    const r = await sqlite.savePageResources('games', [
      makeResourceJson('game', 'gok', { rating: 99 }),
      makeResourceJson('game', 'gbad', { rating: 5 }),
    ])
    expect(r.ok).toBe(false)
    expect(r.code).toBe('EXISTING_ROW_CORRUPTED')
    expect(objOf('games', 'gok').rating).toBe(1)         // 回滚：gok 未被写入
    expect((rawRow('games', 'gbad') as any).jsonData).toBe('{bad')
    expect(db.prepare(`SELECT * FROM "${pageTableName('games')}"`).all()).toEqual(idxBefore) // 索引未清空
  })

  it('包装体损坏 → INVALID_INPUT 不写库', async () => {
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1', { rating: 1 }))
    const r = await sqlite.saveResourceToTable('game', { id: 'g1', jsonData: '{not valid' })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('INVALID_INPUT')
    expect(objOf('games', 'g1').rating).toBe(1)
  })

  it('包装体解析为数组 / null → INVALID_INPUT', async () => {
    const r1 = await sqlite.saveResourceToTable('game', { id: 'x1', jsonData: '[1,2,3]' })
    expect(r1.code).toBe('INVALID_INPUT')
    const r2 = await sqlite.saveResourceToTable('game', { id: 'x2', jsonData: 'null' })
    expect(r2.code).toBe('INVALID_INPUT')
    expect(rawRow('games', 'x1')).toBeUndefined()
    expect(rawRow('games', 'x2')).toBeUndefined()
  })

  it('G: settings/user 保存不经 preserve helper（isFavorite 等字段原样直通）', async () => {
    const r = await sqlite.saveResourceToTable('settings', {
      id: 'main',
      jsonData: JSON.stringify({ theme: 'dark', isFavorite: 'weird-value' }),
    })
    expect(r.ok).toBe(true)
    const row = db.prepare(`SELECT jsonData FROM settings WHERE id = 'main'`).get() as any
    expect(JSON.parse(row.jsonData)).toEqual({ theme: 'dark', isFavorite: 'weird-value' }) // 原样，无收藏归一
    const u = await sqlite.saveResourceToTable('user', { id: 'main', jsonData: JSON.stringify({ nickname: '测试' }) })
    expect(u.ok).toBe(true)
  })

  it('keeps existing resource and profile row IDs stable across edits', async () => {
    const rowId = (table: 'games' | 'settings', id: string) =>
      db.prepare(`SELECT rowid AS rowId FROM "${table}" WHERE id = ?`).get(id)
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1'))
    const resourceRowId = rowId('games', 'g1')
    expect(resourceRowId).toEqual({ rowId: expect.any(Number) })

    expect(await sqlite.saveResourceToTable('game', makeResourceJson('game', 'g1', { rating: 2 }))).toEqual({ ok: true })
    expect(rowId('games', 'g1')).toEqual(resourceRowId)

    expect(await sqlite.savePageResources('games', [makeResourceJson('game', 'g1', { rating: 4 })])).toEqual({ ok: true })
    expect(rowId('games', 'g1')).toEqual(resourceRowId)
    expect(objOf('games', 'g1').rating).toBe(4)

    expect(await sqlite.saveSettingsToSqlite({ theme: 'a' })).toEqual({ ok: true })
    const profileRowId = rowId('settings', 'main')
    expect(profileRowId).toEqual({ rowId: expect.any(Number) })

    const jsonData = '{"theme":"b", "legacyValue":true}'
    const timestamp = '2026-07-01T12:00:00.000Z'
    expect(await sqlite.saveResourceToTable('settings', { id: 'main', jsonData, timestamp, version: 'legacy' })).toEqual({ ok: true })
    expect(rowId('settings', 'main')).toEqual(profileRowId)
    expect(rawRow('settings', 'main')).toEqual({ id: 'main', jsonData, timestamp, version: 'legacy' })
  })


  it('容器既有行历史 isFavorite=true 被普通保存被动保留（不隐式清洗）', async () => {
    insertResourceRow(db, 'audio', 'af1', makeResourceJson('audioFolder', 'af1', { isFavorite: true }))
    await sqlite.saveResourceToTable('audioFolder', makeResourceJson('audioFolder', 'af1', { isFavorite: false, description: '更新' }))
    const after = objOf('audio', 'af1')
    expect(after.isFavorite).toBe(true)   // 历史值被动保留
    expect(after.description).toBe('更新')
  })

  it('version/timestamp 语义：显式传入保留；未传 version→null、timestamp 生成', async () => {
    await sqlite.saveResourceToTable('game', { ...makeResourceJson('game', 'g1'), timestamp: '2020-05-05T00:00:00.000Z', version: 'v9' })
    let row = rawRow('games', 'g1') as any
    expect(row.timestamp).toBe('2020-05-05T00:00:00.000Z')
    expect(row.version).toBe('v9')
    await sqlite.saveResourceToTable('game', makeResourceJson('game', 'g2'))
    row = rawRow('games', 'g2') as any
    expect(row.version).toBeNull()
    expect(typeof row.timestamp).toBe('string')
  })

  it('传入对象与原始 jsonData 字符串不被修改', async () => {
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1', { isFavorite: true }))
    const plain = makeResourceJson('game', 'g1', { isFavorite: false, rating: 5 })
    const snapshot = JSON.stringify(plain)
    await sqlite.saveResourceToTable('game', plain)
    expect(JSON.stringify(plain)).toBe(snapshot) // 深拷贝，未被改写

    const jsonStr = JSON.stringify(makeResourceJson('game', 'g1', { isFavorite: false }))
    const wrapper = { id: 'g1', jsonData: jsonStr }
    await sqlite.saveResourceToTable('game', wrapper)
    expect(wrapper.jsonData).toBe(jsonStr) // 原字符串引用未变
  })

  it('身份校验：videoFolder 目标表伪造 video 叶子身份 → INVALID_INPUT', async () => {
    const r = await sqlite.saveResourceToTable('videoFolder', { id: 'vf1', jsonData: JSON.stringify(makeResourceJson('video', 'vf1', { isFavorite: true })) })
    expect(r.code).toBe('INVALID_INPUT')
    expect(rawRow('videoFolder', 'vf1')).toBeUndefined() // 不得保存
  })

  it('身份校验：audio 请求 + 包装体伪造 audioFolder → INVALID_INPUT', async () => {
    const r = await sqlite.saveResourceToTable('audio', { id: 'a1', jsonData: JSON.stringify(makeResourceJson('audioFolder', 'a1', { isFavorite: true })) })
    expect(r.code).toBe('INVALID_INPUT')
    expect(rawRow('audio', 'a1')).toBeUndefined()
  })

  it('身份校验：audioFolder 请求 + 内层缺 resourceType + 传 true → 按请求身份识别为容器，落库 false', async () => {
    const inner = makeResourceJson('audioFolder', 'af9', { isFavorite: true })
    delete (inner as any).resourceType
    const r = await sqlite.saveResourceToTable('audioFolder', { id: 'af9', jsonData: JSON.stringify(inner) })
    expect(r.ok).toBe(true)
    expect(objOf('audio', 'af9').isFavorite).toBe(false) // 不得依赖 audio 表默认叶子身份
  })

  it('身份校验：未知内层身份 → INVALID_INPUT，绝不以 isFavorite=true 写入', async () => {
    const r = await sqlite.saveResourceToTable('game', makeResourceJson('mystery-type', 'gm', { isFavorite: true }))
    expect(r.code).toBe('INVALID_INPUT')
    expect(rawRow('games', 'gm')).toBeUndefined()
  })

  it('合法 audio/audioFolder 共表保存均保持原有行为（各写各行）', async () => {
    await sqlite.saveResourceToTable('audio', makeResourceJson('audio', 'a1', { isFavorite: true }))
    await sqlite.saveResourceToTable('audioFolder', makeResourceJson('audioFolder', 'af1'))
    expect(objOf('audio', 'a1').resourceType).toBe('audio')
    expect(objOf('audio', 'a1').isFavorite).toBe(true)
    expect(objOf('audio', 'af1').resourceType).toBe('audioFolder')
    expect(objOf('audio', 'af1').isFavorite).toBe(false)
  })

  it('IMMEDIATE 锁：外部写事务持锁时 favorite-set → DATABASE_BUSY；释放后终态 = 最后完成的 favorite-set', () => {
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1'))
    repo.__setDbFactory(() => {
      const d = new Database(fixture.dbPath)
      d.pragma('busy_timeout = 50')
      return d
    })
    const external = new Database(fixture.dbPath)
    external.prepare('BEGIN IMMEDIATE').run()
    try {
      const busy = repo.setFavorite({ resourceType: 'game', resourceId: 'g1', isFavorite: true })
      expect(busy.code).toBe('DATABASE_BUSY')
    } finally {
      external.prepare('COMMIT').run()
      external.close()
    }
    expect(objOf('games', 'g1').isFavorite).toBe(false) // 被锁期间零写入
    expect(repo.setFavorite({ resourceType: 'game', resourceId: 'g1', isFavorite: true }).ok).toBe(true)
    expect(objOf('games', 'g1').isFavorite).toBe(true)
  })

  it('连接生命周期：成功与失败路径后临时库目录均可删除（Windows 句柄验证）', async () => {
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1'))
    insertResourceRow(db, 'games', 'gbad', '{bad')
    await sqlite.saveResourceToTable('game', makeResourceJson('game', 'g1', { rating: 2 }))          // 成功路径
    await sqlite.saveResourceToTable('game', makeResourceJson('game', 'gbad'))                       // EXISTING_ROW_CORRUPTED 路径
    await sqlite.saveResourceToTable('game', { id: 'g1', jsonData: '{broken' })                      // INVALID_INPUT 路径
    await sqlite.savePageResources('games', [makeResourceJson('game', 'gbad')])                      // 事务回滚路径
    db.close()
    expect(() => fs.rmSync(fixture.dir, { recursive: true })).not.toThrow()
    fixture = createSchemaDbFile() // 供 afterEach 清理
    sqlite.__setTestDbPath(fixture.dbPath)
    db = new Database(fixture.dbPath)
  })
})
it('publishes only a committed name change and rejects a stale edit atomically', async () => {
  insertResourceRow(db, 'games', 'rename', makeResourceJson('game', 'rename', { name: 'Original', isFavorite: true }))
  const events: Array<{ resourceType: string; resourceId: string; name: string }> = []
  const publish = (event: typeof events[number]) => {
    expect(objOf('games', 'rename').name).toBe(event.name)
    events.push(event)
  }
  const save = (name: string, expectedName: string) => sqlite.saveResourceToTable(
    'game', makeResourceJson('game', 'rename', { name, isFavorite: false }), undefined, publish, expectedName,
  )

  expect(await save('First window', 'Original')).toMatchObject({ ok: true })
  expect(await save('Second window', 'Original')).toMatchObject({ ok: false, code: 'RESOURCE_NAME_CONFLICT' })
  expect(await save('First window', 'First window')).toMatchObject({ ok: true })
  expect(objOf('games', 'rename')).toMatchObject({ name: 'First window', isFavorite: true })
  expect(events).toEqual([{ resourceType: 'games', resourceId: 'rename', name: 'First window' }])
})

it('rejects a stale edit of a removed management record without recreating it', async () => {
  const resourceId = 'removed-before-stale-save'
  const originalName = 'Original'
  insertResourceRow(db, 'games', resourceId, makeResourceJson('game', resourceId, { name: originalName }))
  db.prepare('DELETE FROM games WHERE id = ?').run(resourceId)

  const events: unknown[] = []
  const draft = makeResourceJson('game', resourceId, { name: 'Unsaved draft' })
  expect(await sqlite.saveResourceToTable(
    'game', draft, undefined, (event: unknown) => events.push(event), originalName,
  )).toEqual({
    ok: false,
    code: 'RESOURCE_NOT_FOUND',
    message: '资源管理记录已不存在，请复制草稿内容后关闭编辑。',
  })

  expect(rawRow('games', resourceId)).toBeUndefined()
  expect(events).toEqual([])
})

it('merges disjoint same-title metadata edits and rejects overlapping tags atomically', async () => {
  const id = 'concurrent-metadata'
  const original = makeResourceJson('novel', id, { name: 'Same title', tags: ['base'], author: 'Before', comment: 'Private note', isFavorite: true })
  insertResourceRow(db, 'novel', id, original)
  const save = (update: Record<string, unknown>, before: Record<string, unknown>) => sqlite.saveResourceToTable(
    'novel', { ...original, ...update }, undefined, undefined, { kind: 'resource-fields', before },
  )
  expect(await save({ tags: ['base', 'first'] }, { tags: ['base'] })).toMatchObject({ ok: true })
  expect(await save({ author: 'Second' }, { author: 'Before' })).toMatchObject({
    ok: true, persisted: { tags: ['base', 'first'], author: 'Second', comment: 'Private note', isFavorite: true },
  })
  expect(await save({ tags: ['stale'], author: 'Lost' }, { tags: ['base'], author: 'Second' })).toMatchObject({
    ok: false, code: 'RESOURCE_FIELDS_CONFLICT',
  })
  expect(objOf('novel', id)).toMatchObject({ tags: ['base', 'first'], author: 'Second', comment: 'Private note' })

  const persistedBeforeNoop = rawRow('novel', id)
  expect(await save({}, {})).toMatchObject({ ok: true, persisted: { author: 'Second', tags: ['base', 'first'] } })
  expect(rawRow('novel', id)).toEqual(persistedBeforeNoop)
  expect(await save({ isFavorite: false }, { isFavorite: true })).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
  expect(rawRow('novel', id)).toEqual(persistedBeforeNoop)
})

it('accepts a hydrated blank description over a stored null while rejecting a competing change', async () => {
  const id = 'null-description'
  const row = makeResourceJson('novel', id, { description: null })
  insertResourceRow(db, 'novel', id, row)
  const save = (description: string) => sqlite.saveResourceToTable(
    'novel', { ...row, description }, undefined, undefined, { kind: 'resource-fields', before: { description: '' } },
  )

  expect(await save('First edit')).toMatchObject({ ok: true, persisted: { description: 'First edit' } })
  expect(await save('Stale edit')).toMatchObject({ ok: false, code: 'RESOURCE_FIELDS_CONFLICT' })
  expect(objOf('novel', id).description).toBe('First edit')
})

it('requires rebind to change a bound resource path without blocking metadata or unbound paths', async () => {
  const id = 'bound-edit'
  const binding = {
    version: 1, stableId: 'fixture-volume', identitySource: 'volume-guid', identityReliable: true,
    relativePath: 'books\\bound.txt', createdAt: '2026-01-01T00:00:00.000Z',
  }
  const row = makeResourceJson('novel', id, { resourcePath: 'D:\\books\\bound.txt', storageBinding: binding })
  insertResourceRow(db, 'novel', id, row)
  const save = (update: Record<string, unknown>, before: Record<string, unknown>) => sqlite.saveResourceToTable(
    'novels', { ...row, ...update }, undefined, undefined, { kind: 'resource-fields', before },
  )
  const replacement = 'E:\\books\\new.txt'

  expect(await save({ resourcePath: replacement, description: 'Do not partially save' }, {
    description: row.description, resourcePath: row.resourcePath,
  })).toMatchObject({ ok: false, code: 'RESOURCE_PATH_REBIND_REQUIRED' })
  expect(objOf('novel', id)).toMatchObject({ resourcePath: row.resourcePath, description: row.description, storageBinding: binding })

  expect(await save({ description: 'Allowed metadata' }, {
    resourcePath: row.resourcePath, description: row.description,
  })).toMatchObject({ ok: true, persisted: { resourcePath: row.resourcePath, description: 'Allowed metadata', storageBinding: binding } })

  const unbound = makeResourceJson('novel', 'unbound-edit', { resourcePath: row.resourcePath, storageBinding: null })
  insertResourceRow(db, 'novel', 'unbound-edit', unbound)
  expect(await sqlite.saveResourceToTable('novel', { ...unbound, resourcePath: replacement }, undefined, undefined,
    { kind: 'resource-fields', before: { resourcePath: row.resourcePath } },
  )).toMatchObject({ ok: true, persisted: { resourcePath: replacement } })
})
