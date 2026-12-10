import { afterEach, describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { trustedEvent } from './helpers/trusted-sender'

const require = createRequire(import.meta.url)
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { scanSelectedSources } = require('../../electron/services/import-scanner')

const temporaryRoots: string[] = []

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'myhub-import-native-'))
  temporaryRoots.push(root)
  return root
}

function write(root: string, relative: string) {
  const absolutePath = path.join(root, relative)
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true })
  fs.writeFileSync(absolutePath, 'fixture')
  return absolutePath
}

function candidateByName(result: any, name: string) {
  return result.candidates.find((candidate: any) => candidate.name === name)
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

describe('native selected-source import scanning', () => {
  it('classifies mixed files from CLASS_IMPORT_POLICY and keeps ambiguous/unknown files as Other', async () => {
    const root = makeRoot()
    const video = write(root, 'episode.mp4')
    write(root, 'chapter.cbz')
    write(root, 'manual.pdf')
    write(root, 'data.sql')
    const noisy = write(root, 'unins000.exe')
    const guide = write(root, 'Uninstall Guide.epub')

    const result = await scanSelectedSources({ source: 'files', mode: 'auto', paths: [video, path.join(root, 'chapter.cbz'), path.join(root, 'manual.pdf'), path.join(root, 'data.sql'), noisy, guide] })

    expect(result.success).toBe(true)
    expect(candidateByName(result, 'episode.mp4').classifiedResourceType).toBe('Video')
    expect(candidateByName(result, 'chapter.cbz').classifiedResourceType).toBe('Manga')
    expect(candidateByName(result, 'manual.pdf').classifiedResourceType).toBe('Other')
    expect(candidateByName(result, 'data.sql').classifiedResourceType).toBe('Other')
    expect(candidateByName(result, 'unins000.exe')).toMatchObject({ classifiedResourceType: 'Other', isNoiseCandidate: true })
    expect(candidateByName(result, 'Uninstall Guide.epub')).toMatchObject({ classifiedResourceType: 'Novel' })
    expect(candidateByName(result, 'Uninstall Guide.epub').isNoiseCandidate).toBeUndefined()
  })

  it('omits manga shell folders, includes real picture packs and does not duplicate their images', async () => {
    const root = makeRoot()
    write(root, 'shell/chapter/001.png')
    write(root, 'shell/chapter.cbz')

    const result = await scanSelectedSources({ source: 'folder', mode: 'page', pageId: 'images', resourceType: 'Manga', paths: [root] })

    expect(result.success).toBe(true)
    expect(result.candidates.some((candidate: any) => candidate.kind === 'folder' && candidate.name === 'shell')).toBe(false)
    expect(result.candidates.some((candidate: any) => candidate.kind === 'folder' && candidate.name === 'chapter')).toBe(true)
    expect(result.candidates.some((candidate: any) => candidate.name === 'chapter.cbz')).toBe(true)
  })

  it('recognizes real anime/audio directories to depth two and avoids duplicating their media files', async () => {
    const root = makeRoot()
    write(root, 'shows/Season 1/episode.mkv')
    write(root, 'shows/Season 1/Specials/episode2.mkv')
    write(root, 'albums/Disc 1/track.flac')
    fs.mkdirSync(path.join(root, 'empty'), { recursive: true })
    write(root, 'mixed/video.mp4')
    write(root, 'mixed/audio.mp3')

    const result = await scanSelectedSources({ source: 'folder', mode: 'auto', paths: [root] })

    expect(result.success).toBe(true)
    expect(candidateByName(result, 'Season 1')).toMatchObject({ kind: 'folder', classifiedResourceType: 'Anime' })
    expect(candidateByName(result, 'Disc 1')).toMatchObject({ kind: 'folder', classifiedResourceType: 'AudioFolder' })
    expect(candidateByName(result, 'episode.mkv')).toBeUndefined()
    expect(candidateByName(result, 'episode2.mkv')).toMatchObject({ classifiedResourceType: 'Video' })
    expect(candidateByName(result, 'track.flac')).toBeUndefined()
    expect(candidateByName(result, 'empty')).toBeUndefined()
    expect(candidateByName(result, 'mixed')).toBeUndefined()
    expect(candidateByName(result, 'video.mp4').classifiedResourceType).toBe('Video')
    expect(candidateByName(result, 'audio.mp3').classifiedResourceType).toBe('Audio')
  })

  it('keeps explicitly dropped media paths and only suppresses direct children of container candidates', async () => {
    const root = makeRoot()
    const explicitlyDropped = write(root, 'collection/episode1.mp4')
    write(root, 'collection/episode2.mp4')

    const result = await scanSelectedSources({ source: 'drop', mode: 'auto', paths: [root, explicitlyDropped] })

    expect(result.success).toBe(true)
    expect(candidateByName(result, 'collection')).toMatchObject({ kind: 'folder', classifiedResourceType: 'Anime' })
    expect(candidateByName(result, 'episode1.mp4')).toMatchObject({ classifiedResourceType: 'Video' })
    expect(candidateByName(result, 'episode2.mp4')).toBeUndefined()
  })

  it('treats clear picture child folders as Manga packs while keeping loose images as SingleImage', async () => {
    const root = makeRoot()
    write(root, 'loose.png')
    write(root, 'pack/001.png')

    const result = await scanSelectedSources({ source: 'folder', mode: 'auto', paths: [root] })

    expect(result.success).toBe(true)
    expect(candidateByName(result, 'pack')).toMatchObject({ kind: 'folder', classifiedResourceType: 'Manga' })
    expect(candidateByName(result, '001.png')).toBeUndefined()
    expect(candidateByName(result, 'loose.png')).toMatchObject({ classifiedResourceType: 'SingleImage' })
  })

  it('includes the explicitly selected picture directory as a Manga candidate when it contains direct images', async () => {
    const root = makeRoot()
    write(root, '001.jpg')

    const result = await scanSelectedSources({ source: 'folder', mode: 'page', pageId: 'images', resourceType: 'Manga', paths: [root] })

    expect(result.success).toBe(true)
    expect(result.candidates.some((candidate: any) => candidate.kind === 'folder' && candidate.absolutePath === root)).toBe(true)
  })

  it('marks launcher noise from the trusted page class hint', async () => {
    const root = makeRoot()
    const uninstaller = write(root, 'uninstall.exe')

    const result = await scanSelectedSources({ source: 'files', mode: 'page', pageId: 'games', resourceType: 'Game', paths: [uninstaller] })

    expect(result.success).toBe(true)
    expect(result.candidates[0]).toMatchObject({ isNoiseCandidate: true })
  })
})

describe('incremental import source history', () => {
  const { createRecentImportSources } = require('../../electron/services/recent-import-sources')
  const { validateSelectedPath } = require('../../electron/services/import-scanner')

  it('keeps five proven roots per profile with opaque IDs and validates replacements', async () => {
    const home = makeRoot()
    let profile = path.join(home, 'profile-a.db')
    let storedPaths: string[] = []
    const makeHistory = () => createRecentImportSources({
      getDatabasePath: () => profile,
      getHistoryDirectory: () => path.join(home, 'history'),
      validateSelectedPath,
      getStoredResources: () => storedPaths.map(path => ({ path })),
    })
    const history = makeHistory()
    const sender = {}
    const refs = [{ resourceType: 'Other', resourceId: 'fixture' }]
    let newestRoot = ''
    for (let index = 0; index < 6; index++) {
      newestRoot = path.join(home, 'source-' + index)
      const file = write(newestRoot, 'leaf.xyz')
      const root = await validateSelectedPath(newestRoot)
      const candidates = [{ absolutePath: file }]
      const proof = history.issue(sender, profile, [root], candidates)
      expect(history.record({}, proof, refs)).toBe(false)
      storedPaths = [file]
      expect(history.record(sender, proof, refs)).toBe(true)
      expect(history.record(sender, proof, refs)).toBe(false)
    }
    expect(history.list().map((entry: any) => entry.label)).toEqual(['source-5', 'source-4', 'source-3', 'source-2', 'source-1'])
    const entries = makeHistory().list()
    expect(entries[0]).toEqual({ id: expect.any(String), label: 'source-5', lastScannedAt: expect.any(Number) })
    expect(entries[0].id).not.toContain(newestRoot)
    expect(await history.resolve(entries[0].id, profile)).toMatchObject({ absolutePath: fs.realpathSync(newestRoot) })
    history.setPreferredMode('smart')
    const previousProfile = profile
    profile = path.join(home, 'profile-b.db')
    expect(history.list()).toEqual([])
    expect(history.getPreferredMode()).toBeNull()
    expect(await history.resolve(entries[0].id, profile)).toBeNull()
    profile = previousProfile
    expect(makeHistory().getPreferredMode()).toBe('smart')
    fs.renameSync(newestRoot, newestRoot + '-old')
    fs.mkdirSync(newestRoot)
    expect(await history.resolve(entries[0].id, profile)).toBeNull()
  })

  it('requires a committed path inside an exact selected folder and supports discard', async () => {
    const home = makeRoot()
    const profile = path.join(home, 'profile.db')
    const first = path.join(home, 'a')
    const second = path.join(home, 'b')
    const a = write(first, 'leaf.xyz')
    const b = write(second, 'leaf.xyz')
    const sibling = write(home, 'loose.xyz')
    const selectedRoots = await Promise.all([validateSelectedPath(first), validateSelectedPath(second)])
    const candidates = [a, b, sibling].map(absolutePath => ({ absolutePath }))
    let storedPaths = [sibling]
    const history = createRecentImportSources({
      getDatabasePath: () => profile,
      getHistoryDirectory: () => path.join(home, 'history'),
      validateSelectedPath,
      getStoredResources: () => storedPaths.map(path => ({ path })),
    })
    const sender = {}
    const refs = [{ resourceType: 'Other', resourceId: 'fixture' }]
    expect(history.issue(sender, profile, [], candidates)).toBeUndefined()
    expect(history.record(sender, history.issue(sender, profile, selectedRoots, candidates), refs)).toBe(false)
    const discarded = history.issue(sender, profile, selectedRoots, candidates)
    expect(history.discard(sender, discarded)).toBe(true)
    storedPaths = [b]
    expect(history.record(sender, discarded, refs)).toBe(false)
    expect(history.record(sender, history.issue(sender, profile, selectedRoots, candidates), refs)).toBe(true)
    expect(history.list().map((entry: any) => entry.label)).toEqual(['b'])
  })

  it('accepts only paths from stored rows in the scoped SQLite database', async () => {
    const home = makeRoot()
    const profile = path.join(home, 'profile.db')
    const rootPath = path.join(home, 'root')
    const leaf = write(rootPath, 'chapter.cbz')
    const Database = require('better-sqlite3')
    const database = new Database(profile)
    try {
      database.exec('CREATE TABLE manga (id TEXT PRIMARY KEY, jsonData TEXT)')
      database.prepare('INSERT INTO manga VALUES (?, ?)').run('saved', JSON.stringify({ resourcePath: { value: leaf } }))
    } finally {
      database.close()
    }
    const history = createRecentImportSources({
      getDatabasePath: () => profile,
      getHistoryDirectory: () => path.join(home, 'history'),
      validateSelectedPath,
    })
    const sender = {}
    const root = await validateSelectedPath(rootPath)
    const issue = () => history.issue(sender, profile, [root], [{ absolutePath: leaf }])
    expect(history.record(sender, issue(), [{ resourceType: 'manga', resourceId: 'missing' }])).toBe(false)
    expect(history.record(sender, issue(), [{ resourceType: 'manga', resourceId: 'saved' }])).toBe(true)
    expect(history.list().map((entry: any) => entry.label)).toEqual(['root'])
  })

  it('records a compiled album commit against its exact selected root only', async () => {
    const home = makeRoot()
    const profile = path.join(home, 'profile.db')
    const rootPath = path.join(home, 'collection')
    const albumPath = path.join(rootPath, 'work')
    write(albumPath, 'one.jpg')
    write(albumPath, 'two.jpg')
    write(albumPath, 'notes.txt')
    write(albumPath, 'extras/trailer.mp4')
    const scan = await scanSelectedSources({ source: 'folder', mode: 'auto', paths: [rootPath] }, {
      includeSelectedRoots: true,
      includeMixedPackageScan: true,
    })
    const { buildPackageDrafts } = require('../../electron/services/mixed-package-scanner')
    const drafts = buildPackageDrafts({ rootPath: scan.rootPath, ...scan.mixedPackageScanInput })
    const albumPaths = drafts.filter((draft: any) => draft.albumEligible).map((draft: any) => draft.albumPath)
    expect(albumPaths).toEqual([fs.realpathSync(albumPath)])
    const leaves = scan.mixedPackageScanInput.candidates
    expect(leaves.some((candidate: any) => candidate.absolutePath === fs.realpathSync(albumPath))).toBe(false)
    const Database = require('better-sqlite3')
    const database = new Database(profile)
    try {
      database.exec('CREATE TABLE manga (id TEXT PRIMARY KEY, jsonData TEXT)')
      database.exec('CREATE TABLE other (id TEXT PRIMARY KEY, jsonData TEXT)')
      database.prepare('INSERT INTO manga VALUES (?, ?)').run('album', JSON.stringify({ resourceType: 'manga', resourcePath: albumPath }))
      database.prepare('INSERT INTO other VALUES (?, ?)').run('wrong', JSON.stringify({ resourceType: 'other', resourcePath: albumPath }))
    } finally {
      database.close()
    }
    const history = createRecentImportSources({
      getDatabasePath: () => profile,
      getHistoryDirectory: () => path.join(home, 'history'),
      validateSelectedPath,
    })
    const sender = {}
    const issue = (paths: string[]) => history.issue(sender, profile, scan.selectedRoots, leaves, paths)
    const album = [{ resourceType: 'manga', resourceId: 'album' }]
    expect(history.issue(sender, profile, [], leaves, albumPaths)).toBeUndefined()
    expect(history.record(sender, issue([]), album)).toBe(false)
    expect(history.record(sender, issue(albumPaths), [{ resourceType: 'other', resourceId: 'wrong' }])).toBe(false)
    expect(history.record(sender, issue(albumPaths), album)).toBe(true)
    expect(history.list().map((entry: any) => entry.label)).toEqual(['collection'])
    expect(history.record(sender, issue(albumPaths), album)).toBe(true)
    expect(history.list()).toHaveLength(1)
  })

  it('discovers during the recursive walk and stops before collecting extra scan input', async () => {
    const root = makeRoot()
    const first = write(root, 'a/one.mp4')
    write(root, 'a/two.mp4')
    write(root, 'b/three.jpg')
    const discovered: string[] = []
    const control = {
      check() {
        if (discovered.length) throw new Error('CANCELLED')
      },
      async checkpoint() { this.check() },
      discover(candidate: { absolutePath: string }) { discovered.push(candidate.absolutePath) },
    }
    const scan = scanSelectedSources({ source: 'folder', mode: 'auto', paths: [root] }, {
      control,
      includeMixedPackageScan: true,
    })
    await expect(scan).rejects.toThrow('CANCELLED')
    expect(discovered).toEqual([fs.realpathSync(first)])
  })
})

it('binds drop consent and scan cancellation to the trusted sender and operation', async () => {
  const home = makeRoot()
  const root = path.join(home, 'selection')
  write(root, 'folder/one.mp4')
  write(root, 'folder/two.mp4')
  const sqlite = require('../../electron/database/sqlite')
  const { clearTrustedWebContents } = require('../../electron/utils/trusted-webcontents')
  const { registerIpcHandlers } = require('../../electron/ipc/import-scanner-handlers')
  const handlers = new Map<string, (...args: any[]) => Promise<any>>()
  registerIpcHandlers({ handle: (channel: string, handler: (...args: any[]) => Promise<any>) => handlers.set(channel, handler) })
  const scan = handlers.get('import-scan-selected-sources')!
  const authorize = handlers.get('import-register-native-drop')!
  const cancel = handlers.get('import-cancel-selected-scan')!
  const owner = trustedEvent()
  const other = trustedEvent()
  const input = { source: 'drop', mode: 'auto', paths: [root], operationId: 7 }
  let requestCancel: Promise<any> | undefined
  const progress: Array<{ operationId: number; discovered: number }> = []
  Object.assign(owner.sender as object, {
    send: (channel: string, payload: { operationId: number; discovered: number }) => {
      expect(channel).toBe('import-scan-progress')
      progress.push(payload)
      requestCancel = Promise.all([cancel(other, 7), cancel(owner, 8), cancel(owner, 7)])
    },
  })
  sqlite.__setTestDbPath(path.join(home, 'unused-profile.db'))
  const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
  configureSenderValidation({ isDev: true })
  try {
    expect(await scan(owner, input)).toMatchObject({ code: 'SOURCE_SELECTION_FAILED' })
    expect(await authorize(owner, [root])).toBe(true)
    expect(await scan(other, input)).toMatchObject({ code: 'SOURCE_SELECTION_FAILED' })
    expect(await scan(owner, input)).toEqual({ success: false, code: 'CANCELLED', message: '已取消扫描' })
    expect(progress).toEqual([{ operationId: 7, discovered: 1, countsByType: { Video: 1 } }])
    await expect(requestCancel).resolves.toEqual([false, false, true])
    expect(await scan(owner, input)).toMatchObject({ code: 'SOURCE_SELECTION_FAILED' })
    await sqlite.saveSettingsToSqlite({ disguiseMode: true })
    expect(await handlers.get('import-list-recent-sources')!(owner)).toEqual([])
    expect(await scan(owner, { source: 'recent', recentRootId: 'fixture', mode: 'auto', operationId: 9 }))
      .toMatchObject({ code: 'SOURCE_SELECTION_FAILED' })
  } finally {
    configureSenderValidation({ isDev: false })
    sqlite.__resetTestDbPath()
    clearTrustedWebContents()
  }
})
