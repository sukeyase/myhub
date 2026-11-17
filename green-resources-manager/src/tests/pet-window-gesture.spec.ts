import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { usePetInteraction } from '../composables/pet/usePetInteraction'

const originalApi = window.electronAPI
type PositionReply = { success: boolean; x?: number; y?: number }
type MoveReply = { success: boolean }

function setup() {
  const owner = document.createElement('div')
  const captures = new Set<number>()
  owner.setPointerCapture = number => { captures.add(number) }
  owner.hasPointerCapture = number => captures.has(number)
  owner.releasePointerCapture = number => { captures.delete(number) }
  const origin = vi.fn<() => Promise<PositionReply>>().mockResolvedValue({ success: true, x: 400, y: 260 })
  const move = vi.fn<(x: number, y: number) => Promise<MoveReply>>().mockResolvedValue({ success: true })
  window.electronAPI = { getPetWindowPosition: origin, movePetWindow: move } as unknown as typeof window.electronAPI
  const gesture = usePetInteraction({ value: owner }, [])
  function pointer(screenX: number, screenY: number, timeStamp: number, button = 0, pointerId = 1) {
    return {
      currentTarget: owner, isPrimary: true, button, buttons: button === 0 ? 1 : 2,
      pointerId, screenX, screenY, timeStamp, clientX: 60, clientY: 70,
    } as unknown as PointerEvent
  }
  return { ...gesture, origin, move, pointer, captures }
}

afterEach(() => { window.electronAPI = originalApi })

describe('desktop pet window gestures', () => {
  it('waits for the native origin and drains the latest move after ordinary release', async () => {
    const pet = setup()
    let locate!: (value: PositionReply) => void
    pet.origin.mockReturnValueOnce(new Promise(resolve => { locate = resolve }))
    pet.handlePointerDown(pet.pointer(100, 200, 0))
    expect(pet.handlePointerMove(pet.pointer(124, 220, 30))).toBe('right')
    expect(pet.move).not.toHaveBeenCalled()

    let moved!: (value: MoveReply) => void
    pet.move.mockReturnValueOnce(new Promise(resolve => { moved = resolve }))
    locate({ success: true, x: 400, y: 260 })
    await flushPromises()
    expect(pet.move.mock.calls).toEqual([[424, 280]])
    pet.handlePointerMove(pet.pointer(128, 230, 40))
    pet.handlePointerMove(pet.pointer(115, 227, 50))
    expect(pet.handlePointerUp(pet.pointer(115, 227, 60))).toEqual({ type: 'drag' })
    expect(pet.captures.size).toBe(0)
    expect(pet.move.mock.calls).toEqual([[424, 280]])

    moved({ success: true })
    await flushPromises()
    expect(pet.move.mock.calls).toEqual([[424, 280], [415, 287]])
  })

  it('discards cancelled moves and gives the next drag its own origin', async () => {
    const pet = setup()
    let moved!: (value: MoveReply) => void
    pet.move.mockReturnValueOnce(new Promise(resolve => { moved = resolve }))
    pet.handlePointerDown(pet.pointer(100, 200, 0))
    await flushPromises()
    pet.handlePointerMove(pet.pointer(120, 210, 30))
    pet.handlePointerMove(pet.pointer(130, 220, 40))
    expect(pet.cancelGesture()).toBe(true)
    expect(pet.handlePointerUp(pet.pointer(130, 220, 50))).toBe(null)

    pet.origin.mockResolvedValueOnce({ success: true, x: 800, y: 600 })
    pet.handlePointerDown(pet.pointer(500, 300, 60, 0, 2))
    pet.handlePointerMove(pet.pointer(485, 300, 70, 0, 2))
    expect(pet.origin).toHaveBeenCalledTimes(1)
    moved({ success: true })
    await flushPromises()
    expect(pet.move.mock.calls).toEqual([[420, 270], [785, 600]])
    pet.cancelGesture()
  })

  it('makes only a matching short primary press eligible for a wave', async () => {
    const pet = setup()
    expect(pet.handlePointerUp(pet.pointer(100, 100, 5))).toBe(null)
    pet.handlePointerDown(pet.pointer(100, 100, 10, 2))
    expect(pet.handlePointerUp(pet.pointer(100, 100, 20, 2))).toBe(null)
    pet.handlePointerDown(pet.pointer(100, 100, 50))
    expect(pet.handlePointerUp(pet.pointer(100, 100, 400))).toBe(null)
    pet.handlePointerDown(pet.pointer(100, 100, 440))
    expect(pet.handlePointerUp(pet.pointer(101, 103, 490))).toMatchObject({ type: 'click' })
    expect(pet.handlePointerUp(pet.pointer(101, 103, 491))).toBe(null)
    await flushPromises()
    expect(pet.move).not.toHaveBeenCalled()
  })
})
