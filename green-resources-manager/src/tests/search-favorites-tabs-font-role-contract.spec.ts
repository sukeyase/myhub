import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  ElementTypes,
  NodeTypes,
  parse as parseTemplate,
  type ElementNode,
  type TemplateChildNode,
} from '@vue/compiler-dom'
import { compileStyle, parse as parseSfc } from '@vue/compiler-sfc'
import * as postcss from 'postcss'
import { describe, expect, it } from 'vitest'

const srcRoot = resolve(process.cwd(), 'src')
const scopedStyleId = 'data-v-search-favorites-tabs-font-role-contract'

function sourcePath(relativePath: string): string {
  return resolve(srcRoot, relativePath)
}

function stylePreprocessOptions(
  relativePath: string,
  lang: string | undefined,
): { preprocessLang?: 'scss' } {
  if (lang === undefined || lang === '') return {}
  if (lang === 'scss') return { preprocessLang: 'scss' }
  throw new Error(relativePath + ' uses unsupported style language: ' + lang)
}

function compileSfc(relativePath: string): { template: string; styles: postcss.Root } {
  const filename = sourcePath(relativePath)
  const parsed = parseSfc(readFileSync(filename, 'utf8'), { filename })
  if (parsed.errors.length > 0) {
    throw new Error(relativePath + ' SFC parse failed: ' + String(parsed.errors[0]))
  }

  const descriptor = parsed.descriptor
  const styleBlocks = descriptor.styles
  if (styleBlocks.length === 0) throw new Error(relativePath + ' has no style block')

  const css = styleBlocks.map((style, index) => {
    const compiled = compileStyle({
      filename,
      id: scopedStyleId + '-' + index,
      source: style.content,
      scoped: style.scoped,
      ...stylePreprocessOptions(relativePath, style.lang),
    })
    if (compiled.errors.length > 0) {
      throw new Error(relativePath + ' style compile failed: ' + String(compiled.errors[0]))
    }
    return compiled.code
  }).join('\n')

  return {
    template: descriptor.template?.content ?? '',
    styles: postcss.parse(css, { from: filename }),
  }
}

function compileScss(relativePath: string): postcss.Root {
  const filename = sourcePath(relativePath)
  const compiled = compileStyle({
    filename,
    id: scopedStyleId,
    source: readFileSync(filename, 'utf8'),
    scoped: false,
    preprocessLang: 'scss',
  })
  if (compiled.errors.length > 0) {
    throw new Error(relativePath + ' Sass compile failed: ' + String(compiled.errors[0]))
  }
  return postcss.parse(compiled.code, { from: filename })
}

function normalizeSelector(selector: string): string {
  return selector
    .replace(/\[data-v-[^\]]+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function findRule(root: postcss.Root, selector: string, property?: string): postcss.Rule {
  const matches: postcss.Rule[] = []
  root.walkRules(rule => {
    if (
      rule.selectors.some(candidate => normalizeSelector(candidate) === selector) &&
      (!property || (rule.nodes ?? []).some(node => node.type === 'decl' && node.prop === property))
    ) {
      matches.push(rule)
    }
  })
  expect(matches, 'compiled selector ' + selector).toHaveLength(1)
  return matches[0]!
}

function declaration(rule: postcss.Rule, property: string): string {
  const values = (rule.nodes ?? [])
    .filter((node): node is postcss.Declaration => node.type === 'decl' && node.prop === property)
    .map(node => node.value)
  expect(values, rule.selector + ' ' + property).toHaveLength(1)
  return values[0]!
}

function tokenValue(root: postcss.Root, name: string): string {
  return declaration(findRule(root, ':root'), name)
}

function expectTemplateRole(template: string, tag: string, className: string): void {
  const errors: unknown[] = []
  const root = parseTemplate(template, { onError: error => errors.push(error) })
  expect(errors, 'Vue template parse errors for .' + className).toHaveLength(0)

  const matches: ElementNode[] = []
  const hasClass = (element: ElementNode): boolean =>
    element.props.some(
      prop =>
        prop.type === NodeTypes.ATTRIBUTE &&
        prop.name === 'class' &&
        (prop.value?.content ?? '').split(/\s+/).includes(className),
    )
  const visit = (node: TemplateChildNode): void => {
    if (node.type !== NodeTypes.ELEMENT) return

    const expectedTag =
      tag === 'AppChip'
        ? node.tagType === ElementTypes.COMPONENT && node.tag === tag
        : node.tagType === ElementTypes.ELEMENT && node.tag === tag
    if (expectedTag && hasClass(node)) matches.push(node)

    for (const child of node.children) visit(child)
  }
  for (const child of root.children) visit(child)

  expect(matches.length, '<' + tag + '> consumer for .' + className).toBeGreaterThan(0)
}

const tabBar = compileSfc('components/TabBar.vue')
const searchView = compileSfc('pages/SearchView.vue')
const favoritesView = compileSfc('pages/FavoritesView.vue')
const tokens = postcss.parse(readFileSync(sourcePath('styles/base/tokens.css'), 'utf8'), {
  from: sourcePath('styles/base/tokens.css'),
})
const resetStyles = compileScss('styles/base/reset.scss')

describe('search, favorites, and top-tab typography roles', () => {
  it('uses the frozen 14px and 12px tokens and shared 1.5 line-height', () => {
    expect(tokenValue(tokens, '--font-size-base')).toBe('0.875rem')
    expect(tokenValue(tokens, '--font-size-sm')).toBe('0.75rem')
    expect(tokenValue(tokens, '--font-weight-semibold')).toBe('600')
    expect(tokenValue(tokens, '--line-height-base')).toBe('1.5')

    const body = findRule(resetStyles, 'body')
    expect(declaration(body, 'font-size')).toBe('var(--font-size-base)')
    expect(declaration(body, 'line-height')).toBe('var(--line-height-base)')
  })

  it('gives the actual top-tab label the 14px semibold role', () => {
    expectTemplateRole(tabBar.template, 'span', 'grm-desktop-tabs__title')

    const title = findRule(tabBar.styles, '.grm-desktop-tabs__title')
    expect(declaration(title, 'font-size')).toBe('var(--font-size-base)')
    expect(declaration(title, 'font-weight')).toBe('600')
    expect(declaration(title, 'line-height')).toBe('var(--line-height-base)')
  })

  it('keeps the search input and result names at 14px with 1.5 line-height', () => {
    expectTemplateRole(searchView.template, 'input', 'search-input')
    expectTemplateRole(searchView.template, 'div', 'result-name')

    const input = findRule(searchView.styles, '.search-input')
    expect(declaration(input, 'font-size')).toBe('var(--font-size-base)')
    expect(declaration(input, 'line-height')).toBe('var(--line-height-base)')

    const resultName = findRule(searchView.styles, '.result-name')
    expect(declaration(resultName, 'font-size')).toBe('var(--font-size-base)')
    expect(declaration(resultName, 'font-weight')).toBe('var(--font-weight-semibold)')
    expect(declaration(resultName, 'line-height')).toBe('var(--line-height-base)')
  })

  it('keeps passive search metadata at 12px and preserves icon sizing', () => {
    expectTemplateRole(searchView.template, 'div', 'result-meta')
    expectTemplateRole(searchView.template, 'AppChip', 'meta-avail')
    expectTemplateRole(searchView.template, 'div', 'result-description')
    expectTemplateRole(searchView.template, 'div', 'result-ancestors')

    for (const selector of ['.result-meta', '.meta-avail', '.result-description', '.result-ancestors']) {
      const rule = findRule(searchView.styles, selector)
      expect(declaration(rule, 'font-size'), selector).toBe('var(--font-size-sm)')
      expect(declaration(rule, 'line-height'), selector).toBe('var(--line-height-base)')
    }

    expect(declaration(findRule(searchView.styles, '.search-icon'), 'font-size')).toBe('1.1rem')
    expect(declaration(findRule(searchView.styles, '.clear-btn'), 'font-size')).toBe('1.1rem')
    expect(declaration(findRule(searchView.styles, '.result-icon'), 'font-size')).toBe('1.3rem')
  })

  it('keeps favorites warnings, actions, filter labels, summaries, and counts in their roles', () => {
    expectTemplateRole(favoritesView.template, 'span', 'filter-label')
    expectTemplateRole(favoritesView.template, 'div', 'favorites-notice')
    expectTemplateRole(favoritesView.template, 'div', 'favorites-context-item')
    expectTemplateRole(favoritesView.template, 'p', 'favorites-result-summary')

    const notice = findRule(favoritesView.styles, '.favorites-notice')
    expect(declaration(notice, 'font-size')).toBe('var(--font-size-sm)')
    expect(declaration(notice, 'line-height')).toBe('var(--line-height-base)')

    const contextItem = findRule(favoritesView.styles, '.favorites-context-item')
    expect(declaration(contextItem, 'font-size')).toBe('var(--font-size-base)')
    expect(declaration(contextItem, 'line-height')).toBe('var(--line-height-base)')

    expect(declaration(findRule(favoritesView.styles, '.filter-label'), 'font-size'))
      .toBe('var(--font-size-base)')
    const summary = findRule(favoritesView.styles, '.favorites-result-summary')
    expect(declaration(summary, 'font-size')).toBe('var(--font-size-base)')
    expect(declaration(summary, 'line-height')).toBe('1.5')

    for (const selector of ['.favorites-type-count', '.favorites-tag-count', '.favorites-tag-option-count']) {
      expect(declaration(findRule(favoritesView.styles, selector), 'font-size'), selector)
        .toBe('var(--font-size-sm)')
    }
  })
})
