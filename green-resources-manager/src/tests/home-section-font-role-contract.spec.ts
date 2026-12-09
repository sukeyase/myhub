// @vitest-environment happy-dom
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as postcss from 'postcss'
import { compileStyle, parse as parseVueSfc } from '@vue/compiler-sfc'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import appearanceManager from '../composables/useAppearance'
import { DEFAULT_APPEARANCE } from '../models/appearance'

const sourceRoot = path.resolve(process.cwd(), 'src')
const tokenCssPath = path.resolve(sourceRoot, 'styles', 'base', 'tokens.css')
const tokenCss = postcss.parse(fs.readFileSync(tokenCssPath, 'utf8'), { from: tokenCssPath })

type CompiledStyle = postcss.Root

function compileScopedSfcStyle(relativePath: string, scopeId: string): CompiledStyle {
  const filename = path.resolve(sourceRoot, relativePath)
  const source = fs.readFileSync(filename, 'utf8')
  const parsed = parseVueSfc(source, { filename })
  if (parsed.errors.length > 0) throw parsed.errors[0]

  const styles = parsed.descriptor.styles.filter(style => style.scoped)
  if (styles.length !== 1) {
    throw new Error(`${relativePath} must have exactly one scoped production style`)
  }

  const style = styles[0]!
  if (style.lang !== undefined && style.lang !== 'scss') {
    throw new Error(`${relativePath} uses unsupported style lang: ${style.lang}`)
  }
  const compiled = compileStyle({
    filename,
    id: scopeId,
    source: style.content,
    scoped: true,
    ...(style.lang === 'scss' ? { preprocessLang: 'scss' as const } : {}),
  })
  if (compiled.errors.length > 0) throw compiled.errors[0]

  return postcss.parse(compiled.code, { from: filename })
}

function normalizeCompiledSelector(selector: string): string {
  return selector.replace(/\[data-v-[^\]]+\]/g, '').replace(/\s+/g, ' ').trim()
}

function unconditionalRule(root: CompiledStyle, selector: string, property: string): postcss.Rule {
  const matches: Array<{ rule: postcss.Rule; media: string[] }> = []
  root.walkRules(rule => {
    if (!rule.selectors.some(candidate => normalizeCompiledSelector(candidate) === selector)) return
    if (!(rule.nodes ?? []).some(node => node.type === 'decl' && node.prop === property)) return

    const media: string[] = []
    let ancestor = rule.parent
    while (ancestor && ancestor.type !== 'root') {
      if (ancestor.type === 'atrule' && ancestor.name === 'media') media.push(ancestor.params)
      ancestor = ancestor.parent
    }
    matches.push({ rule, media })
  })

  expect(matches, `compiled selector ${selector} declaring ${property}`).toHaveLength(1)
  expect(matches[0]!.media, `${selector} must not change typography at a viewport breakpoint`).toEqual([])
  return matches[0]!.rule
}

function declaration(rule: postcss.Rule, property: string): string {
  const values: string[] = []
  rule.walkDecls(property, item => {
    values.push(item.value.trim())
  })
  expect(values, `${rule.selector} ${property}`).toHaveLength(1)
  return values[0]!
}

function expectNoDeclaration(rule: postcss.Rule, property: string): void {
  const values: string[] = []
  rule.walkDecls(property, item => {
    values.push(item.value.trim())
  })
  expect(values, `${rule.selector} must inherit ${property}`).toEqual([])
}

function tokenValue(name: string): string {
  const values: string[] = []
  tokenCss.walkRules(rule => {
    if (!rule.selectors.some(selector => selector.trim() === ':root')) return
    rule.walkDecls(name, item => {
      values.push(item.value.trim())
    })
  })
  expect(values, `:root ${name}`).toHaveLength(1)
  return values[0]!
}

function resolveTypeToken(value: string): string {
  const match = /^var\(\s*(--[\w-]+)(?:\s*,[^)]*)?\s*\)$/.exec(value)
  return match ? tokenValue(match[1]!) : value
}

type TypographyRole = {
  fontSize: string
  lineHeight: string
  fontWeight?: string
}

function expectTypographyRole(style: CompiledStyle, selector: string, expected: TypographyRole): void {
  const rule = unconditionalRule(style, selector, 'font-size')
  expect(resolveTypeToken(declaration(rule, 'font-size')), `${selector} font-size`)
    .toBe(expected.fontSize)
  expect(resolveTypeToken(declaration(rule, 'line-height')), `${selector} line-height`)
    .toBe(expected.lineHeight)
  if (expected.fontWeight === undefined) {
    expectNoDeclaration(rule, 'font-weight')
  } else {
    expect(resolveTypeToken(declaration(rule, 'font-weight')), `${selector} font-weight`)
      .toBe(expected.fontWeight)
  }
}

function roleFontSize(style: CompiledStyle, selector: string): string {
  const rule = unconditionalRule(style, selector, 'font-size')
  return resolveTypeToken(declaration(rule, 'font-size'))
}

const pageHeaderStyle = compileScopedSfcStyle(
  'components/common/AppPageHeader.vue',
  'data-v-home-section-font-role-header',
)
const workspaceStyle = compileScopedSfcStyle(
  'components/home/HomeWorkspaceShell.vue',
  'data-v-home-section-font-role-workspace',
)
const homeStyle = compileScopedSfcStyle('pages/HomeView.vue', 'data-v-home-section-font-role-home')
const favoriteStyle = compileScopedSfcStyle(
  'components/home/HomeFavoriteGrid.vue',
  'data-v-home-section-font-role-favorite',
)
const continueStyle = compileScopedSfcStyle(
  'components/home/HomeContinueSection.vue',
  'data-v-home-section-font-role-continue',
)
const categoryStyle = compileScopedSfcStyle(
  'components/home/HomeCategoryEntries.vue',
  'data-v-home-section-font-role-category',
)
const stateBlockStyle = compileScopedSfcStyle(
  'components/common/AppStateBlock.vue',
  'data-v-home-section-font-role-state',
)

let previousRootAttributes: Array<[string, string]> = []
let previousThemeStorage: string | null = null
let previousAppearance: ReturnType<typeof appearanceManager.getAppearance> = null
let previousKnownThemeIds: string[] = []

beforeEach(() => {
  previousRootAttributes = Array.from(document.documentElement.attributes)
    .map(attribute => [attribute.name, attribute.value] as [string, string])
  previousThemeStorage = localStorage.getItem('butter-manager-theme')
  previousAppearance = appearanceManager.getAppearance()
  previousKnownThemeIds = appearanceManager.getKnownThemeIds()
})

afterEach(() => {
  appearanceManager.__resetForTest()
  appearanceManager.setKnownThemeIds(previousKnownThemeIds)
  if (previousAppearance) appearanceManager.applyAppearance(previousAppearance)

  const root = document.documentElement
  for (const attribute of Array.from(root.attributes)) root.removeAttribute(attribute.name)
  for (const [name, value] of previousRootAttributes) root.setAttribute(name, value)
  if (previousThemeStorage === null) localStorage.removeItem('butter-manager-theme')
  else localStorage.setItem('butter-manager-theme', previousThemeStorage)
})

describe('home section typography roles (compiled production SFC styles)', () => {
  it('keeps page, section, action, body, and auxiliary text in the six-step role hierarchy', () => {
    expectTypographyRole(stateBlockStyle, '.app-state-block__title', {
      fontSize: '0.9375rem', fontWeight: '500', lineHeight: '1.25',
    })
    expectTypographyRole(stateBlockStyle, '.app-state-block__desc', {
      fontSize: '0.75rem', lineHeight: '1.5',
    })
    expect(declaration(
      unconditionalRule(stateBlockStyle, '.app-state-block__title', 'font-size'),
      'color',
    )).toBe('var(--text-secondary)')
    expect(declaration(
      unconditionalRule(stateBlockStyle, '.app-state-block__desc', 'font-size'),
      'color',
    )).toBe('var(--text-tertiary)')
    expectTypographyRole(pageHeaderStyle, '.app-page-header__title', {
      fontSize: '1.5rem', fontWeight: '700', lineHeight: '1.25',
    })
    expectTypographyRole(workspaceStyle, '.home-workspace-shell .app-page-header__title', {
      fontSize: '1.5rem', lineHeight: '1.25',
    })
    expect(declaration(
      unconditionalRule(pageHeaderStyle, '.app-page-header__title', 'font-size'),
      'letter-spacing',
    )).toBe('var(--letter-spacing-title)')
    expect(declaration(
      unconditionalRule(workspaceStyle, '.home-workspace-shell .app-page-header__title', 'font-size'),
      'letter-spacing',
    )).toBe('var(--letter-spacing-title)')
    expectTypographyRole(pageHeaderStyle, '.app-page-header__desc', {
      fontSize: '0.75rem', lineHeight: '1.5',
    })
    expectTypographyRole(workspaceStyle, '.home-workspace-shell .app-page-header__desc', {
      fontSize: '0.75rem', lineHeight: '1.5',
    })
    expectTypographyRole(workspaceStyle, '.home-workspace-shell__guide-text', {
      fontSize: '0.875rem', lineHeight: '1.5',
    })

    for (const [style, selector] of [
      [homeStyle, '.grm-desktop-home-section-title'],
      [homeStyle, '.home-package-section__title'],
      [favoriteStyle, '.home-favorite-grid__title'],
      [continueStyle, '.home-continue-section__title'],
      [categoryStyle, '.home-category-entries__title'],
    ] as Array<[CompiledStyle, string]>) {
      expectTypographyRole(style, selector, {
        fontSize: '1.125rem', fontWeight: '600', lineHeight: '1.35',
      })
    }

    expectTypographyRole(homeStyle, '.grm-desktop-home-import-card', {
      fontSize: '0.875rem', fontWeight: '600', lineHeight: '1.5',
    })
    expectTypographyRole(homeStyle, '.grm-desktop-home-view-more', {
      fontSize: '0.75rem', fontWeight: '500', lineHeight: '1.5',
    })
    expect(declaration(unconditionalRule(homeStyle, '.grm-desktop-home-view-more', 'font-size'), 'color'))
      .toBe('var(--text-secondary)')
    expect(declaration(unconditionalRule(homeStyle, '.grm-desktop-home-view-more:hover', 'color'), 'color'))
      .toBe('var(--color-primary)')

    for (const [style, selector] of [
      [homeStyle, '.home-package-section__notice'],
      [favoriteStyle, '.home-favorite-grid__notice'],
      [categoryStyle, '.home-category-entries__counts-notice'],
    ] as Array<[CompiledStyle, string]>) {
      expectTypographyRole(style, selector, { fontSize: '0.75rem', lineHeight: '1.5' })
    }
    for (const [style, selector] of [
      [homeStyle, '.home-package-section__notice-retry'],
      [favoriteStyle, '.home-favorite-grid__notice-retry'],
      [categoryStyle, '.home-category-entries__counts-retry'],
      [continueStyle, '.home-continue-section__view-all'],
    ] as Array<[CompiledStyle, string]>) {
      expectTypographyRole(style, selector, selector === '.home-continue-section__view-all'
        ? { fontSize: '0.75rem', fontWeight: '500', lineHeight: '1.5' }
        : { fontSize: '0.8125rem', lineHeight: '1.5' })
      expect(declaration(unconditionalRule(style, selector, 'font-size'), 'color'))
        .toBe('var(--text-secondary)')
      expect(declaration(unconditionalRule(style, selector + ':hover', 'color'), 'color'))
        .toBe('var(--color-primary)')
    }

    for (const [style, scope] of [
      [homeStyle, 'HomeView empty state title'],
      [favoriteStyle, 'HomeFavoriteGrid empty state title'],
    ] as Array<[CompiledStyle, string]>) {
      const emptyTitles: postcss.Rule[] = []
      style.walkRules(rule => {
        if (!rule.selectors.some(selector => selector.includes('.app-state-block__title'))) return
        if (!(rule.nodes ?? []).some(node => node.type === 'decl' && node.prop === 'font-weight')) return
        emptyTitles.push(rule)
      })
      expect(emptyTitles, scope + ' scoped title override').toHaveLength(1)
      const emptyTitle = emptyTitles[0]!
      expectNoDeclaration(emptyTitle, 'font-size')
      expectNoDeclaration(emptyTitle, 'color')
      expect(resolveTypeToken(declaration(emptyTitle, 'font-weight'))).toBe('500')
      expect(resolveTypeToken(declaration(emptyTitle, 'line-height'))).toBe('1.5')
    }
    const homeEmptyDescription = unconditionalRule(
      homeStyle,
      '.home-content :is(.recent-section, .home-gallery) .app-state-block--empty .app-state-block__desc',
      'grid-area',
    )
    expect(declaration(homeEmptyDescription, 'grid-area')).toBe('detail')
    expectNoDeclaration(homeEmptyDescription, 'color')

    expectTypographyRole(continueStyle, '.continue-item__name', {
      fontSize: '0.875rem', fontWeight: '500', lineHeight: '1.5',
    })
    expectTypographyRole(continueStyle, '.play-item__name', {
      fontSize: '0.875rem', fontWeight: '500', lineHeight: '1.5',
    })
    for (const selector of [
      '.continue-item__progress',
      '.continue-item__chapter',
      '.play-item__meta',
      '.play-item__time',
    ]) {
      expectTypographyRole(continueStyle, selector, { fontSize: '0.75rem', lineHeight: '1.5' })
    }
    expectTypographyRole(categoryStyle, '.home-category-entry', {
      fontSize: '0.875rem', fontWeight: '500', lineHeight: '1.5',
    })
    expectTypographyRole(categoryStyle, '.home-category-entry__count', {
      fontSize: '0.75rem', fontWeight: '600', lineHeight: '1.5',
    })
  })

  it('applies the existing root fontScale once to rem-based home roles', () => {
    const fontScale = 1.125
    appearanceManager.setKnownThemeIds(['a'])
    expect(appearanceManager.applyAppearance({
      ...DEFAULT_APPEARANCE,
      themeId: 'a',
      fontScale,
    })).toBe(true)

    const rootPixels = Number.parseFloat(document.documentElement.style.fontSize)
    expect(rootPixels).toBe(16 * fontScale)

    const roles: Array<{ style: CompiledStyle; selector: string; basePixels: number }> = [
      {
        style: pageHeaderStyle,
        selector: '.app-page-header__title',
        basePixels: 24,
      },
      {
        style: homeStyle,
        selector: '.grm-desktop-home-section-title',
        basePixels: 18,
      },
      {
        style: continueStyle,
        selector: '.continue-item__name',
        basePixels: 14,
      },
      {
        style: favoriteStyle,
        selector: '.home-favorite-grid__notice',
        basePixels: 12,
      },
    ]

    for (const role of roles) {
      const size = roleFontSize(role.style, role.selector)
      const rem = /^([\d.]+)rem$/.exec(size)
      expect(rem, `${role.selector} must remain rem-based`).not.toBeNull()
      expect(Number(rem![1]) * 16).toBeCloseTo(role.basePixels)
      expect(Number(rem![1]) * rootPixels).toBeCloseTo(role.basePixels * fontScale)
    }
  })
})
