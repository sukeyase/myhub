import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss from 'postcss'
import { compileString } from 'sass'
import MediaCard from '../../components/MediaCard.vue'
import FunCard from '../../fun-ui/data-display/Card/FunCard.vue'
import i18n, { setLanguage } from '../../locales'
import { __resetThemeAssetsForTest } from '../../composables/themeAssets/useThemeAssets'

const wrappers: VueWrapper[] = []
const title = '星际旅行：一本有很长标题的小说 / A very long resource title'
const resource = { id: 'quiet-library-fixture', name: title, resourceType: 'novel', coverPath: 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=', tags: ['收藏'] }
function card(props: Record<string, unknown> = {}) {
  const wrapper = mount(MediaCard, {
    props: { item: resource, type: 'novel', resourceLibraryPresentation: true, ...props },
    global: { plugins: [i18n], components: { 'fun-card': FunCard }, stubs: { AppIcon: true, 'fun-tag': true } },
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  return wrapper
}
beforeEach(() => { setActivePinia(createPinia()); setLanguage('zh-CN') })
afterEach(() => { wrappers.splice(0).forEach(w => w.unmount()); __resetThemeAssetsForTest(); document.body.innerHTML = '' })

describe('quiet library card interaction contracts', () => {
  it('offers a named keyboard entry with the full, visually clamped title', async () => {
    const wrapper = card()
    const root = wrapper.find('.media-card')
    expect(root.attributes('tabindex')).toBe('0')
    expect(root.attributes('role')).toBe('group')
    expect(root.attributes('aria-label')).toBe(title)
    expect(wrapper.find('.media-title > span').attributes('title')).toBe(title)
    await root.trigger('keydown', { key: 'Enter' })
    await root.trigger('keydown', { key: ' ' })
    expect(wrapper.emitted('click')).toHaveLength(2)
    expect(wrapper.emitted('click')?.[0]).toEqual([resource])
    expect(wrapper.emitted('action')).toBeUndefined()
  })
  it('uses the existing selection event for root keys and direct checkbox change', async () => {
    const wrapper = card({ isMultiSelectMode: true, isSelected: false })
    const root = wrapper.find('.media-card')
    const checkbox = wrapper.find('input[type="checkbox"]')
    expect(checkbox.attributes('aria-label')).toBe(title)
    await root.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('toggle-select')).toHaveLength(1)
    await checkbox.setValue(true)
    expect(wrapper.emitted('toggle-select')).toHaveLength(2)
    await checkbox.trigger('keydown', { key: ' ' })
    expect(wrapper.emitted('toggle-select')).toHaveLength(2)
    expect(wrapper.emitted('click')).toBeUndefined()
    expect(wrapper.emitted('action')).toBeUndefined()
  })
  it('keeps the exhausted cover fallback before library controls in reading order', async () => {
    const wrapper = card({ resourceLibrarySummaryOnly: true, isMultiSelectMode: true, isSelected: true })
    const image = wrapper.get('.media-image img').element
    await wrapper.get('.media-image img').trigger('error')
    await wrapper.get('.media-image img').trigger('error')
    await wrapper.get('.media-image img').trigger('error')

    const children = Array.from(wrapper.get('.media-image').element.children)
    const readingOrder = children.map(child => {
      if (child === image) return 'cover'
      if (child.classList.contains('resource-library-cover-fallback')) return 'fallback'
      if (child.classList.contains('multi-select-checkbox')) return 'control'
      return child.tagName.toLowerCase()
    })
    expect(readingOrder).toEqual(['cover', 'fallback', 'control'])
  })
  it('does not let nested action or tag keys activate the card', async () => {
    const wrapper = card({ tagsClickable: true })
    const tag = wrapper.find('.media-tag-clickable')
    await tag.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('tag-click')).toHaveLength(1)
    expect(wrapper.emitted('click')).toBeUndefined()
    const action = wrapper.find('.resource-library-action')
    await action.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('action')).toHaveLength(1)
    expect(wrapper.emitted('click')).toBeUndefined()
  })
  it('announces detail selection and preserves context menu payload', async () => {
    const wrapper = card({ isDetailSelected: true })
    const root = wrapper.find('.media-card')
    expect(root.attributes('aria-current')).toBe('true')
    await root.trigger('contextmenu')
    expect(wrapper.emitted('contextmenu')).toHaveLength(1)
    const propItem = Reflect.get(wrapper.props(), 'item')
    expect(propItem).toMatchObject(resource)
    expect(wrapper.emitted('contextmenu')?.[0]?.[1]).toBe(propItem)
    await wrapper.setProps({ isDetailSelected: false })
    expect(root.attributes('aria-current')).toBeUndefined()
  })
  it('leaves legacy keyboard behavior and aggregate read-only boundary intact', async () => {
    expect(card({ resourceLibrarySummaryOnly: true }).find('.resource-library-more').exists()).toBe(false)
    const legacy = card({ resourceLibraryPresentation: false, showResourceMenu: true })
    expect(legacy.find('.resource-library-more').exists()).toBe(false)
    await legacy.find('.media-card').trigger('keydown', { key: 'Enter' })
    expect(legacy.emitted('click')).toBeUndefined()
    expect(legacy.find('.media-card').attributes('tabindex')).toBeUndefined()
    const aggregate = card({ aggregateReadOnly: true, showResourceMenu: true })
    expect(aggregate.find('.resource-library-more').exists()).toBe(false)
    await aggregate.find('.media-card').trigger('keydown', { key: 'Enter' })
    await aggregate.find('.media-card').trigger('contextmenu')
    expect(aggregate.emitted('click')).toHaveLength(1)
    expect(aggregate.emitted('contextmenu')).toBeUndefined()
    expect(aggregate.find('.resource-library-action').exists()).toBe(false)
  })
})

describe('quiet library visual safety contracts', () => {
  it('scopes semantic tokens to the pilot, retains full covers and bounds long titles', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/components/MediaCard.vue'), 'utf8')
    const styles = readFileSync(resolve(process.cwd(), 'src/styles/components/media-card.scss'), 'utf8')
    const tokens = readFileSync(resolve(process.cwd(), 'src/styles/components/media-card-tokens.css'), 'utf8')
    expect(source).toContain('<style scoped src="../styles/components/media-card-tokens.css">')
    expect(source).toContain("import '../styles/components/media-card.scss'")
    expect(styles).toContain('[data-myhub-media-card]')
    expect(tokens).toContain('.media-card--resource-library')
    expect(tokens).toContain('--resource-card-cover-fit: contain')
    expect(tokens).toContain('--resource-card-title-lines: 2')
    expect(styles).toContain('object-fit: var(--resource-card-cover-fit, contain)')
    expect(styles).toContain('@media (hover: none)')
    expect(styles).toContain('@media (forced-colors: active)')
    expect(styles).toContain('@media (prefers-reduced-motion: reduce)')

    const selectors: string[] = []
    postcss.parse(compileString(styles).css).walkRules(rule => {
      selectors.push(...rule.selectors)
    })
    expect(selectors.length).toBeGreaterThan(0)
    expect(selectors.every(selector => selector.includes('[data-myhub-media-card]'))).toBe(true)
  })
})

it('keeps default and built-in supporting text above 4.5:1 without changing global theme colors', () => {
  const base = readFileSync(resolve(process.cwd(), 'src/styles/base/tokens.css'), 'utf8')
  const themes = readFileSync(resolve(process.cwd(), 'src/styles/themes/abd.css'), 'utf8')
  const dark = readFileSync(resolve(process.cwd(), 'src/styles/themes/dark.css'), 'utf8')
  const tokens = readFileSync(resolve(process.cwd(), 'src/styles/components/media-card-tokens.css'), 'utf8')
  expect(tokens).toContain('color-mix(in srgb, var(--text-secondary) 75%, var(--text-primary))')
  const color = (source: string, name: string) => {
    const value = source.match(new RegExp('--' + name + ':\\s*(#[0-9a-fA-F]{6})\\s*;'))?.[1]
    if (!value) throw new Error('Missing concrete built-in color: ' + name)
    return [1, 3, 5].map(offset => parseInt(value.slice(offset, offset + 2), 16) / 255)
  }
  const luminance = (channels: number[]) => channels
    .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    .reduce((sum, c, index) => sum + c * [0.2126, 0.7152, 0.0722][index]!, 0)
  for (const theme of ['light', 'dark', 'a', 'b', 'd']) {
    const palette = theme === 'light' ? base : theme === 'dark' ? dark
      : themes.slice(themes.indexOf('[data-theme="' + theme + '"] {'))
    const primary = color(palette, 'text-primary')
    const secondary = color(palette, 'text-secondary')
    const foreground = luminance(secondary.map((c, i) => c * 0.75 + primary[i]! * 0.25))
    const background = luminance(color(palette, 'bg-card'))
    const ratio = (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05)
    expect(ratio, theme + ' supporting-text contrast').toBeGreaterThanOrEqual(4.5)
  }
})
