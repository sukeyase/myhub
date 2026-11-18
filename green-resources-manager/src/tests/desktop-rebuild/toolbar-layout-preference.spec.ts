import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import LayoutControl from '../../components/LayoutControl.vue'
import Toolbar from '../../components/Toolbar.vue'

const layoutSettings = vi.hoisted(() => ({
  getLayoutSetting: vi.fn(),
  saveLayoutSetting: vi.fn(),
}))

vi.mock('../../utils/SaveManager.ts', () => ({ default: layoutSettings }))

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

const wrappers: VueWrapper[] = []

function mountToolbar(pageType = 'games', onLayoutChanged?: () => void) {
  const wrapper = mount(Toolbar, {
    props: {
      pageType,
      items: [{ type: 'layout' }],
      sortOptions: [],
      ...(onLayoutChanged ? { onLayoutChanged } : {}),
    },
    global: { stubs: { AppIcon: true, 'fun-button': true } },
  })
  wrappers.push(wrapper)
  return wrapper
}

async function settle() {
  await flushPromises()
  await nextTick()
}

beforeEach(() => {
  layoutSettings.getLayoutSetting.mockReset()
  layoutSettings.saveLayoutSetting.mockReset()
  layoutSettings.getLayoutSetting.mockResolvedValue(100)
  layoutSettings.saveLayoutSetting.mockResolvedValue(true)
})

afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  vi.restoreAllMocks()
})

describe('Toolbar layout preference lifecycle', () => {
  it('uses the 100 percent fallback without writing it during initialization', async () => {
    const wrapper = mountToolbar()
    await settle()

    expect(layoutSettings.getLayoutSetting).toHaveBeenCalledWith('games')
    expect((wrapper.vm as any).scale).toBe(100)
    expect(layoutSettings.saveLayoutSetting).not.toHaveBeenCalled()
    expect(wrapper.emitted('layout-changed')).toBeUndefined()
  })

  it('normalizes restored, previewed, and committed scales to the supported range', async () => {
    layoutSettings.getLayoutSetting.mockResolvedValue(200)
    const wrapper = mountToolbar()
    await settle()

    const layoutControl = wrapper.getComponent(LayoutControl)
    expect(wrapper.emitted('update:scale')).toEqual([[150]])
    layoutControl.vm.$emit('update:scale', 5)
    layoutControl.vm.$emit('scale-changed', 5)
    await settle()

    expect(wrapper.emitted('update:scale')).toEqual([[150], [15]])
    expect(layoutSettings.saveLayoutSetting).toHaveBeenCalledWith('games', 15)
    expect(wrapper.emitted('layout-changed')).toEqual([[{ pageType: 'games', scale: 15 }]])
  })

  it('starts a new page read and ignores the held read for the previous page', async () => {
    const oldRead = deferred<number>()
    const newRead = deferred<number>()
    layoutSettings.getLayoutSetting.mockImplementation((page: string) => page === 'games' ? oldRead.promise : newRead.promise)
    const wrapper = mountToolbar()
    await nextTick()
    await wrapper.setProps({ pageType: 'images' })
    await nextTick()

    expect(layoutSettings.getLayoutSetting.mock.calls).toEqual([['games'], ['images']])
    newRead.resolve(130)
    await settle()
    expect(wrapper.emitted('update:scale')).toEqual([[130]])
    oldRead.resolve(140)
    await settle()
    expect(wrapper.emitted('update:scale')).toEqual([[130]])
  })

  it('lets a user preview supersede a held read for the current page', async () => {
    const heldRead = deferred<number>()
    layoutSettings.getLayoutSetting.mockReturnValue(heldRead.promise)
    const wrapper = mountToolbar()
    await nextTick()

    const slider = wrapper.get<HTMLInputElement>('.scale-slider')
    slider.element.value = '125'
    slider.element.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    expect(wrapper.emitted('update:scale')).toEqual([[125]])

    heldRead.resolve(90)
    await settle()
    expect(wrapper.emitted('update:scale')).toEqual([[125]])
    expect(layoutSettings.saveLayoutSetting).not.toHaveBeenCalled()
  })

  it('keeps a held save bound to its admitted page and suppresses its event after a route change', async () => {
    const heldSave = deferred<boolean>()
    layoutSettings.saveLayoutSetting.mockReturnValue(heldSave.promise)
    const wrapper = mountToolbar()
    await settle()
    wrapper.getComponent(LayoutControl).vm.$emit('scale-changed', 120)

    expect(layoutSettings.saveLayoutSetting).toHaveBeenCalledWith('games', 120)
    await wrapper.setProps({ pageType: 'images' })
    await nextTick()
    heldSave.resolve(true)
    await settle()
    expect(wrapper.emitted('layout-changed')).toBeUndefined()
  })

  it('does not emit a held save success after unmount', async () => {
    const heldSave = deferred<boolean>()
    layoutSettings.saveLayoutSetting.mockReturnValue(heldSave.promise)
    const onLayoutChanged = vi.fn()
    const wrapper = mountToolbar('games', onLayoutChanged)
    await settle()
    wrapper.getComponent(LayoutControl).vm.$emit('scale-changed', 120)
    expect(layoutSettings.saveLayoutSetting).toHaveBeenCalledWith('games', 120)

    wrapper.unmount()
    heldSave.resolve(true)
    await settle()
    expect(onLayoutChanged).not.toHaveBeenCalled()
  })

  it('announces only confirmed successful Boolean saves', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    layoutSettings.saveLayoutSetting.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('write failed'))
    const wrapper = mountToolbar()
    await settle()

    wrapper.getComponent(LayoutControl).vm.$emit('scale-changed', 115)
    await settle()
    wrapper.getComponent(LayoutControl).vm.$emit('scale-changed', 120)
    await settle()

    expect(layoutSettings.saveLayoutSetting).toHaveBeenNthCalledWith(1, 'games', 115)
    expect(layoutSettings.saveLayoutSetting).toHaveBeenNthCalledWith(2, 'games', 120)
    expect(wrapper.emitted('layout-changed')).toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(2)
  })
})
