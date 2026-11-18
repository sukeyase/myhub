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
type ContextApi = Pick<
  ElectronApi,
  'mediaGroupGetByResource' | 'mediaGroupReadMembers' | 'sqliteGetPageData'
>
type ResourceRow = Record<string, unknown>
type FixtureMember = Pick<MediaGroupMemberData, 'id' | 'resourceType' | 'resourceId' | 'role'>

interface Deferred<T> {
  readonly promise: Promise<T>
  readonly settled: boolean
  resolve(value: T): void
  reject(reason: unknown): void
}

interface ContextInstance {
  readonly context: ReturnType<typeof useHomeContextGroup>
  stop(): void
}

interface ContextFixture {
  readonly api: ContextApi
  mount(
    directGroup: Ref<MediaGroupData | null>,
    source?: Ref<HomeContextGroupSource>,
  ): ContextInstance
  cleanup(): Promise<void>
}

interface ContextFixtureInput {
  readMembers(input: MediaGroupReadMembersInput): Promise<MediaGroupReadMembersResult>
  rowsByPage?: ReadonlyMap<string, readonly ResourceRow[]>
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

function makeGroup(
  id: string,
  version: number,
  displayName: string,
  members: readonly FixtureMember[],
  pageId = 'games',
): MediaGroupData {
  const timestamp = '2026-10-07T01:00:00.000Z'
  return {
    id,
    pageId,
    canonicalGroupKey: pageId + '::direct-admission-fixture::' + id,
    displayName,
    version,
    hasMain: true,
    members: members.map((member, sortOrder) => ({
      ...member,
      groupId: id,
      sortOrder,
      addedAt: timestamp,
      updatedAt: timestamp,
    })),
    createdAt: timestamp,
    updatedAt: timestamp,
  }
}

function invalidGroup(value: unknown): MediaGroupData {
  return value as MediaGroupData
}

function invalidReadResult(value: unknown): MediaGroupReadMembersResult {
  return value as MediaGroupReadMembersResult
}

function resourceReference(resourceId: string, resourceType: string, pageId: string): ResourceReference {
  const reference = createResourceReference(resourceId, resourceType, pageId)
  if (reference === null) {
    throw new Error('Invalid owned fixture reference: ' + resourceType + '/' + resourceId)
  }
  return reference
}

function gameRow(id: string, name: string, resourcePath: string, coverPath: string): ResourceRow {
  return {
    id,
    resourceType: 'game',
    name,
    description: name + ' fixture description',
    resourcePath,
    coverPath,
    tags: [],
    visitedSessions: [],
    addedDate: '2026-10-07T01:00:00.000Z',
    rating: 0,
    comment: '',
    isFavorite: false,
    storageBinding: null,
    parentFolderId: null,
    nickname: '',
    nameZh: '',
    nameEn: '',
    nameJa: '',
    developers: [],
    publisher: '',
    engine: '',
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

function successfulRead(
  group: MediaGroupData,
  members: MediaGroupReadMember[],
): MediaGroupReadMembersResult {
  return {
    ok: true,
    data: { groupId: group.id, version: group.version, members },
  }
}

function installElectronApi(api: ContextApi): () => void {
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
  const api: ContextApi = {
    mediaGroupGetByResource: vi.fn<ContextApi['mediaGroupGetByResource']>(async () => ({
      ok: true,
      data: null,
    })),
    mediaGroupReadMembers: vi.fn<ContextApi['mediaGroupReadMembers']>((query) => input.readMembers(query)),
    sqliteGetPageData: vi.fn<ContextApi['sqliteGetPageData']>(async (pageId) => ({
      ok: true,
      data: [...(input.rowsByPage?.get(pageId) ?? [])],
    })),
  }

  const restoreApi = installElectronApi(api)
  const stopScopes: Array<() => void> = []
  let active = true

  const cleanup = async () => {
    if (!active) return
    active = false

    try {
      for (const stop of stopScopes.reverse()) stop()
      for (const response of input.deferredReads ?? []) {
        if (!response.settled) response.resolve(FIXTURE_CLEANUP_READ_FAILURE)
      }
      await flushPromises()
    } finally {
      try {
        restoreApi()
      } finally {
        pendingCleanups.delete(cleanup)
      }
    }
  }

  const fixture: ContextFixture = {
    api,
    mount(directGroup, source = ref<HomeContextGroupSource>({ reference: null })) {
      if (!active) throw new Error('Cannot mount after fixture cleanup')
      const scope = effectScope()
      try {
        const context = scope.run(() => useHomeContextGroup({
          getSource: () => source.value,
          getDirectGroup: () => directGroup.value,
        }))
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
  expect(member.selection.pageId).toBe(reference.pageId)
  expect(member.selection.key).toBe(member.memberId)
  expect(member.selection.resource).toBeInstanceOf(Game)
  expect(member.selection.name).toBe(expectedName)
  expect(member.selection.format).toBe(expectedFormat)
  return member.selection
}

function memberAt(context: ContextInstance, index: number): HomeGroupMemberEntry {
  const member = context.context.members.value[index]
  if (!member) throw new Error('Missing owned fixture member at index ' + index)
  return member
}

describe('useHomeContextGroup direct group admission metadata', () => {
  it('reads public metadata directly and hydrates only the real current-page Game', async () => {
    const group = makeGroup(
      'direct-cross-page-v1',
      1,
      'Direct group display name',
      [
        { id: 'game-member', resourceType: 'games', resourceId: 'shared-id', role: 'main' },
        { id: 'novel-member', resourceType: 'novel', resourceId: 'shared-id', role: 'attachment' },
      ],
    )
    const fixture = createContextFixture({
      readMembers: async () => successfulRead(group, [
        readyMember('game-member', 'games', 'shared-id', 'main', 0, 'Public Game', 'EXE'),
        readyMember('novel-member', 'novel', 'shared-id', 'attachment', 1, 'Cross-page Novel', 'EPUB'),
      ]),
      rowsByPage: new Map([[
        'games',
        [gameRow('shared-id', 'Page Game row', 'owned-fixture://games/shared.exe', 'owned-fixture://covers/shared.jpg')],
      ]]),
    })

    try {
      const context = fixture.mount(ref<MediaGroupData | null>(group))
      await flushPromises()

      expect(context.context.status.value).toBe('ready')
      expect(context.context.groupName.value).toBe('Direct group display name')
      expect(context.context.members.value.map((member) => member.memberId)).toEqual([
        'game-member',
        'novel-member',
      ])
      expect(context.context.currentIndex.value).toBeNull()

      const gameMember = memberAt(context, 0)
      expect(gameMember.name).toBe('Public Game')
      expect(gameMember.format).toBe('EXE')
      expect(gameMember.role).toBe('main')
      expect(gameMember.cover).toBe('owned-fixture://covers/shared.jpg')
      expect(gameMember.isCurrent).toBe(false)
      expect(gameMember.selection).not.toBeNull()
      const expectedReference = resourceReference('shared-id', 'games', 'games')
      expectRealGameSelection(gameMember, expectedReference, 'Public Game', 'EXE')

      const novelMember = memberAt(context, 1)
      expect(novelMember.name).toBe('Cross-page Novel')
      expect(novelMember.format).toBe('EPUB')
      expect(novelMember.role).toBe('attachment')
      expect(novelMember.pageId).toBe('')
      expect(novelMember.cover).toBe('')
      expect(novelMember.isCurrent).toBe(false)
      expect(novelMember.clickable).toBe(false)
      expect(novelMember.selection).toBeNull()

      expect(fixture.api.mediaGroupGetByResource).not.toHaveBeenCalled()
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledTimes(1)
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledWith({
        groupId: group.id,
        expectedVersion: group.version,
      })
      // One read per distinct canonical page; a public name alone cannot make the absent novel selectable.
      expect(vi.mocked(fixture.api.sqliteGetPageData).mock.calls).toEqual([['games'], ['novels']])
    } finally {
      await fixture.cleanup()
    }
  })

  it('treats explicit direct null as idle and never falls back to a valid resource reference', async () => {
    const source = ref<HomeContextGroupSource>({
      reference: resourceReference('existing-game-id', 'game', 'games'),
    })
    const fixture = createContextFixture({
      readMembers: async () => FIXTURE_CLEANUP_READ_FAILURE,
    })

    try {
      const context = fixture.mount(ref<MediaGroupData | null>(null), source)
      await flushPromises()

      expect(context.context.status.value).toBe('idle')
      expect(context.context.members.value).toEqual([])
      expect(context.context.errorCode.value).toBeNull()
      expect(context.context.currentIndex.value).toBeNull()
      expect(context.context.groupName.value).toBe('')
      expect(fixture.api.mediaGroupGetByResource).not.toHaveBeenCalled()
      expect(fixture.api.mediaGroupReadMembers).not.toHaveBeenCalled()
      expect(fixture.api.sqliteGetPageData).not.toHaveBeenCalled()
    } finally {
      await fixture.cleanup()
    }
  })

  it('rejects invalid direct group identity, version, and member matrices before any API read', async () => {
    const validMember: FixtureMember = {
      id: 'valid-member',
      resourceType: 'games',
      resourceId: 'valid-game-id',
      role: 'main',
    }
    const idInvalid = invalidGroup({
      ...makeGroup('would-be-valid', 1, 'Invalid id', [validMember]),
      id: '',
    })
    const versionInvalid = makeGroup('negative-version', -1, 'Invalid version', [validMember])
    const membersEmpty = makeGroup('empty-members', 3, 'Empty members', [])
    const mismatchedMemberBase = makeGroup('mismatched-member-group', 4, 'Wrong member owner', [validMember])
    const mismatchedMemberGroup = invalidGroup({
      ...mismatchedMemberBase,
      members: mismatchedMemberBase.members.map((member) => ({ ...member, groupId: 'another-group' })),
    })
    const invalidRoleBase = makeGroup('invalid-member-role', 5, 'Invalid role', [validMember])
    const invalidMemberRole = invalidGroup({
      ...invalidRoleBase,
      members: invalidRoleBase.members.map((member) => ({ ...member, role: 'unsupported-role' })),
    })
    const invalidSortOrderBase = makeGroup('invalid-member-order', 6, 'Invalid sort order', [validMember])
    const invalidMemberSortOrder = invalidGroup({
      ...invalidSortOrderBase,
      members: invalidSortOrderBase.members.map((member) => ({ ...member, sortOrder: -1 })),
    })
    const duplicateMembers = makeGroup('duplicate-members', 5, 'Duplicate member identity', [
      validMember,
      { ...validMember, resourceId: 'second-game-id', role: 'attachment' },
    ])
    const invalidGroups = [
      idInvalid,
      versionInvalid,
      membersEmpty,
      mismatchedMemberGroup,
      invalidMemberRole,
      invalidMemberSortOrder,
      duplicateMembers,
    ]
    const fixture = createContextFixture({
      readMembers: async () => FIXTURE_CLEANUP_READ_FAILURE,
    })

    try {
      const directGroup = ref<MediaGroupData | null>(invalidGroups[0] ?? null)
      const context = fixture.mount(directGroup)

      for (let index = 0; index < invalidGroups.length; index += 1) {
        const candidate = invalidGroups[index]
        if (candidate === undefined) throw new Error('Missing invalid group fixture at index ' + index)
        if (index > 0) directGroup.value = candidate
        await flushPromises()

        expect(context.context.status.value).toBe('error')
        expect(context.context.errorCode.value).toBe('GROUP_HYDRATION_UNAVAILABLE')
        expect(context.context.members.value).toEqual([])
        expect(context.context.currentIndex.value).toBeNull()
        expect(context.context.groupName.value).toBe('')
        expect(fixture.api.mediaGroupGetByResource).not.toHaveBeenCalled()
        expect(fixture.api.mediaGroupReadMembers).not.toHaveBeenCalled()
        expect(fixture.api.sqliteGetPageData).not.toHaveBeenCalled()
      }
    } finally {
      await fixture.cleanup()
    }
  })

  it('fails closed on public snapshot anomalies and never reuses a nonready page row', async () => {
    const groupId = 'direct-public-guard'
    const groups = Array.from({ length: 9 }, (_, version) => makeGroup(
      groupId,
      version,
      'Direct guard group ' + version,
      [{ id: 'member-id', resourceType: 'games', resourceId: 'stale-game-id', role: 'main' }],
    ))
    const directGroup = ref<MediaGroupData | null>(groups[0] ?? null)
    let readIndex = 0
    const fixture = createContextFixture({
      readMembers: (query) => {
        const group = groups[readIndex]
        const responseIndex = readIndex
        readIndex += 1
        if (!group || group.version !== query.expectedVersion) {
          return Promise.resolve(FIXTURE_CLEANUP_READ_FAILURE)
        }

        const baseMember = {
          memberId: 'member-id',
          resourceType: 'games',
          resourceId: 'stale-game-id',
          role: 'main',
          sortOrder: 0,
          status: 'ready',
          name: 'Public name must stay guarded',
          format: 'EXE',
        }
        const baseSnapshot = {
          ok: true,
          data: { groupId: group.id, version: group.version, members: [baseMember] },
        }
        switch (responseIndex) {
          case 0:
            return Promise.resolve(invalidReadResult({
              ...baseSnapshot,
              data: { ...baseSnapshot.data, groupId: 'different-group' },
            }))
          case 1:
            return Promise.resolve(invalidReadResult({
              ...baseSnapshot,
              data: { ...baseSnapshot.data, version: group.version + 1 },
            }))
          case 2:
            return Promise.resolve(invalidReadResult({
              ...baseSnapshot,
              data: {
                ...baseSnapshot.data,
                members: [{ ...baseMember, role: 'attachment' }],
              },
            }))
          case 3:
            return Promise.resolve(invalidReadResult({
              ...baseSnapshot,
              data: {
                ...baseSnapshot.data,
                members: [{ ...baseMember, memberId: 'different-member' }],
              },
            }))
          case 4:
            return Promise.resolve(invalidReadResult({
              ...baseSnapshot,
              data: {
                ...baseSnapshot.data,
                members: [{ ...baseMember, resourceType: 'novel', resourceId: 'different-id' }],
              },
            }))
          case 5:
            return Promise.resolve(invalidReadResult({
              ...baseSnapshot,
              data: {
                ...baseSnapshot.data,
                members: [{ ...baseMember, status: 'pending' }],
              },
            }))
          case 6:
            return Promise.resolve(invalidReadResult({
              ok: false,
              code: 'VERSION_CONFLICT',
              message: 'The owned direct group fixture is stale.',
            }))
          case 7:
            return Promise.reject(new Error('Owned direct public read failure.'))
          default:
            return Promise.resolve(successfulRead(group, [
              unavailableMember(
                'member-id',
                'games',
                'stale-game-id',
                'main',
                0,
                'missing',
                'RESOURCE_NOT_FOUND',
              ),
            ]))
        }
      },
      rowsByPage: new Map([[
        'games',
        [gameRow(
          'stale-game-id',
          'Old page row must not leak',
          'owned-fixture://games/stale.exe',
          'owned-fixture://covers/stale.jpg',
        )],
      ]]),
    })

    try {
      const context = fixture.mount(directGroup)
      for (let version = 0; version < 8; version += 1) {
        if (version > 0) {
          const nextGroup = groups[version]
          if (!nextGroup) throw new Error('Missing public anomaly group at version ' + version)
          directGroup.value = nextGroup
        }
        await flushPromises()

        expect(context.context.status.value).toBe('error')
        expect(context.context.errorCode.value).toBe('GROUP_HYDRATION_UNAVAILABLE')
        expect(context.context.members.value).toEqual([])
        expect(context.context.currentIndex.value).toBeNull()
        expect(context.context.groupName.value).toBe('')
        expect(fixture.api.sqliteGetPageData).not.toHaveBeenCalled()
        expect(fixture.api.mediaGroupGetByResource).not.toHaveBeenCalled()
      }
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledTimes(8)

      const missingGroup = groups[8]
      if (!missingGroup) throw new Error('Missing nonready member fixture')
      directGroup.value = missingGroup
      await flushPromises()

      expect(context.context.status.value).toBe('ready')
      expect(context.context.members.value).toHaveLength(1)
      const missingMember = memberAt(context, 0)
      expect(missingMember.name).toBe('')
      expect(missingMember.format).toBe('')
      expect(missingMember.cover).toBe('')
      expect(missingMember.pageId).toBe('')
      expect(missingMember.clickable).toBe(false)
      expect(missingMember.selection).toBeNull()
      expect(context.context.currentIndex.value).toBeNull()
      // No ready members: do not read page rows or revive an old nonready resource.
      expect(fixture.api.sqliteGetPageData).not.toHaveBeenCalled()
      expect(fixture.api.mediaGroupGetByResource).not.toHaveBeenCalled()
    } finally {
      await fixture.cleanup()
    }
  })

  it('refreshes once per direct group version and ignores an older delayed snapshot', async () => {
    const oldRead = makeDeferred<MediaGroupReadMembersResult>()
    const currentRead = makeDeferred<MediaGroupReadMembersResult>()
    const groupV1 = makeGroup(
      'direct-versioned-group',
      1,
      'Version one display name',
      [{ id: 'versioned-game', resourceType: 'games', resourceId: 'versioned-game-id', role: 'main' }],
    )
    const groupV2 = makeGroup(
      groupV1.id,
      2,
      'Version two display name',
      [{ id: 'versioned-game', resourceType: 'games', resourceId: 'versioned-game-id', role: 'main' }],
    )
    const directGroup = ref<MediaGroupData | null>(groupV1)
    const fixture = createContextFixture({
      readMembers: (query) => query.expectedVersion === 1 ? oldRead.promise : currentRead.promise,
      deferredReads: [oldRead, currentRead],
      rowsByPage: new Map([[
        'games',
        [gameRow(
          'versioned-game-id',
          'Real current-page Game',
          'owned-fixture://games/versioned.exe',
          'owned-fixture://covers/versioned.jpg',
        )],
      ]]),
    })

    try {
      const context = fixture.mount(directGroup)
      await flushPromises()
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledTimes(1)
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenNthCalledWith(1, {
        groupId: groupV1.id,
        expectedVersion: 1,
      })

      directGroup.value = groupV2
      await flushPromises()
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledTimes(2)
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenNthCalledWith(2, {
        groupId: groupV2.id,
        expectedVersion: 2,
      })

      currentRead.resolve(successfulRead(groupV2, [
        readyMember('versioned-game', 'games', 'versioned-game-id', 'main', 0, 'Version two public name', 'EXE'),
      ]))
      await flushPromises()

      expect(context.context.status.value).toBe('ready')
      expect(context.context.groupName.value).toBe('Version two display name')
      expect(context.context.currentIndex.value).toBeNull()
      const member = memberAt(context, 0)
      expect(member.name).toBe('Version two public name')
      expectRealGameSelection(
        member,
        resourceReference('versioned-game-id', 'games', 'games'),
        'Version two public name',
        'EXE',
      )
      expect(fixture.api.sqliteGetPageData).toHaveBeenCalledTimes(1)

      oldRead.resolve(successfulRead(groupV1, [
        readyMember('versioned-game', 'games', 'versioned-game-id', 'main', 0, 'Stale version one name', 'ZIP'),
      ]))
      await flushPromises()

      expect(context.context.status.value).toBe('ready')
      expect(context.context.groupName.value).toBe('Version two display name')
      expect(memberAt(context, 0).name).toBe('Version two public name')
      expect(memberAt(context, 0).format).toBe('EXE')
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledTimes(2)
      expect(fixture.api.sqliteGetPageData).toHaveBeenCalledTimes(1)
      expect(fixture.api.mediaGroupGetByResource).not.toHaveBeenCalled()
    } finally {
      await fixture.cleanup()
    }
  })

  it('cancels direct metadata on null and scope disposal before delayed reads can hydrate a page', async () => {
    const cancelledRead = makeDeferred<MediaGroupReadMembersResult>()
    const disposedRead = makeDeferred<MediaGroupReadMembersResult>()
    const groupCancelled = makeGroup(
      'direct-cancelled-group',
      1,
      'Cancelled group',
      [{ id: 'cancelled-member', resourceType: 'games', resourceId: 'cancelled-game-id', role: 'main' }],
    )
    const groupDisposed = makeGroup(
      'direct-disposed-group',
      1,
      'Disposed group',
      [{ id: 'disposed-member', resourceType: 'games', resourceId: 'disposed-game-id', role: 'main' }],
    )
    let readIndex = 0
    const fixture = createContextFixture({
      readMembers: () => {
        const pending = readIndex === 0 ? cancelledRead : disposedRead
        readIndex += 1
        return pending.promise
      },
      deferredReads: [cancelledRead, disposedRead],
      rowsByPage: new Map([[
        'games',
        [
          gameRow('cancelled-game-id', 'Cancelled Game', 'owned-fixture://games/cancelled.exe', ''),
          gameRow('disposed-game-id', 'Disposed Game', 'owned-fixture://games/disposed.exe', ''),
        ],
      ]]),
    })

    try {
      const directCancelled = ref<MediaGroupData | null>(groupCancelled)
      const cancelledContext = fixture.mount(directCancelled)
      await flushPromises()
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledTimes(1)

      directCancelled.value = null
      await flushPromises()
      expect(cancelledContext.context.status.value).toBe('idle')
      expect(cancelledContext.context.members.value).toEqual([])
      expect(cancelledContext.context.groupName.value).toBe('')

      cancelledRead.resolve(successfulRead(groupCancelled, [
        readyMember('cancelled-member', 'games', 'cancelled-game-id', 'main', 0, 'Late cancelled name', 'EXE'),
      ]))
      await flushPromises()
      expect(cancelledContext.context.status.value).toBe('idle')
      expect(cancelledContext.context.members.value).toEqual([])
      expect(fixture.api.sqliteGetPageData).not.toHaveBeenCalled()

      const disposedContext = fixture.mount(ref<MediaGroupData | null>(groupDisposed))
      await flushPromises()
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledTimes(2)
      disposedContext.stop()
      disposedRead.resolve(successfulRead(groupDisposed, [
        readyMember('disposed-member', 'games', 'disposed-game-id', 'main', 0, 'Late disposed name', 'EXE'),
      ]))
      await flushPromises()

      expect(disposedContext.context.status.value).toBe('loading')
      expect(disposedContext.context.members.value).toEqual([])
      expect(disposedContext.context.errorCode.value).toBeNull()
      expect(disposedContext.context.currentIndex.value).toBeNull()
      expect(disposedContext.context.groupName.value).toBe('')
      expect(fixture.api.sqliteGetPageData).not.toHaveBeenCalled()
      expect(fixture.api.mediaGroupGetByResource).not.toHaveBeenCalled()
    } finally {
      await fixture.cleanup()
    }
  })
})
