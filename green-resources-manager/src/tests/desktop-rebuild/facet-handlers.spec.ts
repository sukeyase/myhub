// @vitest-environment node
import Database from 'better-sqlite3'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTempDir } from '../helpers/temp-dir'

const require = createRequire(import.meta.url)
const { registerFacetIpcHandlers } = require('../../../electron/ipc/facet-handlers')
const { registerTrustedWebContents, clearTrustedWebContents } = require('../../../electron/utils/trusted-webcontents')
const { configureSenderValidation } = require('../../../electron/utils/validate-sender-frame')

afterEach(() => {
  clearTrustedWebContents()
  configureSenderValidation({ isDev: false, indexPath: null, pagesRoot: null })
})

function setup() {
  configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
  const channels = new Map<string, (event: object, input?: unknown) => unknown>()
  const sender = { id: 1, isDestroyed: () => false }
  const event = { sender, senderFrame: { parent: null, url: 'http://localhost:5173/' } }
  registerTrustedWebContents(sender, 'main')
  let source = 'first'
  let settings = '{"disguiseMode":false}'
  const database = {
    close: vi.fn(),
    prepare: vi.fn((sql: string) => ({
      get: () => sql.includes('sqlite_schema') ? { present: true } : { jsonData: settings },
    })),
  }
  const row = {
    entityKind: 'resource', resourceType: 'games', resourceId: 'id', id: 'id',
    name: 'private name', description: 'private description', resourcePath: 'private path',
    coverPath: 'private cover', otherMetadata: 'should never be exposed',
  }
  const repository = {
    queryResources: vi.fn(() => ({ ok: true, items: [row], total: 1 })),
    listSummary: vi.fn(() => ({ ok: true, items: [], total: 0 })),
    pin: vi.fn(() => ({ ok: true })),
    reclassify: vi.fn(() => ({ ok: false, code: 'NOT_FOUND' })),
  }
  const openDatabase = vi.fn((_source: string) => database)
  registerFacetIpcHandlers({ handle: (channel: string, handler: (event: object, input?: unknown) => unknown) =>
    channels.set(channel, handler) }, { resolveDatabasePath: () => source, openDatabase, repository })
  return {
    database, event, openDatabase, repository,
    replaceSource: (next: string) => { source = next },
    setSettings: (next: string) => { settings = next },
    invoke: (channel: string, input?: unknown, caller: object = event) =>
      channels.get(`facets:${channel}`)!(caller, input),
  }
}

describe('facet IPC authority', () => {
  it('rejects child frames, non-owner roles and replaced senders before opening a database', () => {
    const fixture = setup()
    const folder = { id: 2, isDestroyed: () => false }
    registerTrustedWebContents(folder, 'folder')
    expect(fixture.invoke('listSummary', {}, {
      ...fixture.event, sender: folder,
      senderFrame: { ...fixture.event.senderFrame, url: 'http://localhost:5173/#/folder/fixture' },
    }))
      .toEqual({ success: false, error: 'UNAUTHORIZED' })
    expect(fixture.invoke('listSummary', {}, {
      ...fixture.event, senderFrame: { ...fixture.event.senderFrame, parent: {} },
    })).toEqual({ success: false, error: 'UNAUTHORIZED' })
    registerTrustedWebContents({ ...fixture.event.sender }, 'main')
    expect(fixture.invoke('listSummary', {})).toEqual({ success: false, error: 'UNAUTHORIZED' })
    expect(fixture.openDatabase).not.toHaveBeenCalled()
  })

  it('resolves the source for each call and rejects renderer-controlled sources and invalid filters', () => {
    const fixture = setup()
    expect(fixture.invoke('listSummary')).toMatchObject({ success: true })
    fixture.replaceSource('replacement')
    expect(fixture.invoke('pin', { dimension: 'tag', canonical: 'tag', pinned: true })).toEqual({ success: true })
    expect(fixture.openDatabase.mock.calls).toEqual([['first'], ['replacement']])
    expect(fixture.database.close).toHaveBeenCalledTimes(2)
    expect(fixture.invoke('reclassify', { dimension: 'tag', canonical: 'missing', targetDimension: 'creator' }))
      .toEqual({ success: false, error: 'NOT_FOUND' })
    for (const input of [
      { databasePath: 'caller path' }, { disguise: false }, { limit: 101 }, { offset: -1 },
      { exclude: [{ dimension: 'anything', canonical: 'tag' }] }, { sortBy: 'invalid' },
    ]) {
      expect(fixture.invoke('queryResources', input)).toEqual({ success: false, error: 'INVALID_INPUT' })
    }
    expect(fixture.openDatabase).toHaveBeenCalledTimes(3)
  })

  it('projects approved metadata and redacts protected and malformed settings', () => {
    const fixture = setup()
    const result = fixture.invoke('queryResources')
    expect(result).toMatchObject({ success: true, items: [{ name: 'private name', resourcePath: 'private path' }] })
    expect(JSON.stringify(result)).not.toContain('should never be exposed')
    for (const settings of ['{"disguiseMode":true}', '{"disguiseMode":"false"}', 'malformed']) {
      fixture.setSettings(settings)
      expect(fixture.invoke('queryResources')).toEqual({
        success: true, total: 1,
        items: [{ name: '••••', masked: true }],
      })
      expect(fixture.invoke('queryResources', { exclude: [{ dimension: 'tag', canonical: 'tag' }] }))
        .toEqual({ success: true, items: [], total: 0 })
      expect(fixture.invoke('listSummary')).toEqual({ success: true, items: [], total: 0 })
      expect(fixture.invoke('pin', { dimension: 'tag', canonical: 'tag', pinned: true }))
        .toEqual({ success: false, error: 'DISGUISE_ACTIVE' })
    }
    expect(fixture.repository.pin).not.toHaveBeenCalled()
  })

  it('uses an existing v8 database and observes profile replacement and new resource writes', () => {
    const fixture = createTempDir()
    const sqlite = require('../../../electron/database/sqlite')
    const { MIGRATIONS } = require('../../../electron/database/migrations')
    const channels = new Map<string, (event: object, input?: unknown) => unknown>()
    const sender = { id: 3, isDestroyed: () => false }
    const event = { sender, senderFrame: { parent: null, url: 'http://localhost:5173/' } }
    configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
    registerTrustedWebContents(sender, 'main')
    const call = (channel: string, input?: unknown) => channels.get(`facets:${channel}`)!(event, input)
    const openFixture = (file: string, name: string) => {
      const database = new Database(file)
      try {
        for (const migration of MIGRATIONS) {
          migration.up(database)
          database.pragma(`user_version = ${migration.version}`)
        }
        database.prepare("INSERT OR REPLACE INTO settings(id,jsonData) VALUES ('main',?)").run('{"disguiseMode":false}')
        database.prepare('INSERT INTO games(id,jsonData,timestamp) VALUES (?,?,?)')
          .run('same-id', JSON.stringify({ name, tags: ['fixture term'], isFavorite: true }), '2026-01-01')
      } finally {
        database.close()
      }
    }
    try {
      const first = join(fixture.path, 'first.db')
      const second = join(fixture.path, 'second.db')
      openFixture(first, 'First')
      openFixture(second, 'Second')
      sqlite.__setTestDbPath(first)
      registerFacetIpcHandlers({
        handle: (channel: string, operation: (event: object, input?: unknown) => unknown) => channels.set(channel, operation),
      }, { resolveDatabasePath: sqlite.getExistingDatabasePathForSnapshot })
      const tag = { dimension: 'tag', canonical: 'fixture term' }
      expect(call('queryResources', { include: [tag] })).toMatchObject({
        success: true, items: [{ name: 'First', isFavorite: true }], total: 1,
      })
      expect(call('pin', { ...tag, pinned: true })).toEqual({ success: true })
      expect(call('listSummary', { dimension: 'tag', query: 'fixture', sortBy: 'name' })).toMatchObject({
        success: true, items: [{
          ...tag, pinned: true, resourceCount: 1, countsByType: { games: 1 }, sampleResources: [{ name: 'First' }],
        }],
      })
      sqlite.__setTestDbPath(second)
      expect(call('listSummary', { dimension: 'tag' })).toMatchObject({
        success: true, items: [{ ...tag, pinned: false, sampleResources: [{ name: 'Second' }] }],
      })
      const changed = new Database(second, { fileMustExist: true })
      try {
        changed.prepare('UPDATE games SET jsonData = ? WHERE id = ?')
          .run(JSON.stringify({ name: 'Changed', tags: ['new tag'] }), 'same-id')
        expect(changed.pragma('user_version', { simple: true })).toBe(8)
      } finally {
        changed.close()
      }
      expect(call('queryResources', { include: [tag] })).toEqual({ success: true, items: [], total: 0 })
      expect(call('queryResources', { include: [{ dimension: 'tag', canonical: 'new tag' }] })).toMatchObject({
        success: true, items: [{ name: 'Changed' }], total: 1,
      })
    } finally {
      sqlite.__resetTestDbPath()
      fixture.cleanup()
    }
  })
})
