/**
 * 模态焦点约束工具（第 21 阶段 Fix2，无新依赖）。
 *
 * 背景：批量导入“目标分类选择”覆盖层此前只做“打开聚焦 / 关闭恢复”，
 * 按一次 Shift+Tab 焦点会逃到应用根文档，背景导航与主内容仍留在辅助技术
 * 可访问树。本工具提供两个可独立使用、也可组合的职责：
 *
 *  1. activateFocusTrap —— 弹窗打开期间把 Tab / Shift+Tab 限制在弹窗容器内
 *     循环；动态列表变化时每次按键都重新计算可聚焦元素，不缓存失效节点；
 *     若暂时没有可交互元素，焦点停留在容器本身。监听器使用原函数引用注册
 *     与移除，停用后不再拦截任何键盘事件（不会在 document 上永久拦截 Tab）。
 *
 *  2. isolateBackground —— 把弹窗节点之外的兄弟内容区域标记 inert +
 *     aria-hidden（先记录原有状态，关闭时精确恢复，不错误删除页面原本已有
 *     的属性；不触碰包含弹窗自身的祖先，也绝不对 #app 整体设置 inert）。
 *
 * 实现不依赖浏览器对 inert 的原生焦点行为：即使宿主环境不支持 inert，
 * focusin 守卫也会把试图落到背景的焦点拉回弹窗内（行为级等效隔离）。
 */

/** 可参与 Tab 循环的选择器（排除 disabled；tabindex="-1" 在 isFocusable 中再排除）。 */
export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]',
  '[contenteditable="true"]',
].join(',')

/** 元素或其祖先是否处于“不可见/被隔离”状态（属性级判断，宿主无布局也可用）。 */
export function isEffectivelyHidden(el: Element | null | undefined): boolean {
  if (!el || !(el instanceof HTMLElement)) return false
  if (el.hidden) return true
  if (el.getAttribute('aria-hidden') === 'true') return true
  if (el.closest('[inert]')) return true
  const style = el.style
  if (style.display === 'none' || style.visibility === 'hidden') return true
  return false
}

/**
 * 是否可作为 Tab 循环目标：可聚焦标签、非 disabled、非 tabindex="-1"、
 * 不可见元素（hidden / aria-hidden / inert 祖先 / display:none / visibility:hidden）排除。
 */
export function isFocusable(el: Element | null | undefined): boolean {
  if (!el || !(el instanceof HTMLElement)) return false
  if (el.hasAttribute('disabled')) return false
  if (el.getAttribute('tabindex') === '-1') return false
  if (!el.matches(FOCUSABLE_SELECTOR)) return false
  if (isEffectivelyHidden(el)) return false
  return true
}

/** 收集容器内可进入 Tab 循环的元素（每次调用实时查询，不缓存）。 */
export function getFocusableElements(container: ParentNode | null | undefined): HTMLElement[] {
  if (!container) return []
  const nodes = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
  const out: HTMLElement[] = []
  nodes.forEach((node) => {
    if (isFocusable(node)) out.push(node)
  })
  return out
}

export interface ModalFocusTrapOptions {
  /** 弹窗容器（应带 tabindex="-1"），焦点循环的范围 */
  container: HTMLElement
  /** Optional live portal roots belonging to this same focus scope. Other modals stay outside. */
  additionalContainers?: () => readonly HTMLElement[]
  /** 打开后的初始焦点；缺省取第一个可聚焦元素，再回退到容器本身 */
  initialFocus?: HTMLElement | (() => HTMLElement | null) | null
  /** 激活回调 */
  onActivate?: () => void
  /** 停用回调 */
  onDeactivate?: () => void
}

/**
 * 激活焦点循环。返回的停用函数幂等，且必须由调用方在所有关闭路径调用：
 * 停用后两个监听器都以原函数引用移除，不再拦截 Tab，也不再把焦点拉回弹窗。
 */
export function activateFocusTrap(options: ModalFocusTrapOptions): () => void {
  const { container } = options
  let active = true
  const containers = () => [container, ...(options.additionalContainers?.() || [])
    .filter((scope, index, scopes) => scope !== container && scope.isConnected && !isEffectivelyHidden(scope) && scopes.indexOf(scope) === index)]
  const focusablesInScope = () => Array.from(new Set(containers().flatMap(scope => getFocusableElements(scope))))

  const handleKeydown = (event: KeyboardEvent) => {
    if (!active || event.key !== 'Tab') return
    // 每次按键实时重查，动态列表变化不会命中失效节点
    const focusables = focusablesInScope()
    if (focusables.length === 0) {
      // 暂时没有可交互元素：焦点必须留在容器，不能进入背景
      event.preventDefault()
      if (document.activeElement !== container) container.focus()
      return
    }
    const current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const index = current ? focusables.indexOf(current) : -1
    let next: HTMLElement
    if (event.shiftKey) {
      // 第一个元素 Shift+Tab → 回到最后一个；容器内向前
      next = index <= 0 ? focusables[focusables.length - 1] : focusables[index - 1]
    } else {
      // 最后一个元素 Tab → 回到第一个；容器内向后；焦点在容器/外部时落到第一个
      next = index === -1 || index === focusables.length - 1 ? focusables[0] : focusables[index + 1]
    }
    event.preventDefault()
    next.focus()
  }

  const handleFocusIn = (event: FocusEvent) => {
    if (!active) return
    const target = event.target instanceof Node ? event.target : null
    if (target && containers().some(scope => scope.contains(target))) return
    // 行为级背景隔离：即使宿主不实现 inert，也不允许焦点落到弹窗之外
    const focusables = focusablesInScope()
    if (focusables.length > 0) focusables[0].focus()
    else container.focus()
  }

  document.addEventListener('keydown', handleKeydown, true)
  document.addEventListener('focusin', handleFocusIn, true)

  const initial =
    typeof options.initialFocus === 'function' ? options.initialFocus() : options.initialFocus
  try {
    if (initial) {
      initial.focus()
    } else {
      const focusables = focusablesInScope()
      if (focusables.length > 0) focusables[0].focus()
      else container.focus()
    }
  } catch {
    // 聚焦失败时由 focusin 守卫兜底
  }

  if (options.onActivate) options.onActivate()

  return () => {
    if (!active) return
    active = false
    document.removeEventListener('keydown', handleKeydown, true)
    document.removeEventListener('focusin', handleFocusIn, true)
    if (options.onDeactivate) options.onDeactivate()
  }
}

export interface BackgroundIsolationOptions {
  /** 模态弹窗节点；其兄弟内容会被隔离，自身及包含它的祖先绝不被设置 inert/aria-hidden */
  modalElement: HTMLElement
  /** 背景根节点；缺省取 #app（弹窗本身位于 #app 内，因此只隔离兄弟节点，不对 #app 整体 inert） */
  root?: HTMLElement | null
}

interface IsolationRecord {
  el: HTMLElement
  hadInert: boolean
  hadAriaHidden: boolean
  prevAriaHidden: string | null
}

/**
 * 隔离弹窗之外的兄弟内容区域（inert + aria-hidden）。返回的恢复函数幂等，
 * 精确还原每个节点此前是否已有 inert / aria-hidden 及其原值。
 */
export function isolateBackground(options: BackgroundIsolationOptions): () => void {
  const root = options.root || document.getElementById('app')
  const records: IsolationRecord[] = []
  if (root) {
    for (const child of Array.from(root.children)) {
      if (!(child instanceof HTMLElement)) continue
      // 弹窗自身或包含弹窗的节点（如 .batch-import-overlay）不隔离
      if (child === options.modalElement) continue
      if (child.contains(options.modalElement)) continue
      const hadInert = child.hasAttribute('inert')
      const hadAriaHidden = child.hasAttribute('aria-hidden')
      const prevAriaHidden = child.getAttribute('aria-hidden')
      if (!hadInert) child.setAttribute('inert', '')
      child.setAttribute('aria-hidden', 'true')
      records.push({ el: child, hadInert, hadAriaHidden, prevAriaHidden })
    }
  }
  return () => {
    for (const record of records) {
      if (!record.el.isConnected) continue
      if (!record.hadInert) record.el.removeAttribute('inert')
      if (record.hadAriaHidden && record.prevAriaHidden !== null) {
        record.el.setAttribute('aria-hidden', record.prevAriaHidden)
      } else if (!record.hadAriaHidden) {
        record.el.removeAttribute('aria-hidden')
      }
    }
  }
}
