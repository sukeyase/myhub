import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { NodeTypes, parse as parseTemplate, type ElementNode, type TemplateChildNode } from '@vue/compiler-dom'
import { compileStyle, parse as parseSfc } from '@vue/compiler-sfc'
import * as postcss from 'postcss'
import { compileString } from 'sass'
import { describe, expect, it } from 'vitest'

function readSource(...parts: string[]): string {
  return readFileSync(resolve(process.cwd(), 'src', ...parts), 'utf8')
}

const mediaCardPath = resolve(process.cwd(), 'src/components/MediaCard.vue')
const mediaCardStylesPath = resolve(process.cwd(), 'src/styles/components/media-card.scss')
const resourceCardPath = resolve(process.cwd(), 'src/components/media-card/ResourceLibraryMediaCard.vue')
const aggregateCardPath = resolve(process.cwd(), 'src/components/media-card/AggregateReadOnlyMediaCard.vue')
const funTagPath = resolve(process.cwd(), 'src/components/common/AppTag.vue')
const mediaCardSource = readFileSync(mediaCardPath, 'utf8')
const mediaCardStylesSource = readFileSync(mediaCardStylesPath, 'utf8')
const resourceCardSource = readFileSync(resourceCardPath, 'utf8')
const aggregateCardSource = readFileSync(aggregateCardPath, 'utf8')
const funTagSource = readFileSync(funTagPath, 'utf8')
const appearanceSource = readSource('composables', 'useAppearance.ts')
const tokenCssPath = resolve(process.cwd(), 'src/styles/base/tokens.css')
const tokenCssSource = readFileSync(tokenCssPath, 'utf8')
const surfaceMaterialSource = readSource('styles', 'components', 'surface-material.scss')
const surfaceMaterialCss = postcss.parse(compileString(surfaceMaterialSource).css)

const mediaCardSfc = parseSfc(mediaCardSource, { filename: mediaCardPath })
if (mediaCardSfc.errors.length > 0) {
  throw new Error('MediaCard SFC parse failed: ' + String(mediaCardSfc.errors[0]))
}

const resourceCardSfc = parseSfc(resourceCardSource, { filename: resourceCardPath })
if (resourceCardSfc.errors.length > 0) {
  throw new Error('Resource library MediaCard SFC parse failed: ' + String(resourceCardSfc.errors[0]))
}

const aggregateCardSfc = parseSfc(aggregateCardSource, { filename: aggregateCardPath })
if (aggregateCardSfc.errors.length > 0) {
  throw new Error('Aggregate read-only MediaCard SFC parse failed: ' + String(aggregateCardSfc.errors[0]))
}

const funTagSfc = parseSfc(funTagSource, { filename: funTagPath })
if (funTagSfc.errors.length > 0) {
  throw new Error('FunTag SFC parse failed: ' + String(funTagSfc.errors[0]))
}

function compileScopedSfcStyle(
  source: string,
  filename: string,
  scopeId: string,
): { code: string; root: postcss.Root } {
  const parsed = parseSfc(source, { filename })
  const style = parsed.descriptor.styles.find(candidate => candidate.scoped)
  if (!style) throw new Error(filename + ' scoped style is missing')

  const preprocessLang = supportedPreprocessLang(style.lang, filename)
  const styleSource = style.src
    ? readFileSync(resolve(dirname(filename), style.src), 'utf8')
    : style.content
  const compiled = compileStyle({
    filename,
    id: scopeId,
    source: styleSource,
    scoped: true,
    preprocessLang,
  })
  if (compiled.errors.length > 0) {
    throw new Error(filename + ' scoped style compile failed: ' + String(compiled.errors[0]))
  }

  return { code: compiled.code, root: postcss.parse(compiled.code, { from: filename }) }
}

function supportedPreprocessLang(lang: string | undefined, filename: string): 'scss' | undefined {
  if (lang === undefined) return undefined
  if (lang === 'scss') return lang
  throw new Error(filename + ' uses unsupported SFC style language: ' + lang)
}

const mediaCardScopeAttribute = '[data-myhub-media-card]'
const funTagScopeId = 'fun-tag-font-role-contract'
const mediaCardCompiled = {
  root: postcss.parse(compileString(mediaCardStylesSource).css, { from: mediaCardStylesPath }),
}
const funTagCompiled = compileScopedSfcStyle(funTagSource, funTagPath, funTagScopeId)
const tokenRoot = postcss.parse(tokenCssSource, { from: tokenCssPath })
const mediaTemplateRoot = parseTemplate(mediaCardSfc.descriptor.template?.content ?? '')
const resourceTemplateRoot = parseTemplate(resourceCardSfc.descriptor.template?.content ?? '')
const aggregateTemplateRoot = parseTemplate(aggregateCardSfc.descriptor.template?.content ?? '')

function findRule(
  root: postcss.Root,
  selectorMatches: (selector: string) => boolean,
  context: string,
): postcss.Rule {
  const matches: postcss.Rule[] = []
  root.walkRules(rule => {
    if (rule.selectors.some(selectorMatches)) matches.push(rule)
  })
  expect(matches, context).toHaveLength(1)
  return matches[0]!
}

function declarationValue(rule: postcss.Rule, property: string): string {
  const values: string[] = []
  rule.walkDecls(property, (declaration): void => {
    values.push(declaration.value)
  })
  expect(values, rule.selector + ' ' + property).toHaveLength(1)
  return values[0]!
}

function normalizeCss(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function cssFunctionBody(value: string, name: string): string | undefined {
  const normalized = normalizeCss(value)
  const prefix = name + '('
  if (!normalized.startsWith(prefix)) return undefined

  let depth = 0
  for (let index = name.length; index < normalized.length; index += 1) {
    if (normalized[index] === '(') depth += 1
    if (normalized[index] === ')') {
      depth -= 1
      if (depth === 0) {
        return index === normalized.length - 1
          ? normalized.slice(prefix.length, index)
          : undefined
      }
      if (depth < 0) return undefined
    }
  }
  return undefined
}

function splitTopLevelCssArguments(value: string): string[] {
  const args: string[] = []
  let depth = 0
  let start = 0

  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === '(') depth += 1
    if (value[index] === ')') {
      depth -= 1
      if (depth < 0) throw new Error('Unbalanced CSS function arguments: ' + value)
    }
    if (value[index] === ',' && depth === 0) {
      args.push(normalizeCss(value.slice(start, index)))
      start = index + 1
    }
  }

  if (depth !== 0) throw new Error('Unbalanced CSS function arguments: ' + value)
  args.push(normalizeCss(value.slice(start)))
  return args
}

interface ScaledFontRole {
  floorToken: string
  floorFallback: string
  scaledToken: string
  scaledFallback: string
}

function expectScaledFontRole(value: string, role: ScaledFontRole, context: string): void {
  const maxBody = cssFunctionBody(value, 'max')
  if (maxBody === undefined) throw new Error(context + ' must compile to a max() font-size')

  const arms = splitTopLevelCssArguments(maxBody)
  expect(arms, context + ' max() arms').toHaveLength(2)
  expect(arms[0], context + ' rem floor')
    .toBe('var(' + role.floorToken + ', ' + role.floorFallback + ')')

  const scaledArm = arms[1]!
  const calcBody = cssFunctionBody(scaledArm, 'calc')
  const scaledExpression = calcBody === undefined ? scaledArm : normalizeCss(calcBody)
  expect(scaledExpression, context + ' scaled role')
    .toBe('var(' + role.scaledToken + ', ' + role.scaledFallback + ') * var(--card-scale, 1)')
  expect(value.match(/var\(--card-scale, 1\)/g) ?? [], context + ' card scale factor')
    .toHaveLength(1)
}

function collectElements(children: TemplateChildNode[]): ElementNode[] {
  return children.flatMap(child => {
    if (child.type !== NodeTypes.ELEMENT) return []
    return [child, ...collectElements(child.children)]
  })
}

function hasClass(node: ElementNode, className: string): boolean {
  return node.props.some(prop => {
    if (prop.type !== NodeTypes.ATTRIBUTE || prop.name !== 'class') return false
    return (prop.value?.content ?? '').split(/\s+/).includes(className)
  })
}

function directiveExpression(node: ElementNode, name: string): string | undefined {
  const directive = node.props.find(prop => prop.type === NodeTypes.DIRECTIVE && prop.name === name)
  if (!directive || directive.type !== NodeTypes.DIRECTIVE) return undefined
  return directive.exp?.type === NodeTypes.SIMPLE_EXPRESSION ? directive.exp.content : undefined
}

function scopedClass(className: string, scopeId: string): string {
  return '.' + className + '[data-v-' + scopeId + ']'
}

function roleRule(className: string): postcss.Rule {
  const selector = mediaCardScopeAttribute + ' .' + className
  const rules: postcss.Rule[] = []
  mediaCardCompiled.root.walkRules(rule => {
    if (
      rule.selectors.includes(selector)
      && rule.nodes?.some(node => node.type === 'decl' && node.prop === 'font-size')
    ) {
      rules.push(rule)
    }
  })
  expect(rules, 'compiled MediaCard font-size role ' + className).toHaveLength(1)
  return rules[0]!
}

function tokenValue(name: string): string {
  const values: string[] = []
  tokenRoot.walkDecls(name, (declaration): void => {
    values.push(declaration.value)
  })
  expect(values, 'existing typography token ' + name).toHaveLength(1)
  return values[0]!
}

function specificityClassAttributeCount(selector: string): number {
  return (selector.match(/\.[\w-]+/g)?.length ?? 0)
    + (selector.match(/\[[^\]]+\]/g)?.length ?? 0)
    + (selector.match(/:(?!:)[\w-]+/g)?.length ?? 0)
}

const titleFontRole: ScaledFontRole = {
  floorToken: '--font-size-base',
  floorFallback: '0.875rem',
  scaledToken: '--font-size-card-title',
  scaledFallback: '0.9375rem',
}
const auxiliaryFontRole: ScaledFontRole = {
  floorToken: '--font-size-xs',
  floorFallback: '0.6875rem',
  scaledToken: '--font-size-sm',
  scaledFallback: '0.75rem',
}

describe('MediaCard card-scale typography contract', () => {
  it('compiles the 15/12 role sizes, rem floors, and 1.38 line height from the production SFC', () => {
    const title = roleRule('media-title')
    const titleFontSize = declarationValue(title, 'font-size')
    expectScaledFontRole(titleFontSize, titleFontRole, 'media-title')
    expect(declarationValue(title, 'font-weight')).toBe('600')
    expect(declarationValue(title, 'line-height')).toBe('1.38')

    for (const className of [
      'resource-library-cover-fallback',
      'resource-library-meta',
      'aggregate-type-label',
      'media-subtitle',
      'media-tertiary',
      'media-description',
      'media-tag-more',
      'media-actors',
      'stat-item',
      'meta-item',
      'session-time',
      'last-read',
      'last-watched',
      'last-played',
      'media-badge',
    ]) {
      const rule = roleRule(className)
      const fontSize = declarationValue(rule, 'font-size')
      expectScaledFontRole(fontSize, auxiliaryFontRole, className)
      expect(declarationValue(rule, 'line-height'), className + ' line height').toBe('1.5')
    }

    expect(tokenValue('--font-size-xs')).toBe('0.6875rem')
    expect(tokenValue('--font-size-sm')).toBe('0.75rem')
    expect(tokenValue('--font-size-base')).toBe('0.875rem')
    expect(tokenValue('--font-size-card-title')).toBe('0.9375rem')
  })

  it('keeps root fontScale on rem tokens and applies the card scale once in each card text rule', () => {
    expect(appearanceSource).toMatch(/root\.style\.fontSize\s*=\s*`\$\{16 \* scale\}px`/)
    expect(mediaCardSfc.descriptor.template?.content)
      .toContain(":style=\"{ '--card-scale': scale / 100 }\"")

    for (const [className, role] of [
      ['media-title', titleFontRole],
      ['media-subtitle', auxiliaryFontRole],
      ['media-tag-clickable', auxiliaryFontRole],
    ] as const) {
      expectScaledFontRole(
        declarationValue(roleRule(className), 'font-size'),
        role,
        className,
      )
    }
    expect(declarationValue(roleRule('media-tag-clickable'), 'font-weight'))
      .toBe('var(--font-weight-regular, 400)')

    const clickableTagRule = findRule(
      mediaCardCompiled.root,
      selector => selector.includes('.media-tag-clickable')
        && selector.includes('.fun-tag')
        && selector.includes(mediaCardScopeAttribute),
      'compiled card selector for the actionable FunTag consumer',
    )
    const staticTagRule = findRule(
      mediaCardCompiled.root,
      selector => selector.includes('.media-tags')
        && selector.includes('>')
        && selector.endsWith('.fun-tag')
        && selector.includes(mediaCardScopeAttribute),
      'compiled card selector for the passive FunTag consumer',
    )
    for (const [rule, role, context] of [
      [clickableTagRule, auxiliaryFontRole, 'actionable FunTag'],
      [staticTagRule, auxiliaryFontRole, 'passive FunTag'],
    ] as const) {
      const value = declarationValue(rule, 'font-size')
      expectScaledFontRole(value, role, context)
      expect(declarationValue(rule, 'font-weight'), context + ' normal weight')
        .toBe('var(--font-weight-regular, 400)')
      expect(declarationValue(rule, 'line-height')).toBe('1.5')
    }

    // Happy DOM is not asked to resolve CSS max()/var(); these assertions cover
    // the compiled declarations, their rem tokens, and the single scale factors.
  })

  it('keeps secondary labels upright and aligns card numbers with tabular figures', () => {
    const italicMediaRules: string[] = []
    mediaCardCompiled.root.walkDecls('font-style', declaration => {
      const parent = declaration.parent
      if (parent.type === 'rule' && /\.(?:media-tertiary|actors-more)(?:\b|$)/.test(parent.selector)) {
        italicMediaRules.push(parent.selector)
      }
    })
    expect(italicMediaRules).toEqual([])

    for (const className of [
      'media-tag-more',
      'stat-item',
      'meta-item',
      'session-time',
      'last-read',
      'last-watched',
      'last-played',
      'media-badge',
    ]) {
      expect(declarationValue(roleRule(className), 'font-variant-numeric'), className)
        .toBe('tabular-nums')
    }
  })

  it('uses the same title and Tag roles in ordinary and aggregate-readonly card branches', () => {
    const resourceElements = collectElements(resourceTemplateRoot.children)
    const aggregateElements = collectElements(aggregateTemplateRoot.children)
    const title = resourceElements.find(node => hasClass(node, 'media-title'))
    expect(title, 'the resource-library title element').toBeDefined()
    expect(directiveExpression(title!, 'if')).toContain('card.scale >= 30')
    const aggregateTitle = aggregateElements.find(node => hasClass(node, 'media-title'))
    expect(aggregateTitle, 'the aggregate title element').toBeDefined()
    expect(directiveExpression(aggregateTitle!, 'if')).toBeUndefined()
    expect(roleRule('media-title').selector).toBe(mediaCardScopeAttribute + ' .media-title')

    const resourceTagGroups = resourceElements.filter(node => hasClass(node, 'media-tags'))
    const aggregateTagGroups = aggregateElements.filter(node => hasClass(node, 'media-tags'))
    const ordinaryTags = resourceTagGroups.find(node =>
      directiveExpression(node, 'if') === 'card.tags.length > 0 && card.scale >= 40')
    const aggregateTags = aggregateTagGroups.find(node =>
      directiveExpression(node, 'if') === 'card.tags.length > 0')
    expect(ordinaryTags, 'ordinary card Tag group').toBeDefined()
    expect(aggregateTags, 'aggregate-readonly Tag group').toBeDefined()

    const ordinaryChildren = collectElements(ordinaryTags!.children)
    const aggregateChildren = collectElements(aggregateTags!.children)
    expect(ordinaryChildren.filter(node => node.tag === 'fun-tag')).toHaveLength(2)
    expect(ordinaryChildren.some(node => hasClass(node, 'media-tag-clickable'))).toBe(true)
    expect(aggregateChildren.some(node => node.tag === 'fun-tag')).toBe(true)
    expect(aggregateChildren.some(node => hasClass(node, 'media-tag-clickable'))).toBe(true)
  })

  it('overrides the real FunTag root size within MediaCard scope, leaving fun-ui untouched', () => {
    const actionableSelectorRule = findRule(
      mediaCardCompiled.root,
      selector => selector.includes('.media-tag-clickable')
        && selector.includes('.fun-tag')
        && selector.includes(mediaCardScopeAttribute),
      'MediaCard actionable FunTag override',
    )
    const passiveSelectorRule = findRule(
      mediaCardCompiled.root,
      selector => selector.includes('.media-tags')
        && selector.includes('>')
        && selector.endsWith('.fun-tag')
        && selector.includes(mediaCardScopeAttribute),
      'MediaCard passive FunTag override',
    )
    const funTagRootRule = findRule(
      funTagCompiled.root,
      selector => selector === scopedClass('fun-tag', funTagScopeId),
      'real compiled FunTag root rule',
    )
    const funTagTextRule = findRule(
      funTagCompiled.root,
      selector => selector === scopedClass('fun-tag__text', funTagScopeId),
      'real compiled FunTag text rule',
    )
    expect(declarationValue(funTagRootRule, 'font-size')).toBe('var(--font-size-sm)')
    expect(funTagTextRule.nodes?.some(node => node.type === 'decl' && node.prop === 'font-size')).toBe(false)
    expect(resourceCardSource).toContain('<fun-tag')
    expect(aggregateCardSource).toContain('<fun-tag')
    expect(funTagSource).toContain('class="fun-tag__text"')

    for (const override of [actionableSelectorRule, passiveSelectorRule]) {
      const selector = override.selectors.find(item => item.includes('.fun-tag'))!
      expect(specificityClassAttributeCount(selector))
        .toBeGreaterThan(specificityClassAttributeCount(funTagRootRule.selector))
      expect(override.nodes?.some(node =>
        node.type === 'decl' && node.prop === 'font-size' && node.important)).toBe(false)
    }
  })
})

describe('material-independent resource caption sizing', () => {
  it('caps resource and aggregate titles at the same semantic size in both materials', () => {
    const rule = findRule(mediaCardCompiled.root, selector => selector.includes('.media-card--resource-library .media-info > .media-title'), 'shared resource title cap')
    expect(rule.selector).toContain('.media-card--aggregate-readonly')
    expect(rule.selector).not.toContain('data-surface-material')
    const size = declarationValue(rule, 'font-size')
    expect(normalizeCss(size)).toBe(
      'clamp(var(--font-size-base, 0.875rem), var(--font-size-card-title, 0.9375rem) * (0.3 + 0.7 * var(--card-scale, 1)), var(--font-size-card-title, 0.9375rem) * 1.12)',
    )
    expect(size.match(/var\(--card-scale, 1\)/g) ?? []).toHaveLength(1)
    expect(normalizeCss(mediaCardStylesSource)).toContain(
      'font-size: clamp(var(--font-size-base, 0.875rem), calc(var(--font-size-card-title, 0.9375rem) * (0.3 + 0.7 * var(--card-scale, 1))), calc(var(--font-size-card-title, 0.9375rem) * 1.12));',
    )
    const resourceMeta = findRule(
      mediaCardCompiled.root,
      selector => selector.includes('.media-card--resource-library:not(.media-card--aggregate-readonly) .resource-library-meta'),
      'resource-library metadata role',
    )
    expect(declarationValue(resourceMeta, 'font-size')).toBe('var(--font-size-sm)')
    expect(declarationValue(resourceMeta, 'font-weight')).toBe('400')
    expect(declarationValue(resourceMeta, 'color')).toBe('var(--text-tertiary)')
    expect(declarationValue(resourceMeta, 'flex-wrap')).toBe('nowrap')
    const materialCaptionFontRules: string[] = []
    surfaceMaterialCss.walkRules(rule => {
      const selector = rule.selector.replace(/["']/g, '')
      const targetsResourceCaption = selector.includes('.media-card--resource-library') || selector.includes('.media-card--aggregate-readonly')
      const targetsCaption = selector.includes('.media-info') || selector.includes('.media-title')
      const declaresFontSize = rule.nodes?.some(node => node.type === 'decl' && node.prop === 'font-size')
      if (selector.includes('data-surface-material') && targetsResourceCaption && targetsCaption && declaresFontSize) {
        materialCaptionFontRules.push(selector)
      }
    })
    expect(materialCaptionFontRules).toEqual([])
  })

  it('keeps Home caption typography and spacing independent of material and card zoom', () => {
    const home = compileScopedSfcStyle(readSource('components', 'home', 'HomeResourceCard.vue'), 'HomeResourceCard.vue', 'home-caption-parity')
    const title = findRule(home.root, selector => selector.startsWith('.home-resource-card__name['), 'Home title')
    expect(declarationValue(title, 'font-size')).toBe('var(--font-size-card-title)')
    const info = findRule(home.root, selector => selector.startsWith('.home-resource-card__info['), 'Home caption')
    expect(declarationValue(info, 'padding')).toBe('var(--spacing-sm) var(--spacing-md)')
  })
})
