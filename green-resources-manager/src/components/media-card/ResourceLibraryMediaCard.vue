<template>
  <fun-card
    v-bind="$attrs"
    class="media-card media-card--resource-library"
    data-myhub-media-card
    :class="[
      card.ratingBorderClass,
      {
        selected: card.isSelected,
        'media-card--resource-library-detail-selected': card.isDetailSelected,
        'media-card--resource-library-multi-selected': card.isMultiSelectMode && card.isSelected,
      },
    ]"
    :data-type="card.type"
    :role="$attrs.role ?? 'group'"
    :tabindex="$attrs.tabindex ?? 0"
    :aria-label="$attrs['aria-label'] ?? (card.accessibleLabel || undefined)"
    :aria-current="$attrs['aria-current'] ?? (card.isDetailSelected ? 'true' : undefined)"
    :style="{ '--card-scale': card.scale / 100 }"
    :bordered="false"
    :shadow="false"
    :clickable="true"
    @click="activate"
    @contextmenu="emitContextMenu"
    @keydown="handleKeydown"
    @dragstart.prevent
  >
    <MediaCardCover
      :default-cover="card.defaultCover"
      :cover-key="card.coverKey"
      :source="card.coverSource"
      :alt="card.coverAlt"
      :resource-path="card.resourcePath"
      :resource-type="card.resourceType"
      :storage-binding="card.storageBinding"
      :preview-revision="card.previewRevision"
      :manual-cover="card.manualCover"
      :auto-preview-enabled="card.autoPreviewEnabled"
      fallback-enabled
      :fallback-visible="card.coverFallbackVisible"
      :fallback-key="card.coverFallbackKey"
      :fallback-label="card.coverFallbackLabel"
      :cover-icon="card.coverIcon"
      @cover-error="emitCoverError"
    >
      <template #default="{ coverKey, coverImageAttributes, handleCoverError }">
        <img
          :key="coverKey"
          ref="coverImage"
          v-bind="coverImageAttributes"
          @error="event => handleCoverError(event, coverKey)"
        />
      </template>
      <template #overlay>
        <div v-if="card.isMultiSelectMode" class="multi-select-checkbox">
          <input
            type="checkbox"
            :checked="card.isSelected"
            :aria-label="card.accessibleLabel || undefined"
            @change="$emit('toggle-select')"
            @click.stop
          >
        </div>
        <MediaCardBadge v-if="card.badgeText && card.scale >= 30 && !card.summaryOnly">
          {{ card.badgeText }}
        </MediaCardBadge>
        <div v-if="card.showFileError || card.showArchiveIcon" class="top-left-indicators">
          <div v-if="card.showFileError" class="file-error-icon" title="本地文件不存在">
            <AppIcon name="warning" decorative size="16" />
          </div>
          <div v-if="card.showArchiveIcon" class="archive-icon" title="压缩包文件">
            <AppIcon name="other" decorative size="16" />
          </div>
        </div>
        <div v-if="card.type === 'folder'" class="folder-indicator" title="文件夹">
          <AppIcon name="folder" decorative size="16" />
        </div>
        <div v-if="card.groupBadge" class="group-badge" :title="card.groupBadge" @click.stop="$emit('group-badge-click', card.groupBadge)">
          <AppIcon name="link" decorative size="14" />
        </div>
        <div v-if="card.isFavorite && !card.isMultiSelectMode" class="favorite-indicator" title="已收藏">
          <AppIcon name="star-filled" decorative size="16" />
        </div>
        <div
          v-if="card.showActionButton && !card.isMultiSelectMode && !card.summaryOnly"
          class="media-overlay"
        >
          <button
            type="button"
            class="action-button resource-library-action"
            :aria-label="card.resourceActionAriaLabel"
            @click.stop="$emit('action', card.item)"
            @keydown.enter.stop.prevent="$emit('action', card.item)"
            @keydown.space.stop.prevent="$emit('action', card.item)"
          >
            <span class="action-icon"><AppIcon :name="card.actionIcon" decorative size="18" /></span>
          </button>
        </div>
      </template>
    </MediaCardCover>

    <div class="media-info" :class="{ 'media-info--with-menu': card.hasResourceMenu }">
      <h3
        class="media-title"
        v-if="card.scale >= 30 || (card.showExeIcon && card.exeIcon && card.scale >= 20)"
      >
        <img
          v-if="card.showExeIcon && card.exeIcon && card.scale >= 20"
          :src="card.exeIcon"
          class="exe-icon"
          alt=""
          loading="lazy"
          draggable="false"
        >
        <span
          v-if="card.scale >= 30"
          :title="card.title"
          :style="{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }"
        >{{ card.title }}</span>
      </h3>
      <button
        v-if="card.hasResourceMenu"
        type="button"
        class="resource-library-more"
        aria-haspopup="menu"
        aria-expanded="false"
        :aria-label="card.resourceMenuLabel"
        :title="card.resourceMenuLabel"
        @click.stop="$emit('contextmenu', $event)"
      >
        <AppIcon name="more" decorative size="18" />
      </button>

      <div
        v-if="!card.summaryOnly || card.showFileError"
        class="resource-library-meta"
        data-testid="resource-library-meta"
      >
        <span v-if="!card.summaryOnly" class="resource-library-type">{{ card.typeLabel }}</span>
        <span v-if="!card.summaryOnly && card.meta" class="resource-library-meta-value">{{ card.meta }}</span>
        <span v-if="card.showFileError" class="resource-library-availability">{{ card.unavailableLabel }}</span>
      </div>

      <template v-if="!card.summaryOnly">
        <div class="media-tags" v-if="Array.isArray(card.subtitle) && card.subtitle.length > 0 && card.scale >= 50">
          <fun-tag v-for="(tag, index) in card.subtitle" :key="index" :text="tag" />
        </div>
        <p class="media-subtitle" v-else-if="card.subtitle && !Array.isArray(card.subtitle) && card.scale >= 50">
          {{ card.subtitle }}
        </p>
        <div class="media-tags" v-if="Array.isArray(card.extra) && card.extra.length > 0 && card.scale >= 50">
          <fun-tag v-for="(tag, index) in card.extra" :key="index" :text="tag" />
        </div>
        <p class="media-tertiary" v-else-if="card.extra && !Array.isArray(card.extra) && card.scale >= 50">
          {{ card.extra }}
        </p>
        <p class="media-description" v-if="card.description && card.scale >= 50">{{ card.description }}</p>

        <div class="media-tags" v-if="card.tags.length > 0 && card.scale >= 40">
          <template v-for="(tag, tagIndex) in card.tags.slice(0, card.maxTags)" :key="tagIndex + '::' + tag">
            <span
              v-if="card.tagsClickable"
              class="media-tag-clickable"
              role="button"
              tabindex="0"
              :aria-label="card.tagAriaLabels[tagIndex]"
              @click.stop.prevent="emitTag(tagIndex, $event)"
              @keydown.enter.stop.prevent="emitTag(tagIndex, $event)"
              @keydown.space.stop.prevent="emitTag(tagIndex, $event)"
            >
              <fun-tag :text="tag" />
            </span>
            <fun-tag v-else :text="tag" />
          </template>
          <span v-if="card.tags.length > card.maxTags" class="media-tag-more">+{{ card.tags.length - card.maxTags }}</span>
        </div>

        <template v-for="specialItem in card.specialItems" :key="specialItem.field">
          <div class="media-actors" v-if="card.scale >= 50">
            <span class="actors-label">{{ specialItem.label }}</span>
            <span class="actors-list">{{ specialItem.value }}</span>
          </div>
        </template>

        <div class="media-stats" v-if="card.progress && card.scale >= 40">
          <div class="progress-bar">
            <div class="progress-fill" :style="{ width: (card.progressValue || 0) + '%' }" />
          </div>
          <div class="stats-row" v-if="card.progressText">
            <span class="stat-item">{{ card.progressText }}</span>
          </div>
        </div>

        <div class="media-stats" v-if="card.stats.length > 0 && card.scale >= 40">
          <template v-for="(stat, index) in card.stats" :key="index">
            <span
              v-if="stat.rendered || (stat.showRunningStatus && card.isRunning)"
              class="stat-item"
              :class="{ 'running-status': stat.showRunningStatus && card.isRunning }"
            >
              <span v-if="stat.label" class="stat-label">{{ stat.label }}</span>
              <span v-if="stat.showRunningStatus && card.isRunning" class="running-info">
                <span class="running-indicator">
                  <span class="running-icon"><AppIcon name="play" decorative size="12" /></span>
                  <span class="running-text">运行中</span>
                </span>
                <span class="session-time" v-if="card.sessionDuration > 0">
                  本次: {{ card.formatPlayTime(card.sessionDuration) }}
                </span>
              </span>
              <span v-else>{{ stat.rendered }}</span>
            </span>
          </template>
        </div>
      </template>
    </div>
  </fun-card>
</template>

<script>
import AppIcon from '../common/AppIcon.vue'
import MediaCardCover from './MediaCardCover.vue'
import MediaCardBadge from './MediaCardBadge.vue'

export default {
  name: 'ResourceLibraryMediaCard',
  components: { AppIcon, MediaCardCover, MediaCardBadge },
  inheritAttrs: false,
  props: {
    card: {
      type: Object,
      required: true,
    },
  },
  emits: ['click', 'contextmenu', 'action', 'toggle-select', 'tag-click', 'group-badge-click', 'cover-error'],
  methods: {
    activate() {
      if (this.card.isMultiSelectMode) {
        this.$emit('toggle-select')
      } else {
        this.$emit('click', this.card.item)
      }
    },
    emitContextMenu(event) {
      this.$emit('contextmenu', event)
    },
    handleKeydown(event) {
      if (event?.target !== event?.currentTarget) return
      const isActivationKey = event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar' || event.code === 'Space'
      if (!isActivationKey) return
      event.preventDefault()
      event.stopPropagation()
      this.activate()
    },
    emitTag(index, event) {
      event?.stopPropagation?.()
      event?.preventDefault?.()
      this.$emit('tag-click', index, event)
    },
    emitCoverError(event) {
      if (event?.image !== this.$refs.coverImage || event?.key !== this.card.coverKey) return
      this.$emit('cover-error', { ...event, owner: this })
    },
  },
}
</script>
