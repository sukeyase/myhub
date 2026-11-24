/**
 * Phase 10: folder-inline-expand tests
 *
 * Expansion race tests use real useInlineFolderExpansion with deferred Promises.
 * Mutation-refresh tests combine real useResourceFolderActions +
 * useInlineFolderMutationRefresh exactly as GenericResourceView wires them.
 * MediaCard type & multi-select tests go through real FolderChildrenGrid.
 */
import { describe, it, expect, vi, afterEach, beforeEach, beforeAll } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'

import { createI18n } from 'vue-i18n'

// Minimal i18n mock for Options API components ($t): returns the key as-is.
const _fi18nMock = { $t: (k: string, _args?: any) => k }
// Minimal i18n plugin for Composition API components (useI18n): empty messages.
const _fi18nPlugin = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })
import FolderChildrenGrid from '../components/FolderChildrenGrid.vue'
import ExpandableResourceFolderCard from '../components/ExpandableResourceFolderCard.vue'
import { useInlineFolderExpansion } from '../composables/useInlineFolderExpansion'
import { useInlineFolderMutationRefresh } from '../composables/useInlineFolderMutationRefresh'
import { useResourceFolderActions } from '../composables/useResourceFolderActions'
import { useResourceFolders } from '../composables/useResourceFolders'
import { Audio } from '../configs/resources/audio'
import { AudioFolder } from '../configs/resources/audioFolder'

// ============================================================================
// Stubs
// ============================================================================
const MEDIACARD_STUB = {
  template: `<div class="media-card-stub"
    :data-mc-type="type"
    :data-mc-multiselect="isMultiSelectMode ? 'true' : 'false'"
    :data-mc-selected="isSelected ? 'true' : 'false'"
    @click.stop="handleClick"
    @contextmenu.prevent="$emit('contextmenu', $event, item)">
    <span class="mc-name">{{ item.name?.value || item.name }}</span>
    <button class="mc-action" @click.stop="$emit('action', item)">action</button>
    <button class="mc-toggle" @click.stop="$emit('toggle-select', item)">toggle</button>
  </div>`,
  props: ['item','type','isElectronEnvironment','fileExists','scale','isRunning','isMultiSelectMode','isSelected'],
  emits: ['click','contextmenu','action','toggle-select'],
  methods: { handleClick() { this.isMultiSelectMode ? this.$emit('toggle-select',this.item) : this.$emit('click',this.item) } },
}
const FUNGRID_STUB = { template: '<div class="fun-grid-stub"><slot /></div>', props: ['mode','scale','baseWidth','minScaledWidth','maxScaledWidth','gap','padding','singleColumnOnMobile','customStyle'] }

function makeChild(id: string, name: string, resourceType = 'game') {
  return { id, name: { value: name }, resourceType: { value: resourceType }, description: { value: '' }, tags: { value: [] } }
}

// ============================================================================
// ExpandableResourceFolderCard
// ============================================================================
describe('ExpandableResourceFolderCard', () => {
  const folder = { id: 'f1', pageId: 'games', resourceType: 'game', name: 'My Folder', description: '', tags: [], defaultOpenMode: 'expand', parentFolderId: null, createdAt: '', updatedAt: '' }

  it('renders name and child count', () => { const w = mount(ExpandableResourceFolderCard, { global: { mocks: _fi18nMock }, props: { folder, childCount: 5, scale: 100, isExpanded: false } }); expect(w.text()).toContain('My Folder'); expect(w.text()).toContain('common.folders.tree.childCount'); w.unmount() })
  it('collapsed indicator visible', () => { const w = mount(ExpandableResourceFolderCard, { global: { mocks: _fi18nMock }, props: { folder, childCount: 0, scale: 100, isExpanded: false } }); expect(w.find('.folder-card-collapse-indicator').exists()).toBe(true); w.unmount() })
  it('expanded indicator + class', () => { const w = mount(ExpandableResourceFolderCard, { global: { mocks: _fi18nMock }, props: { folder, childCount: 0, scale: 100, isExpanded: true } }); expect(w.find('.folder-card-expand-indicator').exists()).toBe(true); expect(w.classes()).toContain('folder-card--expanded'); w.unmount() })
  it('click emits folder', async () => { const w = mount(ExpandableResourceFolderCard, { global: { mocks: _fi18nMock }, props: { folder, childCount: 0, scale: 100, isExpanded: false } }); await w.find('.folder-card').trigger('click'); expect(w.emitted('click')![0][0]).toEqual(folder); w.unmount() })
  it('contextmenu includes expandFolderInline', async () => { const w = mount(ExpandableResourceFolderCard, { global: { mocks: _fi18nMock }, props: { folder, childCount: 0, scale: 100, isExpanded: false } }); await w.find('.folder-card').trigger('contextmenu'); expect((w.emitted('contextmenu')![0][0] as any).menuItems.map((i: any) => i.key)).toContain('expandFolderInline'); w.unmount() })
  it('no dblclick', () => { const w = mount(ExpandableResourceFolderCard, { global: { mocks: _fi18nMock }, props: { folder, childCount: 0, scale: 100, isExpanded: false } }); expect(w.find('.folder-card').attributes('dblclick')).toBeUndefined(); w.unmount() })
})

// ============================================================================
// FolderChildrenGrid — real component with MediaCard type chain
// ============================================================================
describe('FolderChildrenGrid', () => {
  function mountGrid(o: Record<string, any> = {}) {
    return mount(FolderChildrenGrid, { props: { children: [], loading: false, error: null, warning: null, folderId: 'f-test', scale: 100, isElectronEnvironment: false, isMultiSelectMode: false, fileExists: () => true, isRunning: () => false, isSelected: () => false, ...o }, global: { stubs: { MediaCard: MEDIACARD_STUB, FunGrid: FUNGRID_STUB } } })
  }

  it('loading → skeleton', () => { expect(mountGrid({ loading: true }).find('.children-loading').exists()).toBe(true) })
  it('error → message + retry', () => { const w = mountGrid({ error: 'fail' }); expect(w.text()).toContain('fail'); expect(w.find('.btn-retry').exists()).toBe(true) })
  it('empty → import', () => { const w = mountGrid(); expect(w.text()).toContain('此文件夹为空'); expect(w.find('.btn-import').exists()).toBe(true) })
  it('all unsupported → warning, no import', () => { const w = mountGrid({ warning: '有 3 个资源类型暂不支持' }); expect(w.text()).toContain('有 3 个'); expect(w.find('.btn-import').exists()).toBe(false) })
  it('partial unsupported → grid + banner', () => { const w = mountGrid({ children: [makeChild('a','A')], warning: '有 2 个…已显示 1 个' }); expect(w.find('.children-warning-banner').exists()).toBe(true); expect(w.find('.media-card-stub').exists()).toBe(true) })
  it('search no results', async () => { const w = mountGrid({ children: [makeChild('a','AAA')] }); (w.vm as any).inputQuery = 'ZZZ'; (w.vm as any).appliedQuery = 'ZZZ'; await nextTick(); expect(w.text()).toContain('未找到匹配资源') })
  it('NFC search', async () => { const w = mountGrid({ children: [makeChild('a','café')] }); (w.vm as any).inputQuery = 'café'; (w.vm as any).appliedQuery = 'café'; await nextTick(); expect(w.find('.media-card-stub').exists()).toBe(true) })
  it('200ms debounce', async () => { vi.useFakeTimers(); const w = mountGrid({ children: [makeChild('a','T')] }); const vm = w.vm as any; vm.inputQuery = 'T'; vm.onSearchInput(); expect(vm.appliedQuery).toBe(''); vi.advanceTimersByTime(200); expect(vm.appliedQuery).toBe('T'); vi.useRealTimers() })
  it('search resets visibleCount', async () => { vi.useFakeTimers(); const c = Array.from({ length: 50 }, (_, i) => makeChild(String(i), `C${i}`)); const w = mountGrid({ children: c }); const vm = w.vm as any; vm.visibleCount = 48; vm.inputQuery = 'C'; vm.onSearchInput(); vi.advanceTimersByTime(200); expect(vm.visibleCount).toBe(24); vi.useRealTimers() })
  it('initial 24', () => { expect(mountGrid({ children: Array.from({ length: 50 }, (_, i) => makeChild(String(i), `C${i}`)) }).vm.visibleFilteredChildren.length).toBe(24) })
  it('loadMore +24', () => { const c = Array.from({ length: 50 }, (_, i) => makeChild(String(i), `C${i}`)); const w = mountGrid({ children: c }); (w.vm as any).loadMore(); expect((w.vm as any).visibleCount).toBe(48) })
  it('Math.min boundary', () => { const c = Array.from({ length: 30 }, (_, i) => makeChild(String(i), `C${i}`)); const w = mountGrid({ children: c }); (w.vm as any).loadMore(); expect((w.vm as any).visibleCount).toBe(30) })
  it('1000 → 24', () => { expect(mountGrid({ children: Array.from({ length: 1000 }, (_, i) => makeChild(String(i), `C${i}`)) }).findAll('.media-card-stub').length).toBe(24) })
  it('import emits folderId', async () => { const w = mountGrid(); await w.find('.btn-import').trigger('click'); expect(w.emitted('import-resources')![0][0]).toBe('f-test') })
  it('retry emits folderId', async () => { const w = mountGrid({ error: 'fail' }); await w.find('.btn-retry').trigger('click'); expect(w.emitted('retry')![0][0]).toBe('f-test') })
  it('folderId change resets', async () => { const c = Array.from({ length: 50 }, (_, i) => makeChild(String(i), `C${i}`)); const w = mountGrid({ children: c, folderId: 'old' }); const vm = w.vm as any; vm.visibleCount = 48; vm.inputQuery = 'T'; vm.appliedQuery = 'T'; await w.setProps({ folderId: 'new' }); await nextTick(); expect(vm.inputQuery).toBe(''); expect(vm.appliedQuery).toBe(''); expect(vm.visibleCount).toBe(24) })
  it('clearSearch resets all', () => { const c = Array.from({ length: 50 }, (_, i) => makeChild(String(i), `C${i}`)); const w = mountGrid({ children: c }); const vm = w.vm as any; vm.inputQuery = 'X'; vm.appliedQuery = 'X'; vm.visibleCount = 48; vm.debounceTimer = setTimeout(() => {}, 999); vm.clearSearch(); expect(vm.inputQuery).toBe(''); expect(vm.appliedQuery).toBe(''); expect(vm.visibleCount).toBe(24) })

  // ---- MediaCard type chain ----
  function mcType(rt: string) {
    const child = { id: 't1', name: { value: 'T' }, resourceType: { value: rt }, description: { value: '' }, tags: { value: [] } }
    return mountGrid({ children: [child] }).find('.media-card-stub').attributes('data-mc-type')
  }
  describe('MediaCard type chain', () => {
    it('game → game', () => expect(mcType('game')).toBe('game'))
    it('software → game', () => expect(mcType('software')).toBe('game'))
    it('movie → video', () => expect(mcType('movie')).toBe('video'))
    it('video → video', () => expect(mcType('video')).toBe('video'))
    it('animation → anime', () => expect(mcType('animation')).toBe('anime'))
    it('videoFolder → anime', () => expect(mcType('videoFolder')).toBe('anime'))
    it('single-image → singleimage', () => expect(mcType('single-image')).toBe('singleimage'))
    it('audioFolder → audio', () => expect(mcType('audioFolder')).toBe('audio'))
    it('website → website', () => expect(mcType('website')).toBe('website'))
    it('unknown → other', () => expect(mcType('bogus')).toBe('other'))
  })

  // ---- Multi-select ----
  describe('multi-select', () => {
    it('isMultiSelectMode + isSelected reflected', () => { const w = mountGrid({ children: [makeChild('s1','S')], isMultiSelectMode: true, isSelected: (c: any) => String(c.id) === 's1' }); const e = w.find('.media-card-stub'); expect(e.attributes('data-mc-multiselect')).toBe('true'); expect(e.attributes('data-mc-selected')).toBe('true') })
    it('isSelected false → false', () => { const w = mountGrid({ children: [makeChild('s1','S')], isMultiSelectMode: true, isSelected: () => false }); expect(w.find('.media-card-stub').attributes('data-mc-selected')).toBe('false') })
    it('multiSelect click → toggle-select', async () => { const w = mountGrid({ children: [makeChild('s1','S')], isMultiSelectMode: true }); await w.find('.media-card-stub').trigger('click'); expect(w.emitted('toggle-select')).toBeTruthy(); expect(w.emitted('show-detail')).toBeFalsy() })
    it('normal click → show-detail', async () => { const w = mountGrid({ children: [makeChild('s1','S')] }); await w.find('.media-card-stub').trigger('click'); expect(w.emitted('show-detail')).toBeTruthy(); expect(w.emitted('toggle-select')).toBeFalsy() })
  })
})

// ============================================================================
// useInlineFolderExpansion — real composable with deferred Promises
// ============================================================================
describe('useInlineFolderExpansion', () => {
  function deferred<T>() { let r!: (v: T) => void, j!: (e: any) => void; const p = new Promise<T>((a, b) => { r = a; j = b }); return { promise: p, resolve: r, reject: j } }
  function mk() { const fn = vi.fn(); const e = useInlineFolderExpansion({ getChildResourcesResult: fn, getItems: () => [] }); return { e, fn } }
  function raw(id: string, name: string) { return { id, name, resourceType: 'game', description: '', tags: [], resourcePath: '/g', coverPath: '', addedDate: new Date().toISOString() } }

  it('A→B→C: only C writes', async () => {
    const { e, fn } = mk(); const a = deferred<any>(), b = deferred<any>(), c = deferred<any>()
    fn.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise).mockReturnValueOnce(c.promise)
    e.expandFolder('A'); e.expandFolder('B'); e.expandFolder('C')
    c.resolve({ ok: true, data: [raw('c1','C1')] }); await c.promise
    expect(e.expandedChildren.value[0].name.value).toBe('C1')
    a.resolve({ ok: true, data: [raw('a1','A1')] }); b.resolve({ ok: true, data: [raw('b1','B1')] })
    await Promise.allSettled([a.promise, b.promise])
    expect(e.expandedFolderId.value).toBe('C'); expect(e.expandedChildren.value[0].name.value).toBe('C1')
  })
  it('collapse during load → late ignored, loading false', async () => {
    const { e, fn } = mk(); const d = deferred<any>(); fn.mockReturnValueOnce(d.promise)
    e.expandFolder('A'); expect(e.expandedChildrenLoading.value).toBe(true)
    e.collapseFolder(); expect(e.expandedFolderId.value).toBeNull(); expect(e.expandedChildrenLoading.value).toBe(false)
    d.resolve({ ok: true, data: [raw('x','X')] }); await d.promise
    expect(e.expandedFolderId.value).toBeNull(); expect(e.expandedChildren.value.length).toBe(0)
  })
  it('dispose → late rejected', async () => { const { e, fn } = mk(); const d = deferred<any>(); fn.mockReturnValueOnce(d.promise); e.expandFolder('A'); e.dispose(); d.resolve({ ok: true, data: [raw('x','X')] }); await d.promise; expect(e.expandedChildren.value.length).toBe(0) })
  it('forceExpand re-requests', async () => { const { e, fn } = mk(); const d1 = deferred<any>(), d2 = deferred<any>(); fn.mockReturnValueOnce(d1.promise).mockReturnValueOnce(d2.promise); e.expandFolder('A'); d1.resolve({ ok: true, data: [raw('a1','First')] }); await d1.promise; e.forceExpandFolder('A'); d2.resolve({ ok: true, data: [raw('a2','Second')] }); await d2.promise; expect(fn).toHaveBeenCalledTimes(2); expect(e.expandedChildren.value[0].name.value).toBe('Second') })
  it('error → error set, loading false', async () => { const { e, fn } = mk(); const d = deferred<any>(); fn.mockReturnValueOnce(d.promise); e.expandFolder('A'); d.resolve({ ok: false, code: 'FOLDER_NOT_FOUND', message: '不存在' }); await d.promise; expect(e.expandedChildrenError.value).toBe('不存在'); expect(e.expandedChildrenLoading.value).toBe(false) })
  it('IPC throw → sanitized', async () => { const { e, fn } = mk(); fn.mockRejectedValueOnce(new Error('RAW')); e.expandFolder('A'); await nextTick(); await nextTick(); expect(e.expandedChildrenError.value).toBe('子资源通信失败，请稍后重试') })
  it('all unsupported → warning', async () => { const { e, fn } = mk(); fn.mockResolvedValueOnce({ ok: true, data: [{ id: 'b1', name: 'B', resourceType: 'bogus' }] }); e.expandFolder('A'); await nextTick(); await nextTick(); expect(e.expandedChildren.value.length).toBe(0); expect(e.expandedChildrenWarning.value).toContain('资源类型暂不支持') })
  it('partial unsupported → instances + warning', async () => { const { e, fn } = mk(); fn.mockResolvedValueOnce({ ok: true, data: [raw('g1','G'), { id: 'b1', name: 'B', resourceType: 'bogus' }] }); e.expandFolder('A'); await nextTick(); await nextTick(); expect(e.expandedChildren.value.length).toBe(1); expect(e.expandedChildrenWarning.value).toContain('已显示 1 个有效资源') })
})

// ============================================================================
// Combined production chain:
//   useResourceFolderActions + useInlineFolderMutationRefresh
//   wired exactly as GenericResourceView wires them.
// ============================================================================
describe('useResourceFolderActions + useInlineFolderMutationRefresh (combined)', () => {
  function createCombined() {
    const items = ref<any[]>([])
    const counts = ref<Record<string, number>>({ 'f-a': 2, 'f-b': 1 })
    let saveCalls = 0
    const pickerTarget = ref<any>(null)
    const showPicker = ref(false)
    let expandedId: string | null = null
    let collapsed = false
    const reloadCalls: string[] = []
    const refreshCountCalls: number[] = []
    let apiDeleteOk = true
    let apiUnassignOk = true
    let apiAssignOk = true

    const folderComposable = {
      deleteFolder: vi.fn(async () => apiDeleteOk),
      unassignResource: vi.fn(async () => apiUnassignOk),
      assignResource: vi.fn(async () => apiAssignOk),
    }

    const actions = useResourceFolderActions({
      folderComposable: folderComposable as any,
      items: items as any,
      folderChildCounts: counts,
      saveData: async () => { saveCalls++ },
      refreshFolderChildCounts: async () => { refreshCountCalls.push(Date.now()) },
      canonicalResourceType: 'game',
      folderPickerTargetResource: pickerTarget,
      showFolderPicker: showPicker,
    })

    const mr = useInlineFolderMutationRefresh({
      getExpandedFolderId: () => expandedId,
      collapseFolder: () => { collapsed = true; expandedId = null },
      reloadExpandedChildren: async (fid: string) => { reloadCalls.push(fid) },
      deleteFolder: actions.handleDeleteFolder,
      unassignResource: actions.handleUnassignResource,
      moveResource: actions.handleMoveResource,
      refreshFolderChildCounts: async () => { refreshCountCalls.push(Date.now()) },
    })

    return { actions, mr, items, counts, saveCalls: () => saveCalls, pickerTarget, showPicker,
      expandedId: { get: () => expandedId, set: (v: string | null) => { expandedId = v } },
      collapsed: () => collapsed, reloadCalls, refreshCountCalls,
      folderComposable, setApiOk: (d: boolean, u: boolean, a: boolean) => { apiDeleteOk = d; apiUnassignOk = u; apiAssignOk = a } }
  }

  describe('deleteFolderAndCollapse', () => {
    it('delete expanded → collapse before delete, returns true', async () => {
      const c = createCombined()
      c.expandedId.set('f-a')
      const ok = await c.mr.deleteFolderAndCollapse('f-a')
      expect(c.collapsed()).toBe(true)
      expect(ok).toBe(true)
      expect(c.folderComposable.deleteFolder).toHaveBeenCalledWith('f-a', undefined, undefined, expect.any(String))
    })
    it('delete non-expanded → no collapse, returns true', async () => {
      const c = createCombined()
      c.expandedId.set('f-other')
      const ok = await c.mr.deleteFolderAndCollapse('f-b')
      expect(c.collapsed()).toBe(false)
      expect(ok).toBe(true)
    })
    it('delete API fails → returns false', async () => {
      const c = createCombined()
      c.setApiOk(false, true, true)
      const ok = await c.mr.deleteFolderAndCollapse('f-a')
      expect(ok).toBe(false)
      expect(c.collapsed()).toBe(false)
    })
  })

  describe('unassignResourceAndRefresh', () => {
    it('success → counts refreshed by action, children reloaded by MR', async () => {
      const c = createCombined()
      c.expandedId.set('f-exp')
      const r: any = { id: 'r1', parentFolderId: { value: 'f-old' } }
      await c.mr.unassignResourceAndRefresh(r)
      expect(c.folderComposable.unassignResource).toHaveBeenCalledWith('r1', 'game', expect.any(String))
      expect(r.parentFolderId.value).toBeNull()
      expect(c.saveCalls()).toBe(1)
      // action owns count refresh (called once inside handleUnassignResource)
      // MR only reloads children
      expect(c.reloadCalls).toContain('f-exp')
    })
    it('failure → parentFolderId unchanged, no save, no reload', async () => {
      const c = createCombined()
      c.setApiOk(true, false, true)
      c.expandedId.set('f-exp')
      const r: any = { id: 'r2', parentFolderId: { value: 'f-old' } }
      await c.mr.unassignResourceAndRefresh(r)
      expect(r.parentFolderId.value).toBe('f-old')
      expect(c.saveCalls()).toBe(0)
      expect(c.reloadCalls).toHaveLength(0)
    })
  })

  describe('moveResourceAndRefresh', () => {
    it('success → parentFolderId updated, picker closed, save done, children reloaded', async () => {
      const c = createCombined()
      c.expandedId.set('f-exp')
      const r: any = { id: 'r3', parentFolderId: { value: null } }
      c.pickerTarget.value = r
      c.showPicker.value = true
      await c.mr.moveResourceAndRefresh(r, 'f-target')
      // handleMoveResource sets parentFolderId on the resource AND nulls pickerTarget
      expect(r.parentFolderId.value).toBe('f-target')
      expect(c.folderComposable.assignResource).toHaveBeenCalledWith('r3', 'game', 'f-target', expect.any(String))
      expect(c.showPicker.value).toBe(false)
      expect(c.pickerTarget.value).toBeNull()
      expect(c.saveCalls()).toBe(1)
      expect(c.reloadCalls).toContain('f-exp')
    })
    it('failure → parentFolderId unchanged, picker NOT closed, no save, no reload', async () => {
      const c = createCombined()
      c.setApiOk(true, true, false)
      c.expandedId.set('f-exp')
      const r: any = { id: 'r4', parentFolderId: { value: null } }
      c.pickerTarget.value = r
      c.showPicker.value = true
      await c.mr.moveResourceAndRefresh(r, 'f-target')
      expect(r.parentFolderId.value).toBeNull()
      expect(c.showPicker.value).toBe(true)
      expect(c.pickerTarget.value).toStrictEqual(r) // not nulled on failure
      expect(c.saveCalls()).toBe(0)
      expect(c.reloadCalls).toHaveLength(0)
    })
    it('from picker select wrapper → resolves target, calls move', async () => {
      const c = createCombined()
      c.expandedId.set('f-exp')
      const r: any = { id: 'r5', parentFolderId: { value: null } }
      c.pickerTarget.value = r
      // Simulate what handleFolderPickerSelectAndRefresh does in GenericResourceView
      await c.mr.moveResourceAndRefresh(r, 'f-new-home')
      expect(c.folderComposable.assignResource).toHaveBeenCalledWith('r5', 'game', 'f-new-home', expect.any(String))
      expect(r.parentFolderId.value).toBe('f-new-home')
    })
  })

  describe('refreshAfterImport', () => {
    it('assignedCount>0 + target expanded → refresh counts + reload', async () => {
      const c = createCombined()
      c.expandedId.set('f-imp')
      await c.mr.refreshAfterImport('f-imp', { assignedCount: 5 })
      expect(c.refreshCountCalls.length).toBeGreaterThanOrEqual(1)
      expect(c.reloadCalls).toContain('f-imp')
    })
    it('assignedCount>0 + target not expanded → only counts', async () => {
      const c = createCombined()
      c.expandedId.set('f-other')
      await c.mr.refreshAfterImport('f-imp', { assignedCount: 3 })
      expect(c.refreshCountCalls.length).toBeGreaterThanOrEqual(1)
      expect(c.reloadCalls).not.toContain('f-imp')
    })
    it('assignedCount===0 → no refresh', async () => {
      const c = createCombined()
      const before = c.refreshCountCalls.length
      await c.mr.refreshAfterImport('f-imp', { assignedCount: 0 })
      expect(c.refreshCountCalls.length).toBe(before)
    })
    it('null target → no refresh', async () => {
      const c = createCombined()
      const before = c.refreshCountCalls.length
      await c.mr.refreshAfterImport(null, { assignedCount: 5 })
      expect(c.refreshCountCalls.length).toBe(before)
    })
  })
})

// ============================================================================
// useResourceFolders getChildResourcesResult
// ============================================================================
describe('useResourceFolders.getChildResourcesResult', () => {
  afterEach(() => { delete (window as any).electronAPI })
  it('success', async () => { (window as any).electronAPI = { folderList: vi.fn(async () => ({ ok: true, data: [] })), folderChildren: vi.fn(async () => ({ ok: true, data: [{ id: 'a' }] })) }; const r = await useResourceFolders().getChildResourcesResult('f1'); expect(r.ok).toBe(true); expect(r.data).toHaveLength(1) })
  it('FOLDER_NOT_FOUND', async () => { (window as any).electronAPI = { folderList: vi.fn(async () => ({ ok: true, data: [] })), folderChildren: vi.fn(async () => ({ ok: false, code: 'FOLDER_NOT_FOUND', message: '不存在' })) }; expect((await useResourceFolders().getChildResourcesResult('bad')).code).toBe('FOLDER_NOT_FOUND') })
  it('DATABASE_ERROR', async () => { (window as any).electronAPI = { folderList: vi.fn(async () => ({ ok: true, data: [] })), folderChildren: vi.fn(async () => ({ ok: false, code: 'DATABASE_ERROR', message: 'db' })) }; expect((await useResourceFolders().getChildResourcesResult('f1')).code).toBe('DATABASE_ERROR') })
  it('IPC throw → sanitized', async () => { (window as any).electronAPI = { folderList: vi.fn(async () => ({ ok: true, data: [] })), folderChildren: vi.fn(async () => { throw new Error('RAW') }) }; const r = await useResourceFolders().getChildResourcesResult('f1'); expect(r.code).toBe('IPC_ERROR'); expect(r.message).toBe('子资源通信失败，请稍后重试') })
  it('non-function api → IPC_ERROR', async () => { (window as any).electronAPI = { folderChildren: null }; expect((await useResourceFolders().getChildResourcesResult('f1')).code).toBe('IPC_ERROR') })
})

// ============================================================================
// GenericResourceView mount — detects TDZ / setup ordering errors
// ============================================================================

// Mock pageConfigLoader BEFORE any import touches it
const GAMES_PAGE_CONFIG = {
  id: 'games',
  name: '游戏',
  icon: '',
  settingsKey: 'games',
  defaultPageSize: 20,
  resourceTypes: ['Game'],
  type: 'Game',
  displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
  sortOptions: [
    { id: 'name-asc', label: '名称 ↑', field: 'name', order: 'asc' as const },
    { id: 'name-desc', label: '名称 ↓', field: 'name', order: 'desc' as const },
  ],
  emptyStateConfig: { icon: '', title: '暂无游戏', description: '', buttonText: '添加', buttonAction: '' },
  filterConfig: [],
  dialogConfig: { addTitle: '添加游戏', editTitle: '编辑游戏', addButtonText: '添加', editButtonText: '保存' },
  toolbarConfig: { items: [{ type: 'button', label: '添加', action: 'showAddDialog' }], addButtonText: '添加游戏' },
}

vi.mock('../configs/pages/PageConfigLoader', () => {
  const mockSingleton = {
    getPageConfig: vi.fn((id: string) => {
      if (id === 'games') return GAMES_PAGE_CONFIG
      return undefined
    }),
    getToolbarConfig: vi.fn((id: string) => {
      if (id === 'games') return { items: [{ type: 'button', label: '添加', action: 'showAddDialog' }], addButtonText: '添加游戏', addFolderButtonText: '添加文件夹' }
      return {}
    }),
  }
  return { pageConfigLoader: mockSingleton, default: mockSingleton, getPageConfigById: vi.fn() }
})

describe('GenericResourceView mount smoke', () => {
  beforeAll(async () => {
    const previousElectronApi = (window as any).electronAPI
    let wrapper: any
    try {
      // Warm the large view import and mount outside the smoke test's 5s budget.
      wrapper = await mountGRV()
    } finally {
      wrapper?.unmount()
      if (previousElectronApi === undefined) delete (window as any).electronAPI
      else (window as any).electronAPI = previousElectronApi
    }
  })

  afterEach(() => { delete (window as any).electronAPI })

  async function mountGRV() {
    // Set up electronAPI before importing the component
    ;(window as any).electronAPI = {
      folderList: vi.fn(async () => ({ ok: true, data: [] })),
      folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
      folderCreate: vi.fn(async () => ({ ok: true, data: { id: 'nf', pageId: 'games', resourceType: 'game', name: 'F', parentFolderId: null, createdAt: '', updatedAt: '', tags: [] } })),
      folderUpdate: vi.fn(async () => ({ ok: true, data: {} })),
      folderDelete: vi.fn(async () => ({ ok: true })),
      folderAssign: vi.fn(async () => ({ ok: true })),
      folderUnassign: vi.fn(async () => ({ ok: true })),
      folderGet: vi.fn(async () => ({ ok: true, data: null })),
      folderSyncTags: vi.fn(async () => ({ ok: true })),
      folderAssignMany: vi.fn(async () => ({ ok: true })),
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
      sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
      checkFileExists: vi.fn(async () => ({ exists: true })),
      selectFolder: vi.fn(async () => ({ success: true, path: '/test' })),
      getFileStats: vi.fn(async () => ({ success: true, size: 0 })),
    }

    const GRV = (await import('../components/GenericResourceView.vue')).default

    const pinia = createPinia()
    setActivePinia(pinia)
    const w = mount(GRV,
      {
        props: { resourceType: 'Game' },
        global: { plugins: [pinia, _fi18nPlugin], mocks: _fi18nMock,
          stubs: {
            BaseView: { template: '<div class="base-view-stub"><slot /></div>', props: ['items','filteredItems','folders','emptyStateConfig','toolbarConfig','contextMenuItems','paginationConfig','sortBy','searchQuery','scale','showLayoutControl','isMultiSelectMode','hasVisibleContent'], emits: ['update:scale','empty-state-action','add-item','add-folder','button-click','sort-changed','search-query-changed','sort-by-changed','context-menu-click','page-change','toggle-multi-select'] },
            FunGrid: FUNGRID_STUB,
            MediaCard: MEDIACARD_STUB,
            ExpandableResourceFolderCard: { template: '<div class="erfc-stub" />', props: ['folder','childCount','scale','isExpanded'], emits: ['click','contextmenu'] },
            FolderChildrenGrid: { template: '<div class="fcg-stub" />', props: ['children','loading','error','warning','folderId','scale','isElectronEnvironment','isMultiSelectMode','fileExists','isRunning','isSelected'], emits: ['show-detail','resource-action','context-menu','toggle-select','import-resources','retry'] },
            DetailPanel: { template: '<div />', props: ['visible','item','type','isRunning','onUpdateResource'], emits: ['close','action'] },
            'fun-pagination': { template: '<div />', props: ['currentPage','totalPages','pageSize','totalItems','itemType'] },
            'fun-empty-state': { template: '<div />', props: ['icon','title','description','showButton','buttonText'] },
            'fun-context-menu': { template: '<div />', props: ['visible','position','menuItems'], emits: ['item-click'] },
            GameToolbar: { template: '<div />', props: ['searchQuery','sortBy','items','addButtonText','addFolderButtonText','importBookmarkButtonText','searchPlaceholder','sortOptions','pageType','scale','showLayoutControl','isMultiSelectMode'], emits: ['add-item','add-folder','import-bookmark','button-click','search','update:searchQuery','update:sortBy','sort-changed','update:scale','toggle-multi-select'] },
            ResourcesEditDialog: { template: '<div />', props: ['visible','mode','resourceClass','resourceData','isElectronEnvironment','availableTags','availableTagsByField'], emits: ['close','confirm','randomize-thumbnail'] },
            ResourceFolderEditDialog: { template: '<div />', props: ['visible','mode','resourceClass','folderData','isElectronEnvironment','availableTags','availableTagsByField'], emits: ['close','confirm'] },
            FolderPickerDialog: { template: '<div />', props: ['visible','folders','title'], emits: ['close','select','create-new'] },
            BatchImportDialog: { template: '<div />', props: ['visible','candidates','rootPath','loading','showSummary','summary','targetFolderContext'], emits: ['close','confirm'] },
            BookmarkImportDialog: { template: '<div />', props: ['visible'], emits: ['close','confirm'] },
            BatchAddTagDialog: { template: '<div />', props: ['visible'], emits: ['close','confirm'] },
            BatchDeleteTagDialog: { template: '<div />', props: ['visible'], emits: ['close','confirm'] },
            BatchDeleteConfirmDialog: { template: '<div />', props: ['visible','count'], emits: ['close','confirm'] },
            PathUpdateDialog: { template: '<div />', props: ['visible'], emits: ['confirm','cancel'] },
            ScraperUpdateDialog: { template: '<div />', props: ['visible','matches','currentItem'], emits: ['confirm','cancel'] },
            AlbumPagesGrid: { template: '<div />', props: ['pages','currentPage','pageSize','totalPages','resolveImage','handleImageError'] },
            ComicViewer: { template: '<div />', props: ['visible','album','pages','initialPageIndex'], emits: ['close','page-change'] },
            PdfReader: { template: '<div />', props: ['filePath','initialPage'], emits: ['page-changed'] },
            TextReader: { template: '<div />', props: ['filePath','initialPage'], emits: ['page-changed','progress-changed'] },
            EbookReader: { template: '<div />', props: ['filePath'], emits: ['close','navigation-updated','rendition-ready'] },
            ContentView: { template: '<div />', props: ['ifShowContent','navigation','bookAvailable'], emits: ['jumpTo'] },
            FolderVideosGrid: { template: '<div />', props: ['videos','getThumbnailUrl','handleThumbnailError'], emits: ['playVideo','generateThumbnail'] },
          },
        },
      }
    )
    // Wait for onMounted data loading to complete
    await new Promise(r => setTimeout(r, 10))
    await nextTick()
    return w
  }

  it('mount does not throw (no TDZ ReferenceError)', async () => {
    let w: any
    let err: Error | null = null
    try {
      w = await mountGRV()
    } catch (e: any) {
      err = e
    }
    expect(err).toBeNull()
    w?.unmount()
  })

  it('calls sqliteGetPageData with games pageId', async () => {
    const w = await mountGRV()
    const api = (window as any).electronAPI
    expect(api.sqliteGetPageData).toHaveBeenCalledWith('games')
    w.unmount()
  })

  it('exposes Phase 10 wrapper methods', async () => {
    const w = await mountGRV()
    const vm = w.vm as any
    expect(typeof vm.handleDeleteFolderAndCollapse).toBe('function')
    expect(typeof vm.handleUnassignResourceAndRefresh).toBe('function')
    expect(typeof vm.handleFolderPickerSelectAndRefresh).toBe('function')
    w.unmount()
  })
})

// ============================================================================
// Audio vs AudioFolder
// ============================================================================
describe('Audio vs AudioFolder', () => {
  it('AudioFolder ≠ Audio, openFolder action', () => {
    expect(new AudioFolder()).toBeInstanceOf(AudioFolder); expect(new AudioFolder()).not.toBeInstanceOf(Audio)
    expect(AudioFolder.actionConfig.handlerName).toBe('openFolder')
  })
})
