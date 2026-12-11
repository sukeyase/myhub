import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse as parseVueSfc } from '@vue/compiler-sfc'
import * as postcss from 'postcss'
import { describe, expect, it } from 'vitest'

const sourceRoot = resolve(process.cwd(), 'src')
const componentPath = resolve(sourceRoot, 'components/settings/GameSettings.vue')
const scopeId = 'data-v-game-settings-font-role-contract'
const scopeAttribute = `[${scopeId}]`
const approvedFontSizes = new Set(['1.25rem', '1rem', '0.875rem', '0.75rem'])

type CompiledStyle = {
  source: postcss.Root
  root: postcss.Root
  scopeAttribute: string
}

function compileGameSettingsStyle(): CompiledStyle {
  const parsed = parseVueSfc(readFileSync(componentPath, 'utf8'), { filename: componentPath })
  if (parsed.errors.length > 0) {
    throw new Error(`GameSettings.vue SFC parse failed: ${String(parsed.errors[0])}`)
  }

  const scopedStyles = parsed.descriptor.styles.filter(style => style.scoped)
  if (scopedStyles.length !== 1) {
    throw new Error('GameSettings.vue must have exactly one scoped production style')
  }

  const style = scopedStyles[0]!
  if (style.lang !== undefined && style.lang !== 'css') {
    throw new Error(`GameSettings.vue uses unsupported style language: ${style.lang}`)
  }

  const compiled = compileStyle({
    filename: componentPath,
    id: scopeId,
    source: style.content,
    scoped: true,
  })
  if (compiled.errors.length > 0) {
    throw new Error(`GameSettings.vue style compile failed: ${String(compiled.errors[0])}`)
  }

  return {
    source: postcss.parse(style.content, { from: componentPath }),
    root: postcss.parse(compiled.code, { from: componentPath }),
    scopeAttribute,
  }
}

const gameSettingsStyle = compileGameSettingsStyle()

function isPostcssRule(node: postcss.Node): node is postcss.Rule {
  return node instanceof postcss.Rule
}

function isTypographyProperty(property: string): boolean {
  const normalized = property.toLowerCase()
  return (
    normalized === 'font' ||
    normalized.startsWith('font-') ||
    normalized.startsWith('--font-') ||
    normalized === 'line-height' ||
    normalized.startsWith('--line-height-') ||
    normalized === 'letter-spacing'
  )
}

function normalizeCompiledSelector(selector: string): string {
  return selector
    .split(gameSettingsStyle.scopeAttribute)
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
}

function matchingRules(root: postcss.Root, selector: string): postcss.Rule[] {
  const matches: postcss.Rule[] = []
  root.walk((node): void => {
    if (!isPostcssRule(node)) return
    if (node.selectors.some(candidate => normalizeCompiledSelector(candidate) === selector)) {
      matches.push(node)
    }
  })
  return matches
}

function declarationsFor(selector: string, property: string): postcss.Declaration[] {
  const declarations: postcss.Declaration[] = []
  for (const rule of matchingRules(gameSettingsStyle.root, selector)) {
    rule.walkDecls(property, (declaration): void => {
      declarations.push(declaration)
    })
  }
  return declarations
}

function expectRole(
  selector: string,
  expected: { fontSize: string; lineHeight: string; fontWeight?: string },
): void {
  const fontSizes = declarationsFor(selector, 'font-size').map(declaration => declaration.value.trim())
  const fontWeights = declarationsFor(selector, 'font-weight').map(declaration => declaration.value.trim())
  const lineHeights = declarationsFor(selector, 'line-height').map(declaration => declaration.value.trim())

  expect(fontSizes, `${selector} must have one local font-size declaration`).toEqual([expected.fontSize])
  expect(lineHeights, `${selector} must have one local line-height declaration`).toEqual([expected.lineHeight])
  if (expected.fontWeight === undefined) {
    expect(fontWeights, `${selector} must preserve its inherited font weight`).toEqual([])
  } else {
    expect(fontWeights, `${selector} must have one local font-weight declaration`).toEqual([expected.fontWeight])
  }
}

function expectSingleDeclaration(selector: string, property: string, expected: string): void {
  const declarations = declarationsFor(selector, property)
  expect(declarations, `${selector} ${property}`).toHaveLength(1)
  expect(declarations[0]!.value.trim(), `${selector} ${property}`).toBe(expected)
}

function expectNoDeclaration(selector: string, property: string): void {
  expect(declarationsFor(selector, property), `${selector} must not override ${property}`).toEqual([])
}

function atRuleAncestors(rule: postcss.Rule): string[] {
  const ancestors: string[] = []
  let ancestor = rule.parent
  while (ancestor && ancestor.type !== 'root') {
    if (ancestor instanceof postcss.AtRule) {
      ancestors.push(`${ancestor.name} ${ancestor.params}`.trim())
    }
    ancestor = ancestor.parent
  }
  return ancestors
}

function remAmount(value: string): number {
  const match = /^(\d+(?:\.\d+)?)rem$/.exec(value)
  expect(match, `${value} must remain a plain rem value`).not.toBeNull()
  return Number(match![1])
}

describe('GameSettings typography roles (compiled scoped SFC CSS)', () => {
  it('assigns the approved main and section heading roles', () => {
    expectRole('.grm-desktop-game-settings-intro h3', {
      fontSize: '1.25rem',
      fontWeight: '600',
      lineHeight: '1.25',
    })
    expectRole('.grm-desktop-game-settings-group__heading h4', {
      fontSize: '1rem',
      fontWeight: '600',
      lineHeight: '1.35',
    })
  })

  it('protects body, labels, controls, actions, and shortcut text at the approved roles', () => {
    for (const selector of [
      '.grm-desktop-game-settings-intro p',
      '.grm-desktop-game-settings-group__heading p',
      '.grm-desktop-game-settings-page .grm-desktop-game-settings-control .setting-desc',
      '.grm-desktop-game-settings-description',
    ]) {
      expectRole(selector, { fontSize: '0.75rem', lineHeight: '1.5' })
    }

    for (const selector of [
      '.grm-desktop-game-settings-page .grm-desktop-game-settings-control .setting-title',
      '.grm-desktop-game-settings-title',
    ]) {
      expectRole(selector, { fontSize: '0.875rem', fontWeight: '600', lineHeight: '1.5' })
    }

    for (const selector of [
      '.grm-desktop-game-settings-page .setting-select',
      '.grm-desktop-game-settings-page .setting-input',
    ]) {
      expectRole(selector, { fontSize: '0.875rem', lineHeight: '1.5' })
      expectSingleDeclaration(selector, 'font-family', 'inherit')
    }

    for (const selector of [
      '.grm-desktop-game-settings-page .grm-desktop-game-settings-control .btn-browse',
      '.grm-desktop-game-settings-custom-row--locale .btn-browse',
      '.grm-desktop-game-settings-custom-row--locale .btn-detect',
      '.grm-desktop-game-settings-row__control .btn-open-screenshot-folder',
    ]) {
      expectRole(selector, {
        fontSize: '0.875rem',
        lineHeight: '1.5',
        ...(selector.endsWith('.btn-browse') || selector.endsWith('.btn-open-screenshot-folder')
          ? { fontWeight: '600' }
          : {}),
      })
      expectSingleDeclaration(selector, 'font', 'inherit')
    }

    expectRole(
      '.grm-desktop-game-settings-page .grm-desktop-game-settings-custom-row--shortcut .shortcut-display .kbd',
      { fontSize: '0.875rem', lineHeight: '1.5' },
    )
    expectNoDeclaration(
      '.grm-desktop-game-settings-page .grm-desktop-game-settings-custom-row--shortcut .shortcut-display .kbd',
      'font-weight',
    )
  })

  it('keeps typography local and breakpoint independent, scales rem roles once, and preserves glyph exceptions', () => {
    const unscopedTypography: string[] = []
    const responsiveTypography: string[] = []
    const importantTypography: string[] = []
    const fontSizes: string[] = []
    const invalidFontSizes: string[] = []

    gameSettingsStyle.root.walk((node): void => {
      if (!isPostcssRule(node)) return

      const typographyDeclarations: postcss.Declaration[] = []
      node.walkDecls((declaration): void => {
        if (isTypographyProperty(declaration.prop)) typographyDeclarations.push(declaration)
      })
      if (typographyDeclarations.length === 0) return

      for (const selector of node.selectors) {
        if (!selector.includes(gameSettingsStyle.scopeAttribute)) unscopedTypography.push(selector)
      }
      if (atRuleAncestors(node).length > 0) responsiveTypography.push(node.selector)

      for (const declaration of typographyDeclarations) {
        if (declaration.important) {
          importantTypography.push(`${node.selector} ${declaration.prop}: ${declaration.value}`)
        }
        if (declaration.prop.toLowerCase() === 'font-size') {
          const value = declaration.value.trim()
          fontSizes.push(value)
          if (!approvedFontSizes.has(value)) invalidFontSizes.push(`${node.selector}: ${value}`)
        }
      }
    })

    const globalTypography: string[] = []
    gameSettingsStyle.source.walk((node): void => {
      if (!isPostcssRule(node)) return
      const globalSelectors = node.selectors.filter(selector => selector.includes(':global('))
      if (globalSelectors.length === 0) return

      let declaresTypography = false
      node.walkDecls((declaration): void => {
        if (isTypographyProperty(declaration.prop)) declaresTypography = true
      })
      if (declaresTypography) globalTypography.push(...globalSelectors)
    })

    expect(unscopedTypography).toEqual([])
    expect(globalTypography).toEqual([])
    expect(responsiveTypography).toEqual([])
    expect(importantTypography).toEqual([])
    expect(fontSizes).toHaveLength(10)
    expect(invalidFontSizes).toEqual([])

    const scaleRoles = [
      { selector: '.grm-desktop-game-settings-intro h3', value: '1.25rem', at16: 20, at20: 25 },
      { selector: '.grm-desktop-game-settings-group__heading h4', value: '1rem', at16: 16, at20: 20 },
      { selector: '.grm-desktop-game-settings-title', value: '0.875rem', at16: 14, at20: 17.5 },
      { selector: '.grm-desktop-game-settings-description', value: '0.75rem', at16: 12, at20: 15 },
    ]
    for (const role of scaleRoles) {
      const value = declarationsFor(role.selector, 'font-size')[0]!.value.trim()
      expect(value, role.selector).toBe(role.value)
      const rem = remAmount(value)
      expect(rem * 16, `${role.selector} at root 16px`).toBe(role.at16)
      expect(rem * 20, `${role.selector} at root 20px`).toBe(role.at20)
    }

    const iconSelector = '.grm-desktop-game-settings-row__control .btn-open-screenshot-folder .fun-button__icon'
    expectSingleDeclaration(iconSelector, 'line-height', '1')
    expectNoDeclaration(iconSelector, 'font-size')
    expectNoDeclaration(iconSelector, 'font-weight')

    const shortcutIconSelector =
      '.grm-desktop-game-settings-page .grm-desktop-game-settings-custom-row .btn-edit-shortcut'
    expectSingleDeclaration(shortcutIconSelector, 'min-width', '44px')
    expectSingleDeclaration(shortcutIconSelector, 'min-height', '44px')
    expectNoDeclaration(shortcutIconSelector, 'font-size')
    expectNoDeclaration(shortcutIconSelector, 'line-height')
    expectNoDeclaration(shortcutIconSelector, 'font-weight')
  })
})
