/**
 * Phase 15: Nested folder tree repository tests
 *
 * Covers: multi-level create, move, CAS, depth limit, cycle detection,
 * co-table identity, ancestor queries, batch counts.
 * All databases: :memory: or temp file.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import path from 'path'
import fs from 'fs'
import os from 'os'

const repo = require('../../electron/database/resource-folder-repository')

function makeTempDir(): string {
  const dir = path.join(os.tmpdir(), `gr-tree-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}
function cleanupTempDir(dir: string) {
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
}

describe('Folder Tree Repository', () => {
  describe('createFolder nesting', () => {
    let tempDir: string; let dbPath: string

    beforeEach(() => {
      tempDir = makeTempDir(); dbPath = path.join(tempDir, 'test.db')
      repo.__setDbFactory(() => new Database(dbPath))
      repo.__setFailIfNoFactory(true)
    })
    afterEach(() => { repo.__resetDbFactory(); repo.__setFailIfNoFactory(false); cleanupTempDir(tempDir) })

    it('Tree-01: create root folder (parentFolderId=null)', async () => {
      const r = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Root' })
      expect(r.ok).toBe(true)
      expect(r.data.parentFolderId).toBeNull()
    })

    it('Tree-02: create child folder under existing parent', async () => {
      const root = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Root' })
      const child = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'Child',
        parentFolderId: root.data.id,
      })
      expect(child.ok).toBe(true)
      expect(child.data.parentFolderId).toBe(root.data.id)
    })

    it('Tree-03: create 10-level deep chain', async () => {
      let parentId: string | null = null
      for (let i = 0; i < 10; i++) {
        const r = await repo.createFolder({
          pageId: 'games', resourceType: 'game', name: `L${i}`,
          parentFolderId: parentId,
        })
        expect(r.ok).toBe(true)
        parentId = r.data.id
      }
    })

    it('Tree-04: create 64-level deep chain succeeds', async () => {
      let parentId: string | null = null
      for (let i = 0; i < 64; i++) {
        const r = await repo.createFolder({
          pageId: 'games', resourceType: 'game', name: `D${i}`,
          parentFolderId: parentId,
        })
        expect(r.ok).toBe(true)
        parentId = r.data.id
      }
    })

    it('Tree-05: create 65-level deep returns MAX_DEPTH_EXCEEDED', async () => {
      let parentId: string | null = null
      for (let i = 0; i < 64; i++) {
        const r = await repo.createFolder({
          pageId: 'games', resourceType: 'game', name: `D${i}`,
          parentFolderId: parentId,
        })
        parentId = r.data.id
      }
      const r = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'TooDeep',
        parentFolderId: parentId,
      })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('MAX_DEPTH_EXCEEDED')
    })

    it('Tree-06: non-existent parent returns TARGET_NOT_FOUND', async () => {
      const r = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'Orphan',
        parentFolderId: 'parentdoesnotexist',
      })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('TARGET_NOT_FOUND')
    })

    it('Tree-07: cross-page parent returns PAGE_MISMATCH', async () => {
      const audioF = await repo.createFolder({ pageId: 'audio', resourceType: 'audio', name: 'AudioRoot' })
      const r = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'Bad',
        parentFolderId: audioF.data.id,
      })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('PAGE_MISMATCH')
    })

    it('Tree-08: invalid parentFolderId format returns INVALID_INPUT', async () => {
      const r = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'Bad',
        parentFolderId: 'not a valid id!!!',
      })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    })

    it('Tree-09: empty string parentFolderId returns INVALID_INPUT', async () => {
      const r = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'Bad',
        parentFolderId: '',
      })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    })
  })

  describe('moveFolder CAS', () => {
    let tempDir: string; let dbPath: string

    beforeEach(() => {
      tempDir = makeTempDir(); dbPath = path.join(tempDir, 'test.db')
      repo.__setDbFactory(() => new Database(dbPath))
      repo.__setFailIfNoFactory(true)
    })
    afterEach(() => { repo.__resetDbFactory(); repo.__setFailIfNoFactory(false); cleanupTempDir(tempDir) })

    it('Tree-10: move root folder to another root as child', async () => {
      const root = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Root' })
      const child = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Child' })
      const r = await repo.moveFolder({
        folderId: child.data.id,
        targetParentFolderId: root.data.id,
        expectedOldParentFolderId: null,
      })
      expect(r.ok).toBe(true)
      const got = await repo.getFolderById(child.data.id)
      expect(got.data.parentFolderId).toBe(root.data.id)
    })

    it('Tree-11: CAS failure returns CONCURRENT_MODIFICATION', async () => {
      const child = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Child' })
      const r = await repo.moveFolder({
        folderId: child.data.id,
        targetParentFolderId: null,
        expectedOldParentFolderId: 'some-other-parent',
      })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('CONCURRENT_MODIFICATION')
    })

    it('Tree-12: SELF_PARENT rejected', async () => {
      const f = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'F' })
      const r = await repo.moveFolder({
        folderId: f.data.id,
        targetParentFolderId: f.data.id,
        expectedOldParentFolderId: null,
      })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('SELF_PARENT')
    })

    it('Tree-13: DESCENDANT_TARGET rejected', async () => {
      const root = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Root' })
      const child = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'Child',
        parentFolderId: root.data.id,
      })
      // Try to move root under child
      const r = await repo.moveFolder({
        folderId: root.data.id,
        targetParentFolderId: child.data.id,
        expectedOldParentFolderId: null,
      })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('DESCENDANT_TARGET')
    })

    it('Tree-14: moveFolder preserves full metadata', async () => {
      const f = await repo.createFolder({
        pageId: 'games', resourceType: 'game', name: 'Rich',
        tags: ['rpg'], description: 'desc', metadata: { author: 'Me' },
        defaultOpenMode: 'window',
      })
      const r = await repo.moveFolder({
        folderId: f.data.id,
        targetParentFolderId: null,
        expectedOldParentFolderId: null,
      })
      expect(r.ok).toBe(true)
      const got = await repo.getFolderById(f.data.id)
      expect(got.data.name).toBe('Rich')
      expect(got.data.tags).toEqual(['rpg'])
      expect(got.data.description).toBe('desc')
      expect(got.data.metadata.author).toBe('Me')
    })

    it('Tree-15: moveFolder then updateFolder preserves parentFolderId', async () => {
      const root = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Root' })
      const child = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Child' })
      await repo.moveFolder({
        folderId: child.data.id,
        targetParentFolderId: root.data.id,
        expectedOldParentFolderId: null,
      })
      const updated = await repo.updateFolder(child.data.id, { name: 'Renamed' })
      expect(updated.ok).toBe(true)
      expect(updated.data.parentFolderId).toBe(root.data.id)
    })
  })

  describe('moveResourcesToFolder CAS', () => {
    let tempDir: string; let dbPath: string

    beforeEach(() => {
      tempDir = makeTempDir(); dbPath = path.join(tempDir, 'test.db')
      repo.__setDbFactory(() => new Database(dbPath))
      repo.__setFailIfNoFactory(true)
      // Create games table and seed resources
      const db = new Database(dbPath)
      repo.ensureTable(db)
      db.exec(`CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
      db.prepare(`INSERT INTO games (id, jsonData) VALUES (?, ?)`).run('r1', JSON.stringify({ id: 'r1', resourceType: 'game', name: 'R1', parentFolderId: null }))
      db.prepare(`INSERT INTO games (id, jsonData) VALUES (?, ?)`).run('r2', JSON.stringify({ id: 'r2', resourceType: 'game', name: 'R2', parentFolderId: null }))
      db.close()
    })
    afterEach(() => { repo.__resetDbFactory(); repo.__setFailIfNoFactory(false); cleanupTempDir(tempDir) })

    it('Tree-16: move single resource to folder', async () => {
      const f = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'F' })
      const r = await repo.moveResourcesToFolder({
        items: [{ resourceType: 'game', resourceId: 'r1', expectedOldParentFolderId: null }],
        targetFolderId: f.data.id,
        sourceOpId: '12345678-1234-4123-8123-123456789abc',
      })
      expect(r.ok).toBe(true)
    })

    it('Tree-17: CAS mismatch returns CONCURRENT_MODIFICATION', async () => {
      const f = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'F' })
      const r = await repo.moveResourcesToFolder({
        items: [{ resourceType: 'game', resourceId: 'r1', expectedOldParentFolderId: 'wrong-parent' }],
        targetFolderId: f.data.id,
        sourceOpId: '12345678-1234-4123-8123-123456789abc',
      })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('CONCURRENT_MODIFICATION')
    })

    it('Tree-18: missing expectedOldParentFolderId returns INVALID_INPUT', async () => {
      const r = await repo.moveResourcesToFolder({
        items: [{ resourceType: 'game', resourceId: 'r1' } as any],
        targetFolderId: null,
        sourceOpId: '12345678-1234-4123-8123-123456789abc',
      })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('INVALID_INPUT')
    })

    it('Tree-19: batch unassign (targetFolderId=null)', async () => {
      const f = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'F' })
      await repo.assignResourceToFolder('r1', 'game', f.data.id)
      const r = await repo.moveResourcesToFolder({
        items: [{ resourceType: 'game', resourceId: 'r1', expectedOldParentFolderId: f.data.id }],
        targetFolderId: null,
        sourceOpId: '12345678-1234-4123-8123-123456789abc',
      })
      expect(r.ok).toBe(true)
    })
  })

  describe('ancestors and counts', () => {
    let tempDir: string; let dbPath: string

    beforeEach(() => {
      tempDir = makeTempDir(); dbPath = path.join(tempDir, 'test.db')
      repo.__setDbFactory(() => new Database(dbPath))
      repo.__setFailIfNoFactory(true)
    })
    afterEach(() => { repo.__resetDbFactory(); repo.__setFailIfNoFactory(false); cleanupTempDir(tempDir) })

    it('Tree-20: getFolderAncestors returns correct chain', async () => {
      const root = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Root' })
      const mid = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Mid', parentFolderId: root.data.id })
      const leaf = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Leaf', parentFolderId: mid.data.id })
      const r = await repo.getFolderAncestors(leaf.data.id)
      expect(r.ok).toBe(true)
      expect(r.data.length).toBe(2)
      expect(r.data[0].id).toBe(root.data.id)
      expect(r.data[1].id).toBe(mid.data.id)
    })

    it('Tree-21: getFolderChildCounts batch returns correct counts', async () => {
      const r1 = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'R1' })
      await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'C1', parentFolderId: r1.data.id })
      const r2 = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'R2' })
      const counts = await repo.getFolderChildCounts('games', [r1.data.id, r2.data.id])
      expect(counts.ok).toBe(true)
      expect(counts.data[r1.data.id].folders).toBe(1)
      expect(counts.data[r2.data.id].folders).toBe(0)
    })
  })

  describe('subtree height for move validation', () => {
    let tempDir: string; let dbPath: string

    beforeEach(() => {
      tempDir = makeTempDir(); dbPath = path.join(tempDir, 'test.db')
      repo.__setDbFactory(() => new Database(dbPath))
      repo.__setFailIfNoFactory(true)
    })
    afterEach(() => { repo.__resetDbFactory(); repo.__setFailIfNoFactory(false); cleanupTempDir(tempDir) })

    it('Tree-22: shallow target + 64-deep subtree exceeds depth', async () => {
      // Build 64-level deep subtree (D0→...→D63, height=64), save the chain root (D0) explicitly
      let parentId: string | null = null
      let chainRootId = ''
      for (let i = 0; i < 64; i++) {
        const r = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: `D${i}`, parentFolderId: parentId })
        if (i === 0) chainRootId = r.data.id
        parentId = r.data.id
      }
      expect(chainRootId).toBeTruthy()
      // Create a root folder and try to move the 64-deep subtree under it
      // target depth 1 + subtree height 64 = 65 > MAX_FOLDER_DEPTH(64) → MAX_DEPTH_EXCEEDED
      const root = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Root' })
      const r = await repo.moveFolder({
        folderId: chainRootId,
        targetParentFolderId: root.data.id,
        expectedOldParentFolderId: null,
      })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('MAX_DEPTH_EXCEEDED')
    })

    it('Tree-23: exactly 64-level chain should succeed', async () => {
      let parentId: string | null = null
      for (let i = 0; i < 64; i++) {
        const r = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: `D${i}`, parentFolderId: parentId })
        expect(r.ok).toBe(true)
        parentId = r.data.id
      }
    })
  })
})
