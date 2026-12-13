import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { compileStyle, parse } from '@vue/compiler-sfc'
import {
  ElementTypes,
  NodeTypes,
  parse as parseTemplate,
  type AttributeNode,
  type DirectiveNode,
  type ElementNode,
  type ExpressionNode,
  type RootNode,
  type TemplateChildNode,
} from '@vue/compiler-dom'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as postcss from 'postcss'
import AppChip from '../components/common/AppChip.vue'

const srcRoot = resolve(process.cwd(), 'src')
const appChipPath = resolve(srcRoot, 'components/common/AppChip.vue')
const mainScssPath = resolve(srcRoot, 'main.scss')
const tokenCssPath = resolve(srcRoot, 'styles/base/tokens.css')
const resetScssPath = resolve(srcRoot, 'styles/base/reset.scss')
const artTypographyPath = resolve(srcRoot, 'styles/base/art-typography.css')
const searchViewPath = resolve(srcRoot, 'pages/SearchView.vue')
const favoritesViewPath = resolve(srcRoot, 'pages/FavoritesView.vue')

const appChipSource = readFileSync(appChipPath, 'utf8')
const mainScssSource = readFileSync(mainScssPath, 'utf8')
const tokenCssSource = readFileSync(tokenCssPath, 'utf8')
const resetScssSource = readFileSync(resetScssPath, 'utf8')
const artTypographySource = readFileSync(artTypographyPath, 'utf8')
const searchViewSource = readFileSync(searchViewPath, 'utf8')
const favoritesViewSource = readFileSync(favoritesViewPath, 'utf8')

const parsedAppChip = parse(appChipSource, { filename: appChipPath })
if (parsedAppChip.errors.length > 0) {
  throw new Error('AppChip SFC parse failed: ' + String(parsedAppChip.errors[0]))
}

const appChipScopedStyle = parsedAppChip.descriptor.styles.find(style => style.scoped)
if (!appChipScopedStyle) throw new Error('AppChip scoped style is missing')

const appChipScopeId = (AppChip as unknown as { __scopeId?: string }).__scopeId
if (!appChipScopeId) throw new Error('Vite did not attach the AppChip scope id')

const compiledAppChipStyle = compileStyle({
  filename: appChipPath,
  id: appChipScopeId,
  source: appChipScopedStyle.content,
  scoped: true,
})
if (compiledAppChipStyle.errors.length > 0) {
  throw new Error('AppChip scoped style compile failed: ' + String(compiledAppChipStyle.errors[0]))
}

const tokenCssRoot = postcss.parse(tokenCssSource, { from: tokenCssPath })
const artTypographyRoot = postcss.parse(artTypographySource, { from: artTypographyPath })
const compiledAppChipRoot = postcss.parse(compiledAppChipStyle.code, { from: appChipPath })
const ownedStyles: HTMLStyleElement[] = []
const ownedHosts: HTMLDivElement[] = []
const ownedWrappers: Array<{ unmount: () => void }> = []

type AttributeSnapshot = { present: boolean; value: string | null }
let priorRootAttributes: { lang: AttributeSnapshot; theme: AttributeSnapshot } | null = null

function snapshotAttribute(name: string): AttributeSnapshot {
  const root = document.documentElement
  return { present: root.hasAttribute(name), value: root.getAttribute(name) }
}

function restoreAttribute(name: string, snapshot: AttributeSnapshot): void {
  if (snapshot.present) document.documentElement.setAttribute(name, snapshot.value ?? '')
  else document.documentElement.removeAttribute(name)
}

function injectOwnedStyles(): void {
  const style = document.createElement('style')
  style.dataset.appChipTypographyFixture = 'true'
  style.textContent = [
    tokenCssSource,
    artTypographySource,
    compiledAppChipStyle.code,
  ].join('\n')
  ownedStyles.push(style)
  document.head.append(style)
}

function createHost(syntheticFontFamily?: string): HTMLDivElement {
  const host = document.createElement('div')
  host.dataset.appChipTypographyHost = 'true'
  if (syntheticFontFamily) host.style.fontFamily = syntheticFontFamily
  ownedHosts.push(host)
  document.body.append(host)
  return host
}

function mountChip(
  host: HTMLDivElement,
  props: { as?: 'button' | 'span'; active?: boolean; disabled?: boolean } = {},
  label = '标签',
) {
  const wrapper = mount(AppChip, {
    attachTo: host,
    props,
    slots: { default: label },
  })
  ownedWrappers.push(wrapper)
  return wrapper
}

function normalizeCss(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function findRule(
  root: postcss.Root,
  selectorMatches: (selector: string) => boolean,
  context: string,
  property?: string,
): postcss.Rule {
  const matches: postcss.Rule[] = []
  root.walkRules(rule => {
    if (property && !rule.nodes.some(node => node.type === 'decl' && node.prop === property)) return
    if (rule.selectors.some(selectorMatches)) matches.push(rule)
  })
  expect(matches, context).toHaveLength(1)
  return matches[0]!
}

function declarationValue(rule: postcss.Rule, property: string): string {
  const values: string[] = []
  rule.walkDecls(property, declaration => {
    values.push(declaration.value)
  })
  expect(values, rule.selector + ' ' + property).toHaveLength(1)
  return values[0]!
}

function restoreOwnedFixture(): void {
  let firstError: unknown
  let hasError = false
  const attempt = (action: () => void): void => {
    try {
      action()
    } catch (error) {
      if (!hasError) {
        firstError = error
        hasError = true
      }
    }
  }

  for (const wrapper of [...ownedWrappers].reverse()) attempt(() => wrapper.unmount())
  for (const host of [...ownedHosts].reverse()) attempt(() => host.remove())
  for (const style of [...ownedStyles].reverse()) attempt(() => style.remove())

  if (priorRootAttributes) {
    attempt(() => restoreAttribute('lang', priorRootAttributes!.lang))
    attempt(() => restoreAttribute('data-theme', priorRootAttributes!.theme))
  }

  ownedWrappers.length = 0
  ownedHosts.length = 0
  ownedStyles.length = 0
  priorRootAttributes = null

  if (hasError) throw firstError
}

beforeEach(() => {
  priorRootAttributes = {
    lang: snapshotAttribute('lang'),
    theme: snapshotAttribute('data-theme'),
  }
  injectOwnedStyles()
})

afterEach(() => {
  restoreOwnedFixture()
})

describe('AppChip typography', () => {
  it('uses the real app theme/language font stack and the same host font for span and button', () => {
    const appImports = [
      "@import './styles/base/variables.css';",
      "@import './styles/base/tokens.css';",
      "@import './styles/base/reset';",
      "@import './styles/base/art-typography.css';",
    ]
    const importPositions = appImports.map(value => mainScssSource.indexOf(value))
    expect(importPositions.every(position => position >= 0)).toBe(true)
    expect(importPositions).toEqual([...importPositions].sort((a, b) => a - b))
    expect(resetScssSource).toMatch(/body\s*\{[\s\S]*?font-family:\s*var\(--font-family-base\)/)
    expect(compiledAppChipStyle.code).toMatch(/font-family:\s*inherit\s*;/)
    expect(compiledAppChipStyle.code).toMatch(/font-weight:\s*var\(--font-weight-medium\)\s*;/)

    const fontStacks = [
      {
        theme: 'a',
        lang: 'zh-CN',
        selector: ':root[data-theme="a"]:lang(zh-CN)',
        source: 'art' as const,
        expected: '"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif',
      },
      {
        theme: 'b',
        lang: 'zh-CN',
        selector: ':root[data-theme="b"]:lang(zh-CN)',
        source: 'art' as const,
        expected: '"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif',
      },
      {
        theme: 'd',
        lang: 'zh-CN',
        selector: ':root[data-theme="d"]:lang(zh-CN)',
        source: 'art' as const,
        expected: '"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif',
      },
      {
        theme: 'a',
        lang: 'zh-TW',
        selector: ':root:lang(zh-TW)',
        source: 'tokens' as const,
        expected: '"Segoe UI", "Microsoft JhengHei UI", "Microsoft JhengHei", sans-serif',
      },
      {
        theme: 'b',
        lang: 'ja',
        selector: ':root:lang(ja)',
        source: 'tokens' as const,
        expected: '"Segoe UI", "Yu Gothic UI", "Meiryo", sans-serif',
      },
      {
        theme: 'd',
        lang: 'en',
        selector: ':root',
        source: 'tokens' as const,
        expected: '"Segoe UI", Arial, sans-serif',
      },
    ]

    for (const fontStack of fontStacks) {
      document.documentElement.setAttribute('data-theme', fontStack.theme)
      document.documentElement.setAttribute('lang', fontStack.lang)

      const styleRoot = fontStack.source === 'art' ? artTypographyRoot : tokenCssRoot
      const fontRule = findRule(
        styleRoot,
        selector => selector === fontStack.selector,
        fontStack.theme + '/' + fontStack.lang + ' real font selector',
        '--font-family-base',
      )
      const declaredStack = declarationValue(fontRule, '--font-family-base')
      expect(declaredStack, fontStack.theme + '/' + fontStack.lang + ' source stack').toBe(
        fontStack.expected,
      )

      const langSelectorMatches = document.documentElement.matches(':lang(' + fontStack.lang + ')')
      const fontSelectorMatches = document.documentElement.matches(fontStack.selector)
      const canTrustComputedStack =
        fontStack.lang === 'en'
          ? fontSelectorMatches
          : langSelectorMatches && fontSelectorMatches
      const computedStack = normalizeCss(
        window.getComputedStyle(document.documentElement).getPropertyValue('--font-family-base'),
      )
      if (canTrustComputedStack) {
        if (computedStack) {
          expect(computedStack, fontStack.theme + '/' + fontStack.lang + ' computed stack').toBe(
            normalizeCss(fontStack.expected),
          )
        } else {
          expect(declaredStack, 'font token unresolved by Happy DOM; real PostCSS rule is asserted')
            .toBe(fontStack.expected)
        }
      } else {
        // Do not accept a nonempty default-family value when this DOM cannot match :lang().
        expect(declaredStack, 'Happy DOM does not match :lang; assert the real PostCSS rule')
          .toBe(fontStack.expected)
      }

      // This explicit synthetic parent input isolates inheritance from Windows glyph selection.
      const host = createHost('"Synthetic Humanist Host", sans-serif')
      const span = mountChip(host, { as: 'span' }, '可用')
      const button = mountChip(host, { as: 'button' }, '筛选')
      const hostFont = window.getComputedStyle(host).fontFamily.trim()
      const spanFont = window.getComputedStyle(span.get('.app-chip').element).fontFamily.trim()
      const buttonFont = window.getComputedStyle(button.get('.app-chip').element).fontFamily.trim()

      expect(hostFont).not.toBe('')
      for (const [chip, computedFont, kind] of [
        [span, spanFont, 'span'],
        [button, buttonFont, 'button'],
      ] as const) {
        if (computedFont === hostFont) continue

        expect(computedFont, kind + ' font family that Happy DOM could not resolve').toBe('inherit')
        const chipElement = chip.get('.app-chip').element
        expect(chipElement.hasAttribute(appChipScopeId)).toBe(true)

        const vtuContainer = chipElement.parentElement
        expect(vtuContainer, kind + ' VTU mount container').not.toBeNull()
        expect(vtuContainer!.tagName, kind + ' VTU mount container element').toBe('DIV')
        expect(vtuContainer!.getAttribute('data-v-app'), kind + ' VTU mount marker').not.toBeNull()
        expect(vtuContainer!.parentElement, kind + ' VTU container parent').toBe(host)
        const parentFont = window.getComputedStyle(vtuContainer!).fontFamily.trim()
        expect(parentFont, kind + ' actual parent font').not.toBe('')
        expect(parentFont, kind + ' actual parent font is resolved').not.toBe('inherit')
        expect(parentFont, kind + ' actual parent font').toBe(hostFont)

        const scopedRootRule = findRule(
          compiledAppChipRoot,
          selector => selector === '.app-chip[' + appChipScopeId + ']',
          'compiled scoped AppChip root rule for ' + kind,
        )
        expect(declarationValue(scopedRootRule, 'font-family')).toBe('inherit')
      }

      for (const chip of [span, button]) {
        const style = window.getComputedStyle(chip.get('.app-chip').element)
        expect(style.lineHeight).toBe('1.5')

        const computedWeight = style.fontWeight.trim()
        if (computedWeight === 'var(--font-weight-medium)') {
          const tokenWeight = normalizeCss(
            window.getComputedStyle(document.documentElement).getPropertyValue('--font-weight-medium'),
          )
          if (tokenWeight) expect(tokenWeight).toBe('500')
          else expect(tokenCssSource).toMatch(/--font-weight-medium:\s*500\s*;/)
        } else {
          expect(computedWeight).toBe('500')
        }
      }
    }
  })

  it('keeps the rem size and wraps long Chinese and English labels without changing their text', () => {
    const passiveSizeRule = findRule(
      compiledAppChipRoot,
      selector => selector === 'span.app-chip[' + appChipScopeId + ']',
      'compiled passive AppChip span size selector',
    )
    const interactiveSizeRule = findRule(
      compiledAppChipRoot,
      selector => selector === 'button.app-chip--interactive[' + appChipScopeId + ']',
      'compiled interactive AppChip button size selector',
    )
    expect(declarationValue(passiveSizeRule, 'font-size')).toBe('var(--font-size-sm)')
    expect(declarationValue(interactiveSizeRule, 'font-size')).toBe('var(--font-size-base)')
    expect(tokenCssSource).toMatch(/--font-size-sm:\s*0\.75rem\b/)
    expect(tokenCssSource).toMatch(/--font-size-base:\s*0\.875rem\b/)

    const labels = [
      { as: 'span' as const, text: '中文长标签用于检验收藏大类与Tag文字不会被裁切或改写' },
      { as: 'button' as const, text: 'An-English-tag-that-must-remain-intact-when-the-chip-wraps' },
    ]

    for (const item of labels) {
      const host = createHost('"Synthetic Humanist Host", sans-serif')
      const wrapper = mountChip(host, { as: item.as }, item.text)
      const chip = wrapper.get('.app-chip')
      const label = wrapper.get('.app-chip__label')
      const chipStyle = window.getComputedStyle(chip.element)
      const labelStyle = window.getComputedStyle(label.element)

      expect(label.element.textContent).toBe(item.text)
      expect(chipStyle.maxWidth).toBe('100%')
      expect(chipStyle.overflowWrap).toBe('anywhere')
      expect(labelStyle.overflowWrap).toBe('anywhere')

      const computedFontSize = chipStyle.fontSize.trim()
      if (item.as === 'span' && computedFontSize === 'var(--font-size-sm)') {
        expect(tokenCssSource).toMatch(/--font-size-sm:\s*0\.75rem\b/)
      } else if (item.as === 'button' && computedFontSize === 'var(--font-size-base)') {
        expect(tokenCssSource).toMatch(/--font-size-base:\s*0\.875rem\b/)
      } else if (item.as === 'span') {
        expect(['0.75rem', '12px']).toContain(computedFontSize)
      } else {
        expect(['0.875rem', '14px']).toContain(computedFontSize)
      }
    }
  })

  it('retains active, check, disabled, click and focus-visible contracts', async () => {
    const host = createHost('"Synthetic Humanist Host", sans-serif')
    const activeButton = mountChip(host, { as: 'button', active: true }, '已选')
    const activeElement = activeButton.get('button.app-chip')

    expect(activeElement.attributes('aria-pressed')).toBe('true')
    expect(activeButton.find('svg.app-icon[data-icon-key="check"]').exists()).toBe(true)
    await activeElement.trigger('click')
    expect(activeButton.emitted('click')).toHaveLength(1)

    const disabledButton = mountChip(host, { as: 'button', disabled: true }, '不可点击')
    const disabledElement = disabledButton.get('button.app-chip')
    expect(disabledElement.attributes('disabled')).toBeDefined()
    await disabledElement.trigger('click')
    expect(disabledButton.emitted('click')).toBeUndefined()

    const disabledSpan = mountChip(host, { as: 'span', active: true, disabled: true }, '当前')
    expect(disabledSpan.get('.app-chip').attributes('aria-current')).toBe('true')
    expect(disabledSpan.get('.app-chip').attributes('aria-disabled')).toBe('true')
    expect(disabledSpan.find('svg.app-icon[data-icon-key="check"]').exists()).toBe(true)

    const focusRule = findRule(
      compiledAppChipRoot,
      selector =>
        selector.includes('.app-chip--interactive') &&
        selector.includes('[' + appChipScopeId + ']') &&
        selector.includes(':focus-visible'),
      'compiled AppChip focus-visible selector with its scope id',
    )
    expect(focusRule.selectors).toHaveLength(1)
    expect(declarationValue(focusRule, 'outline')).toBe('2px solid var(--color-primary)')
    expect(declarationValue(focusRule, 'outline-offset')).toBe('2px')
  })

  it('keeps the Search and Favorites AppChip consumer contracts', () => {
    const searchSfc = parse(searchViewSource, { filename: searchViewPath })
    const favoritesSfc = parse(favoritesViewSource, { filename: favoritesViewPath })
    expect(searchSfc.errors).toHaveLength(0)
    expect(favoritesSfc.errors).toHaveLength(0)

    const searchTemplate = searchSfc.descriptor.template?.content ?? ''
    const searchStyleBlock = searchSfc.descriptor.styles.find(style => style.scoped)
    if (!searchStyleBlock) throw new Error('Search scoped style is missing')
    const searchStyle = postcss.parse(searchStyleBlock.content, { from: searchViewPath })
    const favoritesTemplate = favoritesSfc.descriptor.template?.content ?? ''

    const parseTemplateSource = (source: string, filename: string): RootNode => {
      const errors: unknown[] = []
      const root = parseTemplate(source, { onError: error => errors.push(error) })
      expect(errors, filename + ' Vue template parse errors').toHaveLength(0)
      return root
    }
    const collectElements = (root: RootNode) => {
      type ElementOccurrence = { node: ElementNode; ancestors: ElementNode[] }
      const elements: ElementOccurrence[] = []
      const visit = (node: TemplateChildNode, ancestors: ElementNode[]): void => {
        if (node.type !== NodeTypes.ELEMENT) return
        const element = node
        elements.push({ node: element, ancestors })
        const descendants = [...ancestors, element]
        for (const child of element.children) visit(child, descendants)
      }
      for (const child of root.children) visit(child, [])
      return elements
    }
    const exactlyOne = <T>(items: T[], context: string): T => {
      expect(items, context).toHaveLength(1)
      return items[0]!
    }
    const expressionText = (expression: ExpressionNode | undefined): string | undefined =>
      expression?.type === NodeTypes.SIMPLE_EXPRESSION ? expression.content : undefined
    const matchingDirectives = (
      element: ElementNode,
      name: string,
      argument: string | null,
    ): DirectiveNode[] =>
      element.props.filter(
        (prop): prop is DirectiveNode =>
          prop.type === NodeTypes.DIRECTIVE &&
          prop.name === name &&
          (argument === null ? prop.arg === undefined : expressionText(prop.arg) === argument),
      )
    const expectDirectiveExpression = (
      element: ElementNode,
      name: string,
      argument: string | null,
      expression: string,
      context: string,
    ): void => {
      const directive = exactlyOne(matchingDirectives(element, name, argument), context + ' directive')
      expect(expressionText(directive.exp), context + ' expression').toBe(expression)
    }
    const hasDirective = (
      element: ElementNode,
      name: string,
      argument: string | null,
      expression: string | null,
    ): boolean => {
      const directives = matchingDirectives(element, name, argument)
      if (directives.length !== 1) return false
      return expression === null
        ? directives[0]!.exp === undefined
        : expressionText(directives[0]!.exp) === expression
    }
    const staticAttributeValue = (element: ElementNode, name: string, context: string): string => {
      const attributes = element.props.filter(
        (prop): prop is AttributeNode => prop.type === NodeTypes.ATTRIBUTE && prop.name === name,
      )
      const attribute = exactlyOne(attributes, context + ' static ' + name + ' attribute')
      return attribute.value?.content ?? ''
    }
    const hasClass = (element: ElementNode, className: string): boolean => {
      const classAttributes = element.props.filter(
        (prop): prop is AttributeNode => prop.type === NodeTypes.ATTRIBUTE && prop.name === 'class',
      )
      return classAttributes.some(attribute =>
        (attribute.value?.content ?? '').split(/\s+/).includes(className),
      )
    }
    const interpolationExpressions = (element: ElementNode): string[] => {
      const expressions: string[] = []
      const visit = (node: TemplateChildNode): void => {
        if (node.type === NodeTypes.ELEMENT) {
          for (const child of node.children) visit(child)
          return
        }
        if (node.type === NodeTypes.INTERPOLATION) {
          const expression = expressionText(node.content)
          if (expression !== undefined) expressions.push(expression)
        }
      }
      for (const child of element.children) visit(child)
      return expressions
    }
    const searchRoot = parseTemplateSource(searchTemplate, searchViewPath)
    const favoritesRoot = parseTemplateSource(favoritesTemplate, favoritesViewPath)
    const searchElements = collectElements(searchRoot)
    const favoritesElements = collectElements(favoritesRoot)
    const isComponent = (element: ElementNode, name: string): boolean =>
      element.tagType === ElementTypes.COMPONENT && element.tag === name
    const isAppChip = (element: ElementNode): boolean => isComponent(element, 'AppChip')
    const searchChipEntries = searchElements.filter(entry => isAppChip(entry.node))

    expect(searchChipEntries).toHaveLength(3)
    expect(searchChipEntries.every(entry => hasClass(entry.node, 'meta-avail'))).toBe(true)
    const searchAvailabilityRule = findRule(
      searchStyle,
      selector => selector === '.meta-avail',
      'Search availability chip style rule',
    )
    expect(declarationValue(searchAvailabilityRule, 'font-size')).toBe('var(--font-size-sm)')
    expect(declarationValue(searchAvailabilityRule, 'line-height')).toBe('var(--line-height-base)')

    const searchBranches = [
      { label: 'resource', directive: 'if', expression: "hit.kind === 'resource'" },
      { label: 'folder', directive: 'else-if', expression: "hit.kind === 'folder'" },
      { label: 'media group', directive: 'else', expression: null },
    ] as const
    for (const branch of searchBranches) {
      const chipEntry = exactlyOne(
        searchChipEntries.filter(entry =>
          entry.ancestors.some(
            ancestor =>
              ancestor.tag === 'template' &&
              hasDirective(ancestor, branch.directive, null, branch.expression),
          ),
        ),
        'Search ' + branch.label + ' availability chip',
      )
      expectDirectiveExpression(
        chipEntry.node,
        'if',
        null,
        "hit.availability === 'missing' || hit.availability === 'drive-offline'",
        'Search ' + branch.label + ' exceptional availability',
      )
      expectDirectiveExpression(
        chipEntry.node,
        'bind',
        'tone',
        "hit.availability === 'missing' ? 'error' : 'warning'",
        'Search ' + branch.label + ' availability tone',
      )
      expect(staticAttributeValue(chipEntry.node, 'class', 'Search ' + branch.label + ' compact class')).toBe(
        'meta-avail',
      )
      expect(interpolationExpressions(chipEntry.node), 'Search ' + branch.label + ' full status label')
        .toEqual(['availabilityLabel(hit.availability)'])

      if (branch.directive === 'else') {
        const mediaGroupBranch = exactlyOne(
          chipEntry.ancestors.filter(
            ancestor =>
              ancestor.tag === 'template' && hasDirective(ancestor, 'else', null, null),
          ),
          'Search media-group fallback branch',
        )
        const branchText = interpolationExpressions(mediaGroupBranch)
        expect(branchText).toContain("$t('search.kinds.mediaGroup')")
        expect(branchText).toContain("$t('search.mediaGroup.memberCount', { count: hit.memberCount })")
      }
    }

    const favoritesChipEntries = favoritesElements.filter(entry => isAppChip(entry.node))
    expect(favoritesChipEntries).toHaveLength(3)
    const roleChip = (className: string, role: string) =>
      exactlyOne(
        favoritesChipEntries.filter(entry => hasClass(entry.node, className)),
        'Favorites ' + role + ' AppChip role',
      )
    const typeChip = roleChip('favorites-type-chip', 'type option')
    const tagChip = roleChip('favorites-tag-chip', 'tag option')
    const selectedTagChip = roleChip('favorites-selected-tag', 'selected-tag removal')
    expect(new Set([typeChip.node, tagChip.node, selectedTagChip.node]).size).toBe(3)

    const descendantsOf = (root: ElementNode) =>
      favoritesElements.filter(entry => entry.ancestors.includes(root)).map(entry => entry.node)
    const onlyDescendant = (root: ElementNode, predicate: (element: ElementNode) => boolean, context: string) =>
      exactlyOne(descendantsOf(root).filter(predicate), context)
    const expectButtonRole = (element: ElementNode, context: string): void => {
      expect(staticAttributeValue(element, 'as', context)).toBe('button')
    }

    expectDirectiveExpression(typeChip.node, 'for', null, 'opt in typeOptions', 'Favorites type iteration')
    expectDirectiveExpression(typeChip.node, 'bind', 'key', 'opt.type', 'Favorites type key')
    expectButtonRole(typeChip.node, 'Favorites type option')
    expectDirectiveExpression(
      typeChip.node,
      'bind',
      'active',
      'selectedTypes.includes(opt.type)',
      'Favorites selected type state',
    )
    expectDirectiveExpression(typeChip.node, 'on', 'click', 'toggleType(opt.type)', 'Favorites type action')
    const typeOptions = exactlyOne(
      typeChip.ancestors.filter(ancestor => hasClass(ancestor, 'favorites-type-options')),
      'Favorites type options container',
    )
    expect(typeChip.ancestors).toContain(typeOptions)
    expect(interpolationExpressions(onlyDescendant(
      typeChip.node,
      element => hasClass(element, 'favorites-type-name'),
      'Favorites full category name',
    ))).toEqual(['opt.label'])
    expect(interpolationExpressions(onlyDescendant(
      typeChip.node,
      element => hasClass(element, 'favorites-type-count'),
      'Favorites category count',
    ))).toEqual(['opt.count'])
    const typeIcon = onlyDescendant(
      typeChip.node,
      element =>
        isComponent(element, 'AppIcon') && hasClass(element, 'favorites-type-icon'),
      'Favorites category icon',
    )
    expectDirectiveExpression(typeIcon, 'bind', 'name', "opt.type === 'videoFolder' ? 'anime' : opt.type", 'Favorites category icon type')
    expect(staticAttributeValue(typeIcon, 'decorative', 'Favorites category icon')).toBe('')

    const tagDisclosure = exactlyOne(
      favoritesElements
        .filter(entry => entry.node.tag === 'details' && hasClass(entry.node, 'favorites-tag-disclosure'))
        .map(entry => entry.node),
      'Favorites collapsible tag disclosure',
    )
    const directDisclosureChildren = tagDisclosure.children.filter(
      (child): child is ElementNode => child.type === NodeTypes.ELEMENT,
    )
    const tagSummary = exactlyOne(
      directDisclosureChildren.filter(child => child.tag === 'summary'),
      'Favorites tag disclosure summary',
    )
    expect(hasClass(tagSummary, 'favorites-tag-summary')).toBe(true)
    const tagOptions = exactlyOne(
      directDisclosureChildren.filter(child => hasClass(child, 'favorites-tag-options')),
      'Favorites tag disclosure content',
    )
    const tagFilterRow = exactlyOne(
      tagChip.ancestors.filter(ancestor => hasClass(ancestor, 'filter-row--tags')),
      'Favorites conditional tag filter row',
    )
    expectDirectiveExpression(tagFilterRow, 'if', null, 'tagOptions.length > 0', 'Favorites tag options availability')
    expect(tagChip.ancestors).toContain(tagDisclosure)
    expect(tagChip.ancestors).toContain(tagOptions)
    expectDirectiveExpression(tagChip.node, 'for', null, 'opt in tagOptions', 'Favorites tag iteration')
    expectDirectiveExpression(tagChip.node, 'bind', 'key', 'opt.tag', 'Favorites tag key')
    expectButtonRole(tagChip.node, 'Favorites tag option')
    expectDirectiveExpression(
      tagChip.node,
      'bind',
      'active',
      'selectedTags.includes(opt.tag)',
      'Favorites selected tag state',
    )
    expectDirectiveExpression(tagChip.node, 'on', 'click', 'toggleTag(opt.tag)', 'Favorites tag action')
    expect(interpolationExpressions(onlyDescendant(
      tagChip.node,
      element => hasClass(element, 'favorites-tag-name'),
      'Favorites full tag name',
    ))).toEqual(['opt.tag'])
    expect(interpolationExpressions(onlyDescendant(
      tagChip.node,
      element => hasClass(element, 'favorites-tag-count'),
      'Favorites tag count',
    ))).toEqual(['opt.count'])

    const selectedContainer = exactlyOne(
      selectedTagChip.ancestors.filter(ancestor => hasClass(ancestor, 'favorites-selected-tags')),
      'Favorites selected-tag list container',
    )
    const selectedList = exactlyOne(
      selectedTagChip.ancestors.filter(ancestor => hasClass(ancestor, 'favorites-selected-tags-list')),
      'Favorites selected-tag removable list',
    )
    expectDirectiveExpression(
      selectedContainer,
      'if',
      null,
      'selectedTags.length > 0',
      'Favorites selected-tag list visibility',
    )
    expect(selectedTagChip.ancestors).toContain(selectedList)
    expectDirectiveExpression(selectedTagChip.node, 'for', null, 'tag in selectedTags', 'Favorites selected-tag iteration')
    expectDirectiveExpression(selectedTagChip.node, 'bind', 'key', 'tag', 'Favorites selected-tag key')
    expectButtonRole(selectedTagChip.node, 'Favorites selected-tag removal')
    expectDirectiveExpression(
      selectedTagChip.node,
      'bind',
      'aria-label',
      "$t('common.favorites.removeTag', { tag })",
      'Favorites selected-tag accessible removal name',
    )
    expectDirectiveExpression(
      selectedTagChip.node,
      'on',
      'click',
      'toggleTag(tag)',
      'Favorites selected-tag removal action',
    )
    expect(interpolationExpressions(onlyDescendant(
      selectedTagChip.node,
      element => hasClass(element, 'favorites-selected-tag-name'),
      'Favorites selected tag full name',
    ))).toEqual(['tag'])
    const removeIcon = onlyDescendant(
      selectedTagChip.node,
      element => element.tag === 'AppIcon' && hasClass(element, 'favorites-selected-tag-remove-icon'),
      'Favorites selected-tag close icon',
    )
    expect(staticAttributeValue(removeIcon, 'name', 'Favorites selected-tag close icon')).toBe('close')
    expect(staticAttributeValue(removeIcon, 'decorative', 'Favorites selected-tag close icon')).toBe('')
  })
})
