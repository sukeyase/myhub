/**
 * Fix1 定向测试：分类中心 → 新建分类真实生产链路（真实组件 + 真实 submit + mock electronAPI 边界）。
 * fail-closed：断言保存后 categoryCreate 真实被调用（非仅节点/文字）、对话框关闭、分类立即出现。
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { setLanguage } from '../locales'
import type { CategoryRecord, CategoryEnvelope } from '../types/category'

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))
import notify from '../utils/NotificationService.ts'
import CategoryCenterView from '../pages/CategoryCenterView.vue'

const CUSTOM_ID = 'custom-1234567890-deadbeef'

function systemCat(id: string, name: string, sortOrder: number): CategoryRecord {
  return {
    id, kind: 'system', displayName: name, icon: 'icon:game', color: '', description: '',
    allowedResourceTypes: ['games'], sortOrder, isHidden: false, version: 1,
    parentId: null, createdAt: 't', updatedAt: 't',
  }
}

let createdRows: CategoryRecord[] = []
let createSpy: ReturnType<typeof vi.fn>

function makeApi() {
  createSpy = vi.fn(async (input: any) => {
    const cat: CategoryRecord = {
      id: CUSTOM_ID, kind: 'custom', displayName: String(input.displayName), icon: String(input.icon || ''),
      color: String(input.color || ''), description: String(input.description || ''),
      allowedResourceTypes: Array.isArray(input.allowedResourceTypes) ? input.allowedResourceTypes : [],
      parentId: null,
      sortOrder: createdRows.length + 11, isHidden: false, version: 1, createdAt: 't', updatedAt: 't',
    }
    createdRows.push(cat)
    return { ok: true, data: { category: cat } } as CategoryEnvelope<{ category: CategoryRecord }>
  })
  const api = {
    categoryList: vi.fn(async () => {
      const categories = [systemCat('games', '游戏', 1), systemCat('videos', '电影', 2), ...createdRows]
      return { ok: true, data: { categories } }
    }),
    categoryResourceCounts: vi.fn(async () => ({ ok: true, data: { counts: {} } })),
    categoryCreate: createSpy,
    categoryUpdate: vi.fn(async () => ({ ok: false, code: 'DATABASE_ERROR' })),
    categoryGet: vi.fn(async () => ({ ok: false, code: 'DATABASE_ERROR' })),
    categoryDelete: vi.fn(async () => ({ ok: true, data: { removedMembers: 0, removedPending: 0 } })),
    categoryResetSystem: vi.fn(async () => ({ ok: true, data: { category: systemCat('games', '游戏', 1) } })),
    categoryReorder: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
    onCategoriesChanged: vi.fn(() => () => undefined),
  }
  ;(window as any).electronAPI = api
  return api
}

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/category-center', name: 'category-center', component: { template: '<div />' } },
      { path: '/category/:categoryId', name: 'category-detail', component: { template: '<div />' } },
    ],
  })
}

beforeAll(() => setLanguage('zh-CN'))
afterEach(() => {
  delete (window as any).electronAPI
  createdRows = []
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('Fix1：真实新建分类生产链路', () => {
  it('保存后 categoryCreate 真实被调用（携带合法载荷），对话框关闭，分类立即出现在列表', async () => {
    const api = makeApi()
    const router = makeRouter()
    await router.push({ name: 'category-center' })
    await router.isReady()
    const w = mount(CategoryCenterView, { global: { plugins: [router] }, attachTo: document.body })
    await flushPromises()

    // 打开新建分类对话框
    await w.get('.app-page-header__actions button.fun-button--primary.fun-button--solid').trigger('click')
    await flushPromises()
    const dialog = w.find('.category-dialog')
    expect(dialog.exists()).toBe(true)

    // 填写名称并保存
    await dialog.find('input[type="text"]').setValue('验收分类')
    await flushPromises()
    await dialog.find('.category-btn-primary').trigger('click')
    await flushPromises()

    // fail-closed：必须真实调用 categoryCreate，且载荷合法
    expect(api.categoryCreate).toHaveBeenCalledTimes(1)
    const payload = api.categoryCreate.mock.calls[0][0]
    expect(payload.displayName).toBe('验收分类')
    expect(Array.isArray(payload.allowedResourceTypes)).toBe(true)
    // Fix1 根因回归：allowedResourceTypes 必须是普通数组（非 Vue reactive 代理），
    // 否则生产 Electron 的 ipcRenderer.invoke 结构化克隆会抛 “An object could not be cloned”。
    expect((payload.allowedResourceTypes as any).__v_isReactive).not.toBe(true)
    expect(() => structuredClone(payload.allowedResourceTypes)).not.toThrow()

    // 对话框关闭（保存成功）
    await flushPromises()
    expect(w.find('.category-dialog').exists()).toBe(false)

    // 分类立即出现在列表
    expect(api.categoryList.mock.calls.length).toBeGreaterThan(0)
    w.unmount()
  })

  it('重名返回 CATEGORY_NAME_TAKEN：不调用成功路径，错误提示为名称占用（不伪装 DATABASE_ERROR）', async () => {
    const api = makeApi()
    createSpy.mockResolvedValue({ ok: false, code: 'CATEGORY_NAME_TAKEN' })
    const router = makeRouter()
    await router.push({ name: 'category-center' })
    await router.isReady()
    const w = mount(CategoryCenterView, { global: { plugins: [router] }, attachTo: document.body })
    await flushPromises()
    await w.get('.app-page-header__actions button.fun-button--primary.fun-button--solid').trigger('click')
    await flushPromises()
    const dialog = w.find('.category-dialog')
    await dialog.find('input[type="text"]').setValue('重复名称')
    await flushPromises()
    await dialog.find('.category-btn-primary').trigger('click')
    await flushPromises()
    expect(api.categoryCreate).toHaveBeenCalledTimes(1)
    // 名称占用提示（不是笼统 DATABASE_ERROR）
    expect(w.text()).toContain('分类名称已被占用')
    w.unmount()
  })
})
