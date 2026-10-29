/**
 * Round 5B — App mark 接线与回退链测试
 *
 * 覆盖：
 * - A/B/D 各自 App mark 命中冻结索引（resolveThemeAppMark 纯函数 + hasThemeAsset）。
 * - A→B→D 实时切换：useThemeAppMark（真实 composable + 可控 appearanceManager）。
 * - 非法路径被拒绝：themeAssetToUrl 拒绝绝对路径 / 协议 / data / file / 穿越。
 * - legacy/custom 与资源加载失败使用中性通用标志；点击反馈使用固定栅格主图标。
 * - 真实 AppBrandMark 以品牌按钮名称提供应用身份，mark 失败不移除名称。
 * - 不产生真实网络访问（mark 为本地相对路径；fetch mock）。
 * - 租约释放无泄漏（effectScope stop → unsubscribe 恰好一次）。
 * - App.vue 顶层不 acquire 主题租约（themePackForAppearance + 纯解析器驱动）。
 * - sponsor/workshop/scraper 导航仍隐藏（App.vue hiddenNavViewIds 契约）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { effectScope } from 'vue'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import App from '../App.vue'
import AppBrandMark from '../components/app-shell/AppBrandMark.vue'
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

  it('2. auto 使用 A；legacy 与已验证 custom 使用中性通用标志', () => {
    expect(resolveThemeAppMark('B')).toBe('themes/b/app-mark.svg')
    expect(resolveThemeAppMark('auto')).toBe('themes/a/brand/app-mark.svg')
    expect(resolveThemeAppMark(null)).toBe('app-mark-generic.svg')
    expect(resolveThemeAppMark(undefined)).toBe('app-mark-generic.svg')
    for (const legacy of ['dark', 'ukiyoe', 'chinese', 'forest', 'ocean', 'cream']) {
      expect(resolveThemeAppMark(legacy)).toBe('app-mark-generic.svg')
    }
    expect(resolveThemeAppMark('custom-verified-sage')).toBe('app-mark-generic.svg')
    // light is retained as a transitional alias until the concurrent light→A data migration completes.
    expect(resolveThemeAppMark('light')).toBe('themes/a/brand/app-mark.svg')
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
    expect(themeAssetToUrl('app-mark-generic.svg')).toContain('/app-mark-generic.svg')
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

  it('7. logoIcon 保持主题标志身份，加载失败回退通用标志', () => {
    const src = APP_SRC()
    // 复用现有主题资产解析链（纯函数）
    expect(src).toContain("import { themePackForAppearance, resolveThemeAppMark, themeAssetToUrl } from './utils/themeRuntime'")
    // 点击保留品牌身份；主题解析/加载失败统一回退 generic SVG。
    expect(src).not.toContain('isLogoClicked')
    const logoIconSource = src.match(/logoIcon\(\)\s*\{([\s\S]*?)\n\s*\},/)?.[1] ?? ''
    expect(logoIconSource).not.toContain('./app-icon.png')
    expect(logoIconSource).toMatch(/return this\.themeAppMarkUrl \|\| '\.\/app-mark-generic\.svg'/)
    expect(src).toMatch(/return this\.themeAppMarkUrl \|\| '\.\/app-mark-generic\.svg'/)

    // Invoke only the real App computed option with a synthetic context; do not mount App or touch persistence.
    const computed = App.computed as unknown as {
      themeAppMarkUrl: (this: { theme: string; themeAppMarkFailed: boolean }) => string
      logoIcon: (this: { themeAppMarkUrl: string }) => string
    }
    const owner = {
      theme: 'a',
      themeAppMarkFailed: false,
      get themeAppMarkUrl() {
        return computed.themeAppMarkUrl.call(this)
      },
    }
    expect(computed.logoIcon.call(owner)).toContain('/themes/a/brand/app-mark.svg')
    owner.theme = 'b'
    expect(computed.logoIcon.call(owner)).toContain('/themes/b/app-mark.svg')

    // 加载失败标记 → 回退既有产品标识（不隐藏应用名称/导航）
    expect(src).toContain('onLogoError')
    expect(src).toContain('themeAppMarkFailed = true')
    App.methods!.onLogoError.call(owner)
    expect(owner.themeAppMarkFailed).toBe(true)
    expect(computed.logoIcon.call(owner)).toBe('./app-mark-generic.svg')
    // <img> 绑定 @error
    // Round 23A-16：<img> 迁入 AppBrandMark；App.vue 保留 @logo-error 转发
    expect(src).toMatch(/<AppSidebar[\s\S]*?@logo-error="onLogoError"/)
    const brand = BRAND_SRC()
    expect(brand).toMatch(/class="grm-desktop-brand"[\s\S]*?class="grm-desktop-brand__mark-button"[\s\S]*?@click="\$emit\('logo-click'\)"[\s\S]*?@error="\$emit\('logo-error'\)"/)
    expect(brand).toContain(':aria-label="appTitle"')
    expect(src).toContain('this.playUnlockSound()')
    expect(src).toContain("unlockAchievement('serect_click')")
  })

  it('8. 自定义图片真实品牌按钮以应用名称命名，mark 失败后名称仍可访问且会随 prop 更新', async () => {
    const wrapper = mount(AppBrandMark, {
      props: {
        logoIcon: '/custom/collection-mark.png',
        appTitle: '我的藏经阁',
        appSubtitle: '个人资源收藏',
        version: '1.0.0',
      },
    })

    try {
      const button = wrapper.get('button.grm-desktop-brand__mark-button')
      const image = wrapper.get('img.grm-desktop-brand__logo')
      expect(button.attributes('aria-label')).toBe('我的藏经阁')
      expect(button.attributes('title')).toBe('我的藏经阁')
      expect(image.attributes('src')).toBe('/custom/collection-mark.png')
      expect(image.attributes('alt')).toBe('')
      expect(wrapper.findAll('h1')).toHaveLength(0)
      expect(wrapper.findAll('p')).toHaveLength(0)

      await image.trigger('error')
      expect(wrapper.emitted('logo-error')).toHaveLength(1)
      expect(button.attributes('aria-label')).toBe('我的藏经阁')
      expect(button.attributes('title')).toBe('我的藏经阁')
      expect(image.attributes('alt')).toBe('')

      await button.trigger('click')
      expect(wrapper.emitted('logo-click')).toHaveLength(1)

      await wrapper.setProps({ appTitle: '更新后的藏经阁' })
      expect(button.attributes('aria-label')).toBe('更新后的藏经阁')
      expect(button.attributes('title')).toBe('更新后的藏经阁')
      expect(wrapper.findAll('h1')).toHaveLength(0)
      expect(wrapper.findAll('p')).toHaveLength(0)
    } finally {
      wrapper.unmount()
    }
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

  it('12. 品牌标记框使用透明留白，不做圆形裁切或浮起阴影', () => {
    const brand = BRAND_SRC()
    const buttonRule = brand.match(/\.grm-desktop-brand__mark-button\s*\{([^}]*)\}/)?.[1] ?? ''
    const logoRule = brand.match(/\.grm-desktop-brand__logo\s*\{([^}]*)\}/)?.[1] ?? ''

    expect(buttonRule).toMatch(/background:\s*transparent/)
    expect(buttonRule).not.toMatch(/border-radius:\s*50%/)
    expect(logoRule).not.toMatch(/border-radius|clip-path|mask\s*:/)
    expect(logoRule).not.toMatch(/box-shadow\s*:/)
    expect(brand).toMatch(/\.grm-desktop-brand__mark-button:hover/)
    expect(brand).toMatch(/\.grm-desktop-brand__mark-button:focus-visible/)
  })

  it('13. A/B/D 品牌 SVG 使用安全的64px画板，几何结构各自不同', () => {
    const paths = [
      'public/themes/a/brand/app-mark.svg',
      'public/themes/b/app-mark.svg',
      'public/themes/d/logo/app-mark.svg',
    ]
    const marks = paths.map(path => readFileSync(resolve(process.cwd(), path), 'utf8'))

    for (const mark of marks) {
      expect(mark).toMatch(/<svg\b[^>]*viewBox="0 0 64 64"/)
      expect(mark).toMatch(/role="img"/)
      expect(mark).toMatch(/aria-label="[^"]+"/)
      const body = mark.replace(/\sxmlns="[^"]*"/, '')
      expect(body).not.toMatch(/<script\b|\bon[a-z]+\s*=|\b(?:xlink:)?href\s*=|https?:\/\/|data:/i)
    }

    const structuralSignature = (mark: string): string => mark
      .replace(/<defs\b[\s\S]*?<\/defs>/g, '')
      .replace(/\s(?:xmlns|viewBox|role|aria-label|fill|stroke|stroke-width|stroke-linecap|stroke-linejoin|color|opacity|class|id)="[^"]*"/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    expect(new Set(marks.map(structuralSignature)).size).toBe(3)
  })
})
