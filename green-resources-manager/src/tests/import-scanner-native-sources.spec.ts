import { afterEach, describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'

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
