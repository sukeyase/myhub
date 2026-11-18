import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as postcss from 'postcss'
import FunTag from '../../fun-ui/basic/Tag/FunTag.vue'

const srcRoot = resolve(process.cwd(), 'src')
const funTagPath = resolve(srcRoot, 'components/common/AppTag.vue')
const mainScssPath = resolve(srcRoot, 'main.scss')

const colorStyleSources = [
  {
    importLine: "@import './styles/base/variables.css';",
    path: resolve(srcRoot, 'styles/base/variables.css'),
  },
  {
    importLine: "@import './styles/base/tokens.css';",
    path: resolve(srcRoot, 'styles/base/tokens.css'),
  },
  {
    importLine: "@import './styles/themes/dark.css';",
    path: resolve(srcRoot, 'styles/themes/dark.css'),
  },
  {
    importLine: "@import './styles/themes/legacy.css';",
    path: resolve(srcRoot, 'styles/themes/legacy.css'),
  },
  {
    importLine: "@import './styles/themes/custom.css';",
    path: resolve(srcRoot, 'styles/themes/custom.css'),
  },
  {
    importLine: "@import './styles/themes/abd.css';",
    path: resolve(srcRoot, 'styles/themes/abd.css'),
  },
].map(source => {
  const css = readFileSync(source.path, 'utf8')
  return {
    ...source,
    root: postcss.parse(css, { from: source.path }),
  }
})

const mainScssSource = readFileSync(mainScssPath, 'utf8')
const funTagSource = readFileSync(funTagPath, 'utf8')
const parsedFunTag = parse(funTagSource, { filename: funTagPath })
if (parsedFunTag.errors.length > 0) throw parsedFunTag.errors[0]

const funTagStyle = parsedFunTag.descriptor.styles.find(style => style.scoped)
if (!funTagStyle) throw new Error('FunTag scoped style block is missing')
if (funTagStyle.lang !== 'scss') {
  throw new Error(`FunTag scoped style must use SCSS; received ${String(funTagStyle.lang)}`)
}

const funTagScopeId = (FunTag as unknown as { __scopeId?: string }).__scopeId
if (!funTagScopeId) throw new Error('Vite did not attach the FunTag scope id')

const compiledFunTagStyle = compileStyle({
  filename: funTagPath,
  id: funTagScopeId,
  source: funTagStyle.content,
  scoped: true,
  preprocessLang: funTagStyle.lang,
})
if (compiledFunTagStyle.errors.length > 0) throw compiledFunTagStyle.errors[0]

const compiledFunTagRoot = postcss.parse(compiledFunTagStyle.code, { from: funTagPath })

type Theme = 'a' | 'b' | 'd'
type Rgb = readonly [number, number, number]
type ContrastState = 'default text' | 'hover text' | 'default close glyph' | 'hover close glyph'

const themes: Theme[] = ['a', 'b', 'd']
const contrastStates: ContrastState[] = [
  'default text',
  'hover text',
  'default close glyph',
  'hover close glyph',
]
const ownedHosts: HTMLDivElement[] = []
const ownedWrappers: Array<{ unmount: () => void }> = []

function mountTag(
  props: { text?: string; closable?: boolean } = {},
  slots: Record<string, string> = {},
) {
  const host = document.createElement('div')
  host.dataset.funTagThemeReadabilityHost = 'true'
  ownedHosts.push(host)
  document.body.append(host)

  const wrapper = mount(FunTag, { attachTo: host, props, slots })
  ownedWrappers.push(wrapper)
  return { host, wrapper }
}

function cleanupOwnedFixture(): void {
  let firstError: unknown
  let hasError = false
  const attempt = (action: () => void): void => {
    try {
      action()
    } catch (error) {
      if (!hasError) {
        firstError = error
        hasError = true
      }
    }
  }

  for (const wrapper of [...ownedWrappers].reverse()) attempt(() => wrapper.unmount())
  for (const host of [...ownedHosts].reverse()) attempt(() => host.remove())

  ownedWrappers.length = 0
  ownedHosts.length = 0

  if (hasError) throw firstError
}

function expectProductionImportOrder(): void {
  const positions = colorStyleSources.map(source => mainScssSource.indexOf(source.importLine))
  expect(positions.every(position => position >= 0), 'all active token/theme imports must exist in main.scss').toBe(true)
  expect(
    positions.every((position, index) => index === 0 || positions[index - 1]! < position),
    'theme token sources must be inspected in their production import order',
  ).toBe(true)
}

function themeVariables(theme: Theme): Map<string, string> {
  const themeSelector = `[data-theme="${theme}"]`
  const values = new Map<string, { value: string; important: boolean }>()

  for (const source of colorStyleSources) {
    source.root.walkRules(rule => {
      const selectors = rule.selectors.map(selector => selector.trim())
      if (!selectors.includes(':root') && !selectors.includes(themeSelector)) return

      rule.walkDecls(declaration => {
        if (!declaration.prop.startsWith('--')) return
        const previous = values.get(declaration.prop)
        if (previous?.important && !declaration.important) return
        values.set(declaration.prop, {
          value: declaration.value,
          important: declaration.important,
        })
      })
    })
  }

  const resolved = new Map<string, string>()
  for (const [name, declaration] of values) resolved.set(name, declaration.value)
  return resolved
}

function scopedRule(className: string, pseudo = ''): postcss.Rule {
  const selector = `.${className}[${funTagScopeId}]${pseudo}`
  const matches: postcss.Rule[] = []
  compiledFunTagRoot.walkRules(rule => {
    if (rule.selectors.includes(selector)) matches.push(rule)
  })
  expect(matches, `compiled FunTag selector ${selector}`).toHaveLength(1)
  return matches[0]!
}

function optionalDeclaration(rule: postcss.Rule | undefined, property: string): string | undefined {
  const values: string[] = []
  rule?.walkDecls(property, declaration => {
    values.push(declaration.value)
  })
  expect(values.length, `${rule?.selector ?? 'missing selector'} ${property} must be unique when present`)
    .toBeLessThanOrEqual(1)
  return values[0]
}

function requiredDeclaration(rule: postcss.Rule, property: string): string {
  const value = optionalDeclaration(rule, property)
  expect(value, `${rule.selector} must provide ${property}`).toBeDefined()
  return value!
}

function optionalPaintExpression(rule: postcss.Rule | undefined): string | undefined {
  const declarations: postcss.Declaration[] = []
  rule?.walkDecls(declaration => {
    if (declaration.prop === 'background' || declaration.prop === 'background-color') {
      declarations.push(declaration)
    }
  })
  expect(declarations.length, `${rule?.selector ?? 'missing selector'} background declarations must be unique`).toBeLessThanOrEqual(2)
  return declarations[declarations.length - 1]?.value
}

function paintExpression(rule: postcss.Rule): string {
  const value = optionalPaintExpression(rule)
  expect(value, `${rule.selector} must define a background color`).toBeDefined()
  return value!
}

function parseRgb(value: string, context: string): Rgb {
  const normalized = value.trim().toLowerCase()
  if (normalized === 'white') return [255, 255, 255]

  const hex = normalized.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (hex) {
    const digits = hex[1]!.length === 3
      ? [...hex[1]!].map(channel => channel + channel).join('')
      : hex[1]!
    return [
      Number.parseInt(digits.slice(0, 2), 16),
      Number.parseInt(digits.slice(2, 4), 16),
      Number.parseInt(digits.slice(4, 6), 16),
    ]
  }

  const rgb = normalized.match(/^rgba?\(([^()]*)\)$/)
  if (rgb) {
    const channels = rgb[1]!.split(',').map(channel => channel.trim())
    if (channels.length !== 3 && channels.length !== 4) {
      throw new Error(`${context}: unsupported rgb() channel count in ${value}`)
    }
    if (channels.length === 4 && Number(channels[3]) !== 1) {
      throw new Error(`${context}: translucent colors are unsupported for this contrast calculation: ${value}`)
    }

    const parsed = channels.slice(0, 3).map(channel => {
      const percent = channel.match(/^(\d+(?:\.\d+)?)%$/)
      const numeric = percent ? Number(percent[1]) * 2.55 : Number(channel)
      if (!Number.isFinite(numeric) || numeric < 0 || numeric > 255) {
        throw new Error(`${context}: unsupported rgb() channel in ${value}`)
      }
      return numeric
    })
    return [parsed[0]!, parsed[1]!, parsed[2]!]
  }

  throw new Error(`${context}: unsupported color value ${value}`)
}

function resolveColor(
  expression: string,
  variables: Map<string, string>,
  context: string,
  inherited?: Rgb,
  seen = new Set<string>(),
): Rgb {
  const value = expression.trim()
  if (value === 'inherit') {
    if (!inherited) throw new Error(`${context}: inherit has no resolved parent color`)
    return inherited
  }

  const variable = value.match(/^var\(\s*(--[a-z0-9_-]+)\s*\)$/i)
  if (variable) {
    const name = variable[1]!
    if (seen.has(name)) throw new Error(`${context}: cyclic CSS variable ${name}`)
    const tokenValue = variables.get(name)
    if (tokenValue === undefined) throw new Error(`${context}: missing CSS variable ${name}`)
    const nextSeen = new Set(seen)
    nextSeen.add(name)
    return resolveColor(tokenValue, variables, `${context} -> ${name}`, inherited, nextSeen)
  }

  return parseRgb(value, context)
}

function backgroundOver(
  expression: string | undefined,
  backdrop: Rgb,
  variables: Map<string, string>,
  context: string,
): Rgb {
  if (expression === undefined || ['none', 'transparent'].includes(expression.trim().toLowerCase())) return backdrop

  const rgba = expression.trim().match(/^rgba\(\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*(0|1|0?\.\d+)\s*\)$/i)
  if (!rgba) return resolveColor(expression, variables, context)

  const alpha = Number(rgba[4])
  const overlay = parseRgb(`rgb(${rgba[1]}, ${rgba[2]}, ${rgba[3]})`, context)
  return [
    overlay[0] * alpha + backdrop[0] * (1 - alpha),
    overlay[1] * alpha + backdrop[1] * (1 - alpha),
    overlay[2] * alpha + backdrop[2] * (1 - alpha),
  ]
}

function inheritedColor(expression: string | undefined, parent: Rgb, variables: Map<string, string>, context: string): Rgb {
  if (expression === undefined || expression.trim() === 'inherit') return parent
  return resolveColor(expression, variables, context, parent)
}

function relativeLuminance([red, green, blue]: Rgb): number {
  const linear = (channel: number): number => {
    const sRGB = channel / 255
    return sRGB <= 0.04045 ? sRGB / 12.92 : ((sRGB + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
}

function contrastRatio(foreground: Rgb, background: Rgb): number {
  const luminances = [relativeLuminance(foreground), relativeLuminance(background)].sort((left, right) => right - left)
  return (luminances[0]! + 0.05) / (luminances[1]! + 0.05)
}

function assertReadable(theme: Theme, state: ContrastState, ratio: number): void {
  expect(Number.isFinite(ratio), `${theme.toUpperCase()} ${state} contrast ratio must be finite`).toBe(true)
  expect(ratio, `${theme.toUpperCase()} ${state} contrast ratio`).toBeGreaterThanOrEqual(4.5)
}

function contrastRatios(theme: Theme): Record<ContrastState, number> {
  const variables = themeVariables(theme)
  const tagDefaultRule = scopedRule('fun-tag')
  const tagHoverRule = scopedRule('fun-tag', ':hover')
  const textRule = scopedRule('fun-tag__text')
  const closeRule = scopedRule('fun-tag__close')
  const closeHoverRule = scopedRule('fun-tag__close', ':hover')

  const defaultBackground = resolveColor(
    paintExpression(tagDefaultRule), variables, `${theme} default tag background`,
  )
  const hoverBackground = resolveColor(
    paintExpression(tagHoverRule), variables, `${theme} hover tag background`,
  )
  const defaultTagColor = resolveColor(
    requiredDeclaration(tagDefaultRule, 'color'), variables, `${theme} default tag foreground`,
  )
  const hoverTagColor = inheritedColor(
    optionalDeclaration(tagHoverRule, 'color'), defaultTagColor, variables, `${theme} hover tag foreground`,
  )
  const defaultTextColor = inheritedColor(
    optionalDeclaration(textRule, 'color'), defaultTagColor, variables, `${theme} default text foreground`,
  )
  const hoverTextColor = inheritedColor(
    optionalDeclaration(textRule, 'color'), hoverTagColor, variables, `${theme} hover text foreground`,
  )
  const defaultCloseColor = resolveColor(
    requiredDeclaration(closeRule, 'color'), variables, `${theme} default close foreground`, defaultTagColor,
  )
  const defaultCloseBackground = backgroundOver(
    optionalPaintExpression(closeRule), defaultBackground, variables, `${theme} default close background`,
  )
  const hoverCloseColor = inheritedColor(
    optionalDeclaration(closeHoverRule, 'color') ?? optionalDeclaration(closeRule, 'color'),
    hoverTagColor,
    variables,
    `${theme} hover close foreground`,
  )
  const hoverCloseBackground = backgroundOver(
    optionalPaintExpression(closeHoverRule) ?? optionalPaintExpression(closeRule),
    hoverBackground,
    variables,
    `${theme} hover close background`,
  )

  return {
    'default text': contrastRatio(defaultTextColor, defaultBackground),
    'hover text': contrastRatio(hoverTextColor, hoverBackground),
    'default close glyph': contrastRatio(defaultCloseColor, defaultCloseBackground),
    'hover close glyph': contrastRatio(hoverCloseColor, hoverCloseBackground),
  }
}

afterEach(() => {
  cleanupOwnedFixture()
})

describe('FunTag A/B/D text and close-symbol readability', () => {
  it('follows the production main.scss token and theme import order', () => {
    expectProductionImportOrder()
  })

  for (const theme of themes) {
    for (const state of contrastStates) {
      it(`${theme.toUpperCase()} ${state} has at least 4.5:1 contrast`, () => {
        assertReadable(theme, state, contrastRatios(theme)[state])
      })
    }
  }

  it('renders the text prop as fallback and lets the public default slot provide the label', () => {
    const fallback = mountTag({ text: '属性标签' })
    expect(fallback.wrapper.find('.fun-tag__text').text()).toBe('属性标签')

    const slotted = mountTag({ text: '属性标签' }, { default: '插槽标签' })
    expect(slotted.wrapper.find('.fun-tag__text').text()).toBe('插槽标签')
  })

  it('omits the close button when closable is false', () => {
    const { wrapper } = mountTag({ text: '不可关闭', closable: false })
    expect(wrapper.find('.fun-tag__close').exists()).toBe(false)
  })

  it('emits close once and stops the click from bubbling when closable is true', async () => {
    const { host, wrapper } = mountTag({ text: '可关闭', closable: true })
    let bubbledClicks = 0
    host.addEventListener('click', () => { bubbledClicks += 1 })

    const closeButton = wrapper.find('.fun-tag__close')
    expect(closeButton.exists()).toBe(true)
    await closeButton.trigger('click')

    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(bubbledClicks).toBe(0)
  })
})
