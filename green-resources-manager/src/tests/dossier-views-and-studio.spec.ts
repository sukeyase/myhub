import GlobalShortcutHost from '../components/app-shell/GlobalShortcutHost.vue'
import DossierCard from '../components/dossier/DossierCard.vue'
import MediaCardEditorialFooter from '../components/media-card/MediaCardEditorialFooter.vue'
import { unifiedCoverStudioRequest } from '../composables/useUnifiedCoverStudio'
import { studioText } from '../components/dossier/dossierStudio'
import type { CoverStudioTarget } from '../types/coverStudio'
import DossierCenterView from '../pages/DossierCenterView.vue'
import DossierDetailView from '../pages/DossierDetailView.vue'
import ResourceMasonryFeed from '../components/library-shell/ResourceMasonryFeed.vue'
import DossierImageSequence from '../components/dossier/DossierImageSequence.vue'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import DossierStudioHost from '../components/dossier/DossierStudioHost.vue'
import { openDossierStudio, openDossierEntity } from '../components/dossier/dossierStudio'
import i18n from '../locales'
import type { Dossier, DossierEntity, DossierResourceItem } from '../types/dossiers'
import { navigateToEditorialFacet } from '../utils/facetRoute'

const selected: DossierEntity = { entityKind: 'resource', resourceType: 'manga', resourceId: 'r1' }
const emptyPage = { template: '<main />' }

async function fixture() {
  const draftFromResources = vi.fn().mockResolvedValue({
    success: true,
    draft: {
      input: {
        kind: 'character', title: 'Alice', aliases: ['Alicia'],
        attributes: [{ label: 'Origin', value: 'Notebook' }],
        rules: [{ ruleKind: 'facet', dimension: 'character', canonical: 'alice' }],
      },
      candidates: [],
    },
  })
  const list = vi.fn().mockResolvedValue({ success: true, items: [{ id: 'existing', title: 'Existing' }], total: 1 })
  const create = vi.fn().mockResolvedValue({ success: true, item: { id: 'new' } })
  const attach = vi.fn().mockResolvedValue({ success: true })
  const findByFacet = vi.fn().mockResolvedValue({ success: true, item: { id: 'existing' } })
  vi.stubGlobal('electronAPI', { dossiers: { draftFromResources, list, create, attach, findByFacet }, facetsListSummary: vi.fn(), facetsQueryResources: vi.fn() })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/dossiers', name: 'dossiers', component: emptyPage },
      { path: '/dossiers/:dossierId', name: 'dossier-detail', component: emptyPage },
      { path: '/category-center', name: 'category-center', component: emptyPage },
    ],
  })
  await router.push({ name: 'dossiers' })
  const wrapper = mount(DossierStudioHost, {
    global: { plugins: [router, i18n], stubs: { teleport: true } },
  })
  return { wrapper, router, draftFromResources, create, attach, list, findByFacet }
}
afterEach(() => {
  localStorage.removeItem('butter-manager-settings')
  vi.unstubAllGlobals()
})

describe('Dossier Studio and masonry credits', () => {
  it('sends cloneable facet rules when saving an automatic library suggestion', async () => {
    const { wrapper, router, create } = await fixture()
    const facet = { dimension: 'creator', canonical: 'artist', label: 'Artist' } as const
    create.mockImplementation(async input => {
      expect(structuredClone(input).rules).toEqual([{ ruleKind: 'facet', dimension: 'creator', canonical: 'artist' }])
      return { success: true, item: { id: 'suggestion' } }
    })
    try {
      openDossierStudio({ facet })
      await flushPromises()
      const submit = wrapper.get('.dossier-studio__submit')
      await Promise.all([submit.trigger('click'), submit.trigger('click')])
      await flushPromises()
      expect(create).toHaveBeenCalledTimes(1)
      expect(router.currentRoute.value.fullPath).toBe('/dossiers/suggestion')
    } finally { wrapper.unmount() }
  })

  it('keeps the whole edit draft on failure and retries one cloneable update', async () => {
    const { wrapper, router } = await fixture()
    const source = { resourceType: 'manga', resourceId: 'r1', cropPosition: '40% 25%' } as const
    const editable: Dossier = {
      ...dossier, avatarSource: source, bannerSource: { ...source, cropPosition: '55% 50%' },
      rules: [{ ruleKind: 'facet', dimension: 'character', canonical: 'alice' }, { ruleKind: 'keyword', keyword: 'alice' }],
    }
    const update = vi.fn().mockResolvedValueOnce({ success: false, error: 'SOURCE_UNAVAILABLE' })
      .mockImplementation(async (id, input) => {
        const { createdAt, updatedAt, counts, id: originalId, ...fields } = editable
        expect(id).toBe(originalId)
        expect(structuredClone(input)).toEqual({ ...fields, title: 'Renamed' })
        return { success: true, item: { id } }
      })
    Object.assign(window.electronAPI!.dossiers!, { update })
    try {
      openDossierStudio({ dossier: editable })
      await flushPromises()
      const name = wrapper.get('form input[required]')
      await name.setValue('Renamed')
      await wrapper.get('.dossier-studio__submit').trigger('click')
      await flushPromises()
      expect(wrapper.get('[role="alert"]').text()).toBe('The library is unavailable. Please retry.')
      expect(name.element).toHaveProperty('value', 'Renamed')
      await wrapper.get('.dossier-studio__submit').trigger('click')
      await flushPromises()
      expect(update).toHaveBeenCalledTimes(2)
      expect(router.currentRoute.value.fullPath).toBe('/dossiers/alice')
    } finally { wrapper.unmount() }
  })
  it('prefills the selected resource draft and commits the dossier and resource together', async () => {
    const { wrapper, router, draftFromResources, create } = await fixture()
    try {
      openDossierEntity('manga', 'r1')
      await flushPromises()
      expect(draftFromResources).toHaveBeenCalledWith([selected])
      expect(wrapper.get('form input[required]').element).toHaveProperty('value', 'Alice')
      expect(wrapper.get('form textarea').element).toHaveProperty('value', 'Alicia')
      const rating = wrapper.get('[role="combobox"][id$="-rating"]')
      await rating.trigger('click')
      expect(wrapper.get('[role="dialog"]').attributes('aria-owns')).toBe(rating.attributes('aria-controls'))
      await rating.trigger('keydown', { key: 'Escape' })
      await flushPromises()
      expect(rating.attributes('aria-expanded')).toBe('false')
      expect(wrapper.find('[role="dialog"]').exists()).toBe(true)
      await rating.trigger('click')
      await wrapper.findAll('[role="option"]')[4].trigger('click')
      await wrapper.get('.dossier-studio__submit').trigger('click')
      await flushPromises()
      expect(create).toHaveBeenCalledWith(expect.objectContaining({
        title: 'Alice',
        rating: 4,
        aliases: ['Alicia'],
        entities: [{ ...selected, role: 'member' }],
        attributes: [{ label: 'Origin', value: 'Notebook' }],
        rules: [{ ruleKind: 'facet', dimension: 'character', canonical: 'alice' }],
      }))
      expect(router.currentRoute.value.fullPath).toBe('/dossiers/new')
    } finally { wrapper.unmount() }
  })

  it('creates a valid dossier before opening either custom artwork editor', async () => {
    const { wrapper, router, create } = await fixture()
    Object.assign(window.electronAPI, { coverStudioGetOverride: vi.fn() })
    try {
      openDossierEntity('manga', 'r1')
      await flushPromises()
      const button = (label: string) => wrapper.findAll('button').find(node => node.text() === label)!
      expect(unifiedCoverStudioRequest.value).toBeNull()
      await button(studioText('saveAndChangeAvatar')).trigger('click')
      await flushPromises()
      expect(create).toHaveBeenCalledTimes(1)
      expect(unifiedCoverStudioRequest.value?.target).toEqual({ targetKind: 'dossier_avatar', targetType: '', targetId: 'new' })
      await button(studioText('changeBanner')).trigger('click')
      expect(unifiedCoverStudioRequest.value?.target).toEqual({ targetKind: 'dossier_banner', targetType: '', targetId: 'new' })
      expect(create).toHaveBeenCalledTimes(1)
      expect(router.currentRoute.value.fullPath).toBe('/dossiers')
    } finally { wrapper.unmount() }
    expect(unifiedCoverStudioRequest.value).toBeNull()
  })

  it('searches existing dossiers and keeps the studio open when attaching fails', async () => {
    const { wrapper, router, attach, list } = await fixture()
    try {
      attach.mockResolvedValueOnce({ success: false, error: 'SOURCE_UNAVAILABLE' })
      expect(openDossierStudio({ entities: [selected], mode: 'attach' })).toBe(true)
      await flushPromises()
      await wrapper.get('input[type="search"]').setValue('Alias')
      await flushPromises()
      expect(list).toHaveBeenLastCalledWith({ query: 'Alias', offset: 0, limit: 30 })
      await wrapper.get('input[type="radio"]').setValue()
      await wrapper.get('.dossier-studio__submit').trigger('click')
      await flushPromises()
      expect(attach).toHaveBeenCalledWith('existing', [{ ...selected, role: 'member' }])
      expect(wrapper.get('[role="alert"]').isVisible()).toBe(true)
      expect(router.currentRoute.value.fullPath).toBe('/dossiers')
      await wrapper.get('.dossier-studio__submit').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/dossiers/existing')
    } finally { wrapper.unmount() }
  })

  it('sends the credited name to an existing dossier, with a typed facet fallback and disguise guard', async () => {
    const { wrapper, router, findByFacet } = await fixture()
    try {
      expect(navigateToEditorialFacet(router, { field: 'author', name: 'Ａlice' })).toBe(true)
      await flushPromises()
      expect(findByFacet).toHaveBeenCalledWith('creator', 'alice')
      expect(router.currentRoute.value.fullPath).toBe('/dossiers/existing')
      findByFacet.mockResolvedValueOnce({ success: true, item: null })
      expect(navigateToEditorialFacet(router, { field: 'actors', name: 'Sora' })).toBe(true)
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({ dimension: 'character', canonical: 'sora' })
      openDossierStudio({ entities: [selected] })
      await flushPromises()
      localStorage.setItem('butter-manager-settings', JSON.stringify({ disguiseMode: true }))
      window.dispatchEvent(new Event('disguise-mode-changed'))
      await flushPromises()
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
      expect(openDossierStudio({ entities: [selected] })).toBe(false)
      expect(navigateToEditorialFacet(router, { field: 'author', name: 'Alice' })).toBe(false)
    } finally { wrapper.unmount() }
  })
})

const dossier: Dossier = {
  id: 'alice', kind: 'character', title: 'Alice', subtitle: 'Illustrated edition', aliases: ['Alicia'],
  avatarSource: null, bannerSource: null, attributes: [{ label: 'Origin', value: 'Notebook' }],
  bioText: '<b>literal</b>\n\nPrivate note', tags: ['Fantasy'], relatedDossierIds: ['notebook'], rating: 5, pinned: true,
  createdAt: '', updatedAt: '', rules: [], counts: { video: 1, novel: 1 },
}
const related: Dossier = { ...dossier, id: 'notebook', title: 'Notebook', kind: 'work' }
const item: DossierResourceItem = {
  id: 'clip', resourceId: 'clip', name: 'Portrait film', entityKind: 'resource', resourceType: 'video',
  pageId: 'videos', automatic: false, role: 'member', sortOrder: 0,
}
const novel: DossierResourceItem = { ...item, id: 'book', resourceId: 'book', name: 'Journal', resourceType: 'novel', pageId: 'novels' }

function viewsFixture() {
  const list = vi.fn().mockResolvedValue({ success: true, items: [dossier], total: 1 })
  const get = vi.fn().mockImplementation(async id => ({
    success: true, item: id === dossier.id ? { ...dossier, relatedDossiers: [related] } : related,
  }))
  const resources = vi.fn().mockImplementation(async (_id, { mediaType }) => ({
    success: true, items: mediaType === 'video' ? [item] : [item, novel], total: mediaType === 'video' ? 1 : 2,
  }))
  const suggestFromLibrary = vi.fn().mockResolvedValue({
    success: true,
    items: [{ dimension: 'creator', canonical: 'sora', label: 'Sora', kind: 'creator', count: 3 }], total: 1,
  })
  const attach = vi.fn().mockResolvedValue({ success: true })
  const facetsQueryResources = vi.fn().mockResolvedValue({ success: true, items: [item], total: 1 })
  const resolveResourcePath = vi.fn().mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'C:/fixture/portrait.png' })
  vi.stubGlobal('electronAPI', { dossiers: { list, get, resources, suggestFromLibrary, attach }, facetsQueryResources, resolveResourcePath })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/dossiers', name: 'dossiers', component: DossierCenterView },
      { path: '/dossiers/:dossierId', name: 'dossier-detail', component: DossierDetailView, props: true },
      { path: '/videos', name: 'videos', component: emptyPage },
      { path: '/novels', name: 'novels', component: emptyPage },
    ],
  })
  const global = { plugins: [router, i18n], stubs: { teleport: true, ComicViewer: true, 'fun-tag': true, 'fun-card': { template: '<article><slot /></article>' } } }
  return { router, global, list, get, resources, suggestFromLibrary, attach, facetsQueryResources }
}

describe('Dossier routes and views', () => {
  it('renders dossier cards and suggestions, then returns search/filter inputs to the bridge', async () => {
    const { router, global, list, suggestFromLibrary } = viewsFixture()
    await router.push('/dossiers')
    const wrapper = mount(RouterView, { global })
    try {
      await flushPromises()
      expect(wrapper.get('.dossier-center__grid a').attributes('href')).toBe('/dossiers/alice')
      expect(wrapper.get('.dossier-center__grid a').text()).toContain('Illustrated edition')
      expect(wrapper.get('details').text()).toContain('Sora')
      expect(suggestFromLibrary).toHaveBeenCalledOnce()
      await wrapper.get('.app-search-field__input').setValue('Alicia')
      await flushPromises()
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ query: 'Alicia' }))
      await wrapper.get('.filters [role="combobox"]').trigger('click')
      await wrapper.findAll('[role="option"]')[2].trigger('click')
      await flushPromises()
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ query: 'Alicia', sort: 'rating' }))
      await wrapper.get('.dossier-center__grid a').trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.params.dossierId).toBe('alice')
    } finally { wrapper.unmount() }
  })

  it('renders structured attributes, plain text notes, related routes and the masonry media filters', async () => {
    const { router, global, resources } = viewsFixture()
    await router.push('/dossiers/alice')
    const wrapper = mount(RouterView, { global })
    try {
      await flushPromises()
      expect(wrapper.get('dt').text()).toBe('Origin')
      expect(wrapper.get('dd').text()).toBe('Notebook')
      expect(wrapper.get('.hero__bio p').text()).toContain('<b>literal</b>')
      expect(wrapper.get('[data-testid="dossier-media-all"]').text()).toContain('2')
      expect(wrapper.getComponent(ResourceMasonryFeed).findAll('[tabindex="0"][role="group"]')).toHaveLength(2)
      const relatedLink = wrapper.get('.dossier-related')
      expect(relatedLink.attributes('href')).toBe('/dossiers/notebook')
      await relatedLink.trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/dossiers/notebook')
      await wrapper.get('[data-testid="dossier-media-video"]').trigger('click')
      await flushPromises()
      expect(resources).toHaveBeenLastCalledWith('notebook', expect.objectContaining({ mediaType: 'video' }))
      expect(wrapper.getComponent(ResourceMasonryFeed).findAll('[tabindex="0"][role="group"]')).toHaveLength(1)
      const card = wrapper.get('[aria-label="Portrait film"][tabindex="0"]')
      await card.trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('videos')
      expect(router.currentRoute.value.query).toEqual({ resourceId: 'clip', resourceType: 'video', pageId: 'videos', action: 'open' })
    } finally { wrapper.unmount() }
  })

  it('attaches a selected library resource with the selected role', async () => {
    const { router, global, attach, facetsQueryResources } = viewsFixture()
    await router.push('/dossiers/alice')
    const wrapper = mount(RouterView, { global })
    try {
      await flushPromises()
      await wrapper.get('button[aria-expanded="false"]').trigger('click')
      await flushPromises()
      expect(facetsQueryResources).toHaveBeenCalledWith({ keyword: '', offset: 0, limit: 20 })
      const picker = wrapper.get('.dossier-picker')
      await picker.get('input[type="checkbox"]').setValue(true)
      await picker.get('[role="combobox"]').trigger('click')
      await picker.findAll('[role="option"]')[2].trigger('click')
      await picker.get('.fun-button--primary').trigger('click')
      await flushPromises()
      expect(attach).toHaveBeenCalledWith('alice', [
        { entityKind: 'resource', resourceType: 'video', resourceId: 'clip', role: 'attachment' },
      ])
      expect(wrapper.find('.dossier-picker').exists()).toBe(false)
    } finally { wrapper.unmount() }
  })

  it('opens a single image in the current dossier and closes it when disguise starts', async () => {
    const { router, global, resources } = viewsFixture()
    const image: DossierResourceItem = { ...item, resourceType: 'singleImage', name: 'Gallery image', resourcePath: 'C:/fixture/portrait.png' }
    resources.mockResolvedValue({ success: true, items: [item, image], total: 2 })
    await router.push('/dossiers/alice')
    const wrapper = mount(RouterView, { global })
    try {
      await flushPromises()
      await wrapper.get('[aria-label="Gallery image"][tabindex="0"]').trigger('click')
      await flushPromises()
      expect(wrapper.findComponent(DossierImageSequence).exists()).toBe(true)
      expect(router.currentRoute.value.fullPath).toBe('/dossiers/alice')
      localStorage.setItem('butter-manager-settings', JSON.stringify({ disguiseMode: true }))
      window.dispatchEvent(new Event('disguise-mode-changed'))
      await flushPromises()
      expect(wrapper.findComponent(DossierImageSequence).exists()).toBe(false)
      expect(wrapper.text()).not.toContain('Private note')
    } finally { wrapper.unmount() }
  })

  it('opens creation suggestions in the shared Studio and masks the dossier surfaces live', async () => {
    const { router, global } = viewsFixture()
    await router.push('/dossiers')
    const center = mount(RouterView, { global })
    const studio = mount(DossierStudioHost, { global })
    try {
      await flushPromises()
      await center.get('details button').trigger('click')
      await flushPromises()
      expect(studio.get('input[required]').element).toHaveProperty('value', 'Sora')
      localStorage.setItem('butter-manager-settings', JSON.stringify({ disguiseMode: true }))
      window.dispatchEvent(new Event('disguise-mode-changed'))
      await flushPromises()
      expect(center.find('.dossier-center__grid').exists()).toBe(false)
      expect(center.find('details').exists()).toBe(false)
      expect(studio.find('form').exists()).toBe(false)
    } finally {
      studio.unmount()
      center.unmount()
    }
  })

  it('opens Ctrl+K, searches aliases and emits the selected dossier detail target', async () => {
    const { router, global, list } = viewsFixture()
    await router.push('/dossiers')
    const navigateTarget = vi.fn()
    const wrapper = mount(GlobalShortcutHost, {
      global, attachTo: document.body, props: { enabled: true, pages: [], registryCategories: null, navigateTarget },
    })
    try {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }))
      await flushPromises()
      expect(wrapper.find('[id="global-command-option-dossier%3A%3Acenter"]').exists()).toBe(true)
      await wrapper.get('#global-command-palette-search').setValue('Alicia')
      await flushPromises()
      await vi.waitFor(() => expect(list).toHaveBeenCalledWith({ query: 'Alicia', limit: 20 }))
      await flushPromises()
      const option = wrapper.get('[id="global-command-option-dossier%3A%3Aalice"]')
      expect(option.text()).toContain('Alice')
      expect(option.text()).toContain('Alicia')
      await option.trigger('click')
      await flushPromises()
      expect(navigateTarget).toHaveBeenCalledWith({ kind: 'dossier', dossierId: 'alice' })
    } finally { wrapper.unmount() }
  })
})

it('updates portrait crops in both dossier and repeated credit cards and hides artwork in disguise', async () => {
  let notify: ((target: CoverStudioTarget) => void) | undefined
  let stamp = 1
  const findByFacet = vi.fn().mockResolvedValue({ success: true, item: dossier })
  vi.stubGlobal('electronAPI', {
    dossiers: { findByFacet },
    coverStudioGetOverride: vi.fn(),
    coverStudioGetOverridesBatch: vi.fn(async (targets: CoverStudioTarget[]) => ({
      ok: true,
      entries: targets.map(target => ({ ...target, coverUrl: 'cover-test://portrait?v=' + stamp, focalX: stamp * 20, focalY: 30 })),
    })),
    onCoverOverrideChanged: (listener: typeof notify) => { notify = listener; return () => { notify = undefined } },
  })
  const global = { plugins: [i18n], stubs: { DossierRouteLink: { template: '<a><slot /></a>' } } }
  const card = mount(DossierCard, { props: { dossier }, global })
  const creditProps = { title: 'Clip', credit: { field: 'actors', name: 'Alice' } }
  const credit = mount(MediaCardEditorialFooter, { props: creditProps, global })
  const second = mount(MediaCardEditorialFooter, { props: creditProps, global })
  try {
    await flushPromises()
    expect(findByFacet).toHaveBeenCalledExactlyOnceWith('character', 'alice')
    expect(card.get('img').attributes('src')).toBe('cover-test://portrait?v=1')
    expect(credit.get('img').attributes('src')).toBe('cover-test://portrait?v=1')
    stamp = 2
    notify?.({ targetKind: 'dossier_avatar', targetType: '', targetId: dossier.id })
    await flushPromises()
    expect(second.get('img').attributes('src')).toBe('cover-test://portrait?v=2')
    expect(credit.get('img').attributes('style')).toContain('40% 30%')
    expect(card.get('img').attributes('style')).toContain('40% 30%')
    localStorage.setItem('butter-manager-settings', JSON.stringify({ disguiseMode: true }))
    window.dispatchEvent(new Event('disguise-mode-changed'))
    await flushPromises()
    expect(card.find('img').exists()).toBe(false)
    expect(credit.find('img').exists()).toBe(false)
  } finally {
    card.unmount()
    credit.unmount()
    second.unmount()
  }
})

it('opens the detail banner and closes its cover studio request when the dossier route changes', async () => {
  const { router, global } = viewsFixture()
  Object.assign(window.electronAPI, { coverStudioGetOverride: vi.fn() })
  await router.push({ name: 'dossier-detail', params: { dossierId: dossier.id } })
  const wrapper = mount(RouterView, { global })
  try {
    await flushPromises()
    const bannerButton = wrapper.findAll('button').find(button => button.text() === studioText('changeBanner'))!
    await bannerButton.trigger('click')
    expect(unifiedCoverStudioRequest.value?.target).toEqual({ targetKind: 'dossier_banner', targetType: '', targetId: dossier.id })
    await router.push({ name: 'dossier-detail', params: { dossierId: related.id } })
    await flushPromises()
    expect(unifiedCoverStudioRequest.value).toBeNull()
  } finally { wrapper.unmount() }
})

it('refreshes already-mounted unresolved credits when creating their dossier', async () => {
  const { wrapper, findByFacet, create } = await fixture()
  findByFacet.mockResolvedValue({ success: true, item: null })
  create.mockImplementationOnce(async () => {
    findByFacet.mockResolvedValue({ success: true, item: dossier })
    return { success: true, item: dossier }
  })
  let override: { coverUrl: string; focalX: number; focalY: number } | null = null
  let notify: ((target: CoverStudioTarget) => void) | undefined
  Object.assign(window.electronAPI, {
    coverStudioGetOverride: vi.fn(),
    coverStudioGetOverridesBatch: vi.fn(async (targets: CoverStudioTarget[]) => ({
      ok: true, entries: targets.map(() => override),
    })),
    onCoverOverrideChanged: (listener: typeof notify) => { notify = listener; return () => { notify = undefined } },
  })
  const mountCredit = () => mount(MediaCardEditorialFooter, {
    props: { title: 'Clip', credit: { name: 'Alice', field: 'actors' } },
    global: { plugins: [i18n], stubs: { teleport: true } },
  })
  const first = mountCredit()
  const second = mountCredit()
  try {
    await flushPromises()
    expect(findByFacet).toHaveBeenCalledTimes(1)
    expect(first.find('img').exists()).toBe(false)
    openDossierEntity('manga', 'r1')
    await flushPromises()
    await wrapper.get('.dossier-studio__submit').trigger('click')
    await flushPromises()
    expect(findByFacet).toHaveBeenCalledTimes(2)
    override = { coverUrl: 'cover-test://new-portrait?v=1', focalX: 25, focalY: 36 }
    notify?.({ targetKind: 'dossier_avatar', targetType: '', targetId: dossier.id })
    await flushPromises()
    expect(first.get('img').attributes('src')).toBe(override.coverUrl)
    expect(second.get('img').attributes('src')).toBe(override.coverUrl)
    expect(findByFacet).toHaveBeenCalledTimes(2)
  } finally {
    wrapper.unmount()
    first.unmount()
    second.unmount()
  }
})
