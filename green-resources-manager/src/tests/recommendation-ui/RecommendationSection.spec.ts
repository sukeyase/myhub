/**
 * RecommendationSection 测试（Phase 19 Round 1，设计报告 v11 §6.4）
 *
 * 覆盖：loading（skeleton）/ empty / error（脱敏文案 + retry）/ disabled（完全隐藏）/
 * hits 渲染与 select 事件 / 加载中已有 hits 时显示列表而非 skeleton。
 *
 * 隔离：仅挂载组件 + 生产 i18n，无任何 IPC / 数据库访问。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import i18n, { setLanguage, getCurrentLanguage } from '../../locales'
import RecommendationSection from '../../components/recommendation/RecommendationSection.vue'
import type { RecommendationHit } from '../../types/recommendation'

const originalLanguage = getCurrentLanguage()

beforeEach(() => {
  setLanguage('zh-CN')
})

afterEach(() => {
  setLanguage(originalLanguage)
  vi.restoreAllMocks()
})

function hit(overrides: Partial<RecommendationHit> = {}): RecommendationHit {
  return {
    kind: 'resource',
    entityKey: 'resource::games::r1',
    pageId: 'games',
    name: '测试资源',
    tags: [],
    score: 0.9,
    reasons: [{ code: 'tag-overlap', detail: 'x' }],
    availability: 'available',
    resourceType: 'games',
    resourceId: 'r1',
    ...overrides,
  }
}

function mountSection(props: Record<string, unknown> = {}) {
  return mount(RecommendationSection, {
    global: { plugins: [i18n as any], stubs: { teleport: true } },
    props,
  })
}

describe('RecommendationSection 状态（设计报告 §6.4）', () => {
  it('loading（首次请求未返回）→ 渲染 limit 个 skeleton 占位，无空态文案', () => {
    const w = mountSection({ loading: true, hits: [], limit: 4 })
    expect(w.find('[data-test="recommendation-loading"]').exists()).toBe(true)
    expect(w.findAll('.rec-skeleton')).toHaveLength(4)
    expect(w.text()).not.toContain('暂无推荐')
    w.unmount()
  })

  it('empty → 显示空态文案', () => {
    const w = mountSection({ loading: false, hits: [], disabled: false })
    expect(w.find('[data-test="recommendation-empty"]').exists()).toBe(true)
    expect(w.text()).toContain('暂无推荐')
    w.unmount()
  })

  it('error → 脱敏错误文案 + retry 按钮，点击触发 refresh 事件', async () => {
    const w = mountSection({
      loading: false,
      hits: [],
      disabled: false,
      error: '数据库繁忙',
      errorCode: 'DATABASE_BUSY',
    })
    expect(w.find('[data-test="recommendation-error"]').exists()).toBe(true)
    expect(w.text()).toContain('数据库繁忙')
    await w.find('.rec-retry').trigger('click')
    expect(w.emitted('refresh')).toHaveLength(1)
    w.unmount()
  })

  it('disabled → 区域完全隐藏（不渲染 section，也不显示关闭占位）', () => {
    const w = mountSection({ disabled: true, hits: [hit()], loading: false })
    expect(w.find('.recommendation-section').exists()).toBe(false)
    expect(w.text()).toBe('')
    w.unmount()
  })

  it('hits 渲染 → 卡片数量与 hits 一致，点击卡片透传 select 事件', async () => {
    const w = mountSection({ loading: false, hits: [hit(), hit({ entityKey: 'resource::games::r2', resourceId: 'r2' })] })
    expect(w.findAll('.recommendation-card')).toHaveLength(2)
    await w.find('.recommendation-card').trigger('click')
    const selectPayload = w.emitted('select') as unknown[]
    expect(selectPayload).toHaveLength(1)
    expect((selectPayload[0] as any)[0].entityKey).toBe('resource::games::r1')
    w.unmount()
  })

  it('loading 且已有 hits（刷新中）→ 显示列表而非 skeleton', () => {
    const w = mountSection({ loading: true, hits: [hit()] })
    expect(w.find('[data-test="recommendation-loading"]').exists()).toBe(false)
    expect(w.findAll('.recommendation-card')).toHaveLength(1)
    w.unmount()
  })
})

describe('清除反馈确认框（i18n + 事件）', () => {
  it('feedbackEnabled=true 时显示清除按钮；点击显示确认框', async () => {
    const w = mountSection({ loading: false, hits: [hit()], feedbackEnabled: true })
    expect(w.find('.rec-clear').exists()).toBe(true)
    await w.find('.rec-clear').trigger('click')
    expect(w.find('.rec-confirm-box').exists()).toBe(true)
    w.unmount()
  })

  it('zh-CN 按钮显示 取消/确认', async () => {
    setLanguage('zh-CN')
    const w = mountSection({ loading: false, hits: [hit()], feedbackEnabled: true })
    await w.find('.rec-clear').trigger('click')
    expect(w.find('.rec-confirm-cancel').text()).toBe('取消')
    expect(w.find('.rec-confirm-ok').text()).toBe('确认')
    w.unmount()
  })

  it('en 按钮显示 Cancel/Confirm', async () => {
    setLanguage('en')
    const w = mountSection({ loading: false, hits: [hit()], feedbackEnabled: true })
    await w.find('.rec-clear').trigger('click')
    expect(w.find('.rec-confirm-cancel').text()).toBe('Cancel')
    expect(w.find('.rec-confirm-ok').text()).toBe('Confirm')
    w.unmount()
  })

  it('zh-TW / ja 按钮同步渲染', async () => {
    setLanguage('zh-TW')
    const wTw = mountSection({ loading: false, hits: [hit()], feedbackEnabled: true })
    await wTw.find('.rec-clear').trigger('click')
    expect(wTw.find('.rec-confirm-cancel').text()).toBe('取消')
    expect(wTw.find('.rec-confirm-ok').text()).toBe('確認')
    wTw.unmount()
    setLanguage('ja')
    const wJa = mountSection({ loading: false, hits: [hit()], feedbackEnabled: true })
    await wJa.find('.rec-clear').trigger('click')
    expect(wJa.find('.rec-confirm-ok').text()).toBe('確認')
    wJa.unmount()
  })

  it('点击取消 → 不发 clearFeedback', async () => {
    const w = mountSection({ loading: false, hits: [hit()], feedbackEnabled: true })
    await w.find('.rec-clear').trigger('click')
    await w.find('.rec-confirm-cancel').trigger('click')
    expect(w.emitted('clearFeedback')).toBeUndefined()
    w.unmount()
  })

  it('点击确认 → 只发一次 clearFeedback', async () => {
    const w = mountSection({ loading: false, hits: [hit()], feedbackEnabled: true })
    await w.find('.rec-clear').trigger('click')
    await w.find('.rec-confirm-ok').trigger('click')
    expect(w.emitted('clearFeedback')).toHaveLength(1)
    w.unmount()
  })
})
