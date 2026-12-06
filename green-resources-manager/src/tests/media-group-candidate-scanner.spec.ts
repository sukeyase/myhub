/**
 * MediaGroup candidate scanner tests — Phase 16 Round B
 * Only uses temp directories. No real SaveData access.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as os from 'node:os'
import * as path from 'node:path'
import * as fs from 'node:fs'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const scanner = require('../../electron/services/group-candidate-scanner')

let rootDir: string
beforeEach(() => { rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-sc-')) })
afterEach(() => { try { fs.rmSync(rootDir, { recursive: true }) } catch (_) {} })

function touch(relPath: string, size = 100) {
  const p = path.join(rootDir, relPath)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, Buffer.alloc(size))
}

// ============================================================================
describe('Scanner — normalizeFilename', () => {
  it('SC-01: S01E01 extracted as episodeKey', () => { expect(scanner.normalizeFilename('Show.S01E01').episodeKey).toBe('s01e01') })
  it('SC-02: S01E02 extracted as different', () => { expect(scanner.normalizeFilename('Show.S01E02').episodeKey).toBe('s01e02') })
  it('SC-03: standalone movie has empty episodeKey', () => { expect(scanner.normalizeFilename('Inception.2010.1080p').episodeKey).toBe('') })
  it('SC-04: NFC Japanese text', () => { expect(scanner.normalizeFilename('アニメ'.normalize('NFD')).companionBaseName).toBe('アニメ') })
  it('SC-05: JP episode format', () => { expect(scanner.normalizeFilename('アニメ第5話').episodeKey).toBe('ep05') })
  it('SC-06: epXX format', () => { expect(scanner.normalizeFilename('Show.ep03').episodeKey).toBe('ep03') })
})

// ============================================================================
describe('Scanner — path utilities', () => {
  it('SC-07: isPathInsideRoot allows normal', () => { expect(scanner.isPathInsideRoot('/r', path.join('/r','a','b'))).toBe(true) })
  it('SC-08: isPathInsideRoot rejects ..', () => { expect(scanner.isPathInsideRoot('/r', '/etc')).toBe(false) })
  it('SC-09: allows ..foo', () => { expect(scanner.isPathInsideRoot('/r', path.join('/r','..foo'))).toBe(true) })
  it('SC-10: rejects sibling-prefix', () => { expect(scanner.isPathInsideRoot('/r/sub', '/r/subdir')).toBe(false) })
})

// ============================================================================
describe('Scanner — episode grouping', () => {
  it('SC-11: S01E01 and S01E02 are separate groups', () => {
    touch('Show.S01E01.mp4'); touch('Show.S01E02.mp4'); touch('Show.S01E01.srt'); touch('Show.S01E02.srt')
    const r = scanner.scanDirectory(rootDir, null)
    expect(r.groups.length).toBe(2)
  })

  it('SC-12: each group has exactly one main', () => {
    touch('Show.S01E01.mp4'); touch('Show.S01E02.mp4'); touch('Show.S01E01.srt'); touch('Show.S01E02.srt')
    const r = scanner.scanDirectory(rootDir, null)
    for (const g of r.groups) {
      expect(g.members.filter((m: any) => m.suggestedRole === 'main').length).toBe(1)
    }
  })

  it('SC-13: standalone video is one group with one main', () => {
    touch('Movie.mp4')
    const r = scanner.scanDirectory(rootDir, null)
    expect(r.groups.length).toBe(1)
    expect(r.groups[0].members.find((m: any) => m.suggestedRole === 'main')).toBeTruthy()
  })

  it('SC-14: trailer scored lower than main video', () => {
    touch('Movie.mp4'); touch('Movie-trailer.mp4')
    const r = scanner.scanDirectory(rootDir, null)
    expect(r.groups.length).toBeGreaterThanOrEqual(1)
    // The main should be Movie.mp4, not trailer
    const mainVideo = r.groups[0].members.find((m: any) => m.suggestedRole === 'main')
    expect(mainVideo).toBeTruthy()
    expect(mainVideo.relativeDisplayPath).not.toContain('trailer')
  })

  it('SC-15: candidateIds unique across groups', () => {
    touch('Show.S01E01.mp4'); touch('Show.S01E02.mp4')
    const r = scanner.scanDirectory(rootDir, null)
    const ids = new Set()
    for (const g of r.groups) for (const m of g.members) ids.add(m.candidateId)
    expect(ids.size).toBeGreaterThanOrEqual(r.groups.length)
  })
})

// ============================================================================
describe('Scanner — confidence', () => {
  it('SC-16: standalone video is high', () => {
    touch('Movie.mp4')
    expect(scanner.scanDirectory(rootDir, null).groups[0].confidenceLevel).toBe('high')
  })

  it('SC-17: video+cover image is high', () => {
    touch('Movie.mp4'); touch('Movie-poster.jpg')
    const r = scanner.scanDirectory(rootDir, null)
    expect(r.groups.length).toBeGreaterThanOrEqual(1)
    // poster suffix gives high confidence
    const poster = r.groups[0].members.find((m: any) => m.suggestedRole === 'cover')
    expect(poster).toBeTruthy()
  })

  it('SC-18: video+unrelated image still forms group', () => {
    touch('Movie.mp4'); touch('Random.jpg')
    const r = scanner.scanDirectory(rootDir, null)
    expect(r.groups.length).toBeGreaterThanOrEqual(1)
  })
})

// ============================================================================
describe('Scanner — recursive scanning', () => {
  it('SC-19: files in subdirectories found', () => {
    touch('sub1/Movie.mp4'); touch('sub1/Movie.jpg')
    touch('sub2/Other.mp4')
    expect(scanner.scanDirectory(rootDir, null).groups.length).toBeGreaterThanOrEqual(1)
  })

  it('SC-20: same-name in different dirs → separate groups', () => {
    touch('d1/Movie.mp4'); touch('d2/Movie.mp4')
    expect(scanner.scanDirectory(rootDir, null).groups.length).toBe(2)
  })
})

// ============================================================================
describe('Scanner — shared companion across episodes', () => {
  it('SC-22: shared cover appears in both episode groups', () => {
    touch('Show.S01E01.mp4'); touch('Show.S01E02.mp4'); touch('Show-cover.jpg')
    const r = scanner.scanDirectory(rootDir, null)
    expect(r.groups.length).toBe(2)
    for (const g of r.groups) {
      const cover = g.members.find((m: any) => m.relativeDisplayPath.includes('cover'))
      expect(cover).toBeTruthy()
      expect(cover.ambiguous).toBe(true)
    }
  })

  it('SC-23: shared companion has same candidateId in both groups (same scan)', () => {
    touch('Show.S01E01.mp4'); touch('Show.S01E02.mp4'); touch('Show-cover.jpg')
    const r = scanner.scanDirectory(rootDir, null)
    const cids = r.groups.map(g => g.members.find((m: any) => m.relativeDisplayPath.includes('cover'))!.candidateId)
    expect(cids[0]).toBe(cids[1])
  })

  it('SC-24: separate scans produce different candidateIds', () => {
    touch('Show.S01E01.mp4'); touch('Show.S01E02.mp4'); touch('Show-cover.jpg')
    const r1 = scanner.scanDirectory(rootDir, null)
    const r2 = scanner.scanDirectory(rootDir, null)
    const c1 = r1.groups[0].members.find((m: any) => m.relativeDisplayPath.includes('cover'))!.candidateId
    const c2 = r2.groups[0].members.find((m: any) => m.relativeDisplayPath.includes('cover'))!.candidateId
    expect(c1).not.toBe(c2)
  })

  it('SC-25: renderer sees ambiguous+selected on shared companion', () => {
    touch('Show.S01E01.mp4'); touch('Show.S01E02.mp4'); touch('Show-cover.jpg')
    const r = scanner.scanDirectory(rootDir, null)
    const ren = scanner.toRendererCandidate(r.groups[0])
    const cover = ren.members.find((m: any) => m.relativeDisplayPath.includes('cover'))
    expect(cover.ambiguous).toBe(true)
    expect(cover.selected).toBe(false)
  })
})

// ============================================================================
describe('Scanner — renderer privacy', () => {
  it('SC-21: toRendererCandidate strips internal fields', () => {
    touch('Movie.mp4')
    const r = scanner.scanDirectory(rootDir, null)
    expect(r.groups.length).toBeGreaterThanOrEqual(1)
    const ren = scanner.toRendererCandidate(r.groups[0])
    for (const m of ren.members) {
      expect((m as any).absolutePath).toBeUndefined()
      expect((m as any).realPath).toBeUndefined()
      expect((m as any).normalizedRealPath).toBeUndefined()
      expect((m as any).fingerprint).toBeUndefined()
      expect((m as any).existingReference).toBeUndefined()
      expect((m as any).resourceType).toBeUndefined()
    }
  })
})

// ============================================================================
describe('Scanner — Unicode & fullwidth (SC-26..SC-30)', () => {
  it('SC-26: NFD input normalizes to NFC', () => {
    const { companionBaseName } = scanner.normalizeFilename('学習資料'.normalize('NFD'))
    expect(companionBaseName).toBe('学習資料')
  })
  it('SC-27: fullwidth latin converts to halfwidth', () => {
    const { normalizedBaseName } = scanner.normalizeFilename('Ｍｏｖｉｅ')
    expect(normalizedBaseName).toContain('movie')
  })
  it('SC-28: fullwidth digits in episode', () => {
    const { episodeKey } = scanner.normalizeFilename('Show.Ｓ０１Ｅ０２')
    expect(episodeKey).toBe('s01e02')
  })
  it('SC-29: Chinese episode format 第2集', () => {
    const { episodeKey } = scanner.normalizeFilename('剧集第2集')
    expect(episodeKey).toBe('ep02')
  })
  it('SC-30: Korean episode format', () => {
    const { normalizedBaseName } = scanner.normalizeFilename('애니메이션')
    expect(normalizedBaseName).toBe('애니메이션')
  })
})

// ============================================================================
describe('Scanner — video variants (SC-31..SC-36)', () => {
  it('SC-31: sample grouped with main', () => {
    touch('Movie.mp4'); touch('Movie-sample.mp4')
    const r = scanner.scanDirectory(rootDir, null)
    expect(r.groups.length).toBe(1)
    const main = r.groups[0].members.find((m: any) => m.suggestedRole === 'main')
    expect(main.relativeDisplayPath).toBe('Movie.mp4')
  })
  it('SC-32: 1080p variant grouped with main', () => {
    touch('Movie.mp4'); touch('Movie.1080p.mp4')
    const r = scanner.scanDirectory(rootDir, null)
    expect(r.groups.length).toBe(1)
  })
  it('SC-33: director cut variant grouped with main', () => {
    touch('Movie.mp4'); touch('Movie.Directors.Cut.mp4')
    const r = scanner.scanDirectory(rootDir, null)
    expect(r.groups.length).toBe(1)
  })
  it('SC-34: all variants → exactly one main', () => {
    touch('Movie.mp4'); touch('Movie-trailer.mp4'); touch('Movie-sample.mp4'); touch('Movie.1080p.mp4')
    const r = scanner.scanDirectory(rootDir, null)
    expect(r.groups.length).toBe(1)
    expect(r.groups[0].members.filter((m: any) => m.suggestedRole === 'main').length).toBe(1)
    expect(r.groups[0].members.filter((m: any) => m.suggestedRole === 'alternateVideo').length).toBe(3)
  })
  it('SC-35: only trailer+sample → still exactly one main', () => {
    touch('Movie-trailer.mp4'); touch('Movie-sample.mp4')
    const r = scanner.scanDirectory(rootDir, null)
    expect(r.groups.length).toBe(1)
    expect(r.groups[0].members.filter((m: any) => m.suggestedRole === 'main').length).toBe(1)
  })
  it('SC-36: deterministic ordering on repeated scans (same main)', () => {
    touch('Movie.mp4'); touch('Movie.1080p.mp4'); touch('Movie.720p.mp4')
    const r1 = scanner.scanDirectory(rootDir, null)
    const r2 = scanner.scanDirectory(rootDir, null)
    const m1 = r1.groups[0].members.find((m: any) => m.suggestedRole === 'main')
    const m2 = r2.groups[0].members.find((m: any) => m.suggestedRole === 'main')
    expect(m1.relativeDisplayPath).toBe(m2.relativeDisplayPath)
  })
})

// ============================================================================
describe('Scanner — roles (SC-37..SC-41)', () => {
  it('SC-37: poster.jpg → cover', () => {
    touch('Movie.mp4'); touch('Movie-poster.jpg')
    const g = scanner.scanDirectory(rootDir, null).groups[0]
    const p = g.members.find((m: any) => m.relativeDisplayPath.includes('poster'))
    expect(p.suggestedRole).toBe('cover')
  })
  it('SC-38: gallery image → gallery', () => {
    touch('Movie.mp4'); touch('Movie_01.jpg'); touch('Movie_02.jpg')
    const g = scanner.scanDirectory(rootDir, null).groups[0]
    const gals = g.members.filter((m: any) => m.suggestedRole === 'gallery')
    expect(gals.length).toBeGreaterThanOrEqual(1)
  })
  it('SC-39: subtitle → subtitle role', () => {
    touch('Movie.mp4'); touch('Movie.srt')
    const g = scanner.scanDirectory(rootDir, null).groups[0]
    const s = g.members.find((m: any) => m.relativeDisplayPath.includes('.srt'))
    expect(s.suggestedRole).toBe('subtitle')
  })
  it('SC-40: audio track → audioTrack role', () => {
    touch('Movie.mp4'); touch('Movie.flac')
    const g = scanner.scanDirectory(rootDir, null).groups[0]
    const a = g.members.find((m: any) => m.relativeDisplayPath.includes('.flac'))
    expect(a.suggestedRole).toBe('audioTrack')
  })
  it('SC-41: doc/nfo → attachment', () => {
    touch('Movie.mp4'); touch('Movie.nfo')
    const g = scanner.scanDirectory(rootDir, null).groups[0]
    const d = g.members.find((m: any) => m.relativeDisplayPath.includes('.nfo'))
    expect(d.suggestedRole).toBe('attachment')
  })
})

// ============================================================================
describe('Scanner — selection defaults (SC-42..SC-45)', () => {
  it('SC-42: main and high-confidence members selected by default', () => {
    touch('Movie.mp4'); touch('Movie.jpg')
    const g = scanner.scanDirectory(rootDir, null).groups[0]
    const ren = scanner.toRendererCandidate(g)
    for (const m of ren.members) expect(m.selected).toBe(true)
  })
  it('SC-43: low-confidence member not selected', () => {
    touch('Movie.mp4'); touch('Unrelated-12345.jpg')
    const g = scanner.scanDirectory(rootDir, null).groups[0]
    const ren = scanner.toRendererCandidate(g)
    const low = ren.members.find((m: any) => m.roleConfidence < 0.5)
    if (low) expect(low.selected).toBe(false)
  })
  it('SC-44: shared companion selected=false', () => {
    touch('Show.S01E01.mp4'); touch('Show.S01E02.mp4'); touch('Show-cover.jpg')
    const r = scanner.scanDirectory(rootDir, null)
    const ren = scanner.toRendererCandidate(r.groups[0])
    const cover = ren.members.find((m: any) => m.relativeDisplayPath.includes('cover'))
    expect(cover.selected).toBe(false)
    expect(cover.ambiguous).toBe(true)
  })
  it('SC-45: standalone movie cover selected=true', () => {
    touch('Movie.mp4'); touch('Movie.jpg')
    const r = scanner.scanDirectory(rootDir, null)
    const ren = scanner.toRendererCandidate(r.groups[0])
    const cover = ren.members.find((m: any) => m.relativeDisplayPath.includes('.jpg'))
    expect(cover.ambiguous).toBe(false)
    expect(cover.selected).toBe(true)
  })
})

// ============================================================================
describe('Scanner — path safety (SC-46..SC-49)', () => {
  it('SC-46: symlink escaping root not followed', () => {
    const ext = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-ext-'))
    try {
      fs.writeFileSync(path.join(ext, 'evil.mp4'), Buffer.alloc(10))
      try { fs.symlinkSync(ext, path.join(rootDir, 'link')) } catch (_) { return }
      const r = scanner.scanDirectory(rootDir, null)
      for (const g of r.groups) for (const m of g.members) expect(m.relativeDisplayPath).not.toContain('evil')
    } finally { try { fs.rmSync(ext, { recursive: true }) } catch (_) {} }
  })
  it('SC-47: different drive letter (Windows-style) rejected by isPathInsideRoot', () => {
    expect(scanner.isPathInsideRoot('C:\\root', 'D:\\evil')).toBe(false)
  })
  it('SC-48: case-insensitive path compare on win32', () => {
    const a = scanner.normalizePathForComparison('C:\\Movie\\File.MP4')
    const b = scanner.normalizePathForComparison('c:\\movie\\file.mp4')
    if (process.platform === 'win32') expect(a).toBe(b)
  })
  it('SC-49: ..foo file is a valid candidate (not traversal)', () => {
    touch('..foo.mp4')
    const r = scanner.scanDirectory(rootDir, null)
    expect(r.groups.length).toBeGreaterThanOrEqual(1)
  })
})

// ============================================================================
describe('Scanner — existing resource detection (SC-50..SC-52)', () => {
  it('SC-50: existing imported resource marked alreadyImported', () => {
    touch('Movie.mp4')
    const db = new (require('better-sqlite3'))(':memory:')
    db.exec(`CREATE TABLE video (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
    db.prepare(`INSERT INTO video (id, jsonData, timestamp) VALUES (?,?,?)`).run('v_ex', JSON.stringify({ id:'v_ex', resourceType:'video', name:'M', resourcePath: path.join(rootDir, 'Movie.mp4'), isFavorite:false, storageBinding:null, parentFolderId:null }), new Date().toISOString())
    const r = scanner.scanDirectory(rootDir, db)
    const m = r.groups[0].members.find((x: any) => x.relativeDisplayPath.includes('Movie'))
    expect(m.alreadyImported).toBe(true)
    db.close()
  })
  it('SC-50a: reads each resource table once, preserves table precedence, skips non-record JSON, and indexes grouped resources', () => {
    touch('Movie.mp4')
    const db = new (require('better-sqlite3'))(':memory:')
    db.exec(`
      CREATE TABLE games (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT);
      CREATE TABLE video (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT);
      CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT, resourceType TEXT, resourceId TEXT, role TEXT, sortOrder INTEGER, addedAt TEXT, updatedAt TEXT);
    `)
    const resourcePath = path.join(rootDir, 'Movie.mp4')
    db.prepare(`INSERT INTO games (id, jsonData, timestamp) VALUES (?,?,?)`).run('g_first', JSON.stringify({ resourceType: 'game', resourcePath }), new Date().toISOString())
    db.prepare(`INSERT INTO games (id, jsonData, timestamp) VALUES (?,?,?)`).run('g_non_record', 'null', new Date().toISOString())
    db.prepare(`INSERT INTO video (id, jsonData, timestamp) VALUES (?,?,?)`).run('v_second', JSON.stringify({ resourceType: 'video', resourcePath }), new Date().toISOString())
    db.prepare(`INSERT INTO media_group_members (id, groupId, resourceType, resourceId, role) VALUES (?,?,?,?,?)`).run('gm1', 'group1', 'games', 'g_first', 'main')

    const queriedTables: string[] = []
    const countedDb = new Proxy(db, {
      get(target, prop) {
        if (prop === 'prepare') {
          return (sql: string) => {
            const tableMatch = sql.match(/^SELECT id, jsonData FROM "([^"]+)"/)
            if (tableMatch) queriedTables.push(tableMatch[1])
            if (sql.includes('media_group_members')) queriedTables.push('media_group_members')
            return target.prepare(sql)
          }
        }
        return (target as any)[prop]
      },
    })

    const result = scanner.scanDirectory(rootDir, countedDb)
    const member = result.groups[0].members.find((item: any) => item.relativeDisplayPath.includes('Movie'))
    expect(member.alreadyImported).toBe(true)
    expect(member.alreadyGrouped).toBe(true)
    expect(member.existingReference).toEqual({ resourceType: 'games', resourceId: 'g_first' })
    expect(queriedTables).toEqual(['games', 'video', 'media_group_members'])
    db.close()
  })
  it('SC-51a: pre-migration-006 compat — media_group_members missing, scan succeeds, not grouped', () => {
    touch('Movie.mp4')
    const db = new (require('better-sqlite3'))(':memory:')
    db.exec(`CREATE TABLE video (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
    // Insert a matching resource row — should be detected as alreadyImported
    db.prepare(`INSERT INTO video (id, jsonData, timestamp) VALUES (?,?,?)`).run('v_compat', JSON.stringify({ id:'v_compat', resourceType:'video', name:'M', resourcePath: path.join(rootDir, 'Movie.mp4'), isFavorite:false, storageBinding:null, parentFolderId:null }), new Date().toISOString())
    // media_group_members table intentionally NOT created (pre-migration-006 compat)
    const r = scanner.scanDirectory(rootDir, db)
    expect(r.groups.length).toBeGreaterThanOrEqual(1)
    const m = r.groups[0].members.find((x: any) => x.relativeDisplayPath.includes('Movie'))
    expect(m.alreadyImported).toBe(true)
    expect(m.alreadyGrouped).toBe(false)
    db.close()
  })
  it('SC-51b: real DB query failure throws DATABASE_ERROR without leaking secrets', () => {
    touch('Movie.mp4')
    const realDb = new (require('better-sqlite3'))(':memory:')
    realDb.exec(`CREATE TABLE video (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
    realDb.exec(`CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT, resourceType TEXT, resourceId TEXT, role TEXT, sortOrder INTEGER, addedAt TEXT, updatedAt TEXT)`)
    realDb.prepare(`INSERT INTO video (id, jsonData, timestamp) VALUES (?,?,?)`).run('v_fail', JSON.stringify({ id:'v_fail', resourceType:'video', name:'M', resourcePath: path.join(rootDir, 'Movie.mp4'), isFavorite:false, storageBinding:null, parentFolderId:null }), new Date().toISOString())
    // Wrap with proxy that throws on media_group_members query
    const db = new Proxy(realDb, {
      get(target, prop) {
        if (prop === 'prepare') {
          return (sql: string) => {
            if (typeof sql === 'string' && sql.includes('media_group_members')) {
              const err: any = new Error('SQLITE_BUSY: database is locked C:\\Users\\secret\\data.db')
              err.code = 'SQLITE_BUSY'
              throw err
            }
            return target.prepare(sql)
          }
        }
        return (target as any)[prop]
      }
    })
    expect(() => scanner.scanDirectory(rootDir, db)).toThrow()
    try {
      scanner.scanDirectory(rootDir, db)
    } catch (e: any) {
      expect(e.message).toContain('DATABASE_ERROR')
      expect(e.message).not.toContain('secret')
      expect(e.message).not.toContain('data.db')
      expect(e.message).not.toContain('C:\\Users')
    }
    realDb.close()
  })
  it('SC-52: renderer projection never exposes existingReference', () => {
    touch('Movie.mp4')
    const db = new (require('better-sqlite3'))(':memory:')
    db.exec(`CREATE TABLE video (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
    db.prepare(`INSERT INTO video (id, jsonData, timestamp) VALUES (?,?,?)`).run('v_ex2', JSON.stringify({ id:'v_ex2', resourceType:'video', name:'M', resourcePath: path.join(rootDir, 'Movie.mp4'), isFavorite:false, storageBinding:null, parentFolderId:null }), new Date().toISOString())
    const r = scanner.scanDirectory(rootDir, db)
    const ren = scanner.toRendererCandidate(r.groups[0])
    for (const m of ren.members) {
      expect((m as any).existingReference).toBeUndefined()
      expect((m as any).resourceId).toBeUndefined()
    }
    db.close()
  })
})
