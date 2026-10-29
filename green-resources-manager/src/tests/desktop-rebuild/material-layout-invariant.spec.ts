import { compile as compileSass } from 'sass'
import postcss from 'postcss'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const srcRoot = resolve(process.cwd(), 'src')

const materialStylePaths = [
  'styles/components/frosted-chrome.scss',
  'styles/components/surface-material.scss',
  'styles/components/frosted-settings-category.scss',
] as const

type CompiledStyle = {
  relativePath: string
  root: postcss.Root
}

const compiledStyles: CompiledStyle[] = materialStylePaths.map(relativePath => {
  const filename = resolve(srcRoot, relativePath)
  const compiled = compileSass(filename)

  return {
    relativePath,
    root: postcss.parse(compiled.css, { from: filename }),
  }
})

type SelectorTarget = {
  subjectClass?: string
  subjectTag?: string
  ancestorClass?: string
  pseudoElement?: '::before' | '::after'
}

type LayoutCluster = {
  name: string
  targets: readonly SelectorTarget[]
  detector: {
    target: SelectorTarget
    property: string
    value: string
  }
}

const layoutClusters: readonly LayoutCluster[] = [
  {
    name: 'frame, navigation and page-header geometry',
    targets: [
      { subjectClass: 'grm-desktop-frame__workspace' },
      { subjectClass: 'grm-desktop-frame__main' },
      { subjectClass: 'grm-desktop-frame__main-surface' },
      { subjectClass: 'grm-desktop-frame__content-body' },
      { subjectClass: 'grm-desktop-frame__page-content' },
      { subjectClass: 'grm-desktop-frame__titlebar' },
      { subjectClass: 'grm-desktop-frame__header' },
      { subjectClass: 'grm-desktop-frame__navigation' },
      { subjectClass: 'grm-desktop-navigation-resizer' },
    ],
    detector: {
      target: { subjectClass: 'grm-desktop-navigation-resizer' },
      property: 'transform',
      value: 'translateX(2px)',
    },
  },
  {
    name: 'collection, Home, Recent, footer and resource-panel geometry',
    targets: [
      { subjectClass: 'resource-library-collection' },
      { subjectClass: 'home-gallery' },
      { subjectClass: 'home-gallery--with-packages' },
      { subjectClass: 'home-type-chips' },
      { subjectClass: 'grm-desktop-home-recent-section' },
      { subjectClass: 'resources-grid' },
      { subjectClass: 'fun-pagination' },
      { subjectClass: 'resource-context-panel' },
    ],
    detector: {
      target: { subjectClass: 'resource-context-panel' },
      property: 'border',
      value: '0',
    },
  },
  {
    name: 'resource caption font and spacing',
    targets: [
      { subjectClass: 'media-info' },
      { subjectClass: 'media-title' },
      { subjectClass: 'home-resource-card__info' },
    ],
    detector: {
      target: { subjectClass: 'media-info' },
      property: 'font-size',
      value: '16px',
    },
  },
  {
    name: 'category, folder navigation and settings-row geometry',
    targets: [
      { subjectClass: 'category-section' },
      { subjectClass: 'category-center-workspace__guide' },
      { subjectTag: 'svg', ancestorClass: 'category-center-workspace__guide' },
      { subjectClass: 'grm-desktop-folder-window-page__root-nav' },
      { subjectClass: 'grm-desktop-folder-breadcrumb' },
      { subjectClass: 'grm-desktop-folder-breadcrumb__item' },
      { subjectClass: 'setting-item' },
      { subjectClass: 'grm-desktop-general-settings__row' },
    ],
    detector: {
      target: { subjectClass: 'grm-desktop-general-settings__row' },
      property: 'border-block-end',
      value: '1px solid currentColor',
    },
  },
]

const geometryProperties = new Set([
  'width',
  'min-width',
  'max-width',
  'inline-size',
  'min-inline-size',
  'max-inline-size',
  'height',
  'min-height',
  'max-height',
  'block-size',
  'min-block-size',
  'max-block-size',
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'margin-block',
  'margin-block-start',
  'margin-block-end',
  'margin-inline',
  'margin-inline-start',
  'margin-inline-end',
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'padding-block',
  'padding-block-start',
  'padding-block-end',
  'padding-inline',
  'padding-inline-start',
  'padding-inline-end',
  'gap',
  'row-gap',
  'column-gap',
  'display',
  'flex',
  'flex-basis',
  'flex-direction',
  'flex-flow',
  'flex-grow',
  'flex-shrink',
  'flex-wrap',
  'grid',
  'grid-area',
  'grid-auto-columns',
  'grid-auto-flow',
  'grid-auto-rows',
  'grid-column',
  'grid-row',
  'grid-template',
  'grid-template-areas',
  'grid-template-columns',
  'grid-template-rows',
  'align-content',
  'align-items',
  'align-self',
  'justify-content',
  'justify-items',
  'justify-self',
  'place-content',
  'place-items',
  'place-self',
  'order',
  'font',
  'font-size',
  'line-height',
  'border',
  'border-top',
  'border-right',
  'border-bottom',
  'border-left',
  'border-block',
  'border-block-start',
  'border-block-end',
  'border-inline',
  'border-inline-start',
  'border-inline-end',
  'border-width',
  'border-top-width',
  'border-right-width',
  'border-bottom-width',
  'border-left-width',
  'border-block-width',
  'border-block-start-width',
  'border-block-end-width',
  'border-inline-width',
  'border-inline-start-width',
  'border-inline-end-width',
  'border-style',
  'border-top-style',
  'border-right-style',
  'border-bottom-style',
  'border-left-style',
  'border-block-style',
  'border-block-start-style',
  'border-block-end-style',
  'border-inline-style',
  'border-inline-start-style',
  'border-inline-end-style',
  'box-sizing',
  'position',
  'inset',
  'inset-block',
  'inset-block-start',
  'inset-block-end',
  'inset-inline',
  'inset-inline-start',
  'inset-inline-end',
  'top',
  'right',
  'bottom',
  'left',
  'transform',
  'overflow',
  'overflow-x',
  'overflow-y',
  'aspect-ratio',
])

function isFrostedSelector(selector: string): boolean {
  return /\[data-surface-material\s*=\s*(?:"frosted"|'frosted'|frosted)\s*\]/i.test(selector)
}

function selectorHasClass(selector: string, className: string): boolean {
  return new RegExp('(^|[^\\w-])\\.' + className + '(?=$|[^\\w-])').test(selector)
}

function rightmostCompoundSelector(selector: string): string {
  const compounds: string[] = []
  let current = ''
  let bracketDepth = 0
  let functionDepth = 0
  let quote = ''

  for (let index = 0; index < selector.length; index += 1) {
    const character = selector[index]!

    if (quote !== '') {
      current += character
      if (character === '\\' && index + 1 < selector.length) {
        current += selector[index + 1]!
        index += 1
      } else if (character === quote) {
        quote = ''
      }
      continue
    }

    if (character === '"' || character === "'") {
      quote = character
      current += character
      continue
    }

    if (character === '[') bracketDepth += 1
    if (character === ']') bracketDepth = Math.max(0, bracketDepth - 1)
    if (character === '(') functionDepth += 1
    if (character === ')') functionDepth = Math.max(0, functionDepth - 1)

    const atTopLevel = bracketDepth === 0 && functionDepth === 0
    const columnCombinator = character === '|' && selector[index + 1] === '|'
    const combinator = character === '>' || character === '+' || character === '~' || columnCombinator
    if (atTopLevel && (/\s/.test(character) || combinator)) {
      if (current.trim() !== '') compounds.push(current.trim())
      current = ''
      if (columnCombinator) index += 1
      continue
    }

    current += character
  }

  if (current.trim() !== '') compounds.push(current.trim())
  return compounds[compounds.length - 1] ?? ''
}

function subjectHasTag(subject: string, tagName: string): boolean {
  return new RegExp('(^|[^\\w-])' + tagName + '(?=$|[^\\w-])', 'i').test(subject)
}

function selectorMatchesTarget(selector: string, target: SelectorTarget): boolean {
  if (!isFrostedSelector(selector)) return false

  const subject = rightmostCompoundSelector(selector)
  const subjectMatchesClass = target.subjectClass === undefined
    || selectorHasClass(subject, target.subjectClass)
  const subjectMatchesTag = target.subjectTag === undefined
    || subjectHasTag(subject, target.subjectTag)
  const ancestorMatches = target.ancestorClass === undefined
    || selectorHasClass(selector, target.ancestorClass)
  const pseudoElementMatches = target.pseudoElement === undefined
    || subject.includes(target.pseudoElement)

  return subjectMatchesClass && subjectMatchesTag && ancestorMatches && pseudoElementMatches
}

function selectorForProbeTarget(target: SelectorTarget): string {
  const subject = [
    target.subjectTag,
    target.subjectClass ? '.' + target.subjectClass : '',
  ].filter(Boolean).join('') || '*'
  const ancestor = target.ancestorClass ? '.' + target.ancestorClass + ' ' : ''
  return ancestor + subject + (target.pseudoElement ?? '')
}

function selectorMatchesAnyTarget(selector: string, targets: readonly SelectorTarget[]): boolean {
  return targets.some(target => selectorMatchesTarget(selector, target))
}

function isGeometryProperty(property: string): boolean {
  const normalized = property.toLowerCase()
  return geometryProperties.has(normalized)
    || /^(?:min|max)-(?:width|height|inline-size|block-size)$/.test(normalized)
}

function hidesContent(property: string, value: string): boolean {
  const normalizedProperty = property.toLowerCase()
  const normalizedValue = value.trim().toLowerCase()

  if (normalizedProperty === 'opacity') {
    const numericValue = Number(normalizedValue)
    return normalizedValue !== '' && Number.isFinite(numericValue) && numericValue === 0
  }

  return (normalizedProperty === 'visibility' && ['hidden', 'collapse'].includes(normalizedValue))
    || (normalizedProperty === 'content-visibility' && normalizedValue === 'hidden')
    || (normalizedProperty === 'filter' && /opacity\(\s*0(?:\.0+)?\s*\)/.test(normalizedValue))
}

function declarationValues(rule: postcss.Rule, property: string): string[] {
  return (rule.nodes ?? [])
    .filter((node): node is postcss.Declaration => node.type === 'decl' && node.prop === property)
    .map(node => node.value)
}

function ruleHasProperties(rule: postcss.Rule, properties: readonly string[]): boolean {
  return properties.every(property => declarationValues(rule, property).length > 0)
}

function findRuleForSubject(
  style: CompiledStyle,
  target: SelectorTarget,
  requiredProperties: readonly string[],
): postcss.Rule {
  const matches: postcss.Rule[] = []
  style.root.walkRules(rule => {
    if (
      rule.selectors.some(selector => selectorMatchesTarget(selector, target))
      && ruleHasProperties(rule, requiredProperties)
    ) {
      matches.push(rule)
    }
  })
  const subjectName = target.subjectClass ?? target.subjectTag ?? 'unknown'
  expect(
    matches,
    style.relativePath + ' frosted subject ' + subjectName + ' with ' + requiredProperties.join(', '),
  ).toHaveLength(1)
  return matches[0]!
}

type MaterialRuleMatch = {
  style: CompiledStyle
  rule: postcss.Rule
  selector: string
}

function materialTargetRules(
  cluster: LayoutCluster,
  styles: readonly CompiledStyle[] = compiledStyles,
): MaterialRuleMatch[] {
  const matches: MaterialRuleMatch[] = []

  for (const style of styles) {
    style.root.walkRules(rule => {
      const selector = rule.selectors.find(candidate =>
        selectorMatchesAnyTarget(candidate, cluster.targets),
      )
      if (selector) matches.push({ style, rule, selector })
    })
  }

  return matches
}

function layoutViolations(
  cluster: LayoutCluster,
  styles: readonly CompiledStyle[] = compiledStyles,
): string[] {
  const violations: string[] = []

  for (const match of materialTargetRules(cluster, styles)) {
    for (const node of match.rule.nodes ?? []) {
      if (
        node.type !== 'decl'
        || (!isGeometryProperty(node.prop) && !hidesContent(node.prop, node.value))
      ) continue
      violations.push(
        match.style.relativePath
        + ' :: ' + match.selector
        + ' { ' + node.prop + ': ' + node.value + ' }',
      )
    }
  }

  return violations
}

describe('frosted material layout invariants', () => {
  it('keeps frame, navigation and page-header geometry independent of the material', () => {
    const cluster = layoutClusters[0]!
    const violations = layoutViolations(cluster)
    expect(
      violations,
      'frosted frame/header rules must not declare layout geometry:\n' + violations.join('\n'),
    ).toEqual([])
  })

  it('keeps collection, Home, Recent and footer sizing/grid independent of the material', () => {
    const cluster = layoutClusters[1]!
    const violations = layoutViolations(cluster)
    expect(
      violations,
      'frosted collection/Home/Recent/footer rules must not declare layout geometry:\n'
        + violations.join('\n'),
    ).toEqual([])
  })

  it('keeps resource caption font and spacing independent of the material', () => {
    const cluster = layoutClusters[2]!
    const violations = layoutViolations(cluster)
    expect(
      violations,
      'frosted resource-caption rules must not declare layout geometry:\n' + violations.join('\n'),
    ).toEqual([])
  })

  it('keeps category, folder navigation and settings-row geometry independent of the material', () => {
    const cluster = layoutClusters[3]!
    const violations = layoutViolations(cluster)
    expect(
      violations,
      'frosted category rules must not declare layout geometry:\n' + violations.join('\n'),
    ).toEqual([])
  })

  it('allows paint changes and keeps decorative positioning outside the content contract', () => {
    let compiledMaterialRuleCount = 0
    for (const style of compiledStyles) {
      style.root.walkRules(rule => {
        compiledMaterialRuleCount += rule.selectors.filter(isFrostedSelector).length
      })
    }
    expect(compiledMaterialRuleCount).toBeGreaterThan(0)

    const chrome = compiledStyles.find(style => style.relativePath.endsWith('frosted-chrome.scss'))!
    const workspace = findRuleForSubject(
      chrome,
      { subjectClass: 'grm-desktop-frame__workspace' },
      ['background'],
    )
    expect(declarationValues(workspace, 'background')).toContain('transparent')
    for (const property of [
      'color',
      'background',
      'background-color',
      'background-image',
      'opacity',
      'backdrop-filter',
      '-webkit-backdrop-filter',
      'outline',
      'box-shadow',
      'border-color',
      'border-radius',
    ]) {
      expect(isGeometryProperty(property), property + ' remains a paint-only property').toBe(false)
    }
    expect(hidesContent('opacity', '0')).toBe(true)
    expect(hidesContent('opacity', '0.3')).toBe(false)
    expect(hidesContent('visibility', 'hidden')).toBe(true)

    const wallpaper = findRuleForSubject(
      chrome,
      { subjectClass: 'grm-desktop-frame-host', pseudoElement: '::before' },
      ['position', 'opacity'],
    )
    const backgroundSuppression = findRuleForSubject(
      chrome,
      {
        subjectClass: 'grm-desktop-frame__page-content--has-background',
        pseudoElement: '::before',
      },
      ['display'],
    )
    expect(declarationValues(wallpaper, 'position')).toContain('fixed')
    expect(declarationValues(wallpaper, 'opacity')).toContain('0.3')
    expect(declarationValues(backgroundSuppression, 'display')).toContain('none')

    const layoutTargets = layoutClusters.flatMap(cluster => cluster.targets)
    for (const decorativeRule of [wallpaper, backgroundSuppression]) {
      expect(decorativeRule.selectors.some(selector =>
        selectorMatchesAnyTarget(selector, layoutTargets),
      )).toBe(false)
    }
  })

  it('detects cluster geometry and allows paint-only controls for quoted material selectors', () => {
    const materialSelectors = [
      ':root[data-surface-material=frosted]',
      ':root[data-surface-material="frosted"]',
      ":root[data-surface-material='frosted']",
    ]
    for (const cluster of layoutClusters) {
      const probeSubject = selectorForProbeTarget(cluster.detector.target)
      for (const materialSelector of materialSelectors) {
        const positiveStyle: CompiledStyle = {
          relativePath: 'detector-control-positive.css',
          root: postcss.parse(
            materialSelector + ' ' + probeSubject + ' { '
            + cluster.detector.property + ': ' + cluster.detector.value + '; }',
          ),
        }
        const positiveMatches = materialTargetRules(cluster, [positiveStyle])
        const positiveViolations = layoutViolations(cluster, [positiveStyle])
        expect(positiveMatches, cluster.name + ' positive selector control').toHaveLength(1)
        expect(positiveViolations).toHaveLength(1)
        expect(positiveViolations[0]).toContain(
          '{ ' + cluster.detector.property + ': ' + cluster.detector.value + ' }',
        )

        const negativeStyle: CompiledStyle = {
          relativePath: 'detector-control-paint.css',
          root: postcss.parse(
            materialSelector + ' ' + probeSubject + ' { color: rgb(1, 2, 3); '
            + 'background-color: rgba(1, 2, 3, 0.2); }',
          ),
        }
        expect(materialTargetRules(cluster, [negativeStyle]), cluster.name + ' paint selector control')
          .toHaveLength(1)
        expect(layoutViolations(cluster, [negativeStyle])).toEqual([])
      }
    }

    const decorationRoot = postcss.parse(
      ':root[data-surface-material=frosted] .probe-scene::before { position: fixed; }',
    )
    const decorationStyle: CompiledStyle = {
      relativePath: 'detector-control-decoration.css',
      root: decorationRoot,
    }
    expect(layoutClusters.some(cluster => materialTargetRules(cluster, [decorationStyle]).length > 0)).toBe(false)
  })
})
