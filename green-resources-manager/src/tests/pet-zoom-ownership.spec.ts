import { defineComponent, h, type Ref } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { usePetZoom } from '../composables/pet/usePetZoom'

const originalApi = window.electronAPI
type ZoomReply = { success: boolean; zoomLevel?: number }
let wrapper: VueWrapper | undefined

function mountPetWheel(savedZoom: string | null = null) {
  const getPetWindowZoom = vi.fn<() => Promise<ZoomReply>>().mockResolvedValue({ success: true, zoomLevel: 0 })
  const setPetWindowZoom = vi.fn<(level: number) => Promise<ZoomReply>>()
    .mockImplementation(async zoomLevel => ({ success: true, zoomLevel }))
  window.electronAPI = { getPetWindowZoom, setPetWindowZoom } as unknown as typeof window.electronAPI
  if (savedZoom === null) localStorage.removeItem('petZoomLevel')
  else localStorage.setItem('petZoomLevel', savedZoom)
  let zoomLevel!: Ref<number>
  const view = mount(defineComponent({
    setup() {
      const zoom = usePetZoom()
      zoomLevel = zoom.zoomLevel
      return () => h('div', { onWheel: zoom.handleWheel })
    },
  }))
  wrapper = view
  function wheel(deltaY: number, clientX = 150) {
    const event = new WheelEvent('wheel', { deltaY, clientX, cancelable: true })
    view.element.dispatchEvent(event)
    return event
  }
  return { zoomLevel, wheel, getPetWindowZoom, setPetWindowZoom }
}

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  window.electronAPI = originalApi
  localStorage.removeItem('petZoomLevel')
})

describe('desktop pet sprite zoom', () => {
  it('zooms over the sprite at a position inside the default 390px window', async () => {
    const pet = mountPetWheel()
    await flushPromises()
    expect(pet.wheel(-120).defaultPrevented).toBe(true)
    await flushPromises()
    expect(pet.setPetWindowZoom).toHaveBeenCalledExactlyOnceWith(0.1)
    expect(pet.zoomLevel.value).toBe(0.1)
    expect(localStorage.getItem('petZoomLevel')).toBe('0.1')
    expect(pet.wheel(0).defaultPrevented).toBe(false)
    expect(pet.setPetWindowZoom).toHaveBeenCalledTimes(1)
  })

  it('retries from confirmed zoom after a failed native request', async () => {
    const pet = mountPetWheel('0.4')
    await flushPromises()
    expect(pet.zoomLevel.value).toBe(0.4)

    pet.setPetWindowZoom.mockResolvedValueOnce({ success: false })
    pet.wheel(-120)
    await flushPromises()
    expect(pet.zoomLevel.value).toBe(0.4)
    expect(localStorage.getItem('petZoomLevel')).toBe('0.4')

    pet.wheel(-120)
    await flushPromises()
    expect(pet.setPetWindowZoom.mock.calls).toEqual([[0.4], [0.5], [0.5]])
    expect(pet.zoomLevel.value).toBe(0.5)
  })

  it('waits for native acknowledgement and ignores late updates after unmount', async () => {
    const pet = mountPetWheel()
    await flushPromises()
    let confirm!: (reply: ZoomReply) => void
    pet.setPetWindowZoom.mockReturnValueOnce(new Promise(resolve => { confirm = resolve }))
    pet.wheel(-120)
    pet.wheel(-120)
    await flushPromises()
    expect(pet.setPetWindowZoom.mock.calls).toEqual([[0.1]])

    wrapper!.unmount()
    wrapper = undefined
    confirm({ success: true, zoomLevel: 0.1 })
    await flushPromises()
    expect(pet.setPetWindowZoom.mock.calls).toEqual([[0.1]])
    expect(pet.zoomLevel.value).toBe(0)
    expect(localStorage.getItem('petZoomLevel')).toBe(null)
  })
})
