import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import SettingSelect from '../components/settings/SettingSelect.vue'

type SettingSelectTestProps = {
  title: string
  description: string
  modelValue: string | number
  options: Array<{ value: string | number; label: string }>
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

describe('SettingSelect native label association', () => {
  it('associates each mounted label with its own native select', () => {
    const first = mountSettingSelect('First setting')
    const second = mountSettingSelect('Second setting')
    const firstLabel = first.wrapper.get('label.setting-label').element as HTMLLabelElement
    const secondLabel = second.wrapper.get('label.setting-label').element as HTMLLabelElement
    const firstSelect = first.wrapper.get('select.setting-select').element as HTMLSelectElement
    const secondSelect = second.wrapper.get('select.setting-select').element as HTMLSelectElement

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
    const originalId = select.id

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
    expect(label.control).toBe(select)
    expect(label.htmlFor).toBe(originalId)
    expect(select.id).toBe(originalId)
    expect(mounted.wrapper.get('.setting-title').text()).toBe('Updated setting')
    expect(mounted.wrapper.find('.setting-desc').exists()).toBe(false)
  })

  it('forwards each connected label click only to its own select', () => {
    const first = mountSettingSelect('First setting')
    const second = mountSettingSelect('Second setting')
    const firstLabel = first.wrapper.get('label.setting-label').element as HTMLLabelElement
    const secondLabel = second.wrapper.get('label.setting-label').element as HTMLLabelElement
    const firstSelect = first.wrapper.get('select.setting-select').element as HTMLSelectElement
    const secondSelect = second.wrapper.get('select.setting-select').element as HTMLSelectElement
    let firstClicks = 0
    let secondClicks = 0
    firstSelect.addEventListener('click', () => { firstClicks += 1 })
    secondSelect.addEventListener('click', () => { secondClicks += 1 })

    firstLabel.click()
    expect(firstClicks).toBe(1)
    expect(secondClicks).toBe(0)

    secondLabel.click()
    expect(firstClicks).toBe(1)
    expect(secondClicks).toBe(1)
  })

  it('keeps a surviving instance isolated when another unmounts and a new one mounts', () => {
    const retired = mountSettingSelect('Retired setting')
    const survivor = mountSettingSelect('Surviving setting')
    const retiredSelect = retired.wrapper.get('select.setting-select').element as HTMLSelectElement
    const survivorLabel = survivor.wrapper.get('label.setting-label').element as HTMLLabelElement
    const survivorSelect = survivor.wrapper.get('select.setting-select').element as HTMLSelectElement

    unmountOwned(retired)
    const reopened = mountSettingSelect('Reopened setting')
    const reopenedLabel = reopened.wrapper.get('label.setting-label').element as HTMLLabelElement
    const reopenedSelect = reopened.wrapper.get('select.setting-select').element as HTMLSelectElement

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
})
