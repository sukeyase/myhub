import { resolve } from 'node:path'
import { mount } from '@vue/test-utils'
import postcss, { type Root } from 'postcss'
import { compile } from 'sass'
import { afterEach, describe, expect, it } from 'vitest'
import FormField from '../../components/FormField.vue'

const css = Object.fromEntries(
  ['components/button', 'components/form', 'base/reset'].map(name => [
    name,
    postcss.parse(compile(resolve(process.cwd(), `src/styles/${name}.scss`)).css),
  ]),
)
const actionCss = css['components/button']!
const fieldCss = css['components/form']!
const resetCss = css['base/reset']!

// This evaluates matching compiled selectors, not layout or browser painting.
// Synthetic state attributes let the checks exercise disabled/hover precedence.
function declarations(
  root: Root,
  element: Element,
  media: string[] = [],
  pseudo = '',
): Record<string, string> {
  const result: Record<string, string> = {}
  root.walkRules(rule => {
    let parent = rule.parent
    while (parent && parent.type !== 'root') {
      if (parent.type !== 'atrule' || parent.name !== 'media' || !media.includes(parent.params)) return
      parent = parent.parent
    }
    const matched = rule.selectors.some(original => {
      let selector = original
      if (pseudo) {
        if (!selector.endsWith(pseudo)) return false
        selector = selector.slice(0, -pseudo.length)
      } else if (selector.includes('::')) return false
      selector = selector.replace(/:(focus-visible|focus|hover|active)\b/g, '[data-state-$1]')
      // happy-dom does not match descendant branches inside a top-level :where().
      // Expand that standard selector list; real-browser layout remains a separate gate.
      const whereList = /^:where\(([^()]*)\)$/.exec(selector)
      if (whereList) return whereList[1]!.split(',').some(branch => element.matches(branch.trim()))
      return element.matches(selector)
    })
    if (!matched) return
    for (const node of rule.nodes) {
      if (node.type === 'decl') result[node.prop] = node.value
    }
  })
  return result
}

function fixture(html: string): HTMLElement {
  const container = document.createElement('div')
  container.innerHTML = html
  document.body.append(container)
  return container
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('global foundations at native and component consumers', () => {
  it('keeps every public action usable alone, with a shared hit target and keyboard outline', () => {
    const names = ['btn', 'btn-primary', 'btn-secondary', 'btn-confirm', 'btn-cancel', 'btn-danger',
      'btn-select-file', 'btn-play', 'btn-edit', 'btn-remove', 'btn-tertiary', 'btn-sm', 'btn-lg', 'btn-close', 'btn-icon']
    const host = fixture(names.map(name => `<button class="${name}" data-state-focus-visible>Action</button>`).join(''))
    for (const element of host.children) {
      expect(declarations(actionCss, element), element.className).toMatchObject({
        'min-height': element.classList.contains('btn-sm') ? '1.875rem' : 'var(--control-min-block-size)',
        'font-family': 'inherit',
        outline: '2px solid var(--color-primary)',
        'outline-offset': '2px',
        'max-inline-size': '100%',
      })
    }
    const small = host.querySelector('.btn-sm')!
    expect(declarations(actionCss, small, ['(pointer: coarse)'])['min-height']).toBe('2.75rem')
  })

  it('preserves pressed and disabled states even when the pointer remains over the action', () => {
    const host = fixture('<button class="btn-primary" data-state-active data-state-hover>Save</button>')
    const button = host.firstElementChild as HTMLButtonElement
    const hover = ['(hover: hover)']
    expect(declarations(actionCss, button, hover).background).toBe('var(--_action-active)')
    button.disabled = true
    expect(declarations(actionCss, button, hover)).toMatchObject({
      background: 'var(--_action-fill)', opacity: '0.5', cursor: 'not-allowed',
    })
    button.disabled = false
    button.removeAttribute('data-state-active')
    button.setAttribute('aria-pressed', 'true')
    expect(declarations(actionCss, button, hover).background).toBe('var(--_action-active)')
    button.setAttribute('aria-disabled', 'true')
    expect(declarations(actionCss, button, hover).background).toBe('var(--_action-fill)')
  })

  it('uses theme action and status roles for ordinary, primary and destructive actions', () => {
    const host = fixture('<button class="btn">Open folder</button><button class="btn-confirm">Save</button><button class="btn-remove">Remove</button>')
    expect(declarations(actionCss, host.children[0]!)).toMatchObject({
      '--_action-fill': 'var(--action-secondary-bg)', '--_action-ink': 'var(--action-secondary-fg)',
    })
    expect(declarations(actionCss, host.children[1]!)).toMatchObject({
      '--_action-fill': 'var(--color-primary)', '--_action-ink': 'var(--action-primary-fg)',
      '--_action-active': 'var(--color-primary-active)',
    })
    expect(declarations(actionCss, host.children[2]!)['--_action-fill']).toContain('var(--status-error)')
    expect(declarations(actionCss, host.children[2]!)['--_action-ink']).toBe(
      'color-mix(in srgb, var(--status-error) 88%, var(--text-primary))',
    )
    const literals: string[] = []
    actionCss.walkDecls(declaration => { if (/#[\da-f]{3,8}\b/i.test(declaration.value)) literals.push(declaration.value) })
    expect(literals).toEqual([])
  })

  it('does not turn an audio or reader icon span into another action surface', () => {
    const host = fixture('<button class="btn"><span class="btn-icon">Play</span></button><button class="btn-icon">Close</button>')
    const span = host.querySelector('span')!
    expect(declarations(actionCss, span)).toMatchObject({ display: 'inline-flex', flex: 'none' })
    for (const property of ['background', 'padding', 'min-height', 'inline-size', 'cursor']) {
      expect(declarations(actionCss, span)[property], property).toBeUndefined()
    }
    expect(declarations(actionCss, host.children[1]!)).toMatchObject({
      'inline-size': 'var(--control-min-block-size)', 'aspect-ratio': '1', padding: '0',
    })
  })

  it('sizes text and select controls without stretching native toggles, sliders or file inputs', () => {
    const host = fixture(`<div class="form-group">
      <input><input type="email"><input type="number"><select><option>One</option></select><textarea></textarea>
      <input type="checkbox"><input type="radio"><input type="range"><input type="color"><input type="file"><input type="submit">
    </div>`)
    const controls = Array.from(host.querySelectorAll('input, select, textarea'))
    for (const element of controls.slice(0, 4)) {
      expect(declarations(fieldCss, element)).toMatchObject({
        width: '100%', 'min-width': '0', 'min-height': 'var(--control-min-block-size, 2.75rem)',
        'font-family': 'inherit', 'font-size': 'var(--control-font-size, var(--font-size-base, 0.875rem))',
      })
    }
    expect(declarations(fieldCss, controls[4]!)).toMatchObject({ 'min-height': '80px', resize: 'vertical' })
    for (const element of controls.slice(5)) expect(declarations(fieldCss, element), element.outerHTML).toEqual({})
  })

  it('keeps FormField file paths readonly, browse events singular, and disabled browsing suppressed', async () => {
    const wrapper = mount(FormField, {
      props: { type: 'file', label: 'Image', modelValue: 'C:/owned/long path/image.png' },
      global: { mocks: { $t: (key: string) => key } },
    })
    try {
      const input = wrapper.get('input')
      const button = wrapper.get('button')
      expect((input.element as HTMLInputElement).readOnly).toBe(true)
      expect(declarations(fieldCss, input.element)).toMatchObject({
        'min-width': '0', flex: '1 1 12rem', background: 'var(--bg-input-hover)',
      })
      expect(declarations(fieldCss, wrapper.get('.file-input-group').element)['flex-wrap']).toBe('wrap')
      await button.trigger('click')
      expect(wrapper.emitted('browse')).toHaveLength(1)
      await wrapper.setProps({ disabled: true })
      expect((button.element as HTMLButtonElement).disabled).toBe(true)
      await button.trigger('click')
      expect(wrapper.emitted('browse')).toHaveLength(1)
    } finally {
      wrapper.unmount()
    }
  })

  it('allows narrow form rows and complete image previews without hiding overflow', () => {
    const host = fixture('<div class="form-row"></div><img class="thumb-preview"><div class="thumb-placeholder">Choose an image</div>')
    expect(declarations(fieldCss, host.children[0]!)['grid-template-columns']).toBe('repeat(2, minmax(0, 1fr))')
    expect(declarations(fieldCss, host.children[0]!, ['(max-width: 48rem)'])['grid-template-columns']).toBe('minmax(0, 1fr)')
    expect(declarations(fieldCss, host.children[1]!)).toMatchObject({ 'object-fit': 'contain', 'max-inline-size': '100%' })
    expect(declarations(fieldCss, host.children[2]!).color).toBe('var(--text-secondary)')
    fieldCss.walkDecls(/^overflow/, declaration => expect(declaration.value).not.toBe('hidden'))
  })

  it('shows scroll thumbs before hover and reserves main gutters only for body and plugin roles', () => {
    const host = fixture('<div class="main-content"></div><div class="plugin-view-body"><div class="main-content"></div><div class="content-body"></div></div>')
    const desktop = host.firstElementChild!
    const plugin = host.querySelector('.plugin-view-body .main-content')!
    const content = host.querySelector('.content-body')!
    expect(declarations(resetCss, desktop, [], '::-webkit-scrollbar-thumb').background).toBe('var(--scrollbar-thumb)')
    expect(declarations(resetCss, desktop, [], '::-webkit-scrollbar').width).toBe('var(--scrollbar-width-sub)')
    for (const element of [document.body, plugin, content]) {
      expect(declarations(resetCss, element, [], '::-webkit-scrollbar')).toMatchObject({
        width: 'var(--scrollbar-width-main)', height: 'var(--scrollbar-width-main)',
      })
    }
  })

  it('honors reduced motion and system high contrast at the same consumers', () => {
    const host = fixture('<button class="btn-primary" disabled data-state-focus-visible>Save</button><div class="form-group"><input disabled data-state-focus-visible></div>')
    const button = host.querySelector('button')!
    const input = host.querySelector('input')!
    const reduce = ['(prefers-reduced-motion: reduce)']
    expect(declarations(actionCss, button, reduce).transition).toBe('none')
    expect(declarations(fieldCss, input, reduce).transition).toBe('none')
    const contrast = ['(forced-colors: active)']
    for (const [root, element] of [[actionCss, button], [fieldCss, input]] as const) {
      expect(declarations(root, element, contrast)).toMatchObject({ color: 'GrayText', opacity: '1', 'outline-color': 'Highlight' })
    }
    expect(declarations(resetCss, host, contrast, '::-webkit-scrollbar-thumb').background).toBe('CanvasText')
    expect(declarations(resetCss, host, contrast)['scrollbar-color']).toBe('auto')
  })
})
