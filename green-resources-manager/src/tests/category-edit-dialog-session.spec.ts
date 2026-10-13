import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import i18n from '../locales'
import CategoryEditDialog from '../components/category/CategoryEditDialog.vue'
import confirmService from '../utils/ConfirmService'
import type {
  CategoryCreateInput,
  CategoryEnvelope,
  CategoryGetResult,
  CategoryRecord,
  CategoryUpdateInput,
} from '../types/category'

vi.mock('../utils/ConfirmService', () => ({
  default: { confirm: vi.fn(async () => true) },
}))

type CategoryResponse = CategoryEnvelope<{ category: CategoryRecord }>
type CategoryApi = Pick<
  NonNullable<Window['electronAPI']>,
  'categoryCreate' | 'categoryUpdate' | 'categoryGet'
>

interface DialogProps {
  visible?: boolean
  mode?: 'create' | 'edit'
  category?: CategoryRecord | null
  categories?: CategoryRecord[]
  onClose?: () => void
}

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason?: unknown): void
  release(): void
}

const confirmMock = vi.mocked(confirmService.confirm)
const mountedWrappers = new Set<VueWrapper>()
const mountHosts: HTMLDivElement[] = []
const deferredReleases: Array<() => void> = []
const ownedRestorers: Array<() => void> = []
let previousElectronApiDescriptor: PropertyDescriptor | undefined

function category(
  id: string,
  displayName: string,
  version: number,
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
    sortOrder: 0,
    isHidden: false,
    version,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function failure<T>(code: CategoryEnvelope<T>['code'] = 'DATABASE_ERROR'): CategoryEnvelope<T> {
  return { ok: false, code }
}

function success(record: CategoryRecord): CategoryResponse {
  return { ok: true, data: { category: record } }
}

function createDeferred<T>(fallback: T): Deferred<T> {
  let resolvePromise!: (value: T | PromiseLike<T>) => void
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
  const release = (): void => resolve(fallback)
  deferredReleases.push(release)
  return { promise, resolve, reject, release }
}

function createApi() {
  return {
    categoryCreate: vi.fn<CategoryApi['categoryCreate']>(async (_input: CategoryCreateInput) => failure<{ category: CategoryRecord }>()),
    categoryUpdate: vi.fn<CategoryApi['categoryUpdate']>(async (_input: CategoryUpdateInput) => failure<{ category: CategoryRecord }>()),
    categoryGet: vi.fn<CategoryApi['categoryGet']>(async (_input: { categoryId: string }) => failure<CategoryGetResult>()),
  }
}

function installCategoryApi(api: CategoryApi): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })
}

function mountDialog(props: DialogProps = {}): VueWrapper {
  const host = document.createElement('div')
  host.className = 'category-edit-dialog-session-test-host'
  document.body.append(host)
  mountHosts.push(host)

  const wrapper = mount(CategoryEditDialog, {
    attachTo: host,
    props: {
      visible: true,
      mode: 'create',
      category: null,
      ...props,
    },
  })
  mountedWrappers.add(wrapper)
  return wrapper
}

function unmountDialog(wrapper: VueWrapper): void {
  mountedWrappers.delete(wrapper)
  wrapper.unmount()
}

function nameInput(wrapper: VueWrapper) {
  return wrapper.get<HTMLInputElement>('.category-dialog-body > label.category-field input[type="text"]')
}

function iconInput(wrapper: VueWrapper) {
  return wrapper.get<HTMLInputElement>('.category-icon-picker__custom input')
}

function closeButton(wrapper: VueWrapper) {
  return wrapper.get('.category-dialog-footer .category-btn:not(.category-btn-primary)')
}

function ownConsoleWarnSpy(): void {
  const spy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  ownedRestorers.push(() => spy.mockRestore())
}

beforeEach(() => {
  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  confirmMock.mockReset()
  confirmMock.mockResolvedValue(true)
})

afterEach(async () => {
  const cleanupFailures: unknown[] = []
  for (const wrapper of [...mountedWrappers]) {
    mountedWrappers.delete(wrapper)
    try {
      wrapper.unmount()
    } catch (error) {
      cleanupFailures.push(error)
    }
  }

  for (const release of deferredReleases.splice(0)) release()
  try {
    await flushPromises()
  } finally {
    for (const restore of ownedRestorers.splice(0).reverse()) restore()
    for (const host of mountHosts.splice(0)) host.remove()
    if (previousElectronApiDescriptor) {
      Object.defineProperty(window, 'electronAPI', previousElectronApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
    previousElectronApiDescriptor = undefined
    confirmMock.mockReset()
  }

  if (cleanupFailures.length > 0) throw cleanupFailures[0]
})

describe('CategoryEditDialog mounted session isolation', () => {
  it('ignores a late create success after close and reopen, then saves the current draft once', async () => {
    const oldRecord = category('created-a', '创建 A', 1)
    const currentRecord = category('created-b', '创建 B', 1)
    const oldSave = createDeferred(failure<{ category: CategoryRecord }>())
    const api = createApi()
    api.categoryCreate
      .mockImplementationOnce(() => oldSave.promise)
      .mockImplementationOnce(async () => success(currentRecord))
    installCategoryApi(api)

    const wrapper = mountDialog()
    await nameInput(wrapper).setValue('创建 A')
    await wrapper.get('.category-btn-primary').trigger('click')
    expect(api.categoryCreate).toHaveBeenCalledTimes(1)

    await closeButton(wrapper).trigger('click')
    await flushPromises()
    expect(wrapper.emitted('close')).toHaveLength(1)
    await wrapper.setProps({ visible: false })
    await wrapper.setProps({ visible: true })
    await nameInput(wrapper).setValue('创建 B')

    oldSave.resolve(success(oldRecord))
    await flushPromises()

    expect(wrapper.find('.category-dialog-overlay').exists()).toBe(true)
    expect(nameInput(wrapper).element.value).toBe('创建 B')
    expect(wrapper.emitted('saved')).toBeUndefined()
    expect(wrapper.emitted('close')).toHaveLength(1)

    await wrapper.get('.category-btn-primary').trigger('click')
    await flushPromises()
    expect(api.categoryCreate).toHaveBeenCalledTimes(2)
    expect(api.categoryCreate.mock.calls[1]?.[0].displayName).toBe('创建 B')
    expect(wrapper.emitted('saved')).toEqual([[currentRecord]])
    expect(wrapper.emitted('close')).toHaveLength(2)
  })

  it('ignores a rejected edit from the previous identity and submits the reopened identity and version', async () => {
    const editA = category('category-a', '分类 A', 4, { icon: 'software' })
    const editB = category('category-b', '分类 B', 17, { icon: 'bookmark' })
    const oldSave = createDeferred(failure<{ category: CategoryRecord }>())
    const api = createApi()
    api.categoryUpdate
      .mockImplementationOnce(() => oldSave.promise)
      .mockImplementationOnce(async () => success(editB))
    installCategoryApi(api)
    ownConsoleWarnSpy()

    const wrapper = mountDialog({ mode: 'edit', category: editA })
    await nameInput(wrapper).setValue('分类 A 草稿')
    await wrapper.get('.category-btn-primary').trigger('click')
    expect(api.categoryUpdate).toHaveBeenCalledTimes(1)

    await closeButton(wrapper).trigger('click')
    await flushPromises()
    await wrapper.setProps({ visible: false })
    await wrapper.setProps({ category: editB })
    await wrapper.setProps({ visible: true })

    oldSave.reject(new Error('controlled category update rejection'))
    await flushPromises()

    expect(wrapper.find('.category-dialog-overlay').exists()).toBe(true)
    expect(nameInput(wrapper).element.value).toBe('分类 B')
    expect(iconInput(wrapper).element.value).toBe('bookmark')
    expect(wrapper.find('.category-dialog-notice-error').exists()).toBe(false)
    expect(wrapper.emitted('conflict')).toBeUndefined()
    expect(wrapper.emitted('close')).toHaveLength(1)

    await wrapper.get('.category-btn-primary').trigger('click')
    await flushPromises()
    expect(api.categoryUpdate).toHaveBeenCalledTimes(2)
    expect(api.categoryUpdate.mock.calls[1]?.[0]).toMatchObject({
      categoryId: editB.id,
      expectedVersion: editB.version,
      updates: {
        displayName: editB.displayName,
        icon: editB.icon,
      },
    })
    expect(wrapper.emitted('saved')).toEqual([[editB]])
    expect(wrapper.emitted('close')).toHaveLength(2)
  })

  it('does not apply an old conflict refresh to a newly opened category', async () => {
    const editA = category('category-a-conflict', '分类 A', 6)
    const editB = category('category-b-conflict', '分类 B', 23, { icon: 'bookmark' })
    const savedB = category(editB.id, '分类 B 当前草稿', editB.version, { icon: editB.icon })
    const oldFreshRecord = category(editA.id, '分类 A fresh', 91)
    const oldRead = createDeferred<CategoryEnvelope<CategoryGetResult>>(failure<CategoryGetResult>())
    const api = createApi()
    api.categoryUpdate
      .mockResolvedValueOnce({ ok: false, code: 'VERSION_CONFLICT' })
      .mockImplementationOnce(async () => success(savedB))
    api.categoryGet.mockImplementationOnce(() => oldRead.promise)
    installCategoryApi(api)

    const wrapper = mountDialog({ mode: 'edit', category: editA })
    await nameInput(wrapper).setValue('分类 A 草稿')
    await wrapper.get('.category-btn-primary').trigger('click')
    await flushPromises()
    expect(api.categoryGet).toHaveBeenCalledTimes(1)
    expect(api.categoryGet.mock.calls[0]?.[0].categoryId).toBe(editA.id)

    await closeButton(wrapper).trigger('click')
    await flushPromises()
    await wrapper.setProps({ visible: false })
    await wrapper.setProps({ category: editB })
    await wrapper.setProps({ visible: true })
    await nameInput(wrapper).setValue('分类 B 当前草稿')

    oldRead.resolve({
      ok: true,
      data: { category: oldFreshRecord, ancestors: [] },
    })
    await flushPromises()

    expect(wrapper.find('.category-dialog-overlay').exists()).toBe(true)
    expect(nameInput(wrapper).element.value).toBe('分类 B 当前草稿')
    expect(iconInput(wrapper).element.value).toBe('bookmark')
    expect(wrapper.emitted('conflict')).toBeUndefined()
    expect(wrapper.emitted('close')).toHaveLength(1)

    await wrapper.get('.category-btn-primary').trigger('click')
    await flushPromises()
    expect(api.categoryUpdate).toHaveBeenCalledTimes(2)
    expect(api.categoryUpdate.mock.calls[1]?.[0]).toMatchObject({
      categoryId: editB.id,
      expectedVersion: editB.version,
      updates: { displayName: '分类 B 当前草稿', icon: editB.icon },
    })
    expect(api.categoryGet).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('saved')).toEqual([[savedB]])
    expect(wrapper.emitted('close')).toHaveLength(2)
  })

  it('ignores an old discard confirmation while preserving current cancel, confirm, and unmount behavior', async () => {
    const editA = category('category-confirm-a', '确认分类 A', 2)
    const editB = category('category-confirm-b', '确认分类 B', 8)
    const oldConfirmation = createDeferred(false)
    const unmountConfirmation = createDeferred(false)
    const externalCloseListener = vi.fn()
    confirmMock
      .mockImplementationOnce(() => oldConfirmation.promise)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
      .mockImplementationOnce(() => unmountConfirmation.promise)
    installCategoryApi(createApi())

    const wrapper = mountDialog({ mode: 'edit', category: editA, onClose: externalCloseListener })
    await nameInput(wrapper).setValue('确认分类 A 草稿')
    await closeButton(wrapper).trigger('click')
    expect(confirmMock).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('close')).toBeUndefined()

    await wrapper.setProps({ visible: false })
    await wrapper.setProps({ category: editB })
    await wrapper.setProps({ visible: true })
    await nameInput(wrapper).setValue('确认分类 B 草稿')

    oldConfirmation.resolve(true)
    await flushPromises()
    expect(wrapper.find('.category-dialog-overlay').exists()).toBe(true)
    expect(nameInput(wrapper).element.value).toBe('确认分类 B 草稿')
    expect(wrapper.emitted('close')).toBeUndefined()

    await closeButton(wrapper).trigger('click')
    await flushPromises()
    expect(confirmMock).toHaveBeenCalledTimes(2)
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.find('.category-dialog-overlay').exists()).toBe(true)

    await closeButton(wrapper).trigger('click')
    await flushPromises()
    expect(confirmMock).toHaveBeenCalledTimes(3)
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(externalCloseListener).toHaveBeenCalledTimes(1)

    await nameInput(wrapper).setValue('确认分类 B 更新草稿')
    await closeButton(wrapper).trigger('click')
    expect(confirmMock).toHaveBeenCalledTimes(4)
    const closeCallsBeforeUnmount = externalCloseListener.mock.calls.length
    unmountDialog(wrapper)
    unmountConfirmation.resolve(true)
    await flushPromises()
    expect(externalCloseListener).toHaveBeenCalledTimes(closeCallsBeforeUnmount)
  })

  it('sends one current create payload on rapid clicks and emits one success while pending disables save', async () => {
    const parent = category('custom-1700000000000-deadbeef', '父分类', 1)
    const created = category('created-current', '当前创建', 1, {
      icon: 'bookmark',
      parentId: parent.id,
      allowedResourceTypes: ['games', 'video'],
    })
    const pendingSave = createDeferred(failure<{ category: CategoryRecord }>())
    const api = createApi()
    api.categoryCreate.mockImplementationOnce(() => pendingSave.promise)
    installCategoryApi(api)

    const wrapper = mountDialog({ categories: [parent] })
    await nameInput(wrapper).setValue('当前创建')

    const bookmarkLabel = String(i18n.global.t('categories.iconPicker.choices.bookmark'))
    const bookmarkChoice = wrapper.findAll('.category-icon-picker__choice').find(
      (choice) => choice.find('.category-icon-picker__choice-label').text() === bookmarkLabel,
    )
    if (!bookmarkChoice) throw new Error('The real bookmark icon choice was not rendered')
    await bookmarkChoice.trigger('click')
    await wrapper.get('[data-testid="category-edit-parent-field"] select').setValue(parent.id)
    await wrapper.get<HTMLInputElement>('input[type="checkbox"][value="games"]').setValue(true)
    await wrapper.get<HTMLInputElement>('input[type="checkbox"][value="video"]').setValue(true)

    const saveButton = wrapper.get<HTMLButtonElement>('.category-btn-primary').element
    const click = (): void => {
      saveButton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    }
    click()
    click()
    await flushPromises()

    expect(api.categoryCreate).toHaveBeenCalledTimes(1)
    const createInput = api.categoryCreate.mock.calls[0]?.[0]
    if (!createInput) throw new Error('The current create request was not recorded')
    expect(createInput).toMatchObject({
      displayName: '当前创建',
      icon: 'bookmark',
      parentId: parent.id,
      allowedResourceTypes: ['games', 'video'],
    })
    if (!createInput.allowedResourceTypes) throw new Error('The create resource types were omitted')
    expect(Object.getPrototypeOf(createInput.allowedResourceTypes)).toBe(Array.prototype)
    expect(() => structuredClone(createInput.allowedResourceTypes)).not.toThrow()
    expect(wrapper.get('.category-btn-primary').attributes('disabled')).toBeDefined()

    pendingSave.resolve(success(created))
    await flushPromises()
    expect(wrapper.emitted('saved')).toEqual([[created]])
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(api.categoryCreate).toHaveBeenCalledTimes(1)
  })
})
