import * as fs from 'node:fs'
import * as path from 'node:path'
import * as postcss from 'postcss'
import { compileStyle, parse as parseVueSfc } from '@vue/compiler-sfc'
import { describe, expect, it } from 'vitest'

const sourceRoot = path.resolve(process.cwd(), 'src')
const componentPath = path.resolve(sourceRoot, 'components', 'GameLaunchConfigEditor.vue')
const scopeId = 'data-v-game-launch-config-font-role-contract'
const scopeAttribute = `[${scopeId}]`
const typographyProperties = ['font-size', 'font-weight', 'line-height'] as const

type CompiledComponentStyle = {
  root: postcss.Root
  source: string
}

function compileComponentStyle(): CompiledComponentStyle {
  const source = fs.readFileSync(componentPath, 'utf8')
  const parsed = parseVueSfc(source, { filename: componentPath })
  if (parsed.errors.length > 0) {
    throw new Error(`GameLaunchConfigEditor.vue SFC parse failed: ${String(parsed.errors[0])}`)
  }

  const styles = parsed.descriptor.styles
  if (styles.length !== 1 || !styles[0]!.scoped) {
    throw new Error('GameLaunchConfigEditor.vue must keep exactly one scoped style block')
  }

  const style = styles[0]!
  let preprocessLang: 'scss' | undefined
  if (style.lang === 'scss') preprocessLang = 'scss'
  else if (style.lang !== undefined) {
    throw new Error(`Unsupported GameLaunchConfigEditor.vue style language: ${style.lang}`)
  }

  const compiled = compileStyle({
    filename: componentPath,
    id: scopeId,
    source: style.content,
    scoped: true,
    ...(preprocessLang ? { preprocessLang } : {}),
  })
  if (compiled.errors.length > 0) {
    throw new Error(`GameLaunchConfigEditor.vue style compile failed: ${String(compiled.errors[0])}`)
  }

  return {
    root: postcss.parse(compiled.code, { from: componentPath }),
    source: style.content,
  }
}

function isPostCssRule(node: postcss.ChildNode): node is postcss.Rule {
  return node.type === 'rule'
}

function allRules(root: postcss.Root): postcss.Rule[] {
  const rules: postcss.Rule[] = []
  root.walk((node): void => {
    if (isPostCssRule(node)) rules.push(node)
  })
  return rules
}

function normalizeSelector(selector: string): string {
  return selector
    .replace(/\[data-v-[^\]]+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function declarations(rule: postcss.Rule, property: string): postcss.Declaration[] {
  return (rule.nodes ?? []).filter(
    (node): node is postcss.Declaration => node.type === 'decl' && node.prop === property,
  )
}

const componentStyle = compileComponentStyle()

function rulesForSelector(selector: string): postcss.Rule[] {
  return allRules(componentStyle.root).filter(rule =>
    rule.selectors.some(candidate => normalizeSelector(candidate) === selector),
  )
}

function oneUnconditionalRule(selector: string, property: string): postcss.Rule {
  const matches = rulesForSelector(selector).filter(rule => declarations(rule, property).length > 0)
  expect(matches, `${selector} declaring ${property} exactly once`).toHaveLength(1)

  const rule = matches[0]!
  expect(rule.parent?.type, `${selector} must have one unconditional local rule`).toBe('root')
  expect(
    rule.selectors.every(candidate => candidate.includes(scopeAttribute)),
    `${selector} typography must stay inside the component scope`,
  ).toBe(true)
  return rule
}

function declaration(rule: postcss.Rule, property: string): string {
  const values = declarations(rule, property).map(item => item.value.trim())
  expect(values, `${rule.selector} ${property}`).toHaveLength(1)
  return values[0]!
}

function expectRole(
  selector: string,
  expected: { fontSize: string; lineHeight: string; fontWeight?: string },
): void {
  const rule = oneUnconditionalRule(selector, 'font-size')
  expect(declaration(rule, 'font-size'), `${selector} font-size`).toBe(expected.fontSize)
  expect(declaration(rule, 'line-height'), `${selector} line-height`).toBe(expected.lineHeight)

  const weights = declarations(rule, 'font-weight')
  if (expected.fontWeight === undefined) {
    expect(weights, `${selector} should retain its inherited font weight`).toHaveLength(0)
  } else {
    expect(declaration(rule, 'font-weight'), `${selector} font-weight`).toBe(expected.fontWeight)
  }
}

function expectInheritsTypography(selector: string): void {
  const matches = rulesForSelector(selector)
  expect(matches, `${selector} must remain a real local style rule`).not.toHaveLength(0)
  for (const rule of matches) {
    for (const property of typographyProperties) {
      expect(
        declarations(rule, property),
        `${selector} must inherit ${property} from the 14px/1.5 component root`,
      ).toHaveLength(0)
    }
  }
}

function remPixels(value: string, rootPixels: number): number {
  const match = /^(\d+(?:\.\d+)?)rem$/.exec(value)
  if (!match) throw new Error(`Expected a direct rem role, received ${value}`)
  return Number(match[1]) * rootPixels
}

describe('game launch configuration typography roles (compiled production SFC CSS)', () => {
  it('assigns the 20px main heading its frozen size, weight, and leading', () => {
    expectRole('.game-launch-config-editor__heading h2', {
      fontSize: '1.25rem',
      fontWeight: '600',
      lineHeight: '1.25',
    })
  })

  it('keeps controls and helpers in their roles while status copy inherits the 14px root', () => {
    expectRole('.game-launch-config-editor', { fontSize: '0.875rem', lineHeight: '1.5' })
    expectRole('.game-launch-config-editor__label', {
      fontSize: '0.875rem',
      fontWeight: 'var(--font-weight-medium, 500)',
      lineHeight: '1.5',
    })

    for (const selector of [
      '.game-launch-config-editor input',
      '.game-launch-config-editor select',
      '.game-launch-config-editor textarea',
      '.game-launch-config-editor__text-button',
    ]) {
      expectRole(selector, { fontSize: '0.875rem', lineHeight: '1.5' })
    }
    expectRole('.game-launch-config-editor__secondary-button', {
      fontSize: '0.875rem',
      fontWeight: 'var(--font-weight-medium, 500)',
      lineHeight: '1.5',
    })

    for (const selector of [
      '.game-launch-config-editor__game-name',
      '.game-launch-config-editor__intro',
      '.game-launch-config-editor__hint',
      '.game-launch-config-editor__entry code',
    ]) {
      expectRole(selector, { fontSize: '0.75rem', lineHeight: '1.5' })
    }

    for (const selector of [
      '.game-launch-config-editor__summary',
      '.game-launch-config-editor__status',
      '.game-launch-config-editor__status p',
      '.game-launch-config-editor__confirmation',
      '.game-launch-config-editor__confirmation p',
      '.game-launch-config-editor__notice',
      '.game-launch-config-editor__notice--error',
    ]) {
      expectInheritsTypography(selector)
    }
  })

  it('keeps typography scoped and rem-scaled while preserving the icon glyph size', () => {
    expect(componentStyle.source).not.toMatch(/:global\s*\(/)

    expectRole('.game-launch-config-editor__plan-preview dt', { fontSize: '0.75rem', lineHeight: '1.5' })
    expectRole('.game-launch-config-editor__plan-preview dd', { fontSize: '0.8rem', lineHeight: '1.5' })
    const planCode = oneUnconditionalRule('.game-launch-config-editor__plan-preview code', 'font-size')
    expect(declaration(planCode, 'font-size')).toBe('0.78rem')
    expect(declarations(planCode, 'line-height')).toHaveLength(0)
    expect(declarations(planCode, 'font-weight')).toHaveLength(0)

    const allowedSelectors = new Set([
      '.game-launch-config-editor',
      '.game-launch-config-editor__heading h2',
      '.game-launch-config-editor__game-name',
      '.game-launch-config-editor__intro',
      '.game-launch-config-editor__hint',
      '.game-launch-config-editor__entry code',
      '.game-launch-config-editor__label',
      '.game-launch-config-editor input',
      '.game-launch-config-editor select',
      '.game-launch-config-editor textarea',
      '.game-launch-config-editor__icon-button',
      '.game-launch-config-editor__plan-preview dt',
      '.game-launch-config-editor__plan-preview dd',
      '.game-launch-config-editor__plan-preview code',
      '.game-launch-config-editor__secondary-button',
      '.game-launch-config-editor__text-button',
    ])
    const allowedValues: Record<(typeof typographyProperties)[number], Set<string>> = {
      'font-size': new Set(['1.25rem', '0.875rem', '0.8rem', '0.78rem', '0.75rem', '18px']),
      'font-weight': new Set(['500', '600', 'var(--font-weight-medium, 500)']),
      'line-height': new Set(['1.25', '1.5', '1']),
    }

    for (const rule of allRules(componentStyle.root)) {
      const typedDeclarations = typographyProperties.flatMap(property => declarations(rule, property))
      if (typedDeclarations.length === 0) continue

      expect(rule.parent?.type, `${rule.selector} type rules must stay unconditional`).toBe('root')
      for (const selector of rule.selectors) {
        expect(selector, 'type selector must carry the SFC scope attribute').toContain(scopeAttribute)
        expect(allowedSelectors.has(normalizeSelector(selector)), selector).toBe(true)
      }
      for (const declaration of typedDeclarations) {
        expect(Boolean(declaration.important), `${rule.selector} ${declaration.prop} must not use !important`)
          .toBe(false)
        expect(
          allowedValues[declaration.prop as (typeof typographyProperties)[number]].has(
            declaration.value.trim(),
          ),
          `${rule.selector} ${declaration.prop} must use a direct frozen role without clamp or scaling math`,
        ).toBe(true)
      }
    }

    expectRole('.game-launch-config-editor__icon-button', {
      fontSize: '18px',
      lineHeight: '1',
    })

    const componentRoleRems = [
      declaration(
        oneUnconditionalRule('.game-launch-config-editor__heading h2', 'font-size'),
        'font-size',
      ),
      declaration(
        oneUnconditionalRule('.game-launch-config-editor', 'font-size'),
        'font-size',
      ),
      declaration(
        oneUnconditionalRule('.game-launch-config-editor__game-name', 'font-size'),
        'font-size',
      ),
    ]
    expect(componentRoleRems).toEqual(['1.25rem', '0.875rem', '0.75rem'])
    expect(componentRoleRems.map(value => remPixels(value, 16))).toEqual([20, 14, 12])
    expect(componentRoleRems.map(value => remPixels(value, 20))).toEqual([25, 17.5, 15])
    expect([remPixels('1rem', 16), remPixels('1rem', 20)]).toEqual([16, 20])
  })
})
