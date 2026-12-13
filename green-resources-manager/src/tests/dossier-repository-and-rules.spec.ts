// @vitest-environment node
import Database from 'better-sqlite3'
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createTempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const dossiers = require('../../electron/database/dossier-repository')
const facets = require('../../electron/database/facet-index-repository')
const { MIGRATIONS } = require('../../electron/database/migrations')
const { inspectOpenDatabase } = require('../../electron/services/database-restore-semantic-inspection')

function fixture() {
  const db = new Database(':memory:')
  for (const migration of MIGRATIONS) {
    db.transaction(() => {
      migration.up(db)
      db.pragma('user_version = ' + migration.version)
    })()
  }
  return db
}

function save(db: Database.Database, table: 'games' | 'manga' | 'video' | 'videoFolder' | 'audio', id: string, data: object) {
  db.prepare('INSERT OR REPLACE INTO "' + table + '"(id,jsonData,timestamp) VALUES (?,?,?)')
    .run(id, JSON.stringify(data), '2025-01-01')
}

describe('dossier storage and rules', () => {
  it('retains the original dossier after validation failure and reads back the complete retry', () => {
    const db = fixture()
    try {
      save(db, 'manga', 'art', { name: 'Portrait', actors: ['Hero'], coverPath: 'fixture.png' })
      const original = dossiers.create(db, { kind: 'character', title: 'Original' }).item
      const related = dossiers.create(db, { kind: 'work', title: 'Related' }).item
      const source = { resourceType: 'manga', resourceId: 'art', cropPosition: '40% 25%' }
      const fields = {
        kind: 'creator', title: 'Updated', subtitle: 'Second title', aliases: ['Alias'],
        avatarSource: source, bannerSource: { ...source, cropPosition: '65% 50%' },
        attributes: [{ label: 'Origin', value: 'Notebook' }], bioText: 'Note\nSecond line',
        tags: ['Tag'], relatedDossierIds: [related.id], rating: 4, pinned: true,
        rules: [{ ruleKind: 'facet', dimension: 'character', canonical: 'hero' }, { ruleKind: 'keyword', keyword: 'portrait' }],
      }
      expect(dossiers.update(db, original.id, { ...fields, rating: 6 })).toEqual({ success: false, error: 'INVALID_INPUT' })
      expect(dossiers.get(db, original.id)).toMatchObject({ item: { title: 'Original', rules: [], relatedDossierIds: [] } })
      expect(dossiers.update(db, original.id, fields)).toMatchObject({ success: true })
      expect(dossiers.get(db, original.id)).toMatchObject({ item: {
        ...fields, id: original.id, createdAt: original.createdAt, counts: { manga: 1 },
        avatarResource: { resourceId: 'art' }, bannerResource: { resourceId: 'art' },
        relatedDossiers: [{ id: related.id }],
      } })
      expect(dossiers.update(db, original.id, {
        avatarSource: null, bannerSource: null, attributes: [], relatedDossierIds: [], rules: [],
      })).toMatchObject({ success: true })
      expect(dossiers.get(db, original.id)).toMatchObject({ item: {
        title: 'Updated', avatarSource: null, bannerSource: null, attributes: [], rules: [], relatedDossierIds: [],
      } })
      expect(dossiers.list(db).total).toBe(2)
      expect(db.pragma('user_version', { simple: true })).toBe(8)
    } finally { db.close() }
  })
  it('creates all three dossier kinds and searches aliases, pins, and reverse links', () => {
    const db = fixture()
    try {
      const creator = dossiers.create(db, { kind: 'creator', title: 'Artist', aliases: ['ＡＲＴ'] }).item
      const work = dossiers.create(db, { kind: 'work', title: 'Saga', subtitle: 'Project', relatedDossierIds: [creator.id] }).item
      const character = dossiers.create(db, { kind: 'character', title: 'Hero', pinned: true,
        rating: 3, attributes: [{ label: 'Birthday', value: 'June' }], bioText: 'Line 1\nLine 2', tags: ['classic'] }).item
      expect(dossiers.list(db, { query: 'art', kind: 'creator' })).toMatchObject({ total: 1, items: [{ id: creator.id }] })
      expect(dossiers.list(db, { pinned: true })).toMatchObject({ total: 1, items: [{ id: character.id }] })
      expect(dossiers.findByFacet(db, 'creator', 'art')).toMatchObject({ item: { id: creator.id } })
      expect(dossiers.findByFacet(db, 'creator', 'arti')).toMatchObject({ item: null })
      expect(dossiers.get(db, creator.id)).toMatchObject({ item: { relatedDossiers: [{ id: work.id }] } })
      expect(dossiers.get(db, work.id)).toMatchObject({ item: { relatedDossiers: [{ id: creator.id }] } })
      expect(dossiers.update(db, character.id, { title: 'New name', rating: 5 })).toMatchObject({
        item: { title: 'New name', rating: 5, bioText: 'Line 1\nLine 2' },
      })
      expect(dossiers.remove(db, creator.id)).toEqual({ success: true })
      expect(dossiers.get(db, work.id)).toMatchObject({ item: { relatedDossiers: [], relatedDossierIds: [] } })
      expect(dossiers.get(db, creator.id)).toEqual({ success: false, error: 'NOT_FOUND' })
    } finally { db.close() }
  })

  it('drafts and suggests from the first v8 read, merging rule results and retaining explicit roles in pages', () => {
    const db = fixture()
    try {
      save(db, 'manga', 'shared', { name: 'Hero Sketch', actors: ['Hero'], author: 'Painter', series: 'Story', coverPath: 'fixture.png' })
      save(db, 'video', 'shared', { name: 'Hero Trailer', actors: ['Hero'], creator: 'Painter', series: 'Story' })
      save(db, 'games', 'game', { name: 'Game', tags: ['hero outfit'] })
      db.prepare('INSERT INTO media_groups VALUES (?,?,?,?,?,?,?)')
        .run('package', 'images', 'key', 'Sketch package', 1, '2025-01-01', '2025-01-01')
      db.prepare('INSERT INTO media_group_members VALUES (?,?,?,?,?,?,?,?)')
        .run('member', 'package', 'manga', 'shared', 'cover', 0, '2025-01-01', '2025-01-01')
      const resource = { entityKind: 'resource', resourceType: 'manga', resourceId: 'shared' }
      const group = { entityKind: 'media_group', groupId: 'package' }
      expect(dossiers.draftFromResources(db, [resource])).toMatchObject({
        draft: { input: { title: 'Hero', subtitle: 'Story', kind: 'character',
          rules: [{ ruleKind: 'facet', dimension: 'character', canonical: 'hero' }] },
        candidates: [{ coverPath: 'fixture.png' }] },
      })
      expect(dossiers.draftFromResources(db, [group]).draft.candidates).toEqual(expect.arrayContaining([
        expect.objectContaining({ resourceType: 'manga', resourceId: 'shared' }),
      ]))
      expect(dossiers.suggestFromLibrary(db).items).toEqual(expect.arrayContaining([
        expect.objectContaining({ canonical: 'hero', count: 2, kind: 'character' }),
        expect.objectContaining({ canonical: 'painter', count: 2, kind: 'creator' }),
        expect.objectContaining({ canonical: 'story', count: 2, kind: 'work' }),
      ]))
      const item = dossiers.create(db, {
        title: 'Hero', kind: 'character', avatarSource: { resourceType: 'manga', resourceId: 'shared', cropPosition: '55% 20%' },
        entities: [{ ...resource, role: 'featured' }, { ...group, role: 'attachment' }],
        rules: [{ ruleKind: 'facet', dimension: 'character', canonical: 'hero' }, { ruleKind: 'keyword', keyword: 'hero' }],
      }).item
      expect(item).toMatchObject({ avatarResource: { coverPath: 'fixture.png' },
        counts: { manga: 1, games: 1, video: 1, mediaGroup: 1 } })
      expect(dossiers.suggestFromLibrary(db).items.some((entry: { canonical: string }) => entry.canonical === 'hero')).toBe(false)
      expect(dossiers.attach(db, item.id, [resource])).toEqual({ success: true })
      expect(dossiers.resources(db, item.id, { limit: 1 })).toMatchObject({
        total: 4, items: [{ resourceType: 'manga', role: 'featured', automatic: false }],
      })
      expect(dossiers.resources(db, item.id, { mediaType: 'attachments' })).toMatchObject({
        total: 1, items: [{ resourceType: 'mediaGroup', entityKind: 'group', resourceId: 'package' }],
      })
      expect(dossiers.resources(db, item.id, { mediaType: 'video' })).toMatchObject({
        total: 1, items: [{ resourceType: 'video', automatic: true }],
      })
      save(db, 'audio', 'episode', { resourceType: 'audioFolder', name: 'New', actors: 'Hero' })
      expect(dossiers.resources(db, item.id)).toMatchObject({ total: 5 })
      db.prepare('DELETE FROM manga WHERE id=?').run('shared')
      expect(dossiers.resources(db, item.id)).toMatchObject({ total: 4 })
      expect(facets.rebuild(db).ok).toBe(true)
      expect(dossiers.resources(db, item.id)).toMatchObject({ total: 4 })
    } finally { db.close() }
  })

  it('resolves resource containers without substituting a same-identity logical folder', () => {
    const db = fixture()
    try {
      const video = { entityKind: 'resource', resourceType: 'videoFolder', resourceId: 'v' }
      const audio = { entityKind: 'resource', resourceType: 'audioFolder', resourceId: 'a' }
      save(db, 'videoFolder', 'v', { name: 'Video container', resourceType: 'videoFolder', coverPath: 'video.png' })
      save(db, 'audio', 'a', { name: 'Audio container', resourceType: 'audioFolder' })
      db.prepare('INSERT INTO resource_folders(id,pageId,resourceType,jsonData) VALUES (?,?,?,?)')
        .run('v', 'animation', 'videoFolder', JSON.stringify({ name: 'Logical folder', coverPath: 'folder.png' }))

      expect(dossiers.draftFromResources(db, [video, audio]).success).toBe(true)
      const item = dossiers.create(db, { kind: 'work', title: 'Containers',
        avatarSource: { resourceType: 'videoFolder', resourceId: 'v' }, entities: [video] }).item
      expect(item.avatarResource).toMatchObject({ entityKind: 'resource', coverPath: 'video.png' })
      expect(dossiers.attach(db, item.id, [audio])).toEqual({ success: true })
      expect(dossiers.resources(db, item.id)).toMatchObject({ total: 2 })

      db.prepare('DELETE FROM videoFolder WHERE id=?').run('v')
      expect(dossiers.resources(db, item.id)).toMatchObject({ total: 1, items: [{ resourceType: 'audioFolder' }] })
      expect(dossiers.get(db, item.id).item.avatarResource).toBeUndefined()
      expect(dossiers.draftFromResources(db, [video])).toEqual({ success: false, error: 'NOT_FOUND' })
      expect(dossiers.attach(db, item.id, [video])).toEqual({ success: false, error: 'NOT_FOUND' })
    } finally { db.close() }
  })

  it('honors JSON tag removal while still matching authoritative plain and namespaced tags', () => {
    const db = fixture()
    try {
      save(db, 'games', 'g', { name: 'Game', tags: ['obsolete', '主角: Mira'] })
      const plain = dossiers.create(db, { kind: 'work', title: 'Plain tag',
        rules: [{ ruleKind: 'keyword', keyword: 'obsolete' }] }).item
      const namespaced = dossiers.create(db, { kind: 'character', title: 'Namespaced tag',
        rules: [{ ruleKind: 'keyword', keyword: 'mira' }] }).item
      const insertTag = db.prepare('INSERT INTO resource_tags VALUES (?,?,?,?,?)')
      insertTag.run('resource', 'games', 'g', 'obsolete', 'obsolete')
      insertTag.run('resource', 'games', 'g', '主角: Mira', '主角: mira')
      for (const item of [plain, namespaced]) {
        expect(dossiers.resources(db, item.id)).toMatchObject({ total: 1 })
      }

      save(db, 'games', 'g', { name: 'Game', tags: ['主角: Mira'] })
      expect(db.prepare('SELECT COUNT(*) FROM resource_tags').pluck().get()).toBe(2)
      expect(dossiers.resources(db, plain.id)).toMatchObject({ total: 0, items: [] })
      expect(dossiers.resources(db, namespaced.id)).toMatchObject({ total: 1 })
      const creditOnly = dossiers.create(db, { kind: 'character', title: 'Structured credit',
        rules: [{ ruleKind: 'keyword', keyword: 'credit only' }] }).item
      save(db, 'games', 'g', { name: 'Game', actors: ['Credit Only'], tags: [] })
      expect(dossiers.resources(db, creditOnly.id)).toMatchObject({ total: 0 })
      for (const item of [plain, namespaced]) {
        expect(dossiers.resources(db, item.id)).toMatchObject({ total: 0, items: [] })
      }
      expect(dossiers.get(db, plain.id).item.counts).toEqual({})
      expect(facets.rebuild(db).ok).toBe(true)
      expect(dossiers.resources(db, namespaced.id)).toMatchObject({ total: 0 })
      expect(db.pragma('user_version', { simple: true })).toBe(8)
    } finally { db.close() }
  })

  it('keeps optional tables at v8 and neither deletes resource rows nor opens their file paths', async () => {
    const db = fixture()
    const temp = createTempDir()
    try {
      const file = join(temp.path, 'resource.txt')
      writeFileSync(file, 'owned fixture')
      const snapshot = join(temp.path, 'legacy.sqlite')
      expect(db.prepare("SELECT name FROM sqlite_master WHERE name='resource_dossiers'").get()).toBeUndefined()
      await db.backup(snapshot)
      const legacy = new Database(snapshot, { fileMustExist: true })
      try {
        expect(inspectOpenDatabase(legacy)).toMatchObject({ ok: true, schemaVersion: 8 })
        expect(dossiers.list(legacy)).toEqual({ success: true, items: [], total: 0 })
        expect(legacy.pragma('user_version', { simple: true })).toBe(8)
      } finally { legacy.close() }
      save(db, 'games', 'g', { name: 'Game', resourcePath: file })
      const entity = { entityKind: 'resource', resourceType: 'games', resourceId: 'g' }
      expect(dossiers.create(db, { title: 'Invalid', kind: 'work', entities: [entity, { ...entity, resourceId: 'missing' }] }))
        .toEqual({ success: false, error: 'NOT_FOUND' })
      expect(dossiers.list(db)).toMatchObject({ total: 0 })
      const item = dossiers.create(db, { title: 'Game', kind: 'work', entities: [entity] }).item
      const populated = join(temp.path, 'populated.sqlite')
      await db.backup(populated)
      const restored = new Database(populated, { fileMustExist: true })
      try {
        expect(inspectOpenDatabase(restored)).toMatchObject({ ok: true, schemaVersion: 8 })
        expect(dossiers.resources(restored, item.id)).toMatchObject({ total: 1 })
        expect(restored.pragma('user_version', { simple: true })).toBe(8)
      } finally { restored.close() }
      expect(dossiers.remove(db, item.id)).toEqual({ success: true })
      expect(db.prepare('SELECT id FROM games WHERE id=?').get('g')).toEqual({ id: 'g' })
      expect(readFileSync(file, 'utf8')).toBe('owned fixture')
      expect(db.pragma('user_version', { simple: true })).toBe(8)
    } finally { db.close(); temp.cleanup() }
  })
})
