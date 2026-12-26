/**
 * Round 4A — HomeView / SearchView 主题无关重构集成测试
 *
 * HomeView：
 *   - 页面标题区接入 AppPageHeader
 *   - 批量导入入口保留且可用（真实点击派发 home-open-batch-import）
 *   - 最近浏览空态使用 AppStateBlock；资源数量/点击行为不变
 * SearchView：
 *   - loading/error/empty 三态接入 AppStateBlock（重试真实触发再搜索）
 *   - 搜索输入图标使用 AppIcon
 *   - availability 使用 AppChip 语义色调（无页面硬编码色）
 *   - Tag 叠加搜索行为不退化
 *   - 收藏星标使用 --color-favorite 语义令牌
 *   - 两页样式无硬编码颜色（浅色/深色/custom 共用语义令牌）
 * 全部只访问 mock electronAPI / 内存路由，不访问真实 SaveData。
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import i18n, { setLanguage } from '../locales'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse as parseVueSfc } from '@vue/compiler-sfc'

vi.mock('../utils/SaveManager.ts', () => ({
  default: {
    initialize: vi.fn(async () => undefined),
    loadSettings: vi.fn(async () => ({})),
    loadGames: vi.fn(async () => []),
    loadImages: vi.fn(async () => []),
    loadVideos: vi.fn(async () => []),
    loadAnimes: vi.fn(async () => []),
    loadNovels: vi.fn(async () => []),
    loadWebsites: vi.fn(async () => []),
    loadAudios: vi.fn(async () => []),
  },
}))

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))

import HomeView from '../pages/HomeView.vue'
import SearchView from '../pages/SearchView.vue'
import saveManager from '../utils/SaveManager'

const EMOJI_RE =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B50}\u{2B55}\u{2764}\u{2702}-\u{27B0}\u{1F000}-\u{1F02F}\u{1F0A0}-\u{1F0FF}\u{1F100}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}]/u

/** 提取 .vue 的 scoped style 段并断言无硬编码颜色（只引用语义令牌） */
function assertScopedStyleTokenOnly(rel: string) {
  const src = readFileSync(resolve(process.cwd(), 'src', rel), 'utf-8')
  const style = src.slice(src.indexOf('<style scoped>'), src.indexOf('</style>'))
  expect(style, `${rel} 含硬编码颜色`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  expect(style, `${rel} 含硬编码 rgba()`).not.toMatch(/rgba?\(/)
  expect(style).toMatch(/var\(--/)
}

beforeAll(() => {
  setLanguage('zh-CN')
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
  delete (window as any).electronAPI
})

// ---------------------------------------------------------------------------
// HomeView
// ---------------------------------------------------------------------------

function makeHomeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/recent', name: 'recent', component: { template: '<div />' } },
    ],
  })
}

async function mountHome(router: Router) {
  await router.push({ name: 'home' })
  await router.isReady()
  const w = mount(HomeView, {
    global: { plugins: [router, i18n as any] },
    attachTo: document.body,
  })
  await flushPromises()
  return w
}

function stubHomeApi() {
  ;(window as any).electronAPI = {
    recommendQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } }),
    sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  }
  vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({ recommendations: { enabled: true } } as any)
}

describe('HomeView Round 4A', () => {
  it('页面标题区接入 AppPageHeader（标题 + 描述 + 图标）', async () => {
    stubHomeApi()
    const w = await mountHome(makeHomeRouter())
    const header = w.findComponent({ name: 'AppPageHeader' })
    expect(header.exists()).toBe(true)
    expect(header.text()).toContain('主页')
    expect(header.text()).toContain('欢迎页面')
    expect(w.find('.app-page-header__title').text()).toBe('主页')
    const icon = w.find('svg.app-icon.app-page-header__icon')
    expect(icon.attributes('data-icon-key')).toBe('home')
    w.unmount()
  })

  it('批量导入入口保留：点击卡片派发 home-open-batch-import', async () => {
    stubHomeApi()
    const w = await mountHome(makeHomeRouter())
    const card = w.find('.batch-import-card')
    expect(card.exists()).toBe(true)
    expect(card.text()).toContain('批量导入本地资源')
    const listener = vi.fn()
    window.addEventListener('home-open-batch-import', listener)
    await card.trigger('click')
    expect(listener).toHaveBeenCalledTimes(1)
    // Native button supplies Enter/Space activation in the browser without duplicate handlers.
    expect(card.element.tagName).toBe('BUTTON')
    expect(card.attributes('type')).toBe('button')
    expect(card.attributes('aria-label')).toBeTruthy()
    window.removeEventListener('home-open-batch-import', listener)
    w.unmount()
  })

  it('批量导入卡片图标使用 AppIcon（非 Emoji/非 CSS 三角形）', async () => {
    stubHomeApi()
    const w = await mountHome(makeHomeRouter())
    const icon = w.find('.batch-import-card-icon svg.app-icon')
    expect(icon.exists()).toBe(true)
    expect(icon.attributes('data-icon-key')).toBe('import')
    expect(EMOJI_RE.test(w.html())).toBe(false)
    w.unmount()
  })

  it('最近浏览空态使用 AppStateBlock', async () => {
    stubHomeApi()
    const w = await mountHome(makeHomeRouter())
    const state = w.find('.app-state-block--empty')
    expect(state.exists()).toBe(true)
    expect(state.text()).toContain('暂无最近浏览记录')
    w.unmount()
  })

  it('HomeView scoped 样式无硬编码颜色（语义令牌驱动）', () => {
    assertScopedStyleTokenOnly('pages/HomeView.vue')
  })

  it('HomeView 模板不输出功能 Emoji', async () => {
    stubHomeApi()
    const w = await mountHome(makeHomeRouter())
    expect(EMOJI_RE.test(w.html())).toBe(false)
    w.unmount()
  })
})

// ---------------------------------------------------------------------------
// SearchView
// ---------------------------------------------------------------------------

function makeSearchRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/search', name: 'search', component: { template: '<div />' } },
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/videos', name: 'videos', component: { template: '<div />' } },
    ],
  })
}

function resHit(id: string, name: string, extra: Record<string, unknown> = {}) {
  return {
    kind: 'resource', id, name, tags: extra.tags || [], resourceType: 'games', resourceId: id,
    pageId: 'games', reference: { resourceId: id, resourceType: 'games', pageId: 'games' },
    resourcePayload: { resourceType: 'games', name }, availability: 'available', ...extra,
  }
}

function folderHit(id: string, name: string, extra: Record<string, unknown> = {}) {
  return { kind: 'folder', id, folderId: id, pageId: 'games', resourceType: 'games', name, tags: [], availability: 'available', ...extra }
}

function okData(data: Record<string, unknown>) {
  return { ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [], ...data } }
}

let api: Record<string, ReturnType<typeof vi.fn>>

function stubSearchApi() {
  api = {
    searchQuery: vi.fn(),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    openFileFolder: vi.fn(async () => ({ success: true })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    mediaGroupGet: vi.fn(async () => ({ ok: true, data: { id: 'mg1', pageId: 'videos', displayName: 'G1', members: [] } })),
    searchTagReconcile: vi.fn(async () => ({ ok: true, data: { indexedRows: 0 } })),
    resolveResourcePath: vi.fn(async () => ({ success: true, status: 'AVAILABLE', resolvedPath: 'C:\\game\\g1.exe', binding: null })),
    launchGame: vi.fn(async () => ({ success: true })),
    openFolder: vi.fn(async () => ({ success: true })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'a1' } })),
  }
  ;(window as any).electronAPI = api
}

async function mountSearch(query: Record<string, unknown> | null) {
  const router = makeSearchRouter()
  await router.push(query ? { name: 'search', query: query as any } : { name: 'search' })
  await router.isReady()
  const w = mount(SearchView, {
    global: { plugins: [router, i18n as any] },
    attachTo: document.body,
  })
  await flushPromises()
  await flushPromises()
  return { w, router }
}

describe('SearchView Round 4A', () => {
  it('搜索输入图标使用 AppIcon（data-icon-key=search）', async () => {
    stubSearchApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [], total: 0 }))
    const { w } = await mountSearch({})
    const icon = w.find('.search-icon svg.app-icon')
    expect(icon.exists()).toBe(true)
    expect(icon.attributes('data-icon-key')).toBe('search')
    expect(icon.attributes('aria-hidden')).toBe('true')
    w.unmount()
  })

  it('loading 状态接入 AppStateBlock（role=status）', async () => {
    stubSearchApi()
    api.searchQuery.mockImplementationOnce(() => new Promise(() => { /* 永不 resolve 保持 loading */ }))
    const { w } = await mountSearch({})
    const loading = w.find('.app-state-block--loading')
    expect(loading.exists()).toBe(true)
    expect(loading.attributes('role')).toBe('status')
    expect(w.text()).toContain('搜索中')
    w.unmount()
  })

  it('error 状态接入 AppStateBlock，点击重试真实触发再搜索', async () => {
    stubSearchApi()
    api.searchQuery
      .mockResolvedValueOnce({ ok: false, code: 'DATABASE_BUSY', message: 'busy' })
      .mockResolvedValueOnce(okData({ hits: [resHit('g1', '重试成功')], total: 1 }))
    const { w } = await mountSearch({ tags: 'A' })
    const err = w.find('.app-state-block--error')
    expect(err.exists()).toBe(true)
    expect(err.attributes('role')).toBe('alert')
    const retryBtn = err.find('button.app-state-block__action')
    expect(retryBtn.exists()).toBe(true)
    expect(retryBtn.text()).toBe('重试')
    expect(api.searchQuery).toHaveBeenCalledTimes(1)
    await retryBtn.trigger('click')
    await flushPromises()
    await flushPromises()
    expect(api.searchQuery.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(w.text()).toContain('重试成功')
    w.unmount()
  })

  it('empty 状态接入 AppStateBlock', async () => {
    stubSearchApi()
    api.searchQuery.mockResolvedValue(okData({ hits: [], total: 0 }))
    const { w } = await mountSearch({ tags: '不存在' })
    const empty = w.find('.app-state-block--empty')
    expect(empty.exists()).toBe(true)
    expect(empty.text()).toContain('未找到匹配的结果')
    w.unmount()
  })

  it('availability 使用 AppChip 语义色调（无页面硬编码色）', async () => {
    stubSearchApi()
    api.searchQuery.mockResolvedValue(okData({
      hits: [
        resHit('g1', '可用资源'),
        resHit('g2', '缺失资源', { availability: 'missing' }),
        resHit('g3', '离线资源', { availability: 'drive-offline' }),
        folderHit('f1', '未知文件夹', { availability: 'unknown' }),
      ],
      total: 4,
    }))
    const { w } = await mountSearch({ keyword: 'x' })
    expect(w.find('.result-item .app-chip--success').exists()).toBe(false)
    expect(w.find('.app-chip--error').text()).toContain('文件缺失')
    expect(w.find('.app-chip--warning').text()).toContain('磁盘未连接')
    expect(w.find('.result-item .app-chip--default').exists()).toBe(false)
    // 保留 meta-avail 类 + AppChip 根元素
    expect(w.findAll('.meta-avail.app-chip')).toHaveLength(2)
    w.unmount()
  })

  it('收藏星标使用 --color-favorite 语义令牌', async () => {
    const src = readFileSync(resolve(process.cwd(), 'src', 'pages', 'SearchView.vue'), 'utf-8')
    expect(src).toMatch(/\.meta-fav\s*\{\s*color:\s*var\(--color-favorite\)/)
    const tokens = readFileSync(resolve(process.cwd(), 'src', 'styles', 'base', 'tokens.css'), 'utf-8')
    expect(tokens).toContain('--color-favorite:')
    const dark = readFileSync(resolve(process.cwd(), 'src', 'styles', 'themes', 'dark.css'), 'utf-8')
    expect(dark).toContain('--color-favorite:')
  })

  it('Tag 叠加搜索行为不退化（Facet AND 叠加 Tag B）', async () => {
    stubSearchApi()
    api.searchQuery
      .mockResolvedValueOnce(okData({
        hits: [resHit('g1', 'G1', { tags: ['A'] })], total: 1,
        facets: [{ tagCanonical: 'b', tagDisplay: 'B', includeCount: 2, excludeCount: 0, anyCount: 2 }],
      }))
      .mockResolvedValueOnce(okData({ hits: [], total: 0 }))
    const { w } = await mountSearch({ tags: 'A' })
    expect(api.searchQuery.mock.calls[0][0]).toMatchObject({ includeTags: ['A'] })
    await w.find('.sfp-btn-include').trigger('click')
    await flushPromises()
    await flushPromises()
    expect(api.searchQuery.mock.calls[1][0]).toMatchObject({ includeTags: ['A', 'B'] })
    w.unmount()
  })

  it('SearchView scoped 样式无硬编码颜色（语义令牌驱动）', () => {
    assertScopedStyleTokenOnly('pages/SearchView.vue')
  })

  it('SearchView 模板不输出功能 Emoji', async () => {
    stubSearchApi()
    api.searchQuery.mockResolvedValue(okData({
      hits: [resHit('g1', 'G1'), folderHit('f1', 'F1')], total: 2,
    }))
    const { w } = await mountSearch({ keyword: 'x' })
    expect(EMOJI_RE.test(w.html())).toBe(false)
    w.unmount()
  })
})

// Local recent-state styling must not change the shared full-page empty state.
describe('Home recent status rail geometry contract', () => {
  it('keeps themed illustration, wrapped status and retry within a compact local rail', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/pages/HomeView.vue'), 'utf8')
    const emptyRail = '.home-content :is(.recent-section, .home-gallery)'
    const emptyLayout = source.split(`${emptyRail} :deep(.app-state-block--empty) {`)[1]?.split('}')[0]
    expect(emptyLayout).toContain('display: grid;')
    expect(emptyLayout).toContain('grid-template-columns: 48px minmax(0, 1fr);')
    expect(emptyLayout).toContain('min-height: 64px;')
    expect(source).toMatch(/\.recent-section :deep\(\.app-state-block:not\(\.app-state-block--empty\)\)\s*\{[^}]*flex-wrap: wrap;[^}]*min-height: 76px;/)
    const illustration = source.split(`${emptyRail} :deep(.app-state-block--empty .app-state-block__illustration) {`)[1]?.split('}')[0]
    expect(illustration).toMatch(/width: 48px;[^}]*height: 48px;[^}]*object-fit: contain;/)
    expect(source).toContain(`${emptyRail} :deep(.app-state-block--empty .app-state-block__action),`)
    expect(source).toMatch(/\.recent-section :deep\(\.app-state-block__action\)\s*\{[^}]*min-height: 44px;/)
    const sharedState = readFileSync(resolve(process.cwd(), 'src/components/common/AppStateBlock.vue'), 'utf8')
    expect(sharedState).toMatch(/\.app-state-block__title\s*\{[^}]*overflow-wrap: anywhere;/)
    expect(sharedState).toMatch(/\.app-state-block__desc\s*\{[^}]*overflow-wrap: anywhere;/)
  })
})

describe('Home type menu layer', () => {
  it('raises the paint layer of the search surface only while the menu is open', async () => {
    stubHomeApi()
    const w = await mountHome(makeHomeRouter())
    const style = document.createElement('style')
    try {
      const surface = w.get('[data-testid="home-search-type-surface"]').element
      const recent = w.get('.recent-section').element
      expect(surface.nextElementSibling).toBe(recent)
      expect(surface.getAttribute('data-reading-surface')).toBe('module')
      expect(recent.getAttribute('data-reading-surface')).toBe('module')
      const scopeId = surface.getAttributeNames().find((name) => name.startsWith('data-v-')) ?? ''
      expect(scopeId).toMatch(/^data-v-/)
      const filename = resolve(process.cwd(), 'src/pages/HomeView.vue')
      const { descriptor } = parseVueSfc(readFileSync(filename, 'utf8'), { filename })
      const compiled = compileStyle({
        filename,
        source: descriptor.styles.find((candidate) => candidate.scoped)?.content ?? '',
        id: scopeId,
        scoped: true,
      })
      expect(compiled.errors).toEqual([])
      style.textContent = compiled.code
      document.head.append(style)

      const surfacePaint = () => {
        // Happy DOM caches ancestor :has() matches across descendant mutations.
        // Reapply the existing class value to invalidate that cache without changing the selector.
        surface.setAttribute('class', surface.getAttribute('class')!)
        return getComputedStyle(surface)
      }
      const trigger = w.get('[data-chip-id="overflow"]')
      expect(surfacePaint().zIndex).not.toBe('1')
      await trigger.trigger('click')
      expect(w.find('[data-testid="home-type-chips-overflow-menu"]').exists()).toBe(true)
      const openPaint = surfacePaint()
      expect(openPaint.position).toBe('relative')
      expect(openPaint.zIndex).toBe('1')
      expect(getComputedStyle(recent).zIndex).not.toBe('1')
      await trigger.trigger('keydown.esc')
      expect(w.find('[data-testid="home-type-chips-overflow-menu"]').exists()).toBe(false)
      expect(surfacePaint().zIndex).not.toBe('1')
    } finally {
      style.remove()
      w.unmount()
    }
  })
})
