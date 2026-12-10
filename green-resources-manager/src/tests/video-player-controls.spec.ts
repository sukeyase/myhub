// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'

const html = readFileSync('public/html/video-player.html', 'utf8')
const script = html.match(/<script>([\s\S]*?)<\/script>/i)![1]!

async function settle() {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

async function fixture(api: Record<string, unknown> = {}) {
  vi.useFakeTimers()
  document.body.innerHTML = html.match(/<body>([\s\S]*?)  <script>/i)![1]!
  const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T
  const video = get<HTMLVideoElement>('player')
  const stage = get('video-stage')
  let paused = true
  const emit = (name: string) => video.dispatchEvent(new Event(name))
  Object.defineProperties(video, {
    duration: { value: 120 },
    paused: { get: () => paused },
    play: { value: vi.fn(async () => { paused = false; emit('playing') }) },
    pause: { value: vi.fn(() => { paused = true; emit('pause') }) },
    buffered: { value: { length: 2, start: (i: number) => i * 60, end: (i: number) => i * 60 + 30 } },
  })
  const fullscreen = vi.fn(async () => {})
  Object.defineProperty(stage, 'requestFullscreen', { value: fullscreen })
  const close = vi.fn(async () => {})
  let onClose!: () => Promise<void>
  const windowListeners = new AbortController()
  const fixtureWindow = {
    location: { search: '?path=C%3A%5CVideos%5Cmovie.mp4' },
    electronAPI: {
      onVideoPlaybackCloseRequested(callback: () => Promise<void>) { onClose = callback },
      videoPlaybackCloseReady: close,
      ...api,
    },
    addEventListener(type: string, listener: EventListener) {
      window.addEventListener(type, listener, { signal: windowListeners.signal })
    },
    setTimeout,
    clearTimeout,
  }
  const documentListeners = new AbortController()
  const fixtureDocument = new Proxy(document, {
    get(target, key) {
      if (key === 'addEventListener') {
        return (type: string, listener: EventListener) => document.addEventListener(type, listener, { signal: documentListeners.signal })
      }
      const value = Reflect.get(target, key)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  cleanups.push(() => { windowListeners.abort(); documentListeners.abort() })
  new Function('window', 'document', script)(fixtureWindow, fixtureDocument)
  emit('loadedmetadata')
  await settle()
  const key = (type: string, code: string) => stage.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }))
  return { get, video, stage, emit, key, fullscreen, onClose: () => onClose(), close }
}

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
  vi.useRealTimers()
})

describe('standalone video HUD renderer', () => {
  it('wakes controls, holds 2× temporarily, and cancels without seeking on blur', async () => {
    const { video, stage, key, get } = await fixture()
    expect(get('playback-controls').hidden).toBe(false)
    expect(video.controls).toBe(false)
    expect(get('buffered').children).toHaveLength(2)
    await video.play()
    vi.advanceTimersByTime(2499)
    expect(stage.dataset.idle).toBe('false')
    vi.advanceTimersByTime(1)
    expect(stage.dataset.idle).toBe('true')
    video.playbackRate = 1.25
    key('keydown', 'ArrowRight')
    expect(stage.dataset.idle).toBe('false')
    vi.advanceTimersByTime(350)
    expect(video.playbackRate).toBe(2)
    key('keyup', 'ArrowRight')
    expect(video.playbackRate).toBe(1.25)
    expect(video.currentTime).toBe(0)
    key('keydown', 'ArrowRight')
    key('keyup', 'ArrowRight')
    expect(video.currentTime).toBe(10)
    key('keydown', 'ArrowRight')
    vi.advanceTimersByTime(350)
    window.dispatchEvent(new Event('blur'))
    expect(video.playbackRate).toBe(1.25)
    key('keyup', 'ArrowRight')
    expect(video.currentTime).toBe(10)
    get('settings-toggle').click()
    vi.advanceTimersByTime(3000)
    expect(stage.dataset.idle).toBe('false')
  })

  it('cancels the first stage click when a double-click requests fullscreen and loops A–B', async () => {
    const { video, stage, fullscreen, get, emit } = await fixture()
    stage.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true }))
    stage.dispatchEvent(new MouseEvent('click', { detail: 2, bubbles: true }))
    stage.dispatchEvent(new MouseEvent('dblclick', { detail: 2, bubbles: true }))
    vi.advanceTimersByTime(400)
    expect(fullscreen).toHaveBeenCalledOnce()
    expect(video.play).not.toHaveBeenCalled()
    video.currentTime = 20
    get('loop').click()
    video.currentTime = 28
    get('loop').click()
    expect(get('loop').getAttribute('aria-pressed')).toBe('true')
    video.currentTime = 30
    emit('timeupdate')
    expect(video.currentTime).toBe(20)
  })

  it('renders subtitles as literal text and applies toggle, manual selection and size', async () => {
    const cue = '<img src=x onerror=alert(1)>'
    const loadVideoSubtitles = vi.fn(async () => ({ ok: true, tracks: [{ label: 'Auto', cues: [{ start: 0, end: 4, text: cue }] }] }))
    const pickVideoSubtitles = vi.fn(async () => ({ ok: true, tracks: [{ label: 'Manual', cues: [{ start: 0, end: 4, text: 'manual cue' }] }] }))
    const { get, video, emit } = await fixture({ loadVideoSubtitles, pickVideoSubtitles })
    const layer = get('subtitle-layer')
    expect(layer.textContent).toBe(cue)
    expect(layer.children).toHaveLength(0)
    get('subtitles-toggle').click()
    expect(layer.hidden).toBe(true)
    get('subtitle-pick').click()
    await settle()
    expect(layer.textContent).toBe('manual cue')
    const size = get<HTMLSelectElement>('subtitle-size')
    size.value = '32'
    size.dispatchEvent(new Event('change'))
    expect(layer.style.fontSize).toBe('32px')
    video.currentTime = 5
    emit('timeupdate')
    expect(layer.textContent).toBe('')
  })

  it('sends a final opaque switch sample and leaves existing playback available on failure', async () => {
    const readPlayback = vi.fn(async () => ({ ok: true, progress: null }))
    const beginPlayback = vi.fn(async () => ({ ok: true, lease: 'existing-lease' }))
    const switchVideoEpisode = vi.fn()
      .mockResolvedValueOnce({ ok: false, code: 'UNAVAILABLE' })
      .mockResolvedValueOnce({ ok: true, activeId: 'second', label: 'Second', mediaUrl: 'file:///C:/Videos/next.mp4' })
    const listVideoEpisodes = vi.fn(async () => ({
      ok: true, activeId: 'first', entries: [{ id: 'first', label: 'First' }, { id: 'second', label: 'Second' }],
    }))
    const { video, get, emit } = await fixture({ readPlayback, beginPlayback, switchVideoEpisode, listVideoEpisodes })
    await video.play()
    await settle()
    video.currentTime = 25
    get('episode-next').click()
    await settle()
    expect(switchVideoEpisode).toHaveBeenNthCalledWith(1, 'second', {
      lease: 'existing-lease', sequence: 1, positionMs: 25_000, durationMs: 120_000, completed: false,
    })
    expect(video.src).toContain('movie.mp4')
    expect(video.paused).toBe(false)
    expect(get('playback-status').textContent).toContain('未能切换')
    get('episode-next').click()
    await settle()
    expect(switchVideoEpisode).toHaveBeenNthCalledWith(2, 'second', {
      lease: 'existing-lease', sequence: 2, positionMs: 25_000, durationMs: 120_000, completed: false,
    })
    expect(video.src).toContain('next.mp4')
    expect(get('video-title').textContent).toBe('Second')
    expect(beginPlayback).toHaveBeenCalledOnce()
    emit('loadedmetadata')
    await settle()
    expect(readPlayback).toHaveBeenCalledTimes(2)
    expect(beginPlayback).toHaveBeenCalledTimes(2)
  })

  it('acknowledges close during auto-advance without waiting for the renderer to rebind', async () => {
    const closePlayback = vi.fn(async () => ({ ok: true }))
    const beginPlayback = vi.fn(async () => ({ ok: true, lease: 'finished-lease' }))
    let resolveSwitch!: (value: unknown) => void
    const switchVideoEpisode = vi.fn(() => new Promise(resolve => { resolveSwitch = resolve }))
    const listVideoEpisodes = vi.fn(async () => ({
      ok: true, activeId: 'first', entries: [{ id: 'first', label: 'First' }, { id: 'second', label: 'Second' }],
    }))
    const { video, emit, close, onClose, get } = await fixture({ closePlayback, beginPlayback, switchVideoEpisode, listVideoEpisodes })
    const autoplay = get<HTMLInputElement>('episode-autoplay')
    expect(autoplay.checked).toBe(false)
    autoplay.checked = true
    await video.play()
    await settle()
    video.currentTime = 120
    emit('ended')
    await settle()
    expect(switchVideoEpisode).toHaveBeenCalledExactlyOnceWith('second', {
      lease: 'finished-lease', sequence: 1, positionMs: 0, durationMs: 120_000, completed: true,
    })
    const closing = onClose()
    await settle()
    expect(close).toHaveBeenCalledOnce()
    expect(closePlayback).toHaveBeenCalledExactlyOnceWith({
      lease: 'finished-lease',
      finalSample: { lease: 'finished-lease', sequence: 2, positionMs: 0, durationMs: 120_000, completed: true },
    })
    resolveSwitch({ ok: true, activeId: 'second', label: 'Second', mediaUrl: 'file:///C:/Videos/next.mp4' })
    await closing
    expect(close).toHaveBeenCalledOnce()
    expect(video.src).toContain('movie.mp4')
  })
})
