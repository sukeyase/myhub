import { afterAll, afterEach, beforeAll, describe, expect, it, vi, type Mock } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { __resetWorkspacePanelSessionForTest } from '../composables/useWorkspacePanels'
import i18n from '../locales'
import saveManager from '../utils/SaveManager'
import type {
  ResourceLibraryPageConfigSource,
  ResourceLibraryPageDataApi,
  ResourceLibraryPageDataResult,
} from '../composables/useResourceLibraryAggregate'

interface ApiMock extends ResourceLibraryPageDataApi {
  sqliteGetPageData: Mock<ResourceLibraryPageDataApi['sqliteGetPageData']>
}

interface PageConfigFixture {
  id: string
  name?: unknown
  resourceTypes: readonly string[]
}

interface ElectronConfigFixture {
  id: string
  name: string
  icon: string
  resourceTypes: readonly string[]
}

const previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
const previousLocale = i18n.global.locale.value
let mountedWrapper: VueWrapper | null = null

function makeApi(): ApiMock {
  return {
    sqliteGetPageData: vi.fn<ResourceLibraryPageDataApi['sqliteGetPageData']>(async () => ({ ok: true, data: [] })),
  }
}

function makePageConfigSource(configs: readonly PageConfigFixture[]): ResourceLibraryPageConfigSource {
  return { getPageConfigs: () => configs.map((config) => ({ ...config })) }
}

function pageConfig(id: string, name: unknown, resourceTypes: readonly string[]): PageConfigFixture {
  return { id, name, resourceTypes }
}

function ok(items: unknown[]): ResourceLibraryPageDataResult {
  return { ok: true, data: items }
}

function createTestRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: { template: '<div />' } }],
  })
}

function installWorkspaceLayoutMocks(): void {
  __resetWorkspacePanelSessionForTest()
  vi.spyOn(saveManager, 'getWorkspaceLayout').mockResolvedValue(null)
  vi.spyOn(saveManager, 'saveWorkspaceLayout').mockResolvedValue(true)
}

async function selectAggregateCard(wrapper: VueWrapper, resourceId: string): Promise<void> {
  const card = wrapper.find(`[data-resource-id="${resourceId}"]`)
  if (!card.exists()) throw new Error(`资源库聚合卡片未挂载：${resourceId}`)
  await card.trigger('click')
  await flushPromises()
}

function mountScope(
  component: typeof import('../components/resource-library/ResourceLibraryAggregateScope.vue').default,
  api: ApiMock,
  pageConfigSource: ResourceLibraryPageConfigSource,
): VueWrapper {
  installWorkspaceLayoutMocks()
  mountedWrapper = mount(component, {
    props: { api, pageConfigSource },
    global: { plugins: [i18n, createTestRouter()] },
  })
  return mountedWrapper
}

beforeAll(async () => {
  i18n.global.locale.value = 'zh-CN'
  const globalConfigs: ElectronConfigFixture[] = [
    { id: 'games', name: '全局游戏配置名', icon: 'game', resourceTypes: ['Game'] },
    { id: 'novels', name: '全局小说配置名', icon: 'novel', resourceTypes: ['Novel'] },
  ]
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value: {
      readJsonFile: vi.fn(async (path: string) => {
        if (path === 'configs/pages/pageOrder.json') {
          return {
            success: true,
            data: [
              { fileName: 'globalGames.json', order: 1, isDefault: true },
              { fileName: 'globalNovels.json', order: 2, isDefault: true },
            ],
          }
        }
        const filename = path.split('/').pop()
        const config = filename === 'globalGames.json'
          ? globalConfigs[0]
          : filename === 'globalNovels.json'
            ? globalConfigs[1]
            : undefined
        return config === undefined
          ? { success: false, error: 'fixture config missing' }
          : { success: true, data: config }
      }),
    },
  })
  await import('../components/resource-library/ResourceLibraryAggregateScope.vue')
  await flushPromises()
})

afterEach(async () => {
  const wrapper = mountedWrapper
  mountedWrapper = null
  try {
    wrapper?.unmount()
  } finally {
    try {
      await flushPromises()
    } finally {
      try {
        vi.restoreAllMocks()
      } finally {
        __resetWorkspacePanelSessionForTest()
      }
    }
  }
})

afterAll(async () => {
  await flushPromises()
  i18n.global.locale.value = previousLocale
  if (previousElectronApiDescriptor === undefined) {
    Reflect.deleteProperty(window, 'electronAPI')
  } else {
    Object.defineProperty(window, 'electronAPI', previousElectronApiDescriptor)
  }
})

describe('ResourceLibraryAggregateScope 用户可读卡片标签', () => {
  it('挂载真实聚合卡片，使用注入的页面名称与既有类型名且保留资源身份', async () => {
    const { default: ResourceLibraryAggregateScope } = await import('../components/resource-library/ResourceLibraryAggregateScope.vue')
    const unsafePageName = '<img data-label="injected">游戏收藏'
    const source = makePageConfigSource([
      pageConfig('games', unsafePageName, ['Game']),
      pageConfig('novels', '个人阅读区', ['Novel']),
    ])
    const api = makeApi()
    api.sqliteGetPageData.mockImplementation((pageId) => {
      if (pageId === 'games') return Promise.resolve(ok([{ id: 'game-1', name: 'Game One', resourceType: 'game' }]))
      if (pageId === 'novels') return Promise.resolve(ok([{ id: 'novel-1', name: 'Novel One', resourceType: 'novel' }]))
      return Promise.resolve(ok([]))
    })

    const wrapper = mountScope(ResourceLibraryAggregateScope, api, source)
    await flushPromises()

    const cards = wrapper.findAll('[data-resource-id]')
    expect(cards).toHaveLength(2)

    const gameCard = wrapper.find('[data-resource-id="game-1"]')
    if (!gameCard.exists()) throw new Error('游戏聚合卡片未挂载')
    expect(gameCard.attributes('data-resource-type')).toBe('games')
    expect(gameCard.find('.media-title-text').text()).toBe('Game One')
    expect(gameCard.find('[data-testid="aggregate-type-label"]').text()).toBe('游戏')

    const novelCard = wrapper.find('[data-resource-id="novel-1"]')
    if (!novelCard.exists()) throw new Error('小说聚合卡片未挂载')
    expect(novelCard.attributes('data-resource-type')).toBe('novel')
    expect(novelCard.find('.media-title-text').text()).toBe('Novel One')
    expect(novelCard.find('[data-testid="aggregate-type-label"]').text()).toBe('图书')

    await selectAggregateCard(wrapper, 'game-1')
    const gameDetail = wrapper.find('[data-testid="aggregate-detail-item"]')
    expect(gameDetail.find('[data-testid="resource-name"]').text()).toBe('Game One')
    expect(gameDetail.find('[data-testid="resource-type-label"] dd').text()).toBe('游戏')
    expect(gameDetail.find('[data-testid="resource-page-label"] dd').text()).toBe(unsafePageName)
    expect(gameDetail.text()).not.toContain('全局游戏配置名')
    expect(wrapper.find('img[data-label="injected"]').exists()).toBe(false)

    await selectAggregateCard(wrapper, 'novel-1')
    const novelDetail = wrapper.find('[data-testid="aggregate-detail-item"]')
    expect(novelDetail.find('[data-testid="resource-name"]').text()).toBe('Novel One')
    expect(novelDetail.find('[data-testid="resource-type-label"] dd').text()).toBe('图书')
    expect(novelDetail.find('[data-testid="resource-page-label"] dd').text()).toBe('个人阅读区')
    expect(novelDetail.text()).not.toContain('全局小说配置名')
  })

  it('页面名与类型名相同时只显示一份信息', async () => {
    const { default: ResourceLibraryAggregateScope } = await import('../components/resource-library/ResourceLibraryAggregateScope.vue')
    const source = makePageConfigSource([pageConfig('games', '游戏', ['Game'])])
    const api = makeApi()
    api.sqliteGetPageData.mockResolvedValue(ok([{ id: 'game-2', name: 'Another Game', resourceType: 'game' }]))

    const wrapper = mountScope(ResourceLibraryAggregateScope, api, source)
    await flushPromises()

    const card = wrapper.find('[data-resource-id="game-2"]')
    expect(card.find('.media-title-text').text()).toBe('Another Game')
    expect(card.find('[data-testid="aggregate-type-label"]').text()).toBe('游戏')

    await selectAggregateCard(wrapper, 'game-2')
    const detail = wrapper.find('[data-testid="aggregate-detail-item"]')
    expect(detail.find('[data-testid="resource-name"]').text()).toBe('Another Game')
    expect(detail.find('[data-testid="resource-type-label"] dd').text()).toBe('游戏')
    expect(detail.findAll('[data-testid="resource-type-label"]')).toHaveLength(1)
    expect(detail.find('[data-testid="resource-page-label"]').exists()).toBe(false)
  })

  it.each([
    { pageName: undefined, resourceId: 'novel-missing-name' },
    { pageName: 'novels', resourceId: 'novel-internal-name' },
  ])('缺少或使用内部标识的页面名称时只显示可信类型名 (%s)', async ({ pageName, resourceId }) => {
    const { default: ResourceLibraryAggregateScope } = await import('../components/resource-library/ResourceLibraryAggregateScope.vue')
    const source = makePageConfigSource([pageConfig('novels', pageName, ['Novel'])])
    const api = makeApi()
    api.sqliteGetPageData.mockResolvedValue(ok([{ id: resourceId, name: 'Third Novel', resourceType: 'novel' }]))

    const wrapper = mountScope(ResourceLibraryAggregateScope, api, source)
    await flushPromises()

    const card = wrapper.find(`[data-resource-id="${resourceId}"]`)
    expect(card.find('.media-title-text').text()).toBe('Third Novel')
    expect(card.find('[data-testid="aggregate-type-label"]').text()).toBe('图书')
    expect(card.attributes('data-resource-id')).toBe(resourceId)
    expect(card.attributes('data-resource-type')).toBe('novel')

    await selectAggregateCard(wrapper, resourceId)
    const detail = wrapper.find('[data-testid="aggregate-detail-item"]')
    expect(detail.find('[data-testid="resource-name"]').text()).toBe('Third Novel')
    expect(detail.find('[data-testid="resource-type-label"] dd').text()).toBe('图书')
    expect(detail.find('[data-testid="resource-page-label"]').exists()).toBe(false)
    if (typeof pageName === 'string') expect(detail.text()).not.toContain(pageName)
    expect(detail.text()).not.toContain('游戏')
  })
})
