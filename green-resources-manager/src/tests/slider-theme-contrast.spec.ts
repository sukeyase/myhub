import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse, compileStyleAsync } from '@vue/compiler-sfc'
import postcss from 'postcss'

// Source contracts only: native rendering and artwork-backed contrast still need QA.
const read = (path: string) => readFileSync(resolve(__dirname, '../..', path), 'utf8')
const scope = ':global(:is([data-theme="a"], [data-theme="b"], [data-theme="d"]) '
async function rules(path: string) {
  const descriptor = parse(read(path)).descriptor
  const style = descriptor.styles[0]
  const result = await compileStyleAsync({ source: style.content, filename: path, id: 'slider-contrast-contract', scoped: true, preprocessLang: style.lang as 'scss' | undefined })
  expect(result.errors).toEqual([])
  const resultRules: Array<{ selector: string; values: Record<string, string> }> = []
  postcss.parse(result.code).walkRules(rule => {
    const values: Record<string, string> = {}
    rule.walkDecls(decl => { values[decl.prop] = decl.value })
    resultRules.push({ selector: rule.selector, values })
  })
  return resultRules
}
function luminance(hex: string) {
  return [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
    const c = parseInt(hex.slice(i * 2, i * 2 + 2), 16) / 255
    return sum + weight * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  }, 0)
}
function contrast(a: string, b: string) {
  const [lo, hi] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (hi + 0.05) / (lo + 0.05)
}
describe('A/B/D slider painted contrast contract', () => {
  it('maps only A/B/D custom thumb normal and hover colors, retaining legacy fallbacks', async () => {
    const path = 'src/fun-ui/basic/Slider/FunSlider.vue'
    expect(read(path)).toContain(scope + '.fun-slider)')
    const css = await rules(path)
    const mapping = css.find(r => r.values['--fun-slider-control-color'])!
    expect(mapping.selector).toBe(':is([data-theme="a"], [data-theme="b"], [data-theme="d"]) .fun-slider')
    expect(mapping.values['--fun-slider-control-color']).toBe('var(--color-primary)')
    expect(mapping.values['--fun-slider-control-hover']).toBe('var(--color-primary-hover)')
    for (const thumb of ['::-webkit-slider-thumb', '::-moz-range-thumb']) {
      expect(css.find(r => r.selector.endsWith(thumb))?.values.background).toBe('var(--fun-slider-control-color, var(--accent-color))')
      expect(css.find(r => r.selector.endsWith(thumb + ':hover'))?.values.background).toBe('var(--fun-slider-control-hover, var(--accent-hover))')
    }
  })
  it('uses one control color for player fills, handles and focus, without repainting buttons', async () => {
    const path = 'src/components/GlobalAudioPlayer.vue'
    expect(read(path)).toContain(scope + '.global-audio-player)')
    const css = await rules(path)
    const mapping = css.find(r => r.values['--audio-player-control-color'])!
    expect(mapping.selector).toBe([
      ':is([data-theme="a"], [data-theme="b"], [data-theme="d"]) .global-audio-player',
      ':is([data-theme="a"], [data-theme="b"], [data-theme="d"]) .compact-audio-panel',
    ].join(','))
    expect(mapping.values['--audio-player-control-color']).toBe('var(--color-primary)')
    for (const selector of ['.progress-fill', '.progress-handle', '.volume-fill', '.volume-handle']) {
      expect(css.find(r => r.selector.startsWith(selector + '['))?.values.background).toBe('var(--audio-player-control-color, var(--accent-color))')
    }
    const focus = css.find(r => r.selector.includes('.progress-bar') && r.selector.includes(':focus-visible'))!
    expect(focus.values.outline).toBe('2px solid var(--audio-player-control-color, var(--accent-color))')
    expect(focus.selector).toContain('.volume-bar')
    expect(focus.selector).toContain('button')
    expect(read(path)).toMatch(/\.play-btn\s*\{[^}]*background: var\(--accent-color\)/)
  })
  it.each(['a', 'b', 'd'])('checks actual opaque primary/track tokens for theme %s', theme => {
    const sheet = read('src/styles/themes/abd.css')
    const block = [...sheet.matchAll(new RegExp('\\[data-theme="' + theme + '"\\]\\s*\\{([^}]+)', 'g'))].map(match => match[1]).find(body => body.includes('--color-primary:'))!
    const token = (name: string) => block.match(new RegExp('--' + name + ': #([0-9a-f]{6})'))![1]
    expect(contrast(token('color-primary'), token('bg-popover'))).toBeGreaterThanOrEqual(3)
    expect(contrast(token('color-primary-hover'), token('bg-popover'))).toBeGreaterThanOrEqual(3)
    expect(contrast(token('color-accent'), token('bg-popover'))).toBeLessThan(3)
  })
})
