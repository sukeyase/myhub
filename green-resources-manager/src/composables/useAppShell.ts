/**
 * Round 22C3：App 左侧导航栏布局状态域 —— 可见性、宽度、拖拽状态、派生样式与监听器生命周期的单一实现。
 *
 * 本文件是以下 App 左侧导航栏布局状态/规则/监听的唯一实现：
 * - state.sidebarVisible（默认 true）/ state.sidebarWidth（默认 280）
 * - 拖拽内部状态：isSidebarResizing / sidebarResizeStartX / sidebarResizeStartWidth
 * - startSidebarResize / 内部 mousemove / mouseup 处理：宽度严格限制 100～480 px，
 *   连续 mousemove 使用上一次位置与宽度继续计算（与既有 App 行为一致）
 * - sidebarStyle / sidebarToggleStyle / mainContentStyle 派生样式：
 *   - sidebarStyle：isLoading 或非 home tab 时返回空对象；
 *   - sidebarToggleStyle：left 为 sidebarVisible ? Math.max(8, sidebarWidth - 52) + 'px' : '8px'；
 *   - mainContentStyle：非 home tab 返回空对象；home tab 时 marginLeft 按 sidebarVisible/sidebarWidth 计算；
 * - sidebarWidth < 200 时触发 sidebar-narrow（isSidebarNarrow()）；
 * - mousemove/mouseup 使用同一函数引用精确注册/移除；拖拽期间 document.body cursor=col-resize、
 *   userSelect=none；结束或 dispose()（即使拖拽尚未收到 mouseup）后必须恢复；
 * - start / end / dispose 幂等，不重复注册、不遗留全局监听器。
 *
 * 依赖注入（不复制整个 App 实例；不含 any/as any/@ts-ignore/@ts-nocheck/unknown as X/索引签名逃逸）：
 * - documentHost：Document 所需最小结构接口（仅 addEventListener/removeEventListener）；
 *   生产不传时使用真实 document，测试传 typed mock；
 * - bodyStyle：HTMLElement.style 所需最小结构接口（仅 cursor/userSelect）；
 *   生产不传时使用 document.body.style（body 不可用时安全降级为无操作），测试传 typed mock。
 *
 * App.vue 只保留模板绑定与薄适配（computed 委托本 composable），不再拥有第二份状态或
 * 任何 document mousemove/mouseup 注册逻辑；beforeUnmount 调用 dispose() 完成卸载清理。
 */
import { reactive } from 'vue'

/** 侧边栏宽度下限（px）。 */
export const SIDEBAR_MIN_WIDTH = 100
/** 侧边栏宽度上限（px）。 */
export const SIDEBAR_MAX_WIDTH = 480
/** 侧边栏默认宽度（px）。 */
export const SIDEBAR_DEFAULT_WIDTH = 280
/** sidebar-narrow 触发宽度阈值（严格小于该值）。 */
export const SIDEBAR_NARROW_THRESHOLD = 200
/** sidebarToggleStyle 中 sidebar 可见时的最小 left 偏移（px）。 */
export const SIDEBAR_TOGGLE_MIN_LEFT = 8
/** 窄屏壳层断点（px）。 */
export const APP_SHELL_COMPACT_QUERY = '(max-width: 800px)'

/** document 所需最小结构接口（仅拖拽监听生命周期）。 */
export interface AppShellEventListenerHost {
  addEventListener(type: string, listener: (event: MouseEvent) => void): void
  removeEventListener(type: string, listener: (event: MouseEvent) => void): void
}

/** document.body.style 所需最小结构接口（仅拖拽期间锁定的两个属性）。 */
export interface AppShellBodyStyleTarget {
  cursor: string
  userSelect: string
}

/** matchMedia 变化事件的最小结构。 */
export interface AppShellViewportChangeEvent {
  matches: boolean
}

/** 窄屏媒体查询所需的最小接口。 */
export interface AppShellViewportQueryList {
  readonly matches: boolean
  addEventListener?: (type: 'change', listener: (event: AppShellViewportChangeEvent) => void) => void
  removeEventListener?: (type: 'change', listener: (event: AppShellViewportChangeEvent) => void) => void
  addListener?: (listener: (event: AppShellViewportChangeEvent) => void) => void
  removeListener?: (listener: (event: AppShellViewportChangeEvent) => void) => void
}

/** 窄屏状态所需的最小窗口接口。 */
export interface AppShellViewportHost {
  matchMedia(query: string): AppShellViewportQueryList
}

/** useAppShell 依赖注入（全部可选；生产不传则使用真实 document/body）。 */
export interface AppShellDeps {
  documentHost?: AppShellEventListenerHost
  bodyStyle?: AppShellBodyStyleTarget
  viewportHost?: AppShellViewportHost
}

/** 左侧导航栏布局唯一响应式状态。 */
export interface AppShellState {
  sidebarVisible: boolean
  sidebarWidth: number
  isCompact: boolean
  isSidebarResizing: boolean
  sidebarResizeStartX: number
  sidebarResizeStartWidth: number
}

/** sidebarStyle 所需的 App 页面状态输入（由 App.vue 提供）。 */
export interface AppShellStyleInputs {
  isLoading: boolean
  activeTabIsHome: boolean
}

export interface AppShellApi {
  state: AppShellState
  toggleSidebar(): void
  setSidebarVisible(visible: boolean): void
  startSidebarResize(event: MouseEvent): void
  endSidebarResize(): void
  dispose(): void
  isSidebarNarrow(): boolean
  isCompact(): boolean
  navigationMode(inputs: AppShellStyleInputs): 'hidden' | 'docked' | 'overlay'
  sidebarStyle(inputs: AppShellStyleInputs): Record<string, string>
  sidebarToggleStyle(): Record<string, string>
  mainContentStyle(activeTabIsHome: boolean): Record<string, string>
}

function defaultDocumentHost(): AppShellEventListenerHost | null {
  return typeof document !== 'undefined' ? document : null
}

function defaultBodyStyle(): AppShellBodyStyleTarget | null {
  return typeof document !== 'undefined' && document.body ? document.body.style : null
}

export function useAppShell(deps: AppShellDeps = {}): AppShellApi {
  const documentHost = deps.documentHost ?? defaultDocumentHost()
  const bodyStyle = deps.bodyStyle ?? defaultBodyStyle()
  const viewportQuery = deps.viewportHost && typeof deps.viewportHost.matchMedia === 'function'
    ? deps.viewportHost.matchMedia(APP_SHELL_COMPACT_QUERY)
    : null
  let viewportListenerAttached = false

  const state = reactive<AppShellState>({
    sidebarVisible: viewportQuery ? !viewportQuery.matches : true,
    sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
    isCompact: viewportQuery?.matches ?? false,
    isSidebarResizing: false,
    sidebarResizeStartX: 0,
    sidebarResizeStartWidth: 0,
  })

  function onViewportChange(event: AppShellViewportChangeEvent): void {
    state.isCompact = event.matches
    // 进入窄屏时关闭已展开的面板，离开窄屏时保持关闭，避免尺寸切换自动打开导航。
    if (event.matches) state.sidebarVisible = false
  }

  if (viewportQuery?.addEventListener) {
    viewportQuery.addEventListener('change', onViewportChange)
    viewportListenerAttached = true
  } else if (viewportQuery?.addListener) {
    viewportQuery.addListener(onViewportChange)
    viewportListenerAttached = true
  }

  function removeViewportListener(): void {
    if (!viewportListenerAttached) return
    if (viewportQuery?.removeEventListener) {
      viewportQuery.removeEventListener('change', onViewportChange)
    } else if (viewportQuery?.removeListener) {
      viewportQuery.removeListener(onViewportChange)
    }
    viewportListenerAttached = false
  }

  /** 连续拖拽：以上一次位置与宽度继续计算（与既有 App 行为一致），并严格限制 100～480。 */
  function onSidebarResizeMove(event: MouseEvent): void {
    if (!state.isSidebarResizing) return
    const delta = event.clientX - state.sidebarResizeStartX
    const next = Math.max(
      SIDEBAR_MIN_WIDTH,
      Math.min(SIDEBAR_MAX_WIDTH, state.sidebarResizeStartWidth + delta),
    )
    state.sidebarWidth = next
    state.sidebarResizeStartX = event.clientX
    state.sidebarResizeStartWidth = next
  }

  /** 精确移除监听器（与注册使用同一函数引用）并恢复 body 样式；幂等。 */
  function removeResizeListeners(): void {
    if (!documentHost) return
    documentHost.removeEventListener('mousemove', onSidebarResizeMove)
    documentHost.removeEventListener('mouseup', onSidebarResizeEnd)
  }

  /** 恢复拖拽期间锁定的 body 样式；幂等。 */
  function restoreBodyStyle(): void {
    if (!bodyStyle) return
    bodyStyle.cursor = ''
    bodyStyle.userSelect = ''
  }

  function onSidebarResizeEnd(): void {
    state.isSidebarResizing = false
    removeResizeListeners()
    restoreBodyStyle()
  }

  function startSidebarResize(event: MouseEvent): void {
    // 幂等：拖拽进行中重复 start 直接忽略，避免重复注册或重置拖拽基线
    if (state.isSidebarResizing) return
    state.isSidebarResizing = true
    state.sidebarResizeStartX = event.clientX
    state.sidebarResizeStartWidth = state.sidebarWidth
    if (documentHost) {
      documentHost.addEventListener('mousemove', onSidebarResizeMove)
      documentHost.addEventListener('mouseup', onSidebarResizeEnd)
    }
    if (bodyStyle) {
      bodyStyle.cursor = 'col-resize'
      bodyStyle.userSelect = 'none'
    }
  }

  function toggleSidebar(): void {
    state.sidebarVisible = !state.sidebarVisible
  }

  function setSidebarVisible(visible: boolean): void {
    state.sidebarVisible = visible
  }

  /** 结束拖拽（等价于 mouseup 处理）。 */
  function endSidebarResize(): void {
    onSidebarResizeEnd()
  }

  /**
   * 卸载/结束清理：即使拖拽尚未收到 mouseup，也移除监听器并恢复 body 样式；
   * 幂等，可安全重复调用。
   */
  function dispose(): void {
    state.isSidebarResizing = false
    removeResizeListeners()
    restoreBodyStyle()
    removeViewportListener()
  }

  /** sidebarWidth < 200 时触发 sidebar-narrow（与既有 App 规则一致）。 */
  function isSidebarNarrow(): boolean {
    return state.sidebarWidth < SIDEBAR_NARROW_THRESHOLD
  }

  function isCompact(): boolean {
    return state.isCompact
  }

  function navigationMode(inputs: AppShellStyleInputs): 'hidden' | 'docked' | 'overlay' {
    if (inputs.isLoading || !inputs.activeTabIsHome || !state.sidebarVisible) return 'hidden'
    return state.isCompact ? 'overlay' : 'docked'
  }

  function sidebarStyle(inputs: AppShellStyleInputs): Record<string, string> {
    if (inputs.isLoading || !inputs.activeTabIsHome) return {}
    return { width: state.sidebarWidth + 'px', minWidth: state.sidebarWidth + 'px' }
  }

  function sidebarToggleStyle(): Record<string, string> {
    return {
      left: state.sidebarVisible ? Math.max(SIDEBAR_TOGGLE_MIN_LEFT, state.sidebarWidth - 52) + 'px' : '8px',
    }
  }

  function mainContentStyle(activeTabIsHome: boolean): Record<string, string> {
    if (!activeTabIsHome) return {}
    return { marginLeft: state.sidebarVisible ? state.sidebarWidth + 'px' : '0px' }
  }

  return {
    state,
    toggleSidebar,
    setSidebarVisible,
    startSidebarResize,
    endSidebarResize,
    dispose,
    isSidebarNarrow,
    isCompact,
    navigationMode,
    sidebarStyle,
    sidebarToggleStyle,
    mainContentStyle,
  }
}
