// @vitest-environment happy-dom
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as postcss from 'postcss'
import { compileStyle, parse as parseVueSfc } from '@vue/compiler-sfc'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import appearanceManager from '../../composables/useAppearance'
import { DEFAULT_APPEARANCE } from '../../models/appearance'

const sourceRoot = path.resolve(process.cwd(), 'src')
const componentPath = path.resolve(sourceRoot, 'components/settings/GameLaunchToolsSettings.vue')
const scopeId = 'data-v-game-launch-tools-font-role-contract'

type CompiledStyle = {
  root: postcss.Root
  scopeAttribute: string
}

function compileScopedSfcStyle(): CompiledStyle {
  const source = fs.readFileSync(componentPath, 'utf8')
  const parsed = parseVueSfc(source, { filename: componentPath })
  if (parsed.errors.length > 0) throw parsed.errors[0]

  const scopedStyles = parsed.descriptor.styles.filter(style => style.scoped)
  if (scopedStyles.length !== 1) {
    throw new Error('GameLaunchToolsSettings.vue must have exactly one scoped style')
  }

  const style = scopedStyles[0]!
  if (style.lang !== undefined && style.lang !== 'scss') {
    throw new Error(`GameLaunchToolsSettings.vue uses unsupported style lang: ${style.lang}`)
  }

  const compiled = compileStyle({
    filename: componentPath,
    id: scopeId,
    source: style.content,
    scoped: true,
    ...(style.lang === 'scss' ? { preprocessLang: 'scss' as const } : {}),
  })
  if (compiled.errors.length > 0) throw compiled.errors[0]

  return {
    root: postcss.parse(compiled.code, { from: componentPath }),
    scopeAttribute: `[${scopeId}]`,
  }
}

function isRuleNode(node: postcss.ChildNode): node is postcss.Rule {
  return node.type === 'rule'
}

function rulesIn(root: postcss.Root): postcss.Rule[] {
  const rules: postcss.Rule[] = []
  root.walk((node): void => {
    if (isRuleNode(node)) rules.push(node)
  })
  return rules
}

function normalizeSelector(style: CompiledStyle, selector: string): string {
  return selector.split(style.scopeAttribute).join('').replace(/\s+/g, ' ').trim()
}

function matchingRules(style: CompiledStyle, selector: string): postcss.Rule[] {
  const matches: postcss.Rule[] = []
  for (const rule of rulesIn(style.root)) {
    if (rule.selectors.some(candidate => normalizeSelector(style, candidate) === selector)) {
      matches.push(rule)
    }
  }
  return matches
}

function findRule(style: CompiledStyle, selector: string, property?: string): postcss.Rule {
  const matches: postcss.Rule[] = []
  for (const rule of matchingRules(style, selector)) {
    let hasProperty = property === undefined
    if (property !== undefined) {
      rule.walkDecls(property, (): void => {
        hasProperty = true
      })
    }
    if (hasProperty) matches.push(rule)
  }

  expect(matches, property ? `${selector} declaring ${property}` : selector).toHaveLength(1)
  const rule = matches[0]!
  const mediaAncestors: string[] = []
  let ancestor = rule.parent
  while (ancestor && ancestor.type !== 'root') {
    if (ancestor instanceof postcss.AtRule && ancestor.name === 'media') {
      mediaAncestors.push(ancestor.params)
    }
    ancestor = ancestor.parent
  }
  expect(mediaAncestors, `${selector} must keep the same role at every viewport`).toEqual([])
  return rule
}

function declarationValue(rule: postcss.Rule, property: string): string {
  const values: string[] = []
  rule.walkDecls(property, (declaration): void => {
    values.push(declaration.value.trim())
  })
  expect(values, `${rule.selector} ${property}`).toHaveLength(1)
  return values[0]!
}

function expectNoDeclaration(style: CompiledStyle, selector: string, property: string): void {
  const matching = matchingRules(style, selector)
  expect(matching, `${selector} must remain an authored local selector`).not.toHaveLength(0)
  const values: string[] = []
  for (const rule of matching) {
    rule.walkDecls(property, (declaration): void => {
      values.push(declaration.value.trim())
    })
  }
  expect(values, `${selector} must inherit ${property}`).toEqual([])
}

function expectTypography(
  style: CompiledStyle,
  selector: string,
  expected: { fontSize: string; lineHeight: string; fontWeight?: string },
): void {
  expect(declarationValue(findRule(style, selector, 'font-size'), 'font-size'))
    .toBe(expected.fontSize)
  expect(declarationValue(findRule(style, selector, 'line-height'), 'line-height'))
    .toBe(expected.lineHeight)
  if (expected.fontWeight === undefined) {
    expectNoDeclaration(style, selector, 'font-weight')
  } else {
    expect(declarationValue(findRule(style, selector, 'font-weight'), 'font-weight'))
      .toBe(expected.fontWeight)
  }
}

const componentStyle = compileScopedSfcStyle()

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

describe('game launch tools typography roles (compiled production SFC style)', () => {
  it('uses the frozen 20px modal-title and 16px section-heading roles', () => {
    expectTypography(componentStyle, '.game-launch-tools__heading h4', {
      fontSize: '1rem',
      fontWeight: '600',
      lineHeight: '1.35',
    })
    expectTypography(componentStyle, '.game-launch-tools-dialog-host .fun-modal__title', {
      fontSize: '1.25rem',
      fontWeight: '600',
      lineHeight: '1.25',
    })
  })

  it('keeps actionable text at 14px, supporting text at 12px, and inherited weights local', () => {
    const bodyRoles: Array<{ selector: string; fontSize: string; lineHeight: string; fontWeight?: string }> = [
      { selector: '.game-launch-tools', fontSize: '0.875rem', lineHeight: '1.5' },
      { selector: '.game-launch-tools__body', fontSize: '0.875rem', lineHeight: '1.5' },
      { selector: '.game-launch-tools-dialog-host', fontSize: '0.875rem', lineHeight: '1.5' },
      { selector: '.game-launch-tools__name-line', fontSize: '0.875rem', lineHeight: '1.5' },
      { selector: '.game-launch-tools__empty', fontSize: '0.875rem', lineHeight: '1.5' },
      { selector: '.game-launch-tools__notice', fontSize: '0.875rem', lineHeight: '1.5' },
      { selector: '.game-launch-tools__field', fontSize: '0.875rem', fontWeight: '600', lineHeight: '1.5' },
      { selector: '.game-launch-tools__field input', fontSize: '0.875rem', fontWeight: '400', lineHeight: '1.5' },
      { selector: '.game-launch-tools__field .fun-select', fontSize: '0.875rem', fontWeight: '400', lineHeight: '1.5' },
      { selector: '.game-launch-tools__button', fontSize: '0.875rem', fontWeight: '600', lineHeight: '1.5' },
    ]
    for (const role of bodyRoles) {
      expectTypography(componentStyle, role.selector, role)
    }

    const supportingRoles: Array<{ selector: string; fontSize: string; lineHeight: string }> = [
      { selector: '.game-launch-tools__heading p', fontSize: '0.75rem', lineHeight: '1.5' },
      { selector: '.game-launch-tools__note', fontSize: '0.75rem', lineHeight: '1.5' },
      { selector: '.game-launch-tools__form-note', fontSize: '0.75rem', lineHeight: '1.5' },
      { selector: '.game-launch-tools__kind', fontSize: '0.75rem', lineHeight: '1.5' },
      { selector: '.game-launch-tools__path', fontSize: '0.75rem', lineHeight: '1.5' },
      { selector: '.game-launch-tools__status', fontSize: '0.75rem', lineHeight: '1.5' },
    ]
    for (const role of supportingRoles) {
      expectTypography(componentStyle, role.selector, role)
    }

    expectNoDeclaration(componentStyle, '.game-launch-tools__notice p', 'font-size')
    expectNoDeclaration(componentStyle, '.game-launch-tools__notice p', 'font-weight')
    expectNoDeclaration(componentStyle, '.game-launch-tools__notice p', 'line-height')
  })

  it('keeps compiled typography scoped and rem-based, preserves glyph sizing, and applies root scaling once', () => {
    const rules = rulesIn(componentStyle.root)
    expect(rules.length).toBeGreaterThan(0)
    for (const rule of rules) {
      expect(rule.selectors.length).toBeGreaterThan(0)
      for (const selector of rule.selectors) {
        expect(selector).toContain(componentStyle.scopeAttribute)
      }
    }

    const declarations: postcss.Declaration[] = []
    componentStyle.root.walkDecls((declaration): void => {
      declarations.push(declaration)
    })
    for (const declaration of declarations) {
      expect(Boolean(declaration.important), `${declaration.prop} must not use !important`).toBe(false)
      if (declaration.prop === 'font-family') {
        throw new Error('GameLaunchToolsSettings.vue must keep its existing font family inheritance')
      }
      if (declaration.prop === 'font-size') {
        expect(declaration.value.trim()).toMatch(/^\d+(?:\.\d+)?rem$/)
      }
    }

    expectNoDeclaration(componentStyle, '.game-launch-tools__icon', 'font-size')
    expectNoDeclaration(componentStyle, '.game-launch-tools-dialog-host .fun-modal__close', 'font-size')

    appearanceManager.setKnownThemeIds(['a'])
    const roles = [
      { selector: '.game-launch-tools-dialog-host .fun-modal__title', basePixels: 20 },
      { selector: '.game-launch-tools__heading h4', basePixels: 16 },
      { selector: '.game-launch-tools__button', basePixels: 14 },
      { selector: '.game-launch-tools__path', basePixels: 12 },
    ]

    for (const fontScale of [1, 1.25]) {
      expect(appearanceManager.applyAppearance({
        ...DEFAULT_APPEARANCE,
        themeId: 'a',
        fontScale,
      })).toBe(true)
      const rootPixels = Number.parseFloat(document.documentElement.style.fontSize)
      expect(rootPixels).toBe(16 * fontScale)

      for (const role of roles) {
        const size = declarationValue(findRule(componentStyle, role.selector, 'font-size'), 'font-size')
        const rem = /^([\d.]+)rem$/.exec(size)
        expect(rem, `${role.selector} must remain rem-based`).not.toBeNull()
        expect(Number(rem![1]) * 16).toBeCloseTo(role.basePixels)
        expect(Number(rem![1]) * rootPixels).toBeCloseTo(role.basePixels * fontScale)
      }
    }
  })
})
