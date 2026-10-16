import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse } from '@vue/compiler-sfc'
import postcss, { type Rule } from 'postcss'

const filename = resolve(process.cwd(), 'src/components/resource-library/ResourceLibraryFolderTree.vue')
const style = parse(readFileSync(filename, 'utf8'), { filename }).descriptor.styles[0]
const compiled = compileStyle({ filename, id: 'folder-narrow', source: style.content, preprocessLang: 'scss' })
const root = postcss.parse(compiled.code)
const row = '.resource-library-folder-tree__row:not(.resource-library-folder-tree__row--search)'
function declarations(selector: string, narrow: boolean): Record<string, string> {
  const matches: Rule[] = []
  root.walkRules(rule => {
    if (!rule.selectors.includes(selector)) return
    const isNarrow = rule.parent?.type === 'atrule' && rule.parent.name === 'container'
      && rule.parent.params === 'resource-folder-tree (max-width: 13rem)'
    if (isNarrow === narrow) matches.push(rule)
  })
  expect(matches.length, selector).toBeGreaterThan(0)
  return Object.fromEntries(matches.flatMap(rule => rule.nodes.filter(node => node.type === 'decl').map(node => [node.prop, node.value])))
}

describe('folder tree narrow-pane CSS contract (native layout requires separate acceptance)', () => {
  it('uses a named inline container so narrow sidebar width, not viewport width, selects the repair', () => {
    expect(compiled.errors).toEqual([])
    const container = declarations('.resource-library-folder-tree', false)
    expect(container['container-type']).toBe('inline-size')
    expect(container['container-name']).toBe('resource-folder-tree')
    expect(container['--tree-control-size']).toBe('2.75rem')
  })
  it('keeps 44px controls in a vertical rail and gives wrapping labels a separate track', () => {
    expect(declarations(row, true)['grid-template-columns']).toBe('var(--tree-control-size) minmax(0, 1fr)')
    expect(declarations(`${row} > .resource-library-folder-tree__chevron`, true)['grid-row']).toBe('1')
    expect(declarations(`${row} > .resource-library-folder-tree__window-btn`, true)).toMatchObject({ 'grid-column': '1', 'grid-row': '2', opacity: '1' })
    expect(declarations(`${row} > .resource-library-folder-tree__row-text`, true)).toMatchObject({ 'grid-column': '2', 'grid-row': '1/span 2' })
    expect(declarations(`${row} > .resource-library-folder-tree__row-icon`, true).display).toBe('none')
    expect(declarations('.resource-library-folder-tree__row-name', true)).toMatchObject({ 'white-space': 'normal', 'overflow-wrap': 'anywhere' })
  })
  it('retains the established wide tree and search layouts outside the narrow override', () => {
    expect(declarations('.resource-library-folder-tree__row', false)['grid-template-columns']).toBe('var(--tree-control-size) 1.25rem minmax(0, 1fr) var(--tree-control-size)')
    expect(declarations('.resource-library-folder-tree__row--search', false)['grid-template-columns']).toBe('var(--tree-control-size) minmax(0, 1fr)')
  })
})
