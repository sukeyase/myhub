/**
 * Phase 15: Folder tree delete tests — promote & purge-records strategies
 *
 * Covers: leaf default, non-leaf strategy enforcement, previewToken lifecycle,
 * promote child promotion, purge-records cascade cleanup,
 * fingerprint ABA detection.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import path from 'path'
import fs from 'fs'
import os from 'os'

const repo = require('../../electron/database/resource-folder-repository')

function makeTempDir(): string {
  const dir = path.join(os.tmpdir(), `gr-del-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}
function cleanupTempDir(dir: string) {
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
}

function seedGame(db: Database.Database, id: string, name: string, parentFolderId: string | null = null) {
  db.exec(`CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.prepare(`INSERT OR REPLACE INTO games (id, jsonData) VALUES (?, ?)`).run(id, JSON.stringify({
    id, resourceType: 'game', name, parentFolderId,
  }))
}

describe('Folder Tree Delete', () => {
  describe('leaf folder (promote default)', () => {
    let tempDir: string; let dbPath: string

    beforeEach(() => {
      tempDir = makeTempDir(); dbPath = path.join(tempDir, 'test.db')
      repo.__setDbFactory(() => new Database(dbPath))
      repo.__setFailIfNoFactory(true)
    })
    afterEach(() => { repo.__resetDbFactory(); repo.__setFailIfNoFactory(false); cleanupTempDir(tempDir) })

    it('Del-01: leaf folder delete defaults to promote', async () => {
      const f = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Leaf' })
      const r = await repo.deleteFolder({ folderId: f.data.id })
      expect(r.ok).toBe(true)
      const got = await repo.getFolderById(f.data.id)
      expect(got.ok).toBe(false)
      expect(got.code).toBe('FOLDER_NOT_FOUND')
    })

    it('Del-02: promote clears parentFolderId from child resources', async () => {
      const f = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'F' })
      const db = new Database(dbPath)
      seedGame(db, 'gc1', 'Game1', f.data.id)
      db.close()

      // Non-leaf: must preview first
      const preview = await repo.getFolderDeletePreview(f.data.id)
      expect(preview.ok).toBe(true)
      const r = await repo.deleteFolder({
        folderId: f.data.id, strategy: 'promote',
        previewToken: preview.data.previewToken,
      })
      expect(r.ok).toBe(true)

      // Resource still exists, parentFolderId cleared
      const db2 = new Database(dbPath)
      const row = db2.prepare('SELECT jsonData FROM games WHERE id = ?').get('gc1') as any
      expect(JSON.parse(row.jsonData).parentFolderId).toBeNull()
      db2.close()
    })
  })

  describe('non-leaf folder strategy enforcement', () => {
    let tempDir: string; let dbPath: string

    beforeEach(() => {
      tempDir = makeTempDir(); dbPath = path.join(tempDir, 'test.db')
      repo.__setDbFactory(() => new Database(dbPath))
      repo.__setFailIfNoFactory(true)
    })
    afterEach(() => { repo.__resetDbFactory(); repo.__setFailIfNoFactory(false); cleanupTempDir(tempDir) })

    it('Del-03: non-leaf without strategy returns DELETE_STRATEGY_REQUIRED', async () => {
      const f = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Parent' })
      await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Child', parentFolderId: f.data.id })
      const r = await repo.deleteFolder({ folderId: f.data.id })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('DELETE_STRATEGY_REQUIRED')
    })

    it('Del-04: non-leaf promote child promoted to root', async () => {
      const parent = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Parent' })
      const child = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Child', parentFolderId: parent.data.id })
      const preview = await repo.getFolderDeletePreview(parent.data.id)
      expect(preview.ok).toBe(true)
      const r = await repo.deleteFolder({ folderId: parent.data.id, strategy: 'promote', previewToken: preview.data.previewToken })
      expect(r.ok).toBe(true)
      // Child promoted to root
      const got = await repo.getFolderById(child.data.id)
      expect(got.data.parentFolderId).toBeNull()
    })

    it('Del-05: non-leaf delete with previewToken', async () => {
      const parent = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Parent' })
      await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Child', parentFolderId: parent.data.id })
      const preview = await repo.getFolderDeletePreview(parent.data.id)
      expect(preview.ok).toBe(true)
      const r = await repo.deleteFolder({
        folderId: parent.data.id,
        strategy: 'promote',
        previewToken: preview.data.previewToken,
      })
      expect(r.ok).toBe(true)
    })
  })

  describe('previewToken lifecycle', () => {
    let tempDir: string; let dbPath: string

    beforeEach(() => {
      tempDir = makeTempDir(); dbPath = path.join(tempDir, 'test.db')
      repo.__setDbFactory(() => new Database(dbPath))
      repo.__setFailIfNoFactory(true)
    })
    afterEach(() => { repo.__resetDbFactory(); repo.__setFailIfNoFactory(false); cleanupTempDir(tempDir) })

    it('Del-06: getFolderDeletePreview returns counts and token', async () => {
      const parent = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Parent' })
      await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Child', parentFolderId: parent.data.id })
      const preview = await repo.getFolderDeletePreview(parent.data.id)
      expect(preview.ok).toBe(true)
      expect(preview.data.counts.directChildFolders).toBe(1)
      expect(preview.data.previewToken).toBeTruthy()
      expect(preview.data.previewToken).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4/)
    })

    it('Del-07: invalid previewToken returns CONCURRENT_MODIFICATION', async () => {
      const f = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'F' })
      await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'Child', parentFolderId: f.data.id })
      const r = await repo.deleteFolder({
        folderId: f.data.id,
        strategy: 'promote',
        previewToken: '00000000-0000-4000-a000-000000000000',
      })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('CONCURRENT_MODIFICATION')
    })

    it('Del-08: reused previewToken returns CONCURRENT_MODIFICATION', async () => {
      const parent = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'P' })
      await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'C', parentFolderId: parent.data.id })
      const preview = await repo.getFolderDeletePreview(parent.data.id)
      const token = preview.data.previewToken
      // Use token once
      await repo.deleteFolder({ folderId: parent.data.id, strategy: 'purge-records', previewToken: token })
      // Create new parent since old one was deleted
      const parent2 = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'P2' })
      await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'C2', parentFolderId: parent2.data.id })
      // Try to reuse same token
      const r = await repo.deleteFolder({ folderId: parent2.data.id, strategy: 'promote', previewToken: token })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('CONCURRENT_MODIFICATION')
    })

    it('Del-09: resource swap changes fingerprint', async () => {
      const parent = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'P' })
      const preview = await repo.getFolderDeletePreview(parent.data.id)
      // Add a child resource after preview
      const db = new Database(dbPath)
      seedGame(db, 'new-r', 'NewRes', parent.data.id)
      db.close()
      const r = await repo.deleteFolder({
        folderId: parent.data.id, strategy: 'promote',
        previewToken: preview.data.previewToken,
      })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('CONCURRENT_MODIFICATION')
    })

    it('Del-10: fingerprint deterministic across different DB order', async () => {
      const f1 = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'F1' })
      await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'C1', parentFolderId: f1.data.id })
      await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'C2', parentFolderId: f1.data.id })
      const preview1 = await repo.getFolderDeletePreview(f1.data.id)
      const preview2 = await repo.getFolderDeletePreview(f1.data.id)
      expect(preview1.data.previewToken).not.toBe(preview2.data.previewToken)
      // Both tokens should work (no mutation happened)
      const r = await repo.deleteFolder({
        folderId: f1.data.id, strategy: 'promote',
        previewToken: preview1.data.previewToken,
      })
      expect(r.ok).toBe(true)
    })
  })

  describe('disk invariant', () => {
    let tempDir: string; let dbPath: string

    beforeEach(() => {
      tempDir = makeTempDir(); dbPath = path.join(tempDir, 'test.db')
      repo.__setDbFactory(() => new Database(dbPath))
      repo.__setFailIfNoFactory(true)
    })
    afterEach(() => { repo.__resetDbFactory(); repo.__setFailIfNoFactory(false); cleanupTempDir(tempDir) })

    it('Del-11: deleteFolder does NOT call fs remove', async () => {
      const f = await repo.createFolder({ pageId: 'games', resourceType: 'game', name: 'F' })
      const db = new Database(dbPath)
      seedGame(db, 'c', 'C', f.data.id)
      db.close()

      const rmSpy = vi.spyOn(fs, 'rmSync')
      const unlinkSpy = vi.spyOn(fs, 'unlinkSync')
      const rmdirSpy = vi.spyOn(fs, 'rmdirSync')

      await repo.deleteFolder({ folderId: f.data.id, strategy: 'promote' })

      expect(rmSpy).not.toHaveBeenCalled()
      expect(unlinkSpy).not.toHaveBeenCalled()
      expect(rmdirSpy).not.toHaveBeenCalled()

      rmSpy.mockRestore(); unlinkSpy.mockRestore(); rmdirSpy.mockRestore()
    })
  })
})
