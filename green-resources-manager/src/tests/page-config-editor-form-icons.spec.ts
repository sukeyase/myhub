import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'

const pageConfigLoaderFixture = vi.hoisted(() => ({
  getFileNameByPageId: vi.fn((pageId: string) => pageId + '.json'),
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

import CategoryIconPicker from '../components/category/CategoryIconPicker.vue'
import PageConfigEditor from '../components/PageConfigEditor.vue'
import FunInput from '../fun-ui/basic/Input/FunInput.vue'
import FunSelect from '../fun-ui/data-input/Select/FunSelect.vue'
import i18n, { getCurrentLanguage, setLanguage } from '../locales'

type CategoryIconPickerWrapper = VueWrapper<InstanceType<typeof CategoryIconPicker>>

type SortOptionFixture = {
  id: string
  label: string
  field: string
  order: string
}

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
  sortOptions: SortOptionFixture[]
  [key: string]: unknown
}

type EditorAction =
  | 'page-config-save'
  | 'page-config-cancel'
  | 'page-config-close'
  | 'page-config-sort-add'

const configsByPath = new Map<string, PageConfigFixture>()

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function createPageConfig(pageId: string): PageConfigFixture {
  return {
    id: pageId,
    name: pageId + ' page',
    icon: 'game',
    description: pageId + ' description',
    defaultPageSize: 24,
    displayLayoutConfig: { minWidth: 180, maxWidth: 420 },
    emptyStateConfig: {
      icon: 'folder',
      title: pageId + ' empty',
      description: pageId + ' empty description',
      buttonText: 'Add item',
      buttonAction: 'showAddDialog',
    },
    dialogConfig: {
      addTitle: 'Add ' + pageId,
      editTitle: 'Edit ' + pageId,
      addButtonText: 'Add',
      editButtonText: 'Save',
      enableEngineAutoDetect: true,
      enableScreenshotCover: false,
      extensionDialogFlag: pageId + '-dialog-extension',
    },
    sortOptions: [
      { id: pageId + '-sort-name', label: 'By name', field: 'name', order: 'asc' },
      { id: pageId + '-sort-updated', label: 'Recently updated', field: 'updatedAt', order: 'desc' },
    ],
    extensionMetadata: { owner: 'owned-memory-fixture', pageId },
  }
}

const electronApiFixture = {
  readJsonFile: vi.fn(async (path: string) => {
    const data = configsByPath.get(path)
    return data
      ? { success: true, data: clone(data) }
      : { success: false, error: 'No owned fixture for ' + path }
  }),
  writeJsonFile: vi.fn(async (_path: string, _data: unknown) => ({ success: true })),
}

const mountedWrappers: VueWrapper[] = []
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let previousLocale = 'zh-CN'
let previousDocumentLanguage = ''
let previousSavedLanguage: string | null = null

function mountEditor(pageId = 'games'): VueWrapper {
  const wrapper = mount(PageConfigEditor, {
    props: { visible: false, pageId },
    global: {
      plugins: [i18n],
      components: { FunInput, FunSelect },
    },
  })
  mountedWrappers.push(wrapper)
  return wrapper
}

async function settleEditor(): Promise<void> {
  await flushPromises()
  await nextTick()
}

async function openEditor(wrapper: VueWrapper): Promise<void> {
  await wrapper.setProps({ visible: true })
  await settleEditor()
}

function requireHTMLElement(element: Node): HTMLElement {
  if (!(element instanceof HTMLElement)) {
    throw new Error('Expected a rendered HTMLElement')
  }
  return element
}

function editorElement(wrapper: VueWrapper): HTMLElement {
  return requireHTMLElement(wrapper.element)
}

function pickerElement(picker: CategoryIconPickerWrapper): HTMLElement {
  return requireHTMLElement(picker.element)
}

function inputElement(element: Node): HTMLInputElement {
  if (!(element instanceof HTMLInputElement)) {
    throw new Error('Expected FunInput to render a native input')
  }
  return element
}

function requirePickers(wrapper: VueWrapper): [CategoryIconPickerWrapper, CategoryIconPickerWrapper] {
  const pickers = wrapper.findAllComponents(CategoryIconPicker)
  if (pickers.length !== 2) {
    throw new Error('Expected the real page and empty-state CategoryIconPicker components')
  }
  const pagePicker = pickers[0]
  const emptyStatePicker = pickers[1]
  if (!pagePicker || !emptyStatePicker) {
    throw new Error('Expected both real CategoryIconPicker component instances')
  }
  return [pagePicker, emptyStatePicker]
}

function pickerFieldName(picker: CategoryIconPickerWrapper, editorRoot: HTMLElement): string {
  let ancestor = pickerElement(picker).parentElement
  while (ancestor && ancestor !== editorRoot) {
    if (ancestor.tagName === 'FIELDSET') {
      const legend = Array.from(ancestor.children).find((child) => child.tagName === 'LEGEND')
      if (legend?.textContent?.trim()) return legend.textContent.trim()
    }

    const role = ancestor.getAttribute('role')
    if (role === 'group' || role === 'radiogroup') {
      const labelledBy = ancestor.getAttribute('aria-labelledby')
      if (labelledBy) {
        const names = labelledBy.split(/\s+/).map((id) => (
          Array.from(editorRoot.querySelectorAll<HTMLElement>('[id]'))
            .find((element) => element.id === id)?.textContent?.trim() ?? ''
        )).filter(Boolean)
        if (names.length > 0) return names.join(' ')
      }

      const ariaLabel = ancestor.getAttribute('aria-label')
      if (ariaLabel?.trim()) return ariaLabel.trim()
    }

    ancestor = ancestor.parentElement
  }
  return ''
}

function requireIconChoice(picker: CategoryIconPickerWrapper, key: string) {
  const expectedLabel = i18n.global.t('categories.iconPicker.choices.' + key)
  const button = picker.findAll('button').find((candidate) => candidate.text().trim() === expectedLabel)
  if (!button) throw new Error('Expected a visible icon choice for ' + key)
  return button
}

const actionFallbacks: Record<EditorAction, string> = {
  'page-config-save': '.modal-footer .btn-primary',
  'page-config-cancel': '.modal-footer .btn-secondary',
  'page-config-close': 'button.close-btn',
  'page-config-sort-add': '.add-sort-btn',
}

function requireEditorAction(wrapper: VueWrapper, action: EditorAction) {
  const button = wrapper.find('button[data-action="' + action + '"], ' + actionFallbacks[action])
  if (!button.exists()) throw new Error('Expected the public editor action ' + action)
  return button
}

function requireSortRemoveButtons(wrapper: VueWrapper) {
  const buttons = wrapper.findAll('button[data-action="page-config-sort-remove"], button[title="删除排序选项"]')
  if (buttons.length === 0) throw new Error('Expected public remove controls for the existing sort options')
  return buttons
}

function labelTargets(
  wrapper: VueWrapper,
  labelText: string,
): Array<HTMLInputElement | HTMLButtonElement> {
  const root = editorElement(wrapper)
  const labels = Array.from(root.querySelectorAll<HTMLLabelElement>('label'))
    .filter((label) => label.textContent?.includes(labelText))

  return labels.map((label) => {
    if (!label.htmlFor) throw new Error('Expected an id/for association for label: ' + labelText)
    const control = Array.from(root.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input[id], button[role="combobox"][id]'))
      .find((candidate) => candidate.id === label.htmlFor)
    if (!control) throw new Error('Label does not target a rendered form control: ' + labelText)
    return control
  })
}

function controlsLinkedToLabel(
  wrapper: VueWrapper,
  labelText: string,
): Array<HTMLInputElement | HTMLSelectElement> {
  return labelTargets(wrapper, labelText).map((target) => {
    if (target instanceof HTMLInputElement) return target
    const field = target.nextElementSibling
    if (!(field instanceof HTMLSelectElement) || !field.matches('.fun-select__native[aria-hidden="true"]')) {
      throw new Error('Expected the combobox to be followed by its native select')
    }
    return field
  })
}

function oneControlForLabel(
  wrapper: VueWrapper,
  labelText: string,
  occurrence = 0,
): HTMLInputElement | HTMLSelectElement {
  const controls = controlsLinkedToLabel(wrapper, labelText)
  const control = controls[occurrence]
  if (!control) throw new Error('Expected control ' + occurrence + ' for label: ' + labelText)
  return control
}

function firstWrittenConfig(): { path: string; config: PageConfigFixture } {
  const call = electronApiFixture.writeJsonFile.mock.calls[0]
  if (!call) throw new Error('Expected the owned memory API to record a page config write')
  return { path: call[0], config: call[1] as PageConfigFixture }
}

beforeEach(() => {
  vi.clearAllMocks()
  configsByPath.clear()
  configsByPath.set('configs/pages/games.json', createPageConfig('games'))
  configsByPath.set('configs/pages/novels.json', createPageConfig('novels'))
  pageConfigLoaderFixture.getFileNameByPageId.mockImplementation((pageId: string) => pageId + '.json')
  pageConfigLoaderFixture.loadConfigs.mockResolvedValue(undefined)
  electronApiFixture.readJsonFile.mockImplementation(async (path: string) => {
    const data = configsByPath.get(path)
    return data
      ? { success: true, data: clone(data) }
      : { success: false, error: 'No owned fixture for ' + path }
  })
  electronApiFixture.writeJsonFile.mockResolvedValue({ success: true })
  alertServiceFixture.error.mockResolvedValue(undefined)
  alertServiceFixture.success.mockResolvedValue(undefined)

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

  previousLocale = getCurrentLanguage()
  previousDocumentLanguage = document.documentElement.lang
  previousSavedLanguage = localStorage.getItem('app-language')
  setLanguage('zh-CN')
})

afterEach(async () => {
  for (const wrapper of mountedWrappers.splice(0).reverse()) wrapper.unmount()
  await flushPromises()

  if (originalElectronApiDescriptor) {
    Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
  } else {
    Reflect.deleteProperty(window, 'electronAPI')
  }
  originalElectronApiDescriptor = undefined

  setLanguage(previousLocale)
  if (previousSavedLanguage === null) localStorage.removeItem('app-language')
  else localStorage.setItem('app-language', previousSavedLanguage)
  document.documentElement.lang = previousDocumentLanguage

  vi.restoreAllMocks()
  await flushPromises()
})

describe('PageConfigEditor icon picker and form contract', () => {
  it('renders two real, separately named pickers for page and empty-state icons', async () => {
    const wrapper = mountEditor('games')
    await openEditor(wrapper)

    const foundPickers = wrapper.findAllComponents(CategoryIconPicker)
    expect(foundPickers, 'The editor must render the real CategoryIconPicker twice').toHaveLength(2)
    const pickers = requirePickers(wrapper)
    expect(pickers.map((picker) => picker.props('modelValue'))).toEqual(['game', 'folder'])
    expect(pickers.every((picker) => pickerElement(picker).querySelector('.category-icon-picker__choices') !== null)).toBe(true)

    const fieldNames = pickers.map((picker) => pickerFieldName(picker, editorElement(wrapper)))
    expect(fieldNames[0]).toContain('图标')
    expect(fieldNames[0]).not.toContain('空状态')
    expect(fieldNames[1]).toContain('空状态')
    expect(fieldNames[1]).toContain('图标')
    expect(new Set(fieldNames).size).toBe(2)
  })

  it('persists only the registry keys explicitly selected in both pickers', async () => {
    const wrapper = mountEditor('games')
    await openEditor(wrapper)
    const [pagePicker, emptyStatePicker] = requirePickers(wrapper)

    await requireIconChoice(pagePicker, 'manga').trigger('click')
    await requireIconChoice(emptyStatePicker, 'star-outline').trigger('click')
    expect(electronApiFixture.writeJsonFile).not.toHaveBeenCalled()

    await requireEditorAction(wrapper, 'page-config-save').trigger('click')
    await settleEditor()

    const written = firstWrittenConfig()
    expect(written.path).toBe('configs/pages/games.json')
    expect(written.config.icon).toBe('manga')
    expect(written.config.emptyStateConfig.icon).toBe('star-outline')
    expect(wrapper.emitted('save')).toHaveLength(1)
  })

  it('preserves unknown raw icon values when neither picker is changed', async () => {
    const fixture = createPageConfig('games')
    fixture.icon = 'legacy-page-icon-unknown-731'
    fixture.emptyStateConfig.icon = 'legacy-empty-icon-unknown-842'
    configsByPath.set('configs/pages/games.json', clone(fixture))

    const wrapper = mountEditor('games')
    await openEditor(wrapper)
    const pickers = requirePickers(wrapper)

    expect(pickers.map((picker) => picker.props('modelValue'))).toEqual([
      'legacy-page-icon-unknown-731',
      'legacy-empty-icon-unknown-842',
    ])
    for (const picker of pickers) {
      expect(picker.find('.category-icon-picker__unknown').exists()).toBe(true)
      expect(pickerElement(picker).querySelector('svg.app-icon[data-icon-key="placeholder"]')).not.toBeNull()
    }

    await requireEditorAction(wrapper, 'page-config-save').trigger('click')
    await settleEditor()

    const written = firstWrittenConfig()
    expect(written.config.icon).toBe('legacy-page-icon-unknown-731')
    expect(written.config.emptyStateConfig.icon).toBe('legacy-empty-icon-unknown-842')
  })

  it('discards icon choices when Cancel closes the editor', async () => {
    const wrapper = mountEditor('games')
    await openEditor(wrapper)
    const [pagePicker, emptyStatePicker] = requirePickers(wrapper)

    await requireIconChoice(pagePicker, 'software').trigger('click')
    await requireIconChoice(emptyStatePicker, 'audio').trigger('click')
    await requireEditorAction(wrapper, 'page-config-cancel').trigger('click')

    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('save')).toBeUndefined()
    expect(electronApiFixture.writeJsonFile).not.toHaveBeenCalled()
  })

  it('keeps all five form groups, 15 static fields, three fields per sort option, and native labels', async () => {
    const wrapper = mountEditor('games')
    await openEditor(wrapper)

    const headings = Array.from(editorElement(wrapper).querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]'))
      .map((heading) => heading.textContent?.trim() ?? '')
    for (const expectedHeading of ['基础设置', '布局设置', '空状态设置', '对话框设置', '排序选项']) {
      expect(headings).toContain(expectedHeading)
    }

    const simpleFields = [
      ['页面名称', 'games page'],
      ['页面描述', 'games description'],
      ['默认每页显示数量', '24'],
      ['最小卡片宽度', '180'],
      ['最大卡片宽度', '420'],
      ['空状态标题', 'games empty'],
      ['空状态描述', 'games empty description'],
      ['空状态按钮文字', 'Add item'],
      ['空状态按钮动作', 'showAddDialog'],
      ['添加对话框标题', 'Add games'],
      ['编辑对话框标题', 'Edit games'],
      ['添加对话框按钮文字', 'Add'],
      ['编辑对话框按钮文字', 'Save'],
    ] as const

    for (const [labelText, expectedValue] of simpleFields) {
      expect(controlsLinkedToLabel(wrapper, labelText)).toHaveLength(1)
      expect(oneControlForLabel(wrapper, labelText).value).toBe(expectedValue)
    }

    const pickers = requirePickers(wrapper)
    expect(pickers.map((picker) => picker.props('modelValue'))).toEqual(['game', 'folder'])

    expect(controlsLinkedToLabel(wrapper, '显示标签').map((control) => control.value))
      .toEqual(['By name', 'Recently updated'])
    expect(controlsLinkedToLabel(wrapper, '排序字段').map((control) => control.value))
      .toEqual(['name', 'updatedAt'])
    expect(controlsLinkedToLabel(wrapper, '排序顺序').map((control) => control.value))
      .toEqual(['asc', 'desc'])

    const funInputs = wrapper.findAllComponents(FunInput)
    const funSelects = wrapper.findAllComponents(FunSelect)
    expect(funInputs).toHaveLength(17)
    expect(funSelects).toHaveLength(2)

    const sortTargets = labelTargets(wrapper, '排序顺序')
    expect(sortTargets).toHaveLength(2)
    expect(sortTargets.every((target) => target.matches('button[role="combobox"]'))).toBe(true)

    const funControls = [
      ...funInputs.map((component) => inputElement(component.element)),
      ...sortTargets,
    ]
    const controlIds = funControls.map((control) => control.id)
    expect(controlIds.every((id) => id.trim().length > 0)).toBe(true)
    expect(new Set(controlIds).size).toBe(controlIds.length)
    const labels = Array.from(editorElement(wrapper).querySelectorAll<HTMLLabelElement>('label'))
    for (const control of funControls) {
      expect(labels.some((label) => label.htmlFor === control.id && label.textContent?.trim().length))
        .toBe(true)
    }
  })

  it('adds a default sort option and saves it without changing existing ids', async () => {
    const wrapper = mountEditor('games')
    await openEditor(wrapper)

    await requireEditorAction(wrapper, 'page-config-sort-add').trigger('click')
    expect(controlsLinkedToLabel(wrapper, '显示标签').map((control) => control.value))
      .toEqual(['By name', 'Recently updated', '新排序'])
    expect(controlsLinkedToLabel(wrapper, '排序字段').map((control) => control.value))
      .toEqual(['name', 'updatedAt', 'name'])
    expect(controlsLinkedToLabel(wrapper, '排序顺序').map((control) => control.value))
      .toEqual(['asc', 'desc', 'asc'])
    expect(electronApiFixture.writeJsonFile).not.toHaveBeenCalled()

    await requireEditorAction(wrapper, 'page-config-save').trigger('click')
    await settleEditor()

    const writtenOptions = firstWrittenConfig().config.sortOptions
    expect(writtenOptions).toHaveLength(3)
    expect(writtenOptions.slice(0, 2).map((option) => option.id))
      .toEqual(['games-sort-name', 'games-sort-updated'])
    const addedOption = writtenOptions[2]
    if (!addedOption) throw new Error('Expected the newly added sort option in the saved configuration')
    expect(addedOption).toMatchObject({ label: '新排序', field: 'name', order: 'asc' })
    expect(addedOption.id).toMatch(/^custom-sort-/)
    expect(new Set(writtenOptions.map((option) => option.id)).size).toBe(3)
  })

  it('removes only the chosen sort option and keeps a surviving control id stable', async () => {
    const wrapper = mountEditor('games')
    await openEditor(wrapper)

    const survivingControlId = oneControlForLabel(wrapper, '显示标签', 1).id
    const removeButtons = requireSortRemoveButtons(wrapper)
    expect(removeButtons).toHaveLength(2)
    const firstRemoveButton = removeButtons[0]
    if (!firstRemoveButton) throw new Error('Expected the first current sort option to be removable')
    await firstRemoveButton.trigger('click')

    expect(controlsLinkedToLabel(wrapper, '显示标签').map((control) => control.value))
      .toEqual(['Recently updated'])
    expect(controlsLinkedToLabel(wrapper, '排序字段').map((control) => control.value))
      .toEqual(['updatedAt'])
    expect(controlsLinkedToLabel(wrapper, '排序顺序').map((control) => control.value))
      .toEqual(['desc'])
    expect(oneControlForLabel(wrapper, '显示标签').id).toBe(survivingControlId)
    expect(electronApiFixture.writeJsonFile).not.toHaveBeenCalled()

    await requireEditorAction(wrapper, 'page-config-save').trigger('click')
    await settleEditor()

    const writtenOptions = firstWrittenConfig().config.sortOptions
    expect(writtenOptions).toEqual([
      { id: 'games-sort-updated', label: 'Recently updated', field: 'updatedAt', order: 'desc' },
    ])
  })
})
