// @vitest-environment node
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, writeFile, rename, rm, link } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3-multiple-ciphers')
const CANARY = 'PRIVATE_CANARY_7429'
const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

async function fixture(scope = 'public', libraryId = 'fixture-a', options = {}) {
  const parent = await mkdtemp(join(tmpdir(), 'myhub-s04-monitor-'))
  const selected = join(parent, 'selected')
  await mkdir(selected)
  const db = new Database(':memory:')
  db.pragma(`user_version = ${scope === 'public' ? 8 : 1}`)
  if (scope === 'public') {
    db.exec('CREATE TABLE media_playback_library (singleton INTEGER PRIMARY KEY, libraryId TEXT NOT NULL); ' +
      'CREATE TABLE library_policy (singleton INTEGER PRIMARY KEY, reviewState TEXT NOT NULL); ' +
      "INSERT INTO library_policy VALUES (1, 'completed')")
    db.prepare('INSERT INTO media_playback_library VALUES (1, ?)').run(libraryId)
  } else {
    db.exec('CREATE TABLE private_library (singleton INTEGER PRIMARY KEY, library_id TEXT NOT NULL)')
    db.prepare('INSERT INTO private_library VALUES (1, ?)').run(libraryId)
  }
  let current = true
  const chooseDirectory = vi.fn(async () => selected)
  const evaluateSource = vi.fn(async (file: string) => (file === selected || file.startsWith(selected + sep)) && !file.includes('protected'))
  const confirmContent = vi.fn(async () => true)
  cleanup.push(async () => { db.close(); await rm(parent, { recursive: true, force: true }) })
  const { createCatalogMonitor } = require('../../electron/services/catalog-monitor.js')
  const service = createCatalogMonitor({
    scope, libraryId, chooseDirectory, evaluateSource, confirmContent,
    debounceMs: 25, stabilityMs: 35, recoveryMs: 50,
    withDatabase: (fn: (db: any) => unknown) => fn(db),
    assertCurrent: () => { if (!current) throw Error('LOCKED') },
    ...options
  })
  cleanup.push(async () => service.dispose())
  const exec = (action: string, fields = {}) => service.execute({ action, ...fields })
  const ref = (resourceId: string, resourceType = 'video') => ({ libraryId, resourceType, resourceId })
  return { parent, selected, db, exec, ref, chooseDirectory, evaluateSource, confirmContent, dispose: service.dispose, lock: () => { current = false } }
}

function ordinaryTable(db: any, type: string) {
  db.exec(`CREATE TABLE "${type}" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)`)
  return (id: string, resourcePath: string) => db.prepare(`INSERT INTO "${type}" VALUES (?, ?, NULL, NULL)`)
    .run(id, JSON.stringify({ resourcePath, resourceType: type }))
}

it('debounces real writes, notices rename and remount, and stops background work', async () => {
  const f = await fixture()
  const original = join(f.selected, 'original.txt')
  await writeFile(original, CANARY)
  const { monitorId } = await f.exec('monitorStart', { path: f.parent })
  ordinaryTable(f.db, 'novel')('original', original)
  const refs = [f.ref('original', 'novel')]
  expect(f.chooseDirectory).toHaveBeenCalledTimes(1)
  const status = async () => (await f.exec('monitorStatus')).monitors[0]
  await vi.waitFor(async () => expect(await status()).toMatchObject({ status: 'watching', counts: { files: 1 } }))
  const second = join(f.selected, 'second.txt')
  for (let index = 0; index < 5; index++) {
    await writeFile(second, CANARY + index)
    if (index < 4) expect((await status()).counts.files).toBe(1)
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  await vi.waitFor(async () => expect((await status()).counts.files).toBe(2))
  const renamed = join(f.selected, 'renamed.txt')
  await rename(second, renamed)
  await vi.waitFor(async () => expect((await status()).counts.removed).toBe(1))
  const offline = join(f.parent, 'offline')
  await rename(f.selected, offline)
  await vi.waitFor(async () => expect((await status()).status).toBe('offline'))
  expect(await f.exec('health', { refs })).toMatchObject({ items: [{ status: 'offline' }] })
  await rename(offline, f.selected)
  await vi.waitFor(async () => expect(await status()).toMatchObject({ status: 'watching', counts: { files: 2 } }))
  expect(await f.exec('health', { refs })).toMatchObject({ items: [{ status: 'available' }] })
  expect(await f.exec('monitorStop', { monitorId })).toEqual({ status: 'stopped' })
  expect(await f.exec('monitorStatus')).toEqual({ monitors: [] })
  const calls = f.evaluateSource.mock.calls.length
  await writeFile(renamed, CANARY + 'after-stop')
  await new Promise(resolve => setTimeout(resolve, 120))
  expect(f.evaluateSource).toHaveBeenCalledTimes(calls)
  expect(JSON.stringify({ monitorId })).not.toContain(f.selected)
})

it('rejects an unauthorized root and skips protected directories and hard links', async () => {
  const f = await fixture()
  const protectedRoot = join(f.selected, 'protected')
  await mkdir(protectedRoot)
  await writeFile(join(protectedRoot, 'original.txt'), CANARY)
  await link(join(protectedRoot, 'original.txt'), join(f.selected, 'shortcut.txt'))
  f.chooseDirectory.mockResolvedValueOnce(protectedRoot)
  expect(await f.exec('monitorStart')).toEqual({ status: 'unavailable' })
  expect(await f.exec('monitorStatus')).toEqual({ monitors: [] })
  const { monitorId } = await f.exec('monitorStart')
  expect(await f.exec('rescan', { monitorId })).toMatchObject({ counts: { files: 0 } })
  expect(f.evaluateSource.mock.calls.flat()).not.toContain(join(protectedRoot, 'original.txt'))
})

it('checks v8 identities independently and compares equal-sized candidates only after trusted confirmation', async () => {
  const f = await fixture()
  const a = join(f.selected, 'shared.bin')
  const b = join(f.selected, 'equal.bin')
  const c = join(f.selected, 'different.bin')
  await writeFile(a, CANARY)
  await writeFile(b, CANARY)
  await writeFile(c, 'X'.repeat(CANARY.length))
  const video = ordinaryTable(f.db, 'video')
  const novel = ordinaryTable(f.db, 'novel')
  video('same', a)
  video('b', b)
  video('c', c)
  novel('same', join(f.selected, 'missing'))
  expect(await f.exec('health', { refs: [f.ref('same'), f.ref('same', 'novel')] })).toEqual({
    status: 'complete',
    items: [{ ...f.ref('same'), status: 'available' }, { ...f.ref('same', 'novel'), status: 'missing' }]
  })
  const refs = [f.ref('same'), f.ref('b'), f.ref('c')]
  expect(await f.exec('duplicates', { refs })).toMatchObject({ groups: [{ status: 'candidate', items: refs }] })
  expect(f.confirmContent).not.toHaveBeenCalled()
  f.confirmContent.mockResolvedValueOnce(false)
  expect(await f.exec('duplicates', { refs, confirmContent: true })).toMatchObject({ status: 'declined', groups: [] })
  const result = await f.exec('duplicates', { refs, confirmContent: true })
  expect(result).toMatchObject({ groups: [{ status: 'matching-content', items: refs.slice(0, 2) }] })
  expect(JSON.stringify(result)).not.toContain(f.parent)
  expect(JSON.stringify(result)).not.toContain(CANARY)
})

it('rejects cross-library requests and prevents writes after cancellation or private lock', async () => {
  const f = await fixture('private', 'fixture-b')
  const { PRIVATE_RESOURCES_SCHEMA } = require('../../electron/private/private-import.js')
  f.db.exec(PRIVATE_RESOURCES_SCHEMA)
  const source = join(f.selected, 'source.txt')
  await writeFile(source, CANARY)
  f.db.prepare('INSERT INTO private_resources VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    'same', 'fixture-b', source, 'test-key', 'private', 'novel', 'adult', 'reference', null, 19, '{}'
  )
  await expect(f.exec('health', { refs: [{ ...f.ref('same', 'novel'), libraryId: 'fixture-a' }] }))
    .rejects.toMatchObject({ code: 'CATALOG_MONITOR_INPUT' })
  for (const stop of ['cancel', 'lock']) {
    let finish!: (value: boolean) => void
    f.evaluateSource.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = f.exec('health', { refs: [f.ref('same', 'novel')] })
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    if (stop === 'lock') f.lock()
    else await f.exec('cancelScan')
    finish(true)
    expect(await pending).toEqual({ status: 'cancelled' })
    expect(f.db.prepare("SELECT name FROM sqlite_master WHERE name='catalog_resource_health'").get()).toBeUndefined()
  }
})

it('uses each database and library key independently and never probes the source path of a managed object', async () => {
  const checkManagedSource = vi.fn(async () => 'available')
  const ordinary = await fixture()
  const privateFixture = await fixture('private', 'fixture-b', { checkManagedSource })
  const { PRIVATE_RESOURCES_SCHEMA } = require('../../electron/private/private-import.js')
  privateFixture.db.exec(PRIVATE_RESOURCES_SCHEMA)
  const privateSource = join(privateFixture.selected, CANARY)
  const insert = privateFixture.db.prepare('INSERT INTO private_resources VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  insert.run('same', 'fixture-b', privateSource, 'test-key', 'managed', 'novel', 'adult', 'managed', 'sealed', 19, '{}')
  insert.run('foreign', 'fixture-c', privateSource, 'test-key', 'foreign', 'novel', 'adult', 'reference', null, 19, '{}')
  insert.run('review', 'fixture-b', privateSource + '-review', 'review-key', 'review', 'novel', 'unknown', 'reference', null, 19, '{}')
  ordinaryTable(ordinary.db, 'novel')('same', join(ordinary.selected, 'missing'))
  const ordinaryRef = ordinary.ref('same', 'novel')
  const privateRef = privateFixture.ref('same', 'novel')
  expect(await ordinary.exec('health', { refs: [ordinaryRef] })).toMatchObject({ items: [{ ...ordinaryRef, status: 'missing' }] })
  expect(await privateFixture.exec('health')).toMatchObject({ items: [{ ...privateRef, status: 'available' }] })
  expect(checkManagedSource).toHaveBeenCalledExactlyOnceWith({ ...privateRef, objectId: 'sealed' }, expect.any(Function))
  expect(await privateFixture.exec('duplicates', { refs: [privateRef], confirmContent: true })).toEqual({
    status: 'complete', groups: [], skipped: 1
  })
  expect(privateFixture.evaluateSource).not.toHaveBeenCalled()
})

it('releases watcher work when the owning generation ends', async () => {
  const f = await fixture()
  const source = join(f.selected, 'sample.txt')
  await writeFile(source, CANARY)
  const { monitorId } = await f.exec('monitorStart')
  expect(await f.exec('rescan', { monitorId })).toMatchObject({ counts: { files: 1 } })
  f.lock()
  expect(await f.exec('monitorStatus')).toEqual({ status: 'cancelled' })
  const calls = f.evaluateSource.mock.calls.length
  await writeFile(source, CANARY + 'late')
  await new Promise(resolve => setTimeout(resolve, 150))
  expect(f.evaluateSource).toHaveBeenCalledTimes(calls)
})

it('requires the active database identity, ordinary review completion and an idle transfer journal', async () => {
  const ordinary = await fixture()
  ordinary.db.exec("UPDATE library_policy SET reviewState='pending'")
  await expect(ordinary.exec('monitorStart')).rejects.toMatchObject({ code: 'CATALOG_MONITOR_DATABASE' })
  expect(ordinary.chooseDirectory).not.toHaveBeenCalled()
  ordinary.db.exec("UPDATE library_policy SET reviewState='skipped'; " +
    'CREATE TABLE ordinary_transfer_lock (singleton INTEGER PRIMARY KEY, operation TEXT, active INTEGER); ' +
    "INSERT INTO ordinary_transfer_lock VALUES (1, 'pending', 0)")
  await expect(ordinary.exec('health')).rejects.toMatchObject({ code: 'CATALOG_MONITOR_DATABASE' })
  ordinary.db.exec("DELETE FROM ordinary_transfer_lock; UPDATE media_playback_library SET libraryId='foreign'")
  await expect(ordinary.exec('health')).rejects.toMatchObject({ code: 'CATALOG_MONITOR_DATABASE' })
  ordinary.db.exec('DROP TABLE media_playback_library')
  await expect(ordinary.exec('health')).rejects.toMatchObject({ code: 'CATALOG_MONITOR_DATABASE' })

  const privateFixture = await fixture('private', 'fixture-b')
  privateFixture.db.exec('CREATE TABLE private_transfer_journal (operation TEXT PRIMARY KEY, phase TEXT); ' +
    "INSERT INTO private_transfer_journal VALUES ('operation', 'intent')")
  await expect(privateFixture.exec('health')).rejects.toMatchObject({ code: 'CATALOG_MONITOR_DATABASE' })
  privateFixture.db.exec("UPDATE private_transfer_journal SET phase='done'")
  expect(await privateFixture.exec('health')).toEqual({ status: 'complete', items: [] })
  privateFixture.db.exec('DELETE FROM private_library')
  await expect(privateFixture.exec('health')).rejects.toMatchObject({ code: 'CATALOG_MONITOR_DATABASE' })
})

it('preserves the canonical audioFolder identity in a shared ordinary audio table', async () => {
  const f = await fixture()
  const write = ordinaryTable(f.db, 'audio')
  write('folder', f.selected)
  f.db.prepare('UPDATE audio SET jsonData=? WHERE id=?')
    .run(JSON.stringify({ resourceType: { value: 'audioFolder' }, resourcePath: { value: f.selected } }), 'folder')
  const folderRef = f.ref('folder', 'audioFolder')
  expect(await f.exec('health', { refs: [f.ref('folder', 'audio'), folderRef] }))
    .toEqual({ status: 'complete', items: [{ ...folderRef, status: 'available' }] })
})

it('matches confirmed large candidates in chunks across the previous 4 MiB limit', async () => {
  const f = await fixture()
  const payload = Buffer.alloc(5 * 1024 * 1024 + 1, 42)
  const write = ordinaryTable(f.db, 'video')
  const names = ['one', 'two', 'three']
  for (const id of names) {
    if (id === 'three') payload[payload.length - 1] = 43
    const file = join(f.selected, id)
    await writeFile(file, payload)
    write(id, file)
  }
  const refs = names.map(id => f.ref(id))
  expect(await f.exec('duplicates', { refs, confirmContent: true })).toEqual({
    status: 'complete', groups: [{ status: 'matching-content', items: refs.slice(0, 2) }], skipped: 0
  })
})
