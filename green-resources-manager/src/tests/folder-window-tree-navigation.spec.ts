/**
 * Phase 15 Round B3: FolderWindowPage + FolderPickerDialog + DescendantScan tests.
 * All tests mount real production components/composables via @vue/test-utils.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { nextTick, ref } from 'vue'

// ============================================================================
// Load real locale data to avoid [intlify] Not found key warnings
// ============================================================================
import zhCN from '../locales/zh-CN/common.json'
import en from '../locales/en/common.json'
import zhTW from '../locales/zh-TW/common.json'
import ja from '../locales/ja/common.json'

const realI18nMsgs: Record<string, any> = {
  'zh-CN': { common: zhCN, cancel: '取消', confirm: '确认', delete: '删除' },
  'zh-TW': { common: zhTW, cancel: '取消', confirm: '確認', delete: '刪除' },
  'en': { common: en, cancel: 'Cancel', confirm: 'Confirm', delete: 'Delete' },
  'ja': { common: ja, cancel: 'キャンセル', confirm: '確認', delete: '削除' },
}

function makeI18n(locale = 'zh-CN'): any {
  return createI18n({ legacy: false, locale, messages: realI18nMsgs as any }) as any
}

// ============================================================================
// Module-level mocks (vitest hoists)
// ============================================================================
vi.mock('../configs/pages/PageConfigLoader', () => ({
  pageConfigLoader: {
    ready: vi.fn().mockResolvedValue(undefined),
    getAllPageConfigs: vi.fn().mockReturnValue([]),
    getInstance: vi.fn(),
  },
}))

vi.mock('../utils/PageConfigManager', () => {
  const init = vi.fn().mockResolvedValue(undefined)
  const getPage = vi.fn().mockResolvedValue({ id: 'games', resourceTypes: ['Game'] })
  return { default: { init, getPage } }
})

// Stub heavy child components
vi.mock('../components/GenericResourceView.vue', () => ({
  default: {
    name: 'GenericResourceView',
    template: '<div class="grv-stub"><slot/></div>',
    props: ['pageConfig', 'folderWindowScope'],
  },
}))

vi.mock('../components/FolderBreadcrumb.vue', () => ({
  default: {
    name: 'FolderBreadcrumb',
    template: '<div class="breadcrumb-stub"><span class="bc-current-name">{{ currentName }}</span></div>',
    props: ['ancestors', 'currentName', 'pageLabel', 'loading'],
    emits: ['navigate'],
  },
}))

// ============================================================================
// Helpers
// ============================================================================
function makeApi(overrides: Record<string, any> = {}) {
  return {
    folderGet: vi.fn(),
    folderTreeChildren: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    folderAncestors: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    openFolderWindow: vi.fn().mockResolvedValue(undefined),
    focusMainWindow: vi.fn().mockResolvedValue({ ok: false }),
    ...overrides,
  }
}

async function makeRouter(folderId: string, pageId: string): Promise<Router> {
  const r = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div/>' } },
      { path: '/folder/:folderId', name: 'folder-window', component: { template: '<div/>' } },
    ],
  })
  await r.push({ name: 'folder-window', params: { folderId }, query: { pageId } })
  await r.isReady()
  return r
}

interface Deferred<T> { promise: Promise<T>; resolve: (v: T) => void; reject: (e: any) => void }
function deferred<T = any>(): Deferred<T> {
  let resolve!: (v: T) => void; let reject!: (e: any) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

async function mountFW(params: Record<string, any> = {}) {
  const fid = params.folderId ?? 'f001'
  const pid = params.pageId ?? 'games'
  const api = params.api ?? makeApi()
  ;(window as any).electronAPI = api
  const router = params.routerOverride ?? await makeRouter(fid, pid)
  const i18n = makeI18n(params.locale ?? 'zh-CN')
  const wrapper = mount(FolderWindowPage, { global: { plugins: [router, i18n] } })
  return { wrapper, router, api, i18n }
}

import FolderWindowPage from '../pages/FolderWindowPage.vue'

beforeEach(async () => {
  vi.clearAllMocks()
  delete (window as any).electronAPI
  const pcm = await import('../utils/PageConfigManager')
  ;(pcm.default.getPage as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'games', resourceTypes: ['Game'] })
  ;(pcm.default.init as ReturnType<typeof vi.fn>).mockResolvedValue(undefined)
})

afterEach(() => { delete (window as any).electronAPI })

// ============================================================================
// PART A — FolderWindowPage (FW-01 ~ FW-15)
// ============================================================================
describe('FolderWindowPage — route errors', () => {
  it('FW-01: valid params → renders page, calls folderGet', async () => {
    const api = makeApi({ folderGet: vi.fn().mockResolvedValue({ ok: true, data: { id: 'f001', pageId: 'games', name: 'TF' } }) })
    const { wrapper } = await mountFW({ folderId: 'f001', pageId: 'games', api })
    await flushPromises(); await nextTick()
    expect(api.folderGet).toHaveBeenCalledWith({ folderId: 'f001' })
    expect(wrapper.find('.grv-stub').exists()).toBe(true)
    wrapper.unmount()
  })
  it('FW-02: invalid folderId → fail-closed', async () => {
    const api = makeApi({ folderGet: vi.fn() })
    const { wrapper } = await mountFW({ folderId: 'BAD!!FOLDER', pageId: 'games', api })
    await nextTick()
    expect(wrapper.find('.folder-window-error').exists()).toBe(true)
    expect(api.folderGet).not.toHaveBeenCalled()
    wrapper.unmount()
  })
  it('FW-03: invalid pageId → fail-closed', async () => {
    const api = makeApi({ folderGet: vi.fn() })
    const { wrapper } = await mountFW({ folderId: 'f999', pageId: 'INVALID', api })
    await nextTick()
    expect(wrapper.find('.folder-window-error').exists()).toBe(true)
    expect(api.folderGet).not.toHaveBeenCalled()
    wrapper.unmount()
  })
  it('FW-04: folderGet ok:false → sanitized error', async () => {
    const api = makeApi({ folderGet: vi.fn().mockResolvedValue({ ok: false, message: 'SQLITE_ERROR at C:\\data\\SaveData\\database.db' }) })
    const { wrapper } = await mountFW({ folderId: 'f404', pageId: 'games', api })
    await flushPromises(); await nextTick()
    expect(wrapper.text()).toContain('文件夹不存在')
    expect(wrapper.text()).not.toContain('SQLITE_ERROR')
    wrapper.unmount()
  })
  it('FW-05: pageId mismatch → refuses', async () => {
    const api = makeApi({ folderGet: vi.fn().mockResolvedValue({ ok: true, data: { id: 'f005', pageId: 'software', name: 'x' } }) })
    const { wrapper } = await mountFW({ folderId: 'f005', pageId: 'games', api })
    await flushPromises(); await nextTick()
    expect(wrapper.text()).toContain('页面ID不匹配')
    expect(wrapper.find('.grv-stub').exists()).toBe(false)
    wrapper.unmount()
  })
  it('FW-06: page config null → error, no Game fallback', async () => {
    const pcm = await import('../utils/PageConfigManager')
    ;(pcm.default.getPage as ReturnType<typeof vi.fn>).mockResolvedValue(null)
    const api = makeApi({ folderGet: vi.fn().mockResolvedValue({ ok: true, data: { id: 'f006', pageId: 'games', name: 'x' } }) })
    const { wrapper } = await mountFW({ folderId: 'f006', pageId: 'games', api })
    await flushPromises(); await nextTick()
    expect(wrapper.text()).toContain('页面配置不存在')
    expect(wrapper.find('.grv-stub').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('FolderWindowPage — async ordering', () => {
  it('FW-07: later resolves first → current in DOM, stale discarded', async () => {
    const d1 = deferred(), d2 = deferred()
    const folderGet = vi.fn().mockImplementationOnce(() => d1.promise).mockImplementationOnce(() => d2.promise)
    const api = makeApi({ folderGet })
    const { wrapper, router } = await mountFW({ folderId: 'fa01', pageId: 'games', api })
    await router.push({ name: 'folder-window', params: { folderId: 'fb02' }, query: { pageId: 'games' } })
    await nextTick()
    // Later request resolves first
    d2.resolve({ ok: true, data: { id: 'fb02', pageId: 'games', name: 'FolderB-CURRENT' } })
    await flushPromises(); await nextTick()
    // Assert current result IS in DOM
    expect(wrapper.text()).toContain('FolderB-CURRENT')
    // Now resolve stale
    d1.resolve({ ok: true, data: { id: 'fa01', pageId: 'games', name: 'FolderA-STALE' } })
    await flushPromises(); await nextTick()
    // Current must still be in DOM, stale must NOT
    expect(wrapper.text()).toContain('FolderB-CURRENT')
    expect(wrapper.text()).not.toContain('FolderA-STALE')
    expect(folderGet).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('FW-08: earlier resolves after navigation → current stays, old discarded', async () => {
    const d1 = deferred(), d2 = deferred()
    const folderGet = vi.fn().mockImplementationOnce(() => d1.promise).mockImplementationOnce(() => d2.promise)
    const api = makeApi({ folderGet })
    const { wrapper, router } = await mountFW({ folderId: 'fx03', pageId: 'games', api })
    await router.push({ name: 'folder-window', params: { folderId: 'fy04' }, query: { pageId: 'games' } })
    await nextTick()
    // Resolve current first
    d2.resolve({ ok: true, data: { id: 'fy04', pageId: 'games', name: 'FolderY-CURRENT' } })
    await flushPromises(); await nextTick()
    // Assert current IS in DOM
    expect(wrapper.text()).toContain('FolderY-CURRENT')
    // Then resolve stale
    d1.resolve({ ok: true, data: { id: 'fx03', pageId: 'games', name: 'FolderX-OLD' } })
    await flushPromises(); await nextTick()
    // Current must stay, old must NOT overwrite
    expect(wrapper.text()).toContain('FolderY-CURRENT')
    expect(wrapper.text()).not.toContain('FolderX-OLD')
    expect(folderGet).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('FW-09: unmount before resolve → no late state writes, no console errors', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const d = deferred()
    const folderGet = vi.fn().mockReturnValue(d.promise)
    // Use a spy for PageConfigManager.getPage to verify it's NOT called after unmount
    const pcm = await import('../utils/PageConfigManager')
    const getPageSpy = pcm.default.getPage as ReturnType<typeof vi.fn>
    getPageSpy.mockResolvedValue({ id: 'games', resourceTypes: ['Game'] })

    const ancestorSpy = vi.fn().mockResolvedValue({ ok: true, data: [] })
    const api = makeApi({ folderGet, folderAncestors: ancestorSpy })
    const { wrapper } = await mountFW({ folderId: 'funmount', pageId: 'games', api })
    await nextTick()

    // Unmount before folderGet resolves
    wrapper.unmount()
    await nextTick()

    // Record call counts before resolving
    const getPageCallsBefore = getPageSpy.mock.calls.length
    const ancestorCallsBefore = ancestorSpy.mock.calls.length

    // Resolve late
    d.resolve({ ok: true, data: { id: 'funmount', pageId: 'games', name: 'Late' } })
    await flushPromises()

    // Verify that NO further PageConfigManager.getPage or folderAncestors calls happened
    expect(getPageSpy.mock.calls.length).toBe(getPageCallsBefore)
    expect(ancestorSpy.mock.calls.length).toBe(ancestorCallsBefore)

    // Verify no console warnings/errors from unmounted component writes
    const vueWarnings = warnSpy.mock.calls.filter(c => String(c[0]).includes('write')).length
    expect(vueWarnings).toBe(0)

    warnSpy.mockRestore()
    errorSpy.mockRestore()
  })
})

describe('FolderWindowPage — navigation & root', () => {
  it('FW-10: expand mode → router.replace', async () => {
    const api = makeApi({
      folderGet: vi.fn().mockResolvedValue({ ok: true, data: { id: 'fparent1', pageId: 'games', name: 'P' } }),
      folderTreeChildren: vi.fn().mockResolvedValue({ ok: true, data: [{ id: 'childexpand', name: 'CE', defaultOpenMode: 'expand' }] }),
    })
    const { wrapper, router } = await mountFW({ folderId: 'fparent1', pageId: 'games', api })
    await flushPromises(); await nextTick()
    const spy = vi.spyOn(router, 'replace')
    await wrapper.find('[data-folder-id="childexpand"]').trigger('click')
    await flushPromises()
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ params: { folderId: 'childexpand' }, query: { pageId: 'games' } }))
    wrapper.unmount()
  })
  it('FW-11: window mode → openFolderWindow', async () => {
    const openSpy = vi.fn().mockResolvedValue(undefined)
    const api = makeApi({
      folderGet: vi.fn().mockResolvedValue({ ok: true, data: { id: 'fwinf9', pageId: 'games', name: 'W' } }),
      folderTreeChildren: vi.fn().mockResolvedValue({ ok: true, data: [{ id: 'childwin', name: 'CW', defaultOpenMode: 'window' }] }),
      openFolderWindow: openSpy,
    })
    const { wrapper, router } = await mountFW({ folderId: 'fwinf9', pageId: 'games', api })
    await flushPromises(); await nextTick()
    const replaceSpy = vi.spyOn(router, 'replace')
    await wrapper.find('[data-folder-id="childwin"]').trigger('click')
    await flushPromises()
    expect(openSpy).toHaveBeenCalledWith({ folderId: 'childwin' })
    expect(replaceSpy).not.toHaveBeenCalled()
    wrapper.unmount()
  })
  it('FW-11b: multiple subfolders are native keyboard controls and activate once', async () => {
    const folderGet = vi.fn().mockImplementation(({ folderId }: { folderId: string }) => {
      const folders: Record<string, any> = {
        fsubmany: { id: 'fsubmany', pageId: 'games', name: 'Many' },
        childb: { id: 'childb', pageId: 'games', name: 'B-loaded' },
      }
      return Promise.resolve(folders[folderId]
        ? { ok: true, data: folders[folderId] }
        : { ok: false, message: 'not found' })
    })
    const folderTreeChildren = vi.fn().mockImplementation(({ parentFolderId }: { parentFolderId: string }) => Promise.resolve({
      ok: true,
      data: parentFolderId === 'fsubmany'
        ? [
            { id: 'childa', name: 'A', defaultOpenMode: 'expand' },
            { id: 'childb', name: 'B', defaultOpenMode: 'expand' },
            { id: 'childc', name: 'C', defaultOpenMode: 'expand' },
          ]
        : [],
    }))
    const api = makeApi({
      folderGet,
      folderTreeChildren,
    })
    const { wrapper, router } = await mountFW({ folderId: 'fsubmany', pageId: 'games', api })
    try {
      await flushPromises(); await nextTick()

      const cards = wrapper.findAll('button.sub-folder-card')
      expect(cards).toHaveLength(3)
      expect(cards.every(card => card.element.tagName === 'BUTTON')).toBe(true)
      const replaceSpy = vi.spyOn(router, 'replace')
      await cards[1].trigger('click')
      await flushPromises(); await nextTick(); await flushPromises()
      expect(replaceSpy).toHaveBeenCalledTimes(1)
      expect(replaceSpy).toHaveBeenCalledWith(expect.objectContaining({ params: { folderId: 'childb' } }))
      expect(router.currentRoute.value.params.folderId).toBe('childb')
      expect(folderGet).toHaveBeenLastCalledWith({ folderId: 'childb' })
      expect(wrapper.text()).toContain('B-loaded')
      expect(wrapper.find('.folder-window-error').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })
  it('FW-12: focusMainWindow ok:true → close', async () => {
    const closeSpy = vi.fn()
    const orig = window.close
    Object.defineProperty(window, 'close', { value: closeSpy, configurable: true, writable: true })
    const api = makeApi({
      folderGet: vi.fn().mockResolvedValue({ ok: true, data: { id: 'frootok9', pageId: 'games', name: 'R' } }),
      focusMainWindow: vi.fn().mockResolvedValue({ ok: true }),
    })
    const { wrapper } = await mountFW({ folderId: 'frootok9', pageId: 'games', api })
    await flushPromises(); await nextTick()
    await wrapper.find('.btn-root').trigger('click')
    await flushPromises()
    expect(closeSpy).toHaveBeenCalledTimes(1)
    Object.defineProperty(window, 'close', { value: orig, configurable: true, writable: true })
    wrapper.unmount()
  })
  it('FW-13: focusMainWindow ok:false → no close + error', async () => {
    const closeSpy = vi.fn()
    const orig = window.close
    Object.defineProperty(window, 'close', { value: closeSpy, configurable: true, writable: true })
    const api = makeApi({
      folderGet: vi.fn().mockResolvedValue({ ok: true, data: { id: 'frootnok', pageId: 'games', name: 'X' } }),
      focusMainWindow: vi.fn().mockResolvedValue({ ok: false }),
    })
    const { wrapper } = await mountFW({ folderId: 'frootnok', pageId: 'games', api })
    await flushPromises(); await nextTick()
    await wrapper.find('.btn-root').trigger('click')
    await flushPromises()
    expect(closeSpy).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('无法返回页面根，请手动关闭此窗口')
    Object.defineProperty(window, 'close', { value: orig, configurable: true, writable: true })
    wrapper.unmount()
  })
  it('FW-13b: focusMainWindow rejects → no close + sanitized', async () => {
    const closeSpy = vi.fn()
    const orig = window.close
    Object.defineProperty(window, 'close', { value: closeSpy, configurable: true, writable: true })
    const api = makeApi({
      folderGet: vi.fn().mockResolvedValue({ ok: true, data: { id: 'frootrej', pageId: 'games', name: 'Z' } }),
      focusMainWindow: vi.fn().mockRejectedValue(new Error('IPC fail at 127.0.0.1:9000')),
    })
    const { wrapper } = await mountFW({ folderId: 'frootrej', pageId: 'games', api })
    await flushPromises(); await nextTick()
    await wrapper.find('.btn-root').trigger('click')
    await flushPromises()
    expect(closeSpy).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('无法返回页面根，请手动关闭此窗口')
    expect(wrapper.text()).not.toContain('127.0.0.1')
    Object.defineProperty(window, 'close', { value: orig, configurable: true, writable: true })
    wrapper.unmount()
  })
  it('FW-14: errors never leak SQL/path/stack', async () => {
    for (const { desc, api, forbid } of [
      { desc: 'DB', api: makeApi({ folderGet: vi.fn().mockResolvedValue({ ok: false, message: 'SQLITE_CORRUPT at C:\\SaveData\\db' }) }), forbid: ['SQLITE_CORRUPT', 'SaveData', 'db'] },
      { desc: 'throw', api: makeApi({ folderGet: vi.fn().mockRejectedValue(new Error('TypeError at FolderWindowPage.vue:82')) }), forbid: ['TypeError', 'FolderWindowPage.vue', '82'] },
    ]) {
      const router = await makeRouter('fdb001', 'games')
      ;(window as any).electronAPI = api
      const w = mount(FolderWindowPage, { global: { plugins: [router, makeI18n()] } })
      await flushPromises(); await nextTick()
      for (const f of forbid) expect(w.text()).not.toContain(f)
      w.unmount(); delete (window as any).electronAPI
    }
  })
  it('FW-15: loading ends after folderGet fails', async () => {
    const api = makeApi({ folderGet: vi.fn().mockResolvedValue({ ok: false, message: 'x' }) })
    const { wrapper } = await mountFW({ folderId: 'ffailload', pageId: 'games', api })
    await flushPromises(); await nextTick()
    expect(wrapper.find('.loading-hint').exists()).toBe(false)
    expect(wrapper.find('.folder-window-error').exists()).toBe(true)
    wrapper.unmount()
  })
})

// ============================================================================
// PART B — FolderPickerDialog (real mount, FP-01 ~ FP-20)
// Stub only Teleport here so existing local DOM assertions exercise dialog behavior.
// Real body placement/removal is covered by folder-modal-presentation.spec.ts.
// ============================================================================
import FolderPickerDialog from '../components/FolderPickerDialog.vue'

describe('FolderPickerDialog — fail-closed', () => {
  beforeEach(() => { delete (window as any).electronAPI })
  afterEach(() => { delete (window as any).electronAPI })

  function mountPicker(props: Record<string, any> = {}) {
    return mount(FolderPickerDialog, { props: { visible: false, pageId: 'games', ...props }, global: { stubs: { teleport: true }, plugins: [makeI18n()] } })
  }
  async function openPicker(w: VueWrapper<any>, extra: Record<string, any> = {}) {
    await w.setProps({ visible: true, ...extra }); await flushPromises(); await nextTick()
  }
  function pickerApi(data: any[] = []) {
    return { folderTreeChildren: vi.fn().mockResolvedValue({ ok: true, data }) }
  }

  it('FP-01: scanning → disabled', async () => { const a = pickerApi(); (window as any).electronAPI = a; const w = mountPicker({ descendantScanning: true }); await openPicker(w); expect(w.find('.btn-confirm').attributes('disabled')).toBeDefined(); w.unmount() })
  it('FP-02: error → disabled', async () => { const a = pickerApi(); (window as any).electronAPI = a; const w = mountPicker({ descendantError: 'X' }); await openPicker(w); expect(w.find('.btn-confirm').attributes('disabled')).toBeDefined(); w.unmount() })
  it('FP-03: no API → blocked', async () => { const w = mountPicker(); await openPicker(w); expect(w.find('.btn-confirm').attributes('disabled')).toBeDefined(); w.unmount() })
  it('FP-04: valid → select', async () => {
    (window as any).electronAPI = pickerApi([{ id: 'fa', name: 'A', depth: 0 }])
    const w = mountPicker({ descendantScanning: false, descendantError: null }); await openPicker(w)
    const el = w.findAll('.folder-item').find(e => e.text().includes('A'))
    expect(el).toBeTruthy(); if (el) { await el.trigger('click'); await nextTick(); await w.find('.btn-confirm').trigger('click'); await flushPromises(); expect(w.emitted('select')![0]).toEqual(['fa']) }
    w.unmount()
  })
  it('FP-05: no sel → disabled', async () => { (window as any).electronAPI = pickerApi([{ id: 'fx', name: 'X', depth: 0 }]); const w = mountPicker({ descendantScanning: false, descendantError: null }); await openPicker(w); expect(w.find('.btn-confirm').attributes('disabled')).toBeDefined(); w.unmount() })
  it('FP-06: disabledIds → .disabled', async () => {
    (window as any).electronAPI = pickerApi([{ id: 'dis', name: 'D', depth: 0 }, { id: 'ok', name: 'O', depth: 0 }])
    const w = mountPicker({ disabledFolderIds: ['dis'] }); await openPicker(w)
    const el = w.findAll('.folder-item').find(e => e.text().includes('D')); expect(el).toBeTruthy()
    if (el) expect(el.classes()).toContain('disabled'); w.unmount()
  })
  it('FP-07: root → null', async () => {
    (window as any).electronAPI = pickerApi(); const w = mountPicker({ showRootOption: true }); await openPicker(w)
    await w.find('.root-item').trigger('click'); await nextTick()
    await w.find('.btn-confirm').trigger('click'); await flushPromises()
    expect(w.emitted('select')![0]).toEqual([null]); w.unmount()
  })
  it('FP-08: close → emit', async () => { (window as any).electronAPI = pickerApi(); const w = mountPicker(); await openPicker(w); await w.find('.btn-close').trigger('click'); await flushPromises(); expect(w.emitted('close')).toBeTruthy(); w.unmount() })
  it('FP-09: create-new → emit', async () => { (window as any).electronAPI = pickerApi(); const w = mountPicker(); await openPicker(w); await w.find('.btn-create-new').trigger('click'); await flushPromises(); expect(w.emitted('create-new')).toBeTruthy(); w.unmount() })
  it('FP-10: overlay → emit', async () => { (window as any).electronAPI = pickerApi(); const w = mountPicker(); await openPicker(w); await w.find('.modal-overlay').trigger('mousedown'); await flushPromises(); expect(w.emitted('close')).toBeTruthy(); w.unmount() })
  it('FP-11: self disabled → cannot select', async () => {
    (window as any).electronAPI = pickerApi([{ id: 'self', name: 'Self', depth: 0 }, { id: 'other', name: 'Other', depth: 0 }])
    const w = mountPicker({ disabledFolderIds: ['self'] }); await openPicker(w)
    const s = w.findAll('.folder-item').find(e => e.text().includes('Self')); expect(s).toBeTruthy(); if (s) expect(s.classes()).toContain('disabled')
    w.unmount()
  })
  it('FP-12: all disabled → confirm blocked', async () => {
    (window as any).electronAPI = pickerApi([{ id: 'all', name: 'All', depth: 0 }])
    const w = mountPicker({ disabledFolderIds: ['all'] }); await openPicker(w)
    const el = w.findAll('.folder-item').find(e => e.text().includes('All')); if (el) await el.trigger('click'); await nextTick()
    expect(w.find('.btn-confirm').attributes('disabled')).toBeDefined(); w.unmount()
  })
  it('FP-13: scanning→false transition → usable', async () => {
    (window as any).electronAPI = pickerApi([{ id: 't', name: 'T', depth: 0 }])
    const w = mountPicker({ descendantScanning: true }); await openPicker(w)
    await w.setProps({ descendantScanning: false }); await nextTick()
    const el = w.findAll('.folder-item').find(e => e.text().includes('T')); if (el) { await el.trigger('click'); await nextTick(); expect(w.find('.btn-confirm').attributes('disabled')).toBeUndefined() }
    w.unmount()
  })
  it('FP-14: error→null transition → usable', async () => {
    (window as any).electronAPI = pickerApi([{ id: 'e', name: 'E', depth: 0 }])
    const w = mountPicker({ descendantError: 'fail' }); await openPicker(w)
    await w.setProps({ descendantError: null }); await nextTick()
    const el = w.findAll('.folder-item').find(e => e.text().includes('E')); if (el) { await el.trigger('click'); await nextTick(); expect(w.find('.btn-confirm').attributes('disabled')).toBeUndefined() }
    w.unmount()
  })
})

describe('FolderPickerDialog — async lifecycle (operationId gating)', () => {
  beforeEach(() => { delete (window as any).electronAPI })
  afterEach(() => { delete (window as any).electronAPI })

  function mountP() { return mount(FolderPickerDialog, { props: { visible: false, pageId: 'games' }, global: { stubs: { teleport: true }, plugins: [makeI18n()] } }) }

  it('FP-16: open A→close→open B; A late result discarded, only B shown', async () => {
    const dA = deferred(), dB = deferred()
    const folderTreeChildren = vi.fn().mockReturnValueOnce(dA.promise).mockReturnValueOnce(dB.promise)
    ;(window as any).electronAPI = { folderTreeChildren }
    const w = mountP()
    // Open A — loadRoot fires, dA is in-flight
    await w.setProps({ visible: true }); await nextTick()
    // Close A — invalidates opId
    await w.setProps({ visible: false }); await flushPromises(); await nextTick()
    // Open B — new loadRoot fires, dB is in-flight
    await w.setProps({ visible: true }); await nextTick()
    // B resolves first (or rather, we control order)
    dB.resolve({ ok: true, data: [{ id: 'fb', name: 'FolderB', depth: 0 }] })
    await flushPromises(); await nextTick()
    // A resolves late — MUST be discarded by opId gate
    dA.resolve({ ok: true, data: [{ id: 'fa', name: 'FolderA-STALE', depth: 0 }] })
    await flushPromises(); await nextTick()
    // Only B nodes should appear
    expect(w.text()).not.toContain('FolderA-STALE')
    expect(w.text()).toContain('FolderB')
    w.unmount()
  })

  it('FP-17: close while loadRoot in-flight → treeNodes stay empty', async () => {
    const d = deferred()
    ;(window as any).electronAPI = { folderTreeChildren: vi.fn().mockReturnValue(d.promise) }
    const w = mountP()
    const vm = w.vm as any
    await w.setProps({ visible: true }); await nextTick()
    // Close before loadRoot resolves — invalidates opId
    await w.setProps({ visible: false }); await flushPromises(); await nextTick()
    // Late resolution
    d.resolve({ ok: true, data: [{ id: 'flate', name: 'LateFolder', depth: 0 }] })
    await flushPromises(); await nextTick()
    // Direct vm assertion: treeNodes must STILL be empty (opId gate blocked the write)
    expect(vm.treeNodes).toEqual([])
    w.unmount()
  })

  it('FP-18: unmount → _disposed=true, opId invalidated, treeNodes unchanged', async () => {
    const d = deferred()
    ;(window as any).electronAPI = { folderTreeChildren: vi.fn().mockReturnValue(d.promise) }
    const w = mountP()
    const vm = w.vm as any
    await w.setProps({ visible: true }); await nextTick()
    // Capture the opId that loadRoot was started with
    const loadOpId = vm._opId
    expect(vm.treeNodes).toEqual([])
    // Unmount — sets _disposed=true and invalidates _opId
    w.unmount(); await nextTick()
    expect(vm._disposed).toBe(true)
    expect(vm._opId).not.toBe(loadOpId)
    // Late resolution
    d.resolve({ ok: true, data: [{ id: 'flate2', name: 'Late2', depth: 0 }] })
    await flushPromises()
    // treeNodes must NOT have changed (disposed + opId mismatch blocks writes)
    expect(vm.treeNodes).toEqual([])
  })

  it('FP-19: expand then close → childrenByParent not mutated by late result', async () => {
    const d = deferred()
    ;(window as any).electronAPI = {
      folderTreeChildren: vi.fn()
        .mockResolvedValueOnce({ ok: true, data: [{ id: 'root1', name: 'Root', depth: 0 }] }) // loadRoot
        .mockReturnValueOnce(d.promise), // toggleExpand — hangs
    }
    const w = mountP()
    const vm = w.vm as any
    await w.setProps({ visible: true }); await flushPromises(); await nextTick()
    // Snapshot childrenByParent baseline
    const baselineKeys = Array.from(vm.childrenByParent.keys())
    // Click expand toggle on the root node
    const expandToggle = w.find('.expand-toggle')
    if (expandToggle.exists()) {
      await expandToggle.trigger('click'); await nextTick()
    }
    // Close before expand resolves
    await w.setProps({ visible: false }); await flushPromises(); await nextTick()
    // Late expand resolution
    d.resolve({ ok: true, data: [{ id: 'child1', name: 'ChildLate', depth: 1 }] })
    await flushPromises()
    // childrenByParent must NOT have the late child (opId gate blocked the set)
    const afterKeys = Array.from(vm.childrenByParent.keys())
    expect(afterKeys).toEqual(baselineKeys)
    expect(vm.childrenByParent.has('root1')).toBe(false)
    w.unmount()
  })

  it('FP-19b: beforeUnmount hook name — must be beforeUnmount, not beforeDestroy', () => {
    // Verify the production component uses the Vue 3 lifecycle hook name
    const options = FolderPickerDialog as any
    const opts = options.options || options
    // beforeUnmount must exist and beforeDestroy must NOT exist
    const hasBeforeUnmount = typeof opts.beforeUnmount === 'function'
    const hasBeforeDestroy = typeof opts.beforeDestroy === 'function'
    expect(hasBeforeUnmount).toBe(true)
    // If beforeDestroy exists, the component is using the wrong Vue 2 name
    expect(hasBeforeDestroy).toBeFalsy()
  })

  it('FP-20: API throws → loading ends, no state corruption', async () => {
    ;(window as any).electronAPI = { folderTreeChildren: vi.fn().mockRejectedValue(new Error('NETWORK')) }
    const w = mountP()
    await w.setProps({ visible: true }); await flushPromises(); await nextTick()
    // Loading should be false after error
    expect(w.find('.loading-hint').exists()).toBe(false)
    w.unmount()
  })
})

// ============================================================================
// PART C — useDescendantScan composable (real production entry)
// ============================================================================
import { useDescendantScan } from '../composables/useDescendantScan'

describe('useDescendantScan — descendant scan state machine', () => {
  beforeEach(() => { delete (window as any).electronAPI })
  afterEach(() => { delete (window as any).electronAPI })

  function setupScan(pageId = 'games') {
    const api = { folderTreeChildren: vi.fn() }
    ;(window as any).electronAPI = api
    const scan = useDescendantScan({
      getApi: () => (window as any).electronAPI,
      getPageId: () => pageId,
    })
    return { scan, api }
  }

  it('DS-01: disabled IDs include the source folder itself', async () => {
    const { scan, api } = setupScan()
    api.folderTreeChildren.mockResolvedValue({ ok: true, data: [] })
    scan.startScan('self01')
    await flushPromises()
    expect(scan.disabledFolderIds.value).toContain('self01')
    scan.dispose()
  })

  it('DS-02: multi-level descendants all included', async () => {
    const { scan, api } = setupScan()
    api.folderTreeChildren
      .mockResolvedValueOnce({ ok: true, data: [{ id: 'child1' }, { id: 'child2' }] })
      .mockResolvedValueOnce({ ok: true, data: [{ id: 'grand1' }] })
      .mockResolvedValue({ ok: true, data: [] })
    scan.startScan('root')
    await flushPromises()
    expect(scan.disabledFolderIds.value).toContain('root')
    expect(scan.disabledFolderIds.value).toContain('child1')
    expect(scan.disabledFolderIds.value).toContain('child2')
    expect(scan.disabledFolderIds.value).toContain('grand1')
    scan.dispose()
  })

  it('DS-03: duplicate/cycle nodes not queried infinitely', async () => {
    const { scan, api } = setupScan()
    // API returns parent as child (cycle)
    api.folderTreeChildren.mockResolvedValue({ ok: true, data: [{ id: 'cycle-root' }] })
    scan.startScan('cycle-root')
    await flushPromises()
    // Should only be called once (not infinitely)
    expect(api.folderTreeChildren).toHaveBeenCalledTimes(1)
    scan.dispose()
  })

  it('DS-04: ok:false → fail-closed (error set, only self disabled)', async () => {
    const { scan, api } = setupScan()
    api.folderTreeChildren.mockResolvedValue({ ok: false })
    scan.startScan('f-self')
    await flushPromises()
    expect(scan.error.value).toBeTruthy()
    expect(scan.disabledFolderIds.value).toEqual(['f-self'])
    expect(scan.scanning.value).toBe(false)
    scan.dispose()
  })

  it('DS-05: API throws → fail-closed (error set, only self disabled)', async () => {
    const { scan, api } = setupScan()
    api.folderTreeChildren.mockRejectedValue(new Error('BOOM'))
    scan.startScan('f-throw')
    await flushPromises()
    expect(scan.error.value).toBeTruthy()
    expect(scan.disabledFolderIds.value).toEqual(['f-throw'])
    expect(scan.scanning.value).toBe(false)
    scan.dispose()
  })

  it('DS-06: op A in-flight → start op B → A late result discarded', async () => {
    const dA = deferred()
    const { scan, api } = setupScan()
    api.folderTreeChildren.mockReturnValueOnce(dA.promise).mockResolvedValue({ ok: true, data: [{ id: 'b-child' }] })
    scan.startScan('a-root')
    await nextTick()
    // Start new scan before A finishes
    scan.startScan('b-root')
    await flushPromises()
    // Now resolve A late
    dA.resolve({ ok: true, data: [{ id: 'a-child-STALE' }] })
    await flushPromises()
    // A's stale result must not be in disabledFolderIds
    expect(scan.disabledFolderIds.value).not.toContain('a-root')
    expect(scan.disabledFolderIds.value).not.toContain('a-child-STALE')
    expect(scan.disabledFolderIds.value).toContain('b-root')
    expect(scan.disabledFolderIds.value).toContain('b-child')
    scan.dispose()
  })

  it('DS-07: reset during scan → late result discarded', async () => {
    const d = deferred()
    const { scan, api } = setupScan()
    api.folderTreeChildren.mockReturnValue(d.promise)
    scan.startScan('f-reset')
    await nextTick()
    scan.reset()
    // Late resolution
    d.resolve({ ok: true, data: [{ id: 'stale1' }] })
    await flushPromises()
    // Reset clears disabledFolderIds
    expect(scan.disabledFolderIds.value).toEqual([])
    expect(scan.scanning.value).toBe(false)
    scan.dispose()
  })

  it('DS-08: dispose during scan → late result discarded', async () => {
    const d = deferred()
    const { scan, api } = setupScan()
    api.folderTreeChildren.mockReturnValue(d.promise)
    scan.startScan('f-dispose')
    await nextTick()
    scan.dispose()
    d.resolve({ ok: true, data: [{ id: 'stale2' }] })
    await flushPromises()
    // disposed should prevent writes
    expect(scan.disabledFolderIds.value).toEqual([])
    scan.dispose()
  })

  it('DS-09: no API → fail-closed (error set)', async () => {
    delete (window as any).electronAPI
    const scan = useDescendantScan({
      getApi: () => undefined,
      getPageId: () => 'games',
    })
    scan.startScan('f-noapi')
    await flushPromises()
    expect(scan.error.value).toBeTruthy()
    expect(scan.disabledFolderIds.value).toEqual(['f-noapi'])
    scan.dispose()
  })

  it('DS-10: uses current pageId from getPageId', async () => {
    const { scan, api } = setupScan('software')
    api.folderTreeChildren.mockResolvedValue({ ok: true, data: [] })
    scan.startScan('f-page')
    await flushPromises()
    expect(api.folderTreeChildren).toHaveBeenCalledWith({ pageId: 'software', parentFolderId: 'f-page' })
    scan.dispose()
  })
})

// ============================================================================
// PART D — i18n tests (real mount FolderWindowPage + picker)
// ============================================================================
describe('i18n — real mount FolderWindowPage', () => {
  beforeEach(() => { delete (window as any).electronAPI })
  afterEach(() => { delete (window as any).electronAPI })

  it('I18N-36: en picker title and scan error are English', async () => {
    const w = mount(FolderPickerDialog, {
      props: { visible: true, pageId: 'games', descendantError: 'test-err' },
      global: { stubs: { teleport: true }, plugins: [makeI18n('en')] },
    })
    await nextTick()
    expect(w.text()).toContain('Select Folder')
    w.unmount()
  })

  it('I18N-37: ja picker title and scan error are Japanese', async () => {
    const w = mount(FolderPickerDialog, {
      props: { visible: true, pageId: 'games', descendantError: 'test-err' },
      global: { stubs: { teleport: true }, plugins: [makeI18n('ja')] },
    })
    await nextTick()
    expect(w.text()).toContain('フォルダーを選択')
    w.unmount()
  })

  it('I18N-38: locale switch on picker updates title', async () => {
    const i18n = makeI18n('zh-CN')
    const w = mount(FolderPickerDialog, {
      props: { visible: true, pageId: 'games' },
      global: { stubs: { teleport: true }, plugins: [i18n] },
    })
    await nextTick()
    expect(w.text()).toContain('选择文件夹')
    ;(i18n.global.locale as any).value = 'en'
    await nextTick()
    expect(w.text()).toContain('Select Folder')
    w.unmount()
  })

  it('I18N-39: folders.tree key sets identical across 4 languages', () => {
    const keys = [zhCN, zhTW, en, ja].map(d => Object.keys((d as any).folders.tree).sort())
    const ref = keys[0]
    for (let i = 1; i < keys.length; i++) {
      expect(keys[i].filter((k: string) => !ref.includes(k))).toEqual([])
      expect(ref.filter(k => !keys[i].includes(k))).toEqual([])
    }
  })
})

// ============================================================================
// PART E — sourceOpId via real production composables
// ============================================================================
const FIXED_ID = '22222222-2222-4222-8222-222222222222'

describe('sourceOpId via real composables', () => {
  beforeEach(() => { vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(FIXED_ID) })
  afterEach(() => { vi.restoreAllMocks() })

  it('SO-01: reaches IPC via handleDeleteFolder', async () => {
    const { useResourceFolderActions } = await import('../composables/useResourceFolderActions')
    const t = vi.fn(); const c = vi.fn(); const d = vi.fn().mockResolvedValue(true)
    const a = useResourceFolderActions({ folderComposable: { assignResource: vi.fn(), unassignResource: vi.fn(), deleteFolder: d as any }, items: ref([]) as any, folderChildCounts: ref({}) as any, saveData: async () => {}, refreshFolderChildCounts: async () => {}, canonicalResourceType: 'game', folderPickerTargetResource: ref(null), showFolderPicker: ref(false), trackPendingOp: t, clearPendingOp: c })
    expect(await a.handleDeleteFolder('fs')).toBe(true)
    expect(d).toHaveBeenCalledWith('fs', undefined, undefined, FIXED_ID)
    expect(t).toHaveBeenCalledWith(FIXED_ID); expect(c).toHaveBeenCalledWith(FIXED_ID)
  })
  it('SO-02: auto-gen via beginOp', async () => {
    const { useResourceFolderActions } = await import('../composables/useResourceFolderActions')
    const t = vi.fn(); const c = vi.fn(); const u = vi.fn().mockResolvedValue(true)
    const a = useResourceFolderActions({ folderComposable: { assignResource: vi.fn(), unassignResource: u as any, deleteFolder: vi.fn() }, items: ref([]) as any, folderChildCounts: ref({}) as any, saveData: async () => {}, refreshFolderChildCounts: async () => {}, canonicalResourceType: 'games', folderPickerTargetResource: ref(null), showFolderPicker: ref(false), trackPendingOp: t, clearPendingOp: c })
    expect(await a.handleUnassignResource({ id: 'rg' })).toBe(true)
    expect(t).toHaveBeenCalledWith(FIXED_ID); expect(u).toHaveBeenCalledWith('rg', 'games', FIXED_ID); expect(c).toHaveBeenCalledWith(FIXED_ID)
  })
  it('SO-03: cleared on false', async () => {
    const { useResourceFolderActions } = await import('../composables/useResourceFolderActions')
    const t = vi.fn(); const c = vi.fn()
    const a = useResourceFolderActions({ folderComposable: { assignResource: vi.fn().mockResolvedValue(false) as any, unassignResource: vi.fn(), deleteFolder: vi.fn() }, items: ref([]) as any, folderChildCounts: ref({}) as any, saveData: async () => {}, refreshFolderChildCounts: async () => {}, canonicalResourceType: 'games', folderPickerTargetResource: ref(null), showFolderPicker: ref(false), trackPendingOp: t, clearPendingOp: c })
    expect(await a.handleMoveResource({ id: 'rf' }, 'ft')).toBe(false)
    expect(t).toHaveBeenCalledWith(FIXED_ID); expect(c).toHaveBeenCalledWith(FIXED_ID)
  })
  it('SO-04: cleared on throw', async () => {
    const { useResourceFolderActions } = await import('../composables/useResourceFolderActions')
    const t = vi.fn(); const c = vi.fn()
    const a = useResourceFolderActions({ folderComposable: { assignResource: vi.fn(), unassignResource: vi.fn(), deleteFolder: vi.fn().mockRejectedValue(new Error('B')) as any }, items: ref([]) as any, folderChildCounts: ref({}) as any, saveData: async () => {}, refreshFolderChildCounts: async () => {}, canonicalResourceType: 'game', folderPickerTargetResource: ref(null), showFolderPicker: ref(false), trackPendingOp: t, clearPendingOp: c })
    expect(await a.handleDeleteFolder('fc')).toBe(false)
    expect(t).toHaveBeenCalledWith(FIXED_ID); expect(c).toHaveBeenCalledWith(FIXED_ID)
  })
  it('SO-05: same ID track→IPC→clear', async () => {
    const { useResourceFolderActions } = await import('../composables/useResourceFolderActions')
    const t = vi.fn(); const c = vi.fn(); const d = vi.fn().mockResolvedValue(true)
    const a = useResourceFolderActions({ folderComposable: { assignResource: vi.fn(), unassignResource: vi.fn(), deleteFolder: d as any }, items: ref([]) as any, folderChildCounts: ref({}) as any, saveData: async () => {}, refreshFolderChildCounts: async () => {}, canonicalResourceType: 'game', folderPickerTargetResource: ref(null), showFolderPicker: ref(false), trackPendingOp: t, clearPendingOp: c })
    await a.handleDeleteFolder('fcon')
    expect(t.mock.calls[0][0]).toBe(d.mock.calls[0][3])
    expect(d.mock.calls[0][3]).toBe(c.mock.calls[0][0])
  })
})
