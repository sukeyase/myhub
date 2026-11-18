import { describe, it, expect, vi } from 'vitest'
import Database from 'better-sqlite3'

const { resolveTagEntriesBatch, entityKeyOf } = require('../../electron/utils/tag-batch-resolver')

const TAG_SELECT = 'SELECT entityKind, resourceType, resourceId, tagCanonical, tagDisplay FROM resource_tags'

function createDb(withTagsTable = true, withPrimaryKey = true) {
  const db = new Database(':memory:')
  if (withTagsTable) {
    db.exec(withPrimaryKey
      ? `CREATE TABLE resource_tags (
          entityKind TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL,
          tagDisplay TEXT NOT NULL, tagCanonical TEXT NOT NULL,
          PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical)
        )`
      : `CREATE TABLE resource_tags (
          entityKind TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL,
          tagDisplay TEXT NOT NULL, tagCanonical TEXT NOT NULL
        )`)
  }
  return db
}

function insertTag(db: any, entityKind: string, resourceType: string, resourceId: string, tagDisplay: string, tagCanonical: string) {
  db.prepare('INSERT INTO resource_tags (entityKind, resourceType, resourceId, tagDisplay, tagCanonical) VALUES (?,?,?,?,?)')
    .run(entityKind, resourceType, resourceId, tagDisplay, tagCanonical)
}

describe('resolveTagEntriesBatch adjacent row cache contract', () => {
  it('TBR-22: authoritative rows preserve request order, exclude orphans, and use one five-column read', () => {
    const db = createDb()
    let prepareSpy: any = null
    try {
      insertTag(db, 'resource', 'games', 'multi', 'Zebra', 'zebra')
      insertTag(db, 'resource', 'games', 'multi', 'Alpha', 'alpha')
      insertTag(db, 'resource', 'games', 'orphan-one', 'Ghost One', 'ghost-one')
      insertTag(db, 'folder', 'games', 'orphan-two', 'Ghost Two', 'ghost-two')
      insertTag(db, 'folder', 'games', 'same-id', 'Folder Tag', 'folder-tag')
      insertTag(db, 'resource', 'games', 'same-id', 'Resource Tag', 'resource-tag')

      prepareSpy = vi.spyOn(db, 'prepare')
      const emptyFirst = entityKeyOf('resource', 'games', 'empty-first')
      const multi = entityKeyOf('resource', 'games', 'multi')
      const folder = entityKeyOf('folder', 'games', 'same-id')
      const resource = entityKeyOf('resource', 'games', 'same-id')
      const emptyLast = entityKeyOf('resource', 'games', 'empty-last')
      const result = resolveTagEntriesBatch(db, [
        { entityKind: 'resource', resourceType: 'games', resourceId: 'empty-first', rawTags: ['ignored-first'] },
        { entityKind: 'resource', resourceType: 'games', resourceId: 'multi', rawTags: [] },
        { entityKind: 'folder', resourceType: 'games', resourceId: 'same-id', rawTags: [] },
        { entityKind: 'resource', resourceType: 'games', resourceId: 'same-id', rawTags: [] },
        { entityKind: 'resource', resourceType: 'games', resourceId: 'empty-last', rawTags: ['ignored-last'] },
        { entityKind: 'resource', resourceType: 'games', resourceId: 'multi', rawTags: ['duplicate request'] },
      ])

      expect(Array.from(result.keys())).toEqual([emptyFirst, multi, folder, resource, emptyLast])
      expect(result.get(emptyFirst)).toEqual([])
      expect(result.get(emptyLast)).toEqual([])
      expect(result.get(emptyFirst)).not.toBe(result.get(emptyLast))
      expect(result.get(multi)).toEqual([
        { tagCanonical: 'alpha', tagDisplay: 'Alpha' },
        { tagCanonical: 'zebra', tagDisplay: 'Zebra' },
      ])
      expect(result.get(folder)).toEqual([{ tagCanonical: 'folder-tag', tagDisplay: 'Folder Tag' }])
      expect(result.get(resource)).toEqual([{ tagCanonical: 'resource-tag', tagDisplay: 'Resource Tag' }])
      expect(prepareSpy.mock.calls.map(([sql]) => String(sql).trim()).filter(sql => sql.includes('FROM resource_tags')))
        .toEqual([TAG_SELECT])
    } finally {
      try {
        prepareSpy?.mockRestore()
      } finally {
        db.close()
      }
    }
  })

  it('TBR-23: interleaved identities and consecutive orphan rows stay in their own sorted buckets', () => {
    const db = createDb()
    const rows = [
      { entityKind: 'resource', resourceType: 'games', resourceId: 'same-id', tagCanonical: 'zulu', tagDisplay: 'Zulu' },
      { entityKind: 'folder', resourceType: 'games', resourceId: 'same-id', tagCanonical: 'folder-z', tagDisplay: 'Folder Z' },
      { entityKind: 'resource', resourceType: 'games', resourceId: 'other', tagCanonical: 'middle', tagDisplay: 'Middle' },
      { entityKind: 'resource', resourceType: 'games', resourceId: 'orphan-one', tagCanonical: 'ghost-one', tagDisplay: 'Ghost One' },
      { entityKind: 'folder', resourceType: 'games', resourceId: 'orphan-two', tagCanonical: 'ghost-two', tagDisplay: 'Ghost Two' },
      { entityKind: 'resource', resourceType: 'games', resourceId: 'same-id', tagCanonical: 'alpha', tagDisplay: 'Alpha' },
      { entityKind: 'resource', resourceType: 'games', resourceId: 'other', tagCanonical: 'echo', tagDisplay: 'Echo' },
      { entityKind: 'folder', resourceType: 'games', resourceId: 'same-id', tagCanonical: 'folder-a', tagDisplay: 'Folder A' },
      { entityKind: 'resource', resourceType: 'games', resourceId: 'same-id', tagCanonical: 'beta', tagDisplay: 'Beta' },
    ]
    let prepareSpy: any = null
    try {
      const originalPrepare = db.prepare.bind(db)
      prepareSpy = vi.spyOn(db as any, 'prepare') as any
      prepareSpy.mockImplementation((sql: string) => {
        const statement = originalPrepare(sql)
        if (String(sql).trim() !== TAG_SELECT) return statement
        return {
          raw() { return this },
          all: () => rows.map(row => [row.entityKind, row.resourceType, row.resourceId, row.tagCanonical, row.tagDisplay]),
        }
      })

      const resource = entityKeyOf('resource', 'games', 'same-id')
      const folder = entityKeyOf('folder', 'games', 'same-id')
      const other = entityKeyOf('resource', 'games', 'other')
      const result = resolveTagEntriesBatch(db, [
        { entityKind: 'resource', resourceType: 'games', resourceId: 'same-id', rawTags: [] },
        { entityKind: 'folder', resourceType: 'games', resourceId: 'same-id', rawTags: [] },
        { entityKind: 'resource', resourceType: 'games', resourceId: 'other', rawTags: [] },
      ])

      expect(Array.from(result.keys())).toEqual([resource, folder, other])
      expect(result.size).toBe(3)
      expect(result.get(resource)).toEqual([
        { tagCanonical: 'alpha', tagDisplay: 'Alpha' },
        { tagCanonical: 'beta', tagDisplay: 'Beta' },
        { tagCanonical: 'zulu', tagDisplay: 'Zulu' },
      ])
      expect(result.get(folder)).toEqual([
        { tagCanonical: 'folder-a', tagDisplay: 'Folder A' },
        { tagCanonical: 'folder-z', tagDisplay: 'Folder Z' },
      ])
      expect(result.get(other)).toEqual([
        { tagCanonical: 'echo', tagDisplay: 'Echo' },
        { tagCanonical: 'middle', tagDisplay: 'Middle' },
      ])
      expect(result.has(entityKeyOf('resource', 'games', 'orphan-one'))).toBe(false)
      expect(result.has(entityKeyOf('folder', 'games', 'orphan-two'))).toBe(false)
    } finally {
      try {
        prepareSpy?.mockRestore()
      } finally {
        db.close()
      }
    }
  })

  it('TBR-24: duplicate display and delimiter-colliding identities retain the existing key and first display', () => {
    const db = createDb(true, false)
    try {
      insertTag(db, 'resource::games', 'novel', 'same-id', 'First Zulu', 'zulu')
      insertTag(db, 'resource', 'games::novel', 'same-id', 'Beta', 'beta')
      insertTag(db, 'resource::games', 'novel', 'same-id', 'Alpha first', 'alpha')
      insertTag(db, 'resource', 'games::novel', 'same-id', 'Second Zulu', 'zulu')
      insertTag(db, 'resource::games', 'novel', 'same-id', 'Alpha second', 'alpha')
      insertTag(db, 'resource', 'games::novel', 'same-id', 'Gamma', 'gamma')

      const firstKey = entityKeyOf('resource::games', 'novel', 'same-id')
      const secondKey = entityKeyOf('resource', 'games::novel', 'same-id')
      expect(firstKey).toBe('resource::games::novel::same-id')
      expect(secondKey).toBe('resource::games::novel::same-id')

      const result = resolveTagEntriesBatch(db, [
        { entityKind: 'resource::games', resourceType: 'novel', resourceId: 'same-id', rawTags: [] },
        { entityKind: 'resource', resourceType: 'games::novel', resourceId: 'same-id', rawTags: [] },
      ])

      expect(Array.from(result.keys())).toEqual([firstKey])
      expect(result.size).toBe(1)
      expect(result.get(firstKey)).toEqual([
        { tagCanonical: 'alpha', tagDisplay: 'Alpha first' },
        { tagCanonical: 'beta', tagDisplay: 'Beta' },
        { tagCanonical: 'gamma', tagDisplay: 'Gamma' },
        { tagCanonical: 'zulu', tagDisplay: 'First Zulu' },
      ])
    } finally {
      db.close()
    }
  })

  it('TBR-25: empty and authoritative-empty requests stay SQL-free or empty while missing-table fallback normalizes safely', () => {
    const db = createDb()
    let prepareSpy: any = null
    try {
      prepareSpy = vi.spyOn(db, 'prepare')
      expect(resolveTagEntriesBatch(db, []).size).toBe(0)
      expect(prepareSpy).not.toHaveBeenCalled()

      const emptyKey = entityKeyOf('resource', 'games', 'empty')
      const authoritativeEmpty = resolveTagEntriesBatch(db, [
        { entityKind: 'resource', resourceType: 'games', resourceId: 'empty', rawTags: ['must not fall back'] },
      ])
      expect(authoritativeEmpty.get(emptyKey)).toEqual([])
      expect(prepareSpy.mock.calls.map(([sql]) => String(sql).trim()).filter(sql => sql.includes('FROM resource_tags')))
        .toEqual([TAG_SELECT])
    } finally {
      try {
        prepareSpy?.mockRestore()
      } finally {
        db.close()
      }
    }

    const fallbackDb = createDb(false)
    let fallbackPrepareSpy: any = null
    try {
      fallbackPrepareSpy = vi.spyOn(fallbackDb, 'prepare')
      const fallbackKey = entityKeyOf('resource', 'games', 'fallback')
      const fallback = resolveTagEntriesBatch(fallbackDb, [
        {
          entityKind: 'resource', resourceType: 'games', resourceId: 'fallback',
          rawTags: ['Beta first', 'Beta FIRST', 'ＲＰＧ', 'rpg', 'e\u0301', 'é', 42, null, 'bad\u0000tag', 'x'.repeat(101)],
        },
      ])
      expect(fallback.get(fallbackKey)).toEqual([
        { tagCanonical: 'beta first', tagDisplay: 'Beta first' },
        { tagCanonical: 'rpg', tagDisplay: 'ＲＰＧ' },
        { tagCanonical: 'é', tagDisplay: 'e\u0301' },
      ])
      const preparedSql = fallbackPrepareSpy.mock.calls.map(([sql]) => String(sql))
      expect(preparedSql.filter(sql => sql.includes('sqlite_master'))).toHaveLength(1)
      expect(preparedSql.filter(sql => sql.includes('FROM resource_tags'))).toHaveLength(0)
    } finally {
      try {
        fallbackPrepareSpy?.mockRestore()
      } finally {
        fallbackDb.close()
      }
    }
  })

  it('TBR-26: output mutation and tag replacement do not leak across entities or calls', () => {
    const db = createDb()
    try {
      insertTag(db, 'resource', 'games', 'first', 'Alpha', 'alpha')
      insertTag(db, 'resource', 'games', 'first', 'Stable', 'stable')
      insertTag(db, 'resource', 'games', 'second', 'Alpha', 'alpha')

      const firstKey = entityKeyOf('resource', 'games', 'first')
      const secondKey = entityKeyOf('resource', 'games', 'second')
      const emptyFirstKey = entityKeyOf('resource', 'games', 'empty-first')
      const emptySecondKey = entityKeyOf('resource', 'games', 'empty-second')
      const requests = [
        { entityKind: 'resource', resourceType: 'games', resourceId: 'first', rawTags: [] },
        { entityKind: 'resource', resourceType: 'games', resourceId: 'second', rawTags: [] },
        { entityKind: 'resource', resourceType: 'games', resourceId: 'empty-first', rawTags: [] },
        { entityKind: 'resource', resourceType: 'games', resourceId: 'empty-second', rawTags: [] },
      ]
      const firstResult = resolveTagEntriesBatch(db, requests)
      const firstEntries = firstResult.get(firstKey)!
      const secondEntries = firstResult.get(secondKey)!
      const firstEmpty = firstResult.get(emptyFirstKey)!
      const secondEmpty = firstResult.get(emptySecondKey)!

      expect(firstEntries).not.toBe(secondEntries)
      expect(firstEntries[0]).not.toBe(secondEntries[0])
      expect(firstEmpty).not.toBe(secondEmpty)
      firstEntries[0].tagCanonical = 'corrupted'
      firstEntries[0].tagDisplay = 'Corrupted'
      firstEntries.push({ tagCanonical: 'extra', tagDisplay: 'Extra' })
      expect(secondEntries).toEqual([{ tagCanonical: 'alpha', tagDisplay: 'Alpha' }])
      expect(firstEmpty).toEqual([])
      expect(secondEmpty).toEqual([])

      db.prepare('DELETE FROM resource_tags WHERE entityKind = ? AND resourceType = ? AND resourceId = ? AND tagCanonical = ?')
        .run('resource', 'games', 'first', 'alpha')
      insertTag(db, 'resource', 'games', 'first', 'Replacement', 'replacement')

      const secondResult = resolveTagEntriesBatch(db, requests)
      const secondCallFirstEntries = secondResult.get(firstKey)!
      expect(secondCallFirstEntries).toEqual([
        { tagCanonical: 'replacement', tagDisplay: 'Replacement' },
        { tagCanonical: 'stable', tagDisplay: 'Stable' },
      ])
      expect(secondResult.get(secondKey)).toEqual([{ tagCanonical: 'alpha', tagDisplay: 'Alpha' }])
      expect(secondResult.get(emptyFirstKey)).toEqual([])
      expect(secondResult.get(emptySecondKey)).toEqual([])
      expect(secondResult.get(emptyFirstKey)).not.toBe(secondResult.get(emptySecondKey))
      expect(secondCallFirstEntries).not.toBe(firstEntries)
      expect(secondCallFirstEntries[0]).not.toBe(firstEntries[0])
    } finally {
      db.close()
    }
  })
})


describe('native raw tag rows', () => {
  it('preserves first duplicate display, Unicode ordering, request order and isolation with real SQLite tuples', () => {
    const db = new Database(':memory:')
    try {
      // Deliberately allow duplicate canonical rows to exercise the legacy-data contract.
      db.exec('CREATE TABLE resource_tags (entityKind TEXT, resourceType TEXT, resourceId TEXT, tagCanonical TEXT, tagDisplay TEXT)')
      const insert = db.prepare('INSERT INTO resource_tags VALUES (?,?,?,?,?)')
      for (const row of [
        ['resource', 'games', 'g', 'é', 'Accent'],
        ['folder', 'games', 'g', '中', 'Folder'],
        ['resource', 'games', 'g', 'a', 'First'],
        ['resource', 'games', 'orphan', 'a', 'Orphan'],
        ['resource', 'games', 'g', 'a', 'Second'],
        ['resource', 'games', 'g', 'A', 'Upper'],
      ]) insert.run(...row)
      const requests = [
        { entityKind: 'folder', resourceType: 'games', resourceId: 'g' },
        { entityKind: 'resource', resourceType: 'games', resourceId: 'g' },
        { entityKind: 'resource', resourceType: 'games', resourceId: 'empty', rawTags: ['ignored'] },
      ]
      const result = resolveTagEntriesBatch(db, requests)
      expect([...result.keys()]).toEqual(['folder::games::g', 'resource::games::g', 'resource::games::empty'])
      expect(result.get('folder::games::g')).toEqual([{ tagCanonical: '中', tagDisplay: 'Folder' }])
      const expected = [
        { tagCanonical: 'A', tagDisplay: 'Upper' },
        { tagCanonical: 'a', tagDisplay: 'First' },
        { tagCanonical: 'é', tagDisplay: 'Accent' },
      ]
      expect(result.get('resource::games::g')).toEqual(expected)
      expect(result.get('resource::games::empty')).toEqual([])
      result.get('resource::games::g')[0].tagDisplay = 'mutated'
      expect(resolveTagEntriesBatch(db, requests).get('resource::games::g')).toEqual(expected)
    } finally { db.close() }
  })
})
