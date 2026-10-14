import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { h, nextTick } from 'vue'
import FunSelectSlot from '../fun-ui/data-input/Select/FunSelectSlot.vue'
import FunOption from '../fun-ui/data-input/Select/FunOption.vue'

const owned: { wrapper: VueWrapper; host: HTMLElement }[] = []
afterEach(() => {
  for (const { wrapper, host } of owned.splice(0)) { wrapper.unmount(); host.remove() }
  vi.restoreAllMocks()
})
const rect = (top: number, bottom: number) => ({ top, bottom, height: bottom - top, left: 30, right: 450, width: 420, x: 30, y: top, toJSON() {} })
const settle = async () => { await nextTick(); await nextTick(); await nextTick() }
function setup(top = 390, bottom = 437, clipTop = 100, clipBottom = 500) {
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('select-dropdown') ? 330 : 0
  })
  const host = document.createElement('div')
  host.style.overflowY = 'auto'
  document.body.append(host)
  const bounds = { top, bottom, clipTop, clipBottom }
  vi.spyOn(host, 'getBoundingClientRect').mockImplementation(() => rect(bounds.clipTop, bounds.clipBottom))
  vi.spyOn(host, 'clientHeight', 'get').mockImplementation(() => bounds.clipBottom - bounds.clipTop)
  const wrapper = mount(FunSelectSlot, {
    attachTo: host,
    props: { modelValue: 'engine-0', placeholder: 'Engine' },
    slots: { default: () => Array.from({ length: 8 }, (_, i) => h(FunOption, { value: `engine-${i}`, label: `Engine ${i}` })) },
  })
  owned.push({ wrapper, host })
  vi.spyOn(wrapper.element, 'getBoundingClientRect').mockImplementation(() => rect(bounds.top, bounds.bottom))
  return { wrapper, host, bounds, input: wrapper.get('input') }
}

describe('FunSelectSlot bounded inline popup geometry', () => {
  it('flips above the 800×600 modal trigger rather than clipping at the body bottom', async () => {
    const { wrapper, input } = setup()
    await input.trigger('click'); await settle()
    const menu = wrapper.get('[role=listbox]')
    expect(menu.attributes('data-placement')).toBe('up')
    expect((menu.element as HTMLElement).style.bottom).toBe('calc(100% + 6px)')
    expect((menu.element as HTMLElement).style.top).toBe('auto')
    expect((menu.element as HTMLElement).style.maxHeight).toBe('240px')
    expect(wrapper.element.contains(menu.element)).toBe(true) // Keep inherited A/B/D theme tokens.
    expect(menu.findAll('[role=option]')).toHaveLength(8)
    expect(input.attributes('aria-controls')).toBe(menu.attributes('id'))
  })
  it('keeps a short list below when it fits instead of flipping unnecessarily', async () => {
    const { wrapper, input } = setup()
    await input.trigger('click'); await settle()
    const menu = wrapper.get('[role=listbox]').element as HTMLElement
    vi.spyOn(menu, 'scrollHeight', 'get').mockReturnValue(48)
    window.dispatchEvent(new Event('resize')); await settle()
    expect(menu.dataset.placement).toBe('down')
    expect(menu.style.maxHeight).toBe('57px')
  })
  it('keeps enough-room menus below and responds to ancestor scroll and viewport resize', async () => {
    const { wrapper, input, bounds, host } = setup(120, 164)
    await input.trigger('click'); await settle()
    expect(wrapper.get('[role=listbox]').attributes('data-placement')).toBe('down')
    bounds.top = 390; bounds.bottom = 437
    host.dispatchEvent(new Event('scroll')); await settle()
    expect(wrapper.get('[role=listbox]').attributes('data-placement')).toBe('up')
    bounds.top = 120; bounds.bottom = 164
    window.dispatchEvent(new Event('resize')); await settle()
    expect(wrapper.get('[role=listbox]').attributes('data-placement')).toBe('down')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })
  it('intersects nested clipping ancestors, including their border-adjusted client area', async () => {
    const { wrapper, input, host } = setup(390, 437)
    const outer = document.createElement('div')
    outer.style.overflow = 'hidden'
    host.append(outer)
    outer.append(wrapper.element)
    vi.spyOn(outer, 'getBoundingClientRect').mockReturnValue(rect(298, 490))
    vi.spyOn(outer, 'clientTop', 'get').mockReturnValue(2)
    vi.spyOn(outer, 'clientHeight', 'get').mockReturnValue(188)
    await input.trigger('click'); await settle()
    const menu = wrapper.get('[role=listbox]')
    expect(menu.attributes('data-placement')).toBe('up')
    expect((menu.element as HTMLElement).style.maxHeight).toBe('84px')
  })
  it('bounds by the viewport even without a scrolling ancestor', async () => {
    const { wrapper, input, host } = setup(530, 574)
    host.style.overflowY = 'visible'
    await input.trigger('click'); await settle()
    expect(wrapper.get('[role=listbox]').attributes('data-placement')).toBe('up')
    expect((wrapper.get('[role=listbox]').element as HTMLElement).style.maxHeight).toBe('240px')
  })
  it('scrolls only the menu for End/Home navigation and preserves exact selection and focus', async () => {
    const { wrapper, input, host } = setup(390, 437, 300, 500)
    host.scrollTop = 170
    await input.trigger('click'); await settle()
    const menu = wrapper.get('[role=listbox]').element as HTMLElement
    vi.spyOn(menu, 'clientHeight', 'get').mockReturnValue(84)
    const options = wrapper.findAll('[role=option]')
    options.forEach((option, index) => {
      vi.spyOn(option.element as HTMLElement, 'offsetTop', 'get').mockReturnValue(4 + index * 40)
      vi.spyOn(option.element as HTMLElement, 'offsetHeight', 'get').mockReturnValue(40)
    })
    const ancestorScroll = vi.spyOn(host, 'scrollIntoView')
    await input.trigger('keydown', { key: 'End' }); await settle()
    expect(menu.scrollTop).toBe(240)
    expect(host.scrollTop).toBe(170)
    expect(ancestorScroll).not.toHaveBeenCalled()
    expect(input.attributes('aria-activedescendant')).toBe(options[7].attributes('id'))
    await input.trigger('keydown', { key: 'Home' }); await settle()
    expect(menu.scrollTop).toBe(4)
    await input.trigger('keydown', { key: 'End' }); await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('change')).toEqual([['engine-7']])
    expect(wrapper.emitted('update:modelValue')).toEqual([['engine-7']])
    expect(document.activeElement).toBe(input.element)
  })
  it.each(['no room', 'partial row only', 'scrolled away'])('closes without committing when %s', async reason => {
    const { wrapper, input, bounds, host } = setup()
    await input.trigger('click'); await settle()
    if (reason === 'no room') { bounds.clipTop = 388; bounds.clipBottom = 440 }
    else if (reason === 'partial row only') { bounds.clipTop = 365; bounds.clipBottom = 465 }
    else { bounds.top = 510; bounds.bottom = 554 }
    host.dispatchEvent(new Event('scroll')); await settle()
    expect(input.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('[role=listbox]').exists()).toBe(false)
    expect(wrapper.emitted('change')).toBeUndefined()
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect((input.element as HTMLInputElement).value).toBe('Engine 0')
  })
  it('removes scroll/resize listeners on unmount and does not multiply them across opens', async () => {
    const add = vi.spyOn(window, 'addEventListener')
    const remove = vi.spyOn(window, 'removeEventListener')
    const { wrapper, input } = setup()
    for (let i = 0; i < 3; i++) {
      await input.trigger('click'); await settle()
      await input.trigger('keydown', { key: 'Escape' })
    }
    const added = add.mock.calls.filter(([event]) => event === 'scroll' || event === 'resize')
    expect(added).toHaveLength(2)
    wrapper.unmount()
    const fixture = owned.pop()!; fixture.host.remove()
    expect(remove.mock.calls.filter(([event]) => event === 'scroll' || event === 'resize')).toEqual(added)
    window.dispatchEvent(new Event('resize'))
    expect(wrapper.emitted('change')).toBeUndefined()
  })
})
