import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import SettingFilePicker from '../../components/settings/SettingFilePicker.vue'

type PickerType = 'screenshots' | 'executable'
type ExitResult = { ok: true } | { ok: false; code: string }

interface SettingFilePickerExitApi {
  prepareExit(attemptId: string): Promise<ExitResult>
  commitExit(attemptId: string): Promise<ExitResult>
  abortExit(attemptId: string): ExitResult
}

type Deferred<T> = {
  promise: Promise<T>
  readonly settled: boolean
  resolve(value: T): void
  reject(reason?: unknown): void
}

type CallerEvent =
  | { kind: 'update:modelValue'; value: string }
  | { kind: 'browse'; value: unknown }

type CallerObservation = {
  modelValue: string
  events: CallerEvent[]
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

type MountedPicker = {
  pickerType: PickerType
  wrapper: VueWrapper
  picker: VueWrapper
  root: HTMLDivElement
  caller: CallerObservation
  mounted: boolean
}

type PickerScope = {
  pickerType: PickerType
  deferreds: Deferred<unknown>[]
  publicPromises: Map<Promise<unknown>, TrackedPublicPromise>
  mounts: MountedPicker[]
  nativeCall: ReturnType<typeof vi.fn>
  alertMock: ReturnType<typeof vi.fn>
  originalWindowState: OriginalWindowState | null
  originalActiveElement: HTMLElement | null
  cleaned: boolean
}

type ObservedPromise<T> = {
  promise: Promise<T>
  state: { settled: boolean; value?: T; rejection?: unknown }
}

type TrackedPublicPromise = {
  settled: Promise<void>
  rejection: { occurred: boolean; reason: unknown }
}

const pickerTypes: readonly PickerType[] = ['screenshots', 'executable']
const ownedScopes = new Set<PickerScope>()

function createDeferred<T>(): Deferred<T> {
  let resolvePromise!: (value: T | PromiseLike<T>) => void
  let rejectPromise!: (reason?: unknown) => void
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  void promise.catch(() => undefined)

  return {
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
}

function saveDescriptor(target: object, key: PropertyKey): SavedDescriptor {
  return { target, key, descriptor: Object.getOwnPropertyDescriptor(target, key) }
}

function restoreDescriptor(saved: SavedDescriptor): void {
  if (saved.descriptor) Object.defineProperty(saved.target, saved.key, saved.descriptor)
  else Reflect.deleteProperty(saved.target, saved.key)
}

function installExternalBoundaries(scope: PickerScope): void {
  const alertTargets = Array.from(new Set<object>([window, globalThis]))
  scope.originalWindowState = {
    electronApi: saveDescriptor(window, 'electronAPI'),
    alerts: alertTargets.map(target => saveDescriptor(target, 'alert')),
  }

  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: scope.pickerType === 'screenshots'
      ? { setScreenshotsDirectory: scope.nativeCall }
      : { selectExecutableFile: scope.nativeCall },
  })

  for (const target of alertTargets) {
    Object.defineProperty(target, 'alert', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: scope.alertMock,
    })
  }
}

function createPickerScope(
  pickerType: PickerType,
  deferreds: Deferred<unknown>[],
): PickerScope {
  let nextRequest = 0
  const nativeCall = vi.fn(() => {
    const request = deferreds[nextRequest]
    nextRequest += 1
    return request?.promise ?? Promise.resolve(null)
  })
  const activeElement = document.activeElement

  return {
    pickerType,
    deferreds,
    publicPromises: new Map(),
    mounts: [],
    nativeCall,
    alertMock: vi.fn(() => undefined),
    originalWindowState: null,
    originalActiveElement: activeElement instanceof HTMLElement ? activeElement : null,
    cleaned: false,
  }
}

function waitWithDeadline<T>(promise: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} did not settle within the cleanup bound`)), 1000)
  })

  return Promise.race([promise, deadline]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
}

async function drainVue(): Promise<void> {
  await waitWithDeadline(flushPromises(), 'Vue promises')
  await waitWithDeadline(nextTick(), 'Vue update')
}

function unmountPicker(mounted: MountedPicker): void {
  if (!mounted.mounted) return
  mounted.mounted = false
  try {
    mounted.wrapper.unmount()
  } finally {
    mounted.root.remove()
  }
}

async function cleanupScope(scope: PickerScope): Promise<void> {
  if (scope.cleaned) return
  scope.cleaned = true

  let cleanupFailed = false
  let cleanupError: unknown
  const recordCleanupFailure = (error: unknown) => {
    if (cleanupFailed) return
    cleanupFailed = true
    cleanupError = error
  }

  let cleanupTimer: ReturnType<typeof setTimeout> | undefined
  const cleanupDeadline = new Promise<never>((_resolve, reject) => {
    cleanupTimer = setTimeout(() => {
      reject(new Error('Owned picker cleanup did not settle within the cleanup bound'))
    }, 1000)
  })

  try {
    await Promise.race([
      (async () => {
        for (const mounted of scope.mounts.splice(0).reverse()) {
          try {
            unmountPicker(mounted)
          } catch (error) {
            recordCleanupFailure(error)
          }
        }

        for (const deferred of scope.deferreds) {
          if (!deferred.settled) deferred.resolve(null)
        }

        const settledNativeRequests = Promise.all(
          scope.deferreds.map(deferred => deferred.promise.then(() => undefined, () => undefined)),
        )
        const settledPublicPromises = Promise.all(
          Array.from(scope.publicPromises.values(), tracked => tracked.settled),
        )
        await settledNativeRequests
        await settledPublicPromises
        await flushPromises()
        await nextTick()
      })(),
      cleanupDeadline,
    ])
  } catch (error) {
    recordCleanupFailure(error)
  } finally {
    if (cleanupTimer !== undefined) clearTimeout(cleanupTimer)
    for (const tracked of scope.publicPromises.values()) {
      if (tracked.rejection.occurred) {
        recordCleanupFailure(tracked.rejection.reason ?? new Error('Owned public exit promise rejected'))
      }
    }

    if (scope.originalWindowState) {
      const saved = [
        scope.originalWindowState.electronApi,
        ...scope.originalWindowState.alerts.slice().reverse(),
      ]
      for (const descriptor of saved) {
        try {
          restoreDescriptor(descriptor)
        } catch (error) {
          recordCleanupFailure(error)
        }
      }
      scope.originalWindowState = null
    }

    if (scope.originalActiveElement?.isConnected) {
      try {
        scope.originalActiveElement.focus()
      } catch (error) {
        recordCleanupFailure(error)
      }
    }
    ownedScopes.delete(scope)
  }

  if (cleanupFailed) throw cleanupError
}

async function withPickerScope<T>(
  pickerType: PickerType,
  deferreds: Deferred<unknown>[],
  run: (scope: PickerScope) => Promise<T>,
): Promise<T> {
  const scope = createPickerScope(pickerType, deferreds)
  ownedScopes.add(scope)
  try {
    installExternalBoundaries(scope)
    return await run(scope)
  } finally {
    await cleanupScope(scope)
  }
}

function mountPicker(scope: PickerScope, initialValue: string): MountedPicker {
  const root = document.createElement('div')
  document.body.append(root)
  const caller: CallerObservation = { modelValue: initialValue, events: [] }
  const callerModel = ref(initialValue)

  const CallerHarness = defineComponent({
    name: 'GamePickerCallerHarness',
    setup() {
      const onUpdateModelValue = (value: string) => {
        caller.modelValue = value
        caller.events.push({ kind: 'update:modelValue', value })
        callerModel.value = value
      }
      const onBrowse = (payload: unknown) => {
        caller.events.push({ kind: 'browse', value: payload })
      }

      return () => h(SettingFilePicker, {
        title: `Game ${scope.pickerType} picker`,
        modelValue: callerModel.value,
        pickerType: scope.pickerType,
        'onUpdate:modelValue': onUpdateModelValue,
        onBrowse,
      })
    },
  })

  let wrapper: VueWrapper
  try {
    wrapper = mount(CallerHarness, { attachTo: root })
  } catch (error) {
    root.remove()
    throw error
  }

  const mounted: MountedPicker = {
    pickerType: scope.pickerType,
    wrapper,
    picker: wrapper.findComponent(SettingFilePicker),
    root,
    caller,
    mounted: true,
  }
  scope.mounts.push(mounted)
  return mounted
}

function createCallerFocusAnchor(mounted: MountedPicker, description: string): HTMLButtonElement {
  const anchor = document.createElement('button')
  anchor.type = 'button'
  anchor.tabIndex = 0
  anchor.setAttribute('data-testid', 'game-picker-caller-focus-anchor')
  anchor.textContent = description
  mounted.root.appendChild(anchor)
  return anchor
}

async function clickActualBrowseButton(mounted: MountedPicker): Promise<void> {
  await nextTick()
  await mounted.wrapper.get('button.btn-browse').trigger('click')
}

async function dispatchActualBrowseButtonEvent(mounted: MountedPicker): Promise<void> {
  await mounted.wrapper.get('button.btn-browse').trigger('click')
  await drainVue()
}

function readVisibleValue(mounted: MountedPicker): string {
  const input = mounted.wrapper.get('input.setting-input').element
  if (!(input instanceof HTMLInputElement)) throw new Error('Picker value control is not an input')
  return input.value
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
    throw new Error('SettingFilePicker public exit methods are unavailable')
  }
  return publicInstance
}

function trackPublicPromise<T>(scope: PickerScope, promise: Promise<T>): Promise<T> {
  if (!scope.publicPromises.has(promise)) {
    const tracked: TrackedPublicPromise = {
      settled: Promise.resolve(),
      rejection: { occurred: false, reason: undefined },
    }
    tracked.settled = promise.then(
      () => undefined,
      reason => {
        tracked.rejection.occurred = true
        tracked.rejection.reason = reason
      },
    )
    scope.publicPromises.set(promise, tracked)
  }
  return promise
}

function callPrepareExit(
  scope: PickerScope,
  api: SettingFilePickerExitApi,
  attemptId: string,
): Promise<ExitResult> {
  return trackPublicPromise(scope, api.prepareExit(attemptId))
}

function callCommitExit(
  scope: PickerScope,
  api: SettingFilePickerExitApi,
  attemptId: string,
): Promise<ExitResult> {
  return trackPublicPromise(scope, api.commitExit(attemptId))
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

function syntheticPath(pickerType: PickerType, label: string): string {
  const extension = pickerType === 'screenshots' ? 'png' : 'exe'
  return `S:/__synthetic__/${pickerType}/${label}.${extension}`
}

function expectSelection(mounted: MountedPicker, path: string): void {
  expect(mounted.caller.modelValue).toBe(path)
  expect(readVisibleValue(mounted)).toBe(path)
  expect(mounted.caller.events).toEqual([
    { kind: 'update:modelValue', value: path },
    { kind: 'browse', value: { type: mounted.pickerType, path } },
  ])
}

function expectNoSelectionSince(
  mounted: MountedPicker,
  eventCount: number,
  modelValue: string,
): void {
  expect(mounted.caller.events.slice(eventCount)).toEqual([])
  expect(mounted.caller.modelValue).toBe(modelValue)
  if (mounted.mounted) expect(readVisibleValue(mounted)).toBe(modelValue)
}

async function resolveAndDrain<T>(deferred: Deferred<T>, value: T): Promise<void> {
  deferred.resolve(value)
  await waitWithDeadline(deferred.promise.then(() => undefined, () => undefined), 'owned request')
  await drainVue()
}

async function rejectAndDrain<T>(deferred: Deferred<T>, reason: unknown): Promise<void> {
  deferred.reject(reason)
  await waitWithDeadline(deferred.promise.then(() => undefined, () => undefined), 'owned rejection')
  await drainVue()
}

afterEach(async () => {
  let cleanupFailed = false
  let cleanupError: unknown
  for (const scope of Array.from(ownedScopes)) {
    try {
      await cleanupScope(scope)
    } catch (error) {
      if (!cleanupFailed) {
        cleanupFailed = true
        cleanupError = error
      }
    }
  }
  vi.restoreAllMocks()
  if (cleanupFailed) throw cleanupError
})

describe('SettingFilePicker screenshots and executable exit participation', () => {
  it('keeps both live controls usable without an exit call and preserves cancel and reject behavior', async () => {
    for (const pickerType of pickerTypes) {
      const requests = Array.from({ length: 4 }, () => createDeferred<unknown>())
      await withPickerScope(pickerType, requests, async scope => {
        const initial = syntheticPath(pickerType, 'initial')
        const mounted = mountPicker(scope, initial)
        const selected = syntheticPath(pickerType, 'selected')

        await clickActualBrowseButton(mounted)
        expect(scope.nativeCall).toHaveBeenCalledTimes(1)
        expect(mounted.caller.events).toEqual([])
        expect(readVisibleValue(mounted)).toBe(initial)
        await resolveAndDrain(requests[0], selected)
        expectSelection(mounted, selected)
        expect(scope.alertMock).not.toHaveBeenCalled()

        const afterSuccess = mounted.caller.events.length
        await clickActualBrowseButton(mounted)
        expect(scope.nativeCall).toHaveBeenCalledTimes(2)
        await resolveAndDrain(requests[1], null)
        expectNoSelectionSince(mounted, afterSuccess, selected)

        await clickActualBrowseButton(mounted)
        expect(scope.nativeCall).toHaveBeenCalledTimes(3)
        await resolveAndDrain(requests[2], '')
        expectNoSelectionSince(mounted, afterSuccess, selected)

        await clickActualBrowseButton(mounted)
        expect(scope.nativeCall).toHaveBeenCalledTimes(4)
        await rejectAndDrain(requests[3], new Error('synthetic picker rejection'))
        expectNoSelectionSince(mounted, afterSuccess, selected)
        expect(scope.alertMock).toHaveBeenCalledTimes(1)
        expect(scope.alertMock).toHaveBeenCalledWith('选择失败: synthetic picker rejection')
      })
    }
  })

  it('waits for accepted native work before commit and blocks new browse requests during prepare', async () => {
    for (const pickerType of pickerTypes) {
      const request = createDeferred<unknown>()
      await withPickerScope(pickerType, [request], async scope => {
        const mounted = mountPicker(scope, syntheticPath(pickerType, 'initial'))
        const selected = syntheticPath(pickerType, 'held-success')
        await clickActualBrowseButton(mounted)
        expect(scope.nativeCall).toHaveBeenCalledTimes(1)

        const api = requireExitApi(mounted)
        const attemptId = `picker-held-${pickerType}`
        const preparing = observe(callPrepareExit(scope, api, attemptId))
        await drainVue()
        expect(preparing.state.settled).toBe(false)
        expect(callPrepareExit(scope, api, attemptId)).toBe(preparing.promise)
        expect(await callPrepareExit(scope, api, `${attemptId}-other`)).toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
        expect(await callCommitExit(scope, api, attemptId)).toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })

        const browseButton = mounted.wrapper.get('button.btn-browse').element
        if (!(browseButton instanceof HTMLButtonElement)) throw new Error('Browse control is not a button')
        expect(browseButton.disabled).toBe(true)
        await dispatchActualBrowseButtonEvent(mounted)
        expect(scope.nativeCall).toHaveBeenCalledTimes(1)
        expect(mounted.caller.events).toEqual([])

        await resolveAndDrain(request, selected)
        expect(await preparing.promise).toEqual({ ok: true })
        expectSelection(mounted, selected)
        expect(await callCommitExit(scope, api, attemptId)).toEqual({ ok: true })
        expect(scope.nativeCall).toHaveBeenCalledTimes(1)
        expect(mounted.mounted).toBe(true)
        expect(await callPrepareExit(scope, api, `${attemptId}-after-commit`)).toEqual({
          ok: false,
          code: 'EXIT_OWNER_ENDED',
        })
      })
    }
  })

  it('drains cancellation normally, holds failures until abort, rejects malformed paths, and allows an explicit retry', async () => {
    for (const pickerType of pickerTypes) {
      const requests = Array.from({ length: 4 }, () => createDeferred<unknown>())
      await withPickerScope(pickerType, requests, async scope => {
        const initial = syntheticPath(pickerType, 'initial')
        const mounted = mountPicker(scope, initial)
        const api = requireExitApi(mounted)

        await clickActualBrowseButton(mounted)
        expect(scope.nativeCall).toHaveBeenCalledTimes(1)
        const cancelId = `picker-cancel-${pickerType}`
        const cancelResult = observe(callPrepareExit(scope, api, cancelId))
        await drainVue()
        expect(cancelResult.state.settled).toBe(false)
        await resolveAndDrain(requests[0], pickerType === 'screenshots' ? null : '')
        expect(await cancelResult.promise).toEqual({ ok: true })
        expect(mounted.caller.events).toEqual([])
        expect(mounted.caller.modelValue).toBe(initial)
        expect(readVisibleValue(mounted)).toBe(initial)
        expect(api.abortExit(cancelId)).toEqual({ ok: true })
        expect(scope.nativeCall).toHaveBeenCalledTimes(1)

        await clickActualBrowseButton(mounted)
        expect(scope.nativeCall).toHaveBeenCalledTimes(2)
        const failedId = `picker-reject-${pickerType}`
        const failedPrepare = observe(callPrepareExit(scope, api, failedId))
        await drainVue()
        expect(failedPrepare.state.settled).toBe(false)
        await rejectAndDrain(requests[1], new Error('synthetic accepted-work failure'))
        expect(await failedPrepare.promise).toEqual({ ok: false, code: 'EXIT_OPERATION_FAILED' })
        expect(await callCommitExit(scope, api, failedId)).toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })
        expect(await callPrepareExit(scope, api, `${failedId}-other`)).toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
        expect(api.abortExit(failedId)).toEqual({ ok: true })
        expect(await callPrepareExit(scope, api, failedId)).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
        expect(scope.alertMock).toHaveBeenCalledTimes(1)
        expect(scope.alertMock).toHaveBeenCalledWith('选择失败: synthetic accepted-work failure')
        expectNoSelectionSince(mounted, 0, initial)
        expect(scope.nativeCall).toHaveBeenCalledTimes(2)

        await clickActualBrowseButton(mounted)
        expect(scope.nativeCall).toHaveBeenCalledTimes(3)
        const malformedId = `picker-malformed-${pickerType}`
        const malformedPrepare = observe(callPrepareExit(scope, api, malformedId))
        await drainVue()
        expect(malformedPrepare.state.settled).toBe(false)
        await resolveAndDrain(requests[2], 17)
        expect(await malformedPrepare.promise).toEqual({ ok: false, code: 'EXIT_OPERATION_FAILED' })
        expect(await callCommitExit(scope, api, malformedId)).toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })
        expect(await callPrepareExit(scope, api, `${malformedId}-other`)).toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
        expect(api.abortExit(malformedId)).toEqual({ ok: true })
        expect(await callPrepareExit(scope, api, malformedId)).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
        expectNoSelectionSince(mounted, 0, initial)
        expect(scope.nativeCall).toHaveBeenCalledTimes(3)

        const retryPath = syntheticPath(pickerType, 'explicit-retry')
        await clickActualBrowseButton(mounted)
        expect(scope.nativeCall).toHaveBeenCalledTimes(4)
        const retryId = `picker-retry-${pickerType}`
        const retryPrepare = observe(callPrepareExit(scope, api, retryId))
        await drainVue()
        expect(retryPrepare.state.settled).toBe(false)
        await resolveAndDrain(requests[3], retryPath)
        expect(await retryPrepare.promise).toEqual({ ok: true })
        expectSelection(mounted, retryPath)
        expect(await callCommitExit(scope, api, retryId)).toEqual({ ok: true })
        expect(scope.nativeCall).toHaveBeenCalledTimes(4)
      })
    }
  })

  it('isolates an unmounted A owner from late outcomes while a separate B owner completes', async () => {
    const lateKinds = ['string', 'malformed', 'rejected'] as const
    for (const pickerType of pickerTypes) {
      for (const lateKind of lateKinds) {
        const requestA = createDeferred<unknown>()
        const requestB = createDeferred<unknown>()
        await withPickerScope(pickerType, [requestA, requestB], async scope => {
          const initialA = syntheticPath(pickerType, `A-initial-${lateKind}`)
          const mountedA = mountPicker(scope, initialA)
          const apiA = requireExitApi(mountedA)
          const buttonA = mountedA.wrapper.get('button.btn-browse').element

          await clickActualBrowseButton(mountedA)
          expect(scope.nativeCall).toHaveBeenCalledTimes(1)
          const attemptA = `picker-A-${pickerType}-${lateKind}`
          const preparingA = observe(callPrepareExit(scope, apiA, attemptA))
          await drainVue()
          expect(preparingA.state.settled).toBe(false)
          await dispatchActualBrowseButtonEvent(mountedA)
          expect(scope.nativeCall).toHaveBeenCalledTimes(1)
          unmountPicker(mountedA)

          const initialB = syntheticPath(pickerType, `B-initial-${lateKind}`)
          const mountedB = mountPicker(scope, initialB)
          const apiB = requireExitApi(mountedB)
          await clickActualBrowseButton(mountedB)
          expect(scope.nativeCall).toHaveBeenCalledTimes(2)
          const attemptB = `picker-B-${pickerType}-${lateKind}`
          const preparingB = observe(callPrepareExit(scope, apiB, attemptB))
          await drainVue()
          expect(preparingB.state.settled).toBe(false)

          const buttonB = mountedB.wrapper.get('button.btn-browse').element
          if (!(buttonB instanceof HTMLButtonElement)) throw new Error('B browse control is not a button')
          expect(buttonB.disabled).toBe(true)
          const focusAnchorB = createCallerFocusAnchor(mountedB, `live B parent focus anchor ${pickerType}-${lateKind}`)
          expect(focusAnchorB.parentElement).toBe(mountedB.root)
          expect(mountedB.wrapper.element.contains(focusAnchorB)).toBe(false)
          expect(focusAnchorB.isConnected).toBe(true)
          focusAnchorB.focus()
          expect(document.activeElement).toBe(focusAnchorB)

          const acceptedB = syntheticPath(pickerType, `B-accepted-${lateKind}`)
          await resolveAndDrain(requestB, acceptedB)
          expect(await preparingB.promise).toEqual({ ok: true })
          expectSelection(mountedB, acceptedB)
          expect(await callCommitExit(scope, apiB, attemptB)).toEqual({ ok: true })
          expect(scope.nativeCall).toHaveBeenCalledTimes(2)
          expect(buttonB.disabled).toBe(true)
          expect(document.activeElement).toBe(focusAnchorB)

          const bEventCountAfterCommit = mountedB.caller.events.length
          const bModelAfterCommit = mountedB.caller.modelValue
          const activeElementAfterCommit = document.activeElement
          const nativeCallsAfterCommit = scope.nativeCall.mock.calls.length

          if (lateKind === 'string') {
            await resolveAndDrain(requestA, syntheticPath(pickerType, `A-late-${lateKind}`))
          } else if (lateKind === 'malformed') {
            await resolveAndDrain(requestA, 23)
          } else {
            await rejectAndDrain(requestA, new Error('synthetic late A rejection'))
          }

          expect(await preparingA.promise).toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
          expect(await callPrepareExit(scope, apiA, `${attemptA}-after-unmount`)).toEqual({
            ok: false,
            code: 'EXIT_OWNER_ENDED',
          })
          expectNoSelectionSince(mountedA, 0, initialA)
          expect(mountedA.mounted).toBe(false)
          expect(buttonA.isConnected).toBe(false)
          expect(scope.alertMock).not.toHaveBeenCalled()
          expect(mountedA.caller.events).toEqual([])
          expect(mountedA.caller.modelValue).toBe(initialA)
          expect(mountedB.caller.events).toHaveLength(bEventCountAfterCommit)
          expect(mountedB.caller.modelValue).toBe(bModelAfterCommit)
          expectSelection(mountedB, acceptedB)
          expect(buttonB.disabled).toBe(true)
          expect(document.activeElement).toBe(focusAnchorB)
          expect(document.activeElement).toBe(activeElementAfterCommit)
          expect(scope.nativeCall).toHaveBeenCalledTimes(nativeCallsAfterCommit)
          expect(await callPrepareExit(scope, apiB, `${attemptB}-after-commit`)).toEqual({
            ok: false,
            code: 'EXIT_OWNER_ENDED',
          })
          unmountPicker(mountedB)
          expect(mountedB.mounted).toBe(false)
          expect(focusAnchorB.isConnected).toBe(false)
        })
      }
    }
  })
})
