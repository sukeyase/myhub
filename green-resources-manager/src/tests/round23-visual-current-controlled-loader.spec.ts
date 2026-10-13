// @vitest-environment node

import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import { createRequire } from 'node:module'
import * as path from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

interface RecorderOptions {
  expectedPhases: string[]
  requiredChecksByPhase: Record<string, string[]>
  requiredArtifacts: string[]
}

interface ManifestIo {
  writeFile: MockFunction
  rename: MockFunction
}

type MockFunction = (...args: unknown[]) => unknown

interface ControlledInjection extends Record<InjectionName, MockFunction> {
  recorderOptions: RecorderOptions
  manifestIo: ManifestIo
}

interface ControlledRunner {
  runFormal(args: unknown, injected: unknown): Promise<unknown>
  resourceLibraryEntryExpression(kind?: string): string
}

interface ControlledLoaderApi {
  assertCurrentCanonicalIdentity(candidatePath: string): string
  assertUniqueCanonicalSeams(source: string): boolean
  loadCurrentCanonicalRunner(): ControlledRunner
  runCompileOnly(): { compile: string; visualCheckIds: number }
  runFormal(args: unknown, injected: unknown): Promise<unknown>
}

const require = createRequire(import.meta.url)
const helper = require('./helpers/round23-visual-current-controlled-loader.cjs') as ControlledLoaderApi
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const canonicalPath = path.resolve(projectRoot, 'scripts', 'round23-resource-accept.cjs')
const realTempRoot = fs.realpathSync(tmpdir())

const REQUIRED_FUNCTIONS = [
  'resolveSafetyBaselineDatabasePath',
  'readBaselineSafety',
  'resolveElectronExecutable',
  'probeElectronAbi',
  'freePort',
  'isPortOpen',
  'spawnOwned',
  'terminateOwnedProcess',
  'waitForCondition',
  'httpGetText',
  'connectMainTarget',
  'probeStartupRootFailClosed',
  'seedIsolatedFixture',
  'buildFixtureDefinition',
  'readProjectSecurityEvidence',
  'runResourceLibraryAcceptance',
  'onFormalFailure',
] as const

type InjectionName = typeof REQUIRED_FUNCTIONS[number]
type MockName = InjectionName | 'manifestWriteFile' | 'manifestRename'

const ZERO_CALLS: Record<MockName, number> = {
  resolveSafetyBaselineDatabasePath: 0,
  readBaselineSafety: 0,
  resolveElectronExecutable: 0,
  probeElectronAbi: 0,
  freePort: 0,
  isPortOpen: 0,
  spawnOwned: 0,
  terminateOwnedProcess: 0,
  waitForCondition: 0,
  httpGetText: 0,
  connectMainTarget: 0,
  probeStartupRootFailClosed: 0,
  seedIsolatedFixture: 0,
  buildFixtureDefinition: 0,
  readProjectSecurityEvidence: 0,
  runResourceLibraryAcceptance: 0,
  onFormalFailure: 0,
  manifestWriteFile: 0,
  manifestRename: 0,
}

const CANONICAL_SEAMS = [
  'const recorder = createRecorder(outputDir, { runId })',
  [
    '    for (const phaseName of EXPECTED_PHASES.slice(1, -1)) {',
    '      if (!recorder.results.phases.some(item => item.name === phaseName)) recordBlockedChecks(recorder, phaseName, `execution stopped before ${phaseName}`)',
    '    }',
    "    recordMissingChecksForExecutedPhases(recorder, 'execution stopped before this required check')",
  ].join('\n'),
  'const rootDbPath = resolveSafetyBaselineDatabasePath()',
]

const SYNTHETIC_SAFETY_SUMMARY = {
  database: { sha256: 'A'.repeat(64), size: 1, mtimeUtc: 'synthetic' },
  backup: { sha256: 'B'.repeat(64), size: 1, mtimeUtc: 'synthetic' },
  petExists: false,
}

function createCallCounts(): Record<MockName, number> {
  return { ...ZERO_CALLS }
}

function createInjections(databasePath: () => string): {
  injections: ControlledInjection
  calls: Record<MockName, number>
} {
  const calls = createCallCounts()
  const mock = (name: MockName, result: () => unknown = () => undefined): MockFunction => () => {
    calls[name] += 1
    return result()
  }

  const injections: ControlledInjection = {
    resolveSafetyBaselineDatabasePath: mock('resolveSafetyBaselineDatabasePath', databasePath),
    readBaselineSafety: mock('readBaselineSafety', () => SYNTHETIC_SAFETY_SUMMARY),
    resolveElectronExecutable: mock('resolveElectronExecutable'),
    probeElectronAbi: mock('probeElectronAbi'),
    freePort: mock('freePort'),
    isPortOpen: mock('isPortOpen'),
    spawnOwned: mock('spawnOwned'),
    terminateOwnedProcess: mock('terminateOwnedProcess'),
    waitForCondition: mock('waitForCondition'),
    httpGetText: mock('httpGetText'),
    connectMainTarget: mock('connectMainTarget'),
    probeStartupRootFailClosed: mock('probeStartupRootFailClosed'),
    seedIsolatedFixture: mock('seedIsolatedFixture'),
    buildFixtureDefinition: mock('buildFixtureDefinition'),
    readProjectSecurityEvidence: mock('readProjectSecurityEvidence'),
    runResourceLibraryAcceptance: mock('runResourceLibraryAcceptance'),
    onFormalFailure: mock('onFormalFailure'),
    recorderOptions: {
      expectedPhases: ['preflight', 'launch', 'complete'],
      requiredChecksByPhase: { preflight: ['controlled'] },
      requiredArtifacts: [],
    },
    manifestIo: {
      writeFile: mock('manifestWriteFile'),
      rename: mock('manifestRename'),
    },
  }

  return { injections, calls }
}

function withoutInjection(injections: ControlledInjection, name: InjectionName): Record<string, unknown> {
  const incomplete: Record<string, unknown> = { ...injections }
  delete incomplete[name]
  return incomplete
}

function assertOwnedTempRoot(root: string): void {
  const normalized = path.resolve(root)
  const stat = fs.lstatSync(normalized)
  expect(stat.isDirectory()).toBe(true)
  expect(stat.isSymbolicLink()).toBe(false)
  expect(path.dirname(normalized)).toBe(realTempRoot)
  expect(path.basename(normalized).startsWith('round23-visual-current-')).toBe(true)
  expect(fs.realpathSync(normalized)).toBe(normalized)
}

function removeOwnedTempRoot(root: string): void {
  assertOwnedTempRoot(root)
  fs.rmSync(root, { recursive: true, force: false })
}

async function withOwnedTempRoot(action: (root: string) => Promise<void> | void): Promise<void> {
  const root = fs.mkdtempSync(path.join(realTempRoot, 'round23-visual-current-'))
  assertOwnedTempRoot(root)
  try {
    await action(root)
  } finally {
    removeOwnedTempRoot(root)
  }
}

function snapshotGrmEnvironment(): Record<string, string | undefined> {
  const snapshot: Record<string, string | undefined> = {}
  for (const key of Object.keys(process.env).filter(key => key.startsWith('GRM_')).sort()) {
    snapshot[key] = process.env[key]
  }
  return snapshot
}

function expectNoOutput(root: string): void {
  expect(fs.readdirSync(root)).toEqual([])
}

async function expectRejectedWithoutEffects(
  outputRoot: string,
  calls: Record<MockName, number>,
  injected: unknown,
  acceptBase: string,
): Promise<void> {
  const environmentBefore = snapshotGrmEnvironment()
  await expect(helper.runFormal({ acceptBase, keep: false }, injected)).rejects.toThrow()
  expect(calls).toEqual(ZERO_CALLS)
  expectNoOutput(outputRoot)
  expect(snapshotGrmEnvironment()).toEqual(environmentBefore)
}

it('rejects a missing spawnOwned before any mock call or output', async () => {
  await withOwnedTempRoot(async root => {
    const { injections, calls } = createInjections(() => path.join(root, 'baseline.sqlite'))
    const environmentBefore = snapshotGrmEnvironment()
    await expect(helper.runFormal(
      { acceptBase: root, keep: false },
      withoutInjection(injections, 'spawnOwned'),
    )).rejects.toThrow()
    expect(calls).toEqual(ZERO_CALLS)
    expectNoOutput(root)
    expect(snapshotGrmEnvironment()).toEqual(environmentBefore)
  })
})

it.each(REQUIRED_FUNCTIONS.filter(name => name !== 'spawnOwned'))(
  'rejects missing %s before any mock call or output',
  async name => {
    await withOwnedTempRoot(async root => {
      const { injections, calls } = createInjections(() => path.join(root, 'baseline.sqlite'))
      await expectRejectedWithoutEffects(root, calls, withoutInjection(injections, name), root)
    })
  },
)

it('rejects a wrong canonical identity and a loader path override', () => {
  expect(helper.assertCurrentCanonicalIdentity(canonicalPath)).toBe(canonicalPath)
  expect(() => helper.assertCurrentCanonicalIdentity(path.join(projectRoot, 'scripts', 'other-runner.cjs'))).toThrow()

  const loaderWithArguments = helper.loadCurrentCanonicalRunner as (...args: unknown[]) => unknown
  expect(() => loaderWithArguments(canonicalPath)).toThrow()
})

it('rejects missing or duplicate canonical seams using only the pure seam validator', () => {
  const canonicalSource = fs.readFileSync(canonicalPath, 'utf8').replace(/\r\n/g, '\n')
  expect(helper.assertUniqueCanonicalSeams(canonicalSource)).toBe(true)

  for (const seam of CANONICAL_SEAMS) {
    expect(canonicalSource.includes(seam)).toBe(true)
    expect(() => helper.assertUniqueCanonicalSeams(canonicalSource.replace(seam, ''))).toThrow()
    expect(() => helper.assertUniqueCanonicalSeams(`${canonicalSource}\n${seam}`)).toThrow()
  }
})

it('rejects inherited injections without invoking their functions', async () => {
  await withOwnedTempRoot(async root => {
    const { injections, calls } = createInjections(() => path.join(root, 'baseline.sqlite'))
    const inherited = Object.create(injections) as object
    await expectRejectedWithoutEffects(root, calls, inherited, root)
  })
})

it('rejects an accessor injection without invoking its getter', async () => {
  await withOwnedTempRoot(async root => {
    const { injections, calls } = createInjections(() => path.join(root, 'baseline.sqlite'))
    let getterCalls = 0
    const accessorInjection: Record<string, unknown> = { ...injections }
    Object.defineProperty(accessorInjection, 'spawnOwned', {
      configurable: true,
      enumerable: true,
      get: () => {
        getterCalls += 1
        return injections.spawnOwned
      },
    })

    await expectRejectedWithoutEffects(root, calls, accessorInjection, root)
    expect(getterCalls).toBe(0)
  })
})

it('rejects malformed own recorderOptions and manifestIo shapes before any mock call', async () => {
  await withOwnedTempRoot(async root => {
    const recorderMocks = createInjections(() => path.join(root, 'baseline.sqlite'))
    const malformedRecorder: Record<string, unknown> = {
      ...recorderMocks.injections,
      recorderOptions: {
        requiredChecksByPhase: { preflight: ['controlled'] },
        requiredArtifacts: [],
      },
    }
    await expectRejectedWithoutEffects(root, recorderMocks.calls, malformedRecorder, root)

    const manifestMocks = createInjections(() => path.join(root, 'baseline.sqlite'))
    const malformedManifest: Record<string, unknown> = {
      ...manifestMocks.injections,
      manifestIo: { rename: manifestMocks.injections.manifestIo.rename },
    }
    await expectRejectedWithoutEffects(root, manifestMocks.calls, malformedManifest, root)
  })
})

it.each([
  { name: 'the operating-system temp root', candidate: tmpdir() },
  { name: 'the project root', candidate: projectRoot },
  { name: 'an external parent root', candidate: path.resolve(projectRoot, '..') },
])('rejects $name as an acceptBase before any mock call or output', async ({ candidate }) => {
  await withOwnedTempRoot(async ownedRoot => {
    const { injections, calls } = createInjections(() => path.join(ownedRoot, 'baseline.sqlite'))
    await expectRejectedWithoutEffects(ownedRoot, calls, injections, candidate)
  })
})

it('rejects a task-owned Windows junction root before any mock call or output', async () => {
  const target = fs.mkdtempSync(path.join(realTempRoot, 'round23-visual-current-junction-target-'))
  const junction = path.join(realTempRoot, `round23-visual-current-junction-${randomUUID()}`)
  let junctionCreated = false

  try {
    assertOwnedTempRoot(target)
    fs.symlinkSync(target, junction, 'junction')
    junctionCreated = true
    expect(fs.lstatSync(junction).isSymbolicLink()).toBe(true)
    expect(fs.realpathSync(junction)).toBe(target)

    const { injections, calls } = createInjections(() => path.join(target, 'baseline.sqlite'))
    await expectRejectedWithoutEffects(target, calls, injections, junction)
  } finally {
    if (junctionCreated) {
      const linkStat = fs.lstatSync(junction)
      if (!linkStat.isSymbolicLink() || fs.realpathSync(junction) !== target) {
        throw new Error('refusing to remove a junction that no longer resolves to the task-owned target')
      }
      fs.unlinkSync(junction)
    }
    removeOwnedTempRoot(target)
  }
})

it('rejects a controlled safety resolver escape after calling only that resolver', async () => {
  await withOwnedTempRoot(async root => {
    const { injections, calls } = createInjections(() => path.join(root, '..', 'outside-baseline.sqlite'))
    const environmentBefore = snapshotGrmEnvironment()
    await expect(helper.runFormal({ acceptBase: root, keep: false }, injections)).rejects.toThrow()
    expect(calls).toEqual({ ...ZERO_CALLS, resolveSafetyBaselineDatabasePath: 1 })
    expectNoOutput(root)
    expect(snapshotGrmEnvironment()).toEqual(environmentBefore)
  })
})

it('loads only the current pure entry expression and compile-only contract', () => {
  const runner = helper.loadCurrentCanonicalRunner()
  const expression = runner.resourceLibraryEntryExpression('target')
  expect(expression).toContain('return matches.length === 1 ? matches[0] : null')
  expect(() => new Function(`return ${expression}`)).not.toThrow()
  expect(helper.runCompileOnly()).toEqual({ compile: 'PASS', visualCheckIds: 15 })
})
