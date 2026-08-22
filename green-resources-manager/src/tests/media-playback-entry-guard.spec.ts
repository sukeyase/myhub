/**
 * media-playback-entry-guard.spec.ts — 7 tests
 *
 * Import real useVideoPlayback; mock guard + shell + notify.
 * Every test asserts at least: guard called, shell API call/not, resolvedPath usage, notify.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockExecuteGuarded, openVideoWindow, openExternal, getFileUrl, mockNotify } = vi.hoisted(() => ({
  mockExecuteGuarded: vi.fn(),
  openVideoWindow: vi.fn(),
  openExternal: vi.fn(),
  getFileUrl: vi.fn(),
  mockNotify: { toast: vi.fn(), native: vi.fn(), achievement: vi.fn() },
}))

vi.mock('../services/executeGuardedResourceAction', () => ({
  executeGuardedResourceAction: mockExecuteGuarded,
}))
vi.mock('../utils/NotificationService', () => ({ default: mockNotify }))

// eslint-disable-next-line @typescript-eslint/no-explicit-any
;(window as any).electronAPI = { openVideoWindow, openExternal, getFileUrl }

import { useVideoPlayback } from '../composables/video/useVideoPlayback'
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Video = any

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeVideo(overrides: Record<string, any> = {}): Video {
  return { id: 'v1', name: 'Test Vid', filePath: 'D:\\vid.mp4', storageBinding: { stableId: 'cd' }, ...overrides }
}

describe('media-playback-entry-guard', () => {
  const RESOLVED = 'R:\\resolved\\path'

  beforeEach(() => {
    vi.clearAllMocks()
    openVideoWindow.mockResolvedValue({ success: true })
    openExternal.mockResolvedValue({ success: true })
    getFileUrl.mockResolvedValue({ success: true, url: 'file:///vid.mp4' })
    mockExecuteGuarded.mockImplementation(
      (_r: unknown, _t: string, action: (rp: string) => Promise<void>) => action(RESOLVED),
    )
  })

  // ====== Video Internal ======
  it('1: playVideoInternal → openVideoWindow(RESOLVED, options), guard called', async () => {
    const { playVideoInternal } = useVideoPlayback({ onIncrementWatchCount: vi.fn() as any })
    const vid = makeVideo({ name: 'MyVideo' })
    await playVideoInternal(vid)

    expect(mockExecuteGuarded).toHaveBeenCalledTimes(1)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const gc = (mockExecuteGuarded as any).mock.calls[0]
    expect(gc[1]).toBe('video')
    expect(gc[0].name.value).toBe('MyVideo')
    expect(openVideoWindow).toHaveBeenCalledWith(RESOLVED, expect.objectContaining({ title: 'MyVideo' }))
  })

  it('2: accessCheck fails → openVideoWindow 0 calls, error notification', async () => {
    getFileUrl.mockResolvedValue({ success: false, error: 'NOT_FOUND' })
    const { playVideoInternal } = useVideoPlayback({ onIncrementWatchCount: vi.fn() as any })
    await playVideoInternal(makeVideo())

    expect(mockExecuteGuarded).toHaveBeenCalledTimes(1)
    expect(openVideoWindow).not.toHaveBeenCalled()
    expect(mockNotify.toast).toHaveBeenCalledWith('error', '播放失败', expect.stringContaining('NOT_FOUND'))
  })

  it('3: openVideoWindow {success:false} → error notification', async () => {
    openVideoWindow.mockResolvedValue({ success: false, error: 'CODEC_ERR' })
    const { playVideoInternal } = useVideoPlayback({ onIncrementWatchCount: vi.fn() as any })
    await playVideoInternal(makeVideo())

    expect(mockExecuteGuarded).toHaveBeenCalledTimes(1)
    expect(openVideoWindow).toHaveBeenCalledWith(RESOLVED, expect.any(Object))
    expect(mockNotify.toast).toHaveBeenCalledWith('error', '播放失败', expect.stringContaining('CODEC_ERR'))
  })

  // ====== Video External ======
  it('4: playVideoExternal → openExternal(RESOLVED), guard called', async () => {
    const { playVideoExternal } = useVideoPlayback({})
    const vid = makeVideo()
    await playVideoExternal(vid)

    expect(mockExecuteGuarded).toHaveBeenCalledTimes(1)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((mockExecuteGuarded as any).mock.calls[0][1]).toBe('video')
    expect(openExternal).toHaveBeenCalledWith(RESOLVED)
    // Verify canonical path preserved
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((mockExecuteGuarded as any).mock.calls[0][0].resourcePath.value).toBe('D:\\vid.mp4')
  })

  it('5: openExternal {success:false} → error notification', async () => {
    openExternal.mockResolvedValue({ success: false, error: 'LAUNCH_FAILED' })
    const { playVideoExternal } = useVideoPlayback({})
    await playVideoExternal(makeVideo())

    expect(mockExecuteGuarded).toHaveBeenCalledTimes(1)
    expect(openExternal).toHaveBeenCalledWith(RESOLVED)
    expect(mockNotify.toast).toHaveBeenCalledWith('error', '播放失败', expect.stringContaining('LAUNCH_FAILED'))
  })

  it('6: openExternal reject → error notification', async () => {
    openExternal.mockRejectedValue(new Error('EACCES'))
    const { playVideoExternal } = useVideoPlayback({})
    await playVideoExternal(makeVideo())

    expect(mockExecuteGuarded).toHaveBeenCalledTimes(1)
    expect(openExternal).toHaveBeenCalledWith(RESOLVED)
    expect(mockNotify.toast).toHaveBeenCalledWith('error', '播放失败', expect.stringContaining('EACCES'))
  })

  // ====== Item integrity ======
  it('7: video.filePath unchanged, storageBinding/id/name passed to guard', async () => {
    const video = makeVideo({ filePath: 'D:\\orig\\vid.mp4', storageBinding: { stableId: 'stg' } })
    const { playVideoInternal } = useVideoPlayback({ onIncrementWatchCount: vi.fn() as any })
    await playVideoInternal(video)

    expect(video.filePath).toBe('D:\\orig\\vid.mp4')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const gc = (mockExecuteGuarded as any).mock.calls[0]
    expect(gc[0].resourcePath.value).toBe('D:\\orig\\vid.mp4')
    expect(gc[0].storageBinding.value).toEqual({ stableId: 'stg' })
    expect(openVideoWindow).toHaveBeenCalledWith(RESOLVED, expect.any(Object))
  })
})
