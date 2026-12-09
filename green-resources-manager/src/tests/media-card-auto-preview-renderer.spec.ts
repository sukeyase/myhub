import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { h } from 'vue'
import i18n from '../locales'
import MediaCard from '../components/MediaCard.vue'
import MediaCardCover from '../components/media-card/MediaCardCover.vue'
import { __resetThemeAssetsForTest } from '../composables/themeAssets/useThemeAssets'

type FakeEntry = { target: Element; isIntersecting: boolean }

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = []

  targets = new Set<Element>()

  constructor(private readonly callback: (entries: FakeEntry[]) => void) {
    FakeIntersectionObserver.instances.push(this)
  }

  observe(target: Element) {
    this.targets.add(target)
  }

  unobserve(target: Element) {
    this.targets.delete(target)
  }

  disconnect() {
    this.targets.clear()
  }

  static triggerVisible() {
    for (const observer of FakeIntersectionObserver.instances) {
      const entries = [...observer.targets].map(target => ({ target, isIntersecting: true }))
      if (entries.length > 0) observer.callback(entries)
    }
  }

  static triggerIntersection(target: Element, isIntersecting: boolean) {
    for (const observer of FakeIntersectionObserver.instances) {
      if (observer.targets.has(target)) observer.callback([{ target, isIntersecting }])
    }
  }
}

const mounted: VueWrapper[] = []
let previousElectronApi: Window['electronAPI']
let previousIntersectionObserver: PropertyDescriptor | undefined
let previousLocation: PropertyDescriptor | undefined
let previousDisguiseSetting: string | null = null
let previewApi: ReturnType<typeof vi.fn>

function mountMediaCard(
  mode: 'legacy' | 'resource-library' | 'aggregate-readonly',
  item: Record<string, unknown>,
  type: 'other' | 'singleimage' = 'other',
) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(MediaCard, {
    props: {
      item,
      type,
      scale: 100,
      isElectronEnvironment: false,
      resourceLibraryPresentation: mode === 'resource-library',
      aggregateReadOnly: mode === 'aggregate-readonly',
    },
    global: {
      plugins: [pinia, i18n],
      stubs: {
        'fun-card': { template: '<div><slot /></div>' },
        'fun-tag': true,
      },
    },
  })
  mounted.push(wrapper)
  return wrapper
}

function previewInput(resourcePath: string) {
  return {
    resourcePath,
    resourceType: 'other',
    storageBinding: {
      version: 1,
      stableId: 'volume-fixture',
      identitySource: 'volume-guid',
      identityReliable: true,
      relativePath: 'archive.zip',
      entryKind: 'file',
      originalDriveLetter: 'C:',
      volumeLabelHint: 'Fixture',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  }
}

function formatResult(formatBadge: string) {
  return {
    success: true,
    data: {
      kind: 'format',
      iconDataUrl: null,
      formatBadge,
      formatCategory: 'archive',
    },
  }
}

function thumbnailResult(thumbnailUrl: string, developmentThumbnailUrl?: string) {
  return {
    success: true,
    data: {
      kind: 'thumbnail',
      thumbnailUrl,
      ...(developmentThumbnailUrl ? { developmentThumbnailUrl } : {}),
    },
  }
}

function markImageLoaded(image: HTMLImageElement, source: string) {
  Object.defineProperty(image, 'naturalWidth', { configurable: true, value: 160 })
  Object.defineProperty(image, 'currentSrc', { configurable: true, value: source })
}

function mountForegroundCover(
  source: string,
  coverKey: string,
  settings: { manualCover?: boolean; autoPreviewEnabled?: boolean; resourcePath?: string } = {},
) {
  const wrapper = mount(MediaCardCover, {
    props: {

      coverKey,
      source,
      resourcePath: settings.resourcePath ?? '',
      manualCover: settings.manualCover ?? true,
      autoPreviewEnabled: settings.autoPreviewEnabled ?? false,
    },
    slots: {
      default: ({
        coverKey: slotCoverKey,
        coverImageAttributes,
        handleCoverLoad,
        handleCoverError,
      }: {
        coverKey: string
        coverImageAttributes: Record<string, unknown>
        handleCoverLoad: (event: Event, key: string) => void
        handleCoverError: (event: Event, key: string) => void
      }) => h('img', {
        ...coverImageAttributes,
        onLoad: (event: Event) => handleCoverLoad(event, slotCoverKey),
        onError: (event: Event) => handleCoverError(event, slotCoverKey),
      }),
    },
  })
  mounted.push(wrapper)
  return wrapper
}

function makeDeferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

async function flushPreviewDispatch() {
  await new Promise(resolve => setTimeout(resolve, 24))
  await flushPromises()
}

beforeEach(() => {
  previousElectronApi = window.electronAPI
  previousIntersectionObserver = Object.getOwnPropertyDescriptor(window, 'IntersectionObserver')
  previousLocation = Object.getOwnPropertyDescriptor(window, 'location')
  previousDisguiseSetting = window.localStorage.getItem('butter-manager-settings')
  window.localStorage.setItem('butter-manager-settings', JSON.stringify({ disguiseMode: false }))
  Object.defineProperty(window, 'IntersectionObserver', {
    configurable: true,
    value: FakeIntersectionObserver,
  })
  previewApi = vi.fn().mockResolvedValue(formatResult('ZIP'))
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value: { getResourcePreview: previewApi },
  })
  __resetThemeAssetsForTest()
})

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  __resetThemeAssetsForTest()
  if (previousElectronApi === undefined) delete (window as Window & { electronAPI?: Window['electronAPI'] }).electronAPI
  else Object.defineProperty(window, 'electronAPI', { configurable: true, writable: true, value: previousElectronApi })
  if (previousIntersectionObserver) {
    Object.defineProperty(window, 'IntersectionObserver', previousIntersectionObserver)
  } else {
    delete (window as Window & { IntersectionObserver?: typeof IntersectionObserver }).IntersectionObserver
  }
  if (previousLocation) Object.defineProperty(window, 'location', previousLocation)
  if (previousDisguiseSetting === null) window.localStorage.removeItem('butter-manager-settings')
  else window.localStorage.setItem('butter-manager-settings', previousDisguiseSetting)
  vi.restoreAllMocks()
})

describe('MediaCard automatic preview renderer', () => {
  it('emits preview dimensions and reuses them when the same cover remounts', async () => {
    const props = { coverIdentity: 'warm-ratio-fixture', resourcePath: 'C:\\library\\portrait.png' }
    previewApi.mockResolvedValue({ success: true, data: {
      kind: 'thumbnail', thumbnailUrl: 'file:///C:/cache/portrait.jpg', aspectRatio: 0.625,
    } })
    const first = mount(MediaCardCover, { props })
    mounted.push(first)
    FakeIntersectionObserver.triggerVisible()
    await flushPreviewDispatch()
    expect(first.emitted('aspect-ratio-change')).toEqual([[0.625]])
    const warm = mount(MediaCardCover, { props })
    mounted.push(warm)
    expect(warm.emitted('aspect-ratio-change')).toEqual([[0.625]])
    await warm.setProps({ coverIdentity: '' })
    expect(warm.emitted('aspect-ratio-change')).toEqual([[0.625]])
    const revised = mount(MediaCardCover, { props: { ...props, coverKey: 'replacement', previewRevision: 2 } })
    mounted.push(revised)
    expect(revised.emitted('aspect-ratio-change')).toBeUndefined()
  })

  it('uses intrinsic dimensions only from a current, ready foreground cover', async () => {
    const wrapper = mount(MediaCardCover, {
      props: {
        coverIdentity: 'foreground-ratio-fixture', coverKey: 'foreground-key',
        foregroundReady: false, source: 'file:///C:/library/placeholder.png',
      },
      slots: {
        default: ({ coverKey, coverImageAttributes, handleCoverLoad }: {
          coverKey: string
          coverImageAttributes: Record<string, unknown>
          handleCoverLoad: (event: Event, key: string) => void
        }) => h('img', { ...coverImageAttributes, onLoad: (event: Event) => handleCoverLoad(event, coverKey) }),
      },
    })
    mounted.push(wrapper)
    const image = wrapper.get('img')
    let loadedSource = 'file:///C:/library/placeholder.png'
    Object.defineProperties(image.element, {
      currentSrc: { get: () => loadedSource }, naturalWidth: { value: 450 }, naturalHeight: { value: 800 },
    })
    await image.trigger('load')
    expect(wrapper.emitted('aspect-ratio-change')).toBeUndefined()
    await wrapper.setProps({ foregroundReady: true, source: 'file:///C:/library/real.png' })
    await image.trigger('load')
    expect(wrapper.emitted('aspect-ratio-change')).toBeUndefined()
    loadedSource = 'file:///C:/library/real.png'
    await image.trigger('load')
    expect(wrapper.emitted('aspect-ratio-change')).toEqual([[0.5625]])
  })

  it('handles the outer card hover boundary and unbinds when animation is disabled', async () => {
    vi.useFakeTimers()
    try {
      const fixture = { coverIdentity: 'footer-hover', animatedGifResourceId: 'footer-id', resourceType: 'singleImage', resourcePath: 'C:\\library\\footer.gif' }
      const wrapper = mount({
        props: { enabled: Boolean },
        render() {
          return h('article', { 'data-myhub-media-card': '' }, [
            h(MediaCardCover, { ...fixture, animateGifOnHover: this.enabled }), h('footer', 'Title'),
          ])
        },
      }, { props: { enabled: true } })
      mounted.push(wrapper)
      const card = wrapper.get('article')
      await card.trigger('pointerenter', { pointerType: 'mouse' })
      await vi.advanceTimersByTimeAsync(260)
      expect(previewApi).toHaveBeenCalledTimes(1)
      await card.trigger('pointerleave', { pointerType: 'mouse' })
      await wrapper.setProps({ enabled: false })
      await card.trigger('pointerenter', { pointerType: 'mouse' })
      await vi.advanceTimersByTimeAsync(260)
      expect(previewApi).toHaveBeenCalledTimes(1)
      await wrapper.setProps({ enabled: true })
      await card.trigger('pointerenter', { pointerType: 'mouse' })
      await vi.advanceTimersByTimeAsync(260)
      expect(previewApi).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('starts GIF hover at 260 ms, releases it on leave and ignores a late result', async () => {
    vi.useFakeTimers()
    try {
      const data = { kind: 'animated-gif', gifDataUrl: 'data:image/gif;base64,R0lGODlh' }
      previewApi.mockResolvedValue({ success: true, data })
      const wrapper = mount(MediaCardCover, { props: {
        coverIdentity: 'animated-hover-fixture', animatedGifResourceId: 'fixture-id', resourceType: 'singleImage',
        resourcePath: 'C:\\library\\picture.gif', animateGifOnHover: true,
        source: 'file:///C:/library/picture.gif',
      } })
      mounted.push(wrapper)
      await wrapper.trigger('pointerenter', { pointerType: 'touch' })
      await vi.advanceTimersByTimeAsync(260)
      expect(previewApi).not.toHaveBeenCalled()
      await wrapper.trigger('pointerenter', { pointerType: 'mouse' })
      await vi.advanceTimersByTimeAsync(259)
      expect(previewApi).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(previewApi).toHaveBeenCalledWith({
        resourcePath: 'C:\\library\\picture.gif', resourceType: 'singleImage', resourceId: 'fixture-id', animatedGif: true,
      })
      expect(wrapper.find('img').attributes('src')).toBe(data.gifDataUrl)
      await wrapper.trigger('pointerleave', { pointerType: 'mouse' })
      expect(wrapper.find('img').exists()).toBe(false)
      const late = makeDeferred<{ success: true; data: typeof data }>()
      previewApi.mockReturnValue(late.promise)
      await wrapper.trigger('pointerenter', { pointerType: 'mouse' })
      await vi.advanceTimersByTimeAsync(260)
      await wrapper.setProps({ manualCover: true })
      late.resolve({ success: true, data })
      await flushPromises()
      expect(wrapper.find('img').exists()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
  it('renders the shared native format plate in legacy, resource-library, and aggregate-readonly cards', async () => {
    const path = 'C:\\library\\archive.zip '
    const binding = previewInput(path).storageBinding
    const cards = (['legacy', 'resource-library', 'aggregate-readonly'] as const).map(mode => (
      mountMediaCard(mode, {
        id: `preview-${mode}`,
        name: 'Archive',
        resourcePath: path,
        coverPath: '',
        storageBinding: binding,
        tags: [],
      })
    ))

    FakeIntersectionObserver.triggerVisible()
    await flushPreviewDispatch()

    for (const card of cards) {
      expect(card.find('.media-format-plate__badge').text()).toBe('ZIP')
      expect(card.find('.media-format-plate__file--folded').exists()).toBe(true)
    }
    expect(previewApi).toHaveBeenCalledTimes(3)
    const actualInput = previewApi.mock.calls[0]?.[0] as { resourcePath: string; storageBinding: unknown }
    expect(actualInput.resourcePath).toBe(path)
    expect(actualInput.storageBinding).toEqual(binding)
    expect(actualInput.storageBinding).not.toBe(binding)

    const icon = cards[0]!.find('.media-format-plate__icon img')
    expect(icon.exists()).toBe(false)
    expect(cards[0]!.find('.media-format-plate__icon svg').exists()).toBe(true)
  })

  it.each([
    ['EXE', 'executable', true],
    ['SQL', 'code', true],
    ['JSON', 'data', true],
    ['FOLDER', 'data', false],
    ['MP3', 'media', false],
  ])('applies the folded file plate for the right %s preview', async (badge, category, folded) => {
    const result = formatResult(badge)
    previewApi.mockResolvedValueOnce({
      ...result,
      data: { ...result.data, formatCategory: category },
    })
    const card = mountMediaCard('resource-library', {
      id: badge,
      name: badge,
      resourcePath: `C:/library/resource.${badge.toLowerCase()}`,
      coverPath: '',
      tags: [],
    })

    FakeIntersectionObserver.triggerVisible()
    await flushPreviewDispatch()

    expect(card.get('.media-format-plate__badge').text()).toBe(badge)
    expect(card.get('.media-format-plate__file').classes()).toContain(`media-format-plate__file--${category}`)
    expect(card.find('.media-format-plate__file--folded').exists()).toBe(folded)
  })

  it('keeps manual covers and empty-path defaults without preview IPC, and hides a preview when disabled', async () => {
    const manual = mountMediaCard('legacy', {
      id: 'manual-cover',
      name: 'Manual cover',
      resourcePath: 'C:\\library\\manual.zip',
      coverPath: 'file:///manual-cover.png',
      tags: [],
    })
    const empty = mountMediaCard('resource-library', {
      id: 'empty-cover',
      name: 'Empty cover',
      resourcePath: '',
      coverPath: '',
      tags: [],
    })
    expect(manual.find('.media-image img').attributes('src')).toBe('file:///manual-cover.png')
    expect(empty.find('.media-image').classes()).toContain('media-image--default-cover')
    expect(previewApi).not.toHaveBeenCalled()

    const disguised = mount(MediaCardCover, {
      props: {
        coverKey: 'disguise-cover',
        source: 'file:///disguise-cover.png',
        resourcePath: 'C:\\library\\raw.zip',
        resourceType: 'other',
        manualCover: false,
        autoPreviewEnabled: false,
      },
      slots: {
        default: ({ coverImageAttributes }: { coverImageAttributes: Record<string, unknown> }) => h('img', {
          src: String(coverImageAttributes.src),
          alt: 'disguised',
        }),
      },
    })
    mounted.push(disguised)
    expect(disguised.find('.media-image img').attributes('src')).toBe('file:///disguise-cover.png')
    expect(previewApi).not.toHaveBeenCalled()
  })

  it('keeps one foreground across manual and automatic image loads', async () => {
    const previewSource = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='
    previewApi.mockResolvedValueOnce(thumbnailResult(previewSource))
    const automatic = mountMediaCard('resource-library', {
      id: 'automatic-preview-foreground',
      name: 'Automatic preview foreground',
      resourcePath: 'C:\\library\\preview.zip',
      coverPath: '',
      tags: [],
    })
    expect(automatic.findComponent(MediaCardCover).props('defaultCover')).toBe(true)
    FakeIntersectionObserver.triggerVisible()
    await flushPreviewDispatch()

    const automaticImage = automatic.get('.media-auto-preview-image')
    expect(automatic.find('.media-image__backdrop').exists()).toBe(false)
    markImageLoaded(automaticImage.element as HTMLImageElement, previewSource)
    await automaticImage.trigger('load')
    expect(automatic.findAll('.media-image > img')).toHaveLength(1)
    expect(automatic.get('.media-image').classes()).toContain('media-image--cover-loaded')

    await automaticImage.trigger('error')
    expect(automatic.find('.media-image__backdrop').exists()).toBe(false)
    expect(automatic.find('.media-auto-preview-image').exists()).toBe(false)

    previewApi.mockResolvedValueOnce(thumbnailResult(previewSource))
    const stableAutomatic = mount(MediaCardCover, {
      props: {
        coverKey: 'stable-automatic-cover',
        defaultCover: true,
        source: 'file:///fixtures/fallback-before-preview.png',
        resourcePath: 'C:\\library\\stable-preview.zip',
        resourceType: 'other',
        manualCover: false,
        autoPreviewEnabled: true,
      },
      slots: {
        default: ({ coverImageAttributes }: { coverImageAttributes: Record<string, unknown> }) => h('img', {
          src: String(coverImageAttributes.src),
          alt: 'fallback',
        }),
      },
    })
    mounted.push(stableAutomatic)
    FakeIntersectionObserver.triggerVisible()
    await flushPreviewDispatch()
    const stableImage = stableAutomatic.get('.media-auto-preview-image')
    markImageLoaded(stableImage.element as HTMLImageElement, previewSource)
    await stableImage.trigger('load')
    expect(stableAutomatic.get('.media-image > img').attributes('src')).toBe(previewSource)
    await stableAutomatic.setProps({ source: 'file:///fixtures/fallback-after-preview.png' })
    expect(stableAutomatic.get('.media-auto-preview-image').element).toBe(stableImage.element)
    expect(stableAutomatic.get('.media-image').classes()).toContain('media-image--cover-loaded')
    expect(stableAutomatic.get('.media-image > img').attributes('src')).toBe(previewSource)

    const manualSource = 'file:///fixtures/manual-cover.png'
    const manual = mountForegroundCover(manualSource, 'manual-foreground')
    const manualImage = manual.get('.media-image > img')
    expect(manual.find('.media-image__backdrop').exists()).toBe(false)
    markImageLoaded(manualImage.element as HTMLImageElement, manualSource)
    await manualImage.trigger('load')
    expect(manual.get('.media-image > img').attributes('src')).toBe(manualSource)
    await manualImage.trigger('error')
    expect(manual.get('.media-image').classes()).not.toContain('media-image--cover-loaded')

    const stableSource = 'file:///fixtures/website-icon.png'
    const stable = mountForegroundCover(stableSource, 'website-policy-toggle', {
      manualCover: false,
      autoPreviewEnabled: true,
    })
    const stablePolicyImage = stable.get('.media-image > img')
    markImageLoaded(stablePolicyImage.element as HTMLImageElement, stableSource)
    await stablePolicyImage.trigger('load')
    expect(stable.get('.media-image').classes()).toContain('media-image--cover-loaded')
    await stable.setProps({ autoPreviewEnabled: false })
    expect(stable.find('.media-image__backdrop').exists()).toBe(false)
    expect(stable.get('.media-image').classes()).toContain('media-image--cover-loaded')

    for (const source of [
      'https://cdn.example.test/cover.png',
      'file:///fixtures/cover-placeholder.svg',
      'file:///app/public/themes/b/covers/novel.svg',
    ]) {
      const unqualified = mountForegroundCover(source, `blocked-${source}`)
      const image = unqualified.get('.media-image > img')
      markImageLoaded(image.element as HTMLImageElement, source)
      await image.trigger('load')
      expect(unqualified.find('.media-image__backdrop').exists()).toBe(false)
      expect(unqualified.findAll('.media-image > img')).toHaveLength(1)
    }
  })


  it('ignores detached slot-image loads and errors after a preview replaces the cover', async () => {
    const previewSource = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='
    previewApi.mockResolvedValueOnce(thumbnailResult(previewSource))
    const wrapper = mount(MediaCardCover, {
      props: {
        coverKey: 'stale-slot-cover',
        defaultCover: true,
        source: 'file:///fixtures/stale-slot-fallback.png',
        resourcePath: 'C:\\library\\stale-slot.zip',
        resourceType: 'other',
        manualCover: false,
        autoPreviewEnabled: true,
      },
      slots: {
        default: ({
          coverKey: slotCoverKey,
          coverImageAttributes,
          handleCoverLoad,
          handleCoverError,
        }: {
          coverKey: string
          coverImageAttributes: Record<string, unknown>
          handleCoverLoad: (event: Event, key: string) => void
          handleCoverError: (event: Event, key: string) => void
        }) => h('img', {
          ...coverImageAttributes,
          alt: 'stale slot cover',
          onLoad: (event: Event) => handleCoverLoad(event, slotCoverKey),
          onError: (event: Event) => handleCoverError(event, slotCoverKey),
        }),
      },
    })
    mounted.push(wrapper)
    const staleSlotImage = wrapper.get('.media-image img').element as HTMLImageElement

    FakeIntersectionObserver.triggerVisible()
    await flushPreviewDispatch()
    expect(staleSlotImage.parentElement).toBeNull()

    const previewImage = wrapper.get('.media-auto-preview-image')
    markImageLoaded(previewImage.element as HTMLImageElement, previewSource)
    await previewImage.trigger('load')
    expect(wrapper.get('.media-image > img').attributes('src')).toBe(previewSource)

    markImageLoaded(staleSlotImage, 'file:///fixtures/stale-slot-fallback.png')
    staleSlotImage.dispatchEvent(new Event('load'))
    staleSlotImage.dispatchEvent(new Event('error'))
    await flushPromises()

    expect(wrapper.get('.media-image').classes()).toContain('media-image--cover-loaded')
    expect(wrapper.get('.media-image > img').attributes('src')).toBe(previewSource)
    expect(wrapper.emitted('cover-error')).toHaveLength(1)
  })

  it('uses an explicit single-image coverPath while retaining the original image as the default', () => {
    const explicit = mountMediaCard('resource-library', {
      id: 'single-image-explicit-cover',
      name: 'Explicit single-image cover',
      resourcePath: 'C:\\library\\original-image.png',
      coverPath: 'file:///library/explicit-cover.png',
      tags: [],
    }, 'singleimage')
    const original = mountMediaCard('resource-library', {
      id: 'single-image-original-cover',
      name: 'Original single-image cover',
      resourcePath: 'file:///library/original-image.png',
      coverPath: '',
      tags: [],
    }, 'singleimage')

    expect(explicit.find('.media-image img').attributes('src')).toBe('file:///library/explicit-cover.png')
    expect(explicit.findComponent(MediaCardCover).props('manualCover')).toBe(true)
    expect(original.find('.media-image img').attributes('src')).toBe('file:///library/original-image.png')
    expect(original.findComponent(MediaCardCover).props('manualCover')).toBe(false)
    FakeIntersectionObserver.triggerVisible()
    expect(previewApi).not.toHaveBeenCalled()
  })

  it('ignores stale A→B→A responses and late image errors, then hides the preview in disguise mode', async () => {
    const deferredB = makeDeferred<ReturnType<typeof thumbnailResult>>()
    previewApi
      .mockResolvedValueOnce(thumbnailResult('data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='))
      .mockReturnValueOnce(deferredB.promise)
      .mockResolvedValueOnce(thumbnailResult('data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='))
    const wrapper = mount(MediaCardCover, {
      props: {
        coverKey: 'source-A-1',
        defaultCover: true,
        source: 'file:///fallback.png',
        resourcePath: 'C:\\library\\A.zip',
        resourceType: 'other',
        manualCover: false,
        autoPreviewEnabled: true,
      },
      slots: {
        default: ({ coverImageAttributes }: { coverImageAttributes: Record<string, unknown> }) => h('img', {
          src: String(coverImageAttributes.src),
          alt: 'fallback',
        }),
      },
    })
    mounted.push(wrapper)

    FakeIntersectionObserver.triggerVisible()
    await flushPreviewDispatch()
    const staleImage = wrapper.find('.media-auto-preview-image').element as HTMLImageElement

    await wrapper.setProps({ coverKey: 'source-B', resourcePath: 'C:\\library\\B.zip' })
    FakeIntersectionObserver.triggerVisible()
    await flushPreviewDispatch()
    expect(previewApi).toHaveBeenCalledTimes(2)

    await wrapper.setProps({ coverKey: 'source-A-2', resourcePath: 'C:\\library\\A.zip' })
    FakeIntersectionObserver.triggerVisible()
    await flushPreviewDispatch()
    const currentImage = wrapper.find('.media-auto-preview-image')
    expect(currentImage.exists()).toBe(true)
    expect(previewApi).toHaveBeenCalledTimes(3)

    staleImage.dispatchEvent(new Event('error'))
    await flushPromises()
    expect(wrapper.find('.media-auto-preview-image').exists()).toBe(true)
    expect(wrapper.find('.media-auto-preview-image').attributes('src')).toBe('data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=')

    deferredB.resolve(thumbnailResult('data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='))
    await flushPromises()
    expect(wrapper.find('.media-auto-preview-image').exists()).toBe(true)

    await wrapper.setProps({ autoPreviewEnabled: false })
    expect(wrapper.find('.media-auto-preview-image').exists()).toBe(false)
    expect(wrapper.find('.media-image img').attributes('src')).toBe('file:///fallback.png')
    expect(previewApi).toHaveBeenCalledTimes(3)
  })

  it('renders only local file thumbnails with an optional integer version and safe raster data URLs', async () => {
    const acceptedUrls = [
      'file:///C:/library/cache/page-1.jpg',
      'file:///C:/library/cache/page-2.jpg?v=42',
      'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=',
    ]
    const cards = acceptedUrls.map((thumbnailUrl, index) => {
      previewApi.mockResolvedValueOnce(thumbnailResult(thumbnailUrl))
      return mountMediaCard('legacy', {
        id: `local-preview-${index}`,
        name: `Local preview ${index}`,
        resourcePath: `C:\\library\\local-${index}.zip`,
        coverPath: '',
        tags: [],
      })
    })

    FakeIntersectionObserver.triggerVisible()
    await flushPreviewDispatch()

    cards.forEach((card, index) => {
      expect(card.find('.media-auto-preview-image').attributes('src')).toBe(acceptedUrls[index])
    })
  })

  it('uses the dev capability only for local file thumbnails on exact Vite origins', async () => {
    const thumbnailUrl = 'file:///C:/library/cache/preview.jpg?v=42'
    const validDevelopmentUrl = 'myhub-preview://cache/123e4567-e89b-42d3-a456-426614174000'
    const cases = [
      { origin: 'http://localhost:5173', developmentUrl: validDevelopmentUrl, expected: validDevelopmentUrl },
      { origin: 'http://127.0.0.1:5173', developmentUrl: validDevelopmentUrl, expected: validDevelopmentUrl },
      { origin: 'http://localhost:5173', developmentUrl: 'myhub-preview://cache/not-a-token', expected: thumbnailUrl },
      { origin: 'http://localhost:5174', developmentUrl: validDevelopmentUrl, expected: thumbnailUrl },
      { origin: 'http://localhost:5173.evil.invalid', developmentUrl: validDevelopmentUrl, expected: thumbnailUrl },
    ]

    for (const [index, item] of cases.entries()) {
      Object.defineProperty(window, 'location', { configurable: true, value: { origin: item.origin } })
      previewApi.mockResolvedValueOnce(thumbnailResult(thumbnailUrl, item.developmentUrl))
      const wrapper = mount(MediaCardCover, {
        props: {
          coverKey: `dev-transport-${index}`,
          source: 'file:///fallback.png',
          resourcePath: `C:\\library\\dev-transport-${index}.zip`,
        },
        slots: {
          default: ({ coverImageAttributes }: { coverImageAttributes: Record<string, unknown> }) => h('img', {
            src: String(coverImageAttributes.src),
            alt: 'fallback',
          }),
        },
      })
      mounted.push(wrapper)

      FakeIntersectionObserver.triggerVisible()
      await flushPreviewDispatch()
      expect(wrapper.find('.media-auto-preview-image').attributes('src')).toBe(item.expected)
    }
  })

  it('rejects remote, IP, UNC, unsupported-scheme, SVG, and malformed-version preview URLs', async () => {
    const blockedUrls = [
      'https://example.invalid/thumb.png',
      'http://127.0.0.1/thumb.png',
      'file://192.168.1.8/share/thumb.png',
      'file://nas/share/thumb.png',
      'file:////server/share/thumb.png',
      'archive://bundle/thumb.png',
      'blob:https://example.invalid/thumb.png',
      'data:image/svg+xml;base64,PHN2Zz4=',
      'file:///C:/thumb.png?v=latest',
      'file:///C:/thumb.png?v=4&other=1',
    ]
    const cards = blockedUrls.map((thumbnailUrl, index) => {
      previewApi.mockResolvedValueOnce(thumbnailResult(thumbnailUrl))
      return mountMediaCard('legacy', {
        id: `blocked-preview-${index}`,
        name: `Blocked preview ${index}`,
        resourcePath: `C:\\library\\blocked-${index}.zip`,
        coverPath: '',
        tags: [],
      })
    })

    FakeIntersectionObserver.triggerVisible()
    await flushPreviewDispatch()

    for (const card of cards) {
      expect(card.find('.media-auto-preview-image').exists()).toBe(false)
      expect(card.find('.media-format-plate').exists()).toBe(false)
    }
  })

  it('does not request previews for remote, UNC, URL-scheme, or relative resource paths', async () => {
    const blockedPaths = [
      'https://example.invalid/archive.zip',
      'file:///C:/library/archive.zip',
      '\\\\server\\share\\archive.zip',
      '//192.168.1.8/share/archive.zip',
      'archive://bundle/archive.zip',
      '192.168.1.8/share/archive.zip',
      'data:image/png;base64,AAAA',
      'relative/archive.zip',
    ]
    for (const [index, resourcePath] of blockedPaths.entries()) {
      mountMediaCard('legacy', {
        id: `blocked-path-${index}`,
        name: `Blocked path ${index}`,
        resourcePath,
        coverPath: '',
        tags: [],
      })
    }

    FakeIntersectionObserver.triggerVisible()
    await flushPreviewDispatch()

    expect(previewApi).not.toHaveBeenCalled()
  })

  it('batches same-frame visible cards and preserves result alignment', async () => {
    const batchApi = vi.fn(async (inputs: Array<{ resourcePath: string }>) => (
      inputs.map(input => formatResult(input.resourcePath.endsWith('.zip') ? 'ZIP' : 'CBZ'))
    ))
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      writable: true,
      value: { getResourcePreview: previewApi, getResourcePreviewsBatch: batchApi },
    })
    const cards = ['first.zip', 'second.cbz', 'third.zip'].map((fileName, index) => mountMediaCard('legacy', {
      id: `batch-preview-${index}`,
      name: `Batch preview ${index}`,
      resourcePath: `C:\\library\\${fileName}`,
      coverPath: '',
      tags: [],
    }))

    FakeIntersectionObserver.triggerVisible()
    await flushPreviewDispatch()

    expect(batchApi).toHaveBeenCalledTimes(1)
    expect(batchApi.mock.calls[0]?.[0]).toHaveLength(3)
    expect(previewApi).not.toHaveBeenCalled()
    expect(cards.map(card => card.find('.media-format-plate__badge').text())).toEqual(['ZIP', 'CBZ', 'ZIP'])
  })

  it('caps each preview batch at 64 inputs', async () => {
    const firstBatch = makeDeferred<Array<ReturnType<typeof formatResult>>>()
    let activeBatchCalls = 0
    let maximumActiveBatchCalls = 0
    let batchCallCount = 0
    const batchApi = vi.fn((inputs: Array<{ resourcePath: string }>) => {
      batchCallCount += 1
      activeBatchCalls += 1
      maximumActiveBatchCalls = Math.max(maximumActiveBatchCalls, activeBatchCalls)
      const complete = () => { activeBatchCalls -= 1 }
      if (batchCallCount === 1) return firstBatch.promise.finally(complete)
      return Promise.resolve(inputs.map(() => formatResult('ZIP'))).finally(complete)
    })
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      writable: true,
      value: { getResourcePreview: previewApi, getResourcePreviewsBatch: batchApi },
    })
    for (let index = 0; index < 65; index += 1) {
      mountMediaCard('legacy', {
        id: `batch-cap-${index}`,
        name: `Batch cap ${index}`,
        resourcePath: `C:\\library\\cap-${index}.zip`,
        coverPath: '',
        tags: [],
      })
    }

    FakeIntersectionObserver.triggerVisible()
    await flushPreviewDispatch()

    expect(batchApi).toHaveBeenCalledTimes(1)
    expect(batchApi.mock.calls.map(([inputs]) => inputs.length)).toEqual([64])
    expect(maximumActiveBatchCalls).toBe(1)

    firstBatch.resolve(Array.from({ length: 64 }, () => formatResult('ZIP')))
    await flushPreviewDispatch()

    expect(batchApi).toHaveBeenCalledTimes(2)
    expect(batchApi.mock.calls.map(([inputs]) => inputs.length)).toEqual([64, 1])
    expect(maximumActiveBatchCalls).toBe(1)
  })

  it('cancels before-flush scroll exits and unmounts, then allows a visible reentry', async () => {
    vi.useFakeTimers()
    try {
      const wrapper = mount(MediaCardCover, {
        props: {
          coverKey: 'visibility-cover',
          source: 'file:///fallback.png',
          resourcePath: 'C:\\library\\visibility.zip',
        },
        slots: {
          default: ({ coverImageAttributes }: { coverImageAttributes: Record<string, unknown> }) => h('img', {
            src: String(coverImageAttributes.src),
            alt: 'fallback',
          }),
        },
      })
      mounted.push(wrapper)
      const target = wrapper.get('.media-image').element

      FakeIntersectionObserver.triggerIntersection(target, true)
      await vi.advanceTimersByTimeAsync(15)
      expect(previewApi).not.toHaveBeenCalled()

      FakeIntersectionObserver.triggerIntersection(target, false)
      expect(FakeIntersectionObserver.instances.some(observer => observer.targets.has(target))).toBe(true)
      await vi.advanceTimersByTimeAsync(1)
      expect(previewApi).not.toHaveBeenCalled()

      FakeIntersectionObserver.triggerIntersection(target, true)
      await vi.advanceTimersByTimeAsync(16)
      await flushPromises()
      expect(previewApi).toHaveBeenCalledTimes(1)
      expect(FakeIntersectionObserver.instances.some(observer => observer.targets.has(target))).toBe(false)

      const unmounted = mount(MediaCardCover, {
        props: {
          coverKey: 'unmounted-cover',
          source: 'file:///fallback.png',
          resourcePath: 'C:\\library\\unmounted.zip',
        },
        slots: {
          default: ({ coverImageAttributes }: { coverImageAttributes: Record<string, unknown> }) => h('img', {
            src: String(coverImageAttributes.src),
            alt: 'fallback',
          }),
        },
      })
      mounted.push(unmounted)
      const unmountedTarget = unmounted.get('.media-image').element
      FakeIntersectionObserver.triggerIntersection(unmountedTarget, true)
      unmounted.unmount()
      expect(FakeIntersectionObserver.instances.some(observer => observer.targets.has(unmountedTarget))).toBe(false)
      await vi.advanceTimersByTimeAsync(16)
      expect(previewApi).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('renders text excerpts as plain, restrained format previews with one badge', async () => {
    previewApi.mockResolvedValueOnce({
      success: true,
      data: {
        kind: 'format',
        iconDataUrl: null,
        formatBadge: 'TXT',
        formatCategory: 'document',
        textExcerpt: 'A quiet opening line <b>remains plain text</b>.',
      },
    })
    const wrapper = mount(MediaCardCover, {
      props: {
        coverKey: 'excerpt-cover',
        source: 'file:///fallback.png',
        resourcePath: 'C:\\library\\excerpt.txt',
      },
      slots: {
        default: ({ coverImageAttributes }: { coverImageAttributes: Record<string, unknown> }) => h('img', {
          src: String(coverImageAttributes.src),
          alt: 'fallback',
        }),
      },
    })
    mounted.push(wrapper)

    FakeIntersectionObserver.triggerVisible()
    await flushPreviewDispatch()

    expect(wrapper.find('.media-format-plate--text').exists()).toBe(true)
    expect(wrapper.find('.media-format-plate__excerpt').text()).toBe('A quiet opening line <b>remains plain text</b>.')
    expect(wrapper.find('.media-format-plate__excerpt b').exists()).toBe(false)
    expect(wrapper.findAll('.media-format-plate__badge')).toHaveLength(1)
    expect(wrapper.find('.media-format-plate__badge').text()).toBe('TXT')
    expect(wrapper.find('.media-format-plate__icon').exists()).toBe(false)
  })
})
