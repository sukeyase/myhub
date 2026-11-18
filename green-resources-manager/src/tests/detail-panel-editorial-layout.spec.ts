import { describe, it, expect, vi } from 'vitest'
import { toRaw } from 'vue'
import { mount } from '@vue/test-utils'
import { transpileModule } from 'typescript'
import { readFileSync } from 'node:fs'
import DetailPanel from '../components/DetailPanel.vue'
import { SingleImage } from '../configs/resources/singleImage'
import i18n from '../locales'
vi.mock('../utils/NotificationService.ts', () => ({ default: { toast: vi.fn(), native: vi.fn() } }))
const stubs = { 'fun-rate': { template: '<div class="rate-stub"/>', props: ['commentRows'] }, 'fun-tag': true }
function panel(item: any, type = 'image') {
  return mount(DetailPanel as any, { props: { item, type, visible: true, embedded: true }, global: { stubs } })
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
    const children = Array.from(w.find('.detail-info').element.children).map(n => n.className)
    expect(children.indexOf('detail-title')).toBeLessThan(children.indexOf('detail-actions'))
    expect(children.indexOf('detail-actions')).toBeLessThan(children.indexOf('detail-metadata'))
    expect(children.indexOf('detail-metadata')).toBeLessThan(children.indexOf('detail-rating'))
    expect(w.findComponent({ name: 'fun-rate' }).exists() || w.find('.rate-stub').exists()).toBe(true)
    expect(w.find('.detail-title').text()).not.toContain('single-image')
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
  it('constrains cover height and uses quiet sections in narrow embedded presentation', () => {
    const css = readFileSync('src/components/resource-library/ResourceLibraryContextContent.vue', 'utf8')
    expect(css).toContain('height: clamp(8rem, 22vh, 11rem)')
    expect(css).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))')
    expect(css).toContain('.detail-image--placeholder')
    expect(css).toContain('overflow-wrap: anywhere')
    expect(css).toContain('@container resource-detail (max-width: 280px)')
    expect(css).toContain('-webkit-line-clamp: 2')
    // Equal-specificity container rules must follow the desktop grid declaration.
    expect(css.indexOf('@container resource-detail')).toBeGreaterThan(css.indexOf('grid-template-columns: repeat(2, minmax(0, 1fr))'))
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
