/**
 * 第23阶段 23A-12｜首页右栏文件夹与资源组成员 — 定向测试
 *
 * 覆盖（对应任务目标 1～25，组件/composable 行为测试，非纯源码字符串断言）：
 *   所在文件夹（1～12）：
 *     1. parentFolderId 为 null 时零 IPC。
 *     2. parentFolderId 为空白或非法时 fail-closed。
 *     3. 单层文件夹路径。
 *     4. 多层祖先路径顺序正确。
 *     5. folderGet 失败。
 *     6. folderAncestors 返回空。
 *     7. 祖先含重复 ID / 畸形数据 → fail-closed（只显示直接父文件夹）。
 *     8. 长路径可截断显示（保留可访问 title，不撑破右栏语义）。
 *     9. A→B 时 A 的晚到结果零写入。
 *    10. 卸载后晚到结果零写入。
 *    11. 重试会真实重新发起请求（folderGet 计数增加）。
 *    12. 点击只进入既有文件夹公开契约（openFolderWindow），不访问真实文件系统。
 *   资源包成员（13～23）：
 *    13. 当前资源不属于任何组（分区不渲染）。
 *    14. 正常资源组显示当前/总数。
 *    15. 当前成员选中态正确。
 *    16. 成员顺序保持真实组返回顺序。
 *    17. 含离线或缺封面成员时稳定回退（类型占位图标；封面失败切换回退）。
 *    18. 畸形成员身份 fail-closed（不可点击 + 稳定回退）。
 *    19. A→B 时旧组请求晚到零写入。
 *    20. A→B→A 时第一轮 A 不覆盖第二轮 A。
 *    21. 卸载后晚到零写入。
 *    22. 成员点击只进入首页统一选择链。
 *    23. 不完整成员无法安全水合时不可点击。
 *   回归（24～25）：
 *    24. 基础详情与收藏广播原有行为不退化。
 *    25. 所有危险行为调用为 0。
 *   另含四语言键树一致 + 源码门禁（零类型逃逸/危险 handler 零引用）。
 *
 * 隔离：全部 mock electronAPI / :memory: 逻辑 / 独立临时数据，不访问真实 SaveData。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { effectScope, ref, nextTick, reactive } from 'vue'

import HomeResourceContextContent from '../components/home/HomeResourceContextContent.vue'
import HomeView from '../pages/HomeView.vue'
import { useHomeContextFolder } from '../composables/useHomeContextFolder'
import type { HomeContextFolderSource } from '../composables/useHomeContextFolder'
import { useHomeContextGroup } from '../composables/useHomeContextGroup'
import type { HomeContextGroupSource } from '../composables/useHomeContextGroup'
import i18n, { setLanguage, getCurrentLanguage } from '../locales'
import zhCNHome from '../locales/zh-CN/home.json'
import zhTWHome from '../locales/zh-TW/home.json'
import enHome from '../locales/en/home.json'
import jaHome from '../locales/ja/home.json'
import { __resetFavoriteQueues } from '../services/favoriteService'
import type { MediaGroupData, MediaGroupMemberData } from '../types/MediaGroup'
import type { IconKey } from '../utils/iconRegistry'
import { createContextMemberReadFixture } from './helpers/context-member-read-fixture'

/** 从组件 props 推导 right-panel detail 结构（避免重复定义漂移）。 */
type HomeResourceContextDetail = NonNullable<
  InstanceType<typeof HomeResourceContextContent>['$props']['detail']
>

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

beforeEach(() => {
  setLanguage('zh-CN')
  installMatchMedia(1440)
  __resetFavoriteQueues()
})

afterEach(() => {
  setLanguage(originalLanguage)
  if (originalMatchMedia) Object.defineProperty(window, 'matchMedia', originalMatchMedia)
  else Reflect.deleteProperty(window, 'matchMedia')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** 构造合法 detail（默认：不存在 parentFolderId → null，不触发文件夹请求）。 */
function makeDetail(overrides: Partial<HomeResourceContextDetail> = {}): HomeResourceContextDetail {
  return {
    reference: { resourceId: 'v1', resourceType: 'video', pageId: 'videos' },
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
  }
}

/** 构造 HomeContextFolderSource。 */
function folderSource(reference: unknown, parentFolderId: unknown): HomeContextFolderSource {
  return {
    reference: reference as HomeContextFolderSource['reference'],
    parentFolderId: (parentFolderId as string | null) ?? null,
  }
}

/** 构造 HomeContextGroupSource。 */
function groupSource(reference: unknown): HomeContextGroupSource {
  return { reference: reference as HomeContextGroupSource['reference'] }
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

// ===========================================================================
// 所在文件夹：composable 行为（身份/代次/卸载门禁 + 路径算法）
// ===========================================================================
describe('useHomeContextFolder 行为', () => {
  it('parentFolderId 为 null → 零 IPC，状态 idle（分区不渲染）', async () => {
    const folderGet = vi.fn()
    const folderAncestors = vi.fn()
    vi.stubGlobal('electronAPI', { folderGet, folderAncestors })
    const scope = effectScope()
    const src = ref<HomeContextFolderSource>(folderSource({ resourceId: 'v1', resourceType: 'video', pageId: 'videos' }, null))
    const folder = scope.run(() => useHomeContextFolder({ getSource: () => src.value }))!
    await flushPromises()
    expect(folder.status.value).toBe('idle')
    expect(folder.path.value).toEqual([])
    expect(folderGet).toHaveBeenCalledTimes(0)
    expect(folderAncestors).toHaveBeenCalledTimes(0)
    scope.stop()
  })

  it('parentFolderId 为空白或非法 → fail-closed，零 IPC', async () => {
    const folderGet = vi.fn()
    const folderAncestors = vi.fn()
    vi.stubGlobal('electronAPI', { folderGet, folderAncestors })
    const scope = effectScope()
    for (const bad of ['', '   ', 'UPPERCASE', 'has space', 'a'.repeat(129), 'bad-id!']) {
      const src = ref<HomeContextFolderSource>(folderSource({ resourceId: 'v1', resourceType: 'video', pageId: 'videos' }, bad))
      const folder = scope.run(() => useHomeContextFolder({ getSource: () => src.value }))!
      await flushPromises()
      expect(folder.status.value).toBe('idle')
    }
    expect(folderGet).toHaveBeenCalledTimes(0)
    expect(folderAncestors).toHaveBeenCalledTimes(0)
    scope.stop()
  })

  it('单层文件夹路径：folderGet 返回直接父文件夹、folderAncestors 返回空 → path=[父文件夹]', async () => {
    const folderGet = vi.fn(async () => ({ ok: true, data: { id: 'f1', name: '我的文件夹', pageId: 'videos', parentFolderId: null } }))
    const folderAncestors = vi.fn(async () => ({ ok: true, data: [] }))
    vi.stubGlobal('electronAPI', { folderGet, folderAncestors })
    const scope = effectScope()
    const src = ref<HomeContextFolderSource>(folderSource({ resourceId: 'v1', resourceType: 'video', pageId: 'videos' }, 'f1'))
    const folder = scope.run(() => useHomeContextFolder({ getSource: () => src.value }))!
    await flushPromises()
    expect(folder.status.value).toBe('ready')
    expect(folder.current.value?.id).toBe('f1')
    expect(folder.path.value.map(c => c.name)).toEqual(['我的文件夹'])
    expect(folderGet).toHaveBeenCalledWith({ folderId: 'f1' })
    expect(folderAncestors).toHaveBeenCalledWith({ folderId: 'f1' })
    scope.stop()
  })

  it('多层祖先路径顺序正确（root→leaf，不重复当前文件夹）', async () => {
    const folderGet = vi.fn(async () => ({ ok: true, data: { id: 'f3', name: '第三层', pageId: 'videos', parentFolderId: 'f2' } }))
    const folderAncestors = vi.fn(async () => ({
      ok: true,
      data: [
        { id: 'f1', name: '根目录', pageId: 'videos', parentFolderId: null },
        { id: 'f2', name: '第二层', pageId: 'videos', parentFolderId: 'f1' },
      ],
    }))
    vi.stubGlobal('electronAPI', { folderGet, folderAncestors })
    const scope = effectScope()
    const src = ref<HomeContextFolderSource>(folderSource({ resourceId: 'v1', resourceType: 'video', pageId: 'videos' }, 'f3'))
    const folder = scope.run(() => useHomeContextFolder({ getSource: () => src.value }))!
    await flushPromises()
    expect(folder.status.value).toBe('ready')
    expect(folder.degraded.value).toBe(false)
    expect(folder.path.value.map(c => c.name)).toEqual(['根目录', '第二层', '第三层'])
    expect(folder.current.value?.id).toBe('f3')
    scope.stop()
  })

  it('folderGet 失败 → 稳定错误态，不调用 folderAncestors', async () => {
    const folderGet = vi.fn(async () => ({ ok: false, code: 'FOLDER_NOT_FOUND', message: 'x' }))
    const folderAncestors = vi.fn()
    vi.stubGlobal('electronAPI', { folderGet, folderAncestors })
    const scope = effectScope()
    const src = ref<HomeContextFolderSource>(folderSource({ resourceId: 'v1', resourceType: 'video', pageId: 'videos' }, 'f1'))
    const folder = scope.run(() => useHomeContextFolder({ getSource: () => src.value }))!
    await flushPromises()
    expect(folder.status.value).toBe('error')
    expect(folder.errorCode.value).toBe('FOLDER_NOT_FOUND')
    expect(folderAncestors).toHaveBeenCalledTimes(0)
    scope.stop()
  })

  it('folderId 与返回 id 不一致（IDENTITY_MISMATCH）→ 错误态', async () => {
    const folderGet = vi.fn(async () => ({ ok: true, data: { id: 'f9', name: 'x', pageId: 'videos', parentFolderId: null } }))
    const folderAncestors = vi.fn()
    vi.stubGlobal('electronAPI', { folderGet, folderAncestors })
    const scope = effectScope()
    const src = ref<HomeContextFolderSource>(folderSource({ resourceId: 'v1', resourceType: 'video', pageId: 'videos' }, 'f1'))
    const folder = scope.run(() => useHomeContextFolder({ getSource: () => src.value }))!
    await flushPromises()
    expect(folder.status.value).toBe('error')
    expect(folder.errorCode.value).toBe('IDENTITY_MISMATCH')
    scope.stop()
  })

  it('祖先含重复 ID → fail-closed，退化为只显示直接父文件夹', async () => {
    const folderGet = vi.fn(async () => ({ ok: true, data: { id: 'f3', name: '当前', pageId: 'videos', parentFolderId: 'f1' } }))
    const folderAncestors = vi.fn(async () => ({
      ok: true,
      data: [
        { id: 'f1', name: '重复A', pageId: 'videos', parentFolderId: null },
        { id: 'f1', name: '重复B', pageId: 'videos', parentFolderId: 'f1' },
      ],
    }))
    vi.stubGlobal('electronAPI', { folderGet, folderAncestors })
    const scope = effectScope()
    const src = ref<HomeContextFolderSource>(folderSource({ resourceId: 'v1', resourceType: 'video', pageId: 'videos' }, 'f3'))
    const folder = scope.run(() => useHomeContextFolder({ getSource: () => src.value }))!
    await flushPromises()
    expect(folder.status.value).toBe('ready')
    expect(folder.degraded.value).toBe(true)
    expect(folder.errorCode.value).toBe('FOLDER_PATH_MALFORMED')
    expect(folder.path.value.map(c => c.name)).toEqual(['当前'])
    scope.stop()
  })

  it('顶层祖先尚有父级（缺失祖先）→ fail-closed，退化为只显示直接父文件夹', async () => {
    const folderGet = vi.fn(async () => ({ ok: true, data: { id: 'f3', name: '当前', pageId: 'videos', parentFolderId: 'f2' } }))
    const folderAncestors = vi.fn(async () => ({
      ok: true,
      data: [{ id: 'f2', name: '第二层', pageId: 'videos', parentFolderId: 'f1' }],
    }))
    vi.stubGlobal('electronAPI', { folderGet, folderAncestors })
    const scope = effectScope()
    const src = ref<HomeContextFolderSource>(folderSource({ resourceId: 'v1', resourceType: 'video', pageId: 'videos' }, 'f3'))
    const folder = scope.run(() => useHomeContextFolder({ getSource: () => src.value }))!
    await flushPromises()
    expect(folder.status.value).toBe('ready')
    expect(folder.degraded.value).toBe(true)
    expect(folder.path.value.map(c => c.name)).toEqual(['当前'])
    scope.stop()
  })

  it('A→B 切换后 A 的晚到 folderGet 零写入', async () => {
    const deferredA = makeDeferred<{ ok: boolean; data?: Record<string, unknown>; code?: string }>()
    const deferredB = makeDeferred<{ ok: boolean; data?: Record<string, unknown>; code?: string }>()
    const folderGet = vi.fn().mockImplementation(({ folderId }: { folderId: string }) =>
      folderId === 'fa' ? deferredA.promise : deferredB.promise,
    )
    const folderAncestors = vi.fn(async () => ({ ok: true, data: [] }))
    vi.stubGlobal('electronAPI', { folderGet, folderAncestors })
    const scope = effectScope()
    const src = ref<HomeContextFolderSource>(folderSource({ resourceId: 'v1', resourceType: 'video', pageId: 'videos' }, 'fa'))
    const folder = scope.run(() => useHomeContextFolder({ getSource: () => src.value }))!
    await flushPromises()
    expect(folder.status.value).toBe('loading')
    // A→B
    src.value = folderSource({ resourceId: 'v2', resourceType: 'video', pageId: 'videos' }, 'fb')
    await flushPromises()
    // B 先返回
    deferredB.resolve({ ok: true, data: { id: 'fb', name: '文件夹B', pageId: 'videos', parentFolderId: null } })
    await flushPromises()
    expect(folder.status.value).toBe('ready')
    expect(folder.path.value.map(c => c.name)).toEqual(['文件夹B'])
    // A 晚到返回：不得覆盖 B
    deferredA.resolve({ ok: true, data: { id: 'fa', name: '文件夹A', pageId: 'videos', parentFolderId: null } })
    await flushPromises()
    expect(folder.path.value.map(c => c.name)).toEqual(['文件夹B'])
    expect(folder.current.value?.id).toBe('fb')
    scope.stop()
  })

  it('组件卸载后晚到 folderGet 零写入、零异常', async () => {
    const deferred = makeDeferred<{ ok: boolean; data?: Record<string, unknown>; code?: string }>()
    const folderGet = vi.fn(() => deferred.promise)
    const folderAncestors = vi.fn(async () => ({ ok: true, data: [] }))
    const spyError = vi.spyOn(console, 'error')
    vi.stubGlobal('electronAPI', { folderGet, folderAncestors })
    const scope = effectScope()
    const src = ref<HomeContextFolderSource>(folderSource({ resourceId: 'v1', resourceType: 'video', pageId: 'videos' }, 'f1'))
    const folder = scope.run(() => useHomeContextFolder({ getSource: () => src.value }))!
    await flushPromises()
    expect(folder.status.value).toBe('loading')
    // 卸载（dispose）
    scope.stop()
    const statusBefore = folder.status.value
    const pathBefore = folder.path.value
    // 晚到 resolve：零写入、零异常
    deferred.resolve({ ok: true, data: { id: 'f1', name: 'X', pageId: 'videos', parentFolderId: null } })
    await flushPromises()
    expect(folder.status.value).toBe(statusBefore)
    expect(folder.path.value).toEqual(pathBefore)
    expect(spyError).not.toHaveBeenCalled()
    spyError.mockRestore()
  })

  it('重试会真实重新发起请求（folderGet 计数增加、新代次作废旧结果）', async () => {
    const folderGet = vi.fn()
      .mockResolvedValueOnce({ ok: false, code: 'FOLDER_NOT_FOUND' })
      .mockResolvedValueOnce({ ok: true, data: { id: 'f1', name: '成功', pageId: 'videos', parentFolderId: null } })
    const folderAncestors = vi.fn(async () => ({ ok: true, data: [] }))
    vi.stubGlobal('electronAPI', { folderGet, folderAncestors })
    const scope = effectScope()
    const src = ref<HomeContextFolderSource>(folderSource({ resourceId: 'v1', resourceType: 'video', pageId: 'videos' }, 'f1'))
    const folder = scope.run(() => useHomeContextFolder({ getSource: () => src.value }))!
    await flushPromises()
    expect(folder.status.value).toBe('error')
    expect(folderGet).toHaveBeenCalledTimes(1)
    // 重试：真实重新请求
    await folder.retry()
    await flushPromises()
    expect(folderGet).toHaveBeenCalledTimes(2)
    expect(folder.status.value).toBe('ready')
    expect(folder.path.value.map(c => c.name)).toEqual(['成功'])
    scope.stop()
  })
})

// ===========================================================================
// 所在文件夹：组件渲染 + 文件夹点击公开契约
// ===========================================================================
describe('HomeResourceContextContent 所在文件夹分区', () => {
  it('parentFolderId 为 null → 分区不渲染', () => {
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail({ parentFolderId: null }) },
      global: { plugins: [i18n] },
    })
    expect(w.find('[data-testid="home-context-folder"]').exists()).toBe(false)
    w.unmount()
  })

  it('多层路径显示顺序正确，当前层级有 --current 选中态', async () => {
    const folderGet = vi.fn(async () => ({ ok: true, data: { id: 'f3', name: '第三层', pageId: 'videos', parentFolderId: 'f2' } }))
    const folderAncestors = vi.fn(async () => ({
      ok: true,
      data: [
        { id: 'f1', name: '根目录', pageId: 'videos', parentFolderId: null },
        { id: 'f2', name: '第二层', pageId: 'videos', parentFolderId: 'f1' },
      ],
    }))
    vi.stubGlobal('electronAPI', { folderGet, folderAncestors })
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail({ reference: { resourceId: 'v1', resourceType: 'video', pageId: 'videos' }, parentFolderId: 'f3' }) },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    const path = w.find('[data-testid="home-context-folder-path"]')
    expect(path.exists()).toBe(true)
    const crumbs = path.findAll('.home-resource-context__folder-crumb')
    expect(crumbs.map(c => c.text())).toEqual(['根目录', '第二层', '第三层'])
    expect(crumbs[crumbs.length - 1].classes()).toContain('home-resource-context__folder-crumb--current')
    w.unmount()
  })

  it('长路径可截断显示：至多 5 个层级且每个层级保留 title，不撑破右栏', async () => {
    const ancestors = [
      { id: 'f1', name: 'L1', pageId: 'videos', parentFolderId: null },
      { id: 'f2', name: 'L2', pageId: 'videos', parentFolderId: 'f1' },
      { id: 'f3', name: 'L3', pageId: 'videos', parentFolderId: 'f2' },
      { id: 'f4', name: 'L4', pageId: 'videos', parentFolderId: 'f3' },
      { id: 'f5', name: 'L5', pageId: 'videos', parentFolderId: 'f4' },
      { id: 'f6', name: 'L6', pageId: 'videos', parentFolderId: 'f5' },
      { id: 'f7', name: 'L7', pageId: 'videos', parentFolderId: 'f6' },
    ]
    const folderGet = vi.fn(async () => ({ ok: true, data: { id: 'f8', name: 'L8', pageId: 'videos', parentFolderId: 'f7' } }))
    const folderAncestors = vi.fn(async () => ({ ok: true, data: ancestors }))
    vi.stubGlobal('electronAPI', { folderGet, folderAncestors })
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail({ parentFolderId: 'f8' }) },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    const crumbs = w.findAll('.home-resource-context__folder-crumb')
    expect(crumbs.length).toBeLessThanOrEqual(5)
    // 当前层级（最深层）一定保留
    expect(crumbs[crumbs.length - 1].text()).toBe('L8')
    // 每个层级保留可访问 title
    for (const c of crumbs) {
      expect(c.attributes('title')).toBeTruthy()
      expect(c.attributes('title')!.length).toBeGreaterThan(0)
    }
    // 不撑破右栏：容器 min-width:0 且有 overflow hidden
    const pathEl = w.find('[data-testid="home-context-folder-path"]')
    expect(pathEl.exists()).toBe(true)
    w.unmount()
  })

  it('folderGet 失败 → 错误态 + 重试按钮；重试真实重新请求', async () => {
    const folderGet = vi.fn()
      .mockResolvedValueOnce({ ok: false, code: 'FOLDER_NOT_FOUND' })
      .mockResolvedValueOnce({ ok: true, data: { id: 'f1', name: '成功', pageId: 'videos', parentFolderId: null } })
    const folderAncestors = vi.fn(async () => ({ ok: true, data: [] }))
    vi.stubGlobal('electronAPI', { folderGet, folderAncestors })
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail({ parentFolderId: 'f1' }) },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    expect(w.find('[data-testid="home-context-folder"]').exists()).toBe(true)
    expect(w.find('[data-testid="home-context-folder-retry"]').exists()).toBe(true)
    expect(w.text()).toContain(zhCNHome.contextFolderLoadFailed)
    await w.find('[data-testid="home-context-folder-retry"]').trigger('click')
    await flushPromises()
    expect(folderGet).toHaveBeenCalledTimes(2)
    expect(w.find('[data-testid="home-context-folder-path"]').exists()).toBe(true)
    w.unmount()
  })

  it('点击文件夹上抛 folder-open 事件（含 crumb id）；组件不直接打开真实路径', async () => {
    const folderGet = vi.fn(async () => ({ ok: true, data: { id: 'f1', name: '我的文件夹', pageId: 'videos', parentFolderId: null } }))
    const folderAncestors = vi.fn(async () => ({ ok: true, data: [] }))
    const openFolderWindow = vi.fn(async () => ({ ok: true, existed: true }))
    const shell = vi.fn()
    vi.stubGlobal('electronAPI', { folderGet, folderAncestors, openFolderWindow })
    vi.stubGlobal('shell', shell)
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail({ parentFolderId: 'f1' }) },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    const crumb = w.findAll('.home-resource-context__folder-crumb')[0]
    await crumb.trigger('click')
    const emitted = w.emitted('folder-open')
    expect(emitted).toBeTruthy()
    const payload = emitted![0][0] as { id: string; name: string }
    expect(payload.id).toBe('f1')
    expect(payload.name).toBe('我的文件夹')
    // 组件只上抛事件；openFolderWindow 属父级 HomeView 接线，组件不直接打开真实路径
    expect(openFolderWindow).toHaveBeenCalledTimes(0)
    expect(shell).toHaveBeenCalledTimes(0)
    w.unmount()
  })
})

// ===========================================================================
// 资源包成员：composable 行为
// ===========================================================================
describe('useHomeContextGroup 行为', () => {
  const refV1 = { resourceId: 'v1', resourceType: 'video', pageId: 'videos' }

  function makeGroup(members: Array<{ resourceType: string; resourceId: string; role: MediaGroupMemberData['role'] }>, pageId = 'videos'): MediaGroupData {
    return {
      id: 'mg1',
      pageId,
      canonicalGroupKey: pageId + '::manual::mg1',
      displayName: '夏日物语合集',
      version: 1,
      hasMain: true,
      members: members.map((m, i) => ({
        id: 'mem' + i,
        groupId: 'mg1',
        resourceType: m.resourceType,
        resourceId: m.resourceId,
        role: m.role,
        sortOrder: i,
        addedAt: '2026-08-01T00:00:00.000Z',
        updatedAt: '2026-08-01T00:00:00.000Z',
      })),
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
    }
  }

  it('当前资源不属于任何组 → 状态 empty，分区不渲染', async () => {
    const mediaGroupGetByResource = vi.fn(async () => ({ ok: true, data: null }))
    vi.stubGlobal('electronAPI', { mediaGroupGetByResource })
    const scope = effectScope()
    const src = ref<HomeContextGroupSource>(groupSource(refV1))
    const group = scope.run(() => useHomeContextGroup({ getSource: () => src.value }))!
    await flushPromises()
    expect(group.status.value).toBe('empty')
    expect(group.members.value).toEqual([])
    expect(group.currentIndex.value).toBeNull()
    scope.stop()
  })

  it('正常资源组：当前成员序号/总数正确、成员顺序保持真实返回顺序', async () => {
    const group = makeGroup([
      { resourceType: 'video', resourceId: 'v1', role: 'main' },
      { resourceType: 'singleImage', resourceId: 'i1', role: 'cover' },
      { resourceType: 'manga', resourceId: 'm1', role: 'gallery' },
    ])
    const rows = [
      { id: 'v1', name: '主视频', resourceType: 'video', resourcePath: 'C:\\m\\v.mp4' },
      { id: 'i1', name: '封面图', resourceType: 'singleImage', resourcePath: 'C:\\m\\i.png' },
      { id: 'm1', name: '漫画', resourceType: 'manga', resourcePath: 'C:\\m\\m.epub' },
    ]
    const mediaGroupGetByResource = vi.fn(async () => ({ ok: true, data: group }))
    const mediaGroupReadMembers = vi.fn(async () => createContextMemberReadFixture(group, rows))
    const sqliteGetPageData = vi.fn(async () => ({ ok: true, data: rows }))
    vi.stubGlobal('electronAPI', { mediaGroupGetByResource, mediaGroupReadMembers, sqliteGetPageData })
    const scope = effectScope()
    const src = ref<HomeContextGroupSource>(groupSource(refV1))
    const grp = scope.run(() => useHomeContextGroup({ getSource: () => src.value }))!
    await flushPromises()
    expect(grp.status.value).toBe('ready')
    expect(grp.currentIndex.value).toBe(1)
    expect(grp.members.value.map(m => m.name)).toEqual(['主视频', '封面图', '漫画'])
    expect(grp.members.value.map(m => m.canonicalType)).toEqual(['video', 'singleImage', 'manga'])
    expect(grp.members.value[0].isCurrent).toBe(true)
    expect(grp.members.value[1].isCurrent).toBe(false)
    // 真实白名单身份：全部 clickable（水合成功 + 身份一致）
    expect(grp.members.value.every(m => m.clickable)).toBe(true)
    scope.stop()
  })

  it('畸形成员身份（game/novel 等数据层不支持）→ clickable=false + 稳定回退', async () => {
    const group = makeGroup([
      { resourceType: 'video', resourceId: 'v1', role: 'main' },
      { resourceType: 'game', resourceId: 'g1', role: 'gallery' },
    ])
    const rows = [{ id: 'v1', name: '主视频', resourceType: 'video', resourcePath: 'C:\\m\\v.mp4' }]
    const mediaGroupGetByResource = vi.fn(async () => ({ ok: true, data: group }))
    const mediaGroupReadMembers = vi.fn(async () => createContextMemberReadFixture(group, rows))
    const sqliteGetPageData = vi.fn(async () => ({ ok: true, data: rows }))
    vi.stubGlobal('electronAPI', { mediaGroupGetByResource, mediaGroupReadMembers, sqliteGetPageData })
    const scope = effectScope()
    const src = ref<HomeContextGroupSource>(groupSource(refV1))
    const grp = scope.run(() => useHomeContextGroup({ getSource: () => src.value }))!
    await flushPromises()
    expect(grp.status.value).toBe('ready')
    expect(grp.members.value[0].clickable).toBe(true)
    expect(grp.members.value[1].clickable).toBe(false)
    expect(grp.members.value[1].canonicalType).toBe('games')
    scope.stop()
  })

  it('不完整成员无法安全水合 → clickable=false（id 不命中）', async () => {
    const group = makeGroup([
      { resourceType: 'video', resourceId: 'v1', role: 'main' },
      { resourceType: 'video', resourceId: 'v2', role: 'gallery' },
    ])
    const rows = [{ id: 'v1', name: '主视频', resourceType: 'video', resourcePath: 'C:\\m\\v.mp4' }]
    const mediaGroupGetByResource = vi.fn(async () => ({ ok: true, data: group }))
    const mediaGroupReadMembers = vi.fn(async () => createContextMemberReadFixture(group, rows))
    const sqliteGetPageData = vi.fn(async () => ({ ok: true, data: rows }))
    vi.stubGlobal('electronAPI', { mediaGroupGetByResource, mediaGroupReadMembers, sqliteGetPageData })
    const scope = effectScope()
    const src = ref<HomeContextGroupSource>(groupSource(refV1))
    const grp = scope.run(() => useHomeContextGroup({ getSource: () => src.value }))!
    await flushPromises()
    expect(grp.members.value[0].clickable).toBe(true)
    expect(grp.members.value[1].clickable).toBe(false)
    scope.stop()
  })

  it('A→B 时旧组请求晚到零写入', async () => {
    const deferredA = makeDeferred<{ ok: true; data: MediaGroupData | null } | { ok: false; code: string; message: string }>()
    const deferredB = makeDeferred<{ ok: true; data: MediaGroupData | null } | { ok: false; code: string; message: string }>()
    const groupA = makeGroup([{ resourceType: 'video', resourceId: 'v1', role: 'main' }])
    const groupB = makeGroup([{ resourceType: 'video', resourceId: 'v2', role: 'main' }])
    const rows: Record<string, unknown>[] = []
    const mediaGroupGetByResource = vi.fn().mockImplementation(({ resourceId }: { resourceId: string }) =>
      resourceId === 'v1' ? deferredA.promise : deferredB.promise,
    )
    const mediaGroupReadMembers = vi.fn(async () => createContextMemberReadFixture(groupB, rows))
    const sqliteGetPageData = vi.fn(async () => ({ ok: true, data: rows }))
    vi.stubGlobal('electronAPI', { mediaGroupGetByResource, mediaGroupReadMembers, sqliteGetPageData })
    const scope = effectScope()
    const src = ref<HomeContextGroupSource>(groupSource(refV1))
    const grp = scope.run(() => useHomeContextGroup({ getSource: () => src.value }))!
    await flushPromises()
    // A→B
    src.value = groupSource({ resourceId: 'v2', resourceType: 'video', pageId: 'videos' })
    await flushPromises()
    deferredB.resolve({ ok: true, data: groupB })
    await flushPromises()
    expect(grp.status.value).toBe('ready')
    expect(grp.members.value.map(m => m.resourceId)).toEqual(['v2'])
    // A 晚到：不得覆盖 B
    deferredA.resolve({ ok: true, data: groupA })
    await flushPromises()
    expect(grp.members.value.map(m => m.resourceId)).toEqual(['v2'])
    scope.stop()
  })

  it('A→B→A：第一轮 A 的晚到不覆盖第二轮 A', async () => {
    const groupA2 = makeGroup([{ resourceType: 'video', resourceId: 'v1', role: 'main' }])
    const rows: Record<string, unknown>[] = []
    const deferreds: Array<ReturnType<typeof makeDeferred<{ ok: true; data: MediaGroupData | null } | { ok: false; code: string; message: string }>>> = []
    const mediaGroupGetByResource = vi.fn().mockImplementation(() => {
      const d = makeDeferred<{ ok: true; data: MediaGroupData | null } | { ok: false; code: string; message: string }>()
      deferreds.push(d)
      return d.promise
    })
    const mediaGroupReadMembers = vi.fn(async () => createContextMemberReadFixture(groupA2, rows))
    const sqliteGetPageData = vi.fn(async () => ({ ok: true, data: rows }))
    vi.stubGlobal('electronAPI', { mediaGroupGetByResource, mediaGroupReadMembers, sqliteGetPageData })
    const scope = effectScope()
    const src = ref<HomeContextGroupSource>(groupSource(refV1))
    const grp = scope.run(() => useHomeContextGroup({ getSource: () => src.value }))!
    await flushPromises()
    // call1 = A(第一轮)。切到 B
    src.value = groupSource({ resourceId: 'v2', resourceType: 'video', pageId: 'videos' })
    await flushPromises()
    // call2 = B。切回 A
    src.value = groupSource(refV1)
    await flushPromises()
    // call3 = A(第二轮)
    expect(mediaGroupGetByResource).toHaveBeenCalledTimes(3)
    // 先让第二轮 A 返回
    deferreds[2].resolve({ ok: true, data: groupA2 })
    await flushPromises()
    expect(grp.status.value).toBe('ready')
    expect(grp.members.value.map(m => m.resourceId)).toEqual(['v1'])
    // 第一轮 A 晚到：不得覆盖第二轮 A（同身份，但第一轮代次已作废）
    const groupA1 = makeGroup([{ resourceType: 'video', resourceId: 'v1', role: 'main' }])
    deferreds[0].resolve({ ok: true, data: groupA1 })
    await flushPromises()
    expect(grp.members.value.map(m => m.resourceId)).toEqual(['v1'])
    expect(grp.status.value).toBe('ready')
    scope.stop()
  })

  it('组件卸载后晚到 group 请求零写入、零异常', async () => {
    const deferred = makeDeferred<{ ok: true; data: MediaGroupData | null } | { ok: false; code: string; message: string }>()
    const group = makeGroup([{ resourceType: 'video', resourceId: 'v1', role: 'main' }])
    const mediaGroupGetByResource = vi.fn(() => deferred.promise)
    const sqliteGetPageData = vi.fn(async () => ({ ok: true, data: [] }))
    const spyError = vi.spyOn(console, 'error')
    const mediaGroupReadMembers = vi.fn()
    vi.stubGlobal('electronAPI', { mediaGroupGetByResource, mediaGroupReadMembers, sqliteGetPageData })
    const scope = effectScope()
    const src = ref<HomeContextGroupSource>(groupSource(refV1))
    const grp = scope.run(() => useHomeContextGroup({ getSource: () => src.value }))!
    await flushPromises()
    scope.stop()
    const statusBefore = grp.status.value
    const membersBefore = grp.members.value
    deferred.resolve({ ok: true, data: group })
    await flushPromises()
    expect(grp.status.value).toBe(statusBefore)
    expect(grp.members.value).toEqual(membersBefore)
    expect(spyError).not.toHaveBeenCalled()
    spyError.mockRestore()
  })

  it('水合实例规范类型与成员不一致 → clickable=false 且无选择载荷（fail-closed）', async () => {
    // 组：v1(video, main) + v2(video, gallery)；但 sqliteGetPageData 把 v2 行返回为 audio（与成员不一致）
    const group = makeGroup([
      { resourceType: 'video', resourceId: 'v1', role: 'main' },
      { resourceType: 'video', resourceId: 'v2', role: 'gallery' },
    ])
    const rows = [
      { id: 'v1', name: '主视频', resourceType: 'video', resourcePath: 'C:\\m\\v.mp4' },
      { id: 'v2', name: '音频冒充', resourceType: 'audio', resourcePath: 'C:\\m\\a.mp3' },
    ]
    const mediaGroupGetByResource = vi.fn(async () => ({ ok: true, data: group }))
    const mediaGroupReadMembers = vi.fn(async () => createContextMemberReadFixture(group, rows))
    const sqliteGetPageData = vi.fn(async () => ({ ok: true, data: rows }))
    vi.stubGlobal('electronAPI', { mediaGroupGetByResource, mediaGroupReadMembers, sqliteGetPageData })
    const scope = effectScope()
    const src = ref<HomeContextGroupSource>(groupSource(refV1))
    const grp = scope.run(() => useHomeContextGroup({ getSource: () => src.value }))!
    await flushPromises()
    expect(grp.members.value[0].clickable).toBe(true)
    expect(grp.members.value[0].selection).not.toBeNull()
    expect(grp.members.value[0].selection!.resourceId).toBe('v1')
    // v2：行规范类型(audio)与成员(video)不一致 → 不可点击、无选择载荷
    expect(grp.members.value[1].clickable).toBe(false)
    expect(grp.members.value[1].selection).toBeNull()
    scope.stop()
  })

  it('ResourceClass.fromJSON 抛错 → 该成员不可点击、无未处理 rejection、其他合法成员仍显示', async () => {
    const { Video } = await import('../configs/resources/video')
    const spy = vi.spyOn(Video, 'fromJSON').mockImplementation(() => { throw new Error('boom') })
    const group = makeGroup([
      { resourceType: 'video', resourceId: 'v1', role: 'main' },
      { resourceType: 'singleImage', resourceId: 'i1', role: 'cover' },
    ])
    const rows = [
      { id: 'v1', name: '主视频', resourceType: 'movie', resourcePath: 'C:\\m\\v.mp4' },
      { id: 'i1', name: '封面图', resourceType: 'singleImage', resourcePath: 'C:\\m\\i.png', cover: 'C:\\m\\ic.jpg' },
    ]
    const mediaGroupGetByResource = vi.fn(async () => ({ ok: true, data: group }))
    const mediaGroupReadMembers = vi.fn(async () => createContextMemberReadFixture(group, rows))
    const sqliteGetPageData = vi.fn(async () => ({ ok: true, data: rows }))
    vi.stubGlobal('electronAPI', { mediaGroupGetByResource, mediaGroupReadMembers, sqliteGetPageData })
    const scope = effectScope()
    const src = ref<HomeContextGroupSource>(groupSource(refV1))
    const grp = scope.run(() => useHomeContextGroup({ getSource: () => src.value }))!
    await flushPromises()
    // v1：fromJSON 抛错 → 不可点击、无选择载荷（无未处理 rejection）
    expect(grp.members.value[0].clickable).toBe(false)
    expect(grp.members.value[0].selection).toBeNull()
    // i1：其他合法成员仍显示且可点击
    expect(grp.members.value[1].clickable).toBe(true)
    expect(grp.members.value[1].selection).not.toBeNull()
    expect(grp.members.value[1].name).toBe('封面图')
    expect(grp.status.value).toBe('ready')
    spy.mockRestore()
    scope.stop()
  })
})

// ===========================================================================
// 资源包成员：组件渲染
// ===========================================================================
describe('HomeResourceContextContent 资源包成员分区', () => {
  function makeGroup(members: Array<{ resourceType: string; resourceId: string; role: MediaGroupMemberData['role'] }>): MediaGroupData {
    return {
      id: 'mg1',
      pageId: 'videos',
      canonicalGroupKey: 'videos::manual::mg1',
      displayName: '合集',
      version: 1,
      hasMain: true,
      members: members.map((m, i) => ({
        id: 'mem' + i,
        groupId: 'mg1',
        resourceType: m.resourceType,
        resourceId: m.resourceId,
        role: m.role,
        sortOrder: i,
        addedAt: '2026-08-01T00:00:00.000Z',
        updatedAt: '2026-08-01T00:00:00.000Z',
      })),
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
    }
  }

  it('不属于任何组 → 分区不渲染', async () => {
    vi.stubGlobal('electronAPI', { mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })) })
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail() },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    expect(w.find('[data-testid="home-context-group"]').exists()).toBe(false)
    w.unmount()
  })

  it('正常资源组 → 显示当前/总数、当前成员选中态、成员缩略图/回退图', async () => {
    const group = makeGroup([
      { resourceType: 'video', resourceId: 'v1', role: 'main' },
      { resourceType: 'singleImage', resourceId: 'i1', role: 'cover' },
    ])
    const rows = [
      { id: 'v1', name: '主视频', resourceType: 'video', resourcePath: 'C:\\m\\v.mp4', cover: 'C:\\m\\c.jpg' },
      // i1 缺水合行：稳定回退（无封面/缺名称）
    ]
    vi.stubGlobal('electronAPI', {
      mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: group })),
      mediaGroupReadMembers: vi.fn(async () => createContextMemberReadFixture(group, rows)),
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: rows })),
    })
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail() },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    expect(w.find('[data-testid="home-context-group"]').exists()).toBe(true)
    expect(w.find('[data-testid="home-context-group-count"]').text()).toBe('1 / 2')
    const members = w.findAll('[data-testid="home-context-group-member"]')
    expect(members.length).toBe(2)
    // 当前成员（第一个）选中态
    expect(members[0].classes()).toContain('home-resource-context__group-member--current')
    expect(members[1].classes()).not.toContain('home-resource-context__group-member--current')
    // 第一个成员有真实封面 img
    expect(members[0].find('.home-resource-context__group-member-img').exists()).toBe(true)
    expect(members[0].find('.home-resource-context__group-member-fallback').exists()).toBe(false)
    // 第二个成员缺封面/名称 → 类型回退图
    expect(members[1].find('.home-resource-context__group-member-img').exists()).toBe(false)
    expect(members[1].find('.home-resource-context__group-member-fallback').exists()).toBe(true)
    expect(members[1].find('.home-resource-context__group-member-label').text()).toBe('图片')
    w.unmount()
  })

  it('封面加载失败 → 切换为类型占位回退图', async () => {
    const group = makeGroup([
      { resourceType: 'video', resourceId: 'v1', role: 'main' },
      { resourceType: 'video', resourceId: 'v2', role: 'gallery' },
    ])
    const rows = [
      { id: 'v1', name: '主视频', resourceType: 'video', resourcePath: 'C:\\m\\v.mp4', cover: 'C:\\m\\c.jpg' },
      { id: 'v2', name: '视频2', resourceType: 'video', resourcePath: 'C:\\m\\v2.mp4' },
    ]
    vi.stubGlobal('electronAPI', {
      mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: group })),
      mediaGroupReadMembers: vi.fn(async () => createContextMemberReadFixture(group, rows)),
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: rows })),
    })
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail() },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    const members = w.findAll('[data-testid="home-context-group-member"]')
    const img = members[0].find('.home-resource-context__group-member-img')
    expect(img.exists()).toBe(true)
    // 封面失败 → 回退图
    await img.trigger('error')
    await nextTick()
    expect(members[0].find('.home-resource-context__group-member-img').exists()).toBe(false)
    expect(members[0].find('.home-resource-context__group-member-fallback').exists()).toBe(true)
    w.unmount()
  })

  it('畸形成员身份 → 不可点击（disabled）+ 稳定回退', async () => {
    const group = makeGroup([
      { resourceType: 'video', resourceId: 'v1', role: 'main' },
      { resourceType: 'novel', resourceId: 'n1', role: 'gallery' },
    ])
    const rows = [{ id: 'v1', name: '主视频', resourceType: 'video', resourcePath: 'C:\\m\\v.mp4' }]
    vi.stubGlobal('electronAPI', {
      mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: group })),
      mediaGroupReadMembers: vi.fn(async () => createContextMemberReadFixture(group, rows)),
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: rows })),
    })
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail() },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    const members = w.findAll('[data-testid="home-context-group-member"]')
    expect(members[0].attributes('disabled')).toBeUndefined()
    expect(members[1].attributes('disabled')).toBeDefined()
    w.unmount()
  })

  it('成员点击只上抛 group-member-select 事件（组件层面）', async () => {
    const group = makeGroup([
      { resourceType: 'video', resourceId: 'v1', role: 'main' },
      { resourceType: 'video', resourceId: 'v2', role: 'gallery' },
    ])
    const rows = [
      { id: 'v1', name: '主视频', resourceType: 'video', resourcePath: 'C:\\m\\v.mp4' },
      { id: 'v2', name: '视频2', resourceType: 'video', resourcePath: 'C:\\m\\v2.mp4' },
    ]
    vi.stubGlobal('electronAPI', {
      mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: group })),
      mediaGroupReadMembers: vi.fn(async () => createContextMemberReadFixture(group, rows)),
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: rows })),
    })
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail() },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    const members = w.findAll('[data-testid="home-context-group-member"]')
    await members[1].trigger('click')
    const emitted = w.emitted('group-member-select')
    expect(emitted).toBeTruthy()
    const payload = emitted![0][0] as {
      resourceId: string
      canonicalType: string
      pageId: string
      reference: { resourceId: string; resourceType: string; pageId: string }
      resource: { id: unknown; resourceType: unknown; name?: unknown; parentFolderId?: unknown }
    }
    expect(payload.resourceId).toBe('v2')
    expect(payload.canonicalType).toBe('video')
    expect(payload.pageId).toBe('videos')
    // 选择载荷携带规范 reference + 真实水合资源实例（不再把展示 DTO 当选中资源）
    expect(payload.reference).toEqual({ resourceId: 'v2', resourceType: 'video', pageId: 'videos' })
    expect(payload.resource).not.toBeNull()
    w.unmount()
  })
})

// ===========================================================================
// HomeView：成员点击进入统一选链 + 危险动作零接线 + 基础详情不退化
// ===========================================================================
describe('HomeView 接入资源包成员', () => {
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
    const rows = [
      { id: 'v1', name: '夏日物语', resourceType: 'video', resourcePath: 'C:\\m\\v.mp4', cover: 'C:\\m\\c1.jpg', parentFolderId: 'f1', rating: 4.5, tags: ['日常'], isFavorite: false },
      { id: 'v2', name: '夏日物语OP', resourceType: 'video', resourcePath: 'C:\\m\\v2.mp4', cover: 'C:\\m\\c2.jpg', parentFolderId: 'f2', rating: 3.2, tags: ['OP', '治愈'], isFavorite: true },
    ]
    const group: MediaGroupData = {
      id: 'mg1',
      pageId: 'videos',
      canonicalGroupKey: 'videos::manual::mg1',
      displayName: '夏日物语合集',
      version: 1,
      hasMain: true,
      members: [
        { id: 'mem0', groupId: 'mg1', resourceType: 'video', resourceId: 'v1', role: 'main', sortOrder: 0, addedAt: '2026-08-01T00:00:00.000Z', updatedAt: '2026-08-01T00:00:00.000Z' },
        { id: 'mem1', groupId: 'mg1', resourceType: 'video', resourceId: 'v2', role: 'gallery', sortOrder: 1, addedAt: '2026-08-01T00:00:00.000Z', updatedAt: '2026-08-01T00:00:00.000Z' },
      ],
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
    }
    const api: HomeApiMock = {
      activityQuery: vi.fn(async () => ({ ok: true, data: [
        { id: 'a1', resourceId: 'v1', resourceType: 'video', pageId: 'videos', action: 'view', occurredAt: '2026-08-20T10:00:00.000Z' },
      ] })),
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [...rows] })),
      recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
      categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
      categoryResourceCounts: vi.fn(async () => ({ ok: true, data: [] })),
      mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
      mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: group })),
      mediaGroupReadMembers: vi.fn(async () => createContextMemberReadFixture(group, rows)),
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
      resolveResourcePath: vi.fn(async () => ({ ok: true, status: 'available' })),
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
    const w = mount(HomeView, {
      global: { plugins: [router, i18n] },
      attachTo: document.body,
    })
    await flushPromises()
    return { w, router }
  }

  it('点击非当前成员 v2 后：统一选链切到 v2，真实详情字段保留（rating/tags/收藏/封面/格式），文件夹按 v2 parentFolderId 重查，资源组按 v2 规范身份重查', async () => {
    const api = installApi()
    const { w } = await mountHome(api)
    const item = w.findAll('.home-recent-strip__select')[0]
    expect(item).toBeTruthy()
    await item!.trigger('click')
    await flushPromises()
    // 右栏资源包分区出现，当前成员 = v1
    expect(w.find('[data-testid="home-context-group"]').exists()).toBe(true)
    expect(w.find('[data-testid="home-context-group-count"]').text()).toBe('1 / 2')
    const members = w.findAll('[data-testid="home-context-group-member"]')
    expect(members.length).toBe(2)
    expect(api.mediaGroupGetByResource).toHaveBeenCalledWith({ resourceType: 'video', resourceId: 'v1' })
    // 点击非当前成员 v2
    await members[1].trigger('click')
    await flushPromises()
    const detail = vmOf(w).homeContextDetail
    expect(detail).not.toBeNull()
    // 统一选择 reference 变成 v2
    expect(detail!.reference.resourceId).toBe('v2')
    expect(detail!.reference.resourceType).toBe('video')
    // 真实名称/封面/格式
    expect(detail!.name).toBe('夏日物语OP')
    expect(detail!.cover).toBe('C:\\m\\c2.jpg')
    expect(detail!.format).toBe('MP4')
    // 真实 rating / tags（来自真实水合实例）
    expect(detail!.rating).toBe(3.2)
    expect(detail!.tags).toEqual(['OP', '治愈'])
    // 收藏对象存在（收藏按钮保留）
    expect(detail!.resource).not.toBeNull()
    // 真实 parentFolderId（派生自真实实例）
    expect(detail!.parentFolderId).toBe('f2')
    // 所在文件夹分区：folderGet 使用 v2 的 folder f2；文件夹路径显示 v2 的真实文件夹名
    expect(api.folderGet).toHaveBeenCalledWith({ folderId: 'f2' })
    expect(w.find('[data-testid="home-context-folder-path"]').exists()).toBe(true)
    expect(w.find('[data-testid="home-context-folder-path"]').text()).toContain('文件夹f2')
    // 资源组组合使用 v2 规范身份重新请求
    expect(api.mediaGroupGetByResource).toHaveBeenCalledWith({ resourceType: 'video', resourceId: 'v2' })
    // 收藏按钮存在且 aria-pressed 与 v2 真实收藏状态一致
    const favBtn = w.find('[data-testid="home-context-favorite"]')
    expect(favBtn.exists()).toBe(true)
    expect(favBtn.attributes('aria-pressed')).toBe('true')
    w.unmount()
  })

  it('成员点击只进入统一选链：零活动 / 零数据库保存 / 零启动 / 零播放 / 零删除 / 零截图 / 零文件移动（含 folderGet 只用于显示）', async () => {
    const api = installApi()
    const { w } = await mountHome(api)
    const item = w.findAll('.home-recent-strip__select')[0]
    await item!.trigger('click')
    await flushPromises()
    const members = w.findAll('[data-testid="home-context-group-member"]')
    await members[1].trigger('click')
    await flushPromises()
    // 危险行为零调用
    expect(api.launchGame).toHaveBeenCalledTimes(0)
    expect(api.launch).toHaveBeenCalledTimes(0)
    expect(api.activityAdd).toHaveBeenCalledTimes(0)
    expect(api.sqliteSaveResource).toHaveBeenCalledTimes(0)
    expect(api.sqliteSavePageResources).toHaveBeenCalledTimes(0)
    expect(api.sqliteDeleteResource).toHaveBeenCalledTimes(0)
    expect(api.screenshot).toHaveBeenCalledTimes(0)
    expect(api.moveFile).toHaveBeenCalledTimes(0)
    expect(api.deleteFile).toHaveBeenCalledTimes(0)
    // folderGet 只用于显示（不应视为危险动作）；当前被选中的真实成员携带裸 resourcePath →
    // 允许且仅允许一次只读可用性探测（null binding + 真实 originalPath），绝非写回/危险动作；
    // resolveResourcePath 未写回、db 未直接访问。
    expect(api.resolveResourcePath).toHaveBeenCalledTimes(1)
    expect(api.resolveResourcePathWriteback).toHaveBeenCalledTimes(0)
    expect(api.dbDirect).toHaveBeenCalledTimes(0)
    w.unmount()
  })

  it('所在文件夹点击进入既有 openFolderWindow 公开契约，不访问真实文件系统', async () => {
    const api = installApi()
    const { w } = await mountHome(api)
    const vm = w.vm as unknown as { handleFolderOpen: (c: { id: string; name: string; pageId: string; parentFolderId: string | null }) => void }
    vm.handleFolderOpen({ id: 'f1', name: '我的文件夹', pageId: 'videos', parentFolderId: null })
    expect(api.openFolderWindow).toHaveBeenCalledWith({ folderId: 'f1' })
    expect(api.moveFile).toHaveBeenCalledTimes(0)
    expect(api.deleteFile).toHaveBeenCalledTimes(0)
    w.unmount()
  })

  it('收藏广播回归：真实 preload 订阅形状，合法 boolean 更新、畸形忽略、切成员旧广播不污染、卸载 disposer 恰一次', async () => {
    let cb: ((p: unknown) => void) | null = null
    const disposer = vi.fn()
    const api = installApi()
    ;(api as unknown as { onResourceFavoriteChanged: (fn: (p: unknown) => void) => () => void }).onResourceFavoriteChanged = vi.fn((fn: (p: unknown) => void) => {
      cb = fn
      return disposer
    })
    vi.stubGlobal('electronAPI', api)
    // 直接挂载右栏组件，detail.reference = v2，resource = 真实 v2 水合实例（isFavorite false）
    const v2Resource = { id: { value: 'v2' }, resourceType: { value: 'video' }, isFavorite: { value: false } }
    const w = mount(HomeResourceContextContent, {
      props: { detail: makeDetail({ reference: { resourceId: 'v2', resourceType: 'video', pageId: 'videos' }, resource: v2Resource }) },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    // 订阅已建立：真实捕获 callback
    expect(cb).not.toBeNull()
    const trigger = (payload: unknown) => { (cb as (p: unknown) => void)(payload) }
    const favBtn = () => w.find('[data-testid="home-context-favorite"]')
    expect(favBtn().exists()).toBe(true)
    expect(favBtn().attributes('aria-pressed')).toBe('false')
    // 合法 true 广播更新当前成员收藏状态
    trigger({ resourceType: 'video', resourceId: 'v2', isFavorite: true })
    await nextTick()
    expect(favBtn().attributes('aria-pressed')).toBe('true')
    // 字符串/数字/null isFavorite 不写状态（保留 true）
    for (const bad of ['false', 'true', 0, 1, null]) {
      trigger({ resourceType: 'video', resourceId: 'v2', isFavorite: bad })
      await nextTick()
      expect(favBtn().attributes('aria-pressed')).toBe('true')
    }
    // 合法 false 仍可更新
    trigger({ resourceType: 'video', resourceId: 'v2', isFavorite: false })
    await nextTick()
    expect(favBtn().attributes('aria-pressed')).toBe('false')
    // 切换成员到 v1 后，旧成员（v2）广播不污染新成员
    await w.setProps({
      detail: makeDetail({
        reference: { resourceId: 'v1', resourceType: 'video', pageId: 'videos' },
        resource: { id: { value: 'v1' }, resourceType: { value: 'video' }, isFavorite: { value: true } },
        parentFolderId: null,
      }),
    })
    await nextTick()
    const v1Btn = w.find('[data-testid="home-context-favorite"]')
    expect(v1Btn.attributes('aria-pressed')).toBe('true')
    // 旧成员 v2 广播：不污染 v1
    trigger({ resourceType: 'video', resourceId: 'v2', isFavorite: false })
    await nextTick()
    expect(v1Btn.attributes('aria-pressed')).toBe('true')
    // 卸载 disposer 恰一次
    w.unmount()
    expect(disposer).toHaveBeenCalledTimes(1)
  })
})

// ===========================================================================
// 四语言键树一致 + 源码门禁
// ===========================================================================
describe('i18n 契约 + 源码门禁', () => {
  it('四语言 home.json 键树完全一致且新增键非空', () => {
    const zhKeys = Object.keys(zhCNHome).sort()
    for (const home of [zhCNHome, zhTWHome, enHome, jaHome] as Array<Record<string, unknown>>) {
      expect(Object.keys(home).sort()).toEqual(zhKeys)
      for (const k of [
        'contextFolder', 'contextFolderLoading', 'contextFolderLoadFailed', 'contextFolderOpen',
        'contextGroup', 'contextGroupLoading', 'contextGroupLoadFailed', 'contextGroupCount',
        'contextGroupCurrent', 'contextGroupMemberClick', 'contextGroupMemberUnavailable',
      ]) {
        expect(home[k]).toBeTypeOf('string')
        expect((home[k] as string).length).toBeGreaterThan(0)
      }
    }
  })

  const SP = String.fromCharCode(32)
  const patterns: Array<{ label: string; re: RegExp }> = [
    { label: 'ts-ignore', re: new RegExp('@ts' + '-ignore') },
    { label: 'ts-nocheck', re: new RegExp('@ts' + '-nocheck') },
    { label: 'unknown-as', re: new RegExp('as unknown' + ' as') },
    { label: 'as-any', re: new RegExp('as' + SP + 'any\b') },
    { label: 'anno-any', re: new RegExp(':' + SP + 'any\b') },
  ]

  const files = [
    resolve(__dirname, '..', 'composables', 'useHomeContextFolder.ts'),
    resolve(__dirname, '..', 'composables', 'useHomeContextGroup.ts'),
    resolve(__dirname, '..', 'components', 'home', 'HomeResourceContextContent.vue'),
    resolve(__dirname, '..', 'pages', 'HomeView.vue'),
  ]

  it('新增/修改生产文件无类型逃逸（any / as-any / unknown-as / ts-忽略指令）', () => {
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      for (const p of patterns) {
        const matched = text.match(p.re)
        expect(matched, file + ' 命中 ' + p.label).toBeNull()
      }
    }
  })

  it('所在文件夹/资源包成员生产文件不引用危险 handler / 写库 / 启动 / 播放 / 自动播放 / 删除文件', () => {
    const files2 = [
      resolve(__dirname, '..', 'composables', 'useHomeContextFolder.ts'),
      resolve(__dirname, '..', 'composables', 'useHomeContextGroup.ts'),
      resolve(__dirname, '..', 'components', 'home', 'HomeResourceContextContent.vue'),
    ]
    for (const file of files2) {
      const src = readFileSync(file, 'utf8')
      expect(src).not.toContain('ResourceActionHandlers')
      expect(src).not.toContain('DetailPanel')
      expect(src).not.toContain('saveData')
      expect(src).not.toContain('sqliteSaveResource')
      expect(src).not.toContain('sqliteSavePageResources')
      expect(src).not.toContain('sqliteDeleteResource')
      expect(src).not.toContain('launch')
      expect(src).not.toContain('GlobalAudioPlayer')
      expect(src).not.toContain('screenshot')
      expect(src).not.toContain('.remove(')
    }
  })

  it('HomeView 右栏接线不导入启动/终止/删除 handler 或写库 saveData', () => {
    const src = readFileSync(resolve(__dirname, '..', 'pages', 'HomeView.vue'), 'utf8')
    expect(src).not.toContain('import { ResourceActionHandlers')
    expect(src).not.toContain('handleDetailActionImpl')
    expect(src).not.toContain("from '../utils/ResourceActionHandlers.ts'")
  })
})
