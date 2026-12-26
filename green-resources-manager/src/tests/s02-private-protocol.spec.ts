// @vitest-environment node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const require = createRequire(import.meta.url)
const AdmZip = require('adm-zip')
const { installPrivateBoundary, clearPrivateBoundaryForTest } = require('../../electron/private/ordinary-boundary')
const { installOrdinaryProtocolGuard } = require('../../electron/private/ordinary-protocol')
const { openArchive, listArchiveEntriesFast, readArchiveEntryBuffer, readArchiveEntryBufferBounded } =
  require('../../electron/utils/archive-protocol')
const { createLanReader } = require('../../electron/lan/lan-reader')
const { createLanCoverReader } = require('../../electron/lan/lan-cover')
const { createResourcePreviewService } = require('../../electron/services/resource-preview-service')

let fixture: string
let vault: string
let ordinary: string
let alias: string

beforeEach(() => {
  fixture = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'grm-s02-protocol-')))
  vault = path.join(fixture, 'private')
  ordinary = path.join(fixture, 'ordinary')
  alias = path.join(fixture, 'alias')
  fs.mkdirSync(vault)
  fs.mkdirSync(ordinary)
  fs.symlinkSync(vault, alias, 'junction')
})

afterEach(() => {
  clearPrivateBoundaryForTest()
  fs.rmSync(fixture, { recursive: true, force: true })
})

const install = () => installPrivateBoundary({ root: vault, ordinaryRoots: [ordinary] })
const available = (resolvedPath: string) => ({ success: true, status: 'AVAILABLE', resolvedPath })

test('default-session local requests are checked only after private root registration', async () => {
  type Listener = (details: { url: string }, callback: (result: { cancel: boolean }) => void) => void
  let listener!: Listener
  const session = { webRequest: { onBeforeRequest: vi.fn((callback: Listener) => { listener = callback }) } }
  installOrdinaryProtocolGuard(session)
  installOrdinaryProtocolGuard(session)
  expect(session.webRequest.onBeforeRequest).toHaveBeenCalledTimes(1)

  const ordinaryFile = path.join(ordinary, 'reader #1.html')
  const privateFile = path.join(vault, 'reader #1.html')
  fs.writeFileSync(ordinaryFile, 'ordinary')
  fs.writeFileSync(privateFile, 'PRIVATE_CANARY_7429')
  const request = (url: string) => new Promise(resolve => listener({ url }, resolve))
  const privateURL = pathToFileURL(privateFile).href
  expect(await request(privateURL)).toMatchObject({ cancel: false })
  install()
  expect(await request(privateURL + '?v=1')).toMatchObject({ cancel: true })
  expect(await request(pathToFileURL(path.join(alias, 'reader #1.html')).href)).toMatchObject({ cancel: true })
  expect(await request(pathToFileURL(ordinaryFile).href)).toMatchObject({ cancel: false })
  expect(await request('https://example.invalid/')).toMatchObject({ cancel: false })
})

test('archive protocol, fast listing, bounded reads and cache hits enforce the source path', async () => {
  const paths = [vault, ordinary].map(root => path.join(root, 'comic #1.cbz'))
  for (const [index, file] of paths.entries()) {
    const archive = new AdmZip()
    archive.addFile('sample.txt', Buffer.from(index === 0 ? 'PRIVATE_CANARY_7429' : 'ordinary'))
    archive.writeZip(file)
  }
  const [privateZip, ordinaryZip] = paths
  const request = (file: string) => pathToFileURL(file).href.replace(/^file:/, 'archive:') + '#sample.txt'
  expect((await readArchiveEntryBuffer(request(privateZip))).toString()).toBe('PRIVATE_CANARY_7429')
  install()
  for (const file of [privateZip, path.join(alias, 'comic #1.cbz')]) {
    await expect(openArchive(file)).rejects.toThrow('RESOURCE_NOT_AVAILABLE')
    await expect(listArchiveEntriesFast(file)).rejects.toThrow('RESOURCE_NOT_AVAILABLE')
    await expect(readArchiveEntryBufferBounded(file, 'sample.txt')).rejects.toThrow('RESOURCE_NOT_AVAILABLE')
    await expect(readArchiveEntryBuffer(request(file))).rejects.toThrow('RESOURCE_NOT_AVAILABLE')
  }
  expect(await listArchiveEntriesFast(ordinaryZip)).toEqual(['sample.txt'])
  expect((await readArchiveEntryBuffer(request(ordinaryZip))).toString()).toBe('ordinary')
})

function databaseFor(getRecord: () => object) {
  return class {
    prepare(query: string) {
      return { get: () => query.includes('sqlite_schema') ? undefined : { jsonData: JSON.stringify(getRecord()) } }
    }
    close() {}
  }
}

test('LAN reading verifies recorded and resolved paths reached through an ID', async () => {
  const ordinaryFile = path.join(ordinary, 'chapter.txt')
  const privateFile = path.join(vault, 'chapter.txt')
  fs.writeFileSync(ordinaryFile, 'ordinary novel')
  fs.writeFileSync(privateFile, 'PRIVATE_CANARY_7429')
  install()
  let source = ordinaryFile
  let resolved = path.join(alias, 'chapter.txt')
  const databasePath = path.join(ordinary, 'mock.db')
  const resolveMediaPath = vi.fn(async () => available(resolved))
  const reader = createLanReader({
    Database: databaseFor(() => ({ resourcePath: { value: source } })),
    resolveDatabasePath: () => databasePath,
    resolveMediaPath,
  })
  const reference = { type: 'novel', id: 'synthetic', databasePath }
  expect(await reader.readReaderKind(reference)).toBeUndefined()
  source = privateFile
  resolved = ordinaryFile
  resolveMediaPath.mockClear()
  expect(await reader.readReaderKind(reference)).toBeUndefined()
  expect(resolveMediaPath).not.toHaveBeenCalled()
  source = ordinaryFile
  expect(await reader.readReaderKind(reference)).toBe('text')
})

test('LAN covers verify resolved files before invoking image decoding', async () => {
  const ordinaryFile = path.join(ordinary, 'cover.png')
  const privateFile = path.join(vault, 'cover.png')
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jdlkAAAAASUVORK5CYII=', 'base64')
  fs.writeFileSync(ordinaryFile, png)
  fs.writeFileSync(privateFile, png)
  install()
  let source = ordinaryFile
  let resolved = path.join(alias, 'cover.png')
  const databasePath = path.join(ordinary, 'mock.db')
  const encode = vi.fn(() => Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
  const decode = vi.fn(() => ({
    ok: true,
    size: { width: 1, height: 1 },
    image: { toPNG: encode },
  }))
  const resolveSingleImage = vi.fn(async () => available(resolved))
  const readCover = createLanCoverReader({
    Database: databaseFor(() => ({ resourceType: 'singleImage', resourcePath: source })),
    resolveDatabasePath: () => databasePath,
    resolveSingleImage,
    decode,
  })
  const reference = { type: 'singleImage', id: 'synthetic', databasePath }
  expect(await readCover(reference)).toBeNull()
  expect(decode).not.toHaveBeenCalled()
  source = privateFile
  resolved = ordinaryFile
  resolveSingleImage.mockClear()
  expect(await readCover(reference)).toBeNull()
  expect(resolveSingleImage).not.toHaveBeenCalled()
  source = ordinaryFile
  expect(await readCover(reference)).not.toBeNull()
  expect(decode).toHaveBeenCalledOnce()
})

test('ordinary preview checks bound source, stored source and the cache root', async () => {
  const ordinaryFile = path.join(ordinary, 'chapter.txt')
  const privateFile = path.join(vault, 'chapter.txt')
  fs.writeFileSync(ordinaryFile, 'ordinary novel')
  fs.writeFileSync(privateFile, 'PRIVATE_CANARY_7429')
  install()
  let resolved = path.join(alias, 'chapter.txt')
  let cacheRoot = path.join(ordinary, 'cache')
  const resolveResourcePath = vi.fn(async () => available(resolved))
  const service = createResourcePreviewService({ resolveResourcePath, getCacheRoot: () => cacheRoot })
  const input = { resourceType: 'novel', resourcePath: ordinaryFile }
  expect(await service.getResourcePreview(input)).toMatchObject({ success: false, error: { code: 'RESOURCE_NOT_AVAILABLE' } })
  resolved = ordinaryFile
  resolveResourcePath.mockClear()
  expect(await service.getResourcePreview({ ...input, resourcePath: privateFile })).toMatchObject({ success: false })
  expect(resolveResourcePath).not.toHaveBeenCalled()
  expect(await service.getResourcePreview(input)).toMatchObject({ success: true })
  cacheRoot = path.join(alias, 'previews')
  expect(await service.getResourcePreview(input)).toMatchObject({ success: false, error: { code: 'PREVIEW_CACHE_UNAVAILABLE' } })
  expect(fs.existsSync(path.join(vault, 'previews'))).toBe(false)
})
test('animated detail preview checks the resource path returned by ID authorization', async () => {
  const ordinaryFile = path.join(ordinary, 'preview.gif')
  const privateFile = path.join(vault, 'preview.gif')
  const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
  fs.writeFileSync(ordinaryFile, gif)
  fs.writeFileSync(privateFile, gif)
  install()
  let authorizedPath = privateFile
  const resolveResourcePath = vi.fn(async () => available(ordinaryFile))
  const service = createResourcePreviewService({
    getCacheRoot: () => path.join(ordinary, 'cache'),
    resolveResourcePath,
    authorizeAnimatedGif: async (id: string) => id === 'fixture'
      ? { resourcePath: authorizedPath, isCurrent: async () => true }
      : null,
  })
  const input = { resourceId: 'fixture', animatedGif: true, resourceType: 'singleImage', resourcePath: ordinaryFile }
  expect(await service.getResourcePreview(input)).toMatchObject({ success: false, error: { code: 'RESOURCE_NOT_AVAILABLE' } })
  expect(resolveResourcePath).not.toHaveBeenCalled()
  authorizedPath = ordinaryFile
  expect(await service.getResourcePreview(input)).toMatchObject({ success: true, data: { kind: 'animated-gif' } })
})
test('registered protection keeps directory preview on verified paths and preserves ordinary format fallback', async () => {
  const folder = path.join(ordinary, 'album')
  fs.mkdirSync(folder)
  const createThumbnailFromPath = vi.fn()
  const service = createResourcePreviewService({
    getCacheRoot: () => path.join(ordinary, 'cache'),
    resolveResourcePath: async () => available(folder),
    nativeImage: { createThumbnailFromPath },
  })
  install()
  expect(await service.getResourcePreview({ resourceType: 'manga', resourcePath: folder }))
    .toMatchObject({ success: true, data: { kind: 'format' } })
  expect(createThumbnailFromPath).not.toHaveBeenCalled()
})
