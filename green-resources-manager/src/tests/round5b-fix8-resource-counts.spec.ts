// @vitest-environment node
/**
 * Round 5B-Fix 8 — 桌宠资源计数错误语义（禁止把数据库错误伪装成“成功且全 0”）。
 *
 * 使用真实 better-sqlite3 :memory: 库 + 注入抛错的 db 适配器，覆盖：
 *  - 合法空表 → ok:true，计数 0；
 *  - 有数据 → 正确计数；
 *  - no such table（未初始化，按设计）→ 计数 0；
 *  - prepare 抛 malformed → ok:false PET_COUNT_DATABASE_ERROR（无伪造全 0）；
 *  - get 抛 closed → ok:false PET_COUNT_DATABASE_ERROR；
 *  - busy/locked → ok:false PET_COUNT_DATABASE_BUSY；
 *  - 错误信息脱敏（不泄露路径/SQL/堆栈/内部异常）；
 *  - 任一桶失败 → 整个快照失败（无部分成功 + 0 混合）；
 *  - 所有结束路径 finally close（close 恰好一次）。
 * 全部使用 :memory: / 临时目录，不访问真实 SaveData。
 */
import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')
const {
  getPetResourceCounts,
  isNoSuchTable,
  classifySqliteError,
  PET_COUNT_DATABASE_ERROR,
  PET_COUNT_DATABASE_BUSY,
} = require('../../electron/database/pet-resource-counts')

const RESOURCE_TABLES = ['games', 'manga', 'audio', 'novel', 'video', 'software', 'website', 'singleImage', 'other', 'videoFolder']

function makeMemoryDb() {
  const db = new Database(':memory:')
  for (const t of RESOURCE_TABLES) {
    db.exec(`CREATE TABLE IF NOT EXISTS "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  }
  function add(table: string, id: string) {
    db.prepare(`INSERT INTO "${table}" (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)`)
      .run(id, JSON.stringify({ id, resourceType: table, name: id }), new Date().toISOString(), '1')
  }
  return { db, add }
}

describe('Round 5B-Fix 8 — 计数正常 / 未初始化', () => {
  it('合法空表 → ok:true 且计数 0', () => {
    const { db } = makeMemoryDb()
    const r = getPetResourceCounts(() => db)
    expect(r.ok).toBe(true)
    expect(r.data).toEqual({ games: 0, novels: 0, videos: 0, images: 0, audios: 0, total: 0 })
  })

  it('有数据 → 正确计数', () => {
    const { db, add } = makeMemoryDb()
    add('games', 'g1'); add('games', 'g2')
    add('novel', 'n1')
    add('video', 'v1'); add('videoFolder', 'vf1')
    add('manga', 'm1'); add('singleImage', 'si1')
    add('audio', 'a1')
    const r = getPetResourceCounts(() => db)
    expect(r.ok).toBe(true)
    expect(r.data).toEqual({ games: 2, novels: 1, videos: 2, images: 2, audios: 1, total: 8 })
  })

  it('no such table（未初始化，按设计）→ 计数 0', () => {
    const db = new Database(':memory:') // 无任何资源表
    const r = getPetResourceCounts(() => db)
    expect(r.ok).toBe(true)
    expect(r.data.total).toBe(0)
    // isNoSuchTable 识别“no such table”
    expect(isNoSuchTable(new Error('no such table: games'))).toBe(true)
    expect(isNoSuchTable(new Error('database disk image is malformed'))).toBe(false)
  })
})

describe('Round 5B-Fix 8 — 数据库错误不得伪装为 0', () => {
  function makeThrowingDb(stage: 'prepare' | 'get', err: Error, closeFn?: () => void) {
    const stmt = {
      get: () => {
        if (stage === 'get') throw err
        return { c: 0 }
      },
    }
    return {
      prepare: () => {
        if (stage === 'prepare') throw err
        return stmt
      },
      close: closeFn || (() => {}),
    }
  }

  it('prepare 抛 malformed → ok:false PET_COUNT_DATABASE_ERROR（无伪造全 0）', () => {
    const r = getPetResourceCounts(() => makeThrowingDb('prepare', new Error('database disk image is malformed')) as never)
    expect(r.ok).toBe(false)
    expect(r.code).toBe(PET_COUNT_DATABASE_ERROR)
    expect(r.data).toBeUndefined()
  })

  it('get 抛 closed → ok:false PET_COUNT_DATABASE_ERROR', () => {
    const r = getPetResourceCounts(() => makeThrowingDb('get', new Error('database is closed')) as never)
    expect(r.ok).toBe(false)
    expect(r.code).toBe(PET_COUNT_DATABASE_ERROR)
    expect(r.data).toBeUndefined()
  })

  it('busy/locked → ok:false PET_COUNT_DATABASE_BUSY', () => {
    const r = getPetResourceCounts(() => makeThrowingDb('get', new Error('SQLITE_BUSY: database is locked')) as never)
    expect(r.ok).toBe(false)
    expect(r.code).toBe(PET_COUNT_DATABASE_BUSY)
    expect(r.data).toBeUndefined()
  })

  it('错误信息脱敏：不泄露路径/SQL/堆栈/内部异常', () => {
    const r = getPetResourceCounts(() => makeThrowingDb('prepare', new Error('C:\\secret\\db.sqlite boom\n  at fn (x:1:1)')) as never)
    expect(r.ok).toBe(false)
    expect(JSON.stringify(r)).not.toMatch(/[A-Za-z]:[\\/]/)
    expect(JSON.stringify(r)).not.toContain('secret')
    expect(JSON.stringify(r)).not.toContain('db.sqlite')
    expect(JSON.stringify(r)).not.toContain('at fn')
    expect(JSON.stringify(r)).not.toContain('boom')
  })

  it('任一计数桶失败 → 整个快照失败（无部分成功 + 0 混合）', () => {
    // 第一个桶（games）prepare 抛错 → 整个调用失败，绝不返回其他桶的 0
    const r = getPetResourceCounts(() => makeThrowingDb('prepare', new Error('malformed')) as never)
    expect(r.ok).toBe(false)
    expect(JSON.stringify(r)).not.toContain('"games":')
  })

  it('所有结束路径 finally close（close 恰好一次）', () => {
    const { db } = makeMemoryDb()
    let closed = 0
    const wrapper = {
      prepare: (s: string) => db.prepare(s),
      close: () => { closed++; db.close() },
    }
    const ok = getPetResourceCounts(() => wrapper as never)
    expect(ok.ok).toBe(true)
    expect(closed).toBe(1)

    closed = 0
    const fail = getPetResourceCounts(() => makeThrowingDb('prepare', new Error('malformed'), () => { closed++ }) as never)
    expect(fail.ok).toBe(false)
    expect(closed).toBe(1)
  })
})

describe('Round 5B-Fix 8 — classifySqliteError', () => {
  it('busy/locked → BUSY；其余 → DATABASE_ERROR', () => {
    expect(classifySqliteError(new Error('database is locked'))).toBe(PET_COUNT_DATABASE_BUSY)
    expect(classifySqliteError(new Error('SQLITE_LOCKED: ...'))).toBe(PET_COUNT_DATABASE_BUSY)
    expect(classifySqliteError(new Error('database disk image is malformed'))).toBe(PET_COUNT_DATABASE_ERROR)
    expect(classifySqliteError(new Error('no such table'))).toBe(PET_COUNT_DATABASE_ERROR)
  })
})
