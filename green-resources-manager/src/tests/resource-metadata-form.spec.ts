/**
 * ResourceMetadataForm 组件测试 (Phase 8)
 *
 * 测试资源元数据表单组件的 folderMode、formData 绑定和字段渲染。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, VueWrapper } from '@vue/test-utils'

// ===========================================================================
// Mock external modules
// ===========================================================================
vi.mock('../utils/SaveManager.ts', () => ({
  default: {
    loadSettings: vi.fn().mockResolvedValue({ screenshotLocation: 'default', screenshotsPath: '' }),
    dataDirectory: '/mock/data',
  },
}))

vi.mock('../utils/NotificationService.ts', () => ({
  default: { native: vi.fn(), toast: vi.fn() },
}))

vi.mock('../utils/AlertService.ts', () => ({
  default: { warning: vi.fn(), error: vi.fn() },
}))

vi.mock('../utils/GameEngineDetector.ts', () => ({
  detectGameEngine: vi.fn().mockResolvedValue(null),
}))

// ===========================================================================
// Minimal stub for fun-ui child components
// ===========================================================================
const makeStub = (tag: string, modelEvent = 'update:modelValue') => ({
  name: tag,
  template: `<div class="stub-${tag}"><slot /></div>`,
  props: ['modelValue', 'id', 'placeholder', 'options', 'readonly', 'disabled', 'rows', 'type'],
  emits: [modelEvent],
})

// ===========================================================================
// Static imports after mocking (vi.mock is hoisted by vitest, so mocks are
// already in place before the static import resolves)
// ===========================================================================
import { Game } from '../configs/resources/game'
import ResourceMetadataForm from '../components/ResourceMetadataForm.vue'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('ResourceMetadataForm', () => {
  it('discovers the form schema once across edits and rediscovers it when the resource class changes', async () => {
    const construct = vi.fn()
    class FixtureGame extends Game {
      constructor() {
        super()
        construct()
      }
    }
    const nextConstruct = vi.fn()
    class AnotherGame extends Game {
      constructor() {
        super()
        nextConstruct()
      }
    }
    const wrapper = mount(ResourceMetadataForm, {
      props: {
        resourceClass: FixtureGame,
        formData: { name: '', resourcePath: 'D:\\QA\\initial.exe' },
        isElectronEnvironment: true,
        enableScreenshotCover: true,
      },
      global: {
        stubs: {
          FunInput: makeStub('FunInput'),
          FunTextarea: makeStub('FunTextarea'),
          FunSelect: makeStub('FunSelect'),
          FunTagInput: makeStub('FunTagInput'),
          FunOption: makeStub('FunOption'),
          FunSelectSlot: makeStub('FunSelectSlot'),
        },
      },
    })
    try {
      for (let index = 0; index < 6; index++) {
        await wrapper.setProps({ formData: { name: 'Updated ' + index, resourcePath: 'D:\\QA\\updated.exe' } })
      }
      await wrapper.setProps({ folderMode: true })
      expect(wrapper.find('label[for="resourcePath"]').exists()).toBe(false)
      expect(construct).toHaveBeenCalledTimes(1)

      await wrapper.setProps({ folderMode: false, resourceClass: AnotherGame })
      expect(wrapper.find('label[for="resourcePath"]').exists()).toBe(true)
      expect(nextConstruct).toHaveBeenCalledTimes(1)
    } finally {
      wrapper.unmount()
    }
  })


  // ===========================================================================
  // 基础实例化
  // ===========================================================================
  describe('基础实例化', () => {
    it('使用 Game 类实例化不抛出异常', () => {
      expect(() => {
        mount(ResourceMetadataForm, {
          props: {
            resourceClass: Game,
            formData: { id: 'test-1', name: 'Test', resourceType: 'game' },
            folderMode: false,
          },
          global: {
            stubs: {
              FunInput: makeStub('FunInput'),
              FunTextarea: makeStub('FunTextarea'),
              FunSelect: makeStub('FunSelect'),
              FunTagInput: makeStub('FunTagInput'),
              FunOption: makeStub('FunOption'),
              FunSelectSlot: makeStub('FunSelectSlot'),
            },
          },
        })
      }).not.toThrow()
    })

    it('使用 Game 类渲染出表单字段容器', () => {
      const wrapper = mount(ResourceMetadataForm, {
        props: {
          resourceClass: Game,
          formData: { id: 'test-1', name: 'Test' },
          folderMode: false,
        },
        global: {
          stubs: {
            FunInput: makeStub('FunInput'),
            FunTextarea: makeStub('FunTextarea'),
            FunSelect: makeStub('FunSelect'),
            FunTagInput: makeStub('FunTagInput'),
            FunOption: makeStub('FunOption'),
            FunSelectSlot: makeStub('FunSelectSlot'),
          },
        },
      })
      expect(wrapper.find('.resource-metadata-form').exists()).toBe(true)
      // 至少有一些表单字段 wrappers
      expect(wrapper.findAll('.form-field-wrapper').length).toBeGreaterThan(0)
    })

    it('adds explicit KRKR and ONS file groups without making script files auto-match as Game', () => {
      const game = new Game()
      const fileField = game.resourcePath.editType as {
        filters?: Array<{ name: string; extensions: string[] }>
      }

      expect(fileField.filters).toEqual(expect.arrayContaining([
        { name: 'KRKR 项目文件', extensions: ['tjs', 'xp3'] },
        { name: 'ONS 脚本文件', extensions: ['txt', 'dat', '___', 'nt2', 'nt3'] },
      ]))
      expect(Game.acceptedExtensions).not.toContain('.txt')
      expect(Game.acceptedExtensions).not.toContain('.dat')
      expect(Game.acceptedExtensions).not.toContain('.tjs')
      expect(Game.acceptedExtensions).not.toContain('.xp3')
    })
  })

  // ===========================================================================
  // folderMode 切换
  // ===========================================================================
  describe('folderMode', () => {
    function mountForm(folderMode: boolean) {
      return mount(ResourceMetadataForm, {
        props: {
          resourceClass: Game,
          formData: { id: 'test-fm', name: 'Test Game' },
          folderMode,
        },
        global: {
          stubs: {
            FunInput: makeStub('FunInput'),
            FunTextarea: makeStub('FunTextarea'),
            FunSelect: makeStub('FunSelect'),
            FunTagInput: makeStub('FunTagInput'),
            FunOption: makeStub('FunOption'),
            FunSelectSlot: makeStub('FunSelectSlot'),
          },
        },
      })
    }

    it('folderMode=true 排除了 coverPath 字段的标签', () => {
      const wrapper = mountForm(true)
      const labels = wrapper.findAll('.form-label')
      const labelTexts = labels.map((l) => l.text())
      // coverPath / thumbnail / resourcePath 的标签不应出现
      expect(labelTexts.some((t) => t.includes('封面'))).toBe(false)
    })

    it('folderMode=true 排除了 resourcePath 字段', () => {
      const wrapper = mountForm(true)
      const labels = wrapper.findAll('.form-label')
      const labelTexts = labels.map((l) => l.text())
      expect(labelTexts.some((t) => t.includes('游戏路径') || t.includes('路径'))).toBe(false)
    })

    it('folderMode=false 包含 coverPath 字段', () => {
      const wrapper = mountForm(false)
      const labels = wrapper.findAll('.form-label')
      const labelTexts = labels.map((l) => l.text())
      expect(labelTexts.some((t) => t.includes('封面'))).toBe(true)
    })

    it('folderMode=false 包含 resourcePath 字段', () => {
      const wrapper = mountForm(false)
      const labels = wrapper.findAll('.form-label')
      const labelTexts = labels.map((l) => l.text())
      expect(labelTexts.some((t) => t.includes('游戏路径'))).toBe(true)
    })

    it('folderMode=true 仍然包含 name 等通用字段', () => {
      const wrapper = mountForm(true)
      const labels = wrapper.findAll('.form-label')
      const labelTexts = labels.map((l) => l.text())
      expect(labelTexts.some((t) => t.includes('游戏名'))).toBe(true)
    })
  })

  // ===========================================================================
  // formData 双向绑定
  // ===========================================================================
  describe('formData 变更事件', () => {
    it('初始 formData 被复制到 localFormData 并渲染', () => {
      const wrapper = mount(ResourceMetadataForm, {
        props: {
          resourceClass: Game,
          formData: { id: 'g1', name: 'Elden Ring', tags: ['RPG'] },
          folderMode: false,
        },
        global: {
          stubs: {
            FunInput: makeStub('FunInput'),
            FunTextarea: makeStub('FunTextarea'),
            FunSelect: makeStub('FunSelect'),
            FunTagInput: makeStub('FunTagInput'),
            FunOption: makeStub('FunOption'),
            FunSelectSlot: makeStub('FunSelectSlot'),
          },
        },
      })
      const vm = wrapper.vm as any
      // localFormData 已初始化
      expect(vm.localFormData.name).toBe('Elden Ring')
      expect(vm.localFormData.tags).toEqual(['RPG'])
    })

    it('外部 props.formData 变更后 localFormData 同步更新', async () => {
      const wrapper = mount(ResourceMetadataForm, {
        props: {
          resourceClass: Game,
          formData: { id: 'g1', name: 'Original' },
          folderMode: false,
        },
        global: {
          stubs: {
            FunInput: makeStub('FunInput'),
            FunTextarea: makeStub('FunTextarea'),
            FunSelect: makeStub('FunSelect'),
            FunTagInput: makeStub('FunTagInput'),
            FunOption: makeStub('FunOption'),
            FunSelectSlot: makeStub('FunSelectSlot'),
          },
        },
      })
      const vm = wrapper.vm as any
      expect(vm.localFormData.name).toBe('Original')

      // 更新外部 props
      await wrapper.setProps({ formData: { id: 'g1', name: 'Updated' } })
      expect(vm.localFormData.name).toBe('Updated')
    })

    it('_updating guard prevents recursive emission', async () => {
      const wrapper = mount(ResourceMetadataForm, {
        props: {
          resourceClass: Game,
          formData: { id: 'g1', name: 'Test' },
          folderMode: false,
        },
        global: {
          stubs: {
            FunInput: makeStub('FunInput'),
            FunTextarea: makeStub('FunTextarea'),
            FunSelect: makeStub('FunSelect'),
            FunTagInput: makeStub('FunTagInput'),
            FunOption: makeStub('FunOption'),
            FunSelectSlot: makeStub('FunSelectSlot'),
          },
        },
      })
      const vm = wrapper.vm as any

      // Spy on $emit to track emissions
      const emitSpy = vi.spyOn(wrapper.vm, '$emit')

      // Access _updating via vm - it's a data property
      // Set _updating = true to prevent watch handler from emitting
      vm._updating = true

      // Change localFormData directly
      vm.localFormData = { ...vm.localFormData, name: 'Changed' }
      await wrapper.vm.$nextTick()

      // Verify no 'update:formData' emissions occurred while _updating was true
      const updateCalls = emitSpy.mock.calls.filter(
        (c: any[]) => c[0] === 'update:formData'
      )
      expect(updateCalls.length).toBe(0)

      // Data should still be updated locally
      expect(vm.localFormData.name).toBe('Changed')

      // Component should not crash
      expect(wrapper.exists()).toBe(true)

      emitSpy.mockRestore()
    })
  })

  // ===========================================================================
  // resourceClass 验证
  // ===========================================================================
  describe('resourceClass 验证', () => {
    it('null resourceClass 显示错误消息', () => {
      const wrapper = mount(ResourceMetadataForm, {
        props: {
          resourceClass: null,
          formData: {},
          folderMode: false,
        },
        global: {
          stubs: {
            FunInput: makeStub('FunInput'),
            FunTextarea: makeStub('FunTextarea'),
            FunSelect: makeStub('FunSelect'),
            FunTagInput: makeStub('FunTagInput'),
            FunOption: makeStub('FunOption'),
            FunSelectSlot: makeStub('FunSelectSlot'),
          },
        },
      })
      expect(wrapper.find('.form-error-message').exists()).toBe(true)
    })

    it('非函数 resourceClass 显示错误消息', () => {
      const wrapper = mount(ResourceMetadataForm, {
        props: {
          resourceClass: 'not-a-function',
          formData: {},
          folderMode: false,
        },
        global: {
          stubs: {
            FunInput: makeStub('FunInput'),
            FunTextarea: makeStub('FunTextarea'),
            FunSelect: makeStub('FunSelect'),
            FunTagInput: makeStub('FunTagInput'),
            FunOption: makeStub('FunOption'),
            FunSelectSlot: makeStub('FunSelectSlot'),
          },
        },
      })
      expect(wrapper.find('.form-error-message').exists()).toBe(true)
    })

    it('resourceClass 为空时不渲染字段（不崩溃）', () => {
      const wrapper = mount(ResourceMetadataForm, {
        props: {
          resourceClass: null,
          formData: {},
          folderMode: false,
        },
        global: {
          stubs: {
            FunInput: makeStub('FunInput'),
            FunTextarea: makeStub('FunTextarea'),
            FunSelect: makeStub('FunSelect'),
            FunTagInput: makeStub('FunTagInput'),
            FunOption: makeStub('FunOption'),
            FunSelectSlot: makeStub('FunSelectSlot'),
          },
        },
      })
      // 不应该有字段 wrappers（因为 fields 为空）
      expect(wrapper.findAll('.form-field-wrapper').length).toBe(0)
    })
  })

  // ===========================================================================
  // FOLDER_MODE_EXCLUDE_KEYS 覆盖
  // ===========================================================================
  describe('folderMode 排除键覆盖', () => {
    it('coverPath 在 folderMode=true 时被排除', () => {
      const wrapper = mount(ResourceMetadataForm, {
        props: {
          resourceClass: Game,
          formData: { id: 'test', name: 'Test', coverPath: '/some/path' },
          folderMode: true,
        },
        global: {
          stubs: {
            FunInput: makeStub('FunInput'),
            FunTextarea: makeStub('FunTextarea'),
            FunSelect: makeStub('FunSelect'),
            FunTagInput: makeStub('FunTagInput'),
            FunOption: makeStub('FunOption'),
            FunSelectSlot: makeStub('FunSelectSlot'),
          },
        },
      })
      const labels = wrapper.findAll('.form-label')
      // 不应出现 "游戏封面" 相关的标签
      for (const label of labels) {
        expect(label.text()).not.toContain('游戏封面')
        expect(label.text()).not.toContain('封面 *')
      }
    })

    it('resourcePath 在 folderMode=true 时被排除', () => {
      const wrapper = mount(ResourceMetadataForm, {
        props: {
          resourceClass: Game,
          formData: { id: 'test', name: 'Test', resourcePath: 'C:\\game.exe' },
          folderMode: true,
        },
        global: {
          stubs: {
            FunInput: makeStub('FunInput'),
            FunTextarea: makeStub('FunTextarea'),
            FunSelect: makeStub('FunSelect'),
            FunTagInput: makeStub('FunTagInput'),
            FunOption: makeStub('FunOption'),
            FunSelectSlot: makeStub('FunSelectSlot'),
          },
        },
      })
      const labels = wrapper.findAll('.form-label')
      // 不应出现 "游戏路径" 相关的标签
      for (const label of labels) {
        expect(label.text()).not.toContain('游戏路径')
        expect(label.text()).not.toContain('路径 *')
      }
    })

    it('name 字段在 folderMode=true 时仍然保留', () => {
      const wrapper = mount(ResourceMetadataForm, {
        props: {
          resourceClass: Game,
          formData: { id: 'test', name: 'Folder Name' },
          folderMode: true,
        },
        global: {
          stubs: {
            FunInput: makeStub('FunInput'),
            FunTextarea: makeStub('FunTextarea'),
            FunSelect: makeStub('FunSelect'),
            FunTagInput: makeStub('FunTagInput'),
            FunOption: makeStub('FunOption'),
            FunSelectSlot: makeStub('FunSelectSlot'),
          },
        },
      })
      const labels = wrapper.findAll('.form-label')
      const labelTexts = labels.map((l) => l.text())
      expect(labelTexts.some((t) => t.includes('游戏名'))).toBe(true)
    })
  })
})
