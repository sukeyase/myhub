import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { compileString } from 'sass'
import { parse, type Rule } from 'postcss'

const source = readFileSync('src/styles/components/surface-material.scss', 'utf8')
const css = parse(compileString(source).css)
const rules: Rule[] = []
css.walkRules(rule => { rules.push(rule) })
function props(rule: Rule) {
  const result: Record<string, string> = {}
  rule.walkDecls(decl => { result[decl.prop] = decl.value })
  return result
}
const find = (part: string) => rules.filter(rule => rule.selector.includes(part))

describe('selective reading and window glass composition', () => {
  it('limits blur to one local reading owner and an opened overlay, never canvas or chrome', () => {
    const blurred = rules.filter(rule => {
      const value = props(rule)['backdrop-filter']
      return value && value !== 'none'
    })
    expect(blurred).toHaveLength(2)
    const overlay = blurred.find(rule => rule.selector.includes('> .adaptive-workspace-shell__panel--overlay'))!
    expect(props(overlay).background).toBe('var(--surface-popover-background)')
    const reading = blurred.find(rule => rule.selector.includes('.media-card[data-type]'))!
    expect(reading.selector).toContain('.home-recent-strip > .home-recent-strip__item')
    expect(reading.selector).toContain('.home-package-card')
    expect(props(reading)).toEqual({ background: 'var(--surface-reading-background)', 'backdrop-filter': 'var(--surface-reading-filter)', '-webkit-backdrop-filter': 'var(--surface-reading-filter)' })
    expect(reading.selector).not.toMatch(/workspace|__cover|__preview|home-gallery/)
    for (const rule of blurred) expect(rule.selector).toContain(':root[data-surface-material=frosted]')
  })

  it('retains glass tokens for settings and popup owners with solid fallbacks', () => {
    const fallback = rules.find(rule => rule.selector === ':root[data-surface-material]')!
    expect(props(fallback)).toMatchObject({ '--surface-card-background': 'var(--bg-card)', '--surface-sheet-filter': 'none', '--surface-backdrop-filter': 'none' })
    const enabled = rules.find(rule => rule.selector === ':root[data-surface-material=frosted]')!
    expect(props(enabled)['--surface-popover-background']).toContain('88%')
    expect(props(enabled)['--surface-sheet-filter']).toContain('blur(18px)')
    expect(props(enabled)['--surface-reading-filter']).toContain('blur(18px)')
    expect(props(enabled)['--surface-reading-background']).toContain('44%')
    expect(props(fallback)['--surface-reading-filter']).toBe('none')
    expect(enabled.parent?.type).toBe('atrule')
  })

  it('keeps ordinary fallback and docked player unblurred and preserves badge colors', () => {
    expect(props(find('.media-card[data-type],')[0])['backdrop-filter']).toBe('none')
    expect(props(find('.global-audio-player:not')[0])['backdrop-filter']).toBe('none')
    expect(source).not.toContain('--media-card-surface:')
    expect(source).toContain('--media-card-cover-surface: transparent')
  })

  it('opens the main canvas without geometry or artwork preference mutations', () => {
    const forbidden = ['padding', 'margin', 'width', 'height', 'gap', '--workspace-gap', 'position', 'overflow', 'opacity', 'filter', '--theme-background-image']
    css.walkDecls(decl => { expect(forbidden).not.toContain(decl.prop) })
    expect(props(find('.resource-content:not(.drag-over)')[0])).toEqual({ background: 'transparent' })
    expect(find('[data-theme=d]')).toHaveLength(7)
    expect(source).not.toContain('!important')
  })

  it('removes persistent header pseudo-blur and nested rail/Home coats', () => {
    expect(props(find('.adaptive-workspace-shell__header::before')[0])).toEqual({ content: 'none' })
    const rail = find('.adaptive-workspace-shell__panel:not(')[0]
    expect(props(rail)).toMatchObject({ background: 'transparent', 'backdrop-filter': 'none' })
    const home = find(':is(.home-favorite-grid,')[0]
    expect(props(home)).toMatchObject({ background: 'transparent', 'backdrop-filter': 'none' })
    expect(props(find(':is(.grm-desktop-filter,')[0])['backdrop-filter']).toBe('none')
  })


  it('beats scoped opaque header rules without important and keeps D scene clearance inside the collection', () => {
    const header = find('> .adaptive-workspace-shell__header,')[0]
    expect(header.selector).toContain(').adaptive-workspace-shell > .adaptive-workspace-shell__header')
    expect(props(header)).toMatchObject({ background: 'transparent', 'backdrop-filter': 'none' })
    const scenic = find('[data-theme=d]')[0]
    expect(scenic.selector).toContain('[data-background-source=theme]')
    expect(scenic.selector).toContain('.generic-resource-workspace .resource-library-collection')
    expect(props(scenic)).toEqual({ 'inline-size': '100%', 'max-inline-size': 'max(420px, 100% - 220px)' })
    const collectionWidth = (available: number) => Math.min(available, Math.max(420, available - 220))
    // 1180px screenshot's 670px main content: keep two columns, free 220px.
    expect(collectionWidth(670)).toBe(450)
    // Around 800px windows the lane yields before the 380px grid interior.
    expect(collectionWidth(500)).toBe(420)
    expect(collectionWidth(420) - 40).toBe(380)
    expect(collectionWidth(390)).toBe(390)
  })

  it('keeps Home recent actions and favorites out of D artwork without narrowing search or the frame', () => {
    const homeSafe = find('.home-content > :is(.home-gallery, .grm-desktop-home-recent-section)')[0]
    expect(homeSafe.selector).toContain(':is([data-theme=a], [data-theme=b], [data-theme=d])[data-background-source=theme]')
    expect(props(homeSafe)).toEqual({ 'inline-size': '100%', 'max-inline-size': 'max(420px, 100% - 220px)' })
    const packageFlow = find('.home-content > .home-gallery--with-packages')[0]
    expect(props(packageFlow)).toEqual({ 'grid-template-columns': 'minmax(0, 1fr)' })
    const gridOwners = rules.filter(rule => 'grid-template-columns' in props(rule))
    expect(gridOwners).toEqual([packageFlow])
    expect(homeSafe.selector).not.toContain('home-search')
    expect(homeSafe.selector).not.toContain('adaptive-workspace-shell')
    const safeWidth = (available: number) => Math.min(available, Math.max(420, available - 220))
    expect(safeWidth(770)).toBe(550)
    expect(safeWidth(500)).toBe(420)
    expect(safeWidth(390)).toBe(390)
    // Existing favorite cards: two 165px tracks + 12px gap, 32px panel padding,
    // 2px border fit within the 420px floor without changing grid preferences.
    expect(420 - 32 - 2).toBeGreaterThanOrEqual(165 * 2 + 12)
  })

  it('bounds only narrow D theme Home chips without clipping their popup or changing search', () => {
    const chips = find('.home-content > .home-type-chips')[0]
    expect(chips.selector).toContain(':is([data-theme=a], [data-theme=b], [data-theme=d])[data-background-source=theme]')
    expect(chips.parent?.type).toBe('atrule')
    expect(chips.parent && 'params' in chips.parent ? chips.parent.params : '').toBe('(max-width: 900px)')
    expect(props(chips)).toEqual({ 'inline-size': '100%', 'max-inline-size': 'max(420px, 100% - 220px)' })
    expect(chips.selector).not.toContain('home-search')
    const safeWidth = (available: number) => Math.min(available, Math.max(420, available - 220))
    expect(safeWidth(670)).toBe(450)
    expect(safeWidth(390)).toBe(390)
    const component = readFileSync('src/components/home/HomeTypeChips.vue', 'utf8')
    expect(component).toContain('overflow-x: auto')
    expect(component).toContain('min-width: 0')
  })

  it('keeps caption material full-width and never stacks blur on its parent card', () => {
    const caption = find('.home-resource-card :is(.home-resource-card__info')[0]
    expect(caption.selector).toContain(':root[data-surface-material=frosted]')
    expect(props(caption)).toMatchObject({ background: 'transparent', 'backdrop-filter': 'none' })
    const stretch = find('.home-resource-card .home-resource-card__info').find(rule => 'align-self' in props(rule))!
    expect(props(stretch)).toEqual({ 'align-self': 'stretch' })
    const card = find('.media-card[data-type],')[0]
    expect(props(card)).toMatchObject({ background: 'var(--surface-content-background)', 'backdrop-filter': 'none' })
  })

  it('limits bundled character scene clearance to frosted while excluding user and None backgrounds', () => {
    const scene = find('[data-background-source=theme]').filter(rule => props(rule).background === 'transparent')
    expect(scene).toHaveLength(2)
    const safe = find('[data-background-source=theme]').filter(rule => 'max-inline-size' in props(rule))
    expect(safe).toHaveLength(3)
    const html = document.documentElement
    for (const theme of ['a', 'b', 'd']) {
      for (const material of ['ordinary', 'frosted']) {
        for (const background of ['theme', 'user', 'none']) {
          html.dataset.theme = theme
          html.dataset.surfaceMaterial = material
          html.dataset.backgroundSource = background
          for (const rule of [...scene, ...safe]) {
            // Match the common root gate independently of descendant geometry.
            const rootGate = rule.selector.slice(0, rule.selector.indexOf('[data-background-source=theme]') + '[data-background-source=theme]'.length)
            expect(html.matches(rootGate)).toBe(background === 'theme' && material === 'frosted')
          }
        }
      }
    }
    delete html.dataset.theme
    delete html.dataset.surfaceMaterial
    delete html.dataset.backgroundSource
    const dragSafe = scene.find(rule => rule.selector.includes('.resource-content'))!
    expect(dragSafe.selector).toContain('.resource-content:not(.drag-over):hover')
    expect(props(dragSafe)).toEqual({ background: 'transparent' })
    expect(scene.every(rule => !rule.selector.includes('media-card'))).toBe(true)
    expect(props(rules.find(rule => rule.selector === ':root[data-surface-material]')!)['--surface-content-background']).toBe('var(--bg-card)')
  })

  it('joins caption corners without root clipping and retains accessible title scaling', () => {
    const caption = find('> .media-info').find(rule => 'border-end-start-radius' in props(rule))!
    expect(props(caption)).toMatchObject({ 'align-self': 'stretch', 'box-sizing': 'border-box', 'border-end-start-radius': 'calc(var(--media-card-radius) - 1px)', 'border-end-end-radius': 'calc(var(--media-card-radius) - 1px)' })
    expect(props(caption)).not.toHaveProperty('backdrop-filter')
    const title = find('> .media-info > .media-title')[0]
    expect(props(title)['font-size']).toContain('clamp(')
    expect(props(title)['font-size']).toContain('var(--font-size-base, 0.875rem) * 1.15')
    expect(props(title)).not.toHaveProperty('line-clamp')
    const colors = rules.filter(rule => 'color' in props(rule))
    expect(colors).toHaveLength(1)
    expect(colors[0].selector).toContain('[data-background-source=theme]')
    expect(colors[0].selector).toContain('.app-page-header__desc')
    expect(props(colors[0])).toEqual({ color: 'var(--text-primary)' })
  })

  it('uses translucent day/night card tint with exactly one blur plane per card', () => {
    const dark = rules.find(rule => rule.selector === ':root[data-surface-material=frosted][data-color-scheme=dark]')!
    expect(props(dark)['--surface-reading-background']).toContain('40%')
    expect(dark.parent?.type).toBe('atrule')
    const nested = find('.home-package-card :is(')[0]
    expect(props(nested)).toEqual({ background: 'transparent', 'backdrop-filter': 'none', '-webkit-backdrop-filter': 'none' })
    expect(nested.selector).not.toContain('img')
  })

  it('describes selective local glass in every locale without changing the stored key', () => {
    const expected = { 'zh-CN': '毛玻璃与角色背景', 'zh-TW': '毛玻璃與角色背景', en: 'Glass and character background', ja: 'すりガラスとキャラクター背景' }
    for (const [locale, title] of Object.entries(expected)) {
      const strings = JSON.parse(readFileSync(`src/locales/${locale}/settings.json`, 'utf8'))
      expect(strings.surfaceMaterial.title).toBe(title)
      expect(strings.surfaceMaterial.description).toBeTruthy()
    }
  })
})
