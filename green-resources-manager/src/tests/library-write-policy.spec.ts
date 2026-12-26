// @vitest-environment node
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { expect, it } from 'vitest'
import { createSchemaDbFile, insertResourceRow } from './helpers/favorites-fixtures'

const require = createRequire(import.meta.url)
const sqlite = require('../../electron/database/sqlite')
const policy = require('../../electron/database/library-policy-repository')

it('rechecks a newly protected source and rejects forged general labels before page or resource writes', async () => {
  const fixture = createSchemaDbFile()
  const db = new Database(fixture.dbPath)
  sqlite.__setTestDbPath(fixture.dbPath)
  try {
    db.pragma('user_version = 8')
    policy.ensureLibraryPolicySchema(db)
    const source = join(fixture.dir, 'synthetic-source')
    mkdirSync(source)
    const resourcePath = join(source, 'PRIVATE_CANARY_7429.mp4')
    writeFileSync(resourcePath, 'synthetic')
    policy.setSourceRule(db, source, 'general')
    const candidate = { id: 'canary', resourceType: 'video', resourcePath, contentRating: 'general' }
    policy.setSourceRule(db, source, 'protected')
    expect(await sqlite.addResourceToPage('videos', 'video', candidate))
      .toMatchObject({ ok: false, code: 'SOURCE_PROTECTED' })
    expect(db.prepare('SELECT count(*) AS n FROM video').get()).toEqual({ n: 0 })
    expect(db.prepare('SELECT count(*) AS n FROM videos_page').get()).toEqual({ n: 0 })
  } finally {
    sqlite.__resetTestDbPath()
    db.close()
    fixture.cleanup()
  }
})

it('requires a real confirmation command, leaves denied rows out of tags, and retains an offline legacy edit', async () => {
  const fixture = createSchemaDbFile()
  const db = new Database(fixture.dbPath)
  sqlite.__setTestDbPath(fixture.dbPath)
  try {
    db.pragma('user_version = 8')
    policy.ensureLibraryPolicySchema(db)
    db.exec(`CREATE TABLE resource_tags (
      entityKind TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL,
      tagDisplay TEXT NOT NULL, tagCanonical TEXT NOT NULL,
      PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical)
    )`)
    const source = join(fixture.dir, 'unreviewed.mp4')
    const approved = join(fixture.dir, 'approved')
    const protectedPath = join(fixture.dir, 'protected')
    mkdirSync(approved)
    mkdirSync(protectedPath)
    const known = join(approved, 'public.mp4')
    const hidden = join(protectedPath, 'PRIVATE_CANARY_7429.mp4')
    for (const file of [source, known, hidden]) writeFileSync(file, 'synthetic')
    policy.setSourceRule(db, approved, 'general')
    policy.setSourceRule(db, protectedPath, 'protected')
    const resource = { id: 'candidate', resourceType: 'video', resourcePath: source, contentRating: 'general', tags: ['canary'] }
    const generic = await sqlite.saveResourceToTable('video', resource)
    expect(generic).toMatchObject({ ok: false, code: 'SOURCE_REVIEW_REQUIRED' })

    const entry = (candidate: Record<string, unknown>) => ({ pageId: 'videos', resourceType: 'video', resource: candidate })
    expect(await sqlite.batchAddResourcesToPages([
      entry({ ...resource, id: 'known', resourcePath: known }), entry(resource),
    ])).toMatchObject({ ok: false, code: 'SOURCE_REVIEW_REQUIRED' })
    expect(db.prepare('SELECT count(*) AS n FROM resource_tags').get()).toEqual({ n: 0 })
    expect(db.prepare('SELECT count(*) AS n FROM video').get()).toEqual({ n: 0 })

    expect(await sqlite.batchAddResourcesToPages([{ ...entry(resource), contentRating: 'general' }]))
      .toMatchObject({ ok: true, count: 1 })
    expect(await sqlite.addResourceToPage('videos', 'video', { ...resource, id: 'manual', contentRating: undefined }))
      .toEqual({ ok: true })
    const row = db.prepare("SELECT jsonData FROM video WHERE id = 'manual'").get() as { jsonData: string }
    expect(JSON.parse(row.jsonData)).toHaveProperty('contentRating', 'general')

    expect(await sqlite.saveResourceToTable('video', {
      ...resource, id: 'hidden-media', resourcePath: known, coverPath: hidden,
    })).toMatchObject({ ok: false, code: 'SOURCE_PROTECTED' })
    expect(await sqlite.saveResourceToTable('video', {
      ...resource, resourcePath: known, filePath: hidden,
    })).toMatchObject({ ok: false, code: 'SOURCE_PROTECTED' })

    const offline = { id: 'old', resourceType: 'video', resourcePath: join(fixture.dir, 'absent.mp4'), rating: 4 }
    insertResourceRow(db, 'video', 'old', offline)
    expect(await sqlite.saveResourceToTable('video', { ...offline, name: 'renamed' })).toEqual({ ok: true })
    expect(await sqlite.saveResourceToTable('video', {
      ...offline, resourcePath: hidden, contentRating: 'general',
    })).toMatchObject({ ok: false, code: 'SOURCE_PROTECTED' })
    expect(await sqlite.saveResourceToTable('video', { id: 'metadata-only', resourceType: 'video', name: 'placeholder' }))
      .toEqual({ ok: true })
  } finally {
    sqlite.__resetTestDbPath()
    db.close()
    fixture.cleanup()
  }
})

it('validates directory proofs and current nested rules at the writing transaction', async () => {
  const fixture = createSchemaDbFile()
  const db = new Database(fixture.dbPath)
  const { prepareLibraryDirectoryProofs } = require('../../electron/services/library-write-policy')
  try {
    db.pragma('user_version = 8')
    policy.ensureLibraryPolicySchema(db)
    const root = join(fixture.dir, 'album')
    const nested = join(root, 'nested')
    mkdirSync(nested, { recursive: true })
    writeFileSync(join(nested, '001.jpg'), 'synthetic')
    policy.setSourceRule(db, root, 'general')
    const candidate = { id: 'album', resourceType: 'manga', resourcePath: root }
    const entry = { pageId: 'images', resourceType: 'manga', resource: candidate }
    const apply = db.transaction(directoryProofs => sqlite.batchAddResourcesToPagesTx(db, [entry], { directoryProofs }))
    const first = await prepareLibraryDirectoryProofs(db, [{ candidate }])
    policy.setSourceRule(db, nested, 'protected')
    expect(() => apply.immediate(first)).toThrow('SOURCE_PROTECTED')
    policy.setSourceRule(db, nested, 'remove')

    const beforeReplacement = await prepareLibraryDirectoryProofs(db, [{ candidate }])
    writeFileSync(join(nested, 'PRIVATE_CANARY_7429.jpg'), 'new source entry')
    expect(() => apply.immediate(beforeReplacement)).toThrow('FILE_CHANGED')
    expect(db.prepare('SELECT count(*) AS n FROM manga').get()).toEqual({ n: 0 })
    expect(apply.immediate(await prepareLibraryDirectoryProofs(db, [{ candidate }]))).toBe(1)
  } finally {
    db.close()
    fixture.cleanup()
  }
})
