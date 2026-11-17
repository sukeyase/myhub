<template>
  <div class="grm-desktop-general-settings">
    <div class="grm-desktop-general-settings__surface">
      <div class="grm-desktop-general-settings__rows">
      <SettingSelect
        :disabled="isGeneralExitActionsBlocked"
        :inert="isGeneralExitActionsBlocked"
        :title="$t('settings.language.title')"
        :description="$t('settings.language.description')"
        :model-value="currentLanguage"
        :options="languageOptions"
        @update:model-value="onLanguageChange"
      />
      
      <SettingSelect
        :disabled="isGeneralExitActionsBlocked"
        :inert="isGeneralExitActionsBlocked"
        :title="$t('settings.theme.title')"
        :description="$t('settings.theme.description')"
        :model-value="settings.theme"
        :options="themeOptions"
        @update:model-value="onThemeChange"
      />
      
      <SettingToggle
        :disabled="isGeneralExitActionsBlocked"
        :inert="isGeneralExitActionsBlocked"
        :title="$t('settings.surfaceMaterial.title')"
        :description="$t('settings.surfaceMaterial.description')"
        :model-value="frostedSurfacesEnabled"
        data-testid="frosted-surfaces-toggle"
        @update:model-value="onSurfaceMaterialChange"
      />
      
      <div
        class="grm-desktop-general-settings__row grm-desktop-general-settings__row--background-provider"
        data-testid="background-provider-row"
      >
        <div class="grm-desktop-general-settings__label">
          <span
            :id="backgroundProviderTitleId"
            class="grm-desktop-general-settings__title"
          >{{ $t('settings.backgroundProvider.title') }}</span>
          <span
            :id="backgroundProviderDescriptionId"
            class="grm-desktop-general-settings__description"
          >{{ $t(backgroundProviderStatus === 'unavailable'
            ? 'settings.backgroundProvider.unavailableDescription'
            : 'settings.backgroundProvider.description') }}</span>
        </div>
        <div
          class="grm-desktop-general-settings__background-provider-status"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          :aria-labelledby="backgroundProviderTitleId"
          :aria-describedby="backgroundProviderDescriptionId"
          data-testid="background-provider-status"
        >{{ $t(`settings.backgroundProvider.${backgroundProviderStatus}`) }}</div>
      </div>

      <SettingSelect
        :disabled="isGeneralExitActionsBlocked"
        :inert="isGeneralExitActionsBlocked"
        :title="$t('settings.categoryCardStyle.title')"
        :description="$t('settings.categoryCardStyle.description')"
        :model-value="currentCategoryCardStyle"
        :options="categoryCardStyleOptions"
        data-testid="category-card-style-select"
        @update:model-value="onCategoryCardStyleChange"
      />

      <SettingToggle
        :disabled="isGeneralExitActionsBlocked"
        :inert="isGeneralExitActionsBlocked"
        :title="$t('settings.autoStart.title')"
        :description="$t('settings.autoStart.description')"
        :model-value="settings.autoStart"
        @update:model-value="onAutoStartChange"
      />
      
      <SettingToggle
        :disabled="isGeneralExitActionsBlocked"
        :inert="isGeneralExitActionsBlocked"
        :title="$t('settings.minimizeToTray.title')"
        :description="$t('settings.minimizeToTray.description')"
        :model-value="settings.minimizeToTray"
        @update:model-value="onMinimizeToTrayChange"
      />
      
      <SettingToggle
        :disabled="isGeneralExitActionsBlocked"
        :inert="isGeneralExitActionsBlocked"
        :title="$t('settings.disguiseMode.title')"
        :description="$t('settings.disguiseMode.description')"
        :model-value="settings.disguiseMode"
        @update:model-value="onDisguiseModeChange"
      />
      
      <SettingToggle
        :disabled="isGeneralExitActionsBlocked"
        :inert="isGeneralExitActionsBlocked"
        :title="$t('settings.safetyKey.title')"
        :description="$t('settings.safetyKey.description')"
        :model-value="settings.safetyKeyEnabled"
        @update:model-value="onSafetyKeyChange"
      />

      <SettingToggle
        :disabled="isGeneralExitActionsBlocked"
        :inert="isGeneralExitActionsBlocked"
        :title="$t('settings.recommendations.title')"
        :description="$t('settings.recommendations.description')"
        :model-value="settings.recommendations?.enabled !== false"
        @update:model-value="onRecommendationsToggleChange"
      />
      
      <div class="grm-desktop-general-settings__row" v-if="settings.safetyKeyEnabled">
        <label class="grm-desktop-general-settings__label">
          <span class="grm-desktop-general-settings__title">{{ $t('settings.general.safetyKeyShortcut') }}</span>
          <span class="grm-desktop-general-settings__description">{{ $t('settings.general.safetyKeyShortcutDesc') }}</span>
        </label>
        <div class="grm-desktop-general-settings__control">
          <FunShortcutInput
            :disabled="isGeneralExitActionsBlocked"
            :inert="isGeneralExitActionsBlocked"
            :model-value="settings.safetyKeyShortcut"
            :default-shortcut="'Esc'"
            commit-on-finish
            @update:model-value="onSafetyKeyShortcutChange"
          />
        </div>
      </div>

      <SettingToggle
        :disabled="isGeneralExitActionsBlocked"
        :inert="isGeneralExitActionsBlocked"
        :title="$t('settings.showWindowShortcut.title')"
        :description="$t('settings.showWindowShortcut.description')"
        :model-value="settings.showWindowShortcutEnabled"
        @update:model-value="onShowWindowShortcutEnabledChange"
      />

      <div class="grm-desktop-general-settings__row" v-if="settings.showWindowShortcutEnabled">
        <label class="grm-desktop-general-settings__label">
          <span class="grm-desktop-general-settings__title">{{ $t('settings.showWindowShortcut.shortcutTitle') }}</span>
          <span class="grm-desktop-general-settings__description">{{ $t('settings.showWindowShortcut.shortcutDesc') }}</span>
        </label>
        <div class="grm-desktop-general-settings__control">
          <FunShortcutInput
            :disabled="isGeneralExitActionsBlocked"
            :inert="isGeneralExitActionsBlocked"
            :model-value="settings.showWindowShortcut"
            :default-shortcut="'F2'"
            @update:model-value="onShowWindowShortcutChange"
          />
        </div>
      </div>

      <SettingInput
        :disabled="isGeneralExitActionsBlocked"
        :inert="isGeneralExitActionsBlocked"
        v-if="settings.safetyKeyEnabled"
        :title="$t('settings.general.safetyKeyUrl')"
        :description="$t('settings.general.safetyKeyUrlDesc')"
        :model-value="settings.safetyKeyUrl"
        :placeholder="$t('settings.general.safetyKeyUrlPlaceholder')"
        :input-style="{ minWidth: '400px' }"
        @update:model-value="onSafetyKeyUrlChange"
      />
      
      <fieldset disabled class="storage-location-control">
        <SettingSelect
          :disabled="isGeneralExitActionsBlocked"
          :inert="isGeneralExitActionsBlocked"
          :title="$t('settings.saveData.title')"
          :description="$t('settings.saveData.description')"
          :model-value="settings.saveDataLocation"
          :options="saveDataLocationOptions"
          @update:model-value="onSaveDataLocationChange"
        />
      </fieldset>
      
      <SettingFilePicker
        v-if="settings.saveDataLocation === 'custom'"
        ref="saveDataPickerRef"
        :disabled="isGeneralExitActionsBlocked"
        :inert="isGeneralExitActionsBlocked"
        :title="$t('settings.saveData.customPathTitle')"
        :description="$t('settings.saveData.customPathDesc')"
        :model-value="settings.saveDataPath"
        :placeholder="$t('settings.saveData.customPathPlaceholder')"
        picker-type="saveData"
        @update:model-value="updateSetting('saveDataPath', $event)"
        @browse="handleSaveDataBrowse"
      />
      
      <SettingToggle
        :disabled="isGeneralExitActionsBlocked"
        :inert="isGeneralExitActionsBlocked"
        :title="$t('settings.autoBackup.title')"
        :description="$t('settings.autoBackup.description')"
        :model-value="settings.autoBackupEnabled"
        @update:model-value="onAutoBackupEnabledChange"
      />
      
      <SettingSlider
        :disabled="isGeneralExitActionsBlocked"
        :inert="isGeneralExitActionsBlocked"
        v-if="settings.autoBackupEnabled"
        :title="$t('settings.autoBackup.intervalTitle')"
        :description="$t('settings.autoBackup.intervalDesc')"
        :model-value="settings.autoBackupInterval"
        :min="5"
        :max="60"
        :step="5"
        :unit="$t('settings.autoBackup.unitMinutes')"
        @update:model-value="onAutoBackupIntervalChange"
      />
      
      <SettingSlider
        :disabled="isGeneralExitActionsBlocked"
        :inert="isGeneralExitActionsBlocked"
        v-if="settings.autoBackupEnabled"
        :title="$t('settings.autoBackup.maxCountTitle')"
        :description="$t('settings.autoBackup.maxCountDesc')"
        :model-value="maxBackupCountValue"
        :min="3"
        :max="10"
        :step="1"
        :unit="$t('settings.autoBackup.unitCount')"
        @update:model-value="onMaxBackupCountChange"
      />
      
      <div class="grm-desktop-general-settings__row">
        <label class="grm-desktop-general-settings__label">
          <span class="grm-desktop-general-settings__title">{{ $t('settings.saveData.openFolderTitle') }}</span>
          <span class="grm-desktop-general-settings__description">{{ $t('settings.saveData.openFolderDesc') }}</span>
        </label>
        <div class="grm-desktop-general-settings__control">
          <button class="grm-desktop-general-settings__action grm-desktop-general-settings__action--secondary" :disabled="isGeneralExitActionsBlocked" @click="openSaveDataFolder">
            <span class="grm-desktop-general-settings__action-icon"><AppIcon name="folder" decorative size="16" /></span>
            {{ $t('settings.saveData.openFolderButton') }}
          </button>
        </div>
      </div>
      
      <DatabaseSnapshotSettings ref="databaseSnapshotSettingsRef" :commands="databaseSnapshotCommands" />

      <div class="grm-desktop-general-settings__row grm-desktop-general-settings__row--danger">
        <label class="grm-desktop-general-settings__label">
          <span class="grm-desktop-general-settings__title">{{ $t('settings.general.resetSettings') }}</span>
          <span class="grm-desktop-general-settings__description">{{ $t('settings.general.resetSettingsDesc') }}</span>
        </label>
        <div class="grm-desktop-general-settings__control">
          <button class="grm-desktop-general-settings__action grm-desktop-general-settings__action--danger" :disabled="isGeneralExitActionsBlocked" @click="resetSettings">
            <span class="grm-desktop-general-settings__action-icon"><AppIcon name="refresh" decorative size="16" /></span>
            {{ $t('settings.general.resetButton') }}
          </button>
        </div>
      </div>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '../common/AppIcon.vue'
import { setLanguage, getCurrentLanguage, availableLanguages } from '../../locales'
import saveManager from '../../utils/SaveManager'
import notify from '../../utils/NotificationService'
import alertService from '../../utils/AlertService'
import appearanceManager from '../../composables/useAppearance'
import { resolveSurfaceMaterial, resolveCategoryCardStyle } from '../../models/appearance'
import SettingToggle from './SettingToggle.vue'
import SettingSelect from './SettingSelect.vue'
import SettingInput from './SettingInput.vue'
import SettingSlider from './SettingSlider.vue'
import SettingFilePicker from './SettingFilePicker.vue'
import DatabaseSnapshotSettings from './DatabaseSnapshotSettings.vue'
import type {
  DatabaseSnapshotCommands,
  DatabaseSnapshotCreateResult,
  DatabaseSnapshotInspectResult,
  DatabaseSnapshotOpenLastResult,
  DatabaseSnapshotRestoreResult,
} from '../../types/databaseSnapshot'
import FunShortcutInput from '../../fun-ui/data-input/ShortcutInput/FunShortcutInput.vue'

type GeneralSettingsExitResult = { ok: true } | { ok: false; code: string }
type GeneralSettingsExitPhase = 'preparing' | 'ready' | 'failed' | 'committing'

interface GeneralSettingsExitApi {
  prepareExit(attemptId: string): unknown
  commitExit(attemptId: string): unknown
  abortExit(attemptId: string): unknown
}

interface GeneralSettingsExitChild {
  role: 'snapshot' | 'save-data-picker'
  api: GeneralSettingsExitApi
  prepareInvoked: boolean
  abortCompleted: boolean
  commitCompleted: boolean
}

interface GeneralSettingsExitAttempt {
  id: string
  phase: GeneralSettingsExitPhase
  preparePromise: Promise<GeneralSettingsExitResult>
  commitPromise: Promise<GeneralSettingsExitResult> | null
  children: GeneralSettingsExitChild[]
  continuationWork: Set<Promise<boolean>>
}

interface GeneralSettingsExitState {
  alive: boolean
  ended: boolean
  activeAttempt: GeneralSettingsExitAttempt | null
  retiredAttemptIds: Set<string>
  pendingWork: Set<Promise<boolean>>
  continuationLock: Ref<boolean>
  saveDataPickerRef: Ref<GeneralSettingsExitApi | null>
  snapshotRef: Ref<GeneralSettingsExitApi | null>
  ownerEndedPromise: Promise<void>
  resolveOwnerEnded: () => void
}

function generalSettingsExitFailure(code: string): GeneralSettingsExitResult {
  return { ok: false, code }
}

function isValidGeneralSettingsExitAttemptId(attemptId: unknown): attemptId is string {
  return typeof attemptId === 'string'
    && attemptId.length > 0
    && attemptId.length <= 128
    && attemptId.trim() === attemptId
}

function isGeneralSettingsRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function normalizeGeneralSettingsExitResult(value: unknown): GeneralSettingsExitResult | null {
  if (!isGeneralSettingsRecord(value)) return null
  try {
    const keys = Object.keys(value)
    if (value.ok === true && keys.length === 1 && keys[0] === 'ok') return { ok: true }
    if (
      value.ok === false
      && typeof value.code === 'string'
      && value.code.length > 0
      && keys.length === 2
      && keys.includes('ok')
      && keys.includes('code')
    ) {
      return { ok: false, code: value.code }
    }
  } catch {
    return null
  }
  return null
}

function isGeneralSettingsExitApi(value: unknown): value is GeneralSettingsExitApi {
  if (!isGeneralSettingsRecord(value)) return false
  try {
    return 'prepareExit' in value && typeof value.prepareExit === 'function'
      && 'commitExit' in value && typeof value.commitExit === 'function'
      && 'abortExit' in value && typeof value.abortExit === 'function'
  } catch {
    return false
  }
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return false
  try {
    return 'then' in value && typeof value.then === 'function'
  } catch {
    return false
  }
}

function isSuccessfulNativeResult(value: unknown): boolean {
  if (!isGeneralSettingsRecord(value)) return false
  try {
    return 'success' in value && typeof value.success === 'boolean' && value.success === true
  } catch {
    return false
  }
}

function isReservedBackgroundProviderStatus(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  try {
    const status = value as Record<string, unknown>
    const capabilities = status.capabilities
    return status.ok === true
      && status.provider === 'wallpaper-engine'
      && status.phase === 'reserved'
      && status.enabled === false
      && status.fallback === 'static'
      && typeof capabilities === 'object'
      && capabilities !== null
      && (capabilities as Record<string, unknown>).launch === false
      && (capabilities as Record<string, unknown>).embed === false
  } catch {
    return false
  }
}

let nextBackgroundProviderRowId = 0

function canAdmitGeneralSettingsIntent(state: GeneralSettingsExitState): boolean {
  return Boolean(state && state.alive && !state.ended && !state.activeAttempt)
}

function beginGeneralSettingsWork(
  state: GeneralSettingsExitState,
  allowPreparingContinuation = false,
): ((succeeded: boolean) => void) | null {
  if (!state || !state.alive || state.ended) return null

  const attempt = state.activeAttempt
  if (attempt && (!allowPreparingContinuation || attempt.phase !== 'preparing')) return null

  let resolveWork!: (succeeded: boolean) => void
  const work = new Promise<boolean>((resolve) => {
    resolveWork = resolve
  })
  state.pendingWork.add(work)
  if (attempt) attempt.continuationWork.add(work)

  let settled = false
  return (succeeded) => {
    if (settled) return
    settled = true
    state.pendingWork.delete(work)
    resolveWork(succeeded)
  }
}

function invokeGeneralSettingsChildPromise(
  child: GeneralSettingsExitChild,
  method: 'prepareExit' | 'commitExit',
  attemptId: string,
): Promise<GeneralSettingsExitResult> {
  let returned: unknown
  try {
    returned = child.api[method](attemptId)
  } catch {
    return Promise.resolve(generalSettingsExitFailure('EXIT_OPERATION_FAILED'))
  }
  if (!isPromiseLike(returned)) {
    return Promise.resolve(generalSettingsExitFailure('EXIT_OPERATION_FAILED'))
  }
  return new Promise((resolve) => {
    returned.then(
      (result) => resolve(
        normalizeGeneralSettingsExitResult(result)
          ?? generalSettingsExitFailure('EXIT_OPERATION_FAILED'),
      ),
      () => resolve(generalSettingsExitFailure('EXIT_OPERATION_FAILED')),
    )
  })
}

function invokeGeneralSettingsChildAbort(
  child: GeneralSettingsExitChild,
  attemptId: string,
): GeneralSettingsExitResult {
  try {
    return normalizeGeneralSettingsExitResult(child.api.abortExit(attemptId))
      ?? generalSettingsExitFailure('EXIT_OPERATION_FAILED')
  } catch {
    return generalSettingsExitFailure('EXIT_OPERATION_FAILED')
  }
}

async function runGeneralSettingsExitPreparation(
  state: GeneralSettingsExitState,
  attempt: GeneralSettingsExitAttempt,
  acceptedWork: Promise<boolean>[],
): Promise<GeneralSettingsExitResult> {
  const childPreparations = attempt.children.map((child) => {
    child.prepareInvoked = true
    return invokeGeneralSettingsChildPromise(child, 'prepareExit', attempt.id)
  })

  const settled = await Promise.race([
    Promise.all([Promise.all(childPreparations), Promise.all(acceptedWork)]).then(
      ([childResults, workResults]) => ({ kind: 'settled' as const, childResults, workResults }),
    ),
    state.ownerEndedPromise.then(() => ({ kind: 'ended' as const })),
  ])
  if (settled.kind === 'ended' || !state.alive || state.ended) {
    return generalSettingsExitFailure('EXIT_OWNER_ENDED')
  }
  if (state.activeAttempt !== attempt) return generalSettingsExitFailure('STALE_EXIT_ATTEMPT')

  const continuationWork = Array.from(attempt.continuationWork)
  const continuationOutcomes = await Promise.race([
    Promise.all(continuationWork).then((outcomes) => ({ kind: 'settled' as const, outcomes })),
    state.ownerEndedPromise.then(() => ({ kind: 'ended' as const })),
  ])
  if (continuationOutcomes.kind === 'ended' || !state.alive || state.ended) {
    return generalSettingsExitFailure('EXIT_OWNER_ENDED')
  }
  if (state.activeAttempt !== attempt) return generalSettingsExitFailure('STALE_EXIT_ATTEMPT')

  const childFailure = settled.childResults.find((result) => !result.ok)
  if (childFailure) {
    attempt.phase = 'failed'
    return childFailure
  }
  if (settled.workResults.some((succeeded) => !succeeded)
    || continuationOutcomes.outcomes.some((succeeded) => !succeeded)) {
    attempt.phase = 'failed'
    return generalSettingsExitFailure('EXIT_OPERATION_FAILED')
  }

  attempt.phase = 'ready'
  return { ok: true }
}

async function runGeneralSettingsExitCommit(
  state: GeneralSettingsExitState,
  attempt: GeneralSettingsExitAttempt,
): Promise<GeneralSettingsExitResult> {
  const settled = await Promise.race([
    Promise.all(attempt.children.map((child) => (
      invokeGeneralSettingsChildPromise(child, 'commitExit', attempt.id)
    ))).then((childResults) => ({ kind: 'settled' as const, childResults })),
    state.ownerEndedPromise.then(() => ({ kind: 'ended' as const })),
  ])
  if (settled.kind === 'ended' || !state.alive || state.ended) {
    return generalSettingsExitFailure('EXIT_OWNER_ENDED')
  }
  if (state.activeAttempt !== attempt) return generalSettingsExitFailure('STALE_EXIT_ATTEMPT')

  const childResults = settled.childResults
  for (let index = 0; index < childResults.length; index += 1) {
    if (childResults[index].ok) attempt.children[index].commitCompleted = true
  }
  const childFailure = childResults.find((result) => !result.ok)
  if (childFailure) {
    if (attempt.children.some((child) => child.commitCompleted)) {
      state.ended = true
      state.continuationLock.value = true
      state.resolveOwnerEnded()
    } else {
      attempt.phase = 'ready'
      attempt.commitPromise = null
    }
    return childFailure
  }

  state.retiredAttemptIds.add(attempt.id)
  state.activeAttempt = null
  state.ended = true
  state.continuationLock.value = true
  state.resolveOwnerEnded()
  return { ok: true }
}

export default {
  name: 'GeneralSettings',
  components: {
    SettingToggle,
    SettingSelect,
    SettingInput,
    SettingSlider,
    SettingFilePicker,
    DatabaseSnapshotSettings,
    FunShortcutInput,
    AppIcon
  },
  props: {
    settings: {
      type: Object,
      required: true
    }
  },
  emits: ['update:settings', 'theme-changed', 'action', 'request-recommendations-toggle'],
  setup(props, { expose }) {
    const { t } = useI18n()
    const continuationLock = ref(false)
    const backgroundProviderStatus = ref<'checking' | 'reserved' | 'unavailable'>('checking')
    const backgroundProviderTitleId = `background-provider-title-${++nextBackgroundProviderRowId}`
    const backgroundProviderDescriptionId = `background-provider-description-${nextBackgroundProviderRowId}`
    const saveDataPickerRef = ref<GeneralSettingsExitApi | null>(null)
    const snapshotRef = ref<GeneralSettingsExitApi | null>(null)
    let resolveOwnerEnded!: () => void
    const ownerEndedPromise = new Promise<void>((resolve) => {
      resolveOwnerEnded = resolve
    })
    const state: GeneralSettingsExitState = {
      alive: true,
      ended: false,
      activeAttempt: null,
      retiredAttemptIds: new Set(),
      pendingWork: new Set(),
      continuationLock,
      saveDataPickerRef,
      snapshotRef,
      ownerEndedPromise,
      resolveOwnerEnded,
    }
    onMounted(() => {
      if (!state.alive || state.ended) return

      try {
        const api = window.electronAPI
        const getStatus = api?.getBackgroundProviderStatus
        if (typeof getStatus !== 'function') {
          backgroundProviderStatus.value = 'unavailable'
          return
        }

        void Promise.resolve(getStatus.call(api)).then(
          (result) => {
            if (!state.alive || state.ended) return
            backgroundProviderStatus.value = isReservedBackgroundProviderStatus(result)
              ? 'reserved'
              : 'unavailable'
          },
          () => {
            if (!state.alive || state.ended) return
            backgroundProviderStatus.value = 'unavailable'
          },
        )
      } catch {
        if (state.alive && !state.ended) backgroundProviderStatus.value = 'unavailable'
      }
    })
    const canAdmitIntent = () => canAdmitGeneralSettingsIntent(state)
    const beginAcceptedWork = (allowPreparingContinuation = false) => (
      beginGeneralSettingsWork(state, allowPreparingContinuation)
    )
    const getSaveDataPickerRequirementNow = (): 'required' | 'not-required' | 'unknown' => {
      if (props.settings.saveDataLocation === 'custom') return 'required'
      if (props.settings.saveDataLocation === 'default' && state.saveDataPickerRef.value === null) {
        return 'not-required'
      }
      return 'unknown'
    }
    const retirePreparedPickerIfNoLongerRequired = (attempt: GeneralSettingsExitAttempt) => {
      const pickerChildIndex = attempt.children.findIndex(
        (child) => child.role === 'save-data-picker',
      )
      if (pickerChildIndex < 0) return

      const pickerChild = attempt.children[pickerChildIndex]
      if (!pickerChild) return
      const snapshotChild = attempt.children.find((child) => child.role === 'snapshot')
      const currentSnapshotOwner: unknown = state.snapshotRef.value
      const hasSameSnapshotOwnerRef = snapshotChild !== undefined
        && snapshotChild.prepareInvoked
        && isGeneralSettingsExitApi(currentSnapshotOwner)
        && snapshotChild.api === currentSnapshotOwner
      if (
        attempt.phase !== 'ready'
        || state.activeAttempt !== attempt
        || !state.alive
        || state.ended
        || !pickerChild.prepareInvoked
        || getSaveDataPickerRequirementNow() !== 'not-required'
        || !hasSameSnapshotOwnerRef
      ) {
        return
      }

      attempt.children.splice(pickerChildIndex, 1)
    }

    const prepareExit = (attemptId: string): Promise<GeneralSettingsExitResult> => {
      if (!isValidGeneralSettingsExitAttemptId(attemptId)) {
        return Promise.resolve(generalSettingsExitFailure('INVALID_EXIT_ATTEMPT'))
      }
      if (!state.alive || state.ended) {
        return Promise.resolve(generalSettingsExitFailure('EXIT_OWNER_ENDED'))
      }
      if (state.retiredAttemptIds.has(attemptId)) {
        return Promise.resolve(generalSettingsExitFailure('STALE_EXIT_ATTEMPT'))
      }

      const activeAttempt = state.activeAttempt
      if (activeAttempt) {
        return activeAttempt.id === attemptId
          ? activeAttempt.preparePromise
          : Promise.resolve(generalSettingsExitFailure('EXIT_ATTEMPT_BUSY'))
      }

      const snapshotOwner: unknown = state.snapshotRef.value
      if (!isGeneralSettingsExitApi(snapshotOwner)) {
        return Promise.resolve(generalSettingsExitFailure('EXIT_OWNER_UNAVAILABLE'))
      }
      const children: GeneralSettingsExitChild[] = [{
        role: 'snapshot',
        api: snapshotOwner,
        prepareInvoked: false,
        abortCompleted: false,
        commitCompleted: false,
      }]
      if (props.settings.saveDataLocation === 'custom') {
        const pickerOwner: unknown = state.saveDataPickerRef.value
        if (!isGeneralSettingsExitApi(pickerOwner)) {
          return Promise.resolve(generalSettingsExitFailure('EXIT_OWNER_UNAVAILABLE'))
        }
        children.push({
          role: 'save-data-picker',
          api: pickerOwner,
          prepareInvoked: false,
          abortCompleted: false,
          commitCompleted: false,
        })
      }

      let resolvePrepare!: (result: GeneralSettingsExitResult) => void
      const preparePromise = new Promise<GeneralSettingsExitResult>((resolve) => {
        resolvePrepare = resolve
      })
      const attempt: GeneralSettingsExitAttempt = {
        id: attemptId,
        phase: 'preparing',
        preparePromise,
        commitPromise: null,
        children,
        continuationWork: new Set(),
      }
      const acceptedWork = Array.from(state.pendingWork)
      state.activeAttempt = attempt
      state.continuationLock.value = true
      void runGeneralSettingsExitPreparation(state, attempt, acceptedWork).then(
        (result) => {
          if (!state.alive || state.ended) {
            resolvePrepare(generalSettingsExitFailure('EXIT_OWNER_ENDED'))
          } else if (state.activeAttempt !== attempt) {
            resolvePrepare(generalSettingsExitFailure('STALE_EXIT_ATTEMPT'))
          } else {
            resolvePrepare(result)
          }
        },
        () => {
          if (state.activeAttempt === attempt && !state.ended) attempt.phase = 'failed'
          resolvePrepare(generalSettingsExitFailure(
            state.ended
              ? 'EXIT_OWNER_ENDED'
              : state.activeAttempt === attempt
                ? 'EXIT_OPERATION_FAILED'
                : 'STALE_EXIT_ATTEMPT',
          ))
        },
      )
      return preparePromise
    }

    const commitExit = (attemptId: string): Promise<GeneralSettingsExitResult> => {
      if (!isValidGeneralSettingsExitAttemptId(attemptId)) {
        return Promise.resolve(generalSettingsExitFailure('INVALID_EXIT_ATTEMPT'))
      }
      if (!state.alive || state.ended) {
        return Promise.resolve(generalSettingsExitFailure('EXIT_OWNER_ENDED'))
      }
      if (state.retiredAttemptIds.has(attemptId)) {
        return Promise.resolve(generalSettingsExitFailure('STALE_EXIT_ATTEMPT'))
      }

      const attempt = state.activeAttempt
      if (!attempt) return Promise.resolve(generalSettingsExitFailure('EXIT_NOT_PREPARED'))
      if (attempt.id !== attemptId) {
        return Promise.resolve(generalSettingsExitFailure('EXIT_ATTEMPT_BUSY'))
      }
      if (attempt.phase === 'committing') {
        return attempt.commitPromise
          ?? Promise.resolve(generalSettingsExitFailure('EXIT_ATTEMPT_BUSY'))
      }
      if (attempt.phase !== 'ready') {
        return Promise.resolve(generalSettingsExitFailure('EXIT_NOT_PREPARED'))
      }
      retirePreparedPickerIfNoLongerRequired(attempt)

      let resolveCommit!: (result: GeneralSettingsExitResult) => void
      const commitPromise = new Promise<GeneralSettingsExitResult>((resolve) => {
        resolveCommit = resolve
      })
      attempt.phase = 'committing'
      attempt.commitPromise = commitPromise
      void runGeneralSettingsExitCommit(state, attempt).then(
        resolveCommit,
        () => {
          if (state.activeAttempt === attempt && !state.ended) {
            attempt.phase = 'ready'
            attempt.commitPromise = null
          }
          resolveCommit(generalSettingsExitFailure(
            state.ended
              ? 'EXIT_OWNER_ENDED'
              : state.activeAttempt === attempt
                ? 'EXIT_OPERATION_FAILED'
                : 'STALE_EXIT_ATTEMPT',
          ))
        },
      )
      return commitPromise
    }

    const abortExit = (attemptId: string): GeneralSettingsExitResult => {
      if (!isValidGeneralSettingsExitAttemptId(attemptId)) {
        return generalSettingsExitFailure('INVALID_EXIT_ATTEMPT')
      }
      if (!state.alive || state.ended) {
        return generalSettingsExitFailure('EXIT_OWNER_ENDED')
      }
      if (state.retiredAttemptIds.has(attemptId)) {
        return generalSettingsExitFailure('STALE_EXIT_ATTEMPT')
      }

      const attempt = state.activeAttempt
      if (!attempt) return generalSettingsExitFailure('EXIT_NOT_PREPARED')
      if (attempt.id !== attemptId) return generalSettingsExitFailure('EXIT_ATTEMPT_BUSY')
      if (attempt.phase === 'committing') {
        return generalSettingsExitFailure('EXIT_ATTEMPT_BUSY')
      }

      let firstFailure: GeneralSettingsExitResult | null = null
      for (const child of attempt.children) {
        if (!child.prepareInvoked || child.abortCompleted) continue
        const result = invokeGeneralSettingsChildAbort(child, attempt.id)
        if (result.ok || result.code === 'EXIT_NOT_PREPARED' || result.code === 'STALE_EXIT_ATTEMPT') {
          child.abortCompleted = true
          continue
        }
        if (result.code === 'EXIT_OWNER_ENDED') {
          state.ended = true
          state.continuationLock.value = true
          state.resolveOwnerEnded()
          return result
        }
        if (!firstFailure) firstFailure = result
      }
      if (firstFailure) return firstFailure

      state.retiredAttemptIds.add(attempt.id)
      state.activeAttempt = null
      state.continuationLock.value = false
      return { ok: true }
    }

    expose({ prepareExit, commitExit, abortExit })

    onBeforeUnmount(() => {
      state.alive = false
      state.ended = true
      state.continuationLock.value = true
      state.resolveOwnerEnded()
    })
    return {
      t,
      backgroundProviderStatus,
      backgroundProviderTitleId,
      backgroundProviderDescriptionId,
      prepareExit,
      commitExit,
      abortExit,
      isGeneralSettingsAlive: () => state.alive && !state.ended,
      isGeneralExitActionsBlocked: continuationLock,
      saveDataPickerRef,
      databaseSnapshotSettingsRef: snapshotRef,
      canAdmitGeneralSettingsIntent: canAdmitIntent,
      beginGeneralSettingsWork: beginAcceptedWork,
    }
  },
  data() {
    return {
      currentLanguage: getCurrentLanguage(),
      languageOptions: availableLanguages
    }
  },
  computed: {
    currentCategoryCardStyle(): string {
      return resolveCategoryCardStyle(this.settings.appearance || {})
    },
    categoryCardStyleOptions() {
      return [
        { value: 'minimal', label: this.$t('settings.categoryCardStyle.minimal') },
        { value: 'illustrated', label: this.$t('settings.categoryCardStyle.illustrated') },
      ]
    },
    frostedSurfacesEnabled(): boolean {
      return resolveSurfaceMaterial({
        themeId: this.settings.appearance?.themeId || this.settings.theme || 'auto',
        surfaceMaterial: this.settings.appearance?.surfaceMaterial,
      }) === 'frosted'
    },
    databaseSnapshotCommands(): DatabaseSnapshotCommands {
      return {
        restore: typeof window.electronAPI?.databaseSnapshotRestore === 'function'
          ? (candidateId: string): Promise<DatabaseSnapshotRestoreResult> => {
            const api = window.electronAPI
            if (!api || typeof api.databaseSnapshotRestore !== 'function') {
              return Promise.resolve({ ok: false as const, code: 'API_UNAVAILABLE' })
            }
            return api.databaseSnapshotRestore(candidateId)
          }
          : undefined,
        create: (): Promise<DatabaseSnapshotCreateResult> => {
          const api = window.electronAPI
          if (!api || typeof api.databaseSnapshotCreate !== 'function') {
            return Promise.resolve({ ok: false as const, code: 'API_UNAVAILABLE' })
          }
          return api.databaseSnapshotCreate()
        },
        inspect: (): Promise<DatabaseSnapshotInspectResult> => {
          const api = window.electronAPI
          if (!api || typeof api.databaseSnapshotInspect !== 'function') {
            return Promise.resolve({ ok: false as const, code: 'API_UNAVAILABLE' })
          }
          return api.databaseSnapshotInspect()
        },
        openLast: (): Promise<DatabaseSnapshotOpenLastResult> => {
          const api = window.electronAPI
          if (!api || typeof api.databaseSnapshotOpenLast !== 'function') {
            return Promise.resolve({ ok: false as const, code: 'API_UNAVAILABLE' })
          }
          return api.databaseSnapshotOpenLast()
        },
      }
    },
    maxBackupCountValue() {
      return this.settings.maxBackupCount ?? 5
    },
    themeOptions() {
      return [
        { value: 'dark', label: this.t('settings.theme.dark') },
        { value: 'ukiyoe', label: this.t('settings.theme.ukiyoe') },
        { value: 'chinese', label: this.t('settings.theme.chinese') },
        { value: 'forest', label: this.t('settings.theme.forest') },
        { value: 'ocean', label: this.t('settings.theme.ocean') },
        { value: 'cream', label: this.t('settings.theme.cream') },
        { value: 'a', label: this.t('settings.theme.a') },
        { value: 'b', label: this.t('settings.theme.b') },
        { value: 'd', label: this.t('settings.theme.d') },
        { value: 'auto', label: this.t('settings.theme.auto') }
      ]
    },
    saveDataLocationOptions() {
      return [
        { value: 'default', label: this.t('settings.saveData.default') },
        { value: 'custom', label: this.t('settings.saveData.custom') }
      ]
    }
  },

  
  methods: {
    onLanguageChange(lang: string) {
      if (!this.canAdmitGeneralSettingsIntent()) return
      setLanguage(lang)
      this.currentLanguage = lang
      notify.toast('success', this.t('messages.saveSuccess'), this.t('settings.language.description'))
    },
    
    updateSetting(key: string, value: any) {
      this.$emit('update:settings', { key, value })
    },
    
    onCategoryCardStyleChange(style: string) {
      if (!this.canAdmitGeneralSettingsIntent()) return
      if (style !== 'minimal' && style !== 'illustrated') return
      this.updateSetting('appearance.categoryCardStyle', style)
    },
    onSurfaceMaterialChange(enabled: boolean) {
      if (!this.canAdmitGeneralSettingsIntent()) return
      this.updateSetting('appearance.surfaceMaterial', enabled ? 'frosted' : 'ordinary')
    },
    onThemeChange(newTheme: string) {
      if (!this.canAdmitGeneralSettingsIntent()) return
      this.updateSetting('theme', newTheme)
      // 实时应用主题变化
      this.applyTheme(newTheme)
    },

    onRecommendationsToggleChange(enabled: boolean) {
      if (!this.canAdmitGeneralSettingsIntent()) return
      this.$emit('request-recommendations-toggle', enabled)
    },

    async onSafetyKeyShortcutChange(shortcut: string) {
      if (shortcut === this.settings.safetyKeyShortcut) return
      const settleWork = this.beginGeneralSettingsWork()
      if (!settleWork) return
      let succeeded = false
      try {
        if (this.settings.safetyKeyEnabled) {
          const result = await window.electronAPI?.setSafetyKey?.(true, this.settings.safetyKeyUrl, shortcut)
          if (!this.isGeneralSettingsAlive()) return
          if (!isSuccessfulNativeResult(result)) {
            notify.error(this.t('settings.general.safetyKeyFailed'), result?.error || this.t('settings.general.safetyKeyFailedDetail'))
            return
          }
        }
        this.updateSetting('safetyKeyShortcut', shortcut)
        succeeded = true
      } catch (error) {
        if (this.isGeneralSettingsAlive()) {
          notify.error(this.t('settings.general.safetyKeyFailed'), this.t('settings.general.safetyKeyFailedDetail'))
          console.error('更新安全键失败:', error)
        }
      } finally {
        settleWork(succeeded)
      }
    },
    
    applyTheme(theme: string) {
      // 第 21 阶段 Round 1：委托 useAppearance 单一入口（DOM 写入收敛到单例）
      appearanceManager.applyThemeOnly(theme)
      const actualTheme = appearanceManager.getResolvedTheme()

      // 通知父组件主题变化
      this.$emit('theme-changed', actualTheme)
    },
    
    async onAutoStartChange(newValue: boolean) {
      const settleWork = this.beginGeneralSettingsWork()
      if (!settleWork) return
      let operationSucceeded = false
      try {
        if (!this.isGeneralSettingsAlive()) return
        this.updateSetting('autoStart', newValue)
        try {
          if (window.electronAPI && window.electronAPI.setAutoStart) {
            const result = await window.electronAPI.setAutoStart(newValue)
            if (!this.isGeneralSettingsAlive()) return
            if (result.success) {
              this.showNotification(
                this.t('settings.general.autoStartUpdated'),
                this.t(newValue ? 'settings.general.autoStartEnabled' : 'settings.general.autoStartDisabled')
              )
              operationSucceeded = isSuccessfulNativeResult(result)
            } else {
              console.error('开机自启设置更新失败:', result.error)
              alertService.error(this.t('settings.general.autoStartFailed', { error: result.error }))
              this.updateSetting('autoStart', !newValue)
            }
          } else {
            console.warn('当前环境不支持开机自启功能')
            alertService.warning(this.t('settings.general.autoStartNotSupported'))
            this.updateSetting('autoStart', !newValue)
          }
        } catch (error: any) {
          if (!this.isGeneralSettingsAlive()) return
          console.error('更新开机自启设置失败:', error)
          alertService.error(this.t('settings.general.autoStartUpdateFailed', { error: error.message }))
          this.updateSetting('autoStart', !newValue)
        }
      } finally {
        settleWork(operationSucceeded)
      }
    },
    
    async onMinimizeToTrayChange(newValue: boolean) {
      const settleWork = this.beginGeneralSettingsWork()
      if (!settleWork) return
      let operationSucceeded = false
      try {
        if (!this.isGeneralSettingsAlive()) return
        this.updateSetting('minimizeToTray', newValue)
        try {
          if (window.electronAPI && window.electronAPI.setMinimizeToTray) {
            const result = await window.electronAPI.setMinimizeToTray(newValue)
            if (!this.isGeneralSettingsAlive()) return
            if (result.success) {
              console.log('最小化到托盘设置更新成功:', result.enabled)
              this.showNotification(
                this.t('settings.general.minimizeToTrayUpdated'),
                result.enabled ? this.t('settings.general.minimizeToTrayEnabled') : this.t('settings.general.minimizeToTrayDisabled')
              )
              operationSucceeded = isSuccessfulNativeResult(result)
            } else {
              console.error('最小化到托盘设置更新失败:', result.error)
              notify.error(this.t('messages.error'), this.t('settings.general.minimizeToTrayFailed', { error: result.error }))
              this.updateSetting('minimizeToTray', !newValue)
            }
          } else {
            console.warn('当前环境不支持最小化到托盘功能')
            notify.warning(this.t('common.warning'), this.t('settings.general.minimizeToTrayNotSupported'))
            this.updateSetting('minimizeToTray', !newValue)
          }
        } catch (error: any) {
          if (!this.isGeneralSettingsAlive()) return
          console.error('更新最小化到托盘设置失败:', error)
          notify.error(this.t('messages.error'), this.t('settings.general.minimizeToTrayUpdateFailed', { error: error.message }))
          this.updateSetting('minimizeToTray', !newValue)
        }
      } finally {
        settleWork(operationSucceeded)
      }
    },
    
    async onDisguiseModeChange(newValue: boolean) {
      const settleWork = this.beginGeneralSettingsWork()
      if (!settleWork) return
      let operationSucceeded = false
      try {
        if (!this.isGeneralSettingsAlive()) return
        this.updateSetting('disguiseMode', newValue)
        console.log('伪装模式设置已更新:', newValue)

      try {
        const disguiseManager = await import('../../utils/DisguiseManager.js')
        if (!this.isGeneralSettingsAlive()) {
          return
        }
        disguiseManager.default.clearCache()
        operationSucceeded = true
        console.log('伪装图片缓存已清除')
      } catch (error) {
        if (!this.isGeneralSettingsAlive()) {
          return
        }
        console.error('清除伪装图片缓存失败:', error)
      }
      
      try {
        const event = new CustomEvent('disguise-mode-changed', {
          detail: { enabled: newValue }
        })
        window.dispatchEvent(event)
        console.log('已触发 disguise-mode-changed 事件')
      } catch (error) {
        console.error('触发伪装模式变化事件失败:', error)
      }
      
      notify.success(
        this.t('settings.general.disguiseModeUpdated'), 
        newValue ? this.t('settings.general.disguiseModeEnabled') : this.t('settings.general.disguiseModeDisabled')
      )
      } finally {
        settleWork(operationSucceeded)
      }
    },
    
    async onSafetyKeyChange(newValue: boolean) {
      const settleWork = this.beginGeneralSettingsWork()
      if (!settleWork) return
      let operationSucceeded = false
      let nativeSucceeded = false
      try {
        if (!this.isGeneralSettingsAlive()) return
        this.updateSetting('safetyKeyEnabled', newValue)
        console.log('安全键设置已更新:', newValue)

      if (window.electronAPI && window.electronAPI.setSafetyKey) {
        try {
        const result = await window.electronAPI.setSafetyKey(
          newValue, 
          this.settings.safetyKeyUrl,
          this.settings.safetyKeyShortcut
        )
          if (!this.isGeneralSettingsAlive()) {
            return
          }
          if (result.success) {
            nativeSucceeded = isSuccessfulNativeResult(result)
            console.log('✅ 安全键全局快捷键已', newValue ? '启用' : '禁用')
          } else {
            console.warn('设置安全键失败:', result.error)
            notify.error(
              this.t('settings.general.safetyKeyFailed'), 
              result.error || this.t('settings.general.safetyKeyFailedDetail')
            )
            this.updateSetting('safetyKeyEnabled', !newValue)
            return
          }
        } catch (error: any) {
          if (!this.isGeneralSettingsAlive()) {
            return
          }
          console.error('设置安全键失败:', error)
          notify.error(this.t('settings.general.safetyKeyFailed'), error.message)
          this.updateSetting('safetyKeyEnabled', !newValue)
          return
        }
      }
      
      try {
        const event = new CustomEvent('safety-key-changed', {
          detail: { 
            enabled: newValue,
            url: this.settings.safetyKeyUrl
          }
        })
        window.dispatchEvent(event)
        console.log('已触发 safety-key-changed 事件')
      } catch (error) {
        console.error('触发安全键变化事件失败:', error)
      }
      
      notify.success(
        this.t('settings.general.safetyKeyUpdated'), 
        newValue ? this.t('settings.general.safetyKeyEnabled') : this.t('settings.general.safetyKeyDisabled')
      )
        operationSucceeded = nativeSucceeded
      } finally {
        settleWork(operationSucceeded)
      }
    },
    
    async onSafetyKeyUrlChange(newUrl: string) {
      const settleWork = this.beginGeneralSettingsWork()
      if (!settleWork) return
      let operationSucceeded = !this.settings.safetyKeyEnabled
      try {
        if (!this.isGeneralSettingsAlive()) return
        this.updateSetting('safetyKeyUrl', newUrl)
      // 当安全键URL变化时，更新全局快捷键设置
      if (this.settings.safetyKeyEnabled && window.electronAPI && window.electronAPI.setSafetyKey) {
        try {
          const result = await window.electronAPI.setSafetyKey(true, newUrl, this.settings.safetyKeyShortcut)
          if (!this.isGeneralSettingsAlive()) {
            return
          }
          operationSucceeded = isSuccessfulNativeResult(result)
          if (result.success) {
            console.log('✅ 安全键URL已更新')
          } else {
            console.warn('更新安全键URL失败:', result.error)
          }
        } catch (error) {
          if (!this.isGeneralSettingsAlive()) {
            return
          }
          console.error('更新安全键URL失败:', error)
        }
      } else if (this.settings.safetyKeyEnabled) {
        operationSucceeded = false
      }
      
      // 触发自定义事件，通知 App.vue
      if (this.settings.safetyKeyEnabled) {
        try {
          const event = new CustomEvent('safety-key-changed', {
            detail: { 
              enabled: this.settings.safetyKeyEnabled,
              url: newUrl
            }
          })
          window.dispatchEvent(event)
        } catch (error) {
          console.error('触发安全键URL变化事件失败:', error)
        }
      }
      } finally {
        settleWork(operationSucceeded)
      }
    },

    async onShowWindowShortcutEnabledChange(newValue: boolean) {
      const settleWork = this.beginGeneralSettingsWork()
      if (!settleWork) return
      let operationSucceeded = false
      try {
        if (!this.isGeneralSettingsAlive()) return
        this.updateSetting('showWindowShortcutEnabled', newValue)
        if (window.electronAPI && window.electronAPI.updateShowWindowShortcut) {
          try {
            const result = await window.electronAPI.updateShowWindowShortcut(newValue ? this.settings.showWindowShortcut : '')
            if (!this.isGeneralSettingsAlive()) return
            if (result.success) {
              console.log('✅ 打开软件快捷键已', newValue ? '启用' : '禁用')
              notify.success(this.t('settings.general.showWindowShortcutUpdated'), newValue ? this.t('settings.general.showWindowShortcutEnabled') : this.t('settings.general.showWindowShortcutDisabled'))
              operationSucceeded = isSuccessfulNativeResult(result)
            } else {
              console.warn('更新打开软件快捷键失败:', result.error)
              notify.error(this.t('messages.error'), result.error || this.t('settings.general.showWindowShortcutUpdateFailed'))
              this.updateSetting('showWindowShortcutEnabled', !newValue)
            }
          } catch (error: any) {
            if (!this.isGeneralSettingsAlive()) return
            console.error('更新打开软件快捷键失败:', error)
            notify.error(this.t('messages.error'), error.message)
            this.updateSetting('showWindowShortcutEnabled', !newValue)
          }
        }
      } finally {
        settleWork(operationSucceeded)
      }
    },

    async onShowWindowShortcutChange(newKey: string) {
      const settleWork = this.beginGeneralSettingsWork()
      if (!settleWork) return
      let operationSucceeded = !this.settings.showWindowShortcutEnabled
      try {
        if (!this.isGeneralSettingsAlive()) return
        this.updateSetting('showWindowShortcut', newKey)
        if (this.settings.showWindowShortcutEnabled && window.electronAPI && window.electronAPI.updateShowWindowShortcut) {
          try {
            const result = await window.electronAPI.updateShowWindowShortcut(newKey)
            if (!this.isGeneralSettingsAlive()) return
            if (result.success) {
              console.log('✅ 打开软件快捷键已更新为:', newKey)
              notify.success(this.t('settings.general.showWindowShortcutUpdated'), this.t('settings.general.showWindowShortcutSet', { key: newKey }))
              operationSucceeded = isSuccessfulNativeResult(result)
            } else {
              console.warn('更新打开软件快捷键失败:', result.error)
              notify.error(this.t('messages.error'), result.error || this.t('settings.general.showWindowShortcutUpdateFailed'))
              this.updateSetting('showWindowShortcut', this.settings.showWindowShortcut)
            }
          } catch (error: any) {
            if (!this.isGeneralSettingsAlive()) return
            console.error('更新打开软件快捷键失败:', error)
            notify.error(this.t('messages.error'), error.message)
            this.updateSetting('showWindowShortcut', this.settings.showWindowShortcut)
          }
        }
      } finally {
        settleWork(operationSucceeded)
      }
    },
    
    onSaveDataLocationChange(_newLocation: string) {
      // Relocation is unavailable. Keep the configured mode and library path,
      // including when a stale renderer/programmatic event reaches this owner.
      return
    },
    
    onAutoBackupEnabledChange(newValue: boolean) {
      if (!this.canAdmitGeneralSettingsIntent()) return
      this.updateSetting('autoBackupEnabled', newValue)
      console.log('自动备份开关已更新:', newValue)
      
      if (!newValue) {
        this.updateSetting('autoBackupInterval', 0)
      } else {
        if (this.settings.autoBackupInterval < 5) {
          this.updateSetting('autoBackupInterval', 5)
        }
      }
      
      try {
        const event = new CustomEvent('auto-backup-interval-changed', {
          detail: { 
            interval: newValue ? this.settings.autoBackupInterval : 0
          }
        })
        window.dispatchEvent(event)
        console.log('已触发 auto-backup-interval-changed 事件')
      } catch (error) {
        console.error('触发自动备份时间间隔变化事件失败:', error)
      }
      
      if (newValue) {
        notify.success(this.t('settings.general.autoBackupEnabled'), this.t('settings.general.autoBackupIntervalSet', { interval: this.settings.autoBackupInterval }))
      } else {
        notify.success(this.t('settings.general.autoBackupDisabled'), this.t('settings.general.autoBackupDisabledDetail'))
      }
    },
    
    onAutoBackupIntervalChange(newInterval: number) {
      if (!this.canAdmitGeneralSettingsIntent()) return
      this.updateSetting('autoBackupInterval', newInterval)
      console.log('自动备份时间间隔已更新:', newInterval, '分钟')
      
      try {
        const event = new CustomEvent('auto-backup-interval-changed', {
          detail: { 
            interval: this.settings.autoBackupEnabled ? newInterval : 0
          }
        })
        window.dispatchEvent(event)
        console.log('已触发 auto-backup-interval-changed 事件')
      } catch (error) {
        console.error('触发自动备份时间间隔变化事件失败:', error)
      }
      
      notify.success(this.t('settings.general.autoBackupIntervalUpdated'), this.t('settings.general.autoBackupIntervalSet', { interval: newInterval }))
    },
    
    onMaxBackupCountChange(newCount: number) {
      if (!this.canAdmitGeneralSettingsIntent()) return
      this.updateSetting('maxBackupCount', newCount)
      console.log('保留备份数量已更新:', newCount, '个')
      notify.success(this.t('settings.general.backupCountUpdated'), this.t('settings.general.backupCountSet', { count: newCount }))
    },
    
    async handleSaveDataBrowse({ result }: { result: any }) {
      const settleWork = this.beginGeneralSettingsWork(true)
      if (!settleWork) return
      let continuationCompleted = false
      try {
        if (!this.isGeneralSettingsAlive()) return
        if (result && result.success) {
          this.updateSetting('saveDataPath', result.directory)
          this.updateSetting('saveDataLocation', 'custom')
        
          const newSaveDataPath = result.directory + '/SaveData'
          const saveManagerUpdated = saveManager.setDataDirectory(newSaveDataPath)
          if (saveManagerUpdated) {
            console.log('SaveManager数据目录已更新为:', newSaveDataPath)
          }
        
        // 路径和位置更新后的设置持久化由父 SettingsView 现有 watcher 负责。
        
          const message = result.message || this.t('settings.general.saveDataDirectoryUpdated')
          let detailMessage = this.t('settings.general.saveDataDirectorySet', { directory: result.directory })
        
          if (result.copiedFiles && result.copiedFiles > 0) {
            detailMessage += `\n\n${this.t('settings.general.saveDataFilesCopied', { count: result.copiedFiles })}`
            detailMessage += `\n${message}`
          } else {
            detailMessage += `\n\n${message}`
          }
        
          notify.success(this.t('settings.general.saveDataDirectoryUpdated'), detailMessage)
        
          if (result.copiedFiles && result.copiedFiles > 0) {
            console.log('存档数据复制完成:', {
              directory: result.directory,
              copiedFiles: result.copiedFiles,
              message: result.message
            })
          }
        } else if (result && !result.success) {
          const errorMessage = result.error || this.t('settings.general.saveDataUnknownError')
          notify.error(this.t('settings.general.saveDataFailed'), errorMessage)
          console.error('设置存档目录失败:', result.error)
        }
        continuationCompleted = true
      } finally {
        settleWork(continuationCompleted)
      }
    },
    
    async openSaveDataFolder() {
      const settleWork = this.beginGeneralSettingsWork()
      if (!settleWork) return
      let operationSucceeded = false
      try {
        if (!this.isGeneralSettingsAlive()) return
        try {
        if (window.electronAPI && window.electronAPI.openFolder) {
          let saveDataPath = ''
          
          if (this.settings.saveDataLocation === 'default') {
            saveDataPath = 'SaveData'
          } else if (this.settings.saveDataLocation === 'custom') {
            saveDataPath = this.settings.saveDataPath
          }
          
          if (!saveDataPath || saveDataPath.trim() === '') {
            saveDataPath = 'SaveData'
          }
          
          console.log('尝试打开存档文件夹:', saveDataPath)
          
          try {
            if (window.electronAPI.ensureDirectory) {
              const ensureResult = await window.electronAPI.ensureDirectory(saveDataPath)
              if (!this.isGeneralSettingsAlive()) {
                return
              }
              if (ensureResult.success) {
                console.log('存档目录已确保存在:', saveDataPath)
              }
            }
          } catch (error) {
            if (!this.isGeneralSettingsAlive()) {
              return
            }
            console.warn('创建存档目录失败:', error)
          }
          
          const result = await window.electronAPI.openFolder(saveDataPath)
          if (!this.isGeneralSettingsAlive()) {
            return
          }
          if (result.success) {
            console.log('存档文件夹已打开')
            notify.success(this.t('settings.general.folderOpened'), this.t('settings.general.folderOpenedDetail', { path: saveDataPath }))
            operationSucceeded = isSuccessfulNativeResult(result)
          } else {
            console.error('打开存档文件夹失败:', result.error)
            notify.error(this.t('settings.general.folderOpenFailed'), this.t('settings.general.folderOpenFailedDetail', { error: result.error }))
          }
        } else {
          const saveDataPath = this.settings.saveDataLocation === 'default' 
            ? 'SaveData' 
            : (this.settings.saveDataPath || 'SaveData')
          notify.info(this.t('settings.general.folderPath'), `${saveDataPath}\n\n${this.t('settings.general.browserEnvironmentNote')}`)
          operationSucceeded = true
        }
      } catch (error: any) {
        if (!this.isGeneralSettingsAlive()) {
          return
        }
        console.error('打开存档文件夹失败:', error)
        notify.error(this.t('settings.general.folderOpenFailed'), this.t('settings.general.folderOpenFailedDetail', { error: error.message }))
        }
      } finally {
        settleWork(operationSucceeded)
      }
    },
    
    resetSettings() {
      if (!this.canAdmitGeneralSettingsIntent()) return
      this.$emit('action', { type: 'reset-settings' })
    },
    
    async showNotification(title: string, message: string) {
      if (!this.isGeneralSettingsAlive()) return

      const api = window.electronAPI
      if (api?.showNotification) {
        try {
          await api.showNotification(title, message)
        } catch {
          // Notification feedback must not undo a successfully applied setting.
        }
        return
      }

      if (!('Notification' in window)) return
      const BrowserNotification = window.Notification
      if (BrowserNotification.permission === 'granted') {
        if (this.isGeneralSettingsAlive()) {
          new BrowserNotification(title, { body: message })
        }
        return
      }
      if (BrowserNotification.permission === 'denied') return

      try {
        const permission = await BrowserNotification.requestPermission()
        if (permission === 'granted' && this.isGeneralSettingsAlive()) {
          new BrowserNotification(title, { body: message })
        }
      } catch {
        // A rejected permission request is optional feedback and stays contained.
      }
    }
  }
}
</script>

<style scoped>
.storage-location-control {
  border: 0;
  padding: 0;
  margin: 0;
  min-width: 0;
}

.grm-desktop-general-settings {
  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
  min-width: 0;
}

.grm-desktop-general-settings__surface {
  box-sizing: border-box;
  display: grid;
  align-content: start;
  width: 100%;
  max-width: 100%;
  min-width: 0;
}

.grm-desktop-general-settings__rows {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.625rem;
  min-width: 0;
}

.grm-desktop-general-settings__rows :deep(.setting-item),
.grm-desktop-general-settings__row {
  box-sizing: border-box;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(8.5rem, 40%);
  align-items: center;
  gap: 0.85rem 1rem;
  width: 100%;
  min-width: 0;
  padding: 0.875rem 1rem;
  border: 1px solid color-mix(in srgb, var(--border-color) 76%, transparent);
  border-radius: 14px;
  background: color-mix(in srgb, var(--bg-card) 90%, var(--bg-page));
  box-shadow: var(--shadow-xs);
  transition: background-color 160ms ease, border-color 160ms ease;
}

.grm-desktop-general-settings__row--danger {
  border-left: 3px solid color-mix(in srgb, var(--status-error) 42%, var(--border-color));
}

.grm-desktop-general-settings__row--background-provider {
  border: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--border-color) 76%, transparent);
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  transition: none;
}

.grm-desktop-general-settings__background-provider-status {
  min-width: 0;
  color: var(--text-primary);
  font-size: 0.75rem;
  font-weight: 500;
  line-height: 1.5;
  text-align: right;
  overflow-wrap: anywhere;
}

.grm-desktop-general-settings__rows :deep(.setting-label),
.grm-desktop-general-settings__label {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
}

.grm-desktop-general-settings__rows :deep(.setting-title),
.grm-desktop-general-settings__title {
  color: var(--text-primary);
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.grm-desktop-general-settings__rows :deep(.setting-desc),
.grm-desktop-general-settings__description {
  color: var(--text-secondary);
  font-size: 0.75rem;
  font-weight: 400;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.grm-desktop-general-settings__rows :deep(.setting-control),
.grm-desktop-general-settings__control {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 0.5rem;
  width: 100%;
  max-width: 100%;
  min-width: 0;
}

.grm-desktop-general-settings__rows :deep(.setting-control > *) {
  box-sizing: border-box;
  max-width: 100%;
  min-width: 0;
  min-height: 44px;
}

.grm-desktop-general-settings__rows :deep(.setting-select),
.grm-desktop-general-settings__rows :deep(.setting-input) {
  box-sizing: border-box;
  width: 100%;
  max-width: 18rem;
  min-width: 0 !important;
  min-height: 44px;
  padding: 0.65rem 0.8rem;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg-card) 88%, var(--bg-page));
  color: var(--text-primary);
  font: inherit;
  font-size: 0.875rem;
  font-weight: 400;
  line-height: 1.5;
}

.grm-desktop-general-settings__rows :deep(.setting-input::placeholder) {
  color: var(--text-secondary);
  opacity: 0.82;
}

.grm-desktop-general-settings__rows :deep(.setting-input:read-only) {
  background: color-mix(in srgb, var(--bg-page) 58%, var(--bg-card));
  cursor: default;
}

.grm-desktop-general-settings__rows :deep(.file-input-group) {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.5rem;
  width: 100%;
  max-width: 22rem;
  min-width: 0;
}

.grm-desktop-general-settings__rows :deep(.file-input-group .setting-input) {
  width: 100%;
  max-width: 100%;
}

.grm-desktop-general-settings__rows :deep(.btn-browse) {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 5rem;
  min-height: 44px;
  padding: 0.6rem 0.85rem;
  border: 1px solid color-mix(in srgb, var(--color-primary) 35%, var(--border-color));
  border-radius: 10px;
  background: var(--color-primary);
  color: var(--text-inverse, #fff);
  font: inherit;
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.5;
  white-space: normal;
  cursor: pointer;
  transition: background-color 160ms ease, border-color 160ms ease;
}

.grm-desktop-general-settings__rows :deep(.btn-browse:hover) {
  background: var(--color-primary-hover);
  border-color: var(--color-primary-hover);
}

.grm-desktop-general-settings__rows :deep(.setting-slider) {
  box-sizing: border-box;
  width: min(100%, 15rem);
  max-width: 100%;
  min-width: 0;
  margin-right: 0;
}

.grm-desktop-general-settings__rows :deep(.setting-value) {
  min-width: 3.5rem;
  color: var(--text-secondary);
  font-size: 0.875rem;
  font-weight: 400;
  line-height: 1.5;
  text-align: end;
}

.grm-desktop-general-settings__rows :deep(.fun-switch) {
  width: 50px;
  height: 44px;
  flex: 0 0 50px;
}

.grm-desktop-general-settings__rows :deep(.fun-switch__slider) {
  top: 10px;
  bottom: 10px;
  background-color: color-mix(in srgb, var(--text-secondary) 28%, var(--bg-card));
}

.grm-desktop-general-settings__rows :deep(.fun-switch input:checked + .fun-switch__slider) {
  background-color: var(--color-primary);
}

.grm-desktop-general-settings__rows :deep(.fun-switch input:focus-visible + .fun-switch__slider) {
  outline: 2px solid var(--color-primary);
  outline-offset: 3px;
}

.grm-desktop-general-settings__rows :deep(.shortcut-display) {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.3rem;
  min-width: 0;
  max-width: 100%;
}

.grm-desktop-general-settings__rows :deep(.btn-edit-shortcut) {
  display: inline-grid;
  place-items: center;
  box-sizing: border-box;
  min-width: 44px;
  min-height: 44px;
  margin-left: 0.25rem;
  padding: 0.35rem;
  border-radius: 10px;
}

.grm-desktop-general-settings__action {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.55rem;
  min-width: 8.5rem;
  max-width: 100%;
  min-height: 44px;
  padding: 0.65rem 0.9rem;
  border: 1px solid var(--border-color);
  border-radius: 11px;
  color: var(--text-primary);
  font: inherit;
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.5;
  text-align: center;
  white-space: normal;
  cursor: pointer;
  transition: background-color 160ms ease, border-color 160ms ease;
}

.grm-desktop-general-settings__action--secondary {
  background: color-mix(in srgb, var(--bg-card) 72%, var(--color-primary-soft));
}

.grm-desktop-general-settings__action--secondary:hover {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--bg-card) 50%, var(--color-primary-soft));
}

.grm-desktop-general-settings__action--danger {
  border-color: color-mix(in srgb, var(--status-error) 42%, var(--border-color));
  background: var(--status-error-soft);
  color: var(--status-error);
}

.grm-desktop-general-settings__action--danger:hover {
  border-color: var(--status-error);
  background: color-mix(in srgb, var(--status-error-soft) 78%, var(--bg-card));
}

.grm-desktop-general-settings__action-icon {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
}

.grm-desktop-general-settings__rows :deep(:focus-visible),
.grm-desktop-general-settings__action:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.grm-desktop-general-settings__rows :deep(.setting-select:focus-visible),
.grm-desktop-general-settings__rows :deep(.setting-input:focus-visible) {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 3px var(--color-primary-soft);
}

:global([data-theme="a"] .grm-desktop-general-settings__rows .setting-item),
:global([data-theme="a"] .grm-desktop-general-settings__row) {
  border-radius: 13px;
  border-color: color-mix(in srgb, var(--border-color) 78%, transparent);
  background: color-mix(in srgb, var(--bg-card) 78%, transparent);
  box-shadow: var(--shadow-xs);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}

:global([data-theme="b"] .grm-desktop-general-settings__rows .setting-item),
:global([data-theme="b"] .grm-desktop-general-settings__row) {
  padding: 1rem 1.1rem;
  border-radius: 16px 11px 16px 11px;
  border-top-color: color-mix(in srgb, var(--color-accent) 28%, var(--border-color));
  background: linear-gradient(
    155deg,
    color-mix(in srgb, var(--bg-card) 96%, transparent),
    color-mix(in srgb, var(--bg-page) 24%, var(--bg-card))
  );
  box-shadow: var(--shadow-sm);
}

:global([data-theme="b"] .grm-desktop-general-settings__rows) {
  gap: 0.75rem;
}

:global([data-theme="d"] .grm-desktop-general-settings__rows .setting-item),
:global([data-theme="d"] .grm-desktop-general-settings__row) {
  border-left: 3px solid color-mix(in srgb, var(--color-accent) 38%, var(--border-color));
  border-radius: 17px 10px 17px 10px;
  background:
    radial-gradient(
      circle at 100% 0%,
      color-mix(in srgb, var(--color-accent) 13%, transparent),
      transparent 7rem
    ),
    linear-gradient(
      125deg,
      color-mix(in srgb, var(--bg-card) 90%, transparent),
      color-mix(in srgb, var(--bg-page) 18%, var(--bg-card))
    );
  box-shadow: var(--shadow-sm);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
}

:global([data-theme="a"] .grm-desktop-general-settings__rows .grm-desktop-general-settings__row--background-provider),
:global([data-theme="b"] .grm-desktop-general-settings__rows .grm-desktop-general-settings__row--background-provider),
:global([data-theme="d"] .grm-desktop-general-settings__rows .grm-desktop-general-settings__row--background-provider) {
  border: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--border-color) 76%, transparent);
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  transition: none;
}

@media (max-width: 900px) {
  .grm-desktop-general-settings__rows :deep(.setting-item),
  .grm-desktop-general-settings__row {
    grid-template-columns: minmax(0, 1fr) minmax(7.5rem, 42%);
    gap: 0.7rem;
    padding: 0.8rem 0.85rem;
  }
}

@media (max-width: 600px) {
  .grm-desktop-general-settings__rows :deep(.setting-item),
  .grm-desktop-general-settings__row {
    grid-template-columns: minmax(0, 1fr);
    gap: 0.55rem;
  }

  .grm-desktop-general-settings__rows :deep(.setting-control),
  .grm-desktop-general-settings__control {
    justify-content: flex-start;
  }

  .grm-desktop-general-settings__background-provider-status {
    text-align: left;
  }

  .grm-desktop-general-settings__rows :deep(.setting-select),
  .grm-desktop-general-settings__rows :deep(.setting-input) {
    max-width: 100%;
  }

  .grm-desktop-general-settings__action {
    min-width: 0;
    width: 100%;
  }

  :global([data-theme="d"] .grm-desktop-general-settings__rows .setting-item),
  :global([data-theme="d"] .grm-desktop-general-settings__row) {
    background-image: none;
  }
}

@media (max-width: 360px) {
  .grm-desktop-general-settings__rows :deep(.file-input-group) {
    grid-template-columns: minmax(0, 1fr);
  }

  .grm-desktop-general-settings__rows :deep(.btn-browse) {
    width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .grm-desktop-general-settings__rows :deep(.setting-item),
  .grm-desktop-general-settings__row,
  .grm-desktop-general-settings__action,
  .grm-desktop-general-settings__rows :deep(.btn-browse) {
    transition-duration: 0.01ms;
  }
}
</style>

