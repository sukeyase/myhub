/**
 * Phase 14 — T-V6: 侧边栏分类注册表 overlay（只读投影）
 *
 * - 重命名/图标/排序反映到子菜单；isHidden 从导航移除但路由仍可达
 * - categoryList 失败 → 回退 pageConfig 原样
 * - D1：可见自定义分类进入侧边栏导航项
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { createRouter, createMemoryHistory } from 'vue-router'
import {
  decorateResourcePages,
  visibleCustomCategories,
  loadRegistryCategories,
  subscribeCategoriesChanged,
} from '../composables/useCategoryRegistryOverlay'
import type { CategoryRecord } from '../types/category'

function systemCat(id: string, name: string, sortOrder: number, overrides: Partial<CategoryRecord> = {}): CategoryRecord {
  return {
    id, kind: 'system', displayName: name, icon: '🎯', color: '', description: '',
    allowedResourceTypes: [], sortOrder, isHidden: false, version: 1,
    parentId: null,
    createdAt: 't', updatedAt: 't', ...overrides,
  }
}

function customCat(id: string, name: string, sortOrder: number, overrides: Partial<CategoryRecord> = {}): CategoryRecord {
  return { ...systemCat(id, name, sortOrder, overrides), kind: 'custom' } as CategoryRecord
}

const PAGES = [
  { id: 'games', name: '游戏', icon: '🎮' },
  { id: 'videos', name: '电影', icon: '🎬' },
  { id: 'custom-page-x', name: '自定义页', icon: '📄' }, // registry 无对应行的页面
]

afterEach(() => {
  delete (window as any).electronAPI
  vi.restoreAllMocks()
})

describe('decorateResourcePages (T-V6)', () => {
  it('重命名/图标/排序以注册表为准；路由 id 不变', () => {
    const categories = [
      systemCat('games', '我的游戏库', 2, { icon: '🕹️' }),
      systemCat('videos', '电影', 1),
    ]
    const decorated = decorateResourcePages(PAGES, categories)
    expect(decorated.map((p) => p.id)).toEqual(['videos', 'games', 'custom-page-x']) // 注册表序 + 未命中项排后
    const games = decorated.find((p) => p.id === 'games')!
    expect(games.name).toBe('我的游戏库') // 重命名反映
    expect(games.icon).toBe('🕹️')
    expect(games.id).toBe('games') // 稳定 id 不变（路由跳转仍用 pageId）
  })

  it('isHidden 系统分类从子菜单过滤；路由仍注册可达', async () => {
    const categories = [systemCat('games', '游戏', 1, { isHidden: true }), systemCat('videos', '电影', 2)]
    const decorated = decorateResourcePages(PAGES, categories)
    expect(decorated.map((p) => p.id)).toEqual(['videos', 'custom-page-x'])

    // 路由不受导航过滤影响：games 路由仍可解析（"从导航移除"只影响显示）
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'home', component: { template: '<div />' } },
        { path: '/games', name: 'games', component: { template: '<div />' } },
        { path: '/videos', name: 'videos', component: { template: '<div />' } },
      ],
    })
    const resolved = router.resolve({ name: 'games' })
    expect(resolved.name).toBe('games')
    await router.push('/games')
    expect(router.currentRoute.value.name).toBe('games')
  })

  it('categoryList 失败（null）/ 空注册表 → 回退 pageConfig 原样（顺序与内容零变化）', () => {
    expect(decorateResourcePages(PAGES, null)).toEqual(PAGES)
    expect(decorateResourcePages(PAGES, [])).toEqual(PAGES)
    // 只有自定义分类（无系统行）→ 同样原样回退
    expect(decorateResourcePages(PAGES, [customCat('custom-1234567890-deadbeef', 'X', 1)])).toEqual(PAGES)
  })

  it('icon 为空时保留 pageConfig 图标', () => {
    const categories = [systemCat('games', '游戏', 1, { icon: '' })]
    const decorated = decorateResourcePages(PAGES, categories)
    expect(decorated.find((p) => p.id === 'games')!.icon).toBe('🎮')
  })
})

describe('visibleCustomCategories（D1：自定义分类进侧边栏） (T-V6)', () => {
  it('可见自定义分类按 sortOrder 输出；隐藏项过滤；系统分类不混入', () => {
    const categories = [
      systemCat('games', '游戏', 1),
      customCat('custom-1234567890-aaaaaaaa', '合集乙', 12),
      customCat('custom-1234567890-bbbbbbbb', '合集甲', 11),
      customCat('custom-1234567890-cccccccc', '隐藏合集', 13, { isHidden: true }),
    ]
    const items = visibleCustomCategories(categories)
    expect(items.map((i) => i.name)).toEqual(['合集甲', '合集乙'])
    expect(items[0].categoryId).toBe('custom-1234567890-bbbbbbbb')
    expect(items[0].icon).toBe('🎯')
  })

  it('icon 为空时回退默认规范图标；null 输入返回空数组', () => {
    const items = visibleCustomCategories([customCat('custom-1234567890-dddddddd', 'X', 1, { icon: '' })])
    expect(items[0].icon).toBe('folder') // Round 2C 修复轮：回退 canonical key（禁止 Emoji）
    expect(visibleCustomCategories(null)).toEqual([])
  })

  it('Round 23C 批 6 root-only 投影：仅根级可见 custom 进入侧栏；子分类经父级树/详情/深链到达', () => {
    const parentId = 'custom-1234567890-aaaaaaaa'
    const categories = [
      systemCat('games', '游戏', 1),
      customCat(parentId, '根合集甲', 11),
      customCat('custom-1234567890-bbbbbbbb', '子合集乙', 12, { parentId }),
      customCat('custom-1234567890-cccccccc', '隐藏根丙', 13, { isHidden: true }),
    ]
    const items = visibleCustomCategories(categories)
    // 子分类与隐藏项都不再进入侧栏（信息架构收紧，非能力削减）；system 不受影响
    expect(items.map((i) => i.name)).toEqual(['根合集甲'])
    expect(items[0].categoryId).toBe(parentId)
  })
})

describe('loadRegistryCategories / subscribeCategoriesChanged (T-V6)', () => {
  it('正常加载返回分类数组；API 缺失/失败/抛错 → null（触发回退）', async () => {
    ;(window as any).electronAPI = {
      categoryList: vi.fn(async () => ({ ok: true, data: { categories: [systemCat('games', '游戏', 1)] } })),
    }
    const okResult = await loadRegistryCategories()
    expect(okResult!.length).toBe(1)

    ;(window as any).electronAPI = { categoryList: vi.fn(async () => ({ ok: false, code: 'DATABASE_ERROR' })) }
    expect(await loadRegistryCategories()).toBeNull()

    ;(window as any).electronAPI = { categoryList: vi.fn(async () => { throw new Error('boom') }) }
    expect(await loadRegistryCategories()).toBeNull()

    delete (window as any).electronAPI
    expect(await loadRegistryCategories()).toBeNull()
  })

  it('订阅返回退订函数；API 缺失时为 no-op 不抛错', () => {
    const off = vi.fn()
    ;(window as any).electronAPI = { onCategoriesChanged: vi.fn(() => off) }
    const dispose = subscribeCategoriesChanged(() => undefined)
    dispose()
    expect(off).toHaveBeenCalled()

    delete (window as any).electronAPI
    expect(() => subscribeCategoriesChanged(() => undefined)()).not.toThrow()
  })
})
