// @vitest-environment node
import { createRequire } from 'node:module'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { expect, it } from 'vitest'
import { createSchemaDbFile, insertResourceRow } from './helpers/favorites-fixtures'

const require = createRequire(import.meta.url)
const { runMigrations } = require('../../electron/database/migrations/migration-runner')
const { createMediaPlaybackService } = require('../../electron/database/media-playback')
const { createMediaBookmarks } = require('../../electron/database/media-bookmarks')
const { createLibraryAccessAuthority } = require('../../electron/services/library-access-context')
const policy = require('../../electron/database/library-policy-repository')
const sqlite = require('../../electron/database/sqlite')
const favorites = require('../../electron/database/favorites-repository')
const category = require('../../electron/database/category-repository')
const dossier = require('../../electron/database/dossier-repository')
const facet = require('../../electron/database/facet-index-repository')
const cover = require('../../electron/database/cover-override-repository')

it('keeps actual favorite, tag, playback and bookmark data separate across two ordinary libraries and denies B', async () => {
  const fixture = createSchemaDbFile()
  const dbA = new Database(join(fixture.dir, 'A.db'))
  const dbC = new Database(join(fixture.dir, 'C.db'))
  let activePath = dbA.name
  const playback = createMediaPlaybackService({ Database, resolveDatabasePath: () => activePath })
  const bookmarks = createMediaBookmarks({ Database, resolveDatabasePath: () => activePath })
  const key = { resourceType: 'video', resourceId: 'same' }
  try {
    for (const db of [dbA, dbC]) {
      expect(await runMigrations(db, { backupDir: fixture.dir })).toMatchObject({ ok: true })
    }
    const seed = async (db: Database.Database, label: string, tags: string[]) => {
      sqlite.__setTestDbPath(db.name)
      expect(await sqlite.saveResourceToTable('video', {
        id: key.resourceId, resourceType: key.resourceType, name: label, tags,
      })).toMatchObject({ ok: true })
    }
    await seed(dbA, 'Old ordinary A', ['alpha'])
    expect(dbA.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'library_policy'").get()).toBeUndefined()
    expect(playback.getLibraryId()).toMatchObject({ ok: true })
    const oldPlaybackId = playback.getLibraryId().libraryId
    sqlite.__setTestDbPath(dbA.name)
    expect(await sqlite.initializeDatabase({ backupDir: fixture.dir })).toMatchObject({ ok: true })
    expect(policy.getLibraryPolicy(dbA)).toEqual({ libraryId: oldPlaybackId, reviewState: 'pending' })

    const ordinaryC = policy.getLibraryPolicy(dbC)
    expect(ordinaryC.reviewState).toBe('completed')
    expect(ordinaryC.libraryId).not.toBe(oldPlaybackId)
    await seed(dbC, 'Second ordinary C', ['beta'])

    const authority = createLibraryAccessAuthority()
    const context = (libraryId: string, capabilities: string[]) => authority.createContext({
      libraryId, capabilities, expiresAt: Date.now() + 60_000,
    })
    const refA = { ...key, libraryId: oldPlaybackId }
    const refC = { ...key, libraryId: ordinaryC.libraryId }
    const contextA = context(refA.libraryId, ['read', 'write'])
    const contextC = context(refC.libraryId, ['read', 'write'])
    const refB = { ...key, libraryId: 'In-memory restricted B' }
    const contextB = context(refB.libraryId, ['read'])
    const trustedA = authority.createResourceRef(contextA, refA)
    const trustedC = authority.createResourceRef(contextC, refC)
    const trustedB = authority.createResourceRef(contextB, refB)
    expect(authority.assertAccess(contextA, trustedA, 'write')).toBe(trustedA)
    expect(() => authority.assertAccess(contextC, trustedA, 'write')).toThrow('LIBRARY_ACCESS_DENIED')
    expect(() => authority.assertAccess(contextB, trustedB, 'write')).toThrow('LIBRARY_ACCESS_DENIED')

    const favorite = (reference: typeof refA, isFavorite: boolean) => favorites.setFavorite(
      { ...reference, isFavorite }, { openDatabase: () => new Database(activePath) },
    )
    const sample = (lease: string, sequence: number, positionMs: number) =>
      playback.update({ lease, sequence, positionMs, durationMs: 90_000, completed: false }, 'device')
    const list = (reference: typeof refA) => bookmarks.run(reference, 'list').bookmarks.map((bookmark: { label: string }) => bookmark.label)

    expect(favorite(refA, true)).toMatchObject({ ok: true })
    const leaseA = playback.begin({ ...refA, owner: 'device' }).lease
    expect(sample(leaseA, 1, 1000)).toMatchObject({ ok: true })
    expect(bookmarks.run(refA, 'add', { label: 'A bookmark', positionMs: 1234 })).toMatchObject({ ok: true })

    for (const state of ['skipped', 'active', 'completed']) policy.setReviewState(dbA, state)
    authority.invalidateLibrary(refA.libraryId)
    expect(() => authority.assertAccess(contextA, trustedA, 'write')).toThrow('LIBRARY_ACCESS_DENIED')
    const next = context(refA.libraryId, ['write'])
    expect(authority.assertAccess(next, authority.createResourceRef(next, refA), 'write').libraryId).toBe(refA.libraryId)
    expect(authority.assertAccess(contextC, trustedC, 'write')).toBe(trustedC)

    activePath = dbC.name
    expect(favorite(refA, true)).toMatchObject({ ok: false, code: 'LIBRARY_POLICY_DENIED' })
    expect(favorite(refB, true)).toMatchObject({ ok: false, code: 'LIBRARY_POLICY_DENIED' })
    expect(sample(leaseA, 2, 2000)).toMatchObject({ ok: false, code: 'PROFILE_CHANGED' })
    expect(playback.begin({ ...refB, owner: 'device' })).toMatchObject({ ok: false, code: 'PROFILE_CHANGED' })
    expect(bookmarks.run(refA, 'add', { label: 'foreign', positionMs: 2010 })).toMatchObject({ ok: false, code: 'PROFILE_CHANGED' })
    expect(bookmarks.run(refB, 'add', { label: 'PRIVATE_CANARY_7429', positionMs: 2010 })).toMatchObject({ ok: false, code: 'PROFILE_CHANGED' })
    expect(favorite(refC, false)).toMatchObject({ ok: true })
    const leaseC = playback.begin({ ...refC, owner: 'device' }).lease
    expect(sample(leaseC, 1, 8000)).toMatchObject({ ok: true })
    expect(bookmarks.run(refC, 'add', { label: 'C bookmark', positionMs: 8100 })).toMatchObject({ ok: true })
    expect(playback.readProgress(refC)).toMatchObject({ ok: true, progress: { positionMs: 8000 } })
    expect(list(refC)).toEqual(['C bookmark'])

    activePath = dbA.name
    expect(playback.readProgress(refA)).toMatchObject({ ok: true, progress: { positionMs: 1000 } })
    expect(list(refA)).toEqual(['A bookmark'])
    const read = (db: Database.Database) => JSON.parse((db.prepare('SELECT jsonData FROM video WHERE id=?').get('same') as { jsonData: string }).jsonData)
    expect(read(dbA)).toMatchObject({ name: 'Old ordinary A', isFavorite: true })
    expect(read(dbC)).toMatchObject({ name: 'Second ordinary C', isFavorite: false })
    expect(dbA.prepare('SELECT tagCanonical FROM resource_tags WHERE resourceId=?').all('same')).toEqual([{ tagCanonical: 'alpha' }])
    expect(dbC.prepare('SELECT tagCanonical FROM resource_tags WHERE resourceId=?').all('same')).toEqual([{ tagCanonical: 'beta' }])
  } finally {
    sqlite.__resetTestDbPath()
    dbA.close()
    dbC.close()
    fixture.cleanup()
  }
})

it('guards existing category, dossier, facet and cover relationship writers without changing legitimate writes', async () => {
  const fixture = createSchemaDbFile()
  const db = new Database(join(fixture.dir, 'relations.db'))
  try {
    expect(await runMigrations(db, { backupDir: fixture.dir })).toMatchObject({ ok: true })
    const { libraryId } = policy.getLibraryPolicy(db)
    const id = 'same'
    insertResourceRow(db, 'video', id, { id, resourceType: 'video', name: 'Local', tags: ['Label'] })
    const cases = {
      local: { resourceType: 'video', resourceId: id, libraryId },
      foreign: { resourceType: 'video', resourceId: id, libraryId: 'other' },
    }
    category.__setDbFactory(() => new Database(db.name))
    const categoryId = category.createCategory({ displayName: 'Local category', libraryId }).data.category.id
    expect(category.addMembers({ categoryId, members: [cases.foreign] })).toMatchObject({ ok: false, code: 'LIBRARY_POLICY_DENIED' })
    expect(category.applyMembers({ members: [cases.foreign], addCategoryIds: [categoryId], removeCategoryIds: [] }))
      .toMatchObject({ ok: false, code: 'LIBRARY_POLICY_DENIED' })
    expect(db.prepare('SELECT count(*) AS n FROM category_members').get()).toEqual({ n: 0 })
    expect(category.addMembers({ categoryId, members: [cases.local] })).toMatchObject({ ok: true })
    expect(category.removeMembers({ categoryId, members: [cases.foreign] }))
      .toMatchObject({ ok: false, code: 'LIBRARY_POLICY_DENIED' })
    expect(db.prepare('SELECT count(*) AS n FROM category_members').get()).toEqual({ n: 1 })

    const entity = { ...cases.local, entityKind: 'resource' }
    const invalid = dossier.create(db, { kind: 'creator', title: 'Foreign', entities: [{ ...cases.foreign, entityKind: 'resource' }] })
    expect(invalid).toMatchObject({ success: false, error: 'LIBRARY_POLICY_DENIED' })
    const created = dossier.create(db, { kind: 'creator', title: 'Local dossier', entities: [entity] })
    expect(created).toMatchObject({ success: true })
    expect(dossier.attach(db, created.item.id, [{ ...entity, libraryId: 'other' }]))
      .toMatchObject({ success: false, error: 'LIBRARY_POLICY_DENIED' })

    const term = { kind: 'tag', value: 'Label', scope: 'private', pinned: true }
    expect(facet.pin(db, { ...term, libraryId })).toEqual({ ok: true })
    expect(facet.pin(db, { ...term, pinned: false, libraryId: 'other' })).toMatchObject({ ok: false, code: 'LIBRARY_POLICY_DENIED' })
    expect(db.prepare("SELECT pinned FROM resource_facet_meta WHERE scope='metadata' AND kind='tag' AND value='label'").get())
      .toEqual({ pinned: 1 })

    const target = { targetKind: 'resource', targetType: 'video', targetId: id }
    cover.ensureCoverOverrideSchema(db, target)
    const row = { ...target, coverFileName: null, sourceResourceType: 'video', sourceResourceId: id,
      focalX: 50, focalY: 18, width: null, height: null, aspectRatio: null, updatedAtMs: 1 }
    expect(() => cover.writeCoverOverride(db, { ...row, sourceLibraryId: 'other' })).toThrow('LIBRARY_POLICY_DENIED')
    expect(cover.readCoverOverride(db, target)).toBeNull()
    cover.writeCoverOverride(db, { ...row, libraryId, sourceLibraryId: libraryId })
    expect(cover.readCoverOverride(db, target)).toMatchObject({ targetId: id, sourceResourceId: id })
    expect(() => cover.deleteCoverOverride(db, { ...target, libraryId: 'other' })).toThrow('LIBRARY_POLICY_DENIED')
  } finally {
    category.__resetDbFactory()
    db.close()
    fixture.cleanup()
  }
})
