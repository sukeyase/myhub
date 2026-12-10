// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'

const load = createRequire(import.meta.url)
const ZipArchive = load('adm-zip')
const { createMediaBookmarks } = load('../../electron/database/media-bookmarks')
const { createMediaPlaybackService } = load('../../electron/database/media-playback')
const { registerMediaBookmarkHandlers } = load('../../electron/ipc/media-bookmark-handlers')
const { registerMediaPlaybackIpcHandlers } = load('../../electron/ipc/media-playback-handlers')
const { clearTrustedWebContents, registerTrustedWebContents } = load('../../electron/utils/trusted-webcontents')
const { configureSenderValidation } = load('../../electron/utils/validate-sender-frame')
const directories: string[] = []

// Header with valid 4x3 SOF dimensions, used with an injected Electron decoder.
const jpeg = Buffer.from('ffd8ffc0000b080003000401011100ffd9', 'hex')
const dataUrl = 'data:image/jpeg;base64,' + jpeg.toString('base64')

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'myhub-k2-native-'))
  directories.push(root)
  const databasePath = join(root, 'database.db')
  const manga = join(root, 'comic')
  const movie = join(root, 'owned.mp4')
  mkdirSync(manga)
  writeFileSync(movie, 'synthetic movie')
  for (const page of ['1.jpg', '10.jpg', '2.jpg']) writeFileSync(join(manga, page), jpeg)
  const db = new Database(databasePath)
  db.pragma('user_version = 8')
  for (const type of ['video', 'audio', 'manga']) {
    db.exec('CREATE TABLE ' + type + ' (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    db.prepare('INSERT INTO ' + type + ' VALUES (?, ?)').run('shared-id', JSON.stringify({
      resourceType: type, resourcePath: { value: type === 'manga' ? manga : movie },
      coverPath: { value: 'older.jpg', saveable: true }, otherField: 'preserved',
    }))
  }
  db.close()
  const resolveMediaPath = (_binding: unknown, path: string) => ({ success: true, status: 'AVAILABLE', resolvedPath: path })
  const options = { Database, resolveDatabasePath: () => databasePath, resolveMediaPath }
  const bookmarks = createMediaBookmarks(options)
  const playback = createMediaPlaybackService(options)
  const libraryId = playback.getLibraryId().libraryId
  const video = { resourceType: 'video', resourceId: 'shared-id', libraryId }
  const mangaRef = { resourceType: 'manga', resourceId: 'shared-id' }
  const handlers = new Map<string, Function>()
  const ipc = { handle: (channel: string, handler: Function) => handlers.set(channel, handler) }
  const playerPath = join(root, 'video-player.html')
  const mainSender = { id: 20, isDestroyed: () => false }
  const videoSender = { id: 21, isDestroyed: () => false }
  const petSender = { id: 22, isDestroyed: () => false }
  configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
  registerTrustedWebContents(mainSender, 'main')
  registerTrustedWebContents(videoSender, 'video', { type: 'video', path: playerPath })
  registerTrustedWebContents(petSender, 'pet', { type: 'pet', path: playerPath })
  const event = (sender = mainSender) => ({
    sender,
    senderFrame: { parent: null, url: sender === mainSender ? 'http://localhost:5173/' : pathToFileURL(playerPath).href },
  })
  const onCoverUpdated = vi.fn()
  const openVideoWindow = vi.fn(async () => ({ success: true }))
  const createFromBuffer = vi.fn(() => ({ isEmpty: () => false, toJPEG: () => jpeg }))
  registerMediaBookmarkHandlers(ipc, {
    bookmarks, playback, resolveMediaPath, getVideoBinding: () => ({ ...video, databasePath, generation: 0, file: movie }),
    openVideoWindow, onCoverUpdated, nativeImage: { createFromBuffer },
  })
  registerMediaPlaybackIpcHandlers(ipc, {
    service: playback, getVideoBinding: () => ({ ...video, bookmarkPositionMs: 1234 }),
    acknowledgeVideoClose: () => ({ ok: true }),
  })
  const call = (channel: string, sender: typeof mainSender, ...args: unknown[]) => handlers.get(channel)!(event(sender), ...args)
  return { root, databasePath, video, mangaRef, bookmarks, mainSender, videoSender, petSender, call, movie, libraryId,
    openVideoWindow, onCoverUpdated, createFromBuffer }
}

afterEach(() => {
  clearTrustedWebContents()
  configureSenderValidation({ isDev: false, indexPath: null, pagesRoot: null })
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe('K-2 native media bookmarks, managed images and final progress', () => {
  it('keeps ordered typed bookmarks at schema v8 and cleans up only deleted media identities', () => {
    const { databasePath, bookmarks, video, mangaRef } = fixture()
    const later = bookmarks.run(video, 'add', { positionMs: 999, label: 'Later', note: 'detail' }).bookmark
    const earlier = bookmarks.run(video, 'add', { positionMs: 10, label: 'Earlier' }).bookmark
    expect(later.id).toMatch(/^[a-f0-9-]{36}$/)
    expect(bookmarks.run(video, 'list').bookmarks.map((bookmark: { id: string }) => bookmark.id)).toEqual([earlier.id, later.id])
    expect(bookmarks.run(video, 'update', { id: later.id, label: 'Renamed' }).bookmark)
      .toMatchObject({ label: 'Renamed', note: 'detail', createdAtMs: later.createdAtMs })
    expect(bookmarks.run(video, 'update', { id: later.id, note: null }).bookmark.note).toBeNull()
    expect(bookmarks.run(video, 'add', { positionMs: 2, label: '字'.repeat(121) })).toMatchObject({ ok: false })
    expect(bookmarks.run(mangaRef, 'delete', { id: later.id })).toEqual({ ok: false, code: 'NOT_FOUND' })
    expect(bookmarks.run(mangaRef, 'add', { pageIndex: 3 }).bookmark).toMatchObject({ pageIndex: 3, positionMs: 3 })
    expect(bookmarks.run({ ...video, resourceType: 'audio' }, 'add', { positionMs: 4 }).ok).toBe(true)
    const db = new Database(databasePath)
    try {
      expect(db.pragma('user_version', { simple: true })).toBe(8)
      db.exec('DELETE FROM video; DELETE FROM manga')
      expect(db.prepare('SELECT resourceType FROM media_bookmarks').all()).toEqual([{ resourceType: 'audio' }])
    } finally { db.close() }
  })

  it('does not install bookmarks on an unsupported legacy schema', () => {
    const { databasePath, bookmarks, mangaRef } = fixture()
    const db = new Database(databasePath)
    try {
      db.pragma('user_version = 7')
      expect(bookmarks.run(mangaRef, 'list')).toEqual({ ok: false, code: 'BOOKMARKS_UNAVAILABLE' })
      expect(db.prepare("SELECT name FROM sqlite_schema WHERE name = 'media_bookmarks'").get()).toBeUndefined()
    } finally { db.close() }
  })

  it('enforces window roles, scopes writes to the active movie and opens the verified bookmarked position', async () => {
    const { call, videoSender, mainSender, petSender, movie, databasePath, openVideoWindow, libraryId } = fixture()
    expect(await call('video:bookmarks:add', mainSender, { positionMs: 200 })).toMatchObject({ ok: false })
    expect(await call('video:bookmarks:list', petSender)).toMatchObject({ ok: false })
    expect(await call('video:bookmarks:add', videoSender, { positionMs: 200, resourceId: 'other' })).toMatchObject({ ok: false })
    const added = await call('video:bookmarks:add', videoSender, { positionMs: 200 })
    expect(added).toMatchObject({ ok: true, bookmark: { resourceId: 'shared-id', positionMs: 200 } })
    const bookmarkOpen = { resourceId: 'shared-id', id: added.bookmark.id }
    expect(await call('video:open-bookmark', mainSender, { ...bookmarkOpen, themePack: 'unknown' })).toMatchObject({ ok: false })
    expect(await call('video:open-bookmark', mainSender, { ...bookmarkOpen, colorScheme: 'unknown' })).toMatchObject({ ok: false })
    expect(openVideoWindow).not.toHaveBeenCalled()
    expect(await call('video:open-bookmark', mainSender, { ...bookmarkOpen, themePack: 'b', colorScheme: 'dark' })).toEqual({ ok: true })
    expect(openVideoWindow).toHaveBeenCalledWith(movie, expect.objectContaining({
      themePack: 'b', colorScheme: 'dark',
      authorizedBookmark: { positionMs: 200, databasePath, libraryId },
    }))
    expect(await call('playback:read', videoSender)).toMatchObject({ ok: true, bookmarkPositionMs: 1234 })
  })

  it('validates JPEG and the current manga entry, then patches only the existing cover field', async () => {
    const { call, videoSender, mainSender, databasePath, root, onCoverUpdated, createFromBuffer } = fixture()
    expect(await call('video:save-frame', videoSender, { purpose: 'cover', dataUrl, path: 'other' })).toMatchObject({ ok: false })
    expect(await call('video:save-frame', videoSender, { purpose: 'cover', dataUrl: 'data:image/jpeg;base64,YQ==' })).toMatchObject({ ok: false })
    expect(createFromBuffer).not.toHaveBeenCalled()
    expect(await call('video:save-frame', videoSender, { purpose: 'snapshot', dataUrl })).toEqual({ ok: true })
    const frame = await call('video:save-frame', videoSender, { purpose: 'cover', dataUrl })
    expect(frame.coverPath).toMatch(/^videos\/covers\/cover_.*\.jpg$/)
    expect(readFileSync(join(root, frame.coverPath))).toEqual(jpeg)
    expect(await call('manga:set-page-cover', mainSender, { resourceId: 'shared-id', pageIndex: 1, pageName: '10.jpg' }))
      .toMatchObject({ ok: false })
    const page = await call('manga:set-page-cover', mainSender, { resourceId: 'shared-id', pageIndex: 1, pageName: '2.jpg' })
    expect(page.coverPath).toMatch(/^images\/covers\/cover_.*\.jpg$/)
    expect(onCoverUpdated).toHaveBeenCalledWith({ resourceType: 'manga', resourceId: 'shared-id', coverPath: page.coverPath })
    const db = new Database(databasePath, { readonly: true })
    try {
      const row = db.prepare('SELECT jsonData FROM video').get() as { jsonData: string }
      expect(JSON.parse(row.jsonData)).toMatchObject({ coverPath: { value: frame.coverPath, saveable: true }, otherField: 'preserved' })
    } finally { db.close() }
  })

  it('rejects a frame after the library resource path is edited while the video window remains open', async () => {
    const { call, videoSender, root, databasePath, createFromBuffer } = fixture()
    const db = new Database(databasePath)
    try {
      db.prepare("UPDATE video SET jsonData = json_set(jsonData, '$.resourcePath.value', ?)").run(join(root, 'replaced.mp4'))
    } finally { db.close() }
    expect(await call('video:save-frame', videoSender, { purpose: 'cover', dataUrl })).toEqual({ ok: false, code: 'MEDIA_SCOPE_CHANGED' })
    expect(createFromBuffer).not.toHaveBeenCalled()
  })

  it('uses the bounded CBZ reader with the same sort and exact archive entry identity', async () => {
    const { call, mainSender, root, databasePath, createFromBuffer } = fixture()
    const archive = new ZipArchive()
    const archivePath = join(root, 'comic.cbz')
    for (const name of ['pages/10.jpg', 'pages/2.jpg', 'pages/1.jpg']) archive.addFile(name, jpeg)
    archive.writeZip(archivePath)
    const db = new Database(databasePath)
    try {
      db.prepare("UPDATE manga SET jsonData = json_set(jsonData, '$.resourcePath.value', ?)").run(archivePath)
    } finally { db.close() }
    expect(await call('manga:set-page-cover', mainSender, {
      resourceId: 'shared-id', pageIndex: 1, pageName: '../outside.jpg',
    })).toMatchObject({ ok: false })
    expect(createFromBuffer).not.toHaveBeenCalled()
    expect(await call('manga:set-page-cover', mainSender, {
      resourceId: 'shared-id', pageIndex: 1, pageName: 'pages/2.jpg',
    })).toMatchObject({ ok: true, coverPath: expect.stringMatching(/^images\/covers\//) })
  })

  it('commits the final video sample before releasing the lease and rejects late writes', async () => {
    const { call, videoSender, mainSender } = fixture()
    const { lease } = await call('playback:begin', videoSender)
    const previous = { lease, sequence: 1, positionMs: 1000, durationMs: 10000, completed: false }
    const finalSample = { ...previous, sequence: 2, positionMs: 9800, completed: true }
    expect(await call('playback:close', mainSender, { lease, finalSample })).toMatchObject({ ok: false })
    expect(await call('playback:close', videoSender, { lease, finalSample })).toEqual({ ok: true })
    expect(await call('playback:update', videoSender, previous)).toEqual({ ok: false, code: 'STALE_LEASE' })
    expect(await call('playback:read', videoSender)).toMatchObject({
      ok: true, progress: { positionMs: 9800, durationMs: 10000, completed: true },
    })
  })
})
