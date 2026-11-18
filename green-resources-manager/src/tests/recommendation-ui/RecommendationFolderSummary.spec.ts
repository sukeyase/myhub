/**
 * RecommendationFolderSummary 测试（Phase 19 Round 2，测试矩阵文件夹摘要）
 *
 * 覆盖：初始折叠 / 展开渲染成员 / memberCount 正确。
 * 隔离：仅挂载组件 + 生产 i18n，无 IPC/数据库。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import i18n, { setLanguage, getCurrentLanguage } from '../../locales'
import RecommendationFolderSummary from '../../components/recommendation/RecommendationFolderSummary.vue'

const originalLanguage = getCurrentLanguage()

beforeEach(() => { setLanguage('zh-CN') })
afterEach(() => { setLanguage(originalLanguage); vi.restoreAllMocks() })

const members = [
  { resourceType: 'games', resourceId: 'a', name: '游戏A', role: 'gallery' },
  { resourceType: 'games', resourceId: 'b', name: '游戏B', role: 'gallery' },
  { resourceType: 'games', resourceId: 'c', name: '游戏C', role: 'main' },
]

describe('RecommendationFolderSummary 渲染', () => {
  it('初始折叠状态：显示计数但不展开成员列表', () => {
    const w = mount(RecommendationFolderSummary, {
      global: { plugins: [i18n as any] },
      props: { members },
    })
    expect(w.text()).toContain('此文件夹中命中 3 个')
    expect(w.find('.rfs-members').exists()).toBe(false)
    w.unmount()
  })

  it('点击展开后渲染全部成员', async () => {
    const w = mount(RecommendationFolderSummary, {
      global: { plugins: [i18n as any] },
      props: { members },
    })
    await w.find('.rfs-expand').trigger('click')
    expect(w.find('.rfs-members').exists()).toBe(true)
    expect(w.findAll('.rfs-member')).toHaveLength(3)
    expect(w.text()).toContain('游戏A')
    expect(w.text()).toContain('游戏C')
    w.unmount()
  })

  it('空成员时显示计数 0', () => {
    const w = mount(RecommendationFolderSummary, {
      global: { plugins: [i18n as any] },
      props: { members: [] },
    })
    expect(w.text()).toContain('此文件夹中命中 0 个')
    w.unmount()
  })
})
