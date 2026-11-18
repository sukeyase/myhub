import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'
import DetailPanel from '../components/DetailPanel.vue'
import ResourceLibraryContextContent from '../components/resource-library/ResourceLibraryContextContent.vue'
import i18n from '../locales'

const originalLocale = i18n.global.locale.value
const wrappers: VueWrapper[] = []
const stubs = {
  'fun-rate': { props: ['comment', 'modelValue'], template: '<div class="review-stub">{{ comment }}</div>' },
  'fun-tag': { props: ['text'], template: '<span>{{ text }}</span>' },
}
const goldens = {
  'zh-CN': ['收藏', '取消收藏', '关闭', '本地文件不存在', '我的评价'],
  'zh-TW': ['收藏', '取消收藏', '關閉', '本機檔案不存在', '我的評價'],
  en: ['Add to favorites', 'Remove from favorites', 'Close', 'Local file not found', 'My review'],
  ja: ['お気に入りに追加', 'お気に入りから外す', '閉じる', 'ローカルファイルが見つかりません', '自分の評価'],
} as const
function item() {
  return reactive({ id: 'locale-resource', resourceType: 'game', name: '自定义资源 title',
    description: '原文 description', tags: ['自定义标签'], comment: '原文 comment',
    fileExists: false, isFavorite: false })
}
function panel(resource = item(), extra = {}) {
  const wrapper = mount(DetailPanel, {
    props: { visible: true, type: 'game', item: resource, ...extra }, global: { stubs },
  })
  wrappers.push(wrapper)
  return wrapper
}
afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  i18n.global.locale.value = originalLocale
  vi.restoreAllMocks()
})

describe('DetailPanel built-in locale contracts', () => {
  it.each(Object.entries(goldens))('%s translates built-ins without translating caller content', async (locale, copy) => {
    i18n.global.locale.value = locale as typeof originalLocale
    const resource = item()
    const wrapper = panel(resource, { actions: [{ key: 'open', label: '自定义 action', icon: 'open' }] })
    const favorite = wrapper.get('.detail-favorite')
    expect(favorite.attributes('title')).toBe(copy[0])
    expect(favorite.attributes('aria-label')).toBe(copy[0])
    resource.isFavorite = true
    await nextTick()
    expect(favorite.attributes('title')).toBe(copy[1])
    expect(favorite.attributes('aria-label')).toBe(copy[1])
    expect(wrapper.get('.detail-close').attributes('aria-label')).toBe(copy[2])
    expect(wrapper.get('.file-error-icon').attributes('title')).toBe(copy[3])
    expect(wrapper.get('.rating-title').text()).toBe(copy[4])
    expect(wrapper.get('.detail-title').text()).toContain(resource.name)
    expect(wrapper.get('.detail-image img').attributes('alt')).toBe(resource.name)
    expect(wrapper.get('.description-content').text()).toBe(resource.description)
    expect(wrapper.get('.detail-tag-clickable').text()).toBe(resource.tags[0])
    expect(wrapper.get('.review-stub').text()).toBe(resource.comment)
    expect(wrapper.get('.detail-actions button').text()).toBe('自定义 action')
    await wrapper.get('.detail-actions button').trigger('click')
    expect(wrapper.emitted('action')?.[0]).toEqual(['open', resource])
    await wrapper.get('.detail-close').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('updates mounted accessible labels on locale changes and keeps favorite failure/commit ownership', async () => {
    const resource = item()
    const toggle = vi.fn().mockRejectedValueOnce(new Error('save failed')).mockImplementationOnce(async () => {
      resource.isFavorite = true
    })
    const wrapper = panel(resource, { onToggleFavorite: toggle })
    for (const [locale, copy] of Object.entries(goldens)) {
      i18n.global.locale.value = locale as typeof originalLocale
      await nextTick()
      expect(wrapper.get('.detail-favorite').attributes('aria-label')).toBe(copy[0])
      expect(wrapper.get('.detail-close').attributes('aria-label')).toBe(copy[2])
      expect(wrapper.get('.file-error-icon').attributes('title')).toBe(copy[3])
      expect(wrapper.get('.rating-title').text()).toBe(copy[4])
    }
    await wrapper.get('.detail-favorite').trigger('click')
    await flushPromises()
    expect(resource.isFavorite).toBe(false)
    expect(wrapper.get('.detail-favorite').attributes('aria-label')).toBe(goldens.ja[0])
    await wrapper.get('.detail-favorite').trigger('click')
    await flushPromises()
    expect(resource.isFavorite).toBe(true)
    expect(wrapper.get('.detail-favorite').attributes('aria-label')).toBe(goldens.ja[1])
    expect(toggle).toHaveBeenCalledTimes(2)
    expect(toggle).toHaveBeenNthCalledWith(1, resource)
    expect(wrapper.emitted('toggle-favorite')).toBeUndefined()
    resource.fileExists = true
    await nextTick()
    expect(wrapper.find('.file-error-icon').exists()).toBe(false)
  })

  it.each(Object.entries(goldens))('%s reaches the live embedded consumer without adding a close owner', async (locale, copy) => {
    i18n.global.locale.value = locale as typeof originalLocale
    const resource = item(), toggle = vi.fn()
    const wrapper = mount(ResourceLibraryContextContent, {
      props: { selectedItem: resource, detailPanelType: 'game', visible: true, isRunning: false,
        reference: null, parentFolderId: null, onUpdateResource: vi.fn(), onToggleFavorite: toggle },
      global: { plugins: [i18n], stubs },
    })
    wrappers.push(wrapper)
    await flushPromises()
    expect(wrapper.getComponent(DetailPanel).props('embedded')).toBe(true)
    expect(wrapper.find('.detail-close').exists()).toBe(false)
    expect(wrapper.get('.detail-favorite').attributes('aria-label')).toBe(copy[0])
    expect(wrapper.get('.file-error-icon').attributes('title')).toBe(copy[3])
    expect(wrapper.get('.rating-title').text()).toBe(copy[4])
    await wrapper.get('.detail-favorite').trigger('click')
    expect(toggle).toHaveBeenCalledExactlyOnceWith(resource)
    await wrapper.get('.detail-overlay').trigger('mousedown')
    expect(wrapper.emitted('close')).toBeUndefined()
  })
})
