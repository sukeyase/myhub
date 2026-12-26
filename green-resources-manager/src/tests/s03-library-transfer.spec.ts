// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const windows = process.platform === 'win32' && process.arch === 'x64'
const Plain = windows ? require('better-sqlite3/win32-x64') : undefined
const itWindows = it.skipIf(!windows)
const { createPrivateStore } = require('../../electron/private/library-store.js')
const { MIGRATIONS } = require('../../electron/database/migrations/index.js')
const { ensureLibraryPolicySchema, setSourceRule } = require('../../electron/database/library-policy-repository.js')
const { ensurePlaybackSchema, createMediaPlaybackService } = require('../../electron/database/media-playback.js')
const favorites = require('../../electron/database/favorites-repository.js')
const { ensureCoverOverrideSchema } = require('../../electron/database/cover-override-repository.js')
const { ensureDossierSchema } = require('../../electron/database/dossier-repository.js')
const { ensureMediaBookmarks } = require('../../electron/database/media-bookmarks.js')
const { rebuild, queryResources, listSummary } = require('../../electron/database/facet-index-repository.js')
const { createLibraryTransfer, assertOrdinaryTransferClear } = require('../../electron/private/library-transfer.js')

const marker = 'PRIVATE_CANARY_7429'
const id = 'synthetic-transfer-id'
const password = marker + '-synthetic-password'
const device = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(value),
  decryptString: (value: Buffer) => value.toString()
}
const interruption = new Error('synthetic interruption')
const hardExitWorker = String.raw`
const [filename, root, password, ordinaryLibraryId, privateLibraryId, id, phase] = process.argv.slice(1)
const Plain = require('better-sqlite3/win32-x64')
const { createPrivateStore } = require('./electron/private/library-store')
const { createLibraryTransfer } = require('./electron/private/library-transfer')
async function main() {
  const ordinary = new Plain(filename, { fileMustExist: true })
  ordinary.pragma('foreign_keys = ON')
  const store = createPrivateStore({ root, safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: text => Buffer.from(text),
    decryptString: text => text.toString()
  } })
  await store.unlock({ password })
  const context = {
    maintenance: 'exclusive-offline', ordinaryReadersPaused: true, ordinaryIndexesPaused: true,
    ordinaryBackupsPaused: true, privateReadersPaused: true, ordinaryArtifactsAccountedFor: true,
    ordinaryLibraryId, privateLibraryId, generation: 1, assertCurrent() {}
  }
  const runner = createLibraryTransfer({ ordinary, store, afterStep(step) {
    if (step === phase) process.exit(71)
  } })
  const preview = runner.preview(context, {
    direction: 'to-private', source: { libraryId: ordinaryLibraryId, type: 'video', id, generation: 1 },
    targetLibraryId: privateLibraryId, classification: 'general'
  })
  runner.start(context, preview.operation, {
    classification: 'general', targetLibraryId: privateLibraryId, historicalBackupsAcknowledged: true
  })
}
main().catch(error => {
  process.stderr.write(String(error.code ?? error.message))
  process.exit(72)
})
`
let root: string
let media: string
let ordinaryPath: string
let ordinary: InstanceType<typeof Plain>
let store: ReturnType<typeof createPrivateStore>
let ordinaryLibraryId: string
let privateLibraryId: string
let generation: number

function reopenOrdinary() {
  ordinary = new Plain(ordinaryPath, { fileMustExist: true })
  ordinary.pragma('journal_mode = WAL')
  ordinary.pragma('foreign_keys = ON')
}

function context() {
  const capturedGeneration = generation
  return {
    maintenance: 'exclusive-offline',
    ordinaryReadersPaused: true,
    ordinaryIndexesPaused: true,
    ordinaryBackupsPaused: true,
    privateReadersPaused: true,
    ordinaryArtifactsAccountedFor: true,
    ordinaryLibraryId, privateLibraryId, generation: capturedGeneration,
    assertCurrent() {
      if (capturedGeneration !== generation) throw new Error('stale generation')
    }
  }
}

function request(direction = 'to-private') {
  return {
    direction,
    source: { libraryId: direction === 'to-private' ? ordinaryLibraryId : privateLibraryId, type: 'video', id, generation },
    targetLibraryId: direction === 'to-private' ? privateLibraryId : ordinaryLibraryId,
    classification: 'general',
    ...(direction === 'to-ordinary' && { targetPath: media, visibility: 'ordinary' })
  }
}

function confirm() {
  return { classification: 'general', targetLibraryId: privateLibraryId, historicalBackupsAcknowledged: true }
}

beforeEach(async () => {
  generation = 1
  root = mkdtempSync(join(tmpdir(), 'myhub-s03-transfer-'))
  media = join(root, marker + '.mp4')
  writeFileSync(media, marker)
  ordinaryPath = join(root, 'ordinary.db')
  new Plain(ordinaryPath).close()
  reopenOrdinary()
  for (const migration of MIGRATIONS) {
    ordinary.transaction(() => {
      migration.up(ordinary)
      migration.validate?.(ordinary)
      ordinary.pragma('user_version = ' + migration.version)
    }).immediate()
  }
  ordinaryLibraryId = ensureLibraryPolicySchema(ordinary).libraryId
  setSourceRule(ordinary, root, 'general')
  ensurePlaybackSchema(ordinary)
  ensureMediaBookmarks(ordinary)
  ordinary.prepare('INSERT INTO video VALUES (?, ?, ?, ?)').run(id,
    JSON.stringify({ id, resourceType: 'movie', filePath: media, name: marker, isFavorite: true, tags: [marker] }),
    '2026-12-25', '1')
  ordinary.prepare('INSERT INTO resource_tags VALUES (?, ?, ?, ?, ?)').run('resource', 'video', id, marker, marker.toLowerCase())
  ordinary.prepare('INSERT INTO media_playback_state VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run('video', id, 'A'.repeat(22), 42, 500, 0, 1000, 1)
  ordinary.prepare('INSERT INTO media_bookmarks VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(randomUUID(), 'video', id, 42, marker, null, 1, 2)
  ordinary.prepare('INSERT INTO resource_activity VALUES (?, ?, ?, ?, ?, ?)').run(randomUUID(), id, 'movie', 'VideoPage', 'play', '2026-12-25')
  ordinary.prepare('INSERT INTO videos_page VALUES (?, ?, ?)').run('page-link', 'movie', id)
  rebuild(ordinary)
  store = createPrivateStore({ root: join(root, 'private'), safeStorage: device })
  await store.enable({ adultConfirmed: true, password })
  privateLibraryId = (await store.unlock({ password })).libraryId
})

afterEach(() => {
  store?.close()
  if (ordinary?.open) ordinary.close()
  if (root) rmSync(root, { recursive: true, force: true })
})

const relations = ['video', 'resource_tags', 'media_playback_state', 'media_bookmarks', 'resource_activity', 'resource_facets', 'videos_page']
const contents = () => relations.map(table => ordinary.prepare('SELECT * FROM ' + table).all())

itWindows.each(['preflight', 'prepared', 'copied', 'verified', 'committed', 'cleaned'])('recovers an interruption after %s', async phase => {
  const before = contents()
  const runner = createLibraryTransfer({ ordinary, store })
  expect(queryResources(ordinary, { keyword: marker }, { disguise: false })).toMatchObject({ ok: true, total: 1 })
  const preview = runner.preview(context(), request())
  expect(preview.affected).toMatchObject({ favorites: 1, progress: 1, bookmarks: 1, tags: 1, cover: 0, dossiers: 0, groups: 0 })
  const oldSnapshot = join(root, 'old-snapshot.db')
  await ordinary.backup(oldSnapshot)
  ordinary.close()
  store.close()
  const child = spawnSync(process.execPath, ['-e', hardExitWorker, ordinaryPath, join(root, 'private'), password,
    ordinaryLibraryId, privateLibraryId, id, phase], { cwd: process.cwd(), encoding: 'utf8', timeout: 10_000 })
  expect(child.status, child.stderr).toBe(71)
  generation++
  reopenOrdinary()
  expect(() => assertOrdinaryTransferClear(ordinary)).toThrow('TRANSFER_PAUSED')
  store = createPrivateStore({ root: join(root, 'private'), safeStorage: device })
  await store.unlock({ password })
  const resumed = createLibraryTransfer({ ordinary, store })
  const resumedOperation = resumed.pending(context())
  expect(resumedOperation).toMatch(/^[a-z0-9-]{36}$/)
  expect(resumed.recover(context(), resumedOperation)).toEqual({ phase: 'done' })
  expect(resumed.recover(context(), resumedOperation)).toEqual({ phase: 'done' })
  assertOrdinaryTransferClear(ordinary)
  expect(contents().map(rows => rows.length)).toEqual([0, 0, 0, 0, 0, 0, 0])
  expect(readFileSync(media, 'utf8')).toBe(marker)
  expect(readFileSync(ordinaryPath).includes(Buffer.from(marker))).toBe(false)
  const walPath = ordinaryPath + '-wal'
  expect(existsSync(walPath) && readFileSync(walPath).includes(Buffer.from(marker))).toBe(false)
  const newSnapshot = join(root, 'new-snapshot.db')
  await ordinary.backup(newSnapshot)
  expect(readFileSync(oldSnapshot).includes(Buffer.from(marker))).toBe(true)
  expect(readFileSync(newSnapshot).includes(Buffer.from(marker))).toBe(false)
  expect(queryResources(ordinary, { keyword: marker }, { disguise: false })).toMatchObject({ ok: true, items: [], total: 0 })
  expect(listSummary(ordinary, { query: marker }, { disguise: false })).toMatchObject({ ok: true, items: [], total: 0 })
  const privateRows = store.withDatabase((db: InstanceType<typeof Plain>) => db.prepare('SELECT * FROM private_resources').all())
  expect(privateRows).toHaveLength(1)
  expect(privateRows[0]).toMatchObject({ id, resource_type: 'video', storage_mode: 'reference' })

  ordinary.close()
  const playback = createMediaPlaybackService({ Database: Plain, resolveDatabasePath: () => ordinaryPath })
  expect(playback.listRecent({ libraryId: ordinaryLibraryId })).toMatchObject({ ok: true, items: [] })
  favorites.__setDbFactory(() => new Plain(ordinaryPath, { fileMustExist: true }))
  try {
    expect(favorites.listFavorites({ pageIds: ['videos'] })).toMatchObject({ ok: true, data: { total: 0 } })
  } finally {
    favorites.__resetDbFactory()
  }
  reopenOrdinary()
  const reverseRunner = createLibraryTransfer({ ordinary, store })
  const reverse = reverseRunner.preview(context(), request('to-ordinary'))
  expect(() => reverseRunner.start(context(), reverse.operation, confirm())).toThrow('TRANSFER_CONFIRMATION_REQUIRED')
  expect(reverseRunner.start(context(), reverse.operation, {
    ...confirm(), targetLibraryId: ordinaryLibraryId, visibility: 'ordinary', targetPath: media
  })).toEqual({ phase: 'done' })
  expect(contents()).toEqual(before.map((rows, index) => index === 0
    ? rows.map((row: { jsonData: string }) => ({ ...row, jsonData: JSON.stringify({ ...JSON.parse(row.jsonData), contentRating: 'general' }) }))
    : rows))
})

itWindows('fails closed before any writes for unpaused readers, stale previews, conflicts and shared groups', () => {
  const runner = createLibraryTransfer({ ordinary, store })
  expect(() => runner.preview({ ...context(), ordinaryBackupsPaused: false }, request())).toThrow('TRANSFER_MAINTENANCE_REQUIRED')
  const initial = runner.preview(context(), request())
  generation++
  expect(() => runner.start(context(), initial.operation, confirm())).toThrow('TRANSFER_STALE')
  ordinary.prepare('INSERT INTO audio VALUES (?, ?, ?, ?)').run(id, '{}', '', '')
  expect(() => runner.preview(context(), request())).toThrow('TRANSFER_CONFLICT')
  ordinary.prepare('DELETE FROM audio WHERE id=?').run(id)
  ordinary.exec("INSERT INTO media_groups VALUES ('group', 'page', 'key', '', 0, '', '')")
  ordinary.prepare("INSERT INTO media_group_members VALUES ('member', 'group', 'video', ?, 'main', 0, '', '')").run(id)
  ensureCoverOverrideSchema(ordinary)
  ensureDossierSchema(ordinary)
  ordinary.prepare("INSERT INTO resource_cover_overrides (targetKind,targetType,targetId,sourceResourceType,sourceResourceId,updatedAtMs) " +
    "VALUES ('resource','video','another-id','video',?,1)").run(id)
  ordinary.prepare("INSERT INTO resource_dossiers VALUES ('dossier','work','Work','','[]',?,NULL,'{}','','[]','[]',0,0,'','')")
    .run(JSON.stringify({ resourceType: 'video', resourceId: id }))
  const blocked = runner.preview(context(), request())
  expect(blocked.affected).toMatchObject({ groups: 1, cover: 1, dossiers: 1 })
  expect(() => runner.start(context(), blocked.operation, confirm())).toThrow('TRANSFER_UNSUPPORTED_RELATION')
  expect(ordinary.prepare('SELECT id FROM video').pluck().all()).toEqual([id])
  assertOrdinaryTransferClear(ordinary)
})

itWindows('requires the encrypted recovery point before clearing a durable preflight lock', () => {
  const runner = createLibraryTransfer({ ordinary, store, afterStep(step: string) {
    if (step === 'preflight') throw interruption
  } })
  const preview = runner.preview(context(), request())
  expect(() => runner.start(context(), preview.operation, confirm())).toThrow(interruption)
  store.withDatabase((db: InstanceType<typeof Plain>) => db.prepare('DELETE FROM private_transfer_journal WHERE operation=?').run(preview.operation))
  const resumed = createLibraryTransfer({ ordinary, store })
  expect(resumed.pending(context())).toBe(preview.operation)
  expect(() => resumed.preview(context(), request())).toThrow('TRANSFER_PAUSED')
  expect(() => resumed.recover(context(), preview.operation)).toThrow('TRANSFER_RECOVERY_REQUIRED')
  expect(() => assertOrdinaryTransferClear(ordinary)).toThrow('TRANSFER_PAUSED')
  store.withDatabase((db: InstanceType<typeof Plain>) => db.prepare(
    "INSERT INTO private_transfer_journal VALUES (?, 'intent', 'invalid JSON', NULL)").run(preview.operation))
  expect(() => resumed.recover(context(), preview.operation)).toThrow('TRANSFER_RECOVERY_REQUIRED')
  expect(() => assertOrdinaryTransferClear(ordinary)).toThrow('TRANSFER_PAUSED')
  expect(ordinary.prepare('SELECT id FROM video').pluck().all()).toEqual([id])
})

itWindows('rechecks ordinary directory rules and resumes a committed ordinary write only once', () => {
  const initial = createLibraryTransfer({ ordinary, store })
  const forward = initial.preview(context(), request())
  initial.start(context(), forward.operation, confirm())
  setSourceRule(ordinary, root, 'protected')
  expect(() => initial.preview(context(), request('to-ordinary'))).toThrow('TRANSFER_DESTINATION_DENIED')
  setSourceRule(ordinary, root, 'general')
  const runner = createLibraryTransfer({ ordinary, store, afterStep(step: string) {
    if (step === 'ordinary-committed') throw interruption
  } })
  const reverse = runner.preview(context(), request('to-ordinary'))
  expect(() => runner.start(context(), reverse.operation, {
    ...confirm(), targetLibraryId: ordinaryLibraryId, visibility: 'ordinary', targetPath: media
  })).toThrow(interruption)
  expect(() => assertOrdinaryTransferClear(ordinary)).toThrow('TRANSFER_PAUSED')
  expect(ordinary.prepare('SELECT id FROM video').pluck().all()).toEqual([id])
  expect(initial.recover(context(), reverse.operation)).toEqual({ phase: 'done' })
  expect(initial.recover(context(), reverse.operation)).toEqual({ phase: 'done' })
  expect(ordinary.prepare('SELECT id FROM video').pluck().all()).toEqual([id])
  expect(store.withDatabase((db: InstanceType<typeof Plain>) => db.prepare('SELECT id FROM private_resources').all())).toEqual([])
})

itWindows.each(['singleImage', 'novel', 'other'])('moves canonical resourcePath for %s', type => {
  const ref = { ...request(), source: { ...request().source, type, id: 'extra-local-file' } }
  const original = join(root, 'secondary-reference')
  writeFileSync(original, marker)
  ordinary.prepare('INSERT INTO "' + type + '" VALUES (?, ?, ?, ?)').run(ref.source.id,
    JSON.stringify({ id: ref.source.id, resourceType: type, name: 'secondary', resourcePath: { value: original } }), '', '')
  const runner = createLibraryTransfer({ ordinary, store })
  const preview = runner.preview(context(), ref)
  expect(runner.start(context(), preview.operation, confirm())).toEqual({ phase: 'done' })
  expect(ordinary.prepare('SELECT id FROM "' + type + '"').all()).toEqual([])
  expect(store.withDatabase((db: InstanceType<typeof Plain>) => db.prepare('SELECT resource_type FROM private_resources').pluck().all()))
    .toEqual([type])
  expect(readFileSync(original, 'utf8')).toBe(marker)
})

itWindows('does not replay an unpublished encrypted intent after process exit', async () => {
  ordinary.close()
  store.close()
  const child = spawnSync(process.execPath, ['-e', hardExitWorker, ordinaryPath, join(root, 'private'), password,
    ordinaryLibraryId, privateLibraryId, id, 'intent'], { cwd: process.cwd(), encoding: 'utf8', timeout: 10_000 })
  expect(child.status, child.stderr).toBe(71)
  generation++
  reopenOrdinary()
  store = createPrivateStore({ root: join(root, 'private'), safeStorage: device })
  await store.unlock({ password })
  const runner = createLibraryTransfer({ ordinary, store })
  const { createCatalogTools } = require('../../electron/database/catalog-tools.js')
  const catalog = createCatalogTools({
    withDatabase: (fn: (db: InstanceType<typeof Plain>) => unknown) => store.withDatabase(fn),
    libraryId: privateLibraryId, scope: 'private', assertCurrent: context().assertCurrent
  })
  const catalogQuery = { action: 'query', libraryId: privateLibraryId }
  const abandoned = store.withDatabase((db: InstanceType<typeof Plain>) =>
    db.prepare("SELECT operation FROM private_transfer_journal WHERE phase='intent'").pluck().get())
  expect(abandoned).toMatch(/^[a-z0-9-]{36}$/)
  expect(runner.pending(context())).toBeNull()
  assertOrdinaryTransferClear(ordinary)
  expect(() => runner.recover(context(), abandoned)).toThrow('TRANSFER_RECOVERY_REQUIRED')
  expect(catalog.execute(catalogQuery)).toEqual({ ok: false, code: 'TRANSFER_PAUSED' })
  expect(ordinary.prepare('SELECT id FROM video').pluck().all()).toEqual([id])
  const fresh = runner.preview(context(), request())
  expect(runner.start(context(), fresh.operation, confirm())).toEqual({ phase: 'done' })
  expect(store.withDatabase((db: InstanceType<typeof Plain>) =>
    db.prepare("SELECT operation FROM private_transfer_journal WHERE phase <> 'done'").pluck().all())).toEqual([])
  expect(() => runner.recover(context(), abandoned)).toThrow('TRANSFER_RECOVERY_REQUIRED')
  expect(catalog.execute(catalogQuery)).toMatchObject({ items: [{ ref: { resourceId: id } }] })
  expect(store.withDatabase((db: InstanceType<typeof Plain>) => db.prepare('SELECT id FROM private_resources').pluck().all()))
    .toEqual([id])
})

itWindows('keeps unpublished intents whose ownership or safe retirement cannot be established', () => {
  const interrupted = createLibraryTransfer({ ordinary, store, afterStep(step: string) {
    if (step === 'intent') throw interruption
  } })
  const first = interrupted.preview(context(), request())
  expect(() => interrupted.start(context(), first.operation, confirm())).toThrow(interruption)
  const kept = store.withDatabase((db: InstanceType<typeof Plain>) => {
    const stored = db.prepare('SELECT payload FROM private_transfer_journal WHERE operation=?').pluck().get(first.operation)
    const plan = JSON.parse(stored as string)
    const insert = db.prepare('INSERT INTO private_transfer_journal VALUES (?,?,?,?)')
    return [
      ['intent', 'invalid JSON', null],
      ['intent', JSON.stringify({ ...plan, identity: { ...plan.identity, privateLibraryId: randomUUID() } }), null],
      ['intent', JSON.stringify({ ...plan, identity: { ...plan.identity, databaseIdentity: [] } }), null],
      ['intent', JSON.stringify({ ...plan, projection: {} }), null],
      ['intent', stored, '{}'],
      ['prepared', stored, null]
    ].map(([phase, payload, staged]) => {
      const operation = randomUUID()
      insert.run(operation, phase, payload, staged)
      return operation
    }).sort()
  })
  const runner = createLibraryTransfer({ ordinary, store })
  const fresh = runner.preview(context(), request())
  expect(() => runner.start(context(), fresh.operation, { ...confirm(), historicalBackupsAcknowledged: false }))
    .toThrow('TRANSFER_CONFIRMATION_REQUIRED')
  expect(runner.start(context(), fresh.operation, confirm())).toEqual({ phase: 'done' })
  expect(store.withDatabase((db: InstanceType<typeof Plain>) => db.prepare(
    "SELECT operation FROM private_transfer_journal WHERE phase <> 'done' ORDER BY operation"
  ).pluck().all())).toEqual(kept)
})

itWindows('refuses transfer when either library has S04 dependencies, attachments, or edited metadata', () => {
  const runner = createLibraryTransfer({ ordinary, store })
  const definitions = [
    ['catalog_relations', 'libraryId,sourceType,sourceId,targetType,targetId,kind', [ordinaryLibraryId, 'video', 'peer', 'video', id, 'episode']],
    ['catalog_interest', 'libraryId,resourceType,resourceId', [ordinaryLibraryId, 'video', id]],
    ['catalog_field_locks', 'resource_type,resource_id,field', ['video', id, 'tags']],
    ['catalog_resource_health', 'library_id,resource_type,resource_id,source_path', [ordinaryLibraryId, 'video', id, media]]
  ] as const
  for (const [table, columns, values] of definitions) {
    ordinary.exec(`CREATE TABLE ${table} (${columns})`)
    ordinary.prepare(`INSERT INTO ${table} VALUES (${values.map(() => '?')})`).run(...values)
    const preview = runner.preview(context(), request())
    expect(preview.supported, table).toBe(false)
    expect(() => runner.start(context(), preview.operation, confirm())).toThrow('TRANSFER_UNSUPPORTED_RELATION')
    ordinary.exec(`DROP TABLE ${table}`)
  }
  const forward = runner.preview(context(), request())
  expect(runner.start(context(), forward.operation, confirm())).toEqual({ phase: 'done' })
  const reverseRequest = request('to-ordinary')
  const reverseConfirm = { ...confirm(), targetLibraryId: ordinaryLibraryId, visibility: 'ordinary', targetPath: media }
  for (const [table, columns, values] of [
    ...definitions, ['private_attachments', 'library_id,resource_id', [privateLibraryId, id]] as const
  ]) {
    const incoming = values.map(value => value === ordinaryLibraryId ? privateLibraryId : value)
    store.withDatabase((db: InstanceType<typeof Plain>) => {
      db.exec(`CREATE TABLE ${table} (${columns})`)
      db.prepare(`INSERT INTO ${table} VALUES (${incoming.map(() => '?')})`).run(...incoming)
    })
    const preview = runner.preview(context(), reverseRequest)
    expect(preview.supported, table).toBe(false)
    expect(() => runner.start(context(), preview.operation, reverseConfirm)).toThrow('TRANSFER_UNSUPPORTED_RELATION')
    store.withDatabase((db: InstanceType<typeof Plain>) => db.exec(`DROP TABLE ${table}`))
  }
  store.withDatabase((db: InstanceType<typeof Plain>) => db.prepare(
    "UPDATE private_resources SET metadata_json=json_set(metadata_json,'$.tags',json_array(?)) WHERE id=?"
  ).run(marker, id))
  const edited = runner.preview(context(), reverseRequest)
  expect(edited.supported).toBe(false)
  expect(() => runner.start(context(), edited.operation, reverseConfirm)).toThrow('TRANSFER_UNSUPPORTED_RELATION')
  expect(ordinary.prepare('SELECT id FROM video').all()).toEqual([])
})

itWindows('rechecks a late dependency at confirmation and during interrupted recovery', () => {
  const definition = 'CREATE TABLE catalog_field_locks (resource_type, resource_id, field)'
  const insertLock = (db: InstanceType<typeof Plain>) => {
    db.exec(definition)
    db.prepare('INSERT INTO catalog_field_locks VALUES (?,?,?)').run('video', id, 'tags')
  }
  const runner = createLibraryTransfer({ ordinary, store })
  const first = runner.preview(context(), request())
  expect(first.supported).toBe(true)
  insertLock(ordinary)
  expect(() => runner.start(context(), first.operation, confirm())).toThrow('TRANSFER_UNSUPPORTED_RELATION')
  expect(() => assertOrdinaryTransferClear(ordinary)).not.toThrow()
  ordinary.exec('DROP TABLE catalog_field_locks')

  const interrupted = createLibraryTransfer({ ordinary, store, afterStep(step: string) {
    if (step === 'verified') throw interruption
  } })
  const second = interrupted.preview(context(), request())
  expect(() => interrupted.start(context(), second.operation, confirm())).toThrow(interruption)
  store.withDatabase(insertLock)
  expect(() => runner.recover(context(), second.operation)).toThrow('TRANSFER_UNSUPPORTED_RELATION')
  expect(ordinary.prepare('SELECT id FROM video').pluck().all()).toEqual([id])
  expect(() => assertOrdinaryTransferClear(ordinary)).toThrow('TRANSFER_PAUSED')
  store.withDatabase((db: InstanceType<typeof Plain>) => db.exec('DROP TABLE catalog_field_locks'))
  expect(runner.recover(context(), second.operation)).toEqual({ phase: 'done' })
})
