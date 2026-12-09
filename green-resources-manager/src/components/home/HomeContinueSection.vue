<template>
  <section class="home-continue-section" :aria-label="$t('home.continueSectionLabel')">
    <!-- 继续阅读（只面向小说真实阅读进度；查看全部进入既有小说资源页） -->
    <div class="home-continue-section__block continue-block">
      <div class="home-continue-section__header">
        <h2 class="home-continue-section__title">{{ $t('home.continueReading') }}</h2>
        <a
          href="#"
          class="home-continue-section__view-all"
          :aria-label="$t('home.continueReadingViewAll')"
          @click.prevent="emit('view-all-novels')"
        >{{ $t('home.viewAll') }}</a>
      </div>
      <AppStateBlock
        v-if="readingLoading"
        state="loading"
        :title="$t('home.continueReadingLoading')"
      />
      <AppStateBlock
        v-else-if="readingError"
        state="error"
        :title="$t('home.continueReadingLoadFailed')"
        :action-label="$t('home.retry')"
        @action="emit('retry-reading')"
      />
      <AppStateBlock
        v-else-if="readingEntries.length === 0"
        state="empty"
        :title="$t('home.noContinueReading')"
        illustration-semantic="library"
      />
      <div v-else class="home-continue-section__strip" role="list" data-testid="home-continue-strip">
        <div
          v-for="entry in readingEntries"
          :key="entry.key"
          class="continue-item-wrap"
          role="listitem"
        >
          <button
            type="button"
            class="continue-item"
            :class="{ 'continue-item--selected': entry.key === selectedReadingKey }"
            :aria-pressed="entry.key === selectedReadingKey ? 'true' : 'false'"
            :aria-label="readingItemLabel(entry)"
            :data-entry-key="entry.key"
            @click="emit('select', entry)"
          >
            <span class="continue-item__cover">
              <img
                v-if="coverOf('reading:' + entry.key, entry.cover)"
                :src="coverOf('reading:' + entry.key, entry.cover)"
                alt=""
                class="continue-item__cover-img"
                @error="markCoverBroken('reading:' + entry.key)"
              />
              <AppIcon v-else name="novel" decorative size="20" class="continue-item__cover-fallback" />
            </span>
            <span class="continue-item__text">
              <span class="continue-item__name">{{ entry.name }}</span>
              <span class="continue-item__progress">{{ readingProgressLabel(entry) }}</span>
              <span v-if="entry.currentChapter !== null" class="continue-item__chapter">{{ readingChapterLabel(entry.currentChapter) }}</span>
            </span>
          </button>
        </div>
      </div>
    </div>

    <!-- 最近播放（只有最近发生过 play 活动的资源入口；无进度/百分比/时间点/续播语义） -->
    <div class="home-continue-section__block play-block">
      <div class="home-continue-section__header">
        <h2 class="home-continue-section__title">{{ $t('home.recentPlay') }}</h2>
      </div>
      <AppStateBlock
        v-if="playLoading"
        state="loading"
        :title="$t('home.recentPlayLoading')"
      />
      <AppStateBlock
        v-else-if="playError"
        state="error"
        :title="$t('home.recentPlayLoadFailed')"
        :action-label="$t('home.retry')"
        @action="emit('retry-play')"
      />
      <AppStateBlock
        v-else-if="playEntries.length === 0"
        state="empty"
        :title="$t('home.noRecentPlay')"
        illustration-semantic="library"
      />
      <div v-else class="home-continue-section__strip" role="list" data-testid="home-play-strip">
        <div
          v-for="entry in playEntries"
          :key="entry.key"
          class="play-item-wrap"
          role="listitem"
        >
          <button
            type="button"
            class="play-item"
            :class="{ 'play-item--selected': entry.key === selectedPlayKey }"
            :aria-pressed="entry.key === selectedPlayKey ? 'true' : 'false'"
            :aria-label="playItemLabel(entry)"
            :data-entry-key="entry.key"
            @click="emit('select', entry)"
          >
            <span class="play-item__cover">
              <img
                v-if="coverOf('play:' + entry.key, entry.cover)"
                :src="coverOf('play:' + entry.key, entry.cover)"
                alt=""
                class="play-item__cover-img"
                @error="markCoverBroken('play:' + entry.key)"
              />
              <AppIcon v-else :name="entry.iconKey" decorative size="22" class="play-item__cover-fallback" />
            </span>
            <span class="play-item__text">
              <span class="play-item__name">{{ entry.name }}</span>
              <span class="play-item__meta">{{ playTypeFormatLabel(entry) }}</span>
              <span class="play-item__time">{{ playRelativeLabel(entry) }}</span>
            </span>
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * HomeContinueSection — 首页“继续阅读与最近播放”分区（第23阶段 23A-06）。
 *
 * 边界（严格）：
 * - 只负责两个分区的展示与 加载/空/错误/重试 入口；
 * - 只发出 select / retry-reading / retry-play / view-all-novels 事件；
 * - 不直接访问数据库写接口、不启动/播放/打开资源、不调用播放器或视频窗口、
 *   不修改路由、不实现收藏/资源包/分类/右栏内容。
 * - 继续阅读与最近播放是两套独立 props 状态；一个分区失败不影响另一个分区的展示。
 * - 最近播放项只显示 小封面 + 名称 + 类型·格式 + 相对时间，绝不显示进度/百分比/时间点。
 */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '../common/AppIcon.vue'
import AppStateBlock from '../common/AppStateBlock.vue'
import { formatHomeRecentRelativeTime } from '../../composables/useHomeRecentEntries'
import type { HomeRecentT } from '../../composables/useHomeRecentEntries'
import type { HomeContinueReadingEntry, HomeRecentPlayEntry } from '../../composables/useHomeContinueEntries'

const props = defineProps<{
  readingEntries: HomeContinueReadingEntry[]
  readingLoading: boolean
  readingError: string
  playEntries: HomeRecentPlayEntry[]
  playLoading: boolean
  playError: string
  selectedReadingKey: string
  selectedPlayKey: string
}>()

const emit = defineEmits<{
  select: [entry: HomeContinueReadingEntry | HomeRecentPlayEntry]
  'retry-reading': []
  'retry-play': []
  'view-all-novels': []
}>()

const { t } = useI18n()

/** 封面加载失败项（按分区前缀隔离，避免继续阅读与最近播放同 key 相互影响）。 */
const brokenCovers = ref<Set<string>>(new Set())

function coverOf(scopeKey: string, cover: string): string {
  if (brokenCovers.value.has(scopeKey)) return ''
  return cover || ''
}

function markCoverBroken(scopeKey: string): void {
  if (brokenCovers.value.has(scopeKey)) return
  brokenCovers.value = new Set(brokenCovers.value).add(scopeKey)
}

/** 真实进度文案：有效 readProgress → 百分比；否则有效 currentPage → 页码（二者只显示已验证的那个）。 */
function readingProgressLabel(entry: HomeContinueReadingEntry): string {
  if (entry.progressKind === 'percent' && entry.readProgress !== null) {
    return t('home.continueReadingPercent', { n: entry.readProgress })
  }
  if (entry.progressKind === 'page' && entry.currentPage !== null) {
    return t('home.continueReadingPage', { n: entry.currentPage })
  }
  return ''
}

function readingChapterLabel(chapter: number): string {
  return t('home.continueReadingChapter', { n: chapter })
}

function readingItemLabel(entry: HomeContinueReadingEntry): string {
  return entry.name + '，' + readingProgressLabel(entry)
}

function playTypeLabel(entry: HomeRecentPlayEntry): string {
  return entry.typeLabelKey ? t(entry.typeLabelKey) : entry.canonicalType
}

/** “类型 · 格式”：格式为空时只显示类型（不伪造格式）。 */
function playTypeFormatLabel(entry: HomeRecentPlayEntry): string {
  const label = playTypeLabel(entry)
  return entry.format ? label + ' · ' + entry.format : label
}

function playRelativeLabel(entry: HomeRecentPlayEntry): string {
  const translate: HomeRecentT = (key: string, named?: Record<string, unknown>) => t(key, named ?? {})
  return formatHomeRecentRelativeTime(entry.occurredAt, new Date(), translate)
}

function playItemLabel(entry: HomeRecentPlayEntry): string {
  return entry.name + '，' + playTypeFormatLabel(entry) + '，' + playRelativeLabel(entry)
}
</script>

<style scoped>
/* 两个分区共用玻璃卡片容器与紧凑条目层级（与最近浏览同一紧凑层级，不做第二组大卡）。 */
.home-continue-section {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr));
  gap: var(--spacing-lg);
  margin-bottom: var(--spacing-xl);
}

.home-continue-section__block {
  border: 1px solid var(--workspace-glass-border, var(--border-color));
  border-radius: var(--radius-lg);
  background: var(--workspace-glass-soft, var(--bg-card));
  padding: var(--spacing-lg);
  box-shadow: var(--shadow-sm);
  min-width: 0;
}

.home-continue-section__header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--spacing-sm);
  flex-wrap: wrap;
  margin-bottom: var(--spacing-lg);
}

.home-continue-section__title {
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
  line-height: 1.35;
  margin: 0;
  color: var(--text-primary);
}

.home-continue-section__view-all {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding-inline: var(--spacing-sm);
  color: var(--text-secondary);
  text-decoration: none;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-base);
  transition: color var(--duration-fast) var(--ease-out);
}

.home-continue-section__view-all:hover {
  color: var(--color-primary);
}

.home-continue-section__view-all:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.home-continue-section__strip {
  display: flex;
  gap: var(--spacing-sm);
  overflow-x: auto;
  overscroll-behavior-inline: contain;
  padding: var(--spacing-xs);
  scrollbar-width: thin;
  min-width: 0;
}

.continue-item-wrap,
.play-item-wrap {
  flex: 0 0 auto;
  min-width: 0;
}

.continue-item,
.play-item {
  display: flex;
  align-items: flex-start;
  gap: var(--spacing-sm);
  width: 168px;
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

.continue-item:hover,
.play-item:hover {
  background: var(--color-primary-soft);
  transform: translateY(-1px);
}

.continue-item:focus-visible,
.play-item:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.continue-item--selected,
.play-item--selected {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  box-shadow: var(--shadow-sm);
}

.continue-item__cover,
.play-item__cover {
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

.continue-item__cover-img,
.play-item__cover-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.continue-item__cover-fallback,
.play-item__cover-fallback {
  color: var(--text-tertiary);
  flex-shrink: 0;
}

.continue-item__text,
.play-item__text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding-top: 2px;
}

.continue-item__name,
.play-item__name {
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

.continue-item__progress,
.continue-item__chapter,
.play-item__meta,
.play-item__time {
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  color: var(--text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.continue-item__chapter,
.play-item__time {
  color: var(--text-tertiary);
}

@media (prefers-reduced-motion: reduce) {
  .continue-item,
  .play-item {
    transition: none;
  }
  .continue-item:hover,
  .play-item:hover {
    transform: none;
  }
}
</style>
