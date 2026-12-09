import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { toRaw } from 'vue'
import { useVideoPlayback } from '../../composables/video/useVideoPlayback'
import FolderVideosGrid from '../../components/video/FolderVideosGrid.vue'
import type { FolderVideo, VideoPathRef } from '../../types/video'
import type { OpenResourceWithIpcResult, OpenResourceWithRequest } from '../../types/resourceOpenWith'

type OpenResourceWithHandler = (request: OpenResourceWithRequest) => Promise<OpenResourceWithIpcResult>
type OpenResourceWithMock = Mock<OpenResourceWithHandler>

let previousElectronApi: unknown

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

function createOpenResourceWithMock(
  implementation: OpenResourceWithHandler = async () => ({
    success: true,
    disposition: 'external',
    mode: 'program',
  }),
): OpenResourceWithMock {
  return vi.fn<OpenResourceWithHandler>(implementation)
}

function installVideoApi(openResourceWith: OpenResourceWithMock = createOpenResourceWithMock()) {
  const api = {
    resolveResourcePath: vi.fn(async (_binding: unknown, originalPath?: string) => ({
      success: true,
      status: 'AVAILABLE',
      resolvedPath: 'R:\\owned\\episode 01.mp4',
      binding: null,
      originalPath,
    })),
    openResourceWith,
    openExternal: vi.fn(async () => ({ success: true })),
    getFileUrl: vi.fn(async () => ({ success: true, url: 'file:///owned/episode-01.mp4' })),
    openVideoWindow: vi.fn(async () => ({ success: true })),
  }
  Object.assign(window, { electronAPI: api })
  return api
}

function sameResourceObjectReference(left: unknown, right: unknown): boolean {
  if (left === right) return true
  return left !== null && typeof left === 'object' && right !== null && typeof right === 'object' &&
    toRaw(left) === toRaw(right)
}

beforeEach(() => {
  previousElectronApi = (window as any).electronAPI
})

afterEach(() => {
  if (previousElectronApi === undefined) Reflect.deleteProperty(window, 'electronAPI')
  else Object.assign(window, { electronAPI: previousElectronApi })
  vi.restoreAllMocks()
})

describe('resource-open-with video and episode consumers', () => {
  it('uses the series override and one-time choice for the resolved episode, with one path guard', async () => {
    const openResourceWith = createOpenResourceWithMock(async () => ({ success: true, disposition: 'external', mode: 'program' }))
    const api = installVideoApi(openResourceWith)
    const seriesChoice = { mode: 'program', programId: 'series-player' } as const
    const temporaryChoice = { mode: 'system' } as const
    const video: VideoPathRef = {
      name: 'Episode 01',
      filePath: 'D:\\Anime Series\\Episode 01.mp4',
      storageBinding: { stableId: 'owned-anime-drive' } as any,
      openWith: seriesChoice,
    }
    const isCurrent = vi.fn(() => true)
    const playback = useVideoPlayback()

    await expect(playback.playVideo(video, { resourceChoice: seriesChoice, temporaryChoice, isCurrent }))
      .resolves.toEqual({ ok: true, disposition: 'external', mode: 'program' })

    expect(api.resolveResourcePath).toHaveBeenCalledTimes(1)
    expect(api.resolveResourcePath).toHaveBeenCalledWith(
      { stableId: 'owned-anime-drive' },
      'D:\\Anime Series\\Episode 01.mp4',
      false,
      true,
    )
    expect(openResourceWith).toHaveBeenCalledTimes(1)
    expect(openResourceWith).toHaveBeenCalledWith({
      kind: 'video',
      target: 'R:\\owned\\episode 01.mp4',
      resourceChoice: seriesChoice,
      temporaryChoice,
    })
    expect(api.openVideoWindow).not.toHaveBeenCalled()
    expect(api.openExternal).not.toHaveBeenCalled()
    expect(video.filePath).toBe('D:\\Anime Series\\Episode 01.mp4')
  })

  it('resolves the bound series root once and preserves nested episodes across drive changes', async () => {
    const openResourceWith = createOpenResourceWithMock(async () => ({ success: true, disposition: 'internal' }))
    const api = installVideoApi(openResourceWith)
    api.resolveResourcePath.mockImplementation(async (binding: any, originalPath?: string) => ({
      success: true, status: 'AVAILABLE', resolvedPath: 'E:\\' + binding.relativePath,
      binding: null, originalPath,
    }))
    const playback = useVideoPlayback()
    const episode = {
      name: 'Nested episode', episodeRoot: 'D:\\Series',
      episodeScope: { kind: 'anime', id: 'series' } as const,
      storageBinding: { relativePath: 'Series' } as any,
    }
    for (const filePath of ['D:\\Series\\Extras\\Episode.mp4', 'E:\\Series\\Extras\\Episode.mp4']) {
      await expect(playback.playVideo({ ...episode, filePath })).resolves.toEqual({ ok: true, disposition: 'internal' })
      expect(api.openVideoWindow).toHaveBeenLastCalledWith('E:\\Series\\Extras\\Episode.mp4', expect.objectContaining({
        episodeScope: episode.episodeScope,
      }))
    }
    expect(api.resolveResourcePath).toHaveBeenCalledTimes(2)
    expect(api.resolveResourcePath).toHaveBeenLastCalledWith(episode.storageBinding, episode.episodeRoot, false, true)
    await expect(playback.playVideo({ ...episode, filePath: 'E:\\Outside\\Episode.mp4' }, { silentErrors: true }))
      .resolves.toEqual({ ok: false, code: 'OPEN_WITH_TARGET_INVALID' })
    expect(api.openVideoWindow).toHaveBeenCalledTimes(2)
  })

  it('does not treat K internal disposition as a visible player until the real video window succeeds', async () => {
    const openResourceWith = createOpenResourceWithMock(async () => ({ success: true, disposition: 'internal' }))
    const api = installVideoApi(openResourceWith)
    const video: VideoPathRef = { name: 'Internal Episode', episodeScope: { kind: 'anime', id: 'series-id' }, filePath: 'D:\\owned\\episode.mp4' }
    const playback = useVideoPlayback()

    await expect(playback.playVideo(video, { temporaryChoice: { mode: 'internal' } }))
      .resolves.toEqual({ ok: true, disposition: 'internal' })
    expect(openResourceWith).toHaveBeenCalledWith({
      kind: 'video', target: 'R:\\owned\\episode 01.mp4', resourceChoice: null,
      temporaryChoice: { mode: 'internal' },
    })
    expect(api.getFileUrl).toHaveBeenCalledWith('R:\\owned\\episode 01.mp4')
    expect(api.openVideoWindow).toHaveBeenCalledWith('R:\\owned\\episode 01.mp4', expect.objectContaining({
      episodeScope: { kind: 'anime', id: 'series-id' },
      title: 'Internal Episode',
    }))
    expect(api.openVideoWindow).toHaveBeenCalledTimes(1)

    api.openVideoWindow.mockResolvedValueOnce({ success: false })
    await expect(playback.playVideo(video, { temporaryChoice: { mode: 'internal' } }))
      .resolves.toMatchObject({ ok: false, code: 'OPEN_WITH_DISPATCH_FAILED' })
  })

  it('does not create an old internal episode window when its owner changes during getFileUrl', async () => {
    const openResourceWith = createOpenResourceWithMock(async () => ({ success: true, disposition: 'internal' }))
    const api = installVideoApi(openResourceWith)
    const pendingFileUrl = deferred<{ success: true; url: string }>()
    api.getFileUrl.mockImplementation(() => pendingFileUrl.promise)
    let current = true
    const count = vi.fn(async () => undefined)
    const reload = vi.fn(async () => undefined)
    const playback = useVideoPlayback({ onIncrementWatchCount: count, onReloadVideos: reload })
    const result = playback.playVideo({
      id: 'stale-internal-episode',
      name: 'Episode 01',
      filePath: 'D:\\owned\\episode-01.mp4',
    }, { temporaryChoice: { mode: 'internal' }, isCurrent: () => current })

    await vi.waitFor(() => expect(api.getFileUrl).toHaveBeenCalledTimes(1))
    current = false
    pendingFileUrl.resolve({ success: true, url: 'file:///owned/episode-01.mp4' })

    await expect(result).resolves.toEqual({ ok: false, code: 'RESOURCE_SCOPE_CHANGED' })
    expect(api.resolveResourcePath).toHaveBeenCalledTimes(1)
    expect(openResourceWith).toHaveBeenCalledTimes(1)
    expect(api.openVideoWindow).not.toHaveBeenCalled()
    expect(count).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  it('keeps malformed saved choice fail-closed for ordinary play but allows an explicit temporary choice', async () => {
    const openResourceWith = createOpenResourceWithMock(async () => ({ success: true, disposition: 'external', mode: 'system' }))
    installVideoApi(openResourceWith)
    const invalidSavedChoice = { version: 2, value: { mode: 'system' } }
    const video = {
      name: 'Malformed Choice Episode',
      filePath: 'D:\\owned\\malformed-choice.mp4',
      openWith: invalidSavedChoice,
    } as unknown as VideoPathRef
    const playback = useVideoPlayback()

    await expect(playback.playVideo(video)).resolves.toEqual({ ok: false, code: 'OPEN_WITH_INVALID_CHOICE' })
    expect(openResourceWith).not.toHaveBeenCalled()

    await expect(playback.playVideo(video, { temporaryChoice: { mode: 'system' } }))
      .resolves.toEqual({ ok: true, disposition: 'external', mode: 'system' })
    expect(openResourceWith).toHaveBeenCalledWith({
      kind: 'video',
      target: 'R:\\owned\\episode 01.mp4',
      resourceChoice: null,
      temporaryChoice: { mode: 'system' },
    })
    expect(video.openWith).toEqual(invalidSavedChoice)
  })

  it('suppresses watch callbacks and a success result when the episode owner changes during K dispatch', async () => {
    const pending = deferred<{ success: true; disposition: 'external'; mode: 'system' }>()
    const openResourceWith = createOpenResourceWithMock(() => pending.promise)
    const api = installVideoApi(openResourceWith)
    let current = true
    const count = vi.fn(async () => undefined)
    const reload = vi.fn(async () => undefined)
    const video = { id: 'series-episode-owner', name: 'Episode 02', filePath: 'D:\\owned\\episode-02.mp4' }
    const playback = useVideoPlayback({ onIncrementWatchCount: count, onReloadVideos: reload })
    const result = playback.playVideo(video, { isCurrent: () => current })

    await vi.waitFor(() => expect(openResourceWith).toHaveBeenCalledTimes(1))
    current = false
    pending.resolve({ success: true, disposition: 'external', mode: 'system' })

    await expect(result).resolves.toEqual({ ok: false, code: 'RESOURCE_SCOPE_CHANGED' })
    expect(count).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
    expect(api.openExternal).not.toHaveBeenCalled()
    expect(api.openVideoWindow).not.toHaveBeenCalled()
  })

  it('rechecks the owner after the guarded dispatch returns and before watch/list callbacks', async () => {
    const openResourceWith = createOpenResourceWithMock(async () => ({ success: true, disposition: 'external', mode: 'system' }))
    const api = installVideoApi(openResourceWith)
    let currentChecks = 0
    const isCurrent = vi.fn(() => ++currentChecks < 4)
    const count = vi.fn(async () => undefined)
    const reload = vi.fn(async () => undefined)
    const playback = useVideoPlayback({ onIncrementWatchCount: count, onReloadVideos: reload })

    await expect(playback.playVideo({
      id: 'expired-after-dispatch',
      name: 'Episode 04',
      filePath: 'D:\\owned\\episode-04.mp4',
    }, { isCurrent })).resolves.toEqual({ ok: false, code: 'RESOURCE_SCOPE_CHANGED' })

    expect(isCurrent).toHaveBeenCalledTimes(4)
    expect(openResourceWith).toHaveBeenCalledTimes(1)
    expect(count).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
    expect(api.openExternal).not.toHaveBeenCalled()
    expect(api.openVideoWindow).not.toHaveBeenCalled()
  })

  it('FolderVideosGrid emits the original episode after the MouseEvent for both right-click and the more button', async () => {
    const messages = createI18n({
      legacy: false,
      locale: 'en',
      messages: {
        en: {
          settings: { openWith: { temporary: { title: 'Open once' } } },
        },
      },
    })
    const episode: FolderVideo = {
      name: 'Episode 03', path: 'D:\\owned\\episode-03.mp4', size: 1,
      thumbnail: null, isGeneratingThumbnail: false,
    }
    const wrapper = mount(FolderVideosGrid, {
      props: {
        videos: [episode],
        getThumbnailUrl: (path: string) => path,
        handleThumbnailError: vi.fn(),
      },
      global: { plugins: [messages], stubs: { AppIcon: true } },
    })

    await wrapper.find('.folder-video-card').trigger('contextmenu', { button: 2, clientX: 32, clientY: 48 })
    let emitted = wrapper.emitted('open-with')
    expect(emitted).toHaveLength(1)
    expect(emitted?.[0]?.[0]).toBeInstanceOf(MouseEvent)
    expect(emitted?.[0]?.[0]).toMatchObject({ button: 2, clientX: 32, clientY: 48 })
    expect(sameResourceObjectReference(emitted?.[0]?.[1], episode)).toBe(true)

    await wrapper.find('.open-with-btn').trigger('click')
    emitted = wrapper.emitted('open-with')
    expect(emitted).toHaveLength(2)
    expect(emitted?.[1]?.[0]).toBeInstanceOf(MouseEvent)
    expect(sameResourceObjectReference(emitted?.[1]?.[1], episode)).toBe(true)
    wrapper.unmount()
    await flushPromises()
  })

  it('keeps an episode button with its path after reorder and loads its thumbnail lazily', async () => {
    const messages = createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: { settings: { openWith: { temporary: { title: 'Open once' } } } } },
    })
    const first: FolderVideo = {
      name: 'Episode 01', path: 'D:/owned/episode-01.mp4', size: 1,
      thumbnail: 'file:///owned/episode-01.jpg', isGeneratingThumbnail: false,
    }
    const second: FolderVideo = {
      name: 'Episode 02', path: 'D:/owned/episode-02.mp4', size: 2,
      thumbnail: null, isGeneratingThumbnail: true,
    }
    const handleThumbnailError = vi.fn()
    const wrapper = mount(FolderVideosGrid, {
      attachTo: document.body,
      props: { videos: [first, second], getThumbnailUrl: (path: string) => path, handleThumbnailError },
      global: { plugins: [messages], stubs: { AppIcon: true } },
    })

    try {
      const firstOpener = wrapper.get<HTMLButtonElement>('.open-with-btn').element
      firstOpener.focus()
      await wrapper.setProps({ videos: [second, first] })

      const cards = wrapper.findAll('.folder-video-card')
      expect(cards[0].text()).toContain('Episode 02')
      expect(cards[0].get('button.generate-thumbnail-btn').attributes('disabled')).toBeDefined()
      expect(cards[1].get('button.open-with-btn').element).toBe(firstOpener)
      expect(document.activeElement).toBe(firstOpener)

      const thumbnail = cards[1].get('img')
      expect(thumbnail.attributes()).toMatchObject({ loading: 'lazy', decoding: 'async' })
      await thumbnail.trigger('error')
      expect(handleThumbnailError).toHaveBeenCalledExactlyOnceWith(expect.any(Event))
      await cards[1].get('.play-btn').trigger('click')
      expect(sameResourceObjectReference(wrapper.emitted('play-video')?.[0]?.[0], first)).toBe(true)
      await cards[1].get('.generate-thumbnail-btn').trigger('click')
      expect(sameResourceObjectReference(wrapper.emitted('generate-thumbnail')?.[0]?.[0], first)).toBe(true)
      expect(wrapper.emitted('generate-thumbnail')?.[0]?.[1]).toBe(1)
    } finally {
      wrapper.unmount()
    }
  })
})
