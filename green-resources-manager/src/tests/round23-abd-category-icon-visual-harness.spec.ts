import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { runInNewContext } from 'node:vm'
import * as ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import { resolveRuntimeThemeIcon } from '../utils/themeRuntime'

const require = createRequire(import.meta.url)
const runner = require('../../scripts/round23-abd-category-icon-visual.cjs') as any
const categoryIconGenerator = require('../../scripts/generate-category-icons.cjs') as any

function replaceExactlyOneSourceFragment(source: string, before: string, after: string) {
  const pattern = new RegExp(
    before.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&').replace(/\n/gu, '\\r?\\n'),
    'gu',
  )
  const matches = Array.from(source.matchAll(pattern))
  expect(matches).toHaveLength(1)

  const match = matches[0]
  if (!match || match.index === undefined) throw new Error('expected unique source fragment index')
  const start = match.index
  const end = start + match[0].length
  const lineEnding = match[0].includes('\r\n') ? '\r\n' : '\n'
  const replacement = after.replace(/\r?\n/gu, lineEnding)
  const changed = source.slice(0, start) + replacement + source.slice(end)

  expect(changed).not.toBe(source)
  expect(changed.slice(0, start)).toBe(source.slice(0, start))
  expect(changed.slice(start + replacement.length)).toBe(source.slice(end))
  return changed
}

function fakeStat(options: { directory?: boolean; file?: boolean; link?: boolean; attributes?: number } = {}) {
  return {
    isDirectory: () => options.directory === true,
    isFile: () => options.file === true,
    isSymbolicLink: () => options.link === true,
    attributes: options.attributes ?? 0,
  }
}

// This virtual dependency contract never reads or qualifies the installed Node/Electron runtime.
function controlledRuntimeAnchors() {
  const root = resolve(tmpdir(), 'grm-abd-runtime-contract-only')
  const anchors = runner.SOURCE_RUNTIME_ANCHORS.map((anchor: { file: string }) => ({
    file: anchor.file, bytes: 3,
    sha256: 'BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD',
  })) as Array<{ file: string; bytes: number; sha256: string }>
  const nodes = new Map<string, ReturnType<typeof fakeStat>>()
  const contents = new Map<string, Buffer>()
  const reads: string[] = []
  function addDirectories(value: string) {
    for (let current = value; ; current = dirname(current)) {
      nodes.set(runner.pathKey(current), fakeStat({ directory: true }))
      if (dirname(current) === current) break
    }
  }
  addDirectories(root)
  for (const anchor of anchors) {
    const filePath = join(root, anchor.file)
    addDirectories(dirname(filePath))
    nodes.set(runner.pathKey(filePath), fakeStat({ file: true }))
    contents.set(runner.pathKey(filePath), Buffer.from('abc'))
  }
  const fsApi = {
    realpathSync(value: string) {
      if (runner.pathKey(value) !== runner.pathKey(root)) throw new Error('unexpected virtual realpath')
      return root
    },
    lstatSync(value: string) {
      const node = nodes.get(runner.pathKey(value))
      if (node) return node
      const error = new Error('missing virtual path') as NodeJS.ErrnoException
      error.code = 'ENOENT'
      throw error
    },
    readFileSync(value: string) {
      const content = contents.get(runner.pathKey(value))
      if (!content) throw new Error('unexpected virtual read')
      reads.push(value)
      return Buffer.from(content)
    },
  }
  return { root, anchors, nodes, contents, reads, fsApi }
}

function controlledCategoryAssetFixture(transform?: (file: string, contents: string) => string) {
  const root = resolve(tmpdir(), 'grm-category-asset-contract-only')
  const sourceInputs = new Map<string, string>([
    ['src/assets/icons/icon-data.json', readFileSync(join(runner.SOURCE_ROOT, 'src/assets/icons/icon-data.json'), 'utf8')],
    ['src/styles/themes/abd.css', readFileSync(join(runner.SOURCE_ROOT, 'src/styles/themes/abd.css'), 'utf8')],
  ])
  const generated = categoryIconGenerator.createCategoryIconOutputs({ root: runner.SOURCE_ROOT }) as Array<[string, string]>
  const contents = new Map<string, string>()
  const nodes = new Map<string, ReturnType<typeof fakeStat>>()
  const reads: string[] = []
  const writes: string[] = []

  function addDirectories(value: string) {
    for (let current = value; ; current = dirname(current)) {
      nodes.set(runner.pathKey(current), fakeStat({ directory: true }))
      if (dirname(current) === current) break
    }
  }

  addDirectories(root)
  for (const relative of ['src/assets/icons/icon-data.json', 'src/styles/themes/abd.css']) {
    const filePath = join(root, relative)
    addDirectories(dirname(filePath))
    nodes.set(runner.pathKey(filePath), fakeStat({ file: true }))
  }
  for (const [file, original] of generated) {
    if (!runner.CATEGORY_ASSET_FILES.includes(file)) continue
    const filePath = join(root, file)
    addDirectories(dirname(filePath))
    nodes.set(runner.pathKey(filePath), fakeStat({ file: true }))
    contents.set(runner.pathKey(filePath), transform ? transform(file, original) : original)
  }

  const fsApi = {
    realpathSync(value: string) {
      if (runner.pathKey(value) !== runner.pathKey(root)) throw new Error('unexpected virtual realpath')
      return root
    },
    lstatSync(value: string) {
      const stat = nodes.get(runner.pathKey(value))
      if (stat) return stat
      const error = new Error('missing virtual path') as NodeJS.ErrnoException
      error.code = 'ENOENT'
      throw error
    },
    existsSync(value: string) {
      const key = runner.pathKey(value)
      return sourceInputs.has(value.slice(root.length + 1).replace(/\\/gu, '/')) || contents.has(key)
    },
    readFileSync(value: string, encoding?: BufferEncoding) {
      const relative = value.slice(root.length + 1).replace(/\\/gu, '/')
      const input = sourceInputs.get(relative)
      if (input !== undefined) return encoding ? input : Buffer.from(input)
      const content = contents.get(runner.pathKey(value))
      if (content === undefined) throw new Error('unexpected virtual read')
      reads.push(value)
      return encoding ? content : Buffer.from(content)
    },
    writeFileSync(value: string) {
      writes.push(value)
      throw new Error('unexpected category asset write')
    },
  }
  return { root, contents, nodes, reads, writes, fsApi }
}

function fakeSessionFs(sessionRoot: string, options: { workspace?: ReturnType<typeof fakeStat>; target?: ReturnType<typeof fakeStat> | null } = {}) {
  const workspaceKey = runner.pathKey(runner.WORKSPACES_ROOT)
  const targetKey = runner.pathKey(sessionRoot)
  return {
    lstatSync: (value: string) => {
      const key = runner.pathKey(value)
      if (key === targetKey) {
        if (options.target === null || options.target === undefined) {
          const error = new Error('missing') as NodeJS.ErrnoException
          error.code = 'ENOENT'
          throw error
        }
        return options.target
      }
      if (key === workspaceKey && options.workspace) return options.workspace
      return fakeStat({ directory: true })
    },
  }
}

function rect(x: number, y: number, width: number, height: number) {
  return { x, y, width, height, top: y, right: x + width, bottom: y + height, left: x }
}

function resolveAtProductionOrigin(theme: 'a' | 'b' | 'd', key: string, size: number) {
  const existingBase = document.head.querySelector('base[href]')
  const originalHref = existingBase?.getAttribute('href')
  const base = existingBase ?? document.createElement('base')
  if (!existingBase) document.head.prepend(base)
  base.setAttribute('href', runner.APP_URL)
  try {
    return resolveRuntimeThemeIcon(theme, key, size)
  } finally {
    if (existingBase) {
      if (originalHref === null) existingBase.removeAttribute('href')
      else existingBase.setAttribute('href', originalHref as string)
    } else {
      base.remove()
    }
  }
}

function measurementFor(theme: 'a' | 'b' | 'd', key: string, size: number, route = '#/') {
  const resolved = resolveAtProductionOrigin(theme, key, size)
  const resolvedSize = resolved.logicalSize
  const variant = resolved.variant
  const box = rect(20, 80, resolvedSize, resolvedSize)
  return {
    routeHash: route,
    requestedLogicalSize: size,
    resolvedLogicalSize: resolvedSize,
    theme: { themeId: theme, dataTheme: theme, dataThemePack: theme },
    resolver: resolved,
    consumer: { name: 'real-category-navigation', selector: runner.HOME_CATEGORY_SELECTOR, ariaLabel: '资源类别', rect: rect(10, 70, 160, 42), boxShadow: 'none' },
    image: {
      srcAttribute: resolved.url,
      currentSrc: resolved.url,
      complete: true,
      naturalWidth: 24,
      naturalHeight: 24,
      rect: box,
      computed: { width: `${resolvedSize}px`, height: `${resolvedSize}px`, objectFit: 'contain', opacity: '1', filter: 'none', boxShadow: 'none' },
      viewBox: '0 0 24 24',
      loaded: true,
    },
    host: {
      dataThemePack: theme,
      dataLogicalSize: String(resolvedSize),
      dataIconVariant: variant,
      rect: box,
      computed: { width: `${resolvedSize}px`, height: `${resolvedSize}px`, objectFit: 'fill', opacity: '1', filter: 'none', boxShadow: 'none' },
    },
    container: { rect: rect(16, 76, Math.max(28, resolvedSize + 8), Math.max(28, resolvedSize + 8)), computed: { width: `${Math.max(28, resolvedSize + 8)}px`, height: `${Math.max(28, resolvedSize + 8)}px`, objectFit: 'fill', opacity: '1', filter: 'none', boxShadow: 'none' } },
    accessibility: { alt: '', ariaHidden: 'true', role: null, ariaLabel: '资源类别', decorative: true },
    viewport: { innerWidth: 1280, innerHeight: 900, devicePixelRatio: 1 },
    inViewport: true,
  }
}

function browserPageEnvironment(options: Record<string, any> = {}) {
  const href = options.href ?? runner.APP_ORIGIN + '/'
  let parsedUrl: URL
  try { parsedUrl = new URL(href) } catch (_) { parsedUrl = new URL(runner.APP_ORIGIN + '/') }
  const themeAttributes: Record<string, string | null> = { 'data-theme': 'd', 'data-theme-pack': 'd', ...(options.theme ?? {}) }
  const documentElement = Object.prototype.hasOwnProperty.call(options, 'documentElement')
    ? options.documentElement
    : { getAttribute: (name: string) => themeAttributes[name] ?? null }
  const moduleEntry = Object.prototype.hasOwnProperty.call(options, 'moduleEntry') ? options.moduleEntry : '/src/main.ts'
  const window = Object.prototype.hasOwnProperty.call(options, 'electronApi')
    ? { electronAPI: options.electronApi }
    : { electronAPI: {} }
  return {
    document: {
      documentElement,
      querySelector: () => moduleEntry === null ? null : { getAttribute: (name: string) => name === 'src' ? moduleEntry : null },
    },
    location: {
      href,
      origin: options.origin ?? parsedUrl.origin,
      protocol: options.protocol ?? parsedUrl.protocol,
      pathname: options.pathname ?? parsedUrl.pathname,
      hash: options.hash ?? parsedUrl.hash,
    },
    window,
    navigator: { userAgent: options.userAgent ?? 'Mozilla/5.0 Electron/29.0.0' },
    innerWidth: options.innerWidth ?? 1280,
    innerHeight: options.innerHeight ?? 900,
    devicePixelRatio: options.devicePixelRatio ?? 1,
  }
}

function evaluateBrowserPageProof(environment: Record<string, unknown>) {
  return runInNewContext(
    '(' + runner.browserPageProof.toString() + ')(globalThis,' + JSON.stringify(runner.APP_ORIGIN) + ')',
    { ...environment, URL },
  )
}

function evaluateSerializedBrowserPageProofObservation(environment: Record<string, unknown>, globals: Record<string, unknown> = {}) {
  return runInNewContext(
    runner.browserPageProofObservationExpression(),
    { ...environment, URL, ...globals },
  )
}

function runnerFunctionSource(name: string) {
  const runnerSource = readFileSync(resolve(process.cwd(), 'scripts/round23-abd-category-icon-visual.cjs'), 'utf8')
  const sourceFile = ts.createSourceFile('round23-abd-category-icon-visual.cjs', runnerSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const declarations = sourceFile.statements.filter((statement): statement is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === name)
  if (declarations.length !== 1) throw new Error('expected exactly one production runner function named ' + name)
  return declarations[0].getText(sourceFile)
}

async function executeProductionSerializedNavigation() {
  const moduleSpecifier = '/src/utils/themeRuntime.ts'
  const productionBrowserFunction = runnerFunctionSource('browserNavigationTargetInfo')
  const importExpression = "await import('/src/utils/themeRuntime.ts')"
  if ((productionBrowserFunction.match(/await import\('\/src\/utils\/themeRuntime\.ts'\)/gu) ?? []).length !== 1) {
    throw new Error('expected one same-origin theme runtime import boundary in the production browser function')
  }
  const browserFunctionWithMockedModuleBoundary = productionBrowserFunction.replace(
    importExpression,
    "await globalThis.__importSameOriginModule('/src/utils/themeRuntime.ts')",
  )
  const requestedSizes: number[] = []
  const actualIcon = resolveAtProductionOrigin('d', 'game', 18)
  const selector = '.controlled-production-navigation-target'
  const image = {
    currentSrc: actualIcon.url,
    getAttribute: (name: string) => name === 'src' ? actualIcon.url : null,
  }
  const button = {
    querySelectorAll: (value: string) => value === 'img.adaptive-theme-icon__asset' ? [image] : [],
    getBoundingClientRect: () => ({ x: 12, y: 24, width: 36, height: 36 }),
    getAttribute: (name: string) => name === 'aria-label' ? '游戏' : null,
  }
  const browserContext = {
    URL,
    location: { href: runner.APP_URL, hash: '#/' },
    document: {
      documentElement: { getAttribute: (name: string) => name === 'data-theme-pack' ? 'd' : null },
      querySelectorAll: (value: string) => value === selector ? [button] : [],
    },
    __importSameOriginModule: async (specifier: string) => {
      if (specifier !== moduleSpecifier) throw new Error('unexpected browser module request')
      return {
        resolveRuntimeThemeIcon: (theme: 'a' | 'b' | 'd', key: string, requestedSize: number) => {
          requestedSizes.push(requestedSize)
          return resolveAtProductionOrigin(theme, key, requestedSize)
        },
      }
    },
  }
  const browserTarget = runInNewContext('(' + browserFunctionWithMockedModuleBoundary + ')', browserContext) as (...args: unknown[]) => Promise<unknown>
  const runnerFunctions = ['dispatchMouseClick', 'waitFor', 'navigateByProductionIcon'].map(runnerFunctionSource).join('\n')
  const navigate = runInNewContext(
    '(() => {\n' + runnerFunctions + '\nreturn navigateByProductionIcon\n})()',
    { browserNavigationTargetInfo: browserTarget, evaluateFunction: runner.evaluateFunction },
  ) as (state: unknown, iconKey: string, targetSelector: string, expectedHash: string, requestedSize: number) => Promise<any>
  const state = {
    cdp: {
      evaluate: async (expression: string) => expression === 'location.hash'
        ? '#/'
        : await runInNewContext(expression, browserContext),
      send: async () => undefined,
    },
  }
  const info = await navigate(state, 'game', selector, '#/', 18)
  return { info, requestedSizes }
}

describe('round23 A/B/D category icon live runner — default and compile-only', () => {
  it('is disabled by default and refuses every implicit live or mixed mode', () => {
    expect(runner.parseInvocation([])).toMatchObject({ status: 'disabled', enabledByDefault: false })
    expect(runner.parseInvocation(['--run-live'])).toMatchObject({ status: 'refused' })
    expect(runner.parseInvocation(['--run-live', '--session-root', runner.SAMPLE_SESSION_ROOT, '--compile-only'])).toMatchObject({ status: 'refused' })
    expect(runner.parseInvocation(['--abd-category-icon-visual'])).toMatchObject({ status: 'refused' })
  })

  it('compile-only has a deterministic fingerprint and does not dispatch runtime dependencies', async () => {
    const run = vi.fn()
    const first = await runner.dispatchInvocation(['--compile-only'], { run })
    const second = await runner.dispatchInvocation(['--compile-only'], { run })
    expect(first.status).toBe('compile-only')
    expect(first.plan.fingerprint).toBe(second.plan.fingerprint)
    expect(first.plan.runTargets).toHaveLength(33)
    expect(first.plan.consumerCoverage.primaryConsumer).toMatchObject({ status: 'SOURCE_VERIFIED', logicalSize: 18, selector: runner.HOME_CATEGORY_SELECTOR })
    expect(first.plan.runtime.runtimeThisBatch).toContain('NOT VERIFIED')
    expect(first.plan.safety.defaultCall).toContain('no filesystem creation')
    expect(first.plan.ports.map((item: any) => item.port)).toEqual([5173, 49269])
    expect(run).not.toHaveBeenCalled()
  })

  it('stableJson emits parseable and deterministic canonical JSON for nested objects', () => {
    const value = { z: 1, nested: { b: 2, a: [3, { d: 4, c: 5 }] }, a: 6 }
    const serialized = runner.stableJson(value)
    expect(JSON.parse(serialized)).toEqual(value)
    expect(serialized).toBe(runner.stableJson({ a: 6, nested: { a: [3, { c: 5, d: 4 }], b: 2 }, z: 1 }))
  })

  it('executes the production serialized browser proof observation in a clean page-like context', () => {
    const result = evaluateSerializedBrowserPageProofObservation(browserPageEnvironment())
    expect(result.proof).toMatchObject({ ready: true, reason: null, origin: runner.APP_ORIGIN, protocol: 'http:', hash: '' })
    expect(runner.assertPageTargetProof(result.proof)).toBe(true)
    expect(result.observation).toMatchObject({
      documentElementPresent: true,
      electronApi: true,
      mainModuleLoaded: true,
      actualOrigin: runner.APP_ORIGIN,
      actualPathname: '/',
      originMatches: true,
      protocolMatches: true,
      pathnameMatches: true,
    })
  })

  it('executes the production navigation closure with requested and resolver-normalized sizes kept separate', async () => {
    const { info, requestedSizes } = await executeProductionSerializedNavigation()
    expect(requestedSizes).toEqual([18])
    expect(info).toMatchObject({
      requestedLogicalSize: 18,
      resolvedLogicalSize: 20,
      resolved: { themePack: 'd', iconKey: 'game', logicalSize: 20, variant: 'compact' },
    })
  })

  it('keeps serialized about and wrong-origin contexts finite and classifies them as identity mismatches', () => {
    const about = evaluateSerializedBrowserPageProofObservation(browserPageEnvironment({
      href: 'about:blank', origin: 'null', protocol: 'about:', pathname: 'blank', hash: '',
    }))
    const wrongOrigin = evaluateSerializedBrowserPageProofObservation(browserPageEnvironment({
      href: 'https://private.invalid/C:/Users/Fixture/page.js?token=secret',
    }))

    for (const result of [about, wrongOrigin]) {
      expect(result.proof).toEqual({ ready: false, reason: 'renderer-identity-unavailable' })
      expect(runner.classifyBrowserPageProof(result).category).toBe('renderer-identity-mismatch')
      expect(result.observation).toMatchObject({ documentElementPresent: true, electronApi: true })
    }

    const redacted = runner.makeRendererProofObservation({
      phase: 'renderer-proof',
      errorCategory: 'renderer-identity-mismatch',
      targets: [{ type: 'page', id: 'private-candidate', url: 'https://private.invalid/C:/Users/Fixture/page.js?token=secret' }],
      pageTargetUrl: 'https://private.invalid/C:/Users/Fixture/page.js?token=secret',
      browserObservation: wrongOrigin.observation,
      candidates: [{ target: { type: 'page', url: 'https://private.invalid/C:/Users/Fixture/page.js?token=secret' }, stage: 'renderer-proof', errorCategory: 'renderer-identity-mismatch' }],
    })
    expect(JSON.stringify(redacted)).not.toMatch(/private\.invalid|Fixture|page\.js|secret|token=/u)
    expect(JSON.stringify(redacted)).toMatch(/\[redacted-origin\]|\[redacted-path\]/u)
  })

  it('keeps missing document, module, and electronAPI classifications in the serialized page context', () => {
    const missingDocumentEnvironment: Record<string, any> = browserPageEnvironment()
    delete missingDocumentEnvironment.document
    const cases = [
      [evaluateSerializedBrowserPageProofObservation(missingDocumentEnvironment), 'document-not-ready', 'document-element-unavailable'],
      [evaluateSerializedBrowserPageProofObservation(browserPageEnvironment({ moduleEntry: null })), 'main-module-not-loaded', 'module-entry-unavailable'],
      [evaluateSerializedBrowserPageProofObservation(browserPageEnvironment({ electronApi: null })), 'electron-api-missing', 'electron-api-unavailable'],
    ] as const

    for (const [result, category, reason] of cases) {
      expect(result.proof).toEqual({ ready: false, reason })
      expect(runner.classifyBrowserPageProof(result).category).toBe(category)
      expect(JSON.stringify(result)).not.toMatch(/private|secret|page\.js|stack/u)
    }
  })

  it('sanitizes exceptions raised while executing the serialized expression without retaining URL, path, query, or stack', () => {
    const privateFailure = new TypeError('failed https://private.invalid/C:/Users/Fixture/page.js?token=secret')
    let thrown: unknown
    try {
      evaluateSerializedBrowserPageProofObservation(browserPageEnvironment(), {
        Number: { isFinite: () => { throw privateFailure } },
      })
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(TypeError)

    const error = thrown as Error
    const diagnostic = runner.formatRuntimeEvaluationException({
      exception: { className: error.name, description: error.stack },
      stackTrace: { callFrames: [{
        functionName: 'private/path/C:/Users/Fixture/page.js?token=secret',
        lineNumber: 4,
        columnNumber: 7,
        url: 'https://private.invalid/C:/Users/Fixture/page.js?token=secret',
      }] },
    })
    const serialized = JSON.stringify(diagnostic)
    expect(diagnostic.messageStatus).toBe('redacted')
    expect(diagnostic.callFrame.functionName).toBe('[redacted]')
    expect(serialized).not.toMatch(/private\.invalid|Fixture|page\.js|secret|token=|C:\\/u)
    expect(serialized).not.toContain(error.stack)
  })

  it('discovers per-surface minimal/illustrated cards and unchanged themed tree while keeping live UI unverified', () => {
    const plan = runner.createCompilePlan()
    expect(plan.consumerCoverage.primaryConsumer.logicalSize).toBe(18)
    expect(plan.consumerCoverage.primaryConsumer.countPerTheme).toBe(10)
    expect(plan.consumerCoverage.medium.sourceQualification.status).toBe('SEMANTICALLY_VERIFIED')
    expect(plan.consumerCoverage.medium.status).toBe('SOURCE_INVENTORY_READY_FOR_LATER_LIVE_RUN')
    expect(plan.consumerCoverage.medium.sourceInventoryReady).toBe(true)
    expect(plan.consumerCoverage.medium.liveAdmissionAllowed).toBe(false)
    expect(plan.consumerCoverage.medium.liveBlockers).toEqual(['SIDEBAR_SVG_LIVE_EVIDENCE_UNSUPPORTED'])
    expect(plan.consumerCoverage.medium.currentMediumThemedCategoryConsumers.map((consumer: any) => ({
      id: consumer.id,
      component: consumer.component,
      file: consumer.file,
      logicalSize: consumer.logicalSize,
      iconComponent: consumer.iconComponent,
      iconKeyResolver: consumer.iconKeyResolver,
      themePackProvider: consumer.themePackProvider,
      actionIconComponent: consumer.actionIconComponent,
    }))).toEqual([
      { id: 'CategoryCard', component: 'CategoryCard', file: 'src/components/category/center/CategoryCard.vue', logicalSize: 52, iconComponent: 'CategoryGlyph', iconKeyResolver: 'categoryGlyphKey', themePackProvider: null, actionIconComponent: 'AppIcon' },
      { id: 'CategoryRow', component: 'CategoryRow', file: 'src/components/category/center/CategoryRow.vue', logicalSize: 24, iconComponent: 'CategoryGlyph', iconKeyResolver: 'categoryGlyphKey', themePackProvider: null, actionIconComponent: 'AppIcon' },
      { id: 'MyCategoryTreeRow', component: 'MyCategoryTreeRow', file: 'src/components/category/center/MyCategoryTreeRow.vue', logicalSize: 24, iconComponent: 'AdaptiveThemeIcon', iconKeyResolver: 'resolveIconKey', themePackProvider: 'useThemePack', actionIconComponent: 'AppIcon' },
    ])
    expect(plan.consumerCoverage.medium.currentMediumThemedCategoryConsumers.every((consumer: any) => consumer.actionAppIconCount > 0)).toBe(true)
    expect(plan.categoryCenterLivePlan.consumerIds).toEqual(['CategoryCard', 'CategoryRow', 'MyCategoryTreeRow'])
    expect(plan.categoryCenterLivePlan.viewportWidths).toEqual([800, 1100, 1440])
    expect(plan.categoryCenterLivePlan.requestedLogicalSizes).toEqual([18, 24, 52])
    expect(plan.categoryCenterLivePlan.actualLogicalSizes).toEqual([18, 24, 52])
    expect(plan.categoryCenterLivePlan.homeNavigationConsumer).toMatchObject({ logicalSize: 18, requestedLogicalSize: 18, resolvedLogicalSize: 18 })
    expect(plan.categoryCenterLivePlan.usesProductionPageDom).toBe(true)
    expect(plan.categoryCenterLivePlan.syntheticIconPageAllowed).toBe(false)
    expect(plan.runTargets.filter((target: any) => target.kind === 'medium-probe').map((target: any) => target.consumerIds)).toEqual([
      ['CategoryCard', 'CategoryRow', 'MyCategoryTreeRow'],
      ['CategoryCard', 'CategoryRow', 'MyCategoryTreeRow'],
      ['CategoryCard', 'CategoryRow', 'MyCategoryTreeRow'],
    ])
    expect(plan.consumerCoverage.liveUiStatus).toBe('NOT VERIFIED')
    expect(plan.consumerCoverage.fullVisualAcceptanceAllowed).toBe(false)
    expect(plan.runtime.syncOwnedRuntime).toBe(false)
    expect(runner.parseInvocation([runner.RUN_FLAG, runner.SESSION_ROOT_FLAG, runner.SAMPLE_SESSION_ROOT])).toMatchObject({
      status: 'refused', reason: expect.stringContaining('SIDEBAR_SVG_LIVE_EVIDENCE_UNSUPPORTED'),
    })
  })

  it('blocks missing, undersized, wrong-provider, ungated, duplicate-owner, or malformed consumers', () => {
    const sourceTexts = runner.readCategoryConsumerSourceTexts()
    const analyze = (sources: Record<string, string | null>) => runner.analyzeCategoryCenterConsumerInventory({ sourceTexts: sources })
    const cardFile = 'src/components/category/center/CategoryCard.vue'
    const rowFile = 'src/components/category/center/CategoryRow.vue'

    const missing = { ...sourceTexts }
    missing[rowFile] = null
    const missingInventory = analyze(missing)
    expect(missingInventory.sourceInventoryReady).toBe(false)
    expect(missingInventory.liveAdmissionAllowed).toBe(false)
    expect(missingInventory.consumers.find((consumer: any) => consumer.id === 'CategoryRow').issues).toContain('CONSUMER_SOURCE_MISSING')

    const undersized = { ...sourceTexts, [cardFile]: sourceTexts[cardFile].replace(':size="52"', ':size="20"') }
    const undersizedInventory = analyze(undersized)
    expect(undersizedInventory.sourceInventoryReady).toBe(false)
    expect(undersizedInventory.liveAdmissionAllowed).toBe(false)
    expect(undersizedInventory.consumers.find((consumer: any) => consumer.id === 'CategoryCard').issues).toContain('LOGICAL_SIZE_BELOW_MEDIUM_MINIMUM')

    const appIconFallback = { ...sourceTexts, [cardFile]: sourceTexts[cardFile].replace('<CategoryGlyph :name=', '<AppIcon :name=') }
    const appIconInventory = analyze(appIconFallback)
    expect(appIconInventory.sourceInventoryReady).toBe(false)
    expect(appIconInventory.liveAdmissionAllowed).toBe(false)
    expect(appIconInventory.consumers.find((consumer: any) => consumer.id === 'CategoryCard').issues).toContain('APP_ICON_USED_FOR_CATEGORY_IDENTITY')

    const missingThemePack = { ...sourceTexts, [rowFile]: sourceTexts[rowFile].replace('const cardStyle = useCategoryCardStyle()', 'const cardStyle = missingCardStyle()') }
    const unthemedInventory = analyze(missingThemePack)
    expect(unthemedInventory.sourceInventoryReady).toBe(false)
    expect(unthemedInventory.liveAdmissionAllowed).toBe(false)
    expect(unthemedInventory.consumers.find((consumer: any) => consumer.id === 'CategoryRow').issues).toContain('CARD_STYLE_OWNER_MISSING_OR_DUPLICATE')

    const duplicateOwner = { ...sourceTexts, [cardFile]: sourceTexts[cardFile].replace('const cardStyle = useCategoryCardStyle()', 'const cardStyle = useCategoryCardStyle()\nconst cardStyle = useCategoryCardStyle()') }
    const duplicateInventory = analyze(duplicateOwner)
    expect(duplicateInventory.sourceInventoryReady).toBe(false)
    expect(duplicateInventory.liveAdmissionAllowed).toBe(false)
    expect(duplicateInventory.consumers.find((consumer: any) => consumer.id === 'CategoryCard').issues).toContain('CARD_STYLE_OWNER_MISSING_OR_DUPLICATE')

    const malformed = { ...sourceTexts, [rowFile]: sourceTexts[rowFile] + '\n<style>' }
    const malformedInventory = analyze(malformed)
    expect(malformedInventory.sourceInventoryReady).toBe(false)
    expect(malformedInventory.liveAdmissionAllowed).toBe(false)
    expect(malformedInventory.consumers.find((consumer: any) => consumer.id === 'CategoryRow').issues).toContain('CONSUMER_SFC_PARSE_FAILED')

    for (const file of [runner.HOME_SOURCE_FILES.categoryGlyph, runner.HOME_SOURCE_FILES.categoryGlyphMap, runner.HOME_SOURCE_FILES.categoryArtwork]) {
      const missingProvider = analyze({ ...sourceTexts, [file]: null })
      expect(missingProvider.blockers).toContainEqual({ code: 'CATEGORY_PRESENTATION_PROVIDER_INVALID', file })
    }
    const ungated = analyze({ ...sourceTexts, [cardFile]: sourceTexts[cardFile].replace(`v-if="cardStyle === 'illustrated' && category.kind === 'system'"`, 'v-if="true"') })
    expect(ungated.consumers.find((consumer: any) => consumer.id === 'CategoryCard').issues).toContain('ILLUSTRATION_BRANCH_NOT_GATED')
    const duplicatePresentation = analyze({ ...sourceTexts, [cardFile]: sourceTexts[cardFile].replace('v-else class="category-card-icon"', 'v-if="true" class="category-card-icon"') })
    expect(duplicatePresentation.consumers.find((consumer: any) => consumer.id === 'CategoryCard').issues).toContain('MINIMAL_BRANCH_NOT_EXCLUSIVE')
    const separatedBranch = analyze({ ...sourceTexts, [cardFile]: sourceTexts[cardFile].replace('<span v-else class="category-card-icon">', '<div v-if="true" /><span v-else class="category-card-icon">') })
    expect(separatedBranch.sourceInventoryReady).toBe(false)
    expect(separatedBranch.consumers.find((consumer: any) => consumer.id === 'CategoryCard').issues).toContain('MINIMAL_BRANCH_NOT_EXCLUSIVE')
    const obsoleteSize = analyze({ ...sourceTexts, [cardFile]: sourceTexts[cardFile].replace(':size="52"', ':size="28"') })
    expect(obsoleteSize.sourceInventoryReady).toBe(false)
    expect(obsoleteSize.consumers.find((consumer: any) => consumer.id === 'CategoryCard').issues).toContain('LOGICAL_SIZE_DIFFERS_FROM_R4_CONSUMER')



    const bubblingImage = analyze({ ...sourceTexts, [cardFile]: sourceTexts[cardFile].replace('@click.stop="emit(\'enter\')"', '@click="emit(\'enter\')"') })
    expect(bubblingImage.sourceInventoryReady).toBe(false)
    expect(bubblingImage.consumers.find((consumer: any) => consumer.id === 'CategoryCard').issues).toContain('ILLUSTRATION_ENTRY_BUTTON_INVALID')

    const styleOnly = { ...sourceTexts, [cardFile]: sourceTexts[cardFile].replace('</style>', '.unrelated-source-contract { color: inherit; }\n</style>') }
    const styleInventory = analyze(styleOnly)
    expect(styleInventory.sourceInventoryReady).toBe(true)
    expect(styleInventory.liveAdmissionAllowed).toBe(false)
  })

  it('qualifies the keyed system drag tile and rejects detached or unrelated loop ownership', () => {
    const sources = runner.readCategoryConsumerSourceTexts()
    const file = runner.HOME_SOURCE_FILES.categoryPage
    const analyze = (text: string) => runner.analyzeCategoryCenterConsumerInventory({ sourceTexts: { ...sources, [file]: text } })
    expect(analyze(sources[file]).sourceInventoryReady).toBe(true)
    for (const [before, after, code] of [
      ['v-for="cat in filteredSystem"', 'v-for="cat in filteredCustom"', 'CATEGORY_PAGE_CONSUMER_LOOP_INVALID:CategoryCard'],
      ['class="system-category-tile"', 'class="unrelated-tile"', 'CATEGORY_PAGE_SYSTEM_TILE_OWNER_INVALID'],
      [':data-system-category-id="cat.id"', ':data-system-category-id="other.id"', 'CATEGORY_PAGE_SYSTEM_TILE_OWNER_INVALID'],
      ['<CategoryCard', '<CategoryCard v-for="cat in filteredSystem"', 'CATEGORY_PAGE_SYSTEM_TILE_OWNER_INVALID'],
    ]) {
      expect(sources[file]).toContain(before)
      const result = analyze(sources[file].replace(before, after))
      expect(result.sourceInventoryReady).toBe(false)
      expect(result.liveAdmissionAllowed).toBe(false)
      expect(result.blockers).toContainEqual({ code, file })
    }
  })

  it('qualifies only the current AppNavMenu 18px category list from SFC and TypeScript semantics', () => {
    const sourceTexts = runner.readCategoryConsumerSourceTexts()
    const navFile = runner.HOME_SOURCE_FILES.navigation
    const navSource = sourceTexts[navFile]
    const appFile = runner.HOME_SOURCE_FILES.app
    const appSource = sourceTexts[appFile]
    const current = runner.inspectPrimaryCategoryNavigation(sourceTexts)
    expect(current).toMatchObject({
      id: 'AppNavMenu',
      status: 'SOURCE_VERIFIED',
      selector: runner.HOME_CATEGORY_SELECTOR,
      logicalSize: 18,
      iconComponent: 'SidebarThemeIcon',
      iconLocalName: 'AdaptiveThemeIcon',
      renderKind: 'inline-svg',
      iconThemeProvider: 'themeId',
      categoryListOwner: 'resourceChildren',
    })

    const styleOnly = { ...sourceTexts, [navFile]: navSource.replace('</style>', '.unrelated-source-contract { color: inherit; }\n</style>') }
    expect(runner.inspectPrimaryCategoryNavigation(styleOnly)).toMatchObject({ status: 'SOURCE_VERIFIED', logicalSize: 18, selector: runner.HOME_CATEGORY_SELECTOR })

    const oldSubmenu = { ...sourceTexts, [navFile]: navSource.replace('grm-desktop-navigation__category-items', 'grm-desktop-navigation__submenu-item') + '\n<!-- SOURCE_VERIFIED -->' }
    const oldSubmenuResult = runner.inspectPrimaryCategoryNavigation(oldSubmenu)
    expect(oldSubmenuResult.status).toBe('BLOCKED')
    expect(oldSubmenuResult.issues).toContain('HOME_CATEGORY_LIST_MISSING')
    expect(() => runner.buildVisualMatrix({ ...oldSubmenuResult, status: 'SOURCE_VERIFIED', issues: [] }, oldSubmenu)).toThrow(/current AST-verified/u)
    const forgedInventory = runner.analyzeCategoryCenterConsumerInventory({ sourceTexts: oldSubmenu, primaryConsumer: { ...current, status: 'SOURCE_VERIFIED', issues: [] } })
    expect(forgedInventory.sourceInventoryReady).toBe(false)
    expect(forgedInventory.liveAdmissionAllowed).toBe(false)

    const oldRailSource = navSource.replace('id="app-resource-category-panel"', 'id="app-primary-navigation"')
    expect(oldRailSource).not.toBe(navSource)
    const oldRail = { ...sourceTexts, [navFile]: oldRailSource }
    expect(runner.inspectPrimaryCategoryNavigation(oldRail).issues).toContain('HOME_CATEGORY_PANEL_MISSING')

    const categoryAsideId = 'id="app-resource-category-panel"'
    const categoryAsideIdIndex = navSource.indexOf(categoryAsideId)
    const categoryAsideStart = navSource.lastIndexOf('<aside', categoryAsideIdIndex)
    const categoryAsideEnd = navSource.indexOf('</aside>', categoryAsideIdIndex)
    const categoryListOpening = '<ul class="grm-desktop-navigation__category-items" aria-label="资源分类">'
    const categoryListStart = navSource.indexOf(categoryListOpening, categoryAsideIdIndex)
    const categoryListClosing = '</ul>'
    const categoryListClose = navSource.indexOf(categoryListClosing, categoryListStart)
    expect(categoryAsideIdIndex).toBeGreaterThanOrEqual(0)
    expect(categoryAsideStart).toBeGreaterThanOrEqual(0)
    expect(categoryAsideEnd).toBeGreaterThan(categoryAsideIdIndex)
    expect(categoryListStart).toBeGreaterThan(categoryAsideIdIndex)
    expect(categoryListStart).toBeLessThan(categoryAsideEnd)
    expect(categoryListClose).toBeGreaterThan(categoryListStart)
    expect(categoryListClose).toBeLessThan(categoryAsideEnd)
    const categoryListEnd = categoryListClose + categoryListClosing.length
    const categoryListSource = navSource.slice(categoryListStart, categoryListEnd)
    expect(categoryListSource).toContain('v-for="child in resourceChildren"')
    const categoryIconProvider = '<AdaptiveThemeIcon :name="child.icon" :theme-id="themeId" decorative size="18" />'
    const fakeCategoryIconProvider = '<AppIcon :name="child.icon" :theme-id="themeId" decorative size="18" />'
    expect(categoryListSource.split(categoryIconProvider).length - 1).toBe(1)
    const fakeProviderCategoryList = categoryListSource.replace(categoryIconProvider, fakeCategoryIconProvider)
    expect(fakeProviderCategoryList).not.toBe(categoryListSource)
    expect(fakeProviderCategoryList).toContain(fakeCategoryIconProvider)
    expect(fakeProviderCategoryList).not.toContain(categoryIconProvider)
    const fakeProviderSource = navSource.slice(0, categoryListStart) + fakeProviderCategoryList + navSource.slice(categoryListEnd)
    const fakeProvider = { ...sourceTexts, [navFile]: fakeProviderSource }
    expect(runner.inspectPrimaryCategoryNavigation(fakeProvider).issues).toContain('HOME_ICON_PROVIDER_MISSING')

    const wrongAppSidebarTheme = {
      ...sourceTexts,
      [appFile]: replaceExactlyOneSourceFragment(
        appSource,
        '          :theme-id="themePackId"\n          :logo-icon',
        '          :theme-id="otherTheme"\n          :logo-icon',
      ),
    }
    expect(runner.inspectPrimaryCategoryNavigation(wrongAppSidebarTheme).issues).toContain('APP_SIDEBAR_THEME_PROVIDER_INVALID')

    const duplicateAppSidebarRegistration = {
      ...sourceTexts,
      [appFile]: replaceExactlyOneSourceFragment(appSource, '    AppSidebar,\n', '    AppSidebar,\n    AppSidebar,\n'),
    }
    expect(runner.inspectPrimaryCategoryNavigation(duplicateAppSidebarRegistration).issues).toContain('APP_SIDEBAR_COMPONENT_REGISTRATION_INVALID')

    const wrongSizeCategoryIconProvider = '<AdaptiveThemeIcon :name="child.icon" :theme-id="themeId" decorative size="20" />'
    const wrongSizeCategoryList = categoryListSource.replace(categoryIconProvider, wrongSizeCategoryIconProvider)
    expect(wrongSizeCategoryList).not.toBe(categoryListSource)
    expect(wrongSizeCategoryList).toContain(wrongSizeCategoryIconProvider)
    expect(wrongSizeCategoryList).not.toContain(categoryIconProvider)
    const wrongSizeSource = navSource.slice(0, categoryListStart) + wrongSizeCategoryList + navSource.slice(categoryListEnd)
    const wrongSize = { ...sourceTexts, [navFile]: wrongSizeSource }
    expect(runner.inspectPrimaryCategoryNavigation(wrongSize).issues).toContain('HOME_ICON_LOGICAL_SIZE_MISMATCH')

    const duplicateOwner = { ...sourceTexts, [navFile]: navSource.replace('</script>', '\nconst resourceChildren = computed(() => [])\n</script>') }
    expect(runner.inspectPrimaryCategoryNavigation(duplicateOwner).issues).toContain('HOME_CATEGORY_SOURCE_OWNER_MISSING_OR_DUPLICATE')

    const duplicateList = { ...sourceTexts, [navFile]: navSource.replace('</aside>', '<ul class="grm-desktop-navigation__category-items"></ul>\n</aside>') }
    expect(runner.inspectPrimaryCategoryNavigation(duplicateList).issues).toContain('DUPLICATE_HOME_CATEGORY_LIST')

    const detachedButton = { ...sourceTexts, [navFile]: navSource.replace(/(<li\s+v-for="child in resourceChildren"[\s\S]*?>)([\s\S]*?)(<\/li>)/u, '$1</li>$2') }
    expect(runner.inspectPrimaryCategoryNavigation(detachedButton).issues).toContain('HOME_CATEGORY_ITEM_OUTSIDE_LIST_OWNER')

    const missing = { ...sourceTexts, [navFile]: null }
    expect(runner.inspectPrimaryCategoryNavigation(missing).issues).toContain('HOME_NAV_SOURCE_MISSING_OR_UNREADABLE')
    const malformed = { ...sourceTexts, [navFile]: navSource + '\n<style>' }
    expect(runner.inspectPrimaryCategoryNavigation(malformed).issues).toContain('HOME_NAV_SFC_PARSE_FAILED')
    expect(() => runner.readSourceFileText(runner.SOURCE_ROOT, '../package.json')).toThrow(/escapes the approved source root/u)
  })

  it('retains Category Center AdaptiveThemeIcon input-to-URL bindings and reports the actual failing source file', () => {
    const sourceTexts = runner.readCategoryConsumerSourceTexts()
    const iconFile = runner.HOME_SOURCE_FILES.icon
    const runtimeFile = runner.HOME_SOURCE_FILES.iconRuntime
    const logicalVariantFile = runner.HOME_SOURCE_FILES.logicalIconVariant
    expect(runner.inspectPrimaryCategoryNavigation(sourceTexts).status).toBe('SOURCE_VERIFIED')

    const detachedResolver = {
      ...sourceTexts,
      [iconFile]: sourceTexts[iconFile].replace(
        'const asset = computed(() => resolveRuntimeThemeIcon(props.themeId, props.name, props.size))',
        'const resolverCandidate = resolveRuntimeThemeIcon(props.themeId, props.name, props.size)\nconst asset = computed(() => ({ url: \'/fake.svg\' }))',
      ),
    }
    expect(runner.analyzeCategoryCenterConsumerInventory({ sourceTexts: detachedResolver }).blockers).toContainEqual({
      code: 'ICON_RUNTIME_RESOLVER_PROVIDER_INVALID', file: iconFile,
    })

    const wrongSelectionSize = {
      ...sourceTexts,
      [iconFile]: sourceTexts[iconFile].replace(
        'const selection = useLogicalIconVariant(() => props.themeId, () => props.size)',
        'const selection = useLogicalIconVariant(() => props.themeId, () => 24)',
      ),
    }
    expect(runner.analyzeCategoryCenterConsumerInventory({ sourceTexts: wrongSelectionSize }).blockers).toContainEqual({
      code: 'ICON_PROVIDER_LOGICAL_SELECTION_INPUT_INVALID', file: iconFile,
    })

    const wrongComposableDataflow = {
      ...sourceTexts,
      [logicalVariantFile]: sourceTexts[logicalVariantFile].replace(
        'resolveLogicalIconSelection(readSource(themeId), readSource(requestedSize))',
        'resolveLogicalIconSelection(\'a\', 20)',
      ),
    }
    expect(runner.analyzeCategoryCenterConsumerInventory({ sourceTexts: wrongComposableDataflow }).blockers).toContainEqual({
      code: 'LOGICAL_ICON_SELECTION_DATAFLOW_INVALID', file: logicalVariantFile,
    })

    const fabricatedRuntimeUrl = {
      ...sourceTexts,
      [runtimeFile]: sourceTexts[runtimeFile].replace('url: appUrl(path)', "url: '/fake.svg'"),
    }
    expect(runner.analyzeCategoryCenterConsumerInventory({ sourceTexts: fabricatedRuntimeUrl }).blockers).toContainEqual({
      code: 'ICON_RUNTIME_RESOLVER_SEMANTICS_INVALID', file: runtimeFile,
    })

    const malformedIcon = { ...sourceTexts, [iconFile]: sourceTexts[iconFile] + '\n<style>' }
    expect(runner.inspectPrimaryCategoryNavigation(malformedIcon).status).toBe('SOURCE_VERIFIED')
    const malformedInventory = runner.analyzeCategoryCenterConsumerInventory({ sourceTexts: malformedIcon })
    expect(malformedInventory.blockers).toContainEqual({ code: 'ICON_PROVIDER_SFC_PARSE_FAILED', file: iconFile })
  })

  it('follows the imported SidebarThemeIcon alias rather than a retired component tag name', () => {
    const sources = runner.readCategoryConsumerSourceTexts()
    const file = runner.HOME_SOURCE_FILES.navigation
    const renamed = { ...sources, [file]: sources[file].replaceAll('AdaptiveThemeIcon', 'NavigationGlyph') }
    expect(runner.inspectPrimaryCategoryNavigation(renamed)).toMatchObject({ status: 'SOURCE_VERIFIED', iconComponent: 'SidebarThemeIcon', iconLocalName: 'NavigationGlyph' })
    const retired = { ...sources, [file]: sources[file].replace("'../theme-icons/SidebarThemeIcon.vue'", "'../theme-icons/AdaptiveThemeIcon.vue'") }
    expect(runner.inspectPrimaryCategoryNavigation(retired).issues).toContain('HOME_SIDEBAR_THEME_ICON_IMPORT_MISSING_OR_DUPLICATE')
    const unowned = { ...sources, [file]: sources[file].replace("'../theme-icons/SidebarThemeIcon.vue'", "'../../fake/theme-icons/SidebarThemeIcon.vue'") }
    expect(runner.inspectPrimaryCategoryNavigation(unowned).issues).toContain('HOME_SIDEBAR_THEME_ICON_IMPORT_MISSING_OR_DUPLICATE')
  })

  it.each([
    ['selection input', 'sidebarIcon', '() => props.size', '() => 24', 'SIDEBAR_ICON_LOGICAL_SELECTION_INPUT_INVALID'],
    ['theme path input', 'sidebarIcon', 'sidebarIconPaths(key.value, selection.value.themePack)', "sidebarIconPaths(key.value, 'a')", 'SIDEBAR_ICON_PATH_DATAFLOW_INVALID'],
    ['name input', 'sidebarIcon', 'resolveIconKey(props.name)', "resolveIconKey('home')", 'SIDEBAR_ICON_KEY_DATAFLOW_INVALID'],
    ['size binding', 'sidebarIcon', ':width="selection.logicalSize"', ':width="300"', 'SIDEBAR_ICON_GEOMETRY_BINDING_INVALID'],
    ['theme binding', 'sidebarIcon', ':data-theme-pack="selection.themePack"', ':data-theme-pack="otherTheme"', 'SIDEBAR_CATEGORY_DELEGATION_INVALID'],
    ['viewBox', 'sidebarIcon', 'viewBox="0 0 24 24"', 'viewBox="0 0 300 300"', 'SIDEBAR_ICON_INLINE_SVG_OWNER_INVALID'],
    ['external image', 'sidebarIcon', '<path v-for=', '<image href="/fake.svg" /><path v-for=', 'SIDEBAR_ICON_INLINE_SVG_OWNER_INVALID'],
    ['path binding', 'sidebarIcon', ':d="path"', ':d="fakePath"', 'SIDEBAR_ICON_PATH_DOM_BINDING_INVALID'],
    ['decorative binding', 'sidebarIcon', ':aria-hidden="hidden ? \'true\' : undefined"', ':aria-hidden="false"', 'SIDEBAR_ICON_ACCESSIBILITY_BINDING_INVALID'],
    ['decorative input', 'sidebarIcon', 'props.decorative || !label.value', '!label.value', 'SIDEBAR_ICON_ACCESSIBILITY_DATAFLOW_INVALID'],
    ['theme stroke', 'sidebarIcon', "selection.themePack === 'b' ? 1.8 : 1.7", '1.7', 'SIDEBAR_ICON_THEME_STYLE_BINDING_INVALID'],
    ['fallback size', 'sidebarIcon', ':size="selection.logicalSize"', ':size="300"', 'SIDEBAR_ICON_FALLBACK_OWNER_INVALID'],
    ['category size', 'sidebarIcon', ':size="resolveIconSize(size)"', ':size="300"', 'SIDEBAR_CATEGORY_DELEGATION_INVALID'],
    ['category guard', 'sidebarIcon', 'v-if="isCategoryIcon(key)"', 'v-if="true"', 'SIDEBAR_CATEGORY_DELEGATION_INVALID'],
    ['missing key', 'sidebarGeometry', '  folder:', '  unknown:', 'SIDEBAR_GEOMETRY_KEY_PATH_INVENTORY_INVALID'],
    ['empty paths', 'sidebarGeometry', "'chevron-right': ['m9 6 6 6-6 6']", "'chevron-right': []", 'SIDEBAR_GEOMETRY_KEY_PATH_INVENTORY_INVALID'],
    ['unowned lookup', 'sidebarGeometry', 'SIDEBAR_ICON_PATHS[key]', 'externalPaths[key]', 'SIDEBAR_GEOMETRY_THEME_DATAFLOW_INVALID'],
    ['wrong theme variant', 'sidebarGeometry', "theme === 'b' && key === 'folder'", "theme === 'a' && key === 'folder'", 'SIDEBAR_GEOMETRY_THEME_DATAFLOW_INVALID'],
    ['unguarded membership', 'sidebarGeometry', 'Object.prototype.hasOwnProperty.call(SIDEBAR_ICON_PATHS, key)', 'true', 'SIDEBAR_GEOMETRY_MEMBERSHIP_OWNER_INVALID'],
  ])('blocks detached SVG %s and attributes the actual source file', (_label, owner, before, after, issue) => {
    const sources = runner.readCategoryConsumerSourceTexts()
    const file = runner.HOME_SOURCE_FILES[owner]
    expect(sources[file]).toContain(before)
    const changed = { ...sources, [file]: sources[file].replace(before, after) }
    expect(changed[file]).not.toBe(sources[file])
    const result = runner.inspectPrimaryCategoryNavigation(changed)
    expect(result.status).toBe('BLOCKED')
    expect(result.issues).toContain(issue)
    expect(result.issueSources[issue]).toBe(file)
    expect(runner.analyzeCategoryCenterConsumerInventory({ sourceTexts: changed }).sourceInventoryReady).toBe(false)
  })

  it.each([
    ['icon', 'isCategoryIcon(resolveIconKey(props.name))', 'true', 'ICON_CATEGORY_DELEGATION_INVALID'],
    ['icon', ':size="renderSize"', ':size="300"', 'ICON_CATEGORY_DELEGATION_INVALID'],
    ['iconRegistry', "resolveIconSize(size) < 24", "resolveIconSize(size) < 20", 'CATEGORY_REGISTRY_DATAFLOW_INVALID'],
    ['iconRegistry', '!compact || !node.standardOnly', 'true', 'CATEGORY_NODE_SELECTION_INVALID'],
    ['iconRegistry', "'var(--color-accent, currentColor)'", "'red'", 'CATEGORY_NODE_SELECTION_INVALID'],
    ['iconRegistry', 'deepFreeze(\n  Object.fromEntries(Object.entries(RAW_ICONS))', 'deepFreeze(\n  Object.fromEntries(Object.entries(externalIcons))', 'CATEGORY_REGISTRY_DATAFLOW_INVALID'],
    ['appIcon', 'resolveIconKey(props.name)', 'resolveIconKey("game")', 'CATEGORY_VNODE_INPUT_INVALID'],
    ['appIcon', 'getCategoryIconNodes(resolvedKey.value, renderSize, props.themed)', 'getCategoryIconNodes("game", renderSize, props.themed)', 'CATEGORY_VNODE_RENDERER_INVALID'],
    ['appIcon', 'h(node.tag, { ...node.attrs }', 'h(node.tag, { innerHTML: "untrusted" }', 'CATEGORY_VNODE_RENDERER_INVALID'],
  ])('rejects shared category source-chain mutation in %s', (owner, before, after, code) => {
    const sources = runner.readCategoryConsumerSourceTexts()
    const file = runner.HOME_SOURCE_FILES[owner]
    expect(sources[file].replace(/\r\n/gu, '\n')).toContain(before)
    const changedSource = before.includes('\n')
      ? replaceExactlyOneSourceFragment(sources[file], before, after)
      : sources[file].replace(before, after)
    const changed = { ...sources, [file]: changedSource }
    const inventory = runner.analyzeCategoryCenterConsumerInventory({ sourceTexts: changed })
    expect(inventory.sourceInventoryReady).toBe(false)
    expect(inventory.liveAdmissionAllowed).toBe(false)
    expect(inventory.blockers).toContainEqual({ code, file })
  })

  it('rejects missing, extra, and unsafe category registry data without digest pins', () => {
    const sources = runner.readCategoryConsumerSourceTexts()
    const file = runner.HOME_SOURCE_FILES.iconData
    for (const mutate of [
      (data: any) => { delete data.icons.game },
      (data: any) => { data.icons.home.categoryOptical = true },
      (data: any) => { data.icons.game.nodes[0].tag = 'image' },
      (data: any) => { data.icons.game.nodes[0].attrs.href = 'https://outside.invalid/private' },
    ]) {
      const data = JSON.parse(sources[file])
      mutate(data)
      const inventory = runner.analyzeCategoryCenterConsumerInventory({ sourceTexts: { ...sources, [file]: JSON.stringify(data) } })
      expect(inventory.sourceInventoryReady).toBe(false)
      expect(inventory.blockers).toContainEqual({ code: 'CATEGORY_DATA_INVENTORY_INVALID', file })
    }
    for (const owner of ['appIcon', 'iconRegistry', 'iconData']) {
      expect(runner.analyzeCategoryCenterConsumerInventory({ sourceTexts: { ...sources, [runner.HOME_SOURCE_FILES[owner]]: null } }).sourceInventoryReady).toBe(false)
    }
  })

  it('rejects legacy URL evidence for every shared category at both Category Center sizes', () => {
    for (const theme of ['a', 'b', 'd'] as const) for (const key of runner.CATEGORY_KEYS) for (const size of [24, 32]) {
      const cell = { theme, key, route: '#/category-center', logicalSize: size, requestedLogicalSize: size, resolvedLogicalSize: size }
      expect(() => runner.assertCellMeasurement(cell, measurementFor(theme, key, size, '#/category-center'))).toThrow(/SIDEBAR_SVG_LIVE_EVIDENCE_UNSUPPORTED/u)
      expect(() => runner.assertLiveCaptureRecord({ cell })).toThrow(/SIDEBAR_SVG_LIVE_EVIDENCE_UNSUPPORTED/u)
    }
  })

  it('requires both inline SVG source files and tolerates unrelated style changes', () => {
    const sources = runner.readCategoryConsumerSourceTexts()
    for (const owner of ['sidebarIcon', 'sidebarGeometry']) {
      const file = runner.HOME_SOURCE_FILES[owner]
      expect(runner.inspectPrimaryCategoryNavigation({ ...sources, [file]: null }).status).toBe('BLOCKED')
      const malformed = owner === 'sidebarIcon' ? sources[file] + '\n<style>' : sources[file] + '\nfunction broken('
      expect(runner.inspectPrimaryCategoryNavigation({ ...sources, [file]: malformed }).status).toBe('BLOCKED')
    }
    const file = runner.HOME_SOURCE_FILES.sidebarIcon
    const restyled = { ...sources, [file]: sources[file].replace('</style>', '.unrelated { color: inherit; }\n</style>') }
    expect(runner.inspectPrimaryCategoryNavigation(restyled).status).toBe('SOURCE_VERIFIED')
  })

  it('refuses the obsolete raster live lane before dispatching any runtime dependency', async () => {
    const plan = runner.createCompilePlan()
    expect(runner.validateCompilePlan(plan)).toBe(true)
    expect(() => runner.assertLivePlanAdmission(plan)).toThrow(/SIDEBAR_SVG_LIVE_EVIDENCE_UNSUPPORTED/u)
    const run = vi.fn()
    const result = await runner.dispatchInvocation([runner.RUN_FLAG, runner.SESSION_ROOT_FLAG, runner.SAMPLE_SESSION_ROOT], { run })
    expect(result).toMatchObject({ status: 'refused', reason: expect.stringContaining('SIDEBAR_SVG_LIVE_EVIDENCE_UNSUPPORTED') })
    expect(run).not.toHaveBeenCalled()
  })

  it('blocks live admission when the runtime consumer list differs from source inventory', () => {
    const plan = JSON.parse(JSON.stringify(runner.createCompilePlan()))
    plan.categoryCenterLivePlan.consumerIds.pop()
    expect(() => runner.assertLivePlanAdmission(plan)).toThrow(/inventory and live plan differ/u)

    const runtimeMismatch = JSON.parse(JSON.stringify(runner.createCompilePlan()))
    runtimeMismatch.runTargets.find((target: any) => target.kind === 'medium-probe').consumerIds.pop()
    expect(() => runner.validateCompilePlan(runtimeMismatch)).toThrow(/runtime targets differ/u)

    const selfReportedReady = JSON.parse(JSON.stringify(runner.createCompilePlan()))
    selfReportedReady.consumerCoverage.medium.status = 'BLOCKED_MEDIUM_THEME_CATEGORY_INVENTORY'
    expect(() => runner.validateCompilePlan(selfReportedReady)).toThrow(/source evidence differs/u)
  })
})

describe('round23 A/B/D category icon live runner — deterministic matrix and resolver evidence', () => {
  it('contains each canonical category exactly once in each theme on the real 18px Home category list', () => {
    const matrix = runner.buildVisualMatrix()
    expect(matrix).toHaveLength(30)
    expect(runner.validateVisualMatrix(matrix)).toBe(true)
    for (const theme of ['a', 'b', 'd']) {
      const cells = matrix.filter((cell: any) => cell.theme === theme)
      expect(cells.map((cell: any) => cell.key)).toEqual([
        'single-image', 'manga', 'software', 'game', 'video', 'anime', 'novel', 'website', 'audio', 'other',
      ])
      expect(cells.every((cell: any) => cell.logicalSize === 18 && cell.route === '#/')).toBe(true)
      expect(cells.every((cell: any) => cell.requestedLogicalSize === 18 && cell.resolvedLogicalSize === 18)).toBe(true)
      expect(new Set(cells.map((cell: any) => cell.id)).size).toBe(10)
    }
    expect(matrix.some((cell: any) => Object.prototype.hasOwnProperty.call(cell, 'expectedAssetPath'))).toBe(false)
  })

  it('rejects lost theme/type cells, duplicates, and any invented run target', () => {
    const matrix = runner.buildVisualMatrix()
    expect(() => runner.validateVisualMatrix(matrix.filter((cell: any) => cell.theme !== 'd'))).toThrow(/exactly 30/u)
    expect(() => runner.validateVisualMatrix([...matrix, matrix[0]])).toThrow(/exactly 30/u)
    const changed = matrix.map((cell: any) => ({ ...cell }))
    changed[0].selector = 'static-replacement-page'
    expect(() => runner.validateVisualMatrix(changed)).toThrow(/canonical/u)
    expect(runner.buildRunTargets().filter((target: any) => target.kind === 'medium-probe')).toHaveLength(3)
  })

  it('has a controlled injected red-proof fixture for an omitted D-theme slice', () => {
    const brokenFixture = runner.buildVisualMatrix().filter((cell: any) => cell.theme !== 'd')
    if (process.env.GRM_ABD_CATEGORY_ICON_RED_PROOF === 'omit-d') {
      expect(() => runner.validateVisualMatrix(brokenFixture)).not.toThrow()
    } else {
      expect(() => runner.validateVisualMatrix(brokenFixture)).toThrow(/exactly 30/u)
    }
  })

  it('resolves every real category key through the production resolver for A/B/D', () => {
    for (const theme of ['a', 'b', 'd'] as const) {
      for (const key of runner.CATEGORY_KEYS as readonly string[]) {
        const resolved = resolveAtProductionOrigin(theme, key, 20)
        expect(resolved.iconKey).toBe(key)
        expect(resolved.logicalSize).toBe(20)
        expect(resolved.url).toBe(new URL(resolved.path, runner.APP_URL).href)
        expect(resolved.url).toContain(resolved.path)
        if (theme === 'a') expect(resolved.path).toMatch(/^themes\/a\/icons\/core\//u)
        if (theme === 'b') expect(resolved.path).toMatch(/^themes\/b\/icons\//u)
        if (theme === 'd') {
          expect(resolved.path).toMatch(/^themes\/d\/icons\/compact\//u)
          expect(resolved.variant).toBe('compact')
        }
      }
    }
  })

  it('rejects legacy image evidence for the current inline SVG Home consumer', () => {
    const cell = runner.makeHomeCell('d', 'game', runner.inspectPrimaryCategoryNavigation())
    expect(cell.renderKind).toBe('inline-svg')
    for (const forged of [cell, { ...cell, renderKind: 'image' }, { ...cell, selector: '.adaptive-theme-icon__asset' }]) {
      expect(() => runner.assertCellMeasurement(forged, measurementFor('d', 'game', 18))).toThrow(/SIDEBAR_SVG_LIVE_EVIDENCE_UNSUPPORTED/u)
      expect(() => runner.assertLiveCaptureRecord({ cell: forged })).toThrow(/SIDEBAR_SVG_LIVE_EVIDENCE_UNSUPPORTED/u)
    }
  })

  it('retains legacy external-image checks as historical controlled fixtures, never live category evidence', () => {
    const cell = { id: 'd-game-category-center-24', theme: 'd', key: 'game', route: '#/category-center', logicalSize: 24, requestedLogicalSize: 24, resolvedLogicalSize: 24 }
    const fresh = () => measurementFor('d', 'game', 24, '#/category-center')
    expect(runner.assertLegacyImageMeasurement(cell, fresh())).toBe(true)
    expect(runner.assertLegacyImageMeasurement({ ...cell, logicalSize: 32, requestedLogicalSize: 32, resolvedLogicalSize: 32 }, measurementFor('d', 'game', 32, '#/category-center'))).toBe(true)
    for (const size of [18, 20, 48]) {
      expect(() => runner.assertLegacyImageMeasurement({ ...cell, logicalSize: size, requestedLogicalSize: size, resolvedLogicalSize: size }, measurementFor('d', 'game', size, '#/category-center'))).toThrow(/logical size/u)
    }
    const cases: Array<[(measurement: ReturnType<typeof fresh>) => void, RegExp]> = [
      [value => { value.resolvedLogicalSize = 20 }, /requested and production-normalized logical sizes/u],
      [value => { value.resolver.logicalSize = 20 }, /requested and production-normalized logical sizes/u],
      [value => { value.image.rect = rect(20, 80, 300, 300) }, /geometry/u],
      [value => { value.host.rect = rect(20, 80, 18, 18) }, /geometry/u],
      [value => { value.image.computed.width = '18px' }, /computed width/u],
      [value => { value.image.currentSrc = 'file:///C:/synthetic/themes/d/icons/decorated/game.svg' }, /resolver URL/u],
      [value => { value.image.complete = false }, /not loaded/u],
      [value => { value.image.viewBox = '0 0 300 300' }, /viewBox/u],
      [value => { value.host.dataIconVariant = 'compact' }, /resolver/u],
      [value => { value.accessibility.ariaHidden = 'false' }, /accessibility/u],
      [value => { value.consumer.ariaLabel = '' }, /accessible name/u],
    ]
    for (const [mutate, message] of cases) {
      const value = fresh()
      mutate(value)
      expect(() => runner.assertLegacyImageMeasurement(cell, value)).toThrow(message)
    }
  })

})

describe('round23 A/B/D category icon live runner — anchors, session and live proof', () => {
  it('keeps the 40 old SVG pins as history and declares fixed semantic production assets', () => {
    expect(runner.HISTORICAL_ASSET_ANCHORS).toHaveLength(40)
    expect(runner.ASSET_ANCHORS).toBe(runner.HISTORICAL_ASSET_ANCHORS)
    expect(runner.CATEGORY_ASSET_FILES).toHaveLength(40)
    expect(new Set(runner.CATEGORY_ASSET_FILES).size).toBe(40)
    expect(runner.CATEGORY_ASSET_QUALIFICATIONS).toEqual(runner.CATEGORY_ASSET_FILES.map((file: string) => ({
      file,
      contractId: runner.CATEGORY_ASSET_CONTRACT_ID,
      version: runner.CATEGORY_ASSET_CONTRACT_VERSION,
      verificationMethod: runner.CATEGORY_ASSET_VERIFICATION_METHOD,
    })))
    expect(runner.CATEGORY_ASSET_QUALIFICATIONS.every((item: any) => !('sha256' in item))).toBe(true)
    expect(runner.createCompilePlan().anchors.productionAssets).toEqual(runner.CATEGORY_ASSET_QUALIFICATIONS)
    expect(runner.HISTORICAL_SOURCE_DIGESTS.length).toBeGreaterThan(30)
    expect(runner.SOURCE_RUNTIME_ANCHORS.map((item: any) => item.file)).toEqual([
      'node_modules/electron/package.json',
      'node_modules/better-sqlite3/build/Release/better_sqlite3.node',
      'node_modules/vite/package.json',
    ])
    for (const anchor of [...runner.HISTORICAL_ASSET_ANCHORS, ...runner.HISTORICAL_SOURCE_DIGESTS, ...runner.ACCEPTED_OWNED_RUNTIME_ANCHORS]) {
      expect(anchor.sha256).toMatch(/^[A-F0-9]{64}$/u)
    }
    const groups = [
      runner.CATEGORY_ASSET_FILES.filter((file: string) => file.includes('/themes/a/')),
      runner.CATEGORY_ASSET_FILES.filter((file: string) => file.includes('/themes/b/')),
      runner.CATEGORY_ASSET_FILES.filter((file: string) => file.includes('/themes/d/icons/compact/')),
      runner.CATEGORY_ASSET_FILES.filter((file: string) => file.includes('/themes/d/icons/decorated/')),
    ]
    expect(groups.map((items: any[]) => items.length)).toEqual([10, 10, 10, 10])
  })

  it('verifies all 40 production assets and semantic sources with a controlled runtime contract, not installed Electron qualification', () => {
    expect(execFileSync(process.execPath, [join(runner.SOURCE_ROOT, 'scripts/generate-category-icons.cjs'), '--check'], { encoding: 'utf8' })).toContain('Verified 50 existing category SVGs from icon-data.json')
    const assets = runner.verifyCategoryAssetSet(runner.SOURCE_ROOT)
    const fixture = controlledRuntimeAnchors()
    const runtime = runner.verifyAnchorSet(fixture.root, fixture.anchors, { fsApi: fixture.fsApi })
    const primary = runner.inspectPrimaryCategoryNavigation()
    const consumers = runner.getCurrentMediumConsumerInventory()
    expect(assets).toEqual(runner.CATEGORY_ASSET_QUALIFICATIONS)
    expect(assets).toHaveLength(40)
    expect(runtime).toHaveLength(runner.SOURCE_RUNTIME_ANCHORS.length)
    expect(primary.status).toBe('SOURCE_VERIFIED')
    expect(consumers.sourceQualification.status).toBe('SEMANTICALLY_VERIFIED')

    const virtual = controlledCategoryAssetFixture()
    expect(runner.verifyCategoryAssetSet(virtual.root, { fsApi: virtual.fsApi })).toEqual(runner.CATEGORY_ASSET_QUALIFICATIONS)
    expect(virtual.reads).toEqual(runner.CATEGORY_ASSET_FILES.map((file: string) => join(virtual.root, file)))
    expect(virtual.writes).toEqual([])
  })

  it('accepts only line-ending differences and rejects geometry or paint drift in controlled 40-asset content', () => {
    const crlf = (value: string) => value.replace(/\r\n?/gu, '\n').replace(/\n/gu, '\r\n')
    const lineEndingOnly = controlledCategoryAssetFixture((_file, contents) => crlf(contents))
    expect(runner.verifyCategoryAssetSet(lineEndingOnly.root, { fsApi: lineEndingOnly.fsApi })).toEqual(runner.CATEGORY_ASSET_QUALIFICATIONS)
    expect(lineEndingOnly.writes).toEqual([])

    const target = 'public/themes/a/icons/core/single-image.svg'
    const geometry = controlledCategoryAssetFixture((file, contents) => file === target
      ? contents.replace(/(<path d=")[^"]*/u, '$1M0 0')
      : contents)
    expect(() => runner.verifyCategoryAssetSet(geometry.root, { fsApi: geometry.fsApi })).toThrow(new RegExp(target.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'))
    expect(geometry.writes).toEqual([])

    const paint = controlledCategoryAssetFixture((file, contents) => file === target
      ? contents.replace(/stroke="([^"]+)"/u, (_match, color: string) => `stroke="${color === '#010203' ? '#010204' : '#010203'}"`)
      : contents)
    expect(() => runner.verifyCategoryAssetSet(paint.root, { fsApi: paint.fsApi })).toThrow(new RegExp(target.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'))
    expect(paint.writes).toEqual([])
  })

  it('rejects missing, non-regular, and linked category assets before semantic reads', () => {
    const target = 'public/themes/a/icons/core/single-image.svg'
    const targetPath = (fixture: ReturnType<typeof controlledCategoryAssetFixture>) => join(fixture.root, target)

    const missing = controlledCategoryAssetFixture()
    missing.contents.delete(runner.pathKey(targetPath(missing)))
    missing.nodes.delete(runner.pathKey(targetPath(missing)))
    expect(() => runner.verifyCategoryAssetSet(missing.root, { fsApi: missing.fsApi })).toThrow(/cannot inspect path component/u)
    expect(missing.reads).toEqual([])

    const directory = controlledCategoryAssetFixture()
    directory.nodes.set(runner.pathKey(targetPath(directory)), fakeStat({ directory: true }))
    expect(() => runner.verifyCategoryAssetSet(directory.root, { fsApi: directory.fsApi })).toThrow(/not a regular file/u)
    expect(directory.reads).toEqual([])

    const link = controlledCategoryAssetFixture()
    link.nodes.set(runner.pathKey(targetPath(link)), fakeStat({ file: true, link: true }))
    expect(() => runner.verifyCategoryAssetSet(link.root, { fsApi: link.fsApi })).toThrow(/symbolic link or reparse point/u)
    expect(link.reads).toEqual([])
  })

  it('verifies all three runtime anchor filenames using only the declared in-memory filesystem', () => {
    const fixture = controlledRuntimeAnchors()
    expect(fixture.anchors.map(anchor => anchor.file)).toEqual([
      'node_modules/electron/package.json',
      'node_modules/better-sqlite3/build/Release/better_sqlite3.node',
      'node_modules/vite/package.json',
    ])
    const result = runner.verifyAnchorSet(fixture.root, fixture.anchors, { fsApi: fixture.fsApi })
    expect(result).toEqual(fixture.anchors)
    expect(fixture.reads).toEqual(fixture.anchors.map(anchor => join(fixture.root, anchor.file)))
  })

  it('keeps runtime byte, count, regular-file and plain-path guards fail-closed in controlled contracts', () => {
    for (const scenario of ['hash', 'count', 'directory', 'missing', 'file-link', 'file-reparse', 'parent-link', 'root-alternate']) {
      const fixture = controlledRuntimeAnchors()
      const filePath = join(fixture.root, fixture.anchors[0].file)
      const key = runner.pathKey(filePath)
      let expectedError = ''
      switch (scenario) {
        case 'hash': fixture.contents.set(key, Buffer.from('bad')); expectedError = 'anchor hash mismatch'; break
        case 'count': fixture.anchors[0].bytes = 4; expectedError = 'anchor byte count mismatch'; break
        case 'directory': fixture.nodes.set(key, fakeStat({ directory: true })); expectedError = 'not a regular file'; break
        case 'missing': fixture.nodes.delete(key); expectedError = 'cannot inspect path component'; break
        case 'file-link': fixture.nodes.set(key, fakeStat({ file: true, link: true })); expectedError = 'symbolic link or reparse point'; break
        case 'file-reparse': fixture.nodes.set(key, fakeStat({ file: true, attributes: 0x400 })); expectedError = 'symbolic link or reparse point'; break
        case 'parent-link': fixture.nodes.set(runner.pathKey(join(fixture.root, 'node_modules')), fakeStat({ directory: true, link: true })); expectedError = 'symbolic link or reparse point'; break
        case 'root-alternate': fixture.fsApi.realpathSync = () => fixture.root + '-alternate'; expectedError = 'alternate path'; break
      }
      expect(() => runner.verifyAnchorSet(fixture.root, fixture.anchors, { fsApi: fixture.fsApi }), scenario).toThrow(expectedError)
      expect(fixture.reads, scenario).toEqual(scenario === 'hash' || scenario === 'count' ? [filePath] : [])
    }
  })

  it('requires an absent safe direct session child and refuses files, links, reparse points, traversal, and nested paths', () => {
    const session = runner.SAMPLE_SESSION_ROOT
    expect(runner.validateSessionRootRequest(session)).toBe(session)
    expect(() => runner.validateSessionRootRequest('relative-session')).toThrow(/absolute/u)
    expect(() => runner.validateSessionRootRequest(`${runner.WORKSPACES_ROOT}\\..\\abd-category-icon-live-r3-bad`)).toThrow(/traversal/u)
    expect(() => runner.validateSessionRootRequest(`${runner.WORKSPACES_ROOT}\\abd-category-icon-live-r3-parent\\child`)).toThrow(/direct child/u)
    const missing = runner.assertFreshSessionLocation(session, { fsApi: fakeSessionFs(session), projectRoot: runner.PROJECT_ROOT, workspaceRoot: runner.WORKSPACES_ROOT })
    expect(missing.exists).toBe(false)
    expect(() => runner.assertFreshSessionLocation(session, {
      fsApi: fakeSessionFs(session, { target: fakeStat({ file: true }) }), projectRoot: runner.PROJECT_ROOT, workspaceRoot: runner.WORKSPACES_ROOT,
    })).toThrow(/already exists/u)
    expect(() => runner.assertFreshSessionLocation(session, {
      fsApi: fakeSessionFs(session, { workspace: fakeStat({ link: true }) }), projectRoot: runner.PROJECT_ROOT, workspaceRoot: runner.WORKSPACES_ROOT,
    })).toThrow(/symbolic link or reparse point/u)
    expect(() => runner.assertFreshSessionLocation(session, {
      fsApi: fakeSessionFs(session, { workspace: fakeStat({ directory: false, file: true }) }), projectRoot: runner.PROJECT_ROOT, workspaceRoot: runner.WORKSPACES_ROOT,
    })).toThrow(/plain directory/u)
    expect(runner.isLinkOrReparsePoint(fakeStat({ attributes: 0x400 }))).toBe(true)
  })

  it('checks only fixed ports and refuses an occupied port without trying another', async () => {
    const checked: number[] = []
    await expect(runner.assertPortsAvailable([5173, 49269], async (port: number) => {
      checked.push(port)
      return port === 5173
    })).rejects.toThrow(/no fallback/u)
    expect(checked).toEqual([5173, 49269])
  })

  it('keeps isolated SaveData beneath the fresh session and refuses the project data path', () => {
    const root = runner.SAMPLE_SESSION_ROOT
    const safe = {
      root,
      dataRoot: join(root, 'data-root'),
      saveData: join(root, 'data-root', 'SaveData'),
      profile: join(root, 'profile'),
      evidence: join(root, 'evidence'),
    }
    expect(runner.assertIsolatedDataLayout(safe)).toBe(true)
    expect(() => runner.assertIsolatedDataLayout({ ...safe, dataRoot: join(runner.PROJECT_ROOT, 'SaveData'), saveData: join(runner.PROJECT_ROOT, 'SaveData', 'SaveData') })).toThrow(/inside the fresh session/u)
    const launchEnv = runner.buildLaunchEnvironment({ ELECTRON_RUN_AS_NODE: '1', GRM_SMOKE_TEST: '1', ELECTRON_DISABLE_GPU: '1' }, safe.dataRoot)
    expect(launchEnv.GRM_TEMP_DATA_ROOT).toBe(safe.dataRoot)
    expect(launchEnv.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(launchEnv.GRM_SMOKE_TEST).toBeUndefined()
    expect(launchEnv.ELECTRON_DISABLE_GPU).toBeUndefined()
  })

  it('requires real Electron plus the current-source Vite entry before evidence can count as live', () => {
    const valid = evaluateBrowserPageProof(browserPageEnvironment({ href: runner.APP_ORIGIN + '/#/' }))
    expect(valid).toMatchObject({
      ready: true,
      href: runner.APP_ORIGIN + '/#/',
      origin: runner.APP_ORIGIN,
      protocol: 'http:',
      hash: '#/',
      moduleEntry: '/src/main.ts',
      electronApi: true,
      distRenderer: false,
      userAgent: 'Mozilla/5.0 Electron/29.0.0',
      viewport: { innerWidth: 1280, innerHeight: 900, devicePixelRatio: 1 },
      theme: { dataTheme: 'd', dataThemePack: 'd' },
    })
    expect(runner.assertPageTargetProof(valid)).toBe(true)
    expect(() => runner.assertPageTargetProof({ ...valid, ready: false })).toThrow(/live current-source Electron/u)
    expect(() => runner.assertPageTargetProof({ ...valid, href: 'about:blank', origin: 'null', protocol: 'about:', hash: '' })).toThrow(/href, origin, and protocol/u)
    expect(() => runner.assertPageTargetProof({ ...valid, href: 'http://example.test/', origin: 'http://example.test' })).toThrow(/href, origin, and protocol/u)
    expect(() => runner.assertPageTargetProof({ ...valid, protocol: 'file:' })).toThrow(/href, origin, and protocol/u)
    expect(() => runner.assertPageTargetProof({ ...valid, hash: '#/category-center' })).toThrow(/hash/u)
    expect(() => runner.assertPageTargetProof({ ...valid, electronApi: false })).toThrow(/live current-source Electron/u)
    expect(() => runner.assertPageTargetProof({ ...valid, distRenderer: true })).toThrow(/dist renderer/u)
    expect(() => runner.assertPageTargetProof({ ...valid, moduleEntry: '/dist/assets/main.js' })).toThrow(/src\/main.ts/u)
    expect(() => runner.assertPageTargetProof({ ...valid, userAgent: 'Mozilla/5.0 Chrome/140.0' })).toThrow(/user agent/u)
    expect(() => runner.assertPageTargetProof({ ...valid, viewport: null })).toThrow(/viewport proof/u)
    expect(() => runner.assertPageTargetProof({ ...valid, theme: { dataTheme: '', dataThemePack: '' } })).toThrow(/theme fields/u)
    const aboutBlank = evaluateBrowserPageProof(browserPageEnvironment({
      href: 'about:blank',
      origin: 'null',
      protocol: 'about:',
      hash: '',
    }))
    const wrongOrigin = evaluateBrowserPageProof(browserPageEnvironment({
      href: 'http://example.test/#/',
      origin: 'http://example.test',
    }))
    const oldDist = evaluateBrowserPageProof(browserPageEnvironment({ href: runner.APP_ORIGIN + '/dist/index.html' }))
    const distModule = evaluateBrowserPageProof(browserPageEnvironment({ moduleEntry: '/dist/assets/main.js' }))
    const pathnameMismatch = evaluateBrowserPageProof(browserPageEnvironment({
      href: runner.APP_ORIGIN + '/dist/index.html',
      pathname: '/',
    }))
    const hashMismatch = evaluateBrowserPageProof(browserPageEnvironment({
      href: runner.APP_ORIGIN + '/#/',
      hash: '#/category-center',
    }))
    for (const notReady of [aboutBlank, wrongOrigin, oldDist, distModule, pathnameMismatch, hashMismatch]) {
      expect(notReady).toEqual({ ready: false, reason: 'renderer-identity-unavailable' })
    }
    expect(() => runner.assertPageTargetProof(oldDist)).toThrow(/not a live/u)
    expect(() => runner.selectUniquePageTarget([{
      id: 'about-blank',
      type: 'page',
      url: 'about:blank',
      webSocketDebuggerUrl: 'ws://127.0.0.1:' + runner.CDP_PORT + '/devtools/page/about-blank',
    }])).toThrow(/current-source Vite application origin/u)
    expect(runner.validateEvidencePairNames('d-game-home-nav-18.png', 'd-game-home-nav-18.json')).toBe(true)
    expect(() => runner.validateEvidencePairNames('d-game-home-nav-18.png', 'd-game-home-nav-18-missing.json')).toThrow(/share one exact stem/u)
    expect(() => runner.assertLiveCaptureRecord({ screenshot: { path: 'static.png' } })).toThrow(/required field/u)
  })

  it('declares exactly one evidence-pair validator and still rejects unequal stems', () => {
    const runnerSource = readFileSync(resolve(process.cwd(), 'scripts/round23-abd-category-icon-visual.cjs'), 'utf8')
    expect(runnerSource.match(/\bfunction\s+validateEvidencePairNames\s*\(/gu) ?? []).toHaveLength(1)
    expect(() => runner.validateEvidencePairNames('d-game-home-nav-18.png', 'd-game-home-nav-18-missing.json')).toThrow(/share one exact stem/u)
  })
})

describe('round23 A/B/D category icon live runner — first failure and cleanup ownership', () => {
  it('stops on the first target failure and never invokes later actions', async () => {
    const targets = [{ id: 'one' }, { id: 'two' }, { id: 'three' }]
    const invoked: string[] = []
    const outcome = await runner.runVisualSequence(targets, async (target: { id: string }) => {
      invoked.push(target.id)
      if (target.id === 'two') throw new Error('controlled target failure')
      return true
    })
    expect(invoked).toEqual(['one', 'two'])
    expect(outcome.status).toBe('failed-first-target')
    expect(outcome.failure.id).toBe('two')
  })

  it('finalizes once, captures failure evidence at most once, and cleans once after evidence', async () => {
    const events: string[] = []
    const failure = await runner.runWithFailureBoundary({
      runActions: async () => { throw new Error('controlled failure') },
      stopTargetActions: async () => { events.push('stop') },
      captureFailureEvidence: async () => { events.push('failure-evidence'); return { screenshot: 'one-only' } },
      finalize: async () => { events.push('finalize') },
      cleanup: async () => { events.push('cleanup') },
    })
    expect(failure.status).toBe('failed')
    expect(failure.failureEvidence).toEqual({ screenshot: 'one-only' })
    expect(failure.finalizationCount).toBe(1)
    expect(failure.cleanupCount).toBe(1)
    expect(events).toEqual(['stop', 'failure-evidence', 'finalize', 'cleanup'])
    const successEvents: string[] = []
    const success = await runner.runWithFailureBoundary({
      runActions: async () => 'ok',
      captureFailureEvidence: async () => { successEvents.push('unexpected-failure-evidence') },
      finalize: async () => { successEvents.push('finalize') },
      cleanup: async () => { successEvents.push('cleanup') },
    })
    expect(success.status).toBe('completed')
    expect(successEvents).toEqual(['finalize', 'cleanup'])
  })

  it('projects structured cleanup failures without replacing the original runtime failure', async () => {
    const outcome = await runner.runWithFailureBoundary({
      runActions: async () => { throw new Error('original runtime failure') },
      captureFailureEvidence: async () => ({ screenshot: null }),
      finalize: async () => {},
      cleanup: async () => ({
        processError: 'owned console host rejected: parent-chain',
        ports: { 5173: { status: 'still-listening' }, 49269: { status: 'released' } },
        scratch: [{ status: 'preserved-after-cleanup-refusal', path: 'profile', error: 'C:\\SecretUser\\private profile' }],
      }),
    })

    expect(outcome.status).toBe('failed')
    expect(outcome.failure.message).toBe('original runtime failure')
    expect(outcome.cleanupError).toContain('process-error')
    expect(outcome.cleanupError).toContain('port-still-listening')
    expect(outcome.cleanupError).toContain('scratch-refused')
    expect(outcome.cleanupError).not.toContain('SecretUser')
    expect(outcome.cleanupError).not.toContain('private profile')
  })

  it('records no-medium status as incomplete and never converts it into a visual pass', () => {
    const cells = runner.buildVisualMatrix()
    const incomplete = runner.classifyLiveCoverage(cells, [])
    expect(incomplete.homeRequest18pxComplete).toBe(true)
    expect(incomplete.homeResolved18pxComplete).toBe(true)
    expect(incomplete.mediumComplete).toBe(false)
    expect(incomplete.machineEvidenceStatus).toBe('NOT_PASS_INCOMPLETE_MEDIUM_CONSUMER_COVERAGE')
    expect(incomplete.humanVisualVerdict).toBe('NOT_AUTOMATED')
    const mediumByTheme = ['a', 'b', 'd'].map((theme, index) => ({ theme, id: `medium-${index}` }))
    expect(runner.classifyLiveCoverage(cells, mediumByTheme)).toMatchObject({
      machineEvidenceStatus: 'NOT_PASS_UNSUPPORTED_SIDEBAR_SVG_EVIDENCE',
      liveBlocker: 'SIDEBAR_SVG_LIVE_EVIDENCE_UNSUPPORTED',
    })
  })
})

describe('round23 A/B/D category icon live runner — renderer proof readiness', () => {
  it('returns not-ready without documentElement, then proves the complete current page when it appears', () => {
    const loading = evaluateBrowserPageProof(browserPageEnvironment({ documentElement: null }))
    expect(loading).toEqual({ ready: false, reason: 'document-element-unavailable' })
    const ready = evaluateBrowserPageProof(browserPageEnvironment())
    expect(ready).toEqual({
      ready: true,
      reason: null,
      href: runner.APP_ORIGIN + '/',
      origin: runner.APP_ORIGIN,
      protocol: 'http:',
      hash: '',
      moduleEntry: '/src/main.ts',
      electronApi: true,
      distRenderer: false,
      userAgent: 'Mozilla/5.0 Electron/29.0.0',
      viewport: { innerWidth: 1280, innerHeight: 900, devicePixelRatio: 1 },
      theme: { dataTheme: 'd', dataThemePack: 'd' },
    })
    expect(runner.assertPageTargetProof(ready)).toBe(true)
  })

  it('keeps absent module and unreadable theme fields in finite not-ready states', () => {
    expect(evaluateBrowserPageProof(browserPageEnvironment({ moduleEntry: null }))).toEqual({
      ready: false, reason: 'module-entry-unavailable',
    })
    const unreadableRoot = { getAttribute: () => { throw new Error('private fixture text') } }
    expect(evaluateBrowserPageProof(browserPageEnvironment({ documentElement: unreadableRoot }))).toEqual({
      ready: false, reason: 'theme-fields-unavailable',
    })
  })

  it('keeps the complete TypeError message in a bounded structured diagnostic', () => {
    const message = 'controlled TypeError ' + 'x'.repeat(600)
    const diagnostic = runner.formatRuntimeEvaluationException({
      text: 'Uncaught',
      exception: { className: 'TypeError', description: 'TypeError: ' + message + '\n    at browserPageProof (file:///C:/Users/private/page.js:13:42)' },
      stackTrace: { callFrames: [
        { functionName: 'browserPageProof', lineNumber: 12, columnNumber: 41, url: 'file:///C:/Users/private/page.js' },
        { functionName: 'privatePageContent', lineNumber: 2, columnNumber: 3, url: 'file:///C:/Users/private/page.js' },
      ] },
    })
    expect(diagnostic).toEqual({
      exceptionClass: 'TypeError',
      exceptionName: 'TypeError',
      message,
      messageStatus: 'complete',
      callFrame: { functionName: 'browserPageProof', lineNumber: 13, columnNumber: 42 },
    })
    expect(JSON.stringify(diagnostic)).not.toContain('file:///')
    expect(JSON.stringify(diagnostic)).not.toContain('privatePageContent')
  })

  it('redacts paths and omits over-limit messages without storing a partial fragment', () => {
    const withPath = runner.formatRuntimeEvaluationException({
      exception: { className: 'Error', description: 'Error: failed at C:\\Users\\private\\page.js' },
    })
    expect(withPath.message).toBe('failed at [redacted-path]')
    expect(withPath.messageStatus).toBe('redacted')
    const oversized = runner.formatRuntimeEvaluationException({
      exception: { className: 'TypeError', description: 'TypeError: ' + 'x'.repeat(5000) },
    })
    expect(oversized.message).toBeNull()
    expect(oversized.messageStatus).toBe('omitted-over-limit')
  })
})

describe('round23 A/B/D category icon live runner — timeout diagnostics and console-host ownership', () => {
  const pageTarget = {
    id: 'controlled-page',
    type: 'page',
    url: runner.APP_ORIGIN + '/',
    webSocketDebuggerUrl: `ws://127.0.0.1:${runner.CDP_PORT}/devtools/page/controlled`,
  }

  function makeProofState() {
    return { pageVerified: false, pageProof: null, pageTarget: null, cdp: null, cdpReady: false, lastPageProofObservation: null }
  }

  function proofDependencies(options: Record<string, any> = {}) {
    const connections: any[] = options.connections ?? []
    return {
      getTargets: async () => options.targets ?? [pageTarget],
      connect: async () => {
        if (options.connectError) throw options.connectError
        const connection = { close: vi.fn() }
        connections.push(connection)
        return connection
      },
      enable: async () => {},
      evaluate: async () => {
        if (options.evaluateError) throw options.evaluateError
        if (options.proofEnvironment) return runner.browserPageProofObservation(options.proofEnvironment, runner.APP_ORIGIN, runner.browserPageProof)
        return options.evaluation ?? runner.browserPageProofObservation(browserPageEnvironment(), runner.APP_ORIGIN, runner.browserPageProof)
      },
      now: () => 1790000000000,
      wait: async () => {},
    }
  }

  async function runSingleProofAttempt(options: Record<string, any> = {}) {
    const state = makeProofState()
    const connections: any[] = []
    await expect(runner.waitForRendererProof(state, proofDependencies({ ...options, connections }), { timeoutMs: 0 })).rejects.toThrow(/proof did not pass/u)
    return Object.assign(state, { proofConnections: connections })
  }

  it('keeps the last same-poll observation in failure evidence while pageVerified is false', async () => {
    const state = await runSingleProofAttempt({ targets: [] })
    expect(state.pageVerified).toBe(false)
    expect(state.lastPageProofObservation).toMatchObject({
      phase: 'page-target-discovery',
      errorCategory: 'no-page-target-candidate',
      candidateCount: 0,
      candidateTypes: [],
      actualOrigin: null,
      actualPathname: null,
      attemptCount: 1,
      observedAt: new Date(1790000000000).toISOString(),
    })
    let finalizedFailureEvidence: any = null
    const outcome = await runner.runWithFailureBoundary({
      runActions: async () => { throw new Error('controlled timeout') },
      stopTargetActions: async () => {},
      captureFailureEvidence: (error: Error) => runner.captureFailureEvidence(state, error),
      finalize: async ({ failureEvidence }: any) => { finalizedFailureEvidence = failureEvidence },
      cleanup: async () => {},
    })
    expect(outcome.status).toBe('failed')
    expect(finalizedFailureEvidence).toMatchObject({
      screenshot: null,
      dom: null,
      rendererProofObservation: state.lastPageProofObservation,
    })
    expect(JSON.stringify(finalizedFailureEvidence)).not.toContain('controlled timeout')
  })

  it('returns only after the existing strict proof and retains the 33-target contract', async () => {
    const state = makeProofState()
    const proof = await runner.waitForRendererProof(state, proofDependencies(), { timeoutMs: 0 })
    expect(proof.ready).toBe(true)
    expect(state.pageVerified).toBe(true)
    expect(state.lastPageProofObservation).toMatchObject({
      errorCategory: null,
      candidateCount: 1,
      pageCandidateCount: 1,
      actualOrigin: runner.APP_ORIGIN,
      actualPathname: '/',
      electronApi: true,
      mainModuleLoaded: true,
    })
    expect(runner.buildRunTargets()).toHaveLength(33)
  })

  it('selects the sole strict page proof and closes each unselected CDP connection', async () => {
    const targets = [
      { ...pageTarget, id: 'unselected-candidate', url: runner.APP_ORIGIN + '/C:/Users/FixtureUser?token=private#hidden' },
      { ...pageTarget, id: 'verified-candidate' },
    ]
    const connections = new Map<string, any>()
    const enable = vi.fn(async () => {})
    const evaluate = vi.fn(async (_cdp: any, target: any) => runner.browserPageProofObservation(
      browserPageEnvironment(target.id === 'verified-candidate' ? {} : { electronApi: null }),
      runner.APP_ORIGIN,
      runner.browserPageProof,
    ))
    const state = makeProofState()
    const proof = await runner.waitForRendererProof(state, {
      getTargets: async () => targets,
      connect: async (target: any) => {
        const connection = { close: vi.fn() }
        connections.set(target.id, connection)
        return connection
      },
      enable,
      evaluate,
      now: () => 1790000000000,
      wait: async () => {},
    }, { timeoutMs: 0 })

    expect(proof.ready).toBe(true)
    expect(enable).toHaveBeenCalledTimes(2)
    expect(evaluate).toHaveBeenCalledTimes(2)
    expect(state.pageVerified).toBe(true)
    expect(state.pageTarget.id).toBe('verified-candidate')
    expect(state.cdp).toBe(connections.get('verified-candidate'))
    expect(connections.get('unselected-candidate').close).toHaveBeenCalledTimes(1)
    expect(connections.get('verified-candidate').close).not.toHaveBeenCalled()
    expect(state.lastPageProofObservation.candidates).toMatchObject([
      { type: 'page', protocol: 'http:', origin: runner.APP_ORIGIN, pathname: '[redacted-path]', stage: 'strict-proof', proofPassed: false, errorCategory: 'electron-api-missing' },
      { type: 'page', protocol: 'http:', origin: runner.APP_ORIGIN, pathname: '/', stage: 'verified', proofPassed: true, errorCategory: null },
    ])
    const observation = JSON.stringify(state.lastPageProofObservation)
    expect(observation).not.toMatch(/unselected-candidate|verified-candidate|FixtureUser|C:|token=private|#hidden/u)
  })

  it('fails closed and closes every connection when multiple candidates pass strict proof', async () => {
    const targets = [
      { ...pageTarget, id: 'candidate-one' },
      { ...pageTarget, id: 'candidate-two' },
    ]
    const connections = new Map<string, any>()
    const state = makeProofState()
    await expect(runner.waitForRendererProof(state, {
      getTargets: async () => targets,
      connect: async (target: any) => {
        const connection = { close: vi.fn() }
        connections.set(target.id, connection)
        return connection
      },
      enable: async () => {},
      evaluate: async () => runner.browserPageProofObservation(browserPageEnvironment(), runner.APP_ORIGIN, runner.browserPageProof),
      now: () => 1790000000000,
      wait: async () => {},
    }, { timeoutMs: 0 })).rejects.toThrow(/proof did not pass/u)

    expect(state.pageVerified).toBe(false)
    expect(state.cdp).toBeNull()
    expect(state.lastPageProofObservation.errorCategory).toBe('strict-proof-mismatch')
    expect(state.lastPageProofObservation.candidates.map((candidate: any) => candidate.proofPassed)).toEqual([true, true])
    expect(connections.get('candidate-one').close).toHaveBeenCalledTimes(1)
    expect(connections.get('candidate-two').close).toHaveBeenCalledTimes(1)
  })

  it('fails closed when one candidate passes but another admitted candidate evaluation errors', async () => {
    const targets = [
      { ...pageTarget, id: 'verified-candidate' },
      { ...pageTarget, id: 'unknown-candidate' },
    ]
    const connections = new Map<string, any>()
    const state = makeProofState()
    await expect(runner.waitForRendererProof(state, {
      getTargets: async () => targets,
      connect: async (target: any) => {
        const connection = { close: vi.fn() }
        connections.set(target.id, connection)
        return connection
      },
      enable: async () => {},
      evaluate: async (_cdp: any, target: any) => {
        if (target.id === 'unknown-candidate') {
          throw Object.assign(new Error('controlled evaluation failure'), { name: 'RuntimeEvaluationError' })
        }
        return runner.browserPageProofObservation(browserPageEnvironment(), runner.APP_ORIGIN, runner.browserPageProof)
      },
      now: () => 1790000000000,
      wait: async () => {},
    }, { timeoutMs: 0 })).rejects.toThrow(/proof did not pass/u)

    expect(state.pageVerified).toBe(false)
    expect(state.cdp).toBeNull()
    expect(state.cdpReady).toBe(false)
    expect(state.lastPageProofObservation.strictProofPassCount).toBe(1)
    expect(state.lastPageProofObservation.candidates).toMatchObject([
      { stage: 'verified', proofPassed: true, errorCategory: null },
      { stage: 'renderer-proof', proofPassed: false, errorCategory: 'cdp-evaluation-error' },
    ])
    expect([...connections.values()].every((connection) => connection.close.mock.calls.length === 1)).toBe(true)
  })

  it.each([
    ['CDP connection exception', { connectError: Object.assign(new Error('failed https://private.test/devtools?page=secret C:\\Users\\Alice\\page.js'), { name: 'WebSocketError' }) }, 'cdp-connection-error'],
    ['CDP evaluation exception', { evaluateError: Object.assign(new Error('failed https://private.test/render?token=secret'), { name: 'RuntimeEvaluationError' }) }, 'cdp-evaluation-error'],
    ['document not ready', { proofEnvironment: browserPageEnvironment({ documentElement: null }) }, 'document-not-ready'],
    ['renderer href/origin/protocol mismatch', { proofEnvironment: browserPageEnvironment({ href: 'about:blank', origin: 'null', protocol: 'about:', pathname: 'blank' }) }, 'renderer-identity-mismatch'],
    ['renderer origin mismatch', { targets: [{ ...pageTarget, url: 'http://outside.invalid/' }], proofEnvironment: browserPageEnvironment({ href: 'http://outside.invalid/' }) }, 'renderer-identity-mismatch'],
    ['electronAPI missing', { proofEnvironment: browserPageEnvironment({ electronApi: null }) }, 'electron-api-missing'],
    ['source module missing', { proofEnvironment: browserPageEnvironment({ moduleEntry: null }) }, 'main-module-not-loaded'],
    ['other strict proof field mismatch', { proofEnvironment: browserPageEnvironment({ theme: { 'data-theme': '', 'data-theme-pack': '' } }) }, 'strict-proof-mismatch'],
  ])('classifies %s without persisting private URLs, query data, paths, or stacks', async (_label, options, category) => {
    const state = await runSingleProofAttempt(options)
    expect(state.lastPageProofObservation.errorCategory).toBe(category)
    expect(state.proofConnections.every((connection: any) => connection.close.mock.calls.length === 1)).toBe(true)
    const serialized = JSON.stringify(state.lastPageProofObservation)
    expect(serialized).not.toMatch(/private\.test|secret|Alice|page\.js|devtools\?/u)
    expect(serialized).toMatch(/candidateCount|candidateTypes/u)
  })

  it('accepts only a console host under a registered root with an intact chain and matching creation window', () => {
    const created = '20260921230000.000000+480'
    const vite = {
      ProcessId: 101, ParentProcessId: 1, ExecutablePath: 'C:\\Program Files\\nodejs\\node.exe',
      CommandLine: 'node vite --strictPort 5173', CreationDate: created,
    }
    const electron = {
      ProcessId: 301, ParentProcessId: 1, ExecutablePath: runner.OWNED_ELECTRON_EXE,
      CommandLine: 'electron owned profile --remote-debugging-port=49269', CreationDate: created,
    }
    const conhost = {
      ProcessId: 102, ParentProcessId: 101, ExecutablePath: 'C:\\Windows\\System32\\conhost.exe',
      CommandLine: '0xffffffff -ForceV1', CreationDate: '20260921230001.000000+480',
    }
    const rows = [vite, electron, conhost]
    const state = {
      children: { vite: { pid: 101 }, electron: { pid: 301 } },
      launchContract: { vite: { executable: vite.ExecutablePath } },
      processRoots: { vite: runner.processIdentity(vite), electron: runner.processIdentity(electron) },
    }
    expect(runner.recordOwnedProcessTree(state, rows, state.processRoots, { systemRoot: 'C:\\Windows' }).map((item: any) => item.pid)).toEqual([101, 301, 102])
    expect(runner.assertOwnedConsoleHostDescendant(conhost, rows, Object.values(state.processRoots), { systemRoot: 'C:\\Windows' })).toMatchObject({ rootPid: 101 })
  })

  it('reports a finite redacted category for each rejected console-host proof', () => {
    const created = '20260921230000.000000+480'
    const scenarios = [
      ['path', 'path'] as const,
      ['root', 'root'] as const,
      ['parent-chain', 'parent-chain'] as const,
      ['identity', 'identity'] as const,
      ['time-window', 'time-window'] as const,
    ]

    for (const [kind, expected] of scenarios) {
      const vite = {
        ProcessId: 501, ParentProcessId: kind === 'parent-chain' ? 777 : 1,
        ExecutablePath: 'C:\\Program Files\\nodejs\\node.exe',
        CommandLine: 'node vite --strictPort 5173', CreationDate: created,
      }
      const electron = {
        ProcessId: 601, ParentProcessId: 1, ExecutablePath: runner.OWNED_ELECTRON_EXE,
        CommandLine: 'electron owned profile --remote-debugging-port=49269', CreationDate: created,
      }
      const host = {
        ProcessId: 502, ParentProcessId: 501,
        ExecutablePath: kind === 'path' ? 'C:\\SecretUser\\private\\conhost.exe' : 'C:\\Windows\\System32\\conhost.exe',
        CommandLine: 'secret console-host command line',
        CreationDate: kind === 'time-window' ? '20260921230016.000000+480' : '20260921230001.000000+480',
      }
      const system = {
        ProcessId: 1, ParentProcessId: 0, ExecutablePath: 'C:\\Windows\\System32\\ntoskrnl.exe',
        CommandLine: '', CreationDate: '20260921225959.000000+480',
      }
      const viteIdentity = runner.processIdentity(vite)
      const electronIdentity = runner.processIdentity(electron)
      const registeredRoots: Record<string, any> = {
        vite: kind === 'parent-chain' ? { ...viteIdentity, pid: 999 }
          : kind === 'identity' ? { ...viteIdentity, creationDate: '20260921225959.000000+480' }
            : viteIdentity,
        electron: electronIdentity,
      }
      const roots = kind === 'root' ? {} : registeredRoots
      const state = {
        children: { vite: { pid: 501 }, electron: { pid: 601 } },
        launchContract: { vite: { executable: vite.ExecutablePath } },
        processRoots: registeredRoots,
      }
      let message = ''
      try {
        runner.recordOwnedProcessTree(state, [vite, electron, host, system], roots, { systemRoot: 'C:\\Windows' })
      } catch (error) {
        message = (error as Error).message
      }

      expect(message).toBe('owned console host rejected: ' + expected)
      expect(message).not.toMatch(/SecretUser|secret console-host command line|C:\\\\Users/u)
    }
  })

  it('rejects a System32 console host owned by an unrelated process root', () => {
    const created = '20260921230000.000000+480'
    const root = {
      ProcessId: 701, ParentProcessId: 1, ExecutablePath: 'C:\\Program Files\\nodejs\\node.exe',
      CommandLine: 'node vite --strictPort 5173', CreationDate: created,
    }
    const externalRoot = {
      ProcessId: 801, ParentProcessId: 1, ExecutablePath: 'C:\\Windows\\explorer.exe',
      CommandLine: 'explorer.exe', CreationDate: created,
    }
    const systemRoot = {
      ProcessId: 1, ParentProcessId: 0, ExecutablePath: 'C:\\Windows\\System32\\ntoskrnl.exe',
      CommandLine: '', CreationDate: '20260921225958.000000+480',
    }
    const conhost = {
      ProcessId: 802, ParentProcessId: 801, ExecutablePath: 'C:\\Windows\\System32\\conhost.exe',
      CommandLine: '0xffffffff -ForceV1', CreationDate: '20260921230001.000000+480',
    }
    expect(() => runner.assertOwnedConsoleHostDescendant(conhost, [root, externalRoot, systemRoot, conhost], [runner.processIdentity(root)], { systemRoot: 'C:\\Windows' }))
      .toThrow(/registered runner-root ancestor/u)
  })

  it.each([
    ['external console host', (row: any) => ({ ...row, ExecutablePath: 'C:\\Tools\\conhost.exe' }), (rows: any[]) => rows, 'C:\\Windows'],
    ['broken parent chain', (row: any) => ({ ...row, ParentProcessId: 999 }), (rows: any[]) => rows, 'C:\\Windows'],
    ['creation window mismatch', (row: any) => ({ ...row, CreationDate: '2026-09-21T15:02:00.000Z' }), (rows: any[]) => rows, 'C:\\Windows'],
  ])('rejects %s console hosts', (_label, alterHost, alterRows, systemRoot) => {
    const created = '20260921230000.000000+480'
    const root = {
      ProcessId: 501, ParentProcessId: 1, ExecutablePath: 'C:\\Program Files\\nodejs\\node.exe',
      CommandLine: 'node vite --strictPort 5173', CreationDate: created,
    }
    const host = alterHost({
      ProcessId: 502, ParentProcessId: 501, ExecutablePath: 'C:\\Windows\\System32\\conhost.exe',
      CommandLine: '0xffffffff -ForceV1', CreationDate: '20260921230001.000000+480',
    })
    const rows = alterRows([root, host])
    expect(() => runner.assertOwnedConsoleHostDescendant(host, rows, [runner.processIdentity(root)], { systemRoot })).toThrow(/console host|parent chain|ancestor|creation window/u)
  })
})
