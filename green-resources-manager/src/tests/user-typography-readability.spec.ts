import { beforeAll, describe, expect, it } from 'vitest'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import postcss from 'postcss'

const statisticsPath = resolve(process.cwd(), 'src/pages/user/StatisticsView.vue')
const statisticsScopeId = 'data-v-user-typography-readability'
const themeNames = ['a', 'b', 'd'] as const

let compiledStatisticsRoot: postcss.Root | null = null

beforeAll(() => {
  const statisticsSource = readFileSync(statisticsPath, 'utf8')
  const parsedStatistics = parse(statisticsSource, { filename: statisticsPath })
  if (parsedStatistics.errors.length > 0) throw parsedStatistics.errors[0]

  const statisticsStyle = parsedStatistics.descriptor.styles.find(style => style.scoped)
  if (!statisticsStyle) throw new Error('StatisticsView.vue scoped style block is missing')

  const compiledStatisticsStyle = compileStyle({
    filename: statisticsPath,
    id: statisticsScopeId,
    source: statisticsStyle.content,
    scoped: true,
  })
  if (compiledStatisticsStyle.errors.length > 0) throw compiledStatisticsStyle.errors[0]

  compiledStatisticsRoot = postcss.parse(compiledStatisticsStyle.code, { from: statisticsPath })
})

function statisticsRoot(): postcss.Root {
  if (!compiledStatisticsRoot) throw new Error('StatisticsView.vue scoped style was not compiled')
  return compiledStatisticsRoot
}

function findTypographyRule(targetClass: string): postcss.Rule {
  const matches: postcss.Rule[] = []
  statisticsRoot().walkRules((rule) => {
    if (rule.selectors.some(selector => selector.includes(targetClass) && selector.includes(':lang(zh-CN)'))) {
      matches.push(rule)
    }
  })

  expect(matches, targetClass).toHaveLength(1)
  return matches[0]!
}

function declarations(rule: postcss.Rule): Array<{ property: string; value: string; important: boolean }> {
  const values: Array<{ property: string; value: string; important: boolean }> = []
  rule.walkDecls((declaration) => {
    values.push({
      property: declaration.prop,
      value: declaration.value,
      important: declaration.important === true,
    })
  })
  return values
}

describe('user statistics typography readability', () => {
  it('compiles the real scoped style and gives only the three target roles their approved weights', () => {
    const contracts = [
      { targetClass: '.grm-desktop-statistics__time-label', weight: '500' },
      { targetClass: '.grm-desktop-statistics__time-value', weight: '600' },
      { targetClass: '.grm-desktop-statistics__day-number', weight: '600' },
    ]

    for (const contract of contracts) {
      const rule = findTypographyRule(contract.targetClass)
      expect(declarations(rule), contract.targetClass).toEqual([
        { property: 'font-weight', value: contract.weight, important: false },
      ])
      expect(rule.selectors, contract.targetClass).toHaveLength(3)
    }
  })

  it('keeps A/B/D and zh-CN on the document root while scoping statistics selectors to the component', () => {
    const targets = [
      '.grm-desktop-statistics__time-label',
      '.grm-desktop-statistics__time-value',
      '.grm-desktop-statistics__day-number',
    ]

    for (const targetClass of targets) {
      const rule = findTypographyRule(targetClass)
      const themes = rule.selectors.map((selector) => {
        const componentStart = selector.indexOf('.grm-desktop-statistics')
        expect(componentStart).toBeGreaterThan(0)
        expect(selector).not.toContain('#app')

        const rootSelector = selector.slice(0, componentStart).trim()
        const themeMatch = rootSelector.match(/^html\[data-theme="(a|b|d)"\]:lang\(zh-CN\)$/)
        expect(themeMatch).not.toBeNull()
        expect(rootSelector).not.toContain(statisticsScopeId)

        const componentSelector = selector.slice(componentStart)
        expect(componentSelector).toContain(`${targetClass}[${statisticsScopeId}]`)
        return themeMatch?.[1]
      })

      expect(themes.sort()).toEqual([...themeNames].sort())
    }
  })

  it('bolds only current-month date numbers and preserves the muted other-month rule', () => {
    const currentMonthRule = findTypographyRule('.grm-desktop-statistics__day-number')
    expect(currentMonthRule.selectors.every(selector => selector.includes('.grm-desktop-statistics__day.is-current-month'))).toBe(true)
    expect(currentMonthRule.selectors.some(selector => selector.includes('.is-other-month'))).toBe(false)

    const otherMonthRules: postcss.Rule[] = []
    statisticsRoot().walkRules((rule) => {
      if (rule.selectors.some(selector => selector.includes('.grm-desktop-statistics__day.is-other-month'))) {
        otherMonthRules.push(rule)
      }
    })
    expect(otherMonthRules).toHaveLength(1)
    expect(declarations(otherMonthRules[0]!).filter(declaration => declaration.property === 'opacity')).toEqual([
      { property: 'opacity', value: '0.62', important: false },
    ])
    expect(declarations(otherMonthRules[0]!).some(declaration => declaration.property === 'font-weight')).toBe(false)
  })
})
