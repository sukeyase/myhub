/**
 * AppChip 组件测试（第 21 阶段 Round 4A）
 *
 * 覆盖：
 *   - 默认（span）非交互展示语义
 *   - button 语义：原生按钮、type=button、键盘可聚焦、click 事件
 *   - active：aria-pressed（button）/ aria-current（span）+ check 指示图标（非纯颜色提示）
 *   - disabled：disabled 属性（button）/ aria-disabled（span），点击不触发
 *   - 语义色调（tone）映射
 *   - 不输出 Emoji
 *   - 样式只引用语义令牌；:focus-visible 键盘焦点样式存在
 */
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import AppChip from '../components/common/AppChip.vue'

const EMOJI_RE =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B50}\u{2B55}\u{2764}\u{2702}-\u{27B0}\u{1F000}-\u{1F02F}\u{1F0A0}-\u{1F0FF}\u{1F100}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}]/u

describe('AppChip 默认（span 非交互展示）', () => {
  it('默认渲染 span，无 button 语义', () => {
    const w = mount(AppChip, { slots: { default: '可用' } })
    const root = w.get('.app-chip')
    expect(root.element.tagName).toBe('SPAN')
    expect(w.text()).toContain('可用')
    w.unmount()
  })

  it('tone 映射到语义类（success/warning/error/info/primary/default）', () => {
    for (const tone of ['default', 'primary', 'success', 'warning', 'error', 'info'] as const) {
      const w = mount(AppChip, { props: { tone }, slots: { default: 'x' } })
      expect(w.get('.app-chip').classes()).toContain(`app-chip--${tone}`)
      w.unmount()
    }
  })

  it('未知 tone 回退 default，不注入任意类', () => {
    const w = mount(AppChip, { props: { tone: 'evil-tone' as any }, slots: { default: 'x' } })
    const cls = w.get('.app-chip').classes()
    expect(cls).toContain('app-chip--default')
    expect(cls).not.toContain('app-chip--evil-tone')
    w.unmount()
  })
})

describe('AppChip button 语义与键盘', () => {
  it('as="button" 渲染原生 button[type=button]（可 Tab 聚焦、Enter/Space 激活）', () => {
    const w = mount(AppChip, { props: { as: 'button' }, slots: { default: '筛选' } })
    const btn = w.get('button.app-chip')
    expect(btn.attributes('type')).toBe('button')
    expect(w.text()).toContain('筛选')
    w.unmount()
  })

  it('点击 emit 恰好一次 click', async () => {
    const w = mount(AppChip, { props: { as: 'button' }, slots: { default: '筛选' } })
    await w.get('button').trigger('click')
    await w.get('button').trigger('click')
    expect(w.emitted('click')).toHaveLength(2)
    w.unmount()
  })

  it('span 非交互：点击不 emit click', async () => {
    const w = mount(AppChip, { slots: { default: '可用' } })
    await w.get('.app-chip').trigger('click')
    expect(w.emitted('click')).toBeUndefined()
    w.unmount()
  })

  it('focus-visible 键盘焦点样式存在', () => {
    const src = readFileSync(
      resolve(process.cwd(), 'src', 'components', 'common', 'AppChip.vue'),
      'utf-8',
    )
    expect(src).toMatch(/:focus-visible/)
  })
})

describe('AppChip active / disabled 语义', () => {
  it('button active：aria-pressed=true + check 指示图标（非纯颜色提示）', () => {
    const w = mount(AppChip, { props: { as: 'button', active: true }, slots: { default: '已选' } })
    const btn = w.get('button.app-chip')
    expect(btn.attributes('aria-pressed')).toBe('true')
    expect(btn.classes()).toContain('app-chip--active')
    const check = w.find('svg.app-icon[data-icon-key="check"]')
    expect(check.exists()).toBe(true)
    w.unmount()
  })

  it('span active：aria-current=true + check 指示图标', () => {
    const w = mount(AppChip, { props: { active: true }, slots: { default: '当前' } })
    const chip = w.get('.app-chip')
    expect(chip.attributes('aria-current')).toBe('true')
    expect(chip.classes()).toContain('app-chip--active')
    expect(w.find('svg.app-icon[data-icon-key="check"]').exists()).toBe(true)
    w.unmount()
  })

  it('非 active 不输出 check 指示图标（颜色之外无多余装饰）', () => {
    const w = mount(AppChip, { slots: { default: '可用' } })
    expect(w.find('svg.app-icon[data-icon-key="check"]').exists()).toBe(false)
    w.unmount()
  })

  it('button disabled：disabled 属性 + 点击不 emit', async () => {
    const w = mount(AppChip, { props: { as: 'button', disabled: true }, slots: { default: '禁用' } })
    const btn = w.get('button.app-chip')
    expect(btn.attributes('disabled')).toBeDefined()
    expect(btn.classes()).toContain('app-chip--disabled')
    await btn.trigger('click')
    expect(w.emitted('click')).toBeUndefined()
    w.unmount()
  })

  it('span disabled：aria-disabled=true', () => {
    const w = mount(AppChip, { props: { disabled: true }, slots: { default: '不可用' } })
    const chip = w.get('.app-chip')
    expect(chip.attributes('aria-disabled')).toBe('true')
    expect(chip.classes()).toContain('app-chip--disabled')
    w.unmount()
  })
})

describe('AppChip 安全与令牌', () => {
  it('不输出任何 Emoji', () => {
    const w = mount(AppChip, {
      props: { as: 'button', active: true },
      slots: { default: '标签' },
    })
    expect(EMOJI_RE.test(w.html())).toBe(false)
    w.unmount()
  })

  it('scoped 样式只引用语义令牌，无硬编码颜色', () => {
    const src = readFileSync(
      resolve(process.cwd(), 'src', 'components', 'common', 'AppChip.vue'),
      'utf-8',
    )
    const style = src.slice(src.indexOf('<style scoped>'), src.indexOf('</style>'))
    expect(style).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(style).not.toMatch(/rgba?\(/)
    expect(style).toMatch(/var\(--/)
  })
})
