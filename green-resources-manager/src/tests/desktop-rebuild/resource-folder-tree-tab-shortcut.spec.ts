import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { describe, expect, it } from 'vitest'
import ResourceLibraryFolderTree from '../../components/resource-library/ResourceLibraryFolderTree.vue'
import i18n from '../../locales'
import type { FolderBreadcrumbSegment, FolderTreeSearchRow, ResourceFolderTreeRow } from '../../composables/useResourceLibraryFolderTree'
import type { ResourceFolderData } from '../../types/ResourceFolder'

const AppIconStub = defineComponent({
  name: 'AppIcon',
  props: {
    name: { type: String, default: '' },
    decorative: { type: Boolean, default: false },
    size: { type: [String, Number], default: '16' },
  },
  setup(props) {
    return () => h('span', { 'data-icon': props.name, 'aria-hidden': 'true' })
  },
})

interface TreeProps {
  rows: ResourceFolderTreeRow[]
  breadcrumb: FolderBreadcrumbSegment[]
  searchActive: boolean
  searchRows: FolderTreeSearchRow[]
  searchLoading: boolean
  searchTruncated: boolean
  searchSkippedInvalid: number
  pageLabel: string
  ariaLabel: string
  treeLabel: string
}

type ResourceFolderTreeBusinessEvents = Record<
  'toggle' | 'navigate' | 'search' | 'open-window' | 'open-tab' | 'contextmenu' | 'search-hit-click',
  unknown[][]
>

function makeProps(overrides: Partial<TreeProps> = {}): TreeProps {
  return {
    rows: [],
    breadcrumb: [],
    searchActive: false,
    searchRows: [],
    searchLoading: false,
    searchTruncated: false,
    searchSkippedInvalid: 0,
    pageLabel: '游戏',
    ariaLabel: '文件夹树',
    treeLabel: '文件夹树',
    ...overrides,
  }
}

function folderData(id: string, name: string): ResourceFolderData {
  return {
    id,
    pageId: 'games',
    resourceType: 'game',
    name,
    description: '',
    tags: [],
    metadata: {},
    defaultOpenMode: 'expand',
    parentFolderId: null,
    createdAt: '2026-10-02T00:00:00.000Z',
    updatedAt: '2026-10-02T00:00:00.000Z',
  }
}

function folderRow(id: string, name: string, overrides: Partial<ResourceFolderTreeRow> = {}): ResourceFolderTreeRow {
  return {
    kind: 'folder',
    id,
    name,
    depth: 0,
    parentFolderId: null,
    folder: folderData(id, name),
    ...overrides,
  }
}

function resourceRow(id: string): ResourceFolderTreeRow {
  return {
    kind: 'resource',
    id,
    name: '资源 ' + id,
    depth: 1,
    parentFolderId: 'folder-first',
    resource: { id, name: '资源 ' + id },
  }
}

function folderSearchRow(id: string): FolderTreeSearchRow {
  const folder = folderData(id, '搜索 ' + id)
  return {
    kind: 'folder',
    id,
    name: folder.name,
    path: [],
    ancestors: [],
    raw: folder,
  }
}

async function withMountedTree(
  props: TreeProps,
  run: (wrapper: VueWrapper<any>) => Promise<void>,
): Promise<void> {
  const previousLocale = i18n.global.locale.value
  const host = document.createElement('div')
  let wrapper: VueWrapper<any> | null = null

  try {
    i18n.global.locale.value = 'zh-CN'
    document.body.append(host)
    wrapper = mount(ResourceLibraryFolderTree, {
      props,
      attachTo: host,
      global: { stubs: { AppIcon: AppIconStub } },
    })
    await run(wrapper)
  } finally {
    try {
      wrapper?.unmount()
    } finally {
      host.remove()
      i18n.global.locale.value = previousLocale
    }
  }
}

function projectBusinessEvents(wrapper: VueWrapper<any>): ResourceFolderTreeBusinessEvents {
  return {
    toggle: wrapper.emitted('toggle') ?? [],
    navigate: wrapper.emitted('navigate') ?? [],
    search: wrapper.emitted('search') ?? [],
    'open-window': wrapper.emitted('open-window') ?? [],
    'open-tab': wrapper.emitted('open-tab') ?? [],
    contextmenu: wrapper.emitted('contextmenu') ?? [],
    'search-hit-click': wrapper.emitted('search-hit-click') ?? [],
  }
}

function dispatchKeydown(target: EventTarget, key: string, overrides: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...overrides,
  })
  target.dispatchEvent(event)
  return event
}

function dispatchCtrlEnter(target: EventTarget, overrides: KeyboardEventInit = {}): KeyboardEvent {
  return dispatchKeydown(target, 'Enter', { ctrlKey: true, ...overrides })
}

describe('ResourceLibraryFolderTree Ctrl+Enter public contract', () => {
  it('opens the actually focused folder row once and emits no other tree action', async () => {
    await withMountedTree(makeProps({
      rows: [
        folderRow('folder-first', '第一个文件夹'),
        folderRow('folder-second', '第二个文件夹'),
      ],
    }), async (wrapper) => {
      const rows = wrapper.findAll<HTMLElement>('[role="treeitem"]')
      const secondRow = rows[1]
      secondRow.element.focus()

      expect(document.activeElement).toBe(secondRow.element)
      const firstKeydown = dispatchCtrlEnter(secondRow.element)
      const repeatedKeydown = dispatchCtrlEnter(secondRow.element, { repeat: true })

      expect(firstKeydown.defaultPrevented).toBe(true)
      expect(firstKeydown.cancelBubble).toBe(true)
      expect(repeatedKeydown.defaultPrevented).toBe(true)
      expect(projectBusinessEvents(wrapper)).toEqual({
        toggle: [],
        navigate: [],
        search: [],
        'open-window': [],
        'open-tab': [['folder-second']],
        contextmenu: [],
        'search-hit-click': [],
      })
    })
  })

  it('uses the existing owned focus index when Ctrl+Enter targets the tree root', async () => {
    await withMountedTree(makeProps({
      rows: [
        folderRow('folder-first', '第一个文件夹'),
        folderRow('folder-second', '第二个文件夹'),
      ],
    }), async (wrapper) => {
      const tree = wrapper.find('[role="tree"]')
      dispatchKeydown(tree.element, 'ArrowDown')
      expect(document.activeElement).toBe(wrapper.findAll('[role="treeitem"]')[1].element)

      dispatchCtrlEnter(tree.element)

      expect(projectBusinessEvents(wrapper)).toEqual({
        toggle: [],
        navigate: [],
        search: [],
        'open-window': [],
        'open-tab': [['folder-second']],
        contextmenu: [],
        'search-hit-click': [],
      })
    })
  })

  it('keeps Enter navigation, other Enter modifiers, and the explicit window button independent', async () => {
    await withMountedTree(makeProps({
      rows: [folderRow('folder-first', '第一个文件夹')],
    }), async (wrapper) => {
      const tree = wrapper.find('[role="tree"]')
      const plainEnter = dispatchCtrlEnter(tree.element, { ctrlKey: false })
      const otherModifier = dispatchCtrlEnter(tree.element, { shiftKey: true })

      expect(plainEnter.defaultPrevented).toBe(true)
      expect(otherModifier.defaultPrevented).toBe(true)
      await wrapper.find('.resource-library-folder-tree__window-btn').trigger('click')

      expect(projectBusinessEvents(wrapper)).toEqual({
        toggle: [],
        navigate: [['folder-first'], ['folder-first']],
        search: [],
        'open-window': [['folder-first']],
        'open-tab': [],
        contextmenu: [],
        'search-hit-click': [],
      })
    })
  })

  it('does not fall back to a focused folder for a leaf, invalid folder row, or empty tree', async () => {
    const folderWithoutRecord = folderRow('folder-missing-record', '无真实对象')
    delete folderWithoutRecord.folder

    await withMountedTree(makeProps({
      rows: [
        folderRow('folder-first', '第一个文件夹'),
        resourceRow('resource-leaf'),
        folderWithoutRecord,
        folderRow('folder-empty-id', '空标识', { folder: folderData('', '空标识') }),
      ],
    }), async (wrapper) => {
      const rows = wrapper.findAll('[role="treeitem"]')
      dispatchCtrlEnter(rows[1].element)
      dispatchCtrlEnter(rows[2].element)
      dispatchCtrlEnter(rows[3].element)

      await wrapper.setProps({ rows: [] })
      dispatchCtrlEnter(wrapper.find('[role="tree"]').element)

      expect(projectBusinessEvents(wrapper)).toEqual({
        toggle: [],
        navigate: [],
        search: [],
        'open-window': [],
        'open-tab': [],
        contextmenu: [],
        'search-hit-click': [],
      })
    })
  })

  it('preserves the existing search-hit Enter path without opening a tab', async () => {
    const searchHit = folderSearchRow('search-hit')
    await withMountedTree(makeProps({
      rows: [folderRow('tree-folder', '树文件夹')],
      searchActive: true,
      searchRows: [searchHit],
    }), async (wrapper) => {
      const event = dispatchCtrlEnter(wrapper.find('[role="tree"]').element)

      expect(event.defaultPrevented).toBe(true)
      expect(projectBusinessEvents(wrapper)).toEqual({
        toggle: [],
        navigate: [],
        search: [],
        'open-window': [],
        'open-tab': [],
        contextmenu: [],
        'search-hit-click': [[searchHit]],
      })
    })
  })

  it('leaves native buttons, form controls, and contenteditable targets to their owners', async () => {
    await withMountedTree(makeProps({
      rows: [folderRow('folder-first', '第一个文件夹')],
    }), async (wrapper) => {
      const row = wrapper.find('[role="treeitem"]')
      const editable = document.createElement('div')
      editable.setAttribute('contenteditable', 'true')

      const targets: HTMLElement[] = [
        row.find<HTMLButtonElement>('.resource-library-folder-tree__chevron').element,
        row.find<HTMLButtonElement>('.resource-library-folder-tree__window-btn').element,
        document.createElement('input'),
        document.createElement('textarea'),
        document.createElement('select'),
        editable,
      ]
      for (const target of targets.slice(2)) row.element.append(target)

      const events = targets.map((target) => dispatchCtrlEnter(target))

      expect(events.every((event) => !event.defaultPrevented)).toBe(true)
      expect(projectBusinessEvents(wrapper)).toEqual({
        toggle: [],
        navigate: [],
        search: [],
        'open-window': [],
        'open-tab': [],
        contextmenu: [],
        'search-hit-click': [],
      })
    })
  })
})
