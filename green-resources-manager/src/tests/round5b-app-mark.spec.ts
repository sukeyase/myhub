/**
 * Round 5B — App mark 接线与回退链测试
 *
 * 覆盖：
 * - A/B/D 各自 App mark 命中冻结索引（resolveThemeAppMark 纯函数 + hasThemeAsset）。
 * - A→B→D 实时切换：useThemeAppMark（真实 composable + 可控 appearanceManager）。
 * - 非法路径被拒绝：themeAssetToUrl 拒绝绝对路径 / 协议 / data / file / 穿越。
 * - 加载失败回退既有产品标识：App.vue logoIcon 回退链源码契约（themeAppMarkUrl || butter-icon）。
 * - 应用名称仍显示（h1 保留，不随 mark 失败隐藏）。
 * - 不产生真实网络访问（mark 为本地相对路径；fetch mock）。
 * - 租约释放无泄漏（effectScope stop → unsubscribe 恰好一次）。
 * - App.vue 顶层不 acquire 主题租约（themePackForAppearance + 纯解析器驱动）。
 * - sponsor/workshop/scraper 导航仍隐藏（App.vue hiddenNavViewIds 契约）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { effectScope } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { hasThemeAsset } from '../utils/themeAssetIndex'
import { resolveThemeAppMark, themeAssetToUrl } from '../utils/themeRuntime'
import { useThemeAppMark, __resetThemeAssetsForTest } from '../composables/themeAssets/useThemeAssets'

// ===========================================================================
// 可控 appearanceManager（useThemeAssets 唯一主题权威来源）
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
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, headers: { get: () => '0' } })))
})

afterEach(() => {
  __resetThemeAssetsForTest()
  vi.unstubAllGlobals()
})

// ===========================================================================
// 1. A/B/D App mark 命中冻结索引
// ===========================================================================
describe('Round 5B — App mark 冻结索引解析', () => {
  it('1. A/B/D 各自 App mark 命中冻结索引且为受信资产路径', () => {
    const expected: Record<string, string> = {
      a: 'themes/a/brand/app-mark.svg',
      b: 'themes/b/app-mark.svg',
      d: 'themes/d/logo/app-mark.svg',
    }
    for (const pack of ['a', 'b', 'd'] as const) {
      const path = resolveThemeAppMark(pack)
      expect(path, `包 ${pack} App mark 应为 ${expected[pack]}`).toBe(expected[pack])
      expect(hasThemeAsset(path!)).toBe(true)
      // 相对、无前导斜杠、无协议、无穿越
      expect(path).toMatch(/^themes\/[abd]\//)
      expect(path).not.toMatch(/^(?:\/|https?:|data:|file:|javascript:|\.\.)/)
    }
  })

  it('2. 非法 / 未知主题回退 a 包（themePackForAppearance 归一化）', () => {
    expect(resolveThemeAppMark('B')).toBe('themes/b/app-mark.svg')
    expect(resolveThemeAppMark('auto')).toBe('themes/a/brand/app-mark.svg')
    expect(resolveThemeAppMark(null)).toBe('themes/a/brand/app-mark.svg')
    expect(resolveThemeAppMark(undefined)).toBe('themes/a/brand/app-mark.svg')
    expect(resolveThemeAppMark('custom')).toBe('themes/a/brand/app-mark.svg')
  })
})

// ===========================================================================
// 2. themeAssetToUrl 安全（唯一 URL 转换边界）
// ===========================================================================
describe('Round 5B — themeAssetToUrl 拒绝非法路径', () => {
  it('3. 合法受信路径转同源 URL；非索引 / 非法路径一律 null', () => {
    // 合法：索引内相对路径 → 同源 URL（jsdom 下有 document，转绝对同源 URL）
    const url = themeAssetToUrl('themes/a/brand/app-mark.svg')
    expect(url).toBeTruthy()
    expect(url!.endsWith('/themes/a/brand/app-mark.svg')).toBe(true)
    expect(url).not.toMatch(/^data:|^file:|^javascript:/)
    expect(url).toMatch(/^https?:/)
    // 非法：绝对路径 / 协议 / data / file / javascript / 穿越 / 空值
    const bad: unknown[] = [
      '/etc/passwd',
      'C:\\Windows\\system32',
      'https://evil.example/x.png',
      'http://127.0.0.1:8080/api/x',
      'data:image/png;base64,AAAA',
      'file:///etc/passwd',
      'javascript:alert(1)',
      '../themes/a/brand/app-mark.svg',
      '../../secret',
      'themes/a/brand/../../secret.svg',
      '',
      null,
      undefined,
      42,
      {},
    ]
    for (const b of bad) {
      expect(themeAssetToUrl(b), `应拒绝: ${String(b)}`).toBeNull()
    }
  })

  it('4. App mark 解析不产生真实网络访问（相对同源路径，fetch 被 mock）', () => {
    // 解析器纯函数：返回相对路径，不读 DOM / 不 fetch
    const path = resolveThemeAppMark('d')
    expect(path).toBe('themes/d/logo/app-mark.svg')
    expect(fetch).not.toHaveBeenCalled()
  })
})

// ===========================================================================
// 3. useThemeAppMark A→B→D 实时切换 + 租约生命周期
// ===========================================================================
describe('Round 5B — useThemeAppMark 响应式切换与租约', () => {
  it('5. A→B→D 实时切换且始终命中冻结资产', () => {
    const scope = effectScope()
    const mark = scope.run(() => useThemeAppMark())!
    expect(mark.value).toBe('themes/a/brand/app-mark.svg')
    fake.emit({ themeId: 'b' })
    expect(mark.value).toBe('themes/b/app-mark.svg')
    fake.emit({ themeId: 'd' })
    expect(mark.value).toBe('themes/d/logo/app-mark.svg')
    expect(hasThemeAsset(mark.value!)).toBe(true)
    scope.stop()
  })

  it('6. 租约释放无泄漏：scope stop 后 unsubscribe 恰好一次', () => {
    const scope = effectScope()
    scope.run(() => useThemeAppMark())
    expect(fake.handlers.size).toBe(1)
    expect(fake.unsubscribes).toHaveLength(1)
    scope.stop()
    expect(fake.unsubscribes[0]).toHaveBeenCalledTimes(1)
    expect(fake.handlers.size).toBe(0)
  })
})

// ===========================================================================
// 4. App.vue App mark 接线源码契约
// ===========================================================================
describe('Round 5B — App.vue App mark 回退链契约', () => {
  const APP_SRC = () => readFileSync(resolve(process.cwd(), 'src/App.vue'), 'utf8')
  // Round 23A-16：品牌 <img>/标题/副标题迁入 AppBrandMark；所有权断言转移到新真实所有者
  const BRAND_SRC = () => readFileSync(resolve(process.cwd(), 'src/components/app-shell/AppBrandMark.vue'), 'utf8')

  it('7. logoIcon 优先主题 App mark，失败回退既有产品标识', () => {
    const src = APP_SRC()
    // 复用现有主题资产解析链（纯函数）
    expect(src).toContain("import { themePackForAppearance, resolveThemeAppMark, themeAssetToUrl } from './utils/themeRuntime'")
    // 回退链：点击态 hide-icon；否则 themeAppMarkUrl || './butter-icon.png'
    expect(src).toMatch(/if \(this\.isLogoClicked\) return '\.\/hide-icon\.png'/)
    expect(src).toMatch(/return this\.themeAppMarkUrl \|\| '\.\/butter-icon\.png'/)
    // 加载失败标记 → 回退既有产品标识（不隐藏应用名称/导航）
    expect(src).toContain('onLogoError')
    expect(src).toContain('themeAppMarkFailed = true')
    // <img> 绑定 @error
    // Round 23A-16：<img> 迁入 AppBrandMark；App.vue 保留 @logo-error 转发
    expect(src).toMatch(/<AppSidebar[\s\S]*?@logo-error="onLogoError"/)
    const brand = BRAND_SRC()
    expect(brand).toMatch(/class="sidebar-logo"[\s\S]*?@click="\$emit\('logo-click'\)"[\s\S]*?@error="\$emit\('logo-error'\)"/)
  })

  it('8. 应用名称仍显示：mark 失败不隐藏标题/副标题', () => {
    const src = APP_SRC()
    // Round 23A-16：标题/副标题标签迁入 AppBrandMark，App.vue 只绑定 prop 输入
    expect(src).toContain(":app-title=\"customAppTitle || $t('app.appTitle')\"")
    expect(src).toContain(":app-subtitle=\"customAppSubtitle || $t('app.appSubtitle')\"")
    const brand = BRAND_SRC()
    expect(brand).toMatch(/<h1>\{\{ appTitle \}\}<\/h1>/)
    expect(brand).toMatch(/<p>\{\{ appSubtitle \}\}<\/p>/)
  })

  it('9. 禁止直接拼接 themes/${theme} 路径；只用纯解析器', () => {
    const src = APP_SRC()
    // App mark 相关只经 resolveThemeAppMark + themeAssetToUrl，禁止模板字符串拼 themes/
    expect(src).not.toMatch(/themes\/\$\{/)
    expect(src).not.toContain("'./themes/")
  })

  it('10. App.vue 顶层不 acquire 主题租约（纯解析 + appearance-changed 驱动）', () => {
    const src = APP_SRC()
    expect(src).not.toContain('acquireThemeAssets')
    expect(src).not.toContain('useThemePack')
    // 主题由 appearance-changed 事件驱动 this.theme
    expect(src).toContain("this.themeAppMarkFailed = false")
    expect(src).toContain('if (typeof themeId === \'string\')')
  })

  it('11. sponsor/workshop/scraper 已整体移除（hiddenNavViewIds 为空）', () => {
    const src = APP_SRC()
    expect(src).toMatch(/hiddenNavViewIds\(\)\s*\{\s*return \[\]\s*\}/)
    expect(src).not.toMatch(/sponsor|workshop|scraper-library/i)
  })
})
