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

function supportedPreprocessLang(relativePath: string, lang: string | undefined): 'scss' | undefined {
  if (lang === undefined) return undefined
  if (lang === 'scss') return lang
  throw new Error(`${relativePath} uses unsupported style lang: ${lang}`)
}

type CompiledStyle = {
  root: postcss.Root
  scopeAttribute: string
}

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
  const preprocessLang = supportedPreprocessLang(relativePath, style.lang)
  const compiled = compileStyle({
    filename,
    id: scopeId,
    source: style.content,
    scoped: true,
    ...(preprocessLang ? { preprocessLang } : {}),
  })
  if (compiled.errors.length > 0) throw compiled.errors[0]

  return {
    root: postcss.parse(compiled.code, { from: filename }),
    scopeAttribute: `[${scopeId}]`,
  }
}

function scopedSelector(style: CompiledStyle, selector: string): string {
  return `${selector}${style.scopeAttribute}`
}

function deepSelector(style: CompiledStyle, host: string, child: string): string {
  return `${host}${style.scopeAttribute} ${child}`
}

function unconditionalRootRule(root: postcss.Root, selector: string, property?: string): postcss.Rule {
  const matches: Array<{ rule: postcss.Rule; media: string[] }> = []
  root.walkRules(rule => {
    if (!rule.selectors.some(candidate => candidate.trim() === selector)) return
    if (property) {
      let declaresProperty = false
      rule.walkDecls(property, () => {
        declaresProperty = true
      })
      if (!declaresProperty) return
    }

    const media: string[] = []
    let ancestor = rule.parent
    while (ancestor && ancestor.type !== 'root') {
      if (ancestor.type === 'atrule' && ancestor.name === 'media') media.push(ancestor.params)
      ancestor = ancestor.parent
    }
    matches.push({ rule, media })
  })

  expect(
    matches,
    property ? `compiled selector ${selector} declaring ${property}` : `compiled selector ${selector}`,
  ).toHaveLength(1)
  expect(matches[0]!.media, `${selector} must not shrink or grow at a viewport breakpoint`).toEqual([])
  return matches[0]!.rule
}

function unconditionalRule(style: CompiledStyle, selector: string, property?: string): postcss.Rule {
  return unconditionalRootRule(style.root, selector, property)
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

function tokenValue(name: string): string {
  const values: string[] = []
  tokenCss.walkRules(rule => {
    if (!rule.selectors.some(selector => selector.trim() === ':root')) return
    rule.walkDecls(name, (item): void => {
      values.push(item.value.trim())
    })
  })
  expect(values, `:root ${name}`).toHaveLength(1)
  return values[0]!
}

function resolveTypeToken(value: string): string {
  const match = /^var\(\s*(--[\w-]+)\s*\)$/.exec(value)
  return match ? tokenValue(match[1]!) : value
}

function roleFontSize(style: CompiledStyle, selector: string): string {
  const rule = unconditionalRule(style, selector, 'font-size')
  return resolveTypeToken(declaration(rule, 'font-size'))
}

function resolveTypeTokenChain(value: string): string {
  let resolved = value
  const seen = new Set<string>()

  while (resolved.startsWith('var(') && resolved.endsWith(')')) {
    const name = resolved.slice(4, -1).trim()
    if (!name.startsWith('--')) return resolved
    if (seen.has(name)) throw new Error(`Cyclic typography token reference: ${name}`)
    seen.add(name)
    resolved = tokenValue(name)
  }

  return resolved
}

function expectTypography(
  style: CompiledStyle,
  selector: string,
  expected: { fontSize: string; fontWeight: string; lineHeight: string },
): void {
  const rule = unconditionalRule(style, selector, 'font-size')
  expect({
    fontSize: resolveTypeToken(declaration(rule, 'font-size')),
    fontWeight: resolveTypeToken(declaration(rule, 'font-weight')),
    lineHeight: resolveTypeToken(declaration(rule, 'line-height')),
  }).toEqual(expected)
}

function compileScss(relativePath: string): postcss.Root {
  const filename = path.resolve(sourceRoot, relativePath)
  const compiled = compileStyle({
    filename,
    id: 'data-v-settings-font-role-contract-reset',
    source: fs.readFileSync(filename, 'utf8'),
    scoped: false,
    preprocessLang: 'scss',
  })
  if (compiled.errors.length > 0) throw compiled.errors[0]
  return postcss.parse(compiled.code, { from: filename })
}

const settingsStyle = compileScopedSfcStyle('pages/SettingsView.vue', 'data-v-settings-font-role-contract')
const generalStyle = compileScopedSfcStyle('components/settings/GeneralSettings.vue', 'data-v-general-font-role-contract')
const categoryStyle = compileScopedSfcStyle('pages/CategoryCenterView.vue', 'data-v-category-font-role-contract')
const categoryCardStyle = compileScopedSfcStyle('components/category/center/CategoryCard.vue', 'data-v-category-card-font-role-contract')
const sharedButtonStyle = compileScopedSfcStyle('components/common/AppButton.vue', 'data-v-shared-button-font-role-contract')
const sharedSearchStyle = compileScopedSfcStyle('components/common/AppSearchField.vue', 'data-v-shared-search-font-role-contract')
const sharedHeaderStyle = compileScopedSfcStyle('components/common/AppPageHeader.vue', 'data-v-header-font-role-contract')
const resetStyle = compileScss('styles/base/reset.scss')
const categoryCenterSource = fs.readFileSync(path.resolve(sourceRoot, 'pages/CategoryCenterView.vue'), 'utf8')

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
  if (previousAppearance) {
    appearanceManager.applyAppearance(previousAppearance)
  }

  const root = document.documentElement
  for (const attribute of Array.from(root.attributes)) root.removeAttribute(attribute.name)
  for (const [name, value] of previousRootAttributes) root.setAttribute(name, value)
  if (previousThemeStorage === null) localStorage.removeItem('butter-manager-theme')
  else localStorage.setItem('butter-manager-theme', previousThemeStorage)
})

describe('设置与分类页字号角色（真实 SFC 编译 CSS）', () => {
  it('keeps settings roles while elevating shared page, category, and category-card headings', () => {
    expectTypography(sharedHeaderStyle, scopedSelector(sharedHeaderStyle, '.app-page-header__title'), {
      fontSize: '1.5rem', fontWeight: '700', lineHeight: '1.25',
    })
    const headerDescription = unconditionalRule(
      sharedHeaderStyle,
      scopedSelector(sharedHeaderStyle, '.app-page-header__desc'),
      'font-size',
    )
    expect({
      fontSize: resolveTypeToken(declaration(headerDescription, 'font-size')),
      lineHeight: resolveTypeToken(declaration(headerDescription, 'line-height')),
    }).toEqual({ fontSize: '0.75rem', lineHeight: '1.5' })
    expectNoDeclaration(headerDescription, 'font-weight')
    for (const ancestorSelector of [
      '.app-page-header',
      '.app-page-header__leading',
      '.app-page-header__text',
    ]) {
      expectNoDeclaration(
        unconditionalRule(sharedHeaderStyle, scopedSelector(sharedHeaderStyle, ancestorSelector)),
        'font-weight',
      )
    }
    expect(resolveTypeToken(declaration(unconditionalRootRule(resetStyle, 'body', 'font-weight'), 'font-weight')))
      .toBe('400')

    expectTypography(settingsStyle, scopedSelector(settingsStyle, '.settings-main__heading h2'), {
      fontSize: '1.25rem', fontWeight: '600', lineHeight: '1.25',
    })
    expectTypography(settingsStyle, scopedSelector(settingsStyle, '.settings-main__heading p'), {
      fontSize: '0.75rem', fontWeight: '400', lineHeight: '1.5',
    })
    expectTypography(settingsStyle, scopedSelector(settingsStyle, '.settings-category__label'), {
      fontSize: '0.875rem', fontWeight: 'inherit', lineHeight: '1.5',
    })
    expect(resolveTypeToken(declaration(
      unconditionalRule(settingsStyle, scopedSelector(settingsStyle, '.settings-category--active'), 'font-weight'),
      'font-weight',
    ))).toBe('600')

    expectTypography(generalStyle, deepSelector(generalStyle, '.grm-desktop-general-settings__rows', '.setting-title'), {
      fontSize: '0.875rem', fontWeight: '600', lineHeight: '1.5',
    })
    expectTypography(generalStyle, scopedSelector(generalStyle, '.grm-desktop-general-settings__title'), {
      fontSize: '0.875rem', fontWeight: '600', lineHeight: '1.5',
    })
    expectTypography(generalStyle, deepSelector(generalStyle, '.grm-desktop-general-settings__rows', '.setting-desc'), {
      fontSize: '0.75rem', fontWeight: '400', lineHeight: '1.5',
    })
    expectTypography(generalStyle, scopedSelector(generalStyle, '.grm-desktop-general-settings__description'), {
      fontSize: '0.75rem', fontWeight: '400', lineHeight: '1.5',
    })
    for (const selector of ['.setting-select', '.setting-input']) {
      expectTypography(generalStyle, deepSelector(generalStyle, '.grm-desktop-general-settings__rows', selector), {
        fontSize: '0.875rem', fontWeight: '400', lineHeight: '1.5',
      })
    }
    expectTypography(generalStyle, deepSelector(generalStyle, '.grm-desktop-general-settings__rows', '.setting-value'), {
      fontSize: '0.875rem', fontWeight: '400', lineHeight: '1.5',
    })
    expectTypography(generalStyle, deepSelector(generalStyle, '.grm-desktop-general-settings__rows', '.btn-browse'), {
      fontSize: '0.875rem', fontWeight: '600', lineHeight: '1.5',
    })
    expectTypography(generalStyle, scopedSelector(generalStyle, '.grm-desktop-general-settings__action'), {
      fontSize: '0.875rem', fontWeight: '600', lineHeight: '1.5',
    })

    const scopeOption = unconditionalRule(
      categoryStyle,
      deepSelector(categoryStyle, '.category-scope', '.app-segmented__option'),
      'font-size',
    )
    expect(resolveTypeToken(declaration(scopeOption, 'font-size'))).toBe('0.875rem')
    expect(declaration(scopeOption, 'line-height')).toBe('1.5')
    expect(categoryCenterSource.includes('<AppSearchField')).toBe(true)
    expect(categoryCenterSource.includes('input-class="category-search__input"')).toBe(true)
    const sharedSearchInput = unconditionalRule(
      sharedSearchStyle,
      scopedSelector(sharedSearchStyle, '.app-search-field__input'),
      'font-size',
    )
    expect({
      fontSize: resolveTypeTokenChain(declaration(sharedSearchInput, 'font-size')),
      fontWeight: resolveTypeTokenChain(declaration(sharedSearchInput, 'font-weight')),
      lineHeight: resolveTypeTokenChain(declaration(sharedSearchInput, 'line-height')),
    }).toEqual({ fontSize: '0.875rem', fontWeight: '400', lineHeight: '1.5' })
    expectTypography(categoryStyle, scopedSelector(categoryStyle, '.category-section-title'), {
      fontSize: '1.125rem', fontWeight: '600', lineHeight: '1.35',
    })
    expectTypography(categoryCardStyle, scopedSelector(categoryCardStyle, '.category-card-name'), {
      fontSize: '0.9375rem', fontWeight: '600', lineHeight: '1.25',
    })
    const illustratedCategoryName = unconditionalRule(
      categoryCardStyle,
      scopedSelector(categoryCardStyle, '.category-card--illustrated .category-card-name'),
      'font-size',
    )
    expect(resolveTypeToken(declaration(illustratedCategoryName, 'font-size'))).toBe('0.9375rem')
    expectNoDeclaration(illustratedCategoryName, 'font-weight')
    for (const selector of ['.category-card-count', '.category-card-parent-path']) {
      const role = unconditionalRule(categoryCardStyle, scopedSelector(categoryCardStyle, selector), 'font-size')
      expect(resolveTypeToken(declaration(role, 'font-size'))).toBe('0.75rem')
      expect(declaration(role, 'color')).toBe('var(--text-secondary)')
    }
    expectTypography(categoryStyle, scopedSelector(categoryStyle, '.category-center-notice'), {
      fontSize: '0.75rem', fontWeight: '400', lineHeight: '1.5',
    })
    const categorySource = fs.readFileSync(path.resolve(sourceRoot, 'pages/CategoryCenterView.vue'), 'utf8')
    expect(categorySource).toMatch(/<AppButton type="primary" variant="solid" icon="plus" @click="openCreateDialog">/)
    const sharedButton = unconditionalRule(sharedButtonStyle, scopedSelector(sharedButtonStyle, '.fun-button'), 'font-size')
    expect(declaration(sharedButton, 'font-size')).toBe('var(--button-font-size)')
    expect(declaration(sharedButton, '--button-font-size')).toBe('var(--font-size-base, 14px)')
    expect(resolveTypeToken('var(--font-size-base)')).toBe('0.875rem')
    expect(declaration(sharedButton, 'font-weight')).toBe('var(--control-action-font-weight)')
    expect(declaration(sharedButton, 'line-height')).toBe('var(--control-line-height)')
  })

  it('lets the existing root fontScale multiply rem roles once', () => {
    const fontScale = 1.125
    appearanceManager.setKnownThemeIds(['a'])
    expect(appearanceManager.applyAppearance({
      ...DEFAULT_APPEARANCE,
      themeId: 'a',
      fontScale,
    })).toBe(true)

    const rootPixels = Number.parseFloat(document.documentElement.style.fontSize)
    expect(rootPixels).toBe(16 * fontScale)

    const roles = [
      { style: sharedHeaderStyle, selector: scopedSelector(sharedHeaderStyle, '.app-page-header__title'), basePixels: 24 },
      { style: categoryStyle, selector: scopedSelector(categoryStyle, '.category-section-title'), basePixels: 18 },
      { style: categoryCardStyle, selector: scopedSelector(categoryCardStyle, '.category-card-name'), basePixels: 15 },
      { style: settingsStyle, selector: scopedSelector(settingsStyle, '.settings-category__label'), basePixels: 14 },
      { style: categoryStyle, selector: scopedSelector(categoryStyle, '.category-center-notice'), basePixels: 12 },
    ]

    for (const role of roles) {
      const size = roleFontSize(role.style, role.selector)
      const rem = /^([\d.]+)rem$/.exec(size)
      expect(rem, `${role.selector} must stay rem-based`).not.toBeNull()
      expect(Number(rem![1]) * 16).toBeCloseTo(role.basePixels)
      expect(Number(rem![1]) * rootPixels).toBeCloseTo(role.basePixels * fontScale)
    }
  })
})
