import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import type { ImportCandidate } from '../types/batch-import'
import { __resetCoordinatorForTest, useBatchImportCoordinator, type ResourcePageImportContext } from '../composables/useBatchImportCoordinator'

const require = createRequire(import.meta.url)
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const importScanner = require('../../electron/services/import-scanner')
const mixedPackageScanner = require('../../electron/services/mixed-package-scanner')
const sourceTokens = require('../../electron/services/import-source-token')

let tempFixtureRoot = ''

function candidate(path: string, resourceType: string, extension: string): ImportCandidate {
  return {
    absolutePath: path,
    relativePath: path.split(/[\\/]/).pop() || path,
    kind: 'file',
    name: path.split(/[\\/]/).pop() || path,
    extension,
    suggestedResourceType: null,
    classifiedResourceType: resourceType as ImportCandidate['classifiedResourceType'],
    warning: null,
  }
}

function makeContext(pageId: string, resourceType: string, onImported = vi.fn()) {
  return {
    pageId,
    resourceType,
    existingItems: { value: [] },
    saveData: vi.fn().mockResolvedValue(undefined),
    notify: { toast: vi.fn() },
    onImported,
  } satisfies ResourcePageImportContext
}

beforeEach(() => __resetCoordinatorForTest())
afterEach(() => {
  __resetCoordinatorForTest()
  if (tempFixtureRoot) fs.rmSync(tempFixtureRoot, { recursive: true, force: true })
  tempFixtureRoot = ''
  mixedPackageScanner.__reset()
  sourceTokens.__reset()
  delete (window as { electronAPI?: unknown }).electronAPI
})

describe('smart multi-type batch import coordinator', () => {
  it('commits a selected work package atomically and narrows an album when one still is deselected', async () => {
    const stillA = candidate('D:\\works\\[Creator] Title\\01.jpg', 'SingleImage', '.jpg')
    const stillB = candidate('D:\\works\\[Creator] Title\\02.jpg', 'SingleImage', '.jpg')
    const video = candidate('D:\\works\\[Creator] Title\\trailer.mp4', 'Video', '.mp4')
    const unrelated = candidate('D:\\works\\notes.txt', 'Other', '.txt')
    const members = { still: ['still-a', 'still-b'], gif: [], video: ['video-a'] }
    const manifest = {
      manifestToken: 'manifest-1', sourceToken: 'source-1', operationId: 1,
      packages: [{
        packageId: 'work-1', relativePath: '[Creator] Title', suggestedTitle: 'Title', suggestedCreator: 'Creator',
        suggestedDisplayName: 'Creator · Title',
        mediaKinds: ['still', 'video'], counts: { still: 2, gif: 0, video: 1 }, members,
        memberDetails: [], albumCandidateId: 'album-1', albumEligible: true, autoEligible: true,
        sameKindEligible: false, defaultStaticMode: 'album',
      }],
      candidates: [
        { candidateId: 'still-a', candidate: { ...stillA, candidateId: 'still-a' } },
        { candidateId: 'still-b', candidate: { ...stillB, candidateId: 'still-b' } },
        { candidateId: 'video-a', candidate: { ...video, candidateId: 'video-a' } },
        { candidateId: 'other-a', candidate: { ...unrelated, candidateId: 'other-a' } },
      ],
    }
    const commit = vi.fn(async (input: any) => ({
      ok: true as const,
      data: {
        resourceIds: ['manga-1', 'video-1', 'other-1'], groupIds: ['group-1'], createdGroupIds: ['group-1'],
        pageIds: ['images', 'videos', 'other'], groupPageIds: ['images', 'videos'], categoryIds: ['custom-work'], createdCreatorCategoryIds: [],
        resourceCount: 3, createdResourceCount: 3, reusedResourceCount: 0, groupCount: 1,
        categoryMemberCount: 3, categoryCreatedCount: 1, categoryLinkResult: { ok: true as const, addedCount: 3, skippedCount: 0 },
        createdGroupMemberCount: 2, createdGroupResourceCount: 2, createdGroupCompanionCount: 1,
        referencedExistingGroupMemberCount: 0,
        categoryChanged: true, tagChanged: true,
        resourceResults: [
          { resourceId: 'manga-1', resourceType: 'manga', resourceName: 'Title', candidateIds: ['still-a'], reused: false },
          { resourceId: 'video-1', resourceType: 'video', resourceName: 'trailer', candidateIds: ['video-a'], reused: false },
          { resourceId: 'other-1', resourceType: 'other', resourceName: 'notes', candidateIds: ['other-a'], reused: false },
        ],
      },
    }))
    const api = {
      importScanSelectedSources: vi.fn().mockResolvedValue({
        success: true, candidates: [stillA, stillB, video, unrelated], warnings: [], rootPath: 'D:\\works',
        sourceToken: 'source-1', mixedPackageManifest: manifest,
      }),
      mediaGroupCommitSmartPackages: commit,
      sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      sqliteBatchAddResourcesToPages: vi.fn(),
      categoryList: vi.fn().mockResolvedValue({
        ok: true, data: { categories: [{ id: 'custom-creator', allowedResourceTypes: [] }] },
      }),
      categoryMembersApply: vi.fn().mockResolvedValue({ ok: true, data: { addedCount: 2 } }),
    }
    Object.assign(window, { electronAPI: api })

    const coordinator = useBatchImportCoordinator()
    const imageReload = vi.fn()
    const videoReload = vi.fn()
    coordinator.registerPageContext('images', makeContext('images', 'Manga', imageReload))
    coordinator.registerPageContext('videos', makeContext('videos', 'Video', videoReload))
    coordinator.registerPageContext('other', makeContext('other', 'Other', vi.fn()))
    expect(await coordinator.openSmartImport({ source: 'drop', paths: ['D:\\works'] })).toBe(true)
    expect(coordinator.state.mixedPackagingEnabled).toBe(true)
    expect(coordinator.state.mixedPackagePlans[0]).toMatchObject({ displayName: 'Creator · Title', title: 'Title' })
    coordinator.updateMixedPackagePlan('work-1', {
      createOrLinkCategory: true,
      displayName: 'Edited package label',
      title: 'Edited raw title',
    })

    const selected = coordinator.state.candidates.filter(item => item.candidateId !== 'still-b')
    const summary = await coordinator.confirm(selected, ['reviewed'], ['custom-work'])
    expect(api.importScanSelectedSources).toHaveBeenCalledWith({
      source: 'drop', mode: 'auto', operationId: 1, paths: ['D:\\works'],
    })
    expect(commit).toHaveBeenCalledOnce()
    expect(commit.mock.calls[0][0]).toMatchObject({
      manifestToken: 'manifest-1', sourceToken: 'source-1', operationId: 1,
      selectedCandidateIds: ['still-a', 'other-a', 'video-a'],
      packages: [{
        packageId: 'work-1', title: 'Edited raw title', creatorName: 'Creator',
        displayName: 'Edited package label', staticMode: 'singles', creatorCategoryName: 'Creator',
      }],
      categoryIds: ['custom-work'], commonTags: ['reviewed'],
    })
    expect(api.sqliteBatchAddResourcesToPages).not.toHaveBeenCalled()
    expect(summary).toMatchObject({ succeeded: 3, duplicate: 0, skipped: 0, failed: 0 })
    expect(coordinator.state.groupCommit).toMatchObject({ ok: true, data: { createdCompanionCount: 1 } })
    expect(imageReload).toHaveBeenCalledOnce()
    expect(videoReload).toHaveBeenCalledOnce()
    expect(coordinator.state.resultCreatorNames).toEqual(['Creator'])
    await coordinator.linkResultCreatorCategory('custom-creator', 'Creator')
    expect(api.categoryMembersApply).toHaveBeenCalledWith({
      addCategoryIds: ['custom-creator'], removeCategoryIds: [],
      members: [{ resourceType: 'manga', resourceId: 'manga-1' }, { resourceType: 'video', resourceId: 'video-1' }],
    })
  })

  it('passes explicitly checked package duplicates to atomic reuse while keeping unrelated duplicates skipped', async () => {
    const duplicateVideoPath = 'D:\\mix\\work\\clip.mp4'
    const newGifPath = 'D:\\mix\\work\\loop.gif'
    const unrelatedPath = 'D:\\mix\\notes.txt'
    const duplicateVideo = candidate(duplicateVideoPath, 'Video', '.mp4')
    const newGif = candidate(newGifPath, 'SingleImage', '.gif')
    const unrelatedDuplicate = candidate(unrelatedPath, 'Other', '.txt')
    const manifest = {
      manifestToken: 'manifest-reuse', sourceToken: 'source-reuse', operationId: 1,
      packages: [{
        packageId: 'work-reuse', relativePath: 'work', suggestedTitle: 'Work', suggestedCreator: 'Creator',
        mediaKinds: ['gif', 'video'], counts: { still: 0, gif: 1, video: 1 },
        members: { still: [], gif: ['gif-id'], video: ['video-id'] }, memberDetails: [],
        albumEligible: false, autoEligible: true, sameKindEligible: false, defaultStaticMode: 'singles',
      }],
      candidates: [
        { candidateId: 'video-id', candidate: { ...duplicateVideo, candidateId: 'video-id' } },
        { candidateId: 'gif-id', candidate: { ...newGif, candidateId: 'gif-id' } },
        { candidateId: 'notes-id', candidate: { ...unrelatedDuplicate, candidateId: 'notes-id' } },
      ],
    }
    const commit = vi.fn(async (_input: any) => ({
      ok: true as const,
      data: {
        resourceResults: [
          { resourceId: 'video-existing', resourceType: 'video', resourceName: 'clip', candidateIds: ['video-id'], reused: true },
          { resourceId: 'gif-new', resourceType: 'singleImage', resourceName: 'loop', candidateIds: ['gif-id'], reused: false },
        ],
        resourceIds: ['video-existing', 'gif-new'], groupIds: ['work-group'], createdGroupIds: ['work-group'],
        pageIds: ['videos', 'single-image'], groupPageIds: ['videos', 'single-image'], categoryIds: [], createdCreatorCategoryIds: [],
        resourceCount: 2, createdResourceCount: 1, reusedResourceCount: 1, groupCount: 1,
        categoryMemberCount: 0, categoryCreatedCount: 0, categoryLinkResult: { ok: true as const, addedCount: 0, skippedCount: 0 },
        createdGroupMemberCount: 2, createdGroupResourceCount: 1, createdGroupCompanionCount: 1,
        referencedExistingGroupMemberCount: 1, categoryChanged: false, tagChanged: false,
      },
    }))
    Object.assign(window, {
      electronAPI: {
        importScanSelectedSources: vi.fn().mockResolvedValue({
          success: true, candidates: [duplicateVideo, newGif, unrelatedDuplicate], warnings: [], rootPath: 'D:\\mix',
          sourceToken: 'source-reuse', mixedPackageManifest: manifest,
        }),
        mediaGroupCommitSmartPackages: commit,
        sqliteGetPageData: vi.fn(async (pageId: string) => ({
          ok: true,
          data: pageId === 'videos' ? [{ resourcePath: duplicateVideoPath }]
            : pageId === 'other' ? [{ resourcePath: unrelatedPath }] : [],
        })),
        sqliteBatchAddResourcesToPages: vi.fn(),
        categoryList: vi.fn().mockResolvedValue({ ok: true, data: { categories: [] } }),
      },
    })

    const coordinator = useBatchImportCoordinator()
    expect(await coordinator.openSmartImport({ source: 'drop', paths: ['D:\\mix'] })).toBe(true)
    expect(coordinator.state.mixedPackagePlans).toMatchObject([{ packageId: 'work-reuse', enabled: true }])
    expect(coordinator.state.candidates.map(item => item.duplicateInDB)).toEqual([true, false, true])

    const summary = await coordinator.confirm(coordinator.state.candidates, [])
    expect(commit).toHaveBeenCalledOnce()
    expect(commit.mock.calls[0][0]).toMatchObject({
      selectedCandidateIds: ['video-id', 'gif-id'],
      packages: [{ packageId: 'work-reuse', title: 'Work', creatorName: 'Creator' }],
    })
    expect(summary).toMatchObject({ succeeded: 1, duplicate: 2, skipped: 0, failed: 0 })
    expect(summary?.items).toContainEqual(expect.objectContaining({ absolutePath: duplicateVideoPath, status: 'duplicate' }))
    expect(summary?.items).toContainEqual(expect.objectContaining({ absolutePath: unrelatedPath, status: 'duplicate' }))
    expect((window as any).electronAPI.sqliteBatchAddResourcesToPages).not.toHaveBeenCalled()
  })

  it.each([
    { allowedTypes: ['manga'], expectedIds: ['a-still-1', 'a-still-2'], expectedPackages: [{ packageId: 'album-a', staticMode: 'album' }], expectedSkipped: 3, expectedMismatchPath: 'D:\\category\\b1.jpg' },
    { allowedTypes: ['manga', 'video'], expectedIds: ['a-still-1', 'a-still-2', 'a-video', 'b-video'], expectedPackages: [
      { packageId: 'album-a', staticMode: 'album' }, { packageId: 'album-b', staticMode: 'singles' },
    ], expectedSkipped: 1, expectedMismatchPath: 'D:\\category\\b1.jpg' },
    { allowedTypes: ['singleImage'], expectedIds: ['a-still-1', 'a-still-2', 'b-still-1'], expectedPackages: [
      { packageId: 'album-a', staticMode: 'singles' }, { packageId: 'album-b', staticMode: 'singles' },
    ], expectedSkipped: 2, expectedMismatchPath: 'D:\\category\\a-video.mp4' },
  ])('uses the frozen category identity for complete albums and rejects incomplete still selections ($allowedTypes)', async fixture => {
    const packageSpecs = [
      { packageId: 'album-a', relativePath: '作者/完整作品', title: '完整作品', prefix: 'a' },
      { packageId: 'album-b', relativePath: '作者/未选完整', title: '未选完整', prefix: 'b' },
    ]
    const allCandidates = packageSpecs.flatMap(spec => [
      candidate(`D:\\category\\${spec.prefix}1.jpg`, 'SingleImage', '.jpg'),
      candidate(`D:\\category\\${spec.prefix}2.jpg`, 'SingleImage', '.jpg'),
      candidate(`D:\\category\\${spec.prefix}-video.mp4`, 'Video', '.mp4'),
    ])
    const candidateIds = ['a-still-1', 'a-still-2', 'a-video', 'b-still-1', 'b-still-2', 'b-video']
    const candidateEntries = allCandidates.map((item, index) => ({
      candidateId: candidateIds[index],
      candidate: { ...item, candidateId: candidateIds[index] },
    }))
    const manifest = {
      manifestToken: 'category-album-manifest', sourceToken: 'category-album-source', operationId: 1,
      packages: packageSpecs.map(spec => ({
        packageId: spec.packageId, relativePath: spec.relativePath, suggestedTitle: spec.title, suggestedCreator: 'Creator',
        mediaKinds: ['still', 'video'], counts: { still: 2, gif: 0, video: 1 },
        members: { still: [`${spec.prefix}-still-1`, `${spec.prefix}-still-2`], gif: [], video: [`${spec.prefix}-video`] },
        memberDetails: [], albumCandidateId: `${spec.prefix}-album`, albumEligible: true, autoEligible: true,
        sameKindEligible: false, defaultStaticMode: 'album',
      })),
      candidates: candidateEntries,
    }
    const commit = vi.fn(async (input: any) => ({
      ok: true as const,
      data: {
        resourceResults: input.selectedCandidateIds.map((candidateId: string) => ({
          resourceId: `resource-${candidateId}`, resourceType: 'manga', resourceName: candidateId, candidateIds: [candidateId], reused: false,
        })),
        resourceIds: input.selectedCandidateIds, groupIds: [], createdGroupIds: [], pageIds: ['images'], groupPageIds: [],
        categoryIds: ['custom-manga-video'], createdCreatorCategoryIds: [], resourceCount: input.selectedCandidateIds.length,
        createdResourceCount: input.selectedCandidateIds.length, reusedResourceCount: 0, groupCount: 0,
        categoryMemberCount: input.selectedCandidateIds.length, categoryCreatedCount: 0,
        categoryLinkResult: { ok: true as const, addedCount: input.selectedCandidateIds.length, skippedCount: 0 },
        createdGroupMemberCount: 0, createdGroupResourceCount: 0, createdGroupCompanionCount: 0,
        referencedExistingGroupMemberCount: 0, categoryChanged: false, tagChanged: false,
      },
    }))
    Object.assign(window, {
      electronAPI: {
        importScanSelectedSources: vi.fn().mockResolvedValue({
          success: true, candidates: candidateEntries.map(entry => entry.candidate), warnings: [], rootPath: 'D:\\category',
          sourceToken: 'category-album-source', mixedPackageManifest: manifest,
        }),
        mediaGroupCommitSmartPackages: commit,
        sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
        sqliteBatchAddResourcesToPages: vi.fn(),
        categoryList: vi.fn().mockResolvedValue({ ok: true, data: { categories: [
          { id: 'custom-manga-video', allowedResourceTypes: fixture.allowedTypes },
        ] } }),
      },
    })

    const coordinator = useBatchImportCoordinator()
    expect(await coordinator.openSmartImport({
      source: 'drop', paths: allCandidates.map(item => item.absolutePath), categoryId: 'custom-manga-video',
    })).toBe(true)
    const selectedIds = new Set(['a-still-1', 'a-still-2', 'a-video', 'b-still-1', 'b-video'])
    const selected = coordinator.state.candidates.filter(item => item.candidateId && selectedIds.has(item.candidateId))
    const summary = await coordinator.confirm(selected, [])

    expect(commit).toHaveBeenCalledOnce()
    expect(commit.mock.calls[0][0].allowedResourceTypes).toEqual(fixture.allowedTypes)
    expect(commit.mock.calls[0][0].selectedCandidateIds).toEqual(expect.arrayContaining(fixture.expectedIds))
    expect(commit.mock.calls[0][0].selectedCandidateIds).toHaveLength(fixture.expectedIds.length)
    expect(commit.mock.calls[0][0].packages).toEqual(expect.arrayContaining(fixture.expectedPackages.map(plan =>
      expect.objectContaining(plan),
    )))
    expect(commit.mock.calls[0][0].packages).toHaveLength(fixture.expectedPackages.length)
    expect(summary).toMatchObject({ skipped: fixture.expectedSkipped, failed: 0 })
    expect(summary?.items).toContainEqual(expect.objectContaining({ absolutePath: fixture.expectedMismatchPath, status: 'skipped', reason: 'typeMismatch' }))
  })

  it('uses real selected-folder scanning and suppresses only exact Manga/Anime folders represented in an active package', async () => {
    tempFixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'myhub-mixed-coordinator-'))
    const write = (relativePath: string) => {
      const absolutePath = path.join(tempFixtureRoot, relativePath)
      fs.mkdirSync(path.dirname(absolutePath), { recursive: true })
      fs.writeFileSync(absolutePath, 'synthetic media fixture')
      return absolutePath
    }
    const stillOne = write(path.join('work', '图', '001.jpg'))
    const stillTwo = write(path.join('work', '图', '002.jpg'))
    const gif = write(path.join('work', 'GIF', 'loop.gif'))
    const video = write(path.join('work', '视频', 'clip.mp4'))
    const unrelatedVideoFolder = path.join(tempFixtureRoot, 'separate', 'solo')
    write(path.join('separate', 'solo', 'unrelated.mp4'))
    const note = write('notes.txt')

    let realScanResult: any
    const scan = vi.fn(async (input: any) => {
      const result = await importScanner.scanSelectedSources({ source: input.source, mode: input.mode, paths: input.paths }, { includeMixedPackageScan: true })
      realScanResult = result
      const source = sourceTokens.createSourceToken(
        { webContentsId: 77 }, 'folder', 'other', 'Other',
        { policyId: mixedPackageScanner.SMART_AUTO_POLICY_ID, policyVersion: 1, strategy: 'all-files', extensionsSnapshot: [] },
        tempFixtureRoot, path.basename(tempFixtureRoot), '',
      )
      if (!result.success || !result.mixedPackageScanInput || !source.ok) return { success: false, message: 'synthetic scan failed' }
      const manifest = mixedPackageScanner.createMixedPackageManifest({
        ownerId: 77,
        sourceToken: source.sourceToken,
        operationId: input.operationId,
        rootPath: result.rootPath,
        ...result.mixedPackageScanInput,
      })
      if (!manifest) return { success: false, message: 'synthetic manifest failed' }
      const candidateIdByPath = new Map(manifest.candidates.map((entry: any) => [
        mixedPackageScanner.normalizePathForComparison(entry.candidate.absolutePath), entry.candidateId,
      ]))
      return {
        ...result,
        sourceToken: source.sourceToken,
        candidates: result.candidates.map((item: any) => {
          const candidateId = candidateIdByPath.get(mixedPackageScanner.normalizePathForComparison(item.absolutePath))
          return candidateId ? { ...item, candidateId } : item
        }),
        mixedPackageManifest: manifest,
      }
    })
    Object.assign(window, {
      electronAPI: {
        importScanSelectedSources: scan,
        mediaGroupCommitSmartPackages: vi.fn(),
        sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
        sqliteBatchAddResourcesToPages: vi.fn(),
        importSourceRelease: vi.fn().mockResolvedValue({ ok: true }),
        categoryList: vi.fn().mockResolvedValue({ ok: true, data: { categories: [] } }),
      },
    })

    const coordinator = useBatchImportCoordinator()
    expect(await coordinator.openSmartImport({ source: 'folder', paths: [tempFixtureRoot] })).toBe(true)
    expect(scan).toHaveBeenCalledOnce()
    const activePackage = coordinator.state.mixedPackageManifest?.packages.find(pkg => pkg.autoEligible)
    expect(activePackage).toMatchObject({ autoEligible: true, counts: { still: 2, gif: 1, video: 1 } })
    const candidates = coordinator.state.candidates
    const legacyPaths = realScanResult.candidates.map((item: any) => [item.absolutePath, item.classifiedResourceType])
    expect(legacyPaths).toEqual(expect.not.arrayContaining([[stillOne, 'SingleImage']]))
    expect(candidates.map(item => item.absolutePath)).toEqual(expect.arrayContaining([stillOne, stillTwo, gif, video, note]))
    expect(candidates.some(item => item.absolutePath === unrelatedVideoFolder && item.classifiedResourceType === 'Anime')).toBe(true)
    expect(candidates.some(item => item.absolutePath === path.dirname(stillOne) && item.classifiedResourceType === 'Manga')).toBe(false)
    expect(candidates.some(item => item.absolutePath === path.dirname(gif) && item.classifiedResourceType === 'Manga')).toBe(false)
    expect(candidates.some(item => item.absolutePath === path.dirname(video) && item.classifiedResourceType === 'Anime')).toBe(false)

    coordinator.setMixedPackageSelection(activePackage!.packageId, false)
    const ordinaryCandidates = coordinator.state.candidates
    for (const mediaPath of [stillOne, stillTwo, gif, video]) {
      expect(ordinaryCandidates.some(item => item.absolutePath === mediaPath), mediaPath).toBe(false)
    }
    expect(ordinaryCandidates.some(item => item.absolutePath === path.dirname(stillOne) && item.classifiedResourceType === 'Manga')).toBe(true)
    expect(ordinaryCandidates.some(item => item.absolutePath === path.dirname(gif) && item.classifiedResourceType === 'Manga')).toBe(true)
    expect(ordinaryCandidates.some(item => item.absolutePath === path.dirname(video) && item.classifiedResourceType === 'Anime')).toBe(true)
    expect(ordinaryCandidates.some(item => item.absolutePath === note)).toBe(true)
  })

  it('replaces the global target chooser, marks duplicates before publishing, and confirms with an empty cross-drive root', async () => {
    const duplicate = candidate('D:\\library\\already.exe', 'Game', '.exe')
    const game = candidate('D:\\new\\game.exe', 'Game', '.exe')
    const video = candidate('E:\\clips\\movie.mp4', 'Video', '.mp4')
    const candidates = [duplicate, game, video]
    const pageLookups: string[] = []
    const api = {
      importScanSelectedSources: vi.fn().mockResolvedValue({ success: true, candidates, warnings: [], rootPath: '' }),
      sqliteGetPageData: vi.fn(async (pageId: string) => {
        pageLookups.push(pageId)
        return { ok: true, data: pageId === 'games' ? [{ resourcePath: 'D:\\library\\already.exe' }] : [] }
      }),
      sqliteBatchAddResourcesToPages: vi.fn(async (entries: any[]) => ({ ok: true, count: entries.length })),
      createStorageBindingsBatch: vi.fn(async (paths: string[]) => ({
        success: true,
        data: { results: paths.map(() => ({ success: false, error: { code: 'NO_VOLUME', message: '' } })) },
      })),
      createStorageBinding: vi.fn(),
      categoryList: vi.fn().mockResolvedValue({ ok: true, data: { categories: [
        { id: 'custom-1710000000000-1234abcd', allowedResourceTypes: [] },
      ] } }),
      categoryMembersApply: vi.fn().mockResolvedValue({ ok: true, data: { addedCount: 1 } }),
    }
    Object.assign(window, { electronAPI: api })

    const coordinator = useBatchImportCoordinator()
    const gameReload = vi.fn()
    const videoReload = vi.fn()
    coordinator.registerPageContext('games', makeContext('games', 'Game', gameReload))
    coordinator.registerPageContext('videos', makeContext('videos', 'Video', videoReload))
    expect(await coordinator.openFromGlobal([{ id: 'games', name: '游戏', icon: '', resourceTypes: ['Game'] }])).toBe(true)
    expect(coordinator.state.phase).toBe('selecting-target')

    const opened = await coordinator.openSmartImport({
      source: 'files',
      categoryId: 'custom-1710000000000-1234abcd',
    })
    expect(opened).toBe(true)
    expect(coordinator.state.smartMode).toBe(true)
    expect(coordinator.state.rootPath).toBe('')
    expect(coordinator.state.candidates.map(item => item.duplicateInDB)).toEqual([true, false, false])
    expect(pageLookups).toEqual(['games', 'videos'])

    const summary = await coordinator.confirm(coordinator.state.candidates, [], undefined)
    expect(summary).toMatchObject({ succeeded: 2, duplicate: 1, failed: 0 })
    expect(api.sqliteBatchAddResourcesToPages).toHaveBeenCalledOnce()
    const savedEntries = api.sqliteBatchAddResourcesToPages.mock.calls[0][0]
    expect(savedEntries.map((entry: any) => [entry.pageId, entry.resourceType])).toEqual([
      ['games', 'game'], ['videos', 'movie'],
    ])
    expect(api.createStorageBindingsBatch).toHaveBeenCalledOnce()
    expect(api.createStorageBindingsBatch.mock.calls[0][0]).toEqual(['D:\\new\\game.exe', 'E:\\clips\\movie.mp4'])
    expect(api.categoryMembersApply).toHaveBeenCalledWith({
      members: [
        { resourceType: 'games', resourceId: expect.any(String) },
        { resourceType: 'video', resourceId: expect.any(String) },
      ],
      addCategoryIds: ['custom-1710000000000-1234abcd'],
      removeCategoryIds: [],
    })
    expect(summary?.categoryLinkResult).toEqual({ ok: true, addedCount: 1 })
    expect(gameReload).toHaveBeenCalledOnce()
    expect(videoReload).toHaveBeenCalledOnce()
  })

  it('checks database duplicates only in each candidate destination page for mixed imports', async () => {
    const clipPath = 'D:\\clips\\one.mp4'
    const duplicateVideoPath = 'D:\\clips\\already-in-videos.mp4'
    const clip = candidate(clipPath, 'Video', '.mp4')
    const sql = candidate('D:\\incoming\\extra.sql', 'Other', '.sql')
    const duplicateVideo = candidate(duplicateVideoPath, 'Video', '.mp4')
    let scanCandidates = [clip]
    const pageLookups: string[] = []
    const api = {
      importScanSelectedSources: vi.fn(async () => ({ success: true as const, candidates: scanCandidates, warnings: [], rootPath: '' })),
      sqliteGetPageData: vi.fn(async (pageId: string) => {
        pageLookups.push(pageId)
        const data = pageId === 'other'
          ? [{ resourcePath: clipPath }]
          : pageId === 'videos'
            ? [{ resourcePath: duplicateVideoPath }]
            : []
        return { ok: true, data }
      }),
      sqliteBatchAddResourcesToPages: vi.fn(async (entries: any[]) => ({ ok: true, count: entries.length })),
      createStorageBindingsBatch: vi.fn(async (paths: string[]) => ({
        success: true,
        data: { results: paths.map(() => ({ success: false, error: { code: 'NO_VOLUME', message: '' } })) },
      })),
      createStorageBinding: vi.fn(),
    }
    Object.assign(window, { electronAPI: api })

    const coordinator = useBatchImportCoordinator()
    expect(await coordinator.openSmartImport({ source: 'files' })).toBe(true)
    expect(coordinator.state.candidates.map(item => item.duplicateInDB)).toEqual([false])
    const alone = await coordinator.confirm(coordinator.state.candidates, [])
    expect(alone?.items).toContainEqual(expect.objectContaining({ absolutePath: clipPath, status: 'success' }))
    coordinator.close()

    scanCandidates = [clip, sql, duplicateVideo]
    expect(await coordinator.openSmartImport({ source: 'files' })).toBe(true)
    expect(coordinator.state.candidates.map(item => item.duplicateInDB)).toEqual([false, false, true])
    const mixed = await coordinator.confirm(coordinator.state.candidates, [])
    expect(mixed).toMatchObject({ succeeded: 2, duplicate: 1, failed: 0 })
    expect(mixed?.items).toContainEqual(expect.objectContaining({ absolutePath: clipPath, status: 'success' }))
    expect(mixed?.items).toContainEqual(expect.objectContaining({ absolutePath: 'D:\\incoming\\extra.sql', status: 'success' }))
    expect(mixed?.items).toContainEqual(expect.objectContaining({ absolutePath: duplicateVideoPath, status: 'duplicate', reason: 'duplicateInDB' }))
    const savedEntries = api.sqliteBatchAddResourcesToPages.mock.calls[1][0]
    expect(savedEntries.map((entry: any) => [entry.pageId, entry.resourceType])).toEqual([
      ['videos', 'movie'], ['other', 'other'],
    ])
    expect(pageLookups).toEqual(['videos', 'videos', 'videos', 'other', 'videos', 'other'])
  })

  it('retries a smart scan using the frozen source options after a recoverable scan error', async () => {
    const file = candidate('C:\\picked\\book.epub', 'Novel', '.epub')
    const scan = vi.fn()
      .mockResolvedValueOnce({ success: false, code: 'SCAN_FAILED', message: '扫描失败' })
      .mockResolvedValueOnce({ success: true, candidates: [file], warnings: [], rootPath: 'C:\\picked' })
    Object.assign(window, {
      electronAPI: {
        importScanSelectedSources: scan,
        sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
        sqliteBatchAddResourcesToPages: vi.fn().mockResolvedValue({ ok: true, count: 1 }),
        createStorageBindingsBatch: vi.fn().mockResolvedValue({ success: true, data: { results: [{ success: false }] } }),
        createStorageBinding: vi.fn(),
      },
    })

    const coordinator = useBatchImportCoordinator()
    expect(await coordinator.openSmartImport({ source: 'drop', paths: ['C:\\picked'] })).toBe(false)
    expect(coordinator.state.scanError).toBe('扫描失败')
    expect(await coordinator.retrySmartImport()).toBe(true)
    expect(scan).toHaveBeenCalledTimes(2)
    expect(scan.mock.calls[1][0]).toEqual({ source: 'drop', mode: 'auto', operationId: 2, paths: ['C:\\picked'] })
    expect(coordinator.state.candidates).toHaveLength(1)
  })

  it('fills a Manga archive cover through the existing image-entry helpers before atomic persistence', async () => {
    const manga = candidate('F:\\manga\\volume.cbz', 'Manga', '.cbz')
    const saveBatch = vi.fn(async (entries: any[]) => ({ ok: true, count: entries.length }))
    Object.assign(window, {
      electronAPI: {
        importScanSelectedSources: vi.fn().mockResolvedValue({ success: true, candidates: [manga], warnings: [], rootPath: '' }),
        sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
        sqliteBatchAddResourcesToPages: saveBatch,
        createStorageBindingsBatch: vi.fn().mockResolvedValue({ success: true, data: { results: [{ success: false }] } }),
        createStorageBinding: vi.fn(),
        listImageFilesInArchive: vi.fn().mockResolvedValue({ success: true, files: ['pages/001.png', 'cover/front.jpg'] }),
      },
    })

    const coordinator = useBatchImportCoordinator()
    expect(await coordinator.openSmartImport({ source: 'files' })).toBe(true)
    const summary = await coordinator.confirm(coordinator.state.candidates, [])
    expect(summary?.succeeded).toBe(1)
    const savedManga = saveBatch.mock.calls[0][0][0].resource
    expect(savedManga.coverPath).toBe('archive:///F:/manga/volume.cbz#cover%2Ffront.jpg')
  })

  it('accepts a multi-file source from the global target chooser and applies the selected page policy', async () => {
    const files = [
      candidate('D:\\games\\one.exe', 'Game', '.exe'),
      candidate('E:\\games\\two.swf', 'Game', '.swf'),
    ]
    const scan = vi.fn().mockResolvedValue({ success: true, candidates: files, warnings: [], rootPath: '' })
    const saveBatch = vi.fn(async (entries: any[]) => ({ ok: true, count: entries.length }))
    Object.assign(window, {
      electronAPI: {
        importScanSelectedSources: scan,
        sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
        sqliteBatchAddResourcesToPages: saveBatch,
        createStorageBindingsBatch: vi.fn().mockResolvedValue({ success: true, data: { results: [
          { success: false }, { success: false },
        ] } }),
        createStorageBinding: vi.fn(),
      },
    })

    const coordinator = useBatchImportCoordinator()
    const reloaded = vi.fn()
    const context = makeContext('games', 'Game', reloaded)
    coordinator.registerPageContext('games', context)
    await coordinator.openFromGlobal([{ id: 'games', name: '游戏', icon: '', resourceTypes: ['Game'] }])
    expect(await coordinator.onTargetPageSelected({ pageId: 'games', source: 'files', navigateTo: vi.fn() })).toBe(true)
    expect(coordinator.state.smartMode).toBe(true)
    expect(scan).toHaveBeenCalledWith({ source: 'files', mode: 'page', pageId: 'games', resourceType: 'Game' })
    expect(coordinator.state.candidates.every(item => item.duplicateInDB === false)).toBe(true)

    const summary = await coordinator.confirm(coordinator.state.candidates, [])
    expect(summary?.succeeded).toBe(2)
    expect(saveBatch.mock.calls[0][0].map((entry: any) => entry.pageId)).toEqual(['games', 'games'])
    expect(context.saveData).not.toHaveBeenCalled()
    expect(reloaded).toHaveBeenCalledOnce()
  })
})
