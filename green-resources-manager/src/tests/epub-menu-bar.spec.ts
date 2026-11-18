import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import MenuBar from '../components/epub-reader-v2/MenuBar.vue'
import i18n from '../locales'

const cleanup: Array<() => void> = []

afterEach(() => {
  cleanup.splice(0).reverse().forEach(dispose => dispose())
})

function openMenu() {
  const originalLocale = i18n.global.locale.value
  i18n.global.locale.value = 'en'
  const outside = document.createElement('button')
  const target = document.createElement('div')
  document.body.append(outside, target)

  const menu = mount(MenuBar, {
    attachTo: target,
    props: {
      ifTitleAndMenuShow: true,
      defaultFontSize: 16,
      defaultTheme: 0,
      fontSizeList: [{ fontSize: 16 }, { fontSize: 22 }],
      themeList: [
        { name: 'Default', style: { body: { background: '#fff' } } },
        { name: 'Night', style: { body: { background: '#000' } } },
      ],
    },
  })
  cleanup.push(() => {
    menu.unmount()
    target.remove()
    outside.remove()
    i18n.global.locale.value = originalLocale
  })
  return { menu, outside }
}

describe('EPUB reader settings controls', () => {
  it('opens the real font and background controls and emits the original preference values', async () => {
    const { menu } = openMenu()
    const font = menu.get<HTMLButtonElement>('[data-setting="fontSize"]')
    const background = menu.get<HTMLButtonElement>('[data-setting="backgroundColor"]')
    expect(font.attributes('aria-label')).toBe('Font size')
    expect(background.attributes('aria-label')).toBe('Background color')
    expect(menu.find('section').exists()).toBe(false)

    await font.trigger('click')
    const section = menu.get('section')
    expect(section.attributes('id')).toBe(font.attributes('aria-controls'))
    expect(section.get('h2').text()).toBe('Font size')
    expect(font.attributes('aria-expanded')).toBe('true')
    const sizes = section.findAll('button[aria-pressed]')
    expect(sizes.map(option => option.attributes('aria-pressed'))).toEqual(['true', 'false'])
    expect(document.activeElement).toBe(sizes[0].element)
    await sizes[1].trigger('click')
    expect(menu.emitted('setFontSize')).toEqual([[22]])
    await menu.setProps({ defaultFontSize: 22 })
    expect(sizes[1].attributes('aria-pressed')).toBe('true')

    await background.trigger('click')
    const colors = section.findAll('button[aria-pressed]')
    expect(font.attributes('aria-expanded')).toBe('false')
    expect(background.attributes('aria-expanded')).toBe('true')
    expect(section.get('h2').text()).toBe('Background color')
    expect(colors.map(option => option.attributes('aria-pressed'))).toEqual(['true', 'false'])
    await colors[1].trigger('click')
    expect(menu.emitted('setTheme')).toEqual([[1]])
    await menu.setProps({ defaultTheme: 1 })
    expect(colors[1].attributes('aria-pressed')).toBe('true')

    await colors[0].trigger('keydown', { key: 'Escape' })
    expect(menu.find('section').exists()).toBe(false)
    expect(document.activeElement).toBe(background.element)
  })

  it('keeps the reader close method and readiness event and does not steal external focus', async () => {
    const { menu, outside } = openMenu()
    const font = menu.get<HTMLButtonElement>('[data-setting="fontSize"]')
    await menu.setProps({ bookAvailable: true })
    await menu.setProps({ bookAvailable: false })
    expect(menu.emitted('getCurrentLocation')).toEqual([[], []])

    await font.trigger('click')
    outside.focus()
    menu.vm.hideSetting()
    await menu.vm.$nextTick()
    expect(menu.find('section').exists()).toBe(false)
    expect(document.activeElement).toBe(outside)

    await font.trigger('click')
    i18n.global.locale.value = 'zh-CN'
    await menu.vm.$nextTick()
    expect(menu.get('h2').text()).toBe('字体大小')
    expect(font.attributes('aria-label')).toBe('字体大小')
    await font.trigger('click')
    expect(menu.find('section').exists()).toBe(false)
  })
})
