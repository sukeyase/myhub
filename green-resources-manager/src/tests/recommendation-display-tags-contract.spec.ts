// Prepared outside APP; intended destination: src/tests/recommendation-display-tags-contract.spec.ts
// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { createRecommendationService, toPublicHit } = require('../../electron/services/recommendation-service')
const { createAsyncAvailabilityResolver } = require('../../electron/services/availability-resolver')
const { createStorageResolver } = require('../../electron/services/storage-resolver')
const RT = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']
const NOW = Date.parse('2026-08-01T00:00:00Z')
const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
function createRecDb(filename: string) {
  const db = new Database(filename)
  for (const t of RT) db.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE resource_folders (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE media_groups (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL, displayName TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT NOT NULL REFERENCES media_groups(id) ON DELETE CASCADE, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'gallery', sortOrder INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE resource_tags (entityKind TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, tagDisplay TEXT NOT NULL, tagCanonical TEXT NOT NULL, PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical))`)
  db.exec(`CREATE TABLE resource_activity (id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL, pageId TEXT NOT NULL, action TEXT NOT NULL, occurredAt TEXT NOT NULL)`)
  return db
}

type Seed = { id: string; jsonTags?: unknown[]; indexTags?: Array<[string, string]>; favorite?: boolean }
function fixture(seeds: Seed[], hasTagTable = true) {
  const root = mkdtempSync(join(tmpdir(), 'grm-display-tags-'))
  roots.push(root)
  const filename = join(root, 'fixture.db')
  const db = createRecDb(filename)
  try {
    if (!hasTagTable) db.exec('DROP TABLE resource_tags')
    for (const seed of seeds) {
      db.prepare('INSERT INTO games (id,jsonData) VALUES (?,?)').run(seed.id, JSON.stringify({
        resourceType: 'game', name: seed.id, tags: seed.jsonTags ?? [],
        isFavorite: seed.favorite ?? false, addedDate: '2026-01-01',
        resourcePath: `https://example.com/${seed.id}`, storageBinding: null,
      }))
      if (hasTagTable) for (const [canonical, display] of seed.indexTags ?? []) {
        db.prepare("INSERT INTO resource_tags VALUES ('resource','games',?,?,?)").run(seed.id, display, canonical)
      }
    }
  } finally { db.close() }
  const { listStorageVolumes } = createStorageResolver({ platform: 'linux' })
  const resolver = createAsyncAvailabilityResolver({ platform: 'linux', listVolumes: listStorageVolumes })
  const service = createRecommendationService({ acquireDb: () => new Database(filename), availabilityResolver: resolver, nowFn: () => NOW })
  return {
    async query(extra: Record<string, unknown> = {}) {
      const response = await service.query({ context: { kind: 'home' }, limit: 50, ...extra })
      expect(response.ok, JSON.stringify(response)).toBe(true)
      return response.data
    },
    persistedTags(id: string) {
      const read = new Database(filename, { readonly: true })
      try { return JSON.parse((read.prepare('SELECT jsonData FROM games WHERE id=?').get(id) as any).jsonData).tags }
      finally { read.close() }
    },
    indexedTags(id: string) {
      const read = new Database(filename, { readonly: true })
      try { return read.prepare('SELECT tagCanonical,tagDisplay FROM resource_tags WHERE resourceId=? ORDER BY tagCanonical').all(id) }
      finally { read.close() }
    },
  }
}

describe('recommendation public display tags', () => {
  it('uses authoritative index display values in canonical order, independently of JSON payload tags', async () => {
    const f = fixture([{ id: 'one', jsonTags: ['JSON-only', 'reversed'], indexTags: [['zeta', 'Z display'], ['alpha', 'A display']] }])
    const data = await f.query({ includeTags: ['alpha'] })
    expect(data.hits).toHaveLength(1)
    expect(data.hits[0].tags).toEqual(['A display', 'Z display'])
    expect(data.hits[0].resourcePayload.tags).toEqual(['JSON-only', 'reversed'])
    expect(f.persistedTags('one')).toEqual(['JSON-only', 'reversed'])
    expect(f.indexedTags('one')).toEqual([{ tagCanonical: 'alpha', tagDisplay: 'A display' }, { tagCanonical: 'zeta', tagDisplay: 'Z display' }])
  })

  it('returns empty display tags when the authoritative table has no entity rows', async () => {
    const f = fixture([{ id: 'empty', jsonTags: ['not-authoritative'] }])
    const data = await f.query()
    expect(data.hits).toHaveLength(1)
    expect(data.hits[0].tags).toEqual([])
    expect(data.hits[0].resourcePayload.tags).toEqual(['not-authoritative'])
  })

  it('preserves first raw display spelling, deduplication and canonical ordering when the tag table is absent', async () => {
    const raw = ['ZETA', ' Alpha ', 'alpha', 42, '']
    const f = fixture([{ id: 'fallback', jsonTags: raw }], false)
    const data = await f.query()
    expect(data.hits).toHaveLength(1)
    expect(data.hits[0].tags).toEqual([' Alpha ', 'ZETA'])
    expect(data.hits[0].resourcePayload.tags).toEqual(raw)
  })

  it('preserves favorite ranking, deterministic tie order and public tags across limits', async () => {
    const f = fixture([
      { id: 'b', indexTags: [['beta', 'B display']] },
      { id: 'a', indexTags: [['alpha', 'A display']] },
      { id: 'fav', favorite: true, indexTags: [['favorite', 'Favorite display']] },
    ])
    const weights = { tag: 0, favorite: 1, activity: 0, freshness: 0 }
    const all = await f.query({ weights })
    const limited = await f.query({ weights, limit: 2 })
    expect(all.hits.map((hit: any) => hit.resourceId)).toEqual(['fav', 'a', 'b'])
    expect(limited.hits).toEqual(all.hits.slice(0, 2))
    expect(limited.hits.map((hit: any) => hit.tags)).toEqual([['Favorite display'], ['A display']])
    expect(limited.hits[0].score).toBeGreaterThan(limited.hits[1].score)
  })

  it('isolates returned display arrays from other hits, payload tags, stored rows and subsequent queries', async () => {
    const f = fixture(['a', 'b'].map(id => ({ id, jsonTags: ['Payload tag'], indexTags: [['shared', 'Shared display']] as Array<[string, string]> })))
    const first = await f.query()
    const original = JSON.parse(JSON.stringify(first))
    expect(first.hits[0].tags).not.toBe(first.hits[1].tags)
    expect(first.hits[0].tags).not.toBe(first.hits[0].resourcePayload.tags)
    first.hits[0].tags[0] = 'changed'
    first.hits[0].tags.push('extra')
    expect(first.hits[1].tags).toEqual(['Shared display'])
    expect(first.hits[0].resourcePayload.tags).toEqual(['Payload tag'])
    first.hits[1].resourcePayload.tags.push('payload-only')
    expect(first.hits[1].tags).toEqual(['Shared display'])
    for (const id of ['a', 'b']) {
      expect(f.persistedTags(id)).toEqual(['Payload tag'])
      expect(f.indexedTags(id)).toEqual([{ tagCanonical: 'shared', tagDisplay: 'Shared display' }])
    }
    expect(await f.query()).toEqual(original)
  })

  it.each(['resource', 'folder', 'mediaGroup'])('keeps the direct public-hit helper compatible with supplied tags for %s', kind => {
    const tags = ['Explicit display']
    const candidate = { kind, entityKey: 'fixture', pageId: 'games', name: 'Fixture', tags, finalScore: 0.5, reasons: [], availability: 'available', resourceType: 'games', resourceId: 'one', folderId: 'folder', groupId: 'group' }
    const before = JSON.stringify(candidate)
    const hit = toPublicHit(candidate)
    expect(hit.tags).toBe(tags)
    expect(hit.tags).toEqual(['Explicit display'])
    expect(JSON.stringify(candidate)).toBe(before)
  })
})
