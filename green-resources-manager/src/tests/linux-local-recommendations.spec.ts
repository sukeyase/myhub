// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import Database from 'better-sqlite3'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const { createAsyncAvailabilityResolver, createAvailabilityResolver } = require('../../electron/services/availability-resolver')
const { createStorageResolver } = require('../../electron/services/storage-resolver')
const { createRecommendationService } = require('../../electron/services/recommendation-service')
type AvailabilityEntity = { resourcePath?: string | null; storageBinding?: unknown }
type AvailabilityStatus = 'available' | 'missing' | 'drive-offline' | 'unknown'
type AvailabilityBatch = (entities: AvailabilityEntity[]) => Promise<Map<number, AvailabilityStatus>>

const RT = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']
function createRecDb() {
  const db = new Database(':memory:')
  for (const t of RT) db.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE resource_folders (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE media_groups (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL, displayName TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT NOT NULL REFERENCES media_groups(id) ON DELETE CASCADE, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'gallery', sortOrder INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE resource_tags (entityKind TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, tagDisplay TEXT NOT NULL, tagCanonical TEXT NOT NULL, PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical))`)
  db.exec(`CREATE TABLE resource_activity (id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL, pageId TEXT NOT NULL, action TEXT NOT NULL, occurredAt TEXT NOT NULL)`)
  return db
}


describe('Linux recommendations with real local filesystem and SQLite', () => {
  it.skipIf(process.platform !== 'linux').each(['resource', 'mediaGroup'])('includes readable paths and preserves malformed bindings for %s context', async contextKind => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-linux-recommendations-'))
    const db = createRecDb()
    try {
      const file = path.join(root, '漫画 #1 100%.cbz')
      fs.writeFileSync(file, 'synthetic')
      const rows = [
        { id: 'src', resourcePath: file },
        { id: 'local', resourcePath: file },
        { id: 'directory', resourcePath: root },
        { id: 'missing', resourcePath: path.join(root, 'missing') },
        { id: 'foreign', resourcePath: 'D:\\book.cbz' },
        { id: 'bound', resourcePath: file, storageBinding: { version: 1, stableId: 'windows-volume' } },
        { id: 'malformed', resourcePath: file, storageBinding: {} },
        ...[false, 0, ''].map((storageBinding, i) => ({ id: `falsy${i}`, resourcePath: file, storageBinding })),
        { id: 'website', resourcePath: 'https://example.com' },
      ]
      for (const row of rows) db.prepare('INSERT INTO games (id,jsonData) VALUES (?,?)').run(row.id, JSON.stringify({
        ...row, name: row.id, resourceType: 'game', tags: [], isFavorite: true, addedDate: '2026-01-01',
      }))
      for (const [i, storageBinding] of [false, 0, ''].entries()) {
        db.prepare('INSERT INTO resource_folders (id,pageId,resourceType,jsonData) VALUES (?,?,?,?)').run(`folder${i}`, 'games', 'game', JSON.stringify({ name: `folder${i}`, physicalFolderPath: root, storageBinding }))
      }
      if (contextKind === 'mediaGroup') {
        db.prepare("INSERT INTO media_groups (id,pageId,canonicalGroupKey,createdAt,updatedAt) VALUES ('group','games','group','2026-01-01','2026-01-01')").run()
        for (let i = 0; i < 3; i++) db.prepare("INSERT INTO media_group_members (id,groupId,resourceType,resourceId,addedAt,updatedAt) VALUES (?,'group','game',?,'2026-01-01','2026-01-01')").run(`member${i}`, `falsy${i}`)
      }
      const { listStorageVolumes } = createStorageResolver({ platform: 'linux' })
      const resolver: { resolveAvailabilityBatchAsync: AvailabilityBatch } = createAsyncAvailabilityResolver({ platform: 'linux', listVolumes: listStorageVolumes })
      const resolveSpy = vi.spyOn(resolver, 'resolveAvailabilityBatchAsync')
      const svc = createRecommendationService({ acquireDb: () => db, availabilityResolver: resolver })
      const result = await svc.query({ context: contextKind === 'resource' ? { kind: 'resource', resourceType: 'game', resourceId: 'src' } : { kind: 'mediaGroup', groupId: 'group', pageId: 'games' }, limit: 50 })
      expect(result.ok, JSON.stringify(result)).toBe(true)
      expect(result.data.hits.map((hit: any) => hit.entityKey).sort()).toEqual([
        'resource::games::directory', 'resource::games::local', ...(contextKind === 'mediaGroup' ? ['resource::games::src'] : []), 'resource::games::website',
      ])
      const bindings = resolveSpy.mock.calls[0][0].map(entity => entity.storageBinding)
      for (const binding of [false, 0, '']) expect(bindings.filter(value => value === binding)).toHaveLength(2)
      expect(result.data.hits.every((hit: any) => hit.availability === 'available')).toBe(true)
    } finally { if (db.open) db.close(); fs.rmSync(root, { recursive: true, force: true }) }
  })
})


it.skipIf(process.platform !== 'linux').each(['any', 'available'])('search preserves malformed resource/folder bindings with %s filter', async availability => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-linux-search-'))
  const db = createRecDb()
  try {
    const { createGlobalSearchService, ALLOWED_PAGE_IDS } = require('../../electron/services/global-search-service')
    for (const pid of ALLOWED_PAGE_IDS) db.exec(`CREATE TABLE "${pid.replace(/-/g, '_')}_page" (id TEXT PRIMARY KEY, resourceType TEXT, resourceId TEXT)`)
    db.exec('CREATE TABLE categories (id TEXT PRIMARY KEY); CREATE TABLE category_members (id TEXT PRIMARY KEY, categoryId TEXT, resourceType TEXT, resourceId TEXT)')
    for (const [i, storageBinding] of [null, false, 0, ''].entries()) {
      db.prepare('INSERT INTO games (id,jsonData) VALUES (?,?)').run(`resource${i}`, JSON.stringify({ name: `resource${i}`, resourceType: 'game', resourcePath: root, storageBinding }))
      db.prepare('INSERT INTO resource_folders (id,pageId,resourceType,jsonData) VALUES (?,?,?,?)').run(`folder${i}`, 'games', 'game', JSON.stringify({ name: `folder${i}`, physicalFolderPath: root, storageBinding }))
    }
    const { listStorageVolumes } = createStorageResolver({ platform: 'linux' })
    const resolver: { resolveAvailabilityBatch: AvailabilityBatch } = createAvailabilityResolver({ platform: 'linux', listVolumes: listStorageVolumes })
    const resolveSpy = vi.spyOn(resolver, 'resolveAvailabilityBatch')
    const service = createGlobalSearchService({ acquireDb: () => db, availabilityResolver: resolver })
    const result = await service.search({ availability })
    expect(result.error).toBeUndefined()
    const statuses = Object.fromEntries(result.hits.map((hit: any) => [hit.name, hit.availability]))
    const expected: Record<string, string> = { resource0: 'available', folder0: 'available' }
    if (availability === 'any') for (let i = 1; i < 4; i++) { expected[`resource${i}`] = 'unknown'; expected[`folder${i}`] = 'unknown' }
    expect(statuses).toEqual(expected)
    const bindings = resolveSpy.mock.calls[0][0].map(entity => entity.storageBinding)
    for (const binding of [false, 0, '']) expect(bindings.filter(value => value === binding)).toHaveLength(2)
  } finally { if (db.open) db.close(); fs.rmSync(root, { recursive: true, force: true }) }
})
