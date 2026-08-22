/**
 * Round 4C 修复 — GenericResourceView 真实 openWithDefault handler 守卫完整性
 *
 * 问题：openWithDefault 只向 playVideoExternal 传递 name/filePath，丢失原资源的
 * canonical resourcePath、storageBinding、id，导致：
 *   - 移动硬盘资源无法按稳定卷身份执行正确硬盘守卫；
 *   - 守卫 resourceKey 退化为 `video:unknown`，不同视频可能共享同一协调操作。
 *
 * 本测试：
 *   - 挂载真实 GenericResourceView，执行 setup 内注册的真实 `openWithDefault` handler；
 *   - mock `executeGuardedResourceAction`，断言其收到的守卫资源完整保留
 *     canonicalPath / storageBinding / id / name（两种字段模型：ResourceField.value 与普通值）；
 *   - 断言 callback 只能把临时 RESOLVED 路径传给 openExternal；
 *   - 断言原资源 resourcePath / storageBinding 在调用后不变（不写回 resolvedPath）；
 *   - 全程只访问 mock electronAPI / 内存路由，不访问真实 SaveData。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import { setActivePinia, createPinia } from 'pinia'
import { ResourceField } from '../configs/resources/base/ResourceField.ts'

const { mockExecuteGuarded, openExternal, mockNotify } = vi.hoisted(() => ({
  mockExecuteGuarded: vi.fn(),
  openExternal: vi.fn(),
  mockNotify: {
    init: vi.fn(),
    toast: vi.fn(),
    native: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}))

vi.mock('../services/executeGuardedResourceAction', () => ({
  executeGuardedResourceAction: mockExecuteGuarded,
}))
vi.mock('../utils/NotificationService', () => ({ default: mockNotify }))

const RESOLVED = 'R:\\temporary\\resolved\\vid.mp4'
const CANONICAL_RF = 'D:\\media\\canonical-rf.mp4'
const CANONICAL_PLAIN = 'E:\\media\\canonical-plain.mp4'

const STUBS: Record<string, any> = {
  BaseView: { template: '<div class="base-view-stub"><slot /></div>' },
  FunGrid: { template: '<div class="fun-grid-stub"><slot /></div>' },
  MediaCard: { template: '<div class="media-card-stub" />' },
  ExpandableResourceFolderCard: { template: '<div class="erfc-stub" />' },
  FolderTreeChildren: { template: '<div />' },
  DetailPanel: { template: '<div />', props: ['visible', 'item', 'type'], emits: ['close', 'action'] },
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
  CategoryPickerDialog: { template: '<div />' },
  PathUpdateDialog: { template: '<div />' },
  ScraperUpdateDialog: { template: '<div />' },
  AlbumPagesGrid: { template: '<div />' },
  ComicViewer: { template: '<div />', props: ['visible', 'album', 'pages', 'initialPageIndex'] },
  PdfReader: { template: '<div />' },
  TextReader: { template: '<div />' },
  EbookReader: { template: '<div />' },
  ContentView: { template: '<div />' },
  FolderVideosGrid: { template: '<div />' },
  RecommendationSection: { template: '<div />' },
  MediaGroupCard: { template: '<div />' },
  MediaGroupDetailPanel: { template: '<div />' },
  GroupCreateDialog: { template: '<div />' },
  GroupMergeConfirmDialog: { template: '<div />' },
  GroupSplitDialog: { template: '<div />' },
}

async function mountGenericResourceView() {
  vi.resetModules()
  const i18n = (await import('../locales')).default
  const { setLanguage } = await import('../locales')
  setLanguage('zh-CN')
  const { readFileSync, existsSync, readdirSync } = await import('node:fs')
  const { resolve } = await import('node:path')
  const makeReadJsonFile = () =>
    async (filePath: string): Promise<{ success: boolean; data?: unknown; error?: string }> => {
      const exact = resolve(process.cwd(), filePath)
      if (existsSync(exact)) return { success: true, data: JSON.parse(readFileSync(exact, 'utf8')) }
      const parts = filePath.split(/[\\/]/)
      const base = parts[parts.length - 1]
      const dir = parts.slice(0, -1).join('/')
      const absDir = resolve(process.cwd(), dir)
      if (existsSync(absDir)) {
        const hit = readdirSync(absDir).find((f) => f.toLowerCase() === base.toLowerCase())
        if (hit) return { success: true, data: JSON.parse(readFileSync(resolve(absDir, hit), 'utf8')) }
      }
      return { success: false, error: `nf:${filePath}` }
    }
  const gapi: any = {
    readJsonFile: makeReadJsonFile(),
    writeJsonFile: vi.fn(async () => ({ success: true })),
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, size: 0 })),
    activityAdd: vi.fn(async () => ({ ok: true })),
    resolveResourcePath: vi.fn(async (_b: any, originalPath: string) => ({
      success: true, status: 'AVAILABLE', resolvedPath: originalPath, binding: null,
    })),
    openFolder: vi.fn(async () => ({ success: true })),
    openFileFolder: vi.fn(async () => ({ success: true })),
    openExternal,
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
  }
  ;(window as any).electronAPI = gapi
  setActivePinia(createPinia())
  const { default: GenericResourceView } = await import('../components/GenericResourceView.vue')
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', name: 'home', component: { template: '<div />' } }],
  })
  await router.push({ name: 'home' })
  await router.isReady()
  const w = mount(GenericResourceView, {
    props: {
      pageConfig: { id: 'videos', name: '电影', icon: 'icon:video', description: '电影' },
      resourceType: 'Video',
    },
    global: { plugins: [router, i18n as any], stubs: STUBS },
  })
  await flushPromises()
  return w
}

/**
 * 通过 GenericResourceView 真实右键菜单分发链执行 openWithDefault handler：
 *   w.vm.handleContextMenuClick (wrapper) → resourcePage.handleContextMenuClick
 *   → useResourceContextMenu.handlers['openWithDefault'](selectedItem)
 */
async function invokeOpenWithDefault(w: any, resource: any) {
  const vm = w.vm as any
  expect(typeof vm.handleContextMenuClick).toBe('function')
  await vm.handleContextMenuClick({ item: { key: 'openWithDefault' }, selectedItem: resource })
  await flushPromises()
}

/** 断言守卫收到的资源完整保留 canonical/storageBinding/id/name */
function assertGuardResourcePreserved(
  guardResource: any,
  opts: { canonicalPath: string; id: string; name: string; storageBinding: unknown },
) {
  expect(guardResource.resourceType?.value ?? guardResource.resourceType).toBe('video')
  expect(guardResource.resourcePath?.value ?? guardResource.resourcePath).toBe(opts.canonicalPath)
  expect(guardResource.storageBinding?.value ?? guardResource.storageBinding).toEqual(opts.storageBinding)
  expect(guardResource.id?.value ?? guardResource.id).toBe(opts.id)
  expect(guardResource.name?.value ?? guardResource.name).toBe(opts.name)
}

beforeEach(() => {
  vi.clearAllMocks()
  openExternal.mockResolvedValue({ success: true })
  // 守卫 mock：捕获资源与 callback，并直接以临时 RESOLVED 路径调用 callback
  mockExecuteGuarded.mockImplementation(
    (_resource: unknown, _type: unknown, action: (rp: string) => Promise<void>) => action(RESOLVED),
  )
})

afterEach(() => {
  delete (window as any).electronAPI
  vi.restoreAllMocks()
})

describe('GenericResourceView openWithDefault 真实 handler 守卫完整性', () => {
  it('ResourceField.value 模型：完整传入 canonicalPath/storageBinding/id/name，callback 只传 RESOLVED，原资源不变', async () => {
    const w = await mountGenericResourceView()

    const rf = (v: any) => new ResourceField<any>({ defaultValue: v, saveable: true })
    const storageBinding = { stableId: 'disk-A', volumeName: 'USB1', path: 'D:' }
    const resource = {
      id: rf('vid-rf-1'),
      name: rf('Test Video RF'),
      resourcePath: rf(CANONICAL_RF),
      storageBinding: rf(storageBinding),
    }
    const beforePath = resource.resourcePath.value
    const beforeBinding = resource.storageBinding.value

    await invokeOpenWithDefault(w, resource)

    expect(mockExecuteGuarded).toHaveBeenCalledTimes(1)
    const guardCall = (mockExecuteGuarded as any).mock.calls[0]
    expect(guardCall[1]).toBe('video')
    assertGuardResourcePreserved(guardCall[0], {
      canonicalPath: CANONICAL_RF,
      id: 'vid-rf-1',
      name: 'Test Video RF',
      storageBinding,
    })

    // callback 只能把临时 RESOLVED 路径传给 openExternal（不得传 canonical）
    expect(openExternal).toHaveBeenCalledTimes(1)
    expect(openExternal).toHaveBeenCalledWith(RESOLVED)
    expect(openExternal).not.toHaveBeenCalledWith(CANONICAL_RF)

    // 原资源 resourcePath / storageBinding 不变（不写回 resolvedPath）
    expect(resource.resourcePath.value).toBe(beforePath)
    expect(resource.resourcePath.value).toBe(CANONICAL_RF)
    expect(resource.storageBinding.value).toEqual(beforeBinding)
    expect(resource.storageBinding.value).toEqual(storageBinding)
    w.unmount()
  })

  it('普通值模型：完整传入 canonicalPath/storageBinding/id/name，callback 只传 RESOLVED，原资源不变', async () => {
    const w = await mountGenericResourceView()

    const storageBinding = { stableId: 'disk-B', volumeName: 'USB2', path: 'E:' }
    const resource = {
      id: 'vid-plain-2',
      name: 'Plain Video',
      resourcePath: CANONICAL_PLAIN,
      storageBinding,
    }
    const beforePath = resource.resourcePath
    const beforeBinding = resource.storageBinding

    await invokeOpenWithDefault(w, resource)

    expect(mockExecuteGuarded).toHaveBeenCalledTimes(1)
    const guardCall = (mockExecuteGuarded as any).mock.calls[0]
    expect(guardCall[1]).toBe('video')
    assertGuardResourcePreserved(guardCall[0], {
      canonicalPath: CANONICAL_PLAIN,
      id: 'vid-plain-2',
      name: 'Plain Video',
      storageBinding,
    })

    expect(openExternal).toHaveBeenCalledTimes(1)
    expect(openExternal).toHaveBeenCalledWith(RESOLVED)
    expect(openExternal).not.toHaveBeenCalledWith(CANONICAL_PLAIN)

    expect(resource.resourcePath).toBe(beforePath)
    expect(resource.resourcePath).toBe(CANONICAL_PLAIN)
    expect(resource.storageBinding).toEqual(beforeBinding)
    expect(resource.storageBinding).toEqual(storageBinding)
    w.unmount()
  })

  it('守卫只被调用一次（不绕过、不重复调用）；原资源字段绝不包含已解析路径', async () => {
    const w = await mountGenericResourceView()

    const rf = (v: any) => new ResourceField<any>({ defaultValue: v, saveable: true })
    const resource = {
      id: rf('vid-rf-3'),
      name: rf('No Writeback'),
      resourcePath: rf(CANONICAL_RF),
      storageBinding: rf({ stableId: 'disk-C', path: 'D:' }),
    }

    await invokeOpenWithDefault(w, resource)

    expect(mockExecuteGuarded).toHaveBeenCalledTimes(1)
    // 守卫资源内部任何字段都不得出现 RESOLVED（resolvedPath 只在 callback 参数中）
    const guardResource = JSON.stringify((mockExecuteGuarded as any).mock.calls[0][0])
    expect(guardResource).not.toContain(RESOLVED)
    // 原资源也绝不被写入 resolvedPath
    const resourceJson = JSON.stringify(resource)
    expect(resourceJson).not.toContain(RESOLVED)
    expect(resource.resourcePath.value).toBe(CANONICAL_RF)
    w.unmount()
  })
})
