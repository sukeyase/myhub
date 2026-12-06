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
}

const mounted: VueWrapper[] = []
let previousElectronApi: Window['electronAPI']
let previousIntersectionObserver: PropertyDescriptor | undefined
let previousDisguiseSetting: string | null = null
let previewApi: ReturnType<typeof vi.fn>

function mountMediaCard(mode: 'legacy' | 'resource-library' | 'aggregate-readonly', item: Record<string, unknown>) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(MediaCard, {
    props: {
      item,
      type: 'other',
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

function thumbnailResult(thumbnailUrl: string) {
  return {
    success: true,
    data: { kind: 'thumbnail', thumbnailUrl },
  }
}

function makeDeferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

beforeEach(() => {
  previousElectronApi = window.electronAPI
  previousIntersectionObserver = Object.getOwnPropertyDescriptor(window, 'IntersectionObserver')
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
  if (previousDisguiseSetting === null) window.localStorage.removeItem('butter-manager-settings')
  else window.localStorage.setItem('butter-manager-settings', previousDisguiseSetting)
  vi.restoreAllMocks()
})

describe('MediaCard automatic preview renderer', () => {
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
    await flushPromises()

    for (const card of cards) {
      expect(card.find('.media-format-plate__badge').text()).toBe('ZIP')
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
    await flushPromises()
    const staleImage = wrapper.find('.media-auto-preview-image').element as HTMLImageElement

    await wrapper.setProps({ coverKey: 'source-B', resourcePath: 'C:\\library\\B.zip' })
    FakeIntersectionObserver.triggerVisible()
    await flushPromises()
    expect(previewApi).toHaveBeenCalledTimes(2)

    await wrapper.setProps({ coverKey: 'source-A-2', resourcePath: 'C:\\library\\A.zip' })
    FakeIntersectionObserver.triggerVisible()
    await flushPromises()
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
})
