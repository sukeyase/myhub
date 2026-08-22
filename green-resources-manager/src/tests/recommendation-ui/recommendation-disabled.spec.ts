/**
 * 推荐开关与禁用测试（Phase 19 Round 2，测试矩阵 disable/toggle/deferred/broadcast/四语言）
 *
 * 隔离：全部 mock IPC，不访问真实数据库 / SaveData。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import i18n, { setLanguage, getCurrentLanguage } from '../../locales'
import saveManager from '../../utils/SaveManager'
import { useRecommendations } from '../../composables/useRecommendations'
import { inspectUnifiedDeepLink } from '../../utils/recommendationDeepLink'
import type { RecommendationResult } from '../../types/recommendation'

const originalLanguage = getCurrentLanguage()

beforeEach(() => {
  setLanguage('zh-CN')
  ;(window as any).electronAPI = {
    recommendQuery: vi.fn(),
    sqliteSaveSettings: vi.fn().mockResolvedValue({ ok: true }),
    sqliteGetSettings: vi.fn().mockResolvedValue({ ok: true, settings: { defaultTheme: 'auto' } }),
  }
  vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({ recommendations: { enabled: true } } as any)
})

afterEach(() => {
  delete (window as any).electronAPI
  vi.restoreAllMocks()
  saveManager.__resetSettingsSaveStateForTest()
  setLanguage(originalLanguage)
})

describe('推荐关闭零 recommendQuery', () => {
  it('settings.recommendations.enabled=false → 不发起 IPC，disabled=true', async () => {
    const mock = (window as any).electronAPI.recommendQuery as ReturnType<typeof vi.fn>
    vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({ recommendations: { enabled: false } } as any)

    const w = mount(defineComponent({
      setup() { const rec = useRecommendations({ context: { kind: 'home' } }); return { rec } },
      render() { return h('div') },
    }))
    const rec = (w.vm as any).rec
    rec.refresh()
    await flushPromises()
    expect(mock).not.toHaveBeenCalled()
    expect(rec.state.disabled).toBe(true)
    w.unmount()
  })

  it('后端 disabled:true 返回时 hits 清空', async () => {
    const mock = (window as any).electronAPI.recommendQuery as ReturnType<typeof vi.fn>
    mock.mockResolvedValue({ ok: true, data: { hits: [], total: 0, disabled: true, warnings: [] } } satisfies RecommendationResult)
    const w = mount(defineComponent({
      setup() { const rec = useRecommendations({ context: { kind: 'home' } }); return { rec } },
      render() { return h('div') },
    }))
    const rec = (w.vm as any).rec
    rec.refresh()
    await flushPromises()
    expect(rec.state.disabled).toBe(true)
    expect(rec.state.hits).toHaveLength(0)
    w.unmount()
  })
})

describe('设置持久化与广播', () => {
  it('关闭推荐保存 → sqliteSaveSettings 携带 enabled:false', async () => {
    const saveMock = (window as any).electronAPI.sqliteSaveSettings as ReturnType<typeof vi.fn>
    saveMock.mockResolvedValue({ ok: true })
    const result = await saveManager.saveSettings({ recommendations: { enabled: false }, theme: 'auto' })
    expect(result).toBe(true)
    expect(saveMock).toHaveBeenCalledTimes(1)
    expect(saveMock.mock.calls[0][0].recommendations.enabled).toBe(false)
  })

  it('recommendations-toggled CustomEvent 携带 enabled 值', () => {
    let received: boolean | null = null
    const handler = (e: Event) => { received = (e as CustomEvent).detail.enabled }
    window.addEventListener('recommendations-toggled', handler)
    window.dispatchEvent(new CustomEvent('recommendations-toggled', { detail: { enabled: false } }))
    expect(received).toBe(false)
    window.removeEventListener('recommendations-toggled', handler)
  })
})

describe('四语言 settings.recommendations key 完整性', () => {
  it('四种语言均有 title / description / saveFailed', () => {
    for (const l of ['zh-CN', 'zh-TW', 'en', 'ja']) {
      const r = (i18n.global.getLocaleMessage(l) as any).settings?.recommendations
      expect(r).toBeDefined()
      expect(r.title).toBeTypeOf('string')
      expect(r.description).toBeTypeOf('string')
      expect(r.saveFailed).toBeTypeOf('string')
    }
  })

  it('四语言结构一致（键集相同）', () => {
    const base = Object.keys((i18n.global.getLocaleMessage('zh-CN') as any).settings.recommendations).sort()
    for (const l of ['zh-TW', 'en', 'ja']) {
      expect(Object.keys((i18n.global.getLocaleMessage(l) as any).settings.recommendations).sort()).toEqual(base)
    }
  })
})

describe('合法深链 mixed/partial 边界', () => {
  it('仅 folderId + pageId 判为 folder（不被 pageId 共享字段触发 mixed）', () => {
    expect(inspectUnifiedDeepLink({ folderId: 'f1', pageId: 'games' }, 'games').kind).toBe('folder')
  })
  it('空 query → none', () => {
    expect(inspectUnifiedDeepLink({}, 'games').kind).toBe('none')
  })
  it('非法 action（非 open）→ invalid', () => {
    expect(inspectUnifiedDeepLink({ resourceId: 'r1', resourceType: 'games', pageId: 'games', action: 'delete' }, 'games').kind).toBe('invalid')
  })
  it('数组类型字段被拒绝 → invalid', () => {
    expect(inspectUnifiedDeepLink({ resourceId: ['r1', 'r2'], resourceType: 'games', pageId: 'games' }, 'games').kind).toBe('invalid')
  })
})
