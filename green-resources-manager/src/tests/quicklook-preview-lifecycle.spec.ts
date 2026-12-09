import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isReactive, reactive } from 'vue'

const mocks = vi.hoisted(() => ({
  resolveResourceAvailability: vi.fn(),
  createTextSession: vi.fn(),
  readTextChunk: vi.fn(),
  cancelTextOperation: vi.fn(),
  closeTextSession: vi.fn(),
  getFileUrl: vi.fn(),
  getFileStats: vi.fn(),
  readFileAsDataUrl: vi.fn(),
}))

vi.mock('../services/ResourceAvailabilityService', () => ({
  resolveResourceAvailability: mocks.resolveResourceAvailability,
}))

vi.mock('../services/textReadingService', () => ({
  textReadingService: {
    createTextSession: mocks.createTextSession,
    readTextChunk: mocks.readTextChunk,
    cancelTextOperation: mocks.cancelTextOperation,
    closeTextSession: mocks.closeTextSession,
  },
}))

import { useQuickLookPreview } from '../composables/useQuickLookPreview'
import type { QuickLookCurrentItem } from '../composables/useQuickLookContext'

function textItem(extension = 'markdown'): QuickLookCurrentItem {
  const binding = reactive({
    version: 1,
    stableId: 'stable-synthetic-resource',
    identitySource: 'database',
    identityReliable: true,
    relativePath: `resource.${extension}`,
    entryKind: 'file' as const,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  })
  const resource = reactive({
    id: 'synthetic-text-preview',
    resourceType: 'novel',
    resourcePath: `C:\\synthetic-preview\\resource.${extension}`,
    storageBinding: binding,
  })
  return {
    key: 'novels::novel::synthetic-text-preview',
    scope: 'category',
    item: resource,
    resource,
    resourceType: 'novel',
    title: 'Synthetic text preview',
  }
}

function imageItem(): QuickLookCurrentItem {
  const resource = {
    id: 'synthetic-image-preview',
    resourceType: 'singleimage',
    resourcePath: 'C:\\synthetic-preview\\cover.png',
    storageBinding: null,
  }
  return {
    key: 'single-images::singleimage::synthetic-image-preview',
    scope: 'category', item: resource, resource, resourceType: 'singleimage', title: 'Synthetic image',
  }
}

function setupTextSession(): void {
  mocks.resolveResourceAvailability.mockResolvedValue({
    success: true,
    status: 'AVAILABLE',
    resolvedPath: 'C:\\synthetic-preview\\resource.markdown',
  })
  mocks.createTextSession.mockResolvedValue({ ok: true, sessionId: 'session-quick-look' })
  mocks.cancelTextOperation.mockResolvedValue({ ok: true })
  mocks.closeTextSession.mockResolvedValue({ ok: true })
}

beforeEach(() => {
  vi.clearAllMocks()
  setupTextSession()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('bounded Quick Look text preview lifecycle', () => {
  it('uses the canonical markdown extension and closes one detached-binding session on a stale read', async () => {
    let resolveRead!: (result: { ok: boolean; text: string }) => void
    mocks.readTextChunk.mockReturnValue(new Promise(resolve => { resolveRead = resolve }))
    const preview = useQuickLookPreview()
    const pending = preview.load(textItem('markdown'), false)

    await vi.waitFor(() => expect(mocks.readTextChunk).toHaveBeenCalledTimes(1))
    const createInput = mocks.createTextSession.mock.calls[0][0] as { expectedStorageBinding: object | null }
    expect(createInput.expectedStorageBinding).toMatchObject({ stableId: 'stable-synthetic-resource' })
    expect(isReactive(createInput.expectedStorageBinding)).toBe(false)
    expect(mocks.readTextChunk.mock.calls[0][0]).toMatchObject({ charOffset: 0, maxChars: 6000 })

    preview.clear()
    await vi.waitFor(() => expect(mocks.closeTextSession).toHaveBeenCalledTimes(1))
    expect(mocks.cancelTextOperation).toHaveBeenCalledTimes(1)
    resolveRead({ ok: true, text: 'late preview text' })
    await pending

    expect(preview.state.value.text).toBe('')
    expect(mocks.closeTextSession).toHaveBeenCalledTimes(1)
    preview.dispose()
  })

  it('releases a session that resolves after Quick Look has already closed, without starting a read', async () => {
    let resolveSession!: (result: { ok: boolean; sessionId: string }) => void
    mocks.createTextSession.mockReturnValue(new Promise(resolve => { resolveSession = resolve }))
    const preview = useQuickLookPreview()
    const pending = preview.load(textItem('text'), false)

    await vi.waitFor(() => expect(mocks.createTextSession).toHaveBeenCalledTimes(1))
    preview.clear()
    resolveSession({ ok: true, sessionId: 'late-session' })
    await pending

    expect(mocks.readTextChunk).not.toHaveBeenCalled()
    expect(mocks.cancelTextOperation).toHaveBeenCalledWith('late-session', expect.any(String))
    expect(mocks.closeTextSession).toHaveBeenCalledExactlyOnceWith('late-session')
    preview.dispose()
  })

  it('does not create a native session when availability resolution completes after close', async () => {
    let resolveAvailability!: (result: { success: boolean; status: string; resolvedPath: string }) => void
    mocks.resolveResourceAvailability.mockReturnValue(new Promise(resolve => { resolveAvailability = resolve }))
    const preview = useQuickLookPreview()
    const pending = preview.load(textItem('text'), false)

    await vi.waitFor(() => expect(mocks.resolveResourceAvailability).toHaveBeenCalledTimes(1))
    preview.clear()
    resolveAvailability({ success: true, status: 'AVAILABLE', resolvedPath: 'C:\\synthetic-preview\\resource.text' })
    await pending

    expect(mocks.createTextSession).not.toHaveBeenCalled()
    expect(preview.state.value.sourceUrl).toBe('')
    preview.dispose()
  })

  it('does not publish a media URL when the bridge response arrives after close', async () => {
    let resolveUrl!: (result: { success: boolean; url: string }) => void
    mocks.resolveResourceAvailability.mockResolvedValue({
      success: true,
      status: 'AVAILABLE',
      resolvedPath: 'C:\\synthetic-preview\\cover.png',
    })
    const previousApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        getFileUrl: mocks.getFileUrl.mockReturnValue(new Promise(resolve => { resolveUrl = resolve })),
        getFileStats: mocks.getFileStats.mockResolvedValue({ success: true, isFile: true, size: 512 }),
        readFileAsDataUrl: mocks.readFileAsDataUrl.mockResolvedValue('data:image/png;base64,c3ludGhldGlj'),
      },
    })

    const preview = useQuickLookPreview()
    const pending = preview.load(imageItem(), false)
    try {
      await vi.waitFor(() => expect(mocks.getFileUrl).toHaveBeenCalledTimes(1))
      preview.clear()
      resolveUrl({ success: true, url: 'file:///synthetic-preview/cover.png' })
      await pending

      if (window.location.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname)) {
        expect(mocks.getFileStats).toHaveBeenCalledTimes(1)
        expect(mocks.readFileAsDataUrl).toHaveBeenCalledTimes(1)
      }
      expect(preview.state.value.sourceUrl).toBe('')
      expect(preview.state.value.kind).toBe('summary')
    } finally {
      preview.dispose()
      if (previousApi) Object.defineProperty(window, 'electronAPI', previousApi)
      else Reflect.deleteProperty(window, 'electronAPI')
    }
  })
})
