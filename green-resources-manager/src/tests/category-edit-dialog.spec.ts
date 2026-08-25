/**
 * Phase 14 — T-V2: CategoryEditDialog（真实组件 + 真实 i18n；仅 mock window.electronAPI 边界）
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { setLanguage } from '../locales'
import CategoryEditDialog from '../components/category/CategoryEditDialog.vue'
import type { CategoryRecord } from '../types/category'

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

/** happy-dom 下 window.confirm 可能不存在：安全 stub + afterEach 恢复（不删除产品二次确认行为） */
let restoreConfirm: (() => void) | null = null
function stubConfirm(impl: (message?: string) => boolean) {
  const prev = Object.getOwnPropertyDescriptor(window, 'confirm')
  const fn = vi.fn(impl)
  Object.defineProperty(window, 'confirm', { value: fn, configurable: true, writable: true })
  restoreConfirm = () => {
    if (prev) Object.defineProperty(window, 'confirm', prev)
    else delete (window as any).confirm
  }
  return fn
}

afterEach(() => {
  delete (window as any).electronAPI
  if (restoreConfirm) { restoreConfirm(); restoreConfirm = null }
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('CategoryEditDialog 校验镜像 (T-V2)', () => {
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

  it('无改动时 ESC 直接关闭；有改动时 confirm 拒绝 → 不关闭', async () => {
    const confirmSpy = stubConfirm(() => false)
    const w = mountDialog()
    await w.find('.category-dialog-overlay').trigger('keydown', { key: 'Escape' })
    expect(w.emitted('close')).toHaveLength(1) // 无改动直接关

    const w2 = mountDialog()
    await w2.find('input[type="text"]').setValue('有改动')
    await w2.find('.category-dialog-overlay').trigger('keydown', { key: 'Escape' })
    expect(confirmSpy).toHaveBeenCalled()
    expect(w2.emitted('close')).toBeUndefined() // confirm=false → 不关闭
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
