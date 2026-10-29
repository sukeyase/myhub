import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyleAsync, parse } from '@vue/compiler-sfc'
import { mount, type VueWrapper } from '@vue/test-utils'
import postcss, { type Root, type Rule } from 'postcss'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import SettingToggle from '../../components/settings/SettingToggle.vue'
import FunSwitch from '../../fun-ui/basic/Switch/FunSwitch.vue'

const switchPath = resolve(process.cwd(), 'src/fun-ui/basic/Switch/FunSwitch.vue')
const settingTogglePath = resolve(process.cwd(), 'src/components/settings/SettingToggle.vue')

async function compileScopedStyle(path: string, id: string): Promise<Root> {
  const source = readFileSync(path, 'utf8')
  const parsed = parse(source, { filename: path })
  if (parsed.errors.length > 0) throw new Error(`Could not parse ${path}`)

  const style = parsed.descriptor.styles.find(block => block.scoped)
  if (!style) throw new Error(`Scoped style block is missing from ${path}`)

  if (style.lang !== undefined && style.lang !== 'css' && style.lang !== 'scss') {
    throw new Error(`Unsupported scoped style language "${style.lang}" in ${path}`)
  }
  const preprocessLang = style.lang === 'scss' ? 'scss' : undefined

  const compiled = await compileStyleAsync({
    filename: path,
    id,
    source: style.content,
    scoped: true,
    ...(preprocessLang ? { preprocessLang } : {}),
  })
  if (compiled.errors.length > 0) throw new Error(`Could not compile scoped styles from ${path}`)
  return postcss.parse(compiled.code)
}

function declarationsFor(root: Root, matches: (rule: Rule) => boolean): Record<string, string> {
  const declarations: Record<string, string> = {}
  let matched = false

  root.walkRules(rule => {
    if (rule.parent?.type !== 'root') return
    if (!matches(rule)) return
    matched = true
    rule.nodes.forEach(node => {
      if (node.type === 'decl') declarations[node.prop] = node.value
    })
  })

  if (!matched) throw new Error('The expected compiled CSS selector is missing')
  return declarations
}

let switchCss: Root
let settingToggleCss: Root
let wrapper: VueWrapper | undefined
let mountRoot: HTMLDivElement | undefined

beforeAll(async () => {
  switchCss = await compileScopedStyle(switchPath, 'switch-control-foundation')
  settingToggleCss = await compileScopedStyle(settingTogglePath, 'switch-control-setting-toggle')
})

afterEach(() => {
  try {
    wrapper?.unmount()
  } finally {
    wrapper = undefined
    mountRoot?.remove()
    mountRoot = undefined
  }
})

describe('switch control foundation', () => {
  it('keeps SettingToggle connected to a real native boolean checkbox', async () => {
    mountRoot = document.createElement('div')
    document.body.appendChild(mountRoot)
    wrapper = mount(SettingToggle, {
      attachTo: mountRoot,
      props: {
        title: 'Enable reminders',
        description: 'Show reminder notifications',
        modelValue: false,
      },
      global: { components: { 'fun-switch': FunSwitch } },
    })

    const label = wrapper.get('label.setting-label').element as HTMLLabelElement
    const input = wrapper.get('input[type="checkbox"]').element as HTMLInputElement
    expect(label.control).toBe(input)
    expect(input.id).not.toBe('')
    expect(input.checked).toBe(false)
    expect(input.disabled).toBe(false)
    expect(input.tabIndex).toBe(0)

    input.focus()
    expect(document.activeElement).toBe(input)
    input.click()
    expect(wrapper.emitted('update:modelValue')).toEqual([[true]])

    await wrapper.setProps({ modelValue: true, disabled: true })
    expect(input.checked).toBe(true)
    expect(input.disabled).toBe(true)
    input.click()
    expect(wrapper.emitted('update:modelValue')).toEqual([[true]])
  })

  it('keeps the switch target, compact 50 by 24 track and thumb in rem units', () => {
    const root = declarationsFor(switchCss, rule =>
      rule.selector.startsWith('.fun-switch[data-v-switch-control-foundation]'),
    )
    const track = declarationsFor(switchCss, rule =>
      rule.selector.startsWith('.fun-switch__slider[data-v-switch-control-foundation]') &&
      !rule.selector.includes(':before'),
    )
    const thumb = declarationsFor(switchCss, rule =>
      rule.selector.startsWith('.fun-switch__slider[data-v-switch-control-foundation]') &&
      rule.selector.endsWith(':before'),
    )
    const checkedThumb = declarationsFor(switchCss, rule =>
      rule.selector.includes('input') &&
      rule.selector.includes(':checked') &&
      rule.selector.includes('.fun-switch__slider') &&
      rule.selector.endsWith(':before'),
    )

    expect(root).toMatchObject({
      width: '3.125rem',
      'min-height': 'var(--control-min-block-size, 2.75rem)',
    })
    expect(track).toMatchObject({
      height: '1.5rem',
      top: '50%',
      left: '0',
      right: '0',
      bottom: 'auto',
      transform: 'translateY(-50%)',
    })
    expect(thumb).toMatchObject({
      width: '1.125rem',
      height: '1.125rem',
      left: '0.1875rem',
      top: '50%',
      transform: 'translateY(-50%)',
    })
    expect(checkedThumb.transform).toBe('translate(1.625rem, -50%)')
  })

  it('provides a visible focus ring and explicit reduced-motion transitions', () => {
    const focus = declarationsFor(switchCss, rule =>
      rule.selector.includes('input') &&
      rule.selector.includes(':focus-visible') &&
      rule.selector.includes('.fun-switch__slider'),
    )
    const track = declarationsFor(switchCss, rule =>
      rule.selector.startsWith('.fun-switch__slider[data-v-switch-control-foundation]') &&
      !rule.selector.includes(':before'),
    )
    const thumb = declarationsFor(switchCss, rule =>
      rule.selector.startsWith('.fun-switch__slider[data-v-switch-control-foundation]') &&
      rule.selector.endsWith(':before'),
    )
    const reducedTransitions: string[] = []
    const reducedTargets = new Set<string>()
    switchCss.walkAtRules('media', atRule => {
      if (!atRule.params.includes('prefers-reduced-motion: reduce')) return
      atRule.walkRules(rule => {
        rule.selectors.forEach(selector => {
          if (!selector.includes('.fun-switch__slider')) return
          reducedTargets.add(selector.endsWith(':before') ? 'thumb' : 'track')
        })
        rule.walkDecls('transition', declaration => {
          reducedTransitions.push(declaration.value)
        })
      })
    })

    expect(focus.outline).toBe('0.125rem solid var(--color-primary)')
    expect(focus['outline-offset']).toBe('0.125rem')
    expect(track.transition).toBe('background-color 0.2s ease, opacity 0.2s ease')
    expect(thumb.transition).toBe('transform 0.2s ease, background-color 0.2s ease')
    const transitions = [track.transition ?? '', thumb.transition ?? '']
    expect(transitions.some(value => /\ball\b|--transition-base/.test(value))).toBe(false)
    expect(Array.from(reducedTargets).sort()).toEqual(['thumb', 'track'])
    expect(reducedTransitions.length).toBeGreaterThan(0)
    expect(reducedTransitions.every(value => value === 'none')).toBe(true)
  })

  it('keeps the setting wrapper on the shared 14 and 12 point roles and spacing tokens', () => {
    const row = declarationsFor(settingToggleCss, rule =>
      rule.selector.startsWith('.setting-item[data-v-switch-control-setting-toggle]'),
    )
    const label = declarationsFor(settingToggleCss, rule =>
      rule.selector.startsWith('.setting-label[data-v-switch-control-setting-toggle]'),
    )
    const title = declarationsFor(settingToggleCss, rule =>
      rule.selector.startsWith('.setting-title[data-v-switch-control-setting-toggle]'),
    )
    const description = declarationsFor(settingToggleCss, rule =>
      rule.selector.startsWith('.setting-desc[data-v-switch-control-setting-toggle]'),
    )
    const control = declarationsFor(settingToggleCss, rule =>
      rule.selector.startsWith('.setting-control[data-v-switch-control-setting-toggle]'),
    )

    expect(row).toMatchObject({ 'min-width': '0', padding: 'var(--spacing-lg) 0' })
    expect(label).toMatchObject({ 'min-width': '0', gap: 'var(--spacing-xs)' })
    expect(title).toMatchObject({
      'font-size': 'var(--font-size-base)',
      'font-weight': 'var(--font-weight-semibold)',
      'line-height': 'var(--line-height-base)',
    })
    expect(description).toMatchObject({
      'font-size': 'var(--font-size-sm)',
      'font-weight': 'var(--font-weight-regular)',
      'line-height': 'var(--line-height-base)',
    })
    expect(control).toMatchObject({ 'min-width': '0', gap: 'var(--spacing-sm)' })
  })
})
