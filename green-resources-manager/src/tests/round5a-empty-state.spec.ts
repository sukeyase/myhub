/**
 * Round 5A · B6 — 空状态语义接入与 Round 5A 收口测试
 *
 * 覆盖：
 * - A/B/D × 8 个 EmptyStateSemanticKey 解析矩阵命中冻结索引（themeAssetIndex）；
 * - 非法语义 / 缺失资产 / 任意 URL / 协议 / 路径穿越 → 不成为插画地址；
 * - AppStateBlock：illustrationSemantic + themeId 动态租约生命周期
 *   （初始隐式 / 初始显式 / 显式→undefined / undefined→显式、多消费者复用监听、卸载恰好释放一次）；
 * - BaseView：空库 → library、搜索无结果 → search；有效插画与既有 AppIcon 互斥（v-else）——
 *   插画有效只显示插画，resolveThemeEmptyState 返回 null 时回退既有 AppIcon，绝不同时渲染两个视觉元素；
 * - 源码契约：只经 resolveThemeEmptyState，不按语义字符串拼路径，不重复 acquire，
 *   不写模型 / 数据库 / SaveManager；
 * - useThemeAssets 保持真实（引用计数租约 + 响应式主题），useAppearance 用可控 fake；
 * - themeRuntime 用可切换 mock：默认委托真实 resolveThemeEmptyState（A/B/D × 8 矩阵仍测真实解析器），
 *   仅"缺失资产回退"用例切换为返回 null，afterEach 恢复默认委托状态；
 * - 不访问真实 SaveData / database.db；mock global fetch；无网络 / 时间 / 随机依赖；
 * - 全部异步断言 await；不允许 unhandled rejection / ECONNREFUSED / NetworkError。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { nextTick } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  BUILTIN_THEME_PACKS,
  EMPTY_STATE_KEYS,
  EMPTY_STATE_FILE_MAP,
  hasThemeAsset,
  type BuiltinThemePack,
} from '../utils/themeAssetIndex'
import { resolveThemeEmptyState } from '../utils/themeRuntime'
import { __resetThemeAssetsForTest } from '../composables/themeAssets/useThemeAssets'
import AppStateBlock from '../components/common/AppStateBlock.vue'
import BaseView from '../components/BaseView.vue'

// ===========================================================================
// 可切换 themeRuntime mock：默认委托真实 resolveThemeEmptyState
// （A/B/D × 8 语义矩阵仍测真实解析器）；仅"缺失资产回退"用例把组件调用的
// resolveThemeEmptyState 切换为返回 null，afterEach 恢复默认委托状态。
// ===========================================================================
const themeRuntimeMock = vi.hoisted(() => {
  const realResolve = {
    fn: null as ((pack: unknown, semantic: unknown) => string | null) | null,
  }
  const state = { forceNull: false }
  return {
    state,
    realResolve,
    resolveThemeEmptyState: vi.fn((pack: unknown, semantic: unknown): string | null => {
      if (state.forceNull) return null
      return realResolve.fn ? realResolve.fn(pack, semantic) : null
    }),
  }
})

vi.mock('../utils/themeRuntime', async () => {
  const actual = await vi.importActual<typeof import('../utils/themeRuntime')>('../utils/themeRuntime')
  themeRuntimeMock.realResolve.fn = actual.resolveThemeEmptyState
  return {
    ...actual,
    resolveThemeEmptyState: themeRuntimeMock.resolveThemeEmptyState,
  }
})

// ===========================================================================
// 可控 appearanceManager（唯一主题权威来源，被 useThemeAssets 共享）
// ===========================================================================
const fake = vi.hoisted(() => {
  const handlers = new Set<(detail: Record<string, unknown>) => void>()
  const unsubscribes: Array<ReturnType<typeof vi.fn>> = []
  const manager = {
    getAppearance: vi.fn((): { themeId?: unknown } | null => null),
    onAppearanceChanged: vi.fn(
      (cb: (detail: Record<string, unknown>) => void): (() => void) | undefined => {
        handlers.add(cb)
        const un = vi.fn(() => {
          handlers.delete(cb)
        })
        unsubscribes.push(un)
        return un
      },
    ),
    __resetForTest: vi.fn(),
  }
  const emit = (detail: Record<string, unknown>): void => {
    for (const cb of [...handlers]) cb(detail)
  }
  return { manager, handlers, unsubscribes, emit, state: { theme: 'a' } }
})

vi.mock('../composables/useAppearance', () => ({
  __esModule: true,
  default: fake.manager,
  useAppearance: () => fake.manager,
}))

// 彻底隔离持久化 / 提示 / 弹窗，防止任何真实 SaveData / IPC / 网络访问
vi.mock('../utils/SaveManager.ts', () => ({
  default: {
    loadSettings: vi.fn().mockResolvedValue({ screenshotLocation: 'default', screenshotsPath: '' }),
    saveSettings: vi.fn().mockResolvedValue(true),
    saveThumbnail: vi.fn().mockResolvedValue('/mock/saved.jpg'),
    deleteThumbnail: vi.fn().mockResolvedValue(true),
    dataDirectory: '/mock/data',
    thumbnailDirectories: { videos: '/mock/videos' },
  },
}))

vi.mock('../utils/NotificationService.ts', () => ({
  default: { native: vi.fn(), toast: vi.fn() },
}))

vi.mock('../utils/AlertService.ts', () => ({
  default: { warning: vi.fn(), error: vi.fn() },
}))

vi.mock('../utils/GameEngineDetector.ts', () => ({
  detectGameEngine: vi.fn().mockResolvedValue(null),
}))

// ===========================================================================
// 被修改的两个源文件（Round 5A B6）
// ===========================================================================
const B6_FILES = [
  'src/components/common/AppStateBlock.vue',
  'src/components/BaseView.vue',
]

const EVIL_INPUTS = [
  'https://evil.com/x.svg',
  'http://evil.com/x',
  'data:text/html,<script>evil</script>',
  'javascript:alert(1)',
  'file:///etc/passwd',
  '/etc/passwd',
  'C:\\Windows\\System32\\evil.svg',
  'themes/a/empty-states/../../secret.svg',
  '..%2F..%2Fetc%2Fpasswd',
  'themes/a/empty-states/empty-library.svg',
  'a/b/c.svg',
]

// ===========================================================================
// 生命周期收集 + 未处理 Promise 收集
// ===========================================================================
let wrappers: VueWrapper[] = []
const unhandledRejections: unknown[] = []

function track<T extends VueWrapper>(w: T): T {
  wrappers.push(w)
  return w
}

function mountBlock(props: Record<string, unknown>): VueWrapper {
  return track(mount(AppStateBlock, { props } as any))
}

// round2b 同款 stub：fun-empty-state 渲染 #icon 插槽
function mountBaseView(props: Record<string, unknown> = {}): VueWrapper {
  return track(
    mount(BaseView, {
      props: {
        items: [],
        filteredItems: [],
        folders: [],
        hasVisibleContent: false,
        emptyStateConfig: {
          emptyIcon: '', emptyTitle: '还没有内容', emptyDescription: '点击添加按钮开始',
          emptyButtonText: '', emptyButtonAction: null,
          noResultsIcon: 'search', noResultsTitle: '没有找到匹配的内容',
          noResultsDescription: '尝试使用不同的搜索词',
          noPageDataIcon: 'file', noPageDataTitle: '当前页没有内容', noPageDataDescription: '',
        },
        toolbarConfig: { addButtonText: '添加', addFolderButtonText: '添加文件夹', searchPlaceholder: '搜索...' },
        contextMenuItems: [],
        paginationConfig: { currentPage: 1, totalPages: 0, pageSize: 20, totalItems: 0, itemType: '项目' },
        ...props,
      },
      global: {
        stubs: {
          // 渲染 #icon 插槽 + 语义化 title/description/button（对齐真实 FunEmptyState：h3/p/button）。
          // 互斥契约由组件自身保证：#icon 插槽内有效插画与 AppIcon 只渲染其一，绝不同时出现。
          'fun-empty-state': {
            template:
              '<div class="stub-empty"><slot name="icon" /><h3>{{ title }}</h3><p>{{ description }}</p><button v-if="showButton" type="button">{{ buttonText }}</button></div>',
            props: ['icon', 'title', 'description', 'showButton', 'buttonText'],
          },
          'fun-context-menu': { template: '<div />' },
          'fun-grid': { template: '<div><slot /></div>' },
          'fun-pagination': { template: '<div />' },
          GameToolbar: { template: '<div />' },
        },
      },
    }),
  )
}

function resetAppearanceMock(): void {
  fake.handlers.clear()
  fake.unsubscribes.length = 0
  fake.manager.getAppearance.mockReset()
  fake.manager.getAppearance.mockImplementation(() => ({ themeId: fake.state.theme }))
  fake.manager.onAppearanceChanged.mockReset()
  fake.manager.onAppearanceChanged.mockImplementation(
    (cb: (detail: Record<string, unknown>) => void): (() => void) | undefined => {
      fake.handlers.add(cb)
      const un = vi.fn(() => {
        fake.handlers.delete(cb)
      })
      fake.unsubscribes.push(un)
      return un
    },
  )
}

beforeEach(() => {
  fake.state.theme = 'a'
  resetAppearanceMock()
  __resetThemeAssetsForTest()
  themeRuntimeMock.state.forceNull = false // 默认委托真实 resolveThemeEmptyState
  wrappers = []
  document.body.innerHTML = ''
  // 彻底隔离测试网络：mock fetch，避免任何 localhost / HTTP / 真实网络请求
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, headers: { get: () => '0' } })))
})

afterEach(async () => {
  await flushPromises()
  for (const w of wrappers) {
    try {
      w.unmount()
    } catch {
      /* 已卸载 */
    }
  }
  wrappers = []
  __resetThemeAssetsForTest()
  themeRuntimeMock.state.forceNull = false // 恢复默认委托，不污染其他测试
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
  // 不允许未处理 Promise 逃逸（覆盖 ECONNREFUSED / NetworkError 类问题）
  expect(unhandledRejections, '出现未处理 Promise / 网络异常').toEqual([])
  unhandledRejections.length = 0
})

process.on('unhandledRejection', (err: unknown) => {
  unhandledRejections.push(err)
})

// ===========================================================================
// 1–5 解析矩阵与安全模型
// ===========================================================================
describe('B6 空状态解析矩阵（A/B/D × 8 语义）', () => {
  it('1. A/B/D × 全部 8 个 EmptyStateSemanticKey 命中冻结资产索引', () => {
    for (const pack of BUILTIN_THEME_PACKS) {
      for (const semantic of EMPTY_STATE_KEYS) {
        const path = resolveThemeEmptyState(pack, semantic)
        expect(path, `${pack}/${semantic} 应解析到受信路径`).not.toBeNull()
        expect(hasThemeAsset(path as string), `${pack}/${semantic} → ${path} 不在冻结索引`).toBe(true)
        expect(path, `${pack}/${semantic} 路径格式非法`).toMatch(
          new RegExp(`^themes/${pack}/empty-states/[a-z-]+\\.svg$`),
        )
      }
    }
  })

  it('2. 解析路径与冻结 3×8 表逐格一致（不按语义拼接文件名）', () => {
    for (const pack of BUILTIN_THEME_PACKS) {
      for (const semantic of EMPTY_STATE_KEYS) {
        const file = EMPTY_STATE_FILE_MAP[pack][semantic]
        expect(resolveThemeEmptyState(pack, semantic)).toBe(`themes/${pack}/empty-states/${file}.svg`)
      }
    }
  })

  it('3. 组件源文件只经 resolveThemeEmptyState，不按语义字符串拼接资产路径', () => {
    for (const file of B6_FILES) {
      const src = readFileSync(resolve(process.cwd(), file), 'utf8')
      expect(src, `${file} 未使用 resolveThemeEmptyState`).toContain('resolveThemeEmptyState')
      expect(src, `${file} 出现 empty-states/ 字符串拼接`).not.toMatch(/empty-states\/\$\{/)
      expect(src, `${file} 出现目录拼接路径`).not.toMatch(/empty-states\/['"]\s*\+/)
    }
  })

  it('4. 非法 / 缺失语义键 → null（白名单拒绝）', () => {
    const badKeys: unknown[] = [
      '', 'bogus', 'not-a-key', 'libraryx', 'search ', '  search', 'library library',
      'empty-library.svg', 'themes/a/empty-states/empty-library.svg', 42, null, undefined,
    ]
    for (const pack of BUILTIN_THEME_PACKS) {
      for (const key of badKeys) {
        expect(resolveThemeEmptyState(pack, key), `${pack}/${String(key)} 应返回 null`).toBeNull()
      }
    }
  })

  it('5. 任意 URL / 绝对路径 / 协议 / 路径穿越 → null（解析器层）', () => {
    for (const pack of BUILTIN_THEME_PACKS) {
      for (const input of EVIL_INPUTS) {
        expect(resolveThemeEmptyState(pack, input), `${pack}/${input} 应为 null`).toBeNull()
      }
    }
  })

  it('5b. AppStateBlock 不接受任意 URL / 路径作为插画地址（仅隐藏插画，AppIcon 保留）', () => {
    for (const input of EVIL_INPUTS) {
      const w = mountBlock({ state: 'error', title: '出错', illustrationSemantic: input })
      expect(w.find('img.app-state-block__illustration').exists(), `${input} 不应渲染插画`).toBe(false)
      expect((w.vm as any).illustration).toBeNull()
      expect(w.find('svg.app-icon').exists()).toBe(true) // 回退既有 AppIcon
      expect(w.text()).toContain('出错')
      w.unmount()
    }
  })
})

// ===========================================================================
// 6–12 AppStateBlock 主题动态租约生命周期
// ===========================================================================
describe('B6 AppStateBlock — 隐式/显式主题与租约生命周期', () => {
  it('6. 隐式主题 A→B→D 实时切换插画，文案保留', async () => {
    const w = mountBlock({ state: 'empty', illustrationSemantic: 'library', title: '空库' })
    const img = () => w.find('img.app-state-block__illustration')
    expect(img().exists()).toBe(true)
    expect(img().attributes('src')).toBe('themes/a/empty-states/empty-library.svg')
    fake.emit({ themeId: 'b' })
    await nextTick()
    expect(img().attributes('src')).toBe('themes/b/empty-states/empty-library.svg')
    fake.emit({ themeId: 'd' })
    await nextTick()
    expect(img().attributes('src')).toBe('themes/d/empty-states/empty-library.svg')
    expect(w.text()).toContain('空库') // 文本不被插画覆盖
    w.unmount()
  })

  it('7. 初始显式 themeId 不跟随全局主题、不 acquire', async () => {
    const w = mountBlock({ state: 'empty', illustrationSemantic: 'search', themeId: 'd', title: '无结果' })
    const img = () => w.find('img.app-state-block__illustration')
    expect(fake.handlers.size).toBe(0) // 显式模式无隐式租约
    expect(img().attributes('src')).toBe('themes/d/empty-states/no-results.svg')
    fake.emit({ themeId: 'b' })
    await nextTick()
    expect(img().attributes('src')).toBe('themes/d/empty-states/no-results.svg') // 仍跟随显式 d
    expect(fake.handlers.size).toBe(0)
    w.unmount()
  })

  it('8. 显式 themeId 动态切换（不依赖全局主题）', async () => {
    const w = mountBlock({ state: 'empty', illustrationSemantic: 'search', themeId: 'a' })
    expect(w.find('img.app-state-block__illustration').attributes('src')).toBe('themes/a/empty-states/empty-search.svg')
    await w.setProps({ themeId: 'b' })
    await nextTick()
    expect(w.find('img.app-state-block__illustration').attributes('src')).toBe('themes/b/empty-states/empty-search.svg')
    await w.setProps({ themeId: 'd' })
    await nextTick()
    expect(w.find('img.app-state-block__illustration').attributes('src')).toBe('themes/d/empty-states/no-results.svg')
    w.unmount()
  })

  it('9. 显式 → undefined 后重新跟随全局主题并取得 lease', async () => {
    const w = mountBlock({ state: 'empty', illustrationSemantic: 'library', themeId: 'd' })
    expect(fake.handlers.size).toBe(0)
    expect(w.find('img.app-state-block__illustration').attributes('src')).toBe('themes/d/empty-states/empty-library.svg')

    await w.setProps({ themeId: undefined })
    await nextTick()
    expect(fake.handlers.size).toBe(1) // 隐式模式重新 acquire
    expect(w.find('img.app-state-block__illustration').attributes('src')).toBe('themes/a/empty-states/empty-library.svg')
    fake.emit({ themeId: 'b' })
    await nextTick()
    expect(w.find('img.app-state-block__illustration').attributes('src')).toBe('themes/b/empty-states/empty-library.svg')
    w.unmount()
    expect(fake.handlers.size).toBe(0)
  })

  it('9b. 显式 → 空串（等同 undefined）也视为隐式', async () => {
    const w = mountBlock({ state: 'empty', illustrationSemantic: 'search', themeId: 'b' })
    expect(fake.handlers.size).toBe(0)
    await w.setProps({ themeId: '' })
    await nextTick()
    expect(fake.handlers.size).toBe(1)
    expect(w.find('img.app-state-block__illustration').attributes('src')).toBe('themes/a/empty-states/empty-search.svg')
    w.unmount()
    expect(fake.handlers.size).toBe(0)
  })

  it('10. undefined → 显式后释放隐式 lease，不再跟随全局主题', async () => {
    const w = mountBlock({ state: 'empty', illustrationSemantic: 'search' }) // 隐式
    expect(fake.handlers.size).toBe(1)
    await w.setProps({ themeId: 'd' })
    await nextTick()
    expect(fake.handlers.size).toBe(0) // 释放隐式租约
    expect(w.find('img.app-state-block__illustration').attributes('src')).toBe('themes/d/empty-states/no-results.svg')
    fake.emit({ themeId: 'b' })
    await nextTick()
    expect(w.find('img.app-state-block__illustration').attributes('src')).toBe('themes/d/empty-states/no-results.svg')
    w.unmount()
    expect(fake.handlers.size).toBe(0)
  })

  it('10b. 重复 隐式→显式→隐式→显式 切换不泄漏监听', async () => {
    const w = mountBlock({ state: 'empty', illustrationSemantic: 'library' })
    expect(fake.handlers.size).toBe(1)
    await w.setProps({ themeId: 'd' })
    expect(fake.handlers.size).toBe(0)
    await w.setProps({ themeId: '' })
    expect(fake.handlers.size).toBe(1)
    await w.setProps({ themeId: 'b' })
    expect(fake.handlers.size).toBe(0)
    w.unmount()
    expect(fake.handlers.size).toBe(0)
    // 两次独立注册生命周期，各自恰好释放一次
    expect(fake.unsubscribes).toHaveLength(2)
    expect(fake.unsubscribes[0]).toHaveBeenCalledTimes(1)
    expect(fake.unsubscribes[1]).toHaveBeenCalledTimes(1)
  })

  it('11. 隐式模式卸载时 disposer 恰好执行一次', () => {
    const w = mountBlock({ state: 'empty', illustrationSemantic: 'library' })
    expect(fake.handlers.size).toBe(1)
    expect(fake.unsubscribes).toHaveLength(1)
    w.unmount()
    expect(fake.unsubscribes[0]).toHaveBeenCalledTimes(1)
    expect(fake.handlers.size).toBe(0)
  })

  it('11b. 显式模式卸载不产生监听器 / 不调用 unsubscribe', () => {
    const w = mountBlock({ state: 'empty', illustrationSemantic: 'library', themeId: 'd' })
    expect(fake.handlers.size).toBe(0)
    expect(fake.unsubscribes).toHaveLength(0)
    w.unmount()
    expect(fake.handlers.size).toBe(0)
    expect(fake.unsubscribes).toHaveLength(0)
  })

  it('12. 多消费者复用既有主题监听生命周期，不泄漏', async () => {
    const w1 = mountBlock({ state: 'empty', illustrationSemantic: 'library' })
    const w2 = mountBlock({ state: 'empty', illustrationSemantic: 'search' })
    expect(fake.manager.onAppearanceChanged).toHaveBeenCalledTimes(1) // N 消费者 → 1 监听
    expect(fake.handlers.size).toBe(1)
    expect(fake.unsubscribes).toHaveLength(1)

    w1.unmount()
    expect(fake.handlers.size).toBe(1) // w2 仍持有租约
    fake.emit({ themeId: 'd' })
    await nextTick()
    expect(w2.find('img.app-state-block__illustration').attributes('src')).toBe('themes/d/empty-states/no-results.svg')

    w2.unmount()
    expect(fake.handlers.size).toBe(0)
    expect(fake.unsubscribes[0]).toHaveBeenCalledTimes(1)
  })
})

// ===========================================================================
// 13–14 可访问性 / 内容保留
// ===========================================================================
describe('B6 AppStateBlock — 可访问性与内容保留', () => {
  it('13. 非法 / 缺失插画仍保留 title、description、actionLabel、按钮、role', () => {
    const w = mountBlock({
      state: 'error',
      title: '出错',
      description: '请稍后重试',
      actionLabel: '重试',
      illustrationSemantic: 'not-a-key',
    })
    const root = w.get('.app-state-block')
    expect(root.attributes('role')).toBe('alert')
    expect(w.text()).toContain('出错')
    expect(w.text()).toContain('请稍后重试')
    const btn = w.find('button.app-state-block__action')
    expect(btn.exists()).toBe(true)
    expect(btn.text()).toBe('重试')
    expect(w.find('img.app-state-block__illustration').exists()).toBe(false)
    expect(w.find('svg.app-icon').exists()).toBe(true)
    w.unmount()
  })

  it('13b. 未提供 illustrationSemantic 时仅显示 AppIcon，文案完整', () => {
    const w = mountBlock({ state: 'empty', title: '空库', description: '添加内容后显示在这里' })
    expect(w.find('img.app-state-block__illustration').exists()).toBe(false)
    expect(w.find('svg.app-icon').attributes('data-icon-key')).toBe('folder-open')
    expect(w.text()).toContain('空库')
    expect(w.text()).toContain('添加内容后显示在这里')
    w.unmount()
  })

  it('14. 插画为装饰性：aria-hidden + alt 为空，不产生朗读内容', () => {
    const w = mountBlock({ state: 'empty', illustrationSemantic: 'favorites' })
    const img = w.find('img.app-state-block__illustration')
    expect(img.exists()).toBe(true)
    expect(img.attributes('aria-hidden')).toBe('true')
    expect(img.attributes('alt')).toBe('')
    w.unmount()
  })

  it('14b. 显式 themeId 归一化：大写 D → d；非法 → 回退 a（不产生任意路径）', async () => {
    const w = mountBlock({ state: 'empty', illustrationSemantic: 'search', themeId: 'D' })
    expect(w.find('img.app-state-block__illustration').attributes('src')).toBe('themes/d/empty-states/no-results.svg')
    await w.setProps({ themeId: 'evil' })
    await nextTick()
    expect(w.find('img.app-state-block__illustration').attributes('src')).toBe('themes/a/empty-states/empty-search.svg')
    w.unmount()
  })
})

// ===========================================================================
// 15–17 BaseView 空态插画接入（插画与 AppIcon 互斥，v-else 契约）
// ===========================================================================
describe('B6 BaseView — 空库 / 搜索无结果 / 插画与 AppIcon 互斥', () => {
  it('15. 空库空态使用 library 插画：插画存在、AppIcon 不渲染、文案与按钮保留', async () => {
    const w = mountBaseView({
      items: [],
      filteredItems: [],
      emptyStateConfig: {
        emptyIcon: 'icon:folder', emptyTitle: '还没有内容', emptyDescription: '点击添加按钮开始',
        emptyButtonText: '去添加', emptyButtonAction: 'add',
        noResultsIcon: 'search', noResultsTitle: '没有找到匹配的内容',
        noResultsDescription: '尝试使用不同的搜索词',
        noPageDataIcon: 'file', noPageDataTitle: '当前页没有内容', noPageDataDescription: '',
      },
    })
    await flushPromises()
    const img = w.find('img.base-view-empty-state-illustration')
    expect(img.exists()).toBe(true)
    expect(img.attributes('src')).toBe('themes/a/empty-states/empty-library.svg')
    expect(hasThemeAsset(img.attributes('src')!)).toBe(true)
    expect(img.attributes('aria-hidden')).toBe('true')
    expect(img.attributes('alt')).toBe('')
    // 互斥契约：有效插画时同一 #icon 插槽内不渲染 AppIcon
    expect(w.find('.stub-empty svg.app-icon').exists()).toBe(false)
    // 标题 / 描述 / 操作按钮仍然存在
    expect(w.text()).toContain('还没有内容')
    expect(w.text()).toContain('点击添加按钮开始')
    const btn = w.find('.stub-empty button')
    expect(btn.exists()).toBe(true)
    expect(btn.text()).toBe('去添加')
    w.unmount()
  })

  it('16. 搜索无结果空态使用 search 插画：插画存在、AppIcon 不渲染、文案保留', async () => {
    const w = mountBaseView({ items: [{ id: '1', name: 'x' }], filteredItems: [] })
    await flushPromises()
    const img = w.find('img.base-view-empty-state-illustration')
    expect(img.exists()).toBe(true)
    expect(img.attributes('src')).toBe('themes/a/empty-states/empty-search.svg')
    expect(hasThemeAsset(img.attributes('src')!)).toBe(true)
    expect(img.attributes('aria-hidden')).toBe('true')
    expect(img.attributes('alt')).toBe('')
    // 互斥契约：同一 #icon 插槽内无 AppIcon
    expect(w.find('.stub-empty svg.app-icon').exists()).toBe(false)
    expect(w.text()).toContain('没有找到匹配的内容')
    w.unmount()
  })

  it('17. resolveThemeEmptyState 返回 null（真实缺失）时回退既有 AppIcon，与插画互斥', async () => {
    // 真实制造缺失：把组件调用的 resolveThemeEmptyState 切换为返回 null
    themeRuntimeMock.state.forceNull = true
    const callsBefore = themeRuntimeMock.resolveThemeEmptyState.mock.calls.length
    const w = mountBaseView({
      items: [],
      filteredItems: [],
      emptyStateConfig: {
        emptyIcon: 'icon:folder', emptyTitle: '还没有内容', emptyDescription: '点击添加按钮开始',
        emptyButtonText: '去添加', emptyButtonAction: 'add',
        noResultsIcon: 'search', noResultsTitle: '没有找到匹配的内容',
        noResultsDescription: '尝试使用不同的搜索词',
        noPageDataIcon: 'file', noPageDataTitle: '当前页没有内容', noPageDataDescription: '',
      },
    })
    await flushPromises()
    // 组件空态路径确实调用了解析器（结果 null → 不渲染插画）
    expect(themeRuntimeMock.resolveThemeEmptyState.mock.calls.length).toBeGreaterThan(callsBefore)
    expect(w.find('img.base-view-empty-state-illustration').exists()).toBe(false)
    // 同一 #icon 插槽内回退既有 AppIcon（装饰性 aria-hidden、无 role、渲染规范键）
    const svg = w.find('.stub-empty svg.app-icon')
    expect(svg.exists()).toBe(true)
    expect(svg.attributes('aria-hidden')).toBe('true')
    expect(svg.attributes('role')).toBeUndefined()
    expect(svg.attributes('data-icon-key')).toBe('folder')
    // 标题 / 描述 / 操作按钮保留
    expect(w.text()).toContain('还没有内容')
    expect(w.text()).toContain('点击添加按钮开始')
    const btn = w.find('.stub-empty button')
    expect(btn.exists()).toBe(true)
    expect(btn.text()).toBe('去添加')
    // 不产生任意 URL / 主题资产地址
    expect(w.html()).not.toContain('themes/')
    w.unmount()
    themeRuntimeMock.state.forceNull = false // 恢复默认委托
  })

  it('17b. 搜索无结果插画有效时同样互斥：仅插画、无 AppIcon，文案保留', async () => {
    const w = mountBaseView({ items: [{ id: '1', name: 'x' }], filteredItems: [] })
    await flushPromises()
    expect(w.find('img.base-view-empty-state-illustration').exists()).toBe(true)
    expect(w.find('.stub-empty svg.app-icon').exists()).toBe(false)
    expect(w.text()).toContain('没有找到匹配的内容')
    w.unmount()
  })

  it('17c. BaseView 插画随隐式主题 A→B→D 实时切换且始终命中冻结资产', async () => {
    const w = mountBaseView({ items: [], filteredItems: [] })
    await flushPromises()
    const img = () => w.find('img.base-view-empty-state-illustration')
    const frozen = (src: string): void => {
      expect(hasThemeAsset(src), `${src} 不在冻结索引`).toBe(true)
      expect(src).toMatch(/^themes\/(a|b|d)\/empty-states\/[a-z-]+\.svg$/)
    }
    expect(img().attributes('src')).toBe('themes/a/empty-states/empty-library.svg')
    frozen(img().attributes('src')!)
    fake.emit({ themeId: 'b' })
    await nextTick()
    expect(img().attributes('src')).toBe('themes/b/empty-states/empty-library.svg')
    frozen(img().attributes('src')!)
    fake.emit({ themeId: 'd' })
    await nextTick()
    expect(img().attributes('src')).toBe('themes/d/empty-states/empty-library.svg')
    frozen(img().attributes('src')!)
    w.unmount()
  })

  it('17d. BaseView acquire 一次租约，卸载释放一次', async () => {
    const w = mountBaseView({ items: [], filteredItems: [] })
    await flushPromises()
    expect(fake.handlers.size).toBe(1)
    expect(fake.unsubscribes).toHaveLength(1)
    w.unmount()
    expect(fake.unsubscribes[0]).toHaveBeenCalledTimes(1)
    expect(fake.handlers.size).toBe(0)
  })

  it('17e. BaseView 有可见内容时不显示空状态插画（也无回退 AppIcon）', async () => {
    const w = mountBaseView({ items: [{ id: '1', name: 'x' }], filteredItems: [{ id: '1', name: 'x' }] })
    await flushPromises()
    expect(w.find('img.base-view-empty-state-illustration').exists()).toBe(false)
    expect(w.find('.stub-empty').exists()).toBe(false)
    expect(w.find('svg.app-icon').exists()).toBe(false)
    w.unmount()
  })
})

// ===========================================================================
// 18–20 源码契约 / 网络隔离 / 无未处理 Promise
// ===========================================================================
describe('B6 收口 — 源码契约、网络隔离与 Promise 卫生', () => {
  it('18. 修改文件不触碰资源模型 / 数据库 / SaveManager', () => {
    for (const file of B6_FILES) {
      const src = readFileSync(resolve(process.cwd(), file), 'utf8')
      expect(src, `${file} 不应引用 SaveManager`).not.toMatch(/SaveManager|saveSettings|loadSettings|saveThumbnail/)
      expect(src, `${file} 不应访问数据库`).not.toMatch(/database|\.db\b|INSERT|UPDATE|DELETE FROM/)
    }
  })

  it('18b. AppStateBlock / BaseView 各恰好一个 acquire 调用点（import + 一处运行时调用）', () => {
    for (const file of B6_FILES) {
      const src = readFileSync(resolve(process.cwd(), file), 'utf8')
      const occurrences = src.match(/acquireThemeAssets/g)
      expect(occurrences, `${file} acquire 调用点数量异常`).not.toBeNull()
      expect(occurrences!.length, `${file} acquire 调用点数量异常`).toBe(2)
    }
  })

  it('18c. computed / render getter 内不重复 acquire（只读主题）', () => {
    // AppStateBlock：resolvedPack / illustration 两个 computed 块内不得出现 acquire
    const asb = readFileSync(resolve(process.cwd(), 'src/components/common/AppStateBlock.vue'), 'utf8')
    const asbComputeds = asb.slice(asb.indexOf('const resolvedPack'), asb.indexOf('onScopeDispose'))
    expect(asbComputeds).not.toContain('acquireThemeAssets')

    // BaseView：emptyStateIllustration computed 块内不得出现 acquire
    const bv = readFileSync(resolve(process.cwd(), 'src/components/BaseView.vue'), 'utf8')
    const start = bv.indexOf('emptyStateIllustration()')
    const bvComputed = bv.slice(start, bv.indexOf('data()', start))
    expect(bvComputed).not.toContain('acquireThemeAssets')
  })

  it('18d. watch 回调内不调用带 onScopeDispose 的 useThemePack；插画样式无持续动画（reduced-motion 安全）', () => {
    // AppStateBlock / BaseView 的 import 语句不得引用 useThemePack（分别用 getThemePackRef/acquireThemeAssets/getThemePack）
    for (const file of B6_FILES) {
      const src = readFileSync(resolve(process.cwd(), file), 'utf8')
      const importLines = src
        .split('\n')
        .filter((l) => l.trim().startsWith('import '))
        .join('\n')
      expect(importLines, `${file} 不应 import useThemePack`).not.toContain('useThemePack')
    }
    const asb = readFileSync(resolve(process.cwd(), 'src/components/common/AppStateBlock.vue'), 'utf8')
    const asbStyle = asb.slice(asb.indexOf('.app-state-block__illustration'), asb.indexOf('.app-state-block--error'))
    expect(asbStyle).not.toMatch(/animation/)

    const bv = readFileSync(resolve(process.cwd(), 'src/components/BaseView.vue'), 'utf8')
    const bvStyle = bv.slice(bv.indexOf('.base-view-empty-state-illustration'))
    expect(bvStyle).not.toMatch(/animation/)
  })

  it('19. fetch 必须 mock，全程不访问 localhost / 外网', async () => {
    expect(vi.isMockFunction(fetch)).toBe(true)
    const w = mountBlock({ state: 'empty', illustrationSemantic: 'library', themeId: 'a' })
    await flushPromises()
    expect(fetch).not.toHaveBeenCalled()
    w.unmount()
    expect(vi.isMockFunction(fetch)).toBe(true)
  })

  it('20. 无未处理 Promise / ECONNREFUSED / NetworkError', async () => {
    await flushPromises()
    expect(unhandledRejections).toEqual([])
    // 完整 mount + 主题切换 + unmount 周期不产生任何网络 / Promise 逃逸
    const w = mountBaseView({ items: [], filteredItems: [] })
    fake.emit({ themeId: 'b' })
    fake.emit({ themeId: 'd' })
    await flushPromises()
    w.unmount()
    await flushPromises()
    expect(unhandledRejections).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })
})
