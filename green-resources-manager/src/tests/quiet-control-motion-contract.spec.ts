import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse } from '@vue/compiler-sfc'
import postcss from 'postcss'
import { compileString } from 'sass'
import { describe, expect, it } from 'vitest'

// Source-level motion contracts; native rendering and frame timing are separate checks.
function component(name: string, preprocessLang?: 'scss') {
  const filename = resolve('src/components', name)
  const source = readFileSync(filename, 'utf8')
  const parsed = parse(source, { filename })
  expect(parsed.errors).toEqual([])
  const compiled = compileStyle({
    source: parsed.descriptor.styles.filter(style => !style.src).map(style => style.content).join('\n'),
    filename, id: 'quiet-motion', scoped: false, preprocessLang,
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

function mediaDeclarations(css: postcss.Root, selector: string) {
  const result: Record<string, string> = {}
  css.walkAtRules('media', atRule => {
    if (!atRule.params.includes('prefers-reduced-motion: reduce')) return
    atRule.walkRules(rule => {
      if (rule.parent?.type === 'root' || !rule.selectors.includes(selector)) return
      rule.walkDecls(decl => { result[decl.prop] = decl.value })
    })
  })
  expect(Object.keys(result).length, `${selector} reduced-motion declarations`).toBeGreaterThan(0)
  return result
}

const player = component('GlobalAudioPlayer.vue')
const card = component('MediaCard.vue')
const cardStyles = postcss.parse(compileString(readFileSync(resolve('src/styles/components/media-card.scss'), 'utf8')).css)
const detail = component('DetailPanel.vue')
const appButton = component('common/AppButton.vue', 'scss')
const appIconButton = component('common/AppIconButton.vue')
const settingInput = component('settings/SettingInput.vue')
const settingSelectSource = readFileSync(resolve('src/components/settings/SettingSelect.vue'), 'utf8')
const funSelect = component('common/AppSelect.vue', 'scss')

describe('Quiet progress and control feedback', () => {
  it.each([
    ['audio progress', player.css, '.progress-fill'],
    ['audio volume', player.css, '.volume-fill'],
    ['resource progress', cardStyles, '[data-myhub-media-card] .progress-fill'],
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
    ['AppIconButton', appIconButton.css, '.app-icon-button', '.app-icon-button:active:enabled', '.detail-favorite'],
    ['AppButton', appButton.css, '.fun-button', '.fun-button:active:not(:disabled)', '.detail-actions'],
  ] as const)('%s keeps DetailPanel hover stationary and disables press motion for reduced motion', (componentName, css, selector, activeSelector, detailClass) => {
    expect(detail.source).toContain(`<${componentName}`)
    expect(mediaDeclarations(css, selector).transition).toBe('none')
    expect(mediaDeclarations(css, activeSelector).transform).toBe('none')
    let hoverRules = 0
    css.walkRules(rule => {
      if (!rule.selectors.some(candidate => candidate.includes(selector) && candidate.includes(':hover') && !candidate.includes(':active'))) return
      hoverRules += 1
      rule.walkDecls(declaration => {
        expect(declaration.prop).toMatch(/^(?:color|background(?:-color)?|border-color|box-shadow|opacity)$/)
      })
    })
    expect(hoverRules).toBeGreaterThan(0)
    detail.css.walkRules(rule => {
      if (!rule.selectors.some(candidate => candidate.includes(detailClass))) return
      rule.walkDecls(declaration => {
        expect(declaration.prop).not.toMatch(/^(?:animation|transform|transition)(?:-|$)/)
      })
    })
  })

  it('SettingInput keeps tokenized color feedback and visible theme focus immediate', () => {
    const base = declarations(settingInput.css, '.setting-input')
    expect(base.transition?.replace(/\s+/g, ' ').trim()).toBe(
      'color var(--duration-fast, 120ms) ease, background-color var(--duration-fast, 120ms) ease, border-color var(--duration-fast, 120ms) ease',
    )
    expect(base.transition).not.toMatch(/\b(?:all|width|transform)\b/)
    const ordinaryFocus = declarations(settingInput.css, '.setting-input:focus')
    expect(ordinaryFocus['border-color']).toBe('var(--color-primary)')
    const focus = declarations(settingInput.css, '.setting-input:focus-visible')
    expect(focus.outline).toBe('2px solid var(--color-primary)')
    expect(focus['outline-offset']).toBe('2px')
    expect(focus['border-color']).toBe('var(--color-primary)')
    expect(focus['box-shadow']).toBeUndefined()
    expect(focus.transition).toBeUndefined()
    expect(mediaDeclarations(settingInput.css, '.setting-input').transition).toBe('none')
  })

  it('SettingSelect receives the theme-aware FunSelect focus and quiet transition', () => {
    expect(settingSelectSource).toContain('<FunSelect')
    expect(settingSelectSource).toContain('class="setting-select"')
    const base = declarations(funSelect.css, '.fun-select')
    expect(base['transition-property']).toBe('color, background-color, border-color')
    expect(base['transition-duration']).toBe('var(--duration-ui-press, 150ms)')
    expect(base['transition-timing-function']).toBe('var(--ease-ui-press, ease-out)')
    const focus = declarations(funSelect.css, '.fun-select:focus-visible')
    expect(focus.outline).toBe('2px solid var(--color-primary)')
    expect(focus['outline-offset']).toBe('2px')
    expect(focus['border-color']).toBe('var(--color-primary)')
    expect(focus.transition).toBeUndefined()
    expect(mediaDeclarations(funSelect.css, '.fun-select')['transition-duration']).toBe('0s')
  })
})
