// @vitest-environment node
import { request } from 'node:https'
import { createHash } from 'node:crypto'
import * as tls from 'node:tls'
import { networkInterfaces, tmpdir } from 'node:os'
import { mkdirSync, mkdtempSync, rmSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { expect, test } from 'vitest'

const nodeRequire = createRequire(import.meta.url)
const Database = nodeRequire('better-sqlite3')
const { createResourcePreviewService } = nodeRequire('../../electron/services/resource-preview-service')
const { RESOURCE_TABLES } = nodeRequire('../../electron/database/resource-table-map')
const { createLanMobileHost, isLocalPeer } = nodeRequire('../../electron/lan/lan-server')
const { createLanLibraryReader, createLanCatalogItemReader } = nodeRequire('../../electron/lan/lan-library')
const { createLanCoverReader } = nodeRequire('../../electron/lan/lan-cover')
const { createLanCollectionsReader } = nodeRequire('../../electron/lan/lan-collections')
const { catalogTagCanonicalIndex, createLanResourceReader, visibleCatalogFrom } =
  nodeRequire('../../electron/lan/lan-catalog')
const { createLanMedia } = nodeRequire('../../electron/lan/lan-media')
const { createLanSimilarReader } = nodeRequire('../../electron/lan/lan-similar')
const { createLanDiscoveryReader } = nodeRequire('../../electron/lan/lan-discovery')
const { createMediaPlaybackService } = nodeRequire('../../electron/database/media-playback')
const samplePng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5h0AAAAASUVORK5CYII=',
  'base64',
)
const sampleJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9])

type HttpResult = { status: number, body: any, headers: Record<string, unknown> }
const trustedCertificates = new Map<string, Promise<Buffer>>()

function trustedLanCertificate(base: string): Promise<Buffer> {
  const target = new URL(base)
  const pin = /^#sha256=([a-f0-9]{64})$/i.exec(target.hash)?.[1]?.toLowerCase()
  const key = target.origin + '#' + (pin ?? '')
  const cached = trustedCertificates.get(key)
  if (cached) return cached
  if (target.protocol !== 'https:' || !pin) return Promise.reject(new Error('Pinned HTTPS test address required'))

  const pending = new Promise<Buffer>((resolve, reject) => {
    const socket = tls.connect({ host: target.hostname, port: Number(target.port), rejectUnauthorized: false })
    socket.setTimeout(4000, () => socket.destroy(new Error('LAN TLS identity check timed out')))
    socket.once('secureConnect', () => {
      try {
        const peer = socket.getPeerCertificate()
        if (!peer.raw || createHash('sha256').update(peer.raw).digest('hex') !== pin) {
          throw new Error('LAN certificate did not match the copied test pin')
        }
        const hostError = tls.checkServerIdentity(target.hostname, peer)
        if (hostError) throw hostError
        socket.end()
        const base64 = peer.raw.toString('base64').match(/.{1,64}/g)?.join('\n')
        if (!base64) throw new Error('LAN certificate could not be encoded for the pinned test client')
        resolve(Buffer.from('-----BEGIN CERTIFICATE-----\n' + base64 + '\n-----END CERTIFICATE-----\n', 'ascii'))
      } catch (error) {
        socket.destroy()
        reject(error)
      }
    })
    socket.once('error', reject)
  })
  trustedCertificates.set(key, pending)
  return pending
}

function pinnedTestRequestOptions(base: string, certificate: Buffer, headers: Record<string, string | number>) {
  return {
    headers,
    agent: false,
    ca: certificate,
    rejectUnauthorized: true,
    checkServerIdentity: (_servername: string, peer: tls.PeerCertificate) =>
      tls.checkServerIdentity(new URL(base).hostname, peer),
  }
}

function api(
  base: string,
  path: string,
  options: { code?: string, token?: string, host?: string, origin?: string, method?: string, json?: unknown } = {},
): Promise<HttpResult> {
  const json = options.json !== undefined ? JSON.stringify(options.json)
    : options.code === undefined ? undefined : JSON.stringify({ code: options.code })
  const headers: Record<string, string | number> = {}
  if (json) {
    headers['Content-Type'] = 'application/json'
    headers['Content-Length'] = Buffer.byteLength(json)
  }
  if (options.token) headers.Authorization = 'Bearer ' + options.token
  if (options.host) headers.Host = options.host
  if (options.origin) headers.Origin = new URL(options.origin).origin
  return trustedLanCertificate(base).then(certificate => new Promise((resolve, reject) => {
    const outgoing = request(new URL(path, base), {
      ...pinnedTestRequestOptions(base, certificate, headers),
      method: options.method ?? (json ? 'POST' : 'GET'),
    }, incoming => {
      const chunks: Buffer[] = []
      incoming.on('data', chunk => { chunks.push(chunk) })
      incoming.on('end', () => {
        const bytes = Buffer.concat(chunks)
        const result = {
          status: incoming.statusCode ?? 0,
          body: !bytes.length ? null : incoming.headers['content-type'] === 'image/png' ? bytes : JSON.parse(bytes.toString('utf8')),
          headers: incoming.headers,
        }
        incoming.socket?.destroy()
        resolve(result)
      })
      incoming.on('error', reject)
    })
    outgoing.on('error', reject)
    outgoing.end(json)
  }))
}

test('only accepts IPv4 peers belonging to the selected private subnet', () => {
  // 192.168.20.0/24
  const adapter = { mask: 0xffffff00 | 0, subnet: 0xc0a81400 | 0 }
  expect(isLocalPeer('192.168.20.105', adapter)).toBe(true)
  expect(isLocalPeer('192.168.21.105', adapter)).toBe(false)
  expect(isLocalPeer('::ffff:192.168.20.105', adapter)).toBe(false)
  expect(isLocalPeer('127.0.0.1', adapter)).toBe(false)
})

test('projects only bounded, authorized-scope resource metadata from read-only SQLite', () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-catalog-'))
  const databasePath = join(directory, 'library.db')
  const database = new Database(databasePath)
  try {
    for (const table of RESOURCE_TABLES) {
      database.exec('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    }
    const insert = (table: string, id: string, data: object) =>
      database.prepare('INSERT INTO "' + table + '" VALUES (?, ?)').run(id, JSON.stringify(data))
    insert('games', '1', {
      name: 'Lan Catalog Game',
      resourceType: 'game',
      resourcePath: 'synthetic-no-exposure.exe',
      coverPath: 'synthetic-no-exposure.png',
      tags: ['demo', { ignore: true }, 'a'.repeat(150)],
    })
    insert('audio', '1', { name: 'One track', resourceType: 'audio', duration: { value: 72.8 } })
    insert('audio', '2', { name: 'One album', resourceType: 'audioFolder', duration: 900 })
    insert('audio', '3', { name: 'Invalid saved duration', resourceType: 'audio', duration: true })
    insert('video', '1', { name: 'Flat saved duration', resourceType: 'video', duration: 31 })
    insert('website', '1', { name: 'Legacy website' })
    for (let i = 0; i < 25; i += 1) {
      insert('website', 'page' + i, { name: 'Page ' + i })
    }
    database.prepare('INSERT INTO website VALUES (?, ?)').run('bad-json', 'malformed')
    database.prepare('INSERT INTO website VALUES (?, ?)').run('unexpected-type', '{"resourceType":"game","name":"Do not include"}')
    let openedReadOnly = false
    function ReadOnlyDatabase(filename: string, options: { readonly?: boolean, fileMustExist?: boolean }) {
      openedReadOnly = options.readonly === true && options.fileMustExist === true
      return new Database(filename, options)
    }
    const read = createLanLibraryReader({ Database: ReadOnlyDatabase, resolveDatabasePath: () => databasePath })

    expect(read({ type: '', query: 'CATALOG GAME', page: 1 })).toEqual({
      items: [{ name: 'Lan Catalog Game', type: 'games', tags: ['demo', 'a'.repeat(80)] }],
      total: 1,
      page: 1,
      pageSize: 24,
    })
    expect(openedReadOnly).toBe(true)
    expect(read({ type: 'website', query: '', page: 2 })).toMatchObject({
      total: 26,
      page: 2,
      items: [{ type: 'website' }, { type: 'website' }],
    })
    expect(read({ type: 'audio', query: 'One track', page: 1 }).items)
      .toEqual([{ name: 'One track', type: 'audio', tags: [], durationSeconds: 72 }])
    expect(read({ type: 'audio', query: 'Invalid saved', page: 1 }).items)
      .toEqual([{ name: 'Invalid saved duration', type: 'audio', tags: [] }])
    expect(read({ type: 'video', query: 'Flat saved', page: 1 }).items)
      .toEqual([{ name: 'Flat saved duration', type: 'video', tags: [], durationSeconds: 31 }])
    expect(read({ type: 'audioFolder', query: '', page: 1 }).items)
      .toEqual([{ name: 'One album', type: 'audioFolder', tags: [] }])
    expect(() => read({ type: 'settings', query: '', page: 1 })).toThrow('INVALID_RESOURCE_TYPE')
    expect(read({ type: '', query: '%', page: 1 }).total).toBe(0)
  } finally {
    database.close()
    unlinkSync(databasePath)
    rmdirSync(directory)
  }
})

test('reads the saved theme pack and sanitized details for a single canonical resource', () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-detail-'))
  const databasePath = join(directory, 'library.db')
  const database = new Database(databasePath)
  try {
    for (const table of ['settings', 'website', 'audio']) {
      database.exec('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    }
    const save = (table: string, id: string, data: object) =>
      database.prepare('INSERT OR REPLACE INTO "' + table + '" VALUES (?, ?)').run(id, JSON.stringify(data))
    const website = {
      name: 'N'.repeat(200),
      tags: ['a'.repeat(100), true, ...Array(20).fill('demo')],
      description: { value: 'D'.repeat(1100) },
      resourcePath: { value: ' HTTPS://EXAMPLE.TEST:443/library?from=phone#preview ' },
      coverPath: 'private-cover.png',
    }
    save('website', '1', website)
    save('audio', '1', { name: 'Recording', resourceType: 'audioFolder', resourcePath: 'https://example.test/' })
    save('settings', 'not-main', { appearance: { themeId: 'a' } })
    const storage = { Database, resolveDatabasePath: () => databasePath }
    const library = createLanLibraryReader({ ...storage, includeResourceReferences: true })
    const detail = createLanResourceReader(storage)
    const readList = () => library({ type: 'website', query: '', page: 1 })
    const expected = { name: 'N'.repeat(180), tags: ['a'.repeat(80), ...Array(11).fill('demo')], type: 'website' }
    expect(readList().themePack).toBe('b')
    for (const [settings, themePack] of [
      [{ appearance: { themeId: 'd' }, theme: 'a' }, 'd'],
      [{ appearance: { themeId: 'auto' } }, 'a'],
      [{ theme: 'light' }, 'a'],
      [{ theme: 'd' }, 'd'],
      [{ appearance: {}, theme: 'light' }, 'a'],
      [{ appearance: { themeId: 'custom' }, theme: 'd' }, 'b'],
    ] as const) {
      save('settings', 'main', settings)
      expect(readList().themePack).toBe(themePack)
    }
    const [{ resourceReference, ...summary }] = readList().items
    expect(summary).toEqual(expected)
    const expectedDetail = { ...expected, tags: ['a'.repeat(100), 'demo'], description: 'D'.repeat(1000) }
    expect(detail(resourceReference)).toEqual({
      ...expectedDetail,
      websiteUrl: 'https://example.test/library?from=phone#preview',
    })
    for (const resourcePath of [
      'file:///C:/private/file.html',
      'javascript:alert(1)',
      'https://user:password@example.test/',
      'https:\\\\example.test',
      'https:///example.test',
      'https://example.test/\0private',
      'not a link',
      'https://example.test/' + 'a'.repeat(2048),
    ]) {
      save('website', '1', { ...website, resourcePath })
      expect(detail(resourceReference)).toEqual(expectedDetail)
    }
    expect(detail({ ...resourceReference, type: 'audioFolder' })).toEqual({
      name: 'Recording', type: 'audioFolder', tags: [],
    })
    expect(detail({ ...resourceReference, type: 'audio' })).toBeNull()
    expect(detail({ ...resourceReference, type: 'settings' })).toBeNull()
    expect(detail({ ...resourceReference, databasePath: 'old-save.db' })).toBeNull()
    database.prepare('DELETE FROM website WHERE id = ?').run('1')
    expect(detail(resourceReference)).toBeNull()
  } finally {
    database.close()
    unlinkSync(databasePath)
    rmdirSync(directory)
  }
})

test('lists and reads saved and registered local raster sources without following other cover locations', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-cover-'))
  const data = join(directory, 'SaveData')
  const game = join(data, 'Game')
  const covers = join(game, 'Covers')
  const databasePath = join(data, 'database.db')
  const savedImage = join(covers, 'preview.png')
  const originalImage = join(directory, 'single-image.png')
  mkdirSync(covers, { recursive: true })
  writeFileSync(savedImage, samplePng)
  writeFileSync(originalImage, samplePng)
  const database = new Database(databasePath)
  try {
    for (const table of RESOURCE_TABLES) {
      database.exec('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    }
    const insert = (table: string, id: string, data: object) =>
      database.prepare('INSERT INTO "' + table + '" VALUES (?, ?)').run(id, JSON.stringify(data))
    const binding = { stableId: 'fixture', version: 1 }
    insert('games', 'game-canonical', { name: 'Cover', resourceType: 'game', coverPath: { value: 'Game/Covers/preview.png' } })
    insert('games', 'game-outside', { name: 'Outside', coverPath: originalImage, cover: 'Game/Covers/../../../single-image.png' })
    insert('website', 'site-local', { name: 'Local icon', favicon: 'data:image/png;base64,' + samplePng.toString('base64') })
    insert('website', 'site-remote', { name: 'Remote icon', favicon: 'https://assets.example.invalid/preview.png' })
    insert('singleImage', 'image-local', { name: 'Photo', resourcePath: originalImage, storageBinding: binding })
    database.prepare('INSERT INTO games VALUES (?, ?)').run('malformed', 'not-json')

    const readLibrary = createLanLibraryReader({ Database, resolveDatabasePath: () => databasePath, includeCoverReferences: true })
    const readCatalogItem = createLanCatalogItemReader({ Database, resolveDatabasePath: () => databasePath })
    const rows = readLibrary({ query: '', type: '', page: 1 }).items
    const sources = rows.filter((row: any) => row.coverReference).map((row: any) => row.name)
    expect(sources).toEqual(['Cover', 'Local icon', 'Photo'])
    const reference = (name: string) => rows.find((row: any) => row.name === name)?.coverReference
    const projectedCoverItem = readCatalogItem(reference('Cover'))
    expect(projectedCoverItem).toMatchObject({ name: 'Cover', coverReference: reference('Cover') })
    expect(readCatalogItem({ ...reference('Cover'), databasePath: 'old-profile.db' })).toBeNull()
    const scaleRequests: { width?: number; height?: number }[] = []
    const decode = (bytes: Buffer, extension: string) => {
      expect(bytes).toEqual(samplePng)
      expect(extension).toBe('.png')
      return {
        ok: true,
        size: { width: 500, height: 1000 },
        image: {
          resize: (size: { width?: number; height?: number }) => {
            scaleRequests.push(size)
            return { toPNG: () => samplePng }
          },
        },
      }
    }
    const resolveSingleImage = (stored: unknown, source: string) => {
      expect(stored).toEqual(binding)
      expect(source).toBe(originalImage)
      return { success: true, status: 'AVAILABLE', resolvedPath: source }
    }
    const readCover = createLanCoverReader({ Database, resolveDatabasePath: () => databasePath, decode, resolveSingleImage })
    expect(await readCover(reference('Cover'))).toEqual(samplePng)
    expect(await readCover(reference('Local icon'))).toEqual(samplePng)
    expect(await readCover(reference('Photo'))).toEqual(samplePng)
    expect(scaleRequests).toEqual([{ height: 320 }, { height: 320 }, { height: 320 }])
    expect(await readCover({ databasePath, id: 'game-outside', type: 'games' })).toBeNull()
    expect(await readCover({ databasePath, id: 'site-remote', type: 'website' })).toBeNull()
    expect(await readCover({ id: 'game-canonical', type: 'games', databasePath: join(directory, 'stale.db') })).toBeNull()
  } finally {
    database.close()
    for (const file of [databasePath, savedImage, originalImage]) unlinkSync(file)
    for (const folder of [covers, game, data, directory]) rmdirSync(folder)
  }
})

test('looks up cached thumbnails with the persisted resource type aliases', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-preview-alias-'))
  const saveData = join(directory, 'SaveData')
  const gamePath = join(directory, 'game.mp4')
  const moviePath = join(directory, 'movie.mp4')
  const sourceFiles = [gamePath, moviePath]
  const animationFolder = join(directory, 'animation')
  const databasePath = join(saveData, 'library.db')
  const cacheRoot = join(directory, 'Thumbnails', 'auto')
  mkdirSync(saveData, { recursive: true })
  mkdirSync(animationFolder, { recursive: true })
  for (const sourcePath of sourceFiles) writeFileSync(sourcePath, 'synthetic media source')

  const image: any = {
    isEmpty: () => false,
    getSize: () => ({ width: 320, height: 180 }),
    resize: () => image,
    toJPEG: () => sampleJpeg,
  }
  const nativeImage = {
    createFromBuffer: () => image,
    createFromPath: () => image,
    createThumbnailFromPath: async () => image,
  }
  const previewService = createResourcePreviewService({
    app: { getFileIcon: async () => image },
    nativeImage,
    readPreviewContent: async () => null,
    resolveResourcePath: async (_binding: unknown, resourcePath: string) => ({
      success: true, status: 'AVAILABLE', resolvedPath: resourcePath,
    }),
    getSaveDataDirectory: () => join(directory, 'isolated-save-data'),
    getCacheRoot: () => cacheRoot,
    getLegacyCacheRoot: () => join(directory, 'legacy-thumbnail-cache'),
    findPreviewSidecar: async () => null,
  })
  const cases = [
    { table: 'games', id: 'game-alias', storedType: 'game', referenceType: 'games', resourcePath: gamePath },
    { table: 'games', id: 'game-legacy-default', storedType: 'game', referenceType: 'games', resourcePath: gamePath, omitType: true },
    { table: 'video', id: 'movie-alias', storedType: 'movie', referenceType: 'video', resourcePath: moviePath },
    { table: 'videoFolder', id: 'animation-alias', storedType: 'animation', referenceType: 'videoFolder', resourcePath: animationFolder },
  ]
  const database = new Database(databasePath)
  try {
    for (const table of new Set(cases.map(item => item.table))) {
      database.exec('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    }
    for (const item of cases) {
      const generated = await previewService.getResourcePreview({
        resourcePath: item.resourcePath,
        resourceType: item.storedType,
      })
      expect(generated).toMatchObject({ success: true, data: { kind: 'thumbnail' } })
      const record = {
        name: item.id,
        ...(item.omitType ? {} : { resourceType: item.storedType }),
        resourcePath: item.resourcePath,
      }
      database.prepare('INSERT INTO "' + item.table + '" VALUES (?, ?)').run(item.id, JSON.stringify(record))
    }

    const readCover = createLanCoverReader({
      Database,
      resolveDatabasePath: () => databasePath,
      resourcePreviewService: previewService,
      decode: (bytes: Buffer, extension: string) => {
        expect(bytes).toEqual(sampleJpeg)
        expect(extension).toBe('.jpg')
        return { ok: true, size: { width: 1, height: 1 }, image: { toPNG: () => samplePng } }
      },
    })
    for (const item of cases) {
      await expect(readCover({ id: item.id, type: item.referenceType, databasePath })).resolves.toEqual(samplePng)
    }
  } finally {
    if (database.open) database.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('drops saved and original single-image previews after the selected database changes during reads', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-stale-profile-cover-'))
  const saveData = join(directory, 'SaveData')
  const manualCoverDirectory = join(saveData, 'Game', 'Covers')
  const databasePath = join(saveData, 'library.db')
  const manualPath = join(manualCoverDirectory, 'manual.png')
  const originalPath = join(directory, 'photo.png')
  const changedDatabasePath = join(directory, 'next-profile.db')
  mkdirSync(manualCoverDirectory, { recursive: true })
  writeFileSync(manualPath, samplePng)
  writeFileSync(originalPath, samplePng)
  const database = new Database(databasePath)
  try {
    database.exec('CREATE TABLE games (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    database.exec('CREATE TABLE singleImage (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    database.prepare('INSERT INTO games VALUES (?, ?)').run('manual-game', JSON.stringify({
      name: 'Manual game', resourceType: 'game', coverPath: 'Game/Covers/manual.png',
    }))
    database.prepare('INSERT INTO singleImage VALUES (?, ?)').run('original-image', JSON.stringify({
      name: 'Original image', resourceType: 'singleImage', resourcePath: originalPath,
    }))

    const decode = (bytes: Buffer, extension: string) => {
      expect(bytes).toEqual(samplePng)
      expect(extension).toBe('.png')
      return { ok: true, size: { width: 1, height: 1 }, image: { toPNG: () => samplePng } }
    }
    const createReaderWithProfileSwap = () => {
      let resolveCount = 0
      return createLanCoverReader({
        Database,
        resolveDatabasePath: () => resolveCount++ === 0 ? databasePath : changedDatabasePath,
        decode,
        resolveSingleImage: async (_binding: unknown, source: string) => ({
          success: true, status: 'AVAILABLE', resolvedPath: source,
        }),
      })
    }

    await expect(createReaderWithProfileSwap()({
      id: 'manual-game', type: 'games', databasePath,
    })).resolves.toBeNull()
    await expect(createReaderWithProfileSwap()({
      id: 'original-image', type: 'singleImage', databasePath,
    })).resolves.toBeNull()
  } finally {
    if (database.open) database.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('serves original single-image covers only without a manual cover and while disguise stays off', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-original-cover-'))
  const databasePath = join(directory, 'library.db')
  const originalPath = join(directory, 'photo.png')
  writeFileSync(originalPath, samplePng)
  const database = new Database(databasePath)
  try {
    database.exec('CREATE TABLE singleImage (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    database.exec('CREATE TABLE settings (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    const insert = database.prepare('INSERT INTO singleImage VALUES (?, ?)')
    const original = { resourceType: 'singleImage', resourcePath: originalPath }
    insert.run('original', JSON.stringify(original))
    insert.run('manual', JSON.stringify({ ...original, coverPath: 'SingleImage/Covers/missing.png' }))
    const setDisguise = (disguiseMode: boolean) => database.prepare(
      "INSERT OR REPLACE INTO settings VALUES ('main', ?)",
    ).run(JSON.stringify({ disguiseMode }))
    let enableDisguiseDuringRead = false
    let reads = 0
    const readCover = createLanCoverReader({
      Database,
      resolveDatabasePath: () => databasePath,
      decode: () => ({
        ok: true, size: { width: 1, height: 1 }, image: { toPNG: () => samplePng },
      }),
      resolveSingleImage: async (_binding: unknown, source: string) => {
        reads++
        if (enableDisguiseDuringRead) setDisguise(true)
        return { success: true, status: 'AVAILABLE', resolvedPath: source }
      },
    })
    const reference = { id: 'original', type: 'singleImage', databasePath }

    await expect(readCover(reference)).resolves.toEqual(samplePng)
    await expect(readCover({ ...reference, id: 'manual' })).resolves.toBeNull()
    setDisguise(true)
    await expect(readCover(reference)).resolves.toBeNull()
    expect(reads).toBe(1)

    setDisguise(false)
    enableDisguiseDuringRead = true
    await expect(readCover(reference)).resolves.toBeNull()
    expect(reads).toBe(2)
  } finally {
    database.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

const adapterHost = createLanMobileHost({ readLibrary: () => { throw new Error('not active') } })
const networkAddress = adapterHost.status().interfaces[0]?.address

test.skipIf(!networkAddress)('serves only cached local LAN previews, hides paths, honors manual covers and disguise settings', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-cached-cover-'))
  const saveData = join(directory, 'SaveData')
  const manualCoverDirectory = join(saveData, 'SingleImage', 'Covers')
  const cacheDirectory = join(directory, 'thumbnail-cache')
  const databasePath = join(saveData, 'library.db')
  const sourcePath = join(directory, 'owned-video.mp4')
  const cachedPath = join(cacheDirectory, 'preview.jpg')
  mkdirSync(saveData, { recursive: true })
  mkdirSync(manualCoverDirectory, { recursive: true })
  mkdirSync(cacheDirectory, { recursive: true })
  writeFileSync(cachedPath, sampleJpeg)
  writeFileSync(join(manualCoverDirectory, 'manual.png'), samplePng)
  const database = new Database(databasePath)
  const storage = { Database, resolveDatabasePath: () => databasePath }
  const cachedPreviewCalls: Record<string, unknown>[] = []
  let generationCalls = 0
  let selectedCachePath: string | null = cachedPath
  let pauseNextLookup = false
  let notifyLookupEntered: (() => void) | null = null
  let lookupEntered: Promise<void> | null = null
  let releaseLookup: ((value: { path: string, version: number } | null) => void) | null = null
  const resourcePreviewService = {
    async getCachedResourcePreviewPath(input: Record<string, unknown>) {
      cachedPreviewCalls.push(input)
      if (pauseNextLookup) {
        pauseNextLookup = false
        notifyLookupEntered?.()
        return new Promise<{ path: string, version: number } | null>(resolve => { releaseLookup = resolve })
      }
      return selectedCachePath ? { path: selectedCachePath, version: 123 } : null
    },
    async getResourcePreview() {
      generationCalls += 1
      throw new Error('LAN cover reads must never generate previews')
    },
  }
  let host: ReturnType<typeof createLanMobileHost> | null = null
  try {
    for (const table of RESOURCE_TABLES) {
      database.exec('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    }
    database.exec('CREATE TABLE settings (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    database.prepare('INSERT INTO settings VALUES (?, ?)').run('main', JSON.stringify({ disguiseMode: false }))
    database.prepare('INSERT INTO video VALUES (?, ?)').run('video-cached', JSON.stringify({
      name: 'Cached video', resourceType: 'video', resourcePath: sourcePath,
      storageBinding: { version: 1, stableId: 'fixture-volume', relativePath: 'owned-video.mp4' },
    }))
    database.prepare('INSERT INTO games VALUES (?, ?)').run('game-broken-cover', JSON.stringify({
      name: 'Broken manual cover', resourceType: 'games', resourcePath: sourcePath,
      coverPath: 'Game/Covers/missing.png',
    }))
    database.prepare('INSERT INTO singleImage VALUES (?, ?)').run('image-manual-cover', JSON.stringify({
      name: 'Manual image cover', resourceType: 'singleImage', resourcePath: sourcePath,
      coverPath: 'SingleImage/Covers/manual.png',
    }))

    database.prepare('INSERT INTO singleImage VALUES (?, ?)').run('image-original-cover', JSON.stringify({
      name: 'Original image cover', resourceType: 'singleImage', resourcePath: join(directory, 'original.png'),
    }))

    const readCover = createLanCoverReader({
      ...storage,
      resourcePreviewService,
      decode: (bytes: Buffer, extension: string) => {
        if (extension === '.jpg') expect(bytes).toEqual(sampleJpeg)
        else {
          expect(extension).toBe('.png')
          expect(bytes).toEqual(samplePng)
        }
        return { ok: true, size: { width: 1, height: 1 }, image: { toPNG: () => samplePng } }
      },
    })
    host = createLanMobileHost({
      readLibrary: createLanLibraryReader({ ...storage, includeCoverReferences: true }),
      readCover,
    })

    const started = await host.start({ address: networkAddress })
    const address = started.url as string
    const token = (await api(address, '/api/pair', { code: started.code })).body.token
    const page = await api(address, '/api/library?page=1', { token })
    const cachedItem = page.body.items.find((item: any) => item.name === 'Cached video')
    const manualItem = page.body.items.find((item: any) => item.name === 'Broken manual cover')
    const manualImageItem = page.body.items.find((item: any) => item.name === 'Manual image cover')
    expect(cachedItem.coverId).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(manualItem.coverId).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(page.body.items.find((item: any) => item.name === 'Original image cover')?.coverId).toBeTruthy()
    expect(manualImageItem.coverId).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(JSON.stringify(page.body)).not.toContain(sourcePath)
    expect(JSON.stringify(page.body)).not.toContain(cachedPath)
    expect(JSON.stringify(page.body)).not.toContain('relativePath')

    expect((await api(address, '/api/cover/' + cachedItem.coverId)).status).toBe(401)
    expect(cachedPreviewCalls).toHaveLength(0)
    expect((await api(address, '/api/cover/' + cachedItem.coverId, { token })).body).toEqual(samplePng)
    expect(cachedPreviewCalls).toEqual([{
      resourcePath: sourcePath,
      resourceType: 'video',
      storageBinding: { version: 1, stableId: 'fixture-volume', relativePath: 'owned-video.mp4' },
    }])
    expect((await api(address, '/api/cover/' + manualImageItem.coverId, { token })).body).toEqual(samplePng)
    expect((await api(address, '/api/cover/' + manualItem.coverId, { token })).status).toBe(404)
    expect(cachedPreviewCalls).toHaveLength(1)
    expect(generationCalls).toBe(0)

    selectedCachePath = join(cacheDirectory, 'format.exe')
    expect((await api(address, '/api/cover/' + cachedItem.coverId, { token })).status).toBe(404)
    expect(cachedPreviewCalls).toHaveLength(2)
    expect(generationCalls).toBe(0)

    selectedCachePath = cachedPath
    pauseNextLookup = true
    lookupEntered = new Promise<void>(resolve => { notifyLookupEntered = resolve })
    const inFlightCover = api(address, '/api/cover/' + cachedItem.coverId, { token })
    await lookupEntered
    database.prepare('UPDATE settings SET jsonData = ? WHERE id = ?').run(
      JSON.stringify({ disguiseMode: true }), 'main',
    )
    releaseLookup?.({ path: cachedPath, version: 123 })
    releaseLookup = null
    expect((await inFlightCover).status).toBe(404)
    expect(cachedPreviewCalls).toHaveLength(3)

    const disguisedPage = await api(address, '/api/library?page=1', { token })
    expect(disguisedPage.body.items.find((item: any) => item.name === 'Cached video')?.coverId).toBeUndefined()
    expect(disguisedPage.body.items.find((item: any) => item.name === 'Original image cover')?.coverId).toBeUndefined()
    expect(disguisedPage.body.items.find((item: any) => item.name === 'Manual image cover')?.coverId).toBeTruthy()
    expect((await api(address, '/api/cover/' + cachedItem.coverId, { token })).status).toBe(404)
    expect((await api(address, '/api/cover/' + manualImageItem.coverId, { token })).body).toEqual(samplePng)
    expect(cachedPreviewCalls).toHaveLength(3)
    expect(generationCalls).toBe(0)
  } finally {
    releaseLookup?.({ path: cachedPath, version: 123 })
    if (database.open) database.close()
    if (host) await host.stop()
    rmSync(directory, { recursive: true, force: true })
  }
})

test.skipIf(!networkAddress)('exposes paired home ranking, category scopes and the current desktop theme', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-home-'))
  const databasePath = join(directory, 'library.db')
  const database = new Database(databasePath)
  const storage = { Database, resolveDatabasePath: () => databasePath }
  const custom = 'custom-1720000000000-abcdef01'
  const hidden = 'custom-1720000000000-abcdef02'
  let availabilityReads = 0
  let disableDuringHomeRead = false
  const saveSettings = (enabled: boolean, themeId = 'a') =>
    database.prepare("INSERT OR REPLACE INTO settings VALUES ('main', ?)").run(
      JSON.stringify({ recommendations: { enabled }, appearance: { themeId } }),
    )
  const host = createLanMobileHost({
    readLibrary: createLanLibraryReader({ ...storage, includeCoverReferences: true, includeResourceReferences: true }),
    readResource: createLanResourceReader(storage),
    readCover: () => samplePng,
    readHome: createLanDiscoveryReader({
      ...storage,
      availabilityResolver: {
        async resolveAvailabilityBatchAsync(entries: unknown[]) {
          availabilityReads += 1
          if (disableDuringHomeRead) saveSettings(false, 'd')
          return new Map(entries.map((_entry, index) => [index, 'available']))
        },
      },
    }),
    categoryFilterEnabled: true,
  })
  try {
    for (const table of RESOURCE_TABLES) {
      database.exec('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    }
    database.exec(`
      CREATE TABLE settings (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL);
      CREATE TABLE resource_folders (id TEXT, pageId TEXT, resourceType TEXT, jsonData TEXT);
      CREATE TABLE categories (id TEXT PRIMARY KEY, kind TEXT, displayName TEXT, sortOrder INTEGER, isHidden INTEGER);
      CREATE TABLE category_members (categoryId TEXT, resourceType TEXT, resourceId TEXT,
        PRIMARY KEY (categoryId, resourceType, resourceId));
      CREATE TABLE websites_page (id TEXT PRIMARY KEY, resourceType TEXT, resourceId TEXT);
      INSERT INTO categories VALUES ('websites', 'system', '我的站点', 1, 0);
      INSERT INTO categories VALUES ('novels', 'system', '小说', 3, 0);
      INSERT INTO websites_page VALUES ('valid-legacy', 'websites', 'one');
      INSERT INTO websites_page VALUES ('stale', 'website', 'missing');
      INSERT INTO websites_page VALUES ('wrong-kind', 'games', 'two');
    `)
    const insertCategory = database.prepare('INSERT INTO categories VALUES (?, ?, ?, ?, ?)')
    insertCategory.run(custom, 'custom', '收集箱', 2, 0)
    insertCategory.run(hidden, 'custom', '隐藏分类', 4, 1)
    const member = database.prepare('INSERT INTO category_members VALUES (?, ?, ?)')
    member.run(custom, 'website', 'two')
    member.run(custom, 'video', 'one')
    member.run(custom, 'website', 'missing')
    member.run(hidden, 'website', 'one')
    const addWebsite = database.prepare('INSERT INTO website VALUES (?, ?)')
    addWebsite.run('one', JSON.stringify({
      name: 'Favorite bookmark', resourceType: 'website', resourcePath: 'https://example.test/one',
      isFavorite: true, coverPath: 'data:image/png;base64,' + samplePng.toString('base64'),
    }))
    addWebsite.run('two', JSON.stringify({ name: 'Other bookmark', resourceType: 'website', resourcePath: 'https://example.test/two' }))
    database.prepare('INSERT INTO video VALUES (?, ?)').run('one', JSON.stringify({
      name: 'Video with shared ID', resourceType: 'movie', resourcePath: 'fixture.mp4',
    }))
    saveSettings(true)

    const start = await host.start({ address: networkAddress })
    const address = start.url as string
    expect((await api(address, '/api/home')).status).toBe(401)
    expect(availabilityReads).toBe(0)
    const token = (await api(address, '/api/pair', { code: start.code })).body.token
    const home = await api(address, '/api/home', { token })
    const categories = [
      { id: 'websites', title: '我的站点', kind: 'system', count: 1, type: 'website' },
      { id: custom, title: '收集箱', kind: 'custom', count: 2 },
      { id: 'novels', title: '小说', kind: 'system', count: 0, type: 'novel' },
    ]
    expect(home.status).toBe(200)
    expect(home.body).toMatchObject({ recommendationsStatus: 'ready', categories, themePack: 'a' })
    const favorite = home.body.recommendations[0]
    expect(favorite).toEqual({
      name: 'Favorite bookmark', type: 'website', tags: [], resourceId: expect.stringMatching(/^[a-z0-9_-]{22}$/i),
      coverId: expect.stringMatching(/^[a-z0-9_-]{22}$/i),
    })
    expect((await api(address, '/api/cover/' + favorite.coverId, { token })).body).toEqual(samplePng)
    expect((await api(address, '/api/resource/' + favorite.resourceId, { token })).status).toBe(200)
    expect(JSON.stringify(home.body)).not.toContain(databasePath)
    expect(JSON.stringify(home.body)).not.toContain(samplePng.toString('base64'))

    const websites = await api(address, '/api/library?category=websites', { token })
    expect(websites.body).toMatchObject({
      total: 1, items: [favorite], homeEnabled: true, categoryFilterEnabled: true,
    })
    const customItems = await api(address, '/api/library?category=' + custom, { token })
    expect(customItems.body).toMatchObject({
      total: 2, items: [{ name: 'Other bookmark' }, { name: 'Video with shared ID' }],
    })
    expect((await api(address, '/api/library?category=' + custom + '&type=video', { token })).body)
      .toMatchObject({ total: 1, items: [{ name: 'Video with shared ID' }] })
    expect((await api(address, '/api/library?category=novels', { token })).body).toMatchObject({ total: 0, items: [] })
    expect((await api(address, '/api/library?category=' + hidden, { token })).status).toBe(404)
    expect((await api(address, '/api/library?category=websites&category=novels', { token })).status).toBe(400)
    expect((await api(address, '/api/library?category=website_page', { token })).status).toBe(400)

    disableDuringHomeRead = true
    const expectedDisabled = { recommendationsStatus: 'disabled', recommendations: [], categories, themePack: 'd' }
    expect((await api(address, '/api/home', { token })).body).toEqual(expectedDisabled)
    expect((await api(address, '/api/home', { token })).body).toEqual(expectedDisabled)
    expect(availabilityReads).toBe(2)

    disableDuringHomeRead = false
    saveSettings(true, 'b')
    database.exec('DROP TABLE resource_folders')
    expect((await api(address, '/api/home', { token })).body)
      .toEqual({ recommendationsStatus: 'unavailable', recommendations: [], categories, themePack: 'b' })
  } finally {
    await host.stop()
    database.close()
    unlinkSync(databasePath)
    rmdirSync(directory)
  }
})

test('pages dense mixed-media categories with long labels, missing covers and unknown durations', () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-visual-catalog-'))
  const databasePath = join(directory, 'library.db')
  const database = new Database(databasePath)
  const category = 'custom-1720000000000-abcdef03'
  const longName = '样例25 · 海岸慢镜－冬季潮线与山路拍摄记录 Coast Walk 2026'
  try {
    for (const table of RESOURCE_TABLES) {
      database.exec('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    }
    database.exec(`
      CREATE TABLE categories (id TEXT PRIMARY KEY, kind TEXT, displayName TEXT, sortOrder INTEGER, isHidden INTEGER);
      CREATE TABLE category_members (categoryId TEXT, resourceType TEXT, resourceId TEXT,
        PRIMARY KEY (categoryId, resourceType, resourceId));
    `)
    database.prepare('INSERT INTO categories VALUES (?, ?, ?, ?, ?)').run(category, 'custom', '海岸纪行', 1, 0)
    const addMember = database.prepare('INSERT INTO category_members VALUES (?, ?, ?)')
    const addVideo = database.prepare('INSERT INTO video VALUES (?, ?)')
    const tags = ['海岸', '冬季', '潮线', '自然纪录', '长标题', '大字体', '无封面', '多标签']
    for (let index = 1; index <= 25; index += 1) {
      const id = String(index).padStart(2, '0')
      addVideo.run(id, JSON.stringify({
        name: index === 25 ? longName : '样例' + id,
        resourceType: 'video',
        tags: index === 25 ? tags : ['海岸'],
        duration: index === 25 ? 0 : 90,
      }))
      addMember.run(category, 'video', id)
    }
    addVideo.run('outside', JSON.stringify({ name: '样例00 · 其他分类', resourceType: 'video', tags: ['海岸'] }))
    database.prepare('INSERT INTO audio VALUES (?, ?)').run('25', JSON.stringify({
      name: '样例26 · 浪声', resourceType: 'audio', duration: { value: 36 }, tags: ['海岸'],
    }))
    addMember.run(category, 'audio', '25')
    const read = createLanLibraryReader({
      Database,
      resolveDatabasePath: () => databasePath,
      includeCoverReferences: true,
    })
    const first = read({ category, type: '', query: '', page: 1 })
    expect(first).toMatchObject({ total: 26, pageSize: 24, page: 1 })
    expect(first.items).toHaveLength(24)
    expect(first.items[0].name).toBe('样例01')
    expect(first.items.at(-1).name).toBe('样例24')
    expect(read({ category, type: '', query: '', page: 2 })).toMatchObject({
      total: 26,
      page: 2,
      items: [
        { name: longName, type: 'video', tags },
        { name: '样例26 · 浪声', type: 'audio', durationSeconds: 36 },
      ],
    })
    const filtered = read({ category, type: 'video', query: 'COAST WALK', page: 1, tag: '冬季' })
    expect(filtered.items).toEqual([{ name: longName, type: 'video', tags }])
    expect(read({ category, type: 'video', query: 'COAST WALK', page: 1, tag: '冬' }).items).toEqual([])
  } finally {
    database.close()
    unlinkSync(databasePath)
    rmdirSync(directory)
  }
})

test('filters tags exactly with legacy fallback and uses the indexed identities once migrated', () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-tag-'))
  const databasePath = join(directory, 'library.db')
  const database = new Database(databasePath)
  try {
    for (const table of RESOURCE_TABLES) {
      database.exec('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    }
    const insert = (id: string, name: string, tags: unknown) =>
      database.prepare('INSERT INTO website VALUES (?, ?)').run(id, JSON.stringify({ name, tags }))
    const longTag = '标'.repeat(94)
    insert('one', 'Alpha', ['ＳＣＩ  ＦＩ', 'Sci Fi', longTag])
    insert('two', 'Beta', ['Sci Fi bonus'])
    insert('three', 'Gamma', '["Sci Fi"]')
    const storage = { Database, resolveDatabasePath: () => databasePath }
    const read = createLanLibraryReader(storage)
    const detail = createLanResourceReader(storage)
    const list = (tag: string) => read({ type: 'website', query: '', page: 1, tag })
    const detailFor = (id: string) => detail({ id, type: 'website', databasePath })
    expect(list('sci fi')).toMatchObject({ total: 1, items: [{ name: 'Alpha' }] })
    expect(list('sci').total).toBe(0)
    expect(list(longTag)).toMatchObject({ total: 1, items: [{ name: 'Alpha' }] })
    expect(detailFor('one').tags).toEqual(['ＳＣＩ  ＦＩ', longTag])
    expect(detailFor('three').tags).toEqual([])

    database.exec(`
      CREATE TABLE resource_tags (
        entityKind TEXT, resourceType TEXT, resourceId TEXT, tagDisplay TEXT, tagCanonical TEXT,
        PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical)
      );
      INSERT INTO resource_tags VALUES ('folder', 'website', 'one', 'Sci Fi', 'sci fi');
      INSERT INTO resource_tags VALUES ('resource', 'other', 'one', 'Sci Fi', 'sci fi');
      INSERT INTO resource_tags VALUES ('resource', 'website', 'two', 'Sci Fi', 'sci fi');
    `)
    expect(list('ＳＣＩ  ＦＩ')).toMatchObject({ total: 1, items: [{ name: 'Beta' }] })
    expect(detailFor('one').tags).toEqual([])
    expect(detailFor('two').tags).toEqual(['Sci Fi'])
    expect(read({ type: 'website', query: 'Alpha', page: 1, tag: 'sci fi' }).total).toBe(0)
    expect(() => list(' ')).toThrow('INVALID_TAG')
  } finally {
    database.close()
    unlinkSync(databasePath)
    rmdirSync(directory)
  }
})

test('narrows category and exact-tag candidates through their indexed member sets before catalog projection', () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-indexed-scope-'))
  const databasePath = join(directory, 'library.db')
  const database = new Database(databasePath)
  const category = 'custom-1720000000000-abcdef80'
  try {
    database.exec(`
      CREATE TABLE video (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL);
      CREATE TABLE categories (id TEXT PRIMARY KEY, kind TEXT, displayName TEXT, isHidden INTEGER);
      CREATE TABLE category_members (categoryId TEXT, resourceType TEXT, resourceId TEXT,
        PRIMARY KEY (categoryId, resourceType, resourceId));
      CREATE TABLE resource_tags (entityKind TEXT, resourceType TEXT, resourceId TEXT, tagDisplay TEXT, tagCanonical TEXT,
        PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical));
      CREATE INDEX idx_lan_category_scope ON category_members(categoryId, resourceType, resourceId);
      CREATE INDEX idx_lan_tag_canonical ON resource_tags(tagCanonical);
    `)
    database.prepare('INSERT INTO categories VALUES (?, ?, ?, 0)').run(category, 'custom', 'Coast')
    const addVideo = database.prepare('INSERT INTO video VALUES (?, ?)')
    addVideo.run('match-b', JSON.stringify({ name: 'Coastal Beta', resourceType: 'video', tags: ['Coast'] }))
    addVideo.run('match-a', JSON.stringify({ name: 'Coastal Alpha', resourceType: 'video', tags: ['Coast'] }))
    addVideo.run('tag-only', JSON.stringify({ name: 'Coastal Outside Category', resourceType: 'video', tags: ['Coast'] }))
    addVideo.run('category-only', JSON.stringify({ name: 'Category Without Tag', resourceType: 'video', tags: ['Forest'] }))
    addVideo.run('wrong-identity', JSON.stringify({ name: 'Wrong Membership Identity', resourceType: 'video', tags: ['Coast'] }))
    const addMember = database.prepare('INSERT INTO category_members VALUES (?, ?, ?)')
    addMember.run(category, 'video', 'match-a')
    addMember.run(category, 'video', 'match-b')
    addMember.run(category, 'video', 'category-only')
    addMember.run(category, 'videoFolder', 'wrong-identity')
    const addTag = database.prepare('INSERT INTO resource_tags VALUES (?, ?, ?, ?, ?)')
    for (const id of ['match-a', 'match-b', 'tag-only', 'wrong-identity']) {
      addTag.run('resource', 'video', id, 'Coast', 'coast')
    }
    const read = createLanLibraryReader({ Database, resolveDatabasePath: () => databasePath })
    expect(read({ type: 'video', query: '', page: 1, category, tag: 'Coast' })).toMatchObject({
      total: 2,
      items: [
        { name: 'Coastal Alpha', type: 'video' },
        { name: 'Coastal Beta', type: 'video' },
      ],
    })

    const scopedSql = 'EXPLAIN QUERY PLAN SELECT id, type' +
      visibleCatalogFrom(new Set(['video']), {
        categoryId: category, tagCanonical: 'coast', tagCanonicalIndex: catalogTagCanonicalIndex(database),
      }) +
      ' AND type = @type'
    const plan = database.prepare(scopedSql).all({ category, tag: 'coast', type: 'video' })
      .map((row: { detail: string }) => row.detail).join('\n')
    expect(plan).toContain('idx_lan_category_scope')
    expect(plan).toContain('idx_lan_tag_canonical')
  } finally {
    database.close()
    unlinkSync(databasePath)
    rmdirSync(directory)
  }
})

test('does not force a partial tag index that excludes resource rows', () => {
  for (const scenario of [
    { name: 'partial-only', createFullIndex: false, expectedIndex: null },
    { name: 'full-and-partial', createFullIndex: true, expectedIndex: 'tag global' },
  ]) {
    const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-partial-tag-index-'))
    const databasePath = join(directory, 'library.db')
    const database = new Database(databasePath)
    try {
      database.exec(`
        CREATE TABLE video (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL);
        CREATE TABLE resource_tags (entityKind TEXT, resourceType TEXT, resourceId TEXT, tagDisplay TEXT, tagCanonical TEXT,
          PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical));
      `)
      if (scenario.createFullIndex) database.exec('CREATE INDEX "tag global" ON resource_tags(tagCanonical)')
      database.exec("CREATE INDEX local_folder_tags ON resource_tags(tagCanonical) WHERE entityKind = 'folder'")
      database.prepare('INSERT INTO video VALUES (?, ?)').run('page', JSON.stringify({
        name: 'Coastal page', resourceType: 'video', tags: ['Coast'],
      }))
      const addTag = database.prepare('INSERT INTO resource_tags VALUES (?, ?, ?, ?, ?)')
      addTag.run('resource', 'video', 'page', 'Coast', 'coast')
      addTag.run('folder', 'video', 'unrelated-folder', 'Coast', 'coast')

      expect(catalogTagCanonicalIndex(database)).toBe(scenario.expectedIndex)
      const read = createLanLibraryReader({ Database, resolveDatabasePath: () => databasePath })
      expect(read({ type: 'video', query: '', page: 1, tag: 'Coast' })).toMatchObject({
        total: 1, items: [{ name: 'Coastal page', type: 'video' }],
      })
    } finally {
      database.close()
      unlinkSync(databasePath)
      rmdirSync(directory)
    }
  }
})

test.skipIf(!networkAddress)('publishes shared-tag recommendations with live opaque handles and respects the desktop setting', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-similar-'))
  const databasePath = join(directory, 'library.db')
  const database = new Database(databasePath)
  let currentPath = databasePath
  let availabilityReads = 0
  let disableDuringRead = false
  const storage = { Database, resolveDatabasePath: () => currentPath }
  const saveSettings = (enabled: boolean) => database.prepare("INSERT OR REPLACE INTO settings VALUES ('main', ?)").run(
    JSON.stringify({ recommendations: { enabled } }),
  )
  const readSimilar = createLanSimilarReader({
    ...storage,
    availabilityResolver: {
      async resolveAvailabilityBatchAsync(entries: Array<{ resourcePath: string }>) {
        availabilityReads += 1
        expect(entries.map(entry => entry.resourcePath).sort()).toEqual(['https://example.test/matching-a', 'https://example.test/matching-b'])
        if (disableDuringRead) saveSettings(false)
        return new Map(entries.map((_entry, index) => [index, 'available']))
      },
    },
  })
  let rejectSimilar = false
  const host = createLanMobileHost({
    readLibrary: createLanLibraryReader({ ...storage, includeCoverReferences: true, includeResourceReferences: true }),
    readResource: createLanResourceReader(storage),
    readSimilar: (reference: unknown) => {
      if (rejectSimilar) throw new Error('Fake unavailable recommendation engine')
      return readSimilar(reference)
    },
    readCover: () => samplePng,
    tagFilterEnabled: true,
  })
  try {
    for (const table of RESOURCE_TABLES) {
      database.exec('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    }
    database.exec(`
      CREATE TABLE settings (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL);
      CREATE TABLE resource_folders (id TEXT, pageId TEXT, resourceType TEXT, jsonData TEXT);
    `)
    const insert = (id: string, name: string, tags: string[], other = {}) =>
      database.prepare('INSERT INTO website VALUES (?, ?)').run(id, JSON.stringify({
        name, tags, resourceType: 'website', resourcePath: 'https://example.test/' + id, ...other,
      }))
    insert('source', 'Current bookmark', ['Sci Fi', 'RPG'])
    insert('matching-a', 'One shared tag', ['Sci Fi'])
    insert('matching-b', 'Two shared tags', ['ＳＣＩ ＦＩ', 'RPG'], { coverPath: 'SavedCover.png' })
    insert('unrelated', 'Unrelated favorite', ['Sci Fi bonus'], { isFavorite: true })
    saveSettings(true)

    const start = await host.start({ address: networkAddress })
    const address = start.url as string
    const token = (await api(address, '/api/pair', { code: start.code })).body.token
    const list = await api(address, '/api/library?tag=' + encodeURIComponent('ＳＣＩ  ＦＩ'), { token })
    expect(list.body).toMatchObject({ total: 3, tagFilterEnabled: true, similarEnabled: true })
    const source = list.body.items.find((item: { name: string }) => item.name === 'Current bookmark')
    const bestMatch = list.body.items.find((item: { name: string }) => item.name === 'Two shared tags')
    const endpoint = '/api/resource/' + source.resourceId
    expect((await api(address, endpoint, { token })).body).toMatchObject({ tagFilterEnabled: true, similarEnabled: true })
    expect(availabilityReads).toBe(0)
    expect((await api(address, '/api/library?tag=one&tag=two', { token })).status).toBe(400)
    expect((await api(address, endpoint + '/similar')).status).toBe(401)
    expect((await api(address, '/api/resource/AAAAAAAAAAAAAAAAAAAAAA/similar', { token })).status).toBe(404)
    const response = await api(address, endpoint + '/similar', { token })
    expect(response.status).toBe(200)
    expect(response.body.items[0]).toEqual(bestMatch)
    expect(response.body.items.map((item: { name: string }) => item.name)).toEqual(['Two shared tags', 'One shared tag'])
    expect(response.body.items[0].resourceId).toMatch(/^[a-z0-9_-]{22}$/i)
    expect(JSON.stringify(response.body)).not.toContain(databasePath)
    expect(JSON.stringify(response.body)).not.toContain('matching-b')
    expect((await api(address, '/api/resource/' + response.body.items[0].resourceId, { token })).status).toBe(200)

    disableDuringRead = true
    expect((await api(address, endpoint + '/similar', { token })).body).toEqual({ items: [] })
    expect((await api(address, endpoint + '/similar', { token })).body).toEqual({ items: [] })
    expect(availabilityReads).toBe(2)
    saveSettings(true)
    rejectSimilar = true
    expect((await api(address, endpoint + '/similar', { token })).status).toBe(503)
    expect((await api(address, endpoint, { token })).status).toBe(200)
    rejectSimilar = false
    currentPath = join(directory, 'other.db')
    expect((await api(address, endpoint + '/similar', { token })).status).toBe(404)
  } finally {
    await host.stop()
    database.close()
    unlinkSync(databasePath)
    rmdirSync(directory)
  }
})

test.skipIf(!networkAddress)('details require an explicit request and a live pairing while covers remain compatible', async () => {
  const reference = { id: 'raw-row-id', type: 'website', databasePath: 'synthetic-library.db' }
  const summary = { name: 'Web bookmark', type: 'website', tags: ['demo'] }
  const details = { ...summary, description: 'Fixture description', websiteUrl: 'https://example.test/' }
  let detailReads = 0
  const host = createLanMobileHost({
    readLibrary: () => ({
      items: [{ ...summary, resourceReference: reference, coverReference: reference }],
      total: 1,
      page: 1,
      pageSize: 24,
      themePack: 'd',
    }),
    readResource: (source: typeof reference) => {
      expect(source).toEqual(reference)
      detailReads += 1
      return { ...details, raw: reference }
    },
    readCover: () => samplePng,
  })
  try {
    const start = await host.start({ address: networkAddress })
    const address = start.url as string
    const token = (await api(address, '/api/pair', { code: start.code })).body.token
    const listing = await api(address, '/api/library', { token })
    const [{ resourceId, coverId }] = listing.body.items
    expect(resourceId).toMatch(/^[a-z0-9_-]{22}$/i)
    expect(listing.body).toEqual({
      items: [{ ...summary, resourceId, coverId }],
      total: 1,
      page: 1,
      pageSize: 24,
      themePack: 'd',
    })
    expect(detailReads).toBe(0)
    const endpoint = '/api/resource/' + resourceId
    expect((await api(address, endpoint)).status).toBe(401)
    expect((await api(address, endpoint, { token, origin: address })).status).toBe(403)
    expect((await api(address, endpoint, { token, host: 'different-host.test' })).status).toBe(403)
    expect((await api(address, endpoint, { token, method: 'POST' })).status).toBe(405)
    expect((await api(address, endpoint + '?path=raw-row-id', { token })).status).toBe(404)
    expect((await api(address, '/api/resource/raw-row-id', { token })).status).toBe(404)
    expect(detailReads).toBe(0)
    const result = await api(address, endpoint, { token })
    expect(result.status).toBe(200)
    expect(result.body).toEqual(details)
    expect(detailReads).toBe(1)
    expect((await api(address, '/api/cover/' + coverId, { token })).body).toEqual(samplePng)
    expect((await api(address, '/api/library', { token })).body).toEqual(listing.body)
    expect((await api(address, '/api/unpair', { token, method: 'POST' })).status).toBe(200)
    expect((await api(address, endpoint, { token })).status).toBe(401)
    const newToken = (await api(address, '/api/pair', { code: host.renewCode().code })).body.token
    expect((await api(address, endpoint, { token: newToken })).status).toBe(404)
  } finally {
    await host.stop()
  }
})

test.skipIf(!networkAddress)('keeps successful recent resource handles through listing churn within the session bound', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-recent-reference-'))
  const databasePath = join(directory, 'library.db')
  const nextDatabasePath = join(directory, 'next-library.db')
  const audioPath = join(directory, 'recent.wav')
  const coverFile = join(directory, 'Audio', 'Covers', 'preview.png')
  mkdirSync(join(directory, 'Audio', 'Covers'), { recursive: true })
  writeFileSync(coverFile, samplePng)
  const wave = Buffer.alloc(60)
  wave.write('RIFF', 0)
  wave.writeUInt32LE(wave.length - 8, 4)
  wave.write('WAVEfmt ', 8)
  wave.writeUInt32LE(16, 16)
  wave.writeUInt16LE(1, 20)
  wave.writeUInt16LE(1, 22)
  wave.writeUInt32LE(8000, 24)
  wave.writeUInt32LE(8000, 28)
  wave.writeUInt16LE(1, 32)
  wave.writeUInt16LE(8, 34)
  wave.write('data', 36)
  wave.writeUInt32LE(wave.length - 44, 40)
  wave.fill(0x80, 44)
  writeFileSync(audioPath, wave)

  const database = new Database(databasePath)
  let activeDatabasePath = databasePath
  const storage = { Database, resolveDatabasePath: () => activeDatabasePath }
  const media = createLanMedia({
    ...storage,
    resolveMediaPath: async (_binding: unknown, source: string) => ({
      success: true, status: 'AVAILABLE', resolvedPath: source,
    }),
  })
  let pendingMediaKind: Promise<void> | null = null
  let notifyMediaKindEntered: (() => void) | null = null
  const readMediaKind = async (reference: { id: string }) => {
    if (reference.id === 'opaque-raw-recent-000' && pendingMediaKind) {
      const pending = pendingMediaKind
      pendingMediaKind = null
      notifyMediaKindEntered?.()
      await pending
    }
    return media.readMediaKind(reference)
  }
  const readCover = createLanCoverReader({
    ...storage,
    decode: (bytes: Buffer, extension: string) => {
      expect(bytes).toEqual(samplePng)
      expect(extension).toBe('.png')
      return { ok: true, size: { width: 1, height: 1 }, image: { toPNG: () => samplePng } }
    },
  })
  const host = createLanMobileHost({
    readLibrary: createLanLibraryReader({
      ...storage, includeResourceReferences: true, includeCoverReferences: true,
    }),
    readResource: createLanResourceReader(storage),
    readMediaKind,
    readCover,
    serveMedia: media.serveMedia,
  })
  try {
    for (const table of RESOURCE_TABLES) {
      database.exec('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    }
    const insert = database.prepare('INSERT INTO audio VALUES (?, ?)')
    insert.run('opaque-raw-recent-000', JSON.stringify({
      name: 'A recent resource', resourceType: 'audio', resourcePath: audioPath,
      coverPath: 'Audio/Covers/preview.png',
    }))
    const rows = Array.from({ length: 216 }, (_unused, index) => {
      const id = 'opaque-raw-page-' + String(index).padStart(3, '0')
      return [id, JSON.stringify({ name: 'Resource ' + String(index).padStart(3, '0'), resourceType: 'audio' })]
    })
    const insertRows = database.transaction(() => {
      for (const [id, jsonData] of rows) insert.run(id, jsonData)
    })
    insertRows()
    database.close()

    const profileDatabase = new Database(nextDatabasePath)
    profileDatabase.exec('CREATE TABLE audio (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    profileDatabase.prepare('INSERT INTO audio VALUES (?, ?)').run('opaque-raw-recent-000', JSON.stringify({
      name: 'Different profile row', resourceType: 'audio', resourcePath: audioPath,
    }))
    profileDatabase.close()

    const started = await host.start({ address: networkAddress })
    const address = started.url as string
    const token = (await api(address, '/api/pair', { code: started.code })).body.token
    const firstPage = (await api(address, '/api/library?page=1', { token })).body
    const recent = firstPage.items[0]
    expect(recent.name).toBe('A recent resource')
    expect(recent.resourceId).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(recent.coverId).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(JSON.stringify(firstPage)).not.toContain('opaque-raw-recent-000')
    expect(JSON.stringify(firstPage)).not.toContain(databasePath)
    expect(JSON.stringify(firstPage)).not.toContain(coverFile)

    let signalEntered!: () => void
    let releaseMediaKind!: () => void
    const mediaKindEntered = new Promise<void>(resolve => { signalEntered = resolve })
    pendingMediaKind = new Promise<void>(resolve => { releaseMediaKind = resolve })
    notifyMediaKindEntered = signalEntered
    const opening = api(address, '/api/resource/' + recent.resourceId, { token })
    await mediaKindEntered

    for (let page = 2; page <= 9; page++) {
      const result = await api(address, '/api/library?page=' + page, { token })
      expect(result.status).toBe(200)
      expect(result.body.page).toBe(page)
      expect(result.body.items).toHaveLength(24)
    }
    releaseMediaKind()
    const opened = await opening
    expect(opened.status).toBe(200)

    const republished = await api(address, '/api/library?page=1', { token })
    expect(republished.status).toBe(200)
    expect(republished.body.items[0].resourceId).toBe(recent.resourceId)
    expect(republished.body.items[0].coverId).toBe(recent.coverId)
    expect((await api(address, '/api/resource/' + recent.resourceId, { token })).status).toBe(200)
    expect((await api(address, '/api/cover/' + recent.coverId, { token })).body).toEqual(samplePng)
    const certificate = await trustedLanCertificate(address)
    const mediaResponse = await new Promise<{ status: number, headers: Record<string, string>, body: Buffer }>((resolve, reject) => {
      const outgoing = request(new URL('/api/resource/' + recent.resourceId + '/media', address),
        pinnedTestRequestOptions(address, certificate, { Authorization: 'Bearer ' + token, Range: 'bytes=0-15' }), incoming => {
          const chunks: Buffer[] = []
          incoming.on('data', chunk => chunks.push(Buffer.from(chunk)))
          incoming.on('end', () => {
            const result = {
              status: incoming.statusCode ?? 0,
              headers: incoming.headers as Record<string, string>,
              body: Buffer.concat(chunks),
            }
            incoming.socket?.destroy()
            resolve(result)
          })
          incoming.on('error', reject)
        })
      outgoing.on('error', reject)
      outgoing.end()
    })
    expect(mediaResponse.status).toBe(206)
    expect(mediaResponse.headers['content-range']).toBe('bytes 0-15/60')
    expect(mediaResponse.body).toEqual(wave.subarray(0, 16))

    for (const item of republished.body.items.slice(1, 7)) {
      const detail = await api(address, '/api/resource/' + item.resourceId, { token })
      expect(detail.status).toBe(200)
    }
    expect((await api(address, '/api/resource/' + recent.resourceId, { token })).status).toBe(404)

    activeDatabasePath = nextDatabasePath
    const newestRecent = republished.body.items[6]
    expect((await api(address, '/api/resource/' + newestRecent.resourceId, { token })).status).toBe(404)
    expect((await api(address, '/api/cover/' + recent.coverId, { token })).status).toBe(404)
    expect((await api(address, '/api/unpair', { token, method: 'POST' })).body).toEqual({ ok: true })
    expect((await api(address, '/api/resource/' + newestRecent.resourceId, { token })).status).toBe(401)
    const replacement = await api(address, '/api/pair', { code: host.renewCode().code })
    expect(replacement.status).toBe(200)
    expect((await api(address, '/api/resource/' + newestRecent.resourceId, { token: replacement.body.token })).status).toBe(404)
  } finally {
    await host.stop()
    try { database.close() } catch { /* already closed before the read-only phase */ }
    for (const file of [audioPath, coverFile, databasePath, nextDatabasePath]) {
      try { unlinkSync(file) } catch { /* the current test may have failed before creating this file */ }
    }
    for (const folder of [join(directory, 'Audio', 'Covers'), join(directory, 'Audio')]) {
      try { rmdirSync(folder) } catch { /* leave unrelated temporary entries untouched */ }
    }
    try { rmdirSync(directory) } catch { /* leave unrelated temporary entries untouched */ }
  }
})

test.skipIf(!networkAddress)('retains only acknowledged recent handles and applies revisions idempotently', async () => {
  const referencePath = 'synthetic-profile-one'
  const rows = Array.from({ length: 240 }, (_unused, index) => {
    const id = 'opaque-ack-row-' + String(index).padStart(3, '0')
    const reference = { id, type: 'audio', databasePath: referencePath }
    return {
      name: 'Item ' + String(index).padStart(3, '0'), type: 'audio', tags: [],
      resourceReference: reference, coverReference: reference,
    }
  })
  const host = createLanMobileHost({
    readLibrary: ({ page }: { page: number }) => ({
      items: rows.slice((page - 1) * 24, page * 24), total: rows.length, page, pageSize: 24,
    }),
    readResource: async (reference: { id: string, type: string }) => ({
      name: 'Detail ' + reference.id, type: reference.type, tags: [],
    }),
    readCover: () => samplePng,
  })
  try {
    const started = await host.start({ address: networkAddress })
    const address = started.url as string
    const paired = await api(address, '/api/pair', {
      json: { code: started.code, clientCapabilities: ['recent-handles-v1'] },
    })
    const token = paired.body.token
    expect(paired.status).toBe(200)
    expect(paired.body.serverCapabilities).toEqual(['recent-handles-v1'])
    const firstPage = await api(address, '/api/library?page=1', { token })
    const items = firstPage.body.items
    expect(items).toHaveLength(24)
    expect(JSON.stringify(firstPage.body)).not.toContain(referencePath)
    expect(JSON.stringify(firstPage.body)).not.toContain('opaque-ack-row-000')

    const firstSix = items.slice(0, 6)
    for (const item of firstSix) {
      expect((await api(address, '/api/resource/' + item.resourceId, { token })).status).toBe(200)
    }
    const initialSnapshot = firstSix.map((item: { resourceId: string }) => item.resourceId)
    expect((await api(address, '/api/recent', {
      token, method: 'POST', json: { revision: 1, resourceIds: initialSnapshot },
    })).body).toEqual({ ok: true, revision: 1 })

    const abandonedSeventh = items[6]
    expect((await api(address, '/api/resource/' + abandonedSeventh.resourceId, { token })).status).toBe(200)
    for (let page = 2; page <= 9; page++) {
      expect((await api(address, '/api/library?page=' + page, { token })).status).toBe(200)
    }
    expect((await api(address, '/api/resource/' + firstSix[0].resourceId, { token })).status).toBe(200)
    expect((await api(address, '/api/cover/' + firstSix[0].coverId, { token })).body).toEqual(samplePng)
    const republished = await api(address, '/api/library?page=1', { token })
    expect(republished.body.items.slice(0, 6).map((item: { resourceId: string }) => item.resourceId))
      .toEqual(initialSnapshot)
    expect(republished.body.items[0].coverId).toBe(firstSix[0].coverId)

    const revisionThree = [items[6], items[0], items[1], items[2], items[3], items[4]]
      .map((item: { resourceId: string }) => item.resourceId)
    expect((await api(address, '/api/recent', {
      token, method: 'POST', json: { revision: 3, resourceIds: revisionThree },
    })).body).toEqual({ ok: true, revision: 3 })

    const latestSnapshot = [items[1], items[6], items[0], items[2], items[3], items[4]]
      .map((item: { resourceId: string }) => item.resourceId)
    const lostResponse = await new Promise<{ status: number }>((resolve, reject) => {
      const body = JSON.stringify({ revision: 4, resourceIds: latestSnapshot })
      void trustedLanCertificate(address).then(certificate => {
        const outgoing = request(new URL('/api/recent', address), {
          ...pinnedTestRequestOptions(address, certificate, {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          }),
          method: 'POST',
        }, incoming => {
          incoming.on('error', () => {})
          incoming.destroy(new Error('simulated response stream reset'))
          resolve({ status: incoming.statusCode ?? 0 })
          outgoing.destroy()
        })
        outgoing.on('error', reject)
        outgoing.end(body)
      }).catch(reject)
    })
    expect(lostResponse.status).toBe(200)
    expect((await api(address, '/api/recent', {
      token, method: 'POST', json: { revision: 4, resourceIds: latestSnapshot },
    })).body).toEqual({ ok: true, revision: 4 })

    const stale = await api(address, '/api/recent', {
      token, method: 'POST', json: { revision: 2, resourceIds: initialSnapshot },
    })
    expect(stale.status).toBe(409)
    expect(stale.body).toMatchObject({ error: 'STALE_RECENT_REVISION', revision: 4 })
    expect((await api(address, '/api/resource/' + items[6].resourceId, { token })).status).toBe(200)
    expect((await api(address, '/api/resource/' + items[5].resourceId, { token })).status).toBe(404)
    expect((await api(address, '/api/cover/' + firstSix[0].coverId, { token })).body).toEqual(samplePng)

    const sameRevisionDifferentOrder = await api(address, '/api/recent', {
      token, method: 'POST', json: { revision: 4, resourceIds: initialSnapshot },
    })
    expect(sameRevisionDifferentOrder.status).toBe(409)
    expect((await api(address, '/api/resource/' + items[6].resourceId, { token })).status).toBe(200)
    expect((await api(address, '/api/unpair', { token, method: 'POST' })).status).toBe(200)
    expect((await api(address, '/api/resource/' + items[6].resourceId, { token })).status).toBe(401)
    const replacement = await api(address, '/api/pair', {
      json: { code: host.renewCode().code, clientCapabilities: ['recent-handles-v1'] },
    })
    expect(replacement.status).toBe(200)
    expect((await api(address, '/api/resource/' + items[6].resourceId, { token: replacement.body.token })).status)
      .toBe(404)
  } finally {
    await host.stop()
  }
})

test.skipIf(!networkAddress)('reuses opaque resource and cover handles after churn while the same detail is pending', async () => {
  const databasePath = 'synthetic-profile-r3'
  const rows = Array.from({ length: 241 }, (_unused, index) => {
    const id = 'private-r3-audio-' + String(index).padStart(3, '0')
    const reference = { id, type: 'audio', databasePath }
    return {
      name: 'Song ' + String(index).padStart(3, '0'), type: 'audio', tags: [],
      resourceReference: reference, coverReference: reference,
    }
  })
  let signalEntered!: () => void
  let releaseDetail!: () => void
  const detailEntered = new Promise<void>(resolve => { signalEntered = resolve })
  let pendingDetail: Promise<void> | null = new Promise<void>(resolve => { releaseDetail = resolve })
  const host = createLanMobileHost({
    readLibrary: ({ page }: { page: number }) => ({
      items: rows.slice((page - 1) * 24, page * 24), total: rows.length, page, pageSize: 24,
    }),
    readResource: async (reference: { id: string, type: string }) => {
      if (reference.id === 'private-r3-audio-000' && pendingDetail) {
        const hold = pendingDetail
        pendingDetail = null
        signalEntered()
        await hold
      }
      return { name: 'Opened ' + reference.id, type: reference.type, tags: [] }
    },
    readCover: () => samplePng,
  })
  try {
    const started = await host.start({ address: networkAddress })
    const address = started.url as string
    const paired = await api(address, '/api/pair', {
      json: { code: started.code, clientCapabilities: ['recent-handles-v1'] },
    })
    expect(paired.status).toBe(200)
    expect(paired.body.serverCapabilities).toEqual(['recent-handles-v1'])
    const token = paired.body.token
    const initial = await api(address, '/api/library?type=audio&page=1', { token })
    const first = initial.body.items[0]
    expect(first.resourceId).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(first.coverId).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(first.coverId).not.toBe(first.resourceId)
    expect(JSON.stringify(initial.body)).not.toContain(databasePath)
    expect(JSON.stringify(initial.body)).not.toContain('private-r3-audio-000')

    const opening = api(address, '/api/resource/' + first.resourceId, { token })
    await detailEntered
    for (let page = 2; page <= 10; page++) {
      const result = await api(address, '/api/library?type=audio&page=' + page, { token })
      expect(result.status).toBe(200)
      expect(result.body.items).toHaveLength(24)
    }
    expect((await api(address, '/api/resource/' + first.resourceId, { token })).status).toBe(404)
    expect((await api(address, '/api/cover/' + first.coverId, { token })).status).toBe(404)

    const republished = await api(address, '/api/library?type=audio&page=1', { token })
    const sameResource = republished.body.items[0]
    expect(sameResource.name).toBe(first.name)
    expect(sameResource.resourceId).toBe(first.resourceId)
    expect(sameResource.coverId).toBe(first.coverId)

    releaseDetail()
    expect((await opening).status).toBe(200)
    expect((await api(address, '/api/recent', {
      token, method: 'POST', json: { revision: 1, resourceIds: [first.resourceId] },
    })).body).toEqual({ ok: true, revision: 1 })
    expect((await api(address, '/api/resource/' + sameResource.resourceId, { token })).status).toBe(200)
    expect((await api(address, '/api/cover/' + sameResource.coverId, { token })).body).toEqual(samplePng)

    expect((await api(address, '/api/unpair', { token, method: 'POST' })).status).toBe(200)
    const nextPair = await api(address, '/api/pair', { json: { code: host.renewCode().code } })
    const nextListing = await api(address, '/api/library?type=audio&page=1', { token: nextPair.body.token })
    expect(nextListing.status).toBe(200)
    expect(nextListing.body.items[0].resourceId).not.toBe(first.resourceId)
    expect(nextListing.body.items[0].coverId).not.toBe(first.coverId)
    expect((await api(address, '/api/resource/' + first.resourceId, { token: nextPair.body.token })).status).toBe(404)
  } finally {
    releaseDetail()
    await host.stop()
  }
})

test('private IPv4 admission rejects loopback and unconfigured addresses', async () => {
  const host = createLanMobileHost({
    getInterfaces: () => ({}),
    readLibrary: () => { throw new Error('not active') },
  })
  expect(host.status()).toEqual({ ok: true, enabled: false, interfaces: [] })
  expect(await host.start({ address: '127.0.0.1' })).toEqual({ ok: false, error: 'INTERFACE_UNAVAILABLE' })
  expect(await host.start({ address: '192.168.0.9' })).toEqual({ ok: false, error: 'INTERFACE_UNAVAILABLE' })
  expect(host.renewCode()).toEqual({ ok: false, error: 'LAN_DISABLED' })
})

test.skipIf(!networkAddress)('pinned HTTPS pairing, filters, origin gates, session expiry and revocation on the selected IPv4 listener', async () => {
  let now = 1
  const observed: unknown[] = []
  const host = createLanMobileHost({
    getInterfaces: networkInterfaces,
    now: () => now,
    readLibrary: (filter: { page: number }) => {
      observed.push(filter)
      return { items: [{ name: 'Synthetic', type: 'games', tags: [] }], total: 25, page: filter.page, pageSize: 24 }
    },
  })
  try {
    expect(host.status().enabled).toBe(false)
    const initial = await host.start({ address: networkAddress })
    expect(initial).toMatchObject({ ok: true, enabled: true, connectedDevices: 0 })
    expect(initial.code).toMatch(/^\d{6}$/)
    expect(new URL(initial.url).hostname).toBe(networkAddress)
    expect(new URL(initial.url).protocol).toBe('https:')
    expect(initial.fingerprint).toMatch(/^[a-f0-9]{64}$/)
    expect(new URL(initial.url).hash).toBe('#sha256=' + initial.fingerprint)
    expect(JSON.stringify(initial)).not.toContain('BEGIN PRIVATE KEY')
    const address = initial.url as string
    expect((await api(address, '/')).status).toBe(404)
    expect((await api(address, '/api/library')).status).toBe(401)
    expect((await api(address, '/api/pair', { code: initial.code, origin: address })).status).toBe(403)
    expect((await api(address, '/api/pair', { code: initial.code, host: 'example.invalid' })).status).toBe(403)

    const renewed = host.renewCode()
    expect(renewed.code).not.toBe(initial.code)
    for (let count = 0; count < 8; count += 1) {
      expect((await api(address, '/api/pair', { code: initial.code })).body.error).toBe('INVALID_CODE')
    }
    expect((await api(address, '/api/pair', { code: renewed.code })).body.error).toBe('RATE_LIMITED')
    expect(host.status().code).toBeUndefined()
    const replaced = host.renewCode()
    now = replaced.codeExpiresAt
    expect(host.status().code).toBeUndefined()
    expect((await api(address, '/api/pair', { code: replaced.code })).body.error).toBe('CODE_UNAVAILABLE')
    const fresh = host.renewCode()
    const paired = await api(address, '/api/pair', { code: fresh.code })
    expect(paired).toMatchObject({ status: 200, body: { ok: true } })
    const token = paired.body.token
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(paired.headers['set-cookie']).toBeUndefined()
    expect(paired.headers['access-control-allow-origin']).toBeUndefined()
    expect(host.status().code).toBeUndefined()
    expect(host.status().connectedDevices).toBe(1)
    expect((await api(address, '/api/pair', { code: fresh.code })).body.error).toBe('CODE_UNAVAILABLE')

    expect((await api(address, '/api/library?type=games&q=hello&page=2', { token })).body).toEqual({
      items: [{ name: 'Synthetic', type: 'games', tags: [] }], total: 25, page: 2, pageSize: 24,
    })
    expect(observed).toEqual([{ type: 'games', query: 'hello', page: 2, pageSize: 24 }])
    expect((await api(address, '/api/library?page=0', { token })).status).toBe(400)
    expect((await api(address, '/api/library?type=settings', { token })).status).toBe(400)
    expect((await api(address, '/api/unpair', { method: 'POST', token })).body).toEqual({ ok: true })
    expect((await api(address, '/api/library', { token })).status).toBe(401)
    expect(host.status().connectedDevices).toBe(0)

    const final = host.renewCode()
    const replacementToken = (await api(address, '/api/pair', { code: final.code })).body.token
    now += 12 * 60 * 60 * 1000
    expect((await api(address, '/api/library', { token: replacementToken })).status).toBe(401)
    expect(host.status().connectedDevices).toBe(0)
    await host.stop()
    expect(host.status().enabled).toBe(false)
    await expect(api(address, '/api/library', { token })).rejects.toThrow()
  } finally {
    await host.stop()
  }
})

test.skipIf(!networkAddress).each(['status', 'renewCode', 'start'] as const)(
  '%s invalidates the active LAN identity after the selected adapter changes',
  async action => {
    const adapter = Object.values(networkInterfaces()).flat().find(entry => entry?.address === networkAddress)!
    let interfaces: ReturnType<typeof networkInterfaces> = { selected: [adapter] }
    const host = createLanMobileHost({
      getInterfaces: () => interfaces,
      readLibrary: () => ({ items: [], total: 0, page: 1, pageSize: 24 }),
    })
    try {
      const initial = await host.start({ address: networkAddress })
      const paired = await api(initial.url, '/api/pair', { code: initial.code })
      expect(paired.status).toBe(200)
      const token = paired.body.token
      expect((await api(initial.url, '/api/library', { token })).status).toBe(200)
      interfaces = action === 'renewCode'
        ? { selected: [{ ...adapter, netmask: adapter.netmask === '255.255.255.255' ? '255.255.255.254' : '255.255.255.255' }] }
        : {}
      if (action === 'renewCode') {
        expect(host.renewCode()).toEqual({ ok: false, error: 'LAN_DISABLED' })
      } else if (action === 'start') {
        expect(await host.start({ address: networkAddress })).toEqual({ ok: false, error: 'INTERFACE_UNAVAILABLE' })
      }
      expect(host.status()).toEqual({
        ok: true, enabled: false,
        interfaces: action === 'renewCode' ? [{ name: 'selected', address: networkAddress }] : [],
      })
      expect(host.renewCode()).toEqual({ ok: false, error: 'LAN_DISABLED' })
      await host.stop()
      await expect(api(initial.url, '/api/library', { token })).rejects.toThrow()

      interfaces = { selected: [adapter] }
      expect(host.status().enabled).toBe(false)
      const restarted = await host.start({ address: networkAddress })
      expect(restarted).toMatchObject({ ok: true, enabled: true, connectedDevices: 0 })
      expect(restarted.fingerprint).not.toBe(initial.fingerprint)
      expect((await api(restarted.url, '/api/library', { token })).status).toBe(401)
    } finally {
      await host.stop()
    }
  },
)

test.skipIf(!networkAddress)('does not publish a pairing code when the adapter disappears during binding', async () => {
  let interfaces = networkInterfaces()
  const host = createLanMobileHost({
    getInterfaces: () => interfaces,
    readLibrary: () => { throw new Error('not active') },
  })
  try {
    const starting = host.start({ address: networkAddress })
    interfaces = {}
    expect(await starting).toEqual({ ok: false, error: 'INTERFACE_UNAVAILABLE' })
    expect(host.status()).toEqual({ ok: true, enabled: false, interfaces: [] })
    expect(host.renewCode()).toEqual({ ok: false, error: 'LAN_DISABLED' })
  } finally {
    await host.stop()
  }
})

test.skipIf(!networkAddress)('a stop issued while the interface is binding cancels start', async () => {
  const host = createLanMobileHost({ readLibrary: () => { throw new Error('not active') } })
  try {
    const starting = host.start({ address: networkAddress })
    const stopping = host.stop()
    expect(await starting).toEqual({ ok: false, error: 'LAN_BUSY' })
    expect(await stopping).toMatchObject({ ok: true, enabled: false })
    expect(host.status().url).toBeUndefined()
  } finally {
    await host.stop()
  }
})

test.skipIf(!networkAddress)('serves opaque PNG covers only to the session that received the resource', async () => {
  const reference = { id: 'opaque-resource-id', type: 'games', databasePath: 'owned-synthetic-library' }
  const host = createLanMobileHost({
    readLibrary: () => ({
      items: [
        { name: 'Cover', type: 'games', tags: ['demo'], coverReference: reference },
        { name: 'No cover', type: 'games', tags: [] },
        { name: 'Missing', type: 'games', tags: [], coverReference: { ...reference, id: 'missing' } },
      ],
      total: 3,
      page: 1,
      pageSize: 24,
    }),
    readCover: (source: typeof reference) => source.id === reference.id ? samplePng : null,
  })
  try {
    const start = await host.start({ address: networkAddress })
    const address = start.url as string
    const token = (await api(address, '/api/pair', { code: start.code })).body.token
    const listing = (await api(address, '/api/library', { token })).body
    const [cover, none, missing] = listing.items
    expect(cover.coverId).toMatch(/^[a-z0-9_-]{22}$/i)
    expect(cover).toEqual({ name: 'Cover', type: 'games', tags: ['demo'], coverId: cover.coverId })
    expect(none).toEqual({ name: 'No cover', type: 'games', tags: [] })
    expect(JSON.stringify(listing)).not.toContain(reference.databasePath)
    const file = '/api/cover/' + cover.coverId
    expect((await api(address, file)).status).toBe(401)
    expect((await api(address, file, { token, origin: address })).status).toBe(403)
    expect((await api(address, file + '?path=anything', { token })).status).toBe(404)
    const preview = await api(address, file, { token })
    expect(preview.status).toBe(200)
    expect(preview.headers['content-type']).toBe('image/png')
    expect(preview.body).toEqual(samplePng)
    expect((await api(address, '/api/cover/' + missing.coverId, { token })).status).toBe(404)
    expect((await api(address, '/api/library', { token })).body.items[0].coverId).toBe(cover.coverId)
    expect((await api(address, '/api/unpair', { token, method: 'POST' })).status).toBe(200)
    expect((await api(address, file, { token })).status).toBe(401)
    const newToken = (await api(address, '/api/pair', { code: host.renewCode().code })).body.token
    expect((await api(address, file, { token: newToken })).status).toBe(404)
  } finally {
    await host.stop()
  }
})

test.skipIf(!networkAddress)('serves session-opaque folder and media-group collections over pinned TLS', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-collections-http-'))
  const databasePath = join(directory, 'library.db')
  const nextDatabasePath = join(directory, 'next-library.db')
  const folderCoverRelative = 'cover/folders/folderroot/custom.png'
  const folderCoverPath = join(directory, ...folderCoverRelative.split('/'))
  const groupCoverPath = join(directory, 'Image', 'Covers', 'group-cover.png')
  mkdirSync(join(directory, 'cover', 'folders', 'folderroot'), { recursive: true })
  mkdirSync(join(directory, 'Image', 'Covers'), { recursive: true })
  writeFileSync(folderCoverPath, samplePng)
  writeFileSync(groupCoverPath, samplePng)

  const database = new Database(databasePath)
  const nextDatabase = new Database(nextDatabasePath)
  let activeDatabasePath = databasePath
  const storage = { Database, resolveDatabasePath: () => activeDatabasePath }
  const overridePng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64')
  const decode = (bytes: Buffer, extension: string) => {
    if (extension === '.jpg') {
      expect(bytes).toEqual(sampleJpeg)
      return { ok: true, size: { width: 1, height: 1 }, image: { toPNG: () => overridePng } }
    }
    expect(bytes).toEqual(samplePng)
    expect(extension).toBe('.png')
    return {
      ok: true,
      size: { width: 1, height: 1 },
      image: { toPNG: () => samplePng },
    }
  }
  const collections = createLanCollectionsReader({ ...storage, decode })
  const readResourceCover = createLanCoverReader({ ...storage, decode })
  const host = createLanMobileHost({
    readLibrary: ({ page }: { page: number }) => {
      const items = Array.from({ length: 24 }, (_unused, index) => {
        const resourceIndex = (page - 1) * 24 + index
        const resourceReference = {
          id: 'raw-churn-' + String(resourceIndex).padStart(3, '0'),
          type: 'games',
          databasePath,
        }
        return {
          name: 'Churn ' + String(resourceIndex).padStart(3, '0'),
          type: 'games',
          tags: [],
          resourceReference,
        }
      }).filter((_item, index) => (page - 1) * 24 + index < 216)
      return { items, total: 216, page, pageSize: 24 }
    },
    readCollections: collections.readCollections,
    readCollection: collections.readCollection,
    readCover: (reference: any) => reference?.kind === 'folder-cover'
      ? collections.readFolderCover(reference)
      : readResourceCover(reference),
    readResource: createLanResourceReader(storage),
    readHome: () => ({
      recommendations: [],
      recommendationsStatus: 'ready',
      categories: [],
      themePack: 'a',
    }),
    categoryFilterEnabled: true,
  })
  try {
    for (const table of RESOURCE_TABLES) {
      database.exec('CREATE TABLE \"' + table + '\" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    }
    database.exec(
      'CREATE TABLE categories (id TEXT PRIMARY KEY, displayName TEXT NOT NULL, kind TEXT NOT NULL, isHidden INTEGER NOT NULL DEFAULT 0, sortOrder INTEGER NOT NULL DEFAULT 0);' +
      'CREATE TABLE resource_folders (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT);' +
      'CREATE TABLE media_groups (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL, displayName TEXT NOT NULL, version INTEGER NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);' +
      'CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, role TEXT NOT NULL, sortOrder INTEGER NOT NULL, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL);',
    )
    database.prepare('INSERT INTO categories VALUES (?, ?, ?, 0, 1)').run('games', 'Games', 'system')
    database.prepare('INSERT INTO categories VALUES (?, ?, ?, 0, 2)').run('videos', 'Videos', 'system')
    const addFolder = database.prepare(
      'INSERT INTO resource_folders (id, pageId, resourceType, jsonData) VALUES (?, ?, ?, ?)',
    )
    addFolder.run('folderroot', 'games', 'games', JSON.stringify({
      id: 'folderroot',
      name: 'Root shelf',
      parentFolderId: null,
      coverMode: 'custom',
      cachedCoverPath: folderCoverRelative,
    }))
    addFolder.run('folderchild', 'games', 'games', JSON.stringify({
      id: 'folderchild', name: 'Child shelf', parentFolderId: 'folderroot',
    }))
    addFolder.run('foldergrandchild', 'games', 'games', JSON.stringify({
      id: 'foldergrandchild', name: 'Grandchild shelf', parentFolderId: 'folderchild',
    }))

    database.prepare('INSERT INTO games VALUES (?, ?)').run('folder-game', JSON.stringify({
      id: 'folder-game',
      name: 'Child game',
      resourceType: 'games',
      parentFolderId: 'folderroot',
    }))
    database.prepare('INSERT INTO video VALUES (?, ?)').run('main-video', JSON.stringify({
      id: 'main-video', name: 'Main movie title', resourceType: 'video',
    }))
    database.prepare('INSERT INTO manga VALUES (?, ?)').run('group-cover', JSON.stringify({
      id: 'group-cover',
      name: 'Group cover item',
      resourceType: 'manga',
      coverPath: 'Image/Covers/group-cover.png',
    }))
    const nowValue = '2026-11-25T00:00:00.000Z'
    database.prepare(
      'INSERT INTO media_groups VALUES (?, ?, ?, ?, 0, ?, ?)',
    ).run('groupvideo', 'videos', 'private-key-groupvideo', '', nowValue, nowValue)
    const addMember = database.prepare(
      'INSERT INTO media_group_members VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    addMember.run('member-cover', 'groupvideo', 'manga', 'group-cover', 'cover', 0, nowValue, nowValue)
    addMember.run('member-main', 'groupvideo', 'video', 'main-video', 'main', 1, nowValue, nowValue)

    const started = await host.start({ address: networkAddress })
    const address = started.url as string
    expect((await api(address, '/api/collections')).status).toBe(401)
    const token = (await api(address, '/api/pair', { code: started.code })).body.token
    const home = await api(address, '/api/home', { token })
    expect(home.body).toMatchObject({ folderBrowseEnabled: true, mediaGroupsEnabled: true })
    const library = await api(address, '/api/library?page=1', { token })
    expect(library.body).toMatchObject({ folderBrowseEnabled: true, mediaGroupsEnabled: true })

    const folderRoot = await api(address, '/api/collections?category=games&page=1', { token })
    expect(folderRoot.status).toBe(200)
    expect(folderRoot.body.total).toBe(1)
    const allCollections = await api(address, '/api/collections?category=&page=1', { token })
    expect(allCollections.status).toBe(200)
    expect(allCollections.body.total).toBe(2)
    expect((await api(address, '/api/collections?page=1', { token })).body).toEqual(allCollections.body)
    const folder = folderRoot.body.items[0]
    expect(folder).toMatchObject({
      kind: 'folder',
      title: 'Root shelf',
      type: 'games',
      pageId: 'games',
      counts: { folders: 1, resources: 1 },
    })
    expect(folder.collectionId).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(folder.coverId).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(JSON.stringify(folderRoot.body)).not.toContain('folderroot')
    expect(JSON.stringify(folderRoot.body)).not.toContain(databasePath)
    expect(JSON.stringify(folderRoot.body)).not.toContain(folderCoverRelative)

    const folderDetails = await api(address, '/api/collection/' + folder.collectionId + '?page=1', { token })
    expect(folderDetails.status).toBe(200)
    expect(folderDetails.body).toMatchObject({
      kind: 'folder',
      title: 'Root shelf',
      collectionId: folder.collectionId,
      pageId: 'games',
      type: 'games',
      counts: { folders: 1, resources: 1 },
      total: 2,
      page: 1,
      pageSize: 24,
    })
    const childFolder = folderDetails.body.items.find((item: any) => item.kind === 'folder')
    const childResource = folderDetails.body.items.find((item: any) => item.kind === 'resource')
    expect(childFolder).toMatchObject({
      title: 'Child shelf',
      pageId: 'games',
      counts: { folders: 1, resources: 0 },
    })
    expect(childFolder.collectionId).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(childResource).toMatchObject({
      kind: 'resource',
      status: 'ready',
      resource: { name: 'Child game', type: 'games' },
    })
    expect(childResource.resource.resourceId).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(JSON.stringify(folderDetails.body)).not.toContain('folder-game')
    expect(JSON.stringify(folderDetails.body)).not.toContain('folderchild')
    expect(JSON.stringify(folderDetails.body)).not.toContain(databasePath)
    const childDetail = await api(address, '/api/collection/' + childFolder.collectionId + '?page=1', { token })
    expect(childDetail.status).toBe(200)
    expect(childDetail.body.parentId).toBe(folder.collectionId)
    expect((await api(address, '/api/cover/' + folder.coverId, { token })).body).toEqual(samplePng)

    const groupRoot = await api(address, '/api/collections?category=videos', { token })
    expect(groupRoot.status).toBe(200)
    const group = groupRoot.body.items[0]
    expect(group).toMatchObject({
      kind: 'group',
      title: 'Main movie title',
      pageId: 'videos',
      counts: { members: 2, roles: { cover: 1, main: 1 } },
    })
    expect(group.collectionId).toMatch(/^[A-Za-z0-9_-]{22}$/)
    const groupDetails = await api(address, '/api/collection/' + group.collectionId, { token })
    expect(groupDetails.body).toMatchObject({
      kind: 'group',
      collectionId: group.collectionId,
      counts: { members: 2, roles: { cover: 1, main: 1 } },
      total: 2,
    })
    expect(groupDetails.body.items.map((item: any) => item.role)).toEqual(['cover', 'main'])
    expect(groupDetails.body.items[0]).toMatchObject({
      kind: 'resource',
      status: 'ready',
      role: 'cover',
      sortOrder: 0,
      resource: { name: 'Group cover item', type: 'manga' },
    })
    expect(groupDetails.body.items[0].resource.resourceId).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect((await api(address, '/api/cover/' + group.coverId, { token })).body).toEqual(samplePng)
    expect(JSON.stringify(groupDetails.body)).not.toContain('groupvideo')
    expect(JSON.stringify(groupDetails.body)).not.toContain('group-cover')
    expect(JSON.stringify(groupDetails.body)).not.toContain(databasePath)
    const { ensureCoverOverrideSchema, writeCoverOverride, deleteCoverOverride } =
      nodeRequire('../../electron/database/cover-override-repository')
    database.pragma('user_version = 8')
    expect(ensureCoverOverrideSchema(database)).toBe(true)
    const groupTarget = { targetKind: 'media_group', targetType: '', targetId: 'groupvideo' }
    const coverFileName = createHash('sha256').update(sampleJpeg).digest('hex') + '.jpg'
    const writeOverride = (updatedAtMs: number) => writeCoverOverride(database, {
      ...groupTarget, coverFileName, updatedAtMs,
      sourceResourceType: null, sourceResourceId: null,
      focalX: 50, focalY: 18, width: 1, height: 1, aspectRatio: 1,
    }, sampleJpeg)
    const listGroups = () => api(address, '/api/collections?category=videos', { token })
    const getCover = (coverId: string) => api(address, '/api/cover/' + coverId, { token })
    writeOverride(1)
    const customGroup = (await listGroups()).body.items[0]
    expect(customGroup.coverId).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(customGroup.coverId).not.toBe(group.coverId)
    expect(JSON.stringify(customGroup)).not.toContain(coverFileName)
    expect(JSON.stringify(customGroup)).not.toContain(groupTarget.targetId)
    const customDetail = await api(address, '/api/collection/' + group.collectionId, { token })
    expect(customDetail.body.coverId).toBe(customGroup.coverId)
    expect(await getCover(customGroup.coverId)).toMatchObject({
      status: 200, body: overridePng, headers: { 'content-type': 'image/png' },
    })

    database.exec('CREATE TABLE settings (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    database.prepare('INSERT INTO settings VALUES (?, ?)').run('main', JSON.stringify({ disguiseMode: true }))
    expect((await getCover(customGroup.coverId)).status).toBe(404)
    expect((await listGroups()).body.items[0].coverId).not.toBe(customGroup.coverId)
    database.exec("DELETE FROM settings WHERE id = 'main'")

    writeOverride(2)
    const refreshedGroup = (await listGroups()).body.items[0]
    expect(refreshedGroup.coverId).not.toBe(customGroup.coverId)
    expect((await getCover(customGroup.coverId)).status).toBe(404)
    expect((await getCover(refreshedGroup.coverId)).body).toEqual(overridePng)
    database.exec("UPDATE categories SET isHidden = 1 WHERE id = 'videos'")
    expect((await getCover(refreshedGroup.coverId)).status).toBe(404)
    database.exec("UPDATE categories SET isHidden = 0 WHERE id = 'videos'")
    deleteCoverOverride(database, groupTarget)
    expect((await getCover(refreshedGroup.coverId)).status).toBe(404)
    const resetGroup = (await listGroups()).body.items[0]
    expect(resetGroup.coverId).toBe(group.coverId)
    expect((await getCover(resetGroup.coverId)).body).toEqual(samplePng)

    writeOverride(3)
    database.prepare('DELETE FROM resource_cover_assets WHERE coverFileName = ?').run(coverFileName)
    const corruptGroup = (await listGroups()).body.items[0]
    expect((await getCover(corruptGroup.coverId)).body).toEqual(samplePng)
    database.transaction(() => {
      database.prepare('DELETE FROM media_group_members WHERE id = ?').run('member-cover')
      database.prepare('UPDATE media_groups SET version = version + 1 WHERE id = ?').run(groupTarget.targetId)
    })()
    expect((await getCover(corruptGroup.coverId)).status).toBe(404)
    const withoutOldMember = (await listGroups()).body.items[0]
    expect(withoutOldMember.coverId).not.toBe(corruptGroup.coverId)
    expect((await getCover(withoutOldMember.coverId)).status).toBe(404)
    database.transaction(() => {
      addMember.run('member-cover', 'groupvideo', 'manga', 'group-cover', 'cover', 0, nowValue, nowValue)
      database.prepare('UPDATE media_groups SET version = version + 1 WHERE id = ?').run(groupTarget.targetId)
    })()
    const restoredMember = (await listGroups()).body.items[0]
    expect(restoredMember.coverId).not.toBe(corruptGroup.coverId)
    expect((await getCover(restoredMember.coverId)).body).toEqual(samplePng)
    deleteCoverOverride(database, groupTarget)



    for (let page = 1; page <= 9; page += 1) {
      expect((await api(address, '/api/library?page=' + page, { token })).status).toBe(200)
    }
    expect((await api(address, '/api/collection/' + folder.collectionId, { token })).status).toBe(200)
    expect((await api(address, '/api/collections?page=0', { token })).status).toBe(400)
    expect((await api(address, '/api/collections?page=1&page=2', { token })).status).toBe(400)
    expect((await api(address, '/api/collections?category=games&category=videos', { token })).status).toBe(400)
    expect((await api(address, '/api/collections?category=&category=games', { token })).status).toBe(400)
    expect((await api(address, '/api/collections?category=unknown-category', { token })).status).toBe(400)
    expect((await api(address, '/api/collections?path=private', { token })).status).toBe(400)
    expect((await api(address, '/api/collection/' + folder.collectionId + '?category=games', { token })).status).toBe(400)

    activeDatabasePath = nextDatabasePath
    expect((await api(address, '/api/collection/' + folder.collectionId, { token })).status).toBe(404)
    expect((await api(address, '/api/cover/' + folder.coverId, { token })).status).toBe(404)
    activeDatabasePath = databasePath

    expect((await api(address, '/api/unpair', { token, method: 'POST' })).status).toBe(200)
    expect((await api(address, '/api/collection/' + folder.collectionId, { token })).status).toBe(401)
    const replacement = await api(address, '/api/pair', { code: host.renewCode().code })
    expect(replacement.status).toBe(200)
    expect((await api(address, '/api/collection/' + folder.collectionId, {
      token: replacement.body.token,
    })).status).toBe(404)
  } finally {
    await host.stop()
    database.close()
    nextDatabase.close()
    for (const file of [folderCoverPath, groupCoverPath, databasePath, nextDatabasePath]) {
      try { unlinkSync(file) } catch { /* the current test may have failed before creating this file */ }
    }
    for (const folder of [
      join(directory, 'cover', 'folders', 'folderroot'),
      join(directory, 'cover', 'folders'),
      join(directory, 'cover'),
      join(directory, 'Image', 'Covers'),
      join(directory, 'Image'),
      directory,
    ]) {
      try { rmdirSync(folder) } catch { /* leave unrelated temporary entries untouched */ }
    }
  }
})

test.skipIf(!networkAddress)('restricts phone actions to granted resource handles and aborts playback on unpair', async () => {
  const resource = { name: 'Synthetic track', type: 'audio', tags: [] }
  const reference = { id: 'test-track', type: 'audio', databasePath: 'isolated-test' }
  let favorite = false
  let mutations = 0
  let mediaStarted: () => void
  let mediaAborted: () => void
  const started = new Promise<void>(resolve => { mediaStarted = resolve })
  let mediaFinished: (wasAborted: boolean) => void
  const finished = new Promise<boolean>(resolve => { mediaFinished = resolve })
  const aborted = new Promise<void>(resolve => { mediaAborted = resolve })
  const host = createLanMobileHost({
    readLibrary: ({ favoriteOnly }: { favoriteOnly?: boolean }) => {
      const items = !favoriteOnly || favorite ? [{ ...resource, durationSeconds: 72, resourceReference: reference }] : []
      return { items, total: items.length, page: 1, pageSize: 24 }
    },
    readResource: () => resource,
    readFavorite: () => favorite,
    setFavorite: (target: typeof reference, value: boolean) => {
      expect(target).toEqual(reference)
      favorite = value
      mutations += 1
      return { favorite }
    },
    readMediaKind: () => 'audio',
    serveMedia: ({ reference: target, signal, request: incoming, response }: {
      reference: typeof reference,
      signal: AbortSignal,
      request: import('node:http').IncomingMessage,
      response: import('node:http').ServerResponse,
    }) => new Promise<boolean>(resolve => {
      expect(target).toEqual(reference)
      if (incoming.method === 'HEAD') {
        response.once('close', () => {
          mediaFinished(signal.aborted)
          resolve(true)
        })
        response.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': 64 })
        response.end()
        return
      }
      signal.addEventListener('abort', () => {
        mediaAborted()
        response.destroy()
        resolve(true)
      }, { once: true })
      mediaStarted()
    }),
  })
  try {
    const initial = await host.start({ address: networkAddress })
    const address = initial.url as string
    const token = (await api(address, '/api/pair', { code: initial.code })).body.token
    const list = await api(address, '/api/library', { token })
    expect(list.body.favoritesEnabled).toBe(true)
    expect(list.body.items[0].durationSeconds).toBe(72)
    const endpoint = '/api/resource/' + list.body.items[0].resourceId
    expect((await api(address, endpoint, { token })).body).toEqual({
      ...resource, favorite: false, mediaKind: 'audio',
    })
    const favorites = () => api(address, '/api/library?favorite=1', { token })
    expect((await favorites()).body.total).toBe(0)
    const put = { method: 'PUT', json: { favorite: true } }
    expect((await api(address, endpoint + '/favorite', put)).status).toBe(401)
    expect((await api(address, endpoint + '/favorite', { ...put, token, origin: address })).status).toBe(403)
    expect((await api(address, endpoint + '/favorite', { ...put, token, json: { favorite: 'true' } })).status).toBe(400)
    expect((await api(address, '/api/resource/AAAAAAAAAAAAAAAAAAAAAA/favorite', { ...put, token })).status).toBe(404)
    expect(mutations).toBe(0)
    expect((await api(address, endpoint + '/favorite', { ...put, token })).body).toEqual({ favorite: true })
    expect((await favorites()).body.total).toBe(1)
    expect((await api(address, endpoint + '/favorite', { ...put, token, json: { favorite: false } })).body)
      .toEqual({ favorite: false })
    expect((await favorites()).body.total).toBe(0)
    expect((await api(address, endpoint + '/media')).status).toBe(401)
    expect((await api(address, endpoint + '/media?path=private', { token })).status).toBe(404)

    expect((await api(address, endpoint + '/media', { token, method: 'HEAD' })).status).toBe(200)
    expect(await finished).toBe(false)
    const interrupted = api(address, endpoint + '/media', { token }).catch(error => error)
    await started
    expect((await api(address, '/api/unpair', { method: 'POST', token })).status).toBe(200)
    await aborted
    expect(await interrupted).toBeInstanceOf(Error)
    expect((await api(address, endpoint + '/media', { token })).status).toBe(401)
  } finally {
    await host.stop()
  }
})

test.skipIf(!networkAddress)('paired playback sync exposes opaque locators, server progress, stale-write rejection and independent recovery', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-playback-'))
  const databasePath = join(directory, 'library.db')
  const nextDatabasePath = join(directory, 'next-library.db')
  let activeDatabasePath = databasePath
  let serverTime = 300_000
  const createProfile = (file: string) => {
    const database = new Database(file)
    try {
      for (const table of RESOURCE_TABLES) {
        database.exec('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
      }
      database.exec(`
        CREATE TABLE resource_activity (
          id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL,
          pageId TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('view','open','play','read')),
          occurredAt TEXT NOT NULL
        )
      `)
      database.pragma('user_version = 8')
      database.prepare('INSERT INTO audio VALUES (?, ?)').run('lan-song', JSON.stringify({
        name: 'LAN Song', resourceType: 'audio', resourcePath: 'C:\\private\\lan-song.wav',
      }))
    } finally { database.close() }
  }
  createProfile(databasePath)
  createProfile(nextDatabasePath)
  const service = createMediaPlaybackService({
    Database,
    resolveDatabasePath: () => activeDatabasePath,
    now: () => serverTime,
  })
  const reference = { id: 'lan-song', type: 'audio', databasePath }
  const host = createLanMobileHost({
    readLibrary: async ({ page }: { page: number }) => ({
      items: [{ name: 'LAN Song', type: 'audio', tags: ['fixture'], resourceReference: reference }],
      total: 1, page, pageSize: 24,
    }),
    readCover: async (coverReference: typeof reference) => {
      expect(coverReference).toEqual(reference)
      return samplePng
    },
    readResource: async () => ({ name: 'LAN Song', type: 'audio', tags: ['fixture'] }),
    readPlaybackResource: async () => ({
      name: 'LAN Song', type: 'audio', tags: ['fixture'], durationSeconds: 60,
      resourceReference: reference, coverReference: reference,
    }),
    readMediaKind: async () => 'audio',
    serveMedia: async () => true,
    playbackService: service,
  })
  try {
    const started = await host.start({ address: networkAddress })
    const address = started.url as string
    const paired = await api(address, '/api/pair', {
      code: started.code,
      json: { code: started.code, clientCapabilities: ['playback-sync-v1'] },
    })
    const token = paired.body.token as string
    expect(paired.body.libraryId).toMatch(/^[0-9a-f-]{36}$/i)
    expect(paired.body.serverCapabilities).toContain('playback-sync-v1')

    const listing = await api(address, '/api/library', { token })
    const resourceId = listing.body.items[0].resourceId as string
    const detail = await api(address, '/api/resource/' + resourceId, { token })
    expect(detail.body).toMatchObject({
      name: 'LAN Song', type: 'audio', mediaKind: 'audio',
      playbackIdentity: { libraryId: paired.body.libraryId, playbackId: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/) },
    })
    expect(JSON.stringify(detail.body)).not.toContain('lan-song')
    expect(JSON.stringify(detail.body)).not.toContain(databasePath)
    const playbackId = detail.body.playbackIdentity.playbackId as string

    const initialProgress = await api(address, '/api/resources/' + resourceId + '/playback', {
      method: 'POST', token, json: { action: 'read' },
    })
    expect(initialProgress.body).toEqual({ ok: true, progress: null })

    const begin = await api(address, '/api/resources/' + resourceId + '/playback', {
      method: 'POST', token, json: { action: 'begin' },
    })
    expect(begin.body).toMatchObject({ ok: true, progress: null })
    const sample = { action: 'position', lease: begin.body.lease, sequence: 1, positionMs: 12_000, durationMs: 60_000, completed: false }
    expect((await api(address, '/api/resources/' + resourceId + '/playback', { method: 'POST', token, json: sample })).body)
      .toEqual({ ok: true, revision: 1 })
    expect((await api(address, '/api/playback')).status).toBe(401)
    const recent = await api(address, '/api/playback', { token })
    expect(recent.body).toMatchObject({
      ok: true,
      libraryId: paired.body.libraryId,
      recent: [{ resource: { name: 'LAN Song', resourceId, coverId: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/), playbackIdentity: { playbackId } }, positionMs: 12_000, revision: 1 }],
    })
    expect((await api(address, '/api/resources/' + resourceId + '/playback', {
      method: 'POST', token, json: { action: 'read' },
    })).body).toMatchObject({ ok: true, progress: { positionMs: 12_000, revision: 1 } })
    expect(JSON.stringify(recent.body)).not.toContain(databasePath)
    const coverId = recent.body.recent[0].resource.coverId as string
    expect((await api(address, '/api/cover/' + coverId, { token })).body).toEqual(samplePng)

    const invalid = await api(address, '/api/resources/' + resourceId + '/playback', {
      method: 'POST', token, json: { ...sample, sequence: 0, positionMs: 0 },
    })
    expect(invalid.status).toBe(400)
    expect(invalid.body.error).toBe('INVALID_INPUT')
    const closed = await api(address, '/api/resources/' + resourceId + '/playback', {
      method: 'POST', token, json: { action: 'close', lease: begin.body.lease },
    })
    expect(closed.body).toEqual({ ok: true })
    const delayed = await api(address, '/api/resources/' + resourceId + '/playback', {
      method: 'POST', token, json: { ...sample, sequence: 2, positionMs: 20_000 },
    })
    expect(delayed.status).toBe(409)
    expect(delayed.body.error).toBe('STALE_LEASE')

    const recovered = await api(address, '/api/playback/resolve/' + playbackId, { token })
    expect(recovered.body.resource).toMatchObject({ name: 'LAN Song', type: 'audio', playbackIdentity: { playbackId } })
    const newCode = host.renewCode().code
    const independent = await api(address, '/api/pair', { code: newCode })
    expect(independent.body.libraryId).toBe(paired.body.libraryId)
    expect((await api(address, '/api/playback', { token: independent.body.token })).status).toBe(404)
    expect((await api(address, '/api/playback/resolve/' + playbackId, { token: independent.body.token })).status).toBe(200)

    activeDatabasePath = nextDatabasePath
    const profileChanged = await api(address, '/api/playback/resolve/' + playbackId, { token: independent.body.token })
    expect(profileChanged.status).toBe(409)
    expect(profileChanged.body.error).toBe('PROFILE_CHANGED')
  } finally {
    await host.stop()
    rmSync(directory, { recursive: true, force: true })
  }
})
