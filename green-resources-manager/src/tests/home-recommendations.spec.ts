/**
 * HomeView 推荐加载测试 — 测试 HomeView 实际调用的生产函数
 */
import { describe, it, expect } from 'vitest'
import {
  normalizeResourceType,
  getVisiblePageIds,
  createResourceReference,
  getResourceReferenceFromItem,
} from '../utils/resourceReference'

describe('normalizeResourceType — HomeView 依赖的规范化', () => {
  it('所有已知别名映射到正确规范值', () => {
    const cases: Array<[string, string]> = [
      ['game', 'games'], ['Game', 'games'],
      ['software', 'software'], ['Software', 'software'], ['soft', 'software'],
      ['manga', 'manga'], ['Manga', 'manga'],
      ['image', 'manga'], ['Image', 'manga'], ['images', 'manga'],
      ['singleImage', 'singleImage'], ['SingleImage', 'singleImage'], ['single-image', 'singleImage'],
      ['video', 'video'], ['Video', 'video'], ['videos', 'video'], ['movie', 'video'],
      ['videoFolder', 'videoFolder'], ['anime', 'videoFolder'], ['Anime', 'videoFolder'],
      ['animation', 'videoFolder'], ['anime-series', 'videoFolder'], ['video-folder', 'videoFolder'],
      ['novel', 'novel'], ['Novel', 'novel'], ['novels', 'novel'],
      ['website', 'website'], ['Website', 'website'], ['websites', 'website'],
      ['audio', 'audio'], ['Audio', 'audio'],
      ['other', 'other'], ['Other', 'other'],
    ]
    for (const [input, expected] of cases) {
      expect(normalizeResourceType(input), `${input} → ${expected}`).toBe(expected)
    }
  })

  it('未知类型返回空字符串', () => {
    expect(normalizeResourceType('')).toBe('')
    expect(normalizeResourceType('nonexistent')).toBe('')
  })
})

describe('getVisiblePageIds — HomeView 调用的页面来源', () => {
  it('返回非空数组（包含所有可见页面和自定义页面）', async () => {
    const ids = await getVisiblePageIds()
    expect(Array.isArray(ids)).toBe(true)
    expect(ids.length).toBeGreaterThan(0)
    for (const id of ids) {
      expect(typeof id).toBe('string')
      expect(id.length).toBeGreaterThan(0)
    }
  })
})

describe('getResourceReferenceFromItem — HomeView normalizeResourceItem 使用的引用构造', () => {
  it('从 item 构造有效 ResourceReference（保留真实 resourceType 和 pageId）', () => {
    const item = { id: 'game-1', resourceType: 'Game', name: 'Elden Ring' }
    const ref = getResourceReferenceFromItem(item, 'games')
    expect(ref).toBeTruthy()
    expect(ref!.resourceId).toBe('game-1')
    expect(ref!.resourceType).toBe('games')
    expect(ref!.pageId).toBe('games')
  })

  it('从不同页面加载的同名资源保留不同 pageId', () => {
    const item = { id: 'shared-id', resourceType: 'video' }
    const ref1 = getResourceReferenceFromItem(item, 'videos')
    const ref2 = getResourceReferenceFromItem(item, 'anime-series')
    expect(ref1!.pageId).toBe('videos')
    expect(ref2!.pageId).toBe('anime-series')
    expect(ref1!.pageId).not.toBe(ref2!.pageId)
  })

  it('ResourceField.value 兼容（id 通过 .value 取值）', () => {
    const item = { id: { value: 'rf-id' }, resourceType: { value: 'Software' } }
    const ref = getResourceReferenceFromItem(item, 'software')
    expect(ref!.resourceId).toBe('rf-id')
    expect(ref!.resourceType).toBe('software')
  })

  it('缺少 id 返回 null', () => {
    expect(getResourceReferenceFromItem({ name: 'NoId' }, 'games')).toBeNull()
  })
})

describe('createResourceReference — HomeView 跳转时使用', () => {
  it('合法参数成功创建', () => {
    const ref = createResourceReference('r1', 'Game', 'games')
    expect(ref!.resourceType).toBe('games')
    expect(ref!.pageId).toBe('games')
  })

  it('pageId 不可从 resourceType 推断', () => {
    // 同一个 resourceType 可以出现在不同页面
    const ref1 = createResourceReference('r1', 'Game', 'games')
    const ref2 = createResourceReference('r2', 'Game', 'custom-page')
    expect(ref1!.pageId).toBe('games')
    expect(ref2!.pageId).toBe('custom-page')
    expect(ref1!.resourceType).toBe(ref2!.resourceType)
  })
})
