/**
 * Phase 14 — T-T1: Tag 查询路由契约（第 17 阶段复用；本阶段仅占位入口）
 */
import { describe, it, expect } from 'vitest'
import {
  buildTagSearchLocation,
  parseTagQuery,
  removeTagQueryFields,
  TAGS_MAX_COUNT,
  TAG_MAX_CODE_POINTS,
} from '../utils/tagQueryRoute'

describe('buildTagSearchLocation (T-T1)', () => {
  it('单 tag → { name: search, query: { tags: <原文> } }（不做手工编码）', () => {
    expect(buildTagSearchLocation(['RPG'])).toEqual({ name: 'search', query: { tags: 'RPG' } })
    expect(buildTagSearchLocation(['中文标签'])).toEqual({ name: 'search', query: { tags: '中文标签' } })
    expect(buildTagSearchLocation(['🎮遊び'])).toEqual({ name: 'search', query: { tags: '🎮遊び' } })
  })

  it('多 tag → 数组（重复 query 参数语义）；去重、去空、trim、NFC', () => {
    expect(buildTagSearchLocation(['a', 'b'])).toEqual({ name: 'search', query: { tags: ['a', 'b'] } })
    expect(buildTagSearchLocation([' a ', 'a', '', 'b'])).toEqual({ name: 'search', query: { tags: ['a', 'b'] } })
    // NFC 组合字归一后去重（e + 组合重音 === é）
    expect(buildTagSearchLocation(['é', 'é'])).toEqual({ name: 'search', query: { tags: 'é' } })
  })

  it('控制字符项与超长项被清洗；超过 10 个截断', () => {
    expect(buildTagSearchLocation(['ok', 'bad\u0007tag'])).toEqual({ name: 'search', query: { tags: 'ok' } })
    expect(buildTagSearchLocation(['x'.repeat(TAG_MAX_CODE_POINTS + 1)])).toEqual({ name: 'search' })
    const many = Array.from({ length: 15 }, (_, i) => `tag-${i}`)
    const loc: any = buildTagSearchLocation(many)
    expect(loc.query.tags.length).toBe(TAGS_MAX_COUNT)
  })

  it('全部非法 → 无 query 的搜索页（不产出空 tags 参数）', () => {
    expect(buildTagSearchLocation([])).toEqual({ name: 'search' })
    expect(buildTagSearchLocation(['', '  ', ''])).toEqual({ name: 'search' })
    expect(buildTagSearchLocation(null as any)).toEqual({ name: 'search' })
  })
})

describe('parseTagQuery (T-T1)', () => {
  it('往返：build 产物解析回原始 tag（中文/emoji/组合字）', () => {
    for (const tag of ['RPG', '中文标签', '🎮遊び', 'é']) {
      const loc: any = buildTagSearchLocation([tag])
      const parsed = parseTagQuery(loc.query)
      expect(parsed.tags).toEqual([tag.normalize('NFC')])
      expect(parsed.invalid).toBe(false)
    }
  })

  it('数组参数（vue-router 重复参数）解析；含 null 元素跳过并标记 invalid', () => {
    expect(parseTagQuery({ tags: ['a', 'b'] })).toEqual({ tags: ['a', 'b'], invalid: false })
    expect(parseTagQuery({ tags: ['a', null] })).toEqual({ tags: ['a'], invalid: true })
  })

  it('非法输入永不抛错：空串/控制字符/超长/非字符串 → 清洗 + invalid 标记', () => {
    expect(parseTagQuery({ tags: '' })).toEqual({ tags: [], invalid: true })
    expect(parseTagQuery({ tags: 'bad\u0007' })).toEqual({ tags: [], invalid: true })
    expect(parseTagQuery({ tags: 'x'.repeat(TAG_MAX_CODE_POINTS + 1) })).toEqual({ tags: [], invalid: true })
    expect(parseTagQuery({ tags: 42 as any })).toEqual({ tags: [], invalid: true })
    expect(parseTagQuery({ tags: { evil: true } as any })).toEqual({ tags: [], invalid: true })
  })

  it('query 无 tags 键 → 空且 invalid=false（不误报）', () => {
    expect(parseTagQuery({})).toEqual({ tags: [], invalid: false })
    expect(parseTagQuery({ resourceId: 'x' })).toEqual({ tags: [], invalid: false })
    expect(parseTagQuery(null as any)).toEqual({ tags: [], invalid: false })
  })

  it('超过 10 个：前 10 个保留并标记 invalid', () => {
    const many = Array.from({ length: 12 }, (_, i) => `t-${i}`)
    const parsed = parseTagQuery({ tags: many })
    expect(parsed.tags.length).toBe(TAGS_MAX_COUNT)
    expect(parsed.invalid).toBe(true)
  })
})

describe('removeTagQueryFields (T-T1)', () => {
  it('移除 tags/tagMode，保留其他参数，不修改原对象', () => {
    const query = { tags: 'a', tagMode: 'all', resourceId: 'r-1' }
    const cleaned = removeTagQueryFields(query)
    expect(cleaned).toEqual({ resourceId: 'r-1' })
    expect(query.tags).toBe('a') // 原对象不变
  })
})
