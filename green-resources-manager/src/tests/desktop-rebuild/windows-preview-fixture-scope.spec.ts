// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const WORKTREE_ROOT = path.resolve(APP_ROOT, '..')
const QA_ROOT = path.join(WORKTREE_ROOT, 'qa')
const APP_QA_ROOT = path.join(APP_ROOT, 'qa')
const SCRIPT_PATH = path.join(APP_ROOT, 'scripts', 'qa', 'seed-windows-preview.cjs')
const require = createRequire(import.meta.url)
const fixtureScript = require(SCRIPT_PATH) as {
  main: (argv: string[], dependencies?: Record<string, unknown>) => Promise<unknown>
  resolveProfileTarget: (profile: string) => {
    appRoot: string
    worktreeRoot: string
    qaRoot: string
    profileRoot: string
  }
}
const PROFILE_MARKER = 'windows-preview-fixture.json'
const PNG_NAMES = [
  'qa-preview-image-01.png',
  'qa-preview-image-02.png',
  'qa-preview-image-03.png',
  'qa-preview-image-04.png',
]
const PNG_SOURCE_NAMES = [
  'single-image-v3.png',
  'novel-v3.png',
  'game-v3.png',
  'video-v3.png',
]
const TXT_NAMES = ['qa-preview-novel-01.txt', 'qa-preview-novel-02.txt']

function nextProfileName(kind: string): string {
  return `qa-test-windows-preview-${kind}-${process.pid}-${randomUUID().replace(/-/g, '')}`
}

function lstatIfPresent(targetPath: string): fs.Stats | null {
  try {
    return fs.lstatSync(targetPath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

function normalizedPathForComparison(value: string): string {
  let normalized = path.resolve(value)
  if (normalized.startsWith('\\\\?\\')) normalized = normalized.slice(4)
  return normalized.replace(/[\\/]+$/u, '').toLowerCase()
}

function assertNoReparseComponents(targetPath: string): void {
  const absoluteTarget = path.resolve(targetPath)
  const parsed = path.parse(absoluteTarget)
  let current = parsed.root
  const segments = absoluteTarget.slice(parsed.root.length).split(path.sep).filter(Boolean)

  for (let index = 0; index < segments.length; index += 1) {
    current = path.join(current, segments[index])
    const stat = lstatIfPresent(current)
    if (!stat) return
    if (stat.isSymbolicLink()) throw new Error('Test fixture root cannot traverse a reparse point')
    if (process.platform === 'win32' && fs.realpathSync.native) {
      const realPath = fs.realpathSync.native(current)
      if (normalizedPathForComparison(realPath) !== normalizedPathForComparison(current)) {
        throw new Error('Test fixture root cannot traverse a reparse point')
      }
    }
    if (index < segments.length - 1 && !stat.isDirectory()) {
      throw new Error('Test fixture parent is not a directory')
    }
  }
}

function ensureSafeQaRoot(): void {
  assertNoReparseComponents(APP_ROOT)
  assertNoReparseComponents(QA_ROOT)
  const qaStat = lstatIfPresent(QA_ROOT)
  if (qaStat) {
    if (!qaStat.isDirectory()) throw new Error('The QA fixture parent is not a directory')
    return
  }
  fs.mkdirSync(QA_ROOT)
}

function directProfilePath(profile: string): string {
  const profileRoot = path.resolve(QA_ROOT, profile)
  if (path.dirname(profileRoot) !== path.resolve(QA_ROOT)) throw new Error('Test profile escaped the QA root')
  return profileRoot
}

function assertProfileDoesNotExist(profileRoot: string): void {
  if (lstatIfPresent(profileRoot)) throw new Error('Randomized test profile already exists')
}

function childEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GRM_SMOKE_TEST: '1' }
  delete env.GRM_TEMP_DATA_ROOT
  delete env.GRM_ACTIVITY_TEST_DB_PATH
  delete env.VITEST
  delete env.NODE_ENV
  return env
}

function runCli(args: string[]) {
  return spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd: APP_ROOT,
    encoding: 'utf8',
    timeout: 60_000,
    env: childEnvironment(),
  })
}

function runMainProbe(args: string[]) {
  const probeCode = String.raw`
const fs = require('node:fs');
const Module = require('node:module');
const scriptPath = ${JSON.stringify(SCRIPT_PATH)};
const args = ${JSON.stringify(args)};
const businessLoads = [];
const writes = [];
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  const normalized = String(request).replace(/\\/g, '/');
  if (normalized.endsWith('/electron/database/sqlite.js') || normalized.endsWith('/electron/database/resource-activity.js') || normalized === 'better-sqlite3') {
    businessLoads.push(normalized);
  }
  return originalLoad.call(this, request, parent, isMain);
};
for (const name of ['mkdirSync', 'writeFileSync', 'appendFileSync', 'copyFileSync', 'renameSync', 'rmSync']) {
  const original = fs[name];
  fs[name] = function(...values) {
    writes.push(name);
    return original.apply(this, values);
  };
}
const fixture = require(scriptPath);
fixture.main(args).then(
  () => process.stdout.write(JSON.stringify({ ok: true, businessLoads, writes })),
  error => process.stdout.write(JSON.stringify({ ok: false, code: error && error.code, businessLoads, writes })),
);
`
  return spawnSync(process.execPath, ['-e', probeCode], {
    cwd: APP_ROOT,
    encoding: 'utf8',
    timeout: 10_000,
    env: childEnvironment(),
  })
}

function errorEnvelope(stderr: string): { ok?: boolean; code?: string } {
  return JSON.parse(stderr.trim()) as { ok?: boolean; code?: string }
}

function cleanupSentinelProfile(profileRoot: string, sentinelPath: string, sentinelText: string): void {
  const rootStat = lstatIfPresent(profileRoot)
  if (!rootStat || !rootStat.isDirectory() || rootStat.isSymbolicLink()) return
  const names = fs.readdirSync(profileRoot)
  if (names.length !== 1 || names[0] !== path.basename(sentinelPath)) return
  if (fs.readFileSync(sentinelPath, 'utf8') !== sentinelText) return
  fs.unlinkSync(sentinelPath)
  fs.rmdirSync(profileRoot)
}

function cleanupSyntheticProfile(profile: string, profileRoot: string): void {
  const expectedRoot = directProfilePath(profile)
  if (path.resolve(profileRoot) !== expectedRoot) throw new Error('Refusing to clean a path outside the owned QA profile')
  const rootStat = lstatIfPresent(expectedRoot)
  if (!rootStat || !rootStat.isDirectory() || rootStat.isSymbolicLink()) return

  const markerPath = path.join(expectedRoot, PROFILE_MARKER)
  const markerStat = lstatIfPresent(markerPath)
  if (!markerStat || !markerStat.isFile() || markerStat.isSymbolicLink()) return
  const marker = JSON.parse(fs.readFileSync(markerPath, 'utf8')) as { kind?: string; schemaVersion?: number; profile?: string }
  if (marker.kind !== 'synthetic' || marker.schemaVersion !== 1 || marker.profile !== profile) return
  fs.rmSync(expectedRoot, { recursive: true, force: false })
}

describe('Windows preview fixture scope', () => {
  it('rejects an invalid profile before loading business services or writing files', () => {
    const result = runMainProbe(['--profile', '../qa-outside'])
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(0)
    const envelope = JSON.parse(result.stdout.trim()) as {
      ok: boolean
      code?: string
      businessLoads: string[]
      writes: string[]
    }
    expect(envelope).toEqual({
      ok: false,
      code: 'INVALID_PROFILE',
      businessLoads: [],
      writes: [],
    })
  })

  it('rejects a caller-supplied root outside the fixed QA directory', () => {
    const profile = nextProfileName('external-root')
    const outsideRoot = APP_QA_ROOT
    const result = runMainProbe(['--profile', profile, '--root', outsideRoot])
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(0)
    const envelope = JSON.parse(result.stdout.trim()) as {
      ok: boolean
      code?: string
      businessLoads: string[]
      writes: string[]
    }
    expect(envelope).toEqual({
      ok: false,
      code: 'INVALID_ARGUMENTS',
      businessLoads: [],
      writes: [],
    })
  })

  it('resolves profiles under worktree qa while keeping the app root separate, without writes', () => {
    const profile = nextProfileName('root-contract')
    const expectedProfileRoot = path.resolve(QA_ROOT, profile)
    expect(lstatIfPresent(expectedProfileRoot)).toBeNull()

    const target = fixtureScript.resolveProfileTarget(profile)
    expect(target.appRoot).toBe(APP_ROOT)
    expect(target.worktreeRoot).toBe(WORKTREE_ROOT)
    expect(target.qaRoot).toBe(path.resolve(QA_ROOT))
    expect(target.profileRoot).toBe(expectedProfileRoot)
    expect(path.dirname(target.profileRoot)).toBe(path.resolve(WORKTREE_ROOT, 'qa'))
    expect(target.profileRoot).not.toBe(path.join(APP_QA_ROOT, profile))
    expect(lstatIfPresent(expectedProfileRoot)).toBeNull()
  })

  it('rejects a reparse-point QA parent before creating a profile or loading services', async () => {
    const profile = nextProfileName('reparse-parent')
    const writes: string[] = []
    let serviceLoads = 0
    const fsApi = Object.create(fs) as typeof fs
    Object.defineProperty(fsApi, 'lstatSync', {
      configurable: true,
      value: (targetPath: fs.PathLike) => {
        if (path.resolve(String(targetPath)) === path.resolve(QA_ROOT)) {
          return { isSymbolicLink: () => true, isDirectory: () => false }
        }
        return fs.lstatSync(targetPath)
      },
    })
    Object.defineProperty(fsApi, 'mkdirSync', {
      configurable: true,
      value: () => { writes.push('mkdir') },
    })
    Object.defineProperty(fsApi, 'writeFileSync', {
      configurable: true,
      value: () => { writes.push('writeFile') },
    })

    await expect(fixtureScript.main(['--profile', profile], {
      fsApi,
      loadBusinessServices: () => { serviceLoads += 1; return {} },
    })).rejects.toMatchObject({ code: 'UNSAFE_PARENT_PATH' })
    expect(writes).toEqual([])
    expect(serviceLoads).toBe(0)
    expect(lstatIfPresent(directProfilePath(profile))).toBeNull()
  })

  it('refuses an existing profile and preserves its sentinel', () => {
    ensureSafeQaRoot()
    const profile = nextProfileName('existing')
    const profileRoot = directProfilePath(profile)
    assertProfileDoesNotExist(profileRoot)
    fs.mkdirSync(profileRoot)
    const sentinelPath = path.join(profileRoot, 'sentinel.txt')
    const sentinelText = `owned test sentinel ${profile}\n`
    fs.writeFileSync(sentinelPath, sentinelText, { encoding: 'utf8', flag: 'wx' })

    try {
      const result = runCli(['--profile', profile])
      expect(result.error).toBeUndefined()
      expect(result.status).toBe(1)
      expect(result.stdout.trim()).toBe('')
      expect(errorEnvelope(result.stderr)).toEqual({ ok: false, code: 'PROFILE_EXISTS' })

      const probe = runMainProbe(['--profile', profile])
      expect(probe.error).toBeUndefined()
      expect(probe.status).toBe(0)
      expect(JSON.parse(probe.stdout.trim())).toEqual({
        ok: false,
        code: 'PROFILE_EXISTS',
        businessLoads: [],
        writes: [],
      })
      expect(fs.readFileSync(sentinelPath, 'utf8')).toBe(sentinelText)
      expect(fs.readdirSync(profileRoot)).toEqual(['sentinel.txt'])
    } finally {
      cleanupSentinelProfile(profileRoot, sentinelPath, sentinelText)
    }
  })

  it('creates and publicly reads back four image resources, two TXT novels, and six recent activities', () => {
    ensureSafeQaRoot()
    const profile = nextProfileName('success')
    const profileRoot = directProfilePath(profile)
    assertProfileDoesNotExist(profileRoot)

    try {
      const result = runCli(['--profile', profile])
      expect(result.error).toBeUndefined()
      expect(result.status).toBe(0)
      expect(result.stderr.trim()).toBe('')
      const output = JSON.parse(result.stdout.trim()) as {
        ok: boolean
        profileRoot: string
        databasePath: string
        tempDataRoot: string
        imageCount: number
        novelCount: number
        activityCount: number
      }
      expect(output.ok).toBe(true)
      expect(output.profileRoot).toBe(profileRoot)
      expect(output.tempDataRoot).toBe(path.join(profileRoot, 'temp-data'))
      expect(output.databasePath).toBe(path.join(output.tempDataRoot, 'SaveData', 'database.db'))
      expect(path.dirname(output.databasePath)).toBe(path.join(output.tempDataRoot, 'SaveData'))
      expect(output.imageCount).toBe(4)
      expect(output.novelCount).toBe(2)
      expect(output.activityCount).toBe(6)

      const fixtureRoot = path.join(profileRoot, 'fixtures')
      expect(fs.readdirSync(fixtureRoot).filter((name) => name.endsWith('.png')).sort()).toEqual([...PNG_NAMES].sort())
      expect(fs.readdirSync(fixtureRoot).filter((name) => name.endsWith('.txt')).sort()).toEqual([...TXT_NAMES].sort())
      for (let index = 0; index < PNG_NAMES.length; index += 1) {
        const name = PNG_NAMES[index]
        const sourcePath = path.join(APP_ROOT, 'public', 'themes', 'd', 'category-art', PNG_SOURCE_NAMES[index])
        const targetPath = path.join(fixtureRoot, name)
        expect(fs.statSync(targetPath).size).toBe(fs.statSync(sourcePath).size)
      }
      for (const name of TXT_NAMES) {
        expect(fs.readFileSync(path.join(fixtureRoot, name), 'utf8')).toContain('QA 合成小说样本')
      }
    } finally {
      cleanupSyntheticProfile(profile, profileRoot)
    }
  })
})
