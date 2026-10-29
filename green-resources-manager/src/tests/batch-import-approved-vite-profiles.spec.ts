import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, sep } from 'node:path'
import * as ts from 'typescript'

const require = createRequire(import.meta.url)
const runner = require('../../scripts/round23-electron-accept.cjs') as RunnerApi
const vitePath = 'vite.config.js'
const actualViteSource = fs.readFileSync(resolve(process.cwd(), vitePath), 'utf8').replace(/\r\n?/g, '\n')
const productViteSource = [
  "import { defineConfig } from 'vite'",
  "import vue from '@vitejs/plugin-vue'",
  "import { resolve } from 'path'",
  'export default defineConfig({',
  '  plugins: [vue()],',
  "  base: './',",
  '  build: {',
  '    rollupOptions: {',
  '      input: {',
  "        main: resolve(__dirname, 'index.html'),",
  "        pet: resolve(__dirname, 'pet.html'),",
  "        'video-player': resolve(__dirname, 'public/html/video-player.html'),",
  '      },',
  '    },',
  '  },',
  "  publicDir: 'public',",
  '  server: {',
  '    port: 5173,',
  "    host: '0.0.0.0',",
  '    strictPort: false,',
  '    open: false,',
  '  },',
  '})',
  '',
].join('\n')

interface RunnerApi {
  BATCH_IMPORT_R8_SOURCE_CONTRACTS: ReadonlyArray<{ file: string; contractId: string; version: number; checks: readonly string[] }>
  BATCH_IMPORT_R8_UI_SOURCE_FILES: ReadonlyArray<string>
  BATCH_IMPORT_R8_COORDINATOR_SOURCE_FILE: string
  BATCH_IMPORT_R8_ENTRY_SOURCE_FILES: ReadonlyArray<string>
  verifyBatchImportR8Anchors: (options: { fsImpl: unknown; root: string; runnerPath: string }) => {
    sourceEvidence: {
      entry: {
        html: Record<string, unknown>
        main: Record<string, unknown>
        vite: {
          file: string
          vuePlugin: string
          base: string
          publicDir: string
          inputs: Record<string, string>
          server: Record<string, unknown>
        }
      }
    }
  }
}

interface VirtualSourceFixtureOptions {
  sourceTexts?: Record<string, string>
  rootReparse?: boolean
  rootRedirect?: string
}

interface VirtualSourceFixture {
  root: string
  runnerPath: string
  fsImpl: unknown
  reads: string[]
}

type RunnerVerification = ReturnType<RunnerApi['verifyBatchImportR8Anchors']>

type AnalyzerAttempt =
  | { fixture: VirtualSourceFixture; verification: RunnerVerification }
  | { fixture: VirtualSourceFixture; error: unknown }

interface ApprovedViteProfile {
  kind: 'product' | 'owned'
  server: { port: number; host: string; strictPort: boolean; open: boolean }
}

const expectedProductServer = {
  port: 5173,
  host: '0.0.0.0',
  strictPort: false,
  open: false,
}

const expectedOwnedServer = {
  port: 5173,
  host: '127.0.0.1',
  strictPort: true,
  open: false,
}

const expectedViteContractFailure = 'R8 Vite config must preserve Vue, asset paths, renderer/pet/video inputs, and server settings'

function makeVirtualSourceFixture(options: VirtualSourceFixtureOptions = {}): VirtualSourceFixture {
  const root = resolve(tmpdir(), 'grm-batch-import-approved-vite-profiles-virtual-root')
  const runnerPath = resolve(root, 'scripts/round23-electron-accept.cjs')
  const files = new Map<string, Buffer | string>()
  const directories = new Set<string>()
  const reads: string[] = []
  const key = (value: string) => {
    const absolute = resolve(value)
    return process.platform === 'win32' ? absolute.toLowerCase() : absolute
  }
  const addDirectoryChain = (directory: string) => {
    let current = resolve(directory)
    while (current !== resolve(tmpdir()) && current !== resolve(root)) {
      directories.add(key(current))
      const parent = resolve(current, '..')
      if (parent === current) break
      current = parent
    }
    directories.add(key(root))
  }

  const relativeFiles = [
    ...runner.BATCH_IMPORT_R8_SOURCE_CONTRACTS.map(({ file }) => file),
    ...runner.BATCH_IMPORT_R8_UI_SOURCE_FILES,
    runner.BATCH_IMPORT_R8_COORDINATOR_SOURCE_FILE,
    ...runner.BATCH_IMPORT_R8_ENTRY_SOURCE_FILES,
  ]
  for (const relative of relativeFiles) {
    const sourcePath = resolve(process.cwd(), relative)
    const injected = options.sourceTexts && options.sourceTexts[relative]
    files.set(
      key(resolve(root, relative)),
      injected !== undefined ? injected : fs.readFileSync(sourcePath),
    )
    addDirectoryChain(resolve(root, relative, '..'))
  }
  files.set(
    key(runnerPath),
    fs.readFileSync(resolve(process.cwd(), 'scripts/round23-electron-accept.cjs'), 'utf8'),
  )
  addDirectoryChain(resolve(runnerPath, '..'))
  directories.add(key(root))

  const failMissing = (filePath: string) => {
    const error = new Error('controlled virtual source is absent: ' + filePath) as Error & { code?: string }
    error.code = 'ENOENT'
    return error
  }
  const fsImpl = {
    lstatSync(filePath: fs.PathOrFileDescriptor) {
      const requested = key(String(filePath))
      if (!files.has(requested) && !directories.has(requested)) throw failMissing(String(filePath))
      const isRoot = requested === key(root)
      const isRootReparse = isRoot && options.rootReparse === true
      return {
        isFile: () => files.has(requested),
        isDirectory: () => directories.has(requested),
        isSymbolicLink: () => isRootReparse,
        attributes: isRootReparse ? 0x400 : 0,
      }
    },
    realpathSync(filePath: fs.PathOrFileDescriptor) {
      const requested = key(String(filePath))
      if (!files.has(requested) && !directories.has(requested)) throw failMissing(String(filePath))
      if (requested === key(root) && options.rootRedirect) return resolve(options.rootRedirect)
      return resolve(String(filePath))
    },
    readFileSync(filePath: fs.PathOrFileDescriptor, encoding?: BufferEncoding) {
      const requestedPath = resolve(String(filePath))
      reads.push(requestedPath)
      const contents = files.get(key(requestedPath))
      if (contents === undefined) throw failMissing(requestedPath)
      return encoding
        ? Buffer.isBuffer(contents) ? contents.toString(encoding) : contents
        : Buffer.isBuffer(contents) ? contents : Buffer.from(contents)
    },
  }
  Object.defineProperty(fsImpl.realpathSync, 'native', { value: fsImpl.realpathSync })
  return { root, runnerPath, fsImpl, reads }
}

function replaceSourceExactlyOnce(source: string, search: string, replacement: string): string {
  const firstIndex = source.indexOf(search)
  if (firstIndex < 0 || source.indexOf(search, firstIndex + search.length) >= 0) {
    throw new Error('controlled Vite source mutation target must occur exactly once')
  }
  return source.slice(0, firstIndex) + replacement + source.slice(firstIndex + search.length)
}

function addTopLevelMember(source: string, member: string): string {
  return replaceSourceExactlyOnce(
    source,
    'export default defineConfig({\n',
    `export default defineConfig({\n  ${member},\n`,
  )
}

function addServerMember(source: string, member: string): string {
  return replaceSourceExactlyOnce(source, '  server: {\n', `  server: {\n    ${member},\n`)
}

function makeOwnedProfile(source: string): string {
  const hostChanged = replaceSourceExactlyOnce(source, "host: '0.0.0.0'", "host: '127.0.0.1'")
  const strictPortChanged = replaceSourceExactlyOnce(hostChanged, 'strictPort: false', 'strictPort: true')
  return addTopLevelMember(strictPortChanged, "cacheDir: resolve(__dirname, '../vite-cache')")
}

function replaceOwnedCacheDir(source: string, expression: string): string {
  return replaceSourceExactlyOnce(
    source,
    "cacheDir: resolve(__dirname, '../vite-cache')",
    `cacheDir: ${expression}`,
  )
}

function makeDecoyText(source: string): string {
  return replaceSourceExactlyOnce(
    source,
    'export default defineConfig({',
    `// This comment and string are not Vite profile members.\nconst profileNote = "host: '127.0.0.1', strictPort: true, cacheDir: '../outside'"\nexport default defineConfig({`,
  )
}

function objectMemberName(member: ts.ObjectLiteralElementLike): string | null {
  if (!ts.isPropertyAssignment(member) && !ts.isShorthandPropertyAssignment(member) &&
      !ts.isMethodDeclaration(member) && !ts.isGetAccessorDeclaration(member) && !ts.isSetAccessorDeclaration(member)) return null
  const name = member.name
  return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : null
}

function objectMembersNamed(object: ts.ObjectLiteralExpression, name: string): ts.ObjectLiteralElementLike[] {
  return object.properties.filter((member) => objectMemberName(member) === name)
}

function uniqueObjectPropertyValue(object: ts.ObjectLiteralExpression, name: string): ts.Expression | null {
  const members = objectMembersNamed(object, name)
  return members.length === 1 && ts.isPropertyAssignment(members[0]) ? members[0].initializer : null
}

function classifyApprovedViteProfile(source: string): ApprovedViteProfile | null {
  const parsed = ts.createSourceFile(vitePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const parseDiagnostics = (parsed as ts.SourceFile & { readonly parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics
  if (!parseDiagnostics || parseDiagnostics.length > 0 || parsed.statements.filter(ts.isExportAssignment).length !== 1) return null
  const defaultExport = parsed.statements.find(ts.isExportAssignment)
  if (!defaultExport || defaultExport.isExportEquals) return null
  const configCall = defaultExport && defaultExport.expression
  if (!configCall || !ts.isCallExpression(configCall) || !ts.isIdentifier(configCall.expression) ||
      configCall.expression.text !== 'defineConfig' || configCall.arguments.length !== 1 ||
      !ts.isObjectLiteralExpression(configCall.arguments[0])) return null

  const config = configCall.arguments[0]
  if (config.properties.some((member) => ts.isSpreadAssignment(member))) return null
  const serverValue = uniqueObjectPropertyValue(config, 'server')
  if (!serverValue || !ts.isObjectLiteralExpression(serverValue) ||
      serverValue.properties.some((member) => ts.isSpreadAssignment(member))) return null
  const port = uniqueObjectPropertyValue(serverValue, 'port')
  const host = uniqueObjectPropertyValue(serverValue, 'host')
  const strictPort = uniqueObjectPropertyValue(serverValue, 'strictPort')
  const open = uniqueObjectPropertyValue(serverValue, 'open')
  const cacheMembers = objectMembersNamed(config, 'cacheDir')
  if (!port || !ts.isNumericLiteral(port) || port.text !== '5173' ||
      !host || !ts.isStringLiteral(host) || !strictPort || !open ||
      open.kind !== ts.SyntaxKind.FalseKeyword) return null

  const productProfile = host.text === '0.0.0.0' && strictPort.kind === ts.SyntaxKind.FalseKeyword && cacheMembers.length === 0
  const cacheValue = cacheMembers.length === 1 && ts.isPropertyAssignment(cacheMembers[0])
    ? cacheMembers[0].initializer : null
  const ownedCache = !!cacheValue && ts.isCallExpression(cacheValue) && ts.isIdentifier(cacheValue.expression) &&
    cacheValue.expression.text === 'resolve' && cacheValue.arguments.length === 2 &&
    ts.isIdentifier(cacheValue.arguments[0]) && cacheValue.arguments[0].text === '__dirname' &&
    ts.isStringLiteral(cacheValue.arguments[1]) && cacheValue.arguments[1].text === '../vite-cache'
  const ownedProfile = host.text === '127.0.0.1' && strictPort.kind === ts.SyntaxKind.TrueKeyword && ownedCache

  if (productProfile) return { kind: 'product', server: expectedProductServer }
  if (ownedProfile) return { kind: 'owned', server: expectedOwnedServer }
  return null
}

function analyzeViteSource(sourceText: string): AnalyzerAttempt {
  const fixture = makeVirtualSourceFixture({ sourceTexts: { [vitePath]: sourceText } })
  try {
    const verification = runner.verifyBatchImportR8Anchors({
      fsImpl: fixture.fsImpl,
      root: fixture.root,
      runnerPath: fixture.runnerPath,
    })
    return { fixture, verification }
  } catch (error) {
    return { fixture, error }
  }
}

function expectPreservedEntryContracts(
  entry: ReturnType<RunnerApi['verifyBatchImportR8Anchors']>['sourceEvidence']['entry'],
  server: typeof expectedProductServer,
) {
  expect(entry.html).toEqual({
    file: 'index.html',
    mount: 'div#app',
    module: '/src/main.ts',
    executableScriptCount: 1,
  })
  expect(entry.main).toEqual({
    file: 'src/main.ts',
    flow: 'initApp -> await createAppRouter -> createApp(App) -> app.use(router) -> await router.isReady -> app.mount(#app)',
    initCallCount: 1,
  })
  expect(entry.vite).toMatchObject({
    file: 'vite.config.js',
    vuePlugin: '@vitejs/plugin-vue',
    base: './',
    publicDir: 'public',
    inputs: {
      main: 'index.html',
      pet: 'pet.html',
      videoPlayer: 'public/html/video-player.html',
    },
    server,
  })
}

function expectProtectedVirtualReads(fixture: VirtualSourceFixture) {
  const relativeFiles = [
    ...runner.BATCH_IMPORT_R8_SOURCE_CONTRACTS.map(({ file }) => file),
    ...runner.BATCH_IMPORT_R8_UI_SOURCE_FILES,
    runner.BATCH_IMPORT_R8_COORDINATOR_SOURCE_FILE,
    ...runner.BATCH_IMPORT_R8_ENTRY_SOURCE_FILES,
  ]
  for (const relative of relativeFiles) {
    expect(fixture.reads).toContain(resolve(fixture.root, relative))
    expect(fixture.reads).not.toContain(resolve(process.cwd(), relative))
  }
  const root = resolve(fixture.root).toLowerCase()
  const rootPrefix = root.endsWith(sep) ? root : root + sep
  const tempRoot = resolve(tmpdir()).toLowerCase()
  const tempPrefix = tempRoot.endsWith(sep) ? tempRoot : tempRoot + sep
  expect(root.startsWith(tempPrefix)).toBe(true)
  expect(fixture.reads.every((filePath) => {
    const candidate = resolve(filePath).toLowerCase()
    return candidate === root || candidate.startsWith(rootPrefix)
  })).toBe(true)
}

function expectCompleteVirtualReads(fixture: VirtualSourceFixture) {
  expectProtectedVirtualReads(fixture)
  expect(fixture.reads).toContain(fixture.runnerPath)
}

function expectViteContractError(error: unknown) {
  expect(error).toBeInstanceOf(Error)
  expect((error as Error).message).toBe(expectedViteContractFailure)
}

function expectAnalyzerSuccess(attempt: AnalyzerAttempt): RunnerVerification {
  expectProtectedVirtualReads(attempt.fixture)
  if ('error' in attempt) {
    if (!attempt.fixture.reads.includes(attempt.fixture.runnerPath)) expectViteContractError(attempt.error)
    throw attempt.error
  }
  expectCompleteVirtualReads(attempt.fixture)
  return attempt.verification
}

function expectViteAnalyzerRejection(attempt: AnalyzerAttempt) {
  expectProtectedVirtualReads(attempt.fixture)
  if (!('error' in attempt)) {
    expectCompleteVirtualReads(attempt.fixture)
    throw new Error('expected the complete source analyzer to reject this Vite source')
  }
  expectViteContractError(attempt.error)
}

const ownedProfile = makeOwnedProfile(productViteSource)

const rejectedViteSources = [
  {
    name: 'host and strictPort are mixed from different profiles',
    source: replaceSourceExactlyOnce(productViteSource, 'strictPort: false', 'strictPort: true'),
  },
  {
    name: 'host is outside both approved profiles',
    source: replaceSourceExactlyOnce(productViteSource, "host: '0.0.0.0'", "host: 'localhost'"),
  },
  {
    name: 'owned host is paired with product strictPort',
    source: replaceSourceExactlyOnce(ownedProfile, 'strictPort: true', 'strictPort: false'),
  },
  {
    name: 'product server settings carry an owned cache override',
    source: addTopLevelMember(productViteSource, "cacheDir: resolve(__dirname, '../vite-cache')"),
  },
  {
    name: 'owned profile omits its required cache override',
    source: replaceSourceExactlyOnce(ownedProfile, "  cacheDir: resolve(__dirname, '../vite-cache'),\n", ''),
  },
  {
    name: 'cache override points outside the approved owned directory',
    source: replaceOwnedCacheDir(ownedProfile, "resolve(__dirname, '../../outside-vite-cache')"),
  },
  {
    name: 'cache override is a dynamic expression',
    source: replaceOwnedCacheDir(ownedProfile, "resolve(__dirname, process.env.VITE_CACHE_DIR)"),
  },
  {
    name: 'cache override is a relative string instead of the approved resolve call',
    source: replaceOwnedCacheDir(ownedProfile, "'../vite-cache'"),
  },
  {
    name: 'server contains a duplicate host property',
    source: addServerMember(productViteSource, "host: '127.0.0.1'"),
  },
  {
    name: 'owned profile contains a duplicate cacheDir property',
    source: addTopLevelMember(ownedProfile, "cacheDir: resolve(__dirname, '../vite-cache')"),
  },
  {
    name: 'top-level object spread can override approved profile fields',
    source: replaceSourceExactlyOnce(
      productViteSource,
      '    open: false,\n  },\n})',
      "    open: false,\n  },\n  ...{ server: { host: '127.0.0.1' } },\n})",
    ),
  },
  {
    name: 'server object spread can override an approved host',
    source: replaceSourceExactlyOnce(
      productViteSource,
      '    open: false,\n  },',
      "    open: false,\n    ...{ host: '127.0.0.1' },\n  },",
    ),
  },
  {
    name: 'renderer inputs object spread can add or override entries',
    source: replaceSourceExactlyOnce(productViteSource, '      input: {\n', "      input: {\n        ...extraRendererInputs,\n"),
  },
  {
    name: 'plugin list includes an unapproved plugin',
    source: replaceSourceExactlyOnce(productViteSource, 'plugins: [vue()]', 'plugins: [vue(), customPlugin()]'),
  },
  {
    name: 'plugin list includes an unapproved spread',
    source: replaceSourceExactlyOnce(productViteSource, 'plugins: [vue()]', 'plugins: [vue(), ...extraPlugins]'),
  },
  {
    name: 'Vue plugin is missing',
    source: replaceSourceExactlyOnce(productViteSource, 'plugins: [vue()]', 'plugins: []'),
  },
  {
    name: 'server port is not approved',
    source: replaceSourceExactlyOnce(productViteSource, 'port: 5173', 'port: 5174'),
  },
  {
    name: 'server open behavior is enabled',
    source: replaceSourceExactlyOnce(productViteSource, 'open: false', 'open: true'),
  },
  {
    name: 'main renderer entry points at another HTML file',
    source: replaceSourceExactlyOnce(productViteSource, "main: resolve(__dirname, 'index.html')", "main: resolve(__dirname, 'other.html')"),
  },
  {
    name: 'pet renderer entry points at another HTML file',
    source: replaceSourceExactlyOnce(productViteSource, "pet: resolve(__dirname, 'pet.html')", "pet: resolve(__dirname, 'other-pet.html')"),
  },
  {
    name: 'video player renderer entry points at another HTML file',
    source: replaceSourceExactlyOnce(productViteSource, "'video-player': resolve(__dirname, 'public/html/video-player.html')", "'video-player': resolve(__dirname, 'other-video-player.html')"),
  },
  {
    name: 'renderer input list contains an unapproved fourth entry',
    source: replaceSourceExactlyOnce(
      productViteSource,
      "'video-player': resolve(__dirname, 'public/html/video-player.html')",
      "'video-player': resolve(__dirname, 'public/html/video-player.html'),\n        settings: resolve(__dirname, 'settings.html')",
    ),
  },
  {
    name: 'renderer input list repeats its main entry property',
    source: replaceSourceExactlyOnce(
      productViteSource,
      "main: resolve(__dirname, 'index.html'),",
      "main: resolve(__dirname, 'index.html'),\n        main: resolve(__dirname, 'index.html'),",
    ),
  },
  {
    name: 'publicDir changes from the approved asset directory',
    source: replaceSourceExactlyOnce(productViteSource, "publicDir: 'public'", "publicDir: 'assets'"),
  },
  {
    name: 'base changes from the approved relative asset base',
    source: replaceSourceExactlyOnce(productViteSource, "base: './'", "base: '/'"),
  },
]

describe('approved Vite profiles for the batch-import R8 source analyzer', () => {
  it('accepts the product profile and preserves the complete entry evidence through virtual sources', () => {
    const attempt = analyzeViteSource(productViteSource)
    const verification = expectAnalyzerSuccess(attempt)
    expectPreservedEntryContracts(verification.sourceEvidence.entry, expectedProductServer)
  })

  it('accepts the exact owned isolated profile while preserving Vue, bootstrap, and all renderer contracts', () => {
    const attempt = analyzeViteSource(ownedProfile)
    const verification = expectAnalyzerSuccess(attempt)
    expectPreservedEntryContracts(verification.sourceEvidence.entry, expectedOwnedServer)
  })

  it('accepts the active project source only when it matches one complete approved profile', () => {
    const profile = classifyApprovedViteProfile(actualViteSource)
    if (!profile) throw new Error('the active project Vite source is not one of the two approved complete profiles')
    const attempt = analyzeViteSource(actualViteSource)
    const verification = expectAnalyzerSuccess(attempt)
    expectPreservedEntryContracts(verification.sourceEvidence.entry, profile.server)
  })

  it('does not treat comment or string lookalikes as a different Vite profile', () => {
    const attempt = analyzeViteSource(makeDecoyText(productViteSource))
    const verification = expectAnalyzerSuccess(attempt)
    expectPreservedEntryContracts(verification.sourceEvidence.entry, expectedProductServer)
  })

  it('keeps virtual sources under the temp child root and rejects reparse or redirected roots', () => {
    const reparse = makeVirtualSourceFixture({ rootReparse: true })
    expect(() => runner.verifyBatchImportR8Anchors({
      fsImpl: reparse.fsImpl,
      root: reparse.root,
      runnerPath: reparse.runnerPath,
    })).toThrow('R8 project root must be a real directory')
    expect(reparse.reads).toEqual([])

    const redirected = makeVirtualSourceFixture({
      rootRedirect: resolve(tmpdir(), '..', 'grm-batch-import-approved-vite-profiles-outside-root'),
    })
    expect(() => runner.verifyBatchImportR8Anchors({
      fsImpl: redirected.fsImpl,
      root: redirected.root,
      runnerPath: redirected.runnerPath,
    })).toThrow('R8 project root realpath was redirected')
    expect(redirected.reads).toEqual([])
  })

  it.each(rejectedViteSources)('fails closed when $name', ({ source }) => {
    expect(source).not.toBe(productViteSource)
    const attempt = analyzeViteSource(source)
    expectViteAnalyzerRejection(attempt)
  })
})
