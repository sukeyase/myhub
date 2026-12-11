import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { defineComponent, h } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ResourceLibraryFolderTree from '../../components/resource-library/ResourceLibraryFolderTree.vue'
import Toolbar from '../../components/Toolbar.vue'
import FilterSidebar from '../../components/FilterSidebar.vue'
import { createResourceFilterPresentation } from '../../components/resource-library/resourceFilterPresentation'
import type { ResourceFolderData } from '../../types/ResourceFolder'
import type { ResourceFolderTreeRow } from '../../composables/useResourceLibraryFolderTree'

const AppIconStub = defineComponent({
  name: 'AppIcon',
  props: { name: { type: String, default: '' } },
  setup(props) {
    return () => h('span', { 'data-icon': props.name, 'aria-hidden': 'true' })
  },
})

const FunButtonStub = defineComponent({
  name: 'FunButton',
  props: { type: { type: String, default: '' } },
  emits: ['click'],
  setup(_, { emit, slots }) {
    return () => h('button', { type: 'button', onClick: () => emit('click') }, slots.default?.())
  },
})

const LayoutControlStub = defineComponent({
  name: 'LayoutControl',
  setup() {
    return () => h('div', { 'data-layout-control': 'true' })
  },
})

const FunLoadingStub = defineComponent({
  name: 'FunLoading',
  setup() {
    return () => h('div', { 'data-loading': 'true' })
  },
})

const i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })
const mountedWrappers: VueWrapper<any>[] = []

afterEach(() => {
  for (const wrapper of mountedWrappers.splice(0)) wrapper.unmount()
})

function track<T extends VueWrapper<any>>(wrapper: T): T {
  mountedWrappers.push(wrapper)
  return wrapper
}

function folder(id: string, name: string, parentFolderId: string | null = null): ResourceFolderData {
  return {
    id,
    pageId: 'games',
    resourceType: 'game',
    name,
    description: '',
    tags: [],
    metadata: {},
    defaultOpenMode: 'expand',
    parentFolderId,
    createdAt: '',
    updatedAt: '',
  }
}

function treeRow(
  id: string,
  name: string,
  depth: number,
  options: Partial<ResourceFolderTreeRow> = {},
): ResourceFolderTreeRow {
  return {
    kind: 'folder',
    id,
    name,
    depth,
    parentFolderId: null,
    expanded: false,
    ...options,
  }
}

function mountTree(rows: ResourceFolderTreeRow[]) {
  return track(mount(ResourceLibraryFolderTree, {
    props: {
      rows,
      breadcrumb: [],
      searchActive: false,
      searchRows: [],
      searchLoading: false,
      searchTruncated: false,
      searchSkippedInvalid: 0,
      pageLabel: '游戏',
      ariaLabel: '文件夹树',
      treeLabel: '文件夹树',
    },
    global: {
      plugins: [i18n],
      stubs: { AppIcon: AppIconStub },
    },
  }))
}

describe('desktop rebuild: resource tree', () => {
  it('keeps real depth semantics while capping only visual indentation and exposing long names', () => {
    const longName = '这是一个很长的文件夹名称，用于确认操作区不会被挤出视图'
    const wrapper = mountTree([
      treeRow('root', '根目录', 0, { expanded: true, isCurrent: true, folder: folder('root', '根目录') }),
      treeRow('deep', longName, 9, { folder: folder('deep', longName, 'root') }),
    ])

    expect(wrapper.find('.grm-desktop-resource-tree').exists()).toBe(true)
    const rows = wrapper.findAll('[role="treeitem"]')
    expect(rows[0].classes()).toContain('resource-library-folder-tree__row--current')
    expect(rows[1].attributes('aria-level')).toBe('10')
    expect(rows[1].attributes('style')).toContain('--tree-depth: 9')
    expect(rows[1].attributes('style')).toContain('--tree-visual-depth: 3')
    expect(rows[1].attributes('title')).toBe(longName)
    expect(rows[1].find('.resource-library-folder-tree__row-text').exists()).toBe(true)
    expect(rows[1].find('.resource-library-folder-tree__chevron').exists()).toBe(true)
    expect(rows[1].find('.resource-library-folder-tree__window-btn').exists()).toBe(true)
  })

  it('keeps row, expand, and new-window actions isolated and preserves keyboard navigation', async () => {
    const wrapper = mountTree([
      treeRow('root', '根目录', 0, { folder: folder('root', '根目录') }),
    ])
    const tree = wrapper.find('[role="tree"]')
    const row = wrapper.find('[role="treeitem"]')

    await row.trigger('click')
    expect(wrapper.emitted('navigate')).toEqual([['root']])
    await row.find('.resource-library-folder-tree__chevron').trigger('click')
    expect(wrapper.emitted('toggle')).toEqual([['root']])
    await row.find('.resource-library-folder-tree__window-btn').trigger('click')
    expect(wrapper.emitted('open-window')).toEqual([['root']])
    expect(wrapper.emitted('navigate')).toHaveLength(1)

    await tree.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('navigate')).toHaveLength(2)
    await tree.trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.emitted('toggle')).toHaveLength(2)
  })

  it('keeps the tree row and action rhythm at 44px without clipping the current or focused rail', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/components/resource-library/ResourceLibraryFolderTree.vue'),
      'utf8',
    )

    expect(source).toContain('--tree-row-height: 2.75rem;')
    expect(source).toContain('--tree-control-size: 2.75rem;')
    expect(source).toContain('scrollbar-gutter: stable;')
    expect(source).toContain('border-inline-start: 0;')
    expect(source).toContain('box-shadow: inset 0.1875rem 0')
  })
})

describe('desktop rebuild: resource toolbar', () => {
  it('keeps search, sort, and multi-select events on the real Toolbar component', async () => {
    const wrapper = track(mount(Toolbar, {
      props: {
        items: [
          { type: 'search', action: 'search', placeholder: '搜索资源' },
          { type: 'multi-select' },
          { type: 'sort' },
        ],
        sortOptions: [
          { id: 'name-asc', label: '按名称升序' },
          { id: 'name-desc', label: '按名称降序' },
        ],
        searchQuery: '',
        sortBy: 'name-asc',
        pageType: 'games',
      },
      global: {
        stubs: {
          'fun-button': FunButtonStub,
          FunButton: FunButtonStub,
          AppIcon: AppIconStub,
          LayoutControl: LayoutControlStub,
        },
      },
    }))

    expect(wrapper.find('[role="toolbar"].grm-desktop-toolbar').exists()).toBe(true)
    expect(wrapper.find('.game-toolbar').exists()).toBe(false)
    expect(wrapper.find('.toolbar-left').exists()).toBe(false)
    expect(wrapper.find('.toolbar-right').exists()).toBe(false)
    expect(wrapper.find('.search-box').exists()).toBe(false)
    expect(wrapper.find('.search-input').exists()).toBe(false)
    expect(wrapper.find('.sort-select').exists()).toBe(false)
    const input = wrapper.find('.grm-desktop-toolbar__search-input')
    await input.setValue('alpha')
    expect(wrapper.emitted('update:searchQuery')).toEqual([['alpha']])
    expect(wrapper.emitted('search')).toHaveLength(1)

    const sort = wrapper.get('button.grm-desktop-toolbar__sort[role="combobox"]')
    expect(sort.classes()).toContain('fun-select--sm')
    await sort.trigger('click')
    expect(sort.attributes('aria-expanded')).toBe('true')
    await sort.trigger('keydown', { key: 'ArrowDown' })
    await sort.trigger('keydown', { key: 'Enter' })
    expect(sort.attributes('aria-expanded')).toBe('false')
    expect(wrapper.emitted('update:sortBy')).toEqual([['name-desc']])
    expect(wrapper.emitted('sort-changed')).toEqual([[{ pageType: 'games', sortBy: 'name-desc' }]])

    await wrapper.find('.grm-desktop-toolbar__action--multi-select').trigger('click')
    expect(wrapper.emitted('toggle-multi-select')).toHaveLength(1)
  })
})

describe('desktop rebuild: filter scroll owner', () => {
  it('keeps Tag lookup local, exposes keyboard-operable include/exclude actions, and retains collapsed groups', async () => {
    const wrapper = track(mount(FilterSidebar, {
      props: {
        filters: [
          { key: 'tags', title: '标签筛选', items: [{ name: '轻小说', count: 3 }], selected: [], excluded: [] },
          { key: 'platform', title: '平台筛选', items: [{ name: 'Windows', count: 4 }], selected: ['Windows'], excluded: [] },
        ],
        scopeKey: 'games',
        scopeLabel: '游戏',
        presentation: createResourceFilterPresentation({ isDisguiseModeEnabled: () => false }),
      },
      global: {
        stubs: {
          AppIcon: AppIconStub,
          FunLoading: FunLoadingStub,
        },
      },
    }))

    expect(wrapper.find('.grm-desktop-filter').exists()).toBe(true)
    expect(wrapper.findAll('.filter-section')).toHaveLength(2)
    expect(wrapper.findAll('.filter-item')).toHaveLength(2)
    expect(wrapper.findAll('.btn-clear-filter')).toHaveLength(1)
    expect(wrapper.find('.more-filter-groups').attributes('open')).toBeUndefined()

    const include = wrapper.find('.tag-filter-section .filter-item--include')
    expect(include.element.tagName.toLowerCase()).toBe('button')
    expect(include.attributes('type')).toBe('button')
    await include.trigger('click')
    expect(wrapper.emitted('filter-select')).toEqual([[{ filterKey: 'tags', itemName: '轻小说' }]])

    await wrapper.find('.tag-filter-section .filter-item-exclude').trigger('click')
    expect(wrapper.emitted('filter-exclude')).toEqual([[{ filterKey: 'tags', itemName: '轻小说' }]])
    await wrapper.find('.btn-clear-filter').trigger('click')
    expect(wrapper.emitted('filter-clear')).toEqual([['platform']])

    const search = wrapper.find<HTMLInputElement>('.tag-filter-search input')
    await search.setValue('not a tag')
    expect(wrapper.find('[data-testid="tag-filter-no-match"]').exists()).toBe(true)
    expect(wrapper.emitted('filter-select')).toHaveLength(1)
    expect(wrapper.emitted('filter-exclude')).toHaveLength(1)

    await wrapper.setProps({ scopeKey: 'novels' })
    expect(search.element.value).toBe('')
  })
})
