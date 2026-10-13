import { defineComponent, h, nextTick, ref } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SettingFilePicker from '../../components/settings/SettingFilePicker.vue'

type ExitResult = { ok: true } | { ok: false; code: string }

interface SettingFilePickerExitApi {
  prepareExit(attemptId: string): Promise<ExitResult>
  commitExit(attemptId: string): Promise<ExitResult>
  abortExit(attemptId: string): ExitResult
}

type SaveDataDirectoryResult = {
  success: boolean
  directory?: string
  error?: string
} | null

type PickerType = 'file' | 'directory' | 'screenshots' | 'saveData' | 'executable' | 'image'

type Deferred<T> = {
  promise: Promise<T>
  readonly settled: boolean
  resolve(value: T): void
  reject(reason?: unknown): void
}

type ParentObservation = {
  modelValue: string
  eventOrder: string[]
  browsePayloads: unknown[]
}

type MountedPicker = {
  wrapper: VueWrapper
  picker: VueWrapper
  root: HTMLDivElement
  parent: ParentObservation
  mounted: boolean
}

type SavedDescriptor = {
  target: object
  key: PropertyKey
  descriptor: PropertyDescriptor | undefined
}

type OriginalWindowState = {
  electronApi: SavedDescriptor
  alerts: SavedDescriptor[]
}

type ObservedPromise<T> = {
  promise: Promise<T>
  state: { settled: boolean; value?: T; rejection?: unknown }
}

const initialValue = 'owned initial picker value'
const ownedMounts: MountedPicker[] = []
const ownedDeferreds: Deferred<SaveDataDirectoryResult>[] = []
let originalWindowState: OriginalWindowState | null = null

function createDeferred(): Deferred<SaveDataDirectoryResult> {
  let resolvePromise!: (value: SaveDataDirectoryResult | PromiseLike<SaveDataDirectoryResult>) => void
  let rejectPromise!: (reason?: unknown) => void
  let settled = false
  const promise = new Promise<SaveDataDirectoryResult>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  const deferred: Deferred<SaveDataDirectoryResult> = {
    promise,
    get settled() {
      return settled
    },
    resolve(value) {
      if (settled) return
      settled = true
      resolvePromise(value)
    },
    reject(reason) {
      if (settled) return
      settled = true
      rejectPromise(reason)
    },
  }
  ownedDeferreds.push(deferred)
  return deferred
}

function createSetSaveDataDirectory(requests: Deferred<SaveDataDirectoryResult>[]) {
  let nextRequest = 0
  const unexpectedRequest: Promise<SaveDataDirectoryResult> = Promise.resolve({
    success: false,
    error: 'unexpected extra saveData request',
  })
  return vi.fn(() => {
    const request = requests[nextRequest]
    nextRequest += 1
    return request?.promise ?? unexpectedRequest
  })
}

function saveDescriptor(target: object, key: PropertyKey): SavedDescriptor {
  return { target, key, descriptor: Object.getOwnPropertyDescriptor(target, key) }
}

function installExternalBoundaries(
  setSaveDataDirectory: () => Promise<SaveDataDirectoryResult>,
): ReturnType<typeof vi.fn> {
  if (originalWindowState) throw new Error('External boundaries are already installed for this test')

  const alertTargets = Array.from(new Set<object>([window, globalThis]))
  originalWindowState = {
    electronApi: saveDescriptor(window, 'electronAPI'),
    alerts: alertTargets.map(target => saveDescriptor(target, 'alert')),
  }

  const alertMock = vi.fn(() => undefined)
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: { setSaveDataDirectory },
  })
  for (const target of alertTargets) {
    Object.defineProperty(target, 'alert', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: alertMock,
    })
  }
  return alertMock
}

function restoreDescriptor(saved: SavedDescriptor): void {
  if (saved.descriptor) Object.defineProperty(saved.target, saved.key, saved.descriptor)
  else Reflect.deleteProperty(saved.target, saved.key)
}

function mountPicker(title: string, pickerType: PickerType = 'saveData'): MountedPicker {
  const root = document.createElement('div')
  document.body.append(root)
  const parent: ParentObservation = {
    modelValue: initialValue,
    eventOrder: [],
    browsePayloads: [],
  }
  const modelValue = ref(initialValue)
  const Harness = defineComponent({
    name: 'SettingFilePickerExitOwnerHarness',
    setup() {
      const onUpdateModelValue = (value: string) => {
        parent.eventOrder.push('update:modelValue')
        parent.modelValue = value
        modelValue.value = value
      }
      const onBrowse = (payload: unknown) => {
        parent.eventOrder.push('browse')
        parent.browsePayloads.push(payload)
      }
      return () => h(SettingFilePicker, {
        title,
        modelValue: modelValue.value,
        pickerType,
        'onUpdate:modelValue': onUpdateModelValue,
        onBrowse,
      })
    },
  })

  let wrapper: VueWrapper
  try {
    wrapper = mount(Harness, { attachTo: root })
  } catch (error) {
    root.remove()
    throw error
  }
  const mounted: MountedPicker = {
    wrapper,
    picker: wrapper.findComponent(SettingFilePicker),
    root,
    parent,
    mounted: true,
  }
  ownedMounts.push(mounted)
  return mounted
}

function unmountPicker(mounted: MountedPicker): void {
  if (!mounted.mounted) return
  mounted.mounted = false
  const index = ownedMounts.indexOf(mounted)
  if (index >= 0) ownedMounts.splice(index, 1)
  try {
    mounted.wrapper.unmount()
  } finally {
    mounted.root.remove()
  }
}

async function clickActualBrowseButton(mounted: MountedPicker): Promise<void> {
  await nextTick()
  await mounted.wrapper.get('button.btn-browse').trigger('click')
}

function isSettingFilePickerExitApi(value: unknown): value is SettingFilePickerExitApi {
  if (typeof value !== 'object' || value === null) return false
  return 'prepareExit' in value && typeof value.prepareExit === 'function'
    && 'commitExit' in value && typeof value.commitExit === 'function'
    && 'abortExit' in value && typeof value.abortExit === 'function'
}

function requireExitApi(mounted: MountedPicker): SettingFilePickerExitApi {
  const publicInstance: unknown = mounted.picker.vm
  if (!isSettingFilePickerExitApi(publicInstance)) {
    throw new Error('SettingFilePicker does not expose prepareExit, commitExit, and abortExit')
  }
  return publicInstance
}

function observe<T>(promise: Promise<T>): ObservedPromise<T> {
  const state: ObservedPromise<T>['state'] = { settled: false }
  void promise.then(
    value => {
      state.settled = true
      state.value = value
    },
    rejection => {
      state.settled = true
      state.rejection = rejection
    },
  )
  return { promise, state }
}

function expectNoSelectionEvents(mounted: MountedPicker): void {
  expect(mounted.picker.emitted('update:modelValue')).toBeUndefined()
  expect(mounted.picker.emitted('browse')).toBeUndefined()
  expect(mounted.parent.eventOrder).toEqual([])
  expect(mounted.parent.browsePayloads).toEqual([])
}

function readVisibleValue(mounted: MountedPicker): string {
  const input = mounted.wrapper.get('input.setting-input').element
  if (!(input instanceof HTMLInputElement)) throw new Error('Picker value control is not an input')
  return input.value
}

async function resolveAndDrain<T>(deferred: Deferred<T>, value: T): Promise<void> {
  deferred.resolve(value)
  await deferred.promise
  await flushPromises()
}

async function rejectAndDrain<T>(deferred: Deferred<T>, reason: unknown): Promise<void> {
  deferred.reject(reason)
  await deferred.promise.catch(() => undefined)
  await flushPromises()
}

afterEach(async () => {
  let cleanupFailed = false
  let cleanupError: unknown
  const recordCleanupFailure = (error: unknown) => {
    if (cleanupFailed) return
    cleanupFailed = true
    cleanupError = error
  }

  for (const mounted of ownedMounts.splice(0).reverse()) {
    try {
      unmountPicker(mounted)
    } catch (error) {
      recordCleanupFailure(error)
    }
  }

  const deferreds = ownedDeferreds.splice(0)
  for (const deferred of deferreds) {
    if (!deferred.settled) {
      deferred.resolve({ success: false, error: 'afterEach fixture release' })
    }
  }
  try {
    await Promise.all(deferreds.map(deferred => deferred.promise.then(() => undefined, () => undefined)))
    await flushPromises()
  } catch (error) {
    recordCleanupFailure(error)
  }

  if (originalWindowState) {
    for (const saved of [originalWindowState.electronApi, ...originalWindowState.alerts.slice().reverse()]) {
      try {
        restoreDescriptor(saved)
      } catch (error) {
        recordCleanupFailure(error)
      }
    }
    originalWindowState = null
  }

  if (cleanupFailed) throw cleanupError
})

describe('SettingFilePicker saveData exit owner contract', () => {
  it('waits for an accepted browse, publishes the returned path, and commits without a second IPC', async () => {
    const saveDataResult = createDeferred()
    const setSaveDataDirectory = createSetSaveDataDirectory([saveDataResult])
    const alertMock = installExternalBoundaries(setSaveDataDirectory)
    const picker = mountPicker('held browse success')

    await clickActualBrowseButton(picker)
    expect(setSaveDataDirectory).toHaveBeenCalledTimes(1)
    expect(setSaveDataDirectory.mock.calls).toEqual([[]])

    const api = requireExitApi(picker)
    const preparing = observe(api.prepareExit('picker-success'))
    const readiness = preparing.promise.then(result => {
      picker.parent.eventOrder.push('prepare:ready')
      return result
    })
    await flushPromises()

    expect(preparing.state.settled).toBe(false)
    expectNoSelectionEvents(picker)
    expect(alertMock).not.toHaveBeenCalled()

    const result = { success: true, directory: 'owned saveData directory success' }
    await resolveAndDrain(saveDataResult, result)
    await expect(readiness).resolves.toEqual({ ok: true })

    expect(picker.parent.eventOrder).toEqual(['update:modelValue', 'browse', 'prepare:ready'])
    expect(picker.parent.modelValue).toBe(result.directory)
    expect(readVisibleValue(picker)).toBe(result.directory)
    expect(picker.picker.emitted('update:modelValue')).toEqual([[result.directory]])
    expect(picker.picker.emitted('browse')).toEqual([[{ type: 'saveData', result }]])
    expect(picker.parent.browsePayloads).toEqual([{ type: 'saveData', result }])

    await expect(api.commitExit('picker-success')).resolves.toEqual({ ok: true })
    expect(setSaveDataDirectory).toHaveBeenCalledTimes(1)
    expect(setSaveDataDirectory.mock.calls).toEqual([[]])
    expect(alertMock).not.toHaveBeenCalled()
  })

  it('keeps cancel, false, and rejection as no-selection live controls with the existing feedback', async () => {
    const canceled = createDeferred()
    const falseResult = createDeferred()
    const rejected = createDeferred()
    const setSaveDataDirectory = createSetSaveDataDirectory([canceled, falseResult, rejected])
    const alertMock = installExternalBoundaries(setSaveDataDirectory)

    const cancelPicker = mountPicker('cancel control')
    await clickActualBrowseButton(cancelPicker)
    await resolveAndDrain(canceled, null)
    expect(setSaveDataDirectory).toHaveBeenCalledTimes(1)
    expectNoSelectionEvents(cancelPicker)
    expect(cancelPicker.parent.modelValue).toBe(initialValue)
    expect(alertMock).not.toHaveBeenCalled()

    const falsePicker = mountPicker('false control')
    await clickActualBrowseButton(falsePicker)
    await resolveAndDrain(falseResult, { success: false, error: 'controlled false result' })
    expect(setSaveDataDirectory).toHaveBeenCalledTimes(2)
    expectNoSelectionEvents(falsePicker)
    expect(falsePicker.parent.modelValue).toBe(initialValue)
    expect(alertMock).toHaveBeenCalledTimes(1)
    expect(alertMock).toHaveBeenNthCalledWith(1, '设置存档目录失败: controlled false result')

    const rejectionPicker = mountPicker('rejection control')
    await clickActualBrowseButton(rejectionPicker)
    await rejectAndDrain(rejected, new Error('controlled rejection'))
    expect(setSaveDataDirectory).toHaveBeenCalledTimes(3)
    expect(setSaveDataDirectory.mock.calls).toEqual([[], [], []])
    expectNoSelectionEvents(rejectionPicker)
    expect(rejectionPicker.parent.modelValue).toBe(initialValue)
    expect(alertMock).toHaveBeenCalledTimes(2)
    expect(alertMock).toHaveBeenNthCalledWith(2, '选择失败: controlled rejection')
  })

  it('coalesces same-ID preparation, freezes a second browse, and commits the original operation only', async () => {
    const saveDataResult = createDeferred()
    const setSaveDataDirectory = createSetSaveDataDirectory([saveDataResult])
    const alertMock = installExternalBoundaries(setSaveDataDirectory)
    const picker = mountPicker('same ID coalescing')

    await clickActualBrowseButton(picker)
    expect(setSaveDataDirectory).toHaveBeenCalledTimes(1)
    const api = requireExitApi(picker)
    const firstPrepare = api.prepareExit('picker-coalesced')
    const samePrepare = api.prepareExit('picker-coalesced')
    expect(samePrepare).toBe(firstPrepare)
    const preparing = observe(firstPrepare)
    const readiness = preparing.promise.then(result => {
      picker.parent.eventOrder.push('prepare:ready')
      return result
    })
    await flushPromises()

    expect(preparing.state.settled).toBe(false)
    await clickActualBrowseButton(picker)
    await flushPromises()
    expect(setSaveDataDirectory).toHaveBeenCalledTimes(1)
    expectNoSelectionEvents(picker)

    const result = { success: true, directory: 'owned coalesced directory' }
    await resolveAndDrain(saveDataResult, result)
    await expect(readiness).resolves.toEqual({ ok: true })
    expect(picker.parent.eventOrder).toEqual(['update:modelValue', 'browse', 'prepare:ready'])
    expect(picker.parent.modelValue).toBe(result.directory)
    expect(picker.picker.emitted('browse')).toEqual([[{ type: 'saveData', result }]])

    await expect(api.commitExit('picker-coalesced')).resolves.toEqual({ ok: true })
    expect(setSaveDataDirectory).toHaveBeenCalledTimes(1)
    expect(setSaveDataDirectory.mock.calls).toEqual([[]])
    expect(alertMock).not.toHaveBeenCalled()
  })

  it('fails held false, rejected, and malformed results, then allows a fresh successful ID after abort', async () => {
    const falseAttempt = createDeferred()
    const falseRetry = createDeferred()
    const rejectedAttempt = createDeferred()
    const rejectedRetry = createDeferred()
    const malformedAttempt = createDeferred()
    const malformedRetry = createDeferred()
    const setSaveDataDirectory = createSetSaveDataDirectory([
      falseAttempt,
      falseRetry,
      rejectedAttempt,
      rejectedRetry,
      malformedAttempt,
      malformedRetry,
    ])
    const alertMock = installExternalBoundaries(setSaveDataDirectory)

    const falsePicker = mountPicker('false then retry')
    await clickActualBrowseButton(falsePicker)
    const falseApi = requireExitApi(falsePicker)
    const falsePrepare = observe(falseApi.prepareExit('false-attempt'))
    await flushPromises()
    expect(falsePrepare.state.settled).toBe(false)
    await resolveAndDrain(falseAttempt, { success: false, error: 'held false result' })
    await expect(falsePrepare.promise).resolves.toEqual({ ok: false, code: 'EXIT_OPERATION_FAILED' })
    expectNoSelectionEvents(falsePicker)
    expect(alertMock).toHaveBeenCalledTimes(1)
    expect(alertMock).toHaveBeenNthCalledWith(1, '设置存档目录失败: held false result')
    expect(falseApi.abortExit('false-attempt')).toEqual({ ok: true })
    await expect(falseApi.prepareExit('false-attempt'))
      .resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })

    await clickActualBrowseButton(falsePicker)
    const falseRetryPrepare = observe(falseApi.prepareExit('false-retry'))
    await flushPromises()
    expect(falseRetryPrepare.state.settled).toBe(false)
    expectNoSelectionEvents(falsePicker)
    const falseRetryResult = { success: true, directory: 'owned successful retry after false' }
    await resolveAndDrain(falseRetry, falseRetryResult)
    await expect(falseRetryPrepare.promise).resolves.toEqual({ ok: true })
    expect(falsePicker.parent.modelValue).toBe(falseRetryResult.directory)
    expect(falsePicker.picker.emitted('browse'))
      .toEqual([[{ type: 'saveData', result: falseRetryResult }]])
    expect(alertMock).toHaveBeenCalledTimes(1)

    const rejectedPicker = mountPicker('rejection then retry')
    await clickActualBrowseButton(rejectedPicker)
    const rejectedApi = requireExitApi(rejectedPicker)
    const rejectedPrepare = observe(rejectedApi.prepareExit('rejected-attempt'))
    await flushPromises()
    expect(rejectedPrepare.state.settled).toBe(false)
    await rejectAndDrain(rejectedAttempt, new Error('held rejection'))
    await expect(rejectedPrepare.promise).resolves.toEqual({ ok: false, code: 'EXIT_OPERATION_FAILED' })
    expectNoSelectionEvents(rejectedPicker)
    expect(alertMock).toHaveBeenCalledTimes(2)
    expect(alertMock).toHaveBeenNthCalledWith(2, '选择失败: held rejection')
    expect(rejectedApi.abortExit('rejected-attempt')).toEqual({ ok: true })
    await expect(rejectedApi.prepareExit('rejected-attempt'))
      .resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })

    await clickActualBrowseButton(rejectedPicker)
    const rejectedRetryPrepare = observe(rejectedApi.prepareExit('rejected-retry'))
    await flushPromises()
    expect(rejectedRetryPrepare.state.settled).toBe(false)
    expectNoSelectionEvents(rejectedPicker)
    const rejectedRetryResult = { success: true, directory: 'owned successful retry after rejection' }
    await resolveAndDrain(rejectedRetry, rejectedRetryResult)
    await expect(rejectedRetryPrepare.promise).resolves.toEqual({ ok: true })
    expect(rejectedPicker.parent.modelValue).toBe(rejectedRetryResult.directory)
    expect(rejectedPicker.picker.emitted('browse'))
      .toEqual([[{ type: 'saveData', result: rejectedRetryResult }]])
    expect(alertMock).toHaveBeenCalledTimes(2)

    const malformedPicker = mountPicker('malformed success then retry')
    await clickActualBrowseButton(malformedPicker)
    const malformedApi = requireExitApi(malformedPicker)
    const malformedPrepare = observe(malformedApi.prepareExit('malformed-attempt'))
    await flushPromises()
    expect(malformedPrepare.state.settled).toBe(false)
    await resolveAndDrain(malformedAttempt, { success: true })
    await expect(malformedPrepare.promise).resolves.toEqual({ ok: false, code: 'EXIT_OPERATION_FAILED' })
    expectNoSelectionEvents(malformedPicker)
    expect(malformedPicker.parent.modelValue).toBe(initialValue)
    expect(malformedApi.abortExit('malformed-attempt')).toEqual({ ok: true })

    await clickActualBrowseButton(malformedPicker)
    const malformedRetryPrepare = observe(malformedApi.prepareExit('malformed-retry'))
    await flushPromises()
    expect(malformedRetryPrepare.state.settled).toBe(false)
    expectNoSelectionEvents(malformedPicker)
    const malformedRetryResult = { success: true, directory: 'owned successful retry after malformed result' }
    await resolveAndDrain(malformedRetry, malformedRetryResult)
    await expect(malformedRetryPrepare.promise).resolves.toEqual({ ok: true })
    expect(malformedPicker.parent.modelValue).toBe(malformedRetryResult.directory)
    expect(malformedPicker.picker.emitted('browse'))
      .toEqual([[{ type: 'saveData', result: malformedRetryResult }]])
    expect(setSaveDataDirectory).toHaveBeenCalledTimes(6)
    expect(setSaveDataDirectory.mock.calls).toEqual([[], [], [], [], [], []])
    expect(alertMock).toHaveBeenCalledTimes(2)
  })

  it('rejects invalid, busy, unprepared, stale, unsupported, and late old attempts without unlocking a new ID', async () => {
    const oldRequest = createDeferred()
    const newRequest = createDeferred()
    const setSaveDataDirectory = createSetSaveDataDirectory([oldRequest, newRequest])
    const alertMock = installExternalBoundaries(setSaveDataDirectory)
    const picker = mountPicker('different attempt IDs')
    const api = requireExitApi(picker)

    await expect(api.prepareExit('')).resolves.toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
    await expect(api.commitExit('never-prepared')).resolves.toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })

    await clickActualBrowseButton(picker)
    const oldPrepare = observe(api.prepareExit('attempt-A'))
    await flushPromises()
    expect(oldPrepare.state.settled).toBe(false)
    await expect(api.prepareExit('attempt-B')).resolves.toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
    expect(api.abortExit('attempt-A')).toEqual({ ok: true })
    expect(oldRequest.settled).toBe(false)
    await expect(api.prepareExit('attempt-A')).resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })

    await clickActualBrowseButton(picker)
    const newPrepare = observe(api.prepareExit('attempt-B'))
    await flushPromises()
    expect(newPrepare.state.settled).toBe(false)
    expect(setSaveDataDirectory).toHaveBeenCalledTimes(2)

    const oldResult = { success: true, directory: 'owned late result for A' }
    await resolveAndDrain(oldRequest, oldResult)
    const oldPrepareResult = await oldPrepare.promise
    expect(oldPrepareResult.ok).toBe(false)
    expect(newPrepare.state.settled).toBe(false)
    expect(picker.picker.emitted('browse')).toEqual([[{ type: 'saveData', result: oldResult }]])

    const newResult = { success: true, directory: 'owned result for B' }
    await resolveAndDrain(newRequest, newResult)
    await expect(newPrepare.promise).resolves.toEqual({ ok: true })
    expect(picker.parent.modelValue).toBe(newResult.directory)
    expect(picker.picker.emitted('browse'))
      .toEqual([
        [{ type: 'saveData', result: oldResult }],
        [{ type: 'saveData', result: newResult }],
      ])
    await expect(api.commitExit('attempt-B')).resolves.toEqual({ ok: true })
    await expect(api.prepareExit('after-commit')).resolves.toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })

    const unsupportedPicker = mountPicker('non-saveData picker', 'directory')
    const unsupportedApi = requireExitApi(unsupportedPicker)
    await expect(unsupportedApi.prepareExit('unsupported-picker'))
      .resolves.toEqual({ ok: false, code: 'EXIT_UNSUPPORTED_PICKER_TYPE' })
    expect(setSaveDataDirectory).toHaveBeenCalledTimes(2)
    expect(alertMock).not.toHaveBeenCalled()
  })

  it('ends an unmounted owner and keeps a later live owner unchanged when A settles late', async () => {
    const lateSuccessA = createDeferred()
    const successB = createDeferred()
    const lateFalseA = createDeferred()
    const successB2 = createDeferred()
    const setSaveDataDirectory = createSetSaveDataDirectory([
      lateSuccessA,
      successB,
      lateFalseA,
      successB2,
    ])
    const alertMock = installExternalBoundaries(setSaveDataDirectory)

    async function runUnmountScenario(
      label: string,
      lateRequest: Deferred<SaveDataDirectoryResult>,
      liveRequest: Deferred<SaveDataDirectoryResult>,
      lateResult: SaveDataDirectoryResult,
      livePath: string,
      expectedCommandCalls: number,
    ): Promise<void> {
      const pickerA = mountPicker(`${label} A`)
      await clickActualBrowseButton(pickerA)
      const apiA = requireExitApi(pickerA)
      const prepareA = observe(apiA.prepareExit(`${label}-A-pending`))
      await flushPromises()
      expect(prepareA.state.settled).toBe(false)
      expectNoSelectionEvents(pickerA)

      unmountPicker(pickerA)
      expect(pickerA.root.isConnected).toBe(false)
      await expect(apiA.prepareExit(`${label}-A-after-unmount`))
        .resolves.toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })

      const pickerB = mountPicker(`${label} B`)
      await clickActualBrowseButton(pickerB)
      const apiB = requireExitApi(pickerB)
      const prepareB = observe(apiB.prepareExit(`${label}-B`))
      await flushPromises()
      expect(prepareB.state.settled).toBe(false)
      expect(setSaveDataDirectory).toHaveBeenCalledTimes(expectedCommandCalls)

      const liveResult = { success: true, directory: livePath }
      await resolveAndDrain(liveRequest, liveResult)
      await expect(prepareB.promise).resolves.toEqual({ ok: true })
      expect(pickerB.parent.eventOrder).toEqual(['update:modelValue', 'browse'])
      expect(pickerB.parent.modelValue).toBe(livePath)
      expect(readVisibleValue(pickerB)).toBe(livePath)
      expect(pickerB.picker.emitted('update:modelValue')).toEqual([[livePath]])
      expect(pickerB.picker.emitted('browse')).toEqual([[{ type: 'saveData', result: liveResult }]])
      await expect(apiB.commitExit(`${label}-B`)).resolves.toEqual({ ok: true })

      const bEventOrder = [...pickerB.parent.eventOrder]
      const bBrowsePayloads = [...pickerB.parent.browsePayloads]
      const bValue = pickerB.parent.modelValue
      const bVisibleValue = readVisibleValue(pickerB)
      const bAlertCount = alertMock.mock.calls.length

      await resolveAndDrain(lateRequest, lateResult)

      const latePrepareResult = await prepareA.promise
      expect(latePrepareResult.ok).toBe(false)
      expectNoSelectionEvents(pickerA)
      expect(pickerA.parent.modelValue).toBe(initialValue)
      expect(alertMock).toHaveBeenCalledTimes(bAlertCount)
      expect(pickerB.parent.eventOrder).toEqual(bEventOrder)
      expect(pickerB.parent.browsePayloads).toEqual(bBrowsePayloads)
      expect(pickerB.parent.modelValue).toBe(bValue)
      expect(readVisibleValue(pickerB)).toBe(bVisibleValue)
      expect(pickerB.picker.emitted('update:modelValue')).toEqual([[livePath]])
      expect(pickerB.picker.emitted('browse')).toEqual([[{ type: 'saveData', result: liveResult }]])
    }

    await runUnmountScenario(
      'late-success',
      lateSuccessA,
      successB,
      { success: true, directory: 'owned stale A success' },
      'owned live B success',
      2,
    )
    await runUnmountScenario(
      'late-false',
      lateFalseA,
      successB2,
      { success: false, error: 'owned stale A false' },
      'owned second live B success',
      4,
    )

    expect(setSaveDataDirectory).toHaveBeenCalledTimes(4)
    expect(setSaveDataDirectory.mock.calls).toEqual([[], [], [], []])
  })
})
