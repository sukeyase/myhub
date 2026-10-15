import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'

const source = readFileSync('src/components/GenericResourceView.vue', 'utf8')
const styles = source.slice(source.indexOf('<style scoped'))
// Exercise production declarations; Happy DOM does not load SFC styles.
const closeRules = styles.match(/\.grv-right-context-close(?::[\w-]+)?\s*\{[^}]*\}/g) ?? []
const tokens = ['base/tokens.css', 'themes/abd.css', 'themes/dark.css']
  .map(path => readFileSync(`src/styles/${path}`, 'utf8')).join('\n')
const originalTheme = document.documentElement.getAttribute('data-theme')
let sheet: HTMLStyleElement | undefined
let button: HTMLButtonElement | undefined

afterEach(() => {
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

describe('resource context close themed control', () => {
  it.each(['a', 'b', 'd', 'dark'])('%s uses the shell close tokens, geometry and accessible states', theme => {
    document.documentElement.dataset.theme = theme
    sheet = document.createElement('style')
    sheet.textContent = `${tokens}\n${closeRules.join('\n').replace(/\/\/[^\n]*/g, '')}`
    document.head.append(sheet)
    button = document.createElement('button')
    button.className = 'grv-right-context-close'
    document.body.append(button)
    const base = rule('.grv-right-context-close')
    expect(base.getPropertyValue('appearance')).toBe('none')
    // Happy DOM drops max() dimensions; retain the production size contract.
    expect(closeRules[0]).toMatch(/width:\s*max\(2\.75rem, 44px\)/)
    expect(closeRules[0]).toMatch(/height:\s*max\(2\.75rem, 44px\)/)
    expect(base.borderRadius).toBe('var(--radius-md)')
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
