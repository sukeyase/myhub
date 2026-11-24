/** @vitest-environment node */

import { readFileSync } from 'node:fs'
import { Script, createContext } from 'node:vm'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const REAL_DEADLINE_MS = 1000
const APP_SOURCE_PATH = fileURLToPath(new URL('../../App.vue', import.meta.url))
const VERSION_METHOD_NAME = 'onVersionModalClose'

interface VersionSettings {
  hasShowUpdateDialog?: boolean
  profileLabel: string
}

interface SettingsPersistenceBoundary {
  loadSettingsResult(): Promise<{ ok: boolean; settings?: VersionSettings }>
  saveSettingsPatch(patch: Partial<VersionSettings>): Promise<boolean>
}

interface VersionModalContext {
  showVersionModal: boolean
}

interface VersionModalCloseMethod {
  (this: VersionModalContext): Promise<boolean>
}

interface WarningConsole {
  warn(message: string, error?: unknown): void
}

interface WarningRecord {
  message: string
  error: unknown
}

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
  release(): void
}

interface PromiseScope {
  defer<T>(fallback: T): Deferred<T>
  track<T>(promise: Promise<T>): Promise<T>
  releaseAndDrain(): Promise<void>
}

function getTypeScriptScript(source: string): string {
  const openTag = '<script lang="ts">'
  const closeTag = '</script>'
  const openStart = source.indexOf(openTag)
  if (openStart < 0 || source.indexOf(openTag, openStart + openTag.length) >= 0) {
    throw new Error('Expected exactly one <script lang="ts"> in the current App.vue source')
  }

  const scriptStart = openStart + openTag.length
  const closeStart = source.indexOf(closeTag, scriptStart)
  if (closeStart < 0) throw new Error('The current App.vue TypeScript script has no closing tag')
  return source.slice(scriptStart, closeStart)
}

function staticPropertyName(name: ts.PropertyName | undefined): string | undefined {
  if (
    name &&
    (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name))
  ) {
    return name.text
  }
  return undefined
}

function hasStaticName(element: ts.ObjectLiteralElementLike, expected: string): boolean {
  if (
    ts.isPropertyAssignment(element) ||
    ts.isMethodDeclaration(element) ||
    ts.isShorthandPropertyAssignment(element) ||
    ts.isGetAccessorDeclaration(element) ||
    ts.isSetAccessorDeclaration(element)
  ) {
    return staticPropertyName(element.name) === expected
  }
  return false
}

function selectCurrentVersionCloseMethod(): string {
  const appSource = readFileSync(APP_SOURCE_PATH, 'utf8')
  const scriptText = getTypeScriptScript(appSource)
  const syntaxDiagnostics = ts.transpileModule(scriptText, {
    compilerOptions: {
      target: ts.ScriptTarget.Latest,
      module: ts.ModuleKind.ESNext,
    },
    reportDiagnostics: true,
  }).diagnostics ?? []
  if (syntaxDiagnostics.some(diagnostic => diagnostic.category === ts.DiagnosticCategory.Error)) {
    throw new Error('The current App.vue TypeScript script did not parse cleanly')
  }

  const sourceFile = ts.createSourceFile(
    APP_SOURCE_PATH,
    scriptText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  )

  const defaultExports = sourceFile.statements
    .filter(ts.isExportAssignment)
    .filter(statement => !statement.isExportEquals)
  const defaultExport = defaultExports[0]
  if (
    defaultExports.length !== 1 ||
    !defaultExport ||
    !ts.isObjectLiteralExpression(defaultExport.expression)
  ) {
    throw new Error('Expected one export-default object in the current App.vue TypeScript script')
  }

  const exportObject = defaultExport.expression
  const methodsMembers = exportObject.properties.filter(element => hasStaticName(element, 'methods'))
  const methodsMember = methodsMembers[0]
  if (methodsMembers.length !== 1 || !methodsMember || !ts.isPropertyAssignment(methodsMember)) {
    throw new Error('Expected one export-default methods property in the current App.vue source')
  }

  const methodsValue = methodsMember.initializer
  if (!ts.isObjectLiteralExpression(methodsValue)) {
    throw new Error('Expected export-default methods to be an object literal in the current App.vue source')
  }

  const targetMethods = methodsValue.properties.filter(element =>
    hasStaticName(element, VERSION_METHOD_NAME),
  )
  const targetMethod = targetMethods[0]
  if (targetMethods.length !== 1 || !targetMethod || !ts.isMethodDeclaration(targetMethod)) {
    throw new Error(`Expected one actual methods.${VERSION_METHOD_NAME} declaration in App.vue`)
  }
  return targetMethod.getText(sourceFile)
}

const selectedMethodText = selectCurrentVersionCloseMethod()
const transpiledMethod = ts.transpile(
  `(() => ({\n${selectedMethodText}\n}).${VERSION_METHOD_NAME})()`,
  {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.None,
  },
  APP_SOURCE_PATH,
)
const methodScript = new Script(transpiledMethod, { filename: APP_SOURCE_PATH })

function isVersionModalCloseMethod(value: unknown): value is VersionModalCloseMethod {
  return typeof value === 'function'
}

function bindCurrentMethod(
  saveManager: SettingsPersistenceBoundary,
  consoleBoundary: WarningConsole,
): VersionModalCloseMethod {
  const vmContext = createContext({ saveManager, console: consoleBoundary })
  const candidate: unknown = methodScript.runInNewContext(vmContext, {
    timeout: REAL_DEADLINE_MS,
  })
  if (!isVersionModalCloseMethod(candidate)) {
    throw new Error(`The selected App.vue ${VERSION_METHOD_NAME} did not evaluate to a function`)
  }
  return candidate
}

function createPromiseScope(): PromiseScope {
  const pendingPromises: Promise<unknown>[] = []
  const releaseActions: Array<() => void> = []

  function track<T>(promise: Promise<T>): Promise<T> {
    pendingPromises.push(promise)
    return promise
  }

  function defer<T>(fallback: T): Deferred<T> {
    let resolvePromise: (value: T | PromiseLike<T>) => void = () => {
      throw new Error('Deferred promise was not initialized')
    }
    let rejectPromise: (reason?: unknown) => void = () => {
      throw new Error('Deferred promise was not initialized')
    }
    let settled = false
    const promise = new Promise<T>((resolve, reject) => {
      resolvePromise = resolve
      rejectPromise = reject
    })

    const resolve = (value: T): void => {
      if (settled) return
      settled = true
      resolvePromise(value)
    }
    const reject = (reason: unknown): void => {
      if (settled) return
      settled = true
      rejectPromise(reason)
    }
    const release = (): void => resolve(fallback)
    releaseActions.push(release)
    track(promise)
    return { promise, resolve, reject, release }
  }

  async function releaseAndDrain(): Promise<void> {
    for (const release of releaseActions) release()
    await Promise.allSettled(pendingPromises)
  }

  return { defer, track, releaseAndDrain }
}

function observeSettlement(scope: PromiseScope, promise: Promise<unknown>): () => boolean {
  let settled = false
  scope.track(promise.then(
    () => { settled = true },
    () => { settled = true },
  ))
  return () => settled
}

async function flushPromiseContinuations(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

async function settleBeforeRealDeadline<T>(promise: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} did not settle within ${REAL_DEADLINE_MS}ms`)),
      REAL_DEADLINE_MS,
    )
  })
  try {
    return await Promise.race([promise, deadline])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function createWarningBoundary(records: WarningRecord[]): WarningConsole {
  return {
    warn(message, error) {
      records.push({ message, error })
    },
  }
}

describe('source-derived App.vue version notice save boundary', () => {
  it('closes while load is held, then awaits the exact save payload and true acknowledgement', async () => {
    const scope = createPromiseScope()
    try {
      const settings: VersionSettings = {
        hasShowUpdateDialog: false,
        profileLabel: 'controlled settings',
      }
      const loadGate = scope.defer<{ ok: boolean; settings?: VersionSettings }>({ ok: false })
      const saveGate = scope.defer<boolean>(false)
      const warnings: WarningRecord[] = []
      const loadCalls: number[] = []
      const saveCalls: Array<Partial<VersionSettings>> = []
      const saveManager: SettingsPersistenceBoundary = {
        loadSettingsResult() {
          loadCalls.push(1)
          return scope.track(loadGate.promise)
        },
        saveSettingsPatch(patch) {
          saveCalls.push(patch)
          return scope.track(saveGate.promise)
        },
      }
      const context: VersionModalContext = { showVersionModal: true }
      const method = bindCurrentMethod(saveManager, createWarningBoundary(warnings))
      const methodPromise = scope.track(method.call(context))
      const hasSettled = observeSettlement(scope, methodPromise)

      await flushPromiseContinuations()
      expect(context.showVersionModal).toBe(false)
      expect(loadCalls).toHaveLength(1)
      expect(saveCalls).toHaveLength(0)
      expect(hasSettled()).toBe(false)

      loadGate.resolve({ ok: true, settings })
      await flushPromiseContinuations()
      expect(settings.hasShowUpdateDialog).toBe(false)
      expect(saveCalls).toHaveLength(1)
      expect(saveCalls[0]).toEqual({ hasShowUpdateDialog: true })
      expect(hasSettled()).toBe(false)

      saveGate.resolve(true)
      const result = await settleBeforeRealDeadline(methodPromise, 'true save acknowledgement')
      expect(result).toBe(true)
      expect(warnings).toEqual([])
    } finally {
      await scope.releaseAndDrain()
    }
  }, REAL_DEADLINE_MS)

  it('returns false after a false save or a rejected save', async () => {
    for (const outcome of ['false', 'reject'] as const) {
      const scope = createPromiseScope()
      try {
        const settings: VersionSettings = { profileLabel: `controlled ${outcome}` }
        const saveGate = scope.defer<boolean>(false)
        const warnings: WarningRecord[] = []
        const saveCalls: Array<Partial<VersionSettings>> = []
        const saveManager: SettingsPersistenceBoundary = {
          loadSettingsResult() {
            return scope.track(Promise.resolve({ ok: true, settings }))
          },
          saveSettingsPatch(patch) {
            saveCalls.push(patch)
            return scope.track(saveGate.promise)
          },
        }
        const context: VersionModalContext = { showVersionModal: true }
        const methodPromise = scope.track(
          bindCurrentMethod(saveManager, createWarningBoundary(warnings)).call(context),
        )
        const hasSettled = observeSettlement(scope, methodPromise)

        await flushPromiseContinuations()
        expect(context.showVersionModal).toBe(false)
        expect(saveCalls).toHaveLength(1)
        expect(saveCalls[0]).toEqual({ hasShowUpdateDialog: true })
        expect(settings.hasShowUpdateDialog).toBeUndefined()
        expect(hasSettled()).toBe(false)

        const failure = new Error(`controlled ${outcome} save failure`)
        if (outcome === 'false') saveGate.resolve(false)
        else saveGate.reject(failure)

        const result = await settleBeforeRealDeadline(methodPromise, `${outcome} save result`)
        expect(result).toBe(false)
        if (outcome === 'false') {
          expect(warnings).toEqual([])
        } else {
          expect(warnings).toEqual([{
            message: '保存 hasShowUpdateDialog 失败:',
            error: failure,
          }])
        }
      } finally {
        await scope.releaseAndDrain()
      }
    }
  }, REAL_DEADLINE_MS)

  it('does not save after failed or rejected settings reads', async () => {
    const loadCases: Array<
      | { kind: 'failed'; value: { ok: false; settings: VersionSettings } }
      | { kind: 'reject'; error: Error }
    > = [
      { kind: 'failed', value: { ok: false, settings: { profileLabel: 'fallback' } } },
      { kind: 'reject', error: new Error('controlled load failure') },
    ]

    for (const loadCase of loadCases) {
      const scope = createPromiseScope()
      try {
        const warnings: WarningRecord[] = []
        const loadCalls: number[] = []
        const saveCalls: Array<Partial<VersionSettings>> = []
        const loadPromise: Promise<{ ok: boolean; settings?: VersionSettings }> =
          loadCase.kind === 'reject'
            ? Promise.reject(loadCase.error)
            : Promise.resolve(loadCase.value)
        const saveManager: SettingsPersistenceBoundary = {
          loadSettingsResult() {
            loadCalls.push(1)
            return scope.track(loadPromise)
          },
          saveSettingsPatch(patch) {
            saveCalls.push(patch)
            return scope.track(Promise.resolve(true))
          },
        }
        const context: VersionModalContext = { showVersionModal: true }
        const methodPromise = scope.track(
          bindCurrentMethod(saveManager, createWarningBoundary(warnings)).call(context),
        )

        expect(context.showVersionModal).toBe(false)
        const result = await settleBeforeRealDeadline(methodPromise, `${loadCase.kind} load result`)
        expect(result).toBe(false)
        expect(loadCalls).toHaveLength(1)
        expect(saveCalls).toHaveLength(0)
        if (loadCase.kind === 'reject') {
          expect(warnings).toEqual([{
            message: '保存 hasShowUpdateDialog 失败:',
            error: loadCase.error,
          }])
        } else {
          expect(warnings).toEqual([])
        }
      } finally {
        await scope.releaseAndDrain()
      }
    }
  }, REAL_DEADLINE_MS)
})
