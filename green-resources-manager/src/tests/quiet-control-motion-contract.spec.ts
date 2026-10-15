import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse } from '@vue/compiler-sfc'
import postcss from 'postcss'
import { describe, expect, it } from 'vitest'

// Source-level motion contracts; native rendering and frame timing are separate checks.
function component(name: string) {
  const filename = resolve('src/components', name)
  const source = readFileSync(filename, 'utf8')
  const parsed = parse(source, { filename })
  expect(parsed.errors).toEqual([])
  const compiled = compileStyle({
    source: parsed.descriptor.styles.filter(style => !style.src).map(style => style.content).join('\n'),
    filename, id: 'quiet-motion', scoped: false,
  })
  expect(compiled.errors).toEqual([])
  return { source, css: postcss.parse(compiled.code) }
}

function declarations(css: postcss.Root, selector: string) {
  const result: Record<string, string> = {}
  css.walkRules(rule => {
    if (rule.parent?.type === 'root' && rule.selectors.includes(selector)) {
      rule.walkDecls(decl => { result[decl.prop] = decl.value })
    }
  })
  expect(Object.keys(result).length, selector).toBeGreaterThan(0)
  return result
}

const player = component('GlobalAudioPlayer.vue')
const card = component('MediaCard.vue')
const detail = component('DetailPanel.vue')
const paintedColors = 'color 0.3s ease, background-color 0.3s ease, border-color 0.3s ease'

describe('Quiet progress and control feedback', () => {
  it.each([
    ['audio progress', player.css, '.progress-fill'],
    ['audio volume', player.css, '.volume-fill'],
    ['resource progress', card.css, '.progress-fill'],
  ] as const)('%s updates without width interpolation', (_name, css, selector) => {
    const style = declarations(css, selector)
    expect(style.transition).toBeUndefined()
    expect(style['transition-property']).toBeUndefined()
  })

  it('preserves progress bindings and positioning transforms', () => {
    expect(player.source).toContain("width: progressPercentage + '%'")
    expect(player.source).toContain("width: (isMuted ? 0 : volume) * 100 + '%'")
    expect(card.source).toContain("width: (cardProgressValue || 0) + '%'")
    for (const selector of ['.progress-handle', '.volume-handle']) {
      expect(declarations(player.css, selector).transform).toBe('translate(-50%, -50%)')
    }
  })

  it.each([
    '.detail-favorite', '.btn-open-folder', '.btn-update-duration',
    '.btn-refresh-favicon', '.btn-edit', '.btn-remove', '.btn-add-to-playlist',
  ])('%s only transitions painted colors and never moves on hover', selector => {
    expect(declarations(detail.css, selector).transition).toBe(paintedColors)
    expect(declarations(detail.css, `${selector}:hover`).transform).toBeUndefined()
  })

  it.each([
    ['settings/SettingInput.vue', '.setting-input'],
    ['settings/SettingSelect.vue', '.setting-select'],
  ])('%s keeps theme-aware focus immediate', (name, selector) => {
    const { css } = component(name)
    expect(declarations(css, selector).transition).toBe(paintedColors)
    const focus = declarations(css, `${selector}:focus`)
    expect(focus.outline).toBe('2px solid var(--color-primary)')
    expect(focus['outline-offset']).toBe('2px')
    expect(focus['border-color']).toBe('var(--color-primary)')
    expect(focus['box-shadow']).toBeUndefined()
    expect(focus.transition).toBeUndefined()
  })
})
