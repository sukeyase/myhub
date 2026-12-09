// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import * as path from 'node:path'
import Database from 'better-sqlite3'
import { createTempDir, type TempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const { runMigrations } = require('../../electron/database/migrations/migration-runner')
const repo = require('../../electron/database/media-group-repository')
const categoryRepo = require('../../electron/database/category-repository')
const reader = require('../../electron/database/media-group-member-reader')

const MIGRATIONS = [
  require('../../electron/database/migrations/migrations/001-initial-baseline'),
  require('../../electron/database/migrations/migrations/002-resource-activity'),
  require('../../electron/database/migrations/migrations/003-resource-folders'),
  require('../../electron/database/migrations/migrations/004-category-registry'),
  require('../../electron/database/migrations/migrations/005-folder-parent-index'),
  require('../../electron/database/migrations/migrations/006-media-groups'),
  require('../../electron/database/migrations/migrations/007-tag-search-index'),
  require('../../electron/database/migrations/migrations/008-category-parent-hierarchy'),
]

let temp: TempDir
let databasePath: string

function openDatabase() { return new Database(databasePath) }

async function createV8Database() {
  temp = createTempDir()
  databasePath = path.join(temp.path, 'smart-import-v8.db')
  const db = openDatabase()
  try {
    const migrated = await runMigrations(db, { migrations: MIGRATIONS, backupDir: temp.mkdir('migration-backups') })
    expect(migrated.ok).toBe(true)
    expect(db.pragma('user_version', { simple: true })).toBe(8)
    expect(db.prepare("PRAGMA table_info('media_groups')").all().some((column: { name: string }) => column.name === 'creatorName')).toBe(false)
  } finally { if (db.open) db.close() }
}

beforeEach(async () => { await createV8Database() })
afterEach(() => { temp?.cleanup() })

function applySmart(db: Database.Database, input: Record<string, unknown>) {
  const apply = db.transaction(() => repo.applySmartPackageImportTx(db, input))
  return apply.immediate()
}

function imageResource(index: number) {
  return {
    resourceType: 'singleImage',
    name: `page-${index}.jpg`,
    resourcePath: path.join(temp.path, 'images', `page-${index}.jpg`),
    tags: [],
    candidateIds: [`candidate-${index}`],
  }
}

function insertCustomCategory(db: Database.Database, id: string, name: string, allowed: string[]) {
  const now = new Date().toISOString()
  db.prepare(
    'INSERT INTO categories (id, kind, displayName, nameKey, icon, color, description, allowedResourceTypes, sortOrder, isHidden, version, createdAt, updatedAt) ' +
    'VALUES (?,\'custom\',?,?,\'\',\'\',\'\',?,99,0,1,?,?)',
  ).run(id, name, categoryRepo.toNameKey(name), JSON.stringify(allowed), now, now)
}

describe('smart package SQLite transaction', () => {
  it('writes Manga, GIF, and Video identities, creator tags, restricted categories, and cross-page projections atomically', () => {
    const db = openDatabase()
    try {
      const explicitCategoryId = 'custom-1000000000000-deadbeef'
      insertCustomCategory(db, explicitCategoryId, 'Video Shelf', ['video'])
      const staticPaths = [path.join(temp.path, 'book', '001.jpg'), path.join(temp.path, 'book', '002.png')]
      const result = applySmart(db, {
        resources: [
          { resourceType: 'manga', name: 'Night', resourcePath: path.join(temp.path, 'book'), pagesCount: 2,
            coverPath: staticPaths[0], author: 'Mira', tags: ['shared'], candidateIds: ['still-1', 'still-2'] },
          { resourceType: 'singleImage', name: 'motion.gif', resourcePath: path.join(temp.path, 'motion.gif'),
            author: 'Mira', tags: ['shared'], candidateIds: ['gif-1'] },
          { resourceType: 'video', name: 'clip.mp4', resourcePath: path.join(temp.path, 'clip.mp4'),
            series: 'Night', tags: ['shared'], candidateIds: ['video-1'] },
        ],
        groups: [{ title: 'Night', creatorName: 'Mira', resourceIndices: [0, 1, 2], mainIndex: 0, coverIndex: null,
          creatorCategoryName: 'Mira' }],
        categoryIds: [explicitCategoryId],
        allowedResourceTypes: ['manga', 'singleImage', 'video'],
      })

      expect(result.groupCount).toBe(1)
      expect(result.categoryLinkResult).toEqual({ ok: true, addedCount: 4, skippedCount: 2 })
      expect(result.categoryCreatedCount).toBe(1)
      expect(result.createdGroupMemberCount).toBe(3)
      expect(result.createdGroupCompanionCount).toBe(2)
      expect(result.resourceResults).toHaveLength(3)
      expect(db.prepare('SELECT COUNT(*) AS count FROM category_members WHERE categoryId = ?').get(explicitCategoryId).count).toBe(1)
      expect(db.prepare('SELECT resourceType FROM category_members WHERE categoryId = ?').get(explicitCategoryId).resourceType).toBe('video')

      const groupId = result.createdGroupIds[0]
      const group = repo.getGroupByIdTx(db, groupId)
      expect(group).toMatchObject({ pageId: 'images', creatorName: 'Mira', displayName: 'Mira · Night' })
      expect(group.members.map((member: { resourceType: string; role: string }) => [member.resourceType, member.role]))
        .toEqual([['manga', 'main'], ['singleImage', 'gallery'], ['video', 'alternateVideo']])

      for (const item of result.resourceResults) {
        const table = item.resourceType === 'manga' ? 'manga' : item.resourceType === 'singleImage' ? 'singleImage' : 'video'
        const resource = JSON.parse(db.prepare(`SELECT jsonData FROM "${table}" WHERE id = ?`).get(item.resourceId).jsonData)
        expect(resource.tags).toContain('Mira')
        expect(db.prepare("SELECT COUNT(*) AS count FROM resource_tags WHERE resourceType = ? AND resourceId = ? AND tagDisplay = 'Mira'")
          .get(item.resourceType, item.resourceId).count).toBe(1)
      }
      const manga = JSON.parse(db.prepare('SELECT jsonData FROM manga WHERE id = ?').get(result.resourceResults[0].resourceId).jsonData)
      const video = JSON.parse(db.prepare('SELECT jsonData FROM video WHERE id = ?').get(result.resourceResults[2].resourceId).jsonData)
      expect(manga).toMatchObject({ author: 'Mira', pagesCount: 2 })
      expect(video).toMatchObject({ series: 'Night' })
      expect(video.actors).toEqual([])

      const images = repo.listGroupsGalleryTx(db, { limit: 10, offset: 0, memberPageId: 'images' })
      const singleImages = repo.listGroupsGalleryTx(db, { limit: 10, offset: 0, memberPageId: 'single-image' })
      const videos = repo.listGroupsGalleryTx(db, { limit: 10, offset: 0, memberPageId: 'videos' })
      expect(images.groups[0].counts).toEqual({ image: 2, gif: 1, video: 1, total: 4 })
      expect(images.groups[0].memberCount).toBe(3)
      expect(singleImages.groups[0].memberRefs.map((member: { resourceType: string }) => member.resourceType)).toEqual(['manga', 'singleImage'])
      expect(videos.groups[0].memberRefs.map((member: { resourceType: string }) => member.resourceType)).toEqual(['video'])
      const readerResult = reader.readGroupGalleryMembersTx(db, { groupId, expectedVersion: 0 }, { offset: 0, limit: 1000 })
      expect(readerResult.data.members.map((member: { kind: string }) => member.kind)).toEqual(['album', 'gif', 'video'])
      expect(readerResult.data.members[1].resource).toMatchObject({ resourceType: 'singleImage', name: 'motion.gif' })
    } finally { if (db.open) db.close() }
  })

  it('projects an image-main plus Video group into single-image even when no GIF/singleImage row exists', () => {
    const db = openDatabase()
    try {
      const result = applySmart(db, {
        resources: [
          { resourceType: 'manga', name: 'Still work', resourcePath: path.join(temp.path, 'still-work'), pagesCount: 2,
            tags: [], candidateIds: ['p1', 'p2'] },
          { resourceType: 'video', name: 'trailer.mp4', resourcePath: path.join(temp.path, 'trailer.mp4'), tags: [], candidateIds: ['v1'] },
        ],
        groups: [{ title: 'Still work', creatorName: '', resourceIndices: [0, 1], mainIndex: 0, coverIndex: null }],
        categoryIds: [],
      })
      const singlePage = repo.listGroupsTx(db, 'single-image', { limit: 10, offset: 0 })
      expect(singlePage).toHaveLength(1)
      expect(singlePage[0].pageId).toBe('images')
      const projection = repo.listGroupsGalleryTx(db, { limit: 10, offset: 0, memberPageId: 'single-image' })
      expect(projection.groups).toHaveLength(1)
      expect(projection.groups[0].memberRefs.map((member: { resourceType: string }) => member.resourceType)).toEqual(['manga'])
      expect(result.groupCount).toBe(1)
    } finally { if (db.open) db.close() }
  })

  it('reads old v8 groups without creatorName and preserves additive creator data through backup/reopen', async () => {
    const db = openDatabase()
    const backupPath = path.join(temp.path, 'smart-import-v8-backup.db')
    let createdGroupId = ''
    try {
      const now = new Date().toISOString()
      db.prepare('INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,version,createdAt,updatedAt) VALUES (?,?,?,?,0,?,?)')
        .run('legacy-v8-group', 'videos', 'videos::legacy', 'Legacy title', now, now)
      expect(repo.getGroupByIdTx(db, 'legacy-v8-group')).toMatchObject({ id: 'legacy-v8-group', creatorName: '' })

      const result = applySmart(db, {
        resources: [
          { resourceType: 'singleImage', name: 'cover.png', resourcePath: path.join(temp.path, 'cover.png'), tags: [], candidateIds: ['cover'] },
          { resourceType: 'video', name: 'clip.mp4', resourcePath: path.join(temp.path, 'clip.mp4'), tags: [], candidateIds: ['clip'] },
        ],
        groups: [{ title: 'Cover story', creatorName: 'Mira', resourceIndices: [0, 1], mainIndex: 0, coverIndex: null }],
        categoryIds: [],
      })
      createdGroupId = result.createdGroupIds[0]
      expect(db.pragma('user_version', { simple: true })).toBe(8)
      expect(db.prepare("PRAGMA table_info('media_groups')").all().some((column: { name: string }) => column.name === 'creatorName')).toBe(true)
      await db.backup(backupPath)
    } finally { if (db.open) db.close() }

    const backup = new Database(backupPath)
    try {
      expect(backup.pragma('user_version', { simple: true })).toBe(8)
      expect(repo.getGroupByIdTx(backup, 'legacy-v8-group')).toMatchObject({ creatorName: '' })
      expect(repo.getGroupByIdTx(backup, createdGroupId)).toMatchObject({ creatorName: 'Mira', displayName: 'Mira · Cover story' })
    } finally { if (backup.open) backup.close() }
  })

  it('rolls back resources, page indexes, tags, group rows, and the optional column after a late category failure', () => {
    const db = openDatabase()
    try {
      expect(() => applySmart(db, {
        resources: [
          { resourceType: 'manga', name: 'Atomic', resourcePath: path.join(temp.path, 'atomic'), pagesCount: 2,
            tags: ['must-rollback'], candidateIds: ['a', 'b'] },
          { resourceType: 'video', name: 'atomic.mp4', resourcePath: path.join(temp.path, 'atomic.mp4'), tags: ['must-rollback'], candidateIds: ['v'] },
        ],
        groups: [{ title: 'Atomic', creatorName: 'Mira', resourceIndices: [0, 1], mainIndex: 0, coverIndex: null }],
        categoryIds: ['custom-1000000000000-deadbeef'],
      })).toThrow()
      for (const table of ['manga', 'video']) expect(db.prepare(`SELECT COUNT(*) AS count FROM "${table}"`).get().count).toBe(0)
      expect(db.prepare('SELECT COUNT(*) AS count FROM media_groups').get().count).toBe(0)
      expect(db.prepare('SELECT COUNT(*) AS count FROM media_group_members').get().count).toBe(0)
      expect(db.prepare('SELECT COUNT(*) AS count FROM resource_tags').get().count).toBe(0)
      expect(db.prepare('SELECT COUNT(*) AS count FROM images_page').get().count).toBe(0)
      expect(db.prepare("PRAGMA table_info('media_groups')").all().some((column: { name: string }) => column.name === 'creatorName')).toBe(false)
    } finally { if (db.open) db.close() }
  })

  it('keeps v8 loose-resource writes working without preparing creator-column group statements', () => {
    const db = openDatabase()
    try {
      const result = applySmart(db, {
        resources: [imageResource(801)],
        groups: [],
        categoryIds: [],
      })
      expect(result.createdResourceCount).toBe(1)
      expect(db.prepare('SELECT COUNT(*) AS count FROM singleImage').get().count).toBe(1)
      expect(db.prepare('SELECT COUNT(*) AS count FROM media_groups').get().count).toBe(0)
      expect(db.prepare("PRAGMA table_info('media_groups')").all().some((column: { name: string }) => column.name === 'creatorName')).toBe(false)
    } finally { if (db.open) db.close() }
  })

  it('retries an already imported package without adding duplicate resources or taking group ownership', () => {
    const db = openDatabase()
    try {
      const input = {
        resources: [
          { resourceType: 'manga', name: 'Retry', resourcePath: path.join(temp.path, 'retry'), pagesCount: 2,
            tags: [], candidateIds: ['retry-page-1', 'retry-page-2'] },
          { resourceType: 'video', name: 'retry.mp4', resourcePath: path.join(temp.path, 'retry.mp4'), tags: [], candidateIds: ['retry-video'] },
        ],
        groups: [{ title: 'Retry', creatorName: 'Mira', resourceIndices: [0, 1], mainIndex: 0, coverIndex: null }],
        categoryIds: [],
      }
      const first = applySmart(db, input)
      const existingMemberRows = db.prepare('SELECT id, groupId, resourceType, resourceId, role FROM media_group_members ORDER BY groupId, sortOrder').all()
      const second = applySmart(db, input)
      expect(second.createdResourceCount).toBe(0)
      expect(second.reusedResourceCount).toBe(2)
      expect(second.groupCount).toBe(0)
      expect(second.createdGroupIds).toEqual([])
      expect(db.prepare('SELECT COUNT(*) AS count FROM manga').get().count).toBe(1)
      expect(db.prepare('SELECT COUNT(*) AS count FROM video').get().count).toBe(1)
      expect(db.prepare('SELECT COUNT(*) AS count FROM media_groups').get().count).toBe(1)
      expect(db.prepare('SELECT id, groupId, resourceType, resourceId, role FROM media_group_members ORDER BY groupId, sortOrder').all())
        .toEqual(existingMemberRows)
      expect(second.resourceIds).toEqual(first.resourceIds)
    } finally { if (db.open) db.close() }
  })

  it('reuses an ungrouped typed reference and retains new package rows and creator metadata', () => {
    const db = openDatabase()
    try {
      const initial = applySmart(db, {
        resources: [
          { resourceType: 'manga', name: 'Preserved title', resourcePath: path.join(temp.path, 'existing'), pagesCount: 2,
            author: 'Original Author', tags: ['preserve-me'], candidateIds: ['old-page-1', 'old-page-2'] },
        ],
        groups: [],
        categoryIds: [],
      })
      const existingMangaId = initial.resourceIds[0]
      const originalMangaJson = db.prepare('SELECT jsonData FROM manga WHERE id = ?').get(existingMangaId).jsonData
      const mixed = applySmart(db, {
        resources: [
          { resourceType: 'manga', name: 'Attempted overwrite', resourcePath: path.join(temp.path, 'existing'), pagesCount: 2,
            author: 'Changed Author', tags: ['new-common'], candidateIds: ['pkg-page-1', 'pkg-page-2'] },
          { resourceType: 'singleImage', name: 'new.png', resourcePath: path.join(temp.path, 'new.png'),
            author: 'Mira', tags: ['new-common'], candidateIds: ['pkg-new-page'] },
          { resourceType: 'video', name: 'unrelated.mp4', resourcePath: path.join(temp.path, 'unrelated.mp4'),
            tags: [], candidateIds: ['unrelated-video'] },
        ],
        groups: [{ title: 'Mixed', creatorName: 'Mira', resourceIndices: [0, 1], mainIndex: 0, coverIndex: 1 }],
        categoryIds: [],
      })
      expect(mixed.createdResourceCount).toBe(2)
      expect(mixed.reusedResourceCount).toBe(1)
      expect(mixed.resourceResults).toHaveLength(3)
      expect(mixed.resourceResults.find((resource: { resourceType: string }) => resource.resourceType === 'manga'))
        .toMatchObject({ resourceId: existingMangaId, reused: true, candidateIds: ['pkg-page-1', 'pkg-page-2'] })
      expect(mixed.skippedCandidateResults).toEqual([])
      expect(mixed.groupCount).toBe(1)
      expect(mixed.referencedExistingGroupMemberCount).toBe(1)
      expect(db.prepare('SELECT COUNT(*) AS count FROM manga').get().count).toBe(1)
      expect(db.prepare('SELECT COUNT(*) AS count FROM singleImage').get().count).toBe(1)
      expect(db.prepare('SELECT COUNT(*) AS count FROM video').get().count).toBe(1)
      expect(db.prepare('SELECT jsonData FROM manga WHERE id = ?').get(existingMangaId).jsonData).toBe(originalMangaJson)
      const newImageId = mixed.resourceResults.find((resource: { resourceType: string }) => resource.resourceType === 'singleImage').resourceId
      const groupMembers = db.prepare('SELECT resourceType, resourceId, role FROM media_group_members WHERE groupId = ? ORDER BY sortOrder')
        .all(mixed.createdGroupIds[0])
      expect(groupMembers).toEqual([
        { resourceType: 'manga', resourceId: existingMangaId, role: 'main' },
        { resourceType: 'singleImage', resourceId: newImageId, role: 'cover' },
      ])
      const newImage = JSON.parse(db.prepare('SELECT jsonData FROM singleImage WHERE id = ?').get(newImageId).jsonData)
      expect(newImage.tags).toContain('Mira')
      expect(db.prepare("SELECT COUNT(*) AS count FROM resource_tags WHERE resourceType = 'singleImage' AND resourceId = ? AND tagDisplay = 'Mira'")
        .get(newImageId).count).toBe(1)
    } finally { if (db.open) db.close() }
  })

  it('keeps already-grouped references in their owner group and imports the ungrouped remainder', () => {
    const db = openDatabase()
    try {
      const initial = applySmart(db, {
        resources: [
          { resourceType: 'manga', name: 'Owned', resourcePath: path.join(temp.path, 'owned'), pagesCount: 2,
            author: 'Original Author', tags: ['preserve-me'], candidateIds: ['old-owned-1', 'old-owned-2'] },
        ],
        groups: [{ title: 'Original', creatorName: 'Original Author', resourceIndices: [0], mainIndex: 0, coverIndex: null }],
        categoryIds: [],
      })
      const existingMangaId = initial.resourceIds[0]
      const existingGroupRows = db.prepare('SELECT id, groupId, resourceType, resourceId, role FROM media_group_members ORDER BY groupId, sortOrder').all()
      const mixedInput = {
        resources: [
          { resourceType: 'manga', name: 'Owned', resourcePath: path.join(temp.path, 'owned'), pagesCount: 2,
            author: 'Attempted overwrite', tags: ['new-common'], candidateIds: ['pkg-owned-1', 'pkg-owned-2'] },
          { resourceType: 'singleImage', name: 'new.png', resourcePath: path.join(temp.path, 'owned-new.png'),
            author: 'Mira', tags: ['new-common'], candidateIds: ['pkg-new-image'] },
        ],
        groups: [{ title: 'Mixed', creatorName: 'Mira', resourceIndices: [0, 1], mainIndex: 0, coverIndex: 1 }],
        categoryIds: [],
      }

      const mixed = applySmart(db, mixedInput)
      expect(mixed.createdResourceCount).toBe(1)
      expect(mixed.reusedResourceCount).toBe(1)
      expect(mixed.groupCount).toBe(1)
      expect(mixed.resourceResults.find((resource: { resourceType: string }) => resource.resourceType === 'manga'))
        .toMatchObject({ resourceId: existingMangaId, reused: true })
      expect(db.prepare('SELECT COUNT(*) AS count FROM media_groups').get().count).toBe(2)
      expect(db.prepare('SELECT id, groupId, resourceType, resourceId, role FROM media_group_members WHERE resourceType = ? AND resourceId = ?')
        .all('manga', existingMangaId)).toHaveLength(1)
      expect(db.prepare('SELECT id, groupId, resourceType, resourceId, role FROM media_group_members ORDER BY groupId, sortOrder').all())
        .toEqual(expect.arrayContaining(existingGroupRows))
      expect(db.prepare('SELECT resourceType, role FROM media_group_members WHERE groupId = ?').all(mixed.createdGroupIds[0]))
        .toEqual([{ resourceType: 'singleImage', role: 'main' }])
      const savedManga = JSON.parse(db.prepare('SELECT jsonData FROM manga WHERE id = ?').get(existingMangaId).jsonData)
      expect(savedManga).toMatchObject({ name: 'Owned', author: 'Original Author', tags: expect.arrayContaining(['preserve-me']) })

      const retry = applySmart(db, mixedInput)
      expect(retry.createdResourceCount).toBe(0)
      expect(retry.reusedResourceCount).toBe(2)
      expect(retry.groupCount).toBe(0)
      expect(retry.createdGroupIds).toEqual([])
      expect(db.prepare('SELECT COUNT(*) AS count FROM media_groups').get().count).toBe(2)
      expect(db.prepare('SELECT id, groupId, resourceType, resourceId, role FROM media_group_members ORDER BY groupId, sortOrder').all())
        .toHaveLength(2)
      expect(db.prepare('SELECT COUNT(*) AS count FROM media_group_members WHERE resourceType = ? AND resourceId = ?')
        .get('manga', existingMangaId).count).toBe(1)
    } finally { if (db.open) db.close() }
  })

  it('reads and pages a 501-member image group while the old pathless contract stays capped at 200', () => {
    const db = openDatabase()
    try {
      const resources = Array.from({ length: 501 }, (_, index) => imageResource(index))
      const resourceIndices = resources.map((_, index) => index)
      const result = applySmart(db, {
        resources,
        groups: [{ title: 'Large gallery', creatorName: '', resourceIndices, mainIndex: 0, coverIndex: null }],
        categoryIds: [],
      })
      const groupId = result.createdGroupIds[0]
      const snapshot = reader.readGroupGalleryMembersTx(db, { groupId, expectedVersion: 0 }, { offset: 0, limit: 1000 })
      expect(snapshot).toMatchObject({ ok: true, data: { total: 501, offset: 0, limit: 1000 } })
      expect(snapshot.data.members).toHaveLength(501)
      expect(repo.listGroupsGalleryTx(db, { limit: 10, offset: 0, memberPageId: 'images' }).groups[0])
        .toMatchObject({ memberCount: 501, counts: { image: 501, gif: 0, video: 0, total: 501 } })
      expect(reader.readGroupMembersTx(db, { groupId, expectedVersion: 0 })).toMatchObject({ ok: false, code: 'GROUP_MEMBER_LIMIT_EXCEEDED' })
    } finally { if (db.open) db.close() }
  })
})
