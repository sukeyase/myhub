// @vitest-environment happy-dom
import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  ElementTypes,
  NodeTypes,
  parse as parseTemplate,
  type ElementNode,
  type TemplateChildNode,
} from '@vue/compiler-dom'
import { compileStyle, parse as parseSfc } from '@vue/compiler-sfc'
import * as postcss from 'postcss'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import appearanceManager from '../composables/useAppearance'
import { DEFAULT_APPEARANCE } from '../models/appearance'

const sourceRoot = path.resolve(process.cwd(), 'src')
const tokenCssPath = path.resolve(sourceRoot, 'styles', 'base', 'tokens.css')
const tokenCss = postcss.parse(fs.readFileSync(tokenCssPath, 'utf8'), { from: tokenCssPath })

type CompiledSfc = {
  template: string
  styles: postcss.Root
}

type Typography = {
  fontSize: string
  fontWeight: string
  lineHeight: string
}

type Role = {
  component: CompiledSfc
  className: string
  tag: string
  typography: Typography
  basePixels: 12 | 13 | 14 | 15
}

function stylePreprocessOptions(
  relativePath: string,
  lang: string | undefined,
): { preprocessLang?: 'scss' } {
  if (lang === undefined || lang === '' || lang === 'css') return {}
  if (lang === 'scss') return { preprocessLang: 'scss' }
  throw new Error(relativePath + ' uses unsupported style language: ' + lang)
}

function compileSfc(relativePath: string): CompiledSfc {
  const filename = path.resolve(sourceRoot, relativePath)
  const parsed = parseSfc(fs.readFileSync(filename, 'utf8'), { filename })
  if (parsed.errors.length > 0) {
    throw new Error(relativePath + ' SFC parse failed: ' + String(parsed.errors[0]))
  }

  const descriptor = parsed.descriptor
  if (!descriptor.template) throw new Error(relativePath + ' has no template')
  if (descriptor.styles.length === 0) throw new Error(relativePath + ' has no style block')

  const css = descriptor.styles.map((style, index) => {
    const compiled = compileStyle({
      filename,
      id: 'data-v-home-card-font-role-' + index,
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
    template: descriptor.template.content,
    styles: postcss.parse(css, { from: filename }),
  }
}

function normalizeSelector(selector: string): string {
  return selector
    .replace(/\[data-v-[^\]]+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function matchingRules(root: postcss.Root, selector: string): postcss.Rule[] {
  const matches: postcss.Rule[] = []
  root.walkRules(rule => {
    if (rule.selectors.some(candidate => normalizeSelector(candidate) === selector)) {
      matches.push(rule)
    }
  })
  return matches
}

function directDeclarations(root: postcss.Root, selector: string, property: string): string[] {
  const values: string[] = []
  for (const rule of matchingRules(root, selector)) {
    for (const node of rule.nodes ?? []) {
      if (node.type === 'decl' && node.prop === property) values.push(node.value.trim())
    }
  }
  return values
}

function tokenValue(name: string): string {
  const values: string[] = []
  tokenCss.walkRules(rule => {
    if (!rule.selectors.some(selector => selector.trim() === ':root')) return
    for (const node of rule.nodes ?? []) {
      if (node.type === 'decl' && node.prop === name) values.push(node.value.trim())
    }
  })
  expect(values, ':root ' + name).toHaveLength(1)
  return values[0]!
}

function resolveTypeToken(value: string): string {
  const match = /^var\(\s*(--[\w-]+)\s*\)$/.exec(value)
  return match ? tokenValue(match[1]!) : value
}

function expectTypographyForAllRules(
  component: CompiledSfc,
  className: string,
  expected: Typography,
): void {
  const selector = '.' + className
  for (const [property, expectedValue] of [
    ['font-size', expected.fontSize],
    ['font-weight', expected.fontWeight],
    ['line-height', expected.lineHeight],
  ] as const) {
    const values = directDeclarations(component.styles, selector, property)
    expect(values, selector + ' ' + property + ' in base and responsive rules').not.toHaveLength(0)
    expect(values.map(resolveTypeToken), selector + ' ' + property + ' must keep one role')
      .toEqual(values.map(() => expectedValue))
  }
}

function roleFontSize(component: CompiledSfc, className: string): string {
  const values = directDeclarations(component.styles, '.' + className, 'font-size')
  expect(values, '.' + className + ' font-size').not.toHaveLength(0)
  const resolved = values.map(resolveTypeToken)
  expect(resolved, '.' + className + ' responsive font-size').toEqual(resolved.map(() => resolved[0]))
  return resolved[0]!
}

function expectTemplateConsumer(component: CompiledSfc, tag: string, className: string): void {
  const errors: unknown[] = []
  const root = parseTemplate(component.template, { onError: error => errors.push(error) })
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
    if (node.tagType === ElementTypes.ELEMENT && node.tag === tag && hasClass(node)) {
      matches.push(node)
    }
    for (const child of node.children) visit(child)
  }
  for (const child of root.children) visit(child)
  expect(matches.length, '<' + tag + '> consumer for .' + className).toBeGreaterThan(0)
}

function expectInheritsTypography(component: CompiledSfc, className: string): void {
  for (const property of ['font-size', 'font-weight', 'line-height']) {
    expect(directDeclarations(component.styles, '.' + className, property), '.' + className + ' ' + property)
      .toEqual([])
  }
}

const recent = compileSfc('components/home/HomeRecentStrip.vue')
const resource = compileSfc('components/home/HomeResourceCard.vue')
const packageCard = compileSfc('components/home/HomePackageCard.vue')

const prominentRoles: Role[] = [
  {
    component: recent,
    className: 'home-recent-strip__name',
    tag: 'span',
    typography: { fontSize: '0.9375rem', fontWeight: '600', lineHeight: '1.5' },
    basePixels: 15,
  },
  {
    component: resource,
    className: 'home-resource-card__name',
    tag: 'span',
    typography: { fontSize: '0.9375rem', fontWeight: '600', lineHeight: '1.38' },
    basePixels: 15,
  },
  {
    component: packageCard,
    className: 'home-package-card__title',
    tag: 'h3',
    typography: { fontSize: '0.9375rem', fontWeight: '600', lineHeight: '1.38' },
    basePixels: 15,
  },
  {
    component: packageCard,
    className: 'home-package-card__member-name',
    tag: 'span',
    typography: { fontSize: '0.875rem', fontWeight: '500', lineHeight: '1.5' },
    basePixels: 14,
  },
  {
    component: packageCard,
    className: 'home-package-card__view-all',
    tag: 'button',
    typography: { fontSize: '0.75rem', fontWeight: '500', lineHeight: '1.5' },
    basePixels: 12,
  },
]

const auxiliaryRoles: Role[] = [
  {
    component: recent,
    className: 'home-recent-strip__meta',
    tag: 'span',
    typography: { fontSize: '0.75rem', fontWeight: '400', lineHeight: '1.5' },
    basePixels: 12,
  },
  {
    component: recent,
    className: 'home-recent-strip__time',
    tag: 'span',
    typography: { fontSize: '0.75rem', fontWeight: '400', lineHeight: '1.5' },
    basePixels: 12,
  },
  {
    component: resource,
    className: 'home-resource-card__meta',
    tag: 'span',
    typography: { fontSize: '0.75rem', fontWeight: '400', lineHeight: '1.5' },
    basePixels: 12,
  },
  {
    component: packageCard,
    className: 'home-package-card__meta',
    tag: 'p',
    typography: { fontSize: '0.75rem', fontWeight: '400', lineHeight: '1.5' },
    basePixels: 12,
  },
  {
    component: packageCard,
    className: 'home-package-card__mixed',
    tag: 'span',
    typography: { fontSize: '0.75rem', fontWeight: '600', lineHeight: '1.5' },
    basePixels: 12,
  },
  {
    component: packageCard,
    className: 'home-package-card__member-meta',
    tag: 'span',
    typography: { fontSize: '0.75rem', fontWeight: '400', lineHeight: '1.5' },
    basePixels: 12,
  },
]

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

describe('首页资源卡和最近浏览字号角色', () => {
  it('binds 15px work titles and 12px auxiliary actions to real template consumers', () => {
    expect(tokenValue('--font-size-base')).toBe('0.875rem')
    expect(tokenValue('--font-size-card-title')).toBe('0.9375rem')
    expect(tokenValue('--font-size-compact')).toBe('0.8125rem')
    expect(tokenValue('--font-weight-medium')).toBe('500')
    expect(tokenValue('--font-weight-semibold')).toBe('600')
    expect(tokenValue('--line-height-base')).toBe('1.5')

    for (const role of prominentRoles) {
      expectTemplateConsumer(role.component, role.tag, role.className)
      expectTypographyForAllRules(role.component, role.className, role.typography)
    }

    expectInheritsTypography(packageCard, 'home-package-card__view-all-text')
  })

  it('keeps passive card metadata at 12px regular with 1.5 line-height', () => {
    expect(tokenValue('--font-size-sm')).toBe('0.75rem')
    expect(tokenValue('--font-weight-regular')).toBe('400')
    expect(tokenValue('--line-height-base')).toBe('1.5')

    for (const role of auxiliaryRoles) {
      expectTemplateConsumer(role.component, role.tag, role.className)
      expectTypographyForAllRules(role.component, role.className, role.typography)
    }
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

    for (const role of [...prominentRoles, ...auxiliaryRoles]) {
      const size = roleFontSize(role.component, role.className)
      const rem = /^([\d.]+)rem$/.exec(size)
      expect(rem, '.' + role.className + ' must stay rem-based').not.toBeNull()
      expect(Number(rem![1]) * 16).toBeCloseTo(role.basePixels)
      expect(Number(rem![1]) * rootPixels).toBeCloseTo(role.basePixels * fontScale)
    }
  })
})
