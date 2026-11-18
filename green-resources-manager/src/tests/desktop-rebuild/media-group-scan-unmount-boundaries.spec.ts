import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { useMediaGroups } from '../../composables/useMediaGroups'
import type {
  GroupCandidateData,
  MediaGroupConfirmCandidate,
  MediaGroupData,
} from '../../types/MediaGroup'

type ElectronApi = NonNullable<Window['electronAPI']>
type SelectScanRootResult = Awaited<ReturnType<ElectronApi['mediaGroupSelectScanRoot']>>
type StartScanInput = Parameters<ElectronApi['mediaGroupStartScan']>[0]
type StartScanResult = Awaited<ReturnType<ElectronApi['mediaGroupStartScan']>>
type ConfirmCandidatesInput = Parameters<ElectronApi['mediaGroupConfirmCandidates']>[0]
type ConfirmCandidatesResult = Awaited<ReturnType<ElectronApi['mediaGroupConfirmCandidates']>>
type MediaGroupsState = ReturnType<typeof useMediaGroups>
type TestMediaGroupApi = Partial<Pick<
  ElectronApi,
  'mediaGroupSelectScanRoot' | 'mediaGroupStartScan' | 'mediaGroupConfirmCandidates'
>>

const REAL_ASYNC_DEADLINE_MS = 1000
const ECHO_CLEANUP_DELAY_MS = 2000
const FIXTURE_TIME = '2026-10-13T00:00:00.000Z'

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
}

type OperationOutcome<T> =
  | { status: 'fulfilled'; value: T }
  | { status: 'rejected'; reason: unknown }

interface TimerFunctions {
  setTimeout: typeof globalThis.setTimeout
  clearTimeout: typeof globalThis.clearTimeout
}

interface MountedMediaGroupsHost {
  mg: MediaGroupsState
  unmount(): void
}

function deferred<T>(): Deferred<T> {
  let resolvePromise!: (value: T) => void
  let rejectPromise!: (reason: unknown) => void
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })

  return {
    promise,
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

function captureRealTimers(): TimerFunctions {
  return {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  }
}

function withRealDeadline<T>(
  promise: Promise<T>,
  label: string,
  timers: TimerFunctions,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const deadline = timers.setTimeout(
      () => reject(new Error(label + ' exceeded the real 1000ms deadline')),
      REAL_ASYNC_DEADLINE_MS,
    )
    promise.then(
      value => {
        timers.clearTimeout(deadline)
        resolve(value)
      },
      reason => {
        timers.clearTimeout(deadline)
        reject(reason)
      },
    )
  })
}

function observe<T>(
  promise: Promise<T>,
  ownedOperations: Promise<unknown>[],
): Promise<OperationOutcome<T>> {
  const outcome: Promise<OperationOutcome<T>> = promise.then(
    value => ({ status: 'fulfilled', value }),
    reason => ({ status: 'rejected', reason }),
  )
  ownedOperations.push(outcome)
  return outcome
}

function observeBeforeDeadline<T>(
  promise: Promise<T>,
  label: string,
  timers: TimerFunctions,
  ownedOperations: Promise<unknown>[],
): Promise<OperationOutcome<T>> {
  return observe(withRealDeadline(promise, label, timers), ownedOperations)
}

function requireFulfilled<T>(outcome: OperationOutcome<T>, label: string): T {
  if (outcome.status === 'rejected') {
    throw new Error(label + ' rejected or did not settle: ' + String(outcome.reason))
  }
  return outcome.value
}

function installOwnedApi(api: TestMediaGroupApi): () => void {
  const previousDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (previousDescriptor && !previousDescriptor.configurable &&
    (!('writable' in previousDescriptor) || !previousDescriptor.writable)) {
    throw new Error('Cannot safely replace the current window.electronAPI descriptor')
  }

  Object.defineProperty(window, 'electronAPI', {
    configurable: previousDescriptor?.configurable ?? true,
    enumerable: previousDescriptor?.enumerable ?? true,
    writable: previousDescriptor && 'writable' in previousDescriptor
      ? previousDescriptor.writable
      : true,
    value: api,
  })

  let active = true
  return () => {
    if (!active) return
    active = false
    if (previousDescriptor) Object.defineProperty(window, 'electronAPI', previousDescriptor)
    else Reflect.deleteProperty(window, 'electronAPI')
  }
}

function mountMediaGroupsHost(): MountedMediaGroupsHost {
  const holder: { mg: MediaGroupsState | null } = { mg: null }
  const Host = defineComponent({
    setup() {
      holder.mg = useMediaGroups()
      return () => h('div')
    },
  })
  const wrapper = mount(Host)
  const mg = holder.mg
  if (!mg) {
    wrapper.unmount()
    throw new Error('Mounted Vue host did not expose useMediaGroups state')
  }

  let mounted = true
  return {
    mg,
    unmount() {
      if (!mounted) return
      mounted = false
      wrapper.unmount()
    },
  }
}

async function withMountedHost<T>(
  api: TestMediaGroupApi,
  exercise: (host: MountedMediaGroupsHost) => Promise<T>,
): Promise<T> {
  const restoreApi = installOwnedApi(api)
  let host: MountedMediaGroupsHost | null = null
  try {
    host = mountMediaGroupsHost()
    return await exercise(host)
  } finally {
    try {
      host?.unmount()
      await nextTick()
    } finally {
      restoreApi()
    }
  }
}

function makeCandidateGroup(): GroupCandidateData {
  return {
    groupCandidateId: 'synthetic-candidate-group',
    displayName: 'Synthetic group',
    members: [{
      candidateId: 'synthetic-candidate-member',
      relativeDisplayPath: 'synthetic-folder/clip.mp4',
      extension: '.mp4',
      suggestedRole: 'main',
      roleConfidence: 0.91,
      alreadyImported: false,
      alreadyGrouped: false,
      ambiguous: false,
      selected: true,
    }],
    confidence: 0.91,
    confidenceLevel: 'high',
  }
}

function copyGroup(group: MediaGroupData): MediaGroupData {
  return {
    ...group,
    members: group.members.map(member => ({ ...member })),
  }
}

function copyCandidateGroup(group: GroupCandidateData): GroupCandidateData {
  return {
    ...group,
    members: group.members.map(member => ({ ...member })),
  }
}

function publicStateSnapshot(mg: MediaGroupsState) {
  return {
    groups: mg.groups.value.map(copyGroup),
    ungrouped: mg.ungrouped.value.map(item => ({ ...item })),
    currentGroup: mg.currentGroup.value ? copyGroup(mg.currentGroup.value) : null,
    loading: mg.loading.value,
    loadError: mg.loadError.value,
    groupLimit: mg.groupLimit.value,
    groupOffset: mg.groupOffset.value,
    hasMore: mg.hasMore.value,
    activeUngroupedPageId: mg.activeUngroupedPageId.value,
    ungroupedOffset: mg.ungroupedOffset.value,
    ungroupedHasMore: mg.ungroupedHasMore.value,
    ungroupedLoading: mg.ungroupedLoading.value,
    scanRootToken: mg.scanRootToken.value,
    scanRootDisplay: mg.scanRootDisplay.value,
    scanSessionId: mg.scanSessionId.value,
    candidateGroups: mg.candidateGroups.value.map(copyCandidateGroup),
    scanLoading: mg.scanLoading.value,
    scanError: mg.scanError.value,
  }
}

function rootSelection(): Extract<SelectScanRootResult, { success: true }> {
  return {
    success: true,
    rootToken: 'synthetic-root-token',
    displayName: 'Synthetic scan root',
  }
}

describe('useMediaGroups scan lifecycle after actual Vue unmount', () => {
  it('does not publish a late scan-root selection after unmount and returns the issued response', async () => {
    const timers = captureRealTimers()
    const ownedOperations: Promise<unknown>[] = []
    const reply = deferred<SelectScanRootResult>()
    const apiEntered = deferred<void>()
    observe(reply.promise, ownedOperations)

    const mediaGroupSelectScanRoot = vi.fn(() => {
      apiEntered.resolve(undefined)
      return reply.promise
    })

    await withMountedHost({ mediaGroupSelectScanRoot }, async host => {
      const requestOutcome = observeBeforeDeadline(
        host.mg.selectScanRoot(),
        'mediaGroupSelectScanRoot operation',
        timers,
        ownedOperations,
      )
      const entryOutcome = observeBeforeDeadline(
        apiEntered.promise,
        'mediaGroupSelectScanRoot entry signal',
        timers,
        ownedOperations,
      )

      try {
        requireFulfilled(await entryOutcome, 'mediaGroupSelectScanRoot entry signal')
        expect(mediaGroupSelectScanRoot).toHaveBeenCalledTimes(1)

        host.unmount()
        requireFulfilled(
          await observeBeforeDeadline(nextTick(), 'Vue unmount flush', timers, ownedOperations),
          'Vue unmount flush',
        )
        const afterUnmount = publicStateSnapshot(host.mg)
        expect(afterUnmount.scanRootToken).toBeNull()
        expect(afterUnmount.scanRootDisplay).toBe('')

        const issuedResponse = rootSelection()
        reply.resolve(issuedResponse)
        const returnedResponse = requireFulfilled(await requestOutcome, 'late scan-root operation')

        expect(returnedResponse).toBe(issuedResponse)
        expect(publicStateSnapshot(host.mg)).toEqual(afterUnmount)
      } finally {
        reply.resolve(rootSelection())
        await Promise.allSettled(ownedOperations)
      }
    })
  })

  it('keeps public scan state unchanged for late start-scan success, ok:false, and rejection', async () => {
    const variants = ['success', 'ok-false', 'reject'] as const

    for (const variant of variants) {
      const timers = captureRealTimers()
      const ownedOperations: Promise<unknown>[] = []
      const startReply = deferred<StartScanResult>()
      const startEntered = deferred<void>()
      observe(startReply.promise, ownedOperations)

      const rootResponse = rootSelection()
      const rootApiPromise = Promise.resolve(rootResponse)
      observe(rootApiPromise, ownedOperations)
      const mediaGroupSelectScanRoot = vi.fn(() => rootApiPromise)
      const mediaGroupStartScan = vi.fn((_input: StartScanInput) => {
        startEntered.resolve(undefined)
        return startReply.promise
      })

      const successfulScan: Extract<StartScanResult, { ok: true }> = {
        ok: true,
        data: {
          scanSessionId: 'synthetic-late-session',
          groups: [makeCandidateGroup()],
        },
      }
      const rejectedScan: Extract<StartScanResult, { ok: false }> = {
        ok: false,
        code: 'SYNTHETIC_SCAN_FAILURE',
        message: 'Synthetic scan failure',
      }

      await withMountedHost(
        { mediaGroupSelectScanRoot, mediaGroupStartScan },
        async host => {
          const rootOutcome = observeBeforeDeadline(
            host.mg.selectScanRoot(),
            'normal scan-root selection',
            timers,
            ownedOperations,
          )
          expect(requireFulfilled(await rootOutcome, 'normal scan-root selection')).toBe(rootResponse)
          expect(mediaGroupSelectScanRoot).toHaveBeenCalledTimes(1)
          expect(host.mg.scanRootToken.value).toBe(rootResponse.rootToken)

          const startOutcome = observeBeforeDeadline(
            host.mg.startScan('synthetic-page'),
            'startScan public operation',
            timers,
            ownedOperations,
          )
          const entryOutcome = observeBeforeDeadline(
            startEntered.promise,
            'mediaGroupStartScan entry signal',
            timers,
            ownedOperations,
          )

          try {
            requireFulfilled(await entryOutcome, 'mediaGroupStartScan entry signal')
            expect(mediaGroupStartScan).toHaveBeenCalledTimes(1)
            expect(mediaGroupStartScan).toHaveBeenCalledWith({
              pageId: 'synthetic-page',
              rootToken: rootResponse.rootToken,
            })

            host.unmount()
            requireFulfilled(
              await observeBeforeDeadline(nextTick(), 'Vue unmount flush', timers, ownedOperations),
              'Vue unmount flush',
            )
            const afterUnmount = publicStateSnapshot(host.mg)
            expect(afterUnmount.scanLoading).toBe(true)
            expect(afterUnmount.scanRootToken).toBe(rootResponse.rootToken)

            let expectedReturn: StartScanResult
            if (variant === 'success') {
              startReply.resolve(successfulScan)
              expectedReturn = successfulScan
            } else if (variant === 'ok-false') {
              startReply.resolve(rejectedScan)
              expectedReturn = rejectedScan
            } else {
              startReply.reject(new Error('Synthetic late scan rejection'))
              expectedReturn = {
                ok: false,
                code: 'DATABASE_ERROR',
                message: 'Synthetic late scan rejection',
              }
            }

            const returnedResponse = requireFulfilled(await startOutcome, 'late startScan operation')
            expect(returnedResponse).toEqual(expectedReturn)
            if (variant !== 'reject') expect(returnedResponse).toBe(expectedReturn)
            expect(publicStateSnapshot(host.mg)).toEqual(afterUnmount)
          } finally {
            startReply.resolve(successfulScan)
            await Promise.allSettled(ownedOperations)
          }
        },
      )
    }
  })

  it('preserves late confirmation response without clearing scan state or adding an echo timer', async () => {
    const timers = captureRealTimers()
    const ownedOperations: Promise<unknown>[] = []
    const confirmReply = deferred<ConfirmCandidatesResult>()
    const confirmEntered = deferred<void>()
    observe(confirmReply.promise, ownedOperations)

    const rootResponse = rootSelection()
    const candidateGroup = makeCandidateGroup()
    const scanResponse: Extract<StartScanResult, { ok: true }> = {
      ok: true,
      data: {
        scanSessionId: 'synthetic-confirm-session',
        groups: [candidateGroup],
      },
    }
    const rootApiPromise = Promise.resolve(rootResponse)
    const scanApiPromise = Promise.resolve(scanResponse)
    observe(rootApiPromise, ownedOperations)
    observe(scanApiPromise, ownedOperations)
    const mediaGroupSelectScanRoot = vi.fn(() => rootApiPromise)
    const mediaGroupStartScan = vi.fn((_input: StartScanInput) => scanApiPromise)
    const mediaGroupConfirmCandidates = vi.fn((_input: ConfirmCandidatesInput) => {
      confirmEntered.resolve(undefined)
      return confirmReply.promise
    })
    const confirmed: MediaGroupConfirmCandidate[] = [{
      groupCandidateId: candidateGroup.groupCandidateId,
      members: [{
        candidateId: candidateGroup.members[0].candidateId,
        selected: true,
      }],
    }]
    const confirmationResponse: ConfirmCandidatesResult = {
      ok: true,
      data: { groupIds: ['synthetic-confirmed-group'] },
    }

    let echoTimerHandle: ReturnType<typeof globalThis.setTimeout> | null = null
    let clearOwnedEchoTimer: ((timer: ReturnType<typeof globalThis.setTimeout>) => void) | null = null
    let restoreTimerSpy: (() => void) | null = null

    vi.useFakeTimers()
    try {
      await withMountedHost(
        { mediaGroupSelectScanRoot, mediaGroupStartScan, mediaGroupConfirmCandidates },
        async host => {
          try {
            const rootOutcome = observeBeforeDeadline(
              host.mg.selectScanRoot(),
              'normal scan-root selection',
              timers,
              ownedOperations,
            )
            expect(requireFulfilled(await rootOutcome, 'normal scan-root selection')).toBe(rootResponse)

            const scanOutcome = observeBeforeDeadline(
              host.mg.startScan('synthetic-page'),
              'normal startScan operation',
              timers,
              ownedOperations,
            )
            expect(requireFulfilled(await scanOutcome, 'normal startScan operation')).toBe(scanResponse)
            expect(host.mg.scanSessionId.value).toBe(scanResponse.data.scanSessionId)
            expect(host.mg.candidateGroups.value).toEqual([candidateGroup])

            const confirmOutcome = observeBeforeDeadline(
              host.mg.confirmCandidates(confirmed, ['synthetic-tag']),
              'confirmCandidates public operation',
              timers,
              ownedOperations,
            )
            const entryOutcome = observeBeforeDeadline(
              confirmEntered.promise,
              'mediaGroupConfirmCandidates entry signal',
              timers,
              ownedOperations,
            )
            requireFulfilled(await entryOutcome, 'mediaGroupConfirmCandidates entry signal')
            expect(mediaGroupConfirmCandidates).toHaveBeenCalledTimes(1)
            expect(mediaGroupConfirmCandidates).toHaveBeenCalledWith(expect.objectContaining({
              scanSessionId: scanResponse.data.scanSessionId,
              confirmed,
              commonTags: ['synthetic-tag'],
            }))

            host.unmount()
            requireFulfilled(
              await observeBeforeDeadline(nextTick(), 'Vue unmount flush', timers, ownedOperations),
              'Vue unmount flush',
            )
            const afterUnmount = publicStateSnapshot(host.mg)
            expect(afterUnmount.scanSessionId).toBe(scanResponse.data.scanSessionId)
            expect(afterUnmount.candidateGroups).toHaveLength(1)

            const baselineTimerCount = vi.getTimerCount()
            const fakeSetTimeout = globalThis.setTimeout
            const fakeClearTimeout = globalThis.clearTimeout.bind(globalThis)
            const timerSpy = vi.spyOn(globalThis, 'setTimeout')
            restoreTimerSpy = () => timerSpy.mockRestore()
            clearOwnedEchoTimer = timer => fakeClearTimeout(timer)
            timerSpy.mockImplementation((...args) => {
              const handle = fakeSetTimeout(...args)
              if (args[1] === ECHO_CLEANUP_DELAY_MS) echoTimerHandle = handle
              return handle
            })

            confirmReply.resolve(confirmationResponse)
            const returnedResponse = requireFulfilled(await confirmOutcome, 'late confirmCandidates operation')
            expect(returnedResponse).toBe(confirmationResponse)
            expect({
              state: publicStateSnapshot(host.mg),
              cleanupTimerCountDelta: vi.getTimerCount() - baselineTimerCount,
            }).toEqual({
              state: afterUnmount,
              cleanupTimerCountDelta: 0,
            })
          } finally {
            confirmReply.resolve(confirmationResponse)
            await Promise.allSettled(ownedOperations)
          }
        },
      )
    } finally {
      try {
        if (echoTimerHandle !== null) clearOwnedEchoTimer?.(echoTimerHandle)
      } finally {
        try {
          restoreTimerSpy?.()
        } finally {
          vi.useRealTimers()
        }
      }
    }
  })
  it('rejects new scan entry points after actual Vue unmount without native calls or public state changes', async () => {
    const timers = captureRealTimers()
    const echoTimerHandles: ReturnType<typeof globalThis.setTimeout>[] = []
    let clearOwnedEchoTimer: ((timer: ReturnType<typeof globalThis.setTimeout>) => void) | null = null
    let restoreTimerSpy: (() => void) | null = null

    vi.useFakeTimers()
    try {
      const fakeSetTimeout = globalThis.setTimeout
      const fakeClearTimeout = globalThis.clearTimeout.bind(globalThis)
      const timerSpy = vi.spyOn(globalThis, 'setTimeout')
      restoreTimerSpy = () => timerSpy.mockRestore()
      clearOwnedEchoTimer = timer => fakeClearTimeout(timer)
      timerSpy.mockImplementation((...args) => {
        const handle = fakeSetTimeout(...args)
        if (args[1] === ECHO_CLEANUP_DELAY_MS) echoTimerHandles.push(handle)
        return handle
      })

      {
        const ownedOperations: Promise<unknown>[] = []
        const selectReply = deferred<SelectScanRootResult>()
        observe(selectReply.promise, ownedOperations)
        const mediaGroupSelectScanRoot = vi.fn(() => selectReply.promise)

        try {
          await withMountedHost({ mediaGroupSelectScanRoot }, async host => {
            host.unmount()
            requireFulfilled(
              await observeBeforeDeadline(
                nextTick(),
                'Vue unmount flush before closed selectScanRoot',
                timers,
                ownedOperations,
              ),
              'Vue unmount flush before closed selectScanRoot',
            )
            const afterUnmount = publicStateSnapshot(host.mg)
            expect(mediaGroupSelectScanRoot).not.toHaveBeenCalled()
            const nativeCallCount = mediaGroupSelectScanRoot.mock.calls.length
            const request = host.mg.selectScanRoot()
            const requestOutcome = observeBeforeDeadline(
              request,
              'closed selectScanRoot public operation',
              timers,
              ownedOperations,
            )
            observe(request, ownedOperations)

            expect(mediaGroupSelectScanRoot).toHaveBeenCalledTimes(nativeCallCount)
            const response = requireFulfilled(await requestOutcome, 'closed selectScanRoot public operation')
            expect(response.success).toBe(false)
            expect(mediaGroupSelectScanRoot).toHaveBeenCalledTimes(nativeCallCount)
            expect(publicStateSnapshot(host.mg)).toEqual(afterUnmount)
          })
        } finally {
          selectReply.resolve(rootSelection())
          await Promise.allSettled(ownedOperations)
        }
      }

      {
        const ownedOperations: Promise<unknown>[] = []
        const rootResponse = rootSelection()
        const rootApiPromise = Promise.resolve(rootResponse)
        observe(rootApiPromise, ownedOperations)
        const startReply = deferred<StartScanResult>()
        observe(startReply.promise, ownedOperations)
        const successfulScan: Extract<StartScanResult, { ok: true }> = {
          ok: true,
          data: {
            scanSessionId: 'synthetic-cleanup-session',
            groups: [makeCandidateGroup()],
          },
        }
        const mediaGroupSelectScanRoot = vi.fn(() => rootApiPromise)
        const mediaGroupStartScan = vi.fn((_input: StartScanInput) => startReply.promise)

        try {
          await withMountedHost(
            { mediaGroupSelectScanRoot, mediaGroupStartScan },
            async host => {
              const rootRequest = host.mg.selectScanRoot()
              const rootOutcome = observeBeforeDeadline(
                rootRequest,
                'normal scan-root selection before closed startScan',
                timers,
                ownedOperations,
              )
              observe(rootRequest, ownedOperations)
              expect(requireFulfilled(await rootOutcome, 'normal scan-root selection before closed startScan'))
                .toBe(rootResponse)
              expect(mediaGroupSelectScanRoot).toHaveBeenCalledTimes(1)
              expect(host.mg.scanRootToken.value).toBe(rootResponse.rootToken)

              expect(mediaGroupStartScan).not.toHaveBeenCalled()
              host.unmount()
              requireFulfilled(
                await observeBeforeDeadline(
                  nextTick(),
                  'Vue unmount flush before closed startScan',
                  timers,
                  ownedOperations,
                ),
                'Vue unmount flush before closed startScan',
              )
              const afterUnmount = publicStateSnapshot(host.mg)
              const nativeCallCounts = {
                selectScanRoot: mediaGroupSelectScanRoot.mock.calls.length,
                startScan: mediaGroupStartScan.mock.calls.length,
              }
              const request = host.mg.startScan('synthetic-page')
              const requestOutcome = observeBeforeDeadline(
                request,
                'closed startScan public operation',
                timers,
                ownedOperations,
              )
              observe(request, ownedOperations)

              expect({
                selectScanRoot: mediaGroupSelectScanRoot.mock.calls.length,
                startScan: mediaGroupStartScan.mock.calls.length,
              }).toEqual(nativeCallCounts)
              const response = requireFulfilled(await requestOutcome, 'closed startScan public operation')
              expect(response.ok).toBe(false)
              expect({
                selectScanRoot: mediaGroupSelectScanRoot.mock.calls.length,
                startScan: mediaGroupStartScan.mock.calls.length,
              }).toEqual(nativeCallCounts)
              expect(publicStateSnapshot(host.mg)).toEqual(afterUnmount)
            },
          )
        } finally {
          startReply.resolve(successfulScan)
          await Promise.allSettled(ownedOperations)
        }
      }

      {
        const ownedOperations: Promise<unknown>[] = []
        const rootResponse = rootSelection()
        const candidateGroup = makeCandidateGroup()
        const scanResponse: Extract<StartScanResult, { ok: true }> = {
          ok: true,
          data: {
            scanSessionId: 'synthetic-closed-confirm-session',
            groups: [candidateGroup],
          },
        }
        const rootApiPromise = Promise.resolve(rootResponse)
        const scanApiPromise = Promise.resolve(scanResponse)
        observe(rootApiPromise, ownedOperations)
        observe(scanApiPromise, ownedOperations)
        const confirmReply = deferred<ConfirmCandidatesResult>()
        observe(confirmReply.promise, ownedOperations)
        const mediaGroupSelectScanRoot = vi.fn(() => rootApiPromise)
        const mediaGroupStartScan = vi.fn((_input: StartScanInput) => scanApiPromise)
        const mediaGroupConfirmCandidates = vi.fn((_input: ConfirmCandidatesInput) => confirmReply.promise)
        const confirmed: MediaGroupConfirmCandidate[] = [{
          groupCandidateId: candidateGroup.groupCandidateId,
          members: [{
            candidateId: candidateGroup.members[0].candidateId,
            selected: true,
          }],
        }]
        const confirmationResponse: ConfirmCandidatesResult = {
          ok: true,
          data: { groupIds: ['synthetic-closed-confirmed-group'] },
        }

        try {
          await withMountedHost(
            { mediaGroupSelectScanRoot, mediaGroupStartScan, mediaGroupConfirmCandidates },
            async host => {
              const rootRequest = host.mg.selectScanRoot()
              const rootOutcome = observeBeforeDeadline(
                rootRequest,
                'normal scan-root selection before closed confirmCandidates',
                timers,
                ownedOperations,
              )
              observe(rootRequest, ownedOperations)
              expect(requireFulfilled(await rootOutcome, 'normal scan-root selection before closed confirmCandidates'))
                .toBe(rootResponse)
              expect(mediaGroupSelectScanRoot).toHaveBeenCalledTimes(1)
              expect(host.mg.scanRootToken.value).toBe(rootResponse.rootToken)

              const scanRequest = host.mg.startScan('synthetic-page')
              const scanOutcome = observeBeforeDeadline(
                scanRequest,
                'normal startScan before closed confirmCandidates',
                timers,
                ownedOperations,
              )
              observe(scanRequest, ownedOperations)
              expect(requireFulfilled(await scanOutcome, 'normal startScan before closed confirmCandidates'))
                .toBe(scanResponse)
              expect(mediaGroupStartScan).toHaveBeenCalledTimes(1)
              expect(mediaGroupStartScan).toHaveBeenCalledWith({
                pageId: 'synthetic-page',
                rootToken: rootResponse.rootToken,
              })
              expect(host.mg.scanSessionId.value).toBe(scanResponse.data.scanSessionId)
              expect(host.mg.candidateGroups.value).toEqual([candidateGroup])
              expect(host.mg.candidateGroups.value[0].members).not.toHaveLength(0)

              expect(mediaGroupConfirmCandidates).not.toHaveBeenCalled()
              host.unmount()
              requireFulfilled(
                await observeBeforeDeadline(
                  nextTick(),
                  'Vue unmount flush before closed confirmCandidates',
                  timers,
                  ownedOperations,
                ),
                'Vue unmount flush before closed confirmCandidates',
              )
              const afterUnmount = publicStateSnapshot(host.mg)
              const nativeCallCounts = {
                selectScanRoot: mediaGroupSelectScanRoot.mock.calls.length,
                startScan: mediaGroupStartScan.mock.calls.length,
                confirmCandidates: mediaGroupConfirmCandidates.mock.calls.length,
              }
              const request = host.mg.confirmCandidates(confirmed, ['synthetic-tag'])
              const requestOutcome = observeBeforeDeadline(
                request,
                'closed confirmCandidates public operation',
                timers,
                ownedOperations,
              )
              observe(request, ownedOperations)

              expect({
                selectScanRoot: mediaGroupSelectScanRoot.mock.calls.length,
                startScan: mediaGroupStartScan.mock.calls.length,
                confirmCandidates: mediaGroupConfirmCandidates.mock.calls.length,
              }).toEqual(nativeCallCounts)
              const response = requireFulfilled(await requestOutcome, 'closed confirmCandidates public operation')
              expect(response.ok).toBe(false)
              expect({
                selectScanRoot: mediaGroupSelectScanRoot.mock.calls.length,
                startScan: mediaGroupStartScan.mock.calls.length,
                confirmCandidates: mediaGroupConfirmCandidates.mock.calls.length,
              }).toEqual(nativeCallCounts)
              expect(publicStateSnapshot(host.mg)).toEqual(afterUnmount)
            },
          )
        } finally {
          confirmReply.resolve(confirmationResponse)
          await Promise.allSettled(ownedOperations)
        }
      }
    } finally {
      try {
        if (clearOwnedEchoTimer) {
          for (const handle of echoTimerHandles) clearOwnedEchoTimer(handle)
        }
      } finally {
        try {
          restoreTimerSpy?.()
        } finally {
          vi.useRealTimers()
        }
      }
    }
  })
})
