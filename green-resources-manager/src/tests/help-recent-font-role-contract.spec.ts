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
const scopedStyleId = 'data-v-help-recent-font-role-contract'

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

function compileSfc(relativePath: string): {
  template: string
  script: string
  styles: postcss.Root
} {
  const filename = sourcePath(relativePath)
  const parsed = parseSfc(readFileSync(filename, 'utf8'), { filename })
  if (parsed.errors.length > 0) {
    throw new Error(relativePath + ' SFC parse failed: ' + String(parsed.errors[0]))
  }

  const descriptor = parsed.descriptor
  if (descriptor.styles.length === 0) throw new Error(relativePath + ' has no style block')

  const css = descriptor.styles.map((style, index) => {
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
    script: [descriptor.script?.content, descriptor.scriptSetup?.content]
      .filter((content): content is string => content !== null && content !== undefined)
      .join('\n'),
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

function mediaParameters(node: postcss.Node): string[] {
  const parameters: string[] = []
  let parent = node.parent
  while (parent) {
    if (
      parent.type === 'atrule' &&
      parent instanceof postcss.AtRule &&
      parent.name.toLowerCase() === 'media'
    ) {
      parameters.push(parent.params)
    }
    parent = parent.parent
  }
  return parameters
}

type MediaContext = 'base' | { includes: readonly string[] }

function findRule(
  root: postcss.Root,
  selector: string,
  property?: string,
  mediaContext?: MediaContext,
): postcss.Rule {
  const matches: postcss.Rule[] = []
  root.walkRules(rule => {
    const selectorMatches = rule.selectors.some(candidate => normalizeSelector(candidate) === selector)
    const propertyMatches =
      property === undefined ||
      (rule.nodes ?? []).some(node => node.type === 'decl' && node.prop === property)
    const ruleMedia = mediaParameters(rule)
    const mediaMatches =
      mediaContext === undefined ||
      (mediaContext === 'base'
        ? ruleMedia.length === 0
        : mediaContext.includes.every(fragment => ruleMedia.some(params => params.includes(fragment)))
      )

    if (selectorMatches && propertyMatches && mediaMatches) matches.push(rule)
  })
  expect(matches, 'compiled selector ' + selector + (property ? ' ' + property : '')).toHaveLength(1)
  return matches[0]!
}

function declaration(rule: postcss.Rule, property: string): string {
  const values = (rule.nodes ?? [])
    .filter((node): node is postcss.Declaration => node.type === 'decl' && node.prop === property)
    .map(node => node.value)
  expect(values, rule.selector + ' ' + property).toHaveLength(1)
  return values[0]!
}

function expectNoDeclaration(rule: postcss.Rule, property: string): void {
  const values = (rule.nodes ?? [])
    .filter(node => node.type === 'decl' && node.prop === property)
  expect(values, rule.selector + ' must inherit ' + property).toHaveLength(0)
}

function declarationsFor(root: postcss.Root, property: string): postcss.Declaration[] {
  const matches: postcss.Declaration[] = []
  root.walkDecls(declaration => {
    if (declaration.prop === property) matches.push(declaration)
  })
  return matches
}

function tokenValue(root: postcss.Root, name: string): string {
  return declaration(findRule(root, ':root'), name)
}

function templateElements(template: string, tag: string, className?: string): ElementNode[] {
  const errors: unknown[] = []
  const root = parseTemplate(template, { onError: error => errors.push(error) })
  expect(errors, 'Vue template parse errors for ' + tag).toHaveLength(0)

  const expectedTagType = /^[A-Z]/.test(tag) ? ElementTypes.COMPONENT : ElementTypes.ELEMENT
  const matches: ElementNode[] = []
  const hasClass = (element: ElementNode): boolean =>
    element.props.some(
      property =>
        property.type === NodeTypes.ATTRIBUTE &&
        property.name === 'class' &&
        (property.value?.content ?? '').split(/\s+/).includes(className ?? ''),
    )
  const visit = (node: TemplateChildNode): void => {
    if (node.type !== NodeTypes.ELEMENT) return
    if (
      node.tagType === expectedTagType &&
      node.tag === tag &&
      (className === undefined || hasClass(node))
    ) {
      matches.push(node)
    }
    for (const child of node.children) visit(child)
  }
  for (const child of root.children) visit(child)
  return matches
}

function expectTemplateRole(template: string, tag: string, className: string): ElementNode[] {
  const matches = templateElements(template, tag, className)
  expect(matches.length, '<' + tag + '> consumer for .' + className).toBeGreaterThan(0)
  return matches
}

function expectTemplateTag(template: string, tag: string): ElementNode[] {
  const matches = templateElements(template, tag)
  expect(matches.length, '<' + tag + '> consumer').toBeGreaterThan(0)
  return matches
}

function staticAttribute(element: ElementNode, name: string): string | undefined {
  const attribute = element.props.find(
    property => property.type === NodeTypes.ATTRIBUTE && property.name === name,
  )
  if (attribute?.type !== NodeTypes.ATTRIBUTE) return undefined
  return attribute.value?.content ?? ''
}

function expectSharedBodyRole(
  tokens: postcss.Root,
  resetStyles: postcss.Root,
  mainStyleEntry: string,
): void {
  const tokenImport = mainStyleEntry.indexOf("@import './styles/base/tokens.css'")
  const resetImport = mainStyleEntry.indexOf("@import './styles/base/reset'")
  expect(tokenImport).toBeGreaterThanOrEqual(0)
  expect(resetImport).toBeGreaterThan(tokenImport)

  expect(tokenValue(tokens, '--font-size-xs')).toBe('0.6875rem')
  expect(tokenValue(tokens, '--font-size-sm')).toBe('0.75rem')
  expect(tokenValue(tokens, '--font-size-base')).toBe('0.875rem')
  expect(tokenValue(tokens, '--font-size-md')).toBe('1rem')
  expect(tokenValue(tokens, '--font-size-xl')).toBe('1.25rem')
  expect(tokenValue(tokens, '--font-weight-regular')).toBe('400')
  expect(tokenValue(tokens, '--font-weight-semibold')).toBe('600')
  expect(tokenValue(tokens, '--line-height-base')).toBe('1.5')
  expect(tokenValue(tokens, '--line-height-tight')).toBe('1.25')

  const body = findRule(resetStyles, 'body', 'font-size')
  expect(declaration(body, 'font-size')).toBe('var(--font-size-base)')
  expect(declaration(body, 'font-weight')).toBe('var(--font-weight-regular)')
  expect(declaration(body, 'line-height')).toBe('var(--line-height-base)')
}

function isTypographyProperty(property: string): boolean {
  return (
    property === 'font' ||
    property.startsWith('font-') ||
    property.startsWith('--font-') ||
    property === 'line-height' ||
    property.startsWith('--line-height-') ||
    property === 'letter-spacing'
  )
}

const mainStyleEntry = readFileSync(sourcePath('main.scss'), 'utf8')
const tokens = postcss.parse(readFileSync(sourcePath('styles/base/tokens.css'), 'utf8'), {
  from: sourcePath('styles/base/tokens.css'),
})
const resetStyles = compileScss('styles/base/reset.scss')
const help = compileSfc('pages/HelpView.vue')
const recent = compileSfc('pages/RecentView.vue')
const pageHeader = compileSfc('components/common/AppPageHeader.vue')
const resourceCard = compileSfc('components/home/ResourceCard.vue')

describe('Help and Recent typography roles', () => {
  it('keeps Help headings, guide text, actions, and footer in their approved roles', () => {
    expectTemplateRole(help.template, 'h2', 'grm-help-view__guides-heading')
    expectTemplateRole(help.template, 'h3', 'grm-help-view__safety-heading')
    expectTemplateRole(help.template, 'span', 'grm-help-view__guide-title')
    expectTemplateRole(help.template, 'ol', 'grm-help-view__steps')
    expectTemplateRole(help.template, 'button', 'grm-help-view__action')
    expectTemplateRole(help.template, 'p', 'grm-help-view__safety-description')
    expectTemplateRole(help.template, 'h4', 'grm-help-view__principle-title')
    expectTemplateRole(help.template, 'p', 'grm-help-view__principle-body')
    expectTemplateRole(help.template, 'p', 'grm-help-view__source-version')
    expectTemplateRole(help.template, 'p', 'grm-help-view__licenses')
    expectSharedBodyRole(tokens, resetStyles, mainStyleEntry)

    for (const selector of [
      '.grm-help-view__guides-heading',
      '.grm-help-view__safety-heading',
    ]) {
      const heading = findRule(help.styles, selector, 'font-size')
      expect(declaration(heading, 'font-size'), selector).toBe('var(--font-size-md, 1rem)')
      expect(declaration(heading, 'font-weight'), selector).toBe('600')
      expect(declaration(heading, 'line-height'), selector).toBe('1.35')
    }

    for (const selector of [
      '.grm-help-view__guide-title',
      '.grm-help-view__principle-title',
    ]) {
      const subheading = findRule(help.styles, selector, 'font-size')
      expect(declaration(subheading, 'font-size'), selector).toBe('var(--font-size-base, 0.875rem)')
      expect(declaration(subheading, 'font-weight'), selector).toBe('600')
      expect(declaration(subheading, 'line-height'), selector).toBe('var(--line-height-base, 1.5)')
    }

    for (const selector of [
      '.grm-help-view__steps',
      '.grm-help-view__safety-description',
      '.grm-help-view__principle-body',
    ]) {
      const body = findRule(help.styles, selector, 'line-height')
      expect(declaration(body, 'line-height'), selector).toBe('var(--line-height-base, 1.5)')
      expectNoDeclaration(body, 'font-size')
      expectNoDeclaration(body, 'font-weight')
    }

    const action = findRule(help.styles, '.grm-help-view__action', 'font')
    expect(declaration(action, 'font')).toBe('inherit')
    expect(declaration(action, 'line-height')).toBe('var(--line-height-base, 1.5)')
    expectNoDeclaration(action, 'font-weight')

    const footer = findRule(help.styles, '.grm-help-view__footer', 'font-size')
    expect(declaration(footer, 'font-size')).toBe('var(--font-size-sm, 0.75rem)')
    expect(declaration(footer, 'line-height')).toBe('var(--line-height-base, 1.5)')
    expect(declaration(findRule(help.styles, '.grm-help-view__source-version', 'font-weight'), 'font-weight'))
      .toBe('600')
  })

  it('keeps Recent on the shared header/body tokens and applies the roles to its real ResourceCard', () => {
    expectTemplateTag(recent.template, 'AppPageHeader')
    expectTemplateTag(recent.template, 'ResourceCard')
    expect(recent.script).toContain("import ResourceCard from '../components/home/ResourceCard.vue'")
    expectTemplateRole(resourceCard.template, 'h3', 'resource-title')
    expectTemplateRole(resourceCard.template, 'p', 'resource-category')
    expectTemplateRole(resourceCard.template, 'p', 'resource-status')
    expectTemplateRole(resourceCard.template, 'div', 'resource-badge')
    expectSharedBodyRole(tokens, resetStyles, mainStyleEntry)

    const headerTitle = findRule(pageHeader.styles, '.app-page-header__title', 'font-size')
    expect(declaration(headerTitle, 'font-size')).toBe('var(--font-size-xl)')
    expect(declaration(headerTitle, 'font-weight')).toBe('var(--font-weight-semibold)')
    expect(declaration(headerTitle, 'line-height')).toBe('var(--line-height-tight)')
    expect(declarationsFor(recent.styles, '--font-size-xl')).toHaveLength(0)
    expect(declarationsFor(recent.styles, '--font-size-base')).toHaveLength(0)

    const recentTitle = findRule(recent.styles, '.resources-grid .resource-title', 'font-size')
    expect(declaration(recentTitle, 'font-size')).toBe('var(--font-size-base, 0.875rem)')
    expect(declaration(recentTitle, 'line-height')).toBe('var(--line-height-base, 1.5)')
    expectNoDeclaration(recentTitle, 'font-weight')
    expect(declaration(findRule(resourceCard.styles, '.resource-title', 'font-weight'), 'font-weight'))
      .toBe('600')

    for (const selector of [
      '.resources-grid .resource-category',
      '.resources-grid .resource-status',
    ]) {
      const metadata = findRule(recent.styles, selector, 'font-size')
      expect(declaration(metadata, 'font-size'), selector).toBe('var(--font-size-sm, 0.75rem)')
      expect(declaration(metadata, 'line-height'), selector).toBe('var(--line-height-base, 1.5)')
      expectNoDeclaration(metadata, 'font-weight')
      const cardSelector = selector.replace('.resources-grid ', '')
      expectNoDeclaration(findRule(resourceCard.styles, cardSelector, 'font-size'), 'font-weight')
    }

    const recentBadge = findRule(recent.styles, '.resources-grid .resource-badge', 'font-size')
    expect(declaration(recentBadge, 'font-size')).toBe('var(--font-size-sm, 0.75rem)')
    expect(declaration(recentBadge, 'line-height')).toBe('var(--line-height-base, 1.5)')
    expectNoDeclaration(recentBadge, 'font-weight')
    expect(declaration(findRule(resourceCard.styles, '.resource-badge', 'font-weight'), 'font-weight'))
      .toBe('600')
  })

  it('keeps Recent typography viewport-invariant and preserves its actual icon-only error indicator', () => {
    const localFontVariables: string[] = []
    recent.styles.walkDecls(declaration => {
      if (declaration.prop.startsWith('--font-size-')) {
        localFontVariables.push(declaration.prop + ':' + declaration.value)
      }
    })
    expect(localFontVariables).toEqual([])

    const viewportTypography: string[] = []
    recent.styles.walkDecls(declaration => {
      if (isTypographyProperty(declaration.prop) && mediaParameters(declaration).length > 0) {
        viewportTypography.push(
          declaration.prop + ':' + declaration.value + ' @ ' + mediaParameters(declaration).join(' / '),
        )
      }
    })
    expect(viewportTypography).toEqual([])

    const headerIconBase = findRule(
      recent.styles,
      '.recent-content .app-page-header__icon',
      'width',
      'base',
    )
    expect(declaration(headerIconBase, 'width')).toBe('clamp(20px, 1.66vw, 24px)')
    expect(declaration(headerIconBase, 'height')).toBe('clamp(20px, 1.66vw, 24px)')

    const headerIconNarrow = findRule(
      recent.styles,
      '.recent-content .app-page-header__icon',
      'width',
      { includes: ['769px', '850px'] },
    )
    expect(declaration(headerIconNarrow, 'width')).toBe('20px')
    expect(declaration(headerIconNarrow, 'height')).toBe('20px')

    const headerIconMedium = findRule(
      recent.styles,
      '.recent-content .app-page-header__icon',
      'width',
      { includes: ['851px', '1100px'] },
    )
    expect(declaration(headerIconMedium, 'width')).toBe('22px')
    expect(declaration(headerIconMedium, 'height')).toBe('22px')

    const stateIconBase = findRule(
      recent.styles,
      '.resources-container .app-state-block__icon',
      'width',
      'base',
    )
    expect(declaration(stateIconBase, 'width')).toBe('clamp(32px, 2.8vw, 40px)')
    expect(declaration(stateIconBase, 'height')).toBe('clamp(32px, 2.8vw, 40px)')
    const stateIconNarrow = findRule(
      recent.styles,
      '.resources-container .app-state-block__icon',
      'width',
      { includes: ['769px', '850px'] },
    )
    expect(declaration(stateIconNarrow, 'width')).toBe('32px')
    expect(declaration(stateIconNarrow, 'height')).toBe('32px')
    const stateIconMedium = findRule(
      recent.styles,
      '.resources-container .app-state-block__icon',
      'width',
      { includes: ['851px', '1100px'] },
    )
    expect(declaration(stateIconMedium, 'width')).toBe('36px')
    expect(declaration(stateIconMedium, 'height')).toBe('36px')

    const stateIllustrationBase = findRule(
      recent.styles,
      '.resources-container .app-state-block__illustration',
      'width',
      'base',
    )
    expect(declaration(stateIllustrationBase, 'width')).toBe('clamp(96px, 8vw, 120px)')
    const stateIllustrationNarrow = findRule(
      recent.styles,
      '.resources-container .app-state-block__illustration',
      'width',
      { includes: ['769px', '850px'] },
    )
    expect(declaration(stateIllustrationNarrow, 'width')).toBe('96px')
    const stateIllustrationMedium = findRule(
      recent.styles,
      '.resources-container .app-state-block__illustration',
      'width',
      { includes: ['851px', '1100px'] },
    )
    expect(declaration(stateIllustrationMedium, 'width')).toBe('104px')

    const headerIcons = expectTemplateTag(pageHeader.template, 'AppIcon')
    expect(headerIcons).toHaveLength(1)
    expect(staticAttribute(headerIcons[0]!, 'size')).toBe('24')

    const errorIndicators = expectTemplateRole(resourceCard.template, 'div', 'file-error-indicator')
    expect(errorIndicators).toHaveLength(1)
    const indicator = errorIndicators[0]!
    const nonWhitespaceText = indicator.children.filter(
      child => child.type === NodeTypes.TEXT && child.content.trim().length > 0,
    )
    expect(nonWhitespaceText, 'file-error indicator remains icon-only').toHaveLength(0)
    const iconChildren = indicator.children.filter(
      (child): child is ElementNode => child.type === NodeTypes.ELEMENT,
    )
    expect(iconChildren, 'file-error indicator icon child').toHaveLength(1)
    expect(iconChildren[0]!.tagType).toBe(ElementTypes.COMPONENT)
    expect(iconChildren[0]!.tag).toBe('AppIcon')
    expect(staticAttribute(iconChildren[0]!, 'name')).toBe('warning')
    expect(staticAttribute(iconChildren[0]!, 'size')).toBe('16')
    expect(staticAttribute(iconChildren[0]!, 'decorative')).toBe('')
  })
})
