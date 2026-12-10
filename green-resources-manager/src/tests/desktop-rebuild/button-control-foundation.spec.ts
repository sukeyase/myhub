import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { mount, type VueWrapper } from '@vue/test-utils'
import postcss, { type Root } from 'postcss'
import { compile as compileSass } from 'sass'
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
  id: 'button-control-foundation',
  source: funButtonStyle.content,
  scoped: true,
  preprocessLang: 'scss',
})
if (compiledFunButtonStyle.errors.length > 0) throw compiledFunButtonStyle.errors[0]

const compiledFunButtonCss = postcss.parse(compiledFunButtonStyle.code)
const buttonStylesPath = resolve(process.cwd(), 'src/styles/components/button.scss')
const compiledLegacyButtonCss = postcss.parse(compileSass(buttonStylesPath).css)
const tokensPath = resolve(process.cwd(), 'src/styles/base/tokens.css')
const tokensCss = postcss.parse(readFileSync(tokensPath, 'utf8'))

let wrapper: VueWrapper | undefined

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
})

function declarationsFor(root: Root, selector: string): Record<string, string> {
  const declarations: Record<string, string> = {}
  let matched = false

  root.walkRules(rule => {
    if (!rule.selectors.includes(selector)) return

    matched = true
    rule.nodes.forEach(node => {
      if (node.type === 'decl') declarations[node.prop] = node.value
    })
  })

  if (!matched) throw new Error(`Compiled CSS rule is missing: ${selector}`)
  return declarations
}

const sharedButtonDeclarations = {
  'font-size': 'var(--control-font-size)',
  'font-weight': 'var(--control-action-font-weight)',
  'line-height': 'var(--control-line-height)',
  padding: 'var(--control-padding-block) var(--control-padding-inline)',
  'min-height': 'var(--control-min-block-size)',
}

describe('button control foundation', () => {
  it('preserves the native button contract and aria attributes', async () => {
    wrapper = mount(FunButton, {
      props: { type: 'primary', nativeType: 'submit' },
      attrs: { 'aria-label': 'Save changes', 'aria-pressed': 'false' },
      slots: { default: 'Save' },
    })

    const button = wrapper.get('button')
    expect(button.element.tagName).toBe('BUTTON')
    expect(button.attributes('type')).toBe('submit')
    expect(button.classes()).toContain('fun-button--primary')
    expect(button.text()).toBe('Save')
    expect(button.attributes('aria-label')).toBe('Save changes')
    expect(button.attributes('aria-pressed')).toBe('false')

    await button.trigger('click')
    expect(wrapper.emitted('click')).toHaveLength(1)

    await wrapper.setProps({ type: 'secondary', nativeType: 'reset', disabled: true })
    expect(button.attributes('type')).toBe('reset')
    expect(button.classes()).toContain('fun-button--secondary')
    expect((button.element as HTMLButtonElement).disabled).toBe(true)

    await button.trigger('click')
    expect(wrapper.emitted('click')).toHaveLength(1)
  })

  it('defines the six shared control aliases under the base root', () => {
    expect(declarationsFor(tokensCss, ':root')).toMatchObject({
      '--control-min-block-size': '2.75rem',
      '--control-padding-inline': 'var(--spacing-md)',
      '--control-padding-block': 'var(--spacing-sm)',
      '--control-font-size': 'var(--font-size-base)',
      '--control-action-font-weight': 'var(--font-weight-medium)',
      '--control-line-height': 'var(--line-height-base)',
    })
  })

  it('uses compact AppButton dimensions and retains shared typography', () => {
    expect(declarationsFor(compiledFunButtonCss, '.fun-button[data-v-button-control-foundation]')).toMatchObject({
      'font-size': 'var(--button-font-size)',
      'font-weight': 'var(--control-action-font-weight)',
      'line-height': 'var(--control-line-height)',
      '--button-height': '36px',
      '--button-padding': '14px',
      '--button-radius': '9px',
      '--button-font-size': 'var(--font-size-base, 14px)',
      height: 'var(--button-height)',
      padding: '0 var(--button-padding)',
      'font-family': 'inherit',
      'box-sizing': 'border-box',
    })
  })

  it.each(['.btn', '.btn-select-file', '.btn-play', '.btn-edit', '.btn-remove'])(
    'compiles %s to the shared control aliases',
    selector => {
      expect(declarationsFor(compiledLegacyButtonCss, selector)).toMatchObject(sharedButtonDeclarations)
    },
  )

  it('keeps the explicit small and large button font-size variants', () => {
    expect(declarationsFor(compiledLegacyButtonCss, '.btn-sm')['font-size']).toBe('var(--font-size-sm)')
    expect(declarationsFor(compiledLegacyButtonCss, '.btn-lg')['font-size']).toBe('var(--font-size-md)')
  })

  it('accumulates repeated selector declarations in source order', () => {
    const repeatedSelectorCss = postcss.parse(
      '.control { font-size: 12px; padding: 4px; } .control { font-size: 14px; }',
    )

    expect(declarationsFor(repeatedSelectorCss, '.control')).toEqual({
      'font-size': '14px',
      padding: '4px',
    })
  })
})
