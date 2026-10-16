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
  it('limits blur to one local reading owner and an opened overlay, never the content canvas', () => {
    const blurred = rules.filter(rule => {
      const value = props(rule)['backdrop-filter']
      return value && value !== 'none'
    })
    expect(blurred).toHaveLength(3)
    const overlay = blurred.find(rule => rule.selector.includes('> .adaptive-workspace-shell__panel--overlay'))!
    expect(props(overlay).background).toBe('var(--surface-popover-background)')
    const reading = blurred.find(rule => rule.selector.includes('.media-card[data-type]'))!
    expect(reading.selector).toContain('.home-recent-strip > .home-recent-strip__item')
    expect(reading.selector).toContain('.home-package-card')
    expect(props(reading)).toEqual({ background: 'var(--surface-reading-background)', 'backdrop-filter': 'var(--surface-reading-filter)', '-webkit-backdrop-filter': 'var(--surface-reading-filter)' })
    expect(reading.selector).not.toMatch(/workspace|__cover|__preview|home-gallery/)
    const bars = blurred.find(rule => rule.selector.includes('.grm-desktop-folder-breadcrumb'))!
    expect(bars.selector).toContain('.fun-pagination)')
    expect(bars.selector).not.toMatch(/__main|__panel|resource-content/)
    expect(props(bars)['backdrop-filter']).toBe('var(--surface-reading-filter)')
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
    expect(scene).toHaveLength(3)
    const safe = find('[data-background-source=theme]').filter(rule => 'max-inline-size' in props(rule))
    expect(safe).toHaveLength(5)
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
    expect(colors).toHaveLength(2)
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


describe('scene-safe footer and full-width control bars', () => {
  const lane = find('.generic-resource-workspace .fun-pagination').find(rule => 'max-inline-size' in props(rule))!
  const localMaterial = find('.grm-desktop-folder-breadcrumb,').find(rule => props(rule)['backdrop-filter'] !== 'none')!
  const contrast = find('.resource-library-folder-tree__state').find(rule => 'color' in props(rule))!

  it('shares collection clearance without touching grid sizing or adding a scene layer', () => {
    expect(props(lane)).toEqual({ 'inline-size': '100%', 'max-inline-size': 'max(420px, 100% - 220px)', 'box-sizing': 'border-box' })
    const collection = find('.generic-resource-workspace .resource-library-collection').find(rule => 'max-inline-size' in props(rule))!
    expect(props(lane)['max-inline-size']).toBe(props(collection)['max-inline-size'])
    const safeWidth = (available: number) => Math.min(available, Math.max(420, available - 220))
    expect(safeWidth(950)).toBe(730)
    expect(safeWidth(670)).toBe(450)
    expect(safeWidth(390)).toBe(390)
    expect(props(lane)).not.toHaveProperty('background')
    expect(props(lane)).not.toHaveProperty('backdrop-filter')
    expect(props(lane)).not.toHaveProperty('overflow')
    const library = readFileSync('src/styles/components/library-shell.scss', 'utf8')
    expect(library).toContain('min-height: 2.75rem')
    expect(library).toContain('flex-wrap: wrap')
  })

  it('matches only local owners and preserves errors, disabled controls, other materials and backgrounds', () => {
    const original = [...document.documentElement.attributes].map(attr => [attr.name, attr.value])
    const host = document.createElement('div')
    host.innerHTML = `<div class="generic-resource-workspace"><div class="fun-pagination">
      <div class="fun-pagination__info"><span class="fun-pagination__info-range">1 item</span></div>
      <div class="fun-pagination__controls"><button class="fun-pagination__button">Next</button><button class="fun-pagination__button" disabled>Previous</button></div>
      </div><span class="resource-library-folder-tree__row-meta resource-library-folder-tree__row-meta--error">Error</span></div>
      <nav class="grm-desktop-folder-breadcrumb"><button class="grm-desktop-folder-breadcrumb__item breadcrumb-item--recovered">Recovered</button></nav>`
    document.body.append(host)
    try {
      for (const theme of ['a', 'b', 'd', 'dark']) for (const material of ['frosted', 'ordinary']) for (const background of ['theme', 'user', 'none']) {
        document.documentElement.dataset.theme = theme
        document.documentElement.dataset.surfaceMaterial = material
        document.documentElement.dataset.backgroundSource = background
        // Fresh nodes avoid happy-dom's cached ancestor selector matches.
        const fixture = host.cloneNode(true) as HTMLElement
        document.body.append(fixture)
        const enabled = ['a', 'b', 'd'].includes(theme) && material === 'frosted' && background === 'theme'
        expect(fixture.querySelector('.fun-pagination')!.matches(lane.selector)).toBe(enabled)
        expect(fixture.querySelector('.fun-pagination__info')!.matches(localMaterial.selector)).toBe(false)
        expect(fixture.querySelector('.fun-pagination__controls')!.matches(localMaterial.selector)).toBe(false)
        expect(fixture.querySelector('.fun-pagination')!.matches(localMaterial.selector)).toBe(enabled)
        expect(fixture.querySelector('.fun-pagination__info-range')!.matches(contrast.selector)).toBe(enabled)
        expect(fixture.querySelector('.fun-pagination__button:not(:disabled)')!.matches(contrast.selector)).toBe(enabled)
        expect(fixture.querySelector('.fun-pagination__button:disabled')!.matches(contrast.selector)).toBe(false)
        expect(fixture.querySelector('.resource-library-folder-tree__row-meta--error')!.matches(contrast.selector)).toBe(false)
        expect(fixture.querySelector('.breadcrumb-item--recovered')!.matches(contrast.selector)).toBe(false)
        fixture.remove()
      }
      expect(props(localMaterial).background).toBe('var(--surface-chrome-background)')
      expect(props(contrast)).toEqual({ color: 'var(--text-primary)' })
      expect(localMaterial.selector).not.toMatch(/media-info|search|img/)
    } finally {
      host.remove()
      for (const attr of [...document.documentElement.attributes]) document.documentElement.removeAttribute(attr.name)
      for (const [name, value] of original) document.documentElement.setAttribute(name, value)
    }
  })
})


describe('full-width scene navigation and control rows', () => {
  const material = rules.find(rule => rule.selector.includes('.grm-desktop-folder-breadcrumb,') && props(rule)['backdrop-filter'] !== 'none')!
  it('assigns material to complete rows and leaves inner groups transparent', () => {
    expect(props(material)).toEqual({
      'inline-size': '100%', 'min-inline-size': '0', 'box-sizing': 'border-box',
      background: 'var(--surface-chrome-background)', 'border-color': 'var(--surface-border-color)',
      'border-radius': '0', 'box-shadow': 'none',
      'backdrop-filter': 'var(--surface-reading-filter)', '-webkit-backdrop-filter': 'var(--surface-reading-filter)',
    })
    expect(source).not.toContain('fit-content')
    const inner = rules.find(rule => rule.selector.includes(':is(.app-page-header__leading, .grm-desktop-toolbar__group'))!
    expect(props(inner)).toEqual({ background: 'transparent', 'backdrop-filter': 'none', '-webkit-backdrop-filter': 'none' })
    const rootLane = find('.grm-desktop-folder-window-page__root-nav').find(rule => 'max-inline-size' in props(rule))!
    expect(props(rootLane)['max-inline-size']).toBe('max(420px, 100% - 220px)')
    const breadcrumbTarget = find('.grm-desktop-folder-breadcrumb__item').find(rule => 'min-block-size' in props(rule))!
    expect(props(breadcrumbTarget)['min-block-size']).toBe('2.75rem')
    for (const path of ['src/components/resource-library/ResourceFilterSummary.vue', 'src/styles/components/library-shell.scss']) {
      const controls = readFileSync(path, 'utf8')
      expect(controls).toContain('min-height: 2.75rem')
      expect(controls).toContain('flex-wrap: wrap')
    }
  })

  it('matches full row owners only in bundled frosted scenes, including both color schemes', () => {
    const original = [...document.documentElement.attributes].map(attr => [attr.name, attr.value])
    try {
      for (const theme of ['a', 'b', 'd', 'dark']) for (const mode of ['frosted', 'ordinary']) for (const background of ['theme', 'user', 'none']) for (const colorScheme of ['light', 'dark']) {
        Object.assign(document.documentElement.dataset, { theme, surfaceMaterial: mode, backgroundSource: background, colorScheme })
        const host = document.createElement('div')
        host.innerHTML = `<div class="grm-desktop-folder-window-page"><nav class="grm-desktop-folder-breadcrumb"></nav><section class="generic-resource-workspace adaptive-workspace-shell"><header class="adaptive-workspace-shell__header"><div class="app-page-header__leading"></div></header><main class="adaptive-workspace-shell__main"><nav class="library-page-frame__categories"><div class="resource-filter-summary__tag-options"><h3></h3></div></nav><div class="grm-desktop-toolbar"><div class="grm-desktop-toolbar__group"></div></div><div class="resource-content"></div><div class="fun-pagination"><div class="fun-pagination__info"></div></div></main></section><div class="grm-desktop-folder-window-page__root-nav"><button class="grm-desktop-folder-window-page__root-button"></button></div></div>`
        document.body.append(host)
        try {
          const enabled = ['a', 'b', 'd'].includes(theme) && mode === 'frosted' && background === 'theme'
          for (const selector of ['.grm-desktop-folder-breadcrumb', '.adaptive-workspace-shell__header', '.library-page-frame__categories', '.grm-desktop-toolbar', '.fun-pagination', '.grm-desktop-folder-window-page__root-nav']) expect(host.querySelector(selector)!.matches(material.selector)).toBe(enabled)
          for (const selector of ['.grm-desktop-folder-window-page', '.app-page-header__leading', '.resource-filter-summary__tag-options', 'h3', '.grm-desktop-toolbar__group', '.fun-pagination__info', '.adaptive-workspace-shell__main', '.resource-content', '.grm-desktop-folder-window-page__root-button']) expect(host.querySelector(selector)!.matches(material.selector)).toBe(false)
        } finally { host.remove() }
      }
    } finally {
      for (const attr of [...document.documentElement.attributes]) document.documentElement.removeAttribute(attr.name)
      for (const [name, value] of original) document.documentElement.setAttribute(name, value)
    }
  })
})
