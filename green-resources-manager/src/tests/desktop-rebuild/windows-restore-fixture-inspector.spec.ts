// @vitest-environment node
import { createRequire } from 'node:module'
import * as path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTempDir, type TempDir } from '../helpers/temp-dir'

type ReadOnlyOptions = {
  readonly: true
  fileMustExist: true
}

type FixtureLayout = {
  profile: string
  appRoot: string
  worktreeRoot: string
  qaRoot: string
  profileRoot: string
  tempDataRoot: string
  markerPath: string
  databasePath: string
}

type DatabaseHandle = {
  pragma: (source: string, options?: { simple?: boolean }) => unknown
  prepare: (source: string) => {
    all?: () => unknown[]
    get?: () => unknown
  }
  close: () => void
}

type InspectorDependencies = {
  fsApi?: typeof import('node:fs')
  resolveProfileTarget?: (profile: string) => FixtureLayout
  databaseFactory?: (databasePath: string, options: ReadOnlyOptions) => DatabaseHandle
}

type InspectionResult = {
  ok: boolean
  code?: string
  profile: string
  databasePath: string
  inspectionPath: string
  userVersion: number
  quickCheckOk: boolean
  tableCount: number
}

const require = createRequire(import.meta.url)
const fs = require('node:fs') as typeof import('node:fs')
const { inspectProfile } = require(
  '../../../scripts/qa/inspect-windows-restore-fixture.cjs',
) as {
  inspectProfile: (
    input: { profile: string; label: string },
    dependencies?: InspectorDependencies,
  ) => InspectionResult
}

const profileName = 'windows-restore-native-test-fixture'
const markerName = 'windows-preview-fixture.json'
const ownedTempDirs: TempDir[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const tempDir of ownedTempDirs.splice(0)) {
    tempDir.cleanup()
  }
})

function createOwnedFixture(markerProfile = profileName): {
  tempDir: TempDir
  layout: FixtureLayout
} {
  const tempDir = createTempDir()
  ownedTempDirs.push(tempDir)

  const worktreeRoot = tempDir.path
  const appRoot = tempDir.mkdir('green-resources-manager')
  const qaRoot = tempDir.mkdir('qa')
  const profileRoot = tempDir.mkdir(path.join('qa', profileName))
  const tempDataRoot = tempDir.mkdir(path.join('qa', profileName, 'temp-data'))
  const saveDataRoot = tempDir.mkdir(path.join('qa', profileName, 'temp-data', 'SaveData'))
  const markerPath = path.join(profileRoot, markerName)
  const databasePath = path.join(saveDataRoot, 'database.db')

  fs.writeFileSync(markerPath, `${JSON.stringify({
    kind: 'synthetic',
    schemaVersion: 1,
    profile: markerProfile,
  })}\n`, { encoding: 'utf8', flag: 'wx' })
  fs.writeFileSync(databasePath, 'owned test placeholder, never opened by SQLite', { flag: 'wx' })

  return {
    tempDir,
    layout: {
      profile: profileName,
      appRoot,
      worktreeRoot,
      qaRoot,
      profileRoot,
      tempDataRoot,
      markerPath,
      databasePath,
    },
  }
}

function makeDependencies(
  layout: FixtureLayout,
  databaseFactory: InspectorDependencies['databaseFactory'],
): InspectorDependencies {
  return {
    resolveProfileTarget: (profile: string) => {
      if (profile !== layout.profile) throw new Error('unexpected profile')
      return layout
    },
    databaseFactory,
  }
}

function expectCode(action: () => unknown, code: string): void {
  let caught: unknown
  try {
    action()
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(Error)
  expect((caught as { code?: unknown }).code).toBe(code)
  expect((caught as Error).message).toBe(code)
}

function makeDatabaseProbe(options: {
  userVersion?: number
  quickCheck?: unknown
  failPragma?: string
} = {}): {
  database: DatabaseHandle
  pragmaCalls: Array<{ source: string; options?: { simple?: boolean } }>
  countQueries: string[]
  close: ReturnType<typeof vi.fn>
} {
  const pragmaCalls: Array<{ source: string; options?: { simple?: boolean } }> = []
  const countQueries: string[] = []
  const close = vi.fn()

  const database: DatabaseHandle = {
    pragma(source, pragmaOptions) {
      pragmaCalls.push({ source, options: pragmaOptions })
      if (source === options.failPragma) throw new Error('private SQLite error')
      if (source === 'user_version') return options.userVersion ?? 17
      if (source === 'quick_check') return options.quickCheck ?? [{ quick_check: 'ok' }]
      throw new Error('unexpected pragma')
    },
    prepare(source) {
      if (source.includes('sqlite_master')) {
        return {
          all: () => [
            { name: 'resources' },
            { name: 'odd"table' },
            { name: 'sqlite_sequence' },
          ],
        }
      }

      countQueries.push(source)
      return { get: () => ({ rowCount: source.includes('"odd""table"') ? 1 : 4 }) }
    },
    close,
  }

  return { database, pragmaCalls, countQueries, close }
}

describe('Windows restore synthetic fixture inspector', () => {
  it('rejects invalid profiles and the displayed W profile before resolving or opening a database', () => {
    const resolver = vi.fn()
    const databaseFactory = vi.fn()

    expectCode(() => inspectProfile(
      { profile: '../windows-restore-native-escape', label: 'before' },
      { resolveProfileTarget: resolver, databaseFactory },
    ), 'INVALID_PROFILE')
    expectCode(() => inspectProfile(
      { profile: 'windows-six-resources-20261017', label: 'before' },
      { resolveProfileTarget: resolver, databaseFactory },
    ), 'UNSUPPORTED_PROFILE')
    expectCode(() => inspectProfile(
      { profile: profileName, label: '../outside' },
      { resolveProfileTarget: resolver, databaseFactory },
    ), 'INVALID_LABEL')

    expect(resolver).not.toHaveBeenCalled()
    expect(databaseFactory).not.toHaveBeenCalled()
  })

  it('rejects a mismatched synthetic marker before creating a database handle', () => {
    const { layout } = createOwnedFixture('windows-restore-native-other-profile')
    const databaseFactory = vi.fn()

    expectCode(() => inspectProfile(
      { profile: profileName, label: 'before' },
      makeDependencies(layout, databaseFactory),
    ), 'INVALID_SYNTHETIC_MARKER')

    expect(databaseFactory).not.toHaveBeenCalled()
  })

  it('opens only the owned database read-only, closes it, quotes table names, and writes counts', () => {
    const { layout } = createOwnedFixture()
    const probe = makeDatabaseProbe()
    const databaseFactory = vi.fn(() => probe.database)
    const result = inspectProfile(
      { profile: profileName, label: 'before' },
      makeDependencies(layout, databaseFactory),
    )

    expect(databaseFactory).toHaveBeenCalledTimes(1)
    expect(databaseFactory).toHaveBeenCalledWith(layout.databasePath, {
      readonly: true,
      fileMustExist: true,
    })
    expect(probe.pragmaCalls).toEqual([
      { source: 'user_version', options: { simple: true } },
      { source: 'quick_check', options: undefined },
    ])
    expect(probe.countQueries).toEqual([
      'SELECT COUNT(*) AS rowCount FROM "resources"',
      'SELECT COUNT(*) AS rowCount FROM "odd""table"',
    ])
    expect(probe.close).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({
      ok: true,
      profile: profileName,
      databasePath: layout.databasePath,
      userVersion: 17,
      quickCheckOk: true,
      tableCount: 2,
    })

    const artifact = JSON.parse(fs.readFileSync(result.inspectionPath, 'utf8')) as {
      profile: string
      databasePath: string
      readOnly: ReadOnlyOptions
      checks: {
        userVersion: number
        quickCheck: string[]
        tableRowCounts: Array<{ name: string; rowCount: number }>
      }
    }
    expect(artifact).toMatchObject({
      profile: profileName,
      databasePath: layout.databasePath,
      readOnly: { readonly: true, fileMustExist: true },
      checks: {
        userVersion: 17,
        quickCheck: ['ok'],
        tableRowCounts: [
          { name: 'resources', rowCount: 4 },
          { name: 'odd"table', rowCount: 1 },
        ],
      },
    })
    expect(JSON.stringify(artifact)).not.toContain('private SQLite error')
  })

  it('refuses to replace an existing inspection artifact before opening SQLite', () => {
    const { layout } = createOwnedFixture()
    const artifactPath = path.join(layout.profileRoot, 'inspection-before.json')
    const previousContents = '{"preserve":"existing evidence"}\n'
    fs.writeFileSync(artifactPath, previousContents, { encoding: 'utf8', flag: 'wx' })
    const databaseFactory = vi.fn()

    expectCode(() => inspectProfile(
      { profile: profileName, label: 'before' },
      makeDependencies(layout, databaseFactory),
    ), 'INSPECTION_ARTIFACT_EXISTS')

    expect(databaseFactory).not.toHaveBeenCalled()
    expect(fs.readFileSync(artifactPath, 'utf8')).toBe(previousContents)
  })

  it('closes the read-only handle in a finally path when a pragma fails', () => {
    const { layout } = createOwnedFixture()
    const probe = makeDatabaseProbe({ failPragma: 'user_version' })
    const databaseFactory = vi.fn(() => probe.database)

    expectCode(() => inspectProfile(
      { profile: profileName, label: 'before' },
      makeDependencies(layout, databaseFactory),
    ), 'DATABASE_INSPECTION_FAILED')

    expect(probe.close).toHaveBeenCalledTimes(1)
    expect(fs.existsSync(path.join(layout.profileRoot, 'inspection-before.json'))).toBe(false)
  })

  it('preserves a failed quick_check in a new artifact and returns a non-success result', () => {
    const { layout } = createOwnedFixture()
    const probe = makeDatabaseProbe({ quickCheck: [{ quick_check: 'database disk image is malformed' }] })
    const result = inspectProfile(
      { profile: profileName, label: 'after' },
      makeDependencies(layout, () => probe.database),
    )

    expect(result).toMatchObject({
      ok: false,
      code: 'DATABASE_QUICK_CHECK_FAILED',
      inspectionPath: path.join(layout.profileRoot, 'inspection-after.json'),
    })
    expect(probe.close).toHaveBeenCalledTimes(1)
    expect(JSON.parse(fs.readFileSync(result.inspectionPath, 'utf8'))).toMatchObject({
      checks: {
        quickCheck: ['database disk image is malformed'],
        quickCheckOk: false,
      },
    })
  })
})
