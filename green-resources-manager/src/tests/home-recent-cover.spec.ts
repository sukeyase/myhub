import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { reactive, nextTick } from 'vue'
import HomeRecentStrip from '../components/home/HomeRecentStrip.vue'
import type { HomeRecentEntry } from '../composables/useHomeRecentEntries'
import i18n from '../locales'
import { localCoverUrl } from '../utils/localCoverUrl'
import { recommendationCoverUrl } from '../utils/recommendationCoverUrl'

function entry(cover: string): HomeRecentEntry {
  return {
    key: 'single-image::singleImage::qa1', activityId: 'view1', resourceId: 'qa1',
    canonicalType: 'singleImage', pageId: 'single-image', action: 'view',
    occurredAt: '2026-10-14T23:31:22.276Z', name: 'QA 1', cover,
    format: 'SVG', typeLabelKey: '', iconKey: 'single-image',
  }
}
async function render(entries: HomeRecentEntry[]) {
  const wrapper = mount(HomeRecentStrip, {
    props: { entries, selectedKey: '' }, global: { plugins: [i18n] },
  })
  await flushPromises()
  return wrapper
}
const selector = '.home-recent-strip__cover-img'
const originalElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')

beforeEach(() => {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value: {
      getCoverFullPath: vi.fn(async (source: string) => ({
        success: true,
        fullPath: `C:/Profile/${source}`,
      })),
    },
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  if (originalElectronApi) Object.defineProperty(window, 'electronAPI', originalElectronApi)
  else Reflect.deleteProperty(window, 'electronAPI')
})

describe('Home Recent cover source rendering', () => {
  it('keeps the recommendation compatibility export identical to the shared formatter', () => {
    expect(recommendationCoverUrl).toBe(localCoverUrl)
  })

  it.each([
    ['/covers/QA cover #1? 中文 %.svg', 'file:///covers/QA%20cover%20%231%3F%20%E4%B8%AD%E6%96%87%20%25.svg'],
    ['C:\\covers\\QA #1%.png', 'file:///C:/covers/QA%20%231%25.png'],
    ['\\\\server\\share\\QA #1%.png', 'file://server/share/QA%20%231%25.png'],
    ['/covers/back\\slash%20.png', 'file:///covers/back%5Cslash%2520.png'],
    ['file:///covers/a%20b.png?version=2#preview', 'file:///covers/a%20b.png?version=2#preview'],
    ['https://example.test/a.png?q=1#preview', 'https://example.test/a.png?q=1#preview'],
    ['data:image/png;base64,aGVsbG8=', 'data:image/png;base64,aGVsbG8='],
  ])('renders %s without changing filename or URL semantics', async (source, expected) => {
    const w = await render([entry(source)])
    expect(w.get(selector).attributes('src')).toBe(expected)
    w.unmount()
  })

  it('resolves a relative SaveData cover through the active profile before rendering', async () => {
    const relative = 'SaveData/covers/games/cover.png'
    const w = await render([entry(relative)])
    expect(vi.mocked(window.electronAPI!.getCoverFullPath).mock.calls[0]?.[0]).toBe(relative)
    expect(w.get(selector).attributes('src')).toBe('file:///C:/Profile/SaveData/covers/games/cover.png')
    w.unmount()
  })

  it.each(['', '/bad\uD800.png', 'ftp://example.test/image.png', 'javascript:alert(1)'])(
    'uses the trusted fallback for empty or rejected source %s', async source => {
      const w = await render([entry(source)])
      expect(w.find(selector).exists()).toBe(false)
      expect(w.find('.home-recent-strip__cover-fallback').exists()).toBe(true)
      w.unmount()
    },
  )

  it('recovers after a failed source changes on the same identity, including revisiting the old source', async () => {
    const first = entry('/covers/old.png')
    const w = await render([first])
    await w.get(selector).trigger('error')
    expect(w.find(selector).exists()).toBe(false)
    await w.setProps({ entries: [{ ...first, cover: '/covers/new #%.png' }] })
    await flushPromises()
    expect(w.get(selector).attributes('src')).toBe('file:///covers/new%20%23%25.png')
    await w.setProps({ entries: [first] })
    await flushPromises()
    expect(w.get(selector).attributes('src')).toBe('file:///covers/old.png')
    w.unmount()
  })

  it.each([false, true])('ignores a stale error after source replacement (in-place=%s)', async inPlace => {
    const first = reactive({ ...entry('/covers/old.png') })
    const w = await render([first])
    const oldImage = w.get(selector).element
    if (inPlace) {
      first.cover = '/covers/new.png'
      await nextTick()
      await flushPromises()
    } else {
      await w.setProps({ entries: [{ ...first, cover: '/covers/new.png' }] })
      await flushPromises()
    }
    expect(w.get(selector).element).not.toBe(oldImage)
    oldImage.dispatchEvent(new Event('error'))
    await nextTick()
    expect(w.get(selector).attributes('src')).toBe('file:///covers/new.png')
    await w.get(selector).trigger('error')
    expect(w.find(selector).exists()).toBe(false)
    w.unmount()
  })

  it('forgets a removed identity failure and keeps selection events unchanged', async () => {
    const first = entry('/covers/old.png')
    const w = await render([first])
    await w.get(selector).trigger('error')
    await w.setProps({ entries: [] })
    await w.setProps({ entries: [first] })
    expect(w.find(selector).exists()).toBe(true)
    await w.get('.home-recent-strip__select').trigger('click')
    expect(w.emitted('select')).toEqual([[first]])
    expect(Object.keys(w.emitted()).filter(name => name !== 'click')).toEqual(['select'])
    w.unmount()
  })
})
