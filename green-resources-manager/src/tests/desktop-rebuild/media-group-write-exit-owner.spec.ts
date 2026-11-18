import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import {
  useMediaGroups,
  type MediaGroupWriteExitFailureCode,
  type MediaGroupWriteExitOwner,
  type MediaGroupWriteExitResult,
} from '../../composables/useMediaGroups'
import type {
  GroupCandidateData,
  MediaGroupConfirmCandidate,
} from '../../types/MediaGroup'

type ElectronApi = NonNullable<Window['electronAPI']>
type MediaGroupsState = ReturnType<typeof useMediaGroups>
type CreateInput = Parameters<ElectronApi['mediaGroupCreate']>[0]
type CreateResult = Awaited<ReturnType<ElectronApi['mediaGroupCreate']>>
type AddMemberInput = Parameters<ElectronApi['mediaGroupAddMember']>[0]
type AddMemberResult = Awaited<ReturnType<ElectronApi['mediaGroupAddMember']>>
type RemoveMemberInput = Parameters<ElectronApi['mediaGroupRemoveMember']>[0]
type RemoveMemberResult = Awaited<ReturnType<ElectronApi['mediaGroupRemoveMember']>>
type ChangeRoleInput = Parameters<ElectronApi['mediaGroupChangeRole']>[0]
type ChangeRoleResult = Awaited<ReturnType<ElectronApi['mediaGroupChangeRole']>>
type ChangeMainInput = Parameters<ElectronApi['mediaGroupChangeMain']>[0]
type ChangeMainResult = Awaited<ReturnType<ElectronApi['mediaGroupChangeMain']>>
type MergeInput = Parameters<ElectronApi['mediaGroupMerge']>[0]
type MergeResult = Awaited<ReturnType<ElectronApi['mediaGroupMerge']>>
type SplitInput = Parameters<ElectronApi['mediaGroupSplit']>[0]
type SplitResult = Awaited<ReturnType<ElectronApi['mediaGroupSplit']>>
type DissolveInput = Parameters<ElectronApi['mediaGroupDissolve']>[0]
type DissolveResult = Awaited<ReturnType<ElectronApi['mediaGroupDissolve']>>
type ListInput = Parameters<ElectronApi['mediaGroupList']>[0]
type ListResult = Awaited<ReturnType<ElectronApi['mediaGroupList']>>
type SelectScanRootResult = Awaited<ReturnType<ElectronApi['mediaGroupSelectScanRoot']>>
type StartScanInput = Parameters<ElectronApi['mediaGroupStartScan']>[0]
type StartScanResult = Awaited<ReturnType<ElectronApi['mediaGroupStartScan']>>
type ConfirmInput = Parameters<ElectronApi['mediaGroupConfirmCandidates']>[0]
type ConfirmResult = Awaited<ReturnType<ElectronApi['mediaGroupConfirmCandidates']>>
type ChangedListener = Parameters<ElectronApi['onMediaGroupsChanged']>[0]
type PublicWriteResult = { ok: boolean; code?: string }

type PromiseOutcome<T> =
  | { status: 'fulfilled'; value: T }
  | { status: 'rejected'; reason: unknown }

type LateScenario<T> =
  | { label: string; kind: 'resolve'; value: T }
  | { label: string; kind: 'reject'; reason: Error }

type TestMediaGroupApi = Partial<Pick<
  ElectronApi,
  | 'mediaGroupList'
  | 'mediaGroupCreate'
  | 'mediaGroupAddMember'
  | 'mediaGroupRemoveMember'
  | 'mediaGroupChangeRole'
  | 'mediaGroupChangeMain'
  | 'mediaGroupMerge'
  | 'mediaGroupSplit'
  | 'mediaGroupDissolve'
  | 'mediaGroupSelectScanRoot'
  | 'mediaGroupStartScan'
  | 'mediaGroupConfirmCandidates'
  | 'onMediaGroupsChanged'
>>

const REAL_ASYNC_DEADLINE_MS = 1000
const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const nativeSetTimeout = globalThis.setTimeout.bind(globalThis)
const nativeClearTimeout = globalThis.clearTimeout.bind(globalThis)

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
}

interface MountedMediaGroupsHost {
  mg: MediaGroupsState
  unmount(): void
}

interface ScanPlan {
  root: Extract<SelectScanRootResult, { success: true }>
  candidate: GroupCandidateData
  scan: Extract<StartScanResult, { ok: true }>
  confirmed: MediaGroupConfirmCandidate[]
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

function observe<T>(
  promise: Promise<T>,
  ownedPromises: Promise<unknown>[],
): Promise<PromiseOutcome<T>> {
  const outcome = promise.then(
    value => ({ status: 'fulfilled' as const, value }),
    reason => ({ status: 'rejected' as const, reason }),
  )
  ownedPromises.push(outcome)
  return outcome
}

async function withinDeadline<T>(promise: Promise<T>, label: string): Promise<T> {
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    deadlineTimer = nativeSetTimeout(
      () => reject(new Error(label + ' did not settle within ' + REAL_ASYNC_DEADLINE_MS + 'ms')),
      REAL_ASYNC_DEADLINE_MS,
    )
  })

  try {
    return await Promise.race([promise, deadline])
  } finally {
    if (deadlineTimer !== undefined) nativeClearTimeout(deadlineTimer)
  }
}

async function drainOwnedPromises(ownedPromises: Promise<unknown>[]): Promise<void> {
  await withinDeadline(Promise.allSettled(ownedPromises).then(() => undefined), 'Owned public operations')
}

async function flushPromiseJobs(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

function requireValue<T>(value: T | null | undefined, message: string): T {
  if (value == null) throw new Error(message)
  return value
}

function requireFulfilled<T>(outcome: PromiseOutcome<T>, label: string): T {
  if (outcome.status === 'rejected') {
    throw new Error(label + ' rejected: ' + String(outcome.reason))
  }
  return outcome.value
}

function expectRejectedWith<T>(outcome: PromiseOutcome<T>, reason: unknown, label: string): void {
  expect(outcome.status, label + ' should reject').toBe('rejected')
  if (outcome.status === 'rejected') expect(outcome.reason, label + ' should preserve the same Error').toBe(reason)
}

function expectExitReady(result: MediaGroupWriteExitResult, label: string): void {
  expect(result, label).toMatchObject({ ok: true })
}

function expectExitFailure(
  result: MediaGroupWriteExitResult,
  code: MediaGroupWriteExitFailureCode,
  label: string,
): void {
  expect(result, label).toMatchObject({ ok: false, code })
}

function expectSourceOpId(value: unknown, label: string): void {
  expect(value, label + ' should use one UUID v4 sourceOpId').toMatch(UUID_V4_PATTERN)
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

function ownerOf(mg: MediaGroupsState): MediaGroupWriteExitOwner {
  return mg.mediaGroupWriteExitOwner
}

function makeScanPlan(sessionId: string): ScanPlan {
  const candidate: GroupCandidateData = {
    groupCandidateId: sessionId + '-candidate-group',
    displayName: 'Synthetic candidate group',
    members: [{
      candidateId: sessionId + '-candidate-member',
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
  return {
    root: {
      success: true,
      rootToken: sessionId + '-root-token',
      displayName: 'Synthetic scan root',
    },
    candidate,
    scan: {
      ok: true,
      data: { scanSessionId: sessionId, groups: [candidate] },
    },
    confirmed: [{
      groupCandidateId: candidate.groupCandidateId,
      members: [{
        candidateId: candidate.members[0].candidateId,
        selected: true,
      }],
    }],
  }
}

async function establishScanSession(
  host: MountedMediaGroupsHost,
  plan: ScanPlan,
  ownedPromises: Promise<unknown>[],
): Promise<void> {
  const rootOutcome = observe(host.mg.selectScanRoot(), ownedPromises)
  expect(requireFulfilled(
    await withinDeadline(rootOutcome, 'selectScanRoot'),
    'selectScanRoot',
  )).toBe(plan.root)

  const startOutcome = observe(host.mg.startScan('videos'), ownedPromises)
  expect(requireFulfilled(
    await withinDeadline(startOutcome, 'startScan'),
    'startScan',
  )).toBe(plan.scan)
  expect(host.mg.scanSessionId.value).toBe(plan.scan.data.scanSessionId)
  expect(host.mg.candidateGroups.value).toEqual([plan.candidate])
}

function scanStateSnapshot(mg: MediaGroupsState) {
  return {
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

function successfulCreate(groupId: string): CreateResult {
  return { ok: true, data: { groupId } }
}

function successfulAddMember(): AddMemberResult {
  return { ok: true, data: 'added-member' }
}

function successfulRemoveMember(): RemoveMemberResult {
  return { ok: true }
}

function successfulChangeRole(): ChangeRoleResult {
  return { ok: true }
}

function successfulChangeMain(): ChangeMainResult {
  return { ok: true }
}

function successfulMerge(): MergeResult {
  return { ok: true }
}

function successfulSplit(): SplitResult {
  return { ok: true, data: { newGroupId: 'synthetic-split-group' } }
}

function successfulDissolve(): DissolveResult {
  return { ok: true }
}

function successfulConfirm(groupId: string): ConfirmResult {
  return { ok: true, data: { groupIds: [groupId] } }
}

function resolveScenario<T>(reply: Deferred<T>, scenario: LateScenario<T>): void {
  if (scenario.kind === 'resolve') reply.resolve(scenario.value)
  else reply.reject(scenario.reason)
}

function expectScenarioOutcome<T>(
  outcome: PromiseOutcome<T>,
  scenario: LateScenario<T>,
  label: string,
): void {
  if (scenario.kind === 'resolve') {
    expect(outcome.status, label + ' should preserve the native result').toBe('fulfilled')
    if (outcome.status === 'fulfilled') expect(outcome.value).toBe(scenario.value)
  } else {
    expectRejectedWith(outcome, scenario.reason, label)
  }
}

async function expectBlockedWrite(
  name: string,
  operation: Promise<PublicWriteResult>,
  ownedPromises: Promise<unknown>[],
): Promise<void> {
  const outcome = await withinDeadline(observe(operation, ownedPromises), name)
  const result = requireFulfilled(outcome, name)
  expect(result, name + ' should be rejected locally by the active owner').toMatchObject({
    ok: false,
    code: 'EXIT_ATTEMPT_BUSY',
  })
}

async function expectClosedWrite(
  name: string,
  operation: Promise<PublicWriteResult>,
  ownedPromises: Promise<unknown>[],
): Promise<void> {
  const outcome = await withinDeadline(observe(operation, ownedPromises), name)
  const result = requireFulfilled(outcome, name)
  expect(result, name + ' should preserve the closed-view response').toMatchObject({
    ok: false,
    code: 'VIEW_CLOSED',
  })
}

describe('useMediaGroups nested write-exit owner', () => {
  it.each(['abort', 'failed write', 'rejected write'] as const)(
    'keeps %s attempt IDs retired without blocking fresh attempts',
    async retirement => {
      const reply = deferred<CreateResult>()
      const mediaGroupCreate = vi.fn(() => reply.promise)
      await withMountedHost({ mediaGroupCreate }, async host => {
        const owner = ownerOf(host.mg)
        const stale = { ok: false, code: 'STALE_EXIT_ATTEMPT' }
        const notPrepared = { ok: false, code: 'EXIT_NOT_PREPARED' }
        expect(owner.abortExit('fresh')).toEqual(notPrepared)
        await expect(owner.commitExit('fresh')).resolves.toEqual(notPrepared)

        if (retirement === 'abort') {
          await expect(owner.prepareExit('retired')).resolves.toEqual({ ok: true })
          expect(owner.abortExit('retired')).toEqual({ ok: true })
        } else {
          const write = host.mg.createGroup('videos', [], 'Retirement test')
          const writeOutcome = write.catch(error => error)
          const prepare = owner.prepareExit('retired')
          if (retirement === 'failed write') {
            reply.resolve({ ok: false, code: 'DATABASE_ERROR', message: 'Native write failed' })
          } else {
            reply.reject(new Error('Native write rejected'))
          }
          await writeOutcome
          await expect(prepare).resolves.toEqual({ ok: false, code: 'GROUP_WRITE_FAILED' })
        }

        async function expectRetired() {
          await expect(owner.prepareExit('retired')).resolves.toEqual(stale)
          expect(owner.abortExit('retired')).toEqual(stale)
          await expect(owner.commitExit('retired')).resolves.toEqual(stale)
        }

        await expectRetired()
        const freshPrepare = owner.prepareExit('fresh')
        expect(owner.prepareExit('fresh')).toBe(freshPrepare)
        await expect(freshPrepare).resolves.toEqual({ ok: true })
        await expectRetired()
        await expect(owner.prepareExit('another-fresh')).resolves.toEqual({
          ok: false, code: 'EXIT_ATTEMPT_BUSY',
        })
        expect(owner.abortExit('another-fresh')).toEqual(notPrepared)
        await expect(owner.commitExit('another-fresh')).resolves.toEqual(notPrepared)

        const freshCommit = owner.commitExit('fresh')
        expect(owner.commitExit('fresh')).toBe(freshCommit)
        await expect(freshCommit).resolves.toEqual({ ok: true })
        await expectRetired()
        expect(owner.abortExit('fresh')).toEqual({ ok: false, code: 'EXIT_COMMIT_IN_PROGRESS' })
        expect(mediaGroupCreate).toHaveBeenCalledTimes(retirement === 'abort' ? 0 : 1)
      })
    },
  )

  it('keeps the barrier idle without I/O, validates leases, excludes readers, and blocks all nine writers', async () => {
    const ownedPromises: Promise<unknown>[] = []
    const readReply = deferred<ListResult>()
    let listCallCount = 0
    const mediaGroupList = vi.fn((_input: ListInput): Promise<ListResult> => {
      listCallCount += 1
      return listCallCount === 1
        ? readReply.promise
        : Promise.resolve({ ok: true, data: [] })
    })
    const plan = makeScanPlan('admission-session')
    const mediaGroupCreate = vi.fn((_input: CreateInput): Promise<CreateResult> =>
      Promise.resolve(successfulCreate('blocked-create')))
    const mediaGroupAddMember = vi.fn((_input: AddMemberInput): Promise<AddMemberResult> =>
      Promise.resolve(successfulAddMember()))
    const mediaGroupRemoveMember = vi.fn((_input: RemoveMemberInput): Promise<RemoveMemberResult> =>
      Promise.resolve(successfulRemoveMember()))
    const mediaGroupChangeRole = vi.fn((_input: ChangeRoleInput): Promise<ChangeRoleResult> =>
      Promise.resolve(successfulChangeRole()))
    const mediaGroupChangeMain = vi.fn((_input: ChangeMainInput): Promise<ChangeMainResult> =>
      Promise.resolve(successfulChangeMain()))
    const mediaGroupMerge = vi.fn((_input: MergeInput): Promise<MergeResult> =>
      Promise.resolve(successfulMerge()))
    const mediaGroupSplit = vi.fn((_input: SplitInput): Promise<SplitResult> =>
      Promise.resolve(successfulSplit()))
    const mediaGroupDissolve = vi.fn((_input: DissolveInput): Promise<DissolveResult> =>
      Promise.resolve(successfulDissolve()))
    const mediaGroupSelectScanRoot = vi.fn((): Promise<SelectScanRootResult> =>
      Promise.resolve(plan.root))
    const mediaGroupStartScan = vi.fn((_input: StartScanInput): Promise<StartScanResult> =>
      Promise.resolve(plan.scan))
    const mediaGroupConfirmCandidates = vi.fn((_input: ConfirmInput): Promise<ConfirmResult> =>
      Promise.resolve(successfulConfirm('blocked-confirm')))
    const api: TestMediaGroupApi = {
      mediaGroupList,
      mediaGroupCreate,
      mediaGroupAddMember,
      mediaGroupRemoveMember,
      mediaGroupChangeRole,
      mediaGroupChangeMain,
      mediaGroupMerge,
      mediaGroupSplit,
      mediaGroupDissolve,
      mediaGroupSelectScanRoot,
      mediaGroupStartScan,
      mediaGroupConfirmCandidates,
    }

    try {
      await withMountedHost(api, async host => {
        try {
          expect(host.mg).not.toHaveProperty('prepareExit')
          expect(host.mg).not.toHaveProperty('abortExit')
          expect(host.mg).not.toHaveProperty('commitExit')
          const owner = ownerOf(host.mg)
          const writeCalls = () => [
            mediaGroupCreate.mock.calls.length,
            mediaGroupAddMember.mock.calls.length,
            mediaGroupRemoveMember.mock.calls.length,
            mediaGroupChangeRole.mock.calls.length,
            mediaGroupChangeMain.mock.calls.length,
            mediaGroupMerge.mock.calls.length,
            mediaGroupSplit.mock.calls.length,
            mediaGroupDissolve.mock.calls.length,
            mediaGroupConfirmCandidates.mock.calls.length,
          ]

          expect(writeCalls()).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0])
          expect(mediaGroupList).not.toHaveBeenCalled()
          expect(mediaGroupSelectScanRoot).not.toHaveBeenCalled()
          expect(mediaGroupStartScan).not.toHaveBeenCalled()

          for (const invalidId of ['', ' leading', 'trailing ', 'x'.repeat(129)]) {
            expectExitFailure(
              await withinDeadline(owner.prepareExit(invalidId), 'invalid attempt'),
              'INVALID_EXIT_ATTEMPT',
              'Invalid attempt identifiers must fail locally',
            )
            expectExitFailure(
              owner.abortExit(invalidId),
              'INVALID_EXIT_ATTEMPT',
              'Invalid attempt identifiers must fail locally on abort',
            )
            expectExitFailure(
              await withinDeadline(owner.commitExit(invalidId), 'invalid commit attempt'),
              'INVALID_EXIT_ATTEMPT',
              'Invalid attempt identifiers must fail locally on commit',
            )
          }
          expect(writeCalls()).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0])

          const idleResult = await withinDeadline(owner.prepareExit('idle-no-write'), 'idle prepare')
          expectExitReady(idleResult, 'An idle owner should be ready without a native call')
          expect(owner.abortExit('idle-no-write')).toMatchObject({ ok: true })
          expectExitFailure(
            await withinDeadline(owner.prepareExit('idle-no-write'), 'retired idle prepare'),
            'STALE_EXIT_ATTEMPT',
            'An aborted idle attempt must be stale on prepare',
          )
          expectExitFailure(
            owner.abortExit('idle-no-write'),
            'STALE_EXIT_ATTEMPT',
            'An aborted idle attempt must be stale on abort',
          )
          expectExitFailure(
            await withinDeadline(owner.commitExit('idle-no-write'), 'retired idle commit'),
            'STALE_EXIT_ATTEMPT',
            'An aborted idle attempt must be stale on commit',
          )
          expect(writeCalls()).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0])

          await establishScanSession(host, plan, ownedPromises)
          expect(mediaGroupSelectScanRoot).toHaveBeenCalledTimes(1)
          expect(mediaGroupStartScan).toHaveBeenCalledTimes(1)

          const heldRead = observe(host.mg.fetchGroups('videos'), ownedPromises)
          expect(mediaGroupList).toHaveBeenCalledTimes(1)
          const readBarrier = owner.prepareExit('read-is-outside')
          expect(owner.prepareExit('read-is-outside')).toBe(readBarrier)
          expectExitFailure(
            await withinDeadline(owner.prepareExit('different-attempt'), 'different attempt'),
            'EXIT_ATTEMPT_BUSY',
            'A second attempt must not replace the active lease',
          )

          expectExitReady(
            await withinDeadline(readBarrier, 'read exclusion prepare'),
            'A held reader must not delay write readiness',
          )
          const secondRead = observe(host.mg.fetchGroups('videos'), ownedPromises)
          expect(mediaGroupList).toHaveBeenCalledTimes(2)
          expect(requireFulfilled(
            await withinDeadline(secondRead, 'reader during barrier'),
            'reader during barrier',
          )).toBeUndefined()

          expectExitFailure(
            await withinDeadline(owner.prepareExit('idle-no-write'), 'retired idle during active prepare'),
            'STALE_EXIT_ATTEMPT',
            'An old idle attempt must stay stale while a fresh lease is active',
          )
          expectExitFailure(
            owner.abortExit('idle-no-write'),
            'STALE_EXIT_ATTEMPT',
            'An old idle attempt must stay stale on abort while a fresh lease is active',
          )
          expectExitFailure(
            await withinDeadline(owner.commitExit('idle-no-write'), 'retired idle during active commit'),
            'STALE_EXIT_ATTEMPT',
            'An old idle attempt must stay stale on commit while a fresh lease is active',
          )
          expect(writeCalls()).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0])
          expect(owner.prepareExit('read-is-outside')).toBe(readBarrier)

          const blockedWrites: Array<{ name: string; operation: Promise<PublicWriteResult> }> = [
            { name: 'createGroup', operation: host.mg.createGroup('videos', [{ resourceType: 'video', resourceId: 'blocked-video', role: 'main' }], 'Blocked') },
            { name: 'addMember', operation: host.mg.addMember('blocked-group', 'video', 'blocked-video', 'gallery', 1) },
            { name: 'removeMember', operation: host.mg.removeMember('blocked-group', 'blocked-member', 1) },
            { name: 'changeRole', operation: host.mg.changeRole('blocked-group', 'blocked-member', 'gallery', 1) },
            { name: 'changeMain', operation: host.mg.changeMain('blocked-group', 'blocked-member', 1) },
            { name: 'mergeGroups', operation: host.mg.mergeGroups(['blocked-source'], 'blocked-target', { 'blocked-source': 1, 'blocked-target': 1 }) },
            { name: 'splitGroup', operation: host.mg.splitGroup('blocked-group', ['blocked-member'], 'blocked-member', 1) },
            { name: 'dissolveGroup', operation: host.mg.dissolveGroup('blocked-group', 1) },
            { name: 'confirmCandidates', operation: host.mg.confirmCandidates(plan.confirmed, ['blocked-tag']) },
          ]
          for (const entry of blockedWrites) {
            await expectBlockedWrite(entry.name, entry.operation, ownedPromises)
          }

          expect(writeCalls()).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0])
          const commitPromise = owner.commitExit('read-is-outside')
          expect(owner.commitExit('read-is-outside')).toBe(commitPromise)
          expectExitReady(
            await withinDeadline(commitPromise, 'read-excluded commit'),
            'A ready write-only owner should commit locally',
          )
          expectExitFailure(
            owner.abortExit('read-is-outside'),
            'EXIT_COMMIT_IN_PROGRESS',
            'A committed owner cannot be aborted',
          )
          expect(owner.commitExit('read-is-outside')).toBe(commitPromise)
          expect(writeCalls()).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0])

          readReply.resolve({ ok: true, data: [] })
          expect(requireFulfilled(
            await withinDeadline(heldRead, 'held reader completion'),
            'held reader completion',
          )).toBeUndefined()
        } finally {
          readReply.resolve({ ok: true, data: [] })
          await drainOwnedPromises(ownedPromises)
        }
      })
    } finally {
      readReply.resolve({ ok: true, data: [] })
    }
  })

  it('waits for both admitted native writes and registers a write before reentrant native callbacks', async () => {
    vi.useFakeTimers()
    const timerBaseline = vi.getTimerCount()
    const ownedPromises: Promise<unknown>[] = []
    const createReply = deferred<CreateResult>()
    const dissolveReply = deferred<DissolveResult>()
    const ownerRef: { current: MediaGroupWriteExitOwner | null } = { current: null }
    let reentrantPrepare: Promise<MediaGroupWriteExitResult> | null = null
    const members: CreateInput['members'] = [
      { resourceType: 'video', resourceId: 'parallel-video', role: 'main' },
    ]
    const mediaGroupCreate = vi.fn((_input: CreateInput): Promise<CreateResult> => createReply.promise)
    const mediaGroupDissolve = vi.fn((_input: DissolveInput): Promise<DissolveResult> => {
      const owner = requireValue(ownerRef.current, 'The mounted owner must exist before the native dissolve callback')
      reentrantPrepare = owner.prepareExit('parallel-attempt')
      return dissolveReply.promise
    })
    const api: TestMediaGroupApi = { mediaGroupCreate, mediaGroupDissolve }

    try {
      await withMountedHost(api, async host => {
        try {
          const owner = ownerOf(host.mg)
          ownerRef.current = owner
          const createOutcome = observe(
            host.mg.createGroup('videos', members, 'Parallel write'),
            ownedPromises,
          )
          const dissolveOutcome = observe(
            host.mg.dissolveGroup('parallel-group', 7),
            ownedPromises,
          )
          const preparePromise = owner.prepareExit('parallel-attempt')
          expect(reentrantPrepare).toBe(preparePromise)
          const prepareOutcome = observe(preparePromise, ownedPromises)
          let prepareSettled = false
          void prepareOutcome.then(() => { prepareSettled = true })

          const createInput = requireValue(
            mediaGroupCreate.mock.calls[0]?.[0],
            'The real create call must reach its typed native boundary',
          )
          const dissolveInput = requireValue(
            mediaGroupDissolve.mock.calls[0]?.[0],
            'The real dissolve call must reach its typed native boundary',
          )
          expect(createInput).toEqual({
            pageId: 'videos',
            members,
            displayName: 'Parallel write',
            sourceOpId: createInput.sourceOpId,
          })
          expectSourceOpId(createInput.sourceOpId, 'createGroup')
          expect(dissolveInput).toEqual({
            groupId: 'parallel-group',
            expectedVersion: 7,
            sourceOpId: dissolveInput.sourceOpId,
          })
          expectSourceOpId(dissolveInput.sourceOpId, 'dissolveGroup')
          expect(dissolveInput.sourceOpId).not.toBe(createInput.sourceOpId)
          expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
          expect(mediaGroupDissolve).toHaveBeenCalledTimes(1)

          const createResult = successfulCreate('parallel-result')
          createReply.resolve(createResult)
          const createReturned = requireFulfilled(
            await withinDeadline(createOutcome, 'create reply'),
            'create reply',
          )
          expect(createReturned).toBe(createResult)
          await flushPromiseJobs()
          expect(prepareSettled).toBe(false)

          const dissolveResult = successfulDissolve()
          dissolveReply.resolve(dissolveResult)
          const dissolveReturned = requireFulfilled(
            await withinDeadline(dissolveOutcome, 'dissolve reply'),
            'dissolve reply',
          )
          expect(dissolveReturned).toBe(dissolveResult)
          expectExitReady(
            requireFulfilled(await withinDeadline(prepareOutcome, 'both write acknowledgements'), 'both write acknowledgements'),
            'The barrier should become ready after both strict acknowledgements',
          )

          const timersBeforeCommit = vi.getTimerCount()
          const commitPromise = owner.commitExit('parallel-attempt')
          expect(owner.commitExit('parallel-attempt')).toBe(commitPromise)
          expectExitReady(
            await withinDeadline(commitPromise, 'parallel commit'),
            'The committed lease should succeed locally',
          )
          expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
          expect(mediaGroupDissolve).toHaveBeenCalledTimes(1)
          expect(vi.getTimerCount()).toBe(timersBeforeCommit)
        } finally {
          createReply.resolve(successfulCreate('cleanup-create'))
          dissolveReply.resolve(successfulDissolve())
          host.unmount()
          await nextTick()
          await drainOwnedPromises(ownedPromises)
          expect(vi.getTimerCount()).toBe(timerBaseline)
        }
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits for all captured writes on false, rejection, and synchronous throw, then reopens without sticky failure', async () => {
    vi.useFakeTimers()
    const timerBaseline = vi.getTimerCount()
    const ownedPromises: Promise<unknown>[] = []
    const removeReply = deferred<RemoveMemberResult>()
    const nativeFailure = new Error('Controlled native rejection')
    const synchronousFailure = new Error('Controlled synchronous native throw')
    const rejectedCreate: CreateResult = {
      ok: false,
      code: 'DATABASE_ERROR',
      message: 'Controlled false acknowledgement',
    }
    const recoveredCreate = successfulCreate('explicit-recovery')
    let createCallCount = 0
    const mediaGroupCreate = vi.fn((_input: CreateInput): Promise<CreateResult> => {
      createCallCount += 1
      return Promise.resolve(createCallCount === 1 ? rejectedCreate : recoveredCreate)
    })
    const mediaGroupDissolve = vi.fn((_input: DissolveInput): Promise<DissolveResult> => {
      return Promise.reject(nativeFailure)
    })
    const mediaGroupAddMember = vi.fn((_input: AddMemberInput): Promise<AddMemberResult> => {
      throw synchronousFailure
    })
    const mediaGroupRemoveMember = vi.fn((_input: RemoveMemberInput): Promise<RemoveMemberResult> =>
      removeReply.promise)
    const api: TestMediaGroupApi = {
      mediaGroupCreate,
      mediaGroupDissolve,
      mediaGroupAddMember,
      mediaGroupRemoveMember,
    }

    try {
      await withMountedHost(api, async host => {
        try {
          const owner = ownerOf(host.mg)
          const createOutcome = observe(
            host.mg.createGroup('videos', [{ resourceType: 'video', resourceId: 'false-video', role: 'main' }], 'False acknowledgement'),
            ownedPromises,
          )
          const dissolveOutcome = observe(
            host.mg.dissolveGroup('reject-group', 3),
            ownedPromises,
          )
          const addOutcome = observe(
            host.mg.addMember('throw-group', 'video', 'throw-video', 'gallery', 2),
            ownedPromises,
          )
          const stillHeldOutcome = observe(
            host.mg.removeMember('held-group', 'held-member', 4),
            ownedPromises,
          )
          const failedPrepare = observe(owner.prepareExit('failed-attempt'), ownedPromises)
          let prepareSettled = false
          void failedPrepare.then(() => { prepareSettled = true })

          const falseReturned = await withinDeadline(createOutcome, 'false native result')
          expect(falseReturned.status).toBe('fulfilled')
          if (falseReturned.status === 'fulfilled') expect(falseReturned.value).toBe(rejectedCreate)
          expectRejectedWith(
            await withinDeadline(dissolveOutcome, 'rejected native result'),
            nativeFailure,
            'dissolveGroup',
          )
          expectRejectedWith(
            await withinDeadline(addOutcome, 'synchronous native throw'),
            synchronousFailure,
            'addMember',
          )
          await flushPromiseJobs()
          expect(prepareSettled).toBe(false)

          const createInput = requireValue(mediaGroupCreate.mock.calls[0]?.[0], 'Create input should be recorded')
          const dissolveInput = requireValue(mediaGroupDissolve.mock.calls[0]?.[0], 'Dissolve input should be recorded')
          const addInput = requireValue(mediaGroupAddMember.mock.calls[0]?.[0], 'Add input should be recorded')
          const removeInput = requireValue(mediaGroupRemoveMember.mock.calls[0]?.[0], 'Remove input should be recorded')
          expectSourceOpId(createInput.sourceOpId, 'false create')
          expectSourceOpId(dissolveInput.sourceOpId, 'rejected dissolve')
          expectSourceOpId(addInput.sourceOpId, 'synchronous throw add')
          expectSourceOpId(removeInput.sourceOpId, 'held remove')

          const heldResult = successfulRemoveMember()
          removeReply.resolve(heldResult)
          expect(requireFulfilled(
            await withinDeadline(stillHeldOutcome, 'last held acknowledgement'),
            'last held acknowledgement',
          )).toBe(heldResult)
          expectExitFailure(
            requireFulfilled(await withinDeadline(failedPrepare, 'failed write barrier'), 'failed write barrier'),
            'GROUP_WRITE_FAILED',
            'Any non-strict acknowledgement should fail the barrier after all captured work settles',
          )
          expectExitFailure(
            await withinDeadline(owner.prepareExit('failed-attempt'), 'retired failure attempt'),
            'STALE_EXIT_ATTEMPT',
            'A failed attempt identifier must be retired',
          )

          const recoveryOutcome = observe(
            host.mg.createGroup('videos', [{ resourceType: 'video', resourceId: 'recovery-video', role: 'main' }], 'Explicit recovery'),
            ownedPromises,
          )
          expect(requireFulfilled(
            await withinDeadline(recoveryOutcome, 'explicit recovery write'),
            'explicit recovery write',
          )).toBe(recoveredCreate)
          const freshReady = await withinDeadline(owner.prepareExit('fresh-after-failure'), 'fresh barrier after failure')
          expectExitReady(freshReady, 'A fresh barrier should not inherit an old failure')
          expect(mediaGroupCreate).toHaveBeenCalledTimes(2)
          expect(mediaGroupDissolve).toHaveBeenCalledTimes(1)
          expect(mediaGroupAddMember).toHaveBeenCalledTimes(1)
          expect(mediaGroupRemoveMember).toHaveBeenCalledTimes(1)
        } finally {
          removeReply.resolve(successfulRemoveMember())
          host.unmount()
          await nextTick()
          await drainOwnedPromises(ownedPromises)
          expect(vi.getTimerCount()).toBe(timerBaseline)
        }
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('aborts only the barrier, leaves admitted IPC running, and lets a fresh lease await that work', async () => {
    vi.useFakeTimers()
    const timerBaseline = vi.getTimerCount()
    const ownedPromises: Promise<unknown>[] = []
    const createReply = deferred<CreateResult>()
    const dissolveResult = successfulDissolve()
    const mediaGroupCreate = vi.fn((_input: CreateInput): Promise<CreateResult> => createReply.promise)
    const mediaGroupDissolve = vi.fn((_input: DissolveInput): Promise<DissolveResult> =>
      Promise.resolve(dissolveResult))
    const api: TestMediaGroupApi = { mediaGroupCreate, mediaGroupDissolve }

    try {
      await withMountedHost(api, async host => {
        try {
          const owner = ownerOf(host.mg)
          const originalResult = successfulCreate('late-after-abort')
          const createOutcome = observe(
            host.mg.createGroup('videos', [{ resourceType: 'video', resourceId: 'abort-video', role: 'main' }], 'Abort control'),
            ownedPromises,
          )
          expect(mediaGroupCreate).toHaveBeenCalledTimes(1)

          const cancelledPrepare = observe(owner.prepareExit('aborted-attempt'), ownedPromises)
          expect(owner.abortExit('aborted-attempt')).toMatchObject({ ok: true })
          expectExitFailure(
            requireFulfilled(
              await withinDeadline(cancelledPrepare, 'aborted prepare'),
              'aborted prepare',
            ),
            'EXIT_PREPARE_CANCELLED',
            'Abort should promptly cancel only the prepare barrier',
          )
          expectExitFailure(
            await withinDeadline(owner.prepareExit('aborted-attempt'), 'retired aborted attempt'),
            'STALE_EXIT_ATTEMPT',
            'An aborted attempt identifier must be retired',
          )

          const reopenedOutcome = observe(
            host.mg.dissolveGroup('reopened-group', 2),
            ownedPromises,
          )
          expect(requireFulfilled(
            await withinDeadline(reopenedOutcome, 'write admission after abort'),
            'write admission after abort',
          )).toBe(dissolveResult)
          expect(mediaGroupDissolve).toHaveBeenCalledTimes(1)

          const freshPrepare = observe(owner.prepareExit('fresh-attempt'), ownedPromises)
          let freshSettled = false
          void freshPrepare.then(() => { freshSettled = true })
          await flushPromiseJobs()
          expect(freshSettled).toBe(false)
          expect(mediaGroupCreate).toHaveBeenCalledTimes(1)

          createReply.resolve(originalResult)
          expect(requireFulfilled(
            await withinDeadline(createOutcome, 'late original create'),
            'late original create',
          )).toBe(originalResult)
          expectExitReady(
            requireFulfilled(await withinDeadline(freshPrepare, 'fresh barrier'), 'fresh barrier'),
            'A fresh lease must wait for still-running pre-abort work',
          )
          expectExitFailure(
            await withinDeadline(owner.prepareExit('aborted-attempt'), 'late stale attempt'),
            'STALE_EXIT_ATTEMPT',
            'The late acknowledgement must not revive the aborted identifier',
          )
          expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
          expect(mediaGroupDissolve).toHaveBeenCalledTimes(1)
        } finally {
          createReply.resolve(successfulCreate('cleanup-late-create'))
          host.unmount()
          await nextTick()
          await drainOwnedPromises(ownedPromises)
          expect(vi.getTimerCount()).toBe(timerBaseline)
        }
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('tracks public candidate confirmation through its full success and failure continuations', async () => {
    vi.useFakeTimers()
    const timerBaseline = vi.getTimerCount()

    try {
      const successPlan = makeScanPlan('confirm-success-session')
      const successReply = deferred<ConfirmResult>()
      const successResponse = successfulConfirm('confirmed-group')
      const successConfirm = vi.fn((_input: ConfirmInput): Promise<ConfirmResult> => successReply.promise)
      const successApi: TestMediaGroupApi = {
        mediaGroupSelectScanRoot: vi.fn(() => Promise.resolve(successPlan.root)),
        mediaGroupStartScan: vi.fn((_input: StartScanInput) => Promise.resolve(successPlan.scan)),
        mediaGroupConfirmCandidates: successConfirm,
      }
      const successOwned: Promise<unknown>[] = []

      await withMountedHost(successApi, async host => {
        try {
          await establishScanSession(host, successPlan, successOwned)
          const confirmationOutcome = observe(
            host.mg.confirmCandidates(successPlan.confirmed, ['shared-tag']),
            successOwned,
          )
          const confirmationInput = requireValue(
            successConfirm.mock.calls[0]?.[0],
            'Public confirmation must reach the typed native boundary',
          )
          expect(confirmationInput).toEqual({
            scanSessionId: successPlan.scan.data.scanSessionId,
            confirmed: successPlan.confirmed,
            sourceOpId: confirmationInput.sourceOpId,
            commonTags: ['shared-tag'],
          })
          expectSourceOpId(confirmationInput.sourceOpId, 'confirmCandidates')
          expect(successConfirm).toHaveBeenCalledTimes(1)

          const owner = ownerOf(host.mg)
          const preparePromise = owner.prepareExit('confirm-success')
          const prepareAtSettlement = preparePromise.then(result => ({
            result,
            scanSessionId: host.mg.scanSessionId.value,
            candidateGroups: host.mg.candidateGroups.value.map(group => ({
              ...group,
              members: group.members.map(member => ({ ...member })),
            })),
          }))
          successOwned.push(prepareAtSettlement)
          let prepareSettled = false
          void prepareAtSettlement.then(() => { prepareSettled = true })
          await flushPromiseJobs()
          expect(prepareSettled).toBe(false)

          successReply.resolve(successResponse)
          const prepareSnapshot = await withinDeadline(prepareAtSettlement, 'confirmation prepare continuation')
          expectExitReady(prepareSnapshot.result, 'Confirmation must settle the complete owner record')
          expect(prepareSnapshot.scanSessionId).toBeNull()
          expect(prepareSnapshot.candidateGroups).toEqual([])
          expect(requireFulfilled(
            await withinDeadline(confirmationOutcome, 'successful confirmation'),
            'successful confirmation',
          )).toBe(successResponse)

          const timerCountBeforeCommit = vi.getTimerCount()
          const commitPromise = owner.commitExit('confirm-success')
          expectExitReady(await withinDeadline(commitPromise, 'confirmation commit'), 'Confirmation commit should be local')
          expect(successConfirm).toHaveBeenCalledTimes(1)
          expect(vi.getTimerCount()).toBe(timerCountBeforeCommit)
        } finally {
          successReply.resolve(successResponse)
          host.unmount()
          await nextTick()
          await drainOwnedPromises(successOwned)
          expect(vi.getTimerCount()).toBe(timerBaseline)
        }
      })

      const failurePlan = makeScanPlan('confirm-failure-session')
      const failureReply = deferred<ConfirmResult>()
      const failureError = new Error('Controlled confirmation rejection')
      const failureConfirm = vi.fn((_input: ConfirmInput): Promise<ConfirmResult> => failureReply.promise)
      const failureApi: TestMediaGroupApi = {
        mediaGroupSelectScanRoot: vi.fn(() => Promise.resolve(failurePlan.root)),
        mediaGroupStartScan: vi.fn((_input: StartScanInput) => Promise.resolve(failurePlan.scan)),
        mediaGroupConfirmCandidates: failureConfirm,
      }
      const failureOwned: Promise<unknown>[] = []

      await withMountedHost(failureApi, async host => {
        try {
          await establishScanSession(host, failurePlan, failureOwned)
          const stateBeforeConfirmation = scanStateSnapshot(host.mg)
          const confirmationOutcome = observe(
            host.mg.confirmCandidates(failurePlan.confirmed, ['failure-tag']),
            failureOwned,
          )
          const confirmationInput = requireValue(
            failureConfirm.mock.calls[0]?.[0],
            'Failure confirmation must reach the typed native boundary',
          )
          expectSourceOpId(confirmationInput.sourceOpId, 'rejected confirmCandidates')
          expect(failureConfirm).toHaveBeenCalledTimes(1)

          const owner = ownerOf(host.mg)
          const prepareOutcome = observe(owner.prepareExit('confirm-failure'), failureOwned)
          failureReply.reject(failureError)
          expectRejectedWith(
            await withinDeadline(confirmationOutcome, 'rejected confirmation'),
            failureError,
            'confirmCandidates',
          )
          expectExitFailure(
            requireFulfilled(await withinDeadline(prepareOutcome, 'failed confirmation barrier'), 'failed confirmation barrier'),
            'GROUP_WRITE_FAILED',
            'A rejected confirmation must fail the write barrier',
          )
          expect(scanStateSnapshot(host.mg)).toEqual(stateBeforeConfirmation)
          expect(failureConfirm).toHaveBeenCalledTimes(1)
        } finally {
          failureReply.reject(failureError)
          host.unmount()
          await nextTick()
          await drainOwnedPromises(failureOwned)
          expect(vi.getTimerCount()).toBe(timerBaseline)
        }
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('ends every pending owner at actual unmount and preserves late true, false, and rejected native outcomes', async () => {
    vi.useFakeTimers()
    const timerBaseline = vi.getTimerCount()
    const createSuccess = successfulCreate('late-create-success')
    const createFailure: CreateResult = {
      ok: false,
      code: 'DATABASE_ERROR',
      message: 'Late create false response',
    }
    const createError = new Error('Late create rejection')
    const createScenarios: LateScenario<CreateResult>[] = [
      { label: 'create true', kind: 'resolve', value: createSuccess },
      { label: 'create false', kind: 'resolve', value: createFailure },
      { label: 'create reject', kind: 'reject', reason: createError },
    ]

    async function exerciseCreateUnmount(scenario: LateScenario<CreateResult>): Promise<void> {
      const reply = deferred<CreateResult>()
      const ownedPromises: Promise<unknown>[] = []
      const disposer = vi.fn(() => undefined)
      const onMediaGroupsChanged = vi.fn((_listener: ChangedListener) => disposer)
      const mediaGroupCreate = vi.fn((_input: CreateInput): Promise<CreateResult> => reply.promise)
      const api: TestMediaGroupApi = { mediaGroupCreate, onMediaGroupsChanged }

      await withMountedHost(api, async host => {
        try {
          host.mg.subscribe()
          expect(onMediaGroupsChanged).toHaveBeenCalledTimes(1)
          const owner = ownerOf(host.mg)
          const originalOutcome = observe(
            host.mg.createGroup('videos', [{ resourceType: 'video', resourceId: scenario.label, role: 'main' }], scenario.label),
            ownedPromises,
          )
          expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
          const prepareOutcome = observe(owner.prepareExit('unmount-' + scenario.label), ownedPromises)

          host.unmount()
          await nextTick()
          const stateAtUnmount = scanStateSnapshot(host.mg)
          expect(disposer).toHaveBeenCalledTimes(1)
          expect(vi.getTimerCount()).toBe(timerBaseline)
          expectExitFailure(
            requireFulfilled(
              await withinDeadline(prepareOutcome, scenario.label + ' disposed prepare'),
              scenario.label + ' disposed prepare',
            ),
            'EXIT_OWNER_DISPOSED',
            scenario.label + ' prepare must end promptly on actual unmount',
          )
          expectExitFailure(
            await withinDeadline(owner.prepareExit('unmount-' + scenario.label), scenario.label + ' prepare after unmount'),
            'EXIT_OWNER_DISPOSED',
            scenario.label + ' prepare after unmount',
          )
          expectExitFailure(owner.abortExit('unmount-' + scenario.label), 'EXIT_OWNER_DISPOSED', scenario.label + ' abort after unmount')
          expectExitFailure(
            await withinDeadline(owner.commitExit('unmount-' + scenario.label), scenario.label + ' commit after unmount'),
            'EXIT_OWNER_DISPOSED',
            scenario.label + ' commit after unmount',
          )

          await expectClosedWrite(
            scenario.label + ' closed create',
            host.mg.createGroup('videos', [{ resourceType: 'video', resourceId: 'closed-after-unmount', role: 'main' }], 'Closed'),
            ownedPromises,
          )
          expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
          resolveScenario(reply, scenario)
          expectScenarioOutcome(
            await withinDeadline(originalOutcome, scenario.label + ' late original result'),
            scenario,
            scenario.label + ' late original result',
          )
          expect(scanStateSnapshot(host.mg)).toEqual(stateAtUnmount)
          expect(vi.getTimerCount()).toBe(timerBaseline)
          expectExitFailure(
            await withinDeadline(owner.prepareExit('new-after-' + scenario.label), scenario.label + ' no revival'),
            'EXIT_OWNER_DISPOSED',
            scenario.label + ' must not revive ready after late completion',
          )
          expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
          expect(disposer).toHaveBeenCalledTimes(1)
        } finally {
          resolveScenario(reply, scenario)
          host.unmount()
          await nextTick()
          await drainOwnedPromises(ownedPromises)
          expect(vi.getTimerCount()).toBe(timerBaseline)
        }
      })
    }

    const confirmSuccess = successfulConfirm('late-confirm-success')
    const confirmFailure: ConfirmResult = {
      ok: false,
      code: 'DATABASE_ERROR',
      message: 'Late confirmation false response',
    }
    const confirmError = new Error('Late confirmation rejection')
    const confirmScenarios: LateScenario<ConfirmResult>[] = [
      { label: 'confirm true', kind: 'resolve', value: confirmSuccess },
      { label: 'confirm false', kind: 'resolve', value: confirmFailure },
      { label: 'confirm reject', kind: 'reject', reason: confirmError },
    ]

    async function exerciseConfirmUnmount(scenario: LateScenario<ConfirmResult>): Promise<void> {
      const plan = makeScanPlan('unmount-' + scenario.label)
      const reply = deferred<ConfirmResult>()
      const ownedPromises: Promise<unknown>[] = []
      const disposer = vi.fn(() => undefined)
      const onMediaGroupsChanged = vi.fn((_listener: ChangedListener) => disposer)
      const mediaGroupConfirmCandidates = vi.fn((_input: ConfirmInput): Promise<ConfirmResult> => reply.promise)
      const api: TestMediaGroupApi = {
        mediaGroupSelectScanRoot: vi.fn(() => Promise.resolve(plan.root)),
        mediaGroupStartScan: vi.fn((_input: StartScanInput) => Promise.resolve(plan.scan)),
        mediaGroupConfirmCandidates,
        onMediaGroupsChanged,
      }

      await withMountedHost(api, async host => {
        try {
          await establishScanSession(host, plan, ownedPromises)
          host.mg.subscribe()
          expect(onMediaGroupsChanged).toHaveBeenCalledTimes(1)
          const stateBeforeConfirmation = scanStateSnapshot(host.mg)
          const owner = ownerOf(host.mg)
          const originalOutcome = observe(
            host.mg.confirmCandidates(plan.confirmed, ['unmount-tag']),
            ownedPromises,
          )
          const confirmInput = requireValue(
            mediaGroupConfirmCandidates.mock.calls[0]?.[0],
            'Confirmation must enter the typed native boundary before unmount',
          )
          expectSourceOpId(confirmInput.sourceOpId, scenario.label)
          expect(mediaGroupConfirmCandidates).toHaveBeenCalledTimes(1)
          const prepareOutcome = observe(owner.prepareExit('unmount-' + scenario.label), ownedPromises)

          host.unmount()
          await nextTick()
          const stateAtUnmount = scanStateSnapshot(host.mg)
          expect(stateAtUnmount).toEqual(stateBeforeConfirmation)
          expect(disposer).toHaveBeenCalledTimes(1)
          expect(vi.getTimerCount()).toBe(timerBaseline)
          expectExitFailure(
            requireFulfilled(
              await withinDeadline(prepareOutcome, scenario.label + ' disposed confirmation prepare'),
              scenario.label + ' disposed confirmation prepare',
            ),
            'EXIT_OWNER_DISPOSED',
            scenario.label + ' confirmation prepare must end on actual unmount',
          )
          expectExitFailure(
            await withinDeadline(owner.prepareExit('unmount-' + scenario.label), scenario.label + ' disposed confirmation retry'),
            'EXIT_OWNER_DISPOSED',
            scenario.label + ' confirmation prepare after unmount',
          )
          expectExitFailure(owner.abortExit('unmount-' + scenario.label), 'EXIT_OWNER_DISPOSED', scenario.label + ' confirmation abort after unmount')
          expectExitFailure(
            await withinDeadline(owner.commitExit('unmount-' + scenario.label), scenario.label + ' confirmation commit after unmount'),
            'EXIT_OWNER_DISPOSED',
            scenario.label + ' confirmation commit after unmount',
          )

          await expectClosedWrite(
            scenario.label + ' closed confirm',
            host.mg.confirmCandidates(plan.confirmed, ['closed-after-unmount']),
            ownedPromises,
          )
          expect(mediaGroupConfirmCandidates).toHaveBeenCalledTimes(1)

          resolveScenario(reply, scenario)
          expectScenarioOutcome(
            await withinDeadline(originalOutcome, scenario.label + ' late confirmation result'),
            scenario,
            scenario.label + ' late confirmation result',
          )
          expect(scanStateSnapshot(host.mg)).toEqual(stateAtUnmount)
          expect(vi.getTimerCount()).toBe(timerBaseline)
          expectExitFailure(
            await withinDeadline(owner.prepareExit('new-after-' + scenario.label), scenario.label + ' confirmation no revival'),
            'EXIT_OWNER_DISPOSED',
            scenario.label + ' confirmation must not revive readiness after late completion',
          )
          expect(mediaGroupConfirmCandidates).toHaveBeenCalledTimes(1)
          expect(disposer).toHaveBeenCalledTimes(1)
        } finally {
          resolveScenario(reply, scenario)
          host.unmount()
          await nextTick()
          await drainOwnedPromises(ownedPromises)
          expect(vi.getTimerCount()).toBe(timerBaseline)
        }
      })
    }

    try {
      for (const scenario of createScenarios) await exerciseCreateUnmount(scenario)
      for (const scenario of confirmScenarios) await exerciseConfirmUnmount(scenario)
    } finally {
      vi.useRealTimers()
    }
  })
})


