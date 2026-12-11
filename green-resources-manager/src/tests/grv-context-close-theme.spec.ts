import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import postcss, { type Declaration } from 'postcss'
import { compileString } from 'sass'

const styles = compileString(readFileSync('src/components/myhub-resource-view/MyhubResourceView.scss', 'utf8')).css
// Exercise production declarations; Happy DOM does not load SFC styles.
const coarseRule = styles.match(/@media \(pointer: coarse\)\s*\{\s*\.grv-right-context-close\s*\{([^}]+)\}/)?.[1] ?? ''
const closeRules = styles.replace(/@media \(pointer: coarse\)\s*\{\s*\.grv-right-context-close\s*\{[^}]+\}\s*\}/, '').match(/\.grv-right-context-close(?::[\w-]+)?\s*\{[^}]*\}/g) ?? []
const tokens = ['base/tokens.css', 'themes/abd.css', 'themes/dark.css']
  .map(path => readFileSync(`src/styles/${path}`, 'utf8')).join('\n')
const originalScheme = document.documentElement.getAttribute('data-color-scheme')
const originalTheme = document.documentElement.getAttribute('data-theme')
let sheet: HTMLStyleElement | undefined
let button: HTMLButtonElement | undefined

afterEach(() => {
  if (originalScheme === null) document.documentElement.removeAttribute('data-color-scheme')
  else document.documentElement.setAttribute('data-color-scheme', originalScheme)
  sheet?.remove()
  button?.remove()
  if (originalTheme === null) document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', originalTheme)
})

function rule(selector: string): CSSStyleDeclaration {
  const found = Array.from(sheet!.sheet!.cssRules).find(rule =>
    (rule as CSSStyleRule).selectorText === selector) as CSSStyleRule | undefined
  expect(found, `${selector} must be styled`).toBeDefined()
  return found!.style
}

function tokenColor(token: string): string {
  const probe = document.createElement('span')
  probe.style.color = `var(${token})`
  document.body.append(probe)
  const color = getComputedStyle(probe).color
  probe.remove()
  expect(color).not.toBe('')
  return color
}

// Happy DOM does not evaluate color-mix. Resolve the production cascade and
// sRGB mixes before injecting these colors, rather than substituting fixtures.
function resolvedThemeColors(): string {
  const values: Record<string, string> = {}
  postcss.parse(tokens).walkRules(rule => {
    // Explicit theme/scheme is under test; skip OS fallback and motion/media rules.
    let parent: postcss.Node['parent'] = rule.parent
    while (parent) {
      if (parent.type === 'atrule') return
      parent = parent.parent
    }
    if (!rule.selectors.some(selector => document.documentElement.matches(selector))) return
    rule.walkDecls(decl => { if (decl.prop.startsWith('--')) values[decl.prop] = decl.value })
  })
  function resolve(value: string): string {
    const expanded = value.replace(/var\((--[\w-]+)\)/g, (_, key) => {
      expect(values[key], `production token ${key}`).toBeDefined()
      return resolve(values[key])
    })
    const mix = expanded.match(/^color-mix\(in srgb, (.+?) ([\d.]+)%, (.+)\)$/)
    if (!mix) return expanded
    const rgba = (color: string): number[] => {
      if (color === 'transparent') return [0, 0, 0, 0]
      if (/^#[0-9a-f]{6}$/i.test(color)) return [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)).concat(1)
      const match = color.match(/^rgba?\(([^)]+)\)$/)
      expect(match, `supported production color ${color}`).not.toBeNull()
      const components = match![1].split(',').map(Number)
      return components.length === 3 ? [...components, 1] : components
    }
    const a = rgba(mix[1]), b = rgba(mix[3]), weight = Number(mix[2]) / 100
    const alpha = a[3] * weight + b[3] * (1 - weight)
    const rgb = a.slice(0, 3).map((c, i) => Math.round((c * a[3] * weight + b[i] * b[3] * (1 - weight)) / alpha))
    return `rgba(${rgb.join(', ')}, ${alpha})`
  }
  const required = ['--text-primary', '--text-secondary', '--bg-card', '--bg-input-hover', '--border-color', '--border-color-strong', '--color-primary', '--radius-md']
  return `:root { ${required.map(key => `${key}: ${resolve(values[key])};`).join(' ')} }`
}

describe('resource context close themed control', () => {
  it('keeps the header action minimum off the docked close button', () => {
    const workspace = document.createElement('section')
    workspace.className = 'generic-resource-workspace'
    workspace.innerHTML = `
      <aside class="grv-right-context-panel">
        <div class="resource-context-panel__actions">
          <button class="grv-right-context-close"></button>
          <button></button>
          <a href="#details"></a>
        </div>
      </aside>
    `
    const [close, action, link] = Array.from(workspace.querySelectorAll('button, a'))
    const libraryStyles = compileString(readFileSync('src/styles/components/library-shell.scss', 'utf8')).css
    const minimumSelectors: string[] = []
    postcss.parse(libraryStyles).walkRules(styleRule => {
      const minimums = styleRule.nodes
        .filter((node): node is Declaration => node.type === 'decl' && ['min-width', 'min-height'].includes(node.prop))
        .map(node => node.value)
      if (minimums.length === 2 && minimums.every(value => value === '2.75rem')) {
        minimumSelectors.push(...styleRule.selectors)
      }
    })
    expect(minimumSelectors.some(selector => close?.matches(selector))).toBe(false)
    expect(minimumSelectors.some(selector => action?.matches(selector))).toBe(true)
    expect(minimumSelectors.some(selector => link?.matches(selector))).toBe(true)
  })

  it.each([['a', 'light'], ['b', 'light'], ['d', 'light'], ['a', 'dark'], ['b', 'dark'], ['d', 'dark'], ['dark', 'dark']])('%s/%s uses the shell close tokens, geometry and accessible states', (theme, scheme) => {
    document.documentElement.dataset.theme = theme
    document.documentElement.dataset.colorScheme = scheme
    sheet = document.createElement('style')
    sheet.textContent = `${resolvedThemeColors()}\n${closeRules.join('\n').replace(/\/\/[^\n]*/g, '')}`
    document.head.append(sheet)
    button = document.createElement('button')
    button.className = 'grv-right-context-close'
    document.body.append(button)
    const base = rule('.grv-right-context-close')
    expect(base.getPropertyValue('appearance')).toBe('none')
    expect(base.width).toBe('36px')
    expect(base.height).toBe('36px')
    expect(coarseRule).toMatch(/width:\s*44px/)
    expect(coarseRule).toMatch(/height:\s*44px/)
    expect(base.borderRadius).toBe('8px')
    expect(base.transition).toBe('none') // Also motion-free under reduced-motion.
    expect(getComputedStyle(button).color).toBe(tokenColor('--text-secondary'))
    expect(getComputedStyle(button).backgroundColor).toBe(tokenColor('--bg-card'))
    expect(getComputedStyle(button).borderTopColor).toBe(tokenColor('--border-color'))

    // Happy DOM cannot force pseudo-classes. Apply their actual declarations.
    button.style.cssText = rule('.grv-right-context-close:hover').cssText
    expect(getComputedStyle(button).color).toBe(tokenColor('--text-primary'))
    expect(getComputedStyle(button).backgroundColor).toBe(tokenColor('--bg-input-hover'))
    expect(getComputedStyle(button).borderTopColor).toBe(tokenColor('--border-color-strong'))
    button.removeAttribute('style')
    const focus = rule('.grv-right-context-close:focus-visible')
    expect(closeRules[2]).toContain('outline: 0.1875rem solid var(--color-primary)')
    expect(focus.outlineOffset).toBe('0.125rem')
    button.style.cssText = focus.cssText
    expect(getComputedStyle(button).outlineColor).toBe(tokenColor('--color-primary'))
  })
})
