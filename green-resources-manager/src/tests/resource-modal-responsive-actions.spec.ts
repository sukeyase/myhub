import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss from 'postcss'

const source = (file: string) => readFileSync(resolve(file), 'utf8')
const dialog = source('src/components/ResourcesEditDialog.vue')
const form = source('src/components/ResourceMetadataForm.vue')
const tags = source('src/components/TagSelectionPanel.vue')
const cssRule = (text: string, selector: string) => text.slice(text.indexOf('<style')).split(`${selector} {`)[1]?.split('}')[0] || ''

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
    expect(cssRule(dialog, '.btn-confirm')).toContain('background: var(--color-primary)')
    expect(cssRule(dialog, '.btn-confirm')).toContain('color: var(--action-primary-fg)')
    for (const selector of ['.btn-browse', '.btn-cover-action']) {
      expect(cssRule(form, selector)).toContain('background: var(--action-secondary-bg)')
      expect(cssRule(form, selector)).toContain('color: var(--action-secondary-fg)')
      expect(cssRule(form, selector)).not.toContain('color: white')
    }
    expect(form).not.toContain('background: #ef4444')
    expect(cssRule(tags, '.tag-item-selected')).toContain('color: var(--text-primary)')
  })
  it('retains visible keyboard focus, 44px targets and reduced-motion support', () => {
    for (const text of [dialog, form, tags]) {
      expect(text).toContain('min-height: 44px')
      expect(text).toContain(':focus-visible')
      expect(text).toContain('outline: 2px solid var(--color-primary)')
      expect(text).toContain('@media (prefers-reduced-motion: reduce)')
    }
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
