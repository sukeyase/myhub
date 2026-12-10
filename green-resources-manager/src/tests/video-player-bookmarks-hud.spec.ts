// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'

const html = readFileSync('public/html/video-player.html', 'utf8')
const markup = html.match(/<body>([\s\S]*?)  <script>/i)![1]!
const script = html.match(/<script>([\s\S]*?)<\/script>/i)![1]!
const cleanups: (() => void)[] = []
const settle = async () => { for (let turn = 0; turn < 20; turn++) await Promise.resolve() }
const preferenceKey = 'myhub.video-player.defaults'

async function createPlayer(electronAPI: Record<string, unknown> = {}, preferences = new Map<string, string>(), bookmarkQuery = '') {
  vi.useFakeTimers()
  document.body.innerHTML = markup
  const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T
  const video = get<HTMLVideoElement>('player')
  let paused = true
  const emit = (name: string) => video.dispatchEvent(new Event(name))
  Object.defineProperties(video, {
    duration: { value: 120 },
    videoWidth: { value: 3840 },
    videoHeight: { value: 2160 },
    readyState: { value: 2 },
    paused: { get: () => paused },
    play: { value: vi.fn(async () => { paused = false; emit('playing') }) },
  })
  const subscriptions = new AbortController()
  cleanups.push(() => subscriptions.abort())
  const windowContext = {
    location: { search: '?path=C%3A%5CVideos%5Cmovie.mp4' + bookmarkQuery },
    electronAPI,
    localStorage: {
      getItem: (key: string) => preferences.get(key) ?? null,
      setItem: (key: string, value: string) => preferences.set(key, value),
    },
    addEventListener(type: string, listener: EventListener) {
      window.addEventListener(type, listener, { signal: subscriptions.signal })
    },
    setTimeout,
    clearTimeout,
  }
  const documentContext = new Proxy(document, {
    get(target, key) {
      if (key === 'addEventListener') {
        return (type: string, listener: EventListener) => target.addEventListener(type, listener, { signal: subscriptions.signal })
      }
      const value = Reflect.get(target, key)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  new Function('window', 'document', script)(windowContext, documentContext)
  emit('loadedmetadata')
  await settle()
  return {
    get, video, emit,
    key(code: string, shiftKey = false) {
      get('video-stage').dispatchEvent(new KeyboardEvent('keydown', { code, shiftKey, bubbles: true, cancelable: true }))
    },
  }
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const savedAt = (positionMs: number) => ({ positionMs, durationMs: 120_000, completed: false })

describe('K-2 standalone video HUD', () => {
  it('shows resume for five seconds at 3 seconds and starts over on demand', async () => {
    const { get, video } = await createPlayer({ readPlayback: async () => ({ ok: true, progress: savedAt(3000) }) })
    expect(video.currentTime).toBe(3)
    expect(get('resume-toast').hidden).toBe(false)
    vi.advanceTimersByTime(4999)
    expect(get('resume-toast').hidden).toBe(false)
    vi.advanceTimersByTime(1)
    expect(get('resume-toast').hidden).toBe(true)

    const reopened = await createPlayer({ readPlayback: async () => ({ ok: true, progress: savedAt(8000) }) })
    reopened.get('resume-start-over').click()
    expect(reopened.video.currentTime).toBe(0)
    expect(reopened.video.play).toHaveBeenCalledOnce()
    expect(reopened.get('resume-toast').hidden).toBe(true)
  })

  it.each([undefined, 1250])('skips a saved cursor below 3 seconds while honoring an exact bookmark start (%s)', async bookmarkPositionMs => {
    const { get, video } = await createPlayer({
      readPlayback: async () => ({ ok: true, progress: savedAt(2999), bookmarkPositionMs }),
    })
    expect(video.currentTime).toBe(bookmarkPositionMs === undefined ? 0 : 1.25)
    expect(get('resume-toast').hidden).toBe(true)
  })

  it('applies the initial URL bookmark before a stalled read and only once', async () => {
    const { get, video, emit } = await createPlayer({
      readPlayback: () => new Promise(() => {}),
    }, undefined, '&bookmarkPositionMs=1250')
    expect(video.currentTime).toBe(1.25)
    await vi.advanceTimersByTimeAsync(401)
    expect(get('playback-controls').hidden).toBe(false)
    expect(get('resume-toast').hidden).toBe(true)
    video.currentTime = 5
    emit('loadedmetadata')
    expect(video.currentTime).toBe(5)
  })

  it('bounds the URL bookmark to media duration and keeps it on read failure', async () => {
    const { video } = await createPlayer({
      readPlayback: async () => { throw new Error('unavailable') },
    }, undefined, '&bookmarkPositionMs=150000')
    expect(video.currentTime).toBe(120)
  })

  it('clears brief action feedback without clearing a current subtitle', async () => {
    const { get, key, video, emit } = await createPlayer({
      listVideoBookmarks: async () => ({ ok: true, bookmarks: [] }),
      addVideoBookmark: async () => ({ ok: true }),
      loadVideoSubtitles: async () => ({ ok: true, tracks: [{ label: '字幕', cues: [{ start: 0, end: 60, text: '当前字幕' }] }] }),
    })
    video.currentTime = 7
    emit('timeupdate')
    key('KeyB')
    await settle()
    expect(get('playback-status').textContent).toContain('0:07')
    expect(get('subtitle-layer').textContent).toBe('当前字幕')
    vi.advanceTimersByTime(2800)
    expect(get('playback-status').textContent).toBe('')
    expect(get('subtitle-layer').textContent).toBe('当前字幕')
  })

  it('renders accessible markers and supports keyboard add, edit, seek, loop A, and delete', async () => {
    let bookmarks = [{ id: 'older', positionMs: 8000, label: '片头' }]
    const listVideoBookmarks = vi.fn(async () => ({ ok: true, bookmarks }))
    const addVideoBookmark = vi.fn(async (bookmark: { label: string; positionMs: number }) => {
      bookmarks = [...bookmarks, { ...bookmark, id: String(bookmark.positionMs) }]
      return { ok: true }
    })
    const updateVideoBookmark = vi.fn(async ({ id, label }: { id: string; label: string }) => {
      bookmarks = bookmarks.map(item => item.id === id ? { ...item, label } : item)
      return { ok: true }
    })
    const deleteVideoBookmark = vi.fn(async (id: string) => {
      bookmarks = bookmarks.filter(item => item.id !== id)
      return { ok: true }
    })
    const { get, video, key } = await createPlayer({ listVideoBookmarks, addVideoBookmark, updateVideoBookmark, deleteVideoBookmark })
    video.currentTime = 17.25
    key('KeyB')
    await settle()
    expect(addVideoBookmark).toHaveBeenCalledWith({ positionMs: 17250, label: '' })
    key('KeyB', true)
    const name = get<HTMLInputElement>('bookmark-name')
    expect(document.activeElement).toBe(name)
    name.value = '<b>原样保存</b>'
    get('bookmark-save').click()
    await settle()
    expect(addVideoBookmark).toHaveBeenLastCalledWith({ positionMs: 17250, label: '<b>原样保存</b>' })
    expect(get('bookmark-list').querySelector('b')).toBeNull()
    const firstMarker = get('bookmark-markers').querySelector('button')!
    expect(firstMarker.title).toBe('0:08 · 片头')
    expect(firstMarker.getAttribute('aria-label')).toBe(firstMarker.title)
    firstMarker.click()
    expect(video.currentTime).toBe(8)
    key('BracketRight')
    expect(video.currentTime).toBe(17.25)
    key('BracketLeft')
    expect(video.currentTime).toBe(8)
    get('bookmark-list').querySelector<HTMLButtonElement>('[aria-label^="设为 A 点"]')!.click()
    expect(get('loop').textContent).toBe('设定 B 点')
    get('bookmark-list').querySelector<HTMLButtonElement>('[aria-label^="重命名"]')!.click()
    name.value = '新版片头'
    get('bookmark-save').click()
    await settle()
    expect(updateVideoBookmark).toHaveBeenCalledWith({ id: 'older', label: '新版片头' })
    get('bookmark-list').querySelector<HTMLButtonElement>('[aria-label^="删除"]')!.click()
    await settle()
    expect(deleteVideoBookmark).toHaveBeenCalledWith('older')
    expect(get('bookmark-markers').children).toHaveLength(2)
  })

  it('persists playback preferences independently of temporary 2× speed', async () => {
    const preferences = new Map<string, string>()
    const player = await createPlayer({}, preferences)
    const { get, video, emit, key } = player
    video.volume = 0.35
    video.muted = true
    emit('volumechange')
    for (const [id, value] of Object.entries({ rate: '1.5', fit: 'cover', 'subtitle-size': '32' })) {
      const select = get<HTMLSelectElement>(id)
      select.value = value
      select.dispatchEvent(new Event('change'))
    }
    const autoplay = get<HTMLInputElement>('episode-autoplay')
    autoplay.checked = true
    key('ArrowRight')
    vi.advanceTimersByTime(350)
    autoplay.dispatchEvent(new Event('change'))
    expect(JSON.parse(preferences.get(preferenceKey)!)).toMatchObject({ volume: 0.35, muted: true, rate: '1.5', autoplay: true })
    const reopened = await createPlayer({}, preferences)
    expect(reopened.video.volume).toBe(0.35)
    expect(reopened.video.muted).toBe(true)
    expect(reopened.video.playbackRate).toBe(1.5)
    expect(reopened.get<HTMLSelectElement>('fit').value).toBe('cover')
    expect(reopened.get('subtitle-layer').style.fontSize).toBe('32px')
    expect(reopened.get<HTMLInputElement>('episode-autoplay').checked).toBe(true)
  })

  it('encodes a bounded JPEG offscreen and routes each action with only image data and purpose', async () => {
    const drawImage = vi.fn()
    const getContext = vi.fn(() => ({ drawImage }))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(getContext as unknown as typeof HTMLCanvasElement.prototype.getContext)
    const dataUrl = 'data:image/jpeg;base64,AA=='
    const toDataURL = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(dataUrl)
    const saveVideoFrame = vi.fn(async () => ({ ok: true }))
    const { get, video, key } = await createPlayer({ saveVideoFrame, readPlayback: async () => ({ ok: true }) })
    key('KeyS')
    expect(document.querySelector('canvas')).toBeNull()
    expect(drawImage).toHaveBeenLastCalledWith(video, 0, 0, 1920, 1080)
    expect(toDataURL).toHaveBeenLastCalledWith('image/jpeg', 0.92)
    get('frame-save').click()
    await settle()
    expect(saveVideoFrame).toHaveBeenNthCalledWith(1, { dataUrl, purpose: 'snapshot' })
    key('KeyS')
    get('frame-cover').click()
    await settle()
    expect(saveVideoFrame).toHaveBeenNthCalledWith(2, { dataUrl, purpose: 'cover' })
  })

  it('discards delayed bookmarks, the editor and frame after switching episodes', async () => {
    let deliverBookmarks!: (value: unknown) => void
    const listVideoBookmarks = vi.fn()
      .mockImplementationOnce(() => new Promise(resolve => { deliverBookmarks = resolve }))
      .mockResolvedValue({ ok: true, bookmarks: [] })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,AA==')
    const { get, key, emit } = await createPlayer({
      listVideoBookmarks,
      listVideoEpisodes: async () => ({ ok: true, activeId: 'first', entries: [{ id: 'first', label: '1' }, { id: 'second', label: '2' }] }),
      switchVideoEpisode: async () => ({ ok: true, activeId: 'second', label: '2', mediaUrl: 'file:///C:/Videos/next.mp4' }),
      saveVideoFrame: vi.fn(),
    })
    key('KeyB', true)
    expect(get('bookmark-editor').hidden).toBe(false)
    get('queue-toggle').click()
    expect(get('bookmark-drawer').hidden).toBe(true)
    expect(get('episode-drawer').hidden).toBe(false)
    get('bookmark-toggle').click()
    expect(get('episode-drawer').hidden).toBe(true)
    key('KeyS')
    expect(get('frame-actions').hidden).toBe(false)
    get('episode-next').click()
    await settle()
    emit('loadedmetadata')
    deliverBookmarks({ ok: true, bookmarks: [{ id: 'old', positionMs: 8000, label: '旧片' }] })
    await settle()
    expect(get('bookmark-editor').hidden).toBe(true)
    expect(get('bookmark-markers').children).toHaveLength(0)
    expect(get('frame-actions').hidden).toBe(true)
  })
})
