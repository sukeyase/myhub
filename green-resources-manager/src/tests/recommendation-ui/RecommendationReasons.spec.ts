/**
 * RecommendationReasons 测试（Phase 19 Round 1，设计报告 v11 §4.2 / §16.1）
 *
 * 覆盖：
 * - 六种理由码 × 四语言文案（24 用例，文案与设计报告 §4.2 完全一致）
 * - 四语言 recommendation 命名空间 key 全量一致（从生产 i18n 注册入口遍历验证）
 * - Round 1 反馈按钮不渲染（feedbackEnabled=false：无"不感兴趣"、无"减少 Tag"）
 *
 * 隔离：仅挂载组件 + 生产 i18n（src/locales 注册入口），无任何 IPC / 数据库访问。
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import i18n, { setLanguage, getCurrentLanguage } from '../../locales'
import RecommendationReasons from '../../components/recommendation/RecommendationReasons.vue'
import RecommendationCard from '../../components/recommendation/RecommendationCard.vue'
import type { RecommendationReason, RecommendationReasonCode } from '../../types/recommendation'

const originalLanguage = getCurrentLanguage()
const ALL_REASON_CODES: RecommendationReasonCode[] = [
  'tag-overlap', 'favorite', 'recent-activity', 'recently-added', 'folder-collapse', 'group-members',
]
const ALL_LOCALES = ['zh-CN', 'zh-TW', 'en', 'ja'] as const

/** 设计报告 §4.2 精确文案 */
const EXPECTED_REASON_TEXT: Record<string, Record<string, string>> = {
  'tag-overlap': { 'zh-CN': '标签相似', 'zh-TW': '標籤相似', en: 'Similar tags', ja: 'タグが似ています' },
  'favorite': { 'zh-CN': '您收藏过类似资源', 'zh-TW': '您收藏過類似資源', en: 'Similar to favorites', ja: 'お気に入りに類似' },
  'recent-activity': { 'zh-CN': '最近浏览过', 'zh-TW': '最近瀏覽過', en: 'Recent activity', ja: '最近のアクティビティ' },
  'recently-added': { 'zh-CN': '最近新增', 'zh-TW': '最近新增', en: 'Recently added', ja: '最近追加' },
  'folder-collapse': { 'zh-CN': '文件夹中多项匹配', 'zh-TW': '資料夾中多項匹配', en: 'Multiple matches', ja: 'フォルダに複数一致' },
  'group-members': { 'zh-CN': '媒体组相关成员', 'zh-TW': '媒體組相關成員', en: 'Group members', ja: 'グループメンバー' },
}

afterEach(() => {
  setLanguage(originalLanguage)
  vi.restoreAllMocks()
})

function reasonsOf(code: RecommendationReasonCode): RecommendationReason[] {
  return [{ code, detail: 'x' }]
}

function mountReasons(reasons: RecommendationReason[]) {
  return mount(RecommendationReasons, {
    global: { plugins: [i18n as any] },
    props: { reasons },
  })
}

function mountCardWithFeedback(feedbackEnabled: boolean) {
  return mount(RecommendationCard, {
    global: { plugins: [i18n as any] },
    props: {
      feedbackEnabled,
      hit: {
        kind: 'resource',
        entityKey: 'resource::games::r1',
        pageId: 'games',
        name: '测试',
        tags: ['rpg'],
        score: 0.9,
        reasons: [{ code: 'tag-overlap', detail: 'x' }],
        availability: 'available',
        resourceType: 'games',
        resourceId: 'r1',
        matchedTagCanonicals: ['rpg'],
      },
    },
  })
}

describe('六种理由 × 四语言（设计报告 §4.2，共 24 用例）', () => {
  for (const locale of ALL_LOCALES) {
    for (const code of ALL_REASON_CODES) {
      it(`[${locale}] ${code} → "${EXPECTED_REASON_TEXT[code][locale]}"`, () => {
        setLanguage(locale)
        const w = mountReasons(reasonsOf(code))
        expect(w.find('.rec-reason-primary').text()).toBe(EXPECTED_REASON_TEXT[code][locale])
        w.unmount()
      })
    }
  }
})

describe('主/副理由渲染顺序（设计报告 §4.1，UI 不自行排序）', () => {
  it('reasons[0] 为主理由，reasons[1] 为副理由（hover title）', () => {
    setLanguage('zh-CN')
    const w = mountReasons([
      { code: 'tag-overlap', detail: 'x' },
      { code: 'favorite', detail: 'y' },
    ])
    expect(w.find('.rec-reason-primary').text()).toBe('标签相似')
    expect(w.find('.rec-reason-secondary').text()).toBe('您收藏过类似资源')
    expect(w.find('.rec-reason-secondary').attributes('title')).toBe('您收藏过类似资源')
    w.unmount()
  })

  it('仅有主理由时不渲染副理由节点', () => {
    setLanguage('zh-CN')
    const w = mountReasons([{ code: 'recently-added', detail: 'x' }])
    expect(w.find('.rec-reason-primary').text()).toBe('最近新增')
    expect(w.find('.rec-reason-secondary').exists()).toBe(false)
    w.unmount()
  })
})

describe('四语言 recommendation 命名空间 key 全量（生产 i18n 注册入口）', () => {
  function keyTree(obj: Record<string, unknown>, prefix = ''): string[] {
    const out: string[] = []
    for (const [k, v] of Object.entries(obj)) {
      if (v !== null && typeof v === 'object') out.push(...keyTree(v as Record<string, unknown>, `${prefix}${k}.`))
      else out.push(`${prefix}${k}`)
    }
    return out.sort()
  }

  it('四种语言 recommendation 键树完全一致且覆盖全部契约键', () => {
    const get = (l: string) => (i18n.global.getLocaleMessage(l) as any).recommendation
    const base = keyTree(get('zh-CN'))
    expect(base.length).toBeGreaterThanOrEqual(20)

    for (const locale of ALL_LOCALES) {
      expect(keyTree(get(locale))).toEqual(base)
    }

    // 契约键全量存在（设计报告 §16.1）
    const required = [
      'refresh', 'loading', 'empty', 'error', 'databaseBusy', 'driveOffline',
      'generalRecommendation', 'notInterested', 'reduceTag', 'clearFeedback',
      'clearFeedbackConfirm', 'feedbackSaveFailed', 'feedbackLoadFailed',
      'reasons.tagOverlap', 'reasons.favorite', 'reasons.recentActivity',
      'reasons.recentlyAdded', 'reasons.folderCollapse', 'reasons.groupMembers',
      'folderSummary.hitsInFolder', 'folderSummary.expandToSee',
    ]
    for (const key of required) {
      expect(base).toContain(key)
    }
  })

  it('占位符键携带参数（reduceTag {tag} / hitsInFolder {count}）', () => {
    const zh = (i18n.global.getLocaleMessage('zh-CN') as any).recommendation
    expect(zh.reduceTag).toContain('{tag}')
    expect(zh.folderSummary.hitsInFolder).toContain('{count}')
    for (const locale of ALL_LOCALES) {
      const m = (i18n.global.getLocaleMessage(locale) as any).recommendation
      expect(m.reduceTag).toContain('{tag}')
      expect(m.folderSummary.hitsInFolder).toContain('{count}')
    }
  })
})

describe('Round 1 反馈按钮不渲染（feedbackEnabled=false，设计报告 §3.1 / §14）', () => {
  it('feedbackEnabled=false 时无"不感兴趣"按钮', () => {
    const w = mountCardWithFeedback(false)
    expect(w.text()).not.toContain('不感兴趣')
    expect(w.find('.rc-feedback').exists()).toBe(false)
    w.unmount()
  })

  it('feedbackEnabled=false 时无"减少 Tag"按钮（不实现 localStorage 反馈）', () => {
    const w = mountCardWithFeedback(false)
    expect(w.text()).not.toContain('减少')
    expect(w.find('.rc-feedback-btn').exists()).toBe(false)
    w.unmount()
  })
})
