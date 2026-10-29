/**
 * 第 20 阶段 Round 4 — MOBI 等禁止格式阅读入口测试（§15 #18）
 *
 * 覆盖（真实 GenericResourceView 挂载 + 真实 openNovelReaderHandler 分派）：
 * - MOBI/AZW/AZW3/DOC/DOCX/RTF 不进入 text session（不调用 createTextSession）
 * - 显示外部程序提示（openExternal 被调用）
 * - 未知扩展名不默认当 TXT（同样走外部程序）
 * - PDF/EPUB 分别进入原阅读器（PdfReader / EbookReader）
 * - TXT 进入新版 TextReader（只接收 resourceRef，不接收 resolvedPath）
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'

const _grvI18n = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })

const NOVEL_PAGE_CONFIG = {
  id: 'novels',
  name: '小说',
  icon: '',
  settingsKey: 'novels',
  defaultPageSize: 20,
  resourceTypes: ['Novel'],
  type: 'Novel',
  displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
  sortOptions: [],
  emptyStateConfig: { icon: '', title: '暂无小说', description: '', buttonText: '添加', buttonAction: '' },
  filterConfig: [],
  dialogConfig: { addTitle: '添加小说', editTitle: '编辑小说', addButtonText: '添加', editButtonText: '保存' },
  toolbarConfig: { items: [], addButtonText: '添加小说' },
}

vi.mock('../configs/pages/PageConfigLoader', () => {
  const mockSingleton = {
    getPageConfig: vi.fn((id: string) => (id === 'novels' ? NOVEL_PAGE_CONFIG : undefined)),
    getToolbarConfig: vi.fn(() => ({ items: [], addButtonText: '添加小说' })),
  }
  return { pageConfigLoader: mockSingleton, default: mockSingleton, getPageConfigById: vi.fn() }
})

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))

import GenericResourceView from '../components/GenericResourceView.vue'

const STUBS = {
  BaseView: { template: '<div class="base-view-stub"><slot /></div>', props: ['items', 'filteredItems', 'folders', 'emptyStateConfig', 'toolbarConfig', 'contextMenuItems', 'paginationConfig', 'sortBy', 'searchQuery', 'scale', 'showLayoutControl', 'isMultiSelectMode', 'hasVisibleContent'], emits: ['update:scale', 'empty-state-action', 'add-item', 'add-folder', 'button-click', 'sort-changed', 'search-query-changed', 'sort-by-changed', 'context-menu-click', 'page-change', 'toggle-multi-select'] },
  FunGrid: { template: '<div class="fun-grid-stub"><slot /></div>' },
  MediaCard: { template: '<div class="media-card-stub" />' },
  ExpandableResourceFolderCard: { template: '<div class="erfc-stub" />' },
  FolderChildrenGrid: { template: '<div class="fcg-stub" />' },
  DetailPanel: { template: '<div class="detail-panel-stub" />' },
  ResourcesEditDialog: { template: '<div />' },
  ResourceFolderEditDialog: { template: '<div />' },
  FolderPickerDialog: { template: '<div />' },
  BatchImportDialog: { template: '<div />' },
  BookmarkImportDialog: { template: '<div />' },
  BatchAddTagDialog: { template: '<div />' },
  BatchDeleteTagDialog: { template: '<div />' },
  BatchDeleteConfirmDialog: { template: '<div />' },
  PathUpdateDialog: { template: '<div />' },
  ScraperUpdateDialog: { template: '<div />' },
  ComicViewer: { template: '<div />' },
  PdfReader: { name: 'PdfReader', template: '<div class="pdf-reader-stub" />', props: ['filePath', 'initialPage'] },
  // Round 4：TextReader 只接收 resourceRef（不接收 resolvedPath）
  TextReader: { name: 'TextReader', template: '<div class="text-reader-stub" />', props: ['resourceRef', 'title'] },
  EbookReader: { name: 'EbookReader', template: '<div class="ebook-reader-stub" />', props: ['filePath'], emits: ['close', 'navigation-updated', 'rendition-ready'] },
  ContentView: { template: '<div />' },
  CategoryPickerDialog: { template: '<div />' },
  'fun-pagination': { template: '<div />' },
  'fun-empty-state': { template: '<div />' },
  'fun-context-menu': { template: '<div />' },
  GlobalAudioPlayer: { template: '<div />' },
  ChangelogEntryCard: { template: '<div />' },
  LayoutControl: { template: '<div />' },
  InsertDriveDialog: { template: '<div />' },
  FolderDeleteConfirmDialog: { template: '<div />' },
  SyncTagsDialog: { template: '<div />' },
}

function novelRow(id: string, ext: string) {
  return {
    id,
    name: `小说-${id}`,
    description: '',
    tags: [],
    resourcePath: `D:\\novels\\${id}.${ext}`,
    resourceType: 'novel',
    addedDate: '2026-01-01T00:00:00.000Z',
    isFavorite: false,
    visitedSessions: [],
  }
}

let openExternalMock: ReturnType<typeof vi.fn>

async function mountGrv(rows: Array<Record<string, unknown>>) {
  openExternalMock = vi.fn(async () => ({ success: true }))
  const createTextSessionMock = vi.fn(async () => ({ ok: true, sessionId: 's1' }))
  ;(window as any).electronAPI = {
    resolveResourcePath: vi.fn(async (_binding: unknown, originalPath?: string) => ({
      success: true,
      status: 'AVAILABLE',
      resolvedPath: originalPath,
    })),
    openExternal: openExternalMock,
    createTextSession: createTextSessionMock,
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: rows })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, size: 0 })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'a1' } })),
    categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
    categoriesForResource: vi.fn(async () => ({ ok: true, data: { categoryIds: [] } })),
  }
  const router: Router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/novels', name: 'novels', component: { template: '<div />' } },
    ],
  })
  await router.push({ name: 'novels' })
  await router.isReady()
  const pinia = createPinia()
  setActivePinia(pinia)
  const w = mount(GenericResourceView, {
    props: { resourceType: 'Novel' },
    global: { plugins: [pinia, router, _grvI18n], stubs: STUBS },
  })
  await vi.waitFor(() => {
    expect((window as any).electronAPI.sqliteGetPageData).toHaveBeenCalled()
  })
  await flushPromises()
  return { w, createTextSessionMock }
}

async function openNovel(w: any, id: string): Promise<void> {
  const item = w.vm.items.find((candidate: any) => String(candidate.id?.value ?? candidate.id) === id)
  if (!item) throw new Error(`Loaded Novel instance not found: ${id}`)
  await w.vm.handleResourceAction(item, { handlerName: 'openNovelReader' })
  await flushPromises()
}

function novelActionRow(id: string) {
  const ext = id.split('-')[1] || 'txt'
  return { ...novelRow(id, ext), resourcePath: `D:\\novels\\book.${ext}` }
}

afterEach(() => {
  vi.restoreAllMocks()
  ;(window as any).electronAPI = undefined
})

describe('MOBI/AZW/AZW3/DOC/DOCX/RTF 不进入 text session', () => {
  for (const ext of ['mobi', 'azw', 'azw3', 'doc', 'docx', 'rtf']) {
    it(`${ext} → 外部程序打开，不创建文本会话，不渲染内部阅读器`, async () => {
      const id = `n-${ext}`
      const { w, createTextSessionMock } = await mountGrv([novelActionRow(id)])
      await openNovel(w, id)
      // 外部程序打开（resolvedPath 不写回模型）
      expect(openExternalMock).toHaveBeenCalled()
      expect(openExternalMock.mock.calls[0][0]).toContain(`book.${ext}`)
      // 不调用 createTextSession
      expect(createTextSessionMock).not.toHaveBeenCalled()
      // 不渲染 PdfReader / TextReader / EbookReader
      expect(w.findComponent({ name: 'PdfReader' }).exists()).toBe(false)
      expect(w.findComponent({ name: 'TextReader' }).exists()).toBe(false)
      expect(w.findComponent({ name: 'EbookReader' }).exists()).toBe(false)
      expect(w.vm.showNovelReader).toBe(false)
    })
  }
})

describe('未知扩展名不默认当 TXT', () => {
  it('unknown 扩展名 → 外部程序打开（不进入内部阅读器）', async () => {
    const { w, createTextSessionMock } = await mountGrv([novelActionRow('n-xyz')])
    await openNovel(w, 'n-xyz')
    expect(openExternalMock).toHaveBeenCalled()
    expect(createTextSessionMock).not.toHaveBeenCalled()
    expect(w.findComponent({ name: 'TextReader' }).exists()).toBe(false)
    expect(w.vm.showNovelReader).toBe(false)
  })
})

describe('PDF/EPUB 进入原阅读器', () => {
  it('pdf → PdfReader（内部阅读器），不调用外部程序', async () => {
    const { w, createTextSessionMock } = await mountGrv([novelActionRow('n-pdf')])
    await openNovel(w, 'n-pdf')
    expect(openExternalMock).not.toHaveBeenCalled()
    expect(createTextSessionMock).not.toHaveBeenCalled()
    expect(w.vm.showNovelReader).toBe(true)
    expect(w.findComponent({ name: 'PdfReader' }).exists()).toBe(true)
    expect(w.findComponent({ name: 'TextReader' }).exists()).toBe(false)
  })

  it('epub → EbookReader V2（原 EPUB 阅读器）', async () => {
    const { w } = await mountGrv([novelActionRow('n-epub')])
    await openNovel(w, 'n-epub')
    expect(openExternalMock).not.toHaveBeenCalled()
    expect(w.vm.showEbookReaderV2).toBe(true)
    expect(w.findComponent({ name: 'EbookReader' }).exists()).toBe(true)
    expect(w.findComponent({ name: 'PdfReader' }).exists()).toBe(false)
    expect(w.findComponent({ name: 'TextReader' }).exists()).toBe(false)
  })
})

describe('TXT 进入新版 TextReader', () => {
  it('txt → TextReader 接收 resourceRef（不接收 resolvedPath/filePath）', async () => {
    const { w, createTextSessionMock } = await mountGrv([novelActionRow('n-txt')])
    await openNovel(w, 'n-txt')
    expect(openExternalMock).not.toHaveBeenCalled()
    expect(w.vm.showNovelReader).toBe(true)
    const textReader = w.findComponent({ name: 'TextReader' })
    expect(textReader.exists()).toBe(true)
    const ref = textReader.props('resourceRef')
    expect(ref).toEqual({ resourceType: 'novel', resourceId: 'n-txt' })
    // TextReader 不再接收 resolvedPath / filePath
    expect(textReader.props('filePath')).toBeUndefined()
    expect(textReader.props('initialPage')).toBeUndefined()
    // createTextSession 由 TextReader 内部调用（此处 stub 未触发），不在此路径预创建
    void createTextSessionMock
  })
})
