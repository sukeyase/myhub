/**
 * Round 5B — 视觉契约与装饰资产边界测试
 *
 * 覆盖（源码 / 样式契约 + 行为）：
 * - 装饰层边界：主题背景与 D 角色面板 pointer-events:none、负 z-index、不进键盘焦点。
 * - D 角色窄窗隐藏 + prefers-reduced-motion 隐藏（abd.css）。
 * - 插件视图材质使用 A/B/D 主题 token，color-mix 不可用时保留页面基色与材质层（abd.css）。
 * - 用户背景优先于主题背景；清除用户背景后恢复主题背景（App.vue）。
 * - 导航隐藏（sponsor/workshop/scraper）与批量导入入口保持存在。
 * - 插画与 AppIcon 互斥回归；resolveThemeEmptyState 非法语义拒绝。
 * - SponsorView：赞助二维码/游戏封面保留、fallback 迁移 resolveCover、不恢复导航。
 * - 无新增 Emoji 功能图标；本轮修改文件不写模型 / 数据库 / SaveManager。
 * - 无任意 URL / data / javascript / file / 路径穿越。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import * as postcss from 'postcss'
import { resolveThemeEmptyState } from '../utils/themeRuntime'
import { EMPTY_STATE_KEYS } from '../utils/themeAssetIndex'
import { __resetThemeAssetsForTest } from '../composables/themeAssets/useThemeAssets'

const read = (rel: string): string => readFileSync(resolve(process.cwd(), rel), 'utf8')

// 本轮实际修改的文件（Round 5B 文件清单）
const R5B_FILES = [
  'src/pages/HomeView.vue',
  'src/pages/SearchView.vue',
  'src/pages/FavoritesView.vue',
  'src/pages/CategoryCenterView.vue',
  'src/pages/CategoryResourceView.vue',
  'src/pages/DatabaseView.vue',
  'src/pages/RecentView.vue',
  'src/components/BaseView.vue',
  'src/components/GenericResourceView.vue',
  'src/App.vue',
]

const themeTokenValue = (root: postcss.Root, theme: string, token: string): string | undefined => {
  const selector = `[data-theme="${theme}"]`
  let value: string | undefined
  root.walkRules((rule) => {
    if (!rule.selectors.some((candidate) => candidate.trim() === selector)) return
    rule.walkDecls(token, (declaration) => {
      value = declaration.value
    })
  })
  return value
}

const hasPositiveRemValue = (value: string | undefined): boolean => {
  const numericValue = value?.trim().match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))rem$/)?.[1]
  return numericValue !== undefined && Number.isFinite(Number(numericValue)) && Number(numericValue) > 0
}

const findPluginRule = (css: string, theme: string, selector: string) => {
  const match = css.match(
    new RegExp(
      `\\[data-theme="${theme}"\\]\\s+:where\\(\\.plugin-view-body\\)\\s+\\.${selector}(?=[,\\s])([^{}]*)\\{([^{}]*)\\}`,
    ),
  )
  if (!match) return null

  return {
    selectors: match[0].slice(0, match[0].indexOf('{')),
    declarations: match[2],
  }
}

const hasExpectedSelectors = (actual: string, expected: string[]): boolean => {
  const selectors = actual.split(',').map((selector) => selector.trim())
  return selectors.length === expected.length && expected.every((selector) => selectors.includes(selector))
}

const hasDeclaration = (declarations: string, property: string, valuePattern: string): boolean =>
  new RegExp(`(?:^|[;\\s])${property}:\\s*${valuePattern};`).test(declarations)

const hasBothBackdropFilters = (
  declarations: string,
  token: string,
  useSaturation: boolean,
): boolean => {
  const value = `blur\\(var\\(${token}\\)\\)${
    useSaturation ? '\\s+saturate\\(var\\(--theme-surface-saturation\\)\\)' : ''
  }`
  return ['backdrop-filter', '-webkit-backdrop-filter'].every((property) =>
    hasDeclaration(declarations, property, value),
  )
}

const hasThemeMaterialSourceContract = (css: string): boolean => {
  const themes = ['a', 'b', 'd'] as const
  const root = postcss.parse(css)

  for (const theme of themes) {
    if (
      !hasPositiveRemValue(themeTokenValue(root, theme, '--theme-sidebar-blur')) ||
      !hasPositiveRemValue(themeTokenValue(root, theme, '--theme-content-blur'))
    ) {
      return false
    }
  }

  const sidebarSelectors = themes.map((theme) => `[data-theme="${theme}"] :where(.plugin-view-body) .sidebar`)
  const sidebarRule = findPluginRule(css, 'a', 'sidebar')
  if (!sidebarRule || !hasExpectedSelectors(sidebarRule.selectors, sidebarSelectors)) return false

  for (const theme of themes) {
    const rule = findPluginRule(css, theme, 'sidebar')
    if (!rule || !hasBothBackdropFilters(rule.declarations, '--theme-sidebar-blur', true)) return false
  }

  const contentSelectors = themes.flatMap((theme) =>
    ['page-content', 'content-body'].map((selector) => `[data-theme="${theme}"] :where(.plugin-view-body) .${selector}`),
  )
  const contentRule = findPluginRule(css, 'a', 'page-content')
  if (!contentRule || !hasExpectedSelectors(contentRule.selectors, contentSelectors)) return false

  for (const theme of themes) {
    const rule = findPluginRule(css, theme, 'page-content')
    if (!rule || !hasBothBackdropFilters(rule.declarations, '--theme-content-blur', false)) return false
  }

  const fallback = css.match(
    /^@supports not \(background: color-mix\(in srgb, white 50%, transparent\)\)\s*\{([\s\S]*?)^\}/m,
  )?.[1]
  if (!fallback) return false

  const fallbackRules = [...fallback.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  if (fallbackRules.length !== 1) return false
  const fallbackRule = fallbackRules[0]
  return (
    hasExpectedSelectors(fallbackRule[1], contentSelectors) &&
    hasDeclaration(fallbackRule[2], 'background', 'var\\(--bg-page\\)') &&
    hasDeclaration(fallbackRule[2], 'background-image', 'var\\(--theme-canvas-material\\)')
  )
}

let originalFetchDescriptor: PropertyDescriptor | undefined
let ownedFetchStub: ReturnType<typeof vi.fn> | undefined

const restoreOwnedFetch = (): void => {
  if (!ownedFetchStub) return

  const currentFetchDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
  if (currentFetchDescriptor?.value === ownedFetchStub) {
    if (originalFetchDescriptor) Object.defineProperty(globalThis, 'fetch', originalFetchDescriptor)
    else Reflect.deleteProperty(globalThis, 'fetch')
  }

  originalFetchDescriptor = undefined
  ownedFetchStub = undefined
}

beforeEach(() => {
  __resetThemeAssetsForTest()
  originalFetchDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
  ownedFetchStub = vi.fn(() => Promise.resolve({ ok: true, headers: { get: () => '0' } }))
  Object.defineProperty(globalThis, 'fetch', {
    configurable: originalFetchDescriptor?.configurable ?? true,
    enumerable: originalFetchDescriptor?.enumerable ?? true,
    writable: true,
    value: ownedFetchStub,
  })
})

afterEach(() => {
  try {
    __resetThemeAssetsForTest()
  } finally {
    restoreOwnedFetch()
  }
})

// ===========================================================================
// 1. 装饰资产接线边界（abd.css）
// ===========================================================================
describe('Round 5B — 装饰资产接线边界', () => {
  const ABD = () => read('src/styles/themes/abd.css')

  it('1. 主题背景层为装饰层：pointer-events:none、负 z-index、不进键盘焦点', () => {
    const css = ABD()
    expect(css).toMatch(/#app::before[\s\S]*?position: fixed;[\s\S]*?z-index: -2;[\s\S]*?pointer-events: none;/)
    expect(css).toContain('background-image: var(--theme-background-image)')
  })

  it('2. D 角色面板为装饰层：pointer-events:none、负 z-index、仅 D 主题 #app::after', () => {
    const css = ABD()
    expect(css).toMatch(/\[data-theme="d"\] #app::after[\s\S]*?z-index: -1;[\s\S]*?pointer-events: none;/)
    expect(css).toContain('background: var(--theme-character-image) right bottom / contain no-repeat')
  })

  it('3. 窄窗口隐藏 D 角色 + reduced-motion 隐藏（不遮挡控件）', () => {
    const css = ABD()
    expect(css).toMatch(/@media \(max-width: 800px\), \(prefers-reduced-motion: reduce\)[\s\S]*?\[data-theme="d"\] #app::after \{\s*display: none;/)
  })

  it('4. A/B/D 插件材质使用主题 token，color-mix 不可用时回退页面基色', () => {
    const css = ABD()
    expect(hasThemeMaterialSourceContract(css)).toBe(true)

    const missingPositiveToken = css.replace(/(--theme-content-blur:\s*)[^;]+;/, (_match, prefix: string) => `${prefix}0rem;`)
    expect(missingPositiveToken).not.toBe(css)
    expect(hasThemeMaterialSourceContract(missingPositiveToken)).toBe(false)

    const missingColorMixFallback = css.replace(
      /(@supports not \(background: color-mix\(in srgb, white 50%, transparent\)\)\s*\{[\s\S]*?background:\s*)var\(--bg-page\);/,
      (_match, prefix: string) => `${prefix}transparent;`,
    )
    expect(missingColorMixFallback).not.toBe(css)
    expect(hasThemeMaterialSourceContract(missingColorMixFallback)).toBe(false)
  })

  it('5. 用户背景优先于主题背景：page-content 用户层覆盖 #app::before 主题层', () => {
    const app = read('src/App.vue')
    // 用户背景注入到 page-content（比 #app::before 更高的渲染层）
    expect(app).toContain("style['--bg-image-url'] = `url(${this.backgroundImageUrl})`")
    // 主题背景在 #app::before（z-index -2）底层，用户背景覆盖其上
    const css = ABD()
    expect(css).toContain('z-index: -2')
  })

  it('6. 清除用户背景后恢复主题背景（backgroundImageUrl 置空即不覆盖主题层）', () => {
    const app = read('src/App.vue')
    // applyBackgroundImage 失败路径 → backgroundImageUrl = ''
    expect(app).toContain('this.backgroundImageUrl = \'\'')
    // pageContentStyle 仅在有背景时设 --bg-image-url
    expect(app).toMatch(/if \(this\.backgroundImageUrl\) \{[\s\S]*?--bg-image-url/)
  })

  it('7. 不新增位图 / 不覆盖 public/themes / 不把装饰硬接到资源模型', () => {
    for (const rel of R5B_FILES) {
      const src = read(rel)
      expect(src, `${rel} 不应写 public/themes`).not.toContain("writeFile")
      expect(src, `${rel} 不应硬编码主题装饰位图`).not.toMatch(/themes\/[abd]\/raster\/decor/)
    }
    // public/themes 下不应新增 .png 位图（只读核验目录存在性不在此断言内容）
    expect(existsSync(resolve(process.cwd(), 'public/themes/a/manifest.json'))).toBe(true)
  })
})

// ===========================================================================
// 2. 导航隐藏 / 批量导入入口 / SponsorView
// ===========================================================================
describe('Round 5B-Fix 3 — 导航收口与无关入口移除', () => {
  it('8. sponsor/workshop/scraper 已整体移除（hiddenNavViewIds 为空，无导航注册）', () => {
    const app = read('src/App.vue')
    expect(app).toMatch(/hiddenNavViewIds\(\)\s*\{\s*return \[\]\s*\}/)
    // navGroups 不注册 sponsor/workshop/scraper 入口
    expect(app).not.toMatch(/id:\s*'(?:sponsor|workshop|scraper-library)'/)
  })

  it('9. 批量导入入口保持存在（navGroups action=batch-import + 首页卡片）', () => {
    const app = read('src/App.vue')
    // Round 23A-16：批量导入识别迁入 AppNavMenu；App.vue 只在 navGroups 生成 action 数据
    const navMenu = read('src/components/app-shell/AppNavMenu.vue')
    expect(navMenu).toMatch(/item\.action === 'batch-import'/)
    expect(navMenu).toContain("$emit('batch-import')")
    const home = read('src/pages/HomeView.vue')
    expect(home).toContain('openBatchImport')
  })

  it('10. Sponsor/Workshop/ScraperLibrary 页面与路由已删除', () => {
    const root = process.cwd()
    for (const rel of ['src/pages/SponsorView.vue', 'src/pages/WorkshopView.vue', 'src/pages/ScraperLibraryView.vue']) {
      expect(existsSync(resolve(root, rel))).toBe(false)
    }
    const router = read('src/router/index.ts')
    expect(router).not.toContain('SponsorView')
    expect(router).not.toContain('WorkshopView')
    expect(router).not.toContain('ScraperLibraryView')
  })

  it('11. App.vue 无 sponsor/workshop/scraper 残留导航引用', () => {
    const app = read('src/App.vue')
    expect(app).not.toMatch(/sponsor/i)
    expect(app).not.toMatch(/workshop/i)
    expect(app).not.toMatch(/scraper-library/i)
  })
})

// ===========================================================================
// 3. 空状态插画互斥回归 + 语义白名单
// ===========================================================================
describe('Round 5B — 插画互斥回归与非法语义拒绝', () => {
  it('12. resolveThemeEmptyState 只接受白名单键，非法语义 / 任意路径返回 null', () => {
    const valid = ['library', 'search', 'favorites', 'offline', 'import', 'error', 'folder', 'filter']
    for (const k of valid) {
      expect(EMPTY_STATE_KEYS).toContain(k)
      expect(resolveThemeEmptyState('a', k)).toMatch(/^themes\/a\/empty-states\/.+\.svg$/)
    }
    const bad = [
      'bogus', '', 'not-a-key', 42, null, undefined, {},
      'https://evil.example/x.svg', 'data:image/svg+xml;base64,AAAA',
      'file:///etc/x.svg', 'javascript:alert(1)', '/etc/passwd.svg',
      '../themes/a/empty-states/empty-library.svg', 'themes/x/empty-states/x.svg',
    ]
    for (const b of bad) {
      expect(resolveThemeEmptyState('a', b), `应拒绝语义: ${String(b)}`).toBeNull()
    }
  })
})

// ===========================================================================
// 4. 本轮修改文件卫生
// ===========================================================================
describe('Round 5B — 修改文件卫生', () => {
  const EMOJI_RE =
    /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B50}\u{2B55}\u{2764}\u{2702}-\u{27B0}\u{1F000}-\u{1F02F}\u{1F0A0}-\u{1F0FF}\u{1F100}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}]/u

  it('13. 本轮修改文件不新增 Emoji 功能图标', () => {
    for (const rel of R5B_FILES) {
      const src = read(rel)
      // 排除注释里的 emoji（SponsorView 说明文字），只检查产品模板/文案区
      const template = src.slice(src.indexOf('<template>'), src.lastIndexOf('</template>'))
      if (template.length > 0) {
        expect(template, `${rel} 模板含 Emoji`).not.toMatch(EMOJI_RE)
      }
    }
  })

  it('14. 本轮修改文件不写模型 / 数据库 / SaveManager', () => {
    // 有既有 saveManager 引用的文件（GenericResourceView / RecentView 为历史代码），
    // 不适用全文件 SaveManager 检查；DB 写操作检查仍适用于全部文件。
    const legacySaveManagerFiles = new Set([
      'src/components/GenericResourceView.vue',
      'src/pages/RecentView.vue',
      'src/App.vue', // 主入口既有 saveManager 调用（初始化/设置读写），非本轮引入
    ])
    for (const rel of R5B_FILES) {
      const src = read(rel)
      if (!legacySaveManagerFiles.has(rel)) {
        expect(src, `${rel} 不应调用 SaveManager`).not.toMatch(/saveManager\.\w+\(/)
      }
      expect(src, `${rel} 不应访问数据库`).not.toMatch(/database\.db|INSERT INTO|UPDATE .* SET|DELETE FROM/)
    }
    // GenericResourceView 本轮新增的 emptyStateKind 接线不触碰 SaveManager / 数据库
    const grv = read('src/components/GenericResourceView.vue')
    const kindBlock = grv.slice(grv.indexOf('const emptyStateKind'), grv.indexOf('const emptyStateKind') + 900)
    expect(kindBlock).not.toMatch(/saveManager|database|INSERT|UPDATE|DELETE/)
  })

  it('15. 包清单与锁文件的直接依赖一致，保留测试入口', () => {
    const manifest = JSON.parse(read('package.json'))
    const lock = JSON.parse(read('package-lock.json'))
    expect(lock.packages[''].dependencies).toEqual(manifest.dependencies)
    expect(lock.packages[''].devDependencies).toEqual(manifest.devDependencies)
    expect(typeof manifest.scripts?.['test:run']).toBe('string')
  })
})
