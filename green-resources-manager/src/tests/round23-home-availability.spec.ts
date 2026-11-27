/**
 * 第23阶段 23A-14｜首页资源可用性与缺盘状态呈现 — 定向测试
 *
 * 覆盖（对应任务 1～24，见任务书 §十一）：
 *   1. 五类统一状态渲染。
 *   2. 推荐四态到统一 badge 的映射。
 *   3. 推荐项不额外调用 resolveResourcePath。
 *   4. missing 推荐仍可选择并进入右栏。
 *   5. drive-offline 推荐仍可选择并进入右栏。
 *   6. unknown 推荐仍可选择并进入右栏。
 *   7. 不可用推荐选择时危险动作调用全部为 0。
 *   8. 未选中时 0 次探测。
 *   9. 普通资源选中后恰一次探测。
 *  10. 重复选择同一身份不重复探测。
 *  11. A→B 时 A 迟到零写入。
 *  12. A→B→A 时第一轮 A 不覆盖第二轮 A。
 *  13. 清空选择后迟到零写入。
 *  14. 卸载后迟到零写入、无未处理 rejection。
 *  15. resolve 服务抛错映射 unknown。
 *  16. API 缺失映射 unknown。
 *  17. 畸形返回映射 unknown。
 *  18. BINDING_REQUIRED / BINDING_UNRELIABLE / INVALID_BINDING 均映射「绑定需确认」。
 *  19. originalDriveLetter / volumeLabelHint 只读提示来自真实 binding。
 *  20. resolvedPath 不渲染、不进入资源对象、不调用保存。
 *  21. 最近/继续/收藏/资源包列表没有逐项 availability 探测。
 *  22. 四语言键树一致且新键均为非空字符串。
 *  23. Emoji 门禁不退化（新增生产文件无 Emoji/符号）。
 *  24. 源码门禁（Home 组件不直接调用 electronAPI.resolveResourcePath / 无 saveData /
 *      sqliteSaveResource / resolvedPath 赋值或模型回写 / 无批量 Promise.all availability 探测）。
 *
 * 隔离：全部 mock electronAPI / 内存 i18n / 内存 router，不访问真实 SaveData。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import HomeAvailabilityBadge from '../components/home/HomeAvailabilityBadge.vue'
import HomeResourceContextContent from '../components/home/HomeResourceContextContent.vue'
import HomeView from '../pages/HomeView.vue'
import saveManager from '../utils/SaveManager'
import i18n, { setLanguage, getCurrentLanguage } from '../locales'
import zhCNHome from '../locales/zh-CN/home.json'
import zhTWHome from '../locales/zh-TW/home.json'
import enHome from '../locales/en/home.json'
import jaHome from '../locales/ja/home.json'
import { __resetFavoriteQueues } from '../services/favoriteService'
import type { RecommendationHit, RecommendationResult, RecommendationErrorCode } from '../types/recommendation'
import type { IconKey } from '../utils/iconRegistry'
import type { StorageBinding } from '../types/storageBinding'
import type { ResourceAvailabilityProbeInput } from '../types/resourceAvailability'

/** 从组件 props 推导 right-panel detail 结构（避免重复定义漂移）。 */
type HomeResourceContextDetail = NonNullable<
  InstanceType<typeof HomeResourceContextContent>['$props']['detail']
>

/** 统一可用性显示状态（与 HomeAvailabilityBadge 公开状态一致；本地定义避免 .vue 命名导出限制）。 */
type HomeAvailabilityStatus = 'available' | 'drive-offline' | 'missing' | 'binding-required' | 'unknown'

const originalLanguage = getCurrentLanguage()

type QueryListener = (event: MediaQueryListEvent) => void
const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia')

function installMatchMedia(width: number): void {
  const listeners = new Map<string, Set<QueryListener>>()
  const matchMedia = vi.fn((query: string) => {
    const set = listeners.get(query) ?? new Set<QueryListener>()
    listeners.set(query, set)
    const limit = Number(query.match(/max-width:\s*(\d+)px/)?.[1] ?? 0)
    return {
      media: query,
      matches: width <= limit,
      onchange: null,
      addEventListener: (_t: string, l: QueryListener) => set.add(l),
      removeEventListener: (_t: string, l: QueryListener) => set.delete(l),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    } as MediaQueryList
  })
  vi.stubGlobal('matchMedia', matchMedia)
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: matchMedia })
}

/** 让推荐设置默认开启（可在具体用例中覆盖为 enabled:false）。 */
function setRecommendationEnabled(enabled: boolean): void {
  vi.mocked(saveManager.loadSettings).mockImplementation(async () => ({
    recommendations: { enabled },
  }))
}

function installMatchMediaGlobal(): void {
  installMatchMedia(1440)
}

beforeEach(() => {
  setLanguage('zh-CN')
  installMatchMediaGlobal()
  __resetFavoriteQueues()
  window.localStorage.removeItem('grm-recommendation-feedback')
  vi.spyOn(saveManager, 'loadSettings')
  setRecommendationEnabled(true)
})

afterEach(() => {
  setLanguage(originalLanguage)
  if (originalMatchMedia) Object.defineProperty(window, 'matchMedia', originalMatchMedia)
  else Reflect.deleteProperty(window, 'matchMedia')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

/** 构造合法右栏 detail（默认 probeable：known=null + 真实 resourcePath；不触发文件夹/资源组分区）。 */
type HomeResourceContextDetailOverrides = Omit<Partial<HomeResourceContextDetail>, 'availability'> & {
  availability?: Partial<Omit<ResourceAvailabilityProbeInput, 'identity'>>
}

function makeDetail(overrides: HomeResourceContextDetailOverrides = {}): HomeResourceContextDetail {
  const reference = overrides.reference ?? { resourceId: 'v1', resourceType: 'video', pageId: 'videos' }
  const availability = {
    known: null,
    resourcePath: 'C:\\media\\v1\\video.mp4',
    storageBinding: makeBinding(),
    isWebsite: false,
    ...overrides.availability,
    identity: reference,
  }
  return {
    name: '夏日物语',
    cover: 'C:\\media\\v1\\cover.jpg',
    typeLabelKey: 'home.typeVideo',
    iconKey: 'video' as IconKey,
    format: 'MP4',
    rating: 4.5,
    tags: ['日常', '治愈'],
    favoritable: true,
    resource: { id: { value: 'v1' }, resourceType: { value: 'video' }, isFavorite: { value: false } },
    parentFolderId: null,
    ...overrides,
    reference,
    availability,
  }
}

function makeDeferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function hit(overrides: Partial<RecommendationHit> = {}): RecommendationHit {
  return {
    kind: 'resource',
    entityKey: 'resource::video::r1',
    pageId: 'videos',
    name: '推荐资源1',
    tags: [],
    score: 0.8,
    reasons: [{ code: 'tag-overlap', detail: 'x' }],
    availability: 'available',
    resourceType: 'video',
    resourceId: 'r1',
    reference: { resourceId: 'r1', resourceType: 'video', pageId: 'videos' },
    resourcePayload: { resourcePath: 'C:\\m\\r1.mp4', coverPath: 'C:\\m\\r1.jpg', rating: 4.6, isFavorite: true },
    ...overrides,
  }
}

function okResult(hits: RecommendationHit[] = []): RecommendationResult {
  return { ok: true, data: { hits, total: hits.length, disabled: false, warnings: [] } }
}

function failResult(code: RecommendationErrorCode): RecommendationResult {
  return { ok: false, code, message: '秘密内部路径/C:/x.sql' }
}

function makeBinding(overrides: Partial<StorageBinding> = {}): StorageBinding {
  return {
    version: 1,
    stableId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    identitySource: 'volume-guid',
    identityReliable: true,
    relativePath: 'media',
    entryKind: 'file',
    originalDriveLetter: 'D:',
    volumeLabelHint: '移动硬盘',
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    ...overrides,
  }
}

/** 可用性探测可观察结果（供 A→B→A 等测试用可区分状态，绝不以 resolvedPath 证明隔离）。 */
type AvailProbeResult =
  | { success: true; status: 'AVAILABLE'; resolvedPath: string }
  | { success: true; status: 'RESOURCE_NOT_FOUND'; binding: null }

/** 组件级安装：只 stub 当前数据所需的最小 electronAPI（组返回 null → 分区不渲染）。 */
function installComponentApi(resolveResourcePath: ReturnType<typeof vi.fn>) {
  const api = {
    resolveResourcePath,
    recommendQuery: vi.fn(async () => okResult([])),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
  }
  vi.stubGlobal('electronAPI', api)
  return api
}

/** 挂载右栏详情组件并等待探测 settle。 */
async function mountProbe(detail: HomeResourceContextDetail, resolveResourcePath: ReturnType<typeof vi.fn>) {
  installComponentApi(resolveResourcePath)
  const w = mount(HomeResourceContextContent, { props: { detail }, global: { plugins: [i18n] } })
  await flushPromises()
  return w
}

// ===========================================================================
// 五类统一状态徽标（组件级）
// ===========================================================================
describe('HomeAvailabilityBadge 五类统一状态渲染', () => {
  it.each([
    { status: 'available' as HomeAvailabilityStatus, label: '可用', key: 'availabilityAvailable' },
    { status: 'drive-offline' as HomeAvailabilityStatus, label: '硬盘未连接', key: 'availabilityDriveOffline' },
    { status: 'missing' as HomeAvailabilityStatus, label: '文件缺失', key: 'availabilityMissing' },
    { status: 'binding-required' as HomeAvailabilityStatus, label: '绑定需确认', key: 'availabilityBindingRequired' },
    { status: 'unknown' as HomeAvailabilityStatus, label: '状态未知', key: 'availabilityUnknown' },
  ])('$status → 稳定文本与 data-status', ({ status, label, key }) => {
    const w = mount(HomeAvailabilityBadge, { props: { status }, global: { plugins: [i18n] } })
    const badge = w.find('[data-testid="home-availability-badge"]')
    expect(badge.attributes('data-status')).toBe(status)
    expect(badge.text()).toContain(label)
    expect(badge.text()).toContain(zhCNHome[key as keyof typeof zhCNHome])
    w.unmount()
  })

  it('正在检测：显示「正在检测」与 probing data-status', () => {
    const w = mount(HomeAvailabilityBadge, { props: { status: 'available', probing: true }, global: { plugins: [i18n] } })
    const badge = w.find('[data-testid="home-availability-badge"]')
    expect(badge.attributes('data-status')).toBe('probing')
    expect(badge.text()).toContain(zhCNHome.availabilityProbing)
    w.unmount()
  })

  it('普通模式：drive-offline + 真实 binding 提示时显示只读硬盘提示', () => {
    const w = mount(HomeAvailabilityBadge, {
      props: { status: 'drive-offline', driveHint: '移动硬盘' },
      global: { plugins: [i18n] },
    })
    expect(w.find('[data-testid="home-availability-badge"]').text()).toContain('移动硬盘')
    w.unmount()
  })

  it('紧凑模式：不显示硬盘提示（driveHint 忽略），保留简短状态文本', () => {
    const w = mount(HomeAvailabilityBadge, {
      props: { status: 'drive-offline', driveHint: '移动硬盘', compact: true },
      global: { plugins: [i18n] },
    })
    const badge = w.find('[data-testid="home-availability-badge-compact"]')
    expect(badge.exists()).toBe(true)
    expect(badge.text()).toContain('硬盘未连接')
    expect(badge.text()).not.toContain('移动硬盘')
    w.unmount()
  })

  it('图标全部来自受信 AppIcon 注册表（不渲染 Emoji/符号）', () => {
    const w = mount(HomeAvailabilityBadge, { props: { status: 'missing' }, global: { plugins: [i18n] } })
    const icon = w.find('svg.app-icon')
    expect(icon.exists()).toBe(true)
    expect(icon.attributes('data-icon-key')).toBe('x-circle')
    w.unmount()
  })
})

// ===========================================================================
// 推荐四态 → 统一徽标映射 + 推荐项不额外探测
// ===========================================================================
describe('推荐项可用性映射与无额外探测', () => {
  it('推荐命中四态 → 统一徽标显示（drive-offline/missing/unknown 渲染紧凑徽标；available 不渲染）', async () => {
    const recommendQuery = vi.fn(async () => okResult([
      hit({ entityKey: 'b', resourceId: 'b1', availability: 'drive-offline' }),
      hit({ entityKey: 'c', resourceId: 'c1', availability: 'missing' }),
      hit({ entityKey: 'd', resourceId: 'd1', availability: 'unknown' }),
    ]))
    installComponentApi(vi.fn()).recommendQuery.mockImplementation(recommendQuery)
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail({ availability: { known: null, resourcePath: null, storageBinding: null, isWebsite: false } }) },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    const items = w.findAll('[data-testid="home-context-recommendation-item"]')
    expect(items.length).toBe(3)
    const badges = w.findAll('[data-testid="home-availability-badge-compact"]')
    expect(badges.length).toBe(3)
    const texts = badges.map(b => b.text()).join('|')
    expect(texts).toContain('硬盘未连接')
    expect(texts).toContain('文件缺失')
    expect(texts).toContain('状态未知')
    w.unmount()
  })

  it('available 推荐命中不渲染紧凑徽标（避免噪音；仍保留名称与身份）', async () => {
    const recommendQuery = vi.fn(async () => okResult([
      hit({ entityKey: 'a', resourceId: 'a1', availability: 'available', name: '可用推荐' }),
    ]))
    installComponentApi(vi.fn()).recommendQuery.mockImplementation(recommendQuery)
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail({ availability: { known: null, resourcePath: null, storageBinding: null, isWebsite: false } }) },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    const item = w.find('[data-testid="home-context-recommendation-item"]')
    expect(item.exists()).toBe(true)
    expect(item.text()).toContain('可用推荐')
    expect(w.find('[data-testid="home-availability-badge-compact"]').exists()).toBe(false)
    w.unmount()
  })

  it('推荐项显示时零 resolveResourcePath 调用（直接消费引擎 availability）', async () => {
    const resolveResourcePath = vi.fn(async () => ({ success: true, status: 'AVAILABLE' as const, resolvedPath: 'C:\\m\\x.mp4' }))
    const recommendQuery = vi.fn(async () => okResult([
      hit({ entityKey: 'c', resourceId: 'c1', availability: 'missing' }),
      hit({ entityKey: 'b', resourceId: 'b1', availability: 'drive-offline' }),
    ]))
    vi.stubGlobal('electronAPI', {
      resolveResourcePath,
      recommendQuery,
      mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    })
    const w = mount(HomeResourceContextContent, { props: { detail: makeDetail() }, global: { plugins: [i18n] } })
    await flushPromises()
    // 当前详情（默认 probeable）会触发 1 次探测；推荐项本身零探测
    expect(resolveResourcePath).toHaveBeenCalledTimes(1)
    w.unmount()
  })
})

// ===========================================================================
// 当前选中资源探测（九态 → 五类、错误/畸形/缺失、去重、异步隔离）
// ===========================================================================
describe('当前选中资源可用性探测', () => {
  it('AVAILABLE → available', async () => {
    const rr = vi.fn(async () => ({ success: true, status: 'AVAILABLE' as const, resolvedPath: 'C:\\m\\v.mp4' }))
    const w = await mountProbe(makeDetail(), rr)
    expect(w.find('[data-testid="home-availability-badge"]').attributes('data-status')).toBe('available')
    expect(w.find('[data-testid="home-availability-badge"]').text()).toContain('可用')
    w.unmount()
  })

  it('DRIVE_NOT_CONNECTED → drive-offline，且带真实 binding 只读硬盘提示', async () => {
    const binding = makeBinding({ volumeLabelHint: '备份盘' })
    const rr = vi.fn(async () => ({ success: true, status: 'DRIVE_NOT_CONNECTED' as const, binding }))
    const w = await mountProbe(makeDetail({ availability: { known: null, resourcePath: 'D:\\m\\v.mp4', storageBinding: binding, isWebsite: false } }), rr)
    const badge = w.find('[data-testid="home-availability-badge"]')
    expect(badge.attributes('data-status')).toBe('drive-offline')
    expect(badge.text()).toContain('硬盘未连接')
    expect(badge.text()).toContain('备份盘')
    w.unmount()
  })

  it('RESOURCE_NOT_FOUND → missing', async () => {
    const rr = vi.fn(async () => ({ success: true, status: 'RESOURCE_NOT_FOUND' as const, binding: null }))
    const w = await mountProbe(makeDetail(), rr)
    expect(w.find('[data-testid="home-availability-badge"]').attributes('data-status')).toBe('missing')
    w.unmount()
  })

  it('裸路径（storageBinding null）：以 null binding + 真实 originalPath + false 调用服务；AVAILABLE → available、RESOURCE_NOT_FOUND → missing', async () => {
    const bareDetail = makeDetail({ availability: { known: null, resourcePath: 'C:\\media\\v1\\video.mp4', storageBinding: null, isWebsite: false } })
    // AVAILABLE
    const rrAvail = vi.fn(async () => ({ success: true, status: 'AVAILABLE' as const, resolvedPath: 'C:\\media\\v1\\video.mp4' }))
    const w = await mountProbe(bareDetail, rrAvail)
    expect(rrAvail).toHaveBeenCalledWith(null, 'C:\\media\\v1\\video.mp4', false)
    expect(w.find('[data-testid="home-availability-badge"]').attributes('data-status')).toBe('available')
    w.unmount()
    // RESOURCE_NOT_FOUND
    const rrMiss = vi.fn(async () => ({ success: true, status: 'RESOURCE_NOT_FOUND' as const, binding: null }))
    const w2 = await mountProbe(makeDetail({ availability: { known: null, resourcePath: 'C:\\media\\v1\\video.mp4', storageBinding: null, isWebsite: false } }), rrMiss)
    expect(rrMiss).toHaveBeenCalledWith(null, 'C:\\media\\v1\\video.mp4', false)
    expect(w2.find('[data-testid="home-availability-badge"]').attributes('data-status')).toBe('missing')
    w2.unmount()
  })

  it('BINDING_REQUIRED / BINDING_UNRELIABLE / INVALID_BINDING → binding-required', async () => {
    for (const code of ['BINDING_REQUIRED', 'BINDING_UNRELIABLE', 'INVALID_BINDING'] as const) {
      const rr = vi.fn(async () => ({ success: false, error: { code, message: 'x' } }))
      const w = await mountProbe(makeDetail(), rr)
      const badge = w.find('[data-testid="home-availability-badge"]')
      expect(badge.attributes('data-status'), code).toBe('binding-required')
      expect(badge.text()).toContain('绑定需确认')
      w.unmount()
    }
  })

  it('UNSUPPORTED / INVALID_ARGUMENT / STORAGE_ENUMERATION_FAILED → unknown', async () => {
    for (const code of ['UNSUPPORTED', 'INVALID_ARGUMENT', 'STORAGE_ENUMERATION_FAILED'] as const) {
      const rr = vi.fn(async () => ({ success: false, error: { code, message: 'x' } }))
      const w = await mountProbe(makeDetail(), rr)
      expect(w.find('[data-testid="home-availability-badge"]').attributes('data-status')).toBe('unknown')
      w.unmount()
    }
  })

  it('resolve 服务抛错 → unknown（并保留资源名称）', async () => {
    const rr = vi.fn(async () => { throw new Error('boom') })
    const w = await mountProbe(makeDetail(), rr)
    const badge = w.find('[data-testid="home-availability-badge"]')
    expect(badge.attributes('data-status')).toBe('unknown')
    expect(w.find('[data-testid="home-resource-context"]').text()).toContain('夏日物语')
    w.unmount()
  })

  it('API 缺失 → unknown（resolveResourcePath 能力缺失）', async () => {
    // 先 stub 一个缺少 resolveResourcePath 的 electronAPI，再挂载（探测在 onMounted 时发起）。
    vi.stubGlobal('electronAPI', {
      recommendQuery: vi.fn(async () => okResult([])),
      mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    })
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail() },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    expect(w.find('[data-testid="home-availability-badge"]').attributes('data-status')).toBe('unknown')
    w.unmount()
  })

  it('畸形返回 → unknown', async () => {
    const rr = vi.fn(async () => ({ success: true })) // 缺 status
    const w = await mountProbe(makeDetail(), rr)
    expect(w.find('[data-testid="home-availability-badge"]').attributes('data-status')).toBe('unknown')
    w.unmount()
  })

  it('未知错误码 → unknown', async () => {
    const rr = vi.fn(async () => ({ success: false, error: { code: 'WEIRD_CODE', message: 'x' } }))
    const w = await mountProbe(makeDetail(), rr)
    expect(w.find('[data-testid="home-availability-badge"]').attributes('data-status')).toBe('unknown')
    w.unmount()
  })

  it('普通资源选中后恰一次探测；同 detail 引用重复设置不重复探测', async () => {
    const rr = vi.fn(async () => ({ success: true, status: 'AVAILABLE' as const, resolvedPath: 'C:\\m\\v.mp4' }))
    const detail = makeDetail()
    const w = await mountProbe(detail, rr)
    expect(rr).toHaveBeenCalledTimes(1)
    // 同一身份再次提交同引用 → 不重复探测（watch 不触发、onMounted 不重跑）
    await w.setProps({ detail })
    await flushPromises()
    expect(rr).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it('A→B：B 先返回、A 迟到零写入', async () => {
    const deferredA = makeDeferred<{ success: true; status: 'AVAILABLE'; resolvedPath: string }>()
    const deferredB = makeDeferred<{ success: true; status: 'RESOURCE_NOT_FOUND'; binding: null }>()
    const rr = vi.fn().mockImplementation((_b: unknown, p: string | undefined) =>
      p === 'C:\\media\\v1\\video.mp4' ? deferredA.promise : deferredB.promise,
    )
    installComponentApi(rr)
    const w = mount(HomeResourceContextContent, { props: { detail: makeDetail() }, global: { plugins: [i18n] } })
    await flushPromises()
    // A→B
    await w.setProps({ detail: makeDetail({ reference: { resourceId: 'v2', resourceType: 'video', pageId: 'videos' }, availability: { known: null, resourcePath: 'C:\\media\\v2\\video.mp4', storageBinding: makeBinding(), isWebsite: false } }) })
    await flushPromises()
    // B 先返回 missing
    deferredB.resolve({ success: true, status: 'RESOURCE_NOT_FOUND', binding: null })
    await flushPromises()
    expect(w.find('[data-testid="home-availability-badge"]').attributes('data-status')).toBe('missing')
    // A 迟到返回 available → 不覆盖 B
    deferredA.resolve({ success: true, status: 'AVAILABLE', resolvedPath: 'C:\\media\\v1\\video.mp4' })
    await flushPromises()
    expect(w.find('[data-testid="home-availability-badge"]').attributes('data-status')).toBe('missing')
    w.unmount()
  })

  it('A→B→A：第一轮 A 迟到不覆盖第二轮 A', async () => {
    const deferreds: Array<ReturnType<typeof makeDeferred<AvailProbeResult>>> = []
    const rr = vi.fn().mockImplementation(() => {
      const d = makeDeferred<AvailProbeResult>()
      deferreds.push(d)
      return d.promise
    })
    installComponentApi(rr)
    const w = mount(HomeResourceContextContent, { props: { detail: makeDetail() }, global: { plugins: [i18n] } })
    await flushPromises()
    // call0 = A1（初挂载 v1）；call1 = B（v2）；call2 = A2（回到 v1）
    await w.setProps({ detail: makeDetail({ reference: { resourceId: 'v2', resourceType: 'video', pageId: 'videos' }, availability: { known: null, resourcePath: 'C:\\media\\v2\\video.mp4', storageBinding: makeBinding(), isWebsite: false } }) })
    await flushPromises()
    await w.setProps({ detail: makeDetail() })
    await flushPromises()
    expect(rr).toHaveBeenCalledTimes(3)
    // 第二轮 A（call2）先返回 → missing（RESOURCE_NOT_FOUND）
    deferreds[2].resolve({ success: true, status: 'RESOURCE_NOT_FOUND', binding: null })
    await flushPromises()
    expect(w.find('[data-testid="home-availability-badge"]').attributes('data-status')).toBe('missing')
    // 第一轮 A（call0）迟到返回 available → 不覆盖第二轮 A 的 missing
    deferreds[0].resolve({ success: true, status: 'AVAILABLE', resolvedPath: 'A1' })
    await flushPromises()
    expect(w.find('[data-testid="home-availability-badge"]').attributes('data-status')).toBe('missing')
    w.unmount()
  })

  it('卸载后迟到结果零写入、无未处理 rejection', async () => {
    const deferred = makeDeferred<{ success: true; status: 'AVAILABLE'; resolvedPath: string }>()
    const rr = vi.fn(() => deferred.promise)
    installComponentApi(rr)
    const spyError = vi.spyOn(console, 'error')
    const w = mount(HomeResourceContextContent, { props: { detail: makeDetail() }, global: { plugins: [i18n] } })
    await flushPromises()
    w.unmount()
    deferred.resolve({ success: true, status: 'AVAILABLE', resolvedPath: 'X' })
    await flushPromises()
    expect(spyError).not.toHaveBeenCalled()
    spyError.mockRestore()
  })

  it('resolvedPath 不进入资源对象、不调用保存（只读探测）', async () => {
    const rr = vi.fn(async () => ({ success: true, status: 'AVAILABLE' as const, resolvedPath: 'C:\\hidden\\resolved.mp4' }))
    const detail = makeDetail()
    const w = await mountProbe(detail, rr)
    // 模型回写零：输入 detail.availability 未被写入 resolvedPath（组件只读，不修改 prop）
    expect(JSON.stringify(detail.availability)).not.toContain('resolvedPath')
    // 文本不渲染 resolvedPath
    expect(w.text()).not.toContain('resolved.mp4')
    expect(w.text()).not.toContain('resolvedPath')
    w.unmount()
  })

  it('「重新检测」只重新探测当前资源；推荐命中（known 非空）不提供重新检测', async () => {
    const rr = vi.fn(async () => ({ success: true, status: 'AVAILABLE' as const, resolvedPath: 'C:\\m\\v.mp4' }))
    const d = makeDetail({ availability: { known: null, resourcePath: 'C:\\m\\v.mp4', storageBinding: makeBinding(), isWebsite: false } })
    const w = await mountProbe(d, rr)
    // available 状态下不显示重新检测
    expect(w.find('[data-testid="home-context-availability-redetect"]').exists()).toBe(false)
    // 切换到 drive-offline（非 available）→ 显示重新检测
    const rr2 = vi.fn(async () => ({ success: true, status: 'DRIVE_NOT_CONNECTED' as const, binding: makeBinding() }))
    const w2 = await mountProbe(d, rr2)
    expect(w2.find('[data-testid="home-context-availability-redetect"]').exists()).toBe(true)
    await w2.find('[data-testid="home-context-availability-redetect"]').trigger('click')
    await flushPromises()
    expect(rr2).toHaveBeenCalledTimes(2)
    w.unmount()
    w2.unmount()
  })

  it('推荐命中（known 非空）直接显示，0 次探测、不提供重新检测', async () => {
    const rr = vi.fn(async () => ({ success: true, status: 'AVAILABLE' as const, resolvedPath: 'C:\\m\\v.mp4' }))
    const d = makeDetail({ availability: { known: 'missing', resourcePath: 'C:\\m\\v.mp4', storageBinding: null, isWebsite: false } })
    const w = await mountProbe(d, rr)
    expect(rr).toHaveBeenCalledTimes(0)
    const badge = w.find('[data-testid="home-availability-badge"]')
    expect(badge.attributes('data-status')).toBe('missing')
    expect(w.find('[data-testid="home-context-availability-redetect"]').exists()).toBe(false)
    w.unmount()
  })
})

// ===========================================================================
// HomeView 集成：未选中零请求 / 不可用推荐可选择进入右栏 / 危险动作零调用
// ===========================================================================
describe('HomeView 首页可用性集成', () => {
  interface HomeApiMock {
    activityQuery: ReturnType<typeof vi.fn>
    sqliteGetPageData: ReturnType<typeof vi.fn>
    recommendQuery: ReturnType<typeof vi.fn>
    categoryList: ReturnType<typeof vi.fn>
    categoryResourceCounts: ReturnType<typeof vi.fn>
    mediaGroupList: ReturnType<typeof vi.fn>
    mediaGroupGetByResource: ReturnType<typeof vi.fn>
    mediaGroupReadMembers: ReturnType<typeof vi.fn>
    folderGet: ReturnType<typeof vi.fn>
    folderAncestors: ReturnType<typeof vi.fn>
    openFolderWindow: ReturnType<typeof vi.fn>
    activityAdd: ReturnType<typeof vi.fn>
    sqliteSaveResource: ReturnType<typeof vi.fn>
    sqliteSavePageResources: ReturnType<typeof vi.fn>
    sqliteDeleteResource: ReturnType<typeof vi.fn>
    favoriteSet: ReturnType<typeof vi.fn>
    launchGame: ReturnType<typeof vi.fn>
    launch: ReturnType<typeof vi.fn>
    screenshot: ReturnType<typeof vi.fn>
    resolveResourcePath: ReturnType<typeof vi.fn>
    moveFile: ReturnType<typeof vi.fn>
    deleteFile: ReturnType<typeof vi.fn>
    resolveResourcePathWriteback: ReturnType<typeof vi.fn>
    dbDirect: ReturnType<typeof vi.fn>
  }

  function installApi(): HomeApiMock {
    const api: HomeApiMock = {
      activityQuery: vi.fn(async () => ({ ok: true, data: [
        { id: 'a1', resourceId: 'v1', resourceType: 'video', pageId: 'videos', action: 'view', occurredAt: '2026-08-20T10:00:00.000Z' },
      ] })),
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [
        { id: 'v1', name: '夏日物语', resourceType: 'video', resourcePath: 'C:\\m\\v.mp4', cover: 'C:\\m\\c1.jpg', parentFolderId: 'f1', rating: 4.5, tags: ['日常'], isFavorite: false },
        { id: 'v2', name: '夏日物语OP', resourceType: 'video', resourcePath: 'C:\\m\\v2.mp4', cover: 'C:\\m\\c2.jpg', parentFolderId: 'f2', rating: 3.2, tags: ['OP', '治愈'], isFavorite: true },
      ] })),
      recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
      categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
      categoryResourceCounts: vi.fn(async () => ({ ok: true, data: [] })),
      mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
      mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
      mediaGroupReadMembers: vi.fn(),
      folderGet: vi.fn(async ({ folderId }: { folderId: string }) => ({ ok: true, data: { id: folderId, name: '文件夹' + folderId, pageId: 'videos', parentFolderId: null } })),
      folderAncestors: vi.fn(async () => ({ ok: true, data: [] })),
      openFolderWindow: vi.fn(async () => ({ ok: true })),
      activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'x' } })),
      sqliteSaveResource: vi.fn(async () => ({ ok: true })),
      sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
      sqliteDeleteResource: vi.fn(async () => ({ ok: true })),
      favoriteSet: vi.fn(async () => ({ ok: true })),
      launchGame: vi.fn(async () => ({ ok: true })),
      launch: vi.fn(async () => ({ ok: true })),
      screenshot: vi.fn(async () => ({ ok: true })),
      resolveResourcePath: vi.fn(async () => ({ success: true, status: 'AVAILABLE' as const, resolvedPath: 'C:\\m\\v.mp4' })),
      moveFile: vi.fn(async () => ({ ok: true })),
      deleteFile: vi.fn(async () => ({ ok: true })),
      resolveResourcePathWriteback: vi.fn(async () => ({ ok: true })),
      dbDirect: vi.fn(async () => ({ ok: true })),
    }
    vi.stubGlobal('electronAPI', api)
    return api
  }

  function makeHomeRouter() {
    return createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'home', component: { template: '<div class="stub-home" />' } },
        { path: '/search', name: 'search', component: { template: '<div class="stub-search" />' } },
        { path: '/videos', name: 'videos', component: { template: '<div class="stub-videos" />' } },
        { path: '/recent', name: 'recent', component: { template: '<div class="stub-recent" />' } },
      ],
    })
  }

  interface HomeVmRefs {
    homeContextDetail: HomeResourceContextDetail | null
    detailPanel: { isOpen: { value: boolean }; selectedItem: { value: unknown } }
  }

  function vmOf(w: { vm: unknown }): HomeVmRefs {
    return w.vm as HomeVmRefs
  }

  async function mountHome(api: HomeApiMock) {
    const router = makeHomeRouter()
    await router.push({ name: 'home' })
    await router.isReady()
    const w = mount(HomeView, { global: { plugins: [router, i18n] }, attachTo: document.body })
    await flushPromises()
    return { w, router }
  }

  it('未选中资源 → 0 次可用性探测', async () => {
    const api = installApi()
    const { w } = await mountHome(api)
    expect(api.resolveResourcePath).toHaveBeenCalledTimes(0)
    w.unmount()
  })

  it('不可用推荐（missing/drive-offline/unknown）仍可选择并进入右栏；危险动作零调用', async () => {
    const api = installApi()
    // 右栏推荐（resource context）返回三个不可用推荐；主区（home）给一个可用的
    api.recommendQuery.mockImplementation(async ({ context }: { context: { kind: string } }) => {
      if (context.kind === 'home') return okResult([])
      return okResult([
        hit({ entityKey: 'resource::video::m1', resourceId: 'm1', name: '缺盘', availability: 'missing', reference: { resourceId: 'm1', resourceType: 'video', pageId: 'videos' } }),
        hit({ entityKey: 'resource::video::o1', resourceId: 'o1', name: '离线', availability: 'drive-offline', reference: { resourceId: 'o1', resourceType: 'video', pageId: 'videos' } }),
        hit({ entityKey: 'resource::video::u1', resourceId: 'u1', name: '未知', availability: 'unknown', reference: { resourceId: 'u1', resourceType: 'video', pageId: 'videos' } }),
      ])
    })
    const { w } = await mountHome(api)
    // 先选中 v1（recent）→ 右栏出现推荐区
    const recents = w.findAll('.home-recent-strip__select')
    expect(recents.length).toBeGreaterThan(0)
    await recents[0].trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="home-context-recommendation"]').exists()).toBe(true)
    // 点击 missing 推荐 → 右栏切到该推荐资源，显示「文件缺失」
    const recItem = w.findAll('[data-testid="home-context-recommendation-item"]')[0]
    expect(recItem.attributes('disabled')).toBeUndefined()
    expect(recItem.attributes('aria-disabled')).toBe('true')
    await recItem.trigger('click')
    await flushPromises()
    const badge = w.find('[data-testid="home-availability-badge"]')
    expect(badge.exists()).toBe(true)
    expect(badge.attributes('data-status')).toBe('missing')
    // 危险动作零 / 推荐命中零额外路径探测
    expect(api.resolveResourcePath).toHaveBeenCalledTimes(0)
    expect(api.launch).toHaveBeenCalledTimes(0)
    expect(api.activityAdd).toHaveBeenCalledTimes(0)
    expect(api.sqliteSaveResource).toHaveBeenCalledTimes(0)
    w.unmount()
  })

  it('drive-offline 推荐仍可选择并进入右栏', async () => {
    const api = installApi()
    api.recommendQuery.mockImplementation(async ({ context }: { context: { kind: string } }) => {
      if (context.kind === 'home') return okResult([])
      return okResult([hit({ entityKey: 'resource::video::o1', resourceId: 'o1', name: '离线', availability: 'drive-offline', reference: { resourceId: 'o1', resourceType: 'video', pageId: 'videos' } })])
    })
    const { w } = await mountHome(api)
    await w.findAll('.home-recent-strip__select')[0].trigger('click')
    await flushPromises()
    await w.find('[data-testid="home-context-recommendation-item"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="home-availability-badge"]').attributes('data-status')).toBe('drive-offline')
    w.unmount()
  })

  it('unknown 推荐仍可选择并进入右栏', async () => {
    const api = installApi()
    api.recommendQuery.mockImplementation(async ({ context }: { context: { kind: string } }) => {
      if (context.kind === 'home') return okResult([])
      return okResult([hit({ entityKey: 'resource::video::u1', resourceId: 'u1', name: '未知', availability: 'unknown', reference: { resourceId: 'u1', resourceType: 'video', pageId: 'videos' } })])
    })
    const { w } = await mountHome(api)
    await w.findAll('.home-recent-strip__select')[0].trigger('click')
    await flushPromises()
    await w.find('[data-testid="home-context-recommendation-item"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="home-availability-badge"]').attributes('data-status')).toBe('unknown')
    w.unmount()
  })

  it('首页各陈列区仅渲染、未选择任何资源 → 0 次可用性探测', async () => {
    const api = installApi()
    const { w } = await mountHome(api)
    await flushPromises()
    // 最近/继续/收藏/资源包等列表仅展示，未建立选择 → 0 次批量/逐项探测
    expect(api.resolveResourcePath).toHaveBeenCalledTimes(0)
    w.unmount()
  })

  it('recent 条目选择（真实生产 DTO 不携带 resourcePath）→ 诚实 unknown / 0 次探测降级', async () => {
    const api = installApi()
    const { w } = await mountHome(api)
    await flushPromises()
    const recents = w.findAll('.home-recent-strip__select')
    expect(recents.length).toBeGreaterThan(0)
    await recents[0].trigger('click')
    await flushPromises()
    // recent DTO 只携带展示字段，无真实 resourcePath / storageBinding / isWebsite → 不探测（诚实无输入）
    expect(api.resolveResourcePath).toHaveBeenCalledTimes(0)
    expect(w.find('[data-testid="home-availability-badge"]').attributes('data-status')).toBe('unknown')
    w.unmount()
  })

  it('选择一个真实携带裸 resourcePath（storageBinding null）的普通资源 → 恰一次只读探测（null binding + 真实 originalPath + false）', async () => {
    const api = installApi()
    // 资源组反查返回一个含 v2 成员的组（v2 行真实携带裸 resourcePath、无 storageBinding）
    api.mediaGroupGetByResource.mockResolvedValue({ ok: true, data: {
      id: 'mgA1',
      pageId: 'videos',
      canonicalGroupKey: 'videos::manual::mgA1',
      displayName: '夏日物语合集',
      version: 1,
      hasMain: true,
      members: [
        { id: 'mem0', groupId: 'mgA1', resourceType: 'video', resourceId: 'v1', role: 'main', sortOrder: 0, addedAt: '2026-08-01T00:00:00.000Z', updatedAt: '2026-08-01T00:00:00.000Z' },
        { id: 'mem1', groupId: 'mgA1', resourceType: 'video', resourceId: 'v2', role: 'gallery', sortOrder: 1, addedAt: '2026-08-01T00:00:00.000Z', updatedAt: '2026-08-01T00:00:00.000Z' },
      ],
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
    } })
    // 公开成员读取只返回受控身份与展示 metadata，不传递 resourcePath 或 storageBinding。
    api.mediaGroupReadMembers.mockResolvedValue({ ok: true, data: {
      groupId: 'mgA1',
      version: 1,
      members: [
        { memberId: 'mem0', resourceType: 'video', resourceId: 'v1', role: 'main', sortOrder: 0, status: 'ready', name: '夏日物语', format: 'MP4' },
        { memberId: 'mem1', resourceType: 'video', resourceId: 'v2', role: 'gallery', sortOrder: 1, status: 'ready', name: '夏日物语OP', format: 'MP4' },
      ],
    } })
    const { w } = await mountHome(api)
    // 列表渲染未选择 → 0 次
    expect(api.resolveResourcePath).toHaveBeenCalledTimes(0)
    // 选择 recent（v1）打开右栏 → 资源组分区出现
    await w.findAll('.home-recent-strip__select')[0].trigger('click')
    await flushPromises()
    const members = w.findAll('[data-testid="home-context-group-member"]')
    expect(members.length).toBeGreaterThan(0)
    // 点击成员 v2（真实携带裸 resourcePath，storageBinding null）→ 恰一次只读探测
    await members[1].trigger('click')
    await flushPromises()
    expect(api.resolveResourcePath).toHaveBeenCalledTimes(1)
    expect(api.resolveResourcePath).toHaveBeenCalledWith(null, 'C:\\m\\v2.mp4', false)
    expect(w.find('[data-testid="home-availability-badge"]').attributes('data-status')).toBe('available')
    // 危险动作零 / resolvedPath 零写回
    expect(api.launch).toHaveBeenCalledTimes(0)
    expect(api.activityAdd).toHaveBeenCalledTimes(0)
    expect(api.sqliteSaveResource).toHaveBeenCalledTimes(0)
    expect(w.text()).not.toContain('resolvedPath')
    w.unmount()
  })
})

// ===========================================================================
// 回归 + 源码门禁 + i18n + Emoji
// ===========================================================================
describe('回归与源码门禁（23A-14）', () => {
  it('四语言 home.json 键树一致且新增可用性键为非空字符串', () => {
    const zhKeys = Object.keys(zhCNHome).sort()
    for (const home of [zhCNHome, zhTWHome, enHome, jaHome] as Array<Record<string, unknown>>) {
      expect(Object.keys(home).sort()).toEqual(zhKeys)
      for (const k of [
        'contextAvailability', 'availabilityAvailable', 'availabilityDriveOffline', 'availabilityMissing',
        'availabilityBindingRequired', 'availabilityUnknown', 'availabilityProbing', 'availabilityRedetect',
        'availabilityDriveHint',
      ]) {
        expect(home[k], k).toBeTypeOf('string')
        expect((home[k] as string).length).toBeGreaterThan(0)
      }
    }
  })

  it('Home 组件不直接调用 electronAPI.resolveResourcePath；无 savedata/sqliteSaveResource/resolvedPath/批量 Promise.all 探测', () => {
    const ctxPath = resolve(__dirname, '..', 'components', 'home', 'HomeResourceContextContent.vue')
    const hvPath = resolve(__dirname, '..', 'pages', 'HomeView.vue')
    const badgePath = resolve(__dirname, '..', 'components', 'home', 'HomeAvailabilityBadge.vue')
    for (const file of [ctxPath, hvPath, badgePath]) {
      const src = readFileSync(file, 'utf8')
      expect(src, file).not.toContain('electronAPI.resolveResourcePath')
      expect(src, file).not.toContain('saveData(')
      expect(src, file).not.toContain('sqliteSaveResource')
      expect(src, file).not.toContain('resolvedPath')
      expect(src, file).not.toContain('Promise.all')
    }
  })

  it('新增生产文件无 Emoji/符号（Emoji 门禁不退化）', () => {
    const files = [
      resolve(__dirname, '..', 'components', 'home', 'HomeAvailabilityBadge.vue'),
      resolve(__dirname, '..', 'components', 'home', 'HomeResourceContextContent.vue'),
      resolve(__dirname, '..', 'pages', 'HomeView.vue'),
    ]
    const emojiRe = /[\u{1f000}-\u{1faff}\u2600-\u27bf\u2300-\u23ff\u2b00-\u2bff\u25a0-\u25ff]/u
    for (const file of files) {
      const src = readFileSync(file, 'utf8')
      expect(src.match(emojiRe), file).toBeNull()
    }
  })

  it('本轮新增/修改生产文件 + 新增测试文件自身 无类型逃逸', () => {
    const patterns: Array<{ label: string; re: RegExp }> = [
      { label: 'as-any', re: /as\s+any\b/ },
      { label: 'anno-any', re: /:\s*any\b/ },
      { label: 'unknown-as', re: /unknown\s+as\b/ },
      { label: 'ts-ignore', re: /@ts[-]ignore/ },
      { label: 'ts-nocheck', re: /@ts[-]nocheck/ },
    ]
    const files = [
      resolve(__dirname, '..', 'components', 'home', 'HomeAvailabilityBadge.vue'),
      resolve(__dirname, '..', 'components', 'home', 'HomeResourceContextContent.vue'),
      resolve(__dirname, '..', 'pages', 'HomeView.vue'),
      resolve(__dirname, 'round23-home-availability.spec.ts'),
    ]
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      for (const p of patterns) {
        expect(text.match(p.re), file + ' 命中 ' + p.label).toBeNull()
      }
    }
  })
})
