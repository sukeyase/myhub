import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { defineComponent, h, nextTick } from 'vue'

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

// This leaf exposes resource identity only; the spec does not claim MediaCard styling evidence.
vi.mock('../../components/MediaCard.vue', async () => {
  const vue = await import('vue')
  return {
    default: vue.defineComponent({
      name: 'FavoritesResultSummaryIdentityLeaf',
      props: { item: { type: Object, required: true } },
      setup(props) {
        const item = props.item as Record<string, unknown>
        const name = resourceLabel(item['name'])
        return () => vue.h('article', {
          class: 'favorites-result-summary-resource',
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
const ownedMountContainers: HTMLElement[] = []
const ownedHosts: HTMLElement[] = []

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

function makeNovelRow(id: string, name: string, tags: string[] = []): FavoriteRow {
  return {
    id,
    resourceType: 'novel',
    pageId: 'novels',
    jsonData: {
      id,
      name,
      description: '',
      tags,
      resourcePath: 'D:\\resources\\' + id,
      resourceType: 'novel',
      addedDate: '2026-01-01T00:00:00.000Z',
      isFavorite: true,
    },
  }
}

function okList(
  items: FavoriteRow[],
  overrides: Partial<FavoriteListData> = {},
): FavoriteListResult {
  return {
    ok: true,
    data: {
      items,
      total: items.length,
      truncated: false,
      skippedOrphans: 0,
      skippedPageIds: [],
      skippedInvalidRows: 0,
      ...overrides,
    },
  }
}

function mountFavorites(attachTo?: HTMLElement): VueWrapper {
  const wrapper = mount(FavoritesView, {
    attachTo,
    global: { plugins: [i18n, createPinia()] },
  })
  mountedWrappers.push(wrapper)
  if (attachTo) {
    const mountContainer = wrapper.element.parentElement
    if (mountContainer instanceof HTMLElement) ownedMountContainers.push(mountContainer)
  }
  return wrapper
}

function unmountTracked(wrapper: VueWrapper): void {
  const index = mountedWrappers.indexOf(wrapper)
  if (index >= 0) mountedWrappers.splice(index, 1)
  wrapper.unmount()
}

function resourceNames(wrapper: VueWrapper): string[] {
  return wrapper.findAll('.favorites-result-summary-resource')
    .map((result) => result.attributes('data-resource-name') ?? '')
}

function chipWithText(wrapper: VueWrapper, selector: string, text: string): DOMWrapper<Element> {
  const chip = wrapper.findAll(selector).find((candidate) => candidate.text().includes(text))
  if (!chip) throw new Error('Expected ' + selector + ' containing ' + text)
  return chip
}

function resultSummaryText(wrapper: VueWrapper): string {
  const summary = wrapper.find('.favorites-result-summary')
  if (!summary.exists()) throw new Error('Expected the loaded-results status row to be present')
  return summary.text()
}

function translatedSummary(count: number, loaded: number): string {
  return i18n.global.t('common.favorites.resultSummary', { count, loaded })
}

const layoutPreferenceKey = 'myhub.resource-view-mode.favorites'
let previousLayoutPreference: string | null

beforeEach(() => {
  previousLayoutPreference = localStorage.getItem(layoutPreferenceKey)
  localStorage.setItem(layoutPreferenceKey, 'grid')
})
afterEach(() => {
  if (previousLayoutPreference === null) localStorage.removeItem(layoutPreferenceKey)
  else localStorage.setItem(layoutPreferenceKey, previousLayoutPreference)
})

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
    for (const container of ownedMountContainers.splice(0)) container.remove()
    for (const host of ownedHosts.splice(0)) host.remove()
  }
})

describe('FavoritesView result summary', () => {
  it('keeps the filtered total at 42 while the second page shows only two cards', async () => {
    const items = Array.from({ length: 42 }, (_, index) =>
      makeGameRow('game-' + index, '收藏-' + index),
    )
    favoritesList.mockResolvedValue(okList(items))

    const wrapper = mountFavorites()
    await flushPromises()

    expect(resultSummaryText(wrapper)).toBe(translatedSummary(42, 42))
    const firstPage = wrapper.findAll('.favorites-grid .favorites-result-summary-resource')
    expect(firstPage).toHaveLength(40)
    expect(wrapper.find('.favorites-result-summary').attributes('role')).toBe('status')
    expect(wrapper.find('.favorites-result-summary').attributes('aria-live')).toBe('polite')

    const pageButtons = wrapper.findAll('.favorites-pagination button')
    const nextPage = pageButtons[1]
    if (!nextPage) throw new Error('Expected a next-page control for 42 loaded favorites')
    await nextPage.trigger('click')

    expect(wrapper.find('.favorites-pagination span').text()).toBe('2 / 2')
    expect(wrapper.findAll('.favorites-grid .favorites-result-summary-resource')).toHaveLength(2)
    expect(resultSummaryText(wrapper)).toBe(translatedSummary(42, 42))
  })

  it('counts type selections as an OR set, updates after removal, and restores all items on clear', async () => {
    const items = [
      ...Array.from({ length: 28 }, (_, index) =>
        makeGameRow('game-' + index, '游戏收藏-' + index),
      ),
      ...Array.from({ length: 14 }, (_, index) =>
        makeNovelRow('novel-' + index, '小说收藏-' + index),
      ),
    ]
    favoritesList.mockResolvedValue(okList(items))

    const wrapper = mountFavorites()
    await flushPromises()

    await chipWithText(wrapper, '.favorites-type-chip', '游戏').trigger('click')
    expect(resultSummaryText(wrapper)).toBe(translatedSummary(28, 42))

    await chipWithText(wrapper, '.favorites-type-chip', '小说').trigger('click')
    expect(resultSummaryText(wrapper)).toBe(translatedSummary(42, 42))

    await chipWithText(wrapper, '.favorites-type-chip', '游戏').trigger('click')
    expect(resultSummaryText(wrapper)).toBe(translatedSummary(14, 42))

    await wrapper.find('.favorites-clear-btn').trigger('click')
    expect(resultSummaryText(wrapper)).toBe(translatedSummary(42, 42))
  })

  it('counts the name, type and Tag intersection as selections are added and removed', async () => {
    favoritesList.mockResolvedValue(okList([
      makeGameRow('g1', '星际远航', ['宇宙', '幻想', '连载']),
      makeGameRow('g2', '星际棋局', ['宇宙', '幻想']),
      makeGameRow('g3', '星际日常', ['宇宙', '连载']),
      makeNovelRow('n1', '星际小说', ['宇宙', '幻想', '连载']),
      makeGameRow('g4', '银河远航', ['宇宙', '幻想', '连载']),
      makeGameRow('g5', '星际空白', ['幻想', '连载']),
    ]))

    const wrapper = mountFavorites()
    await flushPromises()
    await wrapper.find('input.favorites-search').setValue('星际')
    await chipWithText(wrapper, '.favorites-type-chip', '游戏').trigger('click')
    await chipWithText(wrapper, '.favorites-tag-chip', '宇宙').trigger('click')
    await chipWithText(wrapper, '.favorites-tag-chip', '幻想').trigger('click')

    expect(resourceNames(wrapper)).toEqual(['星际远航', '星际棋局'])
    expect(resultSummaryText(wrapper)).toBe(translatedSummary(2, 6))

    await chipWithText(wrapper, '.favorites-tag-chip', '连载').trigger('click')
    expect(resourceNames(wrapper)).toEqual(['星际远航'])
    expect(resultSummaryText(wrapper)).toBe(translatedSummary(1, 6))

    await chipWithText(wrapper, '.favorites-tag-chip', '连载').trigger('click')
    expect(resourceNames(wrapper)).toEqual(['星际远航', '星际棋局'])
    expect(resultSummaryText(wrapper)).toBe(translatedSummary(2, 6))
  })

  it('shows zero of zero after a successful empty load', async () => {
    favoritesList.mockResolvedValue(okList([]))

    const wrapper = mountFavorites()
    await flushPromises()

    expect(resultSummaryText(wrapper)).toBe(translatedSummary(0, 0))
    expect(wrapper.text()).toContain(i18n.global.t('common.favorites.empty'))
  })

  it('keeps the loaded count when filters return no matches and restores it when cleared', async () => {
    const items = Array.from({ length: 42 }, (_, index) =>
      makeGameRow('game-' + index, '收藏-' + index),
    )
    favoritesList.mockResolvedValue(okList(items))

    const wrapper = mountFavorites()
    await flushPromises()
    await wrapper.find('input.favorites-search').setValue('没有这个名字')

    expect(resultSummaryText(wrapper)).toBe(translatedSummary(0, 42))
    expect(wrapper.text()).toContain(i18n.global.t('common.favorites.filteredEmpty'))

    await wrapper.find('.favorites-clear-btn').trigger('click')
    expect(resultSummaryText(wrapper)).toBe(translatedSummary(42, 42))
  })

  it('hides the count while loading and after an initial error, then restores it through retry', async () => {
    const initialLoad: {
      state: 'not-requested' | 'pending' | 'settled'
      resolve: ((result: FavoriteListResult) => void) | null
    } = { state: 'not-requested', resolve: null }
    const initialLoadError: FavoriteListResult = { ok: false, code: 'DATABASE_ERROR' }
    favoritesList
      .mockImplementationOnce(() => new Promise<FavoriteListResult>((resolve) => {
        initialLoad.state = 'pending'
        initialLoad.resolve = (result) => {
          initialLoad.state = 'settled'
          resolve(result)
        }
      }))
      .mockResolvedValueOnce(okList([makeGameRow('g1', '重试后加载')]))

    vi.useFakeTimers()
    expect(vi.getTimerCount()).toBe(0)

    const rendererHost = document.createElement('div')
    document.body.append(rendererHost)
    ownedHosts.push(rendererHost)
    let rendererWrapper: VueWrapper | null = null
    let rendererTimerCount: number | null = null

    try {
      rendererWrapper = mount(defineComponent({ render: () => h('div') }), {
        attachTo: rendererHost,
      })
      mountedWrappers.push(rendererWrapper)
      const rendererRoot = rendererWrapper.element
      const rendererMountContainer = rendererRoot.parentElement
      if (!(rendererMountContainer instanceof HTMLElement)) {
        throw new Error('Expected the renderer fixture to have an owned HTMLElement container')
      }
      ownedMountContainers.push(rendererMountContainer)

      rendererTimerCount = vi.getTimerCount()
      expect([0, 1]).toContain(rendererTimerCount)
      expect(rendererHost.contains(rendererMountContainer)).toBe(true)
      expect(rendererMountContainer.contains(rendererRoot)).toBe(true)

      unmountTracked(rendererWrapper)
      expect(rendererRoot.isConnected).toBe(false)
      expect(rendererMountContainer.childElementCount).toBe(0)
      expect(vi.getTimerCount()).toBe(rendererTimerCount)
      if (rendererTimerCount === 1) await vi.advanceTimersByTimeAsync(3_000)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      if (rendererWrapper && mountedWrappers.includes(rendererWrapper)) {
        unmountTracked(rendererWrapper)
      }
      if (rendererTimerCount === 1 && vi.getTimerCount() === 1) {
        await vi.advanceTimersByTimeAsync(3_000)
      }
    }

    const host = document.createElement('div')
    document.body.append(host)
    ownedHosts.push(host)
    let wrapper: VueWrapper | null = null
    let viewRoot: Element | null = null
    let mountContainer: HTMLElement | null = null

    try {
      wrapper = mountFavorites(host)
      viewRoot = wrapper.element
      const viewMountContainer = viewRoot.parentElement
      if (!(viewMountContainer instanceof HTMLElement)) {
        throw new Error('Expected the attached FavoritesView to have an owned HTMLElement container')
      }
      mountContainer = viewMountContainer
      expect(host.contains(viewMountContainer)).toBe(true)
      expect(viewMountContainer.contains(viewRoot)).toBe(true)

      await nextTick()
      expect(wrapper.find('.favorites-result-summary').exists()).toBe(false)
      expect(wrapper.text()).toContain(i18n.global.t('common.favorites.loading'))

      await flushPromises()
      expect(favoritesList).toHaveBeenCalledTimes(1)
      expect(initialLoad.state).toBe('pending')
      expect(initialLoad.resolve).not.toBeNull()
      expect(wrapper.find('.favorites-result-summary').exists()).toBe(false)
      expect(wrapper.text()).toContain(i18n.global.t('common.favorites.loading'))

      const finishInitial = initialLoad.resolve
      if (!finishInitial) throw new Error('Expected the owned initial load promise to be pending')
      finishInitial(initialLoadError)
      await flushPromises()
      await nextTick()

      expect(wrapper.find('.favorites-result-summary').exists()).toBe(false)
      expect(wrapper.text()).toContain(i18n.global.t('common.favorites.loadErrorTitle'))

      await wrapper.find('.app-state-block__action').trigger('click')
      await flushPromises()
      await nextTick()

      expect(favoritesList).toHaveBeenCalledTimes(2)
      expect(resultSummaryText(wrapper)).toBe(translatedSummary(1, 1))
    } finally {
      try {
        if (wrapper && mountedWrappers.includes(wrapper)) unmountTracked(wrapper)
      } finally {
        await flushPromises()
        if (initialLoad.state === 'pending') initialLoad.resolve?.(initialLoadError)
        await flushPromises()
        await nextTick()

        if (wrapper) {
          expect(disposeSpy).toHaveBeenCalledTimes(1)
          expect(viewRoot?.isConnected).toBe(false)
          expect(mountContainer?.querySelector('.favorites-view')).toBeNull()
          expect(mountContainer?.childElementCount).toBe(0)
          expect(mountContainer?.textContent).toBe('')
        }
        expect(vi.getTimerCount()).toBe(0)
      }
    }
  })

  it('uses the hydrated loaded count while retaining the repository truncation notice', async () => {
    favoritesList.mockResolvedValue(okList(
      [
        makeGameRow('g1', '已水合一'),
        makeGameRow('g2', '已水合二'),
        makeNovelRow('n1', '已水合三'),
      ],
      { total: 123_456, truncated: true },
    ))

    const wrapper = mountFavorites()
    await flushPromises()

    expect(resultSummaryText(wrapper)).toBe(translatedSummary(3, 3))
    expect(wrapper.text()).toContain(
      i18n.global.t('common.favorites.noticeTruncated', { total: 123_456 }),
    )
  })

  it('keeps the retained result count and stale-data notice after a failed broadcast reload', async () => {
    favoritesList
      .mockResolvedValueOnce(okList([
        makeGameRow('g1', '保留的游戏'),
        makeNovelRow('n1', '保留的小说'),
      ]))
      .mockResolvedValueOnce({ ok: false, code: 'DATABASE_BUSY' })

    const wrapper = mountFavorites()
    await flushPromises()
    expect(resultSummaryText(wrapper)).toBe(translatedSummary(2, 2))

    const listener = broadcastListener.current
    if (!listener) throw new Error('Expected FavoritesView to subscribe to favorite changes')
    vi.useFakeTimers()
    listener({ resourceType: 'games', resourceId: 'new', isFavorite: true })
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()

    expect(wrapper.find('.favorites-notice-error').text()).toContain(
      i18n.global.t('common.favorites.reloadFailed'),
    )
    expect(resultSummaryText(wrapper)).toBe(translatedSummary(2, 2))
  })

  it('updates on a full-identity removal and ignores a late reload after unmount', async () => {
    const initialItems = [
      makeGameRow('duplicate-id', '游戏同号'),
      makeNovelRow('duplicate-id', '小说同号'),
      makeGameRow('g2', '继续保留'),
    ]
    const lateResult: { resolve: ((result: FavoriteListResult) => void) | null } = {
      resolve: null,
    }
    favoritesList
      .mockResolvedValueOnce(okList(initialItems))
      .mockImplementationOnce(() => new Promise((resolve) => { lateResult.resolve = resolve }))

    const host = document.createElement('div')
    document.body.append(host)
    ownedHosts.push(host)
    let wrapper: VueWrapper | null = null

    try {
      wrapper = mountFavorites(host)
      await flushPromises()

      expect(resultSummaryText(wrapper)).toBe(translatedSummary(3, 3))
      const listener = broadcastListener.current
      if (!listener) throw new Error('Expected FavoritesView to subscribe to favorite changes')

      listener({ resourceType: 'games', resourceId: 'duplicate-id', isFavorite: false })
      await nextTick()
      expect(resourceNames(wrapper)).toEqual(['小说同号', '继续保留'])
      expect(resultSummaryText(wrapper)).toBe(translatedSummary(2, 2))

      vi.useFakeTimers()
      listener({ resourceType: 'novel', resourceId: 'late', isFavorite: true })
      await vi.advanceTimersByTimeAsync(300)
      await flushPromises()
      expect(favoritesList).toHaveBeenCalledTimes(2)

      const finishLate = lateResult.resolve
      if (!finishLate) throw new Error('Expected the owned broadcast reload to be pending')
      const summaryElement = wrapper.find('.favorites-result-summary').element as HTMLElement
      const detachedSummaryText = summaryElement.textContent
      const viewRoot = wrapper.element
      const mountContainer = viewRoot.parentElement
      if (!(mountContainer instanceof HTMLElement)) {
        throw new Error('Expected the attached FavoritesView to have an owned mount container')
      }

      unmountTracked(wrapper)
      expect(disposeSpy).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
      expect(viewRoot.isConnected).toBe(false)
      expect(mountContainer.querySelector('.favorites-result-summary')).toBeNull()
      expect(mountContainer.childElementCount).toBe(0)

      listener({ resourceType: 'games', resourceId: 'g2', isFavorite: false })
      finishLate(okList([...initialItems, makeGameRow('late', '迟到结果')]))
      await flushPromises()
      await nextTick()

      expect(summaryElement.textContent).toBe(detachedSummaryText)
      expect(summaryElement.isConnected).toBe(false)
    } finally {
      if (wrapper && mountedWrappers.includes(wrapper)) unmountTracked(wrapper)
      lateResult.resolve?.(okList(initialItems))
      await flushPromises()
    }
  })

  it('interpolates the result and loaded counts in all four supported locales', async () => {
    const items = [
      ...Array.from({ length: 7 }, (_, index) =>
        makeGameRow('hit-' + index, '命中-' + index),
      ),
      ...Array.from({ length: 35 }, (_, index) =>
        makeGameRow('miss-' + index, '其他-' + index),
      ),
    ]
    favoritesList.mockResolvedValue(okList(items))

    const wrapper = mountFavorites()
    await flushPromises()
    await wrapper.find('input.favorites-search').setValue('命中')

    const expected: Record<string, string> = {
      'zh-CN': '筛选结果 7 项（已加载 42 项收藏）',
      'zh-TW': '篩選結果 7 項（已載入 42 項收藏）',
      en: 'Showing 7 matching favorites (42 favorites loaded)',
      ja: '絞り込み結果 7 件（読み込み済みのお気に入り 42 件）',
    }
    const summary = wrapper.find('.favorites-result-summary')

    for (const [locale, text] of Object.entries(expected)) {
      i18n.global.locale.value = locale as typeof i18n.global.locale.value
      await nextTick()
      const rendered = summary.text()
      expect(rendered).toBe(text)
      expect(rendered).not.toContain('common.favorites.resultSummary')
      expect(rendered).not.toMatch(/undefined|NaN|\{count\}|\{loaded\}/)
    }
  })
})
