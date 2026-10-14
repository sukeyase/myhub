import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse } from '@vue/compiler-sfc'
import * as postcss from 'postcss'
import { describe, expect, it } from 'vitest'

function stylesheet(component: string): postcss.Root {
  const filename = resolve('src/components', component)
  const parsed = parse(readFileSync(filename, 'utf8'), { filename })
  expect(parsed.errors).toEqual([])
  const style = parsed.descriptor.styles.find(style => style.content.trim().length > 0)!
  const compiled = compileStyle({ filename, source: style.content, id: 'data-v-contract', scoped: true })
  expect(compiled.errors).toEqual([])
  return postcss.parse(compiled.code)
}

const card = stylesheet('recommendation/RecommendationCard.vue')
const shell = stylesheet('ui-shell/AdaptiveWorkspaceShell.vue')

function declarations(root: postcss.Root, selector: string): Record<string, string> {
  const result: Record<string, string> = {}
  root.walkRules(rule => {
    if (rule.selectors.includes(selector)) {
      rule.walkDecls(declaration => { result[declaration.prop] = declaration.value })
    }
  })
  expect(Object.keys(result).length, selector).toBeGreaterThan(0)
  return result
}
const scoped = (selector: string) => selector.replace(/^([^:]+)(.*)$/, '$1[data-v-contract]$2')
const embedded = (selector: string) => `.recommendation-card[data-v-contract] ${selector}`
const handle = `.adaptive-workspace-shell[data-resizable='true'] .adaptive-workspace-shell__resize-handle[data-v-contract]`

describe('Recommendation gallery theme and quiet interaction contract', () => {
  it('uses shared tokens in the default gallery rather than relying on context overrides', () => {
    expect(declarations(card, scoped('.recommendation-card'))).toMatchObject({
      background: 'var(--bg-card)', border: '1px solid var(--border-color)',
    })
    for (const selector of ['.rc-cover', '.rc-group-placeholder', '.rc-kind', '.rc-role-chip']) {
      expect(declarations(card, scoped(selector)).background).toBe('var(--bg-page)')
    }
    expect(declarations(card, scoped('.rc-title')).color).toBe('var(--text-primary)')
    for (const selector of ['.rc-cover-icon', '.rc-kind', '.rc-role-chip', '.rc-feedback-btn']) {
      expect(declarations(card, scoped(selector)).color).toBe('var(--text-secondary)')
    }
    expect(declarations(card, scoped('.rc-tag'))).toMatchObject({
      color: 'var(--color-primary)', background: 'var(--color-primary-soft)',
    })
  })

  it('keeps embedded reasons and expanded folder content on themed surfaces', () => {
    expect(declarations(card, embedded('.rec-reason-primary'))).toMatchObject({
      color: 'var(--text-primary)', background: 'var(--color-primary-soft)',
    })
    expect(declarations(card, embedded('.rfs-members')).background).toBe('var(--bg-card)')
    expect(declarations(card, embedded('.rfs-header')).background).toBe('var(--bg-page)')
    expect(declarations(card, embedded('.rfs-member-name')).color).toBe('var(--text-primary)')
    for (const selector of ['.rec-reason-secondary', '.rfs-title', '.rfs-member-role']) {
      expect(declarations(card, embedded(selector)).color).toBe('var(--text-secondary)')
    }
  })

  it('retains art dimensions and object fit without transforming or filtering the image', () => {
    expect(declarations(card, scoped('.rc-cover'))['aspect-ratio']).toBe('16 / 9')
    const image = declarations(card, scoped('.rc-cover-image'))
    expect(image).toMatchObject({ width: '100%', height: '100%', 'object-fit': 'cover' })
    expect(image.transform).toBeUndefined()
    expect(image.filter).toBeUndefined()
  })

  it('provides immediate hover and keyboard focus feedback without card lift or shadow tween', () => {
    expect(declarations(card, scoped('.recommendation-card')).transition).toBeUndefined()
    for (const selector of ['.recommendation-card:hover', '.recommendation-card:focus-within']) {
      const state = declarations(card, scoped(selector))
      expect(state['border-color']).toBe('var(--color-primary)')
      expect(state.transform).toBeUndefined()
      expect(state['box-shadow']).toBeUndefined()
    }
    for (const selector of ['.rc-title-select:focus-visible', '.rc-feedback-btn:focus-visible']) {
      expect(declarations(card, scoped(selector)).outline).toBe('2px solid var(--color-primary)')
    }
    expect(declarations(card, embedded('.rfs-expand:focus-visible')).outline).toBe('2px solid var(--color-primary)')
  })
})

describe('Workspace resize marker motion contract', () => {
  it('keeps a stable marker without layout interpolation or keyboard-focus movement', () => {
    const marker = declarations(shell, `${handle}::before`)
    expect(marker.height).toBe('2.5rem')
    expect(marker.transition).toBeUndefined()
    for (const state of ['hover', 'focus-visible']) {
      const feedback = declarations(shell, `${handle}:${state}::before`)
      expect(feedback.background).toBe('var(--color-primary)')
      expect(feedback.height).toBeUndefined()
      expect(feedback.transform).toBeUndefined()
      expect(feedback.transition).toBeUndefined()
    }
    expect(declarations(shell, `${handle}:focus-visible`).outline).toBe('0.1875rem solid var(--color-primary)')
  })
})
