<template>
  <div
    class="home-recent-strip"
    role="list"
    :aria-label="$t('home.recentBrowsing')"
    data-testid="home-recent-strip"
  >
    <!--
      第23阶段 23A-05｜最近浏览横向陈列（紧凑条目轨）

      契约：
      - 本组件纯展示 + 上抛 select：不直接调用任何 Electron API，不启动/播放/打开/保存/写活动。
      - 选中态只由父级传入的 selectedKey 决定（entry.key === selectedKey → 稳定描边）。
      - 每个条目 = 小封面 + 名称 + “类型 · 格式” + 相对时间 的三行紧凑结构，
        不是第二组普通大卡；条目明显低于收藏普通卡与资源包大卡。
      - 横向可滚动、单行不换行；长名称与 Unicode 用 overflow-wrap:anywhere + 两行截断，不破坏布局。
      - 封面加载失败切换为受信类型占位图标（不伪造图片）。
      - 动效位移 ≤ 2~3px、时长 100~240ms，尊重 prefers-reduced-motion。
      - 全部样式使用既有设计令牌（基础玻璃层级），不新增主题专属资产或精细参数。
    -->
    <div
      v-for="entry in entries"
      :key="entry.key"
      class="home-recent-strip__item"
      role="listitem"
    >
      <button
        type="button"
        class="home-recent-strip__select"
        :class="{ 'home-recent-strip__select--selected': entry.key === selectedKey }"
        :aria-pressed="entry.key === selectedKey ? 'true' : 'false'"
        :aria-label="selectLabel(entry)"
        :data-entry-key="entry.key"
        @click="handleSelect(entry)"
      >
        <span class="home-recent-strip__cover">
          <img
            v-if="coverOf(entry)"
            :key="entry.cover"
            :src="coverOf(entry)"
            alt=""
            class="home-recent-strip__cover-img"
            @error="markCoverBroken(entry, $event)"
          />
          <AppIcon
            v-else
            :name="entry.iconKey"
            decorative
            size="22"
            class="home-recent-strip__cover-fallback"
          />
        </span>
        <span class="home-recent-strip__text">
          <span class="home-recent-strip__name">{{ entry.name }}</span>
          <span class="home-recent-strip__meta">{{ typeFormatLabel(entry) }}</span>
          <span class="home-recent-strip__time">{{ relativeLabel(entry) }}</span>
        </span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { localCoverUrl } from '../../utils/localCoverUrl'
import { useI18n } from 'vue-i18n'
import AppIcon from '../common/AppIcon.vue'
import { formatHomeRecentRelativeTime } from '../../composables/useHomeRecentEntries'
import type { HomeRecentEntry, HomeRecentT } from '../../composables/useHomeRecentEntries'

const props = defineProps<{
  entries: HomeRecentEntry[]
  selectedKey: string
}>()

const emit = defineEmits<{
  select: [entry: HomeRecentEntry]
}>()

const { t } = useI18n()

/** Failures belong to a source, not permanently to the resource identity. */
const brokenCovers = ref<Map<string, string>>(new Map())

watch(
  () => props.entries.map(entry => [entry.key, entry.cover]),
  () => {
    const currentSources = new Map(props.entries.map(entry => [entry.key, entry.cover]))
    brokenCovers.value = new Map([...brokenCovers.value].filter(
      ([key, source]) => currentSources.get(key) === source,
    ))
  },
  { flush: 'sync' },
)

function coverOf(entry: HomeRecentEntry): string {
  if (brokenCovers.value.get(entry.key) === entry.cover) return ''
  return localCoverUrl(entry.cover)
}

function markCoverBroken(entry: HomeRecentEntry, event: Event): void {
  const current = props.entries.find(item => item.key === entry.key)
  const image = event.currentTarget
  // A detached old image can report failure after its source was replaced.
  // Compare the actual rendered attribute, also handling in-place entry updates.
  if (!current || !(image instanceof HTMLImageElement)) return
  if (image.getAttribute('src') !== localCoverUrl(current.cover)) return
  brokenCovers.value = new Map(brokenCovers.value).set(current.key, current.cover)
}

function typeLabel(entry: HomeRecentEntry): string {
  return entry.typeLabelKey ? t(entry.typeLabelKey) : entry.canonicalType
}

/** “类型 · 格式”：格式为空时只显示类型（不伪造格式）。 */
function typeFormatLabel(entry: HomeRecentEntry): string {
  const label = typeLabel(entry)
  return entry.format ? label + ' · ' + entry.format : label
}

/** 可访问名：名称 + 类型·格式 + 相对时间。 */
function selectLabel(entry: HomeRecentEntry): string {
  const label = typeLabel(entry)
  const meta = entry.format ? label + '，' + entry.format : label
  return entry.name + '，' + meta + '，' + relativeLabel(entry)
}

function relativeLabel(entry: HomeRecentEntry): string {
  const translate: HomeRecentT = (key: string, named?: Record<string, unknown>) => t(key, named ?? {})
  return formatHomeRecentRelativeTime(entry.occurredAt, new Date(), translate)
}

function handleSelect(entry: HomeRecentEntry): void {
  emit('select', entry)
}
</script>

<style scoped>
/* 最近浏览横向轨：单行、紧凑、轻量（D 首页文字规格 §8/§23.4）。
   全部使用语义令牌；无硬编码颜色；不新增主题专属资产或精细玻璃参数。 */
.home-recent-strip {
  display: flex;
  gap: var(--spacing-sm);
  overflow-x: auto;
  overscroll-behavior-inline: contain;
  padding: var(--spacing-xs);
  scrollbar-width: thin;
  min-width: 0;
}

.home-recent-strip__item {
  flex: 0 0 auto;
  min-width: 0;
  border-inline-end: 1px solid var(--workspace-glass-border, var(--border-color));
}

.home-recent-strip__select {
  display: flex;
  align-items: flex-start;
  gap: var(--spacing-sm);
  width: 182px;
  min-height: 76px;
  padding: var(--spacing-sm);
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--duration-fast) var(--ease-out),
    background-color var(--duration-fast) var(--ease-out),
    transform var(--duration-fast) var(--ease-out);
}

.home-recent-strip__select:hover {
  background: var(--color-primary-soft);
  transform: translateY(-1px);
}

.home-recent-strip__select:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

/* 选中项：稳定描边 + 浅主色底（右栏接线在 23A-10 之后生效，本阶段只保留选择契约） */
.home-recent-strip__select--selected {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  box-shadow: var(--shadow-sm);
}

.home-recent-strip__cover {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 55px;
  height: 60px;
  border-radius: var(--radius-md);
  overflow: hidden;
  background: var(--bg-card);
  border: 1px solid var(--border-color);
}

.home-recent-strip__cover-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.home-recent-strip__cover-fallback {
  color: var(--text-tertiary);
  flex-shrink: 0;
}

.home-recent-strip__text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding-top: 2px;
}

.home-recent-strip__name {
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-base);
  color: var(--text-primary);
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.home-recent-strip__meta,
.home-recent-strip__time {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
  color: var(--text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.home-recent-strip__time {
  color: var(--text-tertiary);
}

@media (prefers-reduced-motion: reduce) {
  .home-recent-strip__select {
    transition: none;
  }
  .home-recent-strip__select:hover {
    transform: none;
  }
}
</style>
