import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import {
  useResourceLibraryAggregate,
  type ResourceLibraryAggregateController,
  type ResourceLibraryPageDataApi,
  type ResourceLibraryPageDataResult,
  type ResourceLibraryTrustedPage,
} from '../composables/useResourceLibraryAggregate'

interface ApiMock extends ResourceLibraryPageDataApi {
  sqliteGetPageData: Mock<ResourceLibraryPageDataApi['sqliteGetPageData']>
}

interface Harness {
  api: ApiMock
  controller: ResourceLibraryAggregateController
}

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
}

const controllers: ResourceLibraryAggregateController[] = []

afterEach(() => {
  for (const controller of controllers.splice(0)) controller.dispose()
})

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {}
  let reject: (reason: unknown) => void = () => {}
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

async function drain(pending: Promise<unknown>): Promise<void> {
  await pending.then(() => undefined, () => undefined)
}

function trustedPage(
  pageId: string,
  resourceType: string,
  resourceTypes: readonly string[],
): ResourceLibraryTrustedPage {
  return { pageId, resourceType, resourceTypes: [...resourceTypes] }
}

function row(id: string, name: string, resourceType: string, tags?: unknown): Record<string, unknown> {
  const result: Record<string, unknown> = { id, name, resourceType }
  if (tags !== undefined) result.tags = tags
  return result
}

function ok(data: unknown[]): ResourceLibraryPageDataResult {
  return { ok: true, data }
}

function setup(
  pages: readonly ResourceLibraryTrustedPage[],
  pageSize?: number,
): Harness {
  const api: ApiMock = {
    sqliteGetPageData: vi.fn<ResourceLibraryPageDataApi['sqliteGetPageData']>(
      async () => ({ ok: true, data: [] }),
    ),
  }
  const controller = useResourceLibraryAggregate({
    api,
    isElectronEnvironment: true,
    trustedPages: pages,
    ...(pageSize === undefined ? {} : { pageSize }),
  })
  controllers.push(controller)
  return { api, controller }
}

describe('useResourceLibraryAggregate 本地大类与 Tag facet', () => {
  it('searches names across the complete library before pagination and combines with type/tag filters', async () => {
    const { api, controller } = setup([
      trustedPage('games', 'games', ['Game']),
      trustedPage('images', 'manga', ['Manga']),
    ], 1)
    api.sqliteGetPageData.mockImplementation(async (pageId) => pageId === 'games'
      ? ok([row('g1', 'Alpha', 'game', ['Keep']), row('g2', 'Zelda', 'game', ['Keep']), row('g3', 'ZELDA sequel', 'game', ['Other'])])
      : ok([row('m1', 'Zelda manga', 'manga', ['Keep'])]))
    await controller.load()
    controller.setPage(4)
    controller.setSearchQuery('  zElDa  ')
    expect(controller.page.value).toBe(1)
    expect(controller.totalCount.value).toBe(3)
    expect(controller.paginatedItems.value).toHaveLength(1)
    expect(controller.loadedCount.value).toBe(4)
    expect(controller.typeFacets.value.map((facet) => facet.count)).toEqual([3, 1])
    controller.setTypeFilter('games')
    controller.setTagFilters(['Keep'])
    expect(controller.items.value.map((item) => item.resourceId)).toEqual(['g2'])
    controller.setSearchQuery('no match')
    expect(controller.totalCount.value).toBe(0)
    expect(controller.tagFacets.value).toHaveLength(2)
    controller.setSearchQuery('')
    expect(controller.items.value.map((item) => item.resourceId)).toEqual(['g1', 'g2'])
    controller.setSearchQuery('Zelda')
    controller.clearFilters()
    expect(controller.searchQuery.value).toBe('')
    expect(controller.totalCount.value).toBe(4)
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(2)
  })

  it('preserves a query during loading and ignores search changes after disposal', async () => {
    const { api, controller } = setup([trustedPage('games', 'games', ['Game'])])
    const pending = deferred<ResourceLibraryPageDataResult>()
    api.sqliteGetPageData.mockReturnValue(pending.promise)
    const load = controller.load()
    controller.setSearchQuery('星')
    pending.resolve(ok([row('g1', '星の物語', 'game'), row('g2', 'Other', 'game')]))
    await load
    expect(controller.items.value.map((item) => item.resourceId)).toEqual(['g1'])
    controller.setSearchQuery('   ')
    expect(controller.totalCount.value).toBe(2)
    controller.dispose()
    controller.setSearchQuery('ignored')
    expect(controller.searchQuery.value).toBe('   ')
  })

  it('默认无筛选保留完整排序/分页结果，并按不同 canonical 类型分别计数同 ID 资源', async () => {
    const { api, controller } = setup([
      trustedPage('games', 'games', ['Game']),
      trustedPage('images', 'manga', ['Manga']),
    ], 2)
    api.sqliteGetPageData.mockImplementation(async (pageId) => pageId === 'games'
      ? ok([row('shared', 'A Game', 'game'), row('g2', 'B Game', 'game')])
      : ok([row('shared', 'C Manga', 'manga')]))

    await controller.load()

    expect(controller.status.value).toBe('ready')
    expect(controller.selectedType.value).toBeNull()
    expect(controller.selectedTags.value).toEqual([])
    expect(controller.allItems.value.map((item) => item.resourceType + ':' + item.resourceId)).toEqual([
      'games:shared',
      'games:g2',
      'manga:shared',
    ])
    expect(controller.items.value).toEqual(controller.allItems.value)
    expect(controller.totalCount.value).toBe(3)
    expect(controller.loadedCount.value).toBe(3)
    expect(controller.paginatedItems.value.map((item) => item.resourceId)).toEqual(['shared', 'g2'])
    expect(controller.typeFacets.value).toEqual([
      { resourceType: 'games', count: 2 },
      { resourceType: 'manga', count: 1 },
    ])
  })

  it('按真实 tags 建稳定 canonical facet；同资源重复 Tag 只计一次，类型范围与 AND 筛选生效', async () => {
    const { api, controller } = setup([
      trustedPage('games', 'games', ['Game']),
      trustedPage('images', 'manga', ['Manga']),
    ])
    api.sqliteGetPageData.mockImplementation(async (pageId) => pageId === 'games'
      ? ok([
          row('g1', 'Alpha', 'game', [' RPG ', 'ＲＰＧ', 'Action', 'action', '', 'bad\u0000tag', 7]),
          row('g2', 'Beta', 'game', ['rpg', 'Puzzle']),
        ])
      : ok([row('m1', 'Manga', 'manga', ['rpg', 'MangaOnly'])]))

    await controller.load()

    expect(controller.tagFacets.value.map(({ tagCanonical, count }) => [tagCanonical, count])).toEqual([
      ['action', 1],
      ['mangaonly', 1],
      ['puzzle', 1],
      ['rpg', 3],
    ])
    expect(controller.tagFacets.value.find((facet) => facet.tagCanonical === 'rpg')?.tagDisplay).toBe('RPG')

    controller.setTypeFilter('games')
    expect(controller.tagFacets.value.map((facet) => facet.tagCanonical)).toEqual(['action', 'puzzle', 'rpg'])
    controller.setTagFilters(['ＲＰＧ', 'rpg', 'Action', 'bad\u0000tag', 7])
    expect(controller.selectedTags.value).toEqual(['action', 'rpg'])
    expect(controller.items.value.map((item) => item.resourceId)).toEqual(['g1'])
    expect(controller.totalCount.value).toBe(1)
    expect(controller.tagFacets.value.map((facet) => facet.tagCanonical)).toEqual(['action', 'puzzle', 'rpg'])

    controller.setTypeFilter('Game')
    controller.setTypeFilter('unknown')
    expect(controller.selectedType.value).toBe('games')
    expect(controller.selectedTags.value).toEqual(['action', 'rpg'])

    controller.clearFilters()
    expect(controller.selectedType.value).toBeNull()
    expect(controller.selectedTags.value).toEqual([])
    expect(controller.items.value).toEqual(controller.allItems.value)
  })

  it('切换大类后只保留新范围存在的已选 Tag', async () => {
    const { api, controller } = setup([
      trustedPage('games', 'games', ['Game']),
      trustedPage('images', 'manga', ['Manga']),
    ])
    api.sqliteGetPageData.mockImplementation(async (pageId) => pageId === 'games'
      ? ok([row('g1', 'Game', 'game', ['shared', 'game-only'])])
      : ok([row('m1', 'Manga', 'manga', ['shared', 'manga-only'])]))
    await controller.load()

    controller.setTypeFilter('games')
    controller.setTagFilters(['shared', 'game-only'])
    controller.setTypeFilter('manga')

    expect(controller.selectedTags.value).toEqual(['shared'])
    expect(controller.tagFacets.value.map((facet) => facet.tagCanonical)).toEqual(['manga-only', 'shared'])
    expect(controller.items.value.map((item) => item.resourceId)).toEqual(['m1'])

    controller.setTypeFilter(null)
    expect(controller.selectedTags.value).toEqual(['shared'])
    expect(controller.items.value.map((item) => item.resourceId)).toEqual(['g1', 'm1'])
  })

  it('在超过一页的完整集合上维持 facet，筛选后重置页码并按现有排序分页且不增加 API 调用', async () => {
    const { api, controller } = setup([trustedPage('games', 'games', ['Game'])], 24)
    const rows = Array.from({ length: 30 }, (_, index) => row(
      'g' + String(index).padStart(2, '0'),
      'Resource ' + String(index).padStart(2, '0'),
      'game',
      index === 2 || index === 27 ? ['rare'] : ['common'],
    ))
    api.sqliteGetPageData.mockResolvedValue(ok(rows))
    await controller.load()

    controller.setPage(2)
    expect(controller.page.value).toBe(2)
    expect(controller.tagFacets.value.find((facet) => facet.tagCanonical === 'rare')?.count).toBe(2)
    const callsBeforeFiltering = api.sqliteGetPageData.mock.calls.length

    controller.setTagFilters(['rare'])
    expect(controller.page.value).toBe(1)
    expect(controller.loadedCount.value).toBe(30)
    expect(controller.allItems.value).toHaveLength(30)
    expect(controller.totalCount.value).toBe(2)
    expect(controller.paginatedItems.value.map((item) => item.resourceId)).toEqual(['g02', 'g27'])
    expect(controller.typeFacets.value).toEqual([{ resourceType: 'games', count: 30 }])
    expect(controller.tagFacets.value.find((facet) => facet.tagCanonical === 'common')?.count).toBe(28)

    controller.setSort({ key: 'resourceId', order: 'desc' })
    expect(controller.page.value).toBe(1)
    expect(controller.paginatedItems.value.map((item) => item.resourceId)).toEqual(['g27', 'g02'])
    expect(api.sqliteGetPageData.mock.calls).toHaveLength(callsBeforeFiltering)
  })

  it('读取中的空快照不清选择；ready 后才按本轮成功数据校正消失的 Tag', async () => {
    const { api, controller } = setup([
      trustedPage('games', 'games', ['Game']),
      trustedPage('images', 'manga', ['Manga']),
    ])
    api.sqliteGetPageData.mockImplementation(async (pageId) => pageId === 'games'
      ? ok([row('g1', 'Game', 'game', ['keep', 'retired'])])
      : ok([row('m1', 'Manga', 'manga', ['manga-tag'])]))
    await controller.load()
    controller.setTypeFilter('games')
    controller.setTagFilters(['keep', 'retired'])

    const nextGames = deferred<ResourceLibraryPageDataResult>()
    api.sqliteGetPageData.mockImplementation((pageId) => pageId === 'games'
      ? nextGames.promise
      : Promise.resolve(ok([row('m2', 'Manga 2', 'manga', ['manga-tag'])])))
    const loading = controller.load()

    try {
      expect(controller.status.value).toBe('loading')
      expect(controller.allItems.value).toEqual([])
      expect(controller.selectedType.value).toBe('games')
      expect(controller.selectedTags.value).toEqual(['keep', 'retired'])

      nextGames.resolve(ok([row('g2', 'Game 2', 'game', ['keep'])]))
      await loading

      expect(controller.status.value).toBe('ready')
      expect(controller.selectedType.value).toBe('games')
      expect(controller.selectedTags.value).toEqual(['keep'])
      expect(controller.items.value.map((item) => item.resourceId)).toEqual(['g2'])
    } finally {
      nextGames.resolve(ok([]))
      await drain(loading)
    }
  })

  it('成功结算后若所选大类消失则回到全部范围，并保留仍存在的 Tag', async () => {
    const { api, controller } = setup([
      trustedPage('games', 'games', ['Game']),
      trustedPage('images', 'manga', ['Manga']),
    ])
    api.sqliteGetPageData.mockImplementation(async (pageId) => pageId === 'games'
      ? ok([row('g1', 'Game', 'game', ['shared', 'game-only'])])
      : ok([row('m1', 'Manga', 'manga', ['shared'])]))
    await controller.load()
    controller.setTypeFilter('games')
    controller.setTagFilters(['shared', 'game-only'])

    api.sqliteGetPageData.mockImplementation(async (pageId) => pageId === 'games'
      ? ok([])
      : ok([row('m2', 'Manga 2', 'manga', ['shared'])]))
    await controller.load()

    expect(controller.status.value).toBe('ready')
    expect(controller.typeFacets.value).toEqual([{ resourceType: 'manga', count: 1 }])
    expect(controller.selectedType.value).toBeNull()
    expect(controller.selectedTags.value).toEqual(['shared'])
    expect(controller.items.value.map((item) => item.resourceId)).toEqual(['m2'])
  })

  it('部分失败的 loadedCount 只计成功水合资源；全失败时保留筛选以便重试', async () => {
    const { api, controller } = setup([
      trustedPage('games', 'games', ['Game']),
      trustedPage('images', 'manga', ['Manga']),
    ])
    api.sqliteGetPageData.mockImplementation(async (pageId) => pageId === 'games'
      ? ok([row('g1', 'Game', 'game', ['rpg']), row('g2', 'Game 2', 'game', ['rpg'])])
      : { ok: false, message: 'images unavailable' })
    await controller.load()

    expect(controller.status.value).toBe('ready')
    expect(controller.pageFailures.value.map((failure) => failure.pageId)).toEqual(['images'])
    expect(controller.loadedCount.value).toBe(2)
    expect(controller.totalCount.value).toBe(2)

    controller.setTypeFilter('games')
    controller.setTagFilters(['rpg'])
    api.sqliteGetPageData.mockResolvedValue({ ok: false, message: 'offline' })
    await controller.load()

    expect(controller.status.value).toBe('error')
    expect(controller.loadedCount.value).toBe(0)
    expect(controller.selectedType.value).toBe('games')
    expect(controller.selectedTags.value).toEqual(['rpg'])
  })

  it('较新的 load 结果胜出，旧 generation 不能覆盖其集合或 facet', async () => {
    const { api, controller } = setup([trustedPage('games', 'games', ['Game'])])
    const oldResult = deferred<ResourceLibraryPageDataResult>()
    api.sqliteGetPageData.mockReturnValueOnce(oldResult.promise)
    const oldLoad = controller.load()
    try {
      api.sqliteGetPageData.mockReturnValueOnce(Promise.resolve(ok([row('new', 'New', 'game', ['fresh'])])))
      await controller.load()

      oldResult.resolve(ok([row('old', 'Old', 'game', ['stale'])]))
      await oldLoad

      expect(controller.allItems.value.map((item) => item.resourceId)).toEqual(['new'])
      expect(controller.tagFacets.value.map((facet) => facet.tagCanonical)).toEqual(['fresh'])
    } finally {
      oldResult.resolve(ok([]))
      await drain(oldLoad)
    }
  })

  it('受信页 A→B→A 丢弃旧结果时保留已有筛选', async () => {
    const pageA = trustedPage('shared-page', 'games', ['Game'])
    const pageB = trustedPage('shared-page', 'manga', ['Manga'])
    const { api, controller } = setup([pageA])
    api.sqliteGetPageData.mockResolvedValueOnce(ok([row('seed', 'Seed', 'game', ['keep'])]))
    await controller.load()
    controller.setTypeFilter('games')
    controller.setTagFilters(['keep'])

    const oldResult = deferred<ResourceLibraryPageDataResult>()
    api.sqliteGetPageData.mockReturnValueOnce(oldResult.promise)
    const oldLoad = controller.load()

    try {
      controller.setTrustedPages([pageB])
      controller.setTrustedPages([pageA])
      oldResult.resolve(ok([row('stale', 'Stale', 'game', ['old-tag'])]))
      await oldLoad

      expect(controller.allItems.value).toEqual([])
      expect(controller.selectedType.value).toBe('games')
      expect(controller.selectedTags.value).toEqual(['keep'])
    } finally {
      oldResult.resolve(ok([]))
      await drain(oldLoad)
    }
  })

  it('合法成功空页仍会校正已消失的大类与 Tag', async () => {
    const { api, controller } = setup([trustedPage('games', 'games', ['Game'])])
    api.sqliteGetPageData.mockResolvedValueOnce(ok([row('seed', 'Seed', 'game', ['keep'])]))
    await controller.load()
    controller.setTypeFilter('games')
    controller.setTagFilters(['keep'])

    api.sqliteGetPageData.mockResolvedValueOnce(ok([]))
    await controller.load()

    expect(controller.status.value).toBe('ready')
    expect(controller.allItems.value).toEqual([])
    expect(controller.selectedType.value).toBeNull()
    expect(controller.selectedTags.value).toEqual([])
  })

  it('混合结算只按有效 token 的成功页统计并校正筛选', async () => {
    const gamesPage = trustedPage('games', 'games', ['Game'])
    const imagesPage = trustedPage('images', 'manga', ['Manga'])
    const { api, controller } = setup([gamesPage, imagesPage])
    api.sqliteGetPageData.mockImplementation(async (pageId) => pageId === 'games'
      ? ok([row('seed-game', 'Seed Game', 'game', ['keep'])])
      : ok([row('seed-manga', 'Seed Manga', 'manga', ['manga-tag'])]))
    await controller.load()
    controller.setTypeFilter('games')
    controller.setTagFilters(['keep'])

    const acceptedPage = deferred<ResourceLibraryPageDataResult>()
    const discardedPage = deferred<ResourceLibraryPageDataResult>()
    api.sqliteGetPageData.mockImplementation((pageId) => pageId === 'games'
      ? acceptedPage.promise
      : discardedPage.promise)
    const loading = controller.load()

    try {
      controller.setTrustedPages([
        gamesPage,
        trustedPage('images', 'manga', ['Manga', 'Novel']),
      ])
      controller.setTrustedPages([gamesPage, imagesPage])
      acceptedPage.resolve(ok([row('fresh-game', 'Fresh Game', 'game', ['fresh'])]))
      discardedPage.resolve(ok([row('stale-manga', 'Stale Manga', 'manga', ['stale'])]))
      await loading

      expect(controller.allItems.value.map((item) => item.resourceId)).toEqual(['fresh-game'])
      expect(controller.loadedCount.value).toBe(1)
      expect(controller.typeFacets.value).toEqual([{ resourceType: 'games', count: 1 }])
      expect(controller.tagFacets.value.map((facet) => facet.tagCanonical)).toEqual(['fresh'])
      expect(controller.selectedType.value).toBe('games')
      expect(controller.selectedTags.value).toEqual([])
    } finally {
      acceptedPage.resolve(ok([]))
      discardedPage.resolve(ok([]))
      await drain(loading)
    }
  })

  it('dispose 后未完成的 load 不能回写资源或 facet', async () => {
    const { api, controller } = setup([trustedPage('games', 'games', ['Game'])])
    const result = deferred<ResourceLibraryPageDataResult>()
    api.sqliteGetPageData.mockReturnValueOnce(result.promise)
    const loading = controller.load()

    try {
      controller.dispose()
      result.resolve(ok([row('late', 'Late', 'game', ['late-tag'])]))
      await loading

      expect(controller.status.value).toBe('idle')
      expect(controller.allItems.value).toEqual([])
      expect(controller.loadedCount.value).toBe(0)
      expect(controller.typeFacets.value).toEqual([])
      expect(controller.tagFacets.value).toEqual([])
    } finally {
      result.resolve(ok([]))
      await drain(loading)
    }
  })
})
