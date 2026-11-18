<template>
  <!--
    第23阶段 23A-14：首页统一可用性/缺盘徽标（纯展示组件，五种显示状态）。

    契约：
    - 只负责把当前资源/推荐项的可用性语义呈现为「可用 / 硬盘未连接 / 文件缺失 /
      绑定需确认 / 状态未知」五种显示状态，并提供「正在检测」的进行时表达与可选硬盘提示。
    - 只渲染受信 AppIcon 图标 + 稳定可访问文本；不依赖颜色单独区分状态。
    - 支持 compact（右栏推荐项）与 normal（右栏当前资源详情）两种模式。
    - 不执行任何 IPC；不访问文件系统；不保存数据；不接启动/播放/删除/移动/截图等危险资源动作。
    - 不渲染探测解析路径；不暴露内部错误栈或系统路径。
  -->
  <span
    class="home-availability-badge"
    :class="[
      'home-availability-badge--' + mode,
      'home-availability-badge--' + (probing ? 'probing' : status),
    ]"
    role="status"
    :aria-label="label"
    :data-testid="testId"
    :data-status="probing ? 'probing' : status"
  >
    <AppIcon :name="iconKey" decorative :size="iconSize" class="home-availability-badge__icon" />
    <span class="home-availability-badge__label">{{ label }}</span>
    <span v-if="hintText" class="home-availability-badge__hint">{{ hintText }}</span>
  </span>
</template>

<script lang="ts">
/**
 * HomeAvailabilityBadge —— 首页统一可用性/缺盘显示状态。
 *
 * 公开状态（五类）：
 *   available / drive-offline / missing / binding-required / unknown
 *
 * StorageResolutionStatus 九态 → 五类显示状态（严格映射，不得扩展成虚假 StorageBinding 结果）：
 *   AVAILABLE                         → available
 *   DRIVE_NOT_CONNECTED               → drive-offline
 *   RESOURCE_NOT_FOUND                → missing
 *   BINDING_REQUIRED / BINDING_UNRELIABLE / INVALID_BINDING → binding-required
 *   UNSUPPORTED / INVALID_ARGUMENT / STORAGE_ENUMERATION_FAILED / 服务抛错 / API 不可用 / 畸形返回
 *                                     → unknown
 */
import type { ResourceAvailabilityStatus } from '../../types/resourceAvailability'

export type HomeAvailabilityStatus = ResourceAvailabilityStatus

/** 五种显示状态 → i18n 标签键（四语言键树一致；供调用方复用与可访问文案）。 */
const LABEL_KEY_BY_STATUS: Readonly<Record<HomeAvailabilityStatus, string>> = {
  available: 'home.availabilityAvailable',
  'drive-offline': 'home.availabilityDriveOffline',
  missing: 'home.availabilityMissing',
  'binding-required': 'home.availabilityBindingRequired',
  unknown: 'home.availabilityUnknown',
}

/** 返回某显示状态对应的 i18n 标签键（供组件外复用，避免标签键漂移）。 */
export function homeAvailabilityLabelKey(status: HomeAvailabilityStatus): string {
  return LABEL_KEY_BY_STATUS[status]
}

/**
 * RecommendationHit.availability（四态）→ 统一显示状态。
 * 推荐命中直接消费引擎已返回的 availability，绝不扩展成虚假的 StorageBinding 结果：
 *   available → available；drive-offline → drive-offline；missing → missing；unknown → unknown。
 * 任何未覆盖/畸形值一律回退 unknown（不猜）。
 */
export function mapRecommendationAvailabilityToStatus(availability: string): HomeAvailabilityStatus {
  if (availability === 'available') return 'available'
  if (availability === 'drive-offline') return 'drive-offline'
  if (availability === 'missing') return 'missing'
  return 'unknown'
}
</script>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '../common/AppIcon.vue'
import type { IconKey } from '../../utils/iconRegistry'

/**
 * 五种显示状态 → 受信图标（全部来自注册表，无 Emoji / 符号 / 自定义 SVG 注入）。
 * - available        → check-circle
 * - drive-offline    → folder-open（存储位置/卷离线）
 * - missing          → x-circle
 * - binding-required → unlock
 * - unknown          → warning
 */
const ICON_BY_STATUS: Readonly<Record<HomeAvailabilityStatus, IconKey>> = {
  available: 'check-circle',
  'drive-offline': 'folder-open',
  missing: 'x-circle',
  'binding-required': 'unlock',
  unknown: 'warning',
}

const props = withDefaults(
  defineProps<{
    /** 当前显示状态。 */
    status: HomeAvailabilityStatus
    /** 紧凑模式（右栏推荐项小徽标）；默认 false（普通模式，供当前资源详情使用）。 */
    compact?: boolean
    /** 正在检测（显示「正在检测」与 spinner 图标）。 */
    probing?: boolean
    /** 真实硬盘提示（来自真实 StorageBinding.volumeLabelHint 或 originalDriveLetter）；无则 null。 */
    driveHint?: string | null
    /** 共享探测控制器生成的完整展示文案；为空时按 status 本地生成。 */
    displayMessage?: string | null
  }>(),
  {
    compact: false,
    probing: false,
    driveHint: null,
    displayMessage: null,
  },
)

const { t } = useI18n()

const mode = computed<'normal' | 'compact'>(() => (props.compact ? 'compact' : 'normal'))

/** 图标：检测中显示 spinner，否则按显示状态映射。 */
const iconKey = computed<IconKey>(() =>
  props.probing ? 'spinner' : ICON_BY_STATUS[props.status],
)

const iconSize = computed<number>(() => (props.compact ? 12 : 16))

const label = computed<string>(() =>
  props.probing
    ? t('home.availabilityProbing')
    : props.displayMessage ?? t(LABEL_KEY_BY_STATUS[props.status]),
)

/** 硬盘提示：仅非紧凑且状态为「硬盘未连接/绑定需确认」且携带真实 driveHint 时展示。 */
const hintText = computed<string>(() => {
  if (props.compact) return ''
  if (props.probing) return ''
  if (props.displayMessage !== null) return ''
  if (props.status !== 'drive-offline' && props.status !== 'binding-required') return ''
  const hint = props.driveHint
  if (typeof hint !== 'string' || hint.trim() === '') return ''
  return t('home.availabilityDriveHint', { drive: hint.trim() })
})

const testId = computed<string>(() =>
  props.compact ? 'home-availability-badge-compact' : 'home-availability-badge',
)
</script>

<style scoped>
.home-availability-badge {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-xs);
  min-width: 0;
  line-height: var(--line-height-tight);
}

.home-availability-badge__icon {
  flex-shrink: 0;
}

.home-availability-badge__label {
  flex-shrink: 0;
}

.home-availability-badge__hint {
  flex-shrink: 0;
  color: var(--text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 普通模式（右栏当前资源详情）：提供稳定可访问的整行状态。 */
.home-availability-badge--normal {
  padding: 3px var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  min-height: 24px;
}

/* 紧凑模式（右栏推荐项）：小号 pill，只显示图标 + 简短状态文本。 */
.home-availability-badge--compact {
  gap: 3px;
  font-size: 10px;
  line-height: 1.3;
  color: var(--text-secondary);
}

.home-availability-badge--compact .home-availability-badge__hint {
  display: none;
}

/* 状态语义色（仅供辅助；不单独作为状态区分依据——文本与图标始终存在）。 */
.home-availability-badge--available {
  color: var(--status-success);
}

.home-availability-badge--drive-offline {
  color: var(--status-warning);
}

.home-availability-badge--missing {
  color: var(--status-error);
}

.home-availability-badge--binding-required {
  color: var(--status-warning);
}

.home-availability-badge--unknown {
  color: var(--text-tertiary);
}

.home-availability-badge--probing {
  color: var(--text-secondary);
}
</style>
