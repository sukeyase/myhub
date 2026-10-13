import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import AdaptiveThemeIcon from '../../components/theme-icons/AdaptiveThemeIcon.vue'
import {
  normalizeLogicalIconSize,
  normalizeThemePackId,
  resolveLogicalIconSelection,
  selectLogicalIconVariant,
} from '../../composables/useLogicalIconVariant'
import {
  buildThemeAssetDescriptor,
  isSafeThemeAssetPath,
  isThemeAssetDescriptor,
} from '../../utils/themeAssetContract'
import { resolveRuntimeThemeIcon } from '../../utils/themeRuntime'

describe('theme icon logical scaling', () => {
  it('normalizes theme packs and clamps requests to the logical size scale', () => {
    expect(normalizeThemePackId('a')).toBe('a')
    expect(normalizeThemePackId('B')).toBe('b')
    expect(normalizeThemePackId('custom-ocean')).toBe('a')
    expect(normalizeThemePackId('../d')).toBe('a')
    expect(normalizeLogicalIconSize(1)).toBe(14)
    expect(normalizeLogicalIconSize(15)).toBe(16)
    expect(normalizeLogicalIconSize(18)).toBe(20)
    expect(normalizeLogicalIconSize(23)).toBe(24)
    expect(normalizeLogicalIconSize(80)).toBe(48)
    expect(normalizeLogicalIconSize('bad')).toBe(20)
  })

  it('uses compact D assets through 20 and decorated D assets from 24', () => {
    for (const size of [14, 16, 20]) expect(selectLogicalIconVariant('d', size)).toBe('compact')
    for (const size of [24, 32, 48]) expect(selectLogicalIconVariant('d', size)).toBe('decorated')
    for (const theme of ['a', 'b']) {
      for (const size of [14, 20, 24, 48]) expect(selectLogicalIconVariant(theme, size)).toBe('standard')
    }
  })

  it('does not allow DPR or page zoom to influence the component-input selection', () => {
    const originalDpr = window.devicePixelRatio
    const before = resolveLogicalIconSelection('d', 20)
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 4 })
    document.documentElement.style.zoom = '175%'
    const after = resolveLogicalIconSelection('d', 20)
    expect(after).toEqual(before)
    expect(after.variant).toBe('compact')
    document.documentElement.style.zoom = ''
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: originalDpr })
  })

  it('renders a local theme asset and switches D variants by logical size', async () => {
    const wrapper = mount(AdaptiveThemeIcon, {
      props: { name: 'home', themeId: 'd', size: 20, ariaLabel: 'Home' },
    })
    expect(wrapper.attributes('data-theme-pack')).toBe('d')
    expect(wrapper.attributes('data-icon-variant')).toBe('compact')
    expect(wrapper.attributes('data-logical-size')).toBe('20')
    const compact = wrapper.get('img')
    expect(compact.attributes('src')).toContain('/themes/d/icons/compact/home.svg')
    expect(compact.attributes('alt')).toBe('Home')
    expect(compact.attributes('role')).toBe('img')
    expect(compact.attributes('width')).toBe('20')

    await wrapper.setProps({ size: 24 })
    expect(wrapper.attributes('data-icon-variant')).toBe('decorated')
    expect(wrapper.get('img').attributes('src')).toContain('/themes/d/icons/decorated/home.svg')
    expect(wrapper.get('img').attributes('width')).toBe('24')
    wrapper.unmount()
  })

  it('keeps future pack icon keys and resolves each theme layout safely', () => {
    expect(resolveRuntimeThemeIcon('a', 'panel-left-close', 20)).toMatchObject({
      iconKey: 'panel-left-close',
      path: 'themes/a/icons/future/panel-left-close.svg',
    })
    expect(resolveRuntimeThemeIcon('b', 'package-add', 24)).toMatchObject({
      iconKey: 'package-add',
      path: 'themes/b/icons/package-add.svg',
    })
    expect(resolveRuntimeThemeIcon('d', 'resource-package', 20)).toMatchObject({
      iconKey: 'resource-package',
      path: 'themes/d/icons/compact/resource-package.svg',
    })
    expect(resolveRuntimeThemeIcon('d', 'icon:PANEL-LEFT-CLOSE', 24)).toMatchObject({
      iconKey: 'panel-left-close',
      path: 'themes/d/icons/decorated/panel-left-close.svg',
    })
  })

  it('renders future pack icons instead of silently replacing them with placeholder', () => {
    const wrapper = mount(AdaptiveThemeIcon, {
      props: { name: 'panel-left-close', themeId: 'a', size: 20, ariaLabel: 'Close panel' },
    })
    const image = wrapper.get('img')
    expect(image.attributes('src')).toContain('/themes/a/icons/future/panel-left-close.svg')
    expect(image.attributes('alt')).toBe('Close panel')
    wrapper.unmount()
  })

  it('keeps decorative accessibility authoritative and invalid themes neutral', () => {
    const wrapper = mount(AdaptiveThemeIcon, {
      props: { name: 'settings', themeId: '../d', size: 32, ariaLabel: 'Ignored', decorative: true },
    })
    expect(wrapper.attributes('data-theme-pack')).toBe('a')
    expect(wrapper.attributes('data-icon-variant')).toBe('standard')
    const image = wrapper.get('img')
    expect(image.attributes('aria-hidden')).toBe('true')
    expect(image.attributes('alt')).toBe('')
    expect(image.attributes('role')).toBeUndefined()
    expect(image.attributes('src')).toContain('/themes/a/icons/core/settings.svg')
    wrapper.unmount()
  })

  it('falls back to the trusted AppIcon registry when a packaged asset cannot load', async () => {
    const wrapper = mount(AdaptiveThemeIcon, {
      props: { name: 'home', themeId: 'b', size: 20, ariaLabel: 'Home' },
    })
    await wrapper.get('img').trigger('error')
    const svg = wrapper.get('svg')
    expect(svg.attributes('data-icon-key')).toBe('home')
    expect(svg.attributes('stroke')).toBe('currentColor')
    expect(svg.attributes('aria-label')).toBe('Home')
    wrapper.unmount()
  })
})

// ===========================================================================
// Round 5B 视觉缺陷整改：真实 DOM 布局尺寸（getComputedStyle 等价真实布局断言）
//
// happy-dom 的 getBoundingClientRect() 恒为 0×0（无布局引擎），因此以
// getComputedStyle() 读取“实际应用后的样式”作为等价真实布局断言：
// - 外层容器经 :style="containerStyle" 内联固定为 logicalSize×logicalSize；
// - <img> 以 width/height:100% 填充该固定容器（源码契约），
//   因此在任何父级（含无固定尺寸的 .nav-arrow）都不可能回落为 SVG 固有 300×300。
// ===========================================================================
describe('theme icon real-layout sizing (Round 5B 视觉缺陷整改)', () => {
  const LOGICAL_SIZES = [14, 16, 20, 24, 32, 48] as const

  // 必须 attach 到 document：happy-dom 对未挂载元素的 getComputedStyle 返回空值
  function mountIcon(props: Record<string, unknown>) {
    const wrapper = mount(AdaptiveThemeIcon, { props, attachTo: document.body })
    const el = wrapper.element as HTMLElement
    return { wrapper, el }
  }

  function computedBox(el: HTMLElement) {
    const cs = getComputedStyle(el)
    return {
      width: cs.width,
      height: cs.height,
      minWidth: cs.minWidth,
      minHeight: cs.minHeight,
      flexBasis: cs.flexBasis,
    }
  }

  it('所有 6 档逻辑尺寸下外层容器被固定为 logicalSize×logicalSize，绝不出现 300×300', () => {
    for (const size of LOGICAL_SIZES) {
      const { wrapper, el } = mountIcon({ name: 'home', themeId: 'a', size, decorative: true })
      const box = computedBox(el)
      expect(box.width, `size=${size} width`).toBe(`${size}px`)
      expect(box.height, `size=${size} height`).toBe(`${size}px`)
      expect(box.minWidth, `size=${size} minWidth`).toBe(`${size}px`)
      expect(box.minHeight, `size=${size} minHeight`).toBe(`${size}px`)
      expect(box.flexBasis, `size=${size} flexBasis`).toBe(`${size}px`)
      // 300×300 不可能出现：容器宽度严格等于逻辑尺寸
      expect(box.width).not.toBe('300px')
      expect(box.width).not.toBe('auto')
      expect(el.getAttribute('data-logical-size')).toBe(String(size))
      const img = el.querySelector('img')
      expect(img).not.toBeNull()
      expect(img!.getAttribute('width')).toBe(String(size))
      expect(img!.getAttribute('height')).toBe(String(size))
      wrapper.unmount()
    }
  })

  it('字符串 size 与数字 size 解析为同一固定容器尺寸', () => {
    for (const size of ['14', '20', '24', '48'] as const) {
      const numeric = Number(size)
      const str = mountIcon({ name: 'home', themeId: 'a', size, decorative: true })
      const num = mountIcon({ name: 'home', themeId: 'a', size: numeric, decorative: true })
      expect(computedBox(str.el).width, `size="${size}"`).toBe(`${numeric}px`)
      expect(computedBox(num.el).width, `size=${numeric}`).toBe(`${numeric}px`)
      expect(computedBox(str.el).width).toBe(computedBox(num.el).width)
      str.wrapper.unmount()
      num.wrapper.unmount()
    }
  })

  it('A/B/D 三套主题使用同一固定尺寸规则', () => {
    for (const theme of ['a', 'b', 'd'] as const) {
      const { wrapper, el } = mountIcon({ name: 'home', themeId: theme, size: 20, decorative: true })
      expect(computedBox(el).width, `theme=${theme}`).toBe('20px')
      expect(computedBox(el).height, `theme=${theme}`).toBe('20px')
      expect(computedBox(el).width).not.toBe('300px')
      wrapper.unmount()
    }
  })

  it('普通 .nav-icon / 无固定宽度 .nav-arrow / .nav-icon-import 上下文均不超过逻辑尺寸', () => {
    // 镜像 src/styles/layout/sidebar.scss 的实际布局约束（真实类名 + 关键 inline 约束）
    const contexts: Array<{ cls: string; style: Record<string, string>; size: number; name: string }> = [
      { cls: 'nav-icon', style: { width: '30px', textAlign: 'center' }, size: 20, name: 'home' },
      // .nav-arrow 没有固定宽度——正是曾触发 300×300 的场景
      { cls: 'nav-arrow', style: { minWidth: '20px', display: 'inline-flex', padding: '4px 8px', flexShrink: '0' }, size: 14, name: 'chevron-right' },
      { cls: 'nav-icon-import', style: { width: '30px', height: '30px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }, size: 20, name: 'import' },
    ]
    for (const ctx of contexts) {
      const host = document.createElement('span')
      host.className = ctx.cls
      Object.assign(host.style, ctx.style)
      document.body.appendChild(host)
      const wrapper = mount(AdaptiveThemeIcon, {
        props: { name: ctx.name, themeId: 'a', size: ctx.size, decorative: true },
        attachTo: host,
      })
      const iconEl = wrapper.element as HTMLElement
      expect(iconEl.getAttribute('data-logical-size'), ctx.cls).toBe(String(ctx.size))
      expect(getComputedStyle(iconEl).width, ctx.cls).toBe(`${ctx.size}px`)
      expect(getComputedStyle(iconEl).height, ctx.cls).toBe(`${ctx.size}px`)
      expect(getComputedStyle(iconEl).width, ctx.cls).not.toBe('300px')
      wrapper.unmount()
      host.remove()
    }
  })

  it('回归：图片加载失败后 AppIcon 回退尺寸与逻辑尺寸一致', async () => {
    for (const size of [14, 20, 24, 32] as const) {
      const { wrapper, el } = mountIcon({ name: 'home', themeId: 'd', size, ariaLabel: 'Home' })
      await wrapper.get('img').trigger('error')
      const svg = el.querySelector('svg.app-icon')
      expect(svg, `size=${size}`).not.toBeNull()
      expect(svg!.getAttribute('width')).toBe(String(size))
      expect(svg!.getAttribute('height')).toBe(String(size))
      expect(getComputedStyle(el).width, `size=${size}`).toBe(`${size}px`)
      wrapper.unmount()
    }
  })

  it('img 仍以 100% 填充固定容器（源码契约），容器固定因此不会膨胀为 300×300', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/theme-icons/AdaptiveThemeIcon.vue'), 'utf8')
    expect(src).toMatch(/\.adaptive-theme-icon__asset\s*\{[\s\S]*?width:\s*100%;[\s\S]*?height:\s*100%;/)
    expect(src).toContain(':style="containerStyle"')
    expect(src).toMatch(/flexBasis:\s*px/)
  })
})

describe('theme asset descriptor boundary', () => {
  it('constructs only app-relative paths from whitelist values', () => {
    const descriptor = buildThemeAssetDescriptor({
      themeId: 'd', kind: 'icons', key: 'home', variant: 'compact', extension: 'svg',
    })
    expect(descriptor?.path).toBe('assets/themes/d/icons/home-compact.svg')
    expect(isThemeAssetDescriptor(descriptor)).toBe(true)
    expect(buildThemeAssetDescriptor({ themeId: 'evil', kind: 'icons', key: 'home' })).toBeNull()
    expect(buildThemeAssetDescriptor({ themeId: 'd', kind: 'scripts', key: 'home' })).toBeNull()
    expect(buildThemeAssetDescriptor({ themeId: 'd', kind: 'icons', key: '../home' })).toBeNull()
  })

  it('accepts the complete runtime and future theme-pack icon vocabulary', () => {
    for (const key of ['medicine', 'resource-package', 'package-add'] as const) {
      expect(buildThemeAssetDescriptor({ themeId: 'd', kind: 'icons', key })).not.toBeNull()
    }
    expect(buildThemeAssetDescriptor({ themeId: 'd', kind: 'icons', key: 'not-a-real-icon' })).toBeNull()
  })

  it.each([
    '../assets/themes/d/icons/home.svg',
    '/assets/themes/d/icons/home.svg',
    'C:/assets/themes/d/icons/home.svg',
    'https://example.test/home.svg',
    'data:image/svg+xml,x',
    'javascript:alert(1)',
    'assets/themes/d/script/payload.svg',
    'assets\\themes\\d\\icons\\home.svg',
  ])('rejects unsafe asset path %s', (path) => {
    expect(isSafeThemeAssetPath(path)).toBe(false)
  })

  it('rejects a tampered serialized descriptor', () => {
    const descriptor = buildThemeAssetDescriptor({ themeId: 'a', kind: 'icons', key: 'search' })!
    expect(isThemeAssetDescriptor({ ...descriptor, path: 'https://example.test/search.svg' })).toBe(false)
  })

  it('contains no raw HTML rendering or external SVG injection path', () => {
    const files = [
      'src/components/theme-icons/AdaptiveThemeIcon.vue',
      'src/composables/useLogicalIconVariant.ts',
      'src/utils/themeAssetContract.ts',
      'src/utils/themeRuntime.ts',
    ]
    for (const file of files) {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8')
      expect(source).not.toContain('v-html')
      expect(source).not.toContain('innerHTML')
      expect(source).not.toMatch(/<svg\b/i)
      expect(source).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u)
    }
  })
})
