<script lang="ts">
let nextWorkspaceShellId = 0
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import AppIcon from '../common/AppIcon.vue'
import i18n from '../../locales'
import {
  WORKSPACE_PANEL_BOUNDS,
  type WorkspacePanelSide,
} from '../../composables/useWorkspacePanels'

type ViewportMode = 'desktop' | 'tablet' | 'compact'
type WorkspaceMessageKey =
  | 'common.workspace.showPanel'
  | 'common.workspace.collapsePanel'
  | 'common.workspace.closePanel'
  | 'common.workspace.resizePanel'
  | 'common.workspace.closeOpenPanels'
  | 'common.workspace.navigationPanel'
  | 'common.workspace.detailsPanel'
  | 'common.workspace.retry'
  | 'common.workspace.restorePanelWidth'

const props = withDefaults(
  defineProps<{
    leftOpen: boolean
    rightOpen: boolean
    leftLabel?: string
    rightLabel?: string
    idPrefix?: string
    hideLeftToggle?: boolean
    hideRightToggle?: boolean
    overlayCloseRail?: boolean
    resizable?: boolean
    leftWidthRem?: number
    rightWidthRem?: number
    leftWidthMinRem?: number
    rightWidthMinRem?: number
    leftWidthMaxRem?: number
    rightWidthMaxRem?: number
    layoutPressure?: boolean
    persistenceError?: string
    persistenceRetryLabel?: string
  }>(),
  {
    hideLeftToggle: false,
    hideRightToggle: false,
    overlayCloseRail: false,
    resizable: false,
    layoutPressure: false,
    persistenceError: '',
  },
)

const emit = defineEmits<{
  'update:leftOpen': [open: boolean]
  'update:rightOpen': [open: boolean]
  'viewport-mode': [mode: ViewportMode]
  'update:host-width': [width: number]
  'resize-start': [side: WorkspacePanelSide]
  'update:left-width-rem': [width: number]
  'update:right-width-rem': [width: number]
  'commit:left-width-rem': [width: number]
  'commit:right-width-rem': [width: number]
  'cancel:left-width-rem': []
  'cancel:right-width-rem': []
  'retry:persistence': []
}>()

function translateWorkspaceMessage(key: WorkspaceMessageKey, panel?: string): string {
  void i18n.global.locale.value
  if (panel === undefined) return i18n.global.t(key)
  return i18n.global.t(key, { panel })
}

const viewportMode = ref<ViewportMode>('desktop')
const instanceId = ++nextWorkspaceShellId
const safeIdPrefix = computed(() => {
  const requested = props.idPrefix?.trim()
  return requested && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(requested)
    ? requested
    : `adaptive-workspace-${instanceId}`
})
const leftPanelId = computed(() => `${safeIdPrefix.value}-left-panel`)
const rightPanelId = computed(() => `${safeIdPrefix.value}-right-panel`)
const resolvedLeftLabel = computed(() =>
  props.leftLabel !== undefined
    ? props.leftLabel
    : translateWorkspaceMessage('common.workspace.navigationPanel'),
)
const resolvedRightLabel = computed(() =>
  props.rightLabel !== undefined
    ? props.rightLabel
    : translateWorkspaceMessage('common.workspace.detailsPanel'),
)
const resolvedPersistenceRetryLabel = computed(() =>
  props.persistenceRetryLabel !== undefined
    ? props.persistenceRetryLabel
    : translateWorkspaceMessage('common.workspace.retry'),
)
const leftToggleLabel = computed(() =>
  translateWorkspaceMessage(
    props.leftOpen ? 'common.workspace.collapsePanel' : 'common.workspace.showPanel',
    resolvedLeftLabel.value,
  ),
)
const rightToggleLabel = computed(() =>
  translateWorkspaceMessage(
    props.rightOpen ? 'common.workspace.collapsePanel' : 'common.workspace.showPanel',
    resolvedRightLabel.value,
  ),
)
const closeOpenPanelsLabel = computed(() =>
  translateWorkspaceMessage('common.workspace.closeOpenPanels'),
)
const leftOverlayCloseLabel = computed(() =>
  translateWorkspaceMessage('common.workspace.closePanel', resolvedLeftLabel.value),
)
const rightOverlayCloseLabel = computed(() =>
  translateWorkspaceMessage('common.workspace.closePanel', resolvedRightLabel.value),
)
const leftResizeLabel = computed(() =>
  translateWorkspaceMessage('common.workspace.resizePanel', resolvedLeftLabel.value),
)
const rightResizeLabel = computed(() =>
  translateWorkspaceMessage('common.workspace.resizePanel', resolvedRightLabel.value),
)
const leftResizeResetLabel = computed(() =>
  translateWorkspaceMessage('common.workspace.restorePanelWidth', resolvedLeftLabel.value),
)
const rightResizeResetLabel = computed(() =>
  translateWorkspaceMessage('common.workspace.restorePanelWidth', resolvedRightLabel.value),
)
let compactQuery: MediaQueryList | undefined
let tabletQuery: MediaQueryList | undefined
const workspaceStyle = computed<Record<string, string>>(() => {
  const styles: Record<string, string> = {}
  if (props.leftWidthRem !== undefined) styles['--workspace-left-width'] = `${props.leftWidthRem}rem`
  if (props.rightWidthRem !== undefined) styles['--workspace-right-width'] = `${props.rightWidthRem}rem`
  return styles
})
let hostResizeObserver: ResizeObserver | null = null

const leftOverlay = computed(
  () => viewportMode.value === 'compact' || props.layoutPressure,
)
const rightOverlay = computed(
  () => viewportMode.value !== 'desktop' || props.layoutPressure,
)
const overlayVisible = computed(
  () => (leftOverlay.value && props.leftOpen) || (rightOverlay.value && props.rightOpen),
)

/**
 * 窄窗浮层打开时的单一关闭入口约束。
 *
 * 只有 opt-in 的 overlayCloseRail 消费者，在“对应面板正处于浮层模式且已打开”时，
 * 才抑制 header 上的旧 toggle（它在浮层坐标下会浮到面板/树首节点之上）。
 * 面板关闭或回到 desktop 后恢复；未 opt-in 的消费者与 desktop 行为完全不变。
 */
const leftToggleSuppressed = computed(
  () => props.overlayCloseRail && leftOverlay.value && props.leftOpen,
)
const rightToggleSuppressed = computed(
  () => props.overlayCloseRail && rightOverlay.value && props.rightOpen,
)

type OverlaySide = 'left' | 'right'

interface PendingFocusReturn {
  side: OverlaySide
  /** 发起关闭时拥有焦点的元素（关闭控件被移除后会回落到 body，因此不能留到结算时再判断）。 */
  owner: Element | null
  /** 发起关闭时焦点是否确实在 shell 内：决定本次是否属于“面板/关闭控件发起的关闭”。 */
  insideShell: boolean
  /** 本次关闭请求后是否发生过主动移焦（打开高层弹窗、用户自己点走等）。 */
  focusMovedAway: boolean
  /** 该请求持有的 document focusin 监听器；必须与 add 时的同一引用成对 remove。 */
  listener: (() => void) | null
}

const leftToggle = ref<HTMLButtonElement | null>(null)
const rightToggle = ref<HTMLButtonElement | null>(null)
const shellRoot = ref<HTMLElement | null>(null)
/**
 * 单一在途回焦请求：新请求直接取代旧请求，使过期回焦自然失效，
 * 不需要布尔 pending，也不会忽略后一次关闭操作。
 */
let pendingFocusReturn: PendingFocusReturn | null = null

let activeResizeSide: WorkspacePanelSide | null = null
let activeResizePointerId: number | null = null
let activeResizeTarget: HTMLElement | null = null
let activeResizeWidth: number | null = null
let activeResizeStartClientX: number | null = null
let activeResizeStartWidth: number | null = null
let keyboardResize: { side: WorkspacePanelSide; last: number } | null = null
let bodyCursorBeforeResize: string | null = null
let bodyUserSelectBeforeResize: string | null = null
let resizeBlurListenerAttached = false

/** 项目内无 aria-modal 的 class 式对话框结构（FunModal/FunConfirmDialog/FunAlert/GRV/InsertDrive）。 */
const PROJECT_MODAL_SELECTOR =
  '.fun-modal__overlay, .fun-confirm-overlay, .fun-alert-overlay, .grm-dialog-overlay, .insert-drive-overlay'

/** 元素自身或祖先是否不可见（hidden/inert 属性、inline 或 class 级 display:none）。 */
function isHiddenInTree(element: Element): boolean {
  const view = typeof window === 'undefined' ? null : window
  let node: Element | null = element
  while (node !== null && node !== document.body) {
    if (node.hasAttribute('hidden') || node.hasAttribute('inert')) return true
    const inline = (node as HTMLElement).style
    if (inline !== undefined && inline !== null && inline.display === 'none') return true
    if (view !== null && typeof view.getComputedStyle === 'function') {
      const computed = view.getComputedStyle(node as HTMLElement)
      if (computed !== undefined && computed !== null && computed.display === 'none') return true
    }
    node = node.parentElement
  }
  return false
}

/**
 * 当前是否存在真正活动的高层弹窗（原生 dialog[open]、aria-modal 或项目内对话框结构）。
 * 已隐藏/不可见的弹窗 DOM 不算活动弹窗。
 */
function hasActiveModal(): boolean {
  const doc = typeof document === 'undefined' ? null : document
  if (doc === null) return false
  const candidates = doc.querySelectorAll<HTMLElement>(
    'dialog[open], [aria-modal="true"], ' + PROJECT_MODAL_SELECTOR,
  )
  for (const candidate of Array.from(candidates)) {
    if (!candidate.isConnected) continue
    if (isHiddenInTree(candidate)) continue
    return true
  }
  return false
}

/**
 * 只在元素实际可聚焦时才回焦：存在、已连接，且自身与祖先都未被 hidden/inert/CSS 隐藏。
 * 祖先不可用时同样不强抢（与目标自身同样处理）。
 */
function isToggleAvailable(toggle: HTMLButtonElement | null): toggle is HTMLButtonElement {
  if (toggle === null) return false
  if (typeof toggle.focus !== 'function') return false
  if (!toggle.isConnected) return false
  if (isHiddenInTree(toggle)) return false
  return true
}

/** 发起关闭时焦点是否确实在 shell 内（浮层关闭控件或面板内容）。 */
function isFocusInsideShell(): boolean {
  return shellRoot.value !== null && shellRoot.value.contains(document.activeElement)
}

function toggleForSide(side: OverlaySide): HTMLButtonElement | null {
  return side === 'left' ? leftToggle.value : rightToggle.value
}

function isPanelOpenForSide(side: OverlaySide) {
  return side === 'left' ? props.leftOpen : props.rightOpen
}

function isOverlayForSide(side: OverlaySide) {
  return side === 'left' ? leftOverlay.value : rightOverlay.value
}

/** 释放该请求持有的 focusin 监听器；成功/拒绝/重开/目标不可用/被取代/卸载都走这里。 */
function releasePendingListener(pending: PendingFocusReturn) {
  if (pending.listener === null) return
  document.removeEventListener('focusin', pending.listener, { capture: true })
  pending.listener = null
}

/**
 * 关闭浮层后，把焦点交回恢复可用的原 toggle（仅在本批 opt-in 且确实关闭时）。
 * 必须等父组件确实把对应 props 置为关闭（受控确认）后才落焦；props 未确认或面板重开都不回焦。
 * 所有结束路径都在 finally 中成对释放监听器，不依赖 once 等下一次用户 focus。
 */
async function runFocusReturn(pending: PendingFocusReturn) {
  try {
    // 第一次 tick：父组件状态更新排队；第二次 tick：父组件重渲染把新 props 交给本组件
    await nextTick()
    await nextTick()
    // 期间出现新请求（取代旧请求）或组件卸载：本次已过期
    if (pendingFocusReturn !== pending) return
    // 父 props 尚未确认关闭（未接受关闭或被立即重开）：不回焦，并结束本次请求
    if (isPanelOpenForSide(pending.side)) return
    // 焦点已被别处接管（用户主动移焦、高层弹窗出现等）：不回焦
    if (pending.focusMovedAway) return
    if (hasActiveModal()) return
    // 本次关闭必须由 shell 内的面板/关闭控件发起；发起时焦点就在 shell 外则不回焦。
    // 这里用发起时捕获的 insideShell：关闭控件被移除后 activeElement 已回落到 body。
    if (pending.owner === null || !pending.insideShell) return
    const toggle = toggleForSide(pending.side)
    if (!isToggleAvailable(toggle)) return
    toggle.focus()
  } finally {
    releasePendingListener(pending)
    if (pendingFocusReturn === pending) pendingFocusReturn = null
  }
}

/**
 * 为已获准的显式关闭入口排队一次回焦。
 * 默认未 opt-in、焦点不在 shell 内或已有活动弹窗时不产生焦点副作用。
 */
function requestFocusReturn(side: OverlaySide) {
  // 已有活动高层弹窗时，不注册回焦
  if (hasActiveModal()) return
  // 焦点本就在 shell 外（例如页面其它区域的可用控件）时不注册，避免 global Escape 抢焦
  if (!isFocusInsideShell()) return
  // 同一时刻只保留一个在途请求：新的直接取代旧的并立刻释放旧监听器
  if (pendingFocusReturn !== null) releasePendingListener(pendingFocusReturn)
  const pending: PendingFocusReturn = {
    side,
    owner: document.activeElement,
    insideShell: isFocusInsideShell(),
    focusMovedAway: false,
    listener: null,
  }
  const listener = () => {
    if (pendingFocusReturn === pending) pending.focusMovedAway = true
  }
  pending.listener = listener
  pendingFocusReturn = pending
  document.addEventListener('focusin', listener, { capture: true })
  void runFocusReturn(pending)
}

/** 浮层关闭行与 Escape 继续只为 opt-in 且已打开的浮层排队回焦。 */
function requestOverlayClose(side: OverlaySide) {
  if (!props.overlayCloseRail || !isOverlayForSide(side) || !isPanelOpenForSide(side)) return
  requestFocusReturn(side)
}

/** 资源详情的显式 dock 关闭入口；只开放右侧 docked 面板。 */
function requestDockedRightClose() {
  if (!props.overlayCloseRail || rightOverlay.value || !props.rightOpen) return
  requestFocusReturn('right')
}

function resizeBoundsFor(side: WorkspacePanelSide): { min: number; max: number } {
  const defaults = WORKSPACE_PANEL_BOUNDS[side]
  const min = side === 'left'
    ? props.leftWidthMinRem ?? defaults.min
    : props.rightWidthMinRem ?? defaults.min
  const requestedMax = side === 'left'
    ? props.leftWidthMaxRem ?? defaults.max
    : props.rightWidthMaxRem ?? defaults.max
  return { min, max: Math.max(min, requestedMax) }
}

function resizeWidthFor(side: WorkspacePanelSide): number {
  const width = side === 'left' ? props.leftWidthRem : props.rightWidthRem
  return width ?? WORKSPACE_PANEL_BOUNDS[side].default
}

function canResetResizeWidth(side: WorkspacePanelSide): boolean {
  const width = side === 'left' ? props.leftWidthRem : props.rightWidthRem
  const defaultWidth = clampResizeWidth(side, WORKSPACE_PANEL_BOUNDS[side].default)
  return width !== undefined && Math.abs(width - defaultWidth) > 0.25
}

function resizeNowFor(side: WorkspacePanelSide): number {
  if (activeResizeSide === side && activeResizeWidth !== null) return activeResizeWidth
  if (keyboardResize?.side === side) return keyboardResize.last
  return resizeWidthFor(side)
}

function resizePanelFor(side: WorkspacePanelSide): HTMLElement | null {
  return shellRoot.value?.querySelector<HTMLElement>(`[data-workspace-panel="${side}"]`) ?? null
}

function clampResizeWidth(side: WorkspacePanelSide, width: number): number {
  const bounds = resizeBoundsFor(side)
  return Math.min(bounds.max, Math.max(bounds.min, width))
}

function currentRootFontSizePx(): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 16
  const value = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize)
  return Number.isFinite(value) && value > 0 ? value : 16
}

function emitResizeUpdate(side: WorkspacePanelSide, width: number): void {
  if (side === 'left') emit('update:left-width-rem', width)
  else emit('update:right-width-rem', width)
}

function emitResizeCommit(side: WorkspacePanelSide, width: number): void {
  if (side === 'left') emit('commit:left-width-rem', width)
  else emit('commit:right-width-rem', width)
}

function emitResizeCancel(side: WorkspacePanelSide): void {
  if (side === 'left') emit('cancel:left-width-rem')
  else emit('cancel:right-width-rem')
}

function throwResizeErrors(errors: unknown[], message: string): void {
  if (errors.length === 1) throw errors[0]
  if (errors.length > 1) {
    const combined = new Error(message) as Error & { errors: unknown[] }
    combined.name = 'AggregateError'
    combined.errors = errors
    throw combined
  }
}

function lockResizeBody(): void {
  if (typeof document === 'undefined' || document.body === null) return
  bodyCursorBeforeResize = document.body.style.cursor
  bodyUserSelectBeforeResize = document.body.style.userSelect
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
}

function restoreResizeBody(): void {
  const cursor = bodyCursorBeforeResize
  const userSelect = bodyUserSelectBeforeResize
  bodyCursorBeforeResize = null
  bodyUserSelectBeforeResize = null
  if (typeof document === 'undefined' || document.body === null) return
  const errors: unknown[] = []
  try {
    if (cursor !== null) document.body.style.cursor = cursor
  } catch (error) {
    errors.push(error)
  }
  try {
    if (userSelect !== null) document.body.style.userSelect = userSelect
  } catch (error) {
    errors.push(error)
  }
  throwResizeErrors(errors, 'Could not restore page styles after workspace resize')
}

function ensureResizeBlurListener(): void {
  if (resizeBlurListenerAttached) return
  window.addEventListener('blur', handleWindowBlur)
  resizeBlurListenerAttached = true
}

function removeResizeBlurListenerIfIdle(): void {
  if (!resizeBlurListenerAttached || activeResizeSide !== null || keyboardResize !== null) return
  window.removeEventListener('blur', handleWindowBlur)
  resizeBlurListenerAttached = false
}

function removePointerResizeListeners(target: HTMLElement | null): void {
  window.removeEventListener('pointermove', handlePointerMove)
  window.removeEventListener('pointerup', handlePointerUp)
  window.removeEventListener('pointercancel', handlePointerCancel)
  target?.removeEventListener('lostpointercapture', handleLostPointerCapture)
}

function beginPointerResize(side: WorkspacePanelSide, event: PointerEvent): void {
  if (!props.resizable || isOverlayForSide(side)) return
  if (activeResizeSide !== null) cancelPointerResize()
  if (keyboardResize !== null) cancelKeyboardResize()
  event.preventDefault()
  activeResizeSide = side
  activeResizePointerId = event.pointerId
  activeResizeTarget = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  activeResizeStartClientX = event.clientX
  activeResizeStartWidth = resizeWidthFor(side)
  activeResizeWidth = resizeWidthFor(side)

  try {
    emit('resize-start', side)
    lockResizeBody()
    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerUp)
    window.addEventListener('pointercancel', handlePointerCancel)
    activeResizeTarget?.addEventListener('lostpointercapture', handleLostPointerCapture)
    ensureResizeBlurListener()
    activeResizeTarget?.setPointerCapture?.(event.pointerId)
  } catch (error) {
    const errors: unknown[] = [error]
    try {
      finishPointerResize(false)
    } catch (cleanupError) {
      errors.push(cleanupError)
    }
    throwResizeErrors(errors, 'Pointer resize setup and cleanup both failed')
  }
}

function handlePointerMove(event: PointerEvent): void {
  if (activeResizeSide === null || activeResizePointerId !== event.pointerId) return
  if (resizePanelFor(activeResizeSide) === null) return
  if (activeResizeStartClientX === null || activeResizeStartWidth === null) return
  const deltaPx = activeResizeSide === 'left'
    ? event.clientX - activeResizeStartClientX
    : activeResizeStartClientX - event.clientX
  const width = clampResizeWidth(
    activeResizeSide,
    activeResizeStartWidth + deltaPx / currentRootFontSizePx(),
  )
  activeResizeWidth = width
  emitResizeUpdate(activeResizeSide, width)
}

function finishPointerResize(commit: boolean): void {
  const side = activeResizeSide
  if (side === null) return
  const width = activeResizeWidth ?? resizeWidthFor(side)
  const target = activeResizeTarget
  const pointerId = activeResizePointerId
  activeResizeSide = null
  activeResizePointerId = null
  activeResizeTarget = null
  activeResizeWidth = null
  activeResizeStartClientX = null
  activeResizeStartWidth = null

  const errors: unknown[] = []
  const cleanup = (action: () => void) => {
    try {
      action()
    } catch (error) {
      errors.push(error)
    }
  }
  cleanup(() => removePointerResizeListeners(target))
  cleanup(restoreResizeBody)
  cleanup(removeResizeBlurListenerIfIdle)
  if (target !== null && pointerId !== null) {
    cleanup(() => {
      if (target.hasPointerCapture?.(pointerId)) target.releasePointerCapture?.(pointerId)
    })
  }

  if (errors.length > 0) {
    cleanup(() => emitResizeCancel(side))
    throwResizeErrors(errors, 'Pointer resize cleanup failed')
    return
  }
  if (commit) emitResizeCommit(side, width)
  else emitResizeCancel(side)
}

function handlePointerUp(event: PointerEvent): void {
  if (activeResizePointerId !== event.pointerId) return
  finishPointerResize(true)
}

function handlePointerCancel(event: PointerEvent): void {
  if (activeResizePointerId !== event.pointerId) return
  finishPointerResize(false)
}

function handleLostPointerCapture(event: PointerEvent): void {
  if (activeResizeTarget !== event.currentTarget || activeResizePointerId !== event.pointerId) return
  finishPointerResize(false)
}

function cancelPointerResize(): void {
  finishPointerResize(false)
}

function beginKeyboardResize(side: WorkspacePanelSide): void {
  if (keyboardResize !== null && keyboardResize.side !== side) cancelKeyboardResize()
  if (keyboardResize !== null) return
  if (activeResizeSide !== null) cancelPointerResize()
  const width = resizeWidthFor(side)
  keyboardResize = { side, last: width }
  try {
    ensureResizeBlurListener()
    emit('resize-start', side)
  } catch (error) {
    const errors: unknown[] = [error]
    keyboardResize = null
    try {
      removeResizeBlurListenerIfIdle()
    } catch (cleanupError) {
      errors.push(cleanupError)
    }
    try {
      emitResizeCancel(side)
    } catch (cleanupError) {
      errors.push(cleanupError)
    }
    throwResizeErrors(errors, 'Keyboard resize setup and cleanup both failed')
  }
}

function cancelKeyboardResize(): void {
  const current = keyboardResize
  if (current === null) return
  keyboardResize = null
  const errors: unknown[] = []
  try {
    removeResizeBlurListenerIfIdle()
  } catch (error) {
    errors.push(error)
  }
  try {
    emitResizeCancel(current.side)
  } catch (error) {
    errors.push(error)
  }
  throwResizeErrors(errors, 'Keyboard resize cancellation failed')
}

function handleWindowBlur(): void {
  const errors: unknown[] = []
  try {
    cancelPointerResize()
  } catch (error) {
    errors.push(error)
  }
  try {
    cancelKeyboardResize()
  } catch (error) {
    errors.push(error)
  }
  throwResizeErrors(errors, 'Pointer and keyboard resize cancellation both failed')
}

function handleSeparatorKeydown(side: WorkspacePanelSide, event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    if (keyboardResize?.side === side) cancelKeyboardResize()
    event.preventDefault()
    return
  }
  const isArrow = event.key === 'ArrowLeft' || event.key === 'ArrowRight'
  const isBoundary = event.key === 'Home' || event.key === 'End'
  if (!isArrow && !isBoundary) return
  event.preventDefault()
  beginKeyboardResize(side)
  if (keyboardResize === null) return
  const bounds = resizeBoundsFor(side)
  const nextWidth = isBoundary
    ? event.key === 'Home' ? bounds.min : bounds.max
    : keyboardResize.last + (
      side === 'left'
        ? event.key === 'ArrowRight' ? 1 : -1
        : event.key === 'ArrowLeft' ? 1 : -1
    ) * (event.shiftKey ? 2 : 0.5)
  const width = clampResizeWidth(side, nextWidth)
  keyboardResize.last = width
  emitResizeUpdate(side, width)
}

function handleSeparatorKeyup(side: WorkspacePanelSide, event: KeyboardEvent): void {
  if (keyboardResize?.side !== side) return
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const width = keyboardResize.last
  keyboardResize = null
  removeResizeBlurListenerIfIdle()
  emitResizeCommit(side, width)
}

function handleSeparatorBlur(side: WorkspacePanelSide): void {
  if (keyboardResize?.side !== side) return
  const width = keyboardResize.last
  keyboardResize = null
  removeResizeBlurListenerIfIdle()
  emitResizeCommit(side, width)
}

function resetResizeWidth(side: WorkspacePanelSide, event: MouseEvent): void {
  if (activeResizeSide !== null) cancelPointerResize()
  if (keyboardResize !== null) cancelKeyboardResize()
  const width = clampResizeWidth(side, WORKSPACE_PANEL_BOUNDS[side].default)
  if (event.currentTarget === document.activeElement) {
    resizePanelFor(side)?.querySelector<HTMLElement>('.adaptive-workspace-shell__resize-handle')?.focus()
  }
  emit('resize-start', side)
  emitResizeUpdate(side, width)
  emitResizeCommit(side, width)
}

function reportHostWidth(): void {
  if (shellRoot.value === null) return
  const rect = shellRoot.value.getBoundingClientRect()
  const width = shellRoot.value.clientWidth > 0 ? shellRoot.value.clientWidth : rect.width
  if (width > 0) emit('update:host-width', width)
}

function updateViewportMode() {
  viewportMode.value = compactQuery?.matches
    ? 'compact'
    : tabletQuery?.matches
      ? 'tablet'
      : 'desktop'
  emit('viewport-mode', viewportMode.value)
}

function toggleLeft() {
  emit('update:leftOpen', !props.leftOpen)
}

function toggleRight() {
  emit('update:rightOpen', !props.rightOpen)
}

/** 浮层内关闭行：唯一可用的对应关闭入口；关闭后按所有权规则交回焦点。 */
function closeLeftOverlay() {
  requestOverlayClose('left')
  emit('update:leftOpen', false)
}

function closeRightOverlay() {
  requestOverlayClose('right')
  emit('update:rightOpen', false)
}

/** 右 slot 的显式关闭回调：保留原受控事件，按当前布局选择已有回焦资格。 */
function closeRightPanelFromSlot() {
  if (rightOverlay.value) requestOverlayClose('right')
  else requestDockedRightClose()
  emit('update:rightOpen', false)
}

function closeOverlays() {
  if (leftOverlay.value && props.leftOpen) emit('update:leftOpen', false)
  if (rightOverlay.value && props.rightOpen) emit('update:rightOpen', false)
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented) return
  if (activeResizeSide !== null) {
    event.preventDefault()
    cancelPointerResize()
    return
  }
  if (keyboardResize !== null) {
    event.preventDefault()
    cancelKeyboardResize()
    return
  }
  if (!overlayVisible.value) return
  // 事件所有权：本监听器注册在 window 冒泡阶段，是本次键盘事件链的末端。
  // 内部消费者（如分类“更多”菜单）已 preventDefault 并自己完成关闭/回焦时，
  // 这里不得再关闭左右浮层，也不得注册新的回焦请求去抢焦。
  event.preventDefault()
  // 只为本批 opt-in 且本次会真正关闭的浮层注册回焦，且与 closeOverlays 的关闭顺序一致（先左后右）
  if (props.overlayCloseRail) {
    const closing: OverlaySide | null =
      leftOverlay.value && props.leftOpen ? 'left' : rightOverlay.value && props.rightOpen ? 'right' : null
    if (closing !== null) requestOverlayClose(closing)
  }
  closeOverlays()
}

function closeBackdrop() {
  // backdrop 是鼠标/指针入口：保留原有关闭行为，不在这里抢占键盘焦点。
  closeOverlays()
}

onMounted(() => {
  if (typeof window.matchMedia === 'function') {
    compactQuery = window.matchMedia('(max-width: 800px)')
    tabletQuery = window.matchMedia('(max-width: 1100px)')
    updateViewportMode()
    compactQuery.addEventListener('change', updateViewportMode)
    tabletQuery.addEventListener('change', updateViewportMode)
  } else {
    viewportMode.value = window.innerWidth <= 800 ? 'compact' : window.innerWidth <= 1100 ? 'tablet' : 'desktop'
    emit('viewport-mode', viewportMode.value)
  }
  window.addEventListener('keydown', handleKeydown)
  {
    // Host geometry also protects fixed-width consumers; resizing remains opt-in.
    reportHostWidth()
    window.addEventListener('resize', reportHostWidth)
    if (typeof ResizeObserver !== 'undefined' && shellRoot.value !== null) {
      try {
        hostResizeObserver = new ResizeObserver(reportHostWidth)
        hostResizeObserver.observe(shellRoot.value)
      } catch (error) {
        const errors: unknown[] = [error]
        try {
          hostResizeObserver?.disconnect()
        } catch (cleanupError) {
          errors.push(cleanupError)
        }
        hostResizeObserver = null
        try {
          window.removeEventListener('resize', reportHostWidth)
        } catch (cleanupError) {
          errors.push(cleanupError)
        }
        throwResizeErrors(errors, 'Workspace shell resize observer setup failed')
      }
    }
  }
})

onBeforeUnmount(() => {
  const resizeErrors: unknown[] = []
  const cleanup = (action: () => void) => {
    try {
      action()
    } catch (error) {
      resizeErrors.push(error)
    }
  }
  cleanup(cancelPointerResize)
  cleanup(cancelKeyboardResize)
  cleanup(removeResizeBlurListenerIfIdle)
  cleanup(() => hostResizeObserver?.disconnect())
  hostResizeObserver = null
  cleanup(() => window.removeEventListener('resize', reportHostWidth))
  // 卸载即让在途回焦过期，并成对释放 focusin 监听器（不依赖 once/等待下一次用户 focus）
  if (pendingFocusReturn !== null) {
    const pending = pendingFocusReturn
    pendingFocusReturn = null
    cleanup(() => releasePendingListener(pending))
  }
  cleanup(() => compactQuery?.removeEventListener('change', updateViewportMode))
  cleanup(() => tabletQuery?.removeEventListener('change', updateViewportMode))
  cleanup(() => window.removeEventListener('keydown', handleKeydown))
  throwResizeErrors(resizeErrors, 'Workspace shell resize cleanup failed during unmount')
})
</script>

<template>
  <section
    ref="shellRoot"
    class="adaptive-workspace-shell"
    :class="[
      `adaptive-workspace-shell--${viewportMode}`,
      {
        'adaptive-workspace-shell--left-open': leftOpen,
        'adaptive-workspace-shell--right-open': rightOpen,
        'adaptive-workspace-shell--overlay-close-rail': overlayCloseRail,
      },
    ]"
    :data-viewport-mode="viewportMode"
    :style="workspaceStyle"
    :data-resizable="resizable ? 'true' : undefined"
    :data-layout-pressure="layoutPressure ? 'true' : undefined"
  >
    <header class="adaptive-workspace-shell__header">
      <div class="adaptive-workspace-shell__header-content">
        <slot name="header" :toggle-left="toggleLeft" :toggle-right="toggleRight" />
        <div v-if="resizable && persistenceError" class="adaptive-workspace-shell__persistence-error">
          <span role="status">{{ persistenceError }}</span>
          <button
            class="adaptive-workspace-shell__persistence-retry"
            type="button"
            :aria-label="resolvedPersistenceRetryLabel"
            @click="emit('retry:persistence')"
          >
            {{ resolvedPersistenceRetryLabel }}
          </button>
        </div>
      </div>
      <div
        v-if="($slots.left && !hideLeftToggle) || ($slots.right && !hideRightToggle)"
        class="adaptive-workspace-shell__toggle-group"
      >
        <button
          v-if="$slots.left && !hideLeftToggle"
          ref="leftToggle"
          class="adaptive-workspace-shell__toggle adaptive-workspace-shell__toggle--left"
          type="button"
          :hidden="leftToggleSuppressed"
          :inert="leftToggleSuppressed"
          :aria-expanded="leftOpen"
          :aria-controls="leftPanelId"
          :aria-label="leftToggleLabel"
          :title="leftToggleLabel"
          @click="toggleLeft"
        >
          <AppIcon name="panel-left" size="18" decorative />
        </button>
        <button
          v-if="$slots.right && !hideRightToggle"
          ref="rightToggle"
          class="adaptive-workspace-shell__toggle adaptive-workspace-shell__toggle--right"
          type="button"
          :hidden="rightToggleSuppressed"
          :inert="rightToggleSuppressed"
          :aria-expanded="rightOpen"
          :aria-controls="rightPanelId"
          :aria-label="rightToggleLabel"
          :title="rightToggleLabel"
          @click="toggleRight"
        >
          <AppIcon name="panel-right" size="18" decorative />
        </button>
      </div>
    </header>

    <button
      v-if="overlayVisible"
      class="adaptive-workspace-shell__backdrop"
      type="button"
      :aria-label="closeOpenPanelsLabel"
      @click="closeBackdrop"
    />

    <aside
      v-if="leftOpen"
      :id="leftPanelId"
      class="adaptive-workspace-shell__panel adaptive-workspace-shell__panel--left"
      :class="{ 'adaptive-workspace-shell__panel--overlay': leftOverlay }"
      data-workspace-panel="left"
      :aria-label="resolvedLeftLabel"
    >
      <div
        v-if="resizable && !leftOverlay && canResetResizeWidth('left')"
        class="adaptive-workspace-shell__resize-reset-space adaptive-workspace-shell__resize-reset-space--left"
      >
        <button
          class="adaptive-workspace-shell__resize-reset"
          type="button"
          :aria-label="leftResizeResetLabel"
          :title="i18n.global.t('common.workspace.restoreWidth')"
          @pointerdown.stop
          @click.stop="resetResizeWidth('left', $event)"
        >
          <AppIcon name="refresh" size="18" decorative />
        </button>
      </div>
      <template v-if="leftOverlay && overlayCloseRail">
        <div class="adaptive-workspace-shell__overlay-close-row">
          <span class="adaptive-workspace-shell__overlay-close-title">{{ resolvedLeftLabel }}</span>
          <button
            class="adaptive-workspace-shell__overlay-close"
            type="button"
            :aria-label="leftOverlayCloseLabel"
            :title="leftOverlayCloseLabel"
            @click="closeLeftOverlay"
          >
            <AppIcon name="close" decorative />
          </button>
        </div>
        <div class="adaptive-workspace-shell__overlay-body">
          <slot name="left" />
        </div>
      </template>
      <slot v-else name="left" />
      <div
        v-if="resizable && !leftOverlay && leftWidthRem !== undefined"
        class="adaptive-workspace-shell__resize-handle adaptive-workspace-shell__resize-handle--left"
        role="separator"
        tabindex="0"
        aria-orientation="vertical"
        :aria-label="leftResizeLabel"
        :aria-valuemin="resizeBoundsFor('left').min"
        :aria-valuemax="resizeBoundsFor('left').max"
        :aria-valuenow="resizeNowFor('left')"
        @pointerdown="beginPointerResize('left', $event)"
        @keydown="handleSeparatorKeydown('left', $event)"
        @keyup="handleSeparatorKeyup('left', $event)"
        @blur="handleSeparatorBlur('left')"
      />
    </aside>

    <main class="adaptive-workspace-shell__main">
      <slot name="main" />
    </main>

    <aside
      v-if="rightOpen"
      :id="rightPanelId"
      class="adaptive-workspace-shell__panel adaptive-workspace-shell__panel--right"
      :class="{ 'adaptive-workspace-shell__panel--overlay': rightOverlay }"
      data-workspace-panel="right"
      :aria-label="resolvedRightLabel"
    >
      <div
        v-if="resizable && !rightOverlay && canResetResizeWidth('right')"
        class="adaptive-workspace-shell__resize-reset-space adaptive-workspace-shell__resize-reset-space--right"
      >
        <button
          class="adaptive-workspace-shell__resize-reset"
          type="button"
          :aria-label="rightResizeResetLabel"
          :title="i18n.global.t('common.workspace.restoreWidth')"
          @pointerdown.stop
          @click.stop="resetResizeWidth('right', $event)"
        >
          <AppIcon name="refresh" size="18" decorative />
        </button>
      </div>
      <template v-if="rightOverlay && overlayCloseRail">
        <div class="adaptive-workspace-shell__overlay-close-row">
          <span class="adaptive-workspace-shell__overlay-close-title">{{ resolvedRightLabel }}</span>
          <button
            class="adaptive-workspace-shell__overlay-close"
            type="button"
            :aria-label="rightOverlayCloseLabel"
            :title="rightOverlayCloseLabel"
            @click="closeRightOverlay"
          >
            <AppIcon name="close" size="18" decorative />
          </button>
        </div>
        <div class="adaptive-workspace-shell__overlay-body">
          <slot name="right" :close-panel="closeRightPanelFromSlot" />
        </div>
      </template>
      <slot v-else name="right" :close-panel="closeRightPanelFromSlot" />
      <div
        v-if="resizable && !rightOverlay && rightWidthRem !== undefined"
        class="adaptive-workspace-shell__resize-handle adaptive-workspace-shell__resize-handle--right"
        role="separator"
        tabindex="0"
        aria-orientation="vertical"
        :aria-label="rightResizeLabel"
        :aria-valuemin="resizeBoundsFor('right').min"
        :aria-valuemax="resizeBoundsFor('right').max"
        :aria-valuenow="resizeNowFor('right')"
        @pointerdown="beginPointerResize('right', $event)"
        @keydown="handleSeparatorKeydown('right', $event)"
        @keyup="handleSeparatorKeyup('right', $event)"
        @blur="handleSeparatorBlur('right')"
      />
    </aside>
  </section>
</template>

<style scoped lang="scss" src="../../styles/components/adaptive-workspace-shell.scss"></style>

<style scoped lang="scss">
/* A desktop-sized window can still have a narrow workspace beside navigation. */
/* Fixed-width panels belong to their workspace, not under the app navigation.
 * Keeping both panel and scrim local avoids crossing the shell's isolation boundary. */
.adaptive-workspace-shell:not([data-resizable]) > .adaptive-workspace-shell__backdrop {
  position: absolute;
}
.adaptive-workspace-shell:not([data-resizable]) > .adaptive-workspace-shell__panel--overlay {
  position: absolute;
  grid-area: auto;
  max-width: calc(100% - 2rem);
}
.adaptive-workspace-shell:not([data-resizable])[data-layout-pressure='true']
  .adaptive-workspace-shell__panel--right.adaptive-workspace-shell__panel--overlay {
  width: min(24rem, calc(100vw - 2rem));
}
.adaptive-workspace-shell[data-resizable='true'] .adaptive-workspace-shell__panel:not(.adaptive-workspace-shell__panel--overlay) {
  position: relative;
}

.adaptive-workspace-shell[data-resizable='true'] .adaptive-workspace-shell__resize-handle {
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 2;
  display: grid;
  place-items: center;
  width: 0.75rem;
  border: 0;
  background: transparent;
  color: var(--text-tertiary);
  cursor: col-resize;
  touch-action: none;
}

.adaptive-workspace-shell[data-resizable='true'] .adaptive-workspace-shell__resize-handle::before {
  content: '';
  width: 0.125rem;
  height: 2.5rem;
  border-radius: var(--radius-full);
  background: var(--border-color);
}

.adaptive-workspace-shell[data-resizable='true'] .adaptive-workspace-shell__resize-handle--left {
  right: 0;
}

.adaptive-workspace-shell[data-resizable='true'] .adaptive-workspace-shell__resize-handle--right {
  left: 0;
}

.adaptive-workspace-shell[data-resizable='true'] .adaptive-workspace-shell__resize-handle:hover::before,
.adaptive-workspace-shell[data-resizable='true'] .adaptive-workspace-shell__resize-handle:focus-visible::before {
  background: var(--color-primary);
}

.adaptive-workspace-shell[data-resizable='true'] .adaptive-workspace-shell__resize-handle:focus-visible {
  outline: 0.1875rem solid var(--color-primary);
  outline-offset: -0.125rem;
}

.adaptive-workspace-shell[data-resizable='true'] .adaptive-workspace-shell__resize-reset-space {
  position: relative;
  z-index: 3;
  margin-block: var(--spacing-xs);
}

.adaptive-workspace-shell[data-resizable='true'] .adaptive-workspace-shell__resize-reset-space--left {
  display: flex;
  justify-content: flex-end;
}

.adaptive-workspace-shell[data-resizable='true'] .adaptive-workspace-shell__resize-reset-space--right {
  display: flex;
  justify-content: flex-start;
}

.adaptive-workspace-shell[data-resizable='true'] .adaptive-workspace-shell__resize-reset {
  display: inline-flex;
  flex: 0 0 max(2.75rem, 44px);
  align-items: center;
  justify-content: center;
  width: max(2.75rem, 44px);
  min-width: max(2.75rem, 44px);
  max-width: max(2.75rem, 44px);
  height: max(2.75rem, 44px);
  min-height: max(2.75rem, 44px);
  max-height: max(2.75rem, 44px);
  padding: 0;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
  color: var(--text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: var(--font-size-sm);
  line-height: 1;
}

.adaptive-workspace-shell[data-resizable='true'] .adaptive-workspace-shell__resize-reset:hover {
  border-color: var(--border-color-strong);
  background: var(--bg-input-hover);
  color: var(--text-primary);
}

.adaptive-workspace-shell[data-resizable='true'] .adaptive-workspace-shell__resize-reset:focus-visible,
.adaptive-workspace-shell[data-resizable='true'] .adaptive-workspace-shell__persistence-retry:focus-visible {
  outline: 0.1875rem solid var(--color-primary);
  outline-offset: 0.125rem;
}

.adaptive-workspace-shell[data-resizable='true'] .adaptive-workspace-shell__persistence-error {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-xs);
  margin-block-start: var(--spacing-xs);
  color: var(--color-danger, #b42318);
  font-size: var(--font-size-sm);
}

.adaptive-workspace-shell[data-resizable='true'] .adaptive-workspace-shell__persistence-retry {
  min-height: 2.25rem;
  padding: 0 var(--spacing-sm);
  border: 1px solid currentColor;
  border-radius: var(--radius-md);
  background: transparent;
  color: inherit;
  cursor: pointer;
}
</style>
