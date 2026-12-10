import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { mount, type VueWrapper } from '@vue/test-utils'
import postcss, { type AtRule, type Declaration, type Root, type Rule } from 'postcss'
import { afterEach, describe, expect, it } from 'vitest'
import FunButton from '../../fun-ui/basic/Button/FunButton.vue'

const funButtonPath = resolve(process.cwd(), 'src/components/common/AppButton.vue')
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
const explicitTransitions = [
  { prop: 'transition-property', value: 'background-color, color, border-color, box-shadow, opacity, transform' },
  { prop: 'transition-duration', value: 'var(--duration-ui-press)' },
  { prop: 'transition-timing-function', value: 'var(--ease-ui-press)' },
]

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

describe('button transition contract', () => {
  it('transitions only painted feedback and the press transform with the shared tokens', () => {
    const baseRule = topLevelRule(compiledFunButtonCss, scopedButtonSelector)
    expect(directTransitionDeclarations(baseRule)).toEqual(explicitTransitions)

    const active = topLevelRule(compiledFunButtonCss, scopedButtonSelector + ':active:not(:disabled)')
    expect(active.nodes).toContainEqual(expect.objectContaining({ prop: 'transform', value: 'scale(0.97)' }))
    const allTransitions: Array<{ prop: string; value: string }> = []
    compiledFunButtonCss.walkRules(rule => { allTransitions.push(...directTransitionDeclarations(rule)) })
    expect(allTransitions).toEqual([...explicitTransitions, { prop: 'transition', value: 'none' }])
  })

  it('disables transitions, pressed scaling and spinner animation for reduced motion', () => {
    const reducedMotionRules: AtRule[] = []
    compiledFunButtonCss.walkAtRules('media', rule => {
      if (rule.params === '(prefers-reduced-motion: reduce)') reducedMotionRules.push(rule)
    })

    expect(reducedMotionRules).toHaveLength(1)
    const declarations = new Map<string, Array<{ prop: string; value: string }>>()
    reducedMotionRules[0].walkRules(rule => {
      declarations.set(rule.selector, rule.nodes
        .filter((node): node is Declaration => node.type === 'decl')
        .map(({ prop, value }) => ({ prop, value })))
    })
    expect(declarations).toEqual(new Map([
      [scopedButtonSelector, [{ prop: 'transition', value: 'none' }]],
      [scopedButtonSelector + ':active:not(:disabled)', [{ prop: 'transform', value: 'none' }]],
      ['.fun-button__spinner[data-v-button-transition-contract]', [{ prop: 'animation', value: 'none' }]],
    ]))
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
