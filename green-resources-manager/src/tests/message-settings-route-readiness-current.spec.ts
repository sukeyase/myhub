import { NodeTypes } from '@vue/compiler-dom'
import { parse as parseSfc } from '@vue/compiler-sfc'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import * as path from 'node:path'
import { URL } from 'node:url'
import { createApp, h, nextTick } from 'vue'
import { createRouter, createWebHashHistory, RouterView } from 'vue-router'
import { describe, expect, it, vi } from 'vitest'

const requireFromSpec = createRequire(path.resolve(process.cwd(), 'src/tests/message-settings-route-readiness-current.spec.cjs'))
const runner: any = requireFromSpec('../../scripts/round23-message-center-r4-visual.cjs')
const ROUTE_READINESS_OBSERVER_KEY = '__grmRouteReadinessObserver'
const OBSERVED_EVENT_TYPES = new Set(['route-changed', 'error', 'unhandledrejection'])
const SETTINGS_VIEW_PATH = path.resolve(process.cwd(), 'src/pages/SettingsView.vue')

type StaticRoot = {
  tag: string
  attributes: Record<string, string | true>
}

function readCurrentSettingsMain(): StaticRoot {
  const parsed = parseSfc(readFileSync(SETTINGS_VIEW_PATH, 'utf8'), { filename: SETTINGS_VIEW_PATH })
  if (parsed.errors.length > 0) throw new Error('SettingsView.vue did not parse without compiler errors')
  const templateAst: any = parsed.descriptor.template?.ast
  if (!templateAst) throw new Error('SettingsView.vue compiler did not produce a template AST')

  const candidates: Array<{ node: any; conditional: boolean }> = []
  const visit = (node: any, conditionalAncestor: boolean) => {
    if (!node || typeof node !== 'object') return
    const isElement = node.type === NodeTypes.ELEMENT
    const props = isElement && Array.isArray(node.props) ? node.props : []
    const classAttribute = props.find((prop: any) =>
      prop.type === NodeTypes.ATTRIBUTE && prop.name === 'class')
    const staticClasses = classAttribute?.value?.content
    const hasConditionalDirective = props.some((prop: any) =>
      prop.type === NodeTypes.DIRECTIVE && ['if', 'else-if', 'for'].includes(prop.name))
    const conditional = conditionalAncestor || hasConditionalDirective

    if (isElement && node.tag === 'section' && typeof staticClasses === 'string' &&
        staticClasses.split(/\s+/u).includes('settings-main')) {
      candidates.push({ node, conditional })
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) visit(child, conditional)
    }
  }
  visit(templateAst, false)

  if (candidates.length !== 1 || candidates[0].conditional) {
    throw new Error('SettingsView.vue must contain exactly one unconditional settings-main section')
  }

  const section = candidates[0].node
  const attributes: Record<string, string | true> = {}
  for (const prop of section.props) {
    if (prop.type !== NodeTypes.ATTRIBUTE) {
      throw new Error('SettingsView.vue settings-main root contains a non-static attribute')
    }
    attributes[prop.name] = prop.value ? prop.value.content : true
  }
  if (attributes['data-testid'] !== 'settings-content') {
    throw new Error('SettingsView.vue settings-main root identity changed')
  }
  return { tag: section.tag, attributes }
}

const CURRENT_SETTINGS_MAIN = readCurrentSettingsMain()

function setOwnedRect(element: HTMLElement) {
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ x: 0, y: 0, top: 0, left: 0, right: 900, bottom: 700, width: 900, height: 700 }),
  })
  Object.defineProperty(element, 'getClientRects', { configurable: true, value: () => [{}] })
}

type ListenerCall = { type: string; listener: EventListenerOrEventListenerObject }

function installOwnedListenerTracker() {
  const calls: { added: ListenerCall[]; removed: ListenerCall[] } = { added: [], removed: [] }
  const originalAdd = window.addEventListener.bind(window)
  const originalRemove = window.removeEventListener.bind(window)
  const addSpy = vi.spyOn(window, 'addEventListener')
  const removeSpy = vi.spyOn(window, 'removeEventListener')

  ;(addSpy as any).mockImplementation((type: string, listener: EventListenerOrEventListenerObject | null, options?: any) => {
    if (listener && OBSERVED_EVENT_TYPES.has(type)) calls.added.push({ type, listener })
    originalAdd(type, listener as any, options)
  })
  ;(removeSpy as any).mockImplementation((type: string, listener: EventListenerOrEventListenerObject | null, options?: any) => {
    if (listener && OBSERVED_EVENT_TYPES.has(type)) calls.removed.push({ type, listener })
    originalRemove(type, listener as any, options)
  })

  return {
    calls,
    restore() {
      addSpy.mockRestore()
      removeSpy.mockRestore()
    },
  }
}

type RouteMode = 'current-template' | 'legacy-class-only' | 'arbitrary-testid-only' | 'homepage-only' | 'hidden-current-template'

type SetupEvidence = {
  originalHref?: string
  originalHistoryState?: unknown
  mainSurface?: HTMLElement
  pageContent?: HTMLElement
  settingsRoot?: HTMLElement
  routeListener?: EventListener
  listenerCalls?: { added: ListenerCall[]; removed: ListenerCall[] }
  mutationObserverDisconnects?: number
  cleanupErrors?: Error[]
}

type OwnedFixture = {
  app: ReturnType<typeof createApp>
  router: ReturnType<typeof createRouter>
  cdp: any
  routeEvents: string[]
  pageContent: HTMLElement
  mainSurface: HTMLElement
  settingsRoot: HTMLElement | null
  listenerCalls: { added: ListenerCall[]; removed: ListenerCall[] }
  mutationObserverDisconnects: () => number
  waitForOneObservation: (predicate: () => Promise<unknown>, options: any) => Promise<unknown>
  dispose: () => Error[]
}

function toError(value: unknown) {
  return value instanceof Error ? value : new Error(String(value))
}

function describeFailure(value: unknown) {
  return value instanceof Error ? value.message : String(value)
}

class RouteFixtureCleanupFailure extends Error {
  readonly hasPrimaryFailure: boolean
  readonly primaryFailure: unknown
  readonly cleanupFailures: readonly Error[]

  constructor(message: string, hasPrimaryFailure: boolean, primaryFailure: unknown, cleanupFailures: Error[]) {
    const primary = hasPrimaryFailure ? 'Primary failure: ' + describeFailure(primaryFailure) : 'No primary failure'
    const cleanup = cleanupFailures.map((error) => error.message).join('; ')
    super(message + '; ' + primary + (cleanup ? '; cleanup failures: ' + cleanup : ''))
    this.name = 'RouteFixtureCleanupFailure'
    this.hasPrimaryFailure = hasPrimaryFailure
    this.primaryFailure = primaryFailure
    this.cleanupFailures = cleanupFailures.slice()
  }
}

function createVisibleView(tag: string, attributes: Record<string, any>) {
  return {
    render: () => h(tag, {
      ...attributes,
      ref: (element: Element | null) => {
        if (element) setOwnedRect(element as HTMLElement)
      },
    }),
  }
}

async function createOwnedFixture(
  options: { mode: RouteMode; initialHash?: string; failAfterInitialCommit?: boolean },
  evidence: SetupEvidence = {},
): Promise<OwnedFixture> {
  if ((window as any)[ROUTE_READINESS_OBSERVER_KEY]) {
    throw new Error('a route readiness observer already exists outside this fixture')
  }

  const originalHref = window.location.href
  const originalHistoryState = window.history.state
  evidence.originalHref = originalHref
  evidence.originalHistoryState = originalHistoryState

  const listenerTracker = installOwnedListenerTracker()
  evidence.listenerCalls = listenerTracker.calls
  let mutationObserverDisconnects = 0
  let app: ReturnType<typeof createApp> | null = null
  let router: ReturnType<typeof createRouter> | null = null
  let mainSurface: HTMLElement | null = null
  let pageContent: HTMLElement | null = null
  let settingsRoot: HTMLElement | null = null
  let onRouteChanged: EventListener | null = null
  let historyChanged = false
  let disposed = false
  const routeEvents: string[] = []
  const cleanupErrors: Error[] = []
  let fixtureId = 0

  const recordCleanup = (operation: () => void) => {
    try {
      operation()
    } catch (error) {
      cleanupErrors.push(toError(error))
    }
  }

  const dispose = () => {
    if (disposed) return cleanupErrors
    disposed = true

    const leakedObserver = (window as any)[ROUTE_READINESS_OBSERVER_KEY]
    if (leakedObserver) {
      cleanupErrors.push(new Error('navigateToHash left its owned observer installed'))
      if (typeof leakedObserver.dispose === 'function') {
        recordCleanup(() => leakedObserver.dispose())
      }
    }
    if (app) recordCleanup(() => app?.unmount())
    if (onRouteChanged) recordCleanup(() => window.removeEventListener('route-changed', onRouteChanged as EventListener))
    if (mainSurface) recordCleanup(() => mainSurface?.remove())
    if (historyChanged) {
      recordCleanup(() => window.history.replaceState(originalHistoryState, '', originalHref))
    }
    if (settingsRoot?.isConnected) cleanupErrors.push(new Error('owned Settings root remained connected after fixture cleanup'))
    if (pageContent?.isConnected) cleanupErrors.push(new Error('owned route host remained connected after fixture cleanup'))
    if (mainSurface?.isConnected) cleanupErrors.push(new Error('owned main surface remained connected after fixture cleanup'))
    if (window.location.href !== originalHref) cleanupErrors.push(new Error('owned history URL was not restored'))
    recordCleanup(() => listenerTracker.restore())
    evidence.cleanupErrors = cleanupErrors.slice()
    return cleanupErrors
  }

  try {
    const startUrl = new URL(originalHref)
    startUrl.hash = options.initialHash || '#/'
    window.history.replaceState(null, '', startUrl.toString())
    historyChanged = true

    mainSurface = document.createElement('div')
    mainSurface.className = 'grm-desktop-frame__main-surface'
    mainSurface.style.display = 'block'
    mainSurface.style.visibility = 'visible'
    mainSurface.style.opacity = '1'
    setOwnedRect(mainSurface)
    evidence.mainSurface = mainSurface

    pageContent = document.createElement('div')
    pageContent.className = 'grm-desktop-frame__page-content'
    pageContent.setAttribute('data-message-settings-route-fixture', String(++fixtureId))
    setOwnedRect(pageContent)
    mainSurface.append(pageContent)
    document.body.append(mainSurface)
    evidence.pageContent = pageContent

    const homeView = createVisibleView('div', { class: 'home-view' })
    let settingsComponent: any
    if (options.mode === 'current-template' || options.mode === 'hidden-current-template') {
      const attributes: Record<string, any> = { ...CURRENT_SETTINGS_MAIN.attributes }
      if (options.mode === 'hidden-current-template') attributes.style = { display: 'none' }
      attributes.ref = (element: Element | null) => {
        if (!element) return
        settingsRoot = element as HTMLElement
        evidence.settingsRoot = settingsRoot
        setOwnedRect(settingsRoot)
      }
      settingsComponent = { render: () => h(CURRENT_SETTINGS_MAIN.tag, attributes) }
    } else if (options.mode === 'legacy-class-only') {
      // This legacy class appears only in the negative spoof fixture, never on the source-derived current root.
      settingsComponent = createVisibleView('div', { class: 'settings-content' })
    } else if (options.mode === 'arbitrary-testid-only') {
      settingsComponent = createVisibleView('div', { 'data-testid': 'settings-content' })
    } else {
      settingsComponent = homeView
    }

    router = createRouter({
      history: createWebHashHistory(),
      routes: [
        { path: '/', name: 'home', component: homeView },
        { path: '/messages', name: 'messages', component: createVisibleView('div', { class: 'message-center-view' }) },
        { path: '/settings', name: 'settings', component: settingsComponent },
      ],
    })
    router.afterEach((to) => {
      if (to.name && to.name !== 'home') {
        window.dispatchEvent(new CustomEvent('route-changed', { detail: { routeName: to.name } }))
      }
    })
    onRouteChanged = ((event: Event) => {
      routeEvents.push(String((event as CustomEvent).detail?.routeName ?? 'other'))
    }) as EventListener
    window.addEventListener('route-changed', onRouteChanged)

    app = createApp({ render: () => h(RouterView) })
    app.use(router)
    app.mount(pageContent)
    await router.isReady()
    await nextTick()
    if (options.failAfterInitialCommit) throw new Error('injected owned fixture setup failure')

    const NativeMutationObserver = window.MutationObserver
    class OwnedMutationObserver extends NativeMutationObserver {
      disconnect() {
        mutationObserverDisconnects += 1
        super.disconnect()
      }
    }

    const cdp = {
      evaluate: async (expression: string) => runInNewContext(expression, {
        window,
        document,
        location: window.location,
        history: window.history,
        URL,
        PopStateEvent: window.PopStateEvent,
        CustomEvent: window.CustomEvent,
        requestAnimationFrame: window.requestAnimationFrame.bind(window),
        getComputedStyle: window.getComputedStyle.bind(window),
        MutationObserver: OwnedMutationObserver,
        performance: window.performance,
      }),
    }
    const waitForOneObservation = async (predicate: () => Promise<unknown>, waitOptions: any) => {
      const result = await predicate()
      if (result) return result
      throw new Error(waitOptions.message)
    }

    return {
      app,
      router,
      cdp,
      routeEvents,
      pageContent,
      mainSurface,
      get settingsRoot() { return settingsRoot },
      listenerCalls: listenerTracker.calls,
      mutationObserverDisconnects: () => mutationObserverDisconnects,
      waitForOneObservation,
      dispose,
    }
  } catch (error) {
    const cleanupFailures = dispose()
    if (cleanupFailures.length > 0) {
      throw new RouteFixtureCleanupFailure(
        'owned route fixture setup failed and cleanup reported errors',
        true,
        error,
        cleanupFailures,
      )
    }
    throw error
  }
}

async function withOwnedFixture<T>(
  options: { mode: RouteMode; initialHash?: string },
  action: (fixture: OwnedFixture) => Promise<T>,
) {
  const fixture = await createOwnedFixture(options)
  let primaryFailure: unknown
  let primaryFailed = false
  try {
    return await action(fixture)
  } catch (error) {
    primaryFailure = error
    primaryFailed = true
    throw error
  } finally {
    const cleanupFailures = fixture.dispose()
    if (cleanupFailures.length > 0) {
      throw new RouteFixtureCleanupFailure(
        'owned route fixture cleanup failed',
        primaryFailed,
        primaryFailure,
        cleanupFailures,
      )
    }
  }
}

function observerMark(fixture: OwnedFixture) {
  return {
    added: fixture.listenerCalls.added.length,
    removed: fixture.listenerCalls.removed.length,
    disconnects: fixture.mutationObserverDisconnects(),
  }
}

function expectObserverDisposed(fixture: OwnedFixture, mark: ReturnType<typeof observerMark>) {
  const added = fixture.listenerCalls.added.slice(mark.added)
  const removed = fixture.listenerCalls.removed.slice(mark.removed)
  expect(added.map((call) => call.type).sort()).toEqual(['error', 'route-changed', 'unhandledrejection'])
  for (const call of added) {
    expect(removed.some((candidate) => candidate.type === call.type && candidate.listener === call.listener)).toBe(true)
  }
  expect((window as any)[ROUTE_READINESS_OBSERVER_KEY]).toBeUndefined()
  expect(fixture.mutationObserverDisconnects()).toBe(mark.disconnects + 1)
}

async function navigateSettings(fixture: OwnedFixture) {
  const mark = observerMark(fixture)
  let result: any
  let error: any
  try {
    result = await runner.navigateToHash({ cdp: fixture.cdp }, '#/settings', fixture.waitForOneObservation)
  } catch (caught) {
    error = caught
  }
  expectObserverDisposed(fixture, mark)
  return { result, error }
}

describe('Settings route readiness against the current template DOM', () => {
  it('recognizes the current SettingsView template root through the public navigation readiness API', async () => {
    await withOwnedFixture({ mode: 'current-template' }, async (fixture) => {
      const navigation = await navigateSettings(fixture)

      expect(window.location.hash).toBe('#/settings')
      expect(fixture.routeEvents).toEqual(['settings'])
      expect(fixture.router.currentRoute.value).toMatchObject({ name: 'settings', path: '/settings' })
      expect(fixture.settingsRoot?.isConnected).toBe(true)
      expect(fixture.settingsRoot?.tagName.toLowerCase()).toBe(CURRENT_SETTINGS_MAIN.tag)
      expect(fixture.settingsRoot?.classList.contains('settings-main')).toBe(true)
      expect(fixture.settingsRoot?.getAttribute('data-testid')).toBe('settings-content')
      expect(navigation.error).toBeUndefined()
      expect(navigation.result).toMatchObject({
        exactTargetHash: true,
        targetSelectorPresent: true,
        visiblePageIdentity: 'settings',
        domCommitted: true,
        failureKind: 'ready',
      })
    })
  })

  it('does not accept the obsolete settings class alone as the current route root', async () => {
    await withOwnedFixture({ mode: 'legacy-class-only' }, async (fixture) => {
      const navigation = await navigateSettings(fixture)

      expect(fixture.routeEvents).toEqual(['settings'])
      expect(fixture.pageContent.querySelector('.settings-main[data-testid=\"settings-content\"]')).toBeNull()
      expect(navigation.result).toBeUndefined()
      expect(navigation.error?.routeReadinessDiagnostic).toMatchObject({
        exactTargetHash: true,
        domCommitted: false,
      })
    })
  })

  it('does not accept an arbitrary element that reuses the current settings test id', async () => {
    await withOwnedFixture({ mode: 'arbitrary-testid-only' }, async (fixture) => {
      const navigation = await navigateSettings(fixture)

      expect(fixture.pageContent.querySelector('div[data-testid=\"settings-content\"]')).not.toBeNull()
      expect(navigation.result).toBeUndefined()
      expect(navigation.error?.routeReadinessDiagnostic).toMatchObject({
        exactTargetHash: true,
        targetSelectorPresent: false,
        domCommitted: false,
      })
    })
  })

  it('keeps a Settings route event separate from a committed RouterView page', async () => {
    await withOwnedFixture({ mode: 'homepage-only' }, async (fixture) => {
      const navigation = await navigateSettings(fixture)

      expect(window.location.hash).toBe('#/settings')
      expect(fixture.routeEvents).toEqual(['settings'])
      expect(fixture.router.currentRoute.value).toMatchObject({ name: 'settings', path: '/settings' })
      expect(fixture.pageContent.querySelector('.home-view')).not.toBeNull()
      expect(navigation.error?.routeReadinessDiagnostic).toMatchObject({
        exactTargetHash: true,
        routeEventObserved: true,
        routeEventName: 'settings',
        visiblePageIdentity: 'home',
        domCommitted: false,
      })
    })
  })

  it('rejects a hidden current SettingsView template root', async () => {
    await withOwnedFixture({ mode: 'hidden-current-template' }, async (fixture) => {
      const navigation = await navigateSettings(fixture)

      expect(fixture.settingsRoot?.isConnected).toBe(true)
      expect(window.getComputedStyle(fixture.settingsRoot as HTMLElement).display).toBe('none')
      expect(navigation.error?.routeReadinessDiagnostic).toMatchObject({
        exactTargetHash: true,
        routeEventObserved: true,
        domCommitted: false,
      })
    })
  })

  it('unwinds its owned app, root, event listener, and history when setup fails after RouterView commit', async () => {
    const originalHref = window.location.href
    const originalHistoryState = window.history.state
    const evidence: SetupEvidence = {}

    await expect(createOwnedFixture({
      mode: 'current-template',
      initialHash: '#/settings',
      failAfterInitialCommit: true,
    }, evidence)).rejects.toThrow('injected owned fixture setup failure')

    expect(evidence.settingsRoot).toBeTruthy()
    expect(evidence.settingsRoot?.isConnected).toBe(false)
    expect(evidence.pageContent?.isConnected).toBe(false)
    expect(evidence.mainSurface?.isConnected).toBe(false)
    expect(window.location.href).toBe(originalHref)
    expect(window.history.state).toEqual(originalHistoryState)
    expect(evidence.cleanupErrors).toEqual([])

    const routeAdd = evidence.listenerCalls?.added.find((call) => call.type === 'route-changed')
    expect(routeAdd).toBeDefined()
    expect(evidence.listenerCalls?.removed.some((call) =>
      call.type === routeAdd?.type && call.listener === routeAdd?.listener)).toBe(true)
  })
})
