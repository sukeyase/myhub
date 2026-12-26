// @vitest-environment node
import { createRequire } from 'node:module'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { createSchemaDbFile, insertResourceRow } from './helpers/favorites-fixtures'

const require = createRequire(import.meta.url)
const { runMigrations } = require('../../electron/database/migrations/migration-runner')
const repository = require('../../electron/database/media-group-repository')
const sqlite = require('../../electron/database/sqlite')
const policy = require('../../electron/database/library-policy-repository')

describe('ordinary library group and import invariants', () => {
  it('keeps a mixed group, a foreign member and an invalid prepared import out of the database', async () => {
    const fixture = createSchemaDbFile()
    const db = new Database(join(fixture.dir, 'groups-v8.db'))
    try {
      expect(await runMigrations(db, { backupDir: fixture.dir })).toMatchObject({ ok: true })
      const apply = (operation: () => unknown) => db.transaction(operation).immediate()
      const ordinary = policy.getLibraryPolicy(db).libraryId
      insertResourceRow(db, 'video', 'main', { id: 'main', resourceType: 'video', libraryId: ordinary })
      insertResourceRow(db, 'singleImage', 'PRIVATE_CANARY_7429', {
        id: 'PRIVATE_CANARY_7429', resourceType: 'singleImage', contentRating: 'adult',
      })
      insertResourceRow(db, 'singleImage', 'allowed', { id: 'allowed', resourceType: 'singleImage' })
      const main = { resourceId: 'main', resourceType: 'video', role: 'main' }
      const cover = { resourceId: 'allowed', resourceType: 'singleImage', role: 'cover' }
      expect(() => apply(() => repository.createGroupTx(db, {
        pageId: 'videos', members: [main, { ...cover, resourceId: 'PRIVATE_CANARY_7429' }],
      }))).toThrow('LIBRARY_POLICY_DENIED')
      expect(db.prepare('SELECT count(*) AS n FROM media_groups').get()).toEqual({ n: 0 })

      const groupId = apply(() => repository.createGroupTx(db, { pageId: 'videos', members: [main, cover] }))
      expect(() => apply(() => repository.addMemberTx(db, {
        groupId, expectedVersion: 1, resourceId: 'PRIVATE_CANARY_7429', resourceType: 'singleImage',
        role: 'gallery', libraryId: 'donor-library',
      }))).toThrow('LIBRARY_POLICY_DENIED')
      expect(db.prepare('SELECT count(*) AS n FROM media_group_members').get()).toEqual({ n: 2 })

      expect(() => apply(() => repository.applyPreparedImportTx(db, [
        { role: 'main', tableName: 'video', resourceType: 'video', resourceId: 'new', resourcePath: 'C:/synthetic/clip.mp4' },
        { role: 'gallery', tableName: 'singleImage', resourceType: 'singleImage', resourceId: 'new-still',
          resourcePath: 'C:/synthetic/PRIVATE_CANARY_7429.jpg', policy: { rating: 'unknown' } },
      ], [{ memberPayloadIndices: [0, 1] }], 'videos'))).toThrow('LIBRARY_POLICY_DENIED')
      expect(db.prepare("SELECT 1 FROM video WHERE id = 'new'").get()).toBeUndefined()

      expect(() => apply(() => sqlite.createResourceRowTx(db, {
        tableName: 'video', resourceType: 'video', resourceId: 'row-create', adult: true,
      }))).toThrow('LIBRARY_POLICY_DENIED')
      expect(db.prepare("SELECT 1 FROM video WHERE id = 'row-create'").get()).toBeUndefined()
    } finally {
      db.close()
      fixture.cleanup()
    }
  })

  it('checks all smart package classifications before creating any rows', async () => {
    const fixture = createSchemaDbFile()
    const db = new Database(join(fixture.dir, 'smart-v8.db'))
    try {
      expect(await runMigrations(db, { backupDir: fixture.dir })).toMatchObject({ ok: true })
      const apply = db.transaction((input) => repository.applySmartPackageImportTx(db, input))
      const video = { resourceType: 'video', name: 'clip.mp4', resourcePath: 'C:/synthetic/clip.mp4',
        contentRating: 'general', candidateIds: ['video'] }
      const still = { resourceType: 'singleImage', name: 'still.jpg', resourcePath: 'C:/synthetic/PRIVATE_CANARY_7429.jpg',
        candidateIds: ['still'] }
      const groups = [{ title: 'Synthetic', resourceIndices: [0, 1], mainIndex: 0, coverIndex: 1 }]
      expect(() => apply.immediate({ groups, resources: [video, { ...still, contentRating: 'adult' }] }))
        .toThrow('LIBRARY_POLICY_DENIED')
      expect(db.prepare('SELECT count(*) AS n FROM video').get()).toEqual({ n: 0 })
      expect(db.prepare('SELECT count(*) AS n FROM media_groups').get()).toEqual({ n: 0 })

      const result = apply.immediate({ groups, resources: [video, still] })
      expect(result.groupCount).toBe(1)
      const row = db.prepare('SELECT jsonData FROM video').get() as { jsonData: string }
      expect(JSON.parse(row.jsonData)).toMatchObject({ contentRating: 'general', rating: 0 })
    } finally {
      db.close()
      fixture.cleanup()
    }
  })
})
