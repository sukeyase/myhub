import { mount, type VueWrapper } from '@vue/test-utils'
import i18n from '../../locales'
import { beforeEach, afterEach, describe, expect, it } from 'vitest'
import AppSearchField from '../../components/common/AppSearchField.vue'
import MessageFilterBar from '../../components/message-center/MessageFilterBar.vue'

const tabs = [
  { type: 'all', label: '全部', icon: 'clipboard', count: 128 },
  { type: 'success', label: '成功', icon: 'check-circle', count: 100 },
  { type: 'error', label: '错误', icon: 'x-circle', count: 20 },
  { type: 'warning', label: '警告', icon: 'warning', count: 8 },
  { type: 'info', label: '信息', icon: 'messages', count: 0 },
]

const mountedWrappers: VueWrapper[] = []

function mountFilterBar(activeTab = 'all', searchQuery = '', filterTabs = tabs) {
  const wrapper = mount(MessageFilterBar, {
    props: { tabs: filterTabs, activeTab, searchQuery },
    global: {
      stubs: {
        AppIcon: {
          props: ['name', 'size'],
          template: '<span :data-icon="name" :data-size="size" aria-hidden="true"></span>',
        },
      },
    },
  })
  mountedWrappers.push(wrapper)
  return wrapper
}

const initialLocale = i18n.global.locale.value
beforeEach(() => { i18n.global.locale.value = 'zh-CN' })

afterEach(() => {
  i18n.global.locale.value = initialLocale
  for (const wrapper of mountedWrappers.splice(0)) wrapper.unmount()
})

describe('MessageFilterBar', () => {
  it('renders each filter count and exposes the selected filter state', () => {
    const wrapper = mountFilterBar('warning')

    expect(wrapper.get('[role="group"]').attributes('aria-label')).toBe('按消息类型筛选')
    const buttons = wrapper.findAll('button.app-segmented__option')
    expect(buttons).toHaveLength(5)
    expect(buttons.map((button) => button.get('span:not([aria-hidden]):not(.app-segmented__count)').text())).toEqual([
      '全部',
      '成功',
      '错误',
      '警告',
      '信息',
    ])
    expect(buttons.map((button) => button.get('.app-segmented__count').text())).toEqual([
      '(128)',
      '(100)',
      '(20)',
      '(8)',
      '(0)',
    ])
    expect(buttons.map((button) => button.attributes('aria-pressed'))).toEqual([
      'false',
      'false',
      'false',
      'true',
      'false',
    ])
    expect(buttons.every((button) => button.attributes('type') === 'button')).toBe(true)

    const search = wrapper.get('input.search-input')
    expect(search.attributes('aria-label')).toBe('搜索消息内容')
    expect(search.attributes('placeholder')).toBe('搜索消息内容...')
  })

  it('uses the real shared search field and keeps its clear control hidden', () => {
    const wrapper = mountFilterBar('all', '已有搜索内容')
    const field = wrapper.getComponent(AppSearchField)

    expect(field.props()).toMatchObject({
      ariaLabel: '搜索消息内容',
      clearLabel: '清空搜索内容',
      inputClass: 'search-input',
      leadingIconClass: 'search-icon',
      modelValue: '已有搜索内容',
      placeholder: '搜索消息内容...',
      showClear: false,
    })
    expect(wrapper.get('input.search-input').classes()).toContain('app-search-field__input')
    expect(wrapper.find('.app-search-field__clear').exists()).toBe(false)
    expect(wrapper.findAll('input')).toHaveLength(1)
  })

  it('keeps a long filter name available with its count in the accessible name', () => {
    const label = '这个很长的消息筛选名称需要完整保留给辅助技术读取'
    const wrapper = mountFilterBar('all', '', [{ ...tabs[0]!, label }])
    const button = wrapper.get('button.app-segmented__option')

    expect(button.get('span:not([aria-hidden]):not(.app-segmented__count)').text()).toBe(label)
    expect(button.attributes('aria-label')).toBe(`${label}（128）`)
  })

  it('passes the existing 16px size to each AppIcon instance', () => {
    const wrapper = mountFilterBar()
    const icons = wrapper.findAll('[data-icon]')

    expect(icons).toHaveLength(6)
    expect(icons.map(icon => icon.attributes('data-size'))).toEqual(['14', '14', '14', '14', '14', '16'])
  })

  it('renders updated counts from the controlled filter options', async () => {
    const wrapper = mountFilterBar()
    const updatedTabs = tabs.map((tab) => tab.type === 'all' ? { ...tab, count: 129 } : tab)

    await wrapper.setProps({ tabs: updatedTabs })

    expect(wrapper.findAll('.app-segmented__count')[0]!.text()).toBe('(129)')
  })

  it('emits a selected filter and reflects the controlled value', async () => {
    const wrapper = mountFilterBar()
    const warningButton = wrapper.findAll('button.app-segmented__option')
      .find((button) => button.get('span:not([aria-hidden]):not(.app-segmented__count)').text() === '警告')!

    await warningButton.trigger('click')
    expect(wrapper.emitted('update:activeTab')).toEqual([['warning']])

    await wrapper.setProps({ activeTab: 'warning' })
    expect(warningButton.attributes('aria-pressed')).toBe('true')
  })

  it('emits search text changes while keeping the input controlled by its prop', async () => {
    const wrapper = mountFilterBar('all', '原查询')
    const search = wrapper.get('input.search-input')

    expect((search.element as HTMLInputElement).value).toBe('原查询')
    await search.setValue('索引整理')
    expect(wrapper.emitted('update:searchQuery')).toEqual([['索引整理']])

    await wrapper.setProps({ searchQuery: '最新查询' })
    expect((search.element as HTMLInputElement).value).toBe('最新查询')
    expect(wrapper.emitted('update:searchQuery')).toHaveLength(1)
  })

  it('does not emit intermediate IME composition text and emits once at composition end', async () => {
    const wrapper = mountFilterBar()
    const input = wrapper.get('input.search-input')
    const inputElement = input.element as HTMLInputElement

    await input.trigger('compositionstart')
    inputElement.value = '拼音'
    await input.trigger('input')
    expect(wrapper.emitted('update:searchQuery')).toBeUndefined()

    await input.trigger('compositionend')
    expect(wrapper.emitted('update:searchQuery')).toEqual([['拼音']])

    inputElement.value = '正常输入'
    await input.trigger('input')
    expect(wrapper.emitted('update:searchQuery')).toEqual([['拼音'], ['正常输入']])
  })
})
