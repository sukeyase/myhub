import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import EngineOptionIcon from '../components/common/EngineOptionIcon.vue'
import { FormField_SelectEngine } from '../configs/resources/base/FormField'

vi.mock('../utils/SaveManager.ts', () => ({ default: { loadSettings: vi.fn().mockResolvedValue({}) } }))
vi.mock('../utils/NotificationService.ts', () => ({ default: { native: vi.fn(), toast: vi.fn() } }))
vi.mock('../utils/AlertService.ts', () => ({ default: { warning: vi.fn(), error: vi.fn() } }))
vi.mock('../utils/GameEngineDetector.ts', () => ({ detectGameEngine: vi.fn() }))
import ResourceMetadataForm from '../components/ResourceMetadataForm.vue'

describe('engine fallback retirement', () => {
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

  it('preserves all 20 named bundled marks with real files and no retired option', () => {
    const options = new FormField_SelectEngine('engine').options as {name: string; icon: string}[]
    expect(options.some(option => option.icon === 'default.png')).toBe(false)
    const icons = [...new Set(options.map(option => option.icon).filter(Boolean))]
    expect(icons).toHaveLength(20)
    for (const icon of icons) {
      expect(existsSync(resolve('public/icon/engine', icon))).toBe(true)
      const wrapper = mount(EngineOptionIcon, { props: { icon } })
      expect(wrapper.get('img').attributes('src')).toBe(`./icon/engine/${icon}`)
      wrapper.unmount()
    }
    expect(options.find(option => option.name === 'CryEngine')?.icon).toBe('')
    expect(options.find(option => option.name === '其他')?.icon).toBe('')
  })

  it('falls back on a failed image and retries when the option changes', async () => {
    const wrapper = mount(EngineOptionIcon, { props: { icon: 'custom-engine.png' } })
    expect(wrapper.get('img').attributes('src')).toBe('./icon/engine/custom-engine.png')
    await wrapper.get('img').trigger('error')
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.get('svg').attributes('data-icon-key')).toBe('software')
    await wrapper.setProps({ icon: 'unity.png' })
    expect(wrapper.get('img').attributes('src')).toBe('./icon/engine/unity.png')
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
    expect(options[0].get('svg').attributes('data-icon-key')).toBe('software')
    expect(options[1].find('img').exists()).toBe(false)
    expect(options[2].get('img').attributes('src')).toBe('./icon/engine/unity.png')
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
