import { onScopeDispose, shallowRef, ref } from 'vue'

export interface ResourceReferenceMenuAction {
  readonly key: string
  readonly icon: string
  readonly label: string
}

export interface ResourceReferenceMenuItem {
  readonly key: string
  readonly icon: string
  readonly label: string
}

export interface ConsumedResourceReferenceMenuAction<T> {
  readonly key: string
  readonly target: T
}

export interface ResourceReferenceMenuPosition {
  readonly x: number
  readonly y: number
}

/** Project page-owned actions to fresh, display-only FunContextMenu leaves. */
export function projectResourceReferenceMenuItems(
  actions: readonly ResourceReferenceMenuAction[],
): ResourceReferenceMenuItem[] {
  return actions
    .filter(action => Boolean(action.key && action.icon && action.label))
    .map(action => ({ key: action.key, icon: action.icon, label: action.label }))
}

const FOCUSABLE_SELECTOR = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

function isFocusableVisible(element: HTMLElement | null): element is HTMLElement {
  if (!element || !element.isConnected || !element.matches(FOCUSABLE_SELECTOR)) return false
  const style = window.getComputedStyle(element)
  return style.display !== 'none'
    && style.visibility !== 'hidden'
    && Number(style.opacity || 1) > 0
    && element.getClientRects().length > 0
}

function currentTargetElement(event: MouseEvent): Element | null {
  return event.target instanceof Element ? event.target : null
}

function findTrigger(event: MouseEvent): HTMLElement | null {
  const currentTarget = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  const eventTarget = currentTargetElement(event)
  const candidate = eventTarget?.closest<HTMLElement>(FOCUSABLE_SELECTOR) ?? null
  if (candidate && (!currentTarget || currentTarget.contains(candidate))) return candidate
  return isFocusableVisible(currentTarget) ? currentTarget : null
}

function resolvePosition(event: MouseEvent, trigger: HTMLElement | null): ResourceReferenceMenuPosition {
  let x = event.clientX
  let y = event.clientY
  if (trigger && ((event.type === 'click' && event.detail === 0) || (x === 0 && y === 0))) {
    const rect = trigger.getBoundingClientRect()
    x = rect.left
    y = rect.bottom
  }
  return {
    x: Number.isFinite(x) ? Math.max(0, x) : 0,
    y: Number.isFinite(y) ? Math.max(0, y) : 0,
  }
}

function isInsideFunContextMenu(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('.fun-context-menu') !== null
}

/**
 * Owns only one transient menu snapshot. The source page still owns the target,
 * currentness predicate, and every business callback.
 */
export function useResourceReferenceMenu<T>() {
  const visible = ref(false)
  const position = ref<ResourceReferenceMenuPosition>({ x: 0, y: 0 })
  // Keep leaf identities raw: consume() accepts only the objects rendered by the
  // currently open FunContextMenu, never a reconstructed item with the same key.
  const menuItems = shallowRef<ResourceReferenceMenuItem[]>([])

  let snapshot: {
    target: T
    isCurrent: () => boolean
    keysByLeaf: Map<ResourceReferenceMenuItem, string>
    trigger: HTMLElement | null
  } | null = null
  let listening = false

  function detachListeners(): void {
    if (!listening || typeof document === 'undefined') return
    listening = false
    document.removeEventListener('pointerdown', handleOutsideInteraction, true)
    document.removeEventListener('click', handleOutsideInteraction, true)
    document.removeEventListener('keydown', handleKeydown, true)
    document.removeEventListener('scroll', handleScroll, true)
    if (typeof window !== 'undefined') window.removeEventListener('scroll', handleScroll, true)
  }

  function close(options: { restoreFocus?: boolean } = {}): void {
    const trigger = snapshot?.trigger ?? null
    snapshot = null
    visible.value = false
    menuItems.value = []
    detachListeners()
    if (options.restoreFocus && isFocusableVisible(trigger)) trigger.focus()
  }

  function handleOutsideInteraction(event: Event): void {
    if (isInsideFunContextMenu(event.target)) return
    close()
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    close({ restoreFocus: true })
  }

  function handleScroll(event: Event): void {
    if (isInsideFunContextMenu(event.target)) return
    close()
  }

  function attachListeners(): void {
    if (listening || typeof document === 'undefined') return
    listening = true
    document.addEventListener('pointerdown', handleOutsideInteraction, true)
    document.addEventListener('click', handleOutsideInteraction, true)
    document.addEventListener('keydown', handleKeydown, true)
    document.addEventListener('scroll', handleScroll, true)
    if (typeof window !== 'undefined') window.addEventListener('scroll', handleScroll, true)
  }

  function open(
    event: MouseEvent,
    target: T,
    actions: readonly ResourceReferenceMenuAction[],
    isCurrent: () => boolean,
  ): boolean {
    close()
    let current = false
    try {
      current = isCurrent()
    } catch {
      current = false
    }
    if (!current) return false

    const leaves = projectResourceReferenceMenuItems(actions)
    if (leaves.length === 0) return false

    const trigger = findTrigger(event)
    const keysByLeaf = new Map<ResourceReferenceMenuItem, string>()
    for (const leaf of leaves) keysByLeaf.set(leaf, leaf.key)

    snapshot = { target, isCurrent, keysByLeaf, trigger }
    position.value = resolvePosition(event, trigger)
    menuItems.value = leaves
    visible.value = true
    attachListeners()
    return true
  }

  function consume(item: ResourceReferenceMenuItem): ConsumedResourceReferenceMenuAction<T> | null {
    const current = snapshot
    const key = current?.keysByLeaf.get(item)
    if (!current || !visible.value || !key) return null

    let stillCurrent = false
    try {
      stillCurrent = current.isCurrent()
    } catch {
      stillCurrent = false
    }
    if (!stillCurrent) {
      close()
      return null
    }

    const result = { key, target: current.target }
    close({ restoreFocus: true })
    return result
  }

  onScopeDispose(() => close())

  return {
    visible,
    position,
    menuItems,
    open,
    consume,
    close,
    invalidate: close,
  }
}
