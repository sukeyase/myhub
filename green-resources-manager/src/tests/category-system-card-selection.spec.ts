import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import CategoryCenterView from '../pages/CategoryCenterView.vue'
import i18n, { getCurrentLanguage, setLanguage } from '../locales'
import { buildCategoryLocation } from '../utils/categoryRoute'
import type {
  CategoryRecord,
  CategoryTagFacetsResult,
  CategoryMembersHydrateResult,
} from '../types/category'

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
>
type CategoriesChangedListener = Parameters<ElectronApi['onCategoriesChanged']>[0]
type FixtureApi = ReturnType<typeof createApiFixture>['api']

const CATEGORY_A_ID = 'games'
const CATEGORY_B_ID = 'videos'
const CATEGORY_A_NAME = 'Aster Games'
const CATEGORY_B_NAME = 'Birch Videos'
const CARD_SELECTED_CLASS = 'category-card--selected'

function systemCategory(id: typeof CATEGORY_A_ID | typeof CATEGORY_B_ID, displayName: string, sortOrder: number): CategoryRecord {
  return {
    id,
    kind: 'system',
    displayName,
    icon: id,
    color: '',
    description: '',
    allowedResourceTypes: [id],
    parentId: null,
    sortOrder,
    isHidden: false,
    version: 1,
    createdAt: '2026-10-07T00:00:00.000Z',
    updatedAt: '2026-10-07T00:00:00.000Z',
  }
}

function createApiFixture() {
  const categories = [
    systemCategory(CATEGORY_A_ID, CATEGORY_A_NAME, 1),
    systemCategory(CATEGORY_B_ID, CATEGORY_B_NAME, 2),
  ]
  const activeSubscriptions = new Set<CategoriesChangedListener>()
  const api = {
    categoryList: vi.fn<ElectronApi['categoryList']>(async () => ({
      ok: true,
      data: { categories },
    })),
    categoryResourceCounts: vi.fn<ElectronApi['categoryResourceCounts']>(async () => ({
      ok: true,
      data: { counts: { [CATEGORY_A_ID]: 4, [CATEGORY_B_ID]: 7 } },
    })),
    categoryCreate: vi.fn<ElectronApi['categoryCreate']>(async () => ({
      ok: true,
      data: { category: categories[0]! },
    })),
    categoryUpdate: vi.fn<ElectronApi['categoryUpdate']>(async () => ({
      ok: true,
      data: { category: categories[0]! },
    })),
    categoryReorder: vi.fn<ElectronApi['categoryReorder']>(async () => ({
      ok: true,
      data: { categories },
    })),
    categoryResetSystem: vi.fn<ElectronApi['categoryResetSystem']>(async () => ({
      ok: true,
      data: { category: categories[0]! },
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
      ok: false,
      code: 'DATABASE_ERROR',
    })),
    categoryMembersHydrate: vi.fn<ElectronApi['categoryMembersHydrate']>(async (input: Parameters<ElectronApi['categoryMembersHydrate']>[0]) => ({
      ok: true,
      data: {
        items: [],
        total: 0,
        nextCursor: null,
        skippedOrphans: 0,
        limit: input.limit ?? 200,
      } satisfies CategoryMembersHydrateResult,
    })),
    categoryTagFacets: vi.fn<ElectronApi['categoryTagFacets']>(async (input: Parameters<ElectronApi['categoryTagFacets']>[0]) => ({
      ok: true,
      data: { categoryId: input.categoryId, facets: [] } satisfies CategoryTagFacetsResult,
    })),
    onCategoriesChanged: vi.fn<ElectronApi['onCategoriesChanged']>((listener: CategoriesChangedListener) => {
      activeSubscriptions.add(listener)
      return () => {
        activeSubscriptions.delete(listener)
      }
    }),
  } satisfies CategoryCenterApi

  return { api, activeSubscriptions }
}

function makeRouter(history: ReturnType<typeof createMemoryHistory>): Router {
  const routeStub = { template: '<div />' }
  return createRouter({
    history,
    routes: [
      { path: '/category-center', name: 'category-center', component: routeStub },
      { path: '/category/:categoryId', name: 'category-detail', component: routeStub, props: true },
      { path: '/games', name: 'games', component: routeStub },
      { path: '/videos', name: 'videos', component: routeStub },
    ],
  })
}

interface CategoryCenterHarness {
  wrapper: VueWrapper
  router: Router
  api: FixtureApi
  navigationPaths: string[]
  expectedPathFor: (categoryId: string) => string
}

interface CleanupFailure {
  label: string
  error: unknown
}

class CategoryCenterFixtureCleanupError extends Error {
  constructor(
    readonly cleanupFailures: readonly CleanupFailure[],
    readonly primaryFailure: unknown,
    readonly hasPrimaryFailure: boolean,
  ) {
    super(hasPrimaryFailure
      ? 'Category center fixture cleanup failed after preserving the primary test failure'
      : 'Category center fixture cleanup failed')
    this.name = 'CategoryCenterFixtureCleanupError'
  }
}

function restoreDescriptor(name: string, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor === undefined) {
    if (!Reflect.deleteProperty(window, name)) throw new Error(`Could not remove owned window.${name} fixture`)
    return
  }
  Object.defineProperty(window, name, descriptor)
}

async function withCategoryCenter(exercise: (harness: CategoryCenterHarness) => Promise<void>): Promise<void> {
  const originalApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (originalApiDescriptor?.configurable === false) {
    throw new Error('Cannot safely replace the non-configurable window.electronAPI descriptor')
  }
  const originalLanguage = getCurrentLanguage()
  const originalStoredLanguage = localStorage.getItem('app-language')
  const originalHtmlLanguage = document.documentElement.getAttribute('lang')
  const fixture = createApiFixture()
  const cleanupFailures: CleanupFailure[] = []
  let apiInstalled = false
  let wrapper: VueWrapper | null = null
  let router: Router | null = null
  let history: ReturnType<typeof createMemoryHistory> | null = null
  let removeNavigationObserver: (() => void) | null = null
  let primaryFailure: unknown
  let hasPrimaryFailure = false

  const attemptCleanup = async (label: string, cleanup: () => void | Promise<void>): Promise<void> => {
    try {
      await cleanup()
    } catch (error) {
      cleanupFailures.push({ label, error })
    }
  }

  try {
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      enumerable: originalApiDescriptor?.enumerable ?? true,
      writable: true,
      value: fixture.api,
    })
    apiInstalled = true

    const ownedHistory = createMemoryHistory()
    history = ownedHistory
    const ownedRouter = makeRouter(ownedHistory)
    router = ownedRouter
    await ownedRouter.push({ name: 'category-center' })
    await ownedRouter.isReady()

    const navigationPaths: string[] = []
    removeNavigationObserver = ownedRouter.afterEach((to) => {
      navigationPaths.push(to.fullPath)
    })
    const ownedWrapper = mount(CategoryCenterView, {
      global: { plugins: [ownedRouter, i18n] },
    })
    wrapper = ownedWrapper
    await flushPromises()

    await exercise({
      wrapper: ownedWrapper,
      router: ownedRouter,
      api: fixture.api,
      navigationPaths,
      expectedPathFor: (categoryId) => ownedRouter.resolve(buildCategoryLocation(categoryId)).fullPath,
    })
  } catch (error) {
    primaryFailure = error
    hasPrimaryFailure = true
  }

  await attemptCleanup('unmount the owned CategoryCenterView and drain its promises', async () => {
    if (wrapper) {
      wrapper.unmount()
      wrapper = null
      await flushPromises()
    }
  })
  await attemptCleanup('verify the owned categories-changed subscription was released', () => {
    expect(fixture.activeSubscriptions.size).toBe(0)
  })
  await attemptCleanup('remove the owned memory-router observer', () => {
    removeNavigationObserver?.()
    removeNavigationObserver = null
  })
  await attemptCleanup('stop and clear the owned memory router', () => {
    if (router) {
      router.listening = false
      router.clearRoutes()
      router = null
    }
  })
  await attemptCleanup('destroy the owned memory history', () => {
    history?.destroy()
    history = null
  })
  if (apiInstalled) {
    await attemptCleanup('restore the exact window.electronAPI property descriptor', () => {
      restoreDescriptor('electronAPI', originalApiDescriptor)
      apiInstalled = false
    })
  }
  await attemptCleanup('restore the owned locale and exact locale storage/document state', () => {
    setLanguage(originalLanguage)
    if (originalStoredLanguage === null) localStorage.removeItem('app-language')
    else localStorage.setItem('app-language', originalStoredLanguage)
    if (originalHtmlLanguage === null) document.documentElement.removeAttribute('lang')
    else document.documentElement.setAttribute('lang', originalHtmlLanguage)
  })

  if (cleanupFailures.length > 0) {
    throw new CategoryCenterFixtureCleanupError(cleanupFailures, primaryFailure, hasPrimaryFailure)
  }
  if (hasPrimaryFailure) throw primaryFailure
}

function systemCard(wrapper: VueWrapper, displayName: string): DOMWrapper<Element> {
  const card = wrapper.findAll('[data-testid="category-system-gallery"] .category-card--system')
    .find((candidate) => candidate.find('.category-card-name').text() === displayName)
  if (!card) throw new Error(`No visible system category card named ${displayName}`)
  return card
}

function rightContextName(wrapper: VueWrapper): string | null {
  const summary = wrapper.find('[data-testid="category-context-summary"]')
  return summary.exists() ? summary.find('.category-context-summary__name').text() : null
}

function expectOwnerProjection(wrapper: VueWrapper, ownerName: string, otherName: string): void {
  const owner = systemCard(wrapper, ownerName)
  const other = systemCard(wrapper, otherName)
  const selectedCards = wrapper.findAll(`.category-card--system.${CARD_SELECTED_CLASS}`)

  expect(selectedCards).toHaveLength(1)
  expect(selectedCards[0]?.find('.category-card-name').text()).toBe(ownerName)
  expect(owner.classes()).toContain(CARD_SELECTED_CLASS)
  expect(owner.get('[data-testid="category-select-action"]').attributes('aria-pressed')).toBe('true')
  expect(other.classes()).not.toContain(CARD_SELECTED_CLASS)
  expect(other.get('[data-testid="category-select-action"]').attributes('aria-pressed')).toBe('false')
}

function expectNoCategoryWrites(api: FixtureApi): void {
  expect([
    api.categoryCreate.mock.calls.length,
    api.categoryUpdate.mock.calls.length,
    api.categoryReorder.mock.calls.length,
    api.categoryResetSystem.mock.calls.length,
    api.categoryDelete.mock.calls.length,
    api.categoryMembersAdd.mock.calls.length,
    api.categoryMembersRemove.mock.calls.length,
    api.categoryMembersApply.mock.calls.length,
  ]).toEqual([0, 0, 0, 0, 0, 0, 0, 0])
}

describe('CategoryCenterView system-card selection projection', () => {
  it('keeps the clicked system card selected from the same owner shown in the right rail', async () => {
    await withCategoryCenter(async ({ wrapper, router, api, navigationPaths }) => {
      expect(wrapper.find('[data-testid="category-workspace-right-guide"]').exists()).toBe(false)
      expect(wrapper.findAll(`.category-card--system.${CARD_SELECTED_CLASS}`)).toHaveLength(0)

      await systemCard(wrapper, CATEGORY_A_NAME).trigger('click')
      await flushPromises()

      expect(rightContextName(wrapper)).toBe(CATEGORY_A_NAME)
      expect(navigationPaths).toEqual([])
      expect(router.currentRoute.value.fullPath).toBe('/category-center')
      expectNoCategoryWrites(api)
      expectOwnerProjection(wrapper, CATEGORY_A_NAME, CATEGORY_B_NAME)
    })
  })

  it('moves the single selected-card projection from system category A to B', async () => {
    await withCategoryCenter(async ({ wrapper, router, api, navigationPaths }) => {
      await systemCard(wrapper, CATEGORY_A_NAME).trigger('click')
      await systemCard(wrapper, CATEGORY_B_NAME).trigger('click')
      await flushPromises()

      expect(rightContextName(wrapper)).toBe(CATEGORY_B_NAME)
      expect(navigationPaths).toEqual([])
      expect(router.currentRoute.value.fullPath).toBe('/category-center')
      expectNoCategoryWrites(api)
      expectOwnerProjection(wrapper, CATEGORY_B_NAME, CATEGORY_A_NAME)
    })
  })

  it('restores the selected-card projection after scope and name search hide its card', async () => {
    await withCategoryCenter(async ({ wrapper, router, api, navigationPaths }) => {
      await systemCard(wrapper, CATEGORY_A_NAME).trigger('click')
      await flushPromises()
      expect(rightContextName(wrapper)).toBe(CATEGORY_A_NAME)

      await wrapper.get('[data-testid="category-scope-custom"]').trigger('click')
      await flushPromises()
      expect(wrapper.find('[data-testid="category-system-gallery"]').exists()).toBe(false)
      expect(rightContextName(wrapper)).toBe(CATEGORY_A_NAME)

      await wrapper.get('[data-testid="category-scope-all"]').trigger('click')
      await flushPromises()
      expect(systemCard(wrapper, CATEGORY_A_NAME).exists()).toBe(true)
      expect(rightContextName(wrapper)).toBe(CATEGORY_A_NAME)

      await wrapper.get('[data-testid="category-search-input"]').setValue(CATEGORY_B_NAME)
      await flushPromises()
      expect(systemCard(wrapper, CATEGORY_B_NAME).exists()).toBe(true)
      expect(rightContextName(wrapper)).toBe(CATEGORY_A_NAME)

      await wrapper.get('[data-testid="category-search-clear"]').trigger('click')
      await flushPromises()
      expect(systemCard(wrapper, CATEGORY_A_NAME).exists()).toBe(true)
      expect(rightContextName(wrapper)).toBe(CATEGORY_A_NAME)
      expect(navigationPaths).toEqual([])
      expect(router.currentRoute.value.fullPath).toBe('/category-center')
      expectNoCategoryWrites(api)
      expectOwnerProjection(wrapper, CATEGORY_A_NAME, CATEGORY_B_NAME)
    })
  })

  it('keeps explicit enter separate from selection and navigates once to the built category location', async () => {
    await withCategoryCenter(async ({ wrapper, router, api, navigationPaths, expectedPathFor }) => {
      expect(wrapper.find('[data-testid="category-workspace-right-guide"]').exists()).toBe(false)
      const expectedPath = expectedPathFor(CATEGORY_A_ID)

      await systemCard(wrapper, CATEGORY_A_NAME).get('[data-testid="category-enter-action"]').trigger('click')
      await flushPromises()

      expect(navigationPaths).toEqual([expectedPath])
      expect(router.currentRoute.value.fullPath).toBe(expectedPath)
      expect(rightContextName(wrapper)).toBe(null)
      expect(wrapper.find('[data-testid="category-workspace-right-guide"]').exists()).toBe(false)
      expect(api.categoryMembersHydrate).not.toHaveBeenCalled()
      expect(api.categoryTagFacets).not.toHaveBeenCalled()
      expectNoCategoryWrites(api)

      await router.push({ name: 'category-center' })
      await flushPromises()
      navigationPaths.length = 0

      await systemCard(wrapper, CATEGORY_B_NAME).trigger('click')
      await flushPromises()
      expect(rightContextName(wrapper)).toBe(CATEGORY_B_NAME)
      expect(navigationPaths).toEqual([])

      await systemCard(wrapper, CATEGORY_A_NAME).get('[data-testid="category-enter-action"]').trigger('click')
      await flushPromises()

      expect(navigationPaths).toEqual([expectedPath])
      expect(router.currentRoute.value.fullPath).toBe(expectedPath)
      expect(rightContextName(wrapper)).toBe(CATEGORY_B_NAME)
      expectNoCategoryWrites(api)
    })
  })
})
