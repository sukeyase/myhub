// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')
const sqlite = require('../../electron/database/sqlite.js')
const folders = require('../../electron/database/resource-folder-repository.js')
const scraper = require('../../electron/database/scraper-db.js')
const { setFieldLock } = require('../../electron/database/field-locks.js')
const { MIGRATIONS } = require('../../electron/database/migrations/index.js')
const CANARY = 'PRIVATE_CANARY_7429'

let root: string
let filename: string
let db: InstanceType<typeof Database>

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'myhub-s04-cleanup-'))
  filename = join(root, 'synthetic.db')
  sqlite.__setTestDbPath(filename)
  folders.__setDbFactory(() => new Database(filename))
  db = new Database(filename)
  for (const migration of MIGRATIONS) migration.up(db)
  db.exec(`
    CREATE TABLE media_playback_library (singleton, libraryId);
    CREATE TABLE catalog_interest (libraryId, resourceType, resourceId);
    CREATE TABLE catalog_resource_health (library_id, resource_type, resource_id, source_path, status);
    CREATE TABLE catalog_relations (libraryId, sourceType, sourceId, targetType, targetId, kind);
  `)
  const libraryId = randomUUID()
  db.prepare('INSERT INTO media_playback_library VALUES (1,?)').run(libraryId)
  const folder = await folders.createFolder({ id: 'root1', pageId: 'videos', resourceType: 'video', name: 'Demo' })
  expect(folder.ok).toBe(true)
  for (const [id, type, parentFolderId] of [
    ['target', 'video', 'root1'], ['peer', 'video', null], ['target', 'audio', null]
  ] as const) {
    db.prepare(`INSERT INTO "${type}" (id,jsonData) VALUES (?,?)`).run(id, JSON.stringify({
      id, resourceType: type, name: id, parentFolderId
    }))
    db.prepare('INSERT INTO catalog_interest VALUES (?,?,?)').run(libraryId, type, id)
    db.prepare('INSERT INTO catalog_resource_health VALUES (?,?,?,?,?)').run(libraryId, type, id, CANARY + '/' + type + '/' + id, 'available')
    setFieldLock(db, type, id, 'name', true)
  }
  const insertRelation = db.prepare('INSERT INTO catalog_relations VALUES (?,?,?,?,?,?)')
  insertRelation.run(libraryId, 'video', 'target', 'video', 'peer', 'episode')
  insertRelation.run(libraryId, 'video', 'peer', 'video', 'target', 'guide')
  insertRelation.run(libraryId, 'audio', 'target', 'video', 'peer', 'soundtrack')
})

afterEach(() => {
  folders.__resetDbFactory()
  sqlite.__resetTestDbPath()
  db?.close()
  if (root) rmSync(root, { recursive: true, force: true })
})

function readCounts() {
  return ['video', 'audio', 'catalog_interest', 'catalog_resource_health', 'catalog_relations', 'catalog_field_locks']
    .map(table => db.prepare(`SELECT count(*) FROM "${table}"`).pluck().get())
}

function expectTargetRemoved() {
  expect(readCounts()).toEqual([1, 1, 2, 2, 1, 2])
  expect(db.prepare('SELECT source_path FROM catalog_resource_health ORDER BY source_path').pluck().all())
    .toEqual([CANARY + '/audio/target', CANARY + '/video/peer'])
  expect(db.prepare('SELECT sourceType, sourceId FROM catalog_relations').get())
    .toEqual({ sourceType: 'audio', sourceId: 'target' })
}

it('clears catalog data when the ordinary delete API commits', async () => {
  expect(await sqlite.deleteResourceFromTable('video', 'target')).toEqual({ ok: true })
  expectTargetRemoved()
})

it('clears catalog data when the folder API purges its child records', async () => {
  const preview = await folders.getFolderDeletePreview('root1')
  expect(preview.ok).toBe(true)
  const result = await folders.deleteFolder({
    folderId: 'root1', strategy: 'purge-records', previewToken: preview.data.previewToken
  })
  expect(result.ok).toBe(true)
  expectTargetRemoved()
})

it('preserves catalog data when replacing or clearing the scraper library', async () => {
  expect(await scraper.scraperDbImportFromArchive({}, filename)).toEqual({ ok: true, count: 3 })
  expect(await scraper.scraperDbImportFromArchive({}, filename)).toEqual({ ok: true, count: 3 })
  expect(await scraper.scraperDbClear()).toEqual({ ok: true })
  expect(await scraper.scraperDbGetAll()).toEqual({ ok: true, data: [] })
  expect(readCounts()).toEqual([2, 1, 3, 3, 3, 3])
})
