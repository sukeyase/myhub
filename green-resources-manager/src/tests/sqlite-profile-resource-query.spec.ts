import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { createProductionSchema } from './helpers/favorites-fixtures'

const require = createRequire(import.meta.url)
const sqlite = require('../../electron/database/sqlite')

async function withDatabase(run: () => Promise<void>) {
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
    await run()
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

  it('creates defaults only for a confirmed missing settings row and applies the requested field atomically', async () => {
    await withDatabase(async () => {
      const missing = await sqlite.getSettingsFromSqlite()
      expect(missing).toMatchObject({ ok: false, code: 'SETTINGS_NOT_FOUND' })
      expect(await sqlite.patchSettingsToSqlite([
        { op: 'set', path: ['sortSettings', 'videos'], value: 'recent' },
      ])).toMatchObject({ ok: false, code: 'SETTINGS_NOT_FOUND' })

      const defaults = { theme: 'd', lastView: 'home', sortSettings: { games: 'playtime' } }
      const created = await sqlite.patchSettingsToSqlite([
        { op: 'set', path: ['sortSettings', 'videos'], value: 'recent' },
      ], defaults)
      expect(created).toMatchObject({
        ok: true,
        appearanceChanged: false,
        settings: { theme: 'd', lastView: 'home', sortSettings: { games: 'playtime', videos: 'recent' } },
      })
    })
  })

  it('serializes overlapping field patches against the latest SQLite settings record', async () => {
    await withDatabase(async () => {
      await sqlite.saveSettingsToSqlite({
        theme: 'd',
        lastView: 'home',
        sortSettings: { games: 'playtime', videos: 'name' },
        appearance: { themeId: 'd', density: 'comfortable' },
      })
      const [sort, route] = await Promise.all([
        sqlite.patchSettingsToSqlite([
          { op: 'set', path: ['sortSettings', 'videos'], value: 'recent' },
        ]),
        sqlite.patchSettingsToSqlite([
          { op: 'set', path: ['lastView'], value: 'favorites' },
          { op: 'set', path: ['appearance', 'themeId'], value: 'a' },
        ]),
      ])

      expect(sort.ok).toBe(true)
      expect(route.ok).toBe(true)
      expect(await sqlite.getSettingsFromSqlite()).toMatchObject({
        ok: true,
        settings: {
          theme: 'd',
          lastView: 'favorites',
          sortSettings: { games: 'playtime', videos: 'recent' },
          appearance: { themeId: 'a', density: 'comfortable' },
        },
      })
    })
  })

  it('does not replace a malformed existing settings row after a failed patch read', async () => {
    await withDatabase(async () => {
      const Database = (await import('better-sqlite3')).default
      const file = sqlite.getDatabasePath()
      const db = new Database(file)
      try {
        db.prepare('INSERT OR REPLACE INTO settings (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)')
          .run('main', '{broken', 'kept-time', 'kept-version')
      } finally { db.close() }

      expect(await sqlite.patchSettingsToSqlite([
        { op: 'set', path: ['sortSettings', 'videos'], value: 'recent' },
      ], { theme: 'auto' })).toMatchObject({ ok: false, code: 'SETTINGS_INVALID' })

      const verify = new Database(file)
      try {
        expect(verify.prepare('SELECT jsonData, timestamp, version FROM settings WHERE id = ?').get('main'))
          .toEqual({ jsonData: '{broken', timestamp: 'kept-time', version: 'kept-version' })
      } finally { verify.close() }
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
