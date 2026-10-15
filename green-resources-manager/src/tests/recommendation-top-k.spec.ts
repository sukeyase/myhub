import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import Module from 'node:module'
import Database from 'better-sqlite3'
const { selectTopRanked } = require('../../electron/services/recommendation-top-k')
const candidate = require('../../electron/services/recommendation-service')
// Hermetic full-query oracle: execute this service with only its internal
// selector replaced by the previous stable full-sort operation. No production
// export or external frozen service fixture is needed.
const servicePath = require.resolve('../../electron/services/recommendation-service')
const baselineModule = new Module(servicePath, module)
baselineModule.filename = servicePath
baselineModule.paths = (Module as any)._nodeModulePaths(resolve(servicePath, '..'))
const originalRequire = baselineModule.require.bind(baselineModule)
baselineModule.require = ((id: string) => id === './recommendation-top-k'
  ? { selectTopRanked: (values: Iterable<any>, limit: number, comparator: (a: any, b: any) => number) => [...values].sort(comparator).slice(0, limit) }
  : originalRequire(id)) as typeof baselineModule.require
;(baselineModule as any)._compile(readFileSync(servicePath, 'utf8'), servicePath)
const baseline = baselineModule.exports as any
const ranks: Record<string, number> = { available: 0, 'drive-offline': 1 }
const compare = (a: any, b: any) => {
  const ra = ranks[a.availability] !== undefined ? ranks[a.availability] : 2
  const rb = ranks[b.availability] !== undefined ? ranks[b.availability] : 2
  if (ra !== rb) return ra - rb
  if (b.finalScore !== a.finalScore) return b.finalScore - a.finalScore
  return a.entityKey.localeCompare(b.entityKey)
}
function random(seed: number) { return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296 } }
function scored(items: any[]) {
  const counts = new Map()
  for (const c of items) counts.set(c.pageId, (counts.get(c.pageId) || 0) + 1)
  return items.map(c => ({ ...c, finalScore: Math.min(1, Math.max(0, c.baseScore - 0.05 * counts.get(c.pageId) / Math.max(items.length, 1))) }))
}
function check(items: any[], limit: number) {
  const values = scored(items)
  const original = values.slice()
  const expected = values.slice().sort(compare).slice(0, limit)
  const actual = selectTopRanked(values.values(), limit, compare)
  expect(actual).toEqual(expected)
  actual.forEach((v: any, i: number) => expect(v).toBe(expected[i]))
  expect(values).toEqual(original)
}
describe('bounded final ranking exact equivalence', () => {
  it('matches stable full sort over 2,000 deterministic randomized populations', () => {
    for (let seed = 1; seed <= 2000; seed++) {
      const rng = random(seed)
      const n = Math.floor(rng() * 400)
      const items = Array.from({ length: n }, (_, i) => ({ entityKey: `${['resource', 'folder', 'group'][i % 3]}::${Math.floor(rng() * 100)}::${i}`, availability: ['available', 'drive-offline', 'unknown', 'missing', 'unexpected'][Math.floor(rng() * 5)], pageId: ['games', 'audio', 'images'][Math.floor(rng() * 3)], baseScore: Math.floor(rng() * 21) / 20 }))
      check(items, seed % 3 === 0 ? 1 : seed % 3 === 1 ? 50 : 1 + Math.floor(rng() * 50))
    }
  })
  it('preserves Unicode collation ties at the selection boundary and heap replacements', () => {
    const keys = ['é', 'e\u0301', 'Å', 'A\u030a', 'ü', 'u\u0308']
    expect(keys[0].localeCompare(keys[1])).toBe(0)
    const items = Array.from({ length: 90 }, (_, i) => ({ entityKey: keys[i % keys.length], availability: 'available', pageId: 'games', baseScore: 0.5, insertion: i }))
    for (const limit of [1, 2, 3, 10, 49, 50]) { check(items, limit); check(items.slice().reverse(), limit) }
  })
  it('covers empty, fewer than limit, all tied, already ordered and reverse ordered inputs', () => {
    for (const n of [0, 1, 2, 49, 50, 51, 301]) {
      const items = Array.from({ length: n }, (_, i) => ({ entityKey: `key${i}`, availability: 'available', pageId: 'audio', baseScore: 0 }))
      for (const limit of [1, 50]) { check(items, limit); check(items.slice().reverse(), limit); check(items.map(c => ({ ...c, entityKey: 'same' })), limit) }
    }
  })
  it('keeps validation and default contracts at the existing service boundary', () => {
    for (const limit of [undefined, null, 1, 50, 0, -1, 51, 1.5, NaN, Infinity, '10', {}, []]) {
      expect(candidate.normalizeRecommendationInput({ context: { kind: 'home' }, limit })).toEqual(baseline.normalizeRecommendationInput({ context: { kind: 'home' }, limit }))
    }
  })
})
const tables = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']
function fixture(seed: number) {
  const db = new Database(':memory:')
  for (const t of tables) db.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT)`)
  db.exec(`CREATE TABLE resource_folders(id TEXT PRIMARY KEY,pageId TEXT,resourceType TEXT,jsonData TEXT);
    CREATE TABLE media_groups(id TEXT PRIMARY KEY,pageId TEXT,displayName TEXT,createdAt TEXT,updatedAt TEXT);
    CREATE TABLE media_group_members(groupId TEXT,resourceType TEXT,resourceId TEXT,role TEXT,sortOrder INTEGER);
    CREATE TABLE resource_tags(entityKind TEXT,resourceType TEXT,resourceId TEXT,tagDisplay TEXT,tagCanonical TEXT);
    CREATE TABLE resource_activity(id TEXT,resourceId TEXT,resourceType TEXT,pageId TEXT,action TEXT,occurredAt TEXT);`)
  const rng = random(seed)
  for (let i = 0; i < 90; i++) {
    const t = i % 4 === 0 ? 'audio' : 'games'
    const id = i === 1 ? 'é' : i === 2 ? 'e\u0301' : `r${i}`
    const tags = i < 12 || rng() > 0.3 ? ['constructor', 'rpg'] : ['other']
    db.prepare(`INSERT INTO "${t}" VALUES (?,?)`).run(id, JSON.stringify({ resourceType: t, name: id, tags, isFavorite: i % 3 === 0, createdAt: '2026-01-01', resourcePath: `/resource/${i}`, parentFolderId: i >= 1 && i <= 6 ? 'deep' : i < 12 ? 'parent' : null }))
    for (const tag of tags) db.prepare('INSERT INTO resource_tags VALUES (?,?,?,?,?)').run('resource', t, id, tag, tag)
  }
  for (const [id, parentFolderId] of [['parent', null], ['deep', 'parent']] as const) {
    db.prepare('INSERT INTO resource_folders VALUES (?,?,?,?)').run(id, 'games', 'games', JSON.stringify({ name: id, parentFolderId, tags: ['constructor', 'rpg'], createdAt: '2026-01-01' }))
    db.prepare('INSERT INTO resource_tags VALUES (?,?,?,?,?)').run('folder', 'games', id, 'RPG', 'rpg')
    db.prepare('INSERT INTO resource_tags VALUES (?,?,?,?,?)').run('folder', 'games', id, 'constructor', 'constructor')
  }
  // Inside the fixed NOW activity window: home interest must include constructor.
  db.prepare('INSERT INTO resource_activity VALUES (?,?,?,?,?,?)').run('activity-r3', 'r3', 'games', 'games', 'view', '2026-07-31T00:00:00Z')
  db.prepare('INSERT INTO media_groups VALUES (?,?,?,?,?)').run('g', 'games', 'Group', '2026-01-01', '2026-01-01')
  for (let i = 12; i < 29; i++) db.prepare('INSERT INTO media_group_members VALUES (?,?,?,?,?)').run('g', i % 4 === 0 ? 'audio' : 'games', `r${i}`, 'gallery', 29 - i)
  return db
}
async function query(service: any, seed: number, input: any) {
  const db = fixture(seed)
  let sqlCalls = 0, availabilityCalls = 0, availabilityItems = 0, ticks = 0
  const stages: any[] = []
  const prepare = db.prepare.bind(db)
  db.prepare = ((sql: string) => {
    const stmt = prepare(sql)
    return new Proxy(stmt, { get(target, prop) { if (prop === 'all' || prop === 'get') return (...args: any[]) => { sqlCalls++; return (target[prop] as any)(...args) }; const value = Reflect.get(target, prop); return typeof value === 'function' ? value.bind(target) : value } })
  }) as any
  const svc = service.createRecommendationService({ acquireDb: () => db, nowFn: () => Date.parse('2026-08-01'), stageProbe: { now: () => ++ticks, record: (x: any) => stages.push(x) }, availabilityResolver: { resolveAvailabilityBatchAsync: async (items: any[]) => { availabilityCalls++; availabilityItems += items.length; return new Map(items.map((item, i) => [i, +item.resourcePath.split('/').pop() % 17 === 0 ? 'missing' : +item.resourcePath.split('/').pop() % 13 === 0 ? 'unknown' : +item.resourcePath.split('/').pop() % 5 === 0 ? 'drive-offline' : 'available'])) } } })
  const result = await svc.query(input)
  if (db.open) db.close()
  return { result, sqlCalls, availabilityCalls, availabilityItems, ticks, stages }
}
describe('full query equivalence with grouping, collapse, shares and probe counts', () => {
  it('matches hermetic full-sort query for all contexts and limits across deterministic mixed fixtures', async () => {
    for (const seed of [1, 42, 20261015]) for (const context of [{ kind: 'home' }, { kind: 'resource', resourceType: 'games', resourceId: 'r3' }, { kind: 'folder', folderId: 'parent', pageId: 'games' }, { kind: 'mediaGroup', groupId: 'g', pageId: 'games' }]) for (const limit of [1, 10, 50]) {
      const input = { context, limit }
      expect(await query(candidate, seed, input)).toEqual(await query(baseline, seed, input))
    }
  })
  it('matches full-sort with constructor tags, ordinary/null-prototype valid penalties and zero/nonzero tag weights', async () => {
    // Invalid own penalty values are rejected at IPC. This checks that contract,
    // not a broadened direct-service validation policy or NaN ordering rule.
    const penalties = [{}, { rpg: 0.5 }, { other: 0.25 }, Object.create(null), Object.assign(Object.create(null), { rpg: 0.5 })]
    for (const tagPenalties of penalties) for (const tag of [0, 1]) for (const context of [{ kind: 'home' }, { kind: 'resource', resourceType: 'games', resourceId: 'r3' }, { kind: 'folder', folderId: 'parent', pageId: 'games' }, { kind: 'mediaGroup', groupId: 'g', pageId: 'games' }]) for (const limit of [1, 10, 50]) {
      const input = { context, limit, tagPenalties, weights: { tag, favorite: 1, activity: 0, freshness: 0 } }
      const actual = await query(candidate, 42, input)
      expect(actual).toEqual(await query(baseline, 42, input))
      expect(actual.result.ok).toBe(true)
      expect(actual.result.data.hits.every((hit: any) => Number.isFinite(hit.score))).toBe(true)
    }
  })
  it('actually exercises constructor overlap through nonempty home interest', async () => {
    const output = await query(candidate, 42, { context: { kind: 'home' }, limit: 50, tagPenalties: { rpg: 0.5 }, weights: { tag: 1, favorite: 0, activity: 0, freshness: 0 } })
    expect(output.result.ok).toBe(true)
    const constructorHits = output.result.data.hits.filter((hit: any) => hit.reasons.some((reason: any) => reason.matchedTagCanonicals?.includes('constructor')))
    expect(constructorHits.length).toBeGreaterThan(0)
    expect(constructorHits.some((hit: any) => hit.score > 0)).toBe(true)
    expect(output.result.data.hits.every((hit: any) => Number.isFinite(hit.score))).toBe(true)
  })
  it('actually exercises aggregated groups and collapsed folders before selecting', async () => {
    const output = await query(candidate, 42, { context: { kind: 'resource', resourceType: 'games', resourceId: 'r3' }, limit: 50 })
    expect(output.result.ok).toBe(true)
    expect(output.result.data.hits.some((h: any) => h.kind === 'mediaGroup')).toBe(true)
    expect(output.result.data.hits.some((h: any) => h.reasons.some((r: any) => r.code === 'folder-collapse'))).toBe(true)
    expect(output.availabilityItems).toBeGreaterThan(50)
    expect(output.stages.find(s => s.stage === 'query.finalRank').count).toBe(1)
  })
  it('rejects invalid limits before any SQL or availability work', async () => {
    for (const limit of [0, 51, -1, 1.5]) {
      const actual = await query(candidate, 1, { context: { kind: 'home' }, limit })
      expect(actual).toEqual(await query(baseline, 1, { context: { kind: 'home' }, limit }))
      expect(actual.result.ok).toBe(false)
      expect(actual.sqlCalls).toBe(0)
      expect(actual.availabilityCalls).toBe(0)
    }
  })
})
