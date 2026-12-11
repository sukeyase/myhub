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
const tokenRoot = postcss.parse(fs.readFileSync(tokenCssPath, 'utf8'), { from: tokenCssPath })
const typographyProperties = new Set([
  'font',
  'font-family',
  'font-size',
  'font-weight',
  'line-height',
  'letter-spacing',
])

type CompiledScopedStyle = {
  root: postcss.Root
  scopeAttribute: string
}

type TypographyExpectation = {
  fontSize: string
  fontWeight?: string
  lineHeight: string
  letterSpacing?: string
}

function compileScopedSfcStyle(relativePath: string, scopeId: string): CompiledScopedStyle {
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

  return {
    root: postcss.parse(compiled.code, { from: filename }),
    scopeAttribute: `[${scopeId}]`,
  }
}

function compileResetStyle(): postcss.Root {
  const filename = path.resolve(sourceRoot, 'styles', 'base', 'reset.scss')
  const compiled = compileStyle({
    filename,
    id: 'data-v-collections-message-font-role-reset',
    source: fs.readFileSync(filename, 'utf8'),
    scoped: false,
    preprocessLang: 'scss',
  })
  if (compiled.errors.length > 0) throw compiled.errors[0]
  return postcss.parse(compiled.code, { from: filename })
}

function scopedSelector(style: CompiledScopedStyle, selector: string): string {
  return `${selector}${style.scopeAttribute}`
}

function deepSelector(style: CompiledScopedStyle, host: string, child: string): string {
  return `${host}${style.scopeAttribute} ${child}`
}

function normalizeSelector(selector: string): string {
  return selector.replace(/\s*([>+~])\s*/g, '$1').replace(/\s+/g, ' ').trim()
}

function unconditionalRule(root: postcss.Root, selector: string, property?: string): postcss.Rule {
  const matches: Array<{ rule: postcss.Rule; conditions: string[] }> = []
  root.walkRules(rule => {
    if (!rule.selectors.some(candidate => normalizeSelector(candidate) === normalizeSelector(selector))) return
    if (property) {
      let declaresProperty = false
      rule.walkDecls(property, (): void => {
        declaresProperty = true
      })
      if (!declaresProperty) return
    }

    const conditions: string[] = []
    let ancestor = rule.parent
    while (ancestor && ancestor.type !== 'root') {
      if (ancestor.type === 'atrule') conditions.push(`${ancestor.name} ${ancestor.params}`.trim())
      ancestor = ancestor.parent
    }
    matches.push({ rule, conditions })
  })

  expect(
    matches,
    property ? `compiled selector ${selector} declaring ${property}` : `compiled selector ${selector}`,
  ).toHaveLength(1)
  expect(matches[0]!.conditions, `${selector} must not vary by media or theme context`).toEqual([])
  return matches[0]!.rule
}

function rulesForSelector(style: CompiledScopedStyle, selector: string): postcss.Rule[] {
  const matches: postcss.Rule[] = []
  style.root.walkRules(rule => {
    if (rule.selectors.some(candidate => normalizeSelector(candidate) === normalizeSelector(selector))) matches.push(rule)
  })
  return matches
}

function unconditionalRulesForSelector(style: CompiledScopedStyle, selector: string): postcss.Rule[] {
  return rulesForSelector(style, selector).filter(rule => {
    let ancestor = rule.parent
    while (ancestor && ancestor.type !== 'root') {
      if (ancestor.type === 'atrule') return false
      ancestor = ancestor.parent
    }
    return true
  })
}

function ruleInMedia(style: CompiledScopedStyle, mediaQuery: string, selector: string): postcss.Rule {
  const matches: postcss.Rule[] = []
  style.root.walkAtRules('media', atRule => {
    if (atRule.params.trim() !== mediaQuery) return
    atRule.walkRules(rule => {
      if (rule.selectors.some(candidate => normalizeSelector(candidate) === normalizeSelector(selector))) matches.push(rule)
    })
  })
  expect(matches, `${selector} in @media ${mediaQuery}`).toHaveLength(1)
  return matches[0]!
}

function declaration(rule: postcss.Rule, property: string): string {
  const values: string[] = []
  rule.walkDecls(property, (item): void => {
    values.push(item.value.trim())
  })
  expect(values, `${rule.selector} ${property}`).toHaveLength(1)
  return values[0]!
}

function expectNoDeclaration(rule: postcss.Rule, property: string): void {
  const values: string[] = []
  rule.walkDecls(property, (item): void => {
    values.push(item.value.trim())
  })
  expect(values, `${rule.selector} must inherit ${property}`).toEqual([])
}

function expectSearchContainerLayoutOnly(style: CompiledScopedStyle): void {
  const rules: postcss.Rule[] = []
  style.root.walkRules(rule => {
    if (rule.selectors.some(selector => selector.includes('.search-container'))) rules.push(rule)
  })

  expect(rules, 'MessageFilterBar search-container layout rule').toHaveLength(1)
  const declarations: string[] = []
  rules[0]!.walkDecls(item => {
    declarations.push(item.prop)
  })
  expect(declarations).toEqual(['flex-grow', 'flex-shrink', 'flex-basis', 'min-width'])
}

function expectTypography(
  style: CompiledScopedStyle,
  selector: string,
  expected: TypographyExpectation,
): void {
  const rule = unconditionalRule(style.root, selector, 'font-size')
  expect(declaration(rule, 'font-size')).toBe(expected.fontSize)
  if (expected.fontWeight === undefined) expectNoDeclaration(rule, 'font-weight')
  else expect(declaration(rule, 'font-weight')).toBe(expected.fontWeight)
  expect(declaration(rule, 'line-height')).toBe(expected.lineHeight)
  if (expected.letterSpacing !== undefined) {
    expect(declaration(rule, 'letter-spacing')).toBe(expected.letterSpacing)
  }
}

function tokenValue(name: string): string {
  const values: string[] = []
  tokenRoot.walkRules(rule => {
    if (!rule.selectors.some(selector => selector.trim() === ':root')) return
    rule.walkDecls(name, (item): void => {
      values.push(item.value.trim())
    })
  })
  expect(values, `:root ${name}`).toHaveLength(1)
  return values[0]!
}

function resolveTokenValue(value: string): string {
  let resolved = value
  for (let depth = 0; depth < 10; depth += 1) {
    const match = /^var\(\s*(--[\w-]+)\s*\)$/.exec(resolved)
    if (!match) return resolved
    resolved = tokenValue(match[1]!)
  }
  throw new Error(`Could not resolve token chain: ${value}`)
}

function expectScopedUnconditionalTypography(style: CompiledScopedStyle): void {
  style.root.walkRules(rule => {
    let hasTypography = false
    rule.walkDecls((item): void => {
      if (typographyProperties.has(item.prop.toLowerCase())) hasTypography = true
    })
    if (!hasTypography) return

    for (const selector of rule.selectors) {
      expect(selector, `${selector} must remain inside its SFC scope`).toContain(style.scopeAttribute)
      expect(selector, `${selector} must not add a theme-specific font override`).not.toContain('[data-theme=')
    }

    const conditions: string[] = []
    let ancestor = rule.parent
    while (ancestor && ancestor.type !== 'root') {
      if (ancestor.type === 'atrule') conditions.push(`${ancestor.name} ${ancestor.params}`.trim())
      ancestor = ancestor.parent
    }
    expect(conditions, `${rule.selector} typography must not vary by viewport or theme`).toEqual([])
  })
}

function expectFontSize(style: CompiledScopedStyle, selector: string, expected: string): void {
  const rule = unconditionalRule(style.root, selector, 'font-size')
  expect(declaration(rule, 'font-size')).toBe(expected)
}

const collectionButtonStyle = compileScopedSfcStyle('components/common/AppButton.vue', 'data-v-collections-app-button')
const collectionIconButtonStyle = compileScopedSfcStyle('components/common/AppIconButton.vue', 'data-v-collections-icon-button')

const collectionsStyle = compileScopedSfcStyle(
  'pages/CollectionsView.vue',
  'data-v-collections-message-font-role-contract',
)
const messageStyle = compileScopedSfcStyle(
  'pages/MessageCenterView.vue',
  'data-v-message-center-font-role-contract',
)
const appPageHeaderStyle = compileScopedSfcStyle(
  'components/common/AppPageHeader.vue',
  'data-v-message-shared-page-header-role-contract',
)
const filterBarStyle = compileScopedSfcStyle(
  'components/message-center/MessageFilterBar.vue',
  'data-v-message-filter-bar-font-role-contract',
)
const searchFieldStyle = compileScopedSfcStyle(
  'components/common/AppSearchField.vue',
  'data-v-message-shared-search-font-role-contract',
)
const resetStyle = compileResetStyle()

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

describe('合集与信息中心字号角色（真实 SFC 编译 CSS）', () => {
  it('assigns the approved card, empty, dialog, form, and feedback roles in CollectionsView', () => {
    const collection = '.grm-desktop-collections'
    const fieldGrid = `${collection}__fields-grid`

    expectTypography(collectionsStyle, scopedSelector(collectionsStyle, `${collection}__title`), {
      fontSize: 'var(--font-size-card-title)',
      fontWeight: '600',
      lineHeight: '1.38',
    })
    const cardTitle = unconditionalRule(collectionsStyle.root, scopedSelector(collectionsStyle, `${collection}__title`))
    expect(declaration(cardTitle, '-webkit-line-clamp')).toBe('2')
    expect(declaration(cardTitle, 'color')).toBe('var(--text-primary)')
    const coverSelector = scopedSelector(collectionsStyle, '.grm-desktop-collections__media-group-card') + ' .media-image'
    const cover = unconditionalRule(collectionsStyle.root, coverSelector, 'aspect-ratio')
    expect(declaration(cover, 'aspect-ratio')).toBe('16 / 9')
    const coverImage = unconditionalRule(collectionsStyle.root, coverSelector + ' img', 'object-fit')
    expect(declaration(coverImage, 'display')).toBe('block')
    expect(declaration(coverImage, 'width')).toBe('100%')
    expect(declaration(coverImage, 'height')).toBe('100%')
    expect(declaration(coverImage, 'object-fit')).toBe('cover')
    const collectionsSource = fs.readFileSync(path.resolve(sourceRoot, 'pages/CollectionsView.vue'), 'utf8')
    expect(collectionsSource).toMatch(/<MediaCardCover[\s\S]*?@load="event => handleCoverLoad\(event, coverKey\)"[\s\S]*?<\/MediaCardCover>/)
    expectTypography(collectionsStyle, scopedSelector(collectionsStyle, `${collection}__empty-state h3`), {
      fontSize: 'var(--font-size-md)',
      fontWeight: 'var(--font-weight-semibold)',
      lineHeight: '1.35',
    })
    expectTypography(collectionsStyle, scopedSelector(collectionsStyle, `${collection}__dialog-header h3`), {
      fontSize: 'var(--font-size-xl)',
      fontWeight: 'var(--font-weight-semibold)',
      lineHeight: 'var(--line-height-tight)',
    })
    for (const selector of [
      `${collection}__thumbnail-placeholder`,
      `${collection}__video-count`,
      `${collection}__dialog-context`,
    ]) {
      expectTypography(collectionsStyle, scopedSelector(collectionsStyle, selector), {
        fontSize: 'var(--font-size-sm)',
        lineHeight: 'var(--line-height-base)',
      })
    }
    for (const selector of [
      `${collection}__empty-state p`,
      `${collection}__save-feedback`,
    ]) {
      expectTypography(collectionsStyle, scopedSelector(collectionsStyle, selector), {
        fontSize: 'var(--font-size-base)',
        lineHeight: 'var(--line-height-base)',
      })
    }

    expectTypography(
      collectionsStyle,
      deepSelector(collectionsStyle, fieldGrid, '.form-group > label'),
      {
        fontSize: 'var(--font-size-base)',
        fontWeight: 'var(--font-weight-medium)',
        lineHeight: 'var(--line-height-base)',
      },
    )
    expectTypography(collectionsStyle, scopedSelector(collectionsStyle, `${collection}__field-label`), {
      fontSize: 'var(--font-size-base)',
      fontWeight: 'var(--font-weight-medium)',
      lineHeight: 'var(--line-height-base)',
    })
    for (const selector of ['.form-input', '.tag-input', 'textarea']) {
      expectTypography(collectionsStyle, deepSelector(collectionsStyle, fieldGrid, selector), {
        fontSize: 'var(--font-size-base)',
        lineHeight: 'var(--line-height-base)',
      })
    }
    const button = unconditionalRule(collectionButtonStyle.root, scopedSelector(collectionButtonStyle, '.fun-button'), 'font-size')
    expect(declaration(button, '--button-font-size')).toBe('var(--font-size-base, 14px)')
    expect(declaration(button, 'font-size')).toBe('var(--button-font-size)')
    expect(declaration(button, 'font-weight')).toBe('var(--control-action-font-weight)')
    expect(declaration(button, 'line-height')).toBe('var(--control-line-height)')
  })

  it('keeps Collections search and desk controls compact without leaving an empty search column', () => {
    const collection = '.grm-desktop-collections'
    const searchRowSelector = scopedSelector(collectionsStyle, `${collection}__search-row`)
    const compactSearchSelector = scopedSelector(searchFieldStyle, '.app-search-field--sm')
    const creatorChipSelector = scopedSelector(collectionsStyle, `${collection}__creator-chips button`)
    const searchRow = unconditionalRule(collectionsStyle.root, searchRowSelector)
    expect(declaration(searchRow, 'grid-template-columns')).toBe('minmax(0, 1fr)')
    const collectionsSource = fs.readFileSync(path.resolve(sourceRoot, 'pages/CollectionsView.vue'), 'utf8')
    expect(collectionsSource).toMatch(/<AppSearchField[^>]*input-id="media-group-search"[^>]*size="sm"/)
    const compactSearch = unconditionalRule(searchFieldStyle.root, compactSearchSelector, 'height')
    expect(declaration(compactSearch, '--app-search-field-control-size')).toBe('32px')
    expect(declaration(compactSearch, 'height')).toBe('var(--app-search-field-control-size)')
    const desktopCreatorChipRule = unconditionalRulesForSelector(collectionsStyle, creatorChipSelector)
      .find(rule => rule.nodes?.some(node => node.type === 'decl' && node.prop === 'min-height'))
    expect(desktopCreatorChipRule).toBeDefined()
    expect(declaration(desktopCreatorChipRule!, 'min-height')).toBe('30px')
    expectFontSize(collectionsStyle, creatorChipSelector, 'var(--font-size-sm)')
    expect(resolveTokenValue('var(--font-size-sm)')).toBe('0.75rem')

    const buttonSelector = scopedSelector(collectionButtonStyle, '.fun-button')
    const button = unconditionalRule(collectionButtonStyle.root, buttonSelector, 'height')
    expect(declaration(button, '--button-height')).toBe('36px')
    expect(declaration(button, 'height')).toBe('var(--button-height)')
    expect(declaration(ruleInMedia(collectionButtonStyle, '(pointer: coarse)', buttonSelector), 'min-height')).toBe('44px')
    const iconSelector = scopedSelector(collectionIconButtonStyle, '.app-icon-button')
    const iconButton = unconditionalRule(collectionIconButtonStyle.root, iconSelector, 'block-size')
    expect(declaration(iconButton, '--icon-button-size')).toBe('36px')
    expect(declaration(iconButton, 'block-size')).toBe('var(--icon-button-size)')
    expect(declaration(ruleInMedia(collectionIconButtonStyle, '(pointer: coarse)', iconSelector), '--icon-button-size')).toBe('44px')
    expect(declaration(ruleInMedia(searchFieldStyle, '(pointer: coarse)', compactSearchSelector), '--app-search-field-control-size')).toBe('44px')
    expect(declaration(ruleInMedia(collectionsStyle, '(pointer: coarse)', creatorChipSelector), 'min-height')).toBe('44px')
  })

  it('assigns message body roles and keeps the shared page heading in its approved role', () => {
    expectTypography(appPageHeaderStyle, scopedSelector(appPageHeaderStyle, '.app-page-header__title'), {
      fontSize: 'var(--font-size-2xl)',
      fontWeight: 'var(--font-weight-bold)',
      lineHeight: 'var(--line-height-tight)',
      letterSpacing: 'var(--letter-spacing-title)',
    })
    expectTypography(messageStyle, scopedSelector(messageStyle, '.message-title'), {
      fontSize: 'var(--font-size-base)',
      fontWeight: 'var(--font-weight-semibold)',
      lineHeight: 'var(--line-height-base)',
    })
    expectTypography(messageStyle, scopedSelector(messageStyle, '.empty-state h4'), {
      fontSize: 'var(--font-size-md)',
      fontWeight: 'var(--font-weight-semibold)',
      lineHeight: '1.35',
    })
    for (const selector of [
      '.message-text',
      '.empty-state p',
      '.grm-desktop-message-toolbar__button',
      '.action-btn',
      '.page-btn',
    ]) {
      expectTypography(messageStyle, scopedSelector(messageStyle, selector), {
        fontSize: 'var(--font-size-base)',
        lineHeight: 'var(--line-height-base)',
      })
    }
    for (const selector of ['.message-status', '.message-time', '.page-info']) {
      expectTypography(messageStyle, scopedSelector(messageStyle, selector), {
        fontSize: 'var(--font-size-sm)',
        lineHeight: 'var(--line-height-base)',
      })
    }
    expectTypography(filterBarStyle, scopedSelector(filterBarStyle, '.tab-btn'), {
      fontSize: 'var(--font-size-base)',
      fontWeight: 'var(--font-weight-regular)',
      lineHeight: 'var(--line-height-base)',
    })
    expectTypography(searchFieldStyle, scopedSelector(searchFieldStyle, '.app-search-field__input'), {
      fontSize: 'var(--font-size-base)',
      fontWeight: 'var(--font-weight-regular)',
      lineHeight: 'var(--control-line-height)',
    })
    for (const selector of ['.search-input', '.search-icon']) {
      const scopedSearchSelector = scopedSelector(filterBarStyle, selector)
      let parentRules = 0
      filterBarStyle.root.walkRules(rule => {
        if (rule.selectors.some(candidate => normalizeSelector(candidate) === normalizeSelector(scopedSearchSelector))) {
          parentRules += 1
        }
      })
      expect(parentRules, `${selector} styles belong to AppSearchField`).toBe(0)
    }
    expectTypography(filterBarStyle, scopedSelector(filterBarStyle, '.tab-count'), {
      fontSize: 'var(--font-size-sm)',
      fontWeight: 'var(--font-weight-regular)',
      lineHeight: 'var(--line-height-base)',
    })
    expectSearchContainerLayoutOnly(filterBarStyle)

  })

  it('keeps compiled typography scoped and breakpoint-independent, and applies fontScale once', () => {
    expectScopedUnconditionalTypography(collectionsStyle)
    expectScopedUnconditionalTypography(messageStyle)
    expectScopedUnconditionalTypography(filterBarStyle)
    expectScopedUnconditionalTypography(searchFieldStyle)

    expectFontSize(messageStyle, scopedSelector(messageStyle, '.empty-icon'), '48px')

    expect(tokenValue('--font-size-sm')).toBe('0.75rem')
    expect(tokenValue('--font-size-base')).toBe('0.875rem')
    expect(tokenValue('--font-size-md')).toBe('1rem')
    expect(tokenValue('--font-size-xl')).toBe('1.25rem')
    expect(tokenValue('--font-weight-regular')).toBe('400')
    expect(tokenValue('--font-weight-medium')).toBe('500')
    expect(tokenValue('--font-weight-semibold')).toBe('600')
    expect(tokenValue('--line-height-tight')).toBe('1.25')
    expect(tokenValue('--line-height-base')).toBe('1.5')

    const body = unconditionalRule(resetStyle, 'body')
    expect(declaration(body, 'font-size')).toBe('var(--font-size-base)')
    expect(declaration(body, 'font-weight')).toBe('var(--font-weight-regular)')
    expect(declaration(body, 'line-height')).toBe('var(--line-height-base)')

    const fontScale = 1.125
    appearanceManager.setKnownThemeIds(['a'])
    expect(appearanceManager.applyAppearance({
      ...DEFAULT_APPEARANCE,
      themeId: 'a',
      fontScale,
    })).toBe(true)

    const rootPixels = Number.parseFloat(document.documentElement.style.fontSize)
    expect(rootPixels).toBe(16 * fontScale)
    const roleSizes = [
      {
        style: collectionsStyle,
        selector: scopedSelector(collectionsStyle, '.grm-desktop-collections__title'),
        basePixels: 15,
      },
      {
        style: collectionsStyle,
        selector: scopedSelector(collectionsStyle, '.grm-desktop-collections__thumbnail-placeholder'),
        basePixels: 12,
      },
      {
        style: collectionsStyle,
        selector: scopedSelector(collectionsStyle, '.grm-desktop-collections__creator-chips button'),
        basePixels: 12,
      },
      {
        style: collectionsStyle,
        selector: scopedSelector(collectionsStyle, '.grm-desktop-collections__empty-state h3'),
        basePixels: 16,
      },
      {
        style: collectionsStyle,
        selector: scopedSelector(collectionsStyle, '.grm-desktop-collections__dialog-header h3'),
        basePixels: 20,
      },
      {
        style: filterBarStyle,
        selector: scopedSelector(filterBarStyle, '.tab-btn'),
        basePixels: 14,
      },
      {
        style: filterBarStyle,
        selector: scopedSelector(filterBarStyle, '.tab-count'),
        basePixels: 12,
      },
      {
        style: searchFieldStyle,
        selector: scopedSelector(searchFieldStyle, '.app-search-field__input'),
        basePixels: 14,
      },
    ]
    for (const role of roleSizes) {
      const rule = unconditionalRule(role.style.root, role.selector, 'font-size')
      const remValue = resolveTokenValue(declaration(rule, 'font-size'))
      expect(remValue, `${role.selector} must resolve from one rem token`).toMatch(/rem$/)
      expect(Number.parseFloat(remValue) * rootPixels).toBeCloseTo(role.basePixels * fontScale)
    }
  })
})
