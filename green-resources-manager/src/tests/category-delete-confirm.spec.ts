/**
 * Phase 14 — T-V3: CategoryDeleteConfirmDialog（二次确认；只解除关系，绝不删资源/文件）
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { setLanguage } from '../locales'
import CategoryDeleteConfirmDialog from '../components/category/CategoryDeleteConfirmDialog.vue'
import type { CategoryRecord } from '../types/category'

function customCategory(): CategoryRecord {
  return {
    id: 'custom-1234567890-deadbeef',
    kind: 'custom',
    displayName: '待删合集',
    icon: '',
    color: '',
    description: '',
    allowedResourceTypes: [],
    parentId: null,
    sortOrder: 11,
    isHidden: false,
    version: 2,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

/** 全量 API spy：断言删除流程只触碰 categoryDelete */
function fullApiSpy() {
  const api: Record<string, ReturnType<typeof vi.fn>> = {
    categoryDelete: vi.fn(async () => ({ ok: true, data: { removedMembers: 7, removedPending: 0 } })),
    // 任何资源/文件删除面：绝不允许被调用
    deleteResourceFromTable: vi.fn(),
    sqliteDeleteResource: vi.fn(),
    deleteFile: vi.fn(),
    trashItem: vi.fn(),
    folderDelete: vi.fn(),
    categoryMembersRemove: vi.fn(),
    categoryMembersApply: vi.fn(),
    sqliteSavePageResources: vi.fn(),
  }
  ;(window as any).electronAPI = api
  return api
}

function mountDialog(memberCount = 7) {
  return mount(CategoryDeleteConfirmDialog, {
    props: { visible: true, category: customCategory(), memberCount },
    attachTo: document.body,
  })
}

beforeAll(() => {
  // 文案断言基于 zh-CN（happy-dom 下 navigator.language 可能为 en）
  setLanguage('zh-CN')
})

afterEach(() => {
  delete (window as any).electronAPI
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('CategoryDeleteConfirmDialog (T-V3)', () => {
  it('正文包含分类名与成员数；未勾选知情确认时确认按钮禁用', async () => {
    fullApiSpy()
    const w = mountDialog()
    expect(w.text()).toContain('待删合集')
    expect(w.text()).toContain('7')
    expect(w.text()).toContain('不会删除任何资源记录')
    const confirmBtn = w.find('.category-btn-danger')
    expect(confirmBtn.attributes('disabled')).toBeDefined()
    // 点击也不触发
    await confirmBtn.trigger('click')
    expect(((window as any).electronAPI.categoryDelete)).not.toHaveBeenCalled()
    w.unmount()
  })

  it('memberCount=null：显示未知文案/占位，绝不显示虚假 0（ACCEPT-110 P1-2）', async () => {
    fullApiSpy()
    const w = mountDialog(null)
    expect(w.text()).toContain('待删合集')
    // 未知成员数：显示独立未知文案，不得声称“将解除 0 条关系”
    expect(w.text()).toContain('暂不可用')
    expect(w.text()).not.toContain('将解除 0 条')
    expect(w.text()).not.toContain('0 条')
    // 确认按钮仍要求知情勾选
    expect(w.find('.category-btn-danger').attributes('disabled')).toBeDefined()
    w.unmount()
  })

  it('memberCount=0：正确显示真实 0（与 unknown 区分）', async () => {
    fullApiSpy()
    const w = mountDialog(0)
    expect(w.text()).toContain('待删合集')
    expect(w.text()).toContain('0 条')
    expect(w.text()).not.toContain('暂不可用')
    w.unmount()
  })

  it('memberCount>0：正确显示真实数量（与 unknown/0 区分）', async () => {
    fullApiSpy()
    const w = mountDialog(9)
    expect(w.text()).toContain('待删合集')
    expect(w.text()).toContain('9')
    expect(w.text()).not.toContain('暂不可用')
    expect(w.text()).toContain('将解除 9 条分类关系')
    w.unmount()
  })

  it('勾选后确认 → 恰调一次 categoryDelete（携带 id+version）；emit confirmed 携带 removedMembers', async () => {
    const api = fullApiSpy()
    const w = mountDialog()
    await w.find('input[type="checkbox"]').setValue(true)
    await w.find('.category-btn-danger').trigger('click')
    await flushPromises()
    expect(api.categoryDelete).toHaveBeenCalledTimes(1)
    expect(api.categoryDelete).toHaveBeenCalledWith({
      categoryId: 'custom-1234567890-deadbeef',
      expectedVersion: 2,
    })
    expect(w.emitted('confirmed')![0][0]).toEqual({ removedMembers: 7, removedPending: 0 })
    expect(w.emitted('close')).toBeTruthy()
    w.unmount()
  })

  it('全 API spy：除 categoryDelete 外零调用（绝不触碰资源/文件删除通道）', async () => {
    const api = fullApiSpy()
    const w = mountDialog()
    await w.find('input[type="checkbox"]').setValue(true)
    await w.find('.category-btn-danger').trigger('click')
    await flushPromises()
    for (const [name, fn] of Object.entries(api)) {
      if (name === 'categoryDelete') continue
      expect(fn, `不应被调用: ${name}`).not.toHaveBeenCalled()
    }
    w.unmount()
  })

  it('VERSION_CONFLICT → 关闭确认框（由父级刷新后重新发起）', async () => {
    const api = fullApiSpy()
    api.categoryDelete.mockResolvedValueOnce({ ok: false, code: 'VERSION_CONFLICT' })
    const w = mountDialog()
    await w.find('input[type="checkbox"]').setValue(true)
    await w.find('.category-btn-danger').trigger('click')
    await flushPromises()
    expect(w.emitted('confirmed')).toBeUndefined()
    expect(w.emitted('conflict')).toHaveLength(1) // 修复轮：通知父级整表刷新 + 冲突 toast
    expect(w.emitted('close')).toBeTruthy()
    w.unmount()
  })

  it('其他失败码 → 显示脱敏文案，不关闭、不 confirmed', async () => {
    const api = fullApiSpy()
    api.categoryDelete.mockResolvedValueOnce({ ok: false, code: 'DATABASE_BUSY' })
    const w = mountDialog()
    await w.find('input[type="checkbox"]').setValue(true)
    await w.find('.category-btn-danger').trigger('click')
    await flushPromises()
    expect(w.emitted('close')).toBeUndefined()
    expect(w.text()).toContain('数据库忙')
    w.unmount()
  })

  it('ESC 关闭；role/aria-modal 存在', async () => {
    fullApiSpy()
    const w = mountDialog()
    const dialog = w.find('[role="dialog"]')
    expect(dialog.attributes('aria-modal')).toBe('true')
    await w.find('.category-dialog-overlay').trigger('keydown', { key: 'Escape' })
    expect(w.emitted('close')).toBeTruthy()
    w.unmount()
  })
})

describe('CategoryDeleteConfirmDialog 初始 visible=true 与重开（修复轮） (T-V3)', () => {
  it('首次以 visible=true 挂载：焦点进入知情勾选框（immediate 初始化）', async () => {
    fullApiSpy()
    const w = mountDialog()
    await flushPromises()
    await new Promise((r) => setTimeout(r, 0))
    expect(document.activeElement).toBe(w.find('input[type="checkbox"]').element)
    w.unmount()
  })

  it('关闭后重新打开：acknowledged/serverError 重置（确认按钮回到禁用态）', async () => {
    const api = fullApiSpy()
    api.categoryDelete.mockResolvedValueOnce({ ok: false, code: 'DATABASE_BUSY' })
    const w = mountDialog()
    await w.find('input[type="checkbox"]').setValue(true)
    await w.find('.category-btn-danger').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('数据库忙')
    await w.setProps({ visible: false })
    await w.setProps({ visible: true })
    await flushPromises()
    expect((w.find('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(false)
    expect(w.text()).not.toContain('数据库忙')
    expect(w.find('.category-btn-danger').attributes('disabled')).toBeDefined()
    w.unmount()
  })
})
