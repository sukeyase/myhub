// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'

type WheelState = {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  x: number
  y: number
  ready: boolean
}

type CdpClient = {
  evaluate: (expression: string) => Promise<unknown>
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>
}

type ScrollMatrixRow = {
  pageId: string
  viewport: number
  ownerScrollHeight?: number
  ownerClientHeight?: number
  lastItemVisible?: boolean
  lastItemOperable?: boolean
  lastItemFullyContained?: boolean
  wheelDispatchCount: number
  wheelReached: boolean
  lastItemReachable: boolean
  responsiveOverlayNormalization?: {
    attempted: boolean
    input: string | null
    before: Record<string, unknown>
    after: Record<string, unknown>
  }
  lastItemDiagnostics?: Record<string, unknown>
  horizontalOverflow: boolean | null
}

type ScrollMatrixPage = {
  id: string
  route: string
  ownerSelector: string
  pageSelector: string
  lastItemSelector: string
  lastItemSelectors?: readonly string[]
}

type ScrollMatrixSubcontract = {
  pass: boolean
  failures: Array<{ key: string; reasons: string[] }>
}

type RunnerApi = {
  runRound23FolderTreeContextTabAction: (cdp: CdpClient) => Promise<{
    evidence: {
      source: string
      path: string
      rootRowTargetCount: number
      physicalInput: Array<{ target: string; button: string; events: Array<{ type: string; acknowledged: boolean }> }>
      menu: { visible: boolean; rootCount: number; text: string[]; exactTargetCount: number }
      invocationCount: number
    }
    contract: { pass: boolean; reasons: string[] }
  }>
  physicalWheelUntilBottom: (cdp: CdpClient, selector: string) => Promise<{ reached: boolean; samples: WheelState[] }>
  closeResponsiveResourceOverlaysBeforeWheel: (cdp: CdpClient) => Promise<{
    attempted: boolean
    input: string | null
    before: Record<string, unknown>
    after: Record<string, unknown>
  }>
  ROUND23_SCROLL_MATRIX_PAGES: ScrollMatrixPage[]
  ROUND23_SCROLL_MATRIX_VIEWPORTS: number[]
  round23ScrollMatrixResultExpression?: (page: ScrollMatrixPage, token: string) => string
  evaluateRound23ScrollMatrixContract: (rows: unknown[]) => {
    pass: boolean
    matrixComplete: boolean
    expectedCount: number
    actualCount: number
    missing: string[]
    duplicates: string[]
    wheel: ScrollMatrixSubcontract
    lastItem: ScrollMatrixSubcontract
    horizontal: ScrollMatrixSubcontract
    failures: Array<{ key: string; reasons: string[] }>
  }
  runRound23ScrollMatrix: (cdp: CdpClient) => Promise<{
    rows: ScrollMatrixRow[]
    contract: {
      pass: boolean
      failures: Array<{ key: string; reasons: string[] }>
    }
  }>
}

const runner = require('../../scripts/round23-resource-accept.cjs') as RunnerApi

function makeFolderTreeContextMenuCdp(menuLabels: string[]) {
  const originalHash = window.location.hash
  const originalElementFromPoint = Object.getOwnPropertyDescriptor(document, 'elementFromPoint')
  document.body.innerHTML = '<div class="resource-library-folder-tree__row" role="treeitem" aria-level="1"><span class="resource-library-folder-tree__row-name">Round23 根文件夹</span></div>'
  window.location.hash = '#/games'
  const row = document.querySelector('.resource-library-folder-tree__row') as HTMLElement
  const inputEvents: Array<Record<string, unknown>> = []
  const evaluateExpressions: string[] = []
  const clickedLabels: string[] = []
  let hitTarget: Element = row
  const rectangle = (left: number, top: number, width: number, height: number) => ({
    x: left, y: top, left, top, right: left + width, bottom: top + height, width, height,
    toJSON: () => ({ x: left, y: top, left, top, right: left + width, bottom: top + height, width, height }),
  }) as DOMRect
  row.getBoundingClientRect = vi.fn(() => rectangle(20, 40, 240, 32))
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => hitTarget })
  row.addEventListener('contextmenu', event => {
    event.preventDefault()
    const menu = document.createElement('div')
    menu.className = 'fun-context-menu'
    menu.getBoundingClientRect = vi.fn(() => rectangle(260, 40, 220, Math.max(32, menuLabels.length * 32)))
    for (const label of menuLabels) {
      const item = document.createElement('div')
      item.className = 'fun-context-item'
      item.getBoundingClientRect = vi.fn(() => rectangle(270, 48, 200, 28))
      const text = document.createElement('span')
      text.className = 'fun-context-label'
      text.textContent = label
      item.append(text)
      item.addEventListener('click', () => {
        clickedLabels.push(label)
        menu.remove()
        hitTarget = row
      })
      menu.append(item)
    }
    document.body.append(menu)
    hitTarget = menu.querySelector('.fun-context-item') as Element
  })
  const cdp: CdpClient = {
    evaluate: async expression => {
      evaluateExpressions.push(expression)
      return new Function('document', `return (${expression})`)(document)
    },
    send: async (method, params = {}) => {
      inputEvents.push({ method, ...params })
      if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseReleased') {
        const button = params.button === 'right' ? 2 : 0
        hitTarget.dispatchEvent(new MouseEvent(button === 2 ? 'contextmenu' : 'click', {
          bubbles: true,
          cancelable: true,
          button,
          clientX: Number(params.x),
          clientY: Number(params.y),
        }))
      }
      return {}
    },
  }
  return {
    cdp,
    inputEvents,
    evaluateExpressions,
    clickedLabels,
    cleanup: () => {
      document.body.replaceChildren()
      if (originalElementFromPoint) Object.defineProperty(document, 'elementFromPoint', originalElementFromPoint)
      else Reflect.deleteProperty(document, 'elementFromPoint')
      window.location.hash = originalHash
    },
  }
}

function state(overrides: Partial<WheelState> = {}): WheelState {
  return { scrollTop: 0, scrollHeight: 1000, clientHeight: 100, x: 50, y: 50, ready: true, ...overrides }
}

function validScrollMatrixRows() {
  return runner.ROUND23_SCROLL_MATRIX_PAGES.flatMap(page => runner.ROUND23_SCROLL_MATRIX_VIEWPORTS.map(viewport => ({
    pageId: page.id,
    viewport,
    routeReady: true,
    ownerSelector: page.ownerSelector,
    ownerCount: 1,
    wheelDispatchCount: 1,
    expectedOwnerWheelCount: 1,
    wheelStartTop: 0,
    wheelEndTop: 900,
    wheelReached: true,
    lastItemVisible: true,
    lastItemOperable: true,
    lastItemFullyContained: true,
    lastItemReachable: true,
    lastItemDiagnostics: {
      candidateCount: 1,
      stability: { stable: true },
      selected: { identity: { kind: 'synthetic-content', tagName: 'BUTTON', classTokens: ['synthetic-target'] } },
      targetRect: { valid: true, rect: { left: 20, top: 20, right: 120, bottom: 80, width: 100, height: 60 } },
      ownerRect: { valid: true, rect: { left: 0, top: 0, right: 800, bottom: 100, width: 800, height: 100 } },
      ownerClientHeight: 100,
      pointerTarget: { known: true, ready: true, hitWithinTarget: true },
      fullContainment: { top: true, bottom: true, left: true, right: true },
      failureEdges: [],
      failureReasons: [],
    },
    horizontalOverflow: false,
    horizontalDiagnostics: { known: true, documentScrollWidth: 800, viewportWidth: 800, ownerScrollWidth: 800, ownerClientWidth: 800 },
    ownerScrollHeight: 1000,
    ownerClientHeight: 100,
  })))
}

function makeScrollMatrixConsumerCdp(options: {
  categoryLastItem: 'always' | 'selector-aware'
  simulateCategoryResponsiveOverlay?: boolean
  failLastItemAt?: string
} = { categoryLastItem: 'always' }) {
  let viewport = 1440
  let route = '#/'
  let pageId = 'home'
  let batchOpen = false
  let pendingPhysicalTarget: 'open' | 'close' | null = null
  let responsiveOverlayOpen = false
  let pendingOverlayLayoutSamples = 0
  let scrollTop = 0
  let ownerWheelCount = 0
  const events: string[] = []

  const ownerSelector = () => activePageId() === 'resource-library'
    ? '.resource-content'
    : activePageId() === 'batch-import-entry'
      ? '.batch-import__body'
      : '.adaptive-workspace-shell__main'
  const activePageId = () => batchOpen ? 'batch-import-entry' : pageId
  const isScrollable = () => activePageId() !== 'batch-import-entry'
  const ownerScrollHeight = () => isScrollable() ? 1000 : 449
  const ownerClientHeight = () => isScrollable() ? 100 : 449
  const ownerMaxScrollTop = () => Math.max(0, ownerScrollHeight() - ownerClientHeight())
  const setRoute = (nextRoute: string) => {
    route = nextRoute
    pageId = nextRoute === '#/games'
      ? 'resource-library'
      : nextRoute === '#/category-center'
        ? 'category-center'
        : 'home'
    batchOpen = false
    responsiveOverlayOpen = options.simulateCategoryResponsiveOverlay === true
      && pageId === 'category-center'
      && (viewport === 800 || viewport === 1100)
    pendingOverlayLayoutSamples = 0
    scrollTop = 0
    ownerWheelCount = 0
  }
  const physicalProbe = {
    exists: true,
    ready: true,
    x: 50,
    y: 50,
    w: 44,
    h: 44,
    rect: { left: 28, top: 28, right: 72, bottom: 72 },
  }
  const cdp: CdpClient = {
    async evaluate(expression) {
      if (expression === '({ width: innerWidth, height: innerHeight, deviceScaleFactor: devicePixelRatio })') {
        return { width: viewport, height: 900, deviceScaleFactor: 1 }
      }
      if (expression.startsWith('window.location.hash = ')) {
        setRoute(JSON.parse(expression.slice('window.location.hash = '.length)))
        return undefined
      }
      if (expression.includes('window.innerWidth ===')) {
        const expected = Number(expression.match(/window\.innerWidth === (\d+)/)?.[1])
        return viewport === expected
      }
      if (expression.includes('({ hash: window.location.hash, marker:')) {
        return { hash: route, marker: true }
      }
      if (expression.includes('!!document.querySelector(".batch-import-overlay")')) return batchOpen
      if (expression.includes('!document.querySelector(".batch-import-overlay")')) return !batchOpen
      if (expression.includes('.adaptive-workspace-shell__panel--overlay')) {
        const layoutSettled = !responsiveOverlayOpen && pendingOverlayLayoutSamples === 0
        if (!responsiveOverlayOpen && pendingOverlayLayoutSamples > 0) pendingOverlayLayoutSamples -= 1
        const state = {
          responsivePanelCount: responsiveOverlayOpen ? 1 : 0,
          contextPanelCount: responsiveOverlayOpen ? 1 : 0,
          backdropCount: responsiveOverlayOpen ? 1 : 0,
          higherModal: false,
          layoutSettled,
          closed: !responsiveOverlayOpen && layoutSettled,
        }
        events.push(`overlay-state:${activePageId()}@${viewport}:${state.closed ? 'settled' : responsiveOverlayOpen ? 'open' : 'closing'}`)
        if (expression.includes('.closed === true')) return state.closed
        return state
      }
      if (expression.includes('const descriptor =') && expression.includes('window.__round23ScrollMatrixObserver') && !expression.includes('const observer = window.__round23ScrollMatrixObserver')) {
        const currentPage = activePageId()
        events.push(`owner-probe:${currentPage}@${viewport}`)
        scrollTop = 0
        ownerWheelCount = 0
        return {
          routeReady: true,
          pageCount: 1,
          ownerCount: 1,
          ownerMatches: true,
          ownerScrollTop: scrollTop,
          ownerScrollHeight: ownerScrollHeight(),
          ownerClientHeight: ownerClientHeight(),
          ownerRect: { top: 0, bottom: ownerClientHeight(), left: 0, right: viewport },
          lastItemCount: currentPage === 'category-center'
            ? (options.categoryLastItem === 'always' || expression.includes('.category-system-gallery') ? 1 : 0)
            : 1,
        }
      }
      if (expression.includes('const observer = window.__round23ScrollMatrixObserver')) {
        const shouldFailLastItem = options.failLastItemAt === `${activePageId()}@${viewport}`
        const currentPage = activePageId()
        const page = runner.ROUND23_SCROLL_MATRIX_PAGES.find(candidate => candidate.id === currentPage)!
        const sources = page.lastItemSelectors || [page.lastItemSelector]
        const selectedSource = sources[sources.length - 1]
        const candidateCount = currentPage === 'category-center' && options.categoryLastItem === 'selector-aware'
          ? 1
          : currentPage === 'home' || currentPage === 'category-center' || currentPage === 'batch-import-entry'
            ? 2
            : 1
        const targetRect = shouldFailLastItem
          ? { left: 20, top: 90, right: 220, bottom: 120, width: 200, height: 30 }
          : { left: 20, top: 20, right: 120, bottom: 80, width: 100, height: 60 }
        const ownerRect = { left: 0, top: 0, right: viewport, bottom: ownerClientHeight(), width: viewport, height: ownerClientHeight() }
        const containment = {
          top: targetRect.top >= ownerRect.top - 1,
          bottom: targetRect.bottom <= ownerRect.bottom + 1,
          left: targetRect.left >= ownerRect.left - 1,
          right: targetRect.right <= ownerRect.right + 1,
        }
        const identity = currentPage === 'home'
          ? { kind: 'home-recommendation', tagName: 'DIV', classTokens: ['recommendation-card'], role: null, tabIndex: -1 }
          : currentPage === 'resource-library'
            ? { kind: 'resource', tagName: 'FUN-CARD', classTokens: ['media-card'], role: null, tabIndex: -1 }
            : currentPage === 'category-center'
              ? { kind: options.categoryLastItem === 'selector-aware' ? 'system-category' : 'custom-category', tagName: 'ARTICLE', classTokens: ['category-card', options.categoryLastItem === 'selector-aware' ? 'category-card--system' : 'category-card--custom'], role: 'button', tabIndex: 0 }
              : { kind: 'batch-import-target', tagName: 'DIV', classTokens: ['target-page-item'], role: 'button', tabIndex: 0 }
        const visible = !shouldFailLastItem
        const failureReasons = shouldFailLastItem ? ['target-visible-area-below-min-hit-size'] : []
        return {
          pageId: currentPage,
          viewport,
          routeReady: true,
          ownerCount: 1,
          ownerSelector: ownerSelector(),
          wheelDispatchCount: ownerWheelCount,
          expectedOwnerWheelCount: ownerWheelCount,
          wheelStartTop: 0,
          wheelEndTop: scrollTop,
          wheelReached: true,
          lastItemVisible: visible,
          lastItemOperable: visible,
          lastItemFullyContained: Object.values(containment).every(Boolean),
          lastItemReachable: visible,
          lastItemDiagnostics: {
            candidateCount,
            sourceCounts: [{ selector: selectedSource, candidateCount }],
            selected: { sourceSelector: selectedSource, sourceIndex: (page.lastItemSelectors || [page.lastItemSelector]).length - 1, candidateIndex: candidateCount - 1, identity },
            ownerRect: { valid: true, rect: ownerRect, reason: null },
            targetRect: { valid: true, rect: targetRect, reason: null },
            ownerClientHeight: ownerClientHeight(),
            visibleRegion: shouldFailLastItem ? { left: 20, top: 90, right: 220, bottom: 100, width: 200, height: 10 } : { left: 20, top: 20, right: 120, bottom: 80, width: 100, height: 60 },
            pointerTarget: { known: true, ready: visible, hitWithinTarget: visible, disabled: false, pointerEvents: 'auto', hitPoint: visible ? { x: 70, y: 50 } : null },
            fullContainment: containment,
            containment,
            preScroll: { scrollTop: 0, scrollHeight: ownerScrollHeight() },
            postScroll: { scrollTop, scrollHeight: ownerScrollHeight() },
            failureEdges: Object.entries(containment).filter(([, contained]) => !contained).map(([edge]) => edge),
            failureReasons,
          },
          horizontalOverflow: false,
          horizontalDiagnostics: { known: true, documentScrollWidth: viewport, viewportWidth: viewport, ownerScrollWidth: viewport, ownerClientWidth: viewport },
          ownerScrollHeight: ownerScrollHeight(),
          ownerClientHeight: ownerClientHeight(),
          wheelEvents: Array.from({ length: ownerWheelCount }, () => ({ expectedOwner: true })),
        }
      }
      if (expression.includes('const el = document.querySelector') && expression.includes('getComputedStyle(el)')) {
        events.push(`wheel-probe:${activePageId()}@${viewport}:${responsiveOverlayOpen ? 'occluded' : 'clear'}`)
        return {
          scrollTop,
          scrollHeight: ownerScrollHeight(),
          clientHeight: ownerClientHeight(),
          x: 50,
          y: 50,
          rect: { left: 0, top: 0, right: viewport, bottom: ownerClientHeight() },
          ready: !responsiveOverlayOpen,
        }
      }
      if (expression.includes('document.querySelector(".grm-desktop-home-import-card")')) {
        pendingPhysicalTarget = 'open'
        return physicalProbe
      }
      if (expression.includes('document.querySelector(".batch-import__close-btn")')) {
        pendingPhysicalTarget = 'close'
        return physicalProbe
      }
      if (expression.includes('document.querySelector') && expression.includes('getBoundingClientRect')) return physicalProbe
      if (expression.includes('window.__round23ScrollMatrixObserver')) return true
      throw new Error(`unexpected controlled evaluation: ${expression.slice(0, 160)}`)
    },
    async send(method, params = {}) {
      if (method === 'Emulation.setDeviceMetricsOverride') {
        viewport = Number(params.width)
        return {}
      }
      if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseWheel') {
        if (responsiveOverlayOpen) throw new Error('wheel was dispatched through the category-center responsive overlay')
        events.push(`wheel-input:${activePageId()}@${viewport}`)
        ownerWheelCount += 1
        scrollTop = ownerMaxScrollTop()
        return {}
      }
      if (method === 'Input.dispatchKeyEvent' && params.type === 'keyUp' && params.key === 'Escape') {
        events.push(`escape:${activePageId()}@${viewport}`)
        responsiveOverlayOpen = false
        pendingOverlayLayoutSamples = 1
        return {}
      }
      if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseReleased') {
        if (pendingPhysicalTarget === 'open') batchOpen = true
        if (pendingPhysicalTarget === 'close') batchOpen = false
        pendingPhysicalTarget = null
      }
      return {}
    },
  }
  return { cdp, getOwnerWheelCount: () => ownerWheelCount, getEvents: () => [...events] }
}

type RectValues = { left: number; top: number; right: number; bottom: number; width: number; height: number }

function evaluateScrollMatrixResult(options: {
  pageId?: 'home' | 'resource-library' | 'category-center' | 'batch-import-entry'
  lastRect?: RectValues | null
  ownerRect?: RectValues | null
  missingTarget?: boolean
  replaceTarget?: boolean
  occluded?: boolean
  includeSupplemental?: boolean
}) {
  const page = runner.ROUND23_SCROLL_MATRIX_PAGES.find(candidate => candidate.id === (options.pageId || 'home'))!
  const token = 'controlled-scroll-matrix-diagnostics'
  const expression = runner.round23ScrollMatrixResultExpression?.(page, token)
  expect(expression).toBeTypeOf('string')
  if (!expression) return undefined

  const originalBody = document.body.innerHTML
  const originalHash = window.location.hash
  const originalRootScrollWidth = Object.getOwnPropertyDescriptor(document.documentElement, 'scrollWidth')
  const originalElementFromPoint = Object.getOwnPropertyDescriptor(document, 'elementFromPoint')
  const root = document.createElement('div')
  root.className = page.id === 'home'
    ? 'home-view'
    : page.id === 'resource-library'
      ? 'generic-resource-view'
      : page.id === 'category-center'
        ? 'category-center'
        : 'batch-import-overlay'
  const owner = document.createElement('div')
  owner.className = page.id === 'resource-library'
    ? 'resource-content'
    : page.id === 'batch-import-entry'
      ? 'batch-import__body'
      : 'adaptive-workspace-shell__main'
  if (page.id === 'home') {
    owner.innerHTML = '<div class="home-content"><section class="recommendation-section"><div class="rec-grid"><div class="recommendation-card" style="cursor:pointer"></div><div class="recommendation-card" style="cursor:pointer"></div></div></section></div>'
  } else if (page.id === 'resource-library') {
    owner.innerHTML = '<section class="resource-library-collection"><div class="resource-collection__items" role="list"><div class="resource-collection__item" role="listitem"><fun-card class="media-card" style="cursor:pointer"></fun-card></div></div></section><div class="empty-grid" style="min-height:200px"></div>'
    if (options.includeSupplemental) {
      const supplemental = document.createElement('div')
      supplemental.className = 'resource-collection__item'
      supplemental.setAttribute('role', 'listitem')
      supplemental.innerHTML = '<div class="folder-card folder-card--resource-library" role="button" tabindex="0"></div>'
      owner.querySelector('.resource-collection__items')?.append(supplemental)
    }
  } else if (page.id === 'category-center') {
    owner.innerHTML = '<div class="category-system-gallery"><article class="category-card category-card--system" role="button" tabindex="0"></article></div><div data-testid="category-row-list"><article class="category-card category-card--custom" role="button" tabindex="0"></article></div>'
  } else {
    owner.innerHTML = '<div class="batch-import__step-context"></div><div class="target-page-list"><div class="target-page-item" role="button" tabindex="0"></div><div class="target-page-item" role="button" tabindex="0"></div></div>'
  }
  root.append(owner)
  document.body.replaceChildren(root)
  window.location.hash = page.route

  const homeSection = owner.querySelector('.recommendation-section') as HTMLElement | null
  const emptyGrid = owner.querySelector('.empty-grid') as HTMLElement | null
  const targets = page.id === 'home'
    ? Array.from(owner.querySelectorAll('.recommendation-card')) as HTMLElement[]
    : page.id === 'resource-library'
      ? Array.from(owner.querySelectorAll('.media-card, .folder-card--resource-library, .recommendation-card')) as HTMLElement[]
      : page.id === 'category-center'
        ? Array.from(owner.querySelectorAll('.category-card')) as HTMLElement[]
        : Array.from(owner.querySelectorAll('.target-page-item')) as HTMLElement[]
  if (options.missingTarget) targets.forEach(target => target.remove())
  if (options.replaceTarget) {
    targets.forEach(target => target.remove())
    homeSection?.remove()
    owner.querySelectorAll('.resource-collection__item').forEach(item => item.remove())
    const replacement = document.createElement('div')
    replacement.className = 'selected-last'
    owner.append(replacement)
  }
  const selectors = page.lastItemSelectors || [page.lastItemSelector]
  const selectedNodes = [...selectors].reverse()
    .map(selector => Array.from(document.querySelectorAll(selector)))
    .find(nodes => nodes.length > 0)
  const selected = (selectedNodes?.[selectedNodes.length - 1] as HTMLElement | undefined)
    || owner.querySelector('.selected-last') as HTMLElement | null
  if (options.occluded) {
    const overlay = document.createElement('div')
    overlay.className = 'test-occluding-overlay'
    root.append(overlay)
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => overlay })
  } else {
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => selected })
  }
  const insideRect: RectValues = { left: 20, top: 400, right: 220, bottom: 480, width: 200, height: 80 }
  const ownerRect: RectValues = { left: 0, top: 0, right: 800, bottom: 500, width: 800, height: 500 }
  const lastRect = options.lastRect === undefined
    ? page.id === 'resource-library'
      ? { left: 20, top: 410, right: 260, bottom: 560, width: 240, height: 150 }
      : insideRect
    : options.lastRect
  owner.getBoundingClientRect = vi.fn(() => options.ownerRect === undefined ? ownerRect as DOMRect : options.ownerRect as unknown as DOMRect)
  const tallHomeSectionRect: RectValues = { left: 0, top: -200, right: 800, bottom: 700, width: 800, height: 900 }
  if (homeSection) homeSection.getBoundingClientRect = vi.fn(() => tallHomeSectionRect as DOMRect)
  if (emptyGrid) emptyGrid.getBoundingClientRect = vi.fn(() => ({ left: 0, top: 560, right: 800, bottom: 760, width: 800, height: 200 } as DOMRect))
  for (const target of targets) target.getBoundingClientRect = vi.fn(() => (target === selected ? lastRect : insideRect) as unknown as DOMRect)
  if (selected && !targets.includes(selected)) {
    const selectedRect = selected === homeSection && options.lastRect === undefined ? tallHomeSectionRect : lastRect
    selected.getBoundingClientRect = vi.fn(() => selectedRect as unknown as DOMRect)
  }
  for (const [key, value] of Object.entries({ scrollTop: 500, scrollHeight: 1000, clientHeight: 500, clientTop: 0, clientLeft: 0, scrollWidth: 800, clientWidth: 800 })) {
    Object.defineProperty(owner, key, { configurable: true, value })
  }
  Object.defineProperty(document.documentElement, 'scrollWidth', { configurable: true, value: 800 })
  const fakeWindow: Record<string, unknown> = {
    innerWidth: 800,
    innerHeight: 900,
    __round23ScrollMatrixObserver: {
      token,
      listener: () => undefined,
      wheelEvents: [{ expectedOwner: true }],
      owner,
      startScrollTop: 0,
      startScrollHeight: 1000,
    },
  }

  try {
    const result = new Function('document', 'window', 'location', `return (${expression})`)(document, fakeWindow, window.location) as Record<string, unknown>
    return {
      ...result,
      syntheticFixture: {
        homeSectionRect: homeSection?.getBoundingClientRect() || null,
        emptyGridRect: emptyGrid?.getBoundingClientRect() || null,
      },
    }
  } finally {
    document.body.innerHTML = originalBody
    window.location.hash = originalHash
    if (originalElementFromPoint) Object.defineProperty(document, 'elementFromPoint', originalElementFromPoint)
    else Reflect.deleteProperty(document, 'elementFromPoint')
    if (originalRootScrollWidth) Object.defineProperty(document.documentElement, 'scrollWidth', originalRootScrollWidth)
    else Reflect.deleteProperty(document.documentElement, 'scrollWidth')
  }
}

async function cleanupTimers() {
  try {
    await vi.runOnlyPendingTimersAsync()
  } finally {
    vi.clearAllTimers()
    vi.useRealTimers()
  }
}

describe('Round 23 physical wheel settlement', () => {
  it('uses a physical tree-row right-click and exact menu-item left-click for folder tabs', async () => {
    const fixture = makeFolderTreeContextMenuCdp(['在新标签页打开'])
    try {
      const result = await runner.runRound23FolderTreeContextTabAction(fixture.cdp)
      expect(result).toMatchObject({
        contract: { pass: true, reasons: [] },
        evidence: {
          source: 'resource-library-folder-tree-context-tab',
          path: 'resource-library-folder-tree-context-tab',
          rootRowTargetCount: 1,
          menu: { visible: true, rootCount: 1, text: ['在新标签页打开'], exactTargetCount: 1 },
          invocationCount: 1,
        },
      })
      expect(fixture.clickedLabels).toEqual(['在新标签页打开'])
      expect(fixture.inputEvents.filter(event => event.type === 'mousePressed' || event.type === 'mouseReleased').map(event => [event.type, event.button])).toEqual([
        ['mousePressed', 'right'], ['mouseReleased', 'right'], ['mousePressed', 'left'], ['mouseReleased', 'left'],
      ])
      expect(fixture.evaluateExpressions.some(expression => /\.click\s*\(/.test(expression))).toBe(false)
    } finally {
      fixture.cleanup()
    }
  })

  it('retains observed menu text and refuses ambiguous duplicate new-tab targets', async () => {
    const fixture = makeFolderTreeContextMenuCdp(['在新标签页打开', '在新标签页打开'])
    try {
      const result = await runner.runRound23FolderTreeContextTabAction(fixture.cdp)
      expect(result.contract.pass).toBe(false)
      expect(result.evidence.menu).toMatchObject({
        visible: true,
        rootCount: 1,
        text: ['在新标签页打开', '在新标签页打开'],
        exactTargetCount: 2,
      })
      expect(result.evidence.physicalInput).toHaveLength(1)
      expect(fixture.clickedLabels).toEqual([])
    } finally {
      fixture.cleanup()
    }
  })

  it('requires one passing wheel and last-item observation for every approved page and viewport', () => {
    const result = runner.evaluateRound23ScrollMatrixContract(validScrollMatrixRows())

    expect(runner.ROUND23_SCROLL_MATRIX_PAGES.map(page => page.id)).toEqual(['home', 'resource-library', 'category-center', 'batch-import-entry'])
    expect(runner.ROUND23_SCROLL_MATRIX_VIEWPORTS).toEqual([800, 1100, 1440])
    expect(result).toMatchObject({ pass: true, expectedCount: 12, actualCount: 12, missing: [], duplicates: [], failures: [] })
  })

  it('keeps non-scrollable batch-import cells valid through the real scroll-matrix consumer without fabricating wheel input', async () => {
    const fixture = makeScrollMatrixConsumerCdp({ categoryLastItem: 'always' })
    const result = await runner.runRound23ScrollMatrix(fixture.cdp)
    const batchRows = result.rows.filter(row => row.pageId === 'batch-import-entry')

    expect(batchRows).toHaveLength(3)
    expect(batchRows.every(row => row.ownerScrollHeight === row.ownerClientHeight && row.wheelDispatchCount === 0 && row.wheelReached === true && row.lastItemReachable === true && row.horizontalOverflow === false)).toBe(true)
    expect(result.contract.failures.filter(failure => failure.key.startsWith('batch-import-entry@'))).toEqual([])
    expect(result.contract.pass).toBe(true)
  })

  it('recognizes a valid system-only category page instead of requiring the optional custom row list', async () => {
    const fixture = makeScrollMatrixConsumerCdp({ categoryLastItem: 'selector-aware' })
    const result = await runner.runRound23ScrollMatrix(fixture.cdp)
    const categoryRows = result.rows.filter(row => row.pageId === 'category-center')

    expect(categoryRows).toHaveLength(3)
    expect(categoryRows.every(row => row.wheelDispatchCount > 0 && row.wheelReached === true && row.lastItemReachable === true && row.horizontalOverflow === false)).toBe(true)
    expect(result.contract.failures.filter(failure => failure.key.startsWith('category-center@'))).toEqual([])
  })

  it('closes the category-center responsive overlay before narrow wheel probes and keeps 1440 docked behavior', async () => {
    const fixture = makeScrollMatrixConsumerCdp({ categoryLastItem: 'selector-aware', simulateCategoryResponsiveOverlay: true })
    const result = await runner.runRound23ScrollMatrix(fixture.cdp)
    const categoryRows = result.rows.filter(row => row.pageId === 'category-center')
    const narrowRows = categoryRows.filter(row => row.viewport === 800 || row.viewport === 1100)
    const events = fixture.getEvents()

    expect(narrowRows).toHaveLength(2)
    expect(narrowRows.every(row => row.responsiveOverlayNormalization?.attempted === true && row.responsiveOverlayNormalization.after.closed === true && row.wheelDispatchCount > 0 && row.wheelReached)).toBe(true)
    expect(categoryRows.find(row => row.viewport === 1440)?.responsiveOverlayNormalization).toBeUndefined()
    expect(events).not.toContain('escape:category-center@1440')
    for (const width of [800, 1100]) {
      const settled = events.indexOf(`overlay-state:category-center@${width}:settled`)
      const probe = events.indexOf(`owner-probe:category-center@${width}`)
      const wheel = events.indexOf(`wheel-input:category-center@${width}`)
      expect(settled).toBeGreaterThanOrEqual(0)
      expect(settled).toBeLessThan(probe)
      expect(probe).toBeLessThan(wheel)
    }
    const existingPassingCells = ['home@1440', 'category-center@1440', 'batch-import-entry@800', 'batch-import-entry@1100', 'batch-import-entry@1440']
    expect(result.contract.failures.map(failure => failure.key).filter(key => existingPassingCells.includes(key))).toEqual([])
  })

  it('records bounded Home content candidates and all four full-rectangle containment edges', () => {
    const result = evaluateScrollMatrixResult({
      lastRect: { left: 20, top: 450, right: 220, bottom: 520, width: 200, height: 70 },
    }) as { lastItemVisible?: boolean; lastItemOperable?: boolean; lastItemFullyContained?: boolean; lastItemReachable?: boolean; lastItemDiagnostics?: Record<string, unknown> }
    const page = runner.ROUND23_SCROLL_MATRIX_PAGES.find(candidate => candidate.id === 'home')!

    expect(result.lastItemReachable).toBe(true)
    expect(result.lastItemDiagnostics).toMatchObject({
      candidateCount: 2,
      sourceCounts: [{ selector: page.lastItemSelectors?.[0] || page.lastItemSelector, candidateCount: 2 }],
      selected: { sourceSelector: page.lastItemSelectors?.[0] || page.lastItemSelector, candidateIndex: 1, identity: { kind: 'home-recommendation', classTokens: ['recommendation-card'] } },
      ownerRect: { valid: true, rect: { left: 0, top: 0, right: 800, bottom: 500, width: 800, height: 500 } },
      targetRect: { valid: true, rect: { left: 20, top: 450, right: 220, bottom: 520, width: 200, height: 70 } },
      fullContainment: { top: true, bottom: false, left: true, right: true },
      preScroll: { scrollTop: 0, scrollHeight: 1000 },
      postScroll: { scrollTop: 500, scrollHeight: 1000 },
      failureEdges: ['bottom'],
    })
    expect(result.lastItemVisible).toBe(true)
    expect(result.lastItemOperable).toBe(true)
    expect(result.lastItemFullyContained).toBe(false)
  })

  it('keeps a fully-contained last item reachable with all four edges inside', () => {
    const result = evaluateScrollMatrixResult({ pageId: 'category-center' }) as { lastItemReachable?: boolean; lastItemDiagnostics?: Record<string, unknown> }

    expect(result.lastItemReachable).toBe(true)
    expect(result.lastItemDiagnostics).toMatchObject({
      containment: { top: true, bottom: true, left: true, right: true },
      failureReasons: [],
    })
  })

  it('selects the final actionable recommendation card inside a Home section taller than its scroll owner', () => {
    const result = evaluateScrollMatrixResult({}) as {
      lastItemReachable?: boolean
      lastItemVisible?: boolean
      lastItemOperable?: boolean
      lastItemFullyContained?: boolean
      lastItemDiagnostics?: Record<string, any>
      ownerClientHeight?: number
      syntheticFixture?: { homeSectionRect?: RectValues | null }
    }

    expect(result.syntheticFixture?.homeSectionRect?.height).toBeGreaterThan(500)
    expect(result.ownerClientHeight).toBe(500)
    expect(result.lastItemDiagnostics?.selected?.identity).toMatchObject({ kind: 'home-recommendation', classTokens: ['recommendation-card'] })
    expect(result.lastItemDiagnostics?.targetRect?.rect?.height).toBe(80)
    expect(result.lastItemVisible).toBe(true)
    expect(result.lastItemOperable).toBe(true)
    expect(result.lastItemFullyContained).toBe(true)
    expect(result.lastItemReachable).toBe(true)
  })

  it('keeps the resource card as the content target when a 200px empty-grid spacer follows it', () => {
    const result = evaluateScrollMatrixResult({ pageId: 'resource-library' }) as {
      lastItemReachable?: boolean
      lastItemVisible?: boolean
      lastItemOperable?: boolean
      lastItemFullyContained?: boolean
      lastItemDiagnostics?: Record<string, any>
      ownerClientHeight?: number
      syntheticFixture?: { emptyGridRect?: RectValues | null }
    }

    expect(result.syntheticFixture?.emptyGridRect?.height).toBe(200)
    expect(result.ownerClientHeight).toBe(500)
    expect(result.lastItemDiagnostics?.selected?.identity).toMatchObject({ kind: 'resource', classTokens: ['media-card'] })
    expect(result.lastItemDiagnostics?.targetRect?.rect).toMatchObject({ top: 410, bottom: 560, height: 150 })
    expect(result.lastItemVisible).toBe(true)
    expect(result.lastItemOperable).toBe(true)
    expect(result.lastItemFullyContained).toBe(false)
    expect(result.lastItemReachable).toBe(true)
  })

  it('distinguishes a final supplemental folder target from resource cards', () => {
    const result = evaluateScrollMatrixResult({ pageId: 'resource-library', includeSupplemental: true }) as {
      lastItemReachable?: boolean
      lastItemDiagnostics?: Record<string, any>
    }

    expect(result.lastItemDiagnostics?.selected?.identity).toMatchObject({ kind: 'supplemental-folder', classTokens: ['folder-card', 'folder-card--resource-library'] })
    expect(result.lastItemReachable).toBe(true)
  })

  it.each([
    ['a replaced content target', { replaceTarget: true }, 'last-item-candidate-missing'],
    ['a missing content target', { missingTarget: true }, 'last-item-candidate-missing'],
    ['a fully occluded target', { occluded: true }, 'target-hit-test-blocked'],
  ] as const)('fails closed for %s', (_label, options, reason) => {
    const result = evaluateScrollMatrixResult(options) as { lastItemReachable?: boolean; lastItemDiagnostics?: { failureReasons?: string[] } }

    expect(result.lastItemReachable).toBe(false)
    expect(result.lastItemDiagnostics?.failureReasons).toContain(reason)
  })

  it('keeps wheel, last-item and horizontal verdicts independently attributable', () => {
    const rows = validScrollMatrixRows()
    rows[0].lastItemReachable = false
    rows[0].lastItemVisible = false
    rows[0].lastItemOperable = false
    rows[0].lastItemDiagnostics!.failureReasons = ['target-hit-test-blocked']
    rows[1].wheelReached = false
    rows[2].horizontalOverflow = true

    const result = runner.evaluateRound23ScrollMatrixContract(rows) as Record<string, any>

    expect(result.wheel.pass).toBe(false)
    expect(result.lastItem.pass).toBe(false)
    expect(result.horizontal.pass).toBe(false)
    expect(result.wheel.failures.map((failure: any) => failure.key)).toEqual(['home@1100'])
    expect(result.lastItem.failures.map((failure: any) => failure.key)).toEqual(['home@800', 'home@1100'])
    expect(result.horizontal.failures.map((failure: any) => failure.key)).toEqual(['home@1440'])
  })

  it('does not fail an actionable visible final target solely because its full rectangle crosses an owner edge', () => {
    const rows = validScrollMatrixRows()
    rows[0].lastItemFullyContained = false
    rows[0].lastItemDiagnostics!.fullContainment = { top: false, bottom: true, left: true, right: true }
    rows[0].lastItemDiagnostics!.failureEdges = ['top']
    rows[0].lastItemDiagnostics!.failureReasons = ['last-item-outside-owner:top']

    const result = runner.evaluateRound23ScrollMatrixContract(rows)

    expect(result.lastItem.pass).toBe(true)
    expect(result.wheel.pass).toBe(true)
    expect(result.horizontal.pass).toBe(true)
    expect(result.pass).toBe(true)
  })

  it('reports each configured candidate source and the selected source without DOM text', () => {
    const result = evaluateScrollMatrixResult({ pageId: 'category-center', lastRect: { left: 20, top: 450, right: 220, bottom: 520, width: 200, height: 70 } }) as {
      lastItemDiagnostics?: {
        candidateCount?: number
        sourceCounts?: Array<{ selector: string; candidateCount: number }>
        selected?: { sourceSelector?: string; sourceIndex?: number; candidateIndex?: number; identity?: { classTokens?: string[] } }
      }
    }
    const page = runner.ROUND23_SCROLL_MATRIX_PAGES.find(candidate => candidate.id === 'category-center')!

    expect(result.lastItemDiagnostics).toMatchObject({
      candidateCount: 2,
      sourceCounts: [
        { selector: page.lastItemSelectors?.[0], candidateCount: 1 },
        { selector: page.lastItemSelectors?.[1], candidateCount: 1 },
      ],
      selected: { sourceSelector: page.lastItemSelectors?.[1], sourceIndex: 1, candidateIndex: 0, identity: { classTokens: ['category-card', 'category-card--custom'] } },
    })
    expect(JSON.stringify(result.lastItemDiagnostics)).not.toContain('innerText')
    expect(JSON.stringify(result.lastItemDiagnostics)).not.toContain('textContent')
  })

  it.each([
    ['missing owner rect', { ownerRect: null }, 'owner-rect-missing'],
    ['missing last rect', { lastRect: null }, 'target-rect-missing'],
    ['invalid last rect', { lastRect: { left: 20, top: 450, right: 220, bottom: 520, width: 0, height: 70 } }, 'target-rect-non-positive-size'],
  ] as const)('fails closed and records a reason for a %s', (_label, options, reason) => {
    const result = evaluateScrollMatrixResult(options) as { lastItemReachable?: boolean; lastItemDiagnostics?: { failureReasons?: string[] } }

    expect(result.lastItemReachable).toBe(false)
    expect(result.lastItemDiagnostics?.failureReasons).toContain(reason)
  })

  it('retains bounded before/after and stable geometry samples on the original failed row', async () => {
    const fixture = makeScrollMatrixConsumerCdp({ categoryLastItem: 'selector-aware', failLastItemAt: 'home@800' })
    const result = await runner.runRound23ScrollMatrix(fixture.cdp)
    const failed = result.rows.find(row => row.pageId === 'home' && row.viewport === 800)

    expect(failed?.lastItemReachable).toBe(false)
    expect(failed?.lastItemDiagnostics).toMatchObject({
      preScroll: { scrollTop: 0, scrollHeight: 1000 },
      postScroll: { scrollTop: 900, scrollHeight: 1000 },
      stability: { stable: true, sampleCount: expect.any(Number), samples: expect.any(Array) },
    })
    const stability = failed?.lastItemDiagnostics?.stability as { samples?: unknown[]; sampleCount?: number }
    expect(stability.samples?.length).toBeLessThanOrEqual(5)
    expect(stability.sampleCount).toBe(stability.samples?.length)
  })

  it.each([
    ['null/null geometry', null, null, 0, 0, 0],
    ['undefined geometry', undefined, undefined, 0, 0, 0],
    ['numeric-string geometry', '1000', '100', 1, 0, 900],
    ['NaN geometry', NaN, 100, 1, 0, 900],
    ['infinite geometry', Infinity, 100, 1, 0, 900],
    ['negative scroll height', -1, 449, 0, 0, 0],
    ['zero client height', 449, 0, 1, 0, 1],
    ['negative client height', 449, -1, 1, 0, 1],
    ['scroll height below client height', 100, 200, 0, 0, 0],
  ] as const)('fails closed for %s', (_label, ownerScrollHeight, ownerClientHeight, wheelDispatchCount, wheelStartTop, wheelEndTop) => {
    const rows = validScrollMatrixRows()
    Object.assign(rows[0], { ownerScrollHeight, ownerClientHeight, wheelDispatchCount, wheelStartTop, wheelEndTop })

    const result = runner.evaluateRound23ScrollMatrixContract(rows)
    const failure = result.wheel.failures.find(item => item.key === `${rows[0].pageId}@${rows[0].viewport}`)

    expect(result.pass).toBe(false)
    expect(failure?.reasons).toContain('scroll-owner-geometry-unknown')
  })

  it.each([
    ['a missing page and viewport pair', rows => rows.splice(0, 1)],
    ['a duplicate page and viewport pair', rows => rows.push({ ...rows[0] })],
    ['a route that did not reach ready', rows => { rows[0].routeReady = false }],
    ['multiple scroll owners', rows => { rows[0].ownerCount = 2 }],
    ['a wheel that did not move the owner', rows => { rows[0].wheelEndTop = rows[0].wheelStartTop }],
    ['a wheel that did not reach the end', rows => { rows[0].wheelReached = false }],
    ['an unreachable final item', rows => { rows[0].lastItemReachable = false }],
    ['horizontal overflow', rows => { rows[0].horizontalOverflow = true }],
  ])('fails closed for %s', (_label, mutate) => {
    const rows = validScrollMatrixRows()
    mutate(rows)

    const result = runner.evaluateRound23ScrollMatrixContract(rows)

    expect(result.pass).toBe(false)
    expect(result.failures.length + result.missing.length + result.duplicates.length).toBeGreaterThan(0)
  })

  it('gives each acknowledged input its own bounded no-progress window across a long collection', async () => {
    vi.useFakeTimers()
    try {
      let current = state({ scrollHeight: 3300 })
      let dispatches = 0
      const cdp: CdpClient = {
        async evaluate() { return current },
        async send() {
          dispatches += 1
          setTimeout(() => { current = { ...current, scrollTop: Math.min(3200, current.scrollTop + 800) } }, 300)
          return {}
        },
      }
      const pending = runner.physicalWheelUntilBottom(cdp, '.resource-content')
      await vi.advanceTimersByTimeAsync(2000)
      expect(await pending).toMatchObject({ reached: true })
      expect(dispatches).toBe(4)
    } finally { await cleanupTimers() }
  })

  it('does not send a second wheel during the first wheel ongoing incremental movement', async () => {
    vi.useFakeTimers()
    try {
      let current = state({ scrollHeight: 1700 })
      let moving = false
      let dispatches = 0
      const cdp: CdpClient = {
        async evaluate() { return current },
        async send() {
          if (moving) throw new Error('next wheel sent before previous movement settled')
          moving = true
          dispatches += 1
          const initial = current.scrollTop
          for (const [delay, delta] of [[25, 300], [50, 600], [75, 800]]) {
            setTimeout(() => { current = { ...current, scrollTop: initial + delta }; if (delay === 75) moving = false }, delay)
          }
          return {}
        },
      }
      const pending = runner.physicalWheelUntilBottom(cdp, '.resource-content').then(value => ({ value, error: null }), error => ({ value: null, error }))
      await vi.advanceTimersByTimeAsync(1000)
      const settled = await pending
      expect(settled.error).toBeNull()
      expect(settled.value).toMatchObject({ reached: true })
      expect(dispatches).toBe(2)
    } finally { await cleanupTimers() }
  })

  it('waits for an acknowledged wheel to move the same owner before returning success or sending again', async () => {
    vi.useFakeTimers()
    try {
      let current = state()
      let dispatches = 0
      const cdp: CdpClient = {
        async evaluate() {
          return current
        },
        async send(method) {
          if (method === 'Input.dispatchMouseEvent') {
            dispatches += 1
            setTimeout(() => { current = state({ scrollTop: 900 }) }, 0)
          }
          return {}
        },
      }

      const pending = runner.physicalWheelUntilBottom(cdp, '.resource-content')
      await vi.advanceTimersByTimeAsync(25)
      const result = await pending

      expect(result.reached).toBe(true)
      expect(dispatches).toBe(1)
      expect(result.samples[result.samples.length - 1]?.scrollTop).toBe(900)
    } finally {
      await cleanupTimers()
    }
  })

  it('fails at the bounded settlement budget when wheel input produces no progress', async () => {
    vi.useFakeTimers()
    try {
      let dispatches = 0
      const cdp: CdpClient = {
        async evaluate() {
          return state()
        },
        async send(method) {
          if (method === 'Input.dispatchMouseEvent') dispatches += 1
          return {}
        },
      }

      const pending = runner.physicalWheelUntilBottom(cdp, '.resource-content')
      await vi.advanceTimersByTimeAsync(1000)
      const result = await pending

      expect(result.reached).toBe(false)
      expect(dispatches).toBeGreaterThanOrEqual(1)
      expect(dispatches).toBeLessThanOrEqual(20)
      expect(result.samples[result.samples.length - 1]?.scrollTop).toBe(0)
    } finally {
      await cleanupTimers()
    }
  })

  it.each([
    ['content is not scrollable', state({ scrollHeight: 100, clientHeight: 100 })],
    ['owner is already at the bottom', state({ scrollTop: 900 })],
  ])('%s sends no unnecessary wheel input', async (_caseName, initial) => {
    let dispatches = 0
    const cdp: CdpClient = {
      async evaluate() {
        return initial
      },
      async send() {
        dispatches += 1
        return {}
      },
    }

    const result = await runner.physicalWheelUntilBottom(cdp, '.resource-content')

    expect(result).toMatchObject({ reached: true })
    expect(dispatches).toBe(0)
    expect(result.samples).toHaveLength(1)
  })

  it.each([
    ['missing', null],
    ['unsafe', state({ ready: false })],
  ] as const)('fails closed without sending when the owner becomes %s while settling', async (_caseName, settlingState) => {
    vi.useFakeTimers()
    try {
      let reads = 0
      let dispatches = 0
      const cdp: CdpClient = {
        async evaluate() {
          reads += 1
          if (reads === 1) return state()
          return settlingState
        },
        async send(method) {
          if (method === 'Input.dispatchMouseEvent') dispatches += 1
          return {}
        },
      }

      const pending = runner.physicalWheelUntilBottom(cdp, '.resource-content')
      await vi.advanceTimersByTimeAsync(25)
      const result = await pending

      expect(result.reached).toBe(false)
      expect(dispatches).toBe(1)
      expect(result.samples[result.samples.length - 1]).toEqual(settlingState)
    } finally {
      await cleanupTimers()
    }
  })

  it('rejects an initially unsafe owner without sending input', async () => {
    let dispatches = 0
    const cdp: CdpClient = {
      async evaluate() {
        return state({ ready: false })
      },
      async send() {
        dispatches += 1
        return {}
      },
    }

    await expect(runner.physicalWheelUntilBottom(cdp, '.resource-content')).rejects.toThrow('physical wheel owner is not safely interactable')
    expect(dispatches).toBe(0)
  })

  it.each([
    ['800px', { scrollHeight: 1654, clientHeight: 347, x: 399.0000205, y: 611.666687 }],
    ['1100px', { scrollHeight: 1226, clientHeight: 355, x: 555.875021, y: 607.875 }],
  ])('closes and settles the responsive overlay before wheel input at %s', async (_width, metrics) => {
    let overlayOpen = true
    let pendingLayoutSamples = 0
    let scrollTop = 0
    const events: string[] = []
    const inputEvents: Array<{ method: string; params?: Record<string, unknown> }> = []
    const readOverlayState = () => {
      const layoutSettled = !overlayOpen && pendingLayoutSamples === 0
      if (!overlayOpen && pendingLayoutSamples > 0) pendingLayoutSamples -= 1
      const responsivePanelCount = overlayOpen ? 1 : 0
      const contextPanelCount = overlayOpen ? 1 : 0
      const backdropCount = overlayOpen ? 1 : 0
      return {
        responsivePanelCount,
        contextPanelCount,
        backdropCount,
        higherModal: false,
        layoutSettled,
        closed: responsivePanelCount === 0 && backdropCount === 0 && layoutSettled,
      }
    }
    const cdp: CdpClient = {
      async evaluate(expression) {
        if (expression.includes('.adaptive-workspace-shell__panel--overlay')) {
          const overlay = readOverlayState()
          events.push(overlay.closed ? 'overlay-settled' : overlay.responsivePanelCount > 0 ? 'overlay-open' : 'overlay-closing')
          if (expression.includes('.closed === true')) return overlay.closed
          return overlay
        }
        if (expression.includes('.resource-content')) {
          events.push(`wheel-probe:${overlayOpen ? 'occluded' : 'clear'}`)
          return state({
            scrollTop,
            scrollHeight: metrics.scrollHeight,
            clientHeight: metrics.clientHeight,
            x: metrics.x,
            y: metrics.y,
            ready: !overlayOpen,
          })
        }
        throw new Error(`unexpected controlled evaluation: ${expression}`)
      },
      async send(method, params = {}) {
        inputEvents.push({ method, params })
        if (method === 'Input.dispatchKeyEvent' && params.type === 'keyUp' && params.key === 'Escape') {
          events.push('escape-release')
          overlayOpen = false
          pendingLayoutSamples = 1
        }
        if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseWheel') {
          if (overlayOpen) throw new Error('wheel was dispatched through the responsive overlay')
          events.push('wheel-input')
          scrollTop = Math.min(metrics.scrollHeight - metrics.clientHeight, scrollTop + Number(params.deltaY || 0))
        }
        return {}
      },
    }
    const overlayNormalization = await runner.closeResponsiveResourceOverlaysBeforeWheel(cdp)
    const wheel = await runner.physicalWheelUntilBottom(cdp, '.resource-content')
    const result = { ...wheel, overlayNormalization }

    expect(result).toMatchObject({
      reached: true,
      overlayNormalization: { attempted: true, input: 'Escape', after: { closed: true, layoutSettled: true } },
    })
    expect(inputEvents.filter(event => event.method === 'Input.dispatchKeyEvent').map(event => event.params?.type)).toEqual(['keyDown', 'keyUp'])
    expect(inputEvents.filter(event => event.method === 'Input.dispatchMouseEvent' && event.params?.type === 'mouseWheel').length).toBeGreaterThan(0)
    expect(events.indexOf('overlay-settled')).toBeGreaterThanOrEqual(0)
    expect(events.indexOf('overlay-settled')).toBeLessThan(events.indexOf('wheel-input'))
    expect(events).not.toContain('wheel-probe:occluded')
  })

  it('does not send Escape or wheel input while a higher modal owns the responsive surface', async () => {
    const inputEvents: Array<{ method: string; params?: Record<string, unknown> }> = []
    const cdp: CdpClient = {
      async evaluate() {
        return { responsivePanelCount: 1, contextPanelCount: 0, backdropCount: 1, higherModal: true, layoutSettled: true, closed: false }
      },
      async send(method, params = {}) {
        inputEvents.push({ method, params })
        return {}
      },
    }

    await expect(runner.closeResponsiveResourceOverlaysBeforeWheel(cdp)).rejects.toThrow('blocked by higher modal')
    expect(inputEvents).toEqual([])
  })

  it.each(['send', 'evaluate'] as const)('preserves the original %s error and stops further input', async stage => {
    const originalError = new Error(`controlled ${stage} failure`)
    let reads = 0
    let dispatches = 0
    const cdp: CdpClient = {
      async evaluate() {
        reads += 1
        if (stage === 'evaluate' && reads > 1) throw originalError
        return state()
      },
      async send(method) {
        if (method === 'Input.dispatchMouseEvent') {
          dispatches += 1
          if (stage === 'send') throw originalError
        }
        return {}
      },
    }

    await expect(runner.physicalWheelUntilBottom(cdp, '.resource-content')).rejects.toBe(originalError)
    expect(dispatches).toBe(1)
  })
})
