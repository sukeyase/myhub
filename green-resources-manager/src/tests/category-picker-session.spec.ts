import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import CategoryEditDialog from '../components/category/CategoryEditDialog.vue'
import CategoryPickerDialog from '../components/category/CategoryPickerDialog.vue'
import { getCurrentLanguage, setLanguage } from '../locales'
import type {
  CategoryEnvelope,
  CategoryMemberRef,
  CategoryMembersApplyResult,
  CategoryRecord,
} from '../types/category'

type CategoryPickerApi = Pick<
  NonNullable<Window['electronAPI']>,
  | 'categoryList'
  | 'categoriesForResource'
  | 'categoryMembersApply'
  | 'categoryMembersAdd'
  | 'categoryMembersRemove'
  | 'categoryCreate'
>

type PickerMountProps = {
  mode?: 'single' | 'batchAdd' | 'batchRemove'
  members?: CategoryMemberRef[]
  skippedCount?: number
  onApplied?: (result: CategoryMembersApplyResult) => void
  onClose?: () => void
}

type Deferred<T> = {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason?: unknown): void
}

const CATEGORY_ALPHA = 'custom-1234567890-aaaaaaaa'
const CATEGORY_BETA = 'custom-1234567890-bbbbbbbb'
const CATEGORY_GAMMA = 'custom-1234567890-cccccccc'
const CATEGORY_CREATED = 'custom-1234567890-dddddddd'
const SYSTEM_CATEGORY = 'games'

const MEMBER_A: CategoryMemberRef = { resourceType: 'game', resourceId: 'game-A' }
const MEMBER_B: CategoryMemberRef = { resourceType: 'novel', resourceId: 'novel-B' }

const APPLY_RESULT: CategoryMembersApplyResult = {
  addedCount: 1,
  duplicateCount: 0,
  removedCount: 1,
  missingCount: 0,
  byCategory: {},
}

function category(
  id: string,
  displayName: string,
  overrides: Partial<CategoryRecord> = {},
): CategoryRecord {
  return {
    id,
    kind: 'custom',
    displayName,
    icon: '',
    color: '',
    description: '',
    allowedResourceTypes: [],
    parentId: null,
    sortOrder: 10,
    isHidden: false,
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function categoryRecords(): CategoryRecord[] {
  return [
    category(CATEGORY_ALPHA, '父分类'),
    category(CATEGORY_BETA, '子分类', { parentId: CATEGORY_ALPHA, sortOrder: 20 }),
    category(CATEGORY_GAMMA, '独立分类', { sortOrder: 30 }),
    category(SYSTEM_CATEGORY, '游戏', { kind: 'system', sortOrder: 0 }),
  ]
}

function applySuccess(): CategoryEnvelope<CategoryMembersApplyResult> {
  return { ok: true, data: APPLY_RESULT }
}

function makeApi(categories = categoryRecords()) {
  return {
    categoryList: vi.fn<CategoryPickerApi['categoryList']>(async () => ({
      ok: true,
      data: { categories },
    })),
    categoriesForResource: vi.fn<CategoryPickerApi['categoriesForResource']>(async () => ({
      ok: true,
      data: { categoryIds: [CATEGORY_ALPHA] },
    })),
    categoryMembersApply: vi.fn<CategoryPickerApi['categoryMembersApply']>(async () => applySuccess()),
    categoryMembersAdd: vi.fn<CategoryPickerApi['categoryMembersAdd']>(async () => ({
      ok: true,
      data: { addedCount: 0, duplicateCount: 0 },
    })),
    categoryMembersRemove: vi.fn<CategoryPickerApi['categoryMembersRemove']>(async () => ({
      ok: true,
      data: { removedCount: 0, missingCount: 0 },
    })),
    categoryCreate: vi.fn<CategoryPickerApi['categoryCreate']>(async (input) => ({
      ok: true,
      data: { category: category(CATEGORY_CREATED, input.displayName) },
    })),
  } satisfies CategoryPickerApi
}

const originalApiDescriptors: Array<PropertyDescriptor | undefined> = []
const originalLanguages: Array<ReturnType<typeof getCurrentLanguage>> = []
const ownedWrappers = new Map<{ unmount(): void }, boolean>()
const releaseDeferreds: Array<() => void> = []

function installApi(api: CategoryPickerApi): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })
}

function deferred<T>(fallback: T): Deferred<T> {
  let resolvePromise!: (value: T) => void
  let rejectPromise!: (reason?: unknown) => void
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })

  const resolve = (value: T): void => {
    if (settled) return
    settled = true
    resolvePromise(value)
  }
  const reject = (reason?: unknown): void => {
    if (settled) return
    settled = true
    rejectPromise(reason)
  }

  releaseDeferreds.push(() => resolve(fallback))
  return { promise, resolve, reject }
}

function ownWrapper<T extends { unmount(): void }>(wrapper: T): T {
  ownedWrappers.set(wrapper, true)
  return wrapper
}

function unmountOwned(wrapper: { unmount(): void }): void {
  if (ownedWrappers.get(wrapper)) {
    ownedWrappers.set(wrapper, false)
    wrapper.unmount()
  }
}

async function mountPicker(props: PickerMountProps = {}) {
  const wrapper = ownWrapper(mount(CategoryPickerDialog, {
    props: {
      visible: true,
      mode: 'single',
      members: [],
      skippedCount: 0,
      ...props,
    },
  }))
  await flushPromises()
  return wrapper
}

function checkboxFor(wrapper: Awaited<ReturnType<typeof mountPicker>>, id: string) {
  const checkbox = wrapper.findAll('input[type="checkbox"]').find((candidate) =>
    (candidate.element as HTMLInputElement).value === id,
  )
  if (!checkbox) throw new Error(`Category checkbox not found: ${id}`)
  return checkbox
}

beforeEach(() => {
  originalApiDescriptors.push(Object.getOwnPropertyDescriptor(window, 'electronAPI'))
  originalLanguages.push(getCurrentLanguage())
  setLanguage('zh-CN')
})

afterEach(async () => {
  try {
    for (const [wrapper, mounted] of ownedWrappers) {
      if (mounted) unmountOwned(wrapper)
    }
  } finally {
    for (const release of releaseDeferreds) release()
    try {
      await flushPromises()
      await flushPromises()
    } finally {
      ownedWrappers.clear()
      releaseDeferreds.length = 0

      const originalDescriptor = originalApiDescriptors.pop()
      if (originalDescriptor) {
        Object.defineProperty(window, 'electronAPI', originalDescriptor)
      } else {
        Reflect.deleteProperty(window, 'electronAPI')
      }

      const originalLanguage = originalLanguages.pop()
      if (originalLanguage !== undefined) setLanguage(originalLanguage)
    }
  }
})

describe('CategoryPickerDialog presentation-session public behavior', () => {
  it('P01 ignores a late successful apply from A after the mounted picker reopens for B', async () => {
    const api = makeApi()
    installApi(api)
    const lateA = deferred(applySuccess())
    api.categoryMembersApply.mockImplementationOnce(() => lateA.promise)
    const onApplied = vi.fn<(result: CategoryMembersApplyResult) => void>()
    const onClose = vi.fn<() => void>()
    const wrapper = await mountPicker({
      mode: 'batchAdd',
      members: [MEMBER_A],
      onApplied,
      onClose,
    })

    await checkboxFor(wrapper, CATEGORY_ALPHA).setValue(true)
    await wrapper.find('.category-btn-primary').trigger('click')
    expect(api.categoryMembersApply).toHaveBeenCalledTimes(1)
    expect(api.categoryMembersApply.mock.calls[0][0]).toEqual({
      members: [MEMBER_A],
      addCategoryIds: [CATEGORY_ALPHA],
      removeCategoryIds: [],
    })

    await wrapper.setProps({ visible: false })
    await wrapper.setProps({ members: [MEMBER_B] })
    await wrapper.setProps({ visible: true })
    await flushPromises()
    await checkboxFor(wrapper, CATEGORY_BETA).setValue(true)

    lateA.resolve(applySuccess())
    await flushPromises()

    expect(onApplied).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(wrapper.find('.category-dialog-overlay').exists()).toBe(true)

    await wrapper.find('.category-btn-primary').trigger('click')
    await flushPromises()
    expect(api.categoryMembersApply).toHaveBeenCalledTimes(2)
    expect(api.categoryMembersApply.mock.calls[1][0]).toEqual({
      members: [MEMBER_B],
      addCategoryIds: [CATEGORY_BETA],
      removeCategoryIds: [],
    })
    expect(onApplied).toHaveBeenCalledTimes(1)
    expect(onApplied).toHaveBeenCalledWith(APPLY_RESULT)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('P02 keeps a late A rejection from rendering DATABASE_ERROR in reopened B', async () => {
    const api = makeApi()
    installApi(api)
    const lateA = deferred(applySuccess())
    api.categoryMembersApply.mockImplementationOnce(() => lateA.promise)
    const onApplied = vi.fn<(result: CategoryMembersApplyResult) => void>()
    const onClose = vi.fn<() => void>()
    const wrapper = await mountPicker({
      mode: 'batchAdd',
      members: [MEMBER_A],
      onApplied,
      onClose,
    })

    await checkboxFor(wrapper, CATEGORY_ALPHA).setValue(true)
    await wrapper.find('.category-btn-primary').trigger('click')
    await wrapper.setProps({ visible: false })
    await wrapper.setProps({ members: [MEMBER_B] })
    await wrapper.setProps({ visible: true })
    await flushPromises()
    await checkboxFor(wrapper, CATEGORY_BETA).setValue(true)

    lateA.reject(new Error('controlled apply rejection'))
    await flushPromises()

    expect(wrapper.find('.category-dialog-notice-error').exists()).toBe(false)
    expect(onApplied).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()

    await wrapper.find('.category-btn-primary').trigger('click')
    await flushPromises()
    expect(api.categoryMembersApply).toHaveBeenCalledTimes(2)
    expect(api.categoryMembersApply.mock.calls[1][0]).toEqual({
      members: [MEMBER_B],
      addCategoryIds: [CATEGORY_BETA],
      removeCategoryIds: [],
    })
    expect(onApplied).toHaveBeenCalledTimes(1)
    expect(onApplied).toHaveBeenCalledWith(APPLY_RESULT)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('P03 keeps B enabled while A is pending and prevents A finalization from unlocking B', async () => {
    const api = makeApi()
    installApi(api)
    const lateA = deferred(applySuccess())
    const pendingB = deferred(applySuccess())
    api.categoryMembersApply
      .mockImplementationOnce(() => lateA.promise)
      .mockImplementationOnce(() => pendingB.promise)
    const onApplied = vi.fn<(result: CategoryMembersApplyResult) => void>()
    const onClose = vi.fn<() => void>()
    const wrapper = await mountPicker({
      mode: 'batchAdd',
      members: [MEMBER_A],
      onApplied,
      onClose,
    })

    await checkboxFor(wrapper, CATEGORY_ALPHA).setValue(true)
    await wrapper.find('.category-btn-primary').trigger('click')
    await wrapper.setProps({ visible: false })
    await wrapper.setProps({ members: [MEMBER_B] })
    await wrapper.setProps({ visible: true })
    await flushPromises()
    await checkboxFor(wrapper, CATEGORY_BETA).setValue(true)

    const applyButton = wrapper.find('.category-btn-primary')
    expect((applyButton.element as HTMLButtonElement).disabled).toBe(false)
    await applyButton.trigger('click')
    expect(api.categoryMembersApply).toHaveBeenCalledTimes(2)
    expect(api.categoryMembersApply.mock.calls[1][0]).toEqual({
      members: [MEMBER_B],
      addCategoryIds: [CATEGORY_BETA],
      removeCategoryIds: [],
    })
    expect((applyButton.element as HTMLButtonElement).disabled).toBe(true)

    lateA.resolve(applySuccess())
    await flushPromises()
    expect((applyButton.element as HTMLButtonElement).disabled).toBe(true)
    await applyButton.trigger('click')
    expect(api.categoryMembersApply).toHaveBeenCalledTimes(2)
    expect(onApplied).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()

    pendingB.resolve(applySuccess())
    await flushPromises()
    expect(onApplied).toHaveBeenCalledTimes(1)
    expect(onApplied).toHaveBeenCalledWith(APPLY_RESULT)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('P04 emits no external success or close event when the pending picker is unmounted', async () => {
    const api = makeApi()
    installApi(api)
    const pendingA = deferred(applySuccess())
    api.categoryMembersApply.mockImplementationOnce(() => pendingA.promise)
    const onApplied = vi.fn<(result: CategoryMembersApplyResult) => void>()
    const onClose = vi.fn<() => void>()
    const wrapper = await mountPicker({
      mode: 'batchAdd',
      members: [MEMBER_A],
      onApplied,
      onClose,
    })

    await checkboxFor(wrapper, CATEGORY_ALPHA).setValue(true)
    await wrapper.find('.category-btn-primary').trigger('click')
    expect(api.categoryMembersApply).toHaveBeenCalledWith({
      members: [MEMBER_A],
      addCategoryIds: [CATEGORY_ALPHA],
      removeCategoryIds: [],
    })

    unmountOwned(wrapper)
    pendingA.resolve(applySuccess())
    await flushPromises()

    expect(onApplied).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('P05 passes the loaded full category tree to the real embedded editor and preserves root creation', async () => {
    const categories = categoryRecords()
    const api = makeApi(categories)
    installApi(api)
    const wrapper = await mountPicker({ mode: 'batchAdd', members: [MEMBER_A] })
    expect(api.categoryList).toHaveBeenCalledTimes(1)

    await wrapper.find('.category-picker-create').trigger('click')
    await flushPromises()

    const editor = wrapper.findComponent(CategoryEditDialog)
    expect(editor.exists()).toBe(true)
    expect(editor.props('categories')).toEqual(categories)
    expect(editor.props('lockParentToRoot')).toBe(true)
    expect(editor.find('[data-testid="category-edit-parent-field"]').exists()).toBe(false)

    await editor.find('input[type="text"]').setValue('快捷创建的根分类')
    await editor.find('.category-btn-primary').trigger('click')
    await flushPromises()

    expect(api.categoryCreate).toHaveBeenCalledTimes(1)
    const createInput = api.categoryCreate.mock.calls[0][0]
    expect('parentId' in createInput).toBe(true)
    expect(createInput.parentId).toBeNull()
  })

  it('P06 keeps the single-resource diff atomic through a pending double click, failure, and retry', async () => {
    const api = makeApi()
    installApi(api)
    const firstAttempt = deferred<CategoryEnvelope<CategoryMembersApplyResult>>({
      ok: false,
      code: 'DATABASE_BUSY',
    })
    api.categoryMembersApply.mockImplementationOnce(() => firstAttempt.promise)
    const onApplied = vi.fn<(result: CategoryMembersApplyResult) => void>()
    const onClose = vi.fn<() => void>()
    const wrapper = await mountPicker({
      mode: 'single',
      members: [MEMBER_A],
      onApplied,
      onClose,
    })

    await checkboxFor(wrapper, CATEGORY_ALPHA).setValue(false)
    await checkboxFor(wrapper, CATEGORY_BETA).setValue(true)
    const applyButton = wrapper.find('.category-btn-primary')
    await applyButton.trigger('click')
    expect(api.categoryMembersApply).toHaveBeenCalledTimes(1)
    expect((applyButton.element as HTMLButtonElement).disabled).toBe(true)
    await applyButton.trigger('click')
    expect(api.categoryMembersApply).toHaveBeenCalledTimes(1)

    firstAttempt.resolve({ ok: false, code: 'DATABASE_BUSY' })
    await flushPromises()
    expect(wrapper.find('.category-dialog-notice-error').exists()).toBe(true)
    expect((checkboxFor(wrapper, CATEGORY_ALPHA).element as HTMLInputElement).checked).toBe(false)
    expect((checkboxFor(wrapper, CATEGORY_BETA).element as HTMLInputElement).checked).toBe(true)
    expect(onApplied).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()

    await wrapper.find('.category-btn-primary').trigger('click')
    await flushPromises()
    expect(api.categoryMembersApply).toHaveBeenCalledTimes(2)
    expect(api.categoryMembersApply.mock.calls[0][0]).toEqual({
      members: [MEMBER_A],
      addCategoryIds: [CATEGORY_BETA],
      removeCategoryIds: [CATEGORY_ALPHA],
    })
    expect(api.categoryMembersApply.mock.calls[1][0]).toEqual({
      members: [MEMBER_A],
      addCategoryIds: [CATEGORY_BETA],
      removeCategoryIds: [CATEGORY_ALPHA],
    })
    expect(api.categoryMembersAdd).not.toHaveBeenCalled()
    expect(api.categoryMembersRemove).not.toHaveBeenCalled()
    expect(onApplied).toHaveBeenCalledTimes(1)
    expect(onApplied).toHaveBeenCalledWith(APPLY_RESULT)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
