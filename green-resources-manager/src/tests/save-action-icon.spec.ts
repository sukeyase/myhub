import { describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import AppIcon from '../components/common/AppIcon.vue'
import {
  ICON_REGISTRY,
  getIconDefinition,
  isIconKey,
  resolveIconKey,
} from '../utils/iconRegistry'

type SaveIconProps = {
  name: string
  size?: number
  label?: string
  decorative?: boolean
}

function inspectMountedIcon(
  props: SaveIconProps,
  inspect: (wrapper: VueWrapper) => void,
  attrs: Record<string, unknown> = {},
): void {
  const wrapper = mount(AppIcon, { props, attrs })
  try {
    inspect(wrapper)
  } finally {
    wrapper.unmount()
  }
}

describe('保存动作图标注册与 AppIcon 消费', () => {
  it('规范 save 与 icon:save 均解析到正式注册键', () => {
    expect(resolveIconKey('save')).toBe('save')
    expect(resolveIconKey('icon:save')).toBe('save')
    expect(isIconKey('save')).toBe(true)
    expect(isIconKey('icon:save')).toBe(true)
    expect(ICON_REGISTRY.save).toBe(getIconDefinition('save'))
  })

  it('注册定义的节点与生产 save.svg 的实际子节点一致', () => {
    const definition = getIconDefinition('save')
    const source = readFileSync(resolve(process.cwd(), 'src/assets/icons/save.svg'), 'utf8')
    const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement
    const sourceNodes = Array.from(svg.children).map((element) => ({
      tag: element.localName,
      attrs: Object.fromEntries(
        Array.from(element.attributes).map((attribute) => [attribute.name, attribute.value] as const),
      ),
    }))

    expect(definition.aria).toBe('保存')
    expect(definition.mode).toBe('stroke')
    expect(svg.localName).toBe('svg')
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24')
    expect(svg.getAttribute('stroke')).toBe('currentColor')
    expect(svg.getAttribute('stroke-width')).toBe('1.8')
    expect(svg.getAttribute('stroke-linecap')).toBe('round')
    expect(svg.getAttribute('stroke-linejoin')).toBe('round')
    expect(definition.nodes).toEqual(sourceNodes)
  })

  it.each([16, 18, 24, 32])('AppIcon 以 %i 尺寸渲染 save，并保留统一描边属性', (size) => {
    inspectMountedIcon({ name: 'save', size }, (wrapper) => {
      const svg = wrapper.find('svg')
      expect(svg.attributes('data-icon-key')).toBe('save')
      expect(svg.attributes('width')).toBe(String(size))
      expect(svg.attributes('height')).toBe(String(size))
      expect(svg.attributes('viewBox')).toBe('0 0 24 24')
      expect(svg.attributes('fill')).toBe('none')
      expect(svg.attributes('stroke')).toBe('currentColor')
      expect(svg.attributes('stroke-width')).toBe('1.8')
      expect(svg.attributes('stroke-linecap')).toBe('round')
      expect(svg.attributes('stroke-linejoin')).toBe('round')
      expect(svg.findAll('path')).toHaveLength(2)
      expect(svg.findAll('rect')).toHaveLength(1)
    })
  })

  it('保留可访问 label，decorative 强制隐藏名称', () => {
    inspectMountedIcon({ name: 'save', label: '保存' }, (wrapper) => {
      expect(wrapper.attributes('role')).toBe('img')
      expect(wrapper.attributes('aria-label')).toBe('保存')
      expect(wrapper.attributes('aria-hidden')).toBeUndefined()
    })

    inspectMountedIcon({ name: 'save', label: '不应公开', decorative: true }, (wrapper) => {
      expect(wrapper.attributes('aria-hidden')).toBe('true')
      expect(wrapper.attributes('role')).toBeUndefined()
      expect(wrapper.attributes('aria-label')).toBeUndefined()
    })
  })

  it('拒绝调用方危险属性，并将非法键回退为 placeholder', () => {
    inspectMountedIcon(
      { name: 'save' },
      (wrapper) => {
        const svg = wrapper.find('svg')
        expect(svg.attributes('data-icon-key')).toBe('save')
        expect(svg.attributes('viewBox')).toBe('0 0 24 24')
        expect(svg.attributes('stroke')).toBe('currentColor')
        expect(svg.attributes('stroke-width')).toBe('1.8')
        expect(svg.attributes('aria-hidden')).toBe('true')
        expect(svg.attributes('aria-label')).toBeUndefined()
        expect(svg.attributes('href')).toBeUndefined()
        expect(svg.attributes('xlink:href')).toBeUndefined()
        expect(svg.attributes('src')).toBeUndefined()
        expect(svg.attributes('onclick')).toBeUndefined()
        expect(wrapper.html()).not.toContain('<script')
        expect(wrapper.html()).not.toContain('<img')
        expect(wrapper.html()).not.toContain('unsafe text')
      },
      {
        innerHTML: '<script>alert(1)</script><img src=x onerror=alert(1)>',
        textContent: 'unsafe text',
        viewBox: '0 0 1 1',
        fill: 'red',
        stroke: 'blue',
        'stroke-width': '99',
        'data-icon-key': 'untrusted',
        role: 'link',
        'aria-hidden': 'false',
        'aria-label': 'untrusted',
        href: 'https://example.invalid/icon.svg',
        'xlink:href': 'https://example.invalid/external.svg',
        src: 'https://example.invalid/icon.png',
        onclick: () => undefined,
      },
    )

    inspectMountedIcon({ name: 'save-not-registered' }, (wrapper) => {
      expect(wrapper.find('svg').attributes('data-icon-key')).toBe('placeholder')
      expect(wrapper.find('svg').classes()).toContain('app-icon--placeholder')
    })
  })
})
