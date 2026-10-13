// @vitest-environment node
import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  NodeTypes,
  parse as parseTemplate,
  type ElementNode,
  type TemplateChildNode,
} from '@vue/compiler-dom'
import { compileStyle, parse as parseSfc } from '@vue/compiler-sfc'
import * as postcss from 'postcss'
import { describe, expect, it } from 'vitest'

const sourceRoot = path.resolve(process.cwd(), 'src')
const tokenCssPath = path.resolve(sourceRoot, 'styles/base/tokens.css')
const artTypographyPath = path.resolve(sourceRoot, 'styles/base/art-typography.css')
const profileScopeId = 'data-v-user-pages-profile-font-role-contract'
const statisticsScopeId = 'data-v-user-pages-statistics-font-role-contract'
const funStatisticScopeId = 'data-v-user-pages-fun-statistic-font-role-contract'
const themeNames = ['a', 'b', 'd'] as const

type CompiledSfc = {
  filename: string
  root: postcss.Root
  scopeAttribute: string
  template: ReturnType<typeof parseTemplate>
}

function supportedPreprocessLang(
  lang: string | undefined,
  filename: string,
): 'scss' | undefined {
  if (lang === undefined) return undefined
  if (lang === 'scss') return lang
  throw new Error(filename + ' uses unsupported SFC style language: ' + lang)
}

function compileScopedSfcStyle(relativePath: string, scopeId: string): CompiledSfc {
  const filename = path.resolve(sourceRoot, relativePath)
  const source = fs.readFileSync(filename, 'utf8')
  const parsed = parseSfc(source, { filename })
  if (parsed.errors.length > 0) {
    throw new Error(filename + ' SFC parse failed: ' + String(parsed.errors[0]))
  }

  const styles = parsed.descriptor.styles.filter(style => style.scoped)
  if (styles.length !== 1) {
    throw new Error(relativePath + ' must have exactly one scoped production style')
  }

  const style = styles[0]!
  const preprocessLang = supportedPreprocessLang(style.lang, filename)
  const compiled = compileStyle({
    filename,
    id: scopeId,
    source: style.content,
    scoped: true,
    ...(preprocessLang ? { preprocessLang } : {}),
  })
  if (compiled.errors.length > 0) {
    throw new Error(filename + ' scoped style compile failed: ' + String(compiled.errors[0]))
  }

  return {
    filename,
    root: postcss.parse(compiled.code, { from: filename }),
    scopeAttribute: '[' + scopeId + ']',
    template: parseTemplate(parsed.descriptor.template?.content ?? ''),
  }
}

function parseCssFile(filename: string): postcss.Root {
  return postcss.parse(fs.readFileSync(filename, 'utf8'), { from: filename })
}

const profile = compileScopedSfcStyle('pages/user/ProfileView.vue', profileScopeId)
const statistics = compileScopedSfcStyle('pages/user/StatisticsView.vue', statisticsScopeId)
const funStatistic = compileScopedSfcStyle(
  'fun-ui/data-display/Statistic/FunStatistic.vue',
  funStatisticScopeId,
)
const tokenRoot = parseCssFile(tokenCssPath)
const artTypographyRoot = parseCssFile(artTypographyPath)

function collectElements(children: TemplateChildNode[]): ElementNode[] {
  return children.flatMap(child => {
    if (child.type !== NodeTypes.ELEMENT) return []
    return [child, ...collectElements(child.children)]
  })
}

function hasClass(node: ElementNode, className: string): boolean {
  return node.props.some(prop => {
    if (prop.type !== NodeTypes.ATTRIBUTE || prop.name !== 'class') return false
    return (prop.value?.content ?? '').split(/\s+/).includes(className)
  })
}

function expectTemplateClasses(sfc: CompiledSfc, classNames: string[], context: string): void {
  const elements = collectElements(sfc.template.children)
  for (const className of classNames) {
    expect(
      elements.some(node => hasClass(node, className)),
      context + ' template class ' + className,
    ).toBe(true)
  }
}

function scopedClass(sfc: CompiledSfc, className: string): string {
  return '.' + className + sfc.scopeAttribute
}

function deepClass(sfc: CompiledSfc, hostClass: string, childClass: string): string {
  return scopedClass(sfc, hostClass) + ' .' + childClass
}

function declarationValues(rule: postcss.Rule, property: string): postcss.Declaration[] {
  const values: postcss.Declaration[] = []
  rule.walkDecls(property, (declaration): void => {
    values.push(declaration)
  })
  return values
}

function mediaAncestors(rule: postcss.Rule): string[] {
  const media: string[] = []
  let ancestor: postcss.Node | undefined = rule.parent ?? undefined
  while (ancestor && ancestor.type !== 'root') {
    if (ancestor instanceof postcss.AtRule && ancestor.name === 'media') media.push(ancestor.params)
    ancestor = ancestor.parent ?? undefined
  }
  return media
}

function ruleWithProperty(root: postcss.Root, selector: string, property: string): postcss.Rule {
  const matches: Array<{ rule: postcss.Rule; media: string[] }> = []
  root.walkRules(rule => {
    if (!rule.selectors.some(candidate => candidate.trim() === selector)) return
    if (declarationValues(rule, property).length === 0) return
    matches.push({ rule, media: mediaAncestors(rule) })
  })

  expect(matches, selector + ' declaring ' + property).toHaveLength(1)
  expect(matches[0]!.media, selector + ' ' + property + ' viewport scopes').toEqual([])
  return matches[0]!.rule
}

function singleDeclaration(rule: postcss.Rule, property: string): postcss.Declaration {
  const matches = declarationValues(rule, property)
  expect(matches, rule.selector + ' ' + property).toHaveLength(1)
  return matches[0]!
}

function allDeclarationValues(
  root: postcss.Root,
  selector: string,
  property: string,
): string[] {
  const values: string[] = []
  root.walkRules(rule => {
    if (!rule.selectors.some(candidate => candidate.trim() === selector)) return
    rule.walkDecls(property, (declaration): void => {
      values.push(declaration.value.trim())
    })
  })
  return values
}

function expectNoDeclaration(root: postcss.Root, selector: string, property: string): void {
  expect(
    allDeclarationValues(root, selector, property),
    selector + ' should inherit ' + property,
  ).toEqual([])
}

function tokenValue(name: string): string {
  const values: string[] = []
  tokenRoot.walkRules(rule => {
    if (!rule.selectors.some(selector => selector.trim() === ':root')) return
    rule.walkDecls(name, (declaration): void => {
      values.push(declaration.value.trim())
    })
  })
  expect(values, 'existing typography token ' + name).toHaveLength(1)
  return values[0]!
}

function resolveToken(value: string): string {
  const match = /^var\(\s*(--[\w-]+)(?:\s*,\s*[^)]+)?\s*\)$/.exec(value.trim())
  return match ? tokenValue(match[1]!) : value.trim()
}

type TypographyRole = {
  fontSize: string
  lineHeight: string
  fontWeight?: string
}

function expectTypographyRole(
  sfc: CompiledSfc,
  selector: string,
  expected: TypographyRole,
): void {
  const sizeRule = ruleWithProperty(sfc.root, selector, 'font-size')
  const lineHeightRule = ruleWithProperty(sfc.root, selector, 'line-height')
  const actual: TypographyRole = {
    fontSize: resolveToken(singleDeclaration(sizeRule, 'font-size').value),
    lineHeight: resolveToken(singleDeclaration(lineHeightRule, 'line-height').value),
  }

  if (expected.fontWeight === undefined) {
    expectNoDeclaration(sfc.root, selector, 'font-weight')
  } else {
    const weightRule = ruleWithProperty(sfc.root, selector, 'font-weight')
    actual.fontWeight = resolveToken(singleDeclaration(weightRule, 'font-weight').value)
  }
  expect(actual, selector + ' typography role').toEqual(expected)
}

function selectorSpecificityClassCount(selector: string): number {
  return (selector.match(/\.[\w-]+/g)?.length ?? 0)
    + (selector.match(/\[[^\]]+\]/g)?.length ?? 0)
    + (selector.match(/:(?!:)[\w-]+/g)?.length ?? 0)
}

function selectorsDeclaring(
  root: postcss.Root,
  property: string,
  matchesSelector: (selector: string) => boolean,
): Array<{ selector: string; rule: postcss.Rule }> {
  const matches: Array<{ selector: string; rule: postcss.Rule }> = []
  root.walkRules(rule => {
    if (declarationValues(rule, property).length === 0) return
    for (const selector of rule.selectors) {
      if (matchesSelector(selector)) matches.push({ selector, rule })
    }
  })
  return matches
}

function expectThemeWeight(
  roleClass: string,
  expectedWeight: string,
  expectedRoleSelector: (theme: string) => string,
): void {
  for (const theme of themeNames) {
    const selector = expectedRoleSelector(theme)
    const rule = ruleWithProperty(statistics.root, selector, 'font-weight')
    const declarations = rule.nodes?.filter(
      (node): node is postcss.Declaration => node.type === 'decl',
    ) ?? []
    expect(declarations.map(item => ({
      property: item.prop,
      value: item.value,
      important: item.important === true,
    })), selector + ' must preserve only its weight override').toEqual([
      { property: 'font-weight', value: expectedWeight, important: false },
    ])
    expect(rule.selectors, selector + ' A/B/D selectors').toHaveLength(3)
    expect(mediaAncestors(rule), selector + ' viewport scopes').toEqual([])

    for (const themeSelector of rule.selectors) {
      const componentStart = themeSelector.indexOf('.grm-desktop-statistics')
      expect(componentStart, themeSelector + ' scoped component').toBeGreaterThan(0)
      expect(themeSelector.slice(0, componentStart)).not.toContain(statistics.scopeAttribute)
      expect(themeSelector).toContain(roleClass + statistics.scopeAttribute)
      expect(themeSelector).not.toContain('#app')
      const themeMatch = themeSelector.match(/data-theme="([a-z]+)"/)
      expect(themeMatch?.[1]).toMatch(/^(a|b|d)$/)
    }
  }
}

describe('用户资料与统计页字体角色（真实 SFC 编译 CSS）', () => {
  it('assigns scoped 16/14/12 roles to profile headings, controls, hints, and feedback', () => {
    expectTemplateClasses(profile, [
      'grm-desktop-profile__heading',
      'grm-desktop-profile__label',
      'grm-desktop-profile__avatar-input',
      'grm-desktop-profile__avatar-reset',
      'grm-desktop-profile__input',
      'grm-desktop-profile__save',
      'grm-desktop-profile__hint',
      'grm-desktop-profile__avatar-feedback',
      'grm-desktop-profile__save-feedback',
    ], 'ProfileView')

    expectTypographyRole(profile, scopedClass(profile, 'grm-desktop-profile__heading'), {
      fontSize: '1rem', fontWeight: '600', lineHeight: '1.35',
    })
    expectTypographyRole(profile, scopedClass(profile, 'grm-desktop-profile__label'), {
      fontSize: '0.875rem', fontWeight: '500', lineHeight: '1.5',
    })
    expectTypographyRole(profile, scopedClass(profile, 'grm-desktop-profile__avatar-input'), {
      fontSize: '0.875rem', fontWeight: '400', lineHeight: '1.5',
    })
    expectTypographyRole(
      profile,
      scopedClass(profile, 'grm-desktop-profile__avatar-input') + '::file-selector-button',
      { fontSize: '0.875rem', fontWeight: '400', lineHeight: '1.5' },
    )
    expectTypographyRole(profile, scopedClass(profile, 'grm-desktop-profile__avatar-reset'), {
      fontSize: '0.875rem', fontWeight: '400', lineHeight: '1.5',
    })
    expectTypographyRole(profile, scopedClass(profile, 'grm-desktop-profile__input'), {
      fontSize: '0.875rem', fontWeight: '400', lineHeight: '1.5',
    })
    expectTypographyRole(profile, scopedClass(profile, 'grm-desktop-profile__save'), {
      fontSize: '0.875rem', fontWeight: '600', lineHeight: '1.5',
    })
    expectTypographyRole(profile, scopedClass(profile, 'grm-desktop-profile__hint'), {
      fontSize: '0.75rem', fontWeight: '400', lineHeight: '1.5',
    })
    expectTypographyRole(profile, scopedClass(profile, 'grm-desktop-profile__avatar-feedback'), {
      fontSize: '0.875rem', fontWeight: '400', lineHeight: '1.5',
    })
    expectTypographyRole(profile, scopedClass(profile, 'grm-desktop-profile__save-feedback'), {
      fontSize: '0.875rem', fontWeight: '400', lineHeight: '1.5',
    })
  })

  it('uses 16/14/12 scoped title, body, auxiliary, and action roles in statistics', () => {
    expectTemplateClasses(statistics, [
      'grm-desktop-statistics__section-title',
      'grm-desktop-statistics__calendar-title',
      'grm-desktop-statistics__time-label',
      'grm-desktop-statistics__time-value',
      'grm-desktop-statistics__weekday',
      'grm-desktop-statistics__day-number',
      'grm-desktop-statistics__calendar-number',
      'grm-desktop-statistics__calendar-label',
      'grm-desktop-statistics__detail-item',
      'grm-desktop-statistics__media-count',
      'grm-desktop-statistics__report-title',
      'grm-desktop-statistics__report-heading',
      'grm-desktop-statistics__refresh',
      'grm-desktop-statistics__overview-number',
      'grm-desktop-statistics__overview-label',
    ], 'StatisticsView')
    expectTemplateClasses(funStatistic, [
      'fun-statistic__value',
      'fun-statistic__suffix',
      'fun-statistic__label',
    ], 'FunStatistic')

    expectTypographyRole(statistics, scopedClass(statistics, 'grm-desktop-statistics__section-title'), {
      fontSize: '1rem', fontWeight: '600', lineHeight: '1.35',
    })
    expectTypographyRole(statistics, scopedClass(statistics, 'grm-desktop-statistics__calendar-title'), {
      fontSize: '1rem', fontWeight: '600', lineHeight: '1.35',
    })
    expectTypographyRole(
      statistics,
      '.grm-desktop-statistics__report-title h6' + statistics.scopeAttribute,
      { fontSize: '1rem', fontWeight: '600', lineHeight: '1.35' },
    )
    expectTypographyRole(statistics, scopedClass(statistics, 'grm-desktop-statistics__time-label'), {
      fontSize: '0.875rem', fontWeight: '400', lineHeight: '1.5',
    })
    expectTypographyRole(statistics, scopedClass(statistics, 'grm-desktop-statistics__time-value'), {
      fontSize: '0.875rem', fontWeight: '500', lineHeight: '1.5',
    })
    expectTypographyRole(statistics, scopedClass(statistics, 'grm-desktop-statistics__calendar-label'), {
      fontSize: '0.875rem', fontWeight: '400', lineHeight: '1.5',
    })
    expectTypographyRole(statistics, scopedClass(statistics, 'grm-desktop-statistics__overview-label'), {
      fontSize: '0.875rem', fontWeight: '400', lineHeight: '1.5',
    })
    expectTypographyRole(statistics, scopedClass(statistics, 'grm-desktop-statistics__weekday'), {
      fontSize: '0.75rem', fontWeight: '500', lineHeight: '1.5',
    })
    expectTypographyRole(statistics, scopedClass(statistics, 'grm-desktop-statistics__day-number'), {
      fontSize: '0.875rem', fontWeight: '500', lineHeight: '1.5',
    })
    expectTypographyRole(
      statistics,
      '.grm-desktop-statistics__report-title p' + statistics.scopeAttribute,
      { fontSize: '0.875rem', lineHeight: '1.5' },
    )
    for (const hostClass of [
      'grm-desktop-statistics__media-count',
      'grm-desktop-statistics__detail-item',
    ]) {
      for (const [childClass, expected] of [
        ['fun-statistic__label', { fontSize: '0.875rem', fontWeight: '400', lineHeight: '1.5' }],
        ['fun-statistic__suffix', { fontSize: '0.875rem', lineHeight: '1.5' }],
      ] as const) {
        const pageSelector = deepClass(statistics, hostClass, childClass)
        expectTypographyRole(statistics, pageSelector, expected)
        expect(selectorSpecificityClassCount(pageSelector), pageSelector + ' override specificity')
          .toBeGreaterThan(
            selectorSpecificityClassCount(scopedClass(funStatistic, childClass)),
          )
      }
    }
    expectTypographyRole(statistics, scopedClass(statistics, 'grm-desktop-statistics__report-heading'), {
      fontSize: '0.875rem', fontWeight: '600', lineHeight: '1.5',
    })
    expectTypographyRole(statistics, scopedClass(statistics, 'grm-desktop-statistics__refresh'), {
      fontSize: '0.875rem', lineHeight: '1.5',
    })

    expect(tokenValue('--font-size-sm')).toBe('0.75rem')
    expect(tokenValue('--font-size-base')).toBe('0.875rem')
    expect(tokenValue('--font-size-md')).toBe('1rem')
    expect(tokenValue('--line-height-base')).toBe('1.5')
  })

  it('preserves statistics number and glyph exceptions plus the existing A/B/D zh-CN weight rules', () => {
    expectTypographyRole(statistics, scopedClass(statistics, 'grm-desktop-statistics__calendar-number'), {
      fontSize: '1.125rem', fontWeight: '600', lineHeight: '1.25',
    })
    expectTypographyRole(statistics, scopedClass(statistics, 'grm-desktop-statistics__overview-number'), {
      fontSize: '1.125rem', fontWeight: '600', lineHeight: '1.3',
    })
    for (const hostClass of [
      'grm-desktop-statistics__media-count',
      'grm-desktop-statistics__detail-item',
    ]) {
      const valueSelector = deepClass(statistics, hostClass, 'fun-statistic__value')
      expectTypographyRole(statistics, valueSelector, {
        fontSize: '1.125rem', fontWeight: '600', lineHeight: '1.3',
      })
      expect(selectorSpecificityClassCount(valueSelector)).toBeGreaterThan(
        selectorSpecificityClassCount(scopedClass(funStatistic, 'fun-statistic__value')),
      )
    }
    expectTypographyRole(
      statistics,
      scopedClass(statistics, 'grm-desktop-statistics__calendar-nav'),
      { fontSize: '1.5rem', lineHeight: '1' },
    )

    for (const hostClass of [
      'grm-desktop-statistics__media-count',
      'grm-desktop-statistics__detail-item',
    ]) {
      const iconSelector = deepClass(statistics, hostClass, 'fun-statistic__icon')
      const iconRule = ruleWithProperty(statistics.root, iconSelector, 'font-size')
      expect(singleDeclaration(iconRule, 'font-size').value).toBe('18px')
      expect(singleDeclaration(iconRule, 'line-height').value).toBe('1')
      expect(singleDeclaration(iconRule, 'width').value).toBe('18px')
      expect(singleDeclaration(iconRule, 'min-width').value).toBe('18px')
      expect(singleDeclaration(iconRule, 'height').value).toBe('18px')
      expectNoDeclaration(statistics.root, iconSelector, 'font-weight')
      expect(selectorSpecificityClassCount(iconSelector)).toBeGreaterThan(
        selectorSpecificityClassCount(scopedClass(funStatistic, 'fun-statistic__icon')),
      )
    }

    const componentValueSelector = scopedClass(funStatistic, 'fun-statistic__value')
    const componentLabelSelector = scopedClass(funStatistic, 'fun-statistic__label')
    const componentSuffixSelector = scopedClass(funStatistic, 'fun-statistic__suffix')
    const componentIconSelector = scopedClass(funStatistic, 'fun-statistic__icon')
    expectTypographyRole(funStatistic, componentValueSelector, {
      fontSize: '1.8rem', fontWeight: '700', lineHeight: '1.2',
    })
    expect(singleDeclaration(
      ruleWithProperty(funStatistic.root, componentSuffixSelector, 'font-size'),
      'font-size',
    ).value).toBe('16px')
    expectTypographyRole(funStatistic, componentLabelSelector, {
      fontSize: '0.9rem', fontWeight: '500', lineHeight: '1.4',
    })
    expect(singleDeclaration(
      ruleWithProperty(funStatistic.root, componentIconSelector, 'font-size'),
      'font-size',
    ).value).toBe('2rem')

    expectThemeWeight(
      'grm-desktop-statistics__time-label',
      '500',
      theme => 'html[data-theme="' + theme + '"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__time-label' + statistics.scopeAttribute,
    )
    expectThemeWeight(
      'grm-desktop-statistics__time-value',
      '600',
      theme => 'html[data-theme="' + theme + '"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__time-value' + statistics.scopeAttribute,
    )
    expectThemeWeight(
      'grm-desktop-statistics__day-number',
      '600',
      theme => 'html[data-theme="' + theme + '"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__day.is-current-month .grm-desktop-statistics__day-number' + statistics.scopeAttribute,
    )

    const currentMonthSelector = 'html[data-theme="a"]:lang(zh-CN) .grm-desktop-statistics .grm-desktop-statistics__day.is-current-month .grm-desktop-statistics__day-number' + statistics.scopeAttribute
    const currentMonthRule = ruleWithProperty(statistics.root, currentMonthSelector, 'font-weight')
    for (const selector of currentMonthRule.selectors) {
      expect(selector).toContain('.grm-desktop-statistics__day.is-current-month')
      expect(selector).not.toContain('.is-other-month')
    }
  })

  it('scopes the profile heading above the real art h2 rule without changing art spacing or other headings', () => {
    const localOverrides = selectorsDeclaring(
      profile.root,
      'line-height',
      selector => selector.includes('.user-view h2.grm-desktop-profile__heading' + profile.scopeAttribute),
    )
    expect(localOverrides.map(item => item.selector).sort()).toEqual(
      themeNames.map(theme =>
        ':root[data-theme="' + theme + '"]:lang(zh-CN) .user-view h2.grm-desktop-profile__heading' + profile.scopeAttribute,
      ).sort(),
    )

    for (const { selector, rule } of localOverrides) {
      const theme = selector.match(/data-theme="([a-z]+)"/)?.[1]
      expect(theme).toMatch(/^(a|b|d)$/)
      const headingStart = selector.indexOf('.grm-desktop-profile__heading')
      const userViewStart = selector.indexOf('.user-view')
      expect(userViewStart).toBeGreaterThan(0)
      expect(selector.slice(0, userViewStart)).not.toContain(profile.scopeAttribute)
      expect(selector.slice(userViewStart, headingStart)).not.toContain(profile.scopeAttribute)
      expect(selector).not.toContain('.user-view h1')
      expect(selector).not.toContain('.user-view h3')
      expect(selector).not.toContain('.user-view h4')
      expect(selector).not.toContain('#app')
      expect(selectorSpecificityClassCount(selector)).toBeGreaterThan(
        selectorSpecificityClassCount(
          ':root[data-theme="' + theme + '"]:lang(zh-CN) .user-view h2',
        ),
      )
      expect(mediaAncestors(rule)).toEqual([])
      expect(declarationValues(rule, 'font-size')).toEqual([])
      expect(declarationValues(rule, 'font-weight')).toEqual([])
      expect(declarationValues(rule, 'letter-spacing')).toEqual([])
      const lineHeight = singleDeclaration(rule, 'line-height')
      expect(lineHeight.value).toBe('1.35')
      expect(lineHeight.important === true).toBe(false)

      const globalSelector = ':root[data-theme="' + theme + '"]:lang(zh-CN) .user-view h2'
      const globalRule = ruleWithProperty(artTypographyRoot, globalSelector, 'line-height')
      expect(singleDeclaration(globalRule, 'line-height').value).toBe('1.3')
      expect(singleDeclaration(globalRule, 'letter-spacing').value).toBe('0.02em')
    }
  })
})
