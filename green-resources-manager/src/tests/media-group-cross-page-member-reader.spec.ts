// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import Database from 'better-sqlite3'

const require = createRequire(import.meta.url)
const { readGroupMembersTx } = require('../../electron/database/media-group-member-reader.js') as {
  readGroupMembersTx(db: Database.Database, input: unknown): ReaderResult
}

const migrations = [
  require('../../electron/database/migrations/migrations/001-initial-baseline.js'),
  require('../../electron/database/migrations/migrations/002-resource-activity.js'),
  require('../../electron/database/migrations/migrations/003-resource-folders.js'),
  require('../../electron/database/migrations/migrations/004-category-registry.js'),
  require('../../electron/database/migrations/migrations/005-folder-parent-index.js'),
  require('../../electron/database/migrations/migrations/006-media-groups.js'),
]

type ReaderFailure = { ok: false; code: string }
type ReaderMember = {
  memberId: unknown
  resourceType: unknown
  resourceId: unknown
  role: unknown
  sortOrder: unknown
  status: 'ready' | 'missing' | 'invalid'
  code?: string
  resource?: Record<string, unknown>
}
type ReaderSuccess = {
  ok: true
  data: { groupId: string; version: number; members: ReaderMember[] }
}
type ReaderResult = ReaderFailure | ReaderSuccess

type SqlEvent = {
  operation: string
  sql?: string
  inTransaction: boolean
}

const FIXTURE_TABLES = new Set([
  'games', 'manga', 'audio', 'novel', 'video',
  'software', 'website', 'singleImage', 'other', 'videoFolder',
])
const FIXTURE_TIME = '2026-10-07T00:00:00.000Z'

function createMemoryDatabase(): Database.Database {
  const db = new Database(':memory:')
  try {
    db.pragma('foreign_keys = ON')
    for (const migration of migrations) migration.up(db)
    return db
  } catch (error) {
    if (db.open) db.close()
    throw error
  }
}

function withMemoryDatabase<T>(run: (db: Database.Database) => T): T {
  const db = createMemoryDatabase()
  try {
    return run(db)
  } finally {
    if (db.open) db.close()
  }
}

function insertGroup(db: Database.Database, groupId: string, pageId = 'games', version = 0): void {
  db.prepare(`
    INSERT INTO media_groups (id, pageId, canonicalGroupKey, displayName, version, createdAt, updatedAt)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(groupId, pageId, `${pageId}::${groupId}`, `Fixture ${groupId}`, version, FIXTURE_TIME, FIXTURE_TIME)
}

function insertMember(
  db: Database.Database,
  input: {
    memberId: string
    groupId: string
    resourceType: string
    resourceId: string
    role?: string
    sortOrder?: number
  },
): void {
  db.prepare(`
    INSERT INTO media_group_members (id, groupId, resourceType, resourceId, role, sortOrder, addedAt, updatedAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    input.memberId,
    input.groupId,
    input.resourceType,
    input.resourceId,
    input.role ?? 'gallery',
    input.sortOrder ?? 0,
    FIXTURE_TIME,
    FIXTURE_TIME,
  )
}

function insertResource(
  db: Database.Database,
  tableName: string,
  id: string,
  resourceType: string,
  name: string,
  jsonData?: string,
): void {
  if (!FIXTURE_TABLES.has(tableName)) throw new Error(`Invalid fixture resource table: ${tableName}`)
  const payload = jsonData ?? JSON.stringify({ id, resourceType, name })
  db.prepare(`INSERT INTO "${tableName}" (id, jsonData, timestamp) VALUES (?, ?, ?)`)
    .run(id, payload, FIXTURE_TIME)
}

function observeDatabase(db: Database.Database): { db: Database.Database; events: SqlEvent[] } {
  const events: SqlEvent[] = []
  const observed = new Proxy(db, {
    get(target, property) {
      if (property === 'prepare') {
        return (sql: string) => {
          const statementSql = String(sql)
          events.push({ operation: 'prepare', sql: statementSql, inTransaction: target.inTransaction })
          const statement = target.prepare(statementSql)
          return new Proxy(statement, {
            get(statementTarget, method) {
              const value = Reflect.get(statementTarget, method, statementTarget)
              if (method === 'get' || method === 'all' || method === 'run') {
                return (...args: unknown[]) => {
                  events.push({ operation: String(method), sql: statementSql, inTransaction: target.inTransaction })
                  return value.apply(statementTarget, args)
                }
              }
              return typeof value === 'function' ? value.bind(statementTarget) : value
            },
          })
        }
      }
      if (property === 'transaction') {
        return (...args: unknown[]) => {
          events.push({ operation: 'transaction-create', inTransaction: target.inTransaction })
          const transaction = target.transaction(...args as [() => unknown])
          return (...values: unknown[]) => {
            events.push({ operation: 'transaction-run', inTransaction: target.inTransaction })
            return transaction(...values)
          }
        }
      }
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  return { db: observed as Database.Database, events }
}

function memberById(result: ReaderResult, memberId: string): ReaderMember {
  if (result.ok === false) throw new Error(`Expected group result, received ${result.code}`)
  const member = result.data.members.find(candidate => candidate.memberId === memberId)
  if (!member) throw new Error(`Missing expected member ${memberId}`)
  return member
}

function resourceReadEvents(events: SqlEvent[]): SqlEvent[] {
  return events.filter(event => event.operation === 'get' && /FROM "(?:games|manga|audio|novel|video|software|website|singleImage|other|videoFolder)"/i.test(event.sql ?? ''))
}

describe('readGroupMembersTx cross-page snapshot', () => {
  it('hydrates authoritative members from their own pages and preserves same-id cross-type rows', () => withMemoryDatabase(db => {
    const sharedId = 'shared-resource-42'
    insertGroup(db, 'group-cross-page', 'games', 0)
    insertResource(db, 'games', sharedId, 'game', 'Fixture game')
    insertResource(db, 'novel', sharedId, 'novel', 'Fixture novel')
    insertMember(db, {
      memberId: 'member-game', groupId: 'group-cross-page', resourceType: 'games', resourceId: sharedId,
      role: 'main', sortOrder: 0,
    })
    insertMember(db, {
      memberId: 'member-novel', groupId: 'group-cross-page', resourceType: 'novel', resourceId: sharedId,
      role: 'attachment', sortOrder: 1,
    })
    db.prepare('INSERT INTO games_page (id, resourceType, resourceId) VALUES (?, ?, ?)')
      .run('games-index-row', 'games', sharedId)
    db.prepare('INSERT INTO novels_page (id, resourceType, resourceId) VALUES (?, ?, ?)')
      .run('novels-index-row', 'novel', sharedId)

    const before = {
      group: db.prepare('SELECT id, pageId, version FROM media_groups WHERE id = ?').get('group-cross-page'),
      members: db.prepare('SELECT id, resourceType, resourceId, role, sortOrder FROM media_group_members WHERE groupId = ? ORDER BY id')
        .all('group-cross-page'),
      gamesPage: db.prepare('SELECT id, resourceType, resourceId FROM games_page').all(),
      novelsPage: db.prepare('SELECT id, resourceType, resourceId FROM novels_page').all(),
    }

    const result = readGroupMembersTx(db, { groupId: 'group-cross-page', expectedVersion: 0 })

    expect(result).toMatchObject({ ok: true, data: { groupId: 'group-cross-page', version: 0 } })
    if (result.ok === false) throw new Error(`Unexpected reader failure: ${result.code}`)
    expect(result.data.members).toHaveLength(2)
    expect(result.data.members.map(member => [member.resourceType, member.resourceId])).toEqual([
      ['games', sharedId],
      ['novel', sharedId],
    ])
    expect(memberById(result, 'member-game')).toMatchObject({ status: 'ready', resource: { id: sharedId, name: 'Fixture game' } })
    expect(memberById(result, 'member-novel')).toMatchObject({ status: 'ready', resource: { id: sharedId, name: 'Fixture novel' } })

    const after = {
      group: db.prepare('SELECT id, pageId, version FROM media_groups WHERE id = ?').get('group-cross-page'),
      members: db.prepare('SELECT id, resourceType, resourceId, role, sortOrder FROM media_group_members WHERE groupId = ? ORDER BY id')
        .all('group-cross-page'),
      gamesPage: db.prepare('SELECT id, resourceType, resourceId FROM games_page').all(),
      novelsPage: db.prepare('SELECT id, resourceType, resourceId FROM novels_page').all(),
    }
    expect(after).toEqual(before)
  }))

  it('rejects malformed or expanded inputs before preparing or running any SQL', () => withMemoryDatabase(db => {
    const observed = observeDatabase(db)
    const symbolInput = { groupId: 'group-valid-shape', expectedVersion: 0 } as Record<PropertyKey, unknown>
    symbolInput[Symbol.for('extra')] = 'reject'
    const invalidInputs: unknown[] = [
      null,
      [],
      {},
      { groupId: '', expectedVersion: 0 },
      { groupId: 'x'.repeat(257), expectedVersion: 0 },
      { groupId: 'group-valid-shape' },
      { groupId: 'group-valid-shape', expectedVersion: undefined },
      { groupId: 'group-valid-shape', expectedVersion: -1 },
      { groupId: 'group-valid-shape', expectedVersion: 1.5 },
      { groupId: 'group-valid-shape', expectedVersion: Number.NaN },
      { groupId: 'group-valid-shape', expectedVersion: Number.POSITIVE_INFINITY },
      { groupId: 'group-valid-shape', expectedVersion: null },
      { groupId: 'group-valid-shape', expectedVersion: false },
      { groupId: 'group-valid-shape', expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
      { groupId: 'group-valid-shape', expectedVersion: '0' },
      { groupId: 'group-valid-shape', expectedVersion: 0, tableName: 'video' },
      { groupId: 'group-valid-shape', expectedVersion: 0, path: 'video' },
      { groupId: 'group-valid-shape', expectedVersion: 0, ids: ['v1'] },
      symbolInput,
    ]

    for (const input of invalidInputs) {
      expect(readGroupMembersTx(observed.db, input)).toEqual({ ok: false, code: 'INVALID_INPUT' })
      expect(observed.events).toEqual([])
    }
  }))

  it('separates missing groups and stale versions before member or resource reads', () => withMemoryDatabase(db => {
    insertGroup(db, 'group-current-version', 'games', 3)
    const observed = observeDatabase(db)

    expect(readGroupMembersTx(observed.db, { groupId: 'group-absent', expectedVersion: 0 }))
      .toEqual({ ok: false, code: 'GROUP_NOT_FOUND' })
    const missingEvents = [...observed.events]
    expect(missingEvents.filter(event => event.operation === 'get' || event.operation === 'all'))
      .toHaveLength(1)
    expect(missingEvents.some(event => /media_group_members|jsonData/i.test(event.sql ?? ''))).toBe(false)

    observed.events.length = 0
    expect(readGroupMembersTx(observed.db, { groupId: 'group-current-version', expectedVersion: 2 }))
      .toEqual({ ok: false, code: 'VERSION_CONFLICT' })
    expect(observed.events.filter(event => event.operation === 'get' || event.operation === 'all'))
      .toHaveLength(1)
    expect(observed.events.some(event => /media_group_members|jsonData/i.test(event.sql ?? ''))).toBe(false)
    expect(observed.events.some(event => event.operation === 'run' || /\b(?:INSERT|UPDATE|DELETE|REPLACE)\b/i.test(event.sql ?? '')))
      .toBe(false)
  }))

  it('returns exact per-member missing and invalid statuses while retaining a healthy member in every fixture', () => withMemoryDatabase(db => {
    const failures: Array<{
      id: string
      resourceType: string
      resourceId: string
      jsonData?: string
      status: 'missing' | 'invalid'
      code: string
    }> = [
      { id: 'missing', resourceType: 'video', resourceId: 'resource-missing', status: 'missing', code: 'RESOURCE_NOT_FOUND' },
      { id: 'bad-json', resourceType: 'video', resourceId: 'resource-bad-json', jsonData: '{', status: 'invalid', code: 'INVALID_RESOURCE_PAYLOAD' },
      { id: 'array-json', resourceType: 'video', resourceId: 'resource-array-json', jsonData: '[]', status: 'invalid', code: 'INVALID_RESOURCE_PAYLOAD' },
      { id: 'scalar-json', resourceType: 'video', resourceId: 'resource-scalar-json', jsonData: '42', status: 'invalid', code: 'INVALID_RESOURCE_PAYLOAD' },
      {
        id: 'wrong-type', resourceType: 'video', resourceId: 'resource-wrong-type',
        jsonData: JSON.stringify({ id: 'resource-wrong-type', resourceType: 'novel', name: 'Wrong type' }),
        status: 'invalid', code: 'RESOURCE_TYPE_MISMATCH',
      },
      {
        id: 'wrong-id', resourceType: 'video', resourceId: 'resource-wrong-id',
        jsonData: JSON.stringify({ id: 'another-id', resourceType: 'video', name: 'Wrong id' }),
        status: 'invalid', code: 'RESOURCE_ID_MISMATCH',
      },
      { id: 'unknown-type', resourceType: 'unregisteredTable', resourceId: 'resource-unknown', status: 'invalid', code: 'INVALID_RESOURCE_TYPE' },
      { id: 'container-type', resourceType: 'videoFolder', resourceId: 'resource-container', status: 'invalid', code: 'INVALID_RESOURCE_TYPE' },
    ]

    for (const failure of failures) {
      const groupId = `group-${failure.id}`
      const healthyId = `healthy-${failure.id}`
      const healthyMemberId = `member-healthy-${failure.id}`
      const failingMemberId = `member-${failure.id}`
      insertGroup(db, groupId)
      insertResource(db, 'singleImage', healthyId, 'singleImage', `Healthy ${failure.id}`)
      insertMember(db, {
        memberId: healthyMemberId, groupId, resourceType: 'singleImage', resourceId: healthyId, sortOrder: 0,
      })
      insertMember(db, {
        memberId: failingMemberId, groupId, resourceType: failure.resourceType, resourceId: failure.resourceId, sortOrder: 1,
      })
      if (failure.id !== 'missing' && failure.id !== 'unknown-type' && failure.id !== 'container-type') {
        insertResource(db, 'video', failure.resourceId, 'video', `Fixture ${failure.id}`, failure.jsonData)
      }

      const observed = observeDatabase(db)
      const result = readGroupMembersTx(observed.db, { groupId, expectedVersion: 0 })

      expect(result).toMatchObject({ ok: true, data: { groupId, version: 0 } })
      expect(memberById(result, healthyMemberId)).toMatchObject({
        status: 'ready', resourceType: 'singleImage', resource: { id: healthyId, name: `Healthy ${failure.id}` },
      })
      const failedMember = memberById(result, failingMemberId)
      expect(failedMember.status).toBe(failure.status)
      expect(failedMember.code).toBe(failure.code)
      expect(failedMember.resource).toBeUndefined()
      if (failure.id === 'unknown-type' || failure.id === 'container-type') {
        expect(failedMember.resourceType).toBe(failure.resourceType)
        expect(observed.events.some(event => event.operation === 'prepare' && event.sql?.includes(`FROM "${failure.resourceType}"`)))
          .toBe(false)
      }
    }
  }))

  it('orders ties by member id, reads within a read-only transaction, and preserves borrowed connections on failure', () => {
    withMemoryDatabase(db => {
      insertGroup(db, 'group-ordering')
      insertResource(db, 'singleImage', 'resource-z', 'singleImage', 'Z')
      insertResource(db, 'singleImage', 'resource-a', 'singleImage', 'A')
      insertResource(db, 'singleImage', 'resource-first', 'singleImage', 'First')
      insertMember(db, {
        memberId: 'member-z', groupId: 'group-ordering', resourceType: 'singleImage', resourceId: 'resource-z', sortOrder: 5,
      })
      insertMember(db, {
        memberId: 'member-a', groupId: 'group-ordering', resourceType: 'singleImage', resourceId: 'resource-a', sortOrder: 5,
      })
      insertMember(db, {
        memberId: 'member-first', groupId: 'group-ordering', resourceType: 'singleImage', resourceId: 'resource-first', sortOrder: -1,
      })
      db.pragma('query_only = ON')

      const observed = observeDatabase(db)
      const result = readGroupMembersTx(observed.db, { groupId: 'group-ordering', expectedVersion: 0 })

      expect(result.ok).toBe(true)
      if (result.ok === false) throw new Error(`Unexpected reader failure: ${result.code}`)
      expect(result.data.members.map(member => member.memberId)).toEqual(['member-first', 'member-a', 'member-z'])
      const reads = observed.events.filter(event => event.operation === 'get' || event.operation === 'all')
      expect(reads.length).toBeGreaterThan(0)
      expect(reads.every(event => event.inTransaction)).toBe(true)
      expect(db.open).toBe(true)
      expect(db.inTransaction).toBe(false)
      expect(db.prepare('SELECT id FROM media_groups WHERE id = ?').get('group-ordering')).toBeTruthy()
    })

    const schemaDb = new Database(':memory:')
    try {
      expect(readGroupMembersTx(schemaDb, { groupId: 'group-no-schema', expectedVersion: 0 }))
        .toEqual({ ok: false, code: 'DATABASE_ERROR' })
      expect(schemaDb.open).toBe(true)
      expect(schemaDb.inTransaction).toBe(false)
    } finally {
      if (schemaDb.open) schemaDb.close()
    }

    withMemoryDatabase(closedDb => {
      insertGroup(closedDb, 'group-closed-connection')
      closedDb.close()
      expect(readGroupMembersTx(closedDb, { groupId: 'group-closed-connection', expectedVersion: 0 }))
        .toEqual({ ok: false, code: 'DATABASE_ERROR' })
    })
  })

  it('returns all 200 members and rejects 201 before reading any resource row', () => {
    withMemoryDatabase(db => {
      insertGroup(db, 'group-limit-200')
      for (let index = 0; index < 200; index += 1) {
        const resourceId = `resource-${String(index).padStart(3, '0')}`
        insertResource(db, 'singleImage', resourceId, 'singleImage', `Resource ${index}`)
        insertMember(db, {
          memberId: `member-${String(index).padStart(3, '0')}`,
          groupId: 'group-limit-200',
          resourceType: 'singleImage',
          resourceId,
          sortOrder: index,
        })
      }
      const observed = observeDatabase(db)
      const result = readGroupMembersTx(observed.db, { groupId: 'group-limit-200', expectedVersion: 0 })
      expect(result.ok).toBe(true)
      if (result.ok === false) throw new Error(`Unexpected 200-member failure: ${result.code}`)
      expect(result.data.members).toHaveLength(200)
      expect(result.data.members[0]).toMatchObject({ memberId: 'member-000', resourceId: 'resource-000', status: 'ready' })
      expect(result.data.members[199]).toMatchObject({ memberId: 'member-199', resourceId: 'resource-199', status: 'ready' })
      expect(resourceReadEvents(observed.events)).toHaveLength(200)
    })

    withMemoryDatabase(db => {
      insertGroup(db, 'group-limit-201')
      for (let index = 0; index < 201; index += 1) {
        const resourceId = `overflow-resource-${String(index).padStart(3, '0')}`
        insertResource(db, 'singleImage', resourceId, 'singleImage', `Overflow ${index}`)
        insertMember(db, {
          memberId: `overflow-member-${String(index).padStart(3, '0')}`,
          groupId: 'group-limit-201',
          resourceType: 'singleImage',
          resourceId,
          sortOrder: index,
        })
      }
      const observed = observeDatabase(db)
      expect(readGroupMembersTx(observed.db, { groupId: 'group-limit-201', expectedVersion: 0 }))
        .toEqual({ ok: false, code: 'GROUP_MEMBER_LIMIT_EXCEEDED' })
      expect(resourceReadEvents(observed.events)).toHaveLength(0)
    })
  })
})
