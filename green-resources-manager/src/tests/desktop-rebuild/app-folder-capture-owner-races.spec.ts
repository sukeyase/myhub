// @vitest-environment node
/**
 * Source-only synthetic tripwires for App's current folder-tab capture consumer.
 * The AST-selected methods run with typed public context and controlled boundaries;
 * this file never imports, mounts, or starts the real App component.
 */
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { fileURLToPath } from 'node:url'
import { parse as parseVueSfc } from '@vue/compiler-sfc'
import * as ts from 'typescript'
import { describe, expect, it } from 'vitest'

type AppMethodName = 'captureActiveFolderTabState' | 'activateTab'

interface SelectedAppMethods {
  path: string
  capture: string
  activate: string
}

interface TabProjectionEntry {
  id: string
  kind: 'folder-route' | 'home'
}

interface TabProjection {
  revision: number
  opId: number
  activeTabId: string
  pendingTabId: string | null
  activeSurfaceStatus: 'confirmed' | 'pending'
  tabs: TabProjectionEntry[]
}

interface CaptureReply {
  success: boolean
}

interface TabActivateReply {
  success: boolean
  error?: string
}

interface RouterViewCapture {
  captureWorkspaceTabState(): Promise<CaptureReply>
}

interface ActivationBoundary {
  calls: string[]
  firstCall: Deferred<string | null>
  tabActivate(tabId: string): Promise<TabActivateReply>
}

interface CaptureBoundary {
  page: RouterViewCapture
  started: Deferred<void>
  secondCall: Deferred<void>
  response: Deferred<CaptureReply>
  calls: number
}

interface SyntheticAppContext {
  tabProjection: TabProjection
  $refs: {
    routerView?: RouterViewCapture
  }
  _tabStateMounted: boolean
  window: {
    electronAPI?: {
      tabActivate?: (tabId: string) => Promise<TabActivateReply>
    }
  }
  console: {
    error: (...values: unknown[]) => void
  }
  captureActiveFolderTabState?: (this: SyntheticAppContext) => Promise<boolean>
  activateTab?: (this: SyntheticAppContext, tabId: string) => Promise<void>
}

interface TestScope {
  context: SyntheticAppContext
  capture: CaptureBoundary
  activation: ActivationBoundary
}

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
}

const REAL_DEADLINE_MS = 1000

function deferred<T>(): Deferred<T> {
  let resolvePromise: (value: T) => void = () => {
    throw new Error('Deferred resolve called before Promise initialization')
  }
  let rejectPromise: (reason: unknown) => void = () => {
    throw new Error('Deferred reject called before Promise initialization')
  }
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  return {
    promise,
    resolve: value => resolvePromise(value),
    reject: reason => rejectPromise(reason),
  }
}

function withRealDeadline<T>(promise: Promise<T>, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      reject(new Error(label + ' exceeded ' + REAL_DEADLINE_MS + 'ms'))
    }, REAL_DEADLINE_MS)
    promise.then(
      value => {
        globalThis.clearTimeout(timer)
        resolve(value)
      },
      error => {
        globalThis.clearTimeout(timer)
        reject(error)
      },
    )
  })
}

function propertyNameIs(name: ts.PropertyName | undefined, expected: string): boolean {
  return Boolean(
    name
    && (ts.isIdentifier(name) || ts.isStringLiteral(name))
    && name.text === expected,
  )
}

function uniqueMethod(
  methodsObject: ts.ObjectLiteralExpression,
  name: AppMethodName,
): ts.MethodDeclaration {
  const candidates = methodsObject.properties.filter(
    (property): property is ts.MethodDeclaration =>
      ts.isMethodDeclaration(property) && propertyNameIs(property.name, name),
  )
  const candidate = candidates[0]
  if (candidates.length !== 1 || !candidate || !candidate.body) {
    throw new Error('Expected exactly one current App.vue methods.' + name + ' method')
  }
  return candidate
}

function selectAppMethods(): SelectedAppMethods {
  const appPath = fileURLToPath(new URL('../../App.vue', import.meta.url))
  const appSource = readFileSync(appPath, 'utf8')
  const parsed = parseVueSfc(appSource, { filename: appPath })
  if (parsed.errors.length > 0) {
    throw new Error('Could not parse current App.vue SFC: ' + appPath)
  }
  const script = parsed.descriptor.script
  if (!script) {
    throw new Error('Current App.vue has no ordinary TypeScript script block: ' + appPath)
  }

  const sourceFile = ts.createSourceFile(
    appPath,
    script.content,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  )
  const defaultExports = sourceFile.statements.filter(
    (statement): statement is ts.ExportAssignment =>
      ts.isExportAssignment(statement) && !statement.isExportEquals,
  )
  const defaultExport = defaultExports[0]
  if (defaultExports.length !== 1 || !defaultExport || !ts.isObjectLiteralExpression(defaultExport.expression)) {
    throw new Error('Expected one object-literal export default in current App.vue: ' + appPath)
  }

  const methodsProperties = defaultExport.expression.properties.filter(
    (property): property is ts.PropertyAssignment =>
      ts.isPropertyAssignment(property) && propertyNameIs(property.name, 'methods'),
  )
  const methodsProperty = methodsProperties[0]
  if (methodsProperties.length !== 1 || !methodsProperty || !ts.isObjectLiteralExpression(methodsProperty.initializer)) {
    throw new Error('Expected one object-literal export default.methods in current App.vue: ' + appPath)
  }

  const captureMethod = uniqueMethod(methodsProperty.initializer, 'captureActiveFolderTabState')
  const activateMethod = uniqueMethod(methodsProperty.initializer, 'activateTab')
  return {
    path: appPath,
    capture: captureMethod.getText(sourceFile),
    activate: activateMethod.getText(sourceFile),
  }
}

const APP_METHODS = selectAppMethods()

function installSourceMethod(
  context: SyntheticAppContext,
  name: AppMethodName,
  methods: SelectedAppMethods,
): void {
  const source = name === 'captureActiveFolderTabState'
    ? 'context.captureActiveFolderTabState = ({ ' + methods.capture + ' }).captureActiveFolderTabState;'
    : 'context.activateTab = ({ ' + methods.activate + ' }).activateTab;'
  const javascript = ts.transpile(source, {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.None,
  })
  runInNewContext(
    javascript,
    {
      context,
      window: context.window,
      console: context.console,
    },
    { filename: methods.path + '#' + name },
  )
}

function installSourceMethods(context: SyntheticAppContext): void {
  installSourceMethod(context, 'captureActiveFolderTabState', APP_METHODS)
  installSourceMethod(context, 'activateTab', APP_METHODS)
}

function confirmedFolderProjection(): TabProjection {
  return {
    revision: 12,
    opId: 41,
    activeTabId: 'folder-tab-a',
    pendingTabId: null,
    activeSurfaceStatus: 'confirmed',
    tabs: [{ id: 'folder-tab-a', kind: 'folder-route' }],
  }
}

function createCaptureBoundary(expectedCalls: number): CaptureBoundary {
  const started = deferred<void>()
  const secondCall = deferred<void>()
  const response = deferred<CaptureReply>()
  let calls = 0
  const page: RouterViewCapture = {
    captureWorkspaceTabState() {
      calls += 1
      if (calls === 1) started.resolve(undefined)
      if (calls === 2) secondCall.resolve(undefined)
      if (calls > expectedCalls) {
        return Promise.reject(new Error('Unexpected routerView capture call'))
      }
      return response.promise
    },
  }
  return {
    page,
    started,
    secondCall,
    response,
    get calls() {
      return calls
    },
  }
}

function createActivationBoundary(): ActivationBoundary {
  const calls: string[] = []
  const firstCall = deferred<string | null>()
  return {
    calls,
    firstCall,
    async tabActivate(tabId) {
      calls.push(tabId)
      firstCall.resolve(tabId)
      return { success: true }
    },
  }
}

function createScope(
  capture: CaptureBoundary,
  activation: ActivationBoundary,
  projection: TabProjection = confirmedFolderProjection(),
): TestScope {
  const consoleErrors: unknown[][] = []
  const context: SyntheticAppContext = {
    tabProjection: projection,
    $refs: { routerView: capture.page },
    _tabStateMounted: true,
    window: {
      electronAPI: {
        tabActivate: tabId => activation.tabActivate(tabId),
      },
    },
    console: {
      error: (...values) => {
        consoleErrors.push(values)
      },
    },
  }
  installSourceMethods(context)
  return { context, capture, activation }
}

function captureMethod(scope: TestScope): (this: SyntheticAppContext) => Promise<boolean> {
  const method = scope.context.captureActiveFolderTabState
  if (typeof method !== 'function') {
    throw new Error('The AST-selected current App capture method was not installed')
  }
  return method
}

function activateMethod(scope: TestScope): (this: SyntheticAppContext, tabId: string) => Promise<void> {
  const method = scope.context.activateTab
  if (typeof method !== 'function') {
    throw new Error('The AST-selected current App activate method was not installed')
  }
  return method
}

function record<T>(pending: Array<Promise<unknown>>, promise: Promise<T>): Promise<T> {
  pending.push(promise)
  return promise
}

async function releaseAndDrain(
  captures: readonly CaptureBoundary[],
  activations: readonly ActivationBoundary[],
  pendingMethods: readonly Promise<unknown>[],
): Promise<void> {
  for (const capture of captures) {
    capture.started.resolve(undefined)
    capture.secondCall.resolve(undefined)
    capture.response.resolve({ success: true })
  }
  for (const activation of activations) {
    activation.firstCall.resolve(null)
  }
  await withRealDeadline(
    Promise.allSettled([
      ...captures.flatMap(capture => [
        capture.started.promise,
        capture.secondCall.promise,
        capture.response.promise,
      ]),
      ...activations.map(activation => activation.firstCall.promise),
      ...pendingMethods,
    ]).then(() => undefined),
    'Owned App capture/activation promises did not drain',
  )
}

describe('App folder capture owner races (source-only synthetic)', () => {
  it('keeps the current confirmed folder scope and admits only a true capture', async () => {
    const captures: CaptureBoundary[] = []
    const activations: ActivationBoundary[] = []
    const pendingMethods: Array<Promise<unknown>> = []
    const openScope = (expectedCalls = 1): TestScope => {
      const capture = createCaptureBoundary(expectedCalls)
      const activation = createActivationBoundary()
      captures.push(capture)
      activations.push(activation)
      return createScope(capture, activation)
    }

    try {
      const trueCaptureScope = openScope()
      const trueCapture = record(
        pendingMethods,
        captureMethod(trueCaptureScope).call(trueCaptureScope.context),
      )
      await withRealDeadline(trueCaptureScope.capture.started.promise, 'True capture did not start')
      trueCaptureScope.capture.response.resolve({ success: true })
      expect(await withRealDeadline(trueCapture, 'True capture did not settle')).toBe(true)
      expect(trueCaptureScope.capture.calls).toBe(1)

      const trueActivationScope = openScope()
      const trueActivation = record(
        pendingMethods,
        activateMethod(trueActivationScope).call(trueActivationScope.context, 'requested-tab'),
      )
      await withRealDeadline(trueActivationScope.capture.started.promise, 'True activation capture did not start')
      expect(trueActivationScope.activation.calls).toEqual([])
      trueActivationScope.capture.response.resolve({ success: true })
      await withRealDeadline(trueActivation, 'True activation did not settle')
      expect(trueActivationScope.activation.calls).toEqual(['requested-tab'])
      expect(trueActivationScope.capture.calls).toBe(1)

      const falseCaptureScope = openScope()
      const falseCapture = record(
        pendingMethods,
        captureMethod(falseCaptureScope).call(falseCaptureScope.context),
      )
      await withRealDeadline(falseCaptureScope.capture.started.promise, 'False capture did not start')
      falseCaptureScope.capture.response.resolve({ success: false })
      expect(await withRealDeadline(falseCapture, 'False capture did not settle')).toBe(false)
      expect(falseCaptureScope.capture.calls).toBe(1)

      const falseActivationScope = openScope()
      const falseActivation = record(
        pendingMethods,
        activateMethod(falseActivationScope).call(falseActivationScope.context, 'requested-tab'),
      )
      await withRealDeadline(falseActivationScope.capture.started.promise, 'False activation capture did not start')
      expect(falseActivationScope.activation.calls).toEqual([])
      falseActivationScope.capture.response.resolve({ success: false })
      await withRealDeadline(falseActivation, 'False activation did not settle')
      expect(falseActivationScope.activation.calls).toEqual([])
      expect(falseActivationScope.capture.calls).toBe(1)

      const rejectedCaptureScope = openScope()
      const rejectedCapture = record(
        pendingMethods,
        captureMethod(rejectedCaptureScope).call(rejectedCaptureScope.context),
      )
      await withRealDeadline(rejectedCaptureScope.capture.started.promise, 'Rejected capture did not start')
      rejectedCaptureScope.capture.response.reject(new Error('controlled capture rejection'))
      expect(await withRealDeadline(rejectedCapture, 'Rejected capture did not settle')).toBe(false)
      expect(rejectedCaptureScope.capture.calls).toBe(1)

      const rejectedActivationScope = openScope()
      const rejectedActivation = record(
        pendingMethods,
        activateMethod(rejectedActivationScope).call(rejectedActivationScope.context, 'requested-tab'),
      )
      await withRealDeadline(rejectedActivationScope.capture.started.promise, 'Rejected activation capture did not start')
      expect(rejectedActivationScope.activation.calls).toEqual([])
      rejectedActivationScope.capture.response.reject(new Error('controlled capture rejection'))
      await withRealDeadline(rejectedActivation, 'Rejected activation did not settle')
      expect(rejectedActivationScope.activation.calls).toEqual([])
      expect(rejectedActivationScope.capture.calls).toBe(1)
    } finally {
      await releaseAndDrain(captures, activations, pendingMethods)
    }
  })

  it('blocks a held true ACK after the public tab projection changes', async () => {
    const capture = createCaptureBoundary(2)
    const activation = createActivationBoundary()
    const pendingMethods: Array<Promise<unknown>> = []
    try {
      const scope = createScope(capture, activation)
      const directCapture = record(
        pendingMethods,
        captureMethod(scope).call(scope.context),
      )
      const activationAttempt = record(
        pendingMethods,
        activateMethod(scope).call(scope.context, 'requested-tab'),
      )
      await withRealDeadline(capture.started.promise, 'Projection-race capture did not start')
      await withRealDeadline(capture.secondCall.promise, 'Projection-race consumer did not capture')
      scope.context.tabProjection = {
        revision: 13,
        opId: 42,
        activeTabId: 'folder-tab-b',
        pendingTabId: 'folder-tab-c',
        activeSurfaceStatus: 'pending',
        tabs: [
          { id: 'folder-tab-b', kind: 'folder-route' },
          { id: 'folder-tab-c', kind: 'folder-route' },
        ],
      }
      capture.response.resolve({ success: true })
      const [captureResult] = await withRealDeadline(
        Promise.all([directCapture, activationAttempt]),
        'Projection-race methods did not settle',
      )
      expect({
        captureResult,
        activationCalls: activation.calls,
      }).toEqual({
        captureResult: false,
        activationCalls: [],
      })
      expect(capture.calls).toBe(2)
    } finally {
      await releaseAndDrain([capture], [activation], pendingMethods)
    }
  })

  it('blocks a held true ACK after the routerView public capture provider is replaced', async () => {
    const oldCapture = createCaptureBoundary(2)
    const replacementCapture = createCaptureBoundary(1)
    const activation = createActivationBoundary()
    const pendingMethods: Array<Promise<unknown>> = []
    try {
      const scope = createScope(oldCapture, activation)
      const directCapture = record(
        pendingMethods,
        captureMethod(scope).call(scope.context),
      )
      const activationAttempt = record(
        pendingMethods,
        activateMethod(scope).call(scope.context, 'requested-tab'),
      )
      await withRealDeadline(oldCapture.started.promise, 'Old routerView capture did not start')
      await withRealDeadline(oldCapture.secondCall.promise, 'Old routerView consumer did not capture')
      scope.context.$refs.routerView = replacementCapture.page
      oldCapture.response.resolve({ success: true })
      replacementCapture.response.resolve({ success: true })
      const [captureResult] = await withRealDeadline(
        Promise.all([directCapture, activationAttempt]),
        'routerView replacement methods did not settle',
      )
      expect({
        captureResult,
        activationCalls: activation.calls,
      }).toEqual({
        captureResult: false,
        activationCalls: [],
      })
      expect(oldCapture.calls).toBe(2)
      expect(replacementCapture.calls).toBe(0)
    } finally {
      await releaseAndDrain([oldCapture, replacementCapture], [activation], pendingMethods)
    }
  })

  it('blocks a held true ACK after the App ended marker changes', async () => {
    const capture = createCaptureBoundary(2)
    const activation = createActivationBoundary()
    const pendingMethods: Array<Promise<unknown>> = []
    try {
      const scope = createScope(capture, activation)
      const directCapture = record(
        pendingMethods,
        captureMethod(scope).call(scope.context),
      )
      const activationAttempt = record(
        pendingMethods,
        activateMethod(scope).call(scope.context, 'requested-tab'),
      )
      await withRealDeadline(capture.started.promise, 'Ended-marker capture did not start')
      await withRealDeadline(capture.secondCall.promise, 'Ended-marker consumer did not capture')
      // Mirrors App.beforeUnmount's marker transition in a typed synthetic context.
      // It does not mount, unmount, or mutate a real Vue instance.
      scope.context._tabStateMounted = false
      capture.response.resolve({ success: true })
      const [captureResult] = await withRealDeadline(
        Promise.all([directCapture, activationAttempt]),
        'Ended-marker methods did not settle',
      )
      expect({
        captureResult,
        activationCalls: activation.calls,
      }).toEqual({
        captureResult: false,
        activationCalls: [],
      })
      expect(capture.calls).toBe(2)
    } finally {
      await releaseAndDrain([capture], [activation], pendingMethods)
    }
  })
})

