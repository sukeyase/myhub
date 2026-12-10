// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { createMangaReadingWriter } = require('../../electron/database/manga-reading')
const { createMediaBookmarks } = require('../../electron/database/media-bookmarks')
const directories: string[] = []
const oldVisit = '2026-12-08T00:00:00.000Z'
const firstVisit = '2026-12-09T00:00:00.000Z'
const secondVisit = '2026-12-10T00:00:00.000Z'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'myhub-k2-reading-'))
  directories.push(root)
  const dbPath = join(root, 'database.db')
  const db = new Database(dbPath)
  const input = {
    resourceId: 'book',
    sourcePageId: 'images',
    sourcePath: 'unmounted/Comic.cbz',
  }
  db.exec(
    "CREATE TABLE manga (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL); " +
    "CREATE TABLE images_page (resourceId TEXT, resourceType TEXT); " +
    "CREATE TABLE videos_page (resourceId TEXT, resourceType TEXT); " +
    "CREATE TABLE resource_folders (id TEXT, pageId TEXT, resourceType TEXT); " +
    "CREATE TABLE categories (id TEXT PRIMARY KEY); " +
    "CREATE TABLE category_members (categoryId TEXT, resourceId TEXT, resourceType TEXT); " +
    "INSERT INTO images_page VALUES ('book', 'image'); " +
    "INSERT INTO videos_page VALUES ('book', 'video'); " +
    "INSERT INTO resource_folders VALUES ('folder-a', 'images', 'manga'), ('folder-b', 'images', 'manga'); " +
    "INSERT INTO categories VALUES ('custom-1760000000000-01234567'); " +
    "INSERT INTO category_members VALUES ('custom-1760000000000-01234567', 'book', 'manga');",
  )
  db.prepare('INSERT INTO manga VALUES (?, ?)').run(input.resourceId, JSON.stringify({
    resourceType: 'images',
    resourcePath: { value: input.sourcePath },
    parentFolderId: { value: 'folder-a' },
    coverPath: { value: 'older.png', saveable: true },
    currentPage: { value: 1, saveable: true },
    visitedSessions: { value: [oldVisit], saveable: true },
    title: 'Original title',
  }))
  db.close()
  const options = { Database, resolveDatabasePath: () => dbPath }
  function read() {
    const observer = new Database(dbPath, { readonly: true })
    try {
      const row = observer.prepare('SELECT jsonData FROM manga WHERE id = ?').get(input.resourceId) as { jsonData: string }
      return JSON.parse(row.jsonData)
    } finally { observer.close() }
  }
  const save = createMangaReadingWriter(options)
  const covers = createMediaBookmarks(options)
  const reference = { resourceType: 'manga', resourceId: input.resourceId }
  const coverSource = covers.run(reference, 'source')
  function applyCover() {
    return covers.run(reference, 'cover', { previous: coverSource.cover, coverPath: 'images/covers/new.png' })
  }
  return { dbPath, save, read, applyCover, input }
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe('scoped manga reading writes', () => {
  it.each([true, false])('preserves both changes when the cover commits first=%s', coverFirst => {
    const { save, read, applyCover, input } = fixture()
    // Both operations start from a snapshot that predates either write.
    if (coverFirst) expect(applyCover().ok).toBe(true)
    expect(save({ ...input, currentPage: 4, visitedAt: firstVisit })).toEqual({
      ok: true, visitedSessions: [oldVisit, firstVisit],
    })
    if (!coverFirst) expect(applyCover().ok).toBe(true)
    expect(read()).toMatchObject({
      coverPath: { value: 'images/covers/new.png', saveable: true },
      currentPage: { value: 4, saveable: true },
      visitedSessions: { value: [oldVisit, firstVisit], saveable: true },
      title: 'Original title',
    })
    expect(save({ ...input, visitedAt: secondVisit }).visitedSessions).toEqual([oldVisit, firstVisit, secondVisit])
    expect(save({ ...input, visitedAt: firstVisit }).visitedSessions).toEqual([oldVisit, firstVisit, secondVisit])
  })

  it('uses a legacy filePath only when the canonical resourcePath is absent', () => {
    const { dbPath, save, input } = fixture()
    const db = new Database(dbPath)
    try {
      const update = db.prepare("UPDATE manga SET jsonData = json_set(json_remove(jsonData, '$.resourcePath'), '$.filePath', ?)")
      update.run(input.sourcePath)
    } finally { db.close() }
    expect(save({ ...input, currentPage: 8 })).toEqual({ ok: true })
  })

  it('requires a canonical membership, exact raw stored path and owning folder for a folder sender', () => {
    const { save, read, input } = fixture()
    expect(save({ ...input, sourcePageId: 'videos', currentPage: 4 })).toMatchObject({ ok: false, code: 'RESOURCE_SCOPE_CHANGED' })
    expect(save({ ...input, sourcePath: 'unmounted/comic.cbz', currentPage: 4 }))
      .toMatchObject({ ok: false, code: 'RESOURCE_SOURCE_CHANGED' })
    expect(save({ ...input, currentPage: 4 }, 'folder-b')).toMatchObject({ ok: false, code: 'RESOURCE_SCOPE_CHANGED' })
    expect(save({ ...input, currentPage: 4 }, null)).toMatchObject({ ok: false, code: 'RESOURCE_SCOPE_CHANGED' })
    expect(save({ ...input, currentPage: 0 })).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
    expect(save({ ...input, coverPath: 'other.png', currentPage: 7 })).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
    expect(read().currentPage.value).toBe(1)
    expect(save({ ...input, sourcePageId: 'custom-1760000000000-01234567', currentPage: 2 })).toEqual({ ok: true })
    expect(save({ ...input, currentPage: 3 }, 'folder-a')).toEqual({ ok: true })
  })
})
