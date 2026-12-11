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
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const srcRoot = resolve(process.cwd(), 'src')
const scopedStyleId = 'data-v-search-favorites-tabs-font-role-contract'

function sourcePath(relativePath: string): string {
  return resolve(srcRoot, relativePath)
}

function stylePreprocessOptions(
  relativePath: string,
  lang: string | undefined,
): { preprocessLang?: 'scss' } {
  if (lang === undefined || lang === '') return {}
  if (lang === 'scss') return { preprocessLang: 'scss' }
  throw new Error(relativePath + ' uses unsupported style language: ' + lang)
}

function compileSfc(relativePath: string): { template: string; styles: postcss.Root } {
  const filename = sourcePath(relativePath)
  const parsed = parseSfc(readFileSync(filename, 'utf8'), { filename })
  if (parsed.errors.length > 0) {
    throw new Error(relativePath + ' SFC parse failed: ' + String(parsed.errors[0]))
  }

  const descriptor = parsed.descriptor
  const styleBlocks = descriptor.styles
  if (styleBlocks.length === 0) throw new Error(relativePath + ' has no style block')

  const css = styleBlocks.map((style, index) => {
    const compiled = compileStyle({
      filename,
      id: scopedStyleId + '-' + index,
      source: style.content,
      scoped: style.scoped,
      ...stylePreprocessOptions(relativePath, style.lang),
    })
    if (compiled.errors.length > 0) {
      throw new Error(relativePath + ' style compile failed: ' + String(compiled.errors[0]))
    }
    return compiled.code
  }).join('\n')

  return {
    template: descriptor.template?.content ?? '',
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

function declaration(rule: postcss.Rule, property: string): string {
  const values = (rule.nodes ?? [])
    .filter((node): node is postcss.Declaration => node.type === 'decl' && node.prop === property)
    .map(node => node.value)
  expect(values, rule.selector + ' ' + property).toHaveLength(1)
  return values[0]!
}

function tokenValue(root: postcss.Root, name: string): string {
  return declaration(findRule(root, ':root'), name)
}

function expectTemplateRole(template: string, tag: string, className: string): void {
  const errors: unknown[] = []
  const root = parseTemplate(template, { onError: error => errors.push(error) })
  expect(errors, 'Vue template parse errors for .' + className).toHaveLength(0)

  const matches: ElementNode[] = []
  const hasClass = (element: ElementNode): boolean =>
    element.props.some(
      prop =>
        prop.type === NodeTypes.ATTRIBUTE &&
        prop.name === 'class' &&
        (prop.value?.content ?? '').split(/\s+/).includes(className),
    )
  const visit = (node: TemplateChildNode): void => {
    if (node.type !== NodeTypes.ELEMENT) return

    const expectedTag =
      tag === 'AppChip'
        ? node.tagType === ElementTypes.COMPONENT && node.tag === tag
        : node.tagType === ElementTypes.ELEMENT && node.tag === tag
    if (expectedTag && hasClass(node)) matches.push(node)

    for (const child of node.children) visit(child)
  }
  for (const child of root.children) visit(child)

  expect(matches.length, '<' + tag + '> consumer for .' + className).toBeGreaterThan(0)
}

function matchingComponents(template: string, componentName: string): ElementNode[] {
  const errors: unknown[] = []
  const root = parseTemplate(template, { onError: error => errors.push(error) })
  expect(errors, 'Vue template parse errors for <' + componentName + '>').toHaveLength(0)

  const matches: ElementNode[] = []
  const visit = (node: TemplateChildNode): void => {
    if (node.type !== NodeTypes.ELEMENT) return
    if (node.tagType === ElementTypes.COMPONENT && node.tag === componentName) matches.push(node)
    for (const child of node.children) visit(child)
  }
  for (const child of root.children) visit(child)
  return matches
}

function expectComponentAttribute(
  template: string,
  componentName: string,
  attributeName: string,
  value: string,
): void {
  const components = matchingComponents(template, componentName)
  expect(components, '<' + componentName + '> consumer').toHaveLength(1)
  const attribute = components[0]!.props.find(
    prop =>
      prop.type === NodeTypes.ATTRIBUTE &&
      prop.name === attributeName &&
      prop.value?.content === value,
  )
  expect(attribute, '<' + componentName + '> ' + attributeName).toBeDefined()
}

function expectComponentBindingCount(
  template: string,
  componentName: string,
  boundProp: string,
  boundValue: string,
  expectedCount: number,
): void {
  const components = matchingComponents(template, componentName)
  const matchingBindings = components.flatMap(component =>
    component.props.filter(
      prop =>
        prop.type === NodeTypes.DIRECTIVE &&
        prop.name === 'bind' &&
        prop.arg?.type === NodeTypes.SIMPLE_EXPRESSION &&
        prop.arg.content === boundProp &&
        prop.exp?.type === NodeTypes.SIMPLE_EXPRESSION &&
        prop.exp.content === boundValue,
    ),
  )
  expect(matchingBindings, '<' + componentName + '> :' + boundProp + '="' + boundValue + '"')
    .toHaveLength(expectedCount)
}

const tabBar = compileSfc('components/TabBar.vue')
const searchView = compileSfc('pages/SearchView.vue')
const searchResourceCover = compileSfc('components/search/SearchResourceCover.vue')
const searchField = compileSfc('components/common/AppSearchField.vue')
const favoritesView = compileSfc('pages/FavoritesView.vue')
const contextMenu = compileSfc('components/common/AppContextMenu.vue')
const tokens = postcss.parse(readFileSync(sourcePath('styles/base/tokens.css'), 'utf8'), {
  from: sourcePath('styles/base/tokens.css'),
})
const resetStyles = compileScss('styles/base/reset.scss')

describe('search, favorites, and top-tab typography roles', () => {
  it('keeps base roles and six-step semantic tokens rem-based with shared line-height', () => {
    expect(tokenValue(tokens, '--font-size-base')).toBe('0.875rem')
    expect(tokenValue(tokens, '--font-size-sm')).toBe('0.75rem')
    expect(tokenValue(tokens, '--font-size-compact')).toBe('0.8125rem')
    expect(tokenValue(tokens, '--font-size-card-title')).toBe('0.9375rem')
    expect(tokenValue(tokens, '--font-weight-semibold')).toBe('600')
    expect(tokenValue(tokens, '--font-weight-regular')).toBe('400')
    expect(tokenValue(tokens, '--line-height-base')).toBe('1.5')

    const body = findRule(resetStyles, 'body')
    expect(declaration(body, 'font-size')).toBe('var(--font-size-base)')
    expect(declaration(body, 'line-height')).toBe('var(--line-height-base)')
  })

  it('keeps inactive tab labels quiet and reserves semibold weight for the active tab', () => {
    expectTemplateRole(tabBar.template, 'span', 'grm-desktop-tabs__title')

    const title = findRule(tabBar.styles, '.grm-desktop-tabs__title')
    expect(declaration(title, 'font-size')).toBe('var(--font-size-compact)')
    expect(declaration(title, 'font-weight')).toBe('var(--font-weight-regular)')
    expect(declaration(title, 'color')).toBe('var(--text-secondary)')
    expect(declaration(title, 'line-height')).toBe('var(--line-height-base)')

    const activeTitle = findRule(tabBar.styles, '.grm-desktop-tabs__tab--active .grm-desktop-tabs__title')
    expect(declaration(activeTitle, 'font-weight')).toBe('var(--font-weight-semibold)')
    expect(declaration(activeTitle, 'color')).toBe('var(--text-primary)')
  })

  it('keeps the search input at 14px and elevates result names to 15px', () => {
    expectComponentAttribute(searchView.template, 'AppSearchField', 'input-class', 'search-input')
    expectComponentAttribute(searchView.template, 'AppSearchField', 'clear-button-class', 'clear-btn')
    expectComponentAttribute(searchView.template, 'AppSearchField', 'leading-icon-class', 'search-icon')
    expectTemplateRole(searchView.template, 'div', 'result-name')

    const input = findRule(searchField.styles, '.app-search-field__input')
    expect(declaration(input, 'font-size')).toBe('var(--font-size-base)')
    expect(declaration(input, 'line-height')).toBe('var(--control-line-height)')
    expect(declaration(findRule(tokens, ':root'), '--control-font-size')).toBe('var(--font-size-base)')

    const resultName = findRule(searchView.styles, '.result-name')
    expect(declaration(resultName, 'font-size')).toBe('var(--font-size-card-title)')
    expect(declaration(resultName, 'font-weight')).toBe('var(--font-weight-semibold)')
    expect(declaration(resultName, 'line-height')).toBe('var(--line-height-base)')
  })

  it('keeps passive search metadata at 12px and preserves icon sizing', () => {
    expectTemplateRole(searchView.template, 'div', 'result-meta')
    expectTemplateRole(searchView.template, 'AppChip', 'meta-avail')
    expectTemplateRole(searchView.template, 'div', 'result-description')
    expectTemplateRole(searchView.template, 'div', 'result-ancestors')

    for (const selector of ['.result-meta', '.meta-avail', '.result-description', '.result-ancestors']) {
      const rule = findRule(searchView.styles, selector)
      expect(declaration(rule, 'font-size'), selector).toBe('var(--font-size-sm)')
      expect(declaration(rule, 'line-height'), selector).toBe('var(--line-height-base)')
    }

    expectComponentBindingCount(searchField.template, 'AppIcon', 'size', '16', 2)
    const leadingIcon = findRule(searchField.styles, '.app-search-field__leading-icon')
    expect(declaration(leadingIcon, 'width')).toBe('1rem')
    expect(declaration(leadingIcon, 'height')).toBe('1rem')

    const kindCover = findRule(searchView.styles, '.result-kind-cover')
    expect(declaration(kindCover, 'width')).toBe('80px')
    expect(declaration(kindCover, 'height')).toBe('60px')
    const galleryKindCover = findRule(searchView.styles, '.results-list--grid .result-kind-cover--gallery')
    expect(declaration(galleryKindCover, 'width')).toBe('100%')
    expect(declaration(galleryKindCover, 'aspect-ratio')).toBe('3 / 4')

    const listCover = findRule(searchResourceCover.styles, '.search-resource-cover--list')
    expect(declaration(listCover, 'width')).toBe('80px')
    expect(declaration(listCover, 'height')).toBe('60px')
    const galleryCover = findRule(searchResourceCover.styles, '.search-resource-cover--gallery')
    expect(declaration(galleryCover, 'width')).toBe('100%')
    expect(declaration(galleryCover, 'aspect-ratio')).toBe('3 / 4')
    expect(declaration(findRule(searchResourceCover.styles, '.search-resource-cover .media-image > img'), 'object-fit')).toBe('cover')
    expect(declaration(findRule(searchResourceCover.styles, '.search-resource-cover .media-image > img'), 'object-position')).toBe('center 18%')
    expect(declaration(findRule(searchResourceCover.styles, '.search-resource-cover .media-format-plate'), 'position')).toBe('absolute')

    expectComponentBindingCount(searchView.template, 'AppIcon', 'size', "resultLayout === 'grid' ? 44 : 24", 2)
    const iconNames = matchingComponents(searchView.template, 'AppIcon').flatMap(component =>
      component.props
        .filter(prop => prop.type === NodeTypes.ATTRIBUTE && prop.name === 'name')
        .map(prop => prop.type === NodeTypes.ATTRIBUTE ? prop.value?.content ?? '' : ''),
    )
    expect(iconNames).toContain('folder')
    expect(iconNames).toContain('video')
  })

  it('keeps favorites warnings, actions, filter labels, summaries, and counts in their roles', () => {
    expectTemplateRole(favoritesView.template, 'span', 'filter-label')
    expectTemplateRole(favoritesView.template, 'div', 'favorites-notice')
    expectComponentBindingCount(favoritesView.template, 'FunContextMenu', 'menu-items', 'resourceMenuItems', 1)
    const contextMenuEntry = readFileSync(sourcePath('fun-ui/feedback/ContextMenu/FunContextMenu.vue'), 'utf8')
    const wrapperDescriptor = parseSfc(contextMenuEntry)
    const wrapperScript = wrapperDescriptor.descriptor.script?.content
    if (wrapperScript === undefined) throw new Error('FunContextMenu wrapper script is missing')
    const wrapperAst = ts.createSourceFile('FunContextMenu.ts', wrapperScript, ts.ScriptTarget.Latest, true)
    const componentImport = wrapperAst.statements.find(
      (statement): statement is ts.ImportDeclaration =>
        ts.isImportDeclaration(statement) &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text === '../../../components/common/AppContextMenu.vue' &&
        statement.importClause?.isTypeOnly === false &&
        statement.importClause?.name !== undefined,
    )
    expect(componentImport, 'wrapper must import AppContextMenu from the original path').toBeDefined()
    const importedName = componentImport?.importClause?.name?.text
    expect(importedName).toBe('Component')
    const defaultExports = wrapperAst.statements.filter(
      (statement): statement is ts.ExportAssignment =>
        ts.isExportAssignment(statement) && !statement.isExportEquals,
    )
    expect(defaultExports).toHaveLength(1)
    const defaultExport = defaultExports[0]
    if (!defaultExport || !ts.isIdentifier(defaultExport.expression)) {
      throw new Error('FunContextMenu default export must reference its imported component')
    }
    expect(defaultExport.expression.text).toBe(importedName)
    expectTemplateRole(contextMenu.template, 'button', 'fun-context-item')
    expectTemplateRole(contextMenu.template, 'span', 'fun-context-label')
    expectTemplateRole(favoritesView.template, 'p', 'favorites-result-summary')

    const notice = findRule(favoritesView.styles, '.favorites-notice')
    expect(declaration(notice, 'font-size')).toBe('var(--font-size-sm)')
    expect(declaration(notice, 'line-height')).toBe('var(--line-height-base)')

    const contextItem = findRule(contextMenu.styles, '.fun-context-item')
    expect(declaration(contextItem, 'font')).toBe('inherit')
    const body = findRule(resetStyles, 'body')
    expect(declaration(body, 'font-size')).toBe('var(--font-size-base)')
    expect(declaration(body, 'line-height')).toBe('var(--line-height-base)')

    expect(declaration(findRule(favoritesView.styles, '.filter-label'), 'font-size'))
      .toBe('var(--font-size-base)')
    const summary = findRule(favoritesView.styles, '.favorites-result-summary')
    expect(declaration(summary, 'font-size')).toBe('var(--font-size-base)')
    expect(declaration(summary, 'line-height')).toBe('1.5')

    for (const selector of ['.favorites-type-count', '.favorites-tag-count', '.favorites-tag-option-count']) {
      expect(declaration(findRule(favoritesView.styles, selector), 'font-size'), selector)
        .toBe('var(--font-size-sm)')
    }
  })
})
