/**
 * 第 21 阶段 Round 2B 修复 — GenericResourceView 文件夹右键菜单图标规范化
 *
 * 捕获 handleFolderContextMenu 传给 BaseView 的 menuItems，
 * 断言图标字段是规范键（icon:edit / icon:trash），不是 Emoji。
 * 不依赖 FunContextMenu 在渲染末端补救错误配置。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createPinia, setActivePinia } from 'pinia'
import i18n from '../locales'
// Component loading belongs to suite collection, outside the interaction timeout.
// Runtime stubs still preserve the real folder-menu handler and its payload.
import GenericResourceView from '../components/GenericResourceView.vue'

vi.mock('../configs/pages/PageConfigLoader', () => {
  const gamesConfig = {
    id: 'games', name: '游戏', icon: 'icon:game', type: 'Game', description: '',
    isDefault: true, isHidden: false, order: 1,
    sortOptions: [], filterConfig: [],
    emptyStateConfig: { icon: '', title: '空', description: '', buttonText: '', buttonAction: '' },
    toolbarConfig: { items: [], addButtonText: '添加游戏' },
    dialogConfig: { addTitle: '添加游戏', editTitle: '编辑游戏', addButtonText: '添加', editButtonText: '保存' },
  }
  return {
    pageConfigLoader: {
      getPageConfig: vi.fn((id: string) => (id === 'games' ? gamesConfig : undefined)),
      getToolbarConfig: vi.fn(() => ({ items: [], addButtonText: '添加游戏' })),
    },
    default: {
      getPageConfig: vi.fn((id: string) => (id === 'games' ? gamesConfig : undefined)),
      getToolbarConfig: vi.fn(() => ({ items: [], addButtonText: '添加游戏' })),
    },
    getPageConfigById: vi.fn(),
  }
})

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))

let capturedMenuItems: Array<{ key: string; icon: string; label: string }> = []

const BaseViewCaptureStub = {
  name: 'BaseView',
  template: '<div class="base-view-stub"><slot /></div>',
  methods: {
    showContextMenuHandler(_event: unknown, payload: { contextMenuItems?: Array<{ key: string; icon: string; label: string }> }) {
      capturedMenuItems = payload?.contextMenuItems || []
    },
  },
}

const GRV_STUBS = {
  BaseView: BaseViewCaptureStub,
  FunGrid: { template: '<div class="fun-grid-stub"><slot /></div>' },
  MediaCard: { template: '<div class="media-card-stub" />' },
  ExpandableResourceFolderCard: { template: '<div class="erfc-stub" />' },
  FolderChildrenGrid: { template: '<div class="fcg-stub" />' },
  DetailPanel: { template: '<div />' },
  'fun-pagination': { template: '<div />' },
  'fun-empty-state': { template: '<div />' },
  'fun-context-menu': { template: '<div />' },
  GameToolbar: { template: '<div />' },
  ResourcesEditDialog: { template: '<div />' },
  ResourceFolderEditDialog: { template: '<div />' },
  FolderPickerDialog: { template: '<div />' },
  FolderDeleteConfirmDialog: { template: '<div />' },
  BookmarkImportDialog: { template: '<div />' },
  BatchAddTagDialog: { template: '<div />' },
  BatchDeleteTagDialog: { template: '<div />' },
  BatchDeleteConfirmDialog: { template: '<div />' },
  PathUpdateDialog: { template: '<div />' },
  ScraperUpdateDialog: { template: '<div />' },
  MediaGroupDetailPanel: { template: '<div />' },
  GroupCreateDialog: { template: '<div />' },
  GroupMergeConfirmDialog: { template: '<div />' },
  AlbumPagesGrid: { template: '<div />' },
  ComicViewer: { template: '<div />' },
  PdfReader: { template: '<div />' },
  TextReader: { template: '<div />' },
  EbookReader: { template: '<div />' },
  ContentView: { template: '<div />' },
  FolderVideosGrid: { template: '<div />' },
  'fun-button': { template: '<button class="fun-btn-stub" @click="$emit(\'click\')"><slot/></button>' },
}

async function mountGrv() {
  ;(window as any).electronAPI = {
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, size: 0 })),
    categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
  }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/games', name: 'games', component: { template: '<div />' } },
    ],
  })
  await router.push({ name: 'games' })
  await router.isReady()
  const pinia = createPinia()
  setActivePinia(pinia)
  const w = mount(GenericResourceView, {
    props: { resourceType: 'Game' },
    global: { plugins: [pinia, router, i18n as any], stubs: GRV_STUBS },
  })
  await flushPromises()
  return w
}

beforeEach(() => {
  capturedMenuItems = []
  document.body.innerHTML = ''
})

afterEach(() => {
  delete (window as any).electronAPI
  vi.restoreAllMocks()
})

describe('Round 2B 修复 — GRV 文件夹右键菜单图标', () => {
  it('handleFolderContextMenu 传给 BaseView 的 menuItems 图标为规范键，不含 Emoji', async () => {
    const w = await mountGrv()
    const vm = w.vm as any
    expect(typeof vm.handleFolderContextMenu).toBe('function')

    const folder = { id: 'fid-1', name: '测试文件夹' }
    vm.handleFolderContextMenu(new Event('contextmenu'), folder)
    await flushPromises()

    expect(Array.isArray(capturedMenuItems)).toBe(true)
    const icons = capturedMenuItems.map((m) => m.icon)
    expect(icons).toContain('icon:edit')
    expect(icons).toContain('icon:trash')
    for (const m of capturedMenuItems) {
      expect(typeof m.icon).toBe('string')
      // 图标字段必须是规范键，不允许 Emoji
      const emo = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B00}-\u{2BFF}\u{25A0}-\u{25FF}\u{2190}-\u{21FF}]/u
      expect(emo.test(m.icon), `menuItem ${m.key} 图标含 Emoji: ${m.icon}`).toBe(false)
      expect(m.icon.startsWith('icon:') || m.icon.includes('-'), `menuItem ${m.key} 图标不是规范键: ${m.icon}`).toBe(true)
    }
    // key / label 语义保留
    const edit = capturedMenuItems.find((m) => m.key === 'editFolder')
    const del = capturedMenuItems.find((m) => m.key === 'deleteFolder')
    expect(edit?.label).toBe('编辑文件夹')
    expect(del?.label).toBe('删除文件夹')
    w.unmount()
  })
})
