// @vitest-environment node
import { createRequire } from 'node:module'
import Database from 'better-sqlite3'
import { expect, it } from 'vitest'
import { createSchemaDbFile, insertResourceRow } from './helpers/favorites-fixtures'

const require = createRequire(import.meta.url)
const policy = require('../../electron/database/library-policy-repository')
const favorites = require('../../electron/database/favorites-repository')

it('rejects a foreign library when the active library has the same resource ID', () => {
  const fixture = createSchemaDbFile()
  const db = new Database(fixture.dbPath)
  try {
    db.pragma('user_version = 8')
    const { libraryId } = policy.getLibraryPolicy(db)
    insertResourceRow(db, 'video', 'same', { id: 'same', resourceType: 'video', name: 'PRIVATE_CANARY_7429', isFavorite: false })
    const requested = { libraryId: 'other-library', resourceType: 'video', resourceId: 'same', isFavorite: true }
    const result = favorites.setFavorite(requested, { openDatabase: () => new Database(fixture.dbPath) })
    expect(result).toMatchObject({ ok: false, code: 'LIBRARY_POLICY_DENIED' })
    const active = favorites.setFavorite({ ...requested, libraryId }, { openDatabase: () => new Database(fixture.dbPath) })
    expect(active).toMatchObject({ ok: true })
  } finally {
    db.close()
    fixture.cleanup()
  }
})
