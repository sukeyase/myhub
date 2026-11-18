// @vitest-environment node
/**
 * Source-only synthetic checks for App's current folder-tab capture consumer.
 * The two current App method bodies are selected from the colocated App.vue AST
 * and run with typed inputs and controlled capture/activation boundaries.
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
  captureWorkspaceTabState(this: RouterViewCapture): Promise<CaptureReply>
}

type RouterCaptureMethod = RouterViewCapture['captureWorkspaceTabState']

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
}

interface CaptureBoundary {
  page: RouterViewCapture
  started: Deferred<void>
  secondCall: Deferred<void>
  response: Deferred<CaptureReply>
  originalReceivers: RouterViewCapture[]
  replacementMethod: RouterCaptureMethod
  readonly calls: number
  readonly replacementCalls: number
}

interface ActivationBoundary {
  calls: string[]
  tabActivate(tabId: string): Promise<TabActivateReply>
}

interface SyntheticAppContext {
  tabProjection: TabProjection
  $refs: {
    routerView: RouterViewCapture
  }
  _tabStateMounted: boolean
  window: {
    electronAPI: {
      tabActivate(tabId: string): Promise<TabActivateReply>
    }
  }
  console: {
    error(...values: unknown[]): void
  }
  captureActiveFolderTabState?: (this: SyntheticAppContext) => Promise<boolean>
  activateTab?: (this: SyntheticAppContext, tabId: string) => Promise<void>
}

interface TestScope {
  context: SyntheticAppContext
  capture: CaptureBoundary
  activation: ActivationBoundary
}

interface ProjectionChange {
  label: string
  apply(projection: TabProjection): void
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
    tabs: [
      { id: 'folder-tab-a', kind: 'folder-route' },
      { id: 'folder-tab-b', kind: 'folder-route' },
    ],
  }
}

function createCaptureBoundary(expectedCalls: number): CaptureBoundary {
  const started = deferred<void>()
  const secondCall = deferred<void>()
  const response = deferred<CaptureReply>()
  let callCount = 0
  let replacementCallCount = 0
  const originalReceivers: RouterViewCapture[] = []
  const originalMethod: RouterCaptureMethod = async function (this: RouterViewCapture) {
    callCount += 1
    originalReceivers.push(this)
    if (callCount === 1) started.resolve(undefined)
    if (callCount === 2) secondCall.resolve(undefined)
    if (callCount > expectedCalls) {
      throw new Error('Unexpected routerView capture call')
    }
    return response.promise
  }
  const replacementMethod: RouterCaptureMethod = async function () {
    replacementCallCount += 1
    return { success: true }
  }
  const page: RouterViewCapture = { captureWorkspaceTabState: originalMethod }
  return {
    page,
    started,
    secondCall,
    response,
    originalReceivers,
    replacementMethod,
    get calls() {
      return callCount
    },
    get replacementCalls() {
      return replacementCallCount
    },
  }
}

function createActivationBoundary(): ActivationBoundary {
  const calls: string[] = []
  return {
    calls,
    async tabActivate(tabId) {
      calls.push(tabId)
      return { success: true }
    },
  }
}

function createScope(
  projection: TabProjection = confirmedFolderProjection(),
  mounted = true,
  expectedCaptureCalls = 2,
): TestScope {
  const capture = createCaptureBoundary(expectedCaptureCalls)
  const activation = createActivationBoundary()
  const context: SyntheticAppContext = {
    tabProjection: projection,
    $refs: { routerView: capture.page },
    _tabStateMounted: mounted,
    window: {
      electronAPI: {
        tabActivate: tabId => activation.tabActivate(tabId),
      },
    },
    console: {
      error: () => undefined,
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

function track<T>(pending: Promise<unknown>[], promise: Promise<T>): Promise<T> {
  pending.push(promise)
  return promise
}

async function releaseAndDrain(
  scopes: readonly TestScope[],
  pendingMethods: readonly Promise<unknown>[],
): Promise<void> {
  for (const scope of scopes) {
    scope.capture.started.resolve(undefined)
    scope.capture.secondCall.resolve(undefined)
    scope.capture.response.resolve({ success: true })
  }
  await withRealDeadline(
    Promise.allSettled([
      ...scopes.flatMap(scope => [
        scope.capture.started.promise,
        scope.capture.secondCall.promise,
        scope.capture.response.promise,
      ]),
      ...pendingMethods,
    ]).then(() => undefined),
    'Owned App capture and activation promises did not drain',
  )
}

describe('App capture same-object boundaries (source-only synthetic)', () => {
  it('rejects a held acknowledgement when the capture function changes on the same page', async () => {
    const scope = createScope()
    const pendingMethods: Array<Promise<unknown>> = []
    try {
      const captureAttempt = track(
        pendingMethods,
        captureMethod(scope).call(scope.context),
      )
      const activationAttempt = track(
        pendingMethods,
        activateMethod(scope).call(scope.context, 'requested-tab'),
      )
      await withRealDeadline(
        Promise.all([scope.capture.started.promise, scope.capture.secondCall.promise]).then(() => undefined),
        'Both consumers did not start the original page capture',
      )

      const page = scope.context.$refs.routerView
      expect(page).toBe(scope.capture.page)
      page.captureWorkspaceTabState = scope.capture.replacementMethod
      scope.capture.response.resolve({ success: true })

      const [captureResult] = await withRealDeadline(
        Promise.all([captureAttempt, activationAttempt]),
        'Same-page capture replacement methods did not settle',
      )
      expect(captureResult).toBe(false)
      expect(scope.capture.calls).toBe(2)
      expect(scope.capture.replacementCalls).toBe(0)
      expect(scope.capture.originalReceivers).toEqual([page, page])
      expect(scope.activation.calls).toEqual([])
    } finally {
      await releaseAndDrain([scope], pendingMethods)
    }
  })

  it('rejects calls that begin ended and keeps the mounted same-active control', async () => {
    const endedScope = createScope(confirmedFolderProjection(), false, 1)
    const mountedScope = createScope(confirmedFolderProjection(), true, 0)
    const scopes = [endedScope, mountedScope]
    const pendingMethods: Array<Promise<unknown>> = []
    try {
      const endedCaptureAttempt = track(
        pendingMethods,
        captureMethod(endedScope).call(endedScope.context),
      )
      const endedActivationAttempt = track(
        pendingMethods,
        activateMethod(endedScope).call(endedScope.context, 'folder-tab-a'),
      )
      const mountedActivationAttempt = track(
        pendingMethods,
        activateMethod(mountedScope).call(mountedScope.context, 'folder-tab-a'),
      )
      endedScope.capture.response.resolve({ success: true })

      const [endedCaptureResult] = await withRealDeadline(
        Promise.all([
          endedCaptureAttempt,
          endedActivationAttempt,
          mountedActivationAttempt,
        ]),
        'Ended and mounted same-active controls did not settle',
      )
      expect(endedCaptureResult).toBe(false)
      expect(endedScope.capture.calls).toBe(0)
      expect(endedScope.activation.calls).toEqual([])
      expect(mountedScope.capture.calls).toBe(0)
      expect(mountedScope.activation.calls).toEqual(['folder-tab-a'])
    } finally {
      await releaseAndDrain(scopes, pendingMethods)
    }
  })

  it('rejects a held acknowledgement after in-place projection scalar and folder-row changes', async () => {
    const changes: readonly ProjectionChange[] = [
      {
        label: 'revision-only change',
        apply: projection => { projection.revision += 1 },
      },
      {
        label: 'opId-only change',
        apply: projection => { projection.opId += 1 },
      },
      {
        label: 'activeTabId-only change with another folder row still present',
        apply: projection => { projection.activeTabId = 'folder-tab-b' },
      },
      {
        label: 'active surface status-only change',
        apply: projection => { projection.activeSurfaceStatus = 'pending' },
      },
      {
        label: 'active folder row kind change',
        apply: projection => {
          const active = projection.tabs.find(tab => tab.id === projection.activeTabId)
          if (!active) throw new Error('Expected the synthetic active folder row')
          active.kind = 'home'
        },
      },
      {
        label: 'active folder row removal',
        apply: projection => {
          const activeIndex = projection.tabs.findIndex(tab => tab.id === projection.activeTabId)
          if (activeIndex < 0) throw new Error('Expected the synthetic active folder row')
          projection.tabs.splice(activeIndex, 1)
        },
      },
    ]
    const scopes: TestScope[] = []
    const pendingMethods: Array<Promise<unknown>> = []
    try {
      for (const change of changes) {
        const scope = createScope()
        scopes.push(scope)
        const projection = scope.context.tabProjection
        const captureAttempt = track(
          pendingMethods,
          captureMethod(scope).call(scope.context),
        )
        const activationAttempt = track(
          pendingMethods,
          activateMethod(scope).call(scope.context, 'requested-tab'),
        )
        await withRealDeadline(
          Promise.all([scope.capture.started.promise, scope.capture.secondCall.promise]).then(() => undefined),
          change.label + ' consumers did not start capture',
        )

        change.apply(projection)
        expect(scope.context.tabProjection).toBe(projection)
        scope.capture.response.resolve({ success: true })
        const [captureResult] = await withRealDeadline(
          Promise.all([captureAttempt, activationAttempt]),
          change.label + ' consumers did not settle',
        )
        expect(captureResult, change.label).toBe(false)
        expect(scope.capture.calls, change.label).toBe(2)
        expect(scope.activation.calls, change.label).toEqual([])
      }
    } finally {
      await releaseAndDrain(scopes, pendingMethods)
    }
  })
})

