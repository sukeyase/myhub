import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'
import AppIcon from '../../components/common/AppIcon.vue'
import SearchFilterControls from '../../components/search/SearchFilterControls.vue'
import type { CategoryRecord } from '../../types/category'
import type { SearchConditions } from '../../types/search'

type ResourceClassOption = { readonly key: string; readonly resourceTypes: readonly string[] }

const RESOURCE_CLASS_OPTIONS = [
  { key: 'singleImage', resourceTypes: ['singleImage'] },
  { key: 'manga', resourceTypes: ['manga'] },
  { key: 'software', resourceTypes: ['software'] },
  { key: 'games', resourceTypes: ['games'] },
  { key: 'movie', resourceTypes: ['video'] },
  { key: 'anime', resourceTypes: ['videoFolder'] },
  { key: 'novel', resourceTypes: ['novel'] },
  { key: 'website', resourceTypes: ['website'] },
  { key: 'sound', resourceTypes: ['audio', 'audioFolder'] },
  { key: 'other', resourceTypes: ['other'] },
] as const

const EXPECTED_ICON_KEYS = [
  ['singleImage', 'single-image'],
  ['manga', 'manga'],
  ['software', 'software'],
  ['games', 'game'],
  ['movie', 'video'],
  ['anime', 'anime'],
  ['novel', 'novel'],
  ['website', 'website'],
  ['sound', 'audio'],
  ['other', 'other'],
] as const

const UNKNOWN_CLASS_OPTION = {
  key: 'unmapped-resource-class',
  resourceTypes: ['unmapped-resource-class'],
} as const

const CATEGORY: CategoryRecord = {
  id: 'search-class-icon-category-fixture',
  kind: 'custom',
  displayName: '阅读资料',
  icon: '',
  color: '',
  description: '',
  allowedResourceTypes: [],
  parentId: null,
  sortOrder: 0,
  isHidden: false,
  version: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

type MountedWrapper = { unmount: () => void }
type OwnedMount = { wrapper: MountedWrapper; host: HTMLElement }
const ownedMounts = new Set<OwnedMount>()
const originalLanguage = getCurrentLanguage()
let externalSentinel: HTMLElement | null = null

function mountWithOwnedHost<T extends MountedWrapper>(factory: (host: HTMLElement) => T): T {
  const host = document.createElement('div')
  document.body.appendChild(host)
  try {
    const wrapper = factory(host)
    ownedMounts.add({ wrapper, host })
    return wrapper
  } catch (error) {
    host.remove()
    throw error
  }
}

function dispose<T extends MountedWrapper>(wrapper: T): void {
  const owner = Array.from(ownedMounts).find((entry) => entry.wrapper === wrapper)
  if (!owner) throw new Error('Cannot dispose a wrapper without its owned host')
  try {
    wrapper.unmount()
  } finally {
    try {
      owner.host.remove()
    } finally {
      ownedMounts.delete(owner)
    }
  }
  if (owner.host.isConnected) throw new Error('Owned mount host remained connected after cleanup')
}

function conditions(overrides: Partial<SearchConditions> = {}): SearchConditions {
  return {
    tags: [],
    tagMode: 'all',
    excludeTags: [],
    keyword: '',
    categoryIds: [],
    resourceTypes: [],
    favorite: false,
    availability: 'any',
    sort: 'relevance',
    createdAtFrom: '',
    createdAtTo: '',
    updatedAtFrom: '',
    updatedAtTo: '',
    ...overrides,
  }
}

function mountControls(overrides: {
  conditions?: SearchConditions
  categories?: readonly CategoryRecord[]
  categoriesLoading?: boolean
  categoriesError?: string
  resourceClassOptions?: readonly ResourceClassOption[]
} = {}) {
  return mountWithOwnedHost((host) => mount(SearchFilterControls, {
    props: {
      conditions: overrides.conditions ?? conditions(),
      categories: overrides.categories ?? [],
      categoriesLoading: overrides.categoriesLoading ?? false,
      categoriesError: overrides.categoriesError ?? '',
      resourceClassOptions: overrides.resourceClassOptions ?? RESOURCE_CLASS_OPTIONS,
    },
    global: { plugins: [i18n] },
    attachTo: host,
  }))
}

function scopedStyleRule(source: string, selector: RegExp): string {
  const match = selector.exec(source)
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

beforeEach(() => {
  setLanguage('zh-CN')
  externalSentinel = document.createElement('span')
  externalSentinel.dataset.searchResourceClassIconSentinel = 'preserve'
  document.body.appendChild(externalSentinel)
})

afterEach(() => {
  let cleanupFailed = false
  let cleanupError: unknown
  let sentinelPreserved = false
  try {
    for (const owner of Array.from(ownedMounts).reverse()) {
      try {
        dispose(owner.wrapper)
      } catch (error) {
        if (!cleanupFailed) cleanupError = error
        cleanupFailed = true
      }
    }
  } finally {
    sentinelPreserved = externalSentinel !== null
      && externalSentinel.isConnected
      && document.body.contains(externalSentinel)
    try {
      externalSentinel?.remove()
    } finally {
      externalSentinel = null
      setLanguage(originalLanguage)
    }
  }
  if (cleanupFailed) throw cleanupError
  expect(ownedMounts.size).toBe(0)
  expect(sentinelPreserved).toBe(true)
})

describe('SearchFilterControls resource-class icon presentation', () => {
  it('renders all ten classes through the real AppIcon registry with matching decorative 18px SVGs', () => {
    const wrapper = mountControls()
    try {
      const buttons = wrapper.findAll('[data-resource-class]')
      expect(buttons.map((button) => button.attributes('data-resource-class'))).toEqual(
        RESOURCE_CLASS_OPTIONS.map((option) => option.key),
      )
      expect(wrapper.findAllComponents(AppIcon)).toHaveLength(RESOURCE_CLASS_OPTIONS.length)

      for (const [classKey, iconKey] of EXPECTED_ICON_KEYS) {
        const button = wrapper.get('[data-resource-class=\"' + classKey + '\"]')
        const icon = button.get('svg.app-icon')
        expect(button.find('.filter-class-label').text()).not.toBe('')
        expect(icon.attributes('data-icon-key')).toBe(iconKey)
        expect(icon.attributes('width')).toBe('18')
        expect(icon.attributes('height')).toBe('18')
        expect(icon.attributes('aria-hidden')).toBe('true')
        expect(icon.attributes('role')).toBeUndefined()
        expect(icon.attributes('aria-label')).toBeUndefined()
      }
    } finally {
      dispose(wrapper)
    }
  })

  it('uses the registry placeholder for an unknown class key without exposing it as an accessible image', () => {
    const wrapper = mountControls({
      resourceClassOptions: [...RESOURCE_CLASS_OPTIONS, UNKNOWN_CLASS_OPTION],
    })
    try {
      const icon = wrapper.get('[data-resource-class=\"unmapped-resource-class\"] svg.app-icon')
      expect(wrapper.findAllComponents(AppIcon)).toHaveLength(RESOURCE_CLASS_OPTIONS.length + 1)
      expect(icon.attributes('data-icon-key')).toBe('placeholder')
      expect(icon.attributes('width')).toBe('18')
      expect(icon.attributes('height')).toBe('18')
      expect(icon.attributes('aria-hidden')).toBe('true')
      expect(icon.attributes('role')).toBeUndefined()
      expect(icon.attributes('aria-label')).toBeUndefined()
    } finally {
      dispose(wrapper)
    }
  })

  it('announces none, full and partial selection through the existing public control state', async () => {
    const wrapper = mountControls({
      conditions: conditions({ resourceTypes: ['manga', 'audio'] }),
    })
    try {
      const manga = wrapper.get('[data-resource-class=\"manga\"]')
      const sound = wrapper.get('[data-resource-class=\"sound\"]')
      const games = wrapper.get('[data-resource-class=\"games\"]')

      expect(manga.attributes('data-selection-state')).toBe('selected')
      expect(manga.attributes('aria-pressed')).toBe('true')
      expect(sound.attributes('data-selection-state')).toBe('partial')
      expect(sound.attributes('aria-pressed')).toBe('mixed')
      expect(games.attributes('data-selection-state')).toBe('none')
      expect(games.attributes('aria-pressed')).toBe('false')

      await wrapper.setProps({
        conditions: conditions({ resourceTypes: ['manga', 'audio', 'audioFolder'] }),
      })
      expect(sound.attributes('data-selection-state')).toBe('selected')
      expect(sound.attributes('aria-pressed')).toBe('true')

      await wrapper.setProps({ conditions: conditions() })
      expect(manga.attributes('data-selection-state')).toBe('none')
      expect(manga.attributes('aria-pressed')).toBe('false')
      expect(sound.attributes('data-selection-state')).toBe('none')
      expect(sound.attributes('aria-pressed')).toBe('false')
    } finally {
      dispose(wrapper)
    }
  })

  it('emits the exact selected class range for none, partial and full buttons without retry events', async () => {
    const wrapper = mountControls({
      conditions: conditions({ resourceTypes: ['manga', 'audio'] }),
    })
    try {
      await wrapper.get('[data-resource-class=\"games\"]').trigger('click')
      expect(wrapper.emitted('change')?.[0]?.[0]).toEqual({
        resourceTypes: ['manga', 'audio', 'games'],
      })

      await wrapper.setProps({
        conditions: conditions({ resourceTypes: ['manga', 'audio'] }),
      })
      await wrapper.get('[data-resource-class=\"sound\"]').trigger('click')
      expect(wrapper.emitted('change')?.[1]?.[0]).toEqual({ resourceTypes: ['manga'] })

      await wrapper.setProps({
        conditions: conditions({ resourceTypes: ['manga', 'audio', 'audioFolder'] }),
      })
      await wrapper.get('[data-resource-class=\"sound\"]').trigger('click')
      expect(wrapper.emitted('change')?.[2]?.[0]).toEqual({ resourceTypes: ['manga'] })

      await wrapper.setProps({
        conditions: conditions({ resourceTypes: ['manga', 'novel'] }),
      })
      await wrapper.get('[data-resource-class=\"manga\"]').trigger('click')
      expect(wrapper.emitted('change')?.[3]?.[0]).toEqual({ resourceTypes: ['novel'] })
      expect(wrapper.emitted('change')).toHaveLength(4)
      expect(wrapper.emitted('retry')).toBeUndefined()
    } finally {
      dispose(wrapper)
    }
  })

  it('preserves the more-filters disclosure, current option lists and input change payloads', async () => {
    const wrapper = mountControls({
      categories: [CATEGORY],
      conditions: conditions({
        categoryIds: [CATEGORY.id],
        favorite: true,
        availability: 'drive-offline',
        sort: 'updatedAt',
        createdAtFrom: '2026-01-02',
        updatedAtTo: '2026-03-04',
      }),
    })
    try {
      const toggle = wrapper.get('[data-more-filters-toggle]')
      expect(toggle.attributes('aria-expanded')).toBe('false')
      expect(wrapper.find('[data-more-filters-content]').exists()).toBe(false)

      await toggle.trigger('click')
      expect(toggle.attributes('aria-expanded')).toBe('true')
      expect(wrapper.find('[data-more-filters-content]').exists()).toBe(true)
      expect(wrapper.get<HTMLInputElement>('[data-category-id=\"' + CATEGORY.id + '\"]').element.checked).toBe(true)
      expect(wrapper.get<HTMLInputElement>('[data-filter=\"favorite\"]').element.checked).toBe(true)
      expect(wrapper.get<HTMLSelectElement>('[data-filter=\"availability\"]').element.value).toBe('drive-offline')
      expect(wrapper.get<HTMLSelectElement>('[data-filter=\"sort\"]').element.value).toBe('updatedAt')
      expect(wrapper.get<HTMLInputElement>('[data-filter=\"createdAtFrom\"]').element.value).toBe('2026-01-02')
      expect(wrapper.get<HTMLInputElement>('[data-filter=\"updatedAtTo\"]').element.value).toBe('2026-03-04')
      expect(wrapper.findAll('[data-filter=\"availability\"] option').map((option) => option.attributes('value')))
        .toEqual(['any', 'available', 'missing', 'drive-offline', 'unknown'])
      expect(wrapper.findAll('[data-filter=\"sort\"] option').map((option) => option.attributes('value')))
        .toEqual(['relevance', 'recentlyAdded', 'updatedAt', 'name', 'favorite'])

      await wrapper.get<HTMLInputElement>('[data-filter=\"favorite\"]').setValue(false)
      expect(wrapper.emitted('change')?.[0]?.[0]).toEqual({ favorite: false })
      await wrapper.get('[data-category-id=\"' + CATEGORY.id + '\"]').setValue(false)
      expect(wrapper.emitted('change')?.[1]?.[0]).toEqual({ categoryIds: [] })
      await wrapper.get<HTMLSelectElement>('[data-filter=\"availability\"]').setValue('any')
      expect(wrapper.emitted('change')?.[2]?.[0]).toEqual({ availability: 'any' })
      await wrapper.get<HTMLSelectElement>('[data-filter=\"sort\"]').setValue('name')
      expect(wrapper.emitted('change')?.[3]?.[0]).toEqual({ sort: 'name' })
      await wrapper.get<HTMLInputElement>('[data-filter=\"createdAtFrom\"]').setValue('2026-02-03')
      expect(wrapper.emitted('change')?.[4]?.[0]).toEqual({ createdAtFrom: '2026-02-03' })
      expect(wrapper.emitted('retry')).toBeUndefined()
    } finally {
      dispose(wrapper)
    }
  })

  it('keeps two columns, 44px targets, font-scaled icons and an equal content inset for each state', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/components/search/SearchFilterControls.vue'),
      'utf8',
    )
    const styles = source.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1] ?? ''
    const gridRule = scopedStyleRule(styles, /\.filter-class-grid\s*\{/)
    const buttonRule = scopedStyleRule(styles, /\.filter-class-button\s*\{/)
    const iconRule = scopedStyleRule(styles, /\.filter-class-icon\s*\{/)
    const labelRule = scopedStyleRule(styles, /\.filter-class-label\s*\{/)
    const selectedRule = scopedStyleRule(styles, /\.filter-class-button\.is-selected\s*\{/)
    const partialRule = scopedStyleRule(styles, /\.filter-class-button\.is-partial\s*\{/)

    expect(gridRule).toMatch(/grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/)
    expect(buttonRule).toMatch(/min-height:\s*44px/)
    expect(buttonRule).toMatch(/font-size:\s*var\(--font-size-base\)/)
    expect(buttonRule).toMatch(/padding-inline-start:\s*calc\(var\(--spacing-md\)\s*\+\s*var\(--spacing-xs\)\)/)
    expect(buttonRule).toMatch(/gap:\s*var\(--spacing-xs\)/)
    expect(iconRule).toMatch(/width:\s*1\.125rem/)
    expect(iconRule).toMatch(/height:\s*1\.125rem/)
    expect(iconRule).toMatch(/flex:\s*0 0 auto/)
    expect(labelRule).toMatch(/min-width:\s*0/)
    expect(labelRule).toMatch(/overflow-wrap:\s*anywhere/)
    expect(selectedRule).not.toMatch(/padding\s*:/)
    expect(partialRule).not.toMatch(/padding\s*:/)
    expect(styles).not.toMatch(/\.filter-class-button\.is-(?:selected|partial)\s+\.filter-class-label\s*\{/)
  })
})
