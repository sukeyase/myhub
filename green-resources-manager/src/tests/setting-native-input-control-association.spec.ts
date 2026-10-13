import { mount, type VueWrapper } from '@vue/test-utils'
import type { Component } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import SettingColorPicker from '../components/settings/SettingColorPicker.vue'
import SettingFilePicker from '../components/settings/SettingFilePicker.vue'
import SettingInput from '../components/settings/SettingInput.vue'

type SettingControlCase = {
  name: string
  component: Component
  inputSelector: string
  initialProps: Record<string, unknown>
  updatedProps: Record<string, unknown>
}

type OwnedMount = { wrapper: VueWrapper; root: HTMLElement }

const settingControlCases: SettingControlCase[] = [
  {
    name: 'SettingInput',
    component: SettingInput,
    inputSelector: 'input.setting-input',
    initialProps: {
      title: 'Input setting',
      description: 'Input description',
      modelValue: 'initial input value',
      type: 'text',
      placeholder: 'Enter an input value',
      readonly: false,
    },
    updatedProps: {
      title: 'Updated input setting',
      description: '',
      modelValue: 'updated input value',
      placeholder: 'Updated input placeholder',
      readonly: true,
    },
  },
  {
    name: 'SettingColorPicker',
    component: SettingColorPicker,
    inputSelector: 'input.color-input',
    initialProps: {
      title: 'Color setting',
      description: 'Color description',
      modelValue: '#112233',
    },
    updatedProps: {
      title: 'Updated color setting',
      description: '',
      modelValue: '#445566',
    },
  },
  {
    name: 'SettingFilePicker',
    component: SettingFilePicker,
    inputSelector: 'input.setting-input',
    initialProps: {
      title: 'File setting',
      description: 'File description',
      modelValue: 'fixture folder path',
      placeholder: 'Choose a fixture folder',
      browseButtonText: 'Choose fixture',
      pickerType: 'directory',
    },
    updatedProps: {
      title: 'Updated file setting',
      description: '',
      modelValue: 'updated fixture folder path',
      placeholder: 'Updated fixture placeholder',
      browseButtonText: 'Updated fixture action',
    },
  },
]

const ownedMounts: OwnedMount[] = []

function mountSettingControl(testCase: SettingControlCase, title: string): OwnedMount {
  const root = document.createElement('div')
  document.body.append(root)

  let wrapper: VueWrapper
  try {
    wrapper = mount(testCase.component, {
      attachTo: root,
      props: { ...testCase.initialProps, title },
    })
  } catch (error) {
    root.remove()
    throw error
  }

  const ownedMount = { wrapper, root }
  ownedMounts.push(ownedMount)
  return ownedMount
}

function getLabelAndInput(
  mounted: OwnedMount,
  testCase: SettingControlCase,
): { label: HTMLLabelElement; input: HTMLInputElement } {
  return {
    label: mounted.wrapper.get('label.setting-label').element as HTMLLabelElement,
    input: mounted.wrapper.get(testCase.inputSelector).element as HTMLInputElement,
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

describe('settings native input control association', () => {
  it.each(settingControlCases)(
    '$name associates each connected label with its own native input across simultaneous instances',
    (testCase) => {
      const first = mountSettingControl(testCase, `${testCase.name} first instance`)
      const second = mountSettingControl(testCase, `${testCase.name} second instance`)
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

  it.each(settingControlCases)(
    '$name keeps its input association when displayed props and value update',
    async (testCase) => {
      const mounted = mountSettingControl(testCase, `${testCase.name} update instance`)
      const { label, input } = getLabelAndInput(mounted, testCase)
      const originalId = input.id

      await mounted.wrapper.setProps(testCase.updatedProps)

      expect(mounted.wrapper.get(testCase.inputSelector).element).toBe(input)
      expect(input.value).toBe(testCase.updatedProps.modelValue)
      expect(input.id).not.toBe('')
      expect(input.id).toBe(originalId)
      expect(label.control).toBe(input)
      expect(label.htmlFor).toBe(originalId)
      expect(mounted.wrapper.get('.setting-title').text()).toBe(testCase.updatedProps.title)
      expect(mounted.wrapper.find('.setting-desc').exists()).toBe(false)

      if (testCase.name === 'SettingInput') {
        expect(input.readOnly).toBe(true)
        expect(input.placeholder).toBe(testCase.updatedProps.placeholder)
      }

      if (testCase.name === 'SettingFilePicker') {
        expect(input.readOnly).toBe(true)
        expect(input.placeholder).toBe(testCase.updatedProps.placeholder)
        expect(mounted.wrapper.get('.btn-browse').text()).toBe(testCase.updatedProps.browseButtonText)
        expect(mounted.wrapper.emitted('update:modelValue')).toBeUndefined()
        expect(mounted.wrapper.emitted('browse')).toBeUndefined()
      }
    },
  )

  it.each(settingControlCases)(
    '$name keeps a surviving instance isolated when another unmounts and a new one mounts',
    (testCase) => {
      const retired = mountSettingControl(testCase, `${testCase.name} retired instance`)
      const survivor = mountSettingControl(testCase, `${testCase.name} surviving instance`)
      const retiredPair = getLabelAndInput(retired, testCase)
      const survivorPair = getLabelAndInput(survivor, testCase)

      unmountOwned(retired)
      const reopened = mountSettingControl(testCase, `${testCase.name} reopened instance`)
      const reopenedPair = getLabelAndInput(reopened, testCase)

      expect(retiredPair.input.isConnected).toBe(false)
      expect(survivorPair.label.control).toBe(survivorPair.input)
      expect(reopenedPair.label.control).toBe(reopenedPair.input)
      expect(reopenedPair.input.id).not.toBe(survivorPair.input.id)
      expect(reopenedPair.label.control).not.toBe(retiredPair.input)
    },
  )

  it('keeps input IDs unique when all three settings control types are mounted together', () => {
    const mounted = settingControlCases.map((testCase) =>
      mountSettingControl(testCase, `${testCase.name} cross-type instance`),
    )
    const pairs = settingControlCases.map((testCase, index) =>
      getLabelAndInput(mounted[index], testCase),
    )
    const ids = pairs.map(({ input }) => input.id)

    expect(ids.every((id) => id.length > 0)).toBe(true)
    expect(new Set(ids).size).toBe(settingControlCases.length)
    for (const { label, input } of pairs) {
      expect(label.control).toBe(input)
      expect(label.htmlFor).toBe(input.id)
    }
  })
})

describe('settings native input event contracts', () => {
  it('SettingInput emits one string input value and preserves the original blur event', () => {
    const testCase = settingControlCases[0]
    const mounted = mountSettingControl(testCase, 'Input event contract')
    const { input } = getLabelAndInput(mounted, testCase)

    input.value = 'changed input value'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    const blurEvent = new Event('blur')
    input.dispatchEvent(blurEvent)

    expect(mounted.wrapper.emitted('update:modelValue')).toEqual([['changed input value']])
    expect(mounted.wrapper.emitted('blur')).toEqual([[blurEvent]])
  })

  it('SettingColorPicker emits one string color value', () => {
    const testCase = settingControlCases[1]
    const mounted = mountSettingControl(testCase, 'Color event contract')
    const { input } = getLabelAndInput(mounted, testCase)

    input.value = '#a1b2c3'
    input.dispatchEvent(new Event('input', { bubbles: true }))

    expect(mounted.wrapper.emitted('update:modelValue')).toEqual([['#a1b2c3']])
  })

  it('SettingFilePicker keeps its path input read-only and emits no update or browse during prop changes', async () => {
    const testCase = settingControlCases[2]
    const mounted = mountSettingControl(testCase, 'File path projection')
    const { label, input } = getLabelAndInput(mounted, testCase)

    expect(input.readOnly).toBe(true)
    expect(input.value).toBe(testCase.initialProps.modelValue)
    expect(label.control).toBe(input)

    await mounted.wrapper.setProps(testCase.updatedProps)

    expect(input.readOnly).toBe(true)
    expect(input.value).toBe(testCase.updatedProps.modelValue)
    expect(label.control).toBe(input)
    expect(mounted.wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(mounted.wrapper.emitted('browse')).toBeUndefined()
  })
})
