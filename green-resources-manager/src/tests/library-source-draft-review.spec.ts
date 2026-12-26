import Database from 'better-sqlite3'
import { createRequire } from 'node:module'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { trustedEvent } from './helpers/trusted-sender'

const require = createRequire(import.meta.url)

it('binds group review to the active draft and passes only authorized prepared indices to the transaction', async () => {
  const handlers = require('../../electron/ipc/media-group-handlers')
  const drafts = require('../../electron/services/import-draft-session')
  const sources = require('../../electron/services/import-source-token')
  const scanner = require('../../electron/services/group-candidate-scanner')
  const repository = require('../../electron/database/media-group-repository')
  const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
  const { clearTrustedWebContents } = require('../../electron/utils/trusted-webcontents')
  const { CLASS_IMPORT_POLICY } = require('../../electron/services/import-policy')
  const root = await mkdtemp(join(tmpdir(), 'myhub-review-draft-'))
  const main = join(root, 'main.mp4')
  const cover = join(root, 'PRIVATE_CANARY_7429.jpg')
  const resolved = vi.spyOn(repository, 'resolveExistingResourcesFresh').mockImplementation(() => [
    { candidateId: 'main', matches: [{ resourceType: 'video', resourceId: 'stored-main', tableName: 'video' }], currentlyGrouped: false },
  ])
  const write = vi.spyOn(repository, 'commitPreparedDraftImportAndGroupsTx').mockReturnValue(['stored-group'])
  const bind = vi.fn().mockResolvedValue({ success: true, data: { binding: {} } })
  const registered = new Map<string, (...args: any[]) => Promise<any>>()
  handlers.__setDbFactory(() => new Database(':memory:'))
  handlers.__setStorageBindingService({ createStorageBinding: bind })
  handlers.setGetAllWindows(() => [])
  configureSenderValidation({ isDev: true })

  try {
    await Promise.all([writeFile(main, 'main'), writeFile(cover, 'cover')])
    const members = await Promise.all([
      ['main', main, 'video', '.mp4'],
      ['cover', cover, 'singleImage', '.jpg'],
    ].map(async ([candidateId, absolutePath, detectedResourceType, extension]) => {
      const { size, mtimeMs } = await stat(absolutePath)
      return {
        candidateId, absolutePath, detectedResourceType, extension,
        fingerprint: { size, mtimeMs, normalizedRealPath: scanner.normalizePathForComparison(absolutePath) },
      }
    }))
    const owner = trustedEvent({ id: 9832 })
    const sender = owner.sender as { id: number }
    const snapshot = { policyId: 'video', policyVersion: 1, strategy: 'all-files', extensionsSnapshot: CLASS_IMPORT_POLICY.Video.extensions }
    const source = sources.createSourceToken({ webContentsId: sender.id }, 'folder', 'videos', 'Video', snapshot, root, 'fixture', '')
    const draft = drafts.createDraftSession({ webContentsId: sender.id }, source.sourceToken, 'videos', 'Video', snapshot, root, [
      { groupCandidateId: 'group', displayName: 'Fixture', canonicalGroupKey: 'videos::fixture', members },
    ], 'unknown')
    handlers.registerMediaGroupIpcHandlers({ handle: (channel: string, handler: (...args: any[]) => Promise<any>) => registered.set(channel, handler) }, {}, {
      loadSourceRules: async () => [],
    })
    const commit = registered.get('media-group-commit-draft')!
    const input = {
      draftSessionToken: draft.draftSessionToken,
      confirmed: [{ groupCandidateId: 'group', members: [{ candidateId: 'main', role: 'main' }, { candidateId: 'cover', role: 'cover' }] }],
    }
    expect(await commit(owner, { ...input, confirmedGeneralCandidateIds: ['main', 'foreign'] })).toMatchObject({ code: 'INVALID_INPUT' })
    expect(await commit(owner, { ...input, confirmedGeneralCandidateIds: ['main'] })).toMatchObject({ code: 'SOURCE_REVIEW_REQUIRED' })
    expect(resolved).not.toHaveBeenCalled()
    expect(bind).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    expect(await commit(owner, { ...input, confirmedGeneralCandidateIds: ['cover', 'main'] })).toMatchObject({ ok: true })
    expect(write.mock.calls[0][5]).toEqual({ confirmedGeneralPayloadIndices: [0, 1] })
    expect(await commit(owner, { ...input, confirmedGeneralCandidateIds: ['main', 'cover'] })).toMatchObject({ code: 'DRAFT_SESSION_CONSUMED' })
    expect(write).toHaveBeenCalledOnce()
  } finally {
    resolved.mockRestore()
    write.mockRestore()
    handlers.__resetDbFactory()
    drafts.__reset()
    sources.__reset()
    configureSenderValidation({ isDev: false })
    clearTrustedWebContents()
    await rm(root, { recursive: true, force: true })
  }
})
