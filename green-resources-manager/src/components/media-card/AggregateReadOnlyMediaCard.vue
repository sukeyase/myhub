<template>
  <fun-card
    v-bind="$attrs"
    class="media-card media-card--aggregate-readonly"
    data-myhub-media-card
    :class="[
      { 'media-card--masonry': card.editorial },
      { 'media-card--aggregate-readonly-detail-selected': card.isDetailSelected },
      { 'media-card--resource-library': card.resourceLibraryPresentation },
    ]"
    :data-type="card.type"
    :role="$attrs.role ?? 'group'"
    :tabindex="$attrs.tabindex ?? 0"
    :aria-label="$attrs['aria-label'] ?? (card.accessibleLabel || undefined)"
    :aria-current="$attrs['aria-current'] ?? (card.resourceLibraryPresentation && card.isDetailSelected ? 'true' : undefined)"
    :style="{ '--card-scale': card.scale / 100, '--masonry-cover-ratio': card.editorial?.coverRatio, '--masonry-cover-fit': card.editorial?.coverFit, '--masonry-cover-position': card.editorial?.coverFit === 'contain' ? 'center' : undefined }"
    :bordered="false"
    :shadow="false"
    :clickable="true"
    @click="activate"
    @contextmenu="blockContextMenu"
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
      :resource-id="card.resourceId"
      :storage-binding="card.storageBinding"
      :preview-revision="card.previewRevision"
      :manual-cover="card.manualCover"
      :auto-preview-enabled="card.autoPreviewEnabled"
      fallback-enabled
      :fallback-visible="card.coverFallbackVisible"
      :fallback-key="card.coverFallbackKey"
      :fallback-label="card.coverFallbackLabel"
      :cover-icon="card.coverIcon"
      :cover-identity="card.editorial?.coverIdentity"
      :animated-gif-resource-id="card.editorial?.animatedGifResourceId"
      :cover-ratio-revision="card.editorial?.coverRatioRevision"
      :foreground-ready="card.editorial?.foregroundReady ?? true"
      :animate-gif-on-hover="Boolean(card.editorial && isAnimatedGif && card.autoPreviewEnabled)"
      @aspect-ratio-change="$emit('aspect-ratio-change', $event)"
      @cover-error="emitCoverError"
    >
      <template #default="{ coverKey, coverImageAttributes, handleCoverLoad, handleCoverError }">
        <img
          :key="coverKey"
          ref="coverImage"
          v-bind="coverImageAttributes"
          @load="event => handleCoverLoad(event, coverKey)"
          @error="event => handleCoverError(event, coverKey)"
        />
      </template>
      <template #overlay>
        <MediaCardEditorialOverlay
          v-if="card.editorial"
          :card="{ ...card, ...card.editorial }"
          :animated-gif="isAnimatedGif && card.autoPreviewEnabled"
        />
      </template>
    </MediaCardCover>

    <MediaCardEditorialFooter
      v-if="card.editorial"
      :title="card.title"
      :credit="card.editorial.credit"
      :selecting="card.isMultiSelectMode"
      :favorite="card.editorial.isFavorite"
      :favorite-enabled="card.editorial.favoriteEnabled"
      :favorite-pending="card.editorial.favoritePending"
      :menu-label="card.editorial.menuLabel"
      @creator-click="$emit('creator-click', $event)"
      @favorite-toggle="$emit('favorite-toggle', card.item)"
      @masonry-menu="$emit('masonry-menu', $event)"
    />
    <div v-else class="media-info">
      <h3 class="media-title">
        <span class="media-title-text" :title="card.title">{{ card.title }}</span>
      </h3>
      <p v-if="card.typeCaption" class="aggregate-type-label" data-testid="aggregate-type-label">
        {{ card.typeCaption }}
      </p>
      <div class="media-tags" v-if="card.tags.length > 0">
        <template v-for="(tag, tagIndex) in card.tags" :key="tagIndex + '::' + tag">
          <span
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
        </template>
        <span v-if="card.tagOverflow > 0" class="media-tag-more">+{{ card.tagOverflow }}</span>
      </div>
    </div>
  </fun-card>
</template>

<script>
import AppIcon from '../common/AppIcon.vue'
import { isAnimatedGifResource } from '../../utils/mediaResourceIdentity'
import MediaCardEditorialFooter from './MediaCardEditorialFooter.vue'
import MediaCardEditorialOverlay from './MediaCardEditorialOverlay.vue'
import MediaCardCover from './MediaCardCover.vue'

export default {
  name: 'AggregateReadOnlyMediaCard',
  components: { AppIcon, MediaCardEditorialFooter, MediaCardEditorialOverlay, MediaCardCover },
  inheritAttrs: false,
  computed: {
    isAnimatedGif() {
      return isAnimatedGifResource(this.card?.resourceType, this.card?.resourcePath)
    },
  },
  props: {
    card: {
      type: Object,
      required: true,
    },
  },
  emits: ['click', 'contextmenu', 'tag-click', 'cover-error', 'aspect-ratio-change', 'creator-click', 'favorite-toggle', 'masonry-menu'],
  methods: {
    activate() {
      this.$emit('click', this.card.item)
    },
    blockContextMenu(event) {
      event?.preventDefault?.()
      event?.stopPropagation?.()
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
