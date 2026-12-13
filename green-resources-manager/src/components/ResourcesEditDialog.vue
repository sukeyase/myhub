<template>
  <Teleport to="body">
    <div v-if="visible" class="modal-overlay resource-edit-overlay" @mousedown.self="handleCancel">
      <div class="modal-wrapper" role="dialog" aria-modal="true" :aria-labelledby="titleId">
        <section ref="dialogContent" class="modal-content" tabindex="-1" :aria-busy="confirmPending">
          <header class="modal-header">
            <h3 :id="titleId">{{ dialogTitle }}</h3>
            <button type="button" class="btn-close" aria-label="关闭" @click="handleCancel">
              <AppIcon name="close" decorative size="16" />
            </button>
          </header>
          <form class="resource-edit-form" @submit.prevent="handleConfirm">
            <div class="modal-body">
              <p v-if="schemaError" class="resource-edit-error" role="alert">{{ schemaError }}</p>
              <ResourceMetadataForm
                v-else
                :key="sessionGeneration"
                :resource-class="resourceClass"
                :form-data="formData"
                :is-edit-mode="isEditMode"
                :is-electron-environment="isElectronEnvironment"
                :enable-engine-auto-detect="enableEngineAutoDetect"
                :enable-screenshot-cover="enableScreenshotCover"
                :enable-first-image-cover="enableFirstImageCover"
                :enable-select-from-folder="enableSelectFromFolder"
                :enable-select-from-folder-covers="enableSelectFromFolderCovers"
                :enable-randomize-thumbnail="enableRandomizeThumbnail"
                :available-tags="availableTags"
                :available-tags-by-field="availableTagsByField"
                @update:form-data="updateFormData"
                @use-first-image-cover="forwardFirstImage"
                @select-from-folder-cover="forwardFolderCover"
                @select-from-folder-covers="forwardFolderCovers"
                @randomize-thumbnail="forwardRandomThumbnail"
                @video-file-selected="forwardVideoFile"
              >
                <template #extra-fields>
                  <ResourceOpenWithField
                    v-if="openWithField"
                    :kind="openWithField.kind"
                    :video-folder="openWithField.videoFolder"
                    :model-value="formData.openWith"
                    @update:model-value="updateOpenWith"
                  />
                  <slot name="extra-fields" :formData="formData" :isEditMode="isEditMode" />
                </template>
              </ResourceMetadataForm>
              <CompatibleCustomCategorySelector
                v-if="enableCustomCategorySelection && !isEditMode"
                v-model="selectedCategoryIds"
                :resource-types="defaultResourceType ? [defaultResourceType] : []"
                :disabled="confirmPending || sessionConfirmed"
              />
              <p v-if="submitError" class="resource-edit-error" role="alert">{{ submitError }}</p>
            </div>
            <footer class="modal-footer">
              <button type="button" class="btn-cancel" @click="handleCancel">取消</button>
              <button type="submit" class="btn-confirm" :disabled="!isFormValid || confirmPending || sessionConfirmed">
                {{ confirmPending ? '处理中…' : resolvedConfirmText }}
              </button>
            </footer>
          </form>
        </section>
        <TagSelectionPanel
          class="resource-tag-panel"
          :visible="visible && tagFields.length > 0"
          :tag-fields="tagFields"
          :available-tags="availableTags"
          @select-tag="handleTagSelect"
        />
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, getCurrentInstance, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import ResourceMetadataForm from './ResourceMetadataForm.vue'
import CompatibleCustomCategorySelector from './category/CompatibleCustomCategorySelector.vue'
import ResourceOpenWithField from './ResourceOpenWithField.vue'
import TagSelectionPanel from './TagSelectionPanel.vue'
import AppIcon from './common/AppIcon.vue'
import { ResourceField } from '../configs/resources/base/ResourceField'
import { FormField, FormField_Checkbox, FormField_Number, FormField_Tags } from '../configs/resources/base/FormField'
import { Website } from '../configs/resources/website'
import { SingleImage } from '../configs/resources/singleImage'
import { Manga } from '../configs/resources/manga'
import { Video } from '../configs/resources/video'
import { VideoFolder } from '../configs/resources/videoFolder'
import { cloneOpenWithJsonValue } from '../utils/resourceOpenWithSerialization'
import type { ResourceOpenWithKind } from '../types/resourceOpenWith'

type Draft = Record<string, any>
type AvailableTag = string | { name: string; count?: number }
type ResourceConstructor = (new () => Draft) & {
  editDialogConfig?: { addTitle?: string; editTitle?: string }
}
type CoverEvent = 'use-first-image-cover' | 'select-from-folder-cover' | 'select-from-folder-covers' | 'randomize-thumbnail'
type CoverCallback = (...args: any[]) => void

const props = withDefaults(defineProps<{
  resourceClass: Function
  visible?: boolean
  mode?: 'add' | 'edit'
  resourceData?: Draft | null
  title?: string
  addTitle?: string
  editTitle?: string
  confirmButtonText?: string
  addButtonText?: string
  editButtonText?: string
  isElectronEnvironment?: boolean
  enableEngineAutoDetect?: boolean
  enableScreenshotCover?: boolean
  enableFirstImageCover?: boolean
  enableSelectFromFolder?: boolean
  enableSelectFromFolderCovers?: boolean
  enableRandomizeThumbnail?: boolean
  enableCustomCategorySelection?: boolean
  availableTags?: AvailableTag[]
  availableTagsByField?: Record<string, AvailableTag[]>
  customValidation?: (data: Draft, isEdit: boolean) => boolean
  customConfirmHandler?: (data: Draft, isEdit: boolean) => unknown | Promise<unknown>
}>(), {
  visible: false,
  mode: 'add',
  resourceData: null,
  title: '',
  addTitle: '',
  editTitle: '',
  confirmButtonText: '',
  addButtonText: '添加',
  editButtonText: '保存修改',
  isElectronEnvironment: false,
  enableEngineAutoDetect: false,
  enableScreenshotCover: false,
  enableFirstImageCover: false,
  enableSelectFromFolder: false,
  enableSelectFromFolderCovers: false,
  enableRandomizeThumbnail: false,
  enableCustomCategorySelection: false,
  availableTags: () => [],
  availableTagsByField: () => ({}),
})

const emit = defineEmits<{
  close: []
  confirm: [data: Draft, categoryIds?: string[]]
  'use-first-image-cover': [key: string, data: Draft, callback: CoverCallback]
  'select-from-folder-cover': [key: string, data: Draft, callback: CoverCallback]
  'select-from-folder-covers': [key: string, data: Draft, callback: CoverCallback]
  'randomize-thumbnail': [key: string, data: Draft, callback: CoverCallback]
  'video-file-selected': [key: string, path: string, data: Draft]
}>()

const titleId = `resource-edit-title-${getCurrentInstance()?.uid ?? 'dialog'}`
const dialogContent = ref<HTMLElement | null>(null)
const formData = ref<Draft>({ id: '' })
const formFields = shallowRef<Record<string, FormField>>({})
const schemaError = ref('')
const submitError = ref('')
const confirmPending = ref(false)
const sessionConfirmed = ref(false)
const sessionGeneration = ref(0)
const defaultResourceType = ref('')
const selectedCategoryIds = ref<string[]>([])
const isEditMode = computed(() => props.mode === 'edit')
let blueprint: Draft = {}
let originalId: unknown = ''
let originalResourceType: unknown
let dismissed = false
let alive = true
let listening = false
let returnFocus: HTMLElement | null = null

// Each session discovers its own field descriptors once. Draft edits never construct models.
function unwrap(value: any): any {
  return value instanceof ResourceField ? value.value : value
}

function detach<T>(value: T, copies = new WeakMap<object, any>()): T {
  if (value === null || typeof value !== 'object') return value
  if (copies.has(value)) return copies.get(value)
  if (value instanceof Date) return new Date(value.getTime()) as T
  const result: any = Array.isArray(value) ? [] : Object.create(Object.getPrototypeOf(value))
  copies.set(value, result)
  for (const key of Reflect.ownKeys(value)) {
    if (Array.isArray(value) && key === 'length') continue
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor) continue
    if ('value' in descriptor) descriptor.value = detach(descriptor.value, copies)
    Object.defineProperty(result, key, descriptor)
  }
  if (Array.isArray(value)) result.length = value.length
  return result
}

function scalarId(value: unknown): value is string | number {
  return (typeof value === 'string' && value.trim().length > 0) ||
    (typeof value === 'number' && Number.isFinite(value))
}

function fieldDefault(key: string, field: FormField): any {
  const source = blueprint[key]
  if (source instanceof ResourceField && source.defaultValue !== undefined) return detach(source.defaultValue)
  const directDefault = (field as FormField & { defaultValue?: unknown }).defaultValue
  if (directDefault !== undefined) return detach(directDefault)
  if (field instanceof FormField_Tags) return []
  if (field instanceof FormField_Checkbox) return false
  if (field instanceof FormField_Number) return 0
  return ''
}

function normalizeNumber(value: unknown): number {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}

function normalizeBoolean(value: unknown): boolean {
  if (typeof value === 'string') return value.trim().toLowerCase() === 'true' || value.trim() === '1'
  return Boolean(value)
}

function beginSession() {
  sessionGeneration.value += 1
  selectedCategoryIds.value = []
  dismissed = false
  confirmPending.value = false
  sessionConfirmed.value = false
  submitError.value = ''
  schemaError.value = ''
  blueprint = {}
  const fields: Record<string, FormField> = {}
  try {
    blueprint = new (props.resourceClass as ResourceConstructor)()
    for (const [key, source] of Object.entries(blueprint)) {
      const field = source instanceof ResourceField ? source.editType : source
      if (field instanceof FormField) fields[key] = field
    }
  } catch {
    schemaError.value = '无法加载资源表单，请关闭后重试。'
  }
  formFields.value = fields
  const typeField = blueprint.resourceType
  const type = typeField instanceof ResourceField ? typeField.defaultValue ?? typeField.value : typeField
  defaultResourceType.value = typeof type === 'string' ? type : ''
  const draft: Draft = { id: '' }
  for (const [key, field] of Object.entries(fields)) draft[key] = fieldDefault(key, field)

  const input = isEditMode.value ? props.resourceData : null
  originalId = input ? unwrap(input.id) : ''
  originalResourceType = input ? unwrap(input.resourceType) : undefined
  if (input) {
    for (const [key, source] of Object.entries(input)) {
      if (key === 'fileExists') continue
      const value = unwrap(source)
      if (value !== undefined && !(value instanceof FormField)) draft[key] = detach(value)
    }
    draft.id = scalarId(originalId) ? originalId : ''
    if ('coverPath' in fields && !draft.coverPath && input.image !== undefined) {
      draft.coverPath = detach(unwrap(input.image)) ?? ''
    }
  }
  for (const [key, field] of Object.entries(fields)) {
    if (field instanceof FormField_Tags) draft[key] = Array.isArray(draft[key]) ? [...draft[key]] : []
    else if (field instanceof FormField_Number) draft[key] = normalizeNumber(draft[key])
    else if (field instanceof FormField_Checkbox) draft[key] = normalizeBoolean(draft[key])
  }
  if (Object.prototype.hasOwnProperty.call(blueprint, 'openWith')) {
    const savedChoice = input && Object.prototype.hasOwnProperty.call(input, 'openWith')
      ? unwrap(input.openWith) : null
    try {
      draft.openWith = cloneOpenWithJsonValue(savedChoice === undefined ? null : savedChoice)
    } catch {
      // Keep a detached invalid draft so saving cannot silently replace damaged data with inheritance.
      draft.openWith = detach(savedChoice)
    }
  }
  formData.value = draft
}

const dialogTitle = computed(() => {
  const config = typeof props.resourceClass === 'function'
    ? (props.resourceClass as ResourceConstructor).editDialogConfig : undefined
  return props.title || (isEditMode.value
    ? props.editTitle || config?.editTitle || '编辑资源'
    : props.addTitle || config?.addTitle || '添加资源')
})
const resolvedConfirmText = computed(() => props.confirmButtonText ||
  (isEditMode.value ? props.editButtonText : props.addButtonText))

function normalizedType(value: string): string {
  const compact = value.trim().toLowerCase().replace(/[\s_-]/g, '')
  if (compact === 'movie') return 'video'
  if (compact === 'animation') return 'videofolder'
  return compact
}

const openWithField = computed<{ kind: ResourceOpenWithKind; videoFolder: boolean } | null>(() => {
  const type = normalizedType(defaultResourceType.value)
  const constructor = props.resourceClass
  if (constructor === Website && type === 'website') return { kind: 'website', videoFolder: false }
  if (constructor === SingleImage && type === 'singleimage') return { kind: 'singleImage', videoFolder: false }
  if (constructor === Manga && type === 'manga') return { kind: 'manga', videoFolder: false }
  if (constructor === Video && type === 'video') return { kind: 'video', videoFolder: false }
  if (constructor === VideoFolder && type === 'videofolder') return { kind: 'video', videoFolder: true }
  return null
})

const tagFields = computed(() => Object.entries(formFields.value)
  .filter(([, field]) => field instanceof FormField_Tags)
  .map(([key, field]) => ({
    key,
    label: field.fieldName,
    currentTags: Array.isArray(formData.value[key]) ? formData.value[key] : [],
    availableTags: Object.prototype.hasOwnProperty.call(props.availableTagsByField, key)
      ? props.availableTagsByField[key] : props.availableTags,
  })))

function validate(data: Draft): boolean {
  if (schemaError.value) return false
  if (props.customValidation) {
    try { return Boolean(props.customValidation(detach(data), isEditMode.value)) } catch { return false }
  }
  if (isEditMode.value) return scalarId(originalId)
  return Object.entries(formFields.value).every(([key, field]) => {
    if (!field.required) return true
    const value = data[key]
    if (Array.isArray(value)) return value.length > 0
    if (typeof value === 'string') return value.trim().length > 0
    return value !== null && value !== undefined
  })
}
const isFormValid = computed(() => validate(formData.value))

function isCurrentSession(generation: number) {
  return alive && props.visible && !dismissed && generation === sessionGeneration.value
}

function updateFormData(value: Draft) {
  if (!props.visible || dismissed || sessionConfirmed.value) return
  formData.value = detach(value)
}
function updateOpenWith(value: unknown) {
  if (!props.visible || dismissed || sessionConfirmed.value) return
  formData.value = { ...formData.value, openWith: cloneOpenWithJsonValue(value) }
  submitError.value = ''
}
function handleTagSelect(selection: string | { fieldKey: string; tag: string }) {
  if (!props.visible || dismissed || sessionConfirmed.value) return
  const fieldKey = typeof selection === 'string' ? tagFields.value[0]?.key : selection.fieldKey
  const tag = typeof selection === 'string' ? selection : selection.tag
  if (!fieldKey || !(formFields.value[fieldKey] instanceof FormField_Tags)) return
  const current = Array.isArray(formData.value[fieldKey]) ? formData.value[fieldKey] : []
  formData.value = { ...formData.value, [fieldKey]: current.includes(tag)
    ? current.filter((value: string) => value !== tag) : [...current, tag] }
}

function restoreFocus() {
  const target = returnFocus
  returnFocus = null
  if (target?.isConnected) target.focus({ preventScroll: true })
}
function handleCancel() {
  if (!props.visible || dismissed) return
  dismissed = true
  sessionGeneration.value += 1
  confirmPending.value = false
  emit('close')
  restoreFocus()
}
function handleDocumentKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.cancelBubble) return
  if (!props.visible || dismissed) return
  event.preventDefault()
  handleCancel()
}
function listenForEscape(enabled: boolean) {
  if (enabled === listening) return
  listening = enabled
  if (enabled) document.addEventListener('keydown', handleDocumentKeydown)
  else document.removeEventListener('keydown', handleDocumentKeydown)
}

function buildPayload(data: Draft, id: unknown): Draft {
  const payload = detach(data)
  delete payload.fileExists
  for (const [key, field] of Object.entries(formFields.value)) {
    const value = data[key]
    payload[key] = field instanceof FormField_Tags ? (Array.isArray(value) ? [...value] : [])
      : field instanceof FormField_Number ? normalizeNumber(value)
      : field instanceof FormField_Checkbox ? normalizeBoolean(value)
      : typeof value === 'string' ? value.trim() : detach(value)
  }
  payload.id = id
  // Keep the stored raw type for edits, including historical aliases.
  payload.resourceType = typeof originalResourceType === 'string'
    ? originalResourceType
    : defaultResourceType.value
  payload.fileExists = true
  if (Object.prototype.hasOwnProperty.call(blueprint, 'openWith')) {
    payload.openWith = cloneOpenWithJsonValue(data.openWith === undefined ? null : data.openWith)
  }
  return payload
}

async function handleConfirm() {
  if (!props.visible || dismissed || confirmPending.value || sessionConfirmed.value || !isFormValid.value) return
  const generation = sessionGeneration.value
  const constructor = props.resourceClass
  const edit = isEditMode.value
  confirmPending.value = true
  submitError.value = ''
  try {
    // A snapshot keeps async host work isolated from later draft edits and replacement sessions.
    const submissionId = edit ? originalId : globalThis.crypto.randomUUID()
    const candidate = buildPayload(formData.value, submissionId)
    const result = props.customConfirmHandler ? await props.customConfirmHandler(candidate, edit) : undefined
    if (!isCurrentSession(generation) || props.resourceClass !== constructor || isEditMode.value !== edit) return
    if (result === false) return
    // Reapply field normalization and identity after a custom handler has adjusted its candidate.
    const payload = buildPayload(candidate, submissionId)
    sessionConfirmed.value = true
    if (props.enableCustomCategorySelection && !edit) emit('confirm', payload, [...selectedCategoryIds.value])
    else emit('confirm', payload)
  } catch {
    if (isCurrentSession(generation)) submitError.value = '未能确认资源，请检查内容后重试。'
  } finally {
    if (isCurrentSession(generation)) confirmPending.value = false
  }
}

function forwardCover(event: CoverEvent, key: string, data: Draft, callback: CoverCallback) {
  const generation = sessionGeneration.value
  if (!isCurrentSession(generation)) return
  const complete = (...args: any[]) => {
    if (isCurrentSession(generation) && !sessionConfirmed.value && typeof callback === 'function') callback(...args)
  }
  const snapshot = detach(data)
  switch (event) {
    case 'use-first-image-cover': emit('use-first-image-cover', key, snapshot, complete); break
    case 'select-from-folder-cover': emit('select-from-folder-cover', key, snapshot, complete); break
    case 'select-from-folder-covers': emit('select-from-folder-covers', key, snapshot, complete); break
    case 'randomize-thumbnail': emit('randomize-thumbnail', key, snapshot, complete); break
  }
}
const forwardFirstImage = (key: string, data: Draft, callback: CoverCallback) => forwardCover('use-first-image-cover', key, data, callback)
const forwardFolderCover = (key: string, data: Draft, callback: CoverCallback) => forwardCover('select-from-folder-cover', key, data, callback)
const forwardFolderCovers = (key: string, data: Draft, callback: CoverCallback) => forwardCover('select-from-folder-covers', key, data, callback)
const forwardRandomThumbnail = (key: string, data: Draft, callback: CoverCallback) => forwardCover('randomize-thumbnail', key, data, callback)
function forwardVideoFile(key: string, path: string, data: Draft) {
  if (isCurrentSession(sessionGeneration.value)) emit('video-file-selected', key, path, detach(data))
}

watch(() => [props.visible, props.resourceClass, props.mode, props.resourceData] as const,
  ([visible], previous) => {
    listenForEscape(visible)
    if (!visible) {
      sessionGeneration.value += 1
      confirmPending.value = false
      restoreFocus()
      return
    }
    if (!previous?.[0]) returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    beginSession()
    const generation = sessionGeneration.value
    void nextTick(() => {
      if (isCurrentSession(generation)) dialogContent.value?.focus({ preventScroll: true })
    })
  }, { immediate: true, flush: 'sync' })

onBeforeUnmount(() => {
  alive = false
  sessionGeneration.value += 1
  listenForEscape(false)
  restoreFocus()
})

defineExpose({ formData, formFields, isFormValid, isEditMode, dialogTitle, handleConfirm, handleCancel, handleTagSelect })
</script>

<style scoped>
.resource-edit-overlay {
  box-sizing: border-box;
  padding: 16px;
  overflow: hidden;
  overscroll-behavior: contain;
}
.modal-wrapper {
  display: grid;
  grid-template-columns: minmax(0, 5fr) minmax(220px, 3fr);
  grid-template-rows: minmax(0, 1fr);
  align-items: stretch;
  gap: var(--spacing-lg, 20px);
  width: min(820px, calc(100vw - 32px));
  max-height: calc(100dvh - 32px);
  min-width: 0;
  min-height: 0;
}
.modal-content,
.resource-tag-panel {
  box-sizing: border-box;
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-xl, 16px);
  background: var(--surface-popover-background, var(--bg-popover));
  color: var(--text-primary);
  box-shadow: var(--shadow-lg);
  backdrop-filter: var(--surface-sheet-filter, none);
}
.modal-content {
  width: 100%;
  max-width: none;
  min-width: 0;
  min-height: 0;
  max-height: calc(100dvh - 32px);
  margin: 0;
  outline: none;
}
.modal-header,
.modal-footer { padding: var(--spacing-lg, 20px) var(--spacing-xl, 24px); }
.modal-header { gap: var(--spacing-md, 12px); }
.modal-header h3 { min-width: 0; overflow-wrap: anywhere; }
.resource-edit-form { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; }
.modal-body {
  min-height: 0;
  padding: var(--spacing-xl, 24px);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.modal-footer { align-items: center; flex-wrap: wrap; }
:is(.btn-close, .btn-cancel, .btn-confirm) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 10px 20px;
  border: 1px solid var(--action-secondary-border, var(--border-color));
  border-radius: var(--radius-md, 8px);
  background: var(--action-secondary-bg, var(--bg-tertiary));
  color: var(--action-secondary-fg, var(--text-primary));
  font: inherit;
  cursor: pointer;
  overflow-wrap: anywhere;
}
.btn-close { flex: none; width: 44px; padding: 0; background: transparent; border-color: transparent; }
.btn-confirm {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--action-primary-fg);
}
.btn-close:hover,
.btn-cancel:hover { background: var(--action-secondary-hover, var(--bg-tertiary)); }
.btn-confirm:hover:not(:disabled) { background: var(--color-primary-hover); border-color: var(--color-primary-hover); }
.btn-confirm:active:not(:disabled) { background: var(--color-primary-active); border-color: var(--color-primary-active); }
.btn-confirm:disabled { opacity: 0.55; cursor: default; }
button:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.resource-edit-error { color: var(--status-error-fg, var(--text-primary)); line-height: 1.5; overflow-wrap: anywhere; }
.modal-wrapper > .resource-tag-panel {
  width: 100%;
  max-width: 100%;
  min-width: 0;
  min-height: 0;
  max-height: calc(100dvh - 32px);
  overflow-y: auto;
  animation: none;
}
.resource-tag-panel :deep(.tag-panel-header) { background: transparent; }
@media (max-width: 720px), (max-height: 620px) {
  .resource-edit-overlay { padding: 12px; }
  .modal-wrapper {
    width: min(820px, calc(100vw - 24px));
    max-height: calc(100dvh - 24px);
    overflow-y: auto;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: none;
    grid-auto-rows: max-content;
    align-items: start;
    overscroll-behavior: contain;
  }
  .modal-content { max-height: none; margin: 0; overflow: visible; }
  .resource-edit-form { flex: none; }
  .modal-body { overflow: visible; }
  .modal-wrapper > .resource-tag-panel { max-height: none; margin: 0; overflow: visible; }
  .modal-header, .modal-footer, .modal-body { padding: var(--spacing-md, 12px) var(--spacing-lg, 20px); }
}
@media (prefers-reduced-motion: reduce) {
  .resource-tag-panel { transition: none; }
}
</style>
