/**
 * Tests for storage-binding-repository.js
 *
 * Uses better-sqlite3 :memory: database for fast, isolated tests.
 * Each test creates its own DB instance so tests don't interfere.
 */

import Database from 'better-sqlite3'
import { describe, it, expect } from 'vitest'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { createStorageBindingRepository, bindingFieldsEqual } = require('../../electron/database/storage-binding-repository')

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface StorageBinding {
  stableId: string
  relativePath: string
  identitySource: string
  entryKind: string
  createdAt?: string
  updatedAt?: string
}

function createTestDb(): Database.Database {
  const db = new Database(':memory:')
  db.pragma('journal_mode = WAL')
  db.exec(`
    CREATE TABLE IF NOT EXISTS audio (
      id TEXT PRIMARY KEY,
      jsonData TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1
    )
  `)
  return db
}

function insertTestResource(db: Database.Database, id: string, jsonData: Record<string, unknown>): void {
  db.prepare('INSERT INTO audio (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)').run(
    id,
    JSON.stringify(jsonData),
    new Date().toISOString(),
    1,
  )
}

function makeBinding(overrides: Partial<StorageBinding> = {}): StorageBinding {
  return {
    stableId: 'stable-1',
    relativePath: '/music/test.mp3',
    identitySource: 'manual',
    entryKind: 'file',
    ...overrides,
  }
}

/** A no-op acquireDb that holds a single shared :memory: db. */
function makeAcquireDb(db: Database.Database) {
  return () => ({ db, release: () => {} })
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('storage-binding-repository', () => {
  // 1. Successful update
  it('should successfully update storage binding and persist to DB', () => {
    const db = createTestDb()
    insertTestResource(db, 'audio-1', { title: 'Test Song' })
    const repo = createStorageBindingRepository({ acquireDb: makeAcquireDb(db) })

    const binding = makeBinding()
    const result = repo.updateResourceStorageBinding(
      { resourceId: 'audio-1', resourceType: 'audio' },
      undefined,
      binding,
    )

    expect(result.ok).toBe(true)
    expect(result.binding.stableId).toBe('stable-1')
    expect(result.binding.updatedAt).toBeDefined()

    // Verify persisted in DB
    const row = db.prepare('SELECT jsonData FROM audio WHERE id = ?').get('audio-1') as { jsonData: string }
    const data = JSON.parse(row.jsonData)
    expect(data.storageBinding.stableId).toBe('stable-1')
  })

  // 2. Illegal table name
  it('should return INVALID_RESOURCE_TYPE for an illegal table name', () => {
    const db = createTestDb()
    const repo = createStorageBindingRepository({ acquireDb: makeAcquireDb(db) })

    const result = repo.updateResourceStorageBinding(
      { resourceId: 'x', resourceType: 'hacked' },
      undefined,
      makeBinding(),
    )

    expect(result.ok).toBe(false)
    expect(result.code).toBe('INVALID_RESOURCE_TYPE')
    expect(result.message).toContain('hacked')
  })

  // 3. Resource not found
  it('should return RESOURCE_NOT_FOUND when the resource does not exist', () => {
    const db = createTestDb()
    const repo = createStorageBindingRepository({ acquireDb: makeAcquireDb(db) })

    const result = repo.updateResourceStorageBinding(
      { resourceId: 'non-existent', resourceType: 'audio' },
      undefined,
      makeBinding(),
    )

    expect(result.ok).toBe(false)
    expect(result.code).toBe('RESOURCE_NOT_FOUND')
  })

  // 4. expectedOldBinding mismatch
  it('should return STORAGE_BINDING_CONFLICT when expectedOldBinding does not match current', () => {
    const db = createTestDb()
    const bindingA = makeBinding({ stableId: 'a' })
    insertTestResource(db, 'audio-1', { title: 'Test', storageBinding: bindingA })
    const repo = createStorageBindingRepository({ acquireDb: makeAcquireDb(db) })

    const bindingB = makeBinding({ stableId: 'b' })
    const result = repo.updateResourceStorageBinding(
      { resourceId: 'audio-1', resourceType: 'audio' },
      bindingB, // expected = B, but actual stored binding is A
      makeBinding({ stableId: 'c' }),
    )

    expect(result.ok).toBe(false)
    expect(result.code).toBe('STORAGE_BINDING_CONFLICT')
  })

  // 5. Write failure triggers rollback
  it('should rollback on write failure and leave original data intact', () => {
    const db = createTestDb()
    const originalData = { title: 'Test Song', tags: ['pop'] }
    insertTestResource(db, 'audio-1', originalData)

    // Monkey-patch db.prepare so the UPDATE statement throws a coded error,
    // simulating a write failure inside the transaction.
    const originalPrepare = db.prepare.bind(db) as Database.Database['prepare']
    ;(db as unknown as Record<string, unknown>).prepare = (sql: string) => {
      if (typeof sql === 'string' && sql.toUpperCase().includes('UPDATE')) {
        throw { code: 'SIMULATED_WRITE_FAILURE', message: 'Simulated write failure' }
      }
      return originalPrepare(sql)
    }

    const repo = createStorageBindingRepository({ acquireDb: makeAcquireDb(db) })

    const result = repo.updateResourceStorageBinding(
      { resourceId: 'audio-1', resourceType: 'audio' },
      undefined,
      makeBinding(),
    )

    expect(result.ok).toBe(false)
    expect(result.code).toBe('SIMULATED_WRITE_FAILURE')

    // Verify the transaction rolled back — original data unchanged
    const row = originalPrepare('SELECT jsonData FROM audio WHERE id = ?').get('audio-1') as { jsonData: string }
    const data = JSON.parse(row.jsonData)
    expect(data.storageBinding).toBeUndefined()
    expect(data.title).toBe('Test Song')
    expect(data.tags).toEqual(['pop'])
  })

  // 6. Explicit persistence verification (read-back after successful update)
  it('should persist every binding field correctly to the database', () => {
    const db = createTestDb()
    insertTestResource(db, 'audio-1', { title: 'Song' })
    const repo = createStorageBindingRepository({ acquireDb: makeAcquireDb(db) })

    const binding = makeBinding({
      stableId: 'persist-test',
      relativePath: '/music/song.flac',
      identitySource: 'auto',
      entryKind: 'directory',
    })

    const result = repo.updateResourceStorageBinding(
      { resourceId: 'audio-1', resourceType: 'audio' },
      undefined,
      binding,
    )

    expect(result.ok).toBe(true)

    // Explicit read-back via a fresh SELECT
    const row = db.prepare('SELECT jsonData FROM audio WHERE id = ?').get('audio-1') as { jsonData: string }
    const stored = JSON.parse(row.jsonData)
    expect(stored.storageBinding.stableId).toBe('persist-test')
    expect(stored.storageBinding.relativePath).toBe('/music/song.flac')
    expect(stored.storageBinding.identitySource).toBe('auto')
    expect(stored.storageBinding.entryKind).toBe('directory')
    expect(stored.storageBinding.createdAt).toBeDefined()
    expect(stored.storageBinding.updatedAt).toBeDefined()
  })

  // 7. Other resources in same table are unaffected
  it('should not affect other resources in the same table', () => {
    const db = createTestDb()
    const originalBinding1 = makeBinding({ stableId: 'old-1', relativePath: '/a.mp3' })
    const originalBinding2 = makeBinding({ stableId: 'old-2', relativePath: '/b.mp3' })

    insertTestResource(db, 'audio-1', { title: 'Song 1', storageBinding: originalBinding1 })
    insertTestResource(db, 'audio-2', { title: 'Song 2', storageBinding: originalBinding2 })

    const repo = createStorageBindingRepository({ acquireDb: makeAcquireDb(db) })

    // Update only audio-1
    const result = repo.updateResourceStorageBinding(
      { resourceId: 'audio-1', resourceType: 'audio' },
      undefined,
      makeBinding({ stableId: 'new-1' }),
    )

    expect(result.ok).toBe(true)

    // audio-1 updated
    const row1 = db.prepare('SELECT jsonData FROM audio WHERE id = ?').get('audio-1') as { jsonData: string }
    expect(JSON.parse(row1.jsonData).storageBinding.stableId).toBe('new-1')

    // audio-2 untouched
    const row2 = db.prepare('SELECT jsonData FROM audio WHERE id = ?').get('audio-2') as { jsonData: string }
    const data2 = JSON.parse(row2.jsonData)
    expect(data2.storageBinding.stableId).toBe('old-2')
    expect(data2.storageBinding.relativePath).toBe('/b.mp3')
    expect(data2.title).toBe('Song 2')
  })

  // 8. createdAt from newBinding is used when provided
  it('should use createdAt from newBinding when newBinding has one', () => {
    const db = createTestDb()
    insertTestResource(db, 'audio-1', { title: 'Song' })
    const repo = createStorageBindingRepository({ acquireDb: makeAcquireDb(db) })

    const customDate = '2024-06-15T12:00:00.000Z'
    const binding = makeBinding({ createdAt: customDate })

    const result = repo.updateResourceStorageBinding(
      { resourceId: 'audio-1', resourceType: 'audio' },
      undefined,
      binding,
    )

    expect(result.ok).toBe(true)
    expect(result.binding.createdAt).toBe(customDate)

    // Verify in DB too
    const row = db.prepare('SELECT jsonData FROM audio WHERE id = ?').get('audio-1') as { jsonData: string }
    const stored = JSON.parse(row.jsonData)
    expect(stored.storageBinding.createdAt).toBe(customDate)
  })

  // 9. First bind with expectedOldBinding=null succeeds
  it('should allow first bind when expectedOldBinding is null and resource has no binding', () => {
    const db = createTestDb()
    insertTestResource(db, 'audio-1', { title: 'Song' }) // no storageBinding
    const repo = createStorageBindingRepository({ acquireDb: makeAcquireDb(db) })

    const result = repo.updateResourceStorageBinding(
      { resourceId: 'audio-1', resourceType: 'audio' },
      null, // expect no current binding
      makeBinding({ stableId: 'first-bind' }),
    )

    expect(result.ok).toBe(true)
    expect(result.binding.stableId).toBe('first-bind')
  })

  // 10. First bind with expectedOldBinding=null fails when binding already exists
  it('should reject first bind with expectedOldBinding=null when a binding already exists', () => {
    const db = createTestDb()
    insertTestResource(db, 'audio-1', {
      title: 'Song',
      storageBinding: makeBinding({ stableId: 'existing' }),
    })
    const repo = createStorageBindingRepository({ acquireDb: makeAcquireDb(db) })

    const result = repo.updateResourceStorageBinding(
      { resourceId: 'audio-1', resourceType: 'audio' },
      null, // expect no binding, but one already exists
      makeBinding({ stableId: 'attempted' }),
    )

    expect(result.ok).toBe(false)
    expect(result.code).toBe('STORAGE_BINDING_CONFLICT')
  })

  // 11. Two repository instances sharing same :memory: db — conflict detection
  it('should detect conflict when a second instance updates after the first already changed the binding', () => {
    const db = createTestDb()
    const bindingA = makeBinding({ stableId: 'a' })
    insertTestResource(db, 'audio-1', { title: 'Song', storageBinding: bindingA })

    // Two repos backed by the same :memory: db
    const repo1 = createStorageBindingRepository({ acquireDb: makeAcquireDb(db) })
    const repo2 = createStorageBindingRepository({ acquireDb: makeAcquireDb(db) })

    // Repo 1 succeeds — changes binding A → B
    const r1 = repo1.updateResourceStorageBinding(
      { resourceId: 'audio-1', resourceType: 'audio' },
      bindingA, // expectedOldBinding matches
      makeBinding({ stableId: 'b' }),
    )
    expect(r1.ok).toBe(true)

    // Repo 2 tries with the same expectedOldBinding = A, but current is now B
    const r2 = repo2.updateResourceStorageBinding(
      { resourceId: 'audio-1', resourceType: 'audio' },
      bindingA, // stale — no longer matches
      makeBinding({ stableId: 'c' }),
    )
    expect(r2.ok).toBe(false)
    expect(r2.code).toBe('STORAGE_BINDING_CONFLICT')
  })

  // 12. Connection lease: release() is called on error path (error inside transaction)
  it('should call release() when an error occurs inside the transaction', () => {
    const db = createTestDb()
    let releaseCalled = false
    const acquireDb = () => ({
      db,
      release: () => {
        releaseCalled = true
      },
    })
    const repo = createStorageBindingRepository({ acquireDb })

    // Resource not found → transaction throws RESOURCE_NOT_FOUND
    const result = repo.updateResourceStorageBinding(
      { resourceId: 'non-existent', resourceType: 'audio' },
      undefined,
      makeBinding(),
    )

    expect(result.ok).toBe(false)
    expect(result.code).toBe('RESOURCE_NOT_FOUND')
    expect(releaseCalled).toBe(true)
  })

  // 13. Connection lease: release() is called when error occurs before the transaction
  it('should call release() when an error occurs before the transaction (e.g. invalid type)', () => {
    const db = createTestDb()
    let releaseCalled = false
    const acquireDb = () => ({
      db,
      release: () => {
        releaseCalled = true
      },
    })
    const repo = createStorageBindingRepository({ acquireDb })

    // Invalid resource type → error before transaction starts
    const result = repo.updateResourceStorageBinding(
      { resourceId: 'x', resourceType: 'hacked' },
      undefined,
      makeBinding(),
    )

    expect(result.ok).toBe(false)
    expect(result.code).toBe('INVALID_RESOURCE_TYPE')
    expect(releaseCalled).toBe(true)
  })
})
