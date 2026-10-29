import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { Game } from '../configs/resources/game.ts'
import { Novel } from '../configs/resources/novel.ts'
import ResourceMetadataForm from '../components/ResourceMetadataForm.vue'

vi.mock('../utils/SaveManager.ts', () => ({
  default: {
    loadSettings: vi.fn().mockResolvedValue({ screenshotLocation: 'default', screenshotsPath: '' }),
    dataDirectory: '/owned-fixture/data',
  },
}))
vi.mock('../utils/NotificationService.ts', () => ({ default: { native: vi.fn(), toast: vi.fn() } }))
vi.mock('../utils/AlertService.ts', () => ({ default: { warning: vi.fn(), error: vi.fn() } }))
vi.mock('../utils/GameEngineDetector.ts', () => ({ detectGameEngine: vi.fn().mockResolvedValue(null) }))

const FunInputStub = defineComponent({
  name: 'FunInput',
  props: {
    id: { type: String, default: '' },
    modelValue: { type: [String, Number, Array], default: '' },
    type: { type: String, default: 'text' },
    placeholder: { type: String, default: '' },
    readonly: { type: Boolean, default: false },
    disabled: { type: Boolean, default: false },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () => h('input', {
      id: props.id,
      type: props.type ?? 'text',
      value: String(props.modelValue ?? ''),
      placeholder: props.placeholder,
      readonly: props.readonly,
      disabled: props.disabled,
      onInput: (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).value),
    })
  },
})

const FunSelectStub = defineComponent({ name: 'FunSelect', template: '<select><slot /></select>' })
const FunTagInputStub = defineComponent({ name: 'FunTagInput', template: '<div />' })
const FunTextareaStub = defineComponent({ name: 'FunTextarea', template: '<textarea />' })
const FunOptionStub = defineComponent({
  name: 'FunOption',
  props: ['value', 'label'],
  template: '<option :value="value">{{ label }}<slot /></option>',
})
const FunSelectSlotStub = defineComponent({ name: 'FunSelectSlot', template: '<select><slot /></select>' })
const IconStub = defineComponent({ name: 'AppIcon', template: '<span />' })

const ownedWrappers = new Set<VueWrapper>()
let previousElectronApiDescriptor: PropertyDescriptor | undefined

function mountGameAddForm(selectedPath: string) {
  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const selectFileWithExtensions = vi.fn(async (_filters: unknown[], _defaultPath: unknown, _title: unknown) => selectedPath)
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: { selectFileWithExtensions },
  })

  const wrapper = mount(ResourceMetadataForm, {
    props: {
      resourceClass: Game,
      formData: { id: 'owned-engine-add-game', resourceType: 'game', name: 'Owned engine fixture', resourcePath: '' },
      isElectronEnvironment: true,
      isEditMode: false,
      folderMode: false,
    },
    global: {
      stubs: {
        FunInput: FunInputStub,
        FunSelect: FunSelectStub,
        FunTagInput: FunTagInputStub,
        FunTextarea: FunTextareaStub,
        FunOption: FunOptionStub,
        FunSelectSlot: FunSelectSlotStub,
        AppIcon: IconStub,
        EngineOptionIcon: IconStub,
      },
    },
  })
  ownedWrappers.add(wrapper)
  return { wrapper, selectFileWithExtensions }
}

function resourcePathField(wrapper: VueWrapper): DOMWrapper<Element> {
  const field = wrapper.findAll('.form-field-wrapper')
    .find((candidate) => candidate.find('label[for="resourcePath"]').exists())
  if (!field) throw new Error('The real Game resourcePath field was not rendered')
  return field
}

function latestFormData(wrapper: VueWrapper): Record<string, unknown> {
  const emitted = wrapper.emitted('update:formData')
  const latest = emitted?.[emitted.length - 1]?.[0]
  if (!latest || typeof latest !== 'object' || Array.isArray(latest)) {
    throw new Error('The real resource metadata form did not emit its selected path')
  }
  return latest as Record<string, unknown>
}

afterEach(async () => {
  for (const wrapper of ownedWrappers) wrapper.unmount()
  ownedWrappers.clear()
  await flushPromises()
  vi.restoreAllMocks()
  if (previousElectronApiDescriptor) {
    Object.defineProperty(window, 'electronAPI', previousElectronApiDescriptor)
  } else {
    Reflect.deleteProperty(window, 'electronAPI')
  }
  previousElectronApiDescriptor = undefined
})

describe('real Game metadata add flow for engine script anchors', () => {
  it.each([
    ['KRKR startup script', 'C:\\grm-owned-fixtures\\games\\startup.tjs', 'KRKR 项目文件'],
    ['KRKR XP3 archive', 'C:\\grm-owned-fixtures\\games\\data.xp3', 'KRKR 项目文件'],
    ['ONS 0.txt script', 'C:\\grm-owned-fixtures\\games\\0.txt', 'ONS 脚本文件'],
  ])('selects an explicit %s from the real Game form and reloads as Game', async (_name, selectedPath, expectedGroup) => {
    const { wrapper, selectFileWithExtensions } = mountGameAddForm(selectedPath)
    const field = resourcePathField(wrapper)

    await field.get('button.btn-browse').trigger('click')
    await flushPromises()

    expect(selectFileWithExtensions).toHaveBeenCalledTimes(1)
    const filters = selectFileWithExtensions.mock.calls[0]?.[0]
    expect(filters).toEqual(expect.arrayContaining([
      { name: expectedGroup, extensions: expectedGroup === 'KRKR 项目文件'
        ? ['tjs', 'xp3']
        : ['txt', 'dat', '___', 'nt2', 'nt3'] },
    ]))

    const selectedFormData = latestFormData(wrapper)
    const game = Game.fromJSON(selectedFormData)
    const persisted = JSON.parse(JSON.stringify(game.getSaveData())) as Record<string, unknown>
    const reloaded = Game.fromJSON(persisted)
    expect(reloaded.resourceType.value).toBe('game')
    expect(reloaded.resourcePath.value).toBe(selectedPath)
    expect(reloaded.getSaveData().resourceType).toBe('game')
  })

  it('keeps automatic type matching unchanged while explicit Game filters accept script anchors', () => {
    expect(Game.acceptedExtensions).not.toContain('.txt')
    expect(Game.acceptedExtensions).not.toContain('.dat')
    expect(Game.acceptedExtensions).not.toContain('.tjs')
    expect(Game.acceptedExtensions).not.toContain('.xp3')
    expect(Novel.acceptedExtensions).toContain('.txt')
  })
})
