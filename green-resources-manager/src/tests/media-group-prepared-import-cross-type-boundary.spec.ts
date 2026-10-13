import { afterEach, describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import * as path from 'node:path'
import Database from 'better-sqlite3'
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

type PreparedIdentity = 'video' | 'singleImage' | 'games' | 'novel'

interface PreparedImportPayload {
  tableName?: string
  resourceType?: PreparedIdentity
  resourceId?: string
  name?: string
  resourcePath?: string
  storageBinding?: null
  role: string
  tags?: string[]
  existingReference?: { resourceType: PreparedIdentity; resourceId: string }
}

interface PreparedImportGroup {
  groupId: string
  displayName: string
  canonicalGroupKey: string
  memberPayloadIndices: number[]
}

interface MediaGroupRepository {
  applyPreparedImportTx(
    db: Database.Database,
    preparedPayloads: PreparedImportPayload[],
    preparedGroups: PreparedImportGroup[],
    pageId: string,
  ): string[]
}

const repo = require('../../electron/database/media-group-repository') as MediaGroupRepository

const CUSTOM_UNLIMITED_PAGE = 'custom-1800000000000-a11ce001'
const CUSTOM_GAMES_ONLY_PAGE = 'custom-1800000000000-a11ce002'
const FIXED_TIMESTAMP = '2026-01-01T00:00:00.000Z'

const RESOURCE_TABLE_BY_IDENTITY: Record<PreparedIdentity, string> = {
  video: 'video',
  singleImage: 'singleImage',
  games: 'games',
  novel: 'novel',
}

const PAGE_INDEX_TABLE: Record<'video' | 'games' | 'novel', string> = {
  video: 'videos_page',
  games: 'games_page',
  novel: 'novels_page',
}

const ROLLBACK_SNAPSHOT_TABLES = [
  'video',
  'games',
  'novel',
  'singleImage',
  'other',
  'media_groups',
  'media_group_members',
  'categories',
  'category_members',
] as const

const ownedTempDirs: TempDir[] = []

afterEach(() => {
  for (const temp of ownedTempDirs.splice(0)) temp.cleanup()
})

async function withOwnedDatabase<T>(run: (db: Database.Database) => T): Promise<T> {
  const temp = createTempDir()
  ownedTempDirs.push(temp)
  const dbPath = path.join(temp.path, 'test.db')
  const migrationDb = new Database(dbPath)
  try {
    const result = await runMigrations(migrationDb, {
      migrations: ALL_MIGRATIONS,
      backupDir: temp.mkdir('backups'),
    })
    expect(result.ok).toBe(true)
  } finally {
    if (migrationDb.open) migrationDb.close()
  }
  const db = new Database(dbPath)
  try {
    return run(db)
  } finally {
    if (db.open) db.close()
  }
}

function withPreparedImportTransaction(
  db: Database.Database,
  payloads: PreparedImportPayload[],
  groups: PreparedImportGroup[],
  pageId: string,
): string[] {
  const apply = db.transaction(() => repo.applyPreparedImportTx(db, payloads, groups, pageId))
  return apply.immediate() as string[]
}

function makeNewPayload(
  resourceType: PreparedIdentity,
  resourceId: string,
  role: string,
): PreparedImportPayload {
  return {
    tableName: RESOURCE_TABLE_BY_IDENTITY[resourceType],
    resourceType,
    resourceId,
    name: 'Owned prepared fixture ' + resourceId,
    resourcePath: 'owned-fixture://' + resourceId,
    storageBinding: null,
    role,
    tags: [],
  }
}

function makeExistingReferencePayload(
  resourceType: 'games' | 'novel',
  resourceId: string,
  role: string,
): PreparedImportPayload {
  return {
    existingReference: { resourceType, resourceId },
    role,
  }
}

function makeGroup(groupId: string, memberPayloadIndices: number[]): PreparedImportGroup {
  return {
    groupId,
    displayName: 'Owned prepared fixture group',
    canonicalGroupKey: 'owned-prepared-fixture::' + groupId,
    memberPayloadIndices,
  }
}

function seedExistingResource(
  db: Database.Database,
  resourceType: 'games' | 'novel',
  resourceId: string,
): void {
  const tableName = RESOURCE_TABLE_BY_IDENTITY[resourceType]
  const jsonData = JSON.stringify({
    id: resourceId,
    resourceType,
    name: 'Owned existing fixture ' + resourceId,
    description: 'Owned test fixture only',
    resourcePath: 'owned-fixture://' + resourceId,
    storageBinding: null,
    addedDate: FIXED_TIMESTAMP,
    updatedAt: FIXED_TIMESTAMP,
    tags: [],
    visitedSessions: [],
  })
  db.prepare(
    'INSERT INTO "' + tableName + '" (id, jsonData, timestamp, version) VALUES (?,?,?,?)',
  ).run(resourceId, jsonData, FIXED_TIMESTAMP, null)
  const pageTable = PAGE_INDEX_TABLE[resourceType === 'games' ? 'games' : 'novel']
  db.prepare(
    'INSERT INTO "' + pageTable + '" (id, resourceType, resourceId) VALUES (?,?,?)',
  ).run('owned-fixture::' + resourceId, resourceType, resourceId)
}

function seedCustomCategory(
  db: Database.Database,
  categoryId: string,
  allowedResourceTypes: string[],
): void {
  db.prepare(
    'INSERT INTO categories ' +
      '(id, kind, displayName, nameKey, icon, color, description, allowedResourceTypes, ' +
      'sortOrder, isHidden, version, createdAt, updatedAt) ' +
      'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
  ).run(
    categoryId,
    'custom',
    'Owned prepared fixture category',
    'fixture_' + categoryId,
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

function captureRollbackSnapshot(db: Database.Database): Record<string, unknown[]> {
  const snapshot: Record<string, unknown[]> = {}
  for (const tableName of ROLLBACK_SNAPSHOT_TABLES) {
    snapshot[tableName] = db.prepare(
      'SELECT * FROM "' + tableName + '" ORDER BY rowid',
    ).all()
  }
  snapshot.__tableSchema = db.prepare(
    "SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY name",
  ).all()
  const pageTables = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name GLOB '*_page' ORDER BY name",
  ).all() as Array<{ name: string }>
  snapshot.__pageIndexes = pageTables.map(({ name }) => ({
    name,
    rows: db.prepare('SELECT * FROM "' + name + '" ORDER BY rowid').all(),
  }))
  return snapshot
}

function expectBizCode(run: () => unknown, expectedCode: string): void {
  let caught: unknown
  try {
    run()
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(Error)
  if (!(caught instanceof Error)) throw new Error('Expected repository business error')
  expect((caught as Error & { bizCode?: string }).bizCode).toBe(expectedCode)
}

function expectPreparedRejectionAndRollback(
  db: Database.Database,
  pageId: string,
  payloads: PreparedImportPayload[],
  groups: PreparedImportGroup[],
  expectedCode: string,
): void {
  const before = captureRollbackSnapshot(db)
  expectBizCode(
    () => withPreparedImportTransaction(db, payloads, groups, pageId),
    expectedCode,
  )
  expect(captureRollbackSnapshot(db)).toEqual(before)
}

describe('MediaGroup prepared-import cross-type boundary', () => {
  it('keeps the prepared video main and cover import working with exact indices', () =>
    withOwnedDatabase(db => {
      const groupId = 'mg_owned_prepared_video_control'
      const groupIds = withPreparedImportTransaction(
        db,
        [
          makeNewPayload('video', 'video_control_main', 'main'),
          makeNewPayload('singleImage', 'video_control_cover', 'cover'),
        ],
        [makeGroup(groupId, [0, 1])],
        'videos',
      )

      expect(groupIds).toEqual([groupId])
      expect(db.prepare(
        'SELECT id, pageId, version FROM media_groups WHERE id = ?',
      ).get(groupId)).toEqual({ id: groupId, pageId: 'videos', version: 0 })
      expect(db.prepare(
        'SELECT resourceType, resourceId, role, sortOrder FROM media_group_members ' +
          'WHERE groupId = ? ORDER BY sortOrder',
      ).all(groupId)).toEqual([
        { resourceType: 'video', resourceId: 'video_control_main', role: 'main', sortOrder: 0 },
        { resourceType: 'singleImage', resourceId: 'video_control_cover', role: 'cover', sortOrder: 1 },
      ])
      expect(db.prepare(
        'SELECT resourceType, resourceId FROM videos_page WHERE resourceId = ?',
      ).all('video_control_main')).toEqual([
        { resourceType: 'video', resourceId: 'video_control_main' },
      ])
      expect(db.prepare(
        'SELECT resourceType, resourceId FROM single_image_page WHERE resourceId = ?',
      ).all('video_control_cover')).toEqual([
        { resourceType: 'singleImage', resourceId: 'video_control_cover' },
      ])
      expect(db.prepare(
        'SELECT id FROM videos_page WHERE resourceId = ?',
      ).all('video_control_cover')).toEqual([])

      const storedVideoRow = db.prepare(
        'SELECT jsonData FROM video WHERE id = ?',
      ).get('video_control_main') as { jsonData: string }
      const storedVideo = JSON.parse(storedVideoRow.jsonData) as Record<string, unknown>
      expect(storedVideo.storageBinding).toBeNull()
      expect(storedVideo).not.toHaveProperty('resolvedPath')
    }))

  it('rejects games as a prepared main on video and unlimited custom pages', async () => {
    await withOwnedDatabase(db => {
      expectPreparedRejectionAndRollback(
        db,
        'videos',
        [
          makeNewPayload('games', 'game_main_new_rejected', 'main'),
          makeNewPayload('video', 'game_main_new_video_alt', 'alternateVideo'),
        ],
        [makeGroup('mg_game_main_new_rejected', [0, 1])],
        'ROLE_TYPE_INCOMPATIBLE',
      )
    })
    await withOwnedDatabase(db => {
      seedCustomCategory(db, CUSTOM_UNLIMITED_PAGE, [])
      seedExistingResource(db, 'games', 'game_main_existing_rejected')
      expectPreparedRejectionAndRollback(
        db,
        CUSTOM_UNLIMITED_PAGE,
        [
          makeExistingReferencePayload('games', 'game_main_existing_rejected', 'main'),
          makeNewPayload('video', 'game_main_existing_video_alt', 'alternateVideo'),
        ],
        [makeGroup('mg_game_main_existing_rejected', [0, 1])],
        'ROLE_TYPE_INCOMPATIBLE',
      )
    })
  })

  it('rejects novel as a prepared main on video and unlimited custom pages', async () => {
    await withOwnedDatabase(db => {
      seedCustomCategory(db, CUSTOM_UNLIMITED_PAGE, [])
      expectPreparedRejectionAndRollback(
        db,
        CUSTOM_UNLIMITED_PAGE,
        [
          makeNewPayload('novel', 'novel_main_new_rejected', 'main'),
          makeNewPayload('video', 'novel_main_new_video_alt', 'alternateVideo'),
        ],
        [makeGroup('mg_novel_main_new_rejected', [0, 1])],
        'ROLE_TYPE_INCOMPATIBLE',
      )
    })
    await withOwnedDatabase(db => {
      seedExistingResource(db, 'novel', 'novel_main_existing_rejected')
      expectPreparedRejectionAndRollback(
        db,
        'videos',
        [
          makeExistingReferencePayload('novel', 'novel_main_existing_rejected', 'main'),
          makeNewPayload('video', 'novel_main_existing_video_alt', 'alternateVideo'),
        ],
        [makeGroup('mg_novel_main_existing_rejected', [0, 1])],
        'ROLE_TYPE_INCOMPATIBLE',
      )
    })
  })

  it('rejects games as a prepared attachment for new and existing resources', async () => {
    await withOwnedDatabase(db => {
      expectPreparedRejectionAndRollback(
        db,
        'videos',
        [
          makeNewPayload('video', 'game_attachment_new_video_main', 'main'),
          makeNewPayload('games', 'game_attachment_new_rejected', 'attachment'),
        ],
        [makeGroup('mg_game_attachment_new_rejected', [0, 1])],
        'ROLE_TYPE_INCOMPATIBLE',
      )
    })
    await withOwnedDatabase(db => {
      seedCustomCategory(db, CUSTOM_UNLIMITED_PAGE, [])
      seedExistingResource(db, 'games', 'game_attachment_existing_rejected')
      expectPreparedRejectionAndRollback(
        db,
        CUSTOM_UNLIMITED_PAGE,
        [
          makeNewPayload('video', 'game_attachment_existing_video_main', 'main'),
          makeExistingReferencePayload('games', 'game_attachment_existing_rejected', 'attachment'),
        ],
        [makeGroup('mg_game_attachment_existing_rejected', [0, 1])],
        'ROLE_TYPE_INCOMPATIBLE',
      )
    })
  })

  it('rejects novel as a prepared attachment for new and existing resources', async () => {
    await withOwnedDatabase(db => {
      expectPreparedRejectionAndRollback(
        db,
        'videos',
        [
          makeNewPayload('video', 'novel_attachment_new_video_main', 'main'),
          makeNewPayload('novel', 'novel_attachment_new_rejected', 'attachment'),
        ],
        [makeGroup('mg_novel_attachment_new_rejected', [0, 1])],
        'ROLE_TYPE_INCOMPATIBLE',
      )
    })
    await withOwnedDatabase(db => {
      seedCustomCategory(db, CUSTOM_UNLIMITED_PAGE, [])
      seedExistingResource(db, 'novel', 'novel_attachment_existing_rejected')
      expectPreparedRejectionAndRollback(
        db,
        CUSTOM_UNLIMITED_PAGE,
        [
          makeNewPayload('video', 'novel_attachment_existing_video_main', 'main'),
          makeExistingReferencePayload('novel', 'novel_attachment_existing_rejected', 'attachment'),
        ],
        [makeGroup('mg_novel_attachment_existing_rejected', [0, 1])],
        'ROLE_TYPE_INCOMPATIBLE',
      )
    })
  })

  it('keeps prepared page admission video-only for games, novels, and games-only custom pages', async () => {
    for (const pageId of ['games', 'novels', CUSTOM_GAMES_ONLY_PAGE]) {
      await withOwnedDatabase(db => {
        if (pageId === CUSTOM_GAMES_ONLY_PAGE) {
          seedCustomCategory(db, CUSTOM_GAMES_ONLY_PAGE, ['games'])
        }
        const validOldPayloads = [
          makeNewPayload('video', 'prepared_page_boundary_video_main', 'main'),
          makeNewPayload('singleImage', 'prepared_page_boundary_cover', 'cover'),
        ]
        const validOldGroup = [
          makeGroup('mg_prepared_page_boundary', [0, 1]),
        ]

        expectPreparedRejectionAndRollback(
          db,
          pageId,
          validOldPayloads,
          validOldGroup,
          'RESOURCE_TYPE_MISMATCH',
        )
      })
    }
  })
})
