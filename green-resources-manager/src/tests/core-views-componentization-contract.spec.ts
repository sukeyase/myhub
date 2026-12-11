import { readFileSync } from 'node:fs'
import { parse, compileStyle } from '@vue/compiler-sfc'
import { parse as parseTemplate, NodeTypes, type TemplateChildNode } from '@vue/compiler-dom'
import postcss, { type Root } from 'postcss'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(`src/${path}`, 'utf8')
const views = [
  { path: 'pages/CollectionsView.vue', primitives: ['AppButton', 'AppIconButton'] },
  { path: 'components/MediaGroupDetailPanel.vue', primitives: ['AppButton', 'AppIconButton'] },
  { path: 'components/MediaGroupGallery.vue', primitives: ['AppSegmentedControl', 'AppIconButton'] },
  { path: 'components/category/pixiv/CategoryDiscoveryPortal.vue', primitives: ['AppButton'] },
  { path: 'pages/DossierCenterView.vue', primitives: ['AppSegmentedControl', 'AppSelect', 'AppButton'] },
  { path: 'pages/DossierDetailView.vue', primitives: ['AppSegmentedControl', 'AppButton', 'AppIconButton'] },
  { path: 'components/dossier/DossierStudioModal.vue', primitives: ['AppSelect', 'AppButton', 'AppSegmentedControl'] },
  { path: 'components/cover/UnifiedCoverStudioModal.vue', primitives: ['AppSelect', 'AppButton', 'AppSegmentedControl', 'AppIconButton'] },
]

function templateTags(children: TemplateChildNode[]): string[] {
  return children.flatMap(node => node.type === NodeTypes.ELEMENT ? [node.tag, ...templateTags(node.children)] : [])
}

function declarations(sheet: Root, selector: string, media?: string) {
  const values: Record<string, string> = {}
  sheet.walkRules(rule => {
    if (rule.selector.replace(/\r\n?/g, '\n') !== selector) return
    const parentMedia = rule.parent?.type === 'atrule' && rule.parent.name === 'media' ? rule.parent.params : undefined
    if (parentMedia !== media) return
    rule.walkDecls(decl => { values[decl.prop] = decl.value })
  })
  return values
}

function primitiveStyle(name: string) {
  const filename = `components/common/${name}.vue`
  const [style] = parse(read(filename)).descriptor.styles
  const compiled = compileStyle({ filename, id: 'l2-contract', source: style.content, preprocessLang: style.lang === 'scss' ? 'scss' : undefined })
  expect(compiled.errors).toEqual([])
  return postcss.parse(compiled.code)
}

function channels(color: string) {
  expect(color).toMatch(/^#(?:[\da-f]{3}|[\da-f]{6})$/i)
  const hex = color.length === 4 ? color.slice(1).replace(/./g, digit => digit.repeat(2)) : color.slice(1)
  return [0, 2, 4].map(index => Number.parseInt(hex.slice(index, index + 2), 16) / 255)
}

function mix(first: number[], second: number[], fraction: number) {
  return first.map((channel, index) => channel * fraction + second[index] * (1 - fraction))
}

function luminance(rgb: number[]) {
  return rgb.reduce((sum, c, index) =>
    sum + [0.2126, 0.7152, 0.0722][index] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4), 0)
}

function contrast(a: number[], b: number[]) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

describe('Core view componentization', () => {
  it.each(views)('$path adopts the shared controls in its rendered template', ({ path, primitives }) => {
    const { descriptor, errors } = parse(read(path))
    expect(errors).toEqual([])
    const tags = templateTags(parseTemplate(descriptor.template!.content).children)
    expect(tags).toEqual(expect.arrayContaining(primitives))
    expect(tags).not.toContain('select')
  })

  it('preserves shared coarse-pointer touch targets', () => {
    const coarse = '(pointer: coarse)'
    const targets = [
      ['AppButton', '.fun-button', 'min-height'],
      ['AppSelect', '.fun-select, .fun-select__option', 'min-height'],
      ['AppIconButton', '.app-icon-button', '--icon-button-size'],
      ['AppSegmentedControl', '.app-segmented', '--segment-height'],
    ] as const
    for (const [name, selector, property] of targets) {
      const props = declarations(primitiveStyle(name), selector, coarse)
      expect(props[property], name).toBe('44px')
    }
  })

  it.each(['a', 'b', 'd'])('%s shared primary, soft and danger labels retain AA contrast in light and dark', theme => {
    const tokens = postcss.parse(read('styles/base/tokens.css'))
    const abd = postcss.parse(read('styles/themes/abd.css'))
    const night = ':is([data-theme="a"], [data-theme="b"], [data-theme="d"])[data-color-scheme="dark"]'
    const dayPalette = {
      ...declarations(tokens, ':root'),
      ...declarations(abd, `[data-theme="${theme}"]`),
      ...declarations(abd, `:root[data-theme="${theme}"][data-color-scheme="light"]`),
    }
    const nightPalette = {
      ...dayPalette,
      ...declarations(tokens, night),
      ...declarations(abd, night),
      ...declarations(abd, `[data-theme="${theme}"][data-color-scheme="dark"]`),
    }

    const button = primitiveStyle('AppButton')
    const base = declarations(button, '.fun-button')
    const danger = declarations(button, '.fun-button--danger')
    for (const palette of [dayPalette, nightPalette]) {
      const color = (value: string) => channels(value.replace(/^var\((--[\w-]+)\)$/, (_, key) => palette[key]))
      const verify = (ink: number[], background: number[]) => expect(contrast(ink, background)).toBeGreaterThanOrEqual(4.5)
      for (const state of ['--button-solid', '--button-solid-hover', '--button-solid-active']) {
        verify(color(base['--button-solid-ink']), color(base[state]))
        verify(color(danger['--button-solid-ink']), color(danger[state]))
      }
      const dangerText = danger['--button-ink'].match(/^color-mix\(in srgb, (var\(--[\w-]+\)) (\d+)%, (var\(--[\w-]+\))\)$/)!
      const dangerInk = mix(color(dangerText[1]), color(dangerText[3]), Number(dangerText[2]) / 100)
      const tintFraction = (selector: string) => {
        const recipe = declarations(button, selector).background
        const tint = recipe?.match(/^color-mix\(in srgb, var\(--button-tint\) (\d+)%, transparent\)$/)
        expect(tint, selector).not.toBeNull()
        return Number(tint?.[1]) / 100
      }
      const rest = tintFraction('.fun-button--soft')
      const hover = tintFraction('.fun-button--soft:hover:not(:disabled)')
      const dangerRest = tintFraction('.fun-button--danger.fun-button--soft')
      const dangerHover = tintFraction('.fun-button--danger.fun-button--soft:hover:not(:disabled), .fun-button--danger.fun-button--soft:active:not(:disabled)')
      for (const token of ['--bg-card', '--bg-popover']) {
        const surface = color(palette[token])
        for (const amount of [rest, hover]) {
          verify(color(base['--button-ink']), mix(color(base['--button-tint']), surface, amount))
        }
        for (const amount of [dangerRest, dangerHover]) {
          verify(dangerInk, mix(color(danger['--button-tint']), surface, amount))
        }
      }
    }
  })
})
