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
    categoryDelete: vi.fn(async () => ({ ok: true, data: { removedMembers: 7, removedPending: 0, promotedChildren: 2 } })),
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

function mountDialog(memberCount = 7, childrenCount: number | null = 0) {
  return mount(CategoryDeleteConfirmDialog, {
    props: { visible: true, category: customCategory(), memberCount, childrenCount },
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
    expect(w.text()).toContain('不删除任何资源记录')
    expect(w.text()).toContain('不删除磁盘文件')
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
    expect(w.emitted('confirmed')![0][0]).toEqual({ removedMembers: 7, removedPending: 0, promotedChildren: 2 })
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

describe('CategoryDeleteConfirmDialog 批 9｜直接子分类提升数量明示与 fail-closed (T-V3)', () => {
  it('childrenCount=null：显示未知文案，绝不显示 0 个子分类', async () => {
    fullApiSpy()
    const w = mountDialog(7, null)
    expect(w.text()).toContain('直接子分类数量暂不可用')
    expect(w.text()).not.toContain('0 个直接子分类')
    expect(w.text()).not.toContain('1 个直接子分类')
    w.unmount()
  })

  it('childrenCount=0：明确没有子分类需要提升（与未知/正数区分）', async () => {
    fullApiSpy()
    const w = mountDialog(7, 0)
    expect(w.text()).toContain('没有直接子分类需要上移')
    expect(w.text()).not.toContain('暂不可用')
    expect(w.text()).not.toContain('个直接子分类将上移')
    w.unmount()
  })

  it('childrenCount=1：显示真实提升数量（单数）', async () => {
    fullApiSpy()
    const w = mountDialog(7, 1)
    expect(w.text()).toContain('1 个直接子分类将上移一级')
    expect(w.text()).not.toContain('没有直接子分类')
    w.unmount()
  })

  it('childrenCount>1：显示真实提升数量（复数）', async () => {
    fullApiSpy()
    const w = mountDialog(7, 4)
    expect(w.text()).toContain('4 个直接子分类将上移一级')
    expect(w.text()).not.toContain('没有直接子分类')
    w.unmount()
  })

  it('memberCount 与 childrenCount 独立展示，不互相覆盖、不混淆', async () => {
    fullApiSpy()
    const w = mountDialog(9, 3)
    const text = w.text()
    // 成员关系数 9 与子分类提升数 3 同时可见且互不相同
    expect(text).toContain('将解除 9 条分类关系')
    expect(text).toContain('3 个直接子分类将上移一级')
    expect(text).not.toContain('将解除 3 条分类关系')
    expect(text).not.toContain('9 个直接子分类')
    w.unmount()
  })

  it('未勾选知情确认时确认按钮禁用；勾选后确认携带 childrenCount 无关的删除载荷', async () => {
    const api = fullApiSpy()
    const w = mountDialog(7, 2)
    const confirmBtn = w.find('.category-btn-danger')
    expect(confirmBtn.attributes('disabled')).toBeDefined()
    await confirmBtn.trigger('click')
    expect(api.categoryDelete).not.toHaveBeenCalled()
    await w.find('input[type="checkbox"]').setValue(true)
    await confirmBtn.trigger('click')
    await flushPromises()
    expect(api.categoryDelete).toHaveBeenCalledTimes(1)
    expect(api.categoryDelete).toHaveBeenCalledWith({
      categoryId: 'custom-1234567890-deadbeef',
      expectedVersion: 2,
    })
    w.unmount()
  })

  it('成功回执把真实 promotedChildren 传给父页面（confirmed 携带完整回执）', async () => {
    fullApiSpy()
    const w = mountDialog(7, 2)
    await w.find('input[type="checkbox"]').setValue(true)
    await w.find('.category-btn-danger').trigger('click')
    await flushPromises()
    expect(w.emitted('confirmed')).toHaveLength(1)
    const payload = w.emitted('confirmed')![0][0] as { removedMembers: number; removedPending: number; promotedChildren: number }
    expect(payload.removedMembers).toBe(7)
    expect(payload.promotedChildren).toBe(2)
    expect(w.emitted('close')).toHaveLength(1)
    w.unmount()
  })

  it('VERSION_CONFLICT：关闭确认框、emit conflict、不 emit confirmed、不重复提交', async () => {
    const api = fullApiSpy()
    api.categoryDelete.mockResolvedValueOnce({ ok: false, code: 'VERSION_CONFLICT' })
    const w = mountDialog(7, 2)
    await w.find('input[type="checkbox"]').setValue(true)
    await w.find('.category-btn-danger').trigger('click')
    await flushPromises()
    expect(w.emitted('confirmed')).toBeUndefined()
    expect(w.emitted('conflict')).toHaveLength(1)
    expect(w.emitted('close')).toHaveLength(1)
    // 只提交一次，不重复提交
    expect(api.categoryDelete).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it('普通失败保留对话框与错误信息，不关闭、不 confirmed', async () => {
    const api = fullApiSpy()
    api.categoryDelete.mockResolvedValueOnce({ ok: false, code: 'DATABASE_BUSY' })
    const w = mountDialog(7, 2)
    await w.find('input[type="checkbox"]').setValue(true)
    await w.find('.category-btn-danger').trigger('click')
    await flushPromises()
    expect(w.emitted('close')).toBeUndefined()
    expect(w.emitted('confirmed')).toBeUndefined()
    expect(w.text()).toContain('数据库忙')
    w.unmount()
  })

  it('全 API spy：除 categoryDelete 外零调用（资源/文件删除通道绝不触碰）', async () => {
    const api = fullApiSpy()
    const w = mountDialog(7, 2)
    await w.find('input[type="checkbox"]').setValue(true)
    await w.find('.category-btn-danger').trigger('click')
    await flushPromises()
    for (const [name, fn] of Object.entries(api)) {
      if (name === 'categoryDelete') continue
      expect(fn, `不应被调用: ${name}`).not.toHaveBeenCalled()
    }
    w.unmount()
  })

  it('system 分类经伪造 props 传入：fail-closed，绝不调用删除 API', async () => {
    const api = fullApiSpy()
    const sys: CategoryRecord = {
      id: 'games', kind: 'system', displayName: '游戏', icon: '', color: '',
      description: '', allowedResourceTypes: [], parentId: null,
      sortOrder: 1, isHidden: false, version: 1,
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    }
    const w = mount(CategoryDeleteConfirmDialog, {
      props: { visible: true, category: sys, memberCount: 1, childrenCount: 0 },
      attachTo: document.body,
    })
    await w.find('input[type="checkbox"]').setValue(true)
    await w.find('.category-btn-danger').trigger('click')
    await flushPromises()
    // fail-closed：系统分类即使被伪造 props 传入也不调用删除 API
    expect(api.categoryDelete).not.toHaveBeenCalled()
    // 显示系统分类不可删除的错误
    expect(w.text()).toContain('系统分类不可删除')
    expect(w.emitted('confirmed')).toBeUndefined()
    w.unmount()
  })
})
describe('CategoryDeleteConfirmDialog ACCEPT-126｜成功回执运行时守卫（fail-closed）', () => {
  /** 构造一个完整合法回执的异态变体。 */
  type MalformedCase = { name: string; data: unknown }

  const MALFORMED: MalformedCase[] = [
    { name: 'data 缺失（无 data 字段）', data: undefined },
    { name: 'data = null', data: null },
    { name: 'data 为数组', data: [1, 2, 3] },
    { name: '缺少 removedMembers', data: { removedPending: 0, promotedChildren: 1 } },
    { name: '缺少 removedPending', data: { removedMembers: 5, promotedChildren: 1 } },
    { name: '缺少 promotedChildren', data: { removedMembers: 5, removedPending: 0 } },
    { name: 'removedMembers 为字符串', data: { removedMembers: '5', removedPending: 0, promotedChildren: 1 } },
    { name: 'removedPending 为字符串', data: { removedMembers: 5, removedPending: '0', promotedChildren: 1 } },
    { name: 'promotedChildren 为字符串', data: { removedMembers: 5, removedPending: 0, promotedChildren: '1' } },
    { name: 'removedMembers 为布尔', data: { removedMembers: true, removedPending: 0, promotedChildren: 1 } },
    { name: 'removedMembers 为负数', data: { removedMembers: -1, removedPending: 0, promotedChildren: 1 } },
    { name: 'removedPending 为负数', data: { removedMembers: 5, removedPending: -2, promotedChildren: 1 } },
    { name: 'promotedChildren 为负数', data: { removedMembers: 5, removedPending: 0, promotedChildren: -3 } },
    { name: 'removedMembers 为小数', data: { removedMembers: 5.5, removedPending: 0, promotedChildren: 1 } },
    { name: 'removedPending 为小数', data: { removedMembers: 5, removedPending: 0.5, promotedChildren: 1 } },
    { name: 'promotedChildren 为小数', data: { removedMembers: 5, removedPending: 0, promotedChildren: 1.2 } },
    { name: 'removedMembers 为 NaN', data: { removedMembers: Number.NaN, removedPending: 0, promotedChildren: 1 } },
    { name: 'removedPending 为 NaN', data: { removedMembers: 5, removedPending: Number.NaN, promotedChildren: 1 } },
    { name: 'promotedChildren 为 NaN', data: { removedMembers: 5, removedPending: 0, promotedChildren: Number.NaN } },
    { name: 'removedMembers 为 Infinity', data: { removedMembers: Number.POSITIVE_INFINITY, removedPending: 0, promotedChildren: 1 } },
    { name: 'removedPending 为 Infinity', data: { removedMembers: 5, removedPending: Number.POSITIVE_INFINITY, promotedChildren: 1 } },
    { name: 'promotedChildren 为 Infinity', data: { removedMembers: 5, removedPending: 0, promotedChildren: Number.POSITIVE_INFINITY } },
  ]

  it.each(MALFORMED)('畸形成功响应［$name］：保留对话框、显示 DATABASE_ERROR、不发出任何事件、只调用一次删除', async ({ data }) => {
    const api = fullApiSpy()
    // 覆盖为“合法信封 + 畸形 data”的成功响应
    api.categoryDelete.mockResolvedValueOnce({ ok: true, data })
    const w = mountDialog(7, 2)
    await w.find('input[type="checkbox"]').setValue(true)
    await w.find('.category-btn-danger').trigger('click')
    await flushPromises()
    // 不 emit confirmed / close / conflict
    expect(w.emitted('confirmed')).toBeUndefined()
    expect(w.emitted('close')).toBeUndefined()
    expect(w.emitted('conflict')).toBeUndefined()
    // 对话框保持打开
    expect(w.find('.category-delete-dialog').exists()).toBe(true)
    // 显示稳定 DATABASE_ERROR（不显示成功 toast，对话框内为错误文案）
    expect(w.text()).toContain('分类操作失败，请稍后重试')
    // 只调用一次删除 API
    expect(api.categoryDelete).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it('合法回执 {0,0,0} 正常成功：confirmed 携带三字段、关闭对话框', async () => {
    const api = fullApiSpy()
    api.categoryDelete.mockResolvedValueOnce({ ok: true, data: { removedMembers: 0, removedPending: 0, promotedChildren: 0 } })
    const w = mountDialog(0, 0)
    await w.find('input[type="checkbox"]').setValue(true)
    await w.find('.category-btn-danger').trigger('click')
    await flushPromises()
    expect(w.emitted('confirmed')).toHaveLength(1)
    expect(w.emitted('confirmed')![0][0]).toEqual({ removedMembers: 0, removedPending: 0, promotedChildren: 0 })
    expect(w.emitted('close')).toHaveLength(1)
    expect(w.emitted('conflict')).toBeUndefined()
    w.unmount()
  })

  it('合法正整数回执正常成功：confirmed 携带真实 promotedChildren', async () => {
    const api = fullApiSpy()
    api.categoryDelete.mockResolvedValueOnce({ ok: true, data: { removedMembers: 8, removedPending: 3, promotedChildren: 5 } })
    const w = mountDialog(8, 5)
    await w.find('input[type="checkbox"]').setValue(true)
    await w.find('.category-btn-danger').trigger('click')
    await flushPromises()
    expect(w.emitted('confirmed')).toHaveLength(1)
    expect(w.emitted('confirmed')![0][0]).toEqual({ removedMembers: 8, removedPending: 3, promotedChildren: 5 })
    expect(w.emitted('close')).toHaveLength(1)
    w.unmount()
  })
})
