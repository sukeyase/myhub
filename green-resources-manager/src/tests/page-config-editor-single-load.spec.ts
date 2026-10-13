import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'

const pageConfigLoaderFixture = vi.hoisted(() => ({
  getFileNameByPageId: vi.fn((pageId: string) => `${pageId}.json`),
  loadConfigs: vi.fn(async () => undefined),
}))

const alertServiceFixture = vi.hoisted(() => ({
  error: vi.fn(async () => undefined),
  success: vi.fn(async () => undefined),
}))

vi.mock('../configs/pages/PageConfigLoader', () => ({
  pageConfigLoader: pageConfigLoaderFixture,
  default: pageConfigLoaderFixture,
}))

vi.mock('../utils/AlertService.ts', () => ({
  default: alertServiceFixture,
}))

import AppIcon from '../components/common/AppIcon.vue'
import PageConfigEditor from '../components/PageConfigEditor.vue'
import FunInput from '../fun-ui/basic/Input/FunInput.vue'
import FunSelect from '../fun-ui/data-input/Select/FunSelect.vue'
import i18n from '../locales'

type PageConfigFixture = {
  id: string
  name: string
  icon: string
  description: string
  defaultPageSize: number
  displayLayoutConfig: { minWidth: number; maxWidth: number }
  emptyStateConfig: {
    icon: string
    title: string
    description: string
    buttonText: string
    buttonAction: string
  }
  dialogConfig: Record<string, unknown>
  sortOptions: Array<{ id: string; label: string; field: string; order: string }>
  [key: string]: unknown
}

const configsByPath = new Map<string, PageConfigFixture>()

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function createPageConfig(pageId: string): PageConfigFixture {
  return {
    id: pageId,
    name: `${pageId} page`,
    icon: 'game',
    description: `${pageId} description`,
    defaultPageSize: 24,
    displayLayoutConfig: { minWidth: 180, maxWidth: 420 },
    emptyStateConfig: {
      icon: 'folder',
      title: `${pageId} empty`,
      description: `${pageId} empty description`,
      buttonText: 'Add item',
      buttonAction: 'showAddDialog',
    },
    dialogConfig: {
      addTitle: `Add ${pageId}`,
      editTitle: `Edit ${pageId}`,
      addButtonText: 'Add',
      editButtonText: 'Save',
      enableEngineAutoDetect: true,
      enableScreenshotCover: false,
      extensionDialogFlag: `${pageId}-dialog-extension`,
    },
    sortOptions: [{ id: `${pageId}-name`, label: 'By name', field: 'name', order: 'asc' }],
    extensionMetadata: { owner: 'owned-memory-fixture', pageId },
  }
}

const electronApiFixture = {
  readJsonFile: vi.fn(async (path: string) => {
    const data = configsByPath.get(path)
    return data
      ? { success: true, data: clone(data) }
      : { success: false, error: `No owned fixture for ${path}` }
  }),
  writeJsonFile: vi.fn(async (_path: string, _data: unknown) => ({ success: true })),
}

let wrapper: VueWrapper | undefined
let originalElectronApiDescriptor: PropertyDescriptor | undefined

function mountEditor(pageId = 'games') {
  wrapper = mount(PageConfigEditor, {
    props: { visible: false, pageId },
    global: {
      plugins: [i18n],
      components: { FunInput, FunSelect },
    },
  })
  return wrapper
}

async function settleLoad() {
  await flushPromises()
  await nextTick()
}

function pageNameInput(currentWrapper: VueWrapper) {
  return currentWrapper.find('input[placeholder="例如：我的收藏"]')
}

beforeEach(() => {
  vi.clearAllMocks()
  configsByPath.clear()
  configsByPath.set('configs/pages/games.json', createPageConfig('games'))
  configsByPath.set('configs/pages/novels.json', createPageConfig('novels'))
  pageConfigLoaderFixture.getFileNameByPageId.mockImplementation((pageId: string) => `${pageId}.json`)
  electronApiFixture.writeJsonFile.mockResolvedValue({ success: true })

  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  if (originalElectronApiDescriptor && !originalElectronApiDescriptor.configurable) {
    throw new Error('Cannot safely replace a non-configurable electronAPI fixture')
  }
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: electronApiFixture,
  })
})

afterEach(async () => {
  wrapper?.unmount()
  wrapper = undefined
  await flushPromises()

  if (originalElectronApiDescriptor) {
    Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
  } else {
    Reflect.deleteProperty(window, 'electronAPI')
  }
  originalElectronApiDescriptor = undefined
  vi.restoreAllMocks()
})

describe('PageConfigEditor visible-load behavior', () => {
  it('loads the selected page once when visible changes from false to true', async () => {
    const currentWrapper = mountEditor('games')

    expect(electronApiFixture.readJsonFile).not.toHaveBeenCalled()
    await currentWrapper.setProps({ visible: true })
    await settleLoad()

    expect(electronApiFixture.readJsonFile).toHaveBeenCalledTimes(1)
    expect(electronApiFixture.readJsonFile).toHaveBeenCalledWith('configs/pages/games.json')
    expect(pageNameInput(currentWrapper).element).toHaveProperty('value', 'games page')
    expect(currentWrapper.findComponent(FunInput).exists()).toBe(true)
    expect(currentWrapper.findComponent(FunSelect).exists()).toBe(true)
    expect(currentWrapper.findComponent(AppIcon).exists()).toBe(true)
  })

  it('performs one fresh read on each close and reopen cycle', async () => {
    const currentWrapper = mountEditor('games')

    await currentWrapper.setProps({ visible: true })
    await settleLoad()
    expect(electronApiFixture.readJsonFile).toHaveBeenCalledTimes(1)

    await currentWrapper.setProps({ visible: false })
    await nextTick()
    electronApiFixture.readJsonFile.mockClear()

    await currentWrapper.setProps({ visible: true })
    await settleLoad()

    expect(electronApiFixture.readJsonFile).toHaveBeenCalledTimes(1)
    expect(pageNameInput(currentWrapper).element).toHaveProperty('value', 'games page')
  })

  it('reads and displays the new page once when pageId changes while visible', async () => {
    const currentWrapper = mountEditor('games')
    await currentWrapper.setProps({ visible: true })
    await settleLoad()
    electronApiFixture.readJsonFile.mockClear()

    await currentWrapper.setProps({ pageId: 'novels' })
    await settleLoad()

    expect(electronApiFixture.readJsonFile).toHaveBeenCalledTimes(1)
    expect(electronApiFixture.readJsonFile).toHaveBeenCalledWith('configs/pages/novels.json')
    expect(pageNameInput(currentWrapper).element).toHaveProperty('value', 'novels page')
  })

  it('does not read or write when pageId changes while hidden', async () => {
    const currentWrapper = mountEditor('games')

    await currentWrapper.setProps({ pageId: 'novels' })
    await settleLoad()

    expect(electronApiFixture.readJsonFile).not.toHaveBeenCalled()
    expect(electronApiFixture.writeJsonFile).not.toHaveBeenCalled()
  })
})

describe('PageConfigEditor close and save behavior', () => {
  it('emits close for Cancel without writing configuration', async () => {
    const currentWrapper = mountEditor('games')
    await currentWrapper.setProps({ visible: true })
    await settleLoad()

    await currentWrapper.find('button[data-action="page-config-cancel"]').trigger('click')

    expect(currentWrapper.emitted('close')).toHaveLength(1)
    expect(currentWrapper.emitted('save')).toBeUndefined()
    expect(electronApiFixture.writeJsonFile).not.toHaveBeenCalled()
  })

  it('emits close for the header close control without writing configuration', async () => {
    const currentWrapper = mountEditor('games')
    await currentWrapper.setProps({ visible: true })
    await settleLoad()

    await currentWrapper.find('button[data-action="page-config-close"]').trigger('click')

    expect(currentWrapper.emitted('close')).toHaveLength(1)
    expect(currentWrapper.emitted('save')).toBeUndefined()
    expect(electronApiFixture.writeJsonFile).not.toHaveBeenCalled()
  })

  it('reads before saving and preserves unknown configuration and dialog flags', async () => {
    const currentWrapper = mountEditor('games')
    await currentWrapper.setProps({ visible: true })
    await settleLoad()
    await pageNameInput(currentWrapper).setValue('renamed games')

    await currentWrapper.find('button[data-action="page-config-save"]').trigger('click')
    await settleLoad()

    expect(electronApiFixture.readJsonFile).toHaveBeenCalledTimes(1)
    expect(electronApiFixture.writeJsonFile).toHaveBeenCalledTimes(1)
    expect(electronApiFixture.readJsonFile.mock.invocationCallOrder[0]).toBeLessThan(
      electronApiFixture.writeJsonFile.mock.invocationCallOrder[0],
    )
    const [writtenPath, writtenConfig] = electronApiFixture.writeJsonFile.mock.calls[0]
    expect(writtenPath).toBe('configs/pages/games.json')
    expect(writtenConfig).toMatchObject({
      name: 'renamed games',
      extensionMetadata: { owner: 'owned-memory-fixture', pageId: 'games' },
      dialogConfig: {
        enableEngineAutoDetect: true,
        enableScreenshotCover: false,
        extensionDialogFlag: 'games-dialog-extension',
      },
    })
    expect(currentWrapper.emitted('save')).toHaveLength(1)
    expect(alertServiceFixture.success).toHaveBeenCalledWith('保存成功', '提示')
  })

  it('does not emit save and shows an error when the write returns failure', async () => {
    const currentWrapper = mountEditor('games')
    await currentWrapper.setProps({ visible: true })
    await settleLoad()
    electronApiFixture.writeJsonFile.mockResolvedValue({ success: false })

    await currentWrapper.find('button[data-action="page-config-save"]').trigger('click')
    await settleLoad()

    expect(electronApiFixture.writeJsonFile).toHaveBeenCalledTimes(1)
    expect(currentWrapper.emitted('save')).toBeUndefined()
    expect(alertServiceFixture.error).toHaveBeenCalledWith('保存配置失败', '错误')
    expect(alertServiceFixture.success).not.toHaveBeenCalled()
  })

  it('does not emit save and shows an error when the write rejects', async () => {
    const currentWrapper = mountEditor('games')
    await currentWrapper.setProps({ visible: true })
    await settleLoad()
    electronApiFixture.writeJsonFile.mockRejectedValue(new Error('owned synthetic write failure'))

    await currentWrapper.find('button[data-action="page-config-save"]').trigger('click')
    await settleLoad()

    expect(electronApiFixture.writeJsonFile).toHaveBeenCalledTimes(1)
    expect(currentWrapper.emitted('save')).toBeUndefined()
    expect(alertServiceFixture.error).toHaveBeenCalledWith('保存配置失败', '错误')
    expect(alertServiceFixture.success).not.toHaveBeenCalled()
  })
})
