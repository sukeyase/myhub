/**
 * T3: favorite-set 十步流程 / UPDATE 语义 / 反向伪造矩阵（Phase 12）
 *
 * 真实 repository + 真实 better-sqlite3 临时库。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import Database from 'better-sqlite3'
import { createSchemaDbFile, insertResourceRow, insertPageIndex, makeResourceJson, pageTableName } from './helpers/favorites-fixtures'

const require = createRequire(import.meta.url)
const repo = require('../../electron/database/favorites-repository')

let fixture: ReturnType<typeof createSchemaDbFile>
let db: Database.Database

beforeEach(() => {
  fixture = createSchemaDbFile()
  db = new Database(fixture.dbPath)
  repo.__setDbFactory(() => new Database(fixture.dbPath))
})

afterEach(() => {
  repo.__resetDbFactory()
  try { db.close() } catch { /* ignore */ }
  fixture.cleanup()
})

/** 原始行读取（不解析 jsonData）—— 供损坏 JSON 行断言使用 */
function rawRowOf(table: string, id: string): any {
  return db.prepare(`SELECT id, jsonData, timestamp, version FROM "${table}" WHERE id = ?`).get(id) as any
}

function rowOf(table: string, id: string): any {
  const r = rawRowOf(table, id)
  return r ? { ...r, obj: JSON.parse(r.jsonData) } : null
}

describe('T3: favorite-set UPDATE 语义与身份校验', () => {
  it('反向伪造：请求 audioFolder → 目标真实 audio 行 → 拒绝（查库前，步 3）', () => {
    insertResourceRow(db, 'audio', 'a1', makeResourceJson('audio', 'a1'))
    const r = repo.setFavorite({ resourceType: 'audioFolder', resourceId: 'a1', isFavorite: true })
    expect(r.code).toBe('UNSUPPORTED_RESOURCE_TYPE')
    expect(rowOf('audio', 'a1').obj.isFavorite).toBe(false)
  })

  it('伪造：请求 audio → 目标真实 audioFolder 行 → 拒绝（库内真实身份，步 8）', () => {
    insertResourceRow(db, 'audio', 'af1', makeResourceJson('audioFolder', 'af1'))
    const r = repo.setFavorite({ resourceType: 'audio', resourceId: 'af1', isFavorite: true })
    expect(r.code).toBe('UNSUPPORTED_RESOURCE_TYPE')
    expect(rowOf('audio', 'af1').obj.isFavorite).toBe(false)
  })

  it('别名等价：请求 video → 真实 movie 行 → 允许（规范身份一致）', () => {
    insertResourceRow(db, 'video', 'v1', makeResourceJson('movie', 'v1'))
    const r = repo.setFavorite({ resourceType: 'video', resourceId: 'v1', isFavorite: true })
    expect(r.ok).toBe(true)
    expect(r.data.resourceType).toBe('video')
    expect(rowOf('video', 'v1').obj.isFavorite).toBe(true)
    expect(rowOf('video', 'v1').obj.resourceType).toBe('movie') // 库内原始串不被改写
  })

  it('别名等价：请求 game / games → 真实 game 行 → 允许', () => {
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1'))
    expect(repo.setFavorite({ resourceType: 'game', resourceId: 'g1', isFavorite: true }).ok).toBe(true)
    expect(repo.setFavorite({ resourceType: 'games', resourceId: 'g1', isFavorite: false }).ok).toBe(true)
    expect(rowOf('games', 'g1').obj.isFavorite).toBe(false)
  })

  it('animation and videoFolder aliases update the same row', () => {
    insertResourceRow(db, 'videoFolder', 'vf1', makeResourceJson('animation', 'vf1'))
    expect(repo.setFavorite({ resourceType: 'animation', resourceId: 'vf1', isFavorite: true }).ok).toBe(true)
    expect(rowOf('videoFolder', 'vf1').obj.isFavorite).toBe(true)
    expect(repo.setFavorite({ resourceType: 'videoFolder', resourceId: 'vf1', isFavorite: false }).ok).toBe(true)
    expect(rowOf('videoFolder', 'vf1').obj.isFavorite).toBe(false)
  })

  it('库内身份与表矛盾（games 表内 novel 身份行）→ RESOURCE_TYPE_MISMATCH（步 7）', () => {
    insertResourceRow(db, 'games', 'gx', makeResourceJson('novel', 'gx'))
    const r = repo.setFavorite({ resourceType: 'game', resourceId: 'gx', isFavorite: true })
    expect(r.code).toBe('RESOURCE_TYPE_MISMATCH')
    expect(rowOf('games', 'gx').obj.isFavorite).toBe(false)
  })

  it('库内身份未知 → RESOURCE_TYPE_MISMATCH；库内 jsonData 损坏 → RESOURCE_TYPE_MISMATCH', () => {
    insertResourceRow(db, 'games', 'gu', makeResourceJson('mystery', 'gu'))
    expect(repo.setFavorite({ resourceType: 'game', resourceId: 'gu', isFavorite: true }).code).toBe('RESOURCE_TYPE_MISMATCH')
    insertResourceRow(db, 'games', 'gbad', '{bad')
    expect(repo.setFavorite({ resourceType: 'game', resourceId: 'gbad', isFavorite: true }).code).toBe('RESOURCE_TYPE_MISMATCH')
    expect(rawRowOf('games', 'gbad').jsonData).toBe('{bad') // 损坏行原样保留（原始 SQL 读取，不经 JSON.parse）
  })

  it('RESOURCE_NOT_FOUND：不创建新行', () => {
    const before = (db.prepare('SELECT COUNT(*) AS c FROM games').get() as any).c
    const r = repo.setFavorite({ resourceType: 'game', resourceId: 'ghost', isFavorite: true })
    expect(r.code).toBe('RESOURCE_NOT_FOUND')
    expect((db.prepare('SELECT COUNT(*) AS c FROM games').get() as any).c).toBe(before)
  })

  it('version 列逐字保持；timestamp 更新为写入时刻', () => {
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1'), { timestamp: '2020-01-01T00:00:00.000Z', version: '7' })
    const r = repo.setFavorite({ resourceType: 'game', resourceId: 'g1', isFavorite: true })
    expect(r.ok).toBe(true)
    const row = rowOf('games', 'g1')
    expect(row.version).toBe('7')
    expect(row.timestamp).not.toBe('2020-01-01T00:00:00.000Z')
  })

  it('jsonData 其余键逐键保持（只改 isFavorite）', () => {
    const original = makeResourceJson('game', 'g1', {
      rating: 4, comment: '好玩', tags: ['科幻', '🔥'],
      storageBinding: { kind: 'removable', volumeSerial: 'S1' },
      parentFolderId: null,
      customField: { nested: [1, 2, 3] },
    })
    insertResourceRow(db, 'games', 'g1', original)
    repo.setFavorite({ resourceType: 'game', resourceId: 'g1', isFavorite: true })
    const after = rowOf('games', 'g1').obj
    const expected = { ...original, isFavorite: true }
    expect(after).toEqual(expected)
  })

  it('UPDATE 不触碰页面索引；取消收藏后资源行仍在', () => {
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1', { isFavorite: true }))
    insertPageIndex(db, 'games', 'games', 'g1')
    const idxBefore = db.prepare(`SELECT * FROM "${pageTableName('games')}"`).all()
    const r = repo.setFavorite({ resourceType: 'game', resourceId: 'g1', isFavorite: false })
    expect(r.ok).toBe(true)
    expect(db.prepare(`SELECT * FROM "${pageTableName('games')}"`).all()).toEqual(idxBefore)
    const row = rowOf('games', 'g1')
    expect(row).toBeTruthy() // 取消收藏绝不删除资源
    expect(row.obj.isFavorite).toBe(false)
  })

  it('IMMEDIATE 锁竞争：外部写事务持锁时 → DATABASE_BUSY 无部分写入；释放后重试成功', () => {
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1'))
    repo.__setDbFactory(() => {
      const d = new Database(fixture.dbPath)
      d.pragma('busy_timeout = 50') // 快速失败，确定性
      return d
    })
    const external = new Database(fixture.dbPath)
    external.prepare('BEGIN IMMEDIATE').run()
    try {
      const busy = repo.setFavorite({ resourceType: 'game', resourceId: 'g1', isFavorite: true })
      expect(busy.code).toBe('DATABASE_BUSY')
      expect(busy.message).not.toMatch(/SQLITE|busy_timeout|C:\\/)
    } finally {
      external.prepare('COMMIT').run()
      external.close()
    }
    expect(rowOf('games', 'g1').obj.isFavorite).toBe(false) // 无部分写入
    const retry = repo.setFavorite({ resourceType: 'game', resourceId: 'g1', isFavorite: true })
    expect(retry.ok).toBe(true)
    expect(rowOf('games', 'g1').obj.isFavorite).toBe(true) // 终态 = 最后完成的 favorite-set
  })
})
