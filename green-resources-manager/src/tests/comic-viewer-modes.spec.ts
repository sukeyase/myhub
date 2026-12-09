import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import ComicViewer from '../components/ComicViewer.vue'

vi.mock('../composables/themeAssets/useThemeAssets', () => ({
  acquireThemeAssets: () => () => {},
  getThemePack: () => 'a',
}))

let viewer: VueWrapper | undefined

async function openReader(count = 6, initialPageIndex = 0) {
  viewer = mount(ComicViewer, {
    props: {
      visible: true,
      initialPageIndex,
      album: { name: 'Sample', resourceType: 'manga' },
      pages: Array.from({ length: count }, (_, index) => 'archive:///book.cbz#' + index + '.png'),
    },
    global: { stubs: { 'fun-button': { template: '<button><slot /></button>' }, AppIcon: true } },
  })
  await flushPromises()
  return viewer
}

function element<T extends HTMLElement>(selector: string): T {
  const result = document.querySelector<T>('.comic-viewer-overlay ' + selector)
  if (!result) throw new Error('Missing reader element ' + selector)
  return result
}

async function select(label: string, value: string) {
  const control = element<HTMLSelectElement>('[aria-label="' + label + '"]')
  control.value = value
  control.dispatchEvent(new Event('change', { bubbles: true }))
  await flushPromises()
}

function key(value: string) {
  element('.comic-viewer-content').dispatchEvent(new KeyboardEvent('keydown', {
    key: value, bubbles: true, cancelable: true,
  }))
}

beforeEach(() => localStorage.removeItem('comic-reader-preferences'))
afterEach(() => {
  viewer?.unmount()
  viewer = undefined
  vi.useRealTimers()
})

describe('comic reader mode controls', () => {
  it('preserves the selected page when changing modes and persists spread settings', async () => {
    const wrapper = await openReader(6, 2)
    await select('适应方式', 'width')
    expect(element('.comic-image').classList.contains('image-width')).toBe(true)
    await select('适应方式', 'original')
    expect(element('.comic-image').classList.contains('image-original')).toBe(true)
    await select('阅读模式', 'spread')
    await select('阅读方向', 'rtl')
    element<HTMLInputElement>('.reader-checkbox input').click()
    await flushPromises()
    const spread = element('.comic-spread')
    expect(spread.style.flexDirection).toBe('row-reverse')
    expect(Array.from(spread.querySelectorAll('img'), image => image.alt)).toEqual(['第 2 页', '第 3 页'])
    expect(wrapper.emitted('page-change')).toBeUndefined()
    key('ArrowRight')
    await flushPromises()
    expect(wrapper.emitted('page-change')).toEqual([[0]])
    expect(element('.comic-spread').querySelectorAll('img')).toHaveLength(1)
    wrapper.unmount()
    await openReader(6, 2)
    expect(element<HTMLSelectElement>('[aria-label="阅读模式"]').value).toBe('spread')
    expect(element<HTMLSelectElement>('[aria-label="阅读方向"]').value).toBe('rtl')
    expect(element<HTMLInputElement>('.reader-checkbox input').checked).toBe(true)
  })

  it('loads a bounded Webtoon neighborhood and preserves the visible offset after images resolve', async () => {
    const wrapper = await openReader(500, 250)
    await select('阅读模式', 'webtoon')
    const scroller = element('.webtoon-scroll')
    const rows = scroller.querySelectorAll<HTMLElement>('.webtoon-page')
    expect(rows).toHaveLength(500)
    expect(scroller.querySelectorAll('img')).toHaveLength(9)
    expect(rows[250].getAttribute('aria-current')).toBe('page')

    Object.defineProperty(scroller, 'clientHeight', { value: 600 })
    let extraHeight = 0
    rows.forEach((row, index) => {
      Object.defineProperties(row, {
        offsetTop: { get: () => index * 400 + (index > 251 ? extraHeight : 0) },
        offsetHeight: { get: () => 400 + (index === 251 ? extraHeight : 0) },
      })
    })
    scroller.scrollTop = 252 * 400 + 40
    scroller.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(wrapper.emitted('page-change')).toEqual([[252]])
    expect(rows[252].getAttribute('aria-current')).toBe('page')
    const image = rows[251].querySelector('img')!
    Object.defineProperties(image, {
      naturalWidth: { value: 200 },
      naturalHeight: { value: 600 },
    })
    image.dispatchEvent(new Event('load'))
    extraHeight = 200
    await nextTick()
    expect(scroller.scrollTop).toBe(252 * 400 + 240)
    scroller.dispatchEvent(new Event('scroll'))
    expect(wrapper.emitted('page-change')).toEqual([[252]])

    key('t')
    await nextTick()
    expect(document.querySelector('.sidebar-preview')).toBeNull()
    expect(document.querySelector('.comic-viewer-overlay.rail-hidden')).not.toBeNull()
    key('T')
    await nextTick()
    expect(element('.sidebar-preview')).toBeTruthy()
  })

  it('throttles paged wheel navigation and reserves modified wheel and double click for zoom', async () => {
    const wrapper = await openReader(20)
    const area = element('.main-reading-area')
    const wheel = (ctrlKey = false) => {
      const event = new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true })
      Object.defineProperty(event, 'ctrlKey', { value: ctrlKey })
      area.dispatchEvent(event)
    }
    wheel()
    wheel()
    await flushPromises()
    expect(wrapper.emitted('page-change')).toEqual([[1]])
    wheel(true)
    await nextTick()
    expect(element('.zoom-level').textContent).toBe('75%')
    element('.comic-image').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await nextTick()
    expect(element('.zoom-level').textContent).toBe('100%')
    const image = element('.comic-image')
    const container = element('.comic-image-container')
    Object.defineProperties(image, {
      offsetWidth: { value: 400 },
      offsetHeight: { value: 400 },
      getBoundingClientRect: { value: () => ({ left: 0, top: 0, width: 400, height: 400 }) },
    })
    Object.defineProperties(container, {
      clientWidth: { value: 400 },
      clientHeight: { value: 400 },
    })
    image.dispatchEvent(new MouseEvent('dblclick', { clientX: 250, clientY: 100, bubbles: true }))
    await nextTick()
    expect(image.style.transform).toBe('translate3d(-50px, 100px, 0) scale(2)')
    expect(wrapper.emitted('page-change')).toEqual([[1]])
  })

  it('clears a tall page pan when changing fit or reading mode without changing the selection', async () => {
    const wrapper = await openReader(6, 2)
    await select('适应方式', 'width')
    const image = element('.comic-image')
    const container = element('.comic-image-container')
    Object.defineProperties(image, {
      offsetWidth: { value: 400 },
      offsetHeight: { value: 1200 },
      getBoundingClientRect: { value: () => ({ left: 0, top: 0, width: 400, height: 1200 }) },
    })
    Object.defineProperties(container, {
      clientWidth: { value: 400 },
      clientHeight: { value: 400 },
    })
    container.scrollTop = 200
    image.dispatchEvent(new MouseEvent('dblclick', { clientX: 200, clientY: 200, bubbles: true }))
    await nextTick()
    expect(image.style.transform).toBe('translate3d(0px, 400px, 0) scale(2)')
    await select('适应方式', 'fit')
    expect(image.style.transform).toBe('translate3d(0px, 0px, 0) scale(1)')
    expect(container.scrollTop).toBe(0)
    image.dispatchEvent(new MouseEvent('dblclick', { clientX: 200, clientY: 200, bubbles: true }))
    await select('阅读模式', 'spread')
    expect(element('.comic-spread').style.transform).toBe('translate3d(0px, 0px, 0) scale(1)')
    expect(element('.page-info strong').textContent).toBe('3')
    expect(wrapper.emitted('page-change')).toBeUndefined()
  })

  it('stops playback when making the current spread terminal with the cover option', async () => {
    const wrapper = await openReader(5, 3)
    await select('阅读模式', 'spread')
    vi.useFakeTimers()
    key(' ')
    await nextTick()
    expect(element('.slideshow-controls').classList.contains('slideshow-playing')).toBe(true)
    element<HTMLInputElement>('.reader-checkbox input').click()
    await nextTick()
    expect(element('.slideshow-controls').classList.contains('slideshow-playing')).toBe(false)
    await vi.advanceTimersByTimeAsync(6000)
    expect(wrapper.emitted('page-change')).toBeUndefined()
  })

  it('focuses the reader and returns focus to the opener on close', async () => {
    const opener = document.createElement('button')
    document.body.append(opener)
    try {
      opener.focus()
      const wrapper = await openReader()
      expect(document.activeElement).toBe(element('[role="dialog"]'))
      key('Escape')
      expect(wrapper.emitted('close')).toEqual([[]])
      await wrapper.setProps({ visible: false })
      expect(document.activeElement).toBe(opener)
    } finally {
      opener.remove()
    }
  })

  it.each([3, 5, 8])('advances after %d seconds, supports Space pause, and clears the timer on close', async (interval) => {
    const wrapper = await openReader()
    const control = element<HTMLSelectElement>('.slideshow-controls select')
    control.value = String(interval)
    control.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()
    vi.useFakeTimers()
    key(' ')
    await vi.advanceTimersByTimeAsync(interval * 1000 - 1)
    expect(wrapper.emitted('page-change')).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.emitted('page-change')).toEqual([[1]])
    key(' ')
    await vi.advanceTimersByTimeAsync(interval * 1000)
    expect(wrapper.emitted('page-change')).toEqual([[1]])
    key(' ')
    await wrapper.setProps({ visible: false })
    await vi.advanceTimersByTimeAsync(interval * 1000)
    expect(wrapper.emitted('page-change')).toEqual([[1]])
  })
})
