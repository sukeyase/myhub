/**
 * Round 4C 修复 — GenericResourceView 真实 openWithDefault handler 守卫完整性
 *
 * 问题：openWithDefault 只向 playVideoExternal 传递 name/filePath，丢失原资源的
 * canonical resourcePath、storageBinding、id，导致：
 *   - 移动硬盘资源无法按稳定卷身份执行正确硬盘守卫；
 *   - 守卫 resourceKey 退化为 `video:unknown`，不同视频可能共享同一协调操作。
 *
 * 本测试：
 *   - 挂载真实 GenericResourceView，将当前注册的 Video 实例置于当前视频页；
 *   - 执行 setup 内注册的真实 `openWithDefault` handler，并在 guard 边界提供受控 RESOLVED 路径；
 *   - 断言 guard 收到的资源仍保留 canonicalPath / storageBinding / id / name；
 *   - 断言系统模式 openResourceWith IPC 只收到临时 RESOLVED 路径；
 *   - 断言原资源 resourcePath / storageBinding 在调用后不变（不写回 resolvedPath）；
 *   - 全程只访问 mock electronAPI / 内存路由，不访问真实 SaveData。
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import { setActivePinia, getActivePinia, createPinia } from 'pinia'
import type { App } from 'vue'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

const { mockExecuteGuarded, openResourceWith, mockNotify } = vi.hoisted(() => ({
  mockExecuteGuarded: vi.fn(),
  openResourceWith: vi.fn(),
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
const CANONICAL_SECOND = 'E:\\media\\canonical-video-2.mp4'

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

function makeElectronApi() {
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
    resolveResourcePath: vi.fn(async (binding: any, _originalPath: string) => ({
      success: true, status: 'AVAILABLE', resolvedPath: RESOLVED, binding,
    })),
    openFolder: vi.fn(async () => ({ success: true })),
    openFileFolder: vi.fn(async () => ({ success: true })),
    openResourceWith,
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    onMediaGroupsChanged: vi.fn(() => () => undefined),
    recommendQuery: vi.fn(async () => ({ ok: true, data: { hits: [], total: 0, disabled: false, warnings: [] } })),
  }
  return gapi
}

interface OwnedFixture {
  wrapper: VueWrapper | null
  app: App | null
  restoreLocale: (() => void) | null
  assertOpen(): void
  close(): Promise<void>
}

class FixtureCleanupError extends Error {
  constructor(readonly failures: unknown[]) {
    super(`GenericResourceView fixture cleanup failed: ${failures.map(String).join('; ')}`)
    this.name = 'FixtureCleanupError'
  }
}

const ownedFixtures = new Set<OwnedFixture>()
const wrapperOwners = new WeakMap<VueWrapper, OwnedFixture>()

function ownFixture(): OwnedFixture {
  const apiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const language = localStorage.getItem('app-language')
  const documentLanguage = document.documentElement.getAttribute('lang')
  const pinia = getActivePinia()
  let closed = false
  const fixture: OwnedFixture = {
    wrapper: null,
    app: null,
    restoreLocale: null,
    assertOpen() {
      if (closed) throw new Error('GenericResourceView fixture closed before asynchronous work completed')
    },
    async close() {
      if (closed) return
      closed = true
      const failures: unknown[] = []
      const attempt = async (action: () => unknown) => {
        try { await action() } catch (error) { failures.push(error) }
      }
      await attempt(() => fixture.wrapper ? fixture.wrapper.unmount() : fixture.app?.unmount())
      await attempt(() => flushPromises())
      await attempt(() => fixture.restoreLocale?.())
      await attempt(() => {
        if (language === null) localStorage.removeItem('app-language')
        else localStorage.setItem('app-language', language)
        if (documentLanguage === null) document.documentElement.removeAttribute('lang')
        else document.documentElement.setAttribute('lang', documentLanguage)
      })
      await attempt(() => setActivePinia(pinia))
      await attempt(() => {
        if (apiDescriptor) Object.defineProperty(window, 'electronAPI', apiDescriptor)
        else Reflect.deleteProperty(window, 'electronAPI')
      })
      ownedFixtures.delete(fixture)
      if (failures.length) throw new FixtureCleanupError(failures)
    },
  }
  ownedFixtures.add(fixture)
  return fixture
}

beforeAll(async () => {
  // Compile the cold dependency graph outside the interaction deadline; no mount.
  const fixture = ownFixture()
  try {
    Object.assign(window, { electronAPI: makeElectronApi() })
    const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
    fixture.assertOpen()
    await PageConfigLoader.getInstance().ready()
    fixture.assertOpen()
    await import('../components/MyhubResourceView.vue')
  } finally {
    try { await fixture.close() } finally { vi.resetModules() }
  }
})

async function mountGenericResourceView() {
  // Own cleanup before the first await, including a timed-out pending import.
  const fixture = ownFixture()
  vi.resetModules()
  const { default: i18n, setLanguage } = await import('../locales')
  fixture.assertOpen()
  const originalLocale = i18n.global.locale.value
  fixture.restoreLocale = () => setLanguage(originalLocale)
  setLanguage('zh-CN')
  Object.assign(window, { electronAPI: makeElectronApi() })
  setActivePinia(createPinia())
  const { default: GenericResourceView } = await import('../components/MyhubResourceView.vue')
  fixture.assertOpen()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', name: 'home', component: { template: '<div />' } }],
  })
  await router.push({ name: 'home' })
  fixture.assertOpen()
  await router.isReady()
  fixture.assertOpen()
  const w = mount(GenericResourceView, {
    props: {
      pageConfig: { id: 'videos', name: '电影', icon: 'icon:video', description: '电影' },
      resourceType: 'Video',
    },
    global: {
      plugins: [router, i18n as any, { install(app: App) { fixture.app = app } }],
      stubs: STUBS,
    },
  })
  fixture.wrapper = w
  wrapperOwners.set(w, fixture)
  await flushPromises()
  fixture.assertOpen()
  return w
}

async function installCurrentVideo(
  wrapper: VueWrapper,
  fields: { id: string; name: string; canonicalPath: string; storageBinding: unknown },
) {
  const vm = wrapper.vm as any
  const VideoClass = vm.ResourceClass as new () => any
  if (typeof VideoClass !== 'function') throw new Error('The mounted videos page has no registered Video class')
  const video = new VideoClass()
  video.id.value = fields.id
  video.name.value = fields.name
  video.resourceType.value = 'video'
  video.resourcePath.value = fields.canonicalPath
  video.storageBinding.value = fields.storageBinding
  video.openWith.value = null
  vm.items.splice(0, vm.items.length, video)
  await wrapper.vm.$nextTick()
  const currentVideo = vm.items.find((candidate: any) =>
    String(candidate.id?.value ?? candidate.id) === fields.id,
  )
  if (!currentVideo) throw new Error('The synthetic Video was not installed in the current page')
  return currentVideo
}

/**
 * 通过 GenericResourceView 真实右键菜单分发链执行 openWithDefault handler：
 *   w.vm.handleContextMenuClick (wrapper) → resourcePage.handleContextMenuClick
 *   → useResourceContextMenu.handlers['openWithDefault'](selectedItem)
 */
async function invokeOpenWithDefault(w: VueWrapper, resource: any) {
  const fixture = wrapperOwners.get(w)
  if (!fixture) throw new Error('GenericResourceView handler requires an owned fixture')
  fixture.assertOpen()
  const vm = w.vm as any
  expect(typeof vm.handleContextMenuClick).toBe('function')
  await vm.handleContextMenuClick({ item: { key: 'openWithDefault' }, selectedItem: resource })
  fixture.assertOpen()
  await flushPromises()
  fixture.assertOpen()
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
  openResourceWith.mockResolvedValue({ success: true, disposition: 'external', mode: 'system' })
  // 守卫 mock：捕获资源与 callback，并直接以临时 RESOLVED 路径调用 callback
  mockExecuteGuarded.mockImplementation(
    (_resource: unknown, _type: unknown, action: (rp: string) => Promise<void>) => action(RESOLVED),
  )
})

afterEach(async () => {
  const failures: unknown[] = []
  for (const fixture of [...ownedFixtures]) {
    try { await fixture.close() } catch (error) { failures.push(error) }
  }
  vi.restoreAllMocks()
  if (failures.length) throw new FixtureCleanupError(failures)
})

describe('GenericResourceView openWithDefault 真实 handler 守卫完整性', () => {
  it('ResourceField.value 模型：完整传入 canonicalPath/storageBinding/id/name，callback 只传 RESOLVED，原资源不变', async () => {
    const w = await mountGenericResourceView()
    const storageBinding = { stableId: 'disk-A', volumeName: 'USB1', path: 'D:' }
    const resource = await installCurrentVideo(w, {
      id: 'vid-rf-1',
      name: 'Test Video RF',
      canonicalPath: CANONICAL_RF,
      storageBinding,
    })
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

    // 只有系统模式 IPC 能看到临时 RESOLVED 路径；canonical source 保留给 guard。
    expect(openResourceWith).toHaveBeenCalledExactlyOnceWith({
      kind: 'video',
      target: RESOLVED,
      resourceChoice: null,
      temporaryChoice: { mode: 'system' },
    })
    expect(openResourceWith).not.toHaveBeenCalledWith(expect.objectContaining({ target: CANONICAL_RF }))

    // 原资源 resourcePath / storageBinding 不变（不写回 resolvedPath）
    expect(resource.resourcePath.value).toBe(beforePath)
    expect(resource.resourcePath.value).toBe(CANONICAL_RF)
    expect(resource.storageBinding.value).toEqual(beforeBinding)
    expect(resource.storageBinding.value).toEqual(storageBinding)
  })

  it('第二个当前 Video 仍把原路径和 StorageBinding 交给 guard', async () => {
    const w = await mountGenericResourceView()

    const storageBinding = { stableId: 'disk-B', volumeName: 'USB2', path: 'E:' }
    const resource = await installCurrentVideo(w, {
      id: 'vid-video-2',
      name: 'Second Video',
      canonicalPath: CANONICAL_SECOND,
      storageBinding,
    })
    const beforePath = resource.resourcePath.value
    const beforeBinding = resource.storageBinding.value

    await invokeOpenWithDefault(w, resource)

    expect(mockExecuteGuarded).toHaveBeenCalledTimes(1)
    const guardCall = (mockExecuteGuarded as any).mock.calls[0]
    expect(guardCall[1]).toBe('video')
    assertGuardResourcePreserved(guardCall[0], {
      canonicalPath: CANONICAL_SECOND,
      id: 'vid-video-2',
      name: 'Second Video',
      storageBinding,
    })

    expect(openResourceWith).toHaveBeenCalledExactlyOnceWith({
      kind: 'video',
      target: RESOLVED,
      resourceChoice: null,
      temporaryChoice: { mode: 'system' },
    })

    expect(resource.resourcePath.value).toBe(beforePath)
    expect(resource.resourcePath.value).toBe(CANONICAL_SECOND)
    expect(resource.storageBinding.value).toEqual(beforeBinding)
    expect(resource.storageBinding.value).toEqual(storageBinding)
  })

  it('守卫只被调用一次（不绕过、不重复调用）；原资源字段绝不包含已解析路径', async () => {
    const w = await mountGenericResourceView()

    const storageBinding = { stableId: 'disk-C', path: 'D:' }
    const resource = await installCurrentVideo(w, {
      id: 'vid-rf-3',
      name: 'No Writeback',
      canonicalPath: CANONICAL_RF,
      storageBinding,
    })

    await invokeOpenWithDefault(w, resource)

    expect(mockExecuteGuarded).toHaveBeenCalledTimes(1)
    expect(openResourceWith).toHaveBeenCalledExactlyOnceWith({
      kind: 'video',
      target: RESOLVED,
      resourceChoice: null,
      temporaryChoice: { mode: 'system' },
    })
    // 守卫资源内部任何字段都不得出现 RESOLVED（resolvedPath 只在 callback 参数中）
    const guardResource = JSON.stringify((mockExecuteGuarded as any).mock.calls[0][0])
    expect(guardResource).not.toContain(RESOLVED)
    // 原资源也绝不被写入 resolvedPath
    const resourceJson = JSON.stringify(resource)
    expect(resourceJson).not.toContain(RESOLVED)
    expect(resource.resourcePath.value).toBe(CANONICAL_RF)
    expect(resource.storageBinding.value).toEqual(storageBinding)
  })
})

describe('GenericResourceView test fixture ownership', () => {
  it('cleans up a failed body and restores the captured globals and Pinia', async () => {
    // The outer owner restores this test's sentinel environment after assertions.
    ownFixture()
    const originalApi = { sentinel: 'original API' }
    Object.defineProperty(window, 'electronAPI', {
      configurable: true, enumerable: false, writable: true, value: originalApi,
    })
    const apiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
    localStorage.setItem('app-language', 'en')
    document.documentElement.setAttribute('lang', 'en')
    const originalPinia = createPinia()
    setActivePinia(originalPinia)
    const fixture = ownFixture()
    const unmounted = vi.fn()
    let locale = 'en'
    fixture.restoreLocale = () => { locale = 'en' }
    const failure = new Error('deliberate fixture body failure')
    const body = async () => {
      try {
        fixture.wrapper = mount({ template: '<div />', unmounted })
        Object.assign(window, { electronAPI: makeElectronApi() })
        localStorage.setItem('app-language', 'zh-CN')
        document.documentElement.setAttribute('lang', 'zh-CN')
        locale = 'zh-CN'
        setActivePinia(createPinia())
        throw failure
      } finally {
        await fixture.close()
      }
    }
    await expect(body()).rejects.toBe(failure)
    expect(unmounted).toHaveBeenCalledTimes(1)
    expect(Object.getOwnPropertyDescriptor(window, 'electronAPI')).toEqual(apiDescriptor)
    expect(localStorage.getItem('app-language')).toBe('en')
    expect(document.documentElement.getAttribute('lang')).toBe('en')
    expect(getActivePinia()).toBe(originalPinia)
    expect(locale).toBe('en')
    expect(ownedFixtures.has(fixture)).toBe(false)
    await fixture.close()
    expect(unmounted).toHaveBeenCalledTimes(1)
  })

  it('blocks delayed setup and real helper dispatch after the fixture closes', async () => {
    const fixture = ownFixture()
    const handler = vi.fn(() => mockExecuteGuarded({}, 'video', () => openResourceWith({
      kind: 'video',
      target: RESOLVED,
      resourceChoice: null,
      temporaryChoice: { mode: 'system' },
    })))
    const wrapper = mount({
      template: '<div />',
      methods: { handleContextMenuClick: handler },
    })
    fixture.wrapper = wrapper
    wrapperOwners.set(wrapper, fixture)
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const lateMount = vi.fn()
    const pendingSetup = (async () => {
      await gate
      fixture.assertOpen()
      lateMount()
    })()
    const pendingDispatch = (async () => {
      await gate
      await invokeOpenWithDefault(wrapper, {})
    })()
    const setupRejection = expect(pendingSetup).rejects.toThrow('fixture closed')
    const dispatchRejection = expect(pendingDispatch).rejects.toThrow('fixture closed')
    await fixture.close()
    release()
    await Promise.all([setupRejection, dispatchRejection])
    expect(lateMount).not.toHaveBeenCalled()
    expect(handler).not.toHaveBeenCalled()
    expect(mockExecuteGuarded).not.toHaveBeenCalled()
    expect(openResourceWith).not.toHaveBeenCalled()
    expect(ownedFixtures.has(fixture)).toBe(false)
  })
})
