/**
 * Round 23C 批 4｜分类范围切换与名称搜索父路径过滤 — 定向测试
 *
 * 覆盖（对应任务要求）：
 *  1. 全部范围显示未隐藏的 system + custom（默认视图）。
 *  2. 系统范围只显示未隐藏 system（自定义区块整节隐藏）。
 *  3. 用户自定义范围只显示未隐藏 custom（系统区块整节隐藏）。
 *  4. 隐藏项目范围显示隐藏项，且保持 system/custom 身份语义（各归其位 + kind 徽标）。
 *  5. displayName 搜索处理大小写和首尾空白。
 *  6. 搜索只在当前范围内生效（先范围后搜索）。
 *  7. 非根命中项显示正确父路径（根 → 直接父，不含自身；三层链验证顺序）。
 *  8. 根分类命中不显示虚假父路径。
 *  9. 缺失父节点（孤儿 parentId）安全降级：命中保持可见、不伪造父路径。
 * 10. parentId 意外循环不会挂起：命中可见、无路径、有限时间返回。
 * 11. 清空搜索（输入框内清除按钮）恢复当前范围完整结果。
 * 12. 清除全部筛选（范围+搜索）恢复正常列表与既有排序（顺序派生自权威数组，无重排）。
 * 13. 有数据但过滤无命中时显示 searchNoResult（区别于 emptyAll）。
 * 14. 真正没有分类时仍显示既有 emptyAll。
 * 15. searchNoResult 的清除操作能恢复列表。
 * 16. 范围切换、搜索输入与父路径计算全程零新增读取 IPC、零写 IPC。
 *
 * 全部挂载真实 CategoryCenterView/卡片/行组件验证实际呈现与交互恢复；
 * 只访问 mock electronAPI / 内存 i18n / memory router，不访问真实 SaveData。
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { setLanguage, getCurrentLanguage } from '../locales'
import i18n from '../locales'
import type {
  CategoryRecord,
  CategoryEnvelope,
  CategoryCountsResult,
  CategoriesChangedPayload,
} from '../types/category'
import CategoryCenterView from '../pages/CategoryCenterView.vue'
import AppSearchField from '../components/common/AppSearchField.vue'

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))

const P_ID = 'custom-p0000000000-aaaaaaaa'
const C_ID = 'custom-c0000000000-bbbbbbbb'
const G_ID = 'custom-g0000000000-cccccccc'
const ANIME_ID = 'custom-a0000000000-dddddddd'
const HIDDEN_CUSTOM_ID = 'custom-h0000000000-eeeeeeee'
const ORPHAN_ID = 'custom-o0000000000-ffffffff'
const CYCLE_X_ID = 'custom-x0000000000-11111111'
const CYCLE_Y_ID = 'custom-y0000000000-22222222'

function systemCat(id: string, name: string, sortOrder: number, overrides: Partial<CategoryRecord> = {}): CategoryRecord {
  return {
    id, kind: 'system', displayName: name, icon: '', color: '',
    description: name + '描述',
    allowedResourceTypes: ['games'], sortOrder, isHidden: false, version: 1,
    parentId: null, createdAt: 't', updatedAt: 't', ...overrides,
  }
}

function customCat(id: string, name: string, sortOrder: number, overrides: Partial<CategoryRecord> = {}): CategoryRecord {
  return {
    id, kind: 'custom', displayName: name, icon: '', color: '#5285e0',
    description: '',
    allowedResourceTypes: [], sortOrder, isHidden: false, version: 1,
    parentId: null, createdAt: 't', updatedAt: 't', ...overrides,
  }
}

/** 层级/边界夹具：P → C → G 三层链 + 大小写样本 + 隐藏项 + 孤儿 + 二元环。 */
function richCategories(): CategoryRecord[] {
  return [
    systemCat('games', '游戏', 1),
    systemCat('videos', '电影', 2),
    systemCat('audio', '声音', 3, { isHidden: true }),
    customCat(P_ID, '我的合集', 11),
    customCat(C_ID, '子合集', 12, { parentId: P_ID }),
    customCat(G_ID, '孙合集', 13, { parentId: C_ID }),
    customCat(ANIME_ID, 'Anime Collection', 14),
    customCat(HIDDEN_CUSTOM_ID, '私密合集', 15, { isHidden: true }),
    customCat(ORPHAN_ID, '孤儿合集', 16, { parentId: 'missing-parent-id' }),
    customCat(CYCLE_X_ID, '环甲', 17, { parentId: CYCLE_Y_ID }),
    customCat(CYCLE_Y_ID, '环乙', 18, { parentId: CYCLE_X_ID }),
  ]
}

function countsOf(cats: CategoryRecord[]): Record<string, number> {
  const counts: Record<string, number> = {}
  let n = 1
  for (const c of cats) counts[c.id] = n++
  return counts
}

let broadcastHandler: ((payload: CategoriesChangedPayload) => void) | null = null

type ApiStub = ReturnType<typeof makeApi>

function makeApi(categories: CategoryRecord[] = richCategories()) {
  const api = {
    categoryList: vi.fn<() => Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>>>(
      async () => ({ ok: true, data: { categories } })
    ),
    categoryResourceCounts: vi.fn<() => Promise<CategoryEnvelope<CategoryCountsResult>>>(
      async () => ({ ok: true, data: { counts: countsOf(categories) } })
    ),
    categoryUpdate: vi.fn<(input: unknown) => Promise<CategoryEnvelope<{ category: CategoryRecord }>>>(
      async () => ({ ok: true, data: { category: categories[0] } })
    ),
    categoryReorder: vi.fn<(input: unknown) => Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>>>(
      async () => ({ ok: true, data: { categories } })
    ),
    categoryResetSystem: vi.fn<(input: unknown) => Promise<CategoryEnvelope<{ category: CategoryRecord }>>>(
      async () => ({ ok: true, data: { category: categories[0] } })
    ),
    categoryDelete: vi.fn<(input: unknown) => Promise<CategoryEnvelope<{ removedMembers: number; removedPending: number }>>>(
      async () => ({ ok: true, data: { removedMembers: 0, removedPending: 0 } })
    ),
    onCategoriesChanged: vi.fn<(cb: (payload: CategoriesChangedPayload) => void) => () => void>((cb) => {
      broadcastHandler = cb
      return () => { broadcastHandler = null }
    }),
  }
  Object.assign(window, { electronAPI: api })
  return api
}

function makeRouter(): Router {
  const stub = { template: '<div />' }
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: stub },
      { path: '/games', name: 'games', component: stub },
      { path: '/videos', name: 'videos', component: stub },
      { path: '/search', name: 'search', component: stub },
      { path: '/category-center', name: 'category-center', component: stub },
      { path: '/category/:categoryId', name: 'category-detail', component: stub, props: true },
    ],
  })
}

async function mountView(api: ApiStub = makeApi()) {
  const router = makeRouter()
  await router.push({ name: 'category-center' })
  await router.isReady()
  const w = mount(CategoryCenterView, {
    global: { plugins: [router] },
    attachTo: document.body,
  })
  await flushPromises()
  return { w, router, api }
}

async function chooseScope(w: Awaited<ReturnType<typeof mountView>>['w'], scope: 'all' | 'system' | 'custom' | 'hidden') {
  await w.find('[data-testid="category-scope-' + scope + '"]').trigger('click')
  await flushPromises()
}

async function searchFor(w: Awaited<ReturnType<typeof mountView>>['w'], text: string) {
  await w.find('[data-testid="category-search-input"]').setValue(text)
  await flushPromises()
}

function systemNames(w: Awaited<ReturnType<typeof mountView>>['w']): string[] {
  return w.findAll('[data-testid="category-system-gallery"] .category-card .category-card-name')
    .map((n) => n.text())
}

function rowNames(w: Awaited<ReturnType<typeof mountView>>['w']): string[] {
  return w.findAll('[data-testid="category-row-list"] .category-card .category-card-name')
    .map((n) => n.text())
}

beforeAll(() => {
  setLanguage('zh-CN')
})

afterEach(() => {
  Reflect.deleteProperty(window, 'electronAPI')
  broadcastHandler = null
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

// ---------------------------------------------------------------------------
// 一、范围语义
// ---------------------------------------------------------------------------

describe('范围语义（批 4）', () => {
  it('默认“全部”范围：未隐藏 system + custom 可见，隐藏项不可见', async () => {
    const { w } = await mountView()
    expect(systemNames(w)).toEqual(['游戏', '电影'])
    // 批 6 起默认视图为父子树：仅根级行按 DFS 排序呈现；
    // 子分类（子合集/孙合集）经父行展开到达，环乙随降级根环甲的展开呈现。
    expect(rowNames(w)).toEqual(['我的合集', 'Anime Collection', '孤儿合集', '环甲'])
    // 隐藏项不出现在任何区块
    expect(w.text()).not.toContain('声音')
    expect(w.text()).not.toContain('私密合集')
    w.unmount()
  })

  it('“系统分类”范围：只显示未隐藏 system；自定义区块整节隐藏', async () => {
    const { w } = await mountView()
    await chooseScope(w, 'system')
    expect(systemNames(w)).toEqual(['游戏', '电影'])
    expect(w.find('[data-testid="category-row-list"]').exists()).toBe(false)
    w.unmount()
  })

  it('“用户自定义”范围：只显示未隐藏 custom；系统区块整节隐藏', async () => {
    const { w } = await mountView()
    await chooseScope(w, 'custom')
    expect(rowNames(w)).toEqual(['我的合集', '子合集', '孙合集', 'Anime Collection', '孤儿合集', '环甲', '环乙'])
    expect(w.find('[data-testid="category-system-gallery"]').exists()).toBe(false)
    w.unmount()
  })

  it('“隐藏项目”范围：隐藏 system 与 custom 都出现，且保持身份区块与 kind 徽标语义', async () => {
    const { w } = await mountView()
    await chooseScope(w, 'hidden')
    // 隐藏的系统卡出现在系统区块
    expect(systemNames(w)).toEqual(['声音'])
    // 隐藏的自定义行出现在自定义区块
    expect(rowNames(w)).toEqual(['私密合集'])
    // 身份徽标语义保持
    const sysCard = w.findAll('.category-card').find((c) => c.text().includes('声音'))!
    const cusRow = w.findAll('.category-card').find((c) => c.text().includes('私密合集'))!
    expect(sysCard.text()).toContain(i18n.global.t('categories.card.systemBadge'))
    expect(cusRow.text()).toContain(i18n.global.t('categories.card.customBadge'))
    expect(sysCard.text()).toContain(i18n.global.t('categories.card.hiddenBadge'))
    expect(cusRow.text()).toContain(i18n.global.t('categories.card.hiddenBadge'))
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 二、搜索规范化与范围内执行
// ---------------------------------------------------------------------------

describe('名称搜索（批 4）', () => {
  it('displayName 搜索处理大小写与首尾空白', async () => {
    const { w } = await mountView()
    await searchFor(w, '  aNiMe  ')
    expect(systemNames(w)).toEqual([])
    expect(rowNames(w)).toEqual(['Anime Collection'])
    w.unmount()
  })

  it('搜索只在当前所选范围内执行（先范围后搜索）', async () => {
    const { w } = await mountView()
    // “合集”只命中 custom 家族；在系统范围内执行 → 无命中 → searchNoResult
    await chooseScope(w, 'system')
    await searchFor(w, '合集')
    expect(w.find('[data-testid="category-search-no-result"]').exists()).toBe(true)
    // 同一查询回到“全部”范围 → 命中 custom 家族
    await chooseScope(w, 'all')
    await flushPromises()
    expect(w.find('[data-testid="category-search-no-result"]').exists()).toBe(false)
    expect(rowNames(w).join('|')).toContain('我的合集')
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 三、父路径（含损坏数据降级）
// ---------------------------------------------------------------------------

describe('搜索命中的父路径（批 4）', () => {
  it('非根命中显示父路径：根 → 直接父，不含命中自身（三层链）', async () => {
    const { w } = await mountView()
    await searchFor(w, '孙合集')
    const hit = w.findAll('.category-card').find((c) => c.text().includes('孙合集'))!
    const pathEl = hit.find('[data-testid="category-parent-path"]')
    expect(pathEl.exists()).toBe(true)
    expect(pathEl.text()).toBe('我的合集 / 子合集')
    // 命中自身不得混入父路径
    expect(pathEl.text()).not.toContain('孙合集')
    w.unmount()
  })

  it('根分类命中不显示虚假父路径', async () => {
    const { w } = await mountView()
    await searchFor(w, '我的合集')
    const hit = w.findAll('.category-card').find((c) => c.text().includes('我的合集'))!
    expect(hit.find('[data-testid="category-parent-path"]').exists()).toBe(false)
    w.unmount()
  })

  it('缺失父节点（孤儿 parentId）：命中保持可见，不伪造父路径', async () => {
    const { w } = await mountView()
    await searchFor(w, '孤儿合集')
    const hit = w.findAll('.category-card').find((c) => c.text().includes('孤儿合集'))!
    expect(hit.exists()).toBe(true)
    expect(hit.find('[data-testid="category-parent-path"]').exists()).toBe(false)
    expect(w.text()).not.toContain('missing-parent-id')
    w.unmount()
  })

  it('parentId 意外循环不会挂起：命中可见、无路径、有限时间返回', async () => {
    const { w } = await mountView()
    await searchFor(w, '环甲')
    const hit = w.findAll('.category-card').find((c) => c.text().includes('环甲'))!
    expect(hit.exists()).toBe(true)
    expect(hit.find('[data-testid="category-parent-path"]').exists()).toBe(false)
    // 页面其余部分正常渲染
    expect(w.find('[data-testid="category-search-no-result"]').exists()).toBe(false)
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 四、清空筛选与状态恢复
// ---------------------------------------------------------------------------

describe('清空筛选与恢复（批 4）', () => {
  it('清空搜索（清除按钮）恢复当前范围的完整结果', async () => {
    const { w } = await mountView()
    await chooseScope(w, 'system')
    await searchFor(w, '游戏')
    expect(systemNames(w)).toEqual(['游戏'])
    // 输入非空时出现清除按钮；点击后恢复该范围完整列表
    expect(w.find('[data-testid="category-search-clear"]').exists()).toBe(true)
    await w.find('[data-testid="category-search-clear"]').trigger('click')
    await flushPromises()
    expect(systemNames(w)).toEqual(['游戏', '电影'])
    const input = w.find('[data-testid="category-search-input"]')
    expect((input.element as HTMLInputElement).value).toBe('')
    expect(w.find('[data-testid="category-search-clear"]').exists()).toBe(false)
    w.unmount()
  })

  it('清除全部筛选恢复正常列表、既有排序与页面状态（顺序派生自权威数组，无重排）', async () => {
    const { w } = await mountView()
    // 制造组合筛选：隐藏范围 + 无命中查询 → searchNoResult
    await chooseScope(w, 'hidden')
    await searchFor(w, '绝对不存在的名称xyz')
    expect(w.find('[data-testid="category-search-no-result"]').exists()).toBe(true)
    expect(w.find('[data-testid="category-system-gallery"]').exists()).toBe(false)

    // 点击 searchNoResult 的“清除筛选”动作
    await w.find('[data-testid="category-search-no-result"] button').trigger('click')
    await flushPromises()

    // 范围回到“全部”、搜索清空
    expect(w.find('[data-testid="category-scope-all"]').attributes('aria-pressed')).toBe('true')
    expect((w.find('[data-testid="category-search-input"]').element as HTMLInputElement).value).toBe('')
    // 列表恢复且顺序与初始权威数组一致（注册表/返回顺序，无意外重排）；
    // 批 6 起默认视图为父子树，恢复形态为根级行 DFS 排序
    expect(systemNames(w)).toEqual(['游戏', '电影'])
    expect(rowNames(w)).toEqual(['我的合集', 'Anime Collection', '孤儿合集', '环甲'])
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 五、两类空状态互斥可辨
// ---------------------------------------------------------------------------

describe('emptyAll 与 searchNoResult（批 4）', () => {
  it('有数据但当前条件无命中：显示 searchNoResult，不误判为 emptyAll', async () => {
    const { w } = await mountView()
    await searchFor(w, '绝不匹配的名称qqq')
    expect(w.find('[data-testid="category-search-no-result"]').exists()).toBe(true)
    expect(w.text()).toContain(i18n.global.t('categories.center.searchNoResult'))
    expect(w.find('[data-testid="category-system-gallery"]').exists()).toBe(false)
    expect(w.find('[data-testid="category-row-list"]').exists()).toBe(false)
    expect(w.text()).not.toContain(i18n.global.t('categories.center.emptyAll'))
    w.unmount()
  })

  it('真正没有分类时仍显示既有 emptyAll，不显示 searchNoResult', async () => {
    const api = makeApi([])
    const { w } = await mountView(api)
    expect(w.text()).toContain(i18n.global.t('categories.center.emptyAll'))
    expect(w.find('[data-testid="category-search-no-result"]').exists()).toBe(false)
    w.unmount()
  })

  it('searchNoResult 的清除操作能恢复列表（仅搜索条件场景）', async () => {
    const { w } = await mountView()
    await searchFor(w, '绝不匹配的名称qqq')
    expect(w.find('[data-testid="category-search-no-result"]').exists()).toBe(true)
    await w.find('[data-testid="category-search-no-result"] button').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="category-search-no-result"]').exists()).toBe(false)
    expect(systemNames(w)).toEqual(['游戏', '电影'])
    // 批 6 起默认视图为父子树：恢复形态为根级行 DFS 排序
    expect(rowNames(w)).toEqual(['我的合集', 'Anime Collection', '孤儿合集', '环甲'])
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 六、零 IPC 纪律
// ---------------------------------------------------------------------------

describe('过滤为纯前端行为（批 4）', () => {
  it('范围切换、搜索输入与父路径计算不调用分类写 IPC，也不新增读取 IPC', async () => {
    const api = makeApi()
    const { w } = await mountView(api)
    await flushPromises()
    const readCallsAfterLoad = (): number =>
      api.categoryList.mock.calls.length + api.categoryResourceCounts.mock.calls.length
    const baseline = readCallsAfterLoad()

    await searchFor(w, '合集')          // 触发父路径计算
    await chooseScope(w, 'hidden')      // 范围切换
    await chooseScope(w, 'all')
    await searchFor(w, '')
    await chooseScope(w, 'custom')
    await searchFor(w, '子合集')        // 再次触发父路径计算

    expect(readCallsAfterLoad()).toBe(baseline)
    expect(api.categoryUpdate).not.toHaveBeenCalled()
    expect(api.categoryReorder).not.toHaveBeenCalled()
    expect(api.categoryResetSystem).not.toHaveBeenCalled()
    expect(api.categoryDelete).not.toHaveBeenCalled()
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// 七、ACCEPT-115 返工｜范围标签运行时四语言响应
// ---------------------------------------------------------------------------

/** 读取四个范围 chip 的当前文案（顺序固定为 all/system/custom/hidden）。 */
function scopeChipLabels(w: Awaited<ReturnType<typeof mountView>>['w']): string[] {
  return (['all', 'system', 'custom', 'hidden'] as const).map(
    (s) => w.find('[data-testid="category-scope-' + s + '"]').text(),
  )
}

describe('范围标签运行时语言响应（ACCEPT-115 返工）', () => {
  it('初始 zh-CN 四个标签正确；已挂载页面切 en、再切 ja 后标签逐次更新', async () => {
    const initialLang = getCurrentLanguage()
    try {
      setLanguage('zh-CN')
      const { w } = await mountView()
      await flushPromises()
      expect(scopeChipLabels(w)).toEqual(['全部', '系统分类', '用户自定义', '隐藏项目'])

      setLanguage('en')
      await flushPromises()
      expect(scopeChipLabels(w)).toEqual(['All', 'System', 'Custom', 'Hidden'])

      setLanguage('ja')
      await flushPromises()
      expect(scopeChipLabels(w)).toEqual(['すべて', 'システム', 'カスタム', '非表示'])

      w.unmount()
    } finally {
      setLanguage(initialLang)
      await flushPromises()
    }
  })

  it('语言切换只更新文案：scope/搜索输入/过滤结果保持，零新增读取与写入 IPC', async () => {
    const initialLang = getCurrentLanguage()
    try {
      setLanguage('zh-CN')
      const api = makeApi()
      const { w } = await mountView(api)
      await flushPromises()

      // 切换语言前先选择非默认范围并输入搜索词，制造需要保持的交互状态
      await chooseScope(w, 'custom')
      await searchFor(w, '合集')
      const rowsBefore = rowNames(w)
      const valueBefore = (w.find('[data-testid="category-search-input"]').element as HTMLInputElement).value
      expect(valueBefore).toBe('合集')

      const readCallsAfterLoad = api.categoryList.mock.calls.length + api.categoryResourceCounts.mock.calls.length

      // zh-CN → en：aria-pressed / 搜索框值 / 可见结果全部保持；标签变为英文
      setLanguage('en')
      await flushPromises()
      expect(scopeChipLabels(w)).toEqual(['All', 'System', 'Custom', 'Hidden'])
      expect(w.find('[data-testid="category-scope-custom"]').attributes('aria-pressed')).toBe('true')
      expect((w.find('[data-testid="category-search-input"]').element as HTMLInputElement).value).toBe(valueBefore)
      expect(rowNames(w)).toEqual(rowsBefore)

      // en → ja：状态继续保持，标签变为日文
      setLanguage('ja')
      await flushPromises()
      expect(scopeChipLabels(w)).toEqual(['すべて', 'システム', 'カスタム', '非表示'])
      expect(w.find('[data-testid="category-scope-custom"]').attributes('aria-pressed')).toBe('true')
      expect((w.find('[data-testid="category-search-input"]').element as HTMLInputElement).value).toBe(valueBefore)
      expect(rowNames(w)).toEqual(rowsBefore)

      // 零新增读取 IPC、零写 IPC
      expect(api.categoryList.mock.calls.length + api.categoryResourceCounts.mock.calls.length).toBe(readCallsAfterLoad)
      expect(api.categoryUpdate).not.toHaveBeenCalled()
      expect(api.categoryReorder).not.toHaveBeenCalled()
      expect(api.categoryResetSystem).not.toHaveBeenCalled()
      expect(api.categoryDelete).not.toHaveBeenCalled()

      w.unmount()
    } finally {
      setLanguage(initialLang)
      await flushPromises()
    }
  })
})

describe('分类中心共享搜索输入（2026-10-17）', () => {
  it('通过真实原生输入处理 IME 与清空，保留当前范围且不新增 IPC', async () => {
    const initialLang = getCurrentLanguage()
    setLanguage('zh-CN')
    const api = makeApi()
    let mounted: Awaited<ReturnType<typeof mountView>> | undefined

    try {
      mounted = await mountView(api)
      const { w } = mounted
      const input = w.get<HTMLInputElement>('[data-testid="category-search-input"]')
      const listCallsAfterMount = api.categoryList.mock.calls.length
      const countCallsAfterMount = api.categoryResourceCounts.mock.calls.length
      const subscriptionCallsAfterMount = api.onCategoriesChanged.mock.calls.length

      expect(w.findComponent(AppSearchField).exists()).toBe(true)
      expect(input.element.tagName).toBe('INPUT')
      expect(input.attributes('data-testid')).toBe('category-search-input')

      await chooseScope(w, 'custom')
      expect(rowNames(w)).toEqual(['我的合集', '子合集', '孙合集', 'Anime Collection', '孤儿合集', '环甲', '环乙'])

      input.element.value = 'Anime'
      input.element.dispatchEvent(new Event('compositionstart', { bubbles: true }))
      input.element.dispatchEvent(new Event('input', { bubbles: true }))
      await flushPromises()

      expect(input.element.value).toBe('Anime')
      expect(rowNames(w)).toEqual(['我的合集', '子合集', '孙合集', 'Anime Collection', '孤儿合集', '环甲', '环乙'])

      input.element.dispatchEvent(new Event('compositionend', { bubbles: true }))
      await flushPromises()

      expect(rowNames(w)).toEqual(['Anime Collection'])
      expect(w.get('[data-testid="category-scope-custom"]').attributes('aria-pressed')).toBe('true')

      const clearButton = w.get<HTMLButtonElement>('[data-testid="category-search-clear"]')
      expect(clearButton.element.tagName).toBe('BUTTON')
      expect(clearButton.attributes('aria-label')).toBe(i18n.global.t('categories.center.clearSearchAria'))
      await clearButton.trigger('click')
      await flushPromises()

      expect(input.element.value).toBe('')
      expect(w.find('[data-testid="category-search-clear"]').exists()).toBe(false)
      expect(w.get('[data-testid="category-scope-custom"]').attributes('aria-pressed')).toBe('true')
      expect(rowNames(w)).toEqual(['我的合集', '子合集', '孙合集', 'Anime Collection', '孤儿合集', '环甲', '环乙'])
      expect(api.categoryList).toHaveBeenCalledTimes(listCallsAfterMount)
      expect(api.categoryResourceCounts).toHaveBeenCalledTimes(countCallsAfterMount)
      expect(api.onCategoriesChanged).toHaveBeenCalledTimes(subscriptionCallsAfterMount)
      expect(api.categoryUpdate).not.toHaveBeenCalled()
      expect(api.categoryReorder).not.toHaveBeenCalled()
      expect(api.categoryResetSystem).not.toHaveBeenCalled()
      expect(api.categoryDelete).not.toHaveBeenCalled()
    } finally {
      mounted?.w.unmount()
      setLanguage(initialLang)
      await flushPromises()
    }
  })
})
