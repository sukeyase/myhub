// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')
const { createEpisodeQueue, discoverSubtitles, readSubtitle, trustedVideo } = require('../../electron/window/video-window-files')
const { createVideoEpisodeScopeReader } = require('../../electron/window/video-episode-scope')

let fixture: string
beforeEach(() => { fixture = mkdtempSync(join(tmpdir(), 'myhub-video-files-')) })
afterEach(() => rmSync(fixture, { recursive: true, force: true }))

const srt = '1\r\n00:00:01,250 --> 00:00:02,750\r\n<i>字幕</i>\r\n'

describe('bound video and subtitle sources', () => {
  it('accepts only the video stem and language variants, and decodes UTF-8 and GB18030', async () => {
    const video = join(fixture, 'movie.mp4')
    writeFileSync(video, 'video')
    writeFileSync(join(fixture, 'movie.srt'), srt)
    writeFileSync(join(fixture, 'movie.zh-CN.srt'), Buffer.concat([
      Buffer.from('1\n00:00:00,750 --> 00:00:01,500\n'),
      Buffer.from([0xd6, 0xd0, 0xce, 0xc4]),
    ]))
    writeFileSync(join(fixture, 'movie.extra.vtt'), 'WEBVTT\n\nNOTE ignore me\n\n00:00.250 --> 00:01.500\n可见\n')
    writeFileSync(join(fixture, 'movie.zh-Hans.forced.srt'), srt)
    writeFileSync(join(fixture, 'movie2.zh.srt'), srt)
    writeFileSync(join(fixture, 'different.srt'), srt)
    const tracks = await discoverSubtitles(video)
    expect(tracks).toHaveLength(4)
    expect(tracks).toEqual(expect.arrayContaining([
      { label: 'movie.zh-Hans.forced.srt', cues: [{ start: 1.25, end: 2.75, text: '字幕' }] },
      { label: 'movie.srt', cues: [{ start: 1.25, end: 2.75, text: '字幕' }] },
      { label: 'movie.zh-CN.srt', cues: [{ start: 0.75, end: 1.5, text: '中文' }] },
      { label: 'movie.extra.vtt', cues: [{ start: 0.25, end: 1.5, text: '可见' }] },
    ]))
  })

  it('rejects oversized, malformed, alternate extensions and junction ancestry', async () => {
    const source = join(fixture, 'actual')
    const alias = join(fixture, 'alias')
    mkdirSync(source)
    symlinkSync(source, alias, process.platform === 'win32' ? 'junction' : 'dir')
    writeFileSync(join(source, 'movie.mp4'), 'video')
    writeFileSync(join(source, 'movie.srt'), srt)
    writeFileSync(join(fixture, 'oversize.srt'), Buffer.alloc(2 * 1024 * 1024 + 1))
    writeFileSync(join(fixture, 'malformed.vtt'), srt)
    writeFileSync(join(fixture, 'renamed.txt'), srt)
    expect(await trustedVideo(join(alias, 'movie.mp4'))).toBeNull()
    expect(await readSubtitle(join(alias, 'movie.srt'))).toBeNull()
    expect(await readSubtitle(join(fixture, 'oversize.srt'))).toBeNull()
    expect(await readSubtitle(join(fixture, 'malformed.vtt'))).toBeNull()
    expect(await readSubtitle(join(fixture, 'renamed.txt'))).toBeNull()
  })

  it('uses natural order and opaque IDs for same-directory siblings', async () => {
    for (const name of ['episode 10.mp4', 'episode 2.mp4', 'unrelated.txt']) writeFileSync(join(fixture, name), 'source')
    const anchor = { file: join(fixture, 'episode 10.mp4'), resourceId: 'catalog-10' }
    const { queue, activeId } = await createEpisodeQueue(anchor)
    expect([...queue.values()].map(entry => entry.label)).toEqual(['episode 2.mp4', 'episode 10.mp4'])
    expect(queue.get(activeId)).toMatchObject({ resourceId: 'catalog-10' })
    expect(activeId).toMatch(/^[a-f0-9-]{36}$/)
  })
})

describe('catalog scopes behind the video queue', () => {
  it('derives cross-directory group and folder members and accepts only contained Anime entries', async () => {
    const databasePath = join(fixture, 'isolated.db')
    const db = new Database(databasePath)
    const animeRoot = join(fixture, 'anime')
    const nested = join(animeRoot, 'specials')
    const oldRoot = process.platform === 'win32' ? 'D:\\Series' : '/previous-drive/Series'
    const oldEpisode = join(oldRoot, 'specials', 'second.mp4')
    mkdirSync(nested, { recursive: true })
    const paths = {
      main: join(fixture, 'movie.mp4'),
      next: join(nested, 'second.mp4'),
      episode: join(animeRoot, 'first.mp4'),
    }
    for (const file of Object.values(paths)) writeFileSync(file, 'video')
    try {
      db.exec('CREATE TABLE movie(id TEXT, jsonData TEXT); CREATE TABLE animation(id TEXT, jsonData TEXT); CREATE TABLE media_group_members(groupId TEXT, resourceType TEXT, resourceId TEXT, sortOrder INTEGER); CREATE TABLE resource_folders(id TEXT)')
      const movie = db.prepare('INSERT INTO movie VALUES (?, ?)')
      movie.run('main', JSON.stringify({ resourceType: { value: 'movie' }, resourcePath: { value: paths.main }, parentFolderId: 'folder' }))
      movie.run('next', JSON.stringify({ resourceType: 'video', resourcePath: paths.next, parentFolderId: 'folder' }))
      movie.run('episode', JSON.stringify({ resourceType: 'video', resourcePath: paths.episode }))
      db.exec("INSERT INTO media_group_members VALUES ('group', 'video', 'next', 1), ('group', 'video', 'main', 0); INSERT INTO resource_folders VALUES ('folder')")
      db.prepare('INSERT INTO animation VALUES (?, ?)').run('series', JSON.stringify({
        resourcePath: { value: oldRoot }, storageBinding: { relativePath: 'anime' },
        folderVideos: [{ path: oldEpisode }, { path: paths.next }, { path: paths.main }],
      }))
    } finally { db.close() }

    const scope = createVideoEpisodeScopeReader({
      Database, resolveDatabasePath: () => databasePath,
      resolveMediaPath: async (binding: { relativePath: string } | null, file: string) => ({
        success: true, status: 'AVAILABLE', resolvedPath: binding ? join(fixture, binding.relativePath) : file,
      }),
    })
    const expected = [{ file: paths.main, resourceId: 'main' }, { file: paths.next, resourceId: 'next' }]
    expect(await scope({ kind: 'group', id: 'group' })).toEqual(expected)
    expect(await scope({ kind: 'folder', id: 'folder' })).toEqual(expected)
    expect(await scope({ kind: 'anime', id: 'series' })).toEqual([{ file: paths.episode }, { file: paths.next }, { file: paths.next }])
    expect(await scope({ kind: 'anime', id: 'series' }, { file: paths.next })).toContainEqual({ file: paths.next })
    expect(await scope({ kind: 'anime', id: 'series' }, { file: paths.main })).toEqual([])
    expect(await scope({ kind: 'group', id: 'group' }, { resourceId: 'episode' })).toEqual([])
  })
})
