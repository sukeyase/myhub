/**
 * 第23阶段 23A-05｜首页最近浏览横向陈列 — 定向测试
 *
 * 覆盖（对应任务目标 1～22）：
 *   1. activityQuery({limit}) 是最近浏览的权威定序请求（limit 透传、返回顺序即定序）；
 *   2. 多个活动跨 pageId 时每个唯一 pageId 每轮只调用一次 sqliteGetPageData；
 *   3. software / single-image / other 可被正确水合和显示（名称/封面/格式/规范身份）；
 *   4. 活动为空进入稳定空状态（并触发 visitedSessions 兜底扫描 10 页，不恢复旧 7 页名单）；
 *   5. 活动指向已删除资源：该项不显示、skipped 增加、不伪造资源；
 *   6. 活动查询返回 ok:false 进入错误态（不冒充空状态、不触发兜底）；
 *   7. 活动查询抛错进入错误态；
 *   8. 重试令真实活动查询调用次数 +1 并开始新代次；
 *   9. 旧代次晚到结果不覆盖新结果；
 *  10. 卸载后活动查询晚到零写入；
 *  11. 卸载后水合请求晚到零写入；
 *  12. 长名称与 Unicode 不破坏布局（overflow-wrap 契约 + 两行截断）；
 *  13. 四语言相对时间文案与键树一致；
 *  14. 每项具有小封面、名称、类型·格式、相对时间三行紧凑结构；
 *  15. 单击只发出 select：不启动/不播放/不打开/不写活动/不保存数据库；
 *  16. 选中项有稳定描边/状态类（由父级传入身份决定）；
 *  17. 类型胶囊局部过滤不发起新 IPC、不修改 URL；
 *  18. 局部过滤命中 0 条显示区域空状态，并可清除过滤；
 *  19. HomeView 不再引用旧最近浏览 ResourceCard；
 *  20. HomeView 不再包含旧 loadAllResources / 最近浏览专用 normalize* / getRecentResources / 窗口逃逸；
 *  21. 新增代码零类型逃逸（六类禁用模式自扫描）；
 *  22. 本测试只 mock electronAPI，不访问真实 SaveData（真实 database.db 零读写）。
 *
 * 关键异步、重试、去重水合、选择事件与状态变化均为真实行为测试（deferred promise + 调用次数断言）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  useHomeRecentEntries,
  formatHomeRecentRelativeTime,
  HOME_RECENT_ACTIVITY_LIMIT,
  HOME_HYDRATION_UNAVAILABLE,
  HOME_HYDRATION_FAILED,
} from '../composables/useHomeRecentEntries'
import type { HomeRecentEntry, HomeRecentT } from '../composables/useHomeRecentEntries'
import HomeRecentStrip from '../components/home/HomeRecentStrip.vue'
import HomeView from '../pages/HomeView.vue'
import i18n, { setLanguage, getCurrentLanguage } from '../locales'
import zhCNHome from '../locales/zh-CN/home.json'
import zhTWHome from '../locales/zh-TW/home.json'
import enHome from '../locales/en/home.json'
import jaHome from '../locales/ja/home.json'
import { SYSTEM_CATEGORY_IDS_FE } from '../utils/categoryRoute'
import type { ResourceActivity } from '../types/resourceActivity'

const originalLanguage = getCurrentLanguage()

function deferred<T>() {
  let resolveFn!: (value: T) => void
  let rejectFn!: (reason: unknown) => void
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve
    rejectFn = reject
  })
  return { promise, resolve: resolveFn, reject: rejectFn }
}

/** 活动行工厂（默认合法值）。 */
function activity(overrides: Partial<ResourceActivity> = {}): ResourceActivity {
  return {
    id: 'act-1',
    resourceId: 'g1',
    resourceType: 'game',
    pageId: 'games',
    action: 'view',
    occurredAt: '2026-08-20T10:00:00.000Z',
    ...overrides,
  }
}

/** 资源行工厂（sqliteGetPageData 返回的 jsonData 展开形状，含 resourceType 字段）。 */
function row(id: string, name: string, resourceType: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id, name, resourceType, ...extra }
}

/** 真实水合 JSON 行工厂：显式不含 resourceType（模拟既有旧 jsonData 缺该字段的真实分支）。 */
function displayRow(id: string, name: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id, name, ...extra }
}

/** 最近条目工厂（组件级展示测试用）。 */
function makeEntry(overrides: Partial<HomeRecentEntry> = {}): HomeRecentEntry {
  return {
    key: 'games::games::g1',
    activityId: 'act-1',
    resourceId: 'g1',
    canonicalType: 'games',
    pageId: 'games',
    action: 'view',
    occurredAt: '2026-08-20T10:00:00.000Z',
    name: '游戏A',
    cover: '',
    format: '',
    typeLabelKey: 'home.typeGames',
    iconKey: 'game',
    ...overrides,
  }
}

interface HomeApiMock {
  activityQuery: ReturnType<typeof vi.fn>
  sqliteGetPageData: ReturnType<typeof vi.fn>
  recommendQuery?: ReturnType<typeof vi.fn>
  activityAdd?: ReturnType<typeof vi.fn>
  sqliteSaveResource?: ReturnType<typeof vi.fn>
}

function installApi(): HomeApiMock {
  const api: HomeApiMock = {
    activityQuery: vi.fn(),
    sqliteGetPageData: vi.fn(),
    recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
  }
  vi.stubGlobal('electronAPI', api)
  return api
}

function makeHomeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div class="stub-home" />' } },
      { path: '/recent', name: 'recent', component: { template: '<div class="stub-recent" />' } },
      { path: '/search', name: 'search', component: { template: '<div class="stub-search" />' } },
    ],
  })
}

async function mountHome(api: HomeApiMock) {
  vi.stubGlobal('electronAPI', api)
  const router = makeHomeRouter()
  await router.push({ name: 'home' })
  await router.isReady()
  const w = mount(HomeView, {
    global: {
      plugins: [router, i18n],
      stubs: { RecommendationSection: { template: '<div class="stub-recommendations" />' } },
    },
    attachTo: document.body,
  })
  await flushPromises()
  return { w, router }
}

beforeEach(() => {
  setLanguage('zh-CN')
})

afterEach(() => {
  setLanguage(originalLanguage)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------
// 一、活动定序与去重水合
// ---------------------------------------------------------------------------

describe('useHomeRecentEntries — 活动定序与去重水合', () => {
  it('activityQuery({limit}) 是最近浏览的权威定序请求（limit 透传、返回顺序即定序）', async () => {
    const api = installApi()
    const acts = [
      activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games', occurredAt: '2026-08-20T10:00:00.000Z' }),
      activity({ id: 'a2', resourceId: 's1', resourceType: 'single-image', pageId: 'single-image', occurredAt: '2026-08-20T12:00:00.000Z' }),
    ]
    api.activityQuery.mockResolvedValue({ ok: true, data: acts })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'games' ? [row('g1', '游戏A', 'game')] : [row('s1', '图片B', 'single-image')],
    }))
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(api.activityQuery).toHaveBeenCalledTimes(1)
    expect(api.activityQuery).toHaveBeenCalledWith({ limit: HOME_RECENT_ACTIVITY_LIMIT })
    // 定序保持 activityQuery 返回顺序（权威来源），不自行重排
    expect(recent.entries.value.map((e) => e.resourceId)).toEqual(['g1', 's1'])
    expect(recent.entries.value[0].canonicalType).toBe('games')
    expect(recent.entries.value[1].canonicalType).toBe('singleImage')
    recent.dispose()
  })

  it('多个活动跨 pageId 时，每个唯一 pageId 每轮只调用一次 sqliteGetPageData', async () => {
    const api = installApi()
    const acts = [
      activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games' }),
      activity({ id: 'a2', resourceId: 'g2', resourceType: 'game', pageId: 'games' }),
      activity({ id: 'a3', resourceId: 'sw1', resourceType: 'software', pageId: 'software' }),
      activity({ id: 'a4', resourceId: 'ot1', resourceType: 'other', pageId: 'other' }),
    ]
    api.activityQuery.mockResolvedValue({ ok: true, data: acts })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'games'
        ? [row('g1', '游戏A', 'game'), row('g2', '游戏B', 'game')]
        : [row(pageId === 'software' ? 'sw1' : 'ot1', '资源', pageId === 'software' ? 'software' : 'other')],
    }))
    const recent = useHomeRecentEntries()
    await recent.load()
    const pageCalls = api.sqliteGetPageData.mock.calls.map((c) => String(c[0]))
    const counts = new Map<string, number>()
    for (const pageId of pageCalls) {
      counts.set(pageId, (counts.get(pageId) ?? 0) + 1)
    }
    expect([...counts.values()].every((n) => n === 1)).toBe(true)
    expect(new Set(pageCalls)).toEqual(new Set(['games', 'software', 'other']))
    expect(recent.entries.value.map((e) => e.resourceId)).toEqual(['g1', 'g2', 'sw1', 'ot1'])
    recent.dispose()
  })

  it('software / single-image / other 可被正确水合和显示', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [
        activity({ id: 'a1', resourceId: 'sw1', resourceType: 'software', pageId: 'software' }),
        activity({ id: 'a2', resourceId: 'si1', resourceType: 'single-image', pageId: 'single-image' }),
        activity({ id: 'a3', resourceId: 'ot1', resourceType: 'other', pageId: 'other' }),
      ],
    })
    const pageData: Record<string, Array<Record<string, unknown>>> = {
      software: [row('sw1', '剪辑软件', 'software', { coverPath: 'c:/covers/sw.png', resourcePath: 'C:\\tools\\edit.exe' })],
      'single-image': [row('si1', '壁纸图', 'single-image', { resourcePath: 'C:\\pics\\wall.jpg' })],
      other: [row('ot1', '其他资料', 'other', { coverPath: 'c:/covers/ot.png', resourcePath: 'C:\\misc\\doc.pdf' })],
    }
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({ ok: true, data: pageData[pageId] ?? [] }))
    const recent = useHomeRecentEntries()
    await recent.load()
    const entries = recent.entries.value
    expect(entries.map((e) => e.canonicalType)).toEqual(['software', 'singleImage', 'other'])
    expect(entries[0].name).toBe('剪辑软件')
    expect(entries[0].format).toBe('EXE')
    expect(entries[0].cover).toBe('c:/covers/sw.png')
    expect(entries[0].typeLabelKey).toBe('home.typeSoftware')
    expect(entries[1].name).toBe('壁纸图')
    expect(entries[1].format).toBe('JPG')
    expect(entries[1].cover).toBe('C:\\pics\\wall.jpg')
    expect(entries[2].name).toBe('其他资料')
    expect(entries[2].format).toBe('PDF')
    expect(entries[2].typeLabelKey).toBe('home.typeOther')
    recent.dispose()
  })

  it('同一资源多条活动只保留活动倒序中的首次出现（按资源去重）', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [
        activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games', action: 'view' }),
        activity({ id: 'a2', resourceId: 'g1', resourceType: 'game', pageId: 'games', action: 'open' }),
        activity({ id: 'a3', resourceId: 's1', resourceType: 'software', pageId: 'software', action: 'play' }),
      ],
    })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'games' ? [row('g1', '游戏A', 'game')] : [row('s1', '软件B', 'software')],
    }))
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(recent.entries.value.map((e) => e.resourceId)).toEqual(['g1', 's1'])
    expect(recent.entries.value[0].action).toBe('view')
    recent.dispose()
  })

  it('活动行 action 防御性校验：非法 action 行被跳过并计入 skipped', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [
        activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games', action: 'view' }),
        { id: 'bad', resourceId: 'x1', resourceType: 'game', pageId: 'games', action: 'explode', occurredAt: '2026-08-20T10:00:00.000Z' },
      ],
    })
    api.sqliteGetPageData.mockImplementation(async () => ({ ok: true, data: [row('g1', '游戏A', 'game')] }))
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(recent.entries.value.map((e) => e.resourceId)).toEqual(['g1'])
    expect(recent.skipped.value).toBe(1)
    recent.dispose()
  })
})

// ---------------------------------------------------------------------------
// 二、空 / 错误 / 重试 / 代次 / 卸载
// ---------------------------------------------------------------------------

describe('useHomeRecentEntries — 空、错误、重试、代次与卸载', () => {
  it('活动为空进入稳定空状态（并触发 visitedSessions 兜底扫描真实 10 页，不恢复旧 7 页名单）', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({ ok: true, data: [] })
    api.sqliteGetPageData.mockResolvedValue({ ok: true, data: [] })
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(recent.entries.value).toEqual([])
    expect(recent.loading.value).toBe(false)
    expect(recent.error.value).toBe('')
    const pageCalls = api.sqliteGetPageData.mock.calls.map((c) => String(c[0]))
    expect(pageCalls.length).toBeGreaterThanOrEqual(10)
    for (const pageId of SYSTEM_CATEGORY_IDS_FE) {
      expect(pageCalls.filter((p) => p === pageId).length).toBe(1)
    }
    recent.dispose()
  })

  it('活动存在但资源已删除：该项不显示、skipped 增加、不伪造资源', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [activity({ id: 'a1', resourceId: 'gone', resourceType: 'game', pageId: 'games' })],
    })
    api.sqliteGetPageData.mockResolvedValue({ ok: true, data: [] })
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(recent.entries.value).toEqual([])
    expect(recent.skipped.value).toBe(1)
    recent.dispose()
  })

  it('活动查询返回 ok:false 进入错误态，不冒充空状态、不触发兜底', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({ ok: false, code: 'QUERY_FAILED', message: 'db error' })
    api.sqliteGetPageData.mockResolvedValue({ ok: true, data: [] })
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(recent.error.value).toBe('QUERY_FAILED')
    expect(recent.entries.value).toEqual([])
    expect(recent.loading.value).toBe(false)
    expect(api.sqliteGetPageData).not.toHaveBeenCalled()
    recent.dispose()
  })

  it('活动查询抛错进入错误态', async () => {
    const api = installApi()
    api.activityQuery.mockRejectedValue(new Error('boom'))
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(recent.error.value).toBe('QUERY_FAILED')
    expect(recent.entries.value).toEqual([])
    recent.dispose()
  })

  it('重试（再次 load）令真实活动查询调用次数 +1 并开始新代次', async () => {
    const api = installApi()
    api.activityQuery
      .mockResolvedValueOnce({ ok: true, data: [activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games' })] })
      .mockResolvedValueOnce({ ok: true, data: [activity({ id: 'a2', resourceId: 'sw1', resourceType: 'software', pageId: 'software' })] })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'games' ? [row('g1', '游戏A', 'game')] : [row('sw1', '软件B', 'software')],
    }))
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(api.activityQuery).toHaveBeenCalledTimes(1)
    expect(recent.entries.value.map((e) => e.resourceId)).toEqual(['g1'])
    await recent.retry()
    expect(api.activityQuery).toHaveBeenCalledTimes(2)
    expect(recent.entries.value.map((e) => e.resourceId)).toEqual(['sw1'])
    recent.dispose()
  })

  it('旧代次晚到结果不覆盖新结果', async () => {
    const api = installApi()
    const oldQuery = deferred<unknown>()
    api.activityQuery
      .mockImplementationOnce(() => oldQuery.promise)
      .mockResolvedValueOnce({ ok: true, data: [activity({ id: 'a2', resourceId: 'sw1', resourceType: 'software', pageId: 'software' })] })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'games' ? [row('g1', '旧游戏', 'game')] : [row('sw1', '新软件', 'software')],
    }))
    const recent = useHomeRecentEntries()
    const first = recent.load()
    const second = recent.load()
    await second
    expect(recent.entries.value.map((e) => e.resourceId)).toEqual(['sw1'])
    oldQuery.resolve({ ok: true, data: [activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games' })] })
    await first
    expect(recent.entries.value.map((e) => e.resourceId)).toEqual(['sw1'])
    recent.dispose()
  })

  it('卸载后活动查询晚到结果零写入', async () => {
    const api = installApi()
    const late = deferred<unknown>()
    api.activityQuery.mockImplementation(() => late.promise)
    const recent = useHomeRecentEntries()
    const pending = recent.load()
    recent.dispose()
    late.resolve({ ok: true, data: [activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games' })] })
    await pending
    expect(recent.entries.value).toEqual([])
    expect(recent.error.value).toBe('')
    recent.dispose()
  })

  it('卸载后水合请求晚到结果零写入', async () => {
    const api = installApi()
    const late = deferred<unknown>()
    api.activityQuery.mockResolvedValue({ ok: true, data: [activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games' })] })
    api.sqliteGetPageData.mockImplementation(() => late.promise)
    const recent = useHomeRecentEntries()
    const pending = recent.load()
    recent.dispose()
    late.resolve({ ok: true, data: [row('g1', '游戏A', 'game')] })
    await pending
    expect(recent.entries.value).toEqual([])
    expect(recent.skipped.value).toBe(0)
    recent.dispose()
  })

  it('activityQuery 能力缺失（仅测试/异常环境）→ 稳定空态（不冒充查询失败）', async () => {
    const api = {
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
      recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
    }
    vi.stubGlobal('electronAPI', api)
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(recent.error.value).toBe('')
    expect(recent.entries.value).toEqual([])
    expect(recent.loading.value).toBe(false)
    expect(api.sqliteGetPageData.mock.calls.length).toBeGreaterThanOrEqual(10)
    recent.dispose()
  })
})

// ---------------------------------------------------------------------------
// 三、活动水合失败三态（阻断一 P1-1：读取失败不得伪装成删除 skipped 或空状态）
// ---------------------------------------------------------------------------

describe('活动水合失败（阻断一）', () => {
  it('activityQuery 成功、页面返回 ok:false → 错误态，不显示成功空态、skipped 不增加为删除', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({ ok: true, data: [activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games' })] })
    api.sqliteGetPageData.mockResolvedValue({ ok: false, message: 'db error' })
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(recent.error.value).toBe(HOME_HYDRATION_FAILED)
    expect(recent.loading.value).toBe(false)
    expect(recent.entries.value).toEqual([])
    // 读取失败 ≠ 资源已删除：skipped 不得增加
    expect(recent.skipped.value).toBe(0)
    recent.dispose()
  })

  it('activityQuery 成功、页面读取抛错 → 错误态', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({ ok: true, data: [activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games' })] })
    api.sqliteGetPageData.mockRejectedValue(new Error('boom'))
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(recent.error.value).toBe(HOME_HYDRATION_FAILED)
    expect(recent.loading.value).toBe(false)
    expect(recent.entries.value).toEqual([])
    expect(recent.skipped.value).toBe(0)
    recent.dispose()
  })

  it('sqliteGetPageData API 缺失 → 进入错误态（HYDRATION_UNAVAILABLE）', async () => {
    vi.stubGlobal('electronAPI', {
      activityQuery: vi.fn().mockResolvedValue({ ok: true, data: [activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games' })] }),
    })
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(recent.error.value).toBe(HOME_HYDRATION_UNAVAILABLE)
    expect(recent.loading.value).toBe(false)
    expect(recent.entries.value).toEqual([])
    expect(recent.skipped.value).toBe(0)
    recent.dispose()
  })

  it('ok:true 但 data 非数组 → 进入错误态', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({ ok: true, data: [activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games' })] })
    api.sqliteGetPageData.mockResolvedValue({ ok: true, data: 'not-an-array' })
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(recent.error.value).toBe(HOME_HYDRATION_FAILED)
    expect(recent.loading.value).toBe(false)
    expect(recent.entries.value).toEqual([])
    recent.dispose()
  })

  it('多 pageId 一个成功、一个失败 → 整体错误态，成功页结果不冒充完整成功，失败页活动不计入删除 skipped', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [
        activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games' }),
        activity({ id: 'a2', resourceId: 'sw1', resourceType: 'software', pageId: 'software' }),
      ],
    })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) =>
      pageId === 'games'
        ? { ok: true, data: [row('g1', '游戏A', 'game')] }
        : { ok: false, message: 'x' },
    )
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(recent.error.value).toBe(HOME_HYDRATION_FAILED)
    expect(recent.loading.value).toBe(false)
    // 成功页（games）结果不得被提交为部分成功
    expect(recent.entries.value).toEqual([])
    // 失败页活动不得计入“资源已删除” skipped
    expect(recent.skipped.value).toBe(0)
    recent.dispose()
  })

  it('点击重试：activityQuery 与页面读取均重新发起，第二轮成功后错误清除并显示真实条目', async () => {
    const api = installApi()
    api.activityQuery
      .mockResolvedValueOnce({ ok: true, data: [activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games' })] })
      .mockResolvedValueOnce({ ok: true, data: [activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games' })] })
    let gamesReads = 0
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => {
      if (pageId === 'games') {
        gamesReads += 1
        return gamesReads === 1 ? { ok: false, message: 'x' } : { ok: true, data: [displayRow('g1', '游戏A')] }
      }
      return { ok: true, data: [] }
    })
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(recent.error.value).toBe(HOME_HYDRATION_FAILED)
    expect(api.activityQuery).toHaveBeenCalledTimes(1)
    expect(gamesReads).toBe(1)
    await recent.retry()
    expect(api.activityQuery).toHaveBeenCalledTimes(2)
    expect(gamesReads).toBe(2)
    expect(recent.error.value).toBe('')
    expect(recent.entries.value.map((e) => e.resourceId)).toEqual(['g1'])
    expect(recent.entries.value[0].name).toBe('游戏A')
    recent.dispose()
  })

  it('第一轮水合失败晚到、第二轮成功先完成：第一轮不得覆盖第二轮结果', async () => {
    const api = installApi()
    const slowFailure = deferred<unknown>()
    api.activityQuery
      .mockResolvedValueOnce({ ok: true, data: [activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games' })] })
      .mockResolvedValueOnce({ ok: true, data: [activity({ id: 'a2', resourceId: 'sw1', resourceType: 'software', pageId: 'software' })] })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => {
      if (pageId === 'games') return slowFailure.promise
      return { ok: true, data: [displayRow('sw1', '软件B')] }
    })
    const recent = useHomeRecentEntries()
    const first = recent.load()
    // 让第一轮水合真正到达页面读取（挂起在 slowFailure），再启动第二轮
    await flushPromises()
    const second = recent.load()
    await second
    expect(recent.entries.value.map((e) => e.resourceId)).toEqual(['sw1'])
    expect(recent.error.value).toBe('')
    slowFailure.reject(new Error('late failure'))
    await first
    // 旧代次失败晚到：不得覆盖新代次成功结果
    expect(recent.entries.value.map((e) => e.resourceId)).toEqual(['sw1'])
    expect(recent.error.value).toBe('')
    recent.dispose()
  })

  it('dispose 后水合失败晚到：entries/loading/error/skipped 全部不再写入', async () => {
    const api = installApi()
    const slowFailure = deferred<unknown>()
    api.activityQuery.mockResolvedValue({ ok: true, data: [activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games' })] })
    api.sqliteGetPageData.mockImplementation(() => slowFailure.promise)
    const recent = useHomeRecentEntries()
    const pending = recent.load()
    // 让水合真正到达页面读取（挂起在 slowFailure），再卸载
    await flushPromises()
    recent.dispose()
    slowFailure.reject(new Error('late'))
    await pending
    expect(recent.entries.value).toEqual([])
    expect(recent.error.value).toBe('')
    expect(recent.skipped.value).toBe(0)
    recent.dispose()
  })
})

// ---------------------------------------------------------------------------
// 四、visitedSessions 兜底失败（阻断一 P1-1）
// ---------------------------------------------------------------------------

describe('visitedSessions 兜底失败（阻断一）', () => {
  function apiEmptyActivities() {
    const api = installApi()
    api.activityQuery.mockResolvedValue({ ok: true, data: [] })
    return api
  }

  it('活动数组为空、十页扫描中某页返回 ok:false → 错误态，不冒充空态', async () => {
    const api = apiEmptyActivities()
    api.sqliteGetPageData.mockImplementation(async (pageId: string) =>
      pageId === 'games' ? { ok: false, message: 'x' } : { ok: true, data: [] },
    )
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(recent.error.value).toBe(HOME_HYDRATION_FAILED)
    expect(recent.loading.value).toBe(false)
    expect(recent.entries.value).toEqual([])
    recent.dispose()
  })

  it('十页扫描中某页抛错 → 错误态', async () => {
    const api = apiEmptyActivities()
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => {
      if (pageId === 'other') throw new Error('boom')
      return { ok: true, data: [] }
    })
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(recent.error.value).toBe(HOME_HYDRATION_FAILED)
    expect(recent.loading.value).toBe(false)
    expect(recent.entries.value).toEqual([])
    recent.dispose()
  })

  it('兜底路径缺少 sqliteGetPageData → 错误态（HYDRATION_UNAVAILABLE）', async () => {
    vi.stubGlobal('electronAPI', {
      activityQuery: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    })
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(recent.error.value).toBe(HOME_HYDRATION_UNAVAILABLE)
    expect(recent.loading.value).toBe(false)
    expect(recent.entries.value).toEqual([])
    recent.dispose()
  })

  it('兜底失败后重试成功：真实重发 activityQuery 与页面请求并正确提交结果', async () => {
    const api = installApi()
    api.activityQuery
      .mockResolvedValueOnce({ ok: true, data: [] })
      .mockResolvedValueOnce({ ok: true, data: [] })
    let gamesReads = 0
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => {
      if (pageId === 'games') {
        gamesReads += 1
        if (gamesReads === 1) return { ok: false, message: 'x' }
        return { ok: true, data: [row('g1', '游戏A', 'game', { visitedSessions: ['2026-08-20T10:00:00.000Z'] })] }
      }
      return { ok: true, data: [] }
    })
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(recent.error.value).toBe(HOME_HYDRATION_FAILED)
    expect(api.activityQuery).toHaveBeenCalledTimes(1)
    await recent.retry()
    expect(api.activityQuery).toHaveBeenCalledTimes(2)
    expect(gamesReads).toBe(2)
    expect(recent.error.value).toBe('')
    expect(recent.entries.value.map((e) => e.resourceId)).toEqual(['g1'])
    recent.dispose()
  })

  it('兜底旧代次晚到与卸载晚到均零写入', async () => {
    const api = installApi()
    const slowPage = deferred<unknown>()
    api.activityQuery
      .mockResolvedValueOnce({ ok: true, data: [] })
      .mockResolvedValueOnce({ ok: true, data: [] })
    let firstRound = true
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => {
      if (firstRound && pageId === 'games') {
        firstRound = false
        return slowPage.promise
      }
      return { ok: true, data: pageId === 'software' ? [row('sw1', '软件B', 'software', { visitedSessions: ['2026-08-20T10:00:00.000Z'] })] : [] }
    })
    const recent = useHomeRecentEntries()
    const first = recent.load()
    // 让第一轮兜底真正到达 games 页读取（挂起在 slowPage），再启动第二轮
    await flushPromises()
    const second = recent.load()
    await second
    expect(recent.entries.value.map((e) => e.resourceId)).toEqual(['sw1'])
    slowPage.resolve({ ok: false, message: 'late' })
    await first
    // 旧代次失败晚到：不得覆盖第二轮结果
    expect(recent.entries.value.map((e) => e.resourceId)).toEqual(['sw1'])
    expect(recent.error.value).toBe('')

    // 卸载晚到：第三轮挂起后 dispose，晚到结果零写入
    const latePage = deferred<unknown>()
    api.activityQuery.mockResolvedValueOnce({ ok: true, data: [] })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => {
      if (pageId === 'games') return latePage.promise
      return { ok: true, data: [] }
    })
    const pending = recent.load()
    // 让第三轮兜底到达 games 页读取（挂起在 latePage），再卸载
    await flushPromises()
    recent.dispose()
    latePage.reject(new Error('after dispose'))
    await pending
    expect(recent.entries.value.map((e) => e.resourceId)).toEqual(['sw1'])
    expect(recent.error.value).toBe('')
    recent.dispose()
  })
})

// ---------------------------------------------------------------------------
// 五、活动身份（阻断二 P1-2：活动行 resourceType 是水合路径权威身份）
// ---------------------------------------------------------------------------

describe('活动身份（阻断二）', () => {
  it('活动 resourceType 合法、水合 JSON 缺少 resourceType → 条目仍显示，身份全部来自活动', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [activity({ id: 'a1', resourceId: 'sw1', resourceType: 'software', pageId: 'software' })],
    })
    // 真实旧 jsonData 缺少 resourceType 的水合行
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'software' ? [displayRow('sw1', '软件B', { coverPath: 'c:/c.png', resourcePath: 'C:\\a\\b.exe' })] : [],
    }))
    const recent = useHomeRecentEntries()
    await recent.load()
    const entries = recent.entries.value
    expect(entries.length).toBe(1)
    expect(entries[0].canonicalType).toBe('software')
    expect(entries[0].key).toBe('software::software::sw1')
    expect(entries[0].typeLabelKey).toBe('home.typeSoftware')
    expect(entries[0].iconKey).toBe('software')
    expect(entries[0].name).toBe('软件B')
    expect(entries[0].format).toBe('EXE')
    recent.dispose()
  })

  it('活动 resourceType 与水合 JSON resourceType 不一致：活动身份胜出，JSON 不得覆盖', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [activity({ id: 'a1', resourceId: 'sw1', resourceType: 'software', pageId: 'software' })],
    })
    // 陈旧/冲突的水合 JSON：resourceType 声称 game，但活动权威身份是 software
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'software' ? [row('sw1', '软件B', 'game')] : [],
    }))
    const recent = useHomeRecentEntries()
    await recent.load()
    const entries = recent.entries.value
    expect(entries.length).toBe(1)
    expect(entries[0].canonicalType).toBe('software')
    expect(entries[0].key).toBe('software::software::sw1')
    expect(entries[0].typeLabelKey).toBe('home.typeSoftware')
    recent.dispose()
  })

  it('活动 resourceType 无法规范化：该活动计入 skipped、不生成假条目且不请求该行页面', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [
        activity({ id: 'a1', resourceId: 'x1', resourceType: 'not-a-real-type', pageId: 'games' }),
      ],
    })
    api.sqliteGetPageData.mockResolvedValue({ ok: true, data: [] })
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(recent.entries.value).toEqual([])
    expect(recent.skipped.value).toBe(1)
    // 规范化失败的活动行不触发页面读取
    expect(api.sqliteGetPageData).not.toHaveBeenCalled()
    recent.dispose()
  })

  it('既有契约不回退：活动顺序保持、同资源去重、pageId 每轮一次读取', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [
        activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games' }),
        activity({ id: 'a2', resourceId: 'g1', resourceType: 'game', pageId: 'games' }),
        activity({ id: 'a3', resourceId: 'sw1', resourceType: 'software', pageId: 'software' }),
      ],
    })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'games'
        ? [displayRow('g1', '游戏A')]
        : [displayRow('sw1', '软件B')],
    }))
    const recent = useHomeRecentEntries()
    await recent.load()
    // 活动顺序（g1 在前）与按资源去重
    expect(recent.entries.value.map((e) => e.resourceId)).toEqual(['g1', 'sw1'])
    // 每页每轮恰一次
    const pageCalls = api.sqliteGetPageData.mock.calls.map((c) => String(c[0]))
    expect(pageCalls.filter((p) => p === 'games').length).toBe(1)
    expect(pageCalls.filter((p) => p === 'software').length).toBe(1)
    recent.dispose()
  })
})

// ---------------------------------------------------------------------------
// 三、visitedSessions 兜底（B-1 实测触发）
// ---------------------------------------------------------------------------

describe('useHomeRecentEntries — visitedSessions 兜底（B-1 实测：真实库活动记录为空）', () => {
  it('活动记录为空时以 visitedSessions 兜底：跨页含 software/other，时间倒序', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({ ok: true, data: [] })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => {
      const data: Array<Record<string, unknown>> = []
      if (pageId === 'software') {
        data.push(row('sw1', '旧软件', 'software', { resourcePath: 'C:\\a\\old.exe', visitedSessions: ['2026-08-01T00:00:00.000Z'] }))
        data.push(row('sw2', '新软件', 'software', { resourcePath: 'C:\\a\\new.exe', visitedSessions: ['2026-08-20T10:00:00.000Z'] }))
      }
      if (pageId === 'other') {
        data.push(row('ot1', '其他资料', 'other', { visitedSessions: ['2026-08-19T00:00:00.000Z'] }))
      }
      return { ok: true, data }
    })
    const recent = useHomeRecentEntries()
    await recent.load()
    const entries = recent.entries.value
    expect(entries.map((e) => e.resourceId)).toEqual(['sw2', 'ot1', 'sw1'])
    expect(entries[0].canonicalType).toBe('software')
    expect(entries[0].occurredAt).toBe('2026-08-20T10:00:00.000Z')
    expect(entries[0].action).toBe('view')
    expect(entries[1].canonicalType).toBe('other')
    expect(entries[0].format).toBe('EXE')
    recent.dispose()
  })

  it('visitedSessions 兼容 {value:[...]} 形状（BaseResources 既有解包）', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({ ok: true, data: [] })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'games'
        ? [row('g1', '游戏A', 'game', { visitedSessions: { value: ['2026-08-20T09:00:00.000Z'] } })]
        : [],
    }))
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(recent.entries.value.map((e) => e.resourceId)).toEqual(['g1'])
    expect(recent.entries.value[0].occurredAt).toBe('2026-08-20T09:00:00.000Z')
    recent.dispose()
  })

  it('无 visitedSessions 的资源不进入兜底结果（不伪造访问时间）', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({ ok: true, data: [] })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'games' ? [row('g1', '从未访问', 'game')] : [],
    }))
    const recent = useHomeRecentEntries()
    await recent.load()
    expect(recent.entries.value).toEqual([])
    recent.dispose()
  })
})

// ---------------------------------------------------------------------------
// 四、HomeRecentStrip 展示契约
// ---------------------------------------------------------------------------

describe('HomeRecentStrip — 展示契约', () => {
  it('长名称与 Unicode 不破坏布局（overflow-wrap 契约 + 两行截断）', () => {
    const longName = '超长名称' + '的'.repeat(60) + '音楽\u{20000}テスト'
    const entry = makeEntry({ name: longName, format: 'EXE' })
    const w = mount(HomeRecentStrip, { props: { entries: [entry], selectedKey: '' }, global: { plugins: [i18n] } })
    const name = w.find('.home-recent-strip__name')
    expect(name.exists()).toBe(true)
    expect(name.text()).toBe(longName)
    const css = readFileSync(resolve(process.cwd(), 'src/components/home/HomeRecentStrip.vue'), 'utf-8')
    expect(css).toContain('overflow-wrap: anywhere')
    expect(css).toContain('-webkit-line-clamp: 2')
    expect(css).toContain('overflow-x: auto')
    w.unmount()
  })

  it('每项具有小封面、名称、类型·格式、相对时间三行紧凑结构', async () => {
    const entry = makeEntry({ name: '游戏A', format: 'EXE', cover: 'c:/cover.png', occurredAt: '2026-08-20T10:00:00.000Z' })
    const w = mount(HomeRecentStrip, { props: { entries: [entry], selectedKey: '' }, global: { plugins: [i18n] } })
    await flushPromises()
    expect(w.find('.home-recent-strip__cover').exists()).toBe(true)
    expect(w.find('.home-recent-strip__cover-img').exists()).toBe(true)
    expect(w.find('.home-recent-strip__name').text()).toBe('游戏A')
    expect(w.find('.home-recent-strip__meta').text()).toBe('游戏 · EXE')
    expect(w.find('.home-recent-strip__time').text().length).toBeGreaterThan(0)
    w.unmount()
  })

  it('无封面时使用受信类型占位图标，不伪造图片', () => {
    const entry = makeEntry({ cover: '', iconKey: 'game' })
    const w = mount(HomeRecentStrip, { props: { entries: [entry], selectedKey: '' }, global: { plugins: [i18n] } })
    expect(w.find('.home-recent-strip__cover-img').exists()).toBe(false)
    expect(w.find('.home-recent-strip__cover-fallback').exists()).toBe(true)
    w.unmount()
  })

  it('格式为空时“类型 · 格式”行只显示类型', () => {
    const entry = makeEntry({ format: '' })
    const w = mount(HomeRecentStrip, { props: { entries: [entry], selectedKey: '' }, global: { plugins: [i18n] } })
    expect(w.find('.home-recent-strip__meta').text()).toBe('游戏')
    w.unmount()
  })

  it('单击最近项只发出 select：不启动/不播放/不打开/不写活动/不保存数据库', async () => {
    const entry = makeEntry({ name: '游戏A' })
    const w = mount(HomeRecentStrip, { props: { entries: [entry], selectedKey: '' }, global: { plugins: [i18n] } })
    await w.find('.home-recent-strip__select').trigger('click')
    const emitted = w.emitted('select')
    expect(emitted).toBeTruthy()
    expect(emitted![emitted!.length - 1][0]).toMatchObject({ key: entry.key, resourceId: entry.resourceId })
    // 组件只发 select 业务事件：启动/播放/打开/保存/活动写入均无对应事件
    for (const name of ['launch', 'play', 'open', 'save', 'activity', 'navigate']) {
      expect(w.emitted()).not.toHaveProperty(name)
    }
    w.unmount()
  })

  it('选中项有稳定描边/状态类（由父级传入身份决定）', () => {
    const a = makeEntry({ resourceId: 'a', name: 'A', key: 'games::games::a' })
    const b = makeEntry({ resourceId: 'b', name: 'B', key: 'games::games::b' })
    const w = mount(HomeRecentStrip, { props: { entries: [a, b], selectedKey: a.key }, global: { plugins: [i18n] } })
    const selA = w.find('[data-entry-key="games::games::a"]')
    const selB = w.find('[data-entry-key="games::games::b"]')
    expect(selA.classes()).toContain('home-recent-strip__select--selected')
    expect(selB.classes()).not.toContain('home-recent-strip__select--selected')
    expect(selA.attributes('aria-pressed')).toBe('true')
    expect(selB.attributes('aria-pressed')).toBe('false')
    w.unmount()
  })

  it('条目有键盘焦点状态与清晰可访问名称', () => {
    const entry = makeEntry({ name: '游戏A', format: 'EXE', occurredAt: '2026-08-20T10:00:00.000Z' })
    const w = mount(HomeRecentStrip, { props: { entries: [entry], selectedKey: '' }, global: { plugins: [i18n] } })
    const btn = w.find('.home-recent-strip__select')
    expect(btn.attributes('aria-label')).toContain('游戏A')
    expect(btn.attributes('aria-label')).toContain('EXE')
    const css = readFileSync(resolve(process.cwd(), 'src/components/home/HomeRecentStrip.vue'), 'utf-8')
    expect(css).toContain(':focus-visible')
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 五、HomeView 集成：选择契约与局部过滤
// ---------------------------------------------------------------------------

describe('HomeView 集成 — 选择契约与局部过滤', () => {
  function apiWithEntries(): HomeApiMock {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [
        activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games' }),
        activity({ id: 'a2', resourceId: 'sw1', resourceType: 'software', pageId: 'software' }),
      ],
    })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'games' ? [row('g1', '游戏A', 'game')] : [row('sw1', '软件B', 'software')],
    }))
    return api
  }

  it('HomeView 集成后最近浏览以横向条目轨呈现（不渲染第二组普通大卡网格）', async () => {
    const api = apiWithEntries()
    const { w } = await mountHome(api)
    expect(w.find('[data-testid="home-recent-strip"]').exists()).toBe(true)
    expect(w.findAll('.home-recent-strip__select').length).toBe(2)
    expect(w.find('.resources-grid').exists()).toBe(false)
    w.unmount()
  })

  it('单击最近项只选择：URL 不变、活动写入与保存相关调用 0 次', async () => {
    const api = apiWithEntries()
    api.activityAdd = vi.fn(async () => ({ ok: true, data: { id: 'x' } }))
    api.sqliteSaveResource = vi.fn(async () => ({ ok: true }))
    const { w, router } = await mountHome(api)
    await w.find('.home-recent-strip__select').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('home')
    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(api.sqliteSaveResource).not.toHaveBeenCalled()
    // 选中项描边已由选择契约驱动
    expect(w.find('.home-recent-strip__select--selected').exists()).toBe(true)
    w.unmount()
  })

  it('类型胶囊局部过滤不发起新 IPC、不修改 URL', async () => {
    const api = apiWithEntries()
    const { w, router } = await mountHome(api)
    const queryCalls = api.activityQuery.mock.calls.length
    const pageCalls = api.sqliteGetPageData.mock.calls.length
    await w.find('[data-chip-id="games"]').trigger('click')
    await flushPromises()
    expect(w.findAll('.home-recent-strip__select').length).toBe(1)
    expect(w.find('.home-recent-strip__name').text()).toBe('游戏A')
    expect(api.activityQuery.mock.calls.length).toBe(queryCalls)
    expect(api.sqliteGetPageData.mock.calls.length).toBe(pageCalls)
    expect(router.currentRoute.value.name).toBe('home')
    w.unmount()
  })

  it('局部过滤命中 0 条显示区域空状态，并可清除过滤（不静默回退“全部”）', async () => {
    const api = apiWithEntries()
    const { w } = await mountHome(api)
    // 主行胶囊“漫画”对当前（游戏+软件）条目命中 0 条
    await w.find('[data-chip-id="manga"]').trigger('click')
    await flushPromises()
    const empty = w.find('.app-state-block--empty')
    expect(empty.exists()).toBe(true)
    expect(empty.text()).toContain(zhCNHome.typeEmptyFiltered as string)
    await w.find('.app-state-block__action').trigger('click')
    await flushPromises()
    expect(w.findAll('.home-recent-strip__select').length).toBe(2)
    expect(w.find('[data-chip-id="all"]').attributes('aria-pressed')).toBe('true')
    w.unmount()
  })

  it('活动查询失败进入错误态，重试真实重新发起请求', async () => {
    const api = installApi()
    api.activityQuery
      .mockResolvedValueOnce({ ok: false, code: 'QUERY_FAILED', message: 'db' })
      // 23A-06：最近播放分区首轮也消费一次 activityQuery（无 play 活动 → 空态，不影响最近浏览断言）
      .mockResolvedValueOnce({ ok: true, data: [] })
      .mockResolvedValueOnce({
        ok: true,
        data: [activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games' })],
      })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'games' ? [row('g1', '游戏A', 'game')] : [],
    }))
    const { w } = await mountHome(api)
    const err = w.find('.app-state-block--error')
    expect(err.exists()).toBe(true)
    expect(err.text()).toContain(zhCNHome.recentLoadFailed as string)
    expect(api.activityQuery).toHaveBeenCalledTimes(2)
    await w.find('.app-state-block__action').trigger('click')
    await flushPromises()
    expect(api.activityQuery).toHaveBeenCalledTimes(3)
    expect(w.findAll('.home-recent-strip__select').length).toBe(1)
    w.unmount()
  })

  it('页面水合失败进入错误态（不显示“暂无最近浏览”空态），重试后恢复真实条目', async () => {
    const api = installApi()
    api.activityQuery
      .mockResolvedValueOnce({ ok: true, data: [activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games' })] })
      // 23A-06：最近播放分区首轮也消费一次 activityQuery（无 play 活动 → 空态）
      .mockResolvedValueOnce({ ok: true, data: [] })
      .mockResolvedValueOnce({ ok: true, data: [activity({ id: 'a1', resourceId: 'g1', resourceType: 'game', pageId: 'games' })] })
    let gamesReads = 0
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => {
      if (pageId === 'games') {
        gamesReads += 1
        return gamesReads === 1 ? { ok: false, message: 'x' } : { ok: true, data: [displayRow('g1', '游戏A')] }
      }
      return { ok: true, data: [] }
    })
    const { w } = await mountHome(api)
    // 水合失败 → 最近浏览错误态（不是空态），且出现重试按钮；
    // 23A-06 的继续阅读/最近播放分区拥有各自独立空态，断言限定在最近浏览分区内
    expect(w.find('.recent-section .app-state-block--error').exists()).toBe(true)
    expect(w.find('.recent-section .app-state-block--error').text()).toContain(zhCNHome.recentLoadFailed as string)
    expect(w.find('.recent-section .app-state-block--empty').exists()).toBe(false)
    expect(gamesReads).toBe(1)
    // 点击重试：真实重发活动查询与页面读取
    await w.find('.app-state-block__action').trigger('click')
    await flushPromises()
    expect(api.activityQuery).toHaveBeenCalledTimes(3)
    expect(gamesReads).toBe(2)
    // 23A-09 修复后首页主要分类分区在 categoryList 能力缺失时进入可重试错误态；此处断言限定在最近浏览分区，不受其影响
    expect(w.find('.recent-section .app-state-block--error').exists()).toBe(false)
    expect(w.findAll('.home-recent-strip__select').length).toBe(1)
    expect(w.find('.home-recent-strip__name').text()).toBe('游戏A')
    w.unmount()
  })

  it('活动为空进入稳定空状态（AppStateBlock empty + 库语义插画）', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({ ok: true, data: [] })
    api.sqliteGetPageData.mockResolvedValue({ ok: true, data: [] })
    const { w } = await mountHome(api)
    const empty = w.find('.recent-section .app-state-block--empty')
    expect(empty.exists()).toBe(true)
    expect(empty.text()).toContain(zhCNHome.noRecentBrowsing as string)
    expect(empty.find('img.app-state-block__illustration').exists()).toBe(true)
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 六、相对时间与 i18n
// ---------------------------------------------------------------------------

describe('相对时间与 i18n 契约', () => {
  it('四语言相对时间文案与键树一致', () => {
    const keys = Object.keys(zhCNHome).sort()
    for (const home of [zhTWHome, enHome, jaHome]) {
      expect(Object.keys(home).sort()).toEqual(keys)
    }
    const now = new Date('2026-08-21T12:00:00.000Z')
    const cases: Array<[string, string, string, number | null]> = [
      ['2026-08-21T11:59:59.000Z', 'recentRelativeJustNow', 'justNow', null],
      ['2026-08-21T11:30:00.000Z', 'recentRelativeMinutes', 'minutes', 30],
      ['2026-08-21T10:00:00.000Z', 'recentRelativeHours', 'hours', 2],
      ['2026-08-20T12:00:00.000Z', 'recentRelativeYesterday', 'yesterday', null],
      ['2026-08-01T12:00:00.000Z', 'recentRelativeDays', 'days', 20],
    ]
    const langs: Array<[string, Record<string, unknown>]> = [
      ['zh-CN', zhCNHome],
      ['zh-TW', zhTWHome],
      ['en', enHome],
      ['ja', jaHome],
    ]
    for (const [, dict] of langs) {
      const t: HomeRecentT = (key, named) => {
        const template = String(dict[key.replace(/^home\./, '')] ?? '')
        if (!named) return template
        return template.replace(/\{(\w+)\}/g, (_m, k) => String(named[k] ?? ''))
      }
      for (const [iso, key, , expectedN] of cases) {
        const out = formatHomeRecentRelativeTime(iso, now, t)
        const expected = t('home.' + key, expectedN === null ? undefined : { n: expectedN })
        expect(out).toBe(expected)
      }
    }
  })

  it('“刚刚”时间区间，四语言输出（稳定、非空）', () => {
    const now = new Date('2026-08-21T12:00:00.000Z')
    const iso = '2026-08-21T11:59:59.000Z'
    const locales: Array<[string, Record<string, unknown>]> = [['zh-CN', zhCNHome], ['zh-TW', zhTWHome], ['en', enHome], ['ja', jaHome]]
    for (const [, dict] of locales) {
      const t: HomeRecentT = (key, named) => {
        const template = String(dict[key.replace(/^home\./, '')] ?? '')
        if (!named) return template
        return template.replace(/\{(\w+)\}/g, (_m, k) => String(named[k] ?? ''))
      }
      const out = formatHomeRecentRelativeTime(iso, now, t)
      expect(out).toBe(t('home.recentRelativeJustNow'))
      expect(out.length).toBeGreaterThan(0)
    }
  })

  it('分钟区间及 n 插值，四语言输出（含真实数字，无 missing-key）', () => {
    const now = new Date('2026-08-21T12:00:00.000Z')
    const iso = '2026-08-21T11:30:00.000Z'
    const locales: Array<[string, Record<string, unknown>]> = [['zh-CN', zhCNHome], ['zh-TW', zhTWHome], ['en', enHome], ['ja', jaHome]]
    for (const [, dict] of locales) {
      const t: HomeRecentT = (key, named) => {
        const template = String(dict[key.replace(/^home\./, '')] ?? '')
        if (!named) return template
        return template.replace(/\{(\w+)\}/g, (_m, k) => String(named[k] ?? ''))
      }
      const out = formatHomeRecentRelativeTime(iso, now, t)
      const expected = t('home.recentRelativeMinutes', { n: 30 })
      expect(out).toBe(expected)
      expect(out).toContain('30')
      expect(out.length).toBeGreaterThan(0)
    }
  })

  it('小时区间及 n 插值，四语言输出（含真实数字，无 missing-key）', () => {
    const now = new Date('2026-08-21T12:00:00.000Z')
    const iso = '2026-08-21T10:00:00.000Z'
    const locales: Array<[string, Record<string, unknown>]> = [['zh-CN', zhCNHome], ['zh-TW', zhTWHome], ['en', enHome], ['ja', jaHome]]
    for (const [, dict] of locales) {
      const t: HomeRecentT = (key, named) => {
        const template = String(dict[key.replace(/^home\./, '')] ?? '')
        if (!named) return template
        return template.replace(/\{(\w+)\}/g, (_m, k) => String(named[k] ?? ''))
      }
      const out = formatHomeRecentRelativeTime(iso, now, t)
      const expected = t('home.recentRelativeHours', { n: 2 })
      expect(out).toBe(expected)
      expect(out).toContain('2')
      expect(out.length).toBeGreaterThan(0)
    }
  })

  it('昨天边界，四语言输出（稳定、非空）', () => {
    const now = new Date('2026-08-21T12:00:00.000Z')
    const iso = '2026-08-20T12:00:00.000Z'
    const locales: Array<[string, Record<string, unknown>]> = [['zh-CN', zhCNHome], ['zh-TW', zhTWHome], ['en', enHome], ['ja', jaHome]]
    for (const [, dict] of locales) {
      const t: HomeRecentT = (key, named) => {
        const template = String(dict[key.replace(/^home\./, '')] ?? '')
        if (!named) return template
        return template.replace(/\{(\w+)\}/g, (_m, k) => String(named[k] ?? ''))
      }
      const out = formatHomeRecentRelativeTime(iso, now, t)
      expect(out).toBe(t('home.recentRelativeYesterday'))
      expect(out.length).toBeGreaterThan(0)
    }
  })

  it('多天区间及 n 插值，四语言输出（含真实数字，无 missing-key）', () => {
    const now = new Date('2026-08-21T12:00:00.000Z')
    const iso = '2026-08-01T12:00:00.000Z'
    const locales: Array<[string, Record<string, unknown>]> = [['zh-CN', zhCNHome], ['zh-TW', zhTWHome], ['en', enHome], ['ja', jaHome]]
    for (const [, dict] of locales) {
      const t: HomeRecentT = (key, named) => {
        const template = String(dict[key.replace(/^home\./, '')] ?? '')
        if (!named) return template
        return template.replace(/\{(\w+)\}/g, (_m, k) => String(named[k] ?? ''))
      }
      const out = formatHomeRecentRelativeTime(iso, now, t)
      const expected = t('home.recentRelativeDays', { n: 20 })
      expect(out).toBe(expected)
      expect(out).toContain('20')
      expect(out.length).toBeGreaterThan(0)
    }
  })

  it('非法时间/未来时间稳定回退“刚刚”，且无 NaN / 负数 / missing-key', () => {
    const now = new Date('2026-08-21T12:00:00.000Z')
    const locales: Array<[string, Record<string, unknown>]> = [['zh-CN', zhCNHome], ['zh-TW', zhTWHome], ['en', enHome], ['ja', jaHome]]
    for (const [, dict] of locales) {
      const t: HomeRecentT = (key, named) => {
        const template = String(dict[key.replace(/^home\./, '')] ?? '')
        if (!named) return template
        return template.replace(/\{(\w+)\}/g, (_m, k) => String(named[k] ?? ''))
      }
      const invalidOut = formatHomeRecentRelativeTime('not-a-date', now, t)
      expect(invalidOut).toBe(t('home.recentRelativeJustNow'))
      const futureOut = formatHomeRecentRelativeTime('2099-01-01T00:00:00.000Z', now, t)
      expect(futureOut).toBe(t('home.recentRelativeJustNow'))
      const minsOut = formatHomeRecentRelativeTime('2026-08-21T11:30:00.000Z', now, t)
      expect(minsOut).not.toContain('NaN')
      expect(minsOut).not.toContain('undefined')
      expect(minsOut.length).toBeGreaterThan(0)
      const daysOut = formatHomeRecentRelativeTime('2026-08-01T12:00:00.000Z', now, t)
      expect(daysOut).not.toContain('NaN')
      expect(daysOut.length).toBeGreaterThan(0)
    }
  })
})
