// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { afterEach, expect, test } from 'vitest'

const nodeRequire = createRequire(import.meta.url)
const Database = nodeRequire('better-sqlite3')
const { RESOURCE_TABLES } = nodeRequire('../../electron/database/resource-table-map')
const { createLanCollectionsReader } = nodeRequire('../../electron/lan/lan-collections')
const samplePng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5h0AAAAASUVORK5CYII=',
  'base64',
)

const directories: string[] = []

function createDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix))
  directories.push(directory)
  return directory
}

afterEach(() => {
  while (directories.length) rmSync(directories.pop()!, { recursive: true, force: true })
})

function createSchema(database: any, options: { categories?: boolean, collections?: boolean } = {}) {
  if (options.categories !== false) {
    database.exec('CREATE TABLE categories (id TEXT PRIMARY KEY, displayName TEXT NOT NULL, kind TEXT NOT NULL, isHidden INTEGER NOT NULL DEFAULT 0, sortOrder INTEGER NOT NULL DEFAULT 0)')
  }
  for (const table of RESOURCE_TABLES) {
    database.exec('CREATE TABLE \"' + table + '\" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
  }
  if (options.collections !== false) {
    database.exec(
      'CREATE TABLE resource_folders (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, resourceType TEXT NOT NULL, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT);' +
      'CREATE TABLE media_groups (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL, displayName TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);' +
      'CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, role TEXT NOT NULL, sortOrder INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL);' +
      'CREATE INDEX idx_mgm_group ON media_group_members(groupId);',
    )
  }
}

function insertResource(database: any, table: string, id: string, data: Record<string, unknown>) {
  database.prepare('INSERT INTO \"' + table + '\" (id, jsonData) VALUES (?, ?)').run(id, JSON.stringify(data))
}

function insertFolder(database: any, id: string, pageId: string, data: Record<string, unknown>) {
  database.prepare(
    'INSERT INTO resource_folders (id, pageId, resourceType, jsonData) VALUES (?, ?, ?, ?)',
  ).run(id, pageId, pageId === 'videos' ? 'video' : 'games', JSON.stringify(data))
}

function insertGroup(database: any, id: string, pageId: string, displayName: string) {
  const now = '2026-11-25T00:00:00.000Z'
  database.prepare(
    'INSERT INTO media_groups (id, pageId, canonicalGroupKey, displayName, version, createdAt, updatedAt) ' +
    'VALUES (?, ?, ?, ?, 0, ?, ?)',
  ).run(id, pageId, 'private-group-key-' + id, displayName, now, now)
}

function insertMember(
  database: any,
  id: string,
  groupId: string,
  resourceType: string,
  resourceId: string,
  role: string,
  sortOrder: number,
) {
  const now = '2026-11-25T00:00:00.000Z'
  database.prepare(
    'INSERT INTO media_group_members (id, groupId, resourceType, resourceId, role, sortOrder, addedAt, updatedAt) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, groupId, resourceType, resourceId, role, sortOrder, now, now)
}

function insertCategory(database: any, id: string, displayName: string, kind: string, hidden = false) {
  database.prepare(
    'INSERT INTO categories (id, displayName, kind, isHidden, sortOrder) VALUES (?, ?, ?, ?, 1)',
  ).run(id, displayName, kind, hidden ? 1 : 0)
}

test('scopes mixed collections by visible system/custom categories and keeps folder membership direct', () => {
  const directory = createDirectory('myhub-lan-collections-')
  const databasePath = join(directory, 'library.db')
  const database = new Database(databasePath)
  const customId = 'custom-1720000000000-abcdef01'
  try {
    createSchema(database)
    insertCategory(database, 'games', 'Games', 'system')
    insertCategory(database, 'videos', 'Videos', 'system')
    insertCategory(database, customId, 'Custom', 'custom')
    insertCategory(database, 'custom-1720000000000-abcdef02', 'Hidden', 'custom', true)

    insertFolder(database, 'folderroot', 'games', {
      id: 'folderroot', name: 'Game shelf', parentFolderId: null,
      coverMode: 'child-resource', coverResourceId: 'game001',
    })
    insertFolder(database, 'folderchild', 'games', {
      id: 'folderchild', name: 'Nested shelf', parentFolderId: 'folderroot',
    })
    insertFolder(database, 'foldergrandchild', 'games', {
      id: 'foldergrandchild', name: 'Grandchild shelf', parentFolderId: 'folderchild',
    })
    insertFolder(database, 'foldercross', 'videos', {
      id: 'foldercross', name: 'Wrong page child', parentFolderId: 'folderroot',
    })
    insertFolder(database, 'foldervideo', 'videos', {
      id: 'foldervideo', name: 'Video shelf', parentFolderId: null,
    })
    insertResource(database, 'games', 'game001', {
      id: 'game001', resourceType: 'game', name: 'Game child', tags: ['Saved'],
      parentFolderId: 'folderroot', coverPath: 'Game/Covers/preview.png',
    })
    insertResource(database, 'games', 'gamechild', {
      id: 'gamechild', resourceType: 'games', name: 'Nested resource',
      parentFolderId: 'folderchild',
    })
    for (let index = 0; index < 25; index += 1) {
      const id = 'game' + String(index + 2).padStart(3, '0')
      insertResource(database, 'games', id, {
        id, resourceType: 'games', name: 'Resource ' + String(index).padStart(2, '0'),
        parentFolderId: 'folderroot',
      })
    }

    insertResource(database, 'video', 'mainvideo', {
      id: 'mainvideo', resourceType: 'video', name: 'Main video title',
    })
    insertResource(database, 'video', 'secondvideo', {
      id: 'secondvideo', resourceType: 'video', name: 'Second title',
    })
    insertResource(database, 'manga', 'poster001', {
      id: 'poster001', resourceType: 'manga', name: 'Cover item',
      coverPath: 'Image/Covers/real-cover.png',
    })
    insertResource(database, 'other', 'subtitle001', {
      id: 'subtitle001', resourceType: 'other', name: 'Subtitle file',
    })

    insertGroup(database, 'mg-videos-main', 'videos', '')
    insertMember(database, 'mgm-cover', 'mg-videos-main', 'manga', 'poster001', 'cover', 0)
    insertMember(database, 'mgm-main', 'mg-videos-main', 'video', 'mainvideo', 'main', 5)
    insertMember(database, 'mgm-attachment', 'mg-videos-main', 'other', 'subtitle001', 'attachment', 9)
    insertGroup(database, 'mg-videos-named', 'videos', 'Named collection')
    insertMember(database, 'mgm-named-main', 'mg-videos-named', 'video', 'secondvideo', 'main', 0)
    insertGroup(database, 'mg-custom', customId, 'Custom group')
    insertGroup(database, 'mg-hidden', 'custom-1720000000000-abcdef02', 'Hidden group')

    const read = createLanCollectionsReader({ Database, resolveDatabasePath: () => databasePath })
    const games = read.readCollections({ category: 'games', page: 1 })
    expect(games).toMatchObject({ total: 1, page: 1, pageSize: 24 })
    expect(games.items[0]).toMatchObject({
      kind: 'folder',
      title: 'Game shelf',
      pageId: 'games',
      counts: { folders: 1, resources: 26 },
      coverReference: { kind: 'resource', id: 'game001', type: 'games' },
    })

    const videos = read.readCollections({ category: 'videos', page: 1 })
    expect(videos.total).toBe(3)
    expect(videos.items.map((item: any) => item.kind).sort()).toEqual(['folder', 'group', 'group'])
    const unnamed = videos.items.find((item: any) => item.collectionReference.id === 'mg-videos-main')
    expect(unnamed.title).toBe('Main video title')
    expect(unnamed.counts).toEqual({
      members: 3,
      roles: { cover: 1, main: 1, attachment: 1 },
    })
    expect(unnamed.coverReference).toMatchObject({
      kind: 'resource', id: 'poster001', type: 'manga', databasePath,
    })

    const custom = read.readCollections({ category: customId, page: 1 })
    expect(custom.total).toBe(1)
    expect(custom.items[0]).toMatchObject({ kind: 'group', title: 'Custom group', pageId: customId })
    expect(read.readCollections({ category: 'custom-1720000000000-abcdef02', page: 1 })).toBeNull()
    expect(videos.items.find((item: any) => item.collectionReference.id === 'mg-videos-named').title)
      .toBe('Named collection')

    const folderReference = games.items[0].collectionReference
    const folderPage = read.readCollection({ collectionReference: folderReference, page: 1 })
    expect(folderPage).toMatchObject({
      kind: 'folder',
      title: 'Game shelf',
      counts: { folders: 1, resources: 26 },
      total: 27,
      page: 1,
      pageSize: 24,
    })
    expect(folderPage.parentReference).toBeNull()
    expect(folderPage.items).toHaveLength(24)
    const childItem = folderPage.items.find((item: any) => item.kind === 'folder')
    expect(childItem).toMatchObject({
      kind: 'folder',
      pageId: 'games',
      counts: { folders: 1, resources: 1 },
      collectionReference: { id: 'folderchild', pageId: 'games', databasePath },
    })
    expect(folderPage.items.some((item: any) => item.collectionReference?.id === 'foldercross')).toBe(false)
    expect(folderPage.items.some((item: any) => item.resourceReference?.id === 'game001')).toBe(true)

    const nextFolderPage = read.readCollection({ collectionReference: folderReference, page: 2 })
    expect(nextFolderPage.items).toHaveLength(3)
    const firstIds = folderPage.items.map((item: any) =>
      item.kind === 'folder' ? item.collectionReference.id : item.resourceReference.id,
    )
    const nextIds = nextFolderPage.items.map((item: any) =>
      item.kind === 'folder' ? item.collectionReference.id : item.resourceReference.id,
    )
    expect(new Set([...firstIds, ...nextIds]).size).toBe(27)

    const childReference = childItem.collectionReference
    const childDetail = read.readCollection({ collectionReference: childReference, page: 1 })
    expect(childDetail.parentReference)
      .toMatchObject({ kind: 'folder', id: 'folderroot', pageId: 'games', databasePath })
    expect(read.readCollection({
      collectionReference: { ...folderReference, pageId: 'videos' },
      page: 1,
    })).toBeNull()
    expect(read.readCollection({
      collectionReference: { ...folderReference, localPath: 'must-not-pass' },
      page: 1,
    })).toBeNull()

    const groupReference = unnamed.collectionReference
    const groupPage = read.readCollection({ collectionReference: groupReference, page: 1 })
    expect(groupPage).toMatchObject({
      kind: 'group',
      title: 'Main video title',
      counts: { members: 3, roles: { cover: 1, main: 1, attachment: 1 } },
      total: 3,
    })
    expect(groupPage.items.map((item: any) => item.role)).toEqual(['cover', 'main', 'attachment'])
    expect(groupPage.items[0]).toMatchObject({
      status: 'ready',
      resource: { name: 'Cover item', type: 'manga' },
      resourceReference: { id: 'poster001', type: 'manga', databasePath },
    })
    expect(groupPage.items[1]).toMatchObject({
      status: 'ready',
      resource: { name: 'Main video title', type: 'video' },
    })
    expect(JSON.stringify(groupPage)).not.toContain('private-group-key')
  } finally {
    database.close()
  }
})

test('returns a guarded active custom folder cover without returning its cached path', async () => {
  const directory = createDirectory('myhub-lan-folder-cover-')
  const databasePath = join(directory, 'library.db')
  const coverRelative = 'cover/folders/foldercustom/custom.png'
  const coverPath = join(directory, ...coverRelative.split('/'))
  mkdirSync(join(directory, 'cover', 'folders', 'foldercustom'), { recursive: true })
  writeFileSync(coverPath, samplePng)
  const database = new Database(databasePath)
  const resizeRequests: Array<{ width?: number, height?: number }> = []
  const decode = (bytes: Buffer, extension: string) => {
    expect(bytes).toEqual(samplePng)
    expect(extension).toBe('.png')
    return {
      ok: true,
      size: { width: 500, height: 1000 },
      image: {
        resize: (size: { width?: number, height?: number }) => {
          resizeRequests.push(size)
          return { toPNG: () => samplePng }
        },
        toPNG: () => samplePng,
      },
    }
  }
  try {
    createSchema(database)
    insertCategory(database, 'games', 'Games', 'system')
    insertFolder(database, 'foldercustom', 'games', {
      id: 'foldercustom', name: 'Custom cover folder', parentFolderId: null,
      coverMode: 'custom', cachedCoverPath: coverRelative,
    })
    const read = createLanCollectionsReader({ Database, resolveDatabasePath: () => databasePath, decode })
    const page = read.readCollections({ category: 'games', page: 1 })
    expect(page.items[0].coverReference).toEqual({
      kind: 'folder-cover', id: 'foldercustom', pageId: 'games', databasePath,
    })
    expect(JSON.stringify(page)).not.toContain(coverRelative)
    expect(JSON.stringify(page)).not.toContain('custom.png')
    await expect(read.readFolderCover(page.items[0].coverReference)).resolves.toEqual(samplePng)
    expect(resizeRequests).toEqual([{ height: 320 }])
    expect(existsSync(coverPath)).toBe(true)

    database.prepare('UPDATE resource_folders SET jsonData = ? WHERE id = ?').run(
      JSON.stringify({
        id: 'foldercustom', name: 'Custom cover folder',
        coverMode: 'custom', cachedCoverPath: 'cover/folders/foldercustom/../../../outside.png',
      }),
      'foldercustom',
    )
    expect(read.readCollections({ category: 'games', page: 1 }).items[0].coverReference).toBeUndefined()
    await expect(read.readFolderCover({
      kind: 'folder-cover', id: 'foldercustom', pageId: 'games', databasePath,
    })).resolves.toBeNull()
  } finally {
    database.close()
  }
})

test('paginates group members in persisted role order without overlap', () => {
  const directory = createDirectory('myhub-lan-group-page-')
  const databasePath = join(directory, 'library.db')
  const database = new Database(databasePath)
  try {
    createSchema(database)
    insertCategory(database, 'videos', 'Videos', 'system')
    insertGroup(database, 'mg-large', 'videos', 'Large group')
    for (let index = 0; index < 26; index += 1) {
      const id = 'video' + String(index).padStart(2, '0')
      insertResource(database, 'video', id, {
        id, resourceType: 'video', name: 'Video ' + String(index).padStart(2, '0'),
      })
      insertMember(
        database,
        'member' + String(index).padStart(2, '0'),
        'mg-large',
        'video',
        id,
        index === 0 ? 'main' : 'alternateVideo',
        index,
      )
    }
    const read = createLanCollectionsReader({ Database, resolveDatabasePath: () => databasePath })
    const group = read.readCollections({ category: 'videos', page: 1 }).items[0]
    const first = read.readCollection({ collectionReference: group.collectionReference, page: 1 })
    const second = read.readCollection({ collectionReference: group.collectionReference, page: 2 })
    expect(first).toMatchObject({ total: 26, page: 1, pageSize: 24 })
    expect(first.items).toHaveLength(24)
    expect(second.items).toHaveLength(2)
    expect(first.items.map((item: any) => item.sortOrder)).toEqual(
      Array.from({ length: 24 }, (_, index) => index),
    )
    const firstIds = first.items.map((item: any) => item.resourceReference.id)
    const secondIds = second.items.map((item: any) => item.resourceReference.id)
    expect(new Set([...firstIds, ...secondIds]).size).toBe(26)
    expect(first.items[0].role).toBe('main')
    expect(first.items[1].role).toBe('alternateVideo')
  } finally {
    database.close()
  }
})

test('keeps references bound to the active database and tolerates schemas without collection tables', () => {
  const firstDirectory = createDirectory('myhub-lan-collections-profile-a-')
  const secondDirectory = createDirectory('myhub-lan-collections-profile-b-')
  const firstPath = join(firstDirectory, 'library.db')
  const secondPath = join(secondDirectory, 'library.db')
  const first = new Database(firstPath)
  const second = new Database(secondPath)
  try {
    createSchema(first)
    insertCategory(first, 'games', 'Games', 'system')
    insertFolder(first, 'folderroot', 'games', { id: 'folderroot', name: 'Root' })
    createSchema(second, { categories: false, collections: false })

    let activePath = firstPath
    const read = createLanCollectionsReader({ Database, resolveDatabasePath: () => activePath })
    const reference = read.readCollections({ category: 'games', page: 1 }).items[0].collectionReference
    activePath = secondPath
    expect(read.readCollection({ collectionReference: reference, page: 1 })).toBeNull()
    expect(read.readCollections({ category: 'games', page: 1 })).toBeNull()
  } finally {
    first.close()
    second.close()
  }

  const legacyDirectory = createDirectory('myhub-lan-collections-legacy-')
  const legacyPath = join(legacyDirectory, 'library.db')
  const legacy = new Database(legacyPath)
  try {
    createSchema(legacy, { collections: false })
    insertCategory(legacy, 'games', 'Games', 'system')
    const read = createLanCollectionsReader({ Database, resolveDatabasePath: () => legacyPath })
    expect(read.readCollections({ category: 'games', page: 1 }))
      .toMatchObject({ items: [], total: 0, page: 1 })
    expect(read.readCollection({
      collectionReference: { kind: 'folder', id: 'folderroot', pageId: 'games', databasePath: legacyPath },
      page: 1,
    })).toBeNull()
  } finally {
    legacy.close()
  }
})

test('reads a media-group title from the only available resource table in a legacy database', () => {
  const directory = createDirectory('myhub-lan-collections-one-resource-table-')
  const databasePath = join(directory, 'library.db')
  const database = new Database(databasePath)
  try {
    database.exec(
      'CREATE TABLE categories (id TEXT PRIMARY KEY, displayName TEXT NOT NULL, kind TEXT NOT NULL, isHidden INTEGER NOT NULL DEFAULT 0, sortOrder INTEGER NOT NULL DEFAULT 0);' +
      'CREATE TABLE video (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL);' +
      'CREATE TABLE media_groups (id TEXT PRIMARY KEY, pageId TEXT NOT NULL, canonicalGroupKey TEXT NOT NULL, displayName TEXT NOT NULL DEFAULT \'\', version INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);' +
      'CREATE TABLE media_group_members (id TEXT PRIMARY KEY, groupId TEXT NOT NULL, resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, role TEXT NOT NULL, sortOrder INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL, updatedAt TEXT NOT NULL);',
    )
    insertCategory(database, 'videos', 'Videos', 'system')
    insertResource(database, 'video', 'legacy-main', {
      id: 'legacy-main', resourceType: 'video', name: 'Main title from one table',
    })
    insertGroup(database, 'legacy-group', 'videos', '')
    insertMember(database, 'legacy-main-member', 'legacy-group', 'video', 'legacy-main', 'main', 0)

    const read = createLanCollectionsReader({ Database, resolveDatabasePath: () => databasePath })
    const root = read.readCollections({ category: 'videos', page: 1 })
    expect(root).toMatchObject({ total: 1, items: [{ kind: 'group', title: 'Main title from one table' }] })
    const detail = read.readCollection({
      collectionReference: root.items[0].collectionReference,
      page: 1,
    })
    expect(detail.items).toMatchObject([{
      kind: 'resource',
      status: 'ready',
      role: 'main',
      resource: { name: 'Main title from one table', type: 'video' },
    }])
  } finally {
    database.close()
  }
})

test('projects desktop media counts from canonical members and filters before collection pagination', () => {
  const directory = createDirectory('myhub-lan-group-projection-')
  const databasePath = join(directory, 'library.db')
  const database = new Database(databasePath)
  try {
    createSchema(database)
    database.exec('ALTER TABLE media_groups ADD creatorName TEXT')
    insertCategory(database, 'videos', 'Videos', 'system')
    insertCategory(database, 'images', 'Images', 'system')
    insertGroup(database, 'mixed', 'videos', 'Mixed package')
    database.prepare('UPDATE media_groups SET creatorName = ? WHERE id = ?').run('Mina', 'mixed')
    insertResource(database, 'singleImage', 'still', {
      id: 'still', name: 'Still', resourceType: 'single-image', resourcePath: join(directory, 'still.jpg'),
    })
    insertResource(database, 'singleImage', 'gif', {
      id: 'gif', name: 'GIF', resourceType: 'single-image', resourcePath: join(directory, 'motion.GIF'),
    })
    insertResource(database, 'manga', 'album', {
      id: 'album', name: 'Album', resourceType: 'images', pagesCount: { value: 7 },
    })
    insertResource(database, 'video', 'video', { id: 'video', name: 'Video', resourceType: 'videos' })
    insertMember(database, 'main', 'mixed', 'movie', 'video', 'main', 0)
    insertMember(database, 'photo', 'mixed', 'singleImage', 'still', 'gallery', 1)
    insertMember(database, 'motion', 'mixed', 'single-image', 'gif', 'gallery', 2)
    insertMember(database, 'album', 'mixed', 'manga', 'album', 'gallery', 3)
    insertMember(database, 'duplicate', 'mixed', 'images', 'album', 'gallery', 4)

    for (let i = 0; i < 24; i++) {
      insertGroup(database, 'other-' + i, 'videos', 'A package ' + i)
      database.prepare('UPDATE media_groups SET creatorName = ? WHERE id = ?').run('Other', 'other-' + i)
    }
    const api = createLanCollectionsReader({ Database, resolveDatabasePath: () => databasePath })
    expect(api.readCollections({ page: 1, category: 'videos' }).items).toHaveLength(24)
    const selected = api.readCollections({ page: 1, category: 'videos', creator: 'mina', media: 'gif' })
    expect(selected).toMatchObject({ total: 1, creators: ['Mina', 'Other'] })
    expect(selected.items[0]).toMatchObject({
      creatorName: 'Mina',
      mediaCounts: { still: 8, gif: 1, video: 1 },
    })
    const reference = selected.items[0].collectionReference
    const crossPage = api.readCollections({ page: 1, category: 'images' })
    expect(crossPage.total).toBe(1)
    expect(crossPage.items[0].collectionReference).toEqual(reference)
    expect(api.readCollection({ collectionReference: reference, page: 1 })).toMatchObject({
      total: 4, counts: { members: 5, roles: { main: 1, gallery: 4 } },
    })
    expect(api.readCollection({ collectionReference: reference, page: 1, media: 'images' })).toMatchObject({
      total: 2,
      mediaCounts: { still: 8, gif: 1, video: 1 },
      items: [{ resource: { mediaKind: 'image' } }, { resource: { mediaKind: 'album' } }],
    })
    expect(api.readCollection({ collectionReference: { ...reference, pageId: 'images' }, page: 1 })).toBeNull()
  } finally {
    database.close()
  }
})


test('counts and pages only groups within the LAN raw-member limit', () => {
  const directory = createDirectory('myhub-lan-group-limit-')
  const databasePath = join(directory, 'library.db')
  const database = new Database(databasePath)
  try {
    createSchema(database)
    database.exec('ALTER TABLE media_groups ADD creatorName TEXT')
    insertCategory(database, 'videos', 'Videos', 'system')
    insertGroup(database, 'over', 'videos', 'A oversized group')
    insertGroup(database, 'within', 'videos', 'B supported group')
    database.prepare('UPDATE media_groups SET creatorName = ? WHERE id = ?').run('Excluded', 'over')
    database.prepare('UPDATE media_groups SET creatorName = ? WHERE id = ?').run('Accepted', 'within')
    insertResource(database, 'video', 'fixture-video', { id: 'fixture-video', name: 'Fixture video', resourceType: 'video' })
    database.transaction(() => {
      for (let i = 0; i <= 5000; i++) {
        insertMember(database, 'over-' + i, 'over', 'video', 'fixture-video', 'gallery', i)
        if (i < 5000) insertMember(database, 'within-' + i, 'within', 'video', 'fixture-video', 'gallery', i)
      }
    })()
    const api = createLanCollectionsReader({ Database, resolveDatabasePath: () => databasePath })
    expect(api.readCollections({ page: 1, category: 'videos' })).toMatchObject({
      total: 1, creators: ['Accepted'], items: [{
        creatorName: 'Accepted', counts: { members: 5000 }, mediaCounts: { video: 1 },
      }],
    })
    expect(api.readCollections({ page: 1, category: 'videos', creator: 'excluded' }))
      .toMatchObject({ total: 0, items: [] })
  } finally {
    database.close()
  }
})
