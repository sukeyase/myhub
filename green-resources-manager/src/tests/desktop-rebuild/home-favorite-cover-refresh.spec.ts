import { toRaw } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import AppIcon from '../../components/common/AppIcon.vue'
import HomeResourceCard from '../../components/home/HomeResourceCard.vue'
import i18n from '../../locales'
import { toggleFavorite } from '../../services/favoriteService'
import type { HomeFavoriteEntry } from '../../types/homeFavoriteEntry'

vi.mock('../../services/favoriteService', () => ({
  toggleFavorite: vi.fn(),
}))

const COVER_A = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==#cover-a'
const COVER_B = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==#cover-b'

function makeResource(
  resourceId: string,
  name: string,
  cover: string,
): HomeFavoriteEntry['resource'] {
  return {
    id: { value: resourceId },
    resourceType: { value: 'game' },
    name: { value: name },
    resourcePath: { value: 'synthetic://cover-fixture/' + resourceId + '.exe' },
    ...(cover ? { coverPath: { value: cover } } : {}),
    isFavorite: { value: true },
  }
}

function makeEntry(options: {
  resourceId?: string
  name?: string
  cover?: string
  resource?: HomeFavoriteEntry['resource']
} = {}): HomeFavoriteEntry {
  const resourceId = options.resourceId ?? 'favorite-cover-1'
  const name = options.name ?? '封面恢复测试资源'
  const cover = options.cover ?? COVER_A
  const resource = options.resource ?? makeResource(resourceId, name, cover)

  return {
    key: 'games::games::' + resourceId,
    resourceId,
    canonicalType: 'games',
    pageId: 'games',
    name,
    cover,
    format: 'EXE',
    typeLabelKey: 'home.typeGames',
    iconKey: 'game',
    resource,
  }
}

function mountCard(entry: HomeFavoriteEntry, selected: boolean) {
  return mount(HomeResourceCard, {
    props: { entry, selected },
    global: { plugins: [i18n] },
  })
}

function clearOwnedFavoriteServiceCalls(): void {
  vi.mocked(toggleFavorite).mockClear()
}

describe('HomeResourceCard cover refresh public contract', () => {
  it('shows a replacement cover after the current image errors without remounting or losing selection', async () => {
    clearOwnedFavoriteServiceCalls()
    const resource = makeResource('favorite-cover-1', '封面恢复测试资源', COVER_A)
    const entry = makeEntry({
      resourceId: 'favorite-cover-1',
      name: '封面恢复测试资源',
      cover: COVER_A,
      resource,
    })
    const card = mountCard(entry, true)

    try {
      expect(card.findAll('.home-resource-card')).toHaveLength(1)
      const rootElement = card.get('.home-resource-card').element

      expect(card.find('.home-resource-card__cover-img').attributes('src')).toBe(COVER_A)

      await card.find('.home-resource-card__cover-img').trigger('error')

      expect(card.find('.home-resource-card__cover-img').exists()).toBe(false)
      expect(card.find('.home-resource-card__cover-fallback').exists()).toBe(true)

      resource.coverPath = { value: COVER_B }
      const refreshedEntry: HomeFavoriteEntry = { ...entry, cover: COVER_B }
      expect(toRaw(refreshedEntry.resource)).toBe(toRaw(entry.resource))

      await card.setProps({ entry: refreshedEntry })

      const cardRoot = card.get('.home-resource-card')
      expect(cardRoot.element).toBe(rootElement)
      expect(cardRoot.attributes('data-entry-key')).toBe(entry.key)
      expect(cardRoot.classes()).toContain('home-resource-card--selected')
      expect(card.find('.home-resource-card__cover-img').attributes('src')).toBe(COVER_B)
      expect(card.find('.home-resource-card__cover-fallback').exists()).toBe(false)
    } finally {
      try {
        card.unmount()
      } finally {
        clearOwnedFavoriteServiceCalls()
      }
    }
  })

  it('uses the replacement resource cover and sends selection and more events for the current entry only', async () => {
    clearOwnedFavoriteServiceCalls()
    const initialResource = makeResource('favorite-cover-2', '旧名称', COVER_A)
    const initialEntry = makeEntry({
      resourceId: 'favorite-cover-2',
      name: '旧名称',
      cover: COVER_A,
      resource: initialResource,
    })
    const card = mountCard(initialEntry, false)

    try {
      expect(card.findAll('.home-resource-card')).toHaveLength(1)
      const rootElement = card.get('.home-resource-card').element

      await card.find('.home-resource-card__cover-img').trigger('error')
      expect(card.find('.home-resource-card__cover-fallback').exists()).toBe(true)

      const currentResource = makeResource('favorite-cover-2', '当前名称', COVER_B)
      const currentEntry = makeEntry({
        resourceId: 'favorite-cover-2',
        name: '当前名称',
        cover: COVER_B,
        resource: currentResource,
      })
      await card.setProps({ entry: currentEntry, selected: true })

      const cardRoot = card.get('.home-resource-card')
      expect(cardRoot.element).toBe(rootElement)
      expect(cardRoot.attributes('data-entry-key')).toBe(initialEntry.key)
      expect(card.find('.home-resource-card__cover-img').attributes('src')).toBe(COVER_B)
      expect(card.find('.home-resource-card__cover-fallback').exists()).toBe(false)
      expect(card.find('.home-resource-card__name').text()).toBe('当前名称')
      expect(card.find('.home-resource-card__name').attributes('title')).toBe('当前名称')
      expect(card.find('.home-resource-card__select').attributes('aria-label')).toContain('当前名称')
      expect(cardRoot.classes()).toContain('home-resource-card--selected')

      await card.find('.home-resource-card__select').trigger('click')
      await card.find('.home-resource-card__more').trigger('click')

      expect(card.emitted('select')).toHaveLength(1)
      const selectedEntry = card.emitted('select')?.[0]?.[0] as HomeFavoriteEntry | undefined
      expect(selectedEntry).toBeDefined()
      expect(toRaw(selectedEntry as HomeFavoriteEntry)).toBe(toRaw(currentEntry))
      expect(toRaw((selectedEntry as HomeFavoriteEntry).resource)).toBe(toRaw(currentResource))

      expect(card.emitted('more')).toHaveLength(1)
      const moreEntry = card.emitted('more')?.[0]?.[0] as HomeFavoriteEntry | undefined
      expect(moreEntry).toBeDefined()
      expect(toRaw(moreEntry as HomeFavoriteEntry)).toBe(toRaw(currentEntry))
      expect(toRaw((moreEntry as HomeFavoriteEntry).resource)).toBe(toRaw(currentResource))
      expect(toggleFavorite).not.toHaveBeenCalled()
    } finally {
      try {
        card.unmount()
      } finally {
        clearOwnedFavoriteServiceCalls()
      }
    }
  })

  it('keeps the fallback for the same failed cover across a same-key snapshot update', async () => {
    clearOwnedFavoriteServiceCalls()
    const initialResource = makeResource('favorite-cover-3', '旧名称', COVER_A)
    const initialEntry = makeEntry({
      resourceId: 'favorite-cover-3',
      name: '旧名称',
      cover: COVER_A,
      resource: initialResource,
    })
    const card = mountCard(initialEntry, false)

    try {
      expect(card.findAll('.home-resource-card')).toHaveLength(1)
      const rootElement = card.get('.home-resource-card').element

      await card.find('.home-resource-card__cover-img').trigger('error')
      expect(card.find('.home-resource-card__cover-fallback').exists()).toBe(true)

      const refreshedResource = makeResource('favorite-cover-3', '刷新后的名称', COVER_A)
      const refreshedEntry = makeEntry({
        resourceId: 'favorite-cover-3',
        name: '刷新后的名称',
        cover: COVER_A,
        resource: refreshedResource,
      })
      await card.setProps({ entry: refreshedEntry, selected: true })

      const cardRoot = card.get('.home-resource-card')
      expect(cardRoot.element).toBe(rootElement)
      expect(card.find('.home-resource-card__cover-img').exists()).toBe(false)
      expect(card.find('.home-resource-card__cover-fallback').exists()).toBe(true)
      expect(card.findAllComponents(AppIcon).some((icon) => icon.props('name') === 'game')).toBe(true)
      expect(card.find('.home-resource-card__name').text()).toBe('刷新后的名称')
      expect(card.find('.home-resource-card__name').attributes('title')).toBe('刷新后的名称')
      expect(cardRoot.classes()).toContain('home-resource-card--selected')
    } finally {
      try {
        card.unmount()
      } finally {
        clearOwnedFavoriteServiceCalls()
      }
    }
  })

  it('shows empty-cover fallback, then allows the same URL for a new entry identity after an error', async () => {
    clearOwnedFavoriteServiceCalls()
    const emptyResource = makeResource('favorite-cover-4', '无封面资源', '')
    const emptyEntry = makeEntry({
      resourceId: 'favorite-cover-4',
      name: '无封面资源',
      cover: '',
      resource: emptyResource,
    })
    const card = mountCard(emptyEntry, false)

    try {
      expect(card.findAll('.home-resource-card')).toHaveLength(1)
      const rootElement = card.get('.home-resource-card').element

      expect(card.find('.home-resource-card__cover-img').exists()).toBe(false)
      expect(card.find('.home-resource-card__cover-fallback').exists()).toBe(true)
      expect(card.findAllComponents(AppIcon).some((icon) => icon.props('name') === 'game')).toBe(true)

      const coveredEntry = makeEntry({
        resourceId: 'favorite-cover-4',
        name: '无封面资源',
        cover: COVER_A,
      })
      await card.setProps({ entry: coveredEntry })

      expect(card.get('.home-resource-card').element).toBe(rootElement)
      expect(card.find('.home-resource-card__cover-img').attributes('src')).toBe(COVER_A)
      await card.find('.home-resource-card__cover-img').trigger('error')
      expect(card.find('.home-resource-card__cover-fallback').exists()).toBe(true)

      const nextIdentity = makeEntry({
        resourceId: 'favorite-cover-5',
        name: '新身份资源',
        cover: COVER_A,
      })
      await card.setProps({ entry: nextIdentity })

      const cardRoot = card.get('.home-resource-card')
      expect(cardRoot.element).toBe(rootElement)
      expect(cardRoot.attributes('data-entry-key')).toBe(nextIdentity.key)
      expect(card.find('.home-resource-card__cover-img').attributes('src')).toBe(COVER_A)
      expect(card.find('.home-resource-card__cover-fallback').exists()).toBe(false)
    } finally {
      try {
        card.unmount()
      } finally {
        clearOwnedFavoriteServiceCalls()
      }
    }
  })
})
