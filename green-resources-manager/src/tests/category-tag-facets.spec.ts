/**
 * Category Tag facet repository contract.
 * Every database used here is an owned :memory: fixture; production SaveData is never opened.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import Database from 'better-sqlite3'
import { createTempDir, type TempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const { runMigrations } = require('../../electron/database/migrations/migration-runner')
const repo = require('../../electron/database/category-repository')

const migrations = [
  require('../../electron/database/migrations/migrations/001-initial-baseline'),
  require('../../electron/database/migrations/migrations/002-resource-activity'),
  require('../../electron/database/migrations/migrations/003-resource-folders'),
  require('../../electron/database/migrations/migrations/004-category-registry'),
  require('../../electron/database/migrations/migrations/005-folder-parent-index'),
  require('../../electron/database/migrations/migrations/006-media-groups'),
  require('../../electron/database/migrations/migrations/007-tag-search-index'),
  require('../../electron/database/migrations/migrations/008-category-parent-hierarchy'),
]

const CUSTOM_ID = 'custom-1760000000000-abcdef12'

let tmp: TempDir
let memoryDb: any
let sqlTrace: string[]

beforeEach(async () => {
  tmp = createTempDir()
  memoryDb = new Database(':memory:')
  const migrated = await runMigrations(memoryDb, {
    migrations,
    backupDir: tmp.mkdir('backups'),
  })
  expect(migrated.ok).toBe(true)
  sqlTrace = []

  // Repository closes its acquired connection after each call. Keep this one owned
  // in-memory database open until afterEach while tracing only production queries.
  const adapter = {
    get open() { return memoryDb.open },
    prepare(sql: string) {
      sqlTrace.push(sql)
      return memoryDb.prepare(sql)
    },
    close() {},
  }
  repo.__setDbFactory(() => adapter)
})

afterEach(() => {
  repo.__resetDbFactory()
  if (memoryDb?.open) memoryDb.close()
  const tmpPath = tmp.path
  tmp.cleanup()
  expect(fs.existsSync(tmpPath), `测试临时目录泄漏：${tmpPath}`).toBe(false)
})

function ensurePageTable(pageId: string) {
  const table = `${pageId.replace(/-/g, '_')}_page`
  memoryDb.exec(`CREATE TABLE IF NOT EXISTS "${table}" (
    id TEXT PRIMARY KEY,
    resourceType TEXT NOT NULL,
    resourceId TEXT NOT NULL
  )`)
  return table
}

function insertResource(table: string, id: string, resourceType: string) {
  memoryDb.prepare(
    `INSERT INTO "${table}" (id, jsonData, timestamp, version) VALUES (?, ?, NULL, NULL)`
  ).run(id, JSON.stringify({ id, resourceType, tags: [] }))
}

function insertPageMember(pageId: string, rowId: string, resourceType: string, resourceId: string) {
  const table = ensurePageTable(pageId)
  memoryDb.prepare(
    `INSERT INTO "${table}" (id, resourceType, resourceId) VALUES (?, ?, ?)`
  ).run(rowId, resourceType, resourceId)
}

function insertTag(entityKind: string, resourceType: string, resourceId: string, display: string, canonical: string) {
  memoryDb.prepare(`
    INSERT OR IGNORE INTO resource_tags
      (entityKind, resourceType, resourceId, tagDisplay, tagCanonical)
    VALUES (?, ?, ?, ?, ?)
  `).run(entityKind, resourceType, resourceId, display, canonical)
}

function insertCustomCategory() {
  const now = '2026-09-28T00:00:00.000Z'
  memoryDb.prepare(`
    INSERT INTO categories
      (id, kind, displayName, nameKey, icon, color, description, allowedResourceTypes,
       sortOrder, isHidden, version, createdAt, updatedAt, parentId)
    VALUES (?, 'custom', ?, ?, '', '', '', '[]', 50, 0, 1, ?, ?, NULL)
  `).run(CUSTOM_ID, 'Facets', 'facets', now, now)
}

describe('categoryTagFacets: trusted system page membership', () => {
  it('aggregates legal resource identities and folders once, merges canonical case, and excludes out-of-scope types', () => {
    insertResource('audio', 'audio-leaf', 'audio')
    insertResource('audio', 'audio-container', 'audioFolder')
    insertResource('video', 'wrong-type', 'video')
    insertPageMember('audio', 'page-audio-leaf', 'audio', 'audio-leaf')
    insertPageMember('audio', 'page-audio-leaf-duplicate', 'audio', 'audio-leaf')
    insertPageMember('audio', 'page-audio-container', 'audioFolder', 'audio-container')
    // Deliberately malformed page index identity: trusted system type mapping excludes it.
    insertPageMember('audio', 'page-out-of-scope', 'video', 'wrong-type')
    insertPageMember('audio', 'page-orphan', 'audio', 'orphan-index')
    memoryDb.prepare(`INSERT INTO resource_folders
      (id, pageId, resourceType, jsonData, timestamp, version)
      VALUES (?, ?, ?, ?, NULL, NULL)`)
      .run('audio-folder', 'audio', 'audio', JSON.stringify({ id: 'audio-folder', tags: [] }))

    insertTag('resource', 'audio', 'audio-leaf', 'Shared', 'shared')
    // Same entity + same canonical value is one index row; case variants on other
    // resource identities merge into the same facet and count each identity once.
    insertTag('resource', 'audio', 'audio-leaf', 'SHARED', 'shared')
    insertTag('resource', 'audioFolder', 'audio-container', 'shared', 'shared')
    insertTag('resource', 'video', 'wrong-type', 'shared', 'shared')
    insertTag('resource', 'audio', 'orphan-index', 'shared', 'shared')
    insertTag('folder', 'audio', 'audio-folder', 'Shared', 'shared')
    sqlTrace.length = 0

    const result = repo.categoryTagFacets({ categoryId: 'audio' })

    expect(result).toEqual({
      ok: true,
      data: {
        categoryId: 'audio',
        facets: [{ tagCanonical: 'shared', tagDisplay: 'Shared', count: 3 }],
      },
    })
    expect(sqlTrace.length).toBeGreaterThan(0)
    expect(sqlTrace.join('\n')).not.toMatch(/jsonData|\b(?:INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\b/i)
  })
})

describe('categoryTagFacets: custom direct membership', () => {
  it('counts only current direct category_members identities', () => {
    insertCustomCategory()
    for (const id of ['member-a', 'member-b', 'not-a-member']) insertResource('games', id, 'game')
    memoryDb.prepare(`INSERT INTO category_members
      (categoryId, resourceType, resourceId, addedAt) VALUES (?, 'games', ?, ?)`)
      .run(CUSTOM_ID, 'member-a', '2026-09-28T00:00:00.000Z')
    memoryDb.prepare(`INSERT INTO category_members
      (categoryId, resourceType, resourceId, addedAt) VALUES (?, 'games', ?, ?)`)
      .run(CUSTOM_ID, 'member-b', '2026-09-28T00:00:00.000Z')
    memoryDb.prepare(`INSERT INTO category_members
      (categoryId, resourceType, resourceId, addedAt) VALUES (?, 'games', ?, ?)`)
      .run(CUSTOM_ID, 'orphan-member', '2026-09-28T00:00:00.000Z')
    for (const id of ['member-a', 'member-b', 'not-a-member', 'orphan-member']) {
      insertTag('resource', 'games', id, 'Useful', 'useful')
    }

    const result = repo.categoryTagFacets({ categoryId: CUSTOM_ID })
    expect(result).toEqual({
      ok: true,
      data: {
        categoryId: CUSTOM_ID,
        facets: [{ tagCanonical: 'useful', tagDisplay: 'Useful', count: 2 }],
      },
    })
  })
})

describe('categoryTagFacets: input and index readiness', () => {
  it('rejects malformed and unknown category IDs distinctly', () => {
    sqlTrace.length = 0
    expect(repo.categoryTagFacets({ categoryId: 'games_page' }).code).toBe('INVALID_INPUT')
    expect(sqlTrace).toEqual([])

    const missing = repo.categoryTagFacets({ categoryId: 'custom-1700000000000-abcdef12' })
    expect(missing.ok).toBe(false)
    expect(missing.code).toBe('CATEGORY_NOT_FOUND')
  })

  it('fails closed when the Tag index revision is absent instead of returning empty facets', () => {
    memoryDb.prepare('DELETE FROM search_index_state WHERE key = ?').run('tag_index_revision')
    sqlTrace.length = 0

    const result = repo.categoryTagFacets({ categoryId: 'games' })

    expect(result.ok).toBe(false)
    expect(result.code).toBe('DATABASE_ERROR')
    expect(sqlTrace.join('\n')).not.toMatch(/FROM resource_tags AS tags/i)
  })

  it('fails closed when the Tag index table is absent instead of returning empty facets', () => {
    memoryDb.exec('DROP TABLE resource_tags')
    sqlTrace.length = 0

    const result = repo.categoryTagFacets({ categoryId: 'games' })

    expect(result.ok).toBe(false)
    expect(result.code).toBe('DATABASE_ERROR')
    expect(sqlTrace.join('\n')).not.toMatch(/FROM resource_tags AS tags/i)
  })
})
