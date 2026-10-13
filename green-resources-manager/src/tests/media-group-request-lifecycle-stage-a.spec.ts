import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { useMediaGroups } from '../composables/useMediaGroups'
import type { MediaGroupData, MediaGroupsChangedPayload } from '../types/MediaGroup'

type ElectronApi = NonNullable<Window['electronAPI']>
type MediaGroupListInput = Parameters<ElectronApi['mediaGroupList']>[0]
type MediaGroupListResult = Awaited<ReturnType<ElectronApi['mediaGroupList']>>
type MediaGroupGetResult = Awaited<ReturnType<ElectronApi['mediaGroupGet']>>
type UngroupedListInput = Parameters<ElectronApi['mediaGroupListUngrouped']>[0]
type UngroupedListResult = Awaited<ReturnType<ElectronApi['mediaGroupListUngrouped']>>
type UngroupedItems = Extract<UngroupedListResult, { ok: true }>['data']
type UngroupedItem = UngroupedItems[number]
type MediaGroupCreateInput = Parameters<ElectronApi['mediaGroupCreate']>[0]
type MediaGroupCreateResult = Awaited<ReturnType<ElectronApi['mediaGroupCreate']>>
type MediaGroupsChangedListener = Parameters<ElectronApi['onMediaGroupsChanged']>[0]
type TestMediaGroupApi = Partial<Pick<
  ElectronApi,
  | 'mediaGroupList'
  | 'mediaGroupListUngrouped'
  | 'mediaGroupGet'
  | 'mediaGroupCreate'
  | 'onMediaGroupsChanged'
>>
type MediaGroupsState = ReturnType<typeof useMediaGroups>

const FIXTURE_TIME = '2026-10-07T00:00:00.000Z'

function makeGroup(id: string, pageId: string, resourceId = `${id}-video`): MediaGroupData {
  return {
    id,
    pageId,
    canonicalGroupKey: `canonical:${id}`,
    displayName: `Group ${id}`,
    version: 1,
    hasMain: true,
    members: [{
      id: `${id}-main-member`,
      groupId: id,
      resourceType: 'video',
      resourceId,
      role: 'main',
      sortOrder: 0,
      addedAt: FIXTURE_TIME,
      updatedAt: FIXTURE_TIME,
    }],
    createdAt: FIXTURE_TIME,
    updatedAt: FIXTURE_TIME,
  }
}

function makeUngrouped(resourceId: string, resourceType = 'video'): UngroupedItem {
  return { resourceType, resourceId }
}

function groupsOk(data: MediaGroupData[]): MediaGroupListResult {
  return { ok: true, data }
}

function groupOk(data: MediaGroupData | null): MediaGroupGetResult {
  return { ok: true, data }
}

function ungroupedOk(data: UngroupedItems): UngroupedListResult {
  return { ok: true, data }
}

function createOk(groupId: string): MediaGroupCreateResult {
  return { ok: true, data: { groupId } }
}

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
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

function copyGroup(group: MediaGroupData | null): MediaGroupData | null {
  if (!group) return null
  return {
    ...group,
    members: group.members.map(member => ({ ...member })),
  }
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

async function runUnmountedGroupListScenario(mode: 'success' | 'reject'): Promise<void> {
  const reply = deferred<MediaGroupListResult>()
  const mediaGroupList = vi.fn((_input: MediaGroupListInput) => reply.promise)

  await withMountedHost({ mediaGroupList }, async host => {
    const pending = host.mg.fetchGroups('videos', 2, 8)
    try {
      expect(mediaGroupList).toHaveBeenCalledTimes(1)
      expect(mediaGroupList).toHaveBeenCalledWith({ pageId: 'videos', limit: 2, offset: 8 })
      host.unmount()
      await nextTick()
      const afterUnmount = publicStateSnapshot(host.mg)

      if (mode === 'success') reply.resolve(groupsOk([makeGroup('late-list', 'videos')]))
      else reply.reject(new Error('late group list rejection'))
      await pending

      expect(publicStateSnapshot(host.mg)).toEqual(afterUnmount)
    } finally {
      reply.resolve(groupsOk([]))
      await Promise.allSettled([pending])
    }
  })
}

async function runUnmountedGroupDetailScenario(mode: 'success' | 'reject'): Promise<void> {
  const reply = deferred<MediaGroupGetResult>()
  const mediaGroupGet = vi.fn((_input: Parameters<ElectronApi['mediaGroupGet']>[0]) => reply.promise)

  await withMountedHost({ mediaGroupGet }, async host => {
    const pending = host.mg.fetchGroup('late-detail')
    try {
      expect(mediaGroupGet).toHaveBeenCalledTimes(1)
      expect(mediaGroupGet).toHaveBeenCalledWith({ groupId: 'late-detail' })
      host.unmount()
      await nextTick()
      const afterUnmount = publicStateSnapshot(host.mg)

      if (mode === 'success') reply.resolve(groupOk(makeGroup('late-detail', 'videos')))
      else reply.reject(new Error('late group detail rejection'))
      const result = await pending

      expect(result).toBeNull()
      expect(publicStateSnapshot(host.mg)).toEqual(afterUnmount)
    } finally {
      reply.resolve(groupOk(null))
      await Promise.allSettled([pending])
    }
  })
}

async function runUnmountedUngroupedRefreshScenario(mode: 'success' | 'reject'): Promise<void> {
  const reply = deferred<UngroupedListResult>()
  const mediaGroupListUngrouped = vi.fn((_input: UngroupedListInput) => reply.promise)

  await withMountedHost({ mediaGroupListUngrouped }, async host => {
    const pending = host.mg.refreshUngrouped('videos')
    try {
      expect(mediaGroupListUngrouped).toHaveBeenCalledTimes(1)
      expect(mediaGroupListUngrouped).toHaveBeenCalledWith({ pageId: 'videos', limit: 100, offset: 0 })
      host.unmount()
      await nextTick()
      const afterUnmount = publicStateSnapshot(host.mg)

      if (mode === 'success') reply.resolve(ungroupedOk([makeUngrouped('late-refresh')]))
      else reply.reject(new Error('late ungrouped refresh rejection'))
      await pending

      expect(publicStateSnapshot(host.mg)).toEqual(afterUnmount)
    } finally {
      reply.resolve(ungroupedOk([]))
      await Promise.allSettled([pending])
    }
  })
}

async function runUnmountedUngroupedAppendScenario(mode: 'success' | 'reject'): Promise<void> {
  const firstPage = Array.from({ length: 100 }, (_, index) => makeUngrouped(`video-${index}`))
  const appendReply = deferred<UngroupedListResult>()
  const calls: UngroupedListInput[] = []
  const mediaGroupListUngrouped = vi.fn((input: UngroupedListInput): Promise<UngroupedListResult> => {
    calls.push(input)
    if (calls.length === 1) return Promise.resolve(ungroupedOk(firstPage))
    return appendReply.promise
  })

  await withMountedHost({ mediaGroupListUngrouped }, async host => {
    const pendingRefresh = host.mg.refreshUngrouped('videos')
    const pendingOperations: Promise<unknown>[] = [pendingRefresh]
    let pendingAppend: Promise<void> | null = null
    try {
      await pendingRefresh
      expect(host.mg.ungrouped.value).toHaveLength(100)
      expect(host.mg.ungroupedOffset.value).toBe(100)
      expect(host.mg.ungroupedHasMore.value).toBe(true)
      expect(host.mg.activeUngroupedPageId.value).toBe('videos')

      pendingAppend = host.mg.loadMoreUngrouped('videos')
      pendingOperations.push(pendingAppend)
      expect(mediaGroupListUngrouped).toHaveBeenCalledTimes(2)
      expect(mediaGroupListUngrouped).toHaveBeenNthCalledWith(1, { pageId: 'videos', limit: 100, offset: 0 })
      expect(mediaGroupListUngrouped).toHaveBeenNthCalledWith(2, { pageId: 'videos', limit: 100, offset: 100 })

      host.unmount()
      await nextTick()
      const afterUnmount = publicStateSnapshot(host.mg)
      expect(afterUnmount.ungrouped).toHaveLength(100)
      expect(afterUnmount.ungroupedLoading).toBe(true)

      if (mode === 'success') appendReply.resolve(ungroupedOk([makeUngrouped('late-append')]))
      else appendReply.reject(new Error('late ungrouped append rejection'))
      await pendingAppend

      expect(publicStateSnapshot(host.mg)).toEqual(afterUnmount)
    } finally {
      appendReply.resolve(ungroupedOk([]))
      await Promise.allSettled(pendingOperations)
    }
  })
}

async function runUnmountedCreateScenario(
  mode: 'success' | 'reject',
  baselineTimerCount: number,
): Promise<void> {
  const reply = deferred<MediaGroupCreateResult>()
  const createInputMembers: MediaGroupCreateInput['members'] = [
    { resourceType: 'video', resourceId: 'create-video', role: 'main' },
  ]
  const mediaGroupCreate = vi.fn((input: MediaGroupCreateInput) => reply.promise)
  const changed = vi.fn((_payload: MediaGroupsChangedPayload) => undefined)
  const registered: { callback: MediaGroupsChangedListener | null } = { callback: null }
  const disposer = vi.fn(() => undefined)
  const onMediaGroupsChanged = vi.fn((callback: MediaGroupsChangedListener) => {
    registered.callback = callback
    return disposer
  })

  await withMountedHost({ mediaGroupCreate, onMediaGroupsChanged }, async host => {
    let pending: ReturnType<typeof host.mg.createGroup> | null = null
    let observed: Promise<
      | { status: 'fulfilled'; value: Awaited<ReturnType<typeof host.mg.createGroup>> }
      | { status: 'rejected'; reason: unknown }
    > | null = null
    const operations: Promise<unknown>[] = []
    try {
      host.mg.subscribe(changed)
      pending = host.mg.createGroup('videos', createInputMembers, 'Lifecycle control')
      observed = pending.then(
        value => ({ status: 'fulfilled' as const, value }),
        reason => ({ status: 'rejected' as const, reason }),
      )
      operations.push(pending, observed)

      const request = requireValue(mediaGroupCreate.mock.calls[0]?.[0], 'createGroup did not reach the mocked IPC boundary')
      expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
      expect(request).toMatchObject({
        pageId: 'videos',
        members: createInputMembers,
        displayName: 'Lifecycle control',
      })
      expect(request.sourceOpId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
      expect(onMediaGroupsChanged).toHaveBeenCalledTimes(1)

      host.unmount()
      await nextTick()
      expect(disposer).toHaveBeenCalledTimes(1)

      if (mode === 'success') reply.resolve(createOk('late-created'))
      else reply.reject(new Error('late create rejection'))
      const result = await observed
      if (mode === 'success') {
        if (result.status !== 'fulfilled') throw new Error('Expected the late create request to resolve')
        expect(result.value).toEqual(createOk('late-created'))
      } else {
        if (result.status !== 'rejected') throw new Error('Expected the late create request to reject')
        expect(String(result.reason)).toContain('late create rejection')
      }

      const listener = requireValue(registered.callback, 'onMediaGroupsChanged did not register its listener')
      listener(changedPayload(request.sourceOpId, 1))
      expect(changed).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(baselineTimerCount)
    } finally {
      reply.resolve(createOk('cleanup-created'))
      await Promise.allSettled(operations)
    }
  })
}

describe('useMediaGroups public request lifecycle — Stage A', () => {
  it('keeps the newest groups page when an older page resolves last', async () => {
    const older = deferred<MediaGroupListResult>()
    const newer = deferred<MediaGroupListResult>()
    const calls: MediaGroupListInput[] = []
    const mediaGroupList = vi.fn((input: MediaGroupListInput) => {
      calls.push(input)
      return input.pageId === 'page-A' ? older.promise : newer.promise
    })

    await withMountedHost({ mediaGroupList }, async ({ mg }) => {
      const olderRequest = mg.fetchGroups('page-A', 2, 0)
      const newerRequest = mg.fetchGroups('page-B', 2, 6)
      const operations = [olderRequest, newerRequest]
      try {
        expect(mediaGroupList).toHaveBeenCalledTimes(2)
        expect(calls).toEqual([
          { pageId: 'page-A', limit: 2, offset: 0 },
          { pageId: 'page-B', limit: 2, offset: 6 },
        ])

        const latestGroup = makeGroup('page-B-latest', 'page-B')
        newer.resolve(groupsOk([latestGroup]))
        await newerRequest
        expect(mg.groups.value).toEqual([latestGroup])
        expect(mg.hasMore.value).toBe(false)
        expect(mg.groupOffset.value).toBe(6)
        expect(mg.loading.value).toBe(false)
        expect(mg.loadError.value).toBe('')

        older.resolve(groupsOk([
          makeGroup('page-A-old-1', 'page-A'),
          makeGroup('page-A-old-2', 'page-A'),
        ]))
        await olderRequest

        expect(mg.groups.value).toEqual([latestGroup])
        expect(mg.hasMore.value).toBe(false)
        expect(mg.groupOffset.value).toBe(6)
        expect(mg.loading.value).toBe(false)
        expect(mg.loadError.value).toBe('')
      } finally {
        older.resolve(groupsOk([]))
        newer.resolve(groupsOk([]))
        await Promise.allSettled(operations)
      }
    })
  })

  it('keeps a pending latest page loading and error-free after stale rejection or ok:false', async () => {
    for (const failureMode of ['reject', 'ok-false'] as const) {
      const older = deferred<MediaGroupListResult>()
      const newer = deferred<MediaGroupListResult>()
      const calls: MediaGroupListInput[] = []
      const mediaGroupList = vi.fn((input: MediaGroupListInput) => {
        calls.push(input)
        return input.pageId === 'page-A' ? older.promise : newer.promise
      })

      await withMountedHost({ mediaGroupList }, async ({ mg }) => {
        const olderRequest = mg.fetchGroups('page-A', 3, 0)
        const newerRequest = mg.fetchGroups('page-B', 3, 9)
        const operations = [olderRequest, newerRequest]
        try {
          expect(calls).toEqual([
            { pageId: 'page-A', limit: 3, offset: 0 },
            { pageId: 'page-B', limit: 3, offset: 9 },
          ])
          expect(mg.loading.value).toBe(true)
          expect(mg.loadError.value).toBe('')

          if (failureMode === 'reject') older.reject(new Error('stale A rejection'))
          else older.resolve({ ok: false, code: 'STALE_A', message: 'stale A result' })
          await olderRequest

          expect(mg.loading.value).toBe(true)
          expect(mg.loadError.value).toBe('')
          expect(mg.groups.value).toEqual([])

          const latestGroup = makeGroup('latest-after-stale-failure', 'page-B')
          newer.resolve(groupsOk([latestGroup]))
          await newerRequest
          expect(mg.groups.value).toEqual([latestGroup])
          expect(mg.hasMore.value).toBe(false)
          expect(mg.groupOffset.value).toBe(9)
          expect(mg.loading.value).toBe(false)
          expect(mg.loadError.value).toBe('')
        } finally {
          older.resolve(groupsOk([]))
          newer.resolve(groupsOk([]))
          await Promise.allSettled(operations)
        }
      })
    }
  })

  it('returns only the latest requested detail when detail replies arrive in reverse order', async () => {
    const older = deferred<MediaGroupGetResult>()
    const newer = deferred<MediaGroupGetResult>()
    const calls: Parameters<ElectronApi['mediaGroupGet']>[0][] = []
    const mediaGroupGet = vi.fn((input: Parameters<ElectronApi['mediaGroupGet']>[0]) => {
      calls.push(input)
      return input.groupId === 'group-A' ? older.promise : newer.promise
    })

    await withMountedHost({ mediaGroupGet }, async ({ mg }) => {
      const olderRequest = mg.fetchGroup('group-A')
      const newerRequest = mg.fetchGroup('group-B')
      const operations = [olderRequest, newerRequest]
      try {
        expect(calls).toEqual([{ groupId: 'group-A' }, { groupId: 'group-B' }])

        const latestGroup = makeGroup('group-B', 'videos')
        newer.resolve(groupOk(latestGroup))
        await expect(newerRequest).resolves.toEqual(latestGroup)
        expect(mg.currentGroup.value).toEqual(latestGroup)

        older.resolve(groupOk(makeGroup('group-A', 'videos')))
        await expect(olderRequest).resolves.toBeNull()
        expect(mg.currentGroup.value).toEqual(latestGroup)
      } finally {
        older.resolve(groupOk(null))
        newer.resolve(groupOk(null))
        await Promise.allSettled(operations)
      }
    })
  })

  it('does not publish late list or detail success and failure after a real Vue unmount', async () => {
    await runUnmountedGroupListScenario('success')
    await runUnmountedGroupListScenario('reject')
    await runUnmountedGroupDetailScenario('success')
    await runUnmountedGroupDetailScenario('reject')
  })

  it('does not publish late ungrouped refresh or append success and failure after unmount', async () => {
    await runUnmountedUngroupedRefreshScenario('success')
    await runUnmountedUngroupedRefreshScenario('reject')
    await runUnmountedUngroupedAppendScenario('success')
    await runUnmountedUngroupedAppendScenario('reject')
  })

  it('cleans pending create ownership on unmount before either late outcome', async () => {
    vi.useFakeTimers()
    const baselineTimerCount = vi.getTimerCount()
    try {
      await runUnmountedCreateScenario('success', baselineTimerCount)
      await runUnmountedCreateScenario('reject', baselineTimerCount)
    } finally {
      try {
        vi.runOnlyPendingTimers()
      } finally {
        vi.useRealTimers()
      }
    }
  })

  it('preserves normal video, pagination, recovery, echo suppression, and unmount disposal', async () => {
    vi.useFakeTimers()
    const baselineTimerCount = vi.getTimerCount()
    const listedGroups = [makeGroup('group-video-1', 'videos'), makeGroup('group-video-2', 'videos')]
    const detailGroup = makeGroup('group-detail-control', 'videos')
    const firstPage = Array.from({ length: 100 }, (_, index) => makeUngrouped(`video-${index}`))
    const calls: UngroupedListInput[] = []
    const createReply = deferred<MediaGroupCreateResult>()
    const changed = vi.fn((_payload: MediaGroupsChangedPayload) => undefined)
    const registered: { callback: MediaGroupsChangedListener | null } = { callback: null }
    const disposer = vi.fn(() => undefined)
    const mediaGroupList = vi.fn((_input: MediaGroupListInput) => Promise.resolve(groupsOk(listedGroups)))
    const mediaGroupGet = vi.fn((_input: Parameters<ElectronApi['mediaGroupGet']>[0]) => Promise.resolve(groupOk(detailGroup)))
    const mediaGroupListUngrouped = vi.fn((input: UngroupedListInput): Promise<UngroupedListResult> => {
      calls.push(input)
      if (calls.length === 1) return Promise.resolve({ ok: false, code: 'TEMPORARY', message: 'temporary failure' })
      if (calls.length === 2) return Promise.resolve(ungroupedOk(firstPage))
      return Promise.resolve(ungroupedOk([
        makeUngrouped('video-99'),
        makeUngrouped('video-100'),
      ]))
    })
    const mediaGroupCreate = vi.fn((_input: MediaGroupCreateInput) => createReply.promise)
    const onMediaGroupsChanged = vi.fn((callback: MediaGroupsChangedListener) => {
      registered.callback = callback
      return disposer
    })

    try {
      await withMountedHost({
        mediaGroupList,
        mediaGroupGet,
        mediaGroupListUngrouped,
        mediaGroupCreate,
        onMediaGroupsChanged,
      }, async host => {
        const { mg } = host
        const createOperations: Promise<unknown>[] = []
        try {
          await mg.fetchGroups('videos', 2, 7)
          expect(mediaGroupList).toHaveBeenCalledTimes(1)
          expect(mediaGroupList).toHaveBeenCalledWith({ pageId: 'videos', limit: 2, offset: 7 })
          expect(mg.groups.value).toEqual(listedGroups)
          expect(mg.hasMore.value).toBe(true)
          expect(mg.groupOffset.value).toBe(7)
          expect(mg.loading.value).toBe(false)

          await expect(mg.fetchGroup('group-detail-control')).resolves.toEqual(detailGroup)
          expect(mediaGroupGet).toHaveBeenCalledTimes(1)
          expect(mediaGroupGet).toHaveBeenCalledWith({ groupId: 'group-detail-control' })
          expect(mg.currentGroup.value).toEqual(detailGroup)
          expect(detailGroup.members[0]?.resourceType).toBe('video')
          expect(detailGroup.members[0]?.role).toBe('main')

          await mg.refreshUngrouped('videos')
          expect(mg.loadError.value).toBe('temporary failure')
          expect(mg.ungroupedLoading.value).toBe(false)

          await mg.refreshUngrouped('videos')
          expect(mg.ungrouped.value).toEqual(firstPage)
          expect(mg.ungroupedOffset.value).toBe(100)
          expect(mg.ungroupedHasMore.value).toBe(true)
          expect(mg.loadError.value).toBe('')

          await mg.loadMoreUngrouped('videos')
          expect(mg.ungrouped.value).toHaveLength(101)
          expect(mg.ungrouped.value[99]).toEqual(makeUngrouped('video-99'))
          expect(mg.ungrouped.value[100]).toEqual(makeUngrouped('video-100'))
          expect(mg.ungroupedOffset.value).toBe(102)
          expect(mg.ungroupedHasMore.value).toBe(false)
          expect(mg.ungroupedLoading.value).toBe(false)
          expect(calls).toEqual([
            { pageId: 'videos', limit: 100, offset: 0 },
            { pageId: 'videos', limit: 100, offset: 0 },
            { pageId: 'videos', limit: 100, offset: 100 },
          ])

          mg.subscribe(changed)
          expect(onMediaGroupsChanged).toHaveBeenCalledTimes(1)
          const listener = requireValue(registered.callback, 'onMediaGroupsChanged did not register its listener')
          const create = mg.createGroup('videos', [
            { resourceType: 'video', resourceId: 'video-created', role: 'main' },
          ], 'Echo control')
          const createOutcome = create.then(
            value => ({ status: 'fulfilled' as const, value }),
            reason => ({ status: 'rejected' as const, reason }),
          )
          createOperations.push(create, createOutcome)
          const request = requireValue(mediaGroupCreate.mock.calls[0]?.[0], 'createGroup did not reach the mocked IPC boundary')
          expect(mediaGroupCreate).toHaveBeenCalledTimes(1)
          expect(request).toMatchObject({
            pageId: 'videos',
            members: [{ resourceType: 'video', resourceId: 'video-created', role: 'main' }],
            displayName: 'Echo control',
          })
          expect(request.sourceOpId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)

          listener(changedPayload(request.sourceOpId, 1))
          expect(changed).not.toHaveBeenCalled()
          const unrelatedSource = '00000000-0000-4000-8000-000000000111'
          listener(changedPayload(unrelatedSource, 2))
          expect(changed).toHaveBeenCalledTimes(1)
          expect(changed).toHaveBeenCalledWith(changedPayload(unrelatedSource, 2))

          createReply.resolve(createOk('group-created'))
          await expect(createOutcome).resolves.toEqual({ status: 'fulfilled', value: createOk('group-created') })
          listener(changedPayload(request.sourceOpId, 3))
          expect(changed).toHaveBeenCalledTimes(1)
          expect(vi.getTimerCount()).toBeGreaterThan(baselineTimerCount)

          host.unmount()
          await nextTick()
          expect(disposer).toHaveBeenCalledTimes(1)
          expect(vi.getTimerCount()).toBe(baselineTimerCount)
        } finally {
          createReply.resolve(createOk('cleanup-created'))
          await Promise.allSettled(createOperations)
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
