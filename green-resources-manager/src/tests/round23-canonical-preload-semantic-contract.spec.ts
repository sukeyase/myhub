import { expect, it } from 'vitest'
import * as fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const localRequire = createRequire(import.meta.url)
const preloadContract = localRequire('../../scripts/preload-semantic-contract.cjs') as {
  analyzePreloadSemantics: (
    source: string,
    manifest: Record<string, unknown>,
  ) => {
    ok: boolean
    errors: string[]
    expectedKeys: string[]
    noEagerInvoke: boolean
  }
  assessRuntimeKeys: (
    expectedKeys: string[],
    runtimeKeys: unknown,
    allowedDiagnosticKeys?: unknown,
  ) => {
    ok: boolean
    missingKeys: string[]
    extraKeys: string[]
    duplicateKeys: string[]
    unexpectedExtraKeys: string[]
  }
}

type SourceFileWithParseDiagnostics = ts.SourceFile & {
  readonly parseDiagnostics?: readonly ts.Diagnostic[]
}

function parseRunnerSource(source: string): ts.SourceFile {
  const file = ts.createSourceFile(
    RUNNER_PATH,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  )
  const parseDiagnostics = (file as SourceFileWithParseDiagnostics).parseDiagnostics
  if (!Array.isArray(parseDiagnostics)) {
    throw new Error('acceptance runner parser diagnostics are unavailable')
  }
  if (parseDiagnostics.length > 0) throw new Error('acceptance runner has JavaScript parse diagnostics')
  return file
}

function extractNamedFunction(file: ts.SourceFile, name: string): string {
  const matches = file.statements.filter(statement =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === name
  )
  const match = matches[0]
  if (matches.length !== 1 || !match) throw new Error('expected one named function: ' + name)
  return match.getText(file)
}

function extractNamedStringConstant(file: ts.SourceFile, name: string): string {
  const matches: ts.VariableDeclaration[] = []
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement) ||
        (statement.declarationList.flags & ts.NodeFlags.Const) === 0) continue
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === name) matches.push(declaration)
    }
  }
  const match = matches[0]
  if (matches.length !== 1 || !match || !match.initializer || !ts.isStringLiteral(match.initializer)) {
    throw new Error('expected one named string constant: ' + name)
  }
  return match.initializer.text
}

const ROOT = path.resolve(process.cwd())
const PRELOAD_PATH = path.join(ROOT, 'electron', 'preload.js')
const MANIFEST_PATH = path.join(ROOT, 'scripts', 'preload-semantic-contract.json')
const RUNNER_PATH = path.join(ROOT, 'scripts', 'round23-resource-accept.cjs')
const HELPER_REQUIRE = './preload-semantic-contract.cjs'
const runnerSource = fs.readFileSync(RUNNER_PATH, 'utf8')
const runnerAst = parseRunnerSource(runnerSource)
const DIAGNOSTIC_KEY = extractNamedStringConstant(
  runnerAst,
  'ROUND23_NATIVE_WINDOW_WITNESS_API_KEY',
)
const actualPreloadSource = fs.readFileSync(PRELOAD_PATH, 'utf8')
const actualManifestText = fs.readFileSync(MANIFEST_PATH, 'utf8')

it('admits the native File path helper and rejects substituting an IPC call', () => {
  const manifest = JSON.parse(actualManifestText)
  const analysis = preloadContract.analyzePreloadSemantics(actualPreloadSource, manifest)
  expect(analysis.ok, analysis.errors.join('\n')).toBe(true)
  expect(analysis.expectedKeys).toContain('getPathForFile')
  const altered = actualPreloadSource.replace(
    'webUtils.getPathForFile(file)', "ipcRenderer.invoke('read-json-file', file)",
  )
  expect(altered).not.toBe(actualPreloadSource)
  const invalid = preloadContract.analyzePreloadSemantics(altered, manifest)
  expect(invalid.ok).toBe(false)
  expect(invalid.errors).toEqual(expect.arrayContaining([expect.stringMatching(/^API_NATIVE_FILE_PATH:/)]))
})

type Baseline = {
  sourcePath: string
  manifestPath: string
  contractVersion: number | null
  semanticValid: boolean
  semanticErrors: string[]
  noEagerInvoke: boolean
  keys: readonly string[]
}

type Assessment = {
  contractVersion: number | null
  semanticValid: boolean
  semanticErrors: string[]
  noEagerInvoke: boolean
  baselineValid: boolean
  semanticErrorsValid: boolean
  fixedPathsValid: boolean
  runtimeKeysValid: boolean
  diagnosticAllowlistValid: boolean
  allowedDiagnosticKeys: unknown[]
  missingKeys: string[]
  extraKeys: string[]
  unexpectedExtraKeys: string[]
  duplicateKeys: string[]
  diagnosticKeyCount: number | null
  diagnosticKeysPresent: boolean
  keySetMatches: boolean
  noIpcWidening: boolean
}

type CanonicalApi = {
  buildPreloadBaseline: () => Baseline
  assessPreloadSecurity: (
    baseline: unknown,
    runtimeKeys: unknown,
    expectedDiagnosticKeys?: unknown,
  ) => Assessment
}

const canonicalFunctionDeclarations = [
  extractNamedFunction(runnerAst, 'buildPreloadBaseline'),
  extractNamedFunction(runnerAst, 'assessPreloadSecurity'),
  '({ buildPreloadBaseline, assessPreloadSecurity })',
].join('\n')

function replaceOnce(source: string, before: string, after: string): string {
  const lineEnding = source.includes('\r\n') ? '\r\n' : '\n'
  const normalizedSource = source.replace(/\r\n/g, '\n')
  const normalizedBefore = before.replace(/\r\n/g, '\n')
  const normalizedAfter = after.replace(/\r\n/g, '\n')
  const start = normalizedSource.indexOf(normalizedBefore)
  if (start < 0 || normalizedSource.indexOf(normalizedBefore, start + normalizedBefore.length) >= 0) {
    throw new Error('expected one fixed in-memory preload fragment')
  }
  const replaced = normalizedSource.slice(0, start) + normalizedAfter + normalizedSource.slice(start + normalizedBefore.length)
  return lineEnding === '\r\n' ? replaced.replace(/\n/g, '\r\n') : replaced
}

it('replaceOnce preserves LF and CRLF while requiring exactly one marker', () => {
  const marker = 'first\nsecond'
  const replacement = 'changed'
  const lfSource = `before\n${marker}\nafter`
  const crlfSource = lfSource.replace(/\n/g, '\r\n')

  expect(replaceOnce(lfSource, marker, replacement)).toBe(`before\n${replacement}\nafter`)
  expect(replaceOnce(crlfSource, marker, replacement)).toBe(`before\r\n${replacement}\r\nafter`)
  expect(() => replaceOnce(lfSource, 'missing marker', replacement)).toThrow()
  expect(() => replaceOnce(`${crlfSource}\r\n${marker}`, marker, replacement)).toThrow()
})

function createCanonicalApi(options: {
  preloadSource?: string
  manifestText?: string
  missingPaths?: string[]
} = {}): {
  api: CanonicalApi
  readPaths: string[]
  requirePaths: string[]
  cryptoAccesses: string[]
} {
  const preloadText = options.preloadSource ?? actualPreloadSource
  const manifestText = options.manifestText ?? actualManifestText
  const missingPaths = new Set((options.missingPaths ?? []).map(filePath => path.resolve(filePath)))
  const readPaths: string[] = []
  const requirePaths: string[] = []
  const cryptoAccesses: string[] = []
  const fixedTextFs = {
    readFileSync(filePath: string, encoding?: string): string {
      const absolutePath = path.resolve(filePath)
      readPaths.push(absolutePath)
      if (encoding !== 'utf8') throw new Error('only fixed UTF-8 text reads are allowed')
      if (missingPaths.has(absolutePath)) throw new Error('fixed source is unavailable')
      if (absolutePath === PRELOAD_PATH) return preloadText
      if (absolutePath === MANIFEST_PATH) return manifestText
      throw new Error('blocked source read: ' + absolutePath)
    },
  }
  const fixedRequire = (moduleName: string): unknown => {
    requirePaths.push(moduleName)
    if (moduleName !== HELPER_REQUIRE) throw new Error('blocked require: ' + moduleName)
    return preloadContract
  }
  const cryptoGuard = new Proxy({}, {
    get(_target, property) {
      cryptoAccesses.push(String(property))
      throw new Error('crypto and hashing are blocked in this contract fixture')
    },
  })
  const api = runInNewContext(canonicalFunctionDeclarations, {
    ROOT,
    path,
    fs: fixedTextFs,
    require: fixedRequire,
    crypto: cryptoGuard,
    ROUND23_NATIVE_WINDOW_WITNESS_API_KEY: DIAGNOSTIC_KEY,
  }) as CanonicalApi
  return { api, readPaths, requirePaths, cryptoAccesses }
}

function expectOnlyCanonicalReads(harness: ReturnType<typeof createCanonicalApi>): void {
  expect(harness.readPaths).toEqual([PRELOAD_PATH, MANIFEST_PATH])
  expect(harness.readPaths.some(filePath =>
    filePath.includes('App.vue') || filePath.includes('SaveData')
  )).toBe(false)
  expect(harness.requirePaths.every(moduleName => moduleName === HELPER_REQUIRE)).toBe(true)
  expect(harness.cryptoAccesses).toEqual([])
}

it('builds the frozen semantic default baseline and requires the exact opted-in witness', () => {
  const harness = createCanonicalApi()
  const baseline = harness.api.buildPreloadBaseline()

  expect(baseline.contractVersion).toBe(1)
  expect(baseline.semanticValid).toBe(true)
  expect(baseline.semanticErrors).toEqual([])
  expect(baseline.noEagerInvoke).toBe(true)
  expect(Object.isFrozen(baseline.keys)).toBe(true)
  const manifest = JSON.parse(actualManifestText) as Record<string, unknown> & {
    diagnostic?: { key?: unknown }
  }
  expect(DIAGNOSTIC_KEY).toBe(manifest.diagnostic?.key)
  const sourceSemantics = preloadContract.analyzePreloadSemantics(actualPreloadSource, manifest)
  expect(baseline.keys).toEqual(sourceSemantics.expectedKeys)

  const defaultResult = harness.api.assessPreloadSecurity(baseline, [...baseline.keys])
  expect(defaultResult.keySetMatches).toBe(true)
  expect(defaultResult.noIpcWidening).toBe(true)
  expect(defaultResult.diagnosticKeysPresent).toBe(true)

  const optedInResult = harness.api.assessPreloadSecurity(
    baseline,
    [...baseline.keys, DIAGNOSTIC_KEY],
    [DIAGNOSTIC_KEY],
  )
  expect(optedInResult.keySetMatches).toBe(true)
  expect(optedInResult.noIpcWidening).toBe(true)
  expect(optedInResult.diagnosticKeyCount).toBe(1)

  const duplicateWitness = harness.api.assessPreloadSecurity(
    baseline,
    [...baseline.keys, DIAGNOSTIC_KEY, DIAGNOSTIC_KEY],
    [DIAGNOSTIC_KEY],
  )
  expect(duplicateWitness.keySetMatches).toBe(false)
  expect(duplicateWitness.duplicateKeys).toContain(DIAGNOSTIC_KEY)

  const missingWitness = harness.api.assessPreloadSecurity(
    baseline,
    [...baseline.keys],
    [DIAGNOSTIC_KEY],
  )
  expect(missingWitness.keySetMatches).toBe(false)
  expect(missingWitness.missingKeys).toContain(DIAGNOSTIC_KEY)
  expectOnlyCanonicalReads(harness)
})

it('rejects missing, extra, duplicate, and non-string runtime capabilities', () => {
  const harness = createCanonicalApi()
  const baseline = harness.api.buildPreloadBaseline()
  expect(baseline.semanticValid).toBe(true)

  const missingDefault = harness.api.assessPreloadSecurity(baseline, baseline.keys.slice(1))
  expect(missingDefault.keySetMatches).toBe(false)
  expect(missingDefault.missingKeys).toContain(baseline.keys[0])

  const defaultWitness = harness.api.assessPreloadSecurity(
    baseline,
    [...baseline.keys, DIAGNOSTIC_KEY],
  )
  expect(defaultWitness.keySetMatches).toBe(false)
  expect(defaultWitness.unexpectedExtraKeys).toContain(DIAGNOSTIC_KEY)

  const unknownExtra = harness.api.assessPreloadSecurity(
    baseline,
    [...baseline.keys, 'unknownRuntimeCapability'],
  )
  expect(unknownExtra.keySetMatches).toBe(false)
  expect(unknownExtra.unexpectedExtraKeys).toContain('unknownRuntimeCapability')

  const duplicateRuntime = harness.api.assessPreloadSecurity(
    baseline,
    [...baseline.keys, baseline.keys[0]],
  )
  expect(duplicateRuntime.keySetMatches).toBe(false)
  expect(duplicateRuntime.duplicateKeys).toContain(baseline.keys[0])

  const nonStringRuntime = harness.api.assessPreloadSecurity(
    baseline,
    [...baseline.keys, 7] as unknown as string[],
  )
  expect(nonStringRuntime.keySetMatches).toBe(false)
  expect(nonStringRuntime.runtimeKeysValid).toBe(false)
  expectOnlyCanonicalReads(harness)
})

it('rejects unknown, multiple, duplicate, and non-string diagnostic allowlists', () => {
  const harness = createCanonicalApi()
  const baseline = harness.api.buildPreloadBaseline()
  const runtimeWithWitness = [...baseline.keys, DIAGNOSTIC_KEY]
  const invalidAllowlists: unknown[] = [
    ['unknownDiagnosticCapability'],
    [DIAGNOSTIC_KEY, 'unknownDiagnosticCapability'],
    [DIAGNOSTIC_KEY, DIAGNOSTIC_KEY],
    [7],
    null,
  ]

  for (const allowlist of invalidAllowlists) {
    const assessment = harness.api.assessPreloadSecurity(baseline, runtimeWithWitness, allowlist)
    expect(assessment.keySetMatches).toBe(false)
    expect(assessment.diagnosticAllowlistValid).toBe(false)
  }
  expectOnlyCanonicalReads(harness)
})

it('fails closed when source semantics, manifest parsing, or fixed manifest reads fail', () => {
  const wrongChannelSource = replaceOnce(
    actualPreloadSource,
    "getAppVersion: () => ipcRenderer.invoke('get-app-version')",
    "getAppVersion: () => ipcRenderer.invoke('get-system-info')",
  )
  const wrongChannelHarness = createCanonicalApi({ preloadSource: wrongChannelSource })
  const wrongChannelBaseline = wrongChannelHarness.api.buildPreloadBaseline()
  expect(wrongChannelBaseline.semanticValid).toBe(false)
  expect(wrongChannelBaseline.keys).toEqual([])
  expect(wrongChannelBaseline.semanticErrors.some(error =>
    error.includes('API_SEMANTIC_MISMATCH')
  )).toBe(true)
  const rejectedWrongChannel = wrongChannelHarness.api.assessPreloadSecurity(
    wrongChannelBaseline,
    ['getAppVersion'],
  )
  expect(rejectedWrongChannel.keySetMatches).toBe(false)
  expect(rejectedWrongChannel.baselineValid).toBe(false)
  expectOnlyCanonicalReads(wrongChannelHarness)

  const extraSource = replaceOnce(
    actualPreloadSource,
    '\n}\n\nif (typeof process',
    "\n  unexpectedExtraCapability: () => ipcRenderer.invoke('unexpected-extra-capability'),\n}\n\nif (typeof process",
  )
  const extraSourceHarness = createCanonicalApi({ preloadSource: extraSource })
  const extraSourceBaseline = extraSourceHarness.api.buildPreloadBaseline()
  expect(extraSourceBaseline.semanticValid).toBe(false)
  expect(extraSourceBaseline.keys).toEqual([])
  expect(extraSourceBaseline.semanticErrors.some(error => error.includes('API_EXTRA'))).toBe(true)
  expectOnlyCanonicalReads(extraSourceHarness)

  const malformedManifestHarness = createCanonicalApi({ manifestText: '{ malformed json' })
  const malformedManifestBaseline = malformedManifestHarness.api.buildPreloadBaseline()
  expect(malformedManifestBaseline.semanticValid).toBe(false)
  expect(malformedManifestBaseline.keys).toEqual([])
  expect(malformedManifestBaseline.noEagerInvoke).toBe(false)
  expectOnlyCanonicalReads(malformedManifestHarness)

  const missingManifestHarness = createCanonicalApi({ missingPaths: [MANIFEST_PATH] })
  const missingManifestBaseline = missingManifestHarness.api.buildPreloadBaseline()
  expect(missingManifestBaseline.semanticValid).toBe(false)
  expect(missingManifestBaseline.keys).toEqual([])
  expect(missingManifestBaseline.noEagerInvoke).toBe(false)
  expectOnlyCanonicalReads(missingManifestHarness)
})


const disposableUpdateContracts = [
  ['onUpdateChecking', 'update-checking'],
  ['onUpdateAvailable', 'update-available'],
  ['onUpdateNotAvailable', 'update-not-available'],
  ['onUpdateError', 'update-error'],
] as const

it('declares update subscriptions independently as exact direct callback-specific disposers', () => {
  const manifest = JSON.parse(actualManifestText)
  for (const [key, channel] of disposableUpdateContracts) {
    expect(manifest.defaultApis.events.filter((row: unknown[]) => row[0] === key))
      .toEqual([[key, channel, 1, 'direct', 'remove-listener']])
  }
  const harness = createCanonicalApi()
  const baseline = harness.api.buildPreloadBaseline()
  expect(baseline.semanticValid, baseline.semanticErrors.join('\n')).toBe(true)
  expect(baseline.noEagerInvoke).toBe(true)
  expectOnlyCanonicalReads(harness)
})

for (const [key, channel] of disposableUpdateContracts) {
  const original = `${key}: (callback) => {
    ipcRenderer.on('${channel}', callback)
    return () => ipcRenderer.removeListener('${channel}', callback)
  }`
  const mutations = [
    ['wrong registration channel', original.replace(`ipcRenderer.on('${channel}'`, "ipcRenderer.on('unapproved-update-channel'")],
    ['wrong disposal channel', original.replace(`removeListener('${channel}'`, "removeListener('unapproved-update-channel'")],
    ['missing disposer', `${key}: (callback) => { ipcRenderer.on('${channel}', callback) }`],
    ['old non-disposable return', `${key}: (callback) => ipcRenderer.on('${channel}', callback)`],
    ['different listener removal', original.replace(`removeListener('${channel}', callback)`, `removeListener('${channel}', unrelatedListener)`) ],
    ['all listeners removal', original.replace(`removeListener('${channel}', callback)`, `removeAllListeners('${channel}')`) ],
    ['registration of another callback', original.replace(`on('${channel}', callback)`, `on('${channel}', unrelatedListener)`) ],
    ['changed callback arity', original.replace('(callback) =>', '(callback, other) =>')],
    ['eager removal', original.replace('return () => ipcRenderer.removeListener', 'return ipcRenderer.removeListener')],
    ['unexpected IPC invocation', original.replace(`ipcRenderer.on('${channel}', callback)`, `ipcRenderer.invoke('unexpected-update-command'); ipcRenderer.on('${channel}', callback)`) ],
  ] as const
  it.each(mutations)(`${key} rejects %s without widening the canonical baseline`, (_label, mutated) => {
    const source = replaceOnce(actualPreloadSource, original, mutated)
    const result = preloadContract.analyzePreloadSemantics(source, JSON.parse(actualManifestText))
    expect(result.ok).toBe(false)
    expect(result.errors.some(error => error.includes(key))).toBe(true)
    const harness = createCanonicalApi({ preloadSource: source })
    const baseline = harness.api.buildPreloadBaseline()
    expect(baseline.semanticValid).toBe(false)
    expect(baseline.keys).toEqual([])
    const assessment = harness.api.assessPreloadSecurity(baseline, result.expectedKeys)
    expect(assessment.baselineValid).toBe(false)
    expect(assessment.keySetMatches).toBe(false)
    expect(assessment.noIpcWidening).toBe(false)
    expectOnlyCanonicalReads(harness)
  })
}

const appExitReadiness = "void ipcRenderer.invoke('app-exit-ready').catch(() => {})"
const actualAppExitSubscription = "ipcRenderer.on('app-exit-request', listener)"
const sqliteOptionalInvoke = "ipcRenderer.invoke('sqlite-save-resource', resourceType, resource, expectedName)"

it('records the fixed readiness, resource event and optional save contracts without exposing a new readiness API', () => {
  const manifest = JSON.parse(actualManifestText)
  expect(manifest.defaultApis.events.filter((row: unknown[]) => row[0] === 'onAppExitRequest' || row[0] === 'onResourceNameChanged'))
    .toEqual([
      ['onAppExitRequest', 'app-exit-request', 1, 'payload', 'remove-listener', { readyInvoke: 'app-exit-ready' }],
      ['onResourceNameChanged', 'resource-name-changed', 1, 'payload', 'remove-listener'],
    ])
  expect(manifest.defaultApis.invokes.filter((row: unknown[]) => row[0] === 'sqliteSaveResource' || row[1] === 'app-exit-ready'))
    .toEqual([['sqliteSaveResource', 'sqlite-save-resource', 3, [0, 1, 2], { optionalTailUndefined: 2 }]])
  const result = preloadContract.analyzePreloadSemantics(actualPreloadSource, manifest)
  expect(result.ok, result.errors.join('\n')).toBe(true)
  expect(result.noEagerInvoke).toBe(true)
})

it.each([
  ['missing readiness', appExitReadiness, ''],
  ['wrong readiness channel', appExitReadiness, appExitReadiness.replace('app-exit-ready', 'app-exit-retry')],
  ['readiness payload', appExitReadiness, appExitReadiness.replace("'app-exit-ready'", "'app-exit-ready', callback")],
  ['catch with side effect', appExitReadiness, appExitReadiness.replace('{}', "{ ipcRenderer.invoke('app-exit-retry') }")],
  ['eager readiness', appExitReadiness, ''],
  ['readiness before subscription', actualAppExitSubscription, appExitReadiness + '\n    ' + actualAppExitSubscription],
  ['changed exit disposer', "removeListener('app-exit-request', listener)", "removeListener('app-exit-request', callback)"],
  ['wrong name channel', "ipcRenderer.on('resource-name-changed', listener)", "ipcRenderer.on('folders-changed', listener)"],
  ['wrong name disposer', "removeListener('resource-name-changed', listener)", "removeListener('resource-name-changed', callback)"],
  ['negated optional branch', 'expectedName === undefined', 'expectedName !== undefined'],
  ['nullish optional branch', 'expectedName === undefined', 'expectedName == null'],
  ['optional branch drops argument', sqliteOptionalInvoke, "ipcRenderer.invoke('sqlite-save-resource', resourceType, resource)"],
  ['optional branch swaps arguments', sqliteOptionalInvoke, "ipcRenderer.invoke('sqlite-save-resource', resourceType, expectedName, resource)"],
  ['optional branch changes channel', sqliteOptionalInvoke, "ipcRenderer.invoke('sqlite-delete-resource', resourceType, resource, expectedName)"],
])('rejects %s in the canonical preload', (name, original, mutation) => {
  let source = replaceOnce(actualPreloadSource, original, mutation)
  if (name === 'eager readiness') source = appExitReadiness + '\n' + source
  const result = preloadContract.analyzePreloadSemantics(source, JSON.parse(actualManifestText))
  expect(result.ok).toBe(false)
  expect(createCanonicalApi({ preloadSource: source }).api.buildPreloadBaseline().keys).toEqual([])
})

it('rejects changing the manifest to omit readiness or restore the old save signature', () => {
  const manifest = JSON.parse(actualManifestText)
  const event = manifest.defaultApis.events.find((row: unknown[]) => row[0] === 'onAppExitRequest')
  const invoke = manifest.defaultApis.invokes.find((row: unknown[]) => row[0] === 'sqliteSaveResource')
  event.pop()
  invoke.splice(2, 3, 2)
  const result = preloadContract.analyzePreloadSemantics(actualPreloadSource, manifest)
  expect(result.ok).toBe(false)
  expect(result.errors.some(error => error.includes('MANIFEST_EVENT_READY'))).toBe(true)
  expect(result.errors.some(error => error.includes('MANIFEST_INVOKE_OPTIONAL'))).toBe(true)
})
