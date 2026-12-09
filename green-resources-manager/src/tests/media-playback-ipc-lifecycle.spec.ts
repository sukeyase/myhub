// @vitest-environment node
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const nodeRequire = createRequire(import.meta.url)
const Database = nodeRequire('better-sqlite3')
const { createMediaPlaybackService } = nodeRequire('../../electron/database/media-playback')
const { registerMediaPlaybackIpcHandlers } = nodeRequire('../../electron/ipc/media-playback-handlers')
const { configureSenderValidation } = nodeRequire('../../electron/utils/validate-sender-frame')
const {
  clearTrustedWebContents,
  registerTrustedWebContents,
  unregisterTrustedWebContents,
} = nodeRequire('../../electron/utils/trusted-webcontents')
const temporaryDirectories: string[] = []

class FakeWebContents extends EventEmitter {
  destroyed = false
  constructor(public id: number) { super() }
  isDestroyed() { return this.destroyed }
}

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-audio-owner-lifecycle-'))
  temporaryDirectories.push(directory)
  const databasePath = join(directory, 'library.db')
  const audioPath = join(directory, 'song-a.wav')
  writeFileSync(audioPath, 'audio')
  writeFileSync(join(directory, 'song-a.lrc'), '[00:03.12]Owned lyric')
  const database = new Database(databasePath)
  try {
    database.exec(`
      CREATE TABLE audio (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL);
      CREATE TABLE video (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL);
      CREATE TABLE resource_activity (
        id TEXT PRIMARY KEY, resourceId TEXT NOT NULL, resourceType TEXT NOT NULL,
        pageId TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('view','open','play','read')),
        occurredAt TEXT NOT NULL
      );
    `)
    database.pragma('user_version = 8')
    database.prepare('INSERT INTO audio VALUES (?, ?)').run('song-a', JSON.stringify({
      name: 'Song A', resourceType: 'audio', resourcePath: audioPath,
    }))
    database.prepare('INSERT INTO video VALUES (?, ?)').run('video-a', JSON.stringify({
      name: 'Video A', resourceType: 'video', resourcePath: audioPath,
    }))
  } finally { database.close() }
  const service = createMediaPlaybackService({ Database, resolveDatabasePath: () => databasePath, now: () => 1_000_000,
    resolveMediaPath: (_binding: unknown, source: string) => ({ success: true, status: 'AVAILABLE', resolvedPath: source }),
  })
  const handlers = new Map<string, Function>()
  registerMediaPlaybackIpcHandlers({ handle: (channel: string, handler: Function) => handlers.set(channel, handler) }, {
    service,
    getVideoBinding: () => null,
    acknowledgeVideoClose: () => ({ ok: false, code: 'NOT_READY' }),
  })
  return { databasePath, audioPath, service, handlers }
}

function registerSender(sender: FakeWebContents, role: 'main' | 'folder') {
  registerTrustedWebContents(sender, role)
  return {
    sender,
    senderFrame: {
      parent: null,
      url: role === 'folder' ? 'http://localhost:5173/#/folder/fixture' : 'http://localhost:5173/',
    },
  }
}

afterEach(() => {
  clearTrustedWebContents()
  configureSenderValidation({
    isDev: process.env.NODE_ENV === 'development' || !!process.env.VITE_DEV_SERVER_URL,
    indexPath: null,
    pagesRoot: null,
  })
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe('audio playback IPC sender lifecycle', () => {
  it.each([
    { role: 'main' as const, id: 7441 },
    { role: 'folder' as const, id: 7442 },
  ])('releases the $role audio owner on renderer loss and keeps the last accepted checkpoint', async ({ role, id }) => {
    configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
    const { databasePath, service, handlers } = fixture()
    const sender = new FakeWebContents(id)
    const event = registerSender(sender, role)
    const closeOwner = vi.spyOn(service, 'closeOwner')

    const firstBegin = await handlers.get('playback:begin')!(event, { resourceType: 'audio', resourceId: 'song-a' })
    expect(firstBegin.ok).toBe(true)
    const begun = await handlers.get('playback:begin')!(event, { resourceType: 'audio', resourceId: 'song-a' })
    expect(begun.ok).toBe(true)
    expect(sender.listenerCount('render-process-gone')).toBe(1)
    expect(sender.listenerCount('destroyed')).toBe(1)
    expect(await handlers.get('playback:update')!(event, {
      lease: begun.lease, sequence: 1, positionMs: 8_350, durationMs: 60_000, completed: false,
    })).toMatchObject({ ok: true })
    expect(service.inspect().activeLeaseCount).toBe(1)

    sender.emit('render-process-gone', {}, { reason: 'crashed' })
    expect(service.inspect().activeLeaseCount).toBe(0)
    expect(service.readProgress({ resourceType: 'audio', resourceId: 'song-a' }))
      .toMatchObject({ ok: true, progress: { positionMs: 8_350 } })
    expect(closeOwner).toHaveBeenCalledTimes(1)
    expect(closeOwner).toHaveBeenCalledWith(`electron:audio:${id}`)

    sender.destroyed = true
    sender.emit('destroyed')
    expect(service.inspect().activeLeaseCount).toBe(0)
    expect(closeOwner).toHaveBeenCalledTimes(1)
    unregisterTrustedWebContents(sender)

    const database = new Database(databasePath, { readonly: true, fileMustExist: true })
    try {
      expect(database.prepare('SELECT positionMs FROM media_playback_state WHERE resourceId = ?').get('song-a'))
        .toEqual({ positionMs: 8_350 })
    } finally { database.close() }
  })

  it('does not let a vanished older sender release a newer owner’s lease', async () => {
    configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
    const { service, handlers } = fixture()
    const oldSender = new FakeWebContents(7451)
    const newSender = new FakeWebContents(7452)
    const oldEvent = registerSender(oldSender, 'folder')
    const newEvent = registerSender(newSender, 'main')

    const oldBegin = await handlers.get('playback:begin')!(oldEvent, { resourceType: 'audio', resourceId: 'song-a' })
    await handlers.get('playback:update')!(oldEvent, {
      lease: oldBegin.lease, sequence: 1, positionMs: 5_000, durationMs: 60_000, completed: false,
    })
    const newBegin = await handlers.get('playback:begin')!(newEvent, { resourceType: 'audio', resourceId: 'song-a' })
    expect(service.inspect().activeLeaseCount).toBe(1)

    oldSender.emit('render-process-gone', {}, { reason: 'crashed' })
    expect(service.inspect().activeLeaseCount).toBe(1)
    expect(await handlers.get('playback:update')!(newEvent, {
      lease: newBegin.lease, sequence: 1, positionMs: 7_500, durationMs: 60_000, completed: false,
    })).toMatchObject({ ok: true })

    newSender.destroyed = true
    newSender.emit('destroyed')
    oldSender.destroyed = true
    oldSender.emit('destroyed')
    expect(service.inspect().activeLeaseCount).toBe(0)
    unregisterTrustedWebContents(oldSender)
    unregisterTrustedWebContents(newSender)
  })
})


it('exposes a sidecar only for an updated owner lease matching the exact audio source and live binding', async () => {
  configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
  const { databasePath, audioPath, service, handlers } = fixture()
  const owner = registerSender(new FakeWebContents(9301), 'main')
  const other = registerSender(new FakeWebContents(9302), 'folder')
  const begin = handlers.get('playback:begin')!
  const update = handlers.get('playback:update')!
  const read = handlers.get('read-audio-sidecar')!
  const identity = { resourceType: 'audio', resourceId: 'song-a' }
  const unavailable = { status: 'unavailable' }
  const sample = { sequence: 1, positionMs: 0, durationMs: 10_000, completed: false }
  const mismatched = await begin(owner, { ...identity, audioSourcePath: audioPath + '.elsewhere' })
  expect(await update(owner, { ...sample, lease: mismatched.lease })).toMatchObject({ ok: true })
  expect(await read(owner, mismatched.lease)).toEqual(unavailable)
  const { lease } = await begin(owner, { ...identity, audioSourcePath: audioPath })
  expect(await read(owner, lease)).toEqual(unavailable)
  expect(await update(owner, { ...sample, lease })).toMatchObject({ ok: true })
  expect(await read(owner, { lease, path: audioPath })).toEqual(unavailable)
  expect(await read(other, lease)).toEqual(unavailable)
  expect(await read(owner, lease)).toEqual({ status: 'ready', rows: [{ time: 3.12, text: 'Owned lyric' }] })
  const database = new Database(databasePath)
  try {
    database.prepare('UPDATE audio SET jsonData = ? WHERE id = ?').run(
      JSON.stringify({ resourceType: 'audio', resourcePath: audioPath, storageBinding: { changed: true } }), 'song-a',
    )
  } finally { database.close() }
  expect(await read(owner, lease)).toEqual(unavailable)
  const video = service.begin({ resourceType: 'video', resourceId: 'video-a', owner: 'electron:audio:9301', audioSourcePath: audioPath })
  expect(video.ok).toBe(true)
  expect(service.update({ ...sample, lease: video.lease }, 'electron:audio:9301').ok).toBe(true)
  expect(await read(owner, video.lease)).toEqual(unavailable)
  owner.sender.emit('render-process-gone')
  expect(await read(owner, lease)).toEqual(unavailable)
})
