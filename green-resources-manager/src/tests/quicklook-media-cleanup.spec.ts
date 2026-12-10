import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import QuickLookModal from '../components/QuickLookModal.vue'
import i18n from '../locales'
import type { QuickLookCurrentItem } from '../composables/useQuickLookContext'

const previewMocks = vi.hoisted(() => ({
  state: null as any,
  clear: vi.fn(),
  load: vi.fn(),
  dispose: vi.fn(),
}))

vi.mock('../composables/useQuickLookPreview', async () => {
  const vue = await import('vue')
  return {
    useQuickLookPreview: () => {
      previewMocks.state ??= vue.ref({
        kind: 'audio', loading: false, sourceUrl: 'blob:synthetic-audio', text: '',
        pdfBytes: null, extension: 'wav', fileSize: 64, message: '',
      })
      return { state: previewMocks.state, clear: previewMocks.clear, load: previewMocks.load, dispose: previewMocks.dispose }
    },
  }
})

const wrappers: VueWrapper[] = []

function audioItem(key: string, title: string): QuickLookCurrentItem {
  const resource = { id: key, resourceType: 'audio', resourcePath: `${key}.wav` }
  return { key, scope: 'favorites', item: resource, resource, resourceType: 'audio', title }
}

afterEach(() => {
  for (const wrapper of wrappers.splice(0).reverse()) wrapper.unmount()
  document.body.replaceChildren()
  previewMocks.state = null
  previewMocks.clear.mockReset()
  previewMocks.load.mockReset()
  previewMocks.dispose.mockReset()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('Quick Look media ownership cleanup', () => {
  it('zooms and restores an image inside Quick Look without using the explicit opener', async () => {
    const imageItem = (key: string): QuickLookCurrentItem => {
      const resource = { id: key, resourceType: 'singleImage', resourcePath: key + '.png' }
      return { key, scope: 'favorites', item: resource, resource, resourceType: 'singleImage', title: key }
    }
    const wrapper = mount(QuickLookModal, {
      attachTo: document.body,
      props: { visible: true, currentItem: imageItem('first'), currentIndex: 0, itemCount: 2 },
      global: { plugins: [i18n] },
    })
    wrappers.push(wrapper)
    previewMocks.state.value = { ...previewMocks.state.value, kind: 'image', sourceUrl: 'blob:synthetic-image' }
    await flushPromises()
    const image = wrapper.get<HTMLImageElement>('.quicklook-modal__image')
    vi.spyOn(image.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 245, 300))
    const stage = wrapper.get<HTMLElement>('.quicklook-modal__preview')
    vi.spyOn(stage.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 310))
    await image.trigger('dblclick', { clientX: 100, clientY: 150 })
    expect(wrapper.get('.quicklook-modal__image-zoom').attributes('aria-pressed')).toBe('true')
    expect(image.element.style.width).toBe('428.75px')
    expect(image.element.style.height).toBe('525px')
    expect(stage.element.style.height).toBe('310px')
    expect(wrapper.emitted('open')).toBeUndefined()
    await wrapper.get('.quicklook-modal__image').trigger('dblclick')
    expect(wrapper.get('.quicklook-modal__image-zoom').attributes('aria-pressed')).toBe('false')
    expect(image.element.style.width).toBe('')
    expect(stage.element.style.height).toBe('')
    await wrapper.get('.quicklook-modal__image').trigger('dblclick')
    await wrapper.setProps({ currentItem: imageItem('second'), currentIndex: 1 })
    expect(wrapper.get('.quicklook-modal__image-zoom').attributes('aria-pressed')).toBe('false')
    await wrapper.get('.quicklook-modal__button--primary').trigger('click')
    expect(wrapper.emitted('open')).toEqual([['internal']])
  })

  it('keeps media open past twelve seconds and preserves the native volume control across previews', async () => {
    vi.useFakeTimers()
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    const wrapper = mount(QuickLookModal, {
      attachTo: document.body,
      props: { visible: true, currentItem: audioItem('first-audio', 'First'), currentIndex: 0, itemCount: 2 },
      global: { plugins: [i18n] },
    })
    wrappers.push(wrapper)
    await flushPromises()
    const first = wrapper.get('audio').element
    first.volume = 0.3
    first.dispatchEvent(new Event('volumechange'))
    await vi.advanceTimersByTimeAsync(20_000)
    expect(pause).not.toHaveBeenCalled()
    await wrapper.setProps({ currentItem: audioItem('second-audio', 'Second'), currentIndex: 1 })
    expect(first.hasAttribute('src')).toBe(false)
    previewMocks.state.value = { ...previewMocks.state.value, sourceUrl: 'blob:second-audio' }
    await flushPromises()
    expect(wrapper.get('audio').element.volume).toBe(0.3)
  })

  it('pauses, removes src, and reloads the captured detached audio element when closing', async () => {
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
    const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)

    const wrapper = mount(QuickLookModal, {
      attachTo: document.body,
      props: {
        visible: true,
        currentItem: audioItem('audio-before-close', 'Synthetic audio'),
        currentIndex: 0,
        itemCount: 1,
        returnFocus: opener,
      },
      global: { plugins: [i18n] },
    })
    wrappers.push(wrapper)
    await flushPromises()
    const audio = wrapper.get('audio.quicklook-modal__audio').element as HTMLAudioElement
    expect(audio.getAttribute('src')).toBe('blob:synthetic-audio')

    await wrapper.setProps({ visible: false })
    await flushPromises()

    expect(audio.isConnected).toBe(false)
    expect(audio.hasAttribute('src')).toBe(false)
    expect(pause).toHaveBeenCalled()
    expect(load).toHaveBeenCalled()
    expect(document.activeElement).toBe(opener)
  })
})
