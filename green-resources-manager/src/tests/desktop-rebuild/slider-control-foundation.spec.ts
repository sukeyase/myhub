import { compileStyle, parse as parseVueSfc } from '@vue/compiler-sfc'
import { mount, type VueWrapper } from '@vue/test-utils'
import type { Component } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss, { type AtRule, type Node, type Root, type Rule } from 'postcss'
import { afterEach, describe, expect, it } from 'vitest'
import SettingSlider from '../../components/settings/SettingSlider.vue'
import FunSlider from '../../fun-ui/basic/Slider/FunSlider.vue'

const sourceRoot = resolve(process.cwd(), 'src')
const sliderRelativePath = 'fun-ui/basic/Slider/FunSlider.vue'
const sliderPath = resolve(sourceRoot, sliderRelativePath)
const sliderScopeAttribute = '[data-v-slider-control-foundation]'
const sliderTokensPath = resolve(sourceRoot, 'styles/base/tokens.css')
const sliderTokens = postcss.parse(readFileSync(sliderTokensPath, 'utf8'), { from: sliderTokensPath })

type CompiledRule = {
  rule: Rule
  conditions: string[]
}

type OwnedMount = {
  wrapper: VueWrapper
  root: HTMLElement
}

const ownedMounts: OwnedMount[] = []

function isAtRule(node: Node): node is AtRule {
  return node.type === 'atrule'
}

function supportedPreprocessLang(lang: string | undefined): 'scss' | undefined {
  if (lang === undefined || lang === 'css') return undefined
  if (lang === 'scss') return lang
  throw new Error(sliderRelativePath + ' uses unsupported style lang: ' + lang)
}

function compileSliderStyle(): Root {
  const parsed = parseVueSfc(readFileSync(sliderPath, 'utf8'), { filename: sliderPath })
  if (parsed.errors.length > 0) throw parsed.errors[0]

  const scopedStyles = parsed.descriptor.styles.filter(style => style.scoped)
  if (scopedStyles.length !== 1) {
    throw new Error(sliderRelativePath + ' must have exactly one scoped style')
  }

  const style = scopedStyles[0]!
  const preprocessLang = supportedPreprocessLang(style.lang)
  const compiled = compileStyle({
    filename: sliderPath,
    id: 'slider-control-foundation',
    source: style.content,
    scoped: true,
    ...(preprocessLang ? { preprocessLang } : {}),
  })
  if (compiled.errors.length > 0) throw compiled.errors[0]

  return postcss.parse(compiled.code, { from: sliderPath })
}

function normalizeSelector(selector: string): string {
  return selector
    .replace(/\[data-v-slider-control-foundation\]/g, '')
    .replace(/\s*([>+~])\s*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

function matchingRules(
  root: Root,
  selector: string,
  scope: 'scoped' | 'global',
): CompiledRule[] {
  const expectedSelector = normalizeSelector(selector)
  const matches: CompiledRule[] = []

  root.walkRules((rule: Rule): void => {
    const hasExpectedSelector = rule.selectors.some(candidate => {
      const hasScope = candidate.includes(sliderScopeAttribute)
      if (scope === 'scoped' && !hasScope) return false
      if (scope === 'global' && hasScope) return false
      return normalizeSelector(candidate) === expectedSelector
    })
    if (!hasExpectedSelector) return

    const conditions: string[] = []
    let parent: Node | undefined = rule.parent ?? undefined
    while (parent && parent.type !== 'root') {
      if (isAtRule(parent)) {
        conditions.push('@' + parent.name + ' ' + parent.params)
      }
      parent = parent.parent ?? undefined
    }
    matches.push({ rule, conditions })
  })

  return matches
}

function baseRule(root: Root, selector: string, scope: 'scoped' | 'global' = 'scoped'): Rule {
  const matches = matchingRules(root, selector, scope).filter(match => match.conditions.length === 0)
  expect(matches, selector + ' base rule').toHaveLength(1)
  return matches[0]!.rule
}

function mediaRule(root: Root, selector: string, media: string): Rule {
  const expectedCondition = '@media ' + media
  const matches = matchingRules(root, selector, 'scoped')
    .filter(match => match.conditions.includes(expectedCondition))
  expect(matches, selector + ' in ' + expectedCondition).toHaveLength(1)
  return matches[0]!.rule
}

function declaration(rule: Rule, property: string): string {
  const values: string[] = []
  rule.walkDecls(property, (item): void => {
    values.push(item.value.trim())
  })
  expect(values, rule.selector + ' ' + property).toHaveLength(1)
  return values[0]!
}

function tokenValue(name: string): string {
  const values: string[] = []
  sliderTokens.walkRules((rule: Rule): void => {
    if (!rule.selectors.some(selector => selector.trim() === ':root')) return
    rule.walkDecls(name, (item): void => {
      values.push(item.value.trim())
    })
  })
  expect(values, ':root ' + name).toHaveLength(1)
  return values[0]!
}

function remPixels(value: string, scale: number): number {
  const match = /^(-?\d+(?:\.\d+)?)rem$/.exec(value.trim())
  if (!match) throw new Error('Expected a rem value, received: ' + value)
  return Number(match[1]!) * 16 * scale
}

function mixedRangeVendorRules(root: Root): string[] {
  const mixedRules: string[] = []
  root.walkRules((rule: Rule): void => {
    const hasWebkitRangePseudo = rule.selectors.some(selector =>
      /::-webkit-slider-(?:runnable-track|thumb)/.test(selector),
    )
    const hasFirefoxRangePseudo = rule.selectors.some(selector =>
      /::-moz-range-(?:track|thumb|progress)/.test(selector),
    )
    if (hasWebkitRangePseudo && hasFirefoxRangePseudo) mixedRules.push(rule.selector)
  })
  return mixedRules
}

function mountOwned(
  component: Component,
  props: Record<string, unknown>,
  globalComponents: Record<string, Component> = {},
): OwnedMount {
  const root = document.createElement('div')
  document.body.append(root)
  try {
    const wrapper = mount(component, {
      attachTo: root,
      props,
      global: { components: globalComponents },
    })
    const mounted = { wrapper, root }
    ownedMounts.push(mounted)
    return mounted
  } catch (error) {
    root.remove()
    throw error
  }
}

afterEach(() => {
  let cleanupFailed = false
  let cleanupError: unknown

  for (const mounted of ownedMounts.splice(0).reverse()) {
    try {
      mounted.wrapper.unmount()
    } catch (error) {
      if (!cleanupFailed) cleanupError = error
      cleanupFailed = true
    } finally {
      mounted.root.remove()
    }
  }

  try {
    const activeElement = document.activeElement
    if (activeElement instanceof HTMLElement && activeElement !== document.body) {
      activeElement.blur()
    }
  } catch (error) {
    if (!cleanupFailed) cleanupError = error
    cleanupFailed = true
  }

  if (cleanupFailed) throw cleanupError
})

describe('FunSlider control foundation', () => {
  it('keeps a token-sized hit area around thin native tracks and rem-sized thumbs', () => {
    const sliderCss = compileSliderStyle()
    const container = baseRule(sliderCss, '.fun-slider')
    const input = baseRule(sliderCss, '.fun-slider__input')
    const webkitTrack = baseRule(sliderCss, '.fun-slider__input::-webkit-slider-runnable-track')
    const firefoxTrack = baseRule(sliderCss, '.fun-slider__input::-moz-range-track')
    const webkitThumb = baseRule(sliderCss, '.fun-slider__input::-webkit-slider-thumb')
    const firefoxThumb = baseRule(sliderCss, '.fun-slider__input::-moz-range-thumb')
    const value = baseRule(sliderCss, '.fun-slider__value')

    expect(declaration(container, 'min-width')).toBe('0')
    expect(declaration(container, 'max-width')).toBe('100%')
    expect(declaration(container, 'gap')).toBe('var(--spacing-sm)')

    expect(declaration(input, 'width')).toBe('9.375rem')
    expect(declaration(input, 'max-width')).toBe('100%')
    expect(declaration(input, 'min-width')).toBe('0')
    expect(declaration(input, 'block-size')).toBe('var(--control-min-block-size)')
    expect(declaration(input, 'min-block-size')).toBe('var(--control-min-block-size)')
    expect(declaration(input, 'background')).toBe('transparent')
    expect(declaration(input, '-webkit-appearance')).toBe('none')
    expect(declaration(input, 'appearance')).toBe('none')

    for (const track of [webkitTrack, firefoxTrack]) {
      expect(declaration(track, 'height')).toBe('0.375rem')
      expect(declaration(track, 'background')).toBe('var(--bg-tertiary)')
    }
    for (const thumb of [webkitThumb, firefoxThumb]) {
      expect(declaration(thumb, 'width')).toBe('1.125rem')
      expect(declaration(thumb, 'height')).toBe('1.125rem')
    }
    expect(declaration(webkitThumb, 'margin-top')).toBe('-0.375rem')
    const firefoxThumbMargins: string[] = []
    firefoxThumb.walkDecls('margin-top', (item): void => {
      firefoxThumbMargins.push(item.value)
    })
    expect(firefoxThumbMargins).toEqual([])

    expect(declaration(value, 'flex')).toBe('0 1 3.125rem')
    expect(declaration(value, 'min-width')).toBe('min(3.125rem, 100%)')
    expect(declaration(value, 'max-width')).toBe('100%')
    expect(declaration(value, 'color')).toBe('var(--text-secondary)')
    expect(declaration(value, 'font-size')).toBe('var(--control-font-size)')
    expect(declaration(value, 'line-height')).toBe('var(--control-line-height)')
    expect(declaration(value, 'font-variant-numeric')).toBe('tabular-nums')
    expect(declaration(value, 'overflow-wrap')).toBe('anywhere')
    const truncationDeclarations: string[] = []
    value.walkDecls((item): void => {
      if (['overflow', 'text-overflow', 'white-space'].includes(item.prop)) {
        truncationDeclarations.push(item.prop)
      }
    })
    expect(truncationDeclarations).toEqual([])

    const scales = [1, 1.25, 1.5]
    expect(tokenValue('--control-min-block-size')).toBe('2.75rem')
    expect(scales.map(scale => remPixels(tokenValue('--control-min-block-size'), scale)))
      .toEqual([44, 55, 66])
    expect(scales.map(scale => remPixels(declaration(webkitTrack, 'height'), scale)))
      .toEqual([6, 7.5, 9])
    expect(scales.map(scale => remPixels(declaration(webkitThumb, 'height'), scale)))
      .toEqual([18, 22.5, 27])
    expect(scales.map(scale => remPixels(declaration(webkitThumb, 'margin-top'), scale)))
      .toEqual([-6, -7.5, -9])
    expect(scales.map(scale => remPixels(declaration(value, 'flex').split(' ')[2]!, scale)))
      .toEqual([50, 62.5, 75])
  })

  it('preserves A/B/D primary mapping, legacy accent fallbacks, and theme focus', () => {
    const sliderCss = compileSliderStyle()
    const mapping = baseRule(
      sliderCss,
      ':is([data-theme="a"], [data-theme="b"], [data-theme="d"]) .fun-slider',
      'global',
    )

    expect(declaration(mapping, '--fun-slider-control-color')).toBe('var(--color-primary)')
    expect(declaration(mapping, '--fun-slider-control-hover')).toBe('var(--color-primary-hover)')

    for (const pseudo of ['::-webkit-slider-thumb', '::-moz-range-thumb']) {
      const thumb = baseRule(sliderCss, '.fun-slider__input' + pseudo)
      const hoveredThumb = baseRule(sliderCss, '.fun-slider__input:not(:disabled)' + pseudo + ':hover')
      expect(declaration(thumb, 'background'))
        .toBe('var(--fun-slider-control-color, var(--accent-color))')
      expect(declaration(hoveredThumb, 'background'))
        .toBe('var(--fun-slider-control-hover, var(--accent-hover))')
      expect(declaration(hoveredThumb, 'transform')).toBe('scale(1.1)')
    }

    const focus = baseRule(sliderCss, '.fun-slider__input:focus-visible')
    expect(declaration(focus, 'outline'))
      .toBe('2px solid var(--fun-slider-control-color, var(--accent-color))')
    expect(declaration(focus, 'outline-offset')).toBe('0.25rem')
  })

  it('keeps disabled thumbs still and limits motion to named properties with a reduced-motion stop', () => {
    const sliderCss = compileSliderStyle()
    const disabled = baseRule(sliderCss, '.fun-slider__input:disabled')
    expect(declaration(disabled, 'opacity')).toBe('0.5')
    expect(declaration(disabled, 'cursor')).toBe('not-allowed')

    for (const pseudo of ['::-webkit-slider-thumb', '::-moz-range-thumb']) {
      const disabledThumb = baseRule(sliderCss, '.fun-slider__input:disabled' + pseudo)
      expect(declaration(disabledThumb, 'cursor')).toBe('not-allowed')

      const hoveredThumb = baseRule(
        sliderCss,
        '.fun-slider__input:not(:disabled)' + pseudo + ':hover',
      )
      expect(declaration(hoveredThumb, 'transform')).toBe('scale(1.1)')

      const reducedThumb = mediaRule(
        sliderCss,
        '.fun-slider__input' + pseudo,
        '(prefers-reduced-motion: reduce)',
      )
      expect(declaration(reducedThumb, 'transition')).toBe('none')

      const reducedHover = mediaRule(
        sliderCss,
        '.fun-slider__input:not(:disabled)' + pseudo + ':hover',
        '(prefers-reduced-motion: reduce)',
      )
      expect(declaration(reducedHover, 'transform')).toBe('none')
    }

    const transitionValues: string[] = []
    sliderCss.walkDecls('transition', (item): void => {
      transitionValues.push(item.value.trim())
    })
    expect(transitionValues.length).toBeGreaterThan(0)
    expect(transitionValues.every(value => !/(?:^|,)\s*all(?:\s|,|$)/i.test(value))).toBe(true)
    expect(transitionValues.filter(value => value !== 'none'))
      .toEqual([
        'transform 160ms ease-out, background-color 160ms ease-out',
        'transform 160ms ease-out, background-color 160ms ease-out',
      ])
  })

  it('keeps standalone ids, external labels, numeric updates, and controlled display values', async () => {
    const mounted = mountOwned(FunSlider, {
      inputId: 'slider-outside-label',
      modelValue: 0,
      min: -2,
      max: 2,
      step: 0.25,
      unit: 'ms',
    })
    const input = mounted.wrapper.get('input[type="range"]').element as HTMLInputElement
    const label = document.createElement('label')
    label.htmlFor = 'slider-outside-label'
    label.textContent = 'Outside slider label'
    mounted.root.prepend(label)

    expect(input.id).toBe('slider-outside-label')
    expect(label.control).toBe(input)
    expect(input.min).toBe('-2')
    expect(input.max).toBe('2')
    expect(input.step).toBe('0.25')
    expect(input.disabled).toBe(false)
    expect(mounted.wrapper.get('.fun-slider__value').text()).toBe('0 ms')

    input.focus()
    expect(document.activeElement).toBe(input)

    input.value = '0'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    expect(mounted.wrapper.emitted('update:modelValue')).toEqual([[0]])

    input.value = '-0.5'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    expect(mounted.wrapper.emitted('update:modelValue')).toEqual([[0], [-0.5]])

    await mounted.wrapper.setProps({ modelValue: -0.5 })
    expect(input.value).toBe('-0.5')
    expect(mounted.wrapper.get('.fun-slider__value').text()).toBe('-0.5 ms')

    input.value = '0.75'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    expect(mounted.wrapper.emitted('update:modelValue')).toEqual([[0], [-0.5], [0.75]])
    expect(mounted.wrapper.get('.fun-slider__value').text()).toBe('-0.5 ms')

    const formatValue = (value: number) =>
      'long formatted value ' + value.toFixed(2) + ' milliseconds per rendered interval'
    await mounted.wrapper.setProps({
      modelValue: -1.25,
      format: formatValue,
    })
    expect(input.value).toBe('-1.25')
    expect(mounted.wrapper.get('.fun-slider__value').text()).toBe(formatValue(-1.25))

    await mounted.wrapper.setProps({ showValue: false })
    expect(mounted.wrapper.find('.fun-slider__value').exists()).toBe(false)
  })

  it('keeps the SettingSlider label, native range, wrapper formatter, and controlled parent value', async () => {
    const formatValue = (value: number) => 'value ' + value.toFixed(1) + '%'
    const mounted = mountOwned(
      SettingSlider,
      {
        title: 'Synthetic slider setting',
        description: 'Synthetic range description',
        modelValue: 0,
        min: -1,
        max: 1,
        step: 0.1,
        unit: '%',
        format: formatValue,
      },
      { FunSlider },
    )
    const label = mounted.wrapper.get('label.setting-label').element as HTMLLabelElement
    const input = mounted.wrapper.get('input[type="range"]').element as HTMLInputElement

    expect(input.id.length).toBeGreaterThan(0)
    expect(label.control).toBe(input)
    expect(label.htmlFor).toBe(input.id)
    expect(input.min).toBe('-1')
    expect(input.max).toBe('1')
    expect(input.step).toBe('0.1')
    expect(mounted.wrapper.get('.fun-slider__value').text()).toBe('value 0.0%')
    expect(mounted.wrapper.findComponent(FunSlider).props('unit')).toBe('%')
    expect(mounted.wrapper.findComponent(FunSlider).props('format')).toBe(formatValue)

    input.value = '0.3'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    expect(mounted.wrapper.emitted('update:modelValue')).toEqual([[0.3]])

    await mounted.wrapper.setProps({ modelValue: -0.4 })
    expect(input.value).toBe('-0.4')
    expect(mounted.wrapper.get('.fun-slider__value').text()).toBe('value -0.4%')
  })

  it('keeps disabled state native and removes the optional value output', () => {
    const mounted = mountOwned(FunSlider, {
      modelValue: 0,
      min: -1,
      max: 1,
      step: 0.5,
      disabled: true,
      showValue: false,
    })
    const input = mounted.wrapper.get('input[type="range"]').element as HTMLInputElement

    expect(input.disabled).toBe(true)
    expect(mounted.wrapper.find('.fun-slider__value').exists()).toBe(false)
    input.click()
    expect(mounted.wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('sets not-allowed cursors on both disabled native tracks', () => {
    const sliderCss = compileSliderStyle()
    const webkitTrack = baseRule(sliderCss, '.fun-slider__input::-webkit-slider-runnable-track')
    const firefoxTrack = baseRule(sliderCss, '.fun-slider__input::-moz-range-track')
    const disabledWebkitTrack = baseRule(
      sliderCss,
      '.fun-slider__input:disabled::-webkit-slider-runnable-track',
    )
    const disabledFirefoxTrack = baseRule(
      sliderCss,
      '.fun-slider__input:disabled::-moz-range-track',
    )

    expect(declaration(webkitTrack, 'cursor')).toBe('pointer')
    expect(declaration(firefoxTrack, 'cursor')).toBe('pointer')
    expect(declaration(disabledWebkitTrack, 'cursor')).toBe('not-allowed')
    expect(declaration(disabledFirefoxTrack, 'cursor')).toBe('not-allowed')
  })

  it('keeps WebKit and Firefox range pseudo selectors in separate rules', () => {
    const sliderCss = compileSliderStyle()
    const legacyMixedVendorNegativeControl = postcss.parse(
      '.fun-slider__input::-webkit-slider-thumb, .fun-slider__input::-moz-range-thumb:hover { transform: scale(1.1); }',
    )

    expect(mixedRangeVendorRules(legacyMixedVendorNegativeControl)).toHaveLength(1)
    expect(mixedRangeVendorRules(sliderCss)).toEqual([])
  })
})
