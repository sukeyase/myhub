/**
 * 迁移运行器测试套件 (返工 v4)
 *
 * 所有测试使用临时数据库。禁止使用真实 SaveData。
 */
import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import * as path from 'node:path'
import * as fs from 'node:fs'
import Database from 'better-sqlite3'
import { createTempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const { runMigrations, validateMigrations, getPendingMigrations } = require(
  '../../electron/database/migrations/migration-runner'
)

function countRows(db: Database.Database, tableName: string): number {
  return (db.prepare(`SELECT COUNT(*) as cnt FROM "${tableName}"`).get() as { cnt: number }).cnt
}
function tableExists(db: Database.Database, tableName: string): boolean {
  return !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(tableName)
}
function getColumns(db: Database.Database, tableName: string): string[] {
  return (db.prepare(`PRAGMA table_info("${tableName}")`).all() as Array<{ name: string }>).map(c => c.name)
}
function getTableInfo(db: Database.Database, tableName: string): Array<{ cid: number; name: string; type: string; notnull: number; dflt_value: string | null; pk: number }> {
  return db.prepare(`PRAGMA table_info("${tableName}")`).all() as any[]
}
function getIndexList(db: Database.Database, tableName: string): Array<{ name: string }> {
  return db.prepare(`PRAGMA index_list("${tableName}")`).all() as any[]
}
function colInfo(db: Database.Database, tableName: string, colName: string) {
  return getTableInfo(db, tableName).find(c => c.name === colName) || null
}
function normalizeType(type: string | undefined): string {
  if (typeof type !== 'string') return ''
  return type.trim().toUpperCase()
}

// ============================================================
// 旧格式数据库构建器
// ============================================================
function createFullOldDatabase(db: Database.Database): void {
  db.pragma('user_version = 0')
  db.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, name TEXT, nameZh TEXT, developers TEXT, publisher TEXT, tags TEXT, description TEXT, executablePath TEXT, isFavorite INTEGER, playCount INTEGER, totalPlayTime INTEGER, addedDate TEXT, lastPlayed TEXT, engine TEXT, coverPath TEXT)`)
  db.prepare(`INSERT INTO games VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('game-1', 'Elden Ring', '艾尔登法环', JSON.stringify(['FromSoftware']), JSON.stringify(['Bandai Namco']), JSON.stringify(['RPG','开放世界','魂系']), 'An epic RPG', 'D:\\Games\\Elden Ring\\eldenring.exe', 1, 5, 1200, '2024-01-15T10:00:00.000Z', '2024-06-01T14:00:00.000Z', 'Unreal Engine', 'D:\\Covers\\elden-ring.jpg')
  db.exec(`CREATE TABLE video (id TEXT PRIMARY KEY, name TEXT, tags TEXT, actors TEXT, description TEXT, filePath TEXT, isFavorite INTEGER, addedDate TEXT, lastWatched TEXT, series TEXT)`)
  db.prepare(`INSERT INTO video VALUES (?,?,?,?,?,?,?,?,?,?)`).run('video-1', 'Inception', JSON.stringify(['科幻','悬疑']), JSON.stringify(['Leonardo DiCaprio']), 'A mind-bending thriller', 'D:\\Videos\\Inception.mp4', 1, '2024-06-01T12:00:00.000Z', '2024-06-10T20:00:00.000Z', 'Nolan Collection')
  db.prepare(`INSERT INTO video VALUES (?,?,?,?,?,?,?,?,?,?)`).run('video-2', 'Interstellar', JSON.stringify(['科幻']), JSON.stringify(['Matthew McConaughey']), 'Space exploration', 'D:\\Videos\\Interstellar.mkv', 0, '2024-06-05T08:00:00.000Z', null, 'Nolan Collection')
  db.exec(`CREATE TABLE audio (id TEXT PRIMARY KEY, name TEXT, tags TEXT, filePath TEXT, thumbnail TEXT, isFavorite INTEGER, addedDate TEXT, artist TEXT)`)
  db.prepare(`INSERT INTO audio VALUES (?,?,?,?,?,?,?,?)`).run('audio-1', 'Bohemian Rhapsody', JSON.stringify(['摇滚','经典']), 'D:\\Music\\queen-br.mp3', 'D:\\Thumbs\\queen.jpg', 1, '2024-02-01T10:00:00.000Z', 'Queen')
  db.exec(`CREATE TABLE novel (id TEXT PRIMARY KEY, name TEXT, tags TEXT, filePath TEXT, isFavorite INTEGER, addedDate TEXT, author TEXT)`)
  db.prepare(`INSERT INTO novel VALUES (?,?,?,?,?,?,?)`).run('novel-1', '三体', JSON.stringify(['科幻','中国']), 'D:\\Books\\three-body.epub', 1, '2024-03-01T10:00:00.000Z', '刘慈欣')
  db.exec(`CREATE TABLE website (id TEXT PRIMARY KEY, name TEXT, tags TEXT, url TEXT, description TEXT, isFavorite INTEGER, addedDate TEXT)`)
  db.prepare(`INSERT INTO website VALUES (?,?,?,?,?,?,?)`).run('web-1', 'GitHub', JSON.stringify(['开发','工具']), 'https://github.com', 'Code hosting platform', 1, '2024-04-01T10:00:00.000Z')
  db.exec(`CREATE TABLE manga (id TEXT PRIMARY KEY, name TEXT, tags TEXT, folderPath TEXT, cover TEXT, isFavorite INTEGER, addedDate TEXT, author TEXT)`)
  db.prepare(`INSERT INTO manga VALUES (?,?,?,?,?,?,?,?)`).run('manga-1', 'One Piece', JSON.stringify(['少年','冒险']), 'D:\\Manga\\OnePiece', 'D:\\Covers\\onepiece.jpg', 1, '2024-05-01T10:00:00.000Z', '尾田荣一郎')
  db.exec(`CREATE TABLE software (id TEXT PRIMARY KEY, name TEXT, tags TEXT, executablePath TEXT, isFavorite INTEGER, addedDate TEXT, developer TEXT)`)
  db.prepare(`INSERT INTO software VALUES (?,?,?,?,?,?,?)`).run('sw-1', 'VS Code', JSON.stringify(['编辑器']), 'D:\\Tools\\VSCode\\Code.exe', 1, '2024-01-01T10:00:00.000Z', 'Microsoft')
  db.exec(`CREATE TABLE videoFolder (id TEXT PRIMARY KEY, name TEXT, tags TEXT, folderPath TEXT, isFavorite INTEGER, addedDate TEXT, series TEXT)`)
  db.prepare(`INSERT INTO videoFolder VALUES (?,?,?,?,?,?,?)`).run('vf-1', 'Attack on Titan', JSON.stringify(['动漫','动作']), 'D:\\Anime\\AOT', 1, '2024-07-01T10:00:00.000Z', '进击的巨人')
  db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`)
  db.prepare('INSERT INTO settings VALUES (?, ?)').run('theme', JSON.stringify('dark'))
  db.prepare('INSERT INTO settings VALUES (?, ?)').run('sidebarWidth', JSON.stringify(280))
  db.exec(`CREATE TABLE user (key TEXT PRIMARY KEY, value TEXT NOT NULL)`)
  db.prepare('INSERT INTO user VALUES (?, ?)').run('name', JSON.stringify('OldUser'))
  db.prepare('INSERT INTO user VALUES (?, ?)').run('joinDate', JSON.stringify('2023-06-01T00:00:00.000Z'))
  db.exec(`CREATE TABLE achievements (achievementId TEXT PRIMARY KEY, unlocked INTEGER DEFAULT 0, unlockTime TEXT)`)
  db.prepare('INSERT INTO achievements VALUES (?, ?, ?)').run('first_import', 1, '2024-01-01T00:00:00.000Z')
  db.exec(`CREATE TABLE pages (id TEXT PRIMARY KEY, name TEXT NOT NULL)`)
  db.prepare('INSERT INTO pages VALUES (?, ?)').run('games', 'Games')
}

function createBadJsonDatabase(db: Database.Database): void {
  db.pragma('user_version = 0')
  db.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, name TEXT, tags TEXT, executablePath TEXT, isFavorite INTEGER, addedDate TEXT)`)
  db.prepare('INSERT INTO games VALUES (?,?,?,?,?,?)').run('game-bad', 'Bad Game', '{invalid json!!!', 'D:\\bad.exe', 0, '2024-01-01T00:00:00.000Z')
}

// ============================================================
// 快速迁移辅助
// ============================================================
async function migrate(db: Database.Database): Promise<any> {
  const bd = createTempDir()
  try {
    return await runMigrations(db, { backupDir: bd.path })
  } finally {
    bd.cleanup()
  }
}

// ============================================================
// validateMigrations / getPendingMigrations (保持)
// ============================================================
describe('validateMigrations', () => {
  it('拒绝重复版本', () => expect(() => validateMigrations([{ version: 1, name: 'a' }, { version: 1, name: 'b' }], 0)).toThrow(/重复/))
  it('拒绝乱序', () => expect(() => validateMigrations([{ version: 2, name: 'a' }, { version: 1, name: 'b' }], 0)).toThrow(/顺序/))
  it('拒绝断档', () => expect(() => validateMigrations([{ version: 1, name: 'a' }, { version: 3, name: 'c' }], 0)).toThrow(/断档/))
  it('拒绝数据库版本过高', () => expect(() => validateMigrations([{ version: 1, name: 'a' }], 5)).toThrow(/高于/))
  it('接受合法列表', () => expect(() => validateMigrations([{ version: 1, name: 'a' }, { version: 2, name: 'b' }], 0)).not.toThrow())
})

describe('getPendingMigrations', () => {
  const list = [{ version: 1, name: 'a' }, { version: 2, name: 'b' }, { version: 3, name: 'c' }]
  it('0 → 全部', () => expect(getPendingMigrations(list, 0)).toHaveLength(3))
  it('1 → [2,3]', () => expect(getPendingMigrations(list, 1).map(m => m.version)).toEqual([2, 3]))
  it('3 → 空', () => expect(getPendingMigrations(list, 3)).toHaveLength(0))
})

// ============================================================
// 字段映射 (保持)
// ============================================================
describe('字段映射', () => {
  it('games: executablePath → resourcePath', async () => {
    const db = new Database(':memory:')
    createFullOldDatabase(db)
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    const g1 = JSON.parse((db.prepare('SELECT jsonData FROM games WHERE id=?').get('game-1') as any).jsonData)
    expect(g1.resourcePath).toBe('D:\\Games\\Elden Ring\\eldenring.exe')
    expect(g1.executablePath).toBeUndefined()
    expect(g1.name).toBe('Elden Ring')
    expect(Array.isArray(g1.tags)).toBe(true)
    expect(g1.tags).toContain('RPG')
    expect(g1.isFavorite).toBe(true)
    expect(g1.playCount).toBe(5)
    expect(g1.playTime).toBe(1200)
    db.close()
  })

  it('video: filePath → resourcePath', async () => {
    const db = new Database(':memory:')
    createFullOldDatabase(db)
    await migrate(db)
    const v1 = JSON.parse((db.prepare('SELECT jsonData FROM video WHERE id=?').get('video-1') as any).jsonData)
    expect(v1.resourcePath).toBe('D:\\Videos\\Inception.mp4')
    expect(v1.filePath).toBeUndefined()
    db.close()
  })

  it('audio: filePath → resourcePath, thumbnail → coverPath', async () => {
    const db = new Database(':memory:')
    createFullOldDatabase(db)
    await migrate(db)
    const a1 = JSON.parse((db.prepare('SELECT jsonData FROM audio WHERE id=?').get('audio-1') as any).jsonData)
    expect(a1.resourcePath).toBe('D:\\Music\\queen-br.mp3')
    expect(a1.coverPath).toBe('D:\\Thumbs\\queen.jpg')
    expect(a1.filePath).toBeUndefined()
    expect(a1.thumbnail).toBeUndefined()
    db.close()
  })

  it('novel: filePath → resourcePath', async () => {
    const db = new Database(':memory:')
    createFullOldDatabase(db)
    await migrate(db)
    const n1 = JSON.parse((db.prepare('SELECT jsonData FROM novel WHERE id=?').get('novel-1') as any).jsonData)
    expect(n1.resourcePath).toBe('D:\\Books\\three-body.epub')
    expect(n1.filePath).toBeUndefined()
    db.close()
  })

  it('website: url → resourcePath', async () => {
    const db = new Database(':memory:')
    createFullOldDatabase(db)
    await migrate(db)
    const w1 = JSON.parse((db.prepare('SELECT jsonData FROM website WHERE id=?').get('web-1') as any).jsonData)
    expect(w1.resourcePath).toBe('https://github.com')
    expect(w1.url).toBeUndefined()
    db.close()
  })

  it('manga: folderPath → resourcePath, cover → coverPath', async () => {
    const db = new Database(':memory:')
    createFullOldDatabase(db)
    await migrate(db)
    const m1 = JSON.parse((db.prepare('SELECT jsonData FROM manga WHERE id=?').get('manga-1') as any).jsonData)
    expect(m1.resourcePath).toBe('D:\\Manga\\OnePiece')
    expect(m1.coverPath).toBe('D:\\Covers\\onepiece.jpg')
    expect(m1.folderPath).toBeUndefined()
    expect(m1.cover).toBeUndefined()
    db.close()
  })

  it('software: executablePath → resourcePath', async () => {
    const db = new Database(':memory:')
    createFullOldDatabase(db)
    await migrate(db)
    const s1 = JSON.parse((db.prepare('SELECT jsonData FROM software WHERE id=?').get('sw-1') as any).jsonData)
    expect(s1.resourcePath).toBe('D:\\Tools\\VSCode\\Code.exe')
    expect(s1.executablePath).toBeUndefined()
    db.close()
  })

  it('videoFolder: folderPath → resourcePath', async () => {
    const db = new Database(':memory:')
    createFullOldDatabase(db)
    await migrate(db)
    const vf1 = JSON.parse((db.prepare('SELECT jsonData FROM videoFolder WHERE id=?').get('vf-1') as any).jsonData)
    expect(vf1.resourcePath).toBe('D:\\Anime\\AOT')
    expect(vf1.folderPath).toBeUndefined()
    db.close()
  })
})

// ============================================================
// visitedSessions (保持)
// ============================================================
describe('visitedSessions', () => {
  it('games lastPlayed → visitedSessions 数组', async () => {
    const db = new Database(':memory:')
    createFullOldDatabase(db)
    await migrate(db)
    const g1 = JSON.parse((db.prepare('SELECT jsonData FROM games WHERE id=?').get('game-1') as any).jsonData)
    expect(Array.isArray(g1.visitedSessions)).toBe(true)
    expect(g1.visitedSessions).toEqual(['2024-06-01T14:00:00.000Z'])
    expect(g1.lastPlayed).toBeUndefined()
    db.close()
  })

  it('video lastWatched → visitedSessions', async () => {
    const db = new Database(':memory:')
    createFullOldDatabase(db)
    await migrate(db)
    const v1 = JSON.parse((db.prepare('SELECT jsonData FROM video WHERE id=?').get('video-1') as any).jsonData)
    expect(v1.visitedSessions).toEqual(['2024-06-10T20:00:00.000Z'])
    db.close()
  })

  it('null lastWatched → 空 visitedSessions', async () => {
    const db = new Database(':memory:')
    createFullOldDatabase(db)
    await migrate(db)
    const v2 = JSON.parse((db.prepare('SELECT jsonData FROM video WHERE id=?').get('video-2') as any).jsonData)
    expect(v2.visitedSessions).toEqual([])
    db.close()
  })
})

// ============================================================
// 系统表迁移 (保持)
// ============================================================
describe('系统表迁移', () => {
  it('settings: key/value → id/jsonData 转换并保留数据', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    db.prepare('INSERT INTO settings VALUES (?,?)').run('theme', JSON.stringify('dark'))
    db.prepare('INSERT INTO settings VALUES (?,?)').run('sidebarWidth', JSON.stringify(280))
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    const cols = getColumns(db, 'settings')
    expect(cols).toContain('jsonData')
    expect(cols).not.toContain('key')
    const s = JSON.parse((db.prepare('SELECT jsonData FROM settings WHERE id=?').get('main') as any).jsonData)
    expect(s.theme).toBe('dark')
    expect(s.sidebarWidth).toBe(280)
    db.close()
  })

  it('user: key/value → id/jsonData 转换并保留数据', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE user (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    db.prepare('INSERT INTO user VALUES (?,?)').run('name', JSON.stringify('TestUser'))
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    expect(getColumns(db, 'user')).toContain('jsonData')
    const u = JSON.parse((db.prepare('SELECT jsonData FROM user WHERE id=?').get('main') as any).jsonData)
    expect(u.name).toBe('TestUser')
    db.close()
  })

  it('settings 不兼容结构 → 迁移失败, user_version=0', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE settings (foo TEXT, bar INTEGER, baz BLOB)')
    db.prepare('INSERT INTO settings VALUES (?, ?, ?)').run('x', 1, Buffer.from('test'))
    const r = await migrate(db)
    expect(r.ok).toBe(false)
    expect(db.pragma('user_version', { simple: true })).toBe(0)
    db.close()
  })
})

// ============================================================
// JSON 安全解析 (保持)
// ============================================================
describe('JSON 安全解析', () => {
  it('无效 JSON → 中止迁移', async () => {
    const db = new Database(':memory:')
    createBadJsonDatabase(db)
    const r = await migrate(db)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.message).toMatch(/JSON/)
    expect(db.pragma('user_version', { simple: true })).toBe(0)
    db.close()
  })

  it('空字符串 tags → 空数组', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE games (id TEXT PRIMARY KEY, name TEXT, tags TEXT, executablePath TEXT, isFavorite INTEGER, addedDate TEXT)')
    db.prepare('INSERT INTO games VALUES (?,?,?,?,?,?)').run('g', 'Test', '', 'D:\\t.exe', 0, '2024-01-01T00:00:00.000Z')
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    const g = JSON.parse((db.prepare('SELECT jsonData FROM games WHERE id=?').get('g') as any).jsonData)
    expect(g.tags).toEqual([])
    db.close()
  })
})

// ============================================================
// 综合场景 (保持)
// ============================================================
describe('综合场景', () => {
  it('空数据库迁移', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.toVersion).toBeGreaterThanOrEqual(1)
    for (const t of ['games', 'settings', 'user', 'achievements', 'pages']) {
      expect(tableExists(db, t)).toBe(true)
    }
    db.close()
  })

  it('全旧库迁移后所有数据类型完整', async () => {
    const db = new Database(':memory:')
    createFullOldDatabase(db)
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    expect(countRows(db, 'games')).toBe(1)
    expect(countRows(db, 'video')).toBe(2)
    expect(countRows(db, 'audio')).toBe(1)
    expect(countRows(db, 'novel')).toBe(1)
    expect(countRows(db, 'website')).toBe(1)
    expect(countRows(db, 'manga')).toBe(1)
    expect(countRows(db, 'software')).toBe(1)
    expect(countRows(db, 'videoFolder')).toBe(1)
    expect(countRows(db, 'settings')).toBe(1)
    expect(countRows(db, 'user')).toBe(1)
    expect(countRows(db, 'achievements')).toBe(1)
    expect(countRows(db, 'pages')).toBe(1)
    db.close()
  })

  it('重复运行幂等', async () => {
    const db = new Database(':memory:')
    createFullOldDatabase(db)
    const r1 = await migrate(db)
    expect(r1.ok).toBe(true)
    const v1 = db.pragma('user_version', { simple: true })
    const counts: Record<string, number> = {}
    for (const t of ['games', 'video', 'audio', 'settings', 'user', 'achievements']) {
      counts[t] = countRows(db, t)
    }
    const r2 = await migrate(db)
    expect(r2.ok).toBe(true)
    if (r2.ok) {
      expect(r2.appliedMigrations).toHaveLength(0)
      expect(r2.backupPath).toBeNull()
    }
    expect(db.pragma('user_version', { simple: true })).toBe(v1)
    for (const t of Object.keys(counts)) {
      expect(countRows(db, t)).toBe(counts[t])
    }
    db.close()
  })

  it('v1成功v2失败→user_version=1, 备份integrity_check=ok', async () => {
    const tmpDir = createTempDir()
    const dbPath = path.join(tmpDir.path, 'fail-test.db')
    const db = new Database(dbPath)
    createFullOldDatabase(db)
    const bd = createTempDir()
    const list = [
      require('../../electron/database/migrations/migrations/001-initial-baseline'),
      { version: 2, name: 'failing', up(d: Database.Database) { d.exec('CREATE TABLE should_rollback (id INTEGER PRIMARY KEY, val TEXT)'); d.prepare('INSERT INTO should_rollback VALUES (?,?)').run(1, 'data'); throw new Error('模拟失败: 磁盘满') } },
      { version: 3, name: 'never-run', up(d: Database.Database) { d.exec('CREATE TABLE never (x INTEGER)') } },
    ]
    try {
      const r = await runMigrations(db, { migrations: list, backupDir: bd.path })
      expect(r.ok).toBe(false)
      if (!r.ok) {
        expect(r.failedVersion).toBe(2)
        expect(r.appliedMigrations).toHaveLength(1)
        expect(r.appliedMigrations[0].version).toBe(1)
        expect(r.fromVersion).toBe(0)
      }
      expect(db.pragma('user_version', { simple: true })).toBe(1)
      expect(tableExists(db, 'should_rollback')).toBe(false)
      expect(tableExists(db, 'never')).toBe(false)
      const g = JSON.parse((db.prepare('SELECT jsonData FROM games WHERE id=?').get('game-1') as any).jsonData)
      expect(g.name).toBe('Elden Ring')
      if (!r.ok && r.backupPath) {
        expect(fs.existsSync(r.backupPath)).toBe(true)
        const bk = new Database(r.backupPath, { readonly: true })
        expect(bk.pragma('integrity_check', { simple: true })).toBe('ok')
        bk.close()
      }
    } finally {
      db.close()
      try { bd.cleanup() } catch (_) {}
      try { tmpDir.cleanup() } catch (_) {}
    }
  })

  it('高版本数据库返回真 fromVersion', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 999')
    const r = await migrate(db)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.fromVersion).toBe(999)
    expect(db.pragma('user_version', { simple: true })).toBe(999)
    db.close()
  })
})

// ============================================================
// ===== 新测试: 页面索引表 =====
// ============================================================
describe('页面索引表', () => {
  const DEFAULT_PAGE_IDS = ['games', 'software', 'images', 'single-image', 'videos', 'anime-series', 'novels', 'websites', 'audio', 'other', 'test-game']

  it('空数据库迁移后所有默认页面索引表存在', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    for (const pageId of DEFAULT_PAGE_IDS) {
      const tn = pageId.replace(/-/g, '_') + '_page'
      expect(tableExists(db, tn), `页面索引表 ${tn} 应存在`).toBe(true)
    }
    db.close()
  })

  it('所有默认页面索引表结构正确', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    await migrate(db)
    for (const pageId of DEFAULT_PAGE_IDS) {
      const tn = pageId.replace(/-/g, '_') + '_page'
      const info = getTableInfo(db, tn)
      // id PRIMARY KEY
      expect(colInfo(db, tn, 'id')?.pk, `${tn}: id 必须是 PK`).toBe(1)
      // resourceType TEXT NOT NULL
      const rt = colInfo(db, tn, 'resourceType')
      expect(rt, `${tn}: resourceType 列必须存在`).toBeTruthy()
      expect(rt!.notnull, `${tn}: resourceType 必须 NOT NULL`).toBe(1)
      // resourceId TEXT NOT NULL
      const ri = colInfo(db, tn, 'resourceId')
      expect(ri, `${tn}: resourceId 列必须存在`).toBeTruthy()
      expect(ri!.notnull, `${tn}: resourceId 必须 NOT NULL`).toBe(1)
      // 索引
      const indexes = getIndexList(db, tn)
      const hasIdx = indexes.some(ix => ix.name === `idx_${tn}_resource`)
      expect(hasIdx, `${tn}: 索引 idx_${tn}_resource 必须存在`).toBe(true)
    }
    db.close()
  })

  it('games_page 不兼容结构 → 迁移失败, user_version=0', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    // 创建不兼容的 games_page
    db.exec('CREATE TABLE games_page (foo TEXT, bar INTEGER)')
    db.prepare('INSERT INTO games_page VALUES (?,?)').run('x', 1)
    const r = await migrate(db)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.message).toMatch(/结构不正确|页面索引/)
    expect(db.pragma('user_version', { simple: true })).toBe(0)
    db.close()
  })

  it('正确结构的页面索引表迁移后数据完全不变', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    // 先创建正确结构的 videos_page
    db.exec(`CREATE TABLE videos_page (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)`)
    db.exec(`CREATE INDEX "idx_videos_page_resource" ON videos_page(resourceType, resourceId)`)
    db.prepare('INSERT INTO videos_page VALUES (?,?,?)').run('idx-1', 'video', 'video-1')
    db.prepare('INSERT INTO videos_page VALUES (?,?,?)').run('idx-2', 'video', 'video-2')
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    expect(countRows(db, 'videos_page')).toBe(2)
    const rows = db.prepare('SELECT * FROM videos_page ORDER BY id').all() as any[]
    expect(rows[0].resourceId).toBe('video-1')
    expect(rows[1].resourceId).toBe('video-2')
    db.close()
  })

  it('缺失的页面索引表能够正确创建', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    // 不创建页面索引表
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    // 所有默认页面索引表应被创建
    for (const pageId of DEFAULT_PAGE_IDS) {
      const tn = pageId.replace(/-/g, '_') + '_page'
      expect(tableExists(db, tn)).toBe(true)
      expect(countRows(db, tn)).toBe(0) // 新创建的空表
    }
    db.close()
  })

  it('验证索引 idx_<tableName>_resource 存在', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    await migrate(db)
    const tn = 'videos_page'
    const indexes = getIndexList(db, tn)
    const hasIdx = indexes.some(ix => ix.name === `idx_${tn}_resource`)
    expect(hasIdx).toBe(true)
    db.close()
  })

  it('pages 表中的自定义页面 ID 生成对应索引表', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    // 在 pages 表中注册自定义页面
    db.exec(`CREATE TABLE pages (id TEXT PRIMARY KEY, name TEXT NOT NULL)`)
    db.prepare('INSERT INTO pages VALUES (?,?)').run('custom-page', 'Custom Page')
    db.prepare('INSERT INTO pages VALUES (?,?)').run('my-games', 'My Games')
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    // custom-page → custom_page_page
    expect(tableExists(db, 'custom_page_page')).toBe(true)
    // my-games → my_games_page
    expect(tableExists(db, 'my_games_page')).toBe(true)
    // 结构正确
    for (const tn of ['custom_page_page', 'my_games_page']) {
      const info = getTableInfo(db, tn)
      expect(colInfo(db, tn, 'id')?.pk).toBe(1)
      expect(colInfo(db, tn, 'resourceType')?.notnull).toBe(1)
      expect(colInfo(db, tn, 'resourceId')?.notnull).toBe(1)
      const indexes = getIndexList(db, tn)
      expect(indexes.some(ix => ix.name === `idx_${tn}_resource`)).toBe(true)
    }
    db.close()
  })

  it('所有默认页面索引表参数化测试: 结构一致', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    await migrate(db)
    for (const pageId of DEFAULT_PAGE_IDS) {
      const tn = pageId.replace(/-/g, '_') + '_page'
      const cols = getColumns(db, tn)
      expect(cols).toContain('id')
      expect(cols).toContain('resourceType')
      expect(cols).toContain('resourceId')
      expect(colInfo(db, tn, 'id')?.pk).toBe(1)
    }
    db.close()
  })
})

// ============================================================
// ===== 新测试: 约束级 schema 验证 =====
// ============================================================
describe('约束验证', () => {
  it('settings 列名正确但没有主键和NOT NULL → 自动修复或失败, user_version=0', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    // 创建 settings 表：列齐全但约束缺失
    db.exec('CREATE TABLE settings (id TEXT, jsonData TEXT, timestamp TEXT, version TEXT)')
    db.prepare('INSERT INTO settings VALUES (?,?,?,?)').run('main', JSON.stringify({ theme: 'dark' }), null, null)
    const r = await migrate(db)
    // repairConstraints 应该修复此问题
    expect(r.ok).toBe(true)
    // 验证约束已修复
    const info = getTableInfo(db, 'settings')
    expect(colInfo(db, 'settings', 'id')?.pk, 'id 应为 PK').toBe(1)
    expect(colInfo(db, 'settings', 'jsonData')?.notnull, 'jsonData 应为 NOT NULL').toBe(1)
    // 数据保留
    const s = JSON.parse((db.prepare('SELECT jsonData FROM settings WHERE id=?').get('main') as any).jsonData)
    expect(s.theme).toBe('dark')
    db.close()
  })

  it('资源表 games id 不是主键 → 自动修复', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE games (id TEXT, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)')
    db.prepare('INSERT INTO games VALUES (?,?,?,?)').run('g1', JSON.stringify({ name: 'Test' }), null, null)
    const r = await migrate(db)
    // repairConstraints 检测到 id 非 PK → 原子重建修复
    expect(r.ok).toBe(true)
    expect(colInfo(db, 'games', 'id')?.pk).toBe(1)
    expect(countRows(db, 'games')).toBe(1)
    db.close()
  })

  it('页面索引表 resourceType 缺少 NOT NULL → 自动修复保留数据', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    // 创建列齐但缺 NOT NULL 的 videos_page
    db.exec('CREATE TABLE videos_page (id TEXT PRIMARY KEY, resourceType TEXT, resourceId TEXT NOT NULL)')
    db.prepare('INSERT INTO videos_page VALUES (?,?,?)').run('idx-1', 'video', 'v-1')
    const r = await migrate(db)
    // repairConstraints 应修复
    expect(r.ok).toBe(true)
    expect(colInfo(db, 'videos_page', 'resourceType')?.notnull).toBe(1)
    expect(colInfo(db, 'videos_page', 'resourceId')?.notnull).toBe(1)
    // 数据保留
    expect(countRows(db, 'videos_page')).toBe(1)
    const row = db.prepare('SELECT * FROM videos_page WHERE id=?').get('idx-1') as any
    expect(row.resourceId).toBe('v-1')
    db.close()
  })

  it('pages.name 缺少 NOT NULL → 自动修复保留数据', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE pages (id TEXT PRIMARY KEY, name TEXT, description TEXT, icon TEXT, addedDate TEXT, updatedDate TEXT)')
    db.prepare('INSERT INTO pages VALUES (?,?,?,?,?,?)').run('games', 'Games', null, null, null, null)
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    expect(colInfo(db, 'pages', 'name')?.notnull).toBe(1)
    expect(countRows(db, 'pages')).toBe(1)
    db.close()
  })

  it('页面表缺少联合索引 → 自动创建', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    // 创建正确结构但无索引
    db.exec('CREATE TABLE videos_page (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)')
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    const indexes = getIndexList(db, 'videos_page')
    expect(indexes.some(ix => ix.name === 'idx_videos_page_resource')).toBe(true)
    db.close()
  })

  it('validate 失败 → 数据、表结构和 user_version 全部回滚', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    // 先创建一些旧数据
    createFullOldDatabase(db)
    const bd = createTempDir()

    // 构造带 validate 会失败的迁移列表
    const badList = [
      {
        version: 1, name: 'setup',
        up(d: Database.Database) {
          d.exec('CREATE TABLE IF NOT EXISTS perm_data (id INTEGER PRIMARY KEY, val TEXT)')
          d.prepare('INSERT INTO perm_data VALUES (?,?)').run(1, 'hello')
        },
        validate(d: Database.Database) {
          const info = (d.prepare('PRAGMA table_info(perm_data)').all() as any[])
          const idCol = info.find((c: any) => c.name === 'id')
          if (!idCol || idCol.pk === 0) throw new Error('id 必须为 PK')
        },
      },
      {
        version: 2, name: 'will-fail-validate',
        up(d: Database.Database) {
          d.exec('CREATE TABLE bad_table (x TEXT, y TEXT)')
          d.prepare('INSERT INTO bad_table VALUES (?,?)').run('a', 'b')
        },
        validate(d: Database.Database) {
          throw new Error('validate 失败: 缺少必需约束')
        },
      },
      { version: 3, name: 'never', up(d: Database.Database) { d.exec('CREATE TABLE never (z INTEGER)') } },
    ]

    try {
      const r = await runMigrations(db, { migrations: badList, backupDir: bd.path })
      expect(r.ok).toBe(false)
      if (!r.ok) {
        expect(r.failedVersion).toBe(2)
        expect(r.appliedMigrations).toHaveLength(1)
      }
      // user_version = 1
      expect(db.pragma('user_version', { simple: true })).toBe(1)
      // v1 数据存在
      expect(tableExists(db, 'perm_data')).toBe(true)
      // v2 表被回滚
      expect(tableExists(db, 'bad_table')).toBe(false)
      // v3 未运行
      expect(tableExists(db, 'never')).toBe(false)
    } finally {
      db.close()
      try { bd.cleanup() } catch (_) {}
    }
  })
})

// ============================================================
// fromJSON 真实模型加载测试
// ============================================================
describe('fromJSON 真实模型加载', () => {
  it('Game.fromJSON 加载迁移后数据', async () => {
    const db = new Database(':memory:')
    createFullOldDatabase(db)
    await migrate(db)
    const row = db.prepare('SELECT jsonData FROM games WHERE id=?').get('game-1') as any
    const jsonData = JSON.parse(row.jsonData)

    // 调用真实 Game.fromJSON（使用动态 import 加载 ESM/TS 模块）
    const { Game } = await import('../../src/configs/resources/game')
    const game = Game.fromJSON(jsonData)

    // 断言 ResourceField 值
    expect(game.resourcePath.value).toBe('D:\\Games\\Elden Ring\\eldenring.exe')
    expect(game.resourceType.value).toBe('game')
    expect(game.id.value).toBe('game-1')
    expect(game.name.value).toBe('Elden Ring')
    expect(game.isFavorite.value).toBe(true)
    expect(Array.isArray(game.tags.value)).toBe(true)
    expect(game.tags.value).toContain('RPG')
    expect(Array.isArray(game.visitedSessions.value)).toBe(true)
    expect(game.visitedSessions.value).toEqual(['2024-06-01T14:00:00.000Z'])
    // 旧字段名不存在于模型上
    expect((game as any).executablePath).toBeUndefined()
    db.close()
  })

  it('Video.fromJSON 加载迁移后数据', async () => {
    const db = new Database(':memory:')
    createFullOldDatabase(db)
    await migrate(db)
    const row = db.prepare('SELECT jsonData FROM video WHERE id=?').get('video-1') as any
    const jsonData = JSON.parse(row.jsonData)

    const { Video } = await import('../../src/configs/resources/video')
    const video = Video.fromJSON(jsonData)

    expect(video.resourcePath.value).toBe('D:\\Videos\\Inception.mp4')
    expect(video.resourceType.value).toBe('movie')
    expect(video.id.value).toBe('video-1')
    expect(video.name.value).toBe('Inception')
    expect(Array.isArray(video.visitedSessions.value)).toBe(true)
    expect(video.visitedSessions.value).toEqual(['2024-06-10T20:00:00.000Z'])
    expect((video as any).filePath).toBeUndefined()
    db.close()
  })
})

// ============================================================
// ===== 新测试: SQL 列类型验证 =====
// ============================================================
describe('SQL 列类型验证', () => {
  it('settings 使用 INTEGER id 和 BLOB jsonData → 迁移修复成功', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE settings (id INTEGER PRIMARY KEY, jsonData BLOB NOT NULL, timestamp INTEGER, version INTEGER)')
    db.prepare('INSERT INTO settings VALUES (?,?,?,?)').run(1, Buffer.from(JSON.stringify({ theme: 'dark' })), 123, 1)
    const r = await migrate(db)
    // 列名齐全但类型错误 → repairConstraints 应原子重建修复
    expect(r.ok).toBe(true)
    // 验证类型已修复
    expect(normalizeType(colInfo(db, 'settings', 'id')?.type)).toBe('TEXT')
    expect(normalizeType(colInfo(db, 'settings', 'jsonData')?.type)).toBe('TEXT')
    // 数据保留（id 在 INTEGER→TEXT 转换后保留原值）
    const row = db.prepare('SELECT * FROM settings').get() as any
    expect(JSON.parse(row.jsonData).theme).toBe('dark')
    db.close()
  })

  it('资源表 games 使用 INTEGER id → 自动修复为 TEXT', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE games (id INTEGER PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)')
    db.prepare('INSERT INTO games VALUES (?,?,?,?)').run(1, JSON.stringify({ name: 'Test' }), null, null)
    const r = await migrate(db)
    // repairConstraints 检测到 INTEGER id → 原子重建修复
    expect(r.ok).toBe(true)
    expect(normalizeType(colInfo(db, 'games', 'id')?.type)).toBe('TEXT')
    expect(countRows(db, 'games')).toBe(1)
    db.close()
  })

  it('页面索引表 resourceType BLOB → 修复或失败', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE videos_page (id TEXT PRIMARY KEY, resourceType BLOB NOT NULL, resourceId TEXT NOT NULL)')
    const r = await migrate(db)
    // repairConstraints 应原子重建修复
    expect(r.ok).toBe(true)
    expect(normalizeType(colInfo(db, 'videos_page', 'resourceType')?.type)).toBe('TEXT')
    db.close()
  })

  it('页面索引表 id INTEGER + resourceId INTEGER → 修复或失败', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE games_page (id INTEGER PRIMARY KEY, resourceType TEXT NOT NULL, resourceId INTEGER NOT NULL)')
    db.prepare('INSERT INTO games_page VALUES (?,?,?)').run(1, 'game', 42)
    const r = await migrate(db)
    // repairConstraints 原子重建，数据保留
    expect(r.ok).toBe(true)
    expect(normalizeType(colInfo(db, 'games_page', 'id')?.type)).toBe('TEXT')
    expect(normalizeType(colInfo(db, 'games_page', 'resourceId')?.type)).toBe('TEXT')
    expect(countRows(db, 'games_page')).toBe(1)
    db.close()
  })

  it('pages.name BLOB → 修复或失败', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE pages (id TEXT PRIMARY KEY, name BLOB NOT NULL, description TEXT, icon TEXT, addedDate TEXT, updatedDate TEXT)')
    db.prepare('INSERT INTO pages VALUES (?,?,?,?,?,?)').run('games', 'Games', null, null, null, null)
    const r = await migrate(db)
    // repairConstraints 原子重建
    expect(r.ok).toBe(true)
    expect(normalizeType(colInfo(db, 'pages', 'name')?.type)).toBe('TEXT')
    expect(countRows(db, 'pages')).toBe(1)
    db.close()
  })

  it('achievements.unlocked TEXT → 自动修复为 INTEGER', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE achievements (achievementId TEXT PRIMARY KEY, unlocked TEXT, unlockTime TEXT)')
    db.prepare('INSERT INTO achievements VALUES (?,?,?)').run('a1', 'yes', null)
    const r = await migrate(db)
    // repairConstraints 检测到 unlocked TEXT → 原子重建修复
    expect(r.ok).toBe(true)
    expect(normalizeType(colInfo(db, 'achievements', 'unlocked')?.type)).toBe('INTEGER')
    expect(countRows(db, 'achievements')).toBe(1)
    db.close()
  })

  it('所有正确类型结构继续迁移成功', async () => {
    const db = new Database(':memory:')
    createFullOldDatabase(db)
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    // 验证类型正确
    expect(normalizeType(colInfo(db, 'settings', 'id')?.type)).toBe('TEXT')
    expect(normalizeType(colInfo(db, 'settings', 'jsonData')?.type)).toBe('TEXT')
    expect(normalizeType(colInfo(db, 'user', 'id')?.type)).toBe('TEXT')
    expect(normalizeType(colInfo(db, 'games', 'id')?.type)).toBe('TEXT')
    expect(normalizeType(colInfo(db, 'games', 'jsonData')?.type)).toBe('TEXT')
    expect(normalizeType(colInfo(db, 'pages', 'name')?.type)).toBe('TEXT')
    expect(normalizeType(colInfo(db, 'achievements', 'unlocked')?.type)).toBe('INTEGER')
    db.close()
  })
})

// ============================================================
// ===== 新测试: 辅助列 TEXT 类型验证 =====
// ============================================================
describe('辅助列 TEXT 类型验证', () => {
  it('资源表 timestamp INTEGER + version BLOB → 修复为 TEXT', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE games (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp INTEGER, version BLOB)')
    db.prepare('INSERT INTO games VALUES (?,?,?,?)').run('g1', JSON.stringify({ name: 'Test' }), 123, Buffer.from('v1'))
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    expect(normalizeType(colInfo(db, 'games', 'timestamp')?.type)).toBe('TEXT')
    expect(normalizeType(colInfo(db, 'games', 'version')?.type)).toBe('TEXT')
    expect(db.pragma('user_version', { simple: true })).toBeGreaterThanOrEqual(1)
    expect(countRows(db, 'games')).toBe(1)
    const g = JSON.parse((db.prepare('SELECT jsonData FROM games WHERE id=?').get('g1') as any).jsonData)
    expect(g.name).toBe('Test')
    db.close()
  })

  it('settings timestamp INTEGER + version BLOB → 修复为 TEXT', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE settings (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp INTEGER, version BLOB)')
    db.prepare('INSERT INTO settings VALUES (?,?,?,?)').run('main', JSON.stringify({ theme: 'dark' }), 456, Buffer.from('v'))
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    expect(normalizeType(colInfo(db, 'settings', 'timestamp')?.type)).toBe('TEXT')
    expect(normalizeType(colInfo(db, 'settings', 'version')?.type)).toBe('TEXT')
    const row = db.prepare('SELECT jsonData FROM settings').get() as any
    expect(JSON.parse(row.jsonData).theme).toBe('dark')
    db.close()
  })

  it('user timestamp REAL + version INTEGER → 修复为 TEXT', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE user (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp REAL, version INTEGER)')
    db.prepare('INSERT INTO user VALUES (?,?,?,?)').run('main', JSON.stringify({ name: 'U' }), 1.5, 2)
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    expect(normalizeType(colInfo(db, 'user', 'timestamp')?.type)).toBe('TEXT')
    expect(normalizeType(colInfo(db, 'user', 'version')?.type)).toBe('TEXT')
    const row = db.prepare('SELECT jsonData FROM user').get() as any
    expect(JSON.parse(row.jsonData).name).toBe('U')
    db.close()
  })

  it('pages 可选列类型全错 → 全部修复为 TEXT', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE pages (id TEXT PRIMARY KEY, name TEXT NOT NULL, description BLOB, icon INTEGER, addedDate REAL, updatedDate BLOB)')
    db.prepare('INSERT INTO pages VALUES (?,?,?,?,?,?)').run('games', 'Games', Buffer.from('desc'), 42, 3.14, Buffer.from('upd'))
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    expect(normalizeType(colInfo(db, 'pages', 'description')?.type)).toBe('TEXT')
    expect(normalizeType(colInfo(db, 'pages', 'icon')?.type)).toBe('TEXT')
    expect(normalizeType(colInfo(db, 'pages', 'addedDate')?.type)).toBe('TEXT')
    expect(normalizeType(colInfo(db, 'pages', 'updatedDate')?.type)).toBe('TEXT')
    expect(countRows(db, 'pages')).toBe(1)
    const row = db.prepare('SELECT * FROM pages WHERE id=?').get('games') as any
    expect(row.name).toBe('Games')
    db.close()
  })

  it('achievements.unlockTime BLOB → 修复为 TEXT', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE achievements (achievementId TEXT PRIMARY KEY, unlocked INTEGER DEFAULT 0, unlockTime BLOB)')
    db.prepare('INSERT INTO achievements VALUES (?,?,?)').run('a1', 1, Buffer.from('2024-01-01'))
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    expect(normalizeType(colInfo(db, 'achievements', 'unlockTime')?.type)).toBe('TEXT')
    expect(countRows(db, 'achievements')).toBe(1)
    db.close()
  })

  it('正确TEXT类型且值为NULL → 迁移成功', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE games (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)')
    db.prepare('INSERT INTO games VALUES (?,?,?,?)').run('g1', JSON.stringify({ name: 'Test' }), null, null)
    db.exec('CREATE TABLE settings (id TEXT PRIMARY KEY DEFAULT \'main\', jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)')
    db.prepare('INSERT INTO settings VALUES (?,?,?,?)').run('main', JSON.stringify({ theme: 'dark' }), null, null)
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    expect(db.pragma('user_version', { simple: true })).toBeGreaterThanOrEqual(1)
    expect(countRows(db, 'games')).toBe(1)
    const g = JSON.parse((db.prepare('SELECT jsonData FROM games WHERE id=?').get('g1') as any).jsonData)
    expect(g.name).toBe('Test')
    db.close()
  })
})

// ============================================================
// ===== 新测试: 联合索引顺序严格验证 =====
// ============================================================
describe('联合索引顺序严格验证', () => {
  it('反序索引 (resourceId, resourceType) → 修复或失败', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE games_page (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)')
    // 创建反序索引
    db.exec('CREATE INDEX idx_games_page_resource ON games_page(resourceId, resourceType)')
    const r = await migrate(db)
    // repairIndex 应删除并重建正确顺序的索引
    expect(r.ok).toBe(true)
    // 验证索引列顺序严格为 resourceType, resourceId
    const ixInfo = (db.prepare('PRAGMA index_info("idx_games_page_resource")').all() as any[])
    ixInfo.sort((a: any, b: any) => a.seqno - b.seqno)
    const cols = ixInfo.map((c: any) => c.name)
    expect(cols).toEqual(['resourceType', 'resourceId'])
    db.close()
  })

  it('额外列索引 (resourceType, resourceId, id) → 被修复为正确结构', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE videos_page (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)')
    db.exec('CREATE INDEX idx_videos_page_resource ON videos_page(resourceType, resourceId, id)')
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    const ixInfo = (db.prepare('PRAGMA index_info("idx_videos_page_resource")').all() as any[])
    ixInfo.sort((a: any, b: any) => a.seqno - b.seqno)
    const cols = ixInfo.map((c: any) => c.name)
    // 修复后只有 resourceType 和 resourceId
    expect(cols).toEqual(['resourceType', 'resourceId'])
    db.close()
  })

  it('完全缺失索引 → 修复后索引存在且顺序正确', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE games_page (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)')
    // 不创建索引
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    const ixInfo = (db.prepare('PRAGMA index_info("idx_games_page_resource")').all() as any[])
    ixInfo.sort((a: any, b: any) => a.seqno - b.seqno)
    const cols = ixInfo.map((c: any) => c.name)
    expect(cols).toEqual(['resourceType', 'resourceId'])
    db.close()
  })

  it('正确顺序索引 → 保持不变', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    db.exec('CREATE TABLE games_page (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)')
    db.exec('CREATE INDEX idx_games_page_resource ON games_page(resourceType, resourceId)')
    const r = await migrate(db)
    expect(r.ok).toBe(true)
    const ixInfo = (db.prepare('PRAGMA index_info("idx_games_page_resource")').all() as any[])
    ixInfo.sort((a: any, b: any) => a.seqno - b.seqno)
    const cols = ixInfo.map((c: any) => c.name)
    expect(cols).toEqual(['resourceType', 'resourceId'])
    db.close()
  })
})

// ============================================================
// DI / 禁止业务表 (保持)
// ============================================================
describe('DI 与注册表', () => {
  it('注入3个迁移按顺序执行', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    const bd = createTempDir()
    const order: number[] = []
    const list = [
      { version: 1, name: '1st', up(d: Database.Database) { d.exec('CREATE TABLE s1 (id INTEGER PRIMARY KEY)'); order.push(1) } },
      { version: 2, name: '2nd', up(d: Database.Database) { d.exec('CREATE TABLE s2 (id INTEGER PRIMARY KEY)'); order.push(2) } },
      { version: 3, name: '3rd', up(d: Database.Database) { d.exec('CREATE TABLE s3 (id INTEGER PRIMARY KEY)'); order.push(3) } },
    ]
    try {
      const r = await runMigrations(db, { migrations: list, backupDir: bd.path })
      expect(r.ok).toBe(true)
      expect(order).toEqual([1, 2, 3])
      expect(db.pragma('user_version', { simple: true })).toBe(3)
    } finally { db.close(); bd.cleanup() }
  })

  it('乱序拒绝', async () => {
    const db = new Database(':memory:')
    const bd = createTempDir()
    const r = await runMigrations(db, { migrations: [{ version: 2, name: 'x', up() {} }, { version: 1, name: 'y', up() {} }], backupDir: bd.path })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.message).toMatch(/顺序/)
    db.close(); bd.cleanup()
  })
})

describe('禁止业务表', () => {
  it('不创建第3阶段之后的业务表 (storage_binding / favorites)', async () => {
    const db = new Database(':memory:')
    db.pragma('user_version = 0')
    await migrate(db)
    // resource_activity 属于第3阶段，已允许创建
    // resource_folders 属于第8阶段，已允许创建
    for (const t of ['storage_binding', 'favorites']) {
      expect(tableExists(db, t)).toBe(false)
    }
    db.close()
  })
})
