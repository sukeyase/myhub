import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import FacetResultGallery from '../components/category/pixiv/FacetResultGallery.vue'
import { useQuickLookContext } from '../composables/useQuickLookContext'
import FunCard from '../fun-ui/data-display/Card/FunCard.vue'
import FunTag from '../fun-ui/basic/Tag/FunTag.vue'
import i18n from '../locales'
import type { FacetResourceItem } from '../types/facets'
import { navigateToEditorialFacet, navigateToFacet } from '../utils/facetRoute'
import { openFacetResource } from '../utils/facetResourceActions'

const emptyPage = { template: '<main />' }
const first: FacetResourceItem = { entityKind: 'resource', resourceType: 'manga', resourceId: 'a', id: 'untrusted', pageId: 'images', name: 'A', author: 'Ｆoo' }
const second: FacetResourceItem = { ...first, resourceId: 'b', name: 'B' }

async function createFixture() {
  const favoriteSet = vi.fn()
  const openFolderWindow = vi.fn().mockResolvedValue({})
  const openExternal = vi.fn().mockResolvedValue({ success: true })
  vi.stubGlobal('electronAPI', { favoriteSet, openFolderWindow, openExternal, facetsListSummary: vi.fn(), facetsQueryResources: vi.fn() })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/category-center', name: 'category-center', component: emptyPage },
      { path: '/images', name: 'images', component: emptyPage },
      { path: '/collections', name: 'collections', component: emptyPage },
      { path: '/dossiers/:dossierId', name: 'dossier-detail', component: emptyPage },
    ],
  })
  await router.push({ name: 'category-center', query: { dimension: 'creator', canonical: 'foo' } })
  return { router, favoriteSet, openFolderWindow, openExternal }
}

afterEach(() => {
  useQuickLookContext().close()
  vi.unstubAllGlobals()
})

describe('facet result gallery', () => {
  it('keeps masked identities out of cards, opens Quick Look in source order and loads canonical details', async () => {
    const { router } = await createFixture()
    const gallery = mount(FacetResultGallery, {
      props: { items: [first, { masked: true, name: 'redacted' }, second], page: 1, pageSize: 24, total: 3, loading: false, error: false, resourceType: '', sort: 'updated', disguiseMode: false },
      global: { plugins: [router, i18n], components: { 'fun-card': FunCard, 'fun-tag': FunTag } },
    })
    try {
      const cards = gallery.findAll('[data-myhub-media-card]')
      expect(cards.map(card => card.get('h3').text())).toEqual(['A', 'B'])
      const quickLook = useQuickLookContext()
      await cards[0].get('.media-editorial-heart').trigger('keydown', { key: ' ', code: 'Space' })
      expect(quickLook.isOpen.value).toBe(false)
      await cards[0].trigger('keydown', { key: ' ', code: 'Space' })
      expect(quickLook.currentItem.value?.title).toBe('A')
      expect(quickLook.move(1)).toBe(true)
      expect(quickLook.currentItem.value?.title).toBe('B')
      await gallery.setProps({ disguiseMode: true })
      expect(quickLook.isOpen.value).toBe(false)
      expect(gallery.find('[data-myhub-media-card]').exists()).toBe(false)
      await gallery.setProps({ disguiseMode: false })
      expect(gallery.get('[data-testid="facet-result-type-all"]').attributes('aria-pressed')).toBe('true')
      const sort = gallery.get('.facet-results__toolbar [role="combobox"]')
      await sort.trigger('click')
      await sort.trigger('keydown', { key: 'ArrowDown' })
      await sort.trigger('keydown', { key: 'Enter' })
      expect(gallery.emitted('update:sort')).toEqual([['added']])
      await gallery.get('[data-testid="facet-result-type-manga"]').trigger('click')
      expect(gallery.emitted('update:resourceType')).toEqual([['manga']])
      await gallery.setProps({ resourceType: 'manga' })
      expect(gallery.get('[data-testid="facet-result-type-manga"]').attributes('aria-pressed')).toBe('true')
      await gallery.findAll('[data-myhub-media-card]')[0].trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({ resourceId: 'a', resourceType: 'manga', pageId: 'images' })
    } finally {
      gallery.unmount()
    }
  })

  it('commits a favorite through the shared service after IPC success', async () => {
    const { router, favoriteSet } = await createFixture()
    let commit: (value: { ok: boolean }) => void = () => {}
    favoriteSet.mockImplementation(() => new Promise(resolve => { commit = resolve }))
    const gallery = mount(FacetResultGallery, {
      props: { items: [first], page: 1, pageSize: 24, total: 1, loading: false, error: false, resourceType: '', sort: 'updated', disguiseMode: false },
      global: { plugins: [router, i18n], components: { 'fun-card': FunCard, 'fun-tag': FunTag } },
    })
    try {
      const card = gallery.get('[data-myhub-media-card]')
      await card.trigger('contextmenu', { clientX: 20, clientY: 35 })
      expect(document.querySelector('.fun-context-menu')).not.toBeNull()
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await card.get('.media-editorial-more').trigger('click')
      expect(document.querySelector('.fun-context-menu')).not.toBeNull()
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      const heart = gallery.get('.media-editorial-heart')
      await heart.trigger('click')
      await heart.trigger('click')
      expect(favoriteSet).toHaveBeenCalledTimes(1)
      expect(favoriteSet).toHaveBeenCalledWith({ resourceId: 'a', resourceType: 'manga', isFavorite: true })
      expect(heart.attributes('aria-pressed')).toBe('false')
      commit({ ok: false })
      await flushPromises()
      expect(heart.attributes('aria-pressed')).toBe('false')
      await heart.trigger('click')
      expect(favoriteSet).toHaveBeenCalledTimes(2)
      commit({ ok: true })
      await flushPromises()
      expect(heart.attributes('aria-pressed')).toBe('true')
    } finally {
      gallery.unmount()
    }
  })

  it('routes the visible credit avatar to its matching dossier', async () => {
    const { router } = await createFixture()
    const findByFacet = vi.fn().mockResolvedValue({ success: true, item: { id: 'portrait' } })
    vi.stubGlobal('electronAPI', { ...window.electronAPI, dossiers: { findByFacet } })
    const gallery = mount(FacetResultGallery, {
      props: { items: [first], page: 1, pageSize: 24, total: 1, loading: false, error: false, resourceType: '', sort: 'updated', disguiseMode: false },
      global: { plugins: [router, i18n], components: { 'fun-card': FunCard, 'fun-tag': FunTag } },
    })
    try {
      await gallery.get('button.media-editorial-credit').trigger('click')
      await flushPromises()
      expect(findByFacet).toHaveBeenCalledWith('creator', 'foo')
      expect(router.currentRoute.value.fullPath).toBe('/dossiers/portrait')
    } finally { gallery.unmount() }
  })

  it('navigates to exact typed routes and hands owning groups and folders to their existing entries', async () => {
    const { router, openFolderWindow, openExternal } = await createFixture()
    expect(navigateToEditorialFacet(router, { field: 'actors', name: ' Ａlice  Smith ' })).toBe(true)
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ dimension: 'character', canonical: 'alice smith' })
    expect(navigateToFacet(router, 'tag', '作者： Ｆoo')).toBe(true)
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ dimension: 'creator', canonical: 'foo' })
    expect(navigateToFacet(router, 'tag', 'Genre： Ｆoo')).toBe(true)
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ dimension: 'tag', canonical: 'genre: foo' })
    await openFacetResource(router, { ...first, entityKind: 'group', resourceType: 'mediaGroup', resourceId: 'group' })
    expect(router.currentRoute.value.name).toBe('collections')
    expect(router.currentRoute.value.query).toEqual({ groupId: 'group' })
    await openFacetResource(router, { ...first, entityKind: 'folder', resourceId: 'folder' })
    expect(openFolderWindow).toHaveBeenCalledWith({ folderId: 'folder' })
    await openFacetResource(router, first, 'open')
    expect(router.currentRoute.value.query).toEqual({ resourceId: 'a', resourceType: 'manga', pageId: 'images', action: 'open' })
    await openFacetResource(router, { ...first, resourceType: 'website', pageId: 'websites', resourcePath: 'https://example.invalid/' }, 'system')
    expect(openExternal).toHaveBeenCalledWith('https://example.invalid/')
    vi.unstubAllGlobals()
    expect(navigateToFacet(router, 'tag', 'fallback')).toBe(false)
  })
})
