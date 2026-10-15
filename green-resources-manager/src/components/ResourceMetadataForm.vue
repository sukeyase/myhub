<template>
  <div class="resource-metadata-form">
    <div v-if="!resourceClass || typeof resourceClass !== 'function'" class="form-error-message">
      <p><AppIcon name="warning" decorative size="14" /> 资源类未正确加载，请检查 resourceClass prop 是否正确传递</p>
      <p>resourceClass: {{ resourceClass }}</p>
    </div>
    <div v-for="(field, key) in formFields" :key="key" class="form-field-wrapper">
      <label :for="key" class="form-label">{{ getFieldLabel(key, field) }}</label>
      <fun-input v-if="field instanceof FormField_Text" :id="key" v-model="localFormData[key]" type="text" :placeholder="getFieldPlaceholder(key, field)" />
      <fun-textarea v-else-if="field instanceof FormField_Textarea" :id="key" v-model="localFormData[key]" :placeholder="getFieldPlaceholder(key, field)" :rows="3" />
      <fun-input v-else-if="field instanceof FormField_Number" :id="key" v-model.number="localFormData[key]" type="number" :placeholder="getFieldPlaceholder(key, field)" />
      <template v-else-if="field instanceof FormField_SelectEngine">
        <fun-select-slot :id="key" v-model="localFormData[key]" :placeholder="getFieldPlaceholder(key, field)">
          <fun-option v-for="option in getSelectOptions(key, field)" :key="option.value" :value="option.value" :label="option.label">
            <div class="engine-option-row"><EngineOptionIcon :icon="option.icon" /><span>{{option.label}}</span></div>
          </fun-option>
        </fun-select-slot>
        <div class="engine-auto-detect">
          <button type="button" class="btn-auto-detect" @click="handleAutoDetectEngine" :disabled="!getExecutablePathValue() || !isElectronEnvironment" :title="!getExecutablePathValue() ? '请先选择游戏文件' : (isElectronEnvironment ? '根据游戏路径自动识别引擎' : '仅 Electron 环境支持')"><span class="btn-icon"><AppIcon name="search" decorative size="16" /></span>检测引擎</button>
        </div>
      </template>
      <fun-select v-else-if="field instanceof FormField_Select" :id="key" v-model="localFormData[key]" :options="getSelectOptions(key, field)" :placeholder="getFieldPlaceholder(key, field)" />
      <fun-tag-input v-else-if="field instanceof FormField_Tags" :id="key" :ref="(el: any) => setTagInputRef(key, el)" v-model="localFormData[key]" :placeholder="getFieldPlaceholder(key, field)" :allowDuplicate="false" />
      <label v-else-if="field instanceof FormField_Checkbox" class="checkbox-label"><input type="checkbox" :id="key" v-model="localFormData[key]" /><span class="checkbox-text">{{ field.fieldName }}</span></label>
      <template v-else-if="field instanceof FormField_SelectSingleImageFile">
        <div class="cover-selection-container">
          <div class="cover-preview" v-if="localFormData[key]"><img :src="getImageUrl(localFormData[key])" :alt="'图片预览'" @error="handleImageError"><div class="cover-preview-info"><span class="cover-filename">{{ getImageFileName(localFormData[key]) }}</span></div></div>
          <div class="cover-actions"><button type="button" class="btn-cover-action" @click="() => handleBrowseFile(key, field)"><span class="btn-icon"><AppIcon name="folder" decorative size="16" /></span>选择图片</button></div>
        </div>
      </template>
      <template v-else-if="isCoverField(field)">
        <div class="cover-selection-container">
          <div class="cover-preview" v-if="localFormData[key]"><img :src="getImageUrl(localFormData[key])" :alt="'封面预览'" @error="handleImageError"><div class="cover-preview-info"><span class="cover-filename">{{ getImageFileName(localFormData[key]) }}</span></div></div>
          <div class="cover-actions">
            <button v-if="field instanceof FormField_SelectGameCover && enableScreenshotCover" type="button" class="btn-cover-action" @click="() => handleUseScreenshotAsCover(key)" :disabled="isEditMode ? false : !getExecutablePathValue()"><span class="btn-icon"><AppIcon name="camera" decorative size="16" /></span>使用截图作为封面</button>
            <button v-if="field instanceof FormField_SelectGameCover" type="button" class="btn-cover-action" @click="() => handleUseFirstImageAsGameCover(key)" :disabled="!canGetGameScreenshotFolderPath" title="使用该游戏截图文件夹内第一张图片作为封面"><span class="btn-icon"><AppIcon name="manga" decorative size="16" /></span>选择第一张封面</button>
            <button v-if="field instanceof FormField_SelectMangaCover" type="button" class="btn-cover-action" @click="() => handleUseFirstImageAsCover(key)" :disabled="!getFolderPathValue()" title="使用漫画文件夹内第一张图片作为封面"><span class="btn-icon"><AppIcon name="manga" decorative size="16" /></span>使用第一张图片</button>
            <button v-if="field instanceof FormField_SelectMangaCover" type="button" class="btn-cover-action" @click="() => handleSelectFromFolder(key)" :disabled="!getFolderPathValue()" title="从文件夹中挑选一张图片作为封面"><span class="btn-icon"><AppIcon name="folder-open" decorative size="16" /></span>从文件夹选择</button>
            <button v-if="field instanceof FormField_SelectVideoThumbnail && enableRandomizeThumbnail" type="button" class="btn-cover-action" @click="() => handleRandomizeThumbnail(key)" :disabled="!getFilePathValue()">随机封面</button>
            <button v-if="field instanceof FormField_SelectVideoThumbnail && enableSelectFromFolderCovers" type="button" class="btn-cover-action" @click="() => handleSelectFromFolderCovers(key)" :disabled="!getFolderPathValue()"><span class="btn-icon"><AppIcon name="folder-open" decorative size="16" /></span>从封面文件夹选择</button>
            <button type="button" class="btn-cover-action" @click="() => handleBrowseImage(key)"><span class="btn-icon"><AppIcon name="folder" decorative size="16" /></span>选择自定义封面</button>
            <button type="button" class="btn-cover-action btn-clear" @click="() => handleClearCover(key)" :disabled="!localFormData[key]" :title="localFormData[key] ? '清除当前封面' : '当前无封面'"><span class="btn-icon"><AppIcon name="trash" decorative size="16" /></span>清除封面</button>
          </div>
        </div>
      </template>
      <div v-else-if="field instanceof FormField_SelectFolder" class="file-input-group">
        <fun-input :id="key" type="text" v-model="localFormData[key]" :placeholder="getFieldPlaceholder(key, field)" :readonly="true" />
        <button type="button" class="btn-browse" @click="() => handleBrowseFolder(key, field)" :disabled="!isElectronEnvironment">浏览</button>
      </div>
      <div v-else-if="field instanceof FormField_SelectFile && !isCoverField(field)" class="file-input-group">
        <fun-input :id="key" type="text" v-model="localFormData[key]" :placeholder="getFieldPlaceholder(key, field)" :readonly="true" />
        <button type="button" class="btn-browse" @click="() => handleBrowseFile(key, field)" :disabled="!isElectronEnvironment">浏览</button>
        <div v-if="isImageFile(localFormData[key]) && localFormData[key]" class="image-preview"><img :src="getImageUrl(localFormData[key])" :alt="field.fieldName" @error="handleImageError" /></div>
      </div>
    </div>
    <slot name="extra-fields" :formData="localFormData" :isEditMode="isEditMode"></slot>
  </div>
</template>

<script lang="ts">
import {computed, PropType} from 'vue'
import {useThemePack} from '../composables/themeAssets/useThemeAssets'
import {resolveCover} from '../utils/themeRuntime'
import AppIcon from './common/AppIcon.vue'
import EngineOptionIcon from './common/EngineOptionIcon.vue'
import saveManager from '../utils/SaveManager.ts'
import notify from '../utils/NotificationService.ts'
import alertService from '../utils/AlertService.ts'
import {detectGameEngine} from '../utils/GameEngineDetector.ts'
import {
  FormField as FormFieldType,
  FormField_Checkbox, FormField_Number, FormField_Select, FormField_SelectEngine,
  FormField_SelectFile, FormField_SelectFolder, FormField_SelectGameCover,
  FormField_SelectMangaCover, FormField_SelectSingleImageFile, FormField_SelectVideoThumbnail,
  FormField_Tags, FormField_Text, FormField_Textarea
} from '@resources/base/FormField.ts'
import {ResourceField} from '@resources/base/ResourceField.ts'
import {FunInput, FunSelect, FunTagInput, FunTextarea} from "../fun-ui";
import FunOption from "../fun-ui/data-input/Select/FunOption.vue";
import FunSelectSlot from "../fun-ui/data-input/Select/FunSelectSlot.vue";

const FOLDER_MODE_EXCLUDE_KEYS = new Set(['coverPath', 'thumbnail', 'resourcePath'])

export default {
  name: 'ResourceMetadataForm',
  components: { AppIcon, EngineOptionIcon, FunSelectSlot, FunOption, FunTagInput, FunTextarea, FunInput, FunSelect },
  props: {
    resourceClass: { type: Function, required: true } as any,
    formData: { type: Object, required: true },
    isEditMode: { type: Boolean, default: false },
    folderMode: { type: Boolean, default: false },
    isElectronEnvironment: { type: Boolean, default: false },
    enableEngineAutoDetect: { type: Boolean, default: false },
    enableScreenshotCover: { type: Boolean, default: false },
    enableFirstImageCover: { type: Boolean, default: false },
    enableSelectFromFolder: { type: Boolean, default: false },
    enableSelectFromFolderCovers: { type: Boolean, default: false },
    enableRandomizeThumbnail: { type: Boolean, default: false },
    availableTags: { type: Array as PropType<(string | { name: string; count?: number })[]>, default: () => [] },
    availableTagsByField: { type: Object as PropType<Record<string, (string | { name: string; count?: number })[]>>, default: () => ({}) },
  },
  emits: ['update:formData', 'video-file-selected', 'use-first-image-cover', 'select-from-folder-cover', 'select-from-folder-covers', 'randomize-thumbnail'],
  setup(props: any) {
    // Round 5A · B5：主题封面来源——setup 顶层只初始化一次 useThemePack（scope 销毁自动 release）。
    // getImageUrl / computed 中只读 this.themePack（Vue 自动解包），禁止再 acquire / 创建 listener。
    const themePack = useThemePack()

    const formFields = computed(() => {
      if (!props.resourceClass || typeof props.resourceClass !== 'function') { return {} }
      let resourceInstance: any
      try { resourceInstance = new props.resourceClass() } catch (e) { return {} }
      const fields: Record<string, FormFieldType> = {}
      for (const key in resourceInstance) {
        const value = (resourceInstance as any)[key]
        if (value instanceof ResourceField) {
          if (value.editType) {
            if (props.folderMode && FOLDER_MODE_EXCLUDE_KEYS.has(key)) continue
            fields[key] = value.editType
          }
        } else if (value instanceof FormFieldType) {
          if (props.folderMode && FOLDER_MODE_EXCLUDE_KEYS.has(key)) continue
          fields[key] = value
        }
      }
      return fields
    })
    return { formFields, themePack, FormField_Text, FormField_Textarea, FormField_Number, FormField_Select, FormField_Tags, FormField_Checkbox, FormField_SelectEngine, FormField_SelectFile, FormField_SelectFolder, FormField_SelectGameCover, FormField_SelectMangaCover, FormField_SelectVideoThumbnail, FormField_SelectSingleImageFile }
  },
  data() { return { localFormData: { ...(this as any).formData } as Record<string, any>, _updating: false, tagInputRefs: {} as Record<string, any> } },
  computed: {
    canGetGameScreenshotFolderPath(): boolean {
      const ri = (this as any).createResourceInstance(); if (!ri) return false
      let hasGC = false, nk = ''
      for (const key in ri) { const v = (ri as any)[key]; let f: FormFieldType | null = null; if (v instanceof ResourceField) f = v.editType; else if (v instanceof FormFieldType) f = v; if (f instanceof FormField_SelectGameCover) hasGC = true; if (f instanceof FormField_Text && !nk) nk = key }
      if (!hasGC || !nk) return false
      const nm = ((this as any).localFormData[nk] || '').trim(); const hp = (this as any).getExecutablePathValue().trim()
      return (this as any).isEditMode ? !!(nm && (this as any).localFormData.id) : !!(nm || hp)
    }
  },
  watch: {
    formData: {
      handler(newVal: Record<string, any>) {
        const self = this as any
        self._updating = true
        self.localFormData = { ...newVal }
        self.$nextTick(() => { self._updating = false })
      },
      deep: true,
      immediate: true,
    },
    localFormData: {
      handler(newVal: Record<string, any>) {
        const self = this as any
        if (self._updating) return
        self.$emit('update:formData', { ...newVal })
      },
      deep: true,
    },
  },
  methods: {
    createResourceInstance() { if (!(this as any).resourceClass || typeof (this as any).resourceClass !== 'function') return null; try { return new (this as any).resourceClass() } catch (e) { return null } },
    getFieldLabel(key: string, field: any) { if (!field) return key; return field.required ? `${field.fieldName} *` : field.fieldName },
    getFieldPlaceholder(_key: string, field: any) { if (field instanceof FormField_Select) return `请选择${field.fieldName}`; if (field instanceof FormField_Textarea) return '输入简介或描述...'; if (field instanceof FormField_SelectFile) return `选择${field.fieldName}`; if (field instanceof FormField_SelectFolder) return `选择${field.fieldName}`; return `请输入${field.fieldName}` },
    getSelectOptions(_key: string, field: any) { if ('options' in field && Array.isArray(field.options)) { if (field.options.every((e: any) => typeof e === 'string')) return field.options.map((o: string) => ({ value: o, label: o, icon: null })); if (field.options.every((e: any) => typeof e === 'object')) return field.options.map((o: any) => ({ value: o.name, label: o.name, icon: o.icon || null })) } return [] },
    isCoverField(field: any) { return field instanceof FormField_SelectGameCover || field instanceof FormField_SelectMangaCover || field instanceof FormField_SelectVideoThumbnail || (field instanceof FormField_SelectFile && 'filters' in field && Array.isArray(field.filters) && field.filters.some((f: any) => f.extensions && f.extensions.some((e: string) => ['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(e.toLowerCase())))) },
    isExecutableFileField(field: any) { return field instanceof FormField_SelectFile && 'filters' in field && Array.isArray(field.filters) && field.filters.some((f: any) => f.extensions && f.extensions.some((e: string) => ['exe', 'dll', '*'].includes(e.toLowerCase()))) },
    getExecutablePathValue() { const ri = (this as any).createResourceInstance(); if (!ri) return ''; for (const key in ri) { const v = (ri as any)[key]; let f: any = null; if (v instanceof ResourceField) f = v.editType; else if (v instanceof FormFieldType) f = v; if (f instanceof FormField_SelectFile && (this as any).isExecutableFileField(f)) return (this as any).localFormData[key] || '' } return '' },
    getFolderPathValue() { const ri = (this as any).createResourceInstance(); if (!ri) return ''; for (const key in ri) { const v = (ri as any)[key]; let f: any = null; if (v instanceof ResourceField) f = v.editType; else if (v instanceof FormFieldType) f = v; if (f instanceof FormField_SelectFolder || (f instanceof FormField_SelectFile && (key === 'folderPath' || key === 'resourcePath'))) return (this as any).localFormData[key] || '' } return '' },
    getFilePathValue() { const ri = (this as any).createResourceInstance(); if (!ri) return ''; for (const key in ri) { const v = (ri as any)[key]; let f: any = null; if (v instanceof ResourceField) f = v.editType; else if (v instanceof FormFieldType) f = v; if (f instanceof FormField_SelectFile && (key === 'filePath' || key === 'resourcePath')) return (this as any).localFormData[key] || '' } return '' },
    getFileExtension(p: string) { const d = p.lastIndexOf('.'); return (d === -1 || d === p.length - 1) ? '' : p.substring(d + 1) },
    isImageFile(p: string) { if (!p) return false; const e = (this as any).getFileExtension(p).toLowerCase(); return ['jpg','jpeg','png','gif','bmp','webp','svg'].includes(e) || ['.jpg','.jpeg','.png','.gif','.bmp','.webp','.svg'].includes(`.${e}`) },
    isVideoFile(p: string) { if (!p) return false; const e = (this as any).getFileExtension(p).toLowerCase(); return ['mp4','avi','mkv','mov','wmv','flv','webm','m4v'].includes(e) || ['.mp4','.avi','.mkv','.mov','.wmv','.flv','.webm','.m4v'].includes(`.${e}`) },
    getImageUrl(p: string) { if (!p || (typeof p === 'string' && p.trim() === '')) return resolveCover('other', { themeId: (this as any).themePack }); if (p.startsWith('http://') || p.startsWith('https://') || p.startsWith('data:') || p.startsWith('file:')) return p; return `file:///${String(p).replace(/\\/g, '/')}` },
    extractGameNameFromPath(fp: string) { const fn = fp.split(/[\\/]/).pop() || ''; const nw = fn.replace(/\.[^/.]+$/, ''); let c = nw.replace(/\.exe$/i, '').replace(/\.swf$/i, '').replace(/\.bat$/i, '').replace(/\.zip$/i, '').replace(/\.rar$/i, '').replace(/\.7z$/i, '').replace(/\.tar$/i, '').replace(/\.gz$/i, '').replace(/\.bz2$/i, '').replace(/\.xz$/i, '').replace(/^game[-_\s]*/i, '').replace(/[-_\s]+/g, ' ').trim(); if (!c) c = nw; return c.charAt(0).toUpperCase() + c.slice(1) },
    async handleBrowseFile(key: string, field: any) {
      const self = this as any
      try {
        if (!(field instanceof FormField_SelectFile) && !(field instanceof FormField_SelectSingleImageFile)) return
        if (!self.isElectronEnvironment || !(window as any).electronAPI) { await alertService.warning('当前环境不支持文件选择功能，请在 Electron 环境中使用'); return }
        const api = (window as any).electronAPI; const filters = field.filters || []
        if (!api.selectFileWithExtensions) { await alertService.error('当前环境不支持根据扩展名选择文件功能'); return }
        const fp = await api.selectFileWithExtensions(filters, null, `选择${field.fieldName}`)
        if (fp) {
          if (filters.length > 0) { const fe = self.getFileExtension(fp).toLowerCase(); const all: string[] = []; let wc = false; filters.forEach((f: any) => { if (f.extensions) f.extensions.forEach((e: string) => { const n = e.startsWith('.') ? e.substring(1).toLowerCase() : e.toLowerCase(); if (n === '*' || n === '其他') wc = true; else all.push(n) }) }); if (!wc && !all.includes(fe)) { await alertService.warning(`文件扩展名 .${fe} 不在允许的列表中`); return } }
          self.localFormData = { ...self.localFormData, [key]: fp }
          if (self.isExecutableFileField(field)) { const ri = self.createResourceInstance(); if (ri) { for (const nk in ri) { const v = (ri as any)[nk]; let nf: any = null; if (v instanceof ResourceField) nf = v.editType; else if (v instanceof FormFieldType) nf = v; if (nf instanceof FormField_Text && (self.localFormData[nk] || '').trim() === '') { self.localFormData = { ...self.localFormData, [nk]: self.extractGameNameFromPath(fp) }; break } } } }
          if (self.isImageFile(fp) && (key === 'folderPath' || key === 'resourcePath')) { const ri = self.createResourceInstance(); if (ri) { for (const nk in ri) { const v = (ri as any)[nk]; let nf: any = null; if (v instanceof ResourceField) nf = v.editType; else if (v instanceof FormFieldType) nf = v; if (nf instanceof FormField_Text && (self.localFormData[nk] || '').trim() === '') { self.localFormData = { ...self.localFormData, [nk]: (fp.split(/[\\/]/).pop() || '').replace(/\.[^/.]+$/, '') }; break } } } }
          if ((key === 'filePath' || key === 'resourcePath') && self.isVideoFile(fp)) { self.$emit('video-file-selected', key, fp, { ...self.localFormData }) }
        }
      } catch (e: any) { console.error('选择文件失败:', e); await alertService.error('选择文件失败，请稍后重试') }
    },
    async handleBrowseFolder(key: string, field: any) {
      const self = this as any
      try { if (!(field instanceof FormField_SelectFolder)) return; if (!self.isElectronEnvironment || !(window as any).electronAPI) { await alertService.warning('当前环境不支持文件夹选择功能'); return }; const api = (window as any).electronAPI; if (!api.selectFolder) { await alertService.error('当前环境不支持文件夹选择功能'); return }; const r = await api.selectFolder(); if (r?.success && r.path) self.localFormData = { ...self.localFormData, [key]: r.path } } catch (e: any) { console.error('选择文件夹失败:', e); await alertService.error('选择文件夹失败，请稍后重试') }
    },
    async handleBrowseImage(key: string) {
      const self = this as any; const ri = self.createResourceInstance(); if (!ri) return
      for (const fk in ri) { const v = (ri as any)[fk]; let f: any = null; if (v instanceof ResourceField) f = v.editType; else if (v instanceof FormFieldType) f = v; if (fk === key && (f instanceof FormField_SelectFile || f instanceof FormField_SelectSingleImageFile || self.isCoverField(f))) { if (f instanceof FormField_SelectFile || f instanceof FormField_SelectSingleImageFile) { await self.handleBrowseFile(key, f) } else { const cf = new FormField_SelectFile('封面', [{ name: '图片文件', extensions: ['jpg','jpeg','png','gif','webp','bmp','svg'] }]); await self.handleBrowseFile(key, cf) }; break } }
    },
    async handleUseScreenshotAsCover(key: string) {
      const self = this as any
      try { const ri = self.createResourceInstance(); if (!ri) return; let nk = ''; for (const fk in ri) { const v = (ri as any)[fk]; let f: any = null; if (v instanceof ResourceField) f = v.editType; else if (v instanceof FormFieldType) f = v; if (f instanceof FormField_Text) { nk = fk; break } }; const rn = (nk ? (self.localFormData[nk] || '') : '').trim()
        if (self.isEditMode) { if (!rn) { await alertService.warning('请先输入游戏名称'); return }; if (!self.localFormData.id) { await alertService.warning('游戏ID不存在'); return }; const { getGameScreenshotFolderPath } = await import('../composables/game/useGameScreenshot'); const gsp = await getGameScreenshotFolderPath(self.localFormData.id, rn, self.isElectronEnvironment); if (self.isElectronEnvironment && (window as any).electronAPI) { const api = (window as any).electronAPI; if (api.selectScreenshotImage) { const fp = await api.selectScreenshotImage(gsp); if (fp) { self.localFormData = { ...self.localFormData, [key]: fp }; notify.native('设置成功', '已选择截图作为封面') } } else if (api.selectImageFile) { const fp = await api.selectImageFile(gsp); if (fp) { self.localFormData = { ...self.localFormData, [key]: fp }; notify.native('设置成功', '已选择截图作为封面') } } } }
        else { const ep = self.getExecutablePathValue(); if (!rn && !ep) { await alertService.warning('请先输入游戏名称或选择可执行文件'); return }; let fn = rn || self.extractGameNameFromPath(ep); if (!fn) { await alertService.error('无法确定游戏名称'); return }; const settings = await saveManager.loadSettings(); let base = settings.screenshotLocation === 'default' ? `${saveManager.dataDirectory}/Game/Screenshots` : (settings.screenshotsPath || `${saveManager.dataDirectory}/Game/Screenshots`); if (!base?.trim()) base = `${saveManager.dataDirectory}/Game/Screenshots`; const gsp = `${base}/${fn.replace(/[<>:"/\\|?*]/g,'_').trim()||'Screenshots'}`.replace(/\\/g,'/'); if (self.isElectronEnvironment && (window as any).electronAPI) { const api = (window as any).electronAPI; if (api.selectScreenshotImage) { const fp = await api.selectScreenshotImage(gsp); if (fp) { self.localFormData = { ...self.localFormData, [key]: fp }; notify.native('设置成功','已选择截图作为封面') } } else if (api.selectImageFile) { const fp = await api.selectImageFile(gsp); if (fp) { self.localFormData = { ...self.localFormData, [key]: fp }; notify.native('设置成功','已选择截图作为封面') } } } }
      } catch (e: any) { console.error('选择截图作为封面失败:', e) }
    },
    async getGameScreenshotFolderPathForForm() { const self = this as any; const ri = self.createResourceInstance(); if (!ri) return null; let nk = ''; for (const fk in ri) { const v = (ri as any)[fk]; let f: any = null; if (v instanceof ResourceField) f = v.editType; else if (v instanceof FormFieldType) f = v; if (f instanceof FormField_Text) { nk = fk; break } }; const rn = (nk ? (self.localFormData[nk] || '') : '').trim(); if (self.isEditMode) { if (!rn || !self.localFormData.id) return null; const { getGameScreenshotFolderPath } = await import('../composables/game/useGameScreenshot'); return await getGameScreenshotFolderPath(self.localFormData.id, rn, self.isElectronEnvironment) }; const ep = self.getExecutablePathValue().trim(); if (!rn && !ep) return null; const fn = rn || self.extractGameNameFromPath(ep); if (!fn) return null; const settings = await saveManager.loadSettings(); let base = settings.screenshotLocation === 'default' ? `${saveManager.dataDirectory}/Game/Screenshots` : (settings.screenshotsPath || `${saveManager.dataDirectory}/Game/Screenshots`); if (!base?.trim()) base = `${saveManager.dataDirectory}/Game/Screenshots`; return `${base}/${fn.replace(/[<>:"/\\|?*]/g,'_').trim()||'Screenshots'}`.replace(/\\/g,'/') },
    async handleUseFirstImageAsGameCover(key: string) { const self = this as any; if (!self.isElectronEnvironment || !(window as any).electronAPI?.listImageFiles) { notify.toast('warning','设置失败','当前环境不支持'); return }; const fp = await self.getGameScreenshotFolderPathForForm(); if (!fp) { notify.toast('error','设置失败', self.isEditMode ? '请先输入游戏名称并保存过' : '请先输入游戏名称或选择可执行文件'); return }; try { const api = (window as any).electronAPI; if (api.ensureDirectory) await api.ensureDirectory(fp); const r = await api.listImageFiles(fp); if (r?.success && r.files?.length > 0) { self.localFormData = { ...self.localFormData, [key]: r.files[0] }; notify.toast('success','设置成功','已使用第一张图片作为封面') } else { notify.toast('warning','设置失败','该游戏截图文件夹中没有找到图片') } } catch (e: any) { console.error('选择第一张封面失败:', e) } },
    async handleUseFirstImageAsCover(key: string) { const self = this as any; const fp = self.getFolderPathValue(); if (!fp?.trim()) { notify.toast('error','设置失败','请先选择漫画文件夹'); return }; if (self.isElectronEnvironment && (window as any).electronAPI?.listImageFiles) { try { const r = await (window as any).electronAPI.listImageFiles(fp.trim()); if (r?.success && r.files?.length > 0) { self.localFormData = { ...self.localFormData, [key]: r.files[0] }; notify.toast('success','设置成功','已使用第一张图片作为封面') } else { notify.toast('warning','设置失败','文件夹中没有找到图片文件') } } catch (e: any) { console.error('使用第一张图片作为封面失败:', e) }; return }; self.$emit('use-first-image-cover', key, { ...self.localFormData }, (cp: string) => { if (cp) self.localFormData = { ...self.localFormData, [key]: cp } }) },
    async handleSelectFromFolder(key: string) { const self = this as any; const fp = self.getFolderPathValue(); if (!fp?.trim()) { notify.toast('error','设置失败','请先选择漫画文件夹'); return }; if (self.isElectronEnvironment && (window as any).electronAPI) { try { const api = (window as any).electronAPI; let p: string|null = null; if (api.selectScreenshotImage) p = await api.selectScreenshotImage(fp.trim()); else if (api.selectImageFile) p = await api.selectImageFile(fp.trim()); if (p) { self.localFormData = { ...self.localFormData, [key]: p }; notify.toast('success','设置成功','已从文件夹选择封面') } } catch (e: any) { console.error('从文件夹选择封面失败:', e) }; return }; self.$emit('select-from-folder-cover', key, { ...self.localFormData }, (cp: string) => { if (cp) self.localFormData = { ...self.localFormData, [key]: cp } }) },
    async handleSelectFromFolderCovers(key: string) { (this as any).$emit('select-from-folder-covers', key, { ...(this as any).localFormData }, (tp: string) => { if (tp) (this as any).localFormData = { ...(this as any).localFormData, [key]: tp } }) },
    async handleRandomizeThumbnail(key: string) { (this as any).$emit('randomize-thumbnail', key, { ...(this as any).localFormData }, (tp: string) => { if (tp) (this as any).localFormData = { ...(this as any).localFormData, [key]: tp } }) },
    handleClearCover(key: string) { (this as any).localFormData = { ...(this as any).localFormData, [key]: '' } },
    async handleAutoDetectEngine() { const self = this as any; const ep = self.getExecutablePathValue(); if (!ep) { notify.toast('warning','无法识别','请先选择游戏文件'); return }; if (!self.isElectronEnvironment || !(window as any).electronAPI?.listFiles) { notify.toast('warning','无法识别','当前环境不支持自动识别功能'); return }; try { notify.toast('info','正在识别','正在分析游戏目录结构...'); const de = await detectGameEngine(ep.trim()); if (de) { const ri = self.createResourceInstance(); if (ri) { for (const key in ri) { const v = (ri as any)[key]; let f: any = null; if (v instanceof ResourceField) f = v.editType; else if (v instanceof FormFieldType) f = v; if (f instanceof FormField_SelectEngine) { self.localFormData = { ...self.localFormData, [key]: de }; notify.toast('success','识别成功',`已识别为 ${de}`); break } } } } else { notify.toast('warning','识别失败','无法自动识别游戏引擎，请手动选择') } } catch (e: any) { console.error('自动识别引擎失败:', e); notify.toast('error','识别失败',`识别过程中发生错误: ${e.message}`) } },
    handleImageError(event: Event) { const t = event.target as HTMLImageElement; if (t) t.src = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjAwIiBoZWlnaHQ9IjI4MCIgdmlld0JveD0iMCAwIDIwMCAyODAiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxyZWN0IHdpZHRoPSIyMDAiIGhlaWdodD0iMjgwIiBmaWxsPSIjRjNGNEY2Ii8+CjxwYXRoIGQ9Ik0xMDAgMTIwSDgwVjE2MEgxMjBWMTIwWiIgZmlsbD0iIzlDQTNBRiIvPgo8cGF0aCBkPSJNODAgMTIwTDEwMCAxMDBMMTIwIDEyMEwxMDAgMTQwTDgwIDEyMFoiIGZpbGw9IiM5Q0EzQUYiLz4KPC9zdmc+' },
    getImageFileName(p: string) { if (!p) return ''; return p.split(/[\\/]/).pop() || p },
    setTagInputRef(key: string, el: any) { if (el) { (this as any).tagInputRefs[key] = el } else { delete (this as any).tagInputRefs[key] } },
  },
}
</script>

<style scoped>
.engine-option-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.engine-option-row :deep(img), .engine-option-row :deep(svg) { flex-shrink: 0; }
.engine-option-row span { overflow-wrap: anywhere; }
.resource-metadata-form { }
.form-field-wrapper { margin-bottom: 20px; }
.form-label { display: block; color: var(--text-primary); font-weight: 600; margin-bottom: 8px; transition: color 0.3s ease; }
.checkbox-label { display: flex; align-items: center; gap: 8px; cursor: pointer; margin-top: 8px; }
.checkbox-label input[type="checkbox"] { cursor: pointer; width: 18px; height: 18px; accent-color: var(--accent-color); }
.checkbox-text { color: var(--text-primary); font-size: 0.875rem; user-select: none; }
.file-input-group { display: flex; gap: var(--spacing-md, 12px); align-items: flex-start; flex-wrap: wrap; }
.file-input-group .fun-input { flex: 1 1 200px; min-width: 0; max-width: 100%; }
.btn-browse { padding: var(--spacing-md, 12px) var(--spacing-xl, 20px); background: var(--action-secondary-bg); color: var(--action-secondary-fg); border: 1px solid var(--action-secondary-border); border-radius: var(--radius-md, 6px); font-size: 1rem; font-weight: 500; cursor: pointer; transition: all var(--transition-base, 0.3s ease); white-space: nowrap; }
.btn-browse:hover:not(:disabled) { background: var(--bg-popover); border-color: var(--color-primary); }
.btn-browse:disabled { background: var(--bg-tertiary); color: var(--text-secondary); cursor: not-allowed; opacity: 0.6; }
.image-preview { width: 100%; margin-top: var(--spacing-md, 12px); padding: var(--spacing-md, 12px); background: var(--bg-tertiary); border-radius: var(--radius-md, 6px); border: 1px solid var(--border-color); }
.image-preview img { max-width: 100%; max-height: 300px; object-fit: contain; border-radius: var(--radius-sm, 4px); }
.cover-selection-container { display: flex; flex-direction: column; gap: 15px; }
.cover-preview { display: flex; align-items: center; gap: 15px; padding: 15px; background: var(--bg-tertiary); border: 1px solid var(--border-color); border-radius: 8px; }
.cover-preview img { width: 80px; height: 80px; object-fit: cover; border-radius: var(--radius-md); border: 1px solid var(--border-color); }
.cover-preview-info { flex: 1; min-width: 0; }
.cover-filename { color: var(--text-secondary); font-size: 0.9rem; word-break: break-all; line-height: 1.4; }
.cover-actions { display: flex; gap: 10px; flex-wrap: wrap; }
.btn-cover-action { background: var(--action-secondary-bg); color: var(--action-secondary-fg); border: 1px solid var(--action-secondary-border); padding: 10px 16px; border-radius: var(--radius-md); cursor: pointer; font-weight: 500; display: flex; align-items: center; gap: 6px; transition: background 0.3s ease; font-size: 0.9rem; }
.btn-cover-action:hover:not(:disabled) { background: var(--bg-popover); border-color: var(--color-primary); }
.btn-cover-action.btn-clear { border-color: var(--danger-color); }
.btn-cover-action.btn-clear:hover:not(:disabled) { background: var(--status-error-soft); border-color: var(--danger-color); }
.btn-cover-action .btn-icon { font-size: 1rem; }
.btn-cover-action:disabled { background: var(--bg-secondary); color: var(--text-secondary); cursor: not-allowed; opacity: 0.6; }
.engine-auto-detect { margin-bottom: 1rem; }
.btn-auto-detect { background: var(--bg-tertiary); color: var(--text-primary); border: 1px solid var(--border-color); padding: 8px 16px; border-radius: var(--radius-md); cursor: pointer; font-weight: 500; display: flex; align-items: center; gap: 6px; transition: all 0.3s ease; font-size: 0.9rem; width: 100%; justify-content: center; }
.btn-auto-detect:hover:not(:disabled) { background: var(--bg-secondary); border-color: var(--color-primary); }
.btn-auto-detect:disabled { opacity: 0.5; cursor: not-allowed; }
.form-error-message { padding: 15px; margin-bottom: 20px; background: #fee; border: 1px solid #fcc; border-radius: var(--radius-md); color: #c33; }
.form-error-message p { margin: 5px 0; font-size: 0.9rem; }
.btn-browse, .btn-cover-action, .btn-auto-detect {
  min-height: 44px; max-width: 100%; box-sizing: border-box;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  white-space: normal; overflow-wrap: anywhere;
}
.btn-browse:focus-visible, .btn-cover-action:focus-visible, .btn-auto-detect:focus-visible {
  outline: 2px solid var(--color-primary); outline-offset: 2px;
}
.btn-icon { display: inline-flex; flex-shrink: 0; }
@media (prefers-reduced-motion: reduce) {
  .btn-browse, .btn-cover-action, .btn-auto-detect, .form-label { transition: none; }
}
</style>
