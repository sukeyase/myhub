import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { Game } from '../configs/resources/game'
import { Novel } from '../configs/resources/novel'
import { SingleImage } from '../configs/resources/singleImage'
import { Video } from '../configs/resources/video'
import { useHomeContextGroup } from '../composables/useHomeContextGroup'
import type {
  HomeContextGroupSource,
  HomeGroupMemberEntry,
  HomeGroupMemberSelection,
} from '../composables/useHomeContextGroup'
import type { MediaGroupData, MediaGroupMemberData } from '../types/MediaGroup'
import type { ResourceReference } from '../types/resourceReference'
import { createResourceReference } from '../utils/resourceReference'
import { createContextMemberReadFixture } from './helpers/context-member-read-fixture'

type ElectronApi = NonNullable<Window['electronAPI']>
type ContextHydrationApi = Pick<ElectronApi, 'mediaGroupGetByResource' | 'mediaGroupReadMembers' | 'sqliteGetPageData' | 'categoriesForResource'>
type FixtureMember = Pick<MediaGroupMemberData, 'id' | 'resourceType' | 'resourceId' | 'role'>
type ResourceRow = Record<string, unknown>
type ResourceClass = typeof Game | typeof Novel | typeof Video | typeof SingleImage

interface GroupFixtureInput {
  id: string
  pageId: string
  version: number
  displayName: string
  createdAt: string
  updatedAt: string
  members: FixtureMember[]
}

interface ContextFixture {
  context: ReturnType<typeof useHomeContextGroup>
  api: ContextHydrationApi
  cleanup: () => void
}

const pendingCleanups = new Set<() => void>()

afterEach(() => {
  for (const cleanup of Array.from(pendingCleanups)) cleanup()
})

function makeGroup(input: GroupFixtureInput): MediaGroupData {
  return {
    id: input.id,
    pageId: input.pageId,
    canonicalGroupKey: `${input.pageId}::hydration-fixture::${input.id}`,
    displayName: input.displayName,
    version: input.version,
    hasMain: true,
    members: input.members.map((member, sortOrder) => ({
      ...member,
      groupId: input.id,
      sortOrder,
      addedAt: input.createdAt,
      updatedAt: input.updatedAt,
    })),
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
  }
}

function resourceReference(resourceId: string, resourceType: string, pageId: string): ResourceReference {
  const reference = createResourceReference(resourceId, resourceType, pageId)
  if (reference === null) throw new Error(`Invalid fixture resource reference: ${resourceType}/${resourceId}`)
  return reference
}

function commonResourceRow(id: string, name: string, resourcePath: string): ResourceRow {
  return {
    id,
    name,
    description: `${name} fixture description`,
    resourcePath,
    tags: [`fixture-${id}`],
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

function novelRow(id: string, name: string, resourcePath: string, coverPath: string): ResourceRow {
  return {
    ...commonResourceRow(id, name, resourcePath),
    resourceType: 'novel',
    author: 'Fixture author',
    genre: 'Fixture genre',
    coverPath,
    publishYear: '2026',
    readProgress: 0,
    currentPage: 0,
    currentChapter: '',
    readTime: 0,
    totalWords: 0,
    totalChars: 0,
    encoding: 'auto',
    textFileFingerprint: null,
    publisher: '',
  }
}

function videoRow(id: string, name: string, resourcePath: string, thumbnail: string): ResourceRow {
  return {
    ...commonResourceRow(id, name, resourcePath),
    resourceType: 'movie',
    series: 'Fixture series',
    actors: [],
    thumbnail,
    duration: 12,
  }
}

function singleImageRow(id: string, name: string, resourcePath: string): ResourceRow {
  return {
    ...commonResourceRow(id, name, resourcePath),
    resourceType: 'single-image',
    author: 'Fixture artist',
  }
}

function mismatchedAudioRow(id: string): ResourceRow {
  return {
    ...commonResourceRow(id, 'Wrong audio row name', `owned-fixture://audio/${id}.mp3`),
    resourceType: 'audio',
    cover: `owned-fixture://audio/${id}-cover.jpg`,
    duration: 12,
    bitrate: 128,
  }
}

function installElectronApi(api: ContextHydrationApi): () => void {
  const previous = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (previous?.configurable === false && (!('value' in previous) || previous.writable !== true)) {
    throw new Error('Cannot safely install the owned electronAPI test double')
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

function createContextFixture(
  reference: ResourceReference,
  group: MediaGroupData,
  rows: ResourceRow[],
  pages?: Record<string, ResourceRow[]>,
  memberships: string[] = [],
): ContextFixture {
  const api: ContextHydrationApi = {
    categoriesForResource: vi.fn(async () => ({ ok: true, data: { categoryIds: memberships } })),
    mediaGroupGetByResource: vi.fn<ContextHydrationApi['mediaGroupGetByResource']>(
      async () => ({ ok: true, data: group }),
    ),
    mediaGroupReadMembers: vi.fn<ContextHydrationApi['mediaGroupReadMembers']>(
      async () => createContextMemberReadFixture(group, rows),
    ),
    sqliteGetPageData: vi.fn<ContextHydrationApi['sqliteGetPageData']>(
      async (pageId) => ({ ok: true, data: pages ? (pages[pageId] ?? []) : [...rows] }),
    ),
  }
  const restoreApi = installElectronApi(api)
  const source = ref<HomeContextGroupSource>({ reference })
  const scope = effectScope()

  try {
    const context = scope.run(() => useHomeContextGroup({ getSource: () => source.value }))
    if (!context) throw new Error('The resource-group composable did not run inside its effect scope')

    let active = true
    const cleanup = () => {
      if (!active) return
      active = false
      try {
        scope.stop()
      } finally {
        try {
          restoreApi()
        } finally {
          pendingCleanups.delete(cleanup)
        }
      }
    }
    pendingCleanups.add(cleanup)
    return { context, api, cleanup }
  } catch (error) {
    try {
      scope.stop()
    } finally {
      restoreApi()
    }
    throw error
  }
}

function memberAt(fixture: ContextFixture, index: number): HomeGroupMemberEntry {
  const member = fixture.context.members.value[index]
  if (!member) throw new Error(`Missing public resource-group member at index ${index}`)
  return member
}

function expectSelection(
  member: HomeGroupMemberEntry,
  expected: {
    resourceClass: ResourceClass
    reference: ResourceReference
    name: string
    cover: string
    format: string
  },
): HomeGroupMemberSelection {
  const selection = member.selection
  expect(member.clickable).toBe(true)
  expect(selection).not.toBeNull()
  if (selection === null) throw new Error(`Expected a selection for ${member.memberId}`)

  expect(selection.reference).toEqual(expected.reference)
  expect(selection.resourceId).toBe(expected.reference.resourceId)
  expect(selection.canonicalType).toBe(expected.reference.resourceType)
  expect(selection.pageId).toBe(expected.reference.pageId)
  expect(selection.name).toBe(expected.name)
  expect(selection.cover).toBe(expected.cover)
  expect(selection.format).toBe(expected.format)
  expect(selection.resource).toBeInstanceOf(expected.resourceClass)
  expect(member.name).toBe(expected.name)
  expect(member.cover).toBe(expected.cover)
  expect(member.format).toBe(expected.format)
  return selection
}

function expectBoundaryCalls(
  fixture: ContextFixture,
  reference: ResourceReference,
  pageId: string,
): void {
  expect(fixture.api.mediaGroupGetByResource).toHaveBeenCalledTimes(1)
  expect(fixture.api.mediaGroupGetByResource).toHaveBeenCalledWith({
    resourceType: reference.resourceType,
    resourceId: reference.resourceId,
  })
  expect(fixture.api.sqliteGetPageData).toHaveBeenCalledTimes(1)
  expect(fixture.api.sqliteGetPageData).toHaveBeenCalledWith(pageId)
}

describe('useHomeContextGroup cross-type identity hydration contract', () => {
  it('preserves a custom-only ready member destination and does not confuse a same-ID canonical novel', async () => {
    const custom = 'custom-1000000000000-cafe1234'
    const main = novelRow('main', 'Main novel', '/main.txt', '')
    const cover = new SingleImage(); cover.id.value = 'same'; cover.name.value = 'Custom cover'
    const imageRow: ResourceRow = cover.getSaveData()
    const wrong = novelRow('same', 'Wrong type', '/wrong.txt', '')
    const group = makeGroup({ id: 'custom-cross-page', pageId: 'novels', version: 0, displayName: '',
      createdAt: '2026-10-07T00:00:00.000Z', updatedAt: '2026-10-07T00:00:00.000Z',
      members: [{ id: 'main-member', resourceType: 'novel', resourceId: 'main', role: 'main' },
        { id: 'cover-member', resourceType: 'singleImage', resourceId: 'same', role: 'cover' }] })
    const fixture = createContextFixture(resourceReference('main', 'novel', 'novels'), group, [main, imageRow],
      { novels: [main, wrong], 'single-image': [wrong], [custom]: [imageRow] }, [custom])
    await flushPromises()
    const member = memberAt(fixture, 1)
    expect(member.clickable).toBe(true)
    expect(member.name).toBe('Custom cover')
    expect(member.selection?.resource).toBeInstanceOf(SingleImage)
    expect(member.selection?.reference).toEqual({ resourceId: 'same', resourceType: 'singleImage', pageId: custom })
    expect(member.pageId).toBe(custom)
    expect(fixture.api.categoriesForResource).toHaveBeenCalledExactlyOnceWith({ resourceType: 'singleImage', resourceId: 'same' })
  })

  it('hydrates cross-page images as actual instances with their own destination while keeping public metadata authoritative', async () => {
    const main = novelRow('main', 'Main novel', '/main.txt', '')
    const image = new SingleImage(); image.id.value = 'cover'; image.name.value = 'Cover image'
    const cover: ResourceRow = image.getSaveData()
    const group = makeGroup({ id: 'cross-page', pageId: 'novels', version: 0, displayName: '',
      createdAt: '2026-10-07T00:00:00.000Z', updatedAt: '2026-10-07T00:00:00.000Z',
      members: [{ id: 'main-member', resourceType: 'novel', resourceId: 'main', role: 'main' },
        { id: 'cover-member', resourceType: 'singleImage', resourceId: 'cover', role: 'cover' }] })
    const fixture = createContextFixture(resourceReference('main', 'novel', 'novels'), group, [main, cover],
      { novels: [main], 'single-image': [cover] })
    await flushPromises()
    const member = memberAt(fixture, 1)
    expect(member.name).toBe('Cover image')
    expect(member.clickable).toBe(true)
    expect(member.selection?.resource).toBeInstanceOf(SingleImage)
    expect(member.selection?.reference).toEqual({ resourceId: 'cover', resourceType: 'singleImage', pageId: 'single-image' })
    expect(member.pageId).toBe('single-image')
    expect(fixture.api.sqliteGetPageData).toHaveBeenCalledTimes(2)
  })

  it('hydrates the games-page main and attachment as real Game selections in member order', async () => {
    const reference = resourceReference('game-main', 'game', 'games')
    const group = makeGroup({
      id: 'hydration-games-v1',
      pageId: 'games',
      version: 4,
      displayName: 'Owned games fixture',
      createdAt: '2026-10-07T01:01:00.000Z',
      updatedAt: '2026-10-07T01:02:00.000Z',
      members: [
        { id: 'games-main-member', resourceType: 'games', resourceId: 'game-main', role: 'main' },
        { id: 'games-attachment-member', resourceType: 'games', resourceId: 'game-attachment', role: 'attachment' },
      ],
    })
    const fixture = createContextFixture(reference, group, [
      gameRow('game-main', 'Fixture Game Main', 'owned-fixture://games/main.exe', 'owned-fixture://covers/game-main.jpg'),
      gameRow('game-attachment', 'Fixture Game Attachment', 'owned-fixture://games/attachment.zip', 'owned-fixture://covers/game-attachment.jpg'),
    ])

    try {
      await flushPromises()
      expect(fixture.context.status.value).toBe('ready')
      expect(fixture.context.members.value.map((member) => member.memberId)).toEqual([
        'games-main-member',
        'games-attachment-member',
      ])
      expect(fixture.context.members.value.map((member) => member.canonicalType)).toEqual(['games', 'games'])
      expect(fixture.context.members.value.map((member) => member.isCurrent)).toEqual([true, false])
      expect(fixture.context.currentIndex.value).toBe(1)

      const main = memberAt(fixture, 0)
      const attachment = memberAt(fixture, 1)
      const mainSelection = expectSelection(main, {
        resourceClass: Game,
        reference,
        name: 'Fixture Game Main',
        cover: 'owned-fixture://covers/game-main.jpg',
        format: 'EXE',
      })
      const attachmentSelection = expectSelection(attachment, {
        resourceClass: Game,
        reference: resourceReference('game-attachment', 'games', 'games'),
        name: 'Fixture Game Attachment',
        cover: 'owned-fixture://covers/game-attachment.jpg',
        format: 'ZIP',
      })
      expect(mainSelection.resource).toBeInstanceOf(Game)
      expect(attachmentSelection.resource).toBeInstanceOf(Game)
      expectBoundaryCalls(fixture, reference, 'games')
    } finally {
      fixture.cleanup()
    }
  })

  it('hydrates novel main and attachment rows as real Novel selections with the selected member index', async () => {
    const reference = resourceReference('novel-attachment', 'novel', 'novels')
    const group = makeGroup({
      id: 'hydration-novels-v2',
      pageId: 'novels',
      version: 7,
      displayName: 'Owned novels fixture',
      createdAt: '2026-10-07T02:01:00.000Z',
      updatedAt: '2026-10-07T02:02:00.000Z',
      members: [
        { id: 'novels-main-member', resourceType: 'novel', resourceId: 'novel-main', role: 'main' },
        { id: 'novels-attachment-member', resourceType: 'novel', resourceId: 'novel-attachment', role: 'attachment' },
      ],
    })
    const fixture = createContextFixture(reference, group, [
      novelRow('novel-main', 'Fixture Novel Main', 'owned-fixture://novels/main.epub', 'owned-fixture://covers/novel-main.jpg'),
      novelRow('novel-attachment', 'Fixture Novel Attachment', 'owned-fixture://novels/attachment.txt', 'owned-fixture://covers/novel-attachment.jpg'),
    ])

    try {
      await flushPromises()
      expect(fixture.context.status.value).toBe('ready')
      expect(fixture.context.members.value.map((member) => member.memberId)).toEqual([
        'novels-main-member',
        'novels-attachment-member',
      ])
      expect(fixture.context.members.value.map((member) => member.canonicalType)).toEqual(['novel', 'novel'])
      expect(fixture.context.members.value.map((member) => member.isCurrent)).toEqual([false, true])
      expect(fixture.context.currentIndex.value).toBe(2)

      expectSelection(memberAt(fixture, 0), {
        resourceClass: Novel,
        reference: resourceReference('novel-main', 'novel', 'novels'),
        name: 'Fixture Novel Main',
        cover: 'owned-fixture://covers/novel-main.jpg',
        format: 'EPUB',
      })
      expectSelection(memberAt(fixture, 1), {
        resourceClass: Novel,
        reference,
        name: 'Fixture Novel Attachment',
        cover: 'owned-fixture://covers/novel-attachment.jpg',
        format: 'TXT',
      })
      expectBoundaryCalls(fixture, reference, 'novels')
    } finally {
      fixture.cleanup()
    }
  })

  it('keeps same-id video and single-image rows separate by canonical type', async () => {
    const sharedId = 'shared-video-cover-id'
    const reference = resourceReference(sharedId, 'movie', 'videos')
    const group = makeGroup({
      id: 'hydration-shared-id-v3',
      pageId: 'videos',
      version: 3,
      displayName: 'Owned shared-id fixture',
      createdAt: '2026-10-07T03:01:00.000Z',
      updatedAt: '2026-10-07T03:02:00.000Z',
      members: [
        { id: 'shared-video-main-member', resourceType: 'video', resourceId: sharedId, role: 'main' },
        { id: 'shared-image-cover-member', resourceType: 'singleImage', resourceId: sharedId, role: 'cover' },
      ],
    })
    const fixture = createContextFixture(reference, group, [
      videoRow(sharedId, 'Fixture Shared Video', 'owned-fixture://videos/shared.mp4', 'owned-fixture://covers/shared-video.jpg'),
      singleImageRow(sharedId, 'Fixture Shared Cover', 'owned-fixture://images/shared-cover.png'),
    ])

    try {
      await flushPromises()
      expect(fixture.context.status.value).toBe('ready')
      expect(fixture.context.members.value.map((member) => member.memberId)).toEqual([
        'shared-video-main-member',
        'shared-image-cover-member',
      ])
      expect(fixture.context.members.value.map((member) => member.canonicalType)).toEqual(['video', 'singleImage'])
      expect(fixture.context.members.value.map((member) => member.isCurrent)).toEqual([true, false])
      expect(fixture.context.currentIndex.value).toBe(1)

      expectSelection(memberAt(fixture, 0), {
        resourceClass: Video,
        reference,
        name: 'Fixture Shared Video',
        cover: 'owned-fixture://covers/shared-video.jpg',
        format: 'MP4',
      })
      expectSelection(memberAt(fixture, 1), {
        resourceClass: SingleImage,
        reference: resourceReference(sharedId, 'single-image', 'videos'),
        name: 'Fixture Shared Cover',
        cover: 'owned-fixture://images/shared-cover.png',
        format: 'PNG',
      })
      expectBoundaryCalls(fixture, reference, 'videos')
    } finally {
      fixture.cleanup()
    }
  })

  it('preserves the existing video main, alternate-video, and image-cover control', async () => {
    const reference = resourceReference('video-alternate', 'video', 'videos')
    const group = makeGroup({
      id: 'hydration-video-control-v4',
      pageId: 'videos',
      version: 9,
      displayName: 'Owned video control fixture',
      createdAt: '2026-10-07T04:01:00.000Z',
      updatedAt: '2026-10-07T04:02:00.000Z',
      members: [
        { id: 'video-main-member', resourceType: 'video', resourceId: 'video-main', role: 'main' },
        { id: 'video-alternate-member', resourceType: 'video', resourceId: 'video-alternate', role: 'alternateVideo' },
        { id: 'video-cover-member', resourceType: 'singleImage', resourceId: 'video-cover', role: 'cover' },
      ],
    })
    const fixture = createContextFixture(reference, group, [
      videoRow('video-main', 'Fixture Video Main', 'owned-fixture://videos/main.mkv', 'owned-fixture://covers/video-main.jpg'),
      singleImageRow('video-cover', 'Fixture Video Cover', 'owned-fixture://images/video-cover.webp'),
      videoRow('video-alternate', 'Fixture Video Alternate', 'owned-fixture://videos/alternate.webm', 'owned-fixture://covers/video-alternate.jpg'),
    ])

    try {
      await flushPromises()
      expect(fixture.context.status.value).toBe('ready')
      expect(fixture.context.members.value.map((member) => member.memberId)).toEqual([
        'video-main-member',
        'video-alternate-member',
        'video-cover-member',
      ])
      expect(fixture.context.members.value.map((member) => member.isCurrent)).toEqual([false, true, false])
      expect(fixture.context.currentIndex.value).toBe(2)

      expectSelection(memberAt(fixture, 0), {
        resourceClass: Video,
        reference: resourceReference('video-main', 'movie', 'videos'),
        name: 'Fixture Video Main',
        cover: 'owned-fixture://covers/video-main.jpg',
        format: 'MKV',
      })
      expectSelection(memberAt(fixture, 1), {
        resourceClass: Video,
        reference,
        name: 'Fixture Video Alternate',
        cover: 'owned-fixture://covers/video-alternate.jpg',
        format: 'WEBM',
      })
      expectSelection(memberAt(fixture, 2), {
        resourceClass: SingleImage,
        reference: resourceReference('video-cover', 'singleImage', 'videos'),
        name: 'Fixture Video Cover',
        cover: 'owned-fixture://images/video-cover.webp',
        format: 'WEBP',
      })
      expectBoundaryCalls(fixture, reference, 'videos')
    } finally {
      fixture.cleanup()
    }
  })

  it('fails closed and hides row metadata when a video member resolves to an audio row with the same id', async () => {
    const reference = resourceReference('mismatched-audio-row', 'video', 'videos')
    const group = makeGroup({
      id: 'hydration-wrong-type-v5',
      pageId: 'videos',
      version: 5,
      displayName: 'Owned wrong-type fixture',
      createdAt: '2026-10-07T05:01:00.000Z',
      updatedAt: '2026-10-07T05:02:00.000Z',
      members: [
        { id: 'wrong-type-video-main-member', resourceType: 'video', resourceId: 'mismatched-audio-row', role: 'main' },
      ],
    })
    const fixture = createContextFixture(reference, group, [mismatchedAudioRow('mismatched-audio-row')])

    try {
      await flushPromises()
      expect(fixture.context.status.value).toBe('ready')
      expect(fixture.context.members.value).toHaveLength(1)
      const member = memberAt(fixture, 0)
      expect(member.canonicalType).toBe('video')
      expect(member.isCurrent).toBe(true)
      expect(fixture.context.currentIndex.value).toBe(1)
      expect(member.clickable).toBe(false)
      expect(member.selection).toBeNull()
      expect(member.name).toBe('')
      expect(member.cover).toBe('')
      expect(member.format).toBe('')
      expect(fixture.api.sqliteGetPageData).not.toHaveBeenCalled() // Invalid public DTO never authorizes hydration
    } finally {
      fixture.cleanup()
    }
  })
})
