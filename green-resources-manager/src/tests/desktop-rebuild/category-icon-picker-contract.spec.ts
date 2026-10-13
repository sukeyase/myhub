import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import CategoryEditDialog from '../../components/category/CategoryEditDialog.vue'
import confirmService from '../../utils/ConfirmService'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'
import type { CategoryRecord } from '../../types/category'
import zhCNCategories from '../../locales/zh-CN/categories.json'
import zhTWCategories from '../../locales/zh-TW/categories.json'
import enCategories from '../../locales/en/categories.json'
import jaCategories from '../../locales/ja/categories.json'

vi.mock('../../utils/ConfirmService', () => ({
  default: { confirm: vi.fn(async () => true) },
}))

const confirmMock = vi.mocked(confirmService.confirm)

const ICON_KEYS = [
  'game', 'software', 'manga', 'single-image',
  'video', 'anime', 'novel', 'website',
  'audio', 'other', 'folder', 'tag',
  'bookmark', 'archive', 'palette', 'star-outline',
] as const

type Locale = 'zh-CN' | 'zh-TW' | 'en' | 'ja'

const LOCALES: readonly Locale[] = ['zh-CN', 'zh-TW', 'en', 'ja']
const CATEGORY_MESSAGES: Record<Locale, unknown> = {
  'zh-CN': zhCNCategories,
  'zh-TW': zhTWCategories,
  en: enCategories,
  ja: jaCategories,
}

type MountedWrapper = ReturnType<typeof mount>

const mountedWrappers: MountedWrapper[] = []
const ownedHosts: HTMLElement[] = []
let previousElectronApi: PropertyDescriptor | undefined
let previousLocale = 'zh-CN'
let previousDocumentLanguage = ''
let previousSavedLanguage: string | null = null

function category(overrides: Partial<CategoryRecord> = {}): CategoryRecord {
  return {
    id: 'custom-1234567890-deadbeef',
    kind: 'custom',
    displayName: '我的合集',
    icon: 'folder',
    color: '#5285e0',
    description: '保留的描述',
    allowedResourceTypes: ['games', 'novel'],
    sortOrder: 11,
    isHidden: false,
    version: 3,
    parentId: null,
    createdAt: 'fixture-created',
    updatedAt: 'fixture-updated',
    ...overrides,
  }
}

function mountDialog(props: Record<string, unknown> = {}): MountedWrapper {
  const host = document.createElement('div')
  document.body.appendChild(host)
  ownedHosts.push(host)

  const wrapper = mount(CategoryEditDialog, {
    props: { visible: true, mode: 'create', category: null, ...props },
    attachTo: host,
  })
  mountedWrappers.push(wrapper)
  return wrapper
}

function useElectronApi(api: unknown): void {
  ;(window as unknown as { electronAPI?: unknown }).electronAPI = api
}

function readNested(value: unknown, path: readonly string[]): unknown {
  let current = value
  for (const segment of path) {
    if (current === null || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

function buttonForMessage(wrapper: MountedWrapper, messageKey: string) {
  const label = i18n.global.t(messageKey)
  return wrapper.findAll('button').find((button) => button.text().trim() === label)
}

function requireButton(wrapper: MountedWrapper, messageKey: string) {
  const button = buttonForMessage(wrapper, messageKey)
  if (!button) throw new Error(`Expected a visible button for ${messageKey}`)
  return button
}

function requireIconChoice(wrapper: MountedWrapper, key: (typeof ICON_KEYS)[number]) {
  return requireButton(wrapper, `categories.iconPicker.choices.${key}`)
}

function iconFieldRoot(wrapper: MountedWrapper): HTMLElement {
  const input = wrapper.find('.category-field-icon')
  if (!input.exists()) throw new Error('The existing .category-field-icon input seam must remain available')
  const root = input.element.closest('.category-field')
  if (!(root instanceof HTMLElement)) throw new Error('The icon editor must remain inside its category field')
  return root
}

function iconInput(wrapper: MountedWrapper): HTMLInputElement {
  return wrapper.get('.category-field-icon').element as HTMLInputElement
}

function nameInput(wrapper: MountedWrapper) {
  const input = wrapper.findAll('input[type="text"]')
    .find((candidate) => !candidate.classes().includes('category-field-icon') && !candidate.classes().includes('category-color-input'))
  if (!input) throw new Error('Expected the existing category name input')
  return input
}

beforeEach(() => {
  previousElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  previousLocale = getCurrentLanguage()
  previousDocumentLanguage = document.documentElement.lang
  previousSavedLanguage = localStorage.getItem('app-language')

  setLanguage('zh-CN')
  confirmMock.mockReset()
  confirmMock.mockResolvedValue(true)
})

afterEach(async () => {
  for (const wrapper of mountedWrappers.splice(0).reverse()) wrapper.unmount()
  for (const host of ownedHosts.splice(0).reverse()) host.remove()

  if (previousElectronApi) {
    Object.defineProperty(window, 'electronAPI', previousElectronApi)
  } else {
    Reflect.deleteProperty(window, 'electronAPI')
  }

  setLanguage(previousLocale)
  if (previousSavedLanguage === null) localStorage.removeItem('app-language')
  else localStorage.setItem('app-language', previousSavedLanguage)
  document.documentElement.lang = previousDocumentLanguage

  confirmMock.mockReset()
  vi.restoreAllMocks()
  await flushPromises()
})

describe('自定义分类图标选择公开合同', () => {
  it('展示审定的 16 个原始图标键、当前安全预览与可访问选择状态', () => {
    const wrapper = mountDialog({
      mode: 'edit',
      category: category({ icon: 'icon:folder' }),
    })
    const field = iconFieldRoot(wrapper)

    expect(field.textContent).toContain(i18n.global.t('categories.iconPicker.title'))
    expect(field.textContent).toContain(i18n.global.t('categories.iconPicker.current'))
    expect(field.querySelector('svg.app-icon[data-icon-key="folder"]')).not.toBeNull()

    for (const key of ICON_KEYS) {
      expect(Array.from(key).length, `${key} must fit the existing 16-code-point field`).toBeLessThanOrEqual(16)
      const choice = requireIconChoice(wrapper, key)
      expect(choice.attributes('type')).toBe('button')
      expect(choice.attributes('aria-pressed')).toBe(key === 'folder' ? 'true' : 'false')
      expect(field.contains(choice.element)).toBe(true)
      expect(choice.element.querySelector(`svg.app-icon[data-icon-key="${key}"]`)).not.toBeNull()
    }

    requireButton(wrapper, 'categories.iconPicker.none')
    expect(iconInput(wrapper).value).toBe('icon:folder')
  })

  it('新建分类中选择图标只更新本地表单，原保存按钮恰好提交一次原始键', async () => {
    const created = category({ id: 'custom-1234567892-cafe1234', icon: 'manga', parentId: null })
    const categoryCreate = vi.fn(async (_payload: {
      displayName: string
      icon: string
      color: string
      description: string
      allowedResourceTypes: string[]
      parentId: string | null
    }) => ({ ok: true, data: { category: created } }))
    useElectronApi({ categoryCreate })
    const wrapper = mountDialog()

    await nameInput(wrapper).setValue('新建漫画集')
    await requireIconChoice(wrapper, 'manga').trigger('click')
    expect(iconInput(wrapper).value).toBe('manga')
    expect(categoryCreate).not.toHaveBeenCalled()

    await requireButton(wrapper, 'categories.edit.save').trigger('click')
    await flushPromises()

    expect(categoryCreate).toHaveBeenCalledTimes(1)
    expect(categoryCreate.mock.calls[0][0]).toMatchObject({
      displayName: '新建漫画集',
      icon: 'manga',
      allowedResourceTypes: [],
      parentId: null,
    })
    expect(wrapper.emitted('saved')).toHaveLength(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('选择“无图标”后原更新 API 收到空字符串', async () => {
    const existing = category({ icon: 'novel' })
    const categoryUpdate = vi.fn(async (_payload: {
      categoryId: string
      expectedVersion: number
      updates: Record<string, unknown>
    }) => ({ ok: true, data: { category: existing } }))
    useElectronApi({ categoryUpdate })
    const wrapper = mountDialog({ mode: 'edit', category: existing })

    await requireButton(wrapper, 'categories.iconPicker.none').trigger('click')
    expect(iconInput(wrapper).value).toBe('')
    expect(requireButton(wrapper, 'categories.iconPicker.none').attributes('aria-pressed')).toBe('true')
    await requireButton(wrapper, 'categories.edit.save').trigger('click')
    await flushPromises()

    expect(categoryUpdate).toHaveBeenCalledTimes(1)
    expect(categoryUpdate.mock.calls[0][0].updates.icon).toBe('')
  })

  it.each([
    { label: 'legacy emoji', raw: '🗂️', resolved: 'folder' },
    { label: 'prefixed trusted key', raw: 'icon:novel', resolved: 'novel' },
    { label: 'unknown HTML-like value', raw: '<img src=x>', resolved: 'placeholder' },
    { label: 'prototype-shaped unknown', raw: '__proto__', resolved: 'placeholder' },
  ])('$label 未主动选择时预览安全且保存保留原始值', async ({ raw, resolved }) => {
    const existing = category({ icon: raw })
    const categoryUpdate = vi.fn(async (_payload: {
      categoryId: string
      expectedVersion: number
      updates: Record<string, unknown>
    }) => ({ ok: true, data: { category: existing } }))
    useElectronApi({ categoryUpdate })
    const wrapper = mountDialog({ mode: 'edit', category: existing })
    const field = iconFieldRoot(wrapper)

    expect(field.querySelector(`svg.app-icon[data-icon-key="${resolved}"]`)).not.toBeNull()
    expect(iconInput(wrapper).value).toBe(raw)

    if (resolved === 'placeholder') {
      expect(field.textContent).toContain(i18n.global.t('categories.iconPicker.unknownCurrent'))
      expect(field.querySelector('img')).toBeNull()
      expect(field.querySelector('[onerror]')).toBeNull()
      expect(field.textContent).not.toContain(raw)
    }

    await requireButton(wrapper, 'categories.edit.save').trigger('click')
    await flushPromises()
    expect(categoryUpdate).toHaveBeenCalledTimes(1)
    expect(categoryUpdate.mock.calls[0][0].updates.icon).toBe(raw)
  })

  it('自定义值输入仍遵守 16 code point、Unicode 与控制字符校验', async () => {
    const wrapper = mountDialog({ mode: 'edit', category: category({ icon: '' }) })
    const input = wrapper.find('.category-field-icon')
    const error = () => iconFieldRoot(wrapper).querySelector('.category-field-error')?.textContent ?? ''

    await input.setValue('🎮'.repeat(16))
    expect(error()).toBe('')

    await input.setValue('🎮'.repeat(17))
    expect(error()).toBe(i18n.global.t('categories.edit.iconTooLong', { max: 16 }))

    await input.setValue('folder\u0007')
    expect(error()).toBe(i18n.global.t('categories.edit.nameControlChars'))
  })

  it.each(['cancel', 'escape'] as const)('选择图标后通过 %s 取消不调用保存 API', async (closeAction) => {
    const categoryUpdate = vi.fn(async () => ({ ok: true, data: { category: category() } }))
    useElectronApi({ categoryUpdate })
    const wrapper = mountDialog({ mode: 'edit', category: category({ icon: 'folder' }) })

    await requireIconChoice(wrapper, 'game').trigger('click')
    if (closeAction === 'cancel') {
      await requireButton(wrapper, 'categories.edit.cancel').trigger('click')
    } else {
      await wrapper.find('.category-dialog-overlay').trigger('keydown', { key: 'Escape' })
    }
    await flushPromises()

    expect(confirmMock).toHaveBeenCalledTimes(1)
    expect(categoryUpdate).not.toHaveBeenCalled()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('提交等待期间选择项处于 disabled 且请求结束后正常收敛', async () => {
    let settleCreate: ((value: unknown) => void) | null = null
    const created = category({ icon: 'folder' })
    const pendingCreate = new Promise<unknown>((resolve) => { settleCreate = resolve })
    const categoryCreate = vi.fn((_payload: { displayName: string; icon: string }) => pendingCreate)
    useElectronApi({ categoryCreate })
    const wrapper = mountDialog()

    try {
      await nameInput(wrapper).setValue('等待中的分类')
      await requireIconChoice(wrapper, 'folder').trigger('click')
      await requireButton(wrapper, 'categories.edit.save').trigger('click')
      await flushPromises()

      expect(categoryCreate).toHaveBeenCalledTimes(1)
      expect(requireIconChoice(wrapper, 'game').attributes('disabled')).toBeDefined()
      expect(requireButton(wrapper, 'categories.iconPicker.none').attributes('disabled')).toBeDefined()
      expect(iconInput(wrapper).disabled).toBe(true)
    } finally {
      settleCreate?.({ ok: true, data: { category: created } })
      await flushPromises()
    }
  })

  it('版本冲突保留所选图标，并保持 expectedVersion、父级与资源类型协议', async () => {
    const parent = category({ id: 'custom-1234567891-beef1234', displayName: '父级', parentId: null })
    const existing = category({
      icon: 'folder',
      version: 7,
      parentId: parent.id,
      allowedResourceTypes: ['games', 'novel'],
    })
    const refreshed = { ...existing, version: 9 }
    const categoryUpdate = vi.fn()
      .mockResolvedValueOnce({ ok: false, code: 'VERSION_CONFLICT' })
      .mockResolvedValueOnce({ ok: true, data: { category: { ...existing, icon: 'palette', version: 10 } } })
    const categoryGet = vi.fn(async (_payload: { categoryId: string }) => ({
      ok: true,
      data: { category: refreshed },
    }))
    useElectronApi({ categoryUpdate, categoryGet })
    const wrapper = mountDialog({ mode: 'edit', category: existing, categories: [parent, existing] })

    await requireIconChoice(wrapper, 'palette').trigger('click')
    await requireButton(wrapper, 'categories.edit.save').trigger('click')
    await flushPromises()

    expect(categoryUpdate).toHaveBeenCalledTimes(1)
    expect(categoryUpdate.mock.calls[0][0].expectedVersion).toBe(7)
    expect(categoryUpdate.mock.calls[0][0].updates).toMatchObject({
      icon: 'palette',
      allowedResourceTypes: ['games', 'novel'],
      parentId: parent.id,
    })
    expect(iconInput(wrapper).value).toBe('palette')
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.emitted('conflict')).toHaveLength(1)

    await requireButton(wrapper, 'categories.edit.save').trigger('click')
    await flushPromises()
    expect(categoryUpdate).toHaveBeenCalledTimes(2)
    expect(categoryUpdate.mock.calls[1][0].expectedVersion).toBe(9)
    expect(categoryUpdate.mock.calls[1][0].updates).toMatchObject({
      icon: 'palette',
      allowedResourceTypes: ['games', 'novel'],
      parentId: parent.id,
    })
  })

  it('所有图标选择与提示在四种语言中都有真实翻译并显示在对话框中', async () => {
    const wrapper = mountDialog({ mode: 'edit', category: category({ icon: '<img src=x>' }) })
    const fixedLabels = ['title', 'current', 'none', 'customValue', 'unknownCurrent'] as const

    for (const locale of LOCALES) {
      setLanguage(locale)
      await flushPromises()

      for (const label of fixedLabels) {
        const expected = readNested(CATEGORY_MESSAGES[locale], ['iconPicker', label])
        expect(typeof expected, `${locale}: categories.iconPicker.${label} must be present`).toBe('string')
        if (typeof expected !== 'string') continue
        expect(expected.trim()).not.toBe('')
        expect(i18n.global.t(`categories.iconPicker.${label}`)).toBe(expected)
        expect(wrapper.text()).toContain(expected)
      }

      for (const key of ICON_KEYS) {
        const expected = readNested(CATEGORY_MESSAGES[locale], ['iconPicker', 'choices', key])
        expect(typeof expected, `${locale}: categories.iconPicker.choices.${key} must be present`).toBe('string')
        if (typeof expected !== 'string') continue
        expect(expected.trim()).not.toBe('')
        expect(i18n.global.t(`categories.iconPicker.choices.${key}`)).toBe(expected)
        expect(buttonForMessage(wrapper, `categories.iconPicker.choices.${key}`)?.text().trim()).toBe(expected)
      }
    }
  })
})
