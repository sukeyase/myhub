import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import SearchConditionBar from '../../components/SearchConditionBar.vue'
import i18n from '../../locales'
import type { CategoryRecord } from '../../types/category'
import type { SearchConditions } from '../../types/search'

const CATEGORY_ID = 'custom-1790935200000-a1b2c3d4'

const RESOURCE_CLASS_OPTIONS = [
  { key: 'movie', resourceTypes: ['video', 'videoFolder'] },
  { key: 'sound', resourceTypes: ['audio', 'audioFolder'] },
] as const

function makeConditions(overrides: Partial<SearchConditions> = {}): SearchConditions {
  return {
    tags: [],
    tagMode: 'all',
    excludeTags: [],
    keyword: '',
    categoryIds: [],
    resourceTypes: [],
    favorite: false,
    availability: 'any',
    sort: 'relevance',
    createdAtFrom: '',
    createdAtTo: '',
    updatedAtFrom: '',
    updatedAtTo: '',
    ...overrides,
  }
}

function categoryRecord(id: string, displayName: string): CategoryRecord {
  return {
    id,
    kind: 'custom',
    displayName,
    icon: '',
    color: '',
    description: '',
    allowedResourceTypes: [],
    parentId: null,
    sortOrder: 0,
    isHidden: false,
    version: 1,
    createdAt: '2026-10-02T00:00:00.000Z',
    updatedAt: '2026-10-02T00:00:00.000Z',
  }
}

function mountBar(conditions: SearchConditions, categories: readonly CategoryRecord[] = []) {
  return mount(SearchConditionBar, {
    props: { conditions, categories, resourceClassOptions: RESOURCE_CLASS_OPTIONS },
    global: { plugins: [i18n] },
  })
}

async function withChineseLocale(run: () => Promise<void>): Promise<void> {
  const previousLocale = i18n.global.locale.value
  try {
    i18n.global.locale.value = 'zh-CN'
    await run()
  } finally {
    i18n.global.locale.value = previousLocale
  }
}

describe('SearchConditionBar public controlled contract', () => {
  it('shows and hides the summary as parent snapshots move between empty and tagged conditions', async () => {
    await withChineseLocale(async () => {
      const bar = mountBar(makeConditions())

      try {
        expect(bar.find('.search-condition-bar').exists()).toBe(false)

        await bar.setProps({ conditions: makeConditions({ tags: ['书架🌿'] }) })

        const summary = bar.get('.search-condition-bar')
        expect(summary.attributes('role')).toBe('region')
        expect(summary.attributes('aria-label')).toBe('当前筛选条件')
        expect(bar.find('.scb-mode[role="group"]').exists()).toBe(true)

        await bar.setProps({ conditions: makeConditions() })

        expect(bar.find('.search-condition-bar').exists()).toBe(false)
        expect(bar.emitted()).toEqual({})
      } finally {
        bar.unmount()
      }
    })
  })

  it('keeps the four-chip limit and renders only the current chips across expanded snapshot updates', async () => {
    await withChineseLocale(async () => {
      const bar = mountBar(makeConditions({
        tags: ['旧甲', '旧乙'],
        excludeTags: ['旧排除'],
        keyword: '旧关键词',
        resourceTypes: ['video'],
        categoryIds: [CATEGORY_ID],
        favorite: true,
        availability: 'missing',
        sort: 'recentlyAdded',
      }))

      try {
        const firstFour = ['tag:旧甲', 'tag:旧乙', 'exclude:旧排除', 'keyword']
        expect(bar.findAll('.scb-chip')).toHaveLength(4)
        expect(bar.findAll('.scb-chip').map((chip) => chip.attributes('data-condition-key'))).toEqual(firstFour)

        const expander = bar.get('[data-condition-expander]')
        expect(expander.attributes('aria-controls')).toBe('search-condition-list')
        expect(expander.attributes('aria-expanded')).toBe('false')
        expect(expander.text()).toBe('+5 项')

        await expander.trigger('click')

        expect(bar.get('[data-condition-expander]').attributes('aria-expanded')).toBe('true')
        expect(bar.findAll('.scb-chip').map((chip) => chip.attributes('data-condition-key'))).toEqual([
          'tag:旧甲', 'tag:旧乙', 'exclude:旧排除', 'keyword',
          'class:movie', `category:${CATEGORY_ID}`, 'favorite', 'availability', 'sort',
        ])

        await bar.setProps({ conditions: makeConditions({ tags: ['新快照🌱'], resourceTypes: ['audio'] }) })

        expect(bar.find('[data-condition-expander]').exists()).toBe(false)
        expect(bar.findAll('.scb-chip').map((chip) => chip.attributes('data-condition-key'))).toEqual([
          'tag:新快照🌱', 'class:sound',
        ])

        await bar.setProps({ conditions: makeConditions({
          tags: ['当前甲', '当前乙'],
          excludeTags: ['当前排除'],
          keyword: '最新关键词',
          favorite: true,
          availability: 'available',
          sort: 'name',
        }) })

        const currentKeys = [
          'tag:当前甲', 'tag:当前乙', 'exclude:当前排除', 'keyword', 'favorite', 'availability', 'sort',
        ]
        expect(bar.findAll('.scb-chip').map((chip) => chip.attributes('data-condition-key'))).toEqual(currentKeys)
        expect(bar.findAll('.scb-chip').map((chip) => chip.text()).join(' ')).not.toContain('旧')
        expect(bar.get('[data-condition-expander]').attributes('aria-expanded')).toBe('true')

        await bar.get('[data-condition-expander]').trigger('click')

        const collapsedExpander = bar.get('[data-condition-expander]')
        expect(collapsedExpander.attributes('aria-expanded')).toBe('false')
        expect(collapsedExpander.text()).toBe('+3 项')
        expect(bar.findAll('.scb-chip').map((chip) => chip.attributes('data-condition-key'))).toEqual(currentKeys.slice(0, 4))
      } finally {
        bar.unmount()
      }
    })
  })

  it('emits one isolated removal event with the original payload for each mixed chip kind', async () => {
    await withChineseLocale(async () => {
      const includedTag = '明月 书签📚'
      const excludedTag = '不包含 かな'
      const conditions = makeConditions({
        tags: [includedTag],
        excludeTags: [excludedTag],
        keyword: '保留文本',
        resourceTypes: ['video'],
        categoryIds: [CATEGORY_ID],
      })
      const conditionsSnapshot = structuredClone(conditions)
      const bar = mountBar(conditions, [categoryRecord(CATEGORY_ID, '来源目录')])

      try {
        await bar.get('[data-condition-expander]').trigger('click')
        await bar.get(`[data-condition-remove="tag:${includedTag}"]`).trigger('click')
        await bar.get(`[data-condition-remove="exclude:${excludedTag}"]`).trigger('click')
        await bar.get('[data-condition-remove="class:movie"]').trigger('click')
        await bar.get(`[data-condition-remove="category:${CATEGORY_ID}"]`).trigger('click')
        await bar.get('[data-condition-remove="keyword"]').trigger('click')

        expect(bar.emitted('remove-tag')).toEqual([[includedTag]])
        expect(bar.emitted('remove-exclude')).toEqual([[excludedTag]])
        expect(bar.emitted('remove-resource-class')).toEqual([[['video', 'videoFolder']]])
        expect(bar.emitted('remove-category')).toEqual([[CATEGORY_ID]])
        expect(bar.emitted('remove-condition')).toEqual([['keyword']])
        expect(bar.emitted('set-mode')).toBeUndefined()
        expect(bar.emitted('clear-all')).toBeUndefined()
        expect(conditions).toEqual(conditionsSnapshot)
      } finally {
        bar.unmount()
      }
    })
  })

  it('keeps mode and clear actions controlled by parent props without cascading removals', async () => {
    await withChineseLocale(async () => {
      const initialConditions = makeConditions({ tags: ['故事'], tagMode: 'all' })
      const initialConditionsSnapshot = structuredClone(initialConditions)
      const bar = mountBar(initialConditions)

      try {
        const allButton = bar.get('.scb-mode-btn:first-child')
        const anyButton = bar.get('.scb-mode-btn:last-child')
        expect(allButton.attributes('aria-pressed')).toBe('true')
        expect(anyButton.attributes('aria-pressed')).toBe('false')

        await anyButton.trigger('click')

        expect(bar.emitted('set-mode')).toEqual([['any']])
        expect(allButton.attributes('aria-pressed')).toBe('true')
        expect(anyButton.attributes('aria-pressed')).toBe('false')

        const updatedConditions = makeConditions({ tags: ['故事'], tagMode: 'any' })
        const updatedConditionsSnapshot = structuredClone(updatedConditions)
        await bar.setProps({ conditions: updatedConditions })
        expect(allButton.attributes('aria-pressed')).toBe('false')
        expect(anyButton.attributes('aria-pressed')).toBe('true')

        await bar.get('[data-condition-clear-all]').trigger('click')

        expect(bar.emitted('set-mode')).toEqual([['any']])
        expect(bar.emitted('clear-all')).toEqual([[]])
        expect(bar.emitted('remove-tag')).toBeUndefined()
        expect(bar.emitted('remove-exclude')).toBeUndefined()
        expect(bar.emitted('remove-resource-class')).toBeUndefined()
        expect(bar.emitted('remove-category')).toBeUndefined()
        expect(bar.emitted('remove-condition')).toBeUndefined()
        expect(initialConditions).toEqual(initialConditionsSnapshot)
        expect(updatedConditions).toEqual(updatedConditionsSnapshot)

        await bar.setProps({ conditions: makeConditions() })
        expect(bar.find('.search-condition-bar').exists()).toBe(false)
      } finally {
        bar.unmount()
      }
    })
  })

  it('updates an asynchronously resolved category name while keeping its stable removal identity', async () => {
    await withChineseLocale(async () => {
      const bar = mountBar(makeConditions({ categoryIds: [CATEGORY_ID] }))

      try {
        const categorySelector = `[data-condition-key="category:${CATEGORY_ID}"]`
        const removeSelector = `[data-condition-remove="category:${CATEGORY_ID}"]`
        const originalChipElement = bar.get(categorySelector).element
        const originalRemoveElement = bar.get(removeSelector).element

        expect(bar.get(categorySelector).get('.scb-chip-label').text()).toBe('未命名分类')
        expect(bar.get(removeSelector).attributes('aria-label')).toBe('移除分类 未命名分类')

        await bar.setProps({ categories: [categoryRecord(CATEGORY_ID, '  \t  ')] })

        expect(bar.get(categorySelector).element).toBe(originalChipElement)
        expect(bar.get(categorySelector).get('.scb-chip-label').text()).toBe('未命名分类')
        expect(bar.get(removeSelector).element).toBe(originalRemoveElement)
        expect(bar.get(removeSelector).attributes('aria-label')).toBe('移除分类 未命名分类')

        const firstName = '含符号 🎐 的分类'
        await bar.setProps({ categories: [categoryRecord(CATEGORY_ID, firstName)] })

        expect(bar.get(categorySelector).element).toBe(originalChipElement)
        expect(bar.get(categorySelector).attributes('data-condition-key')).toBe(`category:${CATEGORY_ID}`)
        expect(bar.get(removeSelector).element).toBe(originalRemoveElement)
        expect(bar.get(categorySelector).get('.scb-chip-label').text()).toBe(firstName)
        expect(bar.get(removeSelector).attributes('aria-label')).toBe(`移除分类 ${firstName}`)

        const changedName = `図書室と海辺の記録 — 夕暮れのコレクション 📚 · ${'あ'.repeat(72)}`
        await bar.setProps({ categories: [categoryRecord(CATEGORY_ID, changedName)] })

        expect(bar.get(categorySelector).element).toBe(originalChipElement)
        expect(bar.get(categorySelector).get('.scb-chip-label').text()).toBe(changedName)
        expect(bar.get(removeSelector).attributes('aria-label')).toBe(`移除分类 ${changedName}`)

        await bar.get(removeSelector).trigger('click')

        expect(bar.emitted('remove-category')).toEqual([[CATEGORY_ID]])
        expect(bar.emitted('remove-tag')).toBeUndefined()
        expect(bar.emitted('remove-exclude')).toBeUndefined()
        expect(bar.emitted('remove-resource-class')).toBeUndefined()
        expect(bar.emitted('set-mode')).toBeUndefined()
        expect(bar.emitted('remove-condition')).toBeUndefined()
        expect(bar.emitted('clear-all')).toBeUndefined()
      } finally {
        bar.unmount()
      }
    })
  })
})
