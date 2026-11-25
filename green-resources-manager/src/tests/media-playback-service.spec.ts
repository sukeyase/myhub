// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'

const nodeRequire = createRequire(import.meta.url)
const { createMediaPlaybackService } = nodeRequire('../../electron/database/media-playback')
const { inspectOpenDatabase } = nodeRequire('../../electron/services/database-restore-semantic-inspection')
const tempDirectories: string[] = []

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-media-playback-'))
  tempDirectories.push(directory)
  const databasePath = join(directory, 'library.db')
  const database = new Database(databasePath)
  database.exec(`
    CREATE TABLE games (id TEXT, jsonData TEXT);
    CREATE TABLE settings (id TEXT, jsonData TEXT);
    CREATE TABLE user (id TEXT, jsonData TEXT);
    CREATE TABLE pages (id TEXT, name TEXT);
    CREATE TABLE categories (id TEXT);
    CREATE TABLE resource_tags (resourceId TEXT, resourceType TEXT, tagCanonical TEXT);
    CREATE TABLE audio (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL);
    CREATE TABLE video (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL);
    CREATE TABLE resource_activity (
      id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL,
      pageId TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('view','open','play','read')),
      occurredAt TEXT NOT NULL
    );
  `)
  database.pragma('user_version = 8')
  database.prepare('INSERT INTO audio VALUES (?, ?)').run('track-a', JSON.stringify({
    resourceType: 'audio', name: 'Track A', resourcePath: 'C:\\library\\track-a.wav',
  }))
  database.prepare('INSERT INTO video VALUES (?, ?)').run('movie-a', JSON.stringify({
    resourceType: 'video', name: 'Movie A', resourcePath: 'C:\\library\\movie-a.mp4',
  }))
  database.close()
  return { directory, databasePath }
}

afterEach(() => {
  for (const directory of tempDirectories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe('media playback persistence and leases', () => {
  it('adds its optional schema lazily without changing the v8 restore identity', () => {
    const data = fixture()
    const service = createMediaPlaybackService({ Database, resolveDatabasePath: () => data.databasePath })

    const library = service.getLibraryId()
    expect(library.ok).toBe(true)
    expect(library.libraryId).toMatch(/^[0-9a-f-]{36}$/i)

    const database = new Database(data.databasePath, { readonly: true, fileMustExist: true })
    try {
      expect(database.pragma('user_version', { simple: true })).toBe(8)
      expect(inspectOpenDatabase(database)).toEqual({
        ok: true,
        schemaVersion: 8,
        verification: 'existing-database-readonly',
        restoreReady: false,
      })
      expect(database.prepare("SELECT name FROM sqlite_schema WHERE name LIKE 'media_playback_%' ORDER BY name").all())
        .toEqual([
          { name: 'media_playback_audio_cleanup' },
          { name: 'media_playback_library' },
          { name: 'media_playback_state' },
          { name: 'media_playback_video_cleanup' },
        ])
    } finally { database.close() }
  })

  it('reuses a private media locator and returns server-clock progress with a monotonic revision', () => {
    const data = fixture()
    let serverTime = 100_000
    let nextId = 0
    const service = createMediaPlaybackService({
      Database,
      resolveDatabasePath: () => data.databasePath,
      now: () => serverTime,
      randomId: () => (++nextId).toString(16).padStart(22, '0'),
    })
    const first = service.ensureIdentity({ resourceType: 'audio', resourceId: 'track-a' })
    const second = service.ensureIdentity({ resourceType: 'audio', resourceId: 'track-a' })
    expect(first).toMatchObject({ ok: true, playbackId: second.playbackId, libraryId: second.libraryId })
    expect(service.readProgress({ resourceType: 'audio', resourceId: 'track-a', libraryId: first.libraryId }))
      .toEqual({ ok: true, progress: null, revision: 0 })

    const begun = service.begin({ resourceType: 'audio', resourceId: 'track-a', owner: 'desktop-audio:7' })
    expect(begun).toEqual({ ok: true, lease: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), progress: null })
    const sample = { lease: begun.lease, sequence: 1, positionMs: 15_250, durationMs: 82_000, completed: false }
    expect(service.update(sample, 'desktop-audio:7')).toMatchObject({ ok: true, revision: 1, updatedAtMs: 100_000 })
    expect(service.update(sample, 'desktop-audio:7')).toEqual({ ok: true, duplicate: true })

    serverTime = 101_500
    expect(service.update({ ...sample, sequence: 3, positionMs: 18_000 }, 'desktop-audio:7'))
      .toMatchObject({ ok: true, revision: 2, updatedAtMs: 101_500 })
    expect(service.update({ ...sample, sequence: 2, positionMs: 17_000 }, 'desktop-audio:7'))
      .toEqual({ ok: false, code: 'STALE_SEQUENCE' })
    expect(service.update({ ...sample, sequence: 3, positionMs: 19_000 }, 'desktop-audio:7'))
      .toEqual({ ok: false, code: 'SEQUENCE_CONFLICT' })
    expect(service.update({ ...sample, sequence: 4, clientTime: 101_501 } as any, 'desktop-audio:7'))
      .toEqual({ ok: false, code: 'INVALID_INPUT' })

    expect(service.readProgress({ resourceType: 'audio', resourceId: 'track-a' })).toMatchObject({
      ok: true,
      progress: { positionMs: 18_000, durationMs: 82_000, completed: false, updatedAtMs: 101_500, revision: 2 },
    })
    const recent = service.listRecent({ libraryId: first.libraryId, limit: 10 })
    expect(recent).toMatchObject({ ok: true, items: [{ playbackId: first.playbackId, progress: { positionMs: 18_000 } }] })
    expect(service.resolvePlaybackId({ libraryId: first.libraryId, playbackId: first.playbackId }))
      .toMatchObject({ ok: true, reference: { type: 'audio', id: 'track-a' } })
  })

  it('logs shared play activity once on the first accepted update and invalidates a closed lease', () => {
    const data = fixture()
    let serverTime = 200_000
    const service = createMediaPlaybackService({
      Database,
      resolveDatabasePath: () => data.databasePath,
      now: () => serverTime,
    })
    const begun = service.begin({
      resourceType: 'video', resourceId: 'movie-a', owner: 'paired-device-token', recordActivity: true,
    })
    const sample = { lease: begun.lease, sequence: 1, positionMs: 1_000, durationMs: 60_000, completed: false }
    expect(service.update(sample, 'paired-device-token').ok).toBe(true)
    serverTime += 5_000
    expect(service.update({ ...sample, sequence: 2, positionMs: 2_000 }, 'paired-device-token').ok).toBe(true)

    const database = new Database(data.databasePath)
    try {
      expect(database.prepare("SELECT resourceId, resourceType, pageId, action FROM resource_activity").all())
        .toEqual([{ resourceId: 'movie-a', resourceType: 'video', pageId: 'videos', action: 'play' }])
    } finally { database.close() }

    expect(service.close({ lease: begun.lease }, 'paired-device-token')).toEqual({ ok: true })
    expect(service.update({ ...sample, sequence: 3 }, 'paired-device-token')).toEqual({ ok: false, code: 'STALE_LEASE' })
    expect(service.close({ lease: begun.lease }, 'paired-device-token')).toEqual({ ok: false, code: 'STALE_LEASE' })
  })

  it('rejects a previous profile locator and prunes aliases when their resource row is removed', () => {
    const data = fixture()
    const nextProfile = fixture()
    let activePath = data.databasePath
    const service = createMediaPlaybackService({ Database, resolveDatabasePath: () => activePath })
    const identity = service.ensureIdentity({ resourceType: 'audio', resourceId: 'track-a' })
    activePath = nextProfile.databasePath
    expect(service.resolvePlaybackId({ libraryId: identity.libraryId, playbackId: identity.playbackId }))
      .toEqual({ ok: false, code: 'PROFILE_CHANGED' })

    activePath = data.databasePath
    const database = new Database(data.databasePath)
    try {
      database.prepare('DELETE FROM audio WHERE id = ?').run('track-a')
      expect(database.prepare('SELECT 1 FROM media_playback_state WHERE resourceType = ? AND resourceId = ?')
        .get('audio', 'track-a')).toBeUndefined()
    } finally { database.close() }
  })
})
