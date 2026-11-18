/**
 * searchQueryRoute — Phase 17 Round 3 URL 契约
 *
 * 覆盖：单/多 Tag AND、OR、excludeTags、categoryIds、resourceTypes、
 * favorite/availability/sort/日期、string/string[]、非法参数安全忽略、
 * 旧 tagQueryRoute 兼容、URL ⇄ 状态无循环。
 */
import { describe, it, expect } from 'vitest'
import {
  buildSearchLocation,
  parseSearchQuery,
  removeSearchFields,
  emptyConditions,
  sanitizeTag,
  TAG_MAX_CODE_POINTS,
  TAGS_MAX_COUNT,
} from '../utils/searchQueryRoute'
import {
  buildTagSearchLocation,
  parseTagQuery,
  removeTagQueryFields,
} from '../utils/tagQueryRoute'

const CUSTOM_ID = 'custom-1234567890-deadbeef'

describe('buildSearchLocation', () => {
  it('R-01: 单 tag → tags 字符串（旧契约不变）', () => {
    expect(buildSearchLocation({ tags: ['RPG'] })).toEqual({ name: 'search', query: { tags: 'RPG' } })
  })

  it('R-02: 多 tag 默认 AND → tags 数组（不写 tagMode）', () => {
    expect(buildSearchLocation({ tags: ['A', 'B'] })).toEqual({ name: 'search', query: { tags: ['A', 'B'] } })
  })

  it('R-03: OR 模式 → tagMode=any', () => {
    expect(buildSearchLocation({ tags: ['A', 'B'], tagMode: 'any' })).toEqual({
      name: 'search', query: { tags: ['A', 'B'], tagMode: 'any' },
    })
  })

  it('R-04: excludeTags → excludeTags 参数', () => {
    expect(buildSearchLocation({ excludeTags: ['X'] })).toEqual({ name: 'search', query: { excludeTags: 'X' } })
  })

  it('R-05: 同一 tag 冲突去重 —— include 优先剔除 exclude', () => {
    const loc: any = buildSearchLocation({ tags: ['A'], excludeTags: ['A', 'B'] })
    expect(loc.query.tags).toBe('A')
    expect(loc.query.excludeTags).toBe('B')
  })

  it('R-06: categoryIds 系统/自定义分类；非法分类被过滤', () => {
    const loc: any = buildSearchLocation({ categoryIds: ['games', CUSTOM_ID, 'bad-id', '../x'] })
    expect(loc.query.categoryIds).toEqual(['games', CUSTOM_ID])
  })

  it('R-07: resourceTypes 白名单过滤', () => {
    const loc: any = buildSearchLocation({ resourceTypes: ['video', 'not-a-type', 'singleImage'] })
    expect(loc.query.resourceTypes).toEqual(['video', 'singleImage'])
  })

  it('R-08: favorite/availability/sort 编码（默认值不写入）', () => {
    expect(buildSearchLocation({ favorite: true, availability: 'missing', sort: 'name' })).toEqual({
      name: 'search', query: { favorite: '1', availability: 'missing', sort: 'name' },
    })
    expect(buildSearchLocation({ favorite: false, availability: 'any', sort: 'relevance' })).toEqual({ name: 'search' })
  })

  it('R-09: 日期条件写入 URL', () => {
    const loc: any = buildSearchLocation({ createdAtFrom: '2026-01-01', updatedAtTo: '2026-12-31' })
    expect(loc.query.createdAtFrom).toBe('2026-01-01')
    expect(loc.query.updatedAtTo).toBe('2026-12-31')
    expect(loc.query.createdAtTo).toBeUndefined()
  })

  it('R-10: tag 清洗 —— 控制字符/超长/空被剔除', () => {
    const loc: any = buildSearchLocation({ tags: ['ok', 'badtag', ''] })
    expect(loc.query.tags).toBe('ok')
    expect(buildSearchLocation({ tags: ['x'.repeat(TAG_MAX_CODE_POINTS + 1)] })).toEqual({ name: 'search' })
    expect(buildSearchLocation({ tags: [] })).toEqual({ name: 'search' })
  })

  it('R-11: 超过 10 个 tag 截断', () => {
    const loc: any = buildSearchLocation({ tags: Array.from({ length: 15 }, (_, i) => `t${i}`) })
    expect(loc.query.tags.length).toBe(TAGS_MAX_COUNT)
  })
})

describe('parseSearchQuery', () => {
  it('R-12: string 与 string[] 均被解析（vue-router 语义）', () => {
    expect(parseSearchQuery({ tags: 'A' }).conditions.tags).toEqual(['A'])
    expect(parseSearchQuery({ tags: ['A', 'B'] }).conditions.tags).toEqual(['A', 'B'])
    expect(parseSearchQuery({ tags: ['A', null] }).conditions.tags).toEqual(['A'])
  })

  it('R-13: 全参数往返一致（URL ⇄ 状态无循环）', () => {
    const cond = {
      tags: ['RPG', '冒险'], tagMode: 'any' as const, excludeTags: ['X'],
      keyword: '塞尔达', categoryIds: ['games', CUSTOM_ID], resourceTypes: ['video'],
      favorite: true, availability: 'missing' as const, sort: 'name' as const,
      createdAtFrom: '2026-01-01', createdAtTo: '', updatedAtFrom: '', updatedAtTo: '2026-12-31',
    }
    const loc: any = buildSearchLocation(cond)
    const parsed = parseSearchQuery(loc.query)
    expect(parsed.conditions).toEqual(cond)
    expect(parsed.invalidKeys).toEqual([])
  })

  it('R-14: 非法参数安全忽略并标记，不抛异常', () => {
    const parsed = parseSearchQuery({ tags: 'ok', tagMode: 'weird', keyword: 123, categoryIds: ['nope'], favorite: 'yes', sort: ['x'] })
    expect(parsed.conditions.tags).toEqual(['ok'])
    expect(parsed.conditions.keyword).toBe('')
    expect(parsed.conditions.categoryIds).toEqual([])
    expect(parsed.invalidKeys.sort()).toEqual(['categoryIds', 'favorite', 'keyword', 'sort', 'tagMode'])
  })

  it('R-14b: tagMode=all 显式合法 → 不进 invalidKeys；all/any 往返一致', () => {
    expect(parseSearchQuery({ tags: 'a', tagMode: 'all' }).conditions.tagMode).toBe('all')
    expect(parseSearchQuery({ tags: 'a', tagMode: 'all' }).invalidKeys).toEqual([])
    expect(parseSearchQuery({ tags: 'a', tagMode: 'any' }).invalidKeys).toEqual([])
    expect(parseSearchQuery({ tags: 'a', tagMode: 'weird' }).invalidKeys).toContain('tagMode')
    expect(parseSearchQuery({ tags: 'a', tagMode: 'weird' }).conditions.tagMode).toBe('all') // 非法回退 all
    // serialize(parse(x)) 往返：显式 all 不写 tagMode 参数，解析回 all
    const loc: any = buildSearchLocation(parseSearchQuery({ tags: ['a'], tagMode: 'all' }).conditions)
    expect(loc.query.tagMode).toBeUndefined()
    expect(parseSearchQuery(loc.query).conditions.tagMode).toBe('all')
  })

  it('R-23: canonical 冲突消解 —— RPG/rpg/全角 视为同一 tag', () => {
    // include 有 RPG → exclude 中 rpg（同 canonical）被剔除
    const loc: any = buildSearchLocation({ tags: ['RPG'], excludeTags: ['rpg', 'ＲＰＧ'] })
    expect(loc.query.tags).toBe('RPG')
    expect(loc.query.excludeTags).toBeUndefined()
    // 解析端去重：RPG 与 rpg 只保留首个 display
    const parsed = parseSearchQuery({ tags: ['RPG', 'rpg'] })
    expect(parsed.conditions.tags).toEqual(['RPG'])
    expect(parsed.invalidKeys).toEqual([])
  })

  it('R-15: 日期非法忽略', () => {
    const parsed = parseSearchQuery({ createdAtFrom: 'not-a-date' })
    expect(parsed.conditions.createdAtFrom).toBe('')
    expect(parsed.invalidKeys).toContain('createdAtFrom')
  })

  it('R-16: tag 非法项标记 invalidKeys.tags（含空串/非字符串）', () => {
    expect(parseSearchQuery({ tags: ['ok', ''] }).invalidKeys).toContain('tags')
    expect(parseSearchQuery({ tags: [42] }).invalidKeys).toContain('tags')
  })

  it('R-17: 空 query → 空条件', () => {
    expect(parseSearchQuery({}).conditions).toEqual(emptyConditions())
    expect(parseSearchQuery(null as any).conditions).toEqual(emptyConditions())
  })

  it('R-18: removeSearchFields 移除全部搜索字段，保留其他', () => {
    const q: any = removeSearchFields({ tags: 'a', keyword: 'k', resourceId: 'r' } as any)
    expect(q.resourceId).toBe('r')
    expect(q.tags).toBeUndefined()
    expect(q.keyword).toBeUndefined()
  })
})

describe('旧 tagQueryRoute 兼容（委托 searchQueryRoute）', () => {
  it('R-19: buildTagSearchLocation 与旧契约完全一致', () => {
    expect(buildTagSearchLocation(['RPG'])).toEqual({ name: 'search', query: { tags: 'RPG' } })
    expect(buildTagSearchLocation(['中文标签'])).toEqual({ name: 'search', query: { tags: '中文标签' } })
    expect(buildTagSearchLocation(['a', 'b'])).toEqual({ name: 'search', query: { tags: ['a', 'b'] } })
    expect(buildTagSearchLocation([' a ', 'a', '', 'b'])).toEqual({ name: 'search', query: { tags: ['a', 'b'] } })
    expect(buildTagSearchLocation([])).toEqual({ name: 'search' })
  })

  it('R-20: parseTagQuery 语义不变（invalid 判定）', () => {
    expect(parseTagQuery({ tags: 'A' })).toEqual({ tags: ['A'], invalid: false })
    expect(parseTagQuery({ tags: ['A', 'B'] }).tags).toEqual(['A', 'B'])
    expect(parseTagQuery({ tags: '' }).invalid).toBe(true)
    expect(parseTagQuery({ tags: ['ok', ''] }).invalid).toBe(true)
    expect(parseTagQuery({}).invalid).toBe(false)
    expect(parseTagQuery({ tags: 'A' }).invalid).toBe(false)
  })

  it('R-21: removeTagQueryFields 仅移除 tags/tagMode', () => {
    expect(removeTagQueryFields({ tags: 'a', tagMode: 'any', keyword: 'k' } as any)).toEqual({ keyword: 'k' })
  })

  it('R-22: sanitizeTag 统一出口（NFC/Unicode）', () => {
    expect(sanitizeTag(' 中文 ')).toBe('中文')
    expect(sanitizeTag('é')).toBe('é')
    expect(sanitizeTag(null)).toBeNull()
    expect(sanitizeTag(42)).toBeNull()
  })
})
