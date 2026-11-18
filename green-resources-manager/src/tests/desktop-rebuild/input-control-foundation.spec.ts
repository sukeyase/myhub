import * as fs from 'node:fs'
import * as path from 'node:path'
import { compileStyle, parse as parseVueSfc } from '@vue/compiler-sfc'
import { mount, type VueWrapper } from '@vue/test-utils'
import * as postcss from 'postcss'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'
import FunInput from '../../fun-ui/basic/Input/FunInput.vue'

const sourceRoot = path.resolve(process.cwd(), 'src')
const funInputPath = path.resolve(sourceRoot, 'components/common/AppInput.vue')
const formStylePath = path.resolve(sourceRoot, 'styles/components/form.scss')

function parseSfc(relativePath: string): ReturnType<typeof parseVueSfc> {
  const filename = path.resolve(sourceRoot, relativePath)
  const parsed = parseVueSfc(fs.readFileSync(filename, 'utf8'), { filename })
  if (parsed.errors.length > 0) throw parsed.errors[0]
  return parsed
}

function compileFunInputStyle(): postcss.Root {
  const parsed = parseSfc('components/common/AppInput.vue')
  const scopedStyles = parsed.descriptor.styles.filter(style => style.scoped)
  if (scopedStyles.length !== 1) {
    throw new Error('FunInput must have exactly one scoped production style')
  }

  const style = scopedStyles[0]!
  if (style.lang !== 'scss') throw new Error('FunInput style language changed unexpectedly')

  const compiled = compileStyle({
    filename: funInputPath,
    id: 'data-v-input-control-foundation',
    source: style.content,
    scoped: true,
    preprocessLang: 'scss',
  })
  if (compiled.errors.length > 0) throw compiled.errors[0]
  return postcss.parse(compiled.code, { from: funInputPath })
}

function compileFormStyle(): postcss.Root {
  const compiled = compileStyle({
    filename: formStylePath,
    id: 'input-control-foundation-form',
    source: fs.readFileSync(formStylePath, 'utf8'),
    scoped: false,
    preprocessLang: 'scss',
  })
  if (compiled.errors.length > 0) throw compiled.errors[0]
  return postcss.parse(compiled.code, { from: formStylePath })
}

function findRule(
  root: postcss.Root,
  matchesSelectors: (selectors: string[]) => boolean,
  description: string,
): postcss.Rule {
  const matches: postcss.Rule[] = []
  root.walkRules(rule => {
    if (rule.parent === root && matchesSelectors(rule.selectors.map(selector => selector.trim()))) matches.push(rule)
  })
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

function expectNoHiddenOverflow(root: postcss.Root, description: string): void {
  const hidden: string[] = []
  root.walkDecls(decl => {
    if (/^overflow(?:-[xy])?$/.test(decl.prop) && decl.value.trim() === 'hidden') {
      hidden.push(`${decl.prop}: ${decl.value}`)
    }
  })
  expect(hidden, description).toEqual([])
}

const compiledFunInputStyle = compileFunInputStyle()
const compiledFormStyle = compileFormStyle()

let wrapper: VueWrapper | undefined

afterEach(() => {
  try {
    wrapper?.unmount()
  } finally {
    wrapper = undefined
    vi.restoreAllMocks()
  }
})

describe('FunInput control foundation', () => {
  it('keeps the controlled native input value and emits the edited value as a string', () => {
    wrapper = mount(FunInput, {
      props: { modelValue: 'Resource name', type: 'search' },
    })
    const input = wrapper.get('input').element as HTMLInputElement

    expect(input.type).toBe('search')
    expect(input.value).toBe('Resource name')

    input.value = 'Updated name'
    input.dispatchEvent(new Event('input', { bubbles: true }))

    expect(wrapper.emitted('update:modelValue')).toEqual([['Updated name']])
  })

  it('preserves numeric model values, the native number type, readonly, and disabled state', () => {
    wrapper = mount(FunInput, {
      props: { modelValue: 0, type: 'number', readonly: true, disabled: true },
    })
    const input = wrapper.get('input').element as HTMLInputElement

    expect(input.type).toBe('number')
    expect(input.value).toBe('0')
    expect(input.readOnly).toBe(true)
    expect(input.disabled).toBe(true)
  })

  it('keeps the parent v-model.number conversion for a native number input', async () => {
    const model = ref<string | number>('')
    const NumericParent = defineComponent({
      components: { FunInput },
      setup() {
        return { model }
      },
      template: '<FunInput v-model.number="model" type="number" />',
    })
    wrapper = mount(NumericParent)
    const child = wrapper.findComponent(FunInput)
    const input = wrapper.get('input').element as HTMLInputElement
    input.value = '8.25'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    expect(child.emitted('update:modelValue')).toEqual([[8.25]])
    expect(typeof model.value).toBe('number')
    expect(model.value).toBe(8.25)
    expect(input.value).toBe('8.25')
  })

  it('forwards native keyboard events and the existing Enter and ArrowDown shortcuts', () => {
    wrapper = mount(FunInput, { props: { modelValue: 'value' } })
    const input = wrapper.get('input').element as HTMLInputElement
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    input.dispatchEvent(enterEvent)
    const arrowEvent = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })
    input.dispatchEvent(arrowEvent)
    const keyupEvent = new KeyboardEvent('keyup', { key: 'Enter', bubbles: true })
    input.dispatchEvent(keyupEvent)
    const keypressEvent = new KeyboardEvent('keypress', { key: 'x', bubbles: true })
    input.dispatchEvent(keypressEvent)

    expect(wrapper.emitted('keydown')).toEqual([[enterEvent], [arrowEvent]])
    expect(wrapper.emitted('enter')).toEqual([[enterEvent]])
    expect(wrapper.emitted('arrow-down')).toEqual([[arrowEvent]])
    expect(wrapper.emitted('keyup')).toEqual([[keyupEvent]])
    expect(wrapper.emitted('keypress')).toEqual([[keypressEvent]])
  })

  it('keeps the existing exposed input methods bound to the native element', () => {
    wrapper = mount(FunInput, { props: { modelValue: 'value' } })
    const input = wrapper.get('input').element as HTMLInputElement
    const exposed = wrapper.vm as unknown as {
      focus: () => void
      blur: () => void
      select: () => void
      setSelectionRange: (start: number, end: number) => void
      getInputElement: () => HTMLInputElement | null
    }
    const focusSpy = vi.spyOn(input, 'focus')
    const blurSpy = vi.spyOn(input, 'blur')
    const selectSpy = vi.spyOn(input, 'select')
    const selectionSpy = vi.spyOn(input, 'setSelectionRange')

    exposed.focus()
    exposed.blur()
    exposed.select()
    exposed.setSelectionRange(1, 3)

    expect(exposed.getInputElement()).toBe(input)
    expect(focusSpy).toHaveBeenCalledOnce()
    expect(blurSpy).toHaveBeenCalledOnce()
    expect(selectSpy).toHaveBeenCalledOnce()
    expect(selectionSpy).toHaveBeenCalledWith(1, 3)
  })

  it('compiles FunInput and form styles with the shared input role and no forced wide minimum', () => {
    const funInputRule = findRule(
      compiledFunInputStyle,
      selectors =>
        selectors.length === 1 && selectors[0] === '.fun-input[data-v-input-control-foundation]',
      'compiled FunInput root rule',
    )
    const formLabelRule = findRule(
      compiledFormStyle,
      selectors => selectors.length === 1 && selectors[0] === '.form-group label',
      'compiled form label rule',
    )
    const formControlRule = findRule(
      compiledFormStyle,
      selectors =>
        selectors.length === 3 &&
        ['.form-group textarea', '.form-group select'].every(selector => selectors.includes(selector)) &&
        selectors.some(selector => selector.startsWith('.form-group input:not(')),
      'compiled form input/textarea/select rule',
    )
    const singleLineControlRule = findRule(
      compiledFormStyle,
      selectors =>
        selectors.length === 2 &&
        selectors.includes('.form-group select') &&
        selectors.some(selector => selector.startsWith('.form-group input:not(')),
      'compiled single-line form control rule',
    )
    const textareaRule = findRule(
      compiledFormStyle,
      selectors => selectors.length === 1 && selectors[0] === '.form-group textarea',
      'compiled textarea rule',
    )

    for (const rule of [funInputRule, formControlRule]) {
      expect(declaration(rule, 'font-family')).toBe('inherit')
      expect(declaration(rule, 'font-size')).toBe(
        'var(--control-font-size, var(--font-size-base, 0.875rem))',
      )
      expect(declaration(rule, 'font-weight')).toBe('400')
      expect(declaration(rule, 'line-height')).toBe(
        'var(--control-line-height, var(--line-height-base, 1.5))',
      )
      expect(declaration(rule, 'padding-block')).toBe(
        'var(--control-padding-block, var(--spacing-sm, 8px))',
      )
      expect(declaration(rule, 'padding-inline')).toBe(
        'var(--control-padding-inline, var(--spacing-md, 12px))',
      )
      expect(declaration(rule, 'min-width')).toBe('0')
    }

    expect(declaration(funInputRule, 'min-height')).toBe(
      'var(--control-min-block-size, 2.75rem)',
    )
    expect(declaration(funInputRule, 'width')).toBe('100%')
    expect(declaration(funInputRule, 'box-sizing')).toBe('border-box')
    expect(declaration(funInputRule, 'background')).toContain('var(--bg-input')
    expect(declaration(funInputRule, 'border')).toContain('var(--border-color-input')
    expect(declaration(formControlRule, 'width')).toBe('100%')
    expect(declaration(formControlRule, 'box-sizing')).toBe('border-box')
    expect(declaration(formControlRule, 'background')).toBe('var(--bg-input)')
    expect(declaration(formControlRule, 'border')).toBe('1px solid var(--border-color-input)')
    expect(declaration(singleLineControlRule, 'min-height')).toBe(
      'var(--control-min-block-size, 2.75rem)',
    )

    expect(declaration(formLabelRule, 'font-size')).toBe('var(--font-size-base)')
    expect(declaration(formLabelRule, 'font-weight')).toBe('500')
    expect(declaration(formLabelRule, 'font-family')).toBe('inherit')
    expect(declaration(formLabelRule, 'line-height')).toBe(
      'var(--control-line-height, var(--line-height-base, 1.5))',
    )
    expect(declaration(textareaRule, 'min-height')).toBe('80px')
    expect(declaration(textareaRule, 'resize')).toBe('vertical')

    expectNoHiddenOverflow(compiledFunInputStyle, 'FunInput must not hide overflow')
    expectNoHiddenOverflow(compiledFormStyle, 'form controls must not hide overflow')
  })
})
