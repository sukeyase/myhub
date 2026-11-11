import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, onUnmounted, ref } from 'vue'
import confirmService from '../../utils/ConfirmService'
import notify from '../../utils/NotificationService'
import { useResourceCRUD, type ResourceCRUDConfig } from '../../composables/useResourceCRUD'
import i18n from '../../locales'

interface Resource {
  id: string
  name: string
}

type ResourceCallbacks = Pick<
  ResourceCRUDConfig<Resource>,
  'onAdd' | 'onUpdate' | 'onDelete' | 'onLoad'
>

type ResourceCRUDPublicApi = ReturnType<typeof useResourceCRUD<Resource>>

type ApiOutcome<T> =
  | { status: 'fulfilled'; value: T }
  | { status: 'rejected'; reason: unknown }

interface ObservedPromise<T> {
  terminal: Promise<ApiOutcome<T>>
  wait(): Promise<ApiOutcome<T>>
}

function observePromise<T>(promise: Promise<T>, operation: string): ObservedPromise<T> {
  const terminal: Promise<ApiOutcome<T>> = promise.then(
    value => ({ status: 'fulfilled' as const, value }),
    reason => ({ status: 'rejected' as const, reason }),
  )

  return {
    terminal,
    wait: () => waitForTerminal(terminal, operation),
  }
}

async function waitForTerminal<T>(terminal: Promise<T>, operation: string): Promise<T> {
  let deadline: ReturnType<typeof setTimeout> | undefined

  try {
    const timeout = new Promise<T>((_resolve, reject) => {
      deadline = setTimeout(
        () => reject(new Error(`${operation} did not settle within 1000ms`)),
        1000,
      )
    })
    return await Promise.race([terminal, timeout])
  } finally {
    if (deadline !== undefined) clearTimeout(deadline)
  }
}

function createDeferred<T>() {
  let resolvePromise: (value: T) => void = () => undefined
  let rejectPromise: (reason: Error) => void = () => undefined
  let settled = false

  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = value => resolve(value)
    rejectPromise = reason => reject(reason)
  })

  return {
    promise,
    get settled() {
      return settled
    },
    resolve(value: T) {
      if (settled) return
      settled = true
      resolvePromise(value)
    },
    reject(reason: Error) {
      if (settled) return
      settled = true
      rejectPromise(reason)
    },
  }
}

function createResource(): Resource {
  return { id: 'resource-1', name: '原资源' }
}

function createConfig(callbacks: ResourceCallbacks): ResourceCRUDConfig<Resource> {
  return {
    items: ref<Resource[]>([createResource()]),
    ...callbacks,
    getItemName: resource => resource.name,
    itemType: '资源',
  }
}

function removeRecordConfirmArgs(): [string, string, boolean] {
  return [
    String(i18n.global.t('common.resourceTrash.removeRecordConfirmMessage', { name: '原资源', type: '资源' })),
    String(i18n.global.t('common.resourceTrash.removeRecordConfirmTitle')),
    true,
  ]
}

function removeRecordConfirmEvidence() {
  const [message, title, defaultCancel] = removeRecordConfirmArgs()
  return { message, title, defaultCancel }
}

function removeRecordSuccessToast(): string {
  return `toast:success:${String(i18n.global.t('common.resourceTrash.removeRecordSuccessTitle'))}:${String(i18n.global.t('common.resourceTrash.removeRecordSuccessMessage', { name: '原资源', type: '资源' }))}`
}

function capturePublicState(
  api: ResourceCRUDPublicApi,
  config: ResourceCRUDConfig<Resource>,
) {
  return {
    addDialog: api.showAddDialog.value,
    editDialog: api.showEditDialog.value,
    editForm: api.editForm.value === null ? null : { ...api.editForm.value },
    items: config.items.value.map(resource => ({ ...resource })),
  }
}

function mountCRUDHost(config: ResourceCRUDConfig<Resource>) {
  let api: ResourceCRUDPublicApi | undefined
  const hostUnmounted = vi.fn()
  const hostComponent = defineComponent({
    name: 'ResourceCRUDUnmountTestHost',
    setup() {
      api = useResourceCRUD<Resource>(config)
      onUnmounted(hostUnmounted)
      return () => h('div', { 'data-testid': 'resource-crud-host' })
    },
  })

  const wrapper = mount(hostComponent)
  if (api === undefined) {
    wrapper.unmount()
    throw new Error('The Vue host did not initialize useResourceCRUD')
  }

  let wrapperOwner: typeof wrapper | undefined = wrapper
  return {
    api,
    hostUnmounted,
    async unmount() {
      const owner = wrapperOwner
      if (owner === undefined) return
      wrapperOwner = undefined
      owner.unmount()
      await nextTick()
    },
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useResourceCRUD unmount boundaries', () => {
  it('does not continue late add or edit success and failure effects after the Vue host unmounts', async () => {
    const toastSpy = vi.spyOn(notify, 'toast').mockImplementation(() => undefined)

    const runLateAdd = async (settlement: 'resolve' | 'reject') => {
      const deferred = createDeferred<Resource | null>()
      const onAdd = vi.fn((_data: Partial<Resource>) => deferred.promise)
      const onUpdate = vi.fn(async (_id: string, _updates: Partial<Resource>) => undefined)
      const onDelete = vi.fn(async (_id: string) => undefined)
      const onLoad = vi.fn(async () => undefined)
      const config = createConfig({ onAdd, onUpdate, onDelete, onLoad })
      const host = mountCRUDHost(config)
      let observed: ObservedPromise<void> | undefined

      try {
        host.api.showAddDialogHandler()
        observed = observePromise(
          host.api.handleAddConfirm({ name: '晚到新增' }),
          `late add ${settlement}`,
        )
        expect(onAdd).toHaveBeenCalledWith({ name: '晚到新增' })

        const stateAtUnmount = {
          ...capturePublicState(host.api, config),
          addCalls: onAdd.mock.calls.length,
          updateCalls: onUpdate.mock.calls.length,
          deleteCalls: onDelete.mock.calls.length,
          loadCalls: onLoad.mock.calls.length,
          toastCalls: toastSpy.mock.calls.length,
        }

        await host.unmount()
        expect(host.hostUnmounted).toHaveBeenCalledTimes(1)

        if (settlement === 'resolve') {
          deferred.resolve({ id: 'late-added', name: '晚到新增' })
        } else {
          deferred.reject(new Error('late add rejected'))
        }

        expect((await observed.wait()).status).toBe('fulfilled')
        expect({
          ...capturePublicState(host.api, config),
          addCalls: onAdd.mock.calls.length,
          updateCalls: onUpdate.mock.calls.length,
          deleteCalls: onDelete.mock.calls.length,
          loadCalls: onLoad.mock.calls.length,
          toastCalls: toastSpy.mock.calls.length,
        }).toEqual(stateAtUnmount)
      } finally {
        await host.unmount()
        if (!deferred.settled) deferred.resolve(null)
        if (observed !== undefined) await observed.wait()
      }
    }

    const runLateEdit = async (settlement: 'resolve' | 'reject') => {
      const deferred = createDeferred<void>()
      const onAdd = vi.fn(async (_data: Partial<Resource>) => null)
      const onUpdate = vi.fn((_id: string, _updates: Partial<Resource>) => deferred.promise)
      const onDelete = vi.fn(async (_id: string) => undefined)
      const onLoad = vi.fn(async () => undefined)
      const config = createConfig({ onAdd, onUpdate, onDelete, onLoad })
      const host = mountCRUDHost(config)
      let observed: ObservedPromise<void> | undefined

      try {
        host.api.showEdit(createResource())
        observed = observePromise(
          host.api.handleEditConfirm({ id: 'resource-1', name: '晚到编辑' }),
          `late edit ${settlement}`,
        )
        expect(onUpdate).toHaveBeenCalledWith('resource-1', {
          id: 'resource-1',
          name: '晚到编辑',
        })

        const stateAtUnmount = {
          ...capturePublicState(host.api, config),
          addCalls: onAdd.mock.calls.length,
          updateCalls: onUpdate.mock.calls.length,
          deleteCalls: onDelete.mock.calls.length,
          loadCalls: onLoad.mock.calls.length,
          toastCalls: toastSpy.mock.calls.length,
        }

        await host.unmount()
        expect(host.hostUnmounted).toHaveBeenCalledTimes(1)

        if (settlement === 'resolve') {
          deferred.resolve(undefined)
        } else {
          deferred.reject(new Error('late edit rejected'))
        }

        expect((await observed.wait()).status).toBe('fulfilled')
        expect({
          ...capturePublicState(host.api, config),
          addCalls: onAdd.mock.calls.length,
          updateCalls: onUpdate.mock.calls.length,
          deleteCalls: onDelete.mock.calls.length,
          loadCalls: onLoad.mock.calls.length,
          toastCalls: toastSpy.mock.calls.length,
        }).toEqual(stateAtUnmount)
      } finally {
        await host.unmount()
        if (!deferred.settled) deferred.resolve(undefined)
        if (observed !== undefined) await observed.wait()
      }
    }

    for (const settlement of ['resolve', 'reject'] as const) {
      await runLateAdd(settlement)
    }
    for (const settlement of ['resolve', 'reject'] as const) {
      await runLateEdit(settlement)
    }
  })

  it('does not start a confirmed delete when confirmation resolves after the Vue host unmounts', async () => {
    const confirmation = createDeferred<boolean>()
    const confirmSpy = vi
      .spyOn(confirmService, 'confirm')
      .mockImplementation(() => confirmation.promise)
    const toastSpy = vi.spyOn(notify, 'toast').mockImplementation(() => undefined)
    const onAdd = vi.fn(async (_data: Partial<Resource>) => null)
    const onUpdate = vi.fn(async (_id: string, _updates: Partial<Resource>) => undefined)
    const onDelete = vi.fn(async (_id: string) => undefined)
    const onLoad = vi.fn(async () => undefined)
    const config = createConfig({ onAdd, onUpdate, onDelete, onLoad })
    const host = mountCRUDHost(config)
    const observed = observePromise(host.api.deleteItem(createResource()), 'held delete confirmation')

    try {
      expect(confirmSpy).toHaveBeenCalledWith(...removeRecordConfirmArgs())
      expect(onDelete).not.toHaveBeenCalled()

      const stateAtUnmount = {
        ...capturePublicState(host.api, config),
        addCalls: onAdd.mock.calls.length,
        updateCalls: onUpdate.mock.calls.length,
        deleteCalls: onDelete.mock.calls.length,
        loadCalls: onLoad.mock.calls.length,
        toastCalls: toastSpy.mock.calls.length,
      }

      await host.unmount()
      expect(host.hostUnmounted).toHaveBeenCalledTimes(1)
      confirmation.resolve(true)

      expect((await observed.wait()).status).toBe('fulfilled')
      expect({
        ...capturePublicState(host.api, config),
        addCalls: onAdd.mock.calls.length,
        updateCalls: onUpdate.mock.calls.length,
        deleteCalls: onDelete.mock.calls.length,
        loadCalls: onLoad.mock.calls.length,
        toastCalls: toastSpy.mock.calls.length,
      }).toEqual(stateAtUnmount)
    } finally {
      await host.unmount()
      if (!confirmation.settled) confirmation.resolve(false)
      await observed.wait()
    }
  })

  it('preserves live add, edit, delete, and cancellation behavior', async () => {
    const events: string[] = []
    const onAdd = vi.fn(async (data: Partial<Resource>) => {
      events.push(`add:${data.name ?? ''}`)
      return { id: 'resource-2', name: '新增资源' }
    })
    const onUpdate = vi.fn(async (id: string, updates: Partial<Resource>) => {
      events.push(`update:${id}:${updates.name ?? ''}`)
    })
    const onDelete = vi.fn(async (id: string) => {
      events.push(`delete:${id}`)
    })
    const onLoad = vi.fn(async () => {
      events.push('load')
    })
    const config = createConfig({ onAdd, onUpdate, onDelete, onLoad })
    const toastSpy = vi.spyOn(notify, 'toast').mockImplementation((type, title, message) => {
      events.push(`toast:${type}:${title}:${message}`)
    })
    const confirmSpy = vi
      .spyOn(confirmService, 'confirm')
      .mockImplementationOnce(async () => {
        events.push('confirm:accept')
        return true
      })
      .mockImplementationOnce(async () => {
        events.push('confirm:cancel')
        return false
      })
    const host = mountCRUDHost(config)

    try {
      const addStart = events.length
      host.api.showAddDialogHandler()
      const addObserved = observePromise(
        host.api.handleAddConfirm({ name: '新增资源' }),
        'live add',
      )
      expect((await addObserved.wait()).status).toBe('fulfilled')
      expect(host.api.showAddDialog.value).toBe(false)
      expect(events.slice(addStart)).toEqual([
        'add:新增资源',
        'load',
        'toast:success:添加成功:资源 "新增资源" 已成功添加',
      ])

      const editStart = events.length
      host.api.showEdit(createResource())
      const editObserved = observePromise(
        host.api.handleEditConfirm({ id: 'resource-1', name: '编辑资源' }),
        'live edit',
      )
      expect((await editObserved.wait()).status).toBe('fulfilled')
      expect(host.api.showEditDialog.value).toBe(false)
      expect(host.api.editForm.value).toBeNull()
      expect(events.slice(editStart)).toEqual([
        'update:resource-1:编辑资源',
        'load',
        'toast:success:保存成功:资源信息已更新',
      ])

      const deleteStart = events.length
      const deleteObserved = observePromise(host.api.deleteItem(createResource()), 'live delete')
      expect((await deleteObserved.wait()).status).toBe('fulfilled')
      expect(confirmSpy).toHaveBeenNthCalledWith(1, ...removeRecordConfirmArgs())
      expect(onDelete).toHaveBeenCalledWith('resource-1')
      expect(events.slice(deleteStart)).toEqual([
        'confirm:accept',
        'delete:resource-1',
        'load',
        removeRecordSuccessToast(),
      ])

      const cancelStart = events.length
      const cancelObserved = observePromise(host.api.deleteItem(createResource()), 'live delete cancellation')
      expect((await cancelObserved.wait()).status).toBe('fulfilled')
      expect(confirmSpy).toHaveBeenNthCalledWith(2, ...removeRecordConfirmArgs())
      expect(events.slice(cancelStart)).toEqual(['confirm:cancel'])
      expect(onAdd).toHaveBeenCalledTimes(1)
      expect(onUpdate).toHaveBeenCalledTimes(1)
      expect(onDelete).toHaveBeenCalledTimes(1)
      expect(onLoad).toHaveBeenCalledTimes(3)
      expect(toastSpy).toHaveBeenCalledTimes(3)
    } finally {
      await host.unmount()
    }

    expect(host.hostUnmounted).toHaveBeenCalledTimes(1)
  })
})
describe('useResourceCRUD owner closure and admitted continuations', () => {
  type LifecycleSnapshot = ReturnType<typeof capturePublicState> & {
    addCalls: number
    updateCalls: number
    deleteCalls: number
    loadCalls: number
    confirmCalls: number
    toastCalls: number
    hostUnmountedCalls: number
  }

  type TrackedHost = {
    api: ResourceCRUDPublicApi
    host: ReturnType<typeof mountCRUDHost>
    snapshot(): LifecycleSnapshot
  }

  type EntryObservation = {
    name: string
    before: LifecycleSnapshot
    after: LifecycleSnapshot
  }

  type Settlement = 'resolve' | 'reject'
  type LoadOperation = 'add' | 'edit' | 'delete'
  type DataOperation = 'delete' | 'update'
  type UpdatePayload = Parameters<ResourceCRUDPublicApi['updateResource']>[1]

  type CallEvidence = {
    add: Partial<Resource>[]
    update: Array<{ id: string; updates: Partial<Resource> | UpdatePayload }>
    delete: string[]
    load: number
    confirm: Array<{ message: string; title: string | undefined; defaultCancel: boolean | undefined }>
  }

  it('blocks all eight public CRUD entries after an actual Vue host unmount', async () => {
    const confirmSpy = vi
      .spyOn(confirmService, 'confirm')
      .mockResolvedValue(true)
    const toastSpy = vi.spyOn(notify, 'toast').mockImplementation(() => undefined)
    const trackedHosts: TrackedHost[] = []
    const pending: ObservedPromise<void | false>[] = []
    let entryNames: string[] = []
    let observations: EntryObservation[] = []
    let asyncSettlements: Array<PromiseSettledResult<ApiOutcome<void | false>>> = []
    let cleanupSettlements: Array<PromiseSettledResult<void>> = []
    let drainSettlements: Array<PromiseSettledResult<ApiOutcome<void | false>>> = []

    const createTrackedHost = (): TrackedHost => {
      const onAdd = vi.fn(async (data: Partial<Resource>) => ({
        id: 'resource-2',
        name: data.name ?? '新增资源',
      }))
      const onUpdate = vi.fn(async (_id: string, _updates: Partial<Resource>) => undefined)
      const onDelete = vi.fn(async (_id: string) => undefined)
      const onLoad = vi.fn(async () => undefined)
      const config = createConfig({ onAdd, onUpdate, onDelete, onLoad })
      const host = mountCRUDHost(config)
      const tracked: TrackedHost = {
        api: host.api,
        host,
        snapshot: () => ({
          ...capturePublicState(host.api, config),
          addCalls: onAdd.mock.calls.length,
          updateCalls: onUpdate.mock.calls.length,
          deleteCalls: onDelete.mock.calls.length,
          loadCalls: onLoad.mock.calls.length,
          confirmCalls: confirmSpy.mock.calls.length,
          toastCalls: toastSpy.mock.calls.length,
          hostUnmountedCalls: host.hostUnmounted.mock.calls.length,
        }),
      }
      trackedHosts.push(tracked)
      return tracked
    }

    try {
      const showAdd = createTrackedHost()
      const closeAdd = createTrackedHost()
      closeAdd.api.showAddDialogHandler()
      const showEdit = createTrackedHost()
      const closeEdit = createTrackedHost()
      closeEdit.api.showEdit(createResource())
      const handleAdd = createTrackedHost()
      handleAdd.api.showAddDialogHandler()
      const handleEdit = createTrackedHost()
      handleEdit.api.showEdit(createResource())
      const deleteHost = createTrackedHost()
      const update = createTrackedHost()

      await Promise.all(trackedHosts.map(tracked => tracked.host.unmount()))

      const before = {
        showAdd: showAdd.snapshot(),
        closeAdd: closeAdd.snapshot(),
        showEdit: showEdit.snapshot(),
        closeEdit: closeEdit.snapshot(),
        handleAdd: handleAdd.snapshot(),
        handleEdit: handleEdit.snapshot(),
        delete: deleteHost.snapshot(),
        update: update.snapshot(),
      }

      const syncObservations: EntryObservation[] = []

      showAdd.api.showAddDialogHandler()
      entryNames.push('showAddDialogHandler')
      syncObservations.push({
        name: 'showAddDialogHandler',
        before: before.showAdd,
        after: showAdd.snapshot(),
      })

      closeAdd.api.closeAddDialog()
      entryNames.push('closeAddDialog')
      syncObservations.push({
        name: 'closeAddDialog',
        before: before.closeAdd,
        after: closeAdd.snapshot(),
      })

      showEdit.api.showEdit(createResource())
      entryNames.push('showEdit')
      syncObservations.push({
        name: 'showEdit',
        before: before.showEdit,
        after: showEdit.snapshot(),
      })

      closeEdit.api.closeEdit()
      entryNames.push('closeEdit')
      syncObservations.push({
        name: 'closeEdit',
        before: before.closeEdit,
        after: closeEdit.snapshot(),
      })

      const asyncStarts: Array<{
        name: string
        tracked: TrackedHost
        before: LifecycleSnapshot
        run(): Promise<void | false>
      }> = [
        {
          name: 'handleAddConfirm',
          tracked: handleAdd,
          before: before.handleAdd,
          run: () => handleAdd.api.handleAddConfirm({ name: '晚到新增' }),
        },
        {
          name: 'handleEditConfirm',
          tracked: handleEdit,
          before: before.handleEdit,
          run: () => handleEdit.api.handleEditConfirm({ id: 'resource-1', name: '晚到编辑' }),
        },
        {
          name: 'deleteItem',
          tracked: deleteHost,
          before: before.delete,
          run: () => deleteHost.api.deleteItem(createResource()),
        },
        {
          name: 'updateResource',
          tracked: update,
          before: before.update,
          run: () =>
            update.api.updateResource('resource-1', {
              rating: 5,
              comment: '关闭后调用',
              isFavorite: true,
            }),
        },
      ]
      const asyncCalls = asyncStarts.map(entry => ({
        ...entry,
        observed: observePromise(entry.run(), entry.name),
      }))
      pending.push(...asyncCalls.map(entry => entry.observed))
      entryNames.push(...asyncCalls.map(entry => entry.name))

      asyncSettlements = await Promise.allSettled(
        asyncCalls.map(entry => entry.observed.wait()),
      )
      observations = [
        ...syncObservations,
        ...asyncCalls.map(entry => ({
          name: entry.name,
          before: entry.before,
          after: entry.tracked.snapshot(),
        })),
      ]
    } finally {
      cleanupSettlements = await Promise.allSettled(
        trackedHosts.map(tracked => tracked.host.unmount()),
      )
      drainSettlements = await Promise.allSettled(pending.map(observed => observed.wait()))
    }

    expect(entryNames).toEqual([
      'showAddDialogHandler',
      'closeAddDialog',
      'showEdit',
      'closeEdit',
      'handleAddConfirm',
      'handleEditConfirm',
      'deleteItem',
      'updateResource',
    ])
    expect(observations.map(entry => entry.name)).toEqual(entryNames)
    expect(observations.map(entry => entry.before.hostUnmountedCalls)).toEqual(
      Array(8).fill(1),
    )
    expect(observations.map(entry => entry.after)).toEqual(
      observations.map(entry => entry.before),
    )
    expect(observations.map(entry => entry.before.addDialog)).toEqual([
      false,
      true,
      false,
      false,
      true,
      false,
      false,
      false,
    ])
    expect(observations.map(entry => entry.before.editDialog)).toEqual([
      false,
      false,
      false,
      true,
      false,
      true,
      false,
      false,
    ])
    expect(
      observations.find(entry => entry.name === 'closeEdit')?.before.editForm,
    ).toEqual({ id: 'resource-1', name: '原资源' })
    expect(asyncSettlements.map(result => result.status)).toEqual(
      Array(4).fill('fulfilled'),
    )
    expect(
      asyncSettlements.map(result =>
        result.status === 'fulfilled' ? result.value.status : 'timed-out',
      ),
    ).toEqual(Array(4).fill('fulfilled'))
    expect(cleanupSettlements.map(result => result.status)).toEqual(
      Array(8).fill('fulfilled'),
    )
    expect(drainSettlements.map(result => result.status)).toEqual(
      Array(4).fill('fulfilled'),
    )
  })

  it('keeps admitted add, edit, and delete through late onLoad resolution or rejection', async () => {
    type LoadCaseResult = {
      operation: LoadOperation
      settlement: Settlement
      gateEntered: boolean
      unsettledAtGate: boolean | undefined
      callsAtGate: CallEvidence | undefined
      before: LifecycleSnapshot | undefined
      after: LifecycleSnapshot | undefined
      hostUnmountedCalls: number
      outcome: ApiOutcome<void> | undefined
      executionError: unknown
    }

    const confirmSpy = vi
      .spyOn(confirmService, 'confirm')
      .mockResolvedValue(true)
    const toastSpy = vi.spyOn(notify, 'toast').mockImplementation(() => undefined)
    const results: LoadCaseResult[] = []

    const runCase = async (operation: LoadOperation, settlement: Settlement) => {
      const loadGate = createDeferred<void>()
      const loadEntered = createDeferred<void>()
      const onAdd = vi.fn(async (data: Partial<Resource>) => ({
        id: 'resource-2',
        name: data.name ?? '新增资源',
      }))
      const onUpdate = vi.fn(async (_id: string, _updates: Partial<Resource>) => undefined)
      const onDelete = vi.fn(async (_id: string) => undefined)
      const onLoad = vi.fn(() => {
        loadEntered.resolve(undefined)
        return loadGate.promise
      })
      const config = createConfig({ onAdd, onUpdate, onDelete, onLoad })
      const host = mountCRUDHost(config)
      const confirmCallsBefore = confirmSpy.mock.calls.length
      let observed: ObservedPromise<void> | undefined
      let terminalSettled = false
      const result: LoadCaseResult = {
        operation,
        settlement,
        gateEntered: false,
        unsettledAtGate: undefined,
        callsAtGate: undefined,
        before: undefined,
        after: undefined,
        hostUnmountedCalls: 0,
        outcome: undefined,
        executionError: undefined,
      }
      const snapshot = (): LifecycleSnapshot => ({
        ...capturePublicState(host.api, config),
        addCalls: onAdd.mock.calls.length,
        updateCalls: onUpdate.mock.calls.length,
        deleteCalls: onDelete.mock.calls.length,
        loadCalls: onLoad.mock.calls.length,
        confirmCalls: confirmSpy.mock.calls.length,
        toastCalls: toastSpy.mock.calls.length,
        hostUnmountedCalls: host.hostUnmounted.mock.calls.length,
      })

      try {
        let operationPromise: Promise<void>
        if (operation === 'add') {
          host.api.showAddDialogHandler()
          operationPromise = host.api.handleAddConfirm({ name: '已接纳新增' })
        } else if (operation === 'edit') {
          host.api.showEdit(createResource())
          operationPromise = host.api.handleEditConfirm({
            id: 'resource-1',
            name: '已接纳编辑',
          })
        } else {
          operationPromise = host.api.deleteItem(createResource())
        }

        observed = observePromise(
          operationPromise,
          operation + ' admitted onLoad ' + settlement,
        )
        void observed.terminal.then(() => {
          terminalSettled = true
        })
        await waitForTerminal(
          loadEntered.promise,
          operation + ' onLoad gate entry',
        )
        result.gateEntered = loadEntered.settled
        result.unsettledAtGate = !terminalSettled
        result.callsAtGate = {
          add: onAdd.mock.calls.map(([data]) => ({ ...data })),
          update: onUpdate.mock.calls.map(([id, updates]) => ({
            id,
            updates: { ...updates },
          })),
          delete: onDelete.mock.calls.map(([id]) => id),
          load: onLoad.mock.calls.length,
          confirm: confirmSpy.mock.calls
            .slice(confirmCallsBefore)
            .map(([message, title, defaultCancel]) => ({ message, title, defaultCancel })),
        }

        await host.unmount()
        result.before = snapshot()
        result.hostUnmountedCalls = host.hostUnmounted.mock.calls.length

        if (settlement === 'resolve') {
          loadGate.resolve(undefined)
        } else {
          loadGate.reject(new Error(operation + ' late onLoad rejected'))
        }

        result.outcome = await observed.wait()
        result.after = snapshot()
      } catch (error: unknown) {
        result.executionError = error
      } finally {
        try {
          await host.unmount()
        } catch (error: unknown) {
          result.executionError ??= error
        }
        if (!loadGate.settled) loadGate.resolve(undefined)
        if (observed !== undefined) {
          try {
            const drained = await observed.wait()
            if (result.outcome === undefined) result.outcome = drained
          } catch (error: unknown) {
            result.executionError ??= error
          }
        }
        result.hostUnmountedCalls = host.hostUnmounted.mock.calls.length
      }

      results.push(result)
    }

    for (const operation of ['add', 'edit', 'delete'] as const) {
      for (const settlement of ['resolve', 'reject'] as const) {
        await runCase(operation, settlement)
      }
    }

    const expectedCalls: Record<LoadOperation, CallEvidence> = {
      add: {
        add: [{ name: '已接纳新增' }],
        update: [],
        delete: [],
        load: 1,
        confirm: [],
      },
      edit: {
        add: [],
        update: [
          {
            id: 'resource-1',
            updates: { id: 'resource-1', name: '已接纳编辑' },
          },
        ],
        delete: [],
        load: 1,
        confirm: [],
      },
      delete: {
        add: [],
        update: [],
        delete: ['resource-1'],
        load: 1,
        confirm: [removeRecordConfirmEvidence()],
      },
    }

    expect(results.map(result => result.operation + '-' + result.settlement)).toEqual([
      'add-resolve',
      'add-reject',
      'edit-resolve',
      'edit-reject',
      'delete-resolve',
      'delete-reject',
    ])
    expect(results.map(result => result.executionError === undefined)).toEqual(
      Array(6).fill(true),
    )
    expect(results.map(result => result.gateEntered)).toEqual(Array(6).fill(true))
    expect(results.map(result => result.unsettledAtGate)).toEqual(
      Array(6).fill(true),
    )
    expect(results.map(result => result.callsAtGate)).toEqual(
      results.map(result => expectedCalls[result.operation]),
    )
    expect(results.map(result => result.hostUnmountedCalls)).toEqual(
      Array(6).fill(1),
    )
    expect(results.map(result => result.outcome?.status)).toEqual(
      Array(6).fill('fulfilled'),
    )
    expect(
      results.map(result =>
        result.outcome?.status === 'fulfilled' ? result.outcome.value : 'rejected',
      ),
    ).toEqual(Array(6).fill(undefined))
    expect(results.map(result => result.after)).toEqual(
      results.map(result => result.before),
    )
  })

  it('finishes admitted delete and update work without late UI effects after unmount', async () => {
    type DataCaseResult = {
      operation: DataOperation
      settlement: Settlement
      gateEntered: boolean
      unsettledAtGate: boolean | undefined
      callsAtGate: CallEvidence | undefined
      before: LifecycleSnapshot | undefined
      after: LifecycleSnapshot | undefined
      hostUnmountedCalls: number
      outcome: ApiOutcome<void | false> | undefined
      rejectionIdentityPreserved: boolean | undefined
      executionError: unknown
    }

    const confirmSpy = vi
      .spyOn(confirmService, 'confirm')
      .mockResolvedValue(true)
    const toastSpy = vi.spyOn(notify, 'toast').mockImplementation(() => undefined)
    const updatePayload: UpdatePayload = {
      rating: 5,
      comment: '已接纳更新',
      isFavorite: true,
    }
    const results: DataCaseResult[] = []

    const runCase = async (operation: DataOperation, settlement: Settlement) => {
      const operationGate = createDeferred<void>()
      const callbackEntered = createDeferred<void>()
      const onAdd = vi.fn(async (_data: Partial<Resource>) => null)
      const onUpdate = vi.fn((_id: string, _updates: Partial<Resource>) => {
        if (operation === 'update') {
          callbackEntered.resolve(undefined)
          return operationGate.promise
        }
        return Promise.resolve()
      })
      const onDelete = vi.fn((_id: string) => {
        if (operation === 'delete') {
          callbackEntered.resolve(undefined)
          return operationGate.promise
        }
        return Promise.resolve()
      })
      const onLoad = vi.fn(async () => undefined)
      const config = createConfig({ onAdd, onUpdate, onDelete, onLoad })
      const host = mountCRUDHost(config)
      const confirmCallsBefore = confirmSpy.mock.calls.length
      const toastCallsBefore = toastSpy.mock.calls.length
      let observed: ObservedPromise<void | false> | undefined
      let terminalSettled = false
      const result: DataCaseResult = {
        operation,
        settlement,
        gateEntered: false,
        unsettledAtGate: undefined,
        callsAtGate: undefined,
        before: undefined,
        after: undefined,
        hostUnmountedCalls: 0,
        outcome: undefined,
        rejectionIdentityPreserved: undefined,
        executionError: undefined,
      }
      const snapshot = (): LifecycleSnapshot => ({
        ...capturePublicState(host.api, config),
        addCalls: onAdd.mock.calls.length,
        updateCalls: onUpdate.mock.calls.length,
        deleteCalls: onDelete.mock.calls.length,
        loadCalls: onLoad.mock.calls.length,
        confirmCalls: confirmSpy.mock.calls.length,
        toastCalls: toastSpy.mock.calls.length,
        hostUnmountedCalls: host.hostUnmounted.mock.calls.length,
      })

      try {
        const operationPromise =
          operation === 'delete'
            ? host.api.deleteItem(createResource())
            : host.api.updateResource('resource-1', updatePayload)
        observed = observePromise(
          operationPromise,
          operation + ' admitted callback ' + settlement,
        )
        void observed.terminal.then(() => {
          terminalSettled = true
        })
        await waitForTerminal(
          callbackEntered.promise,
          operation + ' callback gate entry',
        )
        result.gateEntered = callbackEntered.settled
        result.unsettledAtGate = !terminalSettled
        result.callsAtGate = {
          add: onAdd.mock.calls.map(([data]) => ({ ...data })),
          update: onUpdate.mock.calls.map(([id, updates]) => ({
            id,
            updates: { ...updates },
          })),
          delete: onDelete.mock.calls.map(([id]) => id),
          load: onLoad.mock.calls.length,
          confirm: confirmSpy.mock.calls
            .slice(confirmCallsBefore)
            .map(([message, title, defaultCancel]) => ({ message, title, defaultCancel })),
        }

        await host.unmount()
        result.before = snapshot()
        result.hostUnmountedCalls = host.hostUnmounted.mock.calls.length

        let operationError: Error | undefined
        if (settlement === 'resolve') {
          operationGate.resolve(undefined)
        } else {
          operationError = new Error(operation + ' late callback rejected')
          operationGate.reject(operationError)
        }

        result.outcome = await observed.wait()
        if (operation === 'update' && settlement === 'reject') {
          result.rejectionIdentityPreserved =
            result.outcome.status === 'rejected' &&
            result.outcome.reason === operationError
        }
        result.after = snapshot()
      } catch (error: unknown) {
        result.executionError = error
      } finally {
        try {
          await host.unmount()
        } catch (error: unknown) {
          result.executionError ??= error
        }
        if (!operationGate.settled) operationGate.resolve(undefined)
        if (observed !== undefined) {
          try {
            const drained = await observed.wait()
            if (result.outcome === undefined) result.outcome = drained
          } catch (error: unknown) {
            result.executionError ??= error
          }
        }
        result.hostUnmountedCalls = host.hostUnmounted.mock.calls.length
      }

      results.push(result)
    }

    for (const operation of ['delete', 'update'] as const) {
      for (const settlement of ['resolve', 'reject'] as const) {
        await runCase(operation, settlement)
      }
    }

    const expectedCalls: Record<DataOperation, CallEvidence> = {
      delete: {
        add: [],
        update: [],
        delete: ['resource-1'],
        load: 0,
        confirm: [removeRecordConfirmEvidence()],
      },
      update: {
        add: [],
        update: [{ id: 'resource-1', updates: updatePayload }],
        delete: [],
        load: 0,
        confirm: [],
      },
    }

    expect(results.map(result => result.operation + '-' + result.settlement)).toEqual([
      'delete-resolve',
      'delete-reject',
      'update-resolve',
      'update-reject',
    ])
    expect(results.map(result => result.executionError === undefined)).toEqual(
      Array(4).fill(true),
    )
    expect(results.map(result => result.gateEntered)).toEqual(Array(4).fill(true))
    expect(results.map(result => result.unsettledAtGate)).toEqual(
      Array(4).fill(true),
    )
    expect(results.map(result => result.callsAtGate)).toEqual(
      results.map(result => expectedCalls[result.operation]),
    )
    expect(results.map(result => result.hostUnmountedCalls)).toEqual(
      Array(4).fill(1),
    )
    expect(results.map(result => result.outcome?.status)).toEqual([
      'fulfilled',
      'fulfilled',
      'fulfilled',
      'rejected',
    ])
    expect(
      results.map(result =>
        result.outcome?.status === 'fulfilled' ? result.outcome.value : undefined,
      ),
    ).toEqual(Array(4).fill(undefined))
    expect(
      results.find(
        result => result.operation === 'update' && result.settlement === 'reject',
      )?.rejectionIdentityPreserved,
    ).toBe(true)
    expect(results.map(result => result.after)).toEqual(
      results.map(result => result.before),
    )
  })
})

describe('useResourceCRUD caller presentation generation', () => {
  type Operation = 'add' | 'edit'
  type Settlement = 'resolve' | 'reject'
  type CapturePresentationGuard = NonNullable<
    ResourceCRUDConfig<Resource>['capturePresentationGuard']
  >

  function createCallerPresentationProbe(generation: { value: number }) {
    let captureCount = 0
    let capturedPredicate: (() => boolean) | undefined
    const capturePresentationGuard: CapturePresentationGuard = () => {
      captureCount += 1
      const capturedGeneration = generation.value
      const predicate = () => generation.value === capturedGeneration
      capturedPredicate = predicate
      return predicate
    }

    return {
      capturePresentationGuard,
      get captureCount() {
        return captureCount
      },
      get predicate() {
        return capturedPredicate
      },
    }
  }

  function createPresentationConfig(
    callbacks: ResourceCallbacks,
    capturePresentationGuard: CapturePresentationGuard,
  ) {
    return Object.assign(createConfig(callbacks), { capturePresentationGuard })
  }

  it('suppresses late add and edit effects after caller generation changes while the Vue host stays mounted', async () => {
    const toastSpy = vi.spyOn(notify, 'toast').mockImplementation(() => undefined)
    const consoleErrorSpy = vi.spyOn(console, 'error')

    const runCase = async (operation: Operation, settlement: Settlement) => {
      const addGate = createDeferred<Resource | null>()
      const editGate = createDeferred<void>()
      const callbackEntered = createDeferred<void>()
      const generation = { value: 0 }
      const probe = createCallerPresentationProbe(generation)
      let captureCountAtCallbackEntry = 0
      const addPayload = { name: '迟到新增' }
      const editPayload = { id: 'resource-1', name: '迟到编辑' }
      const callbackError = new Error(`late ${operation} ${settlement} rejection`)
      const onAdd = vi.fn((_data: Partial<Resource>) => {
        if (operation !== 'add') return Promise.resolve(null)
        captureCountAtCallbackEntry = probe.captureCount
        callbackEntered.resolve(undefined)
        return addGate.promise
      })
      const onUpdate = vi.fn((_id: string, _updates: Partial<Resource>) => {
        if (operation !== 'edit') return Promise.resolve()
        captureCountAtCallbackEntry = probe.captureCount
        callbackEntered.resolve(undefined)
        return editGate.promise
      })
      const onDelete = vi.fn(async (_id: string) => undefined)
      const onLoad = vi.fn(async () => undefined)
      const config = createPresentationConfig(
        { onAdd, onUpdate, onDelete, onLoad },
        probe.capturePresentationGuard,
      )
      const itemsRef = config.items
      const host = mountCRUDHost(config)
      const toastCallsBefore = toastSpy.mock.calls.length
      const consoleCallsBefore = consoleErrorSpy.mock.calls.length
      let observed: ObservedPromise<void> | undefined

      try {
        let operationPromise: Promise<void>
        if (operation === 'add') {
          host.api.showAddDialogHandler()
          operationPromise = host.api.handleAddConfirm(addPayload)
        } else {
          host.api.showEdit(createResource())
          operationPromise = host.api.handleEditConfirm(editPayload)
        }
        observed = observePromise(operationPromise, `late ${operation} ${settlement}`)
        await waitForTerminal(callbackEntered.promise, `${operation} callback entry`)

        expect(captureCountAtCallbackEntry).toBe(1)
        expect(probe.captureCount).toBe(1)
        expect(probe.predicate?.()).toBe(true)
        expect(operation === 'add' ? addGate.settled : editGate.settled).toBe(false)
        expect(host.hostUnmounted).not.toHaveBeenCalled()
        if (operation === 'add') {
          expect(onAdd).toHaveBeenCalledTimes(1)
          expect(onAdd).toHaveBeenCalledWith(addPayload)
          expect(onUpdate).not.toHaveBeenCalled()
        } else {
          expect(onUpdate).toHaveBeenCalledTimes(1)
          expect(onUpdate).toHaveBeenCalledWith('resource-1', editPayload)
          expect(onAdd).not.toHaveBeenCalled()
        }

        const stateAtGate = capturePublicState(host.api, config)
        generation.value += 1
        expect(probe.predicate?.()).toBe(false)
        expect(host.hostUnmounted).not.toHaveBeenCalled()

        if (operation === 'add') {
          if (settlement === 'resolve') {
            addGate.resolve({ id: 'late-added', name: '迟到新增' })
          } else {
            addGate.reject(callbackError)
          }
        } else if (settlement === 'resolve') {
          editGate.resolve(undefined)
        } else {
          editGate.reject(callbackError)
        }

        expect(await observed.wait()).toEqual({ status: 'fulfilled', value: undefined })
        expect(capturePublicState(host.api, config)).toEqual(stateAtGate)
        expect(config.items).toBe(itemsRef)
        expect(onLoad).not.toHaveBeenCalled()
        expect(toastSpy.mock.calls.slice(toastCallsBefore)).toHaveLength(0)
        expect(host.hostUnmounted).not.toHaveBeenCalled()

        const lateConsoleCalls = consoleErrorSpy.mock.calls.slice(consoleCallsBefore)
        if (settlement === 'reject') {
          expect(lateConsoleCalls.some(args => args.includes(callbackError))).toBe(true)
        } else {
          expect(lateConsoleCalls).toHaveLength(0)
        }
      } finally {
        await host.unmount()
        if (!addGate.settled) addGate.resolve(null)
        if (!editGate.settled) editGate.resolve(undefined)
        if (observed !== undefined) await observed.wait()
      }
    }

    for (const operation of ['add', 'edit'] as const) {
      for (const settlement of ['resolve', 'reject'] as const) {
        await runCase(operation, settlement)
      }
    }
  })

  it('preserves normal add and edit success and rejection behavior while caller generation stays current', async () => {
    const toastSpy = vi.spyOn(notify, 'toast').mockImplementation(() => undefined)
    const consoleErrorSpy = vi.spyOn(console, 'error')

    const runCase = async (operation: Operation, settlement: Settlement) => {
      const addGate = createDeferred<Resource | null>()
      const editGate = createDeferred<void>()
      const callbackEntered = createDeferred<void>()
      const generation = { value: 0 }
      const probe = createCallerPresentationProbe(generation)
      let captureCountAtCallbackEntry = 0
      const addPayload = { name: '控制新增' }
      const editPayload = { id: 'resource-1', name: '控制编辑' }
      const callbackError = new Error(`control ${operation} rejection`)
      const onAdd = vi.fn((_data: Partial<Resource>) => {
        captureCountAtCallbackEntry = probe.captureCount
        callbackEntered.resolve(undefined)
        return addGate.promise
      })
      const onUpdate = vi.fn((_id: string, _updates: Partial<Resource>) => {
        captureCountAtCallbackEntry = probe.captureCount
        callbackEntered.resolve(undefined)
        return editGate.promise
      })
      const onDelete = vi.fn(async (_id: string) => undefined)
      const onLoad = vi.fn(async () => undefined)
      const config = createPresentationConfig(
        { onAdd, onUpdate, onDelete, onLoad },
        probe.capturePresentationGuard,
      )
      const host = mountCRUDHost(config)
      const toastCallsBefore = toastSpy.mock.calls.length
      const consoleCallsBefore = consoleErrorSpy.mock.calls.length
      let observed: ObservedPromise<void> | undefined

      try {
        let operationPromise: Promise<void>
        if (operation === 'add') {
          host.api.showAddDialogHandler()
          operationPromise = host.api.handleAddConfirm(addPayload)
        } else {
          host.api.showEdit(createResource())
          operationPromise = host.api.handleEditConfirm(editPayload)
        }
        observed = observePromise(operationPromise, `current ${operation} ${settlement}`)
        await waitForTerminal(callbackEntered.promise, `${operation} callback entry`)

        expect(captureCountAtCallbackEntry).toBe(1)
        expect(probe.captureCount).toBe(1)
        expect(probe.predicate?.()).toBe(true)
        expect(host.hostUnmounted).not.toHaveBeenCalled()
        if (operation === 'add') {
          expect(onAdd).toHaveBeenCalledTimes(1)
          expect(onAdd).toHaveBeenCalledWith(addPayload)
          expect(onUpdate).not.toHaveBeenCalled()
        } else {
          expect(onUpdate).toHaveBeenCalledTimes(1)
          expect(onUpdate).toHaveBeenCalledWith('resource-1', editPayload)
          expect(onAdd).not.toHaveBeenCalled()
        }
        const stateAtGate = capturePublicState(host.api, config)

        expect(operation === 'add' ? addGate.settled : editGate.settled).toBe(false)
        if (operation === 'add') {
          if (settlement === 'resolve') {
            addGate.resolve({ id: 'resource-2', name: '控制新增' })
          } else {
            addGate.reject(callbackError)
          }
        } else if (settlement === 'resolve') {
          editGate.resolve(undefined)
        } else {
          editGate.reject(callbackError)
        }

        expect(await observed.wait()).toEqual({ status: 'fulfilled', value: undefined })
        expect(probe.predicate?.()).toBe(true)
        expect(host.hostUnmounted).not.toHaveBeenCalled()

        const newToastCalls = toastSpy.mock.calls.slice(toastCallsBefore)
        const newConsoleCalls = consoleErrorSpy.mock.calls.slice(consoleCallsBefore)
        if (settlement === 'resolve') {
          expect(onLoad).toHaveBeenCalledTimes(1)
          expect(newConsoleCalls).toHaveLength(0)
          if (operation === 'add') {
            expect(newToastCalls).toEqual([
              ['success', '添加成功', '资源 "控制新增" 已成功添加'],
            ])
            expect(host.api.showAddDialog.value).toBe(false)
            expect(capturePublicState(host.api, config).items).toEqual(stateAtGate.items)
          } else {
            expect(newToastCalls).toEqual([
              ['success', '保存成功', '资源信息已更新'],
            ])
            expect(host.api.showEditDialog.value).toBe(false)
            expect(host.api.editForm.value).toBeNull()
            expect(capturePublicState(host.api, config).items).toEqual(stateAtGate.items)
          }
        } else {
          expect(onLoad).not.toHaveBeenCalled()
          expect(newToastCalls).toHaveLength(1)
          expect(newToastCalls[0][0]).toBe('error')
          expect(newToastCalls[0][1]).toMatch(
            operation === 'add' ? /添加.*失败/ : /(保存|更新).*失败/,
          )
          expect(newToastCalls[0][2]).toEqual(expect.any(String))
          expect((newToastCalls[0][2] ?? '').length).toBeGreaterThan(0)
          expect(newConsoleCalls.some(args => args.includes(callbackError))).toBe(true)
          expect(capturePublicState(host.api, config)).toEqual(stateAtGate)
        }
      } finally {
        await host.unmount()
        if (!addGate.settled) addGate.resolve(null)
        if (!editGate.settled) editGate.resolve(undefined)
        if (observed !== undefined) await observed.wait()
      }
    }

    for (const operation of ['add', 'edit'] as const) {
      for (const settlement of ['resolve', 'reject'] as const) {
        await runCase(operation, settlement)
      }
    }
  })
})
