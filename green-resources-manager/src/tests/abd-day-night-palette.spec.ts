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

const bundledFrostedForeground = {
  a: { light: ['#071e2b', '#0d2635'], dark: ['#f9fcff', '#f1f7ff'] },
  b: { light: ['#181e13', '#1e2719'], dark: ['#fffff8', '#f5faee'] },
  d: { light: ['#091729', '#102238'], dark: ['#fcfdff', '#f3f7ff'] },
} as const

const bundledFrostedNightAccents = { a: '#85dcf5', b: undefined, d: '#b8bdff' } as const

describe('A/B/D resolved day/night palettes', () => {
  it.each(['a', 'b', 'd'] as const)('%s strengthens foregrounds over frosted bundled wallpaper', theme => {
    root.dataset.theme = theme
    const palette = () => ['--bg-page', '--bg-card', '--bg-popover', '--color-primary', '--text-primary', '--text-secondary']
      .map(color)
    for (const material of ['ordinary', 'frosted']) {
      root.dataset.surfaceMaterial = material
      root.dataset.backgroundSource = 'none'
      root.dataset.colorScheme = 'light'
      const day = palette()
      root.dataset.colorScheme = 'dark'
      const night = palette()
      expect(night).not.toEqual(day)
      for (const categories of ['minimal', 'illustrated']) {
        for (const source of ['theme', 'user', 'none']) {
          root.dataset.categoryCardStyle = categories
          root.dataset.backgroundSource = source
          for (const scheme of ['light', 'dark', 'light'] as const) {
            root.dataset.colorScheme = scheme
            const canonical = scheme === 'light' ? day : night
            const actual = palette()
            if (material === 'frosted' && source === 'theme') {
              expect(actual.slice(0, 3)).toEqual(canonical.slice(0, 3))
              expect(actual[3]).toBe(
                (scheme === 'dark' ? bundledFrostedNightAccents[theme] : undefined) ?? canonical[3],
              )
              expect(actual.slice(4)).toEqual(bundledFrostedForeground[theme][scheme])
            } else {
              expect(actual).toEqual(canonical)
            }
          }
        }
      }
    }
  })
})
