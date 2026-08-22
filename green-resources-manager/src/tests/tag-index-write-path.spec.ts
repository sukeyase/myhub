/**
 * Tag 索引写路径测试 — 覆盖真实公开写/删路径
 *
 * 覆盖：
 *  - saveResourceToTable 新增/更新/清空 Tag、jsonData 字符串包装 inner tags
 *  - savePageResources 批量保存同步 Tag
 *  - createFolder / updateFolder 文件夹 Tag 同步
 *  - deleteResourceFromTable 清理 resource_tags
 *  - deleteFolder promote / purge-records 清理规则
 *  - audio/audioFolder 共表身份隔离
 *  - 非字符串 Tag 安全跳过
 *  - resource_tags 不存在时旧数据库写路径兼容
 *  - 事务失败时实体数据与 Tag 索引一起回滚
 *  - fail-closed：缺少测试数据库注入时不得触碰真实 SaveData
 *
 * 全部测试使用独立临时目录数据库，结束关闭连接并清理临时目录；
 * 不直接以 syncEntityTagsTx/deleteEntityTagsTx 代替公开真实写删路径。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'

const { __setTestDbPath, __resetTestDbPath, saveResourceToTable, savePageResources, deleteResourceFromTable, createResourceRowTx } = require('../../electron/database/sqlite')
const {
  __setDbFactory, __resetDbFactory,
  createFolder, updateFolder, deleteFolder, getFolderDeletePreview,
} = require('../../electron/database/resource-folder-repository')
const migration007 = require('../../electron/database/migrations/migrations/007-tag-search-index')
const RT = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']
const os = require('os'); const path = require('path'); const fs = require('fs')

function createTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-tw-'))
  const dbPath = path.join(dir, 'test.db')
  const db = new Database(dbPath)
  for(const t of RT) db.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE resource_folders (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE media_groups (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL, displayName TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT NOT NULL REFERENCES media_groups(id) ON DELETE CASCADE, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'gallery', sortOrder INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE category_members (id TEXT PRIMARY KEY, categoryId TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)`)
  db.exec(`CREATE TABLE category_pending_members (categoryId TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)`)
  db.exec(`CREATE TABLE resource_activity (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)`)
  migration007.up(db)
  db.close()
  return { dir, dbPath }
}

function tagCount(dbPath: string) {
  const c = new Database(dbPath)
  const n = (c.prepare('SELECT COUNT(*) as c FROM resource_tags').get() as any).c
  c.close(); return n
}

describe('Tag index write path', () => {
  let tmp: { dir: string; dbPath: string }
  beforeEach(() => {
    tmp = createTempDb()
    __setTestDbPath(tmp.dbPath)
    __setDbFactory(() => new Database(tmp.dbPath))
  })
  afterEach(() => {
    try {
      __resetTestDbPath()
      __resetDbFactory()
      fs.rmSync(tmp.dir, { recursive: true, force: true })
    } catch {}
  })

  it('TW-01: saveResourceToTable persists tags from real payload', async () => {
    const r = await saveResourceToTable('game', { id: 'g1', name: 'Test', tags: ['RPG', '  Action  '], resourceType: 'game' })
    expect(r.ok).toBe(true)
    const n = tagCount(tmp.dbPath)
    expect(n).toBe(2)
  })

  it('TW-02: saveResourceToTable uses inner tags (not outer wrapper)', async () => {
    // jsonData string wrapper — tags should come from inner parse
    const r = await saveResourceToTable('game', { id: 'g2', name: 'Test2', tags: ['WRONG'], jsonData: JSON.stringify({ resourceType: 'game', name: 'Inner', tags: ['Correct'] }) })
    expect(r.ok).toBe(true)
    const db = new Database(tmp.dbPath)
    const rows = db.prepare('SELECT tagCanonical FROM resource_tags WHERE resourceId=? ORDER BY tagCanonical').all('g2') as any[]
    expect(rows.map((r:any)=>r.tagCanonical)).toEqual(['correct'])
    db.close()
  })

  it('TW-03: audio/audioFolder co-table isolation', async () => {
    await saveResourceToTable('audio', { id: 'a1', name: 'Music', tags: ['music'], resourceType: 'audio' })
    await saveResourceToTable('audioFolder', { id: 'af1', name: 'Collection', tags: ['coll'], resourceType: 'audioFolder' })
    const db = new Database(tmp.dbPath)
    const audio = db.prepare('SELECT resourceType FROM resource_tags WHERE resourceId=?').all('a1') as any[]
    const af = db.prepare('SELECT resourceType FROM resource_tags WHERE resourceId=?').all('af1') as any[]
    expect(audio[0].resourceType).toBe('audio')
    expect(af[0].resourceType).toBe('audioFolder')
    db.close()
  })

  it('TW-04: tag update (replace old)', async () => {
    await saveResourceToTable('game', { id: 'g3', name: 'X', tags: ['Old'], resourceType: 'game' })
    await saveResourceToTable('game', { id: 'g3', name: 'X', tags: ['New'], resourceType: 'game' })
    const n = tagCount(tmp.dbPath)
    expect(n).toBe(1)
    const db = new Database(tmp.dbPath)
    const rows = db.prepare('SELECT tagCanonical FROM resource_tags WHERE resourceId=?').all('g3') as any[]
    expect(rows[0].tagCanonical).toBe('new')
    db.close()
  })

  it('TW-05: clear all tags', async () => {
    await saveResourceToTable('game', { id: 'g4', name: 'X', tags: ['Old'], resourceType: 'game' })
    await saveResourceToTable('game', { id: 'g4', name: 'X', tags: [], resourceType: 'game' })
    expect(tagCount(tmp.dbPath)).toBe(0)
  })

  it('TW-06: non-string tags skipped', async () => {
    await saveResourceToTable('game', { id: 'g5', name: 'X', tags: ['OK', 42, null, true], resourceType: 'game' })
    const db = new Database(tmp.dbPath)
    const rows = db.prepare('SELECT tagCanonical FROM resource_tags WHERE resourceId=?').all('g5') as any[]
    expect(rows.length).toBe(1)
    expect(rows[0].tagCanonical).toBe('ok')
    db.close()
  })

  it('TW-07: createResourceRowTx syncs tags', () => {
    const db = new Database(tmp.dbPath)
    db.transaction(() => {
      createResourceRowTx(db, { tableName: 'other', resourceType: 'other', resourceId: 'g6', name: 'Tx', tags: ['tx-test'] })
    }).immediate()
    db.close()
    const n = tagCount(tmp.dbPath)
    expect(n).toBe(1)
  })

  it('TW-08: savePageResources batch save syncs tags', async () => {
    const r = await savePageResources('games', [
      { id: 'pg1', resourceType: 'game', name: 'G1', tags: ['RPG'] },
      { id: 'pg2', resourceType: 'game', name: 'G2', tags: ['SLG', 'Tactics'] },
    ])
    expect(r.ok).toBe(true)
    const db = new Database(tmp.dbPath)
    const rows = db.prepare('SELECT resourceId, tagCanonical FROM resource_tags ORDER BY resourceId, tagCanonical').all() as any[]
    expect(rows).toEqual([
      { resourceId: 'pg1', tagCanonical: 'rpg' },
      { resourceId: 'pg2', tagCanonical: 'slg' },
      { resourceId: 'pg2', tagCanonical: 'tactics' },
    ])
    db.close()
  })

  it('TW-09: createFolder syncs tags', async () => {
    const r = await createFolder({ id: 'f9', name: 'Folder', pageId: 'games', resourceType: 'game', tags: ['Fold', 'Game'] })
    expect(r.ok).toBe(true)
    const db = new Database(tmp.dbPath)
    const rows = db.prepare('SELECT entityKind, resourceType, tagCanonical FROM resource_tags WHERE resourceId=? ORDER BY tagCanonical').all('f9') as any[]
    expect(rows).toEqual([
      { entityKind: 'folder', resourceType: 'games', tagCanonical: 'fold' },
      { entityKind: 'folder', resourceType: 'games', tagCanonical: 'game' },
    ])
    db.close()
  })

  it('TW-10: updateFolder updates and clears tags', async () => {
    await createFolder({ id: 'f10', name: 'F', pageId: 'games', resourceType: 'game', tags: ['Old'] })
    const r1 = await updateFolder('f10', { tags: ['New'] })
    expect(r1.ok).toBe(true)
    let db = new Database(tmp.dbPath)
    let rows = db.prepare('SELECT tagCanonical FROM resource_tags WHERE entityKind=? AND resourceId=?').all('folder', 'f10') as any[]
    expect(rows.map(x => x.tagCanonical)).toEqual(['new'])
    db.close()

    const r2 = await updateFolder('f10', { tags: [] })
    expect(r2.ok).toBe(true)
    db = new Database(tmp.dbPath)
    rows = db.prepare('SELECT tagCanonical FROM resource_tags WHERE entityKind=? AND resourceId=?').all('folder', 'f10') as any[]
    expect(rows.length).toBe(0)
    db.close()
  })

  it('TW-11: deleteResourceFromTable cleans resource_tags', async () => {
    await saveResourceToTable('game', { id: 'g11', name: 'X', tags: ['RPG', 'Action'], resourceType: 'game' })
    expect(tagCount(tmp.dbPath)).toBe(2)
    const d = await deleteResourceFromTable('game', 'g11')
    expect(d.ok).toBe(true)
    expect(tagCount(tmp.dbPath)).toBe(0)
    const db = new Database(tmp.dbPath)
    const row = db.prepare('SELECT id FROM games WHERE id=?').get('g11')
    expect(row).toBeFalsy()
    db.close()
  })

  it('TW-12: deleteFolder promote cleans deleted folder tags, keeps promoted children tags', async () => {
    const f1 = await createFolder({ id: 'f1', name: 'Parent', pageId: 'games', resourceType: 'game', tags: ['fold-a'] })
    expect(f1.ok).toBe(true)
    const f2 = await createFolder({ id: 'f2', name: 'Child', pageId: 'games', resourceType: 'game', parentFolderId: 'f1', tags: ['fold-b'] })
    expect(f2.ok).toBe(true)
    const g1 = await saveResourceToTable('game', { id: 'g1', name: 'Res', resourceType: 'game', tags: ['res-a'], parentFolderId: 'f1' })
    expect(g1.ok).toBe(true)

    const preview = await getFolderDeletePreview('f1')
    expect(preview.ok).toBe(true)
    const del = await deleteFolder({ folderId: 'f1', strategy: 'promote', previewToken: preview.data.previewToken })
    expect(del.ok).toBe(true)

    const db = new Database(tmp.dbPath)
    // 被删除文件夹 f1 的 Tag 被清理
    expect(db.prepare('SELECT COUNT(*) c FROM resource_tags WHERE entityKind=? AND resourceId=?').get('folder', 'f1').c).toBe(0)
    // 被提升的子文件夹 f2 / 子资源 g1 的 Tag 保留
    const f2Tags = db.prepare('SELECT tagCanonical FROM resource_tags WHERE entityKind=? AND resourceId=?').all('folder', 'f2') as any[]
    expect(f2Tags.map(x => x.tagCanonical)).toEqual(['fold-b'])
    const g1Tags = db.prepare('SELECT tagCanonical FROM resource_tags WHERE entityKind=? AND resourceId=?').all('resource', 'g1') as any[]
    expect(g1Tags.map(x => x.tagCanonical)).toEqual(['res-a'])
    // 行数据：f1 删除，f2/g1 提升到父级（parentFolderId 为 null）
    expect(db.prepare('SELECT id FROM resource_folders WHERE id=?').get('f1')).toBeFalsy()
    const f2obj = JSON.parse((db.prepare('SELECT jsonData FROM resource_folders WHERE id=?').get('f2') as any).jsonData)
    expect(f2obj.parentFolderId).toBe(null)
    const g1obj = JSON.parse((db.prepare('SELECT jsonData FROM games WHERE id=?').get('g1') as any).jsonData)
    expect(g1obj.parentFolderId).toBe(null)
    db.close()
  })

  it('TW-13: deleteFolder purge-records cleans all deleted folders and resources tags', async () => {
    await createFolder({ id: 'f1', name: 'Parent', pageId: 'games', resourceType: 'game', tags: ['fold-a'] })
    await createFolder({ id: 'f2', name: 'Child', pageId: 'games', resourceType: 'game', parentFolderId: 'f1', tags: ['fold-b'] })
    await saveResourceToTable('game', { id: 'g1', name: 'R1', resourceType: 'game', tags: ['res-a'], parentFolderId: 'f1' })
    await saveResourceToTable('game', { id: 'g2', name: 'R2', resourceType: 'game', tags: ['res-b'], parentFolderId: 'f2' })

    const preview = await getFolderDeletePreview('f1')
    expect(preview.ok).toBe(true)
    const del = await deleteFolder({ folderId: 'f1', strategy: 'purge-records', previewToken: preview.data.previewToken })
    expect(del.ok).toBe(true)

    // 所有被删文件夹（f1/f2）与被删资源（g1/g2）的 Tag 全部清理
    expect(tagCount(tmp.dbPath)).toBe(0)
    const db = new Database(tmp.dbPath)
    expect(db.prepare('SELECT id FROM resource_folders WHERE id IN (?,?)').all('f1', 'f2').length).toBe(0)
    expect(db.prepare('SELECT id FROM games WHERE id IN (?,?)').all('g1', 'g2').length).toBe(0)
    db.close()
  })

  it('TW-14: legacy DB without resource_tags keeps save/delete working', async () => {
    // 旧数据库：没有 resource_tags 表（不跑 migration 007）
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-tw-legacy-'))
    const dbPath2 = path.join(dir, 'legacy.db')
    const ldb = new Database(dbPath2)
    for(const t of RT) ldb.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
    ldb.exec(`CREATE TABLE resource_folders (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
    ldb.close()
    try {
      __setTestDbPath(dbPath2)
      const r = await saveResourceToTable('game', { id: 'l1', name: 'X', tags: ['RPG'], resourceType: 'game' })
      expect(r.ok).toBe(true)
      const rp = await savePageResources('games', [{ id: 'l2', resourceType: 'game', name: 'Y', tags: ['SLG'] }])
      expect(rp.ok).toBe(true)
      // 文件夹写路径也必须真正运行在无 resource_tags 的旧库上：
      // resource-folder-repository 使用独立 __setDbFactory 注入，临时切换后恢复
      __setDbFactory(() => new Database(dbPath2))
      const cf = await createFolder({ id: 'fl1', name: 'F', pageId: 'games', resourceType: 'game', tags: ['fold'] })
      expect(cf.ok).toBe(true)
      const uf = await updateFolder('fl1', { tags: ['fold2'] })
      expect(uf.ok).toBe(true)
      const d = await deleteResourceFromTable('game', 'l1')
      expect(d.ok).toBe(true)
      // 原保存/删除不受破坏
      const v = new Database(dbPath2)
      expect(v.prepare('SELECT id FROM games WHERE id=?').get('l2')).toBeTruthy()
      expect(v.prepare('SELECT id FROM games WHERE id=?').get('l1')).toBeFalsy()
      v.close()
    } finally {
      __setDbFactory(() => new Database(tmp.dbPath))
      __setTestDbPath(tmp.dbPath)
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('TW-15: transaction failure rolls back entity data and tag index together', async () => {
    // 先正常保存
    await saveResourceToTable('game', { id: 'tx1', name: 'X', tags: ['Old'], resourceType: 'game' })
    // 注入失败：resource_tags INSERT 时 RAISE(ABORT)
    const inj = new Database(tmp.dbPath)
    inj.exec(`CREATE TRIGGER fail_tag_insert BEFORE INSERT ON resource_tags BEGIN SELECT RAISE(ABORT, 'injected failure'); END`)
    inj.close()

    // 再次保存 → 事务中途失败（Tag 同步失败）
    const r = await saveResourceToTable('game', { id: 'tx1', name: 'X2', tags: ['New'], resourceType: 'game' })
    expect(r.ok).toBe(false)

    // 实体数据回滚到旧值
    const db = new Database(tmp.dbPath)
    const row = db.prepare('SELECT jsonData FROM games WHERE id=?').get('tx1') as any
    const obj = JSON.parse(row.jsonData)
    expect(obj.name).toBe('X')
    expect(obj.tags).toEqual(['Old'])
    // Tag 索引同步回滚（旧 tag 仍在，不允许一边成功一边失败）
    const rows = db.prepare('SELECT tagCanonical FROM resource_tags WHERE resourceId=?').all('tx1') as any[]
    expect(rows.map(x => x.tagCanonical)).toEqual(['old'])
    db.close()
  })

  it('TW-16: fail-closed — missing test DB injection never touches real SaveData', async () => {
    __resetTestDbPath()
    __resetDbFactory()
    try {
      // sqlite.js 公开方法：getDatabasePath 抛 TEST_DB_NOT_CONFIGURED，对外表现为 fail-closed 失败结果
      const r = await saveResourceToTable('game', { id: 'noinject', name: 'X', resourceType: 'game' })
      expect(r.ok).toBe(false)
      const d = await deleteResourceFromTable('game', 'noinject')
      expect(d.ok).toBe(false)
      const rp = await savePageResources('games', [{ id: 'noinject', resourceType: 'game', name: 'Y' }])
      expect(rp.ok).toBe(false)
      // 文件夹仓库公开方法：直接抛出 TEST_DB_NOT_CONFIGURED
      await expect(createFolder({ name: 'X', pageId: 'games', resourceType: 'game' })).rejects.toThrow('TEST_DB_NOT_CONFIGURED')
      await expect(deleteFolder({ folderId: 'f1' })).rejects.toThrow('TEST_DB_NOT_CONFIGURED')
    } finally {
      __setTestDbPath(tmp.dbPath)
      __setDbFactory(() => new Database(tmp.dbPath))
    }
  })
})
