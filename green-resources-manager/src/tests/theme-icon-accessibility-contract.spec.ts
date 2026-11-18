import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import AppIcon from '../components/common/AppIcon.vue'
import SidebarThemeIcon from '../components/theme-icons/SidebarThemeIcon.vue'
import AdaptiveThemeIcon from '../components/theme-icons/AdaptiveThemeIcon.vue'

const cases = [
  { title: 'unnamed', props: {}, hidden: true, label: '' },
  { title: 'named', props: { label: 'Home' }, hidden: false, label: 'Home' },
  { title: 'explicitly decorative even when named', props: { label: 'Home', decorative: true }, hidden: true, label: '' },
]

describe('shared icon accessibility contract', () => {
  for (const component of [AppIcon, SidebarThemeIcon, AdaptiveThemeIcon]) {
    it.each(cases)(`${component.__name}: $title`, async ({ props, hidden, label }) => {
      const wrapper = mount(component, { props: { name: 'home', ...props } })
      function check() {
        const image = wrapper.find('img, svg')
        expect(image.attributes('aria-hidden')).toBe(hidden ? 'true' : undefined)
        expect(image.attributes('role')).toBe(hidden ? undefined : 'img')
        if (image.element.tagName === 'IMG') expect(image.attributes('alt')).toBe(label)
        else expect(image.attributes('aria-label')).toBe(hidden ? undefined : label)
      }
      check()
      if (wrapper.find('img').exists()) {
        await wrapper.get('img').trigger('error')
        check()
        await wrapper.setProps({ name: 'search' })
        expect(wrapper.find('img').exists()).toBe(true)
        check()
      }
      wrapper.unmount()
    })
  }
})
