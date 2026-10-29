import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { mount, type VueWrapper } from '@vue/test-utils'
import postcss, { type AtRule, type Declaration, type Root, type Rule } from 'postcss'
import { afterEach, describe, expect, it } from 'vitest'
import FunButton from '../../fun-ui/basic/Button/FunButton.vue'

const funButtonPath = resolve(process.cwd(), 'src/fun-ui/basic/Button/FunButton.vue')
const funButtonSource = readFileSync(funButtonPath, 'utf8')
const parsedFunButton = parse(funButtonSource, { filename: funButtonPath })
if (parsedFunButton.errors.length > 0) throw parsedFunButton.errors[0]

const funButtonStyle = parsedFunButton.descriptor.styles.find(style => style.scoped)
if (!funButtonStyle) throw new Error('FunButton.vue scoped style block is missing')
if (funButtonStyle.lang !== 'scss') throw new Error('FunButton.vue scoped styles are expected to use SCSS')

const compiledFunButtonStyle = compileStyle({
  filename: funButtonPath,
  id: 'button-transition-contract',
  source: funButtonStyle.content,
  scoped: true,
  preprocessLang: 'scss',
})
if (compiledFunButtonStyle.errors.length > 0) throw compiledFunButtonStyle.errors[0]

const compiledFunButtonCss = postcss.parse(compiledFunButtonStyle.code)
const scopedButtonSelector = '.fun-button[data-v-button-transition-contract]'
const explicitTransition = [
  'background-color var(--transition-base, 0.3s ease)',
  'color var(--transition-base, 0.3s ease)',
  'border-color var(--transition-base, 0.3s ease)',
  'opacity var(--transition-base, 0.3s ease)',
].join(', ')

let wrapper: VueWrapper | undefined

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
})

function directTransitionDeclarations(rule: Rule): Array<{ prop: string; value: string }> {
  return rule.nodes.flatMap(node => {
    if (node.type !== 'decl') return []
    if (node.prop !== 'transition' && !node.prop.startsWith('transition-')) return []
    return [{ prop: node.prop, value: node.value }]
  })
}

function topLevelRule(root: Root, selector: string): Rule {
  const rule = root.nodes.find(
    (node): node is Rule => node.type === 'rule' && node.selectors.includes(selector),
  )
  if (!rule) throw new Error(`Compiled CSS rule is missing: ${selector}`)
  return rule
}

function assertExplicitTransition(root: Root, selector: string): void {
  const declarations = directTransitionDeclarations(topLevelRule(root, selector))
  if (
    declarations.length !== 1 ||
    declarations[0].prop !== 'transition' ||
    declarations[0].value !== explicitTransition
  ) {
    throw new Error('FunButton must use the explicit color and opacity transition whitelist')
  }
}

describe('button transition contract', () => {
  it('compiles only the approved color and opacity transitions with the existing base token', () => {
    const baseRule = topLevelRule(compiledFunButtonCss, scopedButtonSelector)
    expect(() => assertExplicitTransition(compiledFunButtonCss, scopedButtonSelector)).not.toThrow()
    expect(directTransitionDeclarations(baseRule)).toEqual([
      { prop: 'transition', value: explicitTransition },
    ])

    const allTransitionDeclarations: string[] = []
    compiledFunButtonCss.walkDecls(declaration => {
      if (declaration.prop === 'transition' || declaration.prop.startsWith('transition-')) {
        allTransitionDeclarations.push(declaration.value)
      }
    })
    expect(allTransitionDeclarations).toEqual([explicitTransition, 'none'])
  })

  it('rejects the previous all-transition declaration in a controlled CSS fixture', () => {
    const legacyAllTransitionCss = postcss.parse(
      '.fun-button { transition: all var(--transition-base, 0.3s ease); }',
    )

    expect(() => assertExplicitTransition(legacyAllTransitionCss, '.fun-button')).toThrow(
      'FunButton must use the explicit color and opacity transition whitelist',
    )
  })

  it('scopes reduced motion to FunButton and disables its transition', () => {
    const reducedMotionRules: AtRule[] = []
    compiledFunButtonCss.walkAtRules('media', rule => {
      if (rule.params === '(prefers-reduced-motion: reduce)') reducedMotionRules.push(rule)
    })

    expect(reducedMotionRules).toHaveLength(1)
    const nestedRules: Rule[] = []
    reducedMotionRules[0].walkRules(rule => {
      nestedRules.push(rule)
    })
    expect(nestedRules).toHaveLength(1)
    expect(nestedRules[0].selectors).toEqual([scopedButtonSelector])

    const declarations = nestedRules[0].nodes
      .filter((node): node is Declaration => node.type === 'decl')
      .map(({ prop, value }) => ({ prop, value }))
    expect(declarations).toEqual([{ prop: 'transition', value: 'none' }])
  })

  it('preserves nativeType, suppresses disabled clicks, and emits one ordinary click', async () => {
    wrapper = mount(FunButton, {
      props: { nativeType: 'submit' },
      slots: { default: 'Save' },
    })

    const button = wrapper.get('button')
    expect(button.attributes('type')).toBe('submit')
    expect(button.text()).toBe('Save')

    await button.trigger('click')
    expect(wrapper.emitted('click')).toHaveLength(1)

    await wrapper.setProps({ disabled: true })
    expect((button.element as HTMLButtonElement).disabled).toBe(true)
    await button.trigger('click')
    expect(wrapper.emitted('click')).toHaveLength(1)
  })

  it('keeps an icon and its default slot together', () => {
    wrapper = mount(FunButton, {
      props: { icon: 'folder' },
      slots: { default: 'Open' },
    })

    const button = wrapper.get('button')
    expect(button.find('.fun-button__icon').exists()).toBe(true)
    expect(button.text()).toContain('Open')
  })
})
