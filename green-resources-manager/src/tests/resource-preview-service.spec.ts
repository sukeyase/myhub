// @vitest-environment node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const { createResourcePreviewService } = require('../../electron/services/resource-preview-service.js') as {
  createResourcePreviewService: (dependencies: Record<string, unknown>) => {
    getResourcePreview: (input: Record<string, unknown>) => Promise<any>
    getResourcePreviewsBatch: (inputs: Record<string, unknown>[]) => Promise<any[]>
    getCachedResourcePreviewPath: (input: Record<string, unknown>) => Promise<{ path: string; version: number } | null>
  }
}
const {
  RESOURCE_PREVIEW_CHANNEL,
  RESOURCE_PREVIEWS_BATCH_CHANNEL,
  registerResourcePreviewIpcHandlers,
} = require('../../electron/ipc/resource-preview-handlers.js') as {
  RESOURCE_PREVIEW_CHANNEL: string
  RESOURCE_PREVIEWS_BATCH_CHANNEL: string
  registerResourcePreviewIpcHandlers: (ipcMain: unknown, dependencies: Record<string, unknown>) => unknown
}

const { createResourceGifAuthorizer } = require('../../electron/services/resource-gif-authorizer.js')
const roots: string[] = []

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'myhub-resource-preview-'))
  roots.push(root)
  return root
}

function createFile(root: string, name: string, contents = 'resource fixture') {
  const filePath = path.join(root, name)
  fs.writeFileSync(filePath, contents)
  return filePath
}

function makeJpegHeader(width: number, height: number, marker = 0xc0) {
  const header = Buffer.from([0xff, 0xd8, 0xff, marker, 0, 11, 8, 0, 0, 0, 0, 1, 1, 0x11, 0, 0xff, 0xd9])
  header.writeUInt16BE(height, 7)
  header.writeUInt16BE(width, 9)
  return header
}

function makeImage(width = 320, height = 180) {
  const image: any = {
    isEmpty: () => false,
    getSize: () => ({ width, height }),
    resize: vi.fn((size: { width: number; height: number }) => makeImage(size.width, size.height)),
    toJPEG: vi.fn(() => makeJpegHeader(width, height)),
    toDataURL: () => 'data:image/png;base64,Zm9ybWF0',
  }
  return image
}

function makeNativeImage(thumbnail = makeImage()) {
  return {
    createFromBuffer: vi.fn(() => makeImage()),
    createFromPath: vi.fn(() => makeImage()),
    createThumbnailFromPath: vi.fn(async () => thumbnail),
  }
}

function makeService(
  root: string,
  options: {
    readPreviewContent?: (input: Record<string, unknown>) => unknown
    nativeImage?: ReturnType<typeof makeNativeImage>
    app?: { getFileIcon: ReturnType<typeof vi.fn> }
    resolveResourcePath?: (binding: unknown, resourcePath: string) => unknown
    maxConcurrent?: number
    maxPending?: number
    findPreviewSidecar?: (input: Record<string, unknown>) => Promise<string | null> | string | null
    cacheRoot?: string
    legacyCacheRoot?: string
    fs?: any
    authorizeAnimatedGif?: (id: string, resourcePath: string) => unknown
  } = {},
) {
  const nativeImage = options.nativeImage || makeNativeImage()
  const app = options.app || {
    getFileIcon: vi.fn(async () => makeImage()),
  }
  return createResourcePreviewService({
    app,
    nativeImage,
    fs: options.fs,
    authorizeAnimatedGif: options.authorizeAnimatedGif,
    readPreviewContent: options.readPreviewContent || (async () => null),
    resolveResourcePath: options.resolveResourcePath || (async (_binding, resourcePath) => ({
      success: true,
      status: 'AVAILABLE',
      resolvedPath: resourcePath,
    })),
    findPreviewSidecar: options.findPreviewSidecar,
    getSaveDataDirectory: () => path.join(root, 'isolated-save-data'),
    getCacheRoot: () => options.cacheRoot || path.join(root, 'isolated-save-data', 'Thumbnails', 'auto-previews'),
    getLegacyCacheRoot: () => options.legacyCacheRoot || path.join(root, 'isolated-save-data', 'Thumbnails', 'auto'),
    maxConcurrent: options.maxConcurrent,
    maxPending: options.maxPending,
  })
}

afterEach(() => {
  roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true }))
  vi.restoreAllMocks()
})

describe('resource preview service', () => {
  it('uses embedded cover content first and serves a zero-copy JPEG file URL to a new service instance', async () => {
    const root = createRoot()
    const filePath = createFile(root, 'track.mp3')
    const cacheRoot = path.join(root, 'isolated-save-data', 'Thumbnails', 'auto-previews')
    const reader = vi.fn(async () => ({ imageBytes: Buffer.from('embedded-cover') }))
    const firstNative = makeNativeImage()
    const first = makeService(root, { readPreviewContent: reader, nativeImage: firstNative })

    const firstResult = await first.getResourcePreview({ resourcePath: filePath, resourceType: 'Audio' })
    expect(firstResult).toMatchObject({
      success: true,
      data: { kind: 'thumbnail', formatBadge: 'MP3', formatCategory: 'media', width: 320, height: 180, aspectRatio: 1.7778 },
    })
    expect(firstResult.data.thumbnailUrl).toMatch(/^file:.*\?v=\d+$/)
    expect(reader).toHaveBeenCalledTimes(1)
    expect(firstNative.createThumbnailFromPath).not.toHaveBeenCalled()
    expect(cacheRoot).toContain(path.join('Thumbnails', 'auto-previews'))
    expect(fs.readdirSync(cacheRoot).filter(name => name.endsWith('.jpg'))).toHaveLength(1)
    const cachedPath = await first.getCachedResourcePreviewPath({ resourcePath: filePath, resourceType: 'Audio' })
    expect(cachedPath).not.toBeNull()
    expect(cachedPath?.path).toBe(path.join(cacheRoot, fs.readdirSync(cacheRoot).find(name => name.endsWith('.jpg'))!))
    expect(firstResult.data.thumbnailUrl).toBe(
      require('node:url').pathToFileURL(cachedPath!.path).href + '?v=' + cachedPath!.version,
    )

    const secondReader = vi.fn(async () => { throw new Error('cache hit must skip extraction') })
    const secondNative = makeNativeImage()
    const second = makeService(root, {
      readPreviewContent: secondReader,
      nativeImage: secondNative,
    })
    const readFileSpy = vi.spyOn(fs.promises, 'readFile')
    const secondResults = await Promise.all(
      Array.from({ length: 4 }, () => second.getResourcePreview({ resourcePath: filePath, resourceType: 'Audio' })),
    )

    expect(secondResults[0]).toEqual(firstResult)
    expect(secondResults.every(result => result.success)).toBe(true)
    expect(secondReader).not.toHaveBeenCalled()
    expect(secondNative.createFromBuffer).not.toHaveBeenCalled()
    expect(readFileSpy).not.toHaveBeenCalled()
  })

  it.each([0xc0, 0xc1, 0xc2])('recovers cached JPEG dimensions for SOF marker %s', async marker => {
    const root = createRoot()
    const input = { resourcePath: createFile(root, 'portrait.pdf') }
    const first = makeService(root)
    await first.getResourcePreview(input)
    const cached = await first.getCachedResourcePreviewPath(input)
    fs.writeFileSync(cached!.path, makeJpegHeader(123, 410, marker))
    const native = makeNativeImage()
    const result = await makeService(root, { nativeImage: native }).getResourcePreview(input)
    expect(result.data).toMatchObject({ width: 123, height: 410, aspectRatio: 0.3 })
    expect(native.createThumbnailFromPath).not.toHaveBeenCalled()
    expect(native.createFromPath).not.toHaveBeenCalled()
  })

  it('leaves a usable cached JPEG without dimensions when its SOF exceeds the scan limit', async () => {
    const root = createRoot()
    const input = { resourcePath: createFile(root, 'oversized-header.pdf') }
    const first = makeService(root)
    await first.getResourcePreview(input)
    const cached = await first.getCachedResourcePreviewPath(input)
    const prefix = Buffer.alloc(8192)
    prefix.set([0xff, 0xd8, 0xff, 0xe0, 0x1f, 0xfc])
    fs.writeFileSync(cached!.path, Buffer.concat([prefix, makeJpegHeader(123, 410).subarray(2)]))
    const result = await makeService(root).getResourcePreview(input)
    expect(result.data.kind).toBe('thumbnail')
    expect(result.data).not.toHaveProperty('aspectRatio')
  })

  it('returns bounded GIF bytes from the resolved local single-image and excludes batch animation', async () => {
    const root = createRoot()
    const file = createFile(root, 'resolved.gif')
    const gif = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
    fs.writeFileSync(file, Buffer.from(gif, 'base64'))
    const resolveResourcePath = vi.fn(async () => ({ success: true, status: 'AVAILABLE', resolvedPath: file }))
    const originalPath = path.join(root, 'original.gif')
    const storageBinding = { stableId: 'catalog-volume' }
    const service = makeService(root, {
      resolveResourcePath,
      authorizeAnimatedGif: (id, resourcePath) => id === 'catalog-row' && resourcePath === originalPath
        ? { resourcePath: originalPath, storageBinding, isCurrent: () => true }
        : null,
    })
    const input = { resourceId: 'catalog-row', resourcePath: originalPath, resourceType: 'singleImage', animatedGif: true }
    expect(await service.getResourcePreview(input)).toEqual({
      success: true, data: { kind: 'animated-gif', gifDataUrl: `data:image/gif;base64,${gif}` },
    })
    expect(resolveResourcePath).toHaveBeenCalledWith(storageBinding, input.resourcePath)
    expect((await service.getResourcePreview({ ...input, resourceId: 'missing-row' })).success).toBe(false)
    expect((await service.getResourcePreview({ ...input, resourcePath: file })).success).toBe(false)
    expect((await service.getResourcePreview({ ...input, resourceId: undefined })).success).toBe(false)
    expect(resolveResourcePath).toHaveBeenCalledTimes(1)
    expect((await service.getResourcePreviewsBatch([input]))[0].success).toBe(false)
    expect((await service.getResourcePreview({ ...input, resourceType: 'manga' })).success).toBe(false)
    for (const [width, height] of [[0, 1], [1, 0], [4097, 1], [1, 4097]]) {
      const invalid = Buffer.from(gif, 'base64')
      invalid.writeUInt16LE(width, 6)
      invalid.writeUInt16LE(height, 8)
      fs.writeFileSync(file, invalid)
      expect((await service.getResourcePreview(input)).success).toBe(false)
    }
    fs.truncateSync(file, 8 * 1024 * 1024 + 1)
    expect((await service.getResourcePreview(input)).success).toBe(false)
  })

  it('authorizes only a current-profile catalog GIF without disguise or a manual cover', async () => {
    const root = createRoot()
    const file = createFile(root, 'catalog.gif')
    fs.writeFileSync(file, Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'))
    const initialProfile = path.join(root, 'fixture-profile.db')
    let profile = initialProfile
    let disguiseMode = false
    const originalBinding = { version: 1, stableId: 'catalog-volume' }
    const baseRecord = { resourceType: 'singleImage', resourcePath: { value: file }, storageBinding: originalBinding }
    let record: Record<string, unknown> = baseRecord
    const close = vi.fn()
    const Database = vi.fn(function (databasePath: string, options: Record<string, unknown>) {
      expect(databasePath).toBe(initialProfile)
      expect(options).toEqual({ readonly: true, fileMustExist: true, timeout: 200 })
      return {
        close,
        prepare: (sql: string) => ({ get: (id: string) => {
          if (sql.includes('sqlite_schema')) return { present: true }
          if (sql.includes('FROM settings')) return { jsonData: JSON.stringify({ disguiseMode }) }
          expect(sql).toBe('SELECT jsonData FROM "singleImage" WHERE id = ?')
          return id === 'gif-id' ? { jsonData: JSON.stringify(record) } : undefined
        } }),
      }
    })
    const authorizeAnimatedGif = createResourceGifAuthorizer({ Database, resolveDatabasePath: () => profile })
    const authorized = authorizeAnimatedGif('gif-id', file)
    expect(authorized?.storageBinding).toEqual(originalBinding)
    expect(authorized?.isCurrent()).toBe(true)
    expect(authorizeAnimatedGif('different-id', file)).toBeNull()
    expect(authorizeAnimatedGif('gif-id', path.join(root, 'arbitrary.gif'))).toBeNull()
    disguiseMode = true
    expect(authorized?.isCurrent()).toBe(false)
    expect(authorizeAnimatedGif('gif-id', file)).toBeNull()
    disguiseMode = false
    record = { ...baseRecord, coverPath: { value: 'manual.png' } }
    expect(authorizeAnimatedGif('gif-id', file)).toBeNull()
    record = { ...baseRecord, resourceType: 'manga' }
    expect(authorizeAnimatedGif('gif-id', file)).toBeNull()
    record = { ...baseRecord, storageBinding: { ...originalBinding, stableId: 'other-volume' } }
    expect(authorized?.isCurrent()).toBe(false)
    record = baseRecord
    const service = makeService(root, {
      authorizeAnimatedGif,
      resolveResourcePath: (binding, resourcePath) => {
        expect(binding).toEqual(originalBinding)
        expect(resourcePath).toBe(file)
        profile = path.join(root, 'other-profile.db')
        return { success: true, status: 'AVAILABLE', resolvedPath: file }
      },
    })
    const stale = await service.getResourcePreview({
      resourceId: 'gif-id', resourcePath: file, resourceType: 'singleImage', animatedGif: true,
      storageBinding: { stableId: 'renderer-volume' },
    })
    expect(stale.success).toBe(false)
    expect(close).toHaveBeenCalledTimes(Database.mock.calls.length)
  })

  it('uses a 320x180 native thumbnail without stretching already bounded media', async () => {
    const root = createRoot()
    const filePath = createFile(root, 'guide.pdf')
    const thumbnail = makeImage(320, 180)
    const nativeImage = makeNativeImage(thumbnail)
    const service = makeService(root, { nativeImage })

    const result = await service.getResourcePreview({ resourcePath: filePath, resourceType: 'Novel' })

    expect(result).toMatchObject({
      success: true,
      data: { kind: 'thumbnail', formatBadge: 'PDF', formatCategory: 'document' },
    })
    expect(nativeImage.createThumbnailFromPath).toHaveBeenCalledWith(filePath, { width: 480, height: 480 })
    expect(thumbnail.resize).not.toHaveBeenCalled()
  })

  it('keeps aspect ratio when shrinking a larger video thumbnail to the 480px bound', async () => {
    const root = createRoot()
    const filePath = createFile(root, 'movie.mp4')
    const thumbnail = makeImage(1920, 1080)
    const nativeImage = makeNativeImage(thumbnail)
    const service = makeService(root, { nativeImage })

    const result = await service.getResourcePreview({ resourcePath: filePath, resourceType: 'Video' })

    expect(result.success).toBe(true)
    expect(thumbnail.resize).toHaveBeenCalledWith({ width: 480, height: 270, quality: 'best' })
    expect(result.data).toMatchObject({ width: 480, height: 270, aspectRatio: 1.7778 })
  })

  it('skips shell thumbnail work for format-only ZIP files and falls back to a large system icon', async () => {
    const root = createRoot()
    const filePath = createFile(root, 'bundle.zip')
    const nativeImage = makeNativeImage()
    const icon = makeImage(256, 256)
    const app = { getFileIcon: vi.fn(async () => icon) }
    const service = makeService(root, { nativeImage, app })

    const result = await service.getResourcePreview({ resourcePath: filePath, resourceType: 'Other' })

    expect(result).toEqual({
      success: true,
      data: {
        kind: 'format',
        iconDataUrl: `data:image/jpeg;base64,${makeJpegHeader(256, 256).toString('base64')}`,
        formatBadge: 'ZIP',
        formatCategory: 'archive',
      },
    })
    expect(nativeImage.createThumbnailFromPath).not.toHaveBeenCalled()
    expect(app.getFileIcon).toHaveBeenCalledWith(filePath, { size: 'large' })
  })

  it('tries a bounded native executable thumbnail first and preserves the format badge', async () => {
    const root = createRoot()
    const filePath = createFile(root, 'launcher.exe')
    const nativeImage = makeNativeImage(makeImage(256, 256))
    const app = { getFileIcon: vi.fn(async () => makeImage()) }
    const service = makeService(root, { nativeImage, app })

    const result = await service.getResourcePreview({ resourcePath: filePath, resourceType: 'Software' })

    expect(result).toMatchObject({
      success: true,
      data: { kind: 'format', formatBadge: 'EXE', formatCategory: 'executable' },
    })
    expect(result.data.iconDataUrl).toMatch(/^data:image\/jpeg;base64,/)
    expect(nativeImage.createThumbnailFromPath).toHaveBeenCalledWith(filePath, { width: 256, height: 256 })
    expect(app.getFileIcon).not.toHaveBeenCalled()
  })

  it('falls back to the large executable icon when the native executable thumbnail is undersized', async () => {
    const root = createRoot()
    const filePath = createFile(root, 'launcher.exe')
    const smallImage = makeImage(64, 64)
    const nativeImage = makeNativeImage(smallImage)
    const app = { getFileIcon: vi.fn(async () => makeImage()) }
    const service = makeService(root, { nativeImage, app })

    const result = await service.getResourcePreview({ resourcePath: filePath, resourceType: 'Software' })

    expect(result).toMatchObject({ success: true, data: { kind: 'format', formatBadge: 'EXE' } })
    expect(nativeImage.createThumbnailFromPath).toHaveBeenCalledWith(filePath, { width: 256, height: 256 })
    expect(app.getFileIcon).toHaveBeenCalledWith(filePath, { size: 'large' })
  })

  it('streams only the first 16 KiB of UTF-8 text and returns a compact normalized excerpt', async () => {
    const root = createRoot()
    const filePath = createFile(root, 'guide.md', '\uFEFF# 标题\n\n\n正文\u0000 ' + '😀'.repeat(200) + '\n' + 'TAIL'.repeat(5000))
    const streamSpy = vi.spyOn(fs, 'createReadStream')
    const service = makeService(root)

    const result = await service.getResourcePreview({ resourcePath: filePath, resourceType: 'Novel' })

    expect(result).toMatchObject({ success: true, data: { kind: 'format', formatBadge: 'MD' } })
    expect(result.data.textExcerpt).toContain('标题')
    expect(result.data.textExcerpt).toContain('正文')
    expect(result.data.textExcerpt).not.toContain('#')
    expect(result.data.textExcerpt).not.toContain('\uFEFF')
    expect(result.data.textExcerpt).not.toContain('\u0000')
    expect(Array.from(result.data.textExcerpt).length).toBeLessThanOrEqual(160)
    expect(streamSpy).toHaveBeenCalledWith(filePath, { start: 0, end: 16 * 1024 - 1 })
    expect(result.data.textExcerpt).not.toContain('TAIL')
  })

  it('omits control characters and a UTF-8 code point split at the excerpt byte limit', async () => {
    const root = createRoot()
    const content = 'short\u0085' + '\0'.repeat(16 * 1024 - 8) + '\u4e2d'
    const filePath = createFile(root, 'boundary.txt', content)

    const result = await makeService(root).getResourcePreview({ resourcePath: filePath })

    expect(result).toMatchObject({ success: true, data: { textExcerpt: 'short' } })
  })

  it('retries an atomic cache write failure without memoizing an unpersisted JPEG', async () => {
    const root = createRoot()
    const filePath = createFile(root, 'movie.mp4')
    const nativeImage = makeNativeImage()
    let failRename = true
    const fsApi = {
      ...fs,
      promises: {
        ...fs.promises,
        rename: vi.fn(async (...args: Parameters<typeof fs.promises.rename>) => {
          if (failRename) {
            failRename = false
            throw new Error('temporary disk failure')
          }
          return fs.promises.rename(...args)
        }),
      },
    }
    const service = makeService(root, { nativeImage, fs: fsApi })

    const first = await service.getResourcePreview({ resourcePath: filePath, resourceType: 'Video' })
    const retry = await service.getResourcePreview({ resourcePath: filePath, resourceType: 'Video' })

    expect(first).toMatchObject({ success: false, error: { code: 'PREVIEW_CACHE_WRITE_FAILED' } })
    expect(retry).toMatchObject({ success: true, data: { kind: 'thumbnail' } })
    expect(retry.data.thumbnailUrl).toMatch(/^file:.*\?v=\d+$/)
    expect(nativeImage.createThumbnailFromPath).toHaveBeenCalledTimes(2)
    const cacheRoot = path.join(root, 'isolated-save-data', 'Thumbnails', 'auto-previews')
    expect(fs.readdirSync(cacheRoot).some(name => name.endsWith('.tmp'))).toBe(false)
  })

  it('reads the previous auto cache through the shared lookup key without generating or decoding', async () => {
    const root = createRoot()
    const filePath = createFile(root, 'movie.mp4')
    const oldRoot = path.join(root, 'isolated-save-data', 'Thumbnails', 'auto')
    const newRoot = path.join(root, 'isolated-save-data', 'Thumbnails', 'auto-previews')
    const original = makeService(root, { cacheRoot: oldRoot, legacyCacheRoot: oldRoot })
    await original.getResourcePreview({ resourcePath: filePath, resourceType: 'Video' })

    const nativeImage = makeNativeImage()
    const current = makeService(root, { cacheRoot: newRoot, legacyCacheRoot: oldRoot, nativeImage })
    const cachedPath = await current.getCachedResourcePreviewPath({ resourcePath: filePath, resourceType: 'Video' })
    const result = await current.getResourcePreview({ resourcePath: filePath, resourceType: 'Video' })

    expect(cachedPath?.path).toContain(path.join('Thumbnails', 'auto'))
    expect(cachedPath?.path).not.toContain('auto-previews')
    expect(result.data.thumbnailUrl).toBe(require('node:url').pathToFileURL(cachedPath!.path).href + '?v=' + cachedPath!.version)
    expect(nativeImage.createThumbnailFromPath).not.toHaveBeenCalled()
    expect(nativeImage.createFromBuffer).not.toHaveBeenCalled()
  })

  it('keeps batch responses aligned and enforces the 64-item main-process cap', async () => {
    const root = createRoot()
    const paths = [
      createFile(root, 'one.txt', 'one'),
      createFile(root, 'two.txt', 'two'),
      createFile(root, 'three.txt', 'three'),
    ]
    const service = makeService(root)
    const results = await service.getResourcePreviewsBatch(paths.map(resourcePath => ({ resourcePath })))
    const capped = await service.getResourcePreviewsBatch(Array.from({ length: 65 }, (_, index) => ({
      resourcePath: paths[index % paths.length],
    })))

    expect(results).toHaveLength(paths.length)
    expect(results.every(result => result.success)).toBe(true)
    expect(capped).toEqual([])
  })

  it('resolves default canonical and legacy cache roots once for a nonempty batch', async () => {
    const root = createRoot()
    const paths = [
      createFile(root, 'one.zip'),
      createFile(root, 'two.zip'),
    ]
    const getSaveDataDirectory = vi.fn(() => path.join(root, 'isolated-save-data'))
    const service = createResourcePreviewService({
      getSaveDataDirectory,
      resolveResourcePath: async (_binding: unknown, resourcePath: string) => ({
        success: true,
        status: 'AVAILABLE',
        resolvedPath: resourcePath,
      }),
      readPreviewContent: async () => null,
      nativeImage: makeNativeImage(),
      app: { getFileIcon: vi.fn(async () => makeImage()) },
    })

    const results = await service.getResourcePreviewsBatch(paths.map(resourcePath => ({ resourcePath })))

    expect(results).toHaveLength(paths.length)
    expect(results.every(result => result.success)).toBe(true)
    expect(getSaveDataDirectory).toHaveBeenCalledTimes(1)
  })

  it('refreshes a file preview when the selected sibling poster changes', async () => {
    const root = createRoot()
    const filePath = createFile(root, 'movie.mp4')
    const posterPath = createFile(root, 'movie.poster.png', 'poster-a')
    const reader = vi.fn(async (input: Record<string, unknown>) => ({
      imagePath: input.sidecarPath,
    }))
    const nativeImage = makeNativeImage()
    const service = makeService(root, { readPreviewContent: reader, nativeImage })

    const firstResult = await service.getResourcePreview({ resourcePath: filePath, resourceType: 'Video' })
    expect(firstResult.data.kind).toBe('thumbnail')
    expect(reader).toHaveBeenCalledTimes(1)
    expect(reader.mock.calls[0][0].sidecarPath).toBe(posterPath)

    fs.writeFileSync(posterPath, 'poster-updated-with-new-size')
    const secondResult = await service.getResourcePreview({ resourcePath: filePath, resourceType: 'Video' })

    expect(secondResult.success).toBe(true)
    expect(reader).toHaveBeenCalledTimes(2)
    expect(reader.mock.calls[1][0].sidecarPath).toBe(posterPath)
  })

  it('single-flights the same file and keeps distinct preview work at or below three workers', async () => {
    const root = createRoot()
    let active = 0
    let maximumActive = 0
    let readerCalls = 0
    const reader = vi.fn(async () => {
      readerCalls += 1
      active += 1
      maximumActive = Math.max(maximumActive, active)
      await new Promise(resolve => setTimeout(resolve, 15))
      active -= 1
      return null
    })
    const service = makeService(root, { readPreviewContent: reader, maxConcurrent: 12 })
    const sameDirectory = path.join(root, 'same')
    fs.mkdirSync(sameDirectory, { recursive: true })
    const sameFile = createFile(sameDirectory, 'one.zip')
    const sameRequests = await Promise.all(
      Array.from({ length: 5 }, () => service.getResourcePreview({ resourcePath: sameFile, resourceType: 'Other' })),
    )
    expect(sameRequests.every(result => result.success)).toBe(true)
    expect(readerCalls).toBe(1)

    const distinct = Array.from({ length: 7 }, (_, index) => {
      const directory = path.join(root, 'distinct', String(index))
      fs.mkdirSync(directory, { recursive: true })
      return createFile(directory, `file-${index}.zip`)
    })
    const results = await Promise.all(
      distinct.map(resourcePath => service.getResourcePreview({ resourcePath, resourceType: 'Other' })),
    )
    expect(results.every(result => result.success)).toBe(true)
    expect(maximumActive).toBeLessThanOrEqual(3)
    expect(readerCalls).toBe(8)
  })

  it('coalesces before delayed sidecar selection and bounds unique preparation to three slots', async () => {
    const root = createRoot()
    let activeSidecars = 0
    let maximumActiveSidecars = 0
    const selector = vi.fn(async () => {
      activeSidecars += 1
      maximumActiveSidecars = Math.max(maximumActiveSidecars, activeSidecars)
      await new Promise(resolve => setTimeout(resolve, 12))
      activeSidecars -= 1
      return null
    })
    const reader = vi.fn(async () => null)
    const service = makeService(root, {
      findPreviewSidecar: selector,
      readPreviewContent: reader,
      maxConcurrent: 12,
    })

    const duplicateDirectory = path.join(root, 'duplicate')
    fs.mkdirSync(duplicateDirectory, { recursive: true })
    const duplicatePath = createFile(duplicateDirectory, 'same.zip')
    const duplicateResults = await Promise.all(
      Array.from({ length: 10 }, () => service.getResourcePreview({
        resourcePath: duplicatePath,
        resourceType: 'Other',
      })),
    )
    expect(duplicateResults.every(result => result.success)).toBe(true)
    expect(selector).toHaveBeenCalledTimes(2)

    const uniquePaths = Array.from({ length: 6 }, (_, index) => {
      const directory = path.join(root, 'unique', String(index))
      fs.mkdirSync(directory, { recursive: true })
      return createFile(directory, `unique-${index}.zip`)
    })
    const uniqueResults = await Promise.all(
      uniquePaths.map(resourcePath => service.getResourcePreview({ resourcePath, resourceType: 'Other' })),
    )
    expect(uniqueResults.every(result => result.success)).toBe(true)
    expect(maximumActiveSidecars).toBeLessThanOrEqual(3)
    expect(selector).toHaveBeenCalledTimes(14)
    expect(reader).toHaveBeenCalledTimes(7)
  })

  it('preserves the supplied path text and refuses cached data for an offline bound resource', async () => {
    const root = createRoot()
    const resolvedPath = createFile(root, 'movie.zip')
    const rawResourcePath = 'D:\\Library\\movie.zip '
    const binding = {
      version: 1,
      stableId: 'volume-guid-test',
      relativePath: 'Library\\movie.zip',
      entryKind: 'file',
      identityReliable: true,
    }
    const resolver = vi.fn()
      .mockResolvedValueOnce({ success: true, status: 'AVAILABLE', resolvedPath })
      .mockResolvedValueOnce({ success: true, status: 'DRIVE_NOT_CONNECTED' })
    const service = makeService(root, { resolveResourcePath: resolver })

    const available = await service.getResourcePreview({
      resourcePath: rawResourcePath,
      resourceType: 'Other',
      storageBinding: binding,
    })
    const offline = await service.getResourcePreview({
      resourcePath: rawResourcePath,
      resourceType: 'Other',
      storageBinding: binding,
    })

    expect(available.success).toBe(true)
    expect(offline).toMatchObject({ success: false, error: { code: 'RESOURCE_NOT_AVAILABLE' } })
    expect(resolver).toHaveBeenNthCalledWith(1, binding, rawResourcePath)
    expect(resolver).toHaveBeenNthCalledWith(2, binding, rawResourcePath)
  })

  it('registers a secure IPC channel with the preview contract response shape', async () => {
    const handlers = new Map<string, (event: unknown, input: unknown) => Promise<unknown>>()
    const service = {
      getResourcePreview: vi.fn(async () => ({ success: true, data: { kind: 'format' } })),
      getResourcePreviewsBatch: vi.fn(async () => []),
    }
    registerResourcePreviewIpcHandlers({
      handle: (channel: string, handler: (event: unknown, input: unknown) => Promise<unknown>) => handlers.set(channel, handler),
    }, { service })

    expect(handlers.has(RESOURCE_PREVIEW_CHANNEL)).toBe(true)
    expect(handlers.has(RESOURCE_PREVIEWS_BATCH_CHANNEL)).toBe(true)
    const mainSource = fs.readFileSync(path.resolve(process.cwd(), 'electron/main.js'), 'utf8')
    const preloadSource = fs.readFileSync(path.resolve(process.cwd(), 'electron/preload.js'), 'utf8')
    expect(mainSource).toContain('resourcePreviewHandlers.registerResourcePreviewIpcHandlers(ipcMain')
    expect(mainSource).toContain('getSaveDataDirectory: () => sqlite.getSaveDataDirectory()')
    expect(preloadSource).toContain("getResourcePreview: (input) => ipcRenderer.invoke('get-resource-preview', input)")
    const invoke = handlers.get(RESOURCE_PREVIEW_CHANNEL)!
    const result = await invoke({
      sender: { id: 17 },
      senderFrame: { parent: null, url: 'http://localhost:5173/' },
    }, { resourcePath: 'not-trusted' })

    expect(result).toMatchObject({ success: false, error: { code: 'UNAUTHORIZED' } })
    expect(service.getResourcePreview).not.toHaveBeenCalled()

    const batchInvoke = handlers.get(RESOURCE_PREVIEWS_BATCH_CHANNEL)!
    const batchResult = await batchInvoke({
      sender: { id: 17 },
      senderFrame: { parent: null, url: 'http://localhost:5173/' },
    }, [{ resourcePath: 'not-trusted' }])
    expect(batchResult).toEqual([])
    expect(service.getResourcePreviewsBatch).not.toHaveBeenCalled()
  })
})
