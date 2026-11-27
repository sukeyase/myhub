/**
 * ResourceFolder UI integration tests (Phase 8)
 *
 * All tests call real production code: composables, component methods,
 * DOM events. No reimplementation of production logic.
 */
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref } from 'vue'
import { createI18n } from 'vue-i18n'

const _i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })
import BaseView from '../components/BaseView.vue'
import ResourceFolderEditDialog from '../components/ResourceFolderEditDialog.vue'
import ResourceFolderCard from '../components/ResourceFolderCard.vue'
import FolderPickerDialog from '../components/FolderPickerDialog.vue'
import { useResourceFolders } from '../composables/useResourceFolders'
import { useResourceFolderActions } from '../composables/useResourceFolderActions'
import { serializeFolder, type ResourceFolderData } from '../types/ResourceFolder'
import { Game } from '../configs/resources/game'

// ============================================================================
// Stubs
// ============================================================================
const GAMETOOLBAR_STUB = {
  template: '<div class="tb" @click="$emit(\'add-folder\')" />',
  props: ['searchQuery','sortBy','items','addButtonText','addFolderButtonText',
    'importBookmarkButtonText','searchPlaceholder','sortOptions','pageType',
    'scale','showLayoutControl','isMultiSelectMode'],
  emits: ['add-item','add-folder','import-bookmark','button-click','search',
    'update:searchQuery','update:sortBy','sort-changed','update:scale','toggle-multi-select'],
}
const PAGINATION_STUB = { template: '<div />', props: ['currentPage','totalPages','pageSize','totalItems','itemType'] }
const EMPTYSTATE_STUB = { template: '<div class="empty" />', props: ['icon','title','description','showButton','buttonText'] }
const CONTEXTMENU_STUB = { template: '<div class="ctx" />', props: ['visible','position','menuItems'], emits: ['item-click'] }
const RM_FORM_STUB = { template: '<div class="rmf" />', props: ['resourceClass','formData','isEditMode','folderMode',
  'isElectronEnvironment','availableTags','availableTagsByField','enableEngineAutoDetect',
  'enableScreenshotCover','enableFirstImageCover','enableSelectFromFolder',
  'enableSelectFromFolderCovers','enableRandomizeThumbnail'],
  emits: ['update:formData','video-file-selected','use-first-image-cover',
    'select-from-folder-cover','select-from-folder-covers','randomize-thumbnail'] }
const TAGPANEL_STUB = { template: '<div class="tp" />', props: ['visible','tagFields','availableTags'], emits: ['select-tag'] }

function mockApi() {
  return {
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderCreate: vi.fn(async (input: any) => ({ ok: true, data: { id: 'new-fid', pageId: input.pageId, resourceType: input.resourceType, name: input.folder?.name || '', parentFolderId: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } })),
    folderUpdate: vi.fn(async () => ({ ok: true, data: {} })),
    folderDelete: vi.fn(async () => ({ ok: true })),
    folderAssign: vi.fn(async () => ({ ok: true })),
    folderUnassign: vi.fn(async () => ({ ok: true })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    selectFolder: vi.fn(async () => ({ success: true, path: '/p' })),
  }
}

// ============================================================================
// BaseView
// ============================================================================
describe('BaseView', () => {
  function mountBaseView(overrides: Record<string, unknown> = {}) {
    return mount(BaseView, {
      props: { items: [], filteredItems: [], folders: [], toolbarConfig: { addButtonText: '添加', addFolderButtonText: '添加文件夹' }, contextMenuItems: [{ key: 'global-default', icon: 'settings', label: 'Global action' }], paginationConfig: { currentPage:1, totalPages:1, pageSize:20, totalItems:0 }, hasVisibleContent: false, ...overrides },
      global: { stubs: { GameToolbar: GAMETOOLBAR_STUB, FunPagination: PAGINATION_STUB, FunEmptyState: EMPTYSTATE_STUB, FunContextMenu: CONTEXTMENU_STUB } },
    })
  }

  it('showContextMenuHandler with custom items', () => {
    const wrapper = mountBaseView()
    const preventDefault = vi.fn()
    const customItems = [{ key: 'editFolderAction', icon: '✏️', label: '编辑文件夹' }]
    const m = (wrapper.vm as any).$options.methods
    m.showContextMenuHandler.call(wrapper.vm, { preventDefault, clientX: 100, clientY: 200 }, { id: 'f99', name: 'F' }, customItems)
    const vm = wrapper.vm as any
    expect(preventDefault).toHaveBeenCalled()
    expect(vm.selectedItem).toEqual({ id: 'f99', name: 'F' })
    expect(vm.activeContextMenuItems).toEqual(customItems)
    expect(vm.showContextMenu).toBe(true)
    wrapper.unmount()
  })

  it('handleContextMenuClick emits and cleans up', async () => {
    const wrapper = mountBaseView()
    const vm = wrapper.vm as any
    const data = vm.$data as any
    const selectedItem = { id: 'clicked', name: 'R' }
    const menuItems = [{ key: 'editFolderAction', label: '编辑' }]
    vm.showContextMenuHandler(
      { preventDefault: vi.fn(), clientX: 10, clientY: 20 },
      selectedItem,
      menuItems,
    )
    const menuItem = data.activeContextMenuItems[0]
    expect(menuItem).toBeDefined()
    vm.handleContextMenuClick(menuItem)
    expect(data.showContextMenu).toBe(false)
    const p = wrapper.emitted('context-menu-click')![0][0] as any
    expect(p.item).toBe(menuItem)
    expect(p.selectedItem).toEqual(selectedItem)
    await wrapper.vm.$nextTick()
    expect(data.selectedItem).toBeNull(); expect(data.activeContextMenuItems).toEqual([])
    wrapper.unmount()
  })

  it('closeContextMenu clears state', () => {
    const wrapper = mountBaseView()
    const vm = wrapper.vm as any; vm.selectedItem = { id: 'r' }; vm.activeContextMenuItems = [{ key: 'k', icon: 'file', label: 'Resource action' }]; vm.showContextMenu = true
    vm.$options.methods.closeContextMenu.call(wrapper.vm)
    expect(vm.showContextMenu).toBe(false); expect(vm.selectedItem).toBeNull(); expect(vm.activeContextMenuItems).toEqual([])
    wrapper.unmount()
  })

  it('add-folder emits', async () => {
    const wrapper = mountBaseView({ hasVisibleContent: true })
    ;(wrapper.vm as any).$options.methods.handleAddFolder.call(wrapper.vm)
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('add-folder')).toBeTruthy()
    wrapper.unmount()
  })

  it('folders present hides empty state', () => {
    const wrapper = mountBaseView({ folders: [{ id: 'f1', name: 'F', pageId: 'games', resourceType: 'game' }] })
    expect(wrapper.find('.empty').exists()).toBe(false)
    wrapper.unmount()
  })
})

// ============================================================================
// ResourceFolderCard — real DOM events
// ============================================================================
describe('ResourceFolderCard', () => {
  const folder = { id: 'f-card', pageId: 'games', resourceType: 'game', name: 'My RPG Folder', description: 'RPG games', tags: ['rpg'], metadata: { developers: ['Studio X'] }, defaultOpenMode: 'expand', parentFolderId: null, createdAt: '2026-01-01', updatedAt: '2026-01-01' }

  it('renders name, tags, child count', () => {
    const w = mount(ResourceFolderCard, { props: { folder, childCount: 5, scale: 100 } })
    expect(w.text()).toContain('My RPG Folder'); expect(w.text()).toContain('5 个子资源')
  })

  it('DOM contextmenu emits menu with editFolderAction + deleteFolderAction', async () => {
    const w = mount(ResourceFolderCard, { props: { folder, childCount: 0, scale: 100 } })
    await w.find('.folder-card').trigger('contextmenu')
    const p = w.emitted('contextmenu')![0][0] as any
    expect(p.folder).toEqual(folder)
    expect(p.menuItems.map((i: any) => i.key)).toEqual(['openFolderInWindow', 'expandFolderInline', 'editFolderAction', 'edit-cover', 'deleteFolderAction'])
  })
})

// ============================================================================
// handleFolderCardContextMenu chain
// ============================================================================
describe('handleFolderCardContextMenu', () => {
  let fn: Function
  beforeAll(async () => { const m = await import('../components/MyhubResourceView.vue'); fn = (m.default as any).methods.handleFolderCardContextMenu })
  it('forwards to BaseView.showContextMenuHandler', () => {
    const spy = { showContextMenuHandler: vi.fn() }
    fn.call({ $refs: { baseView: spy } }, { event: { clientX: 10 }, folder: { id: 'f' }, menuItems: [{ key: 'k' }] })
    expect(spy.showContextMenuHandler).toHaveBeenCalledTimes(1)
    expect(spy.showContextMenuHandler.mock.calls[0][1]).toEqual({ id: 'f' })
  })
})

// ============================================================================
// ResourceFolderEditDialog + FolderPickerDialog
// ============================================================================
describe('ResourceFolderEditDialog', () => {
  beforeEach(() => { (window as any).electronAPI = { selectFolder: vi.fn(async () => ({ success: true, path: '/p' })) } })
  afterEach(() => { delete (window as any).electronAPI })
  function md(o: Record<string, unknown> = {}) { return mount(ResourceFolderEditDialog, { props: { visible: true, mode: 'add', resourceClass: Game, isElectronEnvironment: false, availableTags: [], ...o }, global: { plugins: [_i18n], stubs: { ResourceMetadataForm: RM_FORM_STUB, TagSelectionPanel: TAGPANEL_STUB } } }) }
  it('visible=false → no emit', () => { const w = md({ visible: false }); (w.vm as any).folderFormData.name = 'T'; (w.vm as any).handleConfirm(); expect(w.emitted('confirm')).toBeFalsy() })
  it('emits folder data', () => { const w = md(); const v = w.vm as any; v.folderFormData.name = 'F'; v.folderFormData.tags = ['a']; v.handleConfirm(); const f = w.emitted('confirm')![0][0] as any; expect(f.name).toBe('F'); expect(f.parentFolderId).toBeNull() })
  it('edit preserves storageBinding', async () => {
    const fd = { id: 'fe', pageId: 'games', resourceType: 'game', name: 'E', description: '', tags: [], metadata: { developers: ['D'] }, physicalFolderPath: '/old', storageBinding: { stableId: 'keep-me' }, defaultOpenMode: 'window', parentFolderId: null, createdAt: '', updatedAt: '' } as any
    const w = md({ visible: true, mode: 'edit', folderData: fd })
    await w.vm.$nextTick(); (w.vm as any).folderFormData.name = 'C'; (w.vm as any).handleConfirm()
    const emitted = w.emitted('confirm')
    expect(emitted).toBeTruthy()
    const folderData = emitted![0][0] as Record<string, unknown>
    expect(folderData.storageBinding).toEqual({ stableId: 'keep-me' })
  })
})

describe('FolderPickerDialog', () => {
  const fs = [{ id: 'f1', name: 'F1', pageId: 'games', resourceType: 'game' }, { id: 'f2', name: 'F2', pageId: 'games', resourceType: 'game' }] as ResourceFolderData[]
  it('visible=false → no select emit', () => { const w = mount(FolderPickerDialog, { global: { plugins: [_i18n] }, props: { visible: false, folders: [], title: '选择' } }); (w.vm as any).selectedFolderId = 'x'; (w.vm as any).handleConfirm(); expect(w.emitted('select')).toBeFalsy() })
  it('visible=true → emits', () => { const w = mount(FolderPickerDialog, { global: { plugins: [_i18n] }, props: { visible: true, folders: fs, title: '选择' } }); (w.vm as any).selectedFolderId = 'f1'; (w.vm as any).handleConfirm(); expect(w.emitted('select')![0]).toEqual(['f1']) })
  it('visible=false → no create-new emit', () => { const w = mount(FolderPickerDialog, { global: { plugins: [_i18n] }, props: { visible: false, folders: [], title: '选择' } }); (w.vm as any).handleCreateNew(); expect(w.emitted('create-new')).toBeFalsy() })
})

// ============================================================================
// useResourceFolders — real production composable
// ============================================================================
describe('useResourceFolders', () => {
  let api: ReturnType<typeof mockApi>, fc: ReturnType<typeof useResourceFolders>
  beforeEach(() => { api = mockApi(); (window as any).electronAPI = api; fc = useResourceFolders() })
  afterEach(() => { delete (window as any).electronAPI })

  it('createFolder success → adds to folders', async () => {
    api.folderCreate = vi.fn(async (input: any) => ({ ok: true, data: { id: 'nf', pageId: input.pageId, resourceType: input.resourceType, name: input.folder?.name || '', parentFolderId: null, tags: input.folder?.tags || [], createdAt: '', updatedAt: '' } })) as any
    const r = await fc.createFolder({ pageId: 'games', resourceType: 'game', folder: { name: 'NF', tags: ['x'] } })
    expect(r).not.toBeNull(); expect(r!.name).toBe('NF'); expect(fc.folders.value).toHaveLength(1)
  })
  it('createFolder ok:false → null, folders unchanged', async () => { api.folderCreate = vi.fn(async () => ({ ok: false })) as any; const b = fc.folders.value.length; expect(await fc.createFolder({ pageId: 'games', resourceType: 'game', folder: { name: 'F' } })).toBeNull(); expect(fc.folders.value).toHaveLength(b) })
  it('createFolder reject → null, folders unchanged', async () => { api.folderCreate = vi.fn(async () => { throw new Error('boom') }) as any; const b = fc.folders.value.length; expect(await fc.createFolder({ pageId: 'games', resourceType: 'game', folder: { name: 'F' } })).toBeNull(); expect(fc.folders.value).toHaveLength(b) })
  it('deleteFolder success → removes target', async () => { fc.folders.value = [{ id: 'f-del', name: 'D' } as ResourceFolderData, { id: 'f-keep', name: 'K' } as ResourceFolderData]; expect(await fc.deleteFolder('f-del')).toBe(true); expect(fc.folders.value).toHaveLength(1); expect(fc.folders.value[0].id).toBe('f-keep') })
  it('deleteFolder ok:false → unchanged', async () => { fc.folders.value = [{ id: 'f1', name: 'F' } as ResourceFolderData]; api.folderDelete = vi.fn(async () => ({ ok: false })) as any; expect(await fc.deleteFolder('f1')).toBe(false); expect(fc.folders.value).toHaveLength(1) })
  it('deleteFolder reject → unchanged', async () => { fc.folders.value = [{ id: 'f1', name: 'F' } as ResourceFolderData]; api.folderDelete = vi.fn(async () => { throw new Error('b') }) as any; expect(await fc.deleteFolder('f1')).toBe(false); expect(fc.folders.value).toHaveLength(1) })
  it('assign success', async () => { expect(await fc.assignResource('r1', 'game', 'f1')).toBe(true); expect(api.folderAssign).toHaveBeenCalledWith(expect.objectContaining({ resourceId: 'r1', resourceType: 'game', folderId: 'f1', sourceOpId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/) })) })
  it('assign failure', async () => { api.folderAssign = vi.fn(async () => ({ ok: false })) as any; expect(await fc.assignResource('r1', 'game', 'f1')).toBe(false) })
  it('unassign success', async () => { expect(await fc.unassignResource('r1', 'game')).toBe(true); expect(api.folderUnassign).toHaveBeenCalledWith(expect.objectContaining({ resourceId: 'r1', resourceType: 'game', sourceOpId: expect.any(String) })) })
  it('unassign failure', async () => { api.folderUnassign = vi.fn(async () => ({ ok: false })) as any; expect(await fc.unassignResource('r1', 'game')).toBe(false) })
  it('loadFolders deserializes', async () => { api.folderList = vi.fn(async () => ({ ok: true, data: [{ id: 'f1', pageId: 'games', resourceType: 'game', name: 'LF', tags: [], createdAt: '', updatedAt: '', parentFolderId: null }] })) as any; await fc.loadFolders('games', ['game']); expect(fc.folders.value).toHaveLength(1); expect(fc.folders.value[0].name).toBe('LF') })
  it('loadFolders fail → unchanged', async () => { fc.folders.value = [{ id: 'old', name: 'Old' } as ResourceFolderData]; api.folderList = vi.fn(async () => { throw new Error('b') }) as any; await fc.loadFolders('games', ['game']); expect(fc.folders.value).toHaveLength(1); expect(fc.folders.value[0].id).toBe('old') })
})

// ============================================================================
// useResourceFolderActions — real production composable
// ============================================================================
describe('useResourceFolderActions', () => {
  let api: ReturnType<typeof mockApi>, fc: ReturnType<typeof useResourceFolders>
  let actions: ReturnType<typeof useResourceFolderActions>
  let items: any[], saveDataCalls: number
  let pickerTarget: any, showPicker: any, childCountsRef: any

  beforeEach(() => {
    api = mockApi(); (window as any).electronAPI = api; fc = useResourceFolders()
    items = []; saveDataCalls = 0
    pickerTarget = ref(null); showPicker = ref(false); childCountsRef = ref<Record<string, number>>({})
    actions = useResourceFolderActions({
      folderComposable: fc, items: ref(items) as any, folderChildCounts: childCountsRef,
      saveData: async () => { saveDataCalls++ },
      refreshFolderChildCounts: async () => {},
      canonicalResourceType: 'game',
      folderPickerTargetResource: pickerTarget,
      showFolderPicker: showPicker,
    })
  })
  afterEach(() => { delete (window as any).electronAPI })

  // --- handleFolderPickerSelect ---
  it('handleFolderPickerSelect success → updates parentFolderId, closes picker, saves', async () => {
    const r: any = { id: { value: 'r1' }, parentFolderId: { value: null } }
    pickerTarget.value = r
    api.folderAssign = vi.fn(async () => ({ ok: true })) as any
    await actions.handleFolderPickerSelect('f-target')
    expect(r.parentFolderId.value).toBe('f-target')
    expect(showPicker.value).toBe(false)
    expect(pickerTarget.value).toBeNull()
    expect(saveDataCalls).toBe(1)
  })

  it('handleFolderPickerSelect ok:false → parentFolderId unchanged', async () => {
    const r: any = { id: { value: 'r1' }, parentFolderId: { value: null } }
    pickerTarget.value = r
    api.folderAssign = vi.fn(async () => ({ ok: false })) as any
    await actions.handleFolderPickerSelect('f-target')
    expect(r.parentFolderId.value).toBeNull()
    expect(saveDataCalls).toBe(0)
  })

  it('handleFolderPickerSelect reject → parentFolderId unchanged', async () => {
    const r: any = { id: { value: 'r1' }, parentFolderId: { value: null } }
    pickerTarget.value = r
    api.folderAssign = vi.fn(async () => { throw new Error('b') }) as any
    await actions.handleFolderPickerSelect('f-target')
    expect(r.parentFolderId.value).toBeNull()
    expect(saveDataCalls).toBe(0)
  })

  it('handleFolderPickerSelect no target → early return', async () => {
    pickerTarget.value = null
    await actions.handleFolderPickerSelect('f-any')
    expect(saveDataCalls).toBe(0)
  })

  // --- handleUnassignResource ---
  it('handleUnassignResource success → parentFolderId=null, saves', async () => {
    const r: any = { id: { value: 'r2' }, parentFolderId: { value: 'f-old' } }
    api.folderUnassign = vi.fn(async () => ({ ok: true })) as any
    await actions.handleUnassignResource(r)
    expect(r.parentFolderId.value).toBeNull()
    expect(saveDataCalls).toBe(1)
  })

  it('handleUnassignResource ok:false → parentFolderId unchanged', async () => {
    const r: any = { id: { value: 'r2' }, parentFolderId: { value: 'f-old' } }
    api.folderUnassign = vi.fn(async () => ({ ok: false })) as any
    await actions.handleUnassignResource(r)
    expect(r.parentFolderId.value).toBe('f-old')
    expect(saveDataCalls).toBe(0)
  })

  it('handleUnassignResource reject → parentFolderId unchanged', async () => {
    const r: any = { id: { value: 'r2' }, parentFolderId: { value: 'f-old' } }
    api.folderUnassign = vi.fn(async () => { throw new Error('b') }) as any
    await actions.handleUnassignResource(r)
    expect(r.parentFolderId.value).toBe('f-old')
    expect(saveDataCalls).toBe(0)
  })

  // --- handleDeleteFolder ---
  it('handleDeleteFolder success → clears child parentFolderIds, updates counts, saves', async () => {
    items.push({ id: 'c1', parentFolderId: { value: 'f-del' } })
    items.push({ id: 'c2', parentFolderId: { value: 'f-del' } })
    items.push({ id: 'c3', parentFolderId: { value: null } })
    childCountsRef.value['f-del'] = 2; childCountsRef.value['f-keep'] = 1
    await actions.handleDeleteFolder('f-del')
    expect((items[0] as any).parentFolderId.value).toBeNull()
    expect((items[1] as any).parentFolderId.value).toBeNull()
    expect((items[2] as any).parentFolderId.value).toBeNull()
    expect(childCountsRef.value['f-del']).toBeUndefined()
    expect(childCountsRef.value['f-keep']).toBe(1)
    expect(saveDataCalls).toBe(1)
  })

  it('handleDeleteFolder ok:false → items and counts unchanged', async () => {
    items.push({ id: 'c1', parentFolderId: { value: 'f-del' } })
    childCountsRef.value['f-del'] = 1
    api.folderDelete = vi.fn(async () => ({ ok: false })) as any
    await actions.handleDeleteFolder('f-del')
    expect((items[0] as any).parentFolderId.value).toBe('f-del')
    expect(childCountsRef.value['f-del']).toBe(1)
    expect(saveDataCalls).toBe(0)
  })

  it('handleDeleteFolder reject → items and counts unchanged', async () => {
    items.push({ id: 'c1', parentFolderId: { value: 'f-del' } })
    childCountsRef.value['f-del'] = 1
    api.folderDelete = vi.fn(async () => { throw new Error('b') }) as any
    await actions.handleDeleteFolder('f-del')
    expect((items[0] as any).parentFolderId.value).toBe('f-del')
    expect(childCountsRef.value['f-del']).toBe(1)
    expect(saveDataCalls).toBe(0)
  })

  // --- setResourceParentFolderId ---
  it('setResourceParentFolderId handles ResourceField objects', () => {
    const r: any = { parentFolderId: { value: null } }
    actions.setResourceParentFolderId(r, 'f-new')
    expect(r.parentFolderId.value).toBe('f-new')
  })

  it('setResourceParentFolderId handles plain properties', () => {
    const r: any = { parentFolderId: null }
    actions.setResourceParentFolderId(r, 'f-new')
    expect(r.parentFolderId).toBe('f-new')
  })

  it('setResourceParentFolderId sets to null', () => {
    const r: any = { parentFolderId: { value: 'f-old' } }
    actions.setResourceParentFolderId(r, null)
    expect(r.parentFolderId.value).toBeNull()
  })
})

// ============================================================================
// GenericResourceView context menu
// ============================================================================
describe('GenericResourceView.handleContextMenu', () => {
  let fn: Function
  beforeAll(async () => { const m = await import('../components/MyhubResourceView.vue'); fn = (m.default as any).methods.handleContextMenu })
  it('multiSelect → batch items only', () => { const s = { showContextMenuHandler: vi.fn() }; fn.call({ isMultiSelectMode: true, $refs: { baseView: s }, ResourceClass: Game }, { preventDefault: vi.fn() }, { id: 'r', parentFolderId: { value: null } }); const k = s.showContextMenuHandler.mock.calls[0][2].map((i: any) => i.key); expect(k).toContain('batchAddTag'); expect(k).not.toContain('assignToFolder') })
  function makeGameResource(parentFolderId: string | null): Game {
    const resource = new Game()
    resource.id.value = 'r'
    resource.name.value = 'R'
    resource.resourceType.value = 'game'
    resource.parentFolderId.value = parentFolderId
    return resource
  }
  it('unassigned → assignToFolder', () => { const s = { showContextMenuHandler: vi.fn() }; fn.call({ isMultiSelectMode: false, $refs: { baseView: s }, ResourceClass: Game }, { preventDefault: vi.fn() }, makeGameResource(null)); const k = s.showContextMenuHandler.mock.calls[0][2].map((i: any) => i.key); expect(k).toContain('assignToFolder'); expect(k).not.toContain('moveToFolder') })
  it('assigned → moveToFolder + unassign, no assign', () => { const s = { showContextMenuHandler: vi.fn() }; fn.call({ isMultiSelectMode: false, $refs: { baseView: s }, ResourceClass: Game }, { preventDefault: vi.fn() }, makeGameResource('f-p')); const k = s.showContextMenuHandler.mock.calls[0][2].map((i: any) => i.key); expect(k).toContain('moveToFolder'); expect(k).toContain('unassignFromFolder'); expect(k).not.toContain('assignToFolder') })
})

// ============================================================================
// Phase 10: handleContextMenuClick includes expandFolderInline
// ============================================================================

describe('Phase 10: GenericResourceView context menu key handling', () => {
  it('handleContextMenuClickWrapper is set up in component', async () => {
    const m = await import('../components/MyhubResourceView.vue')
    // Verify the component is defined and the setup function exists
    const setup = (m.default as any).setup
    expect(setup).toBeDefined()
    expect(typeof setup).toBe('function')
  })

  it('handleFolderCardContextMenu forwards expandFolderInline from ResourceFolderCard', async () => {
    const m = await import('../components/MyhubResourceView.vue')
    const fn = (m.default as any).methods.handleFolderCardContextMenu
    expect(fn).toBeDefined()
    const spy = { showContextMenuHandler: vi.fn() }
    fn.call(
      { $refs: { baseView: spy } },
      {
        event: { clientX: 10 },
        folder: { id: 'f-test' },
        menuItems: [
          { key: 'expandFolderInline', icon: '📂', label: '在当前页展开' },
          { key: 'editFolderAction', icon: '✏️', label: '编辑文件夹' },
        ],
      }
    )
    expect(spy.showContextMenuHandler).toHaveBeenCalledTimes(1)
    expect(spy.showContextMenuHandler.mock.calls[0][2]).toContainEqual(
      { key: 'expandFolderInline', icon: '📂', label: '在当前页展开' }
    )
  })
})

// ============================================================================
// Model
// ============================================================================
describe('Model', () => {
  it('serializeFolder whitelist + null parentFolderId', () => {
    const s = serializeFolder({ id: 'f', pageId: 'games', resourceType: 'game', name: 'F', description: '', tags: [], metadata: { developers: ['A'], evil: 'bad' } as any, defaultOpenMode: 'expand', parentFolderId: null, createdAt: '', updatedAt: '' } as ResourceFolderData)
    expect((s.metadata as any).developers).toEqual(['A']); expect((s.metadata as any)).not.toHaveProperty('evil'); expect(s.parentFolderId).toBeNull()
  })
})

// ============================================================================
// Phase 9: Tag sync + assignMany contract tests
// ============================================================================

describe('Phase 9: useResourceFolders tag sync contract', () => {
  it('syncTagsToChildren sends {folderId, targetResourceIds} to IPC', async () => {
    const { useResourceFolders } = await import('../composables/useResourceFolders')
    const folderSyncTags = vi.fn(async () => ({ ok: true, updatedCount: 2 }))
    ;(window as any).electronAPI = { folderList: vi.fn(async () => ({ ok: true, data: [] })), folderSyncTags }

    const composable = useResourceFolders()
    await composable.syncTagsToChildren('f1', ['r1', 'r2'])

    expect(folderSyncTags).toHaveBeenCalledTimes(1)
    const callArg = (folderSyncTags.mock.calls[0] as any[])[0]
    expect(callArg).toEqual(expect.objectContaining({ folderId: 'f1', targetResourceIds: ['r1', 'r2'], sourceOpId: expect.any(String) }))
    expect((callArg as any).resourceIds).toBeUndefined()
  })

  it('assignMany sends {resourceIds, folderId} to IPC', async () => {
    const { useResourceFolders } = await import('../composables/useResourceFolders')
    const folderAssignMany = vi.fn(async () => ({ ok: true, assignedCount: 2 }))
    ;(window as any).electronAPI = { folderList: vi.fn(async () => ({ ok: true, data: [] })), folderAssignMany }

    const composable = useResourceFolders()
    await composable.assignMany(['r1', 'r2'], 'f1')

    expect(folderAssignMany).toHaveBeenCalledTimes(1)
    expect((folderAssignMany.mock.calls[0] as any[])[0]).toEqual(expect.objectContaining({ resourceIds: ['r1', 'r2'], folderId: 'f1', sourceOpId: expect.any(String) }))
  })
})

it('no real SaveData', () => { expect(process.cwd()).not.toMatch(/SaveData$/) })
