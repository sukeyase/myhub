import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import ResourceLibraryFolderTree from '../../components/resource-library/ResourceLibraryFolderTree.vue'
import type { ResourceFolderTreeRow } from '../../composables/useResourceLibraryFolderTree'

const AppIconStub = defineComponent({
  name: 'AppIcon',
  props: { name: { type: String, default: '' } },
  setup(props) {
    return () => h('span', { 'data-icon': props.name, 'aria-hidden': 'true' })
  },
})

const mountedWrappers: VueWrapper[] = []

afterEach(() => {
  for (const wrapper of mountedWrappers.splice(0)) wrapper.unmount()
})

interface MountTreeOptions {
  rows?: ResourceFolderTreeRow[]
  searchActive?: boolean
}

function row(id: string, name: string): ResourceFolderTreeRow {
  return {
    kind: 'folder',
    id,
    name,
    depth: 0,
    parentFolderId: null,
    expanded: false,
  }
}

function mountTree(options: MountTreeOptions = {}) {
  const wrapper = mount(ResourceLibraryFolderTree, {
    props: {
      rows: options.rows ?? [],
      breadcrumb: [],
      searchActive: options.searchActive ?? false,
      searchRows: [],
      searchLoading: false,
      searchTruncated: false,
      searchSkippedInvalid: 0,
      pageLabel: '游戏',
      ariaLabel: '文件夹树',
      treeLabel: '文件夹树',
    },
    global: { stubs: { AppIcon: AppIconStub } },
  })
  mountedWrappers.push(wrapper)
  return wrapper
}

describe('ResourceLibraryFolderTree shared search field', () => {
  it('keeps the legacy root and DOM hooks, input identity, and accessible labels', async () => {
    const wrapper = mountTree({ searchActive: true })

    expect(wrapper.find('.resource-library-folder-tree__search').exists()).toBe(true)
    expect(wrapper.find('.resource-library-folder-tree__search-label').exists()).toBe(true)

    const input = wrapper.find<HTMLInputElement>('.resource-library-folder-tree__search-input')
    expect(input.exists()).toBe(true)
    expect(input.attributes('id')).toBe('folder-tree-search-input')
    expect(input.attributes('type')).toBe('search')
    expect(input.attributes('placeholder')).toBeTruthy()
    expect(input.attributes('aria-label')).toBeTruthy()

    await input.setValue('游戏')
    const clear = wrapper.find<HTMLButtonElement>('button.resource-library-folder-tree__search-clear')
    expect(clear.exists()).toBe(true)
    expect(clear.attributes('aria-label')).toBeTruthy()
  })

  it('emits one current query per input and keeps native composition commit timing', async () => {
    const wrapper = mountTree({ searchActive: true })
    const input = wrapper.find<HTMLInputElement>('.resource-library-folder-tree__search-input')

    await input.setValue('原查询')
    expect(wrapper.emitted('search')).toEqual([['原查询']])

    await input.trigger('compositionstart')
    input.element.value = '原查询中文'
    await input.trigger('input')

    expect(input.element.value).toBe('原查询中文')
    expect(wrapper.emitted('search')).toEqual([['原查询'], ['原查询']])

    await input.trigger('compositionend')
    expect(input.element.value).toBe('原查询中文')
    expect(wrapper.emitted('search')).toEqual([['原查询'], ['原查询'], ['原查询中文']])
  })

  it('clears the local query once without changing tree rows or navigation state', async () => {
    const rows = [row('first', '第一个目录'), row('second', '第二个目录')]
    const wrapper = mountTree({ rows })
    const input = wrapper.find<HTMLInputElement>('.resource-library-folder-tree__search-input')

    await input.setValue('待清除')
    await wrapper.find<HTMLButtonElement>('button.resource-library-folder-tree__search-clear').trigger('click')

    expect(wrapper.emitted('search')).toEqual([['待清除'], ['']])
    expect(input.element.value).toBe('')
    expect(wrapper.findAll('[role="treeitem"]').map((item) => item.text())).toEqual(['第一个目录', '第二个目录'])
    expect(wrapper.emitted('navigate')).toBeUndefined()
    expect(wrapper.emitted('toggle')).toBeUndefined()
    expect(wrapper.emitted('open-window')).toBeUndefined()
  })

  it('resets its controlled input when the owner exits search mode', async () => {
    const wrapper = mountTree({ rows: [row('first', '第一个目录')], searchActive: true })
    const input = wrapper.find<HTMLInputElement>('.resource-library-folder-tree__search-input')

    await input.setValue('查询')
    await wrapper.setProps({ searchActive: false })

    expect(input.element.value).toBe('')
    expect(wrapper.find('.resource-library-folder-tree__search-status').exists()).toBe(false)
    expect(wrapper.findAll('[role="treeitem"]').map((item) => item.text())).toEqual(['第一个目录'])
  })

  it('does not route input keyboard navigation into tree rows', async () => {
    const wrapper = mountTree({ rows: [row('first', '第一个目录'), row('second', '第二个目录')] })
    const input = wrapper.find<HTMLInputElement>('.resource-library-folder-tree__search-input')

    await input.trigger('keydown', { key: 'ArrowDown' })

    expect(wrapper.findAll('[role="treeitem"]').map((item) => item.attributes('tabindex'))).toEqual(['0', '-1'])
    expect(wrapper.emitted('navigate')).toBeUndefined()
    expect(wrapper.emitted('toggle')).toBeUndefined()
    expect(wrapper.emitted('search-hit-click')).toBeUndefined()
  })
})
