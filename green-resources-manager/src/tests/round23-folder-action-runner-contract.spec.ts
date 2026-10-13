// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'

type CdpClient = {
  evaluate: (expression: string) => Promise<unknown>
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>
}

const runner = require('../../scripts/round23-resource-accept.cjs') as any

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left + width / 2,
    y: top + height / 2,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    toJSON: () => ({ left, top, right: left + width, bottom: top + height, width, height }),
  } as DOMRect
}

function runInPage(expression: string) {
  const execute = new Function('document', 'window', 'location', 'getComputedStyle', `return (${expression})`)
  return execute(document, window, window.location, window.getComputedStyle.bind(window))
}

function makeFunContextMenuCdp(labels: string[]) {
  const originalBody = document.body.innerHTML
  const originalHash = window.location.hash
  const originalElementFromPoint = Object.getOwnPropertyDescriptor(document, 'elementFromPoint')
  document.body.innerHTML = '<div class="resource-library-folder-tree__row" role="treeitem" aria-level="1"><span class="resource-library-folder-tree__row-name">Round23 根文件夹</span></div>'
  window.location.hash = '#/games'

  const row = document.querySelector('.resource-library-folder-tree__row') as HTMLElement
  const events: Array<{ type: string; button?: string; x?: number; y?: number }> = []
  const clickedLabels: string[] = []
  let menu: HTMLElement | null = null
  const rowRect = rect(20, 40, 240, 32)
  row.getBoundingClientRect = vi.fn(() => rowRect)
  row.scrollIntoView = vi.fn()

  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: (x: number, y: number) => {
      if (menu) {
        for (const item of Array.from(menu.querySelectorAll<HTMLElement>('.fun-context-item'))) {
          const bounds = item.getBoundingClientRect()
          if (x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom) return item
        }
      }
      return x >= rowRect.left && x <= rowRect.right && y >= rowRect.top && y <= rowRect.bottom ? row : null
    },
  })

  row.addEventListener('contextmenu', event => {
    event.preventDefault()
    menu = document.createElement('div')
    menu.className = 'fun-context-menu'
    menu.style.display = 'block'
    menu.style.visibility = 'visible'
    menu.getBoundingClientRect = vi.fn(() => rect(260, 40, 220, Math.max(32, labels.length * 32)))
    labels.forEach((label, index) => {
      const wrapper = document.createElement('div')
      wrapper.className = 'fun-context-item-wrapper'
      const item = document.createElement('div')
      item.className = 'fun-context-item'
      item.getBoundingClientRect = vi.fn(() => rect(270, 44 + index * 32, 200, 28))
      const text = document.createElement('span')
      text.className = 'fun-context-label'
      text.textContent = label
      item.append(text)
      item.addEventListener('click', () => {
        clickedLabels.push(label)
        menu?.remove()
        menu = null
      })
      wrapper.append(item)
      menu!.append(wrapper)
    })
    document.body.append(menu)
  })

  const cdp: CdpClient = {
    evaluate: async expression => runInPage(expression),
    send: async (method, params = {}) => {
      if (method === 'Input.dispatchMouseEvent') {
        events.push({ type: String(params.type), button: typeof params.button === 'string' ? params.button : undefined, x: Number(params.x), y: Number(params.y) })
        if (params.type === 'mouseReleased') {
          const target = document.elementFromPoint(Number(params.x), Number(params.y))
          target?.dispatchEvent(new MouseEvent(params.button === 'right' ? 'contextmenu' : 'click', {
            bubbles: true,
            cancelable: true,
            button: params.button === 'right' ? 2 : 0,
            clientX: Number(params.x),
            clientY: Number(params.y),
          }))
        }
      }
      return {}
    },
  }

  return {
    cdp,
    events,
    clickedLabels,
    cleanup: () => {
      document.body.innerHTML = originalBody
      if (originalElementFromPoint) Object.defineProperty(document, 'elementFromPoint', originalElementFromPoint)
      else Reflect.deleteProperty(document, 'elementFromPoint')
      window.location.hash = originalHash
    },
  }
}

function makeHoveredWindowButtonCdp(blocked = false) {
  const originalBody = document.body.innerHTML
  const originalHash = window.location.hash
  const originalElementFromPoint = Object.getOwnPropertyDescriptor(document, 'elementFromPoint')
  document.body.innerHTML = [
    '<div class="resource-library-folder-tree__row" role="treeitem" aria-level="1">',
    '<span class="resource-library-folder-tree__row-name">Round23 根文件夹</span>',
    '<button class="resource-library-folder-tree__window-btn" aria-label="open folder window"></button>',
    '</div>',
    blocked ? '<div class="test-obstruction"></div>' : '',
  ].join('')
  window.location.hash = '#/games'

  const row = document.querySelector('.resource-library-folder-tree__row') as HTMLElement
  const button = row.querySelector('.resource-library-folder-tree__window-btn') as HTMLElement
  const obstruction = document.querySelector('.test-obstruction') as HTMLElement | null
  const rowRect = rect(20, 80, 280, 32)
  const buttonRect = rect(250, 84, 36, 24)
  const operations: string[] = []
  let hovered = false
  let clickCount = 0
  row.getBoundingClientRect = vi.fn(() => rowRect)
  row.scrollIntoView = vi.fn()
  button.getBoundingClientRect = vi.fn(() => buttonRect)
  button.scrollIntoView = vi.fn()
  button.style.opacity = '0'
  row.addEventListener('mousemove', () => {
    hovered = true
    button.style.opacity = '1'
  })
  button.addEventListener('click', () => { clickCount += 1 })
  if (obstruction) obstruction.getBoundingClientRect = vi.fn(() => buttonRect)

  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: (x: number, y: number) => {
      if (x >= buttonRect.left && x <= buttonRect.right && y >= buttonRect.top && y <= buttonRect.bottom) {
        if (blocked && hovered && obstruction) return obstruction
        return hovered ? button : row
      }
      return x >= rowRect.left && x <= rowRect.right && y >= rowRect.top && y <= rowRect.bottom ? row : null
    },
  })

  const cdp: CdpClient = {
    evaluate: async expression => {
      const probeKind = expression.includes('.resource-library-folder-tree__window-btn') ? 'button' : 'row'
      operations.push(`probe:${probeKind}:${hovered ? 'hovered' : 'cold'}`)
      return runInPage(expression)
    },
    send: async (method, params = {}) => {
      if (method === 'Input.dispatchMouseEvent') {
        const type = String(params.type)
        const x = Number(params.x)
        const y = Number(params.y)
        operations.push(`input:${type}:${x},${y}`)
        if (type === 'mouseMoved') {
          const target = document.elementFromPoint(x, y)
          target?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y }))
        } else if (type === 'mouseReleased') {
          const target = document.elementFromPoint(x, y)
          target?.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }))
        }
      }
      return {}
    },
  }

  return {
    cdp,
    operations,
    get hovered() { return hovered },
    get clickCount() { return clickCount },
    cleanup: () => {
      document.body.innerHTML = originalBody
      if (originalElementFromPoint) Object.defineProperty(document, 'elementFromPoint', originalElementFromPoint)
      else Reflect.deleteProperty(document, 'elementFromPoint')
      window.location.hash = originalHash
    },
  }
}

function makeResourceRouteResetCdp() {
  const originalBody = document.body.innerHTML
  const originalHash = window.location.hash
  document.body.innerHTML = [
    '<div class="generic-resource-view">',
    '<div class="resource-library-folder-tree__row" role="treeitem" aria-level="1">',
    '<span class="resource-library-folder-tree__row-name">Round23 根文件夹</span>',
    '</div>',
    '</div>',
  ].join('')
  window.location.hash = '#/tab/folder/r23root?pageId=games&tabId=folder-tab-1&opId=11&phase=activation'
  const resourceView = document.querySelector('.generic-resource-view') as HTMLElement
  const rootRow = document.querySelector('.resource-library-folder-tree__row') as HTMLElement
  resourceView.getBoundingClientRect = vi.fn(() => rect(0, 0, 720, 480))
  rootRow.getBoundingClientRect = vi.fn(() => rect(12, 24, 220, 30))
  const transitions: string[] = []
  let navigationAllowed = true
  const cdp: CdpClient = {
    evaluate: async expression => {
      if (expression.startsWith('window.location.hash = ')) {
        if (!navigationAllowed) throw new Error('route reset refused')
        const route = JSON.parse(expression.slice('window.location.hash = '.length)) as string
        window.location.hash = route
        transitions.push(route)
        return route
      }
      return runInPage(expression)
    },
    send: async () => ({}),
  }

  return {
    cdp,
    transitions,
    get route() { return window.location.hash },
    setNavigationAllowed(value: boolean) { navigationAllowed = value },
    cleanup: () => {
      document.body.innerHTML = originalBody
      window.location.hash = originalHash
    },
  }
}

type RootTreeMotionScenario = 'cross-evaluation-motion' | 'target-replacement' | 'obstruction' | 'second-motion'

function makeRootTreeMotionCdp(scenario: RootTreeMotionScenario) {
  const originalBody = document.body.innerHTML
  const originalHash = window.location.hash
  const originalElementFromPoint = Object.getOwnPropertyDescriptor(document, 'elementFromPoint')
  const observationKey = '__round23TreeClickObservationV1'
  const originalObservation = Object.getOwnPropertyDescriptor(window, observationKey)
  document.body.innerHTML = [
    '<div class="resource-library-folder-tree">',
    '<div class="resource-library-folder-tree__row" role="treeitem" aria-level="1" aria-expanded="false">',
    '<span class="resource-library-folder-tree__row-name">Round23 根文件夹</span>',
    '<button class="resource-library-folder-tree__chevron"></button>',
    '</div>',
    '</div>',
  ].join('')
  window.location.hash = '#/games'

  const tree = document.querySelector('.resource-library-folder-tree') as HTMLElement
  const row = document.querySelector('.resource-library-folder-tree__row') as HTMLElement
  let button = row.querySelector('.resource-library-folder-tree__chevron') as HTMLElement
  const obstruction = document.createElement('div')
  const initialRect = rect(320, 389.59, 36, 44)
  const shiftedRect = rect(320, 474.93, 36, 44)
  const secondShiftedRect = rect(320, 520.37, 36, 44)
  const rowRect = rect(280, 370, 150, 210)
  let currentRect = initialRect
  let obstructionActive = false
  let currentProbeCount = 0
  let hitCount = 0
  const sent: Array<{ type: string; x: number; y: number }> = []
  const contains = (bounds: DOMRect, x: number, y: number) => x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom
  row.getBoundingClientRect = vi.fn(() => rowRect)
  button.getBoundingClientRect = vi.fn(() => currentRect)
  button.addEventListener('click', () => {
    row.setAttribute('aria-expanded', 'true')
    const child = document.createElement('div')
    child.className = 'resource-library-folder-tree__row'
    child.setAttribute('role', 'treeitem')
    child.setAttribute('aria-level', '2')
    child.innerHTML = '<span class="resource-library-folder-tree__row-name">Round23 子文件夹</span>'
    row.after(child)
  })
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: (x: number, y: number) => {
      if (obstructionActive && contains(currentRect, x, y)) return obstruction
      if (contains(currentRect, x, y)) return button
      return contains(rowRect, x, y) ? row : null
    },
  })

  const cdp: CdpClient = {
    evaluate: async expression => {
      if (expression.includes('ROUND23_TREE_CLICK_CURRENT_PROBE')) {
        const result = runInPage(expression)
        currentProbeCount += 1
        if (currentProbeCount === 1) {
          if (scenario === 'cross-evaluation-motion' || scenario === 'second-motion') currentRect = shiftedRect
          else if (scenario === 'target-replacement') {
            const replacement = button.cloneNode(true) as HTMLElement
            replacement.getBoundingClientRect = vi.fn(() => currentRect)
            button.replaceWith(replacement)
            button = replacement
          } else if (scenario === 'obstruction') obstructionActive = true
        } else if (currentProbeCount === 2 && scenario === 'second-motion') currentRect = secondShiftedRect
        return result
      }
      if (expression.includes('ROUND23_TREE_CLICK_HIT')) {
        hitCount += 1
        return runInPage(expression)
      }
      return runInPage(expression)
    },
    send: async (method, params = {}) => {
      if (method !== 'Input.dispatchMouseEvent') return {}
      const type = String(params.type)
      const x = Number(params.x)
      const y = Number(params.y)
      sent.push({ type, x, y })
      const target = document.elementFromPoint(Math.trunc(x), Math.trunc(y))
      const names: Record<string, string> = { mouseMoved: 'mousemove', mousePressed: 'mousedown', mouseReleased: 'mouseup' }
      const createTrustedEvent = (name: string) => {
        const event = new MouseEvent(name, { bubbles: true, cancelable: true, button: 0, clientX: Math.trunc(x), clientY: Math.trunc(y) })
        Object.defineProperty(event, 'isTrusted', { configurable: true, value: true })
        target?.dispatchEvent(event)
      }
      if (names[type]) createTrustedEvent(names[type])
      if (type === 'mouseReleased') createTrustedEvent('click')
      return {}
    },
  }

  return {
    cdp,
    sent,
    cleanup: () => {
      document.body.innerHTML = originalBody
      if (originalElementFromPoint) Object.defineProperty(document, 'elementFromPoint', originalElementFromPoint)
      else Reflect.deleteProperty(document, 'elementFromPoint')
      if (originalObservation) Object.defineProperty(window, observationKey, originalObservation)
      else Reflect.deleteProperty(window, observationKey)
      window.location.hash = originalHash
    },
  }
}

function createRootTreeExpansionPhase() {
  return { check: vi.fn() }
}

async function runRootTreeExpansionFixture(fixture: ReturnType<typeof makeRootTreeMotionCdp>, phase: ReturnType<typeof createRootTreeExpansionPhase>) {
  return runner.runRound23RootTreeExpansion(fixture.cdp, phase, {
    waitForCondition: async (_label: string, condition: () => Promise<unknown>) => {
      if (!await condition()) throw new Error('synthetic root child did not render')
    },
  })
}

const MAIN_WINDOW_ID = 'main-window-1'
const MAIN_RENDERER_ID = 'main-renderer-1'

function makeFolderTabActionEvidence() {
  const acknowledged = type => ({ type, acknowledged: true })
  return {
    source: 'resource-library-folder-tree-context-tab',
    path: 'resource-library-folder-tree-context-tab',
    routeBefore: '#/games',
    folderId: 'r23root',
    rootRowSelector: '.resource-library-folder-tree__row',
    rootRowTargetCount: 1,
    rootRowName: 'Round23 根文件夹',
    rootRowAriaLevel: '1',
    physicalInput: [
      { target: 'resource-library-folder-tree-row', button: 'right', clickCount: 1, events: [acknowledged('mousePressed'), acknowledged('mouseReleased')] },
      { target: 'folder-tree-context-menu-item', button: 'left', clickCount: 1, events: [acknowledged('mousePressed'), acknowledged('mouseReleased')] },
    ],
    menu: { visible: true, rootCount: 1, text: ['在新标签页打开'], exactTargetCount: 1 },
    menuItemClick: { text: '在新标签页打开', targetCount: 1 },
    invocationCount: 1,
  }
}

function makeFolderTabTarget(tabId: string, opId: number, routeKind: 'outer-tab' | 'legacy-window') {
  const route = routeKind === 'legacy-window'
    ? '#/folder/r23root?pageId=games'
    : `#/tab/folder/r23root?pageId=games&tabId=${tabId}&opId=${opId}&phase=activation`
  return {
    route,
    folderId: 'r23root',
    pageId: 'games',
    tabId,
    opId,
    phase: 'activation',
    projectionOpId: opId,
    activeTabId: tabId,
    activeSurfaceStatus: 'confirmed',
    pageVisible: true,
    preloadAvailable: true,
    loading: false,
    errorVisible: false,
    breadcrumbVisible: true,
    contentReady: true,
    contentName: 'Round23 根文件夹',
    targetId: MAIN_RENDERER_ID,
    windowId: MAIN_WINDOW_ID,
  }
}

function makeFolderTabLifecycleEvidence(options: { routeKind?: 'outer-tab' | 'legacy-window'; secondTabId?: string } = {}) {
  const routeKind = options.routeKind || 'outer-tab'
  const base = [{ id: 'home-tab', kind: 'home', route: null, title: '主页', isHome: true }]
  const first = { id: 'folder-tab-1', kind: 'folder-route', route: { folderId: 'r23root', pageId: 'games' }, title: 'Round23 根文件夹' }
  const second = { ...first, id: options.secondTabId || 'folder-tab-2' }
  const reopened = { ...first, id: 'folder-tab-3' }
  const state = (tabs, activeTabId, target = null) => ({
    tabs,
    activeTabId,
    windowIds: [MAIN_WINDOW_ID],
    activeSurfaceStatus: target?.activeSurfaceStatus || 'confirmed',
    target,
    targetId: MAIN_RENDERER_ID,
    projectionOpId: target?.projectionOpId ?? null,
  })
  const firstTarget = makeFolderTabTarget(first.id, 11, routeKind)
  const secondTarget = makeFolderTabTarget(second.id, 12, routeKind)
  const reopenedTarget = makeFolderTabTarget(reopened.id, 13, routeKind)
  return {
    mainWindowId: MAIN_WINDOW_ID,
    mainTargetId: MAIN_RENDERER_ID,
    before: state(base, 'home-tab'),
    open: { ...state([...base, first], first.id, firstTarget), invocationCount: 1, actionEvidence: makeFolderTabActionEvidence(), target: firstTarget },
    secondOpen: { ...state([...base, first, second], second.id, secondTarget), invocationCount: 1, actionEvidence: makeFolderTabActionEvidence(), target: secondTarget },
    close: {
      ...state(base, 'home-tab'),
      invocationCount: 2,
      closedTabId: first.id,
      closedTabIds: [first.id, second.id],
      afterFirstClose: state([...base, second], second.id, secondTarget),
    },
    reopen: { ...state([...base, reopened], reopened.id, reopenedTarget), invocationCount: 1, actionEvidence: makeFolderTabActionEvidence(), target: reopenedTarget },
  }
}

describe('Round 23 folder-action runner contracts', () => {
  it('uses the production FunContextMenu classes and only clicks the exact new-tab label', async () => {
    const fixture = makeFunContextMenuCdp(['在新标签页打开项目', '在新标签页打开', '在新标签页打开窗口'])
    try {
      const result = await runner.runRound23FolderTreeContextTabAction(fixture.cdp)
      expect(result.evidence.menu).toMatchObject({ visible: true, rootCount: 1, exactTargetCount: 1 })
      expect(result.contract.pass).toBe(true)
      expect(fixture.clickedLabels).toEqual(['在新标签页打开'])
    } finally {
      fixture.cleanup()
    }
  })

  it('refuses duplicate exact new-tab menu targets', async () => {
    const fixture = makeFunContextMenuCdp(['在新标签页打开', '在新标签页打开'])
    try {
      const result = await runner.runRound23FolderTreeContextTabAction(fixture.cdp)
      expect(result.contract.pass).toBe(false)
      expect(result.evidence.menu.exactTargetCount).toBe(2)
      expect(fixture.clickedLabels).toEqual([])
    } finally {
      fixture.cleanup()
    }
  })

  it('physically hovers the safe tree row before probing and clicking its window button', async () => {
    const fixture = makeHoveredWindowButtonCdp()
    try {
      const result = await runner.physicalClickTreeRow(fixture.cdp, 'Round23 根文件夹', '.resource-library-folder-tree__window-btn', 'explicit folder window button')
      const rowProbe = fixture.operations.findIndex(item => item === 'probe:row:cold')
      const rowHover = fixture.operations.findIndex(item => item === 'input:mouseMoved:160,96')
      const buttonProbe = fixture.operations.findIndex(item => item === 'probe:button:hovered')
      expect(rowProbe).toBeGreaterThanOrEqual(0)
      expect(rowHover).toBeGreaterThan(rowProbe)
      expect(buttonProbe).toBeGreaterThan(rowHover)
      expect(result).toMatchObject({ x: 268, y: 96 })
      expect(fixture.clickCount).toBe(1)
    } finally {
      fixture.cleanup()
    }
  })

  it('still rejects a blocked or incorrectly hit window button after row hover', async () => {
    const fixture = makeHoveredWindowButtonCdp(true)
    try {
      await expect(runner.physicalClickTreeRow(fixture.cdp, 'Round23 根文件夹', '.resource-library-folder-tree__window-btn', 'blocked explicit folder window button')).rejects.toThrow(/not safely interactable/)
      expect(fixture.hovered).toBe(true)
      expect(fixture.operations.some(item => item.startsWith('input:mousePressed:'))).toBe(false)
      expect(fixture.clickCount).toBe(0)
    } finally {
      fixture.cleanup()
    }
  })

  it('retargets once when the same root chevron moves between the current probe and hit evaluation', async () => {
    const fixture = makeRootTreeMotionCdp('cross-evaluation-motion')
    const phase = createRootTreeExpansionPhase()
    try {
      const result = await runRootTreeExpansionFixture(fixture, phase)
      const movement = result.click.dispatch.find((item: any) => item.type === 'mouseMoved')
      expect(result.status).toBe('PASS')
      expect(movement).toMatchObject({
        x: 338,
        y: 496.93,
        sent: true,
        preflight: {
          requestedHit: {
            hitCategory: 'other',
            currentTargetIdentity: 'tree-target-1',
            originalTargetIdentity: 'tree-target-1',
            currentTarget: { isConnected: true, rect: { top: 474.93 } },
          },
          retarget: { x: 338, y: 496.93, hit: { hitTarget: true, currentTargetIdentity: 'tree-target-1', originalTargetIdentity: 'tree-target-1' } },
        },
      })
      expect(fixture.sent.map(event => event.type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased'])
      expect(fixture.sent[0]).toEqual({ type: 'mouseMoved', x: 338, y: 496.93 })
      expect(phase.check).not.toHaveBeenCalled()
    } finally {
      fixture.cleanup()
    }
  })

  it('fails closed when the original root chevron is replaced after the preflight probe', async () => {
    const fixture = makeRootTreeMotionCdp('target-replacement')
    const phase = createRootTreeExpansionPhase()
    try {
      const failure = await runRootTreeExpansionFixture(fixture, phase).catch((error: any) => error)
      expect(failure?.treeExpansionDiagnostic?.failureCategory).toBe('target-replaced-before-input')
      expect(fixture.sent).toEqual([])
      expect(phase.check).toHaveBeenCalledWith('tree-root-child-grandchild', expect.any(String), false, expect.objectContaining({ status: 'FAIL' }))
    } finally {
      fixture.cleanup()
    }
  })

  it('keeps an unchanged target with a real obstruction fail-closed without spending the retarget budget', async () => {
    const fixture = makeRootTreeMotionCdp('obstruction')
    const phase = createRootTreeExpansionPhase()
    try {
      const failure = await runRootTreeExpansionFixture(fixture, phase).catch((error: any) => error)
      expect(failure?.treeExpansionDiagnostic?.failureCategory).toBe('obstructed-before-input')
      expect(fixture.sent).toEqual([])
      expect(failure?.treeExpansionDiagnostic?.physicalClick?.dispatch?.[0]?.preflight?.retarget).toBeNull()
    } finally {
      fixture.cleanup()
    }
  })

  it('fails closed when the same root chevron moves again before the one retargeted hit', async () => {
    const fixture = makeRootTreeMotionCdp('second-motion')
    const phase = createRootTreeExpansionPhase()
    try {
      const failure = await runRootTreeExpansionFixture(fixture, phase).catch((error: any) => error)
      expect(failure?.treeExpansionDiagnostic?.failureCategory).toBe('target-layout-unstable-before-input')
      expect(fixture.sent).toEqual([])
    } finally {
      fixture.cleanup()
    }
  })

  it('ignores mutable tab.state while detecting stable id/kind/route identity changes', () => {
    const before = [{ id: 'home-tab', kind: 'home', route: null, state: { expandedFolderIds: [] } }]
    const expanded = [{ id: 'home-tab', kind: 'home', route: null, state: { expandedFolderIds: ['r23child'] } }]
    const search = { id: 'search-tab', kind: 'search', route: '#/search', state: {} }
    const withNewTab = [...expanded, { id: 'folder-1', kind: 'folder-route', route: '#/folder/r23root' }]
    const withChangedRoute = [{ ...expanded[0], route: '#/folder/r23root' }]

    expect(runner.round23InlineTabProjectionDelta(before, expanded)).toBe(0)
    expect(runner.round23InlineTabProjectionDelta(expanded, withNewTab)).toBe(1)
    expect(runner.round23InlineTabProjectionDelta([...expanded, search], [search, ...expanded])).toBe(0)
    expect(runner.round23InlineTabProjectionDelta(expanded, withChangedRoute)).not.toBe(0)
  })

  it('normalizes real folder-route object snapshots and detects folderId or pageId changes', () => {
    const before = [
      { id: 'home-tab', kind: 'home', route: null, state: { expandedFolderIds: [] } },
      { id: 'folder-tab-1', kind: 'folder-route', route: { folderId: 'r23root', pageId: 'games' }, state: { expandedFolderIds: [] } },
    ]
    const after = [
      { id: 'home-tab', kind: 'home', route: null, state: { expandedFolderIds: ['r23child'] } },
      { id: 'folder-tab-1', kind: 'folder-route', route: { pageId: 'games', folderId: 'r23root' }, state: { expandedFolderIds: ['r23child'] } },
    ]
    const changedFolderId = [before[0], { ...before[1], route: { folderId: 'r24root', pageId: 'games' } }]
    const changedPageId = [before[0], { ...before[1], route: { folderId: 'r23root', pageId: 'videos' } }]

    expect(runner.round23InlineTabProjectionDelta(before, after)).toBe(0)
    expect(runner.round23InlineTabProjectionDelta(before, changedFolderId)).not.toBe(0)
    expect(runner.round23InlineTabProjectionDelta(before, changedPageId)).not.toBe(0)
  })

  it('accepts the outer folder-tab route only when route, projection, preload, and content identity are ready', () => {
    const result = runner.evaluateRound23FolderTabRouteLifecycleContract(makeFolderTabLifecycleEvidence())

    expect(result.pass).toBe(true)
  })

  it('parses the exact outer folder-tab route and rejects the standalone window URL', () => {
    const tabTarget = {
      id: MAIN_RENDERER_ID,
      type: 'page',
      url: 'http://127.0.0.1:5173/#/tab/folder/r23root?pageId=games&tabId=folder-tab-1&opId=11&phase=activation',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/main-renderer-1',
    }
    const oldWindowTarget = {
      ...tabTarget,
      url: 'http://127.0.0.1:5173/#/folder/r23root?pageId=games',
    }

    expect(runner.round23FolderTabRouteTarget(tabTarget, 'http://127.0.0.1:5173')).toBe(true)
    expect(runner.round23FolderTabRouteTarget(oldWindowTarget, 'http://127.0.0.1:5173')).toBe(false)
    expect(runner.evaluateRound23FolderPageReadiness({
      route: '#/folder/r23root?pageId=games',
      folderId: 'r23root',
      pageId: 'games',
      pageVisible: true,
      preloadAvailable: true,
      loading: false,
      errorVisible: false,
      contentReady: true,
      contentName: 'Round23 根文件夹',
    }).pass).toBe(true)
  })

  it('fails closed when folder-tab opId, phase, breadcrumb, or content readiness drifts', () => {
    const evidence = makeFolderTabTarget('folder-tab-1', 11, 'outer-tab')
    const expected = {
      folderId: 'r23root',
      pageId: 'games',
      tabId: 'folder-tab-1',
      opId: 11,
      phase: 'activation',
      activeTabId: 'folder-tab-1',
      activeSurfaceStatus: 'confirmed',
      mainTargetId: MAIN_RENDERER_ID,
      targetId: MAIN_RENDERER_ID,
      mainWindowId: MAIN_WINDOW_ID,
      windowId: MAIN_WINDOW_ID,
    }

    expect(runner.evaluateRound23FolderTabPageReadiness(evidence, expected).pass).toBe(true)
    expect(runner.evaluateRound23FolderTabPageReadiness({ ...evidence, route: evidence.route.replace('opId=11', 'opId=10'), opId: 10 }, expected).pass).toBe(false)
    expect(runner.evaluateRound23FolderTabPageReadiness({ ...evidence, route: evidence.route.replace('phase=activation', 'phase=restore'), phase: 'restore' }, expected).pass).toBe(false)
    expect(runner.evaluateRound23FolderTabPageReadiness({ ...evidence, breadcrumbVisible: false }, expected).pass).toBe(false)
    expect(runner.evaluateRound23FolderTabPageReadiness({ ...evidence, contentReady: false }, expected).pass).toBe(false)
  })

  it('rejects duplicate tab IDs even when both lifecycle routes are valid folder tabs', () => {
    const evidence = makeFolderTabLifecycleEvidence({ routeKind: 'outer-tab', secondTabId: 'folder-tab-1' })
    const result = runner.evaluateRound23FolderTabRouteLifecycleContract(evidence)
    const secondRoute = runner.round23FolderTabRouteIdentity(evidence.secondOpen.target.route)

    expect(secondRoute).toMatchObject({ folderId: 'r23root', pageId: 'games', tabId: 'folder-tab-1', opId: 12, phase: 'activation' })
    expect(result.pass).toBe(false)
    expect(result.reasons).toContain('folder-tab-second-open-not-simultaneous-and-distinct')
    expect(result.reasons).not.toContain('folder-tab-open-page-not-ready')
  })

  it('rejects the standalone window route with distinct folder-tab identities', () => {
    const evidence = makeFolderTabLifecycleEvidence({ routeKind: 'legacy-window', secondTabId: 'folder-tab-2' })
    const result = runner.evaluateRound23FolderTabRouteLifecycleContract(evidence)
    const target = evidence.open.target
    const readiness = runner.evaluateRound23FolderTabPageReadiness(target, {
      folderId: 'r23root',
      pageId: 'games',
      tabId: 'folder-tab-1',
      opId: 11,
      phase: 'activation',
      activeTabId: 'folder-tab-1',
      activeSurfaceStatus: 'confirmed',
      mainTargetId: evidence.mainTargetId,
      targetId: target.targetId,
      mainWindowId: evidence.mainWindowId,
      windowId: target.windowId,
    })
    const secondFolderTabIds = evidence.secondOpen.tabs
      .filter(tab => tab.kind === 'folder-route')
      .map(tab => tab.id)

    expect(new Set(secondFolderTabIds).size).toBe(2)
    expect(result.pass).toBe(false)
    expect(result.reasons).toContain('folder-tab-open-page-not-ready')
    expect(result.reasons).not.toContain('folder-tab-second-open-not-simultaneous-and-distinct')
    expect(readiness.pass).toBe(false)
    expect(readiness.reasons).toContain('folder-tab-route-identity-invalid')
  })

  it('fails closed for invalid route shapes and duplicate stable identities', () => {
    const before = [{ id: 'folder-tab-1', kind: 'folder-route', route: { folderId: 'r23root', pageId: 'games' }, state: { expandedFolderIds: [] } }]
    const invalidRoutes = [
      undefined,
      '',
      { folderId: 'r23root' },
      { folderId: '', pageId: 'games' },
      { folderId: 'r23root', pageId: '' },
      { folderId: 'r23root', pageId: 'games', extra: true },
      [],
    ]

    for (const route of invalidRoutes) {
      expect(runner.round23InlineTabProjectionDelta(before, [{ ...before[0], route }])).toBeNull()
    }
    const duplicate = [before[0], { ...before[0], route: { pageId: 'games', folderId: 'r23root' }, state: { expandedFolderIds: ['r23child'] } }]
    expect(runner.round23InlineTabProjectionDelta(duplicate, before)).toBeNull()
  })

  it('keeps primary-action evidence separate from aggregate folder-action failures', () => {
    const result = runner.evaluateRound23ResourceActionIsolationContract({
      primaryAction: {
        source: '.detail-actions button.btn-play',
        resourceId: 'game-r23-01',
        invocationCount: 1,
        completionCount: 1,
        clickCount: 1,
        guardBlocked: true,
        launchSideEffects: 0,
        externalIoCalls: 0,
        duplicateEffects: 0,
      },
      folderTreeContextTab: { source: 'resource-library-folder-tree-context-tab', path: 'resource-library-folder-tree-context-tab', folderId: 'r23root', invocationCount: 0 },
    })

    expect(result.primaryActionPass).toBe(true)
    expect(result.pass).toBe(false)
    expect(result.failures).toContain('folder-tree-context-tab-is-not-exactly-once')
  })

  it('marks inline window-identity evidence NOT VERIFIED when the folder expands but BrowserWindow IDs are unavailable', () => {
    const result = runner.evaluateRound23ResourceActionIsolationContract({
      inlineExpand: {
        source: 'resource-library-folder-card-inline-expand',
        folderId: 'r23child',
        invocationCount: 1,
        targetReady: true,
        routeBefore: '#/games',
        routeAfter: '#/games',
        windowDelta: null,
        tabDelta: 0,
      },
    })

    expect(result.inlineExpandPass).toBe(false)
    expect(result.status).toBe('NOT VERIFIED')
    expect(result.notVerified).toContain('inline-expand-window-evidence-incomplete')
    expect(result.failures).not.toContain('ordinary-folder-card-inline-expand-changed-tab-or-window-state')
  })

  it('reads folder-tab breadcrumb visibility and content from the production FolderBreadcrumb markup', () => {
    const originalBody = document.body.innerHTML
    const originalHash = window.location.hash
    const originalApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
    document.body.innerHTML = [
      '<div class="folder-window-page grm-desktop-folder-window-page">',
      '<nav class="folder-breadcrumb grm-desktop-folder-breadcrumb">',
      '<span class="breadcrumb-current grm-desktop-folder-breadcrumb__current" aria-current="location">Round23 根文件夹</span>',
      '</nav>',
      '<div class="generic-resource-view"><div class="resource-content"></div></div>',
      '</div>',
    ].join('')
    window.location.hash = '#/tab/folder/r23root?pageId=games&tabId=folder-tab-1&opId=11&phase=activation'
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: { folderGet: vi.fn(), folderTreeChildren: vi.fn(), tabGetAll: vi.fn(), tabRouteReady: vi.fn() },
    })
    const page = document.querySelector('.folder-window-page') as HTMLElement
    const breadcrumb = document.querySelector('.breadcrumb-current') as HTMLElement
    page.getBoundingClientRect = vi.fn(() => rect(0, 0, 720, 480))
    breadcrumb.getBoundingClientRect = vi.fn(() => rect(12, 24, 180, 24))

    try {
      const result = runInPage(runner.round23FolderTabPageReadinessExpression()) as Record<string, unknown>
      expect(result).toMatchObject({
        breadcrumbVisible: true,
        contentReady: true,
        contentName: 'Round23 根文件夹',
      })
    } finally {
      document.body.innerHTML = originalBody
      window.location.hash = originalHash
      if (originalApi) Object.defineProperty(window, 'electronAPI', originalApi)
      else Reflect.deleteProperty(window, 'electronAPI')
    }
  })

  it('restores the shared renderer to an interactive games route before running an independent folder segment', async () => {
    const fixture = makeResourceRouteResetCdp()
    let actionRoute: string | null = null
    try {
      const result = await runner.runRound23ResourceRouteSegment(fixture.cdp, 'explicit folder window', async () => {
        actionRoute = fixture.route
        return { opened: true }
      })

      expect(fixture.transitions).toEqual(['#/games'])
      expect(result).toMatchObject({ status: 'EXECUTED', route: { ready: true, route: { route: '#/games', resourceViewVisible: true, rootRowCount: 1, rootRowVisible: true } } })
      expect(actionRoute).toBe('#/games')
    } finally {
      fixture.cleanup()
    }
  })

  it('marks blocked route or window-identity prerequisites NOT VERIFIED without running the folder action', async () => {
    let actionCalls = 0
    const fixture = makeResourceRouteResetCdp()
    try {
      fixture.setNavigationAllowed(false)
      const blockedRoute = await runner.runRound23ResourceRouteSegment(fixture.cdp, 'explicit folder window', async () => {
        actionCalls += 1
        return { opened: true }
      })
      expect(blockedRoute.status).toBe('NOT VERIFIED')
      expect(actionCalls).toBe(0)

      fixture.setNavigationAllowed(true)
      const identityMissing = await runner.runRound23ResourceRouteSegment(fixture.cdp, 'explicit folder window', async () => {
        actionCalls += 1
        return { opened: true }
      }, { allowed: false, blockedReason: 'BrowserWindow identity unavailable' })
      expect(identityMissing).toMatchObject({ status: 'NOT VERIFIED', reason: 'BrowserWindow identity unavailable' })
      expect(actionCalls).toBe(0)
    } finally {
      fixture.cleanup()
    }
  })
})
