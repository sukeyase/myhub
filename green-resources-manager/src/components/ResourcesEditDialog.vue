<template>
  <Teleport to="body">
    <div v-if="visible" class="modal-overlay" @mousedown="handleOverlayMouseDown">
      <div class="modal-wrapper">
        <div class="modal-content" @mousedown.stop>
          <div class="modal-header">
            <h3>{{ getTitle() }}</h3>
            <button class="btn-close" @click="handleClose" :aria-label="$t('common.close')"><AppIcon name="close" decorative size="14" /></button>
          </div>
          <div class="modal-body">
            <ResourceMetadataForm
              :resource-class="resourceClass"
              :form-data="formData"
              :is-edit-mode="isEditMode"
              :folder-mode="false"
              :is-electron-environment="isElectronEnvironment"
              :enable-engine-auto-detect="enableEngineAutoDetect"
              :enable-screenshot-cover="enableScreenshotCover"
              :enable-first-image-cover="enableFirstImageCover"
              :enable-select-from-folder="enableSelectFromFolder"
              :enable-select-from-folder-covers="enableSelectFromFolderCovers"
              :enable-randomize-thumbnail="enableRandomizeThumbnail"
              :available-tags="availableTags"
              :available-tags-by-field="availableTagsByField"
              @update:formData="formData = $event"
              @video-file-selected="(key, path, data) => $emit('video-file-selected', key, path, data)"
              @use-first-image-cover="(key, data, cb) => $emit('use-first-image-cover', key, data, cb)"
              @select-from-folder-cover="(key, data, cb) => $emit('select-from-folder-cover', key, data, cb)"
              @select-from-folder-covers="(key, data, cb) => $emit('select-from-folder-covers', key, data, cb)"
              @randomize-thumbnail="(key, data, cb) => $emit('randomize-thumbnail', key, data, cb)"
            >
              <template #extra-fields="{ formData: fd, isEditMode: iem }">
                <ResourceOpenWithField
                  v-if="resourceOpenWithFieldDescriptor"
                  :kind="resourceOpenWithFieldDescriptor.kind"
                  :video-folder="resourceOpenWithFieldDescriptor.videoFolder"
                  :model-value="fd.openWith ?? null"
                  @update:model-value="value => setOpenWithDraft(fd, value)"
                />
                <slot name="extra-fields" :formData="fd" :isEditMode="iem" />
              </template>
            </ResourceMetadataForm>
          </div>
          <div class="modal-footer">
            <button class="btn-cancel" @click="handleClose">取消</button>
            <button class="btn-confirm" @click="() => { console.log('[ResourcesEditDialog] 确认按钮被点击，canConfirm:', canConfirm); handleConfirm() }" :disabled="!canConfirm">
              {{ getConfirmButtonText() }}
            </button>
          </div>
        </div>
        <!-- Tag 选择面板：支持多个 FormField_Tags，每个区块对应一个字段 -->
        <TagSelectionPanel
          class="resource-tag-panel"
          :visible="visible"
          :tag-fields="tagFieldsForPanel"
          :available-tags="availableTags"
          @select-tag="handleSelectTag"
        />
      </div>
    </div>
  </Teleport>
</template>

<script lang="ts">
import {computed, nextTick, onBeforeUnmount, onMounted, PropType, watch} from 'vue'
import {useThemePack} from '../composables/themeAssets/useThemeAssets'
import {resolveCover} from '../utils/themeRuntime'
import AppIcon from './common/AppIcon.vue'
import TagSelectionPanel from './TagSelectionPanel.vue'
import ResourceMetadataForm from './ResourceMetadataForm.vue'
import saveManager from '../utils/SaveManager.ts'
import notify from '../utils/NotificationService.ts'
import alertService from '../utils/AlertService.ts'
import {detectGameEngine} from '../utils/GameEngineDetector.ts'
import {
  FormField as FormFieldType,
  FormField_Checkbox,
  FormField_Number,
  FormField_Select,
  FormField_SelectEngine,
  FormField_SelectFile,
  FormField_SelectFolder,
  FormField_SelectGameCover,
  FormField_SelectMangaCover,
  FormField_SelectSingleImageFile,
  FormField_SelectVideoThumbnail,
  FormField_Tags,
  FormField_Text,
  FormField_Textarea
} from '@resources/base/FormField.ts'
import {ResourceField} from '@resources/base/ResourceField.ts'
import {BaseResources} from '@resources/base/ResourcesDataBase.ts'
import {Website} from '../configs/resources/website.ts'
import {SingleImage} from '../configs/resources/singleImage.ts'
import {Manga} from '../configs/resources/manga.ts'
import {Video} from '../configs/resources/video.ts'
import {VideoFolder} from '../configs/resources/videoFolder.ts'
import {normalizeMediaResourceIdentity} from '../utils/mediaResourceIdentity'
import {cloneOpenWithJsonValue} from '../utils/resourceOpenWithSerialization'
import type {ResourceOpenWithKind} from '../types/resourceOpenWith'
import ResourceOpenWithField from './ResourceOpenWithField.vue'
import {FunInput, FunSelect, FunTagInput, FunTextarea} from "../fun-ui";
import FunOption from "../fun-ui/data-input/Select/FunOption.vue";
import FunSelectSlot from "../fun-ui/data-input/Select/FunSelectSlot.vue";

type ResourceOpenWithFieldDescriptor = {
  kind: ResourceOpenWithKind
  canonicalType: string
  videoFolder: boolean
}

const RESOURCE_OPEN_WITH_FIELD_BY_CLASS = new Map<Function, ResourceOpenWithFieldDescriptor>([
  [Website, { kind: 'website', canonicalType: 'website', videoFolder: false }],
  [SingleImage, { kind: 'singleImage', canonicalType: 'singleImage', videoFolder: false }],
  [Manga, { kind: 'manga', canonicalType: 'manga', videoFolder: false }],
  [Video, { kind: 'video', canonicalType: 'video', videoFolder: false }],
  [VideoFolder, { kind: 'video', canonicalType: 'videoFolder', videoFolder: true }],
])

function getResourceOpenWithFieldDescriptor(resourceClass: unknown): ResourceOpenWithFieldDescriptor | null {
  if (typeof resourceClass !== 'function') return null
  const descriptor = RESOURCE_OPEN_WITH_FIELD_BY_CLASS.get(resourceClass)
  if (!descriptor) return null

  try {
    const resource = new (resourceClass as new () => Record<string, unknown>)()
    const rawDefault = resource.resourceType instanceof ResourceField
      ? resource.resourceType.value
      : resource.resourceType
    const defaultIdentity = typeof rawDefault === 'string' ? normalizeMediaResourceIdentity(rawDefault) : null
    if (defaultIdentity !== descriptor.canonicalType) return null
    return descriptor
  } catch {
    return null
  }
}

export default {
  name: 'ResourcesEditDialog',
  components: {
    AppIcon,
    ResourceOpenWithField,
    FunSelectSlot,
    FunOption,
    FunTagInput,
    FunTextarea,
    FunInput,
    FunSelect,
    TagSelectionPanel,
    ResourceMetadataForm
  },
  props: {
    visible: {
      type: Boolean,
      default: false
    },
    mode: {
      type: String as () => 'add' | 'edit',
      default: 'add',
      validator: (value: string) => ['add', 'edit'].includes(value)
    },
    // 资源类构造函数（在 JavaScript/TypeScript 中，类构造函数是 Function 类型）
    resourceClass: {
      type: Function,
      required: true
    } as any,
    // 资源数据（编辑模式）
    resourceData: {
      type: Object,
      default: null
    },
    // 标题配置
    title: {
      type: String,
      default: ''
    },
    addTitle: {
      type: String,
      default: ''
    },
    editTitle: {
      type: String,
      default: ''
    },
    // 确认按钮文本配置
    confirmButtonText: {
      type: String,
      default: ''
    },
    addButtonText: {
      type: String,
      default: '添加'
    },
    editButtonText: {
      type: String,
      default: '保存修改'
    },
    // 功能开关
    isElectronEnvironment: {
      type: Boolean,
      default: false
    },
    enableEngineAutoDetect: {
      type: Boolean,
      default: false
    },
    enableScreenshotCover: {
      type: Boolean,
      default: false
    },
    enableFirstImageCover: {
      type: Boolean,
      default: false
    },
    enableSelectFromFolder: {
      type: Boolean,
      default: false
    },
    enableSelectFromFolderCovers: {
      type: Boolean,
      default: false
    },
    enableRandomizeThumbnail: {
      type: Boolean,
      default: false
    },
    availableTags: {
      type: Array as PropType<(string | { name: string; count?: number })[]>,
      default: () => []
    },
    /** 按字段 key 的候选列表（如 developers / tags），未命中时用 availableTags */
    availableTagsByField: {
      type: Object as PropType<Record<string, (string | { name: string; count?: number })[]>>,
      default: () => ({})
    },
    // 自定义验证函数
    customValidation: {
      type: Function as PropType<(formData: Record<string, any>, isEditMode: boolean) => boolean>,
      default: null
    },
    // 自定义确认处理函数（返回 false 可以阻止默认行为）
    customConfirmHandler: {
      type: Function as PropType<(formData: Record<string, any>, isEditMode: boolean) => Promise<boolean | void>>,
      default: null
    }
  },
  emits: ['close', 'confirm', 'use-first-image-cover', 'select-from-folder-cover', 'select-from-folder-covers', 'randomize-thumbnail', 'video-file-selected'],
  setup(props, {emit}) {
    // Round 5A · B5：主题封面来源——setup 顶层只初始化一次 useThemePack（scope 销毁自动 release）。
    // getImageUrl / computed 中只读 this.themePack（Vue 自动解包），禁止再 acquire / 创建 listener。
    const themePack = useThemePack()

    // Escape 只在本实例可见时接入；同一闭包引用贯穿注册、隐藏和卸载。
    let escapeListenerAttached = false
    const handleDocumentKeydown = (event: KeyboardEvent) => {
      if (!props.visible || event.key !== 'Escape' || event.defaultPrevented || event.cancelBubble) return
      event.preventDefault()
      emit('close')
    }
    const syncEscapeListener = (visible: boolean) => {
      if (visible && !escapeListenerAttached) {
        document.addEventListener('keydown', handleDocumentKeydown)
        escapeListenerAttached = true
      } else if (!visible && escapeListenerAttached) {
        document.removeEventListener('keydown', handleDocumentKeydown)
        escapeListenerAttached = false
      }
    }
    onMounted(() => syncEscapeListener(props.visible))
    watch(() => props.visible, (visible) => syncEscapeListener(visible))
    onBeforeUnmount(() => syncEscapeListener(false))

    // 提取所有 FormField 类型的字段，保持类中定义的顺序
    // 支持两种形式：直接使用 FormField 或使用 ResourceField（从 editType 中提取）
    const formFields = computed(() => {
      // 检查 resourceClass 是否是有效的构造函数
      if (!props.resourceClass || typeof props.resourceClass !== 'function') {
        console.warn('[ResourcesEditDialog] resourceClass is not a constructor:', props.resourceClass)
        return {}
      }
      
      // 创建资源实例用于提取字段定义
      let resourceInstance: any
      try {
        resourceInstance = new props.resourceClass()
      } catch (error) {
        console.error('[ResourcesEditDialog] Failed to create resource instance:', error)
        return {}
      }
      
      const fields: Record<string, FormFieldType> = {}
      // 遍历资源实例的所有属性，保持定义顺序
      for (const key in resourceInstance) {
        const value = (resourceInstance as any)[key]
        if (value instanceof ResourceField) {
          // 如果是 ResourceField，使用其 editType（只有当 editType 不为 null 时才添加）
          if (value.editType) {
            fields[key] = value.editType
          }
        } else if (value instanceof FormFieldType) {
          // 如果是 FormField，直接使用
          fields[key] = value
        }
      }
      return fields
    })
    
    return {
      formFields,
      themePack,
      FormField_Text,
      FormField_Textarea,
      FormField_Number,
      FormField_Select,
      FormField_Tags,
      FormField_Checkbox,
      FormField_SelectEngine,
      FormField_SelectFile,
      FormField_SelectFolder,
      FormField_SelectGameCover,
      FormField_SelectMangaCover,
      FormField_SelectVideoThumbnail,
      FormField_SelectSingleImageFile
    }
  },
  data() {
    // 初始化表单数据的函数（根据字段类型自动生成）
    const initFormData = () => {
      // 检查 resourceClass 是否是有效的构造函数
      if (!this.resourceClass || typeof this.resourceClass !== 'function') {
        console.warn('[ResourcesEditDialog] resourceClass is not a constructor in initFormData:', this.resourceClass)
        return { id: '' }
      }
      
      const resourceInstance = this.createResourceInstance()
      if (!resourceInstance) {
        return { id: '' }
      }
      
      const data: Record<string, any> = { id: '' }
      if (getResourceOpenWithFieldDescriptor(this.resourceClass)) data.openWith = null
      
      // 遍历资源实例的所有属性
      for (const key in resourceInstance) {
        const value = (resourceInstance as any)[key]
        let field: FormFieldType | null = null
        
        // 支持 ResourceField 和 FormField 两种形式
        if (value instanceof ResourceField) {
          field = value.editType
        } else if (value instanceof FormFieldType) {
          field = value
        }
        
        if (field) {
          // 如果 ResourceField 有 defaultValue，优先使用它
          if (value instanceof ResourceField && value.defaultValue !== undefined) {
            data[key] = value.defaultValue
          } else {
            // 根据字段类型初始化默认值
            if (field instanceof FormField_Tags) {
              data[key] = []
            } else if (field instanceof FormField_Checkbox) {
              data[key] = false
            } else if (field instanceof FormField_Number) {
              data[key] = 0
            } else {
              data[key] = ''
            }
          }
        }
      }
      return data
    }
    
    return {
      formData: initFormData(),
      initFormData,
      tagInputRefs: {} as Record<string, any> // 存储标签输入框的 refs
    }
  },
  computed: {
    resourceOpenWithFieldDescriptor(): ResourceOpenWithFieldDescriptor | null {
      return getResourceOpenWithFieldDescriptor(this.resourceClass)
    },
    isEditMode() {
      return this.mode === 'edit'
    },
    canConfirm() {
      // 如果有自定义验证函数，使用自定义验证
      if (this.customValidation) {
        const result = this.customValidation(this.formData, this.isEditMode)
        console.log('[ResourcesEditDialog] canConfirm (customValidation):', result, 'formData:', this.formData)
        return result
      }
      
      // 默认验证：编辑模式只需要有ID即可，添加模式需要必填字段
      if (this.isEditMode) {
        return true
      }
      
      // 检查必填字段
      const resourceInstance = this.createResourceInstance()
      if (!resourceInstance) return false
      
      for (const key in resourceInstance) {
        const value = (resourceInstance as any)[key]
        let field: FormFieldType | null = null
        
        // 支持 ResourceField 和 FormField 两种形式
        if (value instanceof ResourceField) {
          field = value.editType
        } else if (value instanceof FormFieldType) {
          field = value
        }
        
        if (field && field.required) {
          const formValue = this.formData[key]
          if (!formValue || (typeof formValue === 'string' && formValue.trim() === '') || 
              (Array.isArray(formValue) && formValue.length === 0)) {
            console.log('[ResourcesEditDialog] canConfirm (required field missing):', key, formValue)
            return false
          }
        }
      }
      return true
    },
    // 为 TagSelectionPanel 提供带当前值的标签字段列表（必须是 computed，否则子组件收到的是函数）
    tagFieldsForPanel(): { key: string; label: string; currentTags: string[]; availableTags: (string | { name: string; count?: number })[] }[] {
      return this.getTagsFields().map(({ key, label }) => ({
        key,
        label,
        currentTags: Array.isArray(this.formData[key]) ? this.formData[key] : [],
        availableTags: Array.isArray(this.availableTagsByField?.[key]) ? this.availableTagsByField[key] : (this.availableTags || [])
      }))
    },
    // 当前表单是否可解析出游戏截图文件夹路径（用于游戏封面两个按钮的 disabled）
    canGetGameScreenshotFolderPath(): boolean {
      const resourceInstance = this.createResourceInstance()
      if (!resourceInstance) return false
      let hasGameCover = false
      let nameKey = ''
      for (const key in resourceInstance) {
        const value = (resourceInstance as any)[key]
        let field: FormFieldType | null = null
        if (value instanceof ResourceField) field = value.editType
        else if (value instanceof FormFieldType) field = value
        if (field instanceof FormField_SelectGameCover) hasGameCover = true
        if (field instanceof FormField_Text && !nameKey) nameKey = key
      }
      if (!hasGameCover || !nameKey) return false
      const gameName = (this.formData[nameKey] || '').trim()
      const hasName = gameName !== ''
      const hasPath = this.getExecutablePathValue().trim() !== ''
      if (this.isEditMode) return hasName && !!this.formData.id
      return hasName || hasPath
    }
  },
  watch: {
    visible(newVal) {
      if (newVal) {
        // 使用 nextTick 确保 props 已经更新
        nextTick(() => {
          // 确保 resourceClass 存在后再执行操作
          if (!this.resourceClass || typeof this.resourceClass !== 'function') {
            console.warn('[ResourcesEditDialog] visible changed but resourceClass is not available yet:', this.resourceClass)
            return
          }
          
          if (this.isEditMode && this.resourceData) {
            this.loadResourceData()
          } else {
            this.resetForm()
          }
        })
      }
    },
    resourceData: {
      handler(newVal) {
        if (newVal && this.visible && this.isEditMode) {
          // 确保 resourceClass 存在后再执行操作
          if (!this.resourceClass || typeof this.resourceClass !== 'function') {
            console.warn('[ResourcesEditDialog] resourceData changed but resourceClass is not available yet')
            return
          }
          this.loadResourceData()
        }
      },
      immediate: true
    },
    resourceClass: {
      handler(newVal) {
        // 资源类变化时重新初始化表单
        if (newVal && typeof newVal === 'function') {
          this.formData = this.initFormData()
        } else {
          console.warn('[ResourcesEditDialog] resourceClass changed but is not a valid constructor:', newVal)
        }
      }
    }
  },
  methods: {
    // 安全地创建资源实例的辅助方法
    createResourceInstance() {
      if (!this.resourceClass || typeof this.resourceClass !== 'function') {
        console.warn('[ResourcesEditDialog] resourceClass is not a constructor:', this.resourceClass)
        return null
      }
      try {
        return new this.resourceClass()
      } catch (error) {
        console.error('[ResourcesEditDialog] Failed to create resource instance:', error)
        return null
      }
    },
    getTitle() {
      const config = (this.resourceClass as any)?.editDialogConfig
      if (this.isEditMode) {
        return config?.editTitle || '编辑资源'
      }
      return config?.addTitle || '添加资源'
    },
    getConfirmButtonText() {
      if (this.confirmButtonText) return this.confirmButtonText
      return this.isEditMode ? this.editButtonText : this.addButtonText
    },
    // 判断是否是封面字段
    isCoverField(field: FormFieldType): boolean {
      return field instanceof FormField_SelectGameCover || 
             field instanceof FormField_SelectMangaCover ||
             field instanceof FormField_SelectVideoThumbnail ||
             (field instanceof FormField_SelectFile && 
              'filters' in field && 
              Array.isArray(field.filters) &&
              field.filters.some((f: any) => 
                f.extensions && f.extensions.some((ext: string) => 
                  ['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext.toLowerCase())
                )
              ))
    },
    // 判断是否是可执行文件字段
    isExecutableFileField(field: FormFieldType): boolean {
      return field instanceof FormField_SelectFile && 
             'filters' in field && 
             Array.isArray(field.filters) &&
             field.filters.some((f: any) => 
               f.extensions && f.extensions.some((ext: string) => 
                 ['exe', 'dll', '*'].includes(ext.toLowerCase())
               )
             )
    },
    // 获取可执行文件路径的值（用于引擎自动识别等功能）
    getExecutablePathValue(): string {
      const resourceInstance = this.createResourceInstance()
      if (!resourceInstance) return ''
      
      for (const key in resourceInstance) {
        const value = (resourceInstance as any)[key]
        let field: FormFieldType | null = null
        
        // 支持 ResourceField 和 FormField 两种形式
        if (value instanceof ResourceField) {
          field = value.editType
        } else if (value instanceof FormFieldType) {
          field = value
        }
        
        if (field instanceof FormField_SelectFile && this.isExecutableFileField(field)) {
          return this.formData[key] || ''
        }
      }
      return ''
    },
    // 获取文件夹路径的值（用于漫画封面选择等功能）
    getFolderPathValue(): string {
      const resourceInstance = this.createResourceInstance()
      if (!resourceInstance) return ''
      
      for (const key in resourceInstance) {
        const value = (resourceInstance as any)[key]
        let field: FormFieldType | null = null
        
        // 支持 ResourceField 和 FormField 两种形式
        if (value instanceof ResourceField) {
          field = value.editType
        } else if (value instanceof FormFieldType) {
          field = value
        }
        
        if (field instanceof FormField_SelectFolder || 
            (field instanceof FormField_SelectFile && (key === 'folderPath' || key === 'resourcePath'))) {
          return this.formData[key] || ''
        }
      }
      return ''
    },
    // 获取文件路径的值（用于视频缩略图等功能）
    getFilePathValue(): string {
      const resourceInstance = this.createResourceInstance()
      if (!resourceInstance) return ''
      
      for (const key in resourceInstance) {
        const value = (resourceInstance as any)[key]
        let field: FormFieldType | null = null
        
        // 支持 ResourceField 和 FormField 两种形式
        if (value instanceof ResourceField) {
          field = value.editType
        } else if (value instanceof FormFieldType) {
          field = value
        }
        
        if (field instanceof FormField_SelectFile && (key === 'filePath' || key === 'resourcePath')) {
          return this.formData[key] || ''
        }
      }
      return ''
    },
    // 获取所有 FormField_Tags 字段（用于 TagSelectionPanel 多区块展示）
    getTagsFields(): { key: string; label: string }[] {
      const resourceInstance = this.createResourceInstance()
      if (!resourceInstance) return []
      const list: { key: string; label: string }[] = []
      for (const key in resourceInstance) {
        const value = (resourceInstance as any)[key]
        let field: FormFieldType | null = null
        if (value instanceof ResourceField) {
          field = value.editType
        } else if (value instanceof FormFieldType) {
          field = value
        }
        if (field instanceof FormField_Tags) {
          list.push({ key, label: field.fieldName })
        }
      }
      return list
    },
    // 获取字段标签（必填字段加 *，非必填字段不加标识）
    getFieldLabel(key: string, field: FormFieldType | null): string {
      if (!field) {
        return key
      }
      const fieldName = field.fieldName
      const isRequired = field.required === true
      
      return isRequired ? `${fieldName} *` : fieldName
    },
    // 获取字段占位符
    getFieldPlaceholder(key: string, field: FormFieldType): string {
      if (field instanceof FormField_Select) {
        return `请选择${field.fieldName}`
      }
      if (field instanceof FormField_Textarea) {
        return '输入简介或描述...'
      }
      if (field instanceof FormField_SelectFile) {
        return `选择${field.fieldName}`
      }
      if (field instanceof FormField_SelectFolder) {
        return `选择${field.fieldName}`
      }
      return `请输入${field.fieldName}`
    },
    // 获取选择字段的选项（用于 SELECT 类型）
    getSelectOptions(key: string, field: FormFieldType): Array<{ value: string; label: string; icon: string | null }> {
      if ('options' in field && Array.isArray((field as any).options)) {
        if ((field as any).options.every((element: any) => typeof element === 'string')) {
          return (field as any).options.map((option: string) => ({
            value: option,
            label: option
          }))
        } else if ((field as any).options.every((element: any) => typeof element === 'object')) {
          return (field as any).options.map((option: any) => ({
            value: option.name,
            label: option.name,
            icon: option.icon
          }))
        }
      }
      return []
    },
    resetForm() {
      // 确保 resourceClass 存在
      if (!this.resourceClass || typeof this.resourceClass !== 'function') {
        console.warn('[ResourcesEditDialog] Cannot reset form: resourceClass is not available')
        return
      }
      
      const initData = this.initFormData()
      initData.id = this.formData.id || ''
      this.formData = initData
    },
    loadResourceData() {
      if (!this.resourceData) return
      
      // 确保 resourceClass 存在
      if (!this.resourceClass || typeof this.resourceClass !== 'function') {
        console.warn('[ResourcesEditDialog] Cannot load resource data: resourceClass is not available')
        return
      }
      
      const initData = this.initFormData()
      
      // 确保 id 是字符串值，而不是 ResourceField 对象
      const resourceDataId = this.resourceData.id
      initData.id = resourceDataId instanceof ResourceField 
        ? resourceDataId.value 
        : (resourceDataId || '')
      
      console.log('[ResourcesEditDialog] loadResourceData 开始加载:', {
        resourceData: this.resourceData,
        resourceDataKeys: Object.keys(this.resourceData || {}),
        initDataKeys: Object.keys(initData)
      })
      
      const resourceInstance = this.createResourceInstance()
      if (!resourceInstance) return

      if (getResourceOpenWithFieldDescriptor(this.resourceClass)) {
        const storedOpenWith = (this.resourceData as any).openWith
        const openWithValue = storedOpenWith instanceof ResourceField
          ? storedOpenWith.value
          : storedOpenWith
        initData.openWith = openWithValue === undefined ? null : cloneOpenWithJsonValue(openWithValue)
      }
      
      // 首先加载类中定义的字段
      for (const key in resourceInstance) {
        const value = (resourceInstance as any)[key]
        let field: FormFieldType | null = null
        
        // 支持 ResourceField 和 FormField 两种形式
        if (value instanceof ResourceField) {
          field = value.editType
        } else if (value instanceof FormFieldType) {
          field = value
        }
        
        if (field) {
          let resourceValue = (this.resourceData as any)[key]
          
          // 如果 resourceValue 是 ResourceField 对象，提取其 value
          if (resourceValue instanceof ResourceField) {
            resourceValue = resourceValue.value
          }
          
          // 向后兼容：如果字段是 coverPath 但没有值，尝试从 image 字段读取（游戏封面字段迁移）
          if (key === 'coverPath' && (!resourceValue || resourceValue === '') && (this.resourceData as any).image) {
            const imageValue = (this.resourceData as any).image
            resourceValue = imageValue instanceof ResourceField ? imageValue.value : imageValue
          }
          
          if (resourceValue !== undefined && resourceValue !== null) {
            if (field instanceof FormField_Tags && Array.isArray(resourceValue)) {
              initData[key] = [...resourceValue]
            } else if (field instanceof FormField_Checkbox && typeof resourceValue === 'boolean') {
              initData[key] = resourceValue
            } else if (field instanceof FormField_Number && (typeof resourceValue === 'number' || typeof resourceValue === 'string')) {
              initData[key] = typeof resourceValue === 'number' ? resourceValue : Number(resourceValue) || 0
            } else if (typeof resourceValue === 'string' || typeof resourceValue === 'number' || typeof resourceValue === 'boolean') {
              initData[key] = resourceValue
            }
          }
        }
      }
      
      // 然后保留其他不在类中定义但在 resourceData 中的字段（如 duration）
      // 这些字段不会显示在表单中，但会在确认时保留
      for (const key in this.resourceData) {
        if (!(key in initData) && key !== 'id' && key !== 'fileExists') {
          let value = (this.resourceData as any)[key]
          // 如果值是 ResourceField 对象，提取其 value
          if (value instanceof ResourceField) {
            value = value.value
          }
          initData[key] = value
        }
      }
      
      this.formData = initData
    },
    handleClose() {
      this.$emit('close')
    },
    setOpenWithDraft(formData: Record<string, unknown>, value: unknown) {
      formData.openWith = cloneOpenWithJsonValue(value)
    },
    handleOverlayMouseDown(event: MouseEvent) {
      if (event.target === event.currentTarget) {
        this.handleClose()
      }
    },
    async handleBrowseFile(key: string, field: FormFieldType) {
      try {
        if (!(field instanceof FormField_SelectFile) && !(field instanceof FormField_SelectSingleImageFile)) return
        
        if (!this.isElectronEnvironment || !window.electronAPI) {
          await alertService.warning('当前环境不支持文件选择功能，请在 Electron 环境中使用')
          return
        }

        const electronAPI = window.electronAPI
        const filters = field.filters || []

        if (!electronAPI.selectFileWithExtensions) {
          await alertService.error('当前环境不支持根据扩展名选择文件功能')
          return
        }

        const filePath = await electronAPI.selectFileWithExtensions(filters, null, `选择${field.fieldName}`)

        if (filePath) {
          if (filters && filters.length > 0) {
            const fileExt = this.getFileExtension(filePath).toLowerCase()
            const allAllowedExtensions: string[] = []
            let hasWildcard = false
            
            filters.forEach((filter: any) => {
              if (filter.extensions) {
                filter.extensions.forEach((ext: string) => {
                  const normalized = ext.startsWith('.') ? ext.substring(1).toLowerCase() : ext.toLowerCase()
                  if (normalized === '*' || normalized === '其他') {
                    hasWildcard = true
                  } else {
                    allAllowedExtensions.push(normalized)
                  }
                })
              }
            })
            
            if (!hasWildcard && !allAllowedExtensions.includes(fileExt)) {
              await alertService.warning(`文件扩展名 .${fileExt} 不在允许的列表中。允许的扩展名: ${allAllowedExtensions.map(e => `.${e}`).join(', ')}`)
              return
            }
          }

          this.formData[key] = filePath
          
          // 如果是可执行文件字段，自动提取名称（如果名称字段为空）
          if (this.isExecutableFileField(field)) {
            const resourceInstance = this.createResourceInstance()
            if (resourceInstance) {
              for (const nameKey in resourceInstance) {
                const value = (resourceInstance as any)[nameKey]
                let nameField: FormFieldType | null = null
                
                // 支持 ResourceField 和 FormField 两种形式
                if (value instanceof ResourceField) {
                  nameField = value.editType
                } else if (value instanceof FormFieldType) {
                  nameField = value
                }
                
                if (nameField instanceof FormField_Text && 
                    (this.formData[nameKey] || '').trim() === '') {
                  this.formData[nameKey] = this.extractGameNameFromPath(filePath)
                  break
                }
              }
            }
          }
          
          // 如果是图片文件字段（单图片模式），自动提取图片名称（如果名称字段为空）
          if (this.isImageFile(filePath) && (key === 'folderPath' || key === 'resourcePath')) {
            const resourceInstance = this.createResourceInstance()
            if (resourceInstance) {
              for (const nameKey in resourceInstance) {
                const value = (resourceInstance as any)[nameKey]
                let nameField: FormFieldType | null = null
                
                // 支持 ResourceField 和 FormField 两种形式
                if (value instanceof ResourceField) {
                  nameField = value.editType
                } else if (value instanceof FormFieldType) {
                  nameField = value
                }
                
                if (nameField instanceof FormField_Text && 
                    (this.formData[nameKey] || '').trim() === '') {
                  // 从文件名提取名称（不含扩展名）
                  const fileName = filePath.split(/[\\/]/).pop() || ''
                  this.formData[nameKey] = fileName.replace(/\.[^/.]+$/, '')
                  break
                }
              }
            }
          }
          
          // 如果是视频文件字段，触发事件让父组件处理（提取名称、获取时长、生成缩略图等）
          if ((key === 'filePath' || key === 'resourcePath') && this.isVideoFile(filePath)) {
            this.$emit('video-file-selected', key, filePath, this.formData)
          }
        }
      } catch (error: any) {
        console.error('选择文件失败:', error)
        await alertService.error(`选择文件失败: ${error.message || '未知错误'}`)
      }
    },
    async handleBrowseFolder(key: string, field: FormFieldType) {
      try {
        if (!(field instanceof FormField_SelectFolder)) return
        
        if (!this.isElectronEnvironment || !window.electronAPI) {
          await alertService.warning('当前环境不支持文件夹选择功能，请在 Electron 环境中使用')
          return
        }

        const electronAPI = window.electronAPI
        if (!electronAPI.selectFolder) {
          await alertService.error('当前环境不支持文件夹选择功能')
          return
        }

        const result = await electronAPI.selectFolder()

        if (result && result.success && result.path) {
          this.formData[key] = result.path
        } else if (result && !result.success) {
          await alertService.warning(result.error || '未选择文件夹')
        }
      } catch (error: any) {
        console.error('选择文件夹失败:', error)
        await alertService.error(`选择文件夹失败: ${error.message || '未知错误'}`)
      }
    },
    getFileExtension(filePath: string): string {
      const lastDot = filePath.lastIndexOf('.')
      if (lastDot === -1 || lastDot === filePath.length - 1) {
        return ''
      }
      return filePath.substring(lastDot + 1)
    },
    isImageFile(filePath: string): boolean {
      if (!filePath) return false
      const imageExtensions = ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.svg', 'jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg']
      const fileExt = this.getFileExtension(filePath).toLowerCase()
      return imageExtensions.includes(fileExt) || imageExtensions.includes(`.${fileExt}`)
    },
    isVideoFile(filePath: string): boolean {
      if (!filePath) return false
      const videoExtensions = ['.mp4', '.avi', '.mkv', '.mov', '.wmv', '.flv', '.webm', '.m4v', 'mp4', 'avi', 'mkv', 'mov', 'wmv', 'flv', 'webm', 'm4v']
      const fileExt = this.getFileExtension(filePath).toLowerCase()
      return videoExtensions.includes(fileExt) || videoExtensions.includes(`.${fileExt}`)
    },
    /** 从资源实例读取 resourceType（支持 ResourceField / 原始字符串 / 带 value 的对象） */
    getResourceTypeValue(): string {
      const ri = this.createResourceInstance()
      if (!ri) return ''
      const rt = (ri as any).resourceType
      if (rt instanceof ResourceField) {
        const v = rt.value ?? rt.defaultValue
        return typeof v === 'string' ? v : ''
      }
      if (typeof rt === 'string') return rt
      if (rt && typeof rt === 'object' && ('value' in rt || 'defaultValue' in rt)) {
        const v = (rt as any).value ?? (rt as any).defaultValue
        return typeof v === 'string' ? v : ''
      }
      return ''
    },
    getImageUrl(filePath: string): string {
      if (!filePath || (typeof filePath === 'string' && filePath.trim() === '')) {
        // 路径为空/不可用：有明确 resourceType 用对应类型主题封面；否则 generic/other 封面。
        // 只读 this.themePack（setup 已取得一次），禁止在此 acquire / 创建 listener。
        const resourceType = this.getResourceTypeValue()
        const themeId = this.themePack
        return resourceType
          ? resolveCover(resourceType, { themeId })
          : resolveCover('other', { themeId })
      }
      if (filePath.startsWith('http://') || filePath.startsWith('https://')) {
        return filePath
      }
      if (filePath.startsWith('data:') || filePath.startsWith('file:')) {
        return filePath
      }
      const normalizedPath = String(filePath).replace(/\\/g, '/')
      return `file:///${normalizedPath}`
    },
    extractGameNameFromPath(filePath: string) {
      const fileName = filePath.split(/[\\/]/).pop() || ''
      const nameWithoutExt = fileName.replace(/\.[^/.]+$/, '')

      let cleanName = nameWithoutExt
        .replace(/\.exe$/i, '')
        .replace(/\.swf$/i, '')
        .replace(/\.bat$/i, '')
        .replace(/\.zip$/i, '')
        .replace(/\.rar$/i, '')
        .replace(/\.7z$/i, '')
        .replace(/\.tar$/i, '')
        .replace(/\.gz$/i, '')
        .replace(/\.bz2$/i, '')
        .replace(/\.xz$/i, '')
        .replace(/^game[-_\s]*/i, '')
        .replace(/[-_\s]+/g, ' ')
        .trim()

      if (!cleanName) {
        cleanName = nameWithoutExt
      }

      return cleanName.charAt(0).toUpperCase() + cleanName.slice(1)
    },
    async handleBrowseImage(key: string) {
      const resourceInstance = this.createResourceInstance()
      if (!resourceInstance) return
      
      for (const fieldKey in resourceInstance) {
        const value = (resourceInstance as any)[fieldKey]
        let field: FormFieldType | null = null
        
        // 支持 ResourceField 和 FormField 两种形式
        if (value instanceof ResourceField) {
          field = value.editType
        } else if (value instanceof FormFieldType) {
          field = value
        }
        
        if (fieldKey === key && (field instanceof FormField_SelectFile || field instanceof FormField_SelectSingleImageFile || this.isCoverField(field))) {
          if (field instanceof FormField_SelectFile || field instanceof FormField_SelectSingleImageFile) {
            await this.handleBrowseFile(key, field)
          } else {
            // 封面字段使用图片文件选择
            const coverField = new FormField_SelectFile('封面', [
              { name: '图片文件', extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg'] }
            ])
            await this.handleBrowseFile(key, coverField)
          }
          break
        }
      }
    },
    async handleUseScreenshotAsCover(key: string) {
      try {
        const resourceInstance = this.createResourceInstance()
        if (!resourceInstance) return
        
        let nameKey = ''
        for (const fieldKey in resourceInstance) {
          const value = (resourceInstance as any)[fieldKey]
          let field: FormFieldType | null = null
          
          // 支持 ResourceField 和 FormField 两种形式
          if (value instanceof ResourceField) {
            field = value.editType
          } else if (value instanceof FormFieldType) {
            field = value
          }
          
          if (field instanceof FormField_Text) {
            nameKey = fieldKey
            break
          }
        }
        const resourceName = nameKey ? (this.formData[nameKey] || '').trim() : ''

        if (this.isEditMode) {
          if (!resourceName) {
            await alertService.warning('请先输入游戏名称', '提示')
            return
          }

          if (!this.formData.id) {
            await alertService.warning('游戏ID不存在，无法打开截图文件夹', '提示')
            return
          }

          const { getGameScreenshotFolderPath } = await import('../composables/game/useGameScreenshot')
          const gameScreenshotPath = await getGameScreenshotFolderPath(
            this.formData.id,
            resourceName,
            this.isElectronEnvironment
          )

          if (this.isElectronEnvironment && window.electronAPI && window.electronAPI.ensureDirectory) {
            try {
              await window.electronAPI.ensureDirectory(gameScreenshotPath)
            } catch (error) {
              console.warn('确保截图文件夹存在时出错:', error)
            }
          }

          if (this.isElectronEnvironment && window.electronAPI) {
            if (window.electronAPI.selectScreenshotImage) {
              const filePath = await window.electronAPI.selectScreenshotImage(gameScreenshotPath)
              if (filePath) {
                this.formData[key] = filePath
                notify.native('设置成功', '已选择截图作为封面')
              }
            } else if (window.electronAPI.selectImageFile) {
              const filePath = await window.electronAPI.selectImageFile(gameScreenshotPath)
              if (filePath) {
                this.formData[key] = filePath
                notify.native('设置成功', '已选择截图作为封面')
              }
            }
          } else {
            await alertService.warning('当前环境不支持选择图片功能', '提示')
          }
        } else {
          const executablePath = this.getExecutablePathValue()
          if (!resourceName && !executablePath) {
            await alertService.warning('请先输入游戏名称或选择可执行文件')
            return
          }

          let finalName = resourceName
          if (!finalName && executablePath) {
            finalName = this.extractGameNameFromPath(executablePath)
          }

          if (!finalName) {
            await alertService.error('无法确定游戏名称')
            return
          }

          const settings = await saveManager.loadSettings()

          let baseScreenshotsPath = ''
          if (settings.screenshotLocation === 'default') {
            baseScreenshotsPath = `${saveManager.dataDirectory}/Game/Screenshots`
          } else if (settings.screenshotLocation === 'custom') {
            baseScreenshotsPath = settings.screenshotsPath || ''
          } else {
            baseScreenshotsPath = settings.screenshotsPath || `${saveManager.dataDirectory}/Game/Screenshots`
          }

          if (!baseScreenshotsPath || baseScreenshotsPath.trim() === '') {
            baseScreenshotsPath = `${saveManager.dataDirectory}/Game/Screenshots`
          }

          let folderName = 'Screenshots'
          if (finalName && finalName !== 'Screenshot') {
            folderName = finalName.replace(/[<>:"/\\|?*]/g, '_').trim()
            if (!folderName) {
              folderName = 'Screenshots'
            }
          }

          const gameScreenshotPath = `${baseScreenshotsPath}/${folderName}`.replace(/\\/g, '/')

          if (this.isElectronEnvironment && window.electronAPI && window.electronAPI.ensureDirectory) {
            try {
              await window.electronAPI.ensureDirectory(gameScreenshotPath)
            } catch (error) {
              console.warn('确保截图文件夹存在时出错:', error)
            }
          }

          if (this.isElectronEnvironment && window.electronAPI) {
            if (window.electronAPI.selectScreenshotImage) {
              const filePath = await window.electronAPI.selectScreenshotImage(gameScreenshotPath)
              if (filePath) {
                this.formData[key] = filePath
                notify.native('设置成功', '已选择截图作为封面')
              }
            } else if (window.electronAPI.selectImageFile) {
              const filePath = await window.electronAPI.selectImageFile(gameScreenshotPath)
              if (filePath) {
                this.formData[key] = filePath
                notify.native('设置成功', '已选择截图作为封面')
              }
            }
          } else {
            await alertService.warning('当前环境不支持选择图片功能')
          }
        }
      } catch (error: any) {
        console.error('选择截图作为封面失败:', error)
        await alertService.error(`选择截图失败: ${error.message}`)
      }
    },
    /** 获取当前表单对应的游戏截图文件夹路径（编辑用 id+name，添加用 name 或可执行路径推导） */
    async getGameScreenshotFolderPathForForm(): Promise<string | null> {
      const resourceInstance = this.createResourceInstance()
      if (!resourceInstance) return null
      let nameKey = ''
      for (const fieldKey in resourceInstance) {
        const value = (resourceInstance as any)[fieldKey]
        let field: FormFieldType | null = null
        if (value instanceof ResourceField) field = value.editType
        else if (value instanceof FormFieldType) field = value
        if (field instanceof FormField_Text) {
          nameKey = fieldKey
          break
        }
      }
      const resourceName = (nameKey ? (this.formData[nameKey] || '') : '').trim()
      if (this.isEditMode) {
        if (!resourceName || !this.formData.id) return null
        const { getGameScreenshotFolderPath } = await import('../composables/game/useGameScreenshot')
        return await getGameScreenshotFolderPath(this.formData.id, resourceName, this.isElectronEnvironment)
      }
      const executablePath = this.getExecutablePathValue().trim()
      if (!resourceName && !executablePath) return null
      let finalName = resourceName || this.extractGameNameFromPath(executablePath)
      if (!finalName) return null
      const settings = await saveManager.loadSettings()
      let base = ''
      if (settings.screenshotLocation === 'default') {
        base = `${saveManager.dataDirectory}/Game/Screenshots`
      } else if (settings.screenshotLocation === 'custom') {
        base = settings.screenshotsPath || ''
      } else {
        base = settings.screenshotsPath || `${saveManager.dataDirectory}/Game/Screenshots`
      }
      if (!base?.trim()) base = `${saveManager.dataDirectory}/Game/Screenshots`
      const folderName = finalName.replace(/[<>:"/\\|?*]/g, '_').trim() || 'Screenshots'
      return `${base}/${folderName}`.replace(/\\/g, '/')
    },
    async handleUseFirstImageAsGameCover(key: string) {
      if (!this.isElectronEnvironment || !window.electronAPI?.listImageFiles) {
        notify.toast('warning', '设置失败', '当前环境不支持')
        return
      }
      const folderPath = await this.getGameScreenshotFolderPathForForm()
      if (!folderPath) {
        notify.toast('error', '设置失败', this.isEditMode ? '请先输入游戏名称并保存过（需有游戏ID）' : '请先输入游戏名称或选择可执行文件')
        return
      }
      try {
        if (window.electronAPI.ensureDirectory) await window.electronAPI.ensureDirectory(folderPath)
        const resp = await window.electronAPI.listImageFiles(folderPath)
        if (resp?.success && resp.files?.length > 0) {
          this.formData[key] = resp.files[0]
          notify.toast('success', '设置成功', '已使用第一张图片作为封面')
        } else {
          notify.toast('warning', '设置失败', '该游戏截图文件夹中没有找到图片')
        }
      } catch (e: any) {
        console.error('选择第一张封面失败:', e)
        notify.toast('error', '设置失败', e?.message || '操作失败')
      }
    },
    async handleSelectFromGameCoverFolder(key: string) {
      if (!this.isElectronEnvironment || !window.electronAPI) {
        notify.toast('warning', '设置失败', '当前环境不支持')
        return
      }
      const folderPath = await this.getGameScreenshotFolderPathForForm()
      if (!folderPath) {
        notify.toast('error', '设置失败', this.isEditMode ? '请先输入游戏名称并保存过（需有游戏ID）' : '请先输入游戏名称或选择可执行文件')
        return
      }
      try {
        if (window.electronAPI.ensureDirectory) await window.electronAPI.ensureDirectory(folderPath)
        let filePath: string | null = null
        if (window.electronAPI.selectScreenshotImage) {
          filePath = await window.electronAPI.selectScreenshotImage(folderPath)
        } else if (window.electronAPI.selectImageFile) {
          filePath = await window.electronAPI.selectImageFile(folderPath)
        }
        if (filePath) {
          this.formData[key] = filePath
          notify.toast('success', '设置成功', '已从封面文件夹选择')
        }
      } catch (e: any) {
        console.error('从封面文件夹选择失败:', e)
        notify.toast('error', '设置失败', e?.message || '操作失败')
      }
    },
    async handleUseFirstImageAsCover(key: string) {
      const folderPath = this.getFolderPathValue()
      if (!folderPath || !folderPath.trim()) {
        notify.toast('error', '设置失败', '请先选择漫画文件夹')
        return
      }
      if (this.isElectronEnvironment && window.electronAPI?.listImageFiles) {
        try {
          const resp = await window.electronAPI.listImageFiles(folderPath.trim())
          if (resp?.success && resp.files?.length > 0) {
            this.formData[key] = resp.files[0]
            notify.toast('success', '设置成功', '已使用第一张图片作为封面')
          } else {
            notify.toast('warning', '设置失败', '文件夹中没有找到图片文件')
          }
        } catch (e: any) {
          console.error('使用第一张图片作为封面失败:', e)
          notify.toast('error', '设置失败', e?.message || '操作失败')
        }
        return
      }
      this.$emit('use-first-image-cover', key, this.formData, (coverPath: string) => {
        if (coverPath) this.formData[key] = coverPath
      })
    },
    async handleSelectFromFolder(key: string) {
      const folderPath = this.getFolderPathValue()
      if (!folderPath || !folderPath.trim()) {
        notify.toast('error', '设置失败', '请先选择漫画文件夹')
        return
      }
      if (this.isElectronEnvironment && window.electronAPI) {
        try {
          let filePath: string | null = null
          if (window.electronAPI.selectScreenshotImage) {
            filePath = await window.electronAPI.selectScreenshotImage(folderPath.trim())
          } else if (window.electronAPI.selectImageFile) {
            filePath = await window.electronAPI.selectImageFile(folderPath.trim())
          }
          if (filePath) {
            this.formData[key] = filePath
            notify.toast('success', '设置成功', '已从文件夹选择封面')
          }
        } catch (e: any) {
          console.error('从文件夹选择封面失败:', e)
          notify.toast('error', '设置失败', e?.message || '操作失败')
        }
        return
      }
      this.$emit('select-from-folder-cover', key, this.formData, (coverPath: string) => {
        if (coverPath) this.formData[key] = coverPath
      })
    },
    async handleSelectFromFolderCovers(key: string) {
      // 这个功能需要在父组件中实现，通过事件或插槽
      // 父组件应该通过回调或事件更新缩略图（从文件夹的 Covers 子目录选择）
      this.$emit('select-from-folder-covers', key, this.formData, (thumbnailPath: string) => {
        if (thumbnailPath) {
          this.formData[key] = thumbnailPath
        }
      })
    },
    async handleRandomizeThumbnail(key: string) {
      // 这个功能需要在父组件中实现，通过事件或插槽
      // 父组件应该通过回调或事件更新缩略图
      this.$emit('randomize-thumbnail', key, this.formData, (thumbnailPath: string) => {
        if (thumbnailPath) {
          this.formData[key] = thumbnailPath
        }
      })
    },
    handleClearCover(key: string) {
      this.formData[key] = ''
    },
    async handleAutoDetectEngine() {
      const executablePath = this.getExecutablePathValue()
      if (!executablePath) {
        notify.toast('warning', '无法识别', '请先选择游戏文件')
        return
      }

      if (!this.isElectronEnvironment || !window.electronAPI || !window.electronAPI.listFiles) {
        notify.toast('warning', '无法识别', '当前环境不支持自动识别功能')
        return
      }

      try {
        notify.toast('info', '正在识别', '正在分析游戏目录结构...')
        
        const gamePath = executablePath.trim()
        const detectedEngine = await detectGameEngine(gamePath)
        
        if (detectedEngine) {
          const resourceInstance = this.createResourceInstance()
          if (!resourceInstance) return
          
          for (const key in resourceInstance) {
            const value = (resourceInstance as any)[key]
            let field: FormFieldType | null = null
            
            // 支持 ResourceField 和 FormField 两种形式
            if (value instanceof ResourceField) {
              field = value.editType
            } else if (value instanceof FormFieldType) {
              field = value
            }
            
            if (field instanceof FormField_SelectEngine) {
              this.formData[key] = detectedEngine
              notify.toast('success', '识别成功', `已识别为 ${detectedEngine}`)
              break
            }
          }
        } else {
          notify.toast('warning', '识别失败', '无法自动识别游戏引擎，请手动选择')
        }
      } catch (error: any) {
        console.error('自动识别引擎失败:', error)
        notify.toast('error', '识别失败', `识别过程中发生错误: ${error.message}`)
      }
    },
    async handleConfirm() {
      if (!this.visible) return
      if (!this.canConfirm) {
        console.warn('[ResourcesEditDialog] 确认按钮被禁用，canConfirm:', this.canConfirm)
        return
      }

      try {
        // 如果有自定义确认处理函数，先执行它
        if (this.customConfirmHandler) {
          const result = await this.customConfirmHandler(this.formData, this.isEditMode)
          if (result === false) {
            // 返回 false 表示阻止默认行为
            console.log('[ResourcesEditDialog] customConfirmHandler 返回 false，阻止默认行为')
            return
          }
        }

        const resourceInstance = this.createResourceInstance()
        if (!resourceInstance) {
          console.error('[ResourcesEditDialog] Cannot create resource instance for confirmation')
          return
        }
        
        // 确保 id 是字符串值，而不是 ResourceField 对象
        let resourceId: string
        
        // 首先检查 formData.id，确保它是字符串值
        const formDataId = this.formData.id
        if (formDataId) {
          // 如果 formData.id 是 ResourceField，提取其 value；否则转换为字符串
          resourceId = formDataId instanceof ResourceField 
            ? String(formDataId.value || '')
            : String(formDataId)
        } else if (this.isEditMode && this.resourceData?.id) {
          // 如果 resourceData.id 是 ResourceField，提取其 value；否则直接使用
          const idValue = this.resourceData.id instanceof ResourceField 
            ? this.resourceData.id.value 
            : this.resourceData.id
          resourceId = String(idValue || '')
        } else {
          resourceId = Date.now().toString()
        }
        
        console.log('[ResourcesEditDialog] 构建 resource 对象:', {
          formDataId: this.formData.id,
          formDataIdType: typeof this.formData.id,
          formDataIdIsResourceField: this.formData.id instanceof ResourceField,
          resourceDataId: this.resourceData?.id,
          resourceDataIdType: typeof this.resourceData?.id,
          resourceDataIdIsResourceField: this.resourceData?.id instanceof ResourceField,
          resourceId,
          resourceIdType: typeof resourceId,
          isEditMode: this.isEditMode
        })
        
        const resource: Record<string, any> = {
          id: resourceId,
          fileExists: true
        }

        // 添加 resourceType 字段（从资源实例获取默认值）
        if (resourceInstance && resourceInstance.resourceType) {
          if (resourceInstance.resourceType instanceof ResourceField) {
            resource.resourceType = resourceInstance.resourceType.defaultValue
          }
        }
        
        // 遍历资源类的字段定义，从 formData 中提取对应的值
        for (const key in resourceInstance) {
          const value = (resourceInstance as any)[key]
          let field: FormFieldType | null = null
          
          // 支持 ResourceField 和 FormField 两种形式
          if (value instanceof ResourceField) {
            field = value.editType
          } else if (value instanceof FormFieldType) {
            field = value
          }
          
          if (field) {
            let formValue = BaseResources.extractPrimitiveValue(this.formData[key])
            
            if (field instanceof FormField_Tags) {
              resource[key] = Array.isArray(formValue) ? [...formValue] : []
            } else if (field instanceof FormField_Checkbox) {
              resource[key] = Boolean(formValue)
            } else if (field instanceof FormField_Number) {
              resource[key] = typeof formValue === 'number' ? formValue : (typeof formValue === 'string' ? Number(formValue) || 0 : 0)
            } else if (typeof formValue === 'string') {
              resource[key] = formValue.trim()
            } else {
              resource[key] = formValue
            }
          }
        }
        
        // 保留不在类中定义但在 formData 中的字段（如 duration 等）
        for (const key in this.formData) {
          if (!(key in resource) && key !== 'id' && key !== 'fileExists') {
            const value = this.formData[key]
            if (value !== undefined && value !== null) {
              resource[key] = BaseResources.extractPrimitiveValue(value)
            }
          }
        }

        if (getResourceOpenWithFieldDescriptor(this.resourceClass)) {
          const hasOpenWith = Object.prototype.hasOwnProperty.call(this.formData, 'openWith')
          resource.openWith = cloneOpenWithJsonValue(hasOpenWith ? this.formData.openWith : null)
        }

        console.log('[ResourcesEditDialog] 准备触发 confirm 事件，resource:', resource)
        console.log('[ResourcesEditDialog] resource 所有字段:', Object.keys(resource))
        console.log('[ResourcesEditDialog] resourceType 字段:', resource.resourceType)
        console.log('[ResourcesEditDialog] id 字段:', resource.id)
        this.$emit('confirm', resource)
      } catch (error) {
        console.error('[ResourcesEditDialog] handleConfirm 执行出错:', error)
        throw error
      }
    },
    handleImageError(event: Event) {
      const target = event.target as HTMLImageElement
      if (target) {
        target.src = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjAwIiBoZWlnaHQ9IjI4MCIgdmlld0JveD0iMCAwIDIwMCAyODAiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxyZWN0IHdpZHRoPSIyMDAiIGhlaWdodD0iMjgwIiBmaWxsPSIjRjNGNEY2Ii8+CjxwYXRoIGQ9Ik0xMDAgMTIwSDgwVjE2MEgxMjBWMTIwWiIgZmlsbD0iIzlDQTNBRiIvPgo8cGF0aCBkPSJNODAgMTIwTDEwMCAxMDBMMTIwIDEyMEwxMDAgMTQwTDgwIDEyMFoiIGZpbGw9IiM5Q0EzQUYiLz4KPC9zdmc+'
      }
    },
    getImageFileName(imagePath: string) {
      if (!imagePath) return ''
      const fileName = imagePath.split(/[\\/]/).pop()
      return fileName || imagePath
    },
    // 设置标签输入框的 ref
    setTagInputRef(key: string, el: any) {
      if (el) {
        this.tagInputRefs[key] = el
      } else {
        delete this.tagInputRefs[key]
      }
    },
    handleSelectTag(payload: string | { fieldKey: string; tag: string }) {
      const fieldKey = typeof payload === 'object' ? payload?.fieldKey : undefined
      const tag = typeof payload === 'object' ? payload?.tag : payload
      if (!tag) return
      const tagsKey = fieldKey
      if (!tagsKey || !Array.isArray(this.formData[tagsKey])) return
      const index = this.formData[tagsKey].indexOf(tag)
      if (index > -1) {
        this.formData[tagsKey].splice(index, 1)
      } else {
        this.formData[tagsKey].push(tag)
      }
    }
  }
}
</script>

<style scoped>
/* 模态框样式 */
.modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: var(--z-modal, 1050);
}

.modal-wrapper {
  display: flex;
  align-items: flex-start;
  gap: 20px;
  position: relative;
  width: min(820px, calc(100vw - 32px));
  max-width: 100%;
  display: grid;
  grid-template-columns: minmax(0, 5fr) minmax(220px, 3fr);
}

.modal-content {
  background: var(--bg-secondary);
  border-radius: 12px;
  width: 100%;
  min-width: 0;
  max-width: none;
  max-height: calc(100vh - 32px);
  max-height: calc(100dvh - 32px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: 0 20px 40px var(--shadow-medium);
  transition: background-color 0.3s ease;
  flex-shrink: 0;
}

.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 20px;
  border-bottom: 1px solid var(--border-color);
}

.modal-header h3 {
  color: var(--text-primary);
  margin: 0;
  transition: color 0.3s ease;
}

.modal-body {
  padding: 20px;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.modal-header, .modal-footer { flex-shrink: 0; }
.modal-wrapper > .resource-tag-panel {
  width: 100%;
  min-width: 0;
  max-width: none;
  max-height: calc(100vh - 32px);
  max-height: calc(100dvh - 32px);
  box-sizing: border-box;
  overscroll-behavior: contain;
}

.form-field-wrapper {
  margin-bottom: 20px;
}

.form-label {
  display: block;
  color: var(--text-primary);
  font-weight: 600;
  margin-bottom: 8px;
  transition: color 0.3s ease;
}

/* 复选框字段样式 */
.checkbox-label {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  margin-top: 8px;
}

.checkbox-label input[type="checkbox"] {
  cursor: pointer;
  width: 18px;
  height: 18px;
  accent-color: var(--accent-color);
}

.checkbox-text {
  color: var(--text-primary);
  font-size: 0.875rem;
  user-select: none;
}

/* 文件输入组样式 */
.file-input-group {
  display: flex;
  gap: var(--spacing-md, 12px);
  align-items: flex-start;
  flex-wrap: wrap;
}

.file-input-group .fun-input {
  flex: 1;
  min-width: 200px;
}

.btn-browse {
  padding: var(--spacing-md, 12px) var(--spacing-xl, 20px);
  background: var(--action-secondary-bg);
  color: var(--action-secondary-fg);
  border: 1px solid var(--action-secondary-border);
  border-radius: var(--radius-md, 6px);
  font-size: 1rem;
  font-weight: 500;
  cursor: pointer;
  transition: all var(--transition-base, 0.3s ease);
  white-space: nowrap;
}

.btn-browse:hover:not(:disabled) {
  background: var(--action-secondary-hover);
  transform: translateY(-2px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
}

.btn-browse:disabled {
  background: var(--bg-tertiary);
  color: var(--text-secondary);
  cursor: not-allowed;
  opacity: 0.6;
}

.image-preview {
  width: 100%;
  margin-top: var(--spacing-md, 12px);
  padding: var(--spacing-md, 12px);
  background: var(--bg-tertiary);
  border-radius: var(--radius-md, 6px);
  border: 1px solid var(--border-color);
}

.image-preview img {
  max-width: 100%;
  max-height: 300px;
  object-fit: contain;
  border-radius: var(--radius-sm, 4px);
}

/* 封面选择区域样式 */
.cover-selection-container {
  display: flex;
  flex-direction: column;
  gap: 15px;
}

.cover-preview {
  display: flex;
  align-items: center;
  gap: 15px;
  padding: 15px;
  background: var(--bg-tertiary);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  transition: background-color 0.3s ease;
}

.cover-preview img {
  width: 80px;
  height: 80px;
  object-fit: cover;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-color);
}

.cover-preview-info {
  flex: 1;
}

.cover-filename {
  color: var(--text-secondary);
  font-size: 0.9rem;
  word-break: break-all;
  line-height: 1.4;
}

.cover-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.btn-cover-action {
  background: var(--action-secondary-bg);
  color: var(--action-secondary-fg);
  border: 1px solid var(--action-secondary-border);
  padding: 10px 16px;
  border-radius: var(--radius-md);
  cursor: pointer;
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 6px;
  transition: background 0.3s ease;
  font-size: 0.9rem;
}

.btn-cover-action:hover {
  background: var(--action-secondary-hover);
}

.btn-cover-action.btn-clear {
  background: #ef4444;
}

.btn-cover-action.btn-clear:hover {
  background: #dc2626;
}

.btn-cover-action .btn-icon {
  font-size: 1rem;
}

.btn-cover-action:disabled {
  background: var(--bg-secondary);
  color: var(--text-secondary);
  cursor: not-allowed;
  opacity: 0.6;
}

.btn-cover-action:disabled:hover {
  background: var(--bg-secondary);
}

.modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 20px;
  border-top: 1px solid var(--border-color);
}

.btn-cancel {
  background: var(--bg-tertiary);
  color: var(--text-primary);
  border: 1px solid var(--border-color);
  padding: 10px 20px;
  border-radius: var(--radius-md);
  cursor: pointer;
  transition: all 0.3s ease;
}

.btn-cancel:hover {
  background: var(--bg-secondary);
}

.btn-confirm {
  background: var(--color-primary);
  color: var(--action-primary-fg);
  border: 1px solid transparent;
  padding: 10px 20px;
  border-radius: var(--radius-md, 6px);
  cursor: pointer;
  font-weight: 600;
  transition: background 0.2s ease;
}
.btn-confirm:hover:not(:disabled) { background: var(--color-primary-hover); }
.btn-confirm:active:not(:disabled) { background: var(--color-primary-active); }
.btn-confirm:disabled { opacity: 0.5; cursor: not-allowed; }
.btn-confirm, .btn-cancel, .btn-close { min-height: 44px; min-width: 44px; }
.btn-confirm:focus-visible, .btn-cancel:focus-visible, .btn-close:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
.modal-footer { background: var(--bg-card); flex-wrap: wrap; }

.engine-auto-detect {
  margin-bottom: 1rem;
}

.btn-auto-detect {
  background: var(--bg-tertiary);
  color: var(--text-primary);
  border: 1px solid var(--border-color);
  padding: 8px 16px;
  border-radius: var(--radius-md);
  cursor: pointer;
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 6px;
  transition: all 0.3s ease;
  font-size: 0.9rem;
  width: 100%;
  justify-content: center;
}

.btn-auto-detect:hover:not(:disabled) {
  background: var(--bg-secondary);
  border-color: var(--accent-color);
}

.btn-auto-detect:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.btn-auto-detect .btn-icon {
  font-size: 1rem;
}

/* Tag 选择面板样式 */
.tag-panel {
  background: var(--bg-secondary);
  border-radius: 12px;
  width: 300px;
  max-width: 90vw;
  max-height: 90vh;
  overflow-y: auto;
  box-shadow: 0 20px 40px var(--shadow-medium);
  transition: all 0.3s ease;
  flex-shrink: 0;
  animation: slideInRight 0.3s ease;
}

@keyframes slideInRight {
  from {
    opacity: 0;
    transform: translateX(20px);
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
}

/* 表单错误消息样式 */
.form-error-message {
  padding: 15px;
  margin-bottom: 20px;
  background: #fee;
  border: 1px solid #fcc;
  border-radius: var(--radius-md);
  color: #c33;
}

.form-error-message p {
  margin: 5px 0;
  font-size: 0.9rem;
}

/* A zoomed 800px native window can have a much narrower CSS viewport. */
@media (max-width: 720px), (max-height: 480px) {
  .modal-wrapper {
    max-height: calc(100vh - 24px);
    max-height: calc(100dvh - 24px);
    width: min(820px, calc(100vw - 24px));
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 2px;
    box-sizing: border-box;
  }
  .modal-content, .modal-wrapper > .resource-tag-panel { max-height: none; margin: 0; }
  .modal-body { overflow: visible; }
}
@media (max-width: 720px) {
  .modal-wrapper { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .modal-header, .modal-body, .modal-footer { padding: 16px; }
}
@media (prefers-reduced-motion: reduce) {
  .modal-content, .btn-confirm, .btn-cancel, .btn-close { transition: none; animation: none; }
}
</style>
