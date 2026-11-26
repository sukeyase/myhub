/**
 * 文件夹推荐集成测试（Phase 19 Round 2 v4 final）
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import i18n, { setLanguage, getCurrentLanguage } from '../../locales'
import saveManager from '../../utils/SaveManager'
import { useRecommendations } from '../../composables/useRecommendations'
import { useFolderRecommendation } from '../../composables/useFolderRecommendation'
import FolderTreeChildren from '../../components/FolderTreeChildren.vue'
import type { RecommendationContext, RecommendationResult } from '../../types/recommendation'
import { emitRendererEvent } from '../../services/rendererEventBus'

const originalLanguage = getCurrentLanguage()
let recommendQueryMock: ReturnType<typeof vi.fn>

// Folder fixture: single-level
function makeFolder(id: string, name?: string) {
  return { id, name: name || `文件夹-${id}`, resourceType: 'game', pageId: 'games', defaultOpenMode: 'expand', tags: [] }
}

// Build a 3-level childrenCache: root→{A,B}, A→{A1}, A1→{A1a}
function makeThreeLevelCache() {
  const m = new Map<string, { folders: any[]; resources: any[]; loadedAt: number }>()
  m.set('__root__', { folders: [makeFolder('A'), makeFolder('B')], resources: [], loadedAt: 1 })
  m.set('A', { folders: [makeFolder('A1')], resources: [], loadedAt: 1 })
  m.set('A1', { folders: [makeFolder('A1a')], resources: [], loadedAt: 1 })
  m.set('B', { folders: [], resources: [], loadedAt: 1 })
  m.set('A1a', { folders: [], resources: [], loadedAt: 1 })
  return m
}

beforeEach(() => {
  setLanguage('zh-CN')
  recommendQueryMock = vi.fn().mockResolvedValue({
    ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] },
  } satisfies RecommendationResult)
  ;(window as any).electronAPI = { recommendQuery: recommendQueryMock }
  vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({ recommendations: { enabled: true } } as any)
})

afterEach(() => {
  delete (window as any).electronAPI
  vi.restoreAllMocks()
  saveManager.__resetSettingsSaveStateForTest()
  setLanguage(originalLanguage)
})

// ------- useFolderRecommendation composable -------
describe('useFolderRecommendation 生产 composable', () => {
  it('展开 → activeRecommendationFolderId = folderId', () => {
    const expanded = new Set<string>()
    const tree = {
      isExpanded: (id: string) => expanded.has(id),
      toggleExpand: (id: string) => { if (expanded.has(id)) expanded.delete(id); else expanded.add(id) },
    }
    const { activeRecommendationFolderId, handleFolderRecToggle } = useFolderRecommendation({
      folderTree: tree, currentPageId: ref('games'),
    })
    handleFolderRecToggle('A')
    expect(activeRecommendationFolderId.value).toBe('A')
  })

  it('折叠当前 active → 清空', () => {
    const expanded = new Set(['A'])
    const tree = {
      isExpanded: (id: string) => expanded.has(id),
      toggleExpand: (id: string) => { expanded.delete(id) },
    }
    const { activeRecommendationFolderId, handleFolderRecToggle } = useFolderRecommendation({
      folderTree: tree, currentPageId: ref('games'),
    })
    handleFolderRecToggle('A')
    expect(activeRecommendationFolderId.value).toBeNull()
  })

  it('B active 时折叠 A → 保持 B', () => {
    const expanded = new Set(['A', 'B'])
    const tree = {
      isExpanded: (id: string) => expanded.has(id),
      toggleExpand: (id: string) => { expanded.delete(id) },
    }
    const { activeRecommendationFolderId, handleFolderRecToggle } = useFolderRecommendation({
      folderTree: tree, currentPageId: ref('games'),
    })
    activeRecommendationFolderId.value = 'B'
    handleFolderRecToggle('A')
    expect(activeRecommendationFolderId.value).toBe('B')
  })
})

// ------- nullable context -------
describe('useRecommendations nullable context', () => {
  it('null → 零 recommendQuery', async () => {
    const ctx = ref<RecommendationContext | null>(null)
    const w = mount(defineComponent({
      setup() { const rec = useRecommendations({ context: ctx, limit: 3 }); return { rec } },
      render() { return h('div') },
    }))
    await flushPromises()
    expect(recommendQueryMock).not.toHaveBeenCalled()
    w.unmount()
  })

  it('A→B 切换，A 晚到丢弃', async () => {
    let resolveA: (v: any) => void = () => {}
    recommendQueryMock
      .mockImplementationOnce(() => new Promise(r => { resolveA = r }))
      .mockResolvedValueOnce({
        ok: true, data: { hits: [{ kind: 'resource' as const, entityKey: 'e1', pageId: 'g', name: 'B命中', tags: [], score: 0.9, reasons: [], availability: 'available' as const }], total: 1, disabled: false, warnings: [] },
      } satisfies RecommendationResult)

    const ctx = ref<RecommendationContext | null>(null)
    const w = mount(defineComponent({
      setup() { const rec = useRecommendations({ context: ctx, limit: 3 }); return { rec } },
      render() { return h('div') },
    }))
    await flushPromises()
    recommendQueryMock.mockClear()
    ctx.value = { kind: 'folder', folderId: 'fA', pageId: 'games' }
    await flushPromises()
    ctx.value = { kind: 'folder', folderId: 'fB', pageId: 'games' }
    await flushPromises()
    resolveA({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })
    await flushPromises()
    const rec = (w.vm as any).rec
    expect(rec.state.hits[0]?.name).toBe('B命中')
    w.unmount()
  })
})

// ------- FolderTreeChildren 真实 mount 测试 -------
describe('FolderTreeChildren 真实挂载 — toggle + slot', () => {
  const EXP_A_A1 = new Set(['A', 'A1'])
  const nodeStates = {
    A: { loading: false, error: null, warning: null },
    A1: { loading: false, error: null, warning: null },
  }

  it('点击子文件夹卡片 → emit toggle 携带正确 folderId', async () => {
    const cache = makeThreeLevelCache()
    const emitted: string[] = []
    const w = mount(FolderTreeChildren, {
      props: {
        pageId: 'games',
        parentFolderId: null,
        expandedIds: EXP_A_A1,
        nodeStates,
        childrenCache: cache,
      },
      global: { plugins: [i18n as any] },
      slots: { resourceCard: '<div class="rc">R</div>' },
    })
    // A1 在 A 的子节点中（因为 A 已展开）
    const a1Card = w.find('[data-folder-id="A1"] .folder-card')
    expect(a1Card.exists()).toBe(true)
    a1Card.trigger('click')
    await flushPromises()
    expect(w.emitted('toggle')).toBeTruthy()
    expect(w.emitted('toggle')![0]).toEqual(['A1'])
    w.unmount()
  }, 10000)

  it('点击孙文件夹 → toggle 穿过递归到达顶层', async () => {
    // 展开 A 和 A1 后，孙文件夹 A1a 可见在第三层
    const cache = makeThreeLevelCache()
    const expandedSet = new Set(['A', 'A1'])
    const states = { A: { loading: false, error: null, warning: null }, A1: { loading: false, error: null, warning: null } }
    const emitted: any[] = []
    const w = mount({
      components: { FolderTreeChildren },
      template: `<FolderTreeChildren
        page-id="games" :parent-folder-id="null"
        :expanded-ids="expandedIds" :node-states="nodeStates"
        :children-cache="childrenCache"
        @toggle="onToggle">
        <template #resourceCard="{ resource }"><div class="rc">{{ resource.id }}</div></template>
      </FolderTreeChildren>`,
      setup() {
        const onToggle = (fid: string) => emitted.push(fid)
        return { expandedIds: expandedSet, nodeStates: states, childrenCache: cache, onToggle }
      },
    }, { global: { plugins: [i18n as any] } })
    // 递归三层展开后，A1a 渲染
    const a1aEl = w.find('[data-folder-id="A1a"]')
    expect(a1aEl.exists()).toBe(true)
    // 找到 A1a 内部渲染的 ExpandableResourceFolderCard 并 click 触发 emit
    const a1aCard = a1aEl.find('.folder-card')
    expect(a1aCard.exists()).toBe(true)
    a1aCard.trigger('click')
    await flushPromises()
    expect(emitted).toContain('A1a')
    w.unmount()
  }, 10000)

  it('recommendation slot 在展开节点真实渲染', async () => {
    const cache = makeThreeLevelCache()
    const w = mount({
      components: { FolderTreeChildren },
      template: `<FolderTreeChildren
        page-id="games" :parent-folder-id="null"
        :expanded-ids="expandedIds" :node-states="nodeStates"
        :children-cache="childrenCache">
        <template #resourceCard="{ resource }"><div class="rc">R</div></template>
        <template #recommendation="{ folderId }"><div :data-rec-folder="folderId" class="rec-slot">推荐{{ folderId }}</div></template>
      </FolderTreeChildren>`,
      setup() {
        return { expandedIds: EXP_A_A1, nodeStates, childrenCache: cache }
      },
    }, { global: { plugins: [i18n as any] } })
    // A 在第一层，A1 在递归第二层
    const recSlots = w.findAll('.rec-slot')
    const recFolderIds = recSlots.map(el => el.attributes('data-rec-folder'))
    expect(recFolderIds).toContain('A')
    expect(recFolderIds).toContain('A1')
    w.unmount()
  }, 10000)
})

// ------- typed recommendations-toggled -------
describe('recommendations-toggled typed signal consumption', () => {
  it('enabled=false → disable', async () => {
    const ctx = ref<RecommendationContext | null>({ kind: 'home' })
    const w = mount(defineComponent({
      setup() { const rec = useRecommendations({ context: ctx, limit: 3 }); return { rec } },
      render() { return h('div') },
    }))
    await flushPromises()
    recommendQueryMock.mockClear()
    emitRendererEvent('recommendations-toggled', { enabled: false })
    await flushPromises()
    const rec = (w.vm as any).rec
    expect(rec.state.disabled).toBe(true)
    expect(recommendQueryMock).not.toHaveBeenCalled()
    w.unmount()
  })

  it('unmount 后 listener 移除', async () => {
    const ctx = ref<RecommendationContext | null>({ kind: 'home' })
    const w = mount(defineComponent({
      setup() { const rec = useRecommendations({ context: ctx, limit: 3 }); return { rec } },
      render() { return h('div') },
    }))
    w.unmount()
    recommendQueryMock.mockClear()
    emitRendererEvent('recommendations-toggled', { enabled: true })
    await flushPromises()
    expect(recommendQueryMock).not.toHaveBeenCalled()
  })
})
