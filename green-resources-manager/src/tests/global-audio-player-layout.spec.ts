import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse } from '@vue/compiler-sfc'
import postcss from 'postcss'

const source = readFileSync(resolve(__dirname, '../components/GlobalAudioPlayer.vue'), 'utf8')
const descriptor = parse(source).descriptor
const compiled = compileStyle({ source: descriptor.styles[0].content, filename: 'GlobalAudioPlayer.vue', id: 'audio-layout', scoped: false })
const css = postcss.parse(compiled.code)
// Structural responsive contracts, not a substitute for Chromium geometry QA.
function declarations(selector: string, width: number) {
  const result: Record<string, string> = {}
  css.walkRules(rule => {
    if (!rule.selectors.includes(selector)) return
    const parent = rule.parent
    if (parent?.type === 'atrule') {
      const limit = /audio-player \(max-width: (\d+)px\)/.exec(parent.params)
      if (parent.name !== 'container' || !limit || width > Number(limit[1])) return
    }
    rule.walkDecls(decl => { result[decl.prop] = decl.value })
  })
  return result
}

describe('audio player available-width layout contract', () => {
  it('reserves actual footer height in the existing main-surface flex column', () => {
    expect(compiled.errors).toEqual([])
    const root = declarations('.global-audio-player', 898)
    expect(root.position).toBe('relative')
    expect(root.flex).toBe('0 0 auto')
    expect(root.width).toBe('100%')
    expect(root.left).toBe('auto')
    expect(root.right).toBe('auto')
    expect(root.container).toBe('audio-player / inline-size')
    const app = readFileSync(resolve(__dirname, '../App.vue'), 'utf8')
    expect(app).toMatch(/<GlobalAudioPlayer[^>]+\/>\s*<\/div>/)
    expect(app).toMatch(/\.grm-desktop-frame__main-surface\s*\{[^}]*display: flex;[^}]*flex-direction: column;/)
    expect(app).toMatch(/\.grm-desktop-frame__content-body\s*\{[^}]*flex: 1 1 auto;[^}]*min-height: 0;/)
    expect(source).toContain('v-show="currentAudio || playlist.length > 0"')
    expect(declarations('.playlist-panel', 898).position).toBe('absolute')
    expect(declarations('.playlist-panel', 898).bottom).toBe('100%')
    const restore = declarations('.show-player-btn', 898)
    expect(restore.position).toBe('relative')
    expect(restore.margin).toBe('8px auto')
    expect(source).not.toContain('@media (max-width:')
  })

  it.each([
    [1178, 280, 2], [1178, 56, 0], [800, 280, 3], [800, 56, 2], [800, 0, 2], [600, 280, 4],
  ])('retains every control at viewport %i and navigation %i', (viewport, navigation, rows) => {
    const width = viewport - navigation
    const main = declarations('.player-main', width)
    if (!rows) { expect(main.display).toBe('flex'); return }
    expect(main.display).toBe('grid')
    expect(main['grid-template-columns']).toBe('minmax(0, 1fr) auto auto auto')
    const areas = [...main['grid-template-areas'].matchAll(/"([^"]+)"/g)].map(match => match[1].split(' '))
    expect(areas).toHaveLength(rows)
    expect(new Set(areas.flat())).toEqual(new Set(['info', 'controls', 'progress', 'volume', 'playlist', 'hide']))
    for (const [selector, area] of Object.entries({ '.audio-info': 'info', '.player-controls': 'controls', '.progress-section': 'progress', '.volume-section': 'volume', '.playlist-btn': 'playlist', '.hide-btn': 'hide' })) {
      expect(declarations(selector, width)['grid-area']).toBe(area)
      expect(declarations(selector, width).display).not.toBe('none')
    }
    expect(declarations('.audio-info', width)['min-width']).toBe('0')
    expect(declarations('.progress-section', width)['min-width']).toBe('0')
    expect(declarations('.progress-bar', width)['min-width']).toBe('60px')
    expect(declarations('.volume-bar', width)['min-width']).toBe('60px')
    expect(declarations('.playlist-panel', width)['max-width']).toBe('calc(100% - 24px)')
  })
})
