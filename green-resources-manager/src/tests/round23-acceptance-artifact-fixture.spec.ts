import { afterEach, describe, expect, it } from 'vitest'
import * as nodeFs from 'node:fs'
import { mkdtempSync, readFileSync, rmSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import vm from 'node:vm'
import ts from 'typescript'

type RecorderSummary = {
  success: boolean
  finalizeCalls: number
  invalidArtifacts: Array<{ reason: string }>
}

type RecorderPhase = {
  check: (id: string, detail: string, pass: boolean, evidence: Record<string, unknown>) => void
}

type Recorder = {
  runId: string
  results: {
    info: { runStartedMs: number }
    artifacts: Array<{ mtimeMs: number }>
  }
  phase: (name: string) => RecorderPhase
  setCleanup: (value: Record<string, unknown>) => void
  finalize: () => RecorderSummary
}

type ArtifactApi = {
  EXPECTED_PHASES: readonly string[]
  REQUIRED_CHECKS_BY_PHASE: Record<string, readonly string[]>
  REQUIRED_ARTIFACTS: readonly string[]
  createRecorder: (outputDir: string) => Recorder
  writeSelfTestArtifacts: (recorder: Recorder, outputDir: string, scenario: string) => void
  exerciseRecorderNegativeSelfTest: (scenario: string) => boolean
}

type ScenarioResult = {
  summary: RecorderSummary
  runStartedMs: number
  artifactMtimes: number[]
}

const roots: string[] = []
const CONTROLLED_NOW = 1_700_000_000_000

function controlledDate(now: number) {
  return class ControlledDate extends Date {
    static now() { return now }
    constructor(value?: string | number | Date) {
      super(value === undefined ? now : value instanceof Date ? value.getTime() : value)
    }
  }
}

function fixtureFs(clock: number) {
  const controlled = Object.create(nodeFs) as typeof nodeFs
  const originalWrite = nodeFs.writeFileSync.bind(nodeFs)
  controlled.writeFileSync = ((...args: Parameters<typeof nodeFs.writeFileSync>) => {
    const result = originalWrite(...args)
    const filePath = args[0]
    if (typeof filePath === 'string' && filePath.endsWith('.png')) {
      const old = new Date(clock - 10)
      nodeFs.utimesSync(filePath, old, old)
    }
    return result
  }) as typeof nodeFs.writeFileSync
  return controlled
}

type MemoryFileSystem = {
  appendFileSync: (filePath: string, content: string) => void
  entries: Map<string, { content: Buffer; mtimeMs: number }>
  existsSync: (filePath: string) => boolean
  mkdirSync: (filePath: string) => void
  mkdtempSync: (prefix: string) => string
  readFileSync: (filePath: string, encoding?: string) => string | Buffer
  renameSync: (from: string, to: string) => void
  rmSync: (filePath: string) => void
  statSync: (filePath: string) => { isFile: () => boolean; isDirectory: () => boolean; size: number; mtimeMs: number }
  utimesSync: (filePath: string, atime: Date | number, mtime: Date | number) => void
  writeFileSync: (filePath: string, content: string | Buffer) => void
}

function memoryFixtureFs(clock: number, appendMtime: number): MemoryFileSystem {
  const entries = new Map<string, { content: Buffer; mtimeMs: number }>()
  const directories = new Set<string>()
  const normalize = (filePath: string) => path.resolve(filePath)
  const ensureDirectory = (filePath: string) => directories.add(normalize(filePath))
  const fsApi: MemoryFileSystem = {
    appendFileSync: (filePath, content) => {
      const normalized = normalize(filePath)
      const current = entries.get(normalized)
      if (!current) throw new Error(`memory append target missing: ${normalized}`)
      current.content = Buffer.concat([current.content, Buffer.from(content, 'utf8')])
      current.mtimeMs = appendMtime
    },
    entries,
    existsSync: filePath => entries.has(normalize(filePath)) || directories.has(normalize(filePath)),
    mkdirSync: filePath => { ensureDirectory(filePath) },
    mkdtempSync: prefix => {
      const root = normalize(`${prefix}fixture`)
      ensureDirectory(root)
      return root
    },
    readFileSync: (filePath, encoding) => {
      const entry = entries.get(normalize(filePath))
      if (!entry) throw new Error(`memory read target missing: ${filePath}`)
      return encoding ? entry.content.toString(encoding as BufferEncoding) : Buffer.from(entry.content)
    },
    renameSync: (from, to) => {
      const source = normalize(from)
      const destination = normalize(to)
      const entry = entries.get(source)
      if (!entry) throw new Error(`memory rename source missing: ${source}`)
      entries.set(destination, entry)
      entries.delete(source)
    },
    rmSync: filePath => {
      const root = normalize(filePath)
      for (const candidate of [...entries.keys()]) if (candidate === root || candidate.startsWith(`${root}${path.sep}`)) entries.delete(candidate)
      for (const candidate of [...directories]) if (candidate === root || candidate.startsWith(`${root}${path.sep}`)) directories.delete(candidate)
    },
    statSync: filePath => {
      const normalized = normalize(filePath)
      const entry = entries.get(normalized)
      if (entry) return { isFile: () => true, isDirectory: () => false, size: entry.content.length, mtimeMs: entry.mtimeMs }
      if (directories.has(normalized)) return { isFile: () => false, isDirectory: () => true, size: 0, mtimeMs: clock }
      throw new Error(`memory stat target missing: ${normalized}`)
    },
    utimesSync: (filePath, _atime, mtime) => {
      const entry = entries.get(normalize(filePath))
      if (!entry) throw new Error(`memory utime target missing: ${filePath}`)
      entry.mtimeMs = mtime instanceof Date ? mtime.getTime() : mtime
    },
    writeFileSync: (filePath, content) => {
      entries.set(normalize(filePath), { content: Buffer.isBuffer(content) ? Buffer.from(content) : Buffer.from(content, 'utf8'), mtimeMs: clock })
    },
  }
  return fsApi
}

function extractDeclaration(source: string, name: string, nextName: string) {
  const start = source.indexOf(`const ${name} =`)
  const end = source.indexOf(`\nconst ${nextName} =`, start)
  if (start < 0 || end < 0) throw new Error(`declaration not found: ${name}`)
  return source.slice(start, end)
}

function loadArtifactApi(clock: number): ArtifactApi {
  const source = readFileSync(path.join(process.cwd(), 'scripts/round23-resource-accept.cjs'), 'utf8')
  const declarations = [
    extractDeclaration(source, 'EXPECTED_PHASES', 'REQUIRED_CHECKS_BY_PHASE'),
    extractDeclaration(source, 'REQUIRED_CHECKS_BY_PHASE', 'REQUIRED_ARTIFACTS'),
    extractDeclaration(source, 'REQUIRED_ARTIFACTS', 'ROUND23_FOLDER_TREE_CONTEXT_TAB_SOURCE'),
    extractDeclaration(source, 'REQUIRED_ARTIFACT_ASSOCIATIONS', 'TYPE_ROUTE_IDS'),
    extractDeclaration(source, 'RECORDER_NEGATIVE_SCENARIOS', 'FORMAL_SUCCESS_SCENARIOS'),
  ].join('\n')
  const recorderStart = source.indexOf('function createRecorder(')
  const recorderEnd = source.indexOf('\nfunction writeSelfTestArtifacts(', recorderStart)
  const fixtureStart = recorderEnd + 1
  const fixtureEnd = source.indexOf('\nfunction matchesRecorderNegative(', fixtureStart)
  const matchesStart = fixtureEnd + 1
  const matchesEnd = source.indexOf('\nfunction recordBlockedChecks(', matchesStart)
  const exerciseStart = source.indexOf('function exerciseRecorderNegativeSelfTest(')
  const exerciseEnd = source.indexOf('\nasync function runSyntheticFormalSelfTest(', exerciseStart)
  if (recorderStart < 0 || recorderEnd < 0 || fixtureEnd < 0 || matchesEnd < 0 || exerciseStart < 0 || exerciseEnd < 0) throw new Error('artifact functions not found')
  const createRecorder = source.slice(recorderStart, recorderEnd)
  const writeSelfTestArtifacts = source.slice(fixtureStart, fixtureEnd)
  const matchesRecorderNegative = source.slice(matchesStart, matchesEnd)
  const exerciseRecorderNegativeSelfTest = source.slice(exerciseStart, exerciseEnd)
  const helperCode = [
    'function nowIso() { return new Date().toISOString() }',
    'function safeString(value) { return String(value == null ? "" : value) }',
    'function sha256File(filePath) { try { return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex").toUpperCase() } catch (_) { return null } }',
    'const RECORDER_VERSION = "round23-resource-accept-v2"',
    'const ARTIFACT_ASSOCIATION_FIELDS = Object.freeze(["phase", "check", "viewport", "route", "behavior"])',
    'const ARTIFACT_MTIME_SKEW_MS = 0',
  ].join('\n')
  const context = vm.createContext({
    fs: fixtureFs(clock),
    path,
    crypto,
    Buffer,
    Date: controlledDate(clock),
    Math,
    JSON,
    Object,
    Set,
    Map,
    String,
    Number,
    Boolean,
    process: { pid: 23001 },
    console: { log() {}, error() {} },
  })
  const code = [declarations, helperCode, createRecorder, writeSelfTestArtifacts, matchesRecorderNegative, exerciseRecorderNegativeSelfTest, '({ EXPECTED_PHASES, REQUIRED_CHECKS_BY_PHASE, REQUIRED_ARTIFACTS, createRecorder, writeSelfTestArtifacts, exerciseRecorderNegativeSelfTest })'].join('\n')
  return vm.runInContext(code, context) as ArtifactApi
}

function runActualRecorderSelfTest(scenario: string): { invariant: boolean; logs: string[]; realFilesystemWrites: number } {
  const logs: string[] = []
  const memoryFs = memoryFixtureFs(CONTROLLED_NOW, CONTROLLED_NOW - 0.5)
  const apiSource = readFileSync(path.join(process.cwd(), 'scripts/round23-resource-accept.cjs'), 'utf8')
  const declarations = [
    extractDeclaration(apiSource, 'EXPECTED_PHASES', 'REQUIRED_CHECKS_BY_PHASE'),
    extractDeclaration(apiSource, 'REQUIRED_CHECKS_BY_PHASE', 'REQUIRED_ARTIFACTS'),
    extractDeclaration(apiSource, 'REQUIRED_ARTIFACTS', 'ROUND23_FOLDER_TREE_CONTEXT_TAB_SOURCE'),
    extractDeclaration(apiSource, 'REQUIRED_ARTIFACT_ASSOCIATIONS', 'TYPE_ROUTE_IDS'),
    extractDeclaration(apiSource, 'RECORDER_NEGATIVE_SCENARIOS', 'FORMAL_SUCCESS_SCENARIOS'),
  ].join('\n')
  const recorderStart = apiSource.indexOf('function createRecorder(')
  const recorderEnd = apiSource.indexOf('\nfunction writeSelfTestArtifacts(', recorderStart)
  const fixtureStart = recorderEnd + 1
  const fixtureEnd = apiSource.indexOf('\nfunction matchesRecorderNegative(', fixtureStart)
  const matchesStart = fixtureEnd + 1
  const matchesEnd = apiSource.indexOf('\nfunction recordBlockedChecks(', matchesStart)
  const exerciseStart = apiSource.indexOf('function exerciseRecorderNegativeSelfTest(')
  const exerciseEnd = apiSource.indexOf('\nasync function runSyntheticFormalSelfTest(', exerciseStart)
  const helperCode = [
    'function nowIso() { return new Date().toISOString() }',
    'function safeString(value) { return String(value == null ? "" : value) }',
    'function sha256File(filePath) { try { return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex").toUpperCase() } catch (_) { return null } }',
    'const RECORDER_VERSION = "round23-resource-accept-v2"',
    'const ARTIFACT_ASSOCIATION_FIELDS = Object.freeze(["phase", "check", "viewport", "route", "behavior"])',
    'const ARTIFACT_MTIME_SKEW_MS = 0',
  ].join('\n')
  const context = vm.createContext({
    fs: memoryFs,
    os: { tmpdir: () => '/memory-temp' },
    path,
    crypto,
    Buffer,
    Date: controlledDate(CONTROLLED_NOW),
    Math,
    JSON,
    Object,
    Set,
    Map,
    String,
    Number,
    Boolean,
    process: { pid: 23001 },
    console: {
      log: (...args: unknown[]) => logs.push(args.join(' ')),
      error: (...args: unknown[]) => logs.push(args.join(' ')),
    },
  })
  const code = [
    declarations,
    helperCode,
    apiSource.slice(recorderStart, recorderEnd),
    apiSource.slice(fixtureStart, fixtureEnd),
    apiSource.slice(matchesStart, matchesEnd),
    apiSource.slice(exerciseStart, exerciseEnd),
    `exerciseRecorderNegativeSelfTest(${JSON.stringify(scenario)})`,
  ].join('\n')
  const invariant = vm.runInContext(code, context) as boolean
  expect(memoryFs.entries.size).toBe(0)
  return { invariant, logs, realFilesystemWrites: 0 }
}

function runScenario(scenario: string): ScenarioResult {
  const root = mkdtempSync(path.join(tmpdir(), 'grm-round23-artifact-fixture-'))
  roots.push(root)
  const api = loadArtifactApi(CONTROLLED_NOW)
  const recorder = api.createRecorder(root)
  for (const phaseName of api.EXPECTED_PHASES) {
    const phase = recorder.phase(phaseName)
    for (const checkId of api.REQUIRED_CHECKS_BY_PHASE[phaseName]) {
      phase.check(checkId, `fixture check ${checkId}`, true, { mode: 'fixture', checkId })
    }
  }
  recorder.setCleanup({ ok: true, tempRootRemoved: true, ownProcessesExited: true, debugPortClosed: true })
  api.writeSelfTestArtifacts(recorder, root, scenario)
  if (scenario === 'hash-mismatch') appendFileSync(path.join(root, api.REQUIRED_ARTIFACTS[0]), 'post-record mutation')
  const summary = recorder.finalize()
  return { summary, runStartedMs: recorder.results.info.runStartedMs, artifactMtimes: recorder.results.artifacts.map(item => item.mtimeMs) }
}

describe('Round 23 acceptance artifact fixture timing and association', () => {
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  })

  it('creates current-run artifacts with a deterministic mtime relation', () => {
    const result = runScenario('normal')
    expect(result.summary.success).toBe(true)
    expect(result.summary.invalidArtifacts).toEqual([])
    expect(result.artifactMtimes.every(mtime => mtime >= result.runStartedMs)).toBe(true)
  })

  it('preserves the existing recorder negative contracts without changing their causes', () => {
    const expectedReasons: ReadonlyArray<readonly [string, string]> = [
      ['wrong-artifact-association', 'association-does-not-match-authoritative-map'],
      ['old-artifact', 'old-run-id'],
      ['old-current-artifact', 'stale-file-mtime'],
      ['stale-artifact', 'stale-file-mtime'],
      ['same-artifact-path', 'duplicate-artifact-path'],
      ['hash-mismatch', 'recorded-file-metadata-changed'],
    ]
    for (const [scenario, reason] of expectedReasons) {
      const result = runScenario(scenario)
      expect(result.summary.success, scenario).toBe(false)
      expect(result.summary.finalizeCalls, scenario).toBe(1)
      expect(result.summary.invalidArtifacts.map(item => item.reason), scenario).toContain(reason)
    }
  })

  it.each([
    ['stale-artifact', true, ['stale-file-mtime']],
    ['hash-mismatch', true, ['recorded-file-metadata-changed']],
  ] as const)('executes the actual recorder self-test entry for %s without real filesystem writes', (scenario, expectedInvariant, expectedReasons) => {
    const result = runActualRecorderSelfTest(scenario)
    expect(result.realFilesystemWrites, scenario).toBe(0)
    expect(result.invariant, scenario).toBe(expectedInvariant)
    expect(result.logs.join('\n'), scenario).toContain(`[accept:self-test] scenario=${scenario}`)
    expect(result.logs.join('\n'), scenario).toContain(`invariant=${expectedInvariant}`)
    for (const reason of expectedReasons) expect(result.logs.join('\n'), scenario).toContain(`"reason":"${reason}"`)
  })
})
