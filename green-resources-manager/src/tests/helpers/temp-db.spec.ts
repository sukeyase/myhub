/**
 * temp-db 测试
 *
 * 验证临时数据库的创建、查询、关闭和清理。
 * 需要 better-sqlite3 已按 Node ABI 编译（运行 pretest:run 脚本）。
 */
import { describe, it, expect } from 'vitest'
import * as fs from 'node:fs'
import {
  createTempDatabase,
  createTempFileDatabase,
  createTestDatabaseWithSchema,
} from './temp-db'

describe('createTempDatabase (内存)', () => {
  it('创建内存数据库并执行基本操作', () => {
    const { db, path, close } = createTempDatabase()

    expect(path).toBe(':memory:')

    db.exec('CREATE TABLE test (id INTEGER PRIMARY KEY, name TEXT)')
    db.prepare('INSERT INTO test VALUES (?, ?)').run(1, 'alice')
    db.prepare('INSERT INTO test VALUES (?, ?)').run(2, 'bob')

    const rows = db.prepare('SELECT * FROM test ORDER BY id').all() as Array<{
      id: number
      name: string
    }>
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual({ id: 1, name: 'alice' })
    expect(rows[1]).toEqual({ id: 2, name: 'bob' })

    return close() // async close, 测试框架会等待 Promise
  })

  it('close() 后数据库不可再用', async () => {
    const { db, close } = createTempDatabase()
    db.exec('CREATE TABLE test (id INTEGER PRIMARY KEY)')

    await close()

    // 关闭后操作应抛出
    expect(() => db.prepare('SELECT * FROM test').all()).toThrow()
  })

  it('close() 返回 Promise', () => {
    const { close } = createTempDatabase()
    const result = close()
    expect(result).toBeInstanceOf(Promise)
    return result
  })
})

describe('createTempFileDatabase (文件)', () => {
  it('创建文件数据库，close 后文件被删除', async () => {
    const { db, path: dbPath, close } = createTempFileDatabase()

    // 数据库文件存在
    expect(dbPath).not.toBe(':memory:')
    expect(fs.existsSync(dbPath)).toBe(true)

    db.exec('CREATE TABLE data (key TEXT PRIMARY KEY, value TEXT)')
    db.prepare('INSERT INTO data VALUES (?, ?)').run('k', 'v')

    const row = db.prepare('SELECT * FROM data').get() as {
      key: string
      value: string
    }
    expect(row).toEqual({ key: 'k', value: 'v' })

    await close()

    // close 后数据库文件已被清理
    expect(fs.existsSync(dbPath)).toBe(false)
  })

  it('close() 后临时目录也被删除', async () => {
    const { path: dbPath, tempDir, close } = createTempFileDatabase()

    expect(tempDir).toBeDefined()
    const dirPath = tempDir!.path

    if (process.platform === 'win32') {
      // Windows 上可能存在文件锁延迟，清理结果取决于 better-sqlite3 释放速度
      // 但至少 close 已经同步执行了 rmSync
    }

    await close()

    // 临时目录已被清理
    expect(fs.existsSync(dirPath)).toBe(false)
  })

  it('可以创建多个独立的文件数据库', async () => {
    const a = createTempFileDatabase()
    const b = createTempFileDatabase()

    expect(a.path).not.toBe(b.path)

    a.db.exec('CREATE TABLE a (x INTEGER)')
    b.db.exec('CREATE TABLE b (y INTEGER)')

    a.db.prepare('INSERT INTO a VALUES (1)').run()
    b.db.prepare('INSERT INTO b VALUES (2)').run()

    expect((a.db.prepare('SELECT * FROM a').get() as any).x).toBe(1)
    expect((b.db.prepare('SELECT * FROM b').get() as any).y).toBe(2)

    await a.close()
    await b.close()
  })
})

describe('createTestDatabaseWithSchema', () => {
  it('包含完整预置表结构', () => {
    const { db, close } = createTestDatabaseWithSchema()

    // 所有资源表存在
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all() as Array<{ name: string }>
    const names = tables.map((t) => t.name)

    expect(names).toContain('games')
    expect(names).toContain('manga')
    expect(names).toContain('audio')
    expect(names).toContain('novel')
    expect(names).toContain('video')
    expect(names).toContain('software')
    expect(names).toContain('website')
    expect(names).toContain('singleImage')
    expect(names).toContain('other')
    expect(names).toContain('videoFolder')
    expect(names).toContain('page_index')
    expect(names).toContain('settings')
    expect(names).toContain('achievements')

    return close()
  })

  it('可以在 games 表中插入和查询资源', () => {
    const { db, close } = createTestDatabaseWithSchema()

    db.prepare('INSERT INTO games (id, jsonData) VALUES (?, ?)').run(
      'game-1',
      JSON.stringify({ name: 'Test Game', tags: ['rpg'] }),
    )

    const row = db.prepare('SELECT * FROM games WHERE id = ?').get('game-1') as any
    expect(row.id).toBe('game-1')
    expect(JSON.parse(row.jsonData)).toEqual({ name: 'Test Game', tags: ['rpg'] })

    return close()
  })

  it('在 page_index 中支持多对多关系', () => {
    const { db, close } = createTestDatabaseWithSchema()

    db.prepare('INSERT INTO page_index (pageId, resourceType, resourceId) VALUES (?, ?, ?)').run(
      'home',
      'games',
      'game-1',
    )
    db.prepare('INSERT INTO page_index (pageId, resourceType, resourceId) VALUES (?, ?, ?)').run(
      'home',
      'manga',
      'manga-1',
    )

    const rows = db
      .prepare('SELECT * FROM page_index WHERE pageId = ?')
      .all('home') as Array<any>
    expect(rows).toHaveLength(2)

    return close()
  })
})
