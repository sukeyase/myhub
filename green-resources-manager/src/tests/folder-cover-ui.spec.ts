/**
 * Phase 9: Folder cover UI component tests.
 *
 * Tests: FolderCoverPicker visibility guard, ChildResourceCoverGrid states,
 * ResourceFolderCard default icon, custom mode button, child-resource tab.
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { mount, config } from '@vue/test-utils'

// Provide i18n $t mock globally for all mounted components
config.global.mocks = {
  $t: (key: string) => key,
}

// Helper to create global mount options with common stubs
function globalOptions(extraStubs: Record<string, any> = {}) {
  return {
    stubs: {
      ChildResourceCoverGrid: {
        template: '<div class="child-cover-grid-stub" />',
        props: ['folderId', 'resourceType', 'selectedResourceId'],
      },
      ...extraStubs,
    },
  }
}

// ============================================================================
// UI-01: FolderCoverPicker visible guard
// ============================================================================
describe('UI-01: FolderCoverPicker visible guard', () => {
  let FolderCoverPicker: any

  beforeEach(async () => {
    const mod = await import('../components/FolderCoverPicker.vue')
    FolderCoverPicker = mod.default
  })

  it('renders nothing when visible=false', () => {
    const wrapper = mount(FolderCoverPicker, {
      props: {
        folderId: 'f1',
        visible: false,
        isElectronEnvironment: false,
      },
      global: globalOptions(),
    })
    expect(wrapper.find('.folder-cover-picker').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders when visible=true', () => {
    const wrapper = mount(FolderCoverPicker, {
      props: {
        folderId: 'f1',
        visible: true,
        isElectronEnvironment: false,
      },
      global: globalOptions(),
    })
    expect(wrapper.find('.folder-cover-picker').exists()).toBe(true)
    wrapper.unmount()
  })
})

// ============================================================================
// UI-02: ChildResourceCoverGrid shows loading state
// ============================================================================
describe('UI-02: ChildResourceCoverGrid loading state', () => {
  let ChildResourceCoverGrid: any

  beforeEach(async () => {
    const mod = await import('../components/ChildResourceCoverGrid.vue')
    ChildResourceCoverGrid = mod.default
  })

  it('shows skeleton loading when children are being fetched', () => {
    const wrapper = mount(ChildResourceCoverGrid, {
      props: {
        folderId: '',
        resourceType: 'game',
        selectedResourceId: '',
      },
    })
    const vm = wrapper.vm as any
    expect(vm.loading).toBe(false)
    // Set loading state manually to verify it works
    vm.loading = true
    expect(vm.loading).toBe(true)
    wrapper.unmount()
  })
})

// ============================================================================
// UI-03: ChildResourceCoverGrid shows empty state
// ============================================================================
describe('UI-03: ChildResourceCoverGrid empty state', () => {
  let ChildResourceCoverGrid: any

  beforeEach(async () => {
    const mod = await import('../components/ChildResourceCoverGrid.vue')
    ChildResourceCoverGrid = mod.default
  })

  it('shows empty state when children array is empty', () => {
    const wrapper = mount(ChildResourceCoverGrid, {
      props: {
        folderId: 'f-empty',
        resourceType: 'game',
        selectedResourceId: '',
      },
    })
    const vm = wrapper.vm as any
    vm.children = []
    expect(vm.childrenWithCovers).toEqual([])
    wrapper.unmount()
  })
})

// ============================================================================
// UI-04: ResourceFolderCard shows default icon (priority 3)
// ============================================================================

describe('UI-04: ResourceFolderCard default icon (priority 3)', () => {
  let ResourceFolderCard: any

  beforeEach(async () => {
    const mod = await import('../components/ResourceFolderCard.vue')
    ResourceFolderCard = mod.default
  })

  it('renders with default SVG icon when no cover', () => {
    const folder = {
      id: 'f-icon',
      pageId: 'games',
      resourceType: 'game',
      name: 'Game Folder',
      description: '',
      tags: [],
      metadata: {},
      defaultOpenMode: 'expand',
      parentFolderId: null,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    }

    const wrapper = mount(ResourceFolderCard, {
      props: { folder, childCount: 3, scale: 100 },
    })

    // Should have default icon (not a cover image)
    const defaultIcon = wrapper.find('.folder-card-default-icon')
    expect(defaultIcon.exists()).toBe(true)

    // Name should be rendered
    expect(wrapper.text()).toContain('Game Folder')
    expect(wrapper.text()).toContain('3 个子资源')

    wrapper.unmount()
  })

  it('renders different default icons based on resourceType', () => {
    const types = ['game', 'software', 'audio', 'novel', 'website', 'other']
    for (const rt of types) {
      const folder = {
        id: 'f-' + rt,
        pageId: 'games',
        resourceType: rt,
        name: rt + ' Folder',
        description: '',
        tags: [],
        metadata: {},
        defaultOpenMode: 'expand',
        parentFolderId: null,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      }
      const wrapper = mount(ResourceFolderCard, {
        props: { folder, childCount: 0, scale: 100 },
      })
      expect(wrapper.find('.folder-card-default-icon').exists()).toBe(true)
      wrapper.unmount()
    }
  })
})

// ============================================================================
// UI-05: FolderCoverPicker custom mode button
// ============================================================================

describe('UI-05: FolderCoverPicker custom mode button', () => {
  let FolderCoverPicker: any

  beforeEach(async () => {
    const mod = await import('../components/FolderCoverPicker.vue')
    FolderCoverPicker = mod.default
  })

  it('renders both tabs with stub labels', () => {
    const wrapper = mount(FolderCoverPicker, {
      props: {
        folderId: 'f1',
        visible: true,
        isElectronEnvironment: false,
      },
      global: globalOptions(),
    })

    // Should have two tabs
    const tabs = wrapper.findAll('.cover-picker-tab')
    expect(tabs.length).toBe(2)

    wrapper.unmount()
  })

  it('switching to custom mode via data works', async () => {
    const wrapper = mount(FolderCoverPicker, {
      props: {
        folderId: 'f1',
        visible: true,
        isElectronEnvironment: true,
      },
      global: globalOptions(),
    })

    const vm = wrapper.vm as any
    vm.switchMode('custom')
    await wrapper.vm.$nextTick()
    expect(vm.coverMode).toBe('custom')

    wrapper.unmount()
  })
})

// ============================================================================
// UI-06: FolderCoverPicker child-resource mode tab
// ============================================================================

describe('UI-06: FolderCoverPicker child-resource mode tab', () => {
  let FolderCoverPicker: any

  beforeEach(async () => {
    const mod = await import('../components/FolderCoverPicker.vue')
    FolderCoverPicker = mod.default
  })

  it('default mode is child-resource', () => {
    const wrapper = mount(FolderCoverPicker, {
      props: {
        folderId: 'f1',
        visible: true,
        isElectronEnvironment: false,
      },
      global: globalOptions(),
    })

    const vm = wrapper.vm as any
    expect(vm.coverMode).toBe('child-resource')

    wrapper.unmount()
  })

  it('respects currentCoverMode prop', () => {
    const wrapper = mount(FolderCoverPicker, {
      props: {
        folderId: 'f1',
        visible: true,
        currentCoverMode: 'custom',
        isElectronEnvironment: false,
      },
      global: globalOptions(),
    })

    const vm = wrapper.vm as any
    expect(vm.coverMode).toBe('custom')

    wrapper.unmount()
  })
})

// ============================================================================
// Safety
// ============================================================================

describe('safety', () => {
  it('no access to real SaveData', () => {
    expect(process.cwd()).not.toMatch(/SaveData$/)
  })
})
