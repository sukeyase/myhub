<!--
  第23阶段｜资源详情右栏壳与选择链（Round 23D 阶段三·第一个内部步骤）

  契约：
  - 本组件是“资源页右栏内容”表现层适配器，不是状态所有者。
  - selectedItem / showDetailDialog / workspaceRightOpen 的唯一所有者仍是
    GenericResourceView 的 useDetailPanelState 与 useWorkspacePanels；本组件只经 props
    读取、经 events / slots 回传，绝不复制第二套选择/右栏开关状态。
  - 所在文件夹路径与资源包成员是“只读投影”：复用首页同款 useHomeContextFolder /
    useHomeContextGroup，输入为当前选中资源的规范 ResourceReference + 真实 parentFolderId；
    不新增 IPC listener、不重复加载既有权威数据、不构造假资源实例。
  - 详情面板仍由既有 DetailPanel 承担；图片/漫画预览、Anime folderVideos 经本组件的
    #extra 槽原样透传给 DetailPanel，保持既有详情行为不回归。
  - 详情推荐结果投影（本轮迁移）：本组件经明确 props 接收 detailRecommendations.state 的
    只读投影（hits/loading/disabled/error/errorCode），渲染既有 RecommendationSection，并经
    typed events（refresh/dismiss/reduce-tag/clear-feedback）回传 GRV 既有推荐与反馈链。
    本组件不调用推荐 composable、不复制第二套推荐状态、不注册任何 listener。
  - 成员点击只对“真实水合成功 + 身份一致”的成员上抛 group-member-select；非法/水合失败
    成员 clickable=false（disabled），绝不构造假的资源实例。
  - 文件夹路径点击上抛 folder-open（crumb）；父级回收真实文件夹窗口公开契约。
  - 空态诚实：无合法 parentFolderId → 文件夹分区不渲染；当前资源不属于任何组 → 资源包
    分区不渲染；不伪造路径或成员。
-->

<template>
  <div class="resource-library-context" data-testid="resource-library-context">
    <AvailabilityHint
      :status="availabilityProbe.status.value"
      :probing="availabilityProbe.probing.value"
      :drive-hint="availabilityProbe.driveHint.value"
      :can-redetect="availabilityProbe.canRedetect.value"
      :display-message="availabilityProbe.displayMessage.value"
      @redetect="availabilityProbe.redetect()"
    />

    <!-- 第23阶段 23A-12：所在文件夹（只读路径条；来自真实 folderGet + folderAncestors） -->
    <div
      v-if="folderVisible"
      class="resource-library-context__section resource-library-context__folder"
      data-testid="resource-library-context-folder"
    >
      <h4 class="resource-library-context__section-title">{{ $t('home.contextFolder') }}</h4>
      <p v-if="folderStatus === 'loading'" class="resource-library-context__section-note">{{ $t('home.contextFolderLoading') }}</p>
      <div v-else-if="folderStatus === 'error'" class="resource-library-context__section-error" role="alert">
        <span class="resource-library-context__section-error-text">{{ $t('home.contextFolderLoadFailed') }}</span>
        <button
          type="button"
          class="resource-library-context__section-retry"
          data-testid="resource-library-folder-retry"
          @click="folderRetry"
        >{{ $t('home.retry') }}</button>
      </div>
      <nav
        v-else
        class="resource-library-context__folder-path"
        :aria-label="$t('home.contextFolder')"
        data-testid="resource-library-folder-path"
      >
        <template v-for="(crumb, idx) in displayFolderPath" :key="crumb.id">
          <span v-if="idx > 0" class="resource-library-context__folder-sep" aria-hidden="true">›</span>
          <button
            type="button"
            class="resource-library-context__folder-crumb"
            :class="{ 'resource-library-context__folder-crumb--current': idx === displayFolderPath.length - 1 }"
            :title="crumb.name"
            :aria-label="folderCrumbAria(crumb)"
            @click="emit('folder-open', crumb)"
          >{{ crumb.name }}</button>
        </template>
      </nav>
    </div>

    <!-- 第23阶段 23A-12：资源包成员（只读概览；来自真实 mediaGroupGetByResource + 水合） -->
    <div
      v-if="groupVisible"
      class="resource-library-context__section resource-library-context__group"
      data-testid="resource-library-context-group"
    >
      <div class="resource-library-context__section-header">
        <h4 class="resource-library-context__section-title">{{ $t('home.contextGroup') }}</h4>
        <span
          v-if="groupStatus === 'ready' && groupCountLabel"
          class="resource-library-context__group-count"
          data-testid="resource-library-group-count"
        >{{ groupCountLabel }}</span>
      </div>
      <p v-if="groupStatus === 'loading'" class="resource-library-context__section-note">{{ $t('home.contextGroupLoading') }}</p>
      <div v-else-if="groupStatus === 'error'" class="resource-library-context__section-error" role="alert">
        <span class="resource-library-context__section-error-text">{{ $t('home.contextGroupLoadFailed') }}</span>
        <button
          type="button"
          class="resource-library-context__section-retry"
          data-testid="resource-library-group-retry"
          @click="groupRetry"
        >{{ $t('home.retry') }}</button>
      </div>
      <div
        v-else-if="groupStatus === 'ready' && groupMembers.length > 0"
        class="resource-library-context__group-members"
        role="list"
        data-testid="resource-library-group-members"
      >
        <button
          v-for="m in groupMembers"
          :key="m.key"
          type="button"
          class="resource-library-context__group-member"
          :class="{
            'resource-library-context__group-member--current': m.isCurrent,
            'resource-library-context__group-member--disabled': !m.clickable,
          }"
          :disabled="!m.clickable"
          :title="groupMemberTitle(m)"
          :aria-label="groupMemberAria(m)"
          data-testid="resource-library-group-member"
          @click="handleGroupMemberSelect(m)"
        >
          <span class="resource-library-context__group-member-thumb">
            <img
              v-if="m.cover && !brokenGroupCovers.has(m.key)"
              :src="m.cover"
              :alt="m.name"
              class="resource-library-context__group-member-img"
              @error="markGroupCoverBroken(m.key)"
            />
            <AppIcon v-else :name="m.iconKey" decorative size="20" class="resource-library-context__group-member-fallback" />
          </span>
          <span class="resource-library-context__group-member-label">{{ groupMemberLabel(m) }}</span>
        </button>
      </div>
    </div>

    <!-- 既有 DetailPanel 详情内容；#extra（图片/漫画预览、Anime folderVideos）由 GRV 槽透传，
         详情推荐结果（RecommendationSection）由本组件经推荐投影 props 直接渲染，事件经 typed events 回传 GRV。 -->
    <DetailPanel
      v-if="selectedItem !== null"
      :visible="visible"
      :embedded="true"
      :item="selectedItem"
      :type="detailPanelType"
      :is-running="isRunning"
      :can-terminate="canTerminate"
      :on-update-resource="onUpdateResource"
      :on-toggle-favorite="onToggleFavorite"
      @close="emit('close')"
      @action="handleAction"
      @tag-click="handleTagClick"
    >
      <template #extra>
        <slot name="extra" />
        <section
          v-if="launchConfigOwner"
          class="resource-library-context__launch-config"
          data-testid="resource-library-launch-config"
        >
          <button
            ref="launchConfigEntryButton"
            type="button"
            class="resource-library-context__launch-config-entry"
            data-testid="resource-library-launch-config-entry"
            :aria-expanded="launchConfigExpanded"
            @click="toggleGameLaunchConfig"
          >{{ launchConfigCopy.entry }}</button>
          <div v-if="launchConfigExpanded" class="resource-library-context__launch-config-content">
            <p
              v-if="launchToolsReadMessage"
              class="resource-library-context__launch-config-status"
              :class="{ 'resource-library-context__launch-config-status--error': launchToolsReadStatus === 'error' || launchToolsReadStatus === 'invalid' }"
              :role="launchToolsReadStatus === 'error' || launchToolsReadStatus === 'invalid' ? 'alert' : 'status'"
              data-testid="resource-library-launch-tools-read-status"
            >{{ launchToolsReadMessage }}</p>
            <button
              v-if="canRetryLaunchToolsRead"
              type="button"
              class="resource-library-context__launch-config-retry"
              data-testid="resource-library-launch-tools-retry"
              @click="onRetryLaunchTools?.()"
            >{{ launchConfigCopy.retry }}</button>
            <GameLaunchConfigEditor
              :game="launchConfigOwner"
              :visible="visible"
              :launch-tools="launchToolsForEditor"
              :save-config="gameLaunchConfigSaveHandler"
              @close="closeGameLaunchConfig"
            />
          </div>
        </section>
        <RecommendationSection
          v-if="recommendationVisible"
          layout="context"
          :hits="recommendationHits"
          :loading="recommendationLoading"
          :disabled="recommendationDisabled"
          :error="recommendationError"
          :error-code="recommendationErrorCode"
          :limit="recommendationLimit"
          :feedback-enabled="recommendationFeedbackEnabled"
          @refresh="emit('refresh')"
          @select="emit('select', $event)"
          @dismiss="emit('dismiss', $event)"
          @reduce-tag="emit('reduce-tag', $event)"
          @clear-feedback="emit('clear-feedback')"
        />
      </template>
    </DetailPanel>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '../common/AppIcon.vue'
import DetailPanel from '../DetailPanel.vue'
import {
  useHomeContextFolder,
  type HomeContextFolderCrumb,
  type HomeContextFolderSource,
} from '../../composables/useHomeContextFolder'
import {
  useHomeContextGroup,
  type HomeContextGroupSource,
  type HomeGroupMemberEntry,
  type HomeGroupMemberSelection,
} from '../../composables/useHomeContextGroup'
import type { ResourceReference } from '../../types/resourceReference'
import type { ResourceAvailabilityProbeInput } from '../../types/resourceAvailability'
import type { StorageBinding } from '../../types/storageBinding'
import { useResourceAvailabilityProbe } from '../../composables/useResourceAvailabilityProbe'
import { BaseResources } from '../../configs/resources/base/ResourcesDataBase'
import RecommendationSection from '../recommendation/RecommendationSection.vue'
import type { RecommendationErrorCode, RecommendationHit } from '../../types/recommendation'
import AvailabilityHint from './AvailabilityHint.vue'
import GameLaunchConfigEditor from '../GameLaunchConfigEditor.vue'
import { Game } from '../../configs/resources/game.ts'
import type { GameLaunchConfig } from '../../types/gameLaunchConfig.ts'

/** 真实资源更新载荷（与 useResourceCRUD.updateResource 的 updates 类型一致，非虚构）。 */
type ResourceUpdatePayload = {
  rating?: number
  comment?: string
  isFavorite?: boolean
}

type GameLaunchToolsReadStatus = 'idle' | 'loading' | 'ready' | 'invalid' | 'error'
type GameLaunchConfigSaveResult = { ok: boolean; code?: string }
type GameLaunchConfigCopy = {
  entry: string
  loading: string
  ready: string
  readyEmpty: string
  invalid: string
  error: string
  retry: string
}

const UNCONFIRMED_GAME_LAUNCH_TOOLS = Object.freeze({ version: 0, profiles: [] })
const GAME_LAUNCH_CONFIG_COPY: Record<string, GameLaunchConfigCopy> = {
  'zh-CN': {
    entry: '启动设置',
    loading: '正在读取共享启动工具…',
    ready: '共享启动工具已读取',
    readyEmpty: '尚未配置共享启动工具；本游戏仍可使用直接启动配置',
    invalid: '共享启动工具配置无效，请先修复后重试',
    error: '共享启动工具读取失败；不会按空列表处理',
    retry: '重试读取',
  },
  'zh-TW': {
    entry: '啟動設定',
    loading: '正在讀取共用啟動工具…',
    ready: '共用啟動工具已讀取',
    readyEmpty: '尚未設定共用啟動工具；本遊戲仍可使用直接啟動設定',
    invalid: '共用啟動工具設定無效，請先修復後重試',
    error: '共用啟動工具讀取失敗；不會按空清單處理',
    retry: '重試讀取',
  },
  en: {
    entry: 'Launch settings',
    loading: 'Reading shared launch tools…',
    ready: 'Shared launch tools loaded',
    readyEmpty: 'No shared launch tools are configured; direct launch remains available',
    invalid: 'Shared launch tools are invalid. Fix them, then retry.',
    error: 'Shared launch tools could not be read; they are not treated as an empty list.',
    retry: 'Retry read',
  },
  ja: {
    entry: '起動設定',
    loading: '共有起動ツールを読み込み中…',
    ready: '共有起動ツールを読み込みました',
    readyEmpty: '共有起動ツールは未設定です。直接起動の設定は利用できます',
    invalid: '共有起動ツールの設定が無効です。修正後に再試行してください',
    error: '共有起動ツールを読み込めませんでした。空として扱いません',
    retry: '再読み込み',
  },
}

const props = withDefaults(defineProps<{
  /** 当前选中资源（useDetailPanelState.selectedItem 的唯一真相；null=无选中）。 */
  selectedItem: unknown
  /** 详情面板类型（GRV 从选中资源配置只读派生）。 */
  detailPanelType: string
  /** 资源是否运行（GRV isResourceRunning 只读派生）。 */
  isRunning: boolean
  /** 当前运行会话是否允许强制结束；默认沿用详情面板既有动作。 */
  canTerminate?: boolean
  /** 右栏是否打开（useWorkspacePanels.workspaceRightOpen 的唯一真相）。 */
  visible: boolean
  /** 当前选中资源的规范 ResourceReference（由 GRV 从真实资源实例只读派生）。 */
  reference: ResourceReference | null
  /** 真实资源对象 parentFolderId（null/空白/非法 → 不请求文件夹）。 */
  parentFolderId: string | null
  /** 既有资源更新入口（注入 DetailPanel；GRV resourcePage.updateResource）。 */
  onUpdateResource: (id: string, updates: ResourceUpdatePayload) => Promise<void> | void
  /** 既有统一收藏切换入口（GRV handleToggleFavorite）。 */
  onToggleFavorite: (item: unknown) => void
  /** 当前详情是否为同一个真实 Game 实例。 */
  game?: Game | null
  /** 已确认的共享工具 value；未确认读取时由调用方传非法哨兵。 */
  launchTools?: unknown
  launchToolsReadStatus?: GameLaunchToolsReadStatus
  onRetryLaunchTools?: () => void
  onSaveGameLaunchConfig?: (
    game: Game,
    config: GameLaunchConfig | null,
  ) => Promise<GameLaunchConfigSaveResult>
  /** 详情推荐是否允许显示（folder window=false → 不渲染；GRV 以 !isFolderWindow 绑定）。 */
  recommendationVisible?: boolean
  /** 详情推荐命中（来自 detailRecommendations.state.hits 的只读投影，非副本）。 */
  recommendationHits?: RecommendationHit[]
  /** 详情推荐加载中。 */
  recommendationLoading?: boolean
  /** 详情推荐禁用（推荐开关关闭）。 */
  recommendationDisabled?: boolean
  /** 详情推荐脱敏错误文案。 */
  recommendationError?: string | null
  /** 详情推荐错误码。 */
  recommendationErrorCode?: RecommendationErrorCode | null
  /** 详情推荐骨架数量（查询 limit）。 */
  recommendationLimit?: number
  /** 详情推荐是否启用反馈按钮。 */
  recommendationFeedbackEnabled?: boolean
}>(), {
  recommendationVisible: false,
  recommendationHits: () => [],
  recommendationLoading: false,
  recommendationDisabled: false,
  recommendationError: null,
  recommendationErrorCode: null,
  recommendationLimit: 4,
  recommendationFeedbackEnabled: true,
  canTerminate: true,
  game: null,
  launchTools: () => ({ version: 0, profiles: [] }),
  launchToolsReadStatus: 'idle',
})

const emit = defineEmits<{
  /** DetailPanel 关闭（→ GRV closeDetail，保持右栏打开显示空态）。 */
  close: []
  /** 详情动作（→ GRV handleDetailAction）。 */
  action: [actionKey: string, item: unknown]
  /** Tag 点击（→ GRV handleTagClick）。 */
  'tag-click': [tag: string]
  /** 资源包成员选择（→ GRV 统一选链；仅真实水合成功成员触发）。 */
  'group-member-select': [selection: HomeGroupMemberSelection]
  /** 文件夹路径条目点击（→ GRV 真实文件夹窗口入口）。 */
  'folder-open': [crumb: HomeContextFolderCrumb]
  /** 详情推荐刷新（→ GRV detailRecommendations.refresh()）。 */
  refresh: []
  /** 详情推荐资源选择（→ GRV 按同页真实资源身份复核后进入统一详情链）。 */
  select: [hit: RecommendationHit]
  /** 详情推荐不感兴趣（→ GRV 设置 detail feedback source 后调用 handleRecDismiss）。 */
  dismiss: [entityKey: string]
  /** 详情推荐降低 tag 权重（→ GRV 设置 detail feedback source 后调用 handleRecReduceTag）。 */
  'reduce-tag': [tag: string]
  /** 详情推荐清除反馈（→ GRV 设置 detail feedback source 后调用 handleRecClearFeedback）。 */
  'clear-feedback': []
}>()

const { t, locale } = useI18n()
const launchConfigOwner = computed<Game | null>(() => (
  props.game instanceof Game && props.selectedItem === props.game ? props.game : null
))
const launchConfigCopy = computed(() => (
  GAME_LAUNCH_CONFIG_COPY[locale.value] ?? GAME_LAUNCH_CONFIG_COPY['zh-CN']
))
const launchConfigExpanded = ref(false)
const launchConfigEntryButton = ref<HTMLButtonElement | null>(null)
const launchToolsForEditor = computed<unknown>(() => (
  props.launchToolsReadStatus === 'ready'
    ? props.launchTools
    : UNCONFIRMED_GAME_LAUNCH_TOOLS
))
const launchToolsReadMessage = computed(() => {
  if (props.launchToolsReadStatus === 'loading') return launchConfigCopy.value.loading
  if (props.launchToolsReadStatus === 'invalid') return launchConfigCopy.value.invalid
  if (props.launchToolsReadStatus === 'error') return launchConfigCopy.value.error
  if (props.launchToolsReadStatus !== 'ready') return ''
  if (props.launchTools === null) return launchConfigCopy.value.readyEmpty
  return props.launchTools === undefined ? launchConfigCopy.value.invalid : launchConfigCopy.value.ready
})
const canRetryLaunchToolsRead = computed(() => (
  props.launchToolsReadStatus === 'invalid' || props.launchToolsReadStatus === 'error'
))

watch([launchConfigOwner, () => props.visible], () => {
  launchConfigExpanded.value = false
}, { flush: 'sync' })

function toggleGameLaunchConfig(): void {
  if (launchConfigExpanded.value) {
    closeGameLaunchConfig()
    return
  }
  launchConfigExpanded.value = true
  if (props.launchToolsReadStatus !== 'loading') props.onRetryLaunchTools?.()
}

function closeGameLaunchConfig(): void {
  launchConfigExpanded.value = false
  void nextTick(() => launchConfigEntryButton.value?.focus())
}

async function saveGameLaunchConfigFromContext(
  game: Game,
  config: GameLaunchConfig | null,
): Promise<GameLaunchConfigSaveResult> {
  if (!launchConfigOwner.value || launchConfigOwner.value !== game) {
    return { ok: false, code: 'RESOURCE_NOT_IN_SCOPE' }
  }
  if (!props.onSaveGameLaunchConfig) return { ok: false, code: 'SAVE_UNAVAILABLE' }
  return props.onSaveGameLaunchConfig(game, config)
}
const gameLaunchConfigSaveHandler = computed(() => (
  props.onSaveGameLaunchConfig ? saveGameLaunchConfigFromContext : undefined
))

const primitiveField = (value: unknown, key: string): unknown => {
  if (typeof value !== 'object' || value === null) return null
  return BaseResources.extractPrimitiveValue(Reflect.get(value, key))
}

const isStorageBinding = (value: unknown): value is StorageBinding => {
  if (typeof value !== 'object' || value === null) return false
  const field = (key: string): unknown => Reflect.get(value, key)
  return field('version') === 1 &&
    typeof field('stableId') === 'string' &&
    (field('identitySource') === 'volume-guid' || field('identitySource') === 'volume-serial') &&
    typeof field('identityReliable') === 'boolean' &&
    typeof field('relativePath') === 'string' &&
    (field('entryKind') === 'file' || field('entryKind') === 'directory') &&
    (typeof field('originalDriveLetter') === 'string' || field('originalDriveLetter') === null) &&
    (typeof field('volumeLabelHint') === 'string' || field('volumeLabelHint') === null) &&
    typeof field('createdAt') === 'string' &&
    typeof field('updatedAt') === 'string'
}

const resourcePathOf = (item: unknown): string | null => {
  for (const key of ['resourcePath', 'filePath', 'executablePath']) {
    const value = primitiveField(item, key)
    if (typeof value === 'string' && value.trim() !== '') return value
  }
  return null
}

const storageBindingOf = (item: unknown): StorageBinding | null => {
  const value = primitiveField(item, 'storageBinding')
  return isStorageBinding(value) ? value : null
}

const knownStatusOf = (item: unknown): ResourceAvailabilityProbeInput['known'] => {
  const value = primitiveField(item, 'availability')
  if (value === 'available' || value === 'drive-offline' || value === 'missing' || value === 'binding-required' || value === 'unknown') {
    return value
  }
  return null
}

const availabilityProbe = useResourceAvailabilityProbe()

const availabilityProbeInput = computed<ResourceAvailabilityProbeInput | null>(() => {
  if (props.selectedItem === null || props.selectedItem === undefined || props.reference === null) return null
  return {
    known: knownStatusOf(props.selectedItem),
    resourcePath: resourcePathOf(props.selectedItem),
    storageBinding: storageBindingOf(props.selectedItem),
    isWebsite: props.reference.resourceType === 'website',
    identity: {
      resourceType: props.reference.resourceType,
      resourceId: props.reference.resourceId,
      pageId: props.reference.pageId,
    },
  }
})

watch(
  availabilityProbeInput,
  input => {
    if (input !== null) availabilityProbe.update(input)
  },
  { immediate: true, deep: true },
)

onBeforeUnmount(() => {
  availabilityProbe.dispose()
})

// ==========================================================================
// 第23阶段 23A-12：所在文件夹 + 资源包成员（只读组合；均带独立代次/卸载门禁）
// ==========================================================================

/** 所在文件夹只读组合：权威输入为当前实体规范身份 + 真实 parentFolderId。 */
const folderSource = (): HomeContextFolderSource => ({
  reference: props.reference,
  parentFolderId: props.parentFolderId ?? null,
})
const folderCtx = useHomeContextFolder({ getSource: folderSource })

/** 资源包成员只读组合：权威输入为当前实体规范身份（resourceType + resourceId）。 */
const groupSource = (): HomeContextGroupSource => ({
  reference: props.reference,
})
const groupCtx = useHomeContextGroup({ getSource: groupSource })

/** 成员封面加载失败专态：切换为类型占位图标（按真实 memberId 记录；reactive Set）。 */
const brokenGroupCovers = reactive(new Set<string>())
function markGroupCoverBroken(key: string): void {
  brokenGroupCovers.add(key)
}

const folderStatus = computed(() => folderCtx.status.value)
const folderPath = computed(() => folderCtx.path.value)

/** 长路径截断显示（root→leaf）：至多显示最近的 FOLDER_PATH_MAX 个层级；每个层级保留可访问 title。 */
const FOLDER_PATH_MAX = 5
const displayFolderPath = computed<readonly HomeContextFolderCrumb[]>(() => {
  const p = folderPath.value
  if (p.length <= FOLDER_PATH_MAX) return p
  return Object.freeze(p.slice(p.length - FOLDER_PATH_MAX))
})

function folderCrumbAria(crumb: HomeContextFolderCrumb): string {
  return t('home.contextFolderOpen') + ' · ' + crumb.name
}

/** 文件夹分区是否渲染（idle=无合法 parentFolderId → 不渲染；loading/ready/error 渲染）。 */
const folderVisible = computed<boolean>(() =>
  folderCtx.status.value === 'loading' ||
  folderCtx.status.value === 'ready' ||
  folderCtx.status.value === 'error',
)

function folderRetry(): void {
  void folderCtx.retry()
}

const groupStatus = computed(() => groupCtx.status.value)
const groupMembers = computed(() => groupCtx.members.value)
const groupCurrentIndex = computed(() => groupCtx.currentIndex.value)

/** “当前成员序号 / 总成员数”（当前成员非本组时以 “- / N” 稳定展示）。 */
const groupCountLabel = computed<string>(() => {
  const total = groupMembers.value.length
  if (total === 0) return ''
  const current = groupCurrentIndex.value
  return t('home.contextGroupCount', { current: current === null ? '-' : current, total })
})

/** 资源包分区是否渲染（empty/idle=当前资源不属于任何组或不可查询 → 不渲染）。 */
const groupVisible = computed<boolean>(() =>
  groupCtx.status.value === 'loading' ||
  groupCtx.status.value === 'ready' ||
  groupCtx.status.value === 'error',
)

function groupRetry(): void {
  void groupCtx.retry()
}

function groupMemberTitle(m: HomeGroupMemberEntry): string {
  return m.name || m.canonicalType
}

function groupMemberAria(m: HomeGroupMemberEntry): string {
  const name = m.name || m.canonicalType
  const prefix = m.isCurrent ? t('home.contextGroupCurrent') : t('home.contextGroupMemberClick')
  const suffix = m.clickable ? '' : ' · ' + t('home.contextGroupMemberUnavailable')
  return prefix + ' · ' + name + suffix
}

function groupMemberLabel(m: HomeGroupMemberEntry): string {
  if (m.name) return m.name
  return m.typeLabelKey ? t(m.typeLabelKey) : m.canonicalType
}

/**
 * 资源包成员点击：只对 clickable 且携带真实选择载荷的成员上抛 group-member-select。
 * 载荷为真实水合资源选择 payload（reference + 真实实例 + 展示字段），GRV 只经统一选链
 * 消费；不可点击成员按钮已 disabled，不会触发。绝不在此构造假的资源实例。
 */
function handleGroupMemberSelect(m: HomeGroupMemberEntry): void {
  if (!m.clickable || !m.selection) return
  emit('group-member-select', m.selection)
}

// ==========================================================================
// DetailPanel 事件转发（只做 typed 转发，不改造既有详情行为）
// ==========================================================================

function handleAction(actionKey: string, item: unknown): void {
  emit('action', actionKey, item)
}

function handleTagClick(tag: string): void {
  emit('tag-click', tag)
}
</script>

<style scoped lang="scss">
.resource-library-context {
  container-type: inline-size;
  container-name: resource-detail;
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: var(--spacing-sm);
  overflow-x: hidden;
}

/* This host embeds the existing detail content; standalone DetailPanel stays a modal. */
.resource-library-context :deep(.detail-overlay) {
  position: static;
  inset: auto;
  display: block;
  width: 100%;
  min-width: 0;
  background: transparent;
  z-index: auto;
}

.resource-library-context :deep(.detail-content) {
  width: 100%;
  max-width: 100%;
  max-height: none;
  margin: 0;
  overflow: visible;
  position: relative;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

.resource-library-context :deep(.detail-header) {
  position: absolute;
  inset: 8px 8px auto auto;
  z-index: 1;
  min-height: 0;
  padding: 0;
  border: 0;
  background: transparent;
}
.resource-library-context :deep(.detail-favorite) {
  background: color-mix(in srgb, var(--bg-card) 90%, transparent);
  border: 1px solid var(--border-color);
  box-shadow: var(--shadow-xs);
  backdrop-filter: blur(8px);
}

/* Keep the five stars intact; narrow context panels move the whole label below
 * rather than squeezing CJK rating text into a vertical column. */
.resource-library-context :deep(.detail-rating .fun-rate__stars) {
  flex-wrap: wrap;
}
.resource-library-context :deep(.detail-rating .fun-rate__star) {
  flex: 0 0 auto;
}
.resource-library-context :deep(.detail-rating .fun-rate__text) {
  flex: 0 0 auto;
  white-space: nowrap;
  margin-left: 0;
}

.resource-library-context :deep(.detail-favorite),
.resource-library-context :deep(.detail-close) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 2.75rem;
  min-height: 2.75rem;
  padding: var(--spacing-xs);
  border-radius: var(--radius-md);
}

.resource-library-context :deep(.detail-body) {
  flex-direction: column;
  min-width: 0;
  gap: var(--spacing-md);
  padding: 0;
}

.resource-library-context :deep(.extra-section) {
  padding-inline: 0;
}

.resource-library-context :deep(.detail-left) {
  width: 100%;
  min-width: 0;
}

.resource-library-context :deep(.detail-image) {
  height: clamp(8rem, 22vh, 11rem);
  min-height: 8rem;
  max-height: 11rem;
  border-radius: var(--radius-lg);
  background: var(--bg-page);
  box-shadow: var(--shadow-xs);
}



.resource-library-context :deep(.detail-image--placeholder) {
  height: 6rem;
  min-height: 6rem;
}

.resource-library-context :deep(.detail-image img) {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 0;
  object-fit: contain;
  background: var(--bg-page);
}

.resource-library-context :deep(.detail-title) {
  align-items: flex-start;
  flex-direction: column;
  gap: 6px;
  font-size: var(--font-size-xl);
  line-height: var(--line-height-tight);
  word-break: normal;
  overflow-wrap: anywhere;
}

.resource-library-context :deep(.resource-type-badge) {
  flex: 0 0 auto;
  padding: var(--spacing-xs) var(--spacing-sm);
  border-radius: var(--radius-md);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.resource-library-context :deep(.detail-info) {
  gap: 14px;
}
.resource-library-context :deep(.detail-metadata) {
  display: grid;
  gap: 8px;
  padding-block: 12px;
  border-block: 1px solid var(--border-color);
}
.resource-library-context :deep(.detail-metadata p) {
  margin: 0;
  font-size: var(--font-size-sm);
  line-height: 1.5;
  font-style: normal;
  overflow-wrap: anywhere;
}
.resource-library-context :deep(.detail-metadata .detail-folder .info-value) {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
.resource-library-context :deep(.info-label) {
  color: var(--text-tertiary);
  font-weight: 400;
}
.resource-library-context :deep(.detail-description),
.resource-library-context :deep(.detail-tags),
.resource-library-context :deep(.detail-rating),
.resource-library-context :deep(.detail-stats) {
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}
.resource-library-context :deep(.detail-rating) {
  padding-top: 12px;
  border-top: 1px solid var(--border-color);
}
.resource-library-context :deep(.detail-stats) {
  gap: 12px;
  padding: 12px;
  border-radius: var(--radius-md);
  background: var(--color-primary-soft);
}
.resource-library-context :deep(.stat-label) { font-size: var(--font-size-xs); }
.resource-library-context :deep(.stat-value) { font-size: var(--font-size-sm); }
.resource-library-context :deep(.description-content) { font-size: var(--font-size-sm); }

.resource-library-context :deep(.description-title),
.resource-library-context :deep(.tags-title),
.resource-library-context :deep(.rating-title) {
  margin-bottom: var(--spacing-sm);
}

.resource-library-context :deep(.tags-container) {
  gap: var(--spacing-xs);
}

.resource-library-context :deep(.detail-tag-clickable) {
  min-height: 2rem;
  align-items: center;
}

.resource-library-context :deep(.detail-actions) {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.resource-library-context :deep(.detail-actions > button:first-child) {
  grid-column: 1 / -1;
}
.resource-library-context :deep(.detail-actions button) {
  font-size: var(--font-size-sm);
  min-width: 0;
  overflow-wrap: anywhere;
}

.resource-library-context :deep(.detail-actions button) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-xs);
  min-width: 2.75rem;
  min-height: 2.75rem;
  padding: var(--spacing-sm) var(--spacing-md);
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  font: inherit;
  cursor: pointer;
  transition:
    color var(--duration-fast) var(--ease-out),
    background-color var(--duration-fast) var(--ease-out),
    border-color var(--duration-fast) var(--ease-out),
    box-shadow var(--duration-fast) var(--ease-out);
}

.resource-library-context :deep(.detail-actions button:focus-visible) {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.resource-library-context :deep(.detail-actions button:disabled) {
  cursor: not-allowed;
  opacity: 0.55;
}

.resource-library-context :deep(.detail-actions :is(.btn-play, .btn-open, .btn-visit)) {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--text-inverse, #fff);
}

.resource-library-context :deep(.detail-actions :is(.btn-play, .btn-open, .btn-visit):hover:not(:disabled)) {
  border-color: var(--color-primary-hover);
  background: var(--color-primary-hover);
}

.resource-library-context :deep(.detail-actions :is(.btn-open-folder, .btn-edit, .btn-refresh-favicon, .btn-update-duration, .btn-add-to-playlist)) {
  border-color: var(--border-color-strong);
  background: var(--bg-card);
  color: var(--text-primary);
}

.resource-library-context :deep(.detail-actions :is(.btn-open-folder, .btn-edit, .btn-refresh-favicon, .btn-update-duration, .btn-add-to-playlist):hover:not(:disabled)) {
  border-color: var(--color-primary);
  background: var(--bg-input-hover);
  color: var(--color-primary);
}

.resource-library-context :deep(.detail-actions :is(.btn-remove, .btn-stop-game, .btn-stop-software)) {
  border-color: color-mix(in srgb, var(--status-error) 42%, var(--border-color));
  background: var(--status-error-soft);
  color: var(--status-error);
}

.resource-library-context :deep(.detail-actions :is(.btn-remove, .btn-stop-game, .btn-stop-software):hover:not(:disabled)) {
  border-color: var(--status-error);
  background: color-mix(in srgb, var(--status-error) 18%, var(--bg-card));
}

/* Compact secondary labels retain their complete accessible text. */
.resource-library-context :deep(.detail-actions button) {
  font-size: 13px;
  line-height: 1.3;
  min-width: 0;
  min-height: 40px;
  padding: 7px 6px;
  gap: 4px;
}
.resource-library-context :deep(.detail-actions--removal) {
  padding-top: 4px;
  border-top: 1px solid var(--border-color);
}
.resource-library-context :deep(.detail-actions--removal .btn-remove) {
  justify-content: flex-start;
  min-height: 36px;
  border-color: transparent;
  background: transparent;
  color: var(--text-tertiary);
  font-weight: 400;
}
.resource-library-context :deep(.detail-actions--removal .btn-remove:hover:not(:disabled)) {
  border-color: transparent;
  background: var(--status-error-soft);
  color: var(--status-error);
}

.resource-library-context__section {
  min-width: 0;
  border: 0;
  border-top: 1px solid var(--border-color);
  border-radius: 0;
  padding: var(--spacing-md) 0;
  background: transparent;
  box-shadow: none;
}

.resource-library-context__section-title {
  margin: 0 0 var(--spacing-sm);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
}

.resource-library-context__section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.resource-library-context__group-count {
  color: var(--text-tertiary);
  font-size: var(--font-size-xs);
}

.resource-library-context__section-note {
  margin: 0;
  color: var(--text-tertiary);
  font-size: var(--font-size-sm);
}

.resource-library-context__section-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-sm);
}

.resource-library-context__section-error-text {
  font-size: var(--font-size-sm);
  color: var(--danger-color);
}

.resource-library-context__section-retry {
  min-width: 2.75rem;
  min-height: 2.75rem;
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  color: var(--color-primary);
  font: inherit;
  font-size: var(--font-size-sm);
  background: var(--bg-card);
  cursor: pointer;
}

.resource-library-context__section-retry:hover {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.resource-library-context__section-retry:focus-visible,
.resource-library-context__folder-crumb:focus-visible,
.resource-library-context__group-member:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.resource-library-context__folder-path {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-xs) var(--spacing-sm);
}

.resource-library-context__folder-sep {
  color: var(--text-tertiary);
  font-size: 12px;
}

.resource-library-context__folder-crumb {
  min-height: 2.75rem;
  max-width: 100%;
  padding: var(--spacing-xs) var(--spacing-sm);
  overflow: hidden;
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  color: var(--color-primary);
  font: inherit;
  font-size: var(--font-size-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: start;
  background: transparent;
  cursor: pointer;
}

.resource-library-context__folder-crumb--current {
  color: var(--text-primary);
  cursor: pointer;
}

.resource-library-context__folder-crumb:hover {
  border-color: var(--border-color);
  background: var(--color-primary-soft);
}

.resource-library-context__group-members {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-sm);
}

.resource-library-context__group-member {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-xs);
  min-width: 0;
  min-height: 2.75rem;
  max-width: 100%;
  padding: var(--spacing-xs) var(--spacing-sm);
  border-radius: var(--radius-md);
  border: 1px solid var(--border-color);
  background: var(--bg-card);
  color: var(--text-primary);
  font: inherit;
  cursor: pointer;
}

.resource-library-context__group-member:hover:not(:disabled) {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.resource-library-context__group-member--current {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--color-primary) 32%, transparent);
}

.resource-library-context__group-member--disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.resource-library-context__group-member-thumb {
  display: inline-flex;
  flex: 0 0 24px;
  width: 24px;
  height: 24px;
}

.resource-library-context__group-member-img {
  width: 24px;
  height: 24px;
  object-fit: cover;
  border-radius: 4px;
}

.resource-library-context__group-member-fallback {
  width: 24px;
  height: 24px;
}

.resource-library-context__group-member-label {
  min-width: 0;
  overflow: hidden;
  color: inherit;
  font-size: var(--font-size-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.resource-library-context__launch-config {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
  min-width: 0;
}

.resource-library-context__launch-config-entry,
.resource-library-context__launch-config-retry {
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  min-width: 2.75rem;
  min-height: 2.75rem;
  padding: var(--spacing-sm) var(--spacing-md);
  border: 1px solid var(--resource-library-glass-border, var(--border-color));
  border-radius: var(--radius-md);
  background: var(--bg-card);
  color: var(--text-primary);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.resource-library-context__launch-config-entry:hover,
.resource-library-context__launch-config-retry:hover {
  border-color: var(--color-primary);
  background: var(--bg-input-hover);
}

.resource-library-context__launch-config-entry:focus-visible,
.resource-library-context__launch-config-retry:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.resource-library-context__launch-config-content {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  min-width: 0;
  padding: var(--spacing-sm);
  border: 1px solid var(--resource-library-glass-border, var(--border-color));
  border-radius: var(--radius-lg);
  background: color-mix(in srgb, var(--bg-card) 76%, var(--bg-page));
}

.resource-library-context__launch-config-status {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-normal);
  overflow-wrap: anywhere;
}

.resource-library-context__launch-config-status--error {
  color: var(--color-danger, #a23b3b);
}
@container resource-detail (max-width: 280px) {
  .resource-library-context :deep(.detail-actions) {
    grid-template-columns: minmax(0, 1fr);
  }
  .resource-library-context :deep(.detail-image) {
    height: 8rem;
    max-height: 8rem;
  }
  .resource-library-context :deep(.detail-title) {
    font-size: var(--font-size-lg);
    line-height: 1.35;
  }
}
</style>

<style>
/* Embedded details never blur the permanent workspace. An opened overlay
   owns its material outside this component; long-form facts stay open. */
:root[data-surface-material="frosted"] .resource-library-context .detail-content--embedded {
  background: transparent;
  background-image: none;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  box-shadow: none;
}
:root[data-surface-material="frosted"] .resource-library-context .detail-favorite {
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}
:root[data-surface-material="frosted"] .resource-library-context__launch-config-content {
  background: transparent;
  border-color: var(--surface-border-color);
  border-inline: 0;
  border-radius: 0;
  padding-inline: 0;
}

:root[data-surface-material="frosted"] .resource-library-context .detail-content--embedded .detail-info {
  box-sizing: border-box;
  min-width: 0;
  padding: 12px;
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-lg);
  background: color-mix(in srgb, var(--color-primary) 5%, transparent);
  color: var(--text-primary);
  font-size: var(--font-size-base);
  line-height: 1.5;
}

:root[data-surface-material="frosted"] .resource-library-context .detail-content--embedded .detail-image {
  background: color-mix(in srgb, var(--color-primary) 8%, transparent);
  box-shadow: none;
}

:root[data-surface-material="frosted"] .resource-library-context .detail-content--embedded .detail-image img {
  background: transparent;
}

:root[data-surface-material="frosted"] .resource-library-context .detail-content--embedded .detail-metadata {
  padding-block: 0;
  border-block: 0;
}

:root[data-surface-material="frosted"] .resource-library-context .detail-content--embedded .detail-metadata p,
:root[data-surface-material="frosted"] .resource-library-context .detail-content--embedded .description-content {
  color: var(--text-primary);
  font-size: var(--font-size-base);
  line-height: 1.5;
}

:root[data-surface-material="frosted"] .resource-library-context .detail-content--embedded .info-label,
:root[data-surface-material="frosted"] .resource-library-context .detail-content--embedded .detail-stats .stat-label {
  color: var(--text-secondary);
}

:root[data-surface-material="frosted"] .resource-library-context .detail-content--embedded .detail-stats .stat-value {
  color: var(--text-primary);
  font-size: var(--font-size-base);
  line-height: 1.5;
}

:root[data-surface-material="frosted"] .resource-library-context .detail-content--embedded .detail-actions :is(.btn-open-folder, .btn-edit, .btn-refresh-favicon, .btn-update-duration, .btn-add-to-playlist) {
  border-color: var(--surface-border-color, var(--border-color));
  background: transparent;
}

:root[data-surface-material="frosted"] .resource-library-context .detail-content--embedded .detail-actions :is(.btn-open-folder, .btn-edit, .btn-refresh-favicon, .btn-update-duration, .btn-add-to-playlist):hover:not(:disabled) {
  background: var(--color-primary-soft);
}
</style>
