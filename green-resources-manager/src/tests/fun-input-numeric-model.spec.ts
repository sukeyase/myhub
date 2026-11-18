import { defineComponent, nextTick, ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import FunInput from '../fun-ui/basic/Input/FunInput.vue'

let wrapper: VueWrapper | undefined

afterEach(() => {
  try {
    wrapper?.unmount()
  } finally {
    wrapper = undefined
    vi.restoreAllMocks()
  }
})

describe('FunInput numeric model compatibility', () => {
  it('renders numeric zero without a modelValue prop warning', () => {
    const warnSpy = vi.spyOn(console, 'warn')
    wrapper = mount(FunInput, { props: { modelValue: 0, type: 'number' } })

    const input = wrapper.get('input').element as HTMLInputElement
    expect(input.value).toBe('0')

    const modelValueWarnings = warnSpy.mock.calls
      .flatMap((args) => args.map((argument) => String(argument)))
      .filter((message) => message.includes('Invalid prop: type check failed for prop "modelValue"'))
    expect(modelValueWarnings).toEqual([])
  })

  it.each([
    { label: 'negative integers', modelValue: -12, expected: '-12' },
    { label: 'decimal values', modelValue: 1.25, expected: '1.25' },
  ])('renders $label from the numeric model', ({ modelValue, expected }) => {
    const warnSpy = vi.spyOn(console, 'warn')
    wrapper = mount(FunInput, { props: { modelValue, type: 'number' } })

    expect((wrapper.get('input').element as HTMLInputElement).value).toBe(expected)
    const modelValueWarnings = warnSpy.mock.calls
      .flatMap((args) => args.map((argument) => String(argument)))
      .filter((message) => message.includes('Invalid prop: type check failed for prop "modelValue"'))
    expect(modelValueWarnings).toEqual([])
  })

  it('continues to display string model values for a number input', () => {
    wrapper = mount(FunInput, { props: { modelValue: '51', type: 'number' } })

    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('51')
  })

  it('emits the native number input value as a string', () => {
    wrapper = mount(FunInput, { props: { modelValue: '51', type: 'number' } })
    const input = wrapper.get('input').element as HTMLInputElement
    input.value = '-12.5'
    input.dispatchEvent(new Event('input', { bubbles: true }))

    const emittedValues = wrapper.emitted('update:modelValue')
    expect(emittedValues).toEqual([['-12.5']])
    expect(typeof emittedValues?.[0]?.[0]).toBe('string')
  })

  it('emits an empty string and clear event for the select-all clear shortcut', () => {
    wrapper = mount(FunInput, { props: { modelValue: 'clear me' } })
    const input = wrapper.get('input').element as HTMLInputElement
    input.setSelectionRange(0, input.value.length)
    const event = new KeyboardEvent('keydown', {
      key: 'Backspace',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    input.dispatchEvent(event)

    expect(wrapper.emitted('clear')).toEqual([[]])
    expect(wrapper.emitted('update:modelValue')).toEqual([['']])
    expect(event.defaultPrevented).toBe(true)
  })

  it('preserves the native type, readonly and disabled state', () => {
    wrapper = mount(FunInput, {
      props: { modelValue: '51', type: 'number', readonly: true, disabled: true },
    })
    const input = wrapper.get('input').element as HTMLInputElement

    expect(input.type).toBe('number')
    expect(input.readOnly).toBe(true)
    expect(input.disabled).toBe(true)
  })

  it('forwards native keydown and Enter convenience events', () => {
    wrapper = mount(FunInput, { props: { modelValue: 'value' } })
    const input = wrapper.get('input').element as HTMLInputElement
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    input.dispatchEvent(event)

    expect(wrapper.emitted('keydown')).toEqual([[event]])
    expect(wrapper.emitted('enter')).toEqual([[event]])
  })

  it('lets a parent v-model.number convert the emitted string to a number', async () => {
    const model = ref<string | number>('')
    const NumericParent = defineComponent({
      components: { FunInput },
      setup() {
        return { model }
      },
      template: '<FunInput v-model.number="model" type="number" />',
    })
    const warnSpy = vi.spyOn(console, 'warn')
    wrapper = mount(NumericParent)
    const child = wrapper.findComponent(FunInput)
    const input = wrapper.get('input').element as HTMLInputElement
    input.value = '8.25'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    // Vue applies the parent's .number modifier before devtools/VTU captures the component event.
    expect(child.emitted('update:modelValue')).toEqual([[8.25]])
    expect(typeof model.value).toBe('number')
    expect(model.value).toBe(8.25)
    expect(input.value).toBe('8.25')

    const modelValueWarnings = warnSpy.mock.calls
      .flatMap((args) => args.map((argument) => String(argument)))
      .filter((message) => message.includes('Invalid prop: type check failed for prop "modelValue"'))
    expect(modelValueWarnings).toEqual([])
  })
})
