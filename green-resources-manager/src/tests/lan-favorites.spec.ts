// @vitest-environment node
import { createRequire } from 'node:module'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import Database from 'better-sqlite3'
import { createSchemaDbFile, insertPageIndex, insertResourceRow, makeResourceJson } from './helpers/favorites-fixtures'

const nodeRequire = createRequire(import.meta.url)
const repository = nodeRequire('../../electron/database/favorites-repository')
const { createLanFavorites } = nodeRequire('../../electron/lan/lan-favorites')
const { createLanLibraryReader } = nodeRequire('../../electron/lan/lan-library')
const { broadcastFavoriteChanged } = nodeRequire('../../electron/ipc/favorites-handlers')

let fixture: ReturnType<typeof createSchemaDbFile>
let database: Database.Database

beforeEach(() => {
  fixture = createSchemaDbFile()
  database = new Database(fixture.dbPath)
  repository.__setDbFactory(() => new Database(fixture.dbPath))
})

afterEach(() => {
  repository.__resetDbFactory()
  database.close()
  fixture.cleanup()
})

test('uses the same saved favorite state and window notification as the desktop', () => {
  const original = makeResourceJson('game', 'one', { tags: ['keep'] })
  insertResourceRow(database, 'games', 'one', original, { version: 'original-version' })
  insertPageIndex(database, 'games', 'games', 'one')
  const send = vi.fn()
  const destroyed = { isDestroyed: () => true, webContents: { send } }
  const live = { isDestroyed: () => false, webContents: { send } }
  const notifyFavoriteChanged = (payload: unknown) => broadcastFavoriteChanged(payload, () => [destroyed, live])
  const storage = { Database, resolveDatabasePath: () => fixture.dbPath }
  const adapter = createLanFavorites({ ...storage, notifyFavoriteChanged })
  const library = createLanLibraryReader(storage)
  const reference = { id: 'one', type: 'games', databasePath: fixture.dbPath }
  const filter = { type: '', query: '', page: 1, favoriteOnly: true }

  expect(adapter.readFavorite(reference)).toBe(false)
  expect(library(filter).total).toBe(0)
  expect(adapter.setFavorite(reference, true)).toEqual({ favorite: true })
  expect(send).toHaveBeenCalledExactlyOnceWith('resource-favorite-changed', {
    resourceType: 'games', resourceId: 'one', isFavorite: true,
  })
  expect(repository.listFavorites({ pageIds: ['games'] }).data.items).toEqual([
    { id: 'one', resourceType: 'games', pageId: 'games', jsonData: { ...original, isFavorite: true } },
  ])
  expect(database.prepare('SELECT version FROM games WHERE id = ?').get('one'))
    .toEqual({ version: 'original-version' })

  expect(library(filter)).toMatchObject({ total: 1, items: [{ name: '资源-one' }] })
  expect(repository.setFavorite({ resourceType: 'games', resourceId: 'one', isFavorite: false }).ok).toBe(true)
  expect(adapter.readFavorite(reference)).toBe(false)
  expect(adapter.setFavorite(reference, true)).toEqual({ favorite: true })
  expect(adapter.setFavorite(reference, false)).toEqual({ favorite: false })
  expect(library(filter).total).toBe(0)
})

test('filters before pagination and ignores containers and legacy invalid flags', () => {
  for (let index = 0; index < 25; index += 1) {
    const id = String(index).padStart(2, '0')
    insertResourceRow(database, 'website', id, makeResourceJson('website', id, {
      name: 'Portal ' + id, isFavorite: index % 2 === 0 ? true : 1,
    }))
  }
  insertResourceRow(database, 'website', 'string', makeResourceJson('website', 'string', {
    name: 'Portal string', isFavorite: '1',
  }))
  insertResourceRow(database, 'website', 'bad', 'invalid JSON')
  insertResourceRow(database, 'audio', 'container', makeResourceJson('audioFolder', 'container', {
    name: 'Portal Container', isFavorite: true,
  }))
  const library = createLanLibraryReader({ Database, resolveDatabasePath: () => fixture.dbPath })
  expect(library({ type: '', query: 'PORTAL', page: 2, favoriteOnly: true })).toMatchObject({
    total: 25,
    items: [{ name: 'Portal 24', type: 'website' }],
  })
  expect(library({ type: 'audioFolder', query: '', page: 1, favoriteOnly: true }).total).toBe(0)
  expect(library({ type: 'audioFolder', query: '', page: 1 }).total).toBe(1)
})

test('refuses stale path bindings, deletes and changed resource identities', () => {
  insertResourceRow(database, 'audio', 'one', makeResourceJson('audioFolder', 'one'))
  const notifyFavoriteChanged = vi.fn()
  const adapter = createLanFavorites({
    Database, resolveDatabasePath: () => fixture.dbPath, notifyFavoriteChanged,
  })
  const staleReferences = [
    { id: 'one', type: 'audio', databasePath: fixture.dbPath },
    { id: 'one', type: 'audioFolder', databasePath: fixture.dbPath },
    { id: 'one', type: 'audio', databasePath: fixture.dbPath + '.previous' },
    { id: 'already-deleted', type: 'audio', databasePath: fixture.dbPath },
  ]
  for (const reference of staleReferences) {
    expect(adapter.readFavorite(reference)).toBeUndefined()
    expect(adapter.setFavorite(reference, true)).toBeNull()
  }
  expect(notifyFavoriteChanged).not.toHaveBeenCalled()
})
