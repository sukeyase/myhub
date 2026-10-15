import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { type App, type Plugin } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import CategoryCenterView from '../../pages/CategoryCenterView.vue'
import CategoryEditDialog from '../../components/category/CategoryEditDialog.vue'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'
import type {
  CategoriesChangedPayload,
  CategoryEnvelope,
  CategoryHydratedMemberItem,
  CategoryMembersHydrateResult,
  CategoryRecord,
  CategoryTagFacetsResult,
} from '../../types/category'
import type { ResolveResult } from '../../types/storageBinding'

type ElectronApi = NonNullable<Window['electronAPI']>
type CategoryCenterApi = Pick<ElectronApi,
  | 'categoryList'
  | 'categoryResourceCounts'
  | 'categoryCreate'
  | 'categoryUpdate'
  | 'categoryReorder'
  | 'categoryResetSystem'
  | 'categoryDelete'
  | 'categoryMembersAdd'
  | 'categoryMembersRemove'
  | 'categoryMembersApply'
  | 'categoryMembersHydrate'
  | 'categoryTagFacets'
  | 'onCategoriesChanged'
  | 'resolveResourcePath'
  | 'writeJsonFile'
  | 'writeFile'
>

type BroadcastListener = (payload: CategoriesChangedPayload) => void
type FixtureCleanup = () => void | Promise<void>
type FixtureCleanupPhase = 'beforeUnmount' | 'afterUnmount' | 'final'

interface RegisteredFixtureCleanup {
  label: string
  cleanup: FixtureCleanup
  phase: FixtureCleanupPhase
}

class FixtureCleanupError extends Error {
  readonly failures: readonly unknown[]

  constructor(message: string, failures: readonly unknown[]) {
    super(message)
    this.name = 'FixtureCleanupError'
    this.failures = failures
  }
}

const CUSTOM_ALPHA = 'custom-1234567890-deadbeef'
const CUSTOM_CHILD = 'custom-1234567891-deadbeef'
const CUSTOM_BETA = 'custom-1234567892-deadbeef'
const CUSTOM_HIDDEN = 'custom-1234567893-deadbeef'

function categoryRecord(
  kind: CategoryRecord['kind'],
  id: string,
  displayName: string,
  sortOrder: number,
  overrides: Partial<CategoryRecord> = {},
): CategoryRecord {
  return {
    id,
    kind,
    displayName,
    icon: kind === 'system' ? 'games' : 'folder',
    color: kind === 'custom' ? '#5285e0' : '',
    description: '',
    allowedResourceTypes: kind === 'system' ? ['games'] : [],
    sortOrder,
    isHidden: false,
    version: 1,
    parentId: null,
    createdAt: '2026-10-04T00:00:00.000Z',
    updatedAt: '2026-10-04T00:00:00.000Z',
    ...overrides,
  }
}

function standardCategories(): CategoryRecord[] {
  return [
    categoryRecord('system', 'games', 'Game Hub', 1),
    categoryRecord('system', 'videos', 'Hidden system', 2, { isHidden: true, allowedResourceTypes: ['video'] }),
    categoryRecord('custom', CUSTOM_ALPHA, 'Alpha', 1),
    categoryRecord('custom', CUSTOM_CHILD, 'Needle Leaf', 2, { parentId: CUSTOM_ALPHA }),
    categoryRecord('custom', CUSTOM_BETA, 'Beta', 3),
    categoryRecord('custom', CUSTOM_HIDDEN, 'Hidden custom', 4, { isHidden: true }),
  ]
}

function allCounts(categories: CategoryRecord[]): Record<string, number> {
  return Object.fromEntries(categories.map((category, index) => [category.id, index + 1]))
}

const representativeMember: CategoryHydratedMemberItem = {
  resourceType: 'games',
  resourceId: 'synthetic-category-center-item',
  addedAt: '2026-10-04T00:00:00.000Z',
  jsonData: {
    resourceType: 'game',
    name: 'Synthetic context item',
    resourcePath: 'C:\\Synthetic\\category-center-item.dat',
  },
}

function createApiFixture(options: {
  categories: CategoryRecord[]
  counts: Record<string, number>
  includeRepresentative?: boolean
}) {
  const activeListeners = new Set<BroadcastListener>()
  const registeredListeners: BroadcastListener[] = []
  const unsubscribe = vi.fn(() => undefined)
  const hydratedItems = options.includeRepresentative ? [representativeMember] : []

  const api = {
    categoryList: vi.fn<ElectronApi['categoryList']>(async (): Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>> => ({
      ok: true,
      data: { categories: options.categories },
    })),
    categoryResourceCounts: vi.fn<ElectronApi['categoryResourceCounts']>(async () => ({
      ok: true,
      data: { counts: options.counts },
    })),
    categoryCreate: vi.fn<ElectronApi['categoryCreate']>(async () => ({
      ok: true,
      data: { category: options.categories[0]! },
    })),
    categoryUpdate: vi.fn<ElectronApi['categoryUpdate']>(async () => ({
      ok: true,
      data: { category: options.categories[0]! },
    })),
    categoryReorder: vi.fn<ElectronApi['categoryReorder']>(async () => ({
      ok: true,
      data: { categories: options.categories },
    })),
    categoryResetSystem: vi.fn<ElectronApi['categoryResetSystem']>(async () => ({
      ok: true,
      data: { category: options.categories[0]! },
    })),
    categoryDelete: vi.fn<ElectronApi['categoryDelete']>(async () => ({
      ok: true,
      data: { removedMembers: 0, removedPending: 0, promotedChildren: 0 },
    })),
    categoryMembersAdd: vi.fn<ElectronApi['categoryMembersAdd']>(async () => ({
      ok: true,
      data: { addedCount: 0, duplicateCount: 0 },
    })),
    categoryMembersRemove: vi.fn<ElectronApi['categoryMembersRemove']>(async () => ({
      ok: true,
      data: { removedCount: 0, missingCount: 0 },
    })),
    categoryMembersApply: vi.fn<ElectronApi['categoryMembersApply']>(async () => ({
      ok: true,
      data: { addedCount: 0, duplicateCount: 0, removedCount: 0, missingCount: 0, byCategory: {} },
    })),
    categoryMembersHydrate: vi.fn<ElectronApi['categoryMembersHydrate']>(async (input) => ({
      ok: true,
      data: {
        items: hydratedItems,
        total: hydratedItems.length,
        nextCursor: null,
        skippedOrphans: 0,
        limit: input.limit,
      },
    })),
    categoryTagFacets: vi.fn<ElectronApi['categoryTagFacets']>(async (input): Promise<CategoryEnvelope<CategoryTagFacetsResult>> => ({
      ok: true,
      data: { categoryId: input.categoryId, facets: [] },
    })),
    onCategoriesChanged: vi.fn<ElectronApi['onCategoriesChanged']>((callback) => {
      activeListeners.add(callback)
      registeredListeners.push(callback)
      return () => {
        activeListeners.delete(callback)
        unsubscribe()
      }
    }),
    resolveResourcePath: vi.fn<ElectronApi['resolveResourcePath']>(async (): Promise<ResolveResult> => ({
      success: true,
      status: 'AVAILABLE',
      resolvedPath: 'C:\\Synthetic\\category-center-item.dat',
    })),
    writeJsonFile: vi.fn<ElectronApi['writeJsonFile']>(async () => ({ success: true })),
    writeFile: vi.fn<ElectronApi['writeFile']>(async () => ({ success: true })),
  } satisfies CategoryCenterApi

  return { api, activeListeners, registeredListeners, unsubscribe }
}

function makeRouter(history: ReturnType<typeof createMemoryHistory>): Router {
  const routeStub = { template: '<div />' }
  return createRouter({
    history,
    routes: [
      { path: '/', name: 'home', component: routeStub },
      { path: '/games', name: 'games', component: routeStub },
      { path: '/videos', name: 'videos', component: routeStub },
      { path: '/category-center', name: 'category-center', component: routeStub },
      { path: '/category/:categoryId', name: 'category-detail', component: routeStub },
    ],
  })
}

function sameDescriptor(left: PropertyDescriptor | undefined, right: PropertyDescriptor | undefined): boolean {
  if (left === undefined || right === undefined) return left === right
  if (left.configurable !== right.configurable || left.enumerable !== right.enumerable) return false
  const leftIsData = Object.prototype.hasOwnProperty.call(left, 'value')
  const rightIsData = Object.prototype.hasOwnProperty.call(right, 'value')
  if (leftIsData !== rightIsData) return false
  if (leftIsData) return left.value === right.value && left.writable === right.writable
  return left.get === right.get && left.set === right.set
}

function restoreDescriptor(name: string, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor === undefined) {
    Reflect.deleteProperty(window, name)
  } else {
    Object.defineProperty(window, name, descriptor)
  }
}

interface MountedCategoryCenter {
  wrapper: VueWrapper
  router: Router
  api: ReturnType<typeof createApiFixture>['api']
  activeListeners: Set<BroadcastListener>
  registeredListeners: BroadcastListener[]
  unsubscribe: ReturnType<typeof createApiFixture>['unsubscribe']
  unmount: () => Promise<void>
  registerCleanup: (label: string, cleanup: FixtureCleanup, phase?: FixtureCleanupPhase) => void
  findOwnedMenu: () => HTMLElement | null
  recordOwnedMenu: (menu: HTMLElement) => void
}

async function withCategoryCenter(
  options: {
    categories?: CategoryRecord[]
    counts?: Record<string, number>
    includeRepresentative?: boolean
  },
  exercise: (mounted: MountedCategoryCenter) => Promise<void>,
): Promise<void> {
  const originalApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (originalApiDescriptor?.configurable === false) {
    throw new Error('Cannot safely replace a non-configurable electronAPI fixture')
  }

  const originalLanguage = getCurrentLanguage()
  const originalSavedLanguage = localStorage.getItem('app-language')
  const originalHtmlLanguage = document.documentElement.getAttribute('lang')
  const originalBodyChildren = new Set(Array.from(document.body.children))
  const originalBodyNodes = new Set(Array.from(document.body.querySelectorAll<HTMLElement>('*')))
  const originalMenus = new Set(Array.from(document.body.querySelectorAll<HTMLElement>('[data-testid="category-more-menu"]')))
  const fixtureNumber = ++fixtureSequence
  const externalSentinel = document.createElement('div')
  externalSentinel.dataset.categoryCenterExternalSentinel = String(fixtureNumber)
  externalSentinel.textContent = `external sentinel ${fixtureNumber}`
  const mountHost = document.createElement('div')
  mountHost.dataset.categoryCenterMountHost = String(fixtureNumber)
  document.body.append(externalSentinel, mountHost)

  const sentinelApi = Object.freeze({ categoryCenterFixtureSentinel: fixtureNumber })
  let sentinelApiDescriptor: PropertyDescriptor | undefined
  let sentinelApiInstalled = false
  let fixtureApiInstalled = false
  let wrapper: VueWrapper | null = null
  let wrapperUnmounted = false
  let publicApp: App | null = null
  let publicAppUnmounted = false
  let router: Router | null = null
  let fixture: ReturnType<typeof createApiFixture> | null = null
  const registeredCleanups: RegisteredFixtureCleanup[] = []
  const ownedMenuRefs = new Set<HTMLElement>()
  const cleanupFailures: unknown[] = []
  let primaryError: unknown
  let primaryFailed = false
  const registerCleanup = (
    label: string,
    cleanup: FixtureCleanup,
    phase: FixtureCleanupPhase = 'beforeUnmount',
  ): void => {
    registeredCleanups.push({ label, cleanup, phase })
  }

  try {
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: sentinelApi,
    })
    sentinelApiInstalled = true
    sentinelApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')

    const categories = options.categories ?? standardCategories()
    fixture = createApiFixture({
      categories,
      counts: options.counts ?? allCounts(categories),
      includeRepresentative: options.includeRepresentative,
    })
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      enumerable: sentinelApiDescriptor?.enumerable ?? true,
      writable: true,
      value: fixture.api,
    })
    fixtureApiInstalled = true

    const history = createMemoryHistory()
    let historyDestroyed = false
    registerCleanup('destroy owned memory history', () => {
      if (historyDestroyed) return
      history.destroy()
      historyDestroyed = true
    }, 'afterUnmount')
    router = makeRouter(history)
    const ownedRouter = router
    registerCleanup('clear owned memory router routes', () => ownedRouter.clearRoutes(), 'afterUnmount')
    registerCleanup('stop owned memory router listeners', () => {
      ownedRouter.listening = false
    }, 'afterUnmount')

    // Register public router/history owners before their first awaited navigation.
    await router.push({ name: 'category-center' })
    await router.isReady()

    const appCapturePlugin: Plugin = {
      install(app: App) {
        publicApp = app
      },
    }
    registerCleanup('public Vue app fallback', () => {
      if (!publicApp || publicAppUnmounted) return
      publicApp.unmount()
      publicAppUnmounted = true
    }, 'afterUnmount')
    wrapper = mount(CategoryCenterView, {
      global: { plugins: [appCapturePlugin, router, i18n] },
      attachTo: mountHost,
    })
    await flushPromises()

    const mountedWrapper = wrapper
    const mountedRouter = router
    const mountedFixture = fixture
    if (!mountedWrapper || !mountedRouter || !mountedFixture) {
      throw new Error('Category center fixture did not finish mounting')
    }

    const unmount = async (): Promise<void> => {
      if (!wrapper || wrapperUnmounted) return
      wrapper.unmount()
      wrapperUnmounted = true
      publicAppUnmounted = true
      await flushPromises()
    }

    await exercise({
      wrapper: mountedWrapper,
      router: mountedRouter,
      api: mountedFixture.api,
      activeListeners: mountedFixture.activeListeners,
      registeredListeners: mountedFixture.registeredListeners,
      unsubscribe: mountedFixture.unsubscribe,
      unmount,
      registerCleanup,
      findOwnedMenu: () => Array.from(document.body.querySelectorAll<HTMLElement>('[data-testid="category-more-menu"]'))
        .find((menu) => !originalMenus.has(menu)) ?? null,
      recordOwnedMenu: (menu) => {
        if (!document.body.contains(menu) || originalMenus.has(menu)) {
          throw new Error('Only a newly rendered menu from this fixture can be registered as owned')
        }
        ownedMenuRefs.add(menu)
      },
    })
  } catch (error) {
    primaryError = error
    primaryFailed = true
  }

  const attemptCleanup = async (label: string, cleanup: FixtureCleanup): Promise<void> => {
    try {
      await cleanup()
    } catch (error) {
      cleanupFailures.push(new Error(`${label}: ${String(error)}`))
    }
  }

  const runCleanupPhase = async (phase: FixtureCleanupPhase): Promise<void> => {
    for (const entry of [...registeredCleanups].reverse().filter((cleanup) => cleanup.phase === phase)) {
      await attemptCleanup(entry.label, entry.cleanup)
    }
  }

  await runCleanupPhase('beforeUnmount')
  if (wrapper && !wrapperUnmounted && !publicAppUnmounted) {
    await attemptCleanup('unmount CategoryCenterView', () => {
      wrapper!.unmount()
      wrapperUnmounted = true
      publicAppUnmounted = true
    })
  }
  await runCleanupPhase('afterUnmount')

  const leftoverOwnedMenus = Array.from(ownedMenuRefs).filter((menu) => menu.isConnected)
  if (leftoverOwnedMenus.length > 0) {
    cleanupFailures.push(new Error(`CategoryCenterView left ${leftoverOwnedMenus.length} recorded owned menu node(s) after unmount`))
    for (const menu of leftoverOwnedMenus) {
      await attemptCleanup('remove owned teleported menu node', () => menu.remove())
    }
  }
  const unrecordedBodyNodes = Array.from(document.body.querySelectorAll<HTMLElement>('*'))
    .filter((node) =>
      !originalBodyNodes.has(node) &&
      node !== externalSentinel &&
      node !== mountHost &&
      !mountHost.contains(node) &&
      !Array.from(ownedMenuRefs).some((menu) => menu === node || menu.contains(node)),
    )
  if (unrecordedBodyNodes.length > 0) {
    cleanupFailures.push(new Error(`CategoryCenterView left ${unrecordedBodyNodes.length} unrecorded body node(s); they were preserved`))
  }

  if (fixtureApiInstalled && sentinelApiInstalled) {
    await attemptCleanup('restore external electronAPI sentinel descriptor', () => {
      restoreDescriptor('electronAPI', sentinelApiDescriptor)
      if (!sameDescriptor(Object.getOwnPropertyDescriptor(window, 'electronAPI'), sentinelApiDescriptor)) {
        throw new Error('The external electronAPI sentinel descriptor did not round-trip')
      }
    })
  }
  if (sentinelApiInstalled) {
    await attemptCleanup('restore pre-fixture electronAPI descriptor', () => {
      restoreDescriptor('electronAPI', originalApiDescriptor)
      if (!sameDescriptor(Object.getOwnPropertyDescriptor(window, 'electronAPI'), originalApiDescriptor)) {
        throw new Error('The pre-fixture electronAPI descriptor did not round-trip')
      }
    })
  }

  await attemptCleanup('restore locale and app-language storage', () => {
    setLanguage(originalLanguage)
    if (originalSavedLanguage === null) localStorage.removeItem('app-language')
    else localStorage.setItem('app-language', originalSavedLanguage)
    if (originalHtmlLanguage === null) document.documentElement.removeAttribute('lang')
    else document.documentElement.setAttribute('lang', originalHtmlLanguage)
    if (getCurrentLanguage() !== originalLanguage) throw new Error('The locale did not round-trip')
    if (localStorage.getItem('app-language') !== originalSavedLanguage) throw new Error('The app-language value did not round-trip')
    if (document.documentElement.getAttribute('lang') !== originalHtmlLanguage) throw new Error('The document lang attribute did not round-trip')
  })

  await attemptCleanup('remove owned mount host', () => mountHost.remove())
  if (!externalSentinel.isConnected || externalSentinel.textContent !== `external sentinel ${fixtureNumber}`) {
    cleanupFailures.push(new Error('The external DOM sentinel was changed or removed during the fixture'))
  }
  await attemptCleanup('remove owned external sentinel', () => externalSentinel.remove())
  for (const child of originalBodyChildren) {
    if (child.parentElement !== document.body) {
      cleanupFailures.push(new Error('A pre-existing document.body child was removed or moved during the fixture'))
      break
    }
  }
  await runCleanupPhase('final')

  if (primaryFailed) {
    if (cleanupFailures.length > 0) {
      throw new FixtureCleanupError(
        'Category center contract failed and fixture cleanup reported additional errors',
        [primaryError, ...cleanupFailures],
      )
    }
    throw primaryError
  }
  if (cleanupFailures.length > 0) {
    throw new FixtureCleanupError('Category center fixture cleanup failed', cleanupFailures)
  }
}

let fixtureSequence = 0

function cardByName(wrapper: VueWrapper, name: string) {
  const card = wrapper.findAll('.category-card').find((candidate) => candidate.find('.category-card-name').text() === name)
  if (!card) throw new Error(`Could not find the category card named ${name}`)
  return card
}

function treeRowById(wrapper: VueWrapper, categoryId: string) {
  const row = wrapper.find(`[data-testid="category-tree-row"][data-category-id="${categoryId}"]`)
  if (!row.exists()) throw new Error(`Could not find the custom category tree row ${categoryId}`)
  return row
}

function categoryNames(wrapper: VueWrapper): string[] {
  return wrapper.findAll('.category-card-name').map((name) => name.text())
}

function expectNoCategoryWrites(api: ReturnType<typeof createApiFixture>['api']): void {
  expect(api.categoryCreate).not.toHaveBeenCalled()
  expect(api.categoryUpdate).not.toHaveBeenCalled()
  expect(api.categoryReorder).not.toHaveBeenCalled()
  expect(api.categoryResetSystem).not.toHaveBeenCalled()
  expect(api.categoryDelete).not.toHaveBeenCalled()
  expect(api.categoryMembersAdd).not.toHaveBeenCalled()
  expect(api.categoryMembersRemove).not.toHaveBeenCalled()
  expect(api.categoryMembersApply).not.toHaveBeenCalled()
}

describe('CategoryCenterView compact layout public contract', () => {
  it('keeps one page title, the four category-management scopes, one create entry, and the custom tree in main', async () => {
    await withCategoryCenter({}, async ({ wrapper }) => {
      expect(wrapper.findAll('h1')).toHaveLength(1)
      expect(wrapper.findAll('[role="group"]')).toHaveLength(1)
      expect(wrapper.findAll('[role="toolbar"]')).toHaveLength(1)
      expect(wrapper.findAll('button[data-testid^="category-scope-"]')
        .map((button) => button.attributes('data-testid')))
        .toEqual([
          'category-scope-all',
          'category-scope-system',
          'category-scope-custom',
          'category-scope-hidden',
        ])
      expect(wrapper.findAll('[data-testid="category-scope"]')).toHaveLength(1)
      expect(wrapper.findAll('input[type="text"]')).toHaveLength(1)
      expect(wrapper.findAll('select, input[type="checkbox"]')).toHaveLength(0)
      expect(wrapper.findAll('[data-testid="category-search-input"]')).toHaveLength(1)

      const createLabel = String(i18n.global.t('categories.center.create'))
      const createButtons = wrapper.findAll('button').filter((button) => button.text().trim() === createLabel)
      expect(createButtons).toHaveLength(1)

      const main = wrapper.get('main.adaptive-workspace-shell__main')
      expect(wrapper.find('[data-workspace-panel="right"]').exists()).toBe(false)
      await wrapper.get('.adaptive-workspace-shell__toggle--right').trigger('click')
      await flushPromises()
      const rightPanel = wrapper.get('[data-workspace-panel="right"]')
      const customTree = wrapper.get('[data-testid="category-row-list"]')
      expect(main.element.contains(customTree.element)).toBe(true)
      expect(rightPanel.find('[data-testid="category-row-list"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="category-workspace-right-guide"]').exists()).toBe(true)
    })
  })

  it('filters all, system, custom, and hidden scopes by category kind and isHidden without writes', async () => {
    await withCategoryCenter({}, async ({ wrapper, api }) => {
      expect(categoryNames(wrapper)).toEqual(['Game Hub', 'Alpha', 'Beta'])

      await wrapper.get('[data-testid="category-scope-system"]').trigger('click')
      expect(categoryNames(wrapper)).toEqual(['Game Hub'])

      await wrapper.get('[data-testid="category-scope-custom"]').trigger('click')
      expect(categoryNames(wrapper)).toEqual(['Alpha', 'Needle Leaf', 'Beta'])

      await wrapper.get('[data-testid="category-scope-hidden"]').trigger('click')
      expect(categoryNames(wrapper)).toEqual(['Hidden system', 'Hidden custom'])
      expect(wrapper.findAll('.category-card-hidden')).toHaveLength(2)

      await wrapper.get('[data-testid="category-scope-all"]').trigger('click')
      expect(categoryNames(wrapper)).toEqual(['Game Hub', 'Alpha', 'Beta'])
      expectNoCategoryWrites(api)
      expect(api.categoryList).toHaveBeenCalledTimes(1)
    })
  })

  it('intersects search with the selected scope and restores the expanded tree order after clearing', async () => {
    await withCategoryCenter({}, async ({ wrapper, api }) => {
      await treeRowById(wrapper, CUSTOM_ALPHA).get('[data-testid="category-tree-toggle"]').trigger('click')
      expect(wrapper.findAll('[data-testid="category-tree-row"]')
        .map((row) => row.attributes('data-category-id')))
        .toEqual([CUSTOM_ALPHA, CUSTOM_CHILD, CUSTOM_BETA])

      await wrapper.get('[data-testid="category-scope-system"]').trigger('click')
      const search = wrapper.get('[data-testid="category-search-input"]')
      await search.setValue('Needle')
      expect(wrapper.find('[data-testid="category-search-no-result"]').exists()).toBe(true)
      expect(categoryNames(wrapper)).toEqual([])

      await search.setValue('Game')
      expect(categoryNames(wrapper)).toEqual(['Game Hub'])
      await wrapper.get('[data-testid="category-search-clear"]').trigger('click')
      expect(categoryNames(wrapper)).toEqual(['Game Hub'])

      await wrapper.get('[data-testid="category-scope-all"]').trigger('click')
      await wrapper.get('[data-testid="category-search-input"]').setValue('Needle')
      expect(categoryNames(wrapper)).toEqual(['Needle Leaf'])
      await wrapper.get('[data-testid="category-search-clear"]').trigger('click')

      expect(wrapper.findAll('[data-testid="category-tree-row"]')
        .map((row) => row.attributes('data-category-id')))
        .toEqual([CUSTOM_ALPHA, CUSTOM_CHILD, CUSTOM_BETA])
      expect(treeRowById(wrapper, CUSTOM_ALPHA).find('[data-testid="category-tree-toggle"]').attributes('aria-expanded')).toBe('true')
      expectNoCategoryWrites(api)
      expect(api.categoryList).toHaveBeenCalledTimes(1)
    })
  })

  it('retains long category text and distinguishes a real zero count from an unknown count in the DOM', async () => {
    const longName = 'A long category name that must remain available to assistive technology'
    const longDescription = 'A long description that remains available in the rendered DOM and the category description title.'
    const categories = [
      categoryRecord('system', 'games', longName, 1, { description: longDescription }),
      categoryRecord('system', 'videos', 'Unknown count category', 2),
    ]

    await withCategoryCenter({ categories, counts: { games: 0 } }, async ({ wrapper }) => {
      const longCard = cardByName(wrapper, longName)
      const name = longCard.get('.category-card-name')
      const description = longCard.get('.category-card-desc')
      const zeroCount = longCard.get('.category-card-count')
      const selection = longCard.get('[data-testid="category-select-action"]')
      expect(selection.element.tagName).toBe('BUTTON')
      expect(selection.attributes('type')).toBe('button')
      expect(selection.attributes('aria-label')).toBe(longName)
      expect(name.text()).toBe(longName)
      expect(name.attributes('title')).toBe(longName)
      expect(description.text()).toBe(longDescription)
      expect(description.attributes('title')).toBe(longDescription)
      expect(zeroCount.attributes('data-count-unknown')).toBe('false')
      expect(zeroCount.text()).toContain(String(i18n.global.t('categories.card.countLabel', { count: 0 })))

      const unknownCard = cardByName(wrapper, 'Unknown count category')
      const unknownCount = unknownCard.get('.category-card-count')
      expect(unknownCount.attributes('data-count-unknown')).toBe('true')
      expect(unknownCount.text()).toBe(String(i18n.global.t('categories.center.countUnknown')))
      expect(unknownCount.text()).not.toBe(String(i18n.global.t('categories.card.countLabel', { count: 0 })))
    })
  })

  it.each(['Enter', ' '])('selects context by card click and native %j activation, then enters once without reselecting', async (key) => {
    await withCategoryCenter({ includeRepresentative: true }, async ({ wrapper, router, api, registerCleanup }) => {
      await cardByName(wrapper, 'Game Hub').trigger('click')
      await flushPromises()
      expect(String(router.currentRoute.value.name)).toBe('category-center')
      expect(wrapper.get('[data-testid="category-context-summary"]').text()).toContain('Game Hub')

      await treeRowById(wrapper, CUSTOM_ALPHA).trigger('click')
      await flushPromises()
      expect(wrapper.get('[data-testid="category-context-summary"]').text()).toContain('Alpha')
      const selection = cardByName(wrapper, 'Game Hub').get<HTMLButtonElement>('[data-testid="category-select-action"]')
      selection.element.focus()
      expect(document.activeElement).toBe(selection.element)
      await selection.trigger('keydown', { key })
      await selection.trigger('keyup', { key })
      // happy-dom cannot synthesize a trusted native keyboard click. Verify no
      // custom key handler selects, then exercise the browser's one activation.
      expect(wrapper.get('[data-testid="category-context-summary"]').text()).toContain('Alpha')
      selection.element.click()
      await flushPromises()
      expect(wrapper.get('[data-testid="category-context-summary"]').text()).toContain('Game Hub')
      expect(String(router.currentRoute.value.name)).toBe('category-center')
      expect(selection.attributes('aria-pressed')).toBe('true')

      await treeRowById(wrapper, CUSTOM_ALPHA).trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(String(router.currentRoute.value.name)).toBe('category-center')
      expect(wrapper.get('[data-testid="category-context-summary"]').text()).toContain('Alpha')
      const representative = wrapper.get('[data-testid="context-rep-item-games:synthetic-category-center-item"]')
      await representative.trigger('click')
      await flushPromises()
      expect(representative.attributes('aria-pressed')).toBe('true')
      const hydrateCallsBeforeEnter = api.categoryMembersHydrate.mock.calls.length

      const navigations: string[] = []
      const stopAfterEach = router.afterEach((to) => navigations.push(String(to.name)))
      registerCleanup('remove memory-router afterEach observer', stopAfterEach)

      await treeRowById(wrapper, CUSTOM_ALPHA).get('[data-testid="category-enter-action"]').trigger('click')
      await flushPromises()
      expect(navigations).toEqual(['category-detail'])
      expect(router.currentRoute.value.name).toBe('category-detail')
      expect(router.currentRoute.value.params.categoryId).toBe(CUSTOM_ALPHA)
      // CategoryCenterView is mounted directly, so no detail page or redirect is inferred here.
      expect(wrapper.get('[data-testid="category-context-summary"]').text()).toContain('Alpha')
      expect(representative.attributes('aria-pressed')).toBe('true')
      expect(api.categoryMembersHydrate).toHaveBeenCalledTimes(hydrateCallsBeforeEnter)
      expectNoCategoryWrites(api)
    })
  })

  it('preserves real menu permissions and Escape closure through the Teleport without selecting or navigating', async () => {
    await withCategoryCenter({}, async ({ wrapper, router, api, findOwnedMenu, recordOwnedMenu }) => {
      await cardByName(wrapper, 'Game Hub').get('[data-testid="category-more-trigger"]').trigger('click')
      await flushPromises()
      const systemMenu = findOwnedMenu()
      expect(systemMenu).not.toBeNull()
      if (!systemMenu) throw new Error('The system menu did not render after its trigger was clicked')
      recordOwnedMenu(systemMenu)
      expect(systemMenu?.parentElement).toBe(document.body)
      expect(wrapper.element.contains(systemMenu)).toBe(false)
      expect(systemMenu?.getAttribute('role')).toBe('menu')
      const systemActions = Array.from(systemMenu?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
        .map((item) => item.dataset.actionId)
      expect(systemActions).toContain('reset')
      expect(systemActions).not.toContain('delete')
      systemMenu?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      await flushPromises()
      expect(findOwnedMenu()).toBeNull()

      await treeRowById(wrapper, CUSTOM_ALPHA).get('[data-testid="category-more-trigger"]').trigger('click')
      await flushPromises()
      const customMenu = findOwnedMenu()
      expect(customMenu).not.toBeNull()
      if (!customMenu) throw new Error('The custom menu did not render after its trigger was clicked')
      recordOwnedMenu(customMenu)
      const customActions = Array.from(customMenu?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
        .map((item) => item.dataset.actionId)
      expect(customActions).toContain('delete')
      expect(customActions).not.toContain('reset')
      customMenu?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      await flushPromises()
      expect(findOwnedMenu()).toBeNull()

      expect(String(router.currentRoute.value.name)).toBe('category-center')
      expect(wrapper.find('[data-testid="category-context-summary"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="category-workspace-right-guide"]').exists()).toBe(false)
      expect(wrapper.find('[data-workspace-panel="right"]').exists()).toBe(false)
      expect(api.categoryMembersHydrate).not.toHaveBeenCalled()
      expect(api.categoryTagFacets).not.toHaveBeenCalled()
      expectNoCategoryWrites(api)
    })
  })

  it('opens the real create dialog and cancel performs no category mutation or file write', async () => {
    await withCategoryCenter({}, async ({ wrapper, router, api }) => {
      const createLabel = String(i18n.global.t('categories.center.create'))
      const createButton = wrapper.findAll('button').find((button) => button.text().trim() === createLabel)
      if (!createButton) throw new Error('Could not find the page create-category entry')
      await createButton.trigger('click')

      expect(wrapper.findComponent(CategoryEditDialog).exists()).toBe(true)
      const dialog = wrapper.get('[role="dialog"]')
      expect(dialog.text()).toContain(String(i18n.global.t('categories.edit.createTitle')))
      const cancelLabel = String(i18n.global.t('categories.edit.cancel'))
      const cancelButton = dialog.findAll('button').find((button) => button.text().trim() === cancelLabel)
      if (!cancelButton) throw new Error('Could not find the create dialog cancel button')
      await cancelButton.trigger('click')
      await flushPromises()

      expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
      expect(String(router.currentRoute.value.name)).toBe('category-center')
      expectNoCategoryWrites(api)
      expect(api.writeJsonFile).not.toHaveBeenCalled()
      expect(api.writeFile).not.toHaveBeenCalled()
    })
  })

  it('unsubscribes on unmount and ignores a saved synthetic broadcast afterward', async () => {
    await withCategoryCenter({}, async ({ api, activeListeners, registeredListeners, unsubscribe, unmount, registerCleanup }) => {
      expect(api.onCategoriesChanged).toHaveBeenCalledTimes(1)
      expect(activeListeners.size).toBe(1)
      const savedListener = registeredListeners[0]
      if (!savedListener) throw new Error('The synthetic broadcast listener was not registered')
      const initialListCalls = api.categoryList.mock.calls.length

      await unmount()
      expect(activeListeners.size).toBe(0)
      expect(unsubscribe).toHaveBeenCalledTimes(1)

      const originalTimerModeWasFake = vi.isFakeTimers()
      registerCleanup('restore the original Vitest timer mode', () => {
        if (originalTimerModeWasFake) vi.useFakeTimers()
        else vi.useRealTimers()
        if (vi.isFakeTimers() !== originalTimerModeWasFake) {
          throw new Error('The original Vitest timer mode was not restored')
        }
      }, 'final')
      vi.useFakeTimers()
      savedListener({ changeType: 'update', categoryId: CUSTOM_ALPHA })
      // Advance the current useCategories broadcast debounce window without wall-clock sleep.
      await vi.advanceTimersByTimeAsync(300)
      expect(api.categoryList).toHaveBeenCalledTimes(initialListCalls)
    })
  })
})
