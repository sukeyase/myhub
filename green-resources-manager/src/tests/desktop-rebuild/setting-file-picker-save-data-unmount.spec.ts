import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SettingFilePicker from '../../components/settings/SettingFilePicker.vue'

type SaveDataDirectoryResult = {
  success: boolean
  directory?: string
  error?: string
}

type Deferred<T> = {
  promise: Promise<T>
  readonly settled: boolean
  resolve(value: T): void
  reject(reason?: unknown): void
}

type MountedPicker = {
  wrapper: VueWrapper
  root: HTMLDivElement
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

function mountPicker(title: string): MountedPicker {
  const root = document.createElement('div')
  document.body.append(root)

  let wrapper: VueWrapper
  try {
    wrapper = mount(SettingFilePicker, {
      attachTo: root,
      props: {
        title,
        modelValue: `initial fixture value for ${title}`,
        pickerType: 'saveData',
      },
    })
  } catch (error) {
    root.remove()
    throw error
  }

  const mounted: MountedPicker = { wrapper, root, mounted: true }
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
  await mounted.wrapper.get('button.btn-browse').trigger('click')
}

function expectNoSelectionEvents(mounted: MountedPicker): void {
  expect(mounted.wrapper.emitted('update:modelValue')).toBeUndefined()
  expect(mounted.wrapper.emitted('browse')).toBeUndefined()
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

describe('SettingFilePicker saveData selection after unmount', () => {
  it('alerts on a live false result and emits no selection events', async () => {
    const result = createDeferred()
    const setSaveDataDirectory = vi.fn(() => result.promise)
    const alertMock = installExternalBoundaries(setSaveDataDirectory)
    const picker = mountPicker('live false result')

    await clickActualBrowseButton(picker)
    await flushPromises()

    expect(setSaveDataDirectory.mock.calls).toEqual([[]])
    expect(alertMock).not.toHaveBeenCalled()
    expectNoSelectionEvents(picker)

    await resolveAndDrain(result, { success: false, error: 'controlled false result' })

    expect(alertMock).toHaveBeenCalledTimes(1)
    expect(alertMock).toHaveBeenCalledWith('设置存档目录失败: controlled false result')
    expectNoSelectionEvents(picker)
  })

  it('alerts on a live rejection and emits no selection events', async () => {
    const result = createDeferred()
    const setSaveDataDirectory = vi.fn(() => result.promise)
    const alertMock = installExternalBoundaries(setSaveDataDirectory)
    const picker = mountPicker('live rejection')

    await clickActualBrowseButton(picker)
    await flushPromises()

    expect(setSaveDataDirectory.mock.calls).toEqual([[]])
    expect(alertMock).not.toHaveBeenCalled()
    expectNoSelectionEvents(picker)

    await rejectAndDrain(result, new Error('controlled rejection'))

    expect(alertMock).toHaveBeenCalledTimes(1)
    expect(alertMock).toHaveBeenCalledWith('选择失败: controlled rejection')
    expectNoSelectionEvents(picker)
  })

  it('ignores a late false result from A after unmount while live instance B remains unchanged', async () => {
    const resultA = createDeferred()
    const resultB = createDeferred()
    const setSaveDataDirectory = vi.fn(() => resultA.promise)
      .mockImplementationOnce(() => resultA.promise)
      .mockImplementationOnce(() => resultB.promise)
    const alertMock = installExternalBoundaries(setSaveDataDirectory)
    const pickerA = mountPicker('instance A')

    await clickActualBrowseButton(pickerA)
    await flushPromises()

    expect(setSaveDataDirectory.mock.calls).toEqual([[]])
    expect(alertMock).not.toHaveBeenCalled()
    expectNoSelectionEvents(pickerA)

    unmountPicker(pickerA)
    expect(pickerA.root.isConnected).toBe(false)

    const pickerB = mountPicker('instance B')
    await clickActualBrowseButton(pickerB)
    await flushPromises()

    expect(setSaveDataDirectory.mock.calls).toEqual([[], []])
    expect(alertMock).not.toHaveBeenCalled()
    expectNoSelectionEvents(pickerB)

    const resultForB = { success: true, directory: 'owned fixture directory B' }
    await resolveAndDrain(resultB, resultForB)

    expect(alertMock).not.toHaveBeenCalled()
    expect(pickerB.wrapper.emitted('update:modelValue')).toEqual([['owned fixture directory B']])
    expect(pickerB.wrapper.emitted('browse')).toEqual([[{ type: 'saveData', result: resultForB }]])
    const bVisibleValueBeforeLateA = (pickerB.wrapper.get('input.setting-input').element as HTMLInputElement).value
    const bUpdateEventsBeforeLateA = pickerB.wrapper.emitted('update:modelValue')?.map(args => [...args])
    const bBrowseEventsBeforeLateA = pickerB.wrapper.emitted('browse')?.map(args => [...args])
    const alertCountBeforeLateA = alertMock.mock.calls.length

    await resolveAndDrain(resultA, { success: false, error: 'late controlled false result' })

    expect(alertMock).toHaveBeenCalledTimes(alertCountBeforeLateA)
    expectNoSelectionEvents(pickerA)
    expect(pickerB.wrapper.emitted('update:modelValue')).toEqual(bUpdateEventsBeforeLateA)
    expect(pickerB.wrapper.emitted('browse')).toEqual(bBrowseEventsBeforeLateA)
    expect((pickerB.wrapper.get('input.setting-input').element as HTMLInputElement).value)
      .toBe(bVisibleValueBeforeLateA)
  })

  it('ignores a late rejection from A after unmount while live instance B remains unchanged', async () => {
    const resultA = createDeferred()
    const resultB = createDeferred()
    const setSaveDataDirectory = vi.fn(() => resultA.promise)
      .mockImplementationOnce(() => resultA.promise)
      .mockImplementationOnce(() => resultB.promise)
    const alertMock = installExternalBoundaries(setSaveDataDirectory)
    const pickerA = mountPicker('instance A rejection')

    await clickActualBrowseButton(pickerA)
    await flushPromises()

    expect(setSaveDataDirectory.mock.calls).toEqual([[]])
    expect(alertMock).not.toHaveBeenCalled()
    expectNoSelectionEvents(pickerA)

    unmountPicker(pickerA)
    expect(pickerA.root.isConnected).toBe(false)

    const pickerB = mountPicker('instance B rejection control')
    await clickActualBrowseButton(pickerB)
    await flushPromises()

    expect(setSaveDataDirectory.mock.calls).toEqual([[], []])
    expect(alertMock).not.toHaveBeenCalled()
    expectNoSelectionEvents(pickerB)

    const resultForB = { success: true, directory: 'owned fixture directory B' }
    await resolveAndDrain(resultB, resultForB)

    expect(alertMock).not.toHaveBeenCalled()
    expect(pickerB.wrapper.emitted('update:modelValue')).toEqual([['owned fixture directory B']])
    expect(pickerB.wrapper.emitted('browse')).toEqual([[{ type: 'saveData', result: resultForB }]])
    const bVisibleValueBeforeLateA = (pickerB.wrapper.get('input.setting-input').element as HTMLInputElement).value
    const bUpdateEventsBeforeLateA = pickerB.wrapper.emitted('update:modelValue')?.map(args => [...args])
    const bBrowseEventsBeforeLateA = pickerB.wrapper.emitted('browse')?.map(args => [...args])
    const alertCountBeforeLateA = alertMock.mock.calls.length

    await rejectAndDrain(resultA, new Error('late controlled rejection'))

    expect(alertMock).toHaveBeenCalledTimes(alertCountBeforeLateA)
    expectNoSelectionEvents(pickerA)
    expect(pickerB.wrapper.emitted('update:modelValue')).toEqual(bUpdateEventsBeforeLateA)
    expect(pickerB.wrapper.emitted('browse')).toEqual(bBrowseEventsBeforeLateA)
    expect((pickerB.wrapper.get('input.setting-input').element as HTMLInputElement).value)
      .toBe(bVisibleValueBeforeLateA)
  })
})
