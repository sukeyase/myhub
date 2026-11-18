import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { getCurrentLanguage, setLanguage } from '../locales'
import CategoryDeleteConfirmDialog from '../components/category/CategoryDeleteConfirmDialog.vue'
import type { CategoryDeleteResult, CategoryRecord } from '../types/category'

type ElectronApi = NonNullable<Window['electronAPI']>
type CategoryDeleteApi = ElectronApi['categoryDelete']
type DeleteEnvelope = Awaited<ReturnType<CategoryDeleteApi>>
type GuardedDeleteApi = Pick<
  ElectronApi,
  | 'categoryDelete'
  | 'sqliteDeleteResource'
  | 'deleteFile'
  | 'deleteDirectory'
  | 'folderDelete'
  | 'categoryMembersRemove'
  | 'categoryMembersApply'
  | 'sqliteSavePageResources'
>
type DialogEvent = 'close' | 'confirmed' | 'conflict'

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: Error): void
}

interface DialogMount {
  wrapper: VueWrapper
  host: HTMLDivElement
}

function deferred<T>(): Deferred<T> {
  let settleResolve!: (value: T) => void
  let settleReject!: (reason: Error) => void
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    settleResolve = resolve
    settleReject = (reason) => reject(reason)
  })

  return {
    promise,
    resolve(value) {
      if (settled) return
      settled = true
      settleResolve(value)
    },
    reject(reason) {
      if (settled) return
      settled = true
      settleReject(reason)
    },
  }
}

function customCategory(id: string, displayName: string, version: number): CategoryRecord {
  return {
    id,
    kind: 'custom',
    displayName,
    icon: '',
    color: '',
    description: '',
    allowedResourceTypes: [],
    parentId: null,
    sortOrder: 11,
    isHidden: false,
    version,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

function deleteSuccess(data: CategoryDeleteResult = {
  removedMembers: 7,
  removedPending: 1,
  promotedChildren: 2,
}): DeleteEnvelope {
  return { ok: true, data: { ...data } }
}

function createApi() {
  return {
    categoryDelete: vi.fn<CategoryDeleteApi>(async () => deleteSuccess()),
    sqliteDeleteResource: vi.fn<ElectronApi['sqliteDeleteResource']>(async () => ({ ok: true })),
    deleteFile: vi.fn<ElectronApi['deleteFile']>(async () => ({ success: true })),
    deleteDirectory: vi.fn<ElectronApi['deleteDirectory']>(async () => ({ success: true })),
    folderDelete: vi.fn<ElectronApi['folderDelete']>(async () => ({ ok: true })),
    categoryMembersRemove: vi.fn<ElectronApi['categoryMembersRemove']>(async () => ({
      ok: true,
      data: { removedCount: 0, missingCount: 0 },
    })),
    categoryMembersApply: vi.fn<ElectronApi['categoryMembersApply']>(async () => ({
      ok: true,
      data: { addedCount: 0, duplicateCount: 0, removedCount: 0, missingCount: 0, byCategory: {} },
    })),
    sqliteSavePageResources: vi.fn<ElectronApi['sqliteSavePageResources']>(async () => ({ ok: true })),
  } satisfies GuardedDeleteApi
}

function installElectronApi(api: GuardedDeleteApi): void {
  const currentDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (currentDescriptor && !currentDescriptor.configurable) {
    if (!('value' in currentDescriptor) || !currentDescriptor.writable) {
      throw new Error('The existing electronAPI property cannot be safely stubbed')
    }
    Object.defineProperty(window, 'electronAPI', { value: api })
    return
  }

  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: currentDescriptor?.enumerable ?? true,
    writable: true,
    value: api,
  })
}

function mountDialog(
  category: CategoryRecord,
  memberCount = 7,
  childrenCount: number | null = 2,
): DialogMount {
  const host = document.createElement('div')
  document.body.append(host)
  try {
    const wrapper = mount(CategoryDeleteConfirmDialog, {
      props: { visible: true, category, memberCount, childrenCount },
      attachTo: host,
    })
    return { wrapper, host }
  } catch (error) {
    host.remove()
    throw error
  }
}

function acknowledgement(wrapper: VueWrapper): HTMLInputElement {
  const input = wrapper.get('input[type="checkbox"]').element
  if (!(input instanceof HTMLInputElement)) {
    throw new Error('The public acknowledgement control is not an input')
  }
  return input
}

async function cancelAndReopen(wrapper: VueWrapper, nextCategory: CategoryRecord): Promise<void> {
  await wrapper.get('.category-dialog-footer .category-btn:not(.category-btn-danger)').trigger('click')
  expect(wrapper.emitted('close')).toHaveLength(1)

  await wrapper.setProps({ visible: false })
  expect(wrapper.find('.category-delete-dialog').exists()).toBe(false)
  await wrapper.setProps({ visible: true, category: nextCategory, memberCount: 2, childrenCount: 0 })
  expect(wrapper.find('.category-delete-dialog').exists()).toBe(true)
  expect(wrapper.text()).toContain(nextCategory.displayName)
}

function eventCount(wrapper: VueWrapper, event: DialogEvent): number {
  return wrapper.emitted(event)?.length ?? 0
}

function expectNoResourceOrFileDeletion(api: GuardedDeleteApi): void {
  expect(api.sqliteDeleteResource).not.toHaveBeenCalled()
  expect(api.deleteFile).not.toHaveBeenCalled()
  expect(api.deleteDirectory).not.toHaveBeenCalled()
  expect(api.folderDelete).not.toHaveBeenCalled()
  expect(api.categoryMembersRemove).not.toHaveBeenCalled()
  expect(api.categoryMembersApply).not.toHaveBeenCalled()
  expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
}

async function drainAndUnmount(
  mounted: DialogMount | undefined,
  requests: Deferred<DeleteEnvelope>[],
): Promise<void> {
  for (const request of requests) request.resolve(deleteSuccess())
  try {
    await flushPromises()
  } finally {
    if (mounted) {
      try {
        mounted.wrapper.unmount()
      } finally {
        mounted.host.remove()
      }
    }
  }
}

let originalElectronApiDescriptor: PropertyDescriptor | undefined
let originalLanguage = 'zh-CN'
let originalSavedLanguage: string | null = null
let originalDocumentLanguage = ''

beforeEach(() => {
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  originalLanguage = getCurrentLanguage()
  originalSavedLanguage = localStorage.getItem('app-language')
  originalDocumentLanguage = document.documentElement.lang
  setLanguage('zh-CN')
})

afterEach(() => {
  try {
    if (originalElectronApiDescriptor) {
      Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'electronAPI')
    }
  } finally {
    try {
      setLanguage(originalLanguage)
      if (originalSavedLanguage === null) localStorage.removeItem('app-language')
      else localStorage.setItem('app-language', originalSavedLanguage)
      document.documentElement.lang = originalDocumentLanguage
    } finally {
      vi.restoreAllMocks()
    }
  }
})

describe('CategoryDeleteConfirmDialog presentation-session races', () => {
  it('ignores A success after cancel and reopen, then submits B with B identity and version', async () => {
    const api = createApi()
    installElectronApi(api)
    const categoryA = customCategory('custom-1710000000000-aaaaaaaa', '待删分类 A', 11)
    const categoryB = customCategory('custom-1710000000001-bbbbbbbb', '待删分类 B', 21)
    const responseA = deferred<DeleteEnvelope>()
    const responseB = deferred<DeleteEnvelope>()
    api.categoryDelete
      .mockImplementationOnce(() => responseA.promise)
      .mockImplementationOnce(() => responseB.promise)
    let mounted: DialogMount | undefined

    try {
      mounted = mountDialog(categoryA)
      const { wrapper } = mounted
      await wrapper.get('input[type="checkbox"]').setValue(true)
      await wrapper.get('.category-btn-danger').trigger('click')
      expect(api.categoryDelete).toHaveBeenCalledTimes(1)
      expect(api.categoryDelete).toHaveBeenNthCalledWith(1, { categoryId: categoryA.id, expectedVersion: categoryA.version })

      await cancelAndReopen(wrapper, categoryB)
      expect(acknowledgement(wrapper).checked).toBe(false)
      const closeCountForB = wrapper.emitted('close')?.length ?? 0

      responseA.resolve(deleteSuccess({ removedMembers: 4, removedPending: 1, promotedChildren: 3 }))
      await flushPromises()

      expect(wrapper.emitted('confirmed')).toBeUndefined()
      expect(wrapper.emitted('conflict')).toBeUndefined()
      expect(wrapper.emitted('close')).toHaveLength(closeCountForB)
      expect(acknowledgement(wrapper).checked).toBe(false)

      await wrapper.get('input[type="checkbox"]').setValue(true)
      await wrapper.get('.category-btn-danger').trigger('click')
      expect(api.categoryDelete).toHaveBeenCalledTimes(2)
      expect(api.categoryDelete).toHaveBeenNthCalledWith(2, { categoryId: categoryB.id, expectedVersion: categoryB.version })

      responseB.resolve(deleteSuccess({ removedMembers: 2, removedPending: 0, promotedChildren: 0 }))
      await flushPromises()

      expect(wrapper.emitted('confirmed')).toEqual([[
        { removedMembers: 2, removedPending: 0, promotedChildren: 0 },
      ]])
      expect(wrapper.emitted('close')).toHaveLength(closeCountForB + 1)
      expectNoResourceOrFileDeletion(api)
    } finally {
      await drainAndUnmount(mounted, [responseA, responseB])
    }
  })

  it('does not deliver A version conflict or close to reopened B, and preserves B acknowledgement', async () => {
    const api = createApi()
    installElectronApi(api)
    const categoryA = customCategory('custom-1710000000000-aaaaaaaa', '待删分类 A', 11)
    const categoryB = customCategory('custom-1710000000001-bbbbbbbb', '待删分类 B', 21)
    const responseA = deferred<DeleteEnvelope>()
    api.categoryDelete.mockImplementationOnce(() => responseA.promise)
    let mounted: DialogMount | undefined

    try {
      mounted = mountDialog(categoryA)
      const { wrapper } = mounted
      await wrapper.get('input[type="checkbox"]').setValue(true)
      await wrapper.get('.category-btn-danger').trigger('click')
      await cancelAndReopen(wrapper, categoryB)
      await wrapper.get('input[type="checkbox"]').setValue(true)
      const closeCountForB = eventCount(wrapper, 'close')
      const conflictCountForB = eventCount(wrapper, 'conflict')

      responseA.resolve({ ok: false, code: 'VERSION_CONFLICT' })
      await flushPromises()

      expect(eventCount(wrapper, 'conflict')).toBe(conflictCountForB)
      expect(eventCount(wrapper, 'close')).toBe(closeCountForB)
      expect(acknowledgement(wrapper).checked).toBe(true)
      expect(api.categoryDelete).toHaveBeenCalledTimes(1)
      expectNoResourceOrFileDeletion(api)
    } finally {
      await drainAndUnmount(mounted, [responseA])
    }
  })

  it('keeps B pending when A rejects late, blocks duplicate B submit, then accepts B success', async () => {
    const api = createApi()
    installElectronApi(api)
    const categoryA = customCategory('custom-1710000000000-aaaaaaaa', '待删分类 A', 11)
    const categoryB = customCategory('custom-1710000000001-bbbbbbbb', '待删分类 B', 21)
    const responseA = deferred<DeleteEnvelope>()
    const responseB = deferred<DeleteEnvelope>()
    api.categoryDelete
      .mockImplementationOnce(() => responseA.promise)
      .mockImplementationOnce(() => responseB.promise)
    let mounted: DialogMount | undefined

    try {
      mounted = mountDialog(categoryA)
      const { wrapper } = mounted
      await wrapper.get('input[type="checkbox"]').setValue(true)
      await wrapper.get('.category-btn-danger').trigger('click')
      await cancelAndReopen(wrapper, categoryB)
      await wrapper.get('input[type="checkbox"]').setValue(true)
      await wrapper.get('.category-btn-danger').trigger('click')

      expect(api.categoryDelete).toHaveBeenCalledTimes(2)
      expect(api.categoryDelete).toHaveBeenNthCalledWith(1, { categoryId: categoryA.id, expectedVersion: categoryA.version })
      expect(api.categoryDelete).toHaveBeenNthCalledWith(2, { categoryId: categoryB.id, expectedVersion: categoryB.version })
      const confirmButton = wrapper.get('.category-btn-danger')
      expect(confirmButton.attributes('disabled')).toBeDefined()
      await confirmButton.trigger('click')
      expect(api.categoryDelete).toHaveBeenCalledTimes(2)

      responseA.reject(new Error('A request failed after B was submitted'))
      await flushPromises()

      expect(wrapper.find('.category-dialog-notice-error').exists()).toBe(false)
      expect(confirmButton.attributes('disabled')).toBeDefined()
      await confirmButton.trigger('click')
      expect(api.categoryDelete).toHaveBeenCalledTimes(2)
      expect(acknowledgement(wrapper).checked).toBe(true)

      responseB.resolve(deleteSuccess({ removedMembers: 2, removedPending: 1, promotedChildren: 1 }))
      await flushPromises()

      expect(wrapper.emitted('confirmed')).toEqual([[
        { removedMembers: 2, removedPending: 1, promotedChildren: 1 },
      ]])
      expect(wrapper.emitted('close')).toHaveLength(2)
      expectNoResourceOrFileDeletion(api)
    } finally {
      await drainAndUnmount(mounted, [responseA, responseB])
    }
  })

  it('accepts a complete three-integer success once and never calls resource or file deletion APIs', async () => {
    const api = createApi()
    installElectronApi(api)
    const category = customCategory('custom-1710000000000-aaaaaaaa', '待删分类 A', 11)
    const response = deferred<DeleteEnvelope>()
    api.categoryDelete.mockImplementationOnce(() => response.promise)
    let mounted: DialogMount | undefined

    try {
      mounted = mountDialog(category, 8, 5)
      const { wrapper } = mounted
      const confirmButton = wrapper.get('.category-btn-danger')
      expect(confirmButton.attributes('disabled')).toBeDefined()
      await wrapper.get('input[type="checkbox"]').setValue(true)
      await confirmButton.trigger('click')

      expect(api.categoryDelete).toHaveBeenCalledTimes(1)
      expect(api.categoryDelete).toHaveBeenCalledWith({ categoryId: category.id, expectedVersion: category.version })
      expect(confirmButton.attributes('disabled')).toBeDefined()
      await confirmButton.trigger('click')
      expect(api.categoryDelete).toHaveBeenCalledTimes(1)

      response.resolve(deleteSuccess({ removedMembers: 8, removedPending: 3, promotedChildren: 5 }))
      await flushPromises()

      expect(wrapper.emitted('confirmed')).toEqual([[
        { removedMembers: 8, removedPending: 3, promotedChildren: 5 },
      ]])
      expect(wrapper.emitted('close')).toHaveLength(1)
      expect(wrapper.emitted('conflict')).toBeUndefined()
      expectNoResourceOrFileDeletion(api)
    } finally {
      await drainAndUnmount(mounted, [response])
    }
  })

  it('fails closed for ok:true without promotedChildren and keeps the current dialog open', async () => {
    const api = createApi()
    installElectronApi(api)
    const category = customCategory('custom-1710000000000-aaaaaaaa', '待删分类 A', 11)
    const response = deferred<DeleteEnvelope>()
    api.categoryDelete.mockImplementationOnce(() => response.promise)
    let mounted: DialogMount | undefined

    try {
      mounted = mountDialog(category)
      const { wrapper } = mounted
      await wrapper.get('input[type="checkbox"]').setValue(true)
      await wrapper.get('.category-btn-danger').trigger('click')
      expect(api.categoryDelete).toHaveBeenCalledTimes(1)
      expect(api.categoryDelete).toHaveBeenCalledWith({ categoryId: category.id, expectedVersion: category.version })

      const malformed = deleteSuccess({ removedMembers: 7, removedPending: 1, promotedChildren: 2 })
      if (!malformed.data) throw new Error('The malformed fixture requires an envelope data object')
      Reflect.deleteProperty(malformed.data, 'promotedChildren')
      response.resolve(malformed)
      await flushPromises()

      expect(wrapper.find('.category-delete-dialog').exists()).toBe(true)
      expect(wrapper.find('.category-dialog-notice-error').text()).toContain('分类操作失败，请稍后重试')
      expect(wrapper.emitted('confirmed')).toBeUndefined()
      expect(wrapper.emitted('close')).toBeUndefined()
      expect(wrapper.emitted('conflict')).toBeUndefined()
      expect(acknowledgement(wrapper).checked).toBe(true)
      expectNoResourceOrFileDeletion(api)
    } finally {
      await drainAndUnmount(mounted, [response])
    }
  })
})
