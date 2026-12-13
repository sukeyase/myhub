import { describe, it, expect, vi } from 'vitest'
import { defineComponent, nextTick, toRaw } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { transpileModule } from 'typescript'
import { readFileSync } from 'node:fs'
import DetailPanel from '../components/DetailPanel.vue'
import { SingleImage } from '../configs/resources/singleImage'
import { Novel } from '../configs/resources/novel'
import { Video } from '../configs/resources/video'
import { Website } from '../configs/resources/website'
import i18n from '../locales'
import { unifiedCoverStudioRequest } from '../composables/useUnifiedCoverStudio'
const originalElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')

function installElectronApi(value: unknown) {
  Object.defineProperty(window, 'electronAPI', { configurable: true, writable: true, value })
}

function restoreElectronApi() {
  if (originalElectronApi) Object.defineProperty(window, 'electronAPI', originalElectronApi)
  else Reflect.deleteProperty(window, 'electronAPI')
}
vi.mock('../utils/NotificationService.ts', () => ({ default: { toast: vi.fn(), native: vi.fn() } }))
const RateStub = defineComponent({
  template: '<div class="rate-stub"/>',
  props: ['commentRows'],
  emits: {
    'update:model-value': (value: number) => Number.isFinite(value),
    'update:comment': (value: string) => typeof value === 'string',
  },
})
const stubs = { 'fun-rate': RateStub, 'fun-tag': true }
function panel(item: any, type = 'image', attachTo?: HTMLElement, slots?: Record<string, string>) {
  return mount(DetailPanel as any, { attachTo, slots, props: { item, type, visible: true, embedded: true }, global: { plugins: [i18n], stubs } })
}
function picture() {
  return SingleImage.fromJSON({ id: 'qa', name: '蓝色收藏', resourcePath: '/tmp/蓝色 图.svg', resourceType: 'single-image', tags: ['插画'] })
}
describe('resource detail editorial hierarchy', () => {
  it('keeps shared button sizing and depth within detail actions carrying legacy classes', () => {
    const source = readFileSync('src/components/DetailPanel.vue', 'utf8')
    expect(source).toMatch(/\.detail-actions > \.fun-button \{ min-block-size: var\(--button-height\); \}/)
    expect(source).toMatch(/\.detail-actions > :is\(\.fun-button--soft, \.fun-button--ghost\) \{ box-shadow: none; \}/)
    expect(source).toMatch(/@media \(pointer: coarse\) \{\s*\.detail-actions > \.fun-button \{ min-block-size: 44px; \}/)
  })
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
  it('forwards the original detail reader button with the read action', async () => {
    const item = Novel.fromJSON({ id: 'detail-reader', name: 'Novel', resourcePath: '/tmp/novel.txt', resourceType: 'novel' })
    const w = panel(item, 'novel')
    try {
      const button = w.get<HTMLButtonElement>('.detail-actions .btn-play')
      await button.trigger('click')
      const [key, resource, opener] = w.emitted('action')![0]!
      expect(key).toBe('read')
      expect(toRaw(resource)).toBe(item)
      expect(opener).toBe(button.element)
    } finally {
      w.unmount()
    }
  })
  it('forwards original actions and keyboard tag behavior', async () => {
    const item = picture(), w = panel(item)
    await w.find('.detail-actions button').trigger('click')
    expect(toRaw(w.emitted('action')?.[0]?.[1] as object)).toBe(item)
    await w.find('.detail-tag-clickable').trigger('keydown', { key: 'Enter' })
    expect(w.emitted('tag-click')?.[0]).toEqual(['插画'])
  })
  it.each([
    ['available', false], ['unknown', false], ['missing', true],
    ['drive-offline', true], ['binding-required', true],
  ])('shows availability %s in the type row only when attention is needed', (availability, visible) => {
    const w = panel({ id: 'status-picture', name: 'Picture', resourceType: 'single-image', availability })
    try {
      const indicator = w.find('.detail-type .home-availability-badge')
      expect(indicator.exists()).toBe(visible)
      expect(w.findAll('.home-availability-badge')).toHaveLength(visible ? 1 : 0)
      if (visible) {
        expect(indicator.attributes('data-status')).toBe(availability)
        expect(indicator.attributes('aria-label')).toBeTruthy()
      }
    } finally {
      w.unmount()
    }
  })
  it.each([true, false])('puts the primary control first and keeps secondary actions distinct (embedded %s)', async embedded => {
    const item = picture()
    const w = mount(DetailPanel, {
      props: {
        item, type: 'image', visible: true, embedded,
        actions: [
          { key: 'open', label: 'Open resource', class: 'btn-open' },
          { key: 'open-folder', label: 'Show the original resource folder', class: 'btn-folder' },
        ],
      },
      global: { stubs },
    })
    try {
      const actions = w.get('.detail-identity .detail-actions').findAll('button')
      expect(actions).toHaveLength(2)
      expect(actions[0]?.classes()).toEqual(expect.arrayContaining([
        'btn-open', 'detail-action--primary', 'fun-button--block', 'fun-button--solid',
      ]))
      expect(actions[1]?.classes()).toEqual(expect.arrayContaining(['btn-folder', 'fun-button--soft']))
      expect(actions[1]?.classes()).not.toContain('fun-button--block')
      expect(actions[1]?.attributes('title')).toBe('Show the original resource folder')
      await actions[0]?.trigger('click')
      await actions[1]?.trigger('click')
      expect(w.emitted('action')?.map(([key]) => key)).toEqual(['open', 'open-folder'])
      expect(w.emitted('action')?.map(([, selected]) => toRaw(selected as object))).toEqual([item, item])
    } finally {
      w.unmount()
    }
  })
  it.each([true, false])('keeps selected-resource review, like and gallery events (embedded %s)', async embedded => {
    const item = picture()
    const w = mount(DetailPanel, {
      props: { item, type: 'image', visible: true, embedded, groupData: { id: 'gallery-1', displayName: 'Gallery' } },
      global: { stubs },
    })
    try {
      const review = w.getComponent(RateStub)
      review.vm.$emit('update:model-value', 4)
      review.vm.$emit('update:comment', 'Review')
      for (const [event, value] of [['update-rating', 4], ['update-comment', 'Review']] as const) {
        expect(w.emitted(event)?.[0]?.[0]).toBe(value)
        expect(toRaw(w.emitted(event)?.[0]?.[1] as object)).toBe(item)
      }
      await w.get('.detail-favorite').trigger('click')
      expect(toRaw(w.emitted('toggle-favorite')?.[0]?.[0] as object)).toBe(item)
      await w.get('.group-info').trigger('click')
      expect(w.emitted('open-group')).toEqual([['gallery-1']])
    } finally {
      w.unmount()
    }
  })
  it.each([true, false])('opens the cover factory for the current resource from an icon-only button (embedded %s)', async embedded => {
    installElectronApi({ coverStudioGetOverride: vi.fn().mockResolvedValue({ ok: true, override: null }) })
    const w = mount(DetailPanel, { props: { item: picture(), type: 'image', visible: true, embedded }, global: { stubs } })
    try {
      await w.setProps({
        item: SingleImage.fromJSON({ id: 'updated-picture', name: 'Updated', resourceType: 'single-image', resourcePath: '/tmp/updated.png' }),
      })
      const button = w.get<HTMLButtonElement>('.detail-cover-edit')
      expect(button.element.tagName).toBe('BUTTON')
      expect(button.attributes('aria-label')).toBeTruthy()
      expect(button.attributes('title')).toBe(button.attributes('aria-label'))
      expect(button.text()).toBe('')
      await button.trigger('click')
      expect(unifiedCoverStudioRequest.value).toMatchObject({
        target: { targetKind: 'resource', targetType: 'singleImage', targetId: 'updated-picture' },
        defaultSrc: 'file:///tmp/updated.png',
      })
    } finally {
      unifiedCoverStudioRequest.value = null
      w.unmount()
      restoreElectronApi()
    }
  })
  it('opens a listed video bookmark with the selected video and bookmark identity', async () => {
    const listMediaBookmarks = vi.fn().mockResolvedValue({
      ok: true, bookmarks: [{ id: 'play-here', positionMs: 93_500, label: 'Scene', note: 'Cue' }],
    })
    const openVideoBookmark = vi.fn().mockResolvedValue({ ok: true })
    installElectronApi({ listMediaBookmarks, openVideoBookmark })
    const w = panel(Video.fromJSON({ id: 'bookmark-video', name: 'Video', resourceType: 'video' }), 'video')
    try {
      await flushPromises()
      expect(listMediaBookmarks).toHaveBeenCalledExactlyOnceWith({ resourceType: 'video', resourceId: 'bookmark-video' })
      const section = w.get('.detail-video-bookmarks')
      const control = section.get('button')
      expect(control.text()).toBe('0:01:33 · Scene')
      expect(section.text()).toContain('Cue')
      await control.trigger('click')
      await flushPromises()
      expect(openVideoBookmark).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        resourceId: 'bookmark-video', id: 'play-here',
      }))
    } finally {
      w.unmount()
      restoreElectronApi()
    }
  })
  it('focuses the standalone close control and restores the opener after Escape', async () => {
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    const w = mount(DetailPanel, {
      attachTo: document.body,
      props: { item: picture(), type: 'image', visible: false },
      global: { stubs },
    })
    try {
      await w.setProps({ visible: true })
      const dialog = w.get('[role="dialog"][aria-modal="true"]')
      const close = dialog.get<HTMLButtonElement>('.detail-close')
      const removal = dialog.get<HTMLButtonElement>('.detail-actions--removal button')
      expect(document.activeElement).toBe(close.element)
      for (const control of [close, removal]) {
        Object.defineProperty(control.element, 'getClientRects', { value: () => [new DOMRect(0, 0, 32, 32)] })
      }
      await close.trigger('keydown', { key: 'Tab', shiftKey: true })
      expect(document.activeElement).toBe(removal.element)
      await removal.trigger('keydown', { key: 'Tab' })
      expect(document.activeElement).toBe(close.element)
      await dialog.get('.detail-action--primary').trigger('click')
      expect(w.emitted('action')?.[0]?.[0]).toBe('open')
      await close.trigger('keydown', { key: 'Escape' })
      expect(w.emitted('close')).toHaveLength(1)
      await w.setProps({ visible: false })
      expect(document.activeElement).toBe(opener)
    } finally {
      w.unmount()
      opener.remove()
    }
  })
  it('keeps removal quiet and last without changing the original action event', async () => {
    const item = picture()
    const w = panel(item, 'image', undefined, { extra: '<button class="extra-action">Extra action</button>' })
    expect(w.find('.detail-actions:not(.detail-actions--removal) .btn-remove').exists()).toBe(false)
    const removal = w.find('.detail-actions--removal .btn-remove')
    expect(removal.attributes('title')).toBe(i18n.global.t('common.resourceTrash.removeRecord'))
    expect(w.find('.extra-section .extra-action').exists()).toBe(true)
    expect(w.get('.extra-section').element.nextElementSibling?.classList.contains('detail-actions--removal')).toBe(true)
    expect(w.get('.detail-content').element.lastElementChild?.classList.contains('detail-actions--removal')).toBe(true)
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
  it('copies the rendered URL from metadata', async () => {
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const resourcePath = 'https://example.test/synthetic/url'
    const w = panel(Website.fromJSON({ id: 'copy-url', name: 'URL', resourceType: 'website', resourcePath }), 'website')
    try {
      const control = w.get('.detail-metadata .info-copy')
      expect(control.attributes('aria-label')).toBeTruthy()
      await control.trigger('click')
      await flushPromises()
      expect(writeText).toHaveBeenCalledExactlyOnceWith(resourcePath)
      expect(w.get('[role="status"]').text()).toBe(i18n.global.t('messages.copySuccess'))
    } finally {
      w.unmount()
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
      else Reflect.deleteProperty(navigator, 'clipboard')
    }
  })
})

// Execute the production dispatch seam with its existing primary-action dependency.
// This is not an Electron integration test; native opening is checked separately.
describe('detail primary action dispatch', () => {
  it.each(['open', 'play', 'read', 'read-v2', 'visit', 'launch'])('%s reaches the shared action owner once', key => {
    const source = readFileSync('src/components/MyhubResourceViewSetup.ts', 'utf8')
    const start = source.indexOf('const handleDetailActionImpl =')
    const end = source.indexOf('const openResourceEdit', start)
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
