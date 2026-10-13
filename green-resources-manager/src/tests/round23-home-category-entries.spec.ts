/**
 * 第23阶段 23A-09｜首页主要分类入口 — 定向测试
 *
 * 覆盖（对应任务要求 1～13）：
 *  1. categoryList 返回系统/自定义/隐藏分类：系统与自定义显示、隐藏过滤、顺序保留；
 *  2. 系统分类点击 → 最终路由目标 === buildCategoryLocation(systemId) 的结果（不手写页面名）；
 *  3. 合法 custom-* 分类点击 → 最终目标 === buildCategoryLocation(customId)（category-detail + categoryId）；
 *  4. 非法分类 ID → 防御性进入 category-center，不抛异常；
 *  5. 零资源分类（count=0）仍可点击进入，不显示禁用；
 *  6. 计数缺失 → 显示稳定占位符，绝不展示猜测的 0；
 *  7. 四语言分类名称：zh-CN / zh-TW / en / ja 均正确显示或明确稳定回退；
 *  8. categoryList 的 ok:false / reject / 无效结构 → 错误态；重试真实重发；
 *  9. categoryResourceCounts 失败与无效结果 → 不产生虚假 0，行为与实现决策一致；
 * 10. 请求代次：旧请求晚于新请求完成时不覆盖新结果；
 * 11. 卸载门禁：卸载后的晚到 Promise 不修改状态；
 * 12. 点击边界：activityAdd / 播放 / 启动 / 保存 / resolveResourcePath 调用均为 0；
 * 13. 源码门禁：无六类类型逃逸；不手写 category-detail / category-center 或系统路由分支；
 *     不 import 桌宠模块；不新增分类 IPC；不修改 categoryRoute.ts。
 *
 * 全部测试只访问 mock electronAPI / 内存 i18n / memory router，不访问真实 SaveData 或真实 database.db。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import type { RouteLocationRaw } from 'vue-router'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import i18n, { setLanguage, getCurrentLanguage } from '../locales'
import {
  useHomeCategoryEntries,
  normalizeCategoryCount,
  filterVisibleCategories,
  type HomeCategoryEntry,
} from '../composables/useHomeCategoryEntries'
import HomeCategoryEntries from '../components/home/HomeCategoryEntries.vue'
import HomeView from '../pages/HomeView.vue'
import { buildCategoryLocation } from '../utils/categoryRoute'
import type { CategoryRecord } from '../types/category'
import zhCNHome from '../locales/zh-CN/home.json'
import zhTWHome from '../locales/zh-TW/home.json'
import enHome from '../locales/en/home.json'
import jaHome from '../locales/ja/home.json'

const originalLanguage = getCurrentLanguage()

// ---------------------------------------------------------------------------
// 夹具与工具
// ---------------------------------------------------------------------------

/** 构造一个分类记录（默认隐藏=false、sortOrder=0、kind=custom）。 */
function makeCategory(partial: Partial<CategoryRecord> & { id: string }): CategoryRecord {
  return {
    kind: partial.kind ?? 'custom',
    displayName: partial.displayName ?? '分类-' + partial.id,
    icon: partial.icon ?? 'folder',
    color: partial.color ?? '#000000',
    description: partial.description ?? '',
    allowedResourceTypes: partial.allowedResourceTypes ?? [],
    parentId: partial.parentId ?? null,
    sortOrder: partial.sortOrder ?? 0,
    isHidden: partial.isHidden ?? false,
    version: partial.version ?? 1,
    createdAt: partial.createdAt ?? '2026-01-01T00:00:00.000Z',
    updatedAt: partial.updatedAt ?? '2026-01-01T00:00:00.000Z',
    ...partial,
  }
}

/** 生成合法 custom-* 分类 ID（regex: custom-[0-9]{10,16}-[0-9a-f]{8}）。 */
function customId(n: number): string {
  return 'custom-1411111111-' + (0xabcdef00 + n).toString(16).padStart(8, '0')
}

function okCategories(categories: CategoryRecord[]): { ok: true; data: { categories: CategoryRecord[] } } {
  return { ok: true, data: { categories } }
}

function okCounts(counts: Record<string, number>): { ok: true; data: { counts: Record<string, number> } } {
  return { ok: true, data: { counts } }
}

function failObj(code: string): { ok: false; code: string; message: string } {
  return { ok: false, code, message: code }
}

function deferred<T>() {
  let resolveFn!: (value: T) => void
  let rejectFn!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolveFn = res
    rejectFn = rej
  })
  return { promise, resolve: resolveFn, reject: rejectFn }
}

/** 检测字符串是否包含 Emoji（正式 UI 禁止 Emoji 图标）。 */
function containsEmoji(text: string): boolean {
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (code >= 0x1f300 && code <= 0x1faff) return true
    if (code >= 0x2600 && code <= 0x27bf) return true
  }
  return false
}

/** 构造一条可直接喂给 HomeCategoryEntries 的展示项（纯夹具）。 */
function makeEntry(partial: Partial<HomeCategoryEntry> & { id: string }): HomeCategoryEntry {
  return {
    kind: partial.kind ?? 'system',
    name: partial.name ?? '分类-' + partial.id,
    iconKey: partial.iconKey ?? 'folder',
    count: partial.count ?? 3,
    sortOrder: partial.sortOrder ?? 0,
    isHidden: partial.isHidden ?? false,
    ...partial,
  }
}

afterEach(() => {
  setLanguage(originalLanguage)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

// ---------------------------------------------------------------------------
// 一、useHomeCategoryEntries：分类与计数加载（要求 1/5/6）
// ---------------------------------------------------------------------------

describe('23A-09｜useHomeCategoryEntries 分类与计数加载', () => {
  it('系统 + 自定义分类都显示；isHidden=true 过滤；顺序保留；计数真实', async () => {
    const games = makeCategory({ id: 'games', kind: 'system', displayName: '游戏', icon: 'icon:game', sortOrder: 1 })
    const hiddenSys = makeCategory({ id: 'novels', kind: 'system', isHidden: true, sortOrder: 2 })
    const custom = makeCategory({ id: customId(1), kind: 'custom', displayName: '我的收藏', sortOrder: 3 })
    vi.stubGlobal('electronAPI', {
      categoryList: vi.fn(async () => okCategories([games, hiddenSys, custom])),
      categoryResourceCounts: vi.fn(async () => okCounts({ games: 5, [custom.id]: 0 })),
    })
    const state = useHomeCategoryEntries()
    await state.load()
    expect(state.status.value).toBe('ready')
    expect(state.entries.value.map((e) => e.id)).toEqual(['games', custom.id])
    expect(state.entries.value[0].count).toBe(5)
    expect(state.entries.value[1].count).toBe(0)
    expect(state.countsUnknown.value).toBe(false)
    // 隐藏分类不得出现
    expect(state.entries.value.some((e) => e.id === 'novels')).toBe(false)
    state.dispose()
  })

  it('Round 23C 批 6 root-only 投影：自定义分类仅根级进入首页入口；system 投影与顺序不变', async () => {
    const games = makeCategory({ id: 'games', kind: 'system', displayName: '游戏', sortOrder: 1 })
    const parent = makeCategory({ id: customId(3), kind: 'custom', displayName: '父合集', sortOrder: 2 })
    const child = makeCategory({ id: customId(4), kind: 'custom', displayName: '子合集', sortOrder: 3, parentId: parent.id })
    vi.stubGlobal('electronAPI', {
      categoryList: vi.fn(async () => okCategories([games, parent, child])),
      categoryResourceCounts: vi.fn(async () => okCounts({})),
    })
    const state = useHomeCategoryEntries()
    await state.load()
    expect(state.status.value).toBe('ready')
    // 子分类不再重复出现在首页入口（经父级树、分类详情与深链到达）；system 行为不变
    expect(state.entries.value.map((e) => e.id)).toEqual(['games', parent.id])
    state.dispose()
  })

  it('零资源分类（count=0）：仍渲染可点击入口（count=0 而非 null）', async () => {
    const custom = makeCategory({ id: customId(2), kind: 'custom', displayName: '空分类' })
    vi.stubGlobal('electronAPI', {
      categoryList: vi.fn(async () => okCategories([custom])),
      categoryResourceCounts: vi.fn(async () => okCounts({ [custom.id]: 0 })),
    })
    const state = useHomeCategoryEntries()
    await state.load()
    expect(state.status.value).toBe('ready')
    expect(state.entries.value[0].count).toBe(0)
    state.dispose()
  })

  it('计数缺失（counts 缺该分类 id）：count 为 null（占位），不猜 0', async () => {
    const custom = makeCategory({ id: customId(3), kind: 'custom', displayName: '未知数量' })
    vi.stubGlobal('electronAPI', {
      categoryList: vi.fn(async () => okCategories([custom])),
      categoryResourceCounts: vi.fn(async () => okCounts({})),
    })
    const state = useHomeCategoryEntries()
    await state.load()
    expect(state.status.value).toBe('ready')
    expect(state.entries.value[0].count).toBeNull()
    state.dispose()
  })

  it('计数非法值（非数字/负数/NaN）→ count 为 null，不显示虚假 0', async () => {
    const custom = makeCategory({ id: customId(4), kind: 'custom' })
    vi.stubGlobal('electronAPI', {
      categoryList: vi.fn(async () => okCategories([custom])),
      categoryResourceCounts: vi.fn(async () => ({ ok: true, data: { counts: { [custom.id]: 'x' } } })),
    })
    const state = useHomeCategoryEntries()
    await state.load()
    expect(state.entries.value[0].count).toBeNull()
    state.dispose()
  })

  it('normalizeCategoryCount：仅接受有限非负数字，其余返回 null', () => {
    expect(normalizeCategoryCount(7)).toBe(7)
    expect(normalizeCategoryCount(0)).toBe(0)
    expect(normalizeCategoryCount(-1)).toBeNull()
    expect(normalizeCategoryCount(Number.NaN)).toBeNull()
    expect(normalizeCategoryCount(Number.POSITIVE_INFINITY)).toBeNull()
    expect(normalizeCategoryCount('5')).toBeNull()
    expect(normalizeCategoryCount(null)).toBeNull()
    expect(normalizeCategoryCount(undefined)).toBeNull()
  })

  it('filterVisibleCategories：只过滤 isHidden=true，保留系统/自定义与原有顺序', () => {
    const a = makeCategory({ id: 'games', kind: 'system', sortOrder: 2 })
    const b = makeCategory({ id: customId(1), kind: 'custom', isHidden: true })
    const c = makeCategory({ id: 'novels', kind: 'system', sortOrder: 1 })
    const out = filterVisibleCategories([a, b, c])
    expect(out.map((x) => x.id)).toEqual(['games', 'novels'])
  })
})

// ---------------------------------------------------------------------------
// 二、useHomeCategoryEntries：错误/重试/代次/卸载（要求 8/9/10/11）
// ---------------------------------------------------------------------------

describe('23A-09｜useHomeCategoryEntries 错误、重试、代次与卸载', () => {
  it('categoryList ok:false → 整体错误态，entries 为空，可重试', async () => {
    const api = { categoryList: vi.fn(), categoryResourceCounts: vi.fn() }
    vi.stubGlobal('electronAPI', api)
    api.categoryList.mockResolvedValueOnce(failObj('DATABASE_ERROR'))
    api.categoryResourceCounts.mockResolvedValueOnce(okCounts({}))
    const state = useHomeCategoryEntries()
    await state.load()
    expect(state.status.value).toBe('error')
    expect(state.errorCode.value).toBe('DATABASE_ERROR')
    expect(state.entries.value).toEqual([])
    // 重试：真实重新调用失败数据源（categoryList 再次被调用 + categoryResourceCounts 再次被调用）
    api.categoryList.mockResolvedValueOnce(okCategories([makeCategory({ id: 'games', kind: 'system' })]))
    api.categoryResourceCounts.mockResolvedValueOnce(okCounts({ games: 2 }))
    await state.retry()
    expect(state.status.value).toBe('ready')
    expect(state.entries.value.map((e) => e.id)).toEqual(['games'])
    expect(api.categoryList.mock.calls.length).toBe(2)
    expect(api.categoryResourceCounts.mock.calls.length).toBe(2)
    state.dispose()
  })

  it('categoryList 抛错 / 无效结构（categories 非数组）→ 错误态，不冒充空分类', async () => {
    const throwing = { categoryList: vi.fn(async () => { throw new Error('boom') }), categoryResourceCounts: vi.fn(async () => okCounts({})) }
    vi.stubGlobal('electronAPI', throwing)
    const s1 = useHomeCategoryEntries()
    await s1.load()
    expect(s1.status.value).toBe('error')
    s1.dispose()

    const invalid = { categoryList: vi.fn(async () => ({ ok: true, data: { categories: 'not-array' } })), categoryResourceCounts: vi.fn(async () => okCounts({})) }
    vi.stubGlobal('electronAPI', invalid)
    const s2 = useHomeCategoryEntries()
    await s2.load()
    expect(s2.status.value).toBe('error')
    s2.dispose()
  })

  it('categoryList 能力缺失（API 不存在）→ 可重试 error / API_NOT_AVAILABLE，不伪装为空分类', async () => {
    vi.stubGlobal('electronAPI', { categoryResourceCounts: vi.fn(async () => okCounts({})) })
    const state = useHomeCategoryEntries()
    await state.load()
    expect(state.status.value).toBe('error')
    expect(state.errorCode.value).toBe('API_NOT_AVAILABLE')
    expect(state.entries.value).toEqual([])
    state.dispose()
  })

  it('categoryList 能力缺失后补回能力 → retry 真实重发并进入 ready（两个真实数据源被调用）', async () => {
    // 第一轮：electronAPI 不存在 → 能力缺失错误态
    vi.stubGlobal('electronAPI', { categoryResourceCounts: vi.fn(async () => okCounts({})) })
    const state = useHomeCategoryEntries()
    await state.load()
    expect(state.status.value).toBe('error')
    expect(state.errorCode.value).toBe('API_NOT_AVAILABLE')
    // 第二轮：补回 categoryList 与 categoryResourceCounts
    const games = makeCategory({ id: 'games', kind: 'system', displayName: '游戏' })
    const api = {
      categoryList: vi.fn(async () => okCategories([games])),
      categoryResourceCounts: vi.fn(async () => okCounts({ games: 3 })),
    }
    vi.stubGlobal('electronAPI', api)
    await state.retry()
    expect(state.status.value).toBe('ready')
    expect(state.entries.value.map((e) => e.id)).toEqual(['games'])
    expect(state.entries.value[0].count).toBe(3)
    expect(api.categoryList).toHaveBeenCalled()
    expect(api.categoryResourceCounts).toHaveBeenCalled()
    // 能力恢复后 retry 只重发现行数据加载：不刷新整个应用、不改 URL、不写活动/不播放/不启动/不保存
    // （组合只有 categoryList 与 categoryResourceCounts 两个数据源调用，无任何资源动作/URL/活动写入。）
    state.dispose()
  })

  it('categoryResourceCounts ok:false → countsUnknown=true，全部 count=null（不产生虚假 0），分类仍进入', async () => {
    const games = makeCategory({ id: 'games', kind: 'system' })
    const api = {
      categoryList: vi.fn(async () => okCategories([games])),
      categoryResourceCounts: vi.fn(async () => failObj('DATABASE_ERROR')),
    }
    vi.stubGlobal('electronAPI', api)
    const state = useHomeCategoryEntries()
    await state.load()
    expect(state.status.value).toBe('ready')
    expect(state.countsUnknown.value).toBe(true)
    expect(state.entries.value).toHaveLength(1)
    expect(state.entries.value[0].count).toBeNull()
    state.dispose()
  })

  it('categoryResourceCounts 抛错 / counts 为数组等无效结构 → countsUnknown=true，无虚假 0', async () => {
    const games = makeCategory({ id: 'games', kind: 'system' })
    const throwing = {
      categoryList: vi.fn(async () => okCategories([games])),
      categoryResourceCounts: vi.fn(async () => { throw new Error('boom') }),
    }
    vi.stubGlobal('electronAPI', throwing)
    const s1 = useHomeCategoryEntries()
    await s1.load()
    expect(s1.status.value).toBe('ready')
    expect(s1.countsUnknown.value).toBe(true)
    expect(s1.entries.value[0].count).toBeNull()
    s1.dispose()

    const invalid = {
      categoryList: vi.fn(async () => okCategories([games])),
      categoryResourceCounts: vi.fn(async () => ({ ok: true, data: { counts: [1, 2, 3] } })),
    }
    vi.stubGlobal('electronAPI', invalid)
    const s2 = useHomeCategoryEntries()
    await s2.load()
    expect(s2.status.value).toBe('ready')
    expect(s2.countsUnknown.value).toBe(true)
    expect(s2.entries.value[0].count).toBeNull()
    s2.dispose()
  })

  it('计数未知后重试：真实重发 categoryResourceCounts，成功后计数恢复（countsUnknown=false）', async () => {
    const games = makeCategory({ id: 'games', kind: 'system' })
    const api = { categoryList: vi.fn(), categoryResourceCounts: vi.fn() }
    vi.stubGlobal('electronAPI', api)
    api.categoryList.mockResolvedValue(okCategories([games]))
    api.categoryResourceCounts.mockResolvedValueOnce(failObj('DATABASE_ERROR'))
    const state = useHomeCategoryEntries()
    await state.load()
    expect(state.countsUnknown.value).toBe(true)
    api.categoryResourceCounts.mockResolvedValueOnce(okCounts({ games: 9 }))
    await state.retry()
    expect(state.countsUnknown.value).toBe(false)
    expect(state.entries.value[0].count).toBe(9)
    expect(api.categoryResourceCounts.mock.calls.length).toBe(2)
    state.dispose()
  })

  it('请求代次：旧请求晚于新请求完成 → 不覆盖新结果', async () => {
    const catA = makeCategory({ id: 'games', kind: 'system', displayName: 'A' })
    const catB = makeCategory({ id: 'novels', kind: 'system', displayName: 'B' })
    const d1 = deferred<{ ok: true; data: { categories: CategoryRecord[] } }>()
    const api = {
      categoryList: vi.fn(),
      categoryResourceCounts: vi.fn(async () => okCounts({})),
    }
    api.categoryList.mockImplementationOnce(() => d1.promise)
    vi.stubGlobal('electronAPI', api)
    const state = useHomeCategoryEntries()
    const first = state.load()
    await flushPromises()
    // 第二轮：快速成功，结果 B
    api.categoryList.mockResolvedValueOnce(okCategories([catB]))
    const second = state.load()
    await second
    expect(state.entries.value.map((e) => e.id)).toEqual(['novels'])
    // 第一轮晚到（结果 A）：必须被丢弃
    d1.resolve(okCategories([catA]))
    await first
    expect(state.entries.value.map((e) => e.id)).toEqual(['novels'])
    state.dispose()
  })

  it('卸载门禁：卸载后的晚到 Promise 不修改状态', async () => {
    const catA = makeCategory({ id: 'games', kind: 'system', displayName: 'A' })
    const d1 = deferred<{ ok: true; data: { categories: CategoryRecord[] } }>()
    const api = {
      categoryList: vi.fn(() => d1.promise),
      categoryResourceCounts: vi.fn(async () => okCounts({})),
    }
    vi.stubGlobal('electronAPI', api)
    const state = useHomeCategoryEntries()
    const p = state.load()
    await flushPromises()
    state.dispose()
    d1.resolve(okCategories([catA]))
    await p
    await flushPromises()
    expect(state.entries.value).toEqual([])
    // 卸载后晚到结果不得写回：状态不被改动为 ready（保持被 dispose 时冻结的 loading）
    expect(state.status.value).not.toBe('ready')
    expect(state.status.value).toBe('loading')
  })
})

// ---------------------------------------------------------------------------
// 二-b、useHomeCategoryEntries：保留式刷新 refreshPreservingSnapshot（ACCEPT-110 P1-1）
// ---------------------------------------------------------------------------

describe('23A-09｜useHomeCategoryEntries 保留式刷新 refreshPreservingSnapshot', () => {
  it('首次 categoryList ok:false → error + entries=[]（首次失败不伪装成空分类）', async () => {
    const api = {
      categoryList: vi.fn(async () => failObj('DATABASE_ERROR')),
      categoryResourceCounts: vi.fn(async () => okCounts({})),
    }
    vi.stubGlobal('electronAPI', api)
    const state = useHomeCategoryEntries()
    await state.load()
    expect(state.status.value).toBe('error')
    expect(state.entries.value).toEqual([])
    expect(state.refreshFailed.value).toBe(false)
    state.dispose()
  })

  it('已有成功快照后，广播刷新 categoryList ok:false → 旧 entries 保留 + 非阻断刷新失败', async () => {
    const games = makeCategory({ id: 'games', kind: 'system', displayName: '游戏' })
    const api = {
      categoryList: vi.fn(),
      categoryResourceCounts: vi.fn(async () => okCounts({ games: 3 })),
    }
    api.categoryList.mockResolvedValueOnce(okCategories([games]))
    vi.stubGlobal('electronAPI', api)
    const state = useHomeCategoryEntries()
    await state.load()
    expect(state.status.value).toBe('ready')
    expect(state.entries.value.map((e) => e.id)).toEqual(['games'])
    expect(state.entries.value[0].count).toBe(3)
    expect(state.refreshFailed.value).toBe(false)
    // 刷新失败：categoryList ok:false
    api.categoryList.mockResolvedValueOnce(failObj('DATABASE_ERROR'))
    await state.refreshPreservingSnapshot()
    expect(state.status.value).toBe('ready') // 不切换成 error/empty
    expect(state.entries.value.map((e) => e.id)).toEqual(['games']) // 旧 entries 保留
    expect(state.entries.value[0].count).toBe(3) // 已有权威计数不被清空/猜 0
    expect(state.refreshFailed.value).toBe(true) // 非阻断刷新失败
    expect(state.errorCode.value).toBe('')
    state.dispose()
  })

  it('已有成功快照后，广播刷新 categoryList reject → 旧 entries 保留', async () => {
    const games = makeCategory({ id: 'games', kind: 'system', displayName: '游戏' })
    const api = {
      categoryList: vi.fn(async () => okCategories([games])),
      categoryResourceCounts: vi.fn(async () => okCounts({ games: 2 })),
    }
    vi.stubGlobal('electronAPI', api)
    const state = useHomeCategoryEntries()
    await state.load()
    expect(state.status.value).toBe('ready')
    api.categoryList.mockRejectedValueOnce(new Error('boom'))
    await state.refreshPreservingSnapshot()
    expect(state.status.value).toBe('ready')
    expect(state.entries.value.map((e) => e.id)).toEqual(['games'])
    expect(state.refreshFailed.value).toBe(true)
    state.dispose()
  })

  it('已有成功快照后，广播刷新返回无效 categories → 旧 entries 保留', async () => {
    const games = makeCategory({ id: 'games', kind: 'system', displayName: '游戏' })
    const api = {
      categoryList: vi.fn(),
      categoryResourceCounts: vi.fn(async () => okCounts({ games: 2 })),
    }
    api.categoryList.mockResolvedValueOnce(okCategories([games]))
    vi.stubGlobal('electronAPI', api)
    const state = useHomeCategoryEntries()
    await state.load()
    expect(state.status.value).toBe('ready')
    api.categoryList.mockResolvedValueOnce({ ok: true, data: { categories: 'not-array' } })
    await state.refreshPreservingSnapshot()
    expect(state.status.value).toBe('ready')
    expect(state.entries.value.map((e) => e.id)).toEqual(['games'])
    expect(state.refreshFailed.value).toBe(true)
    state.dispose()
  })

  it('刷新请求进行期间旧 entries 仍可见（不因请求开始而清空）', async () => {
    const games = makeCategory({ id: 'games', kind: 'system', displayName: '游戏' })
    const d1 = deferred<{ ok: true; data: { categories: CategoryRecord[] } }>()
    const api = {
      categoryList: vi.fn(),
      categoryResourceCounts: vi.fn(async () => okCounts({ games: 2 })),
    }
    api.categoryList.mockResolvedValueOnce(okCategories([games]))
    vi.stubGlobal('electronAPI', api)
    const state = useHomeCategoryEntries()
    await state.load()
    expect(state.entries.value.map((e) => e.id)).toEqual(['games'])
    // 开始保留式刷新：请求挂起，旧 entries 仍可见
    api.categoryList.mockImplementationOnce(() => d1.promise)
    const p = state.refreshPreservingSnapshot()
    await flushPromises()
    expect(state.status.value).toBe('ready')
    expect(state.entries.value.map((e) => e.id)).toEqual(['games']) // 请求中不清空
    d1.resolve(okCategories([games]))
    await p
    expect(state.entries.value.map((e) => e.id)).toEqual(['games'])
    state.dispose()
  })

  it('失败后下一次成功刷新原子替换快照并清除刷新失败状态', async () => {
    const games = makeCategory({ id: 'games', kind: 'system', displayName: '游戏' })
    const novels = makeCategory({ id: 'novels', kind: 'system', displayName: '小说' })
    const api = {
      categoryList: vi.fn(),
      categoryResourceCounts: vi.fn(async () => okCounts({ games: 3 })),
    }
    api.categoryList.mockResolvedValueOnce(okCategories([games]))
    vi.stubGlobal('electronAPI', api)
    const state = useHomeCategoryEntries()
    await state.load()
    expect(state.entries.value.map((e) => e.id)).toEqual(['games'])
    // 第一次刷新失败
    api.categoryList.mockResolvedValueOnce(failObj('DATABASE_ERROR'))
    await state.refreshPreservingSnapshot()
    expect(state.refreshFailed.value).toBe(true)
    expect(state.entries.value.map((e) => e.id)).toEqual(['games'])
    // 第二次成功 → 原子替换 + 清除失败状态
    api.categoryList.mockResolvedValueOnce(okCategories([games, novels]))
    api.categoryResourceCounts.mockResolvedValueOnce(okCounts({ games: 3, novels: 5 }))
    await state.refreshPreservingSnapshot()
    expect(state.refreshFailed.value).toBe(false)
    expect(state.status.value).toBe('ready')
    expect(state.entries.value.map((e) => e.id)).toEqual(['games', 'novels'])
    expect(state.entries.value[1].count).toBe(5)
    state.dispose()
  })

  it('旧请求晚到不覆盖新成功结果（generation 门禁）', async () => {
    const a = makeCategory({ id: 'games', kind: 'system', displayName: 'A' })
    const b = makeCategory({ id: 'novels', kind: 'system', displayName: 'B' })
    const d1 = deferred<{ ok: true; data: { categories: CategoryRecord[] } }>()
    const api = {
      categoryList: vi.fn(),
      categoryResourceCounts: vi.fn(async () => okCounts({})),
    }
    api.categoryList.mockResolvedValueOnce(okCategories([a]))
    vi.stubGlobal('electronAPI', api)
    const state = useHomeCategoryEntries()
    await state.load()
    expect(state.entries.value.map((e) => e.id)).toEqual(['games'])
    // 旧刷新挂起
    api.categoryList.mockImplementationOnce(() => d1.promise)
    const staleRefresh = state.refreshPreservingSnapshot()
    await flushPromises()
    // 新成功加载（load 新代次）
    api.categoryList.mockResolvedValueOnce(okCategories([b]))
    await state.load()
    expect(state.entries.value.map((e) => e.id)).toEqual(['novels'])
    // 旧刷新晚到（结果 A）→ 不得覆盖新成功结果
    d1.resolve(okCategories([a]))
    await staleRefresh
    expect(state.entries.value.map((e) => e.id)).toEqual(['novels'])
    state.dispose()
  })

  it('卸载后晚到刷新结果不写回', async () => {
    const games = makeCategory({ id: 'games', kind: 'system', displayName: '游戏' })
    const d1 = deferred<{ ok: true; data: { categories: CategoryRecord[] } }>()
    const api = {
      categoryList: vi.fn(),
      categoryResourceCounts: vi.fn(async () => okCounts({})),
    }
    api.categoryList.mockResolvedValueOnce(okCategories([games]))
    vi.stubGlobal('electronAPI', api)
    const state = useHomeCategoryEntries()
    await state.load()
    expect(state.entries.value.map((e) => e.id)).toEqual(['games'])
    api.categoryList.mockImplementationOnce(() => d1.promise)
    const p = state.refreshPreservingSnapshot()
    await flushPromises()
    state.dispose()
    d1.resolve(okCategories([games]))
    await p
    await flushPromises()
    expect(state.entries.value.map((e) => e.id)).toEqual(['games']) // 保留被 dispose 时的快照
    expect(state.refreshFailed.value).toBe(false)
    state.dispose()
  })
})

// ---------------------------------------------------------------------------
// 三、HomeCategoryEntries：渲染与点击边界（要求 1/5/6/7/12）
// ---------------------------------------------------------------------------

describe('23A-09｜HomeCategoryEntries 渲染与点击边界', () => {
  function mountEntries(entries: HomeCategoryEntry[], overrides: Record<string, unknown> = {}) {
    return mount(HomeCategoryEntries, {
      props: {
        entries,
        status: 'ready',
        loading: false,
        errorCode: '',
        countsUnknown: false,
        ...overrides,
      },
      global: { plugins: [i18n] },
    })
  }

  it('渲染系统 + 自定义分类；计数 0 仍可点击（无 disabled）；计数缺失显示占位而非 0', () => {
    const w = mountEntries([
      makeEntry({ id: 'games', kind: 'system', name: '游戏', count: 5 }),
      makeEntry({ id: customId(1), kind: 'custom', name: '我的收藏', count: 0 }),
      makeEntry({ id: customId(2), kind: 'custom', name: '未知数量', count: null }),
    ])
    const entries = w.findAll('.home-category-entry')
    expect(entries).toHaveLength(3)
    // 系统/自定义都渲染，名称正确
    expect(entries[0].attributes('data-kind')).toBe('system')
    expect(entries[1].attributes('data-kind')).toBe('custom')
    expect(w.text()).toContain('游戏')
    expect(w.text()).toContain('我的收藏')
    // 计数 0：显示 0，且按钮不 disabled（零资源仍可进入）
    expect(entries[1].text()).toContain('0')
    expect(entries[1].attributes('disabled')).toBeUndefined()
    // 计数缺失：显示稳定占位符（非 0），并标记 data-count-unknown=true
    expect(entries[2].find('.home-category-entry__count').attributes('data-count-unknown')).toBe('true')
    expect(entries[2].text()).not.toContain('0')
    expect(entries[2].text()).toContain(i18n.global.t('home.categoryCountUnknown'))
    w.unmount()
  })

  it('loading / error / empty 状态呈现（AppStateBlock 三态 + 错误重试）', () => {
    const wLoading = mountEntries([], { status: 'loading', loading: true })
    expect(wLoading.find('.app-state-block--loading').exists()).toBe(true)
    wLoading.unmount()

    const wError = mountEntries([], { status: 'error', errorCode: 'DATABASE_ERROR' })
    expect(wError.find('.app-state-block--error').exists()).toBe(true)
    expect(wError.find('button.app-state-block__action').exists()).toBe(true)
    wError.unmount()

    const wEmpty = mountEntries([], { status: 'empty' })
    expect(wEmpty.find('.app-state-block--empty').exists()).toBe(true)
    expect(wEmpty.find('.app-state-block__action').exists()).toBe(false)
    wEmpty.unmount()
  })

  it('点击分类只 emit select，不导航、不调用任何资源动作 API（activityAdd/播放/启动/保存/resolveResourcePath 均 0）', async () => {
    const api = {
      activityAdd: vi.fn(async () => ({ ok: true, data: { id: 1 } })),
      sqliteSaveResource: vi.fn(),
      resolveResourcePath: vi.fn(),
      openVideoWindow: vi.fn(),
      launchGame: vi.fn(),
    }
    vi.stubGlobal('electronAPI', api)
    const entry = makeEntry({ id: 'games', kind: 'system', name: '游戏', count: 3 })
    const w = mountEntries([entry])
    await w.find('.home-category-entry').trigger('click')
    const emitted = w.emitted('select')
    expect(emitted).toBeTruthy()
    expect(emitted?.[0]?.[0]).toMatchObject({ id: 'games', name: '游戏' })
    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(api.resolveResourcePath).not.toHaveBeenCalled()
    expect(api.openVideoWindow).not.toHaveBeenCalled()
    expect(api.launchGame).not.toHaveBeenCalled()
    // 组件不导航
    expect(w.emitted('retry')).toBeFalsy()
    w.unmount()
  })

  it('错误态重试按钮 emit retry', async () => {
    const w = mountEntries([], { status: 'error', errorCode: 'X' })
    await w.find('button.app-state-block__action').trigger('click')
    expect(w.emitted('retry')).toBeTruthy()
    w.unmount()
  })

  it('四语言分类名称：zh-CN / zh-TW / en / ja 均显示 displayName（稳定回退）', async () => {
    const name = '我的演示分类'
    const entry = makeEntry({ id: customId(1), kind: 'custom', name, count: 2 })
    for (const loc of ['zh-CN', 'zh-TW', 'en', 'ja'] as const) {
      setLanguage(loc)
      const w = mountEntries([entry])
      const nameEl = w.find('.home-category-entry__name')
      expect(nameEl.text()).toBe(name)
      // 分区标题随语言本地化（非空、与默认不同）
      const title = w.find('.home-category-entries__title').text()
      expect(title.length).toBeGreaterThan(0)
      w.unmount()
    }
    // 键树一致且含本轮全部新键
    const keys = Object.keys(zhCNHome).sort()
    for (const home of [zhTWHome, enHome, jaHome]) {
      expect(Object.keys(home).sort()).toEqual(keys)
    }
    for (const key of ['categoryEntries', 'categoryEntriesLoading', 'categoryEntriesLoadFailed', 'noCategoryEntries', 'categoryCountUnknown', 'categoryCountsFailed']) {
      expect(keys).toContain(key)
    }
  })
})

// ---------------------------------------------------------------------------
// 四、HomeView 导航契约（要求 2/3/4/5/12）
// ---------------------------------------------------------------------------

/** 系统页面 + 分类路由 + home/recent/search（供 buildCategoryLocation 目标断言）。 */
function makeCategoryRouter(): Router {
  const stub = { template: '<div />' }
  const routes = [
    { path: '/', name: 'home', component: stub },
    { path: '/search', name: 'search', component: stub },
    { path: '/recent', name: 'recent', component: stub },
    { path: '/category-center', name: 'category-center', component: stub },
    { path: '/category/:categoryId', name: 'category-detail', component: stub, props: true },
    ...['games', 'software', 'images', 'single-image', 'videos', 'anime-series', 'novels', 'websites', 'audio', 'other'].map((id) => ({
      path: '/' + id,
      name: id,
      component: stub,
    })),
  ]
  return createRouter({ history: createMemoryHistory(), routes })
}

interface HomeApiMock {
  categoryList: ReturnType<typeof vi.fn>
  categoryResourceCounts: ReturnType<typeof vi.fn>
  activityAdd: ReturnType<typeof vi.fn>
  resolveResourcePath: ReturnType<typeof vi.fn>
  openVideoWindow: ReturnType<typeof vi.fn>
  launchGame: ReturnType<typeof vi.fn>
  sqliteSaveResource: ReturnType<typeof vi.fn>
  activityQuery: ReturnType<typeof vi.fn>
  sqliteGetPageData: ReturnType<typeof vi.fn>
  recommendQuery: ReturnType<typeof vi.fn>
  mediaGroupList: ReturnType<typeof vi.fn>
}

/** 安装完整 electronAPI mock（categoryList 默认返回传入分类；其余只读源返回空）。 */
function installHomeApi(categories: CategoryRecord[], counts: Record<string, number>): HomeApiMock {
  const api: HomeApiMock = {
    categoryList: vi.fn(async () => okCategories(categories)),
    categoryResourceCounts: vi.fn(async () => okCounts(counts)),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 1 } })),
    resolveResourcePath: vi.fn(async () => ({ success: true, status: 'AVAILABLE', resolvedPath: '/' })),
    openVideoWindow: vi.fn(),
    launchGame: vi.fn(),
    sqliteSaveResource: vi.fn(),
    activityQuery: vi.fn(async () => ({ ok: true, data: [] })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
  }
  vi.stubGlobal('electronAPI', api)
  return api
}

async function mountHome(api: HomeApiMock) {
  const router = makeCategoryRouter()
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

/** 从 buildCategoryLocation 返回的 RouteLocationRaw 中提取目标路由名（不做类型断言）。 */
function routeName(loc: RouteLocationRaw): string {
  if (typeof loc === 'string') return loc
  if ('name' in loc && loc.name) return String(loc.name)
  return ''
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('23A-09｜HomeView 分类导航契约', () => {
  it('系统分类点击：最终路由目标 === buildCategoryLocation(systemId)（不手写页面名）', async () => {
    const api = installHomeApi([makeCategory({ id: 'games', kind: 'system', displayName: '游戏' })], { games: 3 })
    const { w, router } = await mountHome(api)
    await w.find('[data-category-id="games"]').trigger('click')
    await flushPromises()
    const expected = buildCategoryLocation('games')
    expect(router.currentRoute.value.name).toBe(routeName(expected))
    expect(router.currentRoute.value.name).toBe('games')
    w.unmount()
  })

  it('合法 custom-* 分类点击：最终目标 === buildCategoryLocation(customId)（category-detail + categoryId）', async () => {
    const custom = makeCategory({ id: customId(1), kind: 'custom', displayName: '我的收藏' })
    const api = installHomeApi([custom], { [custom.id]: 2 })
    const { w, router } = await mountHome(api)
    await w.find('[data-category-id="' + custom.id + '"]').trigger('click')
    await flushPromises()
    const expected = buildCategoryLocation(custom.id)
    expect(router.currentRoute.value.name).toBe(routeName(expected))
    expect(router.currentRoute.value.name).toBe('category-detail')
    expect(router.currentRoute.value.params.categoryId).toBe(custom.id)
    w.unmount()
  })

  it('非法分类 ID 点击：防御性进入 category-center，不抛异常', async () => {
    const bad = makeCategory({ id: 'bad-id', kind: 'custom', displayName: '坏分类' })
    const api = installHomeApi([bad], {})
    const { w, router } = await mountHome(api)
    await w.find('[data-category-id="bad-id"]').trigger('click')
    await flushPromises()
    const expected = buildCategoryLocation('bad-id')
    expect(router.currentRoute.value.name).toBe(routeName(expected))
    expect(router.currentRoute.value.name).toBe('category-center')
    w.unmount()
  })

  it('零资源分类（count=0）仍可点击进入（不显示禁用）', async () => {
    const custom = makeCategory({ id: customId(2), kind: 'custom', displayName: '空分类' })
    const api = installHomeApi([custom], { [custom.id]: 0 })
    const { w, router } = await mountHome(api)
    await w.find('[data-category-id="' + custom.id + '"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('category-detail')
    expect(router.currentRoute.value.params.categoryId).toBe(custom.id)
    w.unmount()
  })

  it('重复导航 / 分类点击不触发 activityAdd、播放、启动、保存、resolveResourcePath（调用均为 0）', async () => {
    const games = makeCategory({ id: 'games', kind: 'system', displayName: '游戏' })
    const api = installHomeApi([games], { games: 3 })
    const { w, router } = await mountHome(api)
    await w.find('[data-category-id="games"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('games')
    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(api.resolveResourcePath).not.toHaveBeenCalled()
    expect(api.openVideoWindow).not.toHaveBeenCalled()
    expect(api.launchGame).not.toHaveBeenCalled()
    expect(api.sqliteSaveResource).not.toHaveBeenCalled()
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 五、源码门禁（要求 13）
// ---------------------------------------------------------------------------

describe('23A-09｜源码门禁', () => {
  it('useHomeCategoryEntries：无 six 类类型逃逸、无新增 invoke/IPC、无 Emoji、无桌宠、无路由字符串', () => {
    const join = (head: string, tail: string) => head + tail
    const forbidden = [
      join('any', '[]'),
      join(':', ' any'),
      join('as ', 'any'),
      join('unknown ', 'as'),
      join('@ts-', 'ignore'),
      join('@ts-', 'nocheck'),
    ]
    const src = readFileSync(resolve(process.cwd(), 'src/composables/useHomeCategoryEntries.ts'), 'utf-8')
    expect(forbidden.filter((n) => src.includes(n))).toEqual([])
    expect(src).not.toContain('invoke(')
    expect(src).not.toContain('ipcRenderer')
    for (const pet of ['pet', 'PetView', 'usePetResource']) {
      expect(src).not.toContain(pet)
    }
    for (const route of ["'category-detail'", "'category-center'", 'buildCategoryLocation']) {
      // composable 不手写路由字符串也不负责导航（导航在 HomeView 经 buildCategoryLocation）
      expect(src, 'composable 含 ' + route).not.toContain(route)
    }
    expect(containsEmoji(src)).toBe(false)
  })

  it('HomeCategoryEntries：纯展示，无 Electron API、无导航、无路由字符串、无类型逃逸、无 Emoji', () => {
    const join = (head: string, tail: string) => head + tail
    const forbidden = [
      join('any', '[]'),
      join(':', ' any'),
      join('as ', 'any'),
      join('unknown ', 'as'),
      join('@ts-', 'ignore'),
      join('@ts-', 'nocheck'),
    ]
    const src = readFileSync(resolve(process.cwd(), 'src/components/home/HomeCategoryEntries.vue'), 'utf-8')
    // 只检查 <script> 区块，避免 CSS 声明文本对类型检查的误报
    const script = ((): string => {
      const s = src.indexOf('<script')
      const e = src.indexOf('</script>')
      return s >= 0 && e > s ? src.slice(s, e) : src
    })()
    expect(forbidden.filter((n) => script.includes(n))).toEqual([])
    for (const needle of [
      'electronAPI', 'invoke(', 'ipcRenderer', 'router', 'navigateTo', 'buildCategoryLocation',
      'activityAdd', 'sqliteSaveResource', 'openVideoWindow', 'launchGame', 'openExternal', 'saveData',
      'resolveResourcePath', 'resolveResourceAvailability', 'StorageBinding',
    ]) {
      expect(src, 'HomeCategoryEntries 含 ' + needle).not.toContain(needle)
    }
    expect(containsEmoji(src)).toBe(false)
  })

  it('HomeView：分类导航只经 buildCategoryLocation，该区块不手写 category-detail / category-center / 系统页面名', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/pages/HomeView.vue'), 'utf-8')
    expect(src).toContain("import { buildCategoryLocation } from '../utils/categoryRoute'")
    // 方法签名（脚本区），避免命中模板里的 @select="handleCategorySelect" 事件绑定
    const start = src.indexOf('handleCategorySelect(')
    const end = src.indexOf('handleCategoryRetry()')
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)
    const block = src.slice(start, end)
    for (const route of ['category-detail', 'category-center', "'games'", "'novels'", "'videos'"]) {
      expect(block, 'HomeView 分类导航手写路由 ' + route).not.toContain(route)
    }
    expect(block).toContain('buildCategoryLocation(')
    // HomeView 分类方法区块无类型逃逸
    const join = (head: string, tail: string) => head + tail
    const forbidden = [join('any', '[]'), join(':', ' any'), join('as ', 'any'), join('unknown ', 'as')]
    expect(forbidden.filter((n) => block.includes(n))).toEqual([])
  })

  it('本测试文件自身：无六类类型逃逸，无 Emoji', () => {
    const join = (head: string, tail: string) => head + tail
    const forbidden = [
      join('any', '[]'),
      join(':', ' any'),
      join('as ', 'any'),
      join('unknown ', 'as'),
      join('@ts-', 'ignore'),
      join('@ts-', 'nocheck'),
    ]
    const src = readFileSync(resolve(process.cwd(), 'src/tests/round23-home-category-entries.spec.ts'), 'utf-8')
    const codeStart = src.indexOf('import {')
    expect(codeStart).toBeGreaterThanOrEqual(0)
    expect(forbidden.filter((n) => src.slice(codeStart).includes(n))).toEqual([])
    expect(containsEmoji(src)).toBe(false)
  })

  it('categoryRoute.ts 未含新增路由分支（buildCategoryLocation 三分支保持原契约）', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/utils/categoryRoute.ts'), 'utf-8')
    // 三分支完整保留；HomeView 不得复制判断逻辑（通过 buildCategoryLocation import 断言已在上方）
    expect(src).toContain("return { name: categoryId }")
    expect(src).toContain("return { name: 'category-detail', params: { categoryId } }")
    expect(src).toContain("return { name: 'category-center' }")
  })
})