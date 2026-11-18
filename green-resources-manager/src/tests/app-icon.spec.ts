/**
 * AppIcon 组件测试（第 21 阶段 Round 2A）
 *
 * 覆盖：已知键渲染、未知键回退 placeholder、decorative aria-hidden、
 * label 可访问名、非法 size 回退、不使用 v-html、不渲染原始 Emoji 文本。
 */
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import AppIcon from '../components/common/AppIcon.vue'
import { setIconRenderingEnabled, isIconRenderingEnabled } from '../utils/iconRegistry'

const EMOJI_RE =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B50}\u{2B55}\u{2764}\u{2702}-\u{27B0}\u{1F000}-\u{1F02F}\u{1F0A0}-\u{1F0FF}\u{1F100}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}]/u

describe('AppIcon 渲染', () => {
  it('已知键渲染正确 SVG', () => {
    const w = mount(AppIcon, { props: { name: 'home' } })
    const svg = w.find('svg')
    expect(svg.exists()).toBe(true)
    expect(svg.attributes('viewBox')).toBe('0 0 24 24')
    expect(svg.attributes('data-icon-key')).toBe('home')
    expect(svg.classes()).toContain('app-icon--home')
    expect(svg.find('path').exists()).toBe(true)
    expect(svg.attributes('width')).toBe('20') // 默认尺寸
    w.unmount()
  })

  it('未知键渲染 placeholder（不抛错）', () => {
    const w = mount(AppIcon, { props: { name: 'definitely-not-a-real-icon' } })
    const svg = w.find('svg')
    expect(svg.attributes('data-icon-key')).toBe('placeholder')
    expect(svg.classes()).toContain('app-icon--placeholder')
    w.unmount()
  })

  it('null / undefined / 空串 name 也回退 placeholder', () => {
    for (const name of [null, undefined, '', 0]) {
      const w = mount(AppIcon, { props: { name: name as unknown as string } })
      expect(w.find('svg').attributes('data-icon-key')).toBe('placeholder')
      w.unmount()
    }
  })

  it('decorative 的 aria-hidden 正确', () => {
    const w = mount(AppIcon, { props: { name: 'home', decorative: true } })
    expect(w.attributes('aria-hidden')).toBe('true')
    expect(w.attributes('role')).toBeUndefined()
    w.unmount()
  })

  it('默认（无 label / 非 decorative）也 aria-hidden', () => {
    const w = mount(AppIcon, { props: { name: 'home' } })
    expect(w.attributes('aria-hidden')).toBe('true')
    w.unmount()
  })

  it('有 label 时可访问名称正确', () => {
    const w = mount(AppIcon, { props: { name: 'trash', label: '删除' } })
    expect(w.attributes('role')).toBe('img')
    expect(w.attributes('aria-label')).toBe('删除')
    expect(w.attributes('aria-hidden')).toBeUndefined()
    w.unmount()
  })

  it('decorative=true 且传入 label：必须 aria-hidden，不得输出 role/aria-label', () => {
    const w = mount(AppIcon, { props: { name: 'home', decorative: true, label: '不应出现' } })
    expect(w.attributes('aria-hidden')).toBe('true')
    expect(w.attributes('role')).toBeUndefined()
    expect(w.attributes('aria-label')).toBeUndefined()
    w.unmount()
  })

  it('decorative=true 且调用方 attrs 带 aria-label：调用方不得覆盖', () => {
    const w = mount(AppIcon, {
      props: { name: 'home', decorative: true },
      attrs: { 'aria-label': 'caller-label', role: 'link' },
    })
    expect(w.attributes('aria-hidden')).toBe('true')
    expect(w.attributes('role')).toBeUndefined()
    expect(w.attributes('aria-label')).toBeUndefined()
    w.unmount()
  })

  it('合法 size：数字 / 预定义尺寸键', () => {
    const w = mount(AppIcon, { props: { name: 'home', size: 32 } })
    expect(w.attributes('width')).toBe('32')
    expect(w.attributes('height')).toBe('32')
    w.unmount()
    const w2 = mount(AppIcon, { props: { name: 'home', size: 'xl' } })
    expect(w2.attributes('width')).toBe('24')
    w2.unmount()
    const w3 = mount(AppIcon, { props: { name: 'home', size: '16' } })
    expect(w3.attributes('width')).toBe('16')
    w3.unmount()
  })

  it('非法 size 回退默认', () => {
    for (const size of ['huge', '-5', 0, -3, 'abc', 'Infinity']) {
      const w = mount(AppIcon, { props: { name: 'home', size: size as unknown as number } })
      expect(w.attributes('width'), `size=${size}`).toBe('20')
      expect(w.attributes('height'), `size=${size}`).toBe('20')
      w.unmount()
    }
  })

  it('class/style 常规透传', () => {
    const w = mount(AppIcon, {
      props: { name: 'home' },
      attrs: { class: 'my-icon', style: 'color: red;' },
    })
    expect(w.classes()).toContain('my-icon')
    expect(w.classes()).toContain('app-icon')
    expect(w.attributes('style')).toContain('color: red')
    w.unmount()
  })

  it('恶意/冲突 attrs 不透传：内部属性不可覆盖，危险内容不进入输出', () => {
    const evilInner = '<script>alert(1)</script><img src=x onerror=alert(1)>'
    const w = mount(AppIcon, {
      props: { name: 'home' },
      attrs: {
        innerHTML: evilInner,
        textContent: 'evil text',
        viewBox: '0 0 1 1',
        fill: 'red',
        stroke: 'blue',
        'stroke-width': '99',
        'data-icon-key': 'evil-key',
        role: 'link',
        'aria-hidden': 'false',
        'aria-label': 'evil-label',
        href: 'http://evil.example/x.svg',
        'xlink:href': 'http://evil.example/y.svg',
        src: 'http://evil.example/z.png',
        onclick: () => { throw new Error('should not fire') },
      },
    })
    const svg = w.find('svg')
    // 可信 path 节点仍在
    expect(svg.find('path').exists()).toBe(true)
    // 组件内部属性未被覆盖
    expect(svg.attributes('viewBox')).toBe('0 0 24 24')
    expect(svg.attributes('fill')).toBe('none') // stroke 模式
    expect(svg.attributes('stroke')).toBe('currentColor')
    expect(svg.attributes('stroke-width')).toBe('1.8')
    expect(svg.attributes('data-icon-key')).toBe('home')
    expect(svg.attributes('aria-hidden')).toBe('true')
    expect(svg.attributes('role')).toBeUndefined()
    expect(svg.attributes('aria-label')).toBeUndefined()
    // 危险内容未进入输出
    expect(svg.attributes('href')).toBeUndefined()
    expect(svg.attributes('src')).toBeUndefined()
    expect(svg.attributes('xlink:href')).toBeUndefined()
    expect(svg.attributes('innerHTML')).toBeUndefined()
    expect(svg.attributes('onclick')).toBeUndefined()
    expect(w.html()).not.toContain('<script')
    expect(w.html()).not.toContain('evil text')
    expect(w.text()).not.toContain('evil')
    w.unmount()
  })

  it('data-testid 明确白名单透传', () => {
    const w = mount(AppIcon, { props: { name: 'home' }, attrs: { 'data-testid': 'home-icon' } })
    expect(w.attributes('data-testid')).toBe('home-icon')
    w.unmount()
  })

  it('不渲染原始 Emoji 文本（未知 Emoji → placeholder SVG）', () => {
    const w = mount(AppIcon, { props: { name: '🚀' } })
    const svg = w.find('svg')
    expect(svg.attributes('data-icon-key')).toBe('placeholder')
    // 文本内容不含任何 Emoji（placeholder 由 path 节点构成，不是字符）
    expect(EMOJI_RE.test(w.text())).toBe(false)
    expect(w.text()).not.toContain('🚀')
    w.unmount()
  })

  it('组件源不使用 v-html', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/common/AppIcon.vue'), 'utf8')
    expect(src).not.toContain('v-html')
    expect(src).not.toContain('innerHTML')
  })

  it('渲染开关：默认启用；关闭时回退 placeholder（绝不输出 Emoji）', () => {
    expect(isIconRenderingEnabled()).toBe(true)
    const on = mount(AppIcon, { props: { name: 'home' } })
    expect(on.find('svg').attributes('data-icon-key')).toBe('home')
    on.unmount()

    setIconRenderingEnabled(false)
    try {
      expect(isIconRenderingEnabled()).toBe(false)
      const off = mount(AppIcon, { props: { name: 'home' } })
      expect(off.find('svg').attributes('data-icon-key')).toBe('placeholder')
      expect(off.text()).not.toContain('🏠')
      expect(EMOJI_RE.test(off.html())).toBe(false)
      off.unmount()
    } finally {
      setIconRenderingEnabled(true)
    }
    expect(isIconRenderingEnabled()).toBe(true)
  })
})
