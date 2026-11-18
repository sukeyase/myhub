import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import CategoryGlyph from '../components/category/center/CategoryGlyph.vue'
import { CATEGORY_GLYPHS, categoryGlyphKey } from '../components/category/center/categoryGlyphs'

describe('category-center minimal glyphs', () => {
  it.each(Object.keys(CATEGORY_GLYPHS))('%s uses consistent monochrome geometry', name => {
    const w = mount(CategoryGlyph, { props: { name, size: 28, decorative: true } })
    const svg = w.get('svg')
    expect(svg.attributes()).toMatchObject({ viewBox: '0 0 24 24', width: '28', height: '28', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })
    expect(w.findAll('path').length).toBeGreaterThan(0)
    expect(w.find('image,img,rect[fill],path[fill]').exists()).toBe(false)
    w.unmount()
  })
  it('normalizes legacy aliases and safely falls back to folder', () => {
    expect(categoryGlyphKey('singleImage')).toBe('single-image')
    expect(categoryGlyphKey('games')).toBe('game')
    expect(categoryGlyphKey('')).toBe('folder')
    expect(categoryGlyphKey('<svg onload=evil>')).toBe('folder')
    expect(categoryGlyphKey('icon:star-outline')).toBe('star-outline')
  })
  it('preserves named/decorative accessibility and explicit custom symbols', () => {
    const w = mount(CategoryGlyph, { props: { name: 'folder', label: 'Custom collection' } })
    expect(w.get('svg').attributes()).toMatchObject({ role: 'img', 'aria-label': 'Custom collection' })
    w.unmount()
    const custom = mount(CategoryGlyph, { props: { name: 'star-outline', decorative: true } })
    expect(custom.get('svg').attributes('data-icon-key')).toBe('star-outline')
    expect(custom.get('svg').attributes('aria-hidden')).toBe('true')
    custom.unmount()
  })
  it('is isolated from global navigation and accepts no SVG markup', () => {
    const source = readFileSync('src/components/category/center/CategoryGlyph.vue', 'utf8')
    expect(source).not.toContain('v-html')
    expect(source).not.toContain('AdaptiveThemeIcon')
    expect(source).toContain('inheritAttrs: false')
  })
})
