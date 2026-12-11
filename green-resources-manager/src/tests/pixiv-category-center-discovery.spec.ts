import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter, type LocationQueryRaw } from 'vue-router'
import CategoryCenterView from '../pages/CategoryCenterView.vue'
import MediaCardEditorialFooter from '../components/media-card/MediaCardEditorialFooter.vue'
import { unifiedCoverStudioRequest } from '../composables/useUnifiedCoverStudio'
import type { CoverStudioTarget } from '../types/coverStudio'
import { setLanguage } from '../locales'
import { openFacetResource } from '../utils/facetResourceActions'
import type { FacetResourceItem, FacetSummaryInput, FacetSummaryItem } from '../types/facets'

vi.mock('../components/category/pixiv/FacetResultGallery.vue', () => ({
  default: {
    props: ['items', 'page', 'resourceType', 'sort'],
    emits: ['update:page'],
    template: '<div data-testid="fake-facet-results">{{ items[0]?.name }} <button @click="$emit(\'update:page\', page + 1)">Next page</button></div>',
  },
}))
vi.mock('../utils/facetResourceActions', () => ({ openFacetResource: vi.fn() }))

const tag: FacetSummaryItem = {
  dimension: 'tag', canonical: 'night sky:blue', display: 'Night Sky', resourceCount: 2,
  countsByType: { singleImage: 2 }, dossierId: 'dossier:sky', pinned: true, sampleResources: [], related: [],
}
const character: FacetSummaryItem = {
  ...tag, dimension: 'character', canonical: 'reader', display: 'Reader', dossierId: 'dossier:reader', pinned: false,
}

const samples: FacetResourceItem[] = ['alpha', 'beta', 'gamma', 'delta'].map(name => ({
  entityKind: 'resource', resourceType: 'singleImage', resourceId: name, id: name, name, pageId: 'singleImage',
}))
const creator: FacetSummaryItem = {
  ...tag, dimension: 'creator', canonical: 'artist', display: 'Artist', dossierId: null,
  pinned: false, sampleResources: samples,
}
const series: FacetSummaryItem = {
  ...tag, dimension: 'series', canonical: 'chronicle', display: 'Chronicle', dossierId: null,
  pinned: false, related: [character],
}
const boardItem = { tag, character, creator, series }

function fixture() {
  return {
    facetsListSummary: vi.fn(async (input: FacetSummaryInput) => ({
      success: true,
      items: input.query ? [character] : [boardItem[input.dimension ?? 'tag']],
      total: 1,
    })),
    facetsQueryResources: vi.fn(async () => ({
      success: true,
      items: [{ entityKind: 'resource', resourceType: 'singleImage', resourceId: 'fixture', id: 'fixture', name: 'Synthetic illustration' }],
      total: 60,
    })),
    facetsPin: vi.fn(async () => ({ success: true })),
    facetsReclassify: vi.fn(async () => ({ success: true })),
    categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
    onCategoriesChanged: vi.fn(() => () => undefined),
  }
}

let wrapper: VueWrapper | undefined
async function start(query: LocationQueryRaw = {}) {
  const api = fixture()
  vi.stubGlobal('electronAPI', api)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/category-center', name: 'category-center', component: CategoryCenterView }],
  })
  await router.push({ name: 'category-center', query })
  const view = mount(CategoryCenterView, { global: { plugins: [router] }, attachTo: document.body })
  wrapper = view
  await flushPromises()
  return { router, view, api }
}

beforeEach(() => setLanguage('en'))
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  unifiedCoverStudioRequest.value = null
  vi.unstubAllGlobals()
  vi.useRealTimers()
  localStorage.removeItem('butter-manager-settings')
})

describe('Category Center discovery', () => {
  it('opens Tags by default and loads the original collections workspace only on entry', async () => {
    const { router, view, api } = await start()
    expect(view.findAll('.category-discovery-nav button').map(button => button.text())).toEqual([
      'Tags', 'Characters', 'Creators', 'Series', 'Collections',
    ])
    expect(view.get('[data-testid="facet-board-tags"]').text()).toContain('Night Sky')
    expect(api.categoryList).not.toHaveBeenCalled()
    await view.get('[data-testid="category-dimension-characters"]').trigger('click')
    await flushPromises()
    expect(view.get('[data-testid="facet-board-characters"]').text()).toContain('Reader')
    await view.get('[data-testid="category-dimension-collections"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.tab).toBe('collections')
    expect(view.find('[data-testid="category-search-input"]').exists()).toBe(true)
    expect(view.find('[data-testid="category-scope"]').exists()).toBe(true)
    expect(api.categoryList).toHaveBeenCalledOnce()
  })

  it('edits two canonical creator slots and shares the artwork priority with masonry credits', async () => {
    const { view, api } = await start()
    const portrait = 'custom-cover://' + 'a'.repeat(48) + '/' + 'b'.repeat(64) + '.jpg?v=1'
    const representative = 'custom-cover://' + 'a'.repeat(48) + '/' + 'c'.repeat(64) + '.jpg?v=2'
    const automatic = 'custom-cover://' + 'a'.repeat(48) + '/creator/YXJ0aXN0'
    const nextAutomatic = 'custom-cover://' + 'a'.repeat(48) + '/creator/YW5vdGhlciBhcnRpc3Q'
    let configured = true
    const bulk = vi.fn(async (targets: CoverStudioTarget[]) => ({
      ok: true,
      entries: targets.map(target => target.targetKind === 'creator_representative'
        ? { ...target, coverUrl: target.targetId === creator.canonical ? automatic : nextAutomatic, focalX: 50, focalY: 50 }
        : configured
          ? { ...target, coverUrl: target.targetKind === 'creator_avatar' ? portrait : representative, focalX: 25, focalY: 70 }
          : null),
    }))
    const dossierLookup = vi.fn()
    Object.assign(api, {
      coverStudioGetOverride: vi.fn(), coverStudioGetOverridesBatch: bulk, dossiers: { findByFacet: dossierLookup },
    })
    await view.get('[data-testid="category-dimension-creators"]').trigger('click')
    await flushPromises()
    const masonry = mount(MediaCardEditorialFooter, { props: { title: 'An illustration', credit: { field: 'author', name: 'Ａｒｔｉｓｔ' } } })
    try {
      await flushPromises()
      expect(bulk).toHaveBeenCalledExactlyOnceWith([
        { targetKind: 'creator_avatar', targetType: '', targetId: creator.canonical },
        { targetKind: 'creator_cover', targetType: '', targetId: creator.canonical },
        { targetKind: 'creator_representative', targetType: '', targetId: creator.canonical },
      ])
      const board = view.get('[data-testid="facet-board-creators"]')
      expect(board.get('.facet-main-artwork img').attributes('src')).toBe(portrait)
      expect(masonry.get('.media-editorial-avatar img').attributes('src')).toBe(portrait)
      await board.get('.facet-main-artwork img').trigger('error')
      await masonry.get('.media-editorial-avatar img').trigger('error')
      expect(board.get('.facet-main-artwork img').attributes('src')).toBe(representative)
      expect(masonry.get('.media-editorial-avatar img').attributes('src')).toBe(representative)
      await board.get('.facet-main-artwork img').trigger('error')
      await masonry.get('.media-editorial-avatar img').trigger('error')
      expect(board.get('.facet-main-artwork img').attributes('src')).toBe(automatic)
      expect(masonry.get('.media-editorial-avatar img').attributes('src')).toBe(automatic)
      await board.get('.facet-main-artwork img').trigger('error')
      await masonry.get('.media-editorial-avatar img').trigger('error')
      expect(board.get('.facet-main-artwork').text()).toBe('A')
      expect(masonry.get('.media-editorial-avatar').text()).toBe('Ａ')
      expect(dossierLookup).not.toHaveBeenCalled()

      await board.get('button[aria-label="Edit avatar Artist"]').trigger('click')
      expect(unifiedCoverStudioRequest.value?.target).toEqual({ targetKind: 'creator_avatar', targetType: '', targetId: creator.canonical })
      await board.get('button[aria-label="Edit representative cover Artist"]').trigger('click')
      expect(unifiedCoverStudioRequest.value?.target).toEqual({ targetKind: 'creator_cover', targetType: '', targetId: creator.canonical })
      configured = false
      bulk.mockClear()
      await masonry.setProps({ credit: { field: 'creator', name: 'Another artist' } })
      const second = mount(MediaCardEditorialFooter, { props: { title: 'Second work', credit: { field: 'developer', name: 'Another artist' } } })
      try {
        await flushPromises()
        expect(masonry.get('.media-editorial-avatar img').attributes('src')).toBe(nextAutomatic)
        expect(second.get('.media-editorial-avatar img').attributes('src')).toBe(nextAutomatic)
        expect(bulk).toHaveBeenCalledTimes(1)
      } finally {
        second.unmount()
      }
    } finally {
      masonry.unmount()
    }
  })

  it('combines debounced board search, server sorting and summary pagination', async () => {
    vi.useFakeTimers()
    const { router, view, api } = await start()
    api.facetsListSummary.mockResolvedValue({ success: true, items: [tag], total: 50 })
    await view.get('[data-testid="facet-board-search"]').setValue('night')
    await vi.advanceTimersByTimeAsync(240)
    await flushPromises()
    expect(api.facetsListSummary).toHaveBeenLastCalledWith({
      dimension: 'tag', query: 'night', sortBy: 'count', offset: 0, limit: 24,
    })
    const sort = view.get('.facet-sort [role="combobox"]')
    await sort.trigger('click')
    await sort.trigger('keydown', { key: 'ArrowDown' })
    await sort.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(api.facetsListSummary).toHaveBeenLastCalledWith(expect.objectContaining({ query: 'night', sortBy: 'name' }))
    await view.get('.facet-pager button:last-child').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.boardPage).toBe('2')
    expect(api.facetsListSummary).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 24 }))
  })

  it('combines facet chips and result controls through the public route and API', async () => {
    vi.useFakeTimers()
    const { router, view, api } = await start()
    await view.get('[data-testid="facet-tile-open"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({ dimension: 'tag', canonical: tag.canonical })
    expect(view.get('[data-testid="fake-facet-results"]').text()).toContain('Synthetic illustration')
    await view.get('[data-testid="facet-autocomplete"]').setValue('reader')
    await vi.advanceTimersByTimeAsync(200)
    await view.get('button[aria-label="Exclude Reader"]').trigger('click')
    await flushPromises()
    expect(api.facetsQueryResources).toHaveBeenLastCalledWith(expect.objectContaining({
      include: [{ dimension: 'tag', canonical: tag.canonical }],
      exclude: [{ dimension: 'character', canonical: character.canonical }],
      offset: 0,
    }))
    await view.get('[data-testid="fake-facet-results"] button').trigger('click')
    await flushPromises()
    expect(api.facetsQueryResources).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 24, limit: 24 }))
    await view.get('button[aria-label="Remove Exclude Reader"]').trigger('click')
    await flushPromises()
    expect(api.facetsQueryResources).toHaveBeenLastCalledWith(expect.objectContaining({ exclude: [], offset: 0 }))
  })

  it('opens an exclusion-only gallery from the tag tile and returns to the board after chip removal', async () => {
    const { view, api } = await start()
    await view.get('button[aria-label="Exclude Night Sky"]').trigger('click')
    await flushPromises()
    expect(api.facetsQueryResources).toHaveBeenLastCalledWith(expect.objectContaining({
      include: [],
      exclude: [{ dimension: 'tag', canonical: tag.canonical }],
    }))
    await view.get('button[aria-label="Remove Exclude Night Sky"]').trigger('click')
    await flushPromises()
    expect(view.get('[data-testid="facet-board-tags"]').text()).toContain('Night Sky')
    await view.get('button[aria-label="Include Night Sky"]').trigger('click')
    await flushPromises()
    expect(api.facetsQueryResources).toHaveBeenLastCalledWith(expect.objectContaining({
      include: [{ dimension: 'tag', canonical: tag.canonical }],
      exclude: [],
    }))
  })

  it('pins and reclassifies canonical tag entries', async () => {
    const { view, api } = await start()
    await view.get('[aria-pressed="true"]').trigger('click')
    await flushPromises()
    expect(api.facetsPin).toHaveBeenCalledWith({ dimension: 'tag', canonical: tag.canonical, pinned: false })
    const reclassify = view.get('[role="combobox"][aria-label="Classify as Night Sky"]')
    await reclassify.trigger('keydown', { key: 'End' })
    await reclassify.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(api.facetsReclassify).toHaveBeenCalledWith({ dimension: 'tag', canonical: tag.canonical, targetDimension: 'series' })
  })

  it('routes representative creator samples through the resource owner and series chips through the portal', async () => {
    const { router, view, api } = await start({ dimension: 'creator' })
    const board = view.get('[data-testid="facet-board-creators"]')
    expect(board.text()).toContain('Single Image')
    expect(board.text()).toContain('View all')
    expect(board.findAll('.facet-sample')).toHaveLength(4)
    await board.get('button[aria-label="alpha"]').trigger('click')
    expect(openFacetResource).toHaveBeenCalledWith(router, samples[0])

    await view.get('[data-testid="category-dimension-series"]').trigger('click')
    await flushPromises()
    const seriesBoard = view.get('[data-testid="facet-board-series"]')
    expect(seriesBoard.text()).toContain('Chronicle')
    await seriesBoard.get('.facet-related button').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({ dimension: 'character', canonical: 'reader' })
    expect(api.facetsQueryResources).toHaveBeenLastCalledWith(expect.objectContaining({
      include: [{ dimension: 'character', canonical: 'reader' }],
    }))
  })

  it('loads a singular creator deep link with cross-dimension filters and result options', async () => {
    const { router, view, api } = await start({
      dimension: 'creator', canonical: 'artist',
      include: ['series:night:chronicle'], exclude: ['character:reader'],
      q: 'illustration', type: 'singleImage', sort: 'added', page: '2',
    })
    expect(view.get('[data-testid="category-dimension-creators"]').attributes('aria-current')).toBe('page')
    expect(api.facetsQueryResources).toHaveBeenLastCalledWith({
      include: [{ dimension: 'creator', canonical: 'artist' }, { dimension: 'series', canonical: 'night:chronicle' }],
      exclude: [{ dimension: 'character', canonical: 'reader' }],
      keyword: 'illustration', resourceTypes: ['singleImage'], sortBy: 'added', offset: 24, limit: 24,
    })
    const clear = view.findAll('button').find(button => button.text() === 'Clear filters')
    expect(clear).toBeDefined()
    await clear!.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ dimension: 'creator' })
    expect(view.get('[data-testid="facet-board-creators"]').text()).toContain('Artist')
    expect(api.facetsListSummary).toHaveBeenLastCalledWith(expect.objectContaining({ dimension: 'creator', sortBy: 'count', offset: 0 }))
  })

  it('opens a pinned tag from its shortcut while keeping a single art grid', async () => {
    const { router, view } = await start()
    expect(view.findAll('[data-testid="facet-board-tags"]')).toHaveLength(1)
    expect(view.get('[data-testid="facet-board-tags"]').findAll('.facet-tile')).toHaveLength(1)
    await view.get('[role="group"][aria-label="Pinned"] button').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.canonical).toBe(tag.canonical)
  })

  it('clears facet selection and hides board metadata when disguise is enabled', async () => {
    const { router, view, api } = await start({ dimension: 'tag', canonical: tag.canonical })
    expect(view.get('[data-testid="fake-facet-results"]').text()).toContain('Synthetic illustration')
    localStorage.setItem('butter-manager-settings', JSON.stringify({ disguiseMode: true }))
    window.dispatchEvent(new Event('disguise-mode-changed'))
    await flushPromises()
    expect(router.currentRoute.value.query.canonical).toBeUndefined()
    expect(view.find('[data-testid="fake-facet-results"]').exists()).toBe(false)
    expect(view.find('[data-testid="facet-autocomplete"]').exists()).toBe(false)
    expect(view.text()).not.toContain('Night Sky')
    expect(api.facetsListSummary).not.toHaveBeenCalled()
  })
})
