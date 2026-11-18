/**
 * Phase 15 Round A3/A4: Precise sourceOpId tracking tests.
 * Uses FIXED_ID to verify track→IPC→clear with exact call counts.
 */
import { describe, it, expect, beforeEach, afterEach, beforeAll, vi } from 'vitest'
import { ref } from 'vue'
import { mount } from '@vue/test-utils'

import ResourceFolderEditDialog from '../components/ResourceFolderEditDialog.vue'

const FIXED_ID = '11111111-1111-4111-8111-111111111111'

interface SyncTagsDialogVm {
  children: Array<{ id: string; name: string; tags: string[] }>
  selectedIds: Set<string>
  handleSync(): Promise<void>
}

// ==================================================================
// Mocks (hoisted once)
// ==================================================================

const mockSyncTagsFn = vi.fn()
vi.mock('../composables/useResourceFolders', () => ({
  useResourceFolders: () => ({
    syncTagsToChildren: mockSyncTagsFn,
    getChildResources: vi.fn().mockResolvedValue([]),
    getChildResourcesResult: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    folderList: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    loadFolders: vi.fn(),
    folders: { value: [] },
    createFolder: vi.fn(),
    updateFolder: vi.fn(),
    deleteFolder: vi.fn(),
    assignResource: vi.fn(),
    unassignResource: vi.fn(),
    assignMany: vi.fn(),
    clearCover: vi.fn(),
    folderMove: vi.fn(),
    folderMoveResources: vi.fn(),
    getChildCount: vi.fn().mockResolvedValue(0),
  }),
}))

vi.mock('../utils/NotificationService.ts', () => ({ default: { toast: vi.fn() } }))

// ==================================================================
// Unit tests: useResourceFolderActions
// ==================================================================

describe('sourceOpId precise tracking', () => {
  beforeEach(() => {
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(FIXED_ID)
  })
  afterEach(() => { vi.restoreAllMocks() })

  it('SOP-01: handleDeleteFolder success: track×1, IPC with FIXED_ID, clear×1', async () => {
    const { useResourceFolderActions } = await import('../composables/useResourceFolderActions')
    const track = vi.fn(); const clear = vi.fn()
    const deleteFn = vi.fn().mockResolvedValue(true)
    const actions = useResourceFolderActions({
      folderComposable: { assignResource: vi.fn(), unassignResource: vi.fn(), deleteFolder: deleteFn as any },
      items: ref([]) as any, folderChildCounts: ref({}) as any,
      saveData: async () => {}, refreshFolderChildCounts: async () => {},
      canonicalResourceType: 'game',
      folderPickerTargetResource: ref(null), showFolderPicker: ref(false),
      trackPendingOp: track, clearPendingOp: clear,
    })
    const ok = await actions.handleDeleteFolder('f-del')
    expect(ok).toBe(true)
    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith(FIXED_ID)
    expect(deleteFn).toHaveBeenCalledWith('f-del', undefined, undefined, FIXED_ID)
    expect(clear).toHaveBeenCalledTimes(1)
    expect(clear).toHaveBeenCalledWith(FIXED_ID)
  })

  it('SOP-02: handleDeleteFolder false: track×1, clear×1', async () => {
    const { useResourceFolderActions } = await import('../composables/useResourceFolderActions')
    const track = vi.fn(); const clear = vi.fn()
    const deleteFn = vi.fn().mockResolvedValue(false)
    const actions = useResourceFolderActions({
      folderComposable: { assignResource: vi.fn(), unassignResource: vi.fn(), deleteFolder: deleteFn as any },
      items: ref([]) as any, folderChildCounts: ref({}) as any,
      saveData: async () => {}, refreshFolderChildCounts: async () => {},
      canonicalResourceType: 'game',
      folderPickerTargetResource: ref(null), showFolderPicker: ref(false),
      trackPendingOp: track, clearPendingOp: clear,
    })
    const ok = await actions.handleDeleteFolder('f-fail')
    expect(ok).toBe(false)
    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith(FIXED_ID)
    expect(clear).toHaveBeenCalledTimes(1)
    expect(clear).toHaveBeenCalledWith(FIXED_ID)
  })

  it('SOP-03: handleDeleteFolder throw: track×1, clear×1', async () => {
    const { useResourceFolderActions } = await import('../composables/useResourceFolderActions')
    const track = vi.fn(); const clear = vi.fn()
    const deleteFn = vi.fn().mockRejectedValue(new Error('DB error'))
    const actions = useResourceFolderActions({
      folderComposable: { assignResource: vi.fn(), unassignResource: vi.fn(), deleteFolder: deleteFn as any },
      items: ref([]) as any, folderChildCounts: ref({}) as any,
      saveData: async () => {}, refreshFolderChildCounts: async () => {},
      canonicalResourceType: 'game',
      folderPickerTargetResource: ref(null), showFolderPicker: ref(false),
      trackPendingOp: track, clearPendingOp: clear,
    })
    const ok = await actions.handleDeleteFolder('f-throw')
    expect(ok).toBe(false)
    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith(FIXED_ID)
    expect(clear).toHaveBeenCalledTimes(1)
    expect(clear).toHaveBeenCalledWith(FIXED_ID)
  })

  it('SOP-04: handleUnassignResource success: track×1, IPC with FIXED_ID, clear×1', async () => {
    const { useResourceFolderActions } = await import('../composables/useResourceFolderActions')
    const track = vi.fn(); const clear = vi.fn()
    const unassignFn = vi.fn().mockResolvedValue(true)
    const actions = useResourceFolderActions({
      folderComposable: { assignResource: vi.fn(), unassignResource: unassignFn as any, deleteFolder: vi.fn() },
      items: ref([]) as any, folderChildCounts: ref({}) as any,
      saveData: async () => {}, refreshFolderChildCounts: async () => {},
      canonicalResourceType: 'game',
      folderPickerTargetResource: ref(null), showFolderPicker: ref(false),
      trackPendingOp: track, clearPendingOp: clear,
    })
    const ok = await actions.handleUnassignResource({ id: 'r-u' })
    expect(ok).toBe(true)
    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith(FIXED_ID)
    expect(unassignFn).toHaveBeenCalledWith('r-u', 'game', FIXED_ID)
    expect(clear).toHaveBeenCalledTimes(1)
    expect(clear).toHaveBeenCalledWith(FIXED_ID)
  })

  it('SOP-05: handleUnassignResource false: track×1, clear×1', async () => {
    const { useResourceFolderActions } = await import('../composables/useResourceFolderActions')
    const track = vi.fn(); const clear = vi.fn()
    const unassignFn = vi.fn().mockResolvedValue(false)
    const actions = useResourceFolderActions({
      folderComposable: { assignResource: vi.fn(), unassignResource: unassignFn as any, deleteFolder: vi.fn() },
      items: ref([]) as any, folderChildCounts: ref({}) as any,
      saveData: async () => {}, refreshFolderChildCounts: async () => {},
      canonicalResourceType: 'game',
      folderPickerTargetResource: ref(null), showFolderPicker: ref(false),
      trackPendingOp: track, clearPendingOp: clear,
    })
    const ok = await actions.handleUnassignResource({ id: 'r-u-f' })
    expect(ok).toBe(false)
    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith(FIXED_ID)
    expect(clear).toHaveBeenCalledTimes(1)
    expect(clear).toHaveBeenCalledWith(FIXED_ID)
  })

  it('SOP-06: handleUnassignResource throw: track×1, clear×1', async () => {
    const { useResourceFolderActions } = await import('../composables/useResourceFolderActions')
    const track = vi.fn(); const clear = vi.fn()
    const unassignFn = vi.fn().mockRejectedValue(new Error('fail'))
    const actions = useResourceFolderActions({
      folderComposable: { assignResource: vi.fn(), unassignResource: unassignFn as any, deleteFolder: vi.fn() },
      items: ref([]) as any, folderChildCounts: ref({}) as any,
      saveData: async () => {}, refreshFolderChildCounts: async () => {},
      canonicalResourceType: 'game',
      folderPickerTargetResource: ref(null), showFolderPicker: ref(false),
      trackPendingOp: track, clearPendingOp: clear,
    })
    const ok = await actions.handleUnassignResource({ id: 'r-u-t' })
    expect(ok).toBe(false)
    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith(FIXED_ID)
    expect(clear).toHaveBeenCalledTimes(1)
    expect(clear).toHaveBeenCalledWith(FIXED_ID)
  })

  it('SOP-07: handleMoveResource success: track×1, IPC with FIXED_ID, clear×1', async () => {
    const { useResourceFolderActions } = await import('../composables/useResourceFolderActions')
    const track = vi.fn(); const clear = vi.fn()
    const assignFn = vi.fn().mockResolvedValue(true)
    const actions = useResourceFolderActions({
      folderComposable: { assignResource: assignFn as any, unassignResource: vi.fn(), deleteFolder: vi.fn() },
      items: ref([]) as any, folderChildCounts: ref({}) as any,
      saveData: async () => {}, refreshFolderChildCounts: async () => {},
      canonicalResourceType: 'game',
      folderPickerTargetResource: ref(null), showFolderPicker: ref(false),
      trackPendingOp: track, clearPendingOp: clear,
    })
    const ok = await actions.handleMoveResource({ id: 'r-m' }, 'f-target')
    expect(ok).toBe(true)
    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith(FIXED_ID)
    expect(assignFn).toHaveBeenCalledWith('r-m', 'game', 'f-target', FIXED_ID)
    expect(clear).toHaveBeenCalledTimes(1)
    expect(clear).toHaveBeenCalledWith(FIXED_ID)
  })

  it('SOP-08: handleMoveResource false: track×1, clear×1', async () => {
    const { useResourceFolderActions } = await import('../composables/useResourceFolderActions')
    const track = vi.fn(); const clear = vi.fn()
    const assignFn = vi.fn().mockResolvedValue(false)
    const actions = useResourceFolderActions({
      folderComposable: { assignResource: assignFn as any, unassignResource: vi.fn(), deleteFolder: vi.fn() },
      items: ref([]) as any, folderChildCounts: ref({}) as any,
      saveData: async () => {}, refreshFolderChildCounts: async () => {},
      canonicalResourceType: 'game',
      folderPickerTargetResource: ref(null), showFolderPicker: ref(false),
      trackPendingOp: track, clearPendingOp: clear,
    })
    const ok = await actions.handleMoveResource({ id: 'r-m-f' }, 'f-t')
    expect(ok).toBe(false)
    expect(track).toHaveBeenCalledTimes(1)
    expect(clear).toHaveBeenCalledTimes(1)
    expect(clear).toHaveBeenCalledWith(FIXED_ID)
  })

  it('SOP-09: handleMoveResource throw: track×1, clear×1', async () => {
    const { useResourceFolderActions } = await import('../composables/useResourceFolderActions')
    const track = vi.fn(); const clear = vi.fn()
    const assignFn = vi.fn().mockRejectedValue(new Error('fail'))
    const actions = useResourceFolderActions({
      folderComposable: { assignResource: assignFn as any, unassignResource: vi.fn(), deleteFolder: vi.fn() },
      items: ref([]) as any, folderChildCounts: ref({}) as any,
      saveData: async () => {}, refreshFolderChildCounts: async () => {},
      canonicalResourceType: 'game',
      folderPickerTargetResource: ref(null), showFolderPicker: ref(false),
      trackPendingOp: track, clearPendingOp: clear,
    })
    const ok = await actions.handleMoveResource({ id: 'r-m-t' }, 'f-t')
    expect(ok).toBe(false)
    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith(FIXED_ID)
    expect(clear).toHaveBeenCalledTimes(1)
    expect(clear).toHaveBeenCalledWith(FIXED_ID)
  })

  it('SOP-10: assignImported success: pass-through FIXED_ID to assignMany', async () => {
    const { assignImportedResourcesToFolder } = await import('../services/folderCreateImportFlow')
    const assignMany = vi.fn().mockResolvedValue({ ok: true, assignedCount: 2 })
    const summary: any = { items: [{ status: 'success', resourceId: 'a' }, { status: 'success', resourceId: 'b' }] }
    const r = await assignImportedResourcesToFolder(summary, 'f1', FIXED_ID, assignMany)
    expect(r.assigned).toBe(true)
    expect(r.assignedCount).toBe(2)
    expect(assignMany).toHaveBeenCalledTimes(1)
    expect(assignMany).toHaveBeenCalledWith(['a', 'b'], 'f1', FIXED_ID)
  })

  it('SOP-11: assignImported false → still passes FIXED_ID', async () => {
    const { assignImportedResourcesToFolder } = await import('../services/folderCreateImportFlow')
    const assignMany = vi.fn().mockResolvedValue({ ok: false })
    const summary: any = { items: [{ status: 'success', resourceId: 'x' }] }
    const r = await assignImportedResourcesToFolder(summary, 'f2', FIXED_ID, assignMany)
    expect(r.assigned).toBe(true)
    expect(r.assignedCount).toBe(0)
    expect(assignMany).toHaveBeenCalledTimes(1)
    expect(assignMany).toHaveBeenCalledWith(['x'], 'f2', FIXED_ID)
  })

  it('SOP-12: assignImported throw → assignMany still called with FIXED_ID', async () => {
    const { assignImportedResourcesToFolder } = await import('../services/folderCreateImportFlow')
    const assignMany = vi.fn().mockRejectedValue(new Error('fail'))
    const summary: any = { items: [{ status: 'success', resourceId: 'z' }] }
    const r = await assignImportedResourcesToFolder(summary, 'f3', FIXED_ID, assignMany)
    expect(r.assigned).toBe(true)
    expect(r.assignedCount).toBe(0)
    expect(r.warning).toBeTruthy()
    expect(assignMany).toHaveBeenCalledTimes(1)
    expect(assignMany).toHaveBeenCalledWith(['z'], 'f3', FIXED_ID)
  })

  it('SOP-13: assignImported no resources: assignMany NOT called', async () => {
    const { assignImportedResourcesToFolder } = await import('../services/folderCreateImportFlow')
    const assignMany = vi.fn()
    const summary: any = { items: [] }
    const r = await assignImportedResourcesToFolder(summary, 'f4', FIXED_ID, assignMany)
    expect(r.assigned).toBe(false)
    expect(assignMany).toHaveBeenCalledTimes(0)
  })
})

// ==================================================================
// assignImportedWithTracking — orchestration with track/clear
// ==================================================================
describe('assignImportedWithTracking', () => {
  beforeEach(() => {
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(FIXED_ID)
  })
  afterEach(() => { vi.restoreAllMocks() })

  it('SOP-14: success → track×1, assignMany with FIXED_ID, clear×1', async () => {
    const { assignImportedWithTracking } = await import('../services/folderCreateImportFlow')
    const track = vi.fn(); const clear = vi.fn()
    const assignMany = vi.fn().mockResolvedValue({ ok: true, assignedCount: 3 })
    const summary: any = { items: [{ status: 'success', resourceId: 'a' }, { status: 'success', resourceId: 'b' }, { status: 'success', resourceId: 'c' }] }
    const r = await assignImportedWithTracking(summary, 'f1', assignMany, track, clear)
    expect(r.assigned).toBe(true)
    expect(r.assignedCount).toBe(3)
    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith(FIXED_ID)
    expect(assignMany).toHaveBeenCalledWith(['a', 'b', 'c'], 'f1', FIXED_ID)
    expect(clear).toHaveBeenCalledTimes(1)
    expect(clear).toHaveBeenCalledWith(FIXED_ID)
  })

  it('SOP-15: false → still track×1, clear×1', async () => {
    const { assignImportedWithTracking } = await import('../services/folderCreateImportFlow')
    const track = vi.fn(); const clear = vi.fn()
    const assignMany = vi.fn().mockResolvedValue({ ok: false })
    const summary: any = { items: [{ status: 'success', resourceId: 'x' }] }
    const r = await assignImportedWithTracking(summary, 'f2', assignMany, track, clear)
    expect(r.assigned).toBe(true)
    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith(FIXED_ID)
    expect(clear).toHaveBeenCalledTimes(1)
    expect(clear).toHaveBeenCalledWith(FIXED_ID)
  })

  it('SOP-16: throw → still track×1, clear×1', async () => {
    const { assignImportedWithTracking } = await import('../services/folderCreateImportFlow')
    const track = vi.fn(); const clear = vi.fn()
    const assignMany = vi.fn().mockRejectedValue(new Error('BOOM'))
    const summary: any = { items: [{ status: 'success', resourceId: 'z' }] }
    const r = await assignImportedWithTracking(summary, 'f3', assignMany, track, clear)
    expect(r.assigned).toBe(true)
    expect(r.warning).toBeTruthy()
    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith(FIXED_ID)
    expect(clear).toHaveBeenCalledTimes(1)
    expect(clear).toHaveBeenCalledWith(FIXED_ID)
  })

  it('SOP-17: no success IDs → track 0, assignMany 0, clear 0', async () => {
    const { assignImportedWithTracking } = await import('../services/folderCreateImportFlow')
    const track = vi.fn(); const clear = vi.fn()
    const assignMany = vi.fn()
    const summary: any = { items: [{ status: 'failed' }] }
    const r = await assignImportedWithTracking(summary, 'f4', assignMany, track, clear)
    expect(r.assigned).toBe(false)
    expect(track).toHaveBeenCalledTimes(0)
    expect(assignMany).toHaveBeenCalledTimes(0)
    expect(clear).toHaveBeenCalledTimes(0)
  })
})

// ==================================================================
// SyncTagsDialog real mount sourceOpId (SOP-18~21)
// ==================================================================

import SyncTagsDialog from '../components/SyncTagsDialog.vue'

describe('SyncTagsDialog real mount sourceOpId', () => {
  let randomUUIDSpy: any
  beforeEach(() => {
    vi.clearAllMocks()
    // Reset mockSyncTagsFn implementation to default (success)
    mockSyncTagsFn.mockReset()
    mockSyncTagsFn.mockResolvedValue({ ok: true, updatedCount: 2 })
    randomUUIDSpy = vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(FIXED_ID)
  })
  afterEach(() => { vi.restoreAllMocks() })

  function mountDialog(overrides: Record<string, any> = {}) {
    return mount(SyncTagsDialog, {
      props: {
        visible: true,
        folderId: 'f-test',
        folderTags: ['tag1'],
        folderPageId: 'games',
        trackPendingOp: overrides.track || (() => {}),
        clearPendingOp: overrides.clear || (() => {}),
        ...overrides,
      },
      global: {
        mocks: { $t: (k: string) => k },
      },
    })
  }

  it('SOP-18: sync success → randomUUID×1, track×1, IPC with FIXED_ID, clear×1', async () => {
    const track = vi.fn(); const clear = vi.fn()
    mockSyncTagsFn.mockResolvedValue({ ok: true, updatedCount: 2 })
    const wrapper = mountDialog({ track, clear })
    const vm = wrapper.vm as unknown as SyncTagsDialogVm
    vm.children = [{ id: 'r1', name: 'R1', tags: [] }]
    vm.selectedIds = new Set(['r1'])

    await vm.handleSync()

    expect(randomUUIDSpy).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith(FIXED_ID)
    expect(mockSyncTagsFn).toHaveBeenCalledWith('f-test', ['r1'], FIXED_ID)
    expect(clear).toHaveBeenCalledTimes(1)
    expect(clear).toHaveBeenCalledWith(FIXED_ID)
    wrapper.unmount()
  })

  it('SOP-19: sync false → randomUUID×1, track×1, clear×1', async () => {
    const track = vi.fn(); const clear = vi.fn()
    mockSyncTagsFn.mockResolvedValue({ ok: false, code: 'ERR' })
    const wrapper = mountDialog({ track, clear })
    const vm = wrapper.vm as unknown as SyncTagsDialogVm
    vm.children = [{ id: 'x', name: 'X', tags: [] }]
    vm.selectedIds = new Set(['x'])

    await vm.handleSync()

    expect(randomUUIDSpy).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith(FIXED_ID)
    expect(mockSyncTagsFn).toHaveBeenCalledWith('f-test', ['x'], FIXED_ID)
    expect(clear).toHaveBeenCalledTimes(1)
    expect(clear).toHaveBeenCalledWith(FIXED_ID)
    wrapper.unmount()
  })

  it('SOP-20: sync throw → randomUUID×1, track×1, clear×1', async () => {
    const track = vi.fn(); const clear = vi.fn()
    mockSyncTagsFn.mockRejectedValue(new Error('BOOM'))
    const wrapper = mountDialog({ track, clear })
    const vm = wrapper.vm as unknown as SyncTagsDialogVm
    vm.children = [{ id: 'y', name: 'Y', tags: [] }]
    vm.selectedIds = new Set(['y'])

    await vm.handleSync()

    expect(randomUUIDSpy).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledTimes(1)
    expect(track).toHaveBeenCalledWith(FIXED_ID)
    expect(mockSyncTagsFn).toHaveBeenCalledWith('f-test', ['y'], FIXED_ID)
    expect(clear).toHaveBeenCalledTimes(1)
    expect(clear).toHaveBeenCalledWith(FIXED_ID)
    wrapper.unmount()
  })

  it('SOP-21: selectedCount 0 → randomUUID×0, track 0, sync 0, clear 0', async () => {
    const track = vi.fn(); const clear = vi.fn()
    const wrapper = mountDialog({ track, clear })
    const vm = wrapper.vm as unknown as SyncTagsDialogVm
    vm.children = []
    vm.selectedIds = new Set()

    await vm.handleSync()

    expect(randomUUIDSpy).toHaveBeenCalledTimes(0)
    expect(track).toHaveBeenCalledTimes(0)
    expect(mockSyncTagsFn).toHaveBeenCalledTimes(0)
    expect(clear).toHaveBeenCalledTimes(0)
    wrapper.unmount()
  })
})

// ==================================================================
// SOP-22: ResourceFolderEditDialog passes tracker to REAL SyncTagsDialog
// ==================================================================
describe('ResourceFolderEditDialog → SyncTagsDialog bridge (real child)', () => {
  it('SOP-22: passes trackPendingOp and clearPendingOp to real SyncTagsDialog child', async () => {
    const track = () => {}; const clear = () => {}
    const wrapper = mount(ResourceFolderEditDialog, {
      props: {
        visible: true, mode: 'add', resourceClass: function() {},
        parentFolderId: null, parentFolderName: '',
        trackPendingOp: track, clearPendingOp: clear,
      },
      global: {
        stubs: { ResourceMetadataForm: true },
        mocks: { $t: (k: string) => k },
      },
    })
    // Find the real SyncTagsDialog (NOT stubbed)
    const syncTags = wrapper.findComponent({ name: 'SyncTagsDialog' })
    expect(syncTags.exists()).toBe(true)
    expect(syncTags.props('trackPendingOp')).toBe(track)
    expect(syncTags.props('clearPendingOp')).toBe(clear)
    wrapper.unmount()
  })
})
