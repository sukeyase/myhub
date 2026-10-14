/**
 * RecommendationCard 测试（Phase 19 Round 1，设计报告 v11 §3）
 *
 * 覆盖：resource / folder / mediaGroup 三类专用只读卡片渲染 + drive-offline 离线标记。
 * 禁止项：不显示 entityKey / score / storageBinding / resolvedPath；不把 hit 伪装成资源类实例。
 *
 * 隔离：仅挂载组件 + 生产 i18n，无任何 IPC / 数据库访问。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'
import i18n, { setLanguage, getCurrentLanguage } from '../../locales'
import RecommendationCard from '../../components/recommendation/RecommendationCard.vue'
import type { RecommendationHit } from '../../types/recommendation'

const originalLanguage = getCurrentLanguage()

beforeEach(() => {
  setLanguage('zh-CN')
})

afterEach(() => {
  setLanguage(originalLanguage)
  vi.restoreAllMocks()
})

function resourceHit(overrides: Partial<RecommendationHit> = {}): RecommendationHit {
  return {
    kind: 'resource',
    entityKey: 'resource::games::r1',
    pageId: 'games',
    name: '勇者传说',
    tags: ['RPG', 'rpg'],
    score: 0.92,
    reasons: [{ code: 'tag-overlap', detail: 'x' }, { code: 'favorite', detail: 'y' }],
    availability: 'available',
    resourceType: 'games',
    resourceId: 'r1',
    resourcePayload: { coverPath: 'C:/covers/g1.png', storageBinding: 'local' },
    matchedTagCanonicals: ['rpg'],
    ...overrides,
  }
}

function folderHit(overrides: Partial<RecommendationHit> = {}): RecommendationHit {
  return {
    kind: 'folder',
    entityKey: 'folder::f1',
    pageId: 'games',
    name: 'RPG 合集',
    tags: [],
    score: 0.8,
    reasons: [{ code: 'folder-collapse', detail: 'x' }],
    availability: 'available',
    folderId: 'f1',
    matchedMembers: [
      { resourceType: 'games', resourceId: 'a', name: '游戏A', role: 'gallery' },
      { resourceType: 'games', resourceId: 'b', name: '游戏B', role: 'gallery' },
    ],
    matchedMemberSummary: '2 个命中',
    ...overrides,
  }
}

function groupHit(overrides: Partial<RecommendationHit> = {}): RecommendationHit {
  return {
    kind: 'mediaGroup',
    entityKey: 'group::g1',
    pageId: 'games',
    name: '某社团全系列',
    tags: [],
    score: 0.7,
    reasons: [{ code: 'group-members', detail: 'x' }],
    availability: 'available',
    groupId: 'g1',
    matchedMembers: [
      { resourceType: 'games', resourceId: 'a', name: 'A', role: 'gallery' },
      { resourceType: 'games', resourceId: 'b', name: 'B', role: 'gallery' },
      { resourceType: 'games', resourceId: 'c', name: 'C', role: 'main' },
      { resourceType: 'games', resourceId: 'd', name: 'D', role: 'gallery' },
      { resourceType: 'games', resourceId: 'e', name: 'E', role: 'alt' },
    ],
    ...overrides,
  }
}

function mountCard(hit: RecommendationHit, props: Record<string, unknown> = {}) {
  return mount(RecommendationCard, {
    global: { plugins: [i18n as any] },
    props: { hit, ...props },
  })
}

describe('resource 命中卡片（设计报告 §3.2）', () => {
  it('渲染封面、标题、类型标签、主/副理由、命中标签', () => {
    const w = mountCard(resourceHit())
    expect(w.find('.rc-title').text()).toBe('勇者传说')
    expect(w.find('.rc-kind').text()).toBe('游戏')                 // resourceTypes.games
    expect(w.text()).toContain('标签相似')                          // 主理由 tag-overlap
    expect(w.text()).toContain('您收藏过类似资源')                   // 副理由 favorite
    expect(w.find('img.rc-cover-image').attributes('src')).toContain('C:/covers/g1.png')
    expect(w.find('.rc-tag').text()).toBe('RPG')                    // canonical → 原始大小写
    w.unmount()
  })

  it('不显示 entityKey / score / storageBinding / resolvedPath', () => {
    const w = mountCard(resourceHit())
    const text = w.text()
    expect(text).not.toContain('resource::games::r1')
    expect(text).not.toContain('0.92')
    expect(text).not.toContain('local')
    expect(text).not.toContain('C:/covers/g1.png')                 // cover 仅作 img src，不渲染为文本
    expect(text).not.toContain('storageBinding')
    expect(text).not.toContain('resolvedPath')
    w.unmount()
  })
})

describe('folder 命中卡片（设计报告 §3.3）', () => {
  it('渲染默认文件夹 SVG 图标、标题、类型标签、子项计数、理由、摘要入口', () => {
    const w = mountCard(folderHit())
    expect(w.find('.rc-title').text()).toBe('RPG 合集')
    expect(w.find('.rc-kind').text()).toBe('文件夹')                // search.kinds.folder
    expect(w.find('.rc-cover-icon svg').exists()).toBe(true)        // 默认文件夹 SVG
    expect(w.find('.rc-member-count').text()).toBe('2')             // 子项计数
    expect(w.text()).toContain('文件夹中多项匹配')                   // folderCollapse 理由
    // Phase 19 Round 2: 交互式 RecommendationFolderSummary 替代静态文本
    expect(w.text()).toContain('此文件夹中命中 2 个')                 // RecommendationFolderSummary
    w.unmount()
  })
})

describe('mediaGroup 命中卡片（设计报告 §3.4）', () => {
  it('渲染标题、类型标签、去重角色 chips（≤4）、理由', () => {
    const w = mountCard(groupHit())
    expect(w.find('.rc-title').text()).toBe('某社团全系列')
    expect(w.find('.rc-kind').text()).toBe('媒体组')                // search.kinds.mediaGroup
    expect(w.text()).toContain('媒体组相关成员')                     // groupMembers 理由
    const chips = w.findAll('.rc-role-chip').map(c => c.text())
    expect(chips).toEqual(['gallery', 'main', 'alt'])               // 去重（gallery 仅一次）
    expect(chips.length).toBeLessThanOrEqual(4)
    w.unmount()
  })

  it('无 matchedMembers 时回退 groupId 为标题且无角色 chips', () => {
    const w = mountCard(groupHit({ name: '', matchedMembers: undefined }))
    expect(w.find('.rc-title').text()).toBe('g1')
    expect(w.findAll('.rc-role-chip')).toHaveLength(0)
    w.unmount()
  })
})

describe('drive-offline 可用性（设计报告 §6.4）', () => {
  it('drive-offline 命中渲染离线图标 + 灰色遮罩', () => {
    const w = mountCard(resourceHit({ availability: 'drive-offline' }))
    expect(w.find('.rc-offline').exists()).toBe(true)
    expect(w.find('.rc-offline').attributes('title')).toBe('存储设备未连接')
    w.unmount()
  })

  it('available 命中不渲染离线标记', () => {
    const w = mountCard(resourceHit())
    expect(w.find('.rc-offline').exists()).toBe(false)
    w.unmount()
  })
})

describe('卡片 key 与 coverFailed 隔离（修复：entityKey 作 key，watch hit 重置封面错误）', () => {
  it('CARD-KEY-01：同 kind 不同 entityKey 的卡片独立渲染，不交叉污染', () => {
    const h1 = resourceHit({ entityKey: 'resource::games::a', resourceId: 'a', name: '资源A' })
    const h2 = resourceHit({ entityKey: 'resource::games::b', resourceId: 'b', name: '资源B' })
    const w1 = mountCard(h1)
    const w2 = mountCard(h2)
    expect(w1.find('.rc-title').text()).toBe('资源A')
    expect(w2.find('.rc-title').text()).toBe('资源B')
    w1.unmount()
    w2.unmount()
  })

  it('CARD-COVER-01：旧实体 image error 后刷新为新实体，coverFailed 重置新封面正常渲染', async () => {
    const w1 = mountCard(resourceHit({ entityKey: 'resource::games::old', resourceId: 'old', resourcePayload: { coverPath: '/bad.png' } }))
    await w1.find('img.rc-cover-image').trigger('error')
    expect((w1.vm as any).coverFailed).toBe(true)

    // setProps 模拟 Vue 的 hit 变化（watch hit 应重置 coverFailed）
    await w1.setProps({ hit: resourceHit({ entityKey: 'resource::games::new', resourceId: 'new', resourcePayload: { coverPath: '/good.png' } }) })
    expect((w1.vm as any).coverFailed).toBe(false)
    expect(w1.find('img.rc-cover-image').exists()).toBe(true)
    w1.unmount()
  })

  it('CARD-SENSITIVE-01：entityKey 不出现在 DOM 文本或属性中（Vue key 非 DOM 属性）', () => {
    const w = mountCard(resourceHit({ entityKey: 'resource::games::secret-key' }))
    expect(w.html()).not.toContain('secret-key')
    w.unmount()
  })
})

describe('shared fallback identity and decorative semantics', () => {
  it.each([
    ['games', 'game'], ['game', 'game'], ['software', 'software'], ['soft', 'software'],
    ['manga', 'manga'], ['image', 'manga'], ['images', 'manga'], ['comic', 'manga'],
    ['singleImage', 'single-image'], ['single-image', 'single-image'], ['photo', 'single-image'],
    ['video', 'video'], ['movie', 'video'], ['videos', 'video'],
    ['videoFolder', 'anime'], ['animation', 'anime'], ['anime-series', 'anime'],
    ['novel', 'novel'], ['novels', 'novel'], ['website', 'website'], ['websites', 'website'],
    ['audio', 'audio'], ['audioFolder', 'audio'], ['audios', 'audio'], ['other', 'other'],
    ['unknown-custom-label', 'placeholder'], ['constructor', 'placeholder'],
  ])('uses shared identity for resource and folder %s', (type, icon) => {
    for (const hit of [resourceHit({ resourceType: type, resourcePayload: {} }), folderHit({ pageId: type })]) {
      const w = mountCard(hit)
      const svg = w.get('.rc-cover-icon svg')
      expect(svg.attributes('data-icon-key')).toBe(icon)
      expect(svg.attributes('aria-hidden')).toBe('true')
      expect(svg.attributes('role')).toBeUndefined()
      expect(svg.attributes('width')).toBe('32')
      expect(svg.attributes('height')).toBe('32')
      w.unmount()
    }
  })

  it('uses a shared resource collection glyph for media groups', () => {
    const w = mountCard(groupHit())
    expect(w.get('.rc-group-placeholder svg').attributes('data-icon-key')).toBe('resource-view')
    w.unmount()
  })

  it('preserves successful covers, switches failed covers to their identity, and preserves events', async () => {
    const hit = resourceHit({ resourceType: 'manga', resourcePayload: { coverPath: '/covers/中文 #?%.png' } })
    const w = mountCard(hit, { feedbackEnabled: true })
    expect(w.get('img').attributes('src')).toBe('file:///covers/%E4%B8%AD%E6%96%87%20%23%3F%25.png')
    await w.get('img').trigger('load')
    expect(w.find('.rc-cover-icon').exists()).toBe(false)
    await w.get('img').trigger('error')
    expect(w.find('img').exists()).toBe(false)
    expect(w.get('.rc-cover-icon svg').attributes('data-icon-key')).toBe('manga')
    await w.get('.rc-title-select').trigger('click')
    expect(w.emitted('select')).toEqual([[hit]])
    await w.findAll('.rc-feedback-btn')[0].trigger('click')
    await w.findAll('.rc-feedback-btn')[1].trigger('click')
    expect(w.emitted('dismiss')).toEqual([[hit.entityKey]])
    expect(w.emitted('reduceTag')).toEqual([['RPG']])
    w.unmount()
  })

  it.each(['cover', 'thumbnail'])('supports the existing %s source priority', key => {
    const w = mountCard(resourceHit({ resourcePayload: { [key]: 'file:///covers/a%23b.png?v=1#preview' } }))
    expect(w.get('img').attributes('src')).toBe('file:///covers/a%23b.png?v=1#preview')
    w.unmount()
  })
})


describe('cover source replacement within a retained hit', () => {
  it('resets a failed source after nested cover mutation, including removal and thumbnail fallback', async () => {
    const hit = reactive(resourceHit({ resourcePayload: { coverPath: '/bad.png', thumbnail: '/thumb #.png' } }))
    const w = mountCard(hit)
    await w.get('img').trigger('error')
    expect(w.find('img').exists()).toBe(false)
    hit.resourcePayload!.coverPath = '/new #.png'
    await nextTick()
    expect(w.get('img').attributes('src')).toBe('file:///new%20%23.png')
    hit.resourcePayload!.coverPath = ''
    await nextTick()
    expect(w.get('img').attributes('src')).toBe('file:///thumb%20%23.png')
    hit.resourcePayload!.thumbnail = ''
    await nextTick()
    expect(w.find('img').exists()).toBe(false)
    expect(w.get('.rc-cover-icon svg').attributes('data-icon-key')).toBe('game')
    w.unmount()
  })
})
