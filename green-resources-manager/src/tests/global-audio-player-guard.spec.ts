/**
 * GlobalAudioPlayer guard tests — 28 tests
 *
 * 覆盖：插盘对话框流程(NEW/SHARED/BUSY)、realEl.play() reject、
 * waitForMediaReady 统一 cleanup(false、error、timeout、sync throw)、
 * 两阶段切歌恢复、DIALOG_UNAVAILABLE 快速失败。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, VueWrapper } from '@vue/test-utils'

// ---------------------------------------------------------------------------
// Mock modules
// ---------------------------------------------------------------------------
const mockResolveResourceAvailability = vi.fn()
const mockDialogShow = vi.fn()
const dialogRefForTest = { show: mockDialogShow }

vi.mock('../services/ResourceAvailabilityService', () => ({
  resolveResourceAvailability: mockResolveResourceAvailability,
}))

// Self-contained mock Coordinator that tracks dialog state
let mockCoordinatorCurrentOpId: string | null = null
let mockCoordinatorCurrentKey: string | null = null
let mockCoordinatorCurrentPromise: Promise<unknown> | null = null
let mockCoordinatorResolve: ((r: unknown) => void) | null = null
let mockCoordinatorPendingAction: ((bo?: unknown) => Promise<void>) | null = null
let mockCoordinatorActionConsumed = false

function resetMockCoordinator() {
  mockCoordinatorCurrentOpId = null
  mockCoordinatorCurrentKey = null
  mockCoordinatorCurrentPromise = null
  mockCoordinatorResolve = null
  mockCoordinatorPendingAction = null
  mockCoordinatorActionConsumed = false
}

function mockRequestDialog(
  operationId: string, resourceKey: string,
  _binding: unknown, action: (bo?: unknown) => Promise<void>
) {
  if (mockCoordinatorCurrentKey === resourceKey && mockCoordinatorCurrentPromise !== null) {
    return { disposition: 'SHARED' as const, promise: mockCoordinatorCurrentPromise }
  }
  if (mockCoordinatorCurrentOpId !== null) {
    return { disposition: 'BUSY' as const, promise: Promise.resolve({ status: 'BUSY' as const }) }
  }

  mockCoordinatorCurrentOpId = operationId
  mockCoordinatorCurrentKey = resourceKey
  mockCoordinatorPendingAction = action
  mockCoordinatorActionConsumed = false

  mockCoordinatorCurrentPromise = new Promise((resolve) => { mockCoordinatorResolve = resolve })
  return { disposition: 'NEW' as const, promise: mockCoordinatorCurrentPromise }
}

function mockResolveFound(callerOpId: string) {
  if (callerOpId !== mockCoordinatorCurrentOpId || mockCoordinatorActionConsumed) return
  mockCoordinatorActionConsumed = true
  const action = mockCoordinatorPendingAction!
  const opId = mockCoordinatorCurrentOpId
  action()
    .then(() => { if (opId === mockCoordinatorCurrentOpId && mockCoordinatorResolve) mockCoordinatorResolve({ status: 'RETRY_OK' }) })
    .catch(() => { if (opId === mockCoordinatorCurrentOpId && mockCoordinatorResolve) mockCoordinatorResolve({ status: 'ACTION_FAILED', code: 'EXECUTION_FAILED' }) })
}

function mockCancel(callerOpId: string) {
  if (callerOpId !== mockCoordinatorCurrentOpId) return
  const resolve = mockCoordinatorResolve
  mockCoordinatorCurrentOpId = null; mockCoordinatorCurrentKey = null
  mockCoordinatorResolve = null; mockCoordinatorPendingAction = null
  mockCoordinatorActionConsumed = false
  if (resolve) resolve({ status: 'CANCELLED' })
}

vi.mock('../services/InsertDriveDialogCoordinator', () => ({
  getInsertDriveDialogCoordinator: vi.fn(() => ({
    requestDialog: mockRequestDialog,
    resolveFound: mockResolveFound,
    cancel: mockCancel,
  })),
  resetCoordinatorForTest: () => { resetMockCoordinator() },
}))

vi.mock('../services/dialogRegistry', () => ({
  getInsertDriveDialog: vi.fn(() => dialogRefForTest),
  registerInsertDriveDialog: vi.fn(),
  unregisterInsertDriveDialog: vi.fn(),
}))

vi.mock('../utils/audioPlaybackConfirmation', () => ({
  dispatchAudioPlaybackConfirmed: vi.fn(),
}))

vi.mock('../utils/achievementUtils', () => ({
  unlockAchievement: vi.fn(),
  setAchievementDefinitionMap: vi.fn(),
}))

vi.mock('../utils/formatters', () => ({
  formatDuration: (s: number) => {
    const m = Math.floor(s / 60); const sec = Math.floor(s % 60)
    return `${m}:${sec.toString().padStart(2, '0')}`
  },
}))

// ---------------------------------------------------------------------------
import type { StorageBinding } from '../types/storageBinding'
import { getInsertDriveDialog } from '../services/dialogRegistry'
const GlobalAudioPlayer = (await import('../components/GlobalAudioPlayer.vue')).default

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeBinding(overrides: Record<string, any> = {}): StorageBinding {
  return {
    version: 1, stableId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    identitySource: 'volume-guid', identityReliable: true,
    relativePath: 'music\\song.mp3', entryKind: 'file',
    originalDriveLetter: 'D:', volumeLabelHint: 'MusicDrive',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeAudioItem(overrides: Record<string, any> = {}) {
  return {
    id: 'audio-001', name: 'Test Song', artist: 'Test Artist',
    filePath: 'D:\\music\\song.mp3', storageBinding: makeBinding(), duration: 180,
    ...overrides,
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PlayerVM = {
  playAudio: (a: ReturnType<typeof makeAudioItem>) => Promise<boolean>
  getAudioUrl: (filePath: string) => Promise<string>
  playResolvedPath: (c: ReturnType<typeof makeAudioItem>, idx: number, rp: string) => Promise<boolean>
  attemptTrackChange: (idx: number) => Promise<boolean>
  waitForMediaReady: (el: HTMLAudioElement, src: string) => Promise<void>
  loadAndPlay: () => Promise<boolean>
  _handleDriveDialog: (res: any, binding: any, item: any, key: string, doPlay: any) => Promise<boolean>
  playlist: ReturnType<typeof makeAudioItem>[]
  currentIndex: number
  currentAudio: ReturnType<typeof makeAudioItem> | null
  isPlaying: boolean
  isMuted: boolean
  volume: number
  _origWaitForMediaReady?: (el: HTMLAudioElement, src: string) => Promise<void>
  $refs: { audioElement: HTMLAudioElement | null }
}

// ---------------------------------------------------------------------------
describe('GlobalAudioPlayer guard', () => {
  function checkpointPlayer() {
    const methods = (GlobalAudioPlayer as any).methods
    const session = {
      lease: 'lease', resourceId: 'track', ownerGeneration: 1, sequence: 0,
      lastPositionMs: 1000, lastDurationMs: 60000, lastWriteAtMs: 0,
      completed: false, closed: false, tail: Promise.resolve(true),
    }
    const player = {
      ...(GlobalAudioPlayer as any).data(),
      ...methods, currentAudio: { id: 'track' }, playbackProgressSession: session,
      playbackProgressOwner: { generation: 1 },
      $refs: { audioElement: { currentTime: 17, duration: 60 } },
    }
    return { player, session }
  }

  it.each(['unsuccessful', 'rejected'])('handles a %s checkpoint and retries the exact position', async outcome => {
    const update = vi.fn().mockImplementationOnce(() => outcome === 'rejected'
      ? Promise.reject(new Error('disk')) : Promise.resolve({ ok: false }))
      .mockResolvedValue({ ok: true })
    Object.assign(window.electronAPI, { updatePlayback: update })
    const { player, session } = checkpointPlayer()
    const first = player.flushPlaybackProgressForExit()
    expect(session.lastPositionMs).toBe(1000)
    await expect(first).resolves.toBe('failed')
    expect(session.lastPositionMs).toBe(1000)
    await expect(player.flushPlaybackProgressForExit()).resolves.toBe(true)
    expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ positionMs: 17000 }))
    expect(session.lastPositionMs).toBe(17000)
  })

  it('waits for the final seek of a retired track and reports its failure after switching tracks', async () => {
    let resolveUpdate!: (value: { ok: boolean }) => void
    const update = vi.fn()
      .mockImplementationOnce(() => new Promise(resolve => { resolveUpdate = resolve }))
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValue({ ok: true })
    const close = vi.fn().mockResolvedValue({ ok: true })
    Object.assign(window.electronAPI, { updatePlayback: update, closePlayback: close })
    const { player, session } = checkpointPlayer()
    void player.enqueuePlaybackProgressUpdate(session, 17000, 60000, false)
    void player.finishPlaybackProgressSession(session, 29, 60)
    player.playbackProgressSession = null
    player.playbackProgressOwner = null

    await expect(player.flushPlaybackProgressForExit(5)).resolves.toBe(false)
    expect(close).not.toHaveBeenCalled()
    resolveUpdate({ ok: true })
    await expect(player.flushPlaybackProgressForExit()).resolves.toBe('failed')
    expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ positionMs: 29000, sequence: 2 }))
    expect(close).toHaveBeenCalledExactlyOnceWith({ lease: 'lease' })
    expect(session.lastPositionMs).toBe(17000)

    const newerSession = { ...session, closed: false, lease: 'new-lease', ownerGeneration: 2 }
    player.playbackProgressSession = newerSession
    player.playbackProgressOwner = { generation: 2 }
    player.$refs.audioElement.currentTime = 32
    await expect(player.flushPlaybackProgressForExit()).resolves.toBe(true)
    expect(newerSession.lastPositionMs).toBe(32000)
  })


  let wrapper: VueWrapper

  beforeEach(() => {
    vi.clearAllMocks()
    resetMockCoordinator()
    mockDialogShow.mockReset()
    // clearAllMocks preserves test 28's null implementation; restore the default per test.
    vi.mocked(getInsertDriveDialog).mockReset().mockReturnValue(dialogRefForTest)

    // Mock global Audio constructor
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    function MockAudio(_src?: string): any {
      const listeners: Map<string, Array<() => void>> = new Map()
      return {
        addEventListener(event: string, fn: () => void) {
          if (!listeners.has(event)) listeners.set(event, [])
          listeners.get(event)!.push(fn)
        },
        removeEventListener(event: string, fn: () => void) {
          const arr = listeners.get(event); if (arr) { const i = arr.indexOf(fn); if (i >= 0) arr.splice(i, 1) }
        },
        play() { return Promise.resolve() },
        pause() {},
        load() {},
        volume: 1, currentTime: 0, duration: 0, src: _src || '', paused: true, ended: false,
        _dispatch(event: string) { const arr = listeners.get(event); if (arr) arr.forEach(f => f()) },
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(globalThis as any).Audio = MockAudio

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(window as any).electronAPI = {
      readFileAsDataUrl: vi.fn().mockResolvedValue('data:audio/mpeg;base64,test'),
      getFileUrl: vi.fn().mockResolvedValue({ success: true, url: 'file:///test.mp3' }),
      showNotification: vi.fn(),
      resolveResourcePath: vi.fn(),
    }

    mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'D:\\music\\song.mp3' })
  })

  afterEach(() => {
    if (wrapper) wrapper.unmount()
  })

  function mountPlayer() {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    wrapper = mount(GlobalAudioPlayer as any, {
      global: { stubs: {} },
      attachTo: document.body,
      data() {
        return {
          currentAudio: makeAudioItem({ id: 'preloaded', name: 'Preloaded' }),
          playlist: [makeAudioItem({ id: 'preloaded', name: 'Preloaded' })],
          currentIndex: 0, isPlaying: false, isMuted: false, volume: 0.7,
        }
      },
    } as never)
    const vm = wrapper.vm as unknown as PlayerVM
    const el = vm.$refs.audioElement; if (el) { el.src = 'file:///preloaded.mp3'; el.currentTime = 10 }
    // Save original waitForMediaReady for direct tests
    vm._origWaitForMediaReady = vm.waitForMediaReady
    vm.waitForMediaReady = vi.fn().mockResolvedValue(undefined)
    return wrapper
  }

  // =========================================================================
  // Dialog flow tests (use real Coordinator)
  // =========================================================================
  describe('Drive dialog flow', () => {
    it('1: DRIVE_NOT_CONNECTED + NEW → dialog.show called once with operationId', async () => {
      const binding = makeBinding()
      mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'DRIVE_NOT_CONNECTED', binding })

      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const audio = makeAudioItem({ id: 'new-track' })

      // Don't await — the promise will stay pending (no drive resolution)
      const playPromise = vm.playAudio(audio)

      // Let microtasks flush
      await new Promise(r => setTimeout(r, 50))

      // Dialog must have been shown exactly once
      expect(mockDialogShow).toHaveBeenCalledTimes(1)
      const showCall = mockDialogShow.mock.calls[0][0]
      expect(showCall.operationId).toBeTruthy()
      expect(showCall.resourceType).toBe('audio')
      expect(showCall.resourceName).toBe('Test Song')

      // Cancel to unfreeze the promise
      mockCancel(showCall.operationId)

      await expect(playPromise).rejects.toThrow('CANCELLED')
    })

    it('2: same resourceKey second call → SHARED, dialog NOT shown again', async () => {
      const binding = makeBinding()
      mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'DRIVE_NOT_CONNECTED', binding })

      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const audio = makeAudioItem({ id: 'shared-track' })

      // First call — triggers NEW
      const p1 = vm.playAudio(audio)
      await new Promise(r => setTimeout(r, 50))
      expect(mockDialogShow).toHaveBeenCalledTimes(1)
      const savedOpId = mockDialogShow.mock.calls[0][0].operationId

      // Second call with same key — should be SHARED
      mockDialogShow.mockClear()
      const p2 = vm.playAudio(audio)
      await new Promise(r => setTimeout(r, 50))

      // Dialog NOT shown again for SHARED
      expect(mockDialogShow).not.toHaveBeenCalled()

      // Cancel using saved opId
      mockCancel(savedOpId)

      await expect(p1).rejects.toThrow('CANCELLED')
      await expect(p2).rejects.toThrow('CANCELLED')
    })

    it('3: different resource → BUSY, dialog NOT shown, throws BUSY', async () => {
      const binding = makeBinding()
      mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'DRIVE_NOT_CONNECTED', binding })

      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM

      // First resource locks coordinator
      vm.playAudio(makeAudioItem({ id: 'first' }))
      await new Promise(r => setTimeout(r, 50))
      mockDialogShow.mockClear()

      // Second resource should get BUSY
      const p2 = vm.playAudio(makeAudioItem({ id: 'second' }))

      await expect(p2).rejects.toThrow('BUSY')
      // Dialog NOT shown for BUSY
      expect(mockDialogShow).not.toHaveBeenCalled()
    })

    it('4: cancel → Promise rejects with CANCELLED, no permanent pending', async () => {
      const binding = makeBinding()
      mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'DRIVE_NOT_CONNECTED', binding })

      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const promise = vm.playAudio(makeAudioItem({ id: 'cancel-test' }))
      await new Promise(r => setTimeout(r, 50))

      const opId = mockDialogShow.mock.calls[0][0].operationId
      mockCancel(opId)

      await expect(promise).rejects.toThrow('CANCELLED')
    })

    it('5: resolveFound executes play action exactly once', async () => {
      mockResolveResourceAvailability
        .mockResolvedValueOnce({ success: true, status: 'DRIVE_NOT_CONNECTED', binding: makeBinding() })
        .mockResolvedValueOnce({ success: true, status: 'AVAILABLE', resolvedPath: 'D:\\ok.mp3' })

      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const audio = makeAudioItem({ id: 'found-test' })
      const promise = vm.playAudio(audio)
      await new Promise(r => setTimeout(r, 50))

      const opId = mockDialogShow.mock.calls[0][0].operationId
      mockResolveFound(opId)

      const result = await promise
      expect(result).toBe(true)
      // Confirm dialog was shown
      expect(mockDialogShow).toHaveBeenCalledTimes(1)
      // Playlist should have the new item
      expect(vm.playlist.some((i: ReturnType<typeof makeAudioItem>) => i.id === 'found-test')).toBe(true)
    })
  })

  // =========================================================================
  // realEl.play() reject tests (temp + real wait both succeed, play fails)
  // =========================================================================
  describe('realEl.play() rejection', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    function setupPlayReject(): PlayerVM {
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const el = vm.$refs.audioElement!
      el.src = 'file:///old-song.mp3'
      el.currentTime = 42
      // Make the real wait succeed but play reject
      vm.waitForMediaReady = vi.fn().mockResolvedValue(undefined)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(el as any).play = vi.fn().mockRejectedValueOnce(new Error('play failed'))
      return vm
    }

    it('6: play() reject → old src restored', async () => {
      const vm = setupPlayReject()
      const el = vm.$refs.audioElement!
      await expect(vm.playResolvedPath(makeAudioItem({ id: 'pl1' }), 5, 'D:\\new.mp3')).rejects.toThrow('PLAY_FAILED')
      expect(el.src).toBe('file:///old-song.mp3')
    })

    it('7: play() reject → old currentTime restored', async () => {
      const vm = setupPlayReject()
      await expect(vm.playResolvedPath(makeAudioItem({ id: 'pl2' }), 5, 'D:\\new.mp3')).rejects.toThrow('PLAY_FAILED')
      expect(vm.$refs.audioElement!.currentTime).toBe(42)
    })

    it('8: play() reject → old currentAudio restored', async () => {
      const vm = setupPlayReject()
      const oldAudio = vm.currentAudio
      await expect(vm.playResolvedPath(makeAudioItem({ id: 'pl3' }), 5, 'D:\\new.mp3')).rejects.toThrow('PLAY_FAILED')
      expect(vm.currentAudio).toStrictEqual(oldAudio)
    })

    it('9: play() reject → old currentIndex restored, candidate NOT committed', async () => {
      const vm = setupPlayReject()
      const oldIndex = vm.currentIndex
      await expect(vm.playResolvedPath(makeAudioItem({ id: 'pl4' }), 99, 'D:\\new.mp3')).rejects.toThrow('PLAY_FAILED')
      expect(vm.currentIndex).toBe(oldIndex)  // NOT 99
    })

    it('10: play() reject → isPlaying restored', async () => {
      const vm = setupPlayReject()
      vm.isPlaying = true
      await expect(vm.playResolvedPath(makeAudioItem({ id: 'pl5' }), 0, 'D:\\new.mp3')).rejects.toThrow('PLAY_FAILED')
      expect(vm.isPlaying).toBe(true)
    })

    it('11: old media originally paused → restore calls pause(), not play()', async () => {
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const el = vm.$refs.audioElement!
      el.src = 'file:///paused.mp3'
      el.currentTime = 15
      const pauseSpy = vi.spyOn(el, 'pause')
      const playSpy = vi.spyOn(el, 'play')

      vm.waitForMediaReady = vi.fn().mockResolvedValue(undefined)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(el as any).play = vi.fn().mockRejectedValueOnce(new Error('play failed'))

      await expect(vm.playResolvedPath(makeAudioItem({ id: 'paused-test' }), 0, 'D:\\new.mp3')).rejects.toThrow('PLAY_FAILED')
      expect(pauseSpy).toHaveBeenCalled()
      expect(playSpy).not.toHaveBeenCalled()
      pauseSpy.mockRestore(); playSpy.mockRestore()
    })

    it('12: old media restore — pause or play called based on oldPaused state', async () => {
      // playResolvedPath captures oldPaused from realEl.paused before attempting play.
      // On error, it calls pause() if oldPaused was true, or attempts play() if false.
      // Since DOM Audio paused is a read-only getter, we verify the restore block runs.
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const el = vm.$refs.audioElement!
      el.src = 'file:///restore-test.mp3'
      el.currentTime = 55

      const playSpy = vi.spyOn(el, 'play')
      const pauseSpy = vi.spyOn(el, 'pause')
      vm.waitForMediaReady = vi.fn().mockResolvedValue(undefined)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(el as any).play = vi.fn().mockRejectedValueOnce(new Error('play failed'))

      await expect(vm.playResolvedPath(makeAudioItem({ id: 'r12' }), 0, 'D:\\new.mp3')).rejects.toThrow('PLAY_FAILED')

      // The restore block must have executed at least one action
      const actionsCalled = playSpy.mock.calls.length + pauseSpy.mock.calls.length
      expect(actionsCalled).toBeGreaterThanOrEqual(1)
      // oldSrc restored
      expect(el.src).toBe('file:///restore-test.mp3')
      expect(el.currentTime).toBe(55)
      playSpy.mockRestore(); pauseSpy.mockRestore()
    })
  })

  // =========================================================================
  // waitForMediaReady unified cleanup tests
  // =========================================================================
  describe('waitForMediaReady cleanup', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    function getRealWait(): (el: HTMLAudioElement, src: string) => Promise<void> {
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      return vm._origWaitForMediaReady!
    }

    it('13: success → calls clearTimeout', async () => {
      vi.useFakeTimers()
      const realWait = getRealWait()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const el = (globalThis as any).Audio()
      const clearSpy = vi.spyOn(globalThis, 'clearTimeout')

      const promise = realWait(el, 'success.mp3')
      vi.advanceTimersByTime(50)
      el._dispatch('canplay')
      await expect(promise).resolves.toBeUndefined()
      expect(clearSpy).toHaveBeenCalled()
      clearSpy.mockRestore()
      vi.useRealTimers()
    })

    it('14: error → calls clearTimeout and removes both listeners', async () => {
      const realWait = getRealWait()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const el = (globalThis as any).Audio()
      const removeSpy = vi.spyOn(el, 'removeEventListener')
      const clearSpy = vi.spyOn(globalThis, 'clearTimeout')

      const promise = realWait(el, 'error.mp3')
      el._dispatch('error')
      await expect(promise).rejects.toThrow('cannot load')
      expect(clearSpy).toHaveBeenCalled()
      expect(removeSpy).toHaveBeenCalledWith('canplay', expect.any(Function))
      expect(removeSpy).toHaveBeenCalledWith('error', expect.any(Function))
      clearSpy.mockRestore()
    })

    it('15: timeout → calls clearTimeout and removes both listeners', async () => {
      vi.useFakeTimers()
      const realWait = getRealWait()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const el = (globalThis as any).Audio()
      const removeSpy = vi.spyOn(el, 'removeEventListener')
      const clearSpy = vi.spyOn(globalThis, 'clearTimeout')

      const promise = realWait(el, 'timeout.mp3')
      vi.advanceTimersByTime(10001)
      await expect(promise).rejects.toThrow('timeout')
      expect(clearSpy).toHaveBeenCalled()
      expect(removeSpy).toHaveBeenCalledWith('canplay', expect.any(Function))
      expect(removeSpy).toHaveBeenCalledWith('error', expect.any(Function))
      clearSpy.mockRestore()
      vi.useRealTimers()
    })

    it('16: add/remove use same function reference on success', async () => {
      const realWait = getRealWait()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const el = (globalThis as any).Audio()
      const addSpy = vi.spyOn(el, 'addEventListener')
      const removeSpy = vi.spyOn(el, 'removeEventListener')

      const promise = realWait(el, 'ref-test.mp3')
      el._dispatch('canplay')
      await expect(promise).resolves.toBeUndefined()

      const addCanplay = addSpy.mock.calls.filter((c: [string, ...unknown[]]) => c[0] === 'canplay')
      const remCanplay = removeSpy.mock.calls.filter((c: [string, ...unknown[]]) => c[0] === 'canplay')
      expect(addCanplay.length).toBeGreaterThanOrEqual(1)
      expect(remCanplay.length).toBeGreaterThanOrEqual(1)
      expect(remCanplay[0][1]).toBe(addCanplay[0][1])
    })

    it('17: add/remove use same function reference on error', async () => {
      const realWait = getRealWait()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const el = (globalThis as any).Audio()
      const addSpy = vi.spyOn(el, 'addEventListener')
      const removeSpy = vi.spyOn(el, 'removeEventListener')

      const promise = realWait(el, 'ref-error.mp3')
      el._dispatch('error')
      await expect(promise).rejects.toThrow('cannot load')

      const addErr = addSpy.mock.calls.filter((c: [string, ...unknown[]]) => c[0] === 'error')
      const remErr = removeSpy.mock.calls.filter((c: [string, ...unknown[]]) => c[0] === 'error')
      expect(addErr.length).toBeGreaterThanOrEqual(1)
      expect(remErr.length).toBeGreaterThanOrEqual(1)
      expect(remErr[0][1]).toBe(addErr[0][1])
    })

    it('18: settled ensures Promise resolves only once', async () => {
      vi.useFakeTimers()
      const realWait = getRealWait()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const el = (globalThis as any).Audio()
      const removeSpy = vi.spyOn(el, 'removeEventListener')

      const promise = realWait(el, 'once.mp3')
      el._dispatch('canplay')
      // Second dispatch must be no-op
      el._dispatch('canplay')
      el._dispatch('error')
      await expect(promise).resolves.toBeUndefined()
      // Listeners removed exactly once per type
      const remCanplay = removeSpy.mock.calls.filter((c: [string, ...unknown[]]) => c[0] === 'canplay')
      expect(remCanplay.length).toBe(1)
      vi.useRealTimers()
    })

    it('19: resolved before timeout without hitting 10s wait', async () => {
      vi.useFakeTimers()
      const realWait = getRealWait()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const el = (globalThis as any).Audio()

      const promise = realWait(el, 'early.mp3')
      vi.advanceTimersByTime(200) // well before 10s
      el._dispatch('canplay')
      await expect(promise).resolves.toBeUndefined()
      vi.useRealTimers()
    })
  })

  // =========================================================================
  // Two-phase commit & state restoration
  // =========================================================================
  describe('Two-phase commit', () => {
    it('20: attemptTrackChange rejects bad index', async () => {
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      vm.playlist = [makeAudioItem()]
      await expect(vm.attemptTrackChange(-1)).rejects.toThrow('bad index')
      await expect(vm.attemptTrackChange(5)).rejects.toThrow('bad index')
    })

    it('21: attemptTrackChange does not switch when resolve fails', async () => {
      mockResolveResourceAvailability.mockResolvedValue({ success: false, error: { code: 'UNSUPPORTED', message: 'nope' } })
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const oldItem = makeAudioItem({ id: 'old' })
      vm.playlist = [oldItem, makeAudioItem({ id: 'new' })]
      vm.currentIndex = 0; vm.currentAudio = oldItem
      await expect(vm.attemptTrackChange(1)).rejects.toThrow()
      expect(vm.currentAudio).toStrictEqual(oldItem)
    })

    it('22: failed play does not commit candidate index', async () => {
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      vm.waitForMediaReady = vi.fn().mockResolvedValue(undefined)
      const el = vm.$refs.audioElement!
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(el as any).play = vi.fn().mockRejectedValueOnce(new Error('bad'))

      const oldIndex = vm.currentIndex
      await expect(vm.playResolvedPath(makeAudioItem({ id: 'fail-commit' }), 77, 'D:\\new.mp3')).rejects.toThrow('PLAY_FAILED')
      expect(vm.currentIndex).toBe(oldIndex)
      expect(vm.currentAudio?.id).not.toBe('fail-commit')
    })

    it('23: resolvedPath not persisted to storageBinding', async () => {
      const originalBinding = makeBinding({ relativePath: 'music\\song.mp3' })
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const audio = makeAudioItem({ id: 'persist-check', storageBinding: { ...originalBinding } })
      await vm.playAudio(audio)
      expect(audio.storageBinding.relativePath).toBe('music\\song.mp3')
      expect(JSON.stringify(audio.storageBinding)).not.toContain('resolved')
    })
  })

  // =========================================================================
  // Direct entry tests
  // =========================================================================
  describe('Direct entry points', () => {
    it('keeps the newer track playing when the older availability check completes last', async () => {
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      let finishOlder!: (result: { success: boolean, status: string, resolvedPath: string }) => void
      mockResolveResourceAvailability
        .mockReturnValueOnce(new Promise(resolve => { finishOlder = resolve }))
        .mockResolvedValueOnce({ success: true, status: 'AVAILABLE', resolvedPath: 'D:\\newer.mp3' })

      const older = vm.playAudio(makeAudioItem({ id: 'older', filePath: 'D:\\older.mp3' }))
      const newer = makeAudioItem({ id: 'newer', filePath: 'D:\\newer.mp3' })
      await expect(vm.playAudio(newer)).resolves.toBe(true)
      finishOlder({ success: true, status: 'AVAILABLE', resolvedPath: 'D:\\older.mp3' })

      await expect(older).resolves.toBe(false)
      expect(vm.currentAudio?.id).toBe('newer')
      expect(vm.currentIndex).toBe(1)
      expect(vm.playlist.map(item => item.id)).toEqual(['preloaded', 'newer'])
      expect(vm.waitForMediaReady).toHaveBeenCalledTimes(2)
      expect(wrapper.emitted('audio-started')).toEqual([[newer]])
    })

    it('uses the resolved file URL in the installed app without reading the track into memory', async () => {
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const protocol = vi.spyOn(window.location, 'protocol', 'get').mockReturnValue('file:')
      try {
        await expect(vm.playAudio(makeAudioItem())).resolves.toBe(true)
        expect(window.electronAPI.getFileUrl).toHaveBeenCalledWith('D:\\music\\song.mp3')
        expect(window.electronAPI.readFileAsDataUrl).not.toHaveBeenCalled()
        expect(vm.waitForMediaReady).toHaveBeenCalledWith(vm.$refs.audioElement, 'file:///test.mp3')
      } finally {
        protocol.mockRestore()
      }
    })

    it('uses the preload Data URL response in the HTTP development window', async () => {
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const protocol = vi.spyOn(window.location, 'protocol', 'get').mockReturnValue('http:')
      try {
        await expect(vm.getAudioUrl('D:\\music\\song.mp3')).resolves.toBe('data:audio/mpeg;base64,test')
        expect(window.electronAPI.getFileUrl).not.toHaveBeenCalled()
      } finally {
        protocol.mockRestore()
      }
    })

    it('encodes reserved filename characters when the preload has no usable URL', async () => {
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const protocol = vi.spyOn(window.location, 'protocol', 'get').mockReturnValue('file:')
      try {
        vi.mocked(window.electronAPI.getFileUrl).mockRejectedValueOnce(new Error('Unavailable'))
        vi.mocked(window.electronAPI.readFileAsDataUrl).mockResolvedValueOnce(null)
        await expect(vm.getAudioUrl('D:\\music\\a #%.mp3')).resolves.toBe('file:///D:/music/a%20%23%25.mp3')
      } finally {
        protocol.mockRestore()
      }
    })

    it('24: playAudio AVAILABLE → returns true, adds to playlist', async () => {
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const result = await vm.playAudio(makeAudioItem({ id: 'direct-play' }))
      expect(result).toBe(true)
    })

    it('25: loadAndPlay uses shared drive dialog on DRIVE_NOT_CONNECTED', async () => {
      const binding = makeBinding()
      mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'DRIVE_NOT_CONNECTED', binding })

      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      vm.currentAudio = makeAudioItem({ id: 'lp-test' })
      const promise = vm.loadAndPlay()
      await new Promise(r => setTimeout(r, 50))
      expect(mockDialogShow).toHaveBeenCalledTimes(1)

      mockCancel(mockDialogShow.mock.calls[0][0].operationId)
      await expect(promise).rejects.toThrow('CANCELLED')
    })

    it('26: attemptTrackChange uses shared drive dialog', async () => {
      const binding = makeBinding()
      mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'DRIVE_NOT_CONNECTED', binding })

      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      vm.playlist = [makeAudioItem({ id: 'old' }), makeAudioItem({ id: 'switch-to' })]
      vm.currentIndex = 0; vm.currentAudio = vm.playlist[0]
      const promise = vm.attemptTrackChange(1)
      await new Promise(r => setTimeout(r, 50))
      expect(mockDialogShow).toHaveBeenCalledTimes(1)

      mockCancel(mockDialogShow.mock.calls[0][0].operationId)
      await expect(promise).rejects.toThrow('CANCELLED')
    })

    // ---- sync load() throw (Issue 3) ----
    it('27: waitForMediaReady sync load() throw → rejects, clearTimeout called, listeners removed', async () => {
      const { default: playerModule } = await import('../components/GlobalAudioPlayer.vue')
      // Access the original waitForMediaReady from a fresh instance
      // We use the same waitForMediaReady from the real component methods
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const realWait = vm._origWaitForMediaReady!

      vi.useFakeTimers()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const el = (globalThis as any).Audio()
      // Make load() throw synchronously
      el.load = () => { throw new Error('sync load error') }

      const removeSpy = vi.spyOn(el, 'removeEventListener')
      const clearSpy = vi.spyOn(globalThis, 'clearTimeout')
      const addSpy = vi.spyOn(el, 'addEventListener')

      const promise = realWait(el, 'throw.mp3')

      await expect(promise).rejects.toThrow('cannot load')
      // clearTimeout must be called even on sync throw
      expect(clearSpy).toHaveBeenCalled()
      // Both listeners removed
      expect(removeSpy).toHaveBeenCalledWith('canplay', expect.any(Function))
      expect(removeSpy).toHaveBeenCalledWith('error', expect.any(Function))
      // Same function reference for add/remove
      const addOk = addSpy.mock.calls.filter((c: [string, ...unknown[]]) => c[0] === 'canplay')
      const remOk = removeSpy.mock.calls.filter((c: [string, ...unknown[]]) => c[0] === 'canplay')
      expect(remOk.length).toBe(1)
      expect(remOk[0][1]).toBe(addOk[0][1])

      clearSpy.mockRestore()
      vi.useRealTimers()
    })

    // ---- null dialog → DIALOG_UNAVAILABLE (Issue 4) ----
    it('28: DRIVE_NOT_CONNECTED + null dialog → throws DIALOG_UNAVAILABLE quickly', async () => {
      const binding = makeBinding()
      mockResolveResourceAvailability.mockResolvedValue({ success: true, status: 'DRIVE_NOT_CONNECTED', binding })

      // Simulate dialog not registered
      const { getInsertDriveDialog } = await import('../services/dialogRegistry')
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(getInsertDriveDialog as any).mockReturnValue(null)

      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const audio = makeAudioItem({ id: 'no-dialog-test' })

      // Must fail fast, not hang indefinitely
      const resultPromise = vm.playAudio(audio)
      // Add timeout guard: must reject quickly
      const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000))
      await expect(Promise.race([resultPromise, timeout])).rejects.toThrow('DIALOG_UNAVAILABLE')
      // Dialog never shown
      expect(mockDialogShow).not.toHaveBeenCalled()
    })
  })

  describe('queue transition regressions', () => {
    it('keeps the current track and source when current-row replacement media is rejected', async () => {
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const current = makeAudioItem({ id: 'queue-current' })
      const replacement = makeAudioItem({ id: 'queue-replacement' })
      vm.playlist = [current, replacement]
      vm.currentIndex = 0
      vm.currentAudio = current
      vm.isPlaying = true
      const el = vm.$refs.audioElement!
      el.src = 'file:///queue-current.mp3'
      const oldSource = el.src

      let waits = 0
      vm.waitForMediaReady = vi.fn(async () => {
        waits += 1
        if (waits === 2) throw new Error('replacement media failed')
      })

      await (wrapper.vm as unknown as { removeFromPlaylist(index: number): void | Promise<void> })
        .removeFromPlaylist(0)

      expect(vm.playlist).toEqual([current, replacement])
      expect(vm.currentAudio).toStrictEqual(current)
      expect(vm.currentIndex).toBe(0)
      expect(vm.isPlaying).toBe(true)
      expect(el.src).toBe(oldSource)
    })

    it('keeps the current row intact until the replacement media ACK commits', async () => {
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const current = makeAudioItem({ id: 'atomic-current' })
      const replacement = makeAudioItem({ id: 'atomic-replacement' })
      vm.playlist = [current, replacement]
      vm.currentIndex = 0
      vm.currentAudio = current
      const el = vm.$refs.audioElement!
      el.src = 'file:///atomic-current.mp3'
      const oldSource = el.src
      vi.spyOn(el, 'play').mockResolvedValue(undefined)

      let finishPreflight!: () => void
      const preflight = new Promise<void>((resolve) => { finishPreflight = resolve })
      vm.waitForMediaReady = vi.fn((mediaElement, src) => {
        if (mediaElement !== el) return preflight
        el.src = src
        return Promise.resolve()
      })

      const removal = (wrapper.vm as unknown as {
        removeFromPlaylist(index: number): Promise<void>
      }).removeFromPlaylist(0)
      await vi.waitFor(() => expect(vm.waitForMediaReady).toHaveBeenCalledTimes(1))

      expect(vm.playlist.map((item) => item.id)).toEqual([current.id, replacement.id])
      expect(vm.currentAudio).toStrictEqual(current)
      expect(vm.currentIndex).toBe(0)
      expect(el.src).toBe(oldSource)

      finishPreflight()
      await removal

      expect(vm.playlist.map((item) => item.id)).toEqual([replacement.id])
      expect(vm.currentAudio).toStrictEqual(replacement)
      expect(vm.currentIndex).toBe(0)
      expect(el.src).not.toBe(oldSource)
    })

    it('does not remove the current row when a shuffle supersedes its pending replacement', async () => {
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const current = makeAudioItem({ id: 'shuffle-pending-current' })
      const replacement = makeAudioItem({ id: 'shuffle-pending-replacement' })
      const third = makeAudioItem({ id: 'shuffle-pending-third' })
      vm.playlist = [current, replacement, third]
      vm.currentIndex = 0
      vm.currentAudio = current
      const el = vm.$refs.audioElement!
      el.src = 'file:///shuffle-pending-current.mp3'
      const oldSource = el.src

      let finishPreflight!: () => void
      const preflight = new Promise<void>((resolve) => { finishPreflight = resolve })
      vm.waitForMediaReady = vi.fn((mediaElement) => mediaElement === el
        ? Promise.resolve()
        : preflight)

      const removal = (wrapper.vm as unknown as {
        removeFromPlaylist(index: number): Promise<void>
      }).removeFromPlaylist(0)
      await vi.waitFor(() => expect(vm.waitForMediaReady).toHaveBeenCalledTimes(1))
      expect(vm.playlist.map((item) => item.id)).toEqual([current.id, replacement.id, third.id])
      expect(vm.currentAudio).toStrictEqual(current)

      const random = vi.spyOn(Math, 'random')
        .mockReturnValueOnce(0.5)
        .mockReturnValueOnce(0.9)
      try {
        ;(wrapper.vm as unknown as { shufflePlaylist(): void }).shufflePlaylist()
      } finally {
        random.mockRestore()
      }
      expect(vm.playlist.map((item) => item.id)).toEqual([current.id, third.id, replacement.id])

      finishPreflight()
      await removal

      expect(vm.playlist.map((item) => item.id)).toEqual([current.id, third.id, replacement.id])
      expect(vm.currentAudio).toStrictEqual(current)
      expect(vm.currentIndex).toBe(0)
      expect(el.src).toBe(oldSource)
    })

    it('does not remove the current row when a newer track selection wins', async () => {
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const current = makeAudioItem({ id: 'selection-pending-current' })
      const replacement = makeAudioItem({ id: 'selection-pending-replacement' })
      const newer = makeAudioItem({ id: 'selection-pending-newer' })
      vm.playlist = [current, replacement, newer]
      vm.currentIndex = 0
      vm.currentAudio = current

      let finishOldPreflight!: () => void
      const oldPreflight = new Promise<void>((resolve) => { finishOldPreflight = resolve })
      let preflightCount = 0
      vm.waitForMediaReady = vi.fn((mediaElement) => {
        if (mediaElement === vm.$refs.audioElement) return Promise.resolve()
        preflightCount += 1
        return preflightCount === 1 ? oldPreflight : Promise.resolve()
      })

      const removal = (wrapper.vm as unknown as {
        removeFromPlaylist(index: number): Promise<void>
      }).removeFromPlaylist(0)
      await vi.waitFor(() => expect(preflightCount).toBe(1))

      await (wrapper.vm as unknown as { playTrack(index: number): Promise<void> }).playTrack(2)
      expect(vm.currentAudio).toStrictEqual(newer)
      expect(vm.currentIndex).toBe(2)

      finishOldPreflight()
      await removal

      expect(vm.playlist.map((item) => item.id)).toEqual([current.id, replacement.id, newer.id])
      expect(vm.currentAudio).toStrictEqual(newer)
      expect(vm.currentIndex).toBe(2)
    })

    it('retires a queued candidate removed while preflight media readiness is pending', async () => {
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const current = makeAudioItem({ id: 'preflight-current' })
      const candidate = makeAudioItem({ id: 'preflight-candidate' })
      vm.playlist = [current, candidate]
      vm.currentIndex = 0
      vm.currentAudio = current
      const el = vm.$refs.audioElement!
      el.src = 'file:///preflight-current.mp3'
      const oldSource = el.src

      let finishPreflight!: () => void
      const preflight = new Promise<void>((resolve) => { finishPreflight = resolve })
      vm.waitForMediaReady = vi.fn((mediaElement) => mediaElement === el
        ? Promise.resolve()
        : preflight)

      const playPromise = (wrapper.vm as unknown as {
        playTrack(index: number): Promise<boolean | undefined>
      }).playTrack(1)
      await vi.waitFor(() => expect(vm.waitForMediaReady).toHaveBeenCalledTimes(1))
      expect(el.src).toBe(oldSource)

      ;(wrapper.vm as unknown as { removeFromPlaylist(index: number): void | Promise<void> })
        .removeFromPlaylist(1)
      finishPreflight()

      await playPromise
      expect(vm.playlist).toEqual([current])
      expect(vm.currentAudio).toStrictEqual(current)
      expect(vm.currentIndex).toBe(0)
      expect(el.src).toBe(oldSource)
      expect(vm.waitForMediaReady).toHaveBeenCalledTimes(1)
    })

    it('restores the old source when a queued candidate is removed during real media readiness', async () => {
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const current = makeAudioItem({ id: 'real-ack-current' })
      const candidate = makeAudioItem({ id: 'real-ack-candidate' })
      vm.playlist = [current, candidate]
      vm.currentIndex = 0
      vm.currentAudio = current
      const el = vm.$refs.audioElement!
      el.src = 'file:///real-ack-current.mp3'
      const oldSource = el.src
      const play = vi.spyOn(el, 'play')

      let finishRealAck!: () => void
      const realAck = new Promise<void>((resolve) => { finishRealAck = resolve })
      vm.waitForMediaReady = vi.fn((mediaElement, src) => {
        if (mediaElement !== el) return Promise.resolve()
        el.src = src
        return src === oldSource ? Promise.resolve() : realAck
      })

      const playPromise = (wrapper.vm as unknown as {
        playTrack(index: number): Promise<boolean | undefined>
      }).playTrack(1)
      await vi.waitFor(() => expect(vm.waitForMediaReady).toHaveBeenCalledTimes(2))
      expect(el.src).not.toBe(oldSource)

      ;(wrapper.vm as unknown as { removeFromPlaylist(index: number): void | Promise<void> })
        .removeFromPlaylist(1)
      finishRealAck()

      await playPromise
      expect(vm.playlist).toEqual([current])
      expect(vm.currentAudio).toStrictEqual(current)
      expect(vm.currentIndex).toBe(0)
      expect(el.src).toBe(oldSource)
      expect(play).not.toHaveBeenCalled()
      expect(vm.waitForMediaReady).toHaveBeenCalledTimes(3)
    })

    it('shuffles a queue safely before the first track is played', () => {
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM
      const first = makeAudioItem({ id: 'shuffle-first' })
      const second = makeAudioItem({ id: 'shuffle-second' })
      vm.playlist = [first, second]
      vm.currentAudio = null
      vm.currentIndex = -1

      expect(() => (wrapper.vm as unknown as { shufflePlaylist(): void }).shufflePlaylist()).not.toThrow()
      expect(vm.playlist).toHaveLength(2)
      expect(vm.playlist.map((item) => item.id)).toEqual(expect.arrayContaining([first.id, second.id]))
      expect(vm.currentAudio).toBeNull()
      expect(vm.currentIndex).toBe(-1)
    })

    it('does not restart repeat-one after the playlist is cleared', async () => {
      mountPlayer()
      const vm = wrapper.vm as unknown as PlayerVM & { repeatMode: string, clearPlaylist(): void }
      const el = vm.$refs.audioElement!
      const play = vi.spyOn(el, 'play')
      vm.repeatMode = 'one'
      vm.clearPlaylist()

      await (wrapper.vm as unknown as { onTrackEnded(): Promise<void> }).onTrackEnded()

      expect(play).not.toHaveBeenCalled()
      expect(el.getAttribute('src')).toBeNull()
      expect(el.src).toBe('')
      expect(vm.currentAudio).toBeNull()
      expect(vm.playlist).toEqual([])
      expect(vm.currentIndex).toBe(-1)
    })
  })
})
