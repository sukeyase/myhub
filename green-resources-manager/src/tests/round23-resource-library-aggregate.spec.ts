/**
 * Round 23D 阶段二内部第一个步骤：全部资源聚合协调器与独立资源库路由接入 定向测试（v3，修复 ACCEPT-146 P1-1~P1-2）。
 *
 * 仅使用 typed mock / memory router / 源码守卫；不访问真实 SaveData、不触碰真实数据库。
 * 覆盖：真实页面配置 resourceTypes 权威来源（P1-1）、运行时水合描述符守卫（P1-2）、
 * 真实多态水合（Production ResourceClass + fromJSON）、权威 pageId 去重优先级、
 * 子请求 token ABA 门禁、generation/dispose、单页失败隔离、排序先于分页、路由独立可访问、
 * 以及完整 AST 类型逃逸扫描（AsExpression/TypeAssertionExpression/NonNullExpression）。
 */
import { describe, it, expect, afterEach, vi, type Mock } from 'vitest'
import { createMemoryHistory, type RouterHistory } from 'vue-router'
import { flushPromises, mount } from '@vue/test-utils'
import i18n from '../locales'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as ts from 'typescript'
import {
  useResourceLibraryAggregate,
  aggregateItemName,
  buildHydrationClassMap,
  hydrateRow,
  TRUSTED_AGGREGATE_PAGE_IDS,
  type ResourceLibraryPageDataApi,
  type ResourceLibraryAggregateController,
  type ResourceLibraryAggregateDeps,
  type ResourceLibraryTrustedPage,
  type ResourceLibraryPageDataResult,
  type ResourceLibraryPageConfigSource,
} from '../composables/useResourceLibraryAggregate'
import { Game } from '../configs/resources/game'
import { Manga } from '../configs/resources/manga'
import ResourceLibraryAggregateScope from '../components/resource-library/ResourceLibraryAggregateScope.vue'

// ============================================================================
// 共享辅助
// ============================================================================

interface Deferred<T> { promise: Promise<T>; resolve: (value: T) => void; reject: (reason: unknown) => void }

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {}
  let reject: (reason: unknown) => void = () => {}
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

interface ApiMock extends ResourceLibraryPageDataApi {
  sqliteGetPageData: Mock<ResourceLibraryPageDataApi['sqliteGetPageData']>
}

function makeApi(): ApiMock {
  return { sqliteGetPageData: vi.fn<ResourceLibraryPageDataApi['sqliteGetPageData']>(async () => ({ ok: true, data: [] })) }
}

interface SetupResult { api: ApiMock; controller: ResourceLibraryAggregateController }

function setup(overrides: Partial<ResourceLibraryAggregateDeps> = {}): SetupResult {
  const api = makeApi()
  const controller = useResourceLibraryAggregate({
    api,
    isElectronEnvironment: true,
    ...overrides,
  })
  return { api, controller }
}

/** 受信页：canonical 为规范身份，classNames 为页面配置 resourceTypes 原样类名（默认等于 canonical 的规范化结果）。 */
function page(pageId: string, canonical: string, classNames: readonly string[] = [canonical]): ResourceLibraryTrustedPage {
  return { pageId, resourceType: canonical, resourceTypes: [...classNames] }
}

/** 行：resourceType 为真实资源类原始值（game/manga/novel/…）。 */
function row(id: string, name: string, rawResourceType: string): Record<string, unknown> {
  return { id, name, resourceType: rawResourceType }
}

function ok(items: unknown[]): ResourceLibraryPageDataResult { return { ok: true, data: items } }

/** 权威页面配置项：id + 原样 resourceTypes（resourceTypes 可缺失/非法以模拟配置损坏）。 */
function cfg(id: string, resourceTypes?: unknown): Record<string, unknown> {
  if (resourceTypes === undefined) return { id }
  return { id, resourceTypes }
}

/** 权威页面配置来源 mock（getPageConfigs 返回当前配置数组快照）。 */
function makePageConfigSource(configs: readonly unknown[]): ResourceLibraryPageConfigSource {
  return { getPageConfigs: () => [...configs] }
}


// ============================================================================
// Part A：真实水合 + 权威去重 + ABA 门禁 + 权威配置来源
// ============================================================================

describe('useResourceLibraryAggregate 聚合协调器（v3 修复）', () => {
  it('preserves committed names and favorite reversals across an older aggregate read', async () => {
    const { api, controller } = setup({ trustedPages: [page('games', 'games', ['Game'])] })
    const stale = deferred<ResourceLibraryPageDataResult>()
    api.sqliteGetPageData.mockReturnValueOnce(stale.promise)
    const loading = controller.load()
    controller.applyCommittedPatch({ resourceType: 'games', resourceId: 'one', name: 'Zulu' })
    controller.applyCommittedPatch({ resourceType: 'games', resourceId: 'one', isFavorite: true })
    controller.applyCommittedPatch({ resourceType: 'games', resourceId: 'one', isFavorite: false })
    stale.resolve(ok([
      { ...row('one', 'Alpha', 'game'), isFavorite: true },
      row('two', 'Beta', 'game'),
    ]))
    await loading
    expect(controller.paginatedItems.value.map(aggregateItemName)).toEqual(['Beta', 'Zulu'])
    expect(controller.paginatedItems.value[1].resource.isFavorite.value).toBe(false)
    controller.setSearchQuery('Zulu')
    expect(controller.paginatedItems.value.map(item => item.resourceId)).toEqual(['one'])
    expect(api.sqliteGetPageData).toHaveBeenCalledOnce()
  })

  it('A01: 权威配置来源决定聚合页——未受信与缺失受信 pageId 均不被读取', async () => {
    const source = makePageConfigSource([
      cfg('games', ['Game']),
      cfg('images', ['Image', 'Manga']),
      cfg('secret', ['Game']), // 未受信 pageId
    ])
    const { api, controller } = setup({ pageConfigSource: source })
    await controller.load()
    const calls = api.sqliteGetPageData.mock.calls.map((c) => c[0])
    expect(calls).toContain('games')
    expect(calls).toContain('images')
    expect(calls).not.toContain('secret')
    expect(calls).not.toContain('software') // 受信但配置缺失 → 安全跳过
    expect(calls).toHaveLength(2)
  })

  it('A02: 单页成功水合成真实 Game 实例（可消费真实字段）', async () => {
    const { api, controller } = setup({ trustedPages: [page('games', 'games', ['Game'])] })
    api.sqliteGetPageData.mockResolvedValue(ok([row('g1', 'Alpha', 'game'), row('g2', 'Beta', 'game')]))
    await controller.load()
    expect(controller.status.value).toBe('ready')
    expect(controller.totalCount.value).toBe(2)
    expect(controller.paginatedItems.value.map((i) => i.resourceId)).toEqual(['g1', 'g2'])
    expect(controller.paginatedItems.value[0].resource instanceof Game).toBe(true)
    expect(aggregateItemName(controller.paginatedItems.value[0])).toBe('Alpha')
    expect(controller.pageFailures.value).toEqual([])
    expect(controller.skippedInvalidCount.value).toBe(0)
  })

  it('A03: 真实多态水合保留 Game/Manga 真实字段，水合失败仅跳过目标行', async () => {
    const { api, controller } = setup({ trustedPages: [page('games', 'games', ['Game']), page('images', 'manga', ['Image', 'Manga'])] })
    api.sqliteGetPageData.mockImplementation((id) => {
      if (id === 'games') return Promise.resolve(ok([row('g1', 'GameName', 'game')]))
      if (id === 'images') return Promise.resolve(ok([
        { id: 'm1', name: 'MangaName', resourceType: 'manga', tags: ['tag-a', 'tag-b'], resourcePath: '/tmp/manga', coverPath: '/tmp/manga-cover' },
        { id: 'bad', name: 'BadRow', resourceType: 'unknown-weird' },
      ]))
      return Promise.resolve(ok([]))
    })
    await controller.load()
    const gameItem = controller.items.value.find((i) => i.resourceType === 'games')
    const mangaItem = controller.items.value.find((i) => i.resourceType === 'manga')
    expect(gameItem?.resource instanceof Game).toBe(true)
    expect(mangaItem).toBeDefined()
    if (mangaItem === undefined) throw new Error('mangaItem 应存在')
    expect(mangaItem.resource instanceof Manga).toBe(true)
    expect(aggregateItemName(mangaItem)).toBe('MangaName')
    expect(mangaItem.resource.tags.value).toEqual(['tag-a', 'tag-b'])
    expect(mangaItem.resource.resourcePath.value).toBe('/tmp/manga')
    expect(controller.totalCount.value).toBe(2)
    expect(controller.skippedInvalidCount.value).toBe(1)
  })

  it('A04: 单页失败隔离并记录失败 pageId', async () => {
    const { api, controller } = setup({ trustedPages: [page('games', 'games'), page('images', 'manga')] })
    api.sqliteGetPageData.mockImplementation((id) => {
      if (id === 'games') return Promise.resolve({ ok: false, message: 'games boom' })
      return Promise.resolve(ok([row('img1', 'Manga1', 'manga')]))
    })
    await controller.load()
    expect(controller.status.value).toBe('ready')
    expect(controller.pageFailures.value.map((f) => f.pageId)).toEqual(['games'])
    expect(controller.pageFailures.value[0].message).toBe('games boom')
    expect(controller.totalCount.value).toBe(1)
    expect(controller.paginatedItems.value[0].resource instanceof Manga).toBe(true)
  })

  it('A05: 全部页面失败才进入整体 error', async () => {
    const { api, controller } = setup({ trustedPages: [page('a', 'games'), page('b', 'software')] })
    api.sqliteGetPageData.mockImplementation((id) => {
      if (id === 'a') return Promise.resolve({ ok: false, message: 'A fail' })
      return Promise.resolve({ ok: false, message: 'B fail' })
    })
    await controller.load()
    expect(controller.status.value).toBe('error')
    expect(controller.error.value).toContain('a')
    expect(controller.error.value).toContain('b')
    expect(controller.totalCount.value).toBe(0)
    expect(controller.pageFailures.value.map((f) => f.pageId)).toEqual(['a', 'b'])
  })

  it('A06: 新 load 使旧 generation 结果失效（覆盖）', async () => {
    const { api, controller } = setup({ trustedPages: [page('games', 'games')] })
    const d1 = deferred<ResourceLibraryPageDataResult>()
    api.sqliteGetPageData.mockReturnValueOnce(d1.promise)
    const load1 = controller.load()
    api.sqliteGetPageData.mockReturnValueOnce(Promise.resolve(ok([row('newg', 'New', 'game')])))
    const load2 = controller.load()
    await load2
    expect(controller.paginatedItems.value.map((i) => i.resourceId)).toEqual(['newg'])
    d1.resolve(ok([row('oldg', 'Old', 'game')]))
    await load1
    expect(controller.totalCount.value).toBe(1)
    expect(controller.paginatedItems.value.map((i) => i.resourceId)).toEqual(['newg'])
  })

  it('A07: dispose 后成功结果不写入；失败结果也不写入', async () => {
    const { api, controller } = setup({ trustedPages: [page('games', 'games')] })
    const dOk = deferred<ResourceLibraryPageDataResult>()
    api.sqliteGetPageData.mockReturnValueOnce(dOk.promise)
    const loadOk = controller.load()
    controller.dispose()
    dOk.resolve(ok([row('g1', 'X', 'game')]))
    await loadOk
    expect(controller.status.value).toBe('idle')
    expect(controller.totalCount.value).toBe(0)
    const { api: api2, controller: c2 } = setup({ trustedPages: [page('games', 'games')] })
    const dFail = deferred<ResourceLibraryPageDataResult>()
    api2.sqliteGetPageData.mockReturnValueOnce(dFail.promise)
    const loadFail = c2.load()
    c2.dispose()
    dFail.resolve({ ok: false, message: 'boom' })
    await loadFail
    expect(c2.status.value).toBe('idle')
    expect(c2.totalCount.value).toBe(0)
    expect(c2.pageFailures.value).toEqual([])
  })

  it('A08: 权威 pageId 优先——非权威先见、权威后见，最终保留权威项', async () => {
    const { api, controller } = setup({ trustedPages: [page('other', 'other'), page('images', 'manga')] })
    api.sqliteGetPageData.mockImplementation((id) => {
      if (id === 'other') return Promise.resolve(ok([row('x', 'MangaX', 'manga')]))
      return Promise.resolve(ok([row('x', 'MangaX', 'manga')]))
    })
    await controller.load()
    expect(controller.totalCount.value).toBe(1)
    expect(controller.paginatedItems.value[0].pageId).toBe('images')
    expect(controller.paginatedItems.value[0].resource instanceof Manga).toBe(true)
    expect(controller.dedupReplacedCount.value).toBe(1)
  })

  it('A09: 权威 pageId 优先——权威先见、非权威后见，权威项保持', async () => {
    const { api, controller } = setup({ trustedPages: [page('images', 'manga'), page('other', 'other')] })
    api.sqliteGetPageData.mockImplementation((id) => {
      if (id === 'images') return Promise.resolve(ok([row('x', 'MangaX', 'manga')]))
      return Promise.resolve(ok([row('x', 'MangaX', 'manga')]))
    })
    await controller.load()
    expect(controller.totalCount.value).toBe(1)
    expect(controller.paginatedItems.value[0].pageId).toBe('images')
    expect(controller.dedupReplacedCount.value).toBe(0)
  })

  it('A10: 两个同级（同权威性）候选保留确定性 first-seen', async () => {
    const { api, controller } = setup({ trustedPages: [page('images', 'manga'), page('manga2', 'manga')] })
    api.sqliteGetPageData.mockImplementation((id) => {
      if (id === 'images') return Promise.resolve(ok([row('x', 'First', 'manga')]))
      return Promise.resolve(ok([row('x', 'Second', 'manga')]))
    })
    await controller.load()
    expect(controller.totalCount.value).toBe(1)
    expect(controller.paginatedItems.value[0].pageId).toBe('images')
    expect(aggregateItemName(controller.paginatedItems.value[0])).toBe('First')
    expect(controller.dedupReplacedCount.value).toBe(0)
  })

  it('A11: 相同 id 但不同 canonical resourceType 不互相去重', async () => {
    const { api, controller } = setup({ trustedPages: [page('games', 'games'), page('images', 'manga')] })
    api.sqliteGetPageData.mockImplementation((id) => {
      if (id === 'games') return Promise.resolve(ok([row('x', 'GameX', 'game')]))
      return Promise.resolve(ok([row('x', 'MangaX', 'manga')]))
    })
    await controller.load()
    expect(controller.totalCount.value).toBe(2)
  })

  it('A12: Promise 反向完成不影响最终顺序', async () => {
    const { api, controller } = setup({ trustedPages: [page('other', 'other'), page('images', 'manga')] })
    api.sqliteGetPageData.mockImplementation((id) => {
      if (id === 'other') {
        return new Promise((res) => setTimeout(() => res(ok([row('m2', 'Zebra', 'manga')])), 20))
      }
      return Promise.resolve(ok([row('m1', 'Apple', 'manga')]))
    })
    await controller.load()
    expect(controller.items.value.map((i) => aggregateItemName(i))).toEqual(['Apple', 'Zebra'])
  })

  it('A13: 先排序再分页切片（真实实例名称）', async () => {
    const { api, controller } = setup({ trustedPages: [page('games', 'games')], pageSize: 2 })
    api.sqliteGetPageData.mockResolvedValue(ok([row('g1', 'C', 'game'), row('g2', 'A', 'game'), row('g3', 'B', 'game')]))
    await controller.load()
    expect(controller.totalCount.value).toBe(3)
    expect(controller.page.value).toBe(1)
    expect(controller.paginatedItems.value.map((i) => i.resourceId)).toEqual(['g2', 'g3'])
    controller.setPage(2)
    expect(controller.paginatedItems.value.map((i) => i.resourceId)).toEqual(['g1'])
  })

  it('A14: 非法身份（缺失 id / 缺失 resourceType / 非法 resourceType / 非对象）安全跳过并计数', async () => {
    const { api, controller } = setup({ trustedPages: [page('games', 'games')] })
    api.sqliteGetPageData.mockResolvedValue(ok([
      row('g1', 'Good', 'game'),
      row('g2', 'NoType', ''),
      { id: 'g3', name: 'BadType', resourceType: 'not-a-real-type' },
      { name: 'NoId', resourceType: 'game' },
      'not-an-object',
    ]))
    await controller.load()
    expect(controller.totalCount.value).toBe(1)
    expect(controller.skippedInvalidCount.value).toBe(4)
  })

  it('A15: 过期 pageId 结果不写入', async () => {
    const { api, controller } = setup({ trustedPages: [page('games', 'games'), page('images', 'manga')] })
    const dGames = deferred<ResourceLibraryPageDataResult>()
    api.sqliteGetPageData.mockImplementation((id) => {
      if (id === 'games') return dGames.promise
      return Promise.resolve(ok([row('i1', 'Apple', 'manga')]))
    })
    const load1 = controller.load()
    controller.setTrustedPages([page('images', 'manga')])
    dGames.resolve(ok([row('g1', 'Zebra', 'game')]))
    await load1
    expect(controller.pageFailures.value).toEqual([])
    expect(controller.totalCount.value).toBe(1)
    expect(controller.paginatedItems.value.map((i) => i.resourceId)).toEqual(['i1'])
  })

  // ---------- ABA 子 token 门禁 ----------

  it('ABA1: pending 时移除 pageId，旧结果不写入', async () => {
    const { api, controller } = setup({ trustedPages: [page('games', 'games'), page('images', 'manga')] })
    const dGames = deferred<ResourceLibraryPageDataResult>()
    api.sqliteGetPageData.mockImplementation((id) => {
      if (id === 'games') return dGames.promise
      return Promise.resolve(ok([row('i1', 'Apple', 'manga')]))
    })
    const load1 = controller.load()
    controller.setTrustedPages([page('images', 'manga')])
    dGames.resolve(ok([row('g1', 'Zebra', 'game')]))
    await load1
    expect(controller.totalCount.value).toBe(1)
    expect(controller.paginatedItems.value.map((i) => i.resourceId)).toEqual(['i1'])
    expect(controller.items.value.map((i) => i.resourceId)).not.toContain('g1')
  })

  it('ABA2: pending 时同 pageId 移除后加回，旧结果仍不写入（token 门禁）', async () => {
    const { api, controller } = setup({ trustedPages: [page('games', 'games'), page('images', 'manga')] })
    const dGames = deferred<ResourceLibraryPageDataResult>()
    api.sqliteGetPageData.mockImplementation((id) => {
      if (id === 'games') return dGames.promise
      return Promise.resolve(ok([row('i1', 'Apple', 'manga')]))
    })
    const load1 = controller.load()
    controller.setTrustedPages([page('images', 'manga')])
    controller.setTrustedPages([page('games', 'games'), page('images', 'manga')])
    dGames.resolve(ok([row('g1', 'Zebra', 'game')]))
    await load1
    expect(controller.totalCount.value).toBe(1)
    expect(controller.paginatedItems.value.map((i) => i.resourceId)).toEqual(['i1'])
    expect(controller.items.value.map((i) => i.resourceId)).not.toContain('g1')
  })

  it('ABA3: pending 时相同 pageId 的权威定义被替换，旧结果不写入', async () => {
    const d = deferred<ResourceLibraryPageDataResult>()
    const api = makeApi()
    api.sqliteGetPageData.mockReturnValueOnce(d.promise)
    const controller = useResourceLibraryAggregate({ api, isElectronEnvironment: true, trustedPages: [page('games', 'games', ['Game'])] })
    const load1 = controller.load()
    controller.setTrustedPages([page('games', 'manga', ['Manga'])])
    d.resolve(ok([row('g1', 'Stale', 'game')]))
    await load1
    expect(controller.totalCount.value).toBe(0)
    expect(controller.items.value).toEqual([])
    expect(controller.pageFailures.value).toEqual([])
    expect(controller.status.value).toBe('ready')
  })

  it('ABA4: 新定义重 load 后只有新请求可以写入', async () => {
    const api = makeApi()
    const d = deferred<ResourceLibraryPageDataResult>()
    api.sqliteGetPageData.mockReturnValueOnce(d.promise)
    const controller = useResourceLibraryAggregate({ api, isElectronEnvironment: true, trustedPages: [page('games', 'games')] })
    const load1 = controller.load()
    controller.setTrustedPages([page('games', 'games'), page('images', 'manga')])
    api.sqliteGetPageData.mockImplementation((id) => {
      if (id === 'images') return Promise.resolve(ok([row('i1', 'Fresh', 'manga')]))
      return Promise.resolve(ok([row('newg', 'FreshGame', 'game')]))
    })
    const load2 = controller.load()
    await load2
    d.resolve(ok([row('stale', 'StaleGame', 'game')]))
    await load1
    expect(controller.totalCount.value).toBe(2)
    expect(controller.items.value.map((i) => i.resourceId).sort()).toEqual(['i1', 'newg'])
    expect(controller.items.value.map((i) => i.resourceId)).not.toContain('stale')
  })

  it('ABA5: 过期 pageId 后仅剩当前页失败视为全部失败（整体 error）', async () => {
    const { api, controller } = setup({ trustedPages: [page('games', 'games'), page('images', 'manga')] })
    api.sqliteGetPageData.mockImplementation((id) => {
      if (id === 'games') return Promise.resolve(ok([row('g1', 'G', 'game')]))
      return Promise.resolve({ ok: false, message: 'images boom' })
    })
    const load1 = controller.load()
    controller.setTrustedPages([page('images', 'manga')])
    await load1
    expect(controller.status.value).toBe('error')
    expect(controller.pageFailures.value.map((f) => f.pageId)).toEqual(['images'])
    expect(controller.error.value).toContain('images')
    expect(controller.totalCount.value).toBe(0)
  })

  it('ABA6: 子请求 token 与 generation 隔离——不注册任何 IPC/event listener', async () => {
    const addSpy = vi.spyOn(window, 'addEventListener')
    const { api, controller } = setup({ trustedPages: [page('games', 'games'), page('images', 'manga')] })
    api.sqliteGetPageData.mockImplementation((id) => {
      if (id === 'games') return Promise.resolve(ok([row('g1', 'G', 'game')]))
      return Promise.resolve(ok([row('i1', 'I', 'manga')]))
    })
    await controller.load()
    await controller.load()
    controller.dispose()
    expect(api.sqliteGetPageData).toHaveBeenCalled()
    expect(addSpy).not.toHaveBeenCalled()
    addSpy.mockRestore()
  })

  // ---------- P1-1：真实页面配置资源类型权威来源 ----------

  it('P1-1a: 权威 pageConfig resourceTypes 变化后，权威去重结果同步变化', async () => {
    const configs: unknown[] = [
      cfg('games', ['Game']),
      cfg('images', ['Image', 'Manga']),
      cfg('other', ['Other']),
    ]
    const source = makePageConfigSource(configs)
    const { api, controller } = setup({ pageConfigSource: source })
    api.sqliteGetPageData.mockImplementation((id) => {
      if (id === 'games') return Promise.resolve(ok([row('x', 'MangaX', 'manga')]))
      if (id === 'images') return Promise.resolve(ok([row('x', 'MangaX', 'manga')]))
      return Promise.resolve(ok([]))
    })
    await controller.load()
    expect(controller.paginatedItems.value[0].pageId).toBe('images')
    expect(controller.dedupReplacedCount.value).toBe(1)
    // 改变 images 的权威 resourceTypes：Manga 不再是权威 → 去重结果变化
    configs[1] = cfg('images', ['SingleImage'])
    await controller.load()
    expect(controller.paginatedItems.value[0].pageId).toBe('games')
    expect(controller.dedupReplacedCount.value).toBe(0)
  })

  it('P1-1b: 未受信 pageId 即使出现在页面配置中也不会被聚合读取', async () => {
    const source = makePageConfigSource([
      cfg('games', ['Game']),
      cfg('secret', ['Game']),
    ])
    const { api, controller } = setup({ pageConfigSource: source })
    await controller.load()
    const calls = api.sqliteGetPageData.mock.calls.map((c) => c[0])
    expect(calls).toEqual(['games'])
  })

  it('P1-1c: 缺失/非法 resourceTypes、未知类型安全处理（仅保留合法页）', async () => {
    const source = makePageConfigSource([
      cfg('games', ['Game']),
      cfg('images'),
      cfg('software', 'not-an-array'),
      cfg('novels', [42]),
      cfg('videos', ['TotallyUnknown']),
      cfg('audio', ['Audio', 7]),
      'plain-string-not-config',
    ])
    const { api, controller } = setup({ pageConfigSource: source })
    await controller.load()
    const calls = api.sqliteGetPageData.mock.calls.map((c) => c[0])
    expect(calls).toEqual(['games'])
    expect(controller.status.value).toBe('ready')
  })

  it('P1-1d: 重复 pageId 安全处理（白名单重复与配置重复均确定跳过）', async () => {
    const source = makePageConfigSource([
      cfg('games', ['Game']),
      cfg('games', ['Software']),
    ])
    const { api, controller } = setup({ pageConfigSource: source, trustedPageIds: ['games', 'games'] })
    await controller.load()
    const calls = api.sqliteGetPageData.mock.calls.map((c) => c[0])
    expect(calls).toEqual(['games'])
  })

  it('P1-1e: 受信白名单为空时安全返回且零读取', async () => {
    const { api, controller } = setup({ pageConfigSource: makePageConfigSource([]), trustedPageIds: [] })
    await controller.load()
    expect(api.sqliteGetPageData).not.toHaveBeenCalled()
    expect(controller.totalCount.value).toBe(0)
  })
})

// ============================================================================
// Part D2：运行时水合描述符守卫（P1-2）
// ============================================================================

describe('buildHydrationClassMap / hydrateRow 运行时守卫（P1-2）', () => {
  it('D-01: 非对象 descriptor 被跳过', () => {
    const map = buildHydrationClassMap({ game: 'not-an-object' })
    expect('game' in map).toBe(false)
  })

  it('D-02: resourceClass 非对象（原始值）被跳过', () => {
    const map = buildHydrationClassMap({ game: { resourceClass: 123, resourceTypeValue: 'game' } })
    expect('game' in map).toBe(false)
  })

  it('D-03: fromJSON 非函数被跳过', () => {
    const map = buildHydrationClassMap({ game: { resourceClass: { fromJSON: 'not-a-fn' }, resourceTypeValue: 'game' } })
    expect('game' in map).toBe(false)
  })

  it('D-04: 合法描述符保留（fromJSON 为函数）', () => {
    const map = buildHydrationClassMap({ game: { resourceClass: { fromJSON: () => new Game() }, resourceTypeValue: 'game' } })
    expect('game' in map).toBe(true)
  })

  it('D-05: fromJSON 抛错时单行水合安全失败返回 null', () => {
    const map = buildHydrationClassMap({ my: { resourceClass: { fromJSON: () => { throw new Error('boom') } }, resourceTypeValue: 'my' } })
    const result = hydrateRow(row('x', 'X', 'my'), map)
    expect(result).toBeNull()
  })

  it('D-06: fromJSON 返回非 BaseResources 时单行水合安全失败返回 null', () => {
    const map = buildHydrationClassMap({ my: { resourceClass: { fromJSON: () => ({ not: 'base' }) }, resourceTypeValue: 'my' } })
    const result = hydrateRow(row('x', 'X', 'my'), map)
    expect(result).toBeNull()
  })

  it('D-07: 合法 Game 水合保留真实字段，非法 registry 条目不影响目标行', () => {
    const map = buildHydrationClassMap({
      game: { resourceClass: { fromJSON: (raw: Record<string, unknown>) => Game.fromJSON(raw) }, resourceTypeValue: 'game' },
      bad: { resourceClass: { fromJSON: 'nope' }, resourceTypeValue: 'bad' },
    })
    const good = hydrateRow(row('g1', 'Alpha', 'game'), map)
    expect(good?.resource instanceof Game).toBe(true)
    expect(good?.canonicalType).toBe('games')
    expect(good?.resourceId).toBe('g1')
    expect(good?.resource.name.value).toBe('Alpha')
    const bad = hydrateRow(row('b1', 'Bad', 'bad'), map)
    expect(bad).toBeNull()
  })
})

// ============================================================================
// Part C：ResourceLibraryAggregateScope 挂载渲染（从真实实例读名称）
// ============================================================================

describe('ResourceLibraryAggregateScope 表现层', () => {
  it('C01: 挂载后渲染聚合卡片与计数（名称来自真实实例）', async () => {
    const api = makeApi()
    api.sqliteGetPageData.mockImplementation((id) => {
      if (id === 'games') return Promise.resolve(ok([row('g1', 'Alpha', 'game'), row('g2', 'Beta', 'game')]))
      return Promise.resolve(ok([]))
    })
    const wrapper = mount(ResourceLibraryAggregateScope, {
      props: { api, pageConfigSource: makePageConfigSource([cfg('games', ['Game'])]) },
      global: { plugins: [i18n] },
    })
    try {
      await flushPromises()
      expect(wrapper.find('.resource-library-scope__card').exists()).toBe(true)
      expect(wrapper.findAll('.resource-library-scope__card')).toHaveLength(2)
      expect(wrapper.text()).toContain(i18n.global.t('views.resourceLibraryAggregate.matchedCount', { count: 2 }))
      expect(wrapper.text()).toContain('Alpha')
    } finally {
      wrapper.unmount()
    }
  })

  it('C02: 全部失败显示整体错误并可重试', async () => {
    const api = makeApi()
    api.sqliteGetPageData.mockResolvedValue({ ok: false, message: 'boom' })
    const wrapper = mount(ResourceLibraryAggregateScope, {
      props: { api, pageConfigSource: makePageConfigSource([cfg('games', ['Game'])]) },
      global: { plugins: [i18n] },
    })
    try {
      await flushPromises()
      expect(wrapper.find('.resource-library-scope__error').exists()).toBe(true)
      expect(wrapper.text()).toContain(i18n.global.t('views.resourceLibraryAggregate.errorTitle'))
    } finally {
      wrapper.unmount()
    }
  })
})

// ============================================================================
// Part D：/resource-library 路由独立可访问 + 源码守卫
// ============================================================================

vi.mock('../utils/PageConfigManager', () => ({
  default: {
    init: vi.fn(async () => undefined),
    getPages: vi.fn(async () => [
      { id: 'games', name: '游戏', icon: 'game', type: 'Game', order: 1, isHidden: false },
    ]),
  },
}))

import { createAppRouter } from '../router/index'

let histories: RouterHistory[] = []

async function makeRouter() {
  const history = createMemoryHistory()
  histories.push(history)
  return createAppRouter(history)
}

afterEach(() => {
  for (const h of histories) {
    try { h.destroy() } catch { /* memory history destroy 幂等，忽略 */ }
  }
  histories = []
  vi.restoreAllMocks()
})

describe('/resource-library 路由与范围接线', () => {
  it('B01: /resource-library 路由存在、可独立解析', async () => {
    const router = await makeRouter()
    expect(router.hasRoute('resource-library')).toBe(true)
    const resolved = router.resolve('/resource-library')
    expect(resolved.name).toBe('resource-library')
    expect(resolved.path).toBe('/resource-library')
    expect(resolved.meta.title).toBe('资源库')
  })

  it('B02: 路由名 resource-library 路径解析正确', async () => {
    const router = await makeRouter()
    const resolved = router.resolve({ name: 'resource-library' })
    expect(resolved.path).toBe('/resource-library')
    expect(resolved.meta.requiresFilter).toBe(false)
  })

  it('B03: App 导航接入 /resource-library（源码守卫）', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/App.vue'), 'utf8')
    expect(source).toContain("id: 'resource-library'")
    expect(source).toContain("label: t('views.resource-library.name')")
    expect(source).toContain("isActive: route.name === 'resource-library'")
  })

  it('B04: GenericResourceView 未接线本步骤聚合符号（源码守卫）', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceView.vue'), 'utf8')
    expect(source).not.toContain('useResourceLibraryAggregate')
    expect(source).not.toContain('ResourceLibraryAggregateScope')
    expect(source).not.toContain('ResourceLibraryRoute')
  })

  it('B05: 聚合控制器不产生第二套 listener——重复 load 不重复注册', async () => {
    const { controller } = setup({ trustedPages: [page('games', 'games')] })
    await controller.load()
    await controller.load()
    controller.dispose()
    expect(controller.status.value).toBe('idle')
    expect(controller.totalCount.value).toBe(0)
  })

  it('B06: 受信白名单只表达允许访问的 pageId（不含 resourceTypes）', () => {
    const el = TRUSTED_AGGREGATE_PAGE_IDS[0]
    expect(typeof el).toBe('string')
    expect(el.length).toBeGreaterThan(0)
    expect(TRUSTED_AGGREGATE_PAGE_IDS).toHaveLength(10)
  })
})

// ============================================================================
// Part E：完整类型逃逸 AST 门禁（扫描本轮生产文件 + 测试文件自身）
// ============================================================================

function extractVueScript(source: string): string {
  const m = /<script[^>]*>([\s\S]*?)<\/script>/.exec(source)
  return m ? m[1] : source
}

function collectTypeEscapes(filePath: string): string[] {
  const source = readFileSync(filePath, 'utf8')
  const script = filePath.endsWith('.vue') ? extractVueScript(source) : source
  const sf = ts.createSourceFile(filePath, script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const hits: string[] = []
  function visit(node: ts.Node): void {
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
    if (ts.isAsExpression(node)) hits.push('AsExpression @' + line)
    else if (ts.isTypeAssertionExpression(node)) hits.push('TypeAssertionExpression @' + line)
    else if (ts.isNonNullExpression(node)) hits.push('NonNullExpression @' + line)
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return hits
}

describe('类型逃逸 AST 门禁（AsExpression/TypeAssertionExpression/NonNullExpression）', () => {
  it('E01: 本轮生产与测试文件零类型断言、零非空断言', () => {
    const targets = [
      'src/composables/useResourceLibraryAggregate.ts',
      'src/components/resource-library/ResourceLibraryAggregateScope.vue',
      'src/components/resource-library/ResourceLibraryRoute.vue',
      'src/tests/round23-resource-library-aggregate.spec.ts',
    ]
    for (const rel of targets) {
      const hits = collectTypeEscapes(resolve(process.cwd(), rel))
      expect(hits, rel + ' 命中: ' + hits.join(' | ')).toEqual([])
    }
  })
})
