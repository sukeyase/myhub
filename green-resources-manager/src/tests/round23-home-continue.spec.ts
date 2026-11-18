/**
 * 第23阶段 23A-06｜首页继续阅读与最近播放入口 — 定向测试
 *
 * 覆盖（对应任务目标 1～34）：
 * 继续阅读：
 *   1. 每轮恰好一次 sqliteGetPageData('novels')，且不从活动结果筛选小说；
 *   2. readProgress：缺失 / 0 / 小数 / 99.9 / 100 / 100.1 / -1 / NaN / Infinity / 字符串；
 *   3. currentPage：有效正整数 / 0 / 负数 / 小数 / 超上限 / 字符串 / NaN / Infinity；
 *   4. readProgress 缺失或 0 时允许 currentPage 兜底；非法时不得绕过；
 *   5. 裸值与 {value:...} 两种字段形状；
 *   6. visitedSessions 缺失与非法时间视为最旧；
 *   7. 三级稳定排序（时间 → 进度 → id）；
 *   8. 默认最多 6 项（命名常量）；
 *   9. 查看全部进入既有小说资源页路由；
 *  10. API 缺失 / ok:false / 抛错 / 非数组进入错误态；重试真实重发（次数 +1）；
 *  11. 旧代次晚到不覆盖；卸载后成功/失败/异常晚到零写入；
 * 最近播放：
 *  12. activityQuery 只传合法 filter（limit），不传虚构 action；
 *  13. 只保留 action === play；view/open/read 不进入；
 *  14. 多 pageId 每页每轮恰读取一次；同一资源重复 play 只保留最新；
 *  15. 活动身份是 canonicalType 权威来源；水合 JSON 缺失/冲突不覆盖；
 *  16. 已删除资源计入 skipped；页面读取失败进入错误态且不计删除 skipped；
 *  17. 重试真实重发 activityQuery 与页面读取；无 play 活动稳定空态；
 *  18. 旧代次与卸载晚到零写入；
 * 组件与集成：
 *  19. 点击只发 select；播放/启动/视频窗口/GlobalAudioPlayer/activityAdd/保存相关调用全为 0；
 *  20. 最近播放 UI 与 i18n 无续播语义、进度条、百分比或时间点；
 *  21. 四语言键树一致；两个分区状态独立；新增代码零类型逃逸。
 *
 * 全部测试只访问 mock electronAPI / 内存 i18n / 内存 router，不访问真实 SaveData 或真实 database.db。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  useHomeContinueEntries,
  HOME_CONTINUE_READING_DISPLAY_COUNT,
  HOME_RECENT_PLAY_DISPLAY_COUNT,
  HOME_RECENT_PLAY_ACTIVITY_LIMIT,
  HOME_CONTINUE_READING_PAGE_ID,
  HOME_CONTINUE_UNAVAILABLE,
  HOME_CONTINUE_LOAD_FAILED,
  HOME_PLAY_QUERY_UNAVAILABLE,
  HOME_PLAY_QUERY_FAILED,
  HOME_PLAY_HYDRATION_FAILED,
} from '../composables/useHomeContinueEntries'
import type { HomeContinueReadingEntry, HomeRecentPlayEntry } from '../composables/useHomeContinueEntries'
import HomeContinueSection from '../components/home/HomeContinueSection.vue'
import HomeView from '../pages/HomeView.vue'
import i18n, { setLanguage, getCurrentLanguage } from '../locales'
import zhCNHome from '../locales/zh-CN/home.json'
import zhTWHome from '../locales/zh-TW/home.json'
import enHome from '../locales/en/home.json'
import jaHome from '../locales/ja/home.json'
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

/** 活动行工厂（默认 play 活动，合法值）。 */
function activity(overrides: Partial<ResourceActivity> = {}): ResourceActivity {
  return {
    id: 'act-1',
    resourceId: 'n1',
    resourceType: 'novel',
    pageId: 'novels',
    action: 'play',
    occurredAt: '2026-08-21T10:00:00.000Z',
    ...overrides,
  }
}

/** 小说资源行工厂（sqliteGetPageData 返回的 jsonData 展开形状）。 */
function novelRow(id: string, name: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id, name, resourceType: 'novel', ...extra }
}

interface ContinueApiMock {
  activityQuery: ReturnType<typeof vi.fn>
  sqliteGetPageData: ReturnType<typeof vi.fn>
  recommendQuery?: ReturnType<typeof vi.fn>
  activityAdd?: ReturnType<typeof vi.fn>
  sqliteSaveResource?: ReturnType<typeof vi.fn>
  sqliteSavePageResources?: ReturnType<typeof vi.fn>
  openVideoWindow?: ReturnType<typeof vi.fn>
  launchGame?: ReturnType<typeof vi.fn>
  openExternal?: ReturnType<typeof vi.fn>
  openFileFolder?: ReturnType<typeof vi.fn>
  updateNovelReadingState?: ReturnType<typeof vi.fn>
}

function installApi(): ContinueApiMock {
  const api: ContinueApiMock = {
    activityQuery: vi.fn(),
    sqliteGetPageData: vi.fn(),
    recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'x' } })),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    openVideoWindow: vi.fn(async () => ({ success: true })),
    launchGame: vi.fn(async () => ({ success: true })),
    openExternal: vi.fn(async () => ({ success: true })),
    openFileFolder: vi.fn(async () => ({ success: true })),
    updateNovelReadingState: vi.fn(async () => ({ ok: true })),
  }
  vi.stubGlobal('electronAPI', api)
  return api
}

function makeHomeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div class="stub-home" />' } },
      { path: '/novels', name: 'novels', component: { template: '<div class="stub-novels" />' } },
      { path: '/recent', name: 'recent', component: { template: '<div class="stub-recent" />' } },
      { path: '/search', name: 'search', component: { template: '<div class="stub-search" />' } },
    ],
  })
}

async function mountHome(api: ContinueApiMock) {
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

function makeReadingEntry(overrides: Partial<HomeContinueReadingEntry> = {}): HomeContinueReadingEntry {
  return {
    kind: 'continueReading',
    key: 'novels::novel::n1',
    resourceId: 'n1',
    pageId: 'novels',
    canonicalType: 'novel',
    name: '小说A',
    cover: '',
    format: 'TXT',
    progressKind: 'percent',
    readProgress: 42,
    currentPage: null,
    currentChapter: null,
    lastVisitedAt: '',
    ...overrides,
  }
}

function makePlayEntry(overrides: Partial<HomeRecentPlayEntry> = {}): HomeRecentPlayEntry {
  return {
    kind: 'recentPlay',
    key: 'videos::video::v1',
    activityId: 'act-1',
    resourceId: 'v1',
    canonicalType: 'video',
    pageId: 'videos',
    occurredAt: '2026-08-21T10:00:00.000Z',
    name: '视频A',
    cover: '',
    format: 'MP4',
    typeLabelKey: 'home.typeVideo',
    iconKey: 'video',
    ...overrides,
  }
}

function emptySectionProps() {
  return {
    readingEntries: [] as HomeContinueReadingEntry[],
    readingLoading: false,
    readingError: '',
    playEntries: [] as HomeRecentPlayEntry[],
    playLoading: false,
    playError: '',
    selectedReadingKey: '',
    selectedPlayKey: '',
  }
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
// 一、继续阅读：数据入口与进度合法性
// ---------------------------------------------------------------------------

describe('useHomeContinueEntries — 继续阅读数据入口与进度合法性', () => {
  it('每轮恰好调用一次 sqliteGetPageData("novels")，且不从活动结果筛选小说', async () => {
    const api = installApi()
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'novels' ? [novelRow('n1', '小说A', { readProgress: 42 })] : [],
    }))
    const continueEntries = useHomeContinueEntries()
    await continueEntries.continueReading.load()
    const novelsCalls = api.sqliteGetPageData.mock.calls.filter((c) => String(c[0]) === HOME_CONTINUE_READING_PAGE_ID)
    expect(novelsCalls.length).toBe(1)
    expect(api.activityQuery).not.toHaveBeenCalled()
    expect(continueEntries.continueReading.entries.value.map((e) => e.resourceId)).toEqual(['n1'])
    continueEntries.dispose()
  })

  it('readProgress 合法性矩阵：缺失/0/小数/99.9/100/100.1/-1/NaN/Infinity/字符串', async () => {
    const api = installApi()
    api.sqliteGetPageData.mockResolvedValue({
      ok: true,
      data: [
        novelRow('a', '缺失', {}),
        novelRow('b', '零', { readProgress: 0, currentPage: 5 }),
        novelRow('c', '小数', { readProgress: 42.5 }),
        novelRow('d', '99.9', { readProgress: 99.9 }),
        novelRow('e', '100', { readProgress: 100 }),
        novelRow('f', '100.1', { readProgress: 100.1 }),
        novelRow('g', '-1', { readProgress: -1 }),
        novelRow('h', 'NaN', { readProgress: NaN }),
        novelRow('i', 'Infinity', { readProgress: Infinity }),
        novelRow('j', '字符串', { readProgress: '45' }),
      ],
    })
    const continueEntries = useHomeContinueEntries()
    await continueEntries.continueReading.load()
    const entries = continueEntries.continueReading.entries.value
    // 排序：无 visitedSessions → 全部最旧；readProgress 降序 → d(99.9) c(42.5) b(0)
    expect(entries.map((e) => e.resourceId)).toEqual(['d', 'c', 'b'])
    expect(entries[0].progressKind).toBe('percent')
    expect(entries[0].readProgress).toBe(99.9)
    expect(entries[1].readProgress).toBe(42.5)
    expect(entries[2].progressKind).toBe('page')
    expect(entries[2].currentPage).toBe(5)
    // 非法：a(缺失) f(100.1) g(-1) h(NaN) i(Infinity) j(字符串)；100 视为已读完排除但不计非法
    expect(continueEntries.continueReading.skippedInvalid.value).toBe(6)
    continueEntries.dispose()
  })

  it('currentPage 合法性矩阵：有效正整数/0/负数/小数/超上限/字符串/NaN/Infinity', async () => {
    const api = installApi()
    api.sqliteGetPageData.mockResolvedValue({
      ok: true,
      data: [
        novelRow('a', '有效', { currentPage: 12 }),
        novelRow('b', '零', { currentPage: 0 }),
        novelRow('c', '负数', { currentPage: -3 }),
        novelRow('d', '小数', { currentPage: 3.5 }),
        novelRow('e', '超上限', { currentPage: 100000001 }),
        novelRow('f', '字符串', { currentPage: '10' }),
        novelRow('g', 'NaN', { currentPage: NaN }),
        novelRow('h', 'Infinity', { currentPage: Infinity }),
      ],
    })
    const continueEntries = useHomeContinueEntries()
    await continueEntries.continueReading.load()
    const entries = continueEntries.continueReading.entries.value
    expect(entries.map((e) => e.resourceId)).toEqual(['a'])
    expect(entries[0].progressKind).toBe('page')
    expect(entries[0].currentPage).toBe(12)
    expect(continueEntries.continueReading.skippedInvalid.value).toBe(7)
    continueEntries.dispose()
  })

  it('readProgress 缺失或为 0 时允许以 currentPage 兜底', async () => {
    const api = installApi()
    api.sqliteGetPageData.mockResolvedValue({
      ok: true,
      data: [
        novelRow('a', '缺失rp', { currentPage: 8 }),
        novelRow('b', 'rp为零', { readProgress: 0, currentPage: 99 }),
      ],
    })
    const continueEntries = useHomeContinueEntries()
    await continueEntries.continueReading.load()
    const entries = continueEntries.continueReading.entries.value
    expect(entries.map((e) => e.resourceId)).toEqual(['a', 'b'])
    expect(entries.every((e) => e.progressKind === 'page')).toBe(true)
    expect(entries[0].currentPage).toBe(8)
    expect(entries[1].currentPage).toBe(99)
    continueEntries.dispose()
  })

  it('readProgress 非法时不得以 currentPage 绕过非法状态', async () => {
    const api = installApi()
    api.sqliteGetPageData.mockResolvedValue({
      ok: true,
      data: [
        novelRow('a', '负数', { readProgress: -5, currentPage: 12 }),
        novelRow('b', '超限', { readProgress: 200, currentPage: 12 }),
        novelRow('c', '字符串', { readProgress: 'abc', currentPage: 12 }),
        novelRow('d', 'NaN', { readProgress: NaN, currentPage: 12 }),
        novelRow('e', 'Infinity', { readProgress: Infinity, currentPage: 12 }),
      ],
    })
    const continueEntries = useHomeContinueEntries()
    await continueEntries.continueReading.load()
    expect(continueEntries.continueReading.entries.value).toEqual([])
    expect(continueEntries.continueReading.skippedInvalid.value).toBe(5)
    continueEntries.dispose()
  })

  it('readProgress/currentPage/visitedSessions 兼容裸值与 {value:...} 两种字段形状', async () => {
    const api = installApi()
    api.sqliteGetPageData.mockResolvedValue({
      ok: true,
      data: [
        novelRow('a', '裸值', { readProgress: 42, visitedSessions: ['2026-08-20T10:00:00.000Z'] }),
        novelRow('b', '对象值', { readProgress: { value: 55 }, currentPage: { value: 3 }, visitedSessions: { value: ['2026-08-21T10:00:00.000Z'] } }),
        novelRow('c', '对象currentPage', { currentPage: { value: 7 } }),
      ],
    })
    const continueEntries = useHomeContinueEntries()
    await continueEntries.continueReading.load()
    const entries = continueEntries.continueReading.entries.value
    // 排序：visited 降序 → b(08-21) a(08-20) c(无)
    expect(entries.map((e) => e.resourceId)).toEqual(['b', 'a', 'c'])
    expect(entries[0].readProgress).toBe(55)
    expect(entries[1].readProgress).toBe(42)
    expect(entries[2].progressKind).toBe('page')
    expect(entries[2].currentPage).toBe(7)
    continueEntries.dispose()
  })
})

// ---------------------------------------------------------------------------
// 二、继续阅读：排序、上限、错误、重试、代次与卸载
// ---------------------------------------------------------------------------

describe('useHomeContinueEntries — 继续阅读排序、上限、错误与异步门禁', () => {
  it('visitedSessions 缺失或含非法时间视为最旧（不伪造时间）', async () => {
    const api = installApi()
    api.sqliteGetPageData.mockResolvedValue({
      ok: true,
      data: [
        novelRow('a', '有合法时间', { readProgress: 10, visitedSessions: ['2026-08-20T10:00:00.000Z'] }),
        novelRow('b', '缺失', { readProgress: 20 }),
        novelRow('c', '含非法项', { readProgress: 30, visitedSessions: ['not-a-date', '2026-08-19T00:00:00.000Z'] }),
        novelRow('d', '非法末项', { readProgress: 40, visitedSessions: ['2026-08-18T00:00:00.000Z', 'garbage'] }),
      ],
    })
    const continueEntries = useHomeContinueEntries()
    await continueEntries.continueReading.load()
    const entries = continueEntries.continueReading.entries.value
    expect(entries.map((e) => e.resourceId)).toEqual(['a', 'c', 'd', 'b'])
    expect(entries[0].lastVisitedAt).toBe('2026-08-20T10:00:00.000Z')
    expect(entries[1].lastVisitedAt).toBe('2026-08-19T00:00:00.000Z')
    expect(entries[2].lastVisitedAt).toBe('2026-08-18T00:00:00.000Z')
    expect(entries[3].lastVisitedAt).toBe('')
    continueEntries.dispose()
  })

  it('三级稳定排序：visitedSessions 末项时间 → readProgress → id 升序', async () => {
    const api = installApi()
    api.sqliteGetPageData.mockResolvedValue({
      ok: true,
      data: [
        novelRow('z', 'Z', { readProgress: 50, visitedSessions: ['2026-08-21T00:00:00.000Z'] }),
        novelRow('a', 'A', { readProgress: 50, visitedSessions: ['2026-08-21T00:00:00.000Z'] }),
        novelRow('m', 'M', { readProgress: 80, visitedSessions: ['2026-08-21T00:00:00.000Z'] }),
        novelRow('t', 'T', { readProgress: 90, visitedSessions: ['2026-08-22T00:00:00.000Z'] }),
      ],
    })
    const continueEntries = useHomeContinueEntries()
    await continueEntries.continueReading.load()
    expect(continueEntries.continueReading.entries.value.map((e) => e.resourceId)).toEqual(['t', 'm', 'a', 'z'])
    continueEntries.dispose()
  })

  it('默认最多显示 HOME_CONTINUE_READING_DISPLAY_COUNT=6 项（命名常量）', async () => {
    expect(HOME_CONTINUE_READING_DISPLAY_COUNT).toBe(6)
    const api = installApi()
    const rows = Array.from({ length: 9 }, (_, i) => novelRow('n' + (i + 1), '小说' + (i + 1), { readProgress: i + 1 }))
    api.sqliteGetPageData.mockResolvedValue({ ok: true, data: rows })
    const continueEntries = useHomeContinueEntries()
    await continueEntries.continueReading.load()
    expect(continueEntries.continueReading.entries.value.length).toBe(6)
    continueEntries.dispose()
  })

  it('查看全部发出 view-all-novels 事件（组件不自行导航，路由由 HomeView 负责）', async () => {
    const w = mount(HomeContinueSection, {
      props: emptySectionProps(),
      global: { plugins: [i18n] },
    })
    await w.find('.home-continue-section__view-all').trigger('click')
    const emitted = w.emitted('view-all-novels')
    expect(emitted).toBeTruthy()
    expect(emitted!.length).toBe(1)
    w.unmount()
  })

  it('sqliteGetPageData API 缺失 → CONTINUE_UNAVAILABLE 错误态', async () => {
    vi.stubGlobal('electronAPI', {
      recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
    })
    const continueEntries = useHomeContinueEntries()
    await continueEntries.continueReading.load()
    expect(continueEntries.continueReading.error.value).toBe(HOME_CONTINUE_UNAVAILABLE)
    expect(continueEntries.continueReading.loading.value).toBe(false)
    continueEntries.dispose()
  })

  it('ok:false / IPC 抛错 / data 非数组 → CONTINUE_LOAD_FAILED 错误态', async () => {
    const api = installApi()
    api.sqliteGetPageData.mockResolvedValue({ ok: false, message: 'db' })
    const c1 = useHomeContinueEntries()
    await c1.continueReading.load()
    expect(c1.continueReading.error.value).toBe(HOME_CONTINUE_LOAD_FAILED)
    c1.dispose()

    const api2 = installApi()
    api2.sqliteGetPageData.mockRejectedValue(new Error('boom'))
    const c2 = useHomeContinueEntries()
    await c2.continueReading.load()
    expect(c2.continueReading.error.value).toBe(HOME_CONTINUE_LOAD_FAILED)
    c2.dispose()

    const api3 = installApi()
    api3.sqliteGetPageData.mockResolvedValue({ ok: true, data: 'not-an-array' })
    const c3 = useHomeContinueEntries()
    await c3.continueReading.load()
    expect(c3.continueReading.error.value).toBe(HOME_CONTINUE_LOAD_FAILED)
    c3.dispose()
  })

  it('重试真实重新调用 sqliteGetPageData("novels")（次数 +1）', async () => {
    const api = installApi()
    api.sqliteGetPageData
      .mockResolvedValueOnce({ ok: false, message: 'db' })
      .mockResolvedValueOnce({ ok: true, data: [novelRow('n1', '小说A', { readProgress: 42 })] })
    const continueEntries = useHomeContinueEntries()
    await continueEntries.continueReading.load()
    expect(continueEntries.continueReading.error.value).toBe(HOME_CONTINUE_LOAD_FAILED)
    expect(api.sqliteGetPageData.mock.calls.filter((c) => String(c[0]) === HOME_CONTINUE_READING_PAGE_ID).length).toBe(1)
    await continueEntries.continueReading.retry()
    expect(api.sqliteGetPageData.mock.calls.filter((c) => String(c[0]) === HOME_CONTINUE_READING_PAGE_ID).length).toBe(2)
    expect(continueEntries.continueReading.error.value).toBe('')
    expect(continueEntries.continueReading.entries.value.map((e) => e.resourceId)).toEqual(['n1'])
    continueEntries.dispose()
  })

  it('旧代次晚到结果不覆盖新代次结果', async () => {
    const api = installApi()
    const slow = deferred<unknown>()
    api.sqliteGetPageData
      .mockImplementationOnce(() => slow.promise)
      .mockResolvedValueOnce({ ok: true, data: [novelRow('n2', '新小说', { readProgress: 10 })] })
    const continueEntries = useHomeContinueEntries()
    const first = continueEntries.continueReading.load()
    await flushPromises()
    const second = continueEntries.continueReading.load()
    await second
    expect(continueEntries.continueReading.entries.value.map((e) => e.resourceId)).toEqual(['n2'])
    slow.resolve({ ok: true, data: [novelRow('n1', '旧小说', { readProgress: 99 })] })
    await first
    expect(continueEntries.continueReading.entries.value.map((e) => e.resourceId)).toEqual(['n2'])
    continueEntries.dispose()
  })

  it('卸载后成功、失败、异常晚到均零写入', async () => {
    const api = installApi()
    const successLate = deferred<unknown>()
    const failLate = deferred<unknown>()
    const throwLate = deferred<unknown>()
    api.sqliteGetPageData
      .mockImplementationOnce(() => successLate.promise)
      .mockImplementationOnce(() => failLate.promise)
      .mockImplementationOnce(() => throwLate.promise)
    const continueEntries = useHomeContinueEntries()
    const p1 = continueEntries.continueReading.load()
    await flushPromises()
    const p2 = continueEntries.continueReading.load()
    await flushPromises()
    const p3 = continueEntries.continueReading.load()
    await flushPromises()
    continueEntries.dispose()
    successLate.resolve({ ok: true, data: [novelRow('n1', 'A', { readProgress: 1 })] })
    failLate.resolve({ ok: false, message: 'x' })
    throwLate.reject(new Error('boom'))
    await Promise.all([p1, p2, p3])
    expect(continueEntries.continueReading.entries.value).toEqual([])
    expect(continueEntries.continueReading.error.value).toBe('')
    expect(continueEntries.continueReading.skippedInvalid.value).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// 三、最近播放：数据入口、水合与异步门禁
// ---------------------------------------------------------------------------

describe('useHomeContinueEntries — 最近播放数据入口与水合', () => {
  it('activityQuery 只传合法 ActivityQueryFilter（limit），不传虚构 action', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({ ok: true, data: [activity()] })
    api.sqliteGetPageData.mockResolvedValue({ ok: true, data: [novelRow('n1', '小说A')] })
    const continueEntries = useHomeContinueEntries()
    await continueEntries.recentPlay.load()
    expect(api.activityQuery).toHaveBeenCalledTimes(1)
    const arg = api.activityQuery.mock.calls[0][0] as Record<string, unknown>
    expect(arg).toEqual({ limit: HOME_RECENT_PLAY_ACTIVITY_LIMIT })
    expect('action' in arg).toBe(false)
    continueEntries.dispose()
  })

  it('只保留 action === play 的活动', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [
        activity({ id: 'a1', resourceId: 'n1', action: 'play' }),
        activity({ id: 'a2', resourceId: 'n2', action: 'view' }),
        activity({ id: 'a3', resourceId: 'n3', action: 'read' }),
        activity({ id: 'a4', resourceId: 'n4', action: 'open' }),
      ],
    })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'novels'
        ? [novelRow('n1', '小说A'), novelRow('n2', '小说B'), novelRow('n3', '小说C'), novelRow('n4', '小说D')]
        : [],
    }))
    const continueEntries = useHomeContinueEntries()
    await continueEntries.recentPlay.load()
    expect(continueEntries.recentPlay.entries.value.map((e) => e.resourceId)).toEqual(['n1'])
    continueEntries.dispose()
  })

  it('view/open/read 活动不进入最近播放（无 play → 稳定空态）', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [
        activity({ id: 'a1', resourceId: 'n1', action: 'view' }),
        activity({ id: 'a2', resourceId: 'n2', action: 'open' }),
        activity({ id: 'a3', resourceId: 'n3', action: 'read' }),
      ],
    })
    const continueEntries = useHomeContinueEntries()
    await continueEntries.recentPlay.load()
    expect(continueEntries.recentPlay.entries.value).toEqual([])
    expect(continueEntries.recentPlay.loading.value).toBe(false)
    expect(continueEntries.recentPlay.error.value).toBe('')
    continueEntries.dispose()
  })

  it('多 pageId 最近播放水合：每个 pageId 每轮恰读取一次', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [
        activity({ id: 'a1', resourceId: 'v1', resourceType: 'video', pageId: 'videos', action: 'play' }),
        activity({ id: 'a2', resourceId: 'g1', resourceType: 'game', pageId: 'games', action: 'play' }),
      ],
    })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'videos'
        ? [{ id: 'v1', name: '视频A', resourceType: 'video' }]
        : pageId === 'games'
          ? [{ id: 'g1', name: '游戏A', resourceType: 'game' }]
          : [],
    }))
    const continueEntries = useHomeContinueEntries()
    await continueEntries.recentPlay.load()
    const pageCalls = api.sqliteGetPageData.mock.calls.map((c) => String(c[0]))
    expect(pageCalls.filter((p) => p === 'videos').length).toBe(1)
    expect(pageCalls.filter((p) => p === 'games').length).toBe(1)
    expect(continueEntries.recentPlay.entries.value.map((e) => e.resourceId)).toEqual(['v1', 'g1'])
    continueEntries.dispose()
  })

  it('活动行 resourceType 规范化结果是权威 canonicalType；水合 JSON 冲突类型不覆盖', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [activity({ id: 'a1', resourceId: 'sw1', resourceType: 'software', pageId: 'software', action: 'play' })],
    })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'software' ? [{ id: 'sw1', name: '软件B', resourceType: 'video' }] : [],
    }))
    const continueEntries = useHomeContinueEntries()
    await continueEntries.recentPlay.load()
    const entries = continueEntries.recentPlay.entries.value
    expect(entries.length).toBe(1)
    expect(entries[0].canonicalType).toBe('software')
    expect(entries[0].key).toBe('software::software::sw1')
    expect(entries[0].typeLabelKey).toBe('home.typeSoftware')
    expect(entries[0].iconKey).toBe('software')
    continueEntries.dispose()
  })

  it('水合 JSON 缺少 resourceType 时活动身份仍保持（不读取水合行类型覆盖）', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [activity({ id: 'a1', resourceId: 'sw1', resourceType: 'software', pageId: 'software', action: 'play' })],
    })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'software' ? [{ id: 'sw1', name: '软件B', coverPath: 'c:/c.png', resourcePath: 'C:\\a\\b.exe' }] : [],
    }))
    const continueEntries = useHomeContinueEntries()
    await continueEntries.recentPlay.load()
    const entries = continueEntries.recentPlay.entries.value
    expect(entries.length).toBe(1)
    expect(entries[0].canonicalType).toBe('software')
    expect(entries[0].name).toBe('软件B')
    expect(entries[0].format).toBe('EXE')
    continueEntries.dispose()
  })

  it('活动指向已删除资源：该项不显示、计入 skipped、不伪造名称或对象', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [activity({ id: 'a1', resourceId: 'gone', action: 'play' })],
    })
    api.sqliteGetPageData.mockResolvedValue({ ok: true, data: [] })
    const continueEntries = useHomeContinueEntries()
    await continueEntries.recentPlay.load()
    expect(continueEntries.recentPlay.entries.value).toEqual([])
    expect(continueEntries.recentPlay.skipped.value).toBe(1)
    continueEntries.dispose()
  })

  it('页面读取失败进入错误态：不得冒充已删除 skipped 或空状态', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [activity({ id: 'a1', resourceId: 'n1', action: 'play' })],
    })
    api.sqliteGetPageData.mockResolvedValue({ ok: false, message: 'db' })
    const continueEntries = useHomeContinueEntries()
    await continueEntries.recentPlay.load()
    expect(continueEntries.recentPlay.error.value).toBe(HOME_PLAY_HYDRATION_FAILED)
    expect(continueEntries.recentPlay.entries.value).toEqual([])
    expect(continueEntries.recentPlay.skipped.value).toBe(0)
    continueEntries.dispose()
  })

  it('activityQuery 抛错 → PLAY_QUERY_FAILED；API 缺失 → PLAY_QUERY_UNAVAILABLE', async () => {
    const api = installApi()
    api.activityQuery.mockRejectedValue(new Error('boom'))
    const c1 = useHomeContinueEntries()
    await c1.recentPlay.load()
    expect(c1.recentPlay.error.value).toBe(HOME_PLAY_QUERY_FAILED)
    c1.dispose()

    vi.stubGlobal('electronAPI', {
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
      recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
    })
    const c2 = useHomeContinueEntries()
    await c2.recentPlay.load()
    expect(c2.recentPlay.error.value).toBe(HOME_PLAY_QUERY_UNAVAILABLE)
    c2.dispose()
  })

  it('重试真实重新调用 activityQuery 与页面读取', async () => {
    const api = installApi()
    api.activityQuery
      .mockResolvedValueOnce({ ok: true, data: [activity({ id: 'a1', resourceId: 'n1', action: 'play' })] })
      .mockResolvedValueOnce({ ok: true, data: [activity({ id: 'a1', resourceId: 'n1', action: 'play' })] })
    let reads = 0
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => {
      if (pageId === 'novels') {
        reads += 1
        return reads === 1 ? { ok: false, message: 'x' } : { ok: true, data: [novelRow('n1', '小说A')] }
      }
      return { ok: true, data: [] }
    })
    const continueEntries = useHomeContinueEntries()
    await continueEntries.recentPlay.load()
    expect(continueEntries.recentPlay.error.value).toBe(HOME_PLAY_HYDRATION_FAILED)
    expect(api.activityQuery).toHaveBeenCalledTimes(1)
    expect(reads).toBe(1)
    await continueEntries.recentPlay.retry()
    expect(api.activityQuery).toHaveBeenCalledTimes(2)
    expect(reads).toBe(2)
    expect(continueEntries.recentPlay.error.value).toBe('')
    expect(continueEntries.recentPlay.entries.value.map((e) => e.resourceId)).toEqual(['n1'])
    continueEntries.dispose()
  })

  it('同一资源重复 play 活动只保留最新一项', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [
        activity({ id: 'a2', resourceId: 'n1', action: 'play', occurredAt: '2026-08-21T12:00:00.000Z' }),
        activity({ id: 'a1', resourceId: 'n1', action: 'play', occurredAt: '2026-08-20T10:00:00.000Z' }),
      ],
    })
    api.sqliteGetPageData.mockResolvedValue({ ok: true, data: [novelRow('n1', '小说A')] })
    const continueEntries = useHomeContinueEntries()
    await continueEntries.recentPlay.load()
    expect(continueEntries.recentPlay.entries.value.length).toBe(1)
    expect(continueEntries.recentPlay.entries.value[0].activityId).toBe('a2')
    continueEntries.dispose()
  })

  it('最近播放默认最多显示 HOME_RECENT_PLAY_DISPLAY_COUNT=6 项（命名常量）', async () => {
    expect(HOME_RECENT_PLAY_DISPLAY_COUNT).toBe(6)
    const api = installApi()
    const acts = Array.from({ length: 8 }, (_, i) =>
      activity({ id: 'a' + (i + 1), resourceId: 'n' + (i + 1), pageId: 'novels', action: 'play', occurredAt: '2026-08-21T0' + (i + 1) + ':00:00.000Z' }),
    )
    api.activityQuery.mockResolvedValue({ ok: true, data: acts })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'novels' ? Array.from({ length: 8 }, (_, i) => novelRow('n' + (i + 1), '小说' + (i + 1))) : [],
    }))
    const continueEntries = useHomeContinueEntries()
    await continueEntries.recentPlay.load()
    expect(continueEntries.recentPlay.entries.value.length).toBe(6)
    continueEntries.dispose()
  })

  // ---- ACCEPT-054 修复回归：已删除条目补位（水合候选不受展示上限截断） ----

  it('补位 A：前 6 条候选指向已删除资源，第 7 条可水合（候选先去重完整、水合后再截取）', async () => {
    const api = installApi()
    // 7 条去重 play 活动，按 occurredAt DESC
    const acts = Array.from({ length: 7 }, (_, i) =>
      activity({ id: 'a' + (i + 1), resourceId: 'n' + (i + 1), pageId: 'novels', action: 'play', occurredAt: '2026-08-21T0' + (i + 1) + ':00:00.000Z' }),
    )
    api.activityQuery.mockResolvedValue({ ok: true, data: acts })
    // 页面索引只包含第 7 条资源（前 6 条已删除）
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'novels' ? [novelRow('n7', '小说G')] : [],
    }))
    const continueEntries = useHomeContinueEntries()
    await continueEntries.recentPlay.load()
    // 第 7 条补位成功
    expect(continueEntries.recentPlay.entries.value.map((e) => e.resourceId)).toEqual(['n7'])
    // skipped 正确统计前 6 条已删除
    expect(continueEntries.recentPlay.skipped.value).toBe(6)
    // 对应 pageId 每轮仍只读取一次
    expect(api.sqliteGetPageData.mock.calls.filter((c) => String(c[0]) === 'novels').length).toBe(1)
    continueEntries.dispose()
  })

  it('补位 B：混合场景——早期候选含删除项，后续有效项按原活动顺序补足至 6 项且不超过 6 项', async () => {
    const api = installApi()
    const acts = [
      activity({ id: 'a1', resourceId: 'n1', action: 'play', occurredAt: '2026-08-21T09:00:00.000Z' }),
      activity({ id: 'a2', resourceId: 'n2', action: 'play', occurredAt: '2026-08-21T08:00:00.000Z' }),
      activity({ id: 'a3', resourceId: 'n3', action: 'play', occurredAt: '2026-08-21T07:00:00.000Z' }),
      activity({ id: 'a4', resourceId: 'n4', action: 'play', occurredAt: '2026-08-21T06:00:00.000Z' }),
      activity({ id: 'a5', resourceId: 'n5', action: 'play', occurredAt: '2026-08-21T05:00:00.000Z' }),
      activity({ id: 'a6', resourceId: 'n6', action: 'play', occurredAt: '2026-08-21T04:00:00.000Z' }),
      activity({ id: 'a7', resourceId: 'n7', action: 'play', occurredAt: '2026-08-21T03:00:00.000Z' }),
      activity({ id: 'a8', resourceId: 'n8', action: 'play', occurredAt: '2026-08-21T02:00:00.000Z' }),
      activity({ id: 'a9', resourceId: 'n9', action: 'play', occurredAt: '2026-08-21T01:00:00.000Z' }),
    ]
    api.activityQuery.mockResolvedValue({ ok: true, data: acts })
    const present = new Set(['n2', 'n4', 'n5', 'n6', 'n7', 'n8', 'n9'])
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'novels'
        ? Array.from({ length: 9 }, (_, i) => novelRow('n' + (i + 1), '小说' + (i + 1))).filter((row) => present.has(String(row.id)))
        : [],
    }))
    const continueEntries = useHomeContinueEntries()
    await continueEntries.recentPlay.load()
    // 按原活动顺序跳过删除项后补足 6 项：n2, n4, n5, n6, n7, n8
    expect(continueEntries.recentPlay.entries.value.map((e) => e.resourceId)).toEqual(['n2', 'n4', 'n5', 'n6', 'n7', 'n8'])
    expect(continueEntries.recentPlay.entries.value.length).toBeLessThanOrEqual(HOME_RECENT_PLAY_DISPLAY_COUNT)
    expect(continueEntries.recentPlay.skipped.value).toBe(2)
    continueEntries.dispose()
  })

  it('补位 C：24 条查询窗口边界——窗口内删除项由后续有效项补位，窗口外不做虚构获取', async () => {
    const api = installApi()
    // 恰好 24 条去重 play 活动：前 6 条（最新）删除，n7~n24 有效
    const acts = Array.from({ length: HOME_RECENT_PLAY_ACTIVITY_LIMIT }, (_, i) =>
      activity({
        id: 'a' + (i + 1),
        resourceId: 'n' + (i + 1),
        pageId: 'novels',
        action: 'play',
        occurredAt: '2026-08-21T' + String(HOME_RECENT_PLAY_ACTIVITY_LIMIT - 1 - i).padStart(2, '0') + ':00:00.000Z',
      }),
    )
    api.activityQuery.mockResolvedValue({ ok: true, data: acts })
    const present = new Set(Array.from({ length: HOME_RECENT_PLAY_ACTIVITY_LIMIT - 6 }, (_, i) => 'n' + (i + 7)))
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'novels'
        ? Array.from({ length: HOME_RECENT_PLAY_ACTIVITY_LIMIT }, (_, i) => novelRow('n' + (i + 1), '小说' + (i + 1))).filter((row) => present.has(String(row.id)))
        : [],
    }))
    const continueEntries = useHomeContinueEntries()
    await continueEntries.recentPlay.load()
    // 补位来自查询窗口内（n7 开始），展示恰好 6 项
    expect(continueEntries.recentPlay.entries.value.length).toBe(6)
    expect(continueEntries.recentPlay.entries.value[0].resourceId).toBe('n7')
    expect(continueEntries.recentPlay.entries.value[5].resourceId).toBe('n12')
    expect(continueEntries.recentPlay.skipped.value).toBe(6)
    // 每页每轮恰一次水合
    expect(api.sqliteGetPageData.mock.calls.filter((c) => String(c[0]) === 'novels').length).toBe(1)
    // 只传合法 limit 24，无虚构 action，且只查询一次
    expect(api.activityQuery).toHaveBeenCalledTimes(1)
    expect(api.activityQuery.mock.calls[0][0]).toEqual({ limit: HOME_RECENT_PLAY_ACTIVITY_LIMIT })
    continueEntries.dispose()
  })

  it('补位 D：即使其他页面存在可用条目，任一必需页面读取失败仍保持错误态，失败页活动不计入删除 skipped', async () => {
    const api = installApi()
    const acts = [
      activity({ id: 'a1', resourceId: 'v1', resourceType: 'video', pageId: 'videos', action: 'play', occurredAt: '2026-08-21T10:00:00.000Z' }),
      activity({ id: 'a2', resourceId: 'n1', resourceType: 'novel', pageId: 'novels', action: 'play', occurredAt: '2026-08-21T09:00:00.000Z' }),
    ]
    api.activityQuery.mockResolvedValue({ ok: true, data: acts })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => {
      if (pageId === 'videos') return { ok: true, data: [{ id: 'v2', name: '视频', resourceType: 'video' }] }
      if (pageId === 'novels') return { ok: false, message: 'db' }
      return { ok: true, data: [] }
    })
    const continueEntries = useHomeContinueEntries()
    await continueEntries.recentPlay.load()
    // 必需页面（novels）读取失败 → 整体错误态，不伪装空态或部分成功
    expect(continueEntries.recentPlay.error.value).toBe(HOME_PLAY_HYDRATION_FAILED)
    expect(continueEntries.recentPlay.entries.value).toEqual([])
    // 失败页活动不计入删除 skipped（videos 页 v1 已删除也不显示为删除统计）
    expect(continueEntries.recentPlay.skipped.value).toBe(0)
    continueEntries.dispose()
  })

  // ---- ACCEPT-055 回归：完整 skipped 计数（展示位之后的删除/非法行仍计入 skipped） ----

  it('ACCEPT-055 A：展示位之后的已删除资源仍计入 skipped（完整扫描不提前 break）', async () => {
    const api = installApi()
    // 7 条去重 play 活动：前 6 条可正常水合，第 7 条指向已删除资源
    const acts = Array.from({ length: 7 }, (_, i) =>
      activity({ id: 'a' + (i + 1), resourceId: 'n' + (i + 1), pageId: 'novels', action: 'play', occurredAt: '2026-08-21T0' + (i + 1) + ':00:00.000Z' }),
    )
    api.activityQuery.mockResolvedValue({ ok: true, data: acts })
    // 页面索引只包含前 6 条资源（第 7 条已删除）
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'novels' ? Array.from({ length: 6 }, (_, i) => novelRow('n' + (i + 1), '小说' + (i + 1))) : [],
    }))
    const continueEntries = useHomeContinueEntries()
    await continueEntries.recentPlay.load()
    // 展示恰好 6 项，且第 7 条删除仍计入 skipped
    expect(continueEntries.recentPlay.entries.value.map((e) => e.resourceId)).toEqual(['n1', 'n2', 'n3', 'n4', 'n5', 'n6'])
    expect(continueEntries.recentPlay.entries.value.length).toBe(HOME_RECENT_PLAY_DISPLAY_COUNT)
    expect(continueEntries.recentPlay.skipped.value).toBe(1)
    // novels 每轮仍只读取一次
    expect(api.sqliteGetPageData.mock.calls.filter((c) => String(c[0]) === 'novels').length).toBe(1)
    continueEntries.dispose()
  })

  it('ACCEPT-055 B：展示位之后的非法展示行（缺 name）仍计入 skipped', async () => {
    const api = installApi()
    const acts = Array.from({ length: 7 }, (_, i) =>
      activity({ id: 'a' + (i + 1), resourceId: 'n' + (i + 1), pageId: 'novels', action: 'play', occurredAt: '2026-08-21T0' + (i + 1) + ':00:00.000Z' }),
    )
    api.activityQuery.mockResolvedValue({ ok: true, data: acts })
    // 页面索引包含全部 7 条，但第 7 条水合行缺少 name（非法展示行）
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'novels'
        ? [
            novelRow('n1', '小说1'), novelRow('n2', '小说2'), novelRow('n3', '小说3'),
            novelRow('n4', '小说4'), novelRow('n5', '小说5'), novelRow('n6', '小说6'),
            { id: 'n7', resourceType: 'novel' },
          ]
        : [],
    }))
    const continueEntries = useHomeContinueEntries()
    await continueEntries.recentPlay.load()
    expect(continueEntries.recentPlay.entries.value.length).toBe(HOME_RECENT_PLAY_DISPLAY_COUNT)
    expect(continueEntries.recentPlay.entries.value.map((e) => e.resourceId)).toEqual(['n1', 'n2', 'n3', 'n4', 'n5', 'n6'])
    expect(continueEntries.recentPlay.skipped.value).toBe(1)
    continueEntries.dispose()
  })

  it('ACCEPT-055 C：完整 24 条窗口统计——展示位之后的删除/非法行全部计入 skipped，后续有效项不挤掉更早前 6 项', async () => {
    const api = installApi()
    // 恰好 24 条去重 play 活动（occurredAt DESC）
    const acts = Array.from({ length: HOME_RECENT_PLAY_ACTIVITY_LIMIT }, (_, i) =>
      activity({
        id: 'a' + (i + 1),
        resourceId: 'n' + (i + 1),
        pageId: 'novels',
        action: 'play',
        occurredAt: '2026-08-21T' + String(HOME_RECENT_PLAY_ACTIVITY_LIMIT - 1 - i).padStart(2, '0') + ':00:00.000Z',
      }),
    )
    api.activityQuery.mockResolvedValue({ ok: true, data: acts })
    // 窗口内：n1~n6 有效（最早 6 项）；n7、n8 已删除（不在索引）；n9 缺 name（非法展示行）；n10~n24 有效
    const pageRows: Record<string, unknown>[] = []
    for (let i = 1; i <= 6; i++) pageRows.push(novelRow('n' + i, '小说' + i))
    pageRows.push({ id: 'n9', resourceType: 'novel' })
    for (let i = 10; i <= 24; i++) pageRows.push(novelRow('n' + i, '小说' + i))
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'novels' ? pageRows : [],
    }))
    const continueEntries = useHomeContinueEntries()
    await continueEntries.recentPlay.load()
    // entries 仍是最早的 6 个有效条目：n1~n6（n10+ 有效项不得挤掉更早的前 6 项）
    expect(continueEntries.recentPlay.entries.value.map((e) => e.resourceId)).toEqual(['n1', 'n2', 'n3', 'n4', 'n5', 'n6'])
    expect(continueEntries.recentPlay.entries.value.length).toBe(HOME_RECENT_PLAY_DISPLAY_COUNT)
    // skipped 等于窗口内全部删除（n7、n8）与非法展示行（n9）= 3
    expect(continueEntries.recentPlay.skipped.value).toBe(3)
    // 页面每轮仍只读取一次
    expect(api.sqliteGetPageData.mock.calls.filter((c) => String(c[0]) === 'novels').length).toBe(1)
    // 只传合法 limit 24，且只查询一次
    expect(api.activityQuery).toHaveBeenCalledTimes(1)
    expect(api.activityQuery.mock.calls[0][0]).toEqual({ limit: HOME_RECENT_PLAY_ACTIVITY_LIMIT })
    continueEntries.dispose()
  })

  it('ACCEPT-055 E：任一必需页面读取失败仍整体错误态，不提交部分 entries/skipped，相关页面每轮最多一次读取', async () => {
    const api = installApi()
    const acts = [
      activity({ id: 'a1', resourceId: 'v1', resourceType: 'video', pageId: 'videos', action: 'play', occurredAt: '2026-08-21T10:00:00.000Z' }),
      activity({ id: 'a2', resourceId: 'n1', resourceType: 'novel', pageId: 'novels', action: 'play', occurredAt: '2026-08-21T09:00:00.000Z' }),
    ]
    api.activityQuery.mockResolvedValue({ ok: true, data: acts })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => {
      if (pageId === 'videos') return { ok: true, data: [{ id: 'v1', name: '视频', resourceType: 'video' }] }
      if (pageId === 'novels') return { ok: false, message: 'db' }
      return { ok: true, data: [] }
    })
    const continueEntries = useHomeContinueEntries()
    await continueEntries.recentPlay.load()
    expect(continueEntries.recentPlay.error.value).toBe(HOME_PLAY_HYDRATION_FAILED)
    expect(continueEntries.recentPlay.entries.value).toEqual([])
    expect(continueEntries.recentPlay.skipped.value).toBe(0)
    // 相关页面每轮最多一次读取
    expect(api.sqliteGetPageData.mock.calls.filter((c) => String(c[0]) === 'novels').length).toBe(1)
    expect(api.sqliteGetPageData.mock.calls.filter((c) => String(c[0]) === 'videos').length).toBe(1)
    continueEntries.dispose()
  })

  it('旧代次与卸载后晚到结果零写入', async () => {
    const api = installApi()
    const slowQuery = deferred<unknown>()
    api.activityQuery
      .mockImplementationOnce(() => slowQuery.promise)
      .mockResolvedValueOnce({ ok: true, data: [activity({ id: 'a2', resourceId: 'n2', action: 'play' })] })
    api.sqliteGetPageData.mockResolvedValue({ ok: true, data: [novelRow('n2', '新小说')] })
    const continueEntries = useHomeContinueEntries()
    const first = continueEntries.recentPlay.load()
    const second = continueEntries.recentPlay.load()
    await second
    expect(continueEntries.recentPlay.entries.value.map((e) => e.resourceId)).toEqual(['n2'])
    slowQuery.resolve({ ok: true, data: [activity({ id: 'a1', resourceId: 'n1', action: 'play' })] })
    await first
    expect(continueEntries.recentPlay.entries.value.map((e) => e.resourceId)).toEqual(['n2'])
    expect(continueEntries.recentPlay.error.value).toBe('')

    const lateQuery = deferred<unknown>()
    api.activityQuery.mockImplementationOnce(() => lateQuery.promise)
    const pending = continueEntries.recentPlay.load()
    continueEntries.dispose()
    lateQuery.resolve({ ok: true, data: [activity({ id: 'a9', resourceId: 'n9', action: 'play' })] })
    await pending
    expect(continueEntries.recentPlay.entries.value.map((e) => e.resourceId)).toEqual(['n2'])
    expect(continueEntries.recentPlay.error.value).toBe('')
    expect(continueEntries.recentPlay.skipped.value).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// 四、组件：三态、进度展示、选择与重试事件
// ---------------------------------------------------------------------------

describe('HomeContinueSection — 三态、进度展示与事件契约', () => {
  it('继续阅读加载/空/错误三态经 AppStateBlock 渲染且文案正确', async () => {
    const loading = mount(HomeContinueSection, {
      props: { ...emptySectionProps(), readingLoading: true },
      global: { plugins: [i18n] },
    })
    expect(loading.find('.app-state-block--loading').text()).toContain(zhCNHome.continueReadingLoading as string)
    loading.unmount()

    const error = mount(HomeContinueSection, {
      props: { ...emptySectionProps(), readingError: 'X' },
      global: { plugins: [i18n] },
    })
    expect(error.find('.app-state-block--error').text()).toContain(zhCNHome.continueReadingLoadFailed as string)
    error.unmount()

    const empty = mount(HomeContinueSection, {
      props: emptySectionProps(),
      global: { plugins: [i18n] },
    })
    expect(empty.find('.app-state-block--empty').text()).toContain(zhCNHome.noContinueReading as string)
    empty.unmount()
  })

  it('最近播放加载/空/错误三态经 AppStateBlock 渲染且文案正确', async () => {
    const loading = mount(HomeContinueSection, {
      props: { ...emptySectionProps(), playLoading: true },
      global: { plugins: [i18n] },
    })
    expect(loading.find('.app-state-block--loading').text()).toContain(zhCNHome.recentPlayLoading as string)
    loading.unmount()

    const error = mount(HomeContinueSection, {
      props: { ...emptySectionProps(), playError: 'Y' },
      global: { plugins: [i18n] },
    })
    expect(error.find('.app-state-block--error').text()).toContain(zhCNHome.recentPlayLoadFailed as string)
    error.unmount()

    const empty = mount(HomeContinueSection, {
      props: emptySectionProps(),
      global: { plugins: [i18n] },
    })
    // 两个分区各自空态独立：断言限定在最近播放分区块内
    expect(empty.find('.play-block .app-state-block--empty').text()).toContain(zhCNHome.noRecentPlay as string)
    empty.unmount()
  })

  it('重试按钮发出 retry-reading / retry-play 事件（分区独立入口）', async () => {
    const w = mount(HomeContinueSection, {
      props: { ...emptySectionProps(), readingError: 'X', playError: 'Y' },
      global: { plugins: [i18n] },
    })
    const actionButtons = w.findAll('.app-state-block__action')
    expect(actionButtons.length).toBe(2)
    await actionButtons[0].trigger('click')
    expect(w.emitted('retry-reading')).toBeTruthy()
    expect(w.emitted('retry-play')).toBeFalsy()
    await actionButtons[1].trigger('click')
    expect(w.emitted('retry-play')).toBeTruthy()
    w.unmount()
  })

  it('继续阅读条目显示真实百分比或页码（不伪造），可选章节只在真实存在时显示', async () => {
    const percent = makeReadingEntry({ progressKind: 'percent', readProgress: 42.5, currentPage: null, currentChapter: null })
    const page = makeReadingEntry({
      key: 'novels::novel::n2',
      resourceId: 'n2',
      name: '小说B',
      progressKind: 'page',
      readProgress: null,
      currentPage: 7,
      currentChapter: 3,
    })
    const w = mount(HomeContinueSection, {
      props: { ...emptySectionProps(), readingEntries: [percent, page] },
      global: { plugins: [i18n] },
    })
    const progressTexts = w.findAll('.continue-item__progress').map((el) => el.text())
    expect(progressTexts[0]).toContain('42.5')
    expect(progressTexts[1]).toContain('7')
    const chapters = w.findAll('.continue-item__chapter')
    expect(chapters.length).toBe(1)
    expect(chapters[0].text()).toContain('3')
    w.unmount()
  })

  it('点击继续阅读/最近播放项只发出 select 事件（无 play/launch/open/save/navigate）', async () => {
    const reading = makeReadingEntry()
    const play = makePlayEntry()
    const w = mount(HomeContinueSection, {
      props: { ...emptySectionProps(), readingEntries: [reading], playEntries: [play] },
      global: { plugins: [i18n] },
    })
    await w.find('.continue-item').trigger('click')
    const emitsAfterReading = w.emitted('select')
    expect(emitsAfterReading).toBeTruthy()
    expect(emitsAfterReading![emitsAfterReading!.length - 1][0]).toMatchObject({ key: reading.key, kind: 'continueReading' })
    await w.find('.play-item').trigger('click')
    const emitsAll = w.emitted('select')
    expect(emitsAll![emitsAll!.length - 1][0]).toMatchObject({ key: play.key, kind: 'recentPlay' })
    for (const name of ['play', 'launch', 'open', 'save', 'activity', 'navigate', 'open-video']) {
      expect(w.emitted()).not.toHaveProperty(name)
    }
    w.unmount()
  })

  it('最近播放 UI 与 i18n 不存在续播语义、进度条、百分比或时间点', async () => {
    const forbiddenWords = ['继续播放', '继续观看', '续播', 'resume', 'continue playing', '进度', '百分比', '时间点', 'progress', 'percent']
    const playKeys = ['recentPlay', 'recentPlayLoading', 'noRecentPlay', 'recentPlayLoadFailed', 'retry']
    for (const lang of [zhCNHome, zhTWHome, enHome, jaHome]) {
      for (const key of playKeys) {
        const value = (lang as Record<string, unknown>)[key]
        expect(typeof value).toBe('string')
        for (const word of forbiddenWords) {
          expect((value as string).toLowerCase()).not.toContain(word.toLowerCase())
        }
      }
    }
    const play = makePlayEntry({ name: '视频A' })
    const w = mount(HomeContinueSection, {
      props: { ...emptySectionProps(), playEntries: [play] },
      global: { plugins: [i18n] },
    })
    const itemText = w.find('.play-item').text()
    expect(itemText).not.toContain('%')
    expect(w.find('progress').exists()).toBe(false)
    expect(w.find('.play-item__progress').exists()).toBe(false)
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 五、HomeView 集成：双分区渲染、选择契约、零播放/零启动、分区独立
// ---------------------------------------------------------------------------

describe('HomeView 集成 — 继续阅读与最近播放', () => {
  it('HomeView 挂载后渲染继续阅读与最近播放两个分区（真实数据）', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [activity({ id: 'a1', resourceId: 'n1', action: 'play' })],
    })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'novels'
        ? [novelRow('n1', '在读小说', { readProgress: 42 }), novelRow('n2', '已读完', { readProgress: 100 })]
        : [],
    }))
    const { w } = await mountHome(api)
    expect(w.find('[data-testid="home-continue-strip"]').exists()).toBe(true)
    const readingItems = w.findAll('.continue-item')
    expect(readingItems.length).toBe(1)
    expect(readingItems[0].text()).toContain('在读小说')
    expect(readingItems[0].text()).toContain('42')
    expect(w.find('[data-testid="home-play-strip"]').exists()).toBe(true)
    expect(w.findAll('.play-item').length).toBe(1)
    w.unmount()
  })

  it('点击最近播放项只选择：URL 不变、播放/启动/视频窗口/活动写入/保存相关调用全部为 0', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [activity({ id: 'a1', resourceId: 'v1', resourceType: 'video', pageId: 'videos', action: 'play' })],
    })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'videos' ? [{ id: 'v1', name: '视频A', resourceType: 'video', resourcePath: 'C:\\a\\b.mp4' }] : [],
    }))
    const { w, router } = await mountHome(api)
    const playItem = w.find('.play-item')
    expect(playItem.exists()).toBe(true)
    await playItem.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('home')
    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(api.openVideoWindow).not.toHaveBeenCalled()
    expect(api.launchGame).not.toHaveBeenCalled()
    expect(api.openExternal).not.toHaveBeenCalled()
    expect(api.openFileFolder).not.toHaveBeenCalled()
    expect(api.updateNovelReadingState).not.toHaveBeenCalled()
    // 选中描边由选择契约驱动
    expect(w.find('.play-item--selected').exists()).toBe(true)
    w.unmount()
  })

  it('点击继续阅读项只选择：URL 不变、零播放/零保存/零活动写入', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({ ok: true, data: [] })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'novels' ? [novelRow('n1', '在读小说', { readProgress: 42 })] : [],
    }))
    const { w, router } = await mountHome(api)
    await w.find('.continue-item').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('home')
    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(api.openVideoWindow).not.toHaveBeenCalled()
    expect(api.launchGame).not.toHaveBeenCalled()
    expect(api.updateNovelReadingState).not.toHaveBeenCalled()
    expect(w.find('.continue-item--selected').exists()).toBe(true)
    w.unmount()
  })

  it('HomeView 查看全部小说：进入既有 novels 路由', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({ ok: true, data: [] })
    api.sqliteGetPageData.mockResolvedValue({ ok: true, data: [] })
    const { w, router } = await mountHome(api)
    await w.find('.home-continue-section__view-all').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('novels')
    w.unmount()
  })

  it('两个分区状态独立：一个分区失败不清空另一个成功分区；重试继续阅读不重发活动查询', async () => {
    const api = installApi()
    api.activityQuery.mockResolvedValue({
      ok: true,
      data: [activity({ id: 'a1', resourceId: 'v1', resourceType: 'video', pageId: 'videos', action: 'play' })],
    })
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => {
      if (pageId === 'novels') return { ok: false, message: 'db' }
      return { ok: true, data: pageId === 'videos' ? [{ id: 'v1', name: '视频A', resourceType: 'video' }] : [] }
    })
    const continueEntries = useHomeContinueEntries()
    await continueEntries.load()
    // 继续阅读失败
    expect(continueEntries.continueReading.error.value).toBe(HOME_CONTINUE_LOAD_FAILED)
    expect(continueEntries.continueReading.entries.value).toEqual([])
    // 最近播放成功且不被清空
    expect(continueEntries.recentPlay.error.value).toBe('')
    expect(continueEntries.recentPlay.entries.value.length).toBe(1)
    // 重试继续阅读只重新加载继续阅读（活动查询次数不变）
    const queryCalls = api.activityQuery.mock.calls.length
    api.sqliteGetPageData.mockImplementation(async (pageId: string) => ({
      ok: true,
      data: pageId === 'novels' ? [novelRow('n1', '在读小说', { readProgress: 42 })] : [],
    }))
    await continueEntries.continueReading.retry()
    expect(continueEntries.continueReading.error.value).toBe('')
    expect(continueEntries.continueReading.entries.value.length).toBe(1)
    expect(api.activityQuery.mock.calls.length).toBe(queryCalls)
    expect(continueEntries.recentPlay.entries.value.length).toBe(1)
    continueEntries.dispose()
  })
})

// ---------------------------------------------------------------------------
// 六、i18n 与源码门禁
// ---------------------------------------------------------------------------

describe('i18n 与源码门禁', () => {
  it('四语言 home.json 键树完全一致且包含本阶段全部新键', () => {
    const keys = Object.keys(zhCNHome).sort()
    for (const home of [zhTWHome, enHome, jaHome]) {
      expect(Object.keys(home).sort()).toEqual(keys)
    }
    for (const key of [
      'continueReading', 'recentPlay', 'continueReadingLoading', 'recentPlayLoading',
      'noContinueReading', 'noRecentPlay', 'continueReadingLoadFailed', 'recentPlayLoadFailed',
      'retry', 'continueReadingPercent', 'continueReadingPage', 'continueReadingChapter',
      'continueSectionLabel', 'continueReadingViewAll', 'viewAll',
    ]) {
      expect(keys).toContain(key)
    }
  })

  it('最近播放相关键树不含续播语义（四语言全部通过）', () => {
    const forbidden = ['继续播放', '继续观看', '续播', 'resume', 'continue playing', 'Continue watching', '继续观看']
    for (const lang of [zhCNHome, zhTWHome, enHome, jaHome]) {
      for (const key of ['recentPlay', 'recentPlayLoading', 'noRecentPlay', 'recentPlayLoadFailed']) {
        const value = (lang as Record<string, unknown>)[key] as string
        for (const word of forbidden) {
          expect(value.toLowerCase()).not.toContain(word.toLowerCase())
        }
      }
    }
  })

  it('HomeContinueSection 纯展示：不调用 Electron API、不启动/播放/打开/保存/写活动、不导航', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/home/HomeContinueSection.vue'), 'utf-8')
    for (const forbidden of [
      'electronAPI', 'invoke(', 'ipcRenderer', 'router', 'navigateTo', 'activityAdd', 'sqliteSaveResource',
      'sqliteSavePageResources', 'openVideoWindow', 'launchGame', 'openExternal', 'openFileFolder',
      'updateNovelReadingState', 'GlobalAudioPlayer', 'resolveResourcePath', 'saveData',
    ]) {
      expect(src, 'HomeContinueSection 含 ' + forbidden).not.toContain(forbidden)
    }
  })

  it('新增代码零类型逃逸（六类禁用模式均为零）', () => {
    const join = (head: string, tail: string) => head + tail
    const forbidden = [
      join('any', '[]'),
      join(':', ' any'),
      join('as ', 'any'),
      join('unknown ', 'as'),
      join('@ts-', 'ignore'),
      join('@ts-', 'nocheck'),
    ]
    for (const rel of [
      'src/composables/useHomeContinueEntries.ts',
      'src/components/home/HomeContinueSection.vue',
      'src/tests/round23-home-continue.spec.ts',
    ]) {
      const src = readFileSync(resolve(process.cwd(), rel), 'utf-8')
      // Vue 单文件组件的 CSS 可能包含与类型标注相似的合法值；只扫描脚本区，避免把 CSS
      // 误判为 TypeScript 类型逃逸，同时保留对整个业务代码区的门禁。
      let sourceToScan = src
      if (rel.endsWith('.vue')) {
        const scriptStart = src.indexOf('<script')
        const scriptEnd = src.indexOf('</script>', scriptStart)
        expect(scriptStart).toBeGreaterThanOrEqual(0)
        expect(scriptEnd).toBeGreaterThan(scriptStart)
        sourceToScan = src.slice(scriptStart, scriptEnd)
      }
      expect(forbidden.filter((needle) => sourceToScan.includes(needle)), rel).toEqual([])
    }
    const home = readFileSync(resolve(process.cwd(), 'src/pages/HomeView.vue'), 'utf-8')
    const scriptStart = home.indexOf('handleContinueSectionSelect')
    const scriptEnd = home.indexOf('openBatchImport()')
    expect(scriptStart).toBeGreaterThanOrEqual(0)
    expect(scriptEnd).toBeGreaterThan(scriptStart)
    expect(forbidden.filter((needle) => home.slice(scriptStart, scriptEnd).includes(needle))).toEqual([])
  })
})
