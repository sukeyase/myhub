import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import CategoryContextContent from '../../components/category/center/CategoryContextContent.vue'
import i18n from '../../locales'
import type { CategoryRecord } from '../../types/category'

const mounted: Array<{ unmount: () => void }> = []
let previousLocale = i18n.global.locale.value

function categoryRecord(overrides: Partial<CategoryRecord> = {}): CategoryRecord {
  return {
    id: 'custom-1790935200000-a1b2c3d4',
    kind: 'custom',
    displayName: '自定义分类',
    icon: '',
    color: '',
    description: '完整分类说明保留并在摘要正文阅读。'.repeat(4),
    allowedResourceTypes: [],
    parentId: null,
    sortOrder: 1,
    isHidden: false,
    version: 1,
    createdAt: 'fixture-created',
    updatedAt: 'fixture-updated',
    ...overrides,
  }
}

function mountContent(overrides: Partial<{
  category: CategoryRecord | null
  count: number | null
  kindBadge: string
}> = {}) {
  const wrapper = mount(CategoryContextContent, {
    props: {
      category: categoryRecord(),
      count: 11,
      children: [],
      childCounts: {},
      repLoading: false,
      repError: false,
      repItems: [],
      selectedResourceKey: null,
      kindBadge: i18n.global.t('categories.card.customBadge'),
      tagFacets: [],
      tagLoading: false,
      tagError: false,
      ...overrides,
    },
    global: { plugins: [i18n] },
  })
  mounted.push(wrapper)
  return wrapper
}

beforeEach(() => {
  previousLocale = i18n.global.locale.value
  i18n.global.locale.value = 'zh-CN'
})

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  i18n.global.locale.value = previousLocale
  expect(i18n.global.locale.value).toBe(previousLocale)
})

describe('CategoryContextContent summary presentation', () => {
  it('keeps description and count in the full summary flow below the title and action row', () => {
    const description = '保留完整摘要说明并允许自然换行。'.repeat(5)
    const wrapper = mountContent({ category: categoryRecord({ description }) })
    const summary = wrapper.get('[data-testid="category-context-summary"]')
    const head = summary.get('.category-context-summary__head')
    const body = summary.get('.category-context-summary__body')
    const descriptionNode = summary.get('.category-context-summary__desc')
    const countNode = summary.get('.category-context-summary__count')

    expect(descriptionNode.text()).toBe(description)
    expect(descriptionNode.element.parentElement).toBe(summary.element)
    expect(countNode.element.parentElement).toBe(summary.element)
    expect(head.element.contains(descriptionNode.element)).toBe(false)
    expect(head.element.contains(countNode.element)).toBe(false)
    expect(body.element.contains(descriptionNode.element)).toBe(false)
    expect(body.element.contains(countNode.element)).toBe(false)
    expect(body.find('.category-context-summary__title-row').exists()).toBe(true)
  })

  it('keeps custom and system edit actions as native buttons with full accessible names and the same emit', async () => {
    const customName = `自定义藏书合集—${'海岸与月光'.repeat(8)}`
    const systemName = `系统游戏分类—${'探索与收藏'.repeat(8)}`
    const wrapper = mountContent({
      category: categoryRecord({ displayName: customName }),
      kindBadge: i18n.global.t('categories.card.customBadge'),
    })
    const customEdit = wrapper.get('[data-testid="category-context-edit-custom"]')
    const editElement = customEdit.element

    expect(customEdit.element.tagName).toBe('BUTTON')
    expect(customEdit.attributes('type')).toBe('button')
    expect(customEdit.attributes('aria-label')).toBe(i18n.global.t('categories.context.editAria', { name: customName }))
    expect(wrapper.get('.category-context-summary__name').text()).toBe(customName)
    await customEdit.trigger('click')

    await wrapper.setProps({
      category: categoryRecord({
        id: 'games',
        kind: 'system',
        displayName: systemName,
        icon: 'game',
        allowedResourceTypes: ['games'],
      }),
      kindBadge: i18n.global.t('categories.card.systemBadge'),
    })
    await flushPromises()

    const systemEdit = wrapper.get('[data-testid="category-context-edit-system"]')
    expect(systemEdit.element).toBe(editElement)
    expect(systemEdit.element.tagName).toBe('BUTTON')
    expect(systemEdit.attributes('type')).toBe('button')
    expect(systemEdit.attributes('aria-label')).toBe(i18n.global.t('categories.context.editAria', { name: systemName }))
    expect(wrapper.get('.category-context-summary__name').text()).toBe(systemName)
    await systemEdit.trigger('click')

    expect(wrapper.emitted('edit')).toEqual([[], []])
  })

  it('updates zero, unknown, current count, and switched category without replacing summary nodes', async () => {
    const wrapper = mountContent({ category: categoryRecord({ displayName: '分类甲' }), count: 0 })
    const summaryElement = wrapper.get('[data-testid="category-context-summary"]').element
    const countElement = wrapper.get('.category-context-summary__count').element
    const editElement = wrapper.get('[data-testid="category-context-edit-custom"]').element

    expect(wrapper.get('.category-context-summary__count').text()).toBe(
      i18n.global.t('categories.card.countLabel', { count: 0 }),
    )

    await wrapper.setProps({ count: null })
    await flushPromises()
    expect(wrapper.get('.category-context-summary__count').text()).toBe(i18n.global.t('categories.center.countUnknown'))

    await wrapper.setProps({ count: 27 })
    await flushPromises()
    expect(wrapper.get('.category-context-summary__count').text()).toBe(
      i18n.global.t('categories.card.countLabel', { count: 27 }),
    )

    await wrapper.setProps({
      category: categoryRecord({
        id: 'games',
        kind: 'system',
        displayName: '系统分类乙',
        icon: 'game',
        allowedResourceTypes: ['games'],
      }),
      count: 4,
      kindBadge: i18n.global.t('categories.card.systemBadge'),
    })
    await flushPromises()

    expect(wrapper.get('[data-testid="category-context-summary"]').element).toBe(summaryElement)
    expect(wrapper.get('.category-context-summary__count').element).toBe(countElement)
    expect(wrapper.get('[data-testid="category-context-edit-system"]').element).toBe(editElement)
    expect(wrapper.get('.category-context-summary__name').text()).toBe('系统分类乙')
    expect(wrapper.get('.category-context-summary__count').text()).toBe(
      i18n.global.t('categories.card.countLabel', { count: 4 }),
    )
    expect(wrapper.find('[data-testid="category-context-edit-custom"]').exists()).toBe(false)
  })

  it('omits absent descriptions and preserves the real unknown-count placeholder without fake text', () => {
    const wrapper = mountContent({
      category: categoryRecord({ displayName: '无说明分类', description: '' }),
      count: null,
    })
    const summary = wrapper.get('[data-testid="category-context-summary"]')

    expect(summary.find('.category-context-summary__desc').exists()).toBe(false)
    expect(summary.get('.category-context-summary__count').text()).toBe(i18n.global.t('categories.center.countUnknown'))
    expect(summary.text()).not.toMatch(/undefined|null/)
    expect(summary.text()).not.toContain('假说明')
  })
})
