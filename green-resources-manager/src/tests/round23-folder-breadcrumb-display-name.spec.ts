import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import type { PageConfig } from '../types/page'
import zhCN from '../locales/zh-CN/common.json'

vi.mock('../utils/PageConfigManager', () => ({
  default: {
    init: vi.fn().mockResolvedValue(undefined),
    getPage: vi.fn(),
  },
}))

vi.mock('../components/GenericResourceView.vue', () => ({
  default: {
    name: 'GenericResourceView',
    props: ['pageConfig', 'folderWindowScope', 'workspaceTabState'],
    template: '<div class="generic-resource-view-stub" />',
  },
}))

import FolderBreadcrumb from '../components/FolderBreadcrumb.vue'
import FolderWindowPage from '../pages/FolderWindowPage.vue'

function makePageConfig(id: string, name: string): PageConfig {
  return {
    id,
    name,
    icon: 'folder',
    type: id === 'games' ? 'Game' : 'Novel',
    order: 0,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

function makeApi(folderPages: Record<string, string>) {
  return {
    folderGet: vi.fn(async ({ folderId }: { folderId: string }) => ({
      ok: true,
      data: { id: folderId, pageId: folderPages[folderId], name: `Folder ${folderId}` },
    })),
    folderTreeChildren: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    folderAncestors: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  }
}

async function makeRouter(folderId: string, pageId: string): Promise<Router> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/folder/:folderId', name: 'folder-window', component: { template: '<div />' } }],
  })
  await router.push({ name: 'folder-window', params: { folderId }, query: { pageId } })
  await router.isReady()
  expect(router.currentRoute.value.params.folderId).toBe(folderId)
  expect(router.currentRoute.value.query.pageId).toBe(pageId)
  return router
}

async function mountFolderPage(folderId: string, pageId: string, api: ReturnType<typeof makeApi>) {
  ;(window as any).electronAPI = api
  const router = await makeRouter(folderId, pageId)
  const i18n = createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: { 'zh-CN': { common: zhCN } },
  })
  const wrapper = mount(FolderWindowPage, { global: { plugins: [router, i18n] } })
  return { wrapper, router }
}

beforeEach(async () => {
  vi.clearAllMocks()
  delete (window as any).electronAPI
  const pageConfigManager = await import('../utils/PageConfigManager')
  vi.mocked(pageConfigManager.default.init).mockResolvedValue(undefined)
  vi.mocked(pageConfigManager.default.getPage).mockImplementation(async id => makePageConfig(
    id,
    id === 'games' ? '游戏' : '小说',
  ))
})

afterEach(() => { delete (window as any).electronAPI })

describe('FolderWindowPage breadcrumb display name', () => {
  it('shows the loaded games name while keeping games as the page identity', async () => {
    const api = makeApi({ root: 'games' })
    let wrapper: VueWrapper | undefined

    try {
      const mounted = await mountFolderPage('root', 'games', api)
      wrapper = mounted.wrapper
      await flushPromises()

      expect(wrapper.findComponent(FolderBreadcrumb).exists()).toBe(true)
      expect(wrapper.find('nav.folder-breadcrumb .breadcrumb-root').text()).toContain('游戏')
      expect(wrapper.find('nav.folder-breadcrumb .breadcrumb-root').text()).not.toContain('games')

      const pageConfigManager = await import('../utils/PageConfigManager')
      expect(pageConfigManager.default.getPage).toHaveBeenCalledWith('games')
      expect(api.folderTreeChildren).toHaveBeenCalledWith({ pageId: 'games', parentFolderId: 'root' })
    } finally {
      wrapper?.unmount()
    }
  })

  it('shows a different category name without displaying its page id', async () => {
    const api = makeApi({ novelsroot: 'novels' })
    let wrapper: VueWrapper | undefined

    try {
      const mounted = await mountFolderPage('novelsroot', 'novels', api)
      wrapper = mounted.wrapper
      await flushPromises()

      const rootLabel = wrapper.find('nav.folder-breadcrumb .breadcrumb-root').text()
      expect(rootLabel).toContain('小说')
      expect(rootLabel).not.toContain('novels')
      expect(api.folderTreeChildren).toHaveBeenCalledWith({ pageId: 'novels', parentFolderId: 'novelsroot' })
    } finally {
      wrapper?.unmount()
    }
  })

  it('keeps the existing not-found error and renders no breadcrumb when configuration is absent', async () => {
    const pageConfigManager = await import('../utils/PageConfigManager')
    vi.mocked(pageConfigManager.default.getPage).mockResolvedValue(undefined)
    const api = makeApi({ missingconfig: 'games' })
    let wrapper: VueWrapper | undefined

    try {
      const mounted = await mountFolderPage('missingconfig', 'games', api)
      wrapper = mounted.wrapper
      await flushPromises()

      expect(wrapper.find('[role="alert"]').text()).toContain('页面配置不存在')
      expect(wrapper.findComponent(FolderBreadcrumb).exists()).toBe(false)
      expect(wrapper.text()).not.toContain('games')
    } finally {
      wrapper?.unmount()
    }
  })

  it('keeps the existing load error and renders no breadcrumb when configuration loading fails', async () => {
    const pageConfigManager = await import('../utils/PageConfigManager')
    vi.mocked(pageConfigManager.default.getPage).mockRejectedValue(new Error('config unavailable'))
    const api = makeApi({ brokenconfig: 'games' })
    let wrapper: VueWrapper | undefined

    try {
      const mounted = await mountFolderPage('brokenconfig', 'games', api)
      wrapper = mounted.wrapper
      await flushPromises()

      expect(wrapper.find('[role="alert"]').text()).toContain('页面配置加载失败')
      expect(wrapper.findComponent(FolderBreadcrumb).exists()).toBe(false)
      expect(wrapper.text()).not.toContain('games')
    } finally {
      wrapper?.unmount()
    }
  })

  it('does not let a late config result replace the current route name', async () => {
    const oldConfig = deferred<PageConfig | undefined>()
    const currentConfig = deferred<PageConfig | undefined>()
    const pageConfigManager = await import('../utils/PageConfigManager')
    vi.mocked(pageConfigManager.default.getPage).mockImplementation(id => (
      id === 'games' ? oldConfig.promise : currentConfig.promise
    ))
    const api = makeApi({ oldroot: 'games', currentroot: 'novels' })
    let wrapper: VueWrapper | undefined

    try {
      const mounted = await mountFolderPage('oldroot', 'games', api)
      wrapper = mounted.wrapper
      await flushPromises()
      expect(pageConfigManager.default.getPage).toHaveBeenCalledTimes(1)

      await mounted.router.push({ name: 'folder-window', params: { folderId: 'currentroot' }, query: { pageId: 'novels' } })
      await flushPromises()
      expect(pageConfigManager.default.getPage).toHaveBeenCalledTimes(2)

      currentConfig.resolve(makePageConfig('novels', '小说'))
      await flushPromises()
      const currentRootLabel = wrapper.find('nav.folder-breadcrumb .breadcrumb-root').text()
      expect(currentRootLabel).toContain('小说')
      expect(currentRootLabel).not.toContain('novels')

      oldConfig.resolve(makePageConfig('games', '游戏'))
      await flushPromises()
      const settledRootLabel = wrapper.find('nav.folder-breadcrumb .breadcrumb-root').text()
      expect(settledRootLabel).toContain('小说')
      expect(settledRootLabel).not.toContain('游戏')
      expect(api.folderTreeChildren).toHaveBeenCalledWith({ pageId: 'novels', parentFolderId: 'currentroot' })
    } finally {
      oldConfig.resolve(makePageConfig('games', '游戏'))
      currentConfig.resolve(makePageConfig('novels', '小说'))
      await flushPromises()
      wrapper?.unmount()
    }
  })

  it('uses the existing unnamed label for a valid config without a display name', async () => {
    const pageConfigManager = await import('../utils/PageConfigManager')
    vi.mocked(pageConfigManager.default.getPage).mockResolvedValue(makePageConfig('games', ''))
    const api = makeApi({ unnamedroot: 'games' })
    let wrapper: VueWrapper | undefined

    try {
      const mounted = await mountFolderPage('unnamedroot', 'games', api)
      wrapper = mounted.wrapper
      await flushPromises()

      const rootLabel = wrapper.find('nav.folder-breadcrumb .breadcrumb-root').text()
      expect(rootLabel).toContain('(未命名)')
      expect(rootLabel).not.toContain('games')
      expect(api.folderTreeChildren).toHaveBeenCalledWith({ pageId: 'games', parentFolderId: 'unnamedroot' })
    } finally {
      wrapper?.unmount()
    }
  })
})
