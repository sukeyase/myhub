/**
 * Direct repository regression coverage for folder-tree search.
 *
 * Normal search cases reach searchFolderTree with an injected :memory: SQLite
 * connection; invalid-input cases intentionally stop before acquisition. The
 * production SaveData database is never opened.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'

const repo = require('../../electron/database/resource-folder-repository')

type FolderSeed = {
  id: string
  name: string
  tags: string[]
  parentFolderId?: string | null
}

type ResourceSeed = {
  id: string
  name: string
  resourceType: string
  tags: string[]
  parentFolderId?: string | null
}

type SearchSeed = {
  folders?: FolderSeed[]
  resources?: ResourceSeed[]
}

describe('searchFolderTree repository contract', () => {
  let seed: SearchSeed
  let openedConnections: Array<{ open: boolean; close: () => void }> = []
  let factoryCalls = 0
  let factoryInitializationError: Error | null = null
  let factoryCleanupErrors: unknown[] = []
  let consoleErrorSpy: any

  beforeEach(() => {
    seed = {}
    openedConnections = []
    factoryCalls = 0
    factoryInitializationError = null
    factoryCleanupErrors = []
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    repo.__setFailIfNoFactory(true)
    repo.__setDbFactory(() => {
      factoryCalls += 1
      const db = new Database(':memory:')
      openedConnections.push(db)
      try {
        repo.ensureTable(db)
        db.exec(`
          CREATE TABLE games (
            id TEXT PRIMARY KEY,
            jsonData TEXT NOT NULL,
            timestamp TEXT,
            version TEXT
          )
        `)

        for (const folder of seed.folders ?? []) {
          db.prepare(`
            INSERT INTO resource_folders (id, pageId, resourceType, jsonData)
            VALUES (?, ?, ?, ?)
          `).run(
            folder.id,
            'games',
            'game',
            JSON.stringify({
              name: folder.name,
              tags: folder.tags,
              parentFolderId: folder.parentFolderId ?? null,
            }),
          )
        }

        for (const resource of seed.resources ?? []) {
          db.prepare('INSERT INTO games (id, jsonData) VALUES (?, ?)').run(
            resource.id,
            JSON.stringify({
              name: resource.name,
              resourceType: resource.resourceType,
              tags: resource.tags,
              parentFolderId: resource.parentFolderId ?? null,
            }),
          )
        }

        if (factoryInitializationError) throw factoryInitializationError
        return db
      } catch (error) {
        try {
          if (db.open) db.close()
        } catch (closeError) {
          factoryCleanupErrors.push(closeError)
        }
        throw error
      }
    })
  })

  afterEach(() => {
    let assertionError: unknown = null
    const cleanupErrors: unknown[] = [...factoryCleanupErrors]
    try {
      expect(openedConnections.every((db) => !db.open)).toBe(true)
    } catch (error) {
      assertionError = error
    }

    for (const db of openedConnections) {
      try {
        if (db.open) db.close()
      } catch (error) {
        cleanupErrors.push(error)
      }
    }
    try {
      consoleErrorSpy.mockRestore()
    } catch (error) {
      cleanupErrors.push(error)
    }
    try {
      repo.__resetDbFactory()
    } catch (error) {
      cleanupErrors.push(error)
    }
    try {
      repo.__setFailIfNoFactory(false)
    } catch (error) {
      cleanupErrors.push(error)
    }

    const errors = assertionError ? [assertionError, ...cleanupErrors] : cleanupErrors
    if (errors.length === 1) throw errors[0]
    if (errors.length > 1) {
      const combined = new Error('searchFolderTree test cleanup failed')
      combined.name = 'AggregateError'
      Object.defineProperty(combined, 'errors', {
        configurable: false,
        enumerable: true,
        value: errors,
        writable: false,
      })
      throw combined
    }
  })

  it('closes a factory-owned connection when initialization fails before repository ownership', async () => {
    const initializationError = new Error('controlled fixture initialization failure')
    factoryInitializationError = initializationError

    await expect(
      repo.searchFolderTree({ pageId: 'games', query: 'target' }),
    ).rejects.toBe(initializationError)
    expect(openedConnections).toHaveLength(1)
    expect(openedConnections[0].open).toBe(false)
  })

  it('returns folder hits and misses without converting candidate traversal into DATABASE_ERROR', async () => {
    seed = {
      folders: [
        { id: 'foldertarget', name: 'Target Folder', tags: [] },
        { id: 'folderother', name: 'Other Folder', tags: [] },
      ],
    }

    const hit = await repo.searchFolderTree({ pageId: 'games', query: 'target' })
    expect(hit.ok).toBe(true)
    expect(hit.data.matches).toHaveLength(1)
    expect(hit.data.matches[0]).toMatchObject({
      kind: 'folder',
      folder: { id: 'foldertarget', name: 'Target Folder' },
      ancestors: [],
    })

    const miss = await repo.searchFolderTree({ pageId: 'games', query: 'missing' })
    expect(miss).toEqual({
      ok: true,
      data: { matches: [], truncated: false, skippedInvalidRows: 0 },
    })
  })

  it('returns resource hits with canonical resource identity', async () => {
    seed = {
      resources: [
        { id: 'game-target', name: 'Target Game', resourceType: 'game', tags: [] },
      ],
    }

    const result = await repo.searchFolderTree({ pageId: 'games', query: 'target' })

    expect(result.ok).toBe(true)
    expect(result.data.matches).toHaveLength(1)
    expect(result.data.matches[0]).toMatchObject({
      kind: 'resource',
      resourceType: 'games',
      resourceId: 'game-target',
      resource: { name: 'Target Game', resourceType: 'game' },
      ancestors: [],
    })
  })

  it('returns a successful empty result for a valid query with no candidates', async () => {
    const result = await repo.searchFolderTree({ pageId: 'games', query: 'missing' })

    expect(result).toEqual({
      ok: true,
      data: { matches: [], truncated: false, skippedInvalidRows: 0 },
    })
    expect(factoryCalls).toBe(1)
    expect(openedConnections).toHaveLength(1)
    expect(openedConnections[0].open).toBe(false)
  })

  it('merges folder/resource and tag matches with relevance sorting and limit metadata', async () => {
    seed = {
      folders: [
        { id: 'folderprefix', name: 'Needle Folder', tags: [] },
        { id: 'foldertag', name: 'Unrelated Folder', tags: ['Needle'] },
      ],
      resources: [
        { id: 'gameexact', name: 'Needle', resourceType: 'game', tags: [] },
        { id: 'gameprefix', name: 'Needle Game', resourceType: 'game', tags: [] },
        { id: 'gametag', name: 'Other Game', resourceType: 'game', tags: ['Needle'] },
      ],
    }

    const result = await repo.searchFolderTree({ pageId: 'games', query: 'needle', limit: 4 })

    expect(result.ok).toBe(true)
    expect(result.data.truncated).toBe(true)
    expect(result.data.matches).toHaveLength(4)
    expect(result.data.matches.map((hit: any) => hit.resourceId ?? hit.folder.id)).toEqual([
      'gameexact',
      'folderprefix',
      'gameprefix',
      'foldertag',
    ])
    expect(result.data.matches[3]).toMatchObject({
      kind: 'folder',
      folder: { id: 'foldertag' },
    })
  })

  it('preserves NFC, trimming, case-insensitive, and Chinese tag matching', async () => {
    seed = {
      folders: [
        { id: 'foldereacute', name: 'e\u0301clair', tags: [] },
      ],
      resources: [
        { id: 'gamezh', name: '普通资源', resourceType: 'game', tags: ['中文标签'] },
      ],
    }

    const normalized = await repo.searchFolderTree({ pageId: 'games', query: ' ÉC ' })
    expect(normalized.ok).toBe(true)
    expect(normalized.data.matches.map((hit: any) => hit.folder?.id)).toEqual(['foldereacute'])

    const chineseTag = await repo.searchFolderTree({ pageId: 'games', query: '中文' })
    expect(chineseTag.ok).toBe(true)
    expect(chineseTag.data.matches[0]).toMatchObject({
      kind: 'resource',
      resourceId: 'gamezh',
      resourceType: 'games',
    })
  })

  it('rejects invalid page and query before acquiring a database connection', async () => {
    const invalidPage = await repo.searchFolderTree({ pageId: 'not-a-page', query: 'target' })
    const emptyQuery = await repo.searchFolderTree({ pageId: 'games', query: '   ' })

    expect(invalidPage).toEqual({ ok: false, code: 'INVALID_INPUT', message: 'pageId 无效' })
    expect(emptyQuery).toEqual({ ok: false, code: 'INVALID_INPUT', message: 'query 无效' })
    expect(factoryCalls).toBe(0)
  })
})
