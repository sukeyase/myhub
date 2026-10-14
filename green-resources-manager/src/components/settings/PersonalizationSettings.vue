<template>
  <div class="settings-section personalization-settings">
    <fieldset class="settings-grid" :disabled="exitLocked">
      <SettingInput
        :title="$t('settings.personalization.customAppTitle')"
        :description="$t('settings.personalization.customAppTitleDesc')"
        :model-value="localCustomAppTitle"
        :placeholder="$t('settings.personalization.customAppTitlePlaceholder')"
        @update:model-value="onCustomAppTitleInput"
        @blur="onCustomAppTitleBlur"
      />
      
      <SettingInput
        :title="$t('settings.personalization.customAppSubtitle')"
        :description="$t('settings.personalization.customAppSubtitleDesc')"
        :model-value="localCustomAppSubtitle"
        :placeholder="$t('settings.personalization.customAppSubtitlePlaceholder')"
        @update:model-value="onCustomAppSubtitleInput"
        @blur="onCustomAppSubtitleBlur"
      />
      
      <SettingSelect
        ref="backgroundSourceControl"
        data-testid="background-source-control"
        :title="$t('settings.personalization.backgroundSource')"
        :description="$t('settings.personalization.backgroundSourceDesc')"
        :model-value="backgroundSource"
        :options="backgroundSourceOptions"
        @update:model-value="onBackgroundSourceChange"
      />

      <SettingFilePicker
        ref="backgroundPicker"
        :title="$t('settings.personalization.backgroundImage')"
        :description="$t('settings.personalization.backgroundImageDesc')"
        :model-value="settings.backgroundImagePath"
        :placeholder="$t('settings.personalization.backgroundImagePlaceholder')"
        picker-type="image"
        :browse-button-text="$t('settings.personalization.selectImageButton')"
        @update:model-value="onBackgroundImageChange"
      />
      
      <div v-if="settings.backgroundImagePath" class="setting-item">
        <label class="setting-label">
          <span class="setting-title">{{ $t('settings.personalization.clearBackgroundTitle') }}</span>
          <span class="setting-desc">{{ $t('settings.personalization.clearBackgroundDesc') }}</span>
        </label>
        <div class="setting-control">
          <button class="btn-clear-background" @click="clearBackgroundImage">
            <span class="btn-icon"><AppIcon name="trash" decorative size="16" /></span>
            {{ $t('settings.personalization.clearButton') }}
          </button>
        </div>
      </div>
    </fieldset>
  </div>
</template>

<script lang="ts">
import { markRaw, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '../common/AppIcon.vue'
import notify from '../../utils/NotificationService'
import SettingFilePicker from './SettingFilePicker.vue'
import SettingInput from './SettingInput.vue'
import SettingSelect from './SettingSelect.vue'
import { resolveRuntimeThemeBackground, themePackForAppearance } from '../../utils/themeRuntime'

type ExitResult = { ok: true } | { ok: false; code: string }
type PickerExitOwner = {
  prepareExit(id: string): Promise<ExitResult>
  commitExit(id: string): Promise<ExitResult>
  abortExit(id: string): ExitResult
}
type ExitAttempt = {
  id: string
  owner: PickerExitOwner
  status: 'preparing' | 'ready' | 'failed'
  promise: Promise<ExitResult>
  cancel(result: ExitResult): void
}
const exitFailure = (code: string): ExitResult => ({ ok: false, code })
const validExitId = (id: unknown): id is string =>
  typeof id === 'string' && id.length > 0 && id.length <= 128 && id.trim() === id

export default {
  name: 'PersonalizationSettings',
  components: {
    SettingFilePicker,
    SettingInput,
    SettingSelect,
    AppIcon
  },
  props: {
    updateBackground: { type: Function, required: true },
    settings: {
      type: Object,
      required: true
    }
  },
  emits: ['update:settings'],
  setup() {
    const { t } = useI18n()
    return { t }
  },
  data() {
    return {
      localCustomAppTitle: '',
      localCustomAppSubtitle: '',
      exitLocked: false,
      exitAlive: true,
      exitAttempt: null as ExitAttempt | null,
      retiredExitIds: [] as string[]
    }
  },
  computed: {
    backgroundSource() {
      const background = this.settings.appearance?.background
      return background?.enabled === false ? 'none' : background?.source || 'none'
    },
    backgroundSourceOptions() {
      return ['none', 'theme', 'user'].map(value => ({
        value,
        label: this.t(`settings.personalization.backgroundSource_${value}`)
      }))
    }
  },
  watch: {
    'settings.customAppTitle'(newValue) {
      this.localCustomAppTitle = newValue || ''
    },
    'settings.customAppSubtitle'(newValue) {
      this.localCustomAppSubtitle = newValue || ''
    }
  },
  mounted() {
    // 初始化本地值
    this.localCustomAppTitle = this.settings.customAppTitle || ''
    this.localCustomAppSubtitle = this.settings.customAppSubtitle || ''
  },
  beforeUnmount() {
    this.exitAlive = false
    this.exitLocked = true
    this.exitAttempt?.cancel(exitFailure('EXIT_OWNER_ENDED'))
  },
  methods: {
    prepareExit(id: string): Promise<ExitResult> {
      if (!validExitId(id)) return Promise.resolve(exitFailure('INVALID_EXIT_ATTEMPT'))
      if (!this.exitAlive) return Promise.resolve(exitFailure('EXIT_OWNER_ENDED'))
      if (this.exitAttempt) return this.exitAttempt.id === id
        ? this.exitAttempt.promise : Promise.resolve(exitFailure('EXIT_ATTEMPT_BUSY'))
      if (this.retiredExitIds.includes(id)) return Promise.resolve(exitFailure('STALE_EXIT_ATTEMPT'))
      const owner = this.$refs.backgroundPicker as PickerExitOwner | undefined
      if (!owner || typeof owner.prepareExit !== 'function' || typeof owner.abortExit !== 'function'
          || typeof owner.commitExit !== 'function') return Promise.resolve(exitFailure('EXIT_OWNER_UNAVAILABLE'))
      let cancel!: (result: ExitResult) => void
      const cancelled = new Promise<ExitResult>(resolve => { cancel = resolve })
      const attempt: ExitAttempt = markRaw({ id, owner, status: 'preparing',
        promise: Promise.resolve(exitFailure('EXIT_NOT_PREPARED')), cancel })
      this.exitAttempt = attempt
      this.exitLocked = true
      // Acquire the native picker barrier synchronously, before any queued UI work.
      let pickerPreparation: Promise<ExitResult>
      try { pickerPreparation = Promise.resolve(owner.prepareExit(id)) }
      catch { pickerPreparation = Promise.resolve(exitFailure('EXIT_CHILD_FAILED')) }
      const operation = (async (): Promise<ExitResult> => {
        // Text inputs retain drafts until blur. Exit must publish both even while focused.
        this.$emit('update:settings', { key: 'customAppTitle', value: this.localCustomAppTitle || '' })
        this.$emit('update:settings', { key: 'customAppSubtitle', value: this.localCustomAppSubtitle || '' })
        const result = await pickerPreparation
        await nextTick()
        if (!this.exitAlive) return exitFailure('EXIT_OWNER_ENDED')
        if (this.exitAttempt !== attempt) return exitFailure('STALE_EXIT_ATTEMPT')
        const checked = result && typeof result.ok === 'boolean' ? result : exitFailure('EXIT_CHILD_FAILED')
        attempt.status = checked.ok ? 'ready' : 'failed'
        return checked
      })().catch(() => {
        attempt.status = 'failed'
        return exitFailure('EXIT_CHILD_FAILED')
      })
      attempt.promise = Promise.race([operation, cancelled])
      return attempt.promise
    },
    async commitExit(id: string): Promise<ExitResult> {
      if (!validExitId(id)) return exitFailure('INVALID_EXIT_ATTEMPT')
      if (!this.exitAlive) return exitFailure('EXIT_OWNER_ENDED')
      const attempt = this.exitAttempt
      if (!attempt) return exitFailure(this.retiredExitIds.includes(id) ? 'STALE_EXIT_ATTEMPT' : 'EXIT_NOT_PREPARED')
      if (attempt.id !== id) return exitFailure('EXIT_ATTEMPT_BUSY')
      if (attempt.status !== 'ready') return exitFailure('EXIT_NOT_PREPARED')
      let result: ExitResult
      try { result = await attempt.owner.commitExit(id) }
      catch { return exitFailure('EXIT_CHILD_FAILED') }
      if (!this.exitAlive) return exitFailure('EXIT_OWNER_ENDED')
      if (this.exitAttempt !== attempt) return exitFailure('STALE_EXIT_ATTEMPT')
      if (!result || typeof result.ok !== 'boolean') return exitFailure('EXIT_CHILD_FAILED')
      if (result.ok) {
        this.retiredExitIds.push(id)
        this.exitAttempt = null
        this.exitAlive = false
      }
      return result
    },
    abortExit(id: string): ExitResult {
      if (!validExitId(id)) return exitFailure('INVALID_EXIT_ATTEMPT')
      if (!this.exitAlive) return exitFailure('EXIT_OWNER_ENDED')
      const attempt = this.exitAttempt
      if (!attempt) return exitFailure(this.retiredExitIds.includes(id) ? 'STALE_EXIT_ATTEMPT' : 'EXIT_NOT_PREPARED')
      if (attempt.id !== id) return exitFailure('EXIT_ATTEMPT_BUSY')
      let result: ExitResult
      try { result = attempt.owner.abortExit(id) }
      catch { return exitFailure('EXIT_CHILD_FAILED') }
      if (!result || result.ok !== true) return result || exitFailure('EXIT_CHILD_FAILED')
      this.retiredExitIds.push(id)
      this.exitAttempt = null
      this.exitLocked = false
      attempt.cancel(exitFailure('STALE_EXIT_ATTEMPT'))
      return result
    },
    updateSetting(key: string, value: any) {
      this.$emit('update:settings', { key, value })
    },
    
    onCustomAppTitleInput(newTitle: string) {
      if (!this.exitAlive || this.exitLocked) return
      this.localCustomAppTitle = newTitle
    },
    
    onCustomAppSubtitleInput(newSubtitle: string) {
      if (!this.exitAlive || this.exitLocked) return
      this.localCustomAppSubtitle = newSubtitle
    },
    
    onCustomAppTitleBlur() {
      if (!this.exitAlive || this.exitLocked) return
      const newTitle = this.localCustomAppTitle || ''
      this.updateSetting('customAppTitle', newTitle)
      try {
        const event = new CustomEvent('custom-app-title-changed', {
          detail: { title: newTitle }
        })
        window.dispatchEvent(event)
        console.log('已触发 custom-app-title-changed 事件')
      } catch (error) {
        console.error('触发标题变化事件失败:', error)
      }
      notify.success(this.t('settings.personalization.titleUpdated'), this.t('settings.personalization.titleSetTo', { title: newTitle || this.t('app.appTitle') }))
    },
    
    onCustomAppSubtitleBlur() {
      if (!this.exitAlive || this.exitLocked) return
      const newSubtitle = this.localCustomAppSubtitle || ''
      this.updateSetting('customAppSubtitle', newSubtitle)
      try {
        const event = new CustomEvent('custom-app-subtitle-changed', {
          detail: { subtitle: newSubtitle }
        })
        window.dispatchEvent(event)
        console.log('已触发 custom-app-subtitle-changed 事件')
      } catch (error) {
        console.error('触发副标题变化事件失败:', error)
      }
      notify.success(this.t('settings.personalization.subtitleUpdated'), this.t('settings.personalization.subtitleSetTo', { subtitle: newSubtitle || this.t('app.appSubtitle') }))
    },
    
    applyBackgroundChoice(patch: Record<string, any>) {
      if (!this.exitAlive) return false
      const result = this.updateBackground(patch)
      if (!result?.ok) {
        notify.error(this.t('settings.personalization.backgroundUpdateFailed'),
          this.t('settings.personalization.backgroundUpdateFailedDesc'))
      }
      return result?.ok === true
    },

    async onBackgroundSourceChange(source: string) {
      if (!this.exitAlive || this.exitLocked) return
      if (source === 'user') {
        // Only an explicit successful image choice enables a user background.
        // Cancellation leaves the existing source and saved settings untouched.
        await this.$refs.backgroundPicker?.handleBrowse()
        this.$refs.backgroundSourceControl?.$forceUpdate()
        return
      }
      if (source === 'theme') {
        const pack = themePackForAppearance(this.settings.appearance?.themeId || this.settings.theme)
        const assetUrl = resolveRuntimeThemeBackground(pack)
        if (!assetUrl) return
        // The existing model stores a package-relative path; runtime owns actual
        // light/dark asset selection. Do not duplicate the theme asset table here.
        const path = new URL(assetUrl, document.baseURI).pathname.split(`/themes/${pack}/`)[1]
        this.applyBackgroundChoice({ source: 'theme', path, enabled: true })
      } else if (source === 'none') {
        this.applyBackgroundChoice({ source: 'none', path: '' })
      }
      this.$refs.backgroundSourceControl?.$forceUpdate()
    },

    onBackgroundImageChange(newPath: string) {
      if (typeof newPath !== 'string' || !newPath) return
      this.applyBackgroundChoice({ source: 'user', path: newPath, enabled: true })
    },

    clearBackgroundImage() {
      if (!this.exitAlive || this.exitLocked) return
      this.applyBackgroundChoice({ source: 'none', path: '' })
    }
  }
}
</script>

<style scoped>
.settings-section {
  border-bottom: 1px solid var(--border-color);
  padding: 30px;
  transition: border-color 0.3s ease;
}

.settings-grid {
  border: 0;
  padding: 0;
  margin: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.setting-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 15px 0;
  border-bottom: 1px solid var(--bg-tertiary);
  transition: border-color 0.3s ease;
}

.setting-item:last-child {
  border-bottom: none;
}

.setting-label {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.setting-title {
  font-weight: 600;
  color: var(--text-primary);
  font-size: 1rem;
  transition: color 0.3s ease;
}

.setting-desc {
  color: var(--text-secondary);
  font-size: 0.9rem;
  transition: color 0.3s ease;
}

.setting-control {
  display: flex;
  align-items: center;
  gap: 10px;
}

/* Keep this layout local: other settings panels share these controls.
   Flex bases respond to the panel's available width, including a docked rail. */
.personalization-settings :deep(.setting-item) {
  flex-wrap: wrap;
  gap: 12px 24px;
  min-width: 0;
}

.personalization-settings :deep(.setting-label) {
  flex: 1 1 20rem;
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}

.personalization-settings :deep(.setting-control) {
  flex: 0 1 20rem;
  min-width: 0;
  max-width: 100%;
}

.personalization-settings :deep(.setting-input),
.personalization-settings :deep(.setting-select),
.personalization-settings :deep(.file-input-group) {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  max-width: 100%;
}

.personalization-settings :deep(.file-input-group) {
  flex-wrap: wrap;
}

.personalization-settings :deep(.file-input-group .setting-input) {
  flex: 1 1 10rem;
  min-width: 0;
}

.personalization-settings :deep(.btn-browse) {
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
}

.btn-clear-background {
  background: #ef4444;
  color: white;
  border: none;
  padding: 8px 16px;
  border-radius: 6px;
  cursor: pointer;
  font-size: 0.9rem;
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 6px;
  transition: all 0.3s ease;
}

.btn-clear-background:hover {
  background: #dc2626;
  transform: translateY(-1px);
}

.btn-icon {
  font-size: 1rem;
}
</style>

