import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as postcss from 'postcss'
import { compileStyle, parse as parseVueSfc } from '@vue/compiler-sfc'
import { compile as compileSass } from 'sass'
import FunButton from '../fun-ui/basic/Button/FunButton.vue'
import FunEmptyState from '../fun-ui/data-display/EmptyState/FunEmptyState.vue'
import FunConfirmDialog from '../fun-ui/feedback/ConfirmDialog/FunConfirmDialog.vue'
import FunPagination from '../fun-ui/navigation/Pagination/FunPagination.vue'

function readStyle(...parts: string[]) {
  const file = path.resolve(process.cwd(), 'src', 'styles', ...parts)
  return postcss.parse(fs.readFileSync(file, 'utf-8'), { from: file })
}

const abdCss = readStyle('themes', 'abd.css')
const legacyCss = readStyle('themes', 'legacy.css')
const variablesCss = readStyle('base', 'variables.css')
const tokensCss = readStyle('base', 'tokens.css')
const surfaceMaterialPath = path.resolve(process.cwd(), 'src', 'styles', 'components', 'surface-material.scss')
const surfaceMaterialCss = postcss.parse(compileSass(surfaceMaterialPath, { style: 'expanded' }).css, { from: surfaceMaterialPath })

function selectors(root: postcss.Root): string[] {
  const result: string[] = []
  root.walkRules(rule => {
    result.push(...rule.selectors.map(selector => selector.trim()))
  })
  return result
}

function themeValue(root: postcss.Root, theme: string, property: string): string | undefined {
  const selector = `[data-theme="${theme}"]`
  let value: string | undefined
  root.walkRules(rule => {
    if (!rule.selectors.some(candidate => candidate.trim() === selector)) return
    rule.walkDecls(property, declaration => { value = declaration.value })
  })
  return value
}

function ruleFor(root: postcss.Root, selector: string): postcss.Rule | undefined {
  let found: postcss.Rule | undefined
  root.walkRules(rule => {
    if (rule.selector === selector || rule.selectors.includes(selector)) found = rule
  })
  return found
}

function declarationValue(rule: postcss.Rule | undefined, property: string): string | undefined {
  let value: string | undefined
  rule?.walkDecls(property, declaration => { value = declaration.value })
  return value
}

function findRule(root: postcss.Root, predicate: (selector: string) => boolean): postcss.Rule | undefined {
  let found: postcss.Rule | undefined
  root.walkRules(rule => {
    if (!found && rule.selectors.some(selector => predicate(selector.trim()))) found = rule
  })
  return found
}

describe('主题表面和阴影层级（真实 CSS AST）', () => {
  it('旧产品主题 light 的 CSS 选择器已从两个源文件移除', () => {
    expect(selectors(legacyCss)).not.toContain('[data-theme="light"]')
    expect(selectors(variablesCss)).not.toContain('[data-theme="light"]')
  })

  it('A/B/D 用不同的画布材质，不只是共享玻璃规则', () => {
    const materials = ['a', 'b', 'd'].map(theme => themeValue(abdCss, theme, '--theme-canvas-material'))
    expect(materials.every(Boolean)).toBe(true)
    expect(new Set(materials).size).toBe(3)
    expect(themeValue(abdCss, 'a', '--theme-content-blur')).toBe('0.3rem')
    expect(themeValue(abdCss, 'b', '--theme-content-blur')).toBe('0.12rem')
    expect(themeValue(abdCss, 'd', '--theme-content-blur')).toBe('0.28rem')
  })

  it('材质令牌实际覆盖现有侧栏和内容表面', () => {
    const surfaceRules: postcss.Rule[] = []
    abdCss.walkRules(rule => {
      if (rule.selectors.some(selector => selector.includes('.sidebar') || selector.includes('.page-content') || selector.includes('.content-body'))) {
        surfaceRules.push(rule)
      }
    })
    expect(surfaceRules.some(rule => rule.nodes?.some(node =>
      node.type === 'decl' && node.prop === 'background-image' && node.value.includes('--theme-sidebar-material'),
    ))).toBe(true)
    expect(surfaceRules.some(rule => rule.nodes?.some(node =>
      node.type === 'decl' && node.prop === 'background-image' && node.value.includes('--theme-canvas-material'),
    ))).toBe(true)
  })

  it('A/B/D 的 normal 阴影有各自轻量且不同的主题默认', () => {
    const shadows = ['a', 'b', 'd'].map(theme =>
      ['--shadow-xs', '--shadow-sm', '--shadow-md', '--shadow-lg']
        .map(property => themeValue(abdCss, theme, property) ?? '')
        .join('|'),
    )
    expect(shadows.every(shadow => !shadow.includes('||'))).toBe(true)
    expect(new Set(shadows).size).toBe(3)
  })

  it('六个 legacy 主题各有一层低对比互补材质', () => {
    const themes = ['dark', 'ukiyoe', 'chinese', 'forest', 'ocean', 'cream']
    const materials = themes.map(theme => themeValue(legacyCss, theme, '--theme-canvas-material'))
    expect(materials.every(Boolean)).toBe(true)
    expect(new Set(materials).size).toBe(themes.length)
    const legacySurfaceRules: postcss.Rule[] = []
    legacyCss.walkRules(rule => {
      if (rule.selectors.some(selector => selector.includes('.page-content') || selector.includes('.content-body'))) {
        legacySurfaceRules.push(rule)
      }
    })
    expect(legacySurfaceRules.some(rule => rule.nodes?.some(node =>
      node.type === 'decl' && node.prop === 'background-image' && node.value.includes('--theme-canvas-material'),
    ))).toBe(true)
  })

  it('normal 默认阴影覆盖 A/B/D 和六个保留主题', () => {
    const themes = [
      { css: abdCss, name: 'a' }, { css: abdCss, name: 'b' }, { css: abdCss, name: 'd' },
      ...['dark', 'ukiyoe', 'chinese', 'forest', 'ocean', 'cream'].map(name => ({ css: legacyCss, name })),
    ]
    const signatures = themes.map(({ css, name }) =>
      ['--shadow-xs', '--shadow-sm', '--shadow-md', '--shadow-lg']
        .map(property => themeValue(css, name, property) ?? '')
        .join('|'),
    )
    expect(signatures.every(signature => signature.split('|').every(Boolean))).toBe(true)
    expect(new Set(signatures).size).toBe(themes.length)
  })

  it('flat/soft 强度规则比主题默认更具体，flat 也压住旧阴影色变量', () => {
    const flatRule = ruleFor(tokensCss, ':root[data-shadow="flat"]')
    const softRule = ruleFor(tokensCss, ':root[data-shadow="soft"]')
    expect(flatRule).toBeDefined()
    expect(softRule).toBeDefined()
    for (const property of ['--shadow-xs', '--shadow-sm', '--shadow-md', '--shadow-lg']) {
      expect(flatRule?.nodes?.some(node => node.type === 'decl' && node.prop === property && node.value === 'none')).toBe(true)
      expect(softRule?.nodes?.some(node => node.type === 'decl' && node.prop === property && node.value !== 'none')).toBe(true)
    }
    expect(declarationValue(softRule, '--shadow-xs')).toContain('0 1px 3px')
    expect(declarationValue(softRule, '--shadow-sm')).toContain('0 3px 9px')
    expect(declarationValue(softRule, '--shadow-md')).toContain('0 8px 22px')
    expect(declarationValue(softRule, '--shadow-lg')).toContain('0 20px 52px')
    for (const property of ['--shadow-light', '--shadow-medium', '--shadow-dark']) {
      expect(flatRule?.nodes?.some(node => node.type === 'decl' && node.prop === property && node.value === 'transparent')).toBe(true)
    }
    const flatDescendants = ruleFor(tokensCss, ':root[data-shadow="flat"] :not(:focus-visible)')
    expect(flatDescendants?.nodes?.some(node =>
      node.type === 'decl' && node.prop === 'box-shadow' && node.value === 'none' && node.important,
    )).toBe(true)
    const softPlayer = ruleFor(tokensCss, ':root[data-shadow="soft"] .global-audio-player')
    expect(softPlayer?.nodes?.some(node =>
      node.type === 'decl' && node.prop === 'box-shadow' && node.value === 'var(--shadow-sm)',
    )).toBe(true)
    const shadowRuleOrder = selectors(tokensCss)
    expect(shadowRuleOrder.indexOf(':root[data-shadow="soft"] .global-audio-player')).toBeGreaterThan(
      shadowRuleOrder.indexOf(':root[data-theme] .global-audio-player'),
    )
  })

  it('A/B/D 装饰仍只用不可交互的现有背景层', () => {
    const decorativeRules: postcss.Rule[] = []
    abdCss.walkRules(rule => {
      const ownsBackdrop = rule.nodes?.some(node =>
        node.type === 'decl' && ['background', 'background-image'].includes(node.prop),
      )
      if (ownsBackdrop && rule.selectors.some(selector => /#app::(?:before|after)$/.test(selector.trim()))) {
        decorativeRules.push(rule)
      }
    })
    expect(decorativeRules.length).toBeGreaterThan(0)
    expect(decorativeRules.every(rule => rule.nodes?.some(node =>
      node.type === 'decl' && node.prop === 'pointer-events' && node.value === 'none',
    ))).toBe(true)
  })
})

describe('B light/dark 阅读模块材质（真实 CSS AST）', () => {
  it('只给B/light切换奶油纸、输入和辅助文字令牌', () => {
    const light = ruleFor(abdCss, ':root[data-theme="b"][data-color-scheme="light"]')
    expect(declarationValue(light, '--bg-card')).toBe('#f4eee3')
    expect(declarationValue(light, '--bg-input')).toBe('#e7e0d4')
    expect(declarationValue(light, '--bg-input-hover')).toBe('#e1dacd')
    expect(declarationValue(light, '--bg-popover')).toBe('#f6f0e5')
    expect(declarationValue(light, '--text-secondary')).toBe('#51594b')
    expect(declarationValue(light, '--text-tertiary')).toBe('#51594b')
    expect(declarationValue(light, '--text-primary')).toBeUndefined()
    expect(declarationValue(light, '--color-primary')).toBeUndefined()

    const dark = ruleFor(abdCss, '[data-theme="b"][data-color-scheme="dark"]')
    expect(declarationValue(dark, '--bg-card')).toBe('#30372c')
    expect(declarationValue(dark, '--bg-popover')).toBe('#3d4537')
    expect(declarationValue(dark, '--text-secondary')).toBe('#c4ccba')
    expect(ruleFor(abdCss, ':root[data-theme="a"][data-color-scheme="light"]')).toBeUndefined()
    expect(ruleFor(abdCss, ':root[data-theme="d"][data-color-scheme="light"]')).toBeUndefined()
  })

  it('B/light和B/dark模块使用实色回退及各自玻璃比例，内层不叠加材质', () => {
    const solidLight = ruleFor(
      surfaceMaterialCss,
      ':root[data-theme=b][data-color-scheme=light] [data-reading-surface=module]',
    )
    const solidDark = ruleFor(
      surfaceMaterialCss,
      ':root[data-theme=b][data-color-scheme=dark] [data-reading-surface=module]',
    )
    for (const solidModule of [solidLight, solidDark]) {
      expect(declarationValue(solidModule, 'background')).toBe('var(--bg-card)')
      expect(declarationValue(solidModule, 'border')).toBe('1px solid var(--border-color)')
      expect(declarationValue(solidModule, 'box-shadow')).toBe('none')
      expect(declarationValue(solidModule, 'backdrop-filter')).toBe('none')
      expect(solidModule?.parent?.type).toBe('root')
      expect(solidModule?.selectors.every(selector => selector.includes('[data-theme=b]') &&
        selector.includes('[data-color-scheme=') && selector.includes('[data-reading-surface=module]'))).toBe(true)
    }

    const frostedLight = ruleFor(
      surfaceMaterialCss,
      ':root[data-surface-material=frosted][data-theme=b][data-color-scheme=light] [data-reading-surface=module]',
    )
    const frostedDark = ruleFor(
      surfaceMaterialCss,
      ':root[data-surface-material=frosted][data-theme=b][data-color-scheme=dark] [data-reading-surface=module]',
    )
    for (const frostedModule of [frostedLight, frostedDark]) {
      expect(declarationValue(frostedModule, 'background')).toBe('var(--surface-sheet-background)')
      expect(declarationValue(frostedModule, 'backdrop-filter')).toBe('var(--surface-sheet-filter)')
      expect(declarationValue(frostedModule, '-webkit-backdrop-filter')).toBe('var(--surface-sheet-filter)')
      expect(declarationValue(frostedModule, 'box-shadow')).toBe('var(--surface-sheet-shadow)')
    }

    const nestedCards = findRule(surfaceMaterialCss, selector =>
      selector.includes('[data-reading-surface=module]') &&
      selector.includes('.media-card[data-type]') && selector.includes('.home-resource-card'),
    )
    expect(nestedCards?.selectors.some(selector => selector.includes('[data-theme=b][data-color-scheme=light]'))).toBe(true)
    expect(nestedCards?.selectors.some(selector => selector.includes('[data-theme=b][data-color-scheme=dark]'))).toBe(true)
    expect(declarationValue(nestedCards, 'background')).toBe('transparent')
    expect(declarationValue(nestedCards, 'backdrop-filter')).toBe('none')
    expect(declarationValue(nestedCards, '-webkit-backdrop-filter')).toBe('none')

    const resultRows = findRule(surfaceMaterialCss, selector =>
      selector.includes('[data-reading-surface=module] .result-item') &&
      !selector.includes(':hover'),
    )
    expect(resultRows?.selectors.some(selector => selector.includes('[data-theme=b][data-color-scheme=light]'))).toBe(true)
    expect(resultRows?.selectors.some(selector => selector.includes('[data-theme=b][data-color-scheme=dark]'))).toBe(true)
    expect(declarationValue(resultRows, 'background')).toBe('transparent')
    expect(declarationValue(resultRows, 'border-bottom-color')).toBe('var(--border-color)')
    expect(declarationValue(resultRows, 'box-shadow')).toBe('none')
    const resultRowHover = findRule(surfaceMaterialCss, selector =>
      selector.includes('[data-reading-surface=module] .result-item:hover'),
    )
    expect(resultRowHover?.selectors.some(selector => selector.includes('[data-theme=b][data-color-scheme=light]'))).toBe(true)
    expect(resultRowHover?.selectors.some(selector => selector.includes('[data-theme=b][data-color-scheme=dark]'))).toBe(true)
    expect(declarationValue(resultRowHover, 'background')).toBe('var(--color-primary-soft)')
  })
})

describe('资源工作台局部材质（真实 CSS AST）', () => {
  it('保持工作区根层透明并把玻璃绘制到三个局部伪元素', () => {
    const rootLayout = findRule(surfaceMaterialCss, selector =>
      selector === ':root[data-surface-material] .generic-resource-workspace.adaptive-workspace-shell',
    )
    expect(declarationValue(rootLayout, 'background')).toBe('transparent')
    expect(declarationValue(rootLayout, 'backdrop-filter')).toBe('none')
    expect(declarationValue(rootLayout, '-webkit-backdrop-filter')).toBe('none')
    expect(declarationValue(rootLayout, 'box-shadow')).toBe('none')

    const localLayer = findRule(surfaceMaterialCss, selector =>
      selector.includes('.generic-resource-workspace')
      && selector.includes('.library-page-frame')
      && selector.includes('.grv-left-column')
      && selector.includes('.adaptive-workspace-shell__panel--right:not(.adaptive-workspace-shell__panel--overlay)')
      && selector.includes('::before'),
    )
    expect(declarationValue(localLayer, 'background')).toBe('var(--grv-workbench-background, var(--bg-card))')
    expect(declarationValue(localLayer, 'backdrop-filter')).toBe('var(--grv-workbench-filter, none)')
    expect(declarationValue(localLayer, '-webkit-backdrop-filter')).toBe('var(--grv-workbench-filter, none)')
    expect(localLayer?.selectors.every(selector => !selector.includes('.grv-right-context-panel'))).toBe(true)
    expect(localLayer?.selectors.every(selector => selector.includes('::before'))).toBe(true)
  })

  it('provides solid fallback and the reviewed translucent values for all A/B/D schemes', () => {
    const defaults = findRule(surfaceMaterialCss, selector =>
      selector === ':root[data-surface-material] .generic-resource-workspace',
    )
    expect(declarationValue(defaults, '--grv-workbench-background')).toBe('var(--bg-card)')
    expect(declarationValue(defaults, '--grv-workbench-filter')).toBe('none')

    const workbench = ruleFor(surfaceMaterialCss,
      ':root[data-surface-material=frosted]:is([data-theme=a], [data-theme=b], [data-theme=d]) .generic-resource-workspace')
    expect(declarationValue(workbench, '--grv-workbench-background')).toBe('var(--surface-sheet-background)')
    expect(declarationValue(workbench, '--grv-workbench-filter')).toBe('var(--surface-sheet-filter)')
    expect(declarationValue(workbench, '--grv-workbench-border')).toBe('var(--surface-border-color)')

  })
})

type ThemeName = 'a' | 'b' | 'd'
type ScopedComponent = { __scopeId?: string }

const themeNames: ThemeName[] = ['a', 'b', 'd']
const sourceRoot = path.resolve(process.cwd(), 'src')

function requiredThemeColor(theme: ThemeName, property: string): string {
  const bLightOverride = theme === 'b'
    ? declarationValue(ruleFor(abdCss, ':root[data-theme="b"][data-color-scheme="light"]'), property)
    : undefined
  const value = (bLightOverride ?? themeValue(abdCss, theme, property))?.trim()
  if (!value) throw new Error(`Missing ${property} for theme ${theme}`)
  return value
}

function parseOpaqueHex(value: string): [number, number, number] {
  const normalized = value.trim()
  if (!/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(normalized)) {
    throw new Error(`Expected an opaque hex color, received: ${value}`)
  }

  const fullHex = normalized.length === 4
    ? [...normalized.slice(1)].map(channel => `${channel}${channel}`).join('')
    : normalized.slice(1)
  return [
    Number.parseInt(fullHex.slice(0, 2), 16),
    Number.parseInt(fullHex.slice(2, 4), 16),
    Number.parseInt(fullHex.slice(4, 6), 16),
  ]
}

function relativeLuminance(color: string): number {
  const [redChannel, greenChannel, blueChannel] = parseOpaqueHex(color)
  const linearize = (channel: number): number => {
    const srgb = channel / 255
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  }
  const red = linearize(redChannel)
  const green = linearize(greenChannel)
  const blue = linearize(blueChannel)
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

function contrastRatio(first: string, second: string): number {
  const firstLuminance = relativeLuminance(first)
  const secondLuminance = relativeLuminance(second)
  const lighter = Math.max(firstLuminance, secondLuminance)
  const darker = Math.min(firstLuminance, secondLuminance)
  return (lighter + 0.05) / (darker + 0.05)
}

describe('frosted A/B/D sheet and card contrast', () => {
  const material = ruleFor(surfaceMaterialCss, ':root[data-surface-material=frosted]')
  const sharedDark = ruleFor(abdCss,
    ':root[data-surface-material="frosted"]:is([data-theme="a"], [data-theme="b"], [data-theme="d"])[data-color-scheme="dark"]')
  const bundledSelector = ':root[data-surface-material="frosted"]:is([data-theme="a"], [data-theme="b"], [data-theme="d"])[data-background-source="theme"]'
  const bundled = ruleFor(abdCss, bundledSelector)
  const bundledDark = ruleFor(abdCss, bundledSelector + '[data-color-scheme="dark"]')
  const sampleBackdrops = {
    a: ['#c1e6f7', '#163449'],
    b: ['#e5d8be', '#293425'],
    d: ['#e2eafa', '#242f49'],
  }

  function composite(tint: string, backdrop: string, alpha: number): string {
    const a = parseOpaqueHex(tint)
    const b = parseOpaqueHex(backdrop)
    const channels = a.map((value, index) => Math.round(value * alpha + b[index] * (1 - alpha)))
    return `#${channels.map(value => value.toString(16).padStart(2, '0')).join('')}`
  }

  it('keeps reading inks above 4.5 on sheets and cards over representative and extreme backdrops', () => {
    expect(declarationValue(material, '--surface-sheet-background')).toContain('var(--frosted-sheet-opacity, 64%)')
    expect(declarationValue(material, '--surface-sheet-filter')).toBe('var(--frosted-sheet-filter, blur(20px) saturate(165%))')
    expect(declarationValue(material, '--surface-sheet-shadow')).toContain('rgb(var(--frosted-edge-rgb, 255 255 255) / var(--frosted-edge-opacity, 55%))')
    expect(declarationValue(sharedDark, '--frosted-edge-opacity')).toBe('14%')
    expect(declarationValue(bundled, '--frosted-sheet-filter')).toBe('blur(11px) saturate(125%)')
    expect(declarationValue(bundled, '--frosted-card-filter')).toBe('blur(8px) saturate(122%)')
    expect(declarationValue(bundled, '--frosted-chrome-filter')).toBe('var(--surface-sheet-filter)')
    expect(declarationValue(bundled, '--text-tertiary')).toBe('var(--text-secondary)')
    expect(abdCss).not.toContain('--frosted-art-highlight')
    const bundledCardAlpha = Number.parseFloat(declarationValue(bundled, '--frosted-card-opacity') ?? '') / 100
    expect(bundledCardAlpha).toBe(0.68)
    const cardPaint = declarationValue(material, '--surface-card-background') ?? ''
    const cardAlpha = Number(cardPaint.match(/ (\d+)%/)?.[1]) / 100
    expect(cardAlpha).toBeGreaterThanOrEqual(0.68)
    expect(cardAlpha).toBeLessThanOrEqual(0.76)

    for (const theme of ['a', 'b', 'd'] as const) {
      for (const scheme of ['light', 'dark'] as const) {
        const dark = scheme === 'dark'
        const paletteSelector = `:root[data-surface-material="frosted"][data-theme="${theme}"][data-color-scheme="${scheme}"]`
        const palette = ruleFor(abdCss, paletteSelector)
        const scenePalette = ruleFor(abdCss, paletteSelector + '[data-background-source="theme"]')
        const tint = declarationValue(palette, '--frosted-tint') ?? ''
        const alpha = Number.parseFloat(declarationValue(dark ? sharedDark : palette, '--frosted-sheet-opacity') ?? '') / 100
        const sceneAlpha = Number.parseFloat(
          declarationValue(scenePalette, '--frosted-sheet-opacity')
          ?? declarationValue(dark ? bundledDark : bundled, '--frosted-sheet-opacity')
          ?? '',
        ) / 100
        expect(sceneAlpha).toBe(dark ? (theme === 'b' ? 0.66 : 0.65) : (theme === 'b' ? 0.58 : 0.56))
        const backdrops = [...sampleBackdrops[theme], '#000000', '#ffffff']
        for (const backdrop of backdrops) {
          for (const [inkPalette, opacities] of [
            [palette, [alpha, cardAlpha]],
            [scenePalette, [sceneAlpha, bundledCardAlpha]],
          ] as const) {
            for (const opacity of opacities) {
              const surface = composite(tint, backdrop, opacity)
              for (const token of ['--text-primary', '--text-secondary']) {
                const ink = declarationValue(inkPalette, token) ?? ''
                expect(contrastRatio(ink, surface), `${theme}/${scheme} ${token} at ${opacity} on ${backdrop}`).toBeGreaterThanOrEqual(4.5)
              }
            }
          }
          if (theme === 'b' && dark) {
            const soft = declarationValue(palette, '--color-primary-soft')?.match(/^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/)
            expect(soft).toBeTruthy()
            const softTint = '#' + soft!.slice(1, 4).map(channel => Number(channel).toString(16).padStart(2, '0')).join('')
            const softSurface = composite(softTint, composite(tint, backdrop, sceneAlpha), Number(soft![4]))
            for (const token of ['--text-primary', '--text-secondary']) {
              expect(contrastRatio(declarationValue(scenePalette, token) ?? '', softSurface)).toBeGreaterThanOrEqual(4.5)
            }
          }
        }
      }
    }
  })
})

function compileScopedSfcStyle(relativePath: string, component: unknown) {
  const file = path.resolve(sourceRoot, relativePath)
  const source = fs.readFileSync(file, 'utf8')
  const parsed = parseVueSfc(source, { filename: file })
  if (parsed.errors.length > 0) throw parsed.errors[0]

  const style = parsed.descriptor.styles.find(candidate => candidate.scoped)
  if (!style) throw new Error(`${relativePath} must contain a scoped production style`)
  if (style.lang !== 'scss') throw new Error(`${relativePath} production style must use SCSS`)

  const scopeId = (component as ScopedComponent).__scopeId
  if (!scopeId) throw new Error(`Vite did not attach the ${relativePath} scope id`)

  const compiled = compileStyle({
    filename: file,
    id: scopeId,
    source: style.content,
    scoped: true,
    preprocessLang: style.lang,
  })
  if (compiled.errors.length > 0) throw compiled.errors[0]

  return {
    root: postcss.parse(compiled.code, { from: file }),
    scopeAttribute: `[${scopeId}]`,
  }
}

function exactRule(root: postcss.Root, selector: string, topLevel = false): postcss.Rule {
  const matches: postcss.Rule[] = []
  root.walkRules(rule => {
    if (topLevel && rule.parent !== root) return
    if (rule.selectors.some(candidate => candidate.trim() === selector)) matches.push(rule)
  })
  expect(matches, `compiled selector ${selector}`).toHaveLength(1)
  return matches[0]!
}

function oneDeclaration(rule: postcss.Rule, property: string): string {
  const values: string[] = []
  rule.walkDecls(property, declaration => {
    values.push(declaration.value.trim())
  })
  expect(values, `${rule.selector} ${property}`).toHaveLength(1)
  return values[0]!
}

function scopedSelector(style: { scopeAttribute: string }, selector: string, state = ''): string {
  return `${selector}${style.scopeAttribute}${state}`
}

function scopedRule(
  style: { root: postcss.Root; scopeAttribute: string },
  selector: string,
  state = '',
): postcss.Rule {
  return exactRule(style.root, scopedSelector(style, selector, state), true)
}

function expectVariable(value: string, token: string): void {
  const match = /^var\(\s*(--[\w-]+)(?:\s*,[\s\S]+)?\)$/.exec(value.trim())
  expect(match?.[1], `CSS variable in ${value}`).toBe(token)
}

function expectValueUsesVariable(value: string, token: string): void {
  const references = value.match(/var\(\s*--[\w-]+/g) ?? []
  expect(references.map(reference => reference.replace(/^var\(\s*/, ''))).toContain(token)
}

const funButtonStyle = compileScopedSfcStyle('components/common/AppButton.vue', FunButton)
const funConfirmDialogStyle = compileScopedSfcStyle('components/common/AppConfirmDialog.vue', FunConfirmDialog)
const funPaginationStyle = compileScopedSfcStyle('components/common/AppPagination.vue', FunPagination)
const buttonScssPath = path.resolve(sourceRoot, 'styles', 'components', 'button.scss')
const buttonScssRoot = postcss.parse(compileSass(buttonScssPath).css, { from: buttonScssPath })

// Public native actions combine a shared foundation with role declarations.
// Match the consumer and its state, excluding unrelated system-preference rules,
// then resolve only action-local variables so theme references remain asserted.
function nativeActionValue(selector: string, property: string, state = ''): string {
  const element = document.createElement('button')
  element.className = selector.slice(1)
  if (state) element.setAttribute(`data-state-${state}`, '')
  if (state === 'active') element.setAttribute('data-state-hover', '')
  const values: Record<string, string> = {}
  buttonScssRoot.walkRules(rule => {
    if (rule.parent?.type !== 'root' && !(
      rule.parent?.type === 'atrule' && rule.parent.name === 'media' && rule.parent.params === '(hover: hover)'
    )) return
    if (!rule.selectors.some(candidate => element.matches(
      candidate.replace(/:(focus-visible|focus|hover|active)\b/g, '[data-state-$1]'),
    ))) return
    rule.nodes.forEach(node => { if (node.type === 'decl') values[node.prop] = node.value })
  })
  expect(values[property], `${selector} ${state} ${property}`).toBeDefined()
  return values[property]!.replace(/var\((--_action-[\w-]+)\)/g, (_, token: string) => {
    expect(values[token], `${selector} local role ${token}`).toBeDefined()
    return values[token]!
  })
}

describe('A/B/D 按钮语义与纯色对比度（真实源 AST）', () => {
  it('sRGB 对比度计算复现已知黑白与旧 D/B 辅助字结果，并拒绝非纯色输入', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBe(21)

    const oldDSecondary = [
      ['#fffdf9', 4.3671360838],
      ['#f2f4fb', 4.0372680761],
      ['#e9edf7', 3.7864280243],
    ] as const
    for (const [background, expected] of oldDSecondary) {
      expect(contrastRatio('#6c7891', background)).toBeCloseTo(expected, 8)
    }

    const oldBSecondary = [
      ['#fffdf8', 4.8894297293],
      ['#f4f0e8', 4.3730490034],
      ['#eee7dc', 4.0472132968],
    ] as const
    for (const [background, expected] of oldBSecondary) {
      expect(contrastRatio('#6e7168', background)).toBeCloseTo(expected, 8)
    }

    for (const invalid of ['', 'var(--unknown-color)', 'rgba(0, 0, 0, 0.5)']) {
      expect(() => parseOpaqueHex(invalid)).toThrow('Expected an opaque hex color')
    }
  })

  it('A/B/D normal、hover、active 主按钮白字和 page/card/popover 正文均达到 4.5', () => {
    const buttonStates = ['--color-primary', '--color-primary-hover', '--color-primary-active']
    const surfaces = [
      { name: 'page', property: '--bg-page' },
      { name: 'card', property: '--bg-card' },
      { name: 'popover', property: '--bg-popover' },
    ] as const

    for (const theme of themeNames) {
      for (const property of buttonStates) {
        const background = requiredThemeColor(theme, property)
        expect(contrastRatio('#ffffff', background), `${theme} ${property} white label`).toBeGreaterThanOrEqual(4.5)
      }

      for (const surface of surfaces) {
        const background = requiredThemeColor(theme, surface.property)
        for (const textProperty of ['--text-primary', '--text-secondary']) {
          const foreground = requiredThemeColor(theme, textProperty)
          expect(
            contrastRatio(foreground, background),
            `${theme} ${textProperty} on ${surface.name}`,
          ).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })

  it('FunButton、FunEmptyState 和 FunConfirmDialog 编译后保留主次操作颜色职责', () => {
    const buttonBase = scopedRule(funButtonStyle, '.fun-button')
    const buttonSolid = scopedRule(funButtonStyle, '.fun-button--solid')
    expectVariable(oneDeclaration(buttonBase, '--button-solid'), '--color-primary')
    expectVariable(oneDeclaration(buttonBase, '--button-solid-ink'), '--action-primary-fg')
    expectVariable(oneDeclaration(buttonBase, '--button-solid-hover'), '--color-primary-hover')
    expectVariable(oneDeclaration(buttonBase, '--button-solid-active'), '--color-primary-active')
    expectVariable(oneDeclaration(buttonSolid, 'background'), '--button-solid')
    expectVariable(oneDeclaration(buttonSolid, 'color'), '--button-solid-ink')
    expectVariable(oneDeclaration(buttonSolid, 'box-shadow'), '--btn-shadow-primary')
    expectVariable(
      oneDeclaration(scopedRule(funButtonStyle, '.fun-button--solid', ':hover:not(:disabled)'), 'background'),
      '--button-solid-hover',
    )
    expectVariable(
      oneDeclaration(scopedRule(funButtonStyle, '.fun-button--solid', ':active:not(:disabled)'), 'background'),
      '--button-solid-active',
    )
    expectValueUsesVariable(
      oneDeclaration(scopedRule(funButtonStyle, '.fun-button', ':focus-visible'), 'outline'),
      '--color-primary',
    )

    expectVariable(oneDeclaration(buttonBase, '--button-tint'), '--text-primary')
    expectVariable(oneDeclaration(buttonBase, '--button-ink'), '--text-primary')
    const softButton = scopedRule(funButtonStyle, '.fun-button--soft')
    const softHover = scopedRule(funButtonStyle, '.fun-button--soft', ':hover:not(:disabled)')
    expect(oneDeclaration(softButton, 'background')).toBe('color-mix(in srgb, var(--button-tint) 6%, transparent)')
    expect(oneDeclaration(softHover, 'background')).toBe('color-mix(in srgb, var(--button-tint) 10%, transparent)')
    const outlineButton = scopedRule(funButtonStyle, '.fun-button--outline')
    expectVariable(oneDeclaration(outlineButton, 'border-color'), '--btn-hairline')
    expectVariable(oneDeclaration(outlineButton, 'box-shadow'), '--btn-shadow-secondary')

    const empty = mount(FunEmptyState, { props: { showButton: true, buttonText: 'Add resource' } })
    try {
      const emptyButton = empty.get('button.fun-empty-state__button')
      expect(emptyButton.classes()).toContain('fun-button--primary')
      expect(emptyButton.text()).toBe('Add resource')
    } finally {
      empty.unmount()
    }

    const confirmButton = scopedRule(funConfirmDialogStyle, '.fun-confirm__button--confirm')
    expectVariable(oneDeclaration(confirmButton, 'background'), '--bg-tertiary')
    expectVariable(oneDeclaration(confirmButton, 'color'), '--text-primary')
    const confirmHover = scopedRule(funConfirmDialogStyle, '.fun-confirm__button--confirm', ':hover:not(:disabled)')
    expectVariable(oneDeclaration(confirmHover, 'background'), '--bg-secondary')
    expectVariable(oneDeclaration(confirmHover, 'border-color'), '--color-primary')
    const confirmFocus = scopedRule(funConfirmDialogStyle, '.fun-confirm__button--confirm', ':focus-visible')
    expectVariable(oneDeclaration(confirmFocus, 'border-color'), '--color-primary')
    expectValueUsesVariable(oneDeclaration(confirmFocus, 'box-shadow'), '--color-primary-soft')

    const cancelButton = scopedRule(funConfirmDialogStyle, '.fun-confirm__button--cancel')
    expectVariable(oneDeclaration(cancelButton, 'background'), '--color-primary')
    expect(oneDeclaration(cancelButton, 'color')).toBe('var(--action-primary-fg)')
    expectVariable(
      oneDeclaration(scopedRule(funConfirmDialogStyle, '.fun-confirm__button--cancel', ':hover:not(:disabled)'), 'background'),
      '--color-primary-hover',
    )
    expectVariable(
      oneDeclaration(scopedRule(funConfirmDialogStyle, '.fun-confirm__button--cancel', ':active:not(:disabled)'), 'background'),
      '--color-primary-active',
    )
    const cancelFocus = scopedRule(funConfirmDialogStyle, '.fun-confirm__button--cancel', ':focus-visible')
    expectVariable(oneDeclaration(cancelFocus, 'background'), '--color-primary-hover')
    expectValueUsesVariable(oneDeclaration(cancelFocus, 'box-shadow'), '--color-primary-soft')
  })

  it('共享 button.scss 的主按钮状态用 primary，次按钮保持中性并以 primary 标示 hover', () => {
    for (const selector of ['.btn-primary', '.btn-confirm', '.btn-play']) {
      expectVariable(nativeActionValue(selector, 'background'), '--color-primary')
      expect(nativeActionValue(selector, 'color')).toBe('var(--action-primary-fg)')
      expectVariable(
        nativeActionValue(selector, 'background', 'hover'),
        '--color-primary-hover',
      )
      expectVariable(
        nativeActionValue(selector, 'background', 'active'),
        '--color-primary-active',
      )
      expectValueUsesVariable(nativeActionValue(selector, 'outline', 'focus-visible'), '--color-primary')
    }

    expectVariable(nativeActionValue('.btn-secondary', 'background'), '--action-secondary-bg')
    expectVariable(nativeActionValue('.btn-secondary', 'color'), '--action-secondary-fg')
    expectVariable(nativeActionValue('.btn-secondary', 'background', 'hover'), '--action-secondary-hover')
    expectVariable(nativeActionValue('.btn-secondary', 'border-color', 'hover'), '--color-primary')

    expectVariable(nativeActionValue('.btn-select-file', 'background'), '--bg-input')
    expectVariable(nativeActionValue('.btn-select-file', 'color'), '--action-secondary-fg')
    expectVariable(nativeActionValue('.btn-select-file', 'background', 'hover'), '--action-secondary-hover')
    expectVariable(nativeActionValue('.btn-select-file', 'border-color', 'hover'), '--color-primary')
  })

  it('A/B/D 装饰 accent 保持各自角色色，不被普通主按钮消费', () => {
    const expectedAccents = { a: '#78a9eb', b: '#c48d73', d: '#efa9c6' } as const
    for (const theme of themeNames) {
      expect(requiredThemeColor(theme, '--color-accent')).toBe(expectedAccents[theme])
      expect(requiredThemeColor(theme, '--color-primary')).not.toBe(expectedAccents[theme])
    }
  })

  it('FunPagination 编译后使用主色语义并保留中性跳转控件', () => {
    const paginationButton = scopedRule(funPaginationStyle, '.fun-pagination__button')
    expectVariable(oneDeclaration(paginationButton, 'background'), '--color-primary')
    expect(oneDeclaration(paginationButton, 'color')).toBe('var(--action-primary-fg)')

    const paginationHover = scopedRule(funPaginationStyle, '.fun-pagination__button', ':hover:not(:disabled)')
    expectVariable(oneDeclaration(paginationHover, 'background'), '--color-primary-hover')

    const paginationDisabled = scopedRule(funPaginationStyle, '.fun-pagination__button', ':disabled')
    expectVariable(oneDeclaration(paginationDisabled, 'background'), '--bg-secondary')
    expectVariable(oneDeclaration(paginationDisabled, 'color'), '--text-secondary')
    expect(oneDeclaration(paginationDisabled, 'cursor')).toBe('not-allowed')

    const jumpInputFocus = scopedRule(funPaginationStyle, '.fun-pagination__jump-input', ':focus')
    expectVariable(oneDeclaration(jumpInputFocus, 'border-color'), '--color-primary')

    const jumpButton = scopedRule(funPaginationStyle, '.fun-pagination__jump-button')
    expectVariable(oneDeclaration(jumpButton, 'background'), '--bg-secondary')
    expectVariable(oneDeclaration(jumpButton, 'color'), '--text-primary')
    expectValueUsesVariable(oneDeclaration(jumpButton, 'border'), '--border-color')

    const jumpButtonHover = scopedRule(funPaginationStyle, '.fun-pagination__jump-button', ':hover')
    expectVariable(oneDeclaration(jumpButtonHover, 'background'), '--color-primary')
    expect(oneDeclaration(jumpButtonHover, 'color')).toBe('var(--action-primary-fg)')
    expectVariable(oneDeclaration(jumpButtonHover, 'border-color'), '--color-primary')
  })
})
