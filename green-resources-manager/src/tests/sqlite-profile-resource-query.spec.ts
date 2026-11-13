import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { createProductionSchema } from './helpers/favorites-fixtures'

const require = createRequire(import.meta.url)
const sqlite = require('../../electron/database/sqlite')

async function withDatabase(run: (file: string) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'myhub-profile-query-'))
  const file = join(root, 'synthetic.db')
  const db = new Database(file)
  try {
    createProductionSchema(db)
  } finally {
    db.close()
  }
  sqlite.__setTestDbPath(file)
  try {
    await run(file)
  } finally {
    sqlite.__resetTestDbPath()
    rmSync(root, { recursive: true, force: true })
  }
}

describe('SQLite profile and resource reads', () => {
  it('upserts the existing profile row and preserves the previous value after failed serialization', async () => {
    await withDatabase(async () => {
      expect(await sqlite.saveSettingsToSqlite({ theme: 'b' })).toEqual({ ok: true })
      expect(await sqlite.saveUserToSqlite({ name: 'Fixture' })).toEqual({ ok: true })
      const broken: { self?: unknown } = {}
      broken.self = broken
      expect(await sqlite.saveUserToSqlite(broken)).toMatchObject({ ok: false })
      expect(await sqlite.getSettingsFromSqlite()).toMatchObject({ ok: true, settings: { theme: 'b' }, version: '0.1.0' })
      expect(await sqlite.getUserFromSqlite()).toMatchObject({ ok: true, user: { name: 'Fixture' }, version: '0.1.0' })
    })
  })

  it('keeps quotes as filter data and matches a developer only once', async () => {
    await withDatabase(async () => {
      const first = { id: 'game-a', resourceType: 'game', name: "Pilot's Record", developers: ['Studio One', 'Studio Two'] }
      const second = { id: 'game-b', resourceType: 'game', name: 'Other', developers: ['Someone'] }
      expect(await sqlite.savePageResources('games', [first, second])).toMatchObject({ ok: true })
      expect((await sqlite.getTableResources('games', { name: "Pilot's" })).map((row: { id: string }) => row.id)).toEqual(['game-a'])
      expect((await sqlite.getTableResources('games', { developer: 'Studio' })).map((row: { id: string }) => row.id)).toEqual(['game-a'])
      expect(await sqlite.getTableResources('games', { name: "' OR 1=1 --" })).toEqual([])
    })
  })
})
