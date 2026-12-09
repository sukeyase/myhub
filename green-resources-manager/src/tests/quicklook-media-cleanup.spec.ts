import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { ref } from 'vue'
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
  vi.restoreAllMocks()
})

describe('Quick Look media ownership cleanup', () => {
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
