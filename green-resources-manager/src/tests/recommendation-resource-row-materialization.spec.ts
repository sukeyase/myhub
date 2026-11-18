import { describe, it, expect } from 'vitest'
import Database from 'better-sqlite3'
const { createRecommendationService } = require('../../electron/services/recommendation-service')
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

async function queryRows(includeInvalid: boolean) {
  const db = createRecDb()
  const payloads = [
    ['games', 'g1', { resourceType: 'game', name: 'Game', addedDate: '2026-01-01', resourcePath: 'D:\\game.exe', extra: { nested: ['kept'] } }],
    ['audio', 'a1', { resourceType: 'audio', name: 'Audio', resourcePath: 'D:\\audio.mp3' }],
    ['audio', 'a2', { resourceType: 'audioFolder', name: 'Audio folder', resourcePath: 'D:\\album' }],
  ] as const
  for (const [table, id, payload] of payloads) db.prepare(`INSERT INTO "${table}" (id,jsonData) VALUES (?,?)`).run(id, JSON.stringify(payload))
  if (includeInvalid) {
    const invalid = ['{broken', '', 'null', '42', 'true', '"string"', '[]', '[{"resourceType":"game"}]', '{}', '{"resourceType":7}', '{"resourceType":"unrecognized"}', '{"resourceType":"audio"}']
    for (let i = 0; i < invalid.length; i++) db.prepare('INSERT INTO games (id,jsonData) VALUES (?,?)').run(`invalid${i}`, invalid[i])
    db.prepare('INSERT INTO manga (id,jsonData) VALUES (?,?)').run('wrong-table', '{"resourceType":"game"}')
  }
  let availabilityCount = 0
  const svc = createRecommendationService({ acquireDb: () => db, nowFn: () => Date.parse('2026-08-01'), availabilityResolver: {
    resolveAvailabilityBatchAsync: async (entities: any[]) => { availabilityCount = entities.length; return new Map(entities.map((_, i) => [i, 'available'])) },
  } })
  const result = await svc.query({ context: { kind: 'home' }, limit: 50 })
  expect(db.open).toBe(false)
  expect(result.ok).toBe(true)
  expect(availabilityCount).toBe(3)
  return { result, payloads }
}

describe('recommendation resource row materialization', () => {
  it('preserves complete public output while rejecting malformed/non-object JSON and identity/table mismatches', async () => {
    const clean = await queryRows(false)
    const dirty = await queryRows(true)
    expect(dirty.result).toEqual(clean.result)
    const hits = clean.result.data.hits
    expect(hits).toHaveLength(3)
    expect(hits.map((hit: any) => hit.resourceType).sort()).toEqual(['audio', 'audioFolder', 'games'])
    for (const [, id, payload] of clean.payloads) {
      const hit = hits.find((h: any) => h.resourceId === id)
      expect(hit.resourcePayload).toEqual(payload)
      expect(hit.availability).toBe('available')
      expect(hit.reference.resourceId).toBe(id)
    }
  })
})
