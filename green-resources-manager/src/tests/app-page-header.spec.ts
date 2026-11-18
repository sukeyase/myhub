/**
 * AppPageHeader 组件测试（第 21 阶段 Round 4A）
 *
 * 覆盖：
 *   - 标题 / 描述渲染
 *   - 左侧可选图标（AppIcon，装饰 aria-hidden）
 *   - 右侧 actions 插槽
 *   - title/description 文本插值渲染（不把未知字符串当作 HTML/SVG）
 *   - 不输出 Emoji
 *   - 样式只引用语义令牌（浅色/深色/custom 共用），窄窗口可换行
 */
import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { h } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import AppPageHeader from '../components/common/AppPageHeader.vue'

const EMOJI_RE =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B50}\u{2B55}\u{2764}\u{2702}-\u{27B0}\u{1F000}-\u{1F02F}\u{1F0A0}-\u{1F0FF}\u{1F100}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}]/u

describe('AppPageHeader 标题/描述/图标', () => {
  it('渲染标题与描述', () => {
    const w = mount(AppPageHeader, {
      props: { title: '主页', description: '欢迎页面' },
    })
    expect(w.get('h1.app-page-header__title').text()).toBe('主页')
    expect(w.get('.app-page-header__title-text').text()).toBe('主页')
    expect(w.get('p.app-page-header__desc').text()).toBe('欢迎页面')
    expect(w.get('.app-page-header__desc-text').text()).toBe('欢迎页面')
    w.unmount()
  })

  it('sceneReadable 默认为关闭，显式启用和关闭只切换modifier', async () => {
    const w = mount(AppPageHeader, {
      props: { title: '最近浏览', description: '最近访问的资源' },
    })
    const title = w.get('h1.app-page-header__title').element
    const description = w.get('p.app-page-header__desc').element
    type AppPageHeaderProps = {
      title: string
      description: string
      icon: string
      sceneReadable: boolean
    }

    expect((w.props() as AppPageHeaderProps).sceneReadable).toBe(false)
    expect(w.classes()).not.toContain('app-page-header--scene-readable')

    await w.setProps({ sceneReadable: true })
    expect((w.props() as AppPageHeaderProps).sceneReadable).toBe(true)
    expect(w.classes()).toContain('app-page-header--scene-readable')
    expect(w.get('h1.app-page-header__title').element).toBe(title)
    expect(w.get('p.app-page-header__desc').element).toBe(description)

    await w.setProps({ sceneReadable: false })
    expect(w.classes()).not.toContain('app-page-header--scene-readable')
    w.unmount()
  })

  it('icon 渲染为 AppIcon（装饰，aria-hidden）', () => {
    const w = mount(AppPageHeader, {
      props: { title: '主页', icon: 'home' },
    })
    const icon = w.find('svg.app-icon')
    expect(icon.exists()).toBe(true)
    expect(icon.attributes('data-icon-key')).toBe('home')
    expect(icon.attributes('aria-hidden')).toBe('true')
    w.unmount()
  })

  it('无 description 时不渲染描述节点', () => {
    const w = mount(AppPageHeader, { props: { title: '主页' } })
    expect(w.find('.app-page-header__desc').exists()).toBe(false)
    w.unmount()
  })
})

describe('AppPageHeader actions 插槽', () => {
  it('actions 插槽内容渲染在右侧', () => {
    const w = mount(AppPageHeader, {
      props: { title: '主页' },
      slots: {
        actions: '<button class="header-action">修复索引</button>',
      },
    })
    const actions = w.find('.app-page-header__actions')
    expect(actions.exists()).toBe(true)
    expect(actions.find('button.header-action').exists()).toBe(true)
    expect(actions.text()).toContain('修复索引')
    w.unmount()
  })

  it('actions 插槽点击仍只触发一次', async () => {
    const onAction = vi.fn()
    const w = mount(AppPageHeader, {
      props: { title: '主页', sceneReadable: true },
      slots: {
        actions: () => h('button', { class: 'header-action', onClick: onAction }, '修复索引'),
      },
    })

    await w.get('button.header-action').trigger('click')
    expect(onAction).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it('无 actions 插槽时不渲染 actions 容器', () => {
    const w = mount(AppPageHeader, { props: { title: '主页' } })
    expect(w.find('.app-page-header__actions').exists()).toBe(false)
    w.unmount()
  })
})

describe('AppPageHeader 安全与令牌', () => {
  it('title/description 未知字符串不作为 HTML/SVG 渲染', () => {
    const payload = '<img src=x onerror=alert(1)>'
    const w = mount(AppPageHeader, { props: { title: payload, description: payload } })
    expect(w.find('img').exists()).toBe(false)
    expect(w.get('.app-page-header__title-text').text()).toBe(payload)
    expect(w.get('.app-page-header__desc-text').text()).toBe(payload)
    w.unmount()
  })

  it('不输出任何 Emoji', () => {
    const w = mount(AppPageHeader, {
      props: { title: '主页', description: '描述' },
      slots: { actions: '<button>动作</button>' },
    })
    expect(EMOJI_RE.test(w.html())).toBe(false)
    w.unmount()
  })

  it('scoped 样式只引用语义令牌（含 flex-wrap 换行），无硬编码颜色', () => {
    const src = readFileSync(
      resolve(process.cwd(), 'src', 'components', 'common', 'AppPageHeader.vue'),
      'utf-8',
    )
    const style = src.slice(src.indexOf('<style scoped>'), src.indexOf('</style>'))
    expect(style).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(style).not.toMatch(/rgba?\(/)
    expect(style).toMatch(/flex-wrap:\s*wrap/)
    expect(style).toMatch(/overflow-wrap:\s*anywhere/)
    expect(style).toMatch(/var\(--/)
  })
})
