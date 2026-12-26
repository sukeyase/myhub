// @vitest-environment node
import { createRequire } from 'node:module'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { expect, it, vi } from 'vitest'
import { createSchemaDbFile } from './helpers/favorites-fixtures'
import { makeTrustedSender } from './helpers/trusted-sender'

const require = createRequire(import.meta.url)
const { registerSmartPackageCommitHandler } = require('../../electron/ipc/media-group-smart-package-handler')
const { runMigrations } = require('../../electron/database/migrations/migration-runner')
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
const scanner = require('../../electron/services/mixed-package-scanner')
const tokens = require('../../electron/services/import-source-token')
const policy = require('../../electron/database/library-policy-repository')
const repository = require('../../electron/database/media-group-repository')

it('binds smart confirmation to selected manifest IDs and rejects changed files before opening the database', async () => {
  const fixture = createSchemaDbFile()
  const databasePath = join(fixture.dir, 'smart.db')
  const db = new Database(databasePath)
  const root = join(fixture.dir, 'approved')
  const senderId = 671
  mkdirSync(root)
  try {
    expect(await runMigrations(db, { backupDir: fixture.dir })).toMatchObject({ ok: true })
    policy.ensureLibraryPolicySchema(db)
    const candidates = [
      { name: '001.jpg', extension: '.jpg', classifiedResourceType: 'SingleImage' },
      { name: 'clip.mp4', extension: '.mp4', classifiedResourceType: 'Video' },
    ].map(candidate => {
      const absolutePath = join(root, candidate.name)
      writeFileSync(absolutePath, 'PRIVATE_CANARY_7429')
      return { ...candidate, absolutePath, relativePath: candidate.name, kind: 'file' }
    })
    const issue = (operationId: number) => {
      const source = tokens.createSourceToken({ webContentsId: senderId }, 'folder', 'other', 'Other', {
        policyId: scanner.SMART_AUTO_POLICY_ID, policyVersion: 1, strategy: 'all-files', extensionsSnapshot: ['*'],
      }, root, 'owned-source', '')
      const manifest = scanner.createMixedPackageManifest({
        ownerId: senderId, sourceToken: source.sourceToken, operationId, rootPath: root, candidates,
        completeDirectoryRoots: [root], authorizedSources: [{ kind: 'folder', absolutePath: root }],
      })
      expect(manifest.candidates[0]).not.toHaveProperty('sourceIdentity')
      return {
        manifestToken: manifest.manifestToken, sourceToken: source.sourceToken, operationId,
        selectedCandidateIds: manifest.candidates.map((candidate: { candidateId: string }) => candidate.candidateId),
        packages: [{ packageId: manifest.packages[0].packageId, title: 'Synthetic', creatorName: '', staticMode: 'singles' }],
        categoryIds: [], commonTags: ['test'],
      }
    }
    const openDb = vi.fn(() => new Database(databasePath))
    const publish = vi.fn()
    const callbacks = new Map<string, (event: unknown, input: unknown) => Promise<unknown>>()
    configureSenderValidation({ isDev: false, indexPath: 'C:\\test\\dist\\index.html' })
    registerSmartPackageCommitHandler({ handle: (channel: string, callback: never) => callbacks.set(channel, callback) }, {
      validateSenderFrame: () => true,
      openDb,
      getStorageBindingService: () => ({}),
      fail: (code: string) => ({ ok: false, code }),
      mapPublicError: (error: { bizCode?: string }) => ({ ok: false, code: error.bizCode }),
      publishSmartImportCommitted: publish,
      repo: repository,
    })
    const event = { sender: makeTrustedSender({ id: senderId }), senderFrame: { parent: null, url: 'file:///C:/test/dist/index.html' } }
    const commit = (input: unknown) => callbacks.get('media-group-commit-smart-packages')!(event, input)
    const old = issue(121)
    const replaced = candidates[1].absolutePath
    renameSync(replaced, join(root, 'old-clip.tmp'))
    writeFileSync(replaced, 'PRIVATE_CANARY_7429')
    expect(await commit({ ...old, confirmedGeneralCandidateIds: old.selectedCandidateIds }))
      .toMatchObject({ ok: false, code: 'FILE_CHANGED' })
    expect(openDb).not.toHaveBeenCalled()

    const input = issue(122)
    expect(await commit({ ...input, confirmedGeneralCandidateIds: ['not-in-this-manifest'] }))
      .toMatchObject({ ok: false, code: 'INVALID_INPUT' })
    expect(await commit(input)).toMatchObject({ ok: false, code: 'SOURCE_REVIEW_REQUIRED' })
    policy.setSourceRule(db, root, 'protected')
    expect(await commit({ ...input, confirmedGeneralCandidateIds: input.selectedCandidateIds }))
      .toMatchObject({ ok: false, code: 'SOURCE_PROTECTED' })
    expect(db.prepare('SELECT count(*) AS n FROM video').get()).toEqual({ n: 0 })
    expect(db.prepare('SELECT count(*) AS n FROM media_groups').get()).toEqual({ n: 0 })
    expect(publish).not.toHaveBeenCalled()

    policy.setSourceRule(db, root, 'remove')
    expect(await commit({ ...input, confirmedGeneralCandidateIds: input.selectedCandidateIds }))
      .toMatchObject({ ok: true })
    expect(db.prepare('SELECT count(*) AS n FROM video').get()).toEqual({ n: 1 })
    expect(publish).toHaveBeenCalledOnce()
  } finally {
    tokens.__reset()
    scanner.__reset()
    db.close()
    fixture.cleanup()
  }
})

it('requires confirmation for each unknown prepared member and rejects a newly protected member atomically', async () => {
  const fixture = createSchemaDbFile()
  const db = new Database(join(fixture.dir, 'groups.db'))
  try {
    expect(await runMigrations(db, { backupDir: fixture.dir })).toMatchObject({ ok: true })
    policy.ensureLibraryPolicySchema(db)
    const protectedRoot = join(fixture.dir, 'nested')
    mkdirSync(protectedRoot)
    const videoPath = join(fixture.dir, 'clip.mp4')
    const coverPath = join(protectedRoot, 'PRIVATE_CANARY_7429.jpg')
    for (const file of [videoPath, coverPath]) writeFileSync(file, 'synthetic')
    const payloads = [
      { resourceType: 'video', tableName: 'video', resourceId: 'clip', resourcePath: videoPath, role: 'main' },
      { resourceType: 'singleImage', tableName: 'singleImage', resourceId: 'still', resourcePath: coverPath, role: 'gallery' },
    ]
    const apply = db.transaction((confirmedGeneralPayloadIndices: number[]) => repository.applyPreparedImportTx(
      db, payloads, [{ memberPayloadIndices: [0, 1] }], 'videos', { confirmedGeneralPayloadIndices },
    ))
    expect(() => apply.immediate([0])).toThrow('SOURCE_REVIEW_REQUIRED')
    policy.setSourceRule(db, protectedRoot, 'protected')
    expect(() => apply.immediate([0, 1])).toThrow('SOURCE_PROTECTED')
    expect(db.prepare('SELECT count(*) AS n FROM video').get()).toEqual({ n: 0 })
    expect(db.prepare('SELECT count(*) AS n FROM media_group_members').get()).toEqual({ n: 0 })
    policy.setSourceRule(db, protectedRoot, 'remove')
    expect(apply.immediate([0, 1])).toHaveLength(1)
    expect(db.prepare('SELECT count(*) AS n FROM media_group_members').get()).toEqual({ n: 2 })
  } finally {
    db.close()
    fixture.cleanup()
  }
})
