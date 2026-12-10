import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import MediaGroupGallery from '../components/MediaGroupGallery.vue'
import { unifiedCoverStudioRequest } from '../composables/useUnifiedCoverStudio'
import type { CoverStudioTarget } from '../types/coverStudio'
import MediaGroupDetailPanel from '../components/MediaGroupDetailPanel.vue'
import MediaCardCover from '../components/media-card/MediaCardCover.vue'
import ComicViewer from '../components/ComicViewer.vue'
import type { MediaGroupData, MediaGroupGalleryReadMember } from '../types/MediaGroup'
import coverManager from '../utils/CoverManager.ts'

const executeGuardedResourceAction = vi.hoisted(() => vi.fn())
vi.mock('../services/executeGuardedResourceAction', () => ({
  executeGuardedResourceAction,
}))

function makeMember(
  id: string,
  resourceType: string,
  kind: MediaGroupGalleryReadMember['kind'],
  sortOrder: number,
  resourcePath: string,
  name = id,
): MediaGroupGalleryReadMember {
  return {
    memberId: `member-${id}`,
    role: sortOrder === 0 ? 'main' : 'gallery',
    sortOrder,
    kind,
    format: resourcePath.split('.').pop()?.toUpperCase() ?? '',
    availability: 'unknown',
    resource: { id, resourceType, pageId: resourceType === 'video' ? 'videos' : resourceType === 'manga' ? 'images' : 'single-image', name, resourcePath },
  }
}

function groupFixture(): MediaGroupData {
  return {
    id: 'gallery-group', pageId: 'videos', canonicalGroupKey: 'gallery-key', displayName: 'Gallery name',
    version: 4, hasMain: true, members: [], createdAt: '', updatedAt: '',
  }
}

function installGalleryApi(members: MediaGroupGalleryReadMember[]) {
  const read = vi.fn(async (input: { groupId: string; expectedVersion: number; offset: number; limit: number }) => ({
    ok: true as const,
    data: {
      groupId: input.groupId,
      version: input.expectedVersion,
      pageId: 'videos',
      offset: input.offset,
      limit: input.limit,
      total: members.length,
      members: members.slice(input.offset, input.offset + input.limit),
    },
  }))
  const listImages = vi.fn(async (path: string) => ({ success: true, files: [`${path}\\page-1.jpg`, `${path}\\page-2.png`] }))
  const openVideoWindow = vi.fn(async () => ({ success: true }))
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    value: { mediaGroupReadGallery: read, listImageFiles: listImages, openVideoWindow },
  })
  return { read, listImages, openVideoWindow }
}

function mountPanel(group = groupFixture(), attachTo?: HTMLElement, editable = true) {
  return mount(MediaGroupDetailPanel, {
    props: { visible: true, group, editable },
    global: { mocks: { $t: (key: string) => key } },
    ...(attachTo ? { attachTo } : {}),
  })
}

type DeferredGuard = {
  complete: (resolvedPath: string) => Promise<void>
  reject: (reason: Error) => void
}

function installDeferredGuards(): DeferredGuard[] {
  const requests: DeferredGuard[] = []
  executeGuardedResourceAction.mockReset()
  executeGuardedResourceAction.mockImplementation((
    _resource: unknown,
    _resourceType: string,
    executeWithResolvedPath: (resolvedPath: string) => unknown,
  ) => new Promise<void>((resolve, reject) => {
    requests.push({
      complete: async (resolvedPath) => {
        try {
          await executeWithResolvedPath(resolvedPath)
          resolve()
        } catch (error) {
          reject(error)
        }
      },
      reject,
    })
  }))
  return requests
}

function setDisguiseMode(enabled: boolean): void {
  localStorage.setItem('butter-manager-settings', JSON.stringify({ disguiseMode: enabled }))
  window.dispatchEvent(new Event('disguise-mode-changed'))
}

afterEach(() => {
  vi.clearAllMocks()
  localStorage.removeItem('butter-manager-settings')
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} })
})

describe('media group hydrated gallery panel', () => {
  it('opens as a labeled immersive dialog, traps focus, closes on Escape, and restores the opener', async () => {
    const opener = document.createElement('button')
    opener.textContent = 'Open package'
    document.body.append(opener)
    opener.focus()
    installGalleryApi([])
    const wrapper = mountPanel(groupFixture(), document.body)
    await flushPromises()

    const overlay = wrapper.get('.mgdp-overlay')
    const dialog = wrapper.get('.mgdp-content')
    expect(dialog.attributes('role')).toBe('dialog')
    expect(dialog.attributes('aria-modal')).toBe('true')
    expect(dialog.attributes('aria-label')).toBe('Gallery name')
    const close = wrapper.get('.mgdp-close')
    expect(document.activeElement).toBe(close.element)
    close.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(wrapper.get('.mgdp-btn-danger').element)
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(close.element)

    overlay.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await wrapper.setProps({ visible: false })
    await flushPromises()
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(document.activeElement).toBe(opener)
    wrapper.unmount()
    opener.remove()
  })

  it('pages through a 500+ member group without losing the first batch', async () => {
    const members = Array.from({ length: 501 }, (_, index) => makeMember(
      `image-${index}`, 'singleImage', 'still', index, `C:\\gallery\\${index}.jpg`, `Image ${index}`,
    ))
    const api = installGalleryApi(members)
    const wrapper = mountPanel()

    await flushPromises()
    expect(wrapper.findAll('.mg-gallery__tile')).toHaveLength(500)
    expect(wrapper.text()).not.toContain('image-0')
    expect(api.read).toHaveBeenCalledWith({ groupId: 'gallery-group', expectedVersion: 4, limit: 500, offset: 0 })

    await wrapper.find('.mg-gallery__load-more').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.mg-gallery__tile')).toHaveLength(501)
    expect(api.read).toHaveBeenLastCalledWith({ groupId: 'gallery-group', expectedVersion: 4, limit: 500, offset: 500 })
    wrapper.unmount()
  })

  it('coalesces an in-flight next page shared by Load More and opening a picture', async () => {
    const members = Array.from({ length: 501 }, (_, index) => makeMember(
      `overlap-${index}`, 'singleImage', 'still', index, `C:\\gallery\\ordered-${index}.jpg`, `Ordered ${index}`,
    ))
    type GalleryPageInput = { groupId: string; expectedVersion: number; offset: number; limit: number }
    type GalleryPageResult = Awaited<ReturnType<ReturnType<typeof installGalleryApi>['read']>>
    const pendingNextReads: Array<(value: GalleryPageResult) => void> = []
    const pageResult = (input: GalleryPageInput): GalleryPageResult => ({
      ok: true,
      data: {
        groupId: input.groupId,
        version: input.expectedVersion,
        pageId: 'videos',
        offset: input.offset,
        limit: input.limit,
        total: members.length,
        members: members.slice(input.offset, input.offset + input.limit),
      },
    })
    const read = vi.fn((input: GalleryPageInput) => input.offset === 0
      ? Promise.resolve(pageResult(input))
      : new Promise<GalleryPageResult>(resolve => pendingNextReads.push(resolve)))
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        mediaGroupReadGallery: read,
        listImageFiles: vi.fn(async () => ({ success: true, files: [] })),
        openVideoWindow: vi.fn(async () => ({ success: true })),
      },
    })
    executeGuardedResourceAction.mockImplementation(async (resource, _type, action) => action(resource.resourcePath))
    const wrapper = mountPanel()
    const resolvePendingReads = () => {
      for (const resolve of pendingNextReads) resolve(pageResult({ groupId: 'gallery-group', expectedVersion: 4, offset: 500, limit: 500 }))
    }

    try {
      await flushPromises()
      expect(wrapper.findAll('.mg-gallery__tile')).toHaveLength(500)

      await wrapper.get('.mg-gallery__load-more').trigger('click')
      const nextPageRequest = { groupId: 'gallery-group', expectedVersion: 4, offset: 500, limit: 500 }
      expect(read).toHaveBeenCalledTimes(2)
      expect(read).toHaveBeenLastCalledWith(nextPageRequest)

      await wrapper.get('.mg-gallery__open').trigger('click')
      await flushPromises()
      expect(read).toHaveBeenCalledTimes(2)
      expect(pendingNextReads).toHaveLength(1)

      resolvePendingReads()
      await flushPromises()
      const viewer = wrapper.findComponent(ComicViewer)
      const expectedPaths = members.map(member => member.resource.resourcePath)
      const viewerPaths = viewer.props('pages') as string[]
      expect(viewer.props('visible')).toBe(true)
      expect(viewerPaths).toEqual(expectedPaths)
      expect(new Set(viewerPaths).size).toBe(members.length)
    } finally {
      resolvePendingReads()
      await flushPromises()
      wrapper.unmount()
    }
  })

  it('sets an album as the package cover without using the album toggle', async () => {
    installGalleryApi([
      makeMember('album', 'manga', 'album', 0, 'C:\\gallery\\album'),
      makeMember('clip', 'video', 'video', 1, 'C:\\gallery\\clip.mp4'),
    ])
    const save = vi.fn(async () => ({ ok: true, override: null }))
    Object.assign(window.electronAPI!, {
      coverStudioGetOverride: vi.fn(),
      coverStudioSaveFromMember: save,
    })
    const wrapper = mountPanel()
    try {
      await flushPromises()
      expect(wrapper.findAll('.mg-gallery__cover-action')).toHaveLength(1)
      await wrapper.get('.mg-gallery__cover-action').trigger('click')
      await flushPromises()
      expect(save).toHaveBeenCalledExactlyOnceWith(
        { targetKind: 'media_group', targetType: '', targetId: 'gallery-group' },
        { resourceType: 'manga', resourceId: 'album' },
        { focalX: 50, focalY: 18 },
      )
      expect(wrapper.get('.mg-gallery__album-toggle').attributes('aria-expanded')).toBe('false')
    } finally {
      wrapper.unmount()
    }
  })

  it('expands actual Manga pages and opens a continuous still/GIF/album sequence at the selected page', async () => {
    const members = [
      makeMember('album', 'manga', 'album', 0, 'C:\\gallery\\album', 'Album'),
      makeMember('anim', 'singleImage', 'gif', 1, 'C:\\gallery\\anim.gif', 'Loop'),
      makeMember('still', 'singleImage', 'still', 2, 'C:\\gallery\\still.jpg', 'Still'),
    ]
    const api = installGalleryApi(members)
    executeGuardedResourceAction.mockImplementation(async (resource, _type, action) => action(resource.resourcePath))
    const wrapper = mountPanel()
    await flushPromises()

    expect(api.listImages).not.toHaveBeenCalled()
    expect(wrapper.get('.mg-gallery__album-label').text()).not.toMatch(/\d/)
    await wrapper.find('.mg-gallery__album-toggle').trigger('click')
    await flushPromises()
    expect(api.listImages).toHaveBeenCalledWith('C:\\gallery\\album')
    expect(wrapper.findAll('.mg-gallery__album-pages img')).toHaveLength(2)
    expect(wrapper.find('.mg-gallery__tile .mg-gallery__album-pages').exists()).toBe(false)
    expect(wrapper.find('.mg-gallery__grid + .mg-gallery__album-tray').exists()).toBe(true)
    expect(wrapper.get('.mg-gallery__album-toggle').attributes('aria-expanded')).toBe('true')
    expect(wrapper.get('.mg-gallery__album-label').text()).toMatch(/2 (?:pages|张|張|枚) ·/)
    expect(wrapper.get('.mg-gallery__tile:first-child .mg-gallery__type').text()).toMatch(/2 (?:pages|张|張|枚)/)

    await wrapper.find('.mg-gallery__album-pages button:last-child').trigger('click')
    await flushPromises()
    const viewer = wrapper.findComponent(ComicViewer)
    expect(viewer.props('visible')).toBe(true)
    expect(viewer.props('pages')).toEqual([
      'C:\\gallery\\album\\page-1.jpg',
      'C:\\gallery\\album\\page-2.png',
      'C:\\gallery\\anim.gif',
      'C:\\gallery\\still.jpg',
    ])
    expect(viewer.props('initialPageIndex')).toBe(1)

    await viewer.vm.$emit('close')
    const gif = wrapper.findAll('.mg-gallery__open').find(tile => tile.text().includes('Loop'))
    if (!gif) throw new Error('GIF gallery tile was not rendered')
    await gif.trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(ComicViewer).props('pages')).toHaveLength(4)
    expect(wrapper.findComponent(ComicViewer).props('initialPageIndex')).toBe(2)
    expect(executeGuardedResourceAction).toHaveBeenCalled()
    wrapper.unmount()
  })

  it('hides the open album when filtered out and restores it without reloading its pages', async () => {
    const album = makeMember('album', 'manga', 'album', 0, 'C:\\gallery\\album', 'Album')
    const api = installGalleryApi([album])
    executeGuardedResourceAction.mockImplementation(async (resource, _type, action) => action(resource.resourcePath))
    const wrapper = mountPanel()
    try {
      await flushPromises()
      await wrapper.get('.mg-gallery__album-toggle').trigger('click')
      await flushPromises()
      expect(wrapper.findAll('.mg-gallery__album-pages img')).toHaveLength(2)

      const [, images, gifs, videos] = wrapper.findAll('.mg-gallery__filters:not(.mg-gallery__fit) button')
      await videos!.trigger('click')
      expect(wrapper.find('.mg-gallery__album-tray').exists()).toBe(false)
      await gifs!.trigger('click')
      expect(wrapper.find('.mg-gallery__album-tray').exists()).toBe(false)
      await images!.trigger('click')
      expect(wrapper.findAll('.mg-gallery__album-pages img')).toHaveLength(2)
      expect(api.listImages).toHaveBeenCalledTimes(1)
    } finally {
      wrapper.unmount()
    }
  })

  it('discards album listings after switching albums or closing the tray', async () => {
    const albums = [
      makeMember('first', 'manga', 'album', 0, 'C:\\gallery\\first', 'First album'),
      makeMember('second', 'manga', 'album', 1, 'C:\\gallery\\second', 'Second album'),
    ]
    const api = installGalleryApi(albums)
    const guards = installDeferredGuards()
    const wrapper = mountPanel()
    try {
      await flushPromises()
      const [first, second] = wrapper.findAll('.mg-gallery__album-toggle')
      await first?.trigger('click')
      await second?.trigger('click')
      await guards[0]?.complete(albums[0]!.resource.resourcePath as string)
      await flushPromises()
      expect(api.listImages).not.toHaveBeenCalled()
      expect(wrapper.get('.mg-gallery__album-tray h4').text()).toBe('Second album')
      await wrapper.get('.mg-gallery__album-close').trigger('click')
      await guards[1]?.complete(albums[1]!.resource.resourcePath as string)
      await flushPromises()
      expect(api.listImages).not.toHaveBeenCalled()
      expect(wrapper.find('.mg-gallery__album-tray').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps the two-line title above 12px gallery controls and metadata', () => {
    const gallery = readFileSync('src/components/MediaGroupGallery.vue', 'utf8')
    expect(gallery).toMatch(/\.mg-gallery__name\s*\{[^}]*-webkit-line-clamp: 2;[^}]*font-size: var\(--font-size-card-title, 15px\);[^}]*font-weight: 600;/)
    expect(gallery).toMatch(/<AppSegmentedControl\b[^>]*class="mg-gallery__filters"/)
    const segmented = readFileSync('src/components/common/AppSegmentedControl.vue', 'utf8')
    expect(segmented).toMatch(/\.app-segmented__option\s*\{[^}]*font-size: var\(--font-size-sm, 12px\);/)
    expect(gallery).toMatch(/\.mg-gallery__metadata\s*\{[^}]*font-size: var\(--font-size-sm, 12px\);[^}]*font-weight: 400;/)
  })

  it('draws the tile focus ring above the thumbnail without intercepting clicks', () => {
    const gallery = readFileSync('src/components/MediaGroupGallery.vue', 'utf8')
    expect(gallery).toMatch(/\.mg-gallery__open \{ position: relative;/)
    expect(gallery).toMatch(/\.mg-gallery \.mg-gallery__open:focus-visible::after \{[^}]*inset: 0;[^}]*z-index: 3;[^}]*border: 2px solid[^}]*pointer-events: none;/)
  })

  it('shows one unitized count and only unavailable member states in read-only detail', async () => {
    const available = makeMember('available', 'singleImage', 'still', 0, 'C:\\gallery\\still.jpg', 'Still')
    const missing = { ...makeMember('missing', 'singleImage', 'still', 1, 'C:\\gallery\\missing.jpg', 'Missing'), availability: 'missing' as const }
    installGalleryApi([available, missing])
    const wrapper = mountPanel(groupFixture(), undefined, false)
    try {
      await flushPromises()
      expect(wrapper.get('.mgdp-count').text()).toMatch(/^(?!2$).*2.+$/)
      expect(wrapper.find('.mg-gallery__header').exists()).toBe(false)
      expect(wrapper.find('.mgdp-footer').exists()).toBe(false)
      expect(wrapper.findAll('.mg-gallery__availability')).toHaveLength(1)
      expect(wrapper.find('.mg-gallery__tile:last-child .mg-gallery__availability').exists()).toBe(true)
    } finally {
      wrapper.unmount()
    }
  })

  it('plays package video through the guarded internal player with the real resource id', async () => {
    const video = makeMember('video-42', 'video', 'video', 0, 'D:\\movies\\clip.mkv', 'Clip')
    const api = installGalleryApi([video])
    executeGuardedResourceAction.mockImplementation(async (resource, _type, action) => action(resource.resourcePath))
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.find('.mg-gallery__open').trigger('click')
    await flushPromises()

    expect(executeGuardedResourceAction).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'video-42', resourcePath: 'D:\\movies\\clip.mkv' }),
      'video',
      expect.any(Function),
    )
    expect(api.openVideoWindow).toHaveBeenCalledWith('D:\\movies\\clip.mkv', expect.objectContaining({ resourceId: 'video-42', title: 'Clip', episodeScope: { kind: 'group', id: 'gallery-group' } }))
    wrapper.unmount()
  })

  it('keeps a loaded cover clean and switches between fill and contain', async () => {
    const member = makeMember('cover', 'singleImage', 'still', 0, 'C:\\gallery\\cover.jpg', 'Poster')
    member.resource.coverPath = 'C:\\gallery\\poster.jpg'
    installGalleryApi([member])
    const safeCoverSource = 'data:image/png;base64,aGVsbG8='
    const resolveCover = vi.spyOn(coverManager, 'getCoverUrl').mockResolvedValue(safeCoverSource)
    const wrapper = mountPanel()
    try {
      await flushPromises()

      const cover = wrapper.findComponent(MediaCardCover)
      const foreground = cover.get('img')
      Object.defineProperty(foreground.element, 'naturalWidth', { configurable: true, value: 320 })
      Object.defineProperty(foreground.element, 'currentSrc', { configurable: true, value: safeCoverSource })
      await foreground.trigger('load')
      expect(cover.find('.media-image__backdrop').exists()).toBe(false)
      const [fill, fit] = wrapper.findAll('.mg-gallery__fit button')
      expect(fill?.attributes('aria-pressed')).toBe('true')
      await fit?.trigger('click')
      expect(fit?.attributes('aria-pressed')).toBe('true')
      expect(wrapper.get('.mg-gallery__grid').classes()).toContain('mg-gallery__grid--contain')
      await fill?.trigger('click')
      expect(wrapper.get('.mg-gallery__grid').classes()).not.toContain('mg-gallery__grid--contain')
    } finally {
      resolveCover.mockRestore()
      wrapper.unmount()
    }
  })

  it('clears a prior guarded video error when a retry succeeds', async () => {
    const video = makeMember('video-retry', 'video', 'video', 0, 'D:\\movies\\retry.mkv', 'Retry clip')
    const api = installGalleryApi([video])
    executeGuardedResourceAction
      .mockRejectedValueOnce(new Error('guard denied'))
      .mockImplementationOnce(async (resource: { resourcePath: string }, _type: string, action: (path: string) => Promise<unknown>) => action(resource.resourcePath))
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.get('.mg-gallery__open').trigger('click')
    await flushPromises()
    expect(wrapper.find('.mg-gallery__error').exists()).toBe(true)

    await wrapper.get('.mg-gallery__open').trigger('click')
    await flushPromises()
    expect(wrapper.find('.mg-gallery__error').exists()).toBe(false)
    expect(api.openVideoWindow).toHaveBeenCalledWith('D:\\movies\\retry.mkv', expect.objectContaining({ resourceId: 'video-retry', title: 'Retry clip' }))
    wrapper.unmount()
  })

  it('keeps hydrated nonmedia members in All without routing them to the image viewer', async () => {
    const game = makeMember('game-8', 'games', 'other', 0, 'C:\\games\\launcher.exe', 'Arcade title')
    installGalleryApi([game])
    const wrapper = mountPanel()
    await flushPromises()

    expect(wrapper.findAll('.mg-gallery__tile')).toHaveLength(1)
    expect(wrapper.get('.mg-gallery__tile').text()).toContain('Arcade title')
    expect(wrapper.get('.mg-gallery__open').attributes('disabled')).toBeDefined()
    await wrapper.get('.mg-gallery__filters button:nth-child(2)').trigger('click')
    expect(wrapper.findAll('.mg-gallery__tile')).toHaveLength(0)
    expect(wrapper.findComponent(ComicViewer).exists()).toBe(false)
    wrapper.unmount()
  })

  it('activates only one original GIF through the guard and stops it when disguise mode turns on', async () => {
    const gif = makeMember('anim', 'singleImage', 'gif', 0, 'C:\\gallery\\anim.gif', 'Loop')
    gif.resource.storageBinding = { stableId: 'volume-1', entryKind: 'file' }
    installGalleryApi([gif])
    executeGuardedResourceAction.mockImplementation(async (resource, _type, action) => action(resource.resourcePath))
    const wrapper = mountPanel()
    await flushPromises()

    expect(wrapper.get('.mg-gallery__gif-badge').text()).toBe('GIF')
    await wrapper.find('.mg-gallery__gif-toggle').trigger('click')
    await flushPromises()
    expect(executeGuardedResourceAction).toHaveBeenCalledWith(
      expect.objectContaining({ storageBinding: { stableId: 'volume-1', entryKind: 'file' } }),
      'singleImage',
      expect.any(Function),
    )
    expect(wrapper.find('.mg-gallery__thumbnail .mg-gallery__inline-gif').exists()).toBe(true)
    expect(wrapper.find('.mg-gallery__caption .mg-gallery__inline-gif').exists()).toBe(false)

    localStorage.setItem('butter-manager-settings', JSON.stringify({ disguiseMode: true }))
    window.dispatchEvent(new Event('disguise-mode-changed'))
    await flushPromises()
    expect(wrapper.find('.mg-gallery__inline-gif').exists()).toBe(false)
    expect(wrapper.find('.mg-gallery__gif-toggle').exists()).toBe(false)
    wrapper.unmount()
  })

  it('does not resume a deferred GIF after disguise mode stops it and gives a new click ownership', async () => {
    const gif = makeMember('anim-deferred', 'singleImage', 'gif', 0, 'C:\\gallery\\anim-deferred.gif', 'Deferred loop')
    gif.resource.storageBinding = { stableId: 'volume-1', entryKind: 'file' }
    installGalleryApi([gif])
    const guards = installDeferredGuards()
    const wrapper = mountPanel()

    try {
      await flushPromises()
      await wrapper.get('.mg-gallery__gif-toggle').trigger('click')
      expect(guards).toHaveLength(1)
      expect(wrapper.find('.mg-gallery__inline-gif').exists()).toBe(false)

      setDisguiseMode(true)
      await flushPromises()
      expect(wrapper.find('.mg-gallery__gif-toggle').exists()).toBe(false)

      setDisguiseMode(false)
      await flushPromises()
      await wrapper.get('.mg-gallery__gif-toggle').trigger('click')
      expect(guards).toHaveLength(2)

      await guards[0]?.complete('C:\\gallery\\anim-deferred.gif')
      await flushPromises()
      expect(wrapper.find('.mg-gallery__inline-gif').exists()).toBe(false)
      expect(wrapper.get('.mg-gallery__gif-toggle').attributes('disabled')).toBeDefined()

      await guards[1]?.complete('C:\\gallery\\anim-deferred.gif')
      await flushPromises()
      expect(wrapper.find('.mg-gallery__inline-gif').exists()).toBe(true)
    } finally {
      wrapper.unmount()
    }
  })

  it('ignores a deferred GIF rejection after a newer activation takes ownership', async () => {
    const gif = makeMember('anim-retry', 'singleImage', 'gif', 0, 'C:\\gallery\\anim-retry.gif', 'Retry loop')
    gif.resource.storageBinding = { stableId: 'volume-1', entryKind: 'file' }
    installGalleryApi([gif])
    const guards = installDeferredGuards()
    const wrapper = mountPanel()

    try {
      await flushPromises()
      await wrapper.get('.mg-gallery__gif-toggle').trigger('click')
      expect(guards).toHaveLength(1)

      setDisguiseMode(true)
      await flushPromises()
      setDisguiseMode(false)
      await flushPromises()
      await wrapper.get('.mg-gallery__gif-toggle').trigger('click')
      expect(guards).toHaveLength(2)

      guards[0]?.reject(new Error('stale guard failure'))
      await flushPromises()
      expect(wrapper.find('.mg-gallery__error').exists()).toBe(false)
      expect(wrapper.get('.mg-gallery__gif-toggle').attributes('disabled')).toBeDefined()

      await guards[1]?.complete('C:\\gallery\\anim-retry.gif')
      await flushPromises()
      expect(wrapper.find('.mg-gallery__inline-gif').exists()).toBe(true)
    } finally {
      wrapper.unmount()
    }
  })

  it('ignores a deferred gallery result after the panel closes', async () => {
    let resolveRead!: (value: Awaited<ReturnType<ReturnType<typeof installGalleryApi>['read']>>) => void
    const read = vi.fn(() => new Promise<Awaited<ReturnType<ReturnType<typeof installGalleryApi>['read']>>>(resolve => { resolveRead = resolve }))
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: { mediaGroupReadGallery: read } })
    const wrapper = mountPanel()
    await wrapper.setProps({ visible: false })
    resolveRead({ ok: true, data: { groupId: 'gallery-group', version: 4, pageId: 'videos', offset: 0, limit: 500, total: 1, members: [makeMember('late', 'singleImage', 'still', 0, 'C:\\late.jpg')] } })
    await flushPromises()
    expect(wrapper.findAll('.mg-gallery__tile')).toHaveLength(0)
    wrapper.unmount()
  })
})

it('shows the group cover and member cover actions in the context panel and conceals them in disguise', async () => {
  installGalleryApi([])
  const group = groupFixture()
  const target = { targetKind: 'media_group', targetType: '', targetId: group.id }
  Object.assign(window.electronAPI, {
    coverStudioGetOverride: vi.fn(),
    coverStudioGetOverridesBatch: vi.fn(async (targets: CoverStudioTarget[]) => ({
      ok: true, entries: targets.map(value => ({ ...value, coverUrl: 'cover-test://group?v=1', focalX: 23, focalY: 54 })),
    })),
  })
  const wrapper = mount(MediaGroupDetailPanel, {
    props: { visible: true, presentation: 'context', group }, global: { mocks: { $t: (key: string) => key } },
  })
  try {
    await flushPromises()
    const image = wrapper.get('.mgdp-context__cover-image')
    expect(image.attributes('src')).toBe('cover-test://group?v=1')
    expect(image.attributes('style')).toContain('23% 54%')
    expect(wrapper.getComponent(MediaGroupGallery).props('groupId')).toBe(group.id)
    await wrapper.get('.mgdp-context__cover button').trigger('click')
    expect(unifiedCoverStudioRequest.value?.target).toEqual(target)
    setDisguiseMode(true)
    window.dispatchEvent(new Event('disguise-mode-changed'))
    await flushPromises()
    expect(wrapper.find('.mgdp-context__cover').exists()).toBe(false)
    expect(wrapper.getComponent(MediaGroupGallery).props('groupId')).toBeUndefined()
  } finally {
    unifiedCoverStudioRequest.value = null
    wrapper.unmount()
    localStorage.removeItem('butter-manager-settings')
  }
})
