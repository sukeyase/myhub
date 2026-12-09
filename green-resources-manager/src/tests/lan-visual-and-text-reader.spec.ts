// @vitest-environment node
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:https'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkServerIdentity, connect } from 'node:tls'
import { expect, test } from 'vitest'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')
const Zip = require('adm-zip')
const { createLanMobileHost } = require('../../electron/lan/lan-server')
const { createLanReader, createLanReadingKey } = require('../../electron/lan/lan-reader')
const { createLanMedia } = require('../../electron/lan/lan-media')
const { createLanResourceReader } = require('../../electron/lan/lan-catalog')
const { createLanLibraryReader } = require('../../electron/lan/lan-library')
const { RESOURCE_TABLES } = require('../../electron/database/resource-table-map')

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5h0AAAAASUVORK5CYII=', 'base64')
const gif = Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64')

function pinnedCertificate(address: URL) {
  return new Promise<string>((resolve, reject) => {
    const socket = connect({ host: address.hostname, port: Number(address.port), rejectUnauthorized: false }, () => {
      const peer = socket.getPeerCertificate()
      const hostError = checkServerIdentity(address.hostname, peer)
      const hash = createHash('sha256').update(peer.raw).digest('hex')
      socket.end()
      if (hostError || address.hash !== '#sha256=' + hash) {
        reject(hostError ?? new Error('Unexpected certificate pin'))
        return
      }
      resolve('-----BEGIN CERTIFICATE-----\n' + peer.raw.toString('base64') + '\n-----END CERTIFICATE-----\n')
    })
    socket.once('error', reject)
  })
}

function testClient(address: URL, ca: string) {
  return (route: string, token?: string, code?: string): Promise<{ status: number, mime?: string, body: any }> => {
    return new Promise((resolve, reject) => {
      const payload = code ? JSON.stringify({ code }) : undefined
      const outgoing = request(new URL(route, address), {
        ca, agent: false, method: payload ? 'POST' : 'GET',
        headers: {
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
        },
      }, incoming => {
        const chunks: Buffer[] = []
        incoming.on('data', chunk => chunks.push(chunk))
        incoming.once('error', reject)
        incoming.once('end', () => {
          const bytes = Buffer.concat(chunks)
          const mime = incoming.headers['content-type']
          resolve({
            status: incoming.statusCode ?? 0, mime,
            body: mime?.startsWith('application/json') ? JSON.parse(bytes.toString('utf8')) : bytes,
          })
        })
      })
      outgoing.once('error', reject)
      outgoing.end(payload)
    })
  }
}

const adapter = createLanMobileHost({ readLibrary: () => null }).status().interfaces[0]?.address

test.skipIf(!adapter)('paired HTTPS projects images, ordered ZIP/directory pages and bounded TXT/MD blocks', async () => {
  const root = mkdtempSync(join(tmpdir(), 'myhub-lan-visual-reader-'))
  let databasePath = join(root, 'fixture.db')
  const db = new Database(databasePath)
  const storage = { Database, resolveDatabasePath: () => databasePath }
  let disguiseDuringResolve = false
  const resolveMediaPath = (_binding: unknown, source: string) => {
    if (disguiseDuringResolve) db.prepare("INSERT INTO settings VALUES ('main', ?)").run('{"disguiseMode":true}')
    return { success: true, status: 'AVAILABLE', resolvedPath: source }
  }
  const getReadingKey = createLanReadingKey(join(root, 'test-key'))
  const playbackService = {
    getLibraryId: () => ({ ok: true, libraryId: 'fixture-library' }),
    ensureIdentity: () => null, resolvePlaybackId: () => null, listRecent: () => [],
    readProgress: () => null, begin: () => null, update: () => null, close: () => null, closeOwner: () => null,
  }
  const host = createLanMobileHost({
    playbackService,
    readLibrary: createLanLibraryReader({ ...storage, includeResourceReferences: true }),
    readResource: createLanResourceReader(storage),
    ...createLanReader({ ...storage, resolveMediaPath, getReadingKey }),
    ...createLanMedia(storage),
  })
  try {
    for (const table of RESOURCE_TABLES) db.exec('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, jsonData TEXT)')
    db.exec('CREATE TABLE settings (id TEXT PRIMARY KEY, jsonData TEXT)')
    const add = (table: string, id: string, resourcePath: string) =>
      db.prepare('INSERT INTO "' + table + '" VALUES (?, ?)').run(id, JSON.stringify({
        id, name: 'Fixture ' + id, resourceType: table, resourcePath,
      }))
    const single = join(root, 'picture.gif')
    const folder = join(root, 'album')
    const empty = join(root, 'empty')
    const archive = join(root, 'archive.cbz')
    const novel = join(root, 'novel.md')
    const legacy = join(root, 'legacy.txt')
    const movie = join(root, 'clip.mov')
    mkdirSync(folder)
    mkdirSync(empty)
    writeFileSync(single, gif)
    writeFileSync(join(folder, '10.gif'), gif)
    writeFileSync(join(folder, '2.png'), png)
    const zip = new Zip()
    zip.addFile('chapter/10.gif', gif)
    zip.addFile('chapter/2.png', png)
    zip.writeZip(archive)
    const text = '# Opening\n' + 'a'.repeat(3599 - '# Opening\n'.length) + '\u{20000}\n# End\nLast'
    writeFileSync(novel, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]))
    writeFileSync(legacy, Buffer.from([0xd6, 0xd0, 0xce, 0xc4]))
    const mov = Buffer.alloc(16)
    mov.writeUInt32BE(16, 0)
    mov.write('ftypqt  ', 4)
    writeFileSync(movie, mov)
    add('singleImage', 'single', single)
    add('manga', 'folder', folder)
    add('manga', 'archive', archive)
    add('manga', 'empty', empty)
    add('novel', 'novel', novel)
    add('novel', 'legacy', legacy)
    add('video', 'movie', movie)

    const started = await host.start({ address: adapter })
    expect(started.ok).toBe(true)
    const address = new URL(started.url)
    const call = testClient(address, await pinnedCertificate(address))
    const pair = await call('/api/pair', undefined, started.code)
    expect(pair.body.serverCapabilities).toContain('visual-reader-v1')
    const token = pair.body.token
    const catalog = (await call('/api/library', token)).body
    const handle = (id: string) => catalog.items.find((item: any) => item.name === 'Fixture ' + id).resourceId
    expect(handle('single')).toMatch(/^[A-Za-z0-9_-]{22}$/)
    const imageRoute = '/api/image/' + handle('single')
    expect(await call(imageRoute, token)).toMatchObject({ status: 200, mime: 'image/gif', body: gif })
    expect((await call('/api/resource/' + handle('single'), token)).body.readerKind).toBe('gif')
    expect(await call('/api/resource/' + handle('movie') + '/media', token))
      .toMatchObject({ status: 200, mime: 'video/quicktime', body: mov })

    for (const id of ['folder', 'archive']) {
      const route = '/api/album/' + handle(id)
      expect((await call(route, token)).body).toEqual({ pageCount: 2, pages: [{ index: 0 }, { index: 1 }] })
      expect(await call(route + '/page/0', token)).toMatchObject({ status: 200, mime: 'image/png', body: png })
      expect(await call(route + '/page/1', token)).toMatchObject({ status: 200, mime: 'image/gif', body: gif })
      expect((await call(route + '/page/2', token)).status).toBe(404)
    }
    expect((await call('/api/album/' + handle('empty'), token)).status).toBe(404)
    const route = '/api/text/' + handle('novel')
    const detail = (await call('/api/resource/' + handle('novel'), token)).body
    expect(detail).toMatchObject({ readerKind: 'text', readingId: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/) })
    const first = (await call(route + '?offset=0', token)).body
    expect(first).toMatchObject({ offset: 0, nextOffset: 3599, prevOffset: null, eof: false,
      chapters: [{ offset: 0, title: 'Opening' }, { offset: 3602, title: 'End' }] })
    expect(first.readingId).toBe(detail.readingId)
    const last = (await call(route + '?offset=' + first.nextOffset, token)).body
    expect(last).toMatchObject({ prevOffset: 0, eof: true, progress: 100 })
    expect(first.text + last.text).toBe(text)
    expect((await call('/api/text/' + handle('legacy'), token)).body.text).toBe('中文')

    db.prepare("INSERT INTO settings VALUES ('main', ?)").run('{"disguiseMode":true}')
    expect((await call(imageRoute, token)).status).toBe(404)
    db.prepare("DELETE FROM settings WHERE id = 'main'").run()
    disguiseDuringResolve = true
    expect((await call(imageRoute, token)).status).toBe(404)
    disguiseDuringResolve = false
    db.prepare("DELETE FROM settings WHERE id = 'main'").run()
    const pairedAgain = await call('/api/pair', undefined, host.renewCode().code)
    expect((await call(imageRoute, token)).status).toBe(401)
    expect((await call(imageRoute, pairedAgain.body.token)).status).toBe(404)
    const nextToken = pairedAgain.body.token
    const nextCatalog = (await call('/api/library', nextToken)).body
    const nextNovel = nextCatalog.items.find((item: any) => item.name === 'Fixture novel').resourceId
    expect((await call('/api/resource/' + nextNovel, nextToken)).body.readingId).toBe(detail.readingId)
    databasePath = join(root, 'other.db')
    expect((await call('/api/text/' + nextNovel, nextToken)).status).toBe(404)
  } finally {
    await host.stop()
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('retries an unusable reading key and shares one valid key across concurrent calls', async () => {
  const root = mkdtempSync(join(tmpdir(), 'myhub-lan-reading-key-'))
  try {
    const path = join(root, 'fixture-key')
    const getKey = createLanReadingKey(path)
    writeFileSync(path, Buffer.alloc(12))
    expect(await getKey()).toBeNull()
    expect(await getKey()).toBeNull()
    rmSync(path)
    const [first, second] = await Promise.all([getKey(), getKey()])
    expect(first).toHaveLength(32)
    expect(second).toEqual(first)
    expect(await createLanReadingKey(path)()).toEqual(first)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
