import { describe, expect, it } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as postcss from 'postcss'

function readSource(...parts: string[]): string {
  return fs.readFileSync(path.resolve(process.cwd(), 'src', ...parts), 'utf-8')
}

const mainScss = readSource('main.scss')
const typographyCss = readSource('styles', 'base', 'art-typography.css')
const tokenCss = readSource('styles', 'base', 'tokens.css')
const resetScss = readSource('styles', 'base', 'reset.scss')
const appPageHeader = readSource('components', 'common', 'AppPageHeader.vue')
const userView = readSource('pages', 'UserView.vue')
const categoryTreeRow = readSource('components', 'category', 'center', 'MyCategoryTreeRow.vue')
const categoryContextContent = readSource('components', 'category', 'center', 'CategoryContextContent.vue')
const typographyRoot = postcss.parse(typographyCss, {
  from: path.resolve(process.cwd(), 'src', 'styles', 'base', 'art-typography.css'),
})

const themes = ['a', 'b', 'd'] as const
const expectedFontSelectors = themes.map(theme => `:root[data-theme="${theme}"]:lang(zh-CN)`)
const expectedHeadingSelectors = themes.flatMap(theme => {
  const userViewSelector = `:root[data-theme="${theme}"]:lang(zh-CN) .user-view`
  return [
    `${userViewSelector} h1:not(:where(.app-page-header__title))`,
    ...[2, 3, 4].map(level => `${userViewSelector} h${level}`),
  ]
})
const expectedBadgeSelectors = themes.flatMap(theme => [
  `:root[data-theme="${theme}"]:lang(zh-CN) .category-card-badge`,
  `:root[data-theme="${theme}"]:lang(zh-CN) .category-context-summary__kind`,
])
const expectedChipSelectors = themes.map(theme => `:root[data-theme="${theme}"]:lang(zh-CN) .category-tree-chip`)
const displayStacks = [
  [':root[data-theme="a"]', '"Segoe UI Variable"'],
  [':root[data-theme="b"]', 'Georgia'],
  [':root[data-theme="d"]', '"Trebuchet MS"'],
] as const
const displayCjkStacks = [
  [':root[data-theme="b"]:lang(zh-CN)', '"Source Han Serif SC"', '"Microsoft YaHei UI"'],
  [':root[data-theme="b"]:lang(zh-TW)', '"Noto Serif TC"', '"PMingLiU"'],
  [':root[data-theme="b"]:lang(ja)', '"Noto Serif JP"', '"Yu Mincho"'],
  [':root[data-theme="d"]:lang(zh-CN)', '"Microsoft YaHei UI"', '"Noto Sans SC"'],
  [':root[data-theme="d"]:lang(zh-TW)', '"Microsoft JhengHei"', '"Noto Sans TC"'],
  [':root[data-theme="d"]:lang(ja)', '"Meiryo"', '"MS PGothic"'],
] as const

const typographyRules: postcss.Rule[] = []
typographyRoot.walkRules(rule => {
  typographyRules.push(rule)
})

function sameSelectors(actual: string[], expected: string[]): boolean {
  const actualSorted = [...actual].sort()
  const expectedSorted = [...expected].sort()
  return actualSorted.length === expectedSorted.length && actualSorted.every((selector, index) => selector === expectedSorted[index])
}

function findRule(selectors: string[]): postcss.Rule {
  const matches = typographyRules.filter(rule => sameSelectors(rule.selectors, selectors))
  expect(matches, `CSS rule for ${selectors.join(', ')}`).toHaveLength(1)
  return matches[0]!
}

function declarationValue(rule: postcss.Rule, property: string): string {
  const values: string[] = []
  rule.walkDecls(property, declaration => {
    values.push(declaration.value)
  })
  expect(values, `${rule.selector} ${property}`).toHaveLength(1)
  return values[0]!
}

describe('A/B/D 简体中文排版范围', () => {
  it('main.scss 在文件末尾只接入一次新样式表', () => {
    const importLine = "@import './styles/base/art-typography.css';"
    const imports = mainScss.split(/\r?\n/).filter(line => line.trim() === importLine)

    expect(imports).toHaveLength(1)
    expect(mainScss.trimEnd().endsWith(importLine)).toBe(true)
  })

  it('仅 A/B/D 的 zh-CN 根节点更换基础字体栈', () => {
    const rule = findRule(expectedFontSelectors)

    expect(declarationValue(rule, '--font-family-base')).toBe(
      '"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif',
    )
    expect(resetScss).toMatch(/:where\(button, input, select, textarea\)\s*\{\s*font:\s*inherit;\s*color:\s*inherit;\s*\}/)
    expect(resetScss).toMatch(/body\s*\{[^}]*font-family:\s*var\(--font-family-base\);/s)
    const baseFontRules = typographyRules.filter(item =>
      item.nodes?.some(node => node.type === 'decl' && node.prop === '--font-family-base'),
    )
    expect(baseFontRules).toEqual([rule])
  })

  it('只调整 UserView 中 h1–h4 的行高与字距，不指定标题字号', () => {
    const rule = findRule(expectedHeadingSelectors)

    expect(declarationValue(rule, 'line-height')).toBe('1.3')
    expect(declarationValue(rule, 'letter-spacing')).toBe('0.02em')
    expect(rule.nodes?.some(node => node.type === 'decl' && node.prop === 'font-size')).toBe(false)
    expect(userView).toContain('class="user-view"')
    expect(userView).toContain('<router-view')
  })
})

describe('A/B/D 页面级展示字体', () => {
  it('以主题区分标题字形，并为简中、繁中和日文提供各自的字形回退', () => {
    for (const [selector, preferredFamily] of displayStacks) {
      const stack = declarationValue(findRule([selector]), '--font-family-display')
      expect(stack.startsWith(preferredFamily + ',')).toBe(true)
      expect(stack).toContain('var(--font-family-base)')
    }
    for (const [selector, preferredFamily, fallbackFamily] of displayCjkStacks) {
      const stack = declarationValue(findRule([selector]), '--font-family-display-cjk')
      expect(stack.startsWith(preferredFamily + ',')).toBe(true)
      expect(stack).toContain(fallbackFamily)
      if (selector === ':root[data-theme="b"]:lang(zh-CN)') {
        expect(stack).toMatch(/, sans-serif$/)
        expect(stack).not.toMatch(/SimSun|宋体/i)
      } else {
        expect(stack.endsWith(', var(--font-family-base)')).toBe(true)
      }
    }
    for (const [selector] of displayStacks.slice(1)) {
      const stack = declarationValue(findRule([selector]), '--font-family-display')
      expect(stack.endsWith(', var(--font-family-display-cjk, var(--font-family-base))')).toBe(true)
    }
  })

  it('保留 UserView 共享页头的行高与标题字距令牌', () => {
    expect(userView).toMatch(/<div class="user-view">\s*<[^>]+>\s*<AppPageHeader\b/)
    expect(appPageHeader).toMatch(/<h1 class="app-page-header__title">/)
    const titleStyle = appPageHeader.match(/\.app-page-header__title\s*\{[^}]*\}/)?.[0]
    expect(titleStyle).toContain('line-height: var(--line-height-tight);')
    expect(titleStyle).toContain('letter-spacing: var(--letter-spacing-title);')
  })

  it('展示字体只接入共享页头 h1 并保留字体尺度和长标题换行', () => {
    expect(appPageHeader).toMatch(/<h1 class="app-page-header__title">/)
    const titleStyle = appPageHeader.match(/\.app-page-header__title\s*\{[^}]*\}/)?.[0]
    expect(titleStyle).toContain('font-family: var(--font-family-display, var(--font-family-base));')
    expect(titleStyle).toContain('font-size: var(--font-size-2xl);')
    expect(titleStyle).toContain('font-weight: var(--font-weight-bold);')
    expect(titleStyle).toContain('line-height: var(--line-height-tight);')
    expect(titleStyle).toContain('overflow-wrap: anywhere;')
    expect(appPageHeader.match(/--font-family-display/g)).toHaveLength(1)
  })
})

describe('分类中心的小标签与可操作子分类胶囊', () => {
  it('真实被动徽标统一使用 rem 字号、行高、字重、间距和现有圆角令牌', () => {
    const rule = findRule(expectedBadgeSelectors)

    expect(declarationValue(rule, 'font-size')).toBe('0.75rem')
    expect(declarationValue(rule, 'font-weight')).toBe('500')
    expect(declarationValue(rule, 'line-height')).toBe('1.5')
    expect(declarationValue(rule, 'padding')).toBe('0.125rem 0.5rem')
    expect(declarationValue(rule, 'border-radius')).toBe('var(--radius-pill)')
    expect(categoryTreeRow).toMatch(/<span[^>]*class="category-card-badge category-card-badge--kind"/)
    expect(categoryContextContent).toMatch(/<span[^>]*class="category-context-summary__kind"/)
  })

  it('只调整实际树胶囊的字形尺度并保留原 hover、focus、截断与最大宽度合同', () => {
    const rule = findRule(expectedChipSelectors)

    expect(declarationValue(rule, 'font-size')).toBe('var(--font-size-base)')
    expect(tokenCss).toMatch(/--font-size-base:\s*0\.875rem\b/)
    expect(declarationValue(rule, 'font-weight')).toBe('500')
    expect(declarationValue(rule, 'line-height')).toBe('1.5')
    expect(categoryTreeRow).toContain('class="category-tree-chip"')
    expect(categoryTreeRow).toMatch(/\.category-tree-chip\s*\{[^}]*max-width:\s*160px;/s)
    expect(categoryTreeRow).toMatch(/button\.category-tree-chip:hover\s*\{/)
    expect(categoryTreeRow).toMatch(/button\.category-tree-chip:focus-visible\s*\{/)
    expect(categoryTreeRow).toMatch(/\.category-tree-chip__name\s*\{[^}]*text-overflow:\s*ellipsis;[^}]*white-space:\s*nowrap;/s)
  })
})

describe('CSS 写入边界', () => {
  it('只包含已批准的字体与小标签排版声明，不加入颜色、材质、阴影或全局重置', () => {
    const allowedProperties = new Set([
      '--font-family-base', '--font-family-display', '--font-family-display-cjk',
      'font-size', 'font-weight', 'line-height', 'letter-spacing', 'padding', 'border-radius',
    ])
    const atRules: string[] = []
    const disallowedProperties: string[] = []
    const importantDeclarations: string[] = []

    typographyRoot.walkAtRules(rule => {
      atRules.push(rule.name)
    })
    typographyRoot.walkDecls(declaration => {
      if (!allowedProperties.has(declaration.prop)) disallowedProperties.push(declaration.prop)
      if (declaration.important) importantDeclarations.push(declaration.toString())
    })

    const allExpectedSelectors = [
      ...expectedFontSelectors, ...expectedHeadingSelectors, ...expectedBadgeSelectors, ...expectedChipSelectors,
      ...displayStacks.map(([selector]) => selector), ...displayCjkStacks.map(([selector]) => selector),
    ].sort()
    expect(typographyRules.flatMap(rule => rule.selectors).sort()).toEqual(allExpectedSelectors)
    expect(atRules).toEqual([])
    expect(disallowedProperties).toEqual([])
    expect(importantDeclarations).toEqual([])
    expect(typographyCss).not.toContain('--font-family-mono')
    expect(typographyCss).not.toContain('@font-face')
  })
})
