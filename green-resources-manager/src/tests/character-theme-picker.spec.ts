import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import CharacterThemePicker from '../components/settings/CharacterThemePicker.vue'

describe('CharacterThemePicker', () => {
  it('pairs each named choice with its light and dark scene and emits the next theme', async () => {
    const labels: Record<string, string> = {
      'settings.theme.a': 'A · 绯雪',
      'settings.theme.b': 'B · 日代千鹤',
      'settings.theme.d': 'D · 马剃天爱星',
      'settings.theme.aDescription': '冰蓝、银白与一抹朱红',
      'settings.theme.bDescription': '暖米色书页与鼠尾草绿',
      'settings.theme.dDescription': '湖蓝涟漪与淡紫花瓣',
    }
    const picker = mount(CharacterThemePicker, {
      props: { title: '角色主题的日景与夜景预览', modelValue: 'b', disabled: false },
      global: { mocks: { $t: (key: string) => labels[key] } },
    })

    expect(picker.get('legend').text()).toBe('角色主题的日景与夜景预览')
    const options = picker.findAll('label')
    expect(options.map(option => option.get('.character-theme-picker__name').text())).toEqual(Object.values(labels).slice(0, 3))
    const radios = picker.findAll<HTMLInputElement>('input[type="radio"]')
    expect(new Set(radios.map(radio => radio.element.name)).size).toBe(1)
    expect(radios.map(radio => radio.element.checked)).toEqual([false, true, false])
    for (const [index, theme] of ['a', 'b', 'd'].entries()) {
      const descriptionId = radios[index].attributes('aria-describedby')
      expect(options[index].get(`[id="${descriptionId}"]`).text()).toBe(labels[`settings.theme.${theme}Description`])
      const scenes = options[index].findAll(`[data-character-theme="${theme}"][aria-hidden="true"]`)
      expect(scenes.map(scene => scene.attributes('data-character-scheme'))).toEqual(['light', 'dark'])
    }

    await radios[2].setValue(true)
    expect(picker.emitted('update:modelValue')).toEqual([['d']])
    await picker.setProps({ modelValue: 'd' })
    await picker.setProps({ modelValue: 'auto', disabled: true })
    expect(radios.map(radio => radio.element.checked)).toEqual([false, false, false])
    expect(picker.get('fieldset').attributes('disabled')).toBeDefined()
    picker.unmount()
  })
})
