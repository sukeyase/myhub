<template>
  <div v-if="card.showFileError || card.showArchiveIcon || card.type === 'folder' || card.groupBadge" class="media-editorial-status">
    <span v-if="card.showFileError" class="media-editorial-pill" :title="card.unavailableLabel">
      <AppIcon name="warning" size="13" :label="card.unavailableLabel" />
    </span>
    <span v-if="card.showArchiveIcon" class="media-editorial-pill">
      <AppIcon name="other" size="13" decorative />
    </span>
    <span v-if="card.type === 'folder'" class="media-editorial-pill">
      <AppIcon name="folder" size="13" decorative />
    </span>
    <button
      v-if="card.groupBadge"
      type="button"
      class="media-editorial-pill media-editorial-group"
      :title="card.groupBadge"
      :aria-label="$t('collections.openGroupDetail', { name: card.groupBadge })"
      @click.stop="$emit('group-badge-click', card.groupBadgeId || card.groupBadge)"
      @keydown.enter.stop
      @keydown.space.stop
    >
      <AppIcon name="link" size="13" decorative />
      <span>{{ card.groupBadge }}</span>
    </button>
  </div>
  <div v-if="video || card.editorialPages || animatedGif" class="media-editorial-pill media-editorial-format">
    <AppIcon v-if="video" name="play" size="13" :label="$t('categories.types.video')" />
    <span v-if="video && card.editorialDuration">{{ card.editorialDuration }}</span>
    <span v-if="card.editorialPages">{{ card.editorialPages }}P</span>
    <span v-if="animatedGif">{{ $t('collections.gifBadge') }}</span>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import AppIcon from '../common/AppIcon.vue'

const props = defineProps({
  card: { type: Object, required: true },
  animatedGif: Boolean,
})
defineEmits(['group-badge-click'])
const video = computed(() => props.card.type === 'video')
</script>
