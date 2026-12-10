import * as fs from 'node:fs'
import * as path from 'node:path'
import { compileStyle, parse as parseVueSfc } from '@vue/compiler-sfc'
import { mount, type VueWrapper } from '@vue/test-utils'
import * as postcss from 'postcss'
import { afterEach, describe, expect, it, vi } from 'vitest'
import FunSelect from '../../fun-ui/data-input/Select/FunSelect.vue'

const sourceRoot = path.resolve(process.cwd(), 'src')
const funSelectPath = path.resolve(sourceRoot, 'components/common/AppSelect.vue')
const settingSelectPath = path.resolve(sourceRoot, 'components/settings/SettingSelect.vue')

function parseSfc(relativePath: string): ReturnType<typeof parseVueSfc> {
  const filename = path.resolve(sourceRoot, relativePath)
  const parsed = parseVueSfc(fs.readFileSync(filename, 'utf8'), { filename })
  if (parsed.errors.length > 0) throw parsed.errors[0]
  return parsed
}

function compileScopedStyle(
  relativePath: string,
  filename: string,
  id: string,
  expectedLang: 'scss' | undefined,
): postcss.Root {
  const parsed = parseSfc(relativePath)
  const scopedStyles = parsed.descriptor.styles.filter(style => style.scoped)
  if (scopedStyles.length !== 1) {
    throw new Error(`${relativePath} must have exactly one scoped production style`)
  }

  const style = scopedStyles[0]!
  if (style.lang !== expectedLang) {
    throw new Error(`${relativePath} style language changed unexpectedly`)
  }

  const options = {
    filename,
    id,
    source: style.content,
    scoped: true,
  }
  const compiled = expectedLang === 'scss'
    ? compileStyle({ ...options, preprocessLang: 'scss' })
    : compileStyle(options)
  if (compiled.errors.length > 0) throw compiled.errors[0]
  return postcss.parse(compiled.code, { from: filename })
}

function findRule(
  root: postcss.Root,
  matchesSelectors: (selectors: string[]) => boolean,
  description: string,
): postcss.Rule {
  const matches: postcss.Rule[] = []
  for (const node of root.nodes ?? []) {
    if (
      node.type === 'rule' &&
      matchesSelectors(node.selectors.map(selector => selector.trim()))
    ) {
      matches.push(node)
    }
  }
  expect(matches, description).toHaveLength(1)
  return matches[0]!
}

function declaration(rule: postcss.Rule, property: string): string {
  const values: string[] = []
  rule.walkDecls(property, item => {
    values.push(item.value.replace(/\s+/g, ' ').trim())
  })
  expect(values, `${rule.selector} ${property}`).toHaveLength(1)
  return values[0]!
}

const compiledFunSelectStyle = compileScopedStyle(
  'components/common/AppSelect.vue',
  funSelectPath,
  'data-v-select-control-foundation',
  'scss',
)
const compiledSettingSelectStyle = compileScopedStyle(
  'components/settings/SettingSelect.vue',
  settingSelectPath,
  'data-v-setting-select-control-foundation',
  undefined,
)

const mountedWrappers: VueWrapper[] = []

function mountFunSelect(props: {
  modelValue: string | number
  options: Array<{ value: string | number; label: string; disabled?: boolean }>
  placeholder?: string
  disabled?: boolean
  error?: boolean
}): VueWrapper {
  const wrapper = mount(FunSelect, { props })
  mountedWrappers.push(wrapper)
  return wrapper
}

afterEach(() => {
  let cleanupFailed = false
  let cleanupError: unknown
  try {
    for (const wrapper of mountedWrappers.splice(0).reverse()) {
      try {
        wrapper.unmount()
      } catch (error) {
        if (!cleanupFailed) cleanupError = error
        cleanupFailed = true
      }
    }
    if (cleanupFailed) throw cleanupError
  } finally {
    vi.restoreAllMocks()
  }
})

describe('FunSelect control foundation', () => {
  it('keeps native selection values and emits the original string change event', () => {
    const wrapper = mountFunSelect({
      modelValue: 2,
      options: [
        { value: 'first', label: 'First' },
        { value: 2, label: 'Second' },
      ],
    })
    const select = wrapper.get('select').element as HTMLSelectElement
    const changeEvent = new Event('change', { bubbles: true })

    expect(select.value).toBe('2')
    select.value = '2'
    select.dispatchEvent(changeEvent)

    expect(wrapper.emitted('update:modelValue')).toEqual([['2']])
    expect(wrapper.emitted('change')).toEqual([['2', changeEvent]])
    expect(typeof wrapper.emitted('change')?.[0]?.[0]).toBe('string')
  })

  it('keeps the native placeholder, disabled option, disabled state, and error state', async () => {
    const wrapper = mountFunSelect({
      modelValue: 'blocked',
      placeholder: 'Choose an option',
      options: [
        { value: 'blocked', label: 'Unavailable', disabled: true },
        { value: 'ready', label: 'Ready' },
      ],
      error: true,
    })
    const select = wrapper.get('select').element as HTMLSelectElement

    expect(select.options[0]?.value).toBe('')
    expect(select.options[0]?.textContent).toBe('Choose an option')
    expect(select.options[0]?.disabled).toBe(true)
    expect(select.options[1]?.disabled).toBe(true)
    expect(select.options[2]?.disabled).toBe(false)
    expect(select.disabled).toBe(false)
    expect(select.classList.contains('fun-select--error')).toBe(true)

    await wrapper.setProps({ disabled: true })

    expect(select.disabled).toBe(true)
    expect(select.classList.contains('fun-select--disabled')).toBe(true)
  })

  it('keeps the exposed focus and blur methods bound to the visible combobox', () => {
    const wrapper = mountFunSelect({
      modelValue: 'first',
      options: [{ value: 'first', label: 'First' }],
    })
    const select = wrapper.get('select').element as HTMLSelectElement
    const exposed = wrapper.vm as unknown as {
      focus: () => void
      blur: () => void
      getSelectElement: () => HTMLSelectElement | null
    }
    const trigger = wrapper.get('button[role=combobox]').element as HTMLButtonElement
    const focusSpy = vi.spyOn(trigger, 'focus')
    const blurSpy = vi.spyOn(trigger, 'blur')

    exposed.focus()
    exposed.blur()

    expect(exposed.getSelectElement()).toBe(select)
    expect(focusSpy).toHaveBeenCalledOnce()
    expect(blurSpy).toHaveBeenCalledOnce()
  })

  it.each(['initial', 'delayed', 'reinserted', 'deferred reset action'])('submits and resets in the native form with %s options', async (scenario) => {
    const options = [{ value: 'first', label: 'First' }, { value: 2, label: 'Second' }]
    const form = document.createElement('form')
    form.id = 'select-foundation-form'
    document.body.append(form)
    const wrapper = mount(FunSelect, {
      attachTo: document.body,
      props: {
        modelValue: 2,
        options: scenario === 'delayed' ? [] : options,
        'onUpdate:modelValue': value => void wrapper.setProps({ modelValue: value }),
      },
      attrs: {
        id: 'select-foundation-field',
        name: 'choice',
        form: form.id,
        required: '',
        'aria-label': 'Choice',
      },
    })
    try {
      const native = wrapper.get('select').element as HTMLSelectElement
      const trigger = wrapper.get('button[role=combobox]')
      expect(native.form).toBe(form)
      expect(native.required).toBe(true)
      expect(trigger.attributes('id')).toBe('select-foundation-field')
      expect(native.id).toBe('')
      expect(native.tabIndex).toBe(-1)
      expect(trigger.attributes('aria-required')).toBe('true')
      if (scenario === 'delayed') await wrapper.setProps({ options })
      expect(new FormData(form).get('choice')).toBe('2')

      await trigger.trigger('keydown', { key: 'Home' })
      await trigger.trigger('keydown', { key: 'Enter' })
      expect(wrapper.emitted('update:modelValue')).toEqual([['first']])

      if (scenario === 'reinserted') {
        await wrapper.setProps({ options: options.slice(0, 1) })
        await wrapper.setProps({ options })
      }
      expect(new FormData(form).get('choice')).toBe('first')
      expect(trigger.text()).toBe('First')

      expect(form.checkValidity()).toBe(true)
      if (scenario === 'deferred reset action') {
        form.dispatchEvent(new Event('reset', { bubbles: true, cancelable: true }))
        // The fixture's reset() applies defaults before the event. Model a host
        // that checkpoints microtasks before it applies the default action.
        await Promise.resolve()
        native.value = '2'
      } else {
        form.reset()
      }
      await new Promise(resolve => window.setTimeout(resolve, 0))
      await wrapper.vm.$nextTick()
      expect(wrapper.emitted('update:modelValue')).toEqual([['first'], ['2']])
      expect(new FormData(form).get('choice')).toBe('2')
      expect(trigger.text()).toBe('Second')
    } finally {
      wrapper.unmount()
      form.remove()
    }
  })

  it('adds the teleported list to its modal dialog while preserving other owned elements', async () => {
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('aria-modal', 'true')
    dialog.setAttribute('aria-owns', 'existing-owner')
    document.body.append(dialog)
    const wrapper = mount(FunSelect, {
      attachTo: dialog,
      props: { modelValue: 'first', options: [{ value: 'first', label: 'First' }] },
    })
    try {
      const trigger = wrapper.get('button[role=combobox]')
      await trigger.trigger('click')
      const listId = trigger.attributes('aria-controls')
      expect(document.getElementById(listId)?.parentElement).toBe(document.body)
      expect(dialog.getAttribute('aria-owns')).toBe(`existing-owner ${listId}`)

      dialog.setAttribute('aria-owns', `existing-owner ${listId} added-later`)
      await trigger.trigger('keydown', { key: 'Escape' })
      expect(dialog.getAttribute('aria-owns')).toBe('existing-owner added-later')

      await trigger.trigger('click')
      expect(dialog.getAttribute('aria-owns')).toBe(`existing-owner added-later ${listId}`)
    } finally {
      wrapper.unmount()
      expect(dialog.getAttribute('aria-owns')).toBe('existing-owner added-later')
      dialog.remove()
    }
  })

  it('compiles the shared control role, themed trigger, state colors, and reduced motion', () => {
    const selectRule = findRule(
      compiledFunSelectStyle,
      selectors =>
        selectors.length === 1 && selectors[0] === '.fun-select[data-v-select-control-foundation]',
      'compiled FunSelect root rule',
    )
    const disabledRule = findRule(
      compiledFunSelectStyle,
      selectors =>
        selectors.length === 1 &&
        selectors[0] === '.fun-select--disabled[data-v-select-control-foundation]',
      'compiled FunSelect disabled rule',
    )
    const errorRule = findRule(
      compiledFunSelectStyle,
      selectors =>
        selectors.length === 1 &&
        selectors[0] === '.fun-select--error[data-v-select-control-foundation]',
      'compiled FunSelect error rule',
    )
    const focusRule = findRule(
      compiledFunSelectStyle,
      selectors =>
        selectors.length === 1 &&
        selectors[0] === '.fun-select[data-v-select-control-foundation]:focus-visible',
      'compiled FunSelect keyboard focus rule',
    )
    const hoverRule = findRule(
      compiledFunSelectStyle,
      selectors => selectors.some(selector => selector.includes(':hover:not(:disabled)')),
      'compiled FunSelect enabled hover rule',
    )
    const errorFocusRule = findRule(
      compiledFunSelectStyle,
      selectors =>
        selectors.length === 1 &&
        selectors[0] === '.fun-select--error[data-v-select-control-foundation]:focus-visible',
      'compiled FunSelect error focus rule',
    )

    expect(declaration(selectRule, 'padding-block')).toBe(
      '0',
    )
    expect(declaration(selectRule, 'padding-inline')).toBe(
      'var(--control-padding-inline, 12px)',
    )
    expect(declaration(selectRule, 'border')).toBe(
      '1px solid var(--btn-hairline, var(--border-color))',
    )
    expect(declaration(selectRule, 'border-radius')).toBe('var(--radius-md, 9px)')
    expect(declaration(selectRule, 'background-color')).toBe(
      'var(--bg-input)',
    )
    expect(declaration(selectRule, 'color')).toBe('var(--text-primary)')
    expect(declaration(selectRule, 'font-family')).toBe('inherit')
    expect(declaration(selectRule, 'font-size')).toBe(
      'var(--control-font-size, var(--font-size-base, 0.875rem))',
    )
    expect(declaration(selectRule, 'font-weight')).toBe('var(--font-weight-regular, 400)')
    expect(declaration(selectRule, 'line-height')).toBe(
      'var(--control-line-height, var(--line-height-base, 1.5))',
    )
    expect(declaration(selectRule, 'min-width')).toBe('0')
    expect(declaration(selectRule, 'min-height')).toBe('var(--control-min-block-size, 36px)')
    expect(declaration(selectRule, 'width')).toBe('100%')
    expect(declaration(selectRule, 'box-sizing')).toBe('border-box')
    expect(declaration(selectRule, 'display')).toBe('inline-flex')
    expect(declaration(selectRule, 'transition-property')).toBe(
      'color, background-color, border-color',
    )
    expect(declaration(selectRule, 'transition-duration')).toBe('var(--duration-ui-press, 150ms)')
    expect(declaration(hoverRule, 'border-color')).toBe('var(--border-color-strong)')

    expect(declaration(disabledRule, 'background-color')).toBe(
      'var(--bg-input-hover)',
    )
    expect(declaration(disabledRule, 'color')).toBe('var(--text-secondary)')
    expect(declaration(errorRule, 'border-color')).toBe('var(--status-error)')
    expect(declaration(errorRule, 'background-color')).toBe('color-mix(in srgb, var(--status-error) 10%, var(--bg-input))')
    expect(declaration(focusRule, 'outline')).toBe('2px solid var(--color-primary)')
    expect(declaration(focusRule, 'outline-offset')).toBe('2px')
    expect(declaration(errorFocusRule, 'outline-color')).toBe('var(--status-error)')

    const reducedMotionDurations: string[] = []
    compiledFunSelectStyle.walkAtRules('media', atRule => {
      if (atRule.params.includes('prefers-reduced-motion: reduce')) {
        atRule.walkDecls('transition-duration', item => {
          reducedMotionDurations.push(item.value)
        })
      }
    })
    expect(reducedMotionDurations).toEqual(['0s'])
    expect(compiledFunSelectStyle.toString()).not.toContain('prefers-color-scheme')
    expect(compiledFunSelectStyle.toString()).not.toContain('data:image/svg+xml')
    expect(compiledFunSelectStyle.toString()).not.toContain('padding-right')
    expect(compiledFunSelectStyle.toString()).not.toContain('appearance: none')
  })

  it('compiles the 14/12 setting text roles and keeps only tokenized wrapper spacing', () => {
    const itemRule = findRule(
      compiledSettingSelectStyle,
      selectors => selectors.length === 1 && selectors[0] === '.setting-item[data-v-setting-select-control-foundation]',
      'compiled SettingSelect row rule',
    )
    const labelRule = findRule(
      compiledSettingSelectStyle,
      selectors => selectors.length === 1 && selectors[0] === '.setting-label[data-v-setting-select-control-foundation]',
      'compiled SettingSelect label rule',
    )
    const titleRule = findRule(
      compiledSettingSelectStyle,
      selectors => selectors.length === 1 && selectors[0] === '.setting-title[data-v-setting-select-control-foundation]',
      'compiled SettingSelect title rule',
    )
    const descriptionRule = findRule(
      compiledSettingSelectStyle,
      selectors => selectors.length === 1 && selectors[0] === '.setting-desc[data-v-setting-select-control-foundation]',
      'compiled SettingSelect description rule',
    )
    const controlRule = findRule(
      compiledSettingSelectStyle,
      selectors => selectors.length === 1 && selectors[0] === '.setting-control[data-v-setting-select-control-foundation]',
      'compiled SettingSelect control container rule',
    )
    const settingSelectRules: postcss.Rule[] = []
    compiledSettingSelectStyle.walkRules(rule => {
      if (rule.selectors.some(selector => selector.includes('.setting-select'))) {
        settingSelectRules.push(rule)
      }
    })

    expect(declaration(itemRule, 'padding-block')).toBe('var(--spacing-lg)')
    expect(declaration(labelRule, 'gap')).toBe('var(--spacing-xs)')
    expect(declaration(labelRule, 'min-width')).toBe('0')
    expect(declaration(titleRule, 'font-size')).toBe('var(--font-size-base)')
    expect(declaration(titleRule, 'font-weight')).toBe('var(--font-weight-semibold)')
    expect(declaration(titleRule, 'line-height')).toBe('var(--line-height-base)')
    expect(declaration(descriptionRule, 'font-size')).toBe('var(--font-size-sm)')
    expect(declaration(descriptionRule, 'font-weight')).toBe('var(--font-weight-regular)')
    expect(declaration(descriptionRule, 'line-height')).toBe('var(--line-height-base)')
    expect(declaration(controlRule, 'gap')).toBe('var(--spacing-sm)')
    expect(declaration(controlRule, 'min-width')).toBe('0')
    expect(settingSelectRules).toEqual([])
  })
})
