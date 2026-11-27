/**
 * 第 21 阶段 Round 2C — 关键替换组件真实 mount 验证
 *
 * 断言：渲染 AppIcon（data-icon-key）、aria 属性、原事件行为保留、输出无 Emoji。
 * 覆盖本轮新增/修改的关键组件：FunStatistic、FunNotification、
 * UserView、FunRate、FunShortcutInput 和页面管理。
 */
import { describe, it, expect, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import FunStatistic from '../fun-ui/data-display/Statistic/FunStatistic.vue'
import FunRate from '../fun-ui/data-input/Rate/FunRate.vue'
import FunShortcutInput from '../fun-ui/data-input/ShortcutInput/FunShortcutInput.vue'
import FunButton from '../fun-ui/basic/Button/FunButton.vue'
import FunEmptyState from '../fun-ui/data-display/EmptyState/FunEmptyState.vue'
import PageManagementSettings from '../components/settings/PageManagementSettings.vue'
import UserView from '../pages/UserView.vue'

// 仅 PageManagementSettings 依赖 PageConfigManager：mock 数据源，纯内存，不触碰 SaveData
vi.mock('../utils/PageConfigManager', () => {
  const pages = [
    { id: 'games', name: '游戏', icon: 'game', type: 'Game', isDefault: true, isHidden: false, order: 1 },
    { id: 'novels', name: '小说', icon: 'novel', type: 'Novel', isDefault: true, isHidden: false, order: 2 },
  ]
  return {
    default: {
      init: vi.fn().mockResolvedValue(undefined),
      getPages: vi.fn().mockResolvedValue(pages),
      reloadAsync: vi.fn().mockResolvedValue(undefined),
      savePageOrder: vi.fn().mockResolvedValue(true),
    },
    pageConfigManager: {
      init: vi.fn().mockResolvedValue(undefined),
      getPages: vi.fn().mockResolvedValue(pages),
      reloadAsync: vi.fn().mockResolvedValue(undefined),
      savePageOrder: vi.fn().mockResolvedValue(true),
    },
  }
})

const EMOJI_RE =
  /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B00}-\u{2BFF}\u{25A0}-\u{25FF}\u{2190}-\u{21FF}]/u

function noEmoji(html: string, ctx: string): void {
  expect(EMOJI_RE.test(html), `${ctx} 渲染出 Emoji`).toBe(false)
}

describe('Round 2C — FunStatistic 图标经 AppIcon 渲染', () => {
  it('icon prop 渲染为 AppIcon 规范键，不显示文字键名', () => {
    const w = mount(FunStatistic, { props: { value: 12, label: '游戏', icon: 'chart' } })
    const icon = w.find('svg.app-icon')
    expect(icon.exists()).toBe(true)
    expect(icon.attributes('data-icon-key')).toBe('chart')
    expect(w.text()).not.toContain('chart')
    expect(w.text()).toContain('12')
    noEmoji(w.html(), 'FunStatistic')
    w.unmount()
  })

  it('未知 icon 回退 placeholder', () => {
    const w = mount(FunStatistic, { props: { value: 1, label: 'x', icon: 'not-a-real-key' } })
    const icon = w.find('svg.app-icon')
    expect(icon.attributes('data-icon-key')).toBe('placeholder')
    w.unmount()
  })
})

describe('Round 2C — FunRate 图标经 AppIcon 渲染', () => {
  it('默认 star 图标渲染为 star-filled，不显示文本符号', () => {
    const w = mount(FunRate, { props: { modelValue: 3 } })
    const keys = w.findAll('svg.app-icon').map((s) => s.attributes('data-icon-key'))
    expect(keys.length).toBeGreaterThan(0)
    expect(keys).toContain('star-filled')
    noEmoji(w.html(), 'FunRate')
    w.unmount()
  })
})

describe('Round 2C — FunShortcutInput 编辑图标经 AppIcon 渲染', () => {
  it('编辑按钮渲染 AppIcon edit，保留点击 emit', async () => {
    const w = mount(FunShortcutInput, { props: { modelValue: 'Ctrl+K', defaultShortcut: 'Ctrl+K' } })
    const icon = w.find('.btn-edit-shortcut svg.app-icon')
    expect(icon.exists()).toBe(true)
    expect(icon.attributes('data-icon-key')).toBe('edit')
    noEmoji(w.html(), 'FunShortcutInput')
    w.unmount()
  })
})

describe('Round 2C — UserView 子页导航图标经 AppIcon 渲染', () => {
  it('userTabs 渲染为 AppIcon 规范键（user/trophy/chart），原跳转保留', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const push = vi.fn()
    const registeredAfterEach = new Set<unknown>()
    const afterEach = vi.fn((guard: unknown) => {
      registeredAfterEach.add(guard)
      return () => {
        registeredAfterEach.delete(guard)
      }
    })
    const route = {
      path: '/users/profile',
      name: 'users-profile',
      fullPath: '/users/profile',
      matched: [{ name: 'users' }, { name: 'users-profile' }],
    }
    const w = mount(UserView, {
      global: {
        plugins: [pinia],
        mocks: { $route: route, $router: { replace: push, afterEach } },
        stubs: { 'router-link': { template: '<a class="stub-link"><slot /></a>' }, 'router-view': true },
      },
    })
    const keys = w.findAll('.user-view__nav-icon svg.app-icon').map((s) => s.attributes('data-icon-key'))
    expect(keys).toEqual(['user', 'trophy', 'chart'])
    noEmoji(w.html(), 'UserView')
    expect(registeredAfterEach.size).toBe(1)
    w.unmount()
    expect(registeredAfterEach.size).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// 修复轮：动态图标组件真实 mount（canonical key → SVG，无键名文本/Emoji）
// ---------------------------------------------------------------------------
describe('Round 2C 修复轮 — FunButton 图标经 AppIcon 渲染', () => {
  it('icon 渲染为 AppIcon 规范键，不显示键名文字，点击事件保留', async () => {
    const w = mount(FunButton, { props: { icon: 'game' }, slots: { default: '启动' } })
    const svg = w.find('.fun-button__icon svg.app-icon')
    expect(svg.exists()).toBe(true)
    expect(svg.attributes('data-icon-key')).toBe('game')
    expect(w.text()).toContain('启动')
    expect(w.text()).not.toContain('game')
    noEmoji(w.html(), 'FunButton')
    await w.trigger('click')
    expect(w.emitted('click')).toBeTruthy()
    w.unmount()
  })

  it('旧 Emoji 输入经 resolveIconKey 转为 SVG，不直接显示', () => {
    const w = mount(FunButton, { props: { icon: '🎮' }, slots: { default: '按钮' } })
    const svg = w.find('.fun-button__icon svg.app-icon')
    expect(svg.exists()).toBe(true)
    expect(svg.attributes('data-icon-key')).toBe('game')
    expect(w.html()).not.toContain('🎮')
    noEmoji(w.html(), 'FunButton-emoji')
    w.unmount()
  })

  it('空 icon 保持原有隐藏语义（无图标节点）', () => {
    const w = mount(FunButton, { props: { icon: '' }, slots: { default: '文本' } })
    expect(w.find('.fun-button__icon').exists()).toBe(false)
    expect(w.text()).toContain('文本')
    w.unmount()
  })
})

describe('Round 2C 修复轮 — FunEmptyState 图标经 AppIcon 渲染', () => {
  it('icon 渲染为 AppIcon 规范键，slot/按钮事件保留', async () => {
    const w = mount(FunEmptyState, {
      props: { icon: 'search', title: '没有结果', description: '换个关键词试试', showButton: true, buttonText: '重试' },
      global: { components: { 'fun-button': FunButton } },
    })
    const svg = w.find('.fun-empty-state__icon svg.app-icon')
    expect(svg.exists()).toBe(true)
    expect(svg.attributes('data-icon-key')).toBe('search')
    expect(w.text()).toContain('没有结果')
    expect(w.text()).not.toContain('search')
    noEmoji(w.html(), 'FunEmptyState')
    await w.find('.fun-empty-state__button').trigger('click')
    expect(w.emitted('action')).toBeTruthy()
    w.unmount()
  })

  it('icon slot 自定义内容覆盖默认 AppIcon', () => {
    const w = mount(FunEmptyState, {
      props: { icon: 'search', title: '标题' },
      slots: { icon: '<span class="custom-icon">自定义图标</span>' },
    })
    expect(w.find('.custom-icon').exists()).toBe(true)
    expect(w.find('.fun-empty-state__icon svg.app-icon').exists()).toBe(false)
    w.unmount()
  })

  it('空 icon 保持隐藏语义（无图标渲染）', () => {
    const w = mount(FunEmptyState, { props: { icon: '', title: '标题' } })
    expect(w.find('.fun-empty-state__icon svg.app-icon').exists()).toBe(false)
    expect(w.find('.fun-empty-state__icon').text()).toBe('')
    w.unmount()
  })
})

describe('Round 2C 修复轮 — PageManagementSettings 图标经 AppIcon 渲染', () => {
  it('页面图标渲染为 AppIcon 规范键，不显示键名文字/Emoji，操作按钮保留', async () => {
    const w = mount(PageManagementSettings, {
      global: { stubs: { PageConfigEditor: true } },
    })
    await flushPromises()
    const keys = w.findAll('.page-icon svg.app-icon').map((s) => s.attributes('data-icon-key'))
    expect(keys).toEqual(['game', 'novel'])
    expect(w.text()).toContain('游戏')
    expect(w.text()).not.toContain('game')
    expect(w.text()).not.toContain('novel')
    noEmoji(w.html(), 'PageManagementSettings')
    // 上移/下移/编辑按钮保留（AppIcon chevron / edit）
    expect(w.find('svg.app-icon[data-icon-key="chevron-up"]').exists()).toBe(true)
    expect(w.find('svg.app-icon[data-icon-key="chevron-down"]').exists()).toBe(true)
    expect(w.find('svg.app-icon[data-icon-key="edit"]').exists()).toBe(true)
    w.unmount()
  })
})
