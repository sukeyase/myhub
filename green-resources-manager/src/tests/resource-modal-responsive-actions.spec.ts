import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss, { type Root } from 'postcss'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { compile } from 'sass'

const source = (file: string) => readFileSync(resolve(file), 'utf8')
const dialog = source('src/components/ResourcesEditDialog.vue')
const form = source('src/components/ResourceMetadataForm.vue')
const tags = source('src/components/TagSelectionPanel.vue')
const cssRule = (text: string, selector: string) => text.slice(text.indexOf('<style')).split(`${selector} {`)[1]?.split('}')[0] || ''

function componentCss(text: string, filename: string): Root {
  const parsed = parse(text, { filename })
  if (parsed.errors.length) throw parsed.errors[0]
  expect(parsed.descriptor.styles).toHaveLength(1)
  const style = parsed.descriptor.styles[0]!
  const compiled = compileStyle({
    source: style.content, filename, id: 'resource-modal-actions', scoped: false,
    preprocessLang: style.lang as 'scss' | undefined,
  })
  if (compiled.errors.length) throw compiled.errors[0]
  return postcss.parse(compiled.code)
}

const dialogCss = componentCss(dialog, 'ResourcesEditDialog.vue')
const formCss = componentCss(form, 'ResourceMetadataForm.vue')
const tagsCss = componentCss(tags, 'TagSelectionPanel.vue')
const buttonCss = postcss.parse(compile(resolve('src/styles/components/button.scss')).css)
const tokensCss = postcss.parse(source('src/styles/base/tokens.css'))
const defaultRoles: Record<string, string> = {}
tokensCss.walkRules(rule => {
  if (rule.parent?.type !== 'root' || rule.selector !== ':root') return
  rule.nodes.forEach(node => { if (node.type === 'decl') defaultRoles[node.prop] = node.value })
})

// These are compiled-CSS consumers, with explicit state/media selection.
// They verify authored roles and floors; native painting remains a runtime gate.
function actionValues(root: Root, classes: string, states: string[] = [], reduced = false): Record<string, string> {
  const element = document.createElement('button')
  element.className = classes
  states.forEach(state => element.setAttribute(`data-state-${state}`, ''))
  const values: Record<string, string> = {}
  root.walkRules(rule => {
    if (rule.parent?.type !== 'root') {
      if (rule.parent?.type !== 'atrule' || rule.parent.name !== 'media') return
      const activeMedia = rule.parent.params === '(hover: hover)' && states.includes('hover') ||
        rule.parent.params === '(prefers-reduced-motion: reduce)' && reduced
      if (!activeMedia) return
    }
    if (!rule.selectors.some(selector => !selector.includes('::') && !selector.includes(':deep(') && element.matches(
      selector.replace(/:(focus-visible|hover|active)\b/g, '[data-state-$1]'),
    ))) return
    rule.nodes.forEach(node => { if (node.type === 'decl') values[node.prop] = node.value })
  })
  return values
}

function roleValue(value: string | undefined, localRoles: Record<string, string> = {}, depth = 0): string {
  expect(value, 'required CSS value').toBeDefined()
  if (depth > 12) throw new Error('Circular CSS role')
  const variable = /^var\(\s*(--[\w-]+)\s*(?:,([\s\S]*))?\)$/.exec(value!.trim())
  if (!variable) return value!.trim()
  return roleValue(localRoles[variable[1]!] ?? defaultRoles[variable[1]!] ?? variable[2]?.trim(), localRoles, depth + 1)
}

function defaultPixels(value: string | undefined): number {
  const length = /^(\d+(?:\.\d+)?)(px|rem)$/.exec(roleValue(value))
  expect(length, 'native target floor in px or rem').not.toBeNull()
  // useAppearance uses 16px * fontScale. This is the default fontScale=1 contract.
  return Number(length![1]) * (length![2] === 'rem' ? 16 : 1)
}

// These assert authored layout contracts, not computed geometry or native screenshots.
describe('resource modal responsive/action source contracts', () => {
  it('bounds native-minimum layout and keeps tag panel readable without changing sibling DOM', () => {
    const wrapper = cssRule(dialog, '.modal-wrapper')
    expect(wrapper).toContain('width: min(820px, calc(100vw - 32px))')
    expect(wrapper).toContain('grid-template-columns: minmax(0, 5fr) minmax(220px, 3fr)')
    expect(dialog).toContain('class="resource-tag-panel"')
    expect(cssRule(dialog, '.modal-wrapper > .resource-tag-panel')).toContain('width: 100%')
    expect(cssRule(dialog, '.modal-content')).toContain('min-width: 0')
    expect(cssRule(dialog, '.modal-body')).toContain('min-height: 0')
    expect(cssRule(dialog, '.modal-body')).toContain('overflow-y: auto')
  })
  it('provides a narrow zoom and short-height single-scroller fallback', () => {
    expect(dialog).toContain('@media (max-width: 720px), (max-height: 620px)')
    const fallback = dialog.split('@media (max-width: 720px), (max-height: 620px)')[1]
    expect(fallback).toContain('max-height: calc(100dvh - 24px)')
    expect(fallback).toContain('overflow-y: auto')
    expect(fallback).toContain('max-height: none; margin: 0')
    expect(fallback).toContain('.modal-body { overflow: visible; }')
    expect(fallback).toContain('grid-template-columns: minmax(0, 1fr)')
    expect(fallback).toContain('grid-auto-rows: max-content')
    expect(fallback).toContain('.modal-wrapper > .resource-tag-panel { max-height: none; margin: 0; overflow: visible; }')
    expect(fallback).not.toContain('margin: 20px')
  })
  it('reserves solid primary for Confirm and makes form utilities secondary', () => {
    for (const [states, fill] of [
      [[], '--color-primary'], [['hover'], '--color-primary-hover'], [['active'], '--color-primary-active'],
    ] as const) {
      const confirm = actionValues(dialogCss, 'btn-confirm', [...states])
      expect(roleValue(confirm.background)).toBe(roleValue(`var(${fill})`))
      expect(roleValue(confirm.color)).toBe(roleValue('var(--action-primary-fg)'))
    }
    for (const classes of ['btn-browse', 'btn-cover-action']) {
      const utility = actionValues(formCss, classes)
      expect(roleValue(utility.background)).toBe(roleValue('var(--action-secondary-bg)'))
      expect(roleValue(utility.color)).toBe(roleValue('var(--text-primary)'))
      expect(roleValue(utility.background)).not.toBe(roleValue('var(--color-primary)'))
    }
    const cancel = actionValues(dialogCss, 'btn-cancel')
    expect(roleValue(cancel.background)).toBe(roleValue('var(--action-secondary-bg)'))
    expect(roleValue(cancel.color)).toBe(roleValue('var(--text-primary)'))
    const selectedTag = actionValues(tagsCss, 'tag-item-btn tag-item-selected')
    for (const states of [[], ['hover']]) {
      const tag = actionValues(tagsCss, 'tag-item-btn tag-item-selected', states)
      expect(roleValue(tag.color)).toBe(roleValue('var(--text-primary)'))
    }
    expect(roleValue(selectedTag.background)).toBe(roleValue('var(--color-primary-soft)'))
    expect(roleValue(selectedTag['border-color'])).toBe(roleValue('var(--color-primary)'))
    expect(form).not.toContain('background: #ef4444')
  })
  it('retains visible keyboard focus, 44px targets and reduced-motion support', () => {
    for (const [root, classes] of [
      [dialogCss, 'btn-confirm'], [dialogCss, 'btn-cancel'], [dialogCss, 'btn-close'],
      [formCss, 'btn-browse'], [formCss, 'btn-cover-action'], [formCss, 'btn-auto-detect'],
      [tagsCss, 'tag-item-btn tag-item-selected'],
    ] as const) {
      const values = actionValues(root, classes, ['focus-visible'])
      expect(defaultPixels(values['min-block-size'] ?? values['min-height']), classes).toBeGreaterThanOrEqual(44)
      expect(values.outline, classes).toBe('2px solid var(--color-primary)')
      expect(values['outline-offset'], classes).toBe('2px')
      // Every consumer is covered by the actual global preference rule, even
      // when a component intentionally has no transition/animation of its own.
      expect(actionValues(tokensCss, classes, [], true), classes).toMatchObject({
        'animation-duration': '0.01ms', 'animation-iteration-count': '1',
        'transition-duration': '0.01ms', 'scroll-behavior': 'auto',
      })
    }
    for (const classes of ['btn-confirm', 'btn-cancel', 'btn-close']) {
      expect(actionValues(buttonCss, classes, [], true).transition).toBe('none')
    }
    for (const classes of ['btn-browse', 'btn-cover-action', 'btn-auto-detect']) {
      expect(actionValues(formCss, classes, [], true).transition).toBe('none')
    }
    const preferencePriority: Record<string, boolean> = {}
    tokensCss.walkAtRules('media', media => {
      if (media.params !== '(prefers-reduced-motion: reduce)') return
      media.walkDecls(declaration => { preferencePriority[declaration.prop] = Boolean(declaration.important) })
    })
    expect(preferencePriority).toMatchObject({
      'animation-duration': true, 'animation-iteration-count': true,
      'transition-duration': true, 'scroll-behavior': true,
    })
    expect(tags).not.toContain('debug-info')
  })
  it.each([['a', 'light'], ['b', 'light'], ['d', 'light'], ['a', 'dark'], ['b', 'dark'], ['d', 'dark'], ['dark', 'dark']])('%s/%s primary foreground exceeds 4.5:1 in every button state', (theme, scheme) => {
    const values: Record<string, string> = {}
    const root = document.createElement('html')
    root.dataset.theme = theme
    root.dataset.colorScheme = scheme
    for (const file of ['base/tokens.css', 'themes/dark.css', 'themes/abd.css']) {
      postcss.parse(source(`src/styles/${file}`)).walkRules(rule => {
        if (rule.parent?.type !== 'root') return
        // A detached html element is not :root, so include the authored defaults explicitly.
        if (rule.selector !== ':root' && !rule.selectors.some(selector => root.matches(selector))) return
        rule.walkDecls(decl => { if (decl.prop.startsWith('--')) values[decl.prop] = decl.value })
      })
    }
    const luminance = (hex: string) => {
      expect(hex).toMatch(/^#[0-9a-f]{6}$/i)
      const rgb = [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722
    }
    for (const state of ['--color-primary', '--color-primary-hover', '--color-primary-active']) {
      const [lo, hi] = [luminance(values[state]), luminance(values['--action-primary-fg'])].sort((a, b) => a - b)
      expect((hi + 0.05) / (lo + 0.05)).toBeGreaterThanOrEqual(4.5)
    }
  })
})
