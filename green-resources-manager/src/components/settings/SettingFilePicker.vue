<template>
  <div class="setting-item">
    <label class="setting-label" :for="inputId">
      <span class="setting-title">{{ title }}</span>
      <span class="setting-desc" v-if="description">{{ description }}</span>
      <span v-if="pickerType === 'saveData'" :id="`${inputId}-relocation-notice`" class="setting-desc storage-relocation-notice">
        {{ storageRelocationNotice }}
      </span>
    </label>
    <div class="setting-control">
      <div class="file-input-group">
        <input 
          :id="inputId"
          type="text" 
          :value="modelValue"
          :placeholder="placeholder"
          class="setting-input"
          :aria-describedby="pickerType === 'saveData' ? `${inputId}-relocation-notice` : undefined"
          readonly
        >
        <button
          class="btn-browse"
          :disabled="(pickerType === 'saveData' || pickerType === 'screenshots' || pickerType === 'executable' || pickerType === 'image') && isSaveDataBrowseBlocked"
          @click="handleBrowse"
        >
          {{ browseButtonText }}
        </button>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { getCurrentInstance, nextTick, onBeforeUnmount, ref, type Ref } from 'vue'
import { readSaveDataPickerReply, selectedSettingsPath } from '../../utils/settingsPickerReply'

type SettingFilePickerExitCode =
  | 'INVALID_EXIT_ATTEMPT'
  | 'STALE_EXIT_ATTEMPT'
  | 'EXIT_ATTEMPT_BUSY'
  | 'EXIT_NOT_PREPARED'
  | 'EXIT_OWNER_ENDED'
  | 'EXIT_UNSUPPORTED_PICKER_TYPE'
  | 'EXIT_OPERATION_FAILED'

type SettingFilePickerExitResult = { ok: true } | { ok: false; code: SettingFilePickerExitCode }

type SettingFilePickerExitLease = {
  id: string
  status: 'preparing' | 'failed' | 'ready'
  preparePromise: Promise<SettingFilePickerExitResult>
}

type SettingFilePickerExitState = {
  alive: boolean
  ended: boolean
  activeSaveDataWork: Set<Promise<boolean>>
  activeGamePickerWork: Set<Promise<boolean>>
  retiredAttemptIds: Set<string>
  lease: SettingFilePickerExitLease | null
  browseBlocked: Ref<boolean>
}

type SettingFilePickerInstance = {
  pickerType: string
  storageRelocationNotice: string
  $emit: (event: string, ...args: unknown[]) => void
}

const settingFilePickerExitStates = new WeakMap<object, SettingFilePickerExitState>()

function getSettingFilePickerExitState(owner: object): SettingFilePickerExitState {
  const state = settingFilePickerExitStates.get(owner)
  if (!state) throw new Error('SettingFilePicker exit state is unavailable')
  return state
}

function exitFailure(code: SettingFilePickerExitCode): SettingFilePickerExitResult {
  return { ok: false, code }
}

function isValidExitAttemptId(attemptId: unknown): attemptId is string {
  return typeof attemptId === 'string' && attemptId.trim().length > 0
}

function registerAcceptedSaveDataWork(
  state: SettingFilePickerExitState,
): ((completedSuccessfully: boolean) => void) | null {
  if (!state.alive || state.ended || state.lease) return null

  let resolveWork!: (completedSuccessfully: boolean) => void
  const work = new Promise<boolean>((resolve) => {
    resolveWork = resolve
  })
  state.activeSaveDataWork.add(work)

  let settled = false
  return (completedSuccessfully) => {
    if (settled) return
    settled = true
    state.activeSaveDataWork.delete(work)
    resolveWork(completedSuccessfully)
  }
}

function registerAcceptedGamePickerWork(
  state: SettingFilePickerExitState,
): ((completedSuccessfully: boolean) => void) | null {
  if (!state.alive || state.ended || state.lease) return null

  let resolveWork!: (completedSuccessfully: boolean) => void
  const work = new Promise<boolean>((resolve) => {
    resolveWork = resolve
  })
  state.activeGamePickerWork.add(work)

  let settled = false
  return (completedSuccessfully) => {
    if (settled) return
    settled = true
    state.activeGamePickerWork.delete(work)
    resolveWork(completedSuccessfully)
  }
}

let nextSettingFileControlId = 0

export default {
  name: 'SettingFilePicker',
  data() {
    return {
      inputId: `setting-file-control-${++nextSettingFileControlId}`
    }
  },
  props: {
    title: {
      type: String,
      required: true
    },
    description: {
      type: String,
      default: ''
    },
    modelValue: {
      type: String,
      required: true
    },
    placeholder: {
      type: String,
      default: '选择文件或目录'
    },
    browseButtonText: {
      type: String,
      default: '浏览'
    },
    pickerType: {
      type: String as () => 'file' | 'directory' | 'screenshots' | 'saveData' | 'executable' | 'image',
      default: 'directory'
    }
  },
  emits: ['update:modelValue', 'browse'],
  computed: {
    storageRelocationNotice(): string {
      return this.$t
        ? this.$t('settings.storageRelocationUnsupported')
        : '为保护数据库和附件，暂不支持更改存档目录。已配置的自定义存档目录仍可正常使用。'
    }
  },
  setup() {
    const state: SettingFilePickerExitState = {
      alive: true,
      ended: false,
      activeSaveDataWork: new Set(),
      activeGamePickerWork: new Set(),
      retiredAttemptIds: new Set(),
      lease: null,
      browseBlocked: ref(false)
    }
    const owner = getCurrentInstance()?.proxy
    if (owner) settingFilePickerExitStates.set(owner, state)

    onBeforeUnmount(() => {
      state.alive = false
      state.ended = true
      state.browseBlocked.value = true
    })

    return {
      isSettingFilePickerAlive: () => state.alive,
      isSaveDataBrowseBlocked: state.browseBlocked
    }
  },
  methods: {
    prepareExit(this: SettingFilePickerInstance, attemptId: string): Promise<SettingFilePickerExitResult> {
      const state = getSettingFilePickerExitState(this)
      if (!isValidExitAttemptId(attemptId)) {
        return Promise.resolve(exitFailure('INVALID_EXIT_ATTEMPT'))
      }
      if (!state.alive || state.ended) {
        return Promise.resolve(exitFailure('EXIT_OWNER_ENDED'))
      }
      if (state.retiredAttemptIds.has(attemptId)) {
        return Promise.resolve(exitFailure('STALE_EXIT_ATTEMPT'))
      }
      if (state.lease) {
        return state.lease.id === attemptId
          ? state.lease.preparePromise
          : Promise.resolve(exitFailure('EXIT_ATTEMPT_BUSY'))
      }
      const isGamePickerType = this.pickerType === 'screenshots' || this.pickerType === 'executable' || this.pickerType === 'image'
      if (this.pickerType !== 'saveData' && !isGamePickerType) {
        return Promise.resolve(exitFailure('EXIT_UNSUPPORTED_PICKER_TYPE'))
      }

      const acceptedWork = Array.from(
        isGamePickerType ? state.activeGamePickerWork : state.activeSaveDataWork,
      )
      let lease!: SettingFilePickerExitLease
      const preparePromise: Promise<SettingFilePickerExitResult> = Promise.all(acceptedWork)
        .then(async (outcomes): Promise<SettingFilePickerExitResult> => {
          await nextTick()
          if (state.lease !== lease) return exitFailure('STALE_EXIT_ATTEMPT')
          if (!state.alive || state.ended) return exitFailure('EXIT_OWNER_ENDED')
          if (outcomes.some((completedSuccessfully) => !completedSuccessfully)) {
            lease.status = 'failed'
            return exitFailure('EXIT_OPERATION_FAILED')
          }
          lease.status = 'ready'
          return { ok: true }
        })
      lease = { id: attemptId, status: 'preparing', preparePromise }
      state.lease = lease
      state.browseBlocked.value = true
      return preparePromise
    },
    commitExit(this: SettingFilePickerInstance, attemptId: string): Promise<SettingFilePickerExitResult> {
      const state = getSettingFilePickerExitState(this)
      if (!isValidExitAttemptId(attemptId)) {
        return Promise.resolve(exitFailure('INVALID_EXIT_ATTEMPT'))
      }
      if (!state.alive || state.ended) {
        return Promise.resolve(exitFailure('EXIT_OWNER_ENDED'))
      }
      if (state.retiredAttemptIds.has(attemptId)) {
        return Promise.resolve(exitFailure('STALE_EXIT_ATTEMPT'))
      }
      const lease = state.lease
      if (!lease) return Promise.resolve(exitFailure('EXIT_NOT_PREPARED'))
      if (lease.id !== attemptId) return Promise.resolve(exitFailure('EXIT_ATTEMPT_BUSY'))
      if (lease.status !== 'ready') return Promise.resolve(exitFailure('EXIT_NOT_PREPARED'))

      state.retiredAttemptIds.add(attemptId)
      state.lease = null
      state.ended = true
      state.browseBlocked.value = true
      return Promise.resolve<SettingFilePickerExitResult>({ ok: true })
    },
    abortExit(this: SettingFilePickerInstance, attemptId: string): SettingFilePickerExitResult {
      const state = getSettingFilePickerExitState(this)
      if (!isValidExitAttemptId(attemptId)) return exitFailure('INVALID_EXIT_ATTEMPT')
      if (!state.alive || state.ended) return exitFailure('EXIT_OWNER_ENDED')
      if (state.retiredAttemptIds.has(attemptId)) return exitFailure('STALE_EXIT_ATTEMPT')
      const lease = state.lease
      if (!lease) return exitFailure('EXIT_NOT_PREPARED')
      if (lease.id !== attemptId) return exitFailure('EXIT_ATTEMPT_BUSY')

      state.retiredAttemptIds.add(attemptId)
      state.lease = null
      state.browseBlocked.value = false
      return { ok: true }
    },
    async handleBrowse(this: SettingFilePickerInstance) {
      const state = getSettingFilePickerExitState(this)
      if (!state.alive || state.ended || state.lease) return
      const type = this.pickerType
      const api = window.electronAPI
      const requests: Record<string, (() => Promise<unknown>) | undefined> = {
        screenshots: api?.setScreenshotsDirectory && (() => api.setScreenshotsDirectory()),
        saveData: api?.setSaveDataDirectory && (() => api.setSaveDataDirectory()),
        directory: api?.selectFolder && (() => api.selectFolder()),
        file: api?.selectFile && (() => api.selectFile()),
        executable: api?.selectExecutableFile && (() => api.selectExecutableFile()),
        image: api?.selectImageFile && (() => api.selectImageFile()),
      }
      const request = requests[type]
      if (!request) {
        alert(type === 'saveData'
          ? '当前环境不支持自定义存档功能。请确保在 Electron 环境中运行，并且 preload.js 已正确加载。'
          : '当前环境不支持选择文件/目录功能')
        return
      }
      const owned = type === 'saveData' || ['screenshots', 'executable', 'image'].includes(type)
      const settle = type === 'saveData'
        ? registerAcceptedSaveDataWork(state)
        : owned ? registerAcceptedGamePickerWork(state) : null
      if (owned && !settle) return
      let completed = false
      try {
        const reply = await request()
        if (!state.alive || state.ended) return
        let path: string | null = null
        if (type === 'saveData') {
          const selection = readSaveDataPickerReply(reply)
          if (selection.kind === 'unsupported') alert(this.storageRelocationNotice)
          if (selection.kind === 'failed') alert(`设置存档目录失败: ${selection.error || '未知错误'}`)
          if (selection.kind !== 'selected') {
            completed = selection.kind === 'cancelled' || selection.kind === 'unsupported'
            return
          }
          path = selection.directory
        } else if (type === 'directory') {
          if (reply === null || reply === undefined) { completed = true; return }
          const result = reply as { success?: unknown; path?: unknown; error?: unknown }
          if (result.success === false) {
            alert(`选择目录失败: ${result.error || '未知错误'}`)
            return
          }
          if (result.success === true) path = selectedSettingsPath(result.path)
        } else {
          if (reply === null || reply === undefined || reply === '') { completed = true; return }
          path = selectedSettingsPath(reply)
        }
        if (path === null) return
        this.$emit('update:modelValue', path)
        if (!state.alive || state.ended) return
        this.$emit('browse', type === 'saveData' ? { type, result: reply } : { type, path })
        await nextTick()
        completed = true
      } catch (error: unknown) {
        if (state.alive && !state.ended) {
          alert('选择失败: ' + (error instanceof Error ? error.message : String(error)))
        }
      } finally {
        settle?.(completed)
      }
    }
  }
}
</script>

<style scoped>
.setting-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  min-width: 0;
  padding-block: var(--spacing-lg);
  padding-inline: 0;
  border-bottom: 1px solid var(--bg-tertiary);
  transition: border-color 0.3s ease;
}

.setting-item:last-child {
  border-bottom: none;
}

.setting-label {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
}

.setting-title {
  color: var(--text-primary);
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-base);
  transition: color 0.3s ease;
}

.setting-desc {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
  transition: color 0.3s ease;
}

.setting-control {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: var(--spacing-sm);
}

.file-input-group {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
  max-width: 100%;
}

.file-input-group .setting-input {
  flex: 1;
  min-width: 0;
  max-width: 100%;
}

.setting-input {
  box-sizing: border-box;
  max-width: 100%;
  min-width: 0;
  min-block-size: var(--control-min-block-size);
  padding: var(--control-padding-block) var(--control-padding-inline);
  border: 1px solid var(--border-color-input);
  border-radius: var(--radius-md);
  background: var(--bg-input);
  color: var(--text-primary);
  font-size: var(--control-font-size);
  line-height: var(--control-line-height);
  transition:
    color var(--duration-fast, 120ms) ease,
    background-color var(--duration-fast, 120ms) ease,
    border-color var(--duration-fast, 120ms) ease;
}

.setting-input:focus {
  border-color: var(--color-primary);
}

.setting-input:focus-visible,
.btn-browse:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
  border-color: var(--color-primary);
}

.setting-input:read-only {
  cursor: default;
  background: var(--bg-tertiary);
}

.btn-browse {
  box-sizing: border-box;
  min-block-size: var(--control-min-block-size);
  padding: var(--control-padding-block) var(--control-padding-inline);
  background: var(--action-secondary-bg);
  color: var(--action-secondary-fg);
  border: 1px solid var(--action-secondary-border);
  border-radius: var(--radius-md);
  cursor: pointer;
  font-size: var(--control-font-size);
  font-weight: var(--control-action-font-weight);
  line-height: var(--control-line-height);
  transition:
    color var(--duration-fast, 120ms) ease,
    background-color var(--duration-fast, 120ms) ease,
    border-color var(--duration-fast, 120ms) ease,
    transform var(--duration-fast, 120ms) var(--ease-out, ease-out);
  white-space: nowrap;
}

.btn-browse:hover {
  background: var(--action-secondary-hover);
  transform: translateY(-1px);
}

@media (prefers-reduced-motion: reduce) {
  .setting-item,
  .setting-title,
  .setting-desc,
  .setting-input,
  .btn-browse {
    transition: none;
  }
}
</style>

