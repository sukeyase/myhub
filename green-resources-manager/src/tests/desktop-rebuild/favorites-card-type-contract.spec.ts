import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'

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
  useRoute: () => ({ name: 'favorites', query: {}, params: {}, meta: {} }),
}))

vi.mock('../../utils/PageConfigManager', () => {
  const pages = [
    { id: 'games', isHidden: false },
    { id: 'novels', isHidden: false },
    { id: 'websites', isHidden: false },
  ]
  const manager = {
    init: vi.fn().mockResolvedValue(undefined),
    getPages: vi.fn().mockResolvedValue(pages),
  }
  return { default: manager, pageConfigManager: manager }
})

vi.mock('../../configs/pages/PageConfigLoader.ts', () => ({
  pageConfigLoader: {
    getPageConfig: (id: string) => {
      const pages: Record<string, { id: string; name: string }> = {
        games: { id: 'games', name: '游戏' },
        novels: { id: 'novels', name: '小说' },
        websites: { id: 'websites', name: '网站' },
      }
      return pages[id] ?? null
    },
  },
}))

vi.mock('../../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))

// This leaf exposes only the parent-provided type/name contract; it is not visual evidence.
vi.mock('../../components/MediaCard.vue', async () => {
  const vue = await import('vue')
  return {
    default: vue.defineComponent({
      name: 'FavoritesCardTypeContractLeaf',
      props: {
        item: { type: Object, required: true },
        type: { type: String, required: true },
        isElectronEnvironment: { type: Boolean, default: false },
      },
      emits: ['click'],
      setup(props, { emit }) {
        return () => {
          const item = props.item as Record<string, unknown>
          const name = resourceLabel(item.name)
          return vue.h('button', {
            type: 'button',
            class: 'favorites-card-type-contract-leaf',
            'data-card-type': props.type,
            'data-resource-name': name,
            onClick: () => emit('click'),
          }, `${props.type}:${name}`)
        }
      },
    }),
  }
})

import FavoritesView from '../../pages/FavoritesView.vue'
import i18n from '../../locales'
import { mediaCardTypeForResource } from '../../utils/resourceTypeRegistry'

type CanonicalFavoriteType = 'games' | 'novel' | 'website'

interface FavoriteRow {
  id: string
  resourceType: CanonicalFavoriteType
  pageId: string
  jsonData: Record<string, unknown>
}

interface FavoriteListResult {
  ok: true
  data: {
    items: FavoriteRow[]
    total: number
    truncated: boolean
    skippedOrphans: number
    skippedPageIds: string[]
    skippedInvalidRows: number
  }
}

interface FavoriteChangedPayload {
  resourceType: string
  resourceId: string
  isFavorite: boolean
}

const favoritesList = vi.fn<(...args: unknown[]) => Promise<FavoriteListResult>>()
const disposeSpy = vi.fn<() => void>()
const broadcastListener: { current: ((payload: FavoriteChangedPayload) => void) | null } = {
  current: null,
}
let favoriteSet: ReturnType<typeof vi.fn>
let previousElectronApi: PropertyDescriptor | undefined
let previousLocale: typeof i18n.global.locale.value
const mountedWrappers: VueWrapper[] = []

function makeFavoriteRow(type: CanonicalFavoriteType, id: string, name: string): FavoriteRow {
  const pageId = type === 'games' ? 'games' : type === 'novel' ? 'novels' : 'websites'
  const modelType = type === 'games' ? 'game' : type
  return {
    id,
    resourceType: type,
    pageId,
    jsonData: {
      id,
      name,
      description: '',
      tags: [],
      resourcePath: `D:\\synthetic-favorites\\${id}`,
      resourceType: modelType,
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

function unmountTracked(wrapper: VueWrapper): void {
  const index = mountedWrappers.indexOf(wrapper)
  if (index >= 0) mountedWrappers.splice(index, 1)
  wrapper.unmount()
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
  disposeSpy.mockReset()
  routerPush.mockReset().mockResolvedValue(undefined)
  broadcastListener.current = null
  previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  previousLocale = i18n.global.locale.value
  i18n.global.locale.value = 'zh-CN'

  favoriteSet = vi.fn().mockResolvedValue({ ok: true })
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value: {
      favoritesList,
      favoriteSet,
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

describe('FavoritesView card type contract', () => {
  it('passes display types for canonical games, novels, and websites through the real favorites path', async () => {
    favoritesList.mockResolvedValue(okList([
      makeFavoriteRow('games', 'game-1', 'Synthetic game'),
      makeFavoriteRow('novel', 'novel-1', 'Synthetic novel'),
      makeFavoriteRow('website', 'website-1', 'Synthetic website'),
    ]))

    const wrapper = mountFavorites()
    await flushPromises()

    const cards = wrapper.findAll('.favorites-card-type-contract-leaf')
    expect(wrapper.find('.favorites-grid').exists()).toBe(true)
    expect(cards.map((card) => card.attributes('data-card-type'))).toEqual([
      'game', 'novel', 'website',
    ])
    expect(cards.map((card) => card.attributes('data-resource-name'))).toEqual([
      'Synthetic game', 'Synthetic novel', 'Synthetic website',
    ])
    expect(favoritesList).toHaveBeenCalledWith({ pageIds: ['games', 'novels', 'websites'] })
  })

  it('keeps click selection on Favorites and preserves double-click detail navigation', async () => {
    favoritesList.mockResolvedValue(okList([
      makeFavoriteRow('games', 'game-1', 'Synthetic game'),
    ]))

    const wrapper = mountFavorites()
    await flushPromises()
    const card = wrapper.get('.favorites-card-type-contract-leaf')
    await card.trigger('click')

    expect(card.attributes('aria-current')).toBe('true')
    expect(routerPush).not.toHaveBeenCalled()

    await card.trigger('dblclick')

    expect(routerPush).toHaveBeenCalledWith({
      name: 'games',
      query: { resourceId: 'game-1', resourceType: 'games', pageId: 'games' },
    })
    expect(favoriteSet).not.toHaveBeenCalled()

    unmountTracked(wrapper)
    expect(disposeSpy).toHaveBeenCalledTimes(1)
  })

  it('opens Quick Look with Space after a mouse click selects a favorite', async () => {
    favoritesList.mockResolvedValue(okList([
      makeFavoriteRow('games', 'game-1', 'Synthetic game'),
    ]))

    const { useQuickLookContext } = await import('../../composables/useQuickLookContext')
    const scope = (await import('vue')).effectScope()
    let quickLook: ReturnType<typeof useQuickLookContext> | null = null
    scope.run(() => { quickLook = useQuickLookContext() })
    const wrapper = mountFavorites()
    await flushPromises()
    const card = wrapper.get('.favorites-card-type-contract-leaf')
    await card.trigger('click')
    await card.trigger('keydown', { key: ' ', code: 'Space' })

    expect(quickLook?.isOpen.value).toBe(true)
    expect(quickLook?.currentItem.value?.title).toBe('Synthetic game')

    unmountTracked(wrapper)
    scope.stop()
  })
})

describe('mediaCardTypeForResource aliases', () => {
  it.each([
    ['game', 'game'],
    ['games', 'game'],
    ['software', 'game'],
    ['manga', 'image'],
    ['image', 'image'],
    ['singleimage', 'singleimage'],
    ['single-image', 'singleimage'],
    ['video', 'video'],
    ['movie', 'video'],
    ['videofolder', 'anime'],
    ['animation', 'anime'],
    ['novel', 'novel'],
    ['website', 'website'],
    ['audio', 'audio'],
    ['audiofolder', 'audio'],
    ['other', 'other'],
  ] as const)('maps %s to %s', (resourceType, expectedType) => {
    expect(mediaCardTypeForResource(resourceType)).toBe(expectedType)
  })

  it('keeps unknown values on the existing other fallback', () => {
    expect(mediaCardTypeForResource('unregistered-resource')).toBe('other')
  })
})
