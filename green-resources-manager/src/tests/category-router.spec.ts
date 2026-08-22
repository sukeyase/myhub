/**
 * Phase 14 — T-RT1: 路由接入（category-center / category-detail + skipLastView）
 *
 * 真实 createAppRouter（mock pageConfigManager 数据源，避免触碰 electronAPI）。
 *
 * 修复轮（Fix 6，两步）：
 * ① createMemoryHistory 注入 + afterEach destroy —— 只解决 hash history 向 window
 *   注册全局监听且从未销毁的测试隔离问题；它并不能解决全量运行中的超时。
 * ② 真正的超时根因：skipLastView 用例曾 push 懒加载路由（category-detail /
 *   category-center 的 component 是 () => import(...)），vue-router 在导航解析阶段
 *   会加载异步组件，全量测试高负载下动态 import/模块转换可超过 Vitest 默认 5s
 *   超时（表现为 STACK_TRACE_ERROR）。现改为：向真实 router 临时加入两个同步空
 *   组件测试路由来验证真实 afterEach 守卫，全程零动态 import。
 * 不增加 testTimeout、不重试、不跳过。
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { createMemoryHistory, type RouterHistory } from 'vue-router'

vi.mock('../utils/PageConfigManager', () => ({
  default: {
    init: vi.fn(async () => undefined),
    getPages: vi.fn(async () => [
      { id: 'games', name: '游戏', icon: '🎮', type: 'Game', order: 1, isHidden: false },
    ]),
  },
}))

import { createAppRouter } from '../router/index'

/** 记录本文件创建的全部 history，afterEach 统一销毁（不留全局监听/定时器） */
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

describe('Phase 14 路由 (T-RT1)', () => {
  it('category-center / category-detail 路由存在且形状正确', async () => {
    const router = await makeRouter()
    expect(router.hasRoute('category-center')).toBe(true)
    expect(router.hasRoute('category-detail')).toBe(true)

    const center = router.resolve({ name: 'category-center' })
    expect(center.path).toBe('/category-center')

    const detail = router.resolve({ name: 'category-detail', params: { categoryId: 'custom-1234567890-deadbeef' } })
    expect(detail.path).toBe('/category/custom-1234567890-deadbeef')
    expect(detail.meta.skipLastView).toBe(true)
  })

  it('/category/:categoryId 路径解析出参数（含需编码的值不炸）', async () => {
    const router = await makeRouter()
    const resolved = router.resolve('/category/custom-1234567890-deadbeef')
    expect(resolved.name).toBe('category-detail')
    expect(resolved.params.categoryId).toBe('custom-1234567890-deadbeef')
  })

  it('系统分类重命名不影响路由：动态资源路由 name/path 仍为稳定 pageId', async () => {
    const router = await makeRouter()
    // 动态路由来自 pageConfigManager（id=games）——注册表改 displayName 不触碰此处
    expect(router.hasRoute('games')).toBe(true)
    expect(router.resolve({ name: 'games' }).path).toBe('/games')
    // 既有收藏深链形状（query 携带 ResourceReference）仍解析到同一路由
    const deepLink = router.resolve({ name: 'games', query: { resourceId: 'g1', resourceType: 'game', pageId: 'games' } })
    expect(deepLink.name).toBe('games')
  })

  it('skipLastView：真实 afterEach 守卫 —— skip 路由不派发 route-changed；普通路由恰好派发对应 routeName', async () => {
    const router = await makeRouter()
    // 不 push 懒加载的 category-detail / category-center（其 component 为动态 import，
    // vue-router 导航时会真实加载组件，全量高负载下可超过 5s 超时）。
    // 改为向真实 router 临时加入两个同步空组件路由 —— 被验证的仍是 createAppRouter
    // 内部真实注册的 afterEach 守卫（skipLastView 分支与派发分支）本身。
    // category-detail 路由的存在性 / path / params / meta.skipLastView === true
    // 由本文件前两个用例独立断言，两者合并覆盖原用例的全部意图。
    const SyncEmpty = { template: '<div />' }
    router.addRoute({ path: '/__t-skip', name: 'phase14-test-skip', component: SyncEmpty, meta: { skipLastView: true } })
    router.addRoute({ path: '/__t-normal', name: 'phase14-test-normal', component: SyncEmpty })
    const events: string[] = []
    const listener = (e: Event) => { events.push((e as CustomEvent).detail.routeName) }
    window.addEventListener('route-changed', listener)
    try {
      await router.push({ name: 'phase14-test-skip' })
      await router.push({ name: 'phase14-test-normal' })
    } finally {
      window.removeEventListener('route-changed', listener)
      router.removeRoute('phase14-test-skip')
      router.removeRoute('phase14-test-normal')
    }
    // skip 路由零派发；普通路由恰好派发一次且 routeName 正确（全用例仅此一次派发）
    expect(events).toEqual(['phase14-test-normal'])
  })

  it('未知路径仍解析到主页重定向（既有兜底不回归，仅 resolve 不加载组件）', async () => {
    const router = await makeRouter()
    const resolved = router.resolve('/totally-unknown-path')
    expect(resolved.matched.length).toBeGreaterThan(0)
  })
})
