import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { mount, type VueWrapper } from '@vue/test-utils'
import postcss, { type Root } from 'postcss'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AppSearchField from '../../components/common/AppSearchField.vue'
import AppIcon from '../../components/common/AppIcon.vue'

const componentPath = resolve(process.cwd(), 'src/components/common/AppSearchField.vue')
const componentSource = readFileSync(componentPath, 'utf8')
const parsedComponent = parse(componentSource, { filename: componentPath })
if (parsedComponent.errors.length > 0) throw parsedComponent.errors[0]

const componentStyle = parsedComponent.descriptor.styles.find(style => style.scoped)
if (!componentStyle) throw new Error('AppSearchField.vue scoped style block is missing')
if (componentStyle.lang !== 'scss') throw new Error('AppSearchField.vue scoped styles are expected to use SCSS')

const compiledStyle = compileStyle({
  filename: componentPath,
  id: 'app-search-field-contract',
  source: componentStyle.content,
  scoped: true,
  preprocessLang: 'scss',
})
if (compiledStyle.errors.length > 0) throw compiledStyle.errors[0]

const compiledCss = postcss.parse(compiledStyle.code)
const defaultProps = {
  modelValue: '',
  ariaLabel: 'Search resources',
  clearLabel: 'Clear search',
}

let wrapper: VueWrapper | undefined
let mountHost: HTMLDivElement | undefined

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  mountHost?.remove()
  mountHost = undefined
})

function mountField(
  props: Partial<typeof defaultProps & {
    type: 'text' | 'search'
    disabled: boolean
    readonly: boolean
    showClear: boolean
    inputId: string
    placeholder: string
    inputClass: string
    clearButtonClass: string
    leadingIconClass: string
    autocomplete: string
    inputTestId: string
    clearButtonTestId: string
    maxLength: number
  }> = {},
  attrs: Record<string, unknown> = {},
): VueWrapper {
  mountHost = document.createElement('div')
  document.body.appendChild(mountHost)
  wrapper = mount(AppSearchField, {
    props: { ...defaultProps, ...props },
    attrs,
    attachTo: mountHost,
  })
  return wrapper
}

function inputOf(subject: VueWrapper): HTMLInputElement {
  return subject.get<HTMLInputElement>('.app-search-field__input').element
}

function declarationsFor(root: Root, selector: string): Record<string, string> {
  const declarations: Record<string, string> = {}
  let matched = false

  root.walkRules(rule => {
    if (!rule.selectors.includes(selector)) return
    matched = true
    rule.nodes.forEach(node => {
      if (node.type === 'decl') declarations[node.prop] = node.value
    })
  })

  if (!matched) throw new Error(`Compiled CSS rule is missing: ${selector}`)
  return declarations
}

describe('AppSearchField', () => {
  it('keeps the value controlled by modelValue and forwards normal input updates', async () => {
    const subject = mountField({ modelValue: 'initial', inputId: 'resource-search', type: 'search' })
    const input = subject.get<HTMLInputElement>('.app-search-field__input')

    expect(input.element.value).toBe('initial')
    expect(input.attributes('id')).toBe('resource-search')
    expect(input.attributes('type')).toBe('search')
    expect(input.attributes('aria-label')).toBe('Search resources')

    await input.setValue('next query')
    expect(subject.emitted('update:modelValue')).toEqual([['next query']])
    await subject.setProps({ modelValue: 'parent value' })
    expect(input.element.value).toBe('parent value')
  })

  it('forwards the same raw events synchronously without owning Escape or Enter behavior', () => {
    const subject = mountField()
    const input = inputOf(subject)
    const bubbledKeydown = vi.fn()
    subject.element.addEventListener('keydown', bubbledKeydown)

    input.value = 'raw input'
    const rawInput = new Event('input', { bubbles: true })
    input.dispatchEvent(rawInput)
    expect(subject.emitted('input')?.[0]?.[0]).toBe(rawInput)

    for (const key of ['Escape', 'Enter']) {
      const keydown = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      input.dispatchEvent(keydown)
      expect(keydown.defaultPrevented).toBe(false)
      expect(subject.emitted('keydown')?.flat().includes(keydown)).toBe(true)

      const keyup = new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true })
      input.dispatchEvent(keyup)
      expect(keyup.defaultPrevented).toBe(false)
      expect(subject.emitted('keyup')?.flat().includes(keyup)).toBe(true)
    }
    expect(bubbledKeydown).toHaveBeenCalledTimes(2)

    const focus = new FocusEvent('focus')
    input.dispatchEvent(focus)
    expect(subject.emitted('focus')?.[0]?.[0]).toBe(focus)

    const blur = new FocusEvent('blur')
    input.dispatchEvent(blur)
    expect(subject.emitted('blur')?.[0]?.[0]).toBe(blur)

    const compositionStart = new Event('compositionstart', { bubbles: true })
    input.dispatchEvent(compositionStart)
    expect(subject.emitted('compositionstart')?.[0]?.[0]).toBe(compositionStart)

    const compositionEnd = new Event('compositionend', { bubbles: true })
    input.dispatchEvent(compositionEnd)
    expect(subject.emitted('compositionend')?.[0]?.[0]).toBe(compositionEnd)
  })

  it('retains native composition behavior while forwarding composing input events', () => {
    const subject = mountField()
    const input = inputOf(subject)
    const start = new Event('compositionstart', { bubbles: true })
    input.dispatchEvent(start)

    input.value = '中文'
    const composingInput = new Event('input', { bubbles: true })
    input.dispatchEvent(composingInput)
    expect(subject.emitted('input')?.[0]?.[0]).toBe(composingInput)
    expect(subject.emitted('update:modelValue')).toBeUndefined()

    const end = new Event('compositionend', { bubbles: true })
    input.dispatchEvent(end)
    expect(subject.emitted('compositionend')?.[0]?.[0]).toBe(end)
    expect(subject.emitted('update:modelValue')).toEqual([['中文']])
    expect(subject.emitted('input')).toHaveLength(2)
    expect(subject.emitted('input')?.[1]?.[0]).not.toBe(end)
  })

  it('emits one clear intent without changing the controlled value or bubbling policy', () => {
    const subject = mountField({ modelValue: 'atlas' })
    const input = inputOf(subject)
    const button = subject.get<HTMLButtonElement>('.app-search-field__clear')
    const bubbledClick = vi.fn()
    subject.element.addEventListener('click', bubbledClick)
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })

    expect(button.attributes('type')).toBe('button')
    expect(button.attributes('aria-label')).toBe('Clear search')
    button.element.dispatchEvent(click)

    expect(subject.emitted('clear')).toEqual([[click]])
    expect(subject.emitted('update:modelValue')).toBeUndefined()
    expect(input.value).toBe('atlas')
    expect(click.defaultPrevented).toBe(false)
    expect(bubbledClick).toHaveBeenCalledTimes(1)
  })

  it('hides clear for an empty value or when showClear is false', async () => {
    const subject = mountField()
    expect(subject.find('.app-search-field__clear').exists()).toBe(false)

    await subject.setProps({ modelValue: 'atlas' })
    expect(subject.find('.app-search-field__clear').exists()).toBe(true)

    await subject.setProps({ showClear: false })
    expect(subject.find('.app-search-field__clear').exists()).toBe(false)
  })

  it('binds autocomplete to the native input without forwarding it to the root', () => {
    const subject = mountField({ autocomplete: 'off' })
    const input = inputOf(subject)

    expect(input.getAttribute('autocomplete')).toBe('off')
    expect(subject.attributes('autocomplete')).toBeUndefined()
  })

  it('does not add an autocomplete attribute when the prop is omitted', () => {
    const subject = mountField()
    const input = inputOf(subject)

    expect(input.hasAttribute('autocomplete')).toBe(false)
  })

  it('keeps the clear control named but non-actionable while disabled', () => {
    const subject = mountField({ modelValue: 'atlas', disabled: true })
    const input = subject.get<HTMLInputElement>('.app-search-field__input')
    const button = subject.get<HTMLButtonElement>('.app-search-field__clear')

    expect(input.element.disabled).toBe(true)
    expect(button.element.disabled).toBe(true)
    expect(button.attributes('aria-label')).toBe('Clear search')
    button.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(subject.emitted('clear')).toBeUndefined()
  })

  it('keeps a readonly value focusable while disabling clear', () => {
    const subject = mountField({ modelValue: 'atlas', readonly: true })
    const input = subject.get<HTMLInputElement>('.app-search-field__input')
    const button = subject.get<HTMLButtonElement>('.app-search-field__clear')

    expect(input.element.readOnly).toBe(true)
    expect(input.element.disabled).toBe(false)
    expect(button.element.disabled).toBe(true)
    expect(button.attributes('aria-label')).toBe('Clear search')
    button.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(subject.emitted('clear')).toBeUndefined()
  })

  it('exposes the native input and a focus method without auto-focusing on mount', () => {
    const subject = mountField()
    const input = inputOf(subject)
    const exposed = subject.vm as unknown as {
      getInputElement(): HTMLInputElement | null
      focus(): void
    }

    expect(document.activeElement).not.toBe(input)
    expect(exposed.getInputElement()).toBe(input)
    exposed.focus()
    expect(document.activeElement).toBe(input)
  })

  it('uses the existing AppIcon search and close glyphs at 16px', () => {
    const subject = mountField({ modelValue: 'atlas' })
    const icons = subject.findAllComponents(AppIcon)

    expect(subject.get<HTMLInputElement>('.app-search-field__input').attributes('type')).toBe('text')
    expect(icons.map(icon => [icon.props('name'), icon.props('size'), icon.props('decorative')])).toEqual([
      ['search', 16, true],
      ['close', 16, true],
    ])
    expect(subject.find('svg.app-icon--search').attributes('width')).toBe('16')
    expect(subject.find('svg.app-icon--close').attributes('width')).toBe('16')
  })

  it('passes class, style and data attributes to the root element', () => {
    const subject = mountField({}, {
      class: 'host-search-field',
      style: { maxWidth: '28rem' },
      'data-testid': 'shared-search',
    })

    expect(subject.classes()).toContain('app-search-field')
    expect(subject.classes()).toContain('host-search-field')
    expect(subject.element.style.maxWidth).toBe('28rem')
    expect(subject.attributes('data-testid')).toBe('shared-search')
  })

  it('merges legacy control classes and preserves raw event identity during parent callbacks', () => {
    let inputObservation: { event: Event; currentTarget: EventTarget | null; target: EventTarget | null } | undefined
    let clearObservation: { event: MouseEvent; currentTarget: EventTarget | null; target: EventTarget | null } | undefined
    const subject = mount(AppSearchField, {
      props: {
        ...defaultProps,
        modelValue: 'atlas',
        inputClass: 'legacy-search-input',
        clearButtonClass: 'legacy-search-clear',
        leadingIconClass: 'legacy-search-icon',
        onInput: (event: Event) => {
          inputObservation = { event, currentTarget: event.currentTarget, target: event.target }
        },
        onClear: (event: MouseEvent) => {
          clearObservation = { event, currentTarget: event.currentTarget, target: event.target }
        },
      },
    })
    wrapper = subject
    const input = inputOf(subject)
    const clearButton = subject.get<HTMLButtonElement>('.app-search-field__clear').element
    const leadingIcon = subject.get('.app-search-field__leading-icon')

    expect(input.classList.contains('app-search-field__input')).toBe(true)
    expect(input.classList.contains('legacy-search-input')).toBe(true)
    expect(clearButton.classList.contains('app-search-field__clear')).toBe(true)
    expect(clearButton.classList.contains('legacy-search-clear')).toBe(true)
    expect(leadingIcon.classes()).toContain('app-search-field__leading-icon')
    expect(leadingIcon.classes()).toContain('legacy-search-icon')

    input.value = 'next query'
    const inputEvent = new Event('input', { bubbles: true })
    input.dispatchEvent(inputEvent)
    expect(inputObservation?.event).toBe(inputEvent)
    expect(inputObservation?.currentTarget).toBe(input)
    expect(inputObservation?.target).toBe(input)
    expect(subject.emitted('input')?.[0]?.[0]).toBe(inputEvent)

    const clearEvent = new MouseEvent('click', { bubbles: true })
    clearButton.dispatchEvent(clearEvent)
    expect(clearObservation?.event).toBe(clearEvent)
    expect(clearObservation?.currentTarget).toBe(clearButton)
    expect(clearObservation?.target).toBe(clearButton)
    expect(subject.emitted('clear')?.[0]?.[0]).toBe(clearEvent)
  })

  it('compiles the field styles to shared control tokens and shrink-safe alignment', () => {
    const scope = '[data-v-app-search-field-contract]'
    const root = declarationsFor(compiledCss, `.app-search-field${scope}`)
    const input = declarationsFor(compiledCss, `.app-search-field__input${scope}`)
    const clear = declarationsFor(compiledCss, `.app-search-field__clear${scope}`)
    const icon = declarationsFor(compiledCss, `.app-search-field__leading-icon${scope}`)
    const focus = declarationsFor(compiledCss, `.app-search-field${scope}:focus-within:not(.app-search-field--disabled)`)
    const inputFocus = declarationsFor(compiledCss, `.app-search-field__input${scope}:focus`)
    const clearFocus = declarationsFor(compiledCss, `.app-search-field__clear${scope}:focus-visible`)

    expect(root).toMatchObject({
      display: 'flex',
      'align-items': 'center',
      'min-width': '0',
      '--app-search-field-control-size': 'var(--control-min-block-size)',
      'min-height': 'var(--app-search-field-control-size)',
      'padding': '0 var(--control-padding-inline)',
      border: '1px solid var(--border-color-input)',
      background: 'var(--bg-input)',
    })
    expect(input).toMatchObject({
      flex: '1 1 0%',
      'min-width': '0',
      'min-height': 'calc(var(--app-search-field-control-size) - 2px)',
      padding: 'var(--control-padding-block) var(--spacing-xs)',
      'font-size': 'var(--font-size-base)',
      'font-weight': 'var(--font-weight-regular)',
      'line-height': 'var(--control-line-height)',
      'text-align': 'start',
    })
    expect(clear).toMatchObject({
      flex: '0 0 var(--app-search-field-control-size)',
      width: 'var(--app-search-field-control-size)',
      height: 'var(--app-search-field-control-size)',
      'font-weight': 'var(--control-action-font-weight)',
    })
    expect(icon).toMatchObject({
      display: 'inline-grid',
      'place-items': 'center',
    })
    expect(focus['border-color']).toBe('var(--color-primary)')
    expect(focus['box-shadow']).toBe('0 0 0 3px color-mix(in srgb, var(--color-primary) 18%, transparent)')
    expect(inputFocus.outline).toBe('none')
    const forcedColors = compiledCss.nodes.find(node =>
      node.type === 'atrule' && node.name === 'media' && node.params === '(forced-colors: active)',
    )
    expect(forcedColors?.toString()).toContain('outline: 2px solid Highlight')
    expect(forcedColors?.toString()).toContain('outline-color: ButtonText')
    expect(clearFocus.outline).toBe('0.125rem solid var(--color-primary)')
  })

  it('places inputTestId on the native input without moving the hook to the root', () => {
    const subject = mountField({ inputTestId: 'aggregate-search-input' })

    expect(inputOf(subject).getAttribute('data-testid')).toBe('aggregate-search-input')
    expect(subject.attributes('data-testid')).toBeUndefined()
  })

  it('omits the native input data-testid when inputTestId is not provided', () => {
    const subject = mountField()

    expect(inputOf(subject).hasAttribute('data-testid')).toBe(false)
    expect(subject.attributes('data-testid')).toBeUndefined()
  })

  it('places clearButtonTestId on the native clear button only', () => {
    const subject = mountField({ modelValue: 'atlas', clearButtonTestId: 'category-search-clear' })
    const button = subject.get<HTMLButtonElement>('.app-search-field__clear')

    expect(button.element.tagName).toBe('BUTTON')
    expect(button.attributes('data-testid')).toBe('category-search-clear')
    expect(inputOf(subject).hasAttribute('data-testid')).toBe(false)
    expect(subject.attributes('data-testid')).toBeUndefined()
  })

  it('omits the native clear button data-testid when clearButtonTestId is not provided', () => {
    const subject = mountField({ modelValue: 'atlas' })
    const button = subject.get<HTMLButtonElement>('.app-search-field__clear')

    expect(button.element.hasAttribute('data-testid')).toBe(false)
    expect(subject.attributes('data-testid')).toBeUndefined()
  })

  it('does not render clearButtonTestId while the clear button is hidden', async () => {
    const subject = mountField({ clearButtonTestId: 'hidden-search-clear' })

    expect(subject.find('.app-search-field__clear').exists()).toBe(false)
    expect(subject.find('[data-testid="hidden-search-clear"]').exists()).toBe(false)

    await subject.setProps({ modelValue: 'atlas', showClear: false })
    expect(subject.find('.app-search-field__clear').exists()).toBe(false)
    expect(subject.find('[data-testid="hidden-search-clear"]').exists()).toBe(false)
  })

  it('binds maxLength to the native input without moving it to the root', () => {
    const subject = mountField({ maxLength: 128 })
    const input = inputOf(subject)

    expect(input.getAttribute('maxlength')).toBe('128')
    expect(input.maxLength).toBe(128)
    expect(subject.attributes('maxlength')).toBeUndefined()
  })

  it('omits the native maxlength attribute when maxLength is not provided', () => {
    const subject = mountField()
    const input = inputOf(subject)

    expect(input.hasAttribute('maxlength')).toBe(false)
    expect(subject.attributes('maxlength')).toBeUndefined()
  })
})
