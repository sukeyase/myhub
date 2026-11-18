import { compileStyle, parse } from '@vue/compiler-sfc'
import AppBrandMark from '../components/app-shell/AppBrandMark.vue'
import { APP_MARK_BY_PACK } from '../utils/themeAssetIndex'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import SidebarThemeIcon from '../components/theme-icons/SidebarThemeIcon.vue'
import { ICON_KEYS, isCategoryIcon } from '../utils/iconRegistry'
import { SIDEBAR_ICON_PATHS, sidebarIconPaths } from '../components/theme-icons/sidebarIconGeometry'

const themes = ['a', 'b', 'd'] as const
const functionalKeys = Object.keys(SIDEBAR_ICON_PATHS)
const categoryKeys = ICON_KEYS.filter(isCategoryIcon)
const keys = [...functionalKeys, ...categoryKeys]
describe('scoped compact sidebar drawings', () => {
  it('limits the replacement to the 24 built-in navigation keys', () => {
    expect(functionalKeys).toHaveLength(14)
    expect(categoryKeys).toHaveLength(10)
    expect(keys).toHaveLength(24)
    for (const file of ['GamePage', 'ImagePage', 'singleImagePage', 'animePage', 'audioPage', 'novelPage', 'softwarePage', 'videoPage', 'websitePage', 'otherPage']) {
      const config = JSON.parse(readFileSync(resolve('configs/pages', `${file}.json`), 'utf8'))
      expect(keys).toContain(config.icon.replace('icon:', ''))
    }
  })
  for (const themeId of themes) {
    for (const name of keys) {
      it(`${themeId}/${name} is a crisp inline semantic icon inheriting selection color`, () => {
        const wrapper = mount(SidebarThemeIcon, { props: { name, themeId, size: 20, decorative: true } })
        const svg = wrapper.get('svg')
        expect(svg.attributes('viewBox')).toBe('0 0 24 24')
        expect(svg.attributes('stroke')).toBe('currentColor')
        expect(svg.attributes('width')).toBe('20')
        expect(svg.attributes('height')).toBe('20')
        expect(svg.attributes('aria-hidden')).toBe('true')
        expect(svg.attributes('aria-label')).toBeUndefined()
        expect(wrapper.find('img').exists()).toBe(false)
        expect(wrapper.findAll('path').length).toBeGreaterThan(0)
        expect(wrapper.html()).not.toMatch(/<image|<filter|#[0-9a-f]{6}/i)
      })
    }
  }
  it('reacts to name, theme, size and accessibility changes without remounting', async () => {
    const wrapper = mount(SidebarThemeIcon, { props: { name: 'icon:home', themeId: 'a', label: 'Home', size: 16 } })
    expect(wrapper.get('svg').attributes('role')).toBe('img')
    const original = wrapper.get('path').attributes('d')
    await wrapper.setProps({ themeId: 'b', size: 24, ariaLabel: '主页' })
    expect(wrapper.get('path').attributes('d')).not.toBe(original)
    expect(wrapper.get('svg').attributes('width')).toBe('24')
    expect(wrapper.get('svg').attributes('aria-label')).toBe('主页')
    await wrapper.setProps({ themeId: 'd', name: 'novel', decorative: true })
    expect(wrapper.get('svg').attributes('data-category-variant')).toBe('standard')
    expect(wrapper.findAll('path')).toHaveLength(4)
    expect(wrapper.get('svg').attributes('aria-label')).toBeUndefined()
  })
  it('uses the trusted AppIcon fallback for custom keys and untrusted names', () => {
    for (const [name, expected] of [['paw', 'paw'], ['../../evil.svg', 'placeholder']]) {
      const wrapper = mount(SidebarThemeIcon, { props: { name, themeId: 'd', label: 'Category' } })
      expect(wrapper.get('svg').attributes('data-icon-key')).toBe(expected)
      expect(wrapper.get('svg').attributes('aria-label')).toBe('Category')
      expect(wrapper.find('img').exists()).toBe(false)
    }
  })
  it('keeps category geometry in the shared registry and functional paths unchanged', () => {
    expect(functionalKeys).not.toContain('novel')
    expect(functionalKeys).not.toContain('game')
    expect(sidebarIconPaths('search', 'd')).toEqual(SIDEBAR_ICON_PATHS.search)
  })
  it('is wired only into the two actual sidebar consumers', () => {
    for (const file of ['AppNavMenu.vue', 'AppUserSummaryCard.vue']) {
      expect(readFileSync(resolve('src/components/app-shell', file), 'utf8')).toContain("import AdaptiveThemeIcon from '../theme-icons/SidebarThemeIcon.vue'")
    }
    expect(readFileSync(resolve('src/components/theme-icons/AdaptiveThemeIcon.vue'), 'utf8')).not.toContain('SidebarThemeIcon')
  })
})


describe('compact sidebar brand and selected ink', () => {
  it('compiles the complete active-icon selector without styling all active buttons', () => {
    const source = readFileSync(resolve('src/components/theme-icons/SidebarThemeIcon.vue'), 'utf8')
    const { descriptor } = parse(source)
    const compiled = compileStyle({ source: descriptor.styles[0].content, filename: 'SidebarThemeIcon.vue', id: 'data-v-icon-test', scoped: true })
    expect(compiled.errors).toEqual([])
    expect(compiled.code).toContain('button[aria-current="page"] .sidebar-theme-icon {')
    expect(compiled.code).not.toContain('button[aria-current="page"] {')
  })
  for (const [theme, path] of Object.entries(APP_MARK_BY_PACK)) {
    it(`replaces only the built-in ${theme} small brand and preserves named button/click`, async () => {
      const wrapper = mount(AppBrandMark, { props: { logoIcon: `file:///app/${path}`, appTitle: '我的收藏', appSubtitle: '', version: '1' } })
      expect(wrapper.find('img').exists()).toBe(false)
      expect(wrapper.get('svg').attributes('viewBox')).toBe('0 0 24 24')
      expect(wrapper.get('svg').attributes('aria-hidden')).toBe('true')
      expect(wrapper.get('button').attributes('aria-label')).toBe('我的收藏')
      await wrapper.get('button').trigger('click')
      expect(wrapper.emitted('logo-click')).toEqual([[]])
      await wrapper.setProps({ logoIcon: 'data:image/png;base64,AAAA' })
      expect(wrapper.find('svg').exists()).toBe(false)
      expect(wrapper.get('img').attributes('src')).toBe('data:image/png;base64,AAAA')
      await wrapper.get('img').trigger('error')
      expect(wrapper.emitted('logo-error')).toEqual([[]])
    })
  }
})
