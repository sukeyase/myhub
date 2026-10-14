<template>
  <div class="recommendation-card" :class="`rc-${hit.kind}`" :data-layout="layout" @click="$emit('select', hit)">
    <div class="rc-cover">
      <!-- resource：封面图（coverPath || cover || thumbnail） -->
      <img
        v-if="hit.kind === 'resource' && coverUrl"
        :src="coverUrl"
        :alt="hit.name"
        class="rc-cover-image"
        loading="lazy"
        @error="coverFailed = true"
      >
      <!-- folder：默认文件夹 SVG（按 pageId 映射类型图标，同 ExpandableResourceFolderCard TYPE_ICON_MAP） -->
      <div
        v-else-if="hit.kind === 'folder'"
        class="rc-cover-icon"
        v-html="folderIconSvg"
      ></div>
      <!-- mediaGroup：默认 16:9 placeholder（同 MediaGroupCard .mgc-cover） -->
      <div v-else-if="hit.kind === 'mediaGroup'" class="rc-cover-icon rc-group-placeholder">
        <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
      </div>
      <div v-else class="rc-cover-icon">
        <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
      </div>

      <!-- drive-offline：离线图标 + 灰色遮罩 -->
      <div v-if="hit.availability === 'drive-offline'" class="rc-offline" :title="$t('recommendation.driveOffline')">
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
      </div>

      <!-- folder 子项计数 -->
      <span v-if="hit.kind === 'folder' && memberCount > 0" class="rc-member-count">{{ memberCount }}</span>
    </div>

    <div class="rc-info">
      <h3 class="rc-title" :title="cardTitle">
        <button
          type="button"
          class="rc-title-select"
          :aria-label="cardTitle"
          @click.stop="$emit('select', hit)"
        >{{ cardTitle }}</button>
      </h3>
      <div class="rc-meta">
        <span class="rc-kind">{{ kindLabel }}</span>
      </div>

      <!-- 理由（主理由 + 副理由 hover） -->
      <RecommendationReasons v-if="hit.reasons && hit.reasons.length > 0" :reasons="hit.reasons" />

      <!-- folder 命中摘要入口（Phase 19 Round 2：交互式折叠组件，替代静态文本） -->
      <RecommendationFolderSummary
        v-if="hit.kind === 'folder' && hit.matchedMembers && hit.matchedMembers.length > 0"
        :members="hit.matchedMembers"
      />

      <!-- mediaGroup 角色摘要（去重 role，≤4 chips） -->
      <div v-if="roleChips.length > 0" class="rc-roles">
        <span v-for="role in roleChips" :key="role" class="rc-role-chip">{{ role }}</span>
      </div>

      <!-- 命中标签（canonical → 原始大小写映射，≤3） -->
      <div v-if="displayTags.length > 0" class="rc-tags">
        <span v-for="tag in displayTags" :key="tag" class="rc-tag">{{ tag }}</span>
      </div>

      <!-- 反馈按钮（feedbackEnabled 为 true 时才渲染；Round 1 恒为 false） -->
      <div v-if="feedbackEnabled" class="rc-feedback" @click.stop>
        <button type="button" class="rc-feedback-btn" @click="$emit('dismiss', hit.entityKey)">
          {{ $t('recommendation.notInterested') }}
        </button>
        <button v-if="displayTags.length > 0" type="button" class="rc-feedback-btn" @click="$emit('reduceTag', displayTags[0])">
          {{ $t('recommendation.reduceTag', { tag: displayTags[0] }) }}
        </button>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import type { RecommendationHit } from '../../types/recommendation'
import { canonicalizeTag } from '../../utils/tagCanonical'
import RecommendationReasons from './RecommendationReasons.vue'
import RecommendationFolderSummary from './RecommendationFolderSummary.vue'

type RecommendationLayout = 'gallery' | 'context'

/** 默认文件夹 SVG 图标映射（同 ExpandableResourceFolderCard.TYPE_ICON_MAP；folder hit 无 coverPath，不调用 getFolderCoverUrl） */
const TYPE_ICON_MAP: Record<string, string> = {
  game: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="11" x2="10" y2="11"/><line x1="8" y1="9" x2="8" y2="13"/><line x1="15" y1="12" x2="15.01" y2="12"/><line x1="18" y1="10" x2="18.01" y2="10"/><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M12 12h.01"/></svg>',
  software: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>',
  image: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>',
  video: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="2"/><path d="M10 8l6 4-6 4V8z"/></svg>',
  audio: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
  novel: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
  website: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
  default: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>',
}

/** resourceType canonical identity → resourceTypes.* i18n 键（resourceTypes.json 为复数键名） */
const RESOURCE_TYPE_I18N_KEY: Record<string, string> = {
  games: 'games',
  software: 'software',
  manga: 'manga',
  singleImage: 'images',
  video: 'videos',
  videoFolder: 'videos',
  novel: 'novels',
  website: 'websites',
  audio: 'audios',
  audioFolder: 'audios',
}

/** 匹配的 canonical tag → 原始大小写展示（设计报告 §4.3；无法映射时安全回退为 canonical，≤3） */
function displayTagsFromHit(hit: RecommendationHit): string[] {
  if (!hit.matchedTagCanonicals || hit.matchedTagCanonicals.length === 0) return []
  const map = new Map<string, string>()
  for (const raw of hit.tags) {
    const c = canonicalizeTag(raw)
    if (c && !map.has(c.tagCanonical)) map.set(c.tagCanonical, raw)
  }
  return hit.matchedTagCanonicals
    .map(c => map.get(c) || c)
    .slice(0, 3)
}

/** folder 默认图标按 pageId 映射（设计报告 §3.3） */
function folderIconSvgFor(pageId: string): string {
  const p = (pageId || '').toLowerCase()
  if (p === 'games' || p === 'game') return TYPE_ICON_MAP.game
  if (p === 'images' || p === 'image' || p === 'manga') return TYPE_ICON_MAP.image
  if (p === 'videos' || p === 'video' || p === 'anime-series' || p === 'animation') return TYPE_ICON_MAP.video
  if (p === 'audios' || p === 'audio') return TYPE_ICON_MAP.audio
  if (p === 'novels' || p === 'novel') return TYPE_ICON_MAP.novel
  if (p === 'websites' || p === 'website') return TYPE_ICON_MAP.website
  if (p === 'software') return TYPE_ICON_MAP.software
  return TYPE_ICON_MAP.default
}

export default {
  name: 'RecommendationCard',
  components: { RecommendationReasons, RecommendationFolderSummary },
  props: {
    /** 仅控制卡片呈现；默认 gallery 保留既有外观。 */
    layout: {
      type: String as () => RecommendationLayout,
      default: 'gallery',
    },
    hit: {
      type: Object as () => RecommendationHit,
      required: true,
    },
    feedbackEnabled: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['select', 'dismiss', 'reduceTag'],
  data() {
    return {
      coverFailed: false,
    }
  },
  watch: {
    /** hit / 封面来源变化时显式重置 coverFailed，防止旧实体错误状态泄漏到新实体 */
    hit() {
      this.coverFailed = false
    },
  },
  computed: {
    /** 标题：name 优先，mediaGroup 无 name 时回退 groupId（设计报告 §3.4） */
    cardTitle(): string {
      return this.hit.name || this.hit.groupId || ''
    },
    coverUrl(): string {
      const payload = (this.hit.resourcePayload || {}) as Record<string, unknown>
      const img = payload.coverPath || payload.cover || payload.thumbnail
      if (typeof img !== 'string' || !img || this.coverFailed) return ''
      if (img.startsWith('http://') || img.startsWith('https://') || img.startsWith('data:') || img.startsWith('file:')) {
        return img
      }
      return `file:///${img.replace(/\\/g, '/')}`
    },
    kindLabel(): string {
      if (this.hit.kind === 'folder') return this.$t('search.kinds.folder')
      if (this.hit.kind === 'mediaGroup') return this.$t('search.kinds.mediaGroup')
      const key = RESOURCE_TYPE_I18N_KEY[this.hit.resourceType || '']
      if (key) return this.$t(`resourceTypes.${key}`)
      return this.hit.resourceType || this.$t('search.kinds.resource')
    },
    memberCount(): number {
      return this.hit.matchedMembers?.length || 0
    },
    folderIconSvg(): string {
      return folderIconSvgFor(this.hit.pageId)
    },
    roleChips(): string[] {
      const roles = new Set<string>()
      for (const m of this.hit.matchedMembers || []) {
        if (m.role) roles.add(m.role)
        if (roles.size >= 4) break
      }
      return Array.from(roles)
    },
    displayTags(): string[] {
      return displayTagsFromHit(this.hit)
    },
  },
}
</script>

<style scoped>
.recommendation-card {
  display: flex;
  flex-direction: column;
  background: var(--bg-card);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  overflow: hidden;
  cursor: pointer;
}

.recommendation-card:hover,
.recommendation-card:focus-within {
  border-color: var(--color-primary);
}

.rc-cover {
  position: relative;
  aspect-ratio: 16 / 9;
  background: var(--bg-page);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.rc-cover-image {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.rc-cover-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  color: var(--text-secondary);
}

.rc-cover-icon :deep(svg) {
  width: 32px;
  height: 32px;
}

.rc-group-placeholder {
  background: var(--bg-page);
}

/* 离线遮罩 */
.rc-offline {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: rgba(100, 116, 139, 0.85);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
}

.rc-offline svg {
  width: 14px;
  height: 14px;
}

.rc-member-count {
  position: absolute;
  bottom: 6px;
  right: 6px;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  padding: 1px 8px;
  border-radius: 10px;
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}

.rc-info {
  padding: 10px 12px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.rc-title {
  margin: 0;
  font-size: var(--font-size-base);
  font-weight: 600;
  line-height: var(--line-height-base);
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rc-title-select {
  display: block;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  margin: 0;
  padding: 0;
  overflow: hidden;
  border: 0;
  appearance: none;
  background: transparent;
  color: inherit;
  font: inherit;
  line-height: inherit;
  text-align: inherit;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.rc-title-select:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.rc-meta {
  display: flex;
  align-items: center;
  gap: 6px;
}

.rc-kind {
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  color: var(--text-secondary);
  background: var(--bg-page);
  padding: 1px 8px;
  border-radius: 8px;
}

.rc-folder-summary {
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rc-roles {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.rc-role-chip {
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  padding: 1px 8px;
  border-radius: 8px;
  background: var(--bg-page);
  color: var(--text-secondary);
}

.rc-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.rc-tag {
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  padding: 1px 8px;
  border-radius: 8px;
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.rc-feedback {
  display: flex;
  gap: 6px;
  margin-top: 2px;
}

.rc-feedback-btn {
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  padding: 3px 10px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-card);
  color: var(--text-secondary);
  cursor: pointer;
}

.rc-feedback-btn:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

/* Embedded recommendation metadata uses the same theme as its containing card. */
.recommendation-card :deep(.rec-reason-primary) {
  color: var(--text-primary);
  background: var(--color-primary-soft);
}

.recommendation-card :deep(.rec-reason-secondary),
.recommendation-card :deep(.rfs-title),
.recommendation-card :deep(.rfs-member-role) {
  color: var(--text-secondary);
}

.recommendation-card :deep(.rec-folder-summary-card) {
  border-color: var(--border-color);
}

.recommendation-card :deep(.rfs-header) {
  background: var(--bg-page);
}

.recommendation-card :deep(.rfs-members) {
  background: var(--bg-card);
}

.recommendation-card :deep(.rfs-member-name) {
  color: var(--text-primary);
}

.recommendation-card :deep(.rfs-expand) {
  color: var(--color-primary);
}

.recommendation-card :deep(.rfs-expand:hover) {
  background: var(--color-primary-soft);
}

.rc-feedback-btn:focus-visible,
.recommendation-card :deep(.rfs-expand:focus-visible) {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

/* The narrow context card keeps the frozen gallery typography roles. */
.recommendation-card[data-layout='context'] {
  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  border-color: var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
}

.recommendation-card[data-layout='context']:hover {
  transform: none;
  border-color: var(--color-primary);
  box-shadow: none;
}

.recommendation-card[data-layout='context'] .rc-cover,
.recommendation-card[data-layout='context'] .rc-group-placeholder {
  min-width: 0;
  background: var(--bg-page);
}

.recommendation-card[data-layout='context'] .rc-cover-icon {
  color: var(--text-secondary);
}

.recommendation-card[data-layout='context'] .rc-info {
  min-width: 0;
  gap: var(--spacing-xs);
  padding: var(--spacing-sm);
}

.recommendation-card[data-layout='context'] .rc-title {
  width: 100%;
  min-width: 0;
  max-width: 100%;
  color: var(--text-primary);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  overflow-wrap: anywhere;
}

.recommendation-card[data-layout='context'] .rc-title,
.recommendation-card[data-layout='context'] .rc-title-select {
  overflow: visible;
  text-overflow: clip;
  white-space: normal;
  overflow-wrap: anywhere;
}

.recommendation-card[data-layout='context'] .rc-meta,
.recommendation-card[data-layout='context'] .rc-tags,
.recommendation-card[data-layout='context'] .rc-roles {
  min-width: 0;
  max-width: 100%;
  flex-wrap: wrap;
  gap: var(--spacing-xs);
}

.recommendation-card[data-layout='context'] .rc-kind,
.recommendation-card[data-layout='context'] .rc-tag,
.recommendation-card[data-layout='context'] .rc-role-chip {
  box-sizing: border-box;
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
}

.recommendation-card[data-layout='context'] .rc-kind {
  color: var(--text-secondary);
  background: var(--bg-page);
}

.recommendation-card[data-layout='context'] .rc-tag {
  color: var(--text-primary);
  background: var(--color-primary-soft);
}

.recommendation-card[data-layout='context'] .rc-role-chip {
  color: var(--text-secondary);
  background: var(--bg-page);
}

.recommendation-card[data-layout='context'] :deep(.rec-reasons) {
  min-width: 0;
  max-width: 100%;
  flex-wrap: wrap;
  gap: var(--spacing-xs);
}

.recommendation-card[data-layout='context'] :deep(.rec-reason-primary),
.recommendation-card[data-layout='context'] :deep(.rec-reason-secondary) {
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
}

.recommendation-card[data-layout='context'] :deep(.rec-folder-summary-card) {
  min-width: 0;
  max-width: 100%;
  border-color: var(--border-color);
  border-radius: var(--radius-md);
}

.recommendation-card[data-layout='context'] :deep(.rfs-header) {
  min-width: 0;
  flex-wrap: wrap;
  gap: var(--spacing-xs);
  padding: var(--spacing-xs);
  background: var(--bg-page);
}

.recommendation-card[data-layout='context'] :deep(.rfs-title) {
  min-width: 0;
  max-width: 100%;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}

.recommendation-card[data-layout='context'] :deep(.rfs-expand) {
  min-width: 0;
  max-width: 100%;
  min-height: 2rem;
  padding: var(--spacing-xs);
  color: var(--color-primary);
  white-space: normal;
  overflow-wrap: anywhere;
}

.recommendation-card[data-layout='context'] :deep(.rfs-members) {
  min-width: 0;
  padding: var(--spacing-xs) var(--spacing-sm);
  gap: var(--spacing-xs);
  background: var(--bg-card);
}

.recommendation-card[data-layout='context'] :deep(.rfs-member) {
  min-width: 0;
  gap: var(--spacing-xs);
}

.recommendation-card[data-layout='context'] :deep(.rfs-member-name),
.recommendation-card[data-layout='context'] :deep(.rfs-member-role) {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
  white-space: normal;
}

.recommendation-card[data-layout='context'] .rc-feedback {
  min-width: 0;
  max-width: 100%;
  flex-wrap: wrap;
  gap: var(--spacing-xs);
  margin-top: var(--spacing-xs);
}

.recommendation-card[data-layout='context'] .rc-feedback-btn {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  min-height: 2rem;
  padding: var(--spacing-xs) var(--spacing-sm);
  border-color: var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
  color: var(--text-secondary);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  white-space: normal;
  overflow-wrap: anywhere;
  text-align: start;
}

.recommendation-card[data-layout='context'] .rc-feedback-btn:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.recommendation-card[data-layout='context'] .rc-feedback-btn:focus-visible,
.recommendation-card[data-layout='context'] :deep(.rfs-expand:focus-visible) {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
</style>
