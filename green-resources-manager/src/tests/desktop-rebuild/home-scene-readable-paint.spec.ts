import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse as parseSfc } from '@vue/compiler-sfc'
import { compile as compileSass } from 'sass'
import postcss, { type Root, type Rule } from 'postcss'
import { describe, expect, it } from 'vitest'

const srcRoot = resolve(process.cwd(), 'src')
const surfaceMaterialPath = resolve(srcRoot, 'styles/components/surface-material.scss')
const sceneScope = ':root[data-surface-material=frosted]:is([data-theme=a], [data-theme=b], [data-theme=d])[data-background-source=theme]'
const moduleScopes = [
  ':root[data-theme=b][data-color-scheme=light] [data-reading-surface=module]',
  ':root[data-theme=b][data-color-scheme=dark] [data-reading-surface=module]',
] as const
const targetSuffixes = [
  ' .home-scene-readable-text',
  '.grm-desktop-home-recent-section .grm-desktop-home-view-more',
  '.grm-desktop-home-recent-section > .app-state-block .app-state-block__title',
  '.grm-desktop-home-recent-section > .app-state-block .app-state-block__desc',
  '.home-favorite-grid > .app-state-block .app-state-block__title',
  '.home-favorite-grid > .app-state-block .app-state-block__desc',
  '.home-package-section > .app-state-block .app-state-block__title',
  '.home-package-section > .app-state-block .app-state-block__desc',
] as const
const moduleTextResetSelectors = moduleScopes.flatMap(scope => targetSuffixes.map(suffix => scope + suffix))

let compiledSurfaceRoot: Root | undefined

function getCompiledSurfaceRoot(): Root {
  if (!compiledSurfaceRoot) {
    const compiled = compileSass(surfaceMaterialPath, { style: 'expanded' })
    compiledSurfaceRoot = postcss.parse(compiled.css, { from: surfaceMaterialPath })
  }
  return compiledSurfaceRoot
}

function readTemplate(relativePath: string): string {
  const filename = resolve(srcRoot, relativePath)
  const parsed = parseSfc(readFileSync(filename, 'utf8'), { filename })
  if (parsed.errors.length > 0) {
    throw new Error('Could not parse Vue template at ' + relativePath)
  }
  return parsed.descriptor.template?.content ?? ''
}

function findHomeTextPaintRule(): Rule {
  const matches: Rule[] = []
  getCompiledSurfaceRoot().walkRules(rule => {
    const isSceneScoped = rule.selectors.some(selector => selector.startsWith(sceneScope + ' '))
    const hasOpaqueCardPaint = rule.nodes?.some(node =>
      node.type === 'decl' && node.prop === 'background' && node.value === 'var(--bg-card)',
    )
    if (isSceneScoped && hasOpaqueCardPaint) matches.push(rule)
  })
  expect(matches).toHaveLength(1)
  return matches[0]!
}

function findModuleTextResetRule(): Rule {
  const matches: Rule[] = []
  const expectedSelectors = new Set(moduleTextResetSelectors.map(normalizeSelector))
  getCompiledSurfaceRoot().walkRules(rule => {
    const actualSelectors = rule.selectors.map(normalizeSelector)
    const isExactTextReset = actualSelectors.length === expectedSelectors.size &&
      actualSelectors.every(selector => expectedSelectors.has(selector))
    const hasTextResetPaint = rule.nodes?.some(node =>
      node.type === 'decl' && node.prop === 'background' && node.value === 'transparent',
    ) && rule.nodes?.some(node =>
      node.type === 'decl' && node.prop === 'border-radius' && node.value === '0',
    ) && rule.nodes?.some(node =>
      node.type === 'decl' && node.prop === 'box-shadow' && node.value === 'none',
    )
    if (isExactTextReset && hasTextResetPaint) matches.push(rule)
  })
  expect(matches).toHaveLength(1)
  return matches[0]!
}

function normalizeSelector(selector: string): string {
  return selector.trim().replace(/\s*>\s*/g, ' > ').replace(/\s+/g, ' ')
}

function openingTagContaining(template: string, className: string): string {
  const classIndex = template.indexOf('class="' + className + '"')
  if (classIndex < 0) return ''
  const start = template.lastIndexOf('<', classIndex)
  const end = template.indexOf('>', classIndex)
  return start >= 0 && end > start ? template.slice(start, end + 1) : ''
}

function stateBlockOpening(template: string, state: 'loading' | 'error' | 'empty'): boolean {
  const tag = new RegExp('<AppStateBlock\\b(?=[^>]*\\bstate="' + state + '")[^>]*>')
  return tag.test(template)
}

describe('首页内置场景文字局部阅读底', () => {
  it('未迁移场景仍只给标题文字、查看全部和状态文案绘制主题底', () => {
    const rule = findHomeTextPaintRule()
    const expectedSelectors = targetSuffixes.map(suffix => sceneScope + ' ' + suffix.trim()).sort()
    expect([...rule.selectors].sort()).toEqual(expectedSelectors)

    const declarations: Array<{ property: string; value: string }> = []
    rule.walkDecls(declaration => {
      declarations.push({ property: declaration.prop, value: declaration.value })
    })
    expect(declarations).toEqual([
      { property: 'background', value: 'var(--bg-card)' },
      { property: 'border-radius', value: 'var(--radius-sm)' },
      { property: 'box-shadow', value: '0 0 0 2px var(--bg-card)' },
    ])
  })

  it('覆盖A/B/D的明暗材质背景，并只包裹真实标题插值和状态文字', () => {
    const rule = findHomeTextPaintRule()
    for (const selector of rule.selectors) {
      expect(selector).toContain('[data-surface-material=frosted]')
      expect(selector).toContain('[data-background-source=theme]')
      expect(selector).not.toContain('[data-color-scheme=')
      expect(selector).not.toContain('[data-surface-material=ordinary]')
      expect(selector).not.toContain('[data-background-source=user]')
      expect(selector).not.toContain('[data-background-source=none]')
      for (const theme of ['a', 'b', 'd']) {
        expect(selector).toContain('[data-theme=' + theme + ']')
      }
    }

    const homeTemplate = readTemplate('pages/HomeView.vue')
    const recentStart = homeTemplate.indexOf('class="grm-desktop-home-recent-section recent-section"')
    const recentEnd = homeTemplate.indexOf('<!-- 第23阶段 23A-07', recentStart)
    expect(recentStart).toBeGreaterThanOrEqual(0)
    expect(recentEnd).toBeGreaterThan(recentStart)
    const recentTemplate = homeTemplate.slice(recentStart, recentEnd)
    expect(recentTemplate).toMatch(/<h2 class="grm-desktop-home-section-title section-title"><span class="home-scene-readable-text">\{\{\s*\$t\('home\.recentBrowsing'\)\s*\}\}<\/span><\/h2>/)
    expect(recentTemplate).toContain('class="grm-desktop-home-view-more view-more-link"')
    for (const state of ['loading', 'error', 'empty'] as const) {
      expect(stateBlockOpening(recentTemplate, state)).toBe(true)
    }

    const favoriteTemplate = readTemplate('components/home/HomeFavoriteGrid.vue')
    expect(favoriteTemplate).toContain('class="home-favorite-grid"')
    expect(favoriteTemplate).toMatch(/<h2 class="home-favorite-grid__title"><span class="home-scene-readable-text">\{\{\s*\$t\('home\.favorites'\)\s*\}\}<\/span><\/h2>/)
    expect(favoriteTemplate).toContain('class="home-favorite-grid__empty"')
    for (const state of ['loading', 'error', 'empty'] as const) {
      expect(stateBlockOpening(favoriteTemplate, state)).toBe(true)
    }

    const packageClassIndex = homeTemplate.indexOf('class="home-package-section"')
    const packageStart = homeTemplate.lastIndexOf('<section', packageClassIndex)
    const packageEnd = homeTemplate.indexOf('</section>', packageClassIndex)
    expect(packageStart).toBeGreaterThanOrEqual(0)
    expect(packageEnd).toBeGreaterThan(packageStart)
    const packageTemplate = homeTemplate.slice(packageStart, packageEnd)
    expect(packageTemplate).toMatch(/<h2 class="home-package-section__title"><span class="home-scene-readable-text">\{\{\s*\$t\('home\.packagePreview'\)\s*\}\}<\/span><\/h2>/)
    expect(stateBlockOpening(packageTemplate, 'loading')).toBe(true)
    expect(stateBlockOpening(packageTemplate, 'error')).toBe(true)
    expect(stateBlockOpening(packageTemplate, 'empty')).toBe(false)

    const stateTemplate = readTemplate('components/common/AppStateBlock.vue')
    expect(stateTemplate).toMatch(/<div\s+class="app-state-block"/)
    expect(stateTemplate).toContain('class="app-state-block__title"')
    expect(stateTemplate).toContain('class="app-state-block__desc"')
    expect(stateTemplate).toContain('app-state-block__action')
    expect(stateTemplate).toContain('app-state-block__illustration')
    expect(((homeTemplate + favoriteTemplate).match(/class="home-scene-readable-text"/g) ?? [])).toHaveLength(3)
  })

  it('A/B/D浅色与深色卡片令牌均为实色，且不触及卡片、提示条或控件', () => {
    const tokensPath = resolve(srcRoot, 'styles/themes/abd.css')
    const tokenRoot = postcss.parse(readFileSync(tokensPath, 'utf8'), { from: tokensPath })
    const coveredThemeSchemes = new Set<string>()
    tokenRoot.walkRules(rule => {
      const themes = ['a', 'b', 'd'].filter(theme =>
        rule.selectors.some(selector => selector.includes('[data-theme="' + theme + '"]')),
      )
      if (themes.length === 0) return
      const scheme = rule.selectors.some(selector => selector.includes('[data-color-scheme="dark"]'))
        ? 'dark'
        : 'light'
      rule.walkDecls('--bg-card', declaration => {
        expect(declaration.value).toMatch(/^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i)
        for (const theme of themes) coveredThemeSchemes.add(theme + ':' + scheme)
      })
    })
    expect([...coveredThemeSchemes].sort()).toEqual([
      'a:dark', 'a:light', 'b:dark', 'b:light', 'd:dark', 'd:light',
    ])

    const rule = findHomeTextPaintRule()
    expect(rule.selectors.some(selector => selector.endsWith('> .app-state-block'))).toBe(false)
    for (const wholeHeading of [
      '.grm-desktop-home-section-title',
      '.home-favorite-grid__title',
      '.home-package-section__title',
    ]) {
      expect(rule.selectors.some(selector => selector.includes(wholeHeading))).toBe(false)
    }
    const untouched = [
      '.home-resource-card',
      '.home-package-card',
      '.home-favorite-grid__notice',
      '.home-package-section__notice',
      '.home-package-section__items',
      '.home-recent-strip',
      '.app-state-block__action',
      '.app-state-block__illustration',
    ]
    for (const selector of rule.selectors) {
      for (const className of untouched) expect(selector).not.toContain(className)
    }
  })
})

describe('B light/dark 首页模块文字材质归属', () => {
  it('模块纸面接管首页标题、查看全部和状态文案，不保留逐字贴片', () => {
    const rule = findModuleTextResetRule()
    expect(rule.selectors.map(normalizeSelector).sort()).toEqual(
      moduleTextResetSelectors.map(normalizeSelector).sort(),
    )

    const declarations: Array<{ property: string; value: string }> = []
    rule.walkDecls(declaration => {
      declarations.push({ property: declaration.prop, value: declaration.value })
    })
    expect(declarations).toEqual([
      { property: 'background', value: 'transparent' },
      { property: 'border-radius', value: '0' },
      { property: 'box-shadow', value: 'none' },
    ])

    const homeTemplate = readTemplate('pages/HomeView.vue')
    const recentTag = openingTagContaining(homeTemplate, 'grm-desktop-home-recent-section recent-section')
    const packageTag = openingTagContaining(homeTemplate, 'home-package-section')
    const favoriteTemplate = readTemplate('components/home/HomeFavoriteGrid.vue')
    const favoriteTag = openingTagContaining(favoriteTemplate, 'home-favorite-grid')
    for (const tag of [recentTag, favoriteTag, packageTag]) {
      expect(tag).toContain('data-reading-surface="module"')
    }
  })

  it('编译后的选择器命中同根模块子项，只匹配B/light与B/dark已标记模块', () => {
    const rule = findModuleTextResetRule()
    const root = document.documentElement
    const previousTheme = root.getAttribute('data-theme')
    const previousScheme = root.getAttribute('data-color-scheme')
    const moduleRoot = document.createElement('section')
    moduleRoot.className = 'grm-desktop-home-recent-section recent-section'
    moduleRoot.setAttribute('data-reading-surface', 'module')
    moduleRoot.innerHTML = [
      '<h2><span class="home-scene-readable-text">最近浏览</span></h2>',
      '<a class="grm-desktop-home-view-more">查看全部</a>',
      '<div class="app-state-block">',
      '<h3 class="app-state-block__title">暂无记录</h3>',
      '<p class="app-state-block__desc">说明文字</p>',
      '</div>',
    ].join('')
    document.body.append(moduleRoot)

    const matchedClasses = () => Array.from(document.querySelectorAll(rule.selector))
      .filter(element => moduleRoot.contains(element))
      .map(element => element.className)
    const restoreAttribute = (name: string, value: string | null) => {
      if (value === null) root.removeAttribute(name)
      else root.setAttribute(name, value)
    }

    try {
      root.setAttribute('data-theme', 'b')
      root.setAttribute('data-color-scheme', 'light')
      expect(matchedClasses()).toEqual([
        'home-scene-readable-text',
        'grm-desktop-home-view-more',
        'app-state-block__title',
        'app-state-block__desc',
      ])

      for (const theme of ['a', 'd', 'custom']) {
        root.setAttribute('data-theme', theme)
        root.setAttribute('data-color-scheme', 'light')
        expect(matchedClasses()).toEqual([])
      }
      root.setAttribute('data-theme', 'b')
      root.setAttribute('data-color-scheme', 'dark')
      expect(matchedClasses()).toEqual([
        'home-scene-readable-text',
        'grm-desktop-home-view-more',
        'app-state-block__title',
        'app-state-block__desc',
      ])

      root.setAttribute('data-color-scheme', 'light')
      moduleRoot.removeAttribute('data-reading-surface')
      expect(matchedClasses()).toEqual([])
    } finally {
      moduleRoot.remove()
      restoreAttribute('data-theme', previousTheme)
      restoreAttribute('data-color-scheme', previousScheme)
    }
  })

  it('AppPageHeader 只在B/light和B/dark模块内取消sceneReadable文字底', () => {
    const filename = resolve(srcRoot, 'components/common/AppPageHeader.vue')
    const parsed = parseSfc(readFileSync(filename, 'utf8'), { filename })
    expect(parsed.errors).toHaveLength(0)
    const style = parsed.descriptor.styles.find(candidate => candidate.scoped)
    expect(style).toBeDefined()
    const root = postcss.parse(style?.content ?? '', { from: filename })
    const matches: Rule[] = []
    root.walkRules(rule => {
      if (rule.selectors.some(selector =>
        selector.includes('[data-reading-surface="module"]') &&
        selector.includes('.app-page-header--scene-readable'),
      )) matches.push(rule)
    })
    expect(matches).toHaveLength(1)
    expect(matches[0]?.selectors.every(selector =>
      selector.includes('[data-theme="b"]') &&
      /\[data-color-scheme="(?:light|dark)"\]/.test(selector) &&
      selector.includes('[data-reading-surface="module"]'),
    )).toBe(true)
    expect(new Set(matches[0]?.selectors.map(selector =>
      selector.includes('[data-color-scheme="dark"]') ? 'dark' : 'light',
    ))).toEqual(new Set(['light', 'dark']))
    expect(matches[0]?.nodes?.some(node => node.type === 'decl' && node.prop === 'background' && node.value === 'transparent')).toBe(true)
    expect(matches[0]?.nodes?.some(node => node.type === 'decl' && node.prop === 'box-shadow' && node.value === 'none')).toBe(true)
  })
})
