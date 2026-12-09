import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import * as path from 'node:path'
import Database from 'better-sqlite3'
import type { MediaGroupData, MediaGroupMemberData } from '../types/MediaGroup'
import {
  getCompatibleRoles,
  getCompatibleRolesForAddMember,
  normalizeMediaResourceIdentity,
  resolveMediaPageId,
} from '../utils/mediaResourceIdentity'
import { createTempDir, type TempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)

interface MigrationModule {
  version: number
  name: string
  up(db: Database.Database): void
  validate?(db: Database.Database): void
}

const { runMigrations } = require('../../electron/database/migrations/migration-runner') as {
  runMigrations(
    db: Database.Database,
    options: { migrations: MigrationModule[]; backupDir: string },
  ): Promise<{ ok: boolean }>
}

const ALL_MIGRATIONS: MigrationModule[] = [
  require('../../electron/database/migrations/migrations/001-initial-baseline'),
  require('../../electron/database/migrations/migrations/002-resource-activity'),
  require('../../electron/database/migrations/migrations/003-resource-folders'),
  require('../../electron/database/migrations/migrations/004-category-registry'),
  require('../../electron/database/migrations/migrations/005-folder-parent-index'),
  require('../../electron/database/migrations/migrations/006-media-groups'),
]

type RepositoryFailure = { ok: false; code: string; message: string }
type RepositoryResult<T> = { ok: true; data: T } | RepositoryFailure
type PageId =
  | 'games'
  | 'software'
  | 'images'
  | 'single-image'
  | 'videos'
  | 'anime-series'
  | 'novels'
  | 'websites'
  | 'audio'
  | 'other'
type ResourceTable =
  | 'games'
  | 'manga'
  | 'audio'
  | 'novel'
  | 'video'
  | 'software'
  | 'website'
  | 'singleImage'
  | 'other'
  | 'videoFolder'
type PersistedRole = MediaGroupMemberData['role']

interface RepositoryApi {
  __setDbFactory(factory: () => Database.Database): void
  __resetDbFactory(): void
  createGroup(input: {
    pageId: string
    members: Array<{ resourceType: string; resourceId: string; role: string }>
    displayName?: string
  }): RepositoryResult<{ groupId: string }>
  getGroupById(groupId: string): RepositoryResult<MediaGroupData>
  listGroups(
    pageId: string,
    options?: { limit?: number; offset?: number },
  ): RepositoryResult<MediaGroupData[]>
  addMember(input: {
    groupId: string
    resourceType: string
    resourceId: string
    role: string
    sortOrder?: number
    expectedVersion: number
  }): RepositoryResult<string>
  changeMainResource(input: {
    groupId: string
    newMainMemberId: string
    expectedVersion: number
  }): RepositoryResult<void>
  mergeGroups(input: {
    sourceGroupIds: string[]
    targetGroupId: string
    expectedVersions: Record<string, number>
  }): RepositoryResult<void>
  splitGroup(input: {
    groupId: string
    memberIds: string[]
    newGroupMainMemberId: string
    originalReplacementMainMemberId?: string
    allowOriginalMainMissing?: boolean
    expectedVersion: number
  }): RepositoryResult<{ newGroupId: string }>
  dissolveGroup(input: { groupId: string; expectedVersion: number }): RepositoryResult<void>
  listUngroupedResourcesTx(
    db: Database.Database,
    pageId: string,
    options?: { limit?: number; offset?: number },
  ): Array<{ resourceType: string; resourceId: string }>
  listPageUngroupedResourcesTx(
    db: Database.Database,
    pageId: string,
    options?: { limit?: number; offset?: number },
  ): { data: Array<{ resourceType: string; resourceId: string }>; total: number }
}

const repo = require('../../electron/database/media-group-repository') as RepositoryApi

const PAGE_INDEX_TABLE: Record<PageId, string> = {
  games: 'games_page',
  software: 'software_page',
  images: 'images_page',
  'single-image': 'single_image_page',
  videos: 'videos_page',
  'anime-series': 'anime_series_page',
  novels: 'novels_page',
  websites: 'websites_page',
  audio: 'audio_page',
  other: 'other_page',
}

const FIXED_TIMESTAMP = '2026-01-01T00:00:00.000Z'
const FIXTURE_MARKER = 'media-group-cross-type-manual-contract-stage-a'

interface ResourceReference {
  tableName: ResourceTable
  resourceId: string
  pageId: PageId
}

interface SeedFixtureMember {
  memberId: string
  resourceType: string
  resourceId: string
  role: PersistedRole
  sortOrder: number
}

let tmp: TempDir | undefined
let dbPath: string

function openDb(): Database.Database {
  if (!tmp) throw new Error('Owned test database has not been initialized')
  return new Database(dbPath)
}

beforeEach(async () => {
  tmp = createTempDir()
  dbPath = path.join(tmp.path, 'test.db')
  const db = new Database(dbPath)
  try {
    const result = await runMigrations(db, {
      migrations: ALL_MIGRATIONS,
      backupDir: tmp.mkdir('backups'),
    })
    expect(result.ok).toBe(true)
  } finally {
    if (db.open) db.close()
  }
  repo.__setDbFactory(() => new Database(dbPath))
})

afterEach(() => {
  repo.__resetDbFactory()
  tmp?.cleanup()
  tmp = undefined
})

function withOwnedTransaction<T>(fn: (db: Database.Database) => T): T {
  const db = openDb()
  try {
    const apply = db.transaction(() => fn(db))
    return apply.immediate() as T
  } finally {
    if (db.open) db.close()
  }
}

function seedResource(
  db: Database.Database,
  tableName: ResourceTable,
  resourceId: string,
  resourceType: string,
  pageId: PageId,
  addedDate = FIXED_TIMESTAMP,
): ResourceReference {
  const jsonData = JSON.stringify({
    id: resourceId,
    resourceType,
    name: 'Owned fixture ' + resourceId,
    description: 'Owned test fixture only',
    resourcePath: 'owned-fixture://' + resourceId,
    storageBinding: null,
    addedDate,
    updatedAt: addedDate,
    tags: [],
    visitedSessions: [],
    fixtureMarker: FIXTURE_MARKER,
  })
  db.prepare(
    'INSERT INTO "' + tableName + '" (id, jsonData, timestamp, version) VALUES (?,?,?,?)',
  ).run(resourceId, jsonData, addedDate, null)
  db.prepare(
    'INSERT INTO "' + PAGE_INDEX_TABLE[pageId] + '" (id, resourceType, resourceId) VALUES (?,?,?)',
  ).run(pageId + '::' + resourceId, resourceType, resourceId)
  return { tableName, resourceId, pageId }
}

function seedCustomCategory(
  db: Database.Database,
  id: string,
  allowedResourceTypes: string[],
): void {
  db.prepare(
    'INSERT OR REPLACE INTO categories ' +
      '(id, kind, displayName, nameKey, icon, color, description, allowedResourceTypes, ' +
      'sortOrder, isHidden, version, createdAt, updatedAt) ' +
      'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
  ).run(
    id,
    'custom',
    'Owned fixture category',
    'fixture_' + id,
    '',
    '',
    '',
    JSON.stringify(allowedResourceTypes),
    99,
    0,
    0,
    FIXED_TIMESTAMP,
    FIXED_TIMESTAMP,
  )
}

function seedFixtureGroup(
  db: Database.Database,
  groupId: string,
  pageId: PageId,
  version: number,
  members: SeedFixtureMember[],
): void {
  db.prepare(
    'INSERT INTO media_groups ' +
      '(id, pageId, canonicalGroupKey, displayName, version, createdAt, updatedAt) ' +
      'VALUES (?,?,?,?,?,?,?)',
  ).run(
    groupId,
    pageId,
    pageId + '::owned-fixture::' + groupId,
    'Owned fixture ' + groupId,
    version,
    FIXED_TIMESTAMP,
    FIXED_TIMESTAMP,
  )
  for (const member of members) {
    db.prepare(
      'INSERT INTO media_group_members ' +
        '(id, groupId, resourceType, resourceId, role, sortOrder, addedAt, updatedAt) ' +
        'VALUES (?,?,?,?,?,?,?,?)',
    ).run(
      member.memberId,
      groupId,
      member.resourceType,
      member.resourceId,
      member.role,
      member.sortOrder,
      FIXED_TIMESTAMP,
      FIXED_TIMESTAMP,
    )
  }
}

function captureFixtureState(resources: ResourceReference[]) {
  const db = openDb()
  try {
    return {
      groups: db.prepare(
        'SELECT id, pageId, canonicalGroupKey, displayName, version, createdAt, updatedAt ' +
          'FROM media_groups ORDER BY id',
      ).all(),
      members: db.prepare(
        'SELECT id, groupId, resourceType, resourceId, role, sortOrder, addedAt, updatedAt ' +
          'FROM media_group_members ORDER BY groupId, sortOrder, id',
      ).all(),
      resources: resources.map((resource) => ({
        tableName: resource.tableName,
        resourceId: resource.resourceId,
        row: db.prepare(
          'SELECT id, jsonData, timestamp, version FROM "' + resource.tableName + '" WHERE id = ?',
        ).get(resource.resourceId) ?? null,
        pageRows: db.prepare(
          'SELECT id, resourceType, resourceId FROM "' +
            PAGE_INDEX_TABLE[resource.pageId] +
            '" WHERE resourceId = ? ORDER BY id',
        ).all(resource.resourceId),
      })),
    }
  } finally {
    if (db.open) db.close()
  }
}

function captureResourceFacts(resources: ResourceReference[]) {
  return captureFixtureState(resources).resources
}

function expectOk<T>(result: RepositoryResult<T>): T {
  if (result.ok === false) throw new Error('Expected repository success, received ' + result.code)
  return result.data
}

function expectRepositoryError<T>(
  result: RepositoryResult<T>,
  expectedCode: string,
): void {
  if (result.ok === true) throw new Error('Expected repository error ' + expectedCode + ', operation succeeded')
  expect(result.code).toBe(expectedCode)
}

function capturePublicProjection(groupIds: string[]) {
  return {
    groups: groupIds.map((groupId) => repo.getGroupById(groupId)),
    videoGroups: expectOk(repo.listGroups('videos', { limit: 100, offset: 0 })),
  }
}

function expectRejectedWithoutMutation<T>(
  action: () => RepositoryResult<T>,
  expectedCode: string,
  resources: ResourceReference[],
  existingGroupIds: string[] = [],
): void {
  const stateBefore = captureFixtureState(resources)
  const publicBefore = capturePublicProjection(existingGroupIds)
  expectRepositoryError(action(), expectedCode)
  expect(captureFixtureState(resources)).toEqual(stateBefore)
  expect(capturePublicProjection(existingGroupIds)).toEqual(publicBefore)
}

describe('MediaGroup manual cross-type contract Stage A', () => {
  it('creates a games-page group with a canonical game main and video, image, and other companions', () => {
    const resources = withOwnedTransaction((db) => [
      seedResource(db, 'games', 'game-main', 'game', 'games'),
      seedResource(db, 'video', 'game-trailer', 'video', 'videos'),
      seedResource(db, 'singleImage', 'game-cover', 'singleImage', 'single-image'),
      seedResource(db, 'other', 'game-guide', 'other', 'other'),
    ])
    const resourcesBefore = captureResourceFacts(resources)

    const created = expectOk(repo.createGroup({
      pageId: 'games',
      displayName: 'Owned game package',
      members: [
        { resourceType: 'game', resourceId: 'game-main', role: 'main' },
        { resourceType: 'video', resourceId: 'game-trailer', role: 'alternateVideo' },
        { resourceType: 'singleImage', resourceId: 'game-cover', role: 'cover' },
        { resourceType: 'other', resourceId: 'game-guide', role: 'attachment' },
      ],
    }))
    const group = expectOk(repo.getGroupById(created.groupId))

    expect(group.pageId).toBe('games')
    expect(group.displayName).toBe('Owned game package')
    expect(group.version).toBe(0)
    expect(group.hasMain).toBe(true)
    expect(group.members.filter((member) => member.role === 'main')).toHaveLength(1)
    expect(group.members.map((member) => ({
      resourceType: member.resourceType,
      role: member.role,
      sortOrder: member.sortOrder,
    }))).toEqual([
      { resourceType: 'games', role: 'main', sortOrder: 0 },
      { resourceType: 'video', role: 'alternateVideo', sortOrder: 1 },
      { resourceType: 'singleImage', role: 'cover', sortOrder: 2 },
      { resourceType: 'other', role: 'attachment', sortOrder: 3 },
    ])
    expect(captureResourceFacts(resources)).toEqual(resourcesBefore)
  })

  it('creates a novels-page group and adds a second novel as an attachment at the exact version', () => {
    const resources = withOwnedTransaction((db) => [
      seedResource(db, 'novel', 'novel-main', 'novel', 'novels'),
      seedResource(db, 'singleImage', 'novel-cover', 'singleImage', 'single-image'),
      seedResource(db, 'audio', 'novel-audio', 'audio', 'audio'),
      seedResource(db, 'novel', 'novel-companion', 'novel', 'novels'),
    ])
    const resourcesBefore = captureResourceFacts(resources)
    const created = expectOk(repo.createGroup({
      pageId: 'novels',
      displayName: 'Owned novel package',
      members: [
        { resourceType: 'novel', resourceId: 'novel-main', role: 'main' },
        { resourceType: 'singleImage', resourceId: 'novel-cover', role: 'cover' },
        { resourceType: 'audio', resourceId: 'novel-audio', role: 'audioTrack' },
      ],
    }))

    const addedMemberId = expectOk(repo.addMember({
      groupId: created.groupId,
      resourceType: 'novel',
      resourceId: 'novel-companion',
      role: 'attachment',
      sortOrder: 3,
      expectedVersion: 0,
    }))
    const group = expectOk(repo.getGroupById(created.groupId))

    expect(group.version).toBe(1)
    expect(group.members.map((member) => ({
      id: member.id,
      resourceType: member.resourceType,
      role: member.role,
      sortOrder: member.sortOrder,
    }))).toEqual([
      expect.objectContaining({ resourceType: 'novel', role: 'main', sortOrder: 0 }),
      expect.objectContaining({ resourceType: 'singleImage', role: 'cover', sortOrder: 1 }),
      expect.objectContaining({ resourceType: 'audio', role: 'audioTrack', sortOrder: 2 }),
      expect.objectContaining({
        id: addedMemberId,
        resourceType: 'novel',
        role: 'attachment',
        sortOrder: 3,
      }),
    ])
    expect(captureResourceFacts(resources)).toEqual(resourcesBefore)
  })

  it('allows image and GIF main resources only on their compatible owner pages', () => {
    withOwnedTransaction((db) => {
      seedResource(db, 'manga', 'image-owner-manga', 'manga', 'images')
      seedResource(db, 'singleImage', 'image-owner-companion', 'singleImage', 'single-image')
      seedResource(db, 'singleImage', 'gif-owner-main', 'singleImage', 'single-image')
      seedResource(db, 'singleImage', 'gif-owner-companion', 'singleImage', 'single-image')
    })

    const mangaGroup = expectOk(repo.createGroup({
      pageId: 'images',
      members: [
        { resourceType: 'manga', resourceId: 'image-owner-manga', role: 'main' },
        { resourceType: 'singleImage', resourceId: 'image-owner-companion', role: 'gallery' },
      ],
    }))
    expect(expectOk(repo.getGroupById(mangaGroup.groupId)).members.map(member => member.role))
      .toEqual(['main', 'gallery'])

    const gifGroup = expectOk(repo.createGroup({
      pageId: 'single-image',
      members: [
        { resourceType: 'singleImage', resourceId: 'gif-owner-main', role: 'main' },
        { resourceType: 'singleImage', resourceId: 'gif-owner-companion', role: 'gallery' },
      ],
    }))
    expect(expectOk(repo.getGroupById(gifGroup.groupId)).pageId).toBe('single-image')
  })

  it('applies system and custom main-page policy with stable errors and no writes on rejection', () => {
    const customGamesPage = 'custom-1000000000000-deadbeef'
    const customUnlimitedPage = 'custom-1000000000000-eeeeffff'
    const unknownCustomPage = 'custom-1000000000000-cafe1234'
    const resources = withOwnedTransaction((db) => {
      seedCustomCategory(db, customGamesPage, ['game'])
      seedCustomCategory(db, customUnlimitedPage, [])
      return [
        seedResource(db, 'games', 'policy-game-custom', 'game', 'games'),
        seedResource(db, 'other', 'policy-other-custom-game', 'other', 'other'),
        seedResource(db, 'games', 'policy-game-unlimited', 'games', 'games'),
        seedResource(db, 'novel', 'policy-novel-unlimited', 'novel', 'novels'),
        seedResource(db, 'video', 'policy-video-unlimited', 'video', 'videos'),
        seedResource(db, 'other', 'policy-other-unlimited-game', 'other', 'other'),
        seedResource(db, 'other', 'policy-other-unlimited-novel', 'other', 'other'),
        seedResource(db, 'other', 'policy-other-unlimited-video', 'other', 'other'),
        seedResource(db, 'games', 'policy-game-on-videos', 'game', 'games'),
        seedResource(db, 'novel', 'policy-novel-on-games', 'novel', 'novels'),
        seedResource(db, 'other', 'policy-other-page-error-1', 'other', 'other'),
        seedResource(db, 'other', 'policy-other-page-error-2', 'other', 'other'),
        seedResource(db, 'video', 'policy-video-page-error', 'video', 'videos'),
      ]
    })

    const customGameGroup = expectOk(repo.createGroup({
      pageId: customGamesPage,
      members: [
        { resourceType: 'game', resourceId: 'policy-game-custom', role: 'main' },
        { resourceType: 'other', resourceId: 'policy-other-custom-game', role: 'attachment' },
      ],
    }))
    expect(expectOk(repo.getGroupById(customGameGroup.groupId)).pageId).toBe(customGamesPage)

    const unlimitedGameGroup = expectOk(repo.createGroup({
      pageId: customUnlimitedPage,
      members: [
        { resourceType: 'games', resourceId: 'policy-game-unlimited', role: 'main' },
        { resourceType: 'other', resourceId: 'policy-other-unlimited-game', role: 'attachment' },
      ],
    }))
    const unlimitedNovelGroup = expectOk(repo.createGroup({
      pageId: customUnlimitedPage,
      members: [
        { resourceType: 'novel', resourceId: 'policy-novel-unlimited', role: 'main' },
        { resourceType: 'other', resourceId: 'policy-other-unlimited-novel', role: 'attachment' },
      ],
    }))
    const unlimitedVideoGroup = expectOk(repo.createGroup({
      pageId: customUnlimitedPage,
      members: [
        { resourceType: 'video', resourceId: 'policy-video-unlimited', role: 'main' },
        { resourceType: 'other', resourceId: 'policy-other-unlimited-video', role: 'attachment' },
      ],
    }))
    expect(expectOk(repo.getGroupById(unlimitedGameGroup.groupId)).members[0].resourceType).toBe('games')
    expect(expectOk(repo.getGroupById(unlimitedNovelGroup.groupId)).members[0].resourceType).toBe('novel')
    expect(expectOk(repo.getGroupById(unlimitedVideoGroup.groupId)).members[0].resourceType).toBe('video')

    expectRejectedWithoutMutation(() => repo.createGroup({
      pageId: 'videos',
      members: [
        { resourceType: 'game', resourceId: 'policy-game-on-videos', role: 'main' },
        { resourceType: 'other', resourceId: 'policy-other-page-error-1', role: 'attachment' },
      ],
    }), 'RESOURCE_TYPE_MISMATCH', resources)

    expectRejectedWithoutMutation(() => repo.createGroup({
      pageId: 'games',
      members: [
        { resourceType: 'novel', resourceId: 'policy-novel-on-games', role: 'main' },
        { resourceType: 'other', resourceId: 'policy-other-page-error-2', role: 'attachment' },
      ],
    }), 'RESOURCE_TYPE_MISMATCH', resources)

    expectRejectedWithoutMutation(() => repo.createGroup({
      pageId: unknownCustomPage,
      members: [
        { resourceType: 'video', resourceId: 'policy-video-page-error', role: 'main' },
        { resourceType: 'other', resourceId: 'policy-other-page-error-1', role: 'attachment' },
      ],
    }), 'INVALID_INPUT', resources)

    expectRejectedWithoutMutation(() => repo.createGroup({
      pageId: '../games',
      members: [
        { resourceType: 'video', resourceId: 'policy-video-page-error', role: 'main' },
        { resourceType: 'other', resourceId: 'policy-other-page-error-2', role: 'attachment' },
      ],
    }), 'INVALID_INPUT', resources)
  })

  it('changes a games-page main with one version increment and rejects wrong-page and stale requests atomically', () => {
    const resources = withOwnedTransaction((db) => {
      const refs = [
        seedResource(db, 'games', 'change-game-old', 'game', 'games'),
        seedResource(db, 'games', 'change-game-next', 'games', 'games'),
        seedResource(db, 'singleImage', 'change-cover', 'singleImage', 'single-image'),
        seedResource(db, 'video', 'change-video', 'video', 'videos'),
        seedResource(db, 'games', 'change-game-cas-old', 'games', 'games'),
        seedResource(db, 'games', 'change-game-cas-next', 'games', 'games'),
        seedResource(db, 'video', 'change-video-wrong-page', 'video', 'videos'),
      ]
      seedFixtureGroup(db, 'fixture-change-main', 'games', 4, [
        { memberId: 'change-old-main-member', resourceType: 'games', resourceId: 'change-game-old', role: 'main', sortOrder: 0 },
        { memberId: 'change-next-game-member', resourceType: 'games', resourceId: 'change-game-next', role: 'attachment', sortOrder: 1 },
        { memberId: 'change-cover-member', resourceType: 'singleImage', resourceId: 'change-cover', role: 'cover', sortOrder: 2 },
        { memberId: 'change-video-member', resourceType: 'video', resourceId: 'change-video', role: 'alternateVideo', sortOrder: 3 },
      ])
      seedFixtureGroup(db, 'fixture-change-main-rejections', 'games', 3, [
        { memberId: 'change-cas-old-main', resourceType: 'games', resourceId: 'change-game-cas-old', role: 'main', sortOrder: 0 },
        { memberId: 'change-cas-next-game', resourceType: 'games', resourceId: 'change-game-cas-next', role: 'attachment', sortOrder: 1 },
        { memberId: 'change-cas-video-member', resourceType: 'video', resourceId: 'change-video-wrong-page', role: 'alternateVideo', sortOrder: 2 },
      ])
      return refs
    })
    const resourcesBefore = captureResourceFacts(resources)

    expectOk(repo.changeMainResource({
      groupId: 'fixture-change-main',
      newMainMemberId: 'change-next-game-member',
      expectedVersion: 4,
    }))
    const changed = expectOk(repo.getGroupById('fixture-change-main'))
    expect(changed.version).toBe(5)
    expect(changed.members.filter((member) => member.role === 'main')).toHaveLength(1)
    expect(changed.members.find((member) => member.id === 'change-next-game-member')?.role).toBe('main')
    expect(changed.members.find((member) => member.id === 'change-old-main-member')?.role).toBe('attachment')
    expect(captureResourceFacts(resources)).toEqual(resourcesBefore)

    expectRejectedWithoutMutation(() => repo.changeMainResource({
      groupId: 'fixture-change-main-rejections',
      newMainMemberId: 'change-cas-video-member',
      expectedVersion: 3,
    }), 'RESOURCE_TYPE_MISMATCH', resources, ['fixture-change-main-rejections'])

    expectRejectedWithoutMutation(() => repo.changeMainResource({
      groupId: 'fixture-change-main-rejections',
      newMainMemberId: 'change-cas-next-game',
      expectedVersion: 2,
    }), 'VERSION_CONFLICT', resources, ['fixture-change-main-rejections'])
  })

  it('merges games-page groups while demoting a game main to attachment and preserving facts on bad CAS', () => {
    const resources = withOwnedTransaction((db) => {
      const refs = [
        seedResource(db, 'games', 'merge-target-game', 'games', 'games'),
        seedResource(db, 'novel', 'merge-target-novel', 'novel', 'novels'),
        seedResource(db, 'games', 'merge-source-game', 'game', 'games'),
        seedResource(db, 'other', 'merge-source-other', 'other', 'other'),
        seedResource(db, 'games', 'merge-cas-target-game', 'games', 'games'),
        seedResource(db, 'games', 'merge-cas-source-game', 'games', 'games'),
        seedResource(db, 'other', 'merge-cas-source-other', 'other', 'other'),
      ]
      seedFixtureGroup(db, 'fixture-merge-target', 'games', 8, [
        { memberId: 'merge-target-main', resourceType: 'games', resourceId: 'merge-target-game', role: 'main', sortOrder: 0 },
        { memberId: 'merge-target-novel-attachment', resourceType: 'novel', resourceId: 'merge-target-novel', role: 'attachment', sortOrder: 1 },
      ])
      seedFixtureGroup(db, 'fixture-merge-source', 'games', 3, [
        { memberId: 'merge-source-game-main', resourceType: 'games', resourceId: 'merge-source-game', role: 'main', sortOrder: 0 },
        { memberId: 'merge-source-other-attachment', resourceType: 'other', resourceId: 'merge-source-other', role: 'attachment', sortOrder: 1 },
      ])
      seedFixtureGroup(db, 'fixture-merge-cas-target', 'games', 5, [
        { memberId: 'merge-cas-target-main', resourceType: 'games', resourceId: 'merge-cas-target-game', role: 'main', sortOrder: 0 },
      ])
      seedFixtureGroup(db, 'fixture-merge-cas-source', 'games', 7, [
        { memberId: 'merge-cas-source-game-main', resourceType: 'games', resourceId: 'merge-cas-source-game', role: 'main', sortOrder: 0 },
        { memberId: 'merge-cas-source-attachment', resourceType: 'other', resourceId: 'merge-cas-source-other', role: 'attachment', sortOrder: 1 },
      ])
      return refs
    })
    const resourcesBefore = captureResourceFacts(resources)

    expectOk(repo.mergeGroups({
      sourceGroupIds: ['fixture-merge-source'],
      targetGroupId: 'fixture-merge-target',
      expectedVersions: {
        'fixture-merge-target': 8,
        'fixture-merge-source': 3,
      },
    }))
    const merged = expectOk(repo.getGroupById('fixture-merge-target'))
    expect(merged.version).toBe(9)
    expect(merged.members).toHaveLength(4)
    expect(merged.members.filter((member) => member.role === 'main')).toHaveLength(1)
    expect(merged.members.find((member) => member.id === 'merge-source-game-main')?.role).toBe('attachment')
    expect(merged.members.every((member) => member.groupId === 'fixture-merge-target')).toBe(true)
    expectRepositoryError(repo.getGroupById('fixture-merge-source'), 'GROUP_NOT_FOUND')

    const afterMerge = captureFixtureState(resources)
    expect(afterMerge.groups.map((group) => group.id)).toEqual([
      'fixture-merge-cas-source',
      'fixture-merge-cas-target',
      'fixture-merge-target',
    ])
    expect(afterMerge.members).toHaveLength(7)
    expect(captureResourceFacts(resources)).toEqual(resourcesBefore)

    expectRejectedWithoutMutation(() => repo.mergeGroups({
      sourceGroupIds: ['fixture-merge-cas-source'],
      targetGroupId: 'fixture-merge-cas-target',
      expectedVersions: {
        'fixture-merge-cas-target': 5,
        'fixture-merge-cas-source': 6,
      },
    }), 'VERSION_CONFLICT', resources, [
      'fixture-merge-cas-target',
      'fixture-merge-cas-source',
    ])
  })

  it('splits four game members with an explicit replacement main and dissolves only relationships', () => {
    const resources = withOwnedTransaction((db) => {
      const refs = [
        seedResource(db, 'games', 'split-game-1', 'games', 'games'),
        seedResource(db, 'games', 'split-game-2', 'games', 'games'),
        seedResource(db, 'games', 'split-game-3', 'games', 'games'),
        seedResource(db, 'games', 'split-game-4', 'games', 'games'),
        seedResource(db, 'games', 'split-bad-game-1', 'games', 'games'),
        seedResource(db, 'games', 'split-bad-game-2', 'games', 'games'),
        seedResource(db, 'novel', 'split-bad-novel', 'novel', 'novels'),
        seedResource(db, 'other', 'split-bad-other', 'other', 'other'),
      ]
      seedFixtureGroup(db, 'fixture-split-games', 'games', 10, [
        { memberId: 'split-game-1-main', resourceType: 'games', resourceId: 'split-game-1', role: 'main', sortOrder: 0 },
        { memberId: 'split-game-2-member', resourceType: 'games', resourceId: 'split-game-2', role: 'attachment', sortOrder: 1 },
        { memberId: 'split-game-3-member', resourceType: 'games', resourceId: 'split-game-3', role: 'attachment', sortOrder: 2 },
        { memberId: 'split-game-4-member', resourceType: 'games', resourceId: 'split-game-4', role: 'attachment', sortOrder: 3 },
      ])
      seedFixtureGroup(db, 'fixture-split-invalid-main', 'games', 6, [
        { memberId: 'split-bad-game-1-main', resourceType: 'games', resourceId: 'split-bad-game-1', role: 'main', sortOrder: 0 },
        { memberId: 'split-bad-game-2-member', resourceType: 'games', resourceId: 'split-bad-game-2', role: 'attachment', sortOrder: 1 },
        { memberId: 'split-bad-novel-member', resourceType: 'novel', resourceId: 'split-bad-novel', role: 'attachment', sortOrder: 2 },
        { memberId: 'split-bad-other-member', resourceType: 'other', resourceId: 'split-bad-other', role: 'attachment', sortOrder: 3 },
      ])
      return refs
    })
    const resourcesBefore = captureResourceFacts(resources)

    const split = expectOk(repo.splitGroup({
      groupId: 'fixture-split-games',
      memberIds: ['split-game-1-main', 'split-game-2-member'],
      newGroupMainMemberId: 'split-game-2-member',
      originalReplacementMainMemberId: 'split-game-3-member',
      expectedVersion: 10,
    }))
    const original = expectOk(repo.getGroupById('fixture-split-games'))
    const created = expectOk(repo.getGroupById(split.newGroupId))
    expect(original.version).toBe(11)
    expect(created.version).toBe(0)
    expect(original.members.filter((member) => member.role === 'main')).toHaveLength(1)
    expect(created.members.filter((member) => member.role === 'main')).toHaveLength(1)
    expect(original.members.find((member) => member.id === 'split-game-3-member')?.role).toBe('main')
    expect(created.members.find((member) => member.id === 'split-game-2-member')?.role).toBe('main')
    expect(created.members.find((member) => member.id === 'split-game-1-main')?.role).toBe('attachment')
    expect(original.members.length + created.members.length).toBe(4)

    expectOk(repo.dissolveGroup({ groupId: split.newGroupId, expectedVersion: 0 }))
    expectRepositoryError(repo.getGroupById(split.newGroupId), 'GROUP_NOT_FOUND')
    const remaining = expectOk(repo.getGroupById('fixture-split-games'))
    expect(remaining.version).toBe(11)
    expect(remaining.members.map((member) => ({
      resourceType: member.resourceType,
      resourceId: member.resourceId,
      role: member.role,
    }))).toEqual([
      { resourceType: 'games', resourceId: 'split-game-3', role: 'main' },
      { resourceType: 'games', resourceId: 'split-game-4', role: 'attachment' },
    ])
    const afterDissolve = captureFixtureState(resources)
    expect(afterDissolve.groups.map((group) => group.id)).toEqual([
      'fixture-split-games',
      'fixture-split-invalid-main',
    ])
    expect(afterDissolve.members).toHaveLength(6)
    expect(captureResourceFacts(resources)).toEqual(resourcesBefore)

    expectRejectedWithoutMutation(() => repo.splitGroup({
      groupId: 'fixture-split-invalid-main',
      memberIds: ['split-bad-novel-member', 'split-bad-other-member'],
      newGroupMainMemberId: 'split-bad-novel-member',
      expectedVersion: 6,
    }), 'RESOURCE_TYPE_MISMATCH', resources, ['fixture-split-invalid-main'])
  })

  it('lists cross-type ungrouped candidates in stable pages with identity-only DTOs', () => {
    const resources = withOwnedTransaction((db) => {
      const refs = [
        seedResource(db, 'games', 'list-game-free', 'game', 'games', '2026-10-07T07:00:00.000Z'),
        seedResource(db, 'novel', 'list-novel-free', 'novel', 'novels', '2026-10-06T07:00:00.000Z'),
        seedResource(db, 'video', 'list-video-free', 'video', 'videos', '2026-10-05T07:00:00.000Z'),
        seedResource(db, 'singleImage', 'list-single-image-free', 'singleImage', 'single-image', '2026-10-04T07:00:00.000Z'),
        seedResource(db, 'manga', 'list-manga-free', 'manga', 'images', '2026-10-03T07:00:00.000Z'),
        seedResource(db, 'audio', 'list-audio-free', 'audio', 'audio', '2026-10-02T07:00:00.000Z'),
        seedResource(db, 'other', 'list-other-free', 'other', 'other', '2026-10-01T07:00:00.000Z'),
        seedResource(db, 'games', 'list-game-grouped', 'games', 'games', '2026-10-09T07:00:00.000Z'),
        seedResource(db, 'other', 'list-other-grouped', 'other', 'other', '2026-10-08T07:00:00.000Z'),
        seedResource(db, 'videoFolder', 'list-container', 'videoFolder', 'anime-series', '2026-10-11T07:00:00.000Z'),
        seedResource(db, 'games', 'list-wrong-table-json', 'novel', 'games', '2026-10-12T07:00:00.000Z'),
      ]
      seedFixtureGroup(db, 'fixture-list-grouped', 'games', 0, [
        { memberId: 'list-grouped-game-main', resourceType: 'games', resourceId: 'list-game-grouped', role: 'main', sortOrder: 0 },
        { memberId: 'list-grouped-other-attachment', resourceType: 'other', resourceId: 'list-other-grouped', role: 'attachment', sortOrder: 1 },
      ])
      return refs
    })
    const stateBefore = captureFixtureState(resources)

    const firstPage = withOwnedTransaction((db) =>
      repo.listUngroupedResourcesTx(db, 'games', { limit: 3, offset: 0 }),
    )
    const secondPage = withOwnedTransaction((db) =>
      repo.listUngroupedResourcesTx(db, 'games', { limit: 3, offset: 3 }),
    )
    const thirdPage = withOwnedTransaction((db) =>
      repo.listUngroupedResourcesTx(db, 'games', { limit: 3, offset: 6 }),
    )
    const expected = [
      { resourceType: 'games', resourceId: 'list-game-free' },
      { resourceType: 'novel', resourceId: 'list-novel-free' },
      { resourceType: 'video', resourceId: 'list-video-free' },
      { resourceType: 'singleImage', resourceId: 'list-single-image-free' },
      { resourceType: 'manga', resourceId: 'list-manga-free' },
      { resourceType: 'audio', resourceId: 'list-audio-free' },
      { resourceType: 'other', resourceId: 'list-other-free' },
    ]
    const allPages = [...firstPage, ...secondPage, ...thirdPage]
    expect(firstPage).toEqual(expected.slice(0, 3))
    expect(secondPage).toEqual(expected.slice(3, 6))
    expect(thirdPage).toEqual(expected.slice(6, 9))
    expect(allPages).toEqual(expected)
    expect(new Set(allPages.map((item) => item.resourceType + '::' + item.resourceId)).size)
      .toBe(expected.length)
    expect(firstPage.every((item) =>
      Object.keys(item).sort().join(',') === 'resourceId,resourceType',
    )).toBe(true)
    expect(captureFixtureState(resources)).toEqual(stateBefore)

    const beforeInvalidPage = captureFixtureState(resources)
    expect(() => withOwnedTransaction((db) =>
      repo.listUngroupedResourcesTx(db, 'custom-1000000000000-cafe1234', { limit: 10, offset: 0 }),
    )).toThrow('INVALID_INPUT')
    expect(captureFixtureState(resources)).toEqual(beforeInvalidPage)
  })

  it('provides a page-only ungrouped projection with an exact count while attachment candidates stay cross-type', () => {
    withOwnedTransaction((db) => {
      seedResource(db, 'video', 'page-video-b', 'video', 'videos', '2026-10-05T07:00:00.000Z')
      seedResource(db, 'video', 'page-video-a', 'movie', 'videos', '2026-10-05T07:00:00.000Z')
      seedResource(db, 'novel', 'page-novel', 'novel', 'novels', '2026-10-08T07:00:00.000Z')
      seedResource(db, 'singleImage', 'page-image', 'singleImage', 'single-image', '2026-10-09T07:00:00.000Z')
      seedResource(db, 'games', 'page-game', 'game', 'games', '2026-10-10T07:00:00.000Z')
    })

    const firstPage = withOwnedTransaction((db) =>
      repo.listPageUngroupedResourcesTx(db, 'videos', { limit: 1, offset: 0 }),
    )
    const secondPage = withOwnedTransaction((db) =>
      repo.listPageUngroupedResourcesTx(db, 'videos', { limit: 1, offset: 1 }),
    )
    const outOfRange = withOwnedTransaction((db) =>
      repo.listPageUngroupedResourcesTx(db, 'videos', { limit: 1, offset: 2 }),
    )
    expect(firstPage).toEqual({
      data: [{ resourceType: 'video', resourceId: 'page-video-a' }],
      total: 2,
    })
    expect(secondPage).toEqual({
      data: [{ resourceType: 'video', resourceId: 'page-video-b' }],
      total: 2,
    })
    expect(outOfRange).toEqual({ data: [], total: 2 })

    const attachmentCandidates = withOwnedTransaction((db) =>
      repo.listUngroupedResourcesTx(db, 'videos', { limit: 10, offset: 0 }),
    )
    expect(attachmentCandidates.map((candidate) => candidate.resourceType)).toEqual([
      'games', 'singleImage', 'novel', 'video', 'video',
    ])
  })

  it('uses the current custom-category main identities while excluding cross-type attachments', () => {
    const customId = 'custom-1700000000000-cafe1234'
    withOwnedTransaction((db) => {
      seedCustomCategory(db, customId, ['video', 'novel', 'singleImage'])
      seedResource(db, 'video', 'custom-page-video', 'video', 'videos', '2026-10-05T07:00:00.000Z')
      seedResource(db, 'novel', 'custom-page-novel', 'novel', 'novels', '2026-10-06T07:00:00.000Z')
      seedResource(db, 'singleImage', 'custom-page-image', 'singleImage', 'single-image', '2026-10-07T07:00:00.000Z')
      const addCategoryMember = db.prepare(
        'INSERT INTO category_members (categoryId, resourceType, resourceId, addedAt) VALUES (?,?,?,?)',
      )
      addCategoryMember.run(customId, 'video', 'custom-page-video', FIXED_TIMESTAMP)
      addCategoryMember.run(customId, 'novel', 'custom-page-novel', FIXED_TIMESTAMP)
    })
    const result = withOwnedTransaction((db) =>
      repo.listPageUngroupedResourcesTx(db, customId, { limit: 10, offset: 0 }),
    )
    expect(result.total).toBe(2)
    expect(result.data).toEqual([
      { resourceType: 'novel', resourceId: 'custom-page-novel' },
      { resourceType: 'video', resourceId: 'custom-page-video' },
    ])
  })

  it('uses indexed page membership for both system aliases and custom category members before count and pagination', () => {
    const customId = 'custom-1700000000001-cafe1234'
    withOwnedTransaction((db) => {
      // The video page has a legacy movie row only; a video alias row on games_page
      // must remain globally available as an attachment but cannot leak into this page.
      seedResource(db, 'video', 'inside-video', 'movie', 'videos', '2026-10-05T07:00:00.000Z')
      seedResource(db, 'video', 'elsewhere-video', 'videos', 'games', '2026-10-09T07:00:00.000Z')

      seedCustomCategory(db, customId, ['games', 'novel', 'singleImage'])
      seedResource(db, 'games', 'category-game-member', 'game', 'games', '2026-10-06T07:00:00.000Z')
      seedResource(db, 'games', 'category-game-elsewhere', 'games', 'games', '2026-10-08T07:00:00.000Z')
      seedResource(db, 'novel', 'category-novel-not-added', 'novel', 'novels', '2026-10-10T07:00:00.000Z')
      db.prepare(
        'INSERT INTO category_members (categoryId, resourceType, resourceId, addedAt) VALUES (?,?,?,?)',
      ).run(customId, 'game', 'category-game-member', FIXED_TIMESTAMP)
    })

    const systemFirst = withOwnedTransaction((db) =>
      repo.listPageUngroupedResourcesTx(db, 'videos', { limit: 1, offset: 0 }),
    )
    const systemOutOfRange = withOwnedTransaction((db) =>
      repo.listPageUngroupedResourcesTx(db, 'videos', { limit: 1, offset: 1 }),
    )
    expect(systemFirst).toEqual({ data: [{ resourceType: 'video', resourceId: 'inside-video' }], total: 1 })
    expect(systemOutOfRange).toEqual({ data: [], total: 1 })

    const customFirst = withOwnedTransaction((db) =>
      repo.listPageUngroupedResourcesTx(db, customId, { limit: 1, offset: 0 }),
    )
    const customOutOfRange = withOwnedTransaction((db) =>
      repo.listPageUngroupedResourcesTx(db, customId, { limit: 1, offset: 1 }),
    )
    expect(customFirst).toEqual({ data: [{ resourceType: 'games', resourceId: 'category-game-member' }], total: 1 })
    expect(customOutOfRange).toEqual({ data: [], total: 1 })

    const allGlobalCandidates = withOwnedTransaction((db) =>
      repo.listUngroupedResourcesTx(db, 'videos', { limit: 100, offset: 0 }),
    )
    expect(allGlobalCandidates).toContainEqual({ resourceType: 'video', resourceId: 'elsewhere-video' })
    expect(allGlobalCandidates).toContainEqual({ resourceType: 'games', resourceId: 'category-game-elsewhere' })
    expect(allGlobalCandidates).toContainEqual({ resourceType: 'novel', resourceId: 'category-novel-not-added' })
    expect(allGlobalCandidates).toContainEqual({ resourceType: 'games', resourceId: 'category-game-member' })
  })

  it('exposes game and novel renderer roles while preserving existing role and page mappings', () => {
    expect(normalizeMediaResourceIdentity('game')).toBe('games')
    expect(normalizeMediaResourceIdentity('novel')).toBe('novel')
    expect(getCompatibleRoles('games')).toEqual(['main', 'attachment'])
    expect(getCompatibleRolesForAddMember('games')).toEqual(['attachment'])
    expect(getCompatibleRoles('novel')).toEqual(['main', 'attachment'])
    expect(getCompatibleRolesForAddMember('novel')).toEqual(['attachment'])

    expect(getCompatibleRoles('video')).toEqual(['main', 'alternateVideo'])
    expect(getCompatibleRolesForAddMember('video')).toEqual(['alternateVideo'])
    expect(getCompatibleRoles('singleImage')).toEqual(['main', 'cover', 'gallery'])
    expect(getCompatibleRolesForAddMember('singleImage')).toEqual(['cover', 'gallery'])
    expect(getCompatibleRoles('manga')).toEqual(['main', 'cover', 'gallery'])
    expect(getCompatibleRolesForAddMember('manga')).toEqual(['cover', 'gallery'])
    expect(getCompatibleRoles('audio')).toEqual(['audioTrack'])
    expect(getCompatibleRolesForAddMember('audio')).toEqual(['audioTrack'])
    expect(getCompatibleRoles('other')).toEqual(['subtitle', 'attachment'])
    expect(getCompatibleRolesForAddMember('other')).toEqual(['subtitle', 'attachment'])
    expect(getCompatibleRoles('videoFolder')).toEqual([])
    expect(getCompatibleRolesForAddMember('videoFolder')).toEqual([])
    expect(getCompatibleRoles('audioFolder')).toEqual([])
    expect(getCompatibleRolesForAddMember('audioFolder')).toEqual([])
    expect(getCompatibleRoles('unknown')).toEqual([])
    expect(getCompatibleRolesForAddMember('unknown')).toEqual([])

    expect(resolveMediaPageId('games')).toBe('games')
    expect(resolveMediaPageId('novel')).toBe('novels')
    expect(resolveMediaPageId('video')).toBe('videos')
  })

  it('retains video main demotion and rejects duplicate, unknown, container, forged, and invalid-role inputs atomically', () => {
    const resources = withOwnedTransaction((db) => [
      seedResource(db, 'video', 'video-main-original', 'video', 'videos'),
      seedResource(db, 'video', 'video-main-next', 'video', 'videos'),
      seedResource(db, 'video', 'video-duplicate-new-main', 'video', 'videos'),
      seedResource(db, 'video', 'video-unknown-main', 'video', 'videos'),
      seedResource(db, 'video', 'video-container-main', 'video', 'videos'),
      seedResource(db, 'video', 'video-forged-main', 'video', 'videos'),
      seedResource(db, 'video', 'video-invalid-role-main', 'video', 'videos'),
      seedResource(db, 'video', 'video-invalid-role-member', 'video', 'videos'),
      seedResource(db, 'videoFolder', 'video-container-member', 'videoFolder', 'anime-series'),
      seedResource(db, 'games', 'video-forged-table-json', 'novel', 'games'),
    ])

    const created = expectOk(repo.createGroup({
      pageId: 'videos',
      members: [
        { resourceType: 'video', resourceId: 'video-main-original', role: 'main' },
        { resourceType: 'video', resourceId: 'video-main-next', role: 'alternateVideo' },
      ],
    }))
    const beforeChange = captureResourceFacts(resources)
    const initialGroup = expectOk(repo.getGroupById(created.groupId))
    const nextMain = initialGroup.members.find((member) => member.resourceId === 'video-main-next')
    if (!nextMain) throw new Error('Owned fixture is missing its alternate video member')
    expectOk(repo.changeMainResource({
      groupId: created.groupId,
      newMainMemberId: nextMain.id,
      expectedVersion: 0,
    }))
    const changed = expectOk(repo.getGroupById(created.groupId))
    expect(changed.version).toBe(1)
    expect(changed.members.find((member) => member.resourceId === 'video-main-original')?.role)
      .toBe('alternateVideo')
    expect(changed.members.find((member) => member.resourceId === 'video-main-next')?.role).toBe('main')
    expect(captureResourceFacts(resources)).toEqual(beforeChange)

    expectRejectedWithoutMutation(() => repo.createGroup({
      pageId: 'videos',
      members: [
        { resourceType: 'video', resourceId: 'video-duplicate-new-main', role: 'main' },
        { resourceType: 'video', resourceId: 'video-main-next', role: 'alternateVideo' },
      ],
    }), 'RESOURCE_ALREADY_GROUPED', resources, [created.groupId])

    expectRejectedWithoutMutation(() => repo.createGroup({
      pageId: 'videos',
      members: [
        { resourceType: 'video', resourceId: 'video-unknown-main', role: 'main' },
        { resourceType: 'not-a-resource-type', resourceId: 'unknown-resource-id', role: 'attachment' },
      ],
    }), 'INVALID_RESOURCE_TYPE', resources, [created.groupId])

    expectRejectedWithoutMutation(() => repo.createGroup({
      pageId: 'videos',
      members: [
        { resourceType: 'video', resourceId: 'video-container-main', role: 'main' },
        { resourceType: 'videoFolder', resourceId: 'video-container-member', role: 'attachment' },
      ],
    }), 'ROLE_TYPE_INCOMPATIBLE', resources, [created.groupId])

    expectRejectedWithoutMutation(() => repo.createGroup({
      pageId: 'videos',
      members: [
        { resourceType: 'video', resourceId: 'video-forged-main', role: 'main' },
        { resourceType: 'games', resourceId: 'video-forged-table-json', role: 'attachment' },
      ],
    }), 'RESOURCE_TYPE_MISMATCH', resources, [created.groupId])

    expectRejectedWithoutMutation(() => repo.createGroup({
      pageId: 'videos',
      members: [
        { resourceType: 'video', resourceId: 'video-invalid-role-main', role: 'main' },
        { resourceType: 'video', resourceId: 'video-invalid-role-member', role: 'not-a-persisted-role' },
      ],
    }), 'INVALID_ROLE', resources, [created.groupId])
  })
})
