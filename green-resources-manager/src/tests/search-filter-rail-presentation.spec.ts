import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import i18n, { setLanguage } from '../locales'
import SearchFilterControls from '../components/search/SearchFilterControls.vue'
import SearchFacetPanel from '../components/SearchFacetPanel.vue'
import { emptyConditions } from '../utils/searchQueryRoute'
import type { SearchFacet } from '../types/search'

const RESOURCE_CLASSES = [
  { key: 'singleImage', resourceTypes: ['singleImage'] },
  { key: 'games', resourceTypes: ['games'] },
  { key: 'sound', resourceTypes: ['audio', 'audioFolder'] },
] as const

const FACETS: SearchFacet[] = [
  { tagCanonical: 'rpg', tagDisplay: 'RPG', includeCount: 4, anyCount: 7, excludeCount: 6 },
]

beforeAll(() => {
  setLanguage('zh-CN')
})

afterEach(() => {
  document.body.innerHTML = ''
})

function scopedStyles(path: string): string {
  const source = readFileSync(resolve(process.cwd(), path), 'utf8')
  return source.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1] ?? ''
}

function atRuleBody(source: string, matcher: RegExp): string {
  const match = matcher.exec(source)
  if (!match) return ''
  const open = source.indexOf('{', match.index)
  if (open < 0) return ''
  let depth = 0
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1
    if (source[index] === '}') {
      depth -= 1
      if (depth === 0) return source.slice(open + 1, index)
    }
  }
  return ''
}

describe('Search taxonomy filter rail presentation', () => {
  it('announces full and partial resource-class selection and emits only the selected class range', async () => {
    const wrapper = mount(SearchFilterControls, {
      props: {
        conditions: { ...emptyConditions(), resourceTypes: ['audio'] },
        categories: [],
        resourceClassOptions: RESOURCE_CLASSES,
      },
      global: { plugins: [i18n as any] },
    })

    try {
      const sound = wrapper.find('[data-resource-class="sound"]')
      expect(sound.element.tagName).toBe('BUTTON')
      expect(sound.attributes('type')).toBe('button')
      expect(sound.attributes('tabindex')).not.toBe('-1')
      expect(sound.attributes('data-selection-state')).toBe('partial')
      expect(sound.attributes('aria-pressed')).toBe('mixed')

      await wrapper.setProps({
        conditions: { ...emptyConditions(), resourceTypes: ['audio', 'audioFolder'] },
      })
      expect(sound.attributes('data-selection-state')).toBe('selected')
      expect(sound.attributes('aria-pressed')).toBe('true')

      await sound.trigger('click')
      const classChanges = wrapper.emitted('change') ?? []
      expect(classChanges[classChanges.length - 1]?.[0]).toEqual({ resourceTypes: [] })
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps advanced conditions collapsed until opened and emits the chosen condition', async () => {
    const wrapper = mount(SearchFilterControls, {
      props: {
        conditions: emptyConditions(),
        categories: [],
        resourceClassOptions: RESOURCE_CLASSES,
      },
      global: { plugins: [i18n as any] },
    })

    try {
      const toggle = wrapper.find('[data-more-filters-toggle]')
      expect(toggle.attributes('aria-expanded')).toBe('false')
      expect(wrapper.find('[data-more-filters-content]').exists()).toBe(false)

      await toggle.trigger('click')
      expect(toggle.attributes('aria-expanded')).toBe('true')
      expect(wrapper.find('[data-more-filters-content]').exists()).toBe(true)

      await wrapper.find('[data-filter="favorite"]').setValue(true)
      const conditionChanges = wrapper.emitted('change') ?? []
      expect(conditionChanges[conditionChanges.length - 1]?.[0]).toEqual({ favorite: true })
    } finally {
      wrapper.unmount()
    }
  })

  it('preserves the three current-result Tag actions and their independent counts', async () => {
    const wrapper = mount(SearchFacetPanel, {
      props: { facets: FACETS, searched: true, total: 9 },
      global: { plugins: [i18n as any] },
    })

    try {
      const item = wrapper.find('[data-facet-tag="rpg"]')
      const include = item.find('[data-facet-action="include"]')
      const any = item.find('[data-facet-action="any"]')
      const exclude = item.find('[data-facet-action="exclude"]')
      expect(item.find('[role="group"]').attributes('aria-label')).toContain('RPG')
      expect(include.attributes('type')).toBe('button')
      expect([include, any, exclude].map((button) => button.attributes('data-facet-count'))).toEqual(['4', '7', '6'])

      await include.trigger('click')
      await any.trigger('click')
      await exclude.trigger('click')
      expect(wrapper.emitted('facet-include')?.[0]?.[0]).toEqual(FACETS[0])
      expect(wrapper.emitted('facet-any')?.[0]?.[0]).toEqual(FACETS[0])
      expect(wrapper.emitted('facet-exclude')?.[0]?.[0]).toEqual(FACETS[0])
    } finally {
      wrapper.unmount()
    }
  })

  it('offers an accessible retry action for a current-result Tag error', async () => {
    const wrapper = mount(SearchFacetPanel, {
      props: { facets: [], searched: true, loading: false, hasError: true, total: 0 },
      global: { plugins: [i18n as any] },
    })

    try {
      const retry = wrapper.find('[data-facet-state="error"] button')
      expect(retry.exists()).toBe(true)
      expect(retry.element.tagName).toBe('BUTTON')
      expect(retry.attributes('type')).toBe('button')
      await retry.trigger('click')
      expect(wrapper.emitted('retry')).toEqual([[]])
    } finally {
      wrapper.unmount()
    }
  })

  it('gives list row actions quiet chrome with shared hover and keyboard reveal', () => {
    const pageStyles = scopedStyles('src/pages/SearchView.vue')
    const rest = atRuleBody(pageStyles, /\.results-list--list\s*\{/)
    const reveal = atRuleBody(pageStyles, /\.results-list--list\s+\.result-item:is\(:hover,\s*:focus-within\)\s*\{/)
    const focus = atRuleBody(pageStyles, /\.results-list--list\s+\.result-actions\s*>\s*\.btn:focus-visible\s*\{/)
    const gallery = atRuleBody(pageStyles, /\.results-list--grid\s+\.result-actions\s*>\s*\.btn\s*\{/)

    expect(rest).toContain('--result-action-bg: transparent')
    expect(rest).toContain('50%, transparent')
    expect(reveal).toContain('--result-action-bg: var(--action-secondary-bg')
    expect(reveal).toContain('--result-action-border: var(--action-secondary-border')
    expect(focus).toContain('outline: 2px solid')
    expect(focus).toContain('outline-offset: 2px')
    expect(gallery).not.toContain('--result-action-')
  })

  it('uses 44px filter targets, existing theme tokens, one scroll owner, and a narrow single-column rail', () => {
    const pageSource = readFileSync(resolve(process.cwd(), 'src/pages/SearchView.vue'), 'utf8')
    const pageStyles = scopedStyles('src/pages/SearchView.vue')
    const filterStyles = scopedStyles('src/components/search/SearchFilterControls.vue')
    const facetStyles = scopedStyles('src/components/SearchFacetPanel.vue')
    const abdThemeStyles = readFileSync(resolve(process.cwd(), 'src/styles/themes/abd.css'), 'utf8')
    const narrow = atRuleBody(pageStyles, /@media\s*\(max-width:\s*800px\)/)
    const filterClassGrid = atRuleBody(filterStyles, /\.filter-class-grid\s*\{/)
    const filterAndFacetSurfaceRules = [
      atRuleBody(filterStyles, /\.search-filter-controls\s*\{/),
      atRuleBody(filterStyles, /\.filter-group\s*\{/),
      atRuleBody(filterStyles, /\.filter-class-grid\s*\{/),
      atRuleBody(filterStyles, /\.filter-class-button\s*\{/),
      atRuleBody(filterStyles, /\.filter-more-toggle\s*\{/),
      atRuleBody(filterStyles, /\.filter-more-content\s*\{/),
      atRuleBody(filterStyles, /\.filter-option\s*\{/),
      atRuleBody(filterStyles, /\.filter-retry\s*\{/),
      atRuleBody(facetStyles, /\.search-facet-panel\s*\{/),
      atRuleBody(facetStyles, /\.sfp-list\s*\{/),
      atRuleBody(facetStyles, /\.sfp-item\s*\{/),
      atRuleBody(facetStyles, /\.sfp-btn\s*\{/),
      atRuleBody(facetStyles, /\.sfp-retry\s*\{/),
    ]
    const hasShadowDeclaration = (rules: string[]) =>
      rules.some((rule) => /box-shadow\s*:/i.test(rule))
    const filterDTitleDecoration = atRuleBody(
      filterStyles,
      /:global\(\[data-theme=['"]d['"]\]\s+\.search-filter-controls\s*>\s*\.filter-group:first-child\s*>\s*legend::after\)\s*\{/
    )
    const facetDTitleDecoration = atRuleBody(
      facetStyles,
      /:global\(\[data-theme=['"]d['"]\]\s+\.search-facet-panel\s+\.sfp-title::after\)\s*\{/
    )

    expect(filterStyles).toMatch(/\.filter-class-button\s*\{[^}]*min-height:\s*44px/)
    expect(filterStyles).toMatch(/\.filter-more-toggle\s*\{[^}]*min-height:\s*44px/)
    expect(filterStyles).toMatch(/\.filter-option\s*\{[^}]*min-height:\s*44px/)
    expect(filterStyles).toMatch(/\.filter-field select,\s*\.filter-field input\s*\{[^}]*min-height:\s*44px/)
    expect(filterStyles).toMatch(/\.filter-retry\s*\{[^}]*min-height:\s*44px/)
    expect(facetStyles).toMatch(/\.sfp-btn\s*\{[^}]*min-height:\s*44px/)
    expect(facetStyles).toMatch(/\.sfp-retry\s*\{[^}]*min-height:\s*44px/)
    expect(filterStyles).toMatch(/\.filter-class-button:focus-visible[^\{]*\{[^}]*outline:\s*3px solid var\(--color-primary\)/)
    expect(facetStyles).toMatch(/\.sfp-btn:focus-visible\s*\{[^}]*outline:\s*3px solid var\(--color-primary\)/)

    expect(filterStyles).toContain('var(--color-primary-soft)')
    expect(filterStyles).toContain('var(--bg-input-hover)')
    expect(filterStyles).toMatch(/\.search-filter-controls\s*\{[^}]*background:\s*transparent/)
    expect(hasShadowDeclaration(filterAndFacetSurfaceRules)).toBe(false)
    expect(hasShadowDeclaration([
      atRuleBody(
        '.search-filter-controls { box-shadow: 0 8px 16px var(--color-primary-soft); }',
        /\.search-filter-controls\s*\{/
      ),
    ])).toBe(true)
    expect(filterStyles.match(/box-shadow\s*:/gi) ?? []).toHaveLength(1)
    expect(facetStyles.match(/box-shadow\s*:/gi) ?? []).toHaveLength(1)
    for (const decoration of [filterDTitleDecoration, facetDTitleDecoration]) {
      expect(decoration).toMatch(/box-shadow:\s*6px 2px 0 -1px var\(--color-primary-soft\)\s*;/)
      expect(decoration).toMatch(/pointer-events:\s*none\s*;/)
    }
    expect(filterStyles + facetStyles).not.toMatch(/(?:#[\da-f]{3,8}\b|\b(?:rgba?|hsla?)\s*\()/i)
    for (const theme of ['a', 'b', 'd']) {
      const marker = `[data-theme="${theme}"] {`
      const themeStart = abdThemeStyles.lastIndexOf(marker)
      const themeEnd = themeStart < 0 ? -1 : abdThemeStyles.indexOf('}', themeStart)
      const themeBlock = themeStart < 0 || themeEnd < 0 ? '' : abdThemeStyles.slice(themeStart, themeEnd)
      expect(themeBlock).toMatch(/--color-primary-soft\s*:/)
    }
    expect(pageStyles).toMatch(/\.search-body\s*\{[^}]*max-width:\s*1100px/)
    expect(pageStyles).toMatch(/\.search-body\s*\{[^}]*min-width:\s*0/)
    expect(narrow).toMatch(/\.search-body\s*\{[^}]*display:\s*grid/)
    expect(narrow).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)/)
    expect(narrow).toMatch(/\.search-facets\s*\{[^}]*width:\s*auto/)
    expect(filterClassGrid).toMatch(/grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/)
    expect(filterStyles).toContain('overflow-wrap: anywhere')
    const labelWrapRule = /(?:^|,)\s*\.sfp-btn-label\s*(?=,|\{)[^{}]*\{[^{}]*\boverflow-wrap\s*:\s*anywhere\s*(?:;|(?=\}))/m
    const hasLabelWrapRule = (source: string): boolean => labelWrapRule.test(source)

    expect(hasLabelWrapRule('.sfp-btn-label { overflow-wrap: anywhere; }')).toBe(true)
    expect(hasLabelWrapRule('.sfp-btn-label, .sfp-count { overflow-wrap: anywhere; }')).toBe(true)
    expect(hasLabelWrapRule('.sfp-btn-label { line-height: 1.2; }')).toBe(false)
    expect(hasLabelWrapRule('.sfp-tag, .sfp-count { overflow-wrap: anywhere; }')).toBe(false)
    expect(hasLabelWrapRule('.sfp-btn-label-extra { overflow-wrap: anywhere; }')).toBe(false)
    expect(hasLabelWrapRule('.sfp-btn-label-extra, .sfp-count { overflow-wrap: anywhere; }')).toBe(false)
    expect(hasLabelWrapRule(facetStyles)).toBe(true)
    expect(pageSource).toMatch(/\.search-content\s*\{[^}]*overflow-y:\s*auto/)
    expect(facetStyles).not.toMatch(/overflow-y\s*:\s*(?:auto|scroll)\b|\.sfp-list\s*\{[^}]*max-height\s*:/i)
  })
})
