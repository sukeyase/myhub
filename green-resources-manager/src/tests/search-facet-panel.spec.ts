/**
 * SearchFacetPanel 组件测试 — Phase 17 Round 3 修复
 *
 * 覆盖：三动作按钮（AND 包含 / OR 任一 / 排除）、三个独立计数
 * （includeCount / anyCount / excludeCount）精确渲染与事件发出。
 * 断言基于 data-* 属性与文本，不只断言文本存在。
 */
import { describe, it, expect, beforeAll, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import i18n, { setLanguage } from '../locales'
import SearchFacetPanel from '../components/SearchFacetPanel.vue'
import type { SearchFacet } from '../types/search'

const FACETS: SearchFacet[] = [
  { tagCanonical: 'rpg', tagDisplay: 'RPG', includeCount: 4, excludeCount: 6, anyCount: 7 },
  { tagCanonical: '冒险', tagDisplay: '冒险', includeCount: 12, excludeCount: 1, anyCount: 12 },
]

beforeAll(() => {
  setLanguage('zh-CN')
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('SearchFacetPanel 三动作与计数（FP）', () => {
  it('FP-01: 每个 facet 渲染三个动作按钮，计数精确分离', () => {
    const w = mount(SearchFacetPanel, { props: { facets: FACETS }, global: { plugins: [i18n as any] } })
    const items = w.findAll('.sfp-item')
    expect(items.length).toBe(2)

    const first = items[0]
    expect(first.find('.sfp-tag').text()).toBe('#RPG')
    const include = first.find('.sfp-btn-include')
    const any = first.find('.sfp-btn-any')
    const exclude = first.find('.sfp-btn-exclude')
    // AND 动作 → includeCount
    expect(include.attributes('data-facet-action')).toBe('include')
    expect(include.attributes('data-facet-count')).toBe('4')
    expect(include.text()).toContain('4')
    // OR 动作 → anyCount
    expect(any.attributes('data-facet-action')).toBe('any')
    expect(any.attributes('data-facet-count')).toBe('7')
    expect(any.text()).toContain('7')
    // 排除动作 → excludeCount
    expect(exclude.attributes('data-facet-action')).toBe('exclude')
    expect(exclude.attributes('data-facet-count')).toBe('6')
    expect(exclude.text()).toContain('6')
    // 三个计数互不相同且与 includeCount 一致的文案分离
    expect(include.attributes('data-facet-count')).not.toBe(any.attributes('data-facet-count'))
    expect(any.attributes('data-facet-count')).not.toBe(exclude.attributes('data-facet-count'))

    const second = items[1]
    expect(second.find('.sfp-btn-include').attributes('data-facet-count')).toBe('12')
    expect(second.find('.sfp-btn-any').attributes('data-facet-count')).toBe('12')
    expect(second.find('.sfp-btn-exclude').attributes('data-facet-count')).toBe('1')
    w.unmount()
  })

  it('FP-02: 点击 AND 按钮发出 facet-include（携带完整 facet）', async () => {
    const w = mount(SearchFacetPanel, { props: { facets: FACETS }, global: { plugins: [i18n as any] } })
    await w.find('.sfp-btn-include').trigger('click')
    expect(w.emitted('facet-include')).toBeTruthy()
    expect(w.emitted('facet-include')![0][0]).toEqual(FACETS[0])
    expect(w.emitted('facet-any')).toBeUndefined()
    expect(w.emitted('facet-exclude')).toBeUndefined()
    w.unmount()
  })

  it('FP-03: 点击 OR 按钮发出 facet-any', async () => {
    const w = mount(SearchFacetPanel, { props: { facets: FACETS }, global: { plugins: [i18n as any] } })
    await w.find('.sfp-btn-any').trigger('click')
    expect(w.emitted('facet-any')).toBeTruthy()
    expect(w.emitted('facet-any')![0][0]).toEqual(FACETS[0])
    w.unmount()
  })

  it('FP-04: 点击排除按钮发出 facet-exclude', async () => {
    const w = mount(SearchFacetPanel, { props: { facets: FACETS }, global: { plugins: [i18n as any] } })
    await w.find('.sfp-btn-exclude').trigger('click')
    expect(w.emitted('facet-exclude')).toBeTruthy()
    expect(w.emitted('facet-exclude')![0][0]).toEqual(FACETS[0])
    w.unmount()
  })

  it('FP-05: 空 facets 不渲染面板', () => {
    const w = mount(SearchFacetPanel, { props: { facets: [] }, global: { plugins: [i18n as any] } })
    expect(w.find('.search-facet-panel').exists()).toBe(false)
    w.unmount()
  })

  it('FP-06: 按钮键盘可访问（原生 button + aria-label）', () => {
    const w = mount(SearchFacetPanel, { props: { facets: FACETS }, global: { plugins: [i18n as any] } })
    const include = w.find('.sfp-btn-include')
    expect(include.element.tagName).toBe('BUTTON')
    expect(include.attributes('aria-label')).toBeTruthy()
    expect(include.attributes('type')).toBe('button')
    w.unmount()
  })
})
