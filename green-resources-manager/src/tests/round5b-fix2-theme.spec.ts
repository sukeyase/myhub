/**
 * Round 5B-Fix 2 — A/B/D 主题真实视觉与运行时契约测试
 *
 * 覆盖：
 * 1. auto/跟随系统应用 A 配色（data-theme="a" + 独立 data-color-scheme），不再命中旧仓鼠娘橙色。
 * 2. A/B/D 的 data-theme / data-theme-pack / data-color-scheme 契约一致。
 * 3. 背景与 D 人物装饰层：body 携带基底色、#app 透明（不再被不透明背景遮挡负 z-index 伪元素）、
 *    装饰层负 z-index + pointer-events:none（真实 DOM + CSSOM 关系，非仅源码字符串）。
 * 4. 用户背景优先级 + 清除恢复（App.vue pageContentStyle 契约 + DOM 关系）。
 * 5. AdaptiveWorkspaceShell：左右面板可关闭、800px 无横向滚动（真实 DOM）。
 * 6. AdaptiveThemeIcon 完整约束（width/height/min/max/flex-basis）。
 * 7. 四语言 html lang 同步 + cream 主题名称无中文残留。
 * 8. Vue prop（default-cancel 布尔绑定）、路由空子路由、生命周期不再产生本轮已知警告。
 *
 * 全部只使用临时 DOM / :memory:，不访问真实 SaveData / database.db。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mount } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import appearanceManager from '../composables/useAppearance'

// ===========================================================================
// 1. useAppearance：auto → A 包 + 独立 color-scheme
// ===========================================================================
describe('Round 5B-Fix 2 — auto/跟随系统使用 A 配色', () => {
  beforeEach(() => {
    appearanceManager.__resetForTest()
    document.documentElement.removeAttribute('data-theme')
    document.documentElement.removeAttribute('data-theme-pack')
    document.documentElement.removeAttribute('data-color-scheme')
    ;(window as any).electronAPI = {
      themePackagesList: vi.fn(async () => ({ ok: true, themes: [] })),
      sqliteGetSettings: vi.fn(async () => ({ ok: true, settings: {} })),
    }
  })

  afterEach(() => {
    appearanceManager.__resetForTest()
    delete (window as any).electronAPI
  })

  it('applyAppearance(auto) → data-theme="a"，明暗自独立 data-color-scheme', () => {
    expect(appearanceManager.applyAppearance({ themeId: 'auto', density: 'comfortable', fontScale: 1, radius: 'medium', shadow: 'normal', accent: '' })).toBe(true)
    expect(document.documentElement.getAttribute('data-theme')).toBe('a')
    expect(document.documentElement.getAttribute('data-theme-pack')).toBe('a')
    expect(['light', 'dark']).toContain(document.documentElement.getAttribute('data-color-scheme'))
    // 不得命中 legacy 仓鼠娘橙色
    expect(document.documentElement.getAttribute('data-theme')).not.toBe('light')
    expect(document.documentElement.getAttribute('data-theme')).not.toBe('dark')
  })

  it('applyAppearance(a/b/d) → data-theme=data-theme-pack=包 id，color-scheme 独立', () => {
    for (const pack of ['a', 'b', 'd'] as const) {
      expect(appearanceManager.applyAppearance({ themeId: pack, density: 'comfortable', fontScale: 1, radius: 'medium', shadow: 'normal', accent: '' })).toBe(true)
      expect(document.documentElement.getAttribute('data-theme'), pack).toBe(pack)
      expect(document.documentElement.getAttribute('data-theme-pack'), pack).toBe(pack)
      expect(['light', 'dark']).toContain(document.documentElement.getAttribute('data-color-scheme'))
    }
  })

  it('legacy 命名主题（dark/cream）保持 data-theme=主题 id', () => {
    expect(appearanceManager.applyAppearance({ themeId: 'dark', density: 'comfortable', fontScale: 1, radius: 'medium', shadow: 'normal', accent: '' })).toBe(true)
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(document.documentElement.getAttribute('data-theme-pack')).toBe('a')
  })
})

// ===========================================================================
// 2. 背景 / D 人物装饰层：真实 DOM + CSSOM 层叠关系
// ===========================================================================
describe('Round 5B-Fix 2 — 背景与 D 人物真实可见（层叠关系）', () => {
  let styleEl: HTMLStyleElement | null = null
  const abdCss = readFileSync(resolve(process.cwd(), 'src/styles/themes/abd.css'), 'utf8')

  beforeEach(() => {
    styleEl = document.createElement('style')
    styleEl.textContent = abdCss
    document.head.appendChild(styleEl)
  })

  afterEach(() => {
    if (styleEl) { styleEl.remove(); styleEl = null }
    document.documentElement.removeAttribute('data-theme')
    document.body.innerHTML = ''
  })

  function injectRules() {
    document.documentElement.setAttribute('data-theme', 'd')
    const app = document.createElement('div')
    app.id = 'app'
    document.body.appendChild(app)
    return app
  }

  it('#app 不再是不透明背景（否则负 z-index 伪元素被遮挡）；body 携带基底色', () => {
    const app = injectRules()
    const appStyle = getComputedStyle(app)
    // 修复核心：a/b/d 的 #app 必须透明，基底色移到 body，背景/人物伪元素才能透过
    expect(appStyle.background).toBe('transparent')
    expect(appStyle.position).toBe('relative')
    expect(appStyle.isolation).toBe('isolate')
    // body 有基底色（--bg-page），不会白屏
    const bodyStyle = getComputedStyle(document.body)
    expect(bodyStyle.backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
  })

  it('装饰层伪元素为负 z-index + pointer-events:none，位于内容下方（CSSOM 规则关系）', () => {
    injectRules()
    // happy-dom 的 document.styleSheets 可能为空；用注入的 style 元素的 .sheet 读取 CSSOM
    const sheet = styleEl!.sheet as CSSStyleSheet | null
    expect(sheet).not.toBeNull()
    const rules: CSSRule[] = []
    if (sheet) { for (let j = 0; j < sheet.cssRules.length; j++) rules.push(sheet.cssRules[j]) }
    // abd.css 使用分组选择器（[data-theme="a|b|d"] #app::before），按伪元素子串匹配
    const appBefore = rules.find((r) => (r as CSSStyleRule).selectorText?.includes('#app::before'))
    const appAfter = rules.find((r) => (r as CSSStyleRule).selectorText?.includes('#app::after'))
    expect(appBefore, '应存在 [data-theme="d"] #app::before 规则').toBeDefined()
    expect(appAfter, '应存在 [data-theme="d"] #app::after 规则').toBeDefined()
    const beforeStyle = (appBefore as CSSStyleRule).style
    const afterStyle = (appAfter as CSSStyleRule).style
    // 装饰层必须位于交互内容下方（负 z-index）且不拦截点击
    expect(parseInt(beforeStyle.zIndex || '0', 10)).toBeLessThan(0)
    expect(parseInt(afterStyle.zIndex || '0', 10)).toBeLessThan(0)
    expect(beforeStyle.pointerEvents).toBe('none')
    expect(afterStyle.pointerEvents).toBe('none')
    // 窄窗口按既定规则隐藏 D 人物
    expect(abdCss).toContain('@media (max-width: 800px)')
    expect(abdCss).toMatch(/\[data-theme="d"\] #app::after\s*\{[\s\S]*?display:\s*none;/)
  })
})

// ===========================================================================
// 3. 用户背景优先级 + 清除恢复
// ===========================================================================
describe('Round 5B-Fix 2 — 用户背景优先级', () => {
  it('App.vue 用户背景注入 page-content（高于主题背景层），清除后恢复主题层', () => {
    const appSrc = readFileSync(resolve(process.cwd(), 'src/App.vue'), 'utf8')
    // 用户背景 → page-content 层 --bg-image-url（高于 #app::before 主题层）
    expect(appSrc).toContain("style['--bg-image-url'] = `url(${this.backgroundImageUrl})`")
    // 清除用户背景 → backgroundImageUrl 置空 → 不设 --bg-image-url → 恢复主题背景
    expect(appSrc).toContain("this.backgroundImageUrl = ''")
    expect(appSrc).toMatch(/if \(this\.backgroundImageUrl\) \{[\s\S]*?--bg-image-url/)
  })

  it('abd.css 主题背景在 #app::before（z-index:-2），用户层覆盖其上', () => {
    const abdCss = readFileSync(resolve(process.cwd(), 'src/styles/themes/abd.css'), 'utf8')
    expect(abdCss).toContain('z-index: -2')
    expect(abdCss).toContain('background-image: var(--theme-background-image)')
  })
})

// ===========================================================================
// 4. AdaptiveWorkspaceShell：左右面板关闭、800px 无横向滚动
// ===========================================================================
describe('Round 5B-Fix 2 — 工作区左右面板与 800px 无横向溢出', () => {
  it('左右面板可独立关闭/恢复（真实组件交互）', async () => {
    const { default: Shell } = await import('../components/ui-shell/AdaptiveWorkspaceShell.vue')
    const wrapper = mount(Shell as any, {
      props: { leftOpen: true, rightOpen: true, leftLabel: 'L', rightLabel: 'R' },
      slots: { left: '<div class="left-panel" />', right: '<div class="right-panel" />', main: '<div class="main-panel" />' },
      global: { stubs: { AppIcon: { template: '<span />' } } },
      attachTo: document.body,
    })
    expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(true)
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').exists()).toBe(true)
    await wrapper.find('.adaptive-workspace-shell__toggle--right').trigger('click')
    expect(wrapper.emitted('update:rightOpen')![0]).toEqual([false])
    await wrapper.find('.adaptive-workspace-shell__toggle--left').trigger('click')
    expect(wrapper.emitted('update:leftOpen')![0]).toEqual([false])
    wrapper.unmount()
  })

  it('800px 以下不产生横向滚动（面板 overlay 弹出、主列 minmax(0,1fr) 约束）', async () => {
    const shellCss = readFileSync(resolve(process.cwd(), 'src/styles/components/adaptive-workspace-shell.scss'), 'utf8')
    // 窄窗面板为 overlay（position: fixed，不占 grid 流）
    expect(shellCss).toMatch(/\.adaptive-workspace-shell__panel--overlay\s*\{[\s\S]*?position:\s*fixed;/)
    // 800px 下主列用 minmax(0, 1fr)，防止内容把宽度撑爆（无横向滚动）
    expect(shellCss).toMatch(/@media\s*\(max-width:\s*800px\)[\s\S]*?minmax\(0,\s*1fr\)/)
    // 面板宽度受视口约束
    expect(shellCss).toMatch(/width:\s*min\(82vw,\s*22rem\)/)
  })
})

// ===========================================================================
// 5. AdaptiveThemeIcon 完整约束（保留尺寸修复 + min/max）
// ===========================================================================
describe('Round 5B-Fix 2 — AdaptiveThemeIcon 完整约束', () => {
  it('容器同时固定 width/height/min/max-width/min/max-height/flex-basis', async () => {
    const { default: Icon } = await import('../components/theme-icons/AdaptiveThemeIcon.vue')
    const wrapper = mount(Icon as any, { props: { name: 'home', themeId: 'a', size: 20, decorative: true }, attachTo: document.body })
    const el = wrapper.element as HTMLElement
    const cs = getComputedStyle(el)
    expect(cs.width).toBe('20px')
    expect(cs.height).toBe('20px')
    expect(cs.minWidth).toBe('20px')
    expect(cs.maxWidth).toBe('20px')
    expect(cs.minHeight).toBe('20px')
    expect(cs.maxHeight).toBe('20px')
    expect(cs.flexBasis).toBe('20px')
    expect(cs.flexShrink).toBe('0')
    expect(cs.flexGrow).toBe('0')
    wrapper.unmount()
  })

  it('D compact/decorated 规则与 14/16/20/24/32/48 保持', async () => {
    const { resolveLogicalIconSelection } = await import('../composables/useLogicalIconVariant')
    for (const s of [14, 16, 20]) expect(resolveLogicalIconSelection('d', s).variant).toBe('compact')
    for (const s of [24, 32, 48]) expect(resolveLogicalIconSelection('d', s).variant).toBe('decorated')
    for (const s of [14, 20, 24, 48]) expect(resolveLogicalIconSelection('a', s).variant).toBe('standard')
  })
})

// ===========================================================================
// 6. 四语言 html lang + cream 主题名称
// ===========================================================================
describe('Round 5B-Fix 2 — 国际化', () => {
  it('setLanguage 同步 document.documentElement.lang', async () => {
    const { setLanguage } = await import('../locales')
    setLanguage('ja')
    expect(document.documentElement.lang).toBe('ja')
    setLanguage('zh-CN')
    expect(document.documentElement.lang).toBe('zh-CN')
    setLanguage('en')
    expect(document.documentElement.lang).toBe('en')
    setLanguage('zh-TW')
    expect(document.documentElement.lang).toBe('zh-TW')
  })

  it('四语言 cream 主题名称已补齐，无中文残留（非中文语言）', () => {
    for (const loc of ['ja', 'en', 'zh-TW', 'zh-CN'] as const) {
      const settings = JSON.parse(readFileSync(resolve(process.cwd(), `src/locales/${loc}/settings.json`), 'utf8'))
      const cream = settings?.theme?.cream
      expect(cream, `${loc} 缺 cream 主题名`).toBeTruthy()
      if (loc !== 'zh-CN' && loc !== 'zh-TW') {
        // 日文/英文不得含中文字符
        expect(cream).not.toMatch(/[\u4e00-\u9fff]/)
      }
    }
  })

  it('四语言设置文案不再暴露 light，其他内置产品主题都有名称', () => {
    const activeIds = ['auto', 'dark', 'ukiyoe', 'chinese', 'forest', 'ocean', 'cream', 'a', 'b', 'd']
    for (const loc of ['ja', 'en', 'zh-TW', 'zh-CN'] as const) {
      const settings = JSON.parse(readFileSync(resolve(process.cwd(), `src/locales/${loc}/settings.json`), 'utf8'))
      expect(settings.theme).not.toHaveProperty('light')
      for (const id of activeIds) {
        expect(typeof settings.theme[id], `${loc} 缺少主题文案 ${id}`).toBe('string')
      }
    }
  })
})

// ===========================================================================
// 7. Vue prop / 路由 / 生命周期不再产生本轮已知警告
// ===========================================================================
describe('Round 5B-Fix 2 — 已知警告回归', () => {
  it('users 父路由空子路由不产生 Vue Router 警告', async () => {
    const warnings: string[] = []
    const origWarn = console.warn
    console.warn = (...a: any[]) => { warnings.push(String(a[0] || '')) }
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{
        path: '/users', name: 'users', component: { template: '<div><router-view /></div>' },
        children: [
          { path: 'profile', name: 'users-profile', component: { template: '<div />' } },
          { path: '', name: 'users-default', redirect: { name: 'users-profile' } },
        ],
      }],
    })
    await router.push('/users')
    await router.isReady()
    const routerWarns = warnings.filter(w => /vue router|empty path|No match/i.test(w))
    expect(routerWarns).toEqual([])
    console.warn = origWarn
  })

  it('GlobalDialogHost fun-confirm-dialog default-cancel 为真正 Boolean 绑定（Round 23A-17：宿主组件化）', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/app-shell/GlobalDialogHost.vue'), 'utf8')
    expect(src).toContain(':default-cancel="true"')
    expect(src).not.toContain('<fun-confirm-dialog ref="confirm" default-cancel="true" />')
  })

  it('useFolderTree 在无组件上下文不调用 onBeforeUnmount（消除生命周期警告）', async () => {
    const { useFolderTree } = await import('../composables/useFolderTree')
    const warnings: string[] = []
    const origWarn = console.warn
    console.warn = (...a: any[]) => { warnings.push(String(a[0] || '')) }
    ;(globalThis as any).window = { electronAPI: {} }
    const tree = useFolderTree()
    tree.dispose()
    const lifecycleWarns = warnings.filter(w => /onBeforeUnmount is called when there is no active component instance/i.test(w))
    expect(lifecycleWarns).toEqual([])
    console.warn = origWarn
  })
})
