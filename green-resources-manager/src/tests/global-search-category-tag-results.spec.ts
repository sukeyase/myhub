/**
 * Category + positive Tag result path. All database state is an owned :memory: fixture.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'

const { createGlobalSearchService, ALLOWED_PAGE_IDS, filterByCategories } = require('../../electron/services/global-search-service')
const { validateCategoryId } = require('../../electron/database/category-ids')
const { RESOURCE_TABLES } = require('../../electron/database/resource-table-map')
const { canonicalResourceIdentity, identityToTableName } = require('../../electron/database/resource-identity')
const { canonicalizeTag } = require('../../electron/utils/tag-normalization')
const migration007 = require('../../electron/database/migrations/migrations/007-tag-search-index')

const CUSTOM_ID = 'custom-1700000000000-abcdef12'
const INVALID_CUSTOM_ID = 'custom-categoryresults'
let db: any
let trace: { prepared: Array<{ sql: string; params: unknown[] }>; executed: Array<{ sql: string; params: unknown[]; method: string }> }
let service: any

function createDb() {
  const memoryDb = new Database(':memory:')
  for (const table of RESOURCE_TABLES) {
    memoryDb.exec(`CREATE TABLE "${table}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  }
  memoryDb.exec(`CREATE TABLE resource_folders (
    id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL,
    jsonData TEXT NOT NULL, timestamp TEXT, version TEXT
  )`)
  memoryDb.exec(`CREATE TABLE media_groups (
    id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL,
    displayName TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
  )`)
  memoryDb.exec(`CREATE TABLE media_group_members (
    id TEXT PRIMARY KEY, groupId TEXT NOT NULL, resourceType TEXT NOT NULL,
    resourceId TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'gallery',
    sortOrder INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL
  )`)
  memoryDb.exec('CREATE TABLE categories (id TEXT PRIMARY KEY, kind TEXT NOT NULL)')
  memoryDb.exec(`CREATE TABLE category_members (
    categoryId TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL,
    PRIMARY KEY(categoryId, resourceType, resourceId)
  )`)
  for (const pageId of ALLOWED_PAGE_IDS) {
    const table = `${pageId.replace(/-/g, '_')}_page`
    memoryDb.exec(`CREATE TABLE "${table}" (id TEXT PRIMARY KEY, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL)`)
    memoryDb.exec(`CREATE INDEX "idx_${table}_resource" ON "${table}"(resourceId, resourceType)`)
    memoryDb.prepare('INSERT INTO categories (id, kind) VALUES (?, ?)').run(pageId, 'system')
  }
  migration007.up(memoryDb)
  return memoryDb
}

function makeTraceAdapter(memoryDb: any) {
  return {
    get open() { return memoryDb.open },
    prepare(sql: string) {
      trace.prepared.push({ sql, params: [] })
      const statement = memoryDb.prepare(sql)
      const record = (method: string, params: unknown[]) => {
        trace.executed.push({ sql, params, method })
      }
      return {
        raw(...args: unknown[]) { statement.raw(...args); return this },
        all: (...params: unknown[]) => { record('all', params); return statement.all(...params) },
        get: (...params: unknown[]) => { record('get', params); return statement.get(...params) },
        run: (...params: unknown[]) => { record('run', params); return statement.run(...params) },
      }
    },
    close() {},
  }
}

function insertTag(entityKind: 'resource' | 'folder', resourceType: string, resourceId: string, tag: string) {
  const entry = canonicalizeTag(tag)
  if (!entry) throw new Error(`Invalid test tag: ${tag}`)
  db.prepare(`INSERT OR IGNORE INTO resource_tags
    (entityKind, resourceType, resourceId, tagDisplay, tagCanonical) VALUES (?, ?, ?, ?, ?)`)
    .run(entityKind, resourceType, resourceId, entry.tagDisplay, entry.tagCanonical)
}

function seedResource(resourceId: string, resourceType: string, tags: string[] = [], extra: Record<string, unknown> = {}) {
  const identity = canonicalResourceIdentity(resourceType)
  const table = identityToTableName(identity)
  const payload = {
    id: resourceId, resourceType, name: resourceId, description: '', tags,
    isFavorite: false, addedDate: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-02T00:00:00.000Z',
    ...extra,
  }
  db.prepare(`INSERT INTO "${table}" (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)`)
    .run(resourceId, JSON.stringify(payload), payload.addedDate, 1)
  for (const tag of tags) insertTag('resource', identity, resourceId, tag)
  return payload
}

function seedFolder(folderId: string, pageId: string, resourceType: string, tags: string[] = [], extra: Record<string, unknown> = {}) {
  const payload = { id: folderId, resourceType, name: folderId, description: '', tags, createdAt: '2026-09-01T00:00:00.000Z', ...extra }
  db.prepare('INSERT INTO resource_folders (id, pageId, resourceType, jsonData, timestamp, version) VALUES (?, ?, ?, ?, ?, ?)')
    .run(folderId, pageId, resourceType, JSON.stringify(payload), payload.createdAt, 1)
  const identity = canonicalResourceIdentity(resourceType)
  for (const tag of tags) insertTag('folder', identity, folderId, tag)
}

function seedPage(pageId: string, resourceType: string, resourceId: string, rowId = `${pageId}-${resourceId}`) {
  const table = `${pageId.replace(/-/g, '_')}_page`
  db.prepare(`INSERT INTO "${table}" (id, resourceType, resourceId) VALUES (?, ?, ?)`)
    .run(rowId, resourceType, resourceId)
}

function seedCustomCategory(id = CUSTOM_ID) {
  db.prepare('INSERT INTO categories (id, kind) VALUES (?, ?)').run(id, 'custom')
}

function addCustomMember(categoryId: string, resourceType: string, resourceId: string) {
  db.prepare('INSERT INTO category_members (categoryId, resourceType, resourceId) VALUES (?, ?, ?)')
    .run(categoryId, resourceType, resourceId)
}

function seedGroup(groupId: string, pageId: string, members: Array<{ id: string; type: string; role?: string }>) {
  const now = '2026-09-05T00:00:00.000Z'
  db.prepare(`INSERT INTO media_groups (id, pageId, canonicalGroupKey, displayName, version, createdAt, updatedAt)
    VALUES (?, ?, ?, ?, 1, ?, ?)`)
    .run(groupId, pageId, `key-${groupId}`, groupId, now, now)
  members.forEach((member, index) => {
    db.prepare(`INSERT INTO media_group_members
      (id, groupId, resourceType, resourceId, role, sortOrder, addedAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(`${groupId}-member-${index}`, groupId, member.type, member.id, member.role || 'gallery', index, now, now)
  })
}

function clearTrace() {
  trace.prepared.length = 0
  trace.executed.length = 0
}

function expectBoundedReadOnlyTrace() {
  const jsonReads = trace.executed.filter((entry) => /jsonData/i.test(entry.sql) && /FROM\s+(?:"(?:games|manga|audio|novel|video|software|website|singleImage|other|videoFolder)"|resource_folders)/i.test(entry.sql))
  expect(jsonReads.length).toBeGreaterThan(0)
  expect(jsonReads.every((entry) => /\bWHERE\b[\s\S]*\bid\s*(?:=|IN\s*\()/i.test(entry.sql))).toBe(true)

  const tagReads = trace.executed.filter((entry) => /FROM\s+resource_tags\b/i.test(entry.sql))
  expect(tagReads.length).toBeGreaterThan(0)
  expect(tagReads.every((entry) => /\bWHERE\b/i.test(entry.sql))).toBe(true)
  expect(tagReads.some((entry) => /tagCanonical\s+IN\s*\(/i.test(entry.sql))).toBe(true)
  expect(tagReads.some((entry) => /entityKind\s*=\s*\?\s+AND\s+resourceType\s*=\s*\?\s+AND\s+resourceId\s+IN\s*\(/i.test(entry.sql))).toBe(true)

  expect(trace.prepared.some((entry) => /^\s*(?:INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\b/i.test(entry.sql))).toBe(false)
  expect(trace.executed.some((entry) => entry.method === 'run')).toBe(false)
}

async function search(query: Record<string, unknown>, options: Record<string, unknown> = {}) {
  return createGlobalSearchService({ acquireDb: () => makeTraceAdapter(db), ...options }).search(query)
}

beforeEach(() => {
  db = createDb()
  trace = { prepared: [], executed: [] }
})

afterEach(() => {
  if (db?.open) db.close()
})

describe('category + positive Tag indexed results', () => {
  it('keeps the custom-category fixture aligned with the authoritative ID validator', () => {
    expect(validateCategoryId(CUSTOM_ID)).toBe(true)
    expect(validateCategoryId(INVALID_CUSTOM_ID)).toBe(false)
  })

  it('limits system results to the trusted page/type identity and binds Tag values', async () => {
    const injectionLikeTag = "scope' OR 1=1 --"
    seedResource('inside', 'game', [injectionLikeTag], { name: 'inside' })
    seedPage('games', 'games', 'inside')
    seedResource('other-class', 'manga', [injectionLikeTag])
    seedPage('images', 'manga', 'other-class')
    seedResource('wrong-page-type', 'games', [injectionLikeTag])
    seedPage('games', 'video', 'wrong-page-type')
    seedPage('games', 'games', 'orphan-page-row')
    insertTag('resource', 'games', 'orphan-tag-row', injectionLikeTag)

    clearTrace()
    const result = await search({ categoryIds: ['games'], includeTags: [injectionLikeTag], resourceTypes: ['game'] })
    expect(result.error).toBeUndefined()
    expect(result.hits.map((hit: any) => hit.resourceId)).toEqual(['inside'])
    expect(result.total).toBe(1)
    expect(result.facets.find((facet: any) => facet.tagCanonical === canonicalizeTag(injectionLikeTag).tagCanonical)?.includeCount).toBe(1)
    expectBoundedReadOnlyTrace()

    const candidateQuery = trace.executed.find((entry) => /idx_resource_tags_canonical/i.test(entry.sql))
    expect(candidateQuery).toBeDefined()
    expect(candidateQuery?.sql).not.toContain(injectionLikeTag)
    expect(candidateQuery?.params).toContain(canonicalizeTag(injectionLikeTag).tagCanonical)
    const plan = db.prepare(`EXPLAIN QUERY PLAN ${candidateQuery!.sql}`).all(...candidateQuery!.params)
    expect(plan.some((row: any) => String(row.detail).includes('idx_resource_tags_canonical'))).toBe(true)
  })

  it('uses only direct custom-category members and rejects a category kind mismatch', async () => {
    seedCustomCategory()
    seedResource('member', 'games', ['shared-tag'])
    seedResource('not-member', 'games', ['shared-tag'])
    addCustomMember(CUSTOM_ID, 'games', 'member')
    clearTrace()

    const result = await search({ categoryIds: [CUSTOM_ID], includeTags: ['shared-tag'] })
    expect(result.hits.map((hit: any) => hit.resourceId)).toEqual(['member'])
    expectBoundedReadOnlyTrace()

    const invalidId = await search({ categoryIds: [INVALID_CUSTOM_ID], includeTags: ['shared-tag'] })
    expect(invalidId.error).toBe('INVALID_INPUT')
    expect(invalidId.hits).toEqual([])

    db.prepare('UPDATE categories SET kind = ? WHERE id = ?').run('custom', 'games')
    clearTrace()
    const mismatch = await search({ categoryIds: ['games'], includeTags: ['shared-tag'] })
    expect(mismatch.error).toBe('DATABASE_ERROR')
    expect(mismatch.hits).toEqual([])
    expect(trace.executed.some((entry) => /jsonData/i.test(entry.sql))).toBe(false)
  })

  it('keeps folder and resource identities separate and excludes folders from custom categories', async () => {
    seedCustomCategory()
    seedResource('shared-id', 'games', ['resource-only'])
    seedPage('games', 'games', 'shared-id')
    seedFolder('shared-id', 'games', 'games', ['folder-only'])
    addCustomMember(CUSTOM_ID, 'games', 'shared-id')

    clearTrace()
    const system = await search({ categoryIds: ['games'], includeTags: ['folder-only'] })
    expect(system.hits.map((hit: any) => hit.kind)).toEqual(['folder'])
    expect(system.hits[0].folderId).toBe('shared-id')
    expectBoundedReadOnlyTrace()

    clearTrace()
    const custom = await search({ categoryIds: [CUSTOM_ID], includeTags: ['folder-only'] })
    expect(custom.hits).toEqual([])
  })

  it('keeps shared-table audio and audioFolder identities distinct and normalizes type aliases', async () => {
    seedResource('leaf', 'audio', ['tone'])
    seedResource('container', 'audioFolder', ['tone'])
    seedPage('audio', 'audio', 'leaf')
    seedPage('audio', 'audioFolder', 'container')
    seedPage('audio', 'audio', 'leaf', 'audio-leaf-duplicate')
    insertTag('resource', 'audio', 'leaf', 'TONE')

    const leaf = await search({ categoryIds: ['audio'], includeTags: ['TONE'], resourceTypes: ['audio'] })
    const container = await search({ categoryIds: ['audio'], includeTags: ['tone'], resourceTypes: ['audioFolder'] })
    expect(leaf.hits.map((hit: any) => [hit.resourceId, hit.resourceType])).toEqual([['leaf', 'audio']])
    expect(container.hits.map((hit: any) => [hit.resourceId, hit.resourceType])).toEqual([['container', 'audioFolder']])
  })

  it('preserves folded media-group union, matched members, and resource-type eligibility', async () => {
    seedResource('video-a', 'video', ['alpha'])
    seedResource('video-b', 'videoFolder', ['beta'])
    seedPage('videos', 'video', 'video-a')
    seedGroup('group-union', 'videos', [
      { id: 'video-a', type: 'video', role: 'main' },
      { id: 'video-b', type: 'videoFolder', role: 'series' },
    ])
    clearTrace()

    const union = await search({ categoryIds: ['videos'], includeTags: ['alpha', 'beta'] })
    expect(union.total).toBe(1)
    expect(union.hits[0].kind).toBe('mediaGroup')
    expect(union.hits[0].memberCount).toBe(2)
    expect(union.hits[0].matchedMemberCount).toBe(0)
    expect(union.hits[0].tags).toEqual(['alpha', 'beta'])
    expectBoundedReadOnlyTrace()

    const eligible = await search({ categoryIds: ['videos'], anyTags: ['alpha', 'beta'], resourceTypes: ['video'] })
    expect(eligible.total).toBe(1)
    expect(eligible.hits[0].kind).toBe('mediaGroup')
    expect(eligible.hits[0].memberCount).toBe(2)
    expect(eligible.hits[0].matchedMemberCount).toBe(1)
    expect(eligible.hits[0].matchedMembers.map((member: any) => member.resourceId)).toEqual(['video-a'])
    expect(eligible.hits[0].tags).toEqual(['alpha', 'beta'])
  })

  it('keeps a custom group when its category member differs from the tagged member', async () => {
    seedCustomCategory()
    seedResource('tagged-member', 'video', ['focus'])
    seedResource('category-member', 'video', ['unrelated'])
    seedGroup('custom-group', 'videos', [
      { id: 'tagged-member', type: 'video' },
      { id: 'category-member', type: 'video' },
    ])
    addCustomMember(CUSTOM_ID, 'video', 'category-member')
    clearTrace()

    const result = await search({ categoryIds: [CUSTOM_ID], includeTags: ['focus'] })
    expect(result.total).toBe(1)
    expect(result.hits[0].kind).toBe('mediaGroup')
    expect(result.hits[0].groupId).toBe('custom-group')
    expect(result.hits[0].matchedMembers.map((member: any) => member.resourceId)).toEqual(['tagged-member'])
    expectBoundedReadOnlyTrace()
  })

  it('uses the authoritative custom ID contract in legacy category filtering', () => {
    const entity = { kind: 'resource', resourceId: 'legacy-member', resourceType: 'games' }
    addCustomMember(CUSTOM_ID, 'games', entity.resourceId)

    expect(filterByCategories(db, [entity], [CUSTOM_ID])).toEqual([entity])
    expect(() => filterByCategories(db, [entity], [INVALID_CUSTOM_ID])).toThrow('INVALID_INPUT')
  })

  it('computes any broaden facets from complete scoped sets before pagination and availability filtering', async () => {
    seedResource('a-one', 'games', ['seed', 'target', 'alpha'], { resourcePath: 'available-a' })
    seedResource('b-two', 'games', ['seed', 'beta'], { resourcePath: 'available-b' })
    seedResource('c-three', 'games', ['seed', 'target', 'gamma'], { resourcePath: 'available-c' })
    for (const id of ['a-one', 'b-two', 'c-three']) seedPage('games', 'games', id)
    const availabilityCalls: unknown[][] = []
    const availabilityResolver = {
      async resolveAvailabilityBatch(items: unknown[]) {
        availabilityCalls.push(items)
        return new Map(items.map((item: any, index) => [index, item.resourcePath ? 'available' : 'unknown']))
      },
    }
    const query = { categoryIds: ['games'], includeTags: ['seed'], anyTags: ['target'], availability: 'available', sort: 'name', pageSize: 1 }

    clearTrace()
    const first = await search(query, { availabilityResolver })
    expect(first.total).toBe(2)
    expect(first.hits.map((hit: any) => hit.resourceId)).toEqual(['a-one'])
    expect(first.nextCursor).toBeTruthy()
    expect(first.facets.find((facet: any) => facet.tagCanonical === 'beta')).toEqual({
      tagCanonical: 'beta', tagDisplay: 'beta', includeCount: 0, excludeCount: 2, anyCount: 3,
    })
    expect(availabilityCalls[0]).toHaveLength(3)
    expectBoundedReadOnlyTrace()

    const second = await search({ ...query, cursor: first.nextCursor }, { availabilityResolver })
    expect(second.total).toBe(2)
    expect(second.hits.map((hit: any) => hit.resourceId)).toEqual(['c-three'])
    expect(second.facets).toEqual(first.facets)
  })

  it('uses category-index identities for any-only broaden facets without reading other classes', async () => {
    seedResource('tagged', 'games', ['pick'])
    seedResource('broadened', 'games', ['other'])
    seedResource('untagged', 'games', [])
    seedResource('outside', 'manga', ['outside-tag'])
    for (const id of ['tagged', 'broadened', 'untagged']) seedPage('games', 'games', id)
    seedPage('images', 'manga', 'outside')
    clearTrace()

    const result = await search({ categoryIds: ['games'], anyTags: ['pick'] })
    expect(result.total).toBe(1)
    expect(result.hits.map((hit: any) => hit.resourceId)).toEqual(['tagged'])
    expect(result.facets.find((facet: any) => facet.tagCanonical === 'other')).toEqual({
      tagCanonical: 'other', tagDisplay: 'other', includeCount: 0, excludeCount: 1, anyCount: 2,
    })
    expectBoundedReadOnlyTrace()
    expect(trace.executed.some((entry) => /FROM\s+"manga"/i.test(entry.sql))).toBe(false)
  })

  it('fails closed when the Tag table or revision is missing and never invokes the legacy scan', async () => {
    seedResource('indexed', 'games', ['pick'])
    seedPage('games', 'games', 'indexed')

    db.exec('DROP TABLE resource_tags')
    clearTrace()
    const missingTable = await search({ categoryIds: ['games'], includeTags: ['pick'] })
    expect(missingTable.error).toBe('DATABASE_ERROR')
    expect(missingTable.hits).toEqual([])
    expect(trace.executed.some((entry) => /jsonData/i.test(entry.sql))).toBe(false)
    expect(trace.executed.some((entry) => /FROM\s+resource_tags\b/i.test(entry.sql))).toBe(false)

    db.exec(`CREATE TABLE resource_tags (
      entityKind TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL,
      tagDisplay TEXT NOT NULL, tagCanonical TEXT NOT NULL,
      PRIMARY KEY(entityKind, resourceType, resourceId, tagCanonical)
    )`)
    db.exec('CREATE INDEX idx_resource_tags_canonical ON resource_tags(tagCanonical)')
    db.exec('CREATE INDEX idx_resource_tags_entity ON resource_tags(entityKind, resourceType, resourceId)')
    db.prepare('DELETE FROM search_index_state WHERE key = ?').run('tag_index_revision')
    clearTrace()
    const missingRevision = await search({ categoryIds: ['games'], includeTags: ['pick'] })
    expect(missingRevision.error).toBe('DATABASE_ERROR')
    expect(missingRevision.hits).toEqual([])
    expect(trace.executed.some((entry) => /jsonData/i.test(entry.sql))).toBe(false)
    expect(trace.executed.some((entry) => /FROM\s+resource_tags\b/i.test(entry.sql))).toBe(false)
  })

  it('leaves keyword and unscoped Tag searches on their existing legacy path', async () => {
    seedResource('legacy', 'games', ['classic'], { name: 'needle legacy' })
    seedPage('games', 'games', 'legacy')
    clearTrace()

    const keyword = await search({ categoryIds: ['games'], includeTags: ['classic'], keyword: 'needle' })
    expect(keyword.hits.map((hit: any) => hit.resourceId)).toEqual(['legacy'])
    expect(trace.executed.some((entry) => /SELECT id,jsonData FROM "games" WHERE json_valid\(jsonData\)=1/i.test(entry.sql))).toBe(true)
    expect(trace.executed.some((entry) => /SELECT entityKind, resourceType, resourceId, tagCanonical, tagDisplay FROM resource_tags/i.test(entry.sql))).toBe(true)

    clearTrace()
    const unscoped = await search({ anyTags: ['classic'] })
    expect(unscoped.hits.map((hit: any) => hit.resourceId)).toEqual(['legacy'])
    expect(trace.executed.some((entry) => /SELECT id,jsonData FROM "games" WHERE json_valid\(jsonData\)=1/i.test(entry.sql))).toBe(true)
  })
})
