// @vitest-environment node
import { once } from 'node:events'
import { mkdtemp, mkdir, rmdir, symlink, unlink, writeFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from 'vitest'

const nodeRequire = createRequire(import.meta.url)
const Database = nodeRequire('better-sqlite3')
const { createLanMedia } = nodeRequire('../../electron/lan/lan-media')

function makeWave(sampleBytes: number) {
  const bytes = Buffer.alloc(44 + sampleBytes)
  bytes.write('RIFF', 0)
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(8000, 24)
  bytes.writeUInt32LE(8000, 28)
  bytes.writeUInt16LE(1, 32)
  bytes.writeUInt16LE(8, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(sampleBytes, 40)
  bytes.fill(0x80, 44)
  return bytes
}

async function fixture(sampleBytes = 256) {
  const directory = await mkdtemp(join(tmpdir(), 'myhub-lan-media-'))
  const databasePath = join(directory, 'library.db')
  const source = join(directory, 'tone.WAV')
  const bytes = makeWave(sampleBytes)
  await writeFile(source, bytes)
  const database = new Database(databasePath)
  database.exec('CREATE TABLE audio (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
  const store = (id: string, record: object) => {
    database.prepare('INSERT OR REPLACE INTO audio VALUES (?, ?)').run(id, JSON.stringify(record))
  }
  const reference = { id: 'tone', type: 'audio', databasePath }
  store(reference.id, { name: 'Fixture Tone', resourcePath: { value: source }, resourceType: reference.type })
  const close = async () => {
    database.close()
    await unlink(source)
    await unlink(databasePath)
    await rmdir(directory)
  }
  return { directory, source, bytes, reference, store, close }
}

test('native playback reads regular resources and supports full, closed, open, suffix and HEAD responses', async () => {
  const data = await fixture()
  const media = createLanMedia({ Database, resolveDatabasePath: () => data.reference.databasePath })
  const server = createServer(async (incoming, outgoing) => {
    const handled = await media.serveMedia({ reference: data.reference, request: incoming, response: outgoing })
    if (!handled) {
      outgoing.writeHead(404)
      outgoing.end()
    }
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (typeof address !== 'object' || address === null) throw new Error('Missing HTTP address')
    const url = 'http://127.0.0.1:' + address.port

    expect(await media.readMediaKind(data.reference)).toBe('audio')
    const full = await fetch(url)
    expect(full.status).toBe(200)
    expect(full.headers.get('content-type')).toBe('audio/wav')
    expect(full.headers.get('accept-ranges')).toBe('bytes')
    expect(full.headers.get('content-length')).toBe(String(data.bytes.length))
    expect(Buffer.from(await full.arrayBuffer())).toEqual(data.bytes)

    const ranges = [
      { request: 'bytes=2-9', start: 2, end: 9 },
      { request: 'bytes=8-', start: 8, end: data.bytes.length - 1 },
      { request: 'bytes=-7', start: data.bytes.length - 7, end: data.bytes.length - 1 },
      { request: 'bytes=0-9999', start: 0, end: data.bytes.length - 1 },
    ]
    for (const { request, start, end } of ranges) {
      const partial = await fetch(url, { headers: { Range: request } })
      expect(partial.status).toBe(206)
      expect(partial.headers.get('content-range')).toBe('bytes ' + start + '-' + end + '/' + data.bytes.length)
      expect(Buffer.from(await partial.arrayBuffer())).toEqual(data.bytes.subarray(start, end + 1))
    }

    for (const invalid of ['bytes=9999-', 'bytes=-0', 'bytes=20-10', 'bytes=0-1,3-4']) {
      const response = await fetch(url, { headers: { Range: invalid } })
      expect(response.status).toBe(416)
      expect(response.headers.get('content-range')).toBe('bytes */' + data.bytes.length)
      expect(await response.text()).toBe('')
    }

    const head = await fetch(url, { method: 'HEAD', headers: { Range: 'bytes=2-9' } })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe(String(data.bytes.length))
    expect(await head.text()).toBe('')
  } finally {
    await new Promise<void>(done => server.close(() => done()))
    await data.close()
  }
})

test('only serves the active database, current canonical leaf, local path, regular entry and matching container', async () => {
  const data = await fixture()
  let activeDatabase = data.reference.databasePath
  let resolveCount = 0
  const media = createLanMedia({
    Database,
    resolveDatabasePath: () => activeDatabase,
    resolveMediaPath: (_binding: unknown, source: string) => {
      resolveCount++
      return { success: true, status: 'AVAILABLE', resolvedPath: source }
    },
  })
  const link = join(data.directory, 'alias')
  const holder = join(data.directory, 'directory.wav')
  const invalid = join(data.directory, 'text.wav')
  try {
    await symlink(resolve(data.directory), link, process.platform === 'win32' ? 'junction' : 'dir')
    await mkdir(holder)
    await writeFile(invalid, 'This text is not a WAVE container.')
    const examples = [
      { id: 'website', resourceType: 'audio', resourcePath: 'https://example.test/tone.wav' },
      { id: 'folder-type', resourceType: 'audioFolder', resourcePath: data.source },
      { id: 'directory', resourceType: 'audio', resourcePath: holder },
      { id: 'wrong-container', resourceType: 'audio', resourcePath: invalid },
      { id: 'alias', resourceType: 'audio', resourcePath: join(link, 'tone.WAV') },
      { id: 'invalid-binding', resourceType: 'audio', resourcePath: data.source, storageBinding: { version: 2, stableId: 'broken' } },
    ]
    for (const record of examples) {
      data.store(record.id, record)
      expect(await media.readMediaKind({ ...data.reference, id: record.id }), record.id).toBeUndefined()
    }
    expect(resolveCount).toBe(3)
    expect(await media.readMediaKind({ ...data.reference, id: 'missing' })).toBeUndefined()

    activeDatabase = join(data.directory, 'different.db')
    expect(await media.readMediaKind(data.reference)).toBeUndefined()

    activeDatabase = data.reference.databasePath
    const abort = new AbortController()
    const pending = createLanMedia({
      Database,
      resolveDatabasePath: () => activeDatabase,
      resolveMediaPath: async (_binding: unknown, source: string) => {
        abort.abort()
        return { success: true, status: 'AVAILABLE', resolvedPath: source }
      },
    })
    expect(await pending.readMediaKind(data.reference, abort.signal)).toBeUndefined()
  } finally {
    // rmdir handles a Windows junction and unlink handles a POSIX symlink.
    if (process.platform === 'win32') await rmdir(link).catch(() => {})
    else await unlink(link).catch(() => {})
    await rmdir(holder).catch(() => {})
    await unlink(invalid).catch(() => {})
    await data.close()
  }
})

test('stopping an active playback closes the response and releases the recorded file handle', async () => {
  const data = await fixture(8 * 1024 * 1024)
  const media = createLanMedia({ Database, resolveDatabasePath: () => data.reference.databasePath })
  const abort = new AbortController()
  let settle: (handled: boolean) => void = () => {}
  const result = new Promise<boolean>(done => { settle = done })
  const server = createServer(async (incoming, outgoing) => {
    settle(await media.serveMedia({
      reference: data.reference, request: incoming, response: outgoing, signal: abort.signal,
    }))
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (typeof address !== 'object' || address === null) throw new Error('Missing HTTP address')
    const first = await new Promise<{ length: number, status: number | undefined }>((done, reject) => {
      const client = request({ host: '127.0.0.1', port: address.port }, response => {
        response.on('error', () => {})
        response.once('data', (bytes: Buffer) => {
          done({ length: bytes.length, status: response.statusCode })
          abort.abort()
        })
      })
      client.once('error', reject)
      client.end()
    })
    expect(first.length).toBeLessThan(data.bytes.length)
    expect(first.status).toBe(200)
    expect(await result).toBe(true)
  } finally {
    abort.abort()
    await new Promise<void>(done => server.close(() => done()))
    await data.close()
  }
})
