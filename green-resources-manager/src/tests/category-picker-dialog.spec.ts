/**
 * Phase 14 — T-V4: CategoryPickerDialog（一次 categoryMembersApply 原子提交；
 * 禁循环调用旧 add/remove；500 硬上限不自动拆分）
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { setLanguage } from '../locales'
import CategoryPickerDialog from '../components/category/CategoryPickerDialog.vue'
import type {
  CategoryRecord,
  CategoryEnvelope,
  CategoryMemberRef,
  CategoryMembersApplyInput,
  CategoryMembersApplyResult,
} from '../types/category'

function cat(id: string, name: string, overrides: Partial<CategoryRecord> = {}): CategoryRecord {
  return {
    id, kind: 'custom', displayName: name, icon: '', color: '', description: '',
    allowedResourceTypes: [], sortOrder: 11, isHidden: false, version: 1,
    parentId: null,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

const C1 = 'custom-1234567890-aaaaaaaa'
const C2 = 'custom-1234567890-bbbbbbbb'
const C3 = 'custom-1234567890-cccccccc'

function defaultCategories(): CategoryRecord[] {
  return [
    cat(C1, '合集甲'),
    cat(C2, '合集乙', { isHidden: true }),
    cat(C3, '仅游戏', { allowedResourceTypes: ['games'] }),
    { ...cat('games', '游戏'), kind: 'system' } as CategoryRecord,
  ]
}

/** 修复轮：vi.fn 全部携带明确函数签名（mock.calls 元组类型正确，零 any 掩盖） */
function makeApi() {
  const api = {
    categoryList: vi.fn<() => Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>>>(
      async () => ({ ok: true, data: { categories: defaultCategories() } })
    ),
    categoriesForResource: vi.fn<(input: CategoryMemberRef) => Promise<CategoryEnvelope<{ categoryIds: string[] }>>>(
      async () => ({ ok: true, data: { categoryIds: [C1] } })
    ),
    categoryMembersApply: vi.fn<(input: CategoryMembersApplyInput) => Promise<CategoryEnvelope<CategoryMembersApplyResult>>>(
      async () => ({ ok: true, data: {
        addedCount: 1, duplicateCount: 0, removedCount: 1, missingCount: 0, byCategory: {},
      } })
    ),
    categoryMembersAdd: vi.fn<(input: unknown) => Promise<unknown>>(async () => undefined),
    categoryMembersRemove: vi.fn<(input: unknown) => Promise<unknown>>(async () => undefined),
  }
  ;(window as any).electronAPI = api
  return api
}

async function mountPicker(props: Record<string, unknown>) {
  const w = mount(CategoryPickerDialog, {
    props: { visible: true, mode: 'single', members: [], skippedCount: 0, ...props },
    attachTo: document.body,
  })
  await flushPromises()
  return w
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

describe('CategoryPickerDialog (T-V4)', () => {
  it('列表仅自定义分类（系统分类不出现）；隐藏项带徽标', async () => {
    makeApi()
    const w = await mountPicker({ members: [{ resourceType: 'game', resourceId: 'g-1' }] })
    const text = w.text()
    expect(text).toContain('合集甲')
    expect(text).toContain('合集乙')
    // 系统分类不出现：仅 3 行自定义分类（'仅游戏'含"游戏"二字，故用行数断言）
    expect(w.findAll('.category-picker-row').length).toBe(3)
    w.unmount()
  })

  it('单资源模式：categoriesForResource 预勾选；diff 后恰一次 apply（add+remove 同报文）', async () => {
    const api = makeApi()
    const w = await mountPicker({ members: [{ resourceType: 'game', resourceId: 'g-1' }] })
    expect(api.categoriesForResource).toHaveBeenCalledWith({ resourceType: 'game', resourceId: 'g-1' })

    // 取消 C1、勾选 C3（'仅游戏'允许 games，成员为 game → 兼容）
    const boxes = w.findAll('input[type="checkbox"]')
    const c1Box = boxes.find((b) => (b.element as HTMLInputElement).value === C1)!
    const c3Box = boxes.find((b) => (b.element as HTMLInputElement).value === C3)!
    await c1Box.setValue(false)
    await c3Box.setValue(true)
    await w.find('.category-btn-primary').trigger('click')
    await flushPromises()

    expect(api.categoryMembersApply).toHaveBeenCalledTimes(1)
    expect(api.categoryMembersApply).toHaveBeenCalledWith({
      members: [{ resourceType: 'game', resourceId: 'g-1' }],
      addCategoryIds: [C3],
      removeCategoryIds: [C1],
    })
    expect(w.emitted('applied')).toBeTruthy()
    w.unmount()
  })

  it('旧接口零调用：categoryMembersAdd / categoryMembersRemove 绝不被循环调用', async () => {
    const api = makeApi()
    const w = await mountPicker({ mode: 'batchAdd', members: [
      { resourceType: 'game', resourceId: 'g-1' },
      { resourceType: 'audioFolder', resourceId: 'af-1' },
    ] })
    const boxes = w.findAll('input[type="checkbox"]')
    await boxes.find((b) => (b.element as HTMLInputElement).value === C1)!.setValue(true)
    await boxes.find((b) => (b.element as HTMLInputElement).value === C2)!.setValue(true)
    await w.find('.category-btn-primary').trigger('click')
    await flushPromises()
    expect(api.categoryMembersApply).toHaveBeenCalledTimes(1) // 跨 2 分类仍一次
    expect(api.categoryMembersAdd).not.toHaveBeenCalled()
    expect(api.categoryMembersRemove).not.toHaveBeenCalled()
    // audioFolder 原始类型原样保留（主进程归一）
    const input = api.categoryMembersApply.mock.calls[0][0]
    expect(input.members[1]).toEqual({ resourceType: 'audioFolder', resourceId: 'af-1' })
    expect(input.addCategoryIds.sort()).toEqual([C1, C2].sort())
    expect(input.removeCategoryIds).toEqual([])
    w.unmount()
  })

  it('批量 remove 模式：removeCategoryIds 报文；类型限制不禁用（remove 不受限）', async () => {
    const api = makeApi()
    const w = await mountPicker({ mode: 'batchRemove', members: [
      { resourceType: 'audio', resourceId: 'a-1' },
    ] })
    const boxes = w.findAll('input[type="checkbox"]')
    const c3Box = boxes.find((b) => (b.element as HTMLInputElement).value === C3)!
    expect(c3Box.attributes('disabled')).toBeUndefined() // remove 不受 allowedResourceTypes 限制
    await c3Box.setValue(true)
    await w.find('.category-btn-primary').trigger('click')
    await flushPromises()
    expect(api.categoryMembersApply).toHaveBeenCalledWith({
      members: [{ resourceType: 'audio', resourceId: 'a-1' }],
      addCategoryIds: [],
      removeCategoryIds: [C3],
    })
    w.unmount()
  })

  it('add 语义下明显不兼容的分类禁用并显示原因（audio 成员 vs 仅游戏）；服务端仍是权威', async () => {
    makeApi()
    const w = await mountPicker({ mode: 'batchAdd', members: [
      { resourceType: 'audio', resourceId: 'a-1' },
    ] })
    const boxes = w.findAll('input[type="checkbox"]')
    const c3Box = boxes.find((b) => (b.element as HTMLInputElement).value === C3)!
    expect(c3Box.attributes('disabled')).toBeDefined()
    expect(w.text()).toContain('该分类不允许当前选中资源的类型')
    // 无限制分类不受影响
    const c1Box = boxes.find((b) => (b.element as HTMLInputElement).value === C1)!
    expect(c1Box.attributes('disabled')).toBeUndefined()
    w.unmount()
  })

  it('>500 项：确定禁用 + 提示，不自动拆分（apply 零调用）', async () => {
    const api = makeApi()
    const many = Array.from({ length: 501 }, (_, i) => ({ resourceType: 'game', resourceId: `g-${i}` }))
    const w = await mountPicker({ mode: 'batchAdd', members: many })
    expect(w.text()).toContain('单次最多 500 项')
    const boxes = w.findAll('input[type="checkbox"]')
    await boxes.find((b) => (b.element as HTMLInputElement).value === C1)!.setValue(true)
    const applyBtn = w.find('.category-btn-primary')
    expect(applyBtn.attributes('disabled')).toBeDefined()
    await applyBtn.trigger('click')
    expect(api.categoryMembersApply).not.toHaveBeenCalled()
    w.unmount()
  })

  it('skippedCount > 0 → 无效 ID 跳过提示', async () => {
    makeApi()
    const w = await mountPicker({ mode: 'batchAdd', members: [{ resourceType: 'game', resourceId: 'g-1' }], skippedCount: 3 })
    expect(w.text()).toContain('已跳过 3 项')
    w.unmount()
  })

  it('RESOURCE_TYPE_NOT_ALLOWED / RESOURCE_NOT_FOUND 整批失败：错误文案显示、勾选保留、可重试', async () => {
    const api = makeApi()
    api.categoryMembersApply
      .mockResolvedValueOnce({ ok: false, code: 'RESOURCE_TYPE_NOT_ALLOWED' })
      .mockResolvedValueOnce({ ok: false, code: 'RESOURCE_NOT_FOUND' })
    const w = await mountPicker({ mode: 'batchAdd', members: [{ resourceType: 'game', resourceId: 'g-1' }] })
    const boxes = w.findAll('input[type="checkbox"]')
    const c1Box = boxes.find((b) => (b.element as HTMLInputElement).value === C1)!
    await c1Box.setValue(true)
    await w.find('.category-btn-primary').trigger('click')
    await flushPromises()
    expect(w.emitted('applied')).toBeUndefined()
    expect(w.emitted('close')).toBeUndefined() // 不关闭
    expect(w.text()).toContain('该分类不允许此资源类型')
    expect((c1Box.element as HTMLInputElement).checked).toBe(true) // 勾选保留

    await w.find('.category-btn-primary').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('资源不存在')
    expect(api.categoryMembersApply).toHaveBeenCalledTimes(2)
    w.unmount()
  })

  it('无 diff（勾选未变化）时确定禁用（拒绝空操作报文）', async () => {
    makeApi()
    const w = await mountPicker({ members: [{ resourceType: 'game', resourceId: 'g-1' }] })
    // 单资源模式预勾选 C1，不做改动
    expect(w.find('.category-btn-primary').attributes('disabled')).toBeDefined()
    w.unmount()
  })
})

describe('CategoryPickerDialog 初始 visible=true 与重开（修复轮） (T-V4)', () => {
  it('首次以 visible=true 挂载即调用 categoryList；single 单成员模式调用 categoriesForResource 并预勾选', async () => {
    const api = makeApi()
    const w = await mountPicker({ members: [{ resourceType: 'game', resourceId: 'g-1' }] })
    expect(api.categoryList).toHaveBeenCalledTimes(1)
    expect(api.categoriesForResource).toHaveBeenCalledTimes(1)
    const c1Box = w.findAll('input[type="checkbox"]')
      .find((b) => (b.element as HTMLInputElement).value === C1)!
    expect((c1Box.element as HTMLInputElement).checked).toBe(true) // 预勾选
    w.unmount()
  })

  it('关闭后重新打开：重新调用 categoryList（同一初始化路径），勾选状态重置', async () => {
    const api = makeApi()
    const w = await mountPicker({ mode: 'batchAdd', members: [{ resourceType: 'game', resourceId: 'g-1' }] })
    const c1Box = () => w.findAll('input[type="checkbox"]')
      .find((b) => (b.element as HTMLInputElement).value === C1)!
    await c1Box().setValue(true)
    await w.setProps({ visible: false })
    await w.setProps({ visible: true })
    await flushPromises()
    expect(api.categoryList).toHaveBeenCalledTimes(2) // 每次打开一次，无重复
    expect((c1Box().element as HTMLInputElement).checked).toBe(false) // 状态重置
    w.unmount()
  })

  it('晚到结果忽略：上一轮打开的 categoryList 在关闭/重开后才解析 → 不覆盖新一轮状态', async () => {
    const api = makeApi()
    let resolveFirst: (v: CategoryEnvelope<{ categories: CategoryRecord[] }>) => void
    const firstCall = new Promise<CategoryEnvelope<{ categories: CategoryRecord[] }>>((resolve) => {
      resolveFirst = resolve
    })
    api.categoryList
      .mockReturnValueOnce(firstCall) // 第一轮：悬挂
      .mockResolvedValueOnce({ ok: true, data: { categories: [cat(C2, '新一轮列表')] } }) // 第二轮

    const w = await mountPicker({ mode: 'batchAdd', members: [{ resourceType: 'game', resourceId: 'g-1' }] })
    await w.setProps({ visible: false })
    await w.setProps({ visible: true })
    await flushPromises()
    expect(w.text()).toContain('新一轮列表')

    // 第一轮的晚到结果此刻才解析 —— 必须被丢弃
    resolveFirst!({ ok: true, data: { categories: [cat(C3, '过期列表')] } })
    await flushPromises()
    expect(w.text()).toContain('新一轮列表')
    expect(w.text()).not.toContain('过期列表')
    w.unmount()
  })

  it('内嵌新建对话框 conflict → 重载分类列表（不留过期列表）', async () => {
    const api = makeApi()
    const w = await mountPicker({ mode: 'batchAdd', members: [{ resourceType: 'game', resourceId: 'g-1' }] })
    expect(api.categoryList).toHaveBeenCalledTimes(1)
    ;(w.vm as any).handleEmbeddedConflict()
    await flushPromises()
    expect(api.categoryList).toHaveBeenCalledTimes(2)
    w.unmount()
  })
})
