import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { defineComponent, h } from 'vue'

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

// Leaf stand-in exposes result identity only; this test does not claim MediaCard styling evidence.
vi.mock('../../components/MediaCard.vue', async () => {
  const vue = await import('vue')
  return {
    default: vue.defineComponent({
      name: 'FavoritesMediaCardIdentityLeaf',
      props: { item: { type: Object, required: true } },
      setup(props) {
        const item = props.item as Record<string, unknown>
        const name = resourceLabel(item['name'])
        return () => vue.h('article', {
          class: 'favorites-filter-result',
          'data-resource-name': name,
        }, name)
      },
    }),
  }
})

import AppIcon from '../../components/common/AppIcon.vue'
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
      resourcePath: `D:\\resources\\${id}`,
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
      resourcePath: `D:\\resources\\${id}`,
      resourceType: 'novel',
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

function mountFavorites(attachTo?: HTMLElement): VueWrapper {
  const wrapper = mount(FavoritesView, {
    attachTo,
    global: { plugins: [i18n, createPinia()] },
  })
  mountedWrappers.push(wrapper)
  return wrapper
}

function mountTrackedIcon(name: string): VueWrapper {
  const wrapper = mount(AppIcon, { props: { name, size: 18, decorative: true } })
  mountedWrappers.push(wrapper)
  return wrapper
}

function unmountTracked(wrapper: VueWrapper): void {
  const index = mountedWrappers.indexOf(wrapper)
  if (index >= 0) mountedWrappers.splice(index, 1)
  wrapper.unmount()
}

function resourceNames(wrapper: VueWrapper): string[] {
  return wrapper.findAll('.favorites-filter-result')
    .map((result) => result.attributes('data-resource-name') ?? '')
}

function chipWithText(wrapper: VueWrapper, selector: string, text: string): DOMWrapper<Element> {
  const chip = wrapper.findAll(selector).find((candidate) => candidate.text().includes(text))
  if (!chip) throw new Error(`Expected ${selector} containing ${text}`)
  return chip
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
    for (const container of ownedMountContainers.splice(0)) container.remove()
    for (const host of ownedHosts.splice(0)) host.remove()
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

describe('FavoritesView filter presentation', () => {
  it('keeps every Tag available and filtering by a Tag beyond the first thirty changes results', async () => {
    const items = Array.from({ length: 36 }, (_, index) => {
      const id = String(index).padStart(2, '0')
      return makeGameRow(`game-${id}`, `资源-${id}`, [`tag-${id}`])
    })
    favoritesList.mockResolvedValue(okList(items))

    const wrapper = mountFavorites()
    await flushPromises()

    const details = wrapper.find('.favorites-tag-disclosure').element as HTMLDetailsElement
    expect(details.open).toBe(true)
    expect(wrapper.findAll('.favorites-tag-chip')).toHaveLength(36)

    const finalTag = chipWithText(wrapper, '.favorites-tag-chip', 'tag-35')
    await finalTag.trigger('click')

    expect(finalTag.attributes('aria-pressed')).toBe('true')
    expect(resourceNames(wrapper)).toEqual(['资源-35'])
  })

  it('intersects name, canonical type and Tag filters and preserves them when Tag disclosure folds', async () => {
    favoritesList.mockResolvedValue(okList([
      makeGameRow('g1', '星际远航', ['宇宙', '幻想']),
      makeGameRow('g2', '星际棋局', ['宇宙', '长篇']),
      makeGameRow('g3', '日常棋局', ['宇宙', '幻想']),
      makeNovelRow('n1', '星际小说', ['宇宙', '幻想']),
      makeNovelRow('n2', '星际历史', ['宇宙']),
    ]))

    const wrapper = mountFavorites()
    await flushPromises()

    expect(wrapper.findAll('.favorites-type-name').map((name) => name.text()))
      .toEqual(['游戏', '小说'])
    await wrapper.find('input.favorites-search').setValue('星际')
    expect(resourceNames(wrapper)).toEqual(['星际远航', '星际棋局', '星际小说', '星际历史'])

    const gameType = chipWithText(wrapper, '.favorites-type-chip', '游戏')
    await gameType.trigger('click')
    expect(gameType.attributes('aria-pressed')).toBe('true')
    expect(resourceNames(wrapper)).toEqual(['星际远航', '星际棋局'])

    const fantasyTag = chipWithText(wrapper, '.favorites-tag-chip', '幻想')
    await fantasyTag.trigger('click')
    expect(fantasyTag.attributes('aria-pressed')).toBe('true')
    expect(resourceNames(wrapper)).toEqual(['星际远航'])

    const disclosure = wrapper.find('.favorites-tag-disclosure')
    const details = disclosure.element as HTMLDetailsElement
    await disclosure.find('summary').trigger('click')
    expect(details.open).toBe(false)
    expect(gameType.attributes('aria-pressed')).toBe('true')
    expect(resourceNames(wrapper)).toEqual(['星际远航'])

    await disclosure.find('summary').trigger('click')
    expect(details.open).toBe(true)
    expect(chipWithText(wrapper, '.favorites-tag-chip', '幻想').attributes('aria-pressed'))
      .toBe('true')
    expect(resourceNames(wrapper)).toEqual(['星际远航'])
  })

  it('separates the real type icon, name and large count while retaining a long Tag label', async () => {
    const longTag = `EnglishWithoutSpaces-${'阅读'.repeat(55)}`
    const items = Array.from({ length: 123 }, (_, index) =>
      makeGameRow(`game-${index}`, `收藏-${index}`, [longTag]),
    )
    favoritesList.mockResolvedValue(okList(items))

    const wrapper = mountFavorites()
    await flushPromises()

    const search = wrapper.find('input.favorites-search')
    expect(search.attributes('aria-label')).toBe(search.attributes('placeholder'))

    const typeChip = wrapper.find('.favorites-type-chip')
    expect(typeChip.find('.favorites-type-name').text()).toBe('游戏')
    expect(typeChip.find('.favorites-type-count').text()).toBe('123')
    const typeIcon = typeChip.find('.favorites-type-icon')
    expect(typeIcon.attributes('data-icon-key')).toBe('game')
    expect(typeIcon.attributes('width')).toBe('18')
    expect(typeIcon.attributes('height')).toBe('18')
    expect(typeIcon.attributes('aria-hidden')).toBe('true')

    const tagChip = wrapper.find('.favorites-tag-chip')
    expect(tagChip.find('.favorites-tag-name').text()).toBe(longTag)
    expect(tagChip.find('.favorites-tag-count').text()).toBe('123')
  })

  it('uses the registered placeholder for an unknown icon key', () => {
    const wrapper = mountTrackedIcon('unknown-favorites-type')
    expect(wrapper.find('svg.app-icon').attributes('data-icon-key')).toBe('placeholder')
    expect(wrapper.find('svg.app-icon').attributes('aria-hidden')).toBe('true')
  })

  it('shows a failed initial load and retries through the real public action', async () => {
    favoritesList
      .mockResolvedValueOnce({ ok: false, code: 'DATABASE_ERROR' })
      .mockResolvedValueOnce(okList([makeGameRow('g1', '重新加载后出现')]))

    const wrapper = mountFavorites()
    await flushPromises()
    expect(wrapper.text()).toContain(i18n.global.t('common.favorites.loadErrorTitle'))

    await wrapper.find('.app-state-block__action').trigger('click')
    await flushPromises()

    expect(favoritesList).toHaveBeenCalledTimes(2)
    expect(resourceNames(wrapper)).toEqual(['重新加载后出现'])
  })

  it('disposes its favorite subscription, pending reload timer and owned DOM on unmount', async () => {
    vi.useFakeTimers()

    expect(vi.getTimerCount()).toBe(0)
    const rendererHost = document.createElement('div')
    document.body.append(rendererHost)
    ownedHosts.push(rendererHost)
    let rendererWrapper: VueWrapper | undefined
    let rendererContainer: HTMLElement | undefined

    try {
      const emptyRendererFixture = defineComponent({ render: () => h('div') })
      const fixtureWrapper = mount(emptyRendererFixture, { attachTo: rendererHost })
      rendererWrapper = fixtureWrapper
      mountedWrappers.push(fixtureWrapper)
      const fixtureTimerCount = vi.getTimerCount()
      expect([0, 1]).toContain(fixtureTimerCount)
      const fixtureRoot = fixtureWrapper.element
      const fixtureMountContainer = fixtureRoot.parentElement
      if (!(fixtureMountContainer instanceof HTMLElement)) {
        throw new Error('Expected Vue Test Utils to attach its renderer fixture to an owned HTMLElement')
      }
      rendererContainer = fixtureMountContainer
      ownedMountContainers.push(fixtureMountContainer)

      expect(rendererHost.contains(fixtureMountContainer)).toBe(true)
      expect(fixtureMountContainer.contains(fixtureRoot)).toBe(true)

      unmountTracked(fixtureWrapper)

      expect(fixtureRoot.isConnected).toBe(false)
      expect(fixtureMountContainer.contains(fixtureRoot)).toBe(false)
      expect(fixtureMountContainer.childElementCount).toBe(0)
      expect(vi.getTimerCount()).toBe(fixtureTimerCount)

      if (fixtureTimerCount === 1) await vi.advanceTimersByTimeAsync(3_000)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      if (rendererWrapper && mountedWrappers.includes(rendererWrapper)) {
        unmountTracked(rendererWrapper)
      }
      rendererContainer?.remove()
      rendererHost.remove()
    }

    expect(vi.getTimerCount()).toBe(0)
    favoritesList.mockResolvedValue(okList([makeGameRow('g1', '已载入')]))
    const host = document.createElement('div')
    document.body.append(host)
    ownedHosts.push(host)

    const wrapper = mountFavorites(host)
    const viewRoot = wrapper.element
    const mountContainer = viewRoot.parentElement
    if (!(mountContainer instanceof HTMLElement)) {
      unmountTracked(wrapper)
      throw new Error('Expected Vue Test Utils to attach the view root to an owned HTMLElement')
    }
    ownedMountContainers.push(mountContainer)

    try {
      await flushPromises()
      expect(host.contains(mountContainer)).toBe(true)
      expect(mountContainer.contains(viewRoot)).toBe(true)

      const listener = broadcastListener.current
      if (listener === null) throw new Error('Expected the view to subscribe to favorite changes')
      listener({ resourceType: 'games', resourceId: 'new', isFavorite: true })
      expect(vi.getTimerCount()).toBeGreaterThan(0)

      unmountTracked(wrapper)

      expect(disposeSpy).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
      expect(viewRoot.isConnected).toBe(false)
      expect(host.contains(viewRoot)).toBe(false)
      expect(mountContainer.contains(viewRoot)).toBe(false)
      expect(mountContainer.querySelector('.favorites-view')).toBeNull()
      expect(mountContainer.childElementCount).toBe(0)
      expect(mountContainer.textContent).toBe('')

      mountContainer.remove()
      expect(mountContainer.isConnected).toBe(false)
      expect(mountContainer.parentElement).toBeNull()

      host.remove()
      expect(host.isConnected).toBe(false)
      expect(host.childElementCount).toBe(0)
    } finally {
      if (mountedWrappers.includes(wrapper)) unmountTracked(wrapper)
      mountContainer.remove()
      host.remove()
    }
  })

  it('uses the shared native text input and leaves clearing to the page filter action', async () => {
    favoritesList.mockResolvedValue(okList([
      makeGameRow('g1', '星际远航', ['宇宙', '幻想']),
      makeNovelRow('n1', '星际小说', ['宇宙', '幻想']),
    ]))

    const wrapper = mountFavorites()
    await flushPromises()

    const search = wrapper.find('input.favorites-search')
    const placeholder = i18n.global.t('common.favorites.searchPlaceholder')
    expect(search.exists()).toBe(true)
    expect(search.element.tagName).toBe('INPUT')
    expect(search.classes()).toContain('favorites-search')
    expect(search.attributes('type')).toBe('text')
    expect(search.attributes('placeholder')).toBe(placeholder)
    expect(search.attributes('aria-label')).toBe(placeholder)
    expect(wrapper.find('.app-search-field.favorites-search-field').exists()).toBe(true)
    expect(wrapper.find('.favorites-search-field .app-search-field__clear').exists()).toBe(false)
    expect(favoritesList).toHaveBeenCalledTimes(1)

    await search.setValue('星际')

    expect(resourceNames(wrapper)).toEqual(['星际远航', '星际小说'])
    expect(favoritesList).toHaveBeenCalledTimes(1)
  })

  it('holds an IME draft until composition ends and preserves type, Tag and Tag candidates', async () => {
    favoritesList.mockResolvedValue(okList([
      makeGameRow('g1', '星际远航', ['宇宙', '幻想']),
      makeGameRow('g2', '星际棋局', ['宇宙', '长篇']),
      makeGameRow('g3', '日常棋局', ['宇宙', '幻想']),
      makeNovelRow('n1', '星际小说', ['宇宙', '幻想']),
      makeNovelRow('n2', '星际历史', ['宇宙']),
    ]))

    const wrapper = mountFavorites()
    await flushPromises()

    const gameType = chipWithText(wrapper, '.favorites-type-chip', '游戏')
    await gameType.trigger('click')
    const fantasyTag = chipWithText(wrapper, '.favorites-tag-chip', '幻想')
    await fantasyTag.trigger('click')
    expect(resourceNames(wrapper)).toEqual(['星际远航', '日常棋局'])

    const tagCandidateCounts = (): Record<string, string> => Object.fromEntries(
      wrapper.findAll('.favorites-tag-chip').map((chip): [string, string] => [
        chip.find('.favorites-tag-name').text(),
        chip.find('.favorites-tag-count').text(),
      ]),
    )
    expect(tagCandidateCounts()).toEqual({ 宇宙: '3', 幻想: '2', 长篇: '1' })

    const search = wrapper.find<HTMLInputElement>('input.favorites-search')
    await search.trigger('compositionstart')
    search.element.value = '星际'
    await search.trigger('input')

    expect(search.element.value).toBe('星际')
    expect(resourceNames(wrapper)).toEqual(['星际远航', '日常棋局'])
    expect(favoritesList).toHaveBeenCalledTimes(1)

    await search.trigger('compositionend')
    await flushPromises()

    expect(resourceNames(wrapper)).toEqual(['星际远航'])
    expect(gameType.attributes('aria-pressed')).toBe('true')
    expect(fantasyTag.attributes('aria-pressed')).toBe('true')
    expect(tagCandidateCounts()).toEqual({ 宇宙: '2', 幻想: '1', 长篇: '1' })
    expect(favoritesList).toHaveBeenCalledTimes(1)
  })

  it('clears the name, type and Tag filters together without reloading favorites', async () => {
    favoritesList.mockResolvedValue(okList([
      makeGameRow('g1', '星际远航', ['宇宙', '幻想']),
      makeGameRow('g2', '星际棋局', ['宇宙', '长篇']),
      makeGameRow('g3', '日常棋局', ['宇宙', '幻想']),
      makeNovelRow('n1', '星际小说', ['宇宙', '幻想']),
      makeNovelRow('n2', '星际历史', ['宇宙']),
    ]))

    const wrapper = mountFavorites()
    await flushPromises()

    const search = wrapper.find<HTMLInputElement>('input.favorites-search')
    await search.setValue('星际')
    await chipWithText(wrapper, '.favorites-type-chip', '游戏').trigger('click')
    await chipWithText(wrapper, '.favorites-tag-chip', '幻想').trigger('click')
    expect(resourceNames(wrapper)).toEqual(['星际远航'])
    expect(favoritesList).toHaveBeenCalledTimes(1)

    await wrapper.find('.favorites-clear-btn').trigger('click')

    expect(search.element.value).toBe('')
    expect(wrapper.findAll('.favorites-type-chip').filter((chip) =>
      chip.attributes('aria-pressed') === 'true',
    )).toHaveLength(0)
    expect(wrapper.findAll('.favorites-tag-chip').filter((chip) =>
      chip.attributes('aria-pressed') === 'true',
    )).toHaveLength(0)
    expect(wrapper.find('.favorites-selected-tags').exists()).toBe(false)
    expect(wrapper.find('.favorites-clear-btn').exists()).toBe(false)
    expect(resourceNames(wrapper)).toEqual([
      '星际远航', '星际棋局', '日常棋局', '星际小说', '星际历史',
    ])
    expect(favoritesList).toHaveBeenCalledTimes(1)
  })
})
