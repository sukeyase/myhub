<template>
  <fun-card
    v-bind="$attrs"
    class="media-card media-card--aggregate-readonly"
    data-myhub-media-card
    :class="[
      { 'media-card--aggregate-readonly-detail-selected': card.isDetailSelected },
      { 'media-card--resource-library': card.resourceLibraryPresentation },
    ]"
    :data-type="card.type"
    :role="$attrs.role ?? 'group'"
    :tabindex="$attrs.tabindex ?? 0"
    :aria-label="$attrs['aria-label'] ?? (card.accessibleLabel || undefined)"
    :aria-current="$attrs['aria-current'] ?? (card.resourceLibraryPresentation && card.isDetailSelected ? 'true' : undefined)"
    :style="{ '--card-scale': card.scale / 100 }"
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
      v-slot="{ coverKey, coverImageAttributes, handleCoverError }"
    >
      <img
        :key="coverKey"
        ref="coverImage"
        v-bind="coverImageAttributes"
        @error="event => handleCoverError(event, coverKey)"
      />
    </MediaCardCover>

    <div class="media-info">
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
import MediaCardCover from './MediaCardCover.vue'

export default {
  name: 'AggregateReadOnlyMediaCard',
  components: { AppIcon, MediaCardCover },
  inheritAttrs: false,
  props: {
    card: {
      type: Object,
      required: true,
    },
  },
  emits: ['click', 'contextmenu', 'tag-click', 'cover-error'],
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
