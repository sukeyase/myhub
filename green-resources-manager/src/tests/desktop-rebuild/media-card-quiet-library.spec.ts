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
  it('scopes semantic tokens to the pilot, uses native cover shapes and bounds long titles', () => {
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
    expect(styles).toContain('@media (hover: hover) and (pointer: fine)')
    expect(styles).toContain('translateY(-2px)')
    expect(styles).not.toContain('.media-image__backdrop')
    expect(styles).toMatch(/\[data-myhub-media-card\]\.media-card--resource-library\[data-library-cover-shape=portrait\] \.media-image\s*\{\s*aspect-ratio: 3 \/ 4;/)
    expect(styles).toContain('aspect-ratio: 1 / 1')
    expect(styles).toContain('aspect-ratio: 16 / 9')
    expect(styles).toContain('object-position: center 18%')
    expect(styles).toContain('color-mix(in srgb, var(--text-primary) 4.5%, var(--bg-card))')
    expect(styles).toContain('line-height: 1.38')
    expect(styles).toContain('-webkit-line-clamp: 4')
    expect(styles).toContain('@media (forced-colors: active)')
    expect(styles).toContain('@media (prefers-reduced-motion: reduce)')

    const selectors: string[] = []
    postcss.parse(compileString(styles).css).walkRules(rule => {
      selectors.push(...rule.selectors)
    })
    expect(selectors.length).toBeGreaterThan(0)
    expect(selectors.every(selector => selector.includes('[data-myhub-media-card]'))).toBe(true)
  })

  it('uses compact 26px status badges and validates the linked-group dual box and alignment', async () => {
    const styles = readFileSync(resolve(process.cwd(), 'src/styles/components/media-card.scss'), 'utf8')
    const compiled = postcss.parse(compileString(styles).css)
    const declarations = (selectorPart: string, property: string) => {
      const values: string[] = []
      compiled.walkRules(rule => {
        if (!rule.selectors.some(selector => selector.includes('.media-card--resource-library') && selector.includes(selectorPart))) return
        rule.walkDecls(property, declaration => {
          values.push(declaration.value)
        })
      })
      return values
    }

    for (const badge of ['.favorite-indicator', '.folder-indicator', '.file-error-icon', '.archive-icon']) {
      expect(declarations(badge, 'width')).toContain('26px')
      expect(declarations(badge, 'height')).toContain('26px')
      expect(declarations(badge, 'border-radius')).toContain('50%')
      expect(declarations(badge, 'backdrop-filter')).toContain('blur(8px)')
    }

    expect(declarations('.group-badge', 'min-width')).toContain('44px')
    expect(styles).toContain('max-width: min(148px, calc(100% - var(--group-badge-left-space) - var(--group-badge-right-offset)));')
    expect(declarations('.group-badge', 'max-width').some(value => value.includes('min(148px')
      && value.includes('100% - var(--group-badge-left-space) - var(--group-badge-right-offset)'))).toBe(true)
    expect(declarations('.group-badge', '--group-badge-left-space')).toContain('44px')
    expect(declarations('.group-badge', '--group-badge-right-offset')).toContain('8px')
    expect(declarations('.group-badge', 'height')).toContain('44px')
    expect(declarations('.group-badge', 'min-height')).toContain('44px')
    expect(declarations('.group-badge', 'background')).toContain('transparent')
    expect(declarations('.group-badge', 'border')).toContain('0')
    expect(declarations('.group-badge', 'border-radius')).toContain('0')
    expect(declarations('.group-badge', 'appearance')).toContain('none')
    expect(declarations('.group-badge', '-webkit-appearance')).toContain('none')
    expect(declarations('.group-badge__visual', 'height')).toContain('26px')
    expect(declarations('.group-badge__visual', 'max-width')).toContain('100%')
    expect(declarations('.group-badge__visual', 'padding')).toContain('0 8px')
    expect(declarations('.group-badge__visual', 'border-radius')).toContain('999px')
    expect(declarations('.group-badge__visual', 'border'))
      .toContain('1px solid color-mix(in srgb, currentColor 30%, var(--media-card-border))')
    expect(declarations('.group-badge__visual', 'background'))
      .toContain('color-mix(in srgb, var(--media-card-surface) 82%, transparent)')
    expect(declarations('.group-badge__visual', 'backdrop-filter')).toContain('blur(8px)')
    expect(declarations('.group-badge__visual', 'white-space')).toContain('nowrap')
    expect(declarations('.group-badge__visual', 'font-size')).toContain('var(--font-size-xs, 0.6875rem)')
    expect(declarations('.group-badge__visual > .app-icon', 'flex')).toContain('0 0 13px')
    expect(declarations('.group-badge__name', 'text-overflow')).toContain('ellipsis')
    expect(declarations('.favorite-indicator', 'top')).toContain('max(9px, 8px * var(--card-scale, 1))')
    expect(styles).toContain('top: max(0px, calc(max(9px, 8px * var(--card-scale, 1)) - 9px));')
    expect(declarations('.group-badge', 'top')).toContain('max(0px, max(9px, 8px * var(--card-scale, 1)) - 9px)')

    const starTop = (scale: number) => Math.max(9, 8 * scale)
    const targetTop = (scale: number) => Math.max(0, starTop(scale) - 9)
    for (const scale of [0.8, 1, 1.25, 2]) {
      expect(targetTop(scale) + 22).toBe(starTop(scale) + 13)
      expect(48 - (Math.max(6, 8 * scale) + 26)).toBeGreaterThan(0)
    }

    expect(declarations('.group-badge--with-favorite', '--group-badge-right-offset')).toContain('48px')
    expect(declarations('.group-badge--with-selection', '--group-badge-right-offset').some(value => value.includes('max(32px, 36px * var(--card-scale, 1))'))).toBe(true)
    expect(declarations('.group-badge--with-left-status', '--group-badge-left-space').some(value => value.includes('max(28px, 32px * var(--card-scale, 1))'))).toBe(true)
    expect(declarations('.group-badge--with-dual-left-status', '--group-badge-left-space').some(value => value.includes('max(3px, 4px * var(--card-scale, 1))'))).toBe(true)
    expect(styles).toContain('@container media-card-cover (max-width: 176px)')
    expect(styles).toContain('media-card--resource-library-status-collision .top-left-indicators')
    expect(styles).toContain('top: calc(39px + max(9px, 8px * var(--card-scale, 1)));')

    const selectionHitSize = (scale: number) => Math.max(32, 36 * scale)
    const selectionRight = (scale: number) => Math.max(6, 8 * scale) + selectionHitSize(scale) + 8
    expect(selectionHitSize(0.8)).toBe(32)
    expect(selectionHitSize(2)).toBe(72)
    for (const scale of [0.8, 1, 2]) {
      const checkboxLeftInset = Math.max(6, 8 * scale) + selectionHitSize(scale)
      expect(selectionRight(scale) - checkboxLeftInset).toBe(8)
    }

    expect(readFileSync(resolve(process.cwd(), 'src/components/media-card/ResourceLibraryMediaCard.vue'), 'utf8'))
      .toContain('<AppIcon name="link" decorative size="13" />')

    const unstarred = card({ groupBadge: '创作者合集' })
    const unstarredButton = unstarred.get('button.group-badge')
    expect(unstarredButton.element.tagName).toBe('BUTTON')
    expect(unstarredButton.attributes('aria-label')).toBeTruthy()
    expect(unstarredButton.classes()).not.toContain('group-badge--with-favorite')
    expect(unstarredButton.find('.group-badge__visual').exists()).toBe(true)

    const starred = card({ item: { ...resource, isFavorite: true }, groupBadge: '创作者合集' })
    expect(starred.find('.favorite-indicator').exists()).toBe(true)
    expect(starred.get('button.group-badge').classes()).toContain('group-badge--with-favorite')
    expect(starred.get('button.group-badge').attributes('type')).toBe('button')

    const multiSelect = card({
      item: { ...resource, isFavorite: true, isArchive: true, resourcePath: 'C:/owned-fixture/archive.zip' },
      type: 'game',
      fileExists: false,
      isMultiSelectMode: true,
      groupBadge: '创作者合集名称较长',
    })
    const multiGroupButton = multiSelect.get('button.group-badge')
    expect(multiGroupButton.classes()).toContain('group-badge--with-selection')
    expect(multiGroupButton.classes()).toContain('group-badge--with-left-status')
    expect(multiGroupButton.classes()).toContain('group-badge--with-dual-left-status')
    expect(multiSelect.find('.file-error-icon').exists()).toBe(true)
    expect(multiSelect.find('.archive-icon').exists()).toBe(true)
    expect(multiSelect.find('.favorite-indicator').exists()).toBe(false)
    expect(multiSelect.classes()).toContain('media-card--resource-library-status-collision')
    await multiGroupButton.trigger('click')
    expect(multiSelect.emitted('group-badge-click')).toEqual([['创作者合集名称较长']])
    expect(multiSelect.emitted('toggle-select')).toBeUndefined()
    expect(multiSelect.emitted('click')).toBeUndefined()
    await multiSelect.get('input[type="checkbox"]').setValue(true)
    expect(multiSelect.emitted('toggle-select')).toHaveLength(1)
    expect(multiSelect.emitted('group-badge-click')).toHaveLength(1)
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
