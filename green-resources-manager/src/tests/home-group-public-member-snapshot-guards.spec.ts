import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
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
  MediaGroupReadMembersResult,
} from '../types/MediaGroup'
import type { ResourceReference } from '../types/resourceReference'
import { createResourceReference } from '../utils/resourceReference'

type FixtureMember = Pick<MediaGroupMemberData, 'id' | 'resourceType' | 'resourceId' | 'role'>
type ResourceRow = Record<string, unknown>
type GroupContext = ReturnType<typeof useHomeContextGroup>

interface GroupFixtureInput {
  id: string
  pageId: string
  version: number
  displayName: string
  members: FixtureMember[]
}

interface GroupReadQuery {
  groupId: string
  expectedVersion: number
}

interface GroupLookupQuery {
  resourceType: string
  resourceId: string
}

interface HarnessInput {
  group: MediaGroupData
  readResponse: () => Promise<unknown>
  includeReadApi?: boolean
  pageRows?: readonly ResourceRow[]
  pageResponse?: () => Promise<unknown>
  sourceReference?: ResourceReference
}

const FIXTURE_TIMESTAMP = '2026-10-07T01:00:00.000Z'
const pendingCleanups = new Set<() => Promise<void>>()

afterEach(async () => {
  for (const cleanup of Array.from(pendingCleanups)) await cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

function makeGroup(input: GroupFixtureInput): MediaGroupData {
  return {
    id: input.id,
    pageId: input.pageId,
    canonicalGroupKey: input.pageId + '::owned-snapshot-guard-fixture::' + input.id,
    displayName: input.displayName,
    version: input.version,
    hasMain: true,
    members: input.members.map((member, sortOrder) => ({
      ...member,
      groupId: input.id,
      sortOrder,
      addedAt: FIXTURE_TIMESTAMP,
      updatedAt: FIXTURE_TIMESTAMP,
    })),
    createdAt: FIXTURE_TIMESTAMP,
    updatedAt: FIXTURE_TIMESTAMP,
  }
}

function resourceReference(resourceId: string, resourceType: string, pageId: string): ResourceReference {
  const reference = createResourceReference(resourceId, resourceType, pageId)
  if (reference === null) {
    throw new Error('Invalid owned fixture resource reference: ' + resourceType + '/' + resourceId)
  }
  return reference
}

function installElectronApi(api: Record<string, unknown>): () => void {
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

function createHarness(input: HarnessInput) {
  const lookup = vi.fn(async (_query: GroupLookupQuery): Promise<{ ok: true; data: MediaGroupData }> => ({
    ok: true,
    data: input.group,
  }))
  const readMembers = vi.fn((_query: GroupReadQuery): Promise<unknown> => input.readResponse())
  const getPageData = vi.fn((_pageId: string): Promise<unknown> => {
    if (input.pageResponse) return input.pageResponse()
    return Promise.resolve({ ok: true, data: [...(input.pageRows ?? [])] })
  })

  const api: Record<string, unknown> = {
    mediaGroupGetByResource: lookup,
    sqliteGetPageData: getPageData,
  }
  if (input.includeReadApi !== false) api.mediaGroupReadMembers = readMembers

  const sourceReference = input.sourceReference ?? resourceReference(
    input.group.members[0]?.resourceId ?? 'owned-empty-source',
    input.group.members[0]?.resourceType ?? 'game',
    input.group.pageId,
  )
  const source = ref<HomeContextGroupSource>({ reference: sourceReference })
  const restoreApi = installElectronApi(api)
  const scope = effectScope()
  let context: GroupContext | undefined
  try {
    context = scope.run(() => useHomeContextGroup({ getSource: () => source.value }))
  } catch (error) {
    scope.stop()
    restoreApi()
    vi.restoreAllMocks()
    vi.clearAllMocks()
    throw error
  }
  if (!context) {
    scope.stop()
    restoreApi()
    vi.restoreAllMocks()
    vi.clearAllMocks()
    throw new Error('The resource-group composable did not run inside its effect scope')
  }

  let active = true
  const cleanup = async () => {
    if (!active) return
    active = false
    try {
      await flushPromises()
    } finally {
      try {
        scope.stop()
      } finally {
        try {
          restoreApi()
        } finally {
          vi.restoreAllMocks()
          vi.clearAllMocks()
          pendingCleanups.delete(cleanup)
        }
      }
    }
  }
  pendingCleanups.add(cleanup)

  return { context, source, lookup, readMembers, getPageData, cleanup }
}

function readyMember(
  member: MediaGroupMemberData,
  name: string,
  format: string,
  resourceType: string = member.resourceType,
): MediaGroupReadMember {
  return {
    memberId: member.id,
    resourceType,
    resourceId: member.resourceId,
    role: member.role,
    sortOrder: member.sortOrder,
    status: 'ready',
    name,
    format,
  }
}

function successfulRead(group: MediaGroupData, members: MediaGroupReadMember[]): MediaGroupReadMembersResult {
  return {
    ok: true,
    data: { groupId: group.id, version: group.version, members },
  }
}

function rawSnapshot(groupId: string, version: number, members: readonly unknown[]): unknown {
  return { ok: true, data: { groupId, version, members } }
}

function expectHydrationUnavailable(context: GroupContext): void {
  expect(context.status.value).toBe('error')
  expect(context.errorCode.value).toBe('GROUP_HYDRATION_UNAVAILABLE')
  expect(context.members.value).toEqual([])
  expect(context.currentIndex.value).toBeNull()
  expect(context.groupName.value).toBe('')
}

function memberAt(context: GroupContext, index: number): HomeGroupMemberEntry {
  const member = context.members.value[index]
  if (!member) throw new Error('Missing owned fixture member at index ' + index)
  return member
}

function commonResourceRow(id: string, name: string, resourcePath: string): ResourceRow {
  return {
    id,
    name,
    description: name + ' fixture description',
    resourcePath,
    tags: [],
    visitedSessions: [],
    addedDate: FIXTURE_TIMESTAMP,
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
  expect(member.selection.resource).toBeInstanceOf(Game)
  expect(member.selection.name).toBe(expectedName)
  expect(member.selection.format).toBe(expectedFormat)
  return member.selection
}

describe('useHomeContextGroup public member snapshot guards', () => {
  it('fails closed when a valid nonempty group has no public member read API', async () => {
    const group = makeGroup({
      id: 'missing-public-read-v0',
      pageId: 'custom-1000000000000-cafe1234',
      version: 0,
      displayName: 'Owned missing API fixture',
      members: [{ id: 'game-member', resourceType: 'games', resourceId: 'legacy-game-id', role: 'main' }],
    })
    const harness = createHarness({
      group,
      includeReadApi: false,
      readResponse: async () => successfulRead(group, [readyMember(group.members[0], 'Must not load', 'EXE')]),
      pageRows: [gameRow('legacy-game-id', 'Legacy row', 'owned-fixture://game.exe', 'owned-fixture://cover.jpg')],
    })

    try {
      await flushPromises()

      expectHydrationUnavailable(harness.context)
      expect(harness.lookup).toHaveBeenCalledTimes(1)
      expect(harness.lookup).toHaveBeenCalledWith({ resourceType: 'games', resourceId: 'legacy-game-id' })
      expect(harness.readMembers).not.toHaveBeenCalled()
      expect(harness.getPageData).not.toHaveBeenCalled()
    } finally {
      await harness.cleanup()
    }
  })

  it('fails closed on a rejected public read without an unhandled rejection or page fallback', async () => {
    const group = makeGroup({
      id: 'rejected-public-read-v2',
      pageId: 'custom-1000000000000-cafe1234',
      version: 2,
      displayName: 'Owned rejected read fixture',
      members: [{ id: 'game-member', resourceType: 'games', resourceId: 'rejected-game-id', role: 'main' }],
    })
    const harness = createHarness({
      group,
      readResponse: () => Promise.reject(new Error('Owned public member read rejection.')),
      pageRows: [gameRow('rejected-game-id', 'Legacy row', 'owned-fixture://game.exe', 'owned-fixture://cover.jpg')],
    })

    try {
      await flushPromises()

      expectHydrationUnavailable(harness.context)
      expect(harness.readMembers).toHaveBeenCalledTimes(1)
      expect(harness.readMembers).toHaveBeenCalledWith({ groupId: group.id, expectedVersion: 2 })
      expect(harness.getPageData).not.toHaveBeenCalled()
    } finally {
      await harness.cleanup()
    }
  })

  it('fails closed when the successful public snapshot belongs to another group', async () => {
    const group = makeGroup({
      id: 'expected-group-v1',
      pageId: 'custom-1000000000000-cafe1234',
      version: 1,
      displayName: 'Owned group identity fixture',
      members: [{ id: 'game-member', resourceType: 'games', resourceId: 'group-game-id', role: 'main' }],
    })
    const harness = createHarness({
      group,
      readResponse: async () => rawSnapshot('different-group', group.version, [
        readyMember(group.members[0], 'Wrong group metadata', 'EXE'),
      ]),
    })

    try {
      await flushPromises()

      expectHydrationUnavailable(harness.context)
      expect(harness.readMembers).toHaveBeenCalledTimes(1)
      expect(harness.getPageData).not.toHaveBeenCalled()
    } finally {
      await harness.cleanup()
    }
  })

  it('rejects a mismatched snapshot version while sending version zero unchanged', async () => {
    const group = makeGroup({
      id: 'version-zero-group',
      pageId: 'custom-1000000000000-cafe1234',
      version: 0,
      displayName: 'Owned version zero fixture',
      members: [{ id: 'game-member', resourceType: 'games', resourceId: 'versioned-game-id', role: 'main' }],
    })
    const harness = createHarness({
      group,
      readResponse: async () => rawSnapshot(group.id, 1, [
        readyMember(group.members[0], 'Wrong version metadata', 'EXE'),
      ]),
    })

    try {
      await flushPromises()

      expectHydrationUnavailable(harness.context)
      expect(harness.readMembers).toHaveBeenCalledTimes(1)
      expect(harness.readMembers).toHaveBeenCalledWith({ groupId: group.id, expectedVersion: 0 })
      expect(harness.getPageData).not.toHaveBeenCalled()
    } finally {
      await harness.cleanup()
    }
  })

  it('rejects a same-length snapshot with a duplicate member id and a missing member', async () => {
    const group = makeGroup({
      id: 'duplicate-snapshot-member-v3',
      pageId: 'custom-1000000000000-cafe1234',
      version: 3,
      displayName: 'Owned duplicate member fixture',
      members: [
        { id: 'first-member', resourceType: 'games', resourceId: 'first-game-id', role: 'main' },
        { id: 'second-member', resourceType: 'novel', resourceId: 'second-novel-id', role: 'attachment' },
      ],
    })
    const first = readyMember(group.members[0], 'First public member', 'EXE')
    const harness = createHarness({
      group,
      readResponse: async () => successfulRead(group, [first, first]),
      pageRows: [gameRow('first-game-id', 'Legacy first row', 'owned-fixture://first.exe', 'owned-fixture://first.jpg')],
    })

    try {
      await flushPromises()

      expectHydrationUnavailable(harness.context)
      expect(harness.readMembers).toHaveBeenCalledTimes(1)
      expect(harness.getPageData).not.toHaveBeenCalled()
    } finally {
      await harness.cleanup()
    }
  })

  it('rejects a public snapshot that omits a group member', async () => {
    const group = makeGroup({
      id: 'short-snapshot-v1',
      pageId: 'custom-1000000000000-cafe1234',
      version: 1,
      displayName: 'Owned incomplete snapshot fixture',
      members: [
        { id: 'first-member', resourceType: 'games', resourceId: 'first-game-id', role: 'main' },
        { id: 'second-member', resourceType: 'novel', resourceId: 'second-novel-id', role: 'attachment' },
      ],
    })
    const harness = createHarness({
      group,
      readResponse: async () => successfulRead(group, [readyMember(group.members[0], 'Only public member', 'EXE')]),
    })

    try {
      await flushPromises()

      expectHydrationUnavailable(harness.context)
      expect(harness.readMembers).toHaveBeenCalledTimes(1)
      expect(harness.getPageData).not.toHaveBeenCalled()
    } finally {
      await harness.cleanup()
    }
  })

  it('rejects member-id matches with a conflicting type, resource id, role, or sort order', async () => {
    const mismatches: Array<(member: MediaGroupMemberData) => MediaGroupReadMember> = [
      (member) => ({ ...readyMember(member, 'Public name', 'EXE'), resourceType: 'novel' }),
      (member) => ({ ...readyMember(member, 'Public name', 'EXE'), resourceId: 'different-resource-id' }),
      (member) => ({ ...readyMember(member, 'Public name', 'EXE'), role: 'attachment' }),
      (member) => ({ ...readyMember(member, 'Public name', 'EXE'), sortOrder: 9 }),
    ]

    for (const makeMismatch of mismatches) {
      const group = makeGroup({
        id: 'identity-conflict-v4',
        pageId: 'custom-1000000000000-cafe1234',
        version: 4,
        displayName: 'Owned identity conflict fixture',
        members: [{ id: 'same-member-id', resourceType: 'games', resourceId: 'same-resource-id', role: 'main' }],
      })
      const harness = createHarness({
        group,
        readResponse: async () => successfulRead(group, [makeMismatch(group.members[0])]),
      })

      try {
        await flushPromises()

        expectHydrationUnavailable(harness.context)
        expect(harness.readMembers).toHaveBeenCalledTimes(1)
        expect(harness.getPageData).not.toHaveBeenCalled()
      } finally {
        await harness.cleanup()
      }
    }
  })

  it('rejects one malformed public payload field at a time', async () => {
    const malformedKinds: Array<'status' | 'ready name' | 'ready format' | 'nonready code'> = [
      'status',
      'ready name',
      'ready format',
      'nonready code',
    ]

    for (const kind of malformedKinds) {
      const group = makeGroup({
        id: 'malformed-payload-v2',
        pageId: 'custom-1000000000000-cafe1234',
        version: 2,
        displayName: 'Owned malformed payload fixture',
        members: [{ id: 'payload-member', resourceType: 'games', resourceId: 'payload-game-id', role: 'main' }],
      })
      const member = group.members[0]
      const identity = {
        memberId: member.id,
        resourceType: member.resourceType,
        resourceId: member.resourceId,
        role: member.role,
        sortOrder: member.sortOrder,
      }
      let malformedMember: unknown
      if (kind === 'status') {
        malformedMember = { ...identity, status: 'pending', name: 'Public name', format: 'EXE', code: 'RESOURCE_NOT_FOUND' }
      } else if (kind === 'ready name') {
        malformedMember = { ...identity, status: 'ready', name: 17, format: 'EXE' }
      } else if (kind === 'ready format') {
        malformedMember = { ...identity, status: 'ready', name: 'Public name', format: null }
      } else {
        malformedMember = { ...identity, status: 'missing', code: 'NOT_A_PUBLIC_MEMBER_CODE' }
      }
      const harness = createHarness({
        group,
        readResponse: async () => rawSnapshot(group.id, group.version, [malformedMember]),
      })

      try {
        await flushPromises()

        expectHydrationUnavailable(harness.context)
        expect(harness.readMembers).toHaveBeenCalledTimes(1)
        expect(harness.getPageData).not.toHaveBeenCalled()
      } finally {
        await harness.cleanup()
      }
    }
  })

  it('maps reversed alias-matched public metadata by member id when the local page read rejects', async () => {
    const group = makeGroup({
      id: 'reversed-public-members-v5',
      pageId: 'custom-1000000000000-cafe1234',
      version: 5,
      displayName: 'Owned reversed order fixture',
      members: [
        { id: 'game-member', resourceType: 'games', resourceId: 'current-game-id', role: 'main' },
        { id: 'novel-member', resourceType: 'novel', resourceId: 'cross-page-novel-id', role: 'attachment' },
      ],
    })
    const reference = resourceReference('current-game-id', 'game', 'source-page')
    const game = group.members[0]
    const novel = group.members[1]
    const harness = createHarness({
      group,
      sourceReference: reference,
      readResponse: async () => rawSnapshot(group.id, group.version, [
        {
          memberId: novel.id,
          resourceType: novel.resourceType,
          resourceId: novel.resourceId,
          role: novel.role,
          sortOrder: novel.sortOrder,
          status: 'ready',
          name: 'Public Novel Name',
          format: 'EPUB',
          path: 'owned-fixture://untrusted/novel.epub',
          pageId: 'untrusted-public-page',
          cover: 'owned-fixture://untrusted/novel-cover.jpg',
          coverPath: 'owned-fixture://untrusted/novel-cover-path.jpg',
        },
        {
          memberId: game.id,
          resourceType: 'game',
          resourceId: game.resourceId,
          role: game.role,
          sortOrder: game.sortOrder,
          status: 'ready',
          name: 'Public Game Name',
          format: 'EXE',
          path: 'owned-fixture://untrusted/game.exe',
          pageId: 'another-untrusted-page',
          cover: 'owned-fixture://untrusted/game-cover.jpg',
          coverPath: 'owned-fixture://untrusted/game-cover-path.jpg',
        },
      ]),
      pageResponse: () => Promise.reject(new Error('Owned local page read rejection.')),
    })

    try {
      await flushPromises()

      expect(harness.context.status.value).toBe('ready')
      expect(harness.context.errorCode.value).toBeNull()
      expect(harness.context.groupName.value).toBe(group.displayName)
      expect(harness.context.currentIndex.value).toBe(1)
      expect(harness.context.members.value.map((member) => member.memberId)).toEqual(['game-member', 'novel-member'])

      const gameMember = memberAt(harness.context, 0)
      const novelMember = memberAt(harness.context, 1)
      expect(gameMember.name).toBe('Public Game Name')
      expect(gameMember.format).toBe('EXE')
      expect(novelMember.name).toBe('Public Novel Name')
      expect(novelMember.format).toBe('EPUB')
      for (const member of [gameMember, novelMember]) {
        expect(member.cover).toBe('')
        expect(member.pageId).toBe('')
        expect(member.clickable).toBe(false)
        expect(member.selection).toBeNull()
        expect('resourcePath' in member).toBe(false)
        expect('path' in member).toBe(false)
        expect('coverPath' in member).toBe(false)
      }

      expect(harness.readMembers).toHaveBeenCalledTimes(1)
      expect(harness.readMembers).toHaveBeenCalledWith({ groupId: group.id, expectedVersion: 5 })
      expect(harness.getPageData).toHaveBeenCalledTimes(3)
      expect(harness.getPageData).toHaveBeenCalledWith(group.pageId)
    } finally {
      await harness.cleanup()
    }
  })

  it('keeps a duplicate page identity unselectable while preserving a healthy real Game selection', async () => {
    const group = makeGroup({
      id: 'ambiguous-local-identity-v1',
      pageId: 'custom-1000000000000-cafe1234',
      version: 1,
      displayName: 'Owned ambiguous local row fixture',
      members: [
        { id: 'duplicate-member', resourceType: 'games', resourceId: 'duplicate-game-id', role: 'attachment' },
        { id: 'healthy-member', resourceType: 'games', resourceId: 'healthy-game-id', role: 'main' },
      ],
    })
    const reference = resourceReference('healthy-game-id', 'game', 'source-page')
    const duplicate = group.members[0]
    const healthy = group.members[1]
    const harness = createHarness({
      group,
      sourceReference: reference,
      readResponse: async () => successfulRead(group, [
        readyMember(duplicate, 'Public duplicate metadata', 'ZIP'),
        readyMember(healthy, 'Public healthy metadata', 'EXE'),
      ]),
      pageRows: [
        gameRow('duplicate-game-id', 'First duplicate row', 'owned-fixture://first.exe', 'owned-fixture://first.jpg'),
        gameRow('duplicate-game-id', 'Second duplicate row', 'owned-fixture://second.exe', 'owned-fixture://second.jpg'),
        gameRow('healthy-game-id', 'Local healthy Game', 'owned-fixture://healthy.exe', 'owned-fixture://healthy.jpg'),
      ],
    })

    try {
      await flushPromises()

      expect(harness.context.status.value).toBe('ready')
      expect(harness.context.currentIndex.value).toBe(2)
      const duplicateEntry = memberAt(harness.context, 0)
      expect(duplicateEntry.name).toBe('Public duplicate metadata')
      expect(duplicateEntry.format).toBe('ZIP')
      expect(duplicateEntry.cover).toBe('')
      expect(duplicateEntry.pageId).toBe('')
      expect(duplicateEntry.clickable).toBe(false)
      expect(duplicateEntry.selection).toBeNull()

      const healthyEntry = memberAt(harness.context, 1)
      expect(healthyEntry.isCurrent).toBe(true)
      const expectedSelectionReference = resourceReference('healthy-game-id', 'game', group.pageId)
      const selection = expectRealGameSelection(healthyEntry, expectedSelectionReference, 'Public healthy metadata', 'EXE')
      expect(selection.key).toBe('healthy-member')
      expect(selection.cover).toBe('owned-fixture://healthy.jpg')

      expect(harness.readMembers).toHaveBeenCalledTimes(1)
      expect(harness.readMembers).toHaveBeenCalledWith({ groupId: group.id, expectedVersion: 1 })
      expect(harness.getPageData).toHaveBeenCalledTimes(2)
      expect(harness.getPageData).toHaveBeenCalledWith(group.pageId)
    } finally {
      await harness.cleanup()
    }
  })
})
