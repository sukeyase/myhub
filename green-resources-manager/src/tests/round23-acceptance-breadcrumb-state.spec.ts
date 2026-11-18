import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { Window as HappyWindow } from 'happy-dom'
import ResourceLibraryFolderTree from '../components/resource-library/ResourceLibraryFolderTree.vue'

type BreadcrumbState = {
  containerCount: number
  crumbCount: number
  rootCount: number
  rootTag: string | null
  rootCurrent: string | null
  rootLabel: string
  rootClassName: string | null
  folderSegmentCount: number
  rootState: boolean
}

type CdpClient = {
  evaluate: (expression: string) => Promise<unknown>
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>
  close?: () => Promise<void>
}

type AcceptanceCheck = { id: string; pass: boolean; status: string; evidence?: unknown }
type AcceptanceRecorder = { results: { phases: Array<{ name: string; checks: AcceptanceCheck[] }> } }

type RunnerApi = {
  buildFixtureDefinition: (tempRoot: string, resourceOwner: null) => unknown
  createRecorder: (outputDir: string) => AcceptanceRecorder
  createSyntheticCdp: (fixtureGetter: () => unknown, scenario: string, role?: string, sharedWorld?: unknown, onWindowClose?: (() => void) | null, options?: { initialHash?: string }) => Promise<CdpClient & { targets: () => unknown[]; world: { closed: boolean; rootExpanded: boolean; childExpanded: boolean } }>
  physicalProbeExpression: (selectorExpression: string, matcherExpression?: string) => string
  resolvePhysicalTarget: (cdp: CdpClient, probeExpression: string, scrollExpression: string | null, label: string) => Promise<unknown>
  resourceLibraryBreadcrumbExpression: (expectedRootLabel?: string, output?: string) => string
  runResourceLibraryBreadcrumbNavigation: (cdp: CdpClient) => Promise<{ childBreadcrumbText: string; breadcrumbBack: unknown; breadcrumbBeforeChild: BreadcrumbState; afterBack: BreadcrumbState }>
  runResourceLibraryAcceptance: (cdp: CdpClient, debugPort: number, electron: unknown, fixture: unknown, outputDir: string, recorder: AcceptanceRecorder, connectionOwner: unknown, options?: Record<string, unknown>) => Promise<unknown>
  runRound23RootTreeExpansion: (
    cdp: CdpClient,
    phase: { check: (id: string, detail: string, pass: boolean, evidence: unknown) => void },
    options?: { waitForCondition?: (label: string, predicate: () => Promise<unknown>, timeoutMs: number, intervalMs: number) => Promise<unknown> },
  ) => Promise<{ status: 'PASS' | 'FAIL'; click: { attempted: boolean; dispatchAcknowledged: boolean; dispatchedEventCount: number; dispatch?: unknown }; diagnostic: Record<string, unknown> | null }>
}

const runner = require('../../scripts/round23-resource-accept.cjs') as RunnerApi

type OwnedMount = { wrapper: VueWrapper; host: HTMLDivElement }
const ownedMounts: OwnedMount[] = []

function i18nGlobal() {
  return { global: { plugins: [createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })] } }
}

function mountTree(pageLabel: string, breadcrumb: Array<{ id: string; name: string }>) {
  const host = document.createElement('div')
  host.dataset.round23OwnedHost = 'true'
  document.body.append(host)
  try {
    const wrapper = mount(ResourceLibraryFolderTree, {
      props: {
        rows: [], breadcrumb, searchActive: false, searchRows: [], searchLoading: false,
        searchTruncated: false, searchSkippedInvalid: 0, pageLabel, ariaLabel: '文件夹树', treeLabel: '文件夹树',
      },
      attachTo: host,
      ...i18nGlobal(),
    })
    ownedMounts.push({ wrapper, host })
    return wrapper
  } catch (error) {
    host.remove()
    throw error
  }
}

function evaluateBreadcrumb(expression: string): BreadcrumbState {
  return new Function('document', `return (${expression})`)(document) as BreadcrumbState
}

function throwCleanupErrors(errors: unknown[], message: string) {
  if (errors.length === 0) return
  const combined = new Error(message)
  combined.name = 'AggregateError'
  Object.defineProperty(combined, 'errors', { configurable: false, enumerable: true, value: errors, writable: false })
  throw combined
}

async function clickSelector(cdp: CdpClient, selector: string) {
  const rect = await cdp.evaluate(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); if (!element) return null; const rect = element.getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; })()`)
  expect(rect).not.toBeNull()
  const point = rect as { x: number; y: number }
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 })
}

function cleanupOwnedMounts() {
  const errors: unknown[] = []
  while (ownedMounts.length > 0) {
    const owned = ownedMounts.pop()!
    try {
      owned.wrapper.unmount()
    } catch (error) {
      errors.push(error)
    }
    try {
      owned.host.remove()
    } catch (error) {
      errors.push(error)
    }
  }
  throwCleanupErrors(errors, 'Round 23 breadcrumb owned mount cleanup failed')
}

function disposeOwnedMount(wrapper: VueWrapper) {
  const index = ownedMounts.findIndex(item => item.wrapper === wrapper)
  if (index < 0) {
    wrapper.unmount()
    return
  }
  const [owned] = ownedMounts.splice(index, 1)
  const errors: unknown[] = []
  try {
    owned.wrapper.unmount()
  } catch (error) {
    errors.push(error)
  }
  try {
    owned.host.remove()
  } catch (error) {
    errors.push(error)
  }
  throwCleanupErrors(errors, 'Round 23 breadcrumb owned mount disposal failed')
}

type TreeFixtureState = {
  rootPresent: boolean
  rootIdentityMatches: boolean
  rootExpanded: boolean
  chevronCount: number
  childLevel: number | null
  childIdentityMatches: boolean
  loadState: 'idle' | 'loading' | 'error'
}

function createTreeExpansionFixture(mode: 'no-hit' | 'click-no-state-change' | 'load-error' | 'still-loading' | 'wrong-child-level' | 'success' | 'mouse-without-click', initial: Partial<TreeFixtureState> = {}) {
  const state: TreeFixtureState = {
    rootPresent: true,
    rootIdentityMatches: true,
    rootExpanded: false,
    chevronCount: 1,
    childLevel: null,
    childIdentityMatches: true,
    loadState: 'idle',
    ...initial,
  }
  const dispatched: string[] = []
  let pageEventsObserved = false
  let lastDispatchedPoint = { x: 15, y: 15 }
  let lastMouseMove: {
    observed: boolean
    isTrusted: boolean
    x: number
    y: number
    targetCategory: string
    originalTargetCategory: string
    actualTargetIdentity: string | null
    currentTargetIdentity: string | null
    originalTargetIdentity: string | null
    currentTargetRelation: string
    originalTargetRelation: string
  } | null = null
  const createTargetResolution = () => {
    const rootRowCount = state.rootPresent && state.rootIdentityMatches ? 1 : 0
    const chevronCandidateCount = rootRowCount === 1 ? Math.max(0, state.chevronCount) : 0
    const uniqueRootRow = rootRowCount === 1
    const uniqueTarget = chevronCandidateCount === 1
    const targetResolved = uniqueRootRow && uniqueTarget
    return {
      rootRowCount,
      uniqueRootRow,
      chevronCandidateCount,
      uniqueTarget,
      targetResolved,
      targetInsideRoot: targetResolved,
      tagName: targetResolved ? 'BUTTON' : null,
      isButton: targetResolved,
    }
  }
  const createTargetSnapshot = () => {
    if (!createTargetResolution().targetResolved) return null
    const rect = { left: 10, top: 10, right: 20, bottom: 20, width: 10, height: 10 }
    return {
      isConnected: true,
      identity: 'tree-target-1',
      rect,
      visibleIntersection: { ...rect },
      viewport: { width: 800, height: 900 },
      devicePixelRatio: 1,
      scroll: { targetLeft: 0, targetTop: 0, treeLeft: 0, treeTop: 0, documentLeft: 0, documentTop: 0, pageX: 0, pageY: 0 },
    }
  }
  const createTreeClickPointObservation = (x: number, y: number) => {
    const currentTarget = createTargetSnapshot()
    const originalTarget = createTargetSnapshot()
    const rect = currentTarget?.rect
    const hitTarget = !!rect
      && Number.isFinite(x)
      && Number.isFinite(y)
      && x >= rect.left
      && x < rect.right
      && y >= rect.top
      && y < rect.bottom
    const hitCategory = hitTarget ? 'target' : 'none'
    return {
      x: Number.isFinite(x) ? x : null,
      y: Number.isFinite(y) ? y : null,
      hitCategory,
      originalHitCategory: hitCategory,
      hitTarget,
      hitIdentity: hitTarget ? currentTarget?.identity || null : null,
      currentTargetIdentity: currentTarget?.identity || null,
      originalTargetIdentity: originalTarget?.identity || null,
      currentTarget,
      originalTarget,
    }
  }
  const createTargetProbe = () => {
    const resolution = createTargetResolution()
    const target = createTargetSnapshot()
    const originalTarget = createTargetSnapshot()
    const ready = resolution.targetResolved && !!target
    const center = createTreeClickPointObservation(15, 15)
    const edgePoints = [
      { edge: 'top', x: 15, y: 11 },
      { edge: 'right', x: 19, y: 15 },
      { edge: 'bottom', x: 15, y: 19 },
      { edge: 'left', x: 11, y: 15 },
    ]
    const zeroScroll = { targetLeft: 0, targetTop: 0, treeLeft: 0, treeTop: 0, documentLeft: 0, documentTop: 0, pageX: 0, pageY: 0 }
    return {
      exists: !!target,
      ready,
      buttonRect: target?.rect || null,
      visibleIntersection: target?.visibleIntersection || null,
      clipAncestorCount: 0,
      clipSafe: ready,
      interactable: ready,
      viewport: { width: 800, height: 900 },
      devicePixelRatio: 1,
      scroll: target?.scroll || zeroScroll,
      dispatchPoint: ready ? { x: 15, y: 15 } : null,
      center,
      edgeHitTests: ready ? edgePoints.map(point => ({ edge: point.edge, ...createTreeClickPointObservation(point.x, point.y) })) : [],
      target,
      originalTarget,
      hitTarget: center.hitTarget,
    }
  }
  const snapshot = () => ({
    rowCount: Number(state.rootPresent) + Number(state.childLevel !== null),
    rows: [
      ...(state.rootPresent ? [{ nameClass: state.rootIdentityMatches ? 'root' : 'other', ariaLevel: '1', ariaExpanded: String(state.rootExpanded), chevronCount: state.chevronCount, loading: state.loadState === 'loading', error: state.loadState === 'error' }] : []),
      ...(state.childLevel === null ? [] : [{ nameClass: state.childIdentityMatches ? 'child' : 'other', ariaLevel: String(state.childLevel), ariaExpanded: null, chevronCount: 1, loading: false, error: false }]),
    ],
    loadingCount: state.loadState === 'loading' ? 1 : 0,
    errorCount: state.loadState === 'error' ? 1 : 0,
    stateCount: 0,
  })
  const cdp: CdpClient = {
    async evaluate(expression) {
      if (expression.includes('ROUND23_TREE_CLICK_OBSERVATION_INSTALL')) {
        return {
          installed: true,
          targetResolution: createTargetResolution(),
          targetProbe: createTargetProbe(),
        }
      }
      if (expression.includes('ROUND23_TREE_CLICK_CURRENT_PROBE')) {
        return {
          targetResolution: createTargetResolution(),
          targetProbe: createTargetProbe(),
          lastMouseMove: pageEventsObserved ? lastMouseMove : null,
        }
      }
      if (expression.includes('ROUND23_TREE_CLICK_OBSERVATION_FINISH')) {
        const observed = pageEventsObserved
        const event = (button = 0) => {
          const hit = createTreeClickPointObservation(lastDispatchedPoint.x, lastDispatchedPoint.y)
          return {
            observed: true,
            isTrusted: true,
            button,
            x: lastDispatchedPoint.x,
            y: lastDispatchedPoint.y,
            targetCategory: hit.hitCategory,
            originalTargetCategory: hit.originalHitCategory,
            actualTargetIdentity: hit.hitIdentity,
            actualTargetIsConnected: hit.hitTarget ? true : null,
            currentTargetIdentity: hit.currentTargetIdentity,
            originalTargetIdentity: hit.originalTargetIdentity,
            currentTargetRelation: hit.hitCategory,
            originalTargetRelation: hit.originalHitCategory,
          }
        }
        const empty = { mousedown: null, mouseup: null, click: null }
        const events = {
          capture: { ...empty },
          target: { ...empty },
          bubble: { ...empty },
        }
        if (observed) {
          for (const stage of ['capture', 'target', 'bubble']) {
            events[stage].mousedown = event()
            events[stage].mouseup = event()
            if (mode !== 'mouse-without-click') events[stage].click = event()
          }
        }
        const timeline: Array<{ atMs: number; kind: string; rowClass: string; value?: boolean }> = state.rootExpanded ? [{ atMs: 1, kind: 'aria-expanded', rowClass: 'root', value: true }] : []
        if (state.childLevel === 2 && state.childIdentityMatches) timeline.push({ atMs: 2, kind: 'child-row-rendered', rowClass: 'child' })
        if (state.loadState === 'loading') timeline.push({ atMs: 2, kind: 'loading', rowClass: 'root' })
        if (state.loadState === 'error') timeline.push({ atMs: 2, kind: 'error', rowClass: 'root' })
        return {
          installed: true,
          targetResolution: createTargetResolution(),
          targetProbe: createTargetProbe(),
          events,
          timeline,
          firstChangeMs: { rootExpanded: state.rootExpanded ? 1 : null, childExpanded: null, childRowRendered: state.childLevel === 2 ? 2 : null, loading: state.loadState === 'loading' ? 2 : null, error: state.loadState === 'error' ? 2 : null },
          cleanup: { listenersRemoved: true, observerRemoved: true, temporaryStateRemoved: true },
        }
      }
      if (expression.includes('ROUND23_TREE_CLICK_HIT')) {
        const point = expression.match(/\.hitAt\((-?(?:\d+(?:\.\d*)?|\.\d+)),\s*(-?(?:\d+(?:\.\d*)?|\.\d+))\)/)
        return createTreeClickPointObservation(point ? Number(point[1]) : Number.NaN, point ? Number(point[2]) : Number.NaN)
      }
      if (expression.includes('ROUND23_TREE_EXPANSION_STATE')) return snapshot()
      if (expression.includes('Round23 子文件夹') && expression.includes('aria-level')) return state.childLevel === 2 && state.childIdentityMatches
      if (expression.includes('const el = (')) {
        const targetPresent = createTargetResolution().targetResolved && expression.includes('Round23 根文件夹')
        return targetPresent ? { exists: true, ready: true, x: 15, y: 15 } : { exists: false }
      }
      throw new Error('unexpected controlled tree expression')
    },
    async send(method, params = {}) {
      if (method !== 'Input.dispatchMouseEvent') throw new Error('unexpected controlled tree command')
      dispatched.push(String(params.type || 'unknown'))
      if (typeof params.x === 'number' && Number.isFinite(params.x) && typeof params.y === 'number' && Number.isFinite(params.y)) {
        lastDispatchedPoint = { x: params.x, y: params.y }
      }
      if (mode !== 'no-hit') {
        pageEventsObserved = true
        if (params.type === 'mouseMoved') {
          const hit = createTreeClickPointObservation(lastDispatchedPoint.x, lastDispatchedPoint.y)
          lastMouseMove = {
            observed: true,
            isTrusted: true,
            x: lastDispatchedPoint.x,
            y: lastDispatchedPoint.y,
            targetCategory: hit.hitCategory,
            originalTargetCategory: hit.originalHitCategory,
            actualTargetIdentity: hit.hitIdentity,
            currentTargetIdentity: hit.currentTargetIdentity,
            originalTargetIdentity: hit.originalTargetIdentity,
            currentTargetRelation: hit.hitCategory,
            originalTargetRelation: hit.originalHitCategory,
          }
        }
      }
      if (params.type === 'mouseReleased') {
        if (mode === 'load-error') { state.rootExpanded = true; state.loadState = 'error' }
        if (mode === 'still-loading') { state.rootExpanded = true; state.loadState = 'loading' }
        if (mode === 'wrong-child-level') { state.rootExpanded = true; state.childLevel = 3 }
        if (mode === 'success') { state.rootExpanded = true; state.childLevel = 2 }
      }
      return {}
    },
  }
  return { cdp, state, dispatched, snapshot }
}

function createControlledTreeWait(calls: Array<{ label: string; timeoutMs: number; intervalMs: number }>) {
  return async (label: string, predicate: () => Promise<unknown>, timeoutMs: number, intervalMs: number) => {
    calls.push({ label, timeoutMs, intervalMs })
    const current = await predicate()
    if (current) return current
    throw new Error(`timeout waiting for ${label}`)
  }
}

type PhysicalTreeDiagnosticMode =
  | 'target-not-hit'
  | 'no-page-events'
  | 'mouse-without-click'
  | 'click-no-state-change'
  | 'state-change-no-child'
  | 'load-error'
  | 'still-loading'
  | 'success'
  | 'throw-on-pressed'

function physicalTreeRect(left: number, top: number, width: number, height: number) {
  return { left, top, right: left + width, bottom: top + height, width, height, x: left, y: top }
}

type PhysicalTargetProbeMode =
  | 'ancestor-pointer-events-none'
  | 'ancestor-pointer-events-none-descendant-hit'
  | 'ancestor-aria-hidden'
  | 'ancestor-inert'
  | 'target-pointer-events-none'
  | 'hit-miss'
  | 'batch-import-close'

function createPhysicalTargetProbeFixture(mode: PhysicalTargetProbeMode) {
  const domWindow = new HappyWindow({ url: 'http://localhost/#/games', width: 800, height: 900 })
  const { document } = domWindow
  const ancestor = document.createElement('div')
  ancestor.className = mode === 'batch-import-close' ? 'grm-desktop-frame__overlays' : 'controlled-physical-target-ancestor'
  const content = document.createElement('div')
  content.className = mode === 'batch-import-close' ? 'grm-desktop-frame__overlay-content' : 'controlled-physical-target-content'
  const target = document.createElement('button')
  target.type = 'button'
  target.dataset.round23PhysicalTarget = 'true'
  target.className = mode === 'batch-import-close' ? 'batch-import-overlay__close' : 'controlled-physical-target'
  const descendant = document.createElement('span')
  descendant.className = 'controlled-physical-target-icon'
  descendant.textContent = 'x'
  target.append(descendant)
  content.append(target)
  ancestor.append(content)
  document.body.append(ancestor)

  const targetRect = physicalTreeRect(100, 100, 40, 32)
  const descendantRect = physicalTreeRect(112, 108, 16, 16)
  Object.defineProperty(target, 'getBoundingClientRect', { configurable: true, value: () => targetRect })
  Object.defineProperty(descendant, 'getBoundingClientRect', { configurable: true, value: () => descendantRect })
  Object.defineProperty(target, 'scrollIntoView', { configurable: true, value: () => undefined })

  const ancestorPointerEventsNone = mode === 'ancestor-pointer-events-none' || mode === 'ancestor-pointer-events-none-descendant-hit' || mode === 'hit-miss' || mode === 'batch-import-close'
  ancestor.style.pointerEvents = ancestorPointerEventsNone ? 'none' : 'auto'
  content.style.pointerEvents = mode === 'batch-import-close' ? 'none' : 'auto'
  target.style.pointerEvents = mode === 'target-pointer-events-none' ? 'none' : 'auto'
  descendant.style.pointerEvents = 'auto'
  if (mode === 'ancestor-aria-hidden') ancestor.setAttribute('aria-hidden', 'true')
  if (mode === 'ancestor-inert') ancestor.setAttribute('inert', '')

  const other = document.createElement('div')
  other.className = 'controlled-physical-target-other'
  document.body.append(other)
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: (x: number, y: number) => {
      const inside = x >= targetRect.left && x <= targetRect.right && y >= targetRect.top && y <= targetRect.bottom
      if (!inside) return null
      if (mode === 'hit-miss') return other
      if (mode === 'ancestor-pointer-events-none-descendant-hit' || mode === 'target-pointer-events-none' || mode === 'batch-import-close') return descendant
      return target
    },
  })

  const selector = '[data-round23-physical-target="true"]'
  const selectorExpression = `document.querySelector(${JSON.stringify(selector)})`
  const probeExpression = runner.physicalProbeExpression(selectorExpression)
  const cdp: CdpClient = { evaluate: async expression => domWindow.eval(expression), send: async () => ({}) }
  return {
    cdp,
    probeExpression,
    close: async () => { await domWindow.happyDOM.close() },
  }
}

function createPhysicalTreeDiagnosticFixture(mode: PhysicalTreeDiagnosticMode) {
  const domWindow = new HappyWindow({ url: 'http://localhost/#/games', width: 800, height: 900 })
  const { document } = domWindow
  const tree: any = document.createElement('aside')
  tree.className = 'resource-library-folder-tree'
  const row: any = document.createElement('div')
  row.className = 'resource-library-folder-tree__row'
  row.setAttribute('aria-level', '1')
  row.setAttribute('aria-expanded', 'false')
  const target: any = document.createElement('button')
  target.className = 'resource-library-folder-tree__chevron'
  target.type = 'button'
  const name: any = document.createElement('span')
  name.className = 'resource-library-folder-tree__row-name'
  name.textContent = 'Round23 根文件夹'
  row.append(target, name)
  tree.append(row)
  document.body.append(tree)

  const rowRect = physicalTreeRect(90, 90, 300, 40)
  const targetRect = physicalTreeRect(100, 100, 32, 24)
  Object.defineProperty(tree, 'getBoundingClientRect', { configurable: true, value: () => physicalTreeRect(80, 80, 340, 500) })
  Object.defineProperty(row, 'getBoundingClientRect', { configurable: true, value: () => rowRect })
  Object.defineProperty(target, 'getBoundingClientRect', { configurable: true, value: () => targetRect })
  Object.defineProperty(target, 'scrollIntoView', { configurable: true, value: () => undefined })

  const overlay = document.createElement('div')
  overlay.className = 'controlled-overlay'
  Object.defineProperty(overlay, 'getBoundingClientRect', { configurable: true, value: () => targetRect })
  document.body.append(overlay)
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: (x: number, y: number) => {
      const inside = x >= targetRect.left && x <= targetRect.right && y >= targetRect.top && y <= targetRect.bottom
      return inside ? (mode === 'target-not-hit' ? overlay : target) : null
    },
  })

  const sent: Array<{ method: string; params: Record<string, unknown> }> = []
  const appendChildRow = () => {
    if (tree.querySelector('[data-controlled-child="true"]')) return
    const child = document.createElement('div')
    child.dataset.controlledChild = 'true'
    child.className = 'resource-library-folder-tree__row'
    child.setAttribute('aria-level', '2')
    const childName = document.createElement('span')
    childName.className = 'resource-library-folder-tree__row-name'
    childName.textContent = 'Round23 子文件夹'
    child.append(childName)
    Object.defineProperty(child, 'getBoundingClientRect', { configurable: true, value: () => physicalTreeRect(120, 140, 280, 36) })
    tree.append(child)
  }
  target.addEventListener('click', () => {
    if (mode === 'click-no-state-change' || mode === 'no-page-events' || mode === 'mouse-without-click') return
    row.setAttribute('aria-expanded', 'true')
    if (mode === 'state-change-no-child') return
    if (mode === 'load-error') {
      row.classList.add('resource-library-folder-tree__row--error')
      return
    }
    if (mode === 'still-loading') {
      row.classList.add('resource-library-folder-tree__row--loading')
      return
    }
    appendChildRow()
  })

  const dispatch = (type: string, params: Record<string, unknown>) => {
    const button = params.button === 'right' ? 2 : 0
    const event = new domWindow.MouseEvent(type, { bubbles: true, cancelable: true, button, clientX: Number(params.x), clientY: Number(params.y) })
    Object.defineProperty(event, 'isTrusted', { configurable: true, value: true })
    target.dispatchEvent(event)
  }
  const cdp: CdpClient = {
    evaluate: async expression => domWindow.eval(expression),
    send: async (method, params = {}) => {
      if (method !== 'Input.dispatchMouseEvent') throw new Error('unexpected physical tree command')
      sent.push({ method, params })
      if (mode === 'throw-on-pressed' && params.type === 'mousePressed') throw new Error('controlled mousePressed failure')
      if (mode === 'no-page-events' || mode === 'target-not-hit') return {}
      if (params.type === 'mouseMoved') dispatch('mousemove', params)
      if (params.type === 'mousePressed') dispatch('mousedown', params)
      if (params.type === 'mouseReleased') {
        dispatch('mouseup', params)
        if (mode !== 'mouse-without-click') dispatch('click', params)
      }
      return {}
    },
  }
  return {
    cdp,
    sent,
    close: async () => { await domWindow.happyDOM.close() },
    read: async (expression: string) => domWindow.eval(expression),
  }
}

async function runPhysicalTreeDiagnostic(mode: PhysicalTreeDiagnosticMode) {
  const fixture = createPhysicalTreeDiagnosticFixture(mode)
  const phase = createTreePhase()
  const waitCalls: Array<{ label: string; timeoutMs: number; intervalMs: number }> = []
  let result: Awaited<ReturnType<RunnerApi['runRound23RootTreeExpansion']>> | null = null
  let error: (Error & { treeExpansionDiagnostic?: Record<string, unknown> }) | null = null
  try {
    result = await runner.runRound23RootTreeExpansion(fixture.cdp, phase.phase, { waitForCondition: createControlledTreeWait(waitCalls) })
  } catch (caught) {
    error = caught as Error & { treeExpansionDiagnostic?: Record<string, unknown> }
  }
  const diagnostic = result?.diagnostic || error?.treeExpansionDiagnostic || null
  return { fixture, phase, waitCalls, result, error, diagnostic }
}

type InterEventTargetStabilityMode = 'target-replaced-after-move' | 'overlay-after-move' | 'coordinate-mismatch' | 'integer-coordinate-quantization' | 'coordinate-quantization-overflow' | 'untrusted-mousemove' | 'layout-shift-after-move' | 'continuous-layout-shift-after-move' | 'layout-shift-before-move' | 'overlay-before-move' | 'target-replaced-before-move'

type InterEventTargetStabilityTrace = {
  mode: InterEventTargetStabilityMode
  mouseMoveTarget: string | null
  mouseMoveCount: number
  actualTargets: string[]
  elementHitAfterMove: string | null
  originalConnectedAfterMove: boolean
  currentTargetAfterMove: string | null
  overlayAdded: boolean
  layoutShifted: boolean
  preMoveMutationApplied: boolean
  preMoveHit: string | null
  preMoveCurrentTarget: string | null
  preMoveOriginalConnected: boolean | null
  preMoveRectTop: number | null
  coordinateDelta: { x: number; y: number }
}

function createInterEventTargetStabilityFixture(mode: InterEventTargetStabilityMode) {
  const domWindow = new HappyWindow({ url: 'http://localhost/#/games', width: 800, height: 900 })
  const { document } = domWindow
  const r47PointerCoordinateMode = ['integer-coordinate-quantization', 'coordinate-quantization-overflow', 'untrusted-mousemove'].includes(mode)
  Object.defineProperty(domWindow, 'devicePixelRatio', { configurable: true, value: 2 })
  Object.defineProperty(domWindow, 'scrollX', { configurable: true, value: 4.25 })
  Object.defineProperty(domWindow, 'scrollY', { configurable: true, value: 8.5 })

  const tree = document.createElement('aside')
  tree.className = 'resource-library-folder-tree'
  const row = document.createElement('div')
  row.className = 'resource-library-folder-tree__row'
  row.setAttribute('aria-level', '1')
  row.setAttribute('aria-expanded', 'false')
  const target = document.createElement('button')
  target.className = 'resource-library-folder-tree__chevron'
  target.type = 'button'
  const targetChild = document.createElement('span')
  targetChild.className = 'controlled-chevron-icon'
  target.append(targetChild)
  const name = document.createElement('span')
  name.className = 'resource-library-folder-tree__row-name'
  name.textContent = 'Round23 根文件夹'
  row.append(target, name)
  tree.append(row)
  document.body.append(tree)

  let targetRect = r47PointerCoordinateMode
    ? physicalTreeRect(322.06, 484.73, 32.4, 24.4)
    : physicalTreeRect(100.4, 100.6, 32.4, 24.4)
  const initialTargetRect = targetRect
  const otherRect = mode === 'layout-shift-after-move' || mode === 'continuous-layout-shift-after-move' || mode === 'layout-shift-before-move' ? initialTargetRect : physicalTreeRect(300, 300, 36, 28)
  const defineRect = (node: any, rect: ReturnType<typeof physicalTreeRect>) => {
    Object.defineProperty(node, 'getBoundingClientRect', { configurable: true, value: () => rect })
  }
  defineRect(tree, r47PointerCoordinateMode ? physicalTreeRect(300, 450, 350, 140) : physicalTreeRect(80, 80, 340, 500))
  defineRect(row, r47PointerCoordinateMode ? physicalTreeRect(310, 480, 300, 40) : physicalTreeRect(90, 90, 300, 40))
  Object.defineProperty(target, 'getBoundingClientRect', { configurable: true, value: () => targetRect })
  Object.defineProperty(target, 'scrollIntoView', { configurable: true, value: () => undefined })

  let replacement: any = null
  let overlay: any = null
  const trace: InterEventTargetStabilityTrace = {
    mode,
    mouseMoveTarget: null,
    mouseMoveCount: 0,
    actualTargets: [],
    elementHitAfterMove: null,
    originalConnectedAfterMove: true,
    currentTargetAfterMove: 'original',
    overlayAdded: false,
    layoutShifted: false,
    preMoveMutationApplied: false,
    preMoveHit: null,
    preMoveCurrentTarget: null,
    preMoveOriginalConnected: null,
    preMoveRectTop: null,
    coordinateDelta: { x: 0, y: 0 },
  }
  const tokenOf = (node: any) => {
    if (!node) return null
    if (node === targetChild) return 'descendant'
    if (node === target) return 'original'
    if (node === replacement) return 'replacement'
    if (node === overlay) return 'overlay'
    if (node === other) return 'other'
    if (node === document.body) return 'body'
    return 'unknown'
  }
  const inside = (rect: ReturnType<typeof physicalTreeRect>, x: number, y: number) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
  let currentTarget: any = target
  const other: any = document.createElement('div')
  other.className = 'controlled-other'
  defineRect(other, otherRect)
  document.body.append(other)
  const elementFromCssPoint = (x: number, y: number) => {
    if (overlay && inside(targetRect, x, y)) return overlay
    if (currentTarget && inside(targetRect, x, y)) return r47PointerCoordinateMode ? targetChild : currentTarget
    if (inside(otherRect, x, y)) return other
    return null
  }
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: (x: number, y: number) => elementFromCssPoint(x, y),
  })

  const applyBeforeInitialMove = () => {
    if (!mode.endsWith('-before-move') || trace.preMoveMutationApplied) return
    if (mode === 'layout-shift-before-move') {
      targetRect = physicalTreeRect(targetRect.left, targetRect.top + 85.34, targetRect.width, targetRect.height)
      trace.layoutShifted = true
    } else if (mode === 'target-replaced-before-move') {
      replacement = document.createElement('button')
      replacement.className = 'resource-library-folder-tree__chevron'
      replacement.type = 'button'
      defineRect(replacement, targetRect)
      row.replaceChild(replacement, target)
      currentTarget = replacement
    } else if (mode === 'overlay-before-move') {
      overlay = document.createElement('div')
      overlay.className = 'controlled-overlay'
      defineRect(overlay, targetRect)
      document.body.append(overlay)
      trace.overlayAdded = true
    }
    trace.preMoveMutationApplied = true
    trace.preMoveHit = tokenOf(elementFromCssPoint(initialTargetRect.left + initialTargetRect.width / 2, initialTargetRect.top + initialTargetRect.height / 2))
    trace.preMoveCurrentTarget = tokenOf(currentTarget)
    trace.preMoveOriginalConnected = target.isConnected
    trace.preMoveRectTop = targetRect.top
  }

  target.addEventListener('mousemove', () => {
    trace.mouseMoveTarget = tokenOf(target)
    trace.mouseMoveCount += 1
    if ((mode === 'layout-shift-after-move' && !trace.layoutShifted) || mode === 'continuous-layout-shift-after-move') {
      targetRect = physicalTreeRect(targetRect.left, targetRect.top + 85.34, targetRect.width, targetRect.height)
      trace.layoutShifted = true
    }
    if (mode === 'target-replaced-after-move') {
      replacement = document.createElement('button')
      replacement.className = 'resource-library-folder-tree__chevron'
      replacement.type = 'button'
      defineRect(replacement, targetRect)
      row.replaceChild(replacement, target)
      currentTarget = replacement
    }
    if (mode === 'overlay-after-move') {
      overlay = document.createElement('div')
      overlay.className = 'controlled-overlay'
      defineRect(overlay, targetRect)
      document.body.append(overlay)
      trace.overlayAdded = true
    }
  })
  target.addEventListener('click', () => {
    if (mode !== 'layout-shift-after-move' && mode !== 'layout-shift-before-move' && mode !== 'integer-coordinate-quantization') return
    row.setAttribute('aria-expanded', 'true')
    const child = document.createElement('div')
    child.className = 'resource-library-folder-tree__row'
    child.setAttribute('aria-level', '2')
    const childName = document.createElement('span')
    childName.className = 'resource-library-folder-tree__row-name'
    childName.textContent = 'Round23 子文件夹'
    child.append(childName)
    tree.append(child)
  })

  const actualPointFor = (params: Record<string, unknown>) => {
    const x = Number(params.x)
    const y = Number(params.y)
    if (mode === 'coordinate-mismatch') {
      const actual = { x: Math.round(x * 2) / 2 + 200, y: Math.round(y * 2) / 2 + 200 }
      trace.coordinateDelta = { x: actual.x - x, y: actual.y - y }
      return actual
    }
    const overflow = mode === 'coordinate-quantization-overflow' ? 1 : 0
    return { x: Math.trunc(x) + overflow, y: Math.trunc(y) + overflow }
  }
  const actualElementFromPoint = (x: number, y: number) => {
    if (mode === 'coordinate-mismatch' && inside(otherRect, x, y)) return other
    return elementFromCssPoint(x, y)
  }
  const dispatch = (type: string, params: Record<string, unknown>) => {
    const point = actualPointFor(params)
    const eventTarget: any = actualElementFromPoint(point.x, point.y) || document.body
    trace.actualTargets.push(tokenOf(eventTarget))
    const domEventType = type === 'mouseMoved' ? 'mousemove' : type === 'mousePressed' ? 'mousedown' : type === 'mouseReleased' ? 'mouseup' : type
    const event = new domWindow.MouseEvent(domEventType, {
      bubbles: true,
      cancelable: true,
      button: params.button === 'right' ? 2 : 0,
      clientX: point.x,
      clientY: point.y,
    })
    if (mode !== 'untrusted-mousemove' || domEventType !== 'mousemove') Object.defineProperty(event, 'isTrusted', { configurable: true, value: true })
    eventTarget.dispatchEvent(event)
  }
  const sent: Array<{ method: string; params: Record<string, unknown> }> = []
  const cdp: CdpClient = {
    evaluate: async expression => {
      const result = await domWindow.eval(expression)
      if (expression.includes('ROUND23_TREE_CLICK_OBSERVATION_INSTALL')) applyBeforeInitialMove()
      return result
    },
    send: async (method, params = {}) => {
      if (method !== 'Input.dispatchMouseEvent') throw new Error('unexpected inter-event tree command')
      sent.push({ method, params })
      dispatch(String(params.type || 'unknown'), params)
      if (params.type === 'mouseReleased') dispatch('click', params)
      if (params.type === 'mouseMoved') {
        trace.elementHitAfterMove = tokenOf(elementFromCssPoint(Number(params.x), Number(params.y)))
        trace.originalConnectedAfterMove = target.isConnected
        trace.currentTargetAfterMove = tokenOf(currentTarget)
      }
      return {}
    },
  }
  return {
    cdp,
    sent,
    trace,
    close: async () => { await domWindow.happyDOM.close() },
  }
}

async function runInterEventTargetStabilityDiagnostic(mode: InterEventTargetStabilityMode) {
  const fixture = createInterEventTargetStabilityFixture(mode)
  const phase = createTreePhase()
  const waitCalls: Array<{ label: string; timeoutMs: number; intervalMs: number }> = []
  let result: Awaited<ReturnType<RunnerApi['runRound23RootTreeExpansion']>> | null = null
  let error: (Error & { treeExpansionDiagnostic?: Record<string, unknown> }) | null = null
  try {
    result = await runner.runRound23RootTreeExpansion(fixture.cdp, phase.phase, { waitForCondition: createControlledTreeWait(waitCalls) })
  } catch (caught) {
    error = caught as Error & { treeExpansionDiagnostic?: Record<string, unknown> }
  }
  return { fixture, phase, waitCalls, result, error, diagnostic: result?.diagnostic || error?.treeExpansionDiagnostic || null }
}

function createTreePhase() {
  const checks: Array<{ id: string; detail: string; pass: boolean; evidence: unknown }> = []
  return { checks, phase: { check: (id: string, detail: string, pass: boolean, evidence: unknown) => checks.push({ id, detail, pass, evidence }) } }
}

async function expectTreeExpansionFailure(
  mode: Parameters<typeof createTreeExpansionFixture>[0],
  expectedCategory: string,
  initial: Partial<TreeFixtureState> = {},
) {
  const fixture = createTreeExpansionFixture(mode, initial)
  const phase = createTreePhase()
  const waitCalls: Array<{ label: string; timeoutMs: number; intervalMs: number }> = []
  let caught: unknown = null
  try {
    await runner.runRound23RootTreeExpansion(fixture.cdp, phase.phase, { waitForCondition: createControlledTreeWait(waitCalls) })
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(Error)
  const diagnostic = (caught as Error & { treeExpansionDiagnostic?: Record<string, unknown> }).treeExpansionDiagnostic
  expect(diagnostic?.failureCategory).toBe(expectedCategory)
  expect(diagnostic?.waitLabel).toBe('root tree expansion')
  expect(diagnostic?.before).toMatchObject({ rowCount: expect.any(Number), rows: expect.any(Array) })
  expect(diagnostic?.after).toMatchObject({ rowCount: expect.any(Number), rows: expect.any(Array) })
  expect(phase.checks).toHaveLength(1)
  expect(phase.checks[0]).toMatchObject({ id: 'tree-root-child-grandchild', pass: false, evidence: { status: 'FAIL' } })
  expect(JSON.stringify(diagnostic)).not.toContain('C:\\Users\\')
  return { fixture, diagnostic, phase, waitCalls }
}

afterEach(() => {
  cleanupOwnedMounts()
})

describe('Round 23 breadcrumb state contract', () => {
  it('cleans the actual Vue component and owned host after a controlled failure without removing an unrelated body node', () => {
    const sentinel = document.createElement('div')
    sentinel.dataset.round23Sentinel = 'unrelated'
    try {
      document.body.append(sentinel)
      const wrapper = mountTree('游戏', [])
      const host = wrapper.element.parentElement
      const failure = new Error('CONTROLLED_ASSERTION_FAILURE')
      let caught: unknown = null
      try {
        throw failure
      } catch (error) {
        caught = error
      } finally {
        cleanupOwnedMounts()
      }
      expect(caught).toBe(failure)
      expect(wrapper.vm.$.isUnmounted).toBe(true)
      expect(host?.isConnected).toBe(false)
      expect(sentinel.isConnected).toBe(true)
    } finally {
      sentinel.remove()
    }
  })

  it('uses the production game page label and requires a noninteractive current page-root crumb', () => {
    const wrapper = mountTree('游戏', [])
    const root = wrapper.find('.resource-library-folder-tree__crumb--root')
    expect(root.element.tagName).toBe('SPAN')
    expect(root.attributes('aria-current')).toBe('true')
    const state = evaluateBreadcrumb(runner.resourceLibraryBreadcrumbExpression('游戏'))
    expect(state).toMatchObject({
      containerCount: 1,
      crumbCount: 1,
      rootCount: 1,
      rootTag: 'SPAN',
      rootCurrent: 'true',
      rootLabel: '游戏',
      folderSegmentCount: 0,
      rootState: true,
    })
    disposeOwnedMount(wrapper)
  })

  it('captures and matches a custom page-root label without a resource-specific literal', () => {
    const wrapper = mountTree('自定义页', [])
    const state = evaluateBreadcrumb(runner.resourceLibraryBreadcrumbExpression('自定义页'))
    expect(state.rootLabel).toBe('自定义页')
    expect(state.rootState).toBe(true)
    expect(evaluateBreadcrumb(runner.resourceLibraryBreadcrumbExpression('其他页面')).rootState).toBe(false)
    disposeOwnedMount(wrapper)
  })

  it('fails closed when the breadcrumb container or page-root crumb is missing', () => {
    expect(evaluateBreadcrumb(runner.resourceLibraryBreadcrumbExpression('游戏'))).toMatchObject({ containerCount: 0, rootCount: 0, rootState: false })
  })

  it('rejects ancestor-root button state and residual folder segments', () => {
    const wrapper = mountTree('游戏', [{ id: 'root', name: 'Round23 根文件夹' }, { id: 'child', name: 'Round23 子文件夹' }])
    const crumbs = wrapper.findAll('.resource-library-folder-tree__crumb')
    expect(crumbs[0].element.tagName).toBe('BUTTON')
    expect(crumbs[2].element.tagName).toBe('SPAN')
    expect(crumbs[2].attributes('aria-current')).toBe('true')
    const state = evaluateBreadcrumb(runner.resourceLibraryBreadcrumbExpression('游戏'))
    expect(state).toMatchObject({ containerCount: 1, rootCount: 1, rootTag: 'BUTTON', rootLabel: '游戏', folderSegmentCount: 2, rootState: false })
    disposeOwnedMount(wrapper)
  })

  it('fails closed for duplicate page-root crumbs and a non-current page-root', () => {
    const wrapper = mountTree('游戏', [])
    const container = wrapper.find('.resource-library-folder-tree__breadcrumb').element
    const duplicate = container.querySelector('.resource-library-folder-tree__crumb--root')?.cloneNode(true)
    expect(duplicate).not.toBeNull()
    container.append(duplicate as Node)
    expect(evaluateBreadcrumb(runner.resourceLibraryBreadcrumbExpression('游戏')).rootState).toBe(false)
    container.removeChild(duplicate as Node)
    const root = container.querySelector('.resource-library-folder-tree__crumb--root')
    root?.removeAttribute('aria-current')
    expect(evaluateBreadcrumb(runner.resourceLibraryBreadcrumbExpression('游戏')).rootState).toBe(false)
    disposeOwnedMount(wrapper)
  })

  it('classifies a missing root row as a target miss before physical input', async () => {
    const { fixture, diagnostic, phase, waitCalls } = await expectTreeExpansionFailure('no-hit', 'target-not-hit', { rootPresent: false, chevronCount: 0 })
    expect(diagnostic?.before).toMatchObject({ rowCount: 0, rows: [] })
    expect(fixture.dispatched).toHaveLength(0)
    expect(waitCalls).toHaveLength(0)
    expect(phase.checks[0].evidence).toMatchObject({ status: 'FAIL' })
  })

  it('distinguishes an unmatched level-one identity from an absent root row', async () => {
    const { diagnostic } = await expectTreeExpansionFailure('no-hit', 'target-not-hit', { rootIdentityMatches: false })
    expect(diagnostic?.before).toMatchObject({ rowCount: 1, otherRowCount: 1, levelCounts: { '1': 1 } })
  })

  it('distinguishes an already-expanded root whose child never appears', async () => {
    const { fixture, diagnostic } = await expectTreeExpansionFailure('no-hit', 'state-changed-child-not-rendered', { rootExpanded: true })
    expect(diagnostic?.before).toMatchObject({ rows: [expect.objectContaining({ nameClass: 'root', ariaExpanded: 'true' })] })
    expect(fixture.dispatched).toHaveLength(0)
  })

  it('classifies a missing chevron without claiming that a physical click occurred', async () => {
    const { fixture, diagnostic, waitCalls } = await expectTreeExpansionFailure('no-hit', 'target-not-hit', { chevronCount: 0 })
    expect(diagnostic?.physicalClick).toMatchObject({ attempted: true, dispatchAcknowledged: false, dispatchedEventCount: 0 })
    expect(fixture.dispatched).toHaveLength(0)
    expect(waitCalls).toHaveLength(0)
  })

  it('separates an acknowledged physical click from a root state change that never occurs', async () => {
    const { fixture, diagnostic } = await expectTreeExpansionFailure('click-no-state-change', 'handler-or-state')
    expect(fixture.dispatched).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased'])
    expect(diagnostic?.physicalClick).toMatchObject({ attempted: true, dispatchAcknowledged: true, dispatchedEventCount: 3 })
    expect(diagnostic?.after).toMatchObject({ rows: [expect.objectContaining({ nameClass: 'root', ariaExpanded: 'false' })] })
  })

  it('classifies a visible tree loading error after the click', async () => {
    const { diagnostic } = await expectTreeExpansionFailure('load-error', 'load-error')
    expect(diagnostic?.after).toMatchObject({ errorCount: 1, loadState: 'error' })
  })

  it('classifies a child still missing while the tree reports loading', async () => {
    const { diagnostic } = await expectTreeExpansionFailure('still-loading', 'tree-load-still-active')
    expect(diagnostic?.after).toMatchObject({ loadingCount: 1, loadState: 'loading' })
  })

  it('classifies a child name at an unexpected tree level', async () => {
    const { diagnostic } = await expectTreeExpansionFailure('wrong-child-level', 'child-level-mismatch')
    expect(diagnostic?.after).toMatchObject({ rows: [expect.any(Object), expect.objectContaining({ nameClass: 'child', ariaLevel: '3' })] })
  })

  it('reports a level-two row without exposing its name when the expected child identity is absent', async () => {
    const { diagnostic } = await expectTreeExpansionFailure('success', 'expected-child-identity-not-observed', { childIdentityMatches: false })
    expect(diagnostic?.after).toMatchObject({ rows: [expect.any(Object), expect.objectContaining({ nameClass: 'other', ariaLevel: '2' })] })
    expect(JSON.stringify(diagnostic)).not.toContain('Round23 子文件夹')
  })

  it('keeps the same physical click path and passes when the level-two child appears', async () => {
    const fixture = createTreeExpansionFixture('success')
    const phase = createTreePhase()
    const waitCalls: Array<{ label: string; timeoutMs: number; intervalMs: number }> = []
    const result = await runner.runRound23RootTreeExpansion(fixture.cdp, phase.phase, { waitForCondition: createControlledTreeWait(waitCalls) })
    expect(result.status).toBe('PASS')
    expect(result.click).toMatchObject({ attempted: true, dispatchAcknowledged: true, dispatchedEventCount: 3 })
    expect(fixture.dispatched).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased'])
    expect(waitCalls).toEqual([{ label: 'root tree expansion', timeoutMs: 12000, intervalMs: 150 }])
    expect(phase.checks).toHaveLength(0)
  })

  it('keeps createSyntheticCdp aligned through page, root, child, and physical breadcrumb-back states', async () => {
    const fixture = {
      byPage: { games: [{ id: 'game-r23-01', resourceType: 'game', name: 'Round23 游戏资源 1' }] },
      expected: { aggregateIds: [], aggregateNames: [] },
      group: { members: [] },
      resourceCount: 1,
    }
    const cdp = await runner.createSyntheticCdp(() => fixture, 'normal', 'main', null, null, { initialHash: '#/games' })
    try {
      const initial = await cdp.evaluate(runner.resourceLibraryBreadcrumbExpression('游戏')) as BreadcrumbState
      expect(initial).toMatchObject({ containerCount: 1, rootCount: 1, rootTag: 'SPAN', rootCurrent: 'true', rootLabel: '游戏', folderSegmentCount: 0, rootState: true })

      await clickSelector(cdp, '.resource-library-folder-tree__row[aria-level="1"] .resource-library-folder-tree__chevron')
      const navigation = await runner.runResourceLibraryBreadcrumbNavigation(cdp)
      expect(navigation.breadcrumbBeforeChild).toMatchObject({ rootTag: 'BUTTON', rootLabel: '游戏', folderSegmentCount: 1, rootState: false })
      expect(navigation.childBreadcrumbText).toContain('Round23 子文件夹')
      expect(navigation.breadcrumbBack).toBeTruthy()
      expect(navigation.afterBack).toMatchObject({ containerCount: 1, crumbCount: 1, rootCount: 1, rootTag: 'SPAN', rootCurrent: 'true', rootLabel: '游戏', folderSegmentCount: 0, rootState: true })
    } finally {
      await cdp.close?.()
    }
    expect(cdp.world.closed).toBe(true)
  })

  it('runs the real acceptance consumer through the tree snapshot before propagating a later fatal', async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'grm-round23-tree-rows-regression-'))
    const outputDir = join(tempRoot, 'output')
    let cdp: Awaited<ReturnType<RunnerApi['createSyntheticCdp']>> | null = null
    const controlledStop = new Error('CONTROLLED_AFTER_TREE_SNAPSHOT')
    try {
      const fixture = runner.buildFixtureDefinition(tempRoot, null)
      cdp = await runner.createSyntheticCdp(() => fixture, 'normal', 'main', null, null, { initialHash: '#/' })
      await cdp.evaluate('globalThis.performance = { now: () => Date.now() }; true')
      const originalEvaluate = cdp.evaluate.bind(cdp)
      cdp.evaluate = async (expression: string) => {
        if (expression.includes('const containers = Array.from(document.querySelectorAll')) throw controlledStop
        return originalEvaluate(expression)
      }
      const recorder = runner.createRecorder(outputDir)
      let caught: unknown = null
      try {
        await runner.runResourceLibraryAcceptance(cdp, 0, null, fixture, outputDir, recorder, null, {
          syntheticIo: true,
          tempRoot,
          listCdpTargets: async () => cdp?.targets() || [],
          entryNow: () => Date.now(),
          entrySleep: async () => {},
        })
      } catch (error) {
        caught = error
      }

      expect(caught).toBe(controlledStop)
      expect(cdp.world).toMatchObject({ rootExpanded: true, childExpanded: true })
      const mixed = recorder.results.phases.find(phase => phase.name === 'mixed-collection-and-scroll')
      const treeCheck = mixed?.checks.find(check => check.id === 'tree-root-child-grandchild')
      expect(treeCheck).toMatchObject({ pass: true, status: 'PASS', evidence: { rows: expect.arrayContaining([
        expect.objectContaining({ name: 'Round23 根文件夹', level: '1', expanded: 'true' }),
        expect.objectContaining({ name: 'Round23 子文件夹', level: '2', expanded: 'true' }),
        expect.objectContaining({ name: 'Round23 孙文件夹', level: '3' }),
      ]) } })
    } finally {
      await cdp?.close?.()
      rmSync(tempRoot, { recursive: true, force: true })
    }
  })
})

describe('Round 23 physical tree click target and handler diagnostics', () => {
  it('records the unique root chevron, center/edge hit tests, and all page event stages on success', async () => {
    const run = await runPhysicalTreeDiagnostic('success')
    try {
      expect(run.error).toBeNull()
      expect(run.result?.status).toBe('PASS')
      expect(run.diagnostic).toMatchObject({
        targetResolution: {
          uniqueRootRow: true,
          uniqueTarget: true,
          isButton: true,
          targetInsideRoot: true,
        },
        targetProbe: {
          ready: true,
          center: { hitCategory: 'target', hitTarget: true },
          edgeHitTests: [
            { hitCategory: 'target', hitTarget: true },
            { hitCategory: 'target', hitTarget: true },
            { hitCategory: 'target', hitTarget: true },
            { hitCategory: 'target', hitTarget: true },
          ],
        },
        timeline: expect.arrayContaining([
          expect.objectContaining({ kind: 'aria-expanded', rowClass: 'root' }),
          expect.objectContaining({ kind: 'child-row-rendered', rowClass: 'child' }),
        ]),
      })
      expect(run.diagnostic?.physicalClick).toMatchObject({
        dispatchAcknowledged: true,
        dispatchedEventCount: 3,
        dispatch: expect.arrayContaining([
          expect.objectContaining({ type: 'mousePressed', hitCategory: 'target', hitTarget: true }),
          expect.objectContaining({ type: 'mouseReleased', hitCategory: 'target', hitTarget: true }),
        ]),
      })
      expect(run.diagnostic?.events).toMatchObject({
        capture: {
          mousedown: expect.objectContaining({ observed: true, isTrusted: expect.any(Boolean), targetCategory: 'target' }),
          mouseup: expect.objectContaining({ observed: true, targetCategory: 'target' }),
          click: expect.objectContaining({ observed: true, targetCategory: 'target' }),
        },
        target: {
          mousedown: expect.objectContaining({ observed: true }),
          mouseup: expect.objectContaining({ observed: true }),
          click: expect.objectContaining({ observed: true }),
        },
        bubble: {
          mousedown: expect.objectContaining({ observed: true }),
          mouseup: expect.objectContaining({ observed: true }),
          click: expect.objectContaining({ observed: true }),
        },
      })
      expect(run.diagnostic?.cleanup).toMatchObject({ listenersRemoved: true, observerRemoved: true })
      expect(await run.fixture.read('typeof window.__round23TreeClickObservationV1')).toBe('undefined')
    } finally {
      await run.fixture.close()
    }
  })

  it('classifies an overlay hit as target-not-hit without dispatching protocol input', async () => {
    const run = await runPhysicalTreeDiagnostic('target-not-hit')
    try {
      expect(run.error?.treeExpansionDiagnostic).toBeTruthy()
      expect(run.diagnostic).toMatchObject({ failureCategory: 'target-not-hit', targetProbe: { ready: false } })
      expect(run.diagnostic?.targetProbe).toMatchObject({
        center: { hitCategory: 'other', hitTarget: false },
      })
      expect(run.fixture.sent.filter(event => event.method === 'Input.dispatchMouseEvent')).toHaveLength(0)
    } finally {
      await run.fixture.close()
    }
  })

  it('refuses to press when the page observed no mouse move despite a protocol acknowledgement', async () => {
    const run = await runPhysicalTreeDiagnostic('no-page-events')
    try {
      expect(run.diagnostic).toMatchObject({
        failureCategory: 'physical-click-failed',
        physicalClick: { dispatchAcknowledged: false, dispatchedEventCount: 1, acknowledgedEventCount: 1 },
        events: {
          capture: { mousedown: null, mouseup: null, click: null },
          target: { mousedown: null, mouseup: null, click: null },
          bubble: { mousedown: null, mouseup: null, click: null },
        },
      })
      expect(run.fixture.sent.map(event => event.params.type)).toEqual(['mouseMoved'])
      expect(run.diagnostic?.after).toMatchObject({ rows: [expect.objectContaining({ nameClass: 'root', ariaExpanded: 'false' })] })
    } finally {
      await run.fixture.close()
    }
  })

  it('classifies mousedown and mouseup without click as click-not-observed', async () => {
    const run = await runPhysicalTreeDiagnostic('mouse-without-click')
    try {
      expect(run.diagnostic).toMatchObject({
        failureCategory: 'unknown',
        events: {
          capture: {
            mousedown: expect.objectContaining({ observed: true }),
            mouseup: expect.objectContaining({ observed: true }),
            click: null,
          },
        },
      })
    } finally {
      await run.fixture.close()
    }
  })

  it('classifies an observed click with no root state transition', async () => {
    const run = await runPhysicalTreeDiagnostic('click-no-state-change')
    try {
      expect(run.diagnostic).toMatchObject({
        failureCategory: 'handler-or-state',
        events: { capture: { click: expect.objectContaining({ observed: true }) } },
        timeline: [],
      })
    } finally {
      await run.fixture.close()
    }
  })

  it('classifies a root state transition whose child row never renders', async () => {
    const run = await runPhysicalTreeDiagnostic('state-change-no-child')
    try {
      expect(run.diagnostic).toMatchObject({
        failureCategory: 'state-changed-child-not-rendered',
        after: { rows: [expect.objectContaining({ nameClass: 'root', ariaExpanded: 'true' })] },
        timeline: [expect.objectContaining({ kind: 'aria-expanded', rowClass: 'root' })],
      })
    } finally {
      await run.fixture.close()
    }
  })

  it.each([
    ['load-error', 'load-error'],
    ['still-loading', 'tree-load-still-active'],
  ] as const)('keeps %s state evidence ahead of a generic click classification', async (mode, expectedCategory) => {
    const run = await runPhysicalTreeDiagnostic(mode)
    try {
      expect(run.diagnostic).toMatchObject({ failureCategory: expectedCategory })
    } finally {
      await run.fixture.close()
    }
  })

  it('removes every temporary listener and observer when physical dispatch throws', async () => {
    const run = await runPhysicalTreeDiagnostic('throw-on-pressed')
    try {
      expect(run.error).toBeInstanceOf(Error)
      expect(run.diagnostic).toMatchObject({
        failureCategory: 'physical-click-failed',
        cleanup: { listenersRemoved: true, observerRemoved: true },
      })
      expect(await run.fixture.read('typeof window.__round23TreeClickObservationV1')).toBe('undefined')
    } finally {
      await run.fixture.close()
    }
  })
})

describe('Round 23 physical target pointer-events semantics', () => {
  it('allows a hit-tested descendant through a pointer-events-none ancestor while preserving fail-closed guards', async () => {
    const cases: Array<{ mode: PhysicalTargetProbeMode; shouldResolve: boolean; expectedHitTarget: boolean; expectedSuppression: string[] }> = [
      { mode: 'ancestor-pointer-events-none', shouldResolve: true, expectedHitTarget: true, expectedSuppression: [] },
      { mode: 'ancestor-pointer-events-none-descendant-hit', shouldResolve: true, expectedHitTarget: true, expectedSuppression: [] },
      { mode: 'batch-import-close', shouldResolve: true, expectedHitTarget: true, expectedSuppression: [] },
      { mode: 'ancestor-aria-hidden', shouldResolve: false, expectedHitTarget: true, expectedSuppression: ['aria-hidden'] },
      { mode: 'ancestor-inert', shouldResolve: false, expectedHitTarget: true, expectedSuppression: ['inert'] },
      { mode: 'target-pointer-events-none', shouldResolve: false, expectedHitTarget: true, expectedSuppression: ['pointer-events-none'] },
      { mode: 'hit-miss', shouldResolve: false, expectedHitTarget: false, expectedSuppression: [] },
    ]
    const observations: Array<Record<string, unknown>> = []
    for (const testCase of cases) {
      const fixture = createPhysicalTargetProbeFixture(testCase.mode)
      try {
        const probe = await fixture.cdp.evaluate(fixture.probeExpression) as {
          exists: boolean
          ready: boolean
          interactable: boolean
          hitTarget: boolean
          suppression: Array<{ reasons: string[] }>
        }
        const suppressionReasons = probe.suppression.flatMap(entry => entry.reasons)
        let resolvedReady = false
        let resolveError: string | null = null
        try {
          const resolved = await runner.resolvePhysicalTarget(fixture.cdp, fixture.probeExpression, null, testCase.mode) as { ready?: boolean }
          resolvedReady = resolved.ready === true
        } catch (error) {
          resolveError = error instanceof Error ? error.message : String(error)
        }
        expect(probe.exists).toBe(true)
        expect(probe.hitTarget).toBe(testCase.expectedHitTarget)
        expect(suppressionReasons).toEqual(expect.arrayContaining(testCase.expectedSuppression))
        expect(probe.ready).toBe(testCase.shouldResolve)
        expect(probe.interactable).toBe(testCase.shouldResolve || testCase.mode === 'hit-miss')
        expect(resolvedReady).toBe(testCase.shouldResolve)
        if (testCase.shouldResolve) expect(resolveError).toBeNull()
        else expect(resolveError).toMatch(/physical target is not safely interactable/)
        observations.push({ mode: testCase.mode, ready: probe.ready, interactable: probe.interactable, hitTarget: probe.hitTarget, resolvedReady, resolveError })
      } finally {
        await fixture.close()
      }
    }
    expect(observations).toEqual([
      { mode: 'ancestor-pointer-events-none', ready: true, interactable: true, hitTarget: true, resolvedReady: true, resolveError: null },
      { mode: 'ancestor-pointer-events-none-descendant-hit', ready: true, interactable: true, hitTarget: true, resolvedReady: true, resolveError: null },
      { mode: 'batch-import-close', ready: true, interactable: true, hitTarget: true, resolvedReady: true, resolveError: null },
      { mode: 'ancestor-aria-hidden', ready: false, interactable: false, hitTarget: true, resolvedReady: false, resolveError: expect.stringMatching(/physical target is not safely interactable/) },
      { mode: 'ancestor-inert', ready: false, interactable: false, hitTarget: true, resolvedReady: false, resolveError: expect.stringMatching(/physical target is not safely interactable/) },
      { mode: 'target-pointer-events-none', ready: false, interactable: false, hitTarget: true, resolvedReady: false, resolveError: expect.stringMatching(/physical target is not safely interactable/) },
      { mode: 'hit-miss', ready: false, interactable: true, hitTarget: false, resolvedReady: false, resolveError: expect.stringMatching(/physical target is not safely interactable/) },
    ])
  })
})

describe('Round 23 inter-event target stability diagnostics', () => {
  it('re-probes and relocates once when the same connected root chevron shifts before the first mouse move', async () => {
    const run = await runInterEventTargetStabilityDiagnostic('layout-shift-before-move')
    try {
      expect(run.fixture.trace).toMatchObject({
        preMoveMutationApplied: true,
        preMoveHit: 'other',
        preMoveCurrentTarget: 'original',
        preMoveOriginalConnected: true,
        preMoveRectTop: 185.94,
        layoutShifted: true,
      })
      expect(run.error).toBeNull()
      expect(run.result?.status).toBe('PASS')
      expect(run.fixture.trace.actualTargets).toEqual(['original', 'original', 'original', 'original'])
      expect(run.fixture.sent.map(event => event.params)).toEqual([
        expect.objectContaining({ type: 'mouseMoved', x: 116.6, y: 198.14 }),
        expect.objectContaining({ type: 'mousePressed', x: 116.6, y: 198.14 }),
        expect.objectContaining({ type: 'mouseReleased', x: 116.6, y: 198.14 }),
      ])
      const physicalClick = run.diagnostic?.physicalClick as any
      expect(physicalClick.dispatch[0]).toMatchObject({
        type: 'mouseMoved',
        sent: true,
        preflight: {
          failureCategory: null,
          requestedHit: { hitTarget: false, hitCategory: 'other' },
          targetResolution: { uniqueRootRow: true, uniqueTarget: true, targetResolved: true, targetInsideRoot: true, isButton: true },
          targetProbe: { ready: true, buttonRect: { top: 185.94 }, target: { isConnected: true, identity: 'tree-target-1' } },
          retarget: { x: 116.6, y: 198.14, hit: { hitTarget: true } },
        },
      })
    } finally {
      await run.fixture.close()
    }
  })

  it('records an overlay hit and sends no physical input when the chevron is obscured before movement', async () => {
    const run = await runInterEventTargetStabilityDiagnostic('overlay-before-move')
    try {
      expect(run.fixture.trace).toMatchObject({ preMoveMutationApplied: true, preMoveHit: 'overlay', overlayAdded: true })
      expect(run.error?.treeExpansionDiagnostic).toBeTruthy()
      expect(run.fixture.sent).toEqual([])
      const physicalClick = (run.diagnostic as any)?.physicalClick
      expect(physicalClick.dispatch).toHaveLength(1)
      expect(physicalClick.dispatch[0]).toMatchObject({
        type: 'mouseMoved',
        sent: false,
        preflight: {
          failureCategory: 'obstructed-before-input',
          requestedHit: { hitTarget: false, hitCategory: 'other' },
          targetResolution: { targetResolved: true },
          targetProbe: { ready: false, buttonRect: { top: 100.6 }, center: { hitTarget: false, hitCategory: 'other' } },
        },
      })
    } finally {
      await run.fixture.close()
    }
  })

  it('rejects a replacement chevron before input even when the old point hits the new node', async () => {
    const run = await runInterEventTargetStabilityDiagnostic('target-replaced-before-move')
    try {
      expect(run.fixture.trace).toMatchObject({
        preMoveMutationApplied: true,
        preMoveHit: 'replacement',
        preMoveCurrentTarget: 'replacement',
        preMoveOriginalConnected: false,
      })
      expect(run.error?.treeExpansionDiagnostic).toBeTruthy()
      expect(run.fixture.sent).toEqual([])
      const physicalClick = (run.diagnostic as any)?.physicalClick
      expect(physicalClick.dispatch).toHaveLength(1)
      expect(physicalClick.dispatch[0]).toMatchObject({
        type: 'mouseMoved',
        sent: false,
        preflight: {
          failureCategory: 'target-replaced-before-input',
          requestedHit: { hitTarget: true, currentTargetIdentity: 'tree-target-2', originalTargetIdentity: 'tree-target-1' },
          targetResolution: { uniqueTarget: true, targetResolved: false },
          targetProbe: { target: { isConnected: false, identity: 'tree-target-1' } },
        },
      })
    } finally {
      await run.fixture.close()
    }
  })

  it('reconfirms and physically clicks the same root chevron after a one-time layout shift on mouse move', async () => {
    const run = await runInterEventTargetStabilityDiagnostic('layout-shift-after-move')
    try {
      expect(run.error).toBeNull()
      expect(run.result?.status).toBe('PASS')
      expect(run.fixture.trace.layoutShifted).toBe(true)
      expect(run.fixture.trace.actualTargets).toEqual(['original', 'original', 'original', 'original', 'original'])
      expect(run.diagnostic?.physicalClick).toMatchObject({
        dispatchAcknowledged: true,
        dispatch: [
          expect.objectContaining({ type: 'mouseMoved', x: 116.6, y: 112.8 }),
          expect.objectContaining({ type: 'mouseMoved', x: 116.6, y: 198.14, hitTarget: true }),
          expect.objectContaining({ type: 'mousePressed', x: 116.6, y: 198.14, hitTarget: true }),
          expect.objectContaining({ type: 'mouseReleased', x: 116.6, y: 198.14, hitTarget: true }),
        ],
      })
      expect(run.diagnostic?.events).toMatchObject({
        target: { click: expect.objectContaining({ observed: true, targetCategory: 'target' }) },
      })
      expect(run.diagnostic?.timeline).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'aria-expanded', rowClass: 'root' })]))
    } finally {
      await run.fixture.close()
    }
  })

  it('accepts the observed integer coordinate for a trusted mouse move to the same connected chevron descendant', async () => {
    const run = await runInterEventTargetStabilityDiagnostic('integer-coordinate-quantization')
    try {
      const physicalClick = run.diagnostic?.physicalClick as { dispatch?: Array<Record<string, any>> } | undefined
      const move = physicalClick?.dispatch?.[0]
      expect(move).toMatchObject({
        type: 'mouseMoved',
        x: 338.26,
        y: 496.93,
        requestedPoint: { x: 338.26, y: 496.93 },
        actualMouseMove: {
          observed: true,
          isTrusted: true,
          x: 338,
          y: 496,
          actualTargetIdentity: 'tree-target-2',
          currentTargetIdentity: 'tree-target-1',
          originalTargetIdentity: 'tree-target-1',
          currentTargetRelation: 'target-descendant',
          originalTargetRelation: 'target-descendant',
        },
      })
      expect(run.fixture.trace.actualTargets[0]).toBe('descendant')
      expect(run.diagnostic?.targetProbe).toMatchObject({ target: { isConnected: true, identity: 'tree-target-1' } })
      expect(run.error).toBeNull()
      expect(run.result?.status).toBe('PASS')
      expect(run.fixture.trace.actualTargets).toEqual(['descendant', 'descendant', 'descendant', 'descendant'])
      expect(run.fixture.sent.map(event => event.params.type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased'])
      expect(run.diagnostic?.cleanup).toMatchObject({ listenersRemoved: true, observerRemoved: true, temporaryStateRemoved: true })
      expect(run.waitCalls).toEqual([{ label: 'root tree expansion', timeoutMs: 12000, intervalMs: 150 }])
    } finally {
      await run.fixture.close()
    }
  })

  it.each([
    ['coordinate-quantization-overflow', true],
    ['untrusted-mousemove', false],
  ] as const)('fails closed for %s while keeping the original connected chevron hit', async (mode, isTrusted) => {
    const run = await runInterEventTargetStabilityDiagnostic(mode)
    try {
      const physicalClick = run.diagnostic?.physicalClick as { dispatch?: Array<Record<string, any>>; dispatchAcknowledged?: boolean; dispatchedEventCount?: number; acknowledgedEventCount?: number } | undefined
      const move = physicalClick?.dispatch?.[0]
      expect(move).toMatchObject({
        type: 'mouseMoved',
        requestedPoint: { x: 338.26, y: 496.93 },
        actualMouseMove: {
          observed: true,
          isTrusted,
          actualTargetIdentity: 'tree-target-2',
          currentTargetIdentity: 'tree-target-1',
          originalTargetIdentity: 'tree-target-1',
          currentTargetRelation: 'target-descendant',
          originalTargetRelation: 'target-descendant',
        },
      })
      expect(run.diagnostic?.targetProbe).toMatchObject({ target: { isConnected: true, identity: 'tree-target-1' } })
      expect(run.diagnostic?.failureCategory).toBe('physical-click-failed')
      expect(physicalClick).toMatchObject({ dispatchAcknowledged: false, dispatchedEventCount: 1, acknowledgedEventCount: 1 })
      expect(run.fixture.trace.actualTargets).toEqual(['descendant'])
      expect(run.fixture.sent.map(event => event.params.type)).toEqual(['mouseMoved'])
      expect(run.waitCalls).toHaveLength(0)
    } finally {
      await run.fixture.close()
    }
  })

  it('uses real DOM events and controlled geometry to separate replacement, overlay shift, and coordinate mismatch', async () => {
    const modes: InterEventTargetStabilityMode[] = ['target-replaced-after-move', 'overlay-after-move', 'coordinate-mismatch']
    const runs = [] as Array<Awaited<ReturnType<typeof runInterEventTargetStabilityDiagnostic>>>
    try {
      for (const mode of modes) runs.push(await runInterEventTargetStabilityDiagnostic(mode))

      const branchEvidence = runs.map(run => ({
        mode: run.fixture.trace.mode,
        mouseMoveTarget: run.fixture.trace.mouseMoveTarget,
        actualTargets: run.fixture.trace.actualTargets,
        elementHitAfterMove: run.fixture.trace.elementHitAfterMove,
        originalConnectedAfterMove: run.fixture.trace.originalConnectedAfterMove,
        currentTargetAfterMove: run.fixture.trace.currentTargetAfterMove,
        overlayAdded: run.fixture.trace.overlayAdded,
      }))
      expect(branchEvidence).toEqual([
        {
          mode: 'target-replaced-after-move',
          mouseMoveTarget: 'original',
          actualTargets: ['original'],
          elementHitAfterMove: 'replacement',
          originalConnectedAfterMove: false,
          currentTargetAfterMove: 'replacement',
          overlayAdded: false,
        },
        {
          mode: 'overlay-after-move',
          mouseMoveTarget: 'original',
          actualTargets: ['original'],
          elementHitAfterMove: 'overlay',
          originalConnectedAfterMove: true,
          currentTargetAfterMove: 'original',
          overlayAdded: true,
        },
        {
          mode: 'coordinate-mismatch',
          mouseMoveTarget: null,
          actualTargets: ['other'],
          elementHitAfterMove: 'original',
          originalConnectedAfterMove: true,
          currentTargetAfterMove: 'original',
          overlayAdded: false,
        },
      ])
      for (const run of runs) expect(run.fixture.sent.map(event => event.params.type)).toEqual(['mouseMoved'])
      expect(runs[2].fixture.trace.coordinateDelta.x).toBeGreaterThan(100)
      expect(runs[2].fixture.trace.coordinateDelta.y).toBeGreaterThan(100)

      const diagnosticSummary = runs.map(run => {
        const diagnostic = run.diagnostic as any
        const physicalClick = diagnostic?.physicalClick || {}
        const dispatch = Array.isArray(physicalClick.dispatch) ? physicalClick.dispatch : []
        return {
          mode: run.fixture.trace.mode,
          failureCategory: diagnostic?.failureCategory || null,
          perEventSnapshots: dispatch.length === 1 && dispatch.every((event: any) => !!event?.before && !!event?.after),
          actualMouseMoveEvidence: typeof dispatch[0]?.actualMouseMove?.actualTargetIdentity === 'string',
          failClosed: run.fixture.sent.every((event: any) => event.params.type !== 'mousePressed' && event.params.type !== 'mouseReleased'),
        }
      })
      expect(diagnosticSummary).toEqual([
        { mode: 'target-replaced-after-move', failureCategory: 'target-replaced', perEventSnapshots: true, actualMouseMoveEvidence: true, failClosed: true },
        { mode: 'overlay-after-move', failureCategory: 'hit-shifted-after-move', perEventSnapshots: true, actualMouseMoveEvidence: true, failClosed: true },
        { mode: 'coordinate-mismatch', failureCategory: 'coordinate-mismatch', perEventSnapshots: true, actualMouseMoveEvidence: true, failClosed: true },
      ])
    } finally {
      for (const run of runs) await run.fixture.close()
    }
  })

  it('fails closed when the same root chevron keeps moving after the single bounded retarget', async () => {
    const run = await runInterEventTargetStabilityDiagnostic('continuous-layout-shift-after-move')
    try {
      expect(run.error?.treeExpansionDiagnostic).toBeTruthy()
      expect(run.diagnostic).toMatchObject({ failureCategory: 'hit-shifted-after-move', waitStatus: 'not-reached' })
      expect(run.fixture.trace.mouseMoveCount).toBe(2)
      expect(run.fixture.trace.actualTargets).toEqual(['original', 'original'])
      expect(run.fixture.sent.map(event => event.params.type)).toEqual(['mouseMoved', 'mouseMoved'])
      const dispatched = (run.diagnostic?.physicalClick as { dispatch?: unknown[] } | undefined)?.dispatch
      expect(dispatched).toHaveLength(2)
      expect(run.diagnostic?.events).toMatchObject({
        target: { mousedown: null, mouseup: null, click: null },
      })
      expect(run.diagnostic?.cleanup).toMatchObject({ listenersRemoved: true, observerRemoved: true, temporaryStateRemoved: true })
      expect(run.waitCalls).toHaveLength(0)
    } finally {
      await run.fixture.close()
    }
  })
})
