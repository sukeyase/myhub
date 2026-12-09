import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const scanner = require('../../electron/services/mixed-package-scanner')
const importScanner = require('../../electron/services/import-scanner')
const sourceTokens = require('../../electron/services/import-source-token')

let tempRoot = ''

function candidate(root: string, relativePath: string, extension: string) {
  const absolutePath = path.join(root, relativePath)
  return {
    absolutePath,
    relativePath,
    kind: 'file',
    name: path.basename(relativePath),
    extension,
    suggestedResourceType: null,
  }
}

function makeRoot() {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'myhub-mixed-package-'))
  return tempRoot
}

function write(root: string, relativePath: string) {
  const absolutePath = path.join(root, relativePath)
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true })
  fs.writeFileSync(absolutePath, 'synthetic media fixture')
  return absolutePath
}

function packageWith(drafts: any[], relativePath: string) {
  return drafts.find(draft => draft.relativePath === relativePath)
}

beforeEach(() => {
  sourceTokens.__reset()
  scanner.__reset()
})

afterEach(() => {
  sourceTokens.__reset()
  scanner.__reset()
  if (tempRoot) fs.rmSync(tempRoot, { recursive: true, force: true })
  tempRoot = ''
})

describe('mixed work package discovery', () => {
  it('groups 图/视频/GIF children into separate creator work units and extracts bracket, dash and bare names', () => {
    const root = makeRoot()
    const inventory = [
      candidate(root, '星野/ [画师A] - 夜行/图/001.jpg', '.jpg'),
      candidate(root, '星野/ [画师A] - 夜行/视频/clip.mp4', '.mp4'),
      candidate(root, '冬青/画师B - 云海/GIF/loop.gif', '.gif'),
      candidate(root, '冬青/画师B - 云海/视频/clip.mkv', '.mkv'),
      candidate(root, '匿名作者/素描集/图/001.png', '.png'),
      candidate(root, '匿名作者/素描集/GIF/loop.gif', '.gif'),
    ]

    const drafts = scanner.buildPackageDrafts({
      rootPath: root,
      candidates: inventory,
      completeDirectoryRoots: [root],
    })

    expect(drafts).toHaveLength(3)
    expect(packageWith(drafts, '星野/ [画师A] - 夜行')).toMatchObject({ title: '夜行', creator: '画师A', autoEligible: true })
    expect(packageWith(drafts, '冬青/画师B - 云海')).toMatchObject({ title: '云海', creator: '画师B', autoEligible: true })
    expect(packageWith(drafts, '匿名作者/素描集')).toMatchObject({ title: '素描集', creator: '匿名作者', autoEligible: true })
  })

  it('suggests creator-qualified display names without duplicating recognized creator text', () => {
    const root = makeRoot()
    const candidates = [
      candidate(root, '星野奈奈/白丝女仆/图/001.jpg', '.jpg'),
      candidate(root, '星野奈奈/白丝女仆/视频/clip.mp4', '.mp4'),
      candidate(root, '[星野奈奈] 白丝女仆/图/001.jpg', '.jpg'),
      candidate(root, '[星野奈奈] 白丝女仆/视频/clip.mp4', '.mp4'),
      candidate(root, '星野奈奈/Vol.01/图/001.jpg', '.jpg'),
      candidate(root, '星野奈奈/Vol.01/视频/clip.mp4', '.mp4'),
      candidate(root, 'Creator/CREATOR   Work/图/001.jpg', '.jpg'),
      candidate(root, 'Creator/CREATOR   Work/视频/clip.mp4', '.mp4'),
    ]

    const drafts = scanner.buildPackageDrafts({ rootPath: root, candidates, completeDirectoryRoots: [root] })

    expect(packageWith(drafts, '星野奈奈/白丝女仆')).toMatchObject({
      title: '白丝女仆', creator: '星野奈奈', displayName: '星野奈奈 · 白丝女仆',
    })
    expect(packageWith(drafts, '[星野奈奈] 白丝女仆')).toMatchObject({
      title: '白丝女仆', creator: '星野奈奈', displayName: '星野奈奈 · 白丝女仆',
    })
    expect(packageWith(drafts, '星野奈奈/Vol.01')).toMatchObject({
      title: 'Vol.01', creator: '星野奈奈', displayName: '星野奈奈 · Vol.01',
    })
    expect(packageWith(drafts, 'Creator/CREATOR   Work')).toMatchObject({
      title: 'CREATOR   Work', creator: 'Creator', displayName: 'CREATOR   Work',
    })
  })

  it('caps the suggested display name at 240 Unicode code points while preserving the raw title', () => {
    const root = makeRoot()
    const boundaryCharacter = String.fromCodePoint(0x20000)
    const title = `${'工'.repeat(229)}${boundaryCharacter}${'工'.repeat(15)}`
    const drafts = scanner.buildPackageDrafts({
      rootPath: root,
      candidates: [
        candidate(root, `Creator/${title}/图/001.jpg`, '.jpg'),
        candidate(root, `Creator/${title}/视频/clip.mp4`, '.mp4'),
      ],
      completeDirectoryRoots: [root],
    })

    expect(drafts[0]?.title).toBe(title)
    expect(Array.from(title)).toHaveLength(245)
    const displayName = drafts[0]?.displayName || ''
    const displayNameCodePoints = Array.from(displayName)
    expect(displayNameCodePoints).toHaveLength(240)
    expect(displayNameCodePoints[239]).toBe(boundaryCharacter)
    expect(displayName.startsWith('Creator · ')).toBe(true)
  })

  it('requires two media kinds by default and exposes same-kind units only for the force option', () => {
    const root = makeRoot()
    const drafts = scanner.buildPackageDrafts({
      rootPath: root,
      candidates: [
        candidate(root, 'artist/work/图/001.jpg', '.jpg'),
        candidate(root, 'artist/work/图/002.jpg', '.jpg'),
        candidate(root, 'artist/one.gif', '.gif'),
      ],
      completeDirectoryRoots: [root],
    })

    expect(drafts).toHaveLength(2)
    expect(packageWith(drafts, 'artist/work')).toMatchObject({ autoEligible: false, sameKindEligible: true, albumEligible: true })
    expect(packageWith(drafts, 'artist')).toMatchObject({ autoEligible: false, sameKindEligible: true })
  })

  it('allows two direct stills plus a same-folder video as an album and video, but blocks direct GIF leakage', () => {
    const root = makeRoot()
    const stillVideo = [
      candidate(root, 'work/001.jpg', '.jpg'),
      candidate(root, 'work/002.png', '.png'),
      candidate(root, 'work/film.mp4', '.mp4'),
    ]
    const album = scanner.buildPackageDrafts({
      rootPath: root,
      candidates: stillVideo,
      completeDirectoryRoots: [root],
    })[0]
    expect(album).toMatchObject({ autoEligible: true, albumEligible: true, counts: { still: 2, gif: 0, video: 1 } })

    const withGif = scanner.buildPackageDrafts({
      rootPath: root,
      candidates: [...stillVideo, candidate(root, 'work/loop.gif', '.gif')],
      completeDirectoryRoots: [root],
    })[0]
    expect(withGif).toMatchObject({ autoEligible: true, albumEligible: false, counts: { still: 2, gif: 1, video: 1 } })
  })

  it('never promotes selected files to a folder album and does not merge unrelated files with basename fallbacks', () => {
    const root = makeRoot()
    const fileOnlyDraft = scanner.buildPackageDrafts({
      rootPath: root,
      candidates: [candidate(root, 'work/001.jpg', '.jpg'), candidate(root, 'work/film.mp4', '.mp4')],
      completeDirectoryRoots: [],
    })[0]
    expect(fileOnlyDraft.albumEligible).toBe(false)

    const disjointDrafts = scanner.buildPackageDrafts({
      rootPath: '',
      candidates: [
        { ...candidate(root, 'creator-a/photo.jpg', '.jpg'), absolutePath: path.join(root, 'creator-a', 'same-name.jpg'), relativePath: 'same-name.jpg', name: 'same-name.jpg' },
        { ...candidate(root, 'creator-b/film.mp4', '.mp4'), absolutePath: path.join(root, 'creator-b', 'film.mp4'), relativePath: 'film.mp4', name: 'film.mp4' },
      ],
    })
    expect(disjointDrafts.some(draft => draft.autoEligible)).toBe(false)
  })

  it('keeps 500 package members in one indexed work unit', () => {
    const root = makeRoot()
    const inventory = [] as ReturnType<typeof candidate>[]
    for (let index = 0; index < 500; index += 1) {
      const kind = index < 250 ? ['.jpg', 'still'] : index < 400 ? ['.gif', 'gif'] : ['.mp4', 'video']
      const folder = kind[1] === 'still' ? '图' : kind[1] === 'gif' ? 'GIF' : '视频'
      inventory.push(candidate(root, `Artist/Work/${folder}/${String(index).padStart(4, '0')}${kind[0]}`, kind[0]))
    }
    const drafts = scanner.buildPackageDrafts({ rootPath: root, candidates: inventory, completeDirectoryRoots: [root] })
    expect(drafts).toHaveLength(1)
    expect(drafts[0]).toMatchObject({ autoEligible: true, albumEligible: true, counts: { still: 250, gif: 150, video: 100 } })
    expect(drafts[0].members).toHaveLength(500)
  })

  it('stores a sender/source/operation-bound manifest and resolves only scanned IDs', () => {
    const root = makeRoot()
    const source = sourceTokens.createSourceToken(
      { webContentsId: 77 }, 'folder', 'other', 'Other',
      { policyId: scanner.SMART_AUTO_POLICY_ID, policyVersion: 1, strategy: 'all-files', extensionsSnapshot: ['*'] },
      root, path.basename(root), '',
    )
    expect(source.ok).toBe(true)
    const files = [candidate(root, 'work/001.jpg', '.jpg'), candidate(root, 'work/film.mp4', '.mp4')]
    const drafts = scanner.buildPackageDrafts({ rootPath: root, candidates: files, completeDirectoryRoots: [root] })
    const created = scanner.createMixedPackageManifest({
      ownerId: 77,
      sourceToken: source.sourceToken,
      operationId: 321,
      rootPath: root,
      candidates: files,
      completeDirectoryRoots: [root],
      authorizedSources: [{ kind: 'folder', absolutePath: root }],
      drafts,
    })
    expect(created.packages).toHaveLength(1)
    expect(created.packages[0].suggestedDisplayName).toBe(drafts[0].displayName)
    expect(scanner.inspectMixedPackageManifest(created.manifestToken, 77, source.sourceToken, 321).ok).toBe(true)
    expect(scanner.inspectMixedPackageManifest(created.manifestToken, 78, source.sourceToken, 321).ok).toBe(false)
    expect(scanner.inspectMixedPackageManifest(created.manifestToken, 77, source.sourceToken, 322)).toMatchObject({ ok: false, code: 'OPERATION_MISMATCH' })
    expect(scanner.inspectMixedPackageManifest(created.manifestToken, 77, 'forged-source', 321)).toMatchObject({ ok: false, code: 'SOURCE_TOKEN_MISMATCH' })
  })
})

describe('selected-source mixed scan inventory', () => {
  it('preserves media leaves before legacy Manga/Anime suppression', async () => {
    const root = makeRoot()
    write(root, '图/001.jpg')
    write(root, '图/002.jpg')
    write(root, '视频/episode.mp4')
    write(root, 'GIF/loop.gif')

    const result = await importScanner.scanSelectedSources(
      { source: 'folder', mode: 'auto', paths: [root] },
      { includeMixedPackageScan: true },
    )
    expect(result.success).toBe(true)
    expect(result.candidates.some((item: any) => item.name === '001.jpg')).toBe(false)
    expect(result.candidates.some((item: any) => item.name === 'episode.mp4')).toBe(false)
    const inventoryNames = result.mixedPackageScanInput.candidates.map((item: any) => item.name)
    expect(inventoryNames).toEqual(expect.arrayContaining(['001.jpg', '002.jpg', 'episode.mp4', 'loop.gif']))
    const drafts = scanner.buildPackageDrafts({
      rootPath: result.rootPath,
      candidates: result.mixedPackageScanInput.candidates,
      completeDirectoryRoots: result.mixedPackageScanInput.completeDirectoryRoots,
    })
    expect(drafts).toHaveLength(1)
    expect(drafts[0]).toMatchObject({ autoEligible: true, albumEligible: true, counts: { still: 2, gif: 1, video: 1 } })
  })
})
