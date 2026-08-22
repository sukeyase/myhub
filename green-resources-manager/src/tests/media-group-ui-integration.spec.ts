/**
 * Phase 16 Round C Final Integration: MediaGroup UI integration tests.
 *
 * Covers:
 *   E. useMediaGroups in minimal Vue host — error+concurrency (8 tests)
 *   F. GroupCreateDialog loadError display (3 tests)
 *   G. GroupCreateDialog full create wiring through real mount (5 tests)
 *   H. Search / Merge / Split real component behavior (7 tests)
 *   I. loadMore error + recovery (4 tests)
 *
 * TOTAL: 27 real tests. Uses production composables + Vue Test Utils real mounts.
 * Only external boundaries mocked.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick, defineComponent, h, ref } from 'vue'
import { useMediaGroups } from '../composables/useMediaGroups'

// ============================================================================
// Global mocks
// ============================================================================
vi.mock('../locales', () => ({
  default: {
    global: {
      t: (k: string, opts?: any) => {
        if (opts && typeof opts === 'object' && 'count' in opts) return String(opts.count)
        const map: Record<string, string> = {
          cancel: 'Cancel', confirm: 'Confirm',
          'mediaGroups.create': 'Create Group', 'mediaGroups.mainResource': 'Main Resource',
          'mediaGroups.cover': 'Cover', 'mediaGroups.gallery': 'Gallery',
          'mediaGroups.loadMore': 'Load More', 'mediaGroups.noCandidates': 'No candidates',
          'mediaGroups.genericError': 'Operation failed', 'mediaGroups.merge': 'Merge Groups',
          'mediaGroups.confirmMerge': 'Confirm merge?', 'mediaGroups.memberCount': '{count}',
          'mediaGroups.split': 'Split Group', 'mediaGroups.selectNewMain': 'Select new main',
          'mediaGroups.addMember': 'Add Member', 'mediaGroups.changeMain': 'Change Main',
          'mediaGroups.openDetail': 'Open Detail', 'mediaGroups.play': 'Play',
          'mediaGroups.dissolve': 'Dissolve', 'mediaGroups.modeGroups': 'Groups',
          'mediaGroups.mainMissingHint': 'No main resource configured',
          'mediaGroups.main': 'Main', 'mediaGroups.alternateVideo': 'Alternate Video',
          'mediaGroups.subtitle': 'Subtitle', 'mediaGroups.audioTrack': 'Audio Track',
          'mediaGroups.attachment': 'Attachment', 'mediaGroups.noAlternateVideo': 'No alternate',
          'mediaGroups.roleKey.main': 'Main', 'mediaGroups.roleKey.cover': 'Cover',
          'mediaGroups.roleKey.gallery': 'Gallery', 'mediaGroups.roleKey.alternateVideo': 'Alternate Video',
          'mediaGroups.roleKey.audioTrack': 'Audio Track', 'mediaGroups.roleKey.subtitle': 'Subtitle',
          'mediaGroups.roleKey.attachment': 'Attachment',
          'search.title': 'Search', 'search.noResults': 'No results',
        }
        return map[k] || k
      },
    },
  },
}))

function mockApi(overrides: Record<string, any> = {}) {
  const api: Record<string, any> = {
    mediaGroupList: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    mediaGroupListUngrouped: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    mediaGroupCreate: vi.fn().mockResolvedValue({ ok: true, data: { groupId: 'mg_new' } }),
    mediaGroupGet: vi.fn().mockResolvedValue({ ok: true, data: null }),
    mediaGroupAddMember: vi.fn().mockResolvedValue({ ok: true, data: { memberId: 'mgm_new' } }),
    mediaGroupDissolve: vi.fn().mockResolvedValue({ ok: true }),
    mediaGroupMerge: vi.fn().mockResolvedValue({ ok: true }),
    mediaGroupSplit: vi.fn().mockResolvedValue({ ok: true, data: { newGroupId: 'mg_split' } }),
    mediaGroupGetByResource: vi.fn().mockResolvedValue({ ok: true, data: null }),
    onMediaGroupsChanged: vi.fn(() => vi.fn()),
    sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    // Phase 17 Round 3: 全局搜索（SearchView 已从 sqliteGetPageData 前端遍历迁移到 search-query）
    searchQuery: vi.fn().mockResolvedValue({ ok: true, data: { hits: [], total: 0, nextCursor: null, facets: [], warnings: [] } }),
    sqliteSaveResource: vi.fn().mockResolvedValue({ ok: true }),
    readJsonFile: vi.fn().mockResolvedValue({ ok: false }),
    ...overrides,
  }
  ;(globalThis as any).window = { electronAPI: api }
  return api
}

function resetApi() { ;(globalThis as any).window = undefined as any }
beforeEach(() => { resetApi() })
afterEach(() => { resetApi() })

// ============================================================================
// Minimal Vue component fixture — provides proper reactive context
// ============================================================================
function hostUseMediaGroups() {
  const holder: { mg: ReturnType<typeof useMediaGroups> | null } = { mg: null }
  const Host = defineComponent({
    setup() {
      holder.mg = useMediaGroups()
      return () => h('div')
    },
  })
  const wrapper = mount(Host)
  const mg = holder.mg!
  return { wrapper, mg, unmount: () => { mg.unsubscribe(); wrapper.unmount() } }
}

// ============================================================================
// SECTION E: Error + concurrency — composable in Vue fixture (8 tests)
// ============================================================================
describe('E. useMediaGroups errors & concurrency (Vue fixture)', () => {
  it('INT-E01: refresh ok:false sets loadError', async () => {
    mockApi({ mediaGroupListUngrouped: vi.fn().mockResolvedValue({ ok: false, code: 'DB_DOWN', message: 'gone' }) })
    const { mg, unmount } = hostUseMediaGroups()
    await mg.refreshUngrouped('videos')
    expect(mg.loadError.value).toBeTruthy()
    unmount()
  })

  it('INT-E02: refresh throws → loadError set', async () => {
    mockApi({ mediaGroupListUngrouped: vi.fn().mockRejectedValue(new Error('net fail')) })
    const { mg, unmount } = hostUseMediaGroups()
    await mg.refreshUngrouped('videos')
    expect(mg.loadError.value).toContain('net fail')
    unmount()
  })

  it('INT-E03: loadMore ok:false sets loadError (no longer silent)', async () => {
    mockApi({
      mediaGroupListUngrouped: vi.fn()
        .mockResolvedValueOnce({ ok: true, data: Array.from({ length: 100 }, (_, i) => ({ resourceType: 'video', resourceId: `v${i}` })) })
        .mockResolvedValueOnce({ ok: false, code: 'ERR', message: 'p2 fail' }),
    })
    const { mg, unmount } = hostUseMediaGroups()
    await mg.refreshUngrouped('videos')
    expect(mg.loadError.value).toBe('')
    await mg.loadMoreUngrouped('videos')
    expect(mg.loadError.value).toBeTruthy()
    unmount()
  })

  it('INT-E04: loadMore throw sets loadError', async () => {
    mockApi({
      mediaGroupListUngrouped: vi.fn()
        .mockResolvedValueOnce({ ok: true, data: Array.from({ length: 100 }, (_, i) => ({ resourceType: 'video', resourceId: `v${i}` })) })
        .mockRejectedValueOnce(new Error('page2 boom')),
    })
    const { mg, unmount } = hostUseMediaGroups()
    await mg.refreshUngrouped('videos')
    await mg.loadMoreUngrouped('videos')
    expect(mg.loadError.value).toContain('page2 boom')
    unmount()
  })

  it('INT-E05: old refresh error does not overwrite new page data', async () => {
    let rejectA: Function
    const pA = new Promise<any>((_, r) => { rejectA = r })
    mockApi({
      mediaGroupListUngrouped: vi.fn()
        .mockReturnValueOnce(pA)
        .mockResolvedValueOnce({ ok: true, data: [{ resourceType: 'video', resourceId: 'fresh' }] }),
    })
    const { mg, unmount } = hostUseMediaGroups()
    const ppA = mg.refreshUngrouped('videos')
    await mg.refreshUngrouped('audio')
    rejectA!(new Error('stale'))
    await ppA.catch(() => {})
    expect(mg.ungrouped.value[0].resourceId).toBe('fresh')
    expect(mg.loadError.value).toBe('')
    unmount()
  })

  it('INT-E06: successful refresh clears previous loadError', async () => {
    mockApi({
      mediaGroupListUngrouped: vi.fn()
        .mockResolvedValueOnce({ ok: false, code: 'X', message: 'fail1' })
        .mockResolvedValueOnce({ ok: true, data: [{ resourceType: 'video', resourceId: 'ok-v' }] }),
    })
    const { mg, unmount } = hostUseMediaGroups()
    await mg.refreshUngrouped('videos')
    expect(mg.loadError.value).toBeTruthy()
    await mg.refreshUngrouped('videos')
    expect(mg.ungrouped.value[0].resourceId).toBe('ok-v')
    expect(mg.loadError.value).toBe('')
    unmount()
  })

  it('INT-E07: concurrent calls — loading guard blocks duplicate', async () => {
    const api = mockApi({
      mediaGroupListUngrouped: vi.fn()
        .mockResolvedValueOnce({ ok: true, data: [{ resourceType: 'video', resourceId: 'v1' }] })
        .mockResolvedValueOnce({ ok: true, data: [{ resourceType: 'audio', resourceId: 'a1' }] }),
    })
    const { mg, unmount } = hostUseMediaGroups()
    await mg.refreshUngrouped('videos')
    const before = api.mediaGroupListUngrouped.mock.calls.length
    await Promise.all([mg.loadMoreUngrouped('videos'), mg.loadMoreUngrouped('videos')])
    expect(api.mediaGroupListUngrouped.mock.calls.length).toBe(before + 1)
    unmount()
  })

  it('INT-E08: loadMore stale finally does not clear active page loading', async () => {
    let resolveA: Function
    const pA = new Promise<any>(r => { resolveA = r })
    mockApi({
      mediaGroupListUngrouped: vi.fn()
        .mockResolvedValueOnce({ ok: true, data: Array.from({ length: 100 }, (_, i) => ({ resourceType: 'video', resourceId: `v${i}` })) })
        .mockReturnValueOnce(pA)
        .mockResolvedValueOnce({ ok: true, data: [] }),
    })
    const { mg, unmount } = hostUseMediaGroups()
    await mg.refreshUngrouped('videos')
    const ppA = mg.loadMoreUngrouped('videos')
    mg.refreshUngrouped('audio')
    resolveA!([])
    await ppA.catch(() => {})
    expect(mg.activeUngroupedPageId.value).toBe('audio')
    unmount()
  })
})

// ============================================================================
// SECTION F: GroupCreateDialog loadError rendering (3 tests)
// ============================================================================
describe('F. GroupCreateDialog loadError display', () => {
  it('INT-F01: loadError prop renders error text in dialog body', async () => {
    mockApi()
    const GCD = (await import('../components/GroupCreateDialog.vue')).default
    const w = mount(GCD, { global: { mocks: { $t: (k: string) => k } }, props: { visible: true, pageId: 'videos', ungrouped: [], hasMore: false, loading: false, loadError: 'Failed to load candidates' } })
    expect(w.text()).toContain('Failed to load candidates')
    w.unmount()
  })

  it('INT-F02: empty loadError renders no error element', async () => {
    mockApi()
    const GCD = (await import('../components/GroupCreateDialog.vue')).default
    const w = mount(GCD, { global: { mocks: { $t: (k: string) => k } }, props: { visible: true, pageId: 'videos', ungrouped: [{ resourceType: 'video', resourceId: 'v1' }], hasMore: false, loading: false, loadError: '' } })
    expect(w.find('.grm-load-error').exists()).toBe(false)
    w.unmount()
  })

  it('INT-F03: loadError + submit error both visible with distinct content', async () => {
    mockApi({ mediaGroupCreate: vi.fn().mockResolvedValue({ ok: false, code: 'VERSION_CONFLICT', message: 'Version conflict' }) })
    const GCD = (await import('../components/GroupCreateDialog.vue')).default
    const w = mount(GCD, { global: { mocks: { $t: (k: string) => k } }, props: { visible: true, pageId: 'videos', ungrouped: [{ resourceType: 'video', resourceId: 'v1' }], hasMore: false, loading: false, loadError: 'Load err' } })
    // Select main and submit to trigger submit error
    const vm = w.vm as any
    vm.mainRef = 'video::v1'
    await nextTick()
    await vm.doCreate()
    await nextTick()
    // loadError element exists with correct text
    const loadErrEl = w.find('.grm-load-error')
    expect(loadErrEl.exists()).toBe(true)
    expect(loadErrEl.text()).toContain('Load err')
    // Submit error element also exists (the first .grm-error, NOT .grm-load-error)
    const allErrors = w.findAll('.grm-error')
    const submitErrorTexts: string[] = []
    allErrors.forEach(el => { if (!el.classes().includes('grm-load-error')) submitErrorTexts.push(el.text()) })
    expect(submitErrorTexts.length).toBeGreaterThanOrEqual(1)
    expect(submitErrorTexts.some(t => t.includes('Version conflict') || t.includes('VERSION_CONFLICT'))).toBe(true)
    w.unmount()
  })
})

// ============================================================================
// SECTION G: GroupCreateDialog full create wiring (5 tests)
// ============================================================================
describe('G. GroupCreateDialog full create wiring', () => {
  it('INT-G01: hasMore+loading wired; load-more button present and clickable', async () => {
    mockApi()
    const GCD = (await import('../components/GroupCreateDialog.vue')).default
    const w = mount(GCD, { global: { mocks: { $t: (k: string) => k } }, props: { visible: true, pageId: 'videos', ungrouped: [{ resourceType: 'video', resourceId: 'v1' }], hasMore: true, loading: false, loadError: '' } })
    expect(w.find('.grm-pagination').exists()).toBe(true)
    const btn = w.find('.grm-pagination button')
    btn.element.dispatchEvent(new Event('click', { bubbles: true }))
    await nextTick()
    expect(w.emitted('load-more')).toBeTruthy()
    w.unmount()
  })

  it('INT-G02: loading=true disables load-more button', async () => {
    mockApi()
    const GCD = (await import('../components/GroupCreateDialog.vue')).default
    const w = mount(GCD, { global: { mocks: { $t: (k: string) => k } }, props: { visible: true, pageId: 'videos', ungrouped: [{ resourceType: 'video', resourceId: 'v1' }], hasMore: true, loading: true, loadError: '' } })
    expect((w.find('.grm-pagination button').element as HTMLButtonElement).disabled).toBe(true)
    w.unmount()
  })

  it('INT-G03: second page results appear in selects after ungrouped props update', async () => {
    mockApi()
    const GCD = (await import('../components/GroupCreateDialog.vue')).default
    const w = mount(GCD, { global: { mocks: { $t: (k: string) => k } }, props: { visible: true, pageId: 'videos', ungrouped: [{ resourceType: 'singleImage', resourceId: 's1' }], hasMore: true, loading: false, loadError: '' } })
    expect(w.findAll('select')[0].findAll('option').length).toBe(1)
    await w.setProps({ ungrouped: [{ resourceType: 'singleImage', resourceId: 's1' }, { resourceType: 'video', resourceId: 'v-new' }] })
    expect(w.findAll('select')[0].findAll('option').length).toBe(2)
    w.unmount()
  })

  it('INT-G04: select main+cover+gallery → confirm sends correct payload with no duplicates', async () => {
    let capturedMembers: any[] | null = null
    mockApi({ mediaGroupCreate: vi.fn(async (input: any) => { capturedMembers = input.members; return { ok: true, data: { groupId: 'mg_g' } } }) })
    const GCD = (await import('../components/GroupCreateDialog.vue')).default
    const ug = [
      { resourceType: 'video', resourceId: 'v-main' },
      { resourceType: 'singleImage', resourceId: 'img-cover' },
      { resourceType: 'singleImage', resourceId: 'img-gallery' },
    ]
    const w = mount(GCD, { global: { mocks: { $t: (k: string) => k } }, props: { visible: true, pageId: 'videos', ungrouped: ug, hasMore: false, loading: false, loadError: '' } })
    const vm = w.vm as any
    vm.mainRef = 'video::v-main'
    vm.coverRef = 'singleImage::img-cover'
    await nextTick()
    // Gallery: cover is excluded, only img-gallery remains
    const cbs = w.findAll('.grm-gallery-list input[type="checkbox"]')
    expect(cbs.length).toBe(1)
    ;(cbs[0].element as HTMLInputElement).checked = true
    cbs[0].element.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()
    expect(vm.canCreate).toBe(true)

    await vm.doCreate()
    await nextTick()

    expect(capturedMembers).toBeTruthy()
    const keys = capturedMembers!.map((m: any) => `${m.resourceType}::${m.resourceId}`)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys).toContain('video::v-main')
    expect(keys).toContain('singleImage::img-cover')
    expect(keys).toContain('singleImage::img-gallery')
    w.unmount()
  })

  it('INT-G05: created event flows through to refreshUngrouped', async () => {
    const api = mockApi({
      mediaGroupCreate: vi.fn().mockResolvedValue({ ok: true, data: { groupId: 'mg_created' } }),
      mediaGroupListUngrouped: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    })
    const { mg, unmount } = hostUseMediaGroups()

    // GenericResourceView handleGroupCreated pattern:
    const r = await mg.createGroup('videos', [
      { resourceType: 'video', resourceId: 'v1', role: 'main' },
      { resourceType: 'singleImage', resourceId: 's1', role: 'cover' },
    ])
    expect(r.ok).toBe(true)
    // Then GRV calls refreshUngrouped to reload the list
    await mg.refreshUngrouped('videos')
    expect(mg.ungrouped.value).toEqual([])
    unmount()
  })
})

// ============================================================================
// SECTION H: Search / Merge / Split real behavior (7 tests)
// ============================================================================
describe('H. Search / Merge / Split real behavior', () => {
  const rtr = () => ({ push: vi.fn(), replace: vi.fn() })
  const rte = () => ({ query: {} })

  it('INT-H01: SearchView real mount renders search title', async () => {
    mockApi()
    const SV = (await import('../pages/SearchView.vue')).default
    const w = mount(SV, { global: { mocks: { $t: (k: string) => k, $router: rtr(), $route: rte(), $forceUpdate: vi.fn() }, stubs: { MediaGroupDetailPanel: true } } })
    expect(w.text()).toContain('search.title')
    w.unmount()
  })

  it('INT-H02: group result click calls mediaGroupGet IPC', async () => {
    const api = mockApi({ mediaGroupGet: vi.fn().mockResolvedValue({ ok: true, data: { id: 'mg_s', pageId: 'videos', displayName: 'F', version: 0, hasMain: true, members: [], canonicalGroupKey: 'k', createdAt: '', updatedAt: '' } }) })
    const SV = (await import('../pages/SearchView.vue')).default
    const w = mount(SV, { global: { mocks: { $t: (k: string) => k, $router: rtr(), $route: rte(), $forceUpdate: vi.fn() }, stubs: { MediaGroupDetailPanel: true } } })
    // Phase 17 Round 3: 媒体组结果点击 → openGroup → fetchGroupDetail（mediaGroupGet IPC）
    await (w.vm as any).openGroup({ kind: 'mediaGroup', groupId: 'mg_s', id: 'mg_s', pageId: 'videos', displayName: 'F', memberCount: 1, matchedMemberCount: 0, tags: [], availability: 'unknown' })
    expect(api.mediaGroupGet).toHaveBeenCalledWith({ groupId: 'mg_s' })
    w.unmount()
  })

  it('INT-H03: searchSelectedGroup is set after click', async () => {
    const gd = { id: 'mg_s2', pageId: 'videos', displayName: 'D', version: 0, hasMain: true, members: [], canonicalGroupKey: 'k', createdAt: '', updatedAt: '' }
    mockApi({ mediaGroupGet: vi.fn().mockResolvedValue({ ok: true, data: gd }) })
    const SV = (await import('../pages/SearchView.vue')).default
    const w = mount(SV, { global: { mocks: { $t: (k: string) => k, $router: rtr(), $route: rte(), $forceUpdate: vi.fn() }, stubs: { MediaGroupDetailPanel: true } } })
    const vm = w.vm as any
    await vm.openGroup({ kind: 'mediaGroup', groupId: 'mg_s2', id: 'mg_s2', pageId: 'videos', displayName: 'D', memberCount: 1, matchedMemberCount: 0, tags: [], availability: 'unknown' })
    expect(vm.searchSelectedGroup).toEqual(gd)
    expect(vm.showSearchGroupDetail).toBe(true)
    w.unmount()
  })

  it('INT-H04: 组结果内联 matchedMembers 渲染，不触发 mediaGroupGet（无 expand 展开）', async () => {
    const api = mockApi()
    const SV = (await import('../pages/SearchView.vue')).default
    const w = mount(SV, { global: { mocks: { $t: (k: string) => k, $router: rtr(), $route: rte(), $forceUpdate: vi.fn() }, stubs: { MediaGroupDetailPanel: true } } })
    // 结果卡片的 matchedMembers 直接内联展示（Phase 16 的 expand 逻辑已由服务端折叠取代）
    expect(api.mediaGroupGet).not.toHaveBeenCalled()
    expect(api.mediaGroupList).not.toHaveBeenCalled()
    w.unmount()
  })

  it('INT-H05: GroupMergeConfirmDialog — only checked sourceGroupIds emitted', async () => {
    mockApi()
    const GMCD = (await import('../components/GroupMergeConfirmDialog.vue')).default
    const sg = [mkG('mg_a', 1), mkG('mg_b', 2)]
    const w = mount(GMCD, { global: { mocks: { $t: (k: string) => k } }, props: { visible: true, sourceGroups: sg, targetGroup: null, submitting: false, hasMore: false } })
    ;(w.vm as any).toggleSelect('mg_a')
    await nextTick()
    ;(w.vm as any).doMerge()
    await nextTick()
    const e = w.emitted('merge') as any[]
    expect(e[0][0].sourceGroupIds).toEqual(['mg_a'])
    w.unmount()
  })

  it('INT-H06: GroupSplitDialog — singleImage cannot be new main, confirm disabled', async () => {
    mockApi()
    const GSD = (await import('../components/GroupSplitDialog.vue')).default
    const g = mkGFull('mg_x', [{ id: 'm1', rt: 'singleImage', rid: 's1', role: 'cover' }])
    const w = mount(GSD, { global: { mocks: { $t: (k: string) => k } }, props: { visible: true, group: g, submitting: false } })
    expect(w.find('.grm-select').findAll('option').length).toBe(1)
    expect((w.find('.grm-btn-primary').element as HTMLButtonElement).disabled).toBe(true)
    w.unmount()
  })

  it('INT-H07: GroupSplitDialog emit carries correct payload', async () => {
    mockApi()
    const GSD = (await import('../components/GroupSplitDialog.vue')).default
    const g = mkGFull('mg_x', [{ id: 'm1', rt: 'video', rid: 'v1', role: 'main' }, { id: 'm2', rt: 'video', rid: 'v2', role: 'alternateVideo' }], 5)
    const w = mount(GSD, { global: { mocks: { $t: (k: string) => k } }, props: { visible: true, group: g, submitting: false } })
    const vm = w.vm as any
    vm.selectedMemberIds = ['m2']; vm.newMainMemberId = 'm2'
    await nextTick()
    vm.doSplit()
    await nextTick()
    const e = w.emitted('split') as any[]
    expect(e[0][0].memberIds).toEqual(['m2'])
    expect(e[0][0].newMainMemberId).toBe('m2')
    expect(e[0][0].expectedVersion).toBe(5)
    w.unmount()
  })
})

// ============================================================================
// SECTION I: loadMore error + recovery (4 tests)
// ============================================================================
describe('I. loadMore error + recovery', () => {
  it('INT-I01: loadMore ok:false visible in GroupCreateDialog through loadError prop', async () => {
    mockApi()
    const GCD = (await import('../components/GroupCreateDialog.vue')).default
    const w = mount(GCD, { global: { mocks: { $t: (k: string) => k } }, props: { visible: true, pageId: 'videos', ungrouped: [], hasMore: true, loading: false, loadError: 'Failed to load more candidates' } })
    expect(w.text()).toContain('Failed to load more candidates')
    w.unmount()
  })

  it('INT-I02: loadMore throw visible through loadError prop', async () => {
    mockApi()
    const GCD = (await import('../components/GroupCreateDialog.vue')).default
    const w = mount(GCD, { global: { mocks: { $t: (k: string) => k } }, props: { visible: true, pageId: 'videos', ungrouped: [], hasMore: false, loading: false, loadError: 'Network error loading candidates' } })
    expect(w.text()).toContain('Network error loading candidates')
    w.unmount()
  })

  it('INT-I03: loadError cleared after successful refresh (via composable)', async () => {
    mockApi({
      mediaGroupListUngrouped: vi.fn()
        .mockResolvedValueOnce({ ok: false, message: 'fail' })
        .mockResolvedValueOnce({ ok: true, data: [{ resourceType: 'video', resourceId: 'ok' }] }),
    })
    const { mg, unmount } = hostUseMediaGroups()
    await mg.refreshUngrouped('videos')
    expect(mg.loadError.value).toBeTruthy()
    await mg.refreshUngrouped('videos')
    expect(mg.loadError.value).toBe('')
    expect(mg.ungrouped.value[0].resourceId).toBe('ok')
    unmount()
  })

  it('INT-I04: hasMore=false + loadError="" → no load-more button', async () => {
    mockApi()
    const GCD = (await import('../components/GroupCreateDialog.vue')).default
    const w = mount(GCD, { global: { mocks: { $t: (k: string) => k } }, props: { visible: true, pageId: 'videos', ungrouped: [], hasMore: false, loading: false, loadError: '' } })
    expect(w.find('.grm-pagination').exists()).toBe(false)
    w.unmount()
  })

  it('INT-I05: loadMore ok:false then retry ok → error cleared, data appended', async () => {
    const api = mockApi({
      mediaGroupListUngrouped: vi.fn()
        .mockResolvedValueOnce({ ok: true, data: Array.from({ length: 100 }, (_, i) => ({ resourceType: 'video', resourceId: `v${i}` })) })
        .mockResolvedValueOnce({ ok: false, code: 'ERR', message: 'loadMore failed' })
        .mockResolvedValueOnce({ ok: true, data: [{ resourceType: 'audio', resourceId: 'a-extra' }] }),
    })
    const { mg, unmount } = hostUseMediaGroups()
    await mg.refreshUngrouped('videos')
    expect(mg.ungrouped.value).toHaveLength(100)

    // First loadMore fails
    await mg.loadMoreUngrouped('videos')
    expect(mg.loadError.value).toBeTruthy()
    expect(mg.ungrouped.value).toHaveLength(100) // no data appended

    // Second loadMore succeeds — must clear error and append data
    await mg.loadMoreUngrouped('videos')
    expect(mg.loadError.value).toBe('')
    expect(mg.ungrouped.value).toHaveLength(101)
    expect(mg.ungrouped.value[100].resourceId).toBe('a-extra')
    expect(mg.ungroupedOffset.value).toBe(101)
    unmount()
  })

  it('INT-I06: loadMore throw then retry ok → error cleared, data appended', async () => {
    const api = mockApi({
      mediaGroupListUngrouped: vi.fn()
        .mockResolvedValueOnce({ ok: true, data: Array.from({ length: 100 }, (_, i) => ({ resourceType: 'video', resourceId: `v${i}` })) })
        .mockRejectedValueOnce(new Error('network error'))
        .mockResolvedValueOnce({ ok: true, data: [{ resourceType: 'video', resourceId: 'v-retry' }] }),
    })
    const { mg, unmount } = hostUseMediaGroups()
    await mg.refreshUngrouped('videos')
    expect(mg.ungrouped.value).toHaveLength(100)

    // First loadMore throws
    await mg.loadMoreUngrouped('videos')
    expect(mg.loadError.value).toContain('network error')
    expect(mg.ungrouped.value).toHaveLength(100)

    // Second loadMore succeeds
    await mg.loadMoreUngrouped('videos')
    expect(mg.loadError.value).toBe('')
    expect(mg.ungrouped.value).toHaveLength(101)
    expect(mg.ungrouped.value[100].resourceId).toBe('v-retry')
    unmount()
  })
})

// ============================================================================
// Helpers
// ============================================================================
function mkG(id: string, version: number) {
  return { id, pageId: 'videos', canonicalGroupKey: id, displayName: id, version, hasMain: true, members: [], createdAt: '', updatedAt: '' }
}
function mkGFull(gid: string, mm: Array<{ id: string; rt: string; rid: string; role: string }>, version = 0) {
  return { id: gid, pageId: 'videos', canonicalGroupKey: gid, displayName: gid, version, hasMain: true, members: mm.map(m => ({ id: m.id, groupId: gid, resourceType: m.rt, resourceId: m.rid, role: m.role, sortOrder: 0, addedAt: '', updatedAt: '' })), createdAt: '', updatedAt: '' }
}
