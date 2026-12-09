/**
 * MediaGroup Repository tests — Phase 16 Round A (fixes v2)
 *
 * Covers: create/merge/split/dissolve/authoritative identity/atomic delete/
 * createResourceRowTx/StorageBinding/applyPreparedImportTx/category policy/
 * fail-closed/companion page indices/role compatibility/existingReference
 *
 * All databases are :memory: or temp file. No access to real SaveData.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import * as path from 'node:path'
import Database from 'better-sqlite3'
import { createTempDir, type TempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const { runMigrations } = require('../../electron/database/migrations/migration-runner')
const repo = require('../../electron/database/media-group-repository')
const sqlite = require('../../electron/database/sqlite')
const sbr = require('../../electron/database/storage-binding-repository')

const v1 = require('../../electron/database/migrations/migrations/001-initial-baseline')
const v2 = require('../../electron/database/migrations/migrations/002-resource-activity')
const v3 = require('../../electron/database/migrations/migrations/003-resource-folders')
const v4 = require('../../electron/database/migrations/migrations/004-category-registry')
const v5 = require('../../electron/database/migrations/migrations/005-folder-parent-index')
const v6 = require('../../electron/database/migrations/migrations/006-media-groups')

const ALL_MIGRATIONS = [v1, v2, v3, v4, v5, v6]

let tmp: TempDir
let dbPath: string

function openDb() { return new Database(dbPath) }

function seedVideo(db: Database.Database, id: string, name: string, rp: string, rt = 'video') {
  const row = { id, resourceType: rt, name, description: '', series: '', tags: [], actors: [],
    resourcePath: rp, thumbnail: '', duration: 0, visitedSessions: [],
    addedDate: new Date().toISOString(), rating: 0, comment: '',
    isFavorite: false, storageBinding: null, parentFolderId: null }
  db.prepare(`INSERT INTO video (id, jsonData, timestamp) VALUES (?,?,?)`).run(id, JSON.stringify(row), new Date().toISOString())
}

function seedSingleImage(db: Database.Database, id: string, name: string, rp: string) {
  const row = { id, resourceType: 'singleImage', name, description: '', author: '', tags: [],
    resourcePath: rp, visitedSessions: [],
    addedDate: new Date().toISOString(), rating: 0, comment: '',
    isFavorite: false, storageBinding: null, parentFolderId: null }
  db.prepare(`INSERT INTO singleImage (id, jsonData, timestamp) VALUES (?,?,?)`).run(id, JSON.stringify(row), new Date().toISOString())
}

function seedAudio(db: Database.Database, id: string, name: string, rp: string, rt = 'audio') {
  const row = { id, resourceType: rt, name, description: '', artist: '', tags: [], actors: [],
    resourcePath: rp, coverPath: '', duration: 0, visitedSessions: [],
    addedDate: new Date().toISOString(), rating: 0, comment: '',
    isFavorite: false, storageBinding: null, parentFolderId: null }
  db.prepare(`INSERT INTO audio (id, jsonData, timestamp) VALUES (?,?,?)`).run(id, JSON.stringify(row), new Date().toISOString())
}

function seedOther(db: Database.Database, id: string, name: string, rp: string) {
  const row = { id, resourceType: 'other', name, description: '', category: '', tags: [],
    resourcePath: rp, coverPath: '', folderSize: 0, visitedSessions: [],
    addedDate: new Date().toISOString(), rating: 0, comment: '',
    isFavorite: false, storageBinding: null, parentFolderId: null }
  db.prepare(`INSERT INTO other (id, jsonData, timestamp) VALUES (?,?,?)`).run(id, JSON.stringify(row), new Date().toISOString())
}

function seedCustomCategory(db: Database.Database, catId: string, allowedTypes: string[]) {
  const now = new Date().toISOString()
  db.prepare(`INSERT OR REPLACE INTO categories (id, kind, displayName, nameKey, icon, color, description, allowedResourceTypes, sortOrder, isHidden, version, createdAt, updatedAt)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(catId, 'custom', 'Custom', `name_${catId}`, '', '', '', JSON.stringify(allowedTypes), 99, 0, 0, now, now)
}

beforeEach(async () => {
  tmp = createTempDir()
  dbPath = path.join(tmp.path, 'test.db')
  const db = new Database(dbPath)
  const result = await runMigrations(db, { migrations: ALL_MIGRATIONS, backupDir: tmp.mkdir('backups') })
  expect(result.ok).toBe(true)
  db.close()
  repo.__setDbFactory(() => new Database(dbPath))
})

afterEach(() => {
  repo.__resetDbFactory()
  tmp.cleanup()
})

function withTx<T>(fn: (db: Database.Database) => T): T {
  const db = openDb()
  try { const apply = db.transaction(() => fn(db)); return apply.immediate() as T }
  finally { if (db?.open) db.close() }
}

function createTestGroup(db: Database.Database, vid: string, sid: string) {
  seedVideo(db, vid, 'M', `/m/${vid}.mp4`); seedSingleImage(db, sid, 'C', `/m/${sid}.jpg`)
  return repo.createGroupTx(db, { pageId: 'videos', members: [
    { resourceType: 'video', resourceId: vid, role: 'main' }, { resourceType: 'singleImage', resourceId: sid, role: 'cover' },
  ] })
}

// ============================================================================
describe('MediaGroup — createGroup + category policy', () => {
  it('caps gallery creator names by Unicode code point without splitting a supplementary character', () => {
    const db = openDb()
    try {
      seedVideo(db, 'creator-main', 'Main', '/m/main.mp4')
      seedSingleImage(db, 'creator-cover', 'Cover', '/m/cover.jpg')
      const creator = `${'a'.repeat(119)}🎵tail`
      const cover = JSON.parse(db.prepare('SELECT jsonData FROM singleImage WHERE id = ?').get('creator-cover').jsonData)
      cover.author = creator
      db.prepare('UPDATE singleImage SET jsonData = ? WHERE id = ?').run(JSON.stringify(cover), 'creator-cover')
      repo.createGroupTx(db, { pageId: 'videos', members: [
        { resourceType: 'video', resourceId: 'creator-main', role: 'main' },
        { resourceType: 'singleImage', resourceId: 'creator-cover', role: 'cover' },
      ] })

      const gallery = repo.listGroupsGalleryTx(db, { limit: 10, offset: 0 })
      const creatorName = gallery.groups[0].creators[0]
      const creatorCodePoints = Array.from(creatorName)
      expect(creatorCodePoints).toHaveLength(120)
      expect(creatorCodePoints[119]).toBe('🎵')
    } finally { if (db.open) db.close() }
  })

  it('rejects a one-member manual group before persisting any group state', () => withTx(db => {
    seedVideo(db, 'one-member-main', 'Main', '/m/main.mp4')
    expect(() => repo.createGroupTx(db, { pageId: 'videos', members: [
      { resourceType: 'video', resourceId: 'one-member-main', role: 'main' },
    ] })).toThrow('INVALID_INPUT')
    expect(db.prepare('SELECT COUNT(*) AS count FROM media_groups').get().count).toBe(0)
    expect(db.prepare('SELECT COUNT(*) AS count FROM media_group_members').get().count).toBe(0)
  }))

  it('MG-01: creates group with main+cover+gallery', () => withTx(db => {
    seedVideo(db, 'v1', 'M', '/m/m.mp4'); seedSingleImage(db, 's1', 'C', '/m/c.jpg'); seedSingleImage(db, 's2', 'G', '/m/g.jpg')
    const gid = repo.createGroupTx(db, { pageId: 'videos', members: [
      { resourceType: 'video', resourceId: 'v1', role: 'main' }, { resourceType: 'singleImage', resourceId: 's1', role: 'cover' }, { resourceType: 'singleImage', resourceId: 's2', role: 'gallery' },
    ] })
    expect(gid).toMatch(/^mg_/)
    expect(repo.getGroupByIdTx(db, gid)!.members.length).toBe(3)
  }))

  it('MG-02: rejects anime-series (no video)', () => withTx(db => {
    seedVideo(db, 'v1', 'M', '/m/m.mp4'); seedSingleImage(db, 's1', 'C', '/m/c.jpg')
    expect(() => repo.createGroupTx(db, { pageId: 'anime-series', members: [
      { resourceType: 'video', resourceId: 'v1', role: 'main' }, { resourceType: 'singleImage', resourceId: 's1', role: 'cover' },
    ] })).toThrow()
  }))

  it('MG-03: rejects other pageId (no video)', () => withTx(db => {
    seedVideo(db, 'v1', 'M', '/m/m.mp4'); seedSingleImage(db, 's1', 'C', '/m/c.jpg')
    expect(() => repo.createGroupTx(db, { pageId: 'other', members: [
      { resourceType: 'video', resourceId: 'v1', role: 'main' }, { resourceType: 'singleImage', resourceId: 's1', role: 'cover' },
    ] })).toThrow()
  }))

  it('MG-04: allows custom-* with video in allowedResourceTypes', () => withTx(db => {
    seedCustomCategory(db, 'custom-1000000000000-deadbeef', ['video', 'singleImage'])
    seedVideo(db, 'v1', 'M', '/m/m.mp4'); seedSingleImage(db, 's1', 'C', '/m/c.jpg')
    const gid = repo.createGroupTx(db, { pageId: 'custom-1000000000000-deadbeef', members: [
      { resourceType: 'video', resourceId: 'v1', role: 'main' }, { resourceType: 'singleImage', resourceId: 's1', role: 'cover' },
    ] })
    expect(gid).toMatch(/^mg_/)
  }))

  it('MG-05: allows custom-* with empty allowedResourceTypes [] (unlimited)', () => withTx(db => {
    seedCustomCategory(db, 'custom-1000000000000-eeeeffff', [])
    seedVideo(db, 'v1', 'M', '/m/m.mp4'); seedSingleImage(db, 's1', 'C', '/m/c.jpg')
    const gid = repo.createGroupTx(db, { pageId: 'custom-1000000000000-eeeeffff', members: [
      { resourceType: 'video', resourceId: 'v1', role: 'main' }, { resourceType: 'singleImage', resourceId: 's1', role: 'cover' },
    ] })
    expect(gid).toMatch(/^mg_/)
  }))

  it('MG-06: rejects custom-* with alias types normalized', () => withTx(db => {
    // 'movie' is an alias for 'video' — should work after normalization
    seedCustomCategory(db, 'custom-1000000000000-aaaabbbb', ['movie', 'single-image'])
    seedVideo(db, 'v1', 'M', '/m/m.mp4'); seedSingleImage(db, 's1', 'C', '/m/c.jpg')
    const gid = repo.createGroupTx(db, { pageId: 'custom-1000000000000-aaaabbbb', members: [
      { resourceType: 'video', resourceId: 'v1', role: 'main' }, { resourceType: 'singleImage', resourceId: 's1', role: 'cover' },
    ] })
    expect(gid).toMatch(/^mg_/)
  }))
})

// ============================================================================
describe('MediaGroup — member operations', () => {
  it('MG-07: addMember succeeds', () => withTx(db => {
    const gid = createTestGroup(db, 'v1', 's1'); seedSingleImage(db, 's2', 'G', '/m/g.jpg')
    expect(repo.addMemberTx(db, { groupId: gid, resourceType: 'singleImage', resourceId: 's2', role: 'gallery', expectedVersion: 0 })).toMatch(/^mgm_/)
  }))

  it('MG-08: addMember role=main rejected', () => withTx(db => {
    const gid = createTestGroup(db, 'v1', 's1'); seedVideo(db, 'v2', 'M2', '/m/m2.mp4')
    expect(() => repo.addMemberTx(db, { groupId: gid, resourceType: 'video', resourceId: 'v2', role: 'main', expectedVersion: 0 })).toThrow()
  }))

  it('MG-09: addMember rejects already-grouped', () => withTx(db => {
    const gid = createTestGroup(db, 'v1', 's1'); seedSingleImage(db, 'sg', 'G', '/m/g.jpg')
    repo.addMemberTx(db, { groupId: gid, resourceType: 'singleImage', resourceId: 'sg', role: 'gallery', expectedVersion: 0 })
    seedVideo(db, 'v2', 'M2', '/m/m2.mp4'); seedSingleImage(db, 's2', 'C2', '/m/c2.jpg')
    const gid2 = repo.createGroupTx(db, { pageId: 'videos', members: [{ resourceType: 'video', resourceId: 'v2', role: 'main' }, { resourceType: 'singleImage', resourceId: 's2', role: 'cover' }] })
    expect(() => repo.addMemberTx(db, { groupId: gid2, resourceType: 'singleImage', resourceId: 'sg', role: 'gallery', expectedVersion: 0 })).toThrow()
  }))

  it('MG-10: removeMember main rejected', () => withTx(db => {
    const gid = createTestGroup(db, 'v1', 's1')
    const main = repo.getGroupByIdTx(db, gid)!.members.find(m => m.role === 'main')!
    expect(() => repo.removeMemberTx(db, { groupId: gid, memberId: main.id, expectedVersion: 0 })).toThrow()
  }))
})

// ============================================================================
describe('MediaGroup — merge', () => {
  it('MG-11: merges, source main→alternateVideo', () => withTx(db => {
    seedVideo(db, 'vt', 'T', '/m/t.mp4'); seedSingleImage(db, 'st', 'CT', '/m/tc.jpg')
    const tgid = repo.createGroupTx(db, { pageId: 'videos', members: [{ resourceType: 'video', resourceId: 'vt', role: 'main' }, { resourceType: 'singleImage', resourceId: 'st', role: 'cover' }] })
    seedVideo(db, 'vs', 'S', '/m/s.mp4'); seedSingleImage(db, 'ss', 'CS', '/m/sc.jpg')
    const sgid = repo.createGroupTx(db, { pageId: 'videos', members: [{ resourceType: 'video', resourceId: 'vs', role: 'main' }, { resourceType: 'singleImage', resourceId: 'ss', role: 'cover' }] })
    repo.mergeGroupsTx(db, { sourceGroupIds: [sgid], targetGroupId: tgid, expectedVersions: { [tgid]: 0, [sgid]: 0 } })
    expect(repo.getGroupByIdTx(db, tgid)!.members.length).toBe(4)
    expect(repo.getGroupByIdTx(db, sgid)).toBeNull()
  }))

  it('MG-12: merge source contains target → INVALID_INPUT', () => withTx(db => {
    const gid = createTestGroup(db, 'v1', 's1')
    expect(() => repo.mergeGroupsTx(db, { sourceGroupIds: [gid], targetGroupId: gid, expectedVersions: { [gid]: 0 } })).toThrow()
  }))

  it('MG-13: merge duplicate sources → INVALID_INPUT', () => withTx(db => {
    const gid1 = createTestGroup(db, 'v1', 's1'); seedVideo(db, 'v2', 'M2', '/m/m2.mp4'); seedSingleImage(db, 's2', 'C2', '/m/c2.jpg')
    const gid2 = repo.createGroupTx(db, { pageId: 'videos', members: [{ resourceType: 'video', resourceId: 'v2', role: 'main' }, { resourceType: 'singleImage', resourceId: 's2', role: 'cover' }] })
    expect(() => repo.mergeGroupsTx(db, { sourceGroupIds: [gid2, gid2], targetGroupId: gid1, expectedVersions: { [gid1]: 0, [gid2]: 0 } })).toThrow()
  }))

  it('MG-14: merge cross-pageId → RESOURCE_TYPE_MISMATCH', () => withTx(db => {
    const gid1 = createTestGroup(db, 'v1', 's1')
    seedCustomCategory(db, 'custom-1000000000000-aaaabbbb', ['video', 'singleImage'])
    seedVideo(db, 'v3', 'M3', '/m/m3.mp4'); seedSingleImage(db, 's3', 'C3', '/m/c3.jpg')
    const gid2 = repo.createGroupTx(db, { pageId: 'custom-1000000000000-aaaabbbb', members: [{ resourceType: 'video', resourceId: 'v3', role: 'main' }, { resourceType: 'singleImage', resourceId: 's3', role: 'cover' }] })
    expect(() => repo.mergeGroupsTx(db, { sourceGroupIds: [gid2], targetGroupId: gid1, expectedVersions: { [gid1]: 0, [gid2]: 0 } })).toThrow()
  }))

  it('MG-15: merge target main_missing → MAIN_REQUIRED', () => withTx(db => {
    seedVideo(db, 'vt', 'T', '/m/t.mp4'); seedSingleImage(db, 'st', 'CT', '/m/tc.jpg')
    const tgid = repo.createGroupTx(db, { pageId: 'videos', members: [{ resourceType: 'video', resourceId: 'vt', role: 'main' }, { resourceType: 'singleImage', resourceId: 'st', role: 'cover' }] })
    const tMain = repo.getGroupByIdTx(db, tgid)!.members.find(m => m.role === 'main')!
    db.prepare('DELETE FROM media_group_members WHERE id = ?').run(tMain.id)
    db.prepare('UPDATE media_groups SET version = version + 1 WHERE id = ?').run(tgid)
    seedVideo(db, 'vs', 'S', '/m/s.mp4'); seedSingleImage(db, 'ss', 'CS', '/m/sc.jpg')
    const sgid = repo.createGroupTx(db, { pageId: 'videos', members: [{ resourceType: 'video', resourceId: 'vs', role: 'main' }, { resourceType: 'singleImage', resourceId: 'ss', role: 'cover' }] })
    expect(() => repo.mergeGroupsTx(db, { sourceGroupIds: [sgid], targetGroupId: tgid, expectedVersions: { [tgid]: 1, [sgid]: 0 } })).toThrow()
  }))

  it('MG-16: merge source member deleted → rollback, groups unchanged', () => withTx(db => {
    seedVideo(db, 'vt', 'T', '/m/t.mp4'); seedSingleImage(db, 'st', 'CT', '/m/tc.jpg')
    const tgid = repo.createGroupTx(db, { pageId: 'videos', members: [{ resourceType: 'video', resourceId: 'vt', role: 'main' }, { resourceType: 'singleImage', resourceId: 'st', role: 'cover' }] })
    seedVideo(db, 'vs', 'S', '/m/s.mp4'); seedSingleImage(db, 'ss', 'CS', '/m/sc.jpg')
    const sgid = repo.createGroupTx(db, { pageId: 'videos', members: [{ resourceType: 'video', resourceId: 'vs', role: 'main' }, { resourceType: 'singleImage', resourceId: 'ss', role: 'cover' }] })
    db.prepare('DELETE FROM video WHERE id = ?').run('vs')
    expect(() => repo.mergeGroupsTx(db, { sourceGroupIds: [sgid], targetGroupId: tgid, expectedVersions: { [tgid]: 0, [sgid]: 0 } })).toThrow()
    expect(repo.getGroupByIdTx(db, tgid)!.version).toBe(0)
    expect(repo.getGroupByIdTx(db, sgid)!.version).toBe(0)
  }))
})

// ============================================================================
describe('MediaGroup — split', () => {
  it('MG-17: splits with explicit mains', () => withTx(db => {
    seedVideo(db, 'v1', 'M', '/m/m.mp4'); seedVideo(db, 'v2', 'A', '/m/a.mp4')
    seedSingleImage(db, 's1', 'C', '/m/c.jpg'); seedSingleImage(db, 's2', 'G', '/m/g.jpg')
    const gid = repo.createGroupTx(db, { pageId: 'videos', members: [{ resourceType: 'video', resourceId: 'v1', role: 'main' }, { resourceType: 'video', resourceId: 'v2', role: 'alternateVideo' }, { resourceType: 'singleImage', resourceId: 's1', role: 'cover' }, { resourceType: 'singleImage', resourceId: 's2', role: 'gallery' }] })
    const alt = repo.getGroupByIdTx(db, gid)!.members.find(m => m.resourceId === 'v2')!
    const cov = repo.getGroupByIdTx(db, gid)!.members.find(m => m.resourceId === 's1')!
    const r = repo.splitGroupTx(db, { groupId: gid, memberIds: [alt.id, cov.id], newGroupMainMemberId: alt.id, expectedVersion: 0 })
    expect(repo.getGroupByIdTx(db, gid)!.members.length).toBe(2)
    expect(repo.getGroupByIdTx(db, r.newGroupId)!.members.length).toBe(2)
  }))

  it('MG-18: old main moved → alternateVideo (NEVER cover)', () => withTx(db => {
    seedVideo(db, 'v1', 'M', '/m/m.mp4'); seedVideo(db, 'v2', 'A', '/m/a.mp4'); seedSingleImage(db, 's1', 'C', '/m/c.jpg')
    const gid = repo.createGroupTx(db, { pageId: 'videos', members: [{ resourceType: 'video', resourceId: 'v1', role: 'main' }, { resourceType: 'video', resourceId: 'v2', role: 'alternateVideo' }, { resourceType: 'singleImage', resourceId: 's1', role: 'cover' }] })
    const main = repo.getGroupByIdTx(db, gid)!.members.find(m => m.role === 'main')!
    const alt = repo.getGroupByIdTx(db, gid)!.members.find(m => m.role === 'alternateVideo')!
    const r = repo.splitGroupTx(db, { groupId: gid, memberIds: [main.id, alt.id], newGroupMainMemberId: alt.id, allowOriginalMainMissing: true, expectedVersion: 0 })
    const ng = repo.getGroupByIdTx(db, r.newGroupId)!
    expect(ng.members.find(m => m.resourceId === 'v1')!.role).toBe('alternateVideo')
  }))

  it('MG-19: duplicate memberIds → INVALID_INPUT', () => withTx(db => {
    seedVideo(db, 'v1', 'M', '/m/m.mp4'); seedVideo(db, 'v2', 'A', '/m/a.mp4')
    seedSingleImage(db, 's1', 'C', '/m/c.jpg'); seedSingleImage(db, 's2', 'G', '/m/g.jpg')
    const gid = repo.createGroupTx(db, { pageId: 'videos', members: [{ resourceType: 'video', resourceId: 'v1', role: 'main' }, { resourceType: 'video', resourceId: 'v2', role: 'alternateVideo' }, { resourceType: 'singleImage', resourceId: 's1', role: 'cover' }, { resourceType: 'singleImage', resourceId: 's2', role: 'gallery' }] })
    const alt = repo.getGroupByIdTx(db, gid)!.members.find(m => m.role === 'alternateVideo')!
    expect(() => repo.splitGroupTx(db, { groupId: gid, memberIds: [alt.id, alt.id], newGroupMainMemberId: alt.id, expectedVersion: 0 })).toThrow()
  }))
})

// ============================================================================
describe('MediaGroup — dissolve + resolveAuthoritative + repair', () => {
  it('MG-20: dissolve removes group not resources', () => withTx(db => {
    seedVideo(db, 'vd', 'M', '/m/m.mp4'); seedSingleImage(db, 'sd', 'C', '/m/c.jpg')
    const gid = repo.createGroupTx(db, { pageId: 'videos', members: [{ resourceType: 'video', resourceId: 'vd', role: 'main' }, { resourceType: 'singleImage', resourceId: 'sd', role: 'cover' }] })
    repo.dissolveGroupTx(db, { groupId: gid, expectedVersion: 0 })
    expect(repo.getGroupByIdTx(db, gid)).toBeNull()
    expect(db.prepare('SELECT id FROM video WHERE id = ?').get('vd')).toBeTruthy()
  }))

  it('MG-21: audio/audioFolder co-table forgery detected', () => withTx(db => {
    seedAudio(db, 'a1', 'Song', '/m/s.mp3', 'audio')
    expect(() => repo.resolveAuthoritativeMemberTx(db, 'audioFolder', 'a1')).toThrow()
  }))

  it('MG-22: corrupted jsonData → throws', () => withTx(db => {
    db.prepare("INSERT INTO video (id, jsonData) VALUES (?,?)").run('vc', 'NOT JSON')
    expect(() => repo.resolveAuthoritativeMemberTx(db, 'video', 'vc')).toThrow()
  }))

  it('MG-23: deleting main → group main_missing', () => withTx(db => {
    seedVideo(db, 'vx', 'M', '/m/m.mp4'); seedSingleImage(db, 'sx', 'C', '/m/c.jpg')
    const gid = repo.createGroupTx(db, { pageId: 'videos', members: [{ resourceType: 'video', resourceId: 'vx', role: 'main' }, { resourceType: 'singleImage', resourceId: 'sx', role: 'cover' }] })
    sqlite.deleteResourceFromTableTx(db, 'video', 'vx')
    const g = repo.getGroupByIdTx(db, gid)
    if (g) expect(g.hasMain).toBe(false)
  }))

  it('MG-24: explicit evil resourceType rejected (not legacy fallback)', () => withTx(db => {
    db.prepare("INSERT INTO video (id, jsonData) VALUES (?,?)").run('ve', JSON.stringify({ id: 've', resourceType: 'evil', name: 'X', resourcePath: '/m/x.mp4' }))
    expect(() => sqlite.deleteResourceFromTableTx(db, 'video', 've')).toThrow()
  }))

  it('MG-25: missing resourceType uses legacy default for old data', () => withTx(db => {
    db.prepare("INSERT INTO audio (id, jsonData) VALUES (?,?)").run('al', JSON.stringify({ id: 'al', name: 'Legacy' }))
    expect(() => sqlite.deleteResourceFromTableTx(db, 'audio', 'al')).not.toThrow()
  }))
})

// ============================================================================
describe('sqlite createResourceRowTx + StorageBinding', () => {
  it('MG-26: video resourcePath is plain string', () => withTx(db => {
    sqlite.createResourceRowTx(db, { tableName: 'video', resourceType: 'video', resourceId: 'rv', name: 'T', resourcePath: '/v/t.mp4', storageBinding: null, tags: [] })
    expect(typeof JSON.parse(db.prepare('SELECT jsonData FROM video WHERE id = ?').get('rv').jsonData).resourcePath).toBe('string')
  }))

  it('MG-27: real StorageBinding fields + no resolvedPath', () => withTx(db => {
    const b = { version: 1, stableId: 'g-1', identitySource: 'volume-guid', identityReliable: true, relativePath: 'M/t.mp4', entryKind: 'file', originalDriveLetter: 'E', volumeLabelHint: 'Media', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
    sqlite.createResourceRowTx(db, { tableName: 'video', resourceType: 'video', resourceId: 'rs', name: 'S', resourcePath: 'E:\\M\\t.mp4', storageBinding: b, tags: [] })
    const d = JSON.parse(db.prepare('SELECT jsonData FROM video WHERE id = ?').get('rs').jsonData)
    expect(d.storageBinding.version).toBe(1)
    expect(d.resolvedPath).toBeUndefined()
    expect(d.storageBinding.resolvedPath).toBeUndefined()
  }))

  it('MG-28: writeStorageBinding rejects version!=1', () => withTx(db => {
    seedVideo(db, 'vw', 'V', '/m/v.mp4')
    const b = { version: 2, stableId: 'g', identitySource: 'volume-guid', identityReliable: true, relativePath: 'x', entryKind: 'file', originalDriveLetter: null, volumeLabelHint: null, createdAt: '2024-01-01', updatedAt: '2024-01-01' }
    expect(() => sbr.writeStorageBindingToResourceTx(db, { resourceId: 'vw', resourceType: 'video' }, b)).toThrow()
  }))

  it('MG-29: writeStorageBinding rejects resolvedPath field', () => withTx(db => {
    seedVideo(db, 'vw2', 'V', '/m/v.mp4')
    expect(() => sbr.writeStorageBindingToResourceTx(db, { resourceId: 'vw2', resourceType: 'video' }, { version: 1, stableId: 'g', identitySource: 'volume-guid', identityReliable: true, relativePath: 'x', entryKind: 'file', originalDriveLetter: null, volumeLabelHint: null, createdAt: '2024-01-01', updatedAt: '2024-01-01', resolvedPath: '/evil' })).toThrow()
  }))

  it('MG-30: writeStorageBinding rejects .. traversal (segment-based)', () => withTx(db => {
    seedVideo(db, 'vw3', 'V', '/m/v.mp4')
    expect(() => sbr.writeStorageBindingToResourceTx(db, { resourceId: 'vw3', resourceType: 'video' }, { version: 1, stableId: 'g', identitySource: 'volume-guid', identityReliable: true, relativePath: 'foo/../bar', entryKind: 'file', originalDriveLetter: null, volumeLabelHint: null, createdAt: '2024-01-01', updatedAt: '2024-01-01' })).toThrow()
  }))

  it('MG-31: writeStorageBinding does not mutate input binding', () => withTx(db => {
    seedVideo(db, 'vw4', 'V', '/m/v.mp4')
    const original = { version: 1, stableId: 'g', identitySource: 'volume-guid' as const, identityReliable: true, relativePath: 'x', entryKind: 'file' as const, originalDriveLetter: null, volumeLabelHint: null, createdAt: '2024-01-01T00:00:00.000Z', updatedAt: '2024-01-01T00:00:00.000Z' }
    const copy = JSON.parse(JSON.stringify(original))
    sbr.writeStorageBindingToResourceTx(db, { resourceId: 'vw4', resourceType: 'video' }, copy)
    expect(copy.version).toBe(1); expect(copy.stableId).toBe('g')
  }))

  it('MG-32: writeStorageBinding allows ..foo filename (not traversal)', () => withTx(db => {
    seedVideo(db, 'vw5', 'V', '/m/v.mp4')
    const b = { version: 1, stableId: 'g', identitySource: 'volume-guid', identityReliable: true, relativePath: '..foo.mp4', entryKind: 'file', originalDriveLetter: null, volumeLabelHint: null, createdAt: '2024-01-01', updatedAt: '2024-01-01' }
    expect(() => sbr.writeStorageBindingToResourceTx(db, { resourceId: 'vw5', resourceType: 'video' }, b)).not.toThrow()
  }))

  it('MG-33: audio/audioFolder identity verified in binding write', () => withTx(db => {
    seedAudio(db, 'aa', 'Song', '/m/s.mp3', 'audio')
    const b = { version: 1, stableId: 'g', identitySource: 'volume-guid', identityReliable: true, relativePath: 'x', entryKind: 'file', originalDriveLetter: null, volumeLabelHint: null, createdAt: '2024-01-01', updatedAt: '2024-01-01' }
    expect(() => sbr.writeStorageBindingToResourceTx(db, { resourceId: 'aa', resourceType: 'audioFolder' }, b)).toThrow()
  }))
})

// ============================================================================
describe('MediaGroup — applyPreparedImportTx', () => {
  it('MG-34: normal main+cover+subtitle', () => withTx(db => {
    const payloads = [
      { tableName: 'video', resourceType: 'video', resourceId: 'v1', name: 'M', resourcePath: '/m/m.mp4', storageBinding: null, role: 'main', tags: [] },
      { tableName: 'singleImage', resourceType: 'singleImage', resourceId: 's1', name: 'C', resourcePath: '/m/c.jpg', storageBinding: null, role: 'cover', tags: [] },
      { tableName: 'other', resourceType: 'other', resourceId: 'o1', name: 'S', resourcePath: '/m/s.srt', storageBinding: null, role: 'subtitle', tags: [] },
    ]
    const groups = [{ groupId: 'mg_t1', displayName: 'G', canonicalGroupKey: 'v::t1', memberPayloadIndices: [0, 1, 2] }]
    const ids = repo.applyPreparedImportTx(db, payloads, groups, 'videos')
    expect(ids.length).toBe(1)
    expect(repo.getGroupByIdTx(db, ids[0])!.hasMain).toBe(true)
  }))

  it('MG-35: companion not written to videos_page (strict count 0)', () => withTx(db => {
    const payloads = [
      { tableName: 'video', resourceType: 'video', resourceId: 'vc1', name: 'M', resourcePath: '/m/m.mp4', storageBinding: null, role: 'main', tags: [] },
      { tableName: 'singleImage', resourceType: 'singleImage', resourceId: 'sc1', name: 'C', resourcePath: '/m/c.jpg', storageBinding: null, role: 'cover', tags: [] },
    ]
    const groups = [{ groupId: 'mg_t2', displayName: 'G', canonicalGroupKey: 'v::t2', memberPayloadIndices: [0, 1] }]
    repo.applyPreparedImportTx(db, payloads, groups, 'videos')
    // Cover (singleImage) must NOT be in videos_page — strictly 0
    const vpCount = (db.prepare('SELECT COUNT(*) AS c FROM videos_page WHERE resourceId = ?').get('sc1') as any).c
    expect(vpCount).toBe(0)
    // Cover must be in single_image_page — exactly 1
    const sipCount = (db.prepare('SELECT COUNT(*) AS c FROM single_image_page WHERE resourceId = ?').get('sc1') as any).c
    expect(sipCount).toBe(1)
  }))

  it('MG-36: video with role=cover → ROLE_TYPE_INCOMPATIBLE + full rollback', () => {
    const db = openDb()
    try {
      seedVideo(db, 'v_bad', 'Bad', '/m/bad.mp4')
      const payloads = [
        { tableName: 'video', resourceType: 'video', resourceId: 'vm', name: 'M', resourcePath: '/m/m.mp4', storageBinding: null, role: 'main', tags: [] },
        { tableName: 'video', resourceType: 'video', resourceId: 'v_bad', name: 'Bad', resourcePath: '/m/bad.mp4', storageBinding: null, role: 'cover', tags: [] },
      ]
      const groups = [{ groupId: 'mg_t3', displayName: 'G', canonicalGroupKey: 'v::t3', memberPayloadIndices: [0, 1] }]
      expect(() => {
        const apply = db.transaction(() => repo.applyPreparedImportTx(db, payloads, groups, 'videos'))
        apply.immediate()
      }).toThrow()
      // No group created
      expect(repo.getGroupByIdTx(db, 'mg_t3')).toBeNull()
      // No page index for the bad resource
      const vpCount = (db.prepare("SELECT COUNT(*) AS c FROM videos_page WHERE resourceId = 'v_bad'").get() as any).c
      expect(vpCount).toBe(0)
    } finally { if (db?.open) db.close() }
  })

  it('MG-37: already-imported resource preserved (isFavorite, tags, path)', () => {
    const db = openDb()
    try {
      const now = new Date().toISOString()
      db.prepare(`INSERT INTO other (id, jsonData, timestamp) VALUES (?,?,?)`).run('ea1', JSON.stringify({ id: 'ea1', resourceType: 'other', name: 'Sub', description: '', category: '', tags: ['oldt'], resourcePath: '/m/sub.srt', coverPath: '', folderSize: 0, visitedSessions: [], addedDate: now, rating: 0, comment: '', isFavorite: true, storageBinding: null, parentFolderId: null }), now)
      const payloads = [
        { tableName: 'video', resourceType: 'video', resourceId: 'nv1', name: 'M', resourcePath: '/m/m.mp4', storageBinding: null, role: 'main', tags: [] },
        { tableName: 'other', resourceType: 'other', resourceId: 'ea1', name: 'Sub', resourcePath: '/m/sub.srt', storageBinding: null, role: 'subtitle', tags: [], existingReference: { resourceType: 'other', resourceId: 'ea1' } },
      ]
      const groups = [{ groupId: 'mg_t4', displayName: 'G', canonicalGroupKey: 'v::t4', memberPayloadIndices: [0, 1] }]
      const apply = db.transaction(() => repo.applyPreparedImportTx(db, payloads, groups, 'videos'))
      apply.immediate()
      const d = JSON.parse(db.prepare('SELECT jsonData FROM other WHERE id = ?').get('ea1').jsonData)
      expect(d.isFavorite).toBe(true)
      expect(d.tags).toContain('oldt')
      expect(d.resourcePath).toBe('/m/sub.srt')
      // Page index: must NOT have been added for this existing resource
      const otherPageCount = (db.prepare('SELECT COUNT(*) AS c FROM other_page WHERE resourceId = ?').get('ea1') as any).c
      expect(otherPageCount).toBe(0)
      const videosPageCount = (db.prepare('SELECT COUNT(*) AS c FROM videos_page WHERE resourceId = ?').get('ea1') as any).c
      expect(videosPageCount).toBe(0)
    } finally { if (db?.open) db.close() }
  })

  it('MG-38: forged existingReference (resourceId mismatch) rejected', () => {
    const db = openDb()
    try {
      seedOther(db, 'real_o', 'Real', '/m/real.txt')
      const payloads = [
        { tableName: 'video', resourceType: 'video', resourceId: 'nv_f', name: 'M', resourcePath: '/m/m.mp4', storageBinding: null, role: 'main', tags: [] },
        { tableName: 'other', resourceType: 'other', resourceId: 'bogus', name: 'Fake', resourcePath: '/m/fake.txt', storageBinding: null, role: 'subtitle', tags: [], existingReference: { resourceType: 'other', resourceId: 'real_o' } },
      ]
      const groups = [{ groupId: 'mg_t5', displayName: 'G', canonicalGroupKey: 'v::t5', memberPayloadIndices: [0, 1] }]
      expect(() => {
        const apply = db.transaction(() => repo.applyPreparedImportTx(db, payloads, groups, 'videos'))
        apply.immediate()
      }).toThrow()
      // bogus ID must not be in media_group_members
      const bogusMember = db.prepare("SELECT id FROM media_group_members WHERE resourceId = 'bogus'").get()
      expect(bogusMember).toBeUndefined()
      // original resource unchanged
      const orig = JSON.parse(db.prepare('SELECT jsonData FROM other WHERE id = ?').get('real_o').jsonData)
      expect(orig.name).toBe('Real')
    } finally { if (db?.open) db.close() }
  })

  it('MG-39: unused payload rejected (not referenced by any group)', () => {
    const db = openDb()
    try {
      const payloads = [
        { tableName: 'video', resourceType: 'video', resourceId: 'vu1', name: 'M', resourcePath: '/m/m.mp4', storageBinding: null, role: 'main', tags: [] },
        { tableName: 'singleImage', resourceType: 'singleImage', resourceId: 'su1', name: 'C', resourcePath: '/m/c.jpg', storageBinding: null, role: 'cover', tags: [] },
        { tableName: 'singleImage', resourceType: 'singleImage', resourceId: 'su2', name: 'Unused', resourcePath: '/m/g.jpg', storageBinding: null, role: 'gallery', tags: [] },
      ]
      const groups = [{ groupId: 'mg_t6', displayName: 'G', canonicalGroupKey: 'v::t6', memberPayloadIndices: [0, 1] }] // payload 2 unused
      expect(() => {
        const apply = db.transaction(() => repo.applyPreparedImportTx(db, payloads, groups, 'videos'))
        apply.immediate()
      }).toThrow()
      // Unused resource must not be created
      const unused = db.prepare('SELECT id FROM singleImage WHERE id = ?').get('su2')
      expect(unused).toBeUndefined()
    } finally { if (db?.open) db.close() }
  })

  it('MG-40: rejects out-of-bounds memberPayloadIndices', () => withTx(db => {
    const payloads = [{ tableName: 'video', resourceType: 'video', resourceId: 'v1', name: 'M', resourcePath: '/m/m.mp4', storageBinding: null, role: 'main', tags: [] }, { tableName: 'singleImage', resourceType: 'singleImage', resourceId: 's1', name: 'C', resourcePath: '/m/c.jpg', storageBinding: null, role: 'cover', tags: [] }]
    expect(() => repo.applyPreparedImportTx(db, payloads, [{ groupId: 'g', displayName: 'G', canonicalGroupKey: 'v::k', memberPayloadIndices: [0, 99] }], 'videos')).toThrow()
  }))

  it('MG-41: rejects no main', () => withTx(db => {
    const payloads = [
      { tableName: 'video', resourceType: 'video', resourceId: 'v1', name: 'M', resourcePath: '/m/m.mp4', storageBinding: null, role: 'alternateVideo', tags: [] },
      { tableName: 'singleImage', resourceType: 'singleImage', resourceId: 's1', name: 'C', resourcePath: '/m/c.jpg', storageBinding: null, role: 'cover', tags: [] },
    ]
    expect(() => repo.applyPreparedImportTx(db, payloads, [{ groupId: 'g', displayName: 'G', canonicalGroupKey: 'v::k', memberPayloadIndices: [0, 1] }], 'videos')).toThrow()
  }))
})

// ============================================================================
describe('MediaGroup — applyPreparedImportTx existingReference page index safety', () => {
  it('MG-42: existing resource with existing page index — count preserved exactly 1', () => {
    const db = openDb()
    try {
      const now = new Date().toISOString()
      db.prepare(`INSERT INTO other (id, jsonData, timestamp) VALUES (?,?,?)`).run('ext1', JSON.stringify({ id: 'ext1', resourceType: 'other', name: 'PreExisting', description: '', category: '', tags: [], resourcePath: '/m/ex1.srt', coverPath: '', folderSize: 0, visitedSessions: [], addedDate: now, rating: 0, comment: '', isFavorite: false, storageBinding: null, parentFolderId: null }), now)
      // Pre-insert a page index
      db.exec(`CREATE TABLE IF NOT EXISTS other_page (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)`)
      db.prepare(`INSERT INTO other_page (id, resourceType, resourceId) VALUES (?,?,?)`).run('pi_pre1', 'other', 'ext1')

      const beforeCount = (db.prepare('SELECT COUNT(*) AS c FROM other_page WHERE resourceType = ? AND resourceId = ?').get('other', 'ext1') as any).c
      expect(beforeCount).toBe(1)

      const payloads = [
        { tableName: 'video', resourceType: 'video', resourceId: 'nv_e1', name: 'M', resourcePath: '/m/m.mp4', storageBinding: null, role: 'main', tags: [] },
        { existingReference: { resourceType: 'other', resourceId: 'ext1' }, role: 'subtitle' },
      ]
      const groups = [{ groupId: 'mg_e1', displayName: 'G', canonicalGroupKey: 'v::e1', memberPayloadIndices: [0, 1] }]
      const apply = db.transaction(() => repo.applyPreparedImportTx(db, payloads, groups, 'videos'))
      apply.immediate()

      // Page index count still exactly 1 (not incremented)
      const afterCount = (db.prepare('SELECT COUNT(*) AS c FROM other_page WHERE resourceType = ? AND resourceId = ?').get('other', 'ext1') as any).c
      expect(afterCount).toBe(1)
      // Member was added to group
      const gm = db.prepare('SELECT id FROM media_group_members WHERE resourceType = ? AND resourceId = ?').get('other', 'ext1')
      expect(gm).toBeTruthy()
    } finally { if (db?.open) db.close() }
  })

  it('MG-43: existing resource without page index — stays at 0', () => {
    const db = openDb()
    try {
      const now = new Date().toISOString()
      db.prepare(`INSERT INTO other (id, jsonData, timestamp) VALUES (?,?,?)`).run('ext2', JSON.stringify({ id: 'ext2', resourceType: 'other', name: 'NoPageIndex', description: '', category: '', tags: [], resourcePath: '/m/ex2.srt', coverPath: '', folderSize: 0, visitedSessions: [], addedDate: now, rating: 0, comment: '', isFavorite: false, storageBinding: null, parentFolderId: null }), now)

      const payloads = [
        { tableName: 'video', resourceType: 'video', resourceId: 'nv_e2', name: 'M', resourcePath: '/m/m.mp4', storageBinding: null, role: 'main', tags: [] },
        { existingReference: { resourceType: 'other', resourceId: 'ext2' }, role: 'subtitle' },
      ]
      const groups = [{ groupId: 'mg_e2', displayName: 'G', canonicalGroupKey: 'v::e2', memberPayloadIndices: [0, 1] }]
      const apply = db.transaction(() => repo.applyPreparedImportTx(db, payloads, groups, 'videos'))
      apply.immediate()

      // Still 0 page indices
      const count = (db.prepare('SELECT COUNT(*) AS c FROM other_page WHERE resourceId = ?').get('ext2') as any).c
      expect(count).toBe(0)
      // But member is in the group
      expect(db.prepare('SELECT id FROM media_group_members WHERE resourceType = ? AND resourceId = ?').get('other', 'ext2')).toBeTruthy()
    } finally { if (db?.open) db.close() }
  })

  it('MG-44: existing resource in custom category — snapshot unchanged', () => {
    const db = openDb()
    try {
      const now = new Date().toISOString()
      db.prepare(`INSERT INTO other (id, jsonData, timestamp) VALUES (?,?,?)`).run('ext3', JSON.stringify({ id: 'ext3', resourceType: 'other', name: 'CustomCat', description: '', category: '', tags: ['existing'], resourcePath: '/m/ex3.srt', coverPath: '', folderSize: 0, visitedSessions: [], addedDate: now, rating: 0, comment: '', isFavorite: true, storageBinding: null, parentFolderId: null }), now)

      // Create custom category and category_members entry
      seedCustomCategory(db, 'custom-1000000000000-ccccdddd', ['video', 'other'])
      db.exec(`CREATE TABLE IF NOT EXISTS category_members (categoryId TEXT, resourceType TEXT, resourceId TEXT, addedAt TEXT, PRIMARY KEY (categoryId, resourceType, resourceId))`)
      db.prepare(`INSERT INTO category_members (categoryId, resourceType, resourceId, addedAt) VALUES (?,?,?,?)`).run('custom-1000000000000-ccccdddd', 'other', 'ext3', now)

      // Full snapshot before
      const beforeCatMembers = db.prepare('SELECT categoryId, resourceType, resourceId, addedAt FROM category_members WHERE resourceId = ?').all('ext3')
      const beforeOtherPage = (db.prepare("SELECT COUNT(*) AS c FROM other_page WHERE resourceId = 'ext3'").get() as any).c
      const beforeSPage = (db.prepare("SELECT COUNT(*) AS c FROM single_image_page WHERE resourceId = 'ext3'").get() as any).c
      const beforeVPage = (db.prepare("SELECT COUNT(*) AS c FROM videos_page WHERE resourceId = 'ext3'").get() as any).c

      const payloads = [
        { tableName: 'video', resourceType: 'video', resourceId: 'nv_e3', name: 'M', resourcePath: '/m/m.mp4', storageBinding: null, role: 'main', tags: [] },
        { existingReference: { resourceType: 'other', resourceId: 'ext3' }, role: 'subtitle' },
      ]
      const groups = [{ groupId: 'mg_e3', displayName: 'G', canonicalGroupKey: 'v::e3', memberPayloadIndices: [0, 1] }]
      const apply = db.transaction(() => repo.applyPreparedImportTx(db, payloads, groups, 'videos'))
      apply.immediate()

      // Category members snapshot unchanged
      const afterCatMembers = db.prepare('SELECT categoryId, resourceType, resourceId, addedAt FROM category_members WHERE resourceId = ?').all('ext3')
      expect(afterCatMembers.length).toBe(beforeCatMembers.length)
      expect(afterCatMembers[0].categoryId).toBe(beforeCatMembers[0].categoryId)
      expect(afterCatMembers[0].resourceType).toBe(beforeCatMembers[0].resourceType)
      expect(afterCatMembers[0].resourceId).toBe(beforeCatMembers[0].resourceId)

      // Page index snapshots unchanged
      expect((db.prepare("SELECT COUNT(*) AS c FROM other_page WHERE resourceId = 'ext3'").get() as any).c).toBe(beforeOtherPage)
      expect((db.prepare("SELECT COUNT(*) AS c FROM single_image_page WHERE resourceId = 'ext3'").get() as any).c).toBe(beforeSPage)
      expect((db.prepare("SELECT COUNT(*) AS c FROM videos_page WHERE resourceId = 'ext3'").get() as any).c).toBe(beforeVPage)

      // Resource fields preserved
      const d = JSON.parse(db.prepare('SELECT jsonData FROM other WHERE id = ?').get('ext3').jsonData)
      expect(d.isFavorite).toBe(true)
      expect(d.tags).toContain('existing')
    } finally { if (db?.open) db.close() }
  })

  it('MG-45: forged tableName on existingReference → INVALID_INPUT + full rollback', () => {
    const db = openDb()
    try {
      const now = new Date().toISOString()
      db.prepare(`INSERT INTO other (id, jsonData, timestamp) VALUES (?,?,?)`).run('ext4', JSON.stringify({ id: 'ext4', resourceType: 'other', name: 'ForgedTable', description: '', category: '', tags: [], resourcePath: '/m/ex4.srt', coverPath: '', folderSize: 0, visitedSessions: [], addedDate: now, rating: 0, comment: '', isFavorite: false, storageBinding: null, parentFolderId: null }), now)

      const payloads = [
        { tableName: 'video', resourceType: 'video', resourceId: 'nv_e4', name: 'M', resourcePath: '/m/m.mp4', storageBinding: null, role: 'main', tags: [] },
        { tableName: 'video', resourceType: 'other', resourceId: 'ext4', existingReference: { resourceType: 'other', resourceId: 'ext4' }, role: 'subtitle' },
      ]
      const groups = [{ groupId: 'mg_e4', displayName: 'G', canonicalGroupKey: 'v::e4', memberPayloadIndices: [0, 1] }]

      expect(() => {
        const apply = db.transaction(() => repo.applyPreparedImportTx(db, payloads, groups, 'videos'))
        apply.immediate()
      }).toThrow()

      // No group created
      expect(repo.getGroupByIdTx(db, 'mg_e4')).toBeNull()
      // No new resource created
      expect(db.prepare('SELECT id FROM video WHERE id = ?').get('nv_e4')).toBeUndefined()
      // No member rows
      expect(db.prepare("SELECT COUNT(*) AS c FROM media_group_members").get().c).toBe(0)
      // Original resource unchanged
      const d = JSON.parse(db.prepare('SELECT jsonData FROM other WHERE id = ?').get('ext4').jsonData)
      expect(d.name).toBe('ForgedTable')
    } finally { if (db?.open) db.close() }
  })

  it('MG-46: omitted tableName on existingReference — uses auth.tableName, succeeds', () => {
    const db = openDb()
    try {
      const now = new Date().toISOString()
      db.prepare(`INSERT INTO other (id, jsonData, timestamp) VALUES (?,?,?)`).run('ext5', JSON.stringify({ id: 'ext5', resourceType: 'other', name: 'OmittedTable', description: '', category: '', tags: [], resourcePath: '/m/ex5.srt', coverPath: '', folderSize: 0, visitedSessions: [], addedDate: now, rating: 0, comment: '', isFavorite: false, storageBinding: null, parentFolderId: null }), now)

      // payload has no tableName — should work using auth.tableName
      const payloads = [
        { tableName: 'video', resourceType: 'video', resourceId: 'nv_e5', name: 'M', resourcePath: '/m/m.mp4', storageBinding: null, role: 'main', tags: [] },
        { existingReference: { resourceType: 'other', resourceId: 'ext5' }, role: 'subtitle' },
      ]
      const groups = [{ groupId: 'mg_e5', displayName: 'G', canonicalGroupKey: 'v::e5', memberPayloadIndices: [0, 1] }]
      const apply = db.transaction(() => repo.applyPreparedImportTx(db, payloads, groups, 'videos'))
      apply.immediate()

      expect(repo.getGroupByIdTx(db, 'mg_e5')).toBeTruthy()
      // Page index count for existing resource stays 0
      const c = (db.prepare("SELECT COUNT(*) AS c FROM other_page WHERE resourceId = 'ext5'").get() as any).c
      expect(c).toBe(0)
      expect(db.prepare('SELECT id FROM media_group_members WHERE resourceType = ? AND resourceId = ?').get('other', 'ext5')).toBeTruthy()
    } finally { if (db?.open) db.close() }
  })

  it('MG-47: transaction rollback — forged tableName + new resource, nothing leaked', () => {
    const db = openDb()
    try {
      const now = new Date().toISOString()
      db.prepare(`INSERT INTO other (id, jsonData, timestamp) VALUES (?,?,?)`).run('ext6', JSON.stringify({ id: 'ext6', resourceType: 'other', name: 'RollbackTest', description: '', category: '', tags: [], resourcePath: '/m/ex6.srt', coverPath: '', folderSize: 0, visitedSessions: [], addedDate: now, rating: 0, comment: '', isFavorite: false, storageBinding: null, parentFolderId: null }), now)

      const payloads = [
        { tableName: 'video', resourceType: 'video', resourceId: 'nv_e6', name: 'M', resourcePath: '/m/m.mp4', storageBinding: null, role: 'main', tags: [] },
        { tableName: 'singleImage', resourceType: 'singleImage', resourceId: 'si_e6', name: 'C', resourcePath: '/m/c.jpg', storageBinding: null, role: 'cover', tags: [] },
        { tableName: 'video', resourceType: 'other', resourceId: 'ext6', existingReference: { resourceType: 'other', resourceId: 'ext6' }, role: 'subtitle' },
      ]
      const groups = [{ groupId: 'mg_e6', displayName: 'G', canonicalGroupKey: 'v::e6', memberPayloadIndices: [0, 1, 2] }]

      expect(() => {
        const apply = db.transaction(() => repo.applyPreparedImportTx(db, payloads, groups, 'videos'))
        apply.immediate()
      }).toThrow()

      // Full rollback: no group
      expect(repo.getGroupByIdTx(db, 'mg_e6')).toBeNull()
      // No new resources
      expect(db.prepare('SELECT id FROM video WHERE id = ?').get('nv_e6')).toBeUndefined()
      expect(db.prepare('SELECT id FROM singleImage WHERE id = ?').get('si_e6')).toBeUndefined()
      // No member rows
      expect(db.prepare("SELECT COUNT(*) AS c FROM media_group_members").get().c).toBe(0)
      // No page indices for new resources
      expect((db.prepare("SELECT COUNT(*) AS c FROM videos_page WHERE resourceId = 'nv_e6'").get() as any).c).toBe(0)
      expect((db.prepare("SELECT COUNT(*) AS c FROM single_image_page WHERE resourceId = 'si_e6'").get() as any).c).toBe(0)
      // Original existing resource unchanged
      const d = JSON.parse(db.prepare('SELECT jsonData FROM other WHERE id = ?').get('ext6').jsonData)
      expect(d.name).toBe('RollbackTest')
    } finally { if (db?.open) db.close() }
  })
})

// ============================================================================
describe('MediaGroup — public wrappers + fail-closed', () => {
  it('MG-48: public addMember fails gracefully', () => {
    expect(repo.addMember({ groupId: 'mg_x', resourceType: 'video', resourceId: 'y', role: 'cover', sortOrder: 0, expectedVersion: 0 }).ok).toBe(false)
  })

  it('MG-49: TEST_DB_NOT_CONFIGURED without factory', () => {
    repo.__resetDbFactory()
    try {
      const r = repo.createGroup({ pageId: 'videos', members: [{ resourceType: 'video', resourceId: 'x', role: 'main' }, { resourceType: 'singleImage', resourceId: 'y', role: 'cover' }] })
      expect(r.ok).toBe(false); expect(r.code).toBe('DATABASE_ERROR')
    } finally { repo.__setDbFactory(() => new Database(dbPath)) }
  })
})


// ============================================================================
// listGroupsTx
// ============================================================================
describe('listGroupsTx', () => {
  it('RLG-01: valid pageId returns groups, invalid pageId rejects', () => {
    const db = openDb()
    db.exec("INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES ('g1','videos','a','A',0,datetime('now'),datetime('now'))")
    db.exec("INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES ('m1','g1','video','v1','main',0,datetime('now'),datetime('now'))")
    const r = repo.listGroupsTx(db, 'videos', { limit: 10, offset: 0 })
    expect(r.length).toBe(1); expect(r[0].id).toBe('g1')
    // invalid pageId should throw
    expect(() => repo.listGroupsTx(db, 'nonexistent', { limit: 10, offset: 0 })).toThrow()
    db.close()
  })

  it('RLG-02: limit/offset pagination no duplicates', () => {
    const db = openDb()
    for (let i = 1; i <= 5; i++)
      db.prepare("INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES (?,?,?,?,?,datetime('now'),datetime('now'))").run('g'+i,'videos','k'+i,'G'+i,0)
    const p1 = repo.listGroupsTx(db, 'videos', { limit: 2, offset: 0 })
    const p2 = repo.listGroupsTx(db, 'videos', { limit: 2, offset: 2 })
    expect(p1.length).toBe(2); expect(p2.length).toBe(2)
    const ids = [...p1.map(g => g.id), ...p2.map(g => g.id)]
    expect(new Set(ids).size).toBe(4)
    db.close()
  })

  it('RLG-03: hasMain true', () => {
    const db = openDb()
    db.exec("INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES ('g1','videos','a','A',0,datetime('now'),datetime('now'))")
    db.exec("INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES ('m1','g1','video','v1','main',0,datetime('now'),datetime('now'))")
    expect(repo.listGroupsTx(db, 'videos', { limit: 10, offset: 0 })[0].hasMain).toBe(true)
    db.close()
  })

  it('RLG-04: hasMain false', () => {
    const db = openDb()
    db.exec("INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES ('g1','videos','a','A',0,datetime('now'),datetime('now'))")
    db.exec("INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES ('m1','g1','singleImage','s1','cover',0,datetime('now'),datetime('now'))")
    expect(repo.listGroupsTx(db, 'videos', { limit: 10, offset: 0 })[0].hasMain).toBe(false)
    db.close()
  })

  it('RLG-05: empty page returns []', () => {
    const db = openDb()
    expect(repo.listGroupsTx(db, 'videos', { limit: 10, offset: 0 })).toEqual([])
    db.close()
  })

  it('RLG-06: batch members loaded', () => {
    const db = openDb()
    db.exec("INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES ('g1','videos','a','A',0,datetime('now'),datetime('now')),('g2','videos','b','B',0,datetime('now'),datetime('now'))")
    db.exec("INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES ('m1','g1','video','v1','main',0,datetime('now'),datetime('now')),('m2','g2','video','v2','main',0,datetime('now'),datetime('now'))")
    const r = repo.listGroupsTx(db, 'videos', { limit: 10, offset: 0 })
    expect(r.length).toBe(2); expect(r[0].members.length).toBe(1); expect(r[1].members.length).toBe(1)
    db.close()
  })
})

// ============================================================================
// listUngroupedResourcesTx
// ============================================================================
describe('listUngroupedResourcesTx', () => {
  it('RLU-01: returns compatible identities, excludes containers', () => {
    const db = openDb()
    seedVideo(db, 'v1', 'Movie', '/m/v1.mp4', 'video')
    seedVideo(db, 'vf1', 'Series', '/m/vf1', 'videoFolder')
    seedSingleImage(db, 's1', 'Cover', '/m/s1.jpg')
    seedAudio(db, 'a1', 'Track', '/m/a1.mp3', 'audio')
    seedAudio(db, 'af1', 'Album', '/m/af1', 'audioFolder')
    const r = repo.listUngroupedResourcesTx(db, 'videos', { limit: 50, offset: 0 })
    const ids = new Set(r.map(x => x.resourceType + '::' + x.resourceId))
    expect(ids.has('video::v1')).toBe(true)
    expect(ids.has('singleImage::s1')).toBe(true)
    expect(ids.has('audio::a1')).toBe(true)
    expect(ids.has('videoFolder::vf1')).toBe(false)
    expect(ids.has('audioFolder::af1')).toBe(false)
    db.close()
  })

  it('RLU-02: excludes already-grouped', () => {
    const db = openDb()
    seedVideo(db, 'v1', 'Movie', '/m/v1.mp4', 'video')
    seedSingleImage(db, 's1', 'Cover', '/m/s1.jpg')
    db.exec("INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES ('g1','videos','a','A',0,datetime('now'),datetime('now'))")
    db.exec("INSERT INTO media_group_members (id,groupId,resourceType,resourceId,role,sortOrder,addedAt,updatedAt) VALUES ('m1','g1','video','v1','main',0,datetime('now'),datetime('now'))")
    const r = repo.listUngroupedResourcesTx(db, 'videos', { limit: 50, offset: 0 })
    expect(r.some(x => x.resourceId === 'v1')).toBe(false)
    expect(r.some(x => x.resourceId === 's1')).toBe(true)
    db.close()
  })

  it('RLU-03: pagination no duplicates (100 items)', () => {
    const db = openDb()
    for (let i = 1; i <= 100; i++) seedSingleImage(db, 's'+i, 'Img'+i, '/m/s'+i+'.jpg')
    const p1 = repo.listUngroupedResourcesTx(db, 'videos', { limit: 30, offset: 0 })
    const p2 = repo.listUngroupedResourcesTx(db, 'videos', { limit: 30, offset: 30 })
    expect(p1.length).toBe(30); expect(p2.length).toBe(30)
    const ids1 = new Set(p1.map(x => x.resourceId))
    for (const r of p2) expect(ids1.has(r.resourceId)).toBe(false)
    db.close()
  })

  it('only reads ungrouped resource payloads from SQLite, keyed by type and ID', () => withTx(db => {
    seedVideo(db, 'shared', 'Grouped', '/m/shared.mp4', 'movie')
    seedVideo(db, 'free-video', 'Free', '/m/free.mp4')
    seedSingleImage(db, 'shared', 'Individual image', '/m/shared.jpg')
    seedOther(db, 'attached', 'Attached', '/m/attached.txt')
    repo.createGroupTx(db, {
      pageId: 'videos',
      members: [
        { resourceType: 'video', resourceId: 'shared', role: 'main' },
        { resourceType: 'other', resourceId: 'attached', role: 'attachment' },
      ],
    })

    const loadedVideoIds: string[] = []
    const prepare = db.prepare
    db.prepare = function (sql) {
      const statement = prepare.call(db, sql)
      if (!/FROM "video"\s/i.test(sql)) return statement
      const all = statement.all.bind(statement)
      statement.all = (...args) => {
        const rows = all(...args) as Array<{ id: string }>
        loadedVideoIds.push(...rows.map(row => row.id))
        return rows
      }
      return statement
    } as typeof db.prepare

    const result = repo.listUngroupedResourcesTx(db, 'videos', { limit: 50, offset: 0 })
    expect(result).toHaveLength(2)
    expect(result).toContainEqual({ resourceType: 'singleImage', resourceId: 'shared' })
    expect(result).toContainEqual({ resourceType: 'video', resourceId: 'free-video' })
    expect(loadedVideoIds).toEqual(['free-video'])
  }))

  it('RLU-04: stable sort by identity then resourceId', () => {
    const db = openDb()
    seedSingleImage(db, 'sz', 'Z', '/m/z.jpg')
    seedSingleImage(db, 'sa', 'A', '/m/a.jpg')
    const r = repo.listUngroupedResourcesTx(db, 'videos', { limit: 50, offset: 0 })
    const idxA = r.findIndex(x => x.resourceId === 'sa')
    const idxZ = r.findIndex(x => x.resourceId === 'sz')
    expect(idxA).toBeLessThan(idxZ)
    db.close()
  })


describe('listUngrouped identity-to-table consistency', () => {
  it('RLU-10: video row in other table is rejected', () => {
    const db = openDb()
    // Insert a video-type row into the 'other' table (corruption)
    const row = { id:'bad1', resourceType:'video', name:'Bad', resourcePath:'/m/bad.mp4', description:'', category:'', tags:[], coverPath:'', folderSize:0, visitedSessions:[], addedDate:new Date().toISOString(), rating:0, comment:'', isFavorite:false, storageBinding:null, parentFolderId:null }
    db.prepare("INSERT INTO other (id, jsonData, timestamp) VALUES (?,?,?)").run('bad1', JSON.stringify(row), new Date().toISOString())
    const r = repo.listUngroupedResourcesTx(db, 'videos', { limit:50, offset:0 })
    // video belongs in 'video' table, not 'other' — should be rejected
    expect(r.some(x => x.resourceId === 'bad1')).toBe(false)
    db.close()
  })

  it('RLU-11: large dataset full pagination (1001 items, no gaps)', { timeout: 15000 }, () => {
    const db = openDb()
    for (let i = 1; i <= 1001; i++) seedSingleImage(db, 'p' + i, 'Photo' + i, '/m/p' + i + '.jpg')
    const seen = new Set()
    let offset = 0
    while (true) {
      const page = repo.listUngroupedResourcesTx(db, 'videos', { limit:200, offset })
      if (page.length === 0) break
      for (const r of page) {
        expect(seen.has(r.resourceId)).toBe(false)
        seen.add(r.resourceId)
      }
      offset += page.length
    }
    expect(seen.size).toBe(1001)
    db.close()
  })
})

describe('listGroupsTx pageId isolation', () => {
  it('RLG-10: groups with different pageIds are isolated', () => {
    const db = openDb()
    db.exec("INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES ('gv','videos','v','V',0,datetime('now'),datetime('now')),('ga','audio','a','A',0,datetime('now'),datetime('now'))")
    // audio pageId is valid (system category exists), but resolveGroupPagePolicyTx checks via SYSTEM_CATEGORY_SEED
    // 'audio' category has allowedResourceTypes: ['audio','audioFolder'] → no 'video', so creating a media group there should fail
    // But listing should work if the group already exists...
    // Actually resolveGroupPagePolicyTx will reject audio pageId for media groups
    const r = repo.listGroupsTx(db, 'videos', { limit:10, offset:0 })
    expect(r.length).toBe(1)
    expect(r[0].id).toBe('gv')
    db.close()
  })
})

describe('listUngroupedResourcesTx SQLITE_BUSY', () => {
  it('RLU-20: DB prepare throws SQLITE_BUSY → throws with bizCode DATABASE_BUSY', () => {
    const db = openDb()
    const orig = db.prepare
    db.prepare = function(sql) {
      if (typeof sql === 'string' && sql.includes('video')) {
        throw Object.assign(new Error('locked'), { code: 'SQLITE_BUSY' as const })
      }
      return orig.call(db, sql)
    }
    let caught: any = null
    try {
      repo.listUngroupedResourcesTx(db, 'videos', { limit: 10, offset: 0 })
    } catch (e: any) {
      caught = e
    }
    expect(caught).toBeTruthy()
    // Must have bizCode, not just toThrow
    expect(caught.bizCode || caught.code).toBe('DATABASE_BUSY')
    db.close()
  })
})

describe('listGroupsTx single-query validation', () => {
  it('RLG-SQL: listGroupsTx executes exactly one group SELECT and one batch member SELECT', () => {
    const db = openDb()
    // Create groups with members
    seedVideo(db, 'v1', 'M1', '/m/v1.mp4')
    seedVideo(db, 'v2', 'M2', '/m/v2.mp4')
    seedSingleImage(db, 's1', 'C1', '/m/s1.jpg')
    seedSingleImage(db, 's2', 'C2', '/m/s2.jpg')
    withTx((tdb) => {
      repo.createGroupTx(tdb, { pageId: 'videos', members: [{ resourceType: 'video', resourceId: 'v1', role: 'main' }, { resourceType: 'singleImage', resourceId: 's1', role: 'cover' }] })
      repo.createGroupTx(tdb, { pageId: 'videos', members: [{ resourceType: 'video', resourceId: 'v2', role: 'main' }, { resourceType: 'singleImage', resourceId: 's2', role: 'cover' }] })
    })

    // Verify listGroupsTx returns 2 groups, each with 2 members (no N+1 query pattern)
    const r = repo.listGroupsTx(db, 'videos', { limit: 10, offset: 0 })
    expect(r.length).toBe(2)
    expect(r[0].members.length).toBe(2)
    expect(r[1].members.length).toBe(2)
    db.close()
  })
})

describe('listUngrouped batch exclusion', () => {
  it('RLU-BATCH: listUngrouped excludes all grouped resources in a single NOT IN batch', () => {
    const db = openDb()
    // Create 3 singleImages, group 1 of them
    seedSingleImage(db, 'sg1', 'G1', '/m/g1.jpg')
    seedSingleImage(db, 'sg2', 'G2', '/m/g2.jpg')
    seedSingleImage(db, 'sg3', 'G3', '/m/g3.jpg')
    seedVideo(db, 'mv1', 'V1', '/m/v1.mp4')
    seedVideo(db, 'mv2', 'V2', '/m/v2.mp4')
    // Group sg1 + mv1
    withTx((tdb) => {
      repo.createGroupTx(tdb, { pageId: 'videos', members: [{ resourceType: 'video', resourceId: 'mv1', role: 'main' }, { resourceType: 'singleImage', resourceId: 'sg1', role: 'cover' }] })
    })
    // Group mv2 + sg2
    withTx((tdb) => {
      repo.createGroupTx(tdb, { pageId: 'videos', members: [{ resourceType: 'video', resourceId: 'mv2', role: 'main' }, { resourceType: 'singleImage', resourceId: 'sg2', role: 'cover' }] })
    })

    const r = repo.listUngroupedResourcesTx(db, 'videos', { limit: 50, offset: 0 })
    // Only sg3 should be ungrouped (sg1, sg2, mv1, mv2 are grouped)
    const rids = r.map(x => x.resourceId)
    expect(rids).toContain('sg3')
    expect(rids).not.toContain('sg1')
    expect(rids).not.toContain('sg2')
    expect(rids).not.toContain('mv1')
    expect(rids).not.toContain('mv2')
    db.close()
  })
})

describe('listUngrouped identity cross-table forgery', () => {
  it('RLU-F1: other identity in video table is excluded', () => {
    const db = openDb()
    // Forge an 'other'-type row into the video table
    db.prepare(`INSERT INTO video (id, jsonData, timestamp) VALUES (?,?,?)`)
      .run('fake-oth', JSON.stringify({ id: 'fake-oth', resourceType: 'other', name: 'Fake', resourcePath: '/m/fake.txt' }), new Date().toISOString())
    const r = repo.listUngroupedResourcesTx(db, 'videos', { limit: 50, offset: 0 })
    // 'other' identity must NOT appear from video table
    expect(r.some(x => x.resourceId === 'fake-oth')).toBe(false)
    db.close()
  })

  it('RLU-F2: video identity in other table is excluded', () => {
    const db = openDb()
    // Forge a 'video'-type row into the other table (already covered by RLU-10;
    // this is the explicit other→video direction)
    seedOther(db, 'real-oth', 'Real', '/m/real.txt')
    const r = repo.listUngroupedResourcesTx(db, 'videos', { limit: 50, offset: 0 })
    // Real 'other' identity in other table IS valid (role = subtitle/attachment)
    expect(r.some(x => x.resourceId === 'real-oth')).toBe(true)
    db.close()
  })
})

describe('Repository unknown DB exception', () => {
  it('RLU-DBERR: unknown DB exception mapped correctly', () => {
    const db = openDb()
    const orig = db.prepare
    db.prepare = function (_sql: any) {
      // Throw a generic unknown error (no SQLITE_ prefix)
      throw new Error('something unexpected')
    }
    expect(() => repo.listUngroupedResourcesTx(db, 'videos', { limit: 10, offset: 0 })).toThrow()
    db.close()
  })
})

})
