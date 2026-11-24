import { describe, it, expect, vi } from 'vitest'
import { nextTick, toRaw } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { transpileModule } from 'typescript'
import { readFileSync } from 'node:fs'
import DetailPanel from '../components/DetailPanel.vue'
import { SingleImage } from '../configs/resources/singleImage'
import { Video } from '../configs/resources/video'
import { Website } from '../configs/resources/website'
import i18n from '../locales'
const originalElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')

function installElectronApi(value: unknown) {
  Object.defineProperty(window, 'electronAPI', { configurable: true, writable: true, value })
}

function restoreElectronApi() {
  if (originalElectronApi) Object.defineProperty(window, 'electronAPI', originalElectronApi)
  else Reflect.deleteProperty(window, 'electronAPI')
}
vi.mock('../utils/NotificationService.ts', () => ({ default: { toast: vi.fn(), native: vi.fn() } }))
const stubs = { 'fun-rate': { template: '<div class="rate-stub"/>', props: ['commentRows'] }, 'fun-tag': true }
function panel(item: any, type = 'image', attachTo?: HTMLElement) {
  return mount(DetailPanel as any, { attachTo, props: { item, type, visible: true, embedded: true }, global: { stubs } })
}
function picture() {
  return SingleImage.fromJSON({ id: 'qa', name: '蓝色收藏', resourcePath: '/tmp/蓝色 图.svg', resourceType: 'single-image', tags: ['插画'] })
}
describe('resource detail editorial hierarchy', () => {
  it('shows original single image through the existing file URL resolver', () => {
    const w = panel(picture())
    expect(w.find('.detail-image img').attributes('src')).toBe('file:///tmp/%E8%93%9D%E8%89%B2%20%E5%9B%BE.svg')
    expect(w.find('.detail-image--placeholder').exists()).toBe(false)
    expect(w.find('.detail-title').text()).toContain('蓝色收藏')
  })
  it('shows a description only when the resource has text', () => {
    const empty = panel(picture())
    expect(empty.find('.detail-description').exists()).toBe(false)
    empty.unmount()
    const filled = panel({ name: 'Image', resourceType: 'single-image', description: { value: '  一段简介  ' } })
    expect(filled.find('.description-content').text()).toBe('一段简介')
    filled.unmount()
  })
  it('omits empty video metadata and shows available values including zero activity', async () => {
    const video = (actors: string[]) => Video.fromJSON({
      id: 'video-metadata-fixture',
      name: 'Video fixture',
      resourceType: 'video',
      resourcePath: '/tmp/detail-fixture.mp4',
      actors,
      watchCount: 0,
    })
    const w = panel(video([]), 'video')
    try {
      expect(w.findAll('.detail-metadata .info-label').map(label => label.text())).not.toContain('演员')
      expect(w.get('.detail-metadata .info-value').text()).toBe('/tmp/detail-fixture.mp4')
      expect(w.findAll('.detail-stats .stat-value').map(stat => stat.text())).toContain('0')
      await w.setProps({ item: video(['测试演员']) })
      expect(w.get('.detail-metadata').text()).toContain('测试演员')
    } finally {
      w.unmount()
    }
  })
  it('keeps explicit artwork priority', () => {
    const w = panel({ name: 'Image', resourceType: 'single-image', resourcePath: '/tmp/original.png', coverPath: { value: 'https://example.com/cover.png' } })
    expect(w.find('.detail-image img').attributes('src')).toBe('https://example.com/cover.png')
  })
  it('does not interpret game executable as cover', () => {
    const w = panel({ name: 'Game', resourceType: 'game', resourcePath: 'C:\\game.exe' }, 'game')
    expect(w.find('.detail-image--placeholder').exists()).toBe(true)
    expect(w.find('.detail-image img').attributes('src')).not.toContain('game.exe')
  })
  it('renders identity and actions before facts and secondary review in actual DOM order', () => {
    const w = panel(picture())
    const identity = w.get('.detail-identity')
    const hero = identity.get('.detail-hero')
    expect(hero.find('.detail-image').exists()).toBe(true)
    expect(hero.find('.detail-title').exists()).toBe(true)
    expect(hero.find('.detail-favorite').exists()).toBe(true)
    expect(identity.find('.detail-actions .btn-play').exists()).toBe(true)
    expect(identity.find('.detail-metadata').exists()).toBe(false)
    expect(w.get('.detail-body').element.firstElementChild).toBe(identity.element)
    expect(w.get('.detail-info').element.firstElementChild).toBe(w.get('.detail-metadata').element)
    expect(w.find('.detail-rating .rate-stub').exists()).toBe(true)
    expect(w.find('.detail-title').text()).not.toContain('single-image')
    w.unmount()
  })
  it('forwards original actions and keyboard tag behavior', async () => {
    const item = picture(), w = panel(item)
    await w.find('.detail-actions button').trigger('click')
    expect(toRaw(w.emitted('action')?.[0]?.[1] as object)).toBe(item)
    await w.find('.detail-tag-clickable').trigger('keydown', { key: 'Enter' })
    expect(w.emitted('tag-click')?.[0]).toEqual(['插画'])
  })
  it('keeps removal quiet and last without changing the original action event', async () => {
    const item = picture(), w = panel(item)
    expect(w.find('.detail-actions:not(.detail-actions--removal) .btn-remove').exists()).toBe(false)
    const removal = w.find('.detail-actions--removal .btn-remove')
    expect(removal.attributes('title')).toBe(i18n.global.t('common.resourceTrash.removeRecord'))
    expect(w.find('.detail-info').element.lastElementChild?.className).toContain('detail-actions--removal')
    await removal.trigger('click')
    expect(w.emitted('action')?.[0]?.[0]).toBe('remove')
    expect(toRaw(w.emitted('action')?.[0]?.[1] as object)).toBe(item)
  })
  it('rekeys image when the original source changes', async () => {
    const w = panel({ id: 'qa', name: 'A', resourceType: 'single-image', resourcePath: '/tmp/a.png' })
    const old = w.find('.detail-image img').element
    await w.setProps({ item: { id: 'qa', name: 'B', resourceType: 'single-image', resourcePath: '/tmp/b.png' } })
    expect(w.find('.detail-image img').element).not.toBe(old)
    expect(w.find('.detail-image img').attributes('src')).toBe('file:///tmp/b.png')
  })
  it('retains the failed image fallback when the same resource is refreshed with a new object', async () => {
    const initial = {
      id: 'same-resource', name: 'Before', resourceType: 'single-image',
      coverPath: 'https://example.test/failed-cover.png',
    }
    const w = panel(initial)
    try {
      const failedImage = w.get('.detail-image img').element
      await w.get('.detail-image img').trigger('error')
      const fallbackSource = w.get('.detail-image img').attributes('src')
      expect(fallbackSource).toContain('themes/a/covers/image.svg')

      await w.setProps({ item: { ...initial, name: 'After' } })
      await nextTick()

      expect(w.get('.detail-image img').element).toBe(failedImage)
      expect(w.get('.detail-image img').attributes('src')).toBe(fallbackSource)
    } finally {
      w.unmount()
    }
  })
  it('does not duplicate a relative cover lookup during a same-resource refresh', async () => {
    let finishLookup!: (value: { success: boolean; fullPath: string }) => void
    const getCoverFullPath = vi.fn(() => new Promise<{ success: boolean; fullPath: string }>(resolve => {
      finishLookup = resolve
    }))
    installElectronApi({ getCoverFullPath })
    const initial = {
      id: 'relative-resource', name: 'Before', resourceType: 'single-image',
      coverPath: 'SaveData/covers/image.png',
    }
    const w = panel(initial)
    try {
      await flushPromises()
      expect(getCoverFullPath).toHaveBeenCalledTimes(1)

      await w.setProps({ item: { ...initial, name: 'After' } })
      await flushPromises()
      expect(getCoverFullPath).toHaveBeenCalledTimes(1)

      finishLookup({ success: true, fullPath: 'C:/Profile/SaveData/covers/image.png' })
      await flushPromises()
      expect(w.get('.detail-image img').attributes('src'))
        .toBe('file:///C:/Profile/SaveData/covers/image.png')
    } finally {
      w.unmount()
      restoreElectronApi()
    }
  })
  it('offers disclosure only for clipped URLs and resets it when selection changes', async () => {
    let notifyResize: () => void = () => { throw new Error('Metadata is not being observed') }
    const disconnect = vi.fn()
    class MetadataObserver {
      constructor(callback: () => void) { notifyResize = callback }
      observe() {}
      disconnect = disconnect
    }
    vi.stubGlobal('ResizeObserver', MetadataObserver)
    const longUrl = `https://example.test/${'resource-segment/'.repeat(16)}`
    const website = (id: string, resourcePath: string) =>
      Website.fromJSON({ id, name: id, resourcePath, resourceType: 'website' })
    const w = panel(website('First', longUrl), 'website', document.body)
    try {
      await nextTick()
      const value = w.get<HTMLElement>('.detail-metadata .info-value')
      expect(value.text()).toBe(longUrl)
      expect(value.classes()).toContain('info-value--clamped')
      value.element.style.lineHeight = '20px'
      let measuredHeight = 80
      Object.defineProperty(value.element, 'scrollHeight', { get: () => measuredHeight })
      notifyResize()
      await nextTick()

      const control = w.get<HTMLButtonElement>('.info-disclosure')
      expect(control.attributes('type')).toBe('button')
      expect(control.attributes('aria-controls')).toBe(value.attributes('id'))
      expect(control.attributes('aria-describedby')).toBe(w.get('.info-label').attributes('id'))
      expect(control.attributes('aria-expanded')).toBe('false')
      await control.trigger('click')
      expect(control.attributes('aria-expanded')).toBe('true')
      expect(value.classes()).not.toContain('info-value--clamped')
      await control.trigger('click')
      expect(value.classes()).toContain('info-value--clamped')
      measuredHeight = 20
      notifyResize()
      await nextTick()
      expect(w.find('.info-disclosure').exists()).toBe(false)

      measuredHeight = 80
      notifyResize()
      await nextTick()
      await w.get('.info-disclosure').trigger('click')
      measuredHeight = 20
      await w.setProps({ item: website('Second', 'https://example.test/') })
      expect(w.get('.info-value').classes()).toContain('info-value--clamped')
      expect(w.find('.info-disclosure').exists()).toBe(false)
    } finally {
      w.unmount()
      vi.unstubAllGlobals()
    }
    expect(disconnect).toHaveBeenCalled()
  })
})

// Execute the production dispatch seam with its existing primary-action dependency.
// This is not an Electron integration test; native opening is checked separately.
describe('detail primary action dispatch', () => {
  it.each(['open', 'play', 'read', 'read-v2', 'visit', 'launch'])('%s reaches the shared action owner once', key => {
    const source = readFileSync('src/components/GenericResourceView.vue', 'utf8')
    const start = source.indexOf('const handleDetailActionImpl =')
    const end = source.indexOf('const confirmScraperUpdate', start)
    const code = transpileModule(source.slice(start, end), {}).outputText
    const owner = vi.fn().mockReturnValue('delegated')
    const dispatcher = new Function('handleResourceAction', code + '; return handleDetailActionImpl;')(owner)
    const item = { id: 'real-selection' }
    expect(dispatcher(key, item)).toBe('delegated')
    if (key === 'read-v2') {
      expect(owner).toHaveBeenCalledExactlyOnceWith(item, { handlerName: 'openEpubReaderV2' })
    } else {
      expect(owner).toHaveBeenCalledExactlyOnceWith(item)
    }
  })
})
