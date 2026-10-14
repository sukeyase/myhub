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
const userView = readSource('pages', 'UserView.vue')
const categoryTreeRow = readSource('components', 'category', 'center', 'MyCategoryTreeRow.vue')
const categoryContextContent = readSource('components', 'category', 'center', 'CategoryContextContent.vue')
const typographyRoot = postcss.parse(typographyCss, {
  from: path.resolve(process.cwd(), 'src', 'styles', 'base', 'art-typography.css'),
})

const themes = ['a', 'b', 'd'] as const
const expectedFontSelectors = themes.map(theme => `:root[data-theme="${theme}"]:lang(zh-CN)`)
const expectedHeadingSelectors = themes.flatMap(theme =>
  [1, 2, 3, 4].map(level => `:root[data-theme="${theme}"]:lang(zh-CN) .user-view h${level}`),
)
const expectedBadgeSelectors = themes.flatMap(theme => [
  `:root[data-theme="${theme}"]:lang(zh-CN) .category-card-badge`,
  `:root[data-theme="${theme}"]:lang(zh-CN) .category-context-summary__kind`,
])
const expectedChipSelectors = themes.map(theme => `:root[data-theme="${theme}"]:lang(zh-CN) .category-tree-chip`)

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
      '"DengXian", "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "Segoe UI", sans-serif',
    )
    expect(resetScss).toMatch(/body\s*\{[^}]*font-family:\s*var\(--font-family-base\);/s)
    const allExpectedSelectors = [
      ...expectedFontSelectors, ...expectedHeadingSelectors, ...expectedBadgeSelectors, ...expectedChipSelectors,
    ].sort()
    expect(typographyRules.flatMap(item => item.selectors).sort()).toEqual(allExpectedSelectors)
    expect(typographyCss).not.toMatch(/:lang\((?:zh-TW|ja|en)\)/)
    expect(typographyCss).not.toMatch(/data-theme="(?:dark|legacy|custom|ukiyoe|chinese|forest|ocean|cream)"/)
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
      '--font-family-base', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'padding', 'border-radius',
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

    expect(typographyRules).toHaveLength(4)
    expect(atRules).toEqual([])
    expect(disallowedProperties).toEqual([])
    expect(importantDeclarations).toEqual([])
    expect(typographyCss).not.toContain('--font-family-mono')
    expect(typographyCss).not.toContain('@font-face')
  })
})
