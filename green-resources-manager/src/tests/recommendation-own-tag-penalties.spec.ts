import { afterEach, describe, it, expect, vi } from 'vitest'
import Database from 'better-sqlite3'
const { createRecommendationService, computeTagSimContext, computeTagSimHome } = require('../../electron/services/recommendation-service')
const { canonicalResourceIdentity } = require('../../electron/database/resource-identity')
const { syncEntityTagsTx } = require('../../electron/database/tag-index-repository')
const handlers = require('../../electron/ipc/recommendation-handlers')
const { validateTagPenalties } = handlers
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
import { makeTrustedSender } from './helpers/trusted-sender'
const closers: (() => void)[] = []
afterEach(() => {
  handlers.__unregisterForTests()
  handlers.__resetDbFactory()
  handlers.__setAvailabilityResolver(null)
  for (const close of closers.splice(0)) close()
})

const RT = ['games','manga','audio','novel','video','software','website','singleImage','other','videoFolder']
const NOW = Date.parse('2026-08-01T00:00:00Z')

function createRecDb() {
  const db = new Database(':memory:')
  closers.push(db.close.bind(db))
  for (const t of RT) db.exec(`CREATE TABLE "${t}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE resource_folders (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  db.exec(`CREATE TABLE media_groups (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL, displayName TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT NOT NULL REFERENCES media_groups(id) ON DELETE CASCADE, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'gallery', sortOrder INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`)
  db.exec(`CREATE TABLE resource_tags (entityKind TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, tagDisplay TEXT NOT NULL, tagCanonical TEXT NOT NULL, PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical))`)
  db.exec(`CREATE TABLE resource_activity (id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL, pageId TEXT NOT NULL, action TEXT NOT NULL, occurredAt TEXT NOT NULL)`)
  return db
}

function seedResource(db, table, id, resourceType, overrides: Record<string, unknown> = {}) {
  const obj: Record<string, unknown> = { resourceType, name: overrides.name || `res-${id}`, description: '', tags: overrides.tags || [], isFavorite: false, addedDate: '2026-01-01', ...overrides }
  db.prepare(`INSERT INTO "${table}" (id,jsonData,timestamp,version) VALUES (?,?,?,?)`).run(id, JSON.stringify(obj), new Date().toISOString(), 1)
  if (overrides.tags !== undefined) {
    syncEntityTagsTx(db, { entityKind: 'resource', resourceType: canonicalResourceIdentity(resourceType), resourceId: id, tags: obj.tags })
  }
}

function seedActivity(db, id, resourceType, resourceId, occurredAt) {
  db.prepare(`INSERT INTO resource_activity (id,resourceId,resourceType,pageId,action,occurredAt) VALUES (?,?,?,?,?,?)`).run(id, resourceId, resourceType, 'games', 'view', occurredAt)
}

function makeResolver(statusFn: ((e: any) => string) | string = 'available') {
  return {
    resolveAvailabilityBatchAsync: vi.fn(async (entities: any[]) => {
      const m = new Map()
      entities.forEach((e, i) => m.set(i, typeof statusFn === 'function' ? statusFn(e) : statusFn))
      return m
    }),
  }
}

function makeService(db, resolver?: any, nowFn: () => number = () => NOW) {
  // 服务每次 query 后 finally 关闭连接；测试共享同一连接，垫片 close 保持可用
  const shim = db as any
  if (shim.__shimmed !== true) {
    shim.__shimmed = true
    shim.close = () => {}
  }
  return createRecommendationService({ acquireDb: () => shim, availabilityResolver: resolver ?? makeResolver(), nowFn })
}

async function queryAll(db, ctx, opts: Record<string, unknown> = {}, resolver?: any) {
  const svc = makeService(db, resolver)
  const r = await svc.query({ context: ctx, limit: 50, ...opts })
  if (!r.ok) throw new Error(`query failed: ${r.code}`)
  return r.data
}


describe('tag penalty dictionaries use own entries only', () => {
  for (const mode of ['context', 'home']) {
    const similarity = (penalties: any) => mode === 'context'
      ? computeTagSimContext(new Set(['constructor']), new Set(['constructor']), penalties)
      : computeTagSimHome(new Map([['constructor', 1]]), 1, new Set(['constructor']), penalties)

    it(`${mode}: an unrelated ordinary-object penalty must not inherit constructor`, () => {
      expect(similarity({ rpg: 0.5 })).toBe(1)
      expect(similarity({})).toBe(1)
      expect(similarity(Object.assign(Object.create(null), { rpg: 0.5 }))).toBe(1)
    })

    it(`${mode}: inherited numeric penalties are ignored; own constructor penalties apply`, () => {
      expect(similarity(Object.create({ constructor: 0.8 }))).toBe(1)
      expect(similarity({ constructor: 0.5 })).toBe(0.5)
      expect(similarity(Object.assign(Object.create(null), { constructor: 0.5 }))).toBe(0.5)
    })

    for (const tagWeight of [0, 1]) {
      it(`${mode}: service scores and ordering stay finite with tag weight ${tagWeight}`, async () => {
        const db = createRecDb()
        seedResource(db, 'games', 'src', 'game', { tags: ['constructor'] })
        seedActivity(db, 'activity', 'game', 'src', '2026-07-31T00:00:00Z')
        seedResource(db, 'games', 'a-low', 'game', { tags: ['constructor'] })
        seedResource(db, 'games', 'z-high', 'game', { tags: ['constructor'], isFavorite: true })
        const context = mode === 'context'
          ? { kind: 'resource', resourceType: 'game', resourceId: 'src' }
          : { kind: 'home' }
        const opts = { weights: { tag: tagWeight, favorite: 1, activity: 0, freshness: 0 } }
        const baseline = await queryAll(db, context, opts)
        const result = await queryAll(db, context, { ...opts, tagPenalties: { rpg: 0.5 } })
        expect(result.hits.every((hit: any) => Number.isFinite(hit.score))).toBe(true)
        expect(result.hits).toEqual(baseline.hits)
        expect(result.hits[0].entityKey).toBe('resource::games::z-high')
      })
    }

    it(`${mode}: IPC preserves finite ranking for ordinary renderer penalty objects`, async () => {
      const db = createRecDb()
      db.exec('CREATE TABLE settings (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
      seedResource(db, 'games', 'src', 'game', { tags: ['constructor'] })
      seedActivity(db, 'activity', 'game', 'src', new Date().toISOString())
      seedResource(db, 'games', 'a-low', 'game', { tags: ['constructor'] })
      seedResource(db, 'games', 'z-high', 'game', { tags: ['constructor'], isFavorite: true })
      db.close = () => {}
      handlers.__setDbFactory(() => db)
      handlers.__setAvailabilityResolver(makeResolver())
      configureSenderValidation({ isDev: true })
      const registered: Record<string, Function> = {}
      handlers.registerRecommendationIpcHandlers({ handle: (name: string, fn: Function) => { registered[name] = fn } })
      const result = await registered['recommend-query']({
        sender: makeTrustedSender({ id: 1 }),
        senderFrame: { parent: null, url: 'http://localhost:5173/' },
      }, {
        context: mode === 'context' ? { kind: 'resource', resourceType: 'game', resourceId: 'src' } : { kind: 'home' },
        tagPenalties: { rpg: 0.5 },
        weights: { tag: 0, favorite: 1, activity: 0, freshness: 0 },
      })
      expect(result.ok).toBe(true)
      expect(result.data.hits.every((hit: any) => Number.isFinite(hit.score))).toBe(true)
      expect(result.data.hits[0].entityKey).toBe('resource::games::z-high')
    })

    it(`${mode}: direct service honors an explicit own constructor penalty`, async () => {
      const db = createRecDb()
      seedResource(db, 'games', 'src', 'game', { tags: ['constructor'] })
      seedActivity(db, 'activity', 'game', 'src', '2026-07-31T00:00:00Z')
      seedResource(db, 'games', 'candidate', 'game', { tags: ['constructor'] })
      const context = mode === 'context'
        ? { kind: 'resource', resourceType: 'game', resourceId: 'src' }
        : { kind: 'home' }
      const opts = { weights: { tag: 1, favorite: 0, activity: 0, freshness: 0 } }
      const baseline = await queryAll(db, context, opts)
      const result = await queryAll(db, context, { ...opts, tagPenalties: { constructor: 0.5 } })
      const score = (data: any) => data.hits.find((hit: any) => hit.entityKey === 'resource::games::candidate').score
      expect(score(baseline) - score(result)).toBeCloseTo(0.5, 10)
    })
  }

  it('IPC keeps its existing own-key and invalid-value rejection policy', () => {
    for (const value of [NaN, Infinity, -0.01, 1, undefined, null, '0.5']) {
      expect(validateTagPenalties({ rpg: value }).ok).toBe(false)
    }
    expect(validateTagPenalties({ constructor: 0.5 }).ok).toBe(false)
    expect(validateTagPenalties({ rpg: 0.5 }).ok).toBe(true)
  })
})
