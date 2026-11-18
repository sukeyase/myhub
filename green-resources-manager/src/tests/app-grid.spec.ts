import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import AppGrid from '../components/common/AppGrid.vue'
import FunGrid from '../fun-ui/layout/Grid/FunGrid.vue'

describe('AppGrid through the legacy grid entry', () => {
  it('renders a single native grid, inherits attributes and respects the scale limits', async () => {
    expect(FunGrid).toBe(AppGrid)
    const wrapper = mount(FunGrid, {
      attrs: { class: 'is-dragging', 'data-grid-owner': 'folder' },
      props: {
        mode: 'auto-fit',
        baseWidth: 280,
        scale: 80,
        minScaledWidth: 100,
        maxScaledWidth: 260,
        gap: '16px',
        padding: '8px 0'
      },
      slots: { default: '<span>Folder item</span>' }
    })

    try {
      const grid = wrapper.element as HTMLDivElement
      expect(grid.tagName).toBe('DIV')
      expect(grid.children).toHaveLength(1)
      expect(grid.firstElementChild?.textContent).toBe('Folder item')
      expect(wrapper.classes()).toEqual(expect.arrayContaining(['fun-grid', 'fun-grid--auto-fit', 'fun-grid--responsive', 'is-dragging']))
      expect(grid.dataset.gridOwner).toBe('folder')
      expect(grid.style.gridTemplateColumns).toBe('repeat(auto-fit, minmax(224px, 1fr))')
      expect(grid.style.gap).toBe('16px')

      await wrapper.setProps({ scale: 25 })
      expect(grid.style.gridTemplateColumns).toBe('repeat(auto-fit, minmax(100px, 1fr))')
      await wrapper.setProps({ scale: 150, singleColumnOnMobile: false })
      expect(grid.style.gridTemplateColumns).toBe('repeat(auto-fit, minmax(260px, 1fr))')
      expect(wrapper.classes()).not.toContain('fun-grid--responsive')
    } finally {
      wrapper.unmount()
    }
  })

  it('updates between a shorthand and explicit row/column spacing without retaining stale values', async () => {
    const wrapper = mount(FunGrid, {
      props: { mode: 'fixed', columns: 2, gap: 16 }
    })

    try {
      const grid = wrapper.element as HTMLDivElement
      expect(grid.style.gridTemplateColumns).toBe('repeat(2, 1fr)')
      expect(grid.style.gap).toBe('16px')

      await wrapper.setProps({ rowGap: 7, columnGap: '1rem' })
      expect(grid.style.rowGap).toBe('7px')
      expect(grid.style.columnGap).toBe('1rem')

      await wrapper.setProps({ rowGap: undefined, columnGap: undefined, gap: '24px' })
      expect(grid.style.gap).toBe('24px')
      expect(grid.style.cssText).not.toMatch(/7px|1rem/)
    } finally {
      wrapper.unmount()
    }
  })
})
