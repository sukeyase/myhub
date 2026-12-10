// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'

type Listener = (event: Record<string, unknown>) => void
type CloseRequest = () => void | Promise<void>

class FakeElement {
  hidden = false
  disabled = false
  textContent = ''
  title = ''
  listeners = new Map<string, Listener[]>()

  addEventListener(name: string, listener: Listener) {
    const entries = this.listeners.get(name) ?? []
    entries.push(listener)
    this.listeners.set(name, entries)
  }

  dispatch(name: string, event: Record<string, unknown> = {}) {
    for (const listener of this.listeners.get(name) ?? []) listener({ type: name, target: this, ...event })
  }

  closest() { return null }
}

class FakeVideo extends FakeElement {
  controls = true
  currentTime = 0
  duration = 120
  videoWidth = 1920
  videoHeight = 1080
  paused = true
  error: { code: number } | null = null
  src = ''

  play() { this.paused = false; this.dispatch('play'); return Promise.resolve() }
  pause() { this.paused = true; this.dispatch('pause') }
}

const pagePath = join(process.cwd(), 'public/html/video-player.html')
const html = readFileSync(pagePath, 'utf8')
const script = html.match(/<script>([\s\S]*?)<\/script>/i)?.[1]
if (!script) throw new Error('video-player inline script is missing')

function createPlayer(
  readPlayback?: () => Promise<unknown>,
  beginPlayback?: () => Promise<unknown>,
  updatePlayback = vi.fn(async (..._args: unknown[]) => ({ ok: true })),
) {
  const video = new FakeVideo()
  const elements = new Map<string, FakeElement>([
    ['#player', video],
    ['#video-title', new FakeElement()],
    ['#video-details', new FakeElement()],
    ['#playback-status', new FakeElement()],
    ['#playback-failure', new FakeElement()],
    ['#failure-message', new FakeElement()],
    ['#open-system', new FakeElement()],
    ['#close-player', new FakeElement()],
  ])
  const windowListeners = new Map<string, Listener[]>()
  const documentListeners = new Map<string, Listener[]>()
  const closePlayback = vi.fn(async () => ({ ok: true }))
  const videoPlaybackCloseReady = vi.fn(async () => ({ ok: true }))
  let closeRequest: CloseRequest | null = null
  const onVideoPlaybackCloseRequested = vi.fn((callback: CloseRequest) => {
    closeRequest = callback
    return vi.fn()
  })
  const electronAPI = {
    ...(readPlayback ? { readPlayback } : {}),
    ...(beginPlayback ? { beginPlayback } : {}),
    onVideoPlaybackCloseRequested,
    videoPlaybackCloseReady,
    updatePlayback,
    closePlayback,
  }
  const window = {
    location: { search: `?path=${encodeURIComponent('C:\\Videos\\movie.mp4')}` },
    electronAPI,
    addEventListener(name: string, listener: Listener) {
      const entries = windowListeners.get(name) ?? []
      entries.push(listener)
      windowListeners.set(name, entries)
    },
    close: vi.fn(),
    setTimeout,
    clearTimeout,
  }
  const document = {
    title: '',
    documentElement: { dataset: {} },
    fullscreenElement: null,
    querySelector(selector: string) { return elements.get(selector) },
    addEventListener(name: string, listener: Listener) {
      const entries = documentListeners.get(name) ?? []
      entries.push(listener)
      documentListeners.set(name, entries)
    },
    exitFullscreen: vi.fn(async () => undefined),
  }

  runInNewContext(script, {
    window,
    document,
    URL,
    URLSearchParams,
    Set,
    Number,
    Math,
    Date,
    Promise,
    Symbol,
    encodeURIComponent,
    Element: FakeElement,
  })

  return {
    video,
    window,
    windowListeners,
    updatePlayback,
    closePlayback,
    onVideoPlaybackCloseRequested,
    videoPlaybackCloseReady,
    documentListeners,
    requestClose: async () => { await closeRequest?.() },
  }
}

async function flushMicrotasks() {
  for (let i = 0; i < 12; i += 1) await Promise.resolve()
}

function progress(positionMs: number, completed = false) {
  return { positionMs, durationMs: 120_000, completed, updatedAtMs: 1 }
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('standalone video playback progress renderer', () => {
  it('reads and applies progress before controls, then leases only after native playback starts', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-25T00:00:00.000Z'))
    const readPlayback = vi.fn(async () => ({ ok: true, progress: progress(35_000) }))
    const beginPlayback = vi.fn(async () => ({ ok: true, lease: 'video-lease', progress: null }))
    const player = createPlayer(readPlayback, beginPlayback)

    expect(player.video.hidden).toBe(false)
    expect(player.video.controls).toBe(false)
    expect(player.video.src).toContain('file:///C:/Videos/movie.mp4')
    player.video.dispatch('loadedmetadata')
    await flushMicrotasks()

    expect(readPlayback).toHaveBeenCalledExactlyOnceWith()
    expect(beginPlayback).not.toHaveBeenCalled()
    expect(player.updatePlayback).not.toHaveBeenCalled()
    expect(player.video.currentTime).toBe(35)
    expect(player.video.controls).toBe(true)

    player.video.paused = false
    player.video.dispatch('playing')
    await flushMicrotasks()
    expect(beginPlayback).toHaveBeenCalledExactlyOnceWith()
    expect(player.updatePlayback).not.toHaveBeenCalled()

    player.video.currentTime = 40
    player.video.dispatch('timeupdate')
    expect(player.updatePlayback).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(10_001)
    player.video.dispatch('timeupdate')
    await flushMicrotasks()
    expect(player.updatePlayback).toHaveBeenCalledExactlyOnceWith({
      lease: 'video-lease', sequence: 1, positionMs: 40_000, durationMs: 120_000, completed: false,
    })

    player.video.currentTime = 55
    player.video.dispatch('seeked')
    await flushMicrotasks()
    expect(player.updatePlayback).toHaveBeenLastCalledWith({
      lease: 'video-lease', sequence: 2, positionMs: 55_000, durationMs: 120_000, completed: false,
    })

    player.video.currentTime = 120
    player.video.dispatch('ended')
    await flushMicrotasks()
    expect(player.video.currentTime).toBe(0)
    expect(player.closePlayback).toHaveBeenCalledExactlyOnceWith({
      lease: 'video-lease',
      finalSample: { lease: 'video-lease', sequence: 3, positionMs: 0, durationMs: 120_000, completed: true },
    })
  })

  it('accepts an incomplete cursor at the end of the playable duration', async () => {
    const readPlayback = vi.fn(async () => ({ ok: true, progress: progress(120_000) }))
    const beginPlayback = vi.fn(async () => ({ ok: true, lease: 'end-cursor-video', progress: null }))
    const player = createPlayer(readPlayback, beginPlayback)
    player.video.dispatch('loadedmetadata')
    await flushMicrotasks()

    expect(player.video.currentTime).toBe(120)
    expect(beginPlayback).not.toHaveBeenCalled()
    expect(player.updatePlayback).not.toHaveBeenCalled()
  })

  it('keeps native playback available if optional progress read fails', async () => {
    const readPlayback = vi.fn(async () => { throw new Error('progress unavailable') })
    const beginPlayback = vi.fn(async () => ({ ok: true, lease: 'fallback-video', progress: null }))
    const player = createPlayer(readPlayback, beginPlayback)
    player.video.dispatch('loadedmetadata')
    await flushMicrotasks()

    expect(player.video.controls).toBe(true)
    expect(player.video.currentTime).toBe(0)
    expect(beginPlayback).not.toHaveBeenCalled()
    expect(player.updatePlayback).not.toHaveBeenCalled()
    expect(player.closePlayback).not.toHaveBeenCalled()
  })

  it('does not lease or publish metadata-only playback and still acknowledges close', async () => {
    const readPlayback = vi.fn(async () => ({ ok: true, progress: progress(118_000, true) }))
    const beginPlayback = vi.fn(async () => ({ ok: true, lease: 'never-played-video', progress: null }))
    const player = createPlayer(readPlayback, beginPlayback)
    player.video.dispatch('loadedmetadata')
    await flushMicrotasks()
    expect(player.video.currentTime).toBe(0)

    await player.requestClose()
    expect(beginPlayback).not.toHaveBeenCalled()
    expect(player.updatePlayback).not.toHaveBeenCalled()
    expect(player.closePlayback).not.toHaveBeenCalled()
    expect(player.videoPlaybackCloseReady).toHaveBeenCalledExactlyOnceWith()
  })

  it('clears completed state only on real playback and commits the final sample before close ack', async () => {
    const readPlayback = vi.fn(async () => ({ ok: true, progress: progress(118_000, true) }))
    const beginPlayback = vi.fn(async () => ({ ok: true, lease: 'restarted-video', progress: null }))
    const player = createPlayer(readPlayback, beginPlayback)
    player.video.dispatch('loadedmetadata')
    await flushMicrotasks()
    expect(player.video.currentTime).toBe(0)

    player.video.paused = false
    player.video.dispatch('playing')
    await flushMicrotasks()
    expect(beginPlayback).toHaveBeenCalledExactlyOnceWith()
    expect(player.updatePlayback).toHaveBeenCalledExactlyOnceWith({
      lease: 'restarted-video', sequence: 1, positionMs: 0, durationMs: 120_000, completed: false,
    })

    player.video.currentTime = 12
    await player.requestClose()
    expect(player.closePlayback).toHaveBeenCalledExactlyOnceWith({
      lease: 'restarted-video',
      finalSample: { lease: 'restarted-video', sequence: 2, positionMs: 12_000, durationMs: 120_000, completed: false },
    })
    expect(player.videoPlaybackCloseReady).toHaveBeenCalledExactlyOnceWith()
  })

  it('sends only the lease when decoding resets before it has a checkpoint', async () => {
    const player = createPlayer(undefined, async () => ({ ok: true, lease: 'no-sample' }))
    player.video.dispatch('loadedmetadata')
    await flushMicrotasks()
    player.video.dispatch('playing')
    await flushMicrotasks()
    player.video.duration = NaN
    player.video.error = { code: 3 }
    player.video.dispatch('error')
    await flushMicrotasks()
    expect(player.closePlayback).toHaveBeenCalledExactlyOnceWith({ lease: 'no-sample' })
  })

  it('does not replace a valid checkpoint with zero after a video decoder reset', async () => {
    const readPlayback = vi.fn(async () => ({ ok: true, progress: progress(35_000) }))
    const beginPlayback = vi.fn(async () => ({ ok: true, lease: 'decoder-reset-video', progress: null }))
    const player = createPlayer(readPlayback, beginPlayback)
    player.video.dispatch('loadedmetadata')
    await flushMicrotasks()
    player.video.paused = false
    player.video.dispatch('playing')
    await flushMicrotasks()

    player.video.currentTime = 55
    player.video.dispatch('seeked')
    await flushMicrotasks()
    expect(player.updatePlayback).toHaveBeenCalledExactlyOnceWith({
      lease: 'decoder-reset-video', sequence: 1, positionMs: 55_000, durationMs: 120_000, completed: false,
    })

    player.video.currentTime = 0
    player.video.error = { code: 3 }
    player.video.dispatch('error')
    await flushMicrotasks()
    expect(player.updatePlayback).toHaveBeenCalledExactlyOnceWith({
      lease: 'decoder-reset-video', sequence: 1, positionMs: 55_000, durationMs: 120_000, completed: false,
    })
    expect(player.closePlayback).toHaveBeenCalledExactlyOnceWith({
      lease: 'decoder-reset-video',
      finalSample: { lease: 'decoder-reset-video', sequence: 2, positionMs: 55_000, durationMs: 120_000, completed: false },
    })
  })

  it('commits the latest unsampled position despite a stalled earlier update', async () => {
    let releaseFirst!: () => void
    const updatePlayback = vi.fn((input: unknown) => {
      if (updatePlayback.mock.calls.length === 1) return new Promise<{ ok: true }>(resolve => { releaseFirst = () => resolve({ ok: true }) })
      return Promise.resolve({ ok: true })
    })
    const readPlayback = vi.fn(async () => ({ ok: true, progress: progress(35_000) }))
    const beginPlayback = vi.fn(async () => ({ ok: true, lease: 'drain-video', progress: null }))
    const player = createPlayer(readPlayback, beginPlayback, updatePlayback)
    player.video.dispatch('loadedmetadata')
    await flushMicrotasks()
    player.video.paused = false
    player.video.dispatch('playing')
    await flushMicrotasks()

    player.video.currentTime = 35
    player.video.dispatch('pause')
    await flushMicrotasks()
    expect(updatePlayback).toHaveBeenCalledExactlyOnceWith({
      lease: 'drain-video', sequence: 1, positionMs: 35_000, durationMs: 120_000, completed: false,
    })

    player.video.currentTime = 55
    player.video.dispatch('seeked')
    await flushMicrotasks()
    expect(updatePlayback).toHaveBeenCalledTimes(1)

    player.video.currentTime = 56.5
    await player.requestClose()
    expect(player.closePlayback).toHaveBeenCalledExactlyOnceWith({
      lease: 'drain-video',
      finalSample: { lease: 'drain-video', sequence: 3, positionMs: 56_500, durationMs: 120_000, completed: false },
    })
    expect(player.videoPlaybackCloseReady).toHaveBeenCalledExactlyOnceWith()

    releaseFirst()
    await flushMicrotasks()
    expect(updatePlayback).toHaveBeenCalledTimes(1)
  })

  it.each([[117.599, false], [117.6, true]])('computes completion at the 98%% boundary (%s seconds)', async (position, completed) => {
    const player = createPlayer(undefined, async () => ({ ok: true, lease: 'threshold' }))
    player.video.dispatch('loadedmetadata')
    await flushMicrotasks()
    player.video.dispatch('playing')
    await flushMicrotasks()
    player.video.currentTime = position
    player.video.dispatch('seeked')
    await flushMicrotasks()
    expect(player.updatePlayback).toHaveBeenLastCalledWith(expect.objectContaining({
      positionMs: Math.round(position * 1000), completed: false,
    }))
    await player.requestClose()
    expect(player.closePlayback).toHaveBeenCalledExactlyOnceWith({
      lease: 'threshold',
      finalSample: { lease: 'threshold', sequence: 2, positionMs: completed ? 0 : Math.round(position * 1000), durationMs: 120_000, completed },
    })
  })
})
