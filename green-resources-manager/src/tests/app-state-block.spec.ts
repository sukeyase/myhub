/**
 * AppStateBlock 组件测试（第 21 阶段 Round 4A）
 *
 * 覆盖：
 *   - loading / error / empty 三态（role 语义 + 默认图标）
 *   - error 状态重试动作只执行一次（每次点击 emit 一次 action）
 *   - 不输出 Emoji
 *   - title / description 用文本插值渲染，不把任意字符串当作 HTML/SVG 输出
 *   - busy 时动作按钮禁用（防重复提交）
 *   - 浅色/深色/custom 模式下只使用语义令牌（样式无硬编码色）
 */
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import AppStateBlock from '../components/common/AppStateBlock.vue'

const EMOJI_RE =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B50}\u{2B55}\u{2764}\u{2702}-\u{27B0}\u{1F000}-\u{1F02F}\u{1F0A0}-\u{1F0FF}\u{1F100}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}]/u

function blockOf(wrapper: any) {
  return wrapper.get('.app-state-block')
}

describe('AppStateBlock 三种状态', () => {
  it('loading：role=status + spinner 图标（AppIcon 装饰，aria-hidden）', () => {
    const w = mount(AppStateBlock, {
      props: { state: 'loading', description: '搜索中…' },
    })
    const root = blockOf(w)
    expect(root.attributes('role')).toBe('status')
    expect(root.classes()).toContain('app-state-block--loading')
    const icon = w.find('svg.app-icon')
    expect(icon.exists()).toBe(true)
    expect(icon.attributes('data-icon-key')).toBe('spinner')
    expect(icon.attributes('aria-hidden')).toBe('true')
    expect(w.text()).toContain('搜索中…')
    w.unmount()
  })

  it('error：role=alert + x-circle 图标', () => {
    const w = mount(AppStateBlock, {
      props: { state: 'error', title: '数据库正忙' },
    })
    const root = blockOf(w)
    expect(root.attributes('role')).toBe('alert')
    expect(root.classes()).toContain('app-state-block--error')
    expect(w.find('svg.app-icon').attributes('data-icon-key')).toBe('x-circle')
    expect(w.text()).toContain('数据库正忙')
    w.unmount()
  })

  it('empty：role=status + folder-open 图标 + 可选标题', () => {
    const w = mount(AppStateBlock, {
      props: { state: 'empty', title: '未找到匹配的结果' },
    })
    const root = blockOf(w)
    expect(root.attributes('role')).toBe('status')
    expect(root.classes()).toContain('app-state-block--empty')
    expect(w.find('svg.app-icon').attributes('data-icon-key')).toBe('folder-open')
    expect(w.text()).toContain('未找到匹配的结果')
    w.unmount()
  })

  it('icon prop 可覆盖默认状态图标', () => {
    const w = mount(AppStateBlock, {
      props: { state: 'error', icon: 'warning', title: '错误' },
    })
    expect(w.find('svg.app-icon').attributes('data-icon-key')).toBe('warning')
    w.unmount()
  })
})

describe('AppStateBlock 重试动作', () => {
  it('error 状态点击重试按钮恰好 emit 一次 action', async () => {
    const w = mount(AppStateBlock, {
      props: { state: 'error', title: '出错', actionLabel: '重试' },
    })
    const btn = w.find('button.app-state-block__action')
    expect(btn.exists()).toBe(true)
    expect(btn.text()).toBe('重试')
    await btn.trigger('click')
    await btn.trigger('click')
    expect(w.emitted('action')).toHaveLength(2) // 每次点击恰好一次
    w.unmount()
  })

  it('busy 时动作按钮禁用（点击不触发）', async () => {
    const w = mount(AppStateBlock, {
      props: { state: 'error', title: '出错', actionLabel: '重试', busy: true },
    })
    const btn = w.find('button.app-state-block__action')
    expect(btn.attributes('disabled')).toBeDefined()
    await btn.trigger('click')
    expect(w.emitted('action')).toBeUndefined()
    w.unmount()
  })

  it('loading / empty 无 actionLabel 时不渲染重试按钮', () => {
    const w = mount(AppStateBlock, { props: { state: 'empty', title: '无' } })
    expect(w.find('button.app-state-block__action').exists()).toBe(false)
    w.unmount()
  })
})

describe('AppStateBlock 安全与可访问性', () => {
  it('不输出任何 Emoji', () => {
    const w = mount(AppStateBlock, {
      props: { state: 'error', title: '错误', description: '请重试', actionLabel: '重试' },
    })
    expect(EMOJI_RE.test(w.html())).toBe(false)
    w.unmount()
  })

  it('title/description 中未知字符串不作为 HTML/SVG 渲染（文本插值）', () => {
    const payload = '<img src=x onerror=alert(1)><svg><script>evil</script></svg>'
    const w = mount(AppStateBlock, {
      props: { state: 'error', title: payload, description: payload },
    })
    expect(w.find('img').exists()).toBe(false)
    expect(w.find('svg').exists()).toBe(true) // 仅 AppIcon 的 svg
    expect(w.find('script').exists()).toBe(false)
    expect(w.text()).toContain('onerror=alert(1)') // 原样作为文本
    w.unmount()
  })
})

describe('AppStateBlock 语义令牌（浅色/深色/custom 共用）', () => {
  it('scoped 样式不包含硬编码颜色，只引用设计令牌', () => {
    const src = readFileSync(
      resolve(process.cwd(), 'src', 'components', 'common', 'AppStateBlock.vue'),
      'utf-8',
    )
    const style = src.slice(src.indexOf('<style scoped>'), src.indexOf('</style>'))
    expect(style).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(style).not.toMatch(/rgba?\(/)
    expect(style).toMatch(/var\(--/)
  })
})
