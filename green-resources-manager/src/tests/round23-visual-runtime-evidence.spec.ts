import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { Element as HappyElement, Window } from 'happy-dom'

const runner = require('../../../deepseek-tasks/results/23-visual-runtime-evidence.cjs')
const acceptanceRunner = require('../../scripts/round23-resource-accept.cjs')

type CurrentCanonicalRunner = {
  runFormal: (args: { acceptBase: string; keep: false }, injected: Record<string, unknown>) => Promise<unknown>
  resourceLibraryEntryExpression: (mode?: string) => string
}

type CurrentControlledLoader = {
  loadCurrentCanonicalRunner: () => CurrentCanonicalRunner
  runCompileOnly: () => { compile: string; visualCheckIds: number }
}

const currentControlledLoader = require('./helpers/round23-visual-current-controlled-loader.cjs') as CurrentControlledLoader

type TestRect = { x: number; y: number; left: number; top: number; right: number; bottom: number; width: number; height: number }

type GeneratedHomeState = {
  ready: boolean
  heading: { visibilityProof: { clipped: boolean; edgeHitWithin: boolean } }
  homeSearch: { visibilityProof: { clipped: boolean; edgeHitWithin: boolean } }
}

type GeneratedControlSnapshot = { visibilityProof: { clipped: boolean; hitWithin: boolean; edgeHitWithin: boolean } }

type GeneratedControlState = {
  leftOpen: boolean
  rightOpen: boolean
  detailVisible: boolean
  leftPanel: unknown
  backdrop: unknown
  title: GeneratedControlSnapshot
  leftToggle: GeneratedControlSnapshot
  rightToggle: GeneratedControlSnapshot
  card: GeneratedControlSnapshot
  hits: { leftToggle: { within: boolean } | null }
}

type SyntheticManifest = {
  summary: { finalizeCalls: number; unknownPhases: string[]; missingPhases: string[]; zeroCheckPhases: string[]; fatalError: string }
  phases: Array<{ name: string }>
  info: { cleanup: { ok: boolean } }
}

type ControlStateDiagnostic = {
  stage?: string
  status?: string
  label?: string | null
  side?: string | null
  transition?: string | null
  originalExpression?: string
  originalError?: string
  error?: string
  ownerAbort?: boolean
  closeControlReady?: boolean | null
  closeControlReadyStatus?: string
  closeControlSource?: string
  closeControlPresent?: boolean
  panelVisible?: boolean | null
  panelVisibleStatus?: string
  panelSource?: string
  backdropReady?: boolean | null
  backdropReadyStatus?: string
  backdropSource?: string
  primaryConditionHolds?: boolean | null
  primaryConditionStatus?: string
  readyOverall?: boolean | null
  controlState?: { leftOpen?: boolean; leftPanel?: { opacity?: number } | null }
  conditionRules?: Record<string, string>
  ready?: boolean
  conditions?: Array<{ key: string; status: string; value: boolean | null }>
}

type RuntimeError = Error & { controlStateDiagnostic?: ControlStateDiagnostic }

function snapshot(overrides: Record<string, unknown> = {}) {
  return {
    rect: { x: 0, y: 0, width: 800, height: 900, right: 800, bottom: 900 },
    display: 'block',
    visibility: 'visible',
    contentVisibility: 'visible',
    opacity: 1,
    clientRects: 1,
    visibilityProof: {
      visibleRect: { x: 0, y: 0, width: 800, height: 900, left: 0, top: 0, right: 800, bottom: 900 },
      clipped: false,
      hitWithin: true,
      edgeHitWithin: true,
    },
    ...overrides,
  }
}

function validPageState(overrides: Record<string, unknown> = {}) {
  return {
    route: '#/',
    viewport: { width: 800, height: 900 },
    themeId: 'd',
    themePack: 'd',
    motionPreference: 'no-preference',
    app: snapshot(),
    main: snapshot(),
    pageContent: snapshot(),
    root: snapshot({ text: 'Home' }),
    business: snapshot({ text: 'Round23 home content' }),
    heading: snapshot({ text: '主页' }),
    homeSearch: snapshot({ text: '搜索' }),
    sidebarObstructsKeyContent: false,
    contentState: { kind: 'empty', loading: false, loaded: false, empty: true, error: false },
    homeContentState: { kind: 'empty', loading: false, loaded: false, empty: true, error: false },
    startupOverlayVisible: false,
    businessOverlayVisible: false,
    readability: { bodyColor: 'rgb(20, 40, 80)', bodyBackground: 'rgb(240, 248, 255)', bodyFontSize: '16px' },
    ...overrides,
  }
}

function validControlState(overrides: Record<string, unknown> = {}) {
  return {
    viewport: { width: 800, height: 900 },
    leftOpen: true,
    rightOpen: false,
    title: snapshot({ text: '资源库' }),
    leftToggle: snapshot({ text: 'left' }),
    rightToggle: snapshot({ text: 'right' }),
    card: snapshot({ text: 'resource' }),
    leftPanel: snapshot(),
    rightPanel: null,
    backdrop: null,
    detailVisible: false,
    ...overrides,
  }
}

function rect(left: number, top: number, width: number, height: number): TestRect {
  return { x: left, y: top, left, top, right: left + width, bottom: top + height, width, height }
}

/** 证明“没有写过该字段”：own property 不存在，而不是值恰好为 undefined。 */
function hasOwn(target: object, key: PropertyKey) {
  return Object.prototype.hasOwnProperty.call(target, key)
}

function createNavigationDom(options: { duplicateCandidates?: boolean; missingCandidate?: boolean; initiallyVisible?: boolean; initiallyHit?: boolean; initiallyOutOfViewport?: boolean; persistObstruction?: boolean; obstructToggle?: boolean; navigationMode?: 'docked' | 'overlay'; higherModal?: boolean } = {}) {
  const dom = new Window({ url: 'http://localhost/#/' })
  const { document } = dom
  const frame = document.createElement('div')
  frame.className = 'grm-desktop-frame'
  const header = document.createElement('div')
  header.className = 'grm-desktop-frame__header'
  const headerContent = document.createElement('div')
  headerContent.className = 'grm-desktop-frame__header-content'
  const workspace = document.createElement('div')
  workspace.className = 'grm-desktop-frame__workspace'
  const frameBackdrop = document.createElement('div')
  frameBackdrop.className = 'grm-desktop-frame__backdrop'
  const main = document.createElement('main')
  main.className = 'grm-desktop-frame__main'
  const sidebar = document.createElement('nav')
  sidebar.id = 'app-primary-navigation'
  sidebar.className = 'grm-desktop-navigation grm-desktop-navigation--categories-collapsed'
  sidebar.setAttribute('tabindex', '-1')
  sidebar.setAttribute('aria-label', '主导航')
  const menu = document.createElement('div')
  menu.className = 'grm-desktop-navigation__menu'
  const navigationContent = document.createElement('div')
  navigationContent.className = 'grm-desktop-navigation__content grm-desktop-navigation__content--categories-collapsed'
  navigationContent.dataset.theme = 'd'
  const primaryRail = document.createElement('nav')
  primaryRail.className = 'grm-desktop-navigation__primary-rail'
  primaryRail.setAttribute('aria-label', '全局导航')
  const primaryFixed = document.createElement('ul')
  primaryFixed.className = 'grm-desktop-navigation__primary-fixed'
  const primaryScroll = document.createElement('div')
  primaryScroll.className = 'grm-desktop-navigation__primary-scroll'
  primaryScroll.setAttribute('role', 'group')
  primaryScroll.setAttribute('aria-label', '管理与扩展入口')
  const globalGroup = document.createElement('div')
  globalGroup.className = 'grm-desktop-navigation__global-group'
  globalGroup.setAttribute('role', 'group')
  globalGroup.setAttribute('aria-label', 'resources')
  globalGroup.dataset.navGroup = 'resources'
  const globalItems = document.createElement('ul')
  globalItems.className = 'grm-desktop-navigation__global-items'
  const navigationHost = document.createElement('aside')
  navigationHost.className = 'grm-desktop-frame__navigation'
  navigationHost.dataset.displayMode = options.navigationMode || 'docked'
  const backdrop = document.createElement('div')
  backdrop.className = 'grm-desktop-navigation-backdrop'
  backdrop.setAttribute('aria-hidden', 'true')
  const toggle = document.createElement('button')
  toggle.className = 'grm-desktop-navigation-toggle'
  const blocker = document.createElement('div')
  blocker.className = 'home-content'
  const higherModal = document.createElement('div')
  higherModal.className = 'fixture-higher-modal'
  higherModal.setAttribute('role', 'dialog')
  higherModal.setAttribute('aria-modal', 'true')
  document.body.append(frame)
  frame.append(header, workspace)
  header.append(headerContent)
  headerContent.append(toggle)
  workspace.append(frameBackdrop, navigationHost, main)
  main.append(blocker)
  if (options.higherModal) document.body.append(higherModal)
  navigationHost.append(sidebar)
  sidebar.append(menu)
  menu.append(navigationContent)
  navigationContent.append(primaryRail)
  primaryRail.append(primaryFixed, primaryScroll)
  primaryScroll.append(globalGroup)
  globalGroup.append(globalItems)

  const rectangles = new Map<HappyElement, TestRect>([
    [frame, rect(0, 0, 800, 900)],
    [header, rect(0, 0, 800, 60)],
    [headerContent, rect(0, 0, 800, 60)],
    [workspace, rect(0, 0, 800, 900)],
    [frameBackdrop, rect(0, 0, 800, 900)],
    [navigationHost, rect(0, 0, 351, 900)],
    [sidebar, rect(0, 0, 351, 900)],
    [navigationContent, rect(0, 0, 351, 900)],
    [primaryRail, rect(0, 0, 351, 900)],
    [primaryFixed, rect(0, 0, 351, 60)],
    [primaryScroll, rect(0, 60, 351, 840)],
    [globalGroup, rect(0, 60, 351, 840)],
    [globalItems, rect(0, 60, 351, 840)],
    [backdrop, rect(0, 0, 800, 900)],
    [main, rect(0, 0, 800, 900)],
    [toggle, rect(326, 70, 24, 24)],
    [menu, rect(0, 0, 351, 900)],
    [blocker, rect(351, 60, 449, 840)],
    [higherModal, rect(250, 200, 300, 300)],
  ])
  const addCandidate = () => {
    const wrapper = document.createElement('li')
    wrapper.className = 'grm-desktop-navigation__item-wrapper'
    const item = document.createElement('button')
    item.className = 'grm-desktop-navigation__rail-item'
    item.setAttribute('type', 'button')
    item.dataset.viewId = 'resource-library'
    item.setAttribute('aria-label', '资源库')
    item.setAttribute('title', '资源库')
    const icon = document.createElement('span')
    icon.className = 'grm-desktop-navigation__icon'
    wrapper.append(item)
    item.append(icon)
    globalItems.append(wrapper)
    rectangles.set(wrapper, rect(10, 90, 240, 60))
    rectangles.set(item, rect(20, 100, 180, 40))
    rectangles.set(icon, rect(30, 110, 80, 20))
    return item
  }
  const target = options.missingCandidate ? null : addCandidate()
  if (options.duplicateCandidates) addCandidate()
  const mountNavigation = () => {
    if (!navigationHost.isConnected) workspace.insertBefore(navigationHost, main)
    if (navigationHost.dataset.displayMode === 'overlay') {
      if (!backdrop.isConnected) frameBackdrop.append(backdrop)
    } else {
      backdrop.remove()
    }
    sidebar.dataset.visible = 'true'
    if (navigationHost.dataset.displayMode === 'overlay') (target || navigationHost).focus()
  }
  const unmountNavigation = () => {
    navigationHost.remove()
    backdrop.remove()
    sidebar.dataset.visible = 'false'
    toggle.focus()
  }
  const styleOf = (element: HappyElement) => {
    const connected = element.isConnected
    const overlayToggle = element === toggle && navigationHost.isConnected && navigationHost.dataset.displayMode === 'overlay'
    return {
      display: connected ? 'block' : 'none',
      visibility: connected ? 'visible' : 'hidden',
      pointerEvents: overlayToggle ? 'none' : connected ? 'auto' : 'none',
      overflow: 'visible',
      overflowX: 'visible',
      overflowY: 'visible',
    }
  }
  if (options.initiallyOutOfViewport && target) {
    const targetWrapper = target.parentElement as HappyElement
    const targetIcon = target.querySelector('.grm-desktop-navigation__icon') as HappyElement
    rectangles.set(targetWrapper, rect(10, 830, 240, 60))
    rectangles.set(target, rect(20, 840, 180, 40))
    rectangles.set(targetIcon, rect(30, 850, 80, 20))
    let scrollCalls = 0
    Object.defineProperty(target, 'scrollIntoView', { configurable: true, value: () => {
      scrollCalls += 1
      rectangles.set(targetWrapper, rect(10, 390, 240, 60))
      rectangles.set(target, rect(20, 400, 180, 40))
      rectangles.set(targetIcon, rect(30, 410, 80, 20))
    } })
    ;(dom.window as Window & { targetScrollCalls?: () => number }).targetScrollCalls = () => scrollCalls
  }
  for (const [element, elementRect] of rectangles) {
    Object.defineProperty(element, 'getBoundingClientRect', { configurable: true, value: () => rectangles.get(element) || elementRect })
    Object.defineProperty(element, 'getClientRects', { configurable: true, value: () => [elementRect] })
  }
  if (options.initiallyVisible === false) unmountNavigation()
  else mountNavigation()
  let hitTarget = options.initiallyHit ?? !options.persistObstruction
  Object.defineProperty(dom.window, 'innerWidth', { configurable: true, value: 800 })
  Object.defineProperty(dom.window, 'innerHeight', { configurable: true, value: 900 })
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: (x: number, y: number) => {
      const within = (element: HappyElement) => {
        const r = rectangles.get(element)
        return !!r && element.isConnected && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
      }
      if (within(target)) return hitTarget ? target : blocker
      if (within(toggle)) {
        if (navigationHost.isConnected && navigationHost.dataset.displayMode === 'overlay') return blocker
        return options.obstructToggle ? blocker : toggle
      }
      if (within(backdrop)) return backdrop
      return null
    },
  })
  Object.defineProperty(document, 'elementsFromPoint', {
    configurable: true,
    value: (x: number, y: number) => {
      const hit = document.elementFromPoint(x, y)
      return hit ? [hit] : []
    },
  })
  const evaluate = (expression: string) => new Function(
    'document', 'window', 'getComputedStyle', 'innerWidth', 'innerHeight',
    'devicePixelRatio', 'visualViewport', 'matchMedia', 'location',
    `return (${expression})`,
  )(
    document,
    dom.window,
    styleOf,
    800,
    900,
    1,
    { width: 800, height: 900, offsetLeft: 0, offsetTop: 0, scale: 1 },
    () => ({ matches: false }),
    { hash: '#/' },
  )
  return {
    dom,
    target,
    targetScrollCalls: () => (dom.window as Window & { targetScrollCalls?: () => number }).targetScrollCalls?.() || 0,
    setVisible: (visible: boolean) => { if (visible) mountNavigation(); else unmountNavigation() },
    isOverlayBackdropPoint: (x: number, y: number) => navigationHost.isConnected && navigationHost.dataset.displayMode === 'overlay' && withinRect(rectangles.get(backdrop), x, y),
    setHitTarget: (value: boolean) => { hitTarget = value },
    targetHitClassName: () => String(document.elementFromPoint(110, 120)?.className || ''),
    evaluate,
  }
}

/**
 * 有界受控 fixture：只复现本次接缝需要的固定定位可见性输入，
 * 用真实生成的 CONTROL_STATE_EXPRESSION 执行，不新增通用浏览器替身。
 * innerClip 复现生产模板里面板内的普通容器（关闭行 static 子元素）：它是真实的
 * overflow:hidden 内部裁切区，按钮被滚出其可见带时可见矩形必须为 0；
 * panelClipOpen=false 复现生产里真实存在的另一种内部裁切：面板自身就是
 * viewport-fixed + overflow:hidden 的容器，static 关闭按钮被它自己的可见带裁掉；
 * outerClip 只让面板上方的普通内容祖先 overflow:hidden，二者必须区分对待。
 */
function createFixedOverlayVisibilityDom(options: { fixedPanel?: boolean; outerClip?: boolean; containingBlock?: boolean; containValue?: string; containerTypeValue?: string; panelFits?: boolean; panelHidden?: boolean; occluded?: boolean; zeroRail?: boolean; panelOpacity?: number; cardOverflow?: boolean; cardFits?: boolean; hostOffset?: boolean; innerClip?: boolean; innerClipOpen?: boolean; panelClipOpen?: boolean; overlayClosePosition?: 'static' | 'absolute'; overlayCloseRowPosition?: 'static' | 'relative'; panelBackdropFilter?: boolean } = {}) {
  const fixedPanel = options.fixedPanel !== false
  const dom = new Window({ url: 'http://localhost/#/games' })
  const { document } = dom
  const page = document.createElement('div')
  page.className = 'grm-desktop-frame__page-content'
  const workspace = document.createElement('div')
  workspace.className = 'adaptive-workspace-shell adaptive-workspace-shell--compact adaptive-workspace-shell--overlay-close-rail generic-resource-workspace'
  const title = document.createElement('h1')
  title.className = 'app-page-header__title'
  title.textContent = '游戏'
  const leftToggle = document.createElement('button')
  leftToggle.className = 'adaptive-workspace-shell__toggle adaptive-workspace-shell__toggle--left'
  leftToggle.setAttribute('aria-expanded', 'true')
  const rightToggle = document.createElement('button')
  rightToggle.className = 'adaptive-workspace-shell__toggle adaptive-workspace-shell__toggle--right'
  rightToggle.setAttribute('aria-expanded', 'false')
  const card = document.createElement('div')
  card.className = 'media-card--resource-library'
  const owner = document.createElement('div')
  owner.className = 'resource-content'
  const item = document.createElement('div')
  item.className = 'resource-collection__item'
  const label = document.createElement('span')
  label.className = 'media-title'
  label.textContent = '资源'
  const blocker = document.createElement('div')
  blocker.className = 'center-blocker'
  const panel = document.createElement('aside')
  panel.className = 'adaptive-workspace-shell__panel adaptive-workspace-shell__panel--left adaptive-workspace-shell__panel--overlay'
  // 与生产模板一致：关闭按钮在面板内的普通关闭行（static）里，关闭行本身不建立 fixed 包含块。
  const overlayCloseRow = document.createElement('div')
  overlayCloseRow.className = 'adaptive-workspace-shell__overlay-close-row'
  const overlayClose = document.createElement('button')
  overlayClose.className = 'adaptive-workspace-shell__overlay-close'
  overlayClose.setAttribute('aria-label', 'Close 筛选')
  if (options.innerClip === true) {
    overlayCloseRow.append(overlayClose)
    panel.append(overlayCloseRow)
  } else {
    panel.append(overlayClose)
  }
  document.body.append(page)
  page.append(workspace)
  workspace.append(title, leftToggle, rightToggle, owner, panel)
  owner.append(card, item)
  item.append(label)
  document.body.append(blocker)

  const panelRect = options.panelFits === true ? rect(16, 200, 352, 300) : fixedPanel ? rect(16, 16, 352, 868) : rect(16, 110, 352, 760)
  // 与生产一致：关闭按钮必须落在面板内部（测量误差会导致它看似溢出面板而被面板自身裁切）。
  const buttonRect = rect(panelRect.right - 56, panelRect.top + 12, 44, 44)
  const overlayCloseRect = options.zeroRail === true ? rect(buttonRect.x, buttonRect.y, 0, 0) : buttonRect
  // panelClipOpen=false：面板自身的可见带（= 它自己的矩形，生产样式 overflow:hidden）
  // 只到关闭按钮的上沿，按钮布局矩形不变，仍然完整存在但整块落在可见带之外。
  let panelClipOpen = options.panelClipOpen !== false
  const panelVisibleRect = () => panelClipOpen ? panelRect : rect(panelRect.left, panelRect.top, panelRect.width, buttonRect.top - panelRect.top)
  // innerClip：面板内关闭行是真实的 overflow:hidden 内部裁切区。innerClipOpen=false 表示
  // 关闭按钮已被滚出该行的可见带（按钮自身布局矩形不变，只有可见带把它裁掉）。
  let innerClipOpen = options.innerClipOpen !== false
  // 关闭行的可见带底边可被单独压到按钮中段：用于证明裁切祖先确实按包含块关系生效，
  // 同时按钮仍有可见高度、仍可命中，不会退化成整块裁掉。
  let rowBandBottom: number | null = null
  const innerClipRowRect = () => rowBandBottom !== null
    ? rect(panelRect.left, panelRect.top, panelRect.width, rowBandBottom - panelRect.top)
    : innerClipOpen
      ? rect(panelRect.left, panelRect.top, panelRect.width, 60)
      : rect(panelRect.left, panelRect.top, panelRect.width, buttonRect.top - panelRect.top)
  // hostOffset 复现真实 run 的宿主坐标：普通内容祖先位于内容区（顶部 178），fixed 面板仍在 viewport 顶部 16。
  const workspaceRect = options.hostOffset === true || options.containingBlock === true ? rect(0, 178, 800, 722) : rect(0, 0, 800, 900)
  const pageRect = workspaceRect
  const workspaceContain = options.containingBlock === true ? options.containValue ?? 'paint' : 'none'
  const cardRect = options.cardOverflow === true ? rect(700, 360, 280, 180) : options.cardFits === true ? rect(400, 400, 200, 100) : rect(200, 200, 280, 180)
  const ownerRect = rect(340, 340, 420, 500)
  const rectangles = new Map<HappyElement, TestRect>([
    [page, pageRect],
    [workspace, workspaceRect],
    [title, rect(160, 24, 480, 40)],
    [leftToggle, rect(20, 50, 44, 44)],
    [rightToggle, rect(736, 50, 44, 44)],
    [card, cardRect],
    [owner, ownerRect],
    [item, rect(350, 400, 280, 120)],
    [label, rect(370, 430, 100, 24)],
    [blocker, rect(280, 30, 120, 120)],
    [panel, panelRect],
    [overlayCloseRow, innerClipRowRect()],
    [overlayClose, overlayCloseRect],
  ])
  for (const [element] of rectangles) {
    Object.defineProperty(element, 'getBoundingClientRect', { configurable: true, value: () => rectangles.get(element) ?? rect(0, 0, 0, 0) })
    Object.defineProperty(element, 'getClientRects', { configurable: true, value: () => { const value = rectangles.get(element) ?? rect(0, 0, 0, 0); return value.width > 0 && value.height > 0 ? [value] : [] } })
  }
  if (options.innerClip === true) {
    // 关闭行的可见带可在同一个 DOM 上变化（按钮移回可见区域），因此每次真实测量。
    Object.defineProperty(overlayCloseRow, 'getBoundingClientRect', { configurable: true, value: () => innerClipRowRect() })
    Object.defineProperty(overlayCloseRow, 'getClientRects', { configurable: true, value: () => { const value = innerClipRowRect(); return value.width > 0 && value.height > 0 ? [value] : [] } })
  }
  // 面板自身的可见带同样可在同一个 DOM 上变化（panelClipOpen 切换），因此每次真实测量。
  Object.defineProperty(panel, 'getBoundingClientRect', { configurable: true, value: () => panelVisibleRect() })
  Object.defineProperty(panel, 'getClientRects', { configurable: true, value: () => { const value = panelVisibleRect(); return value.width > 0 && value.height > 0 ? [value] : [] } })
  const styleOf = (element: HappyElement) => ({
    display: 'block',
    visibility: options.panelHidden === true && element === panel ? 'hidden' : 'visible',
    contentVisibility: 'visible',
    opacity: element === panel ? String(options.panelOpacity ?? 1) : '1',
    // 关闭行默认是普通 static 行，不建立包含块；overlayCloseRowPosition='relative' 复现它自己建立
    // absolute 包含块的情形，用于反例 4。
    position: element === panel && fixedPanel ? 'fixed' : element === page || element === workspace ? 'relative' : element === overlayCloseRow && options.overlayCloseRowPosition === 'relative' ? 'relative' : element === overlayClose && options.overlayClosePosition === 'absolute' ? 'absolute' : 'static',
    overflowX: element === panel || (options.innerClip === true && element === overlayCloseRow) ? 'hidden' : options.outerClip === true && (element === page || element === workspace) ? 'hidden' : options.cardOverflow === true && element === owner ? 'hidden' : 'visible',
    overflowY: element === panel || (options.innerClip === true && element === overlayCloseRow) ? 'hidden' : options.outerClip === true && (element === page || element === workspace) ? 'hidden' : options.cardOverflow === true && element === owner ? 'hidden' : 'visible',
    clipPath: 'none',
    transform: 'none',
    filter: 'none',
    // panelBackdropFilter 复现生产 `.adaptive-workspace-shell__panel--overlay` 的
    // backdrop-filter: blur(16px) saturate(1.12)：浮层面板因此成为其 fixed 后代的包含块。
    backdropFilter: element === panel && options.panelBackdropFilter === true ? 'blur(16px) saturate(1.12)' : 'none',
    willChange: 'auto',
    contain: element === workspace ? workspaceContain : 'none',
    containerType: element === workspace ? options.containerTypeValue ?? 'normal' : 'normal',
    color: 'rgb(20, 40, 80)',
    backgroundColor: 'rgb(240, 248, 255)',
    fontSize: '16px',
    pointerEvents: 'auto',
    boxShadow: 'none',
    zIndex: '0',
  })
  const rectOfElement = (element: HappyElement) => element === panel ? panelVisibleRect() : rectangles.get(element) ?? rect(0, 0, 0, 0)
  const inside = (element: HappyElement, x: number, y: number) => {
    const value = rectOfElement(element)
    return !!value && x >= value.left && x <= value.right && y >= value.top && y <= value.bottom
  }
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: (x: number, y: number) => {
      if (options.occluded === true && inside(blocker, x, y)) return blocker
      if (inside(overlayClose, x, y)) return overlayClose
      if (inside(panel, x, y)) return panel
      if (inside(card, x, y)) return card
      if (inside(owner, x, y)) return owner
      if (inside(label, x, y)) return label
      if (inside(title, x, y)) return title
      return inside(workspace, x, y) ? workspace : null
    },
  })
  const execute = (expression: string) => new Function(
    'document', 'window', 'getComputedStyle', 'innerWidth', 'innerHeight',
    'devicePixelRatio', 'visualViewport', 'matchMedia', 'location',
    `return (${expression})`,
  )(
    document,
    dom.window,
    styleOf,
    800,
    900,
    1,
    { width: 800, height: 900, offsetLeft: 0, offsetTop: 0, scale: 1 },
    () => ({ matches: false }),
    { hash: '#/games' },
  )
  return { execute, buttonRect, panelRect, pageRect, panelVisibleRect, overlayCloseRowRect: innerClipRowRect, setInnerClipOpen: (value: boolean) => { innerClipOpen = value; rowBandBottom = null }, setPanelClipOpen: (value: boolean) => { panelClipOpen = value }, setRowBandBottom: (value: number | null) => { rowBandBottom = value } }
}

/**
 * 本次修复前的祖先裁切影子（只存在于测试内，不改产品与工具源码）：
 * 旧实现把每个 overflow 祖先都当成 viewport-fixed 后代的裁切祖先。
 * 它只用于证明本接缝能抓住原缺陷，不是生产路径。
 */
const LEGACY_ANCESTOR_CLIP_SHADOW = `(() => {
  const clippingValues = new Set(['hidden', 'clip', 'scroll', 'auto', 'overlay'])
  const visibilityProofOf = (el, rect) => {
    let clip = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
    const clippingAncestors = []
    for (let ancestor = el?.parentElement; ancestor; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor)
      const clipX = clippingValues.has(style.overflowX) || style.clipPath !== 'none'
      const clipY = clippingValues.has(style.overflowY) || style.clipPath !== 'none'
      if (!clipX && !clipY) continue
      const ancestorRect = ancestor.getBoundingClientRect()
      clippingAncestors.push({ className: String(ancestor.className || '') })
      if (clipX) { clip.left = Math.max(clip.left, ancestorRect.left); clip.right = Math.min(clip.right, ancestorRect.right) }
      if (clipY) { clip.top = Math.max(clip.top, ancestorRect.top); clip.bottom = Math.min(clip.bottom, ancestorRect.bottom) }
    }
    const visibleRect = { x: Math.max(rect.left, clip.left), y: Math.max(rect.top, clip.top), left: Math.max(rect.left, clip.left), top: Math.max(rect.top, clip.top), right: Math.min(rect.right, clip.right), bottom: Math.min(rect.bottom, clip.bottom) }
    visibleRect.width = Math.max(0, visibleRect.right - visibleRect.left)
    visibleRect.height = Math.max(0, visibleRect.bottom - visibleRect.top)
    const hasPoint = visibleRect.width > 0 && visibleRect.height > 0
    const clipped = visibleRect.left > rect.left + 0.5 || visibleRect.top > rect.top + 0.5 || visibleRect.right < rect.right - 0.5 || visibleRect.bottom < rect.bottom - 0.5
    const visibleCenter = hasPoint ? { x: visibleRect.left + visibleRect.width / 2, y: visibleRect.top + visibleRect.height / 2 } : null
    const centerHit = visibleCenter ? document.elementFromPoint(visibleCenter.x, visibleCenter.y) : null
    const hitWithin = !!centerHit && (centerHit === el || el.contains(centerHit))
    return { visibleRect, clippingAncestors, clipped, hitWithin }
  }
  const workspace = document.querySelector('.generic-resource-workspace')
  const close = workspace?.querySelector('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close') || null
  return close ? visibilityProofOf(close, close.getBoundingClientRect()) : null
})()`

function withinRect(value: TestRect | undefined, x: number | undefined, y: number | undefined) {
  return !!value && typeof x === 'number' && typeof y === 'number' && x >= value.left && x <= value.right && y >= value.top && y <= value.bottom
}

function createNavigationCdp(fixture: ReturnType<typeof createNavigationDom>, options: { transitionToHit?: boolean; closeOnRelease?: boolean; closeOnEscape?: boolean } = {}) {
  let targetProbeEvaluations = 0
  let evaluateCount = 0
  const targetProbeReadies: boolean[] = []
  const targetProbeHitClassNames: string[] = []
  const sent: Array<{ method: string; params?: { type?: string; key?: string; x?: number; y?: number } }> = []
  const cdp = {
    evaluate: async (expression: string) => {
      evaluateCount += 1
      const value = fixture.evaluate(expression)
      if (expression.includes('hitClassName') || expression.includes('exact target hit')) {
        targetProbeEvaluations += 1
        targetProbeReadies.push(value === true || value?.ready === true)
        targetProbeHitClassNames.push(fixture.targetHitClassName())
        if (options.transitionToHit && targetProbeEvaluations === 1) fixture.setHitTarget(true)
      }
      return value
    },
    send: async (method: string, params?: { type?: string; key?: string; x?: number; y?: number }) => {
      sent.push({ method, params })
      if (params?.type === 'mouseReleased') {
        if (options.closeOnRelease || fixture.isOverlayBackdropPoint(params.x, params.y)) fixture.setVisible(false)
        else fixture.setVisible(true)
      }
      if (options.closeOnEscape && method === 'Input.dispatchKeyEvent' && params?.type === 'keyUp' && params.key === 'Escape') fixture.setVisible(false)
    },
  }
  return { cdp, getEvaluateCount: () => evaluateCount, getTargetProbeEvaluations: () => targetProbeEvaluations, getTargetProbeReadies: () => targetProbeReadies, getTargetProbeHitClassNames: () => targetProbeHitClassNames, getSent: () => sent }
}

function createStartupReadinessDom(options: { mounted?: boolean; bootVisible?: boolean; navigationVisible?: boolean } = {}) {
  const dom = new Window({ url: 'http://localhost/#/' })
  const { document } = dom
  const app = document.createElement('div')
  app.id = 'app'
  if (options.mounted !== false) app.setAttribute('data-v-app', '')
  const boot = document.createElement('div')
  boot.className = 'grm-desktop-boot-overlay'
  const navigation = document.createElement('aside')
  navigation.id = 'app-primary-navigation'
  const menu = document.createElement('ul')
  menu.className = 'grm-desktop-navigation__menu'
  const itemWrapper = document.createElement('li')
  itemWrapper.className = 'grm-desktop-navigation__item-wrapper'
  document.body.append(app)
  app.append(navigation)
  navigation.append(menu)
  menu.append(itemWrapper)
  if (options.bootVisible) document.body.append(boot)
  const styleOf = (element: HappyElement) => element === navigation
    ? { display: options.navigationVisible === false ? 'none' : 'block', visibility: 'visible', pointerEvents: options.navigationVisible === false ? 'none' : 'auto' }
    : { display: 'block', visibility: 'visible', pointerEvents: 'auto' }
  const execute = (expression: string) => new Function(
    'document', 'getComputedStyle', 'innerWidth', 'innerHeight', 'devicePixelRatio', 'visualViewport',
    `return (${expression})`,
  )(document, styleOf, 800, 900, 1, { width: 800, height: 900 })
  return { dom, document, execute }
}

function evaluateGeneratedHome(searchRect: TestRect, clippedAncestor: boolean): GeneratedHomeState {
  const dom = new Window({ url: 'http://localhost/#/' })
  const { document } = dom
  const app = document.createElement('div')
  app.id = 'app'
  const main = document.createElement('main')
  main.className = 'grm-desktop-frame__main'
  const page = document.createElement('div')
  page.className = 'grm-desktop-frame__page-content'
  const root = document.createElement('div')
  root.className = 'home-view'
  const business = document.createElement('div')
  business.className = 'home-content'
  const heading = document.createElement('h1')
  heading.className = 'app-page-header__title'
  heading.textContent = '主页'
  const search = document.createElement('div')
  search.className = 'home-search-bar'
  search.textContent = '搜索'
  document.body.append(app)
  app.append(main)
  main.append(page)
  page.append(root)
  root.append(business, heading, search)
  document.documentElement.dataset.theme = 'd'
  document.documentElement.dataset.themePack = 'd'

  const rectangles = new Map<HappyElement, TestRect>([
    [app, rect(0, 0, 800, 900)],
    [main, rect(0, 0, 800, 900)],
    [page, rect(0, 0, 800, 900)],
    [root, rect(0, 0, 800, 900)],
    [business, rect(0, 120, 800, 780)],
    [heading, rect(40, 24, 240, 40)],
    [search, searchRect],
  ])
  for (const [element, elementRect] of rectangles) {
    Object.defineProperty(element, 'getBoundingClientRect', { configurable: true, value: () => elementRect })
    Object.defineProperty(element, 'getClientRects', { configurable: true, value: () => [elementRect] })
  }
  const styleOf = (element: HappyElement) => ({
    display: 'block',
    visibility: 'visible',
    contentVisibility: 'visible',
    opacity: '1',
    overflowX: element === root && clippedAncestor ? 'hidden' : 'visible',
    overflowY: 'visible',
    clipPath: 'none',
    color: 'rgb(20, 40, 80)',
    backgroundColor: 'rgb(240, 248, 255)',
    fontSize: '16px',
    pointerEvents: 'auto',
    boxShadow: 'none',
    backdropFilter: 'none',
    filter: 'none',
    zIndex: '0',
  })
  const hitTargets = [heading, search, business, root, page, main, app]
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: (x: number, y: number) => hitTargets.find(element => {
      const elementRect = rectangles.get(element)
      return !!elementRect && x >= elementRect.left && x <= elementRect.right && y >= elementRect.top && y <= elementRect.bottom
    }) || null,
  })
  const execute = new Function(
    'document',
    'innerWidth',
    'innerHeight',
    'devicePixelRatio',
    'visualViewport',
    'matchMedia',
    'getComputedStyle',
    'location',
    `return ${runner.pageVisualExpression(runner.PAGE_SPECS.find((item: { id: string }) => item.id === 'home'))}`,
  )
  return execute(document, 800, 900, 1, { width: 800, height: 900 }, () => ({ matches: false }), styleOf, { hash: '#/' }) as GeneratedHomeState
}

function evaluateGeneratedControls(centerObstructed: boolean, roundedLeftToggle: boolean): GeneratedControlState {
  const dom = new Window({ url: 'http://localhost/#/games' })
  const { document } = dom
  const workspace = document.createElement('div')
  workspace.className = 'generic-resource-workspace'
  const title = document.createElement('h1')
  title.className = 'app-page-header__title'
  title.textContent = '游戏'
  const leftToggle = document.createElement('button')
  leftToggle.className = 'adaptive-workspace-shell__toggle--left'
  leftToggle.setAttribute('aria-expanded', 'true')
  const rightToggle = document.createElement('button')
  rightToggle.className = 'adaptive-workspace-shell__toggle--right'
  rightToggle.setAttribute('aria-expanded', 'false')
  const card = document.createElement('div')
  card.className = 'media-card--resource-library'
  const owner = document.createElement('div')
  owner.className = 'resource-content'
  const item = document.createElement('div')
  item.className = 'resource-collection__item'
  const label = document.createElement('span')
  label.className = 'media-title'
  label.textContent = '资源'
  const blocker = document.createElement('div')
  blocker.className = 'center-blocker'
  document.body.append(workspace)
  workspace.append(title, leftToggle, rightToggle, card, owner)
  owner.append(item)
  item.append(label)
  document.body.append(blocker)

  const rectangles = new Map<HappyElement, TestRect>([
    [workspace, rect(0, 0, 800, 900)],
    [title, rect(160, 24, 480, 40)],
    [leftToggle, rect(20, 50, 44, 44)],
    [rightToggle, rect(736, 50, 44, 44)],
    [card, rect(160, 140, 280, 180)],
    [owner, rect(160, 340, 600, 500)],
    [item, rect(170, 400, 280, 120)],
    [label, rect(190, 430, 100, 24)],
    [blocker, rect(20, 70, 44, 44)],
  ])
  for (const [element, elementRect] of rectangles) {
    Object.defineProperty(element, 'getBoundingClientRect', { configurable: true, value: () => elementRect })
    Object.defineProperty(element, 'getClientRects', { configurable: true, value: () => [elementRect] })
  }
  const styleOf = (_element: HappyElement) => ({
    display: 'block',
    visibility: 'visible',
    contentVisibility: 'visible',
    opacity: '1',
    overflowX: 'visible',
    overflowY: 'visible',
    clipPath: 'none',
    color: 'rgb(20, 40, 80)',
    backgroundColor: 'rgb(240, 248, 255)',
    fontSize: '16px',
    pointerEvents: 'auto',
    boxShadow: 'none',
    backdropFilter: 'none',
    filter: 'none',
    zIndex: '0',
  })
  const isInside = (element: HappyElement, x: number, y: number) => {
    const elementRect = rectangles.get(element)
    return !!elementRect && x >= elementRect.left && x <= elementRect.right && y >= elementRect.top && y <= elementRect.bottom
  }
  const isRoundedCorner = (x: number, y: number) => {
    const target = rectangles.get(leftToggle)
    if (!target) return false
    return (x <= target.left + 5 || x >= target.right - 5) && (y <= target.top + 5 || y >= target.bottom - 5)
  }
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: (x: number, y: number) => {
      if (centerObstructed && isInside(leftToggle, x, y) && Math.abs(x - 42) < 1 && Math.abs(y - 72) < 1) return blocker
      if (isInside(leftToggle, x, y)) return roundedLeftToggle && isRoundedCorner(x, y) ? workspace : leftToggle
      if (isInside(rightToggle, x, y)) return rightToggle
      if (isInside(title, x, y)) return title
      if (isInside(label, x, y)) return label
      if (isInside(card, x, y)) return card
      if (isInside(owner, x, y)) return owner
      return isInside(workspace, x, y) ? workspace : null
    },
  })
  const execute = new Function(
    'document',
    'innerWidth',
    'innerHeight',
    'devicePixelRatio',
    'visualViewport',
    'matchMedia',
    'getComputedStyle',
    'location',
    `return ${runner.CONTROL_STATE_EXPRESSION}`,
  )
  return execute(document, 800, 900, 1, { width: 800, height: 900 }, () => ({ matches: false }), styleOf, { hash: '#/games' }) as GeneratedControlState
}

function createControlVisibleReadinessDom(options: { panelOpacity?: number; panelVisibility?: string; leftOpen?: boolean; backdrop?: boolean; railClose?: boolean; toggleSuppressed?: boolean; railAbsent?: boolean; railZeroRect?: boolean; rightPanelOpen?: boolean; obstructToggle?: boolean; leftOverlay?: boolean; railHidden?: boolean; productionFixedStyles?: boolean; pageContentClip?: boolean } = {}) {
  const dom = new Window({ url: 'http://localhost/#/games' })
  const { document } = dom
  const workspace = document.createElement('adaptive-workspace-shell')
  workspace.className = 'adaptive-workspace-shell adaptive-workspace-shell--compact adaptive-workspace-shell--overlay-close-rail generic-resource-workspace'
  workspace.dataset.viewportMode = 'compact'
  // 真实 run a10f30ea 的宿主链：workspace 与 page-content 都是 overflow:hidden 的普通内容祖先，
  // 但 overlay 面板是 viewport-fixed，所以它们不得把面板裁到 0 高。
  const pageContent = document.createElement('div')
  pageContent.className = 'grm-desktop-frame__page-content'
  if (options.productionFixedStyles || options.pageContentClip) document.body.append(pageContent)
  else document.body.append(workspace)
  const title = document.createElement('h1')
  title.className = 'app-page-header__title'
  title.textContent = '游戏'
  const leftToggle = document.createElement('button')
  leftToggle.className = 'adaptive-workspace-shell__toggle adaptive-workspace-shell__toggle--left'
  leftToggle.setAttribute('aria-expanded', options.leftOpen === false ? 'false' : 'true')
  if (options.toggleSuppressed) {
    leftToggle.setAttribute('hidden', '')
    leftToggle.setAttribute('inert', '')
  }
  const rightToggle = document.createElement('button')
  rightToggle.className = 'adaptive-workspace-shell__toggle adaptive-workspace-shell__toggle--right'
  rightToggle.setAttribute('aria-expanded', options.rightPanelOpen === true ? 'true' : 'false')
  if (options.rightPanelOpen === true) {
    rightToggle.setAttribute('hidden', '')
    rightToggle.setAttribute('inert', '')
  }
  const panel = document.createElement('aside')
  panel.className = options.leftOverlay === false ? 'adaptive-workspace-shell__panel adaptive-workspace-shell__panel--left' : 'adaptive-workspace-shell__panel adaptive-workspace-shell__panel--left adaptive-workspace-shell__panel--overlay'
  const overlayCloseRow = document.createElement('div')
  overlayCloseRow.className = 'adaptive-workspace-shell__overlay-close-row'
  const overlayCloseTitle = document.createElement('span')
  overlayCloseTitle.className = 'adaptive-workspace-shell__overlay-close-title'
  overlayCloseTitle.textContent = '筛选'
  const overlayClose = document.createElement('button')
  overlayClose.className = 'adaptive-workspace-shell__overlay-close'
  overlayClose.setAttribute('aria-label', 'Close 筛选')
  const overlayBody = document.createElement('div')
  overlayBody.className = 'adaptive-workspace-shell__overlay-body'
  overlayCloseRow.append(overlayCloseTitle, overlayClose)
  // 与生产模板一致：关闭行只在 overlay 模式下渲染，docked 面板没有关闭行元素。
  const overlayRail = document.createElement('div')
  overlayRail.className = 'adaptive-workspace-shell__overlay-rail'
  overlayRail.append(overlayCloseRow, overlayBody)
  if (options.leftOverlay !== false) panel.append(overlayRail)
  const rightPanel = document.createElement('aside')
  rightPanel.className = 'adaptive-workspace-shell__panel adaptive-workspace-shell__panel--right adaptive-workspace-shell__panel--overlay'
  const rightOverlayClose = document.createElement('button')
  rightOverlayClose.className = 'adaptive-workspace-shell__overlay-close'
  rightOverlayClose.setAttribute('aria-label', 'Close 资源详情')
  rightPanel.append(rightOverlayClose)
  const backdrop = document.createElement('div')
  backdrop.className = 'adaptive-workspace-shell__backdrop'
  const card = document.createElement('div')
  card.className = 'media-card--resource-library'
  const owner = document.createElement('div')
  owner.className = 'resource-content'
  const item = document.createElement('div')
  item.className = 'resource-collection__item'
  const label = document.createElement('span')
  label.className = 'media-title'
  label.textContent = '资源'
  document.body.append(workspace)
  if (pageContent.isConnected) pageContent.append(workspace)
  workspace.append(title, leftToggle, rightToggle, card, owner)
  if (options.backdrop !== false) workspace.append(backdrop)
  workspace.append(panel)
  if (options.rightPanelOpen === true) workspace.append(rightPanel)
  owner.append(item)
  item.append(label)

  let leftOpen = options.leftOpen !== false
  let rightPanelOpen = options.rightPanelOpen === true
  const isOverlay = options.leftOverlay !== false
  const leftPanelRect = options.leftOverlay === false ? rect(0, 110, 320, 790) : rect(16, 19, 352, 848)
  const leftToggleInitialRect = options.toggleSuppressed ? rect(0, 0, 0, 0) : rect(20, 50, 44, 44)
  const rightToggleInitialRect = options.rightPanelOpen === true ? rect(0, 0, 0, 0) : rect(736, 50, 44, 44)
  const overlayCloseRect = options.railZeroRect || options.railHidden || options.railAbsent ? rect(0, 0, 0, 0) : rect(leftPanelRect.right - 56, leftPanelRect.top + 12, 44, 44)
  const overlayCloseRowRect = rect(leftPanelRect.left, leftPanelRect.top, leftPanelRect.width, 52)
  const overlayCloseTitleRect = rect(leftPanelRect.left + 12, leftPanelRect.top + 14, 120, 24)
  const overlayBodyRect = rect(leftPanelRect.left + 12, leftPanelRect.top + 52, leftPanelRect.width - 24, leftPanelRect.height - 52)
  const rightPanelRect = rect(432, 19, 352, 848)
  const rightOverlayCloseRect = rect(432 + 352 - 56, 19 + 12, 44, 44)
  const backdropRect = rect(0, 0, 800, 900)
  const workspaceRect = rect(0, 0, 800, 900)
  const titleRect = rect(180, 20, 300, 40)
  const cardRect = rect(340, 140, 280, 180)
  const ownerRect = rect(340, 340, 420, 500)
  const itemRect = rect(350, 400, 280, 120)
  const labelRect = rect(370, 430, 100, 24)
  const rects: Array<[HappyElement, TestRect]> = [
    [pageContent, workspaceRect],
    [workspace, workspaceRect],
    [title, titleRect],
    [leftToggle, leftToggleInitialRect],
    [rightToggle, rightToggleInitialRect],
    [panel, leftPanelRect],
    [overlayCloseRow, overlayCloseRowRect],
    [overlayCloseTitle, overlayCloseTitleRect],
    [overlayClose, overlayCloseRect],
    [overlayBody, overlayBodyRect],
    [rightPanel, rightPanelRect],
    [rightOverlayClose, rightOverlayCloseRect],
    [backdrop, backdropRect],
    [card, cardRect],
    [owner, ownerRect],
    [item, itemRect],
    [label, labelRect],
  ]
  const rectangles = new Map<HappyElement, TestRect>(rects)
  const rectOf = (element: HappyElement) => element === leftToggle ? (leftToggleSuppressed() ? rect(0, 0, 0, 0) : rect(20, 50, 44, 44)) : element === rightToggle ? (rightToggleSuppressed() ? rect(0, 0, 0, 0) : rect(736, 50, 44, 44)) : element === panel ? leftPanelRect : rectangles.get(element) ?? rect(0, 0, 0, 0)
  // 旧 toggle 让位随浮层开关变化（与产品 leftToggleSuppressed/rightToggleSuppressed 一致）。
  const leftToggleSuppressed = () => options.toggleSuppressed === true && isOverlay && leftOpen
  const rightToggleSuppressed = () => rightPanelOpen
  for (const [element] of rects) Object.defineProperty(element, 'getBoundingClientRect', { configurable: true, value: () => rectOf(element) })
  for (const [element] of rects) Object.defineProperty(element, 'getClientRects', { configurable: true, value: () => rectOf(element).width > 0 && rectOf(element).height > 0 ? [rectOf(element)] : [] })
  let panelOpacity = options.panelOpacity ?? 0
  let panelVisibility = options.panelVisibility ?? 'visible'
  let railOccluded = false
  // railAbsent 模拟关闭行未挂载；railZeroRect / railHidden 模拟已挂载但被 display:none 移除。
  const leftRailRendered = () => isOverlay && leftOpen && options.railAbsent !== true
  const leftRailConnected = () => leftRailRendered() && options.railHidden !== true
  const rightRailConnected = () => rightPanelOpen
  // 关闭行随面板开关挂载/卸载，与生产 v-if 一致；隐藏状态用零尺寸表达。
  const syncLeftRail = () => {
    if (leftRailRendered() && !overlayRail.isConnected) panel.append(overlayRail)
    if (!leftRailRendered()) overlayRail.remove()
  }
  // backdrop 与产品 overlayVisible 一致：只有任一浮层打开时才挂载。
  const backdropVisible = () => options.backdrop !== false && ((isOverlay && leftOpen) || rightPanelOpen)
  const syncBackdrop = () => {
    if (backdropVisible() && !backdrop.isConnected) workspace.append(backdrop)
    if (!backdropVisible()) backdrop.remove()
  }
  const syncRightRail = () => {
    if (rightRailConnected() && !rightOverlayClose.isConnected) rightPanel.append(rightOverlayClose)
    if (!rightRailConnected()) rightOverlayClose.remove()
  }
  const styleOf = (element: HappyElement) => {
    const productionFixedPanel = options.productionFixedStyles === true && isOverlay && element === panel
    return {
      display: leftToggleSuppressed() && element === leftToggle ? 'none' : 'block',
      visibility: element === panel ? panelVisibility : 'visible',
      contentVisibility: 'visible',
      opacity: element === panel ? String(panelOpacity) : '1',
      // 与生产样式一致的定位/裁切输入：普通宿主祖先有 overflow:hidden，fixed 面板自己也有 overflow:hidden。
      position: productionFixedPanel ? 'fixed' : element === workspace || element === pageContent ? 'relative' : 'static',
      overflowX: (options.productionFixedStyles === true && (element === pageContent || productionFixedPanel)) ? 'hidden' : 'visible',
      overflowY: (options.productionFixedStyles === true && (element === pageContent || productionFixedPanel)) ? 'hidden' : 'visible',
      clipPath: 'none',
      transform: 'none',
      filter: 'none',
      backdropFilter: 'none',
      willChange: 'auto',
      contain: 'none',
      containerType: 'normal',
      color: 'rgb(20, 40, 80)',
      backgroundColor: 'rgb(240, 248, 255)',
      fontSize: '16px',
      pointerEvents: leftToggleSuppressed() && element === leftToggle ? 'none' : 'auto',
      boxShadow: 'none',
      zIndex: '0',
    }
  }
  const inside = (element: HappyElement, x: number, y: number) => {
    const elementRect = rectOf(element)
    return x >= elementRect.left && x <= elementRect.right && y >= elementRect.top && y <= elementRect.bottom
  }
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: (x: number, y: number) => {
      if (leftRailConnected() && inside(overlayClose, x, y)) return railOccluded ? panel : overlayClose
      if (leftRailRendered() && options.railHidden === true && inside(overlayClose, x, y)) return panel
      if (options.obstructToggle === true && leftOpen && inside(leftToggle, x, y)) return card
      if (rightRailConnected() && inside(rightOverlayClose, x, y)) return rightOverlayClose
      if (leftOpen && inside(panel, x, y)) return panel
      if (rightPanelOpen && inside(rightPanel, x, y)) return rightPanel
      if (backdropVisible() && inside(backdrop, x, y)) return backdrop
      if (!leftToggleSuppressed() && inside(leftToggle, x, y)) return leftToggle
      if (!rightToggleSuppressed() && inside(rightToggle, x, y)) return rightToggle
      if (inside(title, x, y)) return title
      if (inside(label, x, y)) return label
      if (inside(card, x, y)) return card
      if (inside(owner, x, y)) return owner
      return inside(workspace, x, y) ? workspace : null
    },
  })
  const execute = (expression: string) => new Function(
    'document', 'window', 'getComputedStyle', 'innerWidth', 'innerHeight',
    'devicePixelRatio', 'visualViewport', 'matchMedia', 'location',
    `return (${expression})`,
  )(
    document,
    dom.window,
    styleOf,
    800,
    900,
    1,
    { width: 800, height: 900, offsetLeft: 0, offsetTop: 0, scale: 1 },
    () => ({ matches: false }),
    { hash: '#/games' },
  )
  syncLeftRail()
  syncRightRail()
  syncBackdrop()
  return {
    execute,
    setPanelOpacity: (value: number) => { panelOpacity = value },
    setPanelVisibility: (value: string) => { panelVisibility = value },
    setLeftOpen: (value: boolean) => { leftOpen = value; leftToggle.setAttribute('aria-expanded', value ? 'true' : 'false'); syncLeftRail(); syncBackdrop() },
    setRightPanelOpen: (value: boolean) => { rightPanelOpen = value; syncRightRail(); syncBackdrop() },
    setRailOccluded: (value: boolean) => { railOccluded = value },
  }
}

/**
 * 受控 CDP/runner 替身：读操作直接执行真实生成的受控表达式，
 * 写操作只记录真实物理鼠标事件，并按被点击的真实控件驱动受控面板状态。
 */
function createControlCloseCdp(fixture: ReturnType<typeof createControlVisibleReadinessDom>) {
  const sent: Array<{ method: string; x?: number; y?: number }> = []
  const stateReads: string[] = []
  const cdp = {
    evaluate: async (expression: string) => {
      if (/leftOverlayClose|rightOverlayClose/.test(expression)) stateReads.push(expression)
      return fixture.execute(expression)
    },
    send: async (method: string, params?: { x?: number; y?: number }) => {
      if (method !== 'Input.dispatchMouseEvent') return
      sent.push({ method, x: params?.x, y: params?.y })
      if (params?.x === undefined || params?.y === undefined) return
      const inLeftRail = params.x >= 312 && params.x <= 356 && params.y >= 31 && params.y <= 75
      const inRightRail = params.x >= 728 && params.x <= 772 && params.y >= 31 && params.y <= 75
      const inLeftToggle = params.x >= 20 && params.x <= 64 && params.y >= 50 && params.y <= 94
      const inRightToggle = params.x >= 736 && params.x <= 780 && params.y >= 50 && params.y <= 94
      if (inLeftRail) fixture.setLeftOpen(false)
      else if (inRightRail) fixture.setRightPanelOpen(false)
      else if (inLeftToggle) fixture.setLeftOpen(!(fixture.execute(`(${runner.CONTROL_STATE_EXPRESSION}).leftOpen`) as boolean))
      else if (inRightToggle) fixture.setRightPanelOpen(true)
    },
  }
  return { cdp, sent, stateReads }
}

function createControlCloseRunner(fixture: ReturnType<typeof createControlVisibleReadinessDom>) {
  const waits: Array<{ expression: string; label: string; timeout: number }> = []
  const runner = {
    waitForDomState: async (cdp: { evaluate: (expression: string) => Promise<unknown> }, expression: string, label: string, timeout = 1000) => {
      waits.push({ expression, label, timeout })
      const deadline = Date.now() + timeout
      for (;;) {
        if (await cdp.evaluate(expression)) return true
        if (Date.now() > deadline) throw new Error(`timeout waiting for DOM state: ${label}`)
        await new Promise(resolve => setTimeout(resolve, 5))
      }
    },
  }
  return { runner, waits }
}

const LEFT_RAIL_SELECTOR = '.generic-resource-workspace .adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close'
const RIGHT_RAIL_SELECTOR = '.generic-resource-workspace .adaptive-workspace-shell__panel--right .adaptive-workspace-shell__overlay-close'
const LEFT_TOGGLE_SELECTOR = '.generic-resource-workspace .adaptive-workspace-shell__toggle--left'

describe('Round 23 default-D visual runtime evidence preparation', () => {
  it('declares only the four first-screen pages, three viewports, and two resource control rows', () => {
    expect(runner.PAGE_SPECS.map((item: { id: string }) => item.id)).toEqual(['home', 'resource-library', 'category-center', 'batch-import-entry'])
    expect(runner.VIEWPORTS).toEqual([1440, 1100, 800])
    expect(runner.REQUIRED_CHECKS_BY_PHASE['visual-runtime-evidence']).toHaveLength(15)
    expect(runner.REQUIRED_CHECKS_BY_PHASE['visual-runtime-evidence']).toContain('resource-library-controls-1440')
    expect(runner.REQUIRED_CHECKS_BY_PHASE['visual-runtime-evidence']).toContain('batch-import-keyboard-1440')
    expect(runner.REQUIRED_CHECKS_BY_PHASE['visual-runtime-evidence']).not.toContain('folder-window-reopen')
    const aggregate = runner.PAGE_SPECS.find((item: { id: string }) => item.id === 'resource-library')
    expect(aggregate).toMatchObject({ route: '#/resource-library', root: '.resource-library-scope', business: '.resource-library-scope .resource-collection', heading: '.resource-library-scope__title' })
    expect(runner.RESOURCE_GAMES_SPEC).toMatchObject({ route: '#/games', root: '.generic-resource-view', business: '.generic-resource-workspace .resource-content', heading: '.generic-resource-workspace .app-page-header__title' })
  })

  it('requires route, D theme, readable style, positive DOM geometry, and no startup overlay', () => {
    const home = runner.PAGE_SPECS.find((item: { id: string }) => item.id === 'home')
    expect(runner.validatePageVisualState(validPageState(), home)).toBe(true)
    expect(runner.validatePageVisualState(validPageState({ startupOverlayVisible: true }), home)).toBe(false)
    expect(runner.validatePageVisualState(validPageState({ business: null }), home)).toBe(false)
    expect(runner.validatePageVisualState(validPageState({ route: '#/category-center' }), home)).toBe(false)
    expect(runner.validatePageVisualState(validPageState({ themePack: 'a' }), home)).toBe(false)
    expect(runner.validatePageVisualState(validPageState({ readability: { bodyColor: 'transparent', bodyBackground: 'rgb(1, 2, 3)', bodyFontSize: '16px' } }), home)).toBe(false)
    expect(runner.validatePageVisualState(validPageState({ business: snapshot({ rect: { x: 900, y: 0, width: 800, height: 900, right: 1700, bottom: 900 }, visibilityProof: { visibleRect: { x: 900, y: 0, width: 0, height: 900, left: 900, top: 0, right: 800, bottom: 900 }, clipped: true, hitWithin: false } }) }), home)).toBe(false)
    expect(runner.validatePageVisualState(validPageState({ business: snapshot({ visibilityProof: { visibleRect: { x: 0, y: 0, width: 800, height: 900, left: 0, top: 0, right: 800, bottom: 900 }, clipped: false, hitWithin: false } }) }), home)).toBe(false)
    expect(runner.validatePageVisualState(validPageState({ homeContentState: { kind: 'loading', loading: true } }), home)).toBe(false)
    expect(runner.validatePageVisualState(validPageState({ contentState: { kind: 'loading', loading: true } }), home)).toBe(false)
    expect(runner.validatePageVisualState(validPageState({ sidebarObstructsKeyContent: true }), home)).toBe(false)
    expect(runner.validatePageVisualState(validPageState({ homeSearch: snapshot({ visibilityProof: { ...snapshot().visibilityProof, edgeHitWithin: false } }) }), home)).toBe(false)
  })

  it('allows clipped scroll containers but rejects clipped key controls', () => {
    const home = runner.PAGE_SPECS.find((item: { id: string }) => item.id === 'home')
    const clippedBusiness = snapshot({
      rect: rect(0, 0, 800, 1800),
      visibilityProof: { ...snapshot().visibilityProof, visibleRect: rect(0, 0, 800, 900), clipped: true, hitWithin: true, edgeHitWithin: false },
    })
    expect(runner.validatePageVisualState(validPageState({ business: clippedBusiness }), home)).toBe(true)
    expect(runner.validatePageVisualState(validPageState({ heading: snapshot({ visibilityProof: { ...snapshot().visibilityProof, clipped: true, edgeHitWithin: false } }) }), home)).toBe(false)
  })

  it('enforces clipping semantics in the generated expression with real DOM nodes', () => {
    const positive = evaluateGeneratedHome(rect(40, 100, 320, 44), false)
    expect(positive.ready).toBe(true)
    expect(positive.heading.visibilityProof.clipped).toBe(false)
    expect(positive.homeSearch.visibilityProof.edgeHitWithin).toBe(true)

    const negative = evaluateGeneratedHome(rect(-40, 100, 320, 44), true)
    expect(negative.homeSearch.visibilityProof.clipped).toBe(true)
    expect(negative.homeSearch.visibilityProof.edgeHitWithin).toBe(false)
    expect(negative.ready).toBe(false)
  })

  it('allows only the intended batch-import business overlay, not the boot overlay', () => {
    const batch = runner.PAGE_SPECS.find((item: { id: string }) => item.id === 'batch-import-entry')
    const state = validPageState({ businessOverlayVisible: true, business: snapshot({ text: '批量导入' }) })
    expect(runner.validatePageVisualState(state, batch)).toBe(true)
    expect(runner.validatePageVisualState({ ...state, app: snapshot({ visibilityProof: { ...snapshot().visibilityProof, hitWithin: false } }), main: snapshot({ visibilityProof: { ...snapshot().visibilityProof, hitWithin: false } }), pageContent: snapshot({ visibilityProof: { ...snapshot().visibilityProof, hitWithin: false } }), root: snapshot({ visibilityProof: { ...snapshot().visibilityProof, hitWithin: false } }) }, batch)).toBe(true)
    expect(runner.validatePageVisualState({ ...state, startupOverlayVisible: true }, batch)).toBe(false)
    expect(runner.validatePageVisualState({ ...state, businessOverlayVisible: false }, batch)).toBe(false)
  })

  it('compiles each real-page readiness expression and the real control-state expression', () => {
    for (const spec of runner.PAGE_SPECS) expect(() => new Function('return ' + runner.pageVisualExpression(spec))).not.toThrow()
    expect(() => new Function('return ' + runner.CONTROL_STATE_EXPRESSION)).not.toThrow()
    expect(currentControlledLoader.runCompileOnly()).toMatchObject({ compile: 'PASS', visualCheckIds: 15 })
    expect(runner.CONTROL_STATE_EXPRESSION).toContain('visibilityProof')
    expect(runner.CONTROL_STATE_EXPRESSION).toContain('activeElement')
    expect(runner.CONTROL_STATE_EXPRESSION).toContain('scrollHeight')
    expect(runner.CONTROL_STATE_EXPRESSION).toContain('edgeHitWithin')
    expect(runner.pageVisualExpression(runner.PAGE_SPECS.find((item: { id: string }) => item.id === 'home'))).toContain('.rec-skeleton')
    expect(runner.pageVisualExpression(runner.PAGE_SPECS.find((item: { id: string }) => item.id === 'home'))).toContain('#app-primary-navigation')
    expect(runner.pageVisualExpression(runner.PAGE_SPECS.find((item: { id: string }) => item.id === 'batch-import-entry'))).toContain('visible(state.main, true)')
    expect(runner.pageVisualExpression(runner.RESOURCE_GAMES_SPEC)).toContain('location.hash')
  })

  it('closes only an actual category right overlay after preserving its default failure screenshot', async () => {
    const category = runner.PAGE_SPECS.find((item: { id: string }) => item.id === 'category-center')
    let rightOpen = true
    let closeClicks = 0
    const screenshots: string[] = []
    const cdp = {
      evaluate: async (expression: string) => {
        if (expression === runner.CATEGORY_RIGHT_OVERLAY_STATE_EXPRESSION) return { panelVisible: rightOpen, panelOverlay: rightOpen, backdropVisible: rightOpen, panelRect: null }
        if (expression.includes('category-workspace-right-close')) {
          closeClicks += 1
          rightOpen = false
          return { ready: true, x: 20, y: 20, hit: { tag: 'BUTTON' }, hitWithin: true, edgeHitWithin: true, edgeSamples: [] }
        }
        if (expression.includes('category-center-workspace .adaptive-workspace-shell__panel--right.adaptive-workspace-shell__panel--overlay')) return !rightOpen
        return { sidebarObstructsKeyContent: false, homeContentState: null }
      },
      send: async () => undefined,
    }
    const fakeRunner = {
      captureScreenshot: async (_cdp: unknown, _dir: string, name: string) => { screenshots.push(name); return { path: name, size: 1, sha256: 'fixture', mtimeMs: 1 } },
      waitForDomState: async (currentCdp: { evaluate: (expression: string) => Promise<unknown> }, expression: string) => { if (!(await currentCdp.evaluate(expression))) throw new Error('category close did not settle') },
    }
    const preparation = await runner.preparePageUnobstructed({ cdp, runner: fakeRunner, spec: category, width: 800, visualDir: 'fixture', recorder: {} })
    expect(closeClicks).toBe(1)
    expect(preparation.categoryRightOverlayObstructed).toBe(true)
    expect(preparation.categoryRightClosed).toBe(true)
    expect(screenshots).toEqual(['category-center-800-default-fail.png'])

    rightOpen = false
    closeClicks = 0
    screenshots.length = 0
    const unobstructed = await runner.preparePageUnobstructed({ cdp, runner: fakeRunner, spec: category, width: 800, visualDir: 'fixture', recorder: {} })
    expect(closeClicks).toBe(0)
    expect(unobstructed.categoryRightOverlayObstructed).toBe(false)
    expect(screenshots).toHaveLength(0)

    rightOpen = true
    const failingRunner = { ...fakeRunner, waitForDomState: async () => { throw new Error('category close timeout') } }
    await expect(runner.preparePageUnobstructed({ cdp, runner: failingRunner, spec: category, width: 800, visualDir: 'fixture', recorder: {} })).rejects.toThrow('category close timeout')
  })

  it('persists the opt-in global sidebar post-click tuple while default-off remains unchanged', async () => {
    const fixture = createNavigationDom()
    const cdp = createNavigationCdp(fixture, { closeOnRelease: true })
    const waits: string[] = []
    const sinkRecords: Array<{ name: string; value: { stage?: string; status?: string; observation?: { nav?: { display?: string }; toggle?: { ariaExpanded?: string | null; hit?: { within?: boolean } } } } }> = []
    const sink = { info: (name: string, value: typeof sinkRecords[number]['value']) => { sinkRecords.push({ name, value }) } }
    const fakeRunner = { waitForDomState: async (currentCdp: { evaluate: (expression: string) => Promise<unknown> }, expression: string, label: string) => { waits.push(label); if (!(await currentCdp.evaluate(expression))) throw new Error('sidebar close did not settle') } }
    const observed = await runner.closeAppSidebarIfVisible(cdp.cdp, fakeRunner, 'opt-in sidebar close', sink)
    expect(observed.postClickObservation).toMatchObject({ stage: 'global-sidebar-close-after-click', status: 'CAPTURED', clickProbe: { hitWithin: true } })
    expect(sinkRecords).toHaveLength(1)
    expect(sinkRecords[0].value.observation?.toggle?.hit?.within).toBe(true)
    expect(waits).toHaveLength(1)

    const offFixture = createNavigationDom()
    const offCdp = createNavigationCdp(offFixture, { closeOnRelease: true })
    const off = await runner.closeAppSidebarIfVisible(offCdp.cdp, fakeRunner, 'default-off sidebar close')
    expect(off.postClickObservation).toBeNull()
    const overlayFixture = createNavigationDom({ navigationMode: 'overlay' })
    const overlayCdp = createNavigationCdp(overlayFixture, { closeOnRelease: true })
    expect(overlayFixture.evaluate("document.querySelector('.grm-desktop-navigation-backdrop')?.getAttribute('aria-hidden') || null")).toBe('true')
    const overlay = await runner.closeAppSidebarIfVisible(overlayCdp.cdp, fakeRunner, 'overlay backdrop close')
    expect(overlay.before).toMatchObject({ present: true, visible: true, mode: 'overlay' })
    expect(overlay.probe).toMatchObject({ hitWithin: true, hit: { className: 'grm-desktop-navigation-backdrop' } })
    expect(overlayFixture.evaluate("document.querySelector('.grm-desktop-navigation-backdrop')?.getAttribute('aria-hidden') || null")).toBe(null)
    expect(overlay.after).toMatchObject({ present: false, visible: false, mode: null })

    const responsiveFixture = createNavigationDom({ initiallyVisible: false, navigationMode: 'overlay' })
    const responsiveOpenCdp = createNavigationCdp(responsiveFixture)
    const opened = await runner.ensureAppNavigationVisible(responsiveOpenCdp.cdp, fakeRunner, 'responsive overlay open')
    expect(opened.after).toMatchObject({ present: true, visible: true, mode: 'overlay' })
    expect(responsiveFixture.evaluate("document.querySelector('.grm-desktop-navigation-backdrop')?.getAttribute('aria-hidden') || null")).toBe('true')
    expect(responsiveFixture.evaluate("document.querySelector('.grm-desktop-navigation-backdrop')?.getBoundingClientRect().width || 0")).toBe(800)
    expect(responsiveFixture.evaluate("document.activeElement?.className || null")).toBe('grm-desktop-navigation__rail-item')
    const responsiveCloseCdp = createNavigationCdp(responsiveFixture, { closeOnEscape: true })
    const responsiveClosed = await acceptanceRunner.closeResponsivePrimaryNavigation(responsiveCloseCdp.cdp, 'responsive overlay Escape close')
    expect(responsiveClosed.before).toMatchObject({ present: true, visible: true, mode: 'overlay', navigationFocus: true, higherModal: false })
    expect(responsiveClosed.after).toMatchObject({ present: false, visible: false, focusRestored: true, higherModal: false })
    expect(responsiveClosed.input).toBe('Escape')
    expect(responsiveCloseCdp.getSent().filter(event => event.method === 'Input.dispatchKeyEvent')).toHaveLength(2)

    const higherModalFixture = createNavigationDom({ navigationMode: 'overlay', higherModal: true })
    const higherModalCdp = createNavigationCdp(higherModalFixture, { closeOnEscape: true })
    await expect(acceptanceRunner.closeResponsivePrimaryNavigation(higherModalCdp.cdp, 'higher modal guard')).rejects.toThrow('higher modal')
    expect(higherModalCdp.getSent()).toHaveLength(0)
  })

  it('keeps readiness failure separate and does not attempt a screenshot after readiness fails', async () => {
    let captures = 0
    const result = await runner.runVisualCaptureCase({
      id: 'home-1440',
      expected: 'home is ready',
      readReady: async () => { throw new Error('startup overlay remained visible') },
      capture: async () => { captures += 1; return { path: 'never.png' } },
    })
    expect(captures).toBe(0)
    expect(result).toMatchObject({ id: 'home-1440', status: 'FAIL', evidence: { failureKind: 'visual-readiness' } })
  })

  it('keeps screenshot failure separate after readiness passes', async () => {
    const readiness = { route: '#/', themeId: 'd' }
    const result = await runner.runVisualCaptureCase({
      id: 'home-800',
      expected: 'home is ready',
      readReady: async () => readiness,
      capture: async () => { throw new Error('capture I/O failed') },
    })
    expect(result).toMatchObject({ id: 'home-800', status: 'FAIL', actual: { readiness: 'PASS', screenshot: 'FAIL' }, evidence: { failureKind: 'screenshot' } })
  })

  it('captures one safe readiness diagnostic and never attempts it for connection failures', async () => {
    let diagnostics = 0
    let captures = 0
    const safe = await runner.runVisualCaptureCase({
      id: 'home-1100',
      expected: 'home is ready',
      readReady: async () => { throw new Error('timeout waiting for visible heading') },
      capture: async () => ({ path: 'never.png' }),
      diagnosticCapture: async () => { diagnostics += 1; return { status: 'CAPTURED_FAIL_DIAGNOSTIC' } },
    })
    expect(diagnostics).toBe(1)
    expect(safe).toMatchObject({ status: 'FAIL', actual: { readiness: 'FAIL', diagnostic: { status: 'CAPTURED_FAIL_DIAGNOSTIC' } }, evidence: { failureKind: 'visual-readiness' } })
    const unsafe = runner.runVisualCaptureCase({
      id: 'home-800',
      expected: 'home is ready',
      readReady: async () => { throw new Error('CDP connection closed') },
      capture: async () => { captures += 1; return { path: 'never.png' } },
      diagnosticCapture: async () => { diagnostics += 1; return { status: 'CAPTURED_FAIL_DIAGNOSTIC' } },
    })
    expect(diagnostics).toBe(1)
    await expect(unsafe).rejects.toThrow('CDP connection closed')
    expect(captures).toBe(0)
  })

  it('executes the generated control predicate with one local state and rejects its failure state', () => {
    const predicate = runner.buildControlStatePredicate('({ leftOpen: false, backdrop: null })', 'leftOpen === false && (backdrop === null)')
    expect(new Function(`return ${predicate}`)()).toBe(true)
    const failedPredicate = runner.buildControlStatePredicate('({ leftOpen: false, backdrop: {} })', 'leftOpen === false && (backdrop === null)')
    expect(new Function(`return ${failedPredicate}`)()).toBe(false)
  })

  it('keeps real clipping while no longer mis-clipping viewport-fixed overlay controls', () => {
    const readyPredicateFor = (fixture: ReturnType<typeof createFixedOverlayVisibilityDom>) => fixture.execute(`(() => (${runner.buildControlStateVisibleReadyPredicate(runner.CONTROL_STATE_EXPRESSION, 'leftOpen === true', 'left-open')}))()`) as boolean
    const closeProofOf = (fixture: ReturnType<typeof createFixedOverlayVisibilityDom>) => {
      const state = fixture.execute(runner.CONTROL_STATE_EXPRESSION) as { leftOverlayClose: { rect: TestRect; visibilityProof: { visibleRect: TestRect; clipped: boolean; hitWithin: boolean; edgeHitWithin: boolean; fixedClippingContext: boolean; fixedContainingBlock: { className: string } | null; clippingAncestors: Array<{ className: string }> } } | null }
      if (!state.leftOverlayClose) throw new Error('fixture lost its real overlay close control')
      return { state, proof: state.leftOverlayClose.visibilityProof, rect: state.leftOverlayClose.rect }
    }
    const cardProofOf = (fixture: ReturnType<typeof createFixedOverlayVisibilityDom>) => {
      const state = fixture.execute(runner.CONTROL_STATE_EXPRESSION) as { card: { visibilityProof: { visibleRect: TestRect; clipped: boolean; hitWithin: boolean } } | null }
      if (!state.card) throw new Error('fixture lost its real resource card')
      return state.card.visibilityProof
    }

    // 第一反例：真实 run a10f30ea 的合约。外层普通内容祖先 overflow:hidden，
    // viewport-fixed 关闭行不再被误裁为 0 高，物理命中与可见矩形一致。
    const fixed = createFixedOverlayVisibilityDom({ fixedPanel: true, outerClip: true, hostOffset: true })
    const fixedClose = closeProofOf(fixed)
    expect(fixedClose.proof.clipped).toBe(false)
    expect(fixedClose.proof.visibleRect).toMatchObject({ x: fixedClose.rect.x, y: fixedClose.rect.y, right: fixedClose.rect.right, bottom: fixedClose.rect.bottom, width: fixedClose.rect.width, height: fixedClose.rect.height })
    // 修正后固定面板自身的 overflow 参与该 static 后代的裁切（矩形包含按钮，所以 clipped 仍为 false）；
    // 这里把范围收紧到“外层普通内容祖先必须不参与”，比原来的长度 0 更精确，不是放宽断言。
    expect(fixedClose.proof.clippingAncestors.map(ancestor => ancestor.className).join(' ')).not.toContain('grm-desktop-frame__page-content')
    expect(fixedClose.proof.clippingAncestors.map(ancestor => ancestor.className).join(' ')).not.toContain('generic-resource-workspace')
    expect(fixedClose.proof.clippingAncestors.some(ancestor => ancestor.className.includes('adaptive-workspace-shell__panel--overlay'))).toBe(true)
    expect(fixedClose.proof.hitWithin).toBe(true)
    expect(fixedClose.proof.edgeHitWithin).toBe(true)
    expect(fixedClose.proof.fixedContainingBlock).toBeNull()
    expect(fixedClose.proof.fixedClippingContext).toBe(true)
    const legacyProof = fixed.execute(LEGACY_ANCESTOR_CLIP_SHADOW) as { visibleRect: TestRect; clipped: boolean; hitWithin: boolean } | null
    expect(legacyProof?.clipped).toBe(true)
    expect(legacyProof?.visibleRect.height).toBe(0)
    expect(legacyProof?.hitWithin).toBe(false)
    expect(runner.controlProbeRenderable(fixedClose.state.leftOverlayClose)).toBe(true)
    const debugState = fixed.execute(runner.CONTROL_STATE_EXPRESSION) as { leftOpen: boolean }
    expect(debugState.leftOpen).toBe(true)
    expect(readyPredicateFor(fixed)).toBe(true)

    // 反向对照：同一 panel 不建立 fixed 包含块时，它自己的 overflow:hidden 仍然真实裁切其固定后代。
    const nonFixedPanel = createFixedOverlayVisibilityDom({ fixedPanel: false, outerClip: true })
    const nonFixedClose = closeProofOf(nonFixedPanel)
    expect(nonFixedClose.proof.fixedClippingContext).toBe(false)
    expect(nonFixedClose.proof.fixedContainingBlock).toBeNull()
    expect(nonFixedClose.proof.clippingAncestors.some(ancestor => ancestor.className.includes('adaptive-workspace-shell__panel--overlay'))).toBe(true)
    expect(nonFixedClose.proof.clippingAncestors.some(ancestor => ancestor.className.includes('grm-desktop-frame__page-content'))).toBe(true)
    expect(readyPredicateFor(nonFixedPanel)).toBe(true)

    // 对照：同一个外层 overflow:hidden 祖先必须继续裁切普通内容流。
    const flow = createFixedOverlayVisibilityDom({ fixedPanel: false, outerClip: true, cardOverflow: true })
    const flowCard = cardProofOf(flow)
    expect(flowCard.clipped).toBe(true)
    expect(flowCard.visibleRect.width).toBeGreaterThan(0)
    expect(flowCard.visibleRect.right).toBeLessThanOrEqual(760)
    expect(readyPredicateFor(flow)).toBe(true)
    const unclippedFlow = createFixedOverlayVisibilityDom({ fixedPanel: false, outerClip: false, cardFits: true })
    expect(cardProofOf(unclippedFlow).clipped).toBe(false)

    // 第二反例：真正建立 fixed 包含块的祖先仍必须裁切 fixed 浮层。
    const withinContainingBlock = createFixedOverlayVisibilityDom({ fixedPanel: true, containingBlock: true, panelFits: true, outerClip: true })
    const withinProof = closeProofOf(withinContainingBlock)
    expect(withinProof.proof.fixedContainingBlock).not.toBeNull()
    expect(withinProof.proof.clipped).toBe(false)
    expect(readyPredicateFor(withinContainingBlock)).toBe(true)
    const clippedByContainingBlock = createFixedOverlayVisibilityDom({ fixedPanel: true, containingBlock: true, outerClip: true })
    const clippedProof = closeProofOf(clippedByContainingBlock)
    expect(clippedProof.proof.fixedContainingBlock?.className).toContain('adaptive-workspace-shell')
    expect(clippedProof.proof.clipped).toBe(true)
    expect(clippedProof.proof.hitWithin).toBe(false)
    expect(clippedProof.proof.visibleRect.height).toBe(0)
    expect(readyPredicateFor(clippedByContainingBlock)).toBe(false)

    // 遮挡、零尺寸与透明仍然失败，没有被本次裁切修正放宽。
    const occluded = createFixedOverlayVisibilityDom({ fixedPanel: true, occluded: true })
    expect(closeProofOf(occluded).proof.hitWithin).toBe(false)
    expect(readyPredicateFor(occluded)).toBe(false)
    const zeroRail = createFixedOverlayVisibilityDom({ fixedPanel: true, zeroRail: true })
    expect(closeProofOf(zeroRail).proof.visibleRect).toMatchObject({ width: 0, height: 0 })
    expect(readyPredicateFor(zeroRail)).toBe(false)
    const hiddenPanel = createFixedOverlayVisibilityDom({ fixedPanel: true, panelHidden: true })
    expect(readyPredicateFor(hiddenPanel)).toBe(false)
    const transparentPanel = createFixedOverlayVisibilityDom({ fixedPanel: true, panelOpacity: 0 })
    expect(readyPredicateFor(transparentPanel)).toBe(false)
    const opaquePanel = createFixedOverlayVisibilityDom({ fixedPanel: true, panelOpacity: 1 })
    expect(readyPredicateFor(opaquePanel)).toBe(true)
  })

  it('keeps real clipping for the overflow:hidden close row inside the viewport-fixed panel', () => {
    const readyPredicateFor = (fixture: ReturnType<typeof createFixedOverlayVisibilityDom>) => fixture.execute(`(() => (${runner.buildControlStateVisibleReadyPredicate(runner.CONTROL_STATE_EXPRESSION, 'leftOpen === true', 'left-open')}))()`) as boolean
    const closeProofOf = (fixture: ReturnType<typeof createFixedOverlayVisibilityDom>) => {
      const state = fixture.execute(runner.CONTROL_STATE_EXPRESSION) as { leftOverlayClose: { rect: TestRect; visibilityProof: { visibleRect: TestRect; clipped: boolean; hitWithin: boolean; edgeHitWithin: boolean; fixedClippingContext: boolean; clippingAncestors: Array<{ className: string }> } } | null }
      if (!state.leftOverlayClose) throw new Error('fixture lost its real overlay close control')
      return { state, proof: state.leftOverlayClose.visibilityProof, rect: state.leftOverlayClose.rect }
    }
    const clippingClassTokens = (proof: { clippingAncestors: Array<{ className: string }> }) => proof.clippingAncestors.flatMap(ancestor => ancestor.className.split(/\s+/))

    // 正例（保留）：外层普通内容祖先 overflow:hidden 时，viewport-fixed 关闭按钮在关闭行可见带内仍不被误裁。
    const fixture = createFixedOverlayVisibilityDom({ fixedPanel: true, outerClip: true, hostOffset: true, innerClip: true, innerClipOpen: true })
    const insideBand = closeProofOf(fixture)
    expect(insideBand.proof.clipped).toBe(false)
    expect(insideBand.proof.visibleRect).toMatchObject({ x: insideBand.rect.x, y: insideBand.rect.y, right: insideBand.rect.right, bottom: insideBand.rect.bottom, width: insideBand.rect.width, height: insideBand.rect.height })
    expect(insideBand.proof.hitWithin).toBe(true)
    expect(insideBand.proof.edgeHitWithin).toBe(true)
    expect(readyPredicateFor(fixture)).toBe(true)

    // 反例：面板内 overflow:hidden 关闭行把同一按钮裁到零高度（按钮布局矩形不变）。
    // 命中替身不在被裁区域预设未命中：按钮布局矩形内的探针点仍压到按钮本身，
    // 因此就绪必须由裁切计算（visibleRect）判否，而不是被替身绕过。
    fixture.setInnerClipOpen(false)
    const clippedClose = closeProofOf(fixture)
    const buttonCenter = { x: clippedClose.rect.x + clippedClose.rect.width / 2, y: clippedClose.rect.y + clippedClose.rect.height / 2 }
    expect(fixture.execute(`String(document.elementFromPoint(${buttonCenter.x}, ${buttonCenter.y})?.className || '')`)).toBe('adaptive-workspace-shell__overlay-close')
    expect(clippedClose.rect).toMatchObject({ width: 44, height: 44 })
    expect(clippedClose.proof.clipped, JSON.stringify({ rect: clippedClose.rect, visibleRect: clippedClose.proof.visibleRect, fixedClippingContext: clippedClose.proof.fixedClippingContext, clippingAncestors: clippedClose.proof.clippingAncestors, hitWithin: clippedClose.proof.hitWithin })).toBe(true)
    expect(clippedClose.proof.visibleRect.bottom).toBe(clippedClose.rect.y)
    expect(clippedClose.proof.visibleRect.height).toBe(0)
    expect(clippingClassTokens(clippedClose.proof)).toContain('adaptive-workspace-shell__overlay-close-row')
    expect(clippingClassTokens(clippedClose.proof)).not.toContain('adaptive-workspace-shell')
    expect(clippingClassTokens(clippedClose.proof)).not.toContain('grm-desktop-frame__page-content')
    expect(clippedClose.proof.hitWithin).toBe(false)
    expect(runner.controlProbeRenderable(clippedClose.state.leftOverlayClose)).toBe(false)
    expect(readyPredicateFor(fixture)).toBe(false)

    // 同一按钮移回关闭行可见区域后恢复就绪。
    fixture.setInnerClipOpen(true)
    const restoredClose = closeProofOf(fixture)
    expect(restoredClose.proof.clipped).toBe(false)
    expect(restoredClose.proof.visibleRect).toMatchObject({ x: restoredClose.rect.x, y: restoredClose.rect.y, right: restoredClose.rect.right, bottom: restoredClose.rect.bottom, width: restoredClose.rect.width, height: restoredClose.rect.height })
    expect(restoredClose.proof.hitWithin).toBe(true)
    expect(readyPredicateFor(fixture)).toBe(true)
  })

  it('keeps real clipping when the viewport-fixed panel itself hides its own static close button', () => {
    const readyPredicateFor = (fixture: ReturnType<typeof createFixedOverlayVisibilityDom>) => fixture.execute(`(() => (${runner.buildControlStateVisibleReadyPredicate(runner.CONTROL_STATE_EXPRESSION, 'leftOpen === true', 'left-open')}))()`) as boolean
    const closeProofOf = (fixture: ReturnType<typeof createFixedOverlayVisibilityDom>) => {
      const state = fixture.execute(runner.CONTROL_STATE_EXPRESSION) as { leftOverlayClose: { rect: TestRect; visibilityProof: { visibleRect: TestRect; clipped: boolean; hitWithin: boolean; edgeHitWithin: boolean; fixedClippingContext: boolean; fixedContainingBlock: { className: string } | null; clippingAncestors: Array<{ className: string }> } } | null }
      if (!state.leftOverlayClose) throw new Error('fixture lost its real overlay close control')
      return { state, proof: state.leftOverlayClose.visibilityProof, rect: state.leftOverlayClose.rect }
    }
    const clippingClassTokens = (proof: { clippingAncestors: Array<{ className: string }> }) => proof.clippingAncestors.flatMap(ancestor => ancestor.className.split(/\s+/))

    // 生产结构（AdaptiveWorkspaceShell.vue 关闭行 + adaptive-workspace-shell.scss:313-318）：
    // 面板自身就是 viewport-fixed 且 overflow:hidden 的容器，关闭按钮是它的 static 子节点，
    // 因此面板自己的可见带必须继续裁切该按钮。外层普通内容祖先同样带 overflow:hidden，
    // 但它们不得误裁 viewport-fixed 关闭按钮；面板矩形保持在它们内部，保证就绪只由按钮裁切决定。
    const fixture = createFixedOverlayVisibilityDom({ fixedPanel: true, outerClip: true, panelClipOpen: true })
    const insideBand = closeProofOf(fixture)
    expect(insideBand.proof.fixedClippingContext).toBe(true)
    expect(insideBand.proof.clipped).toBe(false)
    expect(insideBand.proof.visibleRect).toMatchObject({ x: insideBand.rect.x, y: insideBand.rect.y, right: insideBand.rect.right, bottom: insideBand.rect.bottom, width: insideBand.rect.width, height: insideBand.rect.height })
    expect(insideBand.proof.hitWithin).toBe(true)
    expect(insideBand.proof.edgeHitWithin).toBe(true)
    expect(readyPredicateFor(fixture)).toBe(true)

    // 反例：面板可见带收缩到按钮上沿，按钮布局矩形仍为 44x44，且命中替身仍把按钮中心压到按钮本体，
    // 所以就绪只能由裁切计算（visibleRect 零高 + clipped）判否，不允许被替身或命中提前绕过。
    fixture.setPanelClipOpen(false)
    const clippedClose = closeProofOf(fixture)
    const buttonCenter = { x: clippedClose.rect.x + clippedClose.rect.width / 2, y: clippedClose.rect.y + clippedClose.rect.height / 2 }
    expect(fixture.execute(`String(document.elementFromPoint(${buttonCenter.x}, ${buttonCenter.y})?.className || '')`)).toBe('adaptive-workspace-shell__overlay-close')
    expect(clippedClose.rect).toMatchObject({ width: 44, height: 44 })
    // 该状态下面板自身仍是可渲染的就绪输入，因此就绪判否只能来自被裁掉的关闭按钮。
    const panelProbe = (fixture.execute(runner.CONTROL_STATE_EXPRESSION) as { leftPanel: unknown }).leftPanel
    expect(runner.controlProbeRenderable(panelProbe)).toBe(true)
    expect(clippedClose.proof.visibleRect.bottom, JSON.stringify({ rect: clippedClose.rect, panelRect: fixture.panelVisibleRect(), visibleRect: clippedClose.proof.visibleRect, fixedClippingContext: clippedClose.proof.fixedClippingContext, clippingAncestors: clippedClose.proof.clippingAncestors, hitWithin: clippedClose.proof.hitWithin })).toBe(clippedClose.rect.y)
    expect(clippedClose.proof.visibleRect.height).toBe(0)
    expect(clippedClose.proof.clipped, JSON.stringify({ rect: clippedClose.rect, panelRect: fixture.panelVisibleRect(), visibleRect: clippedClose.proof.visibleRect, fixedClippingContext: clippedClose.proof.fixedClippingContext, clippingAncestors: clippedClose.proof.clippingAncestors, hitWithin: clippedClose.proof.hitWithin })).toBe(true)
    expect(clippingClassTokens(clippedClose.proof)).toContain('adaptive-workspace-shell__panel--overlay')
    expect(clippingClassTokens(clippedClose.proof)).not.toContain('grm-desktop-frame__page-content')
    expect(clippedClose.proof.hitWithin).toBe(false)
    expect(runner.controlProbeRenderable(clippedClose.state.leftOverlayClose)).toBe(false)
    expect(readyPredicateFor(fixture)).toBe(false)

    // 同一按钮随面板可见带恢复后重新就绪。
    fixture.setPanelClipOpen(true)
    const restoredClose = closeProofOf(fixture)
    expect(restoredClose.proof.clipped).toBe(false)
    expect(restoredClose.proof.visibleRect).toMatchObject({ x: restoredClose.rect.x, y: restoredClose.rect.y, right: restoredClose.rect.right, bottom: restoredClose.rect.bottom, width: restoredClose.rect.width, height: restoredClose.rect.height })
    expect(restoredClose.proof.hitWithin).toBe(true)
    expect(readyPredicateFor(fixture)).toBe(true)
  })

  it('does not let plain outer overflow clip the viewport-fixed panel itself where the clip geometry overlaps', () => {
    const readyPredicateFor = (fixture: ReturnType<typeof createFixedOverlayVisibilityDom>) => fixture.execute(`(() => (${runner.buildControlStateVisibleReadyPredicate(runner.CONTROL_STATE_EXPRESSION, 'leftOpen === true', 'left-open')}))()`) as boolean
    const panelProofOf = (fixture: ReturnType<typeof createFixedOverlayVisibilityDom>) => {
      const state = fixture.execute(runner.CONTROL_STATE_EXPRESSION) as { leftPanel: { rect: TestRect; visibilityProof: { visibleRect: TestRect; clipped: boolean; hitWithin: boolean; fixedClippingContext: boolean; fixedContainingBlock: { className: string } | null; clippingAncestors: Array<{ className: string }> } } | null }
      if (!state.leftPanel) throw new Error('fixture lost its real left panel')
      return { state, proof: state.leftPanel.visibilityProof, rect: state.leftPanel.rect }
    }
    const clippingClassTokens = (proof: { clippingAncestors: Array<{ className: string }> }) => proof.clippingAncestors.flatMap(ancestor => ancestor.className.split(/\s+/))

    // 生产 SCSS：`.adaptive-workspace-shell__panel--overlay { position: fixed }`(185) 与
    // `.adaptive-workspace-shell--overlay-close-rail .adaptive-workspace-shell__panel--overlay { overflow: hidden }`(313-316)。
    // 面板自身是 fixed、包含块是 viewport；外层普通内容祖先也是 overflow:hidden，且其裁切矩形与面板几何重叠
    // （内容区顶部 178 落在面板 16..884 之内），所以只要祖先 overflow 被错误计入，面板就会被裁到 178 起。
    const fixture = createFixedOverlayVisibilityDom({ fixedPanel: true, outerClip: true, hostOffset: true })
    expect(fixture.panelRect.y).toBeLessThan(fixture.pageRect.y)
    expect(fixture.panelRect.bottom).toBeGreaterThan(fixture.pageRect.y)
    const panel = panelProofOf(fixture)
    expect(panel.proof.fixedContainingBlock).toBeNull()
    expect(panel.proof.visibleRect, JSON.stringify({ rect: panel.rect, pageRect: fixture.pageRect, visibleRect: panel.proof.visibleRect, clipped: panel.proof.clipped, fixedClippingContext: panel.proof.fixedClippingContext, clippingAncestors: panel.proof.clippingAncestors })).toMatchObject({ x: panel.rect.x, y: panel.rect.y, right: panel.rect.right, bottom: panel.rect.bottom, width: panel.rect.width, height: panel.rect.height })
    expect(panel.proof.clipped).toBe(false)
    expect(panel.proof.clippingAncestors).toHaveLength(0)
    expect(clippingClassTokens(panel.proof)).not.toContain('grm-desktop-frame__page-content')
    expect(clippingClassTokens(panel.proof)).not.toContain('adaptive-workspace-shell')
    expect(panel.proof.hitWithin).toBe(true)

    // 外层普通 overflow 同样不得让该 viewport-fixed 浮层的后代失去就绪。
    const closeState = fixture.execute(runner.CONTROL_STATE_EXPRESSION) as { leftOverlayClose: { visibilityProof: { clipped: boolean; hitWithin: boolean } } | null }
    expect(closeState.leftOverlayClose?.visibilityProof).toMatchObject({ clipped: false, hitWithin: true })
    expect(readyPredicateFor(fixture)).toBe(true)
  })

  it('keeps fixed-container clipping for static and absolute descendants while only static descendants are clipped by the inner close row', () => {
    const readyPredicateFor = (fixture: ReturnType<typeof createFixedOverlayVisibilityDom>) => fixture.execute(`(() => (${runner.buildControlStateVisibleReadyPredicate(runner.CONTROL_STATE_EXPRESSION, 'leftOpen === true', 'left-open')}))()`) as boolean
    const closeProofOf = (fixture: ReturnType<typeof createFixedOverlayVisibilityDom>) => {
      const state = fixture.execute(runner.CONTROL_STATE_EXPRESSION) as { leftOverlayClose: { rect: TestRect; visibilityProof: { visibleRect: TestRect; clipped: boolean; hitWithin: boolean; edgeHitWithin: boolean; fixedClippingContext: boolean; clippingAncestors: Array<{ className: string }> } } | null }
      if (!state.leftOverlayClose) throw new Error('fixture lost its real overlay close control')
      return { state, proof: state.leftOverlayClose.visibilityProof, rect: state.leftOverlayClose.rect }
    }
    const clippingClassTokens = (proof: { clippingAncestors: Array<{ className: string }> }) => proof.clippingAncestors.flatMap(ancestor => ancestor.className.split(/\s+/))
    // 命中替身只按布局矩形回答：按钮中心仍压到按钮本体，就绪判否只能来自裁切计算，不能靠预设未命中。
    const expectProbeStillHitsButton = (fixture: ReturnType<typeof createFixedOverlayVisibilityDom>, rect: TestRect, cause: string) => {
      const buttonCenter = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
      expect(fixture.execute(`String(document.elementFromPoint(${buttonCenter.x}, ${buttonCenter.y})?.className || '')`), cause).toBe('adaptive-workspace-shell__overlay-close')
    }
    const expectFullyClippedBy = (fixture: ReturnType<typeof createFixedOverlayVisibilityDom>, clipToken: string, cause: string) => {
      const clipped = closeProofOf(fixture)
      expectProbeStillHitsButton(fixture, clipped.rect, cause)
      expect(clipped.rect, cause).toMatchObject({ width: 44, height: 44 })
      expect(clipped.proof.visibleRect.bottom, JSON.stringify({ cause, rect: clipped.rect, visibleRect: clipped.proof.visibleRect, clipped: clipped.proof.clipped, clippingAncestors: clipped.proof.clippingAncestors, hitWithin: clipped.proof.hitWithin })).toBe(clipped.rect.y)
      expect(clipped.proof.visibleRect.height, cause).toBe(0)
      expect(clipped.proof.clipped, JSON.stringify({ cause, rect: clipped.rect, visibleRect: clipped.proof.visibleRect, clippingAncestors: clipped.proof.clippingAncestors, hitWithin: clipped.proof.hitWithin })).toBe(true)
      expect(clippingClassTokens(clipped.proof), cause).toContain(clipToken)
      expect(clippingClassTokens(clipped.proof), cause).not.toContain('grm-desktop-frame__page-content')
      expect(clippingClassTokens(clipped.proof), cause).not.toContain('adaptive-workspace-shell')
      expect(clipped.proof.hitWithin, cause).toBe(false)
      expect(runner.controlProbeRenderable(clipped.state.leftOverlayClose), cause).toBe(false)
      expect(readyPredicateFor(fixture), cause).toBe(false)
    }

    // 生产结构：fixed 面板(SCSS 185, overflow 313-316) > static 关闭行(SCSS 320) > 关闭按钮。
    // static 后代是普通流内容：面板自身与面板内关闭行的 overflow 都真实裁切它。
    // absolute 后代的包含块是 fixed 面板(CSS2.1 10.1)：只有包含块参与；包含块是 fixed，其裁切者是
    // viewport，所以它上方的普通内容祖先与包含块之间的 static 关闭行都不参与。两种情况都必须保留
    // fixed 面板自身的裁切。
    const staticFixture = createFixedOverlayVisibilityDom({ fixedPanel: true, outerClip: true, hostOffset: true, innerClip: true, innerClipOpen: true, overlayClosePosition: 'static' })
    const staticInsideBand = closeProofOf(staticFixture)
    expect(staticInsideBand.proof.fixedClippingContext, 'static').toBe(true)
    expect(staticInsideBand.proof.clipped, 'static').toBe(false)
    expect(staticInsideBand.proof.visibleRect, 'static').toMatchObject({ x: staticInsideBand.rect.x, y: staticInsideBand.rect.y, right: staticInsideBand.rect.right, bottom: staticInsideBand.rect.bottom, width: staticInsideBand.rect.width, height: staticInsideBand.rect.height })
    expect(staticInsideBand.proof.hitWithin, 'static').toBe(true)
    expect(staticInsideBand.proof.edgeHitWithin, 'static').toBe(true)
    expect(readyPredicateFor(staticFixture), 'static').toBe(true)

    // 2. static 按钮在内部关闭行可见带收缩后被关闭行裁到零高度（面板自身上沿在关闭行之上，不改变结果）。
    staticFixture.setInnerClipOpen(false)
    expectFullyClippedBy(staticFixture, 'adaptive-workspace-shell__overlay-close-row', 'static close control clipped by the inner close row')
    staticFixture.setInnerClipOpen(true)

    // 2. static 按钮同样必须被 fixed 面板自身的可见带裁切。
    staticFixture.setPanelClipOpen(false)
    expectFullyClippedBy(staticFixture, 'adaptive-workspace-shell__panel--overlay', 'static close control clipped by the fixed panel')
    staticFixture.setPanelClipOpen(true)
    const staticRestored = closeProofOf(staticFixture)
    expect(staticRestored.proof.clipped, 'static restored').toBe(false)
    expect(staticRestored.proof.hitWithin, 'static restored').toBe(true)
    expect(readyPredicateFor(staticFixture), 'static restored').toBe(true)

    // 3. absolute 按钮以 fixed 面板为包含块：跳过中间 static 关闭行的 overflow（关闭行几何上仍压着按钮，
    //    但不是它的包含块），按钮保持完整可见、可命中、就绪。
    const absoluteFixture = createFixedOverlayVisibilityDom({ fixedPanel: true, outerClip: true, hostOffset: true, innerClip: true, innerClipOpen: true, overlayClosePosition: 'absolute' })
    const absoluteInsideBand = closeProofOf(absoluteFixture)
    expect(absoluteInsideBand.proof.fixedClippingContext, 'absolute').toBe(true)
    expect(absoluteInsideBand.proof.clipped, 'absolute').toBe(false)
    expect(absoluteInsideBand.proof.visibleRect, 'absolute').toMatchObject({ x: absoluteInsideBand.rect.x, y: absoluteInsideBand.rect.y, right: absoluteInsideBand.rect.right, bottom: absoluteInsideBand.rect.bottom, width: absoluteInsideBand.rect.width, height: absoluteInsideBand.rect.height })
    expect(absoluteInsideBand.proof.hitWithin, 'absolute').toBe(true)
    expect(absoluteInsideBand.proof.edgeHitWithin, 'absolute').toBe(true)
    expect(readyPredicateFor(absoluteFixture), 'absolute').toBe(true)
    absoluteFixture.setInnerClipOpen(false)
    const absoluteRowShrunk = closeProofOf(absoluteFixture)
    // 关闭行可见带只到按钮上沿（几何上整整裁掉按钮），但按钮的包含块是面板，
    // 因此关闭行的 overflow 不参与，只有面板自身计入裁切祖先。
    expect(absoluteRowShrunk.rect, 'absolute row shrunk').toMatchObject({ width: 44, height: 44 })
    expect(absoluteRowShrunk.proof.clipped, JSON.stringify({ rect: absoluteRowShrunk.rect, visibleRect: absoluteRowShrunk.proof.visibleRect, clippingAncestors: absoluteRowShrunk.proof.clippingAncestors, hitWithin: absoluteRowShrunk.proof.hitWithin })).toBe(false)
    expect(absoluteRowShrunk.proof.visibleRect, 'absolute row shrunk').toMatchObject({ x: absoluteRowShrunk.rect.x, y: absoluteRowShrunk.rect.y, right: absoluteRowShrunk.rect.right, bottom: absoluteRowShrunk.rect.bottom, width: absoluteRowShrunk.rect.width, height: absoluteRowShrunk.rect.height })
    expect(clippingClassTokens(absoluteRowShrunk.proof), 'absolute row shrunk').not.toContain('adaptive-workspace-shell__overlay-close-row')
    expect(clippingClassTokens(absoluteRowShrunk.proof), 'absolute row shrunk').toContain('adaptive-workspace-shell__panel--overlay')
    expect(absoluteRowShrunk.proof.hitWithin, 'absolute row shrunk').toBe(true)
    expect(readyPredicateFor(absoluteFixture), 'absolute row shrunk').toBe(true)
    absoluteFixture.setInnerClipOpen(true)

    // 3. absolute 按钮仍必须被 fixed 面板自身的可见带裁切。
    absoluteFixture.setPanelClipOpen(false)
    expectFullyClippedBy(absoluteFixture, 'adaptive-workspace-shell__panel--overlay', 'absolute close control clipped by the fixed panel')
    absoluteFixture.setPanelClipOpen(true)
    const absoluteRestored = closeProofOf(absoluteFixture)
    expect(absoluteRestored.proof.clipped, 'absolute restored').toBe(false)
    expect(absoluteRestored.proof.hitWithin, 'absolute restored').toBe(true)
    expect(readyPredicateFor(absoluteFixture), 'absolute restored').toBe(true)

    // 4. 关闭行一旦自己建立 absolute 包含块（相对定位），absolute 按钮重新受它裁切。
    //    这里用宿主坐标对齐的几何（普通内容祖先不裁切，见第一反例），因此该用例只考察
    //    “包含块是谁”这一条：关闭行成为包含块后，它自己的 overflow 重新参与。
    const positionedRowFixture = createFixedOverlayVisibilityDom({ fixedPanel: true, outerClip: true, innerClip: true, innerClipOpen: true, overlayClosePosition: 'absolute', overlayCloseRowPosition: 'relative' })
    const positionedRowInsideBand = closeProofOf(positionedRowFixture)
    expect(positionedRowInsideBand.proof.clipped, 'positioned row inside band').toBe(false)
    expect(positionedRowInsideBand.proof.visibleRect, 'positioned row inside band').toMatchObject({ x: positionedRowInsideBand.rect.x, y: positionedRowInsideBand.rect.y, right: positionedRowInsideBand.rect.right, bottom: positionedRowInsideBand.rect.bottom, width: positionedRowInsideBand.rect.width, height: positionedRowInsideBand.rect.height })
    expect(positionedRowInsideBand.proof.hitWithin, 'positioned row inside band').toBe(true)
    expect(readyPredicateFor(positionedRowFixture), 'positioned row inside band').toBe(true)
    // 关闭行可见带底边压到按钮中段：关闭行现在是按钮的包含块，因此它的 overflow 重新参与裁切；
    // 按钮仍保留可命中、可见的高度，就绪不应被误判为失败。
    const rowBandBottom = positionedRowInsideBand.rect.y + 12
    positionedRowFixture.setRowBandBottom(rowBandBottom)
    const positionedRowClipped = closeProofOf(positionedRowFixture)
    expectProbeStillHitsButton(positionedRowFixture, positionedRowClipped.rect, 'positioned row clipped by the relative close row')
    expect(positionedRowClipped.proof.visibleRect.bottom, JSON.stringify({ rect: positionedRowClipped.rect, visibleRect: positionedRowClipped.proof.visibleRect, clippingAncestors: positionedRowClipped.proof.clippingAncestors })).toBe(rowBandBottom)
    expect(positionedRowClipped.proof.visibleRect.height, 'positioned row clipped by the relative close row').toBe(12)
    expect(positionedRowClipped.proof.clipped, 'positioned row clipped by the relative close row').toBe(true)
    // 关闭行成为包含块后它自己必须参与裁切；面板是包含块链上的祖先，也同样参与。
    expect(clippingClassTokens(positionedRowClipped.proof), 'positioned row clipped by the relative close row').toContain('adaptive-workspace-shell__overlay-close-row')
    expect(clippingClassTokens(positionedRowClipped.proof), 'positioned row clipped by the relative close row').toContain('adaptive-workspace-shell__panel--overlay')
    expect(positionedRowClipped.proof.hitWithin, 'positioned row clipped by the relative close row').toBe(true)
    expect(runner.controlProbeRenderable(positionedRowClipped.state.leftOverlayClose), 'positioned row clipped by the relative close row').toBe(true)
    expect(readyPredicateFor(positionedRowFixture), 'positioned row clipped by the relative close row').toBe(true)
    // 含包含块的关闭行把可见带收到按钮上沿：absolute 按钮被关闭行完整裁掉，就绪必须判否。
    positionedRowFixture.setRowBandBottom(positionedRowClipped.rect.y)
    const positionedRowFullyClipped = closeProofOf(positionedRowFixture)
    expect(positionedRowFullyClipped.proof.visibleRect.height, 'positioned row fully clipped by the relative close row').toBe(0)
    expect(positionedRowFullyClipped.proof.clipped, 'positioned row fully clipped by the relative close row').toBe(true)
    expect(clippingClassTokens(positionedRowFullyClipped.proof), 'positioned row fully clipped by the relative close row').toContain('adaptive-workspace-shell__overlay-close-row')
    expect(positionedRowFullyClipped.proof.hitWithin, 'positioned row fully clipped by the relative close row').toBe(false)
    expect(runner.controlProbeRenderable(positionedRowFullyClipped.state.leftOverlayClose), 'positioned row fully clipped by the relative close row').toBe(false)
    expect(readyPredicateFor(positionedRowFixture), 'positioned row fully clipped by the relative close row').toBe(false)
    positionedRowFixture.setRowBandBottom(null)
    const positionedRowRestored = closeProofOf(positionedRowFixture)
    expect(positionedRowRestored.proof.clipped, 'positioned row restored').toBe(false)
    expect(positionedRowRestored.proof.hitWithin, 'positioned row restored').toBe(true)
    expect(readyPredicateFor(positionedRowFixture), 'positioned row restored').toBe(true)
  })

  it('keeps the real overlay close control visible when only the overlay panel establishes the fixed containing block', () => {
    // 现场依据：真实 run 7472a121-aac7-43f7-9977-21c08512ed42 的 800 超时末态里，面板与 backdrop 均可见，
    // 关闭按钮真实 44x44、opacity 1、四个边缘采样点全部命中，却被裁成 visibleRect.height=0。
    // 生产 SCSS 给浮层面板 `.adaptive-workspace-shell__panel--overlay` 同时设置 position:fixed、
    // overflow:hidden 与 backdrop-filter: blur(16px) saturate(1.12)；按钮是普通 static 后代，其包含块
    // 就是该浮层面板。浮层之上的普通内容祖先（hostOffset 顶部 178）不裁切 viewport-fixed 浮层，
    // 因此也不得裁切浮层内部的按钮。
    const readyPredicateFor = (fixture: ReturnType<typeof createFixedOverlayVisibilityDom>) => fixture.execute(`(() => (${runner.buildControlStateVisibleReadyPredicate(runner.CONTROL_STATE_EXPRESSION, 'leftOpen === true', 'left-open')}))()`) as boolean
    const closeProofOf = (fixture: ReturnType<typeof createFixedOverlayVisibilityDom>) => {
      const state = fixture.execute(runner.CONTROL_STATE_EXPRESSION) as { leftOverlayClose: { rect: TestRect; visibilityProof: { visibleRect: TestRect; clipped: boolean; hitWithin: boolean; edgeHitWithin: boolean; fixedClippingContext: boolean; fixedContainingBlock: { className: string; backdropFilter: string } | null; clippingAncestors: Array<{ className: string }> } } | null }
      if (!state.leftOverlayClose) throw new Error('fixture lost its real overlay close control')
      return { state, proof: state.leftOverlayClose.visibilityProof, rect: state.leftOverlayClose.rect }
    }
    const clippingClassTokens = (proof: { clippingAncestors: Array<{ className: string }> }) => proof.clippingAncestors.flatMap(ancestor => ancestor.className.split(/\s+/))

    const fixture = createFixedOverlayVisibilityDom({ fixedPanel: true, outerClip: true, hostOffset: true, panelBackdropFilter: true })
    // 与真实 800 同形：按钮整块落在普通内容祖先可见带上沿之上（现场按钮底 80.7 < 内容区顶 92.7）。
    expect(fixture.buttonRect.bottom).toBeLessThan(fixture.pageRect.y)
    const close = closeProofOf(fixture)
    expect(close.proof.fixedClippingContext).toBe(true)
    // 生成表达式原样回读：包含块确实是被测浮层面板自己（来自它的 backdrop-filter）。
    expect(close.proof.fixedContainingBlock?.className).toContain('adaptive-workspace-shell__panel--overlay')
    expect(close.proof.fixedContainingBlock?.backdropFilter).toBe('blur(16px) saturate(1.12)')
    // 修复点：浮层自身建立的包含块不得把浮层外侧的普通 overflow 祖先恢复成裁切者。
    expect(clippingClassTokens(close.proof)).not.toContain('grm-desktop-frame__page-content')
    expect(clippingClassTokens(close.proof)).not.toContain('adaptive-workspace-shell')
    expect(close.rect).toMatchObject({ width: 44, height: 44 })
    expect(close.proof.visibleRect, JSON.stringify({ rect: close.rect, visibleRect: close.proof.visibleRect, clipped: close.proof.clipped, clippingAncestors: close.proof.clippingAncestors, hitWithin: close.proof.hitWithin })).toMatchObject({ x: close.rect.x, y: close.rect.y, right: close.rect.right, bottom: close.rect.bottom, width: close.rect.width, height: close.rect.height })
    expect(close.proof.clipped).toBe(false)
    expect(close.proof.hitWithin).toBe(true)
    expect(close.proof.edgeHitWithin).toBe(true)
    expect(runner.controlProbeRenderable(close.state.leftOverlayClose)).toBe(true)
    expect(readyPredicateFor(fixture)).toBe(true)

    // 浮层内部真实裁切必须保留：面板自身可见带压到按钮上沿时仍整块失败。
    const panelClippedFixture = createFixedOverlayVisibilityDom({ fixedPanel: true, outerClip: true, hostOffset: true, panelBackdropFilter: true })
    panelClippedFixture.setPanelClipOpen(false)
    const clippedByPanel = closeProofOf(panelClippedFixture)
    expect(clippingClassTokens(clippedByPanel.proof)).toContain('adaptive-workspace-shell__panel--overlay')
    expect(clippedByPanel.proof.visibleRect.height).toBe(0)
    expect(clippedByPanel.proof.clipped).toBe(true)
    expect(clippedByPanel.proof.hitWithin).toBe(false)
    expect(runner.controlProbeRenderable(clippedByPanel.state.leftOverlayClose)).toBe(false)
    expect(readyPredicateFor(panelClippedFixture)).toBe(false)

    // 浮层内部关闭行的真实裁切同样保留。
    const rowClippedFixture = createFixedOverlayVisibilityDom({ fixedPanel: true, outerClip: true, hostOffset: true, panelBackdropFilter: true, innerClip: true, innerClipOpen: false })
    const clippedByRow = closeProofOf(rowClippedFixture)
    expect(clippingClassTokens(clippedByRow.proof)).toContain('adaptive-workspace-shell__overlay-close-row')
    expect(clippedByRow.proof.visibleRect.height).toBe(0)
    expect(clippedByRow.proof.hitWithin).toBe(false)
    expect(readyPredicateFor(rowClippedFixture)).toBe(false)

    // 真正位于浮层之上的固定包含块（contain: paint）仍按实际边界裁切，不得被本次修正放过。
    const externalFixture = createFixedOverlayVisibilityDom({ fixedPanel: true, containingBlock: true, outerClip: true, panelBackdropFilter: true })
    const clippedByExternal = closeProofOf(externalFixture)
    expect(clippedByExternal.proof.fixedContainingBlock?.className).toContain('adaptive-workspace-shell')
    expect(clippingClassTokens(clippedByExternal.proof)).toContain('grm-desktop-frame__page-content')
    expect(clippedByExternal.proof.visibleRect.height).toBe(0)
    expect(clippedByExternal.proof.clipped).toBe(true)
    expect(clippedByExternal.proof.hitWithin).toBe(false)
    expect(readyPredicateFor(externalFixture)).toBe(false)
  })

  it('detects the real fixed containing block from the generated expression for combined contain and container-type values', () => {
    // 本用例只执行 wrapper 真实生成的 CONTROL_STATE_EXPRESSION：组合值/strict/container-type
    // 的判定必须来自生成表达式本身，不在测试内复制一份分类器自证。
    const readyPredicateFor = (fixture: ReturnType<typeof createFixedOverlayVisibilityDom>) => fixture.execute(`(() => (${runner.buildControlStateVisibleReadyPredicate(runner.CONTROL_STATE_EXPRESSION, 'leftOpen === true', 'left-open')}))()`) as boolean
    const closeProofOf = (fixture: ReturnType<typeof createFixedOverlayVisibilityDom>) => {
      const state = fixture.execute(runner.CONTROL_STATE_EXPRESSION) as { leftOverlayClose: { rect: TestRect; visibilityProof: { visibleRect: TestRect; clipped: boolean; hitWithin: boolean; edgeHitWithin: boolean; fixedClippingContext: boolean; fixedContainingBlock: { className: string; contain: string; containerType: string } | null; clippingAncestors: Array<{ className: string }> } } | null }
      if (!state.leftOverlayClose) throw new Error('fixture lost its real overlay close control')
      return { state, proof: state.leftOverlayClose.visibilityProof, rect: state.leftOverlayClose.rect }
    }
    // 命中替身只按布局矩形回答：按钮中心仍压到按钮本体，所以就绪判否只能来自生成表达式的裁切计算。
    const expectProbeStillHitsButton = (fixture: ReturnType<typeof createFixedOverlayVisibilityDom>, rect: TestRect) => {
      const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
      expect(fixture.execute(`String(document.elementFromPoint(${center.x}, ${center.y})?.className || '')`)).toBe('adaptive-workspace-shell__overlay-close')
    }

    // 这些真实取值都必须像单值 paint 一样建立 viewport-fixed 包含块，并把固定浮层真实裁掉。
    const variants: Array<{ label: string; style: { containValue: string; containerTypeValue: string } }> = [
      { label: 'contain: paint', style: { containValue: 'paint', containerTypeValue: 'normal' } },
      { label: 'contain: layout paint', style: { containValue: 'layout paint', containerTypeValue: 'normal' } },
      { label: 'contain: strict', style: { containValue: 'strict', containerTypeValue: 'normal' } },
      { label: 'container-type: size', style: { containValue: 'none', containerTypeValue: 'size' } },
      { label: 'container-type: inline-size', style: { containValue: 'none', containerTypeValue: 'inline-size' } },
    ]
    for (const variant of variants) {
      const fixture = createFixedOverlayVisibilityDom({ fixedPanel: true, containingBlock: true, outerClip: true, ...variant.style })
      const clipped = closeProofOf(fixture)
      const cause = `${variant.label} establishes the viewport-fixed containing block`
      expect(clipped.proof.fixedClippingContext, cause).toBe(true)
      expect(clipped.proof.fixedContainingBlock, cause).not.toBeNull()
      expect(clipped.proof.fixedContainingBlock?.className, cause).toContain('adaptive-workspace-shell')
      // 生成表达式原样回读真实计算值，证明判定吃的是完整样式值而不是丢失转义后的伪值。
      expect(clipped.proof.fixedContainingBlock?.contain, cause).toBe(variant.style.containValue)
      expect(clipped.proof.fixedContainingBlock?.containerType, cause).toBe(variant.style.containerTypeValue)
      expectProbeStillHitsButton(fixture, clipped.rect)
      expect(clipped.rect, cause).toMatchObject({ width: 44, height: 44 })
      // 真实裁切结果：内容区顶部 178 落在固定面板 16..884 内，关闭按钮被包含块裁到零高度。
      expect(clipped.proof.visibleRect.height, cause).toBe(0)
      expect(clipped.proof.clipped, JSON.stringify({ cause, rect: clipped.rect, visibleRect: clipped.proof.visibleRect, fixedContainingBlock: clipped.proof.fixedContainingBlock, clippingAncestors: clipped.proof.clippingAncestors })).toBe(true)
      expect(clipped.proof.hitWithin, cause).toBe(false)
      expect(runner.controlProbeRenderable(clipped.state.leftOverlayClose), cause).toBe(false)
      expect(readyPredicateFor(fixture), cause).toBe(false)
    }

    // 负向对照：同一几何、同一 overflow 祖先，但不建立包含块时不得裁切固定浮层，
    // 说明上面的判否确实由 contain/container-type 的包含块语义驱动。
    const noContainingBlock = createFixedOverlayVisibilityDom({ fixedPanel: true, containingBlock: true, outerClip: true, containValue: 'none', containerTypeValue: 'normal' })
    const unclipped = closeProofOf(noContainingBlock)
    expect(unclipped.proof.fixedContainingBlock).toBeNull()
    expect(unclipped.proof.clipped).toBe(false)
    expect(unclipped.proof.hitWithin).toBe(true)
    expect(readyPredicateFor(noContainingBlock)).toBe(true)
  })

  it('accepts the recorded real run geometry that the old clipping model rejected', () => {
    // 来自真实 run a10f30ea 的 controls[1].defaultState：面板 viewport-fixed 于 (16,24,352,868)，
    // 关闭行 (296,44.6667,44,44) 已被真实物理点击命中；旧模型把它裁成 (296,92.6667,44,0)。
    const recordedState = {
      leftOpen: true,
      rightOpen: false,
      rightPanel: null,
      detailVisible: false,
      viewport: { width: 800, height: 900 },
      backdrop: null,
      leftPanel: snapshot({ rect: rect(16, 24, 352, 868), opacity: 1, visibilityProof: { ...snapshot().visibilityProof, visibleRect: rect(16, 24, 352, 868), clipped: false, hitWithin: true, edgeHitWithin: true } }),
      leftOverlayClose: snapshot({ rect: rect(296, 44.66666793823242, 44, 44), opacity: 1, visibilityProof: { ...snapshot().visibilityProof, visibleRect: rect(296, 44.66666793823242, 44, 44), clipped: false, hitWithin: true, edgeHitWithin: true } }),
    }
    // 记录的真实末态用受控状态表达式逐字传给生成谓词，不使用任何字符串替换，也不读全局状态。
    const evaluate = (state: unknown) => {
      const predicate = runner.buildControlStateVisibleReadyPredicate(JSON.stringify(state), 'leftOpen === true', 'left-open')
      expect(predicate).toContain(JSON.stringify(state))
      return new Function(`return (${predicate})`)() as boolean
    }
    // 面板进入动画首帧（opacity 0）仍必须不通过。
    expect(evaluate({ ...recordedState, leftPanel: { ...recordedState.leftPanel, opacity: 0 } })).toBe(false)
    expect(evaluate(recordedState)).toBe(true)
  })

  it('waits on the generated real DOM panel visibility before returning an opened control state', async () => {
    const fixture = createControlVisibleReadinessDom({ panelOpacity: 0 })
    const readyPredicate = runner.buildControlStateVisibleReadyPredicate(runner.CONTROL_STATE_EXPRESSION, 'leftOpen === true', 'left-open')
    const opacityZeroState = fixture.execute(runner.CONTROL_STATE_EXPRESSION) as { leftOpen: boolean; leftPanel: { opacity: number; visibilityProof: { hitWithin: boolean } } }
    expect(opacityZeroState).toMatchObject({ leftOpen: true, leftPanel: { opacity: 0, visibilityProof: { hitWithin: true } } })
    expect(fixture.execute(readyPredicate)).toBe(false)

    fixture.setPanelOpacity(1)
    expect(fixture.execute(readyPredicate)).toBe(true)

    fixture.setPanelVisibility('hidden')
    expect(fixture.execute(readyPredicate)).toBe(false)
    fixture.setPanelVisibility('visible')
    fixture.setLeftOpen(false)
    expect(fixture.execute(readyPredicate)).toBe(false)

    fixture.setLeftOpen(true)
    let evaluateCalls = 0
    const waits: Array<{ expression: string; label: string; timeout: number }> = []
    const cdp = {
      evaluate: async (expression: string) => { evaluateCalls += 1; return fixture.execute(expression) },
    }
    const fakeRunner = {
      waitForDomState: async (_cdp: unknown, expression: string, label: string, timeout: number) => {
        waits.push({ expression, label, timeout })
        expect(fixture.execute(expression)).toBe(false)
        fixture.setPanelOpacity(1)
        expect(fixture.execute(expression)).toBe(true)
      },
    }
    fixture.setPanelOpacity(0)
    const readyState = await runner.waitForControlState(cdp, fakeRunner, 'leftOpen === true', 'left panel visible readiness', 'left-open')
    expect(readyState.leftPanel).toMatchObject({ opacity: 1 })
    expect(evaluateCalls).toBe(1)
    expect(waits).toHaveLength(1)
    expect(waits[0]).toMatchObject({ label: 'left panel visible readiness', timeout: 12000 })

    const firstError = new Error('left panel remained invisible')
    const failedFixture = createControlVisibleReadinessDom({ panelOpacity: 0 })
    let failedEvaluateCalls = 0
    const failedCdp = { evaluate: async (expression: string) => { failedEvaluateCalls += 1; return failedFixture.execute(expression) } }
    const failedRunner = { waitForDomState: async () => { throw firstError } }
    await expect(runner.waitForControlState(failedCdp, failedRunner, 'leftOpen === true', 'left panel visible failure', 'left-open')).rejects.toBe(firstError)
    // 恰好一次只读 CDP 末态采集：诊断不重试、不追加第二次读取。
    expect(failedEvaluateCalls).toBe(1)
    const directDiagnostic = (firstError as RuntimeError).controlStateDiagnostic
    expect(directDiagnostic).toMatchObject({ stage: 'control-state-timeout-final-state', status: 'CAPTURED', side: 'left', transition: 'left-open', originalExpression: 'leftOpen === true', label: 'left panel visible failure' })
    expect(String(directDiagnostic?.originalError)).toContain('left panel remained invisible')
  })

  it('reports the real close-control, panel, and backdrop conditions of the timeout final state through the shared readiness predicate', () => {
    // 真实生成的诊断谓词与就绪谓词共用同一份生成体：把调用方传入的状态表达式（这里是与真实
    // CONTROL_STATE_EXPRESSION 同一几何的受控状态）逐字放进谓词后直接执行，不在测试里再写
    // 一套可见性分类器，也不用任何字符串替换掩盖实参。
    const stateExpressionFor = (state: unknown) => JSON.stringify(state)
    const diagnosticFor = (state: unknown, expression: string, transition: string, label: string) => {
      const diagnosticPredicate = runner.buildControlStateDiagnosticPredicate(stateExpressionFor(state), expression, transition, { label })
      return new Function(`return (${diagnosticPredicate})`)() as ControlStateDiagnostic
    }
    const readyFor = (state: unknown, expression: string, transition: string) => {
      const readyPredicate = runner.buildControlStateVisibleReadyPredicate(stateExpressionFor(state), expression, transition)
      return new Function(`return (${readyPredicate})`)() as boolean
    }
    const invisiblePanelState = {
      viewport: { width: 800, height: 900 },
      leftOpen: true,
      backdrop: null,
      leftPanel: snapshot({ opacity: 0 }),
      leftOverlayClose: snapshot({ rect: rect(296, 44.6667, 44, 44) }),
      leftToggle: snapshot(),
    }
    const invisiblePanel = diagnosticFor(invisiblePanelState, 'leftOpen === true', 'left-open', 'left panel normalize open 800')
    expect(invisiblePanel.status).toBe('CAPTURED')
    expect(invisiblePanel).toMatchObject({ side: 'left', transition: 'left-open', label: 'left panel normalize open 800', originalExpression: 'leftOpen === true' })
    expect(invisiblePanel.primaryConditionHolds).toBe(true)
    expect(invisiblePanel.primaryConditionStatus).toBe('true')
    expect(invisiblePanel.closeControlReady).toBe(true)
    expect(invisiblePanel.closeControlSource).toBe('leftOverlayClose')
    expect(invisiblePanel.closeControlPresent).toBe(true)
    // 确实采集到面板但不可见 -> false（不是 unknown）。
    expect(invisiblePanel.panelVisible).toBe(false)
    expect(invisiblePanel.panelVisibleStatus).toBe('false')
    expect(invisiblePanel.panelSource).toBe('leftPanel')
    expect(invisiblePanel.backdropReady).toBe(true)
    expect(invisiblePanel.backdropReadyStatus).toBe('true')
    expect(invisiblePanel.backdropSource).toBe('backdrop')
    expect(invisiblePanel.readyOverall).toBe(false)
    // 同一份共享体生成的就绪谓词与诊断结果一致：诊断不得成为第二套判断。
    expect(readyFor(invisiblePanelState, 'leftOpen === true', 'left-open')).toBe(false)
    // 只保留一份 controlState 末态：诊断不再另存 panel/backdrop 对象副本，来源只用字符串标记。
    expect(hasOwn(invisiblePanel, 'controlState')).toBe(true)
    expect(hasOwn(invisiblePanel, 'panel')).toBe(false)
    expect(hasOwn(invisiblePanel, 'backdrop')).toBe(false)
    expect(invisiblePanel.controlState?.leftPanel?.opacity).toBe(0)
    expect(invisiblePanel.conditionRules?.panelVisible).toContain('visibilityOf')

    // 控件未采集（undefined/键不存在）必须是 unknown，不猜 false。
    const absentControl = diagnosticFor({
      viewport: { width: 800, height: 900 },
      leftOpen: true,
      backdrop: null,
      leftPanel: snapshot(),
    }, 'leftOpen === true', 'left-open', 'absent close control')
    expect(absentControl.status).toBe('CAPTURED')
    expect(absentControl.closeControlReady).toBeNull()
    expect(absentControl.closeControlReadyStatus).toBe('unknown')
    expect(absentControl.closeControlPresent).toBe(false)
    // 真实运行时不会缺键：两个关闭入口都不存在时来源必须是 unknown，而不是猜一个 selector。
    expect(absentControl.closeControlSource).toBe('unknown')
    expect(absentControl.panelVisible).toBe(true)
    expect(absentControl.readyOverall).toBe(false)

    // 未采集的面板是 unknown（没有 leftPanel 键），显式 null 面板同属“缺失/未渲染”，也是 unknown；
    // 二者都由成功门槛判 false，但诊断不得把它们写成 false，状态串也不能是字符串 "null"。
    const missingPanel = diagnosticFor({ viewport: { width: 800, height: 900 }, leftOpen: true, backdrop: null, leftOverlayClose: snapshot() }, 'leftOpen === true', 'left-open', 'missing panel snapshot')
    expect(missingPanel.status).toBe('CAPTURED')
    expect(hasOwn(missingPanel, 'panel')).toBe(false)
    expect(missingPanel.panelVisible).toBeNull()
    expect(missingPanel.panelVisibleStatus).toBe('unknown')
    expect(missingPanel.panelVisibleStatus).not.toBe('null')
    // 来源标记按“是否采集到该键”记录：没有 leftPanel 键就是 unknown，不猜一个来源。
    expect(missingPanel.panelSource).toBe('unknown')
    expect(missingPanel.backdropReady).toBe(true)
    expect(missingPanel.readyOverall).toBe(false)
    const nullPanel = diagnosticFor({ viewport: { width: 800, height: 900 }, leftOpen: false, backdrop: null, leftPanel: null, leftOverlayClose: snapshot() }, 'leftOpen === false', 'left-open', 'explicit null panel')
    expect(nullPanel.status).toBe('CAPTURED')
    expect(nullPanel.panelVisible).toBeNull()
    expect(nullPanel.panelVisibleStatus).toBe('unknown')
    expect(nullPanel.panelVisibleStatus).not.toBe('null')
    expect(nullPanel.panelSource).toBe('leftPanel')
    expect(nullPanel.primaryConditionHolds).toBe(true)
    expect(nullPanel.readyOverall).toBe(false)
    expect(readyFor({ viewport: { width: 800, height: 900 }, leftOpen: false, backdrop: null, leftPanel: null, leftOverlayClose: snapshot() }, 'leftOpen === false', 'left-open')).toBe(false)

    // left-open 的 backdrop 四项：缺失 -> unknown 且成功门槛 false；显式 null（无需遮罩）保持原成功语义 true；
    // 可见 -> true；采集到但不可见 -> false。旧 144AF9 语义是“backdropReady !== false”，缺失时也会通过，
    // 本批显式收紧为 unknown 不得放宽原成功门槛。
    const missingBackdrop = diagnosticFor({ viewport: { width: 800, height: 900 }, leftOpen: true, leftPanel: snapshot(), leftOverlayClose: snapshot() }, 'leftOpen === true', 'left-open', 'missing backdrop snapshot')
    expect(missingBackdrop.backdropReady).toBeNull()
    expect(missingBackdrop.backdropReadyStatus).toBe('unknown')
    expect(missingBackdrop.backdropReadyStatus).not.toBe('null')
    expect(missingBackdrop.backdropSource).toBe('unknown')
    expect(missingBackdrop.panelVisible).toBe(true)
    expect(missingBackdrop.readyOverall).toBe(false)
    expect(readyFor({ viewport: { width: 800, height: 900 }, leftOpen: true, leftPanel: snapshot(), leftOverlayClose: snapshot() }, 'leftOpen === true', 'left-open')).toBe(false)
    const nullBackdrop = diagnosticFor({ viewport: { width: 800, height: 900 }, leftOpen: true, backdrop: null, leftPanel: snapshot(), leftOverlayClose: snapshot() }, 'leftOpen === true', 'left-open', 'explicit null backdrop')
    expect(nullBackdrop.backdropReady).toBe(true)
    expect(nullBackdrop.backdropReadyStatus).toBe('true')
    expect(nullBackdrop.backdropSource).toBe('backdrop')
    expect(nullBackdrop.readyOverall).toBe(true)
    expect(readyFor({ viewport: { width: 800, height: 900 }, leftOpen: true, backdrop: null, leftPanel: snapshot(), leftOverlayClose: snapshot() }, 'leftOpen === true', 'left-open')).toBe(true)
    const visibleBackdrop = diagnosticFor({ viewport: { width: 800, height: 900 }, leftOpen: true, backdrop: snapshot(), leftPanel: snapshot(), leftOverlayClose: snapshot() }, 'leftOpen === true', 'left-open', 'visible backdrop')
    expect(visibleBackdrop.backdropReady).toBe(true)
    expect(visibleBackdrop.backdropReadyStatus).toBe('true')
    expect(visibleBackdrop.readyOverall).toBe(true)
    const invisibleBackdrop = diagnosticFor({ viewport: { width: 800, height: 900 }, leftOpen: true, backdrop: snapshot({ opacity: 0 }), leftPanel: snapshot(), leftOverlayClose: snapshot() }, 'leftOpen === true', 'left-open', 'invisible backdrop')
    expect(invisibleBackdrop.backdropReady).toBe(false)
    expect(invisibleBackdrop.backdropReadyStatus).toBe('false')
    expect(invisibleBackdrop.backdropSource).toBe('backdrop')
    expect(invisibleBackdrop.panelVisible).toBe(true)
    expect(invisibleBackdrop.readyOverall).toBe(false)

    const rightOpen = diagnosticFor({
      viewport: { width: 800, height: 900 },
      rightOpen: true,
      rightPanel: snapshot(),
      rightOverlayClose: snapshot(),
    }, 'rightOpen === true', 'right-open', 'right panel open')
    expect(rightOpen).toMatchObject({ side: 'right', transition: 'right-open', closeControlReady: true, closeControlSource: 'rightOverlayClose', panelVisible: true, panelSource: 'rightPanel', backdropReady: true, primaryConditionHolds: true })
    expect(rightOpen.readyOverall).toBe(true)

    // 已经失败的 original expression 会被如实记录，不是被诊断自动放行。
    const alreadyFalse = diagnosticFor({
      viewport: { width: 800, height: 900 },
      leftOpen: false,
      backdrop: null,
      leftPanel: snapshot(),
      leftOverlayClose: snapshot(),
    }, 'leftOpen === true', 'left-open', 'not open')
    expect(alreadyFalse.primaryConditionHolds).toBe(false)
    expect(alreadyFalse.primaryConditionStatus).toBe('false')
    expect(alreadyFalse.readyOverall).toBe(false)
    expect(readyFor({ viewport: { width: 800, height: 900 }, leftOpen: false, backdrop: null, leftPanel: snapshot(), leftOverlayClose: snapshot() }, 'leftOpen === true', 'left-open')).toBe(false)
  })
  it('keeps the old 144AF9 success semantics for the four backdrop states while diagnosing unknown', () => {
    // 旧 144AF9 成功谓词里的 backdrop 条件是 spec.visible ? visible(b, viewport) : (spec.undefined ? true : false)，
    // 组合门槛是 backdropReady !== false。按当时的 spec 生成逻辑（!b -> {visible:false, undefined:true}），
    // 旧真值表为：缺失 -> true，显式 null（无 backdrop）-> false，可见 -> 几何判定，不可见 -> false。
    // 本批按 r3 要求把“缺失”收紧为 unknown（成功门槛 false，不放宽），显式 null（无需遮罩）保持原成功语义 true；
    // 下面四项逐一断言新结果，并在缺失/显式 null 两项上显式对照旧真值表，说明这是有意收紧而不是放宽。
    const legacyTruthTable = { missing: true, explicitNull: false, visible: true, invisible: false }
    const invisibleBackdropSnapshot = snapshot({ opacity: 0 })
    const cases: Array<{ name: string; snapshot: unknown; expectedNew: boolean; expectedHistory: boolean; legacyKey: keyof typeof legacyTruthTable }> = [
      { name: 'missing', snapshot: undefined, expectedNew: false, expectedHistory: legacyTruthTable.missing, legacyKey: 'missing' },
      { name: 'explicitNull', snapshot: null, expectedNew: true, expectedHistory: legacyTruthTable.explicitNull, legacyKey: 'explicitNull' },
      { name: 'visible', snapshot: snapshot(), expectedNew: true, expectedHistory: legacyTruthTable.visible, legacyKey: 'visible' },
      { name: 'invisible', snapshot: invisibleBackdropSnapshot, expectedNew: false, expectedHistory: legacyTruthTable.invisible, legacyKey: 'invisible' },
    ]
    const stateFor = (value: unknown, side: 'left-open' | 'right-open') => {
      const shared = side === 'left-open'
        ? { viewport: { width: 800, height: 900 }, leftOpen: true, leftPanel: snapshot(), leftOverlayClose: snapshot(), leftToggle: snapshot() }
        : { viewport: { width: 800, height: 900 }, rightOpen: true, rightPanel: snapshot(), rightOverlayClose: snapshot() }
      if (value === undefined) return `{ ${side === 'left-open' ? 'viewport: { width: 800, height: 900 }, leftOpen: true' : 'viewport: { width: 800, height: 900 }, rightOpen: true'}, ${side === 'left-open' ? `leftPanel: ${JSON.stringify(snapshot())}, leftOverlayClose: ${JSON.stringify(snapshot())}, leftToggle: ${JSON.stringify(snapshot())}` : `rightPanel: ${JSON.stringify(snapshot())}, rightOverlayClose: ${JSON.stringify(snapshot())}`} }`
      return JSON.stringify({ ...shared, backdrop: value })
    }
    for (const item of cases) {
      const expression = 'leftOpen === true'
      const stateExpression = stateFor(item.snapshot, 'left-open')
      const ready = new Function(`return (${runner.buildControlStateVisibleReadyPredicate(stateExpression, expression, 'left-open')})`)() as boolean
      const diagnostic = new Function(`return (${runner.buildControlStateDiagnosticPredicate(stateExpression, expression, 'left-open', { label: 'backdrop parity' })})`)() as ControlStateDiagnostic
      expect(ready).toBe(item.expectedNew)
      expect(diagnostic.readyOverall).toBe(item.expectedNew)
      if (item.legacyKey === 'missing') {
        // 未采集：诊断 unknown（不猜 false），成功门槛按缺失判 false；旧语义在缺失时也会通过，本批有意收紧。
        expect(diagnostic.backdropReady).toBeNull()
        expect(diagnostic.backdropReadyStatus).toBe('unknown')
        expect(diagnostic.backdropReadyStatus).not.toBe('null')
        expect(diagnostic.backdropSource).toBe('unknown')
        expect(item.expectedHistory).toBe(true)
        expect(diagnostic.backdropReady).not.toBe(item.expectedHistory)
      } else if (item.legacyKey === 'explicitNull') {
        // 显式 null：无需遮罩，保持原成功语义 true（旧组合门槛的 backdropReady !== false 同样通过）。
        expect(diagnostic.backdropReady).toBe(true)
        expect(diagnostic.backdropReadyStatus).toBe('true')
        expect(diagnostic.backdropSource).toBe('backdrop')
      } else {
        expect(diagnostic.backdropReady).toBe(item.expectedNew)
        expect(diagnostic.backdropReadyStatus).toBe(String(item.expectedNew))
        expect(diagnostic.backdropSource).toBe('backdrop')
        expect(diagnostic.backdropReady).toBe(item.expectedHistory)
      }
    }
    // right-open：backdrop 条件恒真，四项都不改变就绪结果（诊断也报 true）。
    for (const item of cases) {
      const stateExpression = stateFor(item.snapshot, 'right-open')
      expect(new Function(`return (${runner.buildControlStateVisibleReadyPredicate(stateExpression, 'rightOpen === true', 'right-open')})`)()).toBe(true)
      const diagnostic = new Function(`return (${runner.buildControlStateDiagnosticPredicate(stateExpression, 'rightOpen === true', 'right-open', { label: 'backdrop parity right' })})`)() as ControlStateDiagnostic
      expect(diagnostic.backdropReady).toBe(true)
      expect(diagnostic.readyOverall).toBe(true)
    }
  })
  it('uses each caller-supplied state expression instead of ignoring the argument', () => {
    // 回归：buildControlStateVisibleReadyPredicate / buildControlStateDiagnosticPredicate 必须使用
    // 传入的状态表达式。两个不同的受控状态表达式生成不同文本、以不同结果执行；SENTINEL 只用于
    // 证明文本逐字包含实参，不用于执行（SENTINEL 本身不可执行）。
    const leftSentinel = 'SENTINEL_STATE_EXPRESSION'
    const missingSentinel = runner.buildControlStateVisibleReadyPredicate(leftSentinel, 'leftOpen === true', 'left-open')
    const missingSentinelDiagnostic = runner.buildControlStateDiagnosticPredicate(leftSentinel, 'leftOpen === true', 'left-open', { label: 'sentinel' })
    expect(missingSentinel).toContain(leftSentinel)
    expect(missingSentinelDiagnostic).toContain(leftSentinel)
    // 状态表达式在整个生成文本里只出现一次（既做条件判断也做末态快照，但只读一次）。
    expect(missingSentinelDiagnostic.split(leftSentinel)).toHaveLength(2)

    const runningState = { viewport: { width: 800, height: 900 }, leftOpen: true, backdrop: null, leftPanel: snapshot(), leftToggle: snapshot() }
    const closedState = { viewport: { width: 800, height: 900 }, leftOpen: false, backdrop: null, leftPanel: snapshot(), leftToggle: snapshot() }
    const openExpression = JSON.stringify(runningState)
    const closedExpression = JSON.stringify(closedState)
    expect(openExpression).not.toBe(closedExpression)

    const readyWithState = (stateExpression: string) => new Function(`return (${runner.buildControlStateVisibleReadyPredicate(stateExpression, 'leftOpen === true', 'left-open')})`)() as boolean
    const diagnosticWithState = (stateExpression: string) => new Function(`return (${runner.buildControlStateDiagnosticPredicate(stateExpression, 'leftOpen === true', 'left-open', { label: 'runtime' })})`)() as ControlStateDiagnostic
    const openPredicate = runner.buildControlStateVisibleReadyPredicate(openExpression, 'leftOpen === true', 'left-open')
    const closedPredicate = runner.buildControlStateVisibleReadyPredicate(closedExpression, 'leftOpen === true', 'left-open')
    expect(openPredicate).toContain(openExpression)
    expect(closedPredicate).toContain(closedExpression)
    expect(openPredicate).not.toBe(closedPredicate)
    expect(readyWithState(openExpression)).toBe(true)
    expect(readyWithState(closedExpression)).toBe(false)
    const openDiagnostic = diagnosticWithState(openExpression)
    const closedDiagnostic = diagnosticWithState(closedExpression)
    // 打开态：四个条件全部求值，诊断值与就绪谓词一致。
    expect(openDiagnostic).toMatchObject({ status: 'CAPTURED', primaryConditionHolds: true, closeControlReady: true, closeControlSource: 'leftToggle', closeControlPresent: true, panelVisible: true, backdropReady: true, readyOverall: true })
    // 关闭态：原成功路径短路，primary 为假 -> 不再主动求值面板/backdrop，也没有第二份判断。
    expect(closedDiagnostic).toMatchObject({ status: 'CAPTURED', primaryConditionHolds: false, readyOverall: false })
    expect(closedDiagnostic.readyOverall).toBe(readyWithState(closedExpression))
    expect(openDiagnostic.readyOverall).toBe(readyWithState(openExpression))
    expect((openDiagnostic.conditions || []).map(condition => condition.key)).toEqual(['primaryConditionHolds', 'closeControlReady', 'panelVisible', 'backdropReady'])
    // 关闭态：诊断仍逐条件求值（每个条件都要有实际结果），而原成功路径在 primary 门槛即短路；
    // 两者用的是同一份 reads 规则与同一个状态对象。
    expect((closedDiagnostic.conditions || []).map(condition => condition.key)).toEqual(['primaryConditionHolds', 'closeControlReady', 'panelVisible', 'backdropReady'])
    expect((closedDiagnostic.conditions || [])[0].value).toBe(false)
    // 诊断逐条件读到的值就是同一份生成体返回的条件值，不是测试侧另算的。
    expect(openDiagnostic.conditions?.[0].value).toBe(openDiagnostic.primaryConditionHolds)
    expect(openDiagnostic.conditions?.[1].value).toBe(openDiagnostic.closeControlReady)
    expect(openDiagnostic.conditions?.[2].value).toBe(openDiagnostic.panelVisible)
    expect(openDiagnostic.conditions?.[3].value).toBe(openDiagnostic.backdropReady)
  })

  it('reads the control state once, derives conditions and snapshots from that read, and keeps the original short-circuit', () => {
    // 用受控 Proxy 计数每一次属性读取：诊断与就绪谓词对每个快照键都只读一次；
    // 面板/backdrop 是“访问时才求值”的受控 getter，因此还能证明原成功路径的短路：
    // primaryConditionHolds 为假时成功路径完全不访问 panel/backdrop。
    const controlStateReads = { panel: 0, backdrop: 0, overlay: 0, toggle: 0 }
    const controlledStateExpression = (leftOpen: boolean) => `(() => {
      const snapshot = ${JSON.stringify(snapshot())}
      return {
        viewport: { width: 800, height: 900 },
        leftOpen: ${leftOpen},
        backdrop: null,
        get leftPanel() { globalThis.__cteReads.panel += 1; return snapshot },
        get leftOverlayClose() { globalThis.__cteReads.overlay += 1; return snapshot },
        get leftToggle() { globalThis.__cteReads.toggle += 1; return snapshot },
      }
    })()`
    const scoped = globalThis as unknown as { __cteReads?: typeof controlStateReads }
    scoped.__cteReads = controlStateReads
    const reset = () => { controlStateReads.panel = 0; controlStateReads.backdrop = 0; controlStateReads.overlay = 0; controlStateReads.toggle = 0 }
    try {
      reset()
      const openDiagnostic = new Function(`return (${runner.buildControlStateDiagnosticPredicate(controlledStateExpression(true), 'leftOpen === true', 'left-open', { label: 'single read' })})`)() as ControlStateDiagnostic
      expect(openDiagnostic.status).toBe('CAPTURED')
      expect(openDiagnostic.panelVisible).toBe(true)
      expect(openDiagnostic.readyOverall).toBe(true)
      // 面板快照在整次求值中恰好读取一次：面板条件与末态快照来自同一个对象、同一次读取。
      // 关闭入口的来源标记会按 overlay/toggle 两条选择路径复用同一次读出的快照，因此只断言它确实读过。
      expect(controlStateReads.panel).toBe(1)
      expect(controlStateReads.backdrop).toBe(0)
      expect(controlStateReads.overlay).toBeGreaterThan(0)

      reset()
      const openReady = new Function(`return (${runner.buildControlStateVisibleReadyPredicate(controlledStateExpression(true), 'leftOpen === true', 'left-open')})`)() as boolean
      expect(openReady).toBe(true)
      expect(controlStateReads.panel).toBe(1)
      expect(controlStateReads.backdrop).toBe(0)
      expect(openReady).toBe(openDiagnostic.readyOverall)

      // 原成功路径的短路：primary 为假时成功路径不继续访问 panel/backdrop/关闭入口。
      reset()
      const closedReady = new Function(`return (${runner.buildControlStateVisibleReadyPredicate(controlledStateExpression(false), 'leftOpen === true', 'left-open')})`)() as boolean
      expect(closedReady).toBe(false)
      // 每个快照键的访问次数都是 0：短路发生在任何关闭入口/面板/backdrop 读取之前。
      expect(controlStateReads).toEqual({ panel: 0, backdrop: 0, overlay: 0, toggle: 0 })

      // 诊断路径可以主动逐条件求值以便取证，用的仍是同一条规则与同一个对象。
      reset()
      const closedDiagnostic = new Function(`return (${runner.buildControlStateDiagnosticPredicate(controlledStateExpression(false), 'leftOpen === true', 'left-open', { label: 'short circuit' })})`)() as ControlStateDiagnostic
      expect(closedDiagnostic.status).toBe('CAPTURED')
      expect(closedDiagnostic.primaryConditionHolds).toBe(false)
      expect(closedDiagnostic.panelVisible).toBe(true)
      expect(closedDiagnostic.readyOverall).toBe(false)
      expect(controlStateReads.panel).toBe(1)
      expect(controlStateReads.backdrop).toBe(0)
    } finally {
      delete scoped.__cteReads
    }

    // 成功路径的短路顺序由生成文本本身保证：primary 门槛在关闭入口/面板/backdrop 读取之前。
    const successBody = runner.controlStatePredicateBody(runner.CONTROL_STATE_EXPRESSION, 'leftOpen === true', 'left', 'success') as string
    const primaryIndex = successBody.indexOf('const primaryConditionHolds = ')
    expect(primaryIndex).toBeGreaterThan(-1)
    expect(successBody.indexOf('if (primaryConditionHolds !== true) return record')).toBeGreaterThan(primaryIndex)
    expect(successBody.indexOf('collectedWindowOf(ControlStateKeys, ControlState, "leftOverlayClose")')).toBeGreaterThan(successBody.indexOf('if (primaryConditionHolds !== true) return record'))
    expect(successBody.indexOf('collectedWindowOf(ControlStateKeys, ControlState, "leftPanel")')).toBeGreaterThan(successBody.indexOf('if (primaryConditionHolds !== true) return record'))
    // 诊断路径不按成功顺序短路（每个条件都要有实际结果），但两条路径共用同一份条件文本。
    const diagnosticBody = runner.controlStatePredicateBody(runner.CONTROL_STATE_EXPRESSION, 'leftOpen === true', 'left', 'diagnostic') as string
    expect(diagnosticBody).not.toContain('if (primaryConditionHolds !== true) return record')
    // 组合规则只有一份：诊断体的 ready 仍用成功路径的同一表达式。
    expect(diagnosticBody).toContain('backdropReady !== false')
  })
  it('writes the timeout final state into the control run result and leaves the success path unchanged', async () => {
    const evidence = { controls: [], controlStateDiagnostics: [] as ControlStateDiagnostic[] }
    const control: Record<string, unknown> = { id: 'resource-library-controls-800' }
    const fixture = createControlVisibleReadinessDom({ panelOpacity: 0 })
    const waits: Array<{ expression: string; label: string; timeout: number }> = []
    let evaluateCalls = 0
    const cdp = { evaluate: async (expression: string) => { evaluateCalls += 1; return fixture.execute(expression) } }
    const fakeRunner = { waitForDomState: async (_cdp: unknown, _expression: string, _label: string, timeout: number) => { waits.push({ expression: _expression, label: _label, timeout }); throw new Error('timeout waiting for DOM state: left panel normalize open 800') } }
    await expect(runner.captureControlStateDiagnosticForControl(cdp, fakeRunner, { expression: 'leftOpen === true', label: 'left panel normalize open 800', transition: 'left-open', control, evidence, recorder: null })).rejects.toThrow('timeout waiting for DOM state: left panel normalize open 800')
    expect(waits).toHaveLength(1)
    expect(waits[0]).toMatchObject({ label: 'left panel normalize open 800', timeout: 12000 })
    // 恰好一次只读末态采集：失败后不重试、不追加第二次读取。
    expect(evaluateCalls).toBe(1)
    const record = control.finalStateDiagnostic as ControlStateDiagnostic
    expect(record).toMatchObject({ stage: 'control-state-timeout-final-state', status: 'CAPTURED', label: 'left panel normalize open 800', side: 'left', transition: 'left-open', originalExpression: 'leftOpen === true', closeControlReady: true, panelVisible: false, backdropReady: true, readyOverall: false })
    expect(String(record.originalError)).toContain('left panel normalize open 800')
    expect(record.controlState?.leftOpen).toBe(true)
    expect(record.panelSource).toBe('leftPanel')
    // 只保留一份末态快照：面板状态从 controlState 读取，诊断不再另存 panel 对象副本。
    expect(record.controlState?.leftPanel?.opacity).toBe(0)
    expect(record.backdropSource).toBe('backdrop')
    expect(record.closeControlSource).toBe('leftOverlayClose')
    expect(record.primaryConditionHolds).toBe(true)
    expect(record.primaryConditionStatus).toBe('true')
    expect(evidence.controlStateDiagnostics).toEqual([record])
    expect(evidence.controlStateDiagnostics[0]).toBe(control.finalStateDiagnostic)
    expect(JSON.parse(JSON.stringify(record))).toMatchObject({ status: 'CAPTURED', panelVisible: false, closeControlReady: true })

    const readyFixture = createControlVisibleReadinessDom({ panelOpacity: 0 })
    const readyControl: Record<string, unknown> = { id: 'resource-library-controls-1440' }
    let readyEvaluateCalls = 0
    const readyCdp = { evaluate: async (expression: string) => { readyEvaluateCalls += 1; return readyFixture.execute(expression) } }
    const readyRunner = { waitForDomState: async () => { readyFixture.setPanelOpacity(1) } }
    const readyState = await runner.captureControlStateDiagnosticForControl(readyCdp, readyRunner, { expression: 'leftOpen === true', label: 'left panel normalize open 1440', transition: 'left-open', control: readyControl, evidence: { controls: [], controlStateDiagnostics: [] }, recorder: null })
    expect(readyEvaluateCalls).toBe(1)
    // 成功路径必须没有写过 finalStateDiagnostic：属性不存在（hasOwn/in）而不是仅“值为 undefined”。
    expect(hasOwn(readyControl, 'finalStateDiagnostic')).toBe(false)
    expect('finalStateDiagnostic' in readyControl).toBe(false)
    expect(readyControl.finalStateDiagnostic).toBeUndefined()
    expect(readyState).toMatchObject({ leftOpen: true, leftPanel: { opacity: 1 } })
  })

  it('preserves the original timeout error and records owner aborts instead of diagnosing them', async () => {
    const timeout = new Error('timeout waiting for DOM state: left panel reopen 800')
    const evidence = { controls: [], controlStateDiagnostics: [] as ControlStateDiagnostic[] }
    const control: Record<string, unknown> = { id: 'resource-library-controls-800' }
    const fixture = createControlVisibleReadinessDom({ panelOpacity: 0 })
    const diagnosticError = new Error('CDP socket closed during diagnostic evaluate')
    let evaluateCalls = 0
    const cdp = { evaluate: async (expression: string) => { evaluateCalls += 1; throw diagnosticError } }
    const fakeRunner = { waitForDomState: async () => { throw timeout } }
    await expect(runner.captureControlStateDiagnosticForControl(cdp, fakeRunner, { expression: 'leftOpen === true', label: 'left panel reopen 800', transition: 'left-open', control, evidence, recorder: null })).rejects.toBe(timeout)
    // 只发起一次末态采集；诊断自身失败也不重试。
    expect(evaluateCalls).toBe(1)
    const preserved = control.finalStateDiagnostic as ControlStateDiagnostic
    expect(preserved.status).toBe('DIAGNOSTIC_FAILED')
    expect(preserved.ownerAbort).toBe(true)
    expect(String(preserved.originalError)).toContain('left panel reopen 800')
    expect(String(preserved.error)).toContain('CDP socket closed during diagnostic evaluate')
    expect((timeout as RuntimeError).controlStateDiagnostic).toBe(preserved)

    const ownerTimeout = new Error('CDP connection closed during control wait')
    const ownerControl: Record<string, unknown> = { id: 'resource-library-controls-800' }
    const ownerEvidence = { controls: [], controlStateDiagnostics: [] as ControlStateDiagnostic[] }
    let ownerEvaluateCalls = 0
    const ownerCdp = { evaluate: async (expression: string) => { ownerEvaluateCalls += 1; return fixture.execute(expression) } }
    const ownerRunner = { waitForDomState: async () => { throw ownerTimeout } }
    await expect(runner.captureControlStateDiagnosticForControl(ownerCdp, ownerRunner, { expression: 'leftOpen === true', label: 'owner abort', transition: 'left-open', control: ownerControl, evidence: ownerEvidence, recorder: null })).rejects.toBe(ownerTimeout)
    expect(ownerEvaluateCalls).toBe(0)
    expect(ownerControl.finalStateDiagnostic).toMatchObject({ status: 'NOT ATTEMPTED', side: 'left', transition: 'left-open' })
    expect(runner.isTerminalEvidenceError(ownerTimeout)).toBe(true)
  })

  it('persists the timeout final-state record through the real run evidence and results recorder chain', async () => {
    const infoCalls: Array<{ key: string; value: ControlStateDiagnostic }> = []
    const evidence: { controls: unknown[]; controlStateDiagnostics: ControlStateDiagnostic[] } = { controls: [], controlStateDiagnostics: [] }
    const control: Record<string, unknown> = { id: 'resource-library-controls-800' }
    const recorder = { setInfo: (key: string, value: ControlStateDiagnostic) => { infoCalls.push({ key, value }) } }
    const timeout = new Error('timeout waiting for DOM state: left panel normalize open 800')
    const fixture = createControlVisibleReadinessDom({ panelOpacity: 0 })
    const cdp = { evaluate: async (expression: string) => fixture.execute(expression) }
    const fakeRunner = { waitForDomState: async () => { throw timeout } }
    await expect(runner.captureControlStateDiagnosticForControl(cdp, fakeRunner, { expression: 'leftOpen === true', label: 'left panel normalize open 800', transition: 'left-open', control, evidence, recorder })).rejects.toBe(timeout)
    expect(infoCalls).toHaveLength(1)
    expect(infoCalls[0].key).toBe('controlStateDiagnostic')
    evidence.controls.push(control)
    const record = control.finalStateDiagnostic as ControlStateDiagnostic
    expect(infoCalls[0].value).toBe(record)
    const manifest = JSON.parse(JSON.stringify({ controls: evidence.controls, controlStateDiagnostics: evidence.controlStateDiagnostics })) as { controls: Array<{ finalStateDiagnostic: ControlStateDiagnostic }>; controlStateDiagnostics: ControlStateDiagnostic[] }
    expect(manifest.controlStateDiagnostics).toHaveLength(1)
    expect(manifest.controlStateDiagnostics[0]).toMatchObject({ stage: 'control-state-timeout-final-state', status: 'CAPTURED', side: 'left', transition: 'left-open', label: 'left panel normalize open 800', originalExpression: 'leftOpen === true', closeControlReady: true, panelVisible: false, backdropReady: true, primaryConditionHolds: true, readyOverall: false })
    expect(String(manifest.controlStateDiagnostics[0].originalError)).toContain('left panel normalize open 800')
    expect(manifest.controlStateDiagnostics[0].controlState?.leftOpen).toBe(true)
    expect(manifest.controlStateDiagnostics[0]).toMatchObject({ panelVisibleStatus: 'false', panelSource: 'leftPanel', backdropSource: 'backdrop', closeControlSource: 'leftOverlayClose', closeControlReadyStatus: 'true' })
    expect(manifest.controls[0].finalStateDiagnostic).toMatchObject({ status: 'CAPTURED', readyOverall: false })
    expect(runner.captureControlStateDiagnosticForControl.toString()).toContain('captureControlStateDiagnostic')
    expect(runner.runResourceControls.toString()).toContain('captureControlStateDiagnosticForControl')
  })

  it('propagates a CDP failure without invoking diagnostic or cleanup input', async () => {
    let actions = 0
    await expect(runner.runVisualCaptureCase({
      id: 'home-800',
      expected: 'home is ready',
      readReady: async () => { actions += 1; throw new Error('CDP connection closed') },
      capture: async () => { actions += 1; return { path: 'never.png' } },
      diagnosticCapture: async () => { actions += 1; return { status: 'CAPTURED_FAIL_DIAGNOSTIC' } },
    })).rejects.toThrow('CDP connection closed')
    expect(actions).toBe(1)
    expect(runner.isTerminalEvidenceError(new Error('CDP connection closed'))).toBe(true)
  })

  it('makes the top-level visual handler rethrow terminal errors to the owner finally', () => {
    const terminalEvidence = {}
    expect(() => runner.handleVisualEvidenceError(terminalEvidence, new Error('CDP socket closed'))).toThrow('CDP socket closed')
    expect(terminalEvidence).toHaveProperty('fatalPreparationFailure')
    const ordinaryEvidence = {}
    expect(runner.handleVisualEvidenceError(ordinaryEvidence, new Error('heading never became visible'))).toBe(ordinaryEvidence)
    expect(ordinaryEvidence).toHaveProperty('fatalPreparationFailure')
  })

  it('propagates a batch-row CDP failure before closeEntry or later widths', async () => {
    let closes = 0
    let runs = 0
    const evidence = { rows: [], batchImportCleanupFailure: [] as unknown[] }
    const phase = { check: () => undefined }
    await expect(runner.runBatchImportRows({
      widths: [1440, 1100],
      phase,
      evidence,
      runCase: async () => { runs += 1; throw new Error('CDP socket closed') },
      closeEntry: async () => { closes += 1; return { status: 'PASS', reason: 'closed' } },
    })).rejects.toThrow('CDP socket closed')
    expect(runs).toBe(1)
    expect(closes).toBe(0)
    expect(evidence.rows).toHaveLength(0)
  })

  it('fails closed for null or obstructed physical hits', () => {
    expect(runner.physicalProbeReady({ ready: true, hit: null, hitWithin: false, edgeHitWithin: false })).toBe(false)
    expect(runner.physicalProbeReady({ ready: true, hit: { tag: 'BUTTON' }, hitWithin: false, edgeHitWithin: false })).toBe(false)
    expect(runner.physicalProbeReady({ ready: true, hit: { tag: 'SPAN' }, hitWithin: true, edgeHitWithin: false })).toBe(true)
    expect(runner.physicalProbeReady({ ready: true, hit: { tag: 'SPAN' }, hitWithin: true, edgeHitWithin: true })).toBe(true)
  })

  it('keeps center-safe rounded controls clickable while rejecting generated center obstruction', () => {
    const rounded = evaluateGeneratedControls(false, true)
    expect(rounded.leftToggle.visibilityProof.hitWithin).toBe(true)
    expect(rounded.leftToggle.visibilityProof.edgeHitWithin).toBe(false)
    expect(rounded.hits.leftToggle?.within).toBe(true)
    const roundedClosed = { ...rounded, leftOpen: false, leftPanel: null, backdrop: null }
    expect(runner.validateControlTransition(rounded, roundedClosed, 'left-close')).toBe(true)

    const obstructed = evaluateGeneratedControls(true, false)
    expect(obstructed.leftToggle.visibilityProof.hitWithin).toBe(false)
    expect(obstructed.hits.leftToggle?.within).toBe(false)
    const obstructedClosed = { ...obstructed, leftOpen: false, leftPanel: null, backdrop: null }
    expect(runner.validateControlTransition(obstructed, obstructedClosed, 'left-close')).toBe(false)
  })

  it('closes the real global AppSidebar before clicking the aggregate games capsule', async () => {
    const evaluations: unknown[] = [
      { present: true, visible: true, display: 'flex', visibility: 'visible', rect: rect(0, 0, 351, 900) },
      { ready: true, x: 326, y: 70, hit: { tag: 'BUTTON' }, hitWithin: true, edgeHitWithin: false, edgeSamples: [] },
      { present: true, visible: false, display: 'none', visibility: 'visible', rect: rect(0, 0, 0, 0) },
      { ready: true, x: 600, y: 140, hit: { tag: 'BUTTON' }, hitWithin: true, edgeHitWithin: false, edgeSamples: [] },
    ]
    const waits: string[] = []
    const sent: string[] = []
    const cdp = {
      evaluate: async () => evaluations.shift(),
      send: async (method: string) => { sent.push(method) },
    }
    const fakeRunner = {
      waitForDomState: async (_cdp: unknown, _expression: string, label: string) => { waits.push(label) },
    }
    const result = await runner.enterResourceLibraryGamesWorkArea(cdp, fakeRunner, 800)
    expect(result.sidebar.attempted).toBe(true)
    expect(result.sidebar.probe).toMatchObject({ hitWithin: true, edgeHitWithin: false })
    expect(waits).toEqual([
      'resource-library games entry 800 AppSidebar closed',
      'games work area entered from aggregate resource library 800',
    ])
    expect(sent).toHaveLength(6)
    expect(sent.every(method => method === 'Input.dispatchMouseEvent')).toBe(true)
    expect(evaluations).toHaveLength(0)
  })

  it('opens a closed home AppSidebar before the original resource-library entry, does not double-open, and fails closed', async () => {
    const ownedRunner = currentControlledLoader.loadCurrentCanonicalRunner()
    const waitLabels: string[] = []
    const calls: string[] = []
    const fakeRunner = {
      resourceLibraryEntryExpression: (mode: string) => ownedRunner.resourceLibraryEntryExpression(mode),
      waitForDomState: async (currentCdp: { evaluate: (expression: string) => Promise<unknown> }, expression: string, label: string) => {
        waitLabels.push(label.includes('exact target hit') ? 'target' : 'opened')
        for (let attempt = 0; attempt < 3; attempt += 1) {
          if (await currentCdp.evaluate(expression)) return
        }
        throw new Error(`timeout waiting for DOM state: ${label}`)
      },
      runResourceLibraryAppEntry: async () => { calls.push('entry'); return { ok: true } },
    }
    let entryObservedReady = false
    const openedFixture = createNavigationDom({ initiallyVisible: false, initiallyHit: false })
    const openedCdp = createNavigationCdp(openedFixture, { transitionToHit: true })
    const openedRunner = { ...fakeRunner, runResourceLibraryAppEntry: async () => { const readies = openedCdp.getTargetProbeReadies(); entryObservedReady = readies[readies.length - 1] === true; calls.push('entry'); return { ok: true } } }
    const opened = await runner.runResourceLibraryAppEntryWithNavigation(openedCdp.cdp, openedRunner, {}, {}, 'home800 resource entry')
    expect(opened.navigation.attempted).toBe(true)
    expect(opened.target.hitTarget).toBe(true)
    expect(openedCdp.getTargetProbeEvaluations()).toBeGreaterThanOrEqual(2)
    expect(openedCdp.getTargetProbeReadies()[0]).toBe(false)
    expect(openedCdp.getTargetProbeHitClassNames()[0]).toBe('home-content')
    const openedReadies = openedCdp.getTargetProbeReadies()
    const openedHitClassNames = openedCdp.getTargetProbeHitClassNames()
    expect(openedReadies[openedReadies.length - 1]).toBe(true)
    expect(openedHitClassNames[openedHitClassNames.length - 1]).toBe('grm-desktop-navigation__rail-item')
    expect(entryObservedReady).toBe(true)
    expect(waitLabels).toEqual(['opened', 'target'])
    expect(calls).toEqual(['entry'])

    const alreadyOpenFixture = createNavigationDom()
    const alreadyOpenCdp = createNavigationCdp(alreadyOpenFixture)
    const alreadyOpen = await runner.runResourceLibraryAppEntryWithNavigation(alreadyOpenCdp.cdp, fakeRunner, {}, {}, 'already-open resource entry')
    expect(alreadyOpen.navigation.attempted).toBe(false)
    expect(calls).toEqual(['entry', 'entry'])

    const failedFixture = createNavigationDom({ initiallyVisible: false, obstructToggle: true })
    const failedCdp = createNavigationCdp(failedFixture)
    await expect(runner.runResourceLibraryAppEntryWithNavigation(failedCdp.cdp, fakeRunner, {}, {}, 'failed-open resource entry')).rejects.toThrow('physical selector is not safely interactable')
    expect(calls).toEqual(['entry', 'entry'])

    const obstructedFixture = createNavigationDom({ persistObstruction: true })
    const obstructedCdp = createNavigationCdp(obstructedFixture)
    await expect(runner.runResourceLibraryAppEntryWithNavigation(obstructedCdp.cdp, fakeRunner, {}, {}, 'already-open obstructed entry')).rejects.toThrow('timeout waiting for DOM state')
    expect(calls).toEqual(['entry', 'entry'])

    const duplicateFixture = createNavigationDom({ duplicateCandidates: true })
    const duplicateCdp = createNavigationCdp(duplicateFixture)
    await expect(runner.runResourceLibraryAppEntryWithNavigation(duplicateCdp.cdp, fakeRunner, {}, {}, 'duplicate resource entry')).rejects.toThrow('timeout waiting for DOM state')
    expect(duplicateCdp.getTargetProbeEvaluations()).toBeGreaterThan(1)
    expect(calls).toEqual(['entry', 'entry'])

    let scrolledEntryCalls = 0
    const scrolledFixture = createNavigationDom({ initiallyOutOfViewport: true })
    const scrolledCdp = createNavigationCdp(scrolledFixture)
    const scrolledRunner = { ...fakeRunner, runResourceLibraryAppEntry: async () => { scrolledEntryCalls += 1; return { ok: true } } }
    const scrolled = await runner.runResourceLibraryAppEntryWithNavigation(scrolledCdp.cdp, scrolledRunner, {}, {}, 'scroll exact resource entry')
    expect(scrolledFixture.targetScrollCalls()).toBe(1)
    expect(scrolled.target.hitTarget).toBe(true)
    expect(scrolledEntryCalls).toBe(1)

    let missingEntryCalls = 0
    const missingFixture = createNavigationDom({ missingCandidate: true })
    const missingCdp = createNavigationCdp(missingFixture)
    const missingRunner = { ...fakeRunner, runResourceLibraryAppEntry: async () => { missingEntryCalls += 1; return { ok: true } } }
    await expect(runner.runResourceLibraryAppEntryWithNavigation(missingCdp.cdp, missingRunner, {}, {}, 'missing exact resource entry')).rejects.toThrow('timeout waiting for DOM state')
    expect(missingFixture.targetScrollCalls()).toBe(0)
    expect(missingEntryCalls).toBe(0)

    let duplicateEntryCalls = 0
    const duplicateNoScrollFixture = createNavigationDom({ duplicateCandidates: true, initiallyOutOfViewport: true })
    const duplicateNoScrollCdp = createNavigationCdp(duplicateNoScrollFixture)
    const duplicateNoScrollRunner = { ...fakeRunner, runResourceLibraryAppEntry: async () => { duplicateEntryCalls += 1; return { ok: true } } }
    await expect(runner.runResourceLibraryAppEntryWithNavigation(duplicateNoScrollCdp.cdp, duplicateNoScrollRunner, {}, {}, 'duplicate exact resource entry')).rejects.toThrow('timeout waiting for DOM state')
    expect(duplicateNoScrollFixture.targetScrollCalls()).toBe(0)
    expect(duplicateEntryCalls).toBe(0)

    let obstructedAfterScrollEntryCalls = 0
    const obstructedAfterScrollFixture = createNavigationDom({ initiallyOutOfViewport: true, persistObstruction: true })
    const obstructedAfterScrollCdp = createNavigationCdp(obstructedAfterScrollFixture)
    const obstructedAfterScrollRunner = { ...fakeRunner, runResourceLibraryAppEntry: async () => { obstructedAfterScrollEntryCalls += 1; return { ok: true } } }
    await expect(runner.runResourceLibraryAppEntryWithNavigation(obstructedAfterScrollCdp.cdp, obstructedAfterScrollRunner, {}, {}, 'scroll then obstructed resource entry')).rejects.toThrow('timeout waiting for DOM state')
    expect(obstructedAfterScrollFixture.targetScrollCalls()).toBe(1)
    expect(obstructedAfterScrollEntryCalls).toBe(0)
  })

  it('executes the generated shell-ready expression and lets the real runVisualEvidence entry consume collapsed state', async () => {
    const collapsed = createStartupReadinessDom({ mounted: true, bootVisible: false, navigationVisible: false })
    const unmounted = createStartupReadinessDom({ mounted: false, bootVisible: false, navigationVisible: true })
    const bootVisible = createStartupReadinessDom({ mounted: true, bootVisible: true, navigationVisible: true })
    const shellReadyExpression = `(${runner.VISUAL_APPLICATION_SHELL_READY_EXPRESSION}).appReady === true`
    expect(collapsed.execute(shellReadyExpression)).toBe(true)
    expect(collapsed.execute(runner.VISUAL_STARTUP_READINESS_OBSERVATION_EXPRESSION)).toMatchObject({ mounted: true, bootVisible: false, navigationPresent: true, navigationVisible: false })
    expect(unmounted.execute(runner.VISUAL_APPLICATION_SHELL_READY_EXPRESSION)).toMatchObject({ mounted: false, bootVisible: false, appReady: false })
    expect(bootVisible.execute(runner.VISUAL_APPLICATION_SHELL_READY_EXPRESSION)).toMatchObject({ mounted: true, bootVisible: true, appReady: false })

    const runEntry = async (fixture: ReturnType<typeof createStartupReadinessDom>, expected: 'collapsed' | 'blocked') => {
      const outputDir = mkdtempSync(join(tmpdir(), 'round23-visual-shell-'))
      const waits: Array<{ expression: string; label: string; timeout: number }> = []
      const checks: unknown[] = []
      const controlledStop = new Error('controlled stop after application shell readiness')
      const recorder = {
        runId: `synthetic-visual-shell-${expected}`,
        phase: () => ({ check: (...args: unknown[]) => { checks.push(args) } }),
        setInfo: () => undefined,
      }
      const fakeRunner = {
        resourceLibraryAppReadyExpression: '(() => ({ mounted: true, navigationPresent: true, navigationDomReady: true, bootVisible: false, navigationVisible: false, appReady: false }))()',
        waitForDomState: async (_cdp: unknown, expression: string, label: string, timeout: number) => {
          waits.push({ expression, label, timeout })
          if (label === 'visual evidence application shell ready') {
            const ready = fixture.execute(expression)
            if (expected === 'collapsed') {
              expect(ready).toBe(true)
              return
            }
            if (ready !== true) throw new Error('base shell readiness blocked by controlled fixture')
          }
          throw controlledStop
        },
      }
      let evaluateCalls = 0
      const cdp = {
        evaluate: async () => { evaluateCalls += 1; return fixture.execute(runner.VISUAL_STARTUP_READINESS_OBSERVATION_EXPRESSION) },
        send: async () => undefined,
      }
      try {
        const evidence = await runner.runVisualEvidence(cdp, 0, null, {}, outputDir, recorder, {}, {}, fakeRunner)
        return { evidence, waits, evaluateCalls, checks, controlledStop }
      } finally {
        rmSync(outputDir, { recursive: true, force: true })
      }
    }

    const collapsedResult = await runEntry(collapsed, 'collapsed')
    expect(collapsedResult.evidence.fatalPreparationFailure).toContain(collapsedResult.controlledStop.message)
    expect(collapsedResult.waits).toHaveLength(2)
    expect(collapsedResult.waits[0]).toMatchObject({ label: 'visual evidence application shell ready', timeout: 30000 })
    expect(collapsedResult.waits[0].expression).toBe(shellReadyExpression)
    expect(collapsedResult.evaluateCalls).toBe(1)
    expect(collapsedResult.checks).toHaveLength(15)

    for (const fixture of [unmounted, bootVisible]) {
      const blockedResult = await runEntry(fixture, 'blocked')
      expect(blockedResult.evidence.fatalPreparationFailure).toContain('base shell readiness blocked by controlled fixture')
      expect(blockedResult.evidence.startupReadinessObservation).toMatchObject({ status: 'CAPTURED', observation: { mounted: fixture === unmounted ? false : true, bootVisible: fixture === bootVisible, navigationPresent: true, navigationVisible: true, viewport: { width: 800, height: 900 } } })
      expect(blockedResult.waits).toHaveLength(1)
      expect(blockedResult.evaluateCalls).toBe(1)
      expect(blockedResult.checks).toHaveLength(15)
    }
  })

  it('captures one safe startup DOM observation, preserves the original error, and adds no CDP call for owner aborts', async () => {
    const runFailure = async (error: Error, observe: 'success' | 'diagnostic-failure' | 'owner-abort') => {
      const fixture = createStartupReadinessDom({ mounted: true, bootVisible: true, navigationVisible: false })
      const outputDir = mkdtempSync(join(tmpdir(), 'round23-visual-startup-failure-'))
      const checks: unknown[] = []
      const recorder = { runId: `synthetic-startup-failure-${observe}`, phase: () => ({ check: (...args: unknown[]) => { checks.push(args) } }), setInfo: () => undefined }
      let evaluateCalls = 0
      const fakeRunner = {
        waitForDomState: async () => { throw error },
      }
      const diagnosticError = new Error('ordinary startup observation evaluation failure')
      const cdp = {
        evaluate: async () => {
          evaluateCalls += 1
          if (observe === 'diagnostic-failure') throw diagnosticError
          return fixture.execute(runner.VISUAL_STARTUP_READINESS_OBSERVATION_EXPRESSION)
        },
        send: async () => undefined,
      }
      try {
        if (observe === 'owner-abort') {
          await expect(runner.runVisualEvidence(cdp, 0, null, {}, outputDir, recorder, {}, {}, fakeRunner)).rejects.toBe(error)
          return { evidence: null, evaluateCalls, checks }
        }
        const evidence = await runner.runVisualEvidence(cdp, 0, null, {}, outputDir, recorder, {}, {}, fakeRunner)
        return { evidence, evaluateCalls, checks }
      } finally {
        rmSync(outputDir, { recursive: true, force: true })
      }
    }

    const originalError = new Error('startup overlay remained visible')
    const captured = await runFailure(originalError, 'success')
    expect(captured.evidence.fatalPreparationFailure).toContain(originalError.message)
    expect(captured.evidence.startupReadinessObservation).toMatchObject({ status: 'CAPTURED', observation: { mounted: true, bootVisible: true, navigationPresent: true, navigationVisible: false } })
    expect(captured.evaluateCalls).toBe(1)
    expect(captured.checks).toHaveLength(15)

    const preserved = await runFailure(originalError, 'diagnostic-failure')
    expect(preserved.evidence.fatalPreparationFailure).toContain(originalError.message)
    expect(preserved.evidence.fatalPreparationFailure).not.toContain('ordinary startup observation evaluation failure')
    expect(preserved.evidence.startupReadinessObservation).toMatchObject({ status: 'DIAGNOSTIC_FAILED', ownerAbort: false })
    expect(preserved.evaluateCalls).toBe(1)

    const ownerError = new Error('CDP connection closed during startup readiness')
    const aborted = await runFailure(ownerError, 'owner-abort')
    expect(aborted.evaluateCalls).toBe(0)
    expect(aborted.checks).toHaveLength(15)
  })

  it('keeps obstruction diagnostics opt-in, bounded, and separate from the original failure', async () => {
    const ownedRunner = currentControlledLoader.loadCurrentCanonicalRunner()
    const fakeRunner = {
      resourceLibraryEntryExpression: (mode: string) => ownedRunner.resourceLibraryEntryExpression(mode),
      waitForDomState: async (currentCdp: { evaluate: (expression: string) => Promise<unknown> }, expression: string, label: string) => {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          if (await currentCdp.evaluate(expression)) return
        }
        throw new Error(`timeout waiting for DOM state: ${label}`)
      },
      runResourceLibraryAppEntry: async () => ({ ok: true }),
    }
    const defaultFixture = createNavigationDom({ persistObstruction: true })
    const defaultCdp = createNavigationCdp(defaultFixture)
    const defaultInfo: unknown[] = []
    const defaultSink = { info: (_name: string, value: unknown) => { defaultInfo.push(value) } }
    await expect(runner.runResourceLibraryAppEntryWithNavigation(defaultCdp.cdp, fakeRunner, defaultSink, {}, 'default diagnostic off')).rejects.toThrow('timeout waiting for DOM state')
    expect(defaultInfo).toHaveLength(0)
    expect(defaultCdp.getEvaluateCount()).toBe(5)

    const observedFixture = createNavigationDom({ persistObstruction: true })
    const observedCdp = createNavigationCdp(observedFixture)
    const observedInfo: Array<{ name: string; value: { stage?: string; status?: string; observation?: { target?: { layers?: unknown[] }; targetProbe?: { hitClassName?: string; hitTarget?: boolean } } } }> = []
    const observedSink = { info: (name: string, value: typeof observedInfo[number]['value']) => { observedInfo.push({ name, value }) } }
    await expect(runner.runResourceLibraryAppEntryWithNavigation(observedCdp.cdp, fakeRunner, observedSink, { resourceEntryObstructionObservation: true }, 'diagnostic on')).rejects.toThrow('timeout waiting for DOM state')
    expect(observedCdp.getEvaluateCount()).toBe(8)
    const snapshots = observedInfo.filter(item => item.name === 'resourceEntryObservation')
    expect(snapshots.map(item => item.value.stage)).toEqual(['before-navigation-restore', 'after-navigation-restore', 'original-entry-failure'])
    expect(snapshots.map(item => item.value.status)).toEqual(['CAPTURED', 'CAPTURED', 'CAPTURED'])
    const failureSnapshot = snapshots[snapshots.length - 1]
    expect(failureSnapshot?.value.observation?.targetProbe).toMatchObject({ hitTarget: false, hitClassName: 'home-content' })
    expect(failureSnapshot?.value.observation?.target?.layers).toHaveLength(1)
    expect(observedInfo.some(item => item.name === 'resourceEntryObservationFailure')).toBe(true)

    const originalError = new Error('original target wait failure')
    const failureFixture = createNavigationDom({ persistObstruction: true })
    const failureCdp = createNavigationCdp(failureFixture)
    const failureRunner = { ...fakeRunner, waitForDomState: async () => { throw originalError } }
    await expect(runner.runResourceLibraryAppEntryWithNavigation(failureCdp.cdp, failureRunner, observedSink, { resourceEntryObstructionObservation: true }, 'diagnostic error identity')).rejects.toBe(originalError)

    const diagnosticError = new Error('ordinary observation evaluation failure')
    const diagnosticFixture = createNavigationDom({ persistObstruction: true })
    const baseDiagnosticCdp = createNavigationCdp(diagnosticFixture)
    let observationEvaluations = 0
    const diagnosticCdp = {
      evaluate: async (expression: string) => {
        if (expression.includes('visualViewport') && expression.includes('elementsFromPoint')) {
          observationEvaluations += 1
          if (observationEvaluations === 3) throw diagnosticError
        }
        return baseDiagnosticCdp.cdp.evaluate(expression)
      },
    }
    const preservedOriginalError = new Error('original wait error after diagnostic failure')
    const preservedFailureRunner = { ...fakeRunner, waitForDomState: async () => { throw preservedOriginalError } }
    await expect(runner.runResourceLibraryAppEntryWithNavigation(diagnosticCdp, preservedFailureRunner, observedSink, { resourceEntryObstructionObservation: true }, 'diagnostic capture failure identity')).rejects.toBe(preservedOriginalError)
    expect(observationEvaluations).toBe(3)
    expect(observedInfo[observedInfo.length - 1]?.value.status).toBe('DIAGNOSTIC_FAILED')

    const dualOriginalError = new Error('original ordinary entry failure')
    const dualDiagnosticError = new Error('CDP disconnected during diagnostic capture')
    const dualFixture = createNavigationDom({ persistObstruction: true })
    const dualBaseCdp = createNavigationCdp(dualFixture)
    let dualObservationEvaluations = 0
    let dualCdpCalls = 0
    const dualCdp = {
      evaluate: async (expression: string) => {
        dualCdpCalls += 1
        if (expression.includes('visualViewport') && expression.includes('elementsFromPoint')) {
          dualObservationEvaluations += 1
          if (dualObservationEvaluations === 3) throw dualDiagnosticError
        }
        return dualBaseCdp.cdp.evaluate(expression)
      },
    }
    const dualInfo: Array<{ name: string; value: Record<string, unknown> }> = []
    const dualSink = { info: (name: string, value: Record<string, unknown>) => { dualInfo.push({ name, value }) } }
    let dualEntryCalls = 0
    const dualFailureRunner = { ...fakeRunner, waitForDomState: async () => { throw dualOriginalError }, runResourceLibraryAppEntry: async () => { dualEntryCalls += 1; return { ok: true } } }
    await expect(runner.runResourceLibraryAppEntryWithNavigation(dualCdp, dualFailureRunner, dualSink, { resourceEntryObstructionObservation: true }, 'dual exception fidelity')).rejects.toBe(dualOriginalError)
    expect((dualOriginalError as Error & { evidenceAbort?: boolean }).evidenceAbort).toBe(true)
    expect(runner.isTerminalEvidenceError(dualOriginalError)).toBe(true)
    expect(dualObservationEvaluations).toBe(3)
    expect(dualCdpCalls).toBe(5)
    expect(dualEntryCalls).toBe(0)
    expect(dualInfo.some(item => item.name === 'resourceEntryObservation' && item.value.status === 'DIAGNOSTIC_FAILED' && item.value.ownerAbort === true)).toBe(true)
    const dualFailure = dualInfo.find(item => item.name === 'resourceEntryObservationFailure')?.value
    expect(dualFailure).toMatchObject({ status: 'DIAGNOSTIC_FAILED', ownerAbort: true })
    expect(String(dualFailure?.originalError)).toContain('original ordinary entry failure')
    expect(String(dualFailure?.diagnosticError)).toContain('CDP disconnected during diagnostic capture')

    const ownerError = new Error('CDP disconnected during original entry')
    const ownerFixture = createNavigationDom({ persistObstruction: true, initiallyHit: true })
    const ownerCdp = createNavigationCdp(ownerFixture)
    let ownerEntryCalls = 0
    let ownerEvaluateCountAtEntry = 0
    const ownerFailureRunner = { ...fakeRunner, runResourceLibraryAppEntry: async () => { ownerEntryCalls += 1; ownerEvaluateCountAtEntry = ownerCdp.getEvaluateCount(); throw ownerError } }
    await expect(runner.runResourceLibraryAppEntryWithNavigation(ownerCdp.cdp, ownerFailureRunner, observedSink, { resourceEntryObstructionObservation: true }, 'owner abort')).rejects.toBe(ownerError)
    expect(ownerEvaluateCountAtEntry).toBeGreaterThan(0)
    expect(ownerCdp.getEvaluateCount()).toBe(ownerEvaluateCountAtEntry)
    expect(ownerEntryCalls).toBe(1)
    expect(observedInfo[observedInfo.length - 1]?.value.status).toBe('NOT ATTEMPTED')

    const mappedCalls: unknown[][] = []
    const acceptance = runner.createResourceLibraryAcceptanceRunner(fakeRunner, true, async (...args: unknown[]) => { mappedCalls.push(args); return { mapped: true } })
    await expect(acceptance('cdp', 'debug-port', 'electron', 'fixture', 'output', 'recorder', 'owner', { extra: true })).resolves.toEqual({ mapped: true })
    expect(mappedCalls[0]?.[7]).toMatchObject({ extra: true, resourceEntryObstructionObservation: true })
    const disabledAcceptance = runner.createResourceLibraryAcceptanceRunner(fakeRunner, false, async (...args: unknown[]) => { mappedCalls.push(args); return { mapped: false } })
    await disabledAcceptance('cdp', 'debug-port', 'electron', 'fixture', 'output', 'recorder', 'owner', {})
    expect(mappedCalls[1]?.[7]).toMatchObject({ resourceEntryObstructionObservation: false })
    expect(runner.runVisualEvidence.toString()).toContain('runResourceControls')
    expect(runner.runResourceControls.toString()).toContain('createResourceEntryObservationSink')

    const persisted: { infos: unknown[] } = { infos: [] }
    const sink = runner.createResourceEntryObservationSink({ setInfo: (_name: string, value: unknown) => { persisted.infos.push(value) } }, {}, 'real-consumer-test')
    sink.info('resourceEntryObservation', { stage: 'before-navigation-restore', status: 'CAPTURED' })
    sink.info('resourceEntryObservationFailure', { stage: 'original-entry-failure', status: 'DIAGNOSTIC_FAILED' })
    expect(persisted.infos).toHaveLength(2)
  })

  it('propagates batch-import close failure into the visual row', () => {
    const row = { id: 'batch-import-entry-1440', expected: 'batch entry', status: 'PASS', actual: { readiness: 'PASS' }, evidence: { status: 'PASS', failureKind: null }, notVerifiedReason: null }
    expect(runner.finalizeBatchImportRow(row, { status: 'PASS', reason: 'closed' })).toMatchObject({ status: 'PASS', actual: { cleanup: { status: 'PASS' } } })
    expect(runner.finalizeBatchImportRow(row, { status: 'FAIL', reason: 'close failed' })).toMatchObject({ status: 'FAIL', actual: { cleanup: { status: 'FAIL' } }, evidence: { status: 'FAIL', failureKind: 'batch-import-cleanup' } })
  })

  it('stops the shared batch-row path after a close failure and leaves later rows unexecuted', async () => {
    const checked: string[] = []
    const evidence = { rows: [] as unknown[], batchImportCleanupFailure: [] as unknown[] }
    const phase = { check: (id: string) => { checked.push(id) } }
    let runs = 0
    const result = await runner.runBatchImportRows({
      widths: [1440, 1100, 800],
      phase,
      evidence,
      runCase: async (width: number) => { runs += 1; return { id: `batch-import-entry-${width}`, expected: 'batch', status: 'PASS', actual: { readiness: 'PASS' }, evidence: { status: 'PASS', failureKind: null }, notVerifiedReason: null } },
      closeEntry: async (width: number) => width === 1440 ? { status: 'FAIL', reason: 'last close failed' } : { status: 'PASS', reason: 'closed' },
    })
    expect(result).toEqual({ stoppedAfterCleanupFailure: true })
    expect(runs).toBe(1)
    expect(checked).toEqual(['batch-import-entry-1440'])
    expect(evidence.rows).toHaveLength(1)
    expect(evidence.rows[0]).toMatchObject({ status: 'FAIL', evidence: { failureKind: 'batch-import-cleanup' } })
    expect(evidence.batchImportCleanupFailure).toHaveLength(1)
  })

  it('persists an actual runFormal CDP failure with the injected custom phases and one finalize', async () => {
    const owned = currentControlledLoader.loadCurrentCanonicalRunner()
    const acceptBase = mkdtempSync(join(tmpdir(), 'round23-visual-r5-'))
    const safety = {
      database: { sha256: 'A'.repeat(64), size: 1, mtimeUtc: 'synthetic' },
      backup: { sha256: 'B'.repeat(64), size: 1, mtimeUtc: 'synthetic' },
      petExists: false,
    }
    let tempRoot: string | null = null
    let nextPid = 73001
    let manifest: SyntheticManifest | null = null
    const ioCalls: string[] = []
    try {
      const code = await owned.runFormal(
        { acceptBase, keep: false },
        {
          recorderOptions: { expectedPhases: runner.EXPECTED_PHASES, requiredChecksByPhase: runner.REQUIRED_CHECKS_BY_PHASE, requiredArtifacts: [] },
          resolveSafetyBaselineDatabasePath: () => join(acceptBase, 'synthetic-baseline.sqlite'),
          httpGetText: async () => ({ status: 200, body: '<html></html>' }),
          readProjectSecurityEvidence: () => ({
            mainWindow: { nodeIntegrationFalse: true, contextIsolationTrue: true, webSecurityTrue: true },
            folderWindow: { nodeIntegrationFalse: true, contextIsolationTrue: true, webSecurityTrue: true },
            topFrameAuthorization: true,
            windowOpenDenied: true,
          }),
          onTempRoot: (value: string) => { tempRoot = value },
          onFormalFailure: runner.recordFormalFailure,
          buildFixtureDefinition: () => ({}),
          resolveElectronExecutable: () => ({ path: process.execPath }),
          probeElectronAbi: () => true,
          probeStartupRootFailClosed: async () => ({ failClosed: true, status: 'PASS' }),
          seedIsolatedFixture: async () => ({ ok: true }),
          freePort: async () => 49231,
          isPortOpen: async () => false,
          waitForCondition: async () => true,
          spawnOwned: () => {
            const state = { pid: nextPid++, exited: false, exitCode: null, signal: null }
            return { child: {}, state }
          },
          terminateOwnedProcess: async (entry: { state: { pid: number } }) => ({ pid: entry.state.pid, exited: true }),
          connectMainTarget: async () => ({
            cdp: {
              evaluate: async (expression: string) => expression.includes('getSaveDataDirectory')
                ? `${tempRoot}\\SaveData`
                : expression.includes('Object.keys(window.electronAPI)') ? ['synthetic'] : null,
            },
            page: { url: 'http://localhost:5173/#/' },
          }),
          readBaselineSafety: () => safety,
          runResourceLibraryAcceptance: runner.createResourceLibraryAcceptanceRunner({}, false, async () => ({ fatalPreparationFailure: 'CDP timeout Page.captureScreenshot', rows: [], controls: [] })),
          manifestIo: {
            writeFile: (_file: string, content: string) => { ioCalls.push('write'); manifest = JSON.parse(content) as SyntheticManifest },
            rename: (_from: string, _to: string) => { ioCalls.push('rename') },
          },
        },
      )
      expect(code).toBe(1)
      expect(ioCalls).toEqual(['write', 'rename'])
      expect(manifest).not.toBeNull()
      expect(manifest.summary).toMatchObject({ finalizeCalls: 1, unknownPhases: [], missingPhases: [], zeroCheckPhases: [], fatalError: expect.stringContaining('CDP timeout Page.captureScreenshot') })
      expect(manifest.phases.map((phase: { name: string }) => phase.name)).toEqual(runner.EXPECTED_PHASES)
      expect(manifest.info.cleanup).toMatchObject({ ok: true })
    } finally {
      rmSync(acceptBase, { recursive: true, force: true })
    }
  })

  it('keeps the recorded runFormal CDP failure test exit code inside the child process while the outer Vitest still exits 0', () => {
    // 受控子进程隔离：同一个 spec 只跑那一条“按设计记录真实 CDP 失败”的负向用例。
    // 目的：证明 runFormal 返回 1 不会污染外层 Vitest 的退出码——外层必须 exit 0，
    // 而子进程自己也必须 exit 0（用例断言 runFormal 返回 1，不等于进程应退出 1）。
    // 若宿主环境拒绝创建带管道的子进程（沙箱 EPERM），明确记为 NOT VERIFIED，不伪造结果。
    // 路径取自 Vitest 自身记录的绝对 spec 路径，不用 import.meta.url（经 Vite 转换后不再是 file: URL）。
    const specFile = expect.getState().testPath
    expect(typeof specFile, 'vitest exposes the absolute spec path').toBe('string')
    const specDir = dirname(specFile as string)
    const projectRoot = resolve(specDir, '..', '..')
    const vitestEntry = resolve(projectRoot, 'node_modules', 'vitest', 'vitest.mjs')
    expect(existsSync(specFile as string), 'the spec file exists').toBe(true)
    expect(existsSync(vitestEntry), 'the local vitest entry exists').toBe(true)
    const child = spawnSync(
      process.execPath,
      [vitestEntry, 'run', '--root', projectRoot, (specFile as string).replace(/\\/g, '/'), '--reporter=verbose', '-t', 'persists an actual runFormal CDP failure'],
      { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
    )
    if (child.error) {
      console.log(`NOT VERIFIED: child vitest could not be spawned in this host (${String((child.error as { code?: string }).code || child.error.message)})`)
      return
    }
    const stdout = String(child.stdout || '')
    const stderr = String(child.stderr || '')
    const diagnostic = JSON.stringify({ status: child.status, signal: child.signal, stdoutTail: stdout.slice(-1500), stderrTail: stderr.slice(-1500) })
    // 外层：子进程自己必须 exit 0，且该负向用例被判定为通过（不是 failed）。
    expect(child.status, diagnostic).toBe(0)
    expect(/Tests\s+1 passed/.test(stdout), diagnostic).toBe(true)
    expect(/Test Files\s+1 passed/.test(stdout), diagnostic).toBe(true)
    // 被测失败仍然真实发生并被记录：stderr 保留真实 CDP 失败，stdout 里没有出现逐用例失败标记。
    expect(stderr, diagnostic).toContain('visual evidence manifest failed: CDP timeout Page.captureScreenshot')
    expect(stdout.includes('\u00d7'), diagnostic).toBe(false)
  })

  it('selects the real close entry from the executed control state and clicks only that control', async () => {
    const compact = createControlVisibleReadinessDom({ leftOpen: true, toggleSuppressed: true, backdrop: true, rightPanelOpen: true, panelOpacity: 1 })
    const compactState = compact.execute(runner.CONTROL_STATE_EXPRESSION) as {
      leftToggle: { rect: { width: number; height: number }; display: string; hidden: boolean; inert: boolean; clientRects: number }
      leftOverlayClose: { rect: { width: number; height: number }; visibilityProof: { hitWithin: boolean; visibleRect: { width: number; height: number } } } | null
      rightToggle: { hidden: boolean; inert: boolean }
      rightOverlayClose: { visibilityProof: { hitWithin: boolean } } | null
    }
    expect(compactState.leftOverlayClose?.visibilityProof).toMatchObject({ hitWithin: true })
    expect(compactState.rightOverlayClose?.visibilityProof).toMatchObject({ hitWithin: true })
    expect(compactState.leftToggle).toMatchObject({ display: 'none', hidden: true, inert: true, clientRects: 0 })
    expect(compactState.leftToggle.rect).toMatchObject({ width: 0, height: 0 })
    expect(compactState.rightToggle).toMatchObject({ hidden: true, inert: true })

    const leftResolution = runner.resourceCloseControlResolution(compactState, 'left')
    const rightResolution = runner.resourceCloseControlResolution(compactState, 'right')
    const leftSelection = leftResolution.selection as { control: string; selector: string }
    const rightSelection = rightResolution.selection as { control: string; selector: string }
    expect(leftSelection.control).toBe('overlay-close')
    expect(rightSelection.control).toBe('overlay-close')
    expect(leftSelection.selector).toBe(LEFT_RAIL_SELECTOR)
    expect(rightSelection.selector).toBe(RIGHT_RAIL_SELECTOR)
    expect(leftSelection.selector).not.toBe(rightSelection.selector)
    expect(leftSelection.selector).not.toContain('.adaptive-workspace-shell__toggle--left')

    const { cdp, sent, stateReads } = createControlCloseCdp(compact)
    const { runner: fakeRunner } = createControlCloseRunner(compact)
    const leftClick = await runner.resourceCloseControlClick(cdp, fakeRunner, compactState, 'left', 'compact left close')
    expect(sent).toHaveLength(3)
    expect(sent.map(event => event.method)).toEqual(['Input.dispatchMouseEvent', 'Input.dispatchMouseEvent', 'Input.dispatchMouseEvent'])
    expect(sent[0]).toMatchObject({ x: 334, y: 53 })
    expect(leftClick.probe).toMatchObject({ ready: true, hitWithin: true, edgeHitWithin: true })
    expect(leftClick.probe.hit).toMatchObject({ className: 'adaptive-workspace-shell__overlay-close' })
    expect(leftClick.probe.rect).toMatchObject({ width: 44, height: 44 })
    expect(compact.execute('(' + runner.CONTROL_STATE_EXPRESSION + ').leftOpen')).toBe(false)
    expect(compact.execute('!!document.querySelector(' + JSON.stringify(RIGHT_RAIL_SELECTOR) + ')')).toBe(true)

    const rightClick = await runner.resourceCloseControlClick(cdp, fakeRunner, compactState, 'right', 'compact right close')
    expect(sent).toHaveLength(6)
    expect(sent[3]).toMatchObject({ x: 750, y: 53 })
    expect(rightClick.probe.hit).toMatchObject({ className: 'adaptive-workspace-shell__overlay-close' })
    expect(leftClick.resolution.scope).toBe('.generic-resource-workspace')
    expect(leftClick.resolution.overlayCloseSelector).toBe(LEFT_RAIL_SELECTOR)
    expect(leftClick.resolution.toggleSelector).toBe(LEFT_TOGGLE_SELECTOR)

    const docked = createControlVisibleReadinessDom({ leftOverlay: false, backdrop: false, panelOpacity: 1 })
    const dockedState = docked.execute(runner.CONTROL_STATE_EXPRESSION) as { leftOverlayClose: unknown; leftToggle: { display: string; hidden: boolean } }
    expect(dockedState.leftOverlayClose).toBeNull()
    expect(dockedState.leftToggle).toMatchObject({ display: 'block', hidden: false })
    const dockedResolution = runner.resourceCloseControlResolution(dockedState, 'left')
    const dockedSelection = dockedResolution.selection as { control: string; selector: string }
    expect(dockedSelection.control).toBe('toggle')
    expect(dockedSelection.selector).toBe(LEFT_TOGGLE_SELECTOR)

    const dockedCdp = createControlCloseCdp(docked)
    const dockedClick = await runner.resourceCloseControlClick(dockedCdp.cdp, fakeRunner, dockedState, 'left', 'docked left close')
    expect(dockedCdp.sent[0]).toMatchObject({ x: 42, y: 72 })
    expect(dockedClick.probe.hit).toMatchObject({ className: 'adaptive-workspace-shell__toggle adaptive-workspace-shell__toggle--left' })

    // 关闭后旧 toggle 恢复用于重开：真实关闭行随面板卸载，重开只走恢复的 toggle。
    const reopenCdp = createControlCloseCdp(compact)
    const reopenState = compact.execute(runner.CONTROL_STATE_EXPRESSION) as { leftOpen: boolean; leftToggle: { visibilityProof: { hitWithin: boolean } } | null; leftOverlayClose: unknown }
    expect(reopenState.leftOpen).toBe(false)
    expect(reopenState.leftOverlayClose).toBeNull()
    expect(runner.resourceCloseControlResolution(reopenState, 'left').selection).toMatchObject({ control: 'toggle', selector: LEFT_TOGGLE_SELECTOR })
    const reopened = await runner.resourceCloseControlClick(reopenCdp.cdp, fakeRunner, reopenState, 'left', 'compact left reopen')
    expect(reopened.probe).toMatchObject({ hitWithin: true })
    const reopenedState = compact.execute(runner.CONTROL_STATE_EXPRESSION) as { leftOpen: boolean; leftOverlayClose: { visibilityProof: { hitWithin: boolean } } | null }
    expect(reopenedState.leftOpen).toBe(true)
    expect(reopenedState.leftOverlayClose?.visibilityProof).toMatchObject({ hitWithin: true })
  })

  it('fails closed on a suppressed, hidden, zero-size, or occluded close entry instead of recovering', async () => {
    const { runner: fakeRunner } = createControlCloseRunner(createControlVisibleReadinessDom())

    const occluded = createControlVisibleReadinessDom({ leftOpen: true, toggleSuppressed: true, backdrop: true, panelOpacity: 1 })
    occluded.setRailOccluded(true)
    const occludedCdp = createControlCloseCdp(occluded)
    const occludedState = occluded.execute(runner.CONTROL_STATE_EXPRESSION)
    await expect(runner.resourceCloseControlClick(occludedCdp.cdp, fakeRunner, occludedState, 'left', 'occluded close row')).rejects.toThrow('physical selector is not safely interactable: occluded close row via left overlay close row')
    expect(occludedCdp.sent).toHaveLength(0)

    const zeroRect = createControlVisibleReadinessDom({ leftOpen: true, toggleSuppressed: true, backdrop: true, panelOpacity: 1, railZeroRect: true })
    const zeroRectCdp = createControlCloseCdp(zeroRect)
    await expect(runner.resourceCloseControlClick(zeroRectCdp.cdp, fakeRunner, zeroRect.execute(runner.CONTROL_STATE_EXPRESSION), 'left', 'zero-size close row')).rejects.toThrow('zero-size close row via left overlay close row')
    expect(zeroRectCdp.sent).toHaveLength(0)

    const hiddenRail = createControlVisibleReadinessDom({ leftOpen: true, toggleSuppressed: true, backdrop: true, panelOpacity: 1, railHidden: true })
    const hiddenRailCdp = createControlCloseCdp(hiddenRail)
    await expect(runner.resourceCloseControlClick(hiddenRailCdp.cdp, fakeRunner, hiddenRail.execute(runner.CONTROL_STATE_EXPRESSION), 'left', 'hidden close row')).rejects.toThrow('hidden close row via left overlay close row')
    expect(hiddenRailCdp.sent).toHaveLength(0)

    const suppressedOnly = createControlVisibleReadinessDom({ leftOpen: true, toggleSuppressed: true, backdrop: true, panelOpacity: 1, railAbsent: true })
    const suppressedState = suppressedOnly.execute(runner.CONTROL_STATE_EXPRESSION)
    const suppressedResolution = runner.resourceCloseControlResolution(suppressedState, 'left').selection as { control: string; selector: string | null }
    expect(suppressedResolution).toMatchObject({ control: 'toggle', selector: LEFT_TOGGLE_SELECTOR })
    expect((suppressedState as { leftOverlayClose: unknown }).leftOverlayClose).toBeNull()
    const suppressedCdp = createControlCloseCdp(suppressedOnly)
    await expect(runner.resourceCloseControlClick(suppressedCdp.cdp, fakeRunner, suppressedState, 'left', 'unavailable close')).rejects.toThrow('physical selector is not safely interactable: unavailable close via left header toggle')
    expect(suppressedCdp.sent).toHaveLength(0)

    const obstructedToggle = createControlVisibleReadinessDom({ leftOverlay: false, backdrop: false, panelOpacity: 1, obstructToggle: true })
    const obstructedToggleCdp = createControlCloseCdp(obstructedToggle)
    await expect(runner.resourceCloseControlClick(obstructedToggleCdp.cdp, fakeRunner, obstructedToggle.execute(runner.CONTROL_STATE_EXPRESSION), 'left', 'occluded docked toggle')).rejects.toThrow('occluded docked toggle via left header toggle')
    expect(obstructedToggleCdp.sent).toHaveLength(0)

    const absentSelection = runner.resourceCloseControlResolution({ leftToggle: null, leftOverlayClose: null }, 'left').selection as { control: string; selector: string | null }
    expect(absentSelection).toMatchObject({ control: 'none', selector: null })
    const absentCdp = createControlCloseCdp(obstructedToggle)
    await expect(runner.resourceCloseControlClick(absentCdp.cdp, fakeRunner, { leftToggle: null, leftOverlayClose: null }, 'left', 'absent close')).rejects.toThrow('no available left close control for absent close')
    expect(absentCdp.sent).toHaveLength(0)
  })

  it('requires the real overlay close row in open-state readiness while keeping docked toggle readiness', () => {
    const readyPredicate = runner.buildControlStateVisibleReadyPredicate(runner.CONTROL_STATE_EXPRESSION, 'leftOpen === true', 'left-open')
    const rightPredicate = runner.buildControlStateVisibleReadyPredicate(runner.CONTROL_STATE_EXPRESSION, 'rightOpen === true', 'right-open')
    const ready = (fixture: ReturnType<typeof createControlVisibleReadinessDom>, predicate: string) => fixture.execute(`(() => (${predicate}))()`) as boolean
    expect(readyPredicate).toContain('leftOverlayClose')
    expect(rightPredicate).toContain('rightOverlayClose')

    const compact = createControlVisibleReadinessDom({ leftOpen: true, toggleSuppressed: true, backdrop: true, panelOpacity: 1 })
    expect(ready(compact, readyPredicate)).toBe(true)
    compact.setPanelOpacity(0)
    expect(ready(compact, readyPredicate)).toBe(false)
    compact.setPanelOpacity(1)
    compact.setRailOccluded(true)
    expect(ready(compact, readyPredicate)).toBe(false)
    compact.setRailOccluded(false)

    const hiddenRail = createControlVisibleReadinessDom({ leftOpen: true, toggleSuppressed: true, backdrop: true, panelOpacity: 1, railHidden: true })
    expect(ready(hiddenRail, readyPredicate)).toBe(false)

    const docked = createControlVisibleReadinessDom({ leftOverlay: false, backdrop: false, panelOpacity: 1 })
    expect(docked.execute(`(${runner.CONTROL_STATE_EXPRESSION}).leftOverlayClose`)).toBeNull()
    // 真实 fixture 的 docked 状态：显式 null 的 overlay 关闭行不算存在，诊断的 present/source 必须与真实
    // 入口选择一致（resolveResourceCloseControl 经 controlProbeAttached 同样排除 null），即回退到 toggle。
    // 真实 CONTROL_STATE_EXPRESSION 需要 fixture 的执行上下文（visualViewport 等），因此用 fixture.execute。
    const dockedState = docked.execute(runner.CONTROL_STATE_EXPRESSION) as { leftOpen: boolean; leftOverlayClose: unknown; leftToggle: unknown }
    expect(dockedState.leftOverlayClose).toBeNull()
    expect(runner.controlProbeAttached(dockedState.leftOverlayClose)).toBe(false)
    expect(runner.controlProbeAttached(dockedState.leftToggle)).toBe(true)
    expect((runner.resourceCloseControlResolution(dockedState, 'left').selection as { control: string }).control).toBe('toggle')
    const dockedDiagnostic = docked.execute(`(() => (${runner.buildControlStateDiagnosticPredicate(runner.CONTROL_STATE_EXPRESSION, 'leftOpen === true', 'left-open', { label: 'docked left' })}))()`) as ControlStateDiagnostic
    expect(ready(docked, readyPredicate)).toBe(true)
    expect(dockedDiagnostic).toMatchObject({ status: 'CAPTURED', closeControlPresent: true, closeControlSource: 'leftToggle', closeControlReady: true, closeControlReadyStatus: 'true', panelVisible: true, panelVisibleStatus: 'true', panelSource: 'leftPanel', readyOverall: true })
    expect(dockedDiagnostic.backdropReady).toBe(true)
    expect(dockedDiagnostic.backdropReadyStatus).toBe('true')
    expect(dockedDiagnostic.backdropSource).toBe('backdrop')
    // 只保留一份末态快照：面板状态从 controlState 读取。
    expect(dockedDiagnostic.controlState?.leftPanel?.opacity).toBe(1)
    expect(hasOwn(dockedDiagnostic, 'panel')).toBe(false)

    // 有效 overlay 关闭行：诊断来源与真实选择一致地指向 overlay close row。
    const compactState = compact.execute(runner.CONTROL_STATE_EXPRESSION) as { leftOverlayClose: unknown }
    expect(runner.controlProbeAttached(compactState.leftOverlayClose)).toBe(true)
    expect((runner.resourceCloseControlResolution(compactState, 'left').selection as { control: string }).control).toBe('overlay-close')
    const compactDiagnostic = compact.execute(`(() => (${runner.buildControlStateDiagnosticPredicate(runner.CONTROL_STATE_EXPRESSION, 'leftOpen === true', 'left-open', { label: 'compact left' })}))()`) as ControlStateDiagnostic
    expect(compactDiagnostic).toMatchObject({ status: 'CAPTURED', closeControlPresent: true, closeControlSource: 'leftOverlayClose', closeControlReady: true })

    // 两个入口都不存在：显式 null（overlay/toggle）与键缺失（toggle 未采集）都必须 present=false、来源 unknown，
    // 与 resolveResourceCloseControl 的失败关闭选择一致，且不得猜一个 selector。
    const diagnosticForState = (state: unknown) => new Function(`return (${runner.buildControlStateDiagnosticPredicate(JSON.stringify(state), 'leftOpen === true', 'left-open', { label: 'no close entry' })})`)() as ControlStateDiagnostic
    const noEntryState: Record<string, unknown> = { ...(dockedState as unknown as Record<string, unknown>), leftOverlayClose: null, leftToggle: null }
    expect((runner.resourceCloseControlResolution(noEntryState, 'left').selection as { control: string; selector: string | null }).control).toBe('none')
    const explicitNullEntries = diagnosticForState(noEntryState)
    expect(explicitNullEntries).toMatchObject({ status: 'CAPTURED', closeControlPresent: false, closeControlSource: 'unknown', closeControlReady: null, closeControlReadyStatus: 'unknown', readyOverall: false })
    const missingToggleState: Record<string, unknown> = { ...noEntryState }
    delete missingToggleState.leftToggle
    expect((runner.resourceCloseControlResolution(missingToggleState, 'left').selection as { control: string }).control).toBe('none')
    const missingToggleEntries = diagnosticForState(missingToggleState)
    expect(missingToggleEntries).toMatchObject({ status: 'CAPTURED', closeControlPresent: false, closeControlSource: 'unknown', closeControlReady: null, closeControlReadyStatus: 'unknown', readyOverall: false })

    const rightCompact = createControlVisibleReadinessDom({ rightPanelOpen: true, panelOpacity: 1, leftOpen: false })
    const rightCompactState = rightCompact.execute(runner.CONTROL_STATE_EXPRESSION)
    expect(ready(rightCompact, rightPredicate)).toBe(true)
    expect(runner.overlayCloseControlReady(rightCompactState, 'right')).toBe(true)
    expect((rightCompactState as { leftOverlayClose: unknown }).leftOverlayClose).toBeNull()
    expect(runner.overlayCloseControlReady(rightCompactState, 'left')).toBe(false)
    expect(runner.controlProbeRenderable((rightCompactState as { rightOverlayClose: unknown }).rightOverlayClose)).toBe(true)
    const rightResolution = runner.resourceCloseControlResolution(rightCompactState, 'right').selection as { control: string; selector: string }
    expect(rightResolution).toMatchObject({ control: 'overlay-close', selector: RIGHT_RAIL_SELECTOR })
    expect(rightResolution.selector).not.toBe(LEFT_RAIL_SELECTOR)
    const rightDocked = createControlVisibleReadinessDom({ rightPanelOpen: false, leftOverlay: false, backdrop: false, panelOpacity: 1 })
    const rightDockedState = rightDocked.execute(runner.CONTROL_STATE_EXPRESSION)
    expect(runner.resourceCloseControlResolution(rightDockedState, 'right').selection).toMatchObject({ control: 'toggle', selector: '.generic-resource-workspace .adaptive-workspace-shell__toggle--right' })
  })

  it('accepts only real state changes for left/right control transitions', () => {
    const leftOpen = validControlState()
    const leftClosed = validControlState({ leftOpen: false, leftPanel: null })
    const leftReopened = validControlState({ leftOpen: true, leftPanel: snapshot(), backdrop: snapshot() })
    const rightOpened = validControlState({ rightOpen: true, leftOpen: false, leftPanel: null, rightPanel: snapshot(), detailVisible: true })
    const rightClosed = validControlState({ rightOpen: false, leftOpen: false, leftPanel: null, rightPanel: null, detailVisible: false })
    expect(runner.validateControlTransition(leftOpen, leftClosed, 'left-close')).toBe(true)
    expect(runner.validateControlTransition(leftClosed, leftReopened, 'left-open')).toBe(true)
    expect(runner.validateControlTransition(leftClosed, rightOpened, 'right-open')).toBe(true)
    expect(runner.validateControlTransition(rightOpened, rightClosed, 'right-close')).toBe(true)
    expect(runner.validateControlTransition(rightOpened, validControlState({ rightOpen: false, leftOpen: false, leftPanel: null, rightPanel: null, backdrop: snapshot(), detailVisible: false }), 'right-close')).toBe(false)
    const roundedClosed = validControlState({ leftOpen: false, leftPanel: null, leftToggle: snapshot({ visibilityProof: { ...snapshot().visibilityProof, edgeHitWithin: false } }), rightToggle: snapshot({ visibilityProof: { ...snapshot().visibilityProof, edgeHitWithin: false } }), title: snapshot({ visibilityProof: { ...snapshot().visibilityProof, edgeHitWithin: false } }), card: snapshot({ visibilityProof: { ...snapshot().visibilityProof, edgeHitWithin: false } }) })
    expect(runner.validateControlTransition(leftOpen, roundedClosed, 'left-close')).toBe(true)
    expect(runner.validateControlTransition(leftOpen, leftOpen, 'left-close')).toBe(false)
  })
})
