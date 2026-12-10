import { flushPromises, mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import AppButton from '../components/common/AppButton.vue'
import AppIconButton from '../components/common/AppIconButton.vue'
import AppSegmentedControl from '../components/common/AppSegmentedControl.vue'
import AppSelect from '../components/common/AppSelect.vue'

describe('AppButton', () => {
  const variants = ['solid', 'soft', 'outline', 'ghost'] as const
  const sizes = ['sm', 'md', 'lg'] as const

  it.each(variants.flatMap(variant => sizes.map(size => ({ variant, size }))))(
    'renders the $variant variant at $size',
    async ({ variant, size }) => {
      const wrapper = mount(AppButton, { props: { variant, size } })
      expect(wrapper.classes()).toEqual(expect.arrayContaining([
        `fun-button--${variant}`,
        `fun-button--${size}`,
      ]))
      await wrapper.get('button').trigger('click')
      expect(wrapper.emitted('click')).toHaveLength(1)
      wrapper.unmount()
    },
  )

  it('reports a busy state and suppresses clicks until loading ends', async () => {
    const wrapper = mount(AppButton, {
      props: { loading: true, nativeType: 'submit' },
      slots: { default: 'Save' },
    })
    const button = wrapper.get('button')
    expect(button.attributes('aria-busy')).toBe('true')
    expect(button.element.disabled).toBe(true)
    expect(button.text()).toBe('Save')
    expect(button.find('.fun-button__spinner').exists()).toBe(true)
    await button.trigger('click')
    await button.trigger('click')
    expect(wrapper.emitted('click')).toBeUndefined()
    await wrapper.setProps({ loading: false })
    await button.trigger('click')
    expect(wrapper.emitted('click')).toHaveLength(1)
    wrapper.unmount()
  })

  it('uses semantic error ink for a legacy danger button', () => {
    const wrapper = mount(AppButton, { props: { type: 'danger' } })
    expect(wrapper.classes()).toEqual(expect.arrayContaining(['fun-button--danger', 'fun-button--soft']))
    const source = readFileSync('src/components/common/AppButton.vue', 'utf8')
    expect(source).toMatch(/&--danger\s*\{[^}]*color-mix\(in srgb, var\(--status-error\) 88%, var\(--text-primary\)\)/)
    wrapper.unmount()
  })
})

describe('AppSegmentedControl', () => {
  it('selects by click and moves focus and selection past disabled options', async () => {
    const wrapper = mount(AppSegmentedControl, {
      attachTo: document.body,
      props: {
        modelValue: 1,
        ariaLabel: 'Layout',
        options: [
          { value: 1, label: 'Grid' },
          { value: 2, label: 'Unavailable', disabled: true },
          { value: 3, label: 'List', count: 0 },
        ],
      },
    })
    try {
      expect(wrapper.get('[role="radiogroup"]').attributes('aria-label')).toBe('Layout')
      const [grid, unavailable, list] = wrapper.findAll<HTMLButtonElement>('[role="radio"]')
      expect(grid.attributes('aria-checked')).toBe('true')
      expect(list.text()).toContain('0')
      expect(unavailable.element.disabled).toBe(true)
      await list.trigger('click')
      expect(wrapper.emitted('update:modelValue')).toEqual([[3]])
      await wrapper.setProps({ modelValue: 3 })
      expect(list.attributes('aria-checked')).toBe('true')
      expect(grid.attributes('tabindex')).toBe('-1')
      await list.trigger('keydown', { key: 'ArrowLeft' })
      expect(document.activeElement).toBe(grid.element)
      expect(wrapper.emitted('update:modelValue')).toEqual([[3], [1]])
      await grid.trigger('keydown', { key: 'ArrowRight' })
      expect(document.activeElement).toBe(list.element)
      expect(wrapper.emitted('update:modelValue')).toEqual([[3], [1], [3]])
    } finally {
      wrapper.unmount()
    }
  })
})

describe('AppIconButton', () => {
  it('binds its required accessible name and ignores activation while disabled', async () => {
    const onClick = vi.fn()
    const wrapper = mount(AppIconButton, {
      props: { icon: 'bookmark', label: 'Bookmark', active: true, disabled: true, onClick },
    })
    const button = wrapper.get('button')
    expect(button.attributes('aria-label')).toBe('Bookmark')
    expect(button.attributes('title')).toBe('Bookmark')
    expect(button.attributes('aria-pressed')).toBe('true')
    expect(button.element.disabled).toBe(true)
    await button.trigger('click')
    expect(onClick).not.toHaveBeenCalled()
    await wrapper.setProps({ disabled: false, active: false })
    expect(button.attributes('aria-pressed')).toBe('false')
    await button.trigger('click')
    expect(onClick).toHaveBeenCalledOnce()
    wrapper.unmount()
  })
})

describe('AppSelect', () => {
  it('teleports the menu, supports keyboard selection and closes on Escape', async () => {
    const wrapper = mount(AppSelect, {
      attachTo: document.body,
      props: {
        modelValue: 'grid',
        options: [{ value: 'grid', label: 'Grid' }, { value: 'list', label: 'List' }],
      },
    })
    try {
      const trigger = wrapper.get<HTMLButtonElement>('button[role="combobox"]')
      vi.spyOn(trigger.element, 'getClientRects').mockReturnValue({ length: 0 } as DOMRectList)
      trigger.element.focus()
      await trigger.trigger('keydown', { key: 'ArrowDown' })
      await flushPromises()
      const menu = document.body.querySelector('[role="listbox"]')
      expect(menu).not.toBeNull()
      expect(wrapper.element.contains(menu)).toBe(false)
      expect(trigger.attributes('aria-expanded')).toBe('true')
      expect(menu?.querySelector('[aria-selected="true"]')?.textContent).toContain('Grid')
      await trigger.trigger('keydown', { key: 'ArrowDown' })
      expect(document.getElementById(trigger.attributes('aria-activedescendant'))?.textContent).toContain('List')
      await trigger.trigger('keydown', { key: 'ArrowUp' })
      expect(document.getElementById(trigger.attributes('aria-activedescendant'))?.textContent).toContain('Grid')
      await trigger.trigger('keydown', { key: 'ArrowDown' })
      await trigger.trigger('keydown', { key: 'Enter' })
      expect(wrapper.emitted('update:modelValue')).toEqual([['list']])
      expect(trigger.attributes('aria-expanded')).toBe('false')
      await trigger.trigger('click')
      await trigger.trigger('keydown', { key: 'Escape' })
      expect(document.body.querySelector('[role="listbox"]')).toBeNull()
      expect(document.activeElement).toBe(trigger.element)
      expect(wrapper.emitted('update:modelValue')).toEqual([['list']])
    } finally {
      wrapper.unmount()
    }
  })
})
