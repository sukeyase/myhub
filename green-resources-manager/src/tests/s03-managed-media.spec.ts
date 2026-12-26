// @vitest-environment node
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile, link } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const { DatabaseSync } = require('node:sqlite')
const files = require('node:fs/promises') as typeof import('node:fs/promises')
const { createManagedMedia } = require('../../electron/private/managed-media.js')
const { createManagedRange } = require('../../electron/private/managed-range.js')
const libraryId = 'synthetic-private-library'
const block = 1024 * 1024
const canary = Buffer.from('PRIVATE_CANARY_7429')

describe('S03 managed private media', () => {
  let temp: string
  let root: string
  let sourcePath: string
  let db: InstanceType<typeof DatabaseSync>
  let media: ReturnType<typeof createManagedMedia>
  let serve: ReturnType<typeof createManagedRange>
  let allowed: boolean
  let source: Buffer

  function assertCurrent() {
    if (!allowed) throw new Error('PRIVATE_LOCKED')
  }

  function input(extra = {}) {
    return { libraryId, assertCurrent, ...extra }
  }

  async function attach() {
    const object = await media.ingest(input({ sourcePath }))
    media.markAttached(input(object))
    return { ...object, handle: media.issueHandle(input(object)) }
  }

  function request(range?: string, options: RequestInit = {}) {
    return new Request('custom://private/stream', { headers: range ? { Range: range } : {}, ...options })
  }

  function blobPath(objectId: string) {
    return join(root, 'vault', 'media', objectId + '.bin')
  }

  beforeEach(async () => {
    temp = await mkdtemp(join(tmpdir(), 'myhub-s03-media-'))
    root = join(temp, 'private')
    await mkdir(root)
    sourcePath = join(temp, 'source.bin')
    source = Buffer.alloc(block * 2 + 39, 72)
    canary.copy(source, block - 7)
    canary.copy(source, source.length - canary.length)
    await writeFile(sourcePath, source)
    db = new DatabaseSync(':memory:')
    db.exec("CREATE TABLE private_library (singleton INTEGER PRIMARY KEY, library_id TEXT NOT NULL)")
    db.prepare('INSERT INTO private_library VALUES (1, ?)').run(libraryId)
    allowed = true
    media = createManagedMedia({ root, store: { withDatabase: (fn: (database: typeof db) => unknown) => fn(db) } })
    serve = createManagedRange({ media })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    media?.revokeAll()
    db?.close()
    await rm(temp, { recursive: true, force: true })
  })

  it('persists only ciphertext and serves bounded HEAD, GET, cross-block and suffix ranges', async () => {
    const { objectId, size, handle } = await attach()
    expect(size).toBe(source.length)
    expect((await readFile(sourcePath)).equals(source)).toBe(true)
    const encrypted = await readFile(blobPath(objectId))
    expect(encrypted.length).toBe(size + 3 * 16)
    expect(encrypted.includes(canary)).toBe(false)
    const head = await serve(request(undefined, { method: 'HEAD' }), handle)
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe(String(size))
    expect(head.body).toBeNull()
    const first = await serve(request('bytes=' + (block - 7) + '-' + (block + 11)), handle)
    expect(first.status).toBe(206)
    expect(first.headers.get('content-range')).toBe('bytes ' + (block - 7) + '-' + (block + 11) + '/' + size)
    expect(Buffer.from(await first.arrayBuffer())).toEqual(canary)
    const tail = await serve(request('bytes=-19'), handle)
    expect(Buffer.from(await tail.arrayBuffer())).toEqual(canary)
    const full = await serve(request(), handle)
    const reader = full.body!.getReader()
    expect((await reader.read()).value?.byteLength).toBe(block)
    expect((await reader.read()).value?.byteLength).toBe(block)
    expect((await reader.read()).value?.byteLength).toBe(39)
    expect((await reader.read()).done).toBe(true)
  })

  it.each(['bytes=3-2', 'bytes=0-1,4-5', 'bytes=-0', 'bytes=99999999-', 'bytes='])('rejects %s with 416', async (range) => {
    const { size, handle } = await attach()
    const response = await serve(request(range), handle)
    expect(response.status).toBe(416)
    expect(response.headers.get('content-range')).toBe('bytes */' + size)
    expect(response.body).toBeNull()
  })

  it('isolates handles, invalidates an existing stream on revoke and supports request abort', async () => {
    const { handle } = await attach()
    expect((await serve(request(), {})).status).toBe(404)
    const pending = (await serve(request(), handle)).body!.getReader()
    expect((await pending.read()).value?.byteLength).toBe(block)
    const controller = new AbortController()
    const aborting = (await serve(request(undefined, { signal: controller.signal }), handle)).body!.getReader()
    controller.abort()
    await expect(aborting.read()).rejects.toThrow()
    media.revokeAll()
    await expect(pending.read()).rejects.toThrow()
    expect((await serve(request(), handle)).status).toBe(404)
  })

  it('authenticates the requested block before exposing bytes and ignores untouched blocks', async () => {
    const { objectId, handle } = await attach()
    const stored = await readFile(blobPath(objectId))
    stored[block + 16 + 10] ^= 1
    await writeFile(blobPath(objectId), stored)
    const intact = await serve(request('bytes=0-9'), handle)
    expect(Buffer.from(await intact.arrayBuffer())).toEqual(source.subarray(0, 10))
    const changed = await serve(request('bytes=' + block + '-'), handle)
    await expect(changed.arrayBuffer()).rejects.toThrow()
  })

  it('discards only pending local objects, rejects aliased and out-of-library sources', async () => {
    const alias = join(temp, 'alias.bin')
    await link(sourcePath, alias)
    await expect(media.ingest(input({ sourcePath: alias }))).rejects.toThrow()
    await rm(alias)
    await expect(media.ingest(input({ sourcePath, libraryId: 'different' }))).rejects.toThrow()
    const pending = await media.ingest(input({ sourcePath }))
    expect(() => media.issueHandle(input(pending))).toThrow()
    expect(await media.discard(input(pending))).toBe(true)
    expect(await media.discard(input(pending))).toBe(false)
    const attached = await attach()
    expect(await media.discard(input(attached))).toBe(false)
    expect(await readdir(join(root, 'vault', 'media'))).toEqual([attached.objectId + '.bin'])
  })

  function afterStageSync(effect: (filename: string) => Promise<void>) {
    const open = files.open
    vi.spyOn(files, 'open').mockImplementation(async (filename, flags, mode) => {
      const file = await open(filename, flags, mode)
      if (flags === 'wx+' && typeof filename === 'string') {
        const sync = file.sync.bind(file)
        vi.spyOn(file, 'sync').mockImplementation(async () => {
          await sync()
          await effect(filename)
        })
      }
      return file
    })
  }

  it('rejects a corrupted actual staging file before publishing anything', async () => {
    afterStageSync(async (filename) => {
      const actual = await readFile(filename)
      actual[block + 16] ^= 1
      await writeFile(filename, actual)
    })
    await expect(media.ingest(input({ sourcePath }))).rejects.toThrow()
    expect(await readdir(join(root, 'vault', 'media'))).toEqual([])
    expect(db.prepare('SELECT count(*) AS count FROM private_managed_media').get()?.count).toBe(0)
  })

  it('does not commit after source mutation or authorization loss during verification', async () => {
    afterStageSync(async () => {
      const changed = Buffer.from(source)
      changed[block] ^= 1
      await writeFile(sourcePath, changed)
    })
    await expect(media.ingest(input({ sourcePath }))).rejects.toThrow()
    vi.restoreAllMocks()
    const controller = new AbortController()
    afterStageSync(async () => { controller.abort() })
    await expect(media.ingest(input({ sourcePath, signal: controller.signal }))).rejects.toThrow()
    await media.drainImports()
    expect(await readdir(join(root, 'vault', 'media'))).toEqual([])
    expect(media.recoverInterrupted(input())).toBe(1)
  })

  it('recovers only interrupted objects recorded in the private journal', async () => {
    const attached = await attach()
    const pending = await media.ingest(input({ sourcePath }))
    const abandoned = await media.ingest(input({ sourcePath, purpose: 'import' }))
    const referenced = await media.ingest(input({ sourcePath, purpose: 'import' }))
    db.exec('CREATE TABLE private_resources (object_id TEXT)')
    db.prepare('INSERT INTO private_resources VALUES (?)').run(referenced.objectId)
    const interruptedId = '00000000-0000-4000-8000-000000000001'
    const directory = join(root, 'vault', 'media')
    const stage = join(directory, '.' + interruptedId + '.stage')
    const unrelated = '.00000000-0000-4000-8000-000000000002.stage'
    db.prepare('INSERT INTO private_managed_media (object_id, library_id, byte_length, file_key) VALUES (?, ?, ?, ?)')
      .run(interruptedId, libraryId, 0, Buffer.alloc(32))
    await writeFile(stage, Buffer.alloc(0))
    await link(stage, blobPath(interruptedId))
    await writeFile(join(directory, unrelated), Buffer.alloc(0))
    expect(media.recoverInterrupted(input())).toBe(2)
    expect(media.recoverInterrupted(input())).toBe(0)
    expect((await readdir(directory)).sort()).toEqual([
      unrelated, attached.objectId + '.bin', pending.objectId + '.bin', referenced.objectId + '.bin',
    ].sort())
    await expect(readFile(blobPath(abandoned.objectId))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(media.discard(input(referenced))).toBe(false)
    await expect(media.verifyObject(input(attached))).resolves.toBeUndefined()
  })

  it.skipIf(process.platform !== 'win32' || process.arch !== 'x64')('uses the real encrypted store and reopens through a new media owner', async () => {
    const { createPrivateStore } = require('../../electron/private/library-store.js')
    const vaultRoot = join(temp, 'encrypted')
    const password = canary.toString() + '-synthetic-password'
    const safeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (value: string) => Buffer.from(value),
      decryptString: (value: Buffer) => value.toString(),
    }
    const store = createPrivateStore({ root: vaultRoot, safeStorage })
    try {
      await store.enable({ adultConfirmed: true, password })
      const { libraryId: encryptedId } = await store.unlock({ password })
      const owning = createManagedMedia({ root: vaultRoot, store })
      const object = await owning.ingest({ sourcePath, libraryId: encryptedId, assertCurrent })
      owning.markAttached({ ...object, libraryId: encryptedId, assertCurrent })
      const handle = owning.issueHandle({ ...object, libraryId: encryptedId, assertCurrent })
      const key = store.withDatabase((connection: typeof db) => Buffer.from(connection
        .prepare('SELECT file_key FROM private_managed_media WHERE object_id = ?').get(object.objectId)!.file_key as Uint8Array))
      const vault = join(vaultRoot, 'vault')
      for (const filename of await readdir(vault)) {
        if (!filename.startsWith('private.db')) continue
        expect((await readFile(join(vault, filename))).includes(key)).toBe(false)
      }
      key.fill(0)
      store.close()
      owning.revokeAll()
      expect((await createManagedRange({ media: owning })(request(), handle)).status).toBe(404)
      await store.unlock({ password })
      const reopened = createManagedMedia({ root: vaultRoot, store })
      const response = await createManagedRange({ media: reopened })(request('bytes=-19'),
        reopened.issueHandle({ ...object, libraryId: encryptedId, assertCurrent }))
      expect(Buffer.from(await response.arrayBuffer())).toEqual(canary)
    } finally {
      store.close()
    }
  })
})
