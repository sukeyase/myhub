import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import ePub from 'epubjs'
import EbookReader from '../components/epub-reader-v2/EbookReader.vue'
import { Novel } from '../configs/resources/novel'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const InstalledThemes = require('epubjs/lib/themes').default
const InstalledContents = require('epubjs/lib/contents').default

vi.mock('epubjs', () => ({ default: vi.fn() }))

function deferred<T>() {
  let settleResolve!: (value: T | PromiseLike<T>) => void
  let settleReject!: (reason?: unknown) => void
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    settleResolve = resolve
    settleReject = reject
  })
  const resolve = (value: T) => {
    if (settled) return
    settled = true
    settleResolve(value)
  }
  const reject = (reason?: unknown) => {
    if (settled) return
    settled = true
    settleReject(reason)
  }
  deferredCleanup.push(() => {
    if (!settled) resolve(undefined as T)
  })
  return { promise, resolve, reject }
}

const deferredCleanup: Array<() => void> = []
const mountedRoots = new Set<{ unmount: () => void }>()
const attachedHosts = new Set<HTMLElement>()

function createAttachedHost(): HTMLElement {
  const host = document.createElement('div')
  document.body.appendChild(host)
  attachedHosts.add(host)
  return host
}

function trackMount<T extends { unmount: () => void }>(wrapper: T): T {
  mountedRoots.add(wrapper)
  return wrapper
}

function unmountTracked<T extends { unmount: () => void }>(wrapper: T): void {
  wrapper.unmount()
  mountedRoots.delete(wrapper)
}

function makeEpubInstance(ready: Promise<unknown> = Promise.resolve()) {
  let currentCfi = 'initial'
  const listeners = new Map<string, (...args: unknown[]) => void>()
  const navigation = { toc: [{ label: 'Chapter 1', href: 'chapter-1.xhtml' }] }
  const locations = {
    generate: vi.fn(async () => []),
    percentageFromCfi: vi.fn((cfi: string) => {
      if (cfi === 'next') return 0.65
      if (cfi === 'previous') return 0.25
      return 0.1
    }),
    cfiFromPercentage: vi.fn(() => 'generated-cfi'),
  }
  const themes = {
    register: vi.fn(),
    select: vi.fn(),
    fontSize: vi.fn(),
    override: vi.fn(),
    removeOverride: vi.fn(),
  }
  const rendition = {
    display: vi.fn(async (target?: string) => { if (target) currentCfi = target }),
    on: vi.fn((name: string, callback: (...args: unknown[]) => void) => listeners.set(name, callback)),
    next: vi.fn(async () => { currentCfi = 'next' }),
    prev: vi.fn(async () => { currentCfi = 'previous' }),
    currentLocation: vi.fn(() => ({ start: { cfi: currentCfi }, atStart: currentCfi === 'initial', atEnd: currentCfi === 'end' })),
    themes,
    destroy: vi.fn(),
  }
  const resolvedTargets: Array<Element | null> = []
  const book: {
    ready: Promise<unknown>
    navigation: typeof navigation
    locations: typeof locations
    rendition: typeof rendition | undefined
    renderTo: ReturnType<typeof vi.fn<(target: string | Element) => typeof rendition>>
    destroy: ReturnType<typeof vi.fn<() => void>>
  } = {
    ready,
    navigation,
    locations,
    rendition: undefined,
    renderTo: vi.fn((target: string | Element) => {
      // Match epubjs's public target forms: resolve string IDs through the real DOM,
      // and preserve an Element target as the exact object supplied by the component.
      const resolved = typeof target === 'string' ? document.getElementById(target) : target
      resolvedTargets.push(resolved)
      book.rendition = rendition
      return rendition
    }),
    destroy: vi.fn(() => {
      const ownedRendition = book.rendition
      if (!ownedRendition) return
      ownedRendition.destroy()
      book.rendition = undefined
    }),
  }
  return { book, rendition, resolvedTargets,
    dispatch: (name: string, ...args: unknown[]) => listeners.get(name)?.(...args),
    relocate: (cfi: string) => { currentCfi = cfi; listeners.get('relocated')?.(rendition.currentLocation()) },
  }
}

type EpubInstance = ReturnType<typeof makeEpubInstance>

function installEpubFactory(factory: () => EpubInstance = () => makeEpubInstance()): EpubInstance[] {
  const instances: EpubInstance[] = []
  vi.mocked(ePub).mockImplementation(function () {
    const instance = factory()
    instances.push(instance)
    return instance.book as never
  })
  return instances
}

function mountReader(filePath = 'C:/fixtures/book.epub', options: Record<string, unknown> = {}) {
  return trackMount(mount(EbookReader, {
    props: { filePath, ...options },
    global: { stubs: { MenuBar: true, AppIcon: true } },
    attachTo: createAttachedHost(),
  }))
}

afterEach(async () => {
  for (const root of [...mountedRoots].reverse()) root.unmount()
  mountedRoots.clear()
  for (const release of deferredCleanup.splice(0)) release()
  await flushPromises()
  await nextTick()
  await flushPromises()
  for (const host of attachedHosts) host.remove()
  attachedHosts.clear()
  vi.mocked(ePub).mockReset()
  vi.restoreAllMocks()
})

describe('EbookReader instance lifecycle', () => {
  it('keeps paper ink readable without an initial color override and clears custom ink on paper changes', async () => {
    const instance = makeEpubInstance()
    installEpubFactory(() => instance)
    const wrapper = mountReader()
    await flushPromises()

    const reader = wrapper.vm as any
    expect(reader.themeList[0].style.body).toEqual({ color: '#000000', background: '#ffffff' })
    expect(instance.rendition.themes.override).not.toHaveBeenCalled()
    reader.setFontColor('#24465e')
    expect(instance.rendition.themes.override).toHaveBeenCalledExactlyOnceWith('color', '#24465e', true)
    const night = reader.themeList.findIndex((theme: any) => theme.name === '夜纸')
    reader.setTheme(night)
    expect(instance.rendition.themes.select).toHaveBeenLastCalledWith(reader.themeList[night].key)
    expect(instance.rendition.themes.removeOverride).toHaveBeenLastCalledWith('color')
    expect(reader.defaultFontColor).toBe('#edf2f6')

    unmountTracked(wrapper)
    const calls = instance.rendition.themes.removeOverride.mock.calls.length
    reader.setTheme(0)
    reader.setFontColor('#101820')
    expect(instance.rendition.themes.removeOverride).toHaveBeenCalledTimes(calls)
    expect(instance.rendition.themes.override).toHaveBeenCalledTimes(1)
  })

  it('round-trips white/night/white through installed epubjs body classes while inactive paper sheets stay injected', async () => {
    const instance = makeEpubInstance()
    const frame = document.createElement('iframe')
    createAttachedHost().appendChild(frame)
    const chapterDocument = frame.contentDocument!
    chapterDocument.head.innerHTML = '<style>body { background: #dce4e8; color: #334455; } p { color: #112233; }</style>'
    chapterDocument.body.innerHTML = '<p style="color:#112233">Book-authored ordinary copy</p>'
    // Use epubjs DOM/style methods without starting its unrelated page-layout observers.
    const contents = Object.assign(Object.create(InstalledContents.prototype), {
      document: chapterDocument, content: chapterDocument.body, window: frame.contentWindow,
    })
    const themes = new InstalledThemes({
      getContents: () => [contents], hooks: { content: { register: vi.fn() } },
    })
    instance.rendition.themes = themes
    installEpubFactory(() => instance)
    const wrapper = mountReader()
    await flushPromises()
    const reader = wrapper.vm as any
    const night = reader.themeList.findIndex((theme: any) => theme.name === '夜纸')
    const paper = () => {
      const body = frame.contentWindow!.getComputedStyle(chapterDocument.body)
      return [body.backgroundColor, body.color]
    }

    expect(chapterDocument.body.classList.contains('myhub-paper-white')).toBe(true)
    const authoredParagraphStyle = chapterDocument.querySelector('p')!.getAttribute('style')
    expect(paper()).toEqual(['#ffffff', '#000000'])
    reader.setTheme(night)
    expect(chapterDocument.body.classList.contains('myhub-paper-night')).toBe(true)
    expect(paper()).toEqual(['#202a34', '#edf2f6'])
    reader.setFontColor('#24465e')
    expect(paper().slice(1)).toEqual(['#24465e'])
    reader.setTheme(0)
    expect(reader.defaultTheme).toBe(0)
    expect(chapterDocument.body.classList.contains('myhub-paper-night')).toBe(false)
    expect(paper()).toEqual(['#ffffff', '#000000'])
    expect(chapterDocument.head.querySelectorAll('style').length).toBeGreaterThanOrEqual(3)
    for (const theme of reader.themeList) {
      expect(theme.key).toMatch(/^myhub-paper-[a-z]+$/)
      expect(Object.keys(themes._themes[theme.key].rules).every(selector => selector === (`body.${theme.key}`))).toBe(true)
    }
    // Removing the selected class exposes the book's CSS again: no unscoped paper rule remains.
    themes.select('default')
    expect(paper()).toEqual(['#dce4e8', '#334455'])
    expect(instance.rendition.currentLocation().start.cfi).toBe('initial')
    expect(chapterDocument.querySelector('p')!.getAttribute('style')).toBe(authoredParagraphStyle)
    expect(instance.book.destroy).not.toHaveBeenCalled()
  })

  it('enables chapter links and page navigation before progress locations are generated', async () => {
    const pendingLocations = deferred<unknown[]>()
    const instance = makeEpubInstance()
    instance.book.locations.generate.mockReturnValueOnce(pendingLocations.promise)
    installEpubFactory(() => instance)
    const wrapper = mountReader()

    await flushPromises()
    const slider = wrapper.get('input.progress')
    expect(slider.attributes('disabled')).toBeDefined()
    expect(wrapper.emitted('navigation-updated')?.[0]).toEqual([instance.book.navigation])
    const previous = wrapper.get<HTMLButtonElement>('.btn-prev').element
    const next = wrapper.get<HTMLButtonElement>('.btn-next')
    expect(previous.disabled).toBe(true)
    expect(next.element.disabled).toBe(false)

    await next.trigger('click')
    await flushPromises()
    expect(instance.rendition.next).toHaveBeenCalledTimes(1)
    expect(previous.disabled).toBe(false)
    expect(slider.attributes('disabled')).toBeDefined()

    wrapper.vm.jumpTo('chapter-2.xhtml')
    expect(instance.rendition.display).toHaveBeenLastCalledWith('chapter-2.xhtml')
    await flushPromises()
    instance.relocate('end')
    await nextTick()
    expect(next.element.disabled).toBe(true)
    expect(slider.attributes('disabled')).toBeDefined()

    pendingLocations.resolve([])
    await flushPromises()
    expect(slider.attributes('disabled')).toBeUndefined()
  })

  it('makes the owned chapter frame reachable and forwards only its live Escape key', async () => {
    const instance = makeEpubInstance()
    installEpubFactory(() => instance)
    const onReaderEscape = vi.fn()
    const wrapper = mountReader(undefined, { onReaderEscape })
    await flushPromises()

    const frame = document.createElement('iframe')
    wrapper.get('#read').element.appendChild(frame)
    instance.dispatch('rendered', null, { iframe: frame })
    expect(frame.getAttribute('tabindex')).toBe('0')

    const escape = new KeyboardEvent('keydown', { key: 'Escape' })
    instance.dispatch('keydown', new KeyboardEvent('keydown', { key: 'a' }))
    instance.dispatch('keydown', escape)
    expect(onReaderEscape).toHaveBeenCalledExactlyOnceWith(escape)

    unmountTracked(wrapper)
    instance.dispatch('keydown', escape)
    expect(onReaderEscape).toHaveBeenCalledExactlyOnceWith(escape)
  })

  it('does not initialize epubjs when unmounted before the mounted nextTick continuation', async () => {
    const instances = installEpubFactory()
    const wrapper = mountReader()

    unmountTracked(wrapper)
    await nextTick()
    await flushPromises()
    await nextTick()

    expect(vi.mocked(ePub)).not.toHaveBeenCalled()
    expect(instances).toHaveLength(0)
    expect(instances.flatMap((instance) => instance.book.renderTo.mock.calls)).toHaveLength(0)
  })

  it('destroys its book and rendition once and does not generate locations after late ready', async () => {
    const ready = deferred<unknown>()
    const instance = makeEpubInstance(ready.promise)
    const instances = installEpubFactory(() => instance)
    const wrapper = mountReader()

    await flushPromises()
    expect(instances).toHaveLength(1)
    expect(instance.book.renderTo).toHaveBeenCalledTimes(1)

    unmountTracked(wrapper)
    expect(instance.rendition.destroy).toHaveBeenCalledTimes(1)
    expect(instance.book.destroy).toHaveBeenCalledTimes(1)

    ready.resolve(undefined)
    await flushPromises()

    expect(instance.book.locations.generate).not.toHaveBeenCalled()
    expect(wrapper.emitted('navigation-updated') ?? []).toHaveLength(0)
    expect(wrapper.emitted('rendition-ready') ?? []).toHaveLength(0)
    expect(instance.rendition.destroy).toHaveBeenCalledTimes(1)
    expect(instance.book.destroy).toHaveBeenCalledTimes(1)
  })

  it('resolves each render target to its own container and keeps the other instance alive', async () => {
    const instances = installEpubFactory()
    const firstVisible = ref(true)
    const Host = defineComponent({
      setup() {
        return () => h('div', [
          firstVisible.value ? h(EbookReader, { key: 'first', filePath: 'first.epub' }) : null,
          h(EbookReader, { key: 'second', filePath: 'second.epub' }),
        ])
      },
    })
    const wrapper = trackMount(mount(Host, {
      global: { stubs: { MenuBar: true, AppIcon: true } },
      attachTo: createAttachedHost(),
    }))

    await flushPromises()

    const readers = wrapper.findAllComponents(EbookReader)
    expect(readers).toHaveLength(2)
    expect(instances).toHaveLength(2)
    const ownContainers = readers.map((reader) => reader.get('#read').element)
    expect(ownContainers[0]).not.toBe(ownContainers[1])
    expect(instances[0].resolvedTargets[0]).toBe(ownContainers[0])
    expect(instances[1].resolvedTargets[0]).toBe(ownContainers[1])
    expect(instances.every((instance) => instance.book.renderTo.mock.calls.length === 1)).toBe(true)

    firstVisible.value = false
    await nextTick()

    expect(instances[0].rendition.destroy).toHaveBeenCalledTimes(1)
    expect(instances[0].book.destroy).toHaveBeenCalledTimes(1)
    expect(instances[1].rendition.destroy).not.toHaveBeenCalled()
    expect(instances[1].book.destroy).not.toHaveBeenCalled()
  })

  it('uses a literal Windows file URL for EPUB names with reserved characters', async () => {
    installEpubFactory()
    mountReader('C:\\fixtures\\书 #100%.epub')

    await flushPromises()

    expect(ePub).toHaveBeenCalledWith('file:///C:/fixtures/%E4%B9%A6%20%23100%25.epub')
  })

  it('previews slider input and waits for the change event before jumping', async () => {
    const instances = installEpubFactory()
    const wrapper = mountReader()
    await flushPromises()
    const instance = instances[0]
    const slider = wrapper.get('.progress')
    const input = slider.element as HTMLInputElement
    input.value = '75'

    await slider.trigger('input')

    expect(wrapper.get('.page-info').text()).toBe('75%')
    expect(input.getAttribute('aria-valuetext')).toBe('75%')
    expect(input.style.getPropertyValue('--epub-progress')).toBe('75%')
    expect(instance.rendition.display).toHaveBeenCalledTimes(1)
    expect(instance.book.locations.cfiFromPercentage).not.toHaveBeenCalled()

    await slider.trigger('change')
    await flushPromises()

    expect(instance.book.locations.cfiFromPercentage).toHaveBeenCalledWith(0.75)
    expect(instance.rendition.display).toHaveBeenLastCalledWith('generated-cfi')
    expect(wrapper.get('.page-info').text()).toBe('10%')
  })


  it('keeps the ready, navigation, footer progress, next, and previous public contracts', async () => {
    const instance = makeEpubInstance()
    installEpubFactory(() => instance)
    const wrapper = mountReader()

    await flushPromises()

    expect(instance.book.locations.generate).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('navigation-updated')).toEqual([
      [instance.book.navigation],
      [instance.book.navigation],
    ])
    expect(wrapper.emitted('rendition-ready')).toEqual([[instance.rendition]])
    expect(wrapper.find('.reader-footer').exists()).toBe(true)
    expect((wrapper.get('.progress').element as HTMLInputElement).disabled).toBe(false)
    expect((wrapper.get('.btn-prev').element as HTMLButtonElement).disabled).toBe(true)
    expect((wrapper.get('.btn-next').element as HTMLButtonElement).disabled).toBe(false)

    await wrapper.get('.btn-next').trigger('click')
    await flushPromises()

    expect(instance.rendition.next).toHaveBeenCalledTimes(1)
    expect(wrapper.get('.page-info').text()).toBe('65%')
    expect((wrapper.get('.progress').element as HTMLInputElement).value).toBe('65')
    expect((wrapper.get('.btn-prev').element as HTMLButtonElement).disabled).toBe(false)

    await wrapper.get('.btn-prev').trigger('click')
    await flushPromises()

    expect(instance.rendition.prev).toHaveBeenCalledTimes(1)
    expect(wrapper.get('.page-info').text()).toBe('25%')
    expect((wrapper.get('.progress').element as HTMLInputElement).value).toBe('25')
    expect(wrapper.emitted('navigation-updated')).toHaveLength(2)
    expect(wrapper.emitted('rendition-ready')).toHaveLength(1)
  })
})


describe('EPUB durable resource position', () => {
  const savedCfi = 'epubcfi(/6/2!/4/8/1:42)'

  it('round trips CFI through the existing Novel JSON without changing authoritative TXT fields', () => {
    const novel = new Novel()
    novel.epubLocation.value = savedCfi
    novel.readProgress.value = 37
    novel.currentPage.value = 12
    const restored = Novel.fromJSON(novel.getSaveData()) as Novel
    expect(restored.epubLocation.value).toBe(savedCfi)
    expect(restored.readProgress.value).toBe(37)
    expect(restored.currentPage.value).toBe(12)
    expect((Novel.fromJSON({}) as Novel).epubLocation.value).toBe('')
  })

  it('restores a saved CFI and awaits the resource owner on flush', async () => {
    const instance = makeEpubInstance()
    installEpubFactory(() => instance)
    const write = deferred<void>()
    const saveLocation = vi.fn(() => write.promise)
    const wrapper = mountReader('one.epub', { initialLocation: savedCfi, saveLocation })
    await flushPromises()
    expect(instance.rendition.display).toHaveBeenCalledWith(savedCfi)
    expect(saveLocation).toHaveBeenCalledWith(savedCfi)
    let flushed = false
    const pending = (wrapper.vm as any).flushLocation().then(() => { flushed = true })
    await flushPromises()
    expect(flushed).toBe(false)
    write.resolve(undefined)
    await pending
    expect(flushed).toBe(true)
  })

  it('saves relocated positions and restores them on reopen', async () => {
    const instances = installEpubFactory()
    const novel = new Novel()
    const saveLocation = vi.fn(async (cfi: string) => { novel.epubLocation.value = cfi })
    const first = mountReader('one.epub', { saveLocation })
    await flushPromises()
    instances[0].relocate(savedCfi)
    await (first.vm as any).flushLocation()
    unmountTracked(first)
    const restored = Novel.fromJSON(novel.getSaveData()) as Novel
    mountReader('one.epub', { initialLocation: restored.epubLocation.value, saveLocation })
    await flushPromises()
    expect(instances[1].rendition.display).toHaveBeenCalledWith(savedCfi)
    const count = saveLocation.mock.calls.length
    instances[0].relocate('epubcfi(/6/4!/4/2:0)')
    await flushPromises()
    expect(saveLocation).toHaveBeenCalledTimes(count)
  })

  it('falls back to the start for a rejected stale CFI', async () => {
    const instance = makeEpubInstance()
    instance.rendition.display.mockRejectedValueOnce(new Error('missing chapter'))
    installEpubFactory(() => instance)
    mountReader('one.epub', { initialLocation: savedCfi })
    await flushPromises()
    expect(instance.rendition.display.mock.calls).toEqual([[savedCfi], []])
  })

  it('reports a failed flush and retries it without recording a false successful save', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const instance = makeEpubInstance()
    installEpubFactory(() => instance)
    const saveLocation = vi.fn().mockRejectedValue(new Error('disk full'))
    const wrapper = mountReader('one.epub', { initialLocation: savedCfi, saveLocation })
    await flushPromises()
    await expect((wrapper.vm as any).flushLocation()).rejects.toThrow('disk full')
    saveLocation.mockResolvedValue(undefined)
    await expect((wrapper.vm as any).flushLocation()).resolves.toBeUndefined()
    expect(saveLocation).toHaveBeenLastCalledWith(savedCfi)
  })
})
