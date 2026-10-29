import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import HomeWorkspaceShell from '../components/home/HomeWorkspaceShell.vue'
import AdaptiveWorkspaceShell from '../components/ui-shell/AdaptiveWorkspaceShell.vue'
import i18n from '../locales'

afterEach(() => vi.restoreAllMocks())

describe('native workspace space allocation', () => {
  it('fixed-width shells report their host size without enabling drag handles', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900)
    const wrapper = mount(AdaptiveWorkspaceShell, {
      props: { leftOpen: false, rightOpen: false },
      slots: { main: '<div>collection</div>', right: '<div>details</div>' },
    })
    expect(wrapper.emitted('update:host-width')?.[0]).toEqual([900])
    expect(wrapper.find('.adaptive-workspace-shell__resize-handle').exists()).toBe(false)
    wrapper.unmount()
  })

  it('home details use the existing overlay and close rail under host pressure', async () => {
    const wrapper = mount(HomeWorkspaceShell, {
      props: { rightOpen: true, layoutPressure: true },
      global: { plugins: [i18n] },
    })
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').classes())
      .toContain('adaptive-workspace-shell__panel--overlay')
    expect(wrapper.find('.adaptive-workspace-shell__toggle--right').attributes('hidden')).toBeDefined()
    const shell = wrapper.findComponent(AdaptiveWorkspaceShell)
    shell.vm.$emit('update:host-width', 700)
    expect(wrapper.emitted('update:host-width')?.slice(-1)[0]).toEqual([700])
    shell.vm.$emit('viewport-mode', 'tablet')
    expect(wrapper.emitted('viewport-mode')?.slice(-1)[0]).toEqual(['tablet'])
    shell.vm.$emit('update:rightOpen', false)
    expect(wrapper.emitted('update:rightOpen')?.slice(-1)[0]).toEqual([false])
    await wrapper.setProps({ layoutPressure: false })
    // Force desktop to remove dependency on the test runner's window default.
    expect(shell.props('resizable')).toBe(false)
    wrapper.unmount()
  })

  it('fixed-width overlays and scrims stay inside the workspace stacking context', () => {
    const source = readFileSync(resolve('src/components/ui-shell/AdaptiveWorkspaceShell.vue'), 'utf8').replace(/\r\n?/g, '\n')
    expect(source).toMatch(/:not\(\[data-resizable\]\) > \.adaptive-workspace-shell__backdrop\s*\{\s*position: absolute/)
    expect(source).toMatch(/:not\(\[data-resizable\]\) > \.adaptive-workspace-shell__panel--overlay\s*\{\s*position: absolute/)
    expect(source).toContain('position: absolute;\n  grid-area: auto;\n  max-width: calc(100% - 2rem)')
  })

  it('wraps the context rating label as a unit without shrinking stars or changing global rating controls', () => {
    const source = readFileSync(resolve('src/components/resource-library/ResourceLibraryContextContent.vue'), 'utf8')
    expect(source).toMatch(/\.resource-library-context :deep\(\.detail-rating \.fun-rate__stars\)\s*\{\s*flex-wrap: wrap/)
    expect(source).toMatch(/\.resource-library-context :deep\(\.detail-rating \.fun-rate__star\)\s*\{\s*flex: 0 0 auto/)
    expect(source).toMatch(/\.resource-library-context :deep\(\.detail-rating \.fun-rate__text\)\s*\{\s*flex: 0 0 auto;\s*white-space: nowrap/)
    const globalRate = readFileSync(resolve('src/fun-ui/data-input/Rate/FunRate.vue'), 'utf8')
    expect(globalRate).toContain('decorative size="20"')
    expect(globalRate).not.toContain('flex-wrap: wrap')
  })

  it('home uses its existing panel owner for geometry, not another state store', () => {
    const source = readFileSync(resolve('src/pages/HomeView.vue'), 'utf8')
    expect(source).toContain(':layout-pressure="workspacePanels.layoutPressure.value"')
    expect(source).toContain('@update:host-width="workspacePanels.setHostWidth($event)"')
    expect(source).toContain('@viewport-mode="workspacePanels.setViewportMode($event)"')
  })

  it('compact favorite styling is scoped to the two empty branches only', () => {
    const source = readFileSync(resolve('src/components/home/HomeFavoriteGrid.vue'), 'utf8')
    expect(source.match(/class="home-favorite-grid__empty"/g)).toHaveLength(2)
    expect(source).toMatch(/v-else-if="rawItems.length === 0"\s+class="home-favorite-grid__empty"/)
    expect(source).toMatch(/v-else-if="hasTypeFilter && visibleEntries.length === 0"\s+class="home-favorite-grid__empty"/)
    expect(source).toContain('.home-favorite-grid__empty :deep(.app-state-block__illustration)')
    expect(source).toContain('width: 48px;')
  })
})
