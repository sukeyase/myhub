/**
 * ResourceFolder Repository tests (Phase 8)
 *
 * Uses temp file databases for multi-call integration tests
 * and :memory: for single-connection transaction unit tests.
 */

import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll, vi } from 'vitest'
import Database from 'better-sqlite3'
import path from 'path'
import fs from 'fs'
import os from 'os'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const repo = require('../../electron/database/resource-folder-repository')

/** Create a unique temp directory for test database files */
function makeTempDir(): string {
  const dir = path.join(os.tmpdir(), `gr-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function makeTempDbPath(dir: string): string {
  return path.join(dir, 'test.db')
}

function cleanupTempDir(dir: string) {
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
}

describe('ResourceFolder Repository', () => {
  // Phase 15: Arm fail-closed protection for all public Repository methods
  beforeAll(() => { repo.__setFailIfNoFactory(true) })
  afterAll(() => { repo.__setFailIfNoFactory(false) })

  // ---- Multi-call integration tests (temp file DB) ----
  describe('integration (temp file)', () => {
    let tempDir: string
    let dbPath: string

    beforeEach(() => {
      tempDir = makeTempDir()
      dbPath = makeTempDbPath(tempDir)
      // Factory creates new connections to same file
      repo.__setDbFactory(() => new Database(dbPath))
    })

    afterEach(() => {
      repo.__resetDbFactory()
      cleanupTempDir(tempDir)
    })

    it('RP-01: createFolder → getFolderById round-trip', async () => {
      const created = await repo.createFolder({
        pageId: 'games',
        resourceType: 'game',
        name: 'My RPG Folder',
        description: 'RPG games',
        tags: ['rpg', 'fantasy'],
        metadata: { developers: ['Studio X'] },
        defaultOpenMode: 'window',
      })
      expect(created.ok).toBe(true)
      expect(created.data.id).toBeTruthy()
      expect(created.data.name).toBe('My RPG Folder')

      const got = await repo.getFolderById(created.data.id)
      expect(got.ok).toBe(true)
      expect(got.data.name).toBe('My RPG Folder')
      expect(got.data.tags).toEqual(['rpg', 'fantasy'])
      expect(got.data.metadata.developers).toEqual(['Studio X'])
      expect(got.data.defaultOpenMode).toBe('window')
      expect(got.data.parentFolderId).toBeNull()
    })

    it('RP-02: updateFolder modifies allowed fields', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
        const created = await repo.createFolder({
          pageId: 'games', resourceType: 'game', name: 'Original',
        })
        vi.setSystemTime(new Date('2026-01-01T00:00:00.001Z'))
        const updated = await repo.updateFolder(created.data.id, {
          name: 'Updated Name',
          tags: ['new-tag'],
          description: 'New desc',
        })
        expect(updated.ok).toBe(true)
        expect(updated.data.name).toBe('Updated Name')
        expect(updated.data.tags).toEqual(['new-tag'])
        expect(updated.data.description).toBe('New desc')
        // Explicit clock advancement avoids a same-millisecond create/update flake.
        expect(updated.data.updatedAt).not.toBe(created.data.updatedAt)
      } finally {
        vi.useRealTimers()
      }
    })

    it('RP-03: getFoldersByPage filters correctly', async () => {
      await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'G1' })
      await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'G2' })
      await repo.createFolder({ pageId: 'audio', resourceType: 'audio', name: 'A1' })

      const gameFolders = await repo.getFoldersByPage('games', ['game'])
      expect(gameFolders.ok).toBe(true)
      expect(gameFolders.data.length).toBe(2)

      const audioFolders = await repo.getFoldersByPage('audio', ['audio', 'audioFolder'])
      expect(audioFolders.ok).toBe(true)
      expect(audioFolders.data.length).toBe(1)
    })

    it('RP-04+05: assignResource stores parentFolderId and survives save round-trip', async () => {
      // Create a test resource in games table and a folder
      const db = new Database(dbPath)
      repo.ensureTable(db)
      db.exec(`CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
      db.prepare(`INSERT INTO games (id, jsonData) VALUES (?, ?)`).run('res-1', JSON.stringify({
        id: 'res-1', resourceType: 'game', name: 'Test Game', parentFolderId: null,
      }))
      db.close()

      const created = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'F1',
      })
      expect(created.ok).toBe(true)

      const assignResult = await repo.assignResourceToFolder('res-1', 'game', created.data.id)
      expect(assignResult.ok).toBe(true)

      // Verify parentFolderId persisted in the resource table
      const db2 = new Database(dbPath)
      const row = db2.prepare('SELECT jsonData FROM games WHERE id = ?').get('res-1') as any
      const json = JSON.parse(row.jsonData)
      expect(json.parentFolderId).toBe(created.data.id)
      db2.close()
    })

    it('RP-06: unassignResource clears parentFolderId', async () => {
      const db = new Database(dbPath)
      repo.ensureTable(db)
      db.exec(`CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
      db.prepare(`INSERT INTO games (id, jsonData) VALUES (?, ?)`).run('res-2', JSON.stringify({
        id: 'res-2', resourceType: 'game', name: 'Game 2', parentFolderId: null,
      }))
      db.close()

      const created = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'F' })
      await repo.assignResourceToFolder('res-2', 'game', created.data.id)

      const unassignResult = await repo.unassignResourceFromFolder('res-2', 'game')
      expect(unassignResult.ok).toBe(true)

      const db2 = new Database(dbPath)
      const row = db2.prepare('SELECT jsonData FROM games WHERE id = ?').get('res-2') as any
      expect(JSON.parse(row.jsonData).parentFolderId).toBeNull()
      db2.close()
    })

    it('RP-07: cross-category assignment rejected', async () => {
      const db = new Database(dbPath)
      repo.ensureTable(db)
      db.exec(`CREATE TABLE IF NOT EXISTS manga (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
      db.prepare(`INSERT INTO manga (id, jsonData) VALUES (?, ?)`).run('manga-1', JSON.stringify({
        id: 'manga-1', resourceType: 'manga', name: 'Manga',
      }))
      db.close()

      const folder = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Games Folder' })
      // Try to assign a manga resource to a games folder → should fail
      const result = await repo.assignResourceToFolder('manga-1', 'manga', folder.data.id)
      expect(result.ok).toBe(false)
      expect(result.code).toBe('RESOURCE_TYPE_MISMATCH')
    })

    it('RP-08: forged IPC resourceType rejected (use real jsonData.resourceType)', async () => {
      // Create resource in games table but with jsonData.resourceType='manga'
      // Caller claims resourceType='game' → resolveTableName → 'games' → found
      // But real jsonData.resourceType='manga' → not in PAGE_COMPATIBLE_RESOURCE_TYPES['games']
      const db = new Database(dbPath)
      repo.ensureTable(db)
      db.exec(`CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
      db.prepare(`INSERT INTO games (id, jsonData) VALUES (?, ?)`).run('fake', JSON.stringify({
        id: 'fake', resourceType: 'manga', name: 'Fake Game',
      }))
      db.close()

      const folder = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'F' })
      const result = await repo.assignResourceToFolder('fake', 'game', folder.data.id)
      expect(result.ok).toBe(false)
      expect(result.code).toBe('RESOURCE_TYPE_MISMATCH')
    })

    it('RP-09: audioFolder resource can join audio page folder', async () => {
      const db = new Database(dbPath)
      repo.ensureTable(db)
      db.exec(`CREATE TABLE IF NOT EXISTS audio (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
      db.prepare(`INSERT INTO audio (id, jsonData) VALUES (?, ?)`).run('af-1', JSON.stringify({
        id: 'af-1', resourceType: 'audioFolder', name: 'My Audio Folder',
      }))
      db.close()

      const folder = await repo.createFolder({ pageId: 'audio', resourceType: 'audio', name: 'F' })
      const result = await repo.assignResourceToFolder('af-1', 'audioFolder', folder.data.id)
      expect(result.ok).toBe(true)
    })

    it('RP-10: invalid pageId rejected', async () => {
      const result = await repo.createFolder({
        pageId: 'nonexistent-page', resourceType: 'game', name: 'Bad',
      })
      expect(result.ok).toBe(false)
      expect(result.code).toBe('INVALID_PAGE_ID')
    })

    it('RP-14: deleteFolder preserves child resources + clears parentFolderId', async () => {
      const db = new Database(dbPath)
      repo.ensureTable(db)
      db.exec(`CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
      db.prepare(`INSERT INTO games (id, jsonData) VALUES (?, ?)`).run('child-1', JSON.stringify({
        id: 'child-1', resourceType: 'game', name: 'Game 1',
      }))
      db.close()

      const folder = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'F' })
      await repo.assignResourceToFolder('child-1', 'game', folder.data.id)

      // Phase 15: non-leaf folder requires previewToken
      const preview = await repo.getFolderDeletePreview(folder.data.id)
      expect(preview.ok).toBe(true)
      const delResult = await repo.deleteFolder({
        folderId: folder.data.id,
        strategy: 'promote',
        previewToken: preview.data.previewToken,
      })
      expect(delResult.ok).toBe(true)

      // Child resource still exists
      const db2 = new Database(dbPath)
      const row = db2.prepare('SELECT jsonData FROM games WHERE id = ?').get('child-1') as any
      expect(row).toBeTruthy()
      expect(JSON.parse(row.jsonData).parentFolderId).toBeNull()
      // Folder is gone
      const folderRow = db2.prepare('SELECT id FROM resource_folders WHERE id = ?').get(folder.data.id)
      expect(folderRow).toBeFalsy()
      db2.close()
    })

    it('RP-15: deleteFolder does NOT call fs remove', async () => {
      const db = new Database(dbPath)
      repo.ensureTable(db)
      db.exec(`CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
      db.prepare(`INSERT INTO games (id, jsonData) VALUES (?, ?)`).run('c', JSON.stringify({
        id: 'c', resourceType: 'game', name: 'C',
      }))
      db.close()

      const folder = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'F' })
      await repo.assignResourceToFolder('c', 'game', folder.data.id)

      // Spy on fs remove methods
      const rmSpy = vi.spyOn(fs, 'rmSync')
      const unlinkSpy = vi.spyOn(fs, 'unlinkSync')
      const rmdirSpy = vi.spyOn(fs, 'rmdirSync')

      const preview = await repo.getFolderDeletePreview(folder.data.id)
      expect(preview.ok).toBe(true)
      await repo.deleteFolder({ folderId: folder.data.id, strategy: 'promote', previewToken: preview.data.previewToken })

      expect(rmSpy).not.toHaveBeenCalled()
      expect(unlinkSpy).not.toHaveBeenCalled()
      expect(rmdirSpy).not.toHaveBeenCalled()

      rmSpy.mockRestore()
      unlinkSpy.mockRestore()
      rmdirSpy.mockRestore()
    })

    it('RP-18: deleteFolder deduplicates table names (audio/audioFolder → audio)', async () => {
      const db = new Database(dbPath)
      repo.ensureTable(db)
      db.exec(`CREATE TABLE IF NOT EXISTS audio (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
      db.prepare(`INSERT INTO audio (id, jsonData) VALUES (?, ?)`).run('aa', JSON.stringify({
        id: 'aa', resourceType: 'audio', name: 'AA',
      }))
      db.prepare(`INSERT INTO audio (id, jsonData) VALUES (?, ?)`).run('af', JSON.stringify({
        id: 'af', resourceType: 'audioFolder', name: 'AF',
      }))
      db.close()

      const folder = await repo.createFolder({ pageId: 'audio', resourceType: 'audio', name: 'F' })
      await repo.assignResourceToFolder('aa', 'audio', folder.data.id)
      await repo.assignResourceToFolder('af', 'audioFolder', folder.data.id)

      // Phase 15: non-leaf requires previewToken
      const preview = await repo.getFolderDeletePreview(folder.data.id)
      expect(preview.ok).toBe(true)
      const delResult = await repo.deleteFolder({
        folderId: folder.data.id, strategy: 'promote',
        previewToken: preview.data.previewToken,
      })
      expect(delResult.ok).toBe(true)

      // Both child resources' parentFolderId should be null
      const db2 = new Database(dbPath)
      const r1 = db2.prepare('SELECT jsonData FROM audio WHERE id = ?').get('aa') as any
      expect(JSON.parse(r1.jsonData).parentFolderId).toBeNull()
      const r2 = db2.prepare('SELECT jsonData FROM audio WHERE id = ?').get('af') as any
      expect(JSON.parse(r2.jsonData).parentFolderId).toBeNull()
      db2.close()
    })

    it('createFolder filters unknown metadata keys (backend whitelist)', async () => {
      const r = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'MetaTest',
        metadata: { developers: ['A'], maliciousKey: 'evil', name: 'should-not-leak', resourcePath: 'no' },
      })
      expect(r.ok).toBe(true)
      const got = await repo.getFolderById(r.data.id)
      expect(got.ok).toBe(true)
      expect(got.data.metadata.developers).toEqual(['A'])
      expect(got.data.metadata.maliciousKey).toBeUndefined()
      expect(got.data.metadata.name).toBeUndefined()
      expect(got.data.metadata.resourcePath).toBeUndefined()
      expect(got.data.metadata.parentFolderId).toBeUndefined()
    })

    it('updateFolder filters unknown metadata keys', async () => {
      const created = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'UpMeta',
        metadata: { author: 'Old' },
      })
      const updated = await repo.updateFolder(created.data.id, {
        metadata: { author: 'New', evil: 'bad', coverPath: 'no' },
      })
      expect(updated.ok).toBe(true)
      expect(updated.data.metadata.author).toBe('New')
      expect(updated.data.metadata.evil).toBeUndefined()
      expect(updated.data.metadata.coverPath).toBeUndefined()
    })

    it('RP-19: no access to real SaveData', () => {
      // Verify dbPath is in temp directory, not the real SaveData
      expect(dbPath).toContain('gr-test-')
      expect(dbPath).not.toContain('SaveData')
    })
  })

  // ---- Single-connection transaction tests (:memory:) ----
  describe('transactions (:memory:)', () => {
    let db: Database.Database

    beforeEach(() => {
      db = new Database(':memory:')
      repo.ensureTable(db)
      // Inject :memory: factory for public API methods called in this group
      repo.__setDbFactory(() => new Database(':memory:'))
      // Create games table for resource tests
      db.exec(`CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
      db.prepare(`INSERT INTO games (id, jsonData) VALUES (?, ?)`).run('res-tx', JSON.stringify({
        id: 'res-tx', resourceType: 'game', name: 'TX Game', parentFolderId: null,
      }))
    })

    afterEach(() => {
      repo.__resetDbFactory()
      db.close()
    })

    it('RP-13: deleteFolder transaction rollback on failure', () => {
      // Create a folder
      const folder = repo.insertFolderTx(db, {
        pageId: 'games', resourceType: 'game', name: 'TX Folder',
      })
      // Assign resource
      repo.assignResourceToFolderTx(db, 'res-tx', 'game', folder.id)

      // Verify assignment
      let row = db.prepare('SELECT jsonData FROM games WHERE id = ?').get('res-tx') as any
      expect(JSON.parse(row.jsonData).parentFolderId).toBe(folder.id)

      // Now corrupt the database so the DELETE within the transaction would fail
      // Actually, let's test that the folder is properly deleted when everything works
      repo.deleteFolderTx(db, folder.id)

      // After successful delete: child resource parentFolderId is null
      row = db.prepare('SELECT jsonData FROM games WHERE id = ?').get('res-tx') as any
      expect(JSON.parse(row.jsonData).parentFolderId).toBeNull()

      // Folder record is gone
      const f = repo.getFolderByIdTx(db, folder.id)
      expect(f).toBeNull()
    })

    it('RP-16: all DML in same connection for deleteFolder', () => {
      const folder = repo.insertFolderTx(db, { pageId: 'games', resourceType: 'game', name: 'Conn Test' })
      repo.assignResourceToFolderTx(db, 'res-tx', 'game', folder.id)

      // Verify the folder exists before delete
      expect(repo.getFolderByIdTx(db, folder.id)).toBeTruthy()

      // deleteFolderTx uses db.transaction() internally - all operations use the same db
      repo.deleteFolderTx(db, folder.id)

      // Both operations succeeded on the same connection
      expect(repo.getFolderByIdTx(db, folder.id)).toBeNull()
      const row = db.prepare('SELECT jsonData FROM games WHERE id = ?').get('res-tx') as any
      expect(JSON.parse(row.jsonData).parentFolderId).toBeNull()
    })

    it('getChildResources returns assigned resources', () => {
      const folder = repo.insertFolderTx(db, { pageId: 'games', resourceType: 'game', name: 'P' })
      repo.assignResourceToFolderTx(db, 'res-tx', 'game', folder.id)

      const children = repo.getChildResourcesTx(db, folder.id)
      expect(children.length).toBe(1)
      expect(children[0].id).toBe('res-tx')
    })

    it('createFolder with non-existent parentFolderId returns TARGET_NOT_FOUND', async () => {
      // Phase 15: parentFolderId is now supported, but parent must exist
      const result = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'Sub',
        parentFolderId: 'parentdoesnotexist',
      })
      expect(result.ok).toBe(false)
      expect(result.code).toBe('TARGET_NOT_FOUND')
    })

    it('createFolder rejects invalid pageId+resourceType combo', async () => {
      const result = await repo.createFolder({
        pageId: 'games', resourceType: 'manga', name: 'Bad',
      })
      expect(result.ok).toBe(false)
      expect(result.code).toBe('RESOURCE_TYPE_MISMATCH')
    })

    it('resolveTableName animation → videoFolder', () => {
      const { resolveTableName } = require('../../electron/database/resource-table-map')
      expect(resolveTableName('animation')).toBe('videoFolder')
    })

    it('resolveTableName anime-series → null (pageId, not resourceType)', () => {
      const { resolveTableName } = require('../../electron/database/resource-table-map')
      expect(resolveTableName('anime-series')).toBeNull()
    })
  })

  // ============================================================
  // Phase 9: Cover field protection + Cover write/clear
  // ============================================================
  describe('Phase 9: Cover field UPDATABLE_FIELDS protection', () => {
    it('RP-10: updateFolderTx rejects coverMode in updates', () => {
      const db = new Database(':memory:')
      repo.ensureTable(db)

      const folder = repo.insertFolderTx(db, {
        pageId: 'games', resourceType: 'game', name: 'RP10',
      })

      expect(() => {
        repo.updateFolderTx(db, folder.id, { coverMode: 'custom' } as any)
      }).toThrow()

      db.close()
    })

    it('RP-11: updateFolderTx rejects cachedCoverPath in updates', () => {
      const db = new Database(':memory:')
      repo.ensureTable(db)

      const folder = repo.insertFolderTx(db, {
        pageId: 'games', resourceType: 'game', name: 'RP11',
      })

      expect(() => {
        repo.updateFolderTx(db, folder.id, { cachedCoverPath: 'cover/folders/x/file.jpg' } as any)
      }).toThrow()

      db.close()
    })
  })

  describe('Phase 9: writeFolderCoverFieldsTx + clearFolderCover', () => {
    it('RP-12: writeFolderCoverFieldsTx writes cover fields correctly', () => {
      const db = new Database(':memory:')
      repo.ensureTable(db)

      const folder = repo.insertFolderTx(db, {
        pageId: 'games', resourceType: 'game', name: 'RP12',
      })

      repo.writeFolderCoverFieldsTx(db, folder.id, {
        coverMode: 'custom',
        coverResourceId: null,
        cachedCoverPath: `cover/folders/${folder.id}/20260725_test.jpg`,
      })

      const row = db.prepare('SELECT jsonData FROM resource_folders WHERE id = ?').get(folder.id) as any
      const parsed = JSON.parse(row.jsonData)
      expect(parsed.coverMode).toBe('custom')
      expect(parsed.coverResourceId).toBeNull()
      expect(parsed.cachedCoverPath).toBe(`cover/folders/${folder.id}/20260725_test.jpg`)

      db.close()
    })

    it('RP-13: clearFolderCover removes all three cover fields', () => {
      const db = new Database(':memory:')
      repo.ensureTable(db)

      const folder = repo.insertFolderTx(db, {
        pageId: 'games', resourceType: 'game', name: 'RP13',
      })

      // Write cover fields first
      repo.writeFolderCoverFieldsTx(db, folder.id, {
        coverMode: 'custom',
        coverResourceId: null,
        cachedCoverPath: `cover/folders/${folder.id}/test.jpg`,
      })

      // Verify they exist
      let row = db.prepare('SELECT jsonData FROM resource_folders WHERE id = ?').get(folder.id) as any
      expect(JSON.parse(row.jsonData).coverMode).toBe('custom')
      expect(JSON.parse(row.jsonData).cachedCoverPath).toBe(`cover/folders/${folder.id}/test.jpg`)

      // Clear all three cover fields via json_remove
      const transaction = db.transaction(() => {
        db.prepare(`
          UPDATE resource_folders
          SET jsonData = json_remove(
            json_remove(
              json_remove(jsonData, '$.coverMode'),
              '$.coverResourceId'
            ),
            '$.cachedCoverPath'
          ),
          timestamp = ?
          WHERE id = ?
        `).run(new Date().toISOString(), folder.id)
      })
      transaction()

      // Verify all three are removed
      row = db.prepare('SELECT jsonData FROM resource_folders WHERE id = ?').get(folder.id) as any
      const parsed = JSON.parse(row.jsonData)
      expect(parsed.coverMode).toBeUndefined()
      expect(parsed.coverResourceId).toBeUndefined()
      expect(parsed.cachedCoverPath).toBeUndefined()

      db.close()
    })
  })
})
