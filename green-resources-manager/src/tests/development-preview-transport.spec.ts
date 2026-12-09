// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  DEVELOPMENT_PREVIEW_SCHEME,
  createDevelopmentPreviewProtocol,
} from '../../electron/utils/development-preview-protocol'
import {
  RESOURCE_PREVIEW_CHANNEL,
  RESOURCE_PREVIEWS_BATCH_CHANNEL,
  registerResourcePreviewIpcHandlers,
} from '../../electron/ipc/resource-preview-handlers'

const requireFromTest = createRequire(import.meta.url)
const { clearTrustedWebContents, registerTrustedWebContents } = requireFromTest('../../electron/utils/trusted-webcontents.js')
const { configureSenderValidation } = requireFromTest('../../electron/utils/validate-sender-frame.js')

const TOKEN_ONE = '123e4567-e89b-42d3-a456-426614174000'
const TOKEN_TWO = '223e4567-e89b-42d3-a456-426614174000'
const TOKEN_THREE = '323e4567-e89b-42d3-a456-426614174000'

function localPreviewUrl(fileName = 'preview.jpg') {
  return `${pathToFileURL(path.join(os.tmpdir(), 'myhub-preview-cache-fixture', fileName)).href}?v=42`
}

function createRegisteredProtocol(options: Record<string, unknown> = {}) {
  let fileHandler: ((request: { url: string }, callback: (response: unknown) => void) => void) | null = null
  const electronProtocol = {
    registerFileProtocol: vi.fn((scheme: string, handler: typeof fileHandler) => {
      expect(scheme).toBe(DEVELOPMENT_PREVIEW_SCHEME)
      fileHandler = handler
      return true
    }),
  }
  const previewProtocol = createDevelopmentPreviewProtocol({ enabled: true, ...options })
  return {
    electronProtocol,
    previewProtocol,
    register: () => previewProtocol.register(electronProtocol),
    getFileHandler: () => fileHandler,
  }
}

let nextSenderId = 900000

function authorizedEvent() {
  const sender = { id: nextSenderId++ }
  if (!registerTrustedWebContents(sender, 'main')) throw new Error('Unable to register main fixture sender')
  return { sender, senderFrame: { parent: null, url: 'http://localhost:5173/' } }
}

beforeEach(() => {
  clearTrustedWebContents()
  configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
})

afterEach(() => {
  clearTrustedWebContents()
  configureSenderValidation({ isDev: false, indexPath: null, pagesRoot: null })
  vi.restoreAllMocks()
})

describe('development preview file capabilities', () => {
  it('requires a successful dev registration and never resolves a made-up token to a local path', () => {
    const fixture = createRegisteredProtocol({ createToken: () => TOKEN_ONE })
    const sourceUrl = localPreviewUrl()
    const localPath = fileURLToPath(new URL(sourceUrl))

    expect(fixture.previewProtocol.issueDevelopmentThumbnailUrl(sourceUrl)).toBeNull()
    const failedRegistration = { registerFileProtocol: () => false }
    const notRegistered = createDevelopmentPreviewProtocol({ enabled: true, createToken: () => TOKEN_ONE })
    expect(notRegistered.register(failedRegistration)).toBe(false)
    expect(notRegistered.issueDevelopmentThumbnailUrl(sourceUrl)).toBeNull()

    expect(fixture.register()).toBe(true)
    const developmentUrl = fixture.previewProtocol.issueDevelopmentThumbnailUrl(sourceUrl)
    expect(developmentUrl).toBe(`myhub-preview://cache/${TOKEN_ONE}`)
    expect(fixture.previewProtocol.resolveFilePath(developmentUrl!)).toBe(localPath)
    expect(path.isAbsolute(localPath)).toBe(true)
    expect(localPath).not.toMatch(/^(?:\\\\|\/\/)/)

    const madeUpUrl = `myhub-preview://cache/${TOKEN_TWO}`
    expect(fixture.previewProtocol.resolveFilePath(madeUpUrl)).toBeNull()
    const callback = vi.fn()
    fixture.getFileHandler()?.({ url: madeUpUrl }, callback)
    expect(callback).toHaveBeenCalledExactlyOnceWith({ error: -6 })

    const validCallback = vi.fn()
    fixture.getFileHandler()?.({ url: developmentUrl! }, validCallback)
    expect(validCallback).toHaveBeenCalledExactlyOnceWith({ path: localPath })
  })

  it('accepts only local JPEG file URLs with an optional integer version', () => {
    const tokens = [TOKEN_ONE, TOKEN_TWO, TOKEN_THREE]
    let tokenIndex = 0
    const fixture = createRegisteredProtocol({ createToken: () => tokens[tokenIndex++] })
    expect(fixture.register()).toBe(true)

    const rejected = [
      'https://example.invalid/preview.jpg',
      'file://192.168.1.9/share/preview.jpg',
      'file://server/share/preview.jpg',
      'file:////server/share/preview.jpg',
      'file:///C:/cache/preview.jpg?v=current',
      'file:///C:/cache/preview.jpg?v=1&other=2',
      'file:///C:/cache/preview%5Cother.jpg?v=1',
      'file:///C:/cache/preview.png?v=1',
    ]
    for (const value of rejected) {
      expect(fixture.previewProtocol.issueDevelopmentThumbnailUrl(value)).toBeNull()
    }

    expect(fixture.previewProtocol.issueDevelopmentThumbnailUrl(localPreviewUrl('first.jpg')))
      .toBe(`myhub-preview://cache/${TOKEN_ONE}`)
    expect(fixture.previewProtocol.issueDevelopmentThumbnailUrl(localPreviewUrl('second.jpeg')))
      .toBe(`myhub-preview://cache/${TOKEN_TWO}`)
  })

  it('bounds capabilities by FIFO count and expires each path when its token is resolved', () => {
    let currentTime = 100
    const tokens = [TOKEN_ONE, TOKEN_TWO, TOKEN_THREE]
    let tokenIndex = 0
    const fixture = createRegisteredProtocol({
      createToken: () => tokens[tokenIndex++],
      maxCapabilities: 2,
      ttlMs: 10,
      now: () => currentTime,
    })
    expect(fixture.register()).toBe(true)

    const first = fixture.previewProtocol.issueDevelopmentThumbnailUrl(localPreviewUrl('first.jpg'))
    const second = fixture.previewProtocol.issueDevelopmentThumbnailUrl(localPreviewUrl('second.jpg'))
    const third = fixture.previewProtocol.issueDevelopmentThumbnailUrl(localPreviewUrl('third.jpg'))
    expect(fixture.previewProtocol.getCapabilityCount()).toBe(2)
    expect(fixture.previewProtocol.resolveFilePath(first!)).toBeNull()
    expect(fixture.previewProtocol.resolveFilePath(second!)).toBe(fileURLToPath(new URL(localPreviewUrl('second.jpg'))))
    expect(fixture.previewProtocol.resolveFilePath(third!)).toBe(fileURLToPath(new URL(localPreviewUrl('third.jpg'))))

    currentTime += 11
    expect(fixture.previewProtocol.resolveFilePath(second!)).toBeNull()
    expect(fixture.previewProtocol.resolveFilePath(third!)).toBeNull()
    expect(fixture.previewProtocol.getCapabilityCount()).toBe(0)
  })

  it('adds a dev URL only to local JPEG thumbnails returned by secure single and batch preview handlers', async () => {
    const tokens = [TOKEN_ONE, TOKEN_TWO]
    let tokenIndex = 0
    const fixture = createRegisteredProtocol({ createToken: () => tokens[tokenIndex++] })
    expect(fixture.register()).toBe(true)
    const issuedSourceUrl = localPreviewUrl('service-cache.jpg')
    const service = {
      getResourcePreview: vi.fn(async () => ({
        success: true,
        data: { kind: 'thumbnail', thumbnailUrl: issuedSourceUrl, formatBadge: 'JPG', formatCategory: 'media' },
      })),
      getResourcePreviewsBatch: vi.fn(async () => ([
        { success: true, data: { kind: 'thumbnail', thumbnailUrl: issuedSourceUrl, formatBadge: 'JPG', formatCategory: 'media' } },
        { success: true, data: { kind: 'format', iconDataUrl: null, formatBadge: 'TXT', formatCategory: 'document' } },
        { success: false, error: { code: 'NOT_AVAILABLE', message: 'Unavailable' } },
      ])),
    }
    const handlers = new Map<string, (...args: any[]) => any>()
    const ipcMain = { handle: (channel: string, handler: (...args: any[]) => any) => handlers.set(channel, handler) }
    registerResourcePreviewIpcHandlers(ipcMain, { service, developmentThumbnailProtocol: fixture.previewProtocol })

    const handlerEvent = authorizedEvent()
    const singleHandler = handlers.get(RESOURCE_PREVIEW_CHANNEL)
    const denied = await singleHandler?.({ sender: { id: handlerEvent.sender.id + 1 }, senderFrame: handlerEvent.senderFrame }, { resourcePath: 'C:\\caller-selected.jpg' })
    expect(denied).toEqual({ success: false, error: { code: 'UNAUTHORIZED', message: '未授权的调用来源' } })
    expect(service.getResourcePreview).not.toHaveBeenCalled()
    const single = await singleHandler?.(handlerEvent, { resourcePath: 'C:\\caller-selected.jpg' })
    expect(single.data.thumbnailUrl).toBe(issuedSourceUrl)
    expect(single.data.developmentThumbnailUrl).toBe(`myhub-preview://cache/${TOKEN_ONE}`)
    const resolved = fixture.previewProtocol.resolveFilePath(single.data.developmentThumbnailUrl)
    expect(resolved).toBe(fileURLToPath(new URL(issuedSourceUrl)))
    expect(resolved).not.toBe('C:\\caller-selected.jpg')

    const batch = await handlers.get(RESOURCE_PREVIEWS_BATCH_CHANNEL)?.(handlerEvent, [{ resourcePath: 'C:\\caller-selected.jpg' }])
    expect(batch[0].data.thumbnailUrl).toBe(issuedSourceUrl)
    expect(batch[0].data.developmentThumbnailUrl).toBe(`myhub-preview://cache/${TOKEN_TWO}`)
    expect(batch[1].data).not.toHaveProperty('developmentThumbnailUrl')
    expect(batch[2].data).toBeUndefined()
  })

  it('omits the development field when no dev protocol is provided', async () => {
    const service = {
      getResourcePreview: vi.fn(async () => ({
        success: true,
        data: { kind: 'thumbnail', thumbnailUrl: localPreviewUrl(), formatBadge: 'JPG', formatCategory: 'media' },
      })),
      getResourcePreviewsBatch: vi.fn(async () => []),
    }
    const handlers = new Map<string, (...args: any[]) => any>()
    const ipcMain = { handle: (channel: string, handler: (...args: any[]) => any) => handlers.set(channel, handler) }
    registerResourcePreviewIpcHandlers(ipcMain, { service })

    const result = await handlers.get(RESOURCE_PREVIEW_CHANNEL)?.(authorizedEvent(), { resourcePath: 'C:\\fixture.jpg' })
    expect(result.data.thumbnailUrl).toMatch(/^file:/)
    expect(result.data).not.toHaveProperty('developmentThumbnailUrl')
  })
})
