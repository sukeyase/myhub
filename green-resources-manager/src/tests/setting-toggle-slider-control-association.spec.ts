import { mount, type VueWrapper } from '@vue/test-utils'
import type { Component } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import FunSlider from '../fun-ui/basic/Slider/FunSlider.vue'
import FunSwitch from '../fun-ui/basic/Switch/FunSwitch.vue'
import SettingColorPicker from '../components/settings/SettingColorPicker.vue'
import SettingFilePicker from '../components/settings/SettingFilePicker.vue'
import SettingInput from '../components/settings/SettingInput.vue'
import SettingSelect from '../components/settings/SettingSelect.vue'
import SettingSlider from '../components/settings/SettingSlider.vue'
import SettingToggle from '../components/settings/SettingToggle.vue'

type SettingWrapperCase = {
  name: string
  component: Component
  nativeInputSelector: string
  initialProps: Record<string, unknown>
  updatedProps: Record<string, unknown>
  globalComponents: Record<string, Component>
}

type ExistingControlCase = {
  name: string
  component: Component
  controlSelector: string
  props: Record<string, unknown>
}

type OwnedMount = { wrapper: VueWrapper; root: HTMLElement }
type LabelInputPair = { label: HTMLLabelElement; input: HTMLInputElement }

const settingWrapperCases: SettingWrapperCase[] = [
  {
    name: 'SettingToggle',
    component: SettingToggle,
    nativeInputSelector: 'input[type="checkbox"]',
    initialProps: {
      title: 'Toggle setting',
      description: 'Toggle description',
      modelValue: false,
    },
    updatedProps: {
      title: 'Updated toggle setting',
      description: '',
      modelValue: true,
    },
    globalComponents: { FunSwitch },
  },
  {
    name: 'SettingSlider',
    component: SettingSlider,
    nativeInputSelector: 'input[type="range"]',
    initialProps: {
      title: 'Slider setting',
      description: 'Slider description',
      modelValue: 10,
      min: 5,
      max: 35,
      step: 5,
      unit: 'min',
    },
    updatedProps: {
      title: 'Updated slider setting',
      description: '',
      modelValue: 20,
      min: 10,
      max: 50,
      step: 10,
      unit: 'min',
    },
    globalComponents: { FunSlider },
  },
]

const existingControlCases: ExistingControlCase[] = [
  {
    name: 'SettingInput',
    component: SettingInput,
    controlSelector: 'input.setting-input',
    props: {
      title: 'Existing text setting',
      description: 'Existing text description',
      modelValue: 'text value',
      type: 'text',
      placeholder: 'Enter text',
    },
  },
  {
    name: 'SettingColorPicker',
    component: SettingColorPicker,
    controlSelector: 'input.color-input',
    props: {
      title: 'Existing color setting',
      description: 'Existing color description',
      modelValue: '#112233',
    },
  },
  {
    name: 'SettingFilePicker',
    component: SettingFilePicker,
    controlSelector: 'input.setting-input',
    props: {
      title: 'Existing file setting',
      description: 'Existing file description',
      modelValue: 'fixture folder path',
      placeholder: 'Choose a fixture folder',
      browseButtonText: 'Choose fixture',
      pickerType: 'directory',
    },
  },
  {
    name: 'SettingSelect',
    component: SettingSelect,
    controlSelector: 'button.setting-select[role=combobox]',
    props: {
      title: 'Existing select setting',
      description: 'Existing select description',
      modelValue: 'first',
      options: [
        { value: 'first', label: 'First' },
        { value: 2, label: 'Second' },
      ],
    },
  },
]

const ownedMounts: OwnedMount[] = []

function mountOwnedComponent(
  component: Component,
  props: Record<string, unknown>,
  globalComponents: Record<string, Component> = {},
): OwnedMount {
  const root = document.createElement('div')
  document.body.append(root)

  let wrapper: VueWrapper
  try {
    wrapper = mount(component, {
      attachTo: root,
      props,
      global: { components: globalComponents },
    })
  } catch (error) {
    root.remove()
    throw error
  }

  const ownedMount = { wrapper, root }
  ownedMounts.push(ownedMount)
  return ownedMount
}

function mountSettingWrapper(
  testCase: SettingWrapperCase,
  title: string,
  overrides: Record<string, unknown> = {},
): OwnedMount {
  return mountOwnedComponent(
    testCase.component,
    { ...testCase.initialProps, title, ...overrides },
    testCase.globalComponents,
  )
}

function getLabelAndInput(
  mounted: OwnedMount,
  testCase: SettingWrapperCase,
): LabelInputPair {
  return {
    label: mounted.wrapper.get('label.setting-label').element as HTMLLabelElement,
    input: mounted.wrapper.get(testCase.nativeInputSelector).element as HTMLInputElement,
  }
}

function unmountOwned(mounted: OwnedMount): void {
  const mountIndex = ownedMounts.indexOf(mounted)
  if (mountIndex >= 0) ownedMounts.splice(mountIndex, 1)
  try {
    mounted.wrapper.unmount()
  } finally {
    mounted.root.remove()
  }
}

afterEach(() => {
  let cleanupFailed = false
  let cleanupError: unknown
  for (const mounted of ownedMounts.splice(0).reverse()) {
    try {
      mounted.wrapper.unmount()
    } catch (error) {
      if (!cleanupFailed) cleanupError = error
      cleanupFailed = true
    } finally {
      mounted.root.remove()
    }
  }
  if (cleanupFailed) throw cleanupError
})

describe('setting toggle and slider native label association', () => {
  it.each(settingWrapperCases)(
    'associates each connected setting label with its own real toggle or slider input',
    (testCase) => {
      const first = mountSettingWrapper(testCase, testCase.name + ' first instance')
      const second = mountSettingWrapper(testCase, testCase.name + ' second instance')
      const firstPair = getLabelAndInput(first, testCase)
      const secondPair = getLabelAndInput(second, testCase)

      expect(firstPair.label.control).toBe(firstPair.input)
      expect(secondPair.label.control).toBe(secondPair.input)
      expect(firstPair.label.control).not.toBe(secondPair.input)
      expect(secondPair.label.control).not.toBe(firstPair.input)
      expect(firstPair.label.isConnected).toBe(true)
      expect(secondPair.label.isConnected).toBe(true)
      expect(firstPair.input.isConnected).toBe(true)
      expect(secondPair.input.isConnected).toBe(true)
      expect(firstPair.input.id).not.toBe('')
      expect(secondPair.input.id).not.toBe(firstPair.input.id)
      expect(firstPair.label.htmlFor).toBe(firstPair.input.id)
      expect(secondPair.label.htmlFor).toBe(secondPair.input.id)
    },
  )

  it.each(settingWrapperCases)(
    '$name keeps its input association when displayed and model props update',
    async (testCase) => {
      const mounted = mountSettingWrapper(testCase, testCase.name + ' update instance')
      const { label, input } = getLabelAndInput(mounted, testCase)
      const originalId = input.id

      await mounted.wrapper.setProps(testCase.updatedProps)

      expect(mounted.wrapper.get(testCase.nativeInputSelector).element).toBe(input)
      expect(input.id).not.toBe('')
      expect(input.id).toBe(originalId)
      expect(label.control).toBe(input)
      expect(label.htmlFor).toBe(originalId)
      expect(mounted.wrapper.get('.setting-title').text()).toBe(testCase.updatedProps.title)
      expect(mounted.wrapper.find('.setting-desc').exists()).toBe(false)

      if (testCase.name === 'SettingToggle') {
        expect(input.checked).toBe(true)
      } else {
        expect(input.value).toBe(String(testCase.updatedProps.modelValue))
      }
    },
  )

  it.each(settingWrapperCases)(
    '$name keeps a surviving instance isolated when another unmounts and reopens',
    (testCase) => {
      const retired = mountSettingWrapper(testCase, testCase.name + ' retired instance')
      const survivor = mountSettingWrapper(testCase, testCase.name + ' surviving instance')
      const retiredPair = getLabelAndInput(retired, testCase)
      const survivorPair = getLabelAndInput(survivor, testCase)
      const retiredId = retiredPair.input.id

      unmountOwned(retired)
      const reopened = mountSettingWrapper(testCase, testCase.name + ' reopened instance')
      const reopenedPair = getLabelAndInput(reopened, testCase)

      expect(retiredPair.input.isConnected).toBe(false)
      expect(survivorPair.label.control).toBe(survivorPair.input)
      expect(reopenedPair.label.control).toBe(reopenedPair.input)
      expect(reopenedPair.input.id).not.toBe('')
      expect(reopenedPair.input.id).not.toBe(retiredId)
      expect(reopenedPair.input.id).not.toBe(survivorPair.input.id)
      expect(reopenedPair.label.control).not.toBe(retiredPair.input)
    },
  )

  it('keeps toggle, slider, existing input, color, file, and select IDs unique when mixed', () => {
    const newControls = settingWrapperCases.map((testCase) => {
      const mounted = mountSettingWrapper(testCase, testCase.name + ' mixed instance')
      return mounted.wrapper.get(testCase.nativeInputSelector).element as HTMLInputElement
    })
    const existingControls = existingControlCases.map((testCase) => {
      const mounted = mountOwnedComponent(testCase.component, testCase.props)
      return mounted.wrapper.get(testCase.controlSelector).element as HTMLElement
    })
    const ids = [...newControls, ...existingControls].map((control) => control.id)

    expect(ids.every((id) => id.length > 0)).toBe(true)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('emits one boolean update only for the toggle whose title is clicked', () => {
    const toggleCase = settingWrapperCases[0]
    const first = mountSettingWrapper(toggleCase, 'First toggle', { modelValue: false })
    const second = mountSettingWrapper(toggleCase, 'Second toggle', { modelValue: false })
    const firstInput = first.wrapper.get('input[type="checkbox"]').element as HTMLInputElement

    const firstLabel = first.wrapper.get('label.setting-label').element as HTMLLabelElement
    const firstTitle = first.wrapper.get('.setting-title').element as HTMLSpanElement
    expect(firstLabel.contains(firstTitle)).toBe(true)
    firstTitle.click()

    expect(firstInput.checked).toBe(true)
    expect(first.wrapper.emitted('update:modelValue')).toEqual([[true]])
    expect(second.wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('emits a numeric slider value and preserves range, unit, and custom formatting', async () => {
    const sliderCase = settingWrapperCases[1]
    const mounted = mountSettingWrapper(sliderCase, 'Slider range contract', {
      modelValue: 10,
      min: 5,
      max: 35,
      step: 5,
      unit: 'min',
    })
    const input = mounted.wrapper.get('input[type="range"]').element as HTMLInputElement

    expect(input.min).toBe('5')
    expect(input.max).toBe('35')
    expect(input.step).toBe('5')
    expect(mounted.wrapper.get('.fun-slider__value').text()).toBe('10 min')

    const formatValue = (value: number) => 'custom ' + value
    await mounted.wrapper.setProps({ modelValue: 15, format: formatValue })

    expect(mounted.wrapper.get('.fun-slider__value').text()).toBe('custom 15')
    expect(mounted.wrapper.findComponent(FunSlider).props('unit')).toBe('min')
    expect(mounted.wrapper.findComponent(FunSlider).props('format')).toBe(formatValue)

    input.value = '20'
    input.dispatchEvent(new Event('input', { bubbles: true }))

    expect(mounted.wrapper.emitted('update:modelValue')).toEqual([[20]])
  })
})

describe('standalone FunSwitch and FunSlider compatibility', () => {
  it('preserves standalone FunSwitch behavior and disabled state without an identity prop', () => {
    const enabled = mountOwnedComponent(FunSwitch, { modelValue: false })
    const disabled = mountOwnedComponent(FunSwitch, { modelValue: true, disabled: true })
    const enabledInput = enabled.wrapper.get('input[type="checkbox"]').element as HTMLInputElement
    const disabledInput = disabled.wrapper.get('input[type="checkbox"]').element as HTMLInputElement

    expect(enabledInput.id).toBe('')
    expect(enabledInput.disabled).toBe(false)
    enabledInput.click()
    expect(enabled.wrapper.emitted('update:modelValue')).toEqual([[true]])

    expect(disabledInput.id).toBe('')
    expect(disabledInput.disabled).toBe(true)
    disabledInput.click()
    expect(disabled.wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('preserves standalone FunSlider behavior and disabled state without an identity prop', () => {
    const enabled = mountOwnedComponent(FunSlider, { modelValue: 20 })
    const disabled = mountOwnedComponent(FunSlider, { modelValue: 40, disabled: true })
    const enabledInput = enabled.wrapper.get('input[type="range"]').element as HTMLInputElement
    const disabledInput = disabled.wrapper.get('input[type="range"]').element as HTMLInputElement

    expect(enabledInput.id).toBe('')
    expect(enabledInput.disabled).toBe(false)
    expect(enabledInput.min).toBe('0')
    expect(enabledInput.max).toBe('100')
    expect(enabledInput.step).toBe('1')
    enabledInput.value = '25'
    enabledInput.dispatchEvent(new Event('input', { bubbles: true }))
    expect(enabled.wrapper.emitted('update:modelValue')).toEqual([[25]])

    expect(disabledInput.id).toBe('')
    expect(disabledInput.disabled).toBe(true)
    disabledInput.click()
    expect(disabled.wrapper.emitted('update:modelValue')).toBeUndefined()
  })
})
