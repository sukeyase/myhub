import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  ElementTypes,
  NodeTypes,
  parse as parseTemplate,
  type ElementNode,
  type TemplateChildNode,
} from '@vue/compiler-dom'
import { compileStyle, parse as parseSfc } from '@vue/compiler-sfc'
import * as postcss from 'postcss'
import { describe, expect, it } from 'vitest'

const srcRoot = resolve(process.cwd(), 'src')
const scopedStyleId = 'data-v-tag-controls-font-role-contract'

interface CompiledSfc {
  template: string
  styles: postcss.Root
}

interface TemplateConsumer {
  tag: string
  className?: string
  ancestorClass?: string
}

interface FontRole {
  label: string
  style: CompiledSfc
  selector: string
  consumer: TemplateConsumer
  sizeToken: '--font-size-sm' | '--font-size-base' | '--font-size-md'
  basePixels: number
  weightToken?: '--font-weight-regular' | '--font-weight-medium' | '--font-weight-semibold'
  lineHeightToken?: '--line-height-base'
  fontFamily?: 'inherit'
}

function sourcePath(relativePath: string): string {
  return resolve(srcRoot, relativePath)
}

function compileSfc(relativePath: string): CompiledSfc {
  const filename = sourcePath(relativePath)
  const parsed = parseSfc(readFileSync(filename, 'utf8'), { filename })
  if (parsed.errors.length > 0) {
    throw new Error(relativePath + ' SFC parse failed: ' + String(parsed.errors[0]))
  }

  const styleBlocks = parsed.descriptor.styles
  if (styleBlocks.length === 0) throw new Error(relativePath + ' has no style block')

  const css = styleBlocks.map((style, index) => {
    const preprocessLang = style.lang === 'scss' ? { preprocessLang: 'scss' as const } : {}
    if (style.lang && style.lang !== 'scss' && style.lang !== 'css') {
      throw new Error(relativePath + ' uses unsupported style language: ' + style.lang)
    }
    const compiled = compileStyle({
      filename,
      id: scopedStyleId + '-' + index,
      source: style.content,
      scoped: style.scoped,
      ...preprocessLang,
    })
    if (compiled.errors.length > 0) {
      throw new Error(relativePath + ' style compile failed: ' + String(compiled.errors[0]))
    }
    return compiled.code
  }).join('\n')

  return {
    template: parsed.descriptor.template?.content ?? '',
    styles: postcss.parse(css, { from: filename }),
  }
}

function compileScss(relativePath: string): postcss.Root {
  const filename = sourcePath(relativePath)
  const compiled = compileStyle({
    filename,
    id: scopedStyleId,
    source: readFileSync(filename, 'utf8'),
    scoped: false,
    preprocessLang: 'scss',
  })
  if (compiled.errors.length > 0) {
    throw new Error(relativePath + ' Sass compile failed: ' + String(compiled.errors[0]))
  }
  return postcss.parse(compiled.code, { from: filename })
}

function normalizeSelector(selector: string): string {
  return selector
    .replace(/\[data-v-[^\]]+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function findRule(root: postcss.Root, selector: string, property?: string): postcss.Rule {
  const matches: postcss.Rule[] = []
  root.walkRules(rule => {
    if (
      rule.selectors.some(candidate => normalizeSelector(candidate) === selector) &&
      (!property || (rule.nodes ?? []).some(node => node.type === 'decl' && node.prop === property))
    ) {
      matches.push(rule)
    }
  })
  expect(matches, 'compiled selector ' + selector).toHaveLength(1)
  return matches[0]!
}

function expectNoRule(root: postcss.Root, selector: string): void {
  const matches: postcss.Rule[] = []
  root.walkRules(rule => {
    if (rule.selectors.some(candidate => normalizeSelector(candidate) === selector)) matches.push(rule)
  })
  expect(matches, 'component-local selector ' + selector).toHaveLength(0)
}

function declaration(rule: postcss.Rule, property: string): string {
  const values = (rule.nodes ?? [])
    .filter((node): node is postcss.Declaration => node.type === 'decl' && node.prop === property)
    .map(node => node.value)
  expect(values, rule.selector + ' ' + property).toHaveLength(1)
  return values[0]!
}

function expectNoDeclaration(rule: postcss.Rule, property: string): void {
  const values = (rule.nodes ?? []).filter(node => node.type === 'decl' && node.prop === property)
  expect(values, rule.selector + ' must inherit ' + property).toHaveLength(0)
}

function classNames(element: ElementNode): Set<string> {
  const names = new Set<string>()
  for (const prop of element.props) {
    if (prop.type !== NodeTypes.ATTRIBUTE || prop.name !== 'class') continue
    for (const name of (prop.value?.content ?? '').split(/\s+/)) {
      if (name) names.add(name)
    }
  }
  return names
}

function expectTemplateConsumer(template: string, consumer: TemplateConsumer, label: string): void {
  const errors: unknown[] = []
  const root = parseTemplate(template, { onError: error => errors.push(error) })
  expect(errors, label + ' Vue template parse errors').toHaveLength(0)

  const matches: ElementNode[] = []
  const visit = (node: TemplateChildNode, ancestorClasses: Set<string>): void => {
    if (node.type !== NodeTypes.ELEMENT) return

    const currentClasses = classNames(node)
    if (
      node.tag === consumer.tag &&
      (!consumer.className || currentClasses.has(consumer.className)) &&
      (!consumer.ancestorClass || ancestorClasses.has(consumer.ancestorClass))
    ) {
      matches.push(node)
    }

    const descendants = new Set([...ancestorClasses, ...currentClasses])
    for (const child of node.children) visit(child, descendants)
  }
  for (const child of root.children) visit(child, new Set())
  expect(matches.length, label + ' actual template consumer').toBeGreaterThan(0)
}

function expectComponentPropConsumer(
  template: string,
  componentName: string,
  propName: string,
  propValue: string,
  label: string,
): void {
  const errors: unknown[] = []
  const root = parseTemplate(template, { onError: error => errors.push(error) })
  expect(errors, label + ' Vue template parse errors').toHaveLength(0)

  const matches: ElementNode[] = []
  const visit = (node: TemplateChildNode): void => {
    if (node.type !== NodeTypes.ELEMENT) return
    const hasProp = node.props.some(
      prop =>
        node.tagType === ElementTypes.COMPONENT &&
        node.tag === componentName &&
        prop.type === NodeTypes.ATTRIBUTE &&
        prop.name === propName &&
        prop.value?.content === propValue,
    )
    if (hasProp) matches.push(node)
    for (const child of node.children) visit(child)
  }
  for (const child of root.children) visit(child)
  expect(matches.length, label + ' component prop consumer').toBeGreaterThan(0)
}

function tokenValue(tokens: postcss.Root, name: string): string {
  return declaration(findRule(tokens, ':root'), name)
}

function expectFontRole(role: FontRole): postcss.Rule {
  expectTemplateConsumer(role.style.template, role.consumer, role.label)
  const rule = findRule(role.style.styles, role.selector, 'font-size')
  expect(declaration(rule, 'font-size'), role.label + ' size token').toBe(`var(${role.sizeToken})`)

  if (role.weightToken) {
    expect(declaration(rule, 'font-weight'), role.label + ' weight token').toBe(`var(${role.weightToken})`)
  } else {
    expectNoDeclaration(rule, 'font-weight')
  }

  if (role.lineHeightToken) {
    expect(declaration(rule, 'line-height'), role.label + ' line-height token')
      .toBe(`var(${role.lineHeightToken})`)
  } else {
    expectNoDeclaration(rule, 'line-height')
  }

  if (role.fontFamily) {
    expect(declaration(rule, 'font-family'), role.label + ' inherited family').toBe(role.fontFamily)
  } else {
    expectNoDeclaration(rule, 'font-family')
  }
  return rule
}

const filterSidebar = compileSfc('components/FilterSidebar.vue')
const tagSelectionPanel = compileSfc('components/TagSelectionPanel.vue')
const tokens = postcss.parse(readFileSync(sourcePath('styles/base/tokens.css'), 'utf8'), {
  from: sourcePath('styles/base/tokens.css'),
})
const resetStyles = compileScss('styles/base/reset.scss')
const appearanceSource = readFileSync(sourcePath('composables/useAppearance.ts'), 'utf8')

const fontRoles: FontRole[] = [
  {
    label: 'FilterSidebar section title',
    style: filterSidebar,
    selector: '.grm-desktop-filter .filter-header h3',
    consumer: { tag: 'h3', ancestorClass: 'filter-header' },
    sizeToken: '--font-size-md',
    basePixels: 16,
    weightToken: '--font-weight-semibold',
    lineHeightToken: '--line-height-base',
  },
  {
    label: 'FilterSidebar more-filters summary',
    style: filterSidebar,
    selector: '.grm-desktop-filter .more-filter-groups__summary',
    consumer: { tag: 'summary', className: 'more-filter-groups__summary' },
    sizeToken: '--font-size-base',
    basePixels: 14,
    weightToken: '--font-weight-medium',
    lineHeightToken: '--line-height-base',
  },
  {
    label: 'FilterSidebar clear action',
    style: filterSidebar,
    selector: '.grm-desktop-filter .btn-clear-filter',
    consumer: { tag: 'button', className: 'btn-clear-filter' },
    sizeToken: '--font-size-sm',
    basePixels: 12,
    lineHeightToken: '--line-height-base',
  },
  {
    label: 'FilterSidebar scope metadata',
    style: filterSidebar,
    selector: '.grm-desktop-filter .tag-scope-meta',
    consumer: { tag: 'div', className: 'tag-scope-meta' },
    sizeToken: '--font-size-sm',
    basePixels: 12,
    lineHeightToken: '--line-height-base',
  },
  {
    label: 'FilterSidebar more-filters count',
    style: filterSidebar,
    selector: '.grm-desktop-filter .more-filter-groups__count',
    consumer: { tag: 'span', className: 'more-filter-groups__count' },
    sizeToken: '--font-size-sm',
    basePixels: 12,
    weightToken: '--font-weight-regular',
    lineHeightToken: '--line-height-base',
  },
  {
    label: 'FilterSidebar actionable filter name',
    style: filterSidebar,
    selector: '.grm-desktop-filter .filter-name',
    consumer: { tag: 'span', className: 'filter-name' },
    sizeToken: '--font-size-base',
    basePixels: 14,
    weightToken: '--font-weight-medium',
  },
  {
    label: 'FilterSidebar filter count',
    style: filterSidebar,
    selector: '.grm-desktop-filter .filter-count',
    consumer: { tag: 'span', className: 'filter-count' },
    sizeToken: '--font-size-sm',
    basePixels: 12,
  },
  {
    label: 'FilterSidebar include helper',
    style: filterSidebar,
    selector: '.grm-desktop-filter .filter-action-text',
    consumer: { tag: 'span', className: 'filter-action-text' },
    sizeToken: '--font-size-sm',
    basePixels: 12,
  },
  {
    label: 'FilterSidebar exclude action',
    style: filterSidebar,
    selector: '.grm-desktop-filter .filter-item-exclude',
    consumer: { tag: 'button', className: 'filter-item-exclude' },
    sizeToken: '--font-size-sm',
    basePixels: 12,
    lineHeightToken: '--line-height-base',
  },
  {
    label: 'TagSelectionPanel heading',
    style: tagSelectionPanel,
    selector: '.tag-panel-header h4',
    consumer: { tag: 'h4', ancestorClass: 'tag-panel-header' },
    sizeToken: '--font-size-md',
    basePixels: 16,
    weightToken: '--font-weight-semibold',
    lineHeightToken: '--line-height-base',
  },
  {
    label: 'TagSelectionPanel group title',
    style: tagSelectionPanel,
    selector: '.tag-list-title',
    consumer: { tag: 'div', className: 'tag-list-title' },
    sizeToken: '--font-size-base',
    basePixels: 14,
    weightToken: '--font-weight-medium',
    lineHeightToken: '--line-height-base',
  },
  {
    label: 'TagSelectionPanel group count',
    style: tagSelectionPanel,
    selector: '.tag-count-badge',
    consumer: { tag: 'span', className: 'tag-count-badge' },
    sizeToken: '--font-size-sm',
    basePixels: 12,
    weightToken: '--font-weight-regular',
    lineHeightToken: '--line-height-base',
  },
  {
    label: 'TagSelectionPanel tag button',
    style: tagSelectionPanel,
    selector: '.tag-item-btn',
    consumer: { tag: 'button', className: 'tag-item-btn' },
    sizeToken: '--font-size-base',
    basePixels: 14,
    weightToken: '--font-weight-regular',
    lineHeightToken: '--line-height-base',
    fontFamily: 'inherit',
  },
  {
    label: 'TagSelectionPanel tag name',
    style: tagSelectionPanel,
    selector: '.tag-name',
    consumer: { tag: 'span', className: 'tag-name' },
    sizeToken: '--font-size-base',
    basePixels: 14,
    weightToken: '--font-weight-regular',
    lineHeightToken: '--line-height-base',
  },
  {
    label: 'TagSelectionPanel tag count',
    style: tagSelectionPanel,
    selector: '.tag-count',
    consumer: { tag: 'span', className: 'tag-count' },
    sizeToken: '--font-size-sm',
    basePixels: 12,
    weightToken: '--font-weight-regular',
    lineHeightToken: '--line-height-base',
  },
  {
    label: 'TagSelectionPanel selected check marker',
    style: tagSelectionPanel,
    selector: '.tag-check',
    consumer: { tag: 'span', className: 'tag-check' },
    sizeToken: '--font-size-sm',
    basePixels: 12,
    weightToken: '--font-weight-regular',
    lineHeightToken: '--line-height-base',
  },
  {
    label: 'TagSelectionPanel empty-state body',
    style: tagSelectionPanel,
    selector: '.tag-empty-state p',
    consumer: { tag: 'p', ancestorClass: 'tag-empty-state' },
    sizeToken: '--font-size-base',
    basePixels: 14,
    weightToken: '--font-weight-regular',
    lineHeightToken: '--line-height-base',
  },
  {
    label: 'TagSelectionPanel inline empty helper',
    style: tagSelectionPanel,
    selector: '.tag-empty-inline p',
    consumer: { tag: 'p', ancestorClass: 'tag-empty-inline' },
    sizeToken: '--font-size-sm',
    basePixels: 12,
    weightToken: '--font-weight-regular',
    lineHeightToken: '--line-height-base',
  },
]

describe('tag controls typography roles', () => {
  it('uses the shared rem tokens, weights, and body font-family baseline', () => {
    expect(tokenValue(tokens, '--font-size-sm')).toBe('0.75rem')
    expect(tokenValue(tokens, '--font-size-base')).toBe('0.875rem')
    expect(tokenValue(tokens, '--font-size-md')).toBe('1rem')
    expect(tokenValue(tokens, '--font-weight-regular')).toBe('400')
    expect(tokenValue(tokens, '--font-weight-medium')).toBe('500')
    expect(tokenValue(tokens, '--font-weight-semibold')).toBe('600')
    expect(tokenValue(tokens, '--line-height-base')).toBe('1.5')

    const body = findRule(resetStyles, 'body')
    expect(declaration(body, 'font-family')).toBe('var(--font-family-base)')
    expect(declaration(body, 'font-size')).toBe('var(--font-size-base)')
    expect(declaration(body, 'font-weight')).toBe('var(--font-weight-regular)')
    expect(declaration(body, 'line-height')).toBe('var(--line-height-base)')
  })

  it('binds each 16/14/12px role to the selector used by its Vue template', () => {
    expectTemplateConsumer(filterSidebar.template, { tag: 'div', className: 'grm-desktop-filter' }, 'FilterSidebar root')

    for (const role of fontRoles) expectFontRole(role)

    const filterInclude = findRule(filterSidebar.styles, '.grm-desktop-filter .filter-item.filter-item--include')
    expect(declaration(filterInclude, 'font')).toBe('inherit')
    expect(declaration(filterInclude, 'line-height')).toBe('var(--line-height-base)')
    for (const selector of [
      '.grm-desktop-filter .btn-clear-filter',
      '.grm-desktop-filter .filter-item-exclude',
    ]) {
      expect(declaration(findRule(filterSidebar.styles, selector, 'font'), 'font'), selector).toBe('inherit')
    }

    expectComponentPropConsumer(
      tagSelectionPanel.template,
      'AppSearchField',
      'input-class',
      'tag-search-input',
      'TagSelectionPanel shared search input',
    )
    expectNoRule(tagSelectionPanel.styles, '.tag-search-input')
  })

  it('lets the root rem size apply 100%, 125%, and 150% scaling once', () => {
    expect(appearanceSource.match(/root\.style\.fontSize\s*=/g)).toHaveLength(1)
    expect(appearanceSource).toMatch(/root\.style\.fontSize\s*=\s*`\$\{16 \* scale\}px`/)

    const scales = [
      { name: '100%', factor: 1, rootPixels: 16 },
      { name: '125%', factor: 1.25, rootPixels: 20 },
      { name: '150%', factor: 1.5, rootPixels: 24 },
    ]

    for (const style of [filterSidebar.styles, tagSelectionPanel.styles]) {
      style.walkDecls('font-size', decl => {
        expect(decl.value, decl.parent?.toString())
          .toMatch(/^var\(--font-size-(xs|sm|base|md|lg|xl|2xl)\)$/)
        expect(Boolean(decl.important), decl.parent?.toString()).toBe(false)
      })
    }

    for (const role of fontRoles) {
      const rule = findRule(role.style.styles, role.selector, 'font-size')
      const tokenName = /^var\((--font-size-(?:sm|base|md))\)$/.exec(declaration(rule, 'font-size'))?.[1]
      expect(tokenName, role.label + ' rem token').toBe(role.sizeToken)

      const rem = /^([\d.]+)rem$/.exec(tokenValue(tokens, tokenName!))
      expect(rem, role.label + ' token must remain rem-based').not.toBeNull()
      expect(Number(rem![1]) * 16).toBeCloseTo(role.basePixels)

      for (const scale of scales) {
        expect(Number(rem![1]) * scale.rootPixels, role.label + ' at ' + scale.name)
          .toBeCloseTo(role.basePixels * scale.factor)
      }
    }
  })
})
