import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { setLanguage } from '../locales'
import type { CategoryRecord } from '../types/category'

const { openSmartImportMock } = vi.hoisted(() => ({ openSmartImportMock: vi.fn() }))

vi.mock('../composables/useBatchImportCoordinator', () => ({
  useBatchImportCoordinator: () => ({ openSmartImport: openSmartImportMock }),
}))

import CategoryResourceView from '../pages/CategoryResourceView.vue'

const CATEGORY_ID = 'custom-1234567890-deadbeef'

const categoryRecord: CategoryRecord = {
  id: CATEGORY_ID,
  kind: 'custom',
  displayName: '测试合集',
  icon: 'folder',
  color: '',
  description: '',
  allowedResourceTypes: [],
  parentId: null,
  sortOrder: 1,
  isHidden: false,
  version: 1,
  createdAt: 't',
  updatedAt: 't',
}

const mediaCardStub = {
  template: '<button class="media-card-stub" @click="$emit(\'click\')">资源卡片</button>',
  props: ['item', 'type', 'isElectronEnvironment', 'tagsClickable', 'scale'],
  emits: ['click', 'contextmenu', 'tag-click'],
}

const detailPanelStub = {
  template: '<div class="detail-panel-stub" :data-type="type">{{ item?.resourceId }}</div>',
  props: ['visible', 'embedded', 'item', 'type'],
}

function makeApi() {
  const api = {
    categoryGet: vi.fn(async () => ({ ok: true, data: { category: categoryRecord, ancestors: [] } })),
    categoryMembersHydrate: vi.fn(async () => ({ ok: true, data: {
      items: [{
        resourceType: 'games',
        resourceId: 'game-1',
        addedAt: '2026-01-01T00:00:00.000Z',
        jsonData: { id: 'game-1', resourceType: 'game', name: '测试游戏' },
      }],
      total: 1,
      nextCursor: null,
      skippedOrphans: 0,
      limit: 200,
    } })),
    onCategoriesChanged: vi.fn(() => () => {}),
    getPathForFile: vi.fn((file: File) => `C:\\Media\\${file.name}`),
  }
  ;(window as any).electronAPI = api
  return api
}

async function mountView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/category-center', name: 'category-center', component: { template: '<div />' } },
      { path: '/category/:categoryId', name: 'category-detail', component: CategoryResourceView, props: true },
    ],
  })
  await router.push({ name: 'category-detail', params: { categoryId: CATEGORY_ID } })
  await router.isReady()
  const wrapper = mount(CategoryResourceView, {
    props: { categoryId: CATEGORY_ID },
    global: {
      plugins: [router],
      stubs: { MediaCard: mediaCardStub, DetailPanel: detailPanelStub },
    },
    attachTo: document.body,
  })
  await flushPromises()
  return { wrapper, router }
}

beforeAll(() => setLanguage('zh-CN'))

afterEach(() => {
  delete (window as any).electronAPI
  openSmartImportMock.mockReset()
  document.body.innerHTML = ''
})

describe('category import and preview UI', () => {
  it('previews a resource beside the list and navigates only from the explicit source action', async () => {
    makeApi()
    const { wrapper, router } = await mountView()
    await wrapper.find('.media-card-stub').trigger('click')
    await flushPromises()

    expect(wrapper.find('.category-resource-preview').exists()).toBe(true)
    expect(wrapper.find('.detail-panel-stub').attributes('data-type')).toBe('game')
    expect(router.currentRoute.value.name).toBe('category-detail')

    await wrapper.find('.category-resource-preview__actions .category-btn').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('games')
    expect(router.currentRoute.value.query.resourceId).toBe('game-1')
    wrapper.unmount()
  })

  it('routes header file import and native file drops to Auto-Classify with category context', async () => {
    const api = makeApi()
    const { wrapper } = await mountView()
    await wrapper.find('.category-btn-primary').trigger('click')
    expect(openSmartImportMock).toHaveBeenCalledWith(expect.objectContaining({
      source: 'files',
      categoryId: CATEGORY_ID,
      allowedResourceTypes: [],
      onImported: expect.any(Function),
    }))

    openSmartImportMock.mockClear()
    const file = new File(['content'], 'one.mp4', { type: 'video/mp4' })
    const event = {
      dataTransfer: { files: [file] },
      preventDefault: vi.fn(),
    } as unknown as DragEvent
    ;(wrapper.vm as any).handleCategoryDrop(event)

    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(api.getPathForFile).toHaveBeenCalledWith(file)
    expect(openSmartImportMock).toHaveBeenCalledWith(expect.objectContaining({
      source: 'drop',
      paths: ['C:\\Media\\one.mp4'],
      categoryId: CATEGORY_ID,
      allowedResourceTypes: [],
      onImported: expect.any(Function),
    }))
    wrapper.unmount()
  })
})
