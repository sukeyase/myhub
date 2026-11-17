export interface Region {
  name: string
  x: [number, number]
  y: [number, number]
  color: string
  dialogs: string[]
}

export interface ClickData {
  region: Region
  relativeX: number
  relativeY: number
  pixelX: number
  pixelY: number
}

type Position = { x: number; y: number }
type Direction = 'left' | 'right'
type PointerMove = Direction | 'hover' | 'idle' | null
type PointerRelease = { type: 'drag' } | { type: 'click'; clickData: ClickData | null } | null

interface Gesture {
  pointerId: number
  target: HTMLElement
  startedAt: number
  start: Position
  lastScreenX: number
  direction: Direction
  pressed: boolean
  dragging: boolean
  origin: Position | null
  pending: Position | null
}

const DRAG_THRESHOLD = 10
const CLICK_DURATION = 300

export function usePetInteraction(
  petElementRef: Readonly<{ value: HTMLElement | null }>,
  regionConfig: Region[]
) {
  let current: Gesture | null = null
  let moveInFlight: Promise<void> | null = null

  function getClickData(event: PointerEvent): ClickData | null {
    const bounds = petElementRef.value?.getBoundingClientRect()
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return null

    const pixelX = event.clientX - bounds.left
    const pixelY = event.clientY - bounds.top
    const relativeX = pixelX / bounds.width
    const relativeY = pixelY / bounds.height
    const region = regionConfig.find(({ x, y }) =>
      relativeX >= x[0] && relativeX <= x[1] && relativeY >= y[0] && relativeY <= y[1]
    )
    return region ? { region, relativeX, relativeY, pixelX, pixelY } : null
  }

  async function moveWindow(x: number, y: number) {
    try {
      await window.electronAPI?.movePetWindow?.(x, y)
    } catch {
      console.error('移动桌宠窗口失败')
    }
  }

  function sendPendingMove(gesture: Gesture) {
    // 只有当前手势可以发送新位置。正常松手保留最后一次移动，供在途请求完成后发送。
    if (current !== gesture || moveInFlight || !gesture.origin || !gesture.pending) return

    const { origin, pending } = gesture
    gesture.pending = null
    const sentMove = moveWindow(origin.x + pending.x, origin.y + pending.y)
    moveInFlight = sentMove
    void sentMove.then(() => {
      moveInFlight = null
      sendPendingMove(gesture)
    })
  }

  async function readOrigin(gesture: Gesture) {
    // 新手势的起点需要包含上一手势已经发给主进程的移动。
    if (moveInFlight) await moveInFlight
    if (current !== gesture) return

    try {
      const position = await window.electronAPI?.getPetWindowPosition?.()
      if (current !== gesture || !position?.success) return

      const { x, y } = position
      if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return
      gesture.origin = { x, y }
      sendPendingMove(gesture)
    } catch {
      if (current === gesture) console.error('读取桌宠窗口位置失败')
    }
  }

  function releaseCapture(gesture: Gesture) {
    const { target, pointerId } = gesture
    if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId)
  }

  function handlePointerDown(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0 || current?.pressed) return
    const target = event.currentTarget
    if (!(target instanceof HTMLElement)) return

    try {
      target.setPointerCapture(event.pointerId)
    } catch {
      return
    }

    const gesture: Gesture = {
      pointerId: event.pointerId,
      target,
      startedAt: event.timeStamp,
      start: { x: event.screenX, y: event.screenY },
      lastScreenX: event.screenX,
      direction: 'right',
      pressed: true,
      dragging: false,
      origin: null,
      pending: null
    }
    current = gesture
    void readOrigin(gesture)
  }

  function handlePointerMove(event: PointerEvent): PointerMove {
    if (!event.isPrimary) return null
    const gesture = current
    if (!gesture?.pressed) return 'hover'
    if (gesture.pointerId !== event.pointerId) return null
    if ((event.buttons & 1) === 0) return cancelGesture() ? 'idle' : null

    const offset = { x: event.screenX - gesture.start.x, y: event.screenY - gesture.start.y }
    if (event.screenX !== gesture.lastScreenX) {
      gesture.direction = event.screenX < gesture.lastScreenX ? 'left' : 'right'
      gesture.lastScreenX = event.screenX
    }
    if (!gesture.dragging && Math.hypot(offset.x, offset.y) <= DRAG_THRESHOLD) return 'hover'

    gesture.dragging = true
    gesture.pending = offset
    sendPendingMove(gesture)
    return gesture.direction
  }

  function handlePointerUp(event: PointerEvent): PointerRelease {
    const gesture = current
    if (!gesture?.pressed || gesture.pointerId !== event.pointerId || !event.isPrimary || event.button !== 0) {
      return null
    }

    gesture.pressed = false
    releaseCapture(gesture)
    if (gesture.dragging) return { type: 'drag' }

    current = null
    const distance = Math.hypot(event.screenX - gesture.start.x, event.screenY - gesture.start.y)
    if (distance > DRAG_THRESHOLD) return { type: 'drag' }
    if (event.timeStamp - gesture.startedAt >= CLICK_DURATION) return null

    return { type: 'click', clickData: getClickData(event) }
  }

  function cancelGesture(): boolean {
    const gesture = current
    current = null
    if (!gesture?.pressed) return false

    releaseCapture(gesture)
    return gesture.dragging
  }

  function cancelPointer(event: PointerEvent): boolean {
    if (!current?.pressed || current.pointerId !== event.pointerId) return false
    return cancelGesture()
  }

  return { handlePointerDown, handlePointerMove, handlePointerUp, cancelGesture, cancelPointer }
}
