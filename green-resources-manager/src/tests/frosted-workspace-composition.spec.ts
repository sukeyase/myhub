import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { compileString } from 'sass'
import { parse, type Rule } from 'postcss'
import { parse as parseSfc } from '@vue/compiler-sfc'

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
    const workbenchLayer = blurred.find(rule =>
      rule.selector.includes('.generic-resource-workspace')
      && rule.selector.includes('::before')
      && props(rule)['backdrop-filter'] === 'var(--grv-workbench-filter, none)',
    )!
    expect(workbenchLayer.selector).toContain('.library-page-frame')
    expect(workbenchLayer.selector).toContain('.grv-left-column')
    expect(workbenchLayer.selector).toContain('.adaptive-workspace-shell__panel--right:not(.adaptive-workspace-shell__panel--overlay)')
    expect(workbenchLayer.selector).not.toContain('.grv-right-context-panel')
    expect(workbenchLayer.selector).not.toContain('data-reading-surface=module')
    expect(props(workbenchLayer)).toMatchObject({
      background: 'var(--grv-workbench-background, var(--bg-card))',
      'backdrop-filter': 'var(--grv-workbench-filter, none)',
      '-webkit-backdrop-filter': 'var(--grv-workbench-filter, none)',
    })
    const viewStyles = readFileSync('src/components/myhub-resource-view/MyhubResourceView.scss', 'utf8')
    expect(viewStyles).toMatch(/\.grv-left-column::before[\s\S]*?pointer-events:\s*none/)
    expect(blurred.some(rule =>
      rule.selector.trim().endsWith('.generic-resource-workspace.adaptive-workspace-shell'),
    )).toBe(false)
    const overlay = blurred.find(rule => rule.selector.includes('> .adaptive-workspace-shell__panel--overlay'))!
    expect(props(overlay)).toMatchObject({
      background: 'var(--surface-sheet-background)',
      'backdrop-filter': 'var(--surface-sheet-filter)',
    })
    const leftOverlayInner = rules.find(rule =>
      rule.selector.includes('.adaptive-workspace-shell__panel--overlay')
      && rule.selector.includes('.grv-left-column::before')
      && props(rule).content === 'none',
    )!
    expect(leftOverlayInner).toBeDefined()
    const reading = blurred.find(rule => rule.selector.includes('.media-card[data-type]'))!
    expect(reading.selector).toContain('.home-recent-strip > .home-recent-strip__item')
    expect(reading.selector).toContain('.home-package-card')
    expect(props(reading)).toEqual({ background: 'var(--surface-reading-background)', 'backdrop-filter': 'var(--surface-reading-filter)', '-webkit-backdrop-filter': 'var(--surface-reading-filter)' })
    expect(reading.selector).not.toMatch(/workspace|__cover|__preview|home-gallery/)
    const bars = blurred.find(rule => rule.selector.includes('.grm-desktop-folder-breadcrumb'))!
    expect(bars.selector).toContain('.adaptive-workspace-shell__header')
    expect(bars.selector).not.toMatch(/__main|__panel|resource-content|fun-pagination|library-page-frame__categories/)
    expect(props(bars)['backdrop-filter']).toBe('var(--surface-sheet-filter)')
    expect(blurred.some(rule => rule.selector.includes(':root[data-surface-material=frosted]'))).toBe(true)
  })

  it('retains glass tokens for settings and popup owners with solid fallbacks', () => {
    const fallback = rules.find(rule => rule.selector === ':root[data-surface-material]')!
    expect(props(fallback)).toMatchObject({ '--surface-card-background': 'var(--bg-card)', '--surface-sheet-filter': 'none', '--surface-backdrop-filter': 'none' })
    const enabled = rules.find(rule => rule.selector === ':root[data-surface-material=frosted]')!
    expect(props(enabled)['--surface-popover-background']).toContain('88%')
    expect(props(enabled)['--surface-sheet-filter']).toBe('var(--frosted-sheet-filter, blur(20px) saturate(165%))')
    expect(props(enabled)['--surface-reading-filter']).toBe('var(--surface-backdrop-filter)')
    expect(props(enabled)['--surface-reading-background']).toBe('var(--surface-card-background)')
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


  it('beats scoped opaque header rules and keeps scene labels readable without narrowing content', () => {
    const header = find('> .adaptive-workspace-shell__header,')[0]
    expect(header.selector).toContain(').adaptive-workspace-shell > .adaptive-workspace-shell__header')
    expect(props(header)).toMatchObject({ background: 'transparent', 'backdrop-filter': 'none' })
    const labels = find('.fun-pagination__info-text').find(rule => 'color' in props(rule))!
    expect(labels.selector).toContain('[data-theme=d]')
    expect(labels.selector).toContain('[data-background-source=theme]')
    expect(props(labels)).toEqual({ color: 'var(--text-primary)' })
    expect(source).not.toContain('220px')
  })

  it('keeps Home card material while leaving package-grid geometry with its container query', () => {
    const packageFlow = find('.home-content > .home-gallery--with-packages')
    expect(packageFlow).toEqual([])
    const homeReading = find('.home-package-card').find(rule => props(rule).background === 'var(--surface-reading-background)')!
    expect(homeReading.selector).toContain(':root[data-surface-material=frosted]')
    expect(props(homeReading)).toMatchObject({
      background: 'var(--surface-reading-background)',
      'backdrop-filter': 'var(--surface-reading-filter)',
    })
    const homeLayoutRules = rules.filter(rule =>
      rule.selector.includes(':root[data-surface-material=frosted]')
      && /\.home-content|\.home-gallery|\.home-favorite-grid/.test(rule.selector)
      && ['inline-size', 'max-inline-size', 'grid-template-columns'].some(property => property in props(rule)),
    )
    expect(homeLayoutRules).toEqual([])
  })

  it('keeps material out of the Home chip rail and moves unfitted chips into a keyboard-accessible menu', () => {
    expect(find('.home-content > .home-type-chips')).toEqual([])
    const component = readFileSync('src/components/home/HomeTypeChips.vue', 'utf8')
    const { descriptor } = parseSfc(component)
    const chipStyles = parse(descriptor.styles[0].content)
    const railRules: Rule[] = []
    chipStyles.walkRules('.home-type-chips__scroll', rule => { railRules.push(rule) })
    expect(railRules).toHaveLength(1)
    expect(props(railRules[0])).toMatchObject({
      'flex-wrap': 'nowrap',
      overflow: 'clip',
      'min-width': '0',
    })
    expect(props(railRules[0])).not.toHaveProperty('overflow-x')

    const template = descriptor.template!.content
    expect(template).toContain('class="home-type-chips__measure-clip" aria-hidden="true" inert')
    expect(template).toMatch(/ref="railRef"[^>]*>\s*<button\s+v-for="chip in visibleChips"/)
    expect(template).toMatch(/role="menu"[\s\S]*?@keydown="handleOverflowNavigation"[\s\S]*?v-for="chip in overflowChips"[\s\S]*?role="menuitemradio"/)
    expect(template).toContain('aria-haspopup="menu"')
    expect(template).toContain('@keydown.down.prevent="openOverflow(\'first\')"')
    expect(template).toContain('@keydown.up.prevent="openOverflow(\'last\')"')
    expect(template).toContain('@keydown.esc="handleOverflowEscape"')

    const script = descriptor.scriptSetup!.content
    expect(script).toContain('rail.getBoundingClientRect().width')
    expect(script).toContain('if (occupied > width) break')
    expect(script).toContain('observer.observe(railRef.value)')
    expect(script).toContain('observer.observe(measureRef.value)')
    expect(script).toContain('mainChips.value.slice(0, visibleCount.value)')
    expect(script).toContain('!visibleChips.value.includes(chip)')
  })

  it('keeps caption material full-width and never stacks blur on its parent card', () => {
    const caption = find('.home-resource-card :is(.home-resource-card__info')[0]
    expect(caption.selector).toContain(':root[data-surface-material=frosted]')
    expect(props(caption)).toMatchObject({ background: 'transparent', 'backdrop-filter': 'none' })
    const captionRules = find('.home-resource-card').filter(rule => rule.selector.includes('.home-resource-card__info'))
    for (const rule of captionRules) {
      expect(props(rule)).not.toHaveProperty('align-self')
      expect(props(rule)).not.toHaveProperty('padding')
      expect(props(rule)).not.toHaveProperty('font-size')
    }
    const card = find('.media-card[data-type],')[0]
    expect(props(card)).toMatchObject({ background: 'var(--surface-content-background)', 'backdrop-filter': 'none' })
  })

  it('keeps bundled scene paint scoped to frosted while leaving content geometry unchanged', () => {
    const scene = find('[data-background-source=theme]').filter(rule => props(rule).background === 'transparent')
    expect(scene.length).toBeGreaterThan(0)
    const sceneTargets = [
      '.generic-resource-workspace', '.home-workspace-shell__workspace',
      '.adaptive-workspace-shell__main', '.adaptive-workspace-shell__panel:not(.adaptive-workspace-shell__panel--overlay)',
      '.grm-desktop-filter', '.resource-context-panel', '.resource-library-folder-tree',
      '.resource-library-context__section', '.resource-content',
    ]
    expect(scene.every(rule =>
      sceneTargets.some(target => rule.selector.includes(target))
      && !rule.selector.includes('media-card')
      && !rule.selector.includes('img'),
    )).toBe(true)
    expect(scene.some(rule => rule.selector.includes(':root[data-surface-material=frosted]'))).toBe(true)
    expect(scene.some(rule => rule.selector.includes(':root[data-surface-material=ordinary]'))).toBe(true)
    expect(scene.some(rule => rule.selector.includes('.resource-content:not(.drag-over)'))).toBe(true)
    const themeLabels = find('[data-background-source=theme]').filter(rule => 'color' in props(rule))
    expect(themeLabels.length).toBeGreaterThan(0)
    const safeTargets = [
      '.resource-library-collection', '.home-gallery', '.home-type-chips',
      '.grm-desktop-home-recent-section', '.resources-grid', '.fun-pagination',
    ]
    const materialGeometry = rules.filter(rule =>
      rule.selector.includes(':root[data-surface-material=frosted]')
      && safeTargets.some(target => rule.selector.includes(target))
      && ['inline-size', 'max-inline-size', 'grid-template-columns'].some(property => property in props(rule)),
    )
    expect(materialGeometry).toEqual([])
    const html = document.documentElement
    for (const theme of ['a', 'b', 'd']) {
      for (const material of ['ordinary', 'frosted']) {
        for (const background of ['theme', 'user', 'none']) {
          html.dataset.theme = theme
          html.dataset.surfaceMaterial = material
          html.dataset.backgroundSource = background
          for (const rule of [...scene, ...themeLabels]) {
            // Match the common root gate independently of content geometry.
            const rootGate = rule.selector.slice(0, rule.selector.indexOf('[data-background-source=theme]') + '[data-background-source=theme]'.length)
            const materialGate = rootGate.includes('[data-surface-material=ordinary]') ? 'ordinary' : 'frosted'
            expect(html.matches(rootGate)).toBe(background === 'theme' && material === materialGate)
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

  it('keeps caption corners as paint and leaves title scaling with the card typography owner', () => {
    const caption = find('> .media-info').find(rule => 'border-end-start-radius' in props(rule))!
    expect(props(caption)).toEqual({
      'border-end-start-radius': 'calc(var(--media-card-radius) - 1px)',
      'border-end-end-radius': 'calc(var(--media-card-radius) - 1px)',
    })
    expect(props(caption)).not.toHaveProperty('backdrop-filter')
    const titleOverrides = find('> .media-info > .media-title').filter(rule => 'font-size' in props(rule))
    expect(titleOverrides).toEqual([])
    const mediaCard = readFileSync('src/styles/components/media-card.scss', 'utf8')
    expect(mediaCard).toMatch(/font-size:\s*clamp\(var\(--font-size-base,\s*0\.875rem\),\s*calc\(var\(--font-size-card-title,\s*0\.9375rem\)\s*\*\s*\(0\.3\s*\+\s*0\.7\s*\*\s*var\(--card-scale,\s*1\)\)\),\s*calc\(var\(--font-size-card-title,\s*0\.9375rem\)\s*\*\s*1\.12\)\);/)
    const colors = rules.filter(rule => 'color' in props(rule))
    expect(colors).toHaveLength(2)
    expect(colors[0].selector).toContain('[data-background-source=theme]')
    expect(colors[0].selector).toContain('.app-page-header__desc')
    expect(props(colors[0])).toEqual({ color: 'var(--text-primary)' })
    expect(rules.filter(rule => rule.selector.includes('.grm-desktop-toolbar__layout .scale-label'))).toEqual([])
  })

  it('uses translucent day/night card tint with exactly one blur plane per card', () => {
    const material = rules.find(rule => rule.selector === ':root[data-surface-material=frosted]'
      && '--surface-card-background' in props(rule))!
    expect(props(material)['--surface-card-background']).toContain('var(--frosted-card-opacity, 72%)')
    expect(material.parent?.type).toBe('atrule')
    const nested = find('.home-package-card :is(')[0]
    expect(props(nested)).toEqual({ background: 'transparent', 'backdrop-filter': 'none', '-webkit-backdrop-filter': 'none' })
    expect(nested.selector).not.toContain('img')
  })

  it('describes selective local glass in every locale without changing the stored key', () => {
    const expected = { 'zh-CN': '局部毛玻璃', 'zh-TW': '局部毛玻璃', en: 'Local glass surfaces', ja: 'コンテンツ領域のすりガラス' }
    for (const [locale, title] of Object.entries(expected)) {
      const strings = JSON.parse(readFileSync(`src/locales/${locale}/settings.json`, 'utf8'))
      expect(strings.surfaceMaterial.title).toBe(title)
      expect(strings.surfaceMaterial.description).toBeTruthy()
    }
  })
})


describe('scene-safe footer and full-width control bars', () => {
  const localMaterial = find('.grm-desktop-folder-breadcrumb,').find(rule => props(rule)['backdrop-filter'] !== 'none')!
  const contrast = find('.resource-library-folder-tree__state').find(rule => 'color' in props(rule))!

  it('keeps footer paint local and leaves collection and control-row sizing with their base owners', () => {
    const geometry = ['inline-size', 'max-inline-size', 'min-inline-size', 'box-sizing']
    const affectedRows = rules.filter(rule =>
      ['.resource-library-collection', '.fun-pagination', '.grm-desktop-folder-window-page__root-nav']
        .some(subject => rule.selector.includes(subject))
      && geometry.some(property => property in props(rule)),
    )
    expect(affectedRows).toEqual([])
    expect(localMaterial.selector).toContain('.grm-desktop-folder-breadcrumb')
    expect(localMaterial.selector).not.toMatch(/library-page-frame__categories|grm-desktop-toolbar|fun-pagination/)
    expect(props(localMaterial)).toMatchObject({
      background: 'var(--surface-chrome-background)',
      'backdrop-filter': 'var(--surface-sheet-filter)',
    })
    const library = readFileSync('src/styles/components/library-shell.scss', 'utf8')
    expect(library).toContain('min-height: 2.75rem')
    expect(library).toContain('flex-wrap: wrap')
  })

  it('matches only local owners and preserves errors, disabled controls, other materials and backgrounds', () => {
    const original = [...document.documentElement.attributes].map(attr => [attr.name, attr.value])
    const host = document.createElement('div')
    host.innerHTML = `<section class="generic-resource-workspace adaptive-workspace-shell"><header class="adaptive-workspace-shell__header"></header><div class="fun-pagination">
      <div class="fun-pagination__info"><span class="fun-pagination__info-range">1 item</span></div>
      <div class="fun-pagination__controls"><button class="fun-pagination__button">Next</button><button class="fun-pagination__button" disabled>Previous</button></div>
      </div><span class="resource-library-folder-tree__row-meta resource-library-folder-tree__row-meta--error">Error</span></section>
      <div class="grm-desktop-folder-window-page"><nav class="grm-desktop-folder-breadcrumb"><button class="grm-desktop-folder-breadcrumb__item breadcrumb-item--recovered">Recovered</button></nav></div>`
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
        expect(fixture.querySelector('.adaptive-workspace-shell__header')!.matches(localMaterial.selector)).toBe(enabled)
        expect(fixture.querySelector('.grm-desktop-folder-breadcrumb')!.matches(localMaterial.selector)).toBe(enabled)
        expect(fixture.querySelector('.fun-pagination')!.matches(localMaterial.selector)).toBe(false)
        expect(fixture.querySelector('.fun-pagination__info')!.matches(localMaterial.selector)).toBe(false)
        expect(fixture.querySelector('.fun-pagination__controls')!.matches(localMaterial.selector)).toBe(false)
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


describe('scene navigation and control-row material without material-owned geometry', () => {
  const material = rules.find(rule => rule.selector.includes('.grm-desktop-folder-breadcrumb,') && props(rule)['backdrop-filter'] !== 'none')!
  it('assigns material to complete rows and leaves inner groups transparent', () => {
    expect(props(material)).toEqual({
      background: 'var(--surface-chrome-background)', 'border-color': 'var(--surface-border-color)',
      'border-radius': '0', 'box-shadow': 'var(--surface-sheet-shadow)',
      'background-image': 'var(--surface-sheet-highlight)',
      'backdrop-filter': 'var(--surface-sheet-filter)', '-webkit-backdrop-filter': 'var(--surface-sheet-filter)',
    })
    expect(source).not.toContain('fit-content')
    const inner = rules.find(rule => rule.selector.includes(':is(.app-page-header__leading, .grm-desktop-toolbar__group'))!
    expect(props(inner)).toEqual({ background: 'transparent', 'backdrop-filter': 'none', '-webkit-backdrop-filter': 'none' })
    const rootNavPaint = find('.grm-desktop-folder-window-page__root-nav')
      .find(rule => props(rule).background === 'var(--surface-chrome-background)')!
    for (const property of ['inline-size', 'min-inline-size', 'max-inline-size', 'box-sizing']) {
      expect(props(rootNavPaint)).not.toHaveProperty(property)
    }
    expect(find('.grm-desktop-folder-breadcrumb__item').filter(rule => 'min-block-size' in props(rule))).toEqual([])
    const summary = readFileSync('src/components/resource-library/ResourceFilterSummary.vue', 'utf8')
    const summaryStyle = parse(parseSfc(summary).descriptor.styles[0]!.content)
    const tagToggle = summaryStyle.nodes.find((node): node is Rule =>
      node.type === 'rule' && node.selector.endsWith('.resource-filter-summary__tag-toggle'),
    )!
    expect(props(tagToggle)).toMatchObject({
      'min-height': 'var(--tag-toggle-height, var(--button-height))',
      'white-space': 'normal',
    })
    const coarseToggleRules: Rule[] = []
    summaryStyle.walkAtRules('media', media => {
      if (media.params !== '(pointer: coarse)') return
      media.walkRules(rule => {
        if (rule.selector.endsWith('.resource-filter-summary__tag-toggle')) coarseToggleRules.push(rule)
      })
    })
    expect(coarseToggleRules).toHaveLength(1)
    expect(props(coarseToggleRules[0]!)).toHaveProperty('--tag-toggle-height', '44px')
    const libraryShell = readFileSync('src/styles/components/library-shell.scss', 'utf8')
    expect(libraryShell).toContain('min-height: 2.75rem')
    expect(libraryShell).toContain('flex-wrap: wrap')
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
          for (const selector of ['.grm-desktop-folder-breadcrumb', '.adaptive-workspace-shell__header', '.grm-desktop-folder-window-page__root-nav']) expect(host.querySelector(selector)!.matches(material.selector)).toBe(enabled)
          for (const selector of ['.grm-desktop-folder-window-page', '.app-page-header__leading', '.library-page-frame__categories', '.resource-filter-summary__tag-options', 'h3', '.grm-desktop-toolbar', '.grm-desktop-toolbar__group', '.fun-pagination', '.fun-pagination__info', '.adaptive-workspace-shell__main', '.resource-content', '.grm-desktop-folder-window-page__root-button']) expect(host.querySelector(selector)!.matches(material.selector)).toBe(false)
        } finally { host.remove() }
      }
    } finally {
      for (const attr of [...document.documentElement.attributes]) document.documentElement.removeAttribute(attr.name)
      for (const [name, value] of original) document.documentElement.setAttribute(name, value)
    }
  })
})


describe('resource workbench local module composition', () => {
  const moduleRootTarget = '.generic-resource-workspace.adaptive-workspace-shell'
  const rootLayout = rules.find(rule =>
    rule.selector === ':root[data-surface-material] .generic-resource-workspace.adaptive-workspace-shell',
  )!
  const workbenchSurface = rules.find(rule =>
    rule.selector.includes('.generic-resource-workspace')
    && rule.selector.includes('.library-page-frame')
    && rule.selector.includes('.grv-left-column')
    && rule.selector.includes('.adaptive-workspace-shell__panel--right:not(.adaptive-workspace-shell__panel--overlay)')
    && rule.selector.includes('::before')
    && props(rule).background === 'var(--grv-workbench-background, var(--bg-card))',
  )!
  const dockedPanels = rules.find(rule =>
    rule.selector.includes('> .adaptive-workspace-shell__panel:not(.adaptive-workspace-shell__panel--overlay)')
    && rule.selector.includes(':root[data-surface-material]')
    && props(rule).background === 'transparent'
    && props(rule)['backdrop-filter'] === 'none',
  )!
  const overlay = rules.find(rule =>
    rule.selector.includes('> .adaptive-workspace-shell__panel--overlay')
    && props(rule).background === 'var(--surface-sheet-background)',
  )!
  const contentRows = rules.find(rule =>
    rule.selector.includes('.generic-resource-workspace')
    && rule.selector.includes('.library-page-frame__categories')
    && rule.selector.includes('.grm-desktop-toolbar')
    && rule.selector.includes('.fun-pagination')
    && rule.selector.includes('.resource-filter-summary')
    && props(rule).background === 'transparent',
  )!
  const localThemeRules = rules.filter(rule =>
    rule.selector.includes(':root[data-surface-material=frosted]')
    && rule.selector.includes('.generic-resource-workspace')
    && '--grv-workbench-background' in props(rule),
  )

  it('keeps the AdaptiveWorkspaceShell root layout-only and removes its module material role', () => {
    const source = readFileSync('src/components/MyhubResourceView.vue', 'utf8')
    const shell = source.match(/<AdaptiveWorkspaceShell\b[^>]*>/)?.[0] ?? ''
    const viewRoot = source.match(/<div ref="workspaceRoot"[^>]*>/)?.[0] ?? ''
    expect(shell).toContain('class="generic-resource-workspace"')
    expect(shell).not.toContain('data-reading-surface="module"')
    expect(viewRoot).not.toContain('data-reading-surface="module"')
    expect(props(rootLayout)).toMatchObject({
      background: 'transparent',
      'box-shadow': 'none',
      'backdrop-filter': 'none',
      '-webkit-backdrop-filter': 'none',
    })
    expect(rootLayout.selector).toBe(`${':root[data-surface-material]'} ${moduleRootTarget}`)
  })

  it('assigns paint to local sibling layers and keeps the docked right owner independent of context state', () => {
    expect(workbenchSurface.selector).toContain('.library-page-frame')
    expect(workbenchSurface.selector).toContain('.grv-left-column')
    expect(workbenchSurface.selector).toContain('.adaptive-workspace-shell__panel--right:not(.adaptive-workspace-shell__panel--overlay)')
    expect(workbenchSurface.selector).not.toContain('.grv-right-context-panel')
    expect(workbenchSurface.selector).not.toContain('data-reading-surface=module')
    expect(props(workbenchSurface)).toMatchObject({
      background: 'var(--grv-workbench-background, var(--bg-card))',
      'backdrop-filter': 'var(--grv-workbench-filter, none)',
      '-webkit-backdrop-filter': 'var(--grv-workbench-filter, none)',
    })
    expect(props(dockedPanels)).toMatchObject({
      background: 'transparent',
      'backdrop-filter': 'none',
      '-webkit-backdrop-filter': 'none',
    })
    expect(props(overlay)).toMatchObject({
      background: 'var(--surface-sheet-background)',
      'backdrop-filter': 'var(--surface-sheet-filter)',
    })
    expect(workbenchSurface.selector).toContain(':not(.adaptive-workspace-shell__panel--overlay)')
    expect(props(contentRows)).toMatchObject({
      background: 'transparent',
      'backdrop-filter': 'none',
      '-webkit-backdrop-filter': 'none',
    })
    const cardSelector = ':root[data-surface-material=ordinary] .generic-resource-workspace .media-card[data-type]'
    const nestedCards = rules.find(rule => rule.selector === cardSelector)!
    expect(props(nestedCards)).toMatchObject({
      background: 'color-mix(in srgb, var(--bg-card) 90%, transparent)',
      'backdrop-filter': 'none',
      '-webkit-backdrop-filter': 'none',
    })
    expect(nestedCards.selector).not.toMatch(/img|resource-cover/)
    const viewSource = readFileSync('src/components/MyhubResourceView.vue', 'utf8')
    const viewStyles = readFileSync('src/components/myhub-resource-view/MyhubResourceView.scss', 'utf8')
    expect(viewStyles).toMatch(/\.grv-left-column::before[\s\S]*?pointer-events:\s*none/)
    const rightSlotStart = viewSource.indexOf('<template #right="{ closePanel }">')
    const rightSlotEnd = viewSource.indexOf('</AdaptiveWorkspaceShell>', rightSlotStart)
    const rightSlot = viewSource.slice(rightSlotStart, rightSlotEnd)
    expect(rightSlot).toContain('<template #right="{ closePanel }">')
    expect(rightSlot).toContain('v-if="rightContextOwner !== null"')
    expect(rightSlot).toContain('v-else class="grv-right-panel-empty"')
    expect(rightSlot).toContain('@click="closePanel"')
    expect(rightSlot).toContain('@close="closeDetail"')
  })

  it('reveals collection gutters and leaves nested filter-summary paint with its containing row', () => {
    const populatedFrame = '.library-page-frame:has(.resource-collection__item, .resource-masonry-feed__item)'
    const collectionSheet = rules.find(rule =>
      rule.selector.includes(populatedFrame + '::before'),
    )!
    expect(props(collectionSheet)).toEqual({ content: 'none' })
    const collectionControls = rules.find(rule =>
      rule.selector.includes(populatedFrame + ' :is('),
    )!
    for (const [contents, populated] of [
      ['', false],
      ['<div class="resource-masonry-feed"></div>', false],
      ['<div class="resource-masonry-feed"><article class="resource-masonry-feed__item"></article></div>', true],
      ['<div class="resource-collection__items"><article class="resource-collection__item"></article></div>', true],
    ] as const) {
      // Happy DOM can retain a :has() result after mutating a detached frame.
      const frame = document.createElement('div')
      frame.className = 'library-page-frame'
      frame.innerHTML = contents
      expect(frame.matches(populatedFrame), contents).toBe(populated)
    }
    expect(collectionControls.selector).toContain('.library-page-frame__categories')
    expect(collectionControls.selector).not.toContain('.resource-filter-summary')
    expect(props(collectionControls)).toMatchObject({
      background: 'var(--surface-sheet-background)',
      'backdrop-filter': 'var(--surface-sheet-filter)',
    })
  })

  it('uses the reviewed A/B/D day and night values without gating them on background source', () => {
    expect(localThemeRules).toHaveLength(1)
    const [rule] = localThemeRules
    expect(rule.selector).toContain(':is([data-theme=a], [data-theme=b], [data-theme=d])')
    expect(rule.selector).not.toContain('data-background-source')
    expect(props(rule)).toMatchObject({
      '--grv-workbench-background': 'var(--surface-sheet-background)',
      '--grv-workbench-filter': 'var(--surface-sheet-filter)',
      '--grv-workbench-border': 'var(--surface-border-color)',
      '--grv-workbench-shadow': 'var(--surface-sheet-shadow)',
    })
    expect(props(rules.find(rule => rule.selector === ':root[data-surface-material] .generic-resource-workspace')!)).toMatchObject({
      '--grv-workbench-background': 'var(--bg-card)',
      '--grv-workbench-filter': 'none',
    })
  })
})
