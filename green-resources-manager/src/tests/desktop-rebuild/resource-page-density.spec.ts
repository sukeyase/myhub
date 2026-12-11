import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ResourceFilterSummary from '../../components/resource-library/ResourceFilterSummary.vue'
import { createResourceFilterPresentation } from '../../components/resource-library/resourceFilterPresentation'

const wrappers: VueWrapper[] = []
const presentations: ReturnType<typeof createResourceFilterPresentation>[] = []
afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  presentations.splice(0).forEach(presentation => presentation.dispose())
})
function summary(selected: string[] = [], excluded: string[] = []) {
  const presentation = createResourceFilterPresentation({ initialScopeKey: 'images', isDisguiseModeEnabled: () => false })
  presentations.push(presentation)
  const wrapper = mount(ResourceFilterSummary, {
    props: { scopeKey: 'images', presentation, showTagOptions: true, collapsibleTagOptions: true,
      filters: [{ key: 'tags', title: 'Tags', items: [{ name: 'landscape', count: 2 }], selected, excluded }] },
    global: { stubs: { AppIcon: true } },
  })
  wrappers.push(wrapper)
  return wrapper
}

describe('Resource workspace compact controls', () => {
  it('marks only an empty selection as idle and retains its accessible section heading', () => {
    const wrapper = summary()
    expect(wrapper.classes()).toContain('resource-filter-summary--idle')
    expect(wrapper.find('#' + wrapper.attributes('aria-labelledby')).text()).toBeTruthy()
    expect(wrapper.find('[data-testid="resource-filter-summary-tags-toggle"]').attributes('aria-expanded')).toBe('false')
  })

  it('keeps the disclosure mounted and operable while selection changes', async () => {
    const wrapper = summary()
    const toggle = wrapper.get('[data-testid="resource-filter-summary-tags-toggle"]')
    await toggle.trigger('click')
    await wrapper.setProps({ filters: [{ key: 'tags', title: 'Tags', items: [{ name: 'landscape', count: 2 }], selected: ['landscape'], excluded: [] }] })
    expect(wrapper.classes()).not.toContain('resource-filter-summary--idle')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    await wrapper.get('[data-testid="filter-summary-remove-tags-include-0"]').trigger('click')
    expect(wrapper.emitted('filter-select')).toEqual([[{ filterKey: 'tags', itemName: 'landscape' }]])
    await wrapper.get('[data-testid="filter-summary-clear-tags"]').trigger('click')
    expect(wrapper.emitted('filter-clear')).toEqual([['tags']])
  })

  it('does not visually suppress excluded conditions or change their action', async () => {
    const wrapper = summary([], ['landscape'])
    expect(wrapper.classes()).not.toContain('resource-filter-summary--idle')
    await wrapper.get('[data-testid="filter-summary-remove-tags-exclude-0"]').trigger('click')
    expect(wrapper.emitted('filter-exclude')).toEqual([[{ filterKey: 'tags', itemName: 'landscape' }]])
  })

  it('allows active heading, clear and chips to share a wrapping row without hiding actions', async () => {
    const wrapper = summary(['landscape'], ['portrait'])
    expect(wrapper.get('.resource-filter-summary__heading h2').text()).toBeTruthy()
    expect(wrapper.get('[data-testid="filter-summary-clear-tags"]').isVisible()).toBe(true)
    expect(wrapper.findAll('.resource-filter-summary__remove')).toHaveLength(2)
    await wrapper.get('[data-testid="resource-filter-summary-tags-toggle"]').trigger('click')
    expect(wrapper.get('[data-testid="resource-filter-summary-tag-region"]').isVisible()).toBe(true)
    const source = readFileSync(resolve('src/components/MyhubResourceView.vue'), 'utf8')
    const style = readFileSync(resolve('src/components/myhub-resource-view/MyhubResourceView.scss'), 'utf8')
    expect(style).toMatch(/:deep\(\.resource-filter-summary:not\(\.resource-filter-summary--idle\)\)\s*\{[^}]*flex-direction: row;[^}]*flex-wrap: wrap;/)
    expect(style).toMatch(/:deep\(\.resource-filter-summary:not\(\.resource-filter-summary--idle\) \.resource-filter-summary__heading\)\s*\{[^}]*display: contents;/)
    expect(style).toMatch(/:deep\(\.resource-filter-summary:not\(\.resource-filter-summary--idle\) \.resource-filter-summary__tag-options\)\s*\{[^}]*flex: 1 0 100%;/)
  })

  it('keeps scope and filters in one wrapping row outside the scrolling collection', () => {
    const source = readFileSync(resolve('src/components/MyhubResourceView.vue'), 'utf8')
    const categories = source.slice(source.indexOf('<template #categories>'), source.indexOf('<BaseView'))
    expect(categories).toContain('class="grv-scope-controls"')
    expect(categories).toContain('v-if="showTypeCapsule"')
    expect(categories).toContain('<ResourceFilterSummary')
    expect(source.match(/<ResourceFilterSummary\b/g)).toHaveLength(1)
    const style = readFileSync(resolve('src/components/myhub-resource-view/MyhubResourceView.scss'), 'utf8')
    expect(style).toMatch(/\.grv-scope-controls\s*\{[^}]*flex-wrap: wrap;/)
    const toolbar = readFileSync(resolve('src/components/Toolbar.vue'), 'utf8')
    expect(toolbar).toMatch(/\.grm-desktop-toolbar__grid\s*\{[^}]*display: flex;[^}]*flex-wrap: nowrap;/)
    expect(toolbar).toMatch(/\.grm-desktop-toolbar__group--search\s*\{[^}]*flex: 1 1 180px;/)
    expect(style).not.toContain('.grm-desktop-toolbar__grid')
    expect(style).toContain('clip-path: inset(50%)')
    expect(style).not.toMatch(/:deep\(\.grm-desktop-toolbar[^)]*\)\s*\{[^}]*display: none/)
  })
})
