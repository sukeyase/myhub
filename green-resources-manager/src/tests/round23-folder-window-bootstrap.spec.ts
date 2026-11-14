// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import vm from 'node:vm'

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
  settled: () => boolean
}

type ControlledRoute = { name: string; meta: { isFolderWindow: boolean } }

type AppInstance = {
  use: (plugin: unknown) => AppInstance
  mount: () => void
}

type Harness = {
  run: Promise<void>
  route: ControlledRoute
  ready: Deferred<void>
  router: { currentRoute: { value: ControlledRoute }; isReady: ReturnType<typeof vi.fn> }
  app: {
    used: unknown[]
    mountCount: number
    mountKinds: string[]
    mountOrder: number
    readyOrder: number
  }
  cleanup: () => Promise<void>
}

type RunnerApi = {
  buildFixtureDefinition: (tempRoot: string) => { folders: Array<{ id: string; defaultOpenMode: string }> }
  evaluateRound23FolderPageReadiness: (evidence: unknown, expected?: unknown) => { pass: boolean; reasons: string[] }
  evaluateRound23FolderArtifactExecutionContract: (evidence: unknown) => {
    pass: boolean
    satisfiedArtifactNames: string[]
    reasons: string[]
  }
}

const MAIN_SOURCE = readFileSync(resolve(process.cwd(), 'src/main.ts'), 'utf8')
const runner = require('../../scripts/round23-resource-accept.cjs') as RunnerApi

function readyFolderPageEvidence() {
  return {
    route: '#/folder/r23root?pageId=games',
    pageVisible: true,
    preloadAvailable: true,
    loading: false,
    errorVisible: false,
    folderId: 'r23root',
    pageId: 'games',
    contentReady: true,
    contentName: 'Round23 根文件夹',
  }
}

function deferred<T>(): Deferred<T> {
  let done = false
  let resolvePromise!: (value: T) => void
  let rejectPromise!: (error: unknown) => void
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = value => { done = true; resolve(value) }
    rejectPromise = error => { done = true; reject(error) }
  })
  return {
    promise,
    resolve: resolvePromise,
    reject: rejectPromise,
    settled: () => done,
  }
}

function executableMainSource(): string {
  const withoutImports = MAIN_SOURCE
    .split(/\r?\n/)
    .filter(line => !line.trimStart().startsWith('import '))
    .join('\n')
  return withoutImports.replace(/\ninitApp\(\)\s*$/, '')
}

function executeActualMain(deps: {
  createApp: (component: unknown) => AppInstance
  createAppRouter: () => Promise<Harness['router']>
  App: unknown
  createPinia: () => unknown
  FunUI: unknown
  i18n: unknown
}): Promise<void> {
  const code = `
const createApp = __deps.createApp
const App = __deps.App
const createAppRouter = __deps.createAppRouter
const createPinia = __deps.createPinia
const FunUI = __deps.FunUI
const i18n = __deps.i18n
${executableMainSource()}
initApp()
`
  return vm.runInNewContext(code, {
    __deps: deps,
    Promise,
    console,
  }) as Promise<void>
}

function makeHarness(isFolderWindow: boolean, readyFailure?: Error): Harness {
  const ready = deferred<void>()
  const route: ControlledRoute = {
    name: isFolderWindow ? 'folder-window' : 'home',
    meta: { isFolderWindow },
  }
  let order = 0
  const app: Harness['app'] = {
    used: [],
    mountCount: 0,
    mountKinds: [],
    mountOrder: 0,
    readyOrder: 0,
  }
  const router = {
    name: 'router',
    currentRoute: { value: route },
    isReady: vi.fn(() => {
      app.readyOrder = ++order
      return readyFailure ? Promise.reject(readyFailure) : ready.promise
    }),
  }
  const appInstance = {
    use(plugin: unknown) {
      app.used.push(plugin)
      return appInstance
    },
    mount() {
      app.mountCount += 1
      app.mountOrder = ++order
      app.mountKinds.push(router.currentRoute.value.meta.isFolderWindow ? 'folder-init' : 'main-init')
    },
  }
  const createApp = vi.fn(() => appInstance)
  const pinia = { name: 'pinia' }
  const FunUI = { name: 'FunUI' }
  const i18n = { name: 'i18n' }
  const run = executeActualMain({
    createApp,
    createAppRouter: async () => router,
    App: { name: 'App' },
    createPinia: () => pinia,
    FunUI,
    i18n,
  })
  const cleanup = async () => {
    if (!ready.settled()) ready.resolve(undefined)
    await run.catch(() => undefined)
    document.body.replaceChildren()
  }
  return { run, route, ready, router, app, cleanup }
}

async function flushMicrotasks() {
  await Promise.resolve()
  await Promise.resolve()
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('Round 23 folder route readiness and capture contract', () => {
  it('uses only production-valid defaultOpenMode values for every synthetic folder', () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'round23-folder-fixture-contract-'))
    try {
      const fixture = runner.buildFixtureDefinition(tempRoot)
      expect(fixture.folders).toEqual([
        expect.objectContaining({ id: 'r23root', defaultOpenMode: 'expand' }),
        expect.objectContaining({ id: 'r23child', defaultOpenMode: 'expand' }),
        expect.objectContaining({ id: 'r23grand', defaultOpenMode: 'expand' }),
      ])
      expect(fixture.folders.every(folder => ['expand', 'window'].includes(folder.defaultOpenMode))).toBe(true)
    } finally {
      rmSync(tempRoot, { recursive: true, force: true })
    }
  })

  it('requires the exact folder route, page, preload, and loaded fixture content', () => {
    expect(runner.evaluateRound23FolderPageReadiness(readyFolderPageEvidence())).toMatchObject({ pass: true, reasons: [] })
  })

  it.each([
    ['ordinary route with a folder-looking page', { ...readyFolderPageEvidence(), route: '#/games' }],
    ['missing preload', { ...readyFolderPageEvidence(), preloadAvailable: false }],
    ['visible shell while still loading', { ...readyFolderPageEvidence(), loading: true }],
    ['visible page with no fixture content', { ...readyFolderPageEvidence(), contentReady: false, contentName: '' }],
    ['folder identity mismatch', { ...readyFolderPageEvidence(), folderId: 'another-folder' }],
  ])('fails closed for %s', (_label, evidence) => {
    expect(runner.evaluateRound23FolderPageReadiness(evidence).pass).toBe(false)
  })

  it('lists only folder screenshots captured after a ready execution path', () => {
    const evidence = {
      executions: [
        { path: 'resource-library-folder-tree-context-tab', ready: true, artifactName: 'resource-library-folder-tab.png' },
        { path: 'explicit-browser-window', ready: false, artifactName: null },
      ],
      artifacts: [{ name: 'resource-library-folder-tab.png', captured: true, associationValid: true }],
    }

    expect(runner.evaluateRound23FolderArtifactExecutionContract(evidence)).toMatchObject({
      pass: true,
      satisfiedArtifactNames: ['resource-library-folder-tab.png'],
      reasons: [],
    })
  })

  it('does not report a folder screenshot as satisfied when its path did not execute', () => {
    const evidence = {
      executions: [],
      artifacts: [{ name: 'resource-library-folder-window.png', captured: true, associationValid: true }],
    }

    const result = runner.evaluateRound23FolderArtifactExecutionContract(evidence)

    expect(result.pass).toBe(false)
    expect(result.satisfiedArtifactNames).toEqual([])
  })

  it('rejects the old ordinary-card/default-folder screenshot path', () => {
    const evidence = {
      executions: [{ path: 'default-folder-tab', ready: true, artifactName: 'resource-library-folder-tab.png' }],
      artifacts: [{ name: 'resource-library-folder-tab.png', captured: true, associationValid: true }],
    }
    expect(runner.evaluateRound23FolderArtifactExecutionContract(evidence).pass).toBe(false)
  })
})

describe('Round 23 folder-window bootstrap gate', () => {
  it('does not mount or enter main initialization before the initial folder route is ready', async () => {
    const harness = makeHarness(true)
    try {
      await flushMicrotasks()

      expect(harness.router.isReady).toHaveBeenCalledTimes(1)
      expect(harness.app.mountCount).toBe(0)
      expect(harness.app.mountKinds).toEqual([])

      harness.ready.resolve(undefined)
      await harness.run

      expect(harness.app.mountCount).toBe(1)
      expect(harness.app.mountKinds).toEqual(['folder-init'])
      expect(harness.route.meta.isFolderWindow).toBe(true)
      expect(harness.app.used).toHaveLength(4)
      expect(harness.app.readyOrder).toBeLessThan(harness.app.mountOrder)
    } finally {
      await harness.cleanup()
    }
  })

  it('keeps ordinary routes on the same plugin-before-mount order after readiness', async () => {
    const harness = makeHarness(false)
    try {
      await flushMicrotasks()
      expect(harness.app.mountCount).toBe(0)

      harness.ready.resolve(undefined)
      await harness.run

      expect(harness.app.mountKinds).toEqual(['main-init'])
      expect(harness.route.meta.isFolderWindow).toBe(false)
      expect(harness.app.used.map(plugin => (plugin as { name: string }).name)).toEqual(['pinia', 'router', 'FunUI', 'i18n'])
      expect(harness.app.readyOrder).toBeLessThan(harness.app.mountOrder)
    } finally {
      await harness.cleanup()
    }
  })

  it('fails closed on initial router readiness failure without mounting or swallowing the rejection', async () => {
    const failure = new Error('CONTROLLED_INITIAL_ROUTER_READY_FAILURE')
    const harness = makeHarness(true, failure)
    try {
      await expect(harness.run).rejects.toBe(failure)
      expect(harness.router.isReady).toHaveBeenCalledTimes(1)
      expect(harness.app.mountCount).toBe(0)
      expect(harness.app.mountKinds).toEqual([])
    } finally {
      await harness.cleanup()
    }
  })
})
