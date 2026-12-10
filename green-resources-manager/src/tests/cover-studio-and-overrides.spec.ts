// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CoverStudioTarget } from '../types/coverStudio'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')
const { MIGRATIONS } = require('../../electron/database/migrations')
const { createCustomCoverService, rasterMime, encodeCover } = require('../../electron/services/custom-cover-service')
const { ensureCoverOverrideSchema, readCoverAsset } = require('../../electron/database/cover-override-repository')
const { ensureFacetSchema } = require('../../electron/database/facet-index-repository')
const { listGroupsGalleryTx } = require('../../electron/database/media-group-repository')
const { ensureDossierSchema, remove: removeDossier } = require('../../electron/database/dossier-repository')
const { ensureMediaBookmarks } = require('../../electron/database/media-bookmarks')
const { inspectOpenDatabase } = require('../../electron/services/database-restore-semantic-inspection')
const { readDisguiseMode } = require('../../electron/lan/lan-cover')

const ownedRoots: string[] = []
const focal = { focalX: 21, focalY: 73 }
const resource: CoverStudioTarget = { targetKind: 'resource', targetType: 'single-image', targetId: 'image' }
const group: CoverStudioTarget = { targetKind: 'media_group', targetType: '', targetId: 'pack' }
const avatar: CoverStudioTarget = { targetKind: 'dossier_avatar', targetType: '', targetId: 'dossier' }
const banner: CoverStudioTarget = { ...avatar, targetKind: 'dossier_banner' }
const clip: CoverStudioTarget = { targetKind: 'resource', targetType: 'video', targetId: 'clip' }
const album: CoverStudioTarget = { targetKind: 'resource', targetType: 'manga', targetId: 'album' }

function pngHeader(width: number, height: number) {
  const bytes = Buffer.from('89504e470d0a1a0a0000000d494844520000000000000000', 'hex')
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes
}

function jpegFixture(width: number, height: number) {
  const bytes = Buffer.from('ffd8ffc00008080000000001ffd9', 'hex')
  bytes.writeUInt16BE(height, 7)
  bytes.writeUInt16BE(width, 9)
  return bytes
}

function fixtureDecoder() {
  const resize = vi.fn()
  const encode = vi.fn()
  function image(width: number, height: number) {
    return {
      isEmpty: () => false,
      getSize: () => ({ width, height }),
      resize: (options: { width?: number; height?: number; quality: string }): ReturnType<typeof image> => {
        resize(options)
        return options.width
          ? image(options.width, Math.round(options.width * height / width))
          : image(Math.round(options.height! * width / height), options.height!)
      },
      toJPEG(quality: number) {
        encode(quality)
        return jpegFixture(width, height)
      },
    }
  }
  const createFromBuffer = vi.fn((bytes: Buffer) => bytes.toString('ascii', 0, 2) === 'BM'
    ? image(bytes.readInt32LE(18), bytes.readInt32LE(22))
    : image(bytes.readUInt32BE(16), bytes.readUInt32BE(20)))
  return { nativeImage: { createFromBuffer }, resize, encode }
}

function migrate(db: InstanceType<typeof Database>) {
  for (const migration of MIGRATIONS) {
    db.transaction(() => {
      migration.up(db)
      db.pragma('user_version=' + migration.version)
    })()
  }
}

function ownTemp() {
  const root = mkdtempSync(join(tmpdir(), 'myhub-k3-cover-tests-'))
  ownedRoots.push(root)
  return root
}

function library() {
  const root = ownTemp()
  const file = join(root, 'database.db')
  const media = join(root, 'member.png')
  const albumRoot = join(root, 'album-content')
  mkdirSync(albumRoot)
  for (let index = 0; index < 27; index++) writeFileSync(join(albumRoot, 'page' + index + '.png'), pngHeader(800, 1000))
  writeFileSync(media, pngHeader(3200, 2000))
  const video = join(root, 'clip.mp4')
  writeFileSync(video, 'synthetic owned byte-range fixture')
  const db = new Database(file)
  try {
    migrate(db)
    ensureDossierSchema(db)
    ensureMediaBookmarks(db)
    db.prepare('INSERT INTO settings(id,jsonData) VALUES (?,?)').run('main', '{}')
    db.prepare('INSERT INTO singleImage(id,jsonData) VALUES (?,?)').run('image', JSON.stringify({
      id: 'image', resourceType: 'single-image', resourcePath: media, name: 'Member',
    }))
    db.prepare('INSERT INTO video(id,jsonData) VALUES (?,?)').run('clip', JSON.stringify({
      resourceType: 'movie', resourcePath: video, name: 'Clip',
    }))
    db.prepare('INSERT INTO manga(id,jsonData) VALUES (?,?)').run('album', JSON.stringify({
      resourceType: 'manga', resourcePath: albumRoot, name: 'Album',
    }))
    db.exec(`
      INSERT INTO media_bookmarks VALUES ('bookmark','manga','album',26,'Last page',NULL,1,1);
      INSERT INTO media_groups (id,pageId,canonicalGroupKey,displayName,createdAt,updatedAt)
      VALUES ('pack','videos','pack','Pack','start','start');
      INSERT INTO media_group_members VALUES ('main','pack','video','clip','main',0,'start','start');
      INSERT INTO media_group_members VALUES ('picture','pack','singleImage','image','gallery',1,'start','start');
      INSERT INTO resource_dossiers
      VALUES ('dossier','creator','Creator','','[]',NULL,NULL,'{}','','[]','[]',0,0,'start','start');
      INSERT INTO resource_dossier_links VALUES ('dossier','resource','singleImage','image','','featured',0);
    `)
  } finally {
    db.close()
  }
  let active = file
  const decoder = fixtureDecoder()
  const onChanged = vi.fn()
  const service = createCustomCoverService({
    Database, resolveDatabasePath: () => active, readDisguiseMode, nativeImage: decoder.nativeImage, onChanged,
    resolveMediaPath: async (_binding: unknown, registeredPath: string) => ({
      success: true, status: 'AVAILABLE', resolvedPath: registeredPath,
    }),
  })
  const readDb = (callback: (conn: InstanceType<typeof Database>) => unknown) => {
    const connection = new Database(active)
    try { return callback(connection) } finally { connection.close() }
  }
  const cache = (name: string) => join(ownedRoots.find(dir => join(dir, 'database.db') === active)!, 'Thumbnails', 'custom-covers', name)
  const save = (target: CoverStudioTarget) => service.imageSave(service.begin(target), pngHeader(3200, 2000), 'image/png', focal)
  return { service, decoder, onChanged, cache, save, readDb, use: (filePath: string) => { active = filePath } }
}

afterEach(() => {
  for (const root of ownedRoots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('Unified Cover Studio native storage', () => {
  it('checks the true raster type and dimensions before decoding, then resizes and encodes at JPEG quality 88', () => {
    const image = pngHeader(3200, 2000)
    expect(rasterMime(image, 'image/png')).toBe('image/png')
    expect(rasterMime(image, 'image/jpeg')).toBeNull()
    expect(rasterMime(pngHeader(8193, 1))).toBeNull()
    expect(rasterMime(pngHeader(8192, 8192))).toBeNull()
    expect(rasterMime(Buffer.alloc(12 * 1024 * 1024 + 1))).toBeNull()
    expect(rasterMime(Buffer.from('<svg/>'))).toBeNull()
    const decoder = fixtureDecoder()
    expect(encodeCover(decoder.nativeImage, image, 'image/png')).toMatchObject({
      width: 1600, height: 1000, aspectRatio: 1.6, jpeg: jpegFixture(1600, 1000),
    })
    expect(decoder.resize).toHaveBeenCalledWith({ width: 1600, quality: 'best' })
    expect(decoder.encode).toHaveBeenCalledWith(88)
  })

  it('stores one content-addressed file across target types and collects it after the last reset', () => {
    const { service, cache, save, readDb, onChanged } = library()
    const targets = [resource, group, avatar, banner]
    const entries = targets.map(target => {
      const result = save(target)
      expect(result.ok).toBe(true)
      return result.override
    })
    const name = entries[0].coverFileName
    expect(name).toMatch(/^[a-f0-9]{64}\.jpg$/)
    expect(entries.map(entry => entry.coverFileName)).toEqual(Array(4).fill(name))
    expect(readDb(db => db.prepare('SELECT count(*) FROM resource_cover_assets').pluck().get())).toBe(1)
    expect(readFileSync(cache(name))).toEqual(jpegFixture(1600, 1000))
    expect(service.batch(targets).entries.map((entry: { targetId: string }) => entry.targetId)).toEqual(targets.map(target => target.targetId))
    const updated = service.updateFocal(banner, { focalX: 0, focalY: 100 }).override
    expect(updated).toMatchObject({ coverFileName: name, focalX: 0, focalY: 100, aspectRatio: 1.6 })
    expect(updated.coverUrl).not.toBe(entries[3].coverUrl)
    expect(service.get(avatar).override.focalY).toBe(73)
    for (const target of targets.slice(0, -1)) {
      expect(service.reset(target)).toEqual({ ok: true, override: null })
      expect(existsSync(cache(name))).toBe(true)
    }
    expect(service.reset(banner)).toEqual({ ok: true, override: null })
    expect(existsSync(cache(name))).toBe(false)
    expect(readDb(db => readCoverAsset(db, name))).toBeNull()
    expect(onChanged).toHaveBeenCalledWith(group, 'videos')
  })

  it('enforces registered member identities, projects and restores a selected group cover, and prioritizes bookmarked pages', async () => {
    const { service, readDb } = library()
    const role = () => readDb(db => db.prepare("SELECT role FROM media_group_members WHERE id='picture'").pluck().get())
    expect(await service.saveMember(group, { resourceType: 'manga', resourceId: 'album', pageIndex: 26 }, focal))
      .toMatchObject({ ok: false, code: 'SOURCE_NOT_FOUND' })
    expect(await service.saveMember(group, { resourceType: 'singleImage', resourceId: 'image', path: 'x' }, focal))
      .toMatchObject({ ok: false, code: 'INVALID_INPUT' })
    expect(await service.saveMember(group, { resourceType: 'singleImage', resourceId: 'image' }, focal)).toMatchObject({
      ok: true, override: { sourceResourceType: 'singleImage', sourceResourceId: 'image' },
    })
    expect(role()).toBe('cover')
    expect(service.reset(group)).toEqual({ ok: true, override: null })
    expect(role()).toBe('gallery')
    expect((await service.listSources(album)).sources.map((source: { pageIndex: number }) => source.pageIndex))
      .toEqual([26, ...Array.from({ length: 24 }, (_, index) => index)])
    expect((await service.listSources(avatar)).sources[0]).toMatchObject({ resourceType: 'singleImage', resourceId: 'image' })
    expect((await service.saveMember(album, { resourceType: 'manga', resourceId: 'album', pageIndex: 26 }, focal)).override)
      .toMatchObject({ width: 800, height: 1000, sourceResourceId: 'album' })
  })

  it('uses a keyword-matched dossier resource without an explicit link', async () => {
    const { service, readDb } = library()
    readDb(db => {
      db.exec("DELETE FROM resource_dossier_links; INSERT INTO resource_dossier_rules VALUES ('dossier','keyword','','','member')")
      expect(ensureFacetSchema(db).ok).toBe(true)
    })
    const sources = await service.listSources(avatar)
    expect(sources.sources).toEqual([expect.objectContaining({ resourceId: 'image', kind: 'image' })])
    expect(await service.saveMember(avatar, { resourceType: 'singleImage', resourceId: 'image' }, focal))
      .toMatchObject({ ok: true, override: { sourceResourceId: 'image', sourceResourceType: 'singleImage' } })
  })

  it('projects the selected later or main image ahead of an existing cover and restores default priority', async () => {
    const { service, readDb } = library()
    readDb(db => {
      const data = JSON.parse(db.prepare("SELECT jsonData FROM singleImage WHERE id='image'").pluck().get())
      for (const id of ['earlier', 'primary']) {
        db.prepare('INSERT INTO singleImage(id,jsonData) VALUES (?,?)').run(id, JSON.stringify({ ...data, id }))
      }
      db.exec(`
        UPDATE media_group_members SET role='alternateVideo' WHERE id='main';
        INSERT INTO media_group_members VALUES ('earlier','pack','singleImage','earlier','cover',0,'start','start');
        INSERT INTO media_group_members VALUES ('primary','pack','singleImage','primary','main',2,'start','start');
      `)
    })
    const currentCover = () => readDb(db => listGroupsGalleryTx(db).groups[0].cover.resourceId)
    expect(currentCover()).toBe('earlier')
    expect((await service.saveMember(group, { resourceType: 'singleImage', resourceId: 'image' }, focal)).ok).toBe(true)
    expect(currentCover()).toBe('image')
    expect((await service.saveMember(group, { resourceType: 'singleImage', resourceId: 'primary' }, focal)).ok).toBe(true)
    expect(currentCover()).toBe('primary')
    expect(service.reset(group)).toEqual({ ok: true, override: null })
    expect(currentCover()).toBe('earlier')
    expect(readDb(db => db.prepare("SELECT role FROM media_group_members WHERE id='primary'").pluck().get())).toBe('main')
  })

  it('keeps a usable video after the separate album budgets and skips unavailable video sources', async () => {
    const { service, readDb } = library()
    readDb(db => {
      const original = db.prepare("SELECT jsonData FROM manga WHERE id='album'").pluck().get()
      const storeAlbum = db.prepare('INSERT INTO manga(id,jsonData) VALUES (?,?)')
      const storeMember = db.prepare("INSERT INTO media_group_members VALUES (?,'pack',?,?,?,?,'start','start')")
      for (let index = 0; index < 42; index++) {
        const id = 'album-' + index
        storeAlbum.run(id, original)
        storeMember.run('member-' + id, 'manga', id, 'gallery', index + 2)
      }
      db.prepare('UPDATE media_group_members SET sortOrder=? WHERE id=?').run(60, 'main')
      db.prepare('INSERT INTO video(id,jsonData) VALUES (?,?)').run('missing-video', '{"resourceType":"movie"}')
      storeMember.run('missing-video', 'video', 'missing-video', 'alternateVideo', 59)
    })
    const list = await service.listSources(group)
    expect(list.ok).toBe(true)
    expect(list.sources.filter((source: { kind: string }) => source.kind === 'video')).toEqual([
      expect.objectContaining({ resourceId: 'clip', src: expect.stringMatching(/^custom-cover:/) }),
    ])
    const stills = list.sources.filter((source: { kind: string }) => source.kind !== 'video')
    expect(stills).toHaveLength(96)
    expect(stills.slice(0, 3).map((source: { resourceId: string, pageIndex?: number }) =>
      [source.resourceId, source.pageIndex])).toEqual([['image', undefined], ['album-0', 0], ['album-0', 1]])
  })

  it('accepts a wrapped legacy identity and the browser BMP alias only with true BMP bytes', () => {
    const { service, readDb } = library()
    readDb(db => db.prepare("UPDATE singleImage SET jsonData=json_set(jsonData,'$.resourceType',json(?)) WHERE id='image'")
      .run('{"value":"single-image"}'))
    const bmp = Buffer.alloc(54)
    bmp.write('BM')
    bmp.writeUInt32LE(40, 14)
    bmp.writeInt32LE(320, 18)
    bmp.writeInt32LE(200, 22)
    expect(service.imageSave(service.begin(resource), bmp, 'image/x-ms-bmp', focal)).toMatchObject({
      ok: true, override: { width: 320, height: 200 },
    })
    expect(service.imageSave(service.begin(resource), pngHeader(320, 200), 'image/x-ms-bmp', focal))
      .toEqual({ ok: false, code: 'INVALID_IMAGE' })
  })

  it('keeps schema v8 and restores the cached image from a database-only snapshot', () => {
    const memory = new Database(':memory:')
    try {
      memory.pragma('user_version=7')
      expect(ensureCoverOverrideSchema(memory)).toBe(false)
      expect(memory.prepare("SELECT 1 FROM sqlite_schema WHERE name='resource_cover_overrides'").get()).toBeUndefined()
    } finally {
      memory.close()
    }
    const { service, cache, save, readDb, use } = library()
    const override = save(avatar).override
    expect(readDb(db => inspectOpenDatabase(db))).toMatchObject({ ok: true, schemaVersion: 8 })
    const snapshot = readDb(db => db.serialize()) as Buffer
    const restored = join(ownTemp(), 'database.db')
    writeFileSync(restored, snapshot)
    use(restored)
    expect(existsSync(cache(override.coverFileName))).toBe(false)
    expect(service.readProtocolCover(override.coverUrl)).toMatchObject({ ok: false, code: 'PROFILE_CHANGED' })
    const recovered = service.get(avatar).override
    expect(service.readProtocolCover(recovered.coverUrl)).toEqual(jpegFixture(1600, 1000))
    expect(readFileSync(cache(override.coverFileName))).toEqual(jpegFixture(1600, 1000))
  })

  it('retires a deleted dossier URL and its unique image while preserving a shared image until the last live reset', async () => {
    const { service, save, cache, readDb } = library()
    const shared = save(avatar).override
    expect(save(resource).override.coverFileName).toBe(shared.coverFileName)
    const unique = service.imageSave(service.begin(banner), pngHeader(800, 900), 'image/png', focal).override
    expect(existsSync(cache(unique.coverFileName))).toBe(true)
    expect(existsSync(cache(shared.coverFileName))).toBe(true)

    expect(readDb(db => removeDossier(db, 'dossier'))).toMatchObject({ success: true })
    expect((await service.protocolResponse(new Request(unique.coverUrl))).status).toBe(404)
    expect((await service.protocolResponse(new Request(shared.coverUrl))).status).toBe(200)
    service.collectFromDatabase(join(ownedRoots[ownedRoots.length - 1], 'database.db'))

    expect(service.get(avatar)).toEqual({ ok: true, override: null })
    expect(readDb(db => db.prepare("SELECT count(*) FROM resource_cover_overrides WHERE targetId='dossier'").pluck().get())).toBe(0)
    expect(readDb(db => readCoverAsset(db, unique.coverFileName))).toBeNull()
    expect(existsSync(cache(unique.coverFileName))).toBe(false)
    expect(existsSync(cache(shared.coverFileName))).toBe(true)

    expect(service.reset(resource)).toEqual({ ok: true, override: null })
    expect(existsSync(cache(shared.coverFileName))).toBe(false)
    expect((await service.protocolResponse(new Request(shared.coverUrl))).status).toBe(404)
  })

  it('rejects an orphaned URL from an older snapshot even before cleanup triggers exist', async () => {
    const { service, save, readDb } = library()
    const image = save(avatar).override
    readDb(db => db.exec("DROP TRIGGER grm_cover_owner_delete_resource_dossiers; DELETE FROM resource_dossiers WHERE id='dossier'"))
    expect(readDb(db => readCoverAsset(db, image.coverFileName))).toBeTruthy()
    expect((await service.protocolResponse(new Request(image.coverUrl))).status).toBe(404)
  })

  it('rechecks disguise mode before each desktop image/video read or mutation', async () => {
    const { service, save, readDb } = library()
    const override = save(resource).override
    const video = (await service.listSources(clip)).sources[0].src
    const range = await service.protocolResponse(new Request(video, { headers: { Range: 'bytes=0-8' } }))
    expect(range.status).toBe(206)
    expect(range.headers.get('cache-control')).toBe('no-store')
    expect(await range.text()).toBe('synthetic')
    const start = service.begin(resource)
    readDb(db => db.prepare('UPDATE settings SET jsonData=? WHERE id=?').run('{"disguiseMode":true}', 'main'))
    expect(service.imageSave(start, pngHeader(800, 600), 'image/png', focal)).toMatchObject({ ok: false, code: 'DISGUISE_MODE' })
    expect(service.get(resource)).toMatchObject({ ok: false, code: 'DISGUISE_MODE' })
    expect(service.batch([resource])).toMatchObject({ ok: false, code: 'DISGUISE_MODE' })
    expect((await service.protocolResponse(new Request(override.coverUrl))).status).toBe(404)
    expect((await service.protocolResponse(new Request(video))).status).toBe(404)
  })
})
