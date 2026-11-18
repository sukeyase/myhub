import { createRequire } from 'node:module'
import * as path from 'node:path'
import { runInNewContext } from 'node:vm'
import { URL } from 'node:url'
import { describe, expect, it } from 'vitest'

const requireFromSpec = createRequire(path.resolve(process.cwd(), 'src/tests/message-current-source-proof.spec.cjs'))
const DRIVER_PATH = requireFromSpec.resolve('../../scripts/round23-message-center-r4-visual.cjs')
const harness: any = requireFromSpec(DRIVER_PATH)
const runnerFs: any = requireFromSpec('node:fs')
const APP_ROOT = path.resolve(path.dirname(DRIVER_PATH), '..')
const PAGE_SOURCE_PATH = path.resolve(APP_ROOT, 'src/pages/MessageCenterView.vue')
const MODULE_SCRIPT_SELECTOR = 'script[type="module"][src]'

function readCurrentPageSource(): string {
  return runnerFs.readFileSync(PAGE_SOURCE_PATH, 'utf8')
}

function samePath(left: string, right: string): boolean {
  return path.resolve(left).replace(/[\\/]+$/u, '').toLowerCase() ===
    path.resolve(right).replace(/[\\/]+$/u, '').toLowerCase()
}

function isAtOrBelow(parent: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(candidate))
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))
}

function makeEscapingPathApi(): any {
  const escapedSource = path.resolve(APP_ROOT, '..', 'outside-project', 'src/pages/MessageCenterView.vue')
  const isPageSource = (value: string) => /(?:^|[\\/])src[\\/]pages[\\/]MessageCenterView\.vue$/u.test(value)
  const pathApi: any = Object.assign({}, path)
  pathApi.join = (...parts: string[]) => {
    const joined = path.join(...parts)
    return isPageSource(joined) ? escapedSource : joined
  }
  pathApi.resolve = (...parts: string[]) => {
    const resolved = path.resolve(...parts)
    return parts.some(isPageSource) || isPageSource(resolved) ? escapedSource : resolved
  }
  return pathApi
}

function fixtureStat(kind: 'directory' | 'file' | 'reparse') {
  return {
    isSymbolicLink: () => kind === 'reparse',
    isDirectory: () => kind === 'directory',
    isFile: () => kind === 'file',
    attributes: kind === 'reparse' ? 0x400 : 0,
  }
}

function makeReadOnlyFs(sourceText: string, options: { reparseAt?: string; pageKind?: 'directory' | 'file' } = {}) {
  const calls = { realpath: [] as string[], lstat: [] as string[], reads: [] as string[] }
  const fsApi = {
    realpathSync(candidate: string) {
      const resolved = path.resolve(candidate)
      calls.realpath.push(resolved)
      return resolved
    },
    lstatSync(candidate: string) {
      const resolved = path.resolve(candidate)
      calls.lstat.push(resolved)
      if (options.reparseAt && samePath(resolved, options.reparseAt)) return fixtureStat('reparse')
      if (samePath(resolved, PAGE_SOURCE_PATH)) return fixtureStat(options.pageKind || 'file')
      if (isAtOrBelow(resolved, PAGE_SOURCE_PATH)) return fixtureStat('directory')
      const error: any = new Error('controlled source fixture path is unavailable')
      error.code = 'ENOENT'
      throw error
    },
    readFileSync(candidate: string, encoding?: string) {
      const resolved = path.resolve(candidate)
      calls.reads.push(resolved)
      if (!samePath(resolved, PAGE_SOURCE_PATH)) throw new Error('source factory attempted an out-of-scope read')
      return encoding === 'utf8' || encoding === 'utf-8' ? sourceText : Buffer.from(sourceText, 'utf8')
    },
  }
  return { fsApi, calls }
}

function createCurrentHandle(sourceText = readCurrentPageSource(), fsOptions: { reparseAt?: string; pageKind?: 'directory' | 'file' } = {}) {
  const seam = makeReadOnlyFs(sourceText, fsOptions)
  const handle = harness.createCurrentMessageSourceProof({ fsApi: seam.fsApi, pathApi: path })
  return { handle, seam }
}

async function evaluateCurrentPageProof(
  handle: any,
  options: {
    href?: string
    htmlLang?: string
    moduleSrcs?: string[]
    responseText?: string
    responseStatus?: number
    afterFetch?: (location: URL) => void | Promise<void>
    afterText?: (location: URL) => void | Promise<void>
  } = {},
) {
  const location = new URL(options.href || harness.EXPECTED_APP_ROOT_URL)
  const moduleSrcs = options.moduleSrcs || ['/src/main.ts']
  const responseText = options.responseText === undefined ? readCurrentPageSource() : options.responseText
  const fetchCalls: Array<{ input: string; cache: string | undefined }> = []
  const queryCalls: string[] = []
  const document = {
    documentElement: { lang: options.htmlLang || 'zh-CN' },
    querySelectorAll(selector: string) {
      queryCalls.push(selector)
      if (selector !== MODULE_SCRIPT_SELECTOR) return []
      return moduleSrcs.map((src) => ({ getAttribute: (name: string) => name === 'src' ? src : null }))
    },
  }
  const context: any = {
    URL,
    document,
    location,
    fetch: async (input: string, init?: { cache?: string }) => {
      fetchCalls.push({ input, cache: init?.cache })
      await options.afterFetch?.(location)
      return {
        status: options.responseStatus === undefined ? 200 : options.responseStatus,
        text: async () => {
          await options.afterText?.(location)
          return responseText
        },
      }
    },
  }
  const expression = harness.currentPageProofExpression(handle)
  const info = await runInNewContext(expression, context)
  return { info, context, fetchCalls, queryCalls, expression }
}

function proofError(info: any, handle: any): any {
  try {
    harness.assertCurrentOwnedPageProof(info, handle)
  } catch (error) {
    return error
  }
  return null
}

function publicErrorText(error: any): string {
  return [error?.message || '', JSON.stringify(error), JSON.stringify(error?.sourceProofDiagnostic || null)].join('\n')
}

describe('Message Center current source proof API', () => {
  it('qualifies current semantic source after a harmless edit and returns a private immutable handle', async () => {
    const source = readCurrentPageSource()
    const editedSource = source.replace('<template>', '<template>\n  <!-- harmless source refresh -->')
    expect(editedSource).not.toBe(source)

    const { handle, seam } = createCurrentHandle(editedSource)
    expect(seam.calls.reads).toEqual([PAGE_SOURCE_PATH])
    expect(Object.isFrozen(handle)).toBe(true)
    expect(JSON.stringify(handle)).not.toContain(editedSource)
    expect(JSON.stringify(handle)).not.toContain(APP_ROOT)

    const evaluated = await evaluateCurrentPageProof(handle, { responseText: editedSource })
    const proof = harness.assertCurrentOwnedPageProof(evaluated.info, handle)

    expect(proof).toMatchObject({
      verified: true,
      url: harness.EXPECTED_APP_ROOT_URL,
      origin: harness.EXPECTED_ORIGIN,
      moduleSrc: '/src/main.ts',
    })
    expect(evaluated.fetchCalls).toEqual([{ input: '/src/pages/MessageCenterView.vue?raw', cache: 'no-store' }])
    expect(evaluated.queryCalls).toEqual([MODULE_SCRIPT_SELECTOR])
    expect(JSON.stringify(proof)).not.toContain(editedSource)
    expect(JSON.stringify(proof)).not.toContain(APP_ROOT)
  })

  it('rejects missing or unguarded mark-read behavior and shadowed message bubbles at source admission', () => {
    const source = readCurrentPageSource()
    const invalidSources = [
      source.replace('class="action-btn action-mark-read"', 'class="action-btn action-mark-read-removed"'),
      source.replace(/v-if="!message\.read"\r?\n\s*class="action-btn action-mark-read"/u, 'class="action-btn action-mark-read"'),
      source.replace(/(\.message-item \{\r?\n)/u, '$1  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.2);\n'),
    ]

    for (const invalidSource of invalidSources) {
      expect(invalidSource).not.toBe(source)
      const seam = makeReadOnlyFs(invalidSource)
      expect(() => harness.createCurrentMessageSourceProof({ fsApi: seam.fsApi, pathApi: path })).toThrow()
      expect(seam.calls.reads).toEqual([PAGE_SOURCE_PATH])
    }
  })

  it('refuses reparse points, non-files, escaped source paths, and caller-supplied source authority', () => {
    const source = readCurrentPageSource()
    const linked = makeReadOnlyFs(source, { reparseAt: PAGE_SOURCE_PATH })
    expect(() => harness.createCurrentMessageSourceProof({ fsApi: linked.fsApi, pathApi: path })).toThrow()
    expect(linked.calls.reads).toHaveLength(0)

    const directory = makeReadOnlyFs(source, { pageKind: 'directory' })
    expect(() => harness.createCurrentMessageSourceProof({ fsApi: directory.fsApi, pathApi: path })).toThrow()
    expect(directory.calls.reads).toHaveLength(0)

    const escapedRoot = path.resolve(APP_ROOT, '..', 'outside-project')
    const rootOverride = makeReadOnlyFs(source)
    expect(() => harness.createCurrentMessageSourceProof({
      fsApi: rootOverride.fsApi,
      pathApi: path,
      appRoot: escapedRoot,
    })).toThrow()
    expect(rootOverride.calls.reads).toHaveLength(0)

    const pathEscape = makeReadOnlyFs(source)
    expect(() => harness.createCurrentMessageSourceProof({
      fsApi: pathEscape.fsApi,
      pathApi: makeEscapingPathApi(),
    })).toThrow()
    expect(pathEscape.calls.reads).toHaveLength(0)

    const forgedSource = makeReadOnlyFs('caller text is not the current Message Center source')
    expect(() => harness.createCurrentMessageSourceProof({
      fsApi: forgedSource.fsApi,
      pathApi: path,
      sourceText: source,
      source,
      sha256: 'caller-controlled-digest',
    })).toThrow()
    expect(forgedSource.calls.reads.every((candidate) => samePath(candidate, PAGE_SOURCE_PATH))).toBe(true)
  })

  it('refuses forged, copied, inherited, accessor, and cross-handle proofs without observing getters', async () => {
    const source = readCurrentPageSource()
    const first = createCurrentHandle(source).handle
    const second = createCurrentHandle(source).handle
    const getterReads = { handle: 0, info: 0 }
    const accessorPrototype = Object.create(null)
    Object.defineProperty(accessorPrototype, 'sourceText', {
      enumerable: true,
      get() {
        getterReads.handle += 1
        throw new Error('accessor must not execute')
      },
    })
    const accessorHandle = Object.create(accessorPrototype)
    const forgedHandles = [
      Object.freeze({ sourceText: source, appRoot: APP_ROOT }),
      { ...first },
      Object.create(first),
      accessorHandle,
    ]

    for (const forged of forgedHandles) {
      expect(() => harness.currentPageProofExpression(forged)).toThrow()
    }
    expect(getterReads.handle).toBe(0)

    const evaluated = await evaluateCurrentPageProof(first, { responseText: source })
    expect(proofError(evaluated.info, second)).toBeInstanceOf(Error)

    const accessorInfo = Object.create(null)
    Object.defineProperty(accessorInfo, 'pageLocationStart', {
      enumerable: true,
      get() {
        getterReads.info += 1
        throw new Error('observation getter must not execute')
      },
    })
    expect(proofError(accessorInfo, first)).toBeInstanceOf(Error)

    const infoPrototype = Object.create(null)
    Object.defineProperty(infoPrototype, 'url', {
      get() {
        getterReads.info += 1
        throw new Error('inherited observation getter must not execute')
      },
    })
    expect(proofError(Object.create(infoPrototype), first)).toBeInstanceOf(Error)
    expect(getterReads.info).toBe(0)
  })

  it('rejects a source that changes after the same run captured its current page', async () => {
    const sourceAtRunStart = readCurrentPageSource()
    const { handle, seam } = createCurrentHandle(sourceAtRunStart)
    const sourceServedAfterDrift = sourceAtRunStart + '\n<!-- changed after run start -->'
    const evaluated = await evaluateCurrentPageProof(handle, { responseText: sourceServedAfterDrift })

    expect(seam.calls.reads).toEqual([PAGE_SOURCE_PATH])
    const error = proofError(evaluated.info, handle)
    expect(error).toBeInstanceOf(Error)
    expect(publicErrorText(error)).not.toContain(sourceServedAfterDrift)
  })

  it('rejects wrong source, root, module, locale, and HTTP status through the public proof contract', async () => {
    const source = readCurrentPageSource()
    const handle = createCurrentHandle(source).handle
    const cases = [
      { name: 'different source', options: { responseText: source + '\n<!-- served content differs -->' } },
      { name: 'wrong application root', options: { href: 'http://localhost:5173/#/messages' } },
      { name: 'wrong module entry', options: { moduleSrcs: ['/src/other.ts'] } },
      { name: 'ambiguous module entry', options: { moduleSrcs: ['/src/main.ts', '/src/main.ts?second=1'] } },
      { name: 'wrong locale', options: { htmlLang: 'en-US' } },
      { name: 'non-success response', options: { responseStatus: 503 } },
    ]

    for (const item of cases) {
      const evaluated = await evaluateCurrentPageProof(handle, { responseText: source, ...item.options })
      expect(proofError(evaluated.info, handle), item.name).toBeInstanceOf(Error)
    }
  })

  it.each(['after fetch', 'after response text'])('rejects exact-root drift %s an asynchronous source read', async (driftPoint) => {
    const source = readCurrentPageSource()
    const handle = createCurrentHandle(source).handle
    const movedHash = driftPoint === 'after fetch' ? '#/messages' : '#/settings'
    const evaluated = await evaluateCurrentPageProof(handle, {
      responseText: source,
      afterFetch: driftPoint === 'after fetch' ? (location) => { location.hash = movedHash } : undefined,
      afterText: driftPoint === 'after response text' ? (location) => { location.hash = movedHash } : undefined,
    })

    expect(evaluated.info.pageLocationStart.hash).toBe('#/')
    expect(evaluated.info.pageLocationEnd.hash).toBe(movedHash)
    expect(proofError(evaluated.info, handle)).toBeInstanceOf(Error)
  })

  it('accepts one Vite JSON-string export while never executing its tail', async () => {
    const source = readCurrentPageSource()
    const handle = createCurrentHandle(source).handle
    const responseText = 'export default ' + JSON.stringify(source) + ';\n;globalThis.__currentSourceTailExecuted = true;'
    const evaluated = await evaluateCurrentPageProof(handle, { responseText })
    const proof = harness.assertCurrentOwnedPageProof(evaluated.info, handle)

    expect(proof).toMatchObject({ verified: true, moduleSrc: '/src/main.ts' })
    expect(evaluated.context.__currentSourceTailExecuted).toBeUndefined()
  })

  it('fails closed for missing, repeated, non-string, truncated, and invalid source exports', async () => {
    const source = readCurrentPageSource()
    const handle = createCurrentHandle(source).handle
    const invalidBodies = [
      '/* response does not contain the current source */',
      'export default ' + JSON.stringify(source) + '; export default ' + JSON.stringify(source),
      'export default {}',
      'export default "unterminated',
      'export default "bad\\q"',
    ]

    for (const responseText of invalidBodies) {
      const evaluated = await evaluateCurrentPageProof(handle, { responseText })
      expect(proofError(evaluated.info, handle)).toBeInstanceOf(Error)
      expect(evaluated.context.__currentSourceTailExecuted).toBeUndefined()
    }
  })
})
