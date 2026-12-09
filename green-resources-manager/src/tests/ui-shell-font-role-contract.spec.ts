import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse as parseSfc } from '@vue/compiler-sfc'
import * as postcss from 'postcss'
import { describe, expect, it } from 'vitest'

const srcRoot = resolve(process.cwd(), 'src')
const scopedStyleId = 'data-v-ui-shell-font-role-contract'

function sourcePath(relativePath: string): string {
  return resolve(srcRoot, relativePath)
}

const mainStyleEntry = readFileSync(sourcePath('main.scss'), 'utf8')

function supportedPreprocessLang(relativePath: string, lang: string | undefined): 'scss' | undefined {
  if (lang === undefined) return undefined
  if (lang === 'scss') return lang
  throw new Error(relativePath + ' uses unsupported style lang: ' + lang)
}

function compileSfcStyles(relativePath: string): postcss.Root {
  const filename = sourcePath(relativePath)
  const source = readFileSync(filename, 'utf8')
  const parsed = parseSfc(source, { filename })
  if (parsed.errors.length > 0) {
    throw new Error(relativePath + ' SFC parse failed: ' + String(parsed.errors[0]))
  }

  const styleBlocks = parsed.descriptor.styles
  if (styleBlocks.length === 0) throw new Error(relativePath + ' has no style block')

  const css = styleBlocks.map((style, index) => {
    const preprocessLang = supportedPreprocessLang(relativePath, style.lang)
    const compiled = compileStyle({
      filename,
      id: scopedStyleId + '-' + index,
      source: style.content,
      scoped: style.scoped,
      ...(preprocessLang ? { preprocessLang } : {}),
    })
    if (compiled.errors.length > 0) {
      throw new Error(relativePath + ' style compile failed: ' + String(compiled.errors[0]))
    }
    return compiled.code
  }).join('\n')

  return postcss.parse(css, { from: filename })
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

function expectNoDeclaration(rule: postcss.Rule, property: string): void {
  const values = (rule.nodes ?? [])
    .filter(node => node.type === 'decl' && node.prop === property)
  expect(values, rule.selector + ' must inherit ' + property).toHaveLength(0)
}

function tokenValue(root: postcss.Root, name: string): string {
  return declaration(findRule(root, ':root'), name)
}

const tokens = postcss.parse(readFileSync(sourcePath('styles/base/tokens.css'), 'utf8'), {
  from: sourcePath('styles/base/tokens.css'),
})
const resetStyles = compileScss('styles/base/reset.scss')
const appStyles = compileSfcStyles('App.vue')
const pageHeaderStyles = compileSfcStyles('components/common/AppPageHeader.vue')
const sidebarStyles = compileSfcStyles('components/app-shell/AppSidebar.vue')
const navigationStyles = compileSfcStyles('components/app-shell/AppNavMenu.vue')
const stateBlockStyles = compileSfcStyles('components/common/AppStateBlock.vue')
const adaptiveShellStyles = compileScss('styles/components/adaptive-workspace-shell.scss')
const libraryShellStyles = compileScss('styles/components/library-shell.scss')
const aggregateStyles = compileSfcStyles('components/resource-library/ResourceLibraryAggregateScope.vue')

describe('shared shell typography roles', () => {
  it('sets the shared body baseline from the frozen tokens', () => {
    const tokenImport = mainStyleEntry.indexOf("@import './styles/base/tokens.css'")
    const resetImport = mainStyleEntry.indexOf("@import './styles/base/reset'")
    expect(tokenImport).toBeGreaterThanOrEqual(0)
    expect(resetImport).toBeGreaterThan(tokenImport)

    expect(tokenValue(tokens, '--font-size-base')).toBe('0.875rem')
    expect(tokenValue(tokens, '--font-size-sm')).toBe('0.75rem')
    expect(tokenValue(tokens, '--font-size-md')).toBe('1rem')
    expect(tokenValue(tokens, '--font-size-xl')).toBe('1.25rem')
    expect(tokenValue(tokens, '--font-size-2xl')).toBe('1.5rem')
    expect(tokenValue(tokens, '--font-size-compact')).toBe('0.8125rem')
    expect(tokenValue(tokens, '--font-size-card-title')).toBe('0.9375rem')
    expect(tokenValue(tokens, '--font-weight-regular')).toBe('400')
    expect(tokenValue(tokens, '--font-weight-semibold')).toBe('600')
    expect(tokenValue(tokens, '--line-height-base')).toBe('1.5')
    expect(tokenValue(tokens, '--line-height-tight')).toBe('1.25')

    const body = findRule(resetStyles, 'body', 'font-size')
    expect(declaration(body, 'font-size')).toBe('var(--font-size-base)')
    expect(declaration(body, 'font-weight')).toBe('var(--font-weight-regular)')
    expect(declaration(body, 'line-height')).toBe('var(--line-height-base)')
  })

  it('uses the same page-title and description roles in App and AppPageHeader', () => {
    const appTitle = findRule(appStyles, '.grm-desktop-frame__page-header h2', 'font-size')
    expect(declaration(appTitle, 'font-size')).toBe('var(--font-size-2xl)')
    expect(declaration(appTitle, 'font-weight')).toBe('var(--font-weight-bold)')
    expect(declaration(appTitle, 'line-height')).toBe('var(--line-height-tight)')
    expect(declaration(appTitle, 'letter-spacing')).toBe('var(--letter-spacing-title)')

    const appDescription = findRule(appStyles, '.grm-desktop-frame__page-header p', 'font-size')
    expect(declaration(appDescription, 'font-size')).toBe('var(--font-size-sm)')
    expect(declaration(appDescription, 'line-height')).toBe('var(--line-height-base)')
    expectNoDeclaration(appDescription, 'font-weight')

    const componentTitle = findRule(pageHeaderStyles, '.app-page-header__title', 'font-size')
    expect(declaration(componentTitle, 'font-size')).toBe('var(--font-size-2xl)')
    expect(declaration(componentTitle, 'font-weight')).toBe('var(--font-weight-bold)')
    expect(declaration(componentTitle, 'line-height')).toBe('var(--line-height-tight)')
    expect(declaration(componentTitle, 'letter-spacing')).toBe('var(--letter-spacing-title)')

    const componentDescription = findRule(pageHeaderStyles, '.app-page-header__desc', 'font-size')
    expect(declaration(componentDescription, 'font-size')).toBe('var(--font-size-sm)')
    expect(declaration(componentDescription, 'line-height')).toBe('var(--line-height-base)')
    expectNoDeclaration(componentDescription, 'font-weight')

    const zoomHint = findRule(appStyles, '.app-zoom-hint', 'font-size')
    expect(declaration(zoomHint, 'font-size')).toBe('var(--font-size-sm)')
    expect(declaration(zoomHint, 'font-family')).toBe('var(--font-family-base)')
    expect(declaration(zoomHint, 'font-weight')).toBe('var(--font-weight-medium)')
    expect(declaration(zoomHint, 'line-height')).toBe('var(--line-height-base)')
    const pluginTitle = findRule(appStyles, '.plugin-view-header > h3', 'font-size')
    expect(declaration(pluginTitle, 'font-size')).toBe('var(--font-size-2xl)')
    expect(declaration(pluginTitle, 'font-weight')).toBe('var(--font-weight-bold)')
    expect(declaration(pluginTitle, 'line-height')).toBe('var(--line-height-tight)')
    expect(declaration(pluginTitle, 'letter-spacing')).toBe('var(--letter-spacing-title)')
  })

  it('keeps sidebar branding prominent and its category heading quiet', () => {
    const brandTitle = findRule(sidebarStyles, '.grm-desktop-navigation__title', 'font-size')
    expect(declaration(brandTitle, 'font-size')).toBe('var(--font-size-lg, 1.125rem)')
    expect(declaration(brandTitle, 'font-weight')).toBe('var(--font-weight-bold, 700)')

    const categoryHeading = findRule(navigationStyles, '.grm-desktop-navigation__category-heading', 'font-size')
    expect(declaration(categoryHeading, 'font-size')).toBe('var(--font-size-sm, 0.75rem)')
    expect(declaration(categoryHeading, 'font-weight')).toBe('var(--font-weight-semibold, 600)')
    expect(declaration(categoryHeading, 'line-height')).toBe('1.35')
    expect(declaration(categoryHeading, 'color')).toBe('var(--text-tertiary)')
    expect(declaration(categoryHeading, 'letter-spacing')).toBe('0.04em')
  })

  it('keeps shared empty-state copy quiet', () => {
    const title = findRule(stateBlockStyles, '.app-state-block__title', 'font-size')
    expect(declaration(title, 'font-size')).toBe('var(--font-size-card-title)')
    expect(declaration(title, 'font-weight')).toBe('var(--font-weight-medium)')
    expect(declaration(title, 'color')).toBe('var(--text-secondary)')

    const description = findRule(stateBlockStyles, '.app-state-block__desc', 'font-size')
    expect(declaration(description, 'font-size')).toBe('var(--font-size-sm)')
    expect(declaration(description, 'color')).toBe('var(--text-tertiary)')
  })

  it('keeps navigation item labels at 14px in both regular and narrow states', () => {

    const regularItem = findRule(navigationStyles, '.grm-desktop-navigation__category-item', 'font-size')
    const narrowItem = findRule(
      navigationStyles,
      '.grm-desktop-navigation__content--narrow .grm-desktop-navigation__category-item',
      'font-size',
    )
    expect(declaration(regularItem, 'font-size')).toBe('var(--font-size-base, 0.875rem)')
    expect(declaration(narrowItem, 'font-size')).toBe(declaration(regularItem, 'font-size'))
    expect(declaration(regularItem, 'line-height')).toBe('var(--line-height-base, 1.5)')
    expectNoDeclaration(narrowItem, 'line-height')
  })

  it('uses the secondary-heading role for overlay and resource-context titles', () => {
    const overlayTitle = findRule(
      adaptiveShellStyles,
      '.adaptive-workspace-shell--overlay-close-rail .adaptive-workspace-shell__overlay-close-title',
      'font-size',
    )
    expect(declaration(overlayTitle, 'font-size')).toBe('var(--font-size-md)')
    expect(declaration(overlayTitle, 'font-weight')).toBe('var(--font-weight-semibold)')
    expect(declaration(overlayTitle, 'line-height')).toBe('1.35')

    const contextTitle = findRule(libraryShellStyles, '.resource-context-panel__title', 'font-size')
    expect(declaration(contextTitle, 'font-size')).toBe('var(--font-size-md)')
    expect(declaration(contextTitle, 'font-weight')).toBe('var(--font-weight-semibold)')
    expect(declaration(contextTitle, 'line-height')).toBe('1.35')
  })

  it('keeps aggregate-library headings, actions, descriptions, and counts in their frozen roles', () => {
    const pageTitle = findRule(aggregateStyles, '.resource-library-scope__title', 'font-size')
    expect(declaration(pageTitle, 'font-size')).toBe('var(--font-size-2xl, 1.5rem)')
    expect(declaration(pageTitle, 'font-weight')).toBe('var(--font-weight-bold, 700)')
    expect(declaration(pageTitle, 'line-height')).toBe('var(--line-height-tight, 1.25)')
    expect(declaration(pageTitle, 'letter-spacing')).toBe('var(--letter-spacing-title)')

    const sectionTitle = findRule(aggregateStyles, '.resource-library-scope__section-title', 'font-size')
    expect(declaration(sectionTitle, 'font-size')).toBe('var(--font-size-md, 1rem)')
    expect(declaration(sectionTitle, 'font-weight')).toBe('var(--font-weight-semibold, 600)')
    expect(declaration(sectionTitle, 'line-height')).toBe('1.35')

    const emptyStateTitle = findRule(aggregateStyles, '.resource-library-scope__empty h2', 'font-size')
    const errorStateTitle = findRule(aggregateStyles, '.resource-library-scope__error h2', 'font-size')
    expect(declaration(emptyStateTitle, 'font-size')).toBe('var(--font-size-card-title, 0.9375rem)')
    expect(declaration(emptyStateTitle, 'font-weight')).toBe('var(--font-weight-medium, 500)')
    expect(declaration(emptyStateTitle, 'color')).toBe('var(--text-secondary)')
    expect(declaration(emptyStateTitle, 'line-height')).toBe('1.35')
    expect(declaration(errorStateTitle, 'font-size')).toBe('var(--font-size-md, 1rem)')
    expect(declaration(errorStateTitle, 'font-weight')).toBe('var(--font-weight-semibold, 600)')
    expect(declaration(errorStateTitle, 'color')).toBe('var(--text-primary)')
    expect(declaration(errorStateTitle, 'line-height')).toBe('1.35')

    for (const selector of [
      '.resource-library-scope__subtitle',
      '.resource-library-scope__help',
      '.resource-library-scope__muted',
      '.resource-library-scope__summary',
      '.resource-library-scope__facet-count',
      '.resource-library-scope__toolbar-summary',
      '.resource-library-scope__pager-status',
      '.resource-library-scope__partial-warning p',
      '.resource-library-scope__error p',
      '.resource-library-scope__empty p',
    ]) {
      expect(declaration(findRule(aggregateStyles, selector, 'font-size'), 'font-size'), selector)
        .toBe('var(--font-size-sm, 0.75rem)')
    }

    const controlLabel = findRule(aggregateStyles, '.resource-library-scope__control', 'font-size')
    expect(declaration(controlLabel, 'font-size')).toBe('var(--font-size-base, 0.875rem)')
    expect(declaration(controlLabel, 'line-height')).toBe('var(--line-height-base, 1.5)')

    for (const selector of [
      '.resource-library-scope__choice',
      '.resource-library-scope__tag',
      '.resource-library-scope__text-button',
      '.resource-library-scope__clear-button',
      '.resource-library-scope__retry-button',
      '.resource-library-scope__pager',
      '.resource-library-scope__control select',
    ]) {
      expect(declaration(findRule(aggregateStyles, selector, 'font'), 'font'), selector).toBe('inherit')
    }
    expect(declaration(findRule(aggregateStyles, '.resource-library-scope__tag', 'font-size'), 'font-size'))
      .toBe('var(--font-size-base)')
    expect(declaration(findRule(aggregateStyles, '.resource-library-scope__tag', 'line-height'), 'line-height'))
      .toBe('var(--line-height-base)')
  })
})
