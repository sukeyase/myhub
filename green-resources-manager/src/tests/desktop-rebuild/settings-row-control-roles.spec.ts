import { compileStyle, parse as parseVueSfc } from '@vue/compiler-sfc'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { Component } from 'vue'
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as postcss from 'postcss'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AppButton from '../../components/common/AppButton.vue'
import SettingColorPicker from '../../components/settings/SettingColorPicker.vue'
import SettingFilePicker from '../../components/settings/SettingFilePicker.vue'
import SettingInput from '../../components/settings/SettingInput.vue'
import SettingSlider from '../../components/settings/SettingSlider.vue'
import FunSlider from '../../fun-ui/basic/Slider/FunSlider.vue'

const sourceRoot = path.resolve(process.cwd(), 'src')
const tokenCssPath = path.resolve(sourceRoot, 'styles', 'base', 'tokens.css')
const tokenRoot = postcss.parse(fs.readFileSync(tokenCssPath, 'utf8'), { from: tokenCssPath })

type CompiledStyle = {
  root: postcss.Root
  scopeAttribute: string
}

function supportedPreprocessLang(relativePath: string, lang: string | undefined): 'scss' | undefined {
  if (lang === undefined || lang === 'css') return undefined
  if (lang === 'scss') return lang
  throw new Error(`${relativePath} uses unsupported style lang: ${lang}`)
}

function compileScopedSfcStyle(relativePath: string, scopeId: string): CompiledStyle {
  const filename = path.resolve(sourceRoot, relativePath)
  const parsed = parseVueSfc(fs.readFileSync(filename, 'utf8'), { filename })
  if (parsed.errors.length > 0) throw parsed.errors[0]

  const styles = parsed.descriptor.styles.filter(style => style.scoped)
  if (styles.length !== 1) {
    throw new Error(`${relativePath} must have exactly one scoped production style`)
  }

  const style = styles[0]!
  const preprocessLang = supportedPreprocessLang(relativePath, style.lang)
  const compiled = compileStyle({
    filename,
    id: scopeId,
    source: style.content,
    scoped: true,
    ...(preprocessLang ? { preprocessLang } : {}),
  })
  if (compiled.errors.length > 0) throw compiled.errors[0]

  return {
    root: postcss.parse(compiled.code, { from: filename }),
    scopeAttribute: `[${scopeId}]`,
  }
}

const inputStyle = compileScopedSfcStyle(
  'components/settings/SettingInput.vue',
  'data-v-settings-row-input-roles',
)
const filePickerStyle = compileScopedSfcStyle(
  'components/settings/SettingFilePicker.vue',
  'data-v-settings-row-file-picker-roles',
)
const browseButtonStyle = compileScopedSfcStyle('components/common/AppButton.vue', 'data-v-browse-button-roles')
const generalStyle = compileScopedSfcStyle('components/settings/GeneralSettings.vue', 'data-v-general-browse-roles')
const gameStyle = compileScopedSfcStyle('components/settings/GameSettings.vue', 'data-v-game-browse-roles')
const colorPickerStyle = compileScopedSfcStyle(
  'components/settings/SettingColorPicker.vue',
  'data-v-settings-row-color-picker-roles',
)
const sliderStyle = compileScopedSfcStyle(
  'components/settings/SettingSlider.vue',
  'data-v-settings-row-slider-roles',
)

function normalizeSelector(selector: string): string {
  return selector.replace(/\s*([>+~])\s*/g, '$1').replace(/\s+/g, ' ').trim()
}

function matchesScopedSelector(
  style: CompiledStyle,
  candidate: string,
  expectedSelector: string,
): boolean {
  if (!candidate.includes(style.scopeAttribute)) return false
  const candidateWithoutScope = candidate.replace(style.scopeAttribute, '')
  return normalizeSelector(candidateWithoutScope) === expectedSelector
}

function unconditionalRule(
  style: CompiledStyle,
  selector: string,
  property?: string,
): postcss.Rule {
  const expectedSelector = normalizeSelector(selector)
  const matches: Array<{ rule: postcss.Rule; conditions: string[] }> = []
  style.root.walkRules(rule => {
    const matchesRequestedSelector = rule.selectors.some(candidate =>
      matchesScopedSelector(style, candidate, expectedSelector),
    )
    if (!matchesRequestedSelector) return
    if (property) {
      let declaresProperty = false
      rule.walkDecls(property, (): void => {
        declaresProperty = true
      })
      if (!declaresProperty) return
    }

    const conditions: string[] = []
    let ancestor = rule.parent
    while (ancestor && ancestor.type !== 'root') {
      if (ancestor.type === 'atrule') conditions.push(`${ancestor.name} ${ancestor.params}`.trim())
      ancestor = ancestor.parent
    }
    matches.push({ rule, conditions })
  })

  const baseMatches = matches.filter(match => match.conditions.length === 0)
  expect(
    baseMatches,
    property ? `${selector} declaring ${property} outside media rules` : `${selector} base rule`,
  ).toHaveLength(1)
  return baseMatches[0]!.rule
}

function declaration(rule: postcss.Rule, property: string): string {
  const values: string[] = []
  rule.walkDecls(property, (item): void => {
    values.push(item.value.trim())
  })
  expect(values, `${rule.selector} ${property}`).toHaveLength(1)
  return values[0]!
}

function tokenValue(name: string): string {
  const values: string[] = []
  tokenRoot.walkRules(rule => {
    if (!rule.selectors.some(selector => selector.trim() === ':root')) return
    rule.walkDecls(name, (item): void => {
      values.push(item.value.trim())
    })
  })
  expect(values, `:root ${name}`).toHaveLength(1)
  return values[0]!
}

function resolveTokenChain(value: string): string {
  let resolved = value.trim()
  const visited = new Set<string>()
  while (resolved.startsWith('var(') && resolved.endsWith(')')) {
    const name = resolved.slice(4, -1).split(',')[0]!.trim()
    if (!name.startsWith('--')) return resolved
    if (visited.has(name)) throw new Error(`Cyclic token reference: ${name}`)
    visited.add(name)
    resolved = tokenValue(name)
  }
  return resolved
}

function remAtScale(value: string, scale: number): number {
  const match = /^(-?\d+(?:\.\d+)?)rem$/.exec(value)
  if (!match) throw new Error(`Expected a rem token, received: ${value}`)
  return Number(match[1]) * 16 * scale
}

function reducedMotionTransitions(style: CompiledStyle): string[] {
  const values: string[] = []
  style.root.walkAtRules('media', (atRule): void => {
    if (!atRule.params.includes('prefers-reduced-motion: reduce')) return
    atRule.walkDecls('transition', (item): void => {
      values.push(item.value.trim())
    })
  })
  return values
}

function expectExplicitTransitions(style: CompiledStyle): void {
  const values: string[] = []
  style.root.walkDecls('transition', (item): void => {
    values.push(item.value.trim())
  })
  expect(values.length).toBeGreaterThan(0)
  expect(values.every(value => !/(?:^|,)\s*all(?:\s|,|$)/i.test(value))).toBe(true)
  expect(reducedMotionTransitions(style).length).toBeGreaterThan(0)
  expect(reducedMotionTransitions(style).every(value => value === 'none')).toBe(true)
}

const rowStyles = [
  { name: 'SettingInput', style: inputStyle },
  { name: 'SettingFilePicker', style: filePickerStyle },
  { name: 'SettingColorPicker', style: colorPickerStyle },
  { name: 'SettingSlider', style: sliderStyle },
]

describe('settings row control roles (compiled production SFC styles)', () => {
  it('keeps all four wrappers on the shared 14/12 text roles and tokenized row spacing', () => {
    for (const { name, style } of rowStyles) {
      const row = unconditionalRule(style, '.setting-item', 'padding-block')
      expect(declaration(row, 'padding-block'), `${name} row block padding`).toBe('var(--spacing-lg)')
      expect(declaration(row, 'padding-inline'), `${name} row inline padding`).toBe('0')
      expect(declaration(row, 'min-width'), `${name} row shrink boundary`).toBe('0')

      const label = unconditionalRule(style, '.setting-label', 'gap')
      expect(declaration(label, 'min-width'), `${name} label shrink boundary`).toBe('0')
      expect(declaration(label, 'gap'), `${name} title-description gap`).toBe('var(--spacing-xs)')

      const control = unconditionalRule(style, '.setting-control', 'gap')
      expect(declaration(control, 'min-width'), `${name} control shrink boundary`).toBe('0')
      expect(declaration(control, 'gap'), `${name} row-control gap`).toBe('var(--spacing-sm)')

      const title = unconditionalRule(style, '.setting-title', 'font-size')
      const description = unconditionalRule(style, '.setting-desc', 'font-size')
      expect(resolveTokenChain(declaration(title, 'font-size')), `${name} title font size`)
        .toBe('0.875rem')
      expect(resolveTokenChain(declaration(title, 'font-weight')), `${name} title weight`)
        .toBe('600')
      expect(resolveTokenChain(declaration(title, 'line-height')), `${name} title line height`)
        .toBe('1.5')
      expect(resolveTokenChain(declaration(description, 'font-size')), `${name} description font size`)
        .toBe('0.75rem')
      expect(resolveTokenChain(declaration(description, 'font-weight')), `${name} description weight`)
        .toBe('400')
      expect(resolveTokenChain(declaration(description, 'line-height')), `${name} description line height`)
        .toBe('1.5')
      expectExplicitTransitions(style)
    }

    expect(tokenValue('--spacing-lg')).toBe('calc(16px * var(--density))')
    expect(tokenValue('--spacing-xs')).toBe('calc(4px * var(--density))')
    expect(tokenValue('--spacing-sm')).toBe('calc(8px * var(--density))')
    expect(tokenValue('--control-font-size')).toBe('var(--font-size-base)')
    expect(tokenValue('--control-line-height')).toBe('var(--line-height-base)')
    expect(resolveTokenChain(tokenValue('--control-action-font-weight'))).toBe('500')
  })

  it('keeps text, file, browse, and native color controls at shared token sizes', () => {
    for (const style of [inputStyle, filePickerStyle]) {
      const control = unconditionalRule(style, '.setting-input', 'font-size')
      expect(declaration(control, 'font-size')).toBe('var(--control-font-size)')
      expect(declaration(control, 'line-height')).toBe('var(--control-line-height)')
      expect(declaration(control, 'min-block-size')).toBe('var(--control-min-block-size)')
      expect(declaration(control, 'padding')).toBe(
        'var(--control-padding-block) var(--control-padding-inline)',
      )
      expect(declaration(control, 'box-sizing')).toBe('border-box')
      expect(declaration(control, 'min-width')).toBe('0')
      expect(declaration(control, 'max-width')).toBe('100%')
      expect(declaration(control, 'border')).toBe('1px solid var(--border-color-input)')
      expect(declaration(control, 'border-radius')).toBe('var(--radius-md)')
      expect(declaration(control, 'background')).toBe('var(--bg-input)')
      expect(declaration(control, 'color')).toBe('var(--text-primary)')
    }

    const fileGroup = unconditionalRule(filePickerStyle, '.file-input-group', 'gap')
    expect(declaration(fileGroup, 'min-width')).toBe('0')
    expect(declaration(fileGroup, 'max-width')).toBe('100%')
    expect(declaration(fileGroup, 'gap')).toBe('var(--spacing-sm)')
    const fileInput = unconditionalRule(filePickerStyle, '.file-input-group .setting-input', 'flex')
    expect(declaration(fileInput, 'flex')).toBe('1')
    expect(declaration(fileInput, 'min-width')).toBe('0')
    expect(declaration(fileInput, 'max-width')).toBe('100%')
    const readOnly = unconditionalRule(filePickerStyle, '.setting-input:read-only', 'background')
    expect(declaration(readOnly, 'cursor')).toBe('default')
    expect(declaration(readOnly, 'background')).toBe('var(--bg-tertiary)')

    const browse = unconditionalRule(browseButtonStyle, '.fun-button', 'height')
    expect(declaration(browse, 'height')).toBe('var(--button-height)')
    expect(declaration(browse, '--button-height')).toBe('36px')
    expect(declaration(browse, 'font-size')).toBe('var(--button-font-size)')
    expect(declaration(browse, 'line-height')).toBe('var(--control-line-height)')
    expect(declaration(browse, 'font-weight')).toBe('var(--control-action-font-weight)')
    expect(declaration(browse, 'transition-property')).toContain('background-color')
    expect(declaration(browse, 'transition-property')).toContain('transform')
    const browseHover = unconditionalRule(browseButtonStyle, '.fun-button--soft:hover:not(:disabled)', 'background')
    expect(declaration(browseHover, 'background')).toBe('color-mix(in srgb, var(--button-tint) 10%, transparent)')
    expect(reducedMotionTransitions(browseButtonStyle)).toEqual(['none'])

    const coarseTargets: string[] = []
    browseButtonStyle.root.walkAtRules('media', media => {
      if (media.params !== '(pointer: coarse)') return
      media.walkRules(rule => {
        if (!rule.selectors.some(selector => matchesScopedSelector(browseButtonStyle, selector, '.fun-button'))) return
        coarseTargets.push(declaration(rule, 'min-height'))
      })
    })
    expect(coarseTargets).toEqual(['44px'])

    for (const [style, selector] of [
      [generalStyle, '.grm-desktop-general-settings__rows .btn-browse'],
      [gameStyle, '.grm-desktop-game-settings-page .grm-desktop-game-settings-control .btn-browse'],
    ] as const) {
      expect(declaration(unconditionalRule(style, selector, 'min-height'), 'min-height')).toBe('44px')
      const typography = unconditionalRule(style, selector, 'font-size')
      expect(declaration(typography, 'font-size')).toBe('0.875rem')
      expect(declaration(typography, 'font-weight')).toBe('600')
      expect(declaration(typography, 'line-height')).toBe('1.5')
    }

    const color = unconditionalRule(colorPickerStyle, '.color-input', 'inline-size')
    expect(declaration(color, 'inline-size')).toBe('var(--control-min-block-size)')
    expect(declaration(color, 'block-size')).toBe('var(--control-min-block-size)')
    expect(declaration(color, 'box-sizing')).toBe('border-box')
    expect(declaration(color, 'border')).toBe('1px solid var(--border-color-input)')
    expect(declaration(color, 'border-radius')).toBe('var(--radius-md)')
    expect(declaration(color, 'background')).toBe('var(--bg-input)')

    const inputFocus = unconditionalRule(inputStyle, '.setting-input:focus-visible', 'outline')
    const fileInputFocus = unconditionalRule(
      filePickerStyle,
      '.setting-input:focus-visible',
      'outline',
    )
    const fileBrowseFocus = unconditionalRule(
      browseButtonStyle,
      '.fun-button:focus-visible',
      'outline',
    )
    expect(declaration(fileBrowseFocus, 'outline')).toBe('2px solid var(--color-primary)')
    expect(declaration(fileBrowseFocus, 'outline-offset')).toBe('2px')
    const colorFocus = unconditionalRule(colorPickerStyle, '.color-input:focus-visible', 'outline')
    for (const focus of [inputFocus, fileInputFocus, colorFocus]) {
      expect(declaration(focus, 'outline')).toBe('2px solid var(--color-primary)')
      expect(declaration(focus, 'outline-offset')).toBe('2px')
      expect(declaration(focus, 'border-color')).toBe('var(--color-primary)')
    }

    const ordinaryFocusBorders = [
      unconditionalRule(inputStyle, '.setting-input:focus', 'border-color'),
      unconditionalRule(filePickerStyle, '.setting-input:focus', 'border-color'),
      unconditionalRule(colorPickerStyle, '.color-input:focus', 'border-color'),
    ]
    for (const focus of ordinaryFocusBorders) {
      expect(declaration(focus, 'border-color')).toBe('var(--color-primary)')
    }

    expect(inputStyle.root.toString()).not.toContain('200px')
    expect(filePickerStyle.root.toString()).not.toContain('200px')
    expect(filePickerStyle.root.toString()).not.toContain('rgba(102, 192, 244')
    expect(colorPickerStyle.root.toString()).not.toContain('rgba(102, 192, 244')
    expect(sliderStyle.root.toString()).not.toContain('.fun-slider')
  })

  it('preserves the rem token chain at 100, 125, and 150 percent without asserting rendered geometry', () => {
    const inputControl = unconditionalRule(inputStyle, '.setting-input', 'font-size')
    const fileControl = unconditionalRule(filePickerStyle, '.setting-input', 'font-size')
    const browseControl = unconditionalRule(browseButtonStyle, '.fun-button', '--button-font-size')
    const colorControl = unconditionalRule(colorPickerStyle, '.color-input', 'inline-size')
    const expected = [
      { scale: 1, title: 14, description: 12, controlFont: 14, controlSize: 44 },
      { scale: 1.25, title: 17.5, description: 15, controlFont: 17.5, controlSize: 55 },
      { scale: 1.5, title: 21, description: 18, controlFont: 21, controlSize: 66 },
    ]

    expect(resolveTokenChain(tokenValue('--control-font-size'))).toBe('0.875rem')
    expect(resolveTokenChain(tokenValue('--control-line-height'))).toBe('1.5')
    expect(resolveTokenChain(tokenValue('--control-min-block-size'))).toBe('2.75rem')

    for (const size of expected) {
      for (const { style } of rowStyles) {
        const title = unconditionalRule(style, '.setting-title', 'font-size')
        const description = unconditionalRule(style, '.setting-desc', 'font-size')
        expect(remAtScale(resolveTokenChain(declaration(title, 'font-size')), size.scale)).toBe(size.title)
        expect(remAtScale(resolveTokenChain(declaration(description, 'font-size')), size.scale)).toBe(size.description)
      }
      for (const control of [inputControl, fileControl]) {
        expect(remAtScale(resolveTokenChain(declaration(control, 'font-size')), size.scale)).toBe(size.controlFont)
      }
      expect(remAtScale(resolveTokenChain(declaration(browseControl, '--button-font-size')), size.scale)).toBe(size.controlFont)
      expect(remAtScale(resolveTokenChain(declaration(colorControl, 'inline-size')), size.scale)).toBe(size.controlSize)
    }
  })
})

type SettingControlCase = {
  name: string
  component: Component
  inputSelector: string
  props: Record<string, unknown>
  globalComponents?: Record<string, Component>
}

type OwnedMount = { wrapper: VueWrapper; root: HTMLDivElement }
type FolderResult = { success: true; path: string } | null

const settingControlCases: SettingControlCase[] = [
  {
    name: 'SettingInput',
    component: SettingInput,
    inputSelector: 'input.setting-input',
    props: {
      title: 'Text setting',
      description: 'Text description',
      modelValue: 'initial text',
      type: 'text',
      placeholder: 'Enter text',
      readonly: false,
      inputStyle: { width: '13rem' },
    },
  },
  {
    name: 'SettingFilePicker',
    component: SettingFilePicker,
    inputSelector: 'input.setting-input',
    props: {
      title: 'Folder setting',
      description: 'Folder description',
      modelValue: 'C:/synthetic/original',
      placeholder: 'Choose a folder',
      browseButtonText: 'Browse fixture',
      pickerType: 'directory',
    },
  },
  {
    name: 'SettingColorPicker',
    component: SettingColorPicker,
    inputSelector: 'input.color-input',
    props: {
      title: 'Color setting',
      description: 'Color description',
      modelValue: '#112233',
    },
  },
  {
    name: 'SettingSlider',
    component: SettingSlider,
    inputSelector: 'input[type="range"]',
    props: {
      title: 'Slider setting',
      description: 'Slider description',
      modelValue: 10,
      min: 5,
      max: 35,
      step: 5,
      unit: 'min',
      format: (value: number) => `fixture ${value}`,
    },
    globalComponents: { FunSlider },
  },
]

const ownedMounts: OwnedMount[] = []
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let electronApiDescriptorCaptured = false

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

function mountSettingCase(testCase: SettingControlCase): OwnedMount {
  return mountOwned(testCase.component, testCase.props, testCase.globalComponents)
}

function installFolderSelectionFixture(results: FolderResult[]): ReturnType<typeof vi.fn> {
  if (electronApiDescriptorCaptured) throw new Error('electronAPI fixture is already installed')
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  electronApiDescriptorCaptured = true
  const selectFolder = vi.fn(async () => results.shift() ?? null)
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: { selectFolder },
  })
  return selectFolder
}

function restoreElectronApiFixture(): void {
  if (!electronApiDescriptorCaptured) return
  try {
    if (originalElectronApiDescriptor) {
      Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
  } finally {
    originalElectronApiDescriptor = undefined
    electronApiDescriptorCaptured = false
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
    restoreElectronApiFixture()
  } catch (error) {
    if (!cleanupFailed) cleanupError = error
    cleanupFailed = true
  }
  if (cleanupFailed) throw cleanupError
})

describe('settings row control wrappers keep their native behavior', () => {
  it('keeps each connected label associated with a unique native control when all four are mounted', () => {
    const mounted = settingControlCases.map(mountSettingCase)
    const pairs = settingControlCases.map((testCase, index) => {
      const current = mounted[index]!
      return {
        label: current.wrapper.get('label.setting-label').element as HTMLLabelElement,
        input: current.wrapper.get(testCase.inputSelector).element as HTMLInputElement,
      }
    })
    const ids = pairs.map(pair => pair.input.id)

    expect(ids.every(id => id.length > 0)).toBe(true)
    expect(new Set(ids).size).toBe(settingControlCases.length)
    for (const { label, input } of pairs) {
      expect(label.isConnected).toBe(true)
      expect(input.isConnected).toBe(true)
      expect(label.control).toBe(input)
      expect(label.htmlFor).toBe(input.id)
    }
  })

  it('preserves text input overrides, readonly updates, string input values, and the original blur event', async () => {
    const testCase = settingControlCases[0]!
    const mounted = mountSettingCase(testCase)
    const input = mounted.wrapper.get(testCase.inputSelector).element as HTMLInputElement
    expect(input.style.width).toBe('13rem')
    expect(input.value).toBe('initial text')

    input.value = 'typed text'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    const blurEvent = new Event('blur')
    input.dispatchEvent(blurEvent)
    expect(mounted.wrapper.emitted('update:modelValue')).toEqual([['typed text']])
    expect(mounted.wrapper.emitted('blur')).toEqual([[blurEvent]])

    await mounted.wrapper.setProps({ modelValue: 'controlled text', readonly: true })
    expect(input.value).toBe('controlled text')
    expect(input.readOnly).toBe(true)
    expect(input.style.width).toBe('13rem')
  })

  it('keeps file paths readonly and uses only the controlled browse fixture, with cancel producing no extra updates', async () => {
    const selectFolder = installFolderSelectionFixture([
      { success: true, path: 'C:/synthetic/selected-folder' },
      null,
    ])
    const testCase = settingControlCases[1]!
    const mounted = mountSettingCase(testCase)
    const input = mounted.wrapper.get(testCase.inputSelector).element as HTMLInputElement
    const browse = mounted.wrapper.get<HTMLButtonElement>('button.btn-browse')

    expect(input.readOnly).toBe(true)
    expect(input.value).toBe('C:/synthetic/original')
    const sharedBrowse = mounted.wrapper.getComponent(AppButton)
    expect(sharedBrowse.element).toBe(browse.element)
    expect(sharedBrowse.props('type')).toBe('secondary')
    expect(sharedBrowse.props('size')).toBe('md')
    expect(browse.classes()).toContain('fun-button--soft')
    expect(browse.element.type).toBe('button')
    expect(browse.element.disabled).toBe(false)
    await browse.trigger('click')
    await flushPromises()
    expect(selectFolder).toHaveBeenCalledTimes(1)
    expect(mounted.wrapper.emitted('update:modelValue')).toEqual([
      ['C:/synthetic/selected-folder'],
    ])
    expect(mounted.wrapper.emitted('browse')).toEqual([[
      { type: 'directory', path: 'C:/synthetic/selected-folder' },
    ]])

    await browse.trigger('click')
    await flushPromises()
    expect(selectFolder).toHaveBeenCalledTimes(2)
    expect(mounted.wrapper.emitted('update:modelValue')).toHaveLength(1)
    expect(mounted.wrapper.emitted('browse')).toHaveLength(1)
  })

  it('keeps native color input values and string update events', () => {
    const testCase = settingControlCases[2]!
    const mounted = mountSettingCase(testCase)
    const input = mounted.wrapper.get(testCase.inputSelector).element as HTMLInputElement
    expect(input.type).toBe('color')
    expect(input.value).toBe('#112233')

    input.value = '#a1b2c3'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    expect(mounted.wrapper.emitted('update:modelValue')).toEqual([['#a1b2c3']])
  })

  it('preserves native slider range, formatting, unit, and numeric update events', () => {
    const testCase = settingControlCases[3]!
    const mounted = mountSettingCase(testCase)
    const input = mounted.wrapper.get(testCase.inputSelector).element as HTMLInputElement

    expect(input.min).toBe('5')
    expect(input.max).toBe('35')
    expect(input.step).toBe('5')
    expect(mounted.wrapper.get('.fun-slider__value').text()).toBe('fixture 10')
    expect(mounted.wrapper.findComponent(FunSlider).props('unit')).toBe('min')
    expect(mounted.wrapper.findComponent(FunSlider).props('format')).toBe(testCase.props.format)

    input.value = '20'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    expect(mounted.wrapper.emitted('update:modelValue')).toEqual([[20]])
  })
})
