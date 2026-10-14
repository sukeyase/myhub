import * as fs from 'node:fs'
import * as path from 'node:path'
import * as postcss from 'postcss'
import { compileStyle, parse as parseVueSfc } from '@vue/compiler-sfc'
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import RecommendationSection from '../components/recommendation/RecommendationSection.vue'
import i18n from '../locales'

const sourceRoot = path.resolve(process.cwd(), 'src')
const tokenCssPath = path.resolve(sourceRoot, 'styles', 'base', 'tokens.css')
const tokenCss = postcss.parse(fs.readFileSync(tokenCssPath, 'utf8'), { from: tokenCssPath })

type CompiledStyle = {
  root: postcss.Root
  scopeAttribute: string
}

function compileScopedSfcStyle(relativePath: string, scopeId: string): CompiledStyle {
  const filename = path.resolve(sourceRoot, relativePath)
  const parsed = parseVueSfc(fs.readFileSync(filename, 'utf8'), { filename })
  if (parsed.errors.length > 0) throw parsed.errors[0]

  const styles = parsed.descriptor.styles.filter(style => style.scoped)
  if (styles.length !== 1) {
    throw new Error(`${relativePath} must have exactly one scoped production style`)
  }

  const compiled = compileStyle({
    filename,
    id: scopeId,
    source: styles[0]!.content,
    scoped: true,
  })
  if (compiled.errors.length > 0) throw compiled.errors[0]

  return {
    root: postcss.parse(compiled.code, { from: filename }),
    scopeAttribute: `[${scopeId}]`,
  }
}

function compileResetStyle(relativePath: string): postcss.Root {
  const filename = path.resolve(sourceRoot, relativePath)
  const compiled = compileStyle({
    filename,
    id: 'data-v-recommendation-font-role-reset',
    source: fs.readFileSync(filename, 'utf8'),
    scoped: false,
    preprocessLang: 'scss',
  })
  if (compiled.errors.length > 0) throw compiled.errors[0]
  return postcss.parse(compiled.code, { from: filename })
}

function scopedSelector(style: CompiledStyle, selector: string): string {
  return `${selector}${style.scopeAttribute}`
}

function scopedDescendantSelector(style: CompiledStyle, ancestor: string, child: string): string {
  return `${ancestor} ${child}${style.scopeAttribute}`
}

function scopedNestedSelector(style: CompiledStyle, ...compounds: string[]): string {
  return `${compounds.slice(0, -1).join(' ')} ${compounds[compounds.length - 1]}${style.scopeAttribute}`
}

function scopedDirectChildSelector(style: CompiledStyle, ancestors: string[], child: string): string {
  return `${ancestors.join(' ')} > ${child}${style.scopeAttribute}`
}

function deepSelector(style: CompiledStyle, host: string, child: string): string {
  return `${host}${style.scopeAttribute} ${child}`
}

function exactRule(root: postcss.Root, selector: string, property?: string): postcss.Rule {
  const matches: postcss.Rule[] = []
  root.walkRules(rule => {
    if (!rule.selectors.some(candidate => candidate.trim() === selector)) return
    if (property) {
      let declaresProperty = false
      rule.walkDecls(property, () => {
        declaresProperty = true
      })
      if (!declaresProperty) return
    }

    let ancestor = rule.parent
    let insideMedia = false
    while (ancestor && ancestor.type !== 'root') {
      if (ancestor.type === 'atrule' && ancestor.name === 'media') insideMedia = true
      ancestor = ancestor.parent
    }
    if (!insideMedia) matches.push(rule)
  })

  expect(
    matches,
    property ? `one compiled rule for ${selector} declaring ${property}` : `one compiled rule for ${selector}`,
  ).toHaveLength(1)
  return matches[0]!
}

function declaration(rule: postcss.Rule, property: string): string {
  const values: string[] = []
  rule.walkDecls(property, item => {
    values.push(item.value.trim())
  })
  expect(values, `${rule.selector} ${property}`).toHaveLength(1)
  return values[0]!
}

function optionalDeclaration(rule: postcss.Rule, property: string): string | undefined {
  const values: string[] = []
  rule.walkDecls(property, item => {
    values.push(item.value.trim())
  })
  expect(values.length, `${rule.selector} ${property} declarations`).toBeLessThanOrEqual(1)
  return values[0]
}

function expectNoDeclaration(rule: postcss.Rule, property: string): void {
  const values: string[] = []
  rule.walkDecls(property, item => {
    values.push(item.value.trim())
  })
  expect(values, `${rule.selector} must inherit ${property}`).toEqual([])
}

function expectInheritedTypography(root: postcss.Root, selector: string): void {
  const matches: postcss.Rule[] = []
  root.walkRules(rule => {
    if (rule.selectors.some(candidate => candidate.trim() === selector)) matches.push(rule)
  })

  expect(matches.length, `at least one compiled rule for ${selector} to inherit typography`).toBeGreaterThan(0)
  for (const rule of matches) {
    expectNoDeclaration(rule, 'font-size')
    expectNoDeclaration(rule, 'font-weight')
    expectNoDeclaration(rule, 'line-height')
  }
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
  const match = /^var\(\s*(--[\w-]+)\s*\)$/.exec(value)
  return match ? tokenValue(match[1]!) : value
}

function expectTypography(
  style: CompiledStyle,
  selector: string,
  expected: { fontSize: string; lineHeight: string; fontWeight?: string },
): postcss.Rule {
  const rule = exactRule(style.root, selector, 'font-size')
  const actual: { fontSize: string; lineHeight: string; fontWeight?: string } = {
    fontSize: resolveTypeToken(declaration(rule, 'font-size')),
    lineHeight: resolveTypeToken(declaration(rule, 'line-height')),
  }
  if (expected.fontWeight !== undefined) {
    actual.fontWeight = resolveTypeToken(declaration(rule, 'font-weight'))
  }
  expect(actual, selector).toEqual(expected)
  return rule
}

function cascadedValue(base: postcss.Rule, context: postcss.Rule, property: string): string {
  const contextValue = optionalDeclaration(context, property)
  return resolveTypeToken(contextValue ?? declaration(base, property))
}

const sectionStyle = compileScopedSfcStyle(
  'components/recommendation/RecommendationSection.vue',
  'data-v-recommendation-font-role-section',
)
const cardStyle = compileScopedSfcStyle(
  'components/recommendation/RecommendationCard.vue',
  'data-v-recommendation-font-role-card',
)
const reasonsStyle = compileScopedSfcStyle(
  'components/recommendation/RecommendationReasons.vue',
  'data-v-recommendation-font-role-reasons',
)
const folderStyle = compileScopedSfcStyle(
  'components/recommendation/RecommendationFolderSummary.vue',
  'data-v-recommendation-font-role-folder',
)
const resetStyle = compileResetStyle('styles/base/reset.scss')

describe('recommendation typography roles (compiled production SFC CSS)', () => {
  it('keeps section headings, actions, confirmation copy, and state text in their roles', () => {
    expect(tokenValue('--font-size-sm')).toBe('0.75rem')
    expect(tokenValue('--font-size-base')).toBe('0.875rem')
    expect(tokenValue('--font-size-md')).toBe('1rem')
    expect(tokenValue('--font-weight-regular')).toBe('400')
    expect(tokenValue('--font-weight-semibold')).toBe('600')
    expect(tokenValue('--line-height-base')).toBe('1.5')

    const galleryTitle = expectTypography(
      sectionStyle,
      scopedSelector(sectionStyle, '.rec-title'),
      { fontSize: '1rem', fontWeight: '600', lineHeight: '1.35' },
    )
    const contextTitleSelector = scopedDescendantSelector(
      sectionStyle,
      ".recommendation-section[data-layout='context']",
      '.rec-title',
    )
    const contextTitle = expectTypography(sectionStyle, contextTitleSelector, {
      fontSize: '1rem',
      lineHeight: '1.35',
    })
    expectNoDeclaration(contextTitle, 'font-weight')
    expect({
      fontSize: cascadedValue(galleryTitle, contextTitle, 'font-size'),
      fontWeight: cascadedValue(galleryTitle, contextTitle, 'font-weight'),
      lineHeight: cascadedValue(galleryTitle, contextTitle, 'line-height'),
    }).toEqual({ fontSize: '1rem', fontWeight: '600', lineHeight: '1.35' })

    for (const selector of ['.rec-clear', '.rec-refresh', '.rec-retry']) {
      expectTypography(sectionStyle, scopedSelector(sectionStyle, selector), {
        fontSize: '0.875rem', lineHeight: '1.5',
      })
    }
    expectTypography(sectionStyle, scopedDescendantSelector(sectionStyle, '.rec-confirm-box', 'p'), {
      fontSize: '0.875rem', lineHeight: '1.5',
    })
    expectTypography(sectionStyle, scopedDescendantSelector(sectionStyle, '.rec-confirm-actions', 'button'), {
      fontSize: '0.875rem', lineHeight: '1.5',
    })
    expectTypography(sectionStyle, scopedSelector(sectionStyle, '.rec-state'), {
      fontSize: '0.875rem', lineHeight: '1.5',
    })
    expectInheritedTypography(sectionStyle.root, scopedSelector(sectionStyle, '.rec-state-text'))

    const contextActionSelector = scopedDirectChildSelector(
      sectionStyle,
      [".recommendation-section[data-layout='context']", '.rec-header-actions'],
      'button',
    )
    expectTypography(sectionStyle, contextActionSelector, {
      fontSize: '0.875rem', lineHeight: '1.5',
    })
    expectTypography(sectionStyle, scopedDescendantSelector(
      sectionStyle,
      ".recommendation-section[data-layout='context']",
      '.rec-retry',
    ), { fontSize: '0.875rem', lineHeight: '1.5' })
    expectTypography(sectionStyle, scopedNestedSelector(
      sectionStyle,
      ".rec-confirm-overlay[data-layout='context']",
      '.rec-confirm-actions',
      'button',
    ), { fontSize: '0.875rem', lineHeight: '1.5' })

    const contextStateTextSelector = scopedDescendantSelector(
      sectionStyle,
      ".recommendation-section[data-layout='context']",
      '.rec-state-text',
    )
    expectInheritedTypography(sectionStyle.root, contextStateTextSelector)
    expectInheritedTypography(sectionStyle.root, scopedDescendantSelector(
      sectionStyle,
      ".recommendation-section[data-layout='context']",
      '.rec-state',
    ))
  })

  it('applies the context typography to the real body-Teleported confirmation', async () => {
    const host = document.createElement('div')
    host.style.cssText = 'transform: translateY(-680px); overflow: hidden'
    const style = document.createElement('style')
    // Apply the compiled production declarations without the synthetic test scope.
    style.textContent = tokenCss.toString() + sectionStyle.root.toString().split(sectionStyle.scopeAttribute).join('')
    document.head.append(style)
    document.body.append(host)
    const wrapper = mount(RecommendationSection, {
      attachTo: host,
      props: { layout: 'context', feedbackEnabled: true },
      global: { plugins: [i18n] },
    })
    try {
      await wrapper.get('.rec-clear').trigger('click')
      await nextTick()
      const overlay = document.body.querySelector<HTMLElement>(".rec-confirm-overlay[data-layout='context']")!
      expect(overlay).not.toBeNull()
      expect(overlay.parentElement).toBe(document.body)
      expect(host.contains(overlay)).toBe(false)
      expect(overlay.querySelector('[role="dialog"]')?.getAttribute('aria-modal')).toBe('true')
      const actions = overlay.querySelectorAll('.rec-confirm-actions button')
      expect(actions).toHaveLength(2)
      for (const action of actions) {
        const computed = getComputedStyle(action)
        expect(computed.fontSize).toBe('14px')
        expect(computed.lineHeight).toBe('1.5')
        expect(computed.minHeight).toBe('44px')
        expect(computed.whiteSpace).toBe('normal')
      }
    } finally {
      wrapper.unmount()
      host.remove()
      style.remove()
    }
    expect(document.body.querySelector('.rec-confirm-overlay')).toBeNull()
  })

  it('uses 14/1.5 for card titles and feedback, and 12/1.5 for static card metadata', () => {
    expectTypography(cardStyle, scopedSelector(cardStyle, '.rc-title'), {
      fontSize: '0.875rem', fontWeight: '600', lineHeight: '1.5',
    })
    const titleSelect = exactRule(cardStyle.root, scopedSelector(cardStyle, '.rc-title-select'), 'font')
    expect(declaration(titleSelect, 'font')).toBe('inherit')
    expect(declaration(titleSelect, 'line-height')).toBe('inherit')
    expectNoDeclaration(titleSelect, 'font-size')
    expectNoDeclaration(titleSelect, 'font-weight')

    for (const selector of [
      '.rc-member-count', '.rc-kind', '.rc-folder-summary', '.rc-role-chip', '.rc-tag',
    ]) {
      expectTypography(cardStyle, scopedSelector(cardStyle, selector), {
        fontSize: '0.75rem', lineHeight: '1.5',
      })
    }
    expectTypography(cardStyle, scopedSelector(cardStyle, '.rc-feedback-btn'), {
      fontSize: '0.875rem', lineHeight: '1.5',
    })

    const contextTitle = expectTypography(cardStyle, scopedDescendantSelector(
      cardStyle,
      ".recommendation-card[data-layout='context']",
      '.rc-title',
    ), { fontSize: '0.875rem', lineHeight: '1.5' })
    expectNoDeclaration(contextTitle, 'font-weight')
    const galleryTitle = exactRule(cardStyle.root, scopedSelector(cardStyle, '.rc-title'), 'font-size')
    expect({
      fontSize: cascadedValue(galleryTitle, contextTitle, 'font-size'),
      fontWeight: cascadedValue(galleryTitle, contextTitle, 'font-weight'),
      lineHeight: cascadedValue(galleryTitle, contextTitle, 'line-height'),
    }).toEqual({ fontSize: '0.875rem', fontWeight: '600', lineHeight: '1.5' })

    expectInheritedTypography(cardStyle.root, scopedDescendantSelector(
      cardStyle,
      ".recommendation-card[data-layout='context']",
      '.rc-title-select',
    ))

    for (const selector of ['.rc-kind', '.rc-tag', '.rc-role-chip']) {
      expectInheritedTypography(cardStyle.root, scopedDescendantSelector(
        cardStyle,
        ".recommendation-card[data-layout='context']",
        selector,
      ))
    }
    expectTypography(cardStyle, scopedDescendantSelector(
      cardStyle,
      ".recommendation-card[data-layout='context']",
      '.rc-feedback-btn',
    ), { fontSize: '0.875rem', lineHeight: '1.5' })
  })

  it('keeps reason and folder typography with the child SFCs under context deep selectors', () => {
    expectTypography(reasonsStyle, scopedSelector(reasonsStyle, '.rec-reason-primary'), {
      fontSize: '0.75rem', lineHeight: '1.5',
    })
    expectTypography(reasonsStyle, scopedSelector(reasonsStyle, '.rec-reason-secondary'), {
      fontSize: '0.75rem', lineHeight: '1.5',
    })

    const contextHost = ".recommendation-card[data-layout='context']"
    for (const child of [
      '.rec-reason-primary', '.rec-reason-secondary', '.rfs-title',
      '.rfs-expand', '.rfs-member-name', '.rfs-member-role',
    ]) {
      expectInheritedTypography(cardStyle.root, deepSelector(cardStyle, contextHost, child))
    }

    expectTypography(folderStyle, scopedSelector(folderStyle, '.rfs-title'), {
      fontSize: '0.75rem', lineHeight: '1.5',
    })
    expectTypography(folderStyle, scopedSelector(folderStyle, '.rfs-expand'), {
      fontSize: '0.875rem', lineHeight: '1.5',
    })
    const member = expectTypography(folderStyle, scopedSelector(folderStyle, '.rfs-member'), {
      fontSize: '0.75rem', lineHeight: '1.5',
    })
    expectNoDeclaration(member, 'font-weight')
    const memberName = exactRule(folderStyle.root, scopedSelector(folderStyle, '.rfs-member-name'), 'font-size')
    expect(resolveTypeToken(declaration(memberName, 'font-size'))).toBe('0.875rem')
    expect(resolveTypeToken(declaration(memberName, 'font-weight'))).toBe('400')
    expectNoDeclaration(memberName, 'line-height')
    expect(resolveTypeToken(declaration(member, 'line-height'))).toBe('1.5')
    expectInheritedTypography(folderStyle.root, scopedSelector(folderStyle, '.rfs-member-role'))

    const body = exactRule(resetStyle, 'body', 'font-weight')
    expect(resolveTypeToken(declaration(body, 'font-weight'))).toBe('400')
    expect(resolveTypeToken(declaration(body, 'line-height'))).toBe('1.5')
  })
})
