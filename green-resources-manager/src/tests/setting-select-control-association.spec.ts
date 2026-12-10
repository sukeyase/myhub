import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'
import SettingSelect from '../components/settings/SettingSelect.vue'
import FunSelect from '../fun-ui/data-input/Select/FunSelect.vue'

type SettingSelectTestProps = {
  title: string
  description: string
  modelValue: string | number
  options: Array<{ value: string | number; label: string }>
}
type FunSelectTestProps = {
  modelValue: string | number
  options: Array<{ value: string | number; label: string; disabled?: boolean }>
  placeholder?: string
  disabled?: boolean
}
type OwnedMount = { wrapper: VueWrapper; root: HTMLElement }
const ownedMounts: OwnedMount[] = []

function mountSettingSelect(
  title: string,
  overrides: Partial<SettingSelectTestProps> = {},
): OwnedMount {
  const root = document.createElement('div')
  document.body.append(root)

  let wrapper: VueWrapper
  try {
    wrapper = mount(SettingSelect, {
      attachTo: root,
      props: {
        title,
        description: `${title} description`,
        modelValue: 'first',
        options: [
          { value: 'first', label: 'First' },
          { value: 2, label: 'Second' },
        ],
        ...overrides,
      },
    })
  } catch (error) {
    root.remove()
    throw error
  }
  const ownedMount = { wrapper, root }
  ownedMounts.push(ownedMount)
  return ownedMount
}

function mountFunSelect(props: FunSelectTestProps): OwnedMount {
  const root = document.createElement('div')
  document.body.append(root)

  let wrapper: VueWrapper
  try {
    wrapper = mount(FunSelect, { attachTo: root, props })
  } catch (error) {
    root.remove()
    throw error
  }
  const ownedMount = { wrapper, root }
  ownedMounts.push(ownedMount)
  return ownedMount
}

const RejectedBackgroundSourceParent = defineComponent({
  components: { SettingSelect },
  setup() {
    const modelValue = ref<string | number>('theme')
    const settingSelectRef = ref<{ $forceUpdate: () => void } | null>(null)
    const options = [
      { value: 'theme', label: 'Theme' },
      { value: 'user', label: 'Custom image' },
    ]

    const rejectUpdateAndRefreshWrapper = async (value: string | number): Promise<void> => {
      if (value === modelValue.value) return
      await Promise.resolve()
      settingSelectRef.value?.$forceUpdate()
    }

    return {
      modelValue,
      settingSelectRef,
      options,
      rejectUpdateAndRefreshWrapper,
    }
  },
  template: `
    <SettingSelect
      ref="settingSelectRef"
      title="Background source"
      :model-value="modelValue"
      :options="options"
      @update:model-value="rejectUpdateAndRefreshWrapper"
    />
  `,
})

function mountRejectedBackgroundSourceParent(): OwnedMount {
  const root = document.createElement('div')
  document.body.append(root)

  let wrapper: VueWrapper
  try {
    wrapper = mount(RejectedBackgroundSourceParent, { attachTo: root })
  } catch (error) {
    root.remove()
    throw error
  }
  const ownedMount = { wrapper, root }
  ownedMounts.push(ownedMount)
  return ownedMount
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

describe('SettingSelect label association', () => {
  it('associates each mounted label with its own visible combobox', () => {
    const first = mountSettingSelect('First setting')
    const second = mountSettingSelect('Second setting')
    const firstLabel = first.wrapper.get('label.setting-label').element as HTMLLabelElement
    const secondLabel = second.wrapper.get('label.setting-label').element as HTMLLabelElement
    const firstSelect = first.wrapper.get('button[role=combobox]').element as HTMLButtonElement
    const secondSelect = second.wrapper.get('button[role=combobox]').element as HTMLButtonElement

    expect(firstLabel.control).toBe(firstSelect)
    expect(secondLabel.control).toBe(secondSelect)
    expect(firstLabel.control).not.toBe(secondSelect)
    expect(secondLabel.control).not.toBe(firstSelect)
    expect(firstLabel.isConnected).toBe(true)
    expect(secondLabel.isConnected).toBe(true)
    expect(firstSelect.isConnected).toBe(true)
    expect(secondSelect.isConnected).toBe(true)
    expect(firstSelect.id).not.toBe('')
    expect(secondSelect.id).not.toBe(firstSelect.id)
    expect(firstLabel.htmlFor).toBe(firstSelect.id)
    expect(secondLabel.htmlFor).toBe(secondSelect.id)
  })

  it('keeps the same association while props and options update', async () => {
    const mounted = mountSettingSelect('Initial setting')
    const label = mounted.wrapper.get('label.setting-label').element as HTMLLabelElement
    const select = mounted.wrapper.get('select.setting-select').element as HTMLSelectElement
    const trigger = select.previousElementSibling as HTMLButtonElement
    const originalId = trigger.id

    await mounted.wrapper.setProps({
      title: 'Updated setting',
      description: '',
      modelValue: 2,
      options: [
        { value: 'first', label: 'First' },
        { value: 2, label: 'Updated second' },
      ],
    })

    expect(mounted.wrapper.get('select.setting-select').element).toBe(select)
    expect(select.value).toBe('2')
    expect(label.control).toBe(select.previousElementSibling)
    expect(label.htmlFor).toBe(originalId)
    expect(trigger.id).toBe(originalId)
    expect(mounted.wrapper.get('.setting-title').text()).toBe('Updated setting')
    expect(mounted.wrapper.find('.setting-desc').exists()).toBe(false)
  })

  it('forwards each connected label click only to its own visible combobox', () => {
    const first = mountSettingSelect('First setting')
    const second = mountSettingSelect('Second setting')
    const firstLabel = first.wrapper.get('label.setting-label').element as HTMLLabelElement
    const secondLabel = second.wrapper.get('label.setting-label').element as HTMLLabelElement
    const firstSelect = first.wrapper.get('button[role=combobox]').element as HTMLButtonElement
    const secondSelect = second.wrapper.get('button[role=combobox]').element as HTMLButtonElement
    let firstClicks = 0
    let secondClicks = 0
    firstSelect.addEventListener('click', () => { firstClicks += 1 })
    secondSelect.addEventListener('click', () => { secondClicks += 1 })

    firstLabel.click()
    expect(firstClicks).toBe(1)
    expect(secondClicks).toBe(0)
    expect(document.activeElement).toBe(firstSelect)

    secondLabel.click()
    expect(firstClicks).toBe(1)
    expect(secondClicks).toBe(1)
    expect(document.activeElement).toBe(secondSelect)
  })

  it('keeps a surviving instance isolated when another unmounts and a new one mounts', () => {
    const retired = mountSettingSelect('Retired setting')
    const survivor = mountSettingSelect('Surviving setting')
    const retiredSelect = retired.wrapper.get('button[role=combobox]').element as HTMLButtonElement
    const survivorLabel = survivor.wrapper.get('label.setting-label').element as HTMLLabelElement
    const survivorSelect = survivor.wrapper.get('button[role=combobox]').element as HTMLButtonElement

    unmountOwned(retired)
    const reopened = mountSettingSelect('Reopened setting')
    const reopenedLabel = reopened.wrapper.get('label.setting-label').element as HTMLLabelElement
    const reopenedSelect = reopened.wrapper.get('button[role=combobox]').element as HTMLButtonElement

    expect(retiredSelect.isConnected).toBe(false)
    expect(survivorLabel.control).toBe(survivorSelect)
    expect(reopenedLabel.control).toBe(reopenedSelect)
    expect(reopenedSelect.id).not.toBe(survivorSelect.id)
    expect(reopenedLabel.control).not.toBe(retiredSelect)
  })

  it('emits one string value for a change to a numeric option', () => {
    const mounted = mountSettingSelect('Numeric setting')
    const select = mounted.wrapper.get('select.setting-select').element as HTMLSelectElement
    select.value = '2'
    select.dispatchEvent(new Event('change', { bubbles: true }))

    expect(mounted.wrapper.emitted('update:modelValue')).toEqual([['2']])
  })

  it('uses the real FunSelect native element for string and numeric initial values', () => {
    const stringSetting = mountSettingSelect('String setting')
    const numericSetting = mountSettingSelect('Numeric setting', { modelValue: 2 })
    const stringControl = stringSetting.wrapper.findComponent(FunSelect)
    const numericControl = numericSetting.wrapper.findComponent(FunSelect)
    const stringLabel = stringSetting.wrapper.get('label.setting-label').element as HTMLLabelElement
    const numericLabel = numericSetting.wrapper.get('label.setting-label').element as HTMLLabelElement
    const stringSelect = stringSetting.wrapper.get('select.setting-select').element as HTMLSelectElement
    const numericSelect = numericSetting.wrapper.get('select.setting-select').element as HTMLSelectElement

    expect(stringControl.exists()).toBe(true)
    expect(numericControl.exists()).toBe(true)
    expect(stringSelect).toBeInstanceOf(HTMLSelectElement)
    expect(numericSelect).toBeInstanceOf(HTMLSelectElement)
    expect(stringSelect.value).toBe('first')
    expect(numericSelect.value).toBe('2')
    expect(stringLabel.control).toBe(stringSelect.previousElementSibling)
    expect(numericLabel.control).toBe(numericSelect.previousElementSibling)
    expect(stringSelect.previousElementSibling?.id).toBe(stringLabel.htmlFor)
    expect(numericSelect.previousElementSibling?.id).toBe(numericLabel.htmlFor)
  })

  it('keeps the native select and label stable through option updates and an unmatched value', async () => {
    const mounted = mountSettingSelect('Updating setting')
    const label = mounted.wrapper.get('label.setting-label').element as HTMLLabelElement
    const select = mounted.wrapper.get('select.setting-select').element as HTMLSelectElement

    await mounted.wrapper.setProps({
      modelValue: 2,
      options: [
        { value: 'first', label: 'First' },
        { value: 2, label: 'Updated second' },
      ],
    })

    expect(mounted.wrapper.get('select.setting-select').element).toBe(select)
    expect(select.value).toBe('2')
    expect(select.options[1]?.textContent).toBe('Updated second')
    expect(label.control).toBe(select.previousElementSibling)

    await mounted.wrapper.setProps({
      modelValue: 'not-present',
      options: [{ value: 'first', label: 'First' }],
    })

    expect(mounted.wrapper.get('select.setting-select').element).toBe(select)
    expect(select.selectedIndex).toBe(-1)
    expect(label.control).toBe(select.previousElementSibling)
  })

  it('forwards the real FunSelect change value as a string and preserves its native event', () => {
    const mounted = mountSettingSelect('Numeric setting', { modelValue: 2 })
    const funSelect = mounted.wrapper.findComponent(FunSelect)
    const select = mounted.wrapper.get('select.setting-select').element as HTMLSelectElement
    const changeEvent = new Event('change', { bubbles: true })

    select.value = '2'
    select.dispatchEvent(changeEvent)

    expect(funSelect.emitted('change')).toEqual([['2', changeEvent]])
    expect(typeof funSelect.emitted('change')?.[0]?.[0]).toBe('string')
    expect(mounted.wrapper.emitted('update:modelValue')).toEqual([['2']])
  })

  it('keeps placeholder, disabled-option, and native disabled behavior on FunSelect', async () => {
    const mounted = mountFunSelect({
      modelValue: 'locked',
      placeholder: 'Choose an option',
      options: [
        { value: 'locked', label: 'Unavailable', disabled: true },
        { value: 'available', label: 'Available' },
      ],
    })
    const select = mounted.wrapper.get('select').element as HTMLSelectElement

    expect(select.options[0]?.value).toBe('')
    expect(select.options[0]?.disabled).toBe(true)
    expect(select.options[1]?.disabled).toBe(true)
    expect(select.options[2]?.disabled).toBe(false)
    expect(select.disabled).toBe(false)

    await mounted.wrapper.setProps({ disabled: true })

    expect(select.disabled).toBe(true)
    expect(select.classList.contains('fun-select--disabled')).toBe(true)
  })

  it('keeps the exposed focus and blur methods bound to the visible combobox', () => {
    const mounted = mountFunSelect({
      modelValue: 'first',
      options: [{ value: 'first', label: 'First' }],
    })
    const select = mounted.wrapper.get('select').element as HTMLSelectElement
    const exposed = mounted.wrapper.vm as unknown as {
      focus: () => void
      blur: () => void
      getSelectElement: () => HTMLSelectElement | null
    }

    exposed.focus()
    exposed.blur()

    expect(exposed.getSelectElement()).toBe(select)
  })

  it('restores a parent-rejected value after wrapper forceUpdate without replacing the focused select', async () => {
    const mounted = mountRejectedBackgroundSourceParent()
    const settingSelect = mounted.wrapper.findComponent(SettingSelect)
    const label = settingSelect.get('label.setting-label').element as HTMLLabelElement
    const select = settingSelect.get('select.setting-select').element as HTMLSelectElement
    const trigger = select.previousElementSibling as HTMLButtonElement
    const originalId = trigger.id

    expect(select.value).toBe('theme')
    select.focus()
    select.value = 'user'
    select.dispatchEvent(new Event('change', { bubbles: true }))

    await Promise.resolve()
    await nextTick()

    expect(settingSelect.props('modelValue')).toBe('theme')
    expect(select.value).toBe('theme')
    expect(settingSelect.get('select.setting-select').element).toBe(select)
    expect(settingSelect.get('label.setting-label').element).toBe(label)
    expect(label.control).toBe(select.previousElementSibling)
    expect(trigger.id).toBe(originalId)
    expect(label.htmlFor).toBe(originalId)
    expect(document.activeElement).toBe(settingSelect.get('button[role=combobox]').element)
    expect(settingSelect.emitted('update:modelValue')).toEqual([['user']])
  })
})
