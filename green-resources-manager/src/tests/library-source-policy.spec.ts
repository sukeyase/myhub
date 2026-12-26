import { createRequire } from 'node:module'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { trustedEvent } from './helpers/trusted-sender'
import { describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)

describe('library source policy', () => {
  it('uses Windows segment boundaries and applies protected before nested general', () => {
    const { evaluateSourcePath } = require('../../electron/services/library-source-policy')
    const rules = [
      { path: 'C:\\Books', mode: 'general' },
      { path: 'C:\\Books\\private', mode: 'protected' },
      { path: 'C:\\Books\\private\\sub', mode: 'general' },
    ]
    expect(evaluateSourcePath('c:/BOOKS/private/sub/file.txt', rules, { platform: 'win32' }).disposition).toBe('protected')
    expect(evaluateSourcePath('c:/BOOKS/private-not/file.txt', rules, { platform: 'win32' }).disposition).toBe('general')
    expect(evaluateSourcePath('C:Books/file.txt', rules, { platform: 'win32' }).disposition).toBe('review')
  })

  it('omits protected paths and folder aggregates while retaining unknown leaf candidates', async () => {
    const { createSourcePathEvaluator } = require('../../electron/services/library-source-policy')
    const { scanSelectedSources } = require('../../electron/services/import-scanner')
    const root = await mkdtemp(join(tmpdir(), 'myhub-source-'))
    try {
      const protectedPath = join(root, 'PRIVATE_CANARY_7429')
      await mkdir(protectedPath)
      await writeFile(join(protectedPath, 'PRIVATE_CANARY_7429.png'), '')
      await writeFile(join(root, 'public.png'), '')
      const evaluator = createSourcePathEvaluator([{ path: protectedPath, mode: 'protected' }])
      const readdir = vi.spyOn(require('node:fs').promises, 'readdir')
      const result = await scanSelectedSources({ source: 'folder', mode: 'auto', paths: [root] }, {
        evaluateSource: evaluator, includeMixedPackageScan: true, includeSelectedRoots: true,
      })
      const enumeratedPaths = readdir.mock.calls.map(([directory]) => String(directory))
      readdir.mockRestore()
      expect(enumeratedPaths.some(directory => directory.includes('PRIVATE_CANARY_7429'))).toBe(false)
      expect(result.success).toBe(true)
      expect(JSON.stringify(result)).not.toContain('PRIVATE_CANARY_7429')
      expect(result.candidates).toMatchObject([{ kind: 'file', name: 'public.png', contentRating: 'unknown' }])
      expect(result.candidates).toHaveLength(1)
      expect(result.selectedRoots).toEqual([])
      expect(result.mixedPackageScanInput.completeDirectoryRoots).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('keeps physically verified ordinary directories available when a different drive is offline', async () => {
    const { createSourcePathEvaluator } = require('../../electron/services/library-source-policy')
    const failMissing = () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }) }
    const directory = { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false }
    const file = { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false }
    const fs = {
      realpath: vi.fn(async (name: string) => name.toLowerCase().startsWith('z:') ? failMissing() : name),
      lstat: vi.fn(async (name: string) => {
        if (name.toLowerCase().startsWith('z:')) failMissing()
        return name.endsWith('.png') ? file : directory
      }),
    }
    const evaluate = createSourcePathEvaluator([
      { path: 'C:\\Ordinary', mode: 'general' },
      { path: 'Z:\\PRIVATE_CANARY_7429', mode: 'protected' },
    ], { fs, platform: 'win32' })
    expect(await evaluate('C:\\Ordinary\\one.png')).toMatchObject({ contentRating: 'general', traversable: true })
    expect(await evaluate('C:\\Ordinary\\two.png')).toMatchObject({ contentRating: 'general', traversable: true })
    expect(fs.lstat.mock.calls.filter(([name]) => name === 'c:\\ordinary')).toHaveLength(1)
    expect(await evaluate('Z:\\Elsewhere\\photo.png')).toMatchObject({ disposition: 'review', traversable: false })
    expect(await evaluate('Z:\\PRIVATE_CANARY_7429\\photo.png')).toMatchObject({ disposition: 'protected', traversable: false })
  })

  it('canonicalizes junction and symlink aliases, with missing paths pending review', async () => {
    const { createSourcePathEvaluator } = require('../../electron/services/library-source-policy')
    const root = await mkdtemp(join(tmpdir(), 'myhub-source-'))
    try {
      const protectedPath = join(root, 'PRIVATE_CANARY_7429')
      const alias = join(root, 'alias')
      await mkdir(protectedPath)
      await writeFile(join(protectedPath, 'sample.png'), '')
      await symlink(protectedPath, alias, process.platform === 'win32' ? 'junction' : 'dir')
      const evaluator = createSourcePathEvaluator([{ path: alias, mode: 'protected' }])
      expect(await evaluator(join(protectedPath, 'sample.png'))).toMatchObject({ disposition: 'protected', traversable: false })
      expect(await evaluator(join(alias, 'sample.png'))).toMatchObject({ disposition: 'protected', traversable: false })
      expect(await evaluator(join(root, 'missing'))).toMatchObject({ disposition: 'review', traversable: false })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

it('filters protected drop selections and prevents a contaminated parent smart package', async () => {
  const { registerIpcHandlers } = require('../../electron/ipc/import-scanner-handlers')
  const sqlite = require('../../electron/database/sqlite')
  const { clearTrustedWebContents } = require('../../electron/utils/trusted-webcontents')
  const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
  const root = await mkdtemp(join(tmpdir(), 'myhub-source-ipc-'))
  sqlite.__setTestDbPath(join(root, 'unused.db'))
  configureSenderValidation({ isDev: true })
  try {
    const protectedPath = join(root, 'PRIVATE_CANARY_7429')
    await mkdir(protectedPath)
    await writeFile(join(protectedPath, 'PRIVATE_CANARY_7429.png'), '')
    await writeFile(join(root, 'one.png'), '')
    await writeFile(join(root, 'two.png'), '')
    const handlers = new Map<string, (...args: any[]) => Promise<any>>()
    registerIpcHandlers({ handle: (channel: string, handler: (...args: any[]) => Promise<any>) => handlers.set(channel, handler) }, {
      loadSourceRules: async () => [{ path: protectedPath, mode: 'protected' }],
    })
    const owner = trustedEvent()
    const scan = handlers.get('import-scan-selected-sources')!
    const authorize = handlers.get('import-register-native-drop')!
    const progress: unknown[] = []
    Object.assign(owner.sender as object, { send: (_channel: string, details: unknown) => progress.push(details) })
    const paths = [protectedPath, root]
    expect(await authorize(owner, paths)).toBe(true)
    const result = await scan(owner, { source: 'drop', mode: 'auto', paths, operationId: 1 })
    expect(result.success).toBe(true)
    expect(result.candidates.map((candidate: any) => candidate.contentRating)).toEqual(['unknown', 'unknown'])
    expect(result.candidates.map((candidate: any) => candidate.kind)).toEqual(['file', 'file'])
    expect(result.mixedPackageManifest).toBeUndefined()
    expect(result.scanProof).toBeUndefined()
    expect(JSON.stringify({ result, progress })).not.toContain('PRIVATE_CANARY_7429')
  } finally {
    configureSenderValidation({ isDev: false })
    sqlite.__resetTestDbPath()
    clearTrustedWebContents()
    await rm(root, { recursive: true, force: true })
  }
})

it('does not record a previously authorized recent source after it becomes protected', async () => {
  const { createRecentImportSources } = require('../../electron/services/recent-import-sources')
  const { createSourcePathEvaluator, evaluateDirectoryTree } = require('../../electron/services/library-source-policy')
  const { validateSelectedPath } = require('../../electron/services/import-scanner')
  const root = await mkdtemp(join(tmpdir(), 'myhub-source-history-'))
  try {
    const source = join(root, 'PRIVATE_CANARY_7429')
    await mkdir(source)
    const candidatePath = join(source, 'sample.png')
    await writeFile(candidatePath, '')
    const databasePath = join(root, 'unused.db')
    const historyPath = join(root, 'history')
    const history = createRecentImportSources({
      getDatabasePath: () => databasePath,
      getHistoryDirectory: () => historyPath,
      validateSelectedPath,
      getStoredResources: () => [{ path: candidatePath }],
    })
    const selected = await validateSelectedPath(source)
    const sender = {}
    const proof = history.issue(sender, databasePath, [selected], [{ absolutePath: candidatePath }])
    const evaluate = createSourcePathEvaluator([{ path: source, mode: 'protected' }])
    expect(await history.recordVerified(sender, proof, [], async (candidate: string, folder: boolean) => {
      const policy = folder ? await evaluateDirectoryTree(candidate, evaluate) : await evaluate(candidate)
      return policy.traversable
    })).toBe(false)
    expect(history.list()).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
