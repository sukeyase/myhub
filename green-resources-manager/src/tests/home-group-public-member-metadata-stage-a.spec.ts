import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import type { Ref } from 'vue'
import { Game } from '../configs/resources/game'
import { useHomeContextGroup } from '../composables/useHomeContextGroup'
import type {
  HomeContextGroupSource,
  HomeGroupMemberEntry,
  HomeGroupMemberSelection,
} from '../composables/useHomeContextGroup'
import type {
  MediaGroupData,
  MediaGroupMemberData,
  MediaGroupReadMember,
  MediaGroupReadMemberCode,
  MediaGroupReadMembersInput,
  MediaGroupReadMembersResult,
} from '../types/MediaGroup'
import type { ResourceReference } from '../types/resourceReference'
import { createResourceReference } from '../utils/resourceReference'

type ElectronApi = NonNullable<Window['electronAPI']>
type ContextMetadataApi = Pick<
  ElectronApi,
  'mediaGroupGetByResource' | 'mediaGroupReadMembers' | 'sqliteGetPageData'
>
type ResourceRow = Record<string, unknown>
type FixtureMember = Pick<MediaGroupMemberData, 'id' | 'resourceType' | 'resourceId' | 'role'>

interface GroupFixtureInput {
  id: string
  pageId: string
  version: number
  displayName: string
  members: FixtureMember[]
}

interface Deferred<T> {
  readonly promise: Promise<T>
  readonly settled: boolean
  resolve(value: T): void
  reject(reason: unknown): void
}

interface ContextInstance {
  context: ReturnType<typeof useHomeContextGroup>
  stop(): void
}

interface ContextFixture {
  api: ContextMetadataApi
  mount(source: Ref<HomeContextGroupSource>): ContextInstance
  cleanup(): Promise<void>
}

interface ContextFixtureInput {
  groupsByIdentity: ReadonlyMap<string, MediaGroupData>
  rowsByPage: ReadonlyMap<string, readonly ResourceRow[]>
  readMembers(input: MediaGroupReadMembersInput): Promise<MediaGroupReadMembersResult>
  deferredReads?: readonly Deferred<MediaGroupReadMembersResult>[]
}

const pendingCleanups = new Set<() => Promise<void>>()

const FIXTURE_CLEANUP_READ_FAILURE: MediaGroupReadMembersResult = {
  ok: false,
  code: 'DATABASE_ERROR',
  message: 'Owned fixture cleanup.',
}

afterEach(async () => {
  for (const cleanup of Array.from(pendingCleanups)) await cleanup()
})

function makeDeferred<T>(): Deferred<T> {
  let settled = false
  let resolvePromise: (value: T) => void = () => undefined
  let rejectPromise: (reason?: unknown) => void = () => undefined
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })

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

function makeGroup(input: GroupFixtureInput): MediaGroupData {
  const timestamp = '2026-10-07T01:00:00.000Z'
  return {
    id: input.id,
    pageId: input.pageId,
    canonicalGroupKey: input.pageId + '::public-metadata-fixture::' + input.id,
    displayName: input.displayName,
    version: input.version,
    hasMain: true,
    members: input.members.map((member, sortOrder) => ({
      ...member,
      groupId: input.id,
      sortOrder,
      addedAt: timestamp,
      updatedAt: timestamp,
    })),
    createdAt: timestamp,
    updatedAt: timestamp,
  }
}

function resourceReference(resourceId: string, resourceType: string, pageId: string): ResourceReference {
  const reference = createResourceReference(resourceId, resourceType, pageId)
  if (reference === null) throw new Error('Invalid owned fixture resource reference: ' + resourceType + '/' + resourceId)
  return reference
}

function resourceIdentity(resourceType: string, resourceId: string): string {
  return resourceType + ':' + resourceId
}

function commonResourceRow(id: string, name: string, resourcePath: string): ResourceRow {
  return {
    id,
    name,
    description: name + ' fixture description',
    resourcePath,
    tags: [],
    visitedSessions: [],
    addedDate: '2026-10-07T01:00:00.000Z',
    rating: 0,
    comment: '',
    isFavorite: false,
    storageBinding: null,
    parentFolderId: null,
  }
}

function gameRow(id: string, name: string, resourcePath: string, coverPath: string): ResourceRow {
  return {
    ...commonResourceRow(id, name, resourcePath),
    resourceType: 'game',
    nickname: '',
    nameZh: '',
    nameEn: '',
    nameJa: '',
    developers: [],
    publisher: '',
    engine: '',
    coverPath,
    folderSize: 0,
    playTime: 0,
    playCount: 0,
    launchConfig: null,
  }
}

function readyMember(
  memberId: string,
  resourceType: string,
  resourceId: string,
  role: string,
  sortOrder: number,
  name: string,
  format: string,
): MediaGroupReadMember {
  return { memberId, resourceType, resourceId, role, sortOrder, status: 'ready', name, format }
}

function unavailableMember(
  memberId: string,
  resourceType: string,
  resourceId: string,
  role: string,
  sortOrder: number,
  status: 'missing' | 'invalid',
  code: MediaGroupReadMemberCode,
): MediaGroupReadMember {
  return { memberId, resourceType, resourceId, role, sortOrder, status, code }
}

function successfulRead(group: MediaGroupData, members: MediaGroupReadMember[]): MediaGroupReadMembersResult {
  return {
    ok: true,
    data: { groupId: group.id, version: group.version, members },
  }
}

function installElectronApi(api: ContextMetadataApi): () => void {
  const previous = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (previous?.configurable === false && (!('value' in previous) || previous.writable !== true)) {
    throw new Error('Cannot safely install the owned electronAPI fixture')
  }

  Object.defineProperty(window, 'electronAPI', {
    configurable: previous?.configurable ?? true,
    enumerable: previous?.enumerable ?? true,
    writable: previous && 'writable' in previous ? previous.writable : true,
    value: api,
  })

  let active = true
  return () => {
    if (!active) return
    active = false
    if (previous) Object.defineProperty(window, 'electronAPI', previous)
    else Reflect.deleteProperty(window, 'electronAPI')
  }
}

function createContextFixture(input: ContextFixtureInput): ContextFixture {
  const api: ContextMetadataApi = {
    mediaGroupGetByResource: vi.fn<ContextMetadataApi['mediaGroupGetByResource']>(async (query) => ({
      ok: true,
      data: input.groupsByIdentity.get(resourceIdentity(query.resourceType, query.resourceId)) ?? null,
    })),
    mediaGroupReadMembers: vi.fn<ContextMetadataApi['mediaGroupReadMembers']>((query) => input.readMembers(query)),
    sqliteGetPageData: vi.fn<ContextMetadataApi['sqliteGetPageData']>(async (pageId) => ({
      ok: true,
      data: [...(input.rowsByPage.get(pageId) ?? [])],
    })),
  }

  const restoreApi = installElectronApi(api)
  const stopScopes: Array<() => void> = []
  let active = true

  const cleanup = async () => {
    if (!active) return
    active = false

    for (const response of input.deferredReads ?? []) {
      if (!response.settled) response.resolve(FIXTURE_CLEANUP_READ_FAILURE)
    }

    try {
      await flushPromises()
    } finally {
      try {
        for (const stop of stopScopes.reverse()) stop()
      } finally {
        try {
          restoreApi()
        } finally {
          pendingCleanups.delete(cleanup)
        }
      }
    }
  }

  const fixture: ContextFixture = {
    api,
    mount(source) {
      if (!active) throw new Error('Cannot mount after fixture cleanup')
      const scope = effectScope()
      try {
        const context = scope.run(() => useHomeContextGroup({ getSource: () => source.value }))
        if (!context) throw new Error('The resource-group composable did not run inside its effect scope')

        let scopeActive = true
        const stop = () => {
          if (!scopeActive) return
          scopeActive = false
          scope.stop()
        }
        stopScopes.push(stop)
        return { context, stop }
      } catch (error) {
        scope.stop()
        throw error
      }
    },
    cleanup,
  }

  pendingCleanups.add(cleanup)
  return fixture
}

function memberAt(context: ContextInstance, index: number): HomeGroupMemberEntry {
  const member = context.context.members.value[index]
  if (!member) throw new Error('Missing owned fixture member at index ' + index)
  return member
}

function expectRealGameSelection(
  member: HomeGroupMemberEntry,
  reference: ResourceReference,
  expectedName: string,
  expectedFormat: string,
): HomeGroupMemberSelection {
  expect(member.clickable).toBe(true)
  expect(member.selection).not.toBeNull()
  if (member.selection === null) throw new Error('Expected a real selection for ' + member.memberId)

  expect(member.selection.reference).toEqual(reference)
  expect(member.selection.resourceId).toBe(reference.resourceId)
  expect(member.selection.canonicalType).toBe(reference.resourceType)
  expect(member.selection.resource).toBeInstanceOf(Game)
  expect(member.selection.name).toBe(expectedName)
  expect(member.selection.format).toBe(expectedFormat)
  return member.selection
}

describe('useHomeContextGroup public cross-page member metadata Stage A', () => {
  it('shows same-id cross-page metadata while preserving only the real same-page Game selection', async () => {
    const selectedReference = resourceReference('shared-resource-id', 'game', 'games')
    const group = makeGroup({
      id: 'public-cross-page-metadata-v0',
      pageId: 'games',
      version: 0,
      displayName: 'Owned cross-page metadata fixture',
      members: [
        { id: 'game-member', resourceType: 'games', resourceId: 'shared-resource-id', role: 'main' },
        { id: 'novel-member', resourceType: 'novel', resourceId: 'shared-resource-id', role: 'attachment' },
      ],
    })
    const fixture = createContextFixture({
      groupsByIdentity: new Map([[resourceIdentity(selectedReference.resourceType, selectedReference.resourceId), group]]),
      rowsByPage: new Map([[
        'games',
        [gameRow('shared-resource-id', 'Same-page Game', 'owned-fixture://games/shared.exe', 'owned-fixture://covers/shared-game.jpg')],
      ]]),
      readMembers: async () => successfulRead(group, [
        readyMember('game-member', 'games', 'shared-resource-id', 'main', 0, 'Same-page Game', 'EXE'),
        readyMember('novel-member', 'novel', 'shared-resource-id', 'attachment', 1, 'Cross-page Novel', 'EPUB'),
      ]),
    })

    try {
      const context = fixture.mount(ref<HomeContextGroupSource>({ reference: selectedReference }))
      await flushPromises()

      expect(context.context.status.value).toBe('ready')
      expect(context.context.members.value.map((member) => member.memberId)).toEqual(['game-member', 'novel-member'])
      expect(context.context.currentIndex.value).toBe(1)

      const gameMember = memberAt(context, 0)
      const novelMember = memberAt(context, 1)
      expect(novelMember.name).toBe('Cross-page Novel')
      expect(novelMember.format).toBe('EPUB')
      expect(novelMember.cover).toBe('')
      expect(novelMember.isCurrent).toBe(false)
      expect(novelMember.clickable).toBe(false)
      expect(novelMember.selection).toBeNull()

      expect(gameMember.name).toBe('Same-page Game')
      expect(gameMember.format).toBe('EXE')
      expect(gameMember.isCurrent).toBe(true)
      const gameSelection = expectRealGameSelection(gameMember, selectedReference, 'Same-page Game', 'EXE')
      expect(gameSelection.pageId).toBe('games')

      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledTimes(1)
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledWith({ groupId: group.id, expectedVersion: 0 })
      expect(fixture.api.sqliteGetPageData).toHaveBeenCalledTimes(2)
      expect(fixture.api.sqliteGetPageData).toHaveBeenCalledWith('games')
      expect(fixture.api.sqliteGetPageData).toHaveBeenCalledWith('novels')
    } finally {
      await fixture.cleanup()
    }
  })

  it('does not let a nonready public member reuse an old same-page row while a healthy Game sibling stays selectable', async () => {
    const selectedReference = resourceReference('healthy-game-id', 'game', 'games')
    const group = makeGroup({
      id: 'public-nonready-member-v1',
      pageId: 'games',
      version: 1,
      displayName: 'Owned nonready metadata fixture',
      members: [
        { id: 'stale-member', resourceType: 'games', resourceId: 'stale-game-id', role: 'attachment' },
        { id: 'healthy-member', resourceType: 'games', resourceId: 'healthy-game-id', role: 'main' },
      ],
    })
    const fixture = createContextFixture({
      groupsByIdentity: new Map([[resourceIdentity(selectedReference.resourceType, selectedReference.resourceId), group]]),
      rowsByPage: new Map([[
        'games',
        [
          gameRow('stale-game-id', 'Stale legacy row', 'owned-fixture://games/stale.exe', 'owned-fixture://covers/stale.jpg'),
          gameRow('healthy-game-id', 'Healthy Game', 'owned-fixture://games/healthy.exe', 'owned-fixture://covers/healthy.jpg'),
        ],
      ]]),
      readMembers: async () => successfulRead(group, [
        unavailableMember('stale-member', 'games', 'stale-game-id', 'attachment', 0, 'missing', 'RESOURCE_NOT_FOUND'),
        readyMember('healthy-member', 'games', 'healthy-game-id', 'main', 1, 'Healthy Game', 'EXE'),
      ]),
    })

    try {
      const context = fixture.mount(ref<HomeContextGroupSource>({ reference: selectedReference }))
      await flushPromises()

      expect(context.context.status.value).toBe('ready')
      const staleMember = memberAt(context, 0)
      expect(staleMember.name).toBe('')
      expect(staleMember.format).toBe('')
      expect(staleMember.cover).toBe('')
      expect(staleMember.clickable).toBe(false)
      expect(staleMember.selection).toBeNull()

      const healthyMember = memberAt(context, 1)
      expect(healthyMember.name).toBe('Healthy Game')
      expect(healthyMember.format).toBe('EXE')
      expect(healthyMember.isCurrent).toBe(true)
      expect(context.context.currentIndex.value).toBe(2)
      expectRealGameSelection(healthyMember, selectedReference, 'Healthy Game', 'EXE')

      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledTimes(1)
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledWith({ groupId: group.id, expectedVersion: 1 })
      expect(fixture.api.sqliteGetPageData).toHaveBeenCalledTimes(1)
    } finally {
      await fixture.cleanup()
    }
  })

  it('fails closed on VERSION_CONFLICT without falling back to the known page row', async () => {
    const selectedReference = resourceReference('conflicted-game-id', 'game', 'games')
    const group = makeGroup({
      id: 'public-version-conflict-v0',
      pageId: 'games',
      version: 0,
      displayName: 'Owned version conflict fixture',
      members: [{ id: 'conflicted-member', resourceType: 'games', resourceId: 'conflicted-game-id', role: 'main' }],
    })
    const fixture = createContextFixture({
      groupsByIdentity: new Map([[resourceIdentity(selectedReference.resourceType, selectedReference.resourceId), group]]),
      rowsByPage: new Map([[
        'games',
        [gameRow('conflicted-game-id', 'Legacy row must not be used', 'owned-fixture://games/conflicted.exe', 'owned-fixture://covers/conflicted.jpg')],
      ]]),
      readMembers: async () => ({
        ok: false,
        code: 'VERSION_CONFLICT',
        message: 'The fixture version is stale.',
      }),
    })

    try {
      const context = fixture.mount(ref<HomeContextGroupSource>({ reference: selectedReference }))
      await flushPromises()

      expect(context.context.status.value).toBe('error')
      expect(context.context.errorCode.value).toBe('GROUP_HYDRATION_UNAVAILABLE')
      expect(context.context.members.value).toEqual([])
      expect(context.context.currentIndex.value).toBeNull()
      expect(context.context.groupName.value).toBe('')
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledTimes(1)
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledWith({ groupId: group.id, expectedVersion: 0 })
      expect(fixture.api.sqliteGetPageData).not.toHaveBeenCalled()
    } finally {
      await fixture.cleanup()
    }
  })

  it('ignores stale A-B-A metadata and errors, and ignores a late rejection after scope disposal', async () => {
    const oldA = makeDeferred<MediaGroupReadMembersResult>()
    const responseB = makeDeferred<MediaGroupReadMembersResult>()
    const currentA = makeDeferred<MediaGroupReadMembersResult>()
    const afterDispose = makeDeferred<MediaGroupReadMembersResult>()

    const referenceA = resourceReference('resource-a', 'game', 'games')
    const referenceB = resourceReference('resource-b', 'game', 'games')
    const referenceC = resourceReference('resource-c', 'game', 'games')
    const groupA = makeGroup({
      id: 'group-a-v0',
      pageId: 'games',
      version: 0,
      displayName: 'Group A',
      members: [{ id: 'member-a', resourceType: 'games', resourceId: 'resource-a', role: 'main' }],
    })
    const groupB = makeGroup({
      id: 'group-b-v2',
      pageId: 'games',
      version: 2,
      displayName: 'Group B',
      members: [{ id: 'member-b', resourceType: 'games', resourceId: 'resource-b', role: 'main' }],
    })
    const groupC = makeGroup({
      id: 'group-c-v3',
      pageId: 'games',
      version: 3,
      displayName: 'Group C',
      members: [{ id: 'member-c', resourceType: 'games', resourceId: 'resource-c', role: 'main' }],
    })
    const readResponses = new Map<string, Deferred<MediaGroupReadMembersResult>[]>([
      [groupA.id, [oldA, currentA]],
      [groupB.id, [responseB]],
      [groupC.id, [afterDispose]],
    ])
    const readIndexes = new Map<string, number>()
    const fixture = createContextFixture({
      groupsByIdentity: new Map([
        [resourceIdentity(referenceA.resourceType, referenceA.resourceId), groupA],
        [resourceIdentity(referenceB.resourceType, referenceB.resourceId), groupB],
        [resourceIdentity(referenceC.resourceType, referenceC.resourceId), groupC],
      ]),
      rowsByPage: new Map([[
        'games',
        [
          gameRow('resource-a', 'A current metadata', 'owned-fixture://games/a.exe', 'owned-fixture://covers/a.jpg'),
          gameRow('resource-b', 'B metadata', 'owned-fixture://games/b.exe', 'owned-fixture://covers/b.jpg'),
          gameRow('resource-c', 'C metadata', 'owned-fixture://games/c.exe', 'owned-fixture://covers/c.jpg'),
        ],
      ]]),
      readMembers: (query) => {
        const reads = readResponses.get(query.groupId) ?? []
        const index = readIndexes.get(query.groupId) ?? 0
        readIndexes.set(query.groupId, index + 1)
        return reads[index]?.promise ?? Promise.resolve(FIXTURE_CLEANUP_READ_FAILURE)
      },
      deferredReads: [oldA, responseB, currentA, afterDispose],
    })

    try {
      const sourceA = ref<HomeContextGroupSource>({ reference: referenceA })
      const contextA = fixture.mount(sourceA)

      await flushPromises()
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledTimes(1)
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenNthCalledWith(1, { groupId: groupA.id, expectedVersion: 0 })

      sourceA.value = { reference: referenceB }
      await flushPromises()
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledTimes(2)
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenNthCalledWith(2, { groupId: groupB.id, expectedVersion: 2 })

      sourceA.value = { reference: referenceA }
      await flushPromises()
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledTimes(3)
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenNthCalledWith(3, { groupId: groupA.id, expectedVersion: 0 })

      currentA.resolve(successfulRead(groupA, [
        readyMember('member-a', 'games', 'resource-a', 'main', 0, 'A current metadata', 'EXE'),
      ]))
      await flushPromises()
      expect(contextA.context.status.value).toBe('ready')
      expect(memberAt(contextA, 0).name).toBe('A current metadata')
      expect(contextA.context.errorCode.value).toBeNull()

      oldA.resolve(successfulRead(groupA, [
        readyMember('member-a', 'games', 'resource-a', 'main', 0, 'A stale metadata', 'ZIP'),
      ]))
      responseB.reject(new Error('Stale B public metadata response.'))
      await flushPromises()
      expect(contextA.context.status.value).toBe('ready')
      expect(memberAt(contextA, 0).name).toBe('A current metadata')
      expect(memberAt(contextA, 0).format).toBe('EXE')
      expect(contextA.context.groupName.value).toBe('Group A')
      expect(contextA.context.errorCode.value).toBeNull()

      const contextC = fixture.mount(ref<HomeContextGroupSource>({ reference: referenceC }))
      await flushPromises()
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledTimes(4)
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenNthCalledWith(4, { groupId: groupC.id, expectedVersion: 3 })
      expect(contextC.context.status.value).toBe('loading')

      contextC.stop()
      afterDispose.reject(new Error('Late public metadata rejection after scope disposal.'))
      await flushPromises()
      expect(contextC.context.status.value).toBe('loading')
      expect(contextC.context.members.value).toEqual([])
      expect(contextC.context.errorCode.value).toBeNull()
      expect(contextC.context.currentIndex.value).toBeNull()
      expect(contextC.context.groupName.value).toBe('')
    } finally {
      await fixture.cleanup()
    }
  })
})
