import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import SearchFacetPanel from '../../components/SearchFacetPanel.vue'
import i18n from '../../locales'
import type { SearchFacet } from '../../types/search'

const LONG_FACET: SearchFacet = {
  tagCanonical: 'topic_long_name',
  tagDisplay: '长篇阅读资料整理-and-a-long-English-tag-name',
  includeCount: 123456,
  anyCount: 0,
  excludeCount: 654321,
}

const REPLACED_FACET: SearchFacet = {
  tagCanonical: 'topic_stable_key',
  tagDisplay: '当前标签🌿-with-a-long-name',
  includeCount: 700001,
  anyCount: 0,
  excludeCount: 42,
}

async function withChineseLocale(run: () => Promise<void>): Promise<void> {
  const previousLocale = i18n.global.locale.value
  try {
    i18n.global.locale.value = 'zh-CN'
    await run()
  } finally {
    i18n.global.locale.value = previousLocale
  }
}

function createOwnedHost(): { host: HTMLElement; sentinel: HTMLElement } {
  const sentinel = document.createElement('span')
  sentinel.dataset.searchFacetExternalSentinel = 'keep'
  const host = document.createElement('div')
  host.dataset.searchFacetOwnedHost = 'true'
  document.body.append(sentinel, host)
  return { host, sentinel }
}

function removeOwnedHost(host: HTMLElement, sentinel: HTMLElement): void {
  host.remove()
  const sentinelStayedConnected = sentinel.isConnected
  sentinel.remove()
  expect(sentinelStayedConnected).toBe(true)
}

function scopedFacetStyles(): string {
  const source = readFileSync(resolve(process.cwd(), 'src/components/SearchFacetPanel.vue'), 'utf8')
  return source.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1] ?? ''
}

function cssRuleBody(styles: string, selector: RegExp): string {
  const match = selector.exec(styles)
  if (!match) return ''
  const open = styles.indexOf('{', match.index)
  if (open < 0) return ''

  let depth = 0
  for (let index = open; index < styles.length; index += 1) {
    if (styles[index] === '{') depth += 1
    if (styles[index] === '}') {
      depth -= 1
      if (depth === 0) return styles.slice(open + 1, index)
    }
  }
  return ''
}

describe('SearchFacetPanel Tag row presentation', () => {
  it('keeps long Tag names and independent zero and six-digit counts intact', async () => {
    await withChineseLocale(async () => {
      const { host, sentinel } = createOwnedHost()
      let unmountPanel = () => {}
      try {
        const panel = mount(SearchFacetPanel, {
          attachTo: host,
          props: {
            facets: [
              LONG_FACET,
              { ...LONG_FACET, tagCanonical: 'topic_zero', tagDisplay: '零值', includeCount: 0, anyCount: 5, excludeCount: 6 },
            ],
          },
          global: { plugins: [i18n] },
        })
        unmountPanel = () => panel.unmount()

        const items = panel.findAll('.sfp-item')
        expect(items).toHaveLength(2)
        expect(items[0].find('.sfp-tag').text()).toBe(`#${LONG_FACET.tagDisplay}`)
        expect(items[0].find('[data-facet-action="include"] .sfp-count').text()).toBe('123456')
        expect(items[0].find('[data-facet-action="any"] .sfp-count').text()).toBe('0')
        expect(items[0].find('[data-facet-action="exclude"] .sfp-count').text()).toBe('654321')
        expect(items[1].find('[data-facet-action="include"] .sfp-count').text()).toBe('0')
      } finally {
        try {
          unmountPanel()
        } finally {
          removeOwnedHost(host, sentinel)
        }
      }
    })
  })

  it('emits the complete current facet on each of the three independent actions', async () => {
    await withChineseLocale(async () => {
      const facet: SearchFacet = {
        tagCanonical: 'topic_payload',
        tagDisplay: '完整 payload🌱',
        includeCount: 13,
        anyCount: 21,
        excludeCount: 34,
      }
      const { host, sentinel } = createOwnedHost()
      let unmountPanel = () => {}
      try {
        const panel = mount(SearchFacetPanel, {
          attachTo: host,
          props: { facets: [facet] },
          global: { plugins: [i18n] },
        })
        unmountPanel = () => panel.unmount()

        await panel.get('[data-facet-action="include"]').trigger('click')
        await panel.get('[data-facet-action="any"]').trigger('click')
        await panel.get('[data-facet-action="exclude"]').trigger('click')

        expect(panel.emitted('facet-include')).toEqual([[facet]])
        expect(panel.emitted('facet-any')).toEqual([[facet]])
        expect(panel.emitted('facet-exclude')).toEqual([[facet]])
        expect(panel.emitted('retry')).toBeUndefined()
      } finally {
        try {
          unmountPanel()
        } finally {
          removeOwnedHost(host, sentinel)
        }
      }
    })
  })

  it('uses the replacement facet after props change under the same canonical key', async () => {
    await withChineseLocale(async () => {
      const previousFacet: SearchFacet = {
        tagCanonical: REPLACED_FACET.tagCanonical,
        tagDisplay: '旧标签',
        includeCount: 1,
        anyCount: 2,
        excludeCount: 3,
      }
      const { host, sentinel } = createOwnedHost()
      let unmountPanel = () => {}
      try {
        const panel = mount(SearchFacetPanel, {
          attachTo: host,
          props: { facets: [previousFacet] },
          global: { plugins: [i18n] },
        })
        unmountPanel = () => panel.unmount()

        await panel.setProps({ facets: [REPLACED_FACET] })

        const item = panel.get('[data-facet-tag="topic_stable_key"]')
        expect(item.find('.sfp-tag').text()).toBe(`#${REPLACED_FACET.tagDisplay}`)
        expect(item.find('[data-facet-action="include"]').attributes('data-facet-count')).toBe('700001')
        expect(item.find('[data-facet-action="any"] .sfp-count').text()).toBe('0')

        await item.get('[data-facet-action="any"]').trigger('click')

        expect(panel.emitted('facet-any')).toEqual([[REPLACED_FACET]])
        expect(panel.emitted('facet-include')).toBeUndefined()
        expect(panel.emitted('facet-exclude')).toBeUndefined()
      } finally {
        try {
          unmountPanel()
        } finally {
          removeOwnedHost(host, sentinel)
        }
      }
    })
  })

  it('prioritizes loading, error, no-results, no-tags, then current facets and keeps retry wired', async () => {
    await withChineseLocale(async () => {
      const { host, sentinel } = createOwnedHost()
      let unmountPanel = () => {}
      try {
        const panel = mount(SearchFacetPanel, {
          attachTo: host,
          props: { facets: [LONG_FACET], searched: true, loading: true, hasError: true, total: 0 },
          global: { plugins: [i18n] },
        })
        unmountPanel = () => panel.unmount()

        expect(panel.find('[data-facet-state="loading"]').exists()).toBe(true)
        expect(panel.find('[data-facet-state="error"]').exists()).toBe(false)
        expect(panel.find('[data-facet-state="no-results"]').exists()).toBe(false)
        expect(panel.find('.sfp-item').exists()).toBe(false)

        await panel.setProps({ loading: false })
        expect(panel.find('[data-facet-state="error"]').attributes('role')).toBe('alert')
        await panel.get('.sfp-retry').trigger('click')
        expect(panel.emitted('retry')).toEqual([[]])

        await panel.setProps({ hasError: false, total: 0 })
        expect(panel.find('[data-facet-state="no-results"]').exists()).toBe(true)

        await panel.setProps({ total: 5, facets: [] })
        expect(panel.find('[data-facet-state="no-tags"]').exists()).toBe(true)

        await panel.setProps({ facets: [LONG_FACET] })
        expect(panel.find('[data-facet-state]').exists()).toBe(false)
        expect(panel.find('.sfp-item').exists()).toBe(true)
        expect(panel.emitted('retry')).toEqual([[]])
      } finally {
        try {
          unmountPanel()
        } finally {
          removeOwnedHost(host, sentinel)
        }
      }
    })
  })

  it('uses centered vertical actions with wrapping counts while leaving layout pixels to runtime review', () => {
    const styles = scopedFacetStyles()
    const actions = cssRuleBody(styles, /^\.sfp-actions\s*\{/m)
    const button = cssRuleBody(styles, /^\.sfp-btn\s*\{/m)
    const label = cssRuleBody(styles, /^\.sfp-btn-label,\s*\.sfp-count\s*\{/m)
    const tag = cssRuleBody(styles, /^\.sfp-tag\s*\{/m)
    const list = cssRuleBody(styles, /^\.sfp-list\s*\{/m)
    const item = cssRuleBody(styles, /^\.sfp-item\s*\{/m)
    const surfaceRules = [
      cssRuleBody(styles, /^\.search-facet-panel\s*\{/m),
      item,
      button,
    ].join('\n')

    expect(actions).toMatch(/grid-template-columns\s*:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/)
    expect(button).toMatch(/flex-direction\s*:\s*column/)
    expect(button).toMatch(/align-items\s*:\s*center/)
    expect(button).toMatch(/justify-content\s*:\s*center/)
    expect(button).toMatch(/min-width\s*:\s*0/)
    expect(button).toMatch(/min-height\s*:\s*44px/)
    expect(button).not.toMatch(/(?:^|;)\s*height\s*:/)
    expect(label).toMatch(/min-width\s*:\s*0/)
    expect(label).toMatch(/max-width\s*:\s*100%/)
    expect(label).toMatch(/overflow-wrap\s*:\s*anywhere/)
    expect(tag).toMatch(/min-width\s*:\s*0/)
    expect(tag).toMatch(/overflow-wrap\s*:\s*anywhere/)
    expect(tag).not.toMatch(/text-overflow\s*:/)
    expect(tag).not.toMatch(/line-clamp\s*:/)

    const count = cssRuleBody(styles, /^\.sfp-count\s*\{(?=[^}]*font-variant-numeric)/m)
    expect(count).toMatch(/font-variant-numeric\s*:\s*tabular-nums/)
    expect(count).not.toMatch(/white-space\s*:\s*nowrap/)

    expect(styles).not.toMatch(/\boverflow-y\s*:\s*(?:auto|scroll)\b/)
    expect(list).not.toMatch(/\bmax-height\s*:/)
    expect(list).not.toMatch(/\boverflow(?:-y)?\s*:\s*(?:auto|scroll)\b/)
    expect(item).not.toMatch(/\bmax-height\s*:/)
    expect(item).not.toMatch(/\boverflow(?:-y)?\s*:\s*(?:auto|scroll)\b/)
    expect(surfaceRules).not.toMatch(/\bbox-shadow\s*:/)
    expect(styles).toContain(":global([data-theme='b'] .search-facet-panel .sfp-item)")
    expect(styles).toContain('border-bottom-style: dashed')
    expect(styles).toContain(":global([data-theme='d'] .search-facet-panel .sfp-title::after)")
  })
})
