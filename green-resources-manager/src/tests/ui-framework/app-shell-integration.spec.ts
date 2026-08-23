import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mount } from '@vue/test-utils'
import AdaptiveThemeIcon from '../../components/theme-icons/AdaptiveThemeIcon.vue'

const source = readFileSync(resolve(process.cwd(), 'src/App.vue'), 'utf8')
// Round 23A-16：导航壳根迁入 AppSidebar；相关所有权断言转移到新真实所有者
const sidebarSource = readFileSync(resolve(process.cwd(), 'src/components/app-shell/AppSidebar.vue'), 'utf8')

describe('App shell integration contract', () => {
  it('keeps the primary navigation toggle accessible and at least 44px', () => {
    expect(source).toContain('aria-controls="app-primary-navigation"')
    // Round 22C3：可见性唯一状态位于 useAppShell.state.sidebarVisible（App.vue 仅模板绑定）
    expect(source).toContain(':aria-expanded="shell.state.sidebarVisible"')
    expect(source).toMatch(/\.app-sidebar-toggle\s*\{[\s\S]*?width:\s*44px;[\s\S]*?height:\s*44px;/)
    // Round 23A-16：导航壳根迁入 AppSidebar
    expect(sidebarSource).toContain('id="app-primary-navigation"')
    expect(sidebarSource).toContain('class="sidebar"')
  })

  it('releases the desktop content margin when the sidebar is hidden', () => {
    // Round 22C3：mainContentStyle 唯一实现迁移到 useAppShell；App.vue 仅保留薄适配与模板绑定
    const shellSource = readFileSync(resolve(process.cwd(), 'src/composables/useAppShell.ts'), 'utf8')
    expect(shellSource).toMatch(/mainContentStyle[\s\S]*?marginLeft:\s*state\.sidebarVisible\s*\?\s*state\.sidebarWidth\s*\+\s*'px'\s*:\s*'0px'/)
    expect(source).toContain('return this.shell.mainContentStyle(this.activeTabIsHome)')
    expect(source).toContain('v-show="!isLoading && activeTabIsHome && shell.state.sidebarVisible"')
    // Round 23A-16：导航根由 AppSidebar 持有 v-show="visible"（同上显示边界）
    expect(sidebarSource).toContain('v-show="visible"')
  })

  it('uses an overlay sidebar without squeezing compact content', () => {
    const compactRule = source.match(/@media \(max-width: 800px\)\s*\{[\s\S]*?\n\}/)?.[0] ?? ''
    // App 容器侧（拖拽条/主内容/开关）仍在 App.vue
    expect(compactRule).toMatch(/\.main-content\s*\{[\s\S]*?margin-left:\s*0\s*!important;/)
    expect(compactRule).toMatch(/\.sidebar-resizer\s*\{[\s\S]*?display:\s*none;/)
    // Round 23A-16：侧边栏 fixed 遮罩迁入全局 sidebar.scss
    const sidebarCss = readFileSync(resolve(process.cwd(), 'src/styles/layout/sidebar.scss'), 'utf8')
    const mediaRule = sidebarCss.match(/@media \(max-width: 800px\)\s*\{[\s\S]*?\n\}/)?.[0] ?? ''
    expect(mediaRule).toMatch(/\.sidebar\s*\{[\s\S]*?position:\s*fixed;/)
    expect(mediaRule).toMatch(/\.sidebar\s*\{[\s\S]*?width:\s*min\(82vw,\s*22rem\)\s*!important;/)
  })

  it('keeps batch import visible and unrelated personal-project entries hidden', () => {
    expect(source).toContain("action: 'batch-import'")
    expect(source).toContain('@batch-import="openSidebarBatchImport"')
    expect(source).toMatch(/hiddenNavViewIds\(\)\s*\{\s*return \[\]\s*\}/)
    const navGroups = source.match(/navGroups\(\)[\s\S]*?return groups/)?.[0] ?? ''
    expect(navGroups).not.toMatch(/id:\s*'(?:sponsor|workshop|scraper-library)'/)
  })

  it('synchronizes navigation icon themes and removes the listener', () => {
    expect(source).toContain("window.addEventListener('appearance-changed', this._appearanceChangedHandler as EventListener)")
    expect(source).toContain("window.removeEventListener('appearance-changed', this._appearanceChangedHandler as EventListener)")
    // Round 5B：主题切换同时重置 App mark 失败标志，再更新 this.theme（原契约保留）
    expect(source).toContain("this.themeAppMarkFailed = false")
    expect(source).toContain('this.theme = themeId')
    expect(source).toContain('return themePackForAppearance(this.theme)')
  })
})

// ===========================================================================
// Round 5B 视觉缺陷整改：主页展开箭头（chevron-right）与批量导入（import）
// 图标真实布局尺寸不超过逻辑尺寸（真实 DOM，getComputedStyle 等价布局断言）。
// 根因曾使这两个图标渲染为 300×300；修复后容器固定为 logicalSize×logicalSize。
// ===========================================================================
describe('App shell real-layout nav icon sizing (Round 5B 视觉缺陷整改)', () => {
  it('主页展开箭头（.nav-arrow / chevron-right / size=14）不超过 14px，绝不 300×300', () => {
    // 镜像 src/styles/layout/sidebar.scss 的 .nav-arrow 布局约束（无固定宽度）
    const host = document.createElement('span')
    host.className = 'nav-arrow'
    Object.assign(host.style, { minWidth: '20px', display: 'inline-flex', padding: '4px 8px', flexShrink: '0' })
    document.body.appendChild(host)
    const wrapper = mount(AdaptiveThemeIcon, {
      props: { name: 'chevron-right', themeId: 'a', size: 14, decorative: true },
      attachTo: host,
    })
    const el = wrapper.element as HTMLElement
    expect(el.getAttribute('data-logical-size')).toBe('14')
    expect(getComputedStyle(el).width).toBe('14px')
    expect(getComputedStyle(el).height).toBe('14px')
    expect(getComputedStyle(el).width).not.toBe('300px')
    expect(getComputedStyle(el).width).not.toBe('auto')
    wrapper.unmount()
    host.remove()
  })

  it('批量导入图标（.nav-icon-import / import / size=20）不超过 20px，绝不 300×300', () => {
    // 镜像 sidebar.scss 的 .nav-icon-import 布局约束（30×30 槽位，图标自定尺寸）
    const host = document.createElement('span')
    host.className = 'nav-icon-import'
    Object.assign(host.style, { width: '30px', height: '30px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' })
    document.body.appendChild(host)
    const wrapper = mount(AdaptiveThemeIcon, {
      props: { name: 'import', themeId: 'a', size: 20, decorative: true },
      attachTo: host,
    })
    const el = wrapper.element as HTMLElement
    expect(el.getAttribute('data-logical-size')).toBe('20')
    expect(getComputedStyle(el).width).toBe('20px')
    expect(getComputedStyle(el).height).toBe('20px')
    expect(getComputedStyle(el).width).not.toBe('300px')
    expect(getComputedStyle(el).width).not.toBe('30px') // 不被 30px 父槽位撑大
    wrapper.unmount()
    host.remove()
  })
})
