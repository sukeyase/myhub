import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse } from '@vue/compiler-sfc'
import postcss, { type Rule } from 'postcss'
import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import FunCard from '../fun-ui/data-display/Card/FunCard.vue'

const componentPath = resolve(process.cwd(), 'src/fun-ui/data-display/Card/FunCard.vue')
const scopeId = 'fun-card-no-shadow-contract'
const scopeAttribute = '[data-v-fun-card-no-shadow-contract]'
const mounted: VueWrapper[] = []

function compileComponentRules(): Rule[] {
  const source = readFileSync(componentPath, 'utf8')
  const parsed = parse(source, { filename: componentPath })
  expect(parsed.errors).toEqual([])

  const style = parsed.descriptor.styles[0]
  if (!style) throw new Error('FunCard SFC must contain its production style block')
  if (style.lang !== 'scss') throw new Error('FunCard SFC production style must be SCSS')

  const compiled = compileStyle({
    filename: componentPath,
    id: scopeId,
    source: style.content,
    scoped: style.scoped,
    preprocessLang: 'scss',
  })
  expect(compiled.errors).toEqual([])
  return postcss.parse(compiled.code).nodes.filter((node): node is Rule => node.type === 'rule')
}

function findRule(rules: Rule[], selector: string): Rule {
  const found = rules.filter(rule => rule.selector.split(',').some(item => item.trim() === selector))
  expect(found, 'compiled SFC rule: ' + selector).toHaveLength(1)
  return found[0]!
}

function declaration(rule: Rule, property: string): string {
  const values: string[] = []
  rule.walkDecls(property, decl => {
    values.push(decl.value)
  })
  expect(values, rule.selector + ' ' + property).toHaveLength(1)
  return values[0]!
}

function specificity(selector: string): [number, number, number] {
  const normalized = selector.replace(/:not\(([^()]*)\)/g, '$1')
  const ids = normalized.match(/#[\w-]+/g)?.length ?? 0
  const classes = normalized.match(/\.[\w-]+/g)?.length ?? 0
  const attributes = normalized.match(/\[[^\]]+\]/g)?.length ?? 0
  const pseudoClasses = normalized.match(/:(?!:)[\w-]+/g)?.length ?? 0
  return [ids, classes + attributes + pseudoClasses, 0]
}

function mountCard(props: { shadow?: boolean; clickable?: boolean } = {}) {
  const wrapper = mount(FunCard, { props })
  mounted.push(wrapper)
  return wrapper
}

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

describe('FunCard shadow=false hover contract', () => {
  it('compiles scoped no-shadow rules that win every shadow-producing state', () => {
    // happy-dom does not calculate native hover/focus cascade; compile the production SFC styles.
    const rules = compileComponentRules()
    const clickableHoverSelector = '.fun-card--clickable' + scopeAttribute + ':hover'
    const nonClickableHoverSelector = '.fun-card' + scopeAttribute + ':not(.fun-card--clickable):hover'
    const noShadowStateSelectors = [
      '.fun-card.fun-card--no-shadow' + scopeAttribute + ':hover',
      '.fun-card.fun-card--no-shadow' + scopeAttribute + ':focus',
      '.fun-card.fun-card--no-shadow' + scopeAttribute + ':focus-visible',
      '.fun-card.fun-card--no-shadow' + scopeAttribute + ':active',
    ]
    const clickableHover = findRule(rules, clickableHoverSelector)
    const nonClickableHover = findRule(rules, nonClickableHoverSelector)
    const noShadowBase = findRule(rules, '.fun-card--no-shadow' + scopeAttribute)
    const noShadowOverrides = noShadowStateSelectors.map(selector => findRule(rules, selector))
    const noShadowHover = noShadowOverrides[0]!
    const noShadowFocus = noShadowOverrides[1]!
    const noShadowFocusVisible = noShadowOverrides[2]!
    const noShadowActive = noShadowOverrides[3]!

    expect(declaration(noShadowBase, 'box-shadow')).toBe('none')
    for (const [index, rule] of noShadowOverrides.entries()) {
      expect(declaration(rule, 'box-shadow')).toBe('none')
      expect(noShadowStateSelectors[index]).toContain('.fun-card--no-shadow')
      expect(noShadowStateSelectors[index]).toContain(scopeAttribute)
    }
    expect(noShadowHover.selector.split(',').map(selector => selector.trim())).toEqual(noShadowStateSelectors)

    expect(specificity(clickableHoverSelector)).toEqual([0, 3, 0])
    expect(specificity(nonClickableHoverSelector)).toEqual([0, 4, 0])
    expect(specificity(noShadowStateSelectors[0]!)).toEqual([0, 4, 0])

    const clickableIndex = rules.indexOf(clickableHover)
    const nonClickableIndex = rules.indexOf(nonClickableHover)
    const overrideIndex = rules.indexOf(noShadowHover)
    expect(overrideIndex).toBeGreaterThan(clickableIndex)
    // Equal specificity against the non-clickable rule is resolved by the later override.
    expect(overrideIndex).toBeGreaterThan(nonClickableIndex)
    expect(noShadowOverrides[0]).toBe(noShadowHover)
    expect(noShadowOverrides[1]).toBe(noShadowFocus)
    expect(noShadowOverrides[2]).toBe(noShadowFocusVisible)
    expect(noShadowOverrides[3]).toBe(noShadowActive)
  })

  it('keeps prop classes and clickable emit behavior while shadow is disabled', async () => {
    const clickable = mountCard({ shadow: false, clickable: true })
    expect(clickable.classes()).toContain('fun-card--no-shadow')
    expect(clickable.classes()).toContain('fun-card--clickable')
    await clickable.trigger('click')
    expect(clickable.emitted('click')).toHaveLength(1)

    const nonClickable = mountCard({ shadow: false })
    expect(nonClickable.classes()).toContain('fun-card--no-shadow')
    expect(nonClickable.classes()).not.toContain('fun-card--clickable')
    await nonClickable.trigger('click')
    expect(nonClickable.emitted('click')).toBeUndefined()

    const shadowEnabled = mountCard({ clickable: true })
    expect(shadowEnabled.classes()).not.toContain('fun-card--no-shadow')
  })

  it('retains both enabled hover shadows and clickable motion/border behavior', () => {
    const rules = compileComponentRules()
    const clickableHover = findRule(rules, '.fun-card--clickable' + scopeAttribute + ':hover')
    const clickableActive = findRule(rules, '.fun-card--clickable' + scopeAttribute + ':active')
    const nonClickableHover = findRule(rules, '.fun-card' + scopeAttribute + ':not(.fun-card--clickable):hover')

    expect(declaration(clickableHover, 'box-shadow')).toBe('0 4px 12px var(--shadow-medium)')
    expect(declaration(clickableHover, 'transform')).toBe('translateY(-2px)')
    expect(declaration(clickableHover, 'border-color')).toBe('var(--accent-color)')
    expect(declaration(clickableActive, 'transform')).toBe('translateY(0)')
    expect(declaration(nonClickableHover, 'box-shadow')).toBe('0 2px 8px var(--shadow-small)')
  })
})
