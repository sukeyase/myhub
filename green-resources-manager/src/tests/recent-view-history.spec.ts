import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import RecentView from '../pages/RecentView.vue'
import AppStateBlock from '../components/common/AppStateBlock.vue'
import FunContextMenu from '../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import { dossierStudioRequest } from '../components/dossier/dossierStudio'
import { unifiedCoverStudioRequest } from '../composables/useUnifiedCoverStudio'
import i18n from '../locales'
import { SYSTEM_CATEGORY_IDS_FE } from '../utils/categoryRoute'
import { useHomeRecentEntries } from '../composables/useHomeRecentEntries'

const kinds = [
  ['games', 'games'], ['software', 'software'], ['images', 'manga'],
  ['single-image', 'singleImage'], ['videos', 'video'], ['anime-series', 'videoFolder'],
  ['novels', 'novel'], ['websites', 'website'], ['audio', 'audio'], ['other', 'other'],
] as const
const occurredAt = '2026-10-16T12:00:00Z'
function activity(pageId = 'single-image', resourceType = 'singleImage', id = 'resource-1') {
  return { id: `activity-${id}`, resourceId: id, pageId, resourceType, action: 'view', occurredAt }
}
function row(id = 'resource-1', resourceType = 'singleImage') {
  return { id: { value: id }, name: { value: `Real ${id}` }, resourceType,
    visitedSessions: { value: [occurredAt] }, resourcePath: { value: '/QA/cover #1.png' }, coverPath: { value: '' } }
}
function apiFor(activities = [activity()]) {
  return {
    activityQuery: vi.fn(async (_options: unknown) => ({ ok: true, data: activities })),
    sqliteGetPageData: vi.fn(async (_page: string) => ({ ok: true, data: [row()] })),
    getCoverFullPath: vi.fn(async (_source: string): Promise<{ success: boolean; fullPath?: string }> => ({ success: false })),
    activityAdd: vi.fn(), sqliteSavePageData: vi.fn(), openFile: vi.fn(),
  }
}
const originalApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
const wrappers: ReturnType<typeof mount>[] = []
afterEach(() => {
  wrappers.splice(0).forEach(w => w.unmount())
  dossierStudioRequest.value = null
  unifiedCoverStudioRequest.value = null
  localStorage.removeItem('butter-manager-settings')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  if (originalApiDescriptor) Object.defineProperty(window, 'electronAPI', originalApiDescriptor)
  else Reflect.deleteProperty(window, 'electronAPI')
})
async function render(api: unknown) {
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: api })
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/', name: 'recent', component: RecentView },
    ...SYSTEM_CATEGORY_IDS_FE.map(id => ({ path: `/${id}`, name: id, component: { template: '<div />' } })),
  ] })
  await router.push('/')
  const push = vi.spyOn(router, 'push')
  const wrapper = mount(RecentView, { global: { plugins: [i18n, router] } })
  wrappers.push(wrapper)
  return { wrapper, push, router }
}
function state(w: ReturnType<typeof mount>) { return w.findComponent(AppStateBlock).props('state') }

describe('RecentView uses the Home recent owner', () => {
  it('hydrates all ten types, canonicalizes aliases, and routes each exact resource without launching', async () => {
    const activities = kinds.map(([page, type], i) => activity(page, type === 'videoFolder' ? 'anime' : type, `r${i}`))
    const api = apiFor(activities)
    api.sqliteGetPageData.mockImplementation(async page => ({ ok: true, data: [row(`r${kinds.findIndex(k => k[0] === page)}`)] }))
    const { wrapper, push } = await render(api)
    await flushPromises()
    expect(api.activityQuery).toHaveBeenCalledWith({ limit: 50 })
    const cards = wrapper.findAll('button.resource-card')
    expect(cards).toHaveLength(10)
    for (const [index, card] of cards.entries()) {
      expect(card.text()).toContain(`Real r${index}`)
      expect(card.get('.resource-status').text()).not.toMatch(/未阅读|未浏览|未观看|未播放|未通关/)
      expect(card.get('.resource-category').text()).not.toContain(kinds[index][1])
      await card.trigger('click')
      expect(push).toHaveBeenLastCalledWith({ name: kinds[index][0], query: {
        resourceId: `r${index}`, resourceType: kinds[index][1], pageId: kinds[index][0],
      } })
    }
    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(api.sqliteSavePageData).not.toHaveBeenCalled()
    expect(api.openFile).not.toHaveBeenCalled()
  })

  it.each([true, false])('matches Home fallback ordering across all ten pages (activity API present=%s)', async present => {
    const api = apiFor([])
    api.sqliteGetPageData.mockImplementation(async page => {
      const index = kinds.findIndex(k => k[0] === page)
      return { ok: true, data: [{ ...row(`r${index}`, kinds[index][1]), visitedSessions: { value: [`2026-10-16T12:${String(index).padStart(2, '0')}:00Z`] } }] }
    })
    const exposed = present ? api : { sqliteGetPageData: api.sqliteGetPageData }
    const { wrapper } = await render(exposed)
    await flushPromises()
    const home = useHomeRecentEntries()
    await home.load()
    expect(wrapper.findAll('.resource-title').map(c => c.text())).toEqual(home.entries.value.map(e => e.name))
    expect(api.sqliteGetPageData.mock.calls.slice(0, 10).map(call => call[0])).toEqual(SYSTEM_CATEGORY_IDS_FE)
    expect(wrapper.findAll('.resource-title')[0].text()).toBe('Real r9')
    home.dispose()
  })

  it('limits the full visitedSessions fallback to fifty entries while retaining Home’s first entries', async () => {
    const api = apiFor([])
    api.sqliteGetPageData.mockImplementation(async page => ({ ok: true, data: page === 'single-image'
      ? Array.from({ length: 60 }, (_, i) => ({ ...row(`r${String(i).padStart(2, '0')}`),
        visitedSessions: { value: [`2026-10-16T12:${String(i).padStart(2, '0')}:00Z`] } })) : [] }))
    const { wrapper } = await render(api)
    await flushPromises()
    const home = useHomeRecentEntries()
    await home.load()
    const names = wrapper.findAll('.resource-title').map(c => c.text())
    expect(names).toHaveLength(50)
    expect(names.slice(0, 12)).toEqual(home.entries.value.map(e => e.name))
    home.dispose()
  })

  it('does not route an invalid page identity supplied by an activity', async () => {
    const api = apiFor([activity('not-a-category')])
    const { wrapper, push } = await render(api)
    await flushPromises()
    await wrapper.get('button.resource-card').trigger('click')
    expect(push).not.toHaveBeenCalled()
  })

  it('uses a type icon when a cover is absent or rejected, keeping truthful type and visit labels', async () => {
    const api = apiFor([activity('novels', 'novel')])
    api.sqliteGetPageData.mockResolvedValue({ ok: true, data: [{ ...row('resource-1', 'novel'), resourcePath: { value: '' } }] })
    const { wrapper } = await render(api)
    await flushPromises()
    expect(wrapper.find('.resource-thumbnail img').exists()).toBe(false)
    expect(wrapper.find('.resource-thumbnail .app-icon').exists()).toBe(true)
    expect(wrapper.get('.resource-category').text()).toBe(i18n.global.t('home.typeNovel'))
    expect(wrapper.get('.resource-status').text()).not.toBe('')
  })

  it('keeps authoritative order, deduplicates identity and skips deleted resources', async () => {
    const api = apiFor([activity(), activity('single-image', 'singleImage', 'deleted'), activity()])
    const { wrapper } = await render(api)
    await flushPromises()
    expect(wrapper.findAll('button.resource-card')).toHaveLength(1)
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(1)
  })

  it('shows loading until query settles, and successful empty history only after fallback completes', async () => {
    const api = apiFor([])
    let resolve!: (value: { ok: boolean; data: never[] }) => void
    api.activityQuery.mockImplementationOnce(() => new Promise(r => { resolve = r }))
    api.sqliteGetPageData.mockResolvedValue({ ok: true, data: [] })
    const { wrapper } = await render(api)
    expect(state(wrapper)).toBe('loading')
    resolve({ ok: true, data: [] })
    await flushPromises()
    expect(state(wrapper)).toBe('empty')
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(10)
  })

  it.each(['query-failure', 'query-throw', 'hydrate-failure', 'fallback-failure', 'missing-api'])('shows retryable error rather than empty for %s', async failure => {
    const api = apiFor(failure === 'fallback-failure' ? [] : [activity()])
    if (failure === 'query-failure') api.activityQuery.mockResolvedValueOnce({ ok: false, data: [] })
    if (failure === 'query-throw') api.activityQuery.mockRejectedValueOnce(new Error('offline'))
    if (failure === 'hydrate-failure' || failure === 'fallback-failure') api.sqliteGetPageData.mockResolvedValueOnce({ ok: false, data: [] })
    const { wrapper } = await render(failure === 'missing-api' ? {} : api)
    await flushPromises()
    expect(state(wrapper)).toBe('error')
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: api })
    api.activityQuery.mockResolvedValue({ ok: true, data: [activity()] })
    await wrapper.get('.app-state-block__action').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(AppStateBlock).exists()).toBe(false)
    expect(wrapper.findAll('.resource-card')).toHaveLength(1)
  })

  it('uses encoded local covers and a trusted icon fallback after load failure', async () => {
    const { wrapper } = await render(apiFor())
    await flushPromises()
    const image = wrapper.get('.resource-thumbnail img')
    expect(image.attributes('src')).toBe('file:///QA/cover%20%231.png')
    await image.trigger('error')
    expect(wrapper.find('.resource-thumbnail img').exists()).toBe(false)
    expect(wrapper.find('.resource-thumbnail .app-icon').exists()).toBe(true)
  })

  it('resolves a relative SaveData cover against the selected profile before display', async () => {
    const relative = 'SaveData/covers/novels/cover.png'
    const api = apiFor()
    api.getCoverFullPath = vi.fn(async (source: string) => ({
      success: true,
      fullPath: `D:/ActiveProfile/${source}`,
    }))
    api.sqliteGetPageData.mockResolvedValue({ ok: true, data: [{
      ...row('resource-1', 'novel'),
      coverPath: { value: relative },
    }] })
    const { wrapper } = await render(api)
    await flushPromises()

    expect(api.getCoverFullPath).toHaveBeenCalledTimes(1)
    expect(vi.mocked(api.getCoverFullPath).mock.calls[0]?.[0]).toBe(relative)
    expect(wrapper.get('.resource-thumbnail img').attributes('src'))
      .toBe('file:///D:/ActiveProfile/SaveData/covers/novels/cover.png')
  })

  it('routes context actions to the existing studios with the exact history resource', async () => {
    const { wrapper, push } = await render({
      ...apiFor(),
      dossiers: {},
      coverStudioGetOverride: vi.fn(),
    })
    await flushPromises()
    const menu = wrapper.getComponent(FunContextMenu)
    const card = wrapper.get('button.resource-card')

    await card.trigger('contextmenu')
    const items = menu.props('menuItems')
    expect(items.map(item => item.key)).toEqual(['openDetail', 'dossier', 'change-cover'])
    menu.vm.$emit('item-click', items[1])
    expect(dossierStudioRequest.value).toEqual({
      entities: [{ entityKind: 'resource', resourceType: 'singleImage', resourceId: 'resource-1' }],
    })

    await card.trigger('contextmenu')
    menu.vm.$emit('item-click', items[2])
    expect(unifiedCoverStudioRequest.value).toBeNull()
    await card.trigger('contextmenu')
    menu.vm.$emit('item-click', menu.props('menuItems')[2])
    expect(unifiedCoverStudioRequest.value?.target).toEqual({
      targetKind: 'resource', targetType: 'singleImage', targetId: 'resource-1',
    })
    expect(push).not.toHaveBeenCalled()
  })

  it('keeps spaced fallback IDs distinct and suppresses a cover action that would retarget another row', async () => {
    const api = apiFor([])
    api.sqliteGetPageData.mockImplementation(async page => ({
      ok: true,
      data: page === 'single-image' ? [row(' r1 '), row('r1')] : [],
    }))
    const { wrapper, push } = await render({
      ...api,
      dossiers: {},
      coverStudioGetOverride: vi.fn(),
    })
    await flushPromises()
    const menu = wrapper.getComponent(FunContextMenu)
    const spaced = wrapper.get('[data-entry-key="single-image::singleImage:: r1 "]')
    const exact = wrapper.get('[data-entry-key="single-image::singleImage::r1"]')

    await spaced.trigger('contextmenu')
    const actions = menu.props('menuItems')
    expect(actions.map(item => item.key)).toEqual(['openDetail', 'dossier'])
    menu.vm.$emit('item-click', actions[1])
    expect(dossierStudioRequest.value?.entities).toEqual([
      { entityKind: 'resource', resourceType: 'singleImage', resourceId: ' r1 ' },
    ])
    expect(unifiedCoverStudioRequest.value).toBeNull()
    await spaced.trigger('click')
    expect(push).toHaveBeenLastCalledWith({
      name: 'single-image', query: { resourceId: ' r1 ', resourceType: 'singleImage', pageId: 'single-image' },
    })

    await exact.trigger('contextmenu')
    const cover = menu.props('menuItems').find(item => item.key === 'change-cover')
    expect(cover).toBeDefined()
    menu.vm.$emit('item-click', cover!)
    expect(unifiedCoverStudioRequest.value?.target?.targetId).toBe('r1')
  })

  it('hides studio actions in disguise mode and rejects cover actions from before the switch', async () => {
    const { wrapper } = await render({
      ...apiFor(),
      dossiers: {},
      coverStudioGetOverride: vi.fn(),
    })
    await flushPromises()
    const menu = wrapper.getComponent(FunContextMenu)
    const card = wrapper.get('button.resource-card')

    await card.trigger('contextmenu')
    const items = menu.props('menuItems')
    localStorage.setItem('butter-manager-settings', JSON.stringify({ disguiseMode: true }))
    menu.vm.$emit('item-click', items[2])
    expect(unifiedCoverStudioRequest.value).toBeNull()

    await card.trigger('contextmenu')
    expect(menu.props('menuItems').map(item => item.key)).toEqual(['openDetail'])
  })

  it('keeps native keyboard button semantics without duplicate Enter/Space handlers', async () => {
    const { wrapper, push } = await render(apiFor())
    await flushPromises()
    const card = wrapper.get('button.resource-card')
    expect(card.attributes('type')).toBe('button')
    expect(card.attributes('tabindex')).not.toBe('-1')
    // DOM emulation does not synthesize trusted keyboard activation. Verify no double
    // handler before dispatching the click that a native button produces for each key.
    for (const key of ['Enter', ' ']) {
      const count = push.mock.calls.length
      await card.trigger('keydown', { key })
      await card.trigger('keyup', { key })
      expect(push).toHaveBeenCalledTimes(count)
      await card.trigger('click', { detail: 0 })
      expect(push).toHaveBeenCalledTimes(count + 1)
    }
  })

  it('does not hydrate a late query after the consumer is unmounted', async () => {
    const api = apiFor()
    let resolve!: (value: { ok: boolean; data: ReturnType<typeof activity>[] }) => void
    api.activityQuery.mockImplementationOnce(() => new Promise(r => { resolve = r }))
    const { wrapper } = await render(api)
    wrapper.unmount()
    resolve({ ok: true, data: [activity()] })
    await flushPromises()
    expect(api.sqliteGetPageData).not.toHaveBeenCalled()
  })
})
