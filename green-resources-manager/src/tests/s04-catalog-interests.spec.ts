// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { afterEach, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3-multiple-ciphers/win32-x64')
const { PRIVATE_RESOURCES_SCHEMA } = require('../../electron/private/private-import.js')
const opened: Array<{ close(): void }> = []
const CANARY = 'PRIVATE_CANARY_7429'

afterEach(() => {
  for (const db of opened.splice(0)) db.close()
})

function setup(scope: 'private' | 'public') {
  const { createCatalogInterests } = require('../../electron/services/catalog-interests.js')
  const db = new Database(':memory:')
  opened.push(db)
  const libraryId = randomUUID()
  const ref = (resourceId: string, resourceType = 'video') => ({ libraryId, resourceType, resourceId })
  const privateScope = scope === 'private'
  db.exec(privateScope
    ? PRIVATE_RESOURCES_SCHEMA + '; CREATE TABLE private_library (singleton, library_id)'
    : "CREATE TABLE media_playback_library (singleton, libraryId); CREATE TABLE video (id PRIMARY KEY, jsonData);" +
      "CREATE TABLE library_policy (singleton, reviewState); INSERT INTO library_policy VALUES (1, 'completed')")
  db.prepare('INSERT INTO ' + (privateScope ? 'private_library' : 'media_playback_library') + ' VALUES (1,?)').run(libraryId)
  for (const id of ['same', 'peer', 'pending']) {
    const name = privateScope ? CANARY + '-' + id : 'Public ' + id
    if (privateScope) {
      db.prepare('INSERT INTO private_resources VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(
        id, libraryId, 'X:/synthetic/' + id, id, name, 'video', id === 'pending' ? 'unknown' : 'general',
        'reference', null, 1, JSON.stringify({ tags: ['shared'], createdAt: new Date().toISOString() })
      )
    } else {
      db.prepare('INSERT INTO video VALUES (?,?)').run(id, JSON.stringify({
        resourceType: 'video', name, tags: ['shared'], contentRating: id === 'pending' ? 'unknown' : 'general'
      }))
    }
  }
  let locked = false
  const open = () => createCatalogInterests({
    libraryId, scope, withDatabase: (fn: (db: unknown) => unknown) => fn(db),
    assertCurrent: () => { if (locked) throw Object.assign(new Error('PRIVATE_LOCKED'), { code: 'PRIVATE_LOCKED' }) }
  })
  return { ref, open, db, ...open(), lock: () => { locked = true } }
}

it('lists and removes typed links only within the active reviewed library', () => {
  const local = setup('private')
  const ordinary = setup('public')
  const edge = { action: 'link', ref: local.ref('same'), target: local.ref('peer'), kind: 'episode' }
  for (const target of [ordinary.ref('peer'), local.ref('pending'), local.ref('missing'), local.ref('same')]) {
    expect(() => local.execute({ ...edge, target })).toThrow()
  }
  expect(local.execute(edge)).toEqual({ changed: true })
  expect(local.execute(edge)).toEqual({ changed: false })
  expect(local.execute({ action: 'relations', ref: local.ref('peer') })).toEqual({
    items: [{ kind: 'episode', direction: 'incoming', ref: local.ref('same'), name: CANARY + '-same' }]
  })
  expect(ordinary.execute({ action: 'relations', ref: ordinary.ref('peer') })).toEqual({ items: [] })
  expect(local.execute({ ...edge, action: 'unlink' })).toEqual({ changed: true })
  expect(local.execute({ action: 'relations', ref: local.ref('peer') })).toEqual({ items: [] })
  expect(() => ordinary.execute({ ...edge, ref: ordinary.ref('same'), target: ordinary.ref('pending') })).toThrow()
})

it('does not record or replay private incognito activity and revokes access on lock', () => {
  const local = setup('private')
  const progress = { action: 'recordProgress', ref: local.ref('peer'), position: 3, duration: 12 }
  expect(local.execute({ action: 'incognito', enabled: true })).toEqual({ enabled: true })
  expect(local.execute(progress)).toEqual({ recorded: false })
  expect(local.execute({ action: 'feedback', ref: local.ref('peer'), value: 'more' })).toEqual({ recorded: false })
  expect(local.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='catalog_interest'").get()).toBeUndefined()
  expect(local.execute({ action: 'incognito', enabled: false })).toEqual({ enabled: false })
  expect(local.execute({ action: 'continue' })).toEqual({ items: [] })
  expect(local.execute(progress)).toEqual({ recorded: true })
  expect(local.execute({ action: 'continue' })).toEqual({
    items: [{ ref: local.ref('peer'), name: CANARY + '-peer', position: 3, duration: 12 }]
  })
  local.execute({ action: 'incognito', enabled: true })
  local.dispose()
  expect(() => local.execute({ action: 'continue' })).toThrow()
  expect(local.open().execute({ action: 'incognito' })).toEqual({ enabled: false })
  local.lock()
  expect(() => local.open().execute(progress)).toThrow('PRIVATE_LOCKED')
})

it('explains private similarity and feedback without leaking names, tags or paths to the ordinary library', () => {
  const local = setup('private')
  const ordinary = setup('public')
  const suggestions = { action: 'suggestions', ref: local.ref('same') }
  const match = local.execute(suggestions).items[0]
  expect(match.ref).toEqual(local.ref('peer'))
  expect(match.reasons).toContainEqual({ code: 'tag-overlap', detail: '1 个共同标签' })
  expect(JSON.stringify(match)).not.toMatch(/X:|shared/)
  expect(local.execute({ action: 'feedback', ref: local.ref('peer'), value: 'less' })).toEqual({ recorded: true })
  expect(local.execute(suggestions)).toEqual({ items: [] })
  expect(ordinary.execute({ action: 'continue' })).toEqual({ items: [] })
  expect(JSON.stringify(ordinary.execute({ action: 'suggestions', ref: ordinary.ref('same') }))).not.toContain(CANARY)
  expect(() => ordinary.execute({ action: 'incognito', enabled: true })).toThrow()
})

it('continues only actual unfinished playback from the active ordinary library', () => {
  const ordinary = setup('public')
  const local = setup('private')
  const { ensurePlaybackSchema } = require('../../electron/database/media-playback.js')
  ordinary.db.exec('PRAGMA user_version=8; CREATE TABLE audio (id PRIMARY KEY, jsonData)')
  ensurePlaybackSchema(ordinary.db)
  const insert = ordinary.db.prepare('INSERT INTO media_playback_state VALUES (?,?,?,?,?,?,?,?)')
  for (const [id, position, completed, time, revision] of [
    ['same', 2000, 0, 1, 1], ['peer', 9000, 1, 2, 1], ['pending', 3000, 0, 3, 1],
    ['missing', 4000, 0, 4, 1], [' ', 5000, 0, 5, 1], ['unplayed', null, 0, null, 0]
  ] as const) {
    insert.run('video', id, randomUUID().slice(0, 22), position, time === null ? null : 10000, completed, time, revision)
  }
  ordinary.db.prepare('INSERT INTO video VALUES (?,?)').run(' ', JSON.stringify({ name: 'Invalid ID', resourceType: 'video' }))
  ordinary.db.prepare('INSERT INTO audio VALUES (?,?)').run('same', JSON.stringify({ name: 'Public audio', resourceType: 'audio' }))
  insert.run('audio', 'same', randomUUID().slice(0, 22), 400, 0, 0, 0, 1)
  ordinary.execute({ action: 'feedback', ref: ordinary.ref('same'), value: 'more' })
  ordinary.db.prepare('UPDATE catalog_interest SET position=7, duration=10, occurredAt=20').run()
  local.execute({ action: 'recordProgress', ref: local.ref('same'), position: 3, duration: 12 })
  expect(ordinary.execute({ action: 'continue', limit: 1 })).toEqual({
    items: [{ ref: ordinary.ref('same'), name: 'Public same', position: 2000, duration: 10000 }]
  })
  expect(ordinary.execute({ action: 'continue' }).items).toEqual([
    { ref: ordinary.ref('same'), name: 'Public same', position: 2000, duration: 10000 },
    { ref: ordinary.ref('same', 'audio'), name: 'Public audio', position: 400, duration: 0 }
  ])
  expect(() => ordinary.execute({ action: 'recordProgress', ref: ordinary.ref('same'), position: 3, duration: 12 }))
    .toThrow('CATALOG_INVALID_INPUT')
  expect(local.execute({ action: 'continue' })).toEqual({
    items: [{ ref: local.ref('same'), name: CANARY + '-same', position: 3, duration: 12 }]
  })
})

it('denies private interests when a transfer journal becomes unfinished', () => {
  const item = setup('private')
  const ref = item.ref('same')
  const edge = { action: 'link', ref, target: item.ref('peer'), kind: 'episode' }
  item.execute(edge)
  item.execute({ action: 'recordProgress', ref, position: 5, duration: 10 })
  item.db.exec("CREATE TABLE private_transfer_journal (phase); INSERT INTO private_transfer_journal VALUES ('intent')")
  for (const input of [
    edge, { ...edge, action: 'unlink' }, { action: 'relations', ref }, { action: 'suggestions' },
    { action: 'continue' }, { action: 'recordProgress', ref, position: 7, duration: 10 },
    { action: 'feedback', ref, value: 'less' }
  ]) expect(item.execute(input)).toEqual({ ok: false, code: 'TRANSFER_PAUSED' })
  item.db.exec("UPDATE private_transfer_journal SET phase='done'")
  expect(item.execute({ action: 'relations', ref }).items).toHaveLength(1)
  expect(item.execute({ action: 'continue' }).items[0].position).toBe(5)
})

it('excludes wrapped ordinary declarations and denies pending-review discovery', () => {
  const item = setup('public')
  const ref = item.ref('same')
  const edge = { action: 'link', ref, target: item.ref('peer'), kind: 'episode' }
  item.execute(edge)
  expect(item.execute({ action: 'relations', ref }).items).toHaveLength(1)
  expect(item.execute({ action: 'suggestions', ref }).items).toHaveLength(1)
  item.db.exec('CREATE TABLE media_playback_state (resourceType,resourceId,positionMs,durationMs,completed,updatedAtMs,revision)')
  item.db.exec("INSERT INTO media_playback_state VALUES ('video','peer',2,8,0,1,1)")
  expect(item.execute({ action: 'continue' }).items).toHaveLength(1)
  const savePeer = item.db.prepare("UPDATE video SET jsonData=? WHERE id='peer'")
  for (const policy of [
    { visibility: { value: 'private' } }, { isPrivate: { value: true } },
    { libraryId: { value: randomUUID() } }, { mode: { value: 'private' } }
  ]) {
    for (const key of ['policy', 'libraryPolicy']) {
      savePeer.run(JSON.stringify({ name: CANARY, tags: ['shared'], [key]: { value: policy } }))
      expect(item.execute({ action: 'relations', ref }).items).toEqual([])
      expect(item.execute({ action: 'continue' }).items).toEqual([])
      expect(item.execute({ action: 'suggestions', ref }).items).toEqual([])
    }
  }
  item.db.exec("UPDATE library_policy SET reviewState='pending'")
  for (const input of [{ action: 'relations', ref }, { action: 'continue' }, { action: 'suggestions' }]) {
    expect(() => item.execute(input)).toThrow('CATALOG_UNAVAILABLE')
  }
})

it('removes catalog rows on both sides of a deleted reference and preserves unrelated rows', () => {
  const { deleteResourceFromTableTx } = require('../../electron/database/sqlite.js')
  const { setFieldLock } = require('../../electron/database/field-locks.js')
  const { db, ref, execute } = setup('public')
  const libraryId = ref('same').libraryId
  const foreignLibraryId = randomUUID()
  execute({ action: 'feedback', ref: ref('same'), value: 'less' })
  execute({ action: 'feedback', ref: ref('peer'), value: 'more' })
  execute({ action: 'link', ref: ref('same'), target: ref('peer'), kind: 'episode' })
  execute({ action: 'link', ref: ref('peer'), target: ref('same'), kind: 'version' })
  db.prepare('INSERT INTO catalog_relations VALUES (?,?,?,?,?,?)').run(foreignLibraryId, 'video', 'same', 'video', 'peer', 'episode')
  db.prepare('INSERT INTO catalog_relations VALUES (?,?,?,?,?,?)').run(libraryId, 'audio', 'same', 'video', 'peer', 'episode')
  db.exec('CREATE TABLE catalog_resource_health (library_id, resource_type, resource_id, source_path, status)')
  const insertHealth = db.prepare('INSERT INTO catalog_resource_health VALUES (?,?,?,?,?)')
  insertHealth.run(libraryId, 'video', 'same', 'X:/synthetic/' + CANARY, 'available')
  insertHealth.run(libraryId, 'video', 'peer', 'X:/synthetic/peer', 'available')
  insertHealth.run(foreignLibraryId, 'video', 'same', 'X:/synthetic/foreign', 'available')
  setFieldLock(db, 'video', 'same', 'name', true)
  setFieldLock(db, 'audio', 'same', 'name', true)
  expect(() => db.transaction(() => {
    deleteResourceFromTableTx(db, 'video', 'same')
    throw new Error('fixture rollback')
  })()).toThrow('fixture rollback')
  expect(db.prepare('SELECT COUNT(*) FROM catalog_relations').pluck().get()).toBe(4)
  db.transaction(() => deleteResourceFromTableTx(db, 'video', 'same'))()
  expect(db.prepare('SELECT resourceId FROM catalog_interest').pluck().all()).toEqual(['peer'])
  expect(db.prepare('SELECT source_path FROM catalog_resource_health ORDER BY source_path').pluck().all())
    .toEqual(['X:/synthetic/foreign', 'X:/synthetic/peer'])
  expect(db.prepare('SELECT libraryId, sourceType FROM catalog_relations ORDER BY sourceType').all())
    .toEqual([{ libraryId, sourceType: 'audio' }, { libraryId: foreignLibraryId, sourceType: 'video' }])
  expect(db.prepare('SELECT resource_type FROM catalog_field_locks').pluck().all()).toEqual(['audio'])
})
