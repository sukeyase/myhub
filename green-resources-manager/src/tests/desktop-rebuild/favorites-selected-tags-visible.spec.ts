import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { nextTick } from 'vue'

interface FavoriteRow {
  id: string
  resourceType: 'games' | 'novel'
  pageId: 'games' | 'novels'
  jsonData: {
    id: string
    name: string
    description: string
    tags: string[]
    resourcePath: string
    resourceType: 'game' | 'novel'
    addedDate: string
    isFavorite: boolean
  }
}

interface FavoriteListData {
  items: FavoriteRow[]
  total: number
  truncated: boolean
  skippedOrphans: number
  skippedPageIds: string[]
  skippedInvalidRows: number
}

type FavoriteListResult =
  | { ok: true; data: FavoriteListData }
  | { ok: false; code: string }

interface FavoriteChangedPayload {
  resourceType: string
  resourceId: string
  isFavorite: boolean
}

function resourceLabel(value: unknown): string {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object' && 'value' in value) {
    return typeof value.value === 'string' ? value.value : ''
  }
  return ''
}

const routerPush = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: routerPush }),
  useRoute: () => ({ query: {}, params: {}, meta: {} }),
}))

vi.mock('../../utils/PageConfigManager', () => {
  const manager = {
    init: vi.fn().mockResolvedValue(undefined),
    getPages: vi.fn().mockResolvedValue([
      { id: 'games', isHidden: false },
      { id: 'novels', isHidden: false },
    ]),
  }
  return { default: manager, pageConfigManager: manager }
})

vi.mock('../../configs/pages/PageConfigLoader.ts', () => ({
  pageConfigLoader: {
    getPageConfig: (id: string) => {
      const pages: Record<string, { id: string; name: string }> = {
        games: { id: 'games', name: '游戏' },
        novels: { id: 'novels', name: '小说' },
      }
      return pages[id] ?? null
    },
  },
}))

// This leaf preserves resource names only; this spec does not assert MediaCard visuals.
vi.mock('../../components/MediaCard.vue', async () => {
  const vue = await import('vue')
  return {
    default: vue.defineComponent({
      name: 'FavoritesSelectedTagsIdentityLeaf',
      props: { item: { type: Object, required: true } },
      setup(props) {
        const item = props.item as Record<string, unknown>
        const name = resourceLabel(item['name'])
        return () => vue.h('article', {
          class: 'favorites-selected-tags-resource',
          'data-resource-name': name,
        }, name)
      },
    }),
  }
})

import FavoritesView from '../../pages/FavoritesView.vue'
import i18n from '../../locales'

const favoritesList = vi.fn<(...args: unknown[]) => Promise<FavoriteListResult>>()
const disposeSpy = vi.fn<() => void>()
const broadcastListener: { current: ((payload: FavoriteChangedPayload) => void) | null } = {
  current: null,
}
let previousElectronApi: PropertyDescriptor | undefined
let previousLocale: typeof i18n.global.locale.value
const mountedWrappers: VueWrapper[] = []

function makeGameRow(id: string, name: string, tags: string[] = []): FavoriteRow {
  return {
    id,
    resourceType: 'games',
    pageId: 'games',
    jsonData: {
      id,
      name,
      description: '',
      tags,
      resourcePath: 'D:\\resources\\' + id,
      resourceType: 'game',
      addedDate: '2026-01-01T00:00:00.000Z',
      isFavorite: true,
    },
  }
}

function okList(items: FavoriteRow[]): FavoriteListResult {
  return {
    ok: true,
    data: {
      items,
      total: items.length,
      truncated: false,
      skippedOrphans: 0,
      skippedPageIds: [],
      skippedInvalidRows: 0,
    },
  }
}

function mountFavorites(): VueWrapper {
  const wrapper = mount(FavoritesView, {
    global: { plugins: [i18n, createPinia()] },
  })
  mountedWrappers.push(wrapper)
  return wrapper
}

function tagOption(wrapper: VueWrapper, tag: string): DOMWrapper<Element> {
  const option = wrapper.findAll('.favorites-tag-options .favorites-tag-chip')
    .find((candidate) => candidate.find('.favorites-tag-name').text() === tag)
  if (!option) throw new Error('Expected a Tag filter option for ' + tag)
  return option
}

function selectedTagButton(wrapper: VueWrapper, tag: string): DOMWrapper<Element> {
  const button = wrapper.findAll('.favorites-selected-tag')
    .find((candidate) => candidate.find('.favorites-selected-tag-name').text() === tag)
  if (!button) throw new Error('Expected a removable selected Tag for ' + tag)
  return button
}

function resultSummaryText(wrapper: VueWrapper): string {
  const summary = wrapper.find('.favorites-result-summary')
  if (!summary.exists()) throw new Error('Expected the loaded-results status row to be present')
  return summary.text()
}

function translatedSummary(count: number, loaded: number): string {
  return i18n.global.t('common.favorites.resultSummary', { count, loaded })
}

beforeEach(() => {
  favoritesList.mockReset()
  disposeSpy.mockClear()
  routerPush.mockClear()
  broadcastListener.current = null
  previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  previousLocale = i18n.global.locale.value
  i18n.global.locale.value = 'zh-CN'

  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value: {
      favoritesList,
      favoriteSet: vi.fn().mockResolvedValue({ ok: true }),
      onResourceFavoriteChanged: (listener: (payload: FavoriteChangedPayload) => void) => {
        broadcastListener.current = listener
        return disposeSpy
      },
    },
  })
})

afterEach(() => {
  try {
    for (const wrapper of mountedWrappers.splice(0)) wrapper.unmount()
  } finally {
    if (previousElectronApi) {
      Object.defineProperty(window, 'electronAPI', previousElectronApi)
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
    i18n.global.locale.value = previousLocale
    vi.useRealTimers()
    vi.restoreAllMocks()
  }
})

describe('FavoritesView selected Tags', () => {
  it('keeps selected Tags removable after folding without reopening the disclosure', async () => {
    favoritesList.mockResolvedValue(okList([
      makeGameRow('g1', '双重标签', ['shared', 'other']),
      makeGameRow('g2', '共享标签', ['shared']),
      makeGameRow('g3', '另一标签', ['other']),
    ]))

    const wrapper = mountFavorites()
    await flushPromises()

    const details = wrapper.find('.favorites-tag-disclosure').element as HTMLDetailsElement
    expect(details.open).toBe(true)
    await tagOption(wrapper, 'shared').trigger('click')
    await tagOption(wrapper, 'other').trigger('click')
    expect(resultSummaryText(wrapper)).toBe(translatedSummary(1, 3))

    details.open = false
    await nextTick()

    const strip = wrapper.find('.favorites-selected-tags')
    expect(strip.exists()).toBe(true)
    expect(details.open).toBe(false)
    expect(details.contains(strip.element)).toBe(false)
    expect(wrapper.find('.favorites-filters').element.contains(strip.element)).toBe(false)

    const removeShared = selectedTagButton(wrapper, 'shared')
    expect(removeShared.element.tagName).toBe('BUTTON')
    expect(removeShared.attributes('aria-label')).toBe(
      i18n.global.t('common.favorites.removeTag', { tag: 'shared' }),
    )
    await removeShared.trigger('click')

    expect(resultSummaryText(wrapper)).toBe(translatedSummary(2, 3))
    expect(wrapper.findAll('.favorites-selected-tag')).toHaveLength(1)
    expect(selectedTagButton(wrapper, 'other').exists()).toBe(true)
    expect(details.open).toBe(false)
  })

  it('shows the strip only for selected Tags and removes it when filters are cleared', async () => {
    favoritesList.mockResolvedValue(okList([
      makeGameRow('g1', '待筛选资源', ['清理']),
    ]))

    const wrapper = mountFavorites()
    await flushPromises()

    expect(wrapper.find('.favorites-selected-tags').exists()).toBe(false)
    await tagOption(wrapper, '清理').trigger('click')
    expect(wrapper.find('.favorites-selected-tags').exists()).toBe(true)

    await wrapper.find('.favorites-clear-btn').trigger('click')

    expect(wrapper.find('.favorites-selected-tags').exists()).toBe(false)
    expect(wrapper.find('.favorites-clear-btn').exists()).toBe(false)
    expect(tagOption(wrapper, '清理').attributes('aria-pressed')).toBeUndefined()
  })

  it('keeps a selected Tag removable after its last matching favorite leaves the facets', async () => {
    favoritesList.mockResolvedValue(okList([
      makeGameRow('only-match', '唯一匹配项', ['仅有来源']),
    ]))

    const wrapper = mountFavorites()
    await flushPromises()
    await tagOption(wrapper, '仅有来源').trigger('click')

    const listener = broadcastListener.current
    if (!listener) throw new Error('Expected FavoritesView to subscribe to favorite changes')
    listener({ resourceType: 'games', resourceId: 'only-match', isFavorite: false })
    await nextTick()

    expect(wrapper.find('.favorites-filters').exists()).toBe(false)
    expect(wrapper.find('.favorites-tag-options').exists()).toBe(false)
    expect(resultSummaryText(wrapper)).toBe(translatedSummary(0, 0))
    expect(wrapper.find('.favorites-selected-tags').exists()).toBe(true)
    expect(selectedTagButton(wrapper, '仅有来源').exists()).toBe(true)

    await selectedTagButton(wrapper, '仅有来源').trigger('click')

    expect(wrapper.find('.favorites-selected-tags').exists()).toBe(false)
    expect(wrapper.find('.favorites-clear-btn').exists()).toBe(false)
    expect(resultSummaryText(wrapper)).toBe(translatedSummary(0, 0))
  })

  it('renders long Tag text safely and localizes each remove action name', async () => {
    const tag = '<img src=x onerror=alert(1)>' + '超长标签'.repeat(20)
    favoritesList.mockResolvedValue(okList([
      makeGameRow('long-tag', '长标签资源', [tag]),
    ]))

    const wrapper = mountFavorites()
    await flushPromises()
    await tagOption(wrapper, tag).trigger('click')

    const selected = selectedTagButton(wrapper, tag)
    expect(selected.find('.favorites-selected-tag-name').text()).toBe(tag)
    expect(selected.find('img').exists()).toBe(false)

    const localeExpectations: Array<[typeof i18n.global.locale.value, string, string]> = [
      ['zh-CN', '已选标签', '移除标签：' + tag],
      ['zh-TW', '已選標籤', '移除標籤：' + tag],
      ['en', 'Selected tags', 'Remove tag: ' + tag],
      ['ja', '選択中のタグ', tag + 'タグを削除'],
    ]
    for (const [locale, label, removeName] of localeExpectations) {
      i18n.global.locale.value = locale
      await nextTick()
      expect(wrapper.find('.favorites-selected-tags-label').text()).toBe(label)
      expect(selectedTagButton(wrapper, tag).attributes('aria-label')).toBe(removeName)
    }
  })
})
