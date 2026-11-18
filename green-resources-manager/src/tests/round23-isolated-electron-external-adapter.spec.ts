import { afterEach, describe, expect, it } from 'vitest'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {
  createRound23SmokeExternalAdapter,
  LOG_NAME,
  readRound23ExternalActionLog,
  ROOT_MARKER_NAME,
  ROOT_MARKER_VERSION,
  ROOT_TOKEN_ENV,
  RUN_ID_ENV,
} = require('../../electron/utils/round23-smoke-external-adapter')

const ownedRoots: string[] = []

afterEach(() => {
  for (const root of ownedRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

function createOwnedRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-round23-external-adapter-'))
  ownedRoots.push(root)
  const token = 'round23-test-token'
  fs.writeFileSync(path.join(root, ROOT_MARKER_NAME), JSON.stringify({
    version: ROOT_MARKER_VERSION,
    owner: 'round23-electron-acceptance',
    root: fs.realpathSync(root),
    token,
  }), 'utf8')
  return { root, token }
}

function createOwnedAdapter(overrides: Record<string, string> = {}, options: { fsApi?: Record<string, unknown> } = {}) {
  const { root, token } = createOwnedRoot()
  const env = { ...process.env, GRM_SMOKE_TEST: '1', GRM_ROUND23_EXTERNAL_IO: 'record', GRM_TEMP_DATA_ROOT: root, [ROOT_TOKEN_ENV]: token, [RUN_ID_ENV]: 'external-adapter-test-run', ...overrides }
  return {
    root,
    token,
    env,
    adapter: createRound23SmokeExternalAdapter({
      env,
      ...(options.fsApi ? { fsApi: options.fsApi } : {}),
    }),
  }
}

describe('Round 23 isolated Electron external-action adapter', () => {
  it('is disabled by default even when a temporary root exists', () => {
    const { adapter } = createOwnedAdapter({ GRM_ROUND23_EXTERNAL_IO: '' })

    expect(adapter.requested).toBe(false)
    expect(adapter.enabled).toBe(false)
    expect(adapter.records()).toEqual([])
  })

  it('rejects a requested adapter with an invalid or missing root', () => {
    const { adapter } = createOwnedAdapter({ GRM_TEMP_DATA_ROOT: 'relative-temp-root' })

    expect(adapter.requested).toBe(true)
    expect(adapter.enabled).toBe(false)
    expect(adapter.reason).toBe('absolute-temp-root-required')
    expect(adapter.spawn).toBeUndefined()
  })

  it('does not adopt a disk root, cwd, or the OS temp root even when a fake stat says it is a directory', () => {
    for (const root of [path.parse(process.cwd()).root, process.cwd(), os.tmpdir()]) {
      const adapter = createRound23SmokeExternalAdapter({
        env: { ...process.env, GRM_SMOKE_TEST: '1', GRM_ROUND23_EXTERNAL_IO: 'record', GRM_TEMP_DATA_ROOT: root, [ROOT_TOKEN_ENV]: 'round23-test-token', [RUN_ID_ENV]: 'external-adapter-test-run' },
        fsApi: {
          existsSync: () => true,
          lstatSync: () => ({ isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false }),
          realpathSync: (value: string) => value,
          readFileSync: () => JSON.stringify({ version: ROOT_MARKER_VERSION, owner: 'round23-electron-acceptance', root, token: 'round23-test-token' }),
        },
      })
      expect(adapter.enabled).toBe(false)
      expect(adapter.records()).toEqual([])
    }
  })

  it('requires the runner-owned marker and matching token before enabling or writing a log', () => {
    const { root } = createOwnedAdapter()
    fs.rmSync(path.join(root, ROOT_MARKER_NAME), { force: true })
    fs.rmSync(path.join(root, LOG_NAME), { force: true })
    const missingMarker = createRound23SmokeExternalAdapter({
      env: { ...process.env, GRM_SMOKE_TEST: '1', GRM_ROUND23_EXTERNAL_IO: 'record', GRM_TEMP_DATA_ROOT: root, [ROOT_TOKEN_ENV]: 'round23-test-token', [RUN_ID_ENV]: 'external-adapter-test-run' },
    })
    expect(missingMarker.enabled).toBe(false)
    expect(readRound23ExternalActionLog(root).records).toEqual([])

    fs.writeFileSync(path.join(root, ROOT_MARKER_NAME), JSON.stringify({
      version: ROOT_MARKER_VERSION,
      owner: 'round23-electron-acceptance',
      root: fs.realpathSync(root),
      token: 'different-token',
    }), 'utf8')
    const mismatchedToken = createRound23SmokeExternalAdapter({
      env: { ...process.env, GRM_SMOKE_TEST: '1', GRM_ROUND23_EXTERNAL_IO: 'record', GRM_TEMP_DATA_ROOT: root, [ROOT_TOKEN_ENV]: 'round23-test-token', [RUN_ID_ENV]: 'external-adapter-test-run' },
    })
    expect(mismatchedToken.enabled).toBe(false)
    expect(readRound23ExternalActionLog(root).records).toEqual([])
  })

  it('rejects a reparse-point root before marker parsing', () => {
    const { root } = createOwnedAdapter()
    const fakeFs = {
      ...fs,
      lstatSync: (value: string) => value === root
        ? { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => true }
        : fs.lstatSync(value),
    }
    const adapter = createRound23SmokeExternalAdapter({
      env: { ...process.env, GRM_SMOKE_TEST: '1', GRM_ROUND23_EXTERNAL_IO: 'record', GRM_TEMP_DATA_ROOT: root, [ROOT_TOKEN_ENV]: 'round23-test-token', [RUN_ID_ENV]: 'external-adapter-test-run' },
      fsApi: fakeFs,
    })
    expect(adapter.enabled).toBe(false)
    expect(adapter.records()).toEqual([])
  })

  it('records one allowed spawn and shell call without performing OS I/O', () => {
    const { root, adapter } = createOwnedAdapter()
    const ownedFile = path.join(root, 'fixture.bin')
    fs.writeFileSync(ownedFile, 'owned fixture')

    const child = adapter.spawn(ownedFile, ['--smoke'], { cwd: root })
    adapter.openExternal('https://example.test/round23')
    adapter.openPath(ownedFile)

    expect(child.round23Observation).toMatchObject({
      called: true,
      operation: 'spawn',
      inputKind: 'owned-executable',
      externalBoundary: 'none',
      sideEffect: false,
    })
    const log = readRound23ExternalActionLog(root)
    const calls = log.records.filter((record: { called?: boolean }) => record.called === true)
    expect(log.invalidLines).toEqual([])
    expect(calls).toHaveLength(3)
    expect(calls.every((record: { runId?: string }) => record.runId === 'external-adapter-test-run')).toBe(true)
    expect(calls.map((record: { operation: string }) => record.operation)).toEqual(['spawn', 'openExternal', 'openPath'])
    expect(calls.every((record: { externalBoundary: string; sideEffect: boolean }) => record.externalBoundary === 'none' && record.sideEffect === false)).toBe(true)
  })

  it('shares one owned adapter between two real consumer-style factory calls', () => {
    const { root, env, adapter: first } = createOwnedAdapter()
    const second = createRound23SmokeExternalAdapter({ env })
    expect(second.enabled).toBe(true)
    expect(second).toBe(first)

    const ownedFile = path.join(root, 'consumer-fixture.bin')
    fs.writeFileSync(ownedFile, 'owned fixture')
    const child = second.spawn(ownedFile, ['--consumer-a'], { cwd: root })
    second.openPath(ownedFile)
    expect(child.round23Observation.operation).toBe('spawn')
    const log = readRound23ExternalActionLog(root)
    expect(log.invalidLines).toEqual([])
    expect(log.invalidRecords).toEqual([])
    expect(log.records.filter((record: { operation: string }) => record.operation === 'adapter-ready')).toHaveLength(1)
    expect(log.records.filter((record: { called?: boolean }) => record.called === true).map((record: { operation: string }) => record.operation)).toEqual(['spawn', 'openPath'])
  })

  it('rejects an unknown pre-existing log and a replaced shared log', () => {
    const unknown = createOwnedRoot()
    fs.writeFileSync(path.join(unknown.root, LOG_NAME), JSON.stringify({ version: 1, operation: 'adapter-ready', called: false }) + '\n', 'utf8')
    const rejected = createRound23SmokeExternalAdapter({ env: { ...process.env, GRM_SMOKE_TEST: '1', GRM_ROUND23_EXTERNAL_IO: 'record', GRM_TEMP_DATA_ROOT: unknown.root, [ROOT_TOKEN_ENV]: unknown.token, [RUN_ID_ENV]: 'external-adapter-test-run' } })
    expect(rejected.enabled).toBe(false)
    expect(rejected.reason).toBe('external-action-log-must-not-preexist')

    const shared = createOwnedAdapter()
    fs.writeFileSync(path.join(shared.root, LOG_NAME), JSON.stringify({ version: 1, operation: 'adapter-ready', called: false, root: shared.root, rootOwnershipToken: shared.token, runId: shared.env[RUN_ID_ENV], adapterInstanceId: 'old-instance', inputKind: 'none', result: { success: true }, externalBoundary: 'none', sideEffect: false }) + '\n', 'utf8')
    const replaced = createRound23SmokeExternalAdapter({ env: shared.env })
    expect(replaced.enabled).toBe(false)
    expect(replaced.reason).toBe('shared-adapter-ownership-proof-failed')
  })

  it('rejects an out-of-root spawn before recording or launching anything', () => {
    const { root, adapter } = createOwnedAdapter()
    const outside = path.join(os.tmpdir(), `grm-round23-outside-${Date.now()}.exe`)

    expect(() => adapter.spawn(outside, [], { cwd: root })).toThrow(/inside the owned temp root/)
    const calls = readRound23ExternalActionLog(root).records.filter((record: { called?: boolean }) => record.called === true)
    expect(calls).toEqual([])
  })
})
