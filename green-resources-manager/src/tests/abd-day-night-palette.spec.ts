import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const root = document.documentElement
let style: HTMLStyleElement
let previousAttributes: [string, string][]

beforeEach(() => {
  previousAttributes = [...root.attributes].map(attribute => [attribute.name, attribute.value])
  style = document.createElement('style')
  style.textContent = ['base/tokens.css', 'themes/abd.css', 'themes/dark.css']
    .map(path => readFileSync(`src/styles/${path}`, 'utf8')).join('\n')
  document.head.append(style)
})
afterEach(() => {
  style.remove()
  for (const attribute of [...root.attributes]) root.removeAttribute(attribute.name)
  for (const [key, value] of previousAttributes) root.setAttribute(key, value)
})

function color(token: string) {
  const probe = document.createElement('span')
  probe.style.color = `var(${token})`
  document.body.append(probe)
  const value = getComputedStyle(probe).color
  probe.remove()
  expect(value).not.toBe('')
  return value
}

describe('A/B/D resolved day/night palettes', () => {
  it.each(['a', 'b', 'd'])('%s keeps its palette independent of material, categories and wallpaper', theme => {
    root.dataset.theme = theme
    const palette = () => ['--bg-page', '--bg-card', '--bg-popover', '--color-primary', '--text-primary', '--text-secondary']
      .map(color)
    root.dataset.colorScheme = 'light'
    const day = palette()
    root.dataset.colorScheme = 'dark'
    const night = palette()
    expect(night).not.toEqual(day)
    for (const material of ['ordinary', 'frosted']) {
      for (const categories of ['minimal', 'illustrated']) {
        for (const source of ['theme', 'user', 'none']) {
          root.dataset.surfaceMaterial = material
          root.dataset.categoryCardStyle = categories
          root.dataset.backgroundSource = source
          for (const scheme of ['light', 'dark', 'light']) {
            root.dataset.colorScheme = scheme
            expect(palette()).toEqual(scheme === 'light' ? day : night)
          }
        }
      }
    }
  })
})
