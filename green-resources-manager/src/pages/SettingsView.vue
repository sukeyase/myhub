<template>
  <div class="settings-view" data-testid="settings-page">
    <AdaptiveWorkspaceShell
      class="settings-workspace"
      :left-open="settingsPanelLeftOpen"
      :right-open="rightOpen"
      :layout-pressure="settingsLayoutPressure"
      :overlay-close-rail="true"
      :left-label="$t('settings.title')"
      @update:left-open="handleSettingsLeftOpenChange"
      @update:right-open="setRightOpen"
      @update:host-width="handleSettingsHostWidth"
    >
      <template #header>
        <AppPageHeader
          :title="$t('views.settings.name')"
          :description="$t('views.settings.description')"
          icon="settings"
        />
      </template>

      <template #left>
        <nav
          class="settings-category-rail"
          :aria-label="$t('settings.title')"
          data-testid="settings-category-rail"
        >
          <button
            v-for="category in settingsCategories"
            :key="category.id"
            type="button"
            class="settings-category"
            :disabled="exitLocked"
            :class="{ 'settings-category--active': currentCategory === category.id }"
            :data-category="category.id"
            :aria-current="currentCategory === category.id ? 'page' : undefined"
            aria-controls="settings-category-content"
            @click="selectCategory(category.id)"
          >
            <span class="settings-category__icon">
              <AppIcon :name="resolveIconKey(category.icon)" decorative size="20" />
            </span>
            <span class="settings-category__label">{{ $t(`settings.categories.${category.id}`) }}</span>
          </button>
        </nav>
      </template>

      <template #main>
        <section class="settings-main" aria-labelledby="settings-category-title" data-testid="settings-content">
          <header class="settings-main__heading">
            <h2 id="settings-category-title">{{ getCurrentCategoryName() }}</h2>
            <p>{{ getCurrentCategoryDescription() }}</p>
          </header>

          <div id="settings-category-content" ref="categoryContent" class="settings-main__scroll">
            <div class="settings-main__inner">
              <GeneralSettings
                v-if="currentCategory === 'general'"
                ref="generalSettingsRef"
                :settings="settings"
                @update:settings="handleSettingUpdate"
                @theme-changed="onThemeChanged"
                @action="handleGeneralAction"
                @request-recommendations-toggle="handleRecommendationsToggleRequest"
              />

              <PersonalizationSettings
                v-if="currentCategory === 'personalization'"
                ref="personalizationSettingsRef"
                :settings="settings"
                :update-background="updateAppearanceBackground"
                @update:settings="handleSettingUpdate"
              />

              <PageManagementSettings
                v-if="currentCategory === 'pageManagement'"
                ref="pageManagementSettingsRef"
                @pages-updated="handlePagesUpdated"
              />

              <GameSettings
                v-if="currentCategory === 'games'"
                ref="gameSettingsRef"
                :settings="settings"
                :save-launch-tools="saveGameLaunchTools"
                @update:settings="handleSettingUpdate"
                @action="handleGameAction"
              />

              <ImageSettings
                ref="imageSettingsRef"
                v-if="currentCategory === 'images'"
                :settings="settings"
                :save-settings="autoSave"
                :save-resource-open-with="saveResourceOpenWith"
                @update:settings="handleSettingUpdate"
              />

              <VideoSettings
                ref="videoSettingsRef"
                v-if="currentCategory === 'videos'"
                :settings="settings"
                :save-resource-open-with="saveResourceOpenWith"
                @update:settings="handleSettingUpdate"
              />

              <AudioSettings
                ref="audioSettingsRef"
                v-if="currentCategory === 'audios'"
                :settings="settings"
                @update:settings="handleSettingUpdate"
              />

              <NovelSettings
                ref="novelSettingsRef"
                v-if="currentCategory === 'novels'"
                :settings="settings"
                :save-settings="autoSave"
                @update:settings="handleSettingUpdate"
              />

              <WebsiteSettings
                ref="websiteSettingsRef"
                v-if="currentCategory === 'websites'"
                :settings="settings"
                :save-resource-open-with="saveResourceOpenWith"
                @update:settings="handleSettingUpdate"
              />

              <LanMobileSettings
                v-if="currentCategory === 'lanMobile'"
                ref="lanMobileSettingsRef"
                :disguise-mode="settings.disguiseMode"
              />

              <UpdateSettings
                ref="updateSettingsRef"
                v-if="currentCategory === 'updates'"
                :settings="settings"
                :current-version="currentVersion"
                @update:settings="handleSettingUpdate"
              />

              <ArchiveSettings
                ref="archiveSettingsRef"
                v-if="currentCategory === 'archive'"
                :settings="settings"
                @update:settings="handleSettingUpdate"
              />

              <PetSettings
                ref="petSettingsRef"
                v-if="currentCategory === 'pet'"
                :settings="settings"
                @update:settings="handleSettingUpdate"
              />
            </div>
          </div>
        </section>
      </template>
    </AdaptiveWorkspaceShell>
  </div>
</template>

<script lang="ts">
import { defineComponent, markRaw } from 'vue'
import { useI18n } from 'vue-i18n'
import saveManager from '../utils/SaveManager.ts'
import notify from '../utils/NotificationService.ts'
import alertService from '../utils/AlertService.ts'
import confirmService from '../utils/ConfirmService.ts'
import GeneralSettings from '../components/settings/GeneralSettings.vue'
import AppIcon from '../components/common/AppIcon.vue'
import { resolveIconKey } from '../utils/iconRegistry'
import appearanceManager from '../composables/useAppearance.ts'
import {
  DEFAULT_APPEARANCE,
  applyAppearancePath,
  buildResetAppearanceSettings,
  migrateAppearance,
  normalizeAppearance,
  syncLegacyProjection,
  updateAppearanceBackground,
} from '../models/appearance.ts'
import { getKnownThemeIds } from '../utils/themePackage.ts'
import { cloneGameLaunchTools, validateGameLaunchTools } from '../utils/gameLaunchTools'
import type { ResourceOpenWithKind, ResourceOpenWithSettingsV1 } from '../types/resourceOpenWith'
import {
  isResourceOpenWithSettingsV1,
  RESOURCE_OPEN_WITH_PROGRAM_KIND_BY_KIND,
} from '../utils/resourceOpenWith'
import { resolveTextReaderAppearance } from '../utils/textReaderAppearance'
import { projectSettingsFormMedia } from '../models/settingsFormHydration'
import packageJson from '../../package.json'
import { emitRendererEvent } from '../services/rendererEventBus'

const DEFAULT_MAX_BACKUP_COUNT = 5
const DEFAULT_AUTO_BACKUP_INTERVAL = 5
const SETTINGS_HOST_NARROW_THRESHOLD_REM = 48

function cloneSettingsSnapshot(value: Record<string, any>): Record<string, any> {
  return JSON.parse(JSON.stringify(value))
}

function settingsSnapshotsEqual(left: Record<string, any>, right: Record<string, any>): boolean {
  try { return JSON.stringify(left) === JSON.stringify(right) } catch { return false }
}

function mergeSettingsPatchIntoSnapshot(
  current: Record<string, any> | null,
  patch: Record<string, any>,
): Record<string, any> | null {
  if (!current) return null
  const merged = cloneSettingsSnapshot(current)
  const merge = (target: Record<string, any>, source: Record<string, any>) => {
    for (const [key, value] of Object.entries(source)) {
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        const existing = target[key]
        const child = existing !== null && typeof existing === 'object' && !Array.isArray(existing)
          ? existing
          : {}
        target[key] = child
        merge(child, value as Record<string, any>)
      } else {
        target[key] = cloneSettingsSnapshot({ value }).value
      }
    }
  }
  merge(merged, patch)
  return merged
}

function isValidResourceOpenWithRegistry(value: unknown): value is ResourceOpenWithSettingsV1 {
  if (!isResourceOpenWithSettingsV1(value)) return false
  const defaults: Array<[ResourceOpenWithKind, ResourceOpenWithSettingsV1['defaults'][ResourceOpenWithKind]]> = [
    ['website', value.defaults.website],
    ['singleImage', value.defaults.singleImage],
    ['manga', value.defaults.manga],
    ['video', value.defaults.video],
  ]
  return defaults.every(([kind, choice]) => {
    if (choice.mode !== 'program') return true
    return value.programs.some(program =>
      program.id === choice.programId && program.kind === RESOURCE_OPEN_WITH_PROGRAM_KIND_BY_KIND[kind],
    )
  })
}
import GameSettings from '../components/settings/GameSettings.vue'
import ImageSettings from '../components/settings/ImageSettings.vue'
import VideoSettings from '../components/settings/VideoSettings.vue'
import AudioSettings from '../components/settings/AudioSettings.vue'
import NovelSettings from '../components/settings/NovelSettings.vue'
import WebsiteSettings from '../components/settings/WebsiteSettings.vue'
import LanMobileSettings from '../components/settings/LanMobileSettings.vue'
import UpdateSettings from '../components/settings/UpdateSettings.vue'
import ArchiveSettings from '../components/settings/ArchiveSettings.vue'
import PetSettings from '../components/settings/PetSettings.vue'
import PersonalizationSettings from '../components/settings/PersonalizationSettings.vue'
import PageManagementSettings from '../components/settings/PageManagementSettings.vue'
import AppPageHeader from '../components/common/AppPageHeader.vue'
import AdaptiveWorkspaceShell from '../components/ui-shell/AdaptiveWorkspaceShell.vue'
import { useWorkspacePanels } from '../composables/useWorkspacePanels'
import { createSettingsFormDefaults } from '../models/settingsFormDefaults.ts'

type SettingsExitResult = { ok: true } | { ok: false; code: string }
type SettingsExitOwner = {
  prepareExit(attemptId: string): Promise<SettingsExitResult>
  commitExit(attemptId: string): Promise<SettingsExitResult>
  abortExit(attemptId: string): SettingsExitResult
}
type SettingsExitAttempt = {
  attemptId: string
  owner: SettingsExitOwner
  phase: 'preparing' | 'ready' | 'failed' | 'committed' | 'aborted'
  preparePromise: Promise<SettingsExitResult> | null
  commitPromise: Promise<SettingsExitResult> | null
  result: SettingsExitResult | null
  aborted: Promise<void>
  resolveAborted(): void
}

let settingsRouteExitSequence = 0

function getSettingsViewRootElement(value: unknown): Element | null {
  return typeof Element !== 'undefined' && value instanceof Element ? value : null
}

export default defineComponent({
  name: 'SettingsView',
  async beforeRouteLeave() {
    // Sidebar/router navigation must drain the same owner as application exit.
    // Release preparation after saving: another route guard may still cancel.
    const attemptId = `settings-route-${++settingsRouteExitSequence}`
    try {
      const result = await this.prepareExit(attemptId)
      if (!result.ok) return false
      return true
    } finally {
      const active = this.exitAttempt as SettingsExitAttempt | null
      if (active?.attemptId === attemptId) this.abortExit(attemptId)
    }
  },
  components: {
    GeneralSettings,
    GameSettings,
    ImageSettings,
    VideoSettings,
    AudioSettings,
    NovelSettings,
    WebsiteSettings,
    LanMobileSettings,
    UpdateSettings,
    ArchiveSettings,
    PetSettings,
    PersonalizationSettings,
    PageManagementSettings,
    AppIcon,
    AppPageHeader,
    AdaptiveWorkspaceShell
  },
  setup() {
    const { t } = useI18n()
    // Round 4C：左侧分类导航为个人工作区的左辅助区（桌面停靠、窄窗覆盖弹出）
    const { leftOpen, rightOpen, setLeftOpen, setRightOpen } = useWorkspacePanels({
      leftOpen: true,
      rightOpen: false,
    })
    return { t, resolveIconKey, leftOpen, rightOpen, setLeftOpen, setRightOpen }
  },
  data() {
    let resolveSettingsViewEnded: () => void = () => {}
    const settingsViewEnded = new Promise<void>((resolve) => {
      resolveSettingsViewEnded = resolve
    })
    return {
      settingsHostWidthPx: 0,
      settingsRootFontSizePx: 16,
      settingsLayoutPressure: false,
      settingsLocalOverlayOpen: false,
      settingsFocusRestoreGeneration: 0,
      currentCategory: 'general',
      settingsCategories: [
        { id: 'general', name: '通用', icon: 'settings', description: '应用的基本设置和外观配置' },
        { id: 'personalization', name: '个性化', icon: 'palette', description: '个性化外观和主题设置' },
        { id: 'pageManagement', name: '页面管理', icon: 'puzzle', description: '添加/编辑/排序/隐藏自定义页面' },
        { id: 'games', name: '游戏', icon: 'game', description: '游戏相关的设置选项' },
        { id: 'images', name: '图片', icon: 'manga', description: '图片管理和显示设置' },
        { id: 'videos', name: '视频', icon: 'video', description: '视频播放和管理设置' },
        { id: 'audios', name: '音频', icon: 'audio', description: '音频播放和管理设置' },
        { id: 'novels', name: '小说', icon: 'novel', description: '小说阅读和管理设置' },
        { id: 'websites', name: '网站', icon: 'website', description: '网站收藏和管理设置' },
        { id: 'archive', name: '解压/压缩', icon: 'other', description: '压缩包解压和压缩相关设置' },
        { id: 'pet', name: '桌宠', icon: 'paw', description: '桌宠显示和管理设置' },
        { id: 'lanMobile', icon: 'link' },
        { id: 'updates', name: '版本信息', icon: 'settings', description: '当前版本由本地安装包管理，尚未配置在线更新渠道' }
      ],
      settings: createSettingsFormDefaults(),
      settingsPersistenceBaseline: null as Record<string, any> | null,
      settingsDraftBaseline: null as Record<string, any> | null,
      settingsPersistenceWriteTail: Promise.resolve(),
      // 推荐开关状态机（Phase 19 Round 2，设计报告 v11 §10.1）
      recToggleSequence: 0,
      recToggleGeneration: 0,
      recCommittedEnabled: true,
      recLastBroadcastEnabled: true,
      recTogglePendingCount: 0,
      recDeferredDirty: false,
      recDeferredRevision: 0,
      recDeferredAttempts: 0,
      recDeferredExhaustedNotifiedRevision: null,
      recToggleMutationGuard: false,
      recLastObservedSettingsSnapshot: null,
      recFinalizePendingCount: 0,
      launchToolsSavePending: false,
      launchToolsDeferredDirty: false,
      resourceOpenWithSavePending: false,
      resourceOpenWithDeferredDirty: false,
      isResetConfirmationPending: false,
      isResetSettingsPending: false,
      settingsViewAlive: true,
      settingsViewEnded,
      markSettingsViewEnded: resolveSettingsViewEnded,
      exitLocked: false,
      exitAttempt: null as SettingsExitAttempt | null,
      retiredExitAttemptIds: [] as string[],
      acceptedExitWork: [] as Promise<unknown>[],
      // 自动保存相关
      autoSaveTimer: null,
      isAutoSaving: false,
      lastSaveTime: null,
      // 初始化标志，避免在初始化时触发watcher
      isInitializing: true,
      // 第21阶段：主进程已验证安装的主题包 id 集合（内置 ∪ 已装包）
      knownThemeIds: [] as string[],
      // 本地包版本作为可信回退；主进程返回版本后再覆盖。
      currentVersion: packageJson.version
    }
  },
  watch: {
    currentCategory: {
      flush: 'post',
      handler() {
        const content = this.$refs.categoryContent
        if (content instanceof HTMLElement) content.scrollTop = 0
      },
    },
    // 监听所有设置变化（Phase 19 Round 2，设计报告 v11 §12 权威分支顺序）
    settings: {
      handler(newSettings) {
        if (!this.settingsViewAlive || this.isInitializing) return

        const guard = this.recToggleMutationGuard
        this.recToggleMutationGuard = false

        // 1. 克隆快照
        let currentSnapshot: Record<string, any>
        let prevSnapshot: Record<string, any>
        try {
          currentSnapshot = JSON.parse(JSON.stringify(newSettings))
          prevSnapshot = this.recLastObservedSettingsSnapshot || {}
        } catch {
          console.warn('[SettingsView] settings snapshot clone failed')
          this.scheduleAutoSave()
          return
        }

        // 2. 分别比较
        const prevOther = { ...prevSnapshot }; delete prevOther.recommendations
        const curOther = { ...currentSnapshot }; delete curOther.recommendations
        const otherChanged = JSON.stringify(prevOther) !== JSON.stringify(curOther)
        const prevRec = prevSnapshot.recommendations?.enabled ?? true
        const curRec = currentSnapshot.recommendations?.enabled ?? true
        const recChanged = prevRec !== curRec

        // 3. 分支判定（权威顺序: ① no-op → ② toggle-only 跳过 → ③ pendingCount>0 dirty → ④ scheduleAutoSave）
        if (!otherChanged && !recChanged) {
          // ① no-op
        } else if (this.launchToolsSavePending) {
          // 启动工具保存中保留其它设置变化；settle 后以新 registry 写入最终快照。
          this.launchToolsDeferredDirty = true
        } else if (this.resourceOpenWithSavePending) {
          // 打开方式 registry 保存中保留其它设置变化，ACK 后再以完整最新快照补写。
          this.resourceOpenWithDeferredDirty = true
        } else if (guard && recChanged && !otherChanged) {
          // ② 受控 toggle-only: 跳过 autoSave，不 deferred
        } else if (this.recTogglePendingCount > 0) {
          // ③ 新 dirty revision
          this.recDeferredDirty = true
          this.recDeferredRevision++
          this.recDeferredAttempts = 0
          this.recDeferredExhaustedNotifiedRevision = null
        } else {
          // ④ scheduleAutoSave
          this.scheduleAutoSave()
        }

        // 4. 同步快照
        this.recLastObservedSettingsSnapshot = currentSnapshot
      },
      deep: true,
    },

    // 监听特定设置项的变化，立即应用某些设置
    'settings.theme'(newTheme) {
      if (!this.settingsViewAlive) return
      // Round 1 修复：若外观单例已应用相同 themeId，跳过重复应用（防双广播/双写入）
      if (appearanceManager.getAppearance()?.themeId === newTheme) return
      this.applyTheme(newTheme)
    },
  },
  computed: {
    settingsPanelLeftOpen() {
      return this.settingsLayoutPressure ? this.settingsLocalOverlayOpen : this.leftOpen
    },
  },
  methods: {
    persistSettingsSnapshot(settings: Record<string, any>, replaceAll = false): Promise<boolean> {
      let snapshot: Record<string, any>
      try { snapshot = cloneSettingsSnapshot(settings) } catch { return Promise.resolve(false) }
      const queued = this.settingsPersistenceWriteTail.then(async () => {
        const baseline = this.settingsPersistenceBaseline as Record<string, any> | null
        if (!replaceAll && !baseline) {
          const draftBaseline = this.settingsDraftBaseline as Record<string, any> | null
          if (!draftBaseline) return false
          const read = await saveManager.loadSettingsResult()
          if (!read.ok) return false
          // A recovered read can confirm a no-edit exit without writing fallback form values.
          // For edits made in read-only fallback mode, diff only against that fallback draft;
          // SaveManager applies those changed fields to the current stored record.
          if (settingsSnapshotsEqual(snapshot, draftBaseline)) return true
          const saved = await saveManager.saveSettingsDiff(snapshot, draftBaseline)
          if (saved && this.settingsViewAlive) {
            this.settingsPersistenceBaseline = snapshot
            this.settingsDraftBaseline = snapshot
          }
          return saved
        }
        if (!replaceAll && baseline && settingsSnapshotsEqual(snapshot, baseline)) return true

        const saved = replaceAll
          ? await saveManager.saveSettings(snapshot)
          : await saveManager.saveSettingsDiff(snapshot, baseline as Record<string, any>)
        if (saved && this.settingsViewAlive) {
          this.settingsPersistenceBaseline = snapshot
          this.settingsDraftBaseline = snapshot
        }
        return saved
      })
      this.settingsPersistenceWriteTail = queued.then(() => undefined, () => undefined)
      return queued
    },

    persistSettingsPatch(patch: Record<string, any>): Promise<boolean> {
      let captured: Record<string, any>
      try { captured = cloneSettingsSnapshot(patch) } catch { return Promise.resolve(false) }
      const queued = this.settingsPersistenceWriteTail.then(async () => {
        const read = await saveManager.loadSettingsResult()
        if (!read.ok) return false
        const saved = await saveManager.saveSettingsPatch(captured)
        if (saved && this.settingsViewAlive) {
          this.settingsPersistenceBaseline = mergeSettingsPatchIntoSnapshot(
            this.settingsPersistenceBaseline as Record<string, any> | null,
            captured,
          )
          this.settingsDraftBaseline = mergeSettingsPatchIntoSnapshot(
            this.settingsDraftBaseline as Record<string, any> | null,
            captured,
          )
        }
        return saved
      })
      this.settingsPersistenceWriteTail = queued.then(() => undefined, () => undefined)
      return queued
    },

    handleSettingsHostWidth(widthPx: number) {
      if (!this.settingsViewAlive || !Number.isFinite(widthPx) || widthPx <= 0) return

      const previousPressure = this.settingsLayoutPressure
      const measuredRootFontSize = typeof window !== 'undefined' && typeof document !== 'undefined'
        ? Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize)
        : Number.NaN
      this.settingsHostWidthPx = widthPx
      this.settingsRootFontSizePx = Number.isFinite(measuredRootFontSize) && measuredRootFontSize > 0
        ? measuredRootFontSize
        : 16

      const nextPressure = this.settingsHostWidthPx / this.settingsRootFontSizePx < SETTINGS_HOST_NARROW_THRESHOLD_REM
      if (nextPressure !== previousPressure) {
        const generation = ++this.settingsFocusRestoreGeneration
        const rootElement = getSettingsViewRootElement(this.$el)
        const leftPanel = rootElement?.querySelector('.adaptive-workspace-shell__panel--left')
        const originalFocus = typeof document !== 'undefined' ? document.activeElement : null
        const focusedCategory = originalFocus instanceof HTMLElement
          ? originalFocus.closest<HTMLButtonElement>('.settings-category[data-category]')
          : null
        const focusedCategoryId = nextPressure
          && focusedCategory
          && leftPanel?.contains(focusedCategory)
          ? focusedCategory.dataset.category
          : undefined
        const keepFocusedRailAvailable = Boolean(focusedCategoryId)
        this.settingsLocalOverlayOpen = Boolean(keepFocusedRailAvailable)
        this.settingsLayoutPressure = nextPressure

        if (keepFocusedRailAvailable && focusedCategoryId && originalFocus) {
          void this.$nextTick(() => {
            if (
              !this.settingsViewAlive
              || generation !== this.settingsFocusRestoreGeneration
              || !this.settingsLayoutPressure
              || !this.settingsLocalOverlayOpen
              || originalFocus.isConnected
            ) return

            const currentFocus = document.activeElement
            if (currentFocus !== document.body && currentFocus !== originalFocus) return

            const currentRootElement = getSettingsViewRootElement(this.$el)
            const currentLeftPanel = currentRootElement?.querySelector('.adaptive-workspace-shell__panel--left')
            const replacementCategory = currentLeftPanel
              ? Array.from(currentLeftPanel.querySelectorAll<HTMLButtonElement>('.settings-category[data-category]'))
                .find(button => button.dataset.category === focusedCategoryId)
              : undefined
            if (!replacementCategory) return

            replacementCategory.focus({ preventScroll: true })
          })
        }
      }
    },

    handleSettingsLeftOpenChange(open: boolean) {
      const generation = ++this.settingsFocusRestoreGeneration
      this.settingsLocalOverlayOpen = open
      this.setLeftOpen(open)

      if (!open || !this.settingsViewAlive) return

      const originalFocus = typeof document !== 'undefined' ? document.activeElement : null
      if (!originalFocus) return

      void this.$nextTick(() => {
        if (
          !this.settingsViewAlive
          || generation !== this.settingsFocusRestoreGeneration
          || !this.settingsLocalOverlayOpen
        ) return

        const currentFocus = document.activeElement
        if (currentFocus !== document.body && currentFocus !== originalFocus) return

        const rootElement = getSettingsViewRootElement(this.$el)
        const leftPanel = rootElement?.querySelector('.adaptive-workspace-shell__panel--left')
        if (!leftPanel?.classList.contains('adaptive-workspace-shell__panel--overlay')) return

        const availableCategories = Array.from(
          leftPanel.querySelectorAll<HTMLButtonElement>('.settings-category[data-category]'),
        ).filter(button => !button.disabled)
        const focusTarget = availableCategories.find(
          button => button.dataset.category === this.currentCategory,
        ) ?? availableCategories[0]

        focusTarget?.focus({ preventScroll: true })
      })
    },

    selectCategory(categoryId) {
      if (!this.settingsViewAlive || this.exitLocked) return
      this.currentCategory = categoryId
    },
    
    getCurrentCategoryName() {
      return this.t(`settings.categories.${this.currentCategory}`)
    },
    
    getCurrentCategoryDescription() {
      return this.t(`settings.descriptions.${this.currentCategory}`)
    },

    isValidExitAttemptId(attemptId: unknown): attemptId is string {
      return typeof attemptId === 'string'
        && attemptId.length > 0
        && attemptId.length <= 128
        && attemptId.trim() === attemptId
    },

    settingsExitFailure(code: string): SettingsExitResult {
      return { ok: false, code }
    },

    settingsExitErrorCode(error: any, fallback: string): string {
      return error && typeof error.code === 'string' ? error.code : fallback
    },

    resolveSettingsExitOwner(): SettingsExitOwner | null {
      const ownerRefs: Record<string, string> = {
        general: 'generalSettingsRef',
        personalization: 'personalizationSettingsRef',
        pageManagement: 'pageManagementSettingsRef',
        games: 'gameSettingsRef',
        images: 'imageSettingsRef',
        videos: 'videoSettingsRef',
        audios: 'audioSettingsRef',
        novels: 'novelSettingsRef',
        websites: 'websiteSettingsRef',
        archive: 'archiveSettingsRef',
        pet: 'petSettingsRef',
        lanMobile: 'lanMobileSettingsRef',
        updates: 'updateSettingsRef'
      }
      const refName = ownerRefs[this.currentCategory]
      if (!refName) return null

      const refs = this.$refs as unknown as Record<string, unknown>
      const candidate = refs[refName]
      if (!candidate || typeof candidate !== 'object') return null
      const owner = candidate as Partial<SettingsExitOwner>
      if (typeof owner.prepareExit !== 'function'
          || typeof owner.commitExit !== 'function'
          || typeof owner.abortExit !== 'function') {
        return null
      }
      return owner as SettingsExitOwner
    },

    trackAcceptedExitWork<T>(work: Promise<T>): Promise<T> {
      const tracked = Promise.resolve(work)
      this.acceptedExitWork.push(tracked)
      const remove = () => {
        const index = this.acceptedExitWork.indexOf(tracked)
        if (index >= 0) this.acceptedExitWork.splice(index, 1)
      }
      void tracked.then(remove, remove)
      return tracked
    },

    async waitForAcceptedExitWork(attemptId: string): Promise<SettingsExitResult> {
      while (true) {
        if (!this.settingsViewAlive) return this.settingsExitFailure('EXIT_OWNER_ENDED')
        const active = this.exitAttempt as SettingsExitAttempt | null
        if (!active || active.attemptId !== attemptId || active.phase === 'aborted') {
          return this.settingsExitFailure('STALE_EXIT_ATTEMPT')
        }

        const pending = this.acceptedExitWork.slice()
        if (pending.length === 0) return { ok: true }
        const settled = await Promise.allSettled(pending)
        if (!this.settingsViewAlive) return this.settingsExitFailure('EXIT_OWNER_ENDED')
        const stillActive = this.exitAttempt as SettingsExitAttempt | null
        if (!stillActive || stillActive.attemptId !== attemptId || stillActive.phase === 'aborted') {
          return this.settingsExitFailure('STALE_EXIT_ATTEMPT')
        }
        const rejected = settled.find((entry) => entry.status === 'rejected')
        if (rejected?.status === 'rejected') {
          return this.settingsExitFailure(
            this.settingsExitErrorCode(rejected.reason, 'EXIT_PARENT_WORK_FAILED'),
          )
        }
      }
    },

    prepareExit(attemptId: string): Promise<SettingsExitResult> {
      if (!this.isValidExitAttemptId(attemptId)) {
        return Promise.resolve(this.settingsExitFailure('INVALID_EXIT_ATTEMPT'))
      }
      if (!this.settingsViewAlive) {
        return Promise.resolve(this.settingsExitFailure('EXIT_OWNER_ENDED'))
      }

      const existing = this.exitAttempt as SettingsExitAttempt | null
      if (existing) {
        if (existing.attemptId === attemptId && existing.preparePromise) return existing.preparePromise
        return Promise.resolve(this.settingsExitFailure('EXIT_ATTEMPT_BUSY'))
      }
      if (this.retiredExitAttemptIds.includes(attemptId)) {
        return Promise.resolve(this.settingsExitFailure('STALE_EXIT_ATTEMPT'))
      }

      const owner = this.resolveSettingsExitOwner()
      if (!owner) return Promise.resolve(this.settingsExitFailure('EXIT_OWNER_UNAVAILABLE'))

      let resolveAborted: () => void = () => {}
      const aborted = new Promise<void>((resolve) => {
        resolveAborted = resolve
      })
      const attempt: SettingsExitAttempt = markRaw({
        attemptId,
        owner,
        phase: 'preparing',
        preparePromise: null,
        commitPromise: null,
        result: null,
        aborted,
        resolveAborted,
      })
      this.exitAttempt = attempt
      this.exitLocked = true
      if (this.autoSaveTimer) {
        clearTimeout(this.autoSaveTimer)
        this.autoSaveTimer = null
      }

      const operation = this.finishSettingsExitPreparation(attemptId, owner)
      const ended = this.settingsViewEnded.then(() => this.settingsExitFailure('EXIT_OWNER_ENDED'))
      const cancelled = aborted.then(() => this.settingsExitFailure('STALE_EXIT_ATTEMPT'))
      const preparePromise = Promise.race([operation, ended, cancelled])
        .then((result) => {
          if (!this.settingsViewAlive) return this.settingsExitFailure('EXIT_OWNER_ENDED')
          const active = this.exitAttempt as SettingsExitAttempt | null
          if (!active || active.attemptId !== attemptId || active.phase === 'aborted') {
            return this.settingsExitFailure('STALE_EXIT_ATTEMPT')
          }
          active.phase = result.ok ? 'ready' : 'failed'
          active.result = result
          return result
        })
        .catch((error) => {
          if (!this.settingsViewAlive) return this.settingsExitFailure('EXIT_OWNER_ENDED')
          const active = this.exitAttempt as SettingsExitAttempt | null
          if (!active || active.attemptId !== attemptId || active.phase === 'aborted') {
            return this.settingsExitFailure('STALE_EXIT_ATTEMPT')
          }
          const result = this.settingsExitFailure(
            this.settingsExitErrorCode(error, 'EXIT_PARENT_WORK_FAILED'),
          )
          active.phase = 'failed'
          active.result = result
          return result
        })
      attempt.preparePromise = preparePromise
      return preparePromise
    },

    async finishSettingsExitPreparation(
      attemptId: string,
      owner: SettingsExitOwner,
    ): Promise<SettingsExitResult> {
      if (!this.settingsViewAlive) return this.settingsExitFailure('EXIT_OWNER_ENDED')
      const isCurrentAttempt = () => {
        const active = this.exitAttempt as SettingsExitAttempt | null
        return Boolean(active && active.attemptId === attemptId && active.phase !== 'aborted')
      }
      if (!isCurrentAttempt()) return this.settingsExitFailure('STALE_EXIT_ATTEMPT')

      let ownerResult: SettingsExitResult
      try {
        ownerResult = await owner.prepareExit(attemptId)
      } catch (error) {
        return this.settingsExitFailure(this.settingsExitErrorCode(error, 'EXIT_CHILD_FAILED'))
      }
      if (!this.settingsViewAlive) return this.settingsExitFailure('EXIT_OWNER_ENDED')
      if (!isCurrentAttempt()) return this.settingsExitFailure('STALE_EXIT_ATTEMPT')
      if (!ownerResult || typeof ownerResult.ok !== 'boolean') {
        return this.settingsExitFailure('EXIT_OWNER_UNAVAILABLE')
      }
      if (!ownerResult.ok) return ownerResult

      const drained = await this.waitForAcceptedExitWork(attemptId)
      if (!drained.ok) return drained
      if (!this.settingsViewAlive) return this.settingsExitFailure('EXIT_OWNER_ENDED')
      if (!isCurrentAttempt()) return this.settingsExitFailure('STALE_EXIT_ATTEMPT')

      if (this.isInitializing
          || this.isAutoSaving
          || this.launchToolsSavePending
          || this.launchToolsDeferredDirty
          || this.resourceOpenWithSavePending
          || this.resourceOpenWithDeferredDirty
          || this.recTogglePendingCount > 0
          || this.recDeferredDirty
          || this.recFinalizePendingCount > 0
          || this.isResetConfirmationPending
          || this.isResetSettingsPending) {
        return this.settingsExitFailure('EXIT_PARENT_WORK_UNAVAILABLE')
      }

      if (this.autoSaveTimer) {
        clearTimeout(this.autoSaveTimer)
        this.autoSaveTimer = null
      }

      let finalSnapshot: Record<string, any>
      try {
        finalSnapshot = this.buildCleanSettingsSnapshot()
      } catch (error) {
        try { notify.autoSaveSettings(false, (error as any)?.message) } catch {}
        return this.settingsExitFailure(this.settingsExitErrorCode(error, 'EXIT_SNAPSHOT_FAILED'))
      }
      if (!this.settingsViewAlive) return this.settingsExitFailure('EXIT_OWNER_ENDED')
      if (!isCurrentAttempt()) return this.settingsExitFailure('STALE_EXIT_ATTEMPT')

      let finalWrite: Promise<boolean>
      try {
        finalWrite = this.persistSettingsSnapshot(finalSnapshot)
      } catch (error) {
        try { notify.autoSaveSettings(false, (error as any)?.message) } catch {}
        return this.settingsExitFailure('EXIT_SAVE_FAILED')
      }
      const trackedFinalWrite = this.trackAcceptedExitWork(finalWrite)
      let saved = false
      let saveError: unknown = null
      try {
        saved = await trackedFinalWrite
      } catch (error) {
        saveError = error
      }
      if (!this.settingsViewAlive) return this.settingsExitFailure('EXIT_OWNER_ENDED')
      if (!isCurrentAttempt()) return this.settingsExitFailure('STALE_EXIT_ATTEMPT')
      if (saved !== true) {
        try {
          if (saveError) notify.autoSaveSettings(false, (saveError as any)?.message)
          else notify.autoSaveSettings(false)
        } catch {}
        return this.settingsExitFailure('EXIT_SAVE_FAILED')
      }

      this.lastSaveTime = new Date()
      this.$emit('settings-saved', finalSnapshot)
      try { notify.autoSaveSettings(true) } catch {}
      return { ok: true }
    },

    commitExit(attemptId: string): Promise<SettingsExitResult> {
      if (!this.isValidExitAttemptId(attemptId)) {
        return Promise.resolve(this.settingsExitFailure('INVALID_EXIT_ATTEMPT'))
      }
      if (!this.settingsViewAlive) return Promise.resolve(this.settingsExitFailure('EXIT_OWNER_ENDED'))
      const active = this.exitAttempt as SettingsExitAttempt | null
      if (!active) {
        return Promise.resolve(this.settingsExitFailure(
          this.retiredExitAttemptIds.includes(attemptId) ? 'STALE_EXIT_ATTEMPT' : 'EXIT_NOT_PREPARED',
        ))
      }
      if (active.attemptId !== attemptId) {
        return Promise.resolve(this.settingsExitFailure('EXIT_ATTEMPT_BUSY'))
      }
      if (active.commitPromise) return active.commitPromise
      if (active.phase !== 'ready') {
        return Promise.resolve(this.settingsExitFailure('EXIT_NOT_PREPARED'))
      }

      const commitPromise = Promise.resolve().then(async () => {
        if (!this.settingsViewAlive) return this.settingsExitFailure('EXIT_OWNER_ENDED')
        const current = this.exitAttempt as SettingsExitAttempt | null
        if (!current || current.attemptId !== attemptId || current.phase !== 'ready') {
          return this.settingsExitFailure('STALE_EXIT_ATTEMPT')
        }
        let result: SettingsExitResult
        try {
          result = await current.owner.commitExit(attemptId)
        } catch (error) {
          result = this.settingsExitFailure(this.settingsExitErrorCode(error, 'EXIT_CHILD_FAILED'))
        }
        if (!result || typeof result.ok !== 'boolean') {
          result = this.settingsExitFailure('EXIT_CHILD_FAILED')
        }
        if (!this.settingsViewAlive) return this.settingsExitFailure('EXIT_OWNER_ENDED')
        const latest = this.exitAttempt as SettingsExitAttempt | null
        if (!latest || latest.attemptId !== attemptId) return this.settingsExitFailure('STALE_EXIT_ATTEMPT')
        latest.phase = result.ok ? 'committed' : 'failed'
        latest.result = result
        if (result.ok) {
          this.settingsViewAlive = false
          this.markSettingsViewEnded()
        }
        return result
      })
      active.commitPromise = commitPromise
      return commitPromise
    },

    abortExit(attemptId: string): SettingsExitResult {
      if (!this.isValidExitAttemptId(attemptId)) return this.settingsExitFailure('INVALID_EXIT_ATTEMPT')
      if (!this.settingsViewAlive) return this.settingsExitFailure('EXIT_OWNER_ENDED')
      const active = this.exitAttempt as SettingsExitAttempt | null
      if (!active) {
        return this.settingsExitFailure(
          this.retiredExitAttemptIds.includes(attemptId) ? 'STALE_EXIT_ATTEMPT' : 'EXIT_NOT_PREPARED',
        )
      }
      if (active.attemptId !== attemptId) return this.settingsExitFailure('EXIT_ATTEMPT_BUSY')
      if (active.phase === 'committed') return this.settingsExitFailure('EXIT_NOT_PREPARED')

      let result: SettingsExitResult
      try {
        result = active.owner.abortExit(attemptId)
      } catch (error) {
        return this.settingsExitFailure(this.settingsExitErrorCode(error, 'EXIT_CHILD_FAILED'))
      }
      const failedPrepareResult = active.result
      const canFinishRetiredPageAbort = result?.ok === false
        && result.code === 'STALE_EXIT_ATTEMPT'
        && active.phase === 'failed'
        && failedPrepareResult?.ok === false
        && failedPrepareResult.code === 'SAVE_FAILED'
        && this.currentCategory === 'pageManagement'
        && (() => {
          try {
            return this.resolveSettingsExitOwner() === active.owner
          } catch {
            return false
          }
        })()
      if ((!result || result.ok !== true) && !canFinishRetiredPageAbort) {
        return result || this.settingsExitFailure('EXIT_CHILD_FAILED')
      }

      active.phase = 'aborted'
      active.resolveAborted()
      this.retiredExitAttemptIds.push(attemptId)
      this.exitAttempt = null
      this.exitLocked = false
      return canFinishRetiredPageAbort ? { ok: true } : result
    },
    
    // 处理设置更新事件（来自子组件）
    handleSettingUpdate({ key, value }: { key: string; value: any }) {
      if (!this.settingsViewAlive) return
      console.log('[SettingsView] handleSettingUpdate 被调用', {
        key,
        value,
        valueType: typeof value,
        settingsBeforeUpdate: JSON.parse(JSON.stringify(this.settings))
      })
      
      // 第21阶段 Round 1: 旧 theme 更新必须经 applyAppearancePath 双写
      // （settings.theme 与 appearance.themeId 同步；未验证 id 拒绝，不写入不保存）
      if (key === 'theme') {
        const r = applyAppearancePath(this.settings, 'appearance.themeId', value, {
          knownThemeIds: this.knownThemeIds,
        })
        if (r.ok === false) {
          console.warn('[SettingsView] 主题更新被拒绝（不写入、不触发保存）:', r.error)
          return
        }
        // Round 1 修复：同步外观单例的已验证主题集（白名单仍来自主进程列表），
        // 保证自定义主题经 settings.theme watcher → applyThemeOnly 立即应用而不会被误拒
        appearanceManager.setKnownThemeIds(this.knownThemeIds)
        this.settings.appearance = r.settings.appearance
        this.settings.theme = r.settings.theme
        console.log('[SettingsView] theme 双写完成:', { theme: this.settings.theme, themeId: this.settings.appearance?.themeId })
        return
      }

      if (key.startsWith('appearance.')) {
        this.updateAppearancePath(key, value)
        return
      }

      // 处理嵌套键（如 'game.listPageSize'）
      const keys = key.split('.')
      if (key === 'novelBackgroundColor' || key === 'novelTextColor') {
        // A color edit is itself an explicit choice of custom mode. Apply both
        // fields in this same synchronous update so auto-save cannot persist a
        // theme mode between the color edit and its mode change.
        this.settings.novelReaderColorMode = 'custom'
        if (!this.settings.novel || typeof this.settings.novel !== 'object' || Array.isArray(this.settings.novel)) this.settings.novel = {}
        if (!this.settings.novel.readerSettings || typeof this.settings.novel.readerSettings !== 'object' || Array.isArray(this.settings.novel.readerSettings)) {
          this.settings.novel.readerSettings = {}
        }
        this.settings.novel.readerSettings[key === 'novelBackgroundColor' ? 'backgroundColor' : 'textColor'] = value
      }
      if (keys.length === 1) {
        // 简单键
        this.settings[key] = value
      } else if (keys.length === 2) {
        // 嵌套键（如 game.listPageSize）
        if (!this.settings[keys[0]]) {
          this.settings[keys[0]] = {}
        }
        this.settings[keys[0]][keys[1]] = value
      }

      console.log('[SettingsView] handleSettingUpdate 更新完成', {
        key,
        value,
        settingsAfterUpdate: JSON.parse(JSON.stringify(this.settings)),
        updatedValue: keys.length === 2 ? this.settings[keys[0]][keys[1]] : this.settings[key]
      })
    },

    // 第21阶段 Round 1: appearance 受控写入（§6.4 选型 B）
    // 只允许 APPEARANCE_KEYS 白名单路径；非法更新不修改内存 settings、不触发保存。
    // Round 1 修复：合法更新成功后立即经外观单例应用（DOM/CSS 令牌/背景事件）；
    // 持久化仍由既有自动保存队列负责（不重复保存、不触发 watcher）。
    updateAppearancePath(key: string, value: any) {
      if (!this.settingsViewAlive) return { ok: false, error: 'EXIT_OWNER_ENDED' }
      const r = applyAppearancePath(this.settings, key, value, {
        knownThemeIds: this.knownThemeIds,
      })
      if (r.ok === false) {
        console.warn('[SettingsView] appearance 更新被拒绝（不写入、不触发保存）:', r.error)
        return { ok: false, error: r.error }
      }
      this.settings.appearance = r.settings.appearance
      this.settings.theme = r.settings.theme
      appearanceManager.applyControlledSettings(r.settings, { knownThemeIds: this.knownThemeIds })
      return { ok: true }
    },

    // appearance.background 整对象更新（§6.4-4；source 必须显式携带）
    // Round 1 修复：携带 knownThemeIds（自定义主题不被背景更新清成 auto）并立即应用背景。
    updateAppearanceBackground(patch: Record<string, any>, opts: { strictFileCheck?: boolean; probe?: any } = {}) {
      if (!this.settingsViewAlive) return { ok: false, error: 'EXIT_OWNER_ENDED' }
      const r = updateAppearanceBackground(this.settings, patch, { ...opts, knownThemeIds: this.knownThemeIds })
      if (r.ok === false) {
        console.warn('[SettingsView] appearance.background 更新被拒绝（不写入、不触发保存）:', r.error)
        return { ok: false, error: r.error }
      }
      this.settings.appearance = r.settings.appearance
      this.settings.backgroundImagePath = r.settings.backgroundImagePath
      appearanceManager.applyControlledSettings(r.settings, { knownThemeIds: this.knownThemeIds })
      return { ok: true }
    },
    
    // 处理主题变化事件
    onThemeChanged(actualTheme: string) {
      if (!this.settingsViewAlive) return
      this.$emit('theme-changed', actualTheme)
    },

    // 页面管理更新（例如新增/隐藏/排序）
    handlePagesUpdated() {
      if (!this.settingsViewAlive) return
      // 通知 App.vue 重新加载 pages/navItems（避免 window.location.reload 导致离开设置页面）
      emitRendererEvent('custom-pages-updated', undefined)
      notify.toast('success', '页面已更新', '页面配置已保存，导航将自动刷新')
    },
    
    // 处理通用设置的特殊操作
    async handleGeneralAction(action: { type: string }) {
      if (!this.settingsViewAlive) return
      if (action.type === 'reset-settings') {
        await this.resetSettings()
      }
    },
    
    // 处理游戏设置的特殊操作
    handleGameAction(action: { type: string }) {
      if (action.type === 'save-settings') {
        // 触发自动保存
        this.scheduleAutoSave()
      }
    },

    saveGameLaunchTools(
      candidate: unknown,
      options: { replaceInvalidRegistry?: boolean } = {},
    ): Promise<{ ok: boolean; reason?: string }> {
      return this.trackAcceptedExitWork(this.performSaveGameLaunchTools(candidate, options))
    },

    async performSaveGameLaunchTools(
      candidate: unknown,
      options: { replaceInvalidRegistry?: boolean } = {},
    ): Promise<{ ok: boolean; reason?: string }> {
      const busy =
        !this.settingsViewAlive
        || this.isInitializing
        || this.isAutoSaving
        || this.exitLocked
        || this.launchToolsSavePending
        || this.resourceOpenWithSavePending
        || this.resourceOpenWithDeferredDirty
        || this.recTogglePendingCount > 0
        || this.recDeferredDirty
        || this.recFinalizePendingCount > 0
        || this.isResetConfirmationPending
        || this.isResetSettingsPending
      if (busy) return { ok: false, reason: 'BUSY' }

      const gameSettings = this.settings?.game
      let currentToolsInput: unknown = undefined
      if (typeof gameSettings === 'object' && gameSettings !== null) {
        try {
          const descriptor = Object.getOwnPropertyDescriptor(gameSettings, 'launchTools')
          if (descriptor) currentToolsInput = 'value' in descriptor ? descriptor.value : descriptor
        } catch {
          currentToolsInput = false
        }
      }
      const currentToolsResult = validateGameLaunchTools(currentToolsInput)
      if (currentToolsResult.ok === false && options.replaceInvalidRegistry !== true) {
        return { ok: false, reason: currentToolsResult.code }
      }

      const candidateResult = cloneGameLaunchTools(candidate)
      if (candidateResult.ok === false) return { ok: false, reason: candidateResult.code }
      const candidateCopy = candidateResult.value

      let cleanSettings: Record<string, any>
      try {
        cleanSettings = this.buildCleanSettingsSnapshot({ launchToolsOverride: candidateCopy })
      } catch (error: any) {
        return { ok: false, reason: error?.code || 'INVALID_SETTINGS' }
      }

      if (this.autoSaveTimer) {
        clearTimeout(this.autoSaveTimer)
        this.autoSaveTimer = null
      }
      this.launchToolsSavePending = true
      this.launchToolsDeferredDirty = false

      let succeeded = false
      try {
        succeeded = await this.persistSettingsSnapshot(cleanSettings)
      } catch {
        succeeded = false
      }

      try {
        if (!this.settingsViewAlive) return { ok: succeeded, ...(succeeded ? {} : { reason: 'SAVE_FAILED' }) }

        if (succeeded) {
          let committedTools: typeof candidateCopy | undefined
          if (candidateCopy !== null) {
            const committedResult = cloneGameLaunchTools(candidateCopy)
            if (committedResult.ok === false) return { ok: false, reason: committedResult.code }
            committedTools = committedResult.value ?? undefined
          }
          if (!this.settings.game || typeof this.settings.game !== 'object') {
            this.settings.game = {
              listPageSize: 20,
              localeEmulatorPath: '',
              launchTools: committedTools,
            }
          } else {
            this.settings.game.launchTools = committedTools
          }

          this.lastSaveTime = new Date()
          this.$emit('settings-saved', cleanSettings)
          try { notify.autoSaveSettings(true) } catch {}

          try {
            this.recLastObservedSettingsSnapshot = JSON.parse(JSON.stringify(this.settings))
          } catch {
            // A following watcher snapshot failure remains visible through the normal save path.
          }
        } else if (this.currentCategory !== 'games') {
          notify.toast('error', this.t('settings.saveFailed'), '启动工具设置未保存，请返回游戏设置重试。')
        }

        let needsDeferredSave = this.launchToolsDeferredDirty
        try {
          const latest = this.buildCleanSettingsSnapshot({ launchToolsOverride: candidateCopy })
          const comparable = (snapshot: Record<string, any>): string => {
            const copy = JSON.parse(JSON.stringify(snapshot))
            if (copy.game && typeof copy.game === 'object') delete copy.game.launchTools
            return JSON.stringify(copy)
          }
          needsDeferredSave = comparable(latest) !== comparable(cleanSettings)
        } catch {
          needsDeferredSave = true
        }
        this.launchToolsDeferredDirty = needsDeferredSave

        return succeeded ? { ok: true } : { ok: false, reason: 'SAVE_FAILED' }
      } finally {
        const needsDeferredSave = this.launchToolsDeferredDirty
        this.launchToolsSavePending = false
        this.launchToolsDeferredDirty = false
        if (this.settingsViewAlive && needsDeferredSave) this.scheduleAutoSave()
      }
    },

    saveResourceOpenWith(
      candidate: unknown,
      options: { replaceInvalidRegistry?: boolean } = {},
    ): Promise<{ ok: boolean; reason?: string }> {
      return this.trackAcceptedExitWork(this.performSaveResourceOpenWith(candidate, options))
    },

    async performSaveResourceOpenWith(
      candidate: unknown,
      options: { replaceInvalidRegistry?: boolean } = {},
    ): Promise<{ ok: boolean; reason?: string }> {
      const busy =
        !this.settingsViewAlive
        || this.isInitializing
        || this.isAutoSaving
        || this.exitLocked
        || this.launchToolsSavePending
        || this.resourceOpenWithSavePending
        || this.resourceOpenWithDeferredDirty
        || this.recTogglePendingCount > 0
        || this.recDeferredDirty
        || this.recFinalizePendingCount > 0
        || this.isResetConfirmationPending
        || this.isResetSettingsPending
      if (busy) return { ok: false, reason: 'BUSY' }

      let currentRegistryInput: unknown = undefined
      try {
        const descriptor = Object.getOwnPropertyDescriptor(this.settings, 'resourceOpenWith')
        if (descriptor) currentRegistryInput = 'value' in descriptor ? descriptor.value : descriptor
      } catch {
        currentRegistryInput = false
      }
      if (!isValidResourceOpenWithRegistry(currentRegistryInput) &&
          currentRegistryInput !== undefined && options.replaceInvalidRegistry !== true) {
        return { ok: false, reason: 'OPEN_WITH_INVALID_SETTINGS' }
      }

      if (!isValidResourceOpenWithRegistry(candidate)) {
        return { ok: false, reason: 'OPEN_WITH_INVALID_SETTINGS' }
      }
      let candidateCopy: ResourceOpenWithSettingsV1
      try {
        candidateCopy = JSON.parse(JSON.stringify(candidate)) as ResourceOpenWithSettingsV1
      } catch {
        return { ok: false, reason: 'OPEN_WITH_INVALID_SETTINGS' }
      }

      let cleanSettings: Record<string, any>
      try {
        cleanSettings = this.buildCleanSettingsSnapshot({ resourceOpenWithOverride: candidateCopy })
      } catch (error: any) {
        return { ok: false, reason: error?.code || 'INVALID_SETTINGS' }
      }

      if (this.autoSaveTimer) {
        clearTimeout(this.autoSaveTimer)
        this.autoSaveTimer = null
      }
      this.resourceOpenWithSavePending = true
      this.resourceOpenWithDeferredDirty = false

      let succeeded = false
      try {
        succeeded = await this.persistSettingsSnapshot(cleanSettings)
      } catch {
        succeeded = false
      }

      try {
        if (!this.settingsViewAlive) return { ok: succeeded, ...(succeeded ? {} : { reason: 'SAVE_FAILED' }) }

        if (succeeded) {
          this.settings.resourceOpenWith = candidateCopy
          this.lastSaveTime = new Date()
          this.$emit('settings-saved', cleanSettings)
          try { notify.autoSaveSettings(true) } catch {}

          try {
            this.recLastObservedSettingsSnapshot = JSON.parse(JSON.stringify(this.settings))
          } catch {
            // A later watcher snapshot failure remains visible through the regular save path.
          }
        }

        let needsDeferredSave = this.resourceOpenWithDeferredDirty
        try {
          const latest = this.buildCleanSettingsSnapshot({ resourceOpenWithOverride: candidateCopy })
          const comparable = (snapshot: Record<string, any>): string => {
            const copy = JSON.parse(JSON.stringify(snapshot))
            delete copy.resourceOpenWith
            return JSON.stringify(copy)
          }
          needsDeferredSave = comparable(latest) !== comparable(cleanSettings)
        } catch {
          needsDeferredSave = true
        }
        this.resourceOpenWithDeferredDirty = needsDeferredSave

        return succeeded ? { ok: true } : { ok: false, reason: 'SAVE_FAILED' }
      } finally {
        const needsDeferredSave = this.resourceOpenWithDeferredDirty
        this.resourceOpenWithSavePending = false
        this.resourceOpenWithDeferredDirty = false
        if (this.settingsViewAlive && needsDeferredSave) this.scheduleAutoSave()
      }
    },
    
    // 自动保存相关方法
    scheduleAutoSave() {
      if (!this.settingsViewAlive || this.exitLocked) return
      if (this.launchToolsSavePending) {
        this.launchToolsDeferredDirty = true
        return
      }
      if (this.resourceOpenWithSavePending) {
        this.resourceOpenWithDeferredDirty = true
        return
      }
      // 清除之前的定时器
      if (this.autoSaveTimer) {
        clearTimeout(this.autoSaveTimer)
      }
      
      // 设置新的定时器，1秒后自动保存
      this.autoSaveTimer = setTimeout(() => {
        this.autoSaveTimer = null
        this.autoSave()
      }, 1000)
    },
    
    autoSave(): Promise<boolean> {
      if (!this.settingsViewAlive) return Promise.resolve(false)
      if (this.launchToolsSavePending) {
        this.launchToolsDeferredDirty = true
        return Promise.resolve(false)
      }
      if (this.resourceOpenWithSavePending) {
        this.resourceOpenWithDeferredDirty = true
        return Promise.resolve(false)
      }
      if (this.isAutoSaving) return Promise.resolve(false)
      this.isAutoSaving = true
      return this.trackAcceptedExitWork(this.performAutoSave())
    },

    async performAutoSave(): Promise<boolean> {
      try {
        const revisionAtSave = this.recDeferredRevision
        const cleanSettings = this.buildCleanSettingsSnapshot()
        console.log('[SettingsView] autoSave', { cleanSettings })
        const success = await this.persistSettingsSnapshot(cleanSettings, this.isResetSettingsPending)
        if (!this.settingsViewAlive) return success

        if (success) {
          this.lastSaveTime = new Date()
          this.$emit('settings-saved', cleanSettings)
          console.log('设置自动保存成功')
          notify.autoSaveSettings(true)
          if (this.recDeferredDirty && revisionAtSave === this.recDeferredRevision) {
            this.recDeferredDirty = false
            this.recDeferredAttempts = 0
            this.recDeferredExhaustedNotifiedRevision = null
          }
          return true
        } else {
          console.error('设置自动保存失败')
          notify.autoSaveSettings(false)
          return false
        }
      } catch (error: any) {
        if (this.settingsViewAlive) {
          console.error('自动保存设置失败:', error)
          try { notify.autoSaveSettings(false, error?.message) } catch {}
        }
        return false
      } finally {
        this.isAutoSaving = false
      }
    },
    
    // onThemeChange, onAutoStartChange, onMinimizeToTrayChange, onDisguiseModeChange,
    // onSafetyKeyChange, onScreenshotKeyChange, onScreenshotLocationChange, onSaveDataLocationChange,
    // onAutoBackupEnabledChange, onAutoBackupIntervalChange, onMaxBackupCountChange 已移至 GeneralSettings 和 GameSettings 组件

    /** 构建完整设置快照（复用原 autoSave 的构建逻辑） */
    buildCleanSettingsSnapshot(options?: {
      launchToolsOverride?: unknown
      resourceOpenWithOverride?: unknown
      allowInvalidLaunchToolsForBaseline?: boolean
    }) {
      const s: Record<string, any> = { ...this.settings }
      const hasResourceOpenWithOverride = Boolean(
        options && Object.prototype.hasOwnProperty.call(options, 'resourceOpenWithOverride'),
      )
      if (hasResourceOpenWithOverride) s.resourceOpenWith = options?.resourceOpenWithOverride
      // 构建嵌套对象
      const existingReaderSettings = this.settings.novel?.readerSettings
      const existingReaderSettingsRecord: Record<string, any> =
        typeof existingReaderSettings === 'object' && existingReaderSettings !== null && !Array.isArray(existingReaderSettings)
          ? existingReaderSettings
          : {}
      const selectedReaderColorMode = this.settings.novelReaderColorMode
      const storedReaderColorMode = existingReaderSettingsRecord.colorMode
      const hasUnconfirmedStoredColorMode =
        Object.prototype.hasOwnProperty.call(existingReaderSettingsRecord, 'colorMode') &&
        storedReaderColorMode !== 'theme' && storedReaderColorMode !== 'custom' &&
        selectedReaderColorMode !== 'theme' && selectedReaderColorMode !== 'custom'
      const readerSettings: Record<string, any> = {
        ...existingReaderSettingsRecord,
        fontSize: this.settings.novelFontSize || 16,
        lineHeight: this.settings.novelLineHeight || 1.6,
        fontFamily: this.settings.novelFontFamily || 'Microsoft YaHei, sans-serif',
        ...(!Object.prototype.hasOwnProperty.call(existingReaderSettingsRecord, 'backgroundColor') && !hasUnconfirmedStoredColorMode
          ? { backgroundColor: this.settings.novelBackgroundColor || '#ffffff' }
          : {}),
        ...(!Object.prototype.hasOwnProperty.call(existingReaderSettingsRecord, 'textColor') && !hasUnconfirmedStoredColorMode
          ? { textColor: this.settings.novelTextColor || '#333333' }
          : {}),
        wordsPerPage: this.settings.novelWordsPerPage || 1000,
        showProgress: this.settings.novelShowProgress !== undefined ? this.settings.novelShowProgress : true,
      }
      const readerAppearance = resolveTextReaderAppearance(this.settings)
      if (selectedReaderColorMode === 'theme' || selectedReaderColorMode === 'custom') {
        readerSettings.colorMode = selectedReaderColorMode
      } else if (!Object.prototype.hasOwnProperty.call(readerSettings, 'colorMode') && readerAppearance.persistableMode) {
        readerSettings.colorMode = readerAppearance.persistableMode
      }
      s.novel = {
        ...this.settings.novel,
        listPageSize: parseInt(this.settings.novel?.listPageSize) || 20,
        defaultOpenMode: this.settings.novelDefaultOpenMode || 'internal',
        readerSettings,
      }
      s.image = { listPageSize: parseInt(this.settings.image?.listPageSize) || 20, jpegQuality: this.settings.image?.jpegQuality || 80, thumbnailSize: this.settings.image?.thumbnailSize || 200, cacheSize: this.settings.image?.cacheSize || 50, enableThumbnails: this.settings.image?.enableThumbnails !== undefined ? this.settings.image.enableThumbnails : true, preloadCount: this.settings.image?.preloadCount || 3, hardwareAcceleration: this.settings.image?.hardwareAcceleration !== undefined ? this.settings.image.hardwareAcceleration : true, renderQuality: this.settings.image?.renderQuality || 'high', detailPageSize: parseInt(this.settings.image?.detailPageSize) || 50 }
      s.video = { listPageSize: parseInt(this.settings.video?.listPageSize) || 20 }
      s.audio = { listPageSize: parseInt(this.settings.audio?.listPageSize) || 20 }
      const gameSettings = this.settings.game || {}
      let launchToolsInput: unknown = undefined
      if (typeof gameSettings === 'object' && gameSettings !== null) {
        try {
          const descriptor = Object.getOwnPropertyDescriptor(gameSettings, 'launchTools')
          if (descriptor) launchToolsInput = 'value' in descriptor ? descriptor.value : descriptor
        } catch {
          launchToolsInput = false
        }
      }
      const hasLaunchToolsOverride = Boolean(
        options && Object.prototype.hasOwnProperty.call(options, 'launchToolsOverride'),
      )
      const launchToolsResult = validateGameLaunchTools(
        hasLaunchToolsOverride ? options?.launchToolsOverride : launchToolsInput,
      )
      if (launchToolsResult.ok === false && options?.allowInvalidLaunchToolsForBaseline !== true) {
        throw Object.assign(new Error(launchToolsResult.code), { code: launchToolsResult.code })
      }
      s.game = {
        listPageSize: parseInt(this.settings.game?.listPageSize) || 20,
        localeEmulatorPath: (this.settings.game?.localeEmulatorPath || '').trim(),
        ...(launchToolsResult.ok === true
          ? (launchToolsResult.value === null ? {} : { launchTools: launchToolsResult.value })
          : { launchTools: launchToolsInput })
      }
      // 删除扁平字段
      delete s.novelDefaultOpenMode; delete s.novelFontSize; delete s.novelLineHeight; delete s.novelFontFamily; delete s.novelReaderColorMode; delete s.novelBackgroundColor; delete s.novelTextColor; delete s.novelWordsPerPage; delete s.novelShowProgress
      s.safetyKeyShortcut = this.settings.safetyKeyShortcut || 'Esc'
      // 保留 recommendations 结构
      if (!s.recommendations) s.recommendations = { enabled: true }
      return JSON.parse(JSON.stringify(s))
    },

    buildDeferredSnapshot() {
      const s = this.buildCleanSettingsSnapshot()
      s.recommendations = { enabled: this.recCommittedEnabled }
      return s
    },

    notifyDeferredFailureOnce(revision: number) {
      if (!this.settingsViewAlive) return
      if (this.recDeferredExhaustedNotifiedRevision !== revision) {
        this.recDeferredExhaustedNotifiedRevision = revision
        notify.toast('error', this.t('settings.saveFailed'), this.t('settings.recommendations.saveFailed'))
      }
    },

    handleRecommendationsToggleRequest(newValue: boolean): Promise<void> {
      if (!this.settingsViewAlive || this.exitLocked) return Promise.resolve()
      return this.trackAcceptedExitWork(this.performRecommendationsToggleRequest(newValue))
    },

    async performRecommendationsToggleRequest(newValue: boolean): Promise<void> {
      if ((this.settings.recommendations?.enabled ?? true) === newValue) return
      if (this.launchToolsSavePending || this.resourceOpenWithSavePending || this.resourceOpenWithDeferredDirty
          || this.isResetConfirmationPending || this.isResetSettingsPending) {
        notify.toast(
          'warning',
          this.t('settings.openWith.status.busyTitle'),
          this.t('settings.openWith.status.settingsBusy'),
        )
        return
      }

      const seq = ++this.recToggleSequence
      const generation = ++this.recToggleGeneration
      this.recTogglePendingCount++

      try {
        this.recToggleMutationGuard = true
        if (!this.settings.recommendations) this.settings.recommendations = {}
        this.settings.recommendations.enabled = newValue

        const result = await this.persistSettingsPatch({ recommendations: { enabled: newValue } })
        if (!this.settingsViewAlive) return
        if (result) this.recCommittedEnabled = newValue

        if (seq === this.recToggleSequence && !result) {
          this.recToggleMutationGuard = true
          this.settings.recommendations.enabled = this.recCommittedEnabled
        }
      } catch {
        if (this.settingsViewAlive && seq === this.recToggleSequence) {
          this.recToggleMutationGuard = true
          this.settings.recommendations.enabled = this.recCommittedEnabled
        }
      } finally {
        this.recTogglePendingCount--
        if (this.settingsViewAlive && this.recTogglePendingCount === 0) {
          const finalizeWork = this.trackAcceptedExitWork(this.finalizeRecommendationsToggle(generation))
          finalizeWork.catch((err: any) => {
            console.warn('[SettingsView] finalize failed', err)
          })
        }
      }
    },

    async finalizeRecommendationsToggle(generation: number) {
      if (!this.settingsViewAlive) return
      this.recFinalizePendingCount++
      try {
        const MAX_DEFERRED_ATTEMPTS = 2
        const revision = this.recDeferredRevision

        while (this.recDeferredDirty
               && revision === this.recDeferredRevision
               && generation === this.recToggleGeneration
               && this.recTogglePendingCount === 0
               && this.recDeferredAttempts < MAX_DEFERRED_ATTEMPTS) {

          let snapshot: Record<string, any>
          try { snapshot = this.buildDeferredSnapshot() } catch { this.recDeferredAttempts++; this.notifyDeferredFailureOnce(revision); break }
          this.recDeferredAttempts++
          let ok = false
          try { ok = await this.persistSettingsSnapshot(snapshot) } catch { ok = false }
          if (!this.settingsViewAlive) return

          if (revision !== this.recDeferredRevision) return
          if (generation !== this.recToggleGeneration) return
          if (this.recTogglePendingCount !== 0) return

          if (ok) {
            this.recDeferredDirty = false
            this.recDeferredAttempts = 0
            this.recDeferredExhaustedNotifiedRevision = null
            break
          }
        }

        if (this.settingsViewAlive && this.recDeferredDirty && revision === this.recDeferredRevision) {
          this.notifyDeferredFailureOnce(revision)
        }

        if (!this.settingsViewAlive || revision !== this.recDeferredRevision) return
        if (generation !== this.recToggleGeneration) return
        if (this.recTogglePendingCount !== 0) return

        const finalEnabled = this.recCommittedEnabled
        if (finalEnabled !== this.recLastBroadcastEnabled) {
          this.recLastBroadcastEnabled = finalEnabled
          emitRendererEvent('recommendations-toggled', { enabled: finalEnabled })
        }
      } finally {
        this.recFinalizePendingCount--
      }
    },

    applyTheme(theme) {
      if (!this.settingsViewAlive) return
      // 第 21 阶段 Round 1：委托 useAppearance 单一入口（DOM 写入收敛到单例）
      appearanceManager.applyThemeOnly(theme)
      const actualTheme = appearanceManager.getResolvedTheme()

      // 通知父组件主题变化
      this.$emit('theme-changed', actualTheme)
    },
    resetSettings(): Promise<void> {
      if (!this.settingsViewAlive || this.exitLocked) return Promise.resolve()
      return this.trackAcceptedExitWork(this.performResetSettings())
    },

    async performResetSettings(): Promise<void> {
      if (!this.settingsViewAlive) return
      const busy = () =>
        this.launchToolsSavePending
        || this.resourceOpenWithSavePending
        || this.resourceOpenWithDeferredDirty
        || this.recTogglePendingCount > 0
        || this.recDeferredDirty
        || this.recFinalizePendingCount > 0
        || this.isResetConfirmationPending
        || this.isResetSettingsPending
      const showBusy = () => notify.toast(
        'warning',
        this.t('settings.openWith.status.busyTitle'),
        this.t('settings.openWith.status.settingsBusy'),
      )
      if (busy()) {
        showBusy()
        return
      }

      this.isResetConfirmationPending = true
      let confirmed = false
      try {
        confirmed = await confirmService.confirm('确定要重置所有设置吗？此操作不可撤销！', '确认重置')
      } catch {
        confirmed = false
      } finally {
        this.isResetConfirmationPending = false
      }
      if (!this.settingsViewAlive || !confirmed) return
      if (busy()) {
        showBusy()
        return
      }

      this.isResetSettingsPending = true
      
      try {
        if (this.autoSaveTimer) {
          clearTimeout(this.autoSaveTimer)
          this.autoSaveTimer = null
        }
        this.settings = createSettingsFormDefaults()
          
          // 第21阶段 Round 1: reset 契约（§6.3-3）
          // appearance = DEFAULT_APPEARANCE；theme='auto'；backgroundImagePath=''
          this.settings = buildResetAppearanceSettings(this.settings)

          // appearanceManager 立即应用默认外观（data-theme/令牌/广播）
          appearanceManager.applyAppearance(JSON.parse(JSON.stringify(DEFAULT_APPEARANCE)))
          // 清除当前背景显示（background-image-changed 兼容事件，path 为空）
          appearanceManager.applyBackground('none', '')
          
          // 自动保存重置后的设置
          const saved = await this.autoSave()
          if (this.settingsViewAlive && saved) {
            emitRendererEvent('audio-player-layout-changed', 'mainbar')
            // 仅在默认设置保存成功后显示重置成功通知
            notify.success('设置已重置', '所有设置已恢复为默认值')
          }
      } catch (error) {
        if (this.settingsViewAlive) {
          console.error('重置设置失败:', error)
          try {
            notify.error('重置设置失败', '重置设置时发生错误: ' + error.message)
          } catch (importError) {
            console.error('无法导入NotificationService:', importError)
          }
        }
      } finally {
        this.isResetSettingsPending = false
      }
    },
    // 在线更新操作已退役；此分类只显示本地版本信息。


  },
  async mounted() {
    try {
      if (!this.settings.saveDataLocation) this.settings.saveDataLocation = 'default'

      const isLoadOwnerCurrent = () => this.settingsViewAlive && !this.exitLocked
      const loadSettingsData = async () => {
        try {
          const settingsRead = await saveManager.loadSettingsResult()
          const loadedSettings = settingsRead.settings
          if (!isLoadOwnerCurrent()) return
          console.log('加载的设置:', loadedSettings)

          if (loadedSettings) {
            const loadedReaderAppearance = resolveTextReaderAppearance(loadedSettings)
            const mediaDefaults = createSettingsFormDefaults()
            const hydratedSettings: Record<string, any> = Object.assign(
              createSettingsFormDefaults(),
              loadedSettings,
            )
            const loadedNovelSettings: Record<string, any> = loadedSettings.novel &&
              typeof loadedSettings.novel === 'object' && !Array.isArray(loadedSettings.novel)
              ? loadedSettings.novel
              : {}
            const loadedReaderSettings: Record<string, any> = loadedNovelSettings.readerSettings &&
              typeof loadedNovelSettings.readerSettings === 'object' && !Array.isArray(loadedNovelSettings.readerSettings)
              ? { ...loadedNovelSettings.readerSettings }
              : {}
            let copiedLegacyReaderColor = false
            for (const [readerKey, flatKey] of [
              ['backgroundColor', 'novelBackgroundColor'],
              ['textColor', 'novelTextColor'],
            ] as const) {
              if (Object.prototype.hasOwnProperty.call(loadedReaderSettings, readerKey)) continue
              if (Object.prototype.hasOwnProperty.call(loadedSettings, flatKey)) {
                loadedReaderSettings[readerKey] = loadedSettings[flatKey]
                copiedLegacyReaderColor = true
              } else if (Object.prototype.hasOwnProperty.call(loadedNovelSettings, flatKey)) {
                loadedReaderSettings[readerKey] = loadedNovelSettings[flatKey]
                copiedLegacyReaderColor = true
              }
            }
            if (copiedLegacyReaderColor) {
              const novel = hydratedSettings.novel &&
                typeof hydratedSettings.novel === 'object' && !Array.isArray(hydratedSettings.novel)
                ? hydratedSettings.novel
                : {}
              hydratedSettings.novel = { ...novel, readerSettings: loadedReaderSettings }
            }

            const media = projectSettingsFormMedia(mediaDefaults, hydratedSettings)
            const loadedGameSettings = hydratedSettings.game
            let loadedLaunchTools: unknown = undefined
            if (typeof loadedGameSettings === 'object' && loadedGameSettings !== null) {
              try {
                const launchToolsDescriptor = Object.getOwnPropertyDescriptor(loadedGameSettings, 'launchTools')
                if (launchToolsDescriptor) {
                  loadedLaunchTools = 'value' in launchToolsDescriptor
                    ? launchToolsDescriptor.value
                    : launchToolsDescriptor
                }
              } catch {
                loadedLaunchTools = false
              }
            }
            media.game.launchTools = loadedLaunchTools

            Object.assign(hydratedSettings, {
              image: media.image,
              video: media.video,
              audio: media.audio,
              game: media.game,
              novel: media.novel,
              novelDefaultOpenMode: media.novelDefaultOpenMode,
              novelFontSize: media.novelFontSize,
              novelLineHeight: media.novelLineHeight,
              novelFontFamily: media.novelFontFamily,
              novelBackgroundColor: media.novelBackgroundColor,
              novelTextColor: media.novelTextColor,
              novelWordsPerPage: media.novelWordsPerPage,
              novelShowProgress: media.novelShowProgress,
              novelReaderColorMode: loadedReaderAppearance.persistableMode,
            })
            if (hydratedSettings.novelReaderColorMode === undefined) {
              hydratedSettings.novelReaderColorMode = resolveTextReaderAppearance(hydratedSettings).persistableMode
            }

            hydratedSettings.safetyKeyEnabled =
              hydratedSettings.safetyKeyEnabled === undefined || hydratedSettings.safetyKeyEnabled === null
                ? false
                : hydratedSettings.safetyKeyEnabled
            hydratedSettings.safetyKeyUrl = hydratedSettings.safetyKeyUrl || ''
            hydratedSettings.saveDataLocation = hydratedSettings.saveDataLocation || 'default'
            hydratedSettings.autoBackupEnabled =
              hydratedSettings.autoBackupEnabled === undefined || hydratedSettings.autoBackupEnabled === null
                ? false
                : hydratedSettings.autoBackupEnabled
            if (!hydratedSettings.autoBackupInterval || hydratedSettings.autoBackupInterval < 5) {
              hydratedSettings.autoBackupInterval = DEFAULT_AUTO_BACKUP_INTERVAL
            }
            if (!hydratedSettings.maxBackupCount || hydratedSettings.maxBackupCount < 3) {
              hydratedSettings.maxBackupCount = DEFAULT_MAX_BACKUP_COUNT
            }
            hydratedSettings.screenshotLocation = hydratedSettings.screenshotLocation || 'default'
            if (hydratedSettings.screenshotLocation === 'default') hydratedSettings.screenshotsPath = ''

            const saveDataIntent = {
              location: hydratedSettings.saveDataLocation,
              path: hydratedSettings.saveDataPath,
            }
            const screenshotIntent = {
              location: hydratedSettings.screenshotLocation,
              path: hydratedSettings.screenshotsPath,
            }
            const loadedEnabled = loadedSettings.recommendations?.enabled !== false

            if (!isLoadOwnerCurrent()) return
            this.settings = hydratedSettings
            this.recCommittedEnabled = loadedEnabled
            this.recLastBroadcastEnabled = loadedEnabled

            if (this.settings.theme && isLoadOwnerCurrent()) {
              this.applyTheme(this.settings.theme)
            }

            if (saveDataIntent.location === 'custom' && !saveDataIntent.path) {
              try {
                const api = window.electronAPI
                if (typeof api?.getSaveDataDirectory === 'function') {
                  const path = await api.getSaveDataDirectory()
                  if (!isLoadOwnerCurrent()) return
                  if (this.settings.saveDataLocation === saveDataIntent.location &&
                      this.settings.saveDataPath === saveDataIntent.path && path) {
                    this.settings.saveDataPath = path
                  }
                }
              } catch (error) {
                if (!isLoadOwnerCurrent()) return
                console.error('获取默认存档目录失败:', error)
              }
            }
            if (!isLoadOwnerCurrent()) return

            try {
              let saveDataPath = ''
              if (this.settings.saveDataLocation === 'default') {
                saveDataPath = 'SaveData'
              } else if (this.settings.saveDataLocation === 'custom' && this.settings.saveDataPath) {
                saveDataPath = this.settings.saveDataPath + '/SaveData'
              }
              if (saveDataPath) {
                const saveManagerUpdated = saveManager.setDataDirectory(saveDataPath)
                if (saveManagerUpdated) console.log('SaveManager数据目录已设置为:', saveDataPath)
              }
            } catch (error) {
              if (!isLoadOwnerCurrent()) return
              console.error('设置SaveManager数据目录失败:', error)
            }

            if (screenshotIntent.location === 'custom' && !screenshotIntent.path) {
              try {
                const api = window.electronAPI
                if (typeof api?.getScreenshotsDirectory === 'function') {
                  const path = await api.getScreenshotsDirectory()
                  if (!isLoadOwnerCurrent()) return
                  if (this.settings.screenshotLocation === screenshotIntent.location &&
                      this.settings.screenshotsPath === screenshotIntent.path) {
                    this.settings.screenshotsPath = path
                  }
                }
              } catch (error) {
                if (!isLoadOwnerCurrent()) return
                console.error('获取默认截图目录失败:', error)
              }
            }
            if (!isLoadOwnerCurrent()) return

            if (this.settings.autoStart === undefined || this.settings.autoStart === null) {
              try {
                const api = window.electronAPI
                if (typeof api?.getAutoStart === 'function') {
                  const result = await api.getAutoStart()
                  if (!isLoadOwnerCurrent()) return
                  if (this.settings.autoStart === undefined || this.settings.autoStart === null) {
                    if (result.success) {
                      this.settings.autoStart = result.enabled
                      console.log('从系统获取开机自启状态:', result.enabled)
                    }
                  }
                }
              } catch (error) {
                if (!isLoadOwnerCurrent()) return
                console.error('获取开机自启状态失败:', error)
                if (this.settings.autoStart === undefined || this.settings.autoStart === null) {
                  this.settings.autoStart = false
                }
              }
            } else {
              console.log('使用设置文件中的开机自启状态:', this.settings.autoStart)
            }
            if (!isLoadOwnerCurrent()) return

            if (this.settings.minimizeToTray === undefined || this.settings.minimizeToTray === null) {
              try {
                const api = window.electronAPI
                if (typeof api?.getMinimizeToTray === 'function') {
                  const result = await api.getMinimizeToTray()
                  if (!isLoadOwnerCurrent()) return
                  if (this.settings.minimizeToTray === undefined || this.settings.minimizeToTray === null) {
                    if (result.success) {
                      this.settings.minimizeToTray = result.enabled
                      console.log('从系统获取最小化到托盘状态:', result.enabled)
                    }
                  }
                }
              } catch (error) {
                if (!isLoadOwnerCurrent()) return
                console.error('获取最小化到托盘状态失败:', error)
                if (this.settings.minimizeToTray === undefined || this.settings.minimizeToTray === null) {
                  this.settings.minimizeToTray = true
                }
              }
            } else {
              console.log('使用设置文件中的最小化到托盘状态:', this.settings.minimizeToTray)
            }
            if (!isLoadOwnerCurrent()) return

            try {
              const canonicalBaseline = this.buildCleanSettingsSnapshot({ allowInvalidLaunchToolsForBaseline: true })
              this.settingsDraftBaseline = cloneSettingsSnapshot(canonicalBaseline)
              this.settingsPersistenceBaseline = settingsRead.ok
                ? cloneSettingsSnapshot(canonicalBaseline)
                : null
            } catch (error) {
              this.settingsDraftBaseline = null
              this.settingsPersistenceBaseline = null
              console.warn('无法建立规范设置基线:', error)
            }

            try {
              const known = await getKnownThemeIds()
              if (!isLoadOwnerCurrent()) return
              this.knownThemeIds = known
              appearanceManager.setKnownThemeIds(known)
              const migrated = migrateAppearance(this.settings)
              const appearance = normalizeAppearance(migrated.settings.appearance, { knownThemeIds: known })
              const projected = syncLegacyProjection({ ...migrated.settings, appearance }, { knownThemeIds: known })
              if (JSON.stringify(projected) !== JSON.stringify(this.settings)) {
                if (!isLoadOwnerCurrent()) return
                this.settings = projected
                const migrationSnapshot = this.buildCleanSettingsSnapshot({ allowInvalidLaunchToolsForBaseline: true })
                if (settingsRead.ok) {
                  const migrationWrite = this.persistSettingsSnapshot(migrationSnapshot).catch(() => false)
                  this.trackAcceptedExitWork(migrationWrite)
                } else {
                  // Appearance normalization is a UI fallback until storage is readable.
                  this.settingsDraftBaseline = cloneSettingsSnapshot(migrationSnapshot)
                }
              }
            } catch (error) {
              if (!isLoadOwnerCurrent()) return
              console.warn('appearance 规范化失败（保持原值）:', error)
            }

            if (!isLoadOwnerCurrent()) return
            this.lastSaveTime = new Date()
            this.recLastObservedSettingsSnapshot = JSON.parse(JSON.stringify(this.settings))
            this.isInitializing = false
            console.log('设置页面已加载，自动保存功能已启用')
          }
        } catch (error) {
          if (!isLoadOwnerCurrent()) return
          console.error('加载设置失败:', error)
          this.isInitializing = false
          this.lastSaveTime = new Date()
        }
      }

      this.trackAcceptedExitWork(loadSettingsData())

      if (window.electronAPI && window.electronAPI.getAppVersion) {
        window.electronAPI.getAppVersion().then(version => {
          if (this.settingsViewAlive) this.currentVersion = version
        }).catch(error => {
          console.error('获取版本信息失败:', error)
        })
      }

      // 版本信息面板为只读内容，不注册在线更新事件监听。
    } catch (error) {
      if (!this.settingsViewAlive || this.exitLocked) return
      console.error('初始化设置页面失败:', error)
      this.isInitializing = false
      this.lastSaveTime = new Date()
    }
  },
  beforeUnmount() {
    this.settingsViewAlive = false
    this.settingsFocusRestoreGeneration += 1
    this.markSettingsViewEnded()
    // 清理定时器
    if (this.autoSaveTimer) {
      clearTimeout(this.autoSaveTimer)
      this.autoSaveTimer = null
    }
  }
})
</script>

<style scoped>
.settings-view {
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  color: var(--text-primary);
  background: var(--bg-page);
}

.settings-workspace {
  --workspace-left-width: clamp(13.25rem, 17vw, 15rem);
  --settings-rail-surface: color-mix(in srgb, var(--bg-card) 88%, var(--bg-page));
  --settings-rail-shadow: var(--shadow-xs);
  --settings-rail-blur: 0.55rem;

  flex: 1;
  min-width: 0;
  min-height: 0;
}

.settings-workspace.adaptive-workspace-shell--compact,
.settings-workspace[data-layout-pressure='true'],
.settings-workspace:not(.adaptive-workspace-shell--left-open) {
  grid-template:
    'header header' auto
    'main main' minmax(0, 1fr) /
    minmax(0, 1fr) 0;
  column-gap: 0;
}

:global([data-theme="a"] .settings-workspace) {
  --settings-rail-surface: color-mix(in srgb, var(--bg-card) 82%, transparent);
  --settings-rail-shadow: var(--shadow-sm);
  --settings-rail-blur: 0.8rem;
}

:global([data-theme="b"] .settings-workspace) {
  --settings-rail-surface: var(--bg-card);
  --settings-rail-shadow: none;
  --settings-rail-blur: 0;
}

:global([data-theme="d"] .settings-workspace) {
  --settings-rail-surface: color-mix(in srgb, var(--bg-page) 76%, var(--bg-card));
  --settings-rail-shadow: var(--shadow-xs);
  --settings-rail-blur: 0.45rem;
}

.settings-workspace :deep(.adaptive-workspace-shell__panel--left) {
  padding: 0;
  border-color: var(--border-color);
  background: var(--settings-rail-surface);
  box-shadow: var(--settings-rail-shadow);
  backdrop-filter: blur(var(--settings-rail-blur));
}

.settings-category-rail {
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  display: grid;
  align-content: start;
  gap: 0.35rem;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0.75rem;
}

.settings-category {
  box-sizing: border-box;
  position: relative;
  width: 100%;
  min-width: 0;
  min-height: 48px;
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr);
  align-items: center;
  column-gap: 0.75rem;
  padding: 0.55rem 0.7rem;
  border: 1px solid transparent;
  border-inline-start-width: 3px;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  line-height: 1.35;
  text-align: start;
  cursor: pointer;
  transition: color 140ms ease, background-color 140ms ease, border-color 140ms ease;
}

.settings-category:hover {
  color: var(--text-primary);
  background: color-mix(in srgb, var(--bg-card) 78%, var(--color-primary-soft));
}

.settings-category:focus-visible {
  z-index: 1;
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.settings-category--active {
  border-color: color-mix(in srgb, var(--border-color) 70%, transparent);
  border-inline-start-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--text-primary);
  box-shadow: var(--shadow-xs);
  font-weight: 600;
}

.settings-category__icon {
  width: 20px;
  height: 20px;
  display: grid;
  place-items: center;
  color: var(--color-primary);
}

.settings-category__label {
  min-width: 0;
  overflow-wrap: anywhere;
  white-space: normal;
  font-size: 0.875rem;
  line-height: 1.5;
  font-weight: inherit;
}

.settings-main {
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-page);
}

.settings-main__heading {
  flex: 0 0 auto;
  padding: 1.2rem clamp(1rem, 2.8vw, 2rem) 1rem;
  border-bottom: 1px solid var(--border-color);
  background: color-mix(in srgb, var(--bg-card) 58%, transparent);
}

.settings-main__heading h2 {
  margin: 0;
  color: var(--text-primary);
  font-size: 1.25rem;
  font-weight: 600;
  line-height: 1.25;
}

.settings-main__heading p {
  max-width: 64ch;
  margin: 0.4rem 0 0;
  color: var(--text-secondary);
  font-size: 0.75rem;
  font-weight: 400;
  line-height: 1.5;
}

.settings-main__scroll {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  padding: 1.25rem clamp(1rem, 2.8vw, 2rem) 2rem;
}

.settings-main__inner {
  width: min(100%, 68rem);
  min-width: 0;
  margin-inline: auto;
  container-type: inline-size;
  container-name: settings-content;
}

.settings-main__inner > :deep(*) {
  min-width: 0;
}

@media (max-width: 1100px) {
  .settings-main__heading {
    padding-block: 1rem 0.85rem;
  }

  .settings-main__scroll {
    padding-block-start: 1rem;
  }
}

@media (max-width: 800px) {
  .settings-workspace {
    --workspace-left-width: min(18rem, calc(100vw - 2rem));
  }

  .settings-main__heading {
    padding-inline: 1rem;
  }

  .settings-main__scroll {
    padding-inline: 1rem;
    padding-block-end: 1.5rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  .settings-category {
    transition: none;
  }
}
</style>
