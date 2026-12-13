/**
 * T1: favorites-repository.listFavorites 测试（Phase 12）
 *
 * - 真实 better-sqlite3 + 生产 schema 临时库（malformed JSON 行为不 mock）
 * - pages 表全程为空（证明不依赖 pages 表）
 * - audioFolder 排除仅由 JS 行级身份校验完成
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import Database from 'better-sqlite3'
import {
  createSchemaDbFile, insertResourceRow, insertPageIndex, makeResourceJson, LEAF_MATRIX,
} from './helpers/favorites-fixtures'
// 真实资源类（getSaveData 真链）
import { Game } from '@resources/game.ts'
import { Software } from '@resources/soft.ts'
import { Manga } from '@resources/manga.ts'
import { SingleImage } from '@resources/singleImage.ts'
import { Video } from '@resources/video.ts'
import { Novel } from '@resources/novel.ts'
import { Website } from '@resources/website.ts'
import { Audio } from '@resources/audio.ts'
import { Other } from '@resources/other.ts'

const require = createRequire(import.meta.url)
const repo = require('../../electron/database/favorites-repository')

const LEAF_CLASSES: Record<string, any> = {
  games: Game, software: Software, manga: Manga, singleImage: SingleImage,
  video: Video, novel: Novel, website: Website, audio: Audio, other: Other,
}

const ALL_PAGE_IDS = ['games', 'software', 'images', 'single-image', 'videos', 'anime-series', 'novels', 'websites', 'audio', 'other']

let fixture: ReturnType<typeof createSchemaDbFile>
let db: Database.Database

beforeEach(() => {
  fixture = createSchemaDbFile(['custom-1700000000000-abcdef12'])
  db = new Database(fixture.dbPath)
  repo.__setDbFactory(() => new Database(fixture.dbPath))
})

afterEach(() => {
  repo.__resetDbFactory()
  try { db.close() } catch { /* ignore */ }
  fixture.cleanup()
})

function listAll(input?: any) {
  return repo.listFavorites(input ?? { pageIds: ALL_PAGE_IDS })
}

describe('T1: listFavorites', () => {
  it('9 个叶子类经真实 getSaveData 写入 → 全部返回，身份与 pageId 正确（pages 表为空）', () => {
    expect((db.prepare('SELECT COUNT(*) AS c FROM pages').get() as any).c).toBe(0)
    for (const leaf of LEAF_MATRIX) {
      const Cls = LEAF_CLASSES[leaf.identity]
      const inst = Cls.fromJSON(makeResourceJson(leaf.rawType, `leaf-${leaf.identity}`))
      inst.isFavorite.value = true
      const data = inst.getSaveData()
      insertResourceRow(db, leaf.table, `leaf-${leaf.identity}`, data)
      insertPageIndex(db, leaf.pageId, leaf.table, `leaf-${leaf.identity}`)
    }
    const r = listAll()
    expect(r.ok).toBe(true)
    expect(r.data.items.length).toBe(9)
    for (const leaf of LEAF_MATRIX) {
      const hit = r.data.items.find((x: any) => x.id === `leaf-${leaf.identity}`)
      expect(hit, leaf.identity).toBeTruthy()
      expect(hit.resourceType).toBe(leaf.identity)
      expect(hit.pageId).toBe(leaf.pageId)
      expect(hit.jsonData.isFavorite).toBe(true)
    }
    expect(r.data.skippedInvalidRows).toBe(0)
    expect(r.data.skippedOrphans).toBe(0)
  })

  it('重开数据库后收藏仍可查询（持久化）', () => {
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1', { isFavorite: true }))
    insertPageIndex(db, 'games', 'games', 'g1')
    db.close()
    const r = listAll()
    expect(r.ok).toBe(true)
    expect(r.data.items.map((x: any) => x.id)).toEqual(['g1'])
    db = new Database(fixture.dbPath)
  })

  it('缺失 isFavorite 与 isFavorite:false 的行不返回、不计入 invalid', () => {
    const noKey = makeResourceJson('game', 'g-nokey')
    delete (noKey as any).isFavorite
    insertResourceRow(db, 'games', 'g-nokey', noKey)
    insertResourceRow(db, 'games', 'g-false', makeResourceJson('game', 'g-false', { isFavorite: false }))
    insertResourceRow(db, 'games', 'g-true', makeResourceJson('game', 'g-true', { isFavorite: true }))
    for (const id of ['g-nokey', 'g-false', 'g-true']) insertPageIndex(db, 'games', 'games', id)
    const r = listAll()
    expect(r.data.items.map((x: any) => x.id)).toEqual(['g-true'])
    expect(r.data.skippedInvalidRows).toBe(0)
    expect(r.data.total).toBe(1)
  })

  it('自定义 pageId（custom-<epoch>-<hex8>）索引可定位', () => {
    insertResourceRow(db, 'games', 'gc', makeResourceJson('game', 'gc', { isFavorite: true }))
    insertPageIndex(db, 'custom-1700000000000-abcdef12', 'games', 'gc')
    const r = listAll({ pageIds: ['custom-1700000000000-abcdef12'] })
    expect(r.ok).toBe(true)
    expect(r.data.items[0].pageId).toBe('custom-1700000000000-abcdef12')
  })

  it('(表,id) 双元组去重：异表同 id 各自保留；多页命中按调用方顺序取首个', () => {
    insertResourceRow(db, 'games', 'dup1', makeResourceJson('game', 'dup1', { isFavorite: true }))
    insertResourceRow(db, 'novel', 'dup1', makeResourceJson('novel', 'dup1', { isFavorite: true }))
    insertPageIndex(db, 'games', 'games', 'dup1')
    insertPageIndex(db, 'novels', 'novel', 'dup1')
    // games 资源同时被自定义页索引（顺序在后 → 不采用）
    insertPageIndex(db, 'custom-1700000000000-abcdef12', 'games', 'dup1')
    const r = listAll({ pageIds: ['games', 'novels', 'custom-1700000000000-abcdef12'] })
    expect(r.data.items.length).toBe(2)
    const g = r.data.items.find((x: any) => x.resourceType === 'games')
    const n = r.data.items.find((x: any) => x.resourceType === 'novel')
    expect(g.pageId).toBe('games')
    expect(n.pageId).toBe('novels')
  })

  it('stars and unstars the registered series without changing episodes or deleting its row', () => {
    const series = makeResourceJson('animation', 'vf1', { resourcePath: 'synthetic-series' })
    insertResourceRow(db, 'videoFolder', 'vf1', series)
    insertPageIndex(db, 'anime-series', 'videoFolder', 'vf1')
    insertResourceRow(db, 'video', 'vf1', makeResourceJson('movie', 'vf1'))
    insertPageIndex(db, 'videos', 'video', 'vf1')
    const episode = () => db.prepare('SELECT * FROM video WHERE id = ?').get('vf1')
    const before = episode()

    expect(repo.setFavorite({ resourceType: 'animation', resourceId: 'vf1', isFavorite: true })).toMatchObject({
      ok: true, data: { resourceType: 'videoFolder', resourceId: 'vf1', isFavorite: true },
    })
    expect(listAll().data.items).toEqual([{
      id: 'vf1', resourceType: 'videoFolder', pageId: 'anime-series',
      jsonData: { ...series, isFavorite: true },
    }])
    expect(listAll({ pageIds: ALL_PAGE_IDS, types: ['videoFolder'] }).data.total).toBe(1)
    expect(listAll({ pageIds: ALL_PAGE_IDS, types: ['video'] }).data.total).toBe(0)
    expect(repo.setFavorite({ resourceType: 'videoFolder', resourceId: 'vf1', isFavorite: false }).ok).toBe(true)
    expect(listAll().data.items).toEqual([])
    const row = db.prepare('SELECT jsonData FROM videoFolder WHERE id = ?').get('vf1') as { jsonData: string }
    expect(JSON.parse(row.jsonData)).toEqual(series)
    expect(episode()).toEqual(before)
  })

  it('audio 表 audioFolder 收藏行经 JS 行级身份校验排除并计入 invalid', () => {
    insertResourceRow(db, 'audio', 'af1', makeResourceJson('audioFolder', 'af1', { isFavorite: true }))
    insertResourceRow(db, 'audio', 'a1', makeResourceJson('audio', 'a1', { isFavorite: true }))
    insertPageIndex(db, 'audio', 'audio', 'af1')
    insertPageIndex(db, 'audio', 'audio', 'a1')
    const r = listAll()
    expect(r.data.items.map((x: any) => x.id)).toEqual(['a1'])
    expect(r.data.skippedInvalidRows).toBe(1)
  })

  it('malformed JSON（真实 SQLite）：损坏行与合法收藏行混存 → 返回合法行、计数损坏行、不返回 DATABASE_ERROR', () => {
    insertResourceRow(db, 'games', 'bad1', '{bad')
    insertResourceRow(db, 'games', 'good1', makeResourceJson('game', 'good1', { isFavorite: true }))
    insertPageIndex(db, 'games', 'games', 'good1')
    const r = listAll()
    expect(r.ok).toBe(true)
    expect(r.data.items.map((x: any) => x.id)).toEqual(['good1'])
    expect(r.data.skippedInvalidRows).toBe(1)
  })

  it('audio 表损坏 JSON 不触发 audioFolder 过滤异常（无 SQL json_extract 类型条件）', () => {
    insertResourceRow(db, 'audio', 'abad', 'not json at all {{')
    insertResourceRow(db, 'audio', 'af2', makeResourceJson('audioFolder', 'af2', { isFavorite: true }))
    insertResourceRow(db, 'audio', 'aok', makeResourceJson('audio', 'aok', { isFavorite: true }))
    insertPageIndex(db, 'audio', 'audio', 'aok')
    insertPageIndex(db, 'audio', 'audio', 'af2')
    const r = listAll()
    expect(r.ok).toBe(true)
    expect(r.data.items.map((x: any) => x.id)).toEqual(['aok'])
    expect(r.data.skippedInvalidRows).toBe(2) // 损坏行 + 容器行
  })

  it('多张表各有损坏行时逐表累加计数', () => {
    insertResourceRow(db, 'games', 'b1', '{bad')
    insertResourceRow(db, 'novel', 'b2', '[1,2')
    insertResourceRow(db, 'video', 'b3', 'xxx')
    const r = listAll()
    expect(r.ok).toBe(true)
    expect(r.data.skippedInvalidRows).toBe(3)
    expect(r.data.items.length).toBe(0)
  })

  it('纯损坏表：候选查询（json_valid+CASE）不抛错', () => {
    insertResourceRow(db, 'manga', 'm1', '{bad')
    insertResourceRow(db, 'manga', 'm2', '{worse')
    const r = listAll()
    expect(r.ok).toBe(true)
    expect(r.data.skippedInvalidRows).toBe(2)
  })

  it('未知 resourceType 收藏行 → 跳过并计 invalid', () => {
    insertResourceRow(db, 'games', 'gu', makeResourceJson('mystery-type', 'gu', { isFavorite: true }))
    insertPageIndex(db, 'games', 'games', 'gu')
    const r = listAll()
    expect(r.data.items.length).toBe(0)
    expect(r.data.skippedInvalidRows).toBe(1)
  })

  it('表与身份不一致的伪造行（video 表内 novel 身份）→ 跳过并计 invalid', () => {
    insertResourceRow(db, 'video', 'vfake', makeResourceJson('novel', 'vfake', { isFavorite: true }))
    insertPageIndex(db, 'videos', 'video', 'vfake')
    const r = listAll()
    expect(r.data.items.length).toBe(0)
    expect(r.data.skippedInvalidRows).toBe(1)
  })

  it('缺失 resourceType 的合法旧行按表级默认身份放行', () => {
    const legacy = makeResourceJson('game', 'gl', { isFavorite: true })
    delete (legacy as any).resourceType
    insertResourceRow(db, 'games', 'gl', legacy)
    insertPageIndex(db, 'games', 'games', 'gl')
    const r = listAll()
    expect(r.data.items.map((x: any) => x.id)).toEqual(['gl'])
    expect(r.data.items[0].resourceType).toBe('games')
  })

  it('pageIds 校验：非法字符/表不存在 → skippedPageIds；非 string 元素 → INVALID_INPUT', () => {
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1', { isFavorite: true }))
    insertPageIndex(db, 'games', 'games', 'g1')
    const r = listAll({ pageIds: ['games', 'a; DROP TABLE games--', 'ghost-page'] })
    expect(r.ok).toBe(true)
    expect(r.data.skippedPageIds).toEqual(['a; DROP TABLE games--', 'ghost-page'])
    expect(r.data.items.length).toBe(1)
    // games 表未被注入破坏
    expect((db.prepare('SELECT COUNT(*) AS c FROM games').get() as any).c).toBe(1)

    const bad = repo.listFavorites({ pageIds: ['games', 123] })
    expect(bad.ok).toBe(false)
    expect(bad.code).toBe('INVALID_INPUT')
    const empty = repo.listFavorites({ pageIds: [] })
    expect(empty.code).toBe('INVALID_INPUT')
    const nul = repo.listFavorites(null)
    expect(nul.code).toBe('INVALID_INPUT')
  })

  it('types 过滤：合法叶子过滤生效；未知/容器/注入样本 → INVALID_RESOURCE_TYPE', () => {
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1', { isFavorite: true }))
    insertResourceRow(db, 'novel', 'n1', makeResourceJson('novel', 'n1', { isFavorite: true }))
    insertPageIndex(db, 'games', 'games', 'g1')
    insertPageIndex(db, 'novels', 'novel', 'n1')
    const only = listAll({ pageIds: ALL_PAGE_IDS, types: ['games'] })
    expect(only.data.items.map((x: any) => x.id)).toEqual(['g1'])
    expect(repo.listFavorites({ pageIds: ALL_PAGE_IDS, types: ['mystery'] }).code).toBe('INVALID_RESOURCE_TYPE')
    expect(repo.listFavorites({ pageIds: ALL_PAGE_IDS, types: ['audioFolder'] }).code).toBe('INVALID_RESOURCE_TYPE')
    expect(repo.listFavorites({ pageIds: ALL_PAGE_IDS, types: ['games; DROP TABLE games'] }).code).toBe('INVALID_RESOURCE_TYPE')
    expect((db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='games'").get() as any)).toBeTruthy()
  })

  it('孤儿收藏（无任何输入页面索引）→ skippedOrphans 计数且不返回', () => {
    insertResourceRow(db, 'games', 'orphan', makeResourceJson('game', 'orphan', { isFavorite: true }))
    const r = listAll()
    expect(r.data.items.length).toBe(0)
    expect(r.data.skippedOrphans).toBe(1)
  })

  it('跨表 >2000：全局排序后统一截断（total/truncated/items.length，无逐表配额偏斜）', () => {
    const insertGame = db.prepare(`INSERT INTO games (id, jsonData, timestamp, version) VALUES (?, ?, NULL, NULL)`)
    const insertNovel = db.prepare(`INSERT INTO novel (id, jsonData, timestamp, version) VALUES (?, ?, NULL, NULL)`)
    const insertIdxG = db.prepare(`INSERT INTO games_page (id, resourceType, resourceId) VALUES (?, 'games', ?)`)
    const insertIdxN = db.prepare(`INSERT INTO novels_page (id, resourceType, resourceId) VALUES (?, 'novel', ?)`)
    const tx = db.transaction(() => {
      for (let i = 0; i < 1200; i++) {
        const id = `g${String(i).padStart(5, '0')}`
        // games 使用较旧日期段
        const date = `2025-01-01T00:00:${String(i % 60).padStart(2, '0')}.${String(i).padStart(3, '0').slice(0, 3)}Z`
        insertGame.run(id, JSON.stringify(makeResourceJson('game', id, { isFavorite: true, addedDate: date })))
        insertIdxG.run(`ig${i}`, id)
      }
      for (let i = 0; i < 900; i++) {
        const id = `n${String(i).padStart(5, '0')}`
        // novel 使用较新日期段 → 全局排序应排在前面
        const date = `2026-06-01T00:00:${String(i % 60).padStart(2, '0')}.${String(i).padStart(3, '0').slice(0, 3)}Z`
        insertNovel.run(id, JSON.stringify(makeResourceJson('novel', id, { isFavorite: true, addedDate: date })))
        insertIdxN.run(`in${i}`, id)
      }
    })
    tx()
    const r = listAll()
    expect(r.ok).toBe(true)
    expect(r.data.total).toBe(2100)
    expect(r.data.truncated).toBe(true)
    expect(r.data.items.length).toBe(2000)
    // 全局排序：novel（较新）全部在前，随后才是 games —— 无逐表配额
    const novelCount = r.data.items.filter((x: any) => x.resourceType === 'novel').length
    expect(novelCount).toBe(900)
    expect(r.data.items[0].resourceType).toBe('novel')
    // 被截断的 100 条应全部是最旧的 games
    const gameCount = r.data.items.filter((x: any) => x.resourceType === 'games').length
    expect(gameCount).toBe(1100)
  })

  it('排序稳定：相同 addedDate 按 (表,id) 次级键升序', () => {
    const date = '2026-02-02T00:00:00.000Z'
    insertResourceRow(db, 'games', 'zz', makeResourceJson('game', 'zz', { isFavorite: true, addedDate: date }))
    insertResourceRow(db, 'games', 'aa', makeResourceJson('game', 'aa', { isFavorite: true, addedDate: date }))
    insertPageIndex(db, 'games', 'games', 'zz')
    insertPageIndex(db, 'games', 'games', 'aa')
    const r = listAll()
    expect(r.data.items.map((x: any) => x.id)).toEqual(['aa', 'zz'])
  })

  it('缺失 addedDate 的收藏行视为最旧但仍返回', () => {
    const noDate = makeResourceJson('game', 'nodate', { isFavorite: true })
    delete (noDate as any).addedDate
    insertResourceRow(db, 'games', 'nodate', noDate)
    insertResourceRow(db, 'games', 'dated', makeResourceJson('game', 'dated', { isFavorite: true, addedDate: '2026-01-01T00:00:00.000Z' }))
    insertPageIndex(db, 'games', 'games', 'nodate')
    insertPageIndex(db, 'games', 'games', 'dated')
    const r = listAll()
    expect(r.data.items.map((x: any) => x.id)).toEqual(['dated', 'nodate'])
  })

  it('Unicode 名称与 tag round-trip（中文/日文/emoji）', () => {
    const obj = makeResourceJson('game', 'uni', {
      isFavorite: true,
      name: '测试・テスト🎮',
      tags: ['科幻', 'メカ', '🔥热血'],
    })
    insertResourceRow(db, 'games', 'uni', obj)
    insertPageIndex(db, 'games', 'games', 'uni')
    const r = listAll()
    expect(r.data.items[0].jsonData.name).toBe('测试・テスト🎮')
    expect(r.data.items[0].jsonData.tags).toEqual(['科幻', 'メカ', '🔥热血'])
  })

  it('isFavorite 数字 1（legacy）匹配、字符串 "true" 不匹配', () => {
    insertResourceRow(db, 'games', 'num1', makeResourceJson('game', 'num1', { isFavorite: 1 }))
    insertResourceRow(db, 'games', 'str1', makeResourceJson('game', 'str1', { isFavorite: 'true' }))
    insertPageIndex(db, 'games', 'games', 'num1')
    insertPageIndex(db, 'games', 'games', 'str1')
    const r = listAll()
    expect(r.data.items.map((x: any) => x.id)).toEqual(['num1'])
  })

  it('数据库连接失败 → DATABASE_ERROR 脱敏（不泄漏内部信息）', () => {
    repo.__setDbFactory(() => {
      throw new Error('Simulated crash: disk I/O at 0xDEAD C:\\private\\SaveData')
    })
    const r = listAll()
    expect(r.ok).toBe(false)
    expect(r.code).toBe('DATABASE_ERROR')
    expect(r.message).not.toMatch(/Simulated|0xDEAD|C:\\|SaveData/)
  })

  it('pageIds 去重保序；超长数组 → INVALID_INPUT', () => {
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1', { isFavorite: true }))
    insertPageIndex(db, 'games', 'games', 'g1')
    const r = listAll({ pageIds: ['games', 'games', 'novels'] })
    expect(r.ok).toBe(true)
    const tooMany = repo.listFavorites({ pageIds: Array.from({ length: 129 }, (_, i) => `p${i}`) })
    expect(tooMany.code).toBe('INVALID_INPUT')
  })

  it('查询完成后连接已关闭（临时目录可整体删除）', () => {
    insertResourceRow(db, 'games', 'g1', makeResourceJson('game', 'g1', { isFavorite: true }))
    insertPageIndex(db, 'games', 'games', 'g1')
    db.close()
    const r = listAll()
    expect(r.ok).toBe(true)
    // Windows 下未关闭句柄会阻止删除；删除成功即证明无泄漏
    expect(() => fixture.cleanup()).not.toThrow()
    fixture = createSchemaDbFile() // 供 afterEach 清理
    db = new Database(fixture.dbPath)
  })
})
