import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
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

  it('reads historic profile metadata and keeps achievements after malformed input', async () => {
    await withDatabase(async file => {
      const archive = join(dirname(file), 'legacy-archive')
      const settings = join(archive, 'Settings')
      mkdirSync(settings, { recursive: true })
      const timestamp = '2026-07-21T09:00:00.000Z'
      writeFileSync(join(settings, 'settings.json'), JSON.stringify({ settings: { theme: 'd' }, timestamp, version: '0.7.5' }))
      writeFileSync(join(settings, 'user.json'), JSON.stringify({ user: { name: 'Legacy fixture' }, timestamp }))
      writeFileSync(join(settings, 'achievements.json'), JSON.stringify({
        achievements: { unlockedAchievements: { firstGame: true, secondGame: false }, lastCheckTime: timestamp },
      }))

      expect(await sqlite.migrateSettingsFromJson(archive)).toMatchObject({ ok: true })
      expect(await sqlite.getSettingsFromSqlite()).toMatchObject({ ok: true, settings: { theme: 'd' }, timestamp, version: '0.7.5' })
      expect(await sqlite.migrateUserFromJson(archive)).toMatchObject({ ok: true })
      expect(await sqlite.getUserFromSqlite()).toMatchObject({ ok: true, user: { name: 'Legacy fixture' }, timestamp, version: '0.0.0' })
      expect(await sqlite.migrateAchievementsFromJson(archive)).toMatchObject({ ok: true, migratedCount: 2 })
      writeFileSync(join(settings, 'achievements.json'), '{"achievements":{"unlockedAchievements":[]}}')
      expect(await sqlite.migrateAchievementsFromJson(archive)).toMatchObject({ ok: false })

      const db = new Database(file, { readonly: true })
      try {
        const records = db.prepare('SELECT achievementId, unlocked, unlockTime FROM achievements ORDER BY achievementId').all()
        expect(records).toEqual([
          { achievementId: 'firstGame', unlocked: 1, unlockTime: timestamp },
          { achievementId: 'secondGame', unlocked: 0, unlockTime: null },
        ])
      } finally {
        db.close()
      }
    })
  })
})
