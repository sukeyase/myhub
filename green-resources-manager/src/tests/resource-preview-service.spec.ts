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
  }
}
const {
  RESOURCE_PREVIEW_CHANNEL,
  registerResourcePreviewIpcHandlers,
} = require('../../electron/ipc/resource-preview-handlers.js') as {
  RESOURCE_PREVIEW_CHANNEL: string
  registerResourcePreviewIpcHandlers: (ipcMain: unknown, dependencies: Record<string, unknown>) => unknown
}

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

function makeImage(width = 320, height = 180) {
  const image: any = {
    isEmpty: () => false,
    getSize: () => ({ width, height }),
    resize: vi.fn((size: { width: number; height: number }) => makeImage(size.width, size.height)),
    toJPEG: vi.fn(() => Buffer.from([0xff, 0xd8, 0xff, 0xd9])),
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
  } = {},
) {
  const nativeImage = options.nativeImage || makeNativeImage()
  const app = options.app || {
    getFileIcon: vi.fn(async () => makeImage()),
  }
  return createResourcePreviewService({
    app,
    nativeImage,
    readPreviewContent: options.readPreviewContent || (async () => null),
    resolveResourcePath: options.resolveResourcePath || (async (_binding, resourcePath) => ({
      success: true,
      status: 'AVAILABLE',
      resolvedPath: resourcePath,
    })),
    findPreviewSidecar: options.findPreviewSidecar,
    getSaveDataDirectory: () => path.join(root, 'isolated-save-data'),
    getCacheRoot: () => options.cacheRoot || path.join(root, 'isolated-save-data', 'Thumbnails', 'auto'),
    maxConcurrent: options.maxConcurrent,
    maxPending: options.maxPending,
  })
}

afterEach(() => {
  roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true }))
  vi.restoreAllMocks()
})

describe('resource preview service', () => {
  it('uses embedded cover content first and serves the JPEG cache to a new service instance', async () => {
    const root = createRoot()
    const filePath = createFile(root, 'track.mp3')
    const cacheRoot = path.join(root, 'isolated-save-data', 'Thumbnails', 'auto')
    const reader = vi.fn(async () => ({ imageBytes: Buffer.from('embedded-cover') }))
    const firstNative = makeNativeImage()
    const first = makeService(root, { readPreviewContent: reader, nativeImage: firstNative })

    const firstResult = await first.getResourcePreview({ resourcePath: filePath, resourceType: 'Audio' })
    expect(firstResult).toMatchObject({
      success: true,
      data: { kind: 'thumbnail', formatBadge: 'MP3', formatCategory: 'media' },
    })
    expect(firstResult.data.thumbnailUrl).toMatch(/^data:image\/jpeg;base64,/)
    expect(reader).toHaveBeenCalledTimes(1)
    expect(firstNative.createThumbnailFromPath).not.toHaveBeenCalled()
    expect(fs.readdirSync(cacheRoot).filter(name => name.endsWith('.jpg'))).toHaveLength(1)

    const secondReader = vi.fn(async () => { throw new Error('cache hit must skip extraction') })
    const secondNative = makeNativeImage()
    const second = makeService(root, {
      readPreviewContent: secondReader,
      nativeImage: secondNative,
    })
    const secondResults = await Promise.all(
      Array.from({ length: 4 }, () => second.getResourcePreview({ resourcePath: filePath, resourceType: 'Audio' })),
    )

    expect(secondResults[0]).toEqual(firstResult)
    expect(secondResults.every(result => result.success)).toBe(true)
    expect(secondReader).not.toHaveBeenCalled()
    expect(secondNative.createFromBuffer).toHaveBeenCalledTimes(1)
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
        iconDataUrl: 'data:image/png;base64,Zm9ybWF0',
        formatBadge: 'ZIP',
        formatCategory: 'archive',
      },
    })
    expect(nativeImage.createThumbnailFromPath).not.toHaveBeenCalled()
    expect(app.getFileIcon).toHaveBeenCalledWith(filePath, { size: 'large' })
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
    const service = { getResourcePreview: vi.fn(async () => ({ success: true, data: { kind: 'format' } })) }
    registerResourcePreviewIpcHandlers({
      handle: (channel: string, handler: (event: unknown, input: unknown) => Promise<unknown>) => handlers.set(channel, handler),
    }, { service })

    expect(handlers.has(RESOURCE_PREVIEW_CHANNEL)).toBe(true)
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
  })
})
