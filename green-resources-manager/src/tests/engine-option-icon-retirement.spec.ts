import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import EngineOptionIcon from '../components/common/EngineOptionIcon.vue'
import { FormField_SelectEngine } from '../configs/resources/base/FormField'

vi.mock('../utils/SaveManager.ts', () => ({ default: { loadSettings: vi.fn().mockResolvedValue({}) } }))
vi.mock('../utils/NotificationService.ts', () => ({ default: { native: vi.fn(), toast: vi.fn() } }))
vi.mock('../utils/AlertService.ts', () => ({ default: { warning: vi.fn(), error: vi.fn() } }))
vi.mock('../utils/GameEngineDetector.ts', () => ({ detectGameEngine: vi.fn() }))
import ResourceMetadataForm from '../components/ResourceMetadataForm.vue'

describe('engine option icon retirement', () => {
  it.each([undefined, null, '', 'default.png'])('uses canonical currentColor software for %s', (icon) => {
    const wrapper = mount(EngineOptionIcon, { props: { icon } })
    expect(wrapper.find('img').exists()).toBe(false)
    const svg = wrapper.get('svg')
    expect(svg.attributes('data-icon-key')).toBe('software')
    expect(svg.attributes('stroke')).toBe('currentColor')
    expect(svg.attributes('width')).toBe('16')
    expect(svg.attributes('aria-hidden')).toBe('true')
    wrapper.unmount()
  })

  it('keeps all 56 named engine entries selectable with a neutral glyph', () => {
    const options = new FormField_SelectEngine('engine').options as {name: string; icon: string}[]
    expect(options.some(option => option.icon === 'default.png')).toBe(false)
    const icons = [...new Set(options.map(option => option.icon).filter(Boolean))]
    expect(options).toHaveLength(56)
    expect(new Set(options.map(option => option.name)).size).toBe(56)
    expect(icons).toEqual(['icon:software'])
    for (const icon of icons) {
      const wrapper = mount(EngineOptionIcon, { props: { icon } })
      expect(wrapper.find('img').exists()).toBe(false)
      expect(wrapper.get('svg').attributes('data-icon-key')).toBe('software')
      wrapper.unmount()
    }
    expect(options.find(option => option.name === 'CryEngine')?.icon).toBe('icon:software')
    expect(options.find(option => option.name === '其他')?.icon).toBe('icon:software')
  })

  it('ignores legacy and custom logo filenames when the option changes', async () => {
    const wrapper = mount(EngineOptionIcon, { props: { icon: 'custom-engine.png' } })
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.get('svg').attributes('data-icon-key')).toBe('software')
    await wrapper.setProps({ icon: 'unity.png' })
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.get('svg').attributes('data-icon-key')).toBe('software')
    wrapper.unmount()
  })

  it('renders actual dropdown options and preserves custom selection values', async () => {
    class CustomResource {
      engine = new FormField_SelectEngine('Engine')
      constructor() {
        this.engine.options = [
          { name: 'My custom engine', icon: '' },
          { name: 'Legacy custom label', icon: 'default.png' },
          { name: 'Unity', icon: 'unity.png' },
        ]
      }
    }
    const wrapper = mount(ResourceMetadataForm, {
      props: { resourceClass: CustomResource, formData: { engine: 'My custom engine' } },
    })
    expect((wrapper.get('.select-trigger input').element as HTMLInputElement).value).toBe('My custom engine')
    await wrapper.get('.select-trigger').trigger('click')
    const options = wrapper.findAll('.option-item')
    expect(options.map(option => option.text())).toEqual(['My custom engine', 'Legacy custom label', 'Unity'])
    for (const option of options) {
      expect(option.find('img').exists()).toBe(false)
      expect(option.get('svg').attributes('data-icon-key')).toBe('software')
    }
    await options[1].trigger('click')
    const updates = wrapper.emitted('update:formData') || []
    expect(updates[updates.length - 1]).toEqual([{ engine: 'Legacy custom label' }])
    expect(wrapper.find('.select-dropdown').exists()).toBe(false)
    wrapper.unmount()
  })

  it('removes both former URL helpers rather than leaving a dead legacy fallback', () => {
    for (const file of ['ResourceMetadataForm.vue', 'ResourcesEditDialog.vue']) {
      const source = readFileSync(resolve('src/components', file), 'utf8')
      expect(source).not.toContain('getOptionIcon')
      expect(source).not.toContain('engine/default.png')
    }
  })
})
