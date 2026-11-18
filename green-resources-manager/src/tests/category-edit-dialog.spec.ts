/**
 * Phase 14 — T-V2: CategoryEditDialog（真实组件 + 真实 i18n；仅 mock window.electronAPI 边界）
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { setLanguage, getCurrentLanguage } from '../locales'
// 批 5：放弃脏编辑确认改走 ConfirmService（GlobalDialogHost 注入的应用内模态）。
// 文件级 mock 服务单例边界；Escape/Enter/焦点的真实模态链路在
// round23-category-app-confirm-modal.spec.ts 用真实 ConfirmService + FunConfirmDialog 验证。
vi.mock('../utils/ConfirmService', () => ({
  default: { confirm: vi.fn(async () => true) },
}))
import confirmService from '../utils/ConfirmService'
import CategoryEditDialog from '../components/category/CategoryEditDialog.vue'
import zhCNCategories from '../locales/zh-CN/categories.json'
import zhTWCategories from '../locales/zh-TW/categories.json'
import enCategories from '../locales/en/categories.json'
import jaCategories from '../locales/ja/categories.json'
import type { CategoryRecord } from '../types/category'

const confirmMock = vi.mocked(confirmService.confirm)

/** 设定本轮 confirm 应答值（true=确认关闭；false=取消保持打开）。 */
function useConfirmResult(value: boolean): void {
  confirmMock.mockReset()
  confirmMock.mockImplementation(async () => value)
}

/** 类型化注入 mock electronAPI（新增用例零类型逃逸）。 */
function useElectronApi(api: unknown): void {
  ;(window as { electronAPI?: unknown }).electronAPI = api
}
function clearElectronApi(): void {
  ;(window as { electronAPI?: unknown }).electronAPI = undefined
}

function customCategory(overrides: Partial<CategoryRecord> = {}): CategoryRecord {
  return {
    id: 'custom-1234567890-deadbeef',
    kind: 'custom',
    displayName: '我的合集',
    icon: '🗂️',
    color: '#5285e0',
    description: '描述',
    allowedResourceTypes: [],
    sortOrder: 11,
    isHidden: false,
    version: 3,
    parentId: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

/** 批 5｜构造带父子层级的 custom 分类夹具。 */
function pcat(id: string, displayName: string, parentId: string | null, overrides: Partial<CategoryRecord> = {}): CategoryRecord {
  return {
    id, kind: 'custom', displayName, icon: '', color: '', description: '',
    allowedResourceTypes: [], sortOrder: 10, isHidden: false, version: 1,
    parentId, createdAt: 't', updatedAt: 't', ...overrides,
  }
}

/** 候选下拉中的非根选项 value（排除根级 ''）。 */
function candidateIds(wrapper: ReturnType<typeof mount>): string[] {
  return wrapper.findAll('option')
    .map((o) => o.element.value)
    .filter((v) => v !== '')
}

function mountDialog(props: Record<string, unknown> = {}) {
  return mount(CategoryEditDialog, {
    props: { visible: true, mode: 'create', category: null, ...props },
    attachTo: document.body,
  })
}

beforeAll(() => {
  // 文案断言基于 zh-CN（happy-dom 下 navigator.language 可能为 en）
  setLanguage('zh-CN')
})

beforeEach(() => {
  // 默认应答 = 确认（既有用例语义不变）；需要“取消保持打开”的用例用 useConfirmResult(false) 覆盖
  useConfirmResult(true)
})

afterEach(() => {
  delete (window as any).electronAPI
  confirmMock.mockReset()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('CategoryEditDialog 校验镜像 (T-V2)', () => {
  it.each(['icon:single-image', 'icon:category-center', 'icon:shopping-cart', 'single-image', '自定义标签', '🎮'.repeat(16), ''])('preserves valid stored icon %s on edit and save', async (icon) => {
    const category = customCategory({ icon })
    const categoryUpdate = vi.fn(async () => ({ ok: true, data: { category } }))
    useElectronApi({ categoryUpdate })
    const w = mountDialog({ mode: 'edit', category })
    expect(w.find('.category-field-icon-region .category-field-error').exists()).toBe(false)
    expect(w.find('.category-btn-primary').attributes('disabled')).toBeUndefined()
    await w.find('input[type="text"]').setValue('新名称')
    await w.find('.category-btn-primary').trigger('click')
    await flushPromises()
    expect(categoryUpdate).toHaveBeenCalledWith(expect.objectContaining({
      updates: expect.objectContaining({ icon, displayName: '新名称' }),
    }))
    w.unmount()
  })

  it.each(['x'.repeat(17), '🎮'.repeat(17), 'icon:not-a-real-icon', 'icon:hasOwnProperty', 'icon:single-image-more', 'icon:single-image\u0007'])('rejects invalid icon %s without a save call', async (icon) => {
    const categoryUpdate = vi.fn()
    useElectronApi({ categoryUpdate })
    const w = mountDialog({ mode: 'edit', category: customCategory({ icon }) })
    expect(w.find('.category-field-icon-region .category-field-error').exists()).toBe(true)
    expect(w.find('.category-btn-primary').attributes('disabled')).toBeDefined()
    await w.find('.category-btn-primary').trigger('click')
    expect(categoryUpdate).not.toHaveBeenCalled()
    w.unmount()
  })

  it('50 code point 边界通过、51 拒绝（含 emoji 代理对按 code point 计数）', async () => {
    const w = mountDialog()
    const name = w.find('input[type="text"]')
    await name.setValue('🎮'.repeat(50)) // 50 个 code point（100 个 UTF-16 单元）
    expect(w.find('.category-field-error').exists()).toBe(false)
    await name.setValue('🎮'.repeat(51))
    expect(w.find('.category-field-error').exists()).toBe(true)
    w.unmount()
  })

  it('空名称 / 控制字符即时提示；保存按钮禁用', async () => {
    const w = mountDialog()
    const save = w.findAll('button').find((b) => b.classes().includes('category-btn-primary'))!
    expect(save.attributes('disabled')).toBeDefined() // 初始空名
    const name = w.find('input[type="text"]')
    await name.setValue('bad\u0007name')
    expect(w.find('.category-field-error').exists()).toBe(true)
    expect(save.attributes('disabled')).toBeDefined()
    await name.setValue('合法名称')
    expect(save.attributes('disabled')).toBeUndefined()
    w.unmount()
  })

  it('color 非法格式提示；#RRGGBB 与空串合法', async () => {
    const w = mountDialog()
    await w.find('input[type="text"]').setValue('名')
    const color = w.find('.category-color-input')
    await color.setValue('red')
    expect(w.text()).toContain('#RRGGBB')
    await color.setValue('#12ab34')
    expect(w.findAll('.category-field-error').length).toBe(0)
    w.unmount()
  })

  it('CATEGORY_NAME_TAKEN → 字段内联错误；对话框不关闭', async () => {
    const categoryCreate = vi.fn(async () => ({ ok: false, code: 'CATEGORY_NAME_TAKEN' }))
    ;(window as any).electronAPI = { categoryCreate }
    const w = mountDialog()
    await w.find('input[type="text"]').setValue('重名')
    await w.find('.category-btn-primary').trigger('click')
    await flushPromises()
    expect(categoryCreate).toHaveBeenCalledTimes(1)
    expect(w.emitted('close')).toBeUndefined()
    expect(w.text()).toContain('分类名称已被占用')
    w.unmount()
  })

  it('恶意串提交 → 服务端 INVALID_INPUT 文案显示且不崩溃', async () => {
    const categoryCreate = vi.fn(async () => ({ ok: false, code: 'INVALID_INPUT' }))
    ;(window as any).electronAPI = { categoryCreate }
    const w = mountDialog()
    await w.find('input[type="text"]').setValue('x"; DROP TABLE games;--')
    await w.find('.category-btn-primary').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('输入不合法')
    w.unmount()
  })
})

describe('CategoryEditDialog VERSION_CONFLICT 协议（v3 §3.4） (T-V2)', () => {
  it('编辑冲突：不关闭、保留输入、刷新 expectedVersion 后重试成功', async () => {
    const category = customCategory()
    const categoryUpdate = vi.fn()
      .mockResolvedValueOnce({ ok: false, code: 'VERSION_CONFLICT' })
      .mockResolvedValueOnce({ ok: true, data: { category: { ...category, displayName: '新名字', version: 6 } } })
    const categoryGet = vi.fn(async () => ({ ok: true, data: { category: { ...category, version: 5 } } }))
    ;(window as any).electronAPI = { categoryUpdate, categoryGet }

    const w = mountDialog({ mode: 'edit', category })
    const name = w.find('input[type="text"]')
    await name.setValue('新名字')
    await w.find('.category-btn-primary').trigger('click')
    await flushPromises()

    // 冲突：不关闭 + 输入保留 + 提示条出现
    expect(w.emitted('close')).toBeUndefined()
    expect((name.element as HTMLInputElement).value).toBe('新名字')
    expect(w.find('.category-dialog-notice').exists()).toBe(true)
    expect(categoryGet).toHaveBeenCalled()
    expect(w.emitted('conflict')).toHaveLength(1) // 通知父级整表重载 + 冲突 toast

    // 重试：携带刷新后的 version=5
    await w.find('.category-btn-primary').trigger('click')
    await flushPromises()
    expect(categoryUpdate).toHaveBeenCalledTimes(2)
    expect(categoryUpdate.mock.calls[1][0].expectedVersion).toBe(5)
    expect(w.emitted('saved')).toBeTruthy()
    expect(w.emitted('close')).toBeTruthy()
    w.unmount()
  })

  it('CATEGORY_MEMBERS_TYPE_CONFLICT → 收窄冲突提示、不关闭', async () => {
    const category = customCategory({ allowedResourceTypes: [] })
    const categoryUpdate = vi.fn(async () => ({ ok: false, code: 'CATEGORY_MEMBERS_TYPE_CONFLICT' }))
    ;(window as any).electronAPI = { categoryUpdate }
    const w = mountDialog({ mode: 'edit', category })
    await w.find('.category-btn-primary').trigger('click')
    await flushPromises()
    expect(w.emitted('close')).toBeUndefined()
    expect(w.find('.category-dialog-notice-error').text()).toContain('请先移出不兼容成员')
    w.unmount()
  })
})

describe('CategoryEditDialog 可访问性与类型选择 (T-V2)', () => {
  it('role/aria-modal/标题关联；打开后焦点进入名称输入框', async () => {
    const w = mountDialog()
    await flushPromises()
    const dialog = w.find('[role="dialog"]')
    expect(dialog.exists()).toBe(true)
    expect(dialog.attributes('aria-modal')).toBe('true')
    const labelledBy = dialog.attributes('aria-labelledby')
    expect(labelledBy).toBeTruthy()
    expect(w.find(`#${labelledBy}`).exists()).toBe(true)
    await new Promise((r) => setTimeout(r, 0))
    expect(document.activeElement).toBe(w.find('input[type="text"]').element)
    w.unmount()
  })

  it('无改动时 ESC 直接关闭；有改动时 ConfirmService 取消 → 不关闭（批5 应用内确认）', async () => {
    const w = mountDialog()
    await w.find('.category-dialog-overlay').trigger('keydown', { key: 'Escape' })
    expect(w.emitted('close')).toHaveLength(1) // 无改动直接关，不经确认
    expect(confirmMock).not.toHaveBeenCalled()

    useConfirmResult(false)
    const w2 = mountDialog()
    await w2.find('input[type="text"]').setValue('有改动')
    await w2.find('.category-dialog-overlay').trigger('keydown', { key: 'Escape' })
    expect(confirmMock).toHaveBeenCalledTimes(1)
    expect(confirmMock.mock.calls[0][0]).toBe('有未保存的修改，确定关闭吗？')
    expect(w2.emitted('close')).toBeUndefined() // 取消 → 保持打开
    // 真实应用内模态（Escape/Enter/初始焦点）由 round23-category-app-confirm-modal.spec.ts 覆盖
    w.unmount()
    w2.unmount()
  })

  it('系统分类：allowedResourceTypes 复选框禁用（只读展示）；自定义分类可勾选（11 项）', async () => {
    const w = mountDialog({ mode: 'edit', category: customCategory({ kind: 'system', id: 'games' }) })
    const boxes = w.findAll('input[type="checkbox"]')
    expect(boxes.length).toBe(11)
    for (const box of boxes) expect(box.attributes('disabled')).toBeDefined()
    w.unmount()

    const w2 = mountDialog({ mode: 'edit', category: customCategory() })
    for (const box of w2.findAll('input[type="checkbox"]')) {
      expect(box.attributes('disabled')).toBeUndefined()
    }
    w2.unmount()
  })
})

describe('CategoryEditDialog 初始 visible=true 与重开（修复轮） (T-V2)', () => {
  it('首次以 visible=true 挂载（edit 模式）：表单预填分类值 + expectedVersion 生效 + 焦点进入名称框', async () => {
    const category = customCategory({ displayName: '预填名称', version: 9 })
    const categoryUpdate = vi.fn(async (_input: unknown) => ({ ok: true, data: { category } }))
    ;(window as any).electronAPI = { categoryUpdate }
    const w = mountDialog({ mode: 'edit', category })
    await flushPromises()
    const name = w.find('input[type="text"]')
    expect((name.element as HTMLInputElement).value).toBe('预填名称') // immediate 初始化
    await new Promise((r) => setTimeout(r, 0))
    expect(document.activeElement).toBe(name.element)
    // 提交携带首挂载即初始化的 expectedVersion=9
    await w.find('.category-btn-primary').trigger('click')
    await flushPromises()
    expect(categoryUpdate).toHaveBeenCalledTimes(1)
    expect((categoryUpdate.mock.calls[0][0] as { expectedVersion: number }).expectedVersion).toBe(9)
    w.unmount()
  })

  it('关闭后重新打开：走同一初始化路径（create 模式输入被重置）', async () => {
    const w = mountDialog()
    const name = w.find('input[type="text"]')
    await name.setValue('临时输入')
    await w.setProps({ visible: false })
    await w.setProps({ visible: true })
    await flushPromises()
    expect((w.find('input[type="text"]').element as HTMLInputElement).value).toBe('') // 重置
    w.unmount()
  })
})


// ---------------------------------------------------------------------------
// 批5｜父级选择器与候选资格（eligibleParentsOf renderer 提前过滤；服务端仍最终权威）
// ---------------------------------------------------------------------------

const X_ID = 'custom-1000000000-rootx001'
const P1_ID = 'custom-1000000000-parent01'
const C1_ID = 'custom-1000000000-child001'
const G1_ID = 'custom-1000000000-grand001'

describe('批5｜父级选择器候选资格与提交载荷', () => {
  it('新建 custom 默认根级：选择器值为根，提交显式 parentId:null（非 undefined）', async () => {
    const categoryCreate = vi.fn(async (_input: Record<string, unknown>) => ({ ok: true, data: { category: pcat('custom-1', '新分类', null) } }))
    useElectronApi({ categoryCreate })
    const w = mountDialog({ categories: [pcat(P1_ID, '父级一', null)] })
    const selector = w.find('[data-testid="parent-selector"]')
    expect((selector.element as HTMLSelectElement).value).toBe('') // 默认根级
    expect(w.find('[data-testid="parent-option-root"]').exists()).toBe(true)
    await w.find('input[type="text"]').setValue('新分类')
    await w.find('.category-btn-primary').trigger('click')
    await flushPromises()
    const payload = categoryCreate.mock.calls[0][0] as { parentId?: unknown }
    expect(payload.parentId).toBeNull() // 显式 null，绝不误传 undefined
    expect('parentId' in payload).toBe(true)
    w.unmount()
  })

  it('新建 custom 可选择合法 custom 父级；提交携带所选 id', async () => {
    const categoryCreate = vi.fn(async (_input: Record<string, unknown>) => ({ ok: true, data: { category: pcat('custom-2', '子分类', P1_ID) } }))
    useElectronApi({ categoryCreate })
    const w = mountDialog({ categories: [pcat(P1_ID, '父级一', null), pcat(C1_ID, '一级子', P1_ID)] })
    const selector = w.find('[data-testid="parent-selector"]')
    // 根级 + 父级一(第2层) + 一级子(第3层)
    expect(candidateIds(w)).toEqual([P1_ID, C1_ID])
    await selector.setValue(P1_ID)
    expect((selector.element as HTMLSelectElement).value).toBe(P1_ID)
    await w.find('input[type="text"]').setValue('子分类')
    await w.find('.category-btn-primary').trigger('click')
    await flushPromises()
    expect((categoryCreate.mock.calls[0][0] as { parentId: unknown }).parentId).toBe(P1_ID)
    w.unmount()
  })

  it('编辑 custom 正确回显已有合法父级', async () => {
    const w = mountDialog({
      mode: 'edit',
      category: customCategory({ parentId: P1_ID }),
      categories: [pcat(P1_ID, '父级一', null), customCategory({ parentId: P1_ID })],
    })
    await flushPromises()
    const selector = w.find('[data-testid="parent-selector"]')
    expect((selector.element as HTMLSelectElement).value).toBe(P1_ID)
    expect(selector.attributes('disabled')).toBeUndefined()
    w.unmount()
  })

  it('编辑模式排除自身', async () => {
    const self = customCategory()
    const w = mountDialog({
      mode: 'edit',
      category: self,
      categories: [pcat(X_ID, '其他根', null), self],
    })
    expect(candidateIds(w)).toEqual([X_ID]) // 自身不出现在候选
    w.unmount()
  })

  it('编辑模式排除全部后代（直接子与孙级都不出现），高度合规的根级选项保留', async () => {
    // 编辑目标子树高为 3（P1→C1→G1）：任何非根目标都会超深，因此合法候选仅剩根级——
    // 这同时证明后代排除是“整棵子树”而非只排除直接子节点。
    const root = customCategory({ id: P1_ID, displayName: '编辑目标' })
    const child = pcat(C1_ID, '直接子', P1_ID)
    const grand = pcat(G1_ID, '孙级', C1_ID)
    const w = mountDialog({
      mode: 'edit',
      category: root,
      categories: [root, child, grand],
    })
    const ids = candidateIds(w)
    expect(ids).not.toContain(P1_ID) // 自身
    expect(ids).not.toContain(C1_ID) // 直接子
    expect(ids).not.toContain(G1_ID) // 孙级
    expect(ids).toEqual([]) // 高度 3 的子树无任何合法非根父级（不得声称无效候选可用）
    expect(w.find('[data-testid="parent-option-root"]').exists()).toBe(true) // 移到根仍合法
    w.unmount()

    // 对照：两层子树（仅直接子）时独立根保留为合法候选（见宽树用例）
    const shallow = customCategory({ id: P1_ID, displayName: '浅树' })
    const k = pcat(C1_ID, '直接子', P1_ID)
    const w2 = mountDialog({ mode: 'edit', category: shallow, categories: [shallow, k, pcat(X_ID, '独立根', null)] })
    const ids2 = candidateIds(w2)
    expect(ids2).toContain(X_ID) // 合法候选保留
    expect(ids2).not.toContain(P1_ID) // 自身排除
    expect(ids2).not.toContain(C1_ID) // 直接子排除
    w2.unmount()
  })

  it('system 分类：父级控件禁用且提交不携带 parentId（协议保持）', async () => {
    const systemCat = customCategory({ kind: 'system', id: 'games', parentId: null })
    const categoryUpdate = vi.fn(async (_input: { categoryId: string; expectedVersion: number; updates: Record<string, unknown> }) => ({ ok: true, data: { category: systemCat } }))
    useElectronApi({ categoryUpdate })
    const w = mountDialog({ mode: 'edit', category: systemCat, categories: [systemCat, pcat(P1_ID, '父级一', null)] })
    const selector = w.find('[data-testid="parent-selector"]')
    expect(selector.attributes('disabled')).toBeDefined() // 控件禁用
    expect(w.text()).toContain('系统分类固定为顶级分类') // 明确的禁用原因提示
    await w.find('input[type="text"]').setValue('系统名')
    await w.find('.category-btn-primary').trigger('click')
    await flushPromises()
    const updates = (categoryUpdate.mock.calls[0][0] as { updates: Record<string, unknown> }).updates
    expect('parentId' in updates).toBe(false) // parentId 保持 null，不改写协议
    w.unmount()
  })

  it('system 分类不能成为候选父级', async () => {
    const systemCat = customCategory({ kind: 'system', id: 'games' })
    const w = mountDialog({ categories: [systemCat, pcat(P1_ID, '父级一', null)] })
    expect(candidateIds(w)).toEqual([P1_ID]) // 仅 custom 入候选
    w.unmount()
  })

  it('三层深度公式：三层子树挂任何非根目标均被拒绝，仅剩根级可选', async () => {
    const a = customCategory({ id: P1_ID, displayName: 'A' })          // 第1层
    const b = pcat(C1_ID, 'B', P1_ID)                                   // 第2层
    const c = pcat(G1_ID, 'C', C1_ID)                                   // 第3层
    // 编辑 A：subtreeHeight(A)=3；X 深度1 → 1+3=4>3 拒绝
    const w = mountDialog({ mode: 'edit', category: a, categories: [a, b, c, pcat(X_ID, 'X', null)] })
    expect(candidateIds(w)).toEqual([]) // 无任何合法非根目标（不得声称无效候选可用）
    expect(w.find('[data-testid="parent-option-root"]').exists()).toBe(true) // 移到根 newParentDepth=0：0+3=3 合法
    w.unmount()

    // 对照：编辑 B（subtreeHeight=2）：A 与 X（均第1层）→ 1+2=3 合法；后代 C 排除
    const w2 = mountDialog({ mode: 'edit', category: b, categories: [a, b, c, pcat(X_ID, 'X', null)] })
    expect(candidateIds(w2)).toEqual([P1_ID, X_ID])
    w2.unmount()
  })

  it('两层子树按 subtreeHeight 计算：深度2目标被拒、深度1目标放行', async () => {
    // 编辑 P1（两个直接叶子 K1/K2，subtreeHeight=2）：Qc 在第2层 → 2+2=4 拒绝
    const k1 = pcat('custom-2000000000-k0000001', 'K1', P1_ID)
    const k2 = pcat('custom-2000000000-k0000002', 'K2', P1_ID)
    const q = pcat('custom-2000000000-q0000001', 'Q', null)
    const qc = pcat('custom-2000000000-qc000001', 'Qc', 'custom-2000000000-q0000001')
    const target = customCategory({ id: P1_ID, displayName: '移动我' })
    const w = mountDialog({
      mode: 'edit', category: target,
      categories: [target, k1, k2, q, qc, pcat(X_ID, 'X', null)],
    })
    const ids = candidateIds(w)
    expect(ids).toContain(X_ID) // 1+2=3 合法
    expect(ids).toContain('custom-2000000000-q0000001') // 1+2=3 合法
    expect(ids).not.toContain('custom-2000000000-qc000001') // 2+2=4 超深
    expect(ids).not.toContain(k1.id)
    expect(ids).not.toContain(k2.id)
    w.unmount()
  })

  it('合法宽树真实构造 33 个直接叶子：父分类仍是合法候选（高度按最大路径=2）', async () => {
    const leaves = Array.from({ length: 33 }, (_, i) =>
      pcat('custom-3000000000-leaf' + String(i).padStart(2, '0'), '叶' + i, P1_ID))
    const wideParent = customCategory({ id: P1_ID, displayName: '宽父' })
    const independent = customCategory({ id: X_ID, displayName: '独立根' })
    const w = mountDialog({
      mode: 'edit', category: wideParent,
      categories: [wideParent, ...leaves, independent],
    })
    const ids = candidateIds(w)
    expect(ids).toContain(X_ID) // 宽树不被误拒：1+2=3 合法
    for (const leaf of leaves) expect(ids).not.toContain(leaf.id) // 后代全部排除
    // 选中后提示：位于第 2 层；其叶子将占满第 3 层 → 剩余 0 级，明确的上限提示
    await w.find('[data-testid="parent-selector"]').setValue(X_ID)
    expect(w.find('[data-testid="parent-depth-hint"]').text()).toContain('已达最大层级')
    w.unmount()

    // 后代数量多但最大路径浅：不因节点数量误判超深（对照：叶挂到第2层父级下仍有剩余深度）
    const w3 = mountDialog({ mode: 'edit', category: leaves[0], categories: [wideParent, ...leaves, independent] })
    expect(candidateIds(w3)).toContain(P1_ID) // 叶(高1)挂回宽父：1+1=2 合法
    w3.unmount()
  })

  it('父链缺失（孤儿）安全降级：不崩溃、控件可用、不伪造提示', async () => {
    const orphan = customCategory({ id: P1_ID, parentId: 'custom-9999999999-ghost000' })
    const w = mountDialog({ mode: 'edit', category: orphan, categories: [orphan, pcat(X_ID, 'X', null)] })
    expect(w.find('[data-testid="parent-selector"]').exists()).toBe(true)
    expect(w.find('[data-testid="parent-data-invalid"]').exists()).toBe(false) // 自身子树可测，整体可用
    expect(candidateIds(w)).toEqual([X_ID])
    w.unmount()
  })

  it('祖先环损坏 fail-closed：显示数据异常提示并禁用控件，有限时间返回', async () => {
    const a = customCategory({ id: P1_ID, displayName: '环A', parentId: C1_ID })
    const b = pcat(C1_ID, '环B', P1_ID) // A↔B 互指成环
    const w = mountDialog({ mode: 'edit', category: a, categories: [a, b] })
    expect(w.find('[data-testid="parent-data-invalid"]').exists()).toBe(true)
    expect(w.find('[data-testid="parent-selector"]').attributes('disabled')).toBeDefined()
    expect(candidateIds(w)).toEqual([]) // 不声称任何候选可用
    w.unmount()
  })

  it('同名父级通过父路径区分', async () => {
    const dupRoot = pcat(P1_ID, '合集', null)
    const dupChild = pcat(C1_ID, '合集', P1_ID) // 与父同名
    const leaf = customCategory({ id: G1_ID, displayName: '叶子' })
    const w = mountDialog({ mode: 'edit', category: leaf, categories: [leaf, dupRoot, dupChild] })
    const labels = w.findAll('option').map((o) => o.text())
    expect(labels).toContain('合集（第 2 层）')
    expect(labels).toContain('合集 / 合集（第 3 层）') // 父路径消歧同名
    w.unmount()
  })
})

describe('批5｜层级三码内联呈现（对话框保持打开、输入保留、submitting 复位）', () => {
  it.each([
    ['CATEGORY_INVALID_PARENT', '目标父分类不存在或不能作为父级'],
    ['CATEGORY_PARENT_CYCLE', '不能将分类移动到自身或它的下级分类'],
    ['CATEGORY_PARENT_DEPTH_EXCEEDED', '超出最大分类层级（最多三级）'],
  ])('%s 内联显示于父级字段且输入保持', async (code, text) => {
    const category = customCategory()
    const categoryUpdate = vi.fn(async () => ({ ok: false, code: code as never }))
    useElectronApi({ categoryUpdate })
    const w = mountDialog({ mode: 'edit', category, categories: [category, pcat(P1_ID, '父级一', null)] })
    await w.find('input[type="text"]').setValue('保留下的新名字')
    await w.find('[data-testid="parent-selector"]').setValue(P1_ID)
    await w.find('.category-btn-primary').trigger('click')
    await flushPromises()

    expect(w.emitted('close')).toBeUndefined() // 对话框保持打开
    expect(w.find('[data-testid="parent-error"]').exists()).toBe(true)
    expect(w.find('[data-testid="parent-error"]').text()).toBe(text)
    expect(categoryUpdate).toHaveBeenCalledTimes(1)
    // 输入与父级选择保持
    expect((w.find('input[type="text"]').element as HTMLInputElement).value).toBe('保留下的新名字')
    expect((w.find('[data-testid="parent-selector"]').element as HTMLSelectElement).value).toBe(P1_ID)
    // submitting 复位：保存按钮重新可点
    expect(w.find('.category-btn-primary').attributes('disabled')).toBeUndefined()
    w.unmount()
  })

  it('失败后再次提交可重试（submitting 复位的真实行为证据）', async () => {
    const category = customCategory()
    const categoryUpdate = vi.fn()
      .mockResolvedValueOnce({ ok: false, code: 'CATEGORY_INVALID_PARENT' })
      .mockResolvedValueOnce({ ok: true, data: { category } })
    useElectronApi({ categoryUpdate })
    const w = mountDialog({ mode: 'edit', category, categories: [category, pcat(P1_ID, '父级一', null)] })
    await w.find('.category-btn-primary').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="parent-error"]').text()).toBe('目标父分类不存在或不能作为父级')
    await w.find('.category-btn-primary').trigger('click')
    await flushPromises()
    expect(categoryUpdate).toHaveBeenCalledTimes(2)
    expect(w.emitted('close')).toHaveLength(1) // 重试成功后关闭
    w.unmount()
  })
})

describe('批5｜ConfirmService 放弃编辑确认语义', () => {
  it('确认后才关闭：恰发出一次 close', async () => {
    useConfirmResult(true)
    const w = mountDialog()
    await w.find('input[type="text"]').setValue('脏改动')
    await w.find('.category-dialog-overlay').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(confirmMock).toHaveBeenCalledTimes(1)
    expect(confirmMock.mock.calls[0][2]).toBe(false) // defaultCancel=false：初始焦点在确认按钮（Enter 即确认）
    expect(w.emitted('close')).toHaveLength(1)
    w.unmount()
  })

  it('进行中的确认不叠加第二个请求', async () => {
    let resolveConfirm!: (v: boolean) => void
    confirmMock.mockReset()
    confirmMock.mockImplementation(() => new Promise<boolean>((res) => { resolveConfirm = res }))
    const w = mountDialog()
    await w.find('input[type="text"]').setValue('脏改动')
    await w.find('.category-dialog-overlay').trigger('keydown', { key: 'Escape' })
    await w.find('.category-dialog-overlay').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(confirmMock).toHaveBeenCalledTimes(1) // 第二次触发被忽略
    resolveConfirm(false)
    await flushPromises()
    expect(w.emitted('close')).toBeUndefined()
    // 结束后可再次发起确认
    await w.find('.category-dialog-overlay').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(confirmMock).toHaveBeenCalledTimes(2)
    w.unmount()
  })

  it('卸载后晚到的确认结果不执行陈旧动作（不再 emit close）', async () => {
    let resolveConfirm!: (v: boolean) => void
    confirmMock.mockReset()
    confirmMock.mockImplementation(() => new Promise<boolean>((res) => { resolveConfirm = res }))
    const w = mountDialog()
    await w.find('input[type="text"]').setValue('脏改动')
    await w.find('.category-dialog-overlay').trigger('keydown', { key: 'Escape' })
    expect(w.emitted('close')).toBeUndefined()
    w.unmount() // 组件先卸载
    resolveConfirm(true) // 之后确认结果才到达
    await flushPromises()
    expect(w.emitted('close')).toBeUndefined() // 陈旧结果被丢弃
  })
})

// ---------------------------------------------------------------------------
// 批5-R（ACCEPT-117 P1）｜父级下拉框可访问名称：断言最终 <select> 的真实 DOM
// aria-label，而非 prop、源码字符串或 locale JSON；名称值与语言文件逐字比对。
// ---------------------------------------------------------------------------

/** 四语言 parentLabel 值（数据驱动比对源，测试不硬编码任何语言文案）。 */
const PARENT_LABEL_BY_LOCALE: Readonly<Record<string, string>> = {
  'zh-CN': (zhCNCategories.edit as Record<string, string>).parentLabel,
  'zh-TW': (zhTWCategories.edit as Record<string, string>).parentLabel,
  en: (enCategories.edit as Record<string, string>).parentLabel,
  ja: (jaCategories.edit as Record<string, string>).parentLabel,
}

function selectorAriaLabel(wrapper: ReturnType<typeof mount>): string | null {
  const select = wrapper.find('[data-testid="parent-selector"]').element as HTMLElement
  return select.getAttribute('aria-label')
}

describe('批5-R｜父级下拉框可访问名称（ACCEPT-117 P1 回归）', () => {
  it('新建分类状态：最终 <select> 携带准确非空的本地化可访问名称', async () => {
    const w = mountDialog({ categories: [pcat(P1_ID, '父级一', null)] })
    await flushPromises()
    const label = selectorAriaLabel(w)
    expect(label).not.toBeNull()
    expect(label).not.toBe('')
    expect(label).toBe(PARENT_LABEL_BY_LOCALE['zh-CN'])
    w.unmount()
  })

  it('自定义分类编辑状态：名称同样存在且准确', async () => {
    const w = mountDialog({
      mode: 'edit',
      category: customCategory({ parentId: P1_ID }),
      categories: [pcat(P1_ID, '父级一', null), customCategory({ parentId: P1_ID })],
    })
    await flushPromises()
    const label = selectorAriaLabel(w)
    expect(label).not.toBeNull()
    expect(label).toBe(PARENT_LABEL_BY_LOCALE['zh-CN'])
    // 编辑回显行为不受影响
    expect((w.find('[data-testid="parent-selector"]').element as HTMLSelectElement).value).toBe(P1_ID)
    w.unmount()
  })

  it('系统分类 disabled 状态：即使禁用，名称仍存在且准确', async () => {
    const systemCat = customCategory({ kind: 'system', id: 'games', parentId: null })
    const w = mountDialog({
      mode: 'edit',
      category: systemCat,
      categories: [systemCat, pcat(P1_ID, '父级一', null)],
    })
    await flushPromises()
    const selector = w.find('[data-testid="parent-selector"]')
    expect(selector.attributes('disabled')).toBeDefined() // 禁用保持
    const label = selectorAriaLabel(w)
    expect(label).not.toBeNull()
    expect(label).not.toBe('')
    expect(label).toBe(PARENT_LABEL_BY_LOCALE['zh-CN']) // 禁用不丢失名称
    w.unmount()
  })

  it('同一挂载实例 zh-CN→en 运行时切换后名称随之更新（四语言值数据驱动）；完成后恢复原语言', async () => {
    const original = getCurrentLanguage()
    try {
      setLanguage('zh-CN')
      const w = mountDialog({ categories: [pcat(P1_ID, '父级一', null)] })
      await flushPromises()
      expect(selectorAriaLabel(w)).toBe(PARENT_LABEL_BY_LOCALE['zh-CN'])

      setLanguage('en')
      await flushPromises()
      expect(selectorAriaLabel(w)).toBe(PARENT_LABEL_BY_LOCALE.en)

      setLanguage('ja')
      await flushPromises()
      expect(selectorAriaLabel(w)).toBe(PARENT_LABEL_BY_LOCALE.ja)

      setLanguage('zh-TW')
      await flushPromises()
      expect(selectorAriaLabel(w)).toBe(PARENT_LABEL_BY_LOCALE['zh-TW'])
      w.unmount()
    } finally {
      setLanguage(original) // 恢复测试原语言，避免污染同文件其他用例
    }
  })
})
