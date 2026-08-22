/**
 * recommendationFeedbackService 测试（Phase 19 Round 3，§14）
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { feedbackService } from '../../composables/recommendationFeedbackService'

const KEY = 'grm-recommendation-feedback'

beforeEach(() => { window.localStorage.removeItem(KEY) })
afterEach(() => { window.localStorage.removeItem(KEY); vi.restoreAllMocks() })

describe('持久化', () => {
  it('初始返回空 store', () => {
    const r = feedbackService.loadStore()
    expect(r.ok).toBe(true)
    if (r.ok) { expect(r.store.dismissedEntityKeys).toEqual([]); expect(r.store.reducedTags).toEqual({}) }
  })
  it('dismiss → 读回', () => {
    feedbackService.dismissEntityKey('resource::games::r1')
    const r = feedbackService.loadStore()
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.store.dismissedEntityKeys).toContain('resource::games::r1')
  })
  it('reduceTag → 读回', () => {
    feedbackService.reduceTag('rpg', 0.5)
    const r = feedbackService.loadStore()
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.store.reducedTags.rpg).toBe(0.5)
  })
})

describe('FIFO 与上限', () => {
  it('dismissedEntityKeys 最大 200', () => {
    for (let i = 0; i < 250; i++) feedbackService.dismissEntityKey(`resource::games::r${i}`)
    const r = feedbackService.loadStore()
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.store.dismissedEntityKeys.length).toBeLessThanOrEqual(200)
      expect(r.store.dismissedEntityKeys).not.toContain('resource::games::r0')
      expect(r.store.dismissedEntityKeys).toContain('resource::games::r249')
    }
  })
  it('reducedTags 最大 50', () => {
    for (let i = 0; i < 60; i++) feedbackService.reduceTag(`tag${i}`, 0.3)
    const r = feedbackService.loadStore()
    expect(r.ok).toBe(true)
    if (r.ok) expect(Object.keys(r.store.reducedTags).length).toBeLessThanOrEqual(50)
  })
})

describe('canonical Tag', () => {
  it('reduceTag 使用 canonical 键', () => {
    feedbackService.reduceTag('RPG', 0.7)
    const r = feedbackService.loadStore()
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.store.reducedTags.rpg).toBe(0.7)
  })
  it('非法 tag → INVALID_INPUT', () => { expect(feedbackService.reduceTag('', 0.5).ok).toBe(false) })
  it('penalty 范围', () => { expect(feedbackService.reduceTag('tag', 1.5).ok).toBe(false) })
})

describe('JSON 损坏', () => {
  it('损坏 JSON → 回退空 store', () => {
    window.localStorage.setItem(KEY, '{corrupt')
    const r = feedbackService.loadStore()
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.store.dismissedEntityKeys).toEqual([])
  })
})

describe('STORAGE_ERROR', () => {
  it('getItem 抛异常 → STORAGE_ERROR', () => {
    vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => { throw new Error('security') })
    expect(feedbackService.loadStore().ok).toBe(false)
  })
  it('setItem 抛异常 → STORAGE_ERROR', () => {
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('quota') })
    expect(feedbackService.dismissEntityKey('resource::games::r1').ok).toBe(false)
  })
})

describe('clearFeedback', () => {
  let mem: Map<string, string>
  beforeEach(() => {
    mem = new Map()
    vi.spyOn(window.localStorage, 'getItem').mockImplementation((k: string) => mem.get(k) ?? null)
    vi.spyOn(window.localStorage, 'setItem').mockImplementation((k: string, v: string) => { mem.set(k, v) })
    vi.spyOn(window.localStorage, 'removeItem').mockImplementation((k: string) => { mem.delete(k) })
  })

  it('写入 dismiss+reduceTag → clear → loadStore 全部为空', () => {
    feedbackService.dismissEntityKey('resource::games::r1')
    feedbackService.reduceTag('rpg', 0.5)
    const before = feedbackService.loadStore()
    expect(before.ok).toBe(true)
    if (before.ok) {
      expect(before.store.dismissedEntityKeys).toContain('resource::games::r1')
      expect(before.store.reducedTags.rpg).toBe(0.5)
    }
    const r = feedbackService.clearFeedback()
    expect(r.ok).toBe(true)
    const after = feedbackService.loadStore()
    expect(after.ok).toBe(true)
    if (after.ok) {
      expect(after.store.dismissedEntityKeys).toEqual([])
      expect(after.store.reducedTags).toEqual({})
    }
  })

  it('clear 的 setItem 失败 → STORAGE_ERROR，旧数据不变', () => {
    // 先写入
    feedbackService.dismissEntityKey('resource::games::r1')
    feedbackService.reduceTag('rpg', 0.5)
    // 再模拟 setItem 失败
    ;(window.localStorage.setItem as any).mockImplementation(() => { throw new Error('quota') })
    const r = feedbackService.clearFeedback()
    expect(r.ok).toBe(false)
    // 恢复 setItem
    ;(window.localStorage.setItem as any).mockRestore()
    vi.spyOn(window.localStorage, 'setItem').mockImplementation((k: string, v: string) => { mem.set(k, v) })
    // 数据仍存在
    const ld = feedbackService.loadStore()
    expect(ld.ok).toBe(true)
    if (ld.ok) {
      expect(ld.store.dismissedEntityKeys).toContain('resource::games::r1')
      expect(ld.store.reducedTags.rpg).toBe(0.5)
    }
  })
})
