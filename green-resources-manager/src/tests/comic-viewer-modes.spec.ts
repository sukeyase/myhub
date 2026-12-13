import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import ComicViewer from '../components/ComicViewer.vue'

vi.mock('../composables/themeAssets/useThemeAssets', () => ({
  acquireThemeAssets: () => () => {},
  getThemePack: () => 'a',
}))

let viewer: VueWrapper | undefined

async function openReader(count = 6, initialPageIndex = 0, overrides: Record<string, unknown> = {}) {
  viewer = mount(ComicViewer, {
    props: {
      visible: true,
      initialPageIndex,
      album: { name: 'Sample', resourceType: 'manga' },
      pages: Array.from({ length: count }, (_, index) => 'archive:///book.cbz#' + index + '.png'),
      ...overrides,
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

async function setMode(modeIndex: number) {
  element<HTMLButtonElement>('.reader-segments button:nth-child(' + modeIndex + ')').click()
  await flushPromises()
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

describe('immersive reader', () => {
  it('reserves center clicks for chrome and reverses the two edge turn zones in RTL', async () => {
    const wrapper = await openReader(6, 2)
    vi.useFakeTimers()
    const stage = element('.main-reading-area')
    Object.defineProperty(stage, 'getBoundingClientRect', { value: () => ({ left: 0, width: 1000 }) })
    const clickAt = (clientX: number) => stage.dispatchEvent(new MouseEvent('click', { clientX, detail: 1, bubbles: true }))
    expect(element('.comic-viewer-header').hasAttribute('inert')).toBe(true)
    clickAt(500)
    await vi.advanceTimersByTimeAsync(500)
    expect(element('.comic-viewer-header').hasAttribute('inert')).toBe(false)
    clickAt(780)
    await vi.advanceTimersByTimeAsync(500)
    expect(wrapper.emitted('page-change')).toBeUndefined()
    clickAt(781)
    await vi.advanceTimersByTimeAsync(500)
    expect(wrapper.emitted('page-change')).toEqual([[3]])
    await select('阅读方向', 'rtl')
    clickAt(781)
    await vi.advanceTimersByTimeAsync(500)
    expect(wrapper.emitted('page-change')).toEqual([[3], [2]])
    clickAt(10)
    stage.dispatchEvent(new MouseEvent('dblclick', { clientX: 10, bubbles: true }))
    await vi.advanceTimersByTimeAsync(500)
    expect(wrapper.emitted('page-change')).toEqual([[3], [2]])
  })

  it('offers the first page for an authoritative resume and expires the notice after four seconds', async () => {
    vi.useFakeTimers()
    const wrapper = await openReader(6, 2, { resumedPageIndex: 2 })
    expect(element('.reader-resume').textContent).toContain('第 3 页')
    await vi.advanceTimersByTimeAsync(3999)
    expect(element('.reader-resume')).toBeTruthy()
    element<HTMLButtonElement>('.reader-resume button').click()
    expect(wrapper.emitted('page-change')).toEqual([[0]])
    await nextTick()
    expect(document.querySelector('.reader-resume')).toBeNull()
    await wrapper.setProps({ visible: false })
    await wrapper.setProps({ visible: true })
    await vi.advanceTimersByTimeAsync(4000)
    expect(document.querySelector('.reader-resume')).toBeNull()
  })

  it('keeps the loaded bookmark snapshot updated using add and delete acknowledgements', async () => {
    const listMediaBookmarks = vi.fn()
      .mockResolvedValueOnce({ ok: true, bookmarks: [{ id: 'old', pageIndex: 2, label: 'Old' }] })
      .mockResolvedValue({ ok: false })
    const addMediaBookmark = vi.fn().mockResolvedValue({
      ok: true, bookmark: { id: 'new', pageIndex: 1, label: 'New' },
    })
    const deleteMediaBookmark = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('electronAPI', { listMediaBookmarks, addMediaBookmark, deleteMediaBookmark })
    try {
      await openReader(3, 1, { boundAlbumId: 'album-id' })
      key('T')
      await flushPromises()
      const bookmarkLabels = () => Array.from(element<HTMLSelectElement>('.reader-bookmarks label:first-child select').options)
        .slice(1).map(option => option.textContent?.trim())
      key('B')
      await flushPromises()
      expect(bookmarkLabels()).toEqual(['第 2 页 · New', '第 3 页 · Old'])
      expect(element('[role="status"]').textContent).toContain('已添加书签')

      key('B')
      await flushPromises()
      expect(deleteMediaBookmark).toHaveBeenCalledWith({ resourceType: 'manga', resourceId: 'album-id', id: 'new' })
      expect(bookmarkLabels()).toEqual(['第 3 页 · Old'])
      expect(element('[role="status"]').textContent).toContain('已删除书签')
      expect(listMediaBookmarks).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('uses only the bound manga identity and selected page for bookmark and cover actions', async () => {
    const listMediaBookmarks = vi.fn().mockResolvedValue({
      ok: true, bookmarks: [{ id: 'one', pageIndex: 0, label: '' }, { id: 'three', pageIndex: 2, label: '' }],
    })
    const addMediaBookmark = vi.fn().mockResolvedValue({ ok: true, bookmark: { id: 'two', pageIndex: 1, label: '' } })
    const setMangaPageCover = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('electronAPI', { listMediaBookmarks, addMediaBookmark, setMangaPageCover })
    try {
      const wrapper = await openReader(3, 1, { pages: ['C:/book/1.png', 'C:/book/2.png', 'C:/book/3.png'] })
      key('B')
      expect(addMediaBookmark).not.toHaveBeenCalled()
      expect((document.querySelector('.reader-options-menu button:last-child')?.textContent ?? '')).not.toContain('设当前页')
      await wrapper.setProps({ boundAlbumId: 'album-id' })
      await flushPromises()
      key('B')
      await flushPromises()
      expect(addMediaBookmark).toHaveBeenCalledWith({
        resourceType: 'manga', resourceId: 'album-id', pageIndex: 1, label: '',
      })
      Array.from(document.querySelectorAll<HTMLButtonElement>('.reader-options-menu button'))
        .find(button => button.textContent?.includes('设当前页'))!.click()
      await flushPromises()
      expect(setMangaPageCover).toHaveBeenCalledWith({ resourceId: 'album-id', pageIndex: 1, pageName: '2.png' })
      key('T')
      await nextTick()
      const mark = element<HTMLSelectElement>('.reader-bookmarks select')
      mark.value = '0'
      mark.dispatchEvent(new Event('change', { bubbles: true }))
      expect(wrapper.emitted('page-change')).toEqual([[0]])
      await select('筛选页面', 'true')
      expect(Array.from(document.querySelectorAll('.thumbnail-item'), node => node.getAttribute('data-page-index')))
        .toEqual(['0', '1', '2'])
      element<HTMLButtonElement>('.thumbnail-item[data-page-index="2"]').click()
      await flushPromises()
      expect(wrapper.emitted('page-change')).toEqual([[0], [2]])
      expect(element('.reader-bookmark-action').getAttribute('aria-pressed')).toBe('true')
      await select('筛选页面', 'false')
      expect(document.querySelectorAll('.thumbnail-item')).toHaveLength(3)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('comic reader mode controls', () => {
  it('gives arrows in the mode control precedence over reader page navigation', async () => {
    const wrapper = await openReader(6, 2)
    const single = element('.reader-segments button:nth-child(1)')
    const continuous = element('.reader-segments button:nth-child(2)')
    single.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'ArrowRight', bubbles: true, cancelable: true,
    }))
    await flushPromises()
    expect(continuous.getAttribute('aria-pressed')).toBe('true')
    expect(wrapper.emitted('page-change')).toBeUndefined()
  })

  it('preserves the selected page when changing modes and persists spread settings', async () => {
    const wrapper = await openReader(6, 2)
    await select('适应方式', 'width')
    expect(element('.comic-image').classList.contains('image-width')).toBe(true)
    await select('适应方式', 'original')
    expect(element('.comic-image').classList.contains('image-original')).toBe(true)
    await setMode(3)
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
    expect(element('.reader-segments button:nth-child(3)').getAttribute('aria-pressed')).toBe('true')
    expect(element<HTMLSelectElement>('[aria-label="阅读方向"]').value).toBe('rtl')
    expect(element<HTMLInputElement>('.reader-checkbox input').checked).toBe(true)
  })

  it('loads a bounded Webtoon neighborhood and preserves the visible offset after images resolve', async () => {
    const wrapper = await openReader(500, 250)
    await setMode(2)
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

    expect(document.querySelector('.sidebar-preview')).toBeNull()
    key('t')
    await nextTick()
    expect(element('.sidebar-preview')).toBeTruthy()
    key('T')
    await nextTick()
    expect(document.querySelector('.comic-viewer-overlay.rail-hidden')).not.toBeNull()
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
    await setMode(3)
    expect(element('.comic-spread').style.transform).toBe('translate3d(0px, 0px, 0) scale(1)')
    expect(element('.page-info strong').textContent).toBe('3')
    expect(wrapper.emitted('page-change')).toBeUndefined()
  })

  it('stops playback when making the current spread terminal with the cover option', async () => {
    const wrapper = await openReader(5, 3)
    await setMode(3)
    vi.useFakeTimers()
    key(' ')
    await nextTick()
    expect(element('.reader-autoplay').textContent).toContain('暂停')
    element<HTMLInputElement>('.reader-checkbox input').click()
    await nextTick()
    expect(element('.reader-autoplay').textContent).toContain('自动播放')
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
    const control = element<HTMLSelectElement>('[aria-label="播放间隔"]')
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
