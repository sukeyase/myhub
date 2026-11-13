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
import {
  FormField as FormFieldType,
  FormField_Checkbox,
  FormField_Number,
  FormField_Tags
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
      themePack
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
      initFormData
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
