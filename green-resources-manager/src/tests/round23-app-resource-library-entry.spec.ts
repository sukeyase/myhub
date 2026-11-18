// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { h, defineComponent } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import AppNavMenu from '../components/app-shell/AppNavMenu.vue'
import type { SidebarNavGroup } from '../components/app-shell/types'

type CdpClient = {
  evaluate: (expression: string) => Promise<unknown>
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>
  close?: () => Promise<void>
}

type EntryPhase = {
  info: (key: string, value: unknown) => void
  check: (id: string, detail: string, pass: boolean, evidence: unknown) => void
}

type RunnerApi = {
  createSyntheticCdp: (fixtureGetter: () => unknown, scenario: string, role?: string, sharedWorld?: unknown, onWindowClose?: (() => void) | null, options?: { initialHash?: string }) => Promise<CdpClient & { world: { hash: string } }>
  resourceLibraryAppReadyExpression: string
  resourceLibraryEntryExpression: (kind?: string) => string
  resourceLibraryRouteExpression: string
  runResourceLibraryAppEntry: (cdp: CdpClient, entry: EntryPhase, options?: EntryWaitOptions) => Promise<{ appEntry: EntryState; navTarget: PhysicalRect; afterInput: EntryState; route: EntryState }>
}

type EntryWaitOptions = { entryNow?: () => number; entrySleep?: (ms: number) => Promise<void>; appReadyTimeoutMs?: number; electronEntry?: { state: { exited: boolean; exitCode: number | null; signal: string | null } } }

type EntryState = {
  navPresent?: boolean
  navItemCount?: number
  candidateCount?: number
  routeState?: string
  marker?: boolean
}

type PhysicalRect = { x: number; y: number; w: number; h: number }

type HarnessMode = 'both' | 'route-only' | 'marker-only'
type AppReadyStep = 'not-mounted' | 'boot-loading' | 'mounted-nav-absent' | 'mounted-nav-not-ready' | 'mounted-nav-hidden' | 'ready'

type HarnessOptions = {
  label?: string
  extraNavLabels?: string[]
  duplicate?: boolean
  duplicateNavigationRoot?: boolean
  duplicateNavigationMenu?: boolean
  mode?: HarnessMode
  initialMarker?: boolean
  removeRoot?: boolean
  covered?: boolean
  hidden?: boolean
  removeOnScroll?: boolean
  cdpFailure?: string
  failureStage?: 'before-entry' | 'after-input' | 'route-wait'
  failureError?: Error
  deferNavigation?: boolean
  routeWaitFalseCount?: number
  routeSequence?: Array<'route' | 'marker' | 'both' | 'wrong'>
  appMounted?: boolean
  bootVisible?: boolean
  homeMenuExpanded?: boolean
  appReadySequence?: AppReadyStep[]
  readinessFailure?: Error
  readinessResult?: unknown
}

type Harness = {
  wrapper: VueWrapper
  root: HTMLElement
  target: HTMLElement | null
  cdp: CdpClient
  entry: EntryPhase
  sent: Array<{ method: string; type: string }>
  evaluated: string[]
  readinessStates: unknown[]
  routeReads: () => number
  stateReads: () => number
  readinessReads: () => number
  navigationIds: string[]
  info: Array<{ key: string; value: unknown }>
  checks: Array<{ id: string; pass: boolean; evidence: unknown }>
  cleanup: () => void
}

const runner = require('../../scripts/round23-resource-accept.cjs') as RunnerApi
const ThemeIconStub = defineComponent({
  props: { name: { type: String, required: true }, themeId: { type: String, required: true }, size: { type: String, required: false }, decorative: { type: Boolean, required: false } },
  setup(props) {
    return () => h('span', { class: 'stub-theme-icon', 'data-icon-name': props.name, 'data-theme-id': props.themeId })
  },
})

const cleanupHarnesses: Array<() => void> = []

afterEach(() => {
  while (cleanupHarnesses.length) cleanupHarnesses.pop()?.()
  window.history.replaceState({}, '', '#/')
})

function buildNavGroups(options: HarnessOptions): SidebarNavGroup[] {
  const label = options.label || '资源库'
  const labels = [label, ...(options.extraNavLabels || [])]
  return [{
    key: 'management',
    title: '管理',
    items: labels.map((itemLabel, index) => ({ id: index === 0 ? 'resource-library' : `resource-library-extra-${index}`, label: itemLabel, icon: 'library', isActive: false })),
  }]
}

function createHarness(options: HarnessOptions = {}): Harness {
  const mode = options.mode || 'both'
  let pendingNavigation = false
  let routeReads = 0
  let stateReads = 0
  let readinessReads = 0
  window.history.replaceState({}, '', '#/')
  const appRoot = document.createElement('div')
  appRoot.id = 'app'
  if (options.appMounted !== false) appRoot.setAttribute('data-v-app', '')
  document.body.append(appRoot)
  const root = document.createElement('nav')
  root.id = 'app-primary-navigation'
  root.className = 'grm-desktop-navigation'
  const navigationMenu = document.createElement('div')
  navigationMenu.className = 'grm-desktop-navigation__menu'
  root.append(navigationMenu)
  appRoot.append(root)
  const marker = document.createElement('main')
  marker.className = 'resource-library-route'
  if (options.initialMarker) document.body.append(marker)

  const bootOverlay = document.createElement('div')
  bootOverlay.className = 'grm-desktop-boot-overlay'
  if (options.bootVisible) document.body.append(bootOverlay)

  const external = document.createElement('button')
  external.setAttribute('data-view-id', 'resource-library')
  external.setAttribute('aria-label', options.label || '资源库')
  external.textContent = options.label || '资源库'
  document.body.append(external)
  const searchCta = document.createElement('button')
  searchCta.className = 'home-type-chips__search'
  searchCta.setAttribute('data-view-id', 'resource-library')
  searchCta.setAttribute('aria-label', options.label || '资源库')
  searchCta.textContent = '在资源库中搜索'
  document.body.append(searchCta)

  const navigationIds: string[] = []
  const applyAppReadiness = (step: AppReadyStep) => {
    if (step === 'not-mounted') appRoot.removeAttribute('data-v-app')
    else appRoot.setAttribute('data-v-app', '')
    if (step === 'mounted-nav-absent') root.remove()
    else if (!root.isConnected) appRoot.append(root)
    if (step === 'mounted-nav-not-ready') {
      detachedNavigationMenu = root.querySelector('.grm-desktop-navigation__menu')
      detachedNavigationMenuParent = detachedNavigationMenu?.parentElement || null
      detachedNavigationMenu?.remove()
    } else if (step === 'ready' && detachedNavigationMenu && detachedNavigationMenuParent) {
      detachedNavigationMenuParent.append(detachedNavigationMenu)
    }
    if (step === 'mounted-nav-hidden') root.style.display = 'none'
    else if (step === 'ready') root.style.removeProperty('display')
    if (step === 'boot-loading') {
      if (!bootOverlay.isConnected) document.body.append(bootOverlay)
    } else {
      bootOverlay.remove()
    }
  }
  const appendMarker = () => { if (!marker.isConnected) document.body.append(marker) }
  const applyNavigation = (step: 'route' | 'marker' | 'both' | 'wrong') => {
    if (step === 'route' || step === 'both') window.history.replaceState({}, '', '#/resource-library')
    if (step === 'marker' || step === 'both') appendMarker()
    if (step === 'wrong') window.history.replaceState({}, '', '#/search')
  }
  const navigate = (viewId: string) => {
    navigationIds.push(viewId)
    if (viewId !== 'resource-library') return
    if (options.deferNavigation) { pendingNavigation = true; return }
    if (mode !== 'marker-only') window.history.replaceState({}, '', '#/resource-library')
    if (mode !== 'route-only') appendMarker()
  }
  const host = defineComponent({
    setup() {
      return () => h(AppNavMenu, {
        navGroups: buildNavGroups(options),
        pluginNavigationItems: [],
        homeMenuExpanded: options.homeMenuExpanded ?? false,
        themeId: 'd',
        onNavigate: navigate,
      })
    },
  })
  const wrapper = mount(host, { attachTo: navigationMenu, global: { stubs: { AdaptiveThemeIcon: ThemeIconStub } } })
  let detachedNavigationMenu: Element | null = null
  let detachedNavigationMenuParent: Element | null = null
  const target = (Array.from(root.querySelectorAll('button[data-view-id="resource-library"]'))
    .find(node => node.getAttribute('aria-label') === (options.label || '资源库')) as HTMLElement | undefined) || null
  if (options.duplicate && target) {
    const targetWrapper = target.closest('li')
    const duplicateWrapper = targetWrapper?.cloneNode(true)
    if (targetWrapper?.parentElement && duplicateWrapper) targetWrapper.parentElement.append(duplicateWrapper)
  }
  if (options.duplicateNavigationRoot) appRoot.append(root.cloneNode(true))
  if (options.duplicateNavigationMenu) root.append(navigationMenu.cloneNode(true))
  const targetRect = { left: 20, top: options.hidden ? -120 : 40, right: 220, bottom: options.hidden ? -84 : 76, width: 200, height: 36, x: 120, y: options.hidden ? -102 : 58, w: 200, h: 36 }
  if (target) {
    Object.defineProperty(target, 'getBoundingClientRect', { configurable: true, value: () => targetRect })
    Object.defineProperty(target, 'scrollIntoView', { configurable: true, value: vi.fn(() => { if (options.removeOnScroll) target.remove() }) })
    if (options.hidden) target.setAttribute('aria-hidden', 'true')
  }
  const blocker = document.createElement('div')
  blocker.className = 'entry-blocker'
  document.body.append(blocker)
  const previousElementFromPoint = document.elementFromPoint
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: (x: number, y: number) => {
      if (options.covered) return blocker
      if (!target || !target.isConnected) return null
      const r = target.getBoundingClientRect()
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom ? target : null
    },
  })
  if (options.removeRoot) root.remove()
  const sent: Array<{ method: string; type: string }> = []
  const evaluated: string[] = []
  const readinessStates: unknown[] = []
  const readinessExpression = runner.resourceLibraryAppReadyExpression
  const stateExpression = runner.resourceLibraryEntryExpression('state')
  const routeExpression = runner.resourceLibraryRouteExpression
  const cdp: CdpClient = {
    async evaluate(expression) {
      evaluated.push(expression)
      if (expression === readinessExpression) {
        readinessReads += 1
        if (options.readinessFailure && readinessReads === 1) throw options.readinessFailure
        const step = options.appReadySequence?.[readinessReads - 1]
        if (step) applyAppReadiness(step)
        if ('readinessResult' in options) {
          readinessStates.push(options.readinessResult)
          return options.readinessResult
        }
        const state = window.eval(expression) as unknown
        readinessStates.push(state)
        return state
      }
      const phaseFailure = options.failureError || (options.cdpFailure ? new Error(options.cdpFailure) : null)
      if (expression === stateExpression) {
        stateReads += 1
        if ((options.failureStage === 'before-entry' && stateReads === 1) || (options.cdpFailure && stateReads === 1) || (options.failureStage === 'after-input' && stateReads === 2)) {
          throw phaseFailure || new Error('synthetic state failure')
        }
      }
      if (expression === routeExpression) {
        routeReads += 1
        if (options.failureStage === 'route-wait' && routeReads === 1) throw phaseFailure || new Error('synthetic route failure')
        const sequenceStep = options.routeSequence?.[routeReads - 1]
        if (sequenceStep) applyNavigation(sequenceStep)
        else if (pendingNavigation && options.routeWaitFalseCount !== undefined && routeReads === options.routeWaitFalseCount + 1) {
          pendingNavigation = false
          applyNavigation(mode === 'route-only' ? 'route' : mode === 'marker-only' ? 'marker' : 'both')
        }
        if (options.routeWaitFalseCount !== undefined && routeReads <= options.routeWaitFalseCount) return false
      }
      return window.eval(expression) as unknown
    },
    async send(method, params = {}) {
      sent.push({ method, type: String(params.type || '') })
      if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseReleased' && target?.isConnected) target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
      return {}
    },
  }
  const info: Array<{ key: string; value: unknown }> = []
  const checks: Array<{ id: string; pass: boolean; evidence: unknown }> = []
  const entry: EntryPhase = {
    info: (key, value) => info.push({ key, value }),
    check: (id, _detail, pass, evidence) => checks.push({ id, pass, evidence }),
  }
  const cleanup = () => {
    wrapper.unmount()
    root.remove()
    external.remove()
    searchCta.remove()
    blocker.remove()
    marker.remove()
    bootOverlay.remove()
    appRoot.remove()
    if (previousElementFromPoint) Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: previousElementFromPoint })
    else delete (document as Document & { elementFromPoint?: unknown }).elementFromPoint
  }
  cleanupHarnesses.push(cleanup)
  return { wrapper, root, target, cdp, entry, sent, evaluated, readinessStates, routeReads: () => routeReads, stateReads: () => stateReads, readinessReads: () => readinessReads, navigationIds, info, checks, cleanup }
}

function controlledEntryWait(): EntryWaitOptions {
  let current = 0
  return { entryNow: () => current, entrySleep: async milliseconds => { current += milliseconds } }
}

function infoAt(harness: Harness, stage: string): Record<string, unknown> {
  const value = harness.info.find(item => (item.value as { stage?: string })?.stage === stage)?.value
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`missing entry observation at ${stage}`)
  return value as Record<string, unknown>
}

describe('Round 23 app resource-library entry contract', () => {
  const incompleteReadinessCases: Array<[string, HarnessOptions, Record<string, unknown>]> = [
    ['navigation root remains absent despite a pre-existing resource marker', { removeRoot: true, initialMarker: true }, { mounted: true, navigationPresent: false, navigationDomReady: false, bootVisible: false, navigationVisible: false, appReady: false }],
    ['navigation DOM remains incomplete', { appReadySequence: ['mounted-nav-not-ready'] }, { mounted: true, navigationPresent: true, navigationDomReady: false, bootVisible: false, navigationVisible: true, appReady: false }],
    ['boot overlay remains visible', { appReadySequence: ['boot-loading'] }, { mounted: true, navigationPresent: true, navigationDomReady: true, bootVisible: true, navigationVisible: true, appReady: false }],
    ['navigation remains invisible', { appReadySequence: ['mounted-nav-hidden'] }, { mounted: true, navigationPresent: true, navigationDomReady: true, bootVisible: false, navigationVisible: false, appReady: false }],
  ]

  it('展开category-footer与收起primary-rail按精确id和中英文完整自身可访问名称进入资源库', async () => {
    for (const homeMenuExpanded of [true, false]) {
      for (const label of ['资源库', 'Resource Library']) {
        const harness = createHarness({ label, homeMenuExpanded, extraNavLabels: [label] })
        const exactIdentityButtons = Array.from(document.querySelectorAll('button')).filter(node =>
          node.getAttribute('data-view-id') === 'resource-library' && node.getAttribute('aria-label') === label,
        )
        const sameNameInNavigation = Array.from(harness.root.querySelectorAll('button[data-view-id]')).filter(node =>
          node.getAttribute('aria-label') === label,
        )
        expect(exactIdentityButtons).toHaveLength(3)
        expect(exactIdentityButtons.filter(node => node.closest('#app-primary-navigation'))).toHaveLength(1)
        expect(sameNameInNavigation).toHaveLength(2)
        expect(harness.target?.getAttribute('data-view-id')).toBe('resource-library')
        expect(Boolean(harness.target?.closest('.grm-desktop-navigation__category-footer'))).toBe(homeMenuExpanded)
        expect(Boolean(harness.target?.closest('.grm-desktop-navigation__primary-rail'))).toBe(!homeMenuExpanded)

        const result = await runner.runResourceLibraryAppEntry(harness.cdp, harness.entry)
        expect(result.appEntry.candidateCount).toBe(1)
        expect(result.afterInput.routeState).toBe('resource-library')
        expect(result.afterInput.marker).toBe(true)
        expect(harness.navigationIds).toEqual(['resource-library'])
        expect(harness.sent.filter(event => event.method === 'Input.dispatchMouseEvent')).toHaveLength(3)
        harness.cleanup()
        cleanupHarnesses.pop()
      }
    }
  })

  it('严格使用自身导航标签，忽略搜索 CTA、外部同名按钮和相似文本', async () => {
    const harness = createHarness({ label: '资源库', extraNavLabels: ['资源库详情'] })
    const result = await runner.runResourceLibraryAppEntry(harness.cdp, harness.entry)
    expect(result.appEntry.candidateCount).toBe(1)
    expect(result.navTarget.w).toBeGreaterThan(0)
    expect(harness.target?.getAttribute('aria-label')).toBe('资源库')
    expect(harness.target?.getAttribute('data-view-id')).toBe('resource-library')
    expect(harness.sent.map(event => event.type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased'])
    expect(harness.checks.every(check => check.pass)).toBe(true)
  })

  it.each(['资源库详情', 'Resource Library Details'] as const)('%s 不属于完整可访问名称候选', async label => {
    const harness = createHarness({ label })
    await expect(runner.runResourceLibraryAppEntry(harness.cdp, harness.entry)).rejects.toThrow('candidateCount=0')
    expect(harness.sent.filter(event => event.method === 'Input.dispatchMouseEvent')).toHaveLength(0)
  })

  it('真正重复精确resource-library id和完整名称时拒绝且不发送Input', async () => {
    const harness = createHarness({ duplicate: true })
    expect(harness.root.querySelectorAll('button[data-view-id="resource-library"][aria-label="资源库"]')).toHaveLength(2)
    await expect(runner.runResourceLibraryAppEntry(harness.cdp, harness.entry)).rejects.toThrow('candidateCount=2')
    expect(harness.sent.filter(event => event.method === 'Input.dispatchMouseEvent')).toHaveLength(0)
  })

  it.each([
    ['covered nav target', { covered: true }],
    ['aria-hidden nav target', { hidden: true }],
    ['target removed during scroll', { hidden: true, removeOnScroll: true }],
  ] as const)('%s rejects before Input dispatch', async (_name, options) => {
    const harness = createHarness(options)
    await expect(runner.runResourceLibraryAppEntry(harness.cdp, harness.entry)).rejects.toThrow()
    expect(harness.sent.filter(event => event.method === 'Input.dispatchMouseEvent')).toHaveLength(0)
    expect(harness.checks.filter(check => check.pass)).toHaveLength(0)
  })

  it.each([
    ['route changes without marker', 'route-only'],
    ['marker appears without route change', 'marker-only'],
  ] as const)('%s cannot satisfy the entry contract', async (_name, mode) => {
    const harness = createHarness({ mode })
    const clock = controlledEntryWait()
    await expect(runner.runResourceLibraryAppEntry(harness.cdp, harness.entry, clock)).rejects.toThrow('timeout waiting for resource library route from app entry')
    const afterInput = infoAt(harness, 'after-input')
    expect(afterInput.inputAttempted).toBe(true)
    expect(afterInput.inputCompleted).toBe(true)
    expect(harness.checks.filter(check => check.pass)).toHaveLength(0)
  })

  it('等待真实 Vue 挂载、导航树和启动遮罩完成后才读取唯一入口', async () => {
    const harness = createHarness({ appMounted: false, bootVisible: true, appReadySequence: ['not-mounted', 'boot-loading', 'ready'] })
    const result = await runner.runResourceLibraryAppEntry(harness.cdp, harness.entry, controlledEntryWait())
    expect(result.appEntry.candidateCount).toBe(1)
    expect(harness.readinessReads()).toBe(3)
    expect(infoAt(harness, 'ready')).toMatchObject({ mountReached: true, navigationVisible: true, bootVisible: false })
  })

  it('应用就绪等待首次 CDP Error 时保留原 Error，后续重试未发生且零 Input', async () => {
    const originalError = new Error('CDP readiness failure before first sample')
    const harness = createHarness({ appReadySequence: ['ready'], readinessFailure: originalError })
    let caught: unknown
    try {
      await runner.runResourceLibraryAppEntry(harness.cdp, harness.entry, controlledEntryWait())
    } catch (error) {
      caught = error
    }
    expect(caught).toBe(originalError)
    expect((caught as Error).stack).toBe(originalError.stack)
    expect(harness.readinessReads()).toBe(1)
    expect(harness.stateReads()).toBe(0)
    expect(harness.evaluated).toEqual([runner.resourceLibraryAppReadyExpression])
    expect(harness.sent.filter(event => event.method === 'Input.dispatchMouseEvent')).toHaveLength(0)
  })

  it('mounted app waits through temporarily absent and incomplete navigation until the live readiness expression reports ready', async () => {
    const harness = createHarness({ appReadySequence: ['mounted-nav-absent', 'mounted-nav-not-ready', 'ready'] })
    const result = await runner.runResourceLibraryAppEntry(harness.cdp, harness.entry, controlledEntryWait())

    expect(harness.readinessStates).toMatchObject([
      { mounted: true, navigationPresent: false, navigationDomReady: false, appReady: false },
      { mounted: true, navigationPresent: true, navigationDomReady: false, appReady: false },
      { mounted: true, navigationPresent: true, navigationDomReady: true, bootVisible: false, navigationVisible: true, appReady: true },
    ])
    expect(harness.readinessReads()).toBe(3)
    expect(result.appEntry.candidateCount).toBe(1)
    expect(infoAt(harness, 'ready')).toMatchObject({ mountReached: true, navigationVisible: true, bootVisible: false })
    expect(harness.sent.map(event => event.type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased'])
  })

  it.each(incompleteReadinessCases)('%s remains fail-closed and includes its last state in the timeout', async (_name, options, expectedTerminalState) => {
    const harness = createHarness(options)
    let caught: unknown
    try {
      await runner.runResourceLibraryAppEntry(harness.cdp, harness.entry, { ...controlledEntryWait(), appReadyTimeoutMs: 300 })
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(Error)
    const message = (caught as Error).message
    const terminalState = harness.readinessStates[harness.readinessStates.length - 1]
    expect(message).toContain('timeout waiting for application ready:')
    expect(terminalState).toMatchObject(expectedTerminalState)
    expect(message).toContain(JSON.stringify(terminalState))
    expect(harness.readinessReads()).toBe(2)
    expect(harness.stateReads()).toBe(0)
    expect(harness.sent.filter(event => event.method === 'Input.dispatchMouseEvent')).toHaveLength(0)
  })

  it.each([
    ['multiple navigation roots', { duplicateNavigationRoot: true }, false],
    ['multiple menus under the navigation root', { duplicateNavigationMenu: true }, true],
  ] as const)('%s cannot pass app readiness or reach an entry candidate', async (_name, options, navigationPresent) => {
    const harness = createHarness(options)
    await expect(runner.runResourceLibraryAppEntry(harness.cdp, harness.entry, { ...controlledEntryWait(), appReadyTimeoutMs: 300 }))
      .rejects.toThrow('timeout waiting for application ready')
    expect(harness.readinessStates[harness.readinessStates.length - 1]).toMatchObject({ navigationPresent, navigationDomReady: false, appReady: false })
    expect(harness.stateReads()).toBe(0)
    expect(harness.sent.filter(event => event.method === 'Input.dispatchMouseEvent')).toHaveLength(0)
  })

  it('malformed application readiness result fails immediately before any entry read or input', async () => {
    const harness = createHarness({ readinessResult: null })
    await expect(runner.runResourceLibraryAppEntry(harness.cdp, harness.entry)).rejects.toThrow('application readiness evidence malformed')
    expect(harness.readinessStates).toEqual([null])
    expect(harness.readinessReads()).toBe(1)
    expect(harness.evaluated).toEqual([runner.resourceLibraryAppReadyExpression])
    expect(harness.stateReads()).toBe(0)
    expect(harness.sent.filter(event => event.method === 'Input.dispatchMouseEvent')).toHaveLength(0)
  })

  it('应用已 ready 但候选为 0 时立即执行严格终态拒绝，不延长 ready 等待', async () => {
    const harness = createHarness({ label: '其它' })
    await expect(runner.runResourceLibraryAppEntry(harness.cdp, harness.entry)).rejects.toThrow('candidateCount=0')
    expect(harness.readinessReads()).toBe(1)
    expect(harness.evaluated).toHaveLength(2)
    expect(harness.sent.filter(event => event.method === 'Input.dispatchMouseEvent')).toHaveLength(0)
  })

  it('应用就绪等待期间 Electron 已退出时保留终端状态并零输入终止', async () => {
    const harness = createHarness()
    const electronEntry = { state: { exited: true, exitCode: 0, signal: null } }
    await expect(runner.runResourceLibraryAppEntry(harness.cdp, harness.entry, { electronEntry })).rejects.toThrow('Electron exited before application ready')
    expect(harness.evaluated).toHaveLength(0)
    expect(harness.sent.filter(event => event.method === 'Input.dispatchMouseEvent')).toHaveLength(0)
  })

  it('应用未 ready 一轮后 Electron 退出时不再读取、点击或误报 ready', async () => {
    const harness = createHarness({ appMounted: false, appReadySequence: ['not-mounted'] })
    const electronEntry = { state: { exited: false, exitCode: null, signal: null } }
    let current = 0
    let sleepCalls = 0
    const clock: EntryWaitOptions = {
      entryNow: () => current,
      entrySleep: async milliseconds => {
        current += milliseconds
        sleepCalls += 1
        if (sleepCalls === 1) electronEntry.state.exited = true
      },
      electronEntry,
    }
    await expect(runner.runResourceLibraryAppEntry(harness.cdp, harness.entry, clock)).rejects.toThrow('Electron exited before application ready')
    expect(electronEntry.state.exited).toBe(true)
    expect(harness.readinessReads()).toBe(1)
    expect(harness.stateReads()).toBe(0)
    expect(harness.evaluated).toEqual([runner.resourceLibraryAppReadyExpression])
    expect(harness.sent.filter(event => event.method === 'Input.dispatchMouseEvent')).toHaveLength(0)
  })

  it('CDP 无响应时保留首次 await 前观测并停止输入和后续 evaluate', async () => {
    const harness = createHarness({ cdpFailure: 'CDP timeout Runtime.evaluate' })
    await expect(runner.runResourceLibraryAppEntry(harness.cdp, harness.entry)).rejects.toThrow('CDP timeout Runtime.evaluate')
    expect(harness.evaluated).toHaveLength(2)
    expect(harness.evaluated[0]).toBe(runner.resourceLibraryAppReadyExpression)
    expect(harness.sent.filter(event => event.method === 'Input.dispatchMouseEvent')).toHaveLength(0)
    expect(infoAt(harness, 'before-await')).toEqual({ stage: 'before-await', candidateCount: null, inputAttempted: false, inputCompleted: false, routeState: 'unknown', marker: null })
  })

  it('点击后首次仍为 Home/无 marker，默认入口等待随后读取最终 route+marker 并仅发送一次物理点击', async () => {
    const harness = createHarness({ deferNavigation: true, routeWaitFalseCount: 1 })
    const result = await runner.runResourceLibraryAppEntry(harness.cdp, harness.entry, controlledEntryWait())
    expect(result.afterInput.routeState).toBe('home')
    expect(result.afterInput.marker).toBe(false)
    expect(result.route.routeState).toBe('resource-library')
    expect(result.route.marker).toBe(true)
    expect(infoAt(harness, 'after-input')).toMatchObject({ routeState: 'home', marker: false, inputAttempted: true, inputCompleted: true })
    expect(infoAt(harness, 'route-verified')).toMatchObject({ routeState: 'resource-library', marker: true })
    expect(harness.routeReads()).toBe(2)
    expect(harness.sent.map(event => event.type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased'])
    expect(harness.checks.every(check => check.pass)).toBe(true)
  })

  it.each([
    ['route first then marker', ['route', 'both']],
    ['marker first then route', ['marker', 'both']],
  ] as const)('%s reaches only when the eventual route and marker are both true', async (_name, routeSequence) => {
    const harness = createHarness({ deferNavigation: true, routeSequence: [...routeSequence] })
    const result = await runner.runResourceLibraryAppEntry(harness.cdp, harness.entry, controlledEntryWait())
    expect(result.route.routeState).toBe('resource-library')
    expect(result.route.marker).toBe(true)
    expect(harness.routeReads()).toBe(2)
    expect(harness.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'app-entry-to-resource-library', pass: true }),
      expect.objectContaining({ id: 'resource-library-route', pass: true }),
    ]))
  })

  it('half-complete and incorrect final route states time out without a false positive', async () => {
    const cases: Array<HarnessOptions> = [
      { deferNavigation: true, routeSequence: ['route'] },
      { deferNavigation: true, routeSequence: ['marker'] },
      { deferNavigation: true, routeSequence: ['wrong'] },
    ]
    for (const options of cases) {
      const harness = createHarness(options)
      try {
        await expect(runner.runResourceLibraryAppEntry(harness.cdp, harness.entry, controlledEntryWait())).rejects.toThrow('timeout waiting for resource library route from app entry')
        expect(harness.checks.filter(check => check.pass)).toHaveLength(0)
        expect(harness.sent.map(event => event.type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased'])
      } finally {
        harness.cleanup()
        cleanupHarnesses.pop()
      }
    }
  })

  it('route-wait CDP Error 原对象原 stack 立即终止，且没有额外 route 读取或输入', async () => {
    const originalError = new Error('CDP timeout Runtime.evaluate at route wait')
    const harness = createHarness({ deferNavigation: true, routeSequence: ['both'], failureStage: 'route-wait', failureError: originalError })
    let caught: unknown
    try {
      await runner.runResourceLibraryAppEntry(harness.cdp, harness.entry, controlledEntryWait())
    } catch (error) {
      caught = error
    }
    expect(caught).toBe(originalError)
    expect((caught as Error).stack).toBe(originalError.stack)
    expect(harness.routeReads()).toBe(1)
    expect(harness.stateReads()).toBe(2)
    expect(harness.sent.map(event => event.type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased'])
    expect(infoAt(harness, 'route-wait')).toMatchObject({ inputAttempted: true, inputCompleted: true })
  })

  it.each([
    ['first request', 'before-entry', 0, 'before-await'],
    ['post-click sample', 'after-input', 3, 'input-complete'],
  ] as const)('%s exception preserves the original Error and terminates at the fixed stage', async (_name, failureStage, inputEvents, stage) => {
    const originalError = new Error(`CDP failure ${failureStage}`)
    const harness = createHarness({ failureStage, failureError: originalError })
    let caught: unknown
    try {
      await runner.runResourceLibraryAppEntry(harness.cdp, harness.entry)
    } catch (error) {
      caught = error
    }
    expect(caught).toBe(originalError)
    expect((caught as Error).stack).toBe(originalError.stack)
    expect(harness.sent.filter(event => event.method === 'Input.dispatchMouseEvent')).toHaveLength(inputEvents)
    expect(infoAt(harness, stage)).toBeDefined()
  })

  it('默认入口等待允许多个普通 false 后再成功，不替换为一次性 predicate', async () => {
    const harness = createHarness({ deferNavigation: true, routeWaitFalseCount: 3 })
    const result = await runner.runResourceLibraryAppEntry(harness.cdp, harness.entry, controlledEntryWait())
    expect(result.route.routeState).toBe('resource-library')
    expect(result.route.marker).toBe(true)
    expect(harness.routeReads()).toBe(4)
    expect(infoAt(harness, 'route-wait')).toMatchObject({ routeState: 'home', marker: false })
  })

  it('AppNavMenu 使用准确的 resource-library id，非精确 id 不得触发资源库路由', async () => {
    const harness = createHarness({ extraNavLabels: ['资源库'] })
    const wrongIdItem = harness.wrapper.find('button[data-view-id="resource-library-extra-1"]')
    expect(wrongIdItem.exists()).toBe(true)
    await wrongIdItem.trigger('click')
    expect(harness.navigationIds).toEqual(['resource-library-extra-1'])
    expect(window.location.hash).toBe('#/')
  })

  it('合成 formal 从 Home 和无 marker 起步，并经真实 runner consumer 到达 route 与 marker', async () => {
    const cdp = await runner.createSyntheticCdp(() => ({ byPage: {}, expected: {}, group: {}, resourceCount: 0 }), 'normal', 'main', null, null, { initialHash: '#/' })
    const info: Array<{ key: string; value: unknown }> = []
    const checks: Array<{ id: string; pass: boolean; evidence: unknown }> = []
    const entry: EntryPhase = {
      info: (key, value) => info.push({ key, value }),
      check: (id, _detail, pass, evidence) => checks.push({ id, pass, evidence }),
    }
    try {
      const before = await cdp.evaluate(runner.resourceLibraryEntryExpression('state')) as EntryState
      expect(before.routeState).toBe('home')
      expect(before.marker).toBe(false)
      const result = await runner.runResourceLibraryAppEntry(cdp, entry)
      expect(result.appEntry.routeState).toBe('home')
      expect(result.route.routeState).toBe('resource-library')
      expect(result.route.marker).toBe(true)
      expect(checks.every(check => check.pass)).toBe(true)
    } finally {
      await cdp.close?.()
    }
  })
})
