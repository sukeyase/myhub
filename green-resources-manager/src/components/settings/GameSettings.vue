<template>
  <section class="grm-desktop-game-settings-page" aria-labelledby="grm-desktop-game-settings-title" :inert="!gameSettingsCanAcceptInput">
    <header class="grm-desktop-game-settings-intro">
      <h3 id="grm-desktop-game-settings-title">截图与运行</h3>
      <p>管理截图保存、播放器和区域启动工具。</p>
    </header>

    <div class="grm-desktop-game-settings-board">
      <section class="grm-desktop-game-settings-group" aria-labelledby="grm-desktop-game-settings-capture-title">
        <header class="grm-desktop-game-settings-group__heading">
          <h4 id="grm-desktop-game-settings-capture-title">截图</h4>
          <p>快捷键、保存格式和自动捕获选项</p>
        </header>
        <div class="grm-desktop-game-settings-group__rows">
          <div class="grm-desktop-game-settings-row grm-desktop-game-settings-custom-row grm-desktop-game-settings-custom-row--shortcut">
            <div class="grm-desktop-game-settings-row__label">
              <span class="grm-desktop-game-settings-title">截图快捷键</span>
              <span class="grm-desktop-game-settings-description">设置截图功能的快捷键（如: Ctrl+Shift+S）</span>
            </div>
            <div class="grm-desktop-game-settings-row__control">
              <FunShortcutInput
                :model-value="settings.screenshotKey"
                @update:model-value="updateSetting('screenshotKey', $event)"
                :default-shortcut="'Ctrl+F12'"
              />
            </div>
          </div>

          <SettingSelect
            class="grm-desktop-game-settings-row grm-desktop-game-settings-control"
            title="截图保存位置"
            description="选择截图的保存位置"
            :model-value="settings.screenshotLocation"
            :options="screenshotLocationOptions"
            @update:model-value="onScreenshotLocationChange"
          />

          <SettingFilePicker
            v-if="settings.screenshotLocation === 'custom'"
            ref="screenshotsPickerRef"
            class="grm-desktop-game-settings-row grm-desktop-game-settings-control"
            title="自定义截图目录"
            description="选择自定义的截图保存目录"
            :model-value="settings.screenshotsPath"
            placeholder="选择截图保存目录"
            picker-type="screenshots"
            @update:model-value="updateSettingFromAcceptedChild('screenshotsPath', $event)"
            @browse="handleScreenshotsBrowse"
          />

          <SettingSelect
            class="grm-desktop-game-settings-row grm-desktop-game-settings-control"
            title="截图格式"
            description="选择截图的保存格式"
            :model-value="settings.screenshotFormat"
            :options="screenshotFormatOptions"
            @update:model-value="updateSetting('screenshotFormat', $event)"
          />

          <SettingSlider
            class="grm-desktop-game-settings-row grm-desktop-game-settings-control"
            title="截图质量"
            description="设置截图的压缩质量 (1-100)"
            :model-value="settings.screenshotQuality"
            :min="1"
            :max="100"
            unit="%"
            @update:model-value="updateSetting('screenshotQuality', $event)"
          />

          <SettingToggle
            class="grm-desktop-game-settings-row grm-desktop-game-settings-control"
            title="显示截图通知"
            description="截图完成后显示系统通知"
            :model-value="settings.screenshotNotification"
            @update:model-value="updateSetting('screenshotNotification', $event)"
          />

          <SettingToggle
            class="grm-desktop-game-settings-row grm-desktop-game-settings-control"
            title="自动打开截图文件夹"
            description="截图完成后自动打开保存文件夹"
            :model-value="settings.autoOpenScreenshotFolder"
            @update:model-value="updateSetting('autoOpenScreenshotFolder', $event)"
          />

          <SettingToggle
            class="grm-desktop-game-settings-row grm-desktop-game-settings-control"
            title="智能窗口检测"
            description="自动检测游戏窗口进行截图"
            :model-value="settings.smartWindowDetection"
            @update:model-value="updateSetting('smartWindowDetection', $event)"
          />
        </div>
      </section>

      <section class="grm-desktop-game-settings-group" aria-labelledby="grm-desktop-game-settings-player-title">
        <header class="grm-desktop-game-settings-group__heading">
          <h4 id="grm-desktop-game-settings-player-title">播放器</h4>
          <p>选择运行 Flash 游戏时使用的播放器</p>
        </header>
        <div class="grm-desktop-game-settings-group__rows">
          <SettingToggle
            class="grm-desktop-game-settings-row grm-desktop-game-settings-control"
            title="使用内置Flash播放器"
            description="使用应用内置的Flash播放器来运行Flash游戏"
            :model-value="settings.useBuiltInFlashPlayer !== false"
            @update:model-value="onUseBuiltInFlashPlayerChange"
          />

          <SettingFilePicker
            v-if="settings.useBuiltInFlashPlayer === false"
            ref="executablePickerRef"
            class="grm-desktop-game-settings-row grm-desktop-game-settings-control"
            title="自定义Flash播放器"
            description="选择自定义的Flash播放器可执行文件"
            :model-value="settings.customFlashPlayerPath || ''"
            placeholder="选择Flash播放器exe文件"
            picker-type="executable"
            @update:model-value="updateSettingFromAcceptedChild('customFlashPlayerPath', $event)"
            @browse="handleFlashPlayerBrowse"
          />
        </div>
      </section>

      <section class="grm-desktop-game-settings-group" aria-labelledby="grm-desktop-game-settings-tools-title">
        <header class="grm-desktop-game-settings-group__heading">
          <h4 id="grm-desktop-game-settings-tools-title">路径与访问</h4>
          <p>配置区域启动工具，或直接打开截图目录</p>
        </header>
        <div class="grm-desktop-game-settings-group__rows">
          <div class="grm-desktop-game-settings-row grm-desktop-game-settings-custom-row grm-desktop-game-settings-custom-row--locale">
            <div class="grm-desktop-game-settings-row__label">
              <span class="grm-desktop-game-settings-title">转区工具</span>
              <span class="grm-desktop-game-settings-description">指定转区工具可执行文件路径（如 Locale Emulator 的 LEProc.exe），用于以指定区域/语言运行程序</span>
            </div>
            <div class="grm-desktop-game-settings-row__control">
              <div class="file-input-group">
                <input
                  type="text"
                  :value="(settings.game && settings.game.localeEmulatorPath) || ''"
                  placeholder="选择转区工具 exe 或点击自动识别"
                  class="setting-input"
                  readonly
                >
                <button class="btn-browse" :disabled="!gameSettingsCanAcceptInput" @click="handleLocaleEmulatorBrowse">浏览</button>
                <button class="btn-detect" :disabled="!gameSettingsCanAcceptInput" @click="handleLocaleEmulatorDetect">自动识别</button>
              </div>
            </div>
          </div>

          <div class="grm-desktop-game-settings-row grm-desktop-game-settings-custom-row">
            <div class="grm-desktop-game-settings-row__label">
              <span class="grm-desktop-game-settings-title">打开截图文件夹</span>
              <span class="grm-desktop-game-settings-description">在文件管理器中打开截图保存文件夹</span>
            </div>
            <div class="grm-desktop-game-settings-row__control">
              <button class="btn-open-screenshot-folder" :disabled="!gameSettingsCanAcceptInput" @click="openScreenshotFolder">
                <span class="btn-icon"><AppIcon name="camera" decorative size="16" /></span>
                打开文件夹
              </button>
            </div>
          </div>
        </div>
      </section>

      <GameLaunchToolsSettings
        ref="launchToolsRef"
        :registry="settings.game && settings.game.launchTools"
        :on-save="saveLaunchTools"
      />
    </div>
  </section>
</template>

<script lang="ts">
import { markRaw, type PropType } from 'vue'
import AppIcon from '../common/AppIcon.vue'
import notify from '../../utils/NotificationService'
import alertService from '../../utils/AlertService.ts'
import SettingToggle from './SettingToggle.vue'
import SettingSelect from './SettingSelect.vue'
import SettingSlider from './SettingSlider.vue'
import SettingFilePicker from './SettingFilePicker.vue'
import FunShortcutInput from '../../fun-ui/data-input/ShortcutInput/FunShortcutInput.vue'
import GameLaunchToolsSettings from './GameLaunchToolsSettings.vue'

type GameLaunchToolsSaveCallback = (
  registry: unknown,
  options?: { replaceInvalidRegistry?: boolean },
) => Promise<boolean | { ok: boolean; reason?: string; code?: string }>

type GameSettingsExitResult = { ok: true } | { ok: false; code: string }

type GameSettingsExitApi = {
  prepareExit: (id: string) => unknown
  commitExit: (id: string) => unknown
  abortExit: (id: string) => unknown
}

type GameSettingsExitChild = {
  owner: GameSettingsExitApi
  prepareInvoked: boolean
  abortCompleted: boolean
  commitCompleted: boolean
}

type GameSettingsExitAttempt = {
  id: string
  phase: 'preparing' | 'ready' | 'failed' | 'committing' | 'committed' | 'aborted' | 'ended'
  preparePromise: Promise<GameSettingsExitResult>
  resolvePrepare: (result: GameSettingsExitResult) => void
  prepareResolved: boolean
  abortSignal: Promise<void>
  resolveAbort: (value: void) => void
  commitPromise: Promise<GameSettingsExitResult> | null
  resolveCommit: ((result: GameSettingsExitResult) => void) | null
  commitResolved: boolean
  children: GameSettingsExitChild[]
}

function createGameSettingsDeferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
} {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((complete) => {
    resolve = complete
  })
  return { promise, resolve }
}

function createGameSettingsExitAttempt(id: string): GameSettingsExitAttempt {
  const prepare = createGameSettingsDeferred<GameSettingsExitResult>()
  const abort = createGameSettingsDeferred<void>()
  return {
    id,
    phase: 'preparing',
    preparePromise: prepare.promise,
    resolvePrepare: prepare.resolve,
    prepareResolved: false,
    abortSignal: abort.promise,
    resolveAbort: abort.resolve,
    commitPromise: null,
    resolveCommit: null,
    commitResolved: false,
    children: [],
  }
}

function gameSettingsExitFailure(code: string): GameSettingsExitResult {
  return { ok: false, code }
}

function isValidGameSettingsExitId(id: unknown): id is string {
  return typeof id === 'string'
    && id.length > 0
    && id.length <= 128
    && id.trim() === id
}

function normalizeGameSettingsExitResult(value: unknown): GameSettingsExitResult | null {
  if (typeof value !== 'object' || value === null) return null
  try {
    const record = value as Record<string, unknown>
    const keys = Object.keys(record)
    if (record.ok === true && keys.length === 1 && keys[0] === 'ok') return { ok: true }
    if (
      record.ok === false
      && typeof record.code === 'string'
      && record.code.length > 0
      && keys.length === 2
      && keys.includes('ok')
      && keys.includes('code')
    ) {
      return { ok: false, code: record.code }
    }
  } catch {
    return null
  }
  return null
}

function isGameSettingsExitApi(value: unknown): value is GameSettingsExitApi {
  if (typeof value !== 'object' || value === null) return false
  try {
    const record = value as Record<string, unknown>
    return typeof record.prepareExit === 'function'
      && typeof record.commitExit === 'function'
      && typeof record.abortExit === 'function'
  } catch {
    return false
  }
}

export default {
  name: 'GameSettings',
  expose: ['prepareExit', 'commitExit', 'abortExit'],
  components: {
    SettingToggle,
    SettingSelect,
    SettingSlider,
    SettingFilePicker,
    FunShortcutInput,
    AppIcon,
    GameLaunchToolsSettings
  },
  props: {
    settings: {
      type: Object,
      required: true
    },
    saveLaunchTools: {
      type: Function as PropType<GameLaunchToolsSaveCallback>,
      default: undefined
    },
  },
  emits: ['update:settings', 'action'],
  data() {
    const ownerEnded = createGameSettingsDeferred<void>()
    return {
      localeEmulatorAlive: true,
      gameSettingsAlive: true,
      gameSettingsEnded: false,
      gameSettingsExitLocked: false,
      gameSettingsExitAttempt: null as GameSettingsExitAttempt | null,
      gameSettingsRetiredExitIds: [] as string[],
      gameSettingsAcceptedNativeWork: new Set<Promise<void>>(),
      gameSettingsOwnerEndedSignal: ownerEnded.promise,
      gameSettingsResolveOwnerEnded: ownerEnded.resolve,
      gameSettingsOwnerEndedSignaled: false,
      screenshotLocationOptions: [
        { value: 'default', label: '默认目录 (SaveData/Game/Screenshots)' },
        { value: 'custom', label: '自定义目录' }
      ],
      screenshotFormatOptions: [
        { value: 'png', label: 'PNG' },
        { value: 'jpg', label: 'JPG' },
        { value: 'webp', label: 'WebP' }
      ]
    }
  },
  computed: {
    gameSettingsCanAcceptInput(): boolean {
      return this.gameSettingsAlive && !this.gameSettingsEnded && !this.gameSettingsExitLocked
    },
  },
  beforeUnmount() {
    this.gameSettingsAlive = false
    this.gameSettingsEnded = true
    this.gameSettingsExitLocked = true
    this.localeEmulatorAlive = false
    this.signalGameSettingsOwnerEnded()
    const attempt = this.gameSettingsExitAttempt
    if (attempt?.phase === 'preparing') {
      this.resolveGameSettingsPrepare(attempt, gameSettingsExitFailure('EXIT_OWNER_ENDED'), 'ended')
    }
    if (attempt?.phase === 'committing' && attempt.resolveCommit) {
      this.resolveGameSettingsCommit(attempt, gameSettingsExitFailure('EXIT_OWNER_ENDED'))
    }
  },
  methods: {
    signalGameSettingsOwnerEnded() {
      if (this.gameSettingsOwnerEndedSignaled) return
      this.gameSettingsOwnerEndedSignaled = true
      this.gameSettingsResolveOwnerEnded(undefined)
    },

    resolveGameSettingsPrepare(
      attempt: GameSettingsExitAttempt,
      result: GameSettingsExitResult,
      phase: GameSettingsExitAttempt['phase'],
    ) {
      if (attempt.prepareResolved) return
      attempt.phase = phase
      attempt.prepareResolved = true
      attempt.resolvePrepare(result)
    },

    resolveGameSettingsCommit(attempt: GameSettingsExitAttempt, result: GameSettingsExitResult) {
      if (attempt.commitResolved || !attempt.resolveCommit) return
      attempt.commitResolved = true
      attempt.resolveCommit(result)
    },

    isGameSettingsOwnerActive(): boolean {
      return this.gameSettingsAlive && !this.gameSettingsEnded
    },

    registerAcceptedNativeWork(): (() => void) | null {
      if (!this.gameSettingsCanAcceptInput) return null
      let complete!: (value: void) => void
      const work = new Promise<void>((resolve) => {
        complete = resolve
      })
      this.gameSettingsAcceptedNativeWork.add(work)
      let settled = false
      return () => {
        if (settled) return
        settled = true
        this.gameSettingsAcceptedNativeWork.delete(work)
        complete(undefined)
      }
    },

    updateSettingFromAcceptedChild(key: string, value: any) {
      if (!this.isGameSettingsOwnerActive()) return
      this.$emit('update:settings', { key, value })
    },

    isGameSettingsExitAttemptCurrent(attempt: GameSettingsExitAttempt): boolean {
      return this.gameSettingsAlive
        && !this.gameSettingsEnded
        && this.gameSettingsExitAttempt === attempt
    },

    resolveGameSettingsExitChildren(): GameSettingsExitChild[] | null {
      const refs = this.$refs as unknown as Record<string, unknown>
      const requiredOwners: unknown[] = [refs.launchToolsRef]
      if (this.settings.screenshotLocation === 'custom') {
        requiredOwners.push(refs.screenshotsPickerRef)
      }
      if (this.settings.useBuiltInFlashPlayer === false) {
        requiredOwners.push(refs.executablePickerRef)
      }
      const children: GameSettingsExitChild[] = []
      for (const owner of requiredOwners) {
        if (!isGameSettingsExitApi(owner)) return null
        children.push({
          owner,
          prepareInvoked: false,
          abortCompleted: false,
          commitCompleted: false,
        })
      }
      return children
    },

    async invokeGameSettingsExitChild(
      child: GameSettingsExitChild,
      method: 'prepareExit' | 'commitExit',
      id: string,
    ): Promise<GameSettingsExitResult> {
      try {
        const result = await child.owner[method](id)
        return normalizeGameSettingsExitResult(result)
          ?? gameSettingsExitFailure('EXIT_OPERATION_FAILED')
      } catch {
        return gameSettingsExitFailure('EXIT_OPERATION_FAILED')
      }
    },

    invokeGameSettingsExitChildAbort(
      child: GameSettingsExitChild,
      id: string,
    ): GameSettingsExitResult {
      try {
        return normalizeGameSettingsExitResult(child.owner.abortExit(id))
          ?? gameSettingsExitFailure('EXIT_OPERATION_FAILED')
      } catch {
        return gameSettingsExitFailure('EXIT_OPERATION_FAILED')
      }
    },

    async performGameSettingsExitPreparation(
      attempt: GameSettingsExitAttempt,
      acceptedWork: Promise<void>[],
    ): Promise<GameSettingsExitResult> {
      await this.$nextTick()
      if (!this.gameSettingsAlive || this.gameSettingsEnded) {
        return gameSettingsExitFailure('EXIT_OWNER_ENDED')
      }
      if (!this.isGameSettingsExitAttemptCurrent(attempt)) {
        return gameSettingsExitFailure('STALE_EXIT_ATTEMPT')
      }

      const children = this.resolveGameSettingsExitChildren()
      if (!children) {
        await Promise.all(acceptedWork)
        if (!this.gameSettingsAlive || this.gameSettingsEnded) {
          return gameSettingsExitFailure('EXIT_OWNER_ENDED')
        }
        return this.isGameSettingsExitAttemptCurrent(attempt)
          ? gameSettingsExitFailure('EXIT_OWNER_UNAVAILABLE')
          : gameSettingsExitFailure('STALE_EXIT_ATTEMPT')
      }

      attempt.children = children
      const childPreparations = children.map((child) => {
        child.prepareInvoked = true
        return this.invokeGameSettingsExitChild(child, 'prepareExit', attempt.id)
      })
      const [childResults] = await Promise.all([
        Promise.all(childPreparations),
        Promise.all(acceptedWork),
      ])

      if (!this.gameSettingsAlive || this.gameSettingsEnded) {
        return gameSettingsExitFailure('EXIT_OWNER_ENDED')
      }
      if (!this.isGameSettingsExitAttemptCurrent(attempt)) {
        return gameSettingsExitFailure('STALE_EXIT_ATTEMPT')
      }
      return childResults.find((result) => !result.ok) ?? { ok: true }
    },

    async runGameSettingsExitPreparation(
      attempt: GameSettingsExitAttempt,
      acceptedWork: Promise<void>[],
    ) {
      const outcome = await Promise.race([
        this.performGameSettingsExitPreparation(attempt, acceptedWork)
          .then((result) => ({ kind: 'complete' as const, result }))
          .catch(() => ({ kind: 'complete' as const, result: gameSettingsExitFailure('EXIT_OPERATION_FAILED') })),
        attempt.abortSignal.then(() => ({ kind: 'aborted' as const })),
        this.gameSettingsOwnerEndedSignal.then(() => ({ kind: 'ended' as const })),
      ])

      if (outcome.kind === 'ended' || !this.gameSettingsAlive || this.gameSettingsEnded) {
        this.resolveGameSettingsPrepare(attempt, gameSettingsExitFailure('EXIT_OWNER_ENDED'), 'ended')
        return
      }
      if (outcome.kind === 'aborted' || !this.isGameSettingsExitAttemptCurrent(attempt)) {
        this.resolveGameSettingsPrepare(attempt, gameSettingsExitFailure('STALE_EXIT_ATTEMPT'), 'aborted')
        return
      }
      this.resolveGameSettingsPrepare(
        attempt,
        outcome.result,
        outcome.result.ok ? 'ready' : 'failed',
      )
    },

    async performGameSettingsExitCommit(attempt: GameSettingsExitAttempt): Promise<GameSettingsExitResult> {
      for (const child of attempt.children) {
        if (!this.gameSettingsAlive || this.gameSettingsEnded) {
          return gameSettingsExitFailure('EXIT_OWNER_ENDED')
        }
        const result = await this.invokeGameSettingsExitChild(child, 'commitExit', attempt.id)
        if (!this.gameSettingsAlive || this.gameSettingsEnded) {
          return gameSettingsExitFailure('EXIT_OWNER_ENDED')
        }
        if (!result.ok) return result
        child.commitCompleted = true
      }
      return { ok: true }
    },

    async runGameSettingsExitCommit(attempt: GameSettingsExitAttempt) {
      const outcome = await Promise.race([
        this.performGameSettingsExitCommit(attempt)
          .then((result) => ({ kind: 'complete' as const, result }))
          .catch(() => ({ kind: 'complete' as const, result: gameSettingsExitFailure('EXIT_OPERATION_FAILED') })),
        this.gameSettingsOwnerEndedSignal.then(() => ({
          kind: 'ended' as const,
          result: gameSettingsExitFailure('EXIT_OWNER_ENDED'),
        })),
      ])

      if (outcome.kind === 'ended' || !this.gameSettingsAlive || this.gameSettingsEnded) {
        this.resolveGameSettingsCommit(attempt, gameSettingsExitFailure('EXIT_OWNER_ENDED'))
        return
      }
      if (this.gameSettingsExitAttempt !== attempt) {
        this.resolveGameSettingsCommit(attempt, gameSettingsExitFailure('STALE_EXIT_ATTEMPT'))
        return
      }

      if (!outcome.result.ok) {
        const committedChildExists = attempt.children.some((child) => child.commitCompleted)
        if (committedChildExists) {
          this.gameSettingsRetiredExitIds.push(attempt.id)
          this.gameSettingsEnded = true
          this.gameSettingsExitLocked = true
          this.localeEmulatorAlive = false
          attempt.phase = 'ended'
        } else {
          attempt.phase = 'ready'
        }
        this.resolveGameSettingsCommit(attempt, outcome.result)
        if (!committedChildExists) {
          attempt.commitPromise = null
          attempt.resolveCommit = null
          attempt.commitResolved = false
        }
        return
      }

      this.gameSettingsRetiredExitIds.push(attempt.id)
      this.gameSettingsEnded = true
      this.gameSettingsExitLocked = true
      this.localeEmulatorAlive = false
      attempt.phase = 'committed'
      this.signalGameSettingsOwnerEnded()
      this.resolveGameSettingsCommit(attempt, { ok: true })
    },

    prepareExit(id: string): Promise<GameSettingsExitResult> {
      if (!isValidGameSettingsExitId(id)) {
        return Promise.resolve(gameSettingsExitFailure('INVALID_EXIT_ATTEMPT'))
      }
      if (!this.gameSettingsAlive || this.gameSettingsEnded) {
        return Promise.resolve(gameSettingsExitFailure('EXIT_OWNER_ENDED'))
      }
      if (this.gameSettingsRetiredExitIds.includes(id)) {
        return Promise.resolve(gameSettingsExitFailure('STALE_EXIT_ATTEMPT'))
      }

      const currentAttempt = this.gameSettingsExitAttempt
      if (currentAttempt) {
        return currentAttempt.id === id
          ? currentAttempt.preparePromise
          : Promise.resolve(gameSettingsExitFailure('EXIT_ATTEMPT_BUSY'))
      }

      const attempt = createGameSettingsExitAttempt(id)
      const acceptedWork = Array.from(this.gameSettingsAcceptedNativeWork)
      this.gameSettingsExitAttempt = markRaw(attempt)
      this.gameSettingsExitLocked = true
      void this.runGameSettingsExitPreparation(attempt, acceptedWork)
      return attempt.preparePromise
    },

    commitExit(id: string): Promise<GameSettingsExitResult> {
      if (!isValidGameSettingsExitId(id)) {
        return Promise.resolve(gameSettingsExitFailure('INVALID_EXIT_ATTEMPT'))
      }
      if (!this.gameSettingsAlive || this.gameSettingsEnded) {
        return Promise.resolve(gameSettingsExitFailure('EXIT_OWNER_ENDED'))
      }
      if (this.gameSettingsRetiredExitIds.includes(id)) {
        return Promise.resolve(gameSettingsExitFailure('STALE_EXIT_ATTEMPT'))
      }

      const attempt = this.gameSettingsExitAttempt
      if (!attempt) return Promise.resolve(gameSettingsExitFailure('EXIT_NOT_PREPARED'))
      if (attempt.id !== id) return Promise.resolve(gameSettingsExitFailure('EXIT_ATTEMPT_BUSY'))
      if (attempt.phase === 'committing') {
        return attempt.commitPromise ?? Promise.resolve(gameSettingsExitFailure('EXIT_ATTEMPT_BUSY'))
      }
      if (attempt.phase === 'preparing') {
        return Promise.resolve(gameSettingsExitFailure('EXIT_PREPARATION_PENDING'))
      }
      if (attempt.phase !== 'ready') {
        return Promise.resolve(gameSettingsExitFailure('EXIT_NOT_PREPARED'))
      }

      const commit = createGameSettingsDeferred<GameSettingsExitResult>()
      attempt.phase = 'committing'
      attempt.commitPromise = commit.promise
      attempt.resolveCommit = commit.resolve
      attempt.commitResolved = false
      void this.runGameSettingsExitCommit(attempt)
      return commit.promise
    },

    abortExit(id: string): GameSettingsExitResult {
      if (!isValidGameSettingsExitId(id)) {
        return gameSettingsExitFailure('INVALID_EXIT_ATTEMPT')
      }
      if (!this.gameSettingsAlive || this.gameSettingsEnded) {
        return gameSettingsExitFailure('EXIT_OWNER_ENDED')
      }
      if (this.gameSettingsRetiredExitIds.includes(id)) {
        return gameSettingsExitFailure('STALE_EXIT_ATTEMPT')
      }

      const attempt = this.gameSettingsExitAttempt
      if (!attempt) return gameSettingsExitFailure('EXIT_NOT_PREPARED')
      if (attempt.id !== id) return gameSettingsExitFailure('EXIT_ATTEMPT_BUSY')
      if (attempt.phase === 'committing') return gameSettingsExitFailure('EXIT_ATTEMPT_BUSY')

      let firstFailure: GameSettingsExitResult | null = null
      let childOwnerEnded = false
      for (const child of attempt.children) {
        if (!child.prepareInvoked || child.abortCompleted) continue
        const result = this.invokeGameSettingsExitChildAbort(child, attempt.id)
        if (result.ok || result.code === 'EXIT_NOT_PREPARED' || result.code === 'STALE_EXIT_ATTEMPT') {
          child.abortCompleted = true
          continue
        }
        if (result.code === 'EXIT_OWNER_ENDED') childOwnerEnded = true
        if (!firstFailure) firstFailure = result
      }
      if (childOwnerEnded) {
        this.gameSettingsEnded = true
        this.gameSettingsExitLocked = true
        this.localeEmulatorAlive = false
        this.signalGameSettingsOwnerEnded()
        return firstFailure ?? gameSettingsExitFailure('EXIT_OWNER_ENDED')
      }
      if (firstFailure) return firstFailure

      this.gameSettingsRetiredExitIds.push(attempt.id)
      attempt.phase = 'aborted'
      this.gameSettingsExitAttempt = null
      this.gameSettingsExitLocked = false
      attempt.resolveAbort(undefined)
      this.resolveGameSettingsPrepare(attempt, gameSettingsExitFailure('STALE_EXIT_ATTEMPT'), 'aborted')
      return { ok: true }
    },

    updateSetting(key: string, value: any) {
      if (!this.gameSettingsCanAcceptInput) return
      this.$emit('update:settings', { key, value })
    },
    
    async onScreenshotKeyChange(newKey: string) {
      if (!this.gameSettingsCanAcceptInput) return
      const finishAcceptedWork = this.registerAcceptedNativeWork()
      if (!finishAcceptedWork) return
      try {
        this.updateSetting('screenshotKey', newKey)
        // 实时更新全局快捷键
        try {
          if (window.electronAPI && window.electronAPI.updateGlobalShortcut) {
            const result = await window.electronAPI.updateGlobalShortcut(newKey)
            if (!this.isGameSettingsOwnerActive()) return
            if (result.success) {
              console.log('全局快捷键更新成功:', result.key)
            } else {
              console.error('全局快捷键更新失败:', result.error)
              await alertService.warning(`快捷键设置失败: ${result.error}\n将使用应用内快捷键。`, '快捷键设置失败')
            }
          }
        } catch (error: any) {
          if (!this.isGameSettingsOwnerActive()) return
          console.error('更新全局快捷键失败:', error)
          await alertService.error('更新快捷键失败: ' + error.message, '错误')
        }
      } finally {
        finishAcceptedWork()
      }
    },
    
    onScreenshotLocationChange(newLocation: string) {
      if (!this.gameSettingsCanAcceptInput) return
      this.updateSetting('screenshotLocation', newLocation)
      // 当选择默认目录时，清空自定义路径
      if (newLocation === 'default') {
        this.updateSetting('screenshotsPath', '')
        console.log('已切换到默认截图目录')
        notify.success('截图位置已更新', '已切换到默认截图目录 (SaveData/Game/Screenshots)')
      }
    },
    
    handleScreenshotsBrowse({ path }: { path: string }) {
      if (!this.isGameSettingsOwnerActive()) return
      if (path) {
        this.updateSettingFromAcceptedChild('screenshotsPath', path)
        this.updateSettingFromAcceptedChild('screenshotLocation', 'custom')
        this.$emit('action', { type: 'save-settings' })
        notify.success('截图目录已更新', `已设置自定义截图目录: ${path}`)
      }
    },
    
    onUseBuiltInFlashPlayerChange(enabled: boolean) {
      if (!this.gameSettingsCanAcceptInput) return
      this.updateSetting('useBuiltInFlashPlayer', enabled)
      // 如果禁用内置播放器，但还没有设置自定义播放器路径，清空路径
      if (!enabled && !this.settings.customFlashPlayerPath) {
        this.updateSetting('customFlashPlayerPath', '')
      }
      // 如果启用内置播放器，清空自定义路径
      if (enabled) {
        this.updateSetting('customFlashPlayerPath', '')
      }
    },
    
    handleFlashPlayerBrowse({ path }: { path: string }) {
      if (!this.isGameSettingsOwnerActive()) return
      if (path) {
        // 验证是否为exe文件
        if (!path.toLowerCase().endsWith('.exe')) {
          notify.error('文件格式错误', '请选择.exe格式的可执行文件')
          return
        }
        this.updateSettingFromAcceptedChild('customFlashPlayerPath', path)
        this.updateSettingFromAcceptedChild('useBuiltInFlashPlayer', false)
        this.$emit('action', { type: 'save-settings' })
        notify.success('Flash播放器已设置', `已设置自定义Flash播放器: ${path}`)
      }
    },
    
    /** 校验路径是否为 LEProc.exe（仅允许 LEProc.exe 作为转区工具） */
    isLEProcExe(filePath: string): boolean {
      if (!filePath || !filePath.trim()) return false
      const fileName = filePath.replace(/\\/g, '/').split('/').pop() || ''
      return fileName.toLowerCase() === 'leproc.exe'
    },
    
    async handleLocaleEmulatorBrowse() {
      if (!this.gameSettingsCanAcceptInput || !this.localeEmulatorAlive) return
      const finishAcceptedWork = this.registerAcceptedNativeWork()
      if (!finishAcceptedWork) return
      try {
        if (window.electronAPI && window.electronAPI.selectExecutableFile) {
          const path = await window.electronAPI.selectExecutableFile()
          if (!this.isGameSettingsOwnerActive() || !this.localeEmulatorAlive) return
          if (path) {
            if (!path.toLowerCase().endsWith('.exe')) {
              notify.error('文件格式错误', '请选择 .exe 格式的可执行文件')
              return
            }
            if (!this.isLEProcExe(path)) {
              notify.error('请选择 LEProc.exe', '转区工具必须指定为 Locale Emulator 的 LEProc.exe，不能使用 LEInstaller.exe 或其他程序。')
              return
            }
            this.updateSettingFromAcceptedChild('game.localeEmulatorPath', path)
            this.$emit('action', { type: 'save-settings' })
            notify.success('转区工具已设置', path)
          }
        }
      } catch (error: any) {
        if (!this.isGameSettingsOwnerActive() || !this.localeEmulatorAlive) return
        console.error('选择转区工具失败:', error)
        notify.error('选择失败', error.message)
      } finally {
        finishAcceptedWork()
      }
    },
    
    async handleLocaleEmulatorDetect() {
      if (!this.gameSettingsCanAcceptInput || !this.localeEmulatorAlive) return
      const finishAcceptedWork = this.registerAcceptedNativeWork()
      if (!finishAcceptedWork) return
      try {
        if (window.electronAPI && window.electronAPI.detectLocaleEmulator) {
          const path = await window.electronAPI.detectLocaleEmulator()
          if (!this.isGameSettingsOwnerActive() || !this.localeEmulatorAlive) return
          if (path) {
            if (!this.isLEProcExe(path)) {
              notify.warning('请选择 LEProc.exe', '自动识别到的不是 LEProc.exe，转区启动需使用 LEProc.exe。请通过「浏览」手动选择 LEProc.exe。')
              return
            }
            this.updateSettingFromAcceptedChild('game.localeEmulatorPath', path)
            this.$emit('action', { type: 'save-settings' })
            notify.success('已识别转区工具', path)
          } else {
            notify.warning('未检测到', '未在常见位置检测到 Locale Emulator，请手动选择 LEProc.exe。')
          }
        } else {
          notify.warning('不可用', '当前环境不支持自动识别，请使用浏览选择 LEProc.exe。')
        }
      } catch (error: any) {
        if (!this.isGameSettingsOwnerActive() || !this.localeEmulatorAlive) return
        console.error('自动识别转区工具失败:', error)
        notify.error('识别失败', error.message)
      } finally {
        finishAcceptedWork()
      }
    },
    
    async openScreenshotFolder() {
      if (!this.gameSettingsCanAcceptInput) return
      const finishAcceptedWork = this.registerAcceptedNativeWork()
      if (!finishAcceptedWork) return
      try {
        if (window.electronAPI && window.electronAPI.openFolder) {
          // 获取截图文件夹路径
          let screenshotPath = ''
          
          if (this.settings.screenshotLocation === 'default') {
            screenshotPath = 'SaveData/Game/Screenshots'
          } else if (this.settings.screenshotLocation === 'custom') {
            screenshotPath = this.settings.screenshotsPath
          }
          
          if (!screenshotPath || screenshotPath.trim() === '') {
            screenshotPath = 'SaveData/Game/Screenshots'
          }
          
          console.log('尝试打开截图文件夹:', screenshotPath)
          
          // 确保目录存在
          try {
            if (window.electronAPI.ensureDirectory) {
              const ensureResult = await window.electronAPI.ensureDirectory(screenshotPath)
              if (ensureResult.success) {
                console.log('截图目录已确保存在:', screenshotPath)
              }
            }
          } catch (error) {
            if (!this.isGameSettingsOwnerActive()) return
            console.warn('创建截图目录失败:', error)
          }
          
          if (!this.isGameSettingsOwnerActive()) return
          const result = await window.electronAPI.openFolder(screenshotPath)
          if (!this.isGameSettingsOwnerActive()) return
          if (result.success) {
            console.log('截图文件夹已打开')
            notify.success('文件夹已打开', `已打开截图文件夹: ${screenshotPath}`)
          } else {
            console.error('打开截图文件夹失败:', result.error)
            notify.error('打开失败', `打开截图文件夹失败: ${result.error}`)
          }
        } else {
          const screenshotPath = this.settings.screenshotLocation === 'default' 
            ? 'SaveData/Game/Screenshots' 
            : (this.settings.screenshotsPath || 'SaveData/Game/Screenshots')
          notify.info('截图文件夹路径', `${screenshotPath}\n\n在浏览器环境中无法直接打开文件夹，请手动导航到该路径`)
        }
      } catch (error: any) {
        if (!this.isGameSettingsOwnerActive()) return
        console.error('打开截图文件夹失败:', error)
        notify.error('打开失败', `打开截图文件夹失败: ${error.message}`)
      } finally {
        finishAcceptedWork()
      }
    }
  }
}
</script>

<style scoped>
.grm-desktop-game-settings-page {
  --grm-desktop-game-settings-divider: color-mix(in srgb, var(--border-color) 82%, var(--text-primary));
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  padding: clamp(0.5rem, 1.6vw, 1.25rem);
  color: var(--text-primary);
  container-type: inline-size;
  container-name: game-settings;
}

.grm-desktop-game-settings-intro {
  position: relative;
  min-width: 0;
  margin: 0 0 1rem;
  padding: 0.25rem 0.25rem 0.5rem;
}

.grm-desktop-game-settings-intro h3 {
  margin: 0;
  color: var(--text-primary);
  font-size: 1.25rem;
  font-weight: 600;
  line-height: 1.25;
}

.grm-desktop-game-settings-intro p,
.grm-desktop-game-settings-group__heading p {
  margin: 0.35rem 0 0;
  color: var(--text-secondary);
  font-size: 0.75rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.grm-desktop-game-settings-board {
  box-sizing: border-box;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--grm-desktop-game-settings-divider);
  border-radius: 1rem;
  background: var(--bg-card);
  box-shadow: var(--shadow-xs, none);
}

.grm-desktop-game-settings-group + .grm-desktop-game-settings-group {
  border-top: 1px solid var(--grm-desktop-game-settings-divider);
}

.grm-desktop-game-settings-group__heading {
  min-width: 0;
  padding: 1.1rem 1.4rem 0.6rem;
}

.grm-desktop-game-settings-group__heading h4 {
  margin: 0;
  color: var(--text-primary);
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.35;
}

.grm-desktop-game-settings-group__rows {
  min-width: 0;
}

.grm-desktop-game-settings-group__rows > .grm-desktop-game-settings-row + .grm-desktop-game-settings-row {
  border-top: 1px solid var(--grm-desktop-game-settings-divider);
}

.grm-desktop-game-settings-row {
  box-sizing: border-box;
  min-width: 0;
  padding: 0.9rem 1.4rem;
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control) {
  display: grid;
  grid-template-columns: minmax(10rem, 0.76fr) minmax(0, 1.24fr);
  align-items: center;
  gap: 1.25rem;
  border-bottom: 0;
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control .setting-label),
.grm-desktop-game-settings-row__label {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 0.3rem;
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control .setting-title),
.grm-desktop-game-settings-title {
  color: var(--text-primary);
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control .setting-desc),
.grm-desktop-game-settings-description {
  color: var(--text-secondary);
  font-size: 0.75rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control .setting-control),
.grm-desktop-game-settings-row__control {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  width: 100%;
  min-width: 0;
  gap: 0.625rem;
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control .setting-control > *) {
  min-width: 0;
  max-width: 100%;
}

.grm-desktop-game-settings-page :deep(.setting-select),
.grm-desktop-game-settings-page :deep(.setting-input) {
  box-sizing: border-box;
  width: min(100%, 23rem);
  max-width: 100%;
  min-width: 0;
  min-height: 44px;
  padding: 0.6rem 0.75rem;
  border: 1px solid color-mix(in srgb, var(--border-color) 72%, var(--text-primary));
  border-radius: 0.55rem;
  background: var(--bg-card);
  color: var(--text-primary);
  font-family: inherit;
  font-size: 0.875rem;
  line-height: 1.5;
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control .file-input-group),
.grm-desktop-game-settings-custom-row--locale .file-input-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  width: min(100%, 34rem);
  min-width: 0;
  gap: 0.625rem;
}

.grm-desktop-game-settings-custom-row {
  display: grid;
  grid-template-columns: minmax(10rem, 0.76fr) minmax(0, 1.24fr);
  align-items: center;
  gap: 1.25rem;
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control .file-input-group .setting-input),
.grm-desktop-game-settings-custom-row--locale .setting-input {
  flex: 1 1 14rem;
  width: 100%;
  min-width: 0;
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control .btn-browse),
.grm-desktop-game-settings-custom-row--locale .btn-browse,
.grm-desktop-game-settings-custom-row--locale .btn-detect,
.grm-desktop-game-settings-row__control .btn-open-screenshot-folder,
.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control .fun-switch),
.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-custom-row .btn-edit-shortcut) {
  box-sizing: border-box;
  min-width: 44px;
  min-height: 44px;
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control .btn-browse),
.grm-desktop-game-settings-custom-row--locale .btn-browse {
  padding: 0.55rem 1rem;
  border: 1px solid var(--color-primary-active);
  border-radius: 0.55rem;
  background: var(--color-primary-active);
  color: var(--action-primary-fg);
  font: inherit;
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
  transition: background-color 160ms ease, border-color 160ms ease;
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control .btn-browse:hover),
.grm-desktop-game-settings-custom-row--locale .btn-browse:hover {
  border-color: var(--color-primary-hover);
  background: var(--color-primary-hover);
}

.grm-desktop-game-settings-custom-row--locale .btn-detect {
  padding: 0.55rem 0.9rem;
  border: 1px solid var(--grm-desktop-game-settings-divider);
  border-radius: 0.55rem;
  background: color-mix(in srgb, var(--bg-card) 78%, var(--color-primary-soft));
  color: var(--text-primary);
  font: inherit;
  font-size: 0.875rem;
  line-height: 1.5;
  white-space: nowrap;
  transition: background-color 160ms ease, border-color 160ms ease;
}

.grm-desktop-game-settings-custom-row--locale .btn-detect:hover {
  background: var(--color-primary-soft);
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control .fun-switch) {
  width: 52px;
  height: 44px;
  padding: 0;
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control .fun-switch__slider) {
  top: 50%;
  bottom: auto;
  height: 26px;
  transform: translateY(-50%);
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control .fun-slider) {
  width: min(100%, 28rem);
  min-width: 0;
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control .fun-slider__input) {
  min-height: 44px;
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-custom-row--shortcut .fun-shortcut-input) {
  display: flex;
  justify-content: flex-end;
  width: min(100%, 23rem);
  min-width: 0;
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-custom-row--shortcut .shortcut-display) {
  flex-wrap: wrap;
  justify-content: flex-end;
  min-width: 0;
  gap: 0.35rem;
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-custom-row--shortcut .shortcut-display .kbd) {
  font-size: 0.875rem;
  line-height: 1.5;
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-custom-row--shortcut .setting-input) {
  width: 100%;
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-custom-row--shortcut .btn-edit-shortcut) {
  margin-inline-start: 0.25rem;
  padding: 0.5rem;
}

.grm-desktop-game-settings-row__control .btn-open-screenshot-folder {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.6rem;
  padding: 0.55rem 1rem;
  border: 1px solid color-mix(in srgb, var(--color-primary) 38%, var(--border-color));
  border-radius: 0.6rem;
  background: color-mix(in srgb, var(--bg-card) 76%, var(--color-primary-soft));
  color: var(--text-primary);
  font: inherit;
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.5;
  transition: background-color 160ms ease, border-color 160ms ease;
}

.grm-desktop-game-settings-row__control .btn-open-screenshot-folder:hover {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.grm-desktop-game-settings-row__control .btn-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
}

.grm-desktop-game-settings-page :deep(button:focus-visible),
.grm-desktop-game-settings-page :deep(input:focus-visible),
.grm-desktop-game-settings-page :deep(select:focus-visible),
.grm-desktop-game-settings-page :deep([tabindex]:focus-visible) {
  outline: 2px solid var(--color-primary-active);
  outline-offset: 3px;
  box-shadow: 0 0 0 4px var(--color-primary-soft);
}

.grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control .fun-switch input:focus-visible + .fun-switch__slider) {
  outline: 2px solid var(--color-primary-active);
  outline-offset: 3px;
}

:global([data-theme="a"] .grm-desktop-game-settings-board) {
  border-color: color-mix(in srgb, var(--color-primary) 24%, var(--border-color));
  background: linear-gradient(145deg, color-mix(in srgb, var(--bg-card) 78%, transparent), var(--bg-card) 72%);
  backdrop-filter: blur(0.65rem);
  box-shadow: 0 0.65rem 1.8rem color-mix(in srgb, var(--color-primary) 7%, transparent);
}

:global([data-theme="a"] .grm-desktop-game-settings-group__heading) {
  background: linear-gradient(90deg, color-mix(in srgb, var(--color-primary-soft) 52%, transparent), transparent 62%);
}

:global([data-theme="b"] .grm-desktop-game-settings-board) {
  border-radius: 0.8rem 1.05rem 0.85rem 1rem;
  border-color: color-mix(in srgb, var(--border-color) 86%, var(--color-primary));
  background-color: var(--bg-card);
  background-image: repeating-linear-gradient(180deg, transparent 0 31px, color-mix(in srgb, var(--color-primary) 2.4%, transparent) 31px 32px);
  box-shadow: inset 0 1px rgba(255, 255, 255, 0.78);
}

:global([data-theme="b"] .grm-desktop-game-settings-group__heading) {
  border-inline-start: 3px solid color-mix(in srgb, var(--color-primary) 82%, var(--color-accent));
  padding-inline-start: calc(1.4rem - 3px);
}

:global([data-theme="d"] .grm-desktop-game-settings-board) {
  border-radius: 1.15rem 0.9rem 1.15rem 0.9rem;
  border-color: color-mix(in srgb, var(--color-primary) 30%, var(--border-color));
  background:
    radial-gradient(ellipse at 100% 0%, color-mix(in srgb, var(--color-primary-soft) 72%, transparent), transparent 43%),
    linear-gradient(145deg, color-mix(in srgb, var(--bg-card) 92%, white), var(--bg-card));
  box-shadow: 0 0.7rem 2rem color-mix(in srgb, var(--color-primary) 8%, transparent);
}

:global([data-theme="d"] .grm-desktop-game-settings-group__heading) {
  background: linear-gradient(100deg, color-mix(in srgb, var(--color-primary-soft) 48%, transparent), transparent 56%);
}

:global([data-theme="d"] .grm-desktop-game-settings-intro::before),
:global([data-theme="d"] .grm-desktop-game-settings-intro::after) {
  content: "";
  position: absolute;
  top: 0.35rem;
  right: 2.6rem;
  width: 0.65rem;
  height: 1.25rem;
  border-radius: 85% 12% 78% 12%;
  background: linear-gradient(160deg, color-mix(in srgb, var(--color-accent) 72%, white), color-mix(in srgb, var(--color-primary-soft) 70%, white));
  opacity: 0.42;
  pointer-events: none;
}

:global([data-theme="d"] .grm-desktop-game-settings-intro::before) {
  transform: rotate(-32deg);
}

:global([data-theme="d"] .grm-desktop-game-settings-intro::after) {
  top: 0.65rem;
  right: 1.95rem;
  width: 0.55rem;
  height: 1.05rem;
  transform: rotate(38deg);
  opacity: 0.28;
}

@container game-settings (max-width: 38rem) {
  .grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control),
  .grm-desktop-game-settings-custom-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 0.6rem;
  }

  .grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control .setting-control),
  .grm-desktop-game-settings-row__control {
    justify-content: flex-start;
  }

  .grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-custom-row--shortcut .fun-shortcut-input),
  .grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-custom-row--shortcut .shortcut-display) {
    justify-content: flex-start;
  }
}

@media (max-width: 800px) {
  :global([data-theme="d"] .grm-desktop-game-settings-intro::before),
  :global([data-theme="d"] .grm-desktop-game-settings-intro::after) {
    display: none;
  }
}

@container settings-content (max-width: 28rem) {
  .grm-desktop-game-settings-page {
    padding: 0.5rem 0;
  }
}

@container game-settings (max-width: 28rem) {

  .grm-desktop-game-settings-board {
    border-radius: 0.75rem;
  }

  .grm-desktop-game-settings-group__heading {
    padding: 0.95rem 1rem 0.55rem;
  }

  .grm-desktop-game-settings-row {
    padding: 0.8rem 1rem;
  }

  .grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control .file-input-group),
  .grm-desktop-game-settings-custom-row--locale .file-input-group {
    align-items: stretch;
  }

  .grm-desktop-game-settings-page :deep(.grm-desktop-game-settings-control .file-input-group .btn-browse),
  .grm-desktop-game-settings-custom-row--locale .btn-browse,
  .grm-desktop-game-settings-custom-row--locale .btn-detect {
    flex: 1 1 8rem;
  }

  .grm-desktop-game-settings-row__control .btn-open-screenshot-folder {
    width: 100%;
    justify-content: center;
  }
}

@media (prefers-reduced-motion: reduce) {
  .grm-desktop-game-settings-page :deep(*),
  .grm-desktop-game-settings-page :deep(*::before),
  .grm-desktop-game-settings-page :deep(*::after) {
    animation: none !important;
    scroll-behavior: auto !important;
    transition: none !important;
  }
}
</style>

