import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import AppIcon from '../components/common/AppIcon.vue'
import AdaptiveThemeIcon from '../components/theme-icons/AdaptiveThemeIcon.vue'
import SidebarThemeIcon from '../components/theme-icons/SidebarThemeIcon.vue'
import CategoryIconPicker from '../components/category/CategoryIconPicker.vue'
import { ICON_KEYS, ICON_REGISTRY, isCategoryIcon, getCategoryIconNodes, categoryIconVariant } from '../utils/iconRegistry'

const keys = ICON_KEYS.filter(isCategoryIcon)
describe('one trusted category geometry owner', () => {
  it('marks only the ten existing category keys without adding registry keys', () => {
    expect(keys.slice().sort()).toEqual(['anime','audio','game','manga','novel','other','single-image','software','video','website'])
    expect(ICON_KEYS).toHaveLength(75)
  })
  for (const name of keys) for (const size of [16,20,22,24,32,48]) {
    it(`${name}/${size} preserves identity and exact optical size across renderers`, () => {
      const expected = ICON_REGISTRY[name].nodes[0].attrs.d
      for (const component of [AppIcon, AdaptiveThemeIcon, SidebarThemeIcon]) {
        const wrapper = mount(component, { props: { name, size, decorative: true } })
        const svg = wrapper.get('svg')
        expect(svg.attributes('width')).toBe(String(size))
        expect(svg.attributes('data-category-variant')).toBe(size < 24 ? 'compact' : 'standard')
        expect(wrapper.get('path').attributes('d')).toBe(expected)
        expect(svg.attributes('stroke')).toBe('currentColor')
        expect(svg.attributes('stroke-width')).toBe(size < 24 ? '2' : '1.8')
        expect(wrapper.find('img').exists()).toBe(false)
        expect(svg.attributes('aria-hidden')).toBe('true')
        expect(wrapper.html()).not.toMatch(/standardOnly|paintRole|categoryOptical/)
        if (size < 24) expect(wrapper.html()).not.toContain('--color-accent')
        wrapper.unmount()
      }
    })
  }
  it('filters standard-only details without mutating frozen source and uses existing theme accent only when requested', () => {
    const before = JSON.stringify(ICON_REGISTRY)
    expect(getCategoryIconNodes('novel',22)).toHaveLength(2)
    expect(getCategoryIconNodes('novel',24)).toHaveLength(4)
    expect(JSON.stringify(getCategoryIconNodes('novel',32,true))).toContain('var(--color-accent, currentColor)')
    expect(JSON.stringify(getCategoryIconNodes('novel',32,false))).not.toContain('--color-accent')
    expect(categoryIconVariant(23.5)).toBe('compact')
    expect(JSON.stringify(ICON_REGISTRY)).toBe(before)
  })
  it('picker renders the shared compact geometry including its selected preview', () => {
    const wrapper = mount(CategoryIconPicker, { props: { modelValue: 'website' } })
    const website = wrapper.findAll('svg[data-icon-key="website"]')
    expect(website).toHaveLength(2)
    for (const svg of website) {
      expect(svg.attributes('width')).toBe('20')
      expect(svg.attributes('data-category-variant')).toBe('compact')
      expect(svg.get('path').attributes('d')).toBe(ICON_REGISTRY.website.nodes[0].attrs.d)
    }
  })
  it('retains 22px shared detail and isolated 52px icon-led minimal card glyphs', () => {
    expect(readFileSync(resolve('src/components/category/center/CategoryContextContent.vue'),'utf8')).toMatch(/<AppIcon[^>]+:size="22"/)
    expect(readFileSync(resolve('src/components/category/center/CategoryCard.vue'),'utf8')).toMatch(/<CategoryGlyph[^>]+:size="52"/)
  })
  it('does not alter functional glyph rendering or unknown-value fallback', () => {
    for (const name of ['close','trash','category-center','__proto__','../../evil.svg']) {
      const wrapper = mount(AppIcon,{ props:{name,size:22,themed:true} })
      expect(wrapper.get('svg').attributes('data-category-variant')).toBeUndefined()
      expect(wrapper.html()).not.toContain('--color-accent')
      expect(wrapper.get('svg').attributes('stroke-width')).toBe('1.8')
    }
  })
  it('all50 existing SVG compatibility exports match the shared registry', () => {
    expect(execFileSync(process.execPath,['scripts/generate-category-icons.cjs','--check'],{encoding:'utf8'})).toContain('Verified 50')
  })
})
