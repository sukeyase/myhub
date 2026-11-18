/**
 * Round 23C 批 5｜两处 window.confirm 替换后的真实应用内确认链路
 *
 * 与其他分类测试不同，本文件【不】mock ConfirmService：
 * 真实 ConfirmService 单例 + 真实 FunConfirmDialog（GlobalDialogHost 挂载契约的等价组装）
 * 驱动 CategoryEditDialog（放弃脏编辑）、CategoryCenterView（恢复默认）和缺省取消入口，验证：
 *  - Escape → 取消（对话框保持打开 / reset 零调用）；
 *  - 初始焦点落在「确定」按钮（defaultCancel=false 契约 → 原生 Enter 即确认）；
 *    happy-dom 不合成按钮的 Enter 点击，故确认动作以「点击焦点元素」驱动，
 *    与浏览器原生 Enter 激活语义一致；
 *  - 确认后才执行原动作；取消零写 IPC。
 *  - 缺省 confirm/show 均把焦点放在右侧取消按钮；焦点按钮激活或 Escape 都解析为 false。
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

type ConfirmCase = (
  host: VueWrapper,
  trackRequest: (request: Promise<boolean>) => Promise<boolean>,
) => Promise<void>

/** Each case restores only its Confirm host, service state, native confirm boundary, and DOM. */
async function withOwnedConfirmHost(run: ConfirmCase): Promise<void> {
  const serviceBefore = {
    confirmComponent: confirmService.confirmComponent,
    isInitialized: confirmService.isInitialized,
  }
  const hostBefore = confirmHost
  const bodyChildrenBefore = [...document.body.childNodes]
  const activeElementBefore = document.activeElement as HTMLElement | null
  let ownedHost: VueWrapper | null = null
  let ownedBodyNodes: Node[] = []
  let ownedRequest: Promise<boolean> | null = null
  const originalConfirmDescriptor = Object.getOwnPropertyDescriptor(window, 'confirm')
  const nativeConfirmMock = vi.fn((_message?: string) => false)
  let nativeConfirmInstallAttempted = false
  const trackRequest = (request: Promise<boolean>): Promise<boolean> => {
    ownedRequest = request
    return request
  }

  try {
    expect(hostBefore).toBeNull()
    expect(funConfirmOverlay()).toBeNull()
    nativeConfirmInstallAttempted = true
    Object.defineProperty(window, 'confirm', originalConfirmDescriptor
      ? {
          configurable: originalConfirmDescriptor.configurable,
          enumerable: originalConfirmDescriptor.enumerable,
          writable: Object.prototype.hasOwnProperty.call(originalConfirmDescriptor, 'writable')
            ? Boolean(originalConfirmDescriptor.writable)
            : true,
          value: nativeConfirmMock,
        }
      : { configurable: true, enumerable: true, writable: true, value: nativeConfirmMock })
    try {
      mountConfirmHost()
    } finally {
      ownedBodyNodes = [...document.body.childNodes].filter((node) => !bodyChildrenBefore.includes(node))
    }
    ownedHost = confirmHost
    if (!ownedHost) throw new Error('Confirm host 未挂载')

    await run(ownedHost, trackRequest)
    expect(nativeConfirmMock).not.toHaveBeenCalled()
  } finally {
    if (!ownedHost && confirmHost !== hostBefore) ownedHost = confirmHost
    try {
      if (ownedRequest) {
        // Real Escape handler: settle this case's request even when an assertion failed.
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
        await flushPromises()
        await ownedRequest
      }
    } finally {
      try {
        ownedHost?.unmount()
      } finally {
        ownedBodyNodes.forEach((node) => {
          if (node.parentNode === document.body) document.body.removeChild(node)
        })
        if (confirmHost === ownedHost) confirmHost = null
        confirmService.confirmComponent = serviceBefore.confirmComponent
        confirmService.isInitialized = serviceBefore.isInitialized
        if (activeElementBefore?.isConnected) activeElementBefore.focus()

        if (nativeConfirmInstallAttempted) {
          if (originalConfirmDescriptor) {
            Object.defineProperty(window, 'confirm', originalConfirmDescriptor)
          } else if (!Reflect.deleteProperty(window, 'confirm')) {
            throw new Error('本用例新增的 window.confirm own property 未能删除')
          }
        }

        const bodyChildrenAfter = [...document.body.childNodes]
        expect(bodyChildrenAfter).toHaveLength(bodyChildrenBefore.length)
        bodyChildrenBefore.forEach((node, index) => {
          expect(bodyChildrenAfter[index]).toBe(node)
        })
      }
    }
  }
}

function expectDefaultCancelFocusAndOrder(host: VueWrapper): void {
  const buttons = host.findAll('.fun-confirm__button')
  expect(buttons).toHaveLength(2)
  const confirmButton = buttons[0]
  const cancelButton = buttons[1]
  if (!confirmButton || !cancelButton) throw new Error('Confirm 按钮缺失')
  expect(confirmButton.classes()).toContain('fun-confirm__button--confirm')
  expect(cancelButton.classes()).toContain('fun-confirm__button--cancel')
  expect(document.activeElement).toBe(cancelButton.element)
}

afterEach(() => {
  if (confirmHost) { confirmHost.unmount(); confirmHost = null }
  clearElectronApi()
  document.body.innerHTML = ''
})

describe('批5｜CategoryEditDialog 放弃脏编辑：真实应用内确认链', () => {
  it('returns focus after repeated pointer/Escape cancellation, then confirms and reopens cleanly', async () => {
    mountConfirmHost()
    const categoryCreate = vi.fn()
    setElectronApi({ categoryCreate })
    const w = mount(CategoryEditDialog, {
      props: { visible: true, mode: 'create', category: null },
      attachTo: document.body,
    })
    const escapeFromFocus = async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await flushPromises()
    }
    try {
      await flushPromises()
      const input = w.find('input[type="text"]')
      await input.setValue('qa-escape')
      expect(document.activeElement).toBe(input.element)
      for (const cancelWithPointer of [true, false, true]) {
        await escapeFromFocus()
        expect(funConfirmOverlay()).not.toBeNull()
        if (cancelWithPointer) {
          const cancel = document.querySelector<HTMLButtonElement>('.fun-confirm__button--cancel')!
          cancel.focus()
          cancel.click()
          await flushPromises()
        } else {
          await escapeFromFocus()
        }
        expect(funConfirmOverlay()).toBeNull()
        expect(document.activeElement).toBe(input.element)
        expect((input.element as HTMLInputElement).value).toBe('qa-escape')
        expect(w.emitted('close')).toBeUndefined()
      }
      await escapeFromFocus()
      activateFocusedButton()
      await flushPromises()
      expect(w.emitted('close')).toHaveLength(1)
      await w.setProps({ visible: false })
      await w.setProps({ visible: true })
      await flushPromises()
      expect((w.find('input[type="text"]').element as HTMLInputElement).value).toBe('')
      expect(document.activeElement).toBe(w.find('input[type="text"]').element)
      await escapeFromFocus()
      expect(w.emitted('close')).toHaveLength(2)
      expect(funConfirmOverlay()).toBeNull()
      expect(categoryCreate).not.toHaveBeenCalled()
    } finally {
      w.unmount()
    }
  })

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

describe('ConfirmService 缺省安全取消：真实应用内确认链', () => {
  it('confirm(message) 缺省聚焦右侧取消；激活该按钮返回 false 并只触发一次取消', async () => {
    await withOwnedConfirmHost(async (host, trackRequest) => {
      const request = trackRequest(confirmService.confirm('缺省 confirm 应默认安全取消'))
      await flushPromises()

      expect(host.find('.fun-confirm-overlay').exists()).toBe(true)
      expectDefaultCancelFocusAndOrder(host)

      // 复用现有 happy-dom 激活方式：点击当前焦点按钮；不代表 GUI Enter 实测。
      activateFocusedButton()
      await flushPromises()
      expect(await request).toBe(false)
      expect(host.find('.fun-confirm-overlay').exists()).toBe(false)
      expect(host.emitted('cancel')).toHaveLength(1)
      expect(host.emitted('confirm')).toBeUndefined()
    })
  })

  it('show({ message }) 缺省聚焦右侧取消；Escape 返回 false 并只触发一次取消', async () => {
    await withOwnedConfirmHost(async (host, trackRequest) => {
      const request = trackRequest(confirmService.show({ message: '缺省 show 应默认安全取消' }))
      await flushPromises()

      expect(host.find('.fun-confirm-overlay').exists()).toBe(true)
      expectDefaultCancelFocusAndOrder(host)

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await flushPromises()
      expect(await request).toBe(false)
      expect(host.find('.fun-confirm-overlay').exists()).toBe(false)
      expect(host.emitted('cancel')).toHaveLength(1)
      expect(host.emitted('confirm')).toBeUndefined()
    })
  })
})
