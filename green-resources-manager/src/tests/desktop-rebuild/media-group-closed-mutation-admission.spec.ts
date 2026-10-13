import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { useMediaGroups } from '../../composables/useMediaGroups'
import type { MediaGroupData, MediaGroupsChangedPayload } from '../../types/MediaGroup'

type ElectronApi = NonNullable<Window['electronAPI']>
type MediaGroupCreateInput = Parameters<ElectronApi['mediaGroupCreate']>[0]
type MediaGroupCreateResult = Awaited<ReturnType<ElectronApi['mediaGroupCreate']>>
type MediaGroupDissolveInput = Parameters<ElectronApi['mediaGroupDissolve']>[0]
type MediaGroupDissolveResult = Awaited<ReturnType<ElectronApi['mediaGroupDissolve']>>
type MediaGroupsChangedListener = Parameters<ElectronApi['onMediaGroupsChanged']>[0]
type MediaGroupsState = ReturnType<typeof useMediaGroups>
type PublicMutationResult = { ok: boolean }
interface MutationCallCounts {
  create: number
  addMember: number
  removeMember: number
  changeRole: number
  changeMain: number
  merge: number
  split: number
  dissolve: number
}
type PromiseOutcome<T> =
  | { status: 'fulfilled'; value: T }
  | { status: 'rejected'; reason: unknown }
type TestMediaGroupApi = Partial<Pick<
  ElectronApi,
  | 'mediaGroupCreate'
  | 'mediaGroupAddMember'
  | 'mediaGroupRemoveMember'
  | 'mediaGroupChangeRole'
  | 'mediaGroupChangeMain'
  | 'mediaGroupMerge'
  | 'mediaGroupSplit'
  | 'mediaGroupDissolve'
  | 'onMediaGroupsChanged'
>>

const nativeSetTimeout = globalThis.setTimeout.bind(globalThis)
const nativeClearTimeout = globalThis.clearTimeout.bind(globalThis)

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
}

function deferred<T>(): Deferred<T> {
  let resolvePromise!: (value: T) => void
  let settled = false
  const promise = new Promise<T>(resolve => {
    resolvePromise = resolve
  })

  return {
    promise,
    resolve(value) {
      if (settled) return
      settled = true
      resolvePromise(value)
    },
  }
}

function observe<T>(promise: Promise<T>, ownedPromises: Promise<unknown>[]): Promise<PromiseOutcome<T>> {
  ownedPromises.push(promise)
  const outcome = promise.then(
    value => ({ status: 'fulfilled' as const, value }),
    reason => ({ status: 'rejected' as const, reason }),
  )
  ownedPromises.push(outcome)
  return outcome
}

async function drainOwnedPromises(ownedPromises: Promise<unknown>[]): Promise<void> {
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<void>((_resolve, reject) => {
    deadlineTimer = nativeSetTimeout(() => {
      reject(new Error('Owned public promises did not drain within 1000ms'))
    }, 1000)
  })

  try {
    await Promise.race([
      Promise.allSettled(ownedPromises).then(() => undefined),
      deadline,
    ])
  } finally {
    if (deadlineTimer !== undefined) nativeClearTimeout(deadlineTimer)
  }
}

function requireValue<T>(value: T | null | undefined, message: string): T {
  if (value == null) throw new Error(message)
  return value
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

interface MountedMediaGroupsHost {
  mg: MediaGroupsState
  unmount(): void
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

function successfulCreate(groupId: string): MediaGroupCreateResult {
  return { ok: true, data: { groupId } }
}

function copyGroup(group: MediaGroupData | null): MediaGroupData | null {
  if (group === null) return null
  return { ...group, members: group.members.map(member => ({ ...member })) }
}

function publicStateSnapshot(mg: MediaGroupsState) {
  return {
    groups: mg.groups.value.map(group => copyGroup(group)),
    ungrouped: mg.ungrouped.value.map(item => ({ ...item })),
    currentGroup: copyGroup(mg.currentGroup.value),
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
    candidateGroups: mg.candidateGroups.value.map(group => ({
      ...group,
      members: group.members.map(member => ({ ...member })),
    })),
    scanLoading: mg.scanLoading.value,
    scanError: mg.scanError.value,
  }
}

function changedPayload(sourceOpId: string, seq: number): MediaGroupsChangedPayload {
  return {
    changeType: 'members-changed',
    pageId: 'videos',
    groupId: 'group-control',
    invalidateScope: 'page',
    sourceOpId,
    seq,
  }
}

function expectLocalFailure(name: string, outcome: PromiseOutcome<PublicMutationResult>): void {
  expect(outcome.status, `${name} should settle after unmount`).toBe('fulfilled')
  if (outcome.status !== 'fulfilled') return
  expect(outcome.value.ok, `${name} should return a local failure after unmount`).toBe(false)
}

async function expectClosedMutation(
  name: string,
  mutation: Promise<PublicMutationResult>,
  ownedPromises: Promise<unknown>[],
  callsAtUnmount: MutationCallCounts,
  readCalls: () => MutationCallCounts,
): Promise<void> {
  const outcome = observe(mutation, ownedPromises)
  expect(readCalls(), `${name} should not reach native mutation after unmount`).toEqual(callsAtUnmount)
  expectLocalFailure(name, await outcome)
}

describe('useMediaGroups closed mutation admission', () => {
  it('keeps live create available and rejects all new mutations after actual Vue unmount', async () => {
    vi.useFakeTimers()
    const createReply = deferred<MediaGroupCreateResult>()
    const createMembers: MediaGroupCreateInput['members'] = [
      { resourceType: 'video', resourceId: 'closed-admission-video', role: 'main' },
    ]
    const mediaGroupCreate = vi.fn((_input: MediaGroupCreateInput) => createReply.promise)
    const mediaGroupAddMember = vi.fn((
      _input: Parameters<ElectronApi['mediaGroupAddMember']>[0],
    ): Promise<Awaited<ReturnType<ElectronApi['mediaGroupAddMember']>>> =>
      Promise.resolve<Awaited<ReturnType<ElectronApi['mediaGroupAddMember']>>>({ ok: true, data: 'added-member' }))
    const mediaGroupRemoveMember = vi.fn((
      _input: Parameters<ElectronApi['mediaGroupRemoveMember']>[0],
    ): Promise<Awaited<ReturnType<ElectronApi['mediaGroupRemoveMember']>>> =>
      Promise.resolve<Awaited<ReturnType<ElectronApi['mediaGroupRemoveMember']>>>({ ok: true }))
    const mediaGroupChangeRole = vi.fn((
      _input: Parameters<ElectronApi['mediaGroupChangeRole']>[0],
    ): Promise<Awaited<ReturnType<ElectronApi['mediaGroupChangeRole']>>> =>
      Promise.resolve<Awaited<ReturnType<ElectronApi['mediaGroupChangeRole']>>>({ ok: true }))
    const mediaGroupChangeMain = vi.fn((
      _input: Parameters<ElectronApi['mediaGroupChangeMain']>[0],
    ): Promise<Awaited<ReturnType<ElectronApi['mediaGroupChangeMain']>>> =>
      Promise.resolve<Awaited<ReturnType<ElectronApi['mediaGroupChangeMain']>>>({ ok: true }))
    const mediaGroupMerge = vi.fn((
      _input: Parameters<ElectronApi['mediaGroupMerge']>[0],
    ): Promise<Awaited<ReturnType<ElectronApi['mediaGroupMerge']>>> =>
      Promise.resolve<Awaited<ReturnType<ElectronApi['mediaGroupMerge']>>>({ ok: true }))
    const mediaGroupSplit = vi.fn((
      _input: Parameters<ElectronApi['mediaGroupSplit']>[0],
    ): Promise<Awaited<ReturnType<ElectronApi['mediaGroupSplit']>>> =>
      Promise.resolve<Awaited<ReturnType<ElectronApi['mediaGroupSplit']>>>({ ok: true, data: { newGroupId: 'synthetic-split-group' } }))
    const mediaGroupDissolve = vi.fn((
      _input: Parameters<ElectronApi['mediaGroupDissolve']>[0],
    ): Promise<MediaGroupDissolveResult> => Promise.resolve<MediaGroupDissolveResult>({ ok: true }))
    const api: TestMediaGroupApi = {
      mediaGroupCreate,
      mediaGroupAddMember,
      mediaGroupRemoveMember,
      mediaGroupChangeRole,
      mediaGroupChangeMain,
      mediaGroupMerge,
      mediaGroupSplit,
      mediaGroupDissolve,
    }
    const ownedPromises: Promise<unknown>[] = []

    try {
      await withMountedHost(api, async host => {
        const baselineTimerCount = vi.getTimerCount()
        try {
          const liveCreate = observe(
            host.mg.createGroup('videos', createMembers, 'Admission control'),
            ownedPromises,
          )
          const liveCreateRequest = requireValue(
            mediaGroupCreate.mock.calls[0]?.[0],
            'Live create did not reach the typed mediaGroupCreate boundary',
          )
          expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
          expect(liveCreateRequest).toMatchObject({
            pageId: 'videos',
            members: createMembers,
            displayName: 'Admission control',
          })
          expect(liveCreateRequest.sourceOpId).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
          )

          const liveCreateResult = successfulCreate('live-control-group')
          createReply.resolve(liveCreateResult)
          const liveCreateOutcome = await liveCreate
          expect(liveCreateOutcome.status).toBe('fulfilled')
          if (liveCreateOutcome.status !== 'fulfilled') return
          expect(liveCreateOutcome.value).toEqual(liveCreateResult)
          expect(vi.getTimerCount()).toBe(baselineTimerCount + 1)

          host.unmount()
          await nextTick()
          const readMutationCalls = (): MutationCallCounts => ({
            create: mediaGroupCreate.mock.calls.length,
            addMember: mediaGroupAddMember.mock.calls.length,
            removeMember: mediaGroupRemoveMember.mock.calls.length,
            changeRole: mediaGroupChangeRole.mock.calls.length,
            changeMain: mediaGroupChangeMain.mock.calls.length,
            merge: mediaGroupMerge.mock.calls.length,
            split: mediaGroupSplit.mock.calls.length,
            dissolve: mediaGroupDissolve.mock.calls.length,
          })
          const callsAtUnmount = readMutationCalls()
          expect(callsAtUnmount).toEqual({
            create: 1,
            addMember: 0,
            removeMember: 0,
            changeRole: 0,
            changeMain: 0,
            merge: 0,
            split: 0,
            dissolve: 0,
          })
          expect(vi.getTimerCount()).toBe(baselineTimerCount)

          const mutations: Array<{ name: string; invoke: () => Promise<PublicMutationResult> }> = [
            { name: 'createGroup', invoke: () => host.mg.createGroup('videos', createMembers, 'Closed create') },
            { name: 'addMember', invoke: () => host.mg.addMember('closed-group', 'video', 'closed-video', 'gallery', 1) },
            { name: 'removeMember', invoke: () => host.mg.removeMember('closed-group', 'closed-member', 1) },
            { name: 'changeRole', invoke: () => host.mg.changeRole('closed-group', 'closed-member', 'gallery', 1) },
            { name: 'changeMain', invoke: () => host.mg.changeMain('closed-group', 'closed-member', 1) },
            { name: 'mergeGroups', invoke: () => host.mg.mergeGroups(['closed-source'], 'closed-target', { 'closed-source': 1, 'closed-target': 1 }) },
            { name: 'splitGroup', invoke: () => host.mg.splitGroup('closed-group', ['closed-member'], 'closed-member', 1) },
            { name: 'dissolveGroup', invoke: () => host.mg.dissolveGroup('closed-group', 1) },
          ]
          for (const mutation of mutations) {
            await expectClosedMutation(mutation.name, mutation.invoke(), ownedPromises, callsAtUnmount, readMutationCalls)
          }
          expect(readMutationCalls()).toEqual(callsAtUnmount)
          expect(vi.getTimerCount()).toBe(baselineTimerCount)
        } finally {
          createReply.resolve(successfulCreate('cleanup-created-group'))
          host.unmount()
          await nextTick()
          await drainOwnedPromises(ownedPromises)
        }
      })
    } finally {
      try {
        vi.runOnlyPendingTimers()
      } finally {
        vi.useRealTimers()
      }
    }
  })

  it('preserves accepted create and dissolve replies after actual unmount and disposes their listener', async () => {
    vi.useFakeTimers()
    const baselineTimerCount = vi.getTimerCount()
    const createReply = deferred<MediaGroupCreateResult>()
    const dissolveReply = deferred<MediaGroupDissolveResult>()
    const createMembers: MediaGroupCreateInput['members'] = [
      { resourceType: 'video', resourceId: 'accepted-create-video', role: 'main' },
    ]
    const mediaGroupCreate = vi.fn((_input: MediaGroupCreateInput) => createReply.promise)
    const mediaGroupDissolve = vi.fn((_input: MediaGroupDissolveInput) => dissolveReply.promise)
    const changed = vi.fn((_payload: MediaGroupsChangedPayload) => undefined)
    const registered: { listener: MediaGroupsChangedListener | null } = { listener: null }
    const disposer = vi.fn(() => undefined)
    const onMediaGroupsChanged = vi.fn((listener: MediaGroupsChangedListener) => {
      registered.listener = listener
      return disposer
    })
    const api: TestMediaGroupApi = { mediaGroupCreate, mediaGroupDissolve, onMediaGroupsChanged }
    const ownedPromises: Promise<unknown>[] = []

    try {
      await withMountedHost(api, async host => {
        try {
          host.mg.subscribe(changed)
          const createOutcome = observe(
            host.mg.createGroup('videos', createMembers, 'Accepted create'),
            ownedPromises,
          )
          const dissolveOutcome = observe(
            host.mg.dissolveGroup('accepted-group', 4),
            ownedPromises,
          )
          const createRequest = requireValue(
            mediaGroupCreate.mock.calls[0]?.[0],
            'Accepted create did not reach the typed mediaGroupCreate boundary',
          )
          const dissolveRequest = requireValue(
            mediaGroupDissolve.mock.calls[0]?.[0],
            'Accepted dissolve did not reach the typed mediaGroupDissolve boundary',
          )
          expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
          expect(mediaGroupDissolve).toHaveBeenCalledTimes(1)
          expect(onMediaGroupsChanged).toHaveBeenCalledTimes(1)
          expect(createRequest.sourceOpId).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
          )
          expect(dissolveRequest.sourceOpId).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
          )
          expect(createRequest.sourceOpId).not.toBe(dissolveRequest.sourceOpId)

          host.unmount()
          await nextTick()
          const stateAtUnmount = publicStateSnapshot(host.mg)
          const timerCountAtUnmount = vi.getTimerCount()
          expect(disposer).toHaveBeenCalledTimes(1)
          expect(timerCountAtUnmount).toBe(baselineTimerCount)
          host.mg.unsubscribe()
          expect(disposer).toHaveBeenCalledTimes(1)

          const lateCreateResult = successfulCreate('accepted-late-group')
          const lateDissolveResult: MediaGroupDissolveResult = {
            ok: false,
            code: 'VERSION_CONFLICT',
            message: 'Controlled version conflict',
          }
          createReply.resolve(lateCreateResult)
          dissolveReply.resolve(lateDissolveResult)
          const [lateCreateOutcome, lateDissolveOutcome] = await Promise.all([
            createOutcome,
            dissolveOutcome,
          ])
          expect(lateCreateOutcome.status).toBe('fulfilled')
          if (lateCreateOutcome.status !== 'fulfilled') return
          expect(lateCreateOutcome.value).toEqual(lateCreateResult)
          expect(lateDissolveOutcome.status).toBe('fulfilled')
          if (lateDissolveOutcome.status !== 'fulfilled') return
          expect(lateDissolveOutcome.value).toEqual(lateDissolveResult)

          const listener = requireValue(registered.listener, 'onMediaGroupsChanged did not register its listener')
          listener(changedPayload(createRequest.sourceOpId, 1))
          expect(changed).not.toHaveBeenCalled()
          expect(publicStateSnapshot(host.mg)).toEqual(stateAtUnmount)
          expect(vi.getTimerCount()).toBe(timerCountAtUnmount)
          expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
          expect(mediaGroupDissolve).toHaveBeenCalledTimes(1)
        } finally {
          createReply.resolve(successfulCreate('cleanup-created-group'))
          dissolveReply.resolve({ ok: false, code: 'VERSION_CONFLICT', message: 'Cleanup response' })
          host.unmount()
          await nextTick()
          await drainOwnedPromises(ownedPromises)
        }
      })
    } finally {
      try {
        vi.runOnlyPendingTimers()
      } finally {
        vi.useRealTimers()
      }
    }
  })
})
