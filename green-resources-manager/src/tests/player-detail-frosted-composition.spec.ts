import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { parse as parseSfc, compileStyle } from '@vue/compiler-sfc'
import { parse } from 'postcss'

const components = ['GlobalAudioPlayer.vue', 'DetailPanel.vue', 'MediaGroupDetailPanel.vue', 'resource-library/ResourceLibraryContextContent.vue']
function materialRules(component: string) {
  const filename = `src/components/${component}`
  const { descriptor } = parseSfc(readFileSync(filename, 'utf8'))
  const style = descriptor.styles[descriptor.styles.length - 1]!
  const compiled = compileStyle({ filename, source: style.content, id: 'data-v-material', scoped: !!style.scoped })
  expect(compiled.errors).toEqual([])
  return parse(compiled.code)
}
function declaration(component: string, selector: string, property: string) {
  let result: string | undefined
  materialRules(component).walkRules(rule => {
    if (rule.selector.endsWith(selector)) rule.walkDecls(property, decl => { result = decl.value })
  })
  return result
}
describe('player and detail frosted composition', () => {
  it.each(components)('%s changes only explicitly frosted surfaces, without unscoped colors or foreground filters', component => {
    materialRules(component).walkRules(rule => {
      const selectors = rule.selectors.map(selector => selector.trim())
      for (const selector of selectors) {
        expect(selector).toMatch(/^:root\[data-surface-material="frosted"\] /)
        expect(selector).not.toMatch(/\.item-title|\.audio-title/)
        expect(selector).not.toMatch(/\.description-content|\.info-value|\.stat-value/)
      }
      rule.walkDecls(decl => {
        expect(decl.prop).not.toMatch(/^(opacity|filter|position|z-index|display)$/)
        expect(decl.value).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i)
      })
    })
  })
  it('removes opaque queue slabs while retaining the outer readable popup plane', () => {
    expect(declaration('GlobalAudioPlayer.vue', ':is(.player-main, .playlist-panel, .playlist-header)', 'background')).toBe('transparent')
    expect(declaration('GlobalAudioPlayer.vue', '.show-player-btn', 'backdrop-filter')).toBe('none')
    const source = readFileSync('src/components/GlobalAudioPlayer.vue', 'utf8')
    expect(source).toContain('background: var(--surface-popover-background, var(--bg-card, var(--bg-secondary)))')
  })
  it('keeps standalone details dense and embedded details blur-free', () => {
    expect(declaration('DetailPanel.vue', '.detail-content:not(.detail-content--embedded)', 'background')).toBe('var(--surface-popover-background)')
    expect(declaration('DetailPanel.vue', '.detail-content--embedded', 'backdrop-filter')).toBe('none')
    expect(declaration('DetailPanel.vue', '.detail-content--embedded', 'background')).toBe('transparent')
    expect(declaration('resource-library/ResourceLibraryContextContent.vue', '.resource-library-context__launch-config-content', 'background')).toBe('transparent')
    expect(declaration('MediaGroupDetailPanel.vue', '.mgdp-content', 'background')).toBe('var(--surface-popover-background)')
  })
})
