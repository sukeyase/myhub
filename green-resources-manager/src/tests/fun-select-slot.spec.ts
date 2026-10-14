import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, Fragment, h, nextTick, ref } from 'vue'
import FunSelectSlot from '../fun-ui/data-input/Select/FunSelectSlot.vue'
import FunOption from '../fun-ui/data-input/Select/FunOption.vue'

const mounted: ReturnType<typeof mount>[] = []
afterEach(() => { mounted.splice(0).forEach(wrapper => wrapper.unmount()); vi.restoreAllMocks() })
const defaults = [{ value: 'custom', label: 'Custom engine' }, { value: 'legacy', label: 'Legacy custom label' }, { value: 'unity', label: 'Unity' }]
function setup(value: any = 'custom', entries: { value: any; label: string }[] = defaults) {
  const model = ref(value)
  const options = ref(entries)
  const wrapper = mount(defineComponent({ setup: () => () => h('div', [h('label', { for: 'engine' }, 'Engine'), h(FunSelectSlot, {
    id: 'engine', 'aria-label': 'Engine', modelValue: model.value, 'onUpdate:modelValue': (value: any) => { model.value = value }, placeholder: 'Choose engine',
  }, () => [h(Fragment, null, [h(Fragment, null, options.value.map(option => h(FunOption, { ...option, key: option.label })))])])]) }), { attachTo: document.body })
  mounted.push(wrapper)
  return { wrapper, model, options, select: wrapper.findComponent(FunSelectSlot), input: wrapper.get('input') }
}

describe('FunSelectSlot themed accessible selection', () => {
  it('links label to input and exposes listbox and selected state with unique instance ids', async () => {
    const a = setup(); const b = setup()
    expect(a.input.attributes('id')).toBe('engine')
    expect(a.wrapper.get('.fun-select').attributes('id')).toBeUndefined()
    expect(a.input.attributes('role')).toBe('combobox')
    expect(a.input.attributes('aria-label')).toBe('Engine')
    expect(a.input.attributes('aria-controls')).not.toBe(b.input.attributes('aria-controls'))
    await a.input.trigger('click')
    expect(a.input.attributes('aria-expanded')).toBe('true')
    expect(a.wrapper.get('[role=listbox]').attributes('id')).toBe(a.input.attributes('aria-controls'))
    expect(a.wrapper.get('[role=option]').attributes('aria-selected')).toBe('true')
    expect(a.wrapper.get('[role=option]').attributes('id')).toBe(a.input.attributes('aria-activedescendant'))
    expect(a.wrapper.get('.select-chevron svg').attributes('stroke')).toBe('currentColor')
  })
  it('selects by keyboard exactly once and preserves focus', async () => {
    const { wrapper, input, model, select } = setup()
    ;(input.element as HTMLInputElement).focus()
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'Enter' })
    expect(model.value).toBe('legacy')
    expect(select.emitted('change')).toEqual([['legacy']])
    expect(select.emitted('update:modelValue')).toEqual([['legacy']])
    expect(wrapper.find('[role=listbox]').exists()).toBe(false)
    expect(document.activeElement).toBe(input.element)
  })
  it('supports Home/End, ArrowUp, Space and typeahead', async () => {
    const { input, model } = setup()
    await input.trigger('keydown', { key: 'End' })
    await input.trigger('keydown', { key: ' ' })
    expect(model.value).toBe('unity')
    await input.trigger('keydown', { key: 'Home' })
    await input.trigger('keydown', { key: 'Enter' })
    expect(model.value).toBe('custom')
    await input.trigger('keydown', { key: 'l' })
    await input.trigger('keydown', { key: 'Enter' })
    expect(model.value).toBe('legacy')
  })
  it('only consumes Escape when open, and Tab/outside click never commit', async () => {
    const { input, select } = setup()
    await input.trigger('click')
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    input.element.dispatchEvent(escape); await nextTick()
    expect(escape.defaultPrevented).toBe(true)
    const closedEscape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    input.element.dispatchEvent(closedEscape)
    expect(closedEscape.defaultPrevented).toBe(false)
    await input.trigger('click')
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    input.element.dispatchEvent(tab); await nextTick()
    expect(tab.defaultPrevented).toBe(false)
    expect(input.attributes('aria-expanded')).toBe('false')
    await input.trigger('click')
    document.body.click(); await nextTick()
    expect(input.attributes('aria-expanded')).toBe('false')
    expect(select.emitted('change')).toBeUndefined()
  })
  it('updates slot labels without model changes and displays unknown values without stale labels', async () => {
    const { input, model, options } = setup()
    options.value[0].label = 'Renamed custom label'; await nextTick()
    expect((input.element as HTMLInputElement).value).toBe('Renamed custom label')
    model.value = 'Unlisted custom engine'; await nextTick()
    expect((input.element as HTMLInputElement).value).toBe('Unlisted custom engine')
    model.value = null; await nextTick()
    expect((input.element as HTMLInputElement).value).toBe('')
  })
  it('keeps zero, numeric/string distinction, and object identity', async () => {
    const object = { engine: 'custom' }
    const { wrapper, input, select, model, options } = setup(0, [{ value: 0, label: 'Zero' }, { value: '0', label: 'String zero' }, { value: object, label: 'Object' }])
    expect((input.element as HTMLInputElement).value).toBe('Zero')
    await input.trigger('click'); await wrapper.findAll('[role=option]')[1].trigger('click')
    expect(model.value).toBe('0')
    await input.trigger('click'); await wrapper.findAll('[role=option]')[2].trigger('click')
    expect(select.emitted('change')?.[1][0]).toBe(options.value[2].value)
    expect((input.element as HTMLInputElement).value).toBe('Object')
  })
  it('handles empty lists, option removal, focus departure, and listener cleanup across repeated opens', async () => {
    const add = vi.spyOn(document, 'addEventListener'); const remove = vi.spyOn(document, 'removeEventListener')
    const { wrapper, input, options, select } = setup()
    for (let i = 0; i < 3; i++) { await input.trigger('click'); await input.trigger('keydown', { key: 'Escape' }) }
    await input.trigger('keydown', { key: 'ArrowDown' }); options.value = []; await nextTick()
    expect(input.attributes('aria-activedescendant')).toBeUndefined()
    await input.trigger('keydown', { key: 'End' }); await input.trigger('keydown', { key: 'Enter' })
    expect(select.emitted('change')).toBeUndefined()
    await input.trigger('focusout', { relatedTarget: document.body })
    expect(input.attributes('aria-expanded')).toBe('false')
    const clickAdd = add.mock.calls.filter(([event]) => event === 'click')
    expect(clickAdd).toHaveLength(1)
    wrapper.unmount(); mounted.splice(mounted.indexOf(wrapper), 1)
    expect(remove.mock.calls.filter(([event]) => event === 'click')).toEqual(clickAdd)
  })
})
