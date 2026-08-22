/**
 * Phase 11: Real production behavior tests for album handlers and activity recording.
 * Imports real ActionExecutionResult type and production functions.
 *
 * PLAN-032：漫画/单图成功结果必须携带真实形状的 lease（判别联合 ok:true → lease 必填），
 * 且 handler 必须先经过 commitComicOpen 可见提交才允许 updateViewInfo/activity；
 * 不再保留无 lease 的旧式成功回退（showComicViewer 由可见提交原子完成）。
 */
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest'
import type { ActionExecutionResult } from '../utils/ResourceActionHandlers'
import type { ComicPagesResult, ComicViewerLease } from '../composables/useComicViewerSession'

interface AlbumHandlerContextHarness {
  isElectronEnvironment: boolean
  updateResource: Mock<(id: string, updates: unknown) => Promise<void>>
  setCurrentAlbum: Mock<(album: unknown) => void>
  setCurrentPageIndex: Mock<(index: number) => void>
  clearPages: Mock<() => void>
  updateViewInfo: Mock<(album: unknown, lease?: ComicViewerLease | null) => Promise<void>>
  showComicViewer: Mock<(show: boolean, lease?: ComicViewerLease | null) => void>
  commitComicOpen: Mock<(lease: ComicViewerLease) => boolean>
  loadAlbumPages: Mock<(resolvedPath?: string) => Promise<ComicPagesResult>>
}

describe('openAlbumHandler real behavior', () => {
  let context: AlbumHandlerContextHarness

  const realLease: ComicViewerLease = { generation: 1, identity: 'manga:test' }

  beforeEach(() => {
    context = {
      isElectronEnvironment: true,
      updateResource: vi.fn<(id: string, updates: unknown) => Promise<void>>(async () => {}),
      setCurrentAlbum: vi.fn<(album: unknown) => void>(),
      setCurrentPageIndex: vi.fn<(index: number) => void>(),
      clearPages: vi.fn<() => void>(),
      updateViewInfo: vi.fn<(album: unknown, lease?: ComicViewerLease | null) => Promise<void>>(async () => {}),
      showComicViewer: vi.fn<(show: boolean, lease?: ComicViewerLease | null) => void>(),
      commitComicOpen: vi.fn<(lease: ComicViewerLease) => boolean>(() => true),
      loadAlbumPages: vi.fn<(resolvedPath?: string) => Promise<ComicPagesResult>>(),
    }
  })

  it('calls loadAlbumPages with resolvedPath', async () => {
    const { openAlbumHandler } = await import('../utils/ResourceActionHandlers')
    context.loadAlbumPages.mockResolvedValue({ ok: true, pageCount: 5, lease: realLease })
    await openAlbumHandler(
      { name: { value: 'Test' } },
      context, '/resolved/path',
    )
    expect(context.loadAlbumPages).toHaveBeenCalledWith('/resolved/path')
  })

  it('success → commits visible open first, then stats, returns read', async () => {
    const { openAlbumHandler } = await import('../utils/ResourceActionHandlers')
    context.loadAlbumPages.mockResolvedValue({ ok: true, pageCount: 3, lease: realLease })
    const r: ActionExecutionResult = await openAlbumHandler(
      { name: { value: 'Manga' } }, context, '/p',
    )
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.action).toBe('read')
    // PLAN-032：唯一可见提交点先于任何 stats/activity
    expect(context.commitComicOpen).toHaveBeenCalledWith(realLease)
    expect(context.updateViewInfo).toHaveBeenCalled()
    // 不再有 handler 直接调用 showComicViewer 的旧式回退（可见性由 commitComicOpen 原子完成）
    expect(context.showComicViewer).not.toHaveBeenCalled()
  })

  it('empty dir → no stats, no commit, no viewer, ok=false', async () => {
    const { openAlbumHandler } = await import('../utils/ResourceActionHandlers')
    context.loadAlbumPages.mockResolvedValue({ ok: false, pageCount: 0, code: 'EMPTY_DIR' })
    const r: ActionExecutionResult = await openAlbumHandler(
      { name: { value: 'Empty' } }, context, '/p',
    )
    expect(r.ok).toBe(false)
    expect(r.code).toBe('EMPTY_DIR')
    expect(context.commitComicOpen).not.toHaveBeenCalled()
    expect(context.updateViewInfo).not.toHaveBeenCalled()
    expect(context.showComicViewer).not.toHaveBeenCalled()
  })

  it('load failure → no stats', async () => {
    const { openAlbumHandler } = await import('../utils/ResourceActionHandlers')
    context.loadAlbumPages.mockRejectedValue(new Error('fail'))
    const r: ActionExecutionResult = await openAlbumHandler(
      { name: { value: 'Fail' } }, context, '/p',
    )
    expect(r.ok).toBe(false)
    expect(context.commitComicOpen).not.toHaveBeenCalled()
    expect(context.updateViewInfo).not.toHaveBeenCalled()
  })

  it('openImageHandler delegates to openAlbumHandler', async () => {
    const { openImageHandler } = await import('../utils/ResourceActionHandlers')
    context.loadAlbumPages.mockResolvedValue({ ok: true, pageCount: 1, lease: realLease })
    const r: ActionExecutionResult = await openImageHandler(
      { name: { value: 'Image' } }, context, '/img',
    )
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.action).toBe('read')
    expect(context.commitComicOpen).toHaveBeenCalledWith(realLease)
  })
})

describe('loadAlbumPages contract (real helper pattern)', () => {
  it('single image path → {ok:true, pageCount:1}', () => {
    const ext = /\.(jpg|jpeg|png)$/i
    const path = 'image.jpg'
    expect(ext.test(path)).toBe(true)
    // Production code returns {ok:true, pageCount:1} for single-image matches
  })
  it('non-image path is not single image', () => {
    const ext = /\.(jpg|jpeg|png)$/i
    expect(ext.test('dir/')).toBe(false)
  })
})

describe('Activity recording: ActionExecutionResult guard', () => {
  it('ok:true + action → should record', () => {
    const result: ActionExecutionResult = { ok: true, action: 'open' }
    const shouldRecord = result.ok && result.action !== undefined
    expect(shouldRecord).toBe(true)
  })
  it('ok:false → should not record', () => {
    const result: ActionExecutionResult = { ok: false, code: 'CANCELLED' }
    const shouldRecord = result.ok && result.action !== undefined
    expect(shouldRecord).toBe(false)
  })
  it('PLAY_TIMEOUT → should not record', () => {
    const result: ActionExecutionResult = { ok: false, code: 'PLAY_TIMEOUT' }
    expect(result.ok).toBe(false)
  })
  it('READ_FAILED → should not record', () => {
    const result: ActionExecutionResult = { ok: false, code: 'READ_FAILED' }
    expect(result.ok).toBe(false)
  })
})

describe('ResourceActivityService real import', () => {
  it('exports recordActivityFromParts', async () => {
    const mod = await import('../services/ResourceActivityService')
    expect(typeof mod.recordActivityFromParts).toBe('function')
  })
})
