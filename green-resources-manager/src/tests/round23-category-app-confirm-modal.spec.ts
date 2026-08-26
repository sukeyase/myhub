/**
 * Round 23C 批 5｜两处 window.confirm 替换后的真实应用内确认链路
 *
 * 与其他分类测试不同，本文件【不】mock ConfirmService：
 * 真实 ConfirmService 单例 + 真实 FunConfirmDialog（GlobalDialogHost 挂载契约的等价组装）
 * 驱动 CategoryEditDialog（放弃脏编辑）与 CategoryCenterView（恢复默认）两条链路，验证：
 *  - Escape → 取消（对话框保持打开 / reset 零调用）；
 *  - 初始焦点落在「确定」按钮（defaultCancel=false 契约 → 原生 Enter 即确认）；
 *    happy-dom 不合成按钮的 Enter 点击，故确认动作以「点击焦点元素」驱动，
 *    与浏览器原生 Enter 激活语义一致；
 *  - 确认后才执行原动作；取消零写 IPC。
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import FunConfirmDialog from '../fun-ui/feedback/ConfirmDialog/FunConfirmDialog.vue'
import { setLanguage } from '../locales'
import confirmService from '../utils/ConfirmService'
import CategoryEditDialog from '../components/category/CategoryEditDialog.vue'
import type { CategoryRecord } from '../types/category'

let confirmHost: VueWrapper | null = null

function mountConfirmHost(): void {
  confirmHost = mount(FunConfirmDialog, { attachTo: document.body })
  // 与 GlobalDialogHost 完全相同的注入契约（宿主把组件实例注入服务单例）
  confirmService.init(confirmHost.vm)
}

function funConfirmOverlay(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.fun-confirm-overlay')
}

/** 触发当前焦点元素的原生激活语义（Enter 对聚焦按钮 = click）。 */
function activateFocusedButton(): void {
  const el = document.activeElement as HTMLElement | null
  if (!el) throw new Error('无焦点元素')
  el.click()
}

beforeAll(() => {
  setLanguage('zh-CN')
})

/** 类型化注入/清理 mock electronAPI（零类型逃逸）。 */
function setElectronApi(api: unknown): void {
  ;(window as { electronAPI?: unknown }).electronAPI = api
}
function clearElectronApi(): void {
  ;(window as { electronAPI?: unknown }).electronAPI = undefined
}

afterEach(() => {
  if (confirmHost) { confirmHost.unmount(); confirmHost = null }
  clearElectronApi()
  document.body.innerHTML = ''
})

describe('批5｜CategoryEditDialog 放弃脏编辑：真实应用内确认链', () => {
  it('Escape 取消 → 确认框关闭且编辑对话框保持打开；确定 → 关闭编辑对话框', async () => {
    mountConfirmHost()
    const w = mount(CategoryEditDialog, {
      props: { visible: true, mode: 'create', category: null },
      attachTo: document.body,
    })
    await w.find('input[type="text"]').setValue('脏输入')
    await w.find('.category-dialog-overlay').trigger('keydown', { key: 'Escape' })
    await flushPromises()

    // 应用内模态出现（非 window.confirm）；初始焦点在「确定」按钮（Enter 即确认的契约）
    const overlay = funConfirmOverlay()
    expect(overlay).not.toBeNull()
    const focusedClass = (document.activeElement as HTMLElement).className
    expect(String(focusedClass)).toContain('fun-confirm__button--confirm')

    // Escape → 取消：模态关闭、编辑对话框保持打开、输入保留
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(funConfirmOverlay()).toBeNull()
    expect(w.emitted('close')).toBeUndefined()
    expect((w.find('input[type="text"]').element as HTMLInputElement).value).toBe('脏输入')

    // 再次触发并确认 → 编辑对话框才真正请求关闭
    await w.find('.category-dialog-overlay').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(funConfirmOverlay()).not.toBeNull()
    activateFocusedButton() // 焦点在确定按钮上，原生 Enter 即此激活
    await flushPromises()
    expect(funConfirmOverlay()).toBeNull()
    expect(w.emitted('close')).toHaveLength(1)
    w.unmount()
  })

  it('取消路径零写 IPC：categoryCreate 不被调用', async () => {
    mountConfirmHost()
    const categoryCreate = vi.fn(async () => ({ ok: true, data: null }))
    setElectronApi({ categoryCreate })
    const w = mount(CategoryEditDialog, {
      props: { visible: true, mode: 'create', category: null },
      attachTo: document.body,
    })
    await w.find('input[type="text"]').setValue('未保存')
    await w.find('.category-dialog-overlay').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) // Escape 取消
    await flushPromises()
    expect(categoryCreate).not.toHaveBeenCalled()
    w.unmount()
  })
})

describe('批5｜CategoryCenterView 恢复默认：真实应用内确认链', () => {
  function systemCat(): CategoryRecord {
    return {
      id: 'games', kind: 'system', displayName: '游戏', icon: '', color: '', description: '',
      allowedResourceTypes: ['games'], sortOrder: 1, isHidden: false, version: 1,
      parentId: null, createdAt: 't', updatedAt: 't',
    }
  }

  async function mountCenterView(apiObj: Record<string, unknown>) {
    setElectronApi(apiObj)
    const { createRouter, createMemoryHistory } = await import('vue-router')
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'home', component: { template: '<div />' } },
        { path: '/games', name: 'games', component: { template: '<div />' } },
        { path: '/category-center', name: 'category-center', component: { template: '<div />' } },
        { path: '/category/:categoryId', name: 'category-detail', component: { template: '<div />' } },
      ],
    })
    await router.push({ name: 'category-center' })
    await router.isReady()
    const { default: CategoryCenterView } = await import('../pages/CategoryCenterView.vue')
    const w = mount(CategoryCenterView, { global: { plugins: [router] }, attachTo: document.body })
    await flushPromises()
    return w
  }

  function makeApi() {
    return {
      categoryList: async () => ({ ok: true, data: { categories: [systemCat()] } }),
      categoryResourceCounts: async () => ({ ok: true, data: { counts: { games: 3 } } }),
      categoryResetSystem: vi.fn(async () => ({ ok: true, data: { category: systemCat() } })),
      onCategoriesChanged: () => () => undefined,
    }
  }

  it('菜单恢复默认 → 应用内确认出现；Escape 取消零调用；确定后恰一次 resetSystem', async () => {
    mountConfirmHost()
    const api = makeApi()
    const w = await mountCenterView(api)

    const card = w.findAll('.category-card').find((c) => c.text().includes('游戏'))!
    await card.find('[data-testid="category-more-trigger"]').trigger('click')
    await flushPromises()
    const menu = document.querySelector('[data-testid="category-more-menu"]')!
    ;(menu.querySelector('[data-action-id="reset"]') as HTMLElement).click()
    await flushPromises()

    // 应用内确认出现（非 window.confirm）
    expect(funConfirmOverlay()).not.toBeNull()

    // Escape 取消 → 模态关闭、零写 IPC、菜单已收起
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(funConfirmOverlay()).toBeNull()
    expect(api.categoryResetSystem).not.toHaveBeenCalled()

    // 再次触发 → 点击「确定」（初始焦点的按钮）→ 恰一次既有封装调用
    await card.find('[data-testid="category-more-trigger"]').trigger('click')
    await flushPromises()
    const menu2 = document.querySelector('[data-testid="category-more-menu"]')!
    ;(menu2.querySelector('[data-action-id="reset"]') as HTMLElement).click()
    await flushPromises()
    expect(funConfirmOverlay()).not.toBeNull()
    activateFocusedButton()
    await flushPromises()
    expect(funConfirmOverlay()).toBeNull()
    expect(api.categoryResetSystem).toHaveBeenCalledTimes(1)
    expect(api.categoryResetSystem).toHaveBeenCalledWith({ categoryId: 'games', expectedVersion: 1 })
    w.unmount()
  })
})
