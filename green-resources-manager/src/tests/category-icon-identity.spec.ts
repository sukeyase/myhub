import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { existsSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { runInNewContext } from 'node:vm'
import { dirname, join, resolve } from 'node:path'
import AppIcon from '../components/common/AppIcon.vue'
import AdaptiveThemeIcon from '../components/theme-icons/AdaptiveThemeIcon.vue'
import SidebarThemeIcon from '../components/theme-icons/SidebarThemeIcon.vue'
import CategoryIconPicker from '../components/category/CategoryIconPicker.vue'
import { ICON_KEYS, ICON_REGISTRY, isCategoryIcon, getCategoryIconNodes, categoryIconVariant } from '../utils/iconRegistry'

const keys = ICON_KEYS.filter(isCategoryIcon)
describe('one trusted category geometry owner', () => {
  it('marks only the ten existing category keys in the registry', () => {
    expect(keys.slice().sort()).toEqual(['anime','audio','game','manga','novel','other','single-image','software','video','website'])
    expect(ICON_KEYS).toHaveLength(78)
  })
  it.each([16, 18])('renders mirrored panel outlines at %d px', (size) => {
    for (const { name, label, divider } of [
      { name: 'panel-left', label: '左侧面板', divider: '9' },
      { name: 'panel-right', label: '右侧面板', divider: '15' },
    ] as const) {
      expect(ICON_REGISTRY[name].aria).toBe(label)
      const wrapper = mount(AppIcon, { props: { name, size, label: ICON_REGISTRY[name].aria } })
      const svg = wrapper.get('svg')
      expect(svg.attributes()).toMatchObject({
        width: String(size),
        height: String(size),
        viewBox: '0 0 24 24',
        stroke: 'currentColor',
        'aria-label': label,
      })
      expect(svg.get('rect').attributes()).toMatchObject({
        x: '3', y: '4', width: '18', height: '16', rx: '2',
      })
      expect(svg.get('line').attributes()).toMatchObject({
        x1: divider, x2: divider, y1: '4', y2: '20',
      })
      expect(Array.from(svg.element.children, (child) => child.tagName)).toEqual(['rect', 'line'])
      wrapper.unmount()
    }
  })
  for (const name of keys) for (const size of [16,20,22,24,32,48]) {
    it(`${name}/${size} preserves identity and exact optical size across renderers`, () => {
      const expected = ICON_REGISTRY[name].nodes[0].attrs.d
      for (const component of [AppIcon, AdaptiveThemeIcon, SidebarThemeIcon]) {
        const wrapper = mount(component, { props: { name, size, decorative: true } })
        const svg = wrapper.get('svg')
        expect(svg.attributes('width')).toBe(String(size))
        expect(svg.attributes('data-category-variant')).toBe(size < 24 ? 'compact' : 'standard')
        expect(wrapper.get('path').attributes('d')).toBe(expected)
        expect(svg.attributes('stroke')).toBe('currentColor')
        expect(svg.attributes('stroke-width')).toBe(size < 24 ? '2' : '1.8')
        expect(wrapper.find('img').exists()).toBe(false)
        expect(svg.attributes('aria-hidden')).toBe('true')
        expect(wrapper.html()).not.toMatch(/standardOnly|paintRole|categoryOptical/)
        if (size < 24) expect(wrapper.html()).not.toContain('--color-accent')
        wrapper.unmount()
      }
    })
  }
  it('filters standard-only details without mutating frozen source and uses existing theme accent only when requested', () => {
    const before = JSON.stringify(ICON_REGISTRY)
    expect(getCategoryIconNodes('novel',22)).toHaveLength(2)
    expect(getCategoryIconNodes('novel',24)).toHaveLength(4)
    expect(JSON.stringify(getCategoryIconNodes('novel',32,true))).toContain('var(--color-accent, currentColor)')
    expect(JSON.stringify(getCategoryIconNodes('novel',32,false))).not.toContain('--color-accent')
    expect(categoryIconVariant(23.5)).toBe('compact')
    expect(JSON.stringify(ICON_REGISTRY)).toBe(before)
  })
  it('picker renders the shared compact geometry including its selected preview', () => {
    const wrapper = mount(CategoryIconPicker, { props: { modelValue: 'website' } })
    const website = wrapper.findAll('svg[data-icon-key="website"]')
    expect(website).toHaveLength(2)
    for (const svg of website) {
      expect(svg.attributes('width')).toBe('20')
      expect(svg.attributes('data-category-variant')).toBe('compact')
      expect(svg.get('path').attributes('d')).toBe(ICON_REGISTRY.website.nodes[0].attrs.d)
    }
  })
  it('renders only the current selection indicator', async () => {
    const wrapper = mount(CategoryIconPicker, { props: { modelValue: 'website' } })
    const choiceCheck = '.category-icon-picker__choice-check'
    const noneCheck = '.category-icon-picker__none-check'
    expect(wrapper.findAll(choiceCheck)).toHaveLength(1)
    expect(wrapper.find(`[aria-pressed="true"] ${choiceCheck}`).exists()).toBe(true)
    expect(wrapper.find(noneCheck).exists()).toBe(false)

    await wrapper.setProps({ modelValue: '' })
    expect(wrapper.find(choiceCheck).exists()).toBe(false)
    expect(wrapper.find(`[aria-pressed="true"] ${noneCheck}`).exists()).toBe(true)

    await wrapper.setProps({ modelValue: 'unknown-icon' })
    expect(wrapper.find(choiceCheck).exists()).toBe(false)
    expect(wrapper.find(noneCheck).exists()).toBe(false)
  })
  it('retains 22px shared detail and isolated 52px icon-led minimal card glyphs', () => {
    expect(readFileSync(resolve('src/components/category/center/CategoryContextContent.vue'),'utf8')).toMatch(/<AppIcon[^>]+:size="22"/)
    expect(readFileSync(resolve('src/components/category/center/CategoryCard.vue'),'utf8')).toMatch(/<CategoryGlyph[^>]+:size="52"/)
  })
  it('does not alter functional glyph rendering or unknown-value fallback', () => {
    for (const name of ['close','trash','category-center','__proto__','../../evil.svg']) {
      const wrapper = mount(AppIcon,{ props:{name,size:22,themed:true} })
      expect(wrapper.get('svg').attributes('data-category-variant')).toBeUndefined()
      expect(wrapper.html()).not.toContain('--color-accent')
      expect(wrapper.get('svg').attributes('stroke-width')).toBe('1.8')
    }
  })
  it('all50 existing SVG compatibility exports match the shared registry', () => {
    expect(execFileSync(process.execPath,['scripts/generate-category-icons.cjs','--check'],{encoding:'utf8'})).toContain('Verified 50')
  })
  it('check normalizes SVG line endings only and rejects in-memory geometry or paint drift without writing', () => {
    const sourcePath = resolve('scripts/generate-category-icons.cjs')
    const source = readFileSync(sourcePath, 'utf8')
    const crlf = (value: string) => value.replace(/\r\n?/g, '\n').replace(/\n/g, '\r\n')
    const runCheck = (mutateSvg: (contents: string, file: string) => string) => {
      const writes: string[] = []
      const memoryFs = {
        readFileSync(file: string, encoding: BufferEncoding) {
          const contents = readFileSync(file, encoding) as string
          return file.toLowerCase().endsWith('.svg') ? mutateSvg(contents, file) : contents
        },
        existsSync,
        writeFileSync(file: string) {
          writes.push(file)
          throw new Error(`Unexpected generator write: ${file}`)
        },
      }
      const fakeRequire = Object.assign((id: string) => {
        if (id === 'node:fs') return memoryFs
        if (id === 'node:path') return { resolve, join }
        throw new Error(`Unexpected generator import: ${id}`)
      }, { main: undefined as unknown })
      const module = { exports: {} as Record<string, any> }
      const sandbox = { require: fakeRequire, module, __dirname: dirname(sourcePath) }
      runInNewContext(source, sandbox, { filename: sourcePath })
      const requireWrites = writes.slice()
      const result = (module.exports as any).checkAllCategoryIconOutputs({ root: resolve(dirname(sourcePath), '..'), fsApi: memoryFs })
      return { requireWrites, result, writes }
    }

    const lineEndingOnly = runCheck((contents) => crlf(contents))
    expect(lineEndingOnly.requireWrites).toEqual([])
    expect(lineEndingOnly.result.ok).toBe(true)
    expect(lineEndingOnly.result.files).toHaveLength(50)
    expect(lineEndingOnly.writes).toEqual([])

    const geometryDrift = runCheck((contents, file) => {
      const windowsContents = crlf(contents)
      return file === resolve('src/assets/icons/game.svg')
        ? windowsContents.replace(/(<path d="[^"]*)/, '$1L0 0')
        : windowsContents
    })
    expect(geometryDrift.result.ok).toBe(false)
    expect(geometryDrift.result.mismatches).toContain('src/assets/icons/game.svg')
    expect(geometryDrift.writes).toEqual([])

    const paintDrift = runCheck((contents, file) => {
      const windowsContents = crlf(contents)
      return file === resolve('public/themes/b/icons/game.svg')
        ? windowsContents.replace('fill="none"', 'fill="#000000"')
        : windowsContents
    })
    expect(paintDrift.result.ok).toBe(false)
    expect(paintDrift.result.mismatches).toContain('public/themes/b/icons/game.svg')
    expect(paintDrift.writes).toEqual([])
  })
})
